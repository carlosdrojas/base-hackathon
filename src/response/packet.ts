// Pure telemetry packet helpers shared by Node pack loading and browser live fault intake.
// Zero Node.js imports so esbuild can bundle this directly for the browser console.

import { evidenceFromPacketRow } from "../field-rca/detectors/from-packet.js";
import { hardwareSignal, runDetectors } from "../field-rca/detectors/run.js";
import {
  CELL_OVERTEMP_C,
  CELL_SPREAD_C,
  FAN_DRIVE_MIN_PCT,
  FAN_STALL_MAX_RPM,
  FAN_STALL_MIN_A,
  MODULE_OUTLIER_C,
} from "../field-rca/detectors/thresholds.js";
import { problemFor, type Problem } from "./problem.js";
import type { Hypothesis, PlantableFault, RootCause } from "./types.js";

export type Row = Record<string, string>;

const yes = (v: string | undefined) => ["y", "yes", "true", "1"].includes((v ?? "").trim().toLowerCase());
const num = (v: string | undefined, fallback: number) => {
  if (v == null || v.trim() === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** Codes a device would report, from the packet's detector bits and fixture flags. */
export function packetCodes(row: Row): string[] {
  const codes = Object.keys(row)
    .filter((k) => k.startsWith("evt_") && !["", "0", "0.0"].includes(row[k]))
    .map((k) => `CORE ${k.slice(4).toUpperCase()}`);
  if (Number(row.watchdog_resets) > 0) codes.push(`CORE WDT_RESET x${row.watchdog_resets}`);
  if (Number(row.can_bus_off_count) > 0) codes.push("CORE CAN_BUS_OFF");
  if (Number(row.can_dropped_frames) > 0) codes.push("CORE CAN_DROPS");
  if (row.fw_on_signed_manifest === "N") codes.push("CORE FW_NOT_SIGNED");
  if (row.checklist_complete === "N") codes.push("CORE COMMISSIONING_INCOMPLETE");
  if (yes(row.gateway_offline)) codes.push("CORE GATEWAY_OFFLINE");
  return codes.length ? codes : ["CORE FAULT_FLAG"];
}

/** Normalize a partial or raw telemetry packet into a complete Core-pack-compatible Row. */
export function normalizePacketRow(input: Partial<Row>, allowlist: string[], defaultVin: string): Row {
  const clean: Row = {};
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined && v !== null) clean[k.trim()] = String(v).trim();
  }

  const vin = (clean.vin || defaultVin).toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32) || defaultVin;
  const fw = clean.fw_version || allowlist[0] || "core-inv-3.4.20";
  const fwSigned = clean.fw_on_signed_manifest
    ? yes(clean.fw_on_signed_manifest)
      ? "Y"
      : "N"
    : allowlist.includes(fw)
      ? "Y"
      : "N";

  const tAmbient = num(clean.t_ambient_c, 32);
  const tIntake = num(clean.t_intake_c, tAmbient + 1);
  const tHeatsink = num(clean.t_heatsink_c, 48);
  const tIgbtA = num(clean.t_igbt_a_c, tHeatsink);
  const tIgbtB = num(clean.t_igbt_b_c, tHeatsink);
  const tIgbtC = num(clean.t_igbt_c_c, tHeatsink);
  const tCellSpread = num(clean.t_cell_spread_c, 1.2);
  const tCellMax = num(clean.t_cell_max_c, Math.max(36, tAmbient + 5 + tCellSpread));
  const fanPwm0 = num(clean.fan_pwm_0, 45);
  const fanPwm1 = num(clean.fan_pwm_1, 45);
  const fanRpm0 = num(clean.fan_rpm_0, 2200);
  const fanRpm1 = num(clean.fan_rpm_1, 2200);
  const fanCur0 = num(clean.fan_current_0_a, 0.16);
  const fanCur1 = num(clean.fan_current_1_a, 0.16);
  const iPack = num(clean.i_pack_a, 14.5);
  const lineV = num(clean.line_voltage_v, 240.1);
  const hz = num(clean.hz, 60.0);
  const houseKw = clean.house_load_kw ?? "";
  const wdt = num(clean.watchdog_resets, 0);
  const canDrop = num(clean.can_dropped_frames, 0);
  const canErr = num(clean.can_error_frames, 0);
  const canBusOff = num(clean.can_bus_off_count, 0);
  const canFlaps = num(clean.can_link_flaps, 0);

  const sortedMods = [tIgbtA, tIgbtB, tIgbtC].sort((a, b) => b - a);
  const modOutlier = sortedMods[0] - sortedMods[1] >= MODULE_OUTLIER_C;
  const fanStall =
    (fanPwm0 >= FAN_DRIVE_MIN_PCT && fanRpm0 <= FAN_STALL_MAX_RPM && fanCur0 >= FAN_STALL_MIN_A) ||
    (fanPwm1 >= FAN_DRIVE_MIN_PCT && fanRpm1 <= FAN_STALL_MAX_RPM && fanCur1 >= FAN_STALL_MIN_A);
  const intakeBlocked = tIntake - tAmbient >= 8;
  const cellGrad = tCellSpread > CELL_SPREAD_C;
  const overtemp =
    yes(clean.overtemp_signature) ||
    yes(clean.evt_over_temp) ||
    tHeatsink >= 82 ||
    (tCellMax > CELL_OVERTEMP_C && Math.abs(iPack) > 0.5);
  const offline = yes(clean.gateway_offline);
  const ctRev = yes(clean.ct_polarity_reversed) || yes(clean.evt_ct_reversed);
  const checklistOk = clean.checklist_complete ? (yes(clean.checklist_complete) ? "Y" : "N") : "Y";
  const selfTestOk = clean.first_boot_self_test_pass ? (yes(clean.first_boot_self_test_pass) ? "Y" : "N") : checklistOk;

  const row: Row = {
    ts_utc: clean.ts_utc || new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    vin,
    p_cmd_w: clean.p_cmd_w || "5200",
    p_ac_w: clean.p_ac_w || (ctRev ? "-5200" : "5200"),
    soc: clean.soc || "0.62",
    v_pack_v: clean.v_pack_v || "382.0",
    i_pack_a: String(iPack),
    v_a_v: clean.v_a_v || String(lineV),
    v_b_v: clean.v_b_v || String(lineV),
    hz: String(hz),
    t_ambient_c: String(tAmbient),
    t_intake_c: String(tIntake),
    t_exhaust_c: clean.t_exhaust_c || String(Math.round((tIntake + tHeatsink) / 2)),
    t_heatsink_c: String(tHeatsink),
    t_igbt_a_c: String(tIgbtA),
    t_igbt_b_c: String(tIgbtB),
    t_igbt_c_c: String(tIgbtC),
    t_cell_min_c: clean.t_cell_min_c || String(Math.max(20, +(tCellMax - tCellSpread).toFixed(1))),
    t_cell_max_c: String(tCellMax),
    t_cell_spread_c: String(tCellSpread),
    delta_t_heatsink_intake_c: clean.delta_t_heatsink_intake_c || String((tHeatsink - tIntake).toFixed(1)),
    fan_pwm_0: String(fanPwm0),
    fan_pwm_1: String(fanPwm1),
    fan_rpm_0: String(fanRpm0),
    fan_rpm_1: String(fanRpm1),
    fan_current_0_a: String(fanCur0),
    fan_current_1_a: String(fanCur1),
    thermal_derate_pct: clean.thermal_derate_pct || (overtemp ? "40" : "0"),
    evt_over_temp: clean.evt_over_temp || (overtemp ? "1" : "0"),
    evt_fan_missing: clean.evt_fan_missing || "0",
    evt_fan_stall: clean.evt_fan_stall || (fanStall ? "1" : "0"),
    evt_fan_unplugged: clean.evt_fan_unplugged || "0",
    evt_intake_restricted: clean.evt_intake_restricted || (intakeBlocked ? "1" : "0"),
    evt_hot_site: clean.evt_hot_site || (tAmbient >= 40 && !overtemp ? "1" : "0"),
    evt_igbt_gradient: clean.evt_igbt_gradient || (modOutlier ? "1" : "0"),
    evt_sensor_implausible: clean.evt_sensor_implausible || "0",
    evt_cell_gradient: clean.evt_cell_gradient || (cellGrad ? "1" : "0"),
    evt_ct_reversed: clean.evt_ct_reversed || (ctRev ? "1" : "0"),
    evt_comms_stale: clean.evt_comms_stale || (offline ? "1" : "0"),
    fw_version: fw,
    hw_rev: clean.hw_rev || "G3",
    faulted: "Y",
    line_voltage_v: String(lineV),
    overtemp_signature: clean.overtemp_signature || (overtemp ? "Y" : "N"),
    ct_polarity_reversed: ctRev ? "Y" : "N",
    checklist_complete: checklistOk,
    first_boot_self_test_pass: selfTestOk,
    gateway_offline: offline ? "Y" : "N",
    boot_reason: clean.boot_reason || (wdt > 0 ? "WDT" : "power_on"),
    watchdog_resets: String(wdt),
    panic_count: clean.panic_count || "0",
    repeated_soft_reset: clean.repeated_soft_reset || (wdt >= 2 ? "Y" : "N"),
    rails_all_present: clean.rails_all_present || "Y",
    rail_missing_when_mated: clean.rail_missing_when_mated || "N",
    rails_healthy: clean.rails_healthy || "Y",
    can_error_frames: String(canErr),
    can_dropped_frames: String(canDrop),
    can_bus_off_count: String(canBusOff),
    can_missing_nodes: clean.can_missing_nodes || "",
    can_link_flaps: String(canFlaps),
    house_load_kw: houseKw,
    islanding_failed: clean.islanding_failed || (Number(houseKw) > 11 ? "Y" : "N"),
    reboot_playbook_done: clean.reboot_playbook_done || "N",
    reseat_playbook_done: clean.reseat_playbook_done || "N",
    fault_repeated_after_both: clean.fault_repeated_after_both || "N",
    fw_on_signed_manifest: fwSigned,
  };
  return row;
}

/** Parse pasted JSON object or 2-line CSV (header + row) into a partial packet row. */
export function parsePacketInput(raw: string): { row: Partial<Row>; site?: string } {
  const text = raw.trim();
  if (!text) throw new Error("Paste a JSON object or CSV telemetry row.");
  if (text.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Invalid JSON syntax.");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("JSON must be a single object of telemetry fields.");
    }
    const obj = parsed as Record<string, unknown>;
    const row: Partial<Row> = {};
    let site: string | undefined;
    for (const [k, v] of Object.entries(obj)) {
      if (k === "site" && typeof v === "string") {
        site = v.trim();
        continue;
      }
      if (v !== undefined && v !== null) row[k] = String(v);
    }
    return { row, site };
  }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length >= 2 && lines[0].includes(",")) {
    const cols = lines[0].split(",").map((c) => c.trim());
    const vals = lines[1].split(",").map((v) => v.trim());
    const row: Partial<Row> = {};
    let site: string | undefined;
    cols.forEach((c, i) => {
      if (!c) return;
      if (c === "site") site = vals[i] ?? "";
      else row[c] = vals[i] ?? "";
    });
    return { row, site };
  }

  // Fallback: key=value or key: value lines
  const row: Partial<Row> = {};
  let site: string | undefined;
  for (const line of lines) {
    const m = line.match(/^([a-zA-Z0-9_]+)\s*[:=]\s*(.+)$/);
    if (!m) continue;
    if (m[1] === "site") site = m[2].trim();
    else row[m[1]] = m[2].trim();
  }
  if (!Object.keys(row).length) {
    throw new Error("Could not parse input. Paste a JSON object, a 2-line CSV (header + row), or key=value lines.");
  }
  return { row, site };
}

export interface PacketPreview {
  row: Row;
  rootCause: RootCause;
  problem: Problem;
  confidence: number;
  summary: string;
  differentials: string[];
  remoteAllowed: boolean;
  codes: string[];
}

/** Run the real deterministic detectors on a draft packet without mutating session state. */
export function previewPacket(input: Partial<Row>, allowlist: string[], defaultVin = "BP-LIVE-NEW"): PacketPreview {
  const row = normalizePacketRow(input, allowlist, defaultVin);
  const ev = evidenceFromPacketRow(row);
  const run = runDetectors(ev, { signedForAllRevs: allowlist });
  const sig = hardwareSignal(ev);
  const rc = run.decision.rootCauseClass as RootCause;
  const hyp: Hypothesis = {
    case_id: "PREVIEW",
    vin: row.vin,
    signal: sig,
    root_cause: rc,
    confidence: run.decision.confidence,
    evidence: [run.decision.summary],
    fw_version: row.fw_version,
    source: "task1",
  };
  const problem = problemFor(row, hyp);
  const codes = packetCodes(row);
  const safety =
    rc === "thermal_or_safety_event" ||
    sig === "hotModule" ||
    codes.some((c) => ["CORE OVER_TEMP", "CORE IGBT_GRADIENT", "CORE CELL_GRADIENT"].includes(c));
  const remoteAllowed = !safety && rc !== "unknown" && run.decision.confidence >= 0.5;
  return {
    row,
    rootCause: rc,
    problem,
    confidence: run.decision.confidence,
    summary: run.decision.summary,
    differentials: run.decision.differentials,
    remoteAllowed,
    codes,
  };
}

/** Derive realistic simulated device behavior for a newly ingested custom unit (never used for diagnosis). */
export function simFaultForPacket(row: Row, allowlist: string[]): PlantableFault {
  const ev = evidenceFromPacketRow(row);
  const run = runDetectors(ev, { signedForAllRevs: allowlist });
  const rc = run.decision.rootCauseClass as RootCause;
  if (rc === "unknown") return "can_link_unreliable";
  return rc;
}
