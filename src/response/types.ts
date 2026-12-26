// Shared contracts for the Response Agent + Fake Fleet.

// ---------------------------------------------------------------------------
// Taxonomy (closed sets, from docs/field-rca/software-structure.md)
// ---------------------------------------------------------------------------

export type RootCause =
  | "fw_version_mismatch"
  | "fw_soft_fault_reboot_candidate"
  | "can_link_unreliable"
  | "install_commissioning_incomplete"
  | "install_wiring_or_sense_error"
  | "grid_or_home_side_condition"
  | "thermal_or_safety_event"
  | "true_hardware_defect"
  | "no_fault_found"
  | "unknown";

/** Faults the simulator can plant. `unknown` is a diagnosis, never a true fault. */
export type PlantableFault = Exclude<RootCause, "unknown">;

export type Level = "L0" | "L1" | "L2" | "L3" | "L4";

export type ActionType =
  | "monitor" //              L1  watch for recurrence, no device command
  | "request_log_dump" //     L2  read-only
  | "can_health_query" //     L2  read-only
  | "reboot" //               L2  remote firmware reboot
  | "ota_to_allowlisted" //   L3  update to a signed, allow-listed version (params.target_fw)
  | "dispatch_tech" //        L4  schedule a field visit
  | "hq_recovery" //          L4  truck the unit back to Base HQ
  | "engineer_bug_report"; // L1  document only, never a patch

export type Role = "technician" | "ops" | "engineer" | "admin";

export interface User {
  id: string;
  name: string;
  role: Role;
}

/** Who must click Approve before an action runs. */
export type Approval = "none" | "ops_or_engineer" | "engineer" | "ops_and_engineer";

// ---------------------------------------------------------------------------
// Fake fleet (src/sim/) — the device side
// ---------------------------------------------------------------------------

/**
 * Full truth about one simulated inverter. `fault` is hidden from diagnosis: only the sim, the
 * hypothesis stub, and the telemetry renderer (owned by a teammate) may read it.
 */
export interface UnitState {
  vin: string;
  asset_id: string;
  site: string; // street address, for display
  lat: number;
  lng: number;
  hw_rev: string;
  sku: string;
  fw_version: string;
  install_date: string; // ISO date
  crew_id: string;
  fault: PlantableFault | null;
  fault_time: string | null; // ISO
  online: boolean;
  uptime_s: number;
  last_boot_reason: "power_on" | "WDT" | "reboot_cmd" | "ota";
  action_history: ActionRecord[];
  /** Base Core telemetry pack only (data_input/). Absent on the 12-unit demo fleet. */
  behavior?: Pick<import("../sim/core-pack.js").ScenarioSpec, "tech" | "monitor" | "reboot">;
  fault_codes?: string[]; // codes the device reports while faulted (from packet detector bits)
  answer_key?: AnswerKey; // evaluation only
}

/**
 * What the telemetry pack says *should* happen to a unit (inventory.csv recommended_action and
 * do_not_return_hardware). Used only to score outcomes; the agent never sees it.
 */
export interface AnswerKey {
  recommended_action: string; // e.g. "L2_install_missing_fan"
  expect: "no_truck" | "on_site" | "pull" | "none";
  do_not_return_hardware: boolean;
}

export interface ActionRecord {
  action: ActionType | "tech_visit";
  ts: string; // ISO
  result: ActionResult["outcome"];
}

/** What the device reports about itself. Observable, so diagnosis and verification may read it. */
export interface DeviceStatus {
  vin: string;
  asset_id: string;
  site?: string; // "City, TX (site type)"; lets pages filter by region
  fw_version: string;
  online: boolean;
  faulted: boolean;
  active_fault_codes: string[]; // MOCKED codes, see design doc §Fault codes
  uptime_s: number;
  last_boot_reason: UnitState["last_boot_reason"];
  last_seen: string; // ISO
}

export interface ActionResult {
  vin: string;
  action: ActionType | "tech_visit";
  outcome:
    | "cleared" //            fault gone
    | "no_change" //          fault still present
    | "refused_interlock" //  device refused (safety fault present)
    | "info_only" //          read-only action, returned data
    | "nothing_found" //      tech found nothing wrong → avoided false pull
    | "made_safe" //          tech made a safety unit safe; needs HQ recovery
    | "replaced"; //          unit swapped at HQ
  detail: string; // one human-readable line
  status_after: DeviceStatus;
}

/** Field-visit completion submitted by a technician. */
export const findings = ["hardware", "wiring", "cooling", "other"] as const;
export const reasons = ["parts", "access", "did_not_know", "unsafe", "needs_engineer"] as const;
export interface VisitOutcome {
  finding?: typeof findings[number];
  fixed?: boolean;
  simulated?: boolean;
  completed: boolean;
  photos_attached: boolean; // required for connector / install jobs
  incomplete_reason?: typeof reasons[number];
  notes?: string;
}

/** The only way the response engine touches devices. Implemented by FleetSim. */
export interface FleetGateway {
  list(): DeviceStatus[];
  getStatus(vin: string): DeviceStatus;
  apply(vin: string, action: ActionType, params?: Record<string, string>): ActionResult;
  /** A technician's on-site work. Only the engine calls this, from completeVisit(). */
  techVisit(vin: string, outcome: VisitOutcome): ActionResult;
  /** Demo controls. */
  plantFault(vin: string, fault: PlantableFault): void;
  reset(): void;
  /** Truth for the hypothesis stub and the telemetry renderer. Never shown to the planner. */
  getUnitState(vin: string): UnitState;
}

/** Hook for the telemetry teammate: renders a unit's truth into CSV rows / FW log + CAN packets. */
export interface TelemetryRenderer {
  csvRow(state: UnitState): Record<string, string>;
  renderPacket(state: UnitState): { fw_log: string; can_stats: unknown };
}

// ---------------------------------------------------------------------------
// Diagnosis input (Task 1 owns the real one; we stub it)
// ---------------------------------------------------------------------------

export interface Hypothesis {
  problem?: import("./problem.js").Problem;
  signal?: ReturnType<typeof import("../field-rca/detectors/run.js").hardwareSignal>;
  case_id: string;
  vin: string;
  root_cause: RootCause;
  confidence: number; // 0–1
  evidence: string[]; // one-line evidence strings (or Event ids once Task 1 exists)
  fw_version: string;
  source: "stub" | "task1";
}

export interface HypothesisSource {
  diagnose(caseId: string, status: DeviceStatus): Promise<Hypothesis>;
}

// ---------------------------------------------------------------------------
// Response engine (src/response/)
// ---------------------------------------------------------------------------

export type CaseStatus =
  | "Open"
  | "Investigating"
  | "Action pending"
  | "In progress"
  | "Field visit"
  | "Engineer review"
  | "Escalated L0"
  | "Closed";

export type StepState =
  | "planned"
  | "awaiting_approval"
  | "approved"
  | "denied" //    blocked by the policy gate
  | "running"
  | "done"
  | "failed" //    ran, fault still present
  | "skipped";

export interface PlannedStep {
  step_id: string;
  action: ActionType;
  params: Record<string, string>;
  level: Level;
  requires: Approval;
  expected_effect: string;
  rationale: string;
  state: StepState;
  approvals: { user: User; ts: string; simulated?: boolean }[];
  result?: ActionResult;
}

export interface Alert {
  role: Role | "driver";
  reason: string;
}

export interface Gameplan {
  case_id: string;
  level: Level; // highest level among steps
  steps: PlannedStep[]; // ordered, cheapest / safest first
  alerts: Alert[];
  summary: string;
  source: "playbook";
  created_at: string;
}

export interface ScheduledVisit {
  visit_id: string;
  case_id: string;
  vin: string;
  kind: "tech_visit" | "hq_recovery";
  assignee: User; // technician or driver
  slot_start: string; // ISO
  slot_end: string;
  brief: string; // short "why you are here"
  checklist: string[];
  bring: string;
  photos_required: boolean;
  state: "scheduled" | "completed" | "incomplete";
  outcome?: VisitOutcome;
}

export interface BugReport {
  report_id: string;
  fw_version: string;
  root_cause: RootCause;
  case_ids: string[];
  vins: string[];
  title: string;
  body_md: string;
  recommendation: string; // e.g. "OTA affected units to allow-listed 3.4.0" — never a patch
  source: "template";
  created_at: string;
}

export type CaseEventKind =
  | "case_opened"
  | "hypothesis"
  | "gameplan"
  | "approval_requested"
  | "approved"
  | "rejected"
  | "resumed"
  | "gate_denied"
  | "action_run"
  | "verify_pass"
  | "verify_fail"
  | "escalated"
  | "visit_scheduled"
  | "visit_completed"
  | "visit_incomplete"
  | "alert_sent"
  | "bug_report_linked"
  | "status_changed"
  | "closed";

export interface CaseEvent {
  event_id: string;
  case_id: string;
  ts: string;
  kind: CaseEventKind;
  actor: "agent" | "system" | User;
  summary: string; // one line, shown on the timeline
  detail?: Record<string, unknown>;
}

export interface RcaCase {
  hold?: { actor: User; reason: string; step: string };
  followUp?: "wiring" | "cooling" | "other" | "recheck" | NonNullable<VisitOutcome["incomplete_reason"]>;
  case_id: string;
  vin: string;
  asset_id: string;
  site: string;
  fw_version: string;
  trigger: "fault_flag" | "manual";
  opened_at: string;
  status: CaseStatus;
  hypothesis?: Hypothesis;
  gameplan?: Gameplan;
  visits: string[]; // visit_ids
  outcome?: "fixed_remote" | "fixed_on_site" | "avoided_false_pull" | "pulled_justified" | "l0_made_safe";
  timeline: CaseEvent[];
}

export type GateResult =
  | { kind: "allow" }
  | { kind: "needs_approval"; requires: Approval; missing: Role[] }
  | { kind: "deny"; reason: string };

export interface ResponseMetrics {
  open_cases: number;
  closed_cases: number;
  fixed_remote: number;
  avoided_false_pulls: number;
  truck_rolls: number;
  unnecessary_pulls: number; // hq_recovery on a unit whose true fault was not hardware
  gate_denials: number;
}

export interface ResponseState {
  fleet: DeviceStatus[];
  cases: RcaCase[];
  visits: ScheduledVisit[];
  bug_reports: BugReport[];
  users: User[];
  metrics: ResponseMetrics;
  planner: "playbook"; // which planner is active
  fleet_source?: FleetSource;
  fw_allowlist?: string[]; // signed firmware for the active fleet (UI "stale" marker)
  scorecard?: Scorecard; // present when the fleet carries an answer key
  mocked: true; // UI must label everything as MOCKED
}

export type FleetSource = "core" | "demo";

export type Verdict = "match" | "miss" | "pending";

/** Outcomes graded against the telemetry pack's answer key (evaluation only, MOCKED data). */
export interface Scorecard {
  graded: number; //          resolved cases that have an answer key
  matched: number;
  pending: number; //         open cases with an answer key
  dnr_resolved: number; //    resolved cases where the key says do not return the hardware
  dnr_kept: number; //        ...of those, resolved without an HQ pull
  wrong_pulls: number; //     HQ pulls on do-not-return units
  extra_trucks: number; //    tech visits where the key said no truck was needed
  missed_pulls: number; //    key says pull, case resolved without one
  per_case: Record<string, {
    recommended_action: string; expect: AnswerKey["expect"]; verdict: Verdict; note: string;
    dnr: boolean; wrong_pull: boolean; extra_truck: boolean; missed_pull: boolean;
  }>;
}

/** The only API the UI / routes call. */
export interface ResponseEngine {
  getState(): ResponseState;
  /** Open a case for every faulted unit without an open case; diagnose + plan each. */
  ingestFaults(): Promise<RcaCase[]>;
  /** Run auto-allowed steps, verify results, advance cases. Idempotent; called on a timer. */
  tick(): Promise<void>;
  approve(caseId: string, stepId: string, user: User): Promise<GateResult>;
  reject(caseId: string, stepId: string, user: User, reason: string): Promise<void>;
  completeVisit(visitId: string, user: User, outcome: VisitOutcome): Promise<void>;
  resume(caseId: string, user: User): Promise<void>;
  closeCase(caseId: string, user: User, note: string): Promise<void>;
  reset(): Promise<void>;
}
