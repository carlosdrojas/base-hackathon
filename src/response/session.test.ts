import { parsePacketInput, previewPacket } from "./packet.js";
import assert from "node:assert/strict";
import test from "node:test";
import { loadCorePack } from "../sim/core-pack.js";
import { loadSeed } from "./seed.js";
import { Session, current, groups, ending, serialize } from "./session.js";

const pack = serialize(loadCorePack(loadSeed()));
const fresh = () => Session.open(pack);
const approve = { type: "approve" } as const;
const find = (s: Session, problem: string) => s.cases.find((c) => c.hypothesis!.problem === problem)!;

test("no expected or scenario fields reach diagnosis and no unresolved answer reaches the scorecard", async () => {
  const s = await fresh();
  assert.doesNotMatch(
    JSON.stringify(pack.packets),
    /scenario|expected_action|recommended_action|expected_root_cause|do_not_return_hardware/,
  );
  const card = s.engine.getState().scorecard!;
  for (const c of s.cases) if (!ending(c)) assert.equal(card.per_case[c.case_id], undefined);
  for (const c of s.cases.filter((c) => c.hypothesis!.signal)) assert.equal(current(c)?.action, "dispatch_tech");
});

test("a group splits on hold, survives reload and resumes at the same approval", async () => {
  const s = await fresh();
  const c = find(s, "missingFans");
  const step = current(c)!;
  await s.act(c, { type: "hold", reason: "Check photos" });
  await s.engine.tick();
  assert.equal((await s.engine.approve(c.case_id, step.step_id, s.user("ops"))).kind, "deny");
  const restored = await Session.open(pack, s.save());
  const a = find(restored, "missingFans");
  assert.equal(a.hold?.actor.role, "ops");
  assert.equal(a.hold.reason, "Check photos");
  assert.equal(groups(restored.cases).find((g) => g.includes(a))!.length, 1);
  await restored.act(a, { type: "resume" });
  assert.equal(current(a)?.step_id, step.step_id);
  const group = groups(restored.cases).find((g) => g.includes(a))!;
  assert.equal(group.length, 6);
  await restored.approveGroup(group);
  assert.ok(group.every((c) => current(c)?.state === "running" && c.timeline.some((e) => e.kind === "approved")));
  assert.equal(restored.engine.getState().visits.length, 6);
});

test("changed or incomplete work cannot unlock a return and revisions affect the next visit", async () => {
  const s = await fresh(),
    c = find(s, "missingFans");
  await s.act(c, approve);
  await s.act(c, { type: "incomplete", reason: "access", note: "Locked" });
  assert.equal(s.engine.check(c, "hq_recovery").kind, "deny");
  await s.act(c, approve);
  await assert.rejects(s.act(c, { type: "changed", finding: "hardware", note: " " }));
  await s.act(c, { type: "changed", finding: "wiring", note: "Damage at plug" });
  assert.equal(s.engine.check(c, "hq_recovery").kind, "deny");
  await s.act(c, approve);
  assert.match(s.engine.getState().visits.at(-1)!.bring, /wiring/);
  await s.act(c, { type: "fixed" });
  assert.equal(ending(c), "site");
  assert.deepEqual((await Session.open(pack, s.save())).engine.getState().visits, s.engine.getState().visits);
});

test("failed fix requires another check, explicit confirmation enables individual signatures only", async () => {
  const s = await fresh();
  const pair = s.cases.filter((c) => c.hypothesis!.problem === "hotModule").slice(0, 2);
  await s.approveGroup(pair);
  for (const c of pair) {
    await s.act(c, { type: "fixed" });
    assert.equal(c.followUp, "recheck");
    assert.equal(s.engine.check(c, "hq_recovery").kind, "deny");
    await s.act(c, approve);
    await s.act(c, { type: "changed", finding: "hardware", note: "Damage confirmed" });
    assert.equal(current(c)?.action, "hq_recovery");
  }
  await assert.rejects(s.approveGroup(pair));
  await s.act(pair[0], approve);
  assert.equal(ending(pair[0]), undefined);
  const restored = await Session.open(pack, s.save());
  const c = find(restored, "hotModule");
  assert.equal(restored.approver(c).role, "engineer");
  await restored.act(c, approve);
  assert.equal(ending(c), "back");
  assert.equal(current(pair[1])?.approvals.length, 0);
});

test("a mistaken confirmation affects grading, and run all finishes partial work", async () => {
  const s = await fresh(),
    c = find(s, "missingFans");
  await s.act(c, approve);
  await s.act(c, { type: "changed", finding: "hardware", note: "Suspected damage" });
  await s.act(c, approve);
  await s.runAll();
  assert.equal(s.engine.getState().scorecard!.wrong_pulls, 1);
  assert.ok(s.cases.every(ending));
});

test("bad saves and version mismatches fall back to a fresh fleet", async () => {
  for (const bad of ["{", "null", '{"version":0}', '{"version":1,"started":1,"entries":[{"id":"bad"}]}']) {
    const s = await Session.open(pack, bad);
    assert.equal(s.cases.length, 47);
    assert.equal(s.engine.getState().visits.length, 0);
  }
});

test("all approvals and completed visits through the browser workflow are simulated and replayable", async () => {
  const s = await fresh();
  await s.act(find(s, "alarm"), { type: "hold", reason: "Review" });
  await s.runAll();
  await s.runAll();
  const restored = await Session.open(pack, s.save());
  const { cases, visits, scorecard } = restored.engine.getState();
  assert.equal(restored.engine.getState().metrics.open_cases, 0);
  assert.equal(scorecard!.graded, 47);
  assert.equal(scorecard!.matched, 40);
  assert.equal(scorecard!.wrong_pulls + scorecard!.missed_pulls, 0);
  assert.equal(scorecard!.extra_trucks, 7);
  assert.deepEqual(
    ["cleared", "remote", "site", "back"].map((k) => cases.filter((c) => ending(c) === k).length),
    [7, 2, 31, 7],
  );
  assert.ok(visits.every((v) => v.outcome?.simulated && v.state === "completed"));
  assert.ok(
    cases
      .flatMap((c) => c.gameplan!.steps)
      .flatMap((s) => s.approvals)
      .every((a) => a.simulated),
  );
  assert.deepEqual(cases, s.cases);
});

test("bulk checks stay read-only and reject unrelated cases", async () => {
  const s = await fresh();
  const group = s.cases.filter((c) => c.hypothesis!.problem === "offline");
  await assert.rejects(s.approveGroup([...group, find(s, "firmware")]));
  await s.approveGroup(group);
  assert.ok(group.every((c) => current(c)?.action === "can_health_query"));
  await s.approveGroup(group);
  assert.ok(group.every((c) => current(c)?.action === "dispatch_tech"));
  assert.ok(group.every((c) => s.engine.check(c, "reboot").kind === "deny"));
});

test("live packet ingestion diagnoses with Task 1 detectors, persists on reload, and skips benchmark grading", async () => {
  const s = await fresh();
  const created = await s.ingestPacket(
    {
      vin: "BP-LIVE-9001",
      fw_version: "core-inv-3.1.4-rc2",
      t_ambient_c: "30",
      t_intake_c: "31",
      t_heatsink_c: "45",
      t_igbt_a_c: "46",
      t_igbt_b_c: "47",
      t_igbt_c_c: "46",
      fan_pwm_0: "40",
      fan_rpm_0: "1900",
      fan_current_0_a: "0.14",
    },
    "Houston, TX (garage)",
  );
  assert.equal(created.vin, "BP-LIVE-9001");
  assert.equal(s.isCustom(created.vin), true);
  assert.equal(created.hypothesis?.root_cause, "fw_version_mismatch");
  assert.equal(current(created)?.action, "ota_to_allowlisted");

  // Ops attempting engineer-only OTA is denied by the real policy gate and logged.
  const denied = await s.tryApproveAs(created, "ops");
  assert.equal(denied.kind, "deny");
  assert.ok(created.timeline.some((e) => e.kind === "gate_denied"));

  // Engineering approving succeeds and verifies clear.
  const ok = await s.tryApproveAs(created, "engineer");
  assert.equal(ok.kind, "allow");
  assert.equal(ending(created), "remote");

  // Reloading from save() replays the custom intake + approval cleanly.
  const restored = await Session.open(pack, s.save());
  const rc = restored.cases.find((x) => x.vin === "BP-LIVE-9001")!;
  assert.ok(rc);
  assert.equal(restored.isCustom(rc.vin), true);
  assert.equal(ending(rc), "remote");
  // Benchmark scorecard remains anchored strictly to the 47 synthetic pack cases.
  assert.equal(restored.engine.getState().scorecard!.graded + restored.engine.getState().scorecard!.pending, 47);
});

test("packet parser handles JSON, 2-line CSV, and key=value inputs, and live preview blocks thermal remote fixes", () => {
  const fromJson = parsePacketInput('{"vin":"BP-JSON-1","site":"Austin, TX (garage)","t_heatsink_c":"91","overtemp_signature":"Y"}');
  assert.equal(fromJson.row.vin, "BP-JSON-1");
  assert.equal(fromJson.site, "Austin, TX (garage)");

  const fromCsv = parsePacketInput("vin,site,t_heatsink_c,overtemp_signature\nBP-CSV-2,Katy TX,88,Y");
  assert.equal(fromCsv.row.vin, "BP-CSV-2");
  assert.equal(fromCsv.row.t_heatsink_c, "88");

  const fromKv = parsePacketInput("vin=BP-KV-3\nwatchdog_resets=4\n");
  assert.equal(fromKv.row.watchdog_resets, "4");

  const thermalPrev = previewPacket(fromJson.row, pack.seed.fw_allowlist);
  assert.equal(thermalPrev.remoteAllowed, false);

  const wdtPrev = previewPacket(fromKv.row, pack.seed.fw_allowlist);
  assert.equal(wdtPrev.remoteAllowed, true);
  assert.equal(wdtPrev.rootCause, "fw_soft_fault_reboot_candidate");
});

test("explicit role check blocks unsigned OTA and double-signing returns", async () => {
  const s = await fresh();
  const fwCase = find(s, "firmware");
  const unsignedCheck = s.checkGate(fwCase, "ota_to_allowlisted", "engineer", { target_fw: "core-inv-9.9.9-dev" });
  assert.equal(unsignedCheck.kind, "deny");

  const hot = find(s, "hotModule");
  await s.tryApproveAs(hot, "ops");
  await s.act(hot, { type: "changed", finding: "hardware", note: "Phase A IGBT shorted" });
  const firstSign = await s.tryApproveAs(hot, "ops");
  assert.equal(firstSign.kind, "needs_approval");
  const dupSign = await s.tryApproveAs(hot, "ops");
  assert.equal(dupSign.kind, "deny");
  const secondSign = await s.tryApproveAs(hot, "engineer");
  assert.equal(secondSign.kind, "allow");
  assert.equal(ending(hot), "back");
});
