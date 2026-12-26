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
