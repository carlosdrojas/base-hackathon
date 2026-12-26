import type { Row } from "../sim/core-pack.js";
import type { RcaCase, ResponseState } from "../response/types.js";
import {
  CAN_DROPPED_FRAMES_MIN,
  CELL_OVERTEMP_C,
  CELL_SPREAD_C,
  FAN_DRIVE_MIN_PCT,
  FAN_STALL_MAX_RPM,
  FAN_STALL_MIN_A,
  GRID_HZ_MAX,
  GRID_HZ_MIN,
  GRID_VOLTAGE_MAX_V,
  GRID_VOLTAGE_MIN_V,
  HOUSE_LOAD_ISLANDING_KW,
  MODULE_OUTLIER_C,
} from "../field-rca/detectors/thresholds.js";
import { version } from "./copy.js";

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

const n = (v: string | undefined) => {
  if (v == null || v.trim() === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

type Tone = "ok" | "warn" | "trip";

interface ReadingRow {
  label: string;
  value: string;
  limit: string;
  tone: Tone;
}

export function telemetryRows(p: Row, allowlist: string[]): ReadingRow[] {
  const rows: ReadingRow[] = [];
  const amb = n(p.t_ambient_c);
  const intake = n(p.t_intake_c);
  const hs = n(p.t_heatsink_c);
  const a = n(p.t_igbt_a_c);
  const b = n(p.t_igbt_b_c);
  const c = n(p.t_igbt_c_c);
  const cellMax = n(p.t_cell_max_c);
  const cellSpread = n(p.t_cell_spread_c);
  const iPack = n(p.i_pack_a);
  const pwm0 = n(p.fan_pwm_0);
  const pwm1 = n(p.fan_pwm_1);
  const rpm0 = n(p.fan_rpm_0);
  const rpm1 = n(p.fan_rpm_1);
  const cur0 = n(p.fan_current_0_a);
  const cur1 = n(p.fan_current_1_a);
  const lineV = n(p.line_voltage_v);
  const hz = n(p.hz);
  const load = n(p.house_load_kw);
  const wdt = n(p.watchdog_resets) ?? 0;
  const canDrop = n(p.can_dropped_frames) ?? 0;
  const canBus = n(p.can_bus_off_count) ?? 0;

  if (hs !== null) {
    const tone: Tone = p.overtemp_signature === "Y" || hs >= 82 ? "trip" : hs >= 70 ? "warn" : "ok";
    rows.push({
      label: "Heatsink",
      value: `${hs.toFixed(1)} °C`,
      limit: p.overtemp_signature === "Y" ? "Overtemp latch" : "< 82 °C",
      tone,
    });
  }

  if (amb !== null && intake !== null) {
    const dt = intake - amb;
    const tone: Tone = p.evt_intake_restricted === "1" || dt >= 8 ? "trip" : amb >= 40 ? "warn" : "ok";
    rows.push({
      label: "Intake / Ambient",
      value: `${intake.toFixed(1)} / ${amb.toFixed(1)} °C (${dt >= 0 ? "+" : ""}${dt.toFixed(1)}° Δ)`,
      limit: "Δ < 8 °C",
      tone,
    });
  }

  if (a !== null && b !== null && c !== null) {
    const sorted = [a, b, c].sort((x, y) => y - x);
    const delta = sorted[0] - sorted[1];
    const tone: Tone = delta >= MODULE_OUTLIER_C ? "trip" : delta >= 8 ? "warn" : "ok";
    rows.push({
      label: "IGBT A / B / C",
      value: `${a.toFixed(0)} / ${b.toFixed(0)} / ${c.toFixed(0)} °C (Δ ${delta.toFixed(1)}°)`,
      limit: `Δ < ${MODULE_OUTLIER_C} °C`,
      tone,
    });
  }

  if (cellSpread !== null || cellMax !== null) {
    const cellHot = cellMax !== null && cellMax > CELL_OVERTEMP_C && Math.abs(iPack ?? 0) > 0.5;
    const tone: Tone =
      cellHot || (cellSpread !== null && cellSpread > CELL_SPREAD_C)
        ? "trip"
        : cellSpread !== null && cellSpread > 5
          ? "warn"
          : "ok";
    rows.push({
      label: "Cell Max / Spread",
      value: `${cellMax !== null ? `${cellMax.toFixed(1)} °C` : "—"} · ${cellSpread !== null ? `${cellSpread.toFixed(1)} °C spread` : "—"}`,
      limit: `≤ ${CELL_OVERTEMP_C} °C · Δ ≤ ${CELL_SPREAD_C} °C`,
      tone,
    });
  }

  if (rpm0 !== null && rpm1 !== null) {
    const stalled =
      ((pwm0 ?? 0) >= FAN_DRIVE_MIN_PCT && rpm0 <= FAN_STALL_MAX_RPM && (cur0 ?? 0) >= FAN_STALL_MIN_A) ||
      ((pwm1 ?? 0) >= FAN_DRIVE_MIN_PCT && rpm1 <= FAN_STALL_MAX_RPM && (cur1 ?? 0) >= FAN_STALL_MIN_A);
    const missing = p.evt_fan_missing === "1" || p.evt_fan_unplugged === "1";
    const tone: Tone = stalled || missing ? "trip" : "ok";
    const curStr = cur0 !== null && cur1 !== null ? ` · ${cur0.toFixed(2)}/${cur1.toFixed(2)} A` : "";
    const pwmStr = pwm0 !== null ? ` @ ${pwm0.toFixed(0)}% PWM` : "";
    rows.push({
      label: "Cooling Fans 0 / 1",
      value: `${rpm0.toFixed(0)} / ${rpm1.toFixed(0)} rpm${curStr}${pwmStr}`,
      limit: missing ? "Not detected" : `Stall ≥ ${FAN_STALL_MIN_A} A`,
      tone,
    });
  }

  if (lineV !== null || hz !== null) {
    const vBad = lineV !== null && (lineV < GRID_VOLTAGE_MIN_V || lineV > GRID_VOLTAGE_MAX_V);
    const fBad = hz !== null && (hz < GRID_HZ_MIN || hz > GRID_HZ_MAX);
    rows.push({
      label: "Grid Line / Freq",
      value: `${lineV !== null ? `${lineV.toFixed(1)} V` : "—"} · ${hz !== null ? `${hz.toFixed(2)} Hz` : "—"}`,
      limit: `${GRID_VOLTAGE_MIN_V}–${GRID_VOLTAGE_MAX_V} V`,
      tone: vBad || fBad ? "warn" : "ok",
    });
  }

  if (load !== null && load > 0) {
    rows.push({
      label: "House Load",
      value: `${load.toFixed(1)} kW${p.islanding_failed === "Y" ? " · island trip" : ""}`,
      limit: `≤ ${HOUSE_LOAD_ISLANDING_KW} kW`,
      tone: load > HOUSE_LOAD_ISLANDING_KW ? "warn" : "ok",
    });
  }

  const fw = p.fw_version || "unknown";
  const signed = allowlist.includes(fw);
  rows.push({
    label: "Firmware",
    value: `${version(fw)} (${signed ? "signed" : "unsigned"})`,
    limit: `Target ${version(allowlist[0] ?? "")}`,
    tone: signed ? "ok" : "warn",
  });

  rows.push({
    label: "Controller / CAN",
    value: `WDT ${wdt} · CAN drop ${canDrop} · bus-off ${canBus}`,
    limit: `Drops < ${CAN_DROPPED_FRAMES_MIN}`,
    tone: canBus > 0 || canDrop >= CAN_DROPPED_FRAMES_MIN ? "trip" : wdt >= 2 ? "warn" : "ok",
  });

  if (p.ct_polarity_reversed === "Y") {
    rows.push({ label: "CT Orientation", value: "Reversed polarity", limit: "Forward", tone: "trip" });
  }
  if (p.gateway_offline === "Y") {
    rows.push({ label: "Gateway Link", value: "Offline / stale", limit: "Online", tone: "trip" });
  }
  if (p.checklist_complete === "N") {
    rows.push({ label: "Commissioning", value: "Checklist incomplete", limit: "Complete", tone: "warn" });
  }

  return rows;
}

export function evidencePanel(
  c: RcaCase,
  p: Row,
  state: ResponseState,
  activeTab: "readings" | "trace",
) {
  const allowlist = state.fw_allowlist ?? [];
  const unit = state.fleet.find((u) => u.vin === c.vin);
  const rows = telemetryRows(p, allowlist);
  const h = c.hypothesis!;
  const codes = unit?.active_fault_codes ?? [];

  const readingsHtml = `
    <div class="tgrid">
      <table class="ttable">
        <thead><tr><th>Channel</th><th>Measured</th><th>Threshold</th></tr></thead>
        <tbody>
          ${rows
            .map(
              (r) =>
                `<tr class="t-${r.tone}"><td>${esc(r.label)}</td><td><strong>${esc(r.value)}</strong></td><td>${esc(r.limit)}</td></tr>`,
            )
            .join("")}
        </tbody>
      </table>
      ${
        codes.length
          ? `<div class="codes"><span>Active fault flags</span><div>${codes.map((cd) => `<code>${esc(cd)}</code>`).join("")}</div></div>`
          : `<div class="codes"><span>Active fault flags</span><div><code class="ok">NONE (CLEARED)</code></div></div>`
      }
    </div>`;

  const traceHtml = `
    <div class="trace">
      <div class="trace-meta">
        <div><span>Root cause class</span><code>${esc(h.root_cause)}</code></div>
        <div><span>Confidence</span><strong>${Math.round(h.confidence * 100)}%</strong></div>
        <div><span>Detector</span><strong>${esc(h.source === "task1" ? "Deterministic (Task 1)" : h.source)}</strong></div>
        <div><span>Plan source</span><strong>${esc(c.gameplan?.source ?? "playbook")}</strong></div>
      </div>
      <ul class="ev-list">
        ${h.evidence.map((line) => `<li>${esc(line)}</li>`).join("")}
      </ul>
    </div>`;

  return `
    <section class="ev-panel" aria-label="Telemetry and detector evidence">
      <div class="ev-tabs" role="tablist">
        <button role="tab" aria-selected="${activeTab === "readings"}" data-evtab="readings">Telemetry Readings</button>
        <button role="tab" aria-selected="${activeTab === "trace"}" data-evtab="trace">Detector Trace</button>
      </div>
      <div class="ev-body">${activeTab === "readings" ? readingsHtml : traceHtml}</div>
    </section>`;
}
