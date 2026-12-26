import type { Row } from "../sim/core-pack.js";
import { previewPacket, type PacketPreview } from "../response/packet.js";
import { labels, version } from "./copy.js";

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export interface IntakePreset {
  id: string;
  name: string;
  site: string;
  row: Partial<Row>;
}

export function intakePresets(allowlist: string[]): IntakePreset[] {
  const signedFw = allowlist[0] ?? "core-inv-3.4.20";
  return [
    {
      id: "fan_stall",
      name: "Jammed Fan (Thermal L0)",
      site: "Round Rock, TX (garage)",
      row: {
        fw_version: signedFw,
        t_ambient_c: "33",
        t_intake_c: "35",
        t_heatsink_c: "89",
        t_igbt_a_c: "86",
        t_igbt_b_c: "87",
        t_igbt_c_c: "85",
        t_cell_max_c: "44",
        t_cell_spread_c: "1.4",
        fan_pwm_0: "85",
        fan_pwm_1: "85",
        fan_rpm_0: "35",
        fan_rpm_1: "40",
        fan_current_0_a: "1.45",
        fan_current_1_a: "1.38",
        watchdog_resets: "0",
        can_dropped_frames: "0",
        can_bus_off_count: "0",
        house_load_kw: "6.4",
        overtemp_signature: "Y",
        ct_polarity_reversed: "N",
        gateway_offline: "N",
        checklist_complete: "Y",
      },
    },
    {
      id: "igbt_outlier",
      name: "Hot IGBT Phase B",
      site: "Dallas, TX (exterior wall)",
      row: {
        fw_version: signedFw,
        t_ambient_c: "31",
        t_intake_c: "32",
        t_heatsink_c: "68",
        t_igbt_a_c: "54",
        t_igbt_b_c: "86",
        t_igbt_c_c: "55",
        t_cell_max_c: "39",
        t_cell_spread_c: "1.1",
        fan_pwm_0: "70",
        fan_pwm_1: "70",
        fan_rpm_0: "2850",
        fan_rpm_1: "2810",
        fan_current_0_a: "0.21",
        fan_current_1_a: "0.20",
        watchdog_resets: "0",
        can_dropped_frames: "0",
        can_bus_off_count: "0",
        house_load_kw: "5.8",
        overtemp_signature: "N",
        ct_polarity_reversed: "N",
        gateway_offline: "N",
        checklist_complete: "Y",
      },
    },
    {
      id: "unsigned_fw",
      name: "Unsigned FW (L3 Eng OTA)",
      site: "Houston, TX (garage)",
      row: {
        fw_version: "core-inv-3.1.4-rc2",
        t_ambient_c: "30",
        t_intake_c: "31",
        t_heatsink_c: "46",
        t_igbt_a_c: "47",
        t_igbt_b_c: "48",
        t_igbt_c_c: "46",
        t_cell_max_c: "36",
        t_cell_spread_c: "0.9",
        fan_pwm_0: "40",
        fan_pwm_1: "40",
        fan_rpm_0: "1900",
        fan_rpm_1: "1950",
        fan_current_0_a: "0.14",
        fan_current_1_a: "0.14",
        watchdog_resets: "0",
        can_dropped_frames: "0",
        can_bus_off_count: "0",
        house_load_kw: "4.5",
        overtemp_signature: "N",
        ct_polarity_reversed: "N",
        gateway_offline: "N",
        checklist_complete: "Y",
      },
    },
    {
      id: "wdt_reboot",
      name: "Controller WDT Loop (Remote L2)",
      site: "Austin, TX (utility room)",
      row: {
        fw_version: signedFw,
        t_ambient_c: "27",
        t_intake_c: "28",
        t_heatsink_c: "43",
        t_igbt_a_c: "44",
        t_igbt_b_c: "44",
        t_igbt_c_c: "43",
        t_cell_max_c: "34",
        t_cell_spread_c: "0.8",
        fan_pwm_0: "35",
        fan_pwm_1: "35",
        fan_rpm_0: "1600",
        fan_rpm_1: "1620",
        fan_current_0_a: "0.13",
        fan_current_1_a: "0.13",
        watchdog_resets: "4",
        can_dropped_frames: "0",
        can_bus_off_count: "0",
        house_load_kw: "4.1",
        overtemp_signature: "N",
        ct_polarity_reversed: "N",
        gateway_offline: "N",
        checklist_complete: "Y",
      },
    },
    {
      id: "blocked_intake",
      name: "Blocked Air Intake",
      site: "Katy, TX (garage)",
      row: {
        fw_version: signedFw,
        t_ambient_c: "32",
        t_intake_c: "45",
        t_heatsink_c: "79",
        t_igbt_a_c: "75",
        t_igbt_b_c: "76",
        t_igbt_c_c: "75",
        t_cell_max_c: "42",
        t_cell_spread_c: "1.5",
        fan_pwm_0: "90",
        fan_pwm_1: "90",
        fan_rpm_0: "3100",
        fan_rpm_1: "3050",
        fan_current_0_a: "0.24",
        fan_current_1_a: "0.23",
        watchdog_resets: "0",
        can_dropped_frames: "0",
        can_bus_off_count: "0",
        house_load_kw: "6.0",
        overtemp_signature: "N",
        ct_polarity_reversed: "N",
        gateway_offline: "N",
        checklist_complete: "Y",
      },
    },
  ];
}

export function renderPreviewBox(preview: PacketPreview): string {
  return `
    <div class="intake-preview ${preview.remoteAllowed ? "ok" : "blocked"}">
      <div class="ip-head">
        <strong>Live Detector Preview</strong>
        <span class="pill ${preview.remoteAllowed ? "pill-ok" : "pill-danger"}">
          ${preview.remoteAllowed ? "Remote Eligible" : "Remote Blocked (Safety / On-Site)"}
        </span>
      </div>
      <div class="ip-grid">
        <div><span>Detected Issue</span><b>${esc(labels[preview.problem])}</b></div>
        <div><span>Root Cause Class</span><code>${esc(preview.rootCause)}</code></div>
        <div><span>Confidence</span><b>${Math.round(preview.confidence * 100)}%</b></div>
      </div>
      <p class="ip-summary">${esc(preview.summary)}</p>
      <div class="ip-codes">${preview.codes.map((c) => `<code>${esc(c)}</code>`).join("")}</div>
    </div>`;
}

export function intakeDialogHtml(allowlist: string[], nextVin: string): string {
  const presets = intakePresets(allowlist);
  const p = presets[0];
  const signedFw = allowlist[0] ?? "core-inv-3.4.20";
  const initialPreview = previewPacket({ ...p.row, vin: nextVin }, allowlist, nextVin);

  return `
    <form class="intake-form" data-intake-form>
      <div class="dlg-head">
        <div>
          <h2 id="prompt">Ingest Fault Telemetry Packet</h2>
          <p class="dlg-sub">Run ARCA's deterministic detectors and policy gate on a custom unit packet.</p>
        </div>
        <button type="button" class="icon-close" data-cancel aria-label="Close">×</button>
      </div>
      <div class="intake-tabs" role="tablist">
        <button type="button" role="tab" aria-selected="true" data-intaketab="form">Sensor Form</button>
        <button type="button" role="tab" aria-selected="false" data-intaketab="raw">Paste JSON / CSV</button>
      </div>

      <div data-intake-pane="form">
        <div class="preset-bar">
          <span>Quick load:</span>
          ${presets.map((pr) => `<button type="button" class="chip" data-preset="${pr.id}">${esc(pr.name)}</button>`).join("")}
        </div>
        <div class="fgrid">
          <label>VIN<input name="vin" value="${esc(nextVin)}" required /></label>
          <label>Site / City<input name="site" value="${esc(p.site)}" required /></label>
          <label>Firmware
            <input name="fw_version" list="fw-options" value="${esc(p.row.fw_version ?? signedFw)}" required />
            <datalist id="fw-options">
              ${allowlist.map((fw) => `<option value="${esc(fw)}">Signed (${esc(version(fw))})</option>`).join("")}
              <option value="core-inv-3.1.4-rc2">Unsigned test build</option>
            </datalist>
          </label>
          <label>Heatsink (°C)<input name="t_heatsink_c" type="number" step="any" value="${esc(p.row.t_heatsink_c ?? "48")}" /></label>
          <label>Ambient (°C)<input name="t_ambient_c" type="number" step="any" value="${esc(p.row.t_ambient_c ?? "32")}" /></label>
          <label>Intake (°C)<input name="t_intake_c" type="number" step="any" value="${esc(p.row.t_intake_c ?? "34")}" /></label>
          <label>IGBT A (°C)<input name="t_igbt_a_c" type="number" step="any" value="${esc(p.row.t_igbt_a_c ?? "50")}" /></label>
          <label>IGBT B (°C)<input name="t_igbt_b_c" type="number" step="any" value="${esc(p.row.t_igbt_b_c ?? "50")}" /></label>
          <label>IGBT C (°C)<input name="t_igbt_c_c" type="number" step="any" value="${esc(p.row.t_igbt_c_c ?? "50")}" /></label>
          <label>Cell Max (°C)<input name="t_cell_max_c" type="number" step="any" value="${esc(p.row.t_cell_max_c ?? "38")}" /></label>
          <label>Cell Spread (°C)<input name="t_cell_spread_c" type="number" step="any" value="${esc(p.row.t_cell_spread_c ?? "1.2")}" /></label>
          <label>House Load (kW)<input name="house_load_kw" type="number" step="any" value="${esc(p.row.house_load_kw ?? "5.5")}" /></label>
          <label>Fan PWM (%)<input name="fan_pwm_0" type="number" min="0" max="100" value="${esc(p.row.fan_pwm_0 ?? "60")}" /></label>
          <label>Fan RPM<input name="fan_rpm_0" type="number" min="0" value="${esc(p.row.fan_rpm_0 ?? "2200")}" /></label>
          <label>Fan Current (A)<input name="fan_current_0_a" type="number" step="any" min="0" value="${esc(p.row.fan_current_0_a ?? "0.18")}" /></label>
          <label>WDT Resets<input name="watchdog_resets" type="number" min="0" value="${esc(p.row.watchdog_resets ?? "0")}" /></label>
          <label>CAN Drops<input name="can_dropped_frames" type="number" min="0" value="${esc(p.row.can_dropped_frames ?? "0")}" /></label>
          <label>CAN Bus-Off<input name="can_bus_off_count" type="number" min="0" value="${esc(p.row.can_bus_off_count ?? "0")}" /></label>
        </div>
        <div class="fchecks">
          <label><input type="checkbox" name="overtemp_signature" ${p.row.overtemp_signature === "Y" ? "checked" : ""} /> Overtemp alarm active</label>
          <label><input type="checkbox" name="ct_polarity_reversed" ${p.row.ct_polarity_reversed === "Y" ? "checked" : ""} /> CT polarity reversed</label>
          <label><input type="checkbox" name="gateway_offline" ${p.row.gateway_offline === "Y" ? "checked" : ""} /> Gateway offline</label>
          <label><input type="checkbox" name="checklist_incomplete" ${p.row.checklist_complete === "N" ? "checked" : ""} /> Commissioning incomplete</label>
        </div>
      </div>

      <div data-intake-pane="raw" hidden>
        <label>Paste JSON object, 2-line CSV (header + row), or key=value telemetry
          <textarea name="raw_packet" rows="7" placeholder='{"vin":"BP-LIVE-0099","site":"San Antonio, TX (garage)","t_heatsink_c":"91","fan_pwm_0":"85","fan_rpm_0":"25","fan_current_0_a":"1.5","overtemp_signature":"Y"}'></textarea>
        </label>
        <p class="field-err" data-raw-err hidden></p>
      </div>

      <div id="intake-preview">${renderPreviewBox(initialPreview)}</div>

      <div class="acts dlg-foot">
        <button class="btn" type="submit">Diagnose &amp; Add to Queue</button>
        <button type="button" class="btn2" data-cancel>Cancel</button>
      </div>
    </form>`;
}
