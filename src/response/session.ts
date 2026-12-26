import { FleetSim } from "../sim/fleet-sim.js";
import type { CorePack, Row } from "../sim/core-pack.js";
import { DetectorHypothesisSource } from "./detector-hypothesis.js";
import { DefaultResponseEngine } from "./engine.js";
import { urgent } from "./problem.js";
import { findings, reasons, type RcaCase, type VisitOutcome } from "./types.js";
import type { FleetSeed } from "./seed.js";

export type Pack = { seed: FleetSeed; packets: [string, Row][]; events: [string, Row[]][] };
export function serialize(pack: CorePack): Pack {
  return { seed: pack.seed as FleetSeed, packets: [...pack.packets], events: [...pack.events] };
}

export const current = (c: RcaCase) =>
  c.gameplan!.steps.find((s) => s.state === "awaiting_approval" || s.state === "running");
export const resolved = (c: RcaCase) => c.status === "Closed" || c.status === "Engineer review";
export const pendingVisit = (c: RcaCase) =>
  current(c)?.state === "running" && current(c)?.action === "dispatch_tech";

export function ending(c: RcaCase) {
  if (!resolved(c)) return;
  if (c.gameplan!.steps.some((s) => s.action === "hq_recovery" && s.state === "done")) return "back";
  if (c.visits.length) return "site";
  return c.outcome === "fixed_remote" ? "remote" : "cleared";
}

export function groupKey(c: RcaCase) {
  const s = current(c);
  return JSON.stringify([
    c.hypothesis!.problem,
    c.followUp,
    c.hold ? "held" : (ending(c) ?? s?.state),
    s?.action,
    s?.params.target_fw,
    s?.approvals.map((a) => a.user.role),
  ]);
}

export function groups(cases: RcaCase[]) {
  const rows = new Map<string, RcaCase[]>();
  for (const c of [...cases].sort((a, b) => Number(urgent(b)) - Number(urgent(a)))) {
    const key = groupKey(c);
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key)!.push(c);
  }
  return [...rows.values()];
}

export function batchable(c: RcaCase) {
  const s = current(c);
  return (
    !c.hold &&
    s?.state === "awaiting_approval" &&
    ["dispatch_tech", "can_health_query", "request_log_dump"].includes(s.action)
  );
}

type Report =
  | { type: "fixed" }
  | { type: "changed"; finding: (typeof findings)[number]; note: string }
  | { type: "incomplete"; reason: (typeof reasons)[number]; note: string };
export type Decision = Report | { type: "approve" | "resume" | "simulate" } | { type: "hold"; reason: string };
type Entry = { id: string; step: string; decision: Decision; at: number };
const version = 1;
const check = (value: unknown) => {
  if (!value) throw new Error("Invalid or outdated case decision.");
};
const short = (v: string) => typeof v === "string" && v.length <= 500;

// Persist decisions only. Replay through the same engine and gate on a pristine
// fleet so a damaged save cannot inject roles, answers or completed visits.
export class Session {
  readonly packets: Map<string, Row>;
  readonly engine: DefaultResponseEngine;
  private entries: Entry[] = [];
  private time = Date.now();
  private started = this.time;
  cases: RcaCase[] = [];

  private constructor(readonly pack: Pack) {
    this.packets = new Map(pack.packets);
    const clock = () => new Date(this.time);
    const sim = new FleetSim({ seed: pack.seed, now: clock });
    const dx = new DetectorHypothesisSource(this.packets, new Map(pack.events), {
      signedForAllRevs: pack.seed.fw_allowlist,
    });
    this.engine = new DefaultResponseEngine(sim, dx, { seed: pack.seed, clock, fleetSource: "core" });
  }

  static async open(pack: Pack, raw?: string | null): Promise<Session> {
    const session = new Session(pack);
    try {
      const saved = raw ? JSON.parse(raw) : null;
      if (raw) {
        check(saved.version === version && Array.isArray(saved.entries) && Number.isSafeInteger(saved.started));
        session.time = session.started = saved.started;
      }
      session.cases = await session.engine.ingestFaults();
      await session.engine.tick();
      for (const c of session.cases) await session.closeVerified(c);
      for (const e of saved?.entries ?? []) {
        const c = session.cases.find((c) => c.case_id === e.id)!;
        check(c && current(c)?.step_id === e.step && Number.isSafeInteger(e.at));
        await session.act(c, e.decision, e.at);
      }
      return session;
    } catch (error) {
      if (!raw) throw error;
      return Session.open(pack);
    }
  }

  private async closeVerified(c: RcaCase) {
    if (c.status === "Engineer review") {
      await this.engine.closeCase(c.case_id, this.user("engineer"), "Simulated review after verification.");
    }
  }

  save() {
    return JSON.stringify({ version, started: this.started, entries: this.entries });
  }

  user(role: "ops" | "engineer") {
    return this.pack.seed.users.find((u) => u.role === role)!;
  }

  approver(c: RcaCase) {
    const s = current(c)!;
    return this.user(
      s.requires === "engineer" || s.approvals.some((a) => a.user.role === "ops") ? "engineer" : "ops",
    );
  }

  async approveGroup(members: RcaCase[]) {
    const first = members[0];
    check(
      members.length > 1 &&
        new Set(members).size === members.length &&
        members.every((c) => this.cases.includes(c) && batchable(c) && groupKey(c) === groupKey(first)),
    );
    for (const c of members) await this.act(c, { type: "approve" });
  }

  private visit(c: RcaCase) {
    return this.engine.getState().visits.find((v) => v.case_id === c.case_id && v.state === "scheduled");
  }

  async act(c: RcaCase, decision: Decision, at = Date.now()) {
    this.time = at;
    const s = current(c);
    if (!this.cases.includes(c) || !s || resolved(c)) throw new Error("No active step");
    const id = c.case_id;
    const step = s.step_id;
    const simulated = decision.type === "simulate";
    if (c.hold) {
      check(simulated || decision.type === "resume");
      await this.engine.resume(id, this.user("engineer"));
    } else if (decision.type === "hold") {
      check(short(decision.reason));
      await this.engine.reject(id, step, this.approver(c), decision.reason.trim());
    } else if (s.state === "awaiting_approval") {
      check(simulated || decision.type === "approve");
      const result = await this.engine.approve(id, step, this.approver(c), simulated);
      if (result.kind === "deny") throw new Error(result.reason);
      // Transport is simulated immediately after both signatures.
      const pickup = this.visit(c);
      if (pickup?.kind === "hq_recovery")
        await this.engine.completeVisit(pickup.visit_id, pickup.assignee, {
          completed: true,
          photos_attached: true,
          simulated: true,
        });
    } else {
      const v = this.visit(c)!;
      const outcome: VisitOutcome = { completed: true, photos_attached: true, simulated };
      switch (decision.type) {
        case "fixed":
          outcome.fixed = true;
          break;
        case "changed":
          check(findings.includes(decision.finding) && short(decision.note) && decision.note.trim());
          outcome.finding = decision.finding;
          outcome.notes = decision.note.trim();
          break;
        case "incomplete":
          check(reasons.includes(decision.reason) && short(decision.note));
          outcome.completed = outcome.photos_attached = false;
          outcome.incomplete_reason = decision.reason;
          outcome.notes = decision.note.trim();
          break;
        case "simulate":
          break;
        default:
          throw new Error("Expected a technician report.");
      }
      await this.engine.completeVisit(v.visit_id, v.assignee, outcome);
    }
    await this.closeVerified(c);
    this.entries.push({ id, step, decision, at });
  }

  async runAll(progress?: (c: RcaCase) => Promise<void>) {
    for (const c of [...this.cases].sort((a, b) => Number(urgent(b)) - Number(urgent(a)))) {
      if (resolved(c)) continue;
      for (let n = 0; !resolved(c); n++) {
        if (n >= 20) throw new Error(`No resolution for ${c.case_id}`);
        await this.act(c, { type: "simulate" });
      }
      await progress?.(c);
    }
  }
}
