import type { BugReport, RcaCase, RootCause } from "./types.js";

export const BUG_GROUP_MIN = 3;

export interface BugGroup {
  fw_version: string;
  root_cause: RootCause;
  cases: RcaCase[];
}

const key = (fw: string, rc: string) => `${fw}|${rc}`;

/**
 * Only causes a firmware build can plausibly own. A cluster of install, thermal or "no fault" cases
 * on one version is a fleet pattern (installer, site, detector tuning), not a firmware bug.
 */
const FIRMWARE_CAUSES = new Set<RootCause>(["fw_soft_fault_reboot_candidate", "fw_version_mismatch", "can_link_unreliable"]);

/** Groups of ≥3 cases sharing (fw_version, root_cause), with no failed fix, that have no report yet. */
export function findBugGroups(cases: RcaCase[], existing: BugReport[]): BugGroup[] {
  const reported = new Set(existing.map((r) => key(r.fw_version, r.root_cause)));
  const groups = new Map<string, BugGroup>();
  for (const c of cases) {
    const rc = c.hypothesis?.root_cause;
    if (!rc || !FIRMWARE_CAUSES.has(rc)) continue;
    // A failed remote fix means the diagnosis is suspect (e.g. a "soft fault" that was really a
    // loose connector), so it isn't evidence of a firmware-wide problem.
    if (c.gameplan?.steps.some((s) => s.state === "failed")) continue;
    const k = key(c.fw_version, rc);
    if (reported.has(k)) continue;
    const g = groups.get(k) ?? { fw_version: c.fw_version, root_cause: rc, cases: [] };
    g.cases.push(c);
    groups.set(k, g);
  }
  return [...groups.values()].filter((g) => g.cases.length >= BUG_GROUP_MIN);
}

export function recommendationFor(g: BugGroup, allowlist: string[]): string {
  const target = allowlist[0];
  if (!allowlist.includes(g.fw_version) && target) {
    return `OTA affected units to allow-listed ${target}, engineer approval required. Engineering owns any firmware fix; no patch proposed.`;
  }
  return `Engineering to investigate ${g.root_cause} on fw ${g.fw_version}. No OTA target beyond the allow-list; no patch proposed.`;
}

function evidenceLines(g: BugGroup): string[] {
  return g.cases.map((c) => {
    const tried = (c.gameplan?.steps ?? [])
      .filter((s) => s.result)
      .map((s) => `${s.action} → ${s.result!.outcome}`)
      .join(", ");
    const ev = c.hypothesis?.evidence[0] ?? "";
    return `- **${c.case_id}** ${c.vin} (${c.site}): ${ev}${tried ? `; ${tried}` : ""}; status ${c.status}`;
  });
}

export function templateReport(g: BugGroup, allowlist: string[], reportId: string, now: string): BugReport {
  const title = `fw ${g.fw_version}: ${g.cases.length} units with ${g.root_cause}`;
  const recommendation = recommendationFor(g, allowlist);
  const body_md = [
    `# ${title}`,
    "",
    "_Written from a template._",
    "",
    `**Firmware:** ${g.fw_version} ${allowlist.includes(g.fw_version) ? "(allow-listed)" : "(not on the allow-list)"}`,
    `**Root cause (hypothesis):** ${g.root_cause}`,
    `**Affected VINs:** ${g.cases.map((c) => c.vin).join(", ")}`,
    "",
    "## Evidence",
    ...evidenceLines(g),
    "",
    "## Recommendation",
    recommendation,
  ].join("\n");
  return {
    report_id: reportId,
    fw_version: g.fw_version,
    root_cause: g.root_cause,
    case_ids: g.cases.map((c) => c.case_id),
    vins: g.cases.map((c) => c.vin),
    title,
    body_md,
    recommendation,
    source: "template",
    created_at: now,
  };
}
