import type { Row } from "../sim/core-pack.js";
import type { Hypothesis, RcaCase } from "./types.js";

// Refine the broad diagnosis with observations, without inferring a disposition.
export function problemFor(p: Row, h: Hypothesis) {
  if (h.signal) return h.signal;
  if (p.evt_fan_missing === "1") return "missingFans";
  if (p.evt_fan_unplugged === "1") return "fanPower";
  if (p.evt_sensor_implausible === "1") return "sensor";
  if (p.evt_intake_restricted === "1") return "intake";
  if (h.root_cause === "thermal_or_safety_event")
    return p.fw_on_signed_manifest === "N" ? "heatFirmware" : "alarm";
  if (p.ct_polarity_reversed === "Y") return "polarity";
  if (p.gateway_offline === "Y") return "offline";
  if (+p.can_bus_off_count) return "linkOff";
  if (+p.can_dropped_frames) return "drops";
  switch (h.root_cause) {
    case "install_commissioning_incomplete":
      return "setup";
    case "fw_version_mismatch":
      return "firmware";
    case "fw_soft_fault_reboot_candidate":
      return "restarts";
    case "grid_or_home_side_condition":
      return "home";
    case "true_hardware_defect":
      return "persistent";
    case "no_fault_found":
      if (+p.watchdog_resets === 1) return "once";
      if (+p.t_ambient_c >= 40) return "warm";
  }
  return "unclear";
}

export type Problem = ReturnType<typeof problemFor>;
export function urgent(c: RcaCase) {
  return c.gameplan?.level === "L0" || c.hypothesis?.signal === "hotModule" || c.followUp === "unsafe";
}
