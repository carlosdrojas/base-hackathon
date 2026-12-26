import { ClaudePlanner } from "./claude-planner.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Planner, postProcess, type PlannerInput } from "./planner.js";
import type { DeviceStatus, RcaCase, RootCause } from "./types.js";

function input(root: RootCause, confidence = 0.9, codes = ["INV-F101 WDT_RESET_LOOP"]): PlannerInput {
  let n = 0;
  const c: RcaCase = {
    case_id: "RCA-0001",
    vin: "INV-5003",
    asset_id: "A-5003",
    site: "x",
    fw_version: "3.4.0",
    trigger: "fault_flag",
    opened_at: "2026-09-26T12:00:00Z",
    status: "Investigating",
    visits: [],
    timeline: [],
    hypothesis: {
      case_id: "RCA-0001",
      vin: "INV-5003",
      root_cause: root,
      confidence,
      evidence: [],
      fw_version: "3.4.0",
      source: "stub",
    },
  };
  const status: DeviceStatus = {
    vin: "INV-5003",
    asset_id: "A-5003",
    fw_version: "3.4.0",
    online: true,
    faulted: true,
    active_fault_codes: codes,
    uptime_s: 1,
    last_boot_reason: "power_on",
    last_seen: "2026-09-26T12:00:00Z",
  };
  return {
    rcaCase: c,
    status,
    allowlist: ["3.4.0"],
    history: [],
    onSiteConfirmed: false,
    replan: false,
    newStepId: () => `S${++n}`,
    now: "2026-09-26T12:00:00Z",
  };
}

test("catalog rejects invented actions and clamps approval and safety levels", () => {
  const raw = { summary: "", steps: [{ action: "invented" }, { action: "reboot", requires: "none" }] };
  const normal = postProcess(raw, input("fw_soft_fault_reboot_candidate"), "playbook");
  assert.deepEqual(
    normal.gameplan.steps.map((s) => s.requires),
    ["ops_or_engineer"],
  );
  const safety = input("thermal_or_safety_event");
  assert.equal(postProcess(raw, safety, "playbook").denials.length, 1);
  assert.deepEqual(
    new Planner().plan(safety).gameplan.steps.map((s) => s.action),
    ["dispatch_tech", "hq_recovery"],
  );
});

test("playbook: unknown / low confidence gathers data, no remote actuation", async () => {
  const r = await new Planner().plan(input("fw_soft_fault_reboot_candidate", 0.3));
  assert.deepEqual(
    r.gameplan.steps.map((s) => s.action),
    ["request_log_dump", "can_health_query", "dispatch_tech"],
  );
});

test("re-plan with nothing new escalates to dispatch_tech, then hq_recovery after a visit", async () => {
  const i = input("install_wiring_or_sense_error");
  i.replan = true;
  i.history = [
    {
      step_id: "S0",
      action: "dispatch_tech",
      params: {},
      level: "L4",
      requires: "ops_or_engineer",
      expected_effect: "",
      rationale: "",
      state: "failed",
      approvals: [],
    },
  ];
  let r = await new Planner().plan(i);
  assert.deepEqual(
    r.gameplan.steps.map((s) => s.action),
    ["dispatch_tech"],
  );
  i.onSiteConfirmed = true;
  r = await new Planner().plan(i);
  assert.deepEqual(
    r.gameplan.steps.map((s) => s.action),
    ["hq_recovery"],
  );
});

function tool(...actions: string[]) {
  return Response.json({
    stop_reason: "tool_use",
    content: [{
      type: "tool_use", name: "propose_plan",
      input: {
        summary: "Check the unit.",
        steps: actions.map(action => ({ action, rationale: "Check", expected_effect: "Verified" })),
      },
    }],
  });
}

test("local Claude receives only observations for the selected case and cannot grant approvals", async () => {
  let calls = 0;
  let body = "";
  const planner = new ClaudePlanner("RCA-0001", "fake-key", "test-model", async (_, init) => {
    calls++;
    body = String(init?.body);
    return tool("ota_to_allowlisted", "dispatch_tech");
  });
  const i = input("fw_version_mismatch");
  i.status.fw_version = "old";
  const { gameplan } = await planner.plan(i);
  assert.equal(gameplan.source, "claude");
  assert.equal(gameplan.steps[0].requires, "engineer");
  assert.deepEqual(gameplan.steps[0].approvals, []);
  assert.equal(gameplan.steps[0].params.target_fw, "3.4.0");
  assert.doesNotMatch(body, /fake-key|INV-5003|A-5003|answer_key|scenario|RCA-0001/);
  assert.equal(JSON.parse(body).tool_choice.name, "propose_plan");
  await planner.plan({ ...i, replan: true });
  i.rcaCase.case_id = "RCA-0002";
  await planner.plan(i);
  assert.equal(calls, 1);
});

test("Claude cannot restart or update a safety, uncertain or unknown case", async () => {
  for (const i of [input("thermal_or_safety_event"), input("fw_version_mismatch", 0.2), input("unknown")]) {
    const planner = new ClaudePlanner("RCA-0001", "fake", "model", async () =>
      tool("reboot", "ota_to_allowlisted", "dispatch_tech"));
    const result = await planner.plan(i);
    assert.deepEqual(result.denials.map(d => d.step.action), ["reboot", "ota_to_allowlisted"]);
    assert.equal(result.gameplan.steps[2].requires, "ops_or_engineer");
    if (result.gameplan.level === "L0") assert.equal(result.gameplan.steps[2].params.with_engineer, "true");
  }
});

test("failures, invented commands and premature returns fall back without logging provider data", async () => {
  for (const request of [
    async () => { throw new Error("private provider data"); },
    async () => new Response("private provider data", { status: 429 }),
    async () => Response.json({ content: [] }),
    async () => tool("invented", "dispatch_tech"),
    async () => tool("dispatch_tech", "hq_recovery"),
    async () => tool("dispatch_tech", "dispatch_tech"),
    async () => tool("reboot"),
  ]) {
    const planner = new ClaudePlanner("RCA-0001", "fake", "model", request);
    const { gameplan } = await planner.plan(input("thermal_or_safety_event"));
    assert.equal(gameplan.source, "playbook");
    assert.ok(planner.fallbackReason);
    assert.doesNotMatch(planner.fallbackReason, /private/);
  }
});
