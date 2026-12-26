// Node only. The model can propose actions, never permissions or simulator parameters.
import { z } from "zod";
import { ACTIONS, CATALOG } from "./catalog.js";
import { Planner, postProcess, type PlannerInput, type ResponsePlanner } from "./planner.js";
import { isLowConfidence, isSafetyCase } from "./policy-gate.js";

const line = z.string().trim().min(1).max(500);
const proposal = z.strictObject({
  summary: line,
  steps: z.array(z.strictObject({
    action: z.enum(ACTIONS),
    rationale: line,
    expected_effect: line,
  })).min(1).max(ACTIONS.length),
});
const reply = z.object({
  stop_reason: z.literal("tool_use"),
  content: z.array(z.object({
    type: z.literal("tool_use"),
    name: z.literal("propose_plan"),
    input: proposal,
  })).length(1),
});

// One initial proposal per selected case. Other cases and re-plans stay deterministic.
export class ClaudePlanner implements ResponsePlanner {
  readonly source = "claude";
  readonly fallback = new Planner();
  fallbackReason?: string;

  constructor(
    private readonly caseId: string,
    private readonly key: string,
    private readonly model: string,
    private readonly request = fetch,
  ) {}

  async plan(input: PlannerInput) {
    if (input.replan || input.rcaCase.case_id !== this.caseId) return this.fallback.plan(input);
    const { root_cause, confidence, evidence } = input.rcaCase.hypothesis!;
    const { fw_version, active_fault_codes, online } = input.status;
    const safety = isSafetyCase(input.rcaCase, input.status);
    const observations = {
      root_cause, confidence, evidence, fw_version, active_fault_codes, online,
      remote_blocked: safety || isLowConfidence(input.rcaCase),
      signed_target: input.allowlist[0],
    };
    try {
      const response = await this.request("https://api.anthropic.com/v1/messages", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", "x-api-key": this.key },
        body: JSON.stringify({
          model: this.model, max_tokens: 1200,
          system: "Plan a simulated battery response, safest and cheapest first. Use each action at most once. " +
            "When remote_blocked, avoid reboot and OTA. Include dispatch_tech for unresolved faults. " +
            "Do not propose hq_recovery before confirmed hardware failure. " +
            JSON.stringify(Object.fromEntries(ACTIONS.map(a => [a, CATALOG[a].description]))),
          messages: [{ role: "user", content: JSON.stringify(observations) }],
          tools: [{ name: "propose_plan", description: "Propose ordered steps for policy review.",
            input_schema: z.toJSONSchema(proposal, { target: "draft-7" }) }],
          tool_choice: { type: "tool", name: "propose_plan", disable_parallel_tool_use: true },
        }),
      });
      if (!response.ok) throw new Error();
      const raw = reply.parse(await response.json()).content[0].input;
      const actions = new Set(raw.steps.map(s => s.action));
      if (actions.size !== raw.steps.length || actions.has("hq_recovery") || !actions.has("dispatch_tech")) {
        throw new Error();
      }
      const steps = raw.steps.map(s => s.action === "dispatch_tech" && safety
        ? { ...s, params: { with_engineer: "true" } } : s);
      return postProcess({ summary: raw.summary, steps }, input, this.source);
    } catch {
      // Never print a request, provider response or exception containing credentials.
      this.fallbackReason = "Claude request failed or returned an invalid plan. Using the playbook.";
      return this.fallback.plan(input);
    }
  }
}
