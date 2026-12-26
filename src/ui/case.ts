import type { RcaCase, ResponseState, ScheduledVisit, ActionType } from "../response/types.js";
import { urgent } from "../response/problem.js";
import { current, resolved, ending, batchable, type Session } from "../response/session.js";
import { pickTechnician } from "../response/scheduler.js";
import { describe, actions, followUp, report, place, version } from "./copy.js";
import { battery } from "./battery.js";

export const esc = (s: unknown) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const dot = (c: RcaCase) => `<i class="dot ${ending(c) ? "o-" + ending(c) : ""}"></i>`;

function history(c: RcaCase, visits: ScheduledVisit[]) {
  const lines: string[] = [];
  for (const e of c.timeline) {
    const actor = typeof e.actor === "string" ? "ARCA" : e.actor.name;
    const d = e.detail;
    const simulated = d?.simulated ? " (simulated)" : "";
    const step = c.gameplan!.steps.find((s) => s.step_id === d?.step_id);
    const v = visits.find((v) => v.visit_id === d?.visit_id);
    switch (e.kind) {
      case "closed":
        lines.push(`${actor} closed the case (simulated)`);
        break;
      case "case_opened":
        lines.push("The battery reported a fault");
        break;
      case "hypothesis":
        lines.push("ARCA checked the readings");
        break;
      case "approved":
        lines.push(`${actor} approved ${actions[d!.action as ActionType]}${simulated}`);
        break;
      case "rejected":
        lines.push(`${actor} declined ${actions[step!.action]}. ${esc(d!.reason)}`);
        break;
      case "resumed":
        lines.push(`${actor} resumed the case`);
        break;
      case "gate_denied":
        lines.push(`ARCA blocked ${actions[step!.action]}`);
        break;
      case "visit_scheduled":
        lines.push(`${v!.assignee.name} scheduled for ${v!.kind === "tech_visit" ? "the visit" : "pickup"}`);
        break;
      case "visit_completed":
      case "visit_incomplete": {
        const o = v!.outcome!;
        const text =
          v!.kind === "hq_recovery"
            ? "replaced the battery"
            : d?.outcome === "nothing_found"
              ? "found no fault"
              : report(o).toLowerCase();
        lines.push(`${actor} · ${text}${simulated}${o.notes ? ". " + esc(o.notes) : ""}`);
        break;
      }
      case "action_run":
        if (step?.action === "can_health_query")
          lines.push(
            step.result?.detail.includes("flaps")
              ? "The link test found intermittent drops"
              : "The link test found no drops",
          );
        if (step?.action === "request_log_dump") lines.push("ARCA collected the fault log");
        if (step?.action === "monitor") lines.push("ARCA watched for another fault");
        break;
      case "verify_pass":
        lines.push("ARCA checked again. No active fault.");
        break;
      case "verify_fail":
        lines.push("The battery still reports a fault");
        break;
    }
  }
  return `<div class="hist"><h4>What's happened</h4><ol>${lines.map((l) => `<li>${l}</li>`).join("")}</ol></div>`;
}

const icon =
  '<svg aria-hidden="true" viewBox="0 0 16 16"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2"/></svg>';
function locks(s: Session, c: RcaCase) {
  const x: string[][] = [];
  if (s.engine.check(c, "reboot").kind === "deny")
    x.push([
      "Restart or update remotely",
      urgent(c)
        ? "A heat or safety warning needs an on-site check."
        : "The cause is too uncertain for a remote fix.",
    ]);
  else if (
    current(c)?.action === "ota_to_allowlisted" &&
    s.engine.check(c, "ota_to_allowlisted", s.user("ops")).kind === "deny"
  )
    x.push(["Approve as operations", "Only an engineer can approve a signed update."]);
  if (s.engine.check(c, "hq_recovery").kind === "deny")
    x.push(["Bring it back", "A technician must confirm failed hardware on site first."]);
  return x.length
    ? `<ul class="locks">${x.map(([title, reason]) => `<li>${icon}<div><b>${title}</b><span>${reason}</span></div></li>`).join("")}</ul>`
    : "";
}

function visitForm(v: ScheduledVisit) {
  return `<h3>What to do</h3><p><b>What to bring</b><br>${v.bring}.</p>
    <div class="chk">${v.checklist.map((t) => `<label><input type="checkbox" data-check>${t}</label>`).join("")}</div>
    <div class="acts"><button class="btn" data-fixed disabled>Fixed</button><span id="hint" class="where">Check each item to report a fix</span>
    <button class="btn2" data-changed>Found something else</button><button class="txt" data-incomplete>Couldn't finish</button></div><p class="note">To report failed hardware, choose “Found something else”.</p>`;
}

function recommendation(
  s: Session,
  state: ResponseState,
  c: RcaCase,
  tech: boolean,
  group: RcaCase[],
  advice: string,
) {
  const step = current(c);
  const v = state.visits.find((v) => v.case_id === c.case_id && v.state === "scheduled");
  const decline = '<button class="txt" data-hold>Decline</button>';
  if (c.hold)
    return `<h3>Held for engineering</h3><p>${c.hold.actor.name} declined this step. ${esc(c.hold.reason)}</p><button class="btn2" data-resume>Resume as engineering</button>`;
  if (resolved(c)) {
    const o = ending(c)!;
    const grade = state.scorecard!.per_case[c.case_id];
    const next = state.cases.find((x) => !resolved(x) && !x.hold) ?? state.cases.find((x) => x.hold);
    const title = {
      back: "Brought back",
      site: "Checked on site",
      remote: "Fixed remotely",
      cleared: "Cleared on its own",
    }[o];
    const text = grade.wrong_pull
      ? "The answer key says this battery could have stayed at home."
      : grade.extra_truck
        ? "The battery stayed at home. The answer key says this visit was unnecessary."
        : {
            back: "Both people approved the return. The replacement reports no fault.",
            site: "The fault cleared after the visit. The battery stays at home.",
            remote: "The battery reports no fault after the remote fix. Nobody had to visit.",
            cleared: "The fault cleared while ARCA was watching. Nobody had to visit.",
          }[o];
    return `<h3>${dot(c)}${title}</h3><p>${text}</p>${next ? `<button class="btn2" data-k="${next.case_id}">Next case</button>` : '<a href="#results">See results</a>'}`;
  }
  if (v)
    return tech
      ? visitForm(v)
      : `<h3>${v.assignee.name} is on the way</h3><p>The case continues when they report what they found.</p><button class="btn" data-tech>See the visit as ${v.assignee.name}</button>`;
  const actor = s.approver(c);
  if (step!.action === "hq_recovery") {
    const signatures = (["ops", "engineer"] as const).map((r) => {
      const u = s.user(r),
        signed = step!.approvals.some((a) => a.user.id === u.id);
      return `<li>${r === "ops" ? "Operations" : "Engineering"}<span class="${signed ? "y" : ""}">${u.name}${signed ? " approved" : ""}</span></li>`;
    });
    return `<h3>Bring it back</h3><p>A technician confirmed failed hardware on site. Two people have to agree before a battery comes back.</p><ul class="sign">${signatures.join("")}</ul>
      <div class="acts"><button class="btn" data-approve>Approve as ${actor.role === "ops" ? "operations" : "engineering"}</button>${decline}</div>`;
  }
  const techName = pickTechnician(c.hypothesis!.root_cause, s.pack.seed).name;
  const read = "This only reads data. It changes nothing on the battery.";
  const [title, why, button] = (
    {
      dispatch_tech: [
        c.followUp ? "Schedule a follow-up" : "Send a technician",
        c.followUp ? followUp[c.followUp] : advice,
        `Schedule ${techName}`,
      ],
      request_log_dump: ["Read its logs first", read, "Approve log check"],
      can_health_query: ["Test the link remotely", read, "Approve link test"],
      reboot: [
        "Restart it remotely",
        "A clean restart may clear the fault. If it doesn't, a technician is next.",
        "Approve restart",
      ],
      ota_to_allowlisted: [
        `Update it to ${version(step!.params.target_fw ?? "")}`,
        "That's the newest signed version. ARCA checks the battery again after the update.",
        "Approve as engineering",
      ],
    } as Record<string, string[]>
  )[step!.action];
  const bulk =
    group.length > 1 && batchable(c)
      ? `<button class="txt bulk" data-bulk>${step!.action === "dispatch_tech" ? "Schedule visits" : "Approve checks"} for all ${group.length} homes</button>`
      : "";
  return `<h3>${title}</h3><p>${why}</p><div class="acts"><button class="btn" data-approve>${button}</button>${decline}${bulk}</div>`;
}

export function caseView(s: Session, state: ResponseState, c: RcaCase, tech: boolean, group: RcaCase[]) {
  const p = s.packets.get(c.vin)!;
  const problem = c.hypothesis!.problem!;
  const d = describe(problem, p);
  const visits = state.visits.filter((v) => v.case_id === c.case_id);
  const last = visits.filter((v) => v.outcome).at(-1)?.outcome;
  const note = last && !resolved(c) ? `<p class="report"><b>${report(last)}</b> ${esc(last.notes)}</p>` : "";
  const assignee = tech ? ` · ${visits.at(-1)!.assignee.name}` : "";
  return `<button class="txt back1" data-list>All ${tech ? "visits" : "cases"}</button>
    <div class="where">${urgent(c) && !resolved(c) ? '<strong class="urgent">Urgent</strong> · ' : ""}${place(c)} · ${c.case_id}${assignee}</div>
    <h2 id="detail">${d.title}</h2><p class="why">${d.why}</p>
    <div class="two"><div>${battery(p, problem, d.part, d.value)}</div>
      <div><div class="rec ${resolved(c) ? "end" : ""}">${note}${recommendation(s, state, c, tech, group, d.visit)}${resolved(c) ? "" : locks(s, c)}</div>
      ${history(c, visits)}</div></div>`;
}
