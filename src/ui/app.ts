import {
  Session,
  current,
  ending,
  groups,
  pendingVisit,
  resolved,
  type Pack,
  type Decision,
} from "../response/session.js";
import { urgent } from "../response/problem.js";
import type { RcaCase, ResponseState } from "../response/types.js";
import { labels, place, findings, reasons } from "./copy.js";
import { caseView, dot } from "./case.js";

declare const FLEET_PACK: Pack;
const pack = FLEET_PACK;
const $ = (id: string) => document.getElementById(id)!;
const dialog = $("dialog") as HTMLDialogElement;
const key = "arca.fleet.v1";
const phone = matchMedia("(max-width:600px)");
const outcomes = {
  cleared: "Cleared on their own",
  remote: "Fixed remotely",
  site: "Handled on site",
  back: "Brought back",
};
let s: Session,
  selected: RcaCase,
  tech = false,
  busy = false,
  running = false;
let open = false,
  canSave = true;
let members: RcaCase[] = [];
let checks = new Set<number>();
const getSaved = () => {
  try {
    return localStorage.getItem(key);
  } catch {
    canSave = false;
    return null;
  }
};
const first = () => s.cases.find((c) => urgent(c) && !resolved(c)) ?? s.cases[0];
const home = (c: RcaCase) => `${place(c)} · ${c.case_id}`;
const name = (c: RcaCase) => labels[c.hypothesis!.problem!];

async function init(reset = false) {
  let saved: { fleet?: string; id?: string; tech?: boolean; open?: boolean; checks?: number[] } | undefined;
  try {
    saved = JSON.parse(reset ? "null" : (getSaved() ?? "null"));
  } catch {}
  s = await Session.open(pack, typeof saved?.fleet === "string" ? saved.fleet : null);
  if (saved?.fleet !== s.save()) saved = undefined;
  selected = s.cases.find((c) => c.case_id === saved?.id) ?? first();
  tech = saved?.tech === true;
  open = saved?.open === true;
  checks = new Set(Array.isArray(saved?.checks) ? saved.checks.filter(Number.isInteger) : []);
  render();
}

function save() {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ fleet: s.save(), id: selected.case_id, tech, open, checks: [...checks] }),
    );
  } catch {
    canSave = false;
  }
}

function summary(state: ResponseState) {
  const card = state.scorecard!,
    n = s.cases.length;
  const counts = Object.keys(outcomes).map((k) => s.cases.filter((c) => ending(c) === k).length);
  $("lede").innerHTML = card.pending
    ? `${n} home batteries reported faults. Check the readings, try a safe fix and <b>bring one back only if a technician confirms it failed.</b> Everything here is simulated.`
    : `Of ${n} simulated faults, <b>${counts[3]} batteries came back</b> and ${n - counts[3]} stayed at home. ARCA matched the expected outcome in ${card.matched} cases.`;
  $("cells").innerHTML = s.cases
    .map((c) => {
      const label = `${home(c)}, ${name(c)}, ${ending(c) ? outcomes[ending(c)!] : "open"}`;
      return `<button data-k="${c.case_id}" aria-label="${label}" title="${label}" tabindex="${c === selected ? 0 : -1}" class="${ending(c) ? "o-" + ending(c) : ""} ${c === selected ? "cur" : ""}"></button>`;
    })
    .join("");
  $("tally").innerHTML =
    Object.entries(outcomes)
      .map(([k, text], i) => `<span><i class="dot o-${k}"></i><b>${counts[i]}</b>${text}</span>`)
      .join("") +
    `<span><i class="dot"></i><b>${card.pending}</b>Still open</span>` +
    (card.pending
      ? `<button class="btn2 run" data-run ${running ? "disabled" : ""}>${running ? "Working through them…" : "Work through all of them"}</button>`
      : '<button class="btn2 run" data-reset>Start over</button>');
  const extra = s.cases.filter((c) => card.per_case[c.case_id]?.extra_truck);
  const extraReason = (c: RcaCase) =>
    c.hypothesis?.problem === "offline"
      ? "Offline gateways"
      : c.hypothesis?.problem === "alarm"
        ? "False heat alarms"
        : name(c);
  const split = [...new Set(extra.map(extraReason))].map(
    (k) => `${k} · ${extra.filter((c) => extraReason(c) === k).length}`,
  );
  $("results").innerHTML = `<h2>${card.pending ? "Results so far" : "How it did on all " + n}</h2>
    <table><tr><td>Cases that ended as expected</td><td>${card.matched} of ${card.graded}</td></tr>
    <tr><td>Good batteries brought back by mistake</td><td>${card.wrong_pulls}</td></tr>
    <tr><td>Failed batteries missed</td><td>${card.missed_pulls}</td></tr>
    <tr><td>Cases with an unnecessary visit</td><td>${card.extra_trucks}</td></tr></table>
    ${split.length ? `<p class="note">Unnecessary visits<br>${split.join("<br>")}</p>` : ""}
    <p class="note">This score measures how cases ended. It doesn’t measure diagnosis accuracy. The answer key scores each case after it ends. Every reading, person and action is simulated.</p>`;
}

function category(c: RcaCase) {
  if (resolved(c)) return "Resolved";
  if (c.hold) return "Held for engineering";
  if (pendingVisit(c)) return "Visits scheduled";
  if (current(c)?.action === "hq_recovery") return "Bring back";
  if (current(c)?.action === "dispatch_tech") return urgent(c) ? "Urgent visits" : "Send a technician";
  return "Try remotely first";
}

function list(all: RcaCase[][], visits: RcaCase[]) {
  const L = $("list"),
    y = L.scrollTop;
  const row = (g: RcaCase[]) => {
    const c = g[0],
      chosen = g.includes(selected);
    const count = tech ? home(c) : g.length > 1 ? `${g.length} homes` : place(c);
    const sign =
      current(c)?.action === "hq_recovery"
        ? ` · ${s.approver(c).role === "ops" ? "Operations" : "Engineering"}`
        : "";
    const sub = `${urgent(c) && !resolved(c) ? '<strong class="urgent">Urgent</strong> · ' : ""}${count}${sign}${c.followUp && !resolved(c) ? " · Follow-up" : ""}`;
    return `<button class="row" data-k="${chosen ? selected.case_id : c.case_id}" aria-current="${chosen}">${dot(c)}<span><b>${name(c)}</b><small>${sub}</small></span></button>`;
  };
  $("vb").innerHTML = visits.length ? `<span class="badge">${visits.length}</span>` : "";
  L.innerHTML = tech
    ? `<div class="g">Visits <span>${visits.length}</span></div>${visits.map((c) => row([c])).join("") || '<div class="none">None scheduled</div>'}`
    : [
        "Urgent visits",
        "Try remotely first",
        "Send a technician",
        "Visits scheduled",
        "Bring back",
        "Held for engineering",
        "Resolved",
      ]
        .map((section) => {
          const match = all.filter((g) => category(g[0]) === section);
          if (!match.length && section !== "Bring back") return "";
          return `<div class="g">${section}<span>${match.flat().length}</span></div>${match.map(row).join("") || '<div class="none">Only after someone has checked on site</div>'}`;
        })
        .join("");
  L.scrollTop = y;
  const active = L.querySelector<HTMLElement>("[aria-current=true]");
  if (
    active &&
    active.offsetParent &&
    (active.offsetTop < L.scrollTop + 44 || active.offsetTop + active.offsetHeight > y + L.clientHeight)
  )
    L.scrollTop = active.offsetTop - 54;
}

function patterns(all: RcaCase[][]) {
  const links = all.flatMap((g) => {
    const p = g[0].hypothesis!.problem;
    if (g.length < 3 || g[0].followUp || g[0].hold) return [];
    const line =
      p === "missingFans"
        ? `${g.length} batteries were installed without fans. That points to an installation problem.`
        : p === "intake"
          ? `${g.length} batteries reported blocked intakes. Check how much space installers leave around them.`
          : p === "stalledFan"
            ? `${g.length} batteries had fans drawing high current but barely turning. Check the fans for a common cause.`
            : "";
    return line
      ? [`<button data-k="${g[0].case_id}">${line} <span>See ${g.length} homes →</span></button>`]
      : [];
  });
  $("patterns").innerHTML = links.length ? `<h2>Patterns</h2><div>${links.join("")}</div>` : "";
}

function render(focus = false) {
  const state = s.engine.getState(),
    all = groups(s.cases);
  const visits = all.flat().filter(pendingVisit);
  if (tech && visits.length && !pendingVisit(selected)) selected = visits[0];
  members = all.find((g) => g.includes(selected))!;
  document
    .querySelectorAll<HTMLElement>("header [data-r]")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.r === (tech ? "tech" : "ops"))));
  summary(state);
  list(all, visits);
  patterns(all);
  const empty = tech && !visits.length;
  $("work").classList.toggle("open", open || empty);
  $("case").innerHTML = empty
    ? `<div class="empty"><h2>No visits scheduled</h2><p>When operations sends someone to a battery, the visit shows up here with what to check.</p><button class="btn" data-r="ops">Back to operations</button></div>`
    : caseView(s, state, selected, tech, members);
  if (members.length > 1 && !tech) {
    $("case")
      .querySelector(".where")!
      .insertAdjacentHTML(
        "beforebegin",
        `<details class="homes"><summary>${members.length} homes · ${name(selected)}</summary>${members.map((c) => `<button data-k="${c.case_id}" aria-current="${c === selected}">${home(c)}</button>`).join("")}</details>`,
      );
  }
  $("case")
    .querySelectorAll<HTMLInputElement>("[data-check]")
    .forEach((b, i) => (b.checked = checks.has(i)));
  updateChecks();
  if (!running) save();
  if (!canSave) $("lede").insertAdjacentHTML("beforeend", " Progress can't be saved in this browser.");
  if (focus && !running) {
    if (!open && !empty && phone.matches)
      $("list").querySelector<HTMLElement>("[aria-current=true]")?.focus();
    else {
      $("case").focus({ preventScroll: true });
      const rect = $("work").getBoundingClientRect();
      if (rect.top < 0 || rect.top > innerHeight * 0.45) $("work").scrollIntoView();
    }
  }
}

function updateChecks() {
  const items = [...document.querySelectorAll<HTMLInputElement>("[data-check]")];
  if (!items.length) return;
  checks = new Set(items.flatMap((item, i) => (item.checked ? [i] : [])));
  const done = checks.size === items.length;
  document.querySelector<HTMLButtonElement>("[data-fixed]")!.disabled = !done;
  $("hint").hidden = done;
}

async function decide(d: Decision) {
  await s.act(selected, d);
  tech = false;
  checks.clear();
  render(true);
  $("say").textContent = $("case").querySelector(".rec h3")?.textContent ?? "Updated";
}

function promptFor(kind: "failed" | "changed" | "incomplete" | "hold" | "reset" | "run") {
  const select = kind === "changed" || kind === "incomplete";
  const photo =
    (kind === "changed" || kind === "failed") &&
    s.engine
      .getState()
      .visits.some((v) => v.case_id === selected.case_id && v.state === "scheduled" && v.photos_required);
  const [title, submit] = {
    failed: ["What failed?", "Send report"],
    changed: ["What did you find?", "Send report"],
    incomplete: ["Why couldn't you finish?", "Send report"],
    hold: ["Why decline this step?", "Hold for engineering"],
    reset: ["Start over with a fresh fleet?", "Start over"],
    run: ["Resume held cases too?", "Resume and work through all"],
  }[kind];
  dialog.innerHTML = `<form><h2 id="prompt">${title}</h2>
  ${
    select
      ? `<label>${kind === "changed" ? "Finding" : "Reason"}<select name="choice" required><option value="">Choose one</option>${Object.entries(
          kind === "changed" ? findings : reasons,
        )
          .filter(([k]) => k !== "hardware")
          .map(([k, t]) => `<option value="${k}">${t}</option>`)
          .join("")}</select></label>`
      : ""
  }
  ${
    kind === "reset"
      ? "<p>This clears your saved decisions and visits.</p>"
      : kind === "run"
        ? "<p>Engineering will resume the holds. All remaining approvals and reports will be simulated.</p>"
        : `<label>${kind === "hold" ? "Reason" : kind === "incomplete" ? "Note (optional)" : "Note"}<textarea name="note" maxlength="500" ${kind === "incomplete" ? "" : "required"}></textarea></label>`
  }
  ${photo ? '<label><input type="checkbox" required> Attach inspection photos (simulated)</label>' : ""}
  <div class="acts"><button class="btn">${submit}</button><button type="button" class="txt" data-cancel>Cancel</button></div></form>`;
  const form = dialog.querySelector("form")!;
  form.onsubmit = (e) => {
    e.preventDefault();
    const data = new FormData(form),
      note = String(data.get("note") ?? "").trim(),
      choice = String(data.get("choice"));
    if (!note && kind !== "incomplete" && kind !== "reset" && kind !== "run") {
      form.querySelector("textarea")!.focus();
      return;
    }
    dialog.close();
    void guard(async () => {
      if (kind === "reset") {
        await init(true);
        $("say").textContent = "Fresh fleet ready";
        document.querySelector<HTMLElement>("header [data-r]")!.focus();
        return;
      }
      if (kind === "run") return run();
      await decide(
        kind === "hold"
          ? { type: "hold", reason: note }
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

async function run() {
  running = true;
  tech = false;
  checks.clear();
  $("work").inert = true;
  try {
    await s.runAll(async (c) => {
      selected = c;
      save();
      render();
      await new Promise((r) => setTimeout(r, matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 55));
    });
  } finally {
    running = false;
    $("work").inert = false;
    render();
  }
  $("say").textContent = $("lede").textContent;
  document.querySelector<HTMLElement>(".run")!.focus();
}

async function guard(fn: () => Promise<void>) {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (err) {
    $("say").textContent = String(err);
    $("say").classList.remove("vh");
  } finally {
    busy = false;
  }
}
document.addEventListener("change", (e) => {
  if ((e.target as HTMLElement).matches("[data-check]")) {
    updateChecks();
    save();
  }
});
$("cells").onkeydown = (e) => {
  const i = s.cases.indexOf(selected);
  const n = (
    { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: s.cases.length - 1 } as Record<string, number>
  )[e.key];
  if (n === undefined || busy) return;
  e.preventDefault();
  selected = s.cases[(n + s.cases.length) % s.cases.length];
  tech = false;
  checks.clear();
  render();
  $("cells").querySelector<HTMLElement>(".cur")!.focus();
};
document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b || b.disabled || busy) return;
  const d = b.dataset;
  if (b.closest("dialog")) {
    if ("cancel" in d) dialog.close();
    return;
  }
  void guard(async () => {
    if ("reset" in d) return promptFor("reset");
    if ("run" in d) return s.cases.some((c) => c.hold) ? promptFor("run") : run();
    if ("hold" in d) return promptFor("hold");
    if ("failed" in d) return promptFor("failed");
    if ("changed" in d) return promptFor("changed");
    if ("incomplete" in d) return promptFor("incomplete");
    if ("approve" in d) return decide({ type: "approve" });
    if ("resume" in d) return decide({ type: "resume" });
    if ("fixed" in d) return decide({ type: "fixed" });
    const fromList = !!b.closest("#list, #patterns");
    if ("bulk" in d) {
      await s.approveGroup(members);
      $("say").textContent = `Approved for ${members.length} homes`;
    } else if ("list" in d) {
      open = false;
    } else if (d.k) {
      selected = s.cases.find((c) => c.case_id === d.k)!;
      if (!pendingVisit(selected) || b.closest("#patterns")) tech = false;
      checks.clear();
      open = true;
    } else if ("tech" in d) {
      tech = true;
      open = true;
    } else if (d.r) {
      tech = d.r === "tech";
      open = !tech || s.cases.some(pendingVisit);
      checks.clear();
    } else return;
    render(true);
    if (fromList && members.length > 1 && !tech) $("case").querySelector("details")!.open = true;
  });
});

void guard(() => init());
