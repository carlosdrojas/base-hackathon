import { urgent } from "../response/problem.js";
import { pickTechnician } from "../response/scheduler.js";
import { batchable, current, ending, resolved, type Session } from "../response/session.js";
import type { ActionType, GateResult, RcaCase, ResponseState, ScheduledVisit } from "../response/types.js";
import { battery } from "./battery.js";
import { describe, followUp, labels, place, report, version } from "./copy.js";
import { evidencePanel } from "./telemetry.js";

export type OperatorRole = "ops" | "engineer" | "tech";

export interface GateProbe {
  caseId: string;
  label: string;
  result: GateResult;
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export const dot = (c: RcaCase) => {
  const o = ending(c);
  if (o) return `<i class="dot o-${o}"></i>`;
  if (c.hold) return '<i class="dot o-hold"></i>';
  if (urgent(c)) return '<i class="dot o-urgent"></i>';
  return '<i class="dot"></i>';
};

export function levelBadge(c: RcaCase): string {
  const lvl = c.gameplan?.level ?? "L1";
  if (urgent(c) && !resolved(c)) return `<span class="pill pill-danger">${lvl} SAFETY</span>`;
  if (lvl === "L3") return `<span class="pill pill-warn">${lvl} ENG OTA</span>`;
  if (lvl === "L2") return `<span class="pill pill-info">${lvl} REMOTE</span>`;
  if (lvl === "L4") return `<span class="pill pill-neutral">${lvl} FIELD</span>`;
  return `<span class="pill pill-ok">${lvl} MONITOR</span>`;
}

function formatTime(iso: string): string {
  const m = iso.match(/T(\d{2}:\d{2}:\d{2})/);
  return m ? `${m[1]}Z` : iso.slice(0, 16);
}

function history(c: RcaCase, visits: ScheduledVisit[]) {
  const rows: { ts: string; tag: string; tone: string; text: string }[] = [];
  for (const e of c.timeline) {
    const step = c.gameplan?.steps.find((s) => s.step_id === e.detail?.step_id);
    const v = visits.find((x) => x.visit_id === e.detail?.visit_id);
    const actor = typeof e.actor === "string" ? e.actor : `${e.actor.name}`;
    const sim = e.detail?.simulated ? " (sim)" : "";
    switch (e.kind) {
      case "case_opened":
        rows.push({ ts: formatTime(e.ts), tag: "INTAKE", tone: "neutral", text: `Fault packet received for ${c.vin}` });
        break;
      case "approved":
        rows.push({
          ts: formatTime(e.ts),
          tag: "APPROVED",
          tone: "ok",
          text: `${actor} approved ${step?.action ?? "step"}${sim}`,
        });
        break;
      case "gate_denied":
        rows.push({
          ts: formatTime(e.ts),
          tag: "GATE DENY",
          tone: "danger",
          text: esc(e.summary),
        });
        break;
      case "rejected":
        rows.push({
          ts: formatTime(e.ts),
          tag: "HELD",
          tone: "warn",
          text: `${actor} declined step: ${esc(String(e.detail?.reason ?? ""))}`,
        });
        break;
      case "resumed":
        rows.push({ ts: formatTime(e.ts), tag: "RESUMED", tone: "info", text: `${actor} resumed held case` });
        break;
      case "visit_scheduled":
        rows.push({
          ts: formatTime(e.ts),
          tag: "DISPATCH",
          tone: "info",
          text: `${v?.assignee.name ?? "Technician"} scheduled for ${v?.kind === "hq_recovery" ? "HQ pickup" : "on-site visit"}`,
        });
        break;
      case "visit_completed":
      case "visit_incomplete": {
        const o = v?.outcome;
        const txt =
          v?.kind === "hq_recovery"
            ? "completed HQ hardware replacement"
            : o
              ? `${report(o)}${o.notes ? ` — ${esc(o.notes)}` : ""}`
              : e.summary;
        rows.push({
          ts: formatTime(e.ts),
          tag: e.kind === "visit_incomplete" ? "INCOMPLETE" : "FIELD REPORT",
          tone: e.kind === "visit_incomplete" ? "warn" : "ok",
          text: `${actor}: ${txt}${sim}`,
        });
        break;
      }
      case "action_run":
        rows.push({
          ts: formatTime(e.ts),
          tag: "EXECUTED",
          tone: "info",
          text: esc(e.summary),
        });
        break;
      case "verify_pass":
        rows.push({ ts: formatTime(e.ts), tag: "VERIFIED", tone: "ok", text: esc(e.summary) });
        break;
      case "verify_fail":
        rows.push({ ts: formatTime(e.ts), tag: "FAULT ACTIVE", tone: "danger", text: esc(e.summary) });
        break;
      case "bug_report_linked":
        rows.push({ ts: formatTime(e.ts), tag: "BUG REPORT", tone: "warn", text: esc(e.summary) });
        break;
    }
  }
  return `
    <div class="hist">
      <div class="sec-head"><h4>Audit Trail</h4><span>${rows.length} events</span></div>
      <ol>
        ${rows
          .map(
            (r) =>
              `<li><span class="htime">${r.ts}</span><span class="htag t-${r.tone}">${r.tag}</span><span class="htxt">${r.text}</span></li>`,
          )
          .join("")}
      </ol>
    </div>`;
}

function gateMatrix(s: Session, c: RcaCase, role: OperatorRole, probe?: GateProbe | null) {
  const activeRole = role === "tech" ? "ops" : role;
  const checks: { id: string; label: string; action: ActionType; params?: Record<string, string> }[] = [
    { id: "reboot", label: "Remote Reboot (L2)", action: "reboot" },
    { id: "ota_signed", label: `Signed OTA → ${version(s.pack.seed.fw_allowlist[0] ?? "")} (L3)`, action: "ota_to_allowlisted" },
    {
      id: "ota_unsigned",
      label: "Unsigned OTA → 9.9.9-dev (L3)",
      action: "ota_to_allowlisted",
      params: { target_fw: "core-inv-9.9.9-dev" },
    },
    { id: "read", label: "Read-Only CAN / Log Query (L2)", action: "can_health_query" },
    { id: "hq", label: "HQ Battery Return (L4)", action: "hq_recovery" },
  ];

  const rows = checks
    .map((item) => {
      const res = s.checkGate(c, item.action, activeRole, item.params);
      const badge =
        res.kind === "allow"
          ? '<span class="gpill g-allow">ALLOWED</span>'
          : res.kind === "needs_approval"
            ? `<span class="gpill g-need">NEEDS ${esc(res.missing.join(" + ").toUpperCase())}</span>`
            : '<span class="gpill g-deny">BLOCKED</span>';
      const detail =
        res.kind === "deny"
          ? res.reason
          : res.kind === "needs_approval"
            ? `Needs ${res.missing.join(" + ")} sign-off`
            : `Authorized for ${activeRole === "engineer" ? "Engineering" : "Operations"}`;
      return `
        <tr>
          <td><b>${esc(item.label)}</b><small>${esc(detail)}</small></td>
          <td>${badge}</td>
          <td><button class="btn-xs" data-probe="${item.id}">Test</button></td>
        </tr>`;
    })
    .join("");

  const probeBanner =
    probe && probe.caseId === c.case_id
      ? `<div class="probe-out p-${probe.result.kind}">
          <strong>Policy Gate (${esc(probe.label)} as ${activeRole === "engineer" ? "J. Park · Eng" : "M. Alvarez · Ops"}):</strong>
          ${
            probe.result.kind === "deny"
              ? `DENIED — ${esc(probe.result.reason)}`
              : probe.result.kind === "needs_approval"
                ? `NEEDS APPROVAL — remaining: ${esc(probe.result.missing.join(" + "))}`
                : "ALLOWED — satisfies safety & role policy."
          }
        </div>`
      : "";

  return `
    <section class="gate-box" aria-label="Deterministic policy gate checks">
      <div class="sec-head">
        <h4>Live Policy Gate</h4>
        <span>Evaluated for ${activeRole === "engineer" ? "Engineering" : "Operations"}</span>
      </div>
      ${probeBanner}
      <table class="gtable"><tbody>${rows}</tbody></table>
    </section>`;
}

function visitForm(v: ScheduledVisit) {
  return `
    <div class="rec-kicker">ON-SITE WORK ORDER · ${esc(v.visit_id)} · ${esc(v.assignee.name)}</div>
    <h3>Field Service Checklist</h3>
    <div class="bring-box"><span>Parts &amp; Tools Required</span><strong>${esc(v.bring)}</strong></div>
    <div class="chk">${v.checklist.map((t) => `<label><input type="checkbox" data-check><span>${esc(t)}</span></label>`).join("")}</div>
    <div class="acts">
      <button class="btn" data-fixed disabled>Mark Fixed on Site</button>
      <button class="btn-danger" data-failed>Confirmed Hardware Failure</button>
      <button class="btn2" data-changed>Found Different Issue</button>
      <button class="txt" data-incomplete>Could Not Finish</button>
    </div>
    <p id="hint" class="hint-line">Complete every verification step above before marking fixed.</p>`;
}

function recommendation(
  s: Session,
  state: ResponseState,
  c: RcaCase,
  role: OperatorRole,
  group: RcaCase[],
  advice: string,
  gateAlert: string | null,
) {
  const step = current(c);
  const v = state.visits.find((x) => x.case_id === c.case_id && x.state === "scheduled");
  const alertHtml = gateAlert ? `<div class="gate-alert" role="alert"><strong>Policy Gate Blocked:</strong> ${esc(gateAlert)}</div>` : "";
  const decline = '<button class="txt" data-hold>Decline &amp; Hold</button>';

  if (c.hold) {
    const canResume = role === "engineer";
    return `
      ${alertHtml}
      <div class="rec-kicker">ENGINEERING HOLD</div>
      <h3>Held by ${esc(c.hold.actor.name)}</h3>
      <p>${esc(c.hold.reason)}</p>
      <div class="acts">
        ${
          canResume
            ? '<button class="btn" data-resume>Resume Case as Engineering</button>'
            : '<button class="btn" data-role-switch="engineer">Switch to Engineering to Resume</button><button class="btn2" data-resume>Attempt as Ops</button>'
        }
      </div>`;
  }

  if (resolved(c)) {
    const o = ending(c)!;
    const next = state.cases.find((x) => !resolved(x) && !x.hold) ?? state.cases.find((x) => x.hold);
    const title = {
      back: "Returned & Replaced via HQ",
      site: "Resolved On Site — Kept in Service",
      remote: "Resolved Remotely — No Truck Roll",
      cleared: "Monitored & Cleared — No Truck Roll",
    }[o];
    const text = {
      back: "On-site failure confirmed, Operations and Engineering co-signed recovery, and replacement verified fault-free.",
      site: "Field service completed and post-visit telemetry verification confirmed no active fault.",
      remote: "Remote remediation executed through policy gate and verified clear without dispatching a technician.",
      cleared: "Monitoring window completed with no fault recurrence. Unit remains in normal service.",
    }[o];
    return `
      <div class="rec-kicker">CASE CLOSED</div>
      <h3>${dot(c)}<span>${title}</span></h3>
      <p>${text}</p>
      <div class="acts">
        ${next ? `<button class="btn2" data-k="${next.case_id}">Open Next Active Case →</button>` : '<span class="all-done">All queue cases resolved.</span>'}
      </div>`;
  }

  if (v) {
    if (role === "tech") return `${alertHtml}${visitForm(v)}`;
    return `
      ${alertHtml}
      <div class="rec-kicker">DISPATCH ACTIVE · ${esc(v.visit_id)}</div>
      <h3>${esc(v.assignee.name)} Dispatched</h3>
      <p><strong>Bring:</strong> ${esc(v.bring)}. Case awaits on-site inspection and post-visit telemetry verification.</p>
      <div class="acts">
        <button class="btn" data-open-dispatch="${c.case_id}">Open Field Work Order →</button>
      </div>`;
  }

  if (!step) return "";
  const actingRole: "ops" | "engineer" = role === "engineer" ? "engineer" : "ops";
  const actingUser = s.user(actingRole);
  const roleCheck = s.engine.check(c, step.action, actingUser, step.params);
  const canApproveHere = roleCheck.kind !== "deny";

  if (step.action === "hq_recovery") {
    const signatures = (["ops", "engineer"] as const).map((r) => {
      const u = s.user(r);
      const signed = step.approvals.some((a) => a.user.id === u.id);
      return `<li><span>${r === "ops" ? "Operations" : "Engineering"} (${esc(u.name)})</span><strong class="${signed ? "y" : ""}">${signed ? "Signed ✓" : "Pending"}</strong></li>`;
    });
    const neededRole = step.approvals.some((a) => a.user.role === "ops") ? "engineer" : "ops";
    return `
      ${alertHtml}
      <div class="rec-kicker">TWO-PERSON RETURN AUTHORIZATION</div>
      <h3>Authorize HQ Battery Recovery</h3>
      <p>Failed hardware confirmed on site. Policy requires independent sign-off from both Operations and Engineering before recovery dispatch.</p>
      <ul class="sign">${signatures.join("")}</ul>
      <div class="acts">
        ${
          canApproveHere
            ? `<button class="btn" data-approve>Sign Return as ${actingRole === "ops" ? "Operations" : "Engineering"} (${esc(actingUser.name)})</button>`
            : `<button class="btn" data-role-switch="${neededRole}">Switch to ${neededRole === "engineer" ? "Engineering (J. Park)" : "Operations (M. Alvarez)"} to Sign</button>
               <button class="btn2" data-approve>Attempt as ${actingRole === "ops" ? "Ops" : "Eng"}</button>`
        }
        ${decline}
      </div>`;
  }

  const techName = pickTechnician(c.hypothesis!.root_cause, s.pack.seed).name;
  const read = "Read-only diagnostic query. Does not actuate or restart the battery.";
  const [kicker, title, why, button] = (
    {
      dispatch_tech: [
        c.followUp ? "FOLLOW-UP DISPATCH" : "FIELD DISPATCH · L4",
        c.followUp ? "Schedule Follow-Up Inspection" : `Dispatch Technician (${techName})`,
        c.followUp ? followUp[c.followUp] : advice,
        `Dispatch ${techName}`,
      ],
      request_log_dump: ["READ-ONLY CHECK · L2", "Pull Controller Fault Logs", read, "Approve Log Pull"],
      can_health_query: ["READ-ONLY CHECK · L2", "Run Remote CAN Bus Link Test", read, "Approve Link Test"],
      reboot: [
        "REMOTE REMEDIATION · L2",
        "Execute Remote Controller Reboot",
        "Power readings and thermal limits are normal. A controlled reboot can clear the watchdog loop without rolling a truck.",
        "Approve Remote Reboot",
      ],
      ota_to_allowlisted: [
        "SIGNED FIRMWARE UPDATE · L3 (ENG ONLY)",
        `Push Signed Firmware ${version(step.params.target_fw ?? "")}`,
        "Target build is verified on the signed allow-list. Requires Engineering approval; ARCA re-verifies telemetry after update.",
        `Approve OTA as Engineering`,
      ],
    } as Record<string, string[]>
  )[step.action];

  const bulk =
    group.length > 1 && batchable(c) && canApproveHere
      ? `<button class="btn2" data-bulk>${step.action === "dispatch_tech" ? `Batch Dispatch All ${group.length} Units` : `Batch Approve All ${group.length} Units`}</button>`
      : "";

  const actionControls = canApproveHere
    ? `<button class="btn" data-approve>${esc(button)}</button>${bulk}${decline}`
    : `<button class="btn" data-role-switch="engineer">Switch to Engineering (J. Park) to Approve</button>
       <button class="btn2" data-approve>Attempt as Operations</button>${decline}`;

  return `
    ${alertHtml}
    <div class="rec-kicker">${kicker}</div>
    <h3>${esc(title)}</h3>
    <p>${esc(why)}</p>
    <div class="acts">${actionControls}</div>`;
}

export function caseView(
  s: Session,
  state: ResponseState,
  c: RcaCase,
  role: OperatorRole,
  group: RcaCase[],
  opts: { evTab: "readings" | "trace"; probe?: GateProbe | null; gateAlert?: string | null },
) {
  const p = s.packets.get(c.vin)!;
  const problem = c.hypothesis!.problem!;
  const d = describe(problem, p);
  const visits = state.visits.filter((v) => v.case_id === c.case_id);
  const last = visits.filter((v) => v.outcome).at(-1)?.outcome;
  const note =
    last && !resolved(c)
      ? `<p class="report"><b>Latest Field Report — ${esc(report(last))}:</b> ${esc(last.notes ?? "")}</p>`
      : "";
  const signed = (state.fw_allowlist ?? []).includes(c.fw_version);
  const customBadge = s.isCustom(c.vin) ? '<span class="pill pill-info">LIVE INTAKE</span>' : "";
  const groupStrip =
    group.length > 1 && role !== "tech"
      ? `<div class="group-strip">
          <span>${group.length} units with ${esc(labels[problem])}:</span>
          <div class="gpills">
            ${group
              .map(
                (m) =>
                  `<button class="gpill-btn" data-k="${m.case_id}" aria-current="${m === c}">${dot(m)}${esc(m.case_id)} · ${esc(place(m).split(",")[0])}</button>`,
              )
              .join("")}
          </div>
        </div>`
      : "";

  return `
    <div class="case-top">
      <div class="case-meta-row">
        <button class="txt back1" data-list>← Queue</button>
        <span class="mono-id">${esc(c.case_id)}</span>
        <span class="mono-vin">${esc(c.vin)}</span>
        <span>${esc(place(c))}</span>
        <span class="fw-chip ${signed ? "ok" : "warn"}">FW ${esc(version(c.fw_version))} · ${signed ? "Signed" : "Unsigned"}</span>
        ${levelBadge(c)}
        ${customBadge}
        <button class="btn-xs export-wo" data-export-wo="${c.case_id}">Export Work Order</button>
      </div>
      <h2 id="detail">${esc(d.title)}</h2>
      <p class="why">${esc(d.why)}</p>
      ${groupStrip}
    </div>
    <div class="two">
      <div class="col-left">
        <div class="schematic-card">${battery(p, problem, d.part, d.value)}</div>
        ${evidencePanel(c, p, state, opts.evTab)}
      </div>
      <div class="col-right">
        <div class="rec ${resolved(c) ? "end" : ""}">
          ${note}
          ${recommendation(s, state, c, role, group, d.visit, opts.gateAlert ?? null)}
        </div>
        ${resolved(c) || role === "tech" ? "" : gateMatrix(s, c, role, opts.probe)}
        ${history(c, visits)}
      </div>
    </div>`;
}
