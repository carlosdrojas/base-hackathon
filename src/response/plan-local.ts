import { config } from "dotenv";
import { loadCorePack } from "../sim/core-pack.js";
import { FleetSim } from "../sim/fleet-sim.js";
import { ClaudePlanner } from "./claude-planner.js";
import { DetectorHypothesisSource } from "./detector-hypothesis.js";
import { DefaultResponseEngine } from "./engine.js";
import { loadSeed, type FleetSeed } from "./seed.js";

config({ quiet: true });
const id = process.argv[2] ?? "RCA-0006";
const key = process.env.ANTHROPIC_API_KEY?.trim();
const planner = key ? new ClaudePlanner(id, key, process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6") : undefined;
const pack = loadCorePack(loadSeed());
const seed = pack.seed as FleetSeed;
const detector = new DetectorHypothesisSource(pack.packets, pack.events, { signedForAllRevs: seed.fw_allowlist });
const engine = new DefaultResponseEngine(new FleetSim({ seed }), detector, { seed, planner, fleetSource: "core" });
const cases = await engine.ingestFaults();
const selected = cases.find(c => c.case_id === id);
if (!selected) {
  console.error(`Choose a case from ${cases[0].case_id} through ${cases.at(-1)!.case_id}.`);
  process.exitCode = 1;
} else {
  if (!planner) console.log("No ANTHROPIC_API_KEY set. Using the playbook.");
  if (planner?.fallbackReason) console.warn(planner.fallbackReason);
  const plan = selected.gameplan!;
  console.log(id, selected.hypothesis!.problem, plan.source, plan.level);
  console.log(JSON.stringify(plan.summary));
  for (const s of plan.steps) {
    console.log(s.action, s.params.target_fw ?? "", s.state, "requires", s.requires, JSON.stringify(s.rationale));
  }
  for (const e of selected.timeline) if (e.kind === "gate_denied") console.log(e.summary);
}
