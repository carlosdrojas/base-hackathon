import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { openEvidenceCase } from "./evidence-pack.js";

function loadCsv(file: string): Record<string, string>[] {
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const cols = header?.split(",") ?? [];
  return lines.map((line) => {
    const cells = line.split(",");
    const row: Record<string, string> = {};
    cols.forEach((col, index) => {
      row[col] = cells[index] ?? "";
    });
    return row;
  });
}

const rows = loadCsv(path.join(process.cwd(), "data_input", "packet_at_fault_time.csv"));
const allowlist = (JSON.parse(fs.readFileSync(path.join(process.cwd(), "data_input", "fw_allowlist.json"), "utf8")) as {
  signedForAllRevs: string[];
}).signedForAllRevs;

function row(vin: string): Record<string, string> {
  const found = rows.find((item) => item.vin === vin);
  assert.ok(found, vin);
  return found;
}

const packKeys = [
  "vin",
  "hw_rev",
  "fw_version",
  "fw_allowlist",
  "fault_code",
  "boot_reason",
  "uptime_s",
  "can",
  "thermal_c",
  "grid_v",
  "soc",
  "connectivity",
  "commissioning_complete",
  "recent_reboots_24h",
  "l0_flags",
];

describe("evidence pack", () => {
  it("builds the bus-off case from the CSV row and the packet fixture", () => {
    const opened = openEvidenceCase(row("BP-CORE-9003-03"), { allowlist });
    assert.deepEqual(Object.keys(opened.evidence).sort(), [...packKeys].sort());
    assert.equal(opened.evidence.fault_code, "CAN_TIMEOUT");
    assert.equal(opened.evidence.boot_reason, "watchdog");
    assert.equal(opened.evidence.uptime_s, 412);
    assert.equal(opened.evidence.can.bus_off, 1);
    assert.deepEqual(opened.evidence.can.missing_nodes, ["bms"]);
    assert.equal(opened.evidence.can.error_frames_per_min, 180);
    assert.equal(opened.evidence.grid_v, Number(row("BP-CORE-9003-03").line_voltage_v));
    assert.notEqual(opened.evidence.grid_v, Number(row("BP-CORE-9003-03").v_c_v));
    assert.equal(opened.logs[0]?.id, "bus-off");
    assert.match(opened.logs[0]?.text ?? "", /node bms missing/);
    assert.equal(opened.case_id, "rca-BP-CORE-9003-03");
  });

  it("attaches the canned log that matches the pack", () => {
    assert.equal(openEvidenceCase(row("BP-CORE-9002-02"), { allowlist }).logs[0]?.id, "watchdog");
    assert.equal(openEvidenceCase(row("BP-CORE-00016-57"), { allowlist }).logs[0]?.id, "cell-overtemp");
    assert.equal(openEvidenceCase(row("BP-CORE-00011-22"), { allowlist }).logs[0]?.id, "nff");
    assert.equal(openEvidenceCase(row("BP-CORE-00016-57"), { allowlist }).evidence.l0_flags.includes("overtemp"), true);
  });
});
