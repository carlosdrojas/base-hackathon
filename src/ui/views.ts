import { urgent } from "../response/problem.js";
import { ending, pendingVisit, resolved, type Session } from "../response/session.js";
import type { RcaCase, ResponseState, ScheduledVisit } from "../response/types.js";
import { labels, place, version } from "./copy.js";

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function dispatchManifest(state: ResponseState, techFilter: string): string {
  const scheduled = state.visits.filter((v) => v.state === "scheduled");
  const techs = state.users.filter((u) => u.role === "technician");
  const filtered = techFilter === "all" ? scheduled : scheduled.filter((v) => v.assignee.id === techFilter);

  const kitCounts = new Map<string, number>();
  for (const v of filtered) {
    const key = v.bring.trim();
    kitCounts.set(key, (kitCounts.get(key) ?? 0) + 1);
  }

  const techChips = [
    `<button class="chip ${techFilter === "all" ? "on" : ""}" data-tech-filter="all">All Techs (${scheduled.length})</button>`,
    ...techs.map((t) => {
      const count = scheduled.filter((v) => v.assignee.id === t.id).length;
      const roster = state.visits.find((v) => v.assignee.id === t.id);
      return `<button class="chip ${techFilter === t.id ? "on" : ""}" data-tech-filter="${t.id}">${esc(t.name)} (${count})</button>`;
    }),
  ].join("");

  const kitsHtml = kitCounts.size
    ? `<div class="manifest-grid">${[...kitCounts]
        .sort((a, b) => b[1] - a[1])
        .map(([item, qty]) => `<div class="kit-item"><strong>${qty}×</strong><span>${esc(item)}</span></div>`)
        .join("")}</div>`
    : '<p class="muted-note">No field visits scheduled yet. Approve a field dispatch from Triage to populate truck kits and work orders.</p>';

  return `
    <section class="dispatch-bar" aria-label="Field dispatch controls and parts manifest">
      <div class="dispatch-top">
        <div class="chip-row">${techChips}</div>
        <span class="dispatch-stat"><strong>${filtered.length}</strong> active work order${filtered.length === 1 ? "" : "s"}</span>
      </div>
      <div class="manifest-box">
        <div class="manifest-title">Truck Load / Parts Manifest</div>
        ${kitsHtml}
      </div>
    </section>`;
}

export function patternsView(s: Session, state: ResponseState): string {
  const byProblem = new Map<string, RcaCase[]>();
  for (const c of state.cases) {
    const p = c.hypothesis!.problem!;
    if (!byProblem.has(p)) byProblem.set(p, []);
    byProblem.get(p)!.push(c);
  }

  const clusters = [...byProblem.entries()]
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length);

  const clusterCards = clusters
    .map(([prob, list]) => {
      const openCount = list.filter((c) => !resolved(c)).length;
      const urgentCount = list.filter((c) => urgent(c) && !resolved(c)).length;
      const cities = [...new Set(list.map((c) => place(c).split(",")[0]))].slice(0, 4).join(", ");
      const actionHint =
        prob === "missingFans"
          ? "Installation QA issue — units shipped/commissioned without cooling fans."
          : prob === "intake"
            ? "Site clearance issue — warm exhaust recirculating into battery air intake."
            : prob === "stalledFan"
              ? "Fan hardware batch issue — high current draw with near-zero RPM."
              : prob === "hotModule"
                ? "Power stage thermal outlier — requires on-site verification before HQ recovery."
                : prob === "offline"
                  ? "Gateway telemetry drop — inspect local comms/power before any remote command."
                  : "Recurring fleet fault pattern across multiple installations.";
      return `
        <article class="pat-card">
          <div class="pat-head">
            <h3>${esc(labels[prob as keyof typeof labels])}</h3>
            <span class="pill ${urgentCount ? "pill-danger" : openCount ? "pill-warn" : "pill-ok"}">${list.length} units · ${openCount} open</span>
          </div>
          <p>${actionHint}</p>
          <div class="pat-meta">Locations: ${esc(cities)}</div>
          <div class="pat-actions">
            <button class="btn2" data-open-triage="${list[0].case_id}">Inspect Cluster in Triage →</button>
          </div>
        </article>`;
    })
    .join("");

  // Firmware distribution
  const allowlist = state.fw_allowlist ?? [];
  const fwCounts = new Map<string, { total: number; open: number; signed: boolean }>();
  for (const c of state.cases) {
    const cur = fwCounts.get(c.fw_version) ?? { total: 0, open: 0, signed: allowlist.includes(c.fw_version) };
    cur.total++;
    if (!resolved(c)) cur.open++;
    fwCounts.set(c.fw_version, cur);
  }
  const fwRows = [...fwCounts.entries()]
    .sort((a, b) => Number(a[1].signed) - Number(b[1].signed) || b[1].total - a[1].total)
    .map(
      ([fw, info]) => `
      <tr>
        <td><code>${esc(version(fw))}</code></td>
        <td><span class="pill ${info.signed ? "pill-ok" : "pill-warn"}">${info.signed ? "Signed Allow-List" : "Unsigned / Stale"}</span></td>
        <td>${info.total}</td>
        <td>${info.open}</td>
      </tr>`,
    )
    .join("");

  // Auto-generated bug reports from engine
  const reportsHtml = state.bug_reports.length
    ? state.bug_reports
        .map(
          (r) => `
          <article class="bug-card">
            <div class="pat-head">
              <h3>${esc(r.report_id)} · ${esc(r.title)}</h3>
              <span class="pill pill-warn">${r.vins.length} VINs</span>
            </div>
            <p><strong>Recommendation:</strong> ${esc(r.recommendation)}</p>
            <pre class="md-pre">${esc(r.body_md)}</pre>
            <div class="acts">
              <button class="btn2" data-copy-bug="${r.report_id}">Copy Markdown</button>
              <button class="btn2" data-dl-bug="${r.report_id}">Download .md</button>
            </div>
          </article>`,
        )
        .join("")
    : `<div class="empty-box">
        <strong>No firmware-owned bug clusters ≥ 3 units yet.</strong>
        <p>ARCA automatically files an engineering bug report whenever 3 or more units on the same firmware version share a firmware root cause (soft fault, unsigned build, or CAN link fault) without failed remote fixes. Ingest additional matching firmware fault packets to trigger one live.</p>
      </div>`;

  return `
    <div class="patterns-page">
      <section>
        <div class="sec-title">
          <h2>Systemic Fault Clusters</h2>
          <span>Grouped across ${state.cases.length} fleet incidents</span>
        </div>
        <div class="pat-grid">${clusterCards}</div>
      </section>

      <section class="split-2">
        <div>
          <div class="sec-title">
            <h2>Firmware Allow-List Compliance</h2>
            <span>Signed target: ${esc(version(allowlist[0] ?? ""))}</span>
          </div>
          <div class="card-panel">
            <table class="ttable">
              <thead><tr><th>Build</th><th>Policy Status</th><th>Faulted Units</th><th>Open</th></tr></thead>
              <tbody>${fwRows}</tbody>
            </table>
          </div>
        </div>
        <div>
          <div class="sec-title">
            <h2>Engineering Bug Reports</h2>
            <span>${state.bug_reports.length} filed</span>
          </div>
          ${reportsHtml}
        </div>
      </section>
    </div>`;
}

export function validationDialogHtml(s: Session, state: ResponseState, running: boolean): string {
  const card = state.scorecard!;
  const n = state.cases.filter((c) => !s.isCustom(c.vin)).length;
  const customCount = state.cases.length - n;
  const extra = state.cases.filter((c) => card.per_case[c.case_id]?.extra_truck);
  const extraReason = (c: RcaCase) =>
    c.hypothesis?.problem === "offline"
      ? "Offline gateways (insufficient remote evidence)"
      : c.hypothesis?.problem === "alarm"
        ? "False heat alarms (L0 policy required on-site check)"
        : labels[c.hypothesis!.problem!];
  const split = [...new Set(extra.map(extraReason))].map(
    (k) => `${k}: ${extra.filter((c) => extraReason(c) === k).length}`,
  );
  const counts = {
    cleared: state.cases.filter((c) => ending(c) === "cleared").length,
    remote: state.cases.filter((c) => ending(c) === "remote").length,
    site: state.cases.filter((c) => ending(c) === "site").length,
    back: state.cases.filter((c) => ending(c) === "back").length,
  };

  return `
    <div class="val-modal">
      <div class="dlg-head">
        <div>
          <h2 id="prompt">Synthetic Pack Validation &amp; Replay</h2>
          <p class="dlg-sub">Evaluates completed decisions against the ${n}-unit Core pack answer key.${customCount ? ` (${customCount} custom ingested unit${customCount === 1 ? "" : "s"} excluded from key grading.)` : ""}</p>
        </div>
        <button type="button" class="icon-close" data-cancel aria-label="Close">×</button>
      </div>
      <div class="val-kpis">
        <div><span>Graded / Matched</span><strong>${card.matched} / ${card.graded}</strong></div>
        <div><span>Wrong Returns</span><strong class="${card.wrong_pulls ? "bad-n" : "ok-n"}">${card.wrong_pulls}</strong></div>
        <div><span>Missed Returns</span><strong class="${card.missed_pulls ? "bad-n" : "ok-n"}">${card.missed_pulls}</strong></div>
        <div><span>Unnecessary Visits</span><strong>${card.extra_trucks}</strong></div>
      </div>
      <table class="ttable">
        <tbody>
          <tr><td>Cleared while monitored</td><td><strong>${counts.cleared}</strong></td></tr>
          <tr><td>Fixed remotely (no truck roll)</td><td><strong>${counts.remote}</strong></td></tr>
          <tr><td>Resolved on site (kept in field)</td><td><strong>${counts.site}</strong></td></tr>
          <tr><td>Returned to HQ after confirmation</td><td><strong>${counts.back}</strong></td></tr>
          <tr><td>Still open in pack</td><td><strong>${card.pending}</strong></td></tr>
        </tbody>
      </table>
      ${split.length ? `<p class="val-note"><strong>Unnecessary visits breakdown:</strong> ${split.map(esc).join(" · ")}</p>` : ""}
      <p class="val-note">Every reading, actor, and device response in this workspace is simulated in-browser using the same deterministic detectors and policy gate as the Node engine. Not a Base product.</p>
      <div class="acts dlg-foot">
        ${
          card.pending
            ? `<button type="button" class="btn" data-run ${running ? "disabled" : ""}>${running ? "Simulating…" : "Simulate Remaining Pack Cases"}</button>`
            : ""
        }
        <button type="button" class="btn2" data-reset>Reset Fleet to Seed</button>
        <button type="button" class="txt" data-cancel>Close</button>
      </div>
    </div>`;
}
