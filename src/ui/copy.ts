import type { Row } from "../sim/core-pack.js";
import type { Problem } from "../response/problem.js";
import type { ActionType, VisitOutcome, RcaCase } from "../response/types.js";

export const labels: Record<Problem, string> = {
  missingFans: "Overheating, no fans fitted",
  fanPower: "Overheating, fans lost power",
  hotModule: "One power module overheating",
  unevenCells: "Cells heating unevenly",
  stalledFan: "Fans barely turning",
  intake: "Air intake blocked",
  sensor: "Temperature looks wrong",
  alarm: "Heat alarm, readings look normal",
  heatFirmware: "Heat alarm, old firmware",
  polarity: "Current sensor backwards",
  offline: "Stopped reporting",
  firmware: "Unapproved firmware",
  restarts: "Keeps restarting",
  linkOff: "Internal link shut off",
  drops: "Losing internal messages",
  setup: "Installation unfinished",
  persistent: "Still faulty after two fixes",
  warm: "Hot garage",
  home: "High home power use",
  once: "Restarted once",
  unclear: "Cause unclear",
};

export const actions: Record<ActionType, string> = {
  reboot: "a remote restart",
  ota_to_allowlisted: "a firmware update",
  monitor: "monitoring",
  request_log_dump: "a log check",
  can_health_query: "a link test",
  dispatch_tech: "a visit",
  hq_recovery: "the return",
  engineer_bug_report: "a report",
};
export const findings = {
  hardware: "Confirmed failed hardware",
  wiring: "Wiring problem",
  cooling: "Cooling problem",
  other: "Something else",
};
export const reasons = {
  access: "Couldn't get access",
  parts: "Missing parts",
  did_not_know: "Need more information",
  unsafe: "Unsafe to continue",
  needs_engineer: "Need an engineer",
};
export const followUp: Record<NonNullable<RcaCase["followUp"]>, string> = {
  access: "Confirm access before sending someone back.",
  parts: "Check that the missing parts are available before the next visit.",
  did_not_know: "Review the instructions with engineering before another visit.",
  unsafe: "Have engineering review safety before another visit.",
  needs_engineer: "Arrange for an engineer to join the next check.",
  wiring: "Send someone back with a wiring kit to check the new finding.",
  cooling: "Check the cooling system with a spare fan and temperature probe.",
  other: "Review the technician’s note with engineering and schedule a follow-up.",
  recheck:
    "The battery still reports the fault after the repair. Send someone back to check it with engineering.",
};

export function report(o: VisitOutcome) {
  if (o.incomplete_reason) return reasons[o.incomplete_reason];
  if (o.finding) return findings[o.finding];
  return "Reported a fix";
}

export const version = (fw: string) => fw.replace("core-inv-", "");
export const place = (c: RcaCase) =>
  c.site.replace(", TX (", ", ").replace(")", "").replace("interior utility", "utility room");

export function describe(problem: Problem, p: Row) {
  const heat = Math.round(+p.t_heatsink_c) + "°C",
    air = Math.round(+p.t_ambient_c) + "°C";
  const fw = version(p.fw_version);
  function show(
    part: string,
    title: string,
    why: string,
    visit = "Check the battery on site before deciding what to replace.",
    value = "",
  ) {
    return { part, title, why, visit, value };
  }
  switch (problem) {
    case "hotModule":
      return show(
        "mods",
        "One of three power modules is running far too hot",
        `The modules read ${[p.t_igbt_a_c, p.t_igbt_b_c, p.t_igbt_c_c].map((t) => Math.round(+t) + "°C").join(", ")}. They share the same air and fans. That points to a problem in the hottest module.`,
        "This looks like failed hardware. Someone needs to confirm it before the battery comes back.",
      );
    case "unevenCells":
      return show(
        "cells",
        "The battery cells are heating unevenly",
        `The hottest and coolest cells are ${(+p.t_cell_spread_c).toFixed(1)}°C apart. That exceeds the 8°C warning threshold.`,
        "Make the battery safe and check the pack for damage.",
      );
    case "missingFans":
      return show(
        "fans",
        "Its fans were never fitted, so it overheated",
        `The installation check flagged missing fans. Neither fan draws current. The heat sink reached ${heat} in ${air} air.`,
        "Check the fan bay and fit the missing fans at the home.",
      );
    case "fanPower":
      return show(
        "fans",
        "Its fans lost power, so it overheated",
        `Neither fan is turning or drawing current. The heat sink reached ${heat}. The battery reports a disconnected fan cable.`,
        "Check the fan plug and reconnect it if it came loose.",
      );
    case "stalledFan":
      return show(
        "fans",
        "The fans appear to be jammed",
        `The fans draw ${(+p.fan_current_0_a).toFixed(1)} and ${(+p.fan_current_1_a).toFixed(1)} amps but barely turn. The heat sink reached ${heat}.`,
        "Check for obstructions. The fans can be replaced at the home.",
      );
    case "heatFirmware":
      return show(
        "heat",
        "An overheating alarm takes priority over old firmware",
        `Version ${fw} isn't approved, but a heat alarm rules out a remote update.`,
        "Make the battery safe and check for damage first.",
        "Alarm",
      );
    case "sensor":
      return show(
        "heat",
        "The temperature reading doesn't add up",
        `It reports ${heat} with both fans turning and very little power flowing. The sensor may be faulty.`,
        "Treat the heat alarm as real until someone checks the temperature independently.",
      );
    case "alarm":
      return show(
        "heat",
        "It raised a heat alarm, but the readings look normal",
        `The heat sink reads ${heat} in ${air} air. Both fans are turning. The alarm still needs an on-site check.`,
        "Check for heat damage and measure the temperature before clearing the alarm.",
      );
    case "intake":
      return show(
        "air",
        "Its air intake looks blocked",
        `The air going in is ${Math.round(+p.t_intake_c - +p.t_ambient_c)}°C hotter than the air around the battery. It's probably pulling its own warm exhaust back in.`,
        "Check the space around the intake and clear any obstructions.",
        "Blocked",
      );
    case "polarity":
      return show(
        "ct",
        "Its current sensor appears to be backwards",
        "The sensor reports power flowing in the opposite direction to the battery’s command.",
        "Check the sensor direction against a meter and correct the installation.",
        "Backwards",
      );
    case "offline":
      return show(
        "gw",
        "It stopped reporting",
        "The gateway went offline. The last readings don't explain why.",
        "Inspect the gateway and check the cable.",
        "Offline",
      );
    case "firmware":
      return show(
        "ctrl",
        "It's running firmware that isn't approved",
        `Version ${fw} isn't on the signed list for this battery. An engineer can approve a change to a signed version.`,
        undefined,
        fw,
      );
    case "restarts":
    case "once":
      return show(
        "ctrl",
        problem === "once" ? "It restarted once" : "Its controller keeps restarting",
        problem === "once"
          ? "A single forced restart with stable power calls for monitoring. No repeat appeared."
          : `The controller restarted itself ${p.watchdog_resets} times. The power readings look normal, which points to software.`,
        undefined,
        `${p.watchdog_resets} forced reset${problem === "once" ? "" : "s"}`,
      );
    case "linkOff":
    case "drops":
      return show(
        "ctrl",
        labels[problem],
        problem === "drops"
          ? `The battery lost ${p.can_dropped_frames} messages between its parts. A loose connection could explain that.`
          : `The parts inside stopped talking to each other ${p.can_bus_off_count} times. The link needs checking.`,
        "Check the cable and reseat the data connector.",
        "Link errors",
      );
    case "setup":
      return show(
        "ctrl",
        "Its installation was never finished",
        "The setup checklist is incomplete.",
        "Finish setup and check the settings against the installation record.",
        "Incomplete",
      );
    case "persistent":
      return show(
        "ctrl",
        "It's still faulty after two fixes",
        "A restart and a connector check both failed to clear the fault.",
        "Test the power electronics on site.",
        "Fault active",
      );
    case "home":
      return show(
        "home",
        "The home drew more power than the limit",
        `The load reached ${p.house_load_kw} kW, above the 11 kW limit. The battery couldn't supply the home on its own.`,
        undefined,
        `${p.house_load_kw} kW`,
      );
    case "warm":
      return show(
        "air",
        "The garage was hot",
        `The air reached ${air}. The heat sink was only ${Math.round(+p.t_heatsink_c - +p.t_ambient_c)}°C warmer and both fans were turning.`,
      );
    case "unclear":
      return show(
        "ctrl",
        "The cause is unclear",
        "The readings don't point to a single cause.",
        undefined,
        "Check needed",
      );
  }
}
