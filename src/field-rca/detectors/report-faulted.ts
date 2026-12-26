// Run exactly the workflow used by the static site. Fixture logs are for
// inspection only, never inputs to diagnosis or planning.
import { loadSeed } from "../../response/seed.js";
import { ending, serialize, Session } from "../../response/session.js";
import { loadCorePack } from "../../sim/core-pack.js";
import { openEvidenceCase } from "../evidence-pack.js";
import { playbookForClass } from "../playbooks.js";

const pack = serialize(loadCorePack(loadSeed()));
const session = await Session.open(pack);
await session.runAll();
const { cases, visits, scorecard } = session.engine.getState();
console.table(
  cases.map((c) => {
    const evidence = openEvidenceCase(session.packets.get(c.vin)!, { allowlist: pack.seed.fw_allowlist });
    return {
      id: c.case_id,
      problem: c.hypothesis!.problem,
      log: evidence.logs[0]?.id,
      reference: playbookForClass(c.hypothesis!.root_cause).id,
      first: c.gameplan!.steps[0].action,
      ending: ending(c),
      result: scorecard!.per_case[c.case_id].verdict,
    };
  }),
);
const { per_case, ...totals } = scorecard!;
console.log(totals, {
  visits: visits.filter((v) => v.kind === "tech_visit").length,
  endings: Object.fromEntries(
    ["cleared", "remote", "site", "back"].map((k) => [k, cases.filter((c) => ending(c) === k).length]),
  ),
});
