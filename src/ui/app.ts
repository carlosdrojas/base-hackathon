import { parsePacketInput, previewPacket } from "../response/packet.js";
import { urgent } from "../response/problem.js";
import {
  Session,
  current,
  ending,
  groups,
  pendingVisit,
  resolved,
  type Decision,
  type Pack,
} from "../response/session.js";
import type { ActionType, RcaCase, ResponseState } from "../response/types.js";
import { caseView, dot, type GateProbe, type OperatorRole } from "./case.js";
import { findings, labels, place, reasons, version } from "./copy.js";
import { copyText, downloadFile, fleetCsv, workOrderMarkdown } from "./export.js";
import { intakeDialogHtml, intakePresets, renderPreviewBox } from "./intake.js";
import { dispatchManifest, patternsView, validationDialogHtml } from "./views.js";

declare const FLEET_PACK: Pack;
const pack = FLEET_PACK;
const key = "arca.v2";
const $ = (id: string) => document.getElementById(id)!;
const dialog = $("dialog") as HTMLDialogElement;
const phone = matchMedia("(max-width:720px)");

type ViewMode = "triage" | "dispatch" | "patterns";
type QueueFilter = "open" | "urgent" | "remote" | "field" | "return" | "held" | "resolved" | "all";

const outcomes = {
  cleared: "Cleared",
  remote: "Remote fix",
  site: "On-site fix",
  back: "Returned",
};

let s: Session;
let selected: RcaCase;
let view: ViewMode = "triage";
let role: OperatorRole = "ops";
let filter: QueueFilter = "open";
let search = "";
let grouped = true;
let techFilter = "all";
let evTab: "readings" | "trace" = "readings";
let open = false;
let busy = false;
let running = false;
let canSave = true;
let members: RcaCase[] = [];
let checks = new Set<number>();
let gateProbe: GateProbe | null = null;
let gateAlert: string | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

const getSaved = () => {
  try {
    return localStorage.getItem(key);
  } catch {
    canSave = false;
    return null;
  }
};

const first = () => s.cases.find((c) => urgent(c) && !resolved(c)) ?? s.cases.find((c) => !resolved(c)) ?? s.cases[0];
const home = (c: RcaCase) => `${place(c)} · ${c.case_id}`;
const name = (c: RcaCase) => labels[c.hypothesis!.problem!];

function showToast(msg: string) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  $("say").textContent = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

async function init(reset = false) {
  let saved:
    | {
        fleet?: string;
        id?: string;
        view?: ViewMode;
        role?: OperatorRole;
        filter?: QueueFilter;
        grouped?: boolean;
        open?: boolean;
        checks?: number[];
      }
    | undefined;
  try {
    saved = JSON.parse(reset ? "null" : (getSaved() ?? "null"));
  } catch {}
  s = await Session.open(pack, typeof saved?.fleet === "string" ? saved.fleet : null);
  if (saved?.fleet !== s.save()) saved = undefined;
  selected = s.cases.find((c) => c.case_id === saved?.id) ?? first();
  view = saved?.view && ["triage", "dispatch", "patterns"].includes(saved.view) ? saved.view : "triage";
  role = saved?.role && ["ops", "engineer", "tech"].includes(saved.role) ? saved.role : "ops";
  filter = saved?.filter ?? "open";
  grouped = saved?.grouped ?? true;
  open = saved?.open === true;
  checks = new Set(Array.isArray(saved?.checks) ? saved.checks.filter(Number.isInteger) : []);
  gateProbe = null;
  gateAlert = null;
  render();
}

function save() {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        fleet: s.save(),
        id: selected.case_id,
        view,
        role,
        filter,
        grouped,
        open,
        checks: [...checks],
      }),
    );
  } catch {
    canSave = false;
  }
}

function matchesFilter(c: RcaCase): boolean {
  const step = current(c);
  switch (filter) {
    case "open":
      return !resolved(c);
    case "urgent":
      return !resolved(c) && urgent(c);
    case "remote":
      return !resolved(c) && !c.hold && !pendingVisit(c) && !!step && !["dispatch_tech", "hq_recovery"].includes(step.action);
    case "field":
      return !resolved(c) && !c.hold && (pendingVisit(c) || step?.action === "dispatch_tech");
    case "return":
      return !resolved(c) && !c.hold && step?.action === "hq_recovery";
    case "held":
      return !resolved(c) && !!c.hold;
    case "resolved":
      return resolved(c);
    case "all":
      return true;
  }
}

function matchesSearch(c: RcaCase): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  const hay = `${c.case_id} ${c.vin} ${c.site} ${name(c)} ${c.hypothesis!.root_cause} ${c.fw_version}`.toLowerCase();
  return hay.includes(q);
}

function category(c: RcaCase): string {
  if (resolved(c)) return "Resolved";
  if (c.hold) return "Held for Engineering";
  if (pendingVisit(c)) return "Dispatched (Active Visits)";
  if (current(c)?.action === "hq_recovery") return "Pending Return Sign-Off";
  if (current(c)?.action === "dispatch_tech") return urgent(c) ? "Urgent Safety / L0" : "Field Dispatch Needed";
  return "Remote / Diagnostic Actions";
}

function renderTopAndKpis(state: ResponseState) {
  const cases = state.cases;
  const openCases = cases.filter((c) => !resolved(c));
  const urgentCount = openCases.filter(urgent).length;
  const scheduledVisits = state.visits.filter((v) => v.state === "scheduled");
  const returnCount = openCases.filter((c) => !c.hold && current(c)?.action === "hq_recovery").length;
  const heldCount = openCases.filter((c) => !!c.hold).length;
  const resolvedCases = cases.filter(resolved);
  const keptCount = resolvedCases.filter((c) => ending(c) !== "back").length;
  const backCount = resolvedCases.filter((c) => ending(c) === "back").length;

  // Cluster + bug report count
  const problemCounts = new Map<string, number>();
  for (const c of cases) {
    const p = c.hypothesis!.problem!;
    problemCounts.set(p, (problemCounts.get(p) ?? 0) + 1);
  }
  const clusterCount = [...problemCounts.values()].filter((n) => n >= 2).length + state.bug_reports.length;

  $("cnt-triage").textContent = String(openCases.length);
  $("cnt-dispatch").textContent = String(scheduledVisits.length);
  $("cnt-patterns").textContent = String(clusterCount);

  document.querySelectorAll<HTMLElement>("[data-view]").forEach((b) => {
    if (b.dataset.view === view) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });

  document.querySelectorAll<HTMLElement>("[data-role]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.role === role));
  });

  const kpiBtn = (f: QueueFilter, label: string, val: string, tone = "") =>
    `<button class="kpi ${tone} ${view === "triage" && filter === f ? "active" : ""}" data-kpi-filter="${f}"><span>${label}</span><b>${val}</b></button>`;

  $("kpis").innerHTML = [
    kpiBtn("urgent", "Urgent / L0", String(urgentCount), urgentCount ? "k-danger" : ""),
    kpiBtn("open", "Open Queue", String(openCases.length)),
    `<button class="kpi ${view === "dispatch" ? "active" : ""}" data-view-jump="dispatch"><span>Active Visits</span><b>${scheduledVisits.length}</b></button>`,
    kpiBtn("return", "Return Sign-Off", String(returnCount), returnCount ? "k-warn" : ""),
    kpiBtn("held", "Held (Eng)", String(heldCount)),
    kpiBtn("resolved", "Resolved", `${keptCount} kept · ${backCount} returned`, resolvedCases.length ? "k-ok" : ""),
  ].join("");

  $("cells").innerHTML = cases
    .map((c) => {
      const o = ending(c);
      const cls = o ? `o-${o}` : c.hold ? "o-hold" : urgent(c) ? "o-urgent" : "";
      const label = `${c.case_id} · ${place(c)} · ${name(c)} · ${o ? outcomes[o] : c.hold ? "held" : "open"}`;
      return `<button data-k="${c.case_id}" aria-label="${label}" title="${label}" tabindex="${c === selected ? 0 : -1}" class="${cls} ${c === selected ? "cur" : ""}"></button>`;
    })
    .join("");
}

function renderListControls(totalVisible: number) {
  const chips: [QueueFilter, string][] = [
    ["open", "Open"],
    ["urgent", "Urgent"],
    ["remote", "Remote"],
    ["field", "Field"],
    ["return", "Return"],
    ["held", "Held"],
    ["resolved", "Resolved"],
    ["all", "All"],
  ];
  const el = $("list-controls");
  const existingInput = el.querySelector<HTMLInputElement>("input[data-search]");
  const hadFocus = existingInput && document.activeElement === existingInput;
  const selStart = existingInput?.selectionStart ?? search.length;

  el.innerHTML =
    view === "dispatch"
      ? `<div class="lc-row"><span class="lc-label">Scheduled Visits (${totalVisible})</span></div>`
      : `<div class="search-wrap">
          <input type="search" data-search value="${search.replace(/"/g, "&quot;")}" placeholder="Search VIN, case ID, city, fault…" aria-label="Search cases" />
        </div>
        <div class="fchips">
          ${chips.map(([k, lbl]) => `<button class="fchip ${filter === k ? "on" : ""}" data-filter="${k}">${lbl}</button>`).join("")}
        </div>
        <div class="lc-meta">
          <span>${totalVisible} case${totalVisible === 1 ? "" : "s"}</span>
          <label class="grp-toggle"><input type="checkbox" data-toggle-group ${grouped ? "checked" : ""} /> Group similar</label>
        </div>`;

  if (hadFocus) {
    const nextInput = el.querySelector<HTMLInputElement>("input[data-search]");
    if (nextInput) {
      nextInput.focus();
      nextInput.setSelectionRange(selStart, selStart);
    }
  }
}

function renderQueue(state: ResponseState, allGroups: RcaCase[][], visits: RcaCase[]) {
  const L = $("list");
  const y = L.scrollTop;

  const row = (g: RcaCase[]) => {
    const c = g[0];
    const chosen = g.includes(selected);
    const displayCase = chosen ? selected : c;
    const step = current(displayCase);
    const countLabel =
      view === "dispatch"
        ? `${place(displayCase)} · ${displayCase.case_id}`
        : g.length > 1
          ? `${g.length} units · ${place(c).split(",")[0]}…`
          : `${place(displayCase)} · ${displayCase.case_id}`;
    const stageTag = resolved(displayCase)
      ? outcomes[ending(displayCase)!]
      : displayCase.hold
        ? "Held"
        : pendingVisit(displayCase)
          ? state.visits.find((v) => v.case_id === displayCase.case_id && v.state === "scheduled")?.assignee.name ?? "Dispatched"
          : step?.action === "hq_recovery"
            ? `${step.approvals.length}/2 Signed`
            : step?.requires === "engineer"
              ? "Eng Only"
              : urgent(displayCase)
                ? "L0 Safety"
                : step?.level ?? "";
    const customDot = s.isCustom(displayCase.vin) ? '<span class="mini-new">NEW</span>' : "";
    return `
      <button class="row" data-k="${displayCase.case_id}" aria-current="${chosen}">
        ${dot(displayCase)}
        <span class="row-body">
          <span class="row-top"><b>${name(displayCase)}</b>${customDot}</span>
          <small>${countLabel} · <em>${stageTag}</em></small>
        </span>
      </button>`;
  };

  if (view === "dispatch") {
    const filteredVisits =
      techFilter === "all"
        ? visits
        : visits.filter((c) =>
            state.visits.some((v) => v.case_id === c.case_id && v.state === "scheduled" && v.assignee.id === techFilter),
          );
    renderListControls(filteredVisits.length);
    L.innerHTML = filteredVisits.length
      ? filteredVisits.map((c) => row([c])).join("")
      : '<div class="none">No visits match this technician filter.</div>';
  } else {
    const matchingCases = state.cases.filter((c) => matchesFilter(c) && matchesSearch(c));
    renderListControls(matchingCases.length);
    const rowsToShow = grouped
      ? allGroups
          .map((g) => g.filter((c) => matchesFilter(c) && matchesSearch(c)))
          .filter((g) => g.length > 0)
      : matchingCases
          .sort((a, b) => Number(urgent(b)) - Number(urgent(a)))
          .map((c) => [c]);

    const sections = [
      "Urgent Safety / L0",
      "Remote / Diagnostic Actions",
      "Field Dispatch Needed",
      "Dispatched (Active Visits)",
      "Pending Return Sign-Off",
      "Held for Engineering",
      "Resolved",
    ];
    const html = sections
      .map((sec) => {
        const match = rowsToShow.filter((g) => category(g[0]) === sec);
        if (!match.length) return "";
        return `<div class="g">${sec}<span>${match.flat().length}</span></div>${match.map(row).join("")}`;
      })
      .join("");
    L.innerHTML = html || '<div class="none">No cases match the active filter or search.</div>';
  }

  L.scrollTop = y;
  const active = L.querySelector<HTMLElement>("[aria-current=true]");
  if (
    active &&
    active.offsetParent &&
    (active.offsetTop < L.scrollTop + 44 || active.offsetTop + active.offsetHeight > y + L.clientHeight)
  ) {
    L.scrollTop = active.offsetTop - 54;
  }
}

function render(focus = false) {
  const state = s.engine.getState();
  const allGroups = groups(state.cases);
  const visits = allGroups.flat().filter(pendingVisit);

  renderTopAndKpis(state);

  const patternsEl = $("patterns-view");
  const workEl = $("work");
  const dispatchHdr = $("dispatch-header");

  if (view === "patterns") {
    workEl.hidden = true;
    dispatchHdr.innerHTML = "";
    patternsEl.hidden = false;
    patternsEl.innerHTML = patternsView(s, state);
    if (!running) save();
    return;
  }

  patternsEl.hidden = true;
  workEl.hidden = false;

  if (view === "dispatch") {
    dispatchHdr.innerHTML = dispatchManifest(state, techFilter);
    const filteredVisits =
      techFilter === "all"
        ? visits
        : visits.filter((c) =>
            state.visits.some((v) => v.case_id === c.case_id && v.state === "scheduled" && v.assignee.id === techFilter),
          );
    if (filteredVisits.length && !filteredVisits.includes(selected)) {
      selected = filteredVisits[0];
    }
    members = [selected];
    renderQueue(state, allGroups, visits);
    const empty = !filteredVisits.length;
    workEl.classList.toggle("open", open || empty);
    $("case").innerHTML = empty
      ? `<div class="empty">
          <h2>No field visits scheduled</h2>
          <p>Dispatch a technician from the Triage queue to generate a parts manifest, safety checklist, and field work order here.</p>
          <button class="btn" data-view-jump="triage">Go to Triage Queue</button>
        </div>`
      : caseView(s, state, selected, "tech", [selected], { evTab, probe: gateProbe, gateAlert });
  } else {
    dispatchHdr.innerHTML = "";
    members = grouped ? (allGroups.find((g) => g.includes(selected)) ?? [selected]) : [selected];
    renderQueue(state, allGroups, visits);
    workEl.classList.toggle("open", open);
    $("case").innerHTML = caseView(s, state, selected, role, members, {
      evTab,
      probe: gateProbe,
      gateAlert,
    });
  }

  $("case")
    .querySelectorAll<HTMLInputElement>("[data-check]")
    .forEach((b, i) => (b.checked = checks.has(i)));
  updateChecks();

  if (!running) save();
  if (focus && !running) {
    if (!open && phone.matches) {
      $("list").querySelector<HTMLElement>("[aria-current=true]")?.focus();
    } else {
      $("case").focus({ preventScroll: true });
    }
  }
}

function updateChecks() {
  const items = [...document.querySelectorAll<HTMLInputElement>("[data-check]")];
  if (!items.length) return;
  checks = new Set(items.flatMap((item, i) => (item.checked ? [i] : [])));
  const done = checks.size === items.length;
  const fixedBtn = document.querySelector<HTMLButtonElement>("[data-fixed]");
  if (fixedBtn) fixedBtn.disabled = !done;
  const hint = document.getElementById("hint");
  if (hint) hint.hidden = done;
}

async function decide(d: Decision) {
  gateAlert = null;
  await s.act(selected, d);
  checks.clear();
  if (view === "dispatch" && !pendingVisit(selected)) {
    const remaining = s.cases.filter(pendingVisit);
    if (remaining.length) selected = remaining[0];
  }
  render(true);
  showToast($("case").querySelector(".rec h3")?.textContent ?? "Case updated");
}

function openIntakeDialog() {
  const allowlist = s.pack.seed.fw_allowlist;
  const nextSeq = s.cases.length + 11;
  const nextVin = `BP-LIVE-${String(nextSeq).padStart(4, "0")}`;
  dialog.innerHTML = intakeDialogHtml(allowlist, nextVin);
  const form = dialog.querySelector<HTMLFormElement>("[data-intake-form]")!;
  let mode: "form" | "raw" = "form";

  const readFormPacket = () => {
    const fd = new FormData(form);
    const row: Record<string, string> = {};
    for (const [k, v] of fd.entries()) {
      if (["site", "raw_packet", "overtemp_signature", "ct_polarity_reversed", "gateway_offline", "checklist_incomplete"].includes(k))
        continue;
      row[k] = String(v);
    }
    const check = (n: string) => (form.querySelector<HTMLInputElement>(`[name="${n}"]`)?.checked ? "Y" : "N");
    row.overtemp_signature = check("overtemp_signature");
    row.ct_polarity_reversed = check("ct_polarity_reversed");
    row.gateway_offline = check("gateway_offline");
    row.checklist_complete = check("checklist_incomplete") === "Y" ? "N" : "Y";
    row.fan_pwm_1 = row.fan_pwm_0;
    row.fan_rpm_1 = row.fan_rpm_0;
    row.fan_current_1_a = row.fan_current_0_a;
    const site = String(fd.get("site") ?? "Austin, TX (garage)");
    return { row, site };
  };

  const refreshPreview = () => {
    const errEl = form.querySelector<HTMLElement>("[data-raw-err]")!;
    errEl.hidden = true;
    try {
      const parsed =
        mode === "raw"
          ? parsePacketInput(form.querySelector<HTMLTextAreaElement>("[name=raw_packet]")!.value)
          : readFormPacket();
      const prev = previewPacket(parsed.row, allowlist, nextVin);
      form.querySelector("#intake-preview")!.innerHTML = renderPreviewBox(prev);
    } catch (e) {
      if (mode === "raw") {
        errEl.textContent = e instanceof Error ? e.message : String(e);
        errEl.hidden = false;
      }
    }
  };

  form.addEventListener("input", refreshPreview);
  form.addEventListener("change", refreshPreview);

  form.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest("button");
    if (!btn) return;
    if ("intaketab" in btn.dataset) {
      mode = btn.dataset.intaketab as "form" | "raw";
      form.querySelectorAll<HTMLElement>("[data-intaketab]").forEach((t) => {
        t.setAttribute("aria-selected", String(t.dataset.intaketab === mode));
      });
      form.querySelector<HTMLElement>('[data-intake-pane="form"]')!.hidden = mode !== "form";
      form.querySelector<HTMLElement>('[data-intake-pane="raw"]')!.hidden = mode !== "raw";
      refreshPreview();
      return;
    }
    if ("preset" in btn.dataset) {
      const preset = intakePresets(allowlist).find((p) => p.id === btn.dataset.preset);
      if (!preset) return;
      (form.querySelector('[name="site"]') as HTMLInputElement).value = preset.site;
      for (const [k, v] of Object.entries(preset.row)) {
        const input = form.querySelector<HTMLInputElement>(`[name="${k}"]`);
        if (!input) continue;
        if (input.type === "checkbox") input.checked = v === "Y";
        else input.value = String(v);
      }
      const inc = form.querySelector<HTMLInputElement>('[name="checklist_incomplete"]');
      if (inc) inc.checked = preset.row.checklist_complete === "N";
      refreshPreview();
    }
  });

  form.onsubmit = (e) => {
    e.preventDefault();
    const errEl = form.querySelector<HTMLElement>("[data-raw-err]")!;
    errEl.hidden = true;
    void guard(async () => {
      try {
        const parsed =
          mode === "raw"
            ? parsePacketInput(form.querySelector<HTMLTextAreaElement>("[name=raw_packet]")!.value)
            : readFormPacket();
        const created = await s.ingestPacket(parsed.row, parsed.site ?? "Austin, TX (garage)");
        dialog.close();
        selected = created;
        view = "triage";
        filter = resolved(created) ? "all" : "open";
        search = "";
        open = true;
        gateProbe = null;
        gateAlert = null;
        render(true);
        showToast(`Ingested ${created.case_id} (${created.vin}) — ${name(created)}`);
      } catch (err) {
        errEl.textContent = err instanceof Error ? err.message : String(err);
        errEl.hidden = false;
      }
    });
  };

  dialog.showModal();
}

function openValidationDialog() {
  dialog.innerHTML = validationDialogHtml(s, s.engine.getState(), running);
  dialog.showModal();
}

function promptFor(kind: "failed" | "changed" | "incomplete" | "hold" | "reset" | "run") {
  const select = kind === "changed" || kind === "incomplete";
  const photo =
    (kind === "changed" || kind === "failed") &&
    s.engine
      .getState()
      .visits.some((v) => v.case_id === selected.case_id && v.state === "scheduled" && v.photos_required);
  const [title, submit] = {
    failed: ["Confirm Failed Hardware on Site", "Submit Failure Report"],
    changed: ["Report Different On-Site Finding", "Submit Field Report"],
    incomplete: ["Report Incomplete Visit", "Submit Report"],
    hold: ["Decline Step & Place on Engineering Hold", "Place on Hold"],
    reset: ["Reset Fleet to Clean Seed?", "Reset Fleet"],
    run: ["Resume Held Cases & Simulate Pack?", "Resume & Simulate"],
  }[kind];

  dialog.innerHTML = `<form class="prompt-form">
    <div class="dlg-head">
      <h2 id="prompt">${title}</h2>
      <button type="button" class="icon-close" data-cancel aria-label="Close">×</button>
    </div>
    ${
      select
        ? `<label>${kind === "changed" ? "Observed Finding" : "Incomplete Reason"}
            <select name="choice" required>
              <option value="">Choose one</option>
              ${Object.entries(kind === "changed" ? findings : reasons)
                .filter(([k]) => k !== "hardware")
                .map(([k, t]) => `<option value="${k}">${t}</option>`)
                .join("")}
            </select>
          </label>`
        : ""
    }
    ${
      kind === "reset"
        ? "<p>This clears all approvals, field reports, and custom ingested fault packets.</p>"
        : kind === "run"
          ? "<p>Engineering will resume held cases and simulate all remaining pack decisions and visits.</p>"
          : `<label>${kind === "hold" ? "Reason for Hold" : kind === "incomplete" ? "Technician Note (optional)" : "Technician Inspection Note"}
              <textarea name="note" maxlength="500" ${kind === "incomplete" ? "" : "required"} placeholder="${kind === "failed" ? "e.g. Phase A IGBT shorted; thermal paste intact; unit made safe." : ""}"></textarea>
            </label>`
    }
    ${photo ? '<label class="check-inline"><input type="checkbox" required> Attach on-site inspection photos (simulated)</label>' : ""}
    <div class="acts dlg-foot">
      <button class="btn">${submit}</button>
      <button type="button" class="btn2" data-cancel>Cancel</button>
    </div>
  </form>`;

  const form = dialog.querySelector("form")!;
  form.onsubmit = (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const note = String(data.get("note") ?? "").trim();
    const choice = String(data.get("choice"));
    if (!note && kind !== "incomplete" && kind !== "reset" && kind !== "run") {
      form.querySelector("textarea")!.focus();
      return;
    }
    dialog.close();
    void guard(async () => {
      if (kind === "reset") {
        await init(true);
        showToast("Fleet reset to seed");
        return;
      }
      if (kind === "run") return runAllSim();
      const actingRole: "ops" | "engineer" = role === "engineer" ? "engineer" : "ops";
      await decide(
        kind === "hold"
          ? { type: "hold", reason: note, role: actingRole }
          : kind === "failed"
            ? { type: "changed", finding: "hardware", note }
            : kind === "changed"
              ? { type: kind, finding: choice as keyof typeof findings, note }
              : { type: kind, reason: choice as keyof typeof reasons, note },
      );
    });
  };
  dialog.showModal();
}

async function runAllSim() {
  running = true;
  checks.clear();
  $("work").inert = true;
  if (dialog.open) dialog.close();
  try {
    await s.runAll(async (c) => {
      selected = c;
      save();
      render();
      await new Promise((r) => setTimeout(r, matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 25));
    });
  } finally {
    running = false;
    $("work").inert = false;
    filter = "all";
    render();
  }
  showToast("Simulation complete — open Validation to review pack scorecard");
  openValidationDialog();
}

async function guard(fn: () => Promise<void>) {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  } finally {
    busy = false;
  }
}

document.addEventListener("input", (e) => {
  const el = e.target as HTMLElement;
  if (el.matches("[data-search]")) {
    search = (el as HTMLInputElement).value;
    render();
  }
});

document.addEventListener("change", (e) => {
  const el = e.target as HTMLElement;
  if (el.matches("[data-check]")) {
    updateChecks();
    save();
  } else if (el.matches("[data-toggle-group]")) {
    grouped = (el as HTMLInputElement).checked;
    render();
  }
});

$("cells").onkeydown = (e) => {
  const i = s.cases.indexOf(selected);
  const n = ({ ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: s.cases.length - 1 } as Record<string, number>)[e.key];
  if (n === undefined || busy) return;
  e.preventDefault();
  selected = s.cases[(n + s.cases.length) % s.cases.length];
  view = "triage";
  checks.clear();
  gateProbe = null;
  gateAlert = null;
  render();
  $("cells").querySelector<HTMLElement>(".cur")?.focus();
};

document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b || b.disabled || busy) return;
  const d = b.dataset;

  if (b.closest("dialog")) {
    if ("cancel" in d) {
      dialog.close();
      return;
    }
    if ("reset" in d) {
      dialog.close();
      promptFor("reset");
      return;
    }
    if ("run" in d) {
      dialog.close();
      if (s.cases.some((c) => c.hold)) promptFor("run");
      else void guard(() => runAllSim());
      return;
    }
    return;
  }

  void guard(async () => {
    if ("openIntake" in d) return openIntakeDialog();
    if ("openValidation" in d) return openValidationDialog();
    if ("exportCsv" in d) {
      const csv = fleetCsv(s, s.engine.getState());
      downloadFile(`arca-fleet-${new Date().toISOString().slice(0, 10)}.csv`, csv, "text/csv;charset=utf-8");
      showToast("Downloaded fleet CSV");
      return;
    }
    if (d.exportWo) {
      const c = s.cases.find((x) => x.case_id === d.exportWo);
      if (!c) return;
      const md = workOrderMarkdown(s, s.engine.getState(), c);
      downloadFile(`${c.case_id.toLowerCase()}-${c.vin.toLowerCase()}.md`, md, "text/markdown;charset=utf-8");
      showToast(`Exported work order ${c.case_id}.md`);
      return;
    }
    if (d.copyBug || d.dlBug) {
      const rep = s.engine.getState().bug_reports.find((r) => r.report_id === (d.copyBug ?? d.dlBug));
      if (!rep) return;
      if (d.copyBug) {
        const ok = await copyText(rep.body_md);
        showToast(ok ? `Copied ${rep.report_id} Markdown` : "Clipboard unavailable — use Download .md");
      } else {
        downloadFile(`${rep.report_id.toLowerCase()}.md`, rep.body_md, "text/markdown;charset=utf-8");
        showToast(`Downloaded ${rep.report_id}.md`);
      }
      return;
    }
    if (d.evtab) {
      evTab = d.evtab as "readings" | "trace";
      render();
      return;
    }
    if (d.probe) {
      const activeRole = role === "tech" ? "ops" : role;
      const probes: Record<string, { label: string; action: ActionType; params?: Record<string, string> }> = {
        reboot: { label: "Remote Reboot", action: "reboot" },
        ota_signed: { label: `Signed OTA (${version(s.pack.seed.fw_allowlist[0] ?? "")})`, action: "ota_to_allowlisted" },
        ota_unsigned: {
          label: "Unsigned OTA (9.9.9-dev)",
          action: "ota_to_allowlisted",
          params: { target_fw: "core-inv-9.9.9-dev" },
        },
        read: { label: "Read-Only CAN Query", action: "can_health_query" },
        hq: { label: "HQ Battery Return", action: "hq_recovery" },
      };
      const spec = probes[d.probe];
      if (!spec) return;
      gateProbe = {
        caseId: selected.case_id,
        label: spec.label,
        result: s.checkGate(selected, spec.action, activeRole, spec.params),
      };
      render();
      return;
    }
    if (d.roleSwitch) {
      role = d.roleSwitch as OperatorRole;
      gateAlert = null;
      gateProbe = null;
      render();
      showToast(`Switched active operator to ${role === "engineer" ? "J. Park (Engineering)" : "M. Alvarez (Operations)"}`);
      return;
    }
    if (d.role) {
      role = d.role as OperatorRole;
      gateAlert = null;
      gateProbe = null;
      if (role === "tech") view = "dispatch";
      else if (view === "dispatch") view = "triage";
      render();
      return;
    }
    if (d.view || d.viewJump) {
      view = (d.view ?? d.viewJump) as ViewMode;
      if (view === "dispatch") role = "tech";
      else if (role === "tech") role = "ops";
      gateAlert = null;
      render();
      return;
    }
    if (d.openDispatch) {
      const c = s.cases.find((x) => x.case_id === d.openDispatch);
      if (c) selected = c;
      view = "dispatch";
      role = "tech";
      open = true;
      checks.clear();
      render(true);
      return;
    }
    if (d.openTriage) {
      const c = s.cases.find((x) => x.case_id === d.openTriage);
      if (c) selected = c;
      view = "triage";
      if (role === "tech") role = "ops";
      filter = resolved(selected) ? "all" : "open";
      open = true;
      render(true);
      return;
    }
    if (d.kpiFilter) {
      filter = d.kpiFilter as QueueFilter;
      view = "triage";
      if (role === "tech") role = "ops";
      const match = s.cases.find((c) => matchesFilter(c) && matchesSearch(c));
      if (match) selected = match;
      render();
      return;
    }
    if (d.filter) {
      filter = d.filter as QueueFilter;
      const match = s.cases.find((c) => matchesFilter(c) && matchesSearch(c));
      if (match && !matchesFilter(selected)) selected = match;
      render();
      return;
    }
    if (d.techFilter) {
      techFilter = d.techFilter;
      render();
      return;
    }
    if ("hold" in d) return promptFor("hold");
    if ("failed" in d) return promptFor("failed");
    if ("changed" in d) return promptFor("changed");
    if ("incomplete" in d) return promptFor("incomplete");
    if ("fixed" in d) return decide({ type: "fixed" });
    if ("resume" in d) {
      if (role !== "engineer") {
        gateAlert = "Only Engineering (J. Park) can resume a held case.";
        render();
        return;
      }
      return decide({ type: "resume", role: "engineer" });
    }
    if ("approve" in d) {
      const actingRole: "ops" | "engineer" = role === "engineer" ? "engineer" : "ops";
      const res = await s.tryApproveAs(selected, actingRole);
      if (res.kind === "deny") {
        gateAlert = res.reason;
        render();
        showToast("Policy gate denied action — logged to audit trail");
        return;
      }
      gateAlert = null;
      gateProbe = null;
      render(true);
      showToast(res.kind === "needs_approval" ? `Signed — still needs ${res.missing.join(" + ")}` : "Step approved & executed");
      return;
    }
    if ("bulk" in d) {
      const actingRole: "ops" | "engineer" = role === "engineer" ? "engineer" : "ops";
      await s.approveGroup(members, actingRole);
      gateAlert = null;
      render(true);
      showToast(`Batch approved ${members.length} units`);
      return;
    }
    if ("list" in d) {
      open = false;
      render(true);
      return;
    }
    if (d.k) {
      const found = s.cases.find((c) => c.case_id === d.k);
      if (!found) return;
      selected = found;
      if (view === "patterns") view = "triage";
      if (!pendingVisit(selected) && view === "dispatch") {
        view = "triage";
        if (role === "tech") role = "ops";
      }
      checks.clear();
      gateProbe = null;
      gateAlert = null;
      open = true;
      render(true);
      return;
    }
  });
});

void guard(() => init());
