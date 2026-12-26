// Scheduler (design doc §8). Turns an approved dispatch_tech / hq_recovery into a ScheduledVisit
// with an assignee, a 2-hour slot at the next hour, a brief and a checklist. MOCKED.

import type { RcaCase, RootCause, ScheduledVisit, User } from "./types.js";
import type { FleetSeed } from "./seed.js";

import type { Problem } from "./problem.js";

type Kit = [bring: string, ...checks: string[]];
const link: Kit = [
  "Data cable, spare connector and link tester",
  "Check connector and cable",
  "Reseat the connector",
  "Test for lost messages",
];
const heat: Kit = [
  "Temperature probe, protective equipment and isolation kit",
  "Isolate the battery",
  "Check for heat damage",
  "Measure the temperature independently",
];
const kits: Partial<Record<Problem, Kit>> = {
  heatFirmware: heat,
  alarm: heat,
  hotModule: [
    "Thermal camera, meter and isolation kit",
    "Isolate the battery",
    "Compare all three modules",
    "Check the hot module for damage",
  ],
  unevenCells: [
    "Temperature probes, pack tester and isolation kit",
    "Isolate the battery",
    "Measure cell temperatures",
    "Check the pack for damage",
  ],
  missingFans: [
    "Two fans, mounting kit and wiring harness",
    "Isolate the battery",
    "Check the fan mounts and fit the fans",
    "Test both fans",
  ],
  fanPower: [
    "Fan harness, spare plug and meter",
    "Isolate the battery",
    "Check power and reseat the plug",
    "Test both fans",
  ],
  stalledFan: [
    "Replacement fans, mounting kit and meter",
    "Isolate the battery",
    "Check for obstructions and replace stalled fans",
    "Verify speed and current",
  ],
  sensor: [
    "Temperature probe and spare heat sink sensor",
    "Isolate the battery",
    "Check the temperature independently",
    "Replace the sensor if needed",
  ],
  intake: ["Clearance gauge and airflow meter", "Check the intake", "Clear obstructions", "Measure airflow"],
  polarity: [
    "Clamp meter and spare current sensor",
    "Check the sensor direction",
    "Correct its orientation",
    "Compare the reading with the meter",
  ],
  setup: [
    "Installation checklist and setup tool",
    "Inspect the installation",
    "Complete setup",
    "Verify settings against the record",
  ],
  offline: [
    "Spare network cable and gateway tester",
    "Check gateway power",
    "Test the cable and restart the gateway",
    "Check for fresh readings",
  ],
  linkOff: link,
  drops: link,
  persistent: [
    "Meter, test leads and isolation kit",
    "Isolate the battery",
    "Check the power electronics",
    "Record the fault",
  ],
};
const followUps: Partial<Record<NonNullable<RcaCase["followUp"]>, Kit>> = {
  wiring: [
    "Meter, wiring harness and spare connectors",
    "Isolate the battery",
    "Check and repair wiring",
    "Test connections",
  ],
  cooling: [
    "Spare fans, probe and airflow meter",
    "Isolate the battery",
    "Inspect cooling and airflow",
    "Test the fans and sensor",
  ],
};

const PHOTO_CAUSES = new Set<RootCause>([
  "can_link_unreliable",
  "install_commissioning_incomplete",
  "install_wiring_or_sense_error",
]);

export function photosRequiredFor(cause: RootCause): boolean {
  return PHOTO_CAUSES.has(cause);
}

/** Next top of the hour. */
export function nextSlot(now: Date): { start: string; end: string } {
  const start = new Date(now);
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() + 1);
  const end = new Date(start.getTime() + 2 * 3600 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function pickTechnician(cause: RootCause, seed: FleetSeed): User {
  const users = [...seed.users, ...seed.drivers];
  const entry = seed.tech_roster.find((t) => t.skills.includes(cause)) ?? seed.tech_roster[0];
  const user = users.find((u) => u.id === entry.user_id);
  if (!user) throw new Error(`tech_roster user ${entry.user_id} not in users`);
  return user;
}

export interface ScheduleArgs {
  rcaCase: RcaCase;
  kind: ScheduledVisit["kind"];
  visitId: string;
  seed: FleetSeed;
  now: Date;
  /** Forces photos (e.g. a remote fix already failed, so the diagnosis is in doubt). */
  photosRequired?: boolean;
  withEngineer?: boolean;
}

export function scheduleVisit(a: ScheduleArgs): ScheduledVisit {
  const c = a.rcaCase;
  const cause = c.hypothesis?.root_cause ?? "unknown";
  const slot = nextSlot(a.now);
  if (a.kind === "hq_recovery") {
    const driver = a.seed.drivers[0];
    if (!driver) throw new Error("no driver in seed");
    return {
      visit_id: a.visitId,
      case_id: c.case_id,
      vin: c.vin,
      kind: "hq_recovery",
      assignee: driver,
      slot_start: slot.start,
      slot_end: slot.end,
      brief: `Recover ${c.vin} (${c.asset_id}) from ${c.site} to Base HQ. Replacement approved by ops and engineering after ${cause.replace(/_/g, " ")}.`,
      bring: "Replacement unit and isolation kit",
      checklist: [
        "Bring a replacement unit on allow-listed firmware",
        "Confirm the unit is isolated before removal",
        "Photo the unit before and after swap",
        "Confirm the replacement reports online",
      ],
      photos_required: false,
      state: "scheduled",
    };
  }
  const assignee = pickTechnician(cause, a.seed);
  const [bring, ...checklist] = (c.followUp && followUps[c.followUp]) ??
    kits[c.hypothesis?.problem ?? "unclear"] ?? [
      "Meter, test leads and service tool",
      "Inspect the unit",
      "Record active faults",
      "Check the readings with engineering",
    ];
  const photos = a.photosRequired || photosRequiredFor(cause);
  if (photos) checklist.push("Attach inspection photos (simulated)");
  const failed = c.gameplan?.steps.filter((s) => s.state === "failed").map((s) => s.action) ?? [];
  const tried = failed.length ? ` Earlier work: ${failed.join(", ")} did not clear it.` : "";
  return {
    visit_id: a.visitId,
    case_id: c.case_id,
    vin: c.vin,
    kind: "tech_visit",
    assignee,
    slot_start: slot.start,
    slot_end: slot.end,
    brief: `${c.vin} at ${c.site} is faulted; working hypothesis ${cause.replace(/_/g, " ")} (confidence ${(c.hypothesis?.confidence ?? 0).toFixed(2)}).${tried}${a.withEngineer ? " Engineer joins by phone." : ""}`,
    checklist,
    bring,
    photos_required: photos,
    state: "scheduled",
  };
}
