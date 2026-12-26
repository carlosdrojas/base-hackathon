import { FleetSim } from "../sim/fleet-sim.js";
import type { CorePack, Row } from "../sim/core-pack.js";
import { DetectorHypothesisSource } from "./detector-hypothesis.js";
import { DefaultResponseEngine } from "./engine.js";
import { normalizePacketRow, packetCodes, simFaultForPacket } from "./packet.js";
import { urgent } from "./problem.js";
import {
  findings,
  reasons,
  type ActionType,
  type GateResult,
  type RcaCase,
  type Role,
  type UnitState,
  type VisitOutcome,
} from "./types.js";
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
export type Decision =
  | Report
  | { type: "approve" | "resume" | "simulate"; role?: "ops" | "engineer" }
  | { type: "hold"; reason: string; role?: "ops" | "engineer" };
type Entry =
  | { kind?: "decision"; id: string; step: string; decision: Decision; at: number }
  | { kind: "ingest"; row: Row; site: string; at: number };
const version = 2;
const check = (value: unknown) => {
  if (!value) throw new Error("Invalid or outdated case decision.");
};
const short = (v: string) => typeof v === "string" && v.length <= 500;

// Persist decisions and operator-ingested fault packets only. Replay through the same engine
// and policy gate on a pristine fleet so a damaged save cannot inject roles or bypassed approvals.
export class Session {
  readonly packets: Map<string, Row>;
  readonly engine: DefaultResponseEngine;
  private readonly sim: FleetSim;
  private readonly customVins = new Set<string>();
  private entries: Entry[] = [];
  private time = Date.now();
  private started = this.time;
  cases: RcaCase[] = [];

  private constructor(readonly pack: Pack) {
    this.packets = new Map(pack.packets);
    const clock = () => new Date(this.time);
    this.sim = new FleetSim({ seed: pack.seed, now: clock });
    const dx = new DetectorHypothesisSource(this.packets, new Map(pack.events), {
      signedForAllRevs: pack.seed.fw_allowlist,
    });
    this.engine = new DefaultResponseEngine(this.sim, dx, { seed: pack.seed, clock, fleetSource: "core" });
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
        check(Number.isSafeInteger(e.at));
        if (e.kind === "ingest") {
          check(e.row && typeof e.row === "object" && typeof e.site === "string" && short(e.site));
          await session.ingestPacket(e.row, e.site, e.at);
          continue;
        }
        const c = session.cases.find((x) => x.case_id === e.id)!;
        check(c && current(c)?.step_id === e.step);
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

  userByRole(role: Role) {
    return this.pack.seed.users.find((u) => u.role === role)!;
  }

  isCustom(vin: string) {
    return this.customVins.has(vin);
  }

  approver(c: RcaCase) {
    const s = current(c)!;
    return this.user(
      s.requires === "engineer" || s.approvals.some((a) => a.user.role === "ops") ? "engineer" : "ops",
    );
  }

  checkGate(c: RcaCase, action: ActionType, role?: Role, params?: Record<string, string>): GateResult {
    return this.engine.check(c, action, role ? this.userByRole(role) : undefined, params);
  }

  /** Ingest a new operator-provided telemetry packet, diagnose with Task 1 detectors, and open a case. */
  async ingestPacket(input: Partial<Row>, site = "Austin, TX (garage)", at = Date.now()): Promise<RcaCase> {
    this.time = at;
    const allowlist = this.pack.seed.fw_allowlist;
    let seq = this.sim.list().length + 1;
    let defaultVin = `BP-LIVE-${String(seq).padStart(4, "0")}`;
    while (this.packets.has(defaultVin)) {
      seq++;
      defaultVin = `BP-LIVE-${String(seq).padStart(4, "0")}`;
    }
    const row = normalizePacketRow(input, allowlist, defaultVin);
    if (this.packets.has(row.vin)) {
      row.vin = `${row.vin}-${seq}`;
    }
    const cleanSite = (site.trim() || "Austin, TX (garage)").slice(0, 120);
    const fault = simFaultForPacket(row, allowlist);
    const unit: UnitState = {
      vin: row.vin,
      asset_id: row.vin,
      site: cleanSite,
      lat: 30.2672,
      lng: -97.7431,
      hw_rev: row.hw_rev || "G3",
      sku: "BASE-CORE-39.2",
      fw_version: row.fw_version || allowlist[0],
      install_date: new Date(at).toISOString().slice(0, 10),
      crew_id: "CREW-LIVE",
      fault,
      fault_time: row.ts_utc,
      online: row.gateway_offline !== "Y",
      uptime_s: 3600 * 12,
      last_boot_reason: row.boot_reason === "WDT" ? "WDT" : "power_on",
      action_history: [],
      fault_codes: packetCodes(row),
      // No answer_key: custom ingested units are live operational intakes, not benchmark keys.
    };
    this.sim.addUnit(unit);
    this.packets.set(row.vin, row);
    this.customVins.add(row.vin);
    const opened = await this.engine.ingestFaults();
    await this.engine.tick();
    const created = opened.find((c) => c.vin === row.vin);
    if (!created) throw new Error(`Failed to open case for ${row.vin}`);
    await this.closeVerified(created);
    this.cases = this.engine.getState().cases;
    this.entries.push({ kind: "ingest", row, site: cleanSite, at });
    return created;
  }

  /** Attempt approval as an explicit role so policy-gate denials are enforced and logged on the timeline. */
  async tryApproveAs(c: RcaCase, role: "ops" | "engineer", at = Date.now()): Promise<GateResult> {
    this.time = at;
    const s = current(c);
    if (!this.cases.includes(c) || !s || resolved(c)) {
      return { kind: "deny", reason: "No active step awaiting approval." };
    }
    if (c.hold) return { kind: "deny", reason: "Case is held for engineering." };
    const id = c.case_id;
    const step = s.step_id;
    const result = await this.engine.approve(id, step, this.user(role), false);
    if (result.kind === "deny") return result;
    const pickup = this.visit(c);
    if (pickup?.kind === "hq_recovery") {
      await this.engine.completeVisit(pickup.visit_id, pickup.assignee, {
        completed: true,
        photos_attached: true,
        simulated: true,
      });
    }
    await this.closeVerified(c);
    this.entries.push({ kind: "decision", id, step, decision: { type: "approve", role }, at });
    return result;
  }

  async approveGroup(members: RcaCase[], role?: "ops" | "engineer") {
    const first = members[0];
    check(
      members.length > 1 &&
        new Set(members).size === members.length &&
        members.every((c) => this.cases.includes(c) && batchable(c) && groupKey(c) === groupKey(first)),
    );
    for (const c of members) await this.act(c, { type: "approve", role });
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
      const actor = decision.type === "resume" && decision.role ? this.user(decision.role) : this.user("engineer");
      await this.engine.resume(id, actor);
    } else if (decision.type === "hold") {
      check(short(decision.reason));
      const actor = decision.role ? this.user(decision.role) : this.approver(c);
      await this.engine.reject(id, step, actor, decision.reason.trim());
    } else if (s.state === "awaiting_approval") {
      check(simulated || decision.type === "approve");
      const actor =
        decision.type === "approve" && decision.role ? this.user(decision.role) : this.approver(c);
      const result = await this.engine.approve(id, step, actor, simulated);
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
    this.entries.push({ kind: "decision", id, step, decision, at });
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
