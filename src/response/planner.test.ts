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
