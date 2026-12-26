import type { Row } from "../sim/core-pack.js";
import type { Problem } from "../response/problem.js";

const R = (v: string | number) => Math.round(+v);
const hot = (p: Row) => `${R(p.t_heatsink_c)}°C`,
  air = (p: Row) => `${R(p.t_ambient_c)}°C`,
  rpm = (p: Row) => `${R(p.fan_rpm_0)} / ${R(p.fan_rpm_1)} rpm`;

export function battery(p: Row, problem: Problem, P: string, value: string) {
  const max = Math.max(+p.t_igbt_a_c, +p.t_igbt_b_c, +p.t_igbt_c_c);
  const cl = (k: string) => (P === k && !["once", "warm", "home"].includes(problem) ? "bad" : "");
  const miss = problem === "missingFans";
  const v = (k: string) => (P === k ? value : "");
  const fan = (x: number, r: string) => {
    const n = +r;
    return `<circle class="bx" cx="${x}" cy="52" r="35"/>${miss ? "" : `<g class="${n > 100 ? "spin" : ""}" style="--t:${n > 100 ? (1000 / n).toFixed(2) : 0}s"><circle cx="${x}" cy="52" r="33" fill="none"/>${[0, 72, 144, 216, 288].map((a) => `<path class="ln" transform="rotate(${a} ${x} 52)" d="M${x} 45q12 -6 8 -23q-14 -3 -15 9"/>`).join("")}<circle class="fl" cx="${x}" cy="52" r="7"/></g>`}`;
  };
  const mod = (x: number, n: string, t: string) => {
    const b = P === "mods" && +t === max ? cl("mods") : "";
    return `<g class="${b}"><rect class="bx" x="${x}" y="132" width="56" height="50" rx="4"/><text x="${x + 28}" y="155">${R(t) + "°"}</text><text class="s" x="${x + 28}" y="172">${n}</text></g>`;
  };
  const cells = [];
  for (let r = 0; r < 3; r++)
    for (let i = 0; i < 4; i++)
      cells.push(`<rect class="fl" x="${24 + i * 45.5}" y="${280 + r * 36}" width="39" height="29" rx="3"/>`);
  const y = [52, 157, 226, 330, 408],
    lab = (i: number, k: string, n: string, val: string) =>
      `<div class="lab ${cl(k)}" style="top:${y[i] / 4.4}%">${n}<b>${val}</b></div>`;
  const heatK = P === "heat" ? "heat" : P === "mods" ? "mods" : "heat";
  const ctl = P === "gw" ? lab(2, "gw", "Gateway", v("gw")) : lab(2, "ctrl", "Controller", v("ctrl") || "Normal");
  const right =
    P === "ct" ? ["ct", "Sensor", v("ct")] : P === "home" ? ["home", "Home", v("home")] : ["", "Home", ""];
  const summary = `Battery diagram. Fans ${rpm(p)}, modules ${R(p.t_igbt_a_c)}, ${R(p.t_igbt_b_c)} and ${R(p.t_igbt_c_c)} degrees.`;
  return `<div class="unit"><svg viewBox="0 0 312 440" role="img" aria-label="${summary}">
 ${y.map((q, i) => `<path class="lead ${cl(["fans", heatK, P === "gw" ? "gw" : "ctrl", "cells", "air"][i])}" d="M-8 ${q}H10"/>`).join("")}
 <rect class="shell" x="10" y="2" width="208" height="434" rx="14"/>
 <g class="${cl("fans")} ${miss ? "missing" : ""}">${fan(64, p.fan_rpm_0)}${fan(164, p.fan_rpm_1)}</g>
 <path class="ln" d="M24 106H204M24 112H204M24 118H204M24 124H204" opacity=".6"/>
 ${mod(22, "A", p.t_igbt_a_c)}${mod(86, "B", p.t_igbt_b_c)}${mod(150, "C", p.t_igbt_c_c)}
 <g class="${cl("ctrl")}"><rect class="bx" x="24" y="204" width="104" height="46" rx="4"/><rect class="fl" x="58" y="215" width="36" height="24" rx="2"/><path class="ln" d="M34 214v26M42 214v26M110 214v26M118 214v26"/></g>
 <g class="${cl("gw")}"><rect class="bx" x="140" y="204" width="64" height="46" rx="4"/><path class="ln" d="M172 238v.1M165 231q7 -6 14 0M159 224q13 -11 26 0" stroke-linecap="round"/></g>
 <g class="${cl("cells")}">${cells.join("")}</g>
 <g class="${cl("air")}"><path class="ln" d="M40 404H188M40 411H188M40 418H188" stroke-linecap="round"/></g>
 <path class="ln" d="M218 227H270V262"/><g class="${cl("ct")}"><circle class="bx" cx="244" cy="227" r="11"/><path class="ln" d="${P === "ct" ? "M249 227h-10m4 -4l-4 4l4 4" : "M239 227h10m-4 -4l4 4l-4 4"}"/></g>
 <g class="${cl("home")}"><path class="bx" d="M246 286L270 264L294 286V314H246Z" stroke-linejoin="round"/><path class="ln" d="M264 314V298H276V314"/></g></svg>
 ${lab(0, "fans", "Fans", miss ? "None fitted" : rpm(p))}${heatK === "mods" ? lab(1, "mods", "Power modules", `${R(max)}°C peak`) : lab(1, "heat", "Heat sink", v("heat") || hot(p))}${ctl}${lab(3, "cells", "Cells", P === "cells" ? `${(+p.t_cell_spread_c).toFixed(1)}°C apart` : `Within ${Math.ceil(+p.t_cell_spread_c)}°C`)}${lab(4, "air", P === "air" && value ? "Air intake" : "Air around it", v("air") ? v("air") : air(p))}
 <div class="lab r ${cl(right[0])}" style="top:73%">${right[1]}${right[2] ? `<b>${right[2]}</b>` : ""}</div></div><p class="cap">Readings when the fault was reported</p>`;
}
