/* Stejlepladsen etape 2 (tidl. SP2 Dåsekontrol) – app
 * Data gemmes lokalt i IndexedDB ("sp2-daasekontrol"). Databasen må kun udvides:
 * nye versioner må tilføje stores/felter, men aldrig slette eller nulstille.
 */
"use strict";

/* ---------------- Hjælpere ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const nowIso = () => new Date().toISOString();
const fmtDate = (iso) => { if (!iso) return ""; const d = new Date(iso); return d.toLocaleDateString("da-DK") + " " + d.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" }); };
// Pladsen appen viser. Senere: én pr. byggeplads, valgt under "Mere".
const PLADS = { id: "sp2", name: "Stejlepladsen etape 2", short: "Stejlepladsen", sub: "Etape 2" };
const APP_NAME = "Byggeplads";
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
let toastT;
function toast(msg, ms = 2200) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms); }

function dialog(text, buttons) {
  return new Promise((res) => {
    const d = $("#dialog");
    $("#dText").textContent = text;
    const b = $("#dBtns"); b.innerHTML = "";
    buttons.forEach((x) => {
      const el = document.createElement("button");
      el.className = "btn " + (x.cls || "");
      el.textContent = x.label;
      el.onclick = () => { d.hidden = true; res(x.value); };
      b.appendChild(el);
    });
    d.hidden = false;
  });
}
const confirmBox = (text, yes = "Ja", cls = "danger") => dialog(text, [{ label: yes, value: true, cls }, { label: "Annullér", value: false }]);

/* ---------------- Database ---------------- */
const DB_NAME = "byggeplads"; // egen database – den gamle app (sp2-daasekontrol) røres ikke
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      // Kun oprettelse – aldrig sletning.
      if (!d.objectStoreNames.contains("regs")) d.createObjectStore("regs", { keyPath: "id" }).createIndex("unit", "unit");
      if (!d.objectStoreNames.contains("photos")) d.createObjectStore("photos", { keyPath: "id" });
      if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta", { keyPath: "key" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function st(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    const r = fn(s);
    if (r) r.onsuccess = () => (out = r.result);
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error("Afbrudt"));
  });
}
const dbGetAll = (s) => st(s, "readonly", (o) => o.getAll());
const dbGet = (s, k) => st(s, "readonly", (o) => o.get(k));
const dbPut = (s, v) => st(s, "readwrite", (o) => o.put(v));
const dbDel = (s, k) => st(s, "readwrite", (o) => o.delete(k));
async function metaGet(key, def) { const r = await dbGet("meta", key); return r ? r.value : def; }
async function metaSet(key, value) { await dbPut("meta", { key, value }); }

/* ---------------- Projektdata ---------------- */
const FLOOR_ORDER = ["Kælder", "Stue", "1. sal", "2. sal", "3. sal", "4. sal", "5. sal", "Tag"];
const FLOOR_SHORT = { "Kælder": "kl.", "Stue": "st.", "1. sal": "1.", "2. sal": "2.", "3. sal": "3.", "4. sal": "4.", "5. sal": "5.", "Tag": "tag" };
const TYPES = ["Lampeudtag", "Stikkontakt", "Afbryder", "Netværk", "Generelt", "Andet"];
const DEFAULT_ROOMS = ["Alle rum", "Køkken/alrum", "Stue", "Soveværelse", "Værelse", "Bad", "Gang", "Entré"];
const DRAW_DIR = window.SP2_DRAW_DIR || "tegninger"; // boligtegninger, oversigter og signatur (ny mappe pr. revision)
const UNITS = new Map();      // id -> unit
const OPG = new Map();        // opgang-id -> {id,b,floors[],units[]}
const BUILDINGS = window.SP2_BUILDINGS;

(function buildIndex() {
  for (const u of window.SP2_UNITS) {
    u.real = true; u.img = u.imgSrc || `${DRAW_DIR}/${u.id}.png`;
    UNITS.set(u.id, u);
    if (!OPG.has(u.o)) OPG.set(u.o, { id: u.o, b: u.b, units: [], maxFloor: 1 });
    const o = OPG.get(u.o);
    o.units.push(u);
    for (const f of u.f) o.maxFloor = Math.max(o.maxFloor, FLOOR_ORDER.indexOf(f));
  }
  for (const o of OPG.values()) {
    o.floors = ["Kælder", ...FLOOR_ORDER.slice(1, o.maxFloor + 1), "Tag"];
    for (const f of o.floors) {
      const id = `F|${o.id}|${f}`;
      const name = f === "Kælder" ? "Kælder / fællesareal" : f === "Tag" ? "Tag" : "Trappe / fællesareal";
      UNITS.set(id, { id, b: o.b, o: o.id, f: [f], n: name, k: "", r: [], real: false, img: null });
    }
  }
})();
const unitsOn = (opgId, floor) => {
  const o = OPG.get(opgId);
  // tv. – mf. – th. i den rækkefølge, ellers efter tegningens sidenummer
  const rank = (u) => { const n = unitName(u); return /\btv\./.test(n) ? 0 : /\bmf\./.test(n) ? 1 : /\bth\./.test(n) ? 2 : 3; };
  const list = o.units.filter((u) => u.f.includes(floor)).sort((a, b) => rank(a) - rank(b) || parseInt(a.id.split("-")[1]) - parseInt(b.id.split("-")[1]));
  list.push(UNITS.get(`F|${opgId}|${floor}`));
  return list;
};
const primaryFloor = (u) => u.f[0];
const ovImg = (b) => `${DRAW_DIR}/${b}-2.png`;
const SIG_IMG = `${DRAW_DIR}/signatur.png`;
const PLANS = window.SP2_PLANS || [];
const ALL_DRAWINGS = () => [...new Set([...[...UNITS.values()].filter((u) => u.img).map((u) => u.img), ...BUILDINGS.map(ovImg), SIG_IMG, ...PLANS.flatMap((p) => [p.img, p.full]), ...SITE.flatMap((d) => [d.src, d.full].filter(Boolean)), ...(ORIENT ? [ORIENT.thumb, ORIENT.img, ORIENT.full] : []), ...Object.values(window.SP2_OPGMAP || {}).map((o) => o.img)])];
// Etage-/kældertegninger for en opgang og etage
const plansFor = (opgId, floor) => { const o = OPG.get(opgId); return o ? PLANS.filter((p) => p.b.includes(o.b) && p.f.includes(floor) && (!p.o || p.o.includes(opgId))) : []; };
const SITE = window.SP2_SITE || [], ORIENT = window.SP2_ORIENT || null;
const planIcon = (p) => p.k === "brand" ? "🔥" : p.k === "faelles" ? "👥" : "📐";
// Knap der åbner en tegning med kontekst (opgang/etage/bolig) til "Tegninger"-menuen i viseren
function drawBtn(cls, label, d, ctx) {
  return `<button class="${cls}" data-draw="${esc(d.src)}" data-dtitle="${esc(d.title)}"${d.full ? ` data-full="${esc(d.full)}"` : ""}${ctx.unit ? ` data-unit="${esc(ctx.unit)}"` : ""}${ctx.opg ? ` data-opg="${esc(ctx.opg)}"` : ""}${ctx.floor ? ` data-floor="${esc(ctx.floor)}"` : ""}>${label}</button>`;
}
const planDraw = (p) => ({ src: p.img, full: p.full, title: `${p.t} (${p.nr})` });
// Bedste tegning for en bolig: boligtegning, ellers etageplan, ellers oversigtsplan
function unitDraw(u) {
  if (u.img) return { src: u.img, title: u.erhverv ? `${u.o} ${unitName(u)} – erhverv (N932 side K3-13)` : `${u.o} ${unitName(u)} – side ${u.id}` };
  const p = plansFor(u.o, u.f[0])[0];
  if (p) return planDraw(p);
  return { src: ovImg(u.b), title: `Oversigtsplan ${u.b}` };
}

/* ---------------- Tilstand i hukommelsen ---------------- */
let REGS = new Map(); // id -> reg
let NAMES = {}, CONFIRMED = {}, TAG = {};
async function loadAll() {
  const regs = await dbGetAll("regs");
  REGS = new Map(regs.map((r) => [r.id, normReg(r)]));
  NAMES = await metaGet("names", {});
  CONFIRMED = await metaGet("confirmed", {});
  TAG = await metaGet("tag", {});
}
const unitName = (u) => NAMES[u.id] || u.n;
const isProposed = (u) => u.real && !NAMES[u.id] && !CONFIRMED[u.id];
const regsOf = (unitId) => [...REGS.values()].filter((r) => r.unit === unitId).sort((a, b) => a.created.localeCompare(b.created));
// Ældre registreringer (v1.0–1.2) havde én type i "type" og ingen "anden afvigelse"
function normReg(r) {
  if (!Array.isArray(r.types)) r.types = r.type ? [r.type] : [];
  if (r.devOther === undefined) { r.devOther = false; r.devOtherNote = ""; }
  return r;
}
const isDev = (r) => r.devBox || r.devPipe || r.devOther;
// Dalux-markering: gemmer et "fingeraftryk" af indholdet, så vi kan se om registreringen er ændret bagefter
const regSig = (r) => JSON.stringify([r.types, r.typeOther, r.room, !!r.devBox, r.devBoxNote, !!r.devPipe, r.devPipeNote, !!r.devOther, r.devOtherNote, r.photos].concat(r.ks ? [true, r.ksNote || "", r.ksp || "", r.kss || ""] : []));
const daluxState = (r) => !r.dalux ? "new" : r.dalux.sig === regSig(r) ? "done" : "changed";
const daluxBadge = (r) => { const st = daluxState(r); return st === "done" ? `<span class="badge b-dlx">✓ I Dalux</span>` : st === "changed" ? `<span class="badge b-dlxc">⚠ Ændret efter Dalux</span>` : ""; };
async function setDalux(r, on) {
  r.dalux = on ? { at: nowIso(), by: MY_NAME || "", sig: regSig(r) } : null;
  r.updated = nowIso(); r.dirty = true;
  if (draft && draft.id === r.id) draft.dalux = r.dalux;
  const copy = { ...r, photos: [...(r.photos || [])], types: [...(r.types || [])] };
  REGS.set(copy.id, copy); await dbPut("regs", copy);
}
const CHECKS = { devBox: "Afvigelse dåse", devPipe: "Afvigelse rør/udsparing", devOther: "Anden afvigelse" };
/* ---------------- Dalux KS: kontrolplanen (SIF gruppen, Næstved) med mål til etape 2 ---------------- */
const KS_POINTS = [
  { c: "P2", n: "Opsætning – føringsveje", g: "Føringsveje", per: "bld", goal: 2, kld: 2, dalux: "Kontrol af korrekt opsætning og solid fastgørelse samt afstand mellem bæringer. 2 pr. bygning og 10 fordelt på kældrene i F1, F2, F3, J1 og J2." },
  { c: "P3", n: "Gennemføringer, brand/vand", g: "Føringsveje", per: "opg", goal: 2, sub: ["brand", "vand"], dalux: "Kontrol af brand- og vandtætte gennemføringer. 100 % visuel kontrol efter montering – foto: 2 brand og 2 vand pr. opgang." },
  { c: "P5", n: "Kabelføringer – i bolig", g: "Hoved-/gruppeledninger", per: "bld", goal: 2, kld: 2, dalux: "Synlige kabelføringer, fastgørelse, gennemføring og tilslutning. 2 pr. bygning og 10 fordelt på kældrene i F1, F2, F3, J1 og J2. Billeder af installationerne i boligerne efter kabeltræk lægges også her." },
  { c: "P10", n: "Udligningsforbindelser", g: "Udligningsforbindelser", per: "bld", goal: 1, dalux: "Kontrolmåling af hovedudligning og supplerende udligning efter montering – mål i appen: 1 pr. bygning." },
  { c: "S15", n: "Røgopluk", g: "Slutkontrol", per: "opg", goal: 1, dalux: "Funktionskontrol med installatørerklæring, test og afprøvning. Foto og dokument – mål i appen: 1 pr. opgang." },
];
const KS = Object.fromEntries(KS_POINTS.map((p) => [p.c, p]));
const ksName = (c, sub) => KS[c] ? `${c} ${sub ? `Gennemføring, ${sub}` : KS[c].n}` : "Dalux KS";
const ksKey = (r) => r.ksp + (r.kss ? ":" + r.kss : "");
const isKld = (u) => !u.real && u.f[0] === "Kælder";
const ksKldBuildings = () => BUILDINGS.filter((b) => [...OPG.values()].some((o) => o.b === b && plansFor(o.id, "Kælder").length));
const ksRegs = (c, b, sub) => [...REGS.values()].filter((r) => r.ks && r.ksp === c && (!sub || r.kss === sub) && (!b || (UNITS.get(r.unit) || {}).b === b));
// Fremdrift for én bygning: én linje pr. punkt (+ kælder-linje for P2/P5)
function ksProgress(b) {
  const ops = [...OPG.values()].filter((o) => o.b === b), units = ops.flatMap((o) => o.units).filter((u) => u.real);
  const rows = [];
  for (const p of KS_POINTS) {
    const rs = ksRegs(p.c, b);
    if (p.per === "unit") rows.push({ p, regs: rs, label: `${p.c} ${p.n}`, have: new Set(rs.map((r) => r.unit).filter((id) => UNITS.get(id)?.real)).size, goal: units.length, unitTxt: "boliger" });
    else if (p.per === "opg") for (const sub of p.sub || [null]) {
      // Antal pr. opgang tæller højst op til målet, så én opgang ikke kan "dække" en anden
      const have = ops.reduce((a, o) => a + Math.min(p.goal, ksRegs(p.c, b, sub).filter((r) => r.opg === o.id).length), 0);
      rows.push({ p, regs: ksRegs(p.c, b, sub), label: sub ? `${p.c} Gennemføringer · ${sub}` : `${p.c} ${p.n}`, have, goal: p.goal * ops.length, unitTxt: ops.length > 1 ? `(${p.goal} pr. opgang)` : "" });
    }
    else {
      rows.push({ p, regs: rs.filter((r) => !isKld(UNITS.get(r.unit))), label: `${p.c} ${p.n}`, have: Math.min(rs.filter((r) => !isKld(UNITS.get(r.unit))).length, 99), goal: p.goal });
      if (p.kld && ksKldBuildings().includes(b)) rows.push({ p, regs: rs.filter((r) => isKld(UNITS.get(r.unit))), label: `${p.c} ${p.n} · kælder`, have: rs.filter((r) => isKld(UNITS.get(r.unit))).length, goal: p.kld, kld: true });
    }
  }
  return rows;
}
const ksBarHtml = (row) => { const pct = row.goal ? Math.min(100, Math.round(100 * row.have / row.goal)) : 100, ok = row.have >= row.goal;
  const regs = [...(row.regs || [])].sort((a, b) => b.created.localeCompare(a.created));
  const head = `<div class="kslbl"><span>${esc(row.label)}${regs.length ? ` <span class="kscnt">${regs.length} ›</span>` : ""}</span><b>${ok ? "✓ " : ""}${row.have} af ${row.goal}${row.unitTxt ? " " + row.unitTxt : ""}</b></div><div class="ksbar"><i style="width:${pct}%"></i></div>`;
  if (!regs.length) return `<div class="ksrow${ok ? " ok" : ""}">${head}</div>`;
  // Tryk på linjen: viser registreringerne, så en forkert hurtigt kan findes og rettes
  return `<details class="ksrow${ok ? " ok" : ""}"><summary>${head}</summary><div class="ksregs">${regs.map((r) => { const u = UNITS.get(r.unit) || {};
    return `<button class="ksreg" data-go="/d/${encodeURIComponent(r.id)}"><span><b>${esc(u.o || "")} · ${esc(u.real ? unitName(u) : u.n || "")}</b><br><span class="small muted">${esc(r.room || "Intet rum")} · ${r.photos.length} billede${r.photos.length === 1 ? "" : "r"} · ${esc(fmtWhen(r.created))}${r.by ? " · " + esc(r.by) : ""}</span></span><span class="chev">›</span></button>`; }).join("")}</div></details>`; };
function ksCardHtml(b) {
  const rows = ksProgress(b), done = rows.filter((r) => r.have >= r.goal).length;
  return `<details class="card kscard"${done < rows.length ? "" : ""}><summary><b>Dalux KS · bygning ${esc(b)}</b><span class="small muted"> ${done} af ${rows.length} punkter nået</span></summary>${rows.map(ksBarHtml).join("")}
    <div class="small muted" style="margin-top:6px">Tag KS-billeder inde i boligen, trappen eller kælderen: tryk på punktet under "Dalux KS" dér.</div></details>`;
}
let ksPreset = null; // sættes når man trykker på et KS-punkt i en bolig, så den nye registrering starter som KS
function stats(regs) { return { n: regs.length, dev: regs.filter((r) => isDev(r) && !r.fixed).length, fixed: regs.filter((r) => isDev(r) && r.fixed).length }; }
function statsUnits(units) {
  let n = 0, dev = 0, done = 0;
  for (const u of units) { const s = stats(regsOf(u.id)); n += s.n; dev += s.dev; if (s.n) done++; }
  return { n, dev, done };
}
const opgLabel = (id) => id.includes("-") ? `Opgang ${id}` : `Bygning ${id}`;
const typeParts = (r) => normReg(r).types.map((t) => t === "Andet" ? (r.typeOther ? `Andet: ${r.typeOther}` : "Andet") : t);
const typeLabel = (r) => typeParts(r).join(" + ") || "Ingen type";

/* ---------------- Navigation ---------------- */
function go(hash) { location.hash = hash; }
function parseRoute() {
  const h = decodeURIComponent(location.hash.slice(1) || "/");
  const p = h.split("/").filter(Boolean);
  return p;
}
window.addEventListener("hashchange", render);
const lastFloor = {}; // senest viste etage pr. opgang (bruges for boliger over flere etager)
function parentRoute() {
  const p = parseRoute();
  if (p[0] === "d") {
    const unit = p[1] === "new" ? p.slice(2).join("/") : REGS.get(p[1])?.unit || draft?.unit;
    return unit ? "/u/" + encodeURIComponent(unit) : "/";
  }
  if (p[0] === "u") {
    const u = UNITS.get(p.slice(1).join("/")); if (!u) return "/";
    const f = u.f.includes(lastFloor[u.o]) ? lastFloor[u.o] : u.f[0];
    return `/o/${encodeURIComponent(u.o)}/e/${encodeURIComponent(f)}`;
  }
  if (p[0] === "o" && p[2] === "e") return "/o/" + encodeURIComponent(p[1]);
  if (p[0] === "ov" && p[1]) return "/o/" + encodeURIComponent(p[1]);
  if (p[0] === "rapport" || p[0] === "ov") return "/menu";
  if (p[0] === "opgaver" && p[1] === "t") return taskBack;
  if (p[0] === "opgaver" && p[1]) return "/opgaver";
  if (p[0] === "terraen") return "/";
  if (p[0] === "el") { if (p[1] === "u") { const u = UNITS.get(p[2]); return u ? "/el/o/" + encodeURIComponent(u.o) : "/el"; } return p[1] ? "/el" : "/"; }
  if (p[0] === "dalux" || p[0] === "ks") return "/menu";
  if (p[0] === "ekstra" && p[1]) return "/ekstra";
  return "/";
}
// Tilbage går ét niveau op (dåse → bolig → etage → opgang → oversigt) i stedet for gennem historikken
$("#btnBack").onclick = () => location.replace("#" + parentRoute());

$("#btnMore").onclick = () => go("/menu");
// Bundmenu: et tryk på den aktive fane går til toppen af fanen
document.querySelectorAll("#tabs [data-tab]").forEach((b) => b.onclick = () => { const t = b.dataset.tab; if (("#" + t) === location.hash || (t === "/" && !location.hash.slice(2))) { window.scrollTo({ top: 0, behavior: "smooth" }); return; } location.replace("#" + t); });
const tabOf = (p) => p[0] === "timer" ? "/timer" : p[0] === "opgaver" ? "/opgaver" : p[0] === "ekstra" ? "/ekstra" : p[0] === "materialer" ? "/materialer" : ["menu", "rapport", "dalux", "ks", "ov"].includes(p[0]) ? "/menu" : "/";
function markTab(p) { const t = tabOf(p); document.querySelectorAll("#tabs [data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === t)); $("#btnMore").classList.toggle("on", t === "/menu"); }
async function tabDots() {
  const st = await metaGet("materials", {}), me = personId(MY_NAME || "");
  const myOpen = Object.values(st).filter((x) => isTask(x) && !x.deleted && !x.done && x.list === me).length;
  $("#tabTaskDot").hidden = !myOpen; $("#tabMatDot").hidden = !openMats(st).length;
}

function setTop(title, sub = "", back = true, crumb = "") {
  $("#title").textContent = title;
  $("#subtitle").textContent = sub;
  $("#crumb").textContent = crumb;
  $("#btnBack").hidden = !back;
  document.title = back ? `${title} – ${PLADS.short}` : APP_NAME;
}

let renderSeq = 0;
async function render() {
  const p = parseRoute();
  const seq = ++renderSeq;
  const m = $("#main");
  // Gem evt. ufærdige ændringer før skærmen skiftes
  if (draft) { clearTimeout(saveT); try { await saveDraft(); } catch (e) { console.error(e); } if (p[0] !== "d") draft = null; }
  try { await elRefresh(); } catch (e) { console.warn(e); }
  if (seq !== renderSeq) return;
  $("#viewer").hidden = true; $("#photoView").hidden = true;
  window.scrollTo(0, 0);
  markTab(p);
  try {
    if (p[0] === "soeg") return viewSearch(m);
    if (p[0] === "o" && p[1] && OPG.has(p[1])) return p[2] === "e" && p[3] ? viewFloor(m, p[1], p[3]) : viewOpgang(m, p[1]);
    if (p[0] === "u" && UNITS.has(p.slice(1).join("/"))) return viewUnit(m, p.slice(1).join("/"));
    if (p[0] === "d" && p[1]) return viewReg(m, p[1], p[2]);
    if (p[0] === "ov") return viewOverview(m, p[1]);
    if (p[0] === "menu") return viewMenu(m);
    if (p[0] === "rapport") return viewReport(m);
    if (p[0] === "materialer") return viewMaterials(m);
    if (p[0] === "terraen") return viewSite(m);
    if (p[0] === "el") return viewEl(m, p);
    if (p[0] === "dalux") return viewDalux(m);
    if (p[0] === "ks") return viewKs(m);
    if (p[0] === "timer") return viewHours(m, p[1] ? decodeURIComponent(p[1]) : null);
    if (p[0] === "ekstra") return p[1] === "oversigt" ? viewExtraOverview(m) : p[1] ? viewExtra(m, p[1]) : viewExtras(m);
    if (p[0] === "opgaver") return p[1] === "t" && p[2] ? viewTask(m, p[2]) : p[1] === "indsaet" ? viewTaskPaste(m) : p[1] ? viewTaskList(m, p[1]) : viewTasks(m);
    return viewHome(m);
  } catch (e) { console.error(e); m.innerHTML = `<div class="card">Der skete en fejl: ${esc(e.message)}</div>`; }
}

/* ---------------- Forside ---------------- */
async function viewHome(m) {
  const my = renderSeq;
  setTop(PLADS.name, "", false, "Byggeplads");
  const nudge = await backupNudge();
  const elOpen = await elUnlocked();
  if (my !== renderSeq) return;
  let h = homeSyncHtml() + hoursReminderHtml(await metaGet("materials", {})) + (nudge ? `<div class="status small">${nudge}</div>` : "");
  h += orientHtml();
  h += `<h2>Bygninger <span class="muted small">· i byggerækkefølge</span></h2><div class="bgrid">`;
  const order = [...BUILDINGS].sort((a, b) => (BUILD_ORDER[a] || 99) - (BUILD_ORDER[b] || 99));
  for (const b of order) {
    const ops = [...OPG.values()].filter((o) => o.b === b);
    const us = ops.flatMap((o) => o.units), s = statsUnits(us);
    h += `<button class="btile" data-bld="${esc(b)}"><span class="btop"><b>${esc(b)}</b>${BUILD_ORDER[b] ? `<i>#${BUILD_ORDER[b]}</i>` : ""}</span>
      <span class="bsub">${us.length} boliger${ops.length > 1 ? ` · ${ops.length} opg.` : ""}</span>
      ${s.dev ? `<span class="bdev">${s.dev} afv.</span>` : ""}</button>`;
  }
  h += `</div>`;
  h += `<h2>Hele pladsen</h2><div class="list">`;
  if (SITE.length) h += `<button class="row" data-go="/terraen"><div class="main"><div class="name">Terræn, diagrammer og fællesrum</div>
    <div class="sub">Orienteringsplan, kabelskabe, hovedledningsdiagram, hovedudligning, fællesarealer</div></div><span class="chev">›</span></button>`;
  h += `</div>` + elHomeHtml(elOpen);
  m.innerHTML = h;
  bindLoginCard(); bindHoursReminder(m);
  bindOrient();
  m.querySelectorAll("[data-bld]").forEach((x) => x.onclick = () => openBuilding(x.dataset.bld));
}
// Bygning: én opgang → direkte; flere → zoomet stueplan med bogstaver (eller en liste)
async function openBuilding(b) {
  const ops = [...OPG.values()].filter((o) => o.b === b);
  if (ops.length === 1) return go("/o/" + encodeURIComponent(ops[0].id));
  const om = (window.SP2_OPGMAP || {})[b];
  if (om) return pickOpgang(b, om, ops);
  const v = await dialog(`Bygning ${b} – vælg opgang`, [...ops.map((o) => ({ label: o.id, value: o.id, cls: "primary" })), { label: "Annullér", value: null }]);
  if (v) go("/o/" + encodeURIComponent(v));
}
async function addRecent(k, id) {
  const r = (await metaGet("recent", [])).filter((x) => !(x.k === k && x.id === id));
  r.unshift({ k, id, at: nowIso() }); await metaSet("recent", r.slice(0, 8));
}
/* ---------------- Søg bolig ---------------- */
// "k1a 2 tv", "K1-A-12", "i1-3 st th" – alt små bogstaver, uden tegn og mellemrum
const squash = (t) => String(t || "").toLowerCase().replace(/sal\b/g, "").replace(/[^a-z0-9æøå]/g, "");
function searchUnits(q) {
  const words = String(q).toLowerCase().split(/\s+/).map(squash).filter(Boolean); if (!words.length) return [];
  // Et enkelt tal eller "st"/"kl" er en etage; resten skal findes i opgang, side og navn
  const floorOf = (w) => /^\d$/.test(w) ? `${w}. sal` : /^(st|stue|stuen)$/.test(w) ? "Stue" : /^(kl|kaelder|kælder)$/.test(w) ? "Kælder" : null;
  const floors = words.map(floorOf).filter(Boolean), rest = words.filter((w) => !floorOf(w));
  const out = [];
  for (const u of UNITS.values()) {
    if (!u.real) continue;
    if (floors.length && !floors.every((f) => u.f.includes(f))) continue;
    const hay = squash(`${u.o} ${u.id} ${unitName(u)} ${u.k || ""}`);
    if (rest.every((w) => hay.includes(w))) out.push(u);
  }
  return out.sort((a, b) => a.o.localeCompare(b.o, "da") || FLOOR_ORDER.indexOf(a.f[0]) - FLOOR_ORDER.indexOf(b.f[0]) || unitName(a).localeCompare(unitName(b), "da")).slice(0, 60);
}
function viewSearch(m) {
  setTop("Søg bolig", "", true, PLADS.short);
  m.innerHTML = `<div class="searchfield"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>
    <input type="search" id="sQ" placeholder="Fx K1-A 2 tv" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search" aria-label="Søg bolig"></div>
    <div id="sOpg" class="chips"></div><div class="list" id="sRes"></div>`;
  const q = $("#sQ");
  const run = () => {
    const v = q.value.trim(), us = searchUnits(v), sv = squash(v);
    const ops = sv ? [...OPG.values()].filter((o) => squash(o.id).startsWith(sv.slice(0, squash(o.id).length)) && sv.length <= squash(o.id).length) : [];
    $("#sOpg").innerHTML = ops.slice(0, 12).map((o) => `<button class="chip" data-go="/o/${encodeURIComponent(o.id)}">${esc(opgLabel(o.id))}</button>`).join("");
    $("#sRes").innerHTML = !v ? `<p class="small muted">Skriv opgang, etage og side – fx <b>K1-A 2 tv</b>, <b>I1-3 st</b> eller <b>F5</b>.</p>`
      : us.length ? us.map((u) => { const s = stats(regsOf(u.id));
        return `<button class="row" data-go="/u/${encodeURIComponent(u.id)}"><div class="main"><div class="name">${esc(u.o)} · ${esc(unitName(u))}</div>
          <div class="sub">${esc(u.f.join(", "))} · side ${esc(u.id)}${u.k ? ` · ${esc(u.k)}` : ""}</div></div>${s.dev ? `<span class="badge b-afv">${s.dev} afv.</span>` : ""}<span class="chev">›</span></button>`; }).join("")
      : `<p class="muted">Ingen boliger passer på „${esc(v)}“.</p>`;
  };
  q.oninput = run; run(); setTimeout(() => q.focus(), 50);
}
/* ---------------- Deling: login-kort og status på forsiden ---------------- */
let loginSkipped = false;
function homeSyncHtml() {
  if (!syncConfigured()) return "";
  if (SESSION) return `<div class="small" id="syncLine" style="margin:0 4px 10px">${esc(syncStatusText())}</div>`;
  if (loginSkipped) return `<div class="small" style="margin:0 4px 10px"><button class="chip" id="showLogin">⚪ Ikke forbundet – tryk for at skrive fælles kode</button></div>`;
  return `<div class="card" id="loginCard"><b>Del registreringer med holdet</b>
    <div class="small muted">Skriv den fælles kode én gang. Så ser I hinandens registreringer, navne, tagnoter, materialeliste og opgaver.</div>
    <label class="lbl" for="lgName">Dit navn</label><input type="text" id="lgName" value="${esc(MY_NAME)}" placeholder="Fx Tommy" autocomplete="name">
    <label class="lbl" for="lgCode">Fælles kode</label><input type="text" id="lgCode" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">
    <div class="btnrow"><button class="btn primary" id="lgGo">Forbind</button></div>
    <div class="btnrow"><button class="btn small" id="lgSkip">Ikke nu</button></div>
    <div class="small" id="lgMsg"></div></div>`;
}
function bindLoginCard() {
  const sl = $("#showLogin"); if (sl) sl.onclick = () => { loginSkipped = false; render(); };
  const go_ = $("#lgGo"); if (!go_) return;
  $("#lgSkip").onclick = () => { loginSkipped = true; render(); };
  go_.onclick = async () => {
    const code = $("#lgCode").value.trim(), name = $("#lgName").value.trim();
    if (!code) return toast("Skriv den fælles kode");
    if (!navigator.onLine) return toast("Der skal være dækning første gang");
    go_.disabled = true; $("#lgMsg").textContent = "Forbinder …";
    try { await syncLogin(code, name); toast("Forbundet – deler med holdet"); render(); }
    catch (e) { go_.disabled = false; $("#lgMsg").textContent = e.status === 400 ? "Forkert kode – prøv igen." : "Kunne ikke forbinde: " + e.message; }
  };
}

/* ---------------- Orienteringsplan på forsiden ---------------- */
// Byggerækkefølge (F5 og F6 kører samtidig)
const BUILD_ORDER = { K1: 1, K3: 2, I1: 3, F5: 4, F6: 4, J2: 5, J1: 6, F1: 7, F3: 8, F2: 9 };
function orientHtml() {
  if (!ORIENT) return "";
  const spots = Object.entries(ORIENT.hs).filter(([b]) => BUILDINGS.includes(b))
    .sort((a, b) => (a[0] === "J2") - (b[0] === "J2")) // J2 øverst, hvor den overlapper J1
    .map(([b, r]) => `<button class="ospot" data-ob="${esc(b)}" style="left:${r[0] * 100}%;top:${r[1] * 100}%;width:${(r[2] - r[0]) * 100}%;height:${(r[3] - r[1]) * 100}%" aria-label="Bygning ${esc(b)}"><span>${esc(b)}</span>${BUILD_ORDER[b] ? `<i class="oord" title="Byggerækkefølge">${BUILD_ORDER[b]}</i>` : ""}</button>`).join("");
  return `<div class="card orient"><div class="mattitle"><b>Byggepladsen</b><span class="small muted">tryk på en bygning</span></div>
    <div class="owrap" id="oWrap"><img src="${esc(ORIENT.thumb)}" alt="Orienteringsplan" loading="lazy">${spots}</div>
    <div class="small muted" style="margin-top:6px"><i class="oord inl">1</i> = byggerækkefølge (F5 og F6 samtidig)</div></div>`;
}
function bindOrient() {
  const w = $("#oWrap"); if (!w) return;
  w.onclick = async (e) => {
    const sp = e.target.closest("[data-ob]");
    if (!sp) return openDrawing({ src: ORIENT.img, full: ORIENT.full, title: ORIENT.title }, {});
    const b = sp.dataset.ob, ops = [...OPG.values()].filter((o) => o.b === b);
    sp.classList.add("hit"); setTimeout(() => sp.classList.remove("hit"), 400);
    if (ops.length === 1) return go("/o/" + encodeURIComponent(ops[0].id));
    const om = (window.SP2_OPGMAP || {})[b];
    if (om) return pickOpgang(b, om, ops);
    const v = await dialog(`Bygning ${b} – vælg opgang`, [...ops.map((o) => ({ label: o.id, value: o.id, cls: "primary" })), { label: "Annullér", value: null }]);
    if (v) go("/o/" + encodeURIComponent(v));
  };
}
// Zoomet stueplan af bygningen med store knapper på hver opgang
function pickOpgang(b, om, ops) {
  const ov = document.createElement("div"); ov.className = "opgpick";
  const chips = Object.entries(om.chips).filter(([id]) => OPG.has(id))
    .map(([id, [x, y]]) => `<button class="ochip" data-opg="${esc(id)}" style="left:${Math.min(95, Math.max(5, x * 100))}%;top:${Math.min(94, Math.max(6, y * 100))}%">${esc(id.split("-")[1])}</button>`).join("");
  ov.innerHTML = `<div class="opgbox"><div class="opghead"><b>Bygning ${esc(b)} – tryk på din opgang</b><button class="btn small" data-x>✕</button></div>
    <div class="opgimg${Object.keys(om.chips).length > 4 ? " dense" : ""}"><img src="${esc(om.img)}" alt="Stueplan ${esc(b)}">${chips}</div>
    <div class="small muted" style="margin:6px 2px">Bogstaverne står ved opgangene.</div>
    <div class="grid">${ops.map((o) => `<button class="tile" data-opg="${esc(o.id)}"><b>${esc(o.id)}</b></button>`).join("")}</div></div>`;
  const close = () => ov.remove();
  ov.onclick = (e) => {
    const t = e.target.closest("[data-opg]");
    if (t) { close(); go("/o/" + encodeURIComponent(t.dataset.opg)); return; }
    if (e.target === ov || e.target.closest("[data-x]")) close();
  };
  window.addEventListener("hashchange", close, { once: true });
  document.body.appendChild(ov);
}
/* ---------------- Terræn, diagrammer og fællesrum ---------------- */
function viewSite(m) {
  setTop("Terræn og diagrammer", "Hele byggepladsen");
  const groups = new Map(); for (const d of SITE) { if (!groups.has(d.g)) groups.set(d.g, []); groups.get(d.g).push(d); }
  const ico = { "Terræn": "🗺️", "Diagrammer": "⚡", "Hovedudligning": "⏚", "Fællesarealer": "👥" };
  let h = "";
  for (const [g, ds] of groups) h += `<h2>${ico[g] || ""} ${esc(g)}</h2><div class="list">${ds.map((d) => drawBtn("btn", esc(d.label), d, {})).join("")}</div>`;
  m.innerHTML = h;
}


/* ---------------- Dalux-pakke: zip med en mappe pr. opgang og bolig ---------------- */
const fileSafe = (t) => String(t).replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();
const nameSafe = (t) => String(t).replace(/\./g, "").replace(/[\\/:*?"<>|]+/g, "-").trim().replace(/\s+/g, "-");
// Med i pakken: registreringer med afvigelse eller billeder
const daluxRelevant = (r) => r.devBox || r.devPipe || r.devOther || r.ks || (r.photos || []).length;
async function viewKs(m) {
  setTop("Dalux KS", "Kontrolplan · hvad mangler");
  const order = [...BUILDINGS].sort((a, b) => (BUILD_ORDER[a] || 99) - (BUILD_ORDER[b] || 99));
  let h = `<div class="card small">Målene er fra SIF-gruppens kontrolplan i Dalux, tilpasset etape 2. Grøn bar = nok billeder til det punkt. Tag KS-billederne inde i boligen, trappen eller kælderen under "Dalux KS".</div>`;
  h += `<h2>Punkterne</h2><div class="list">${KS_POINTS.map((p) => `<div class="card ksdef"><b>${p.c} ${esc(p.n)}</b> <span class="small muted">· ${esc(p.g)}</span><div class="small">${esc(p.dalux)}</div></div>`).join("")}</div>`;
  for (const b of order) {
    const rows = ksProgress(b), done = rows.filter((r) => r.have >= r.goal).length;
    h += `<h2>Bygning ${esc(b)} <span class="small muted">· ${done} af ${rows.length} nået</span></h2><div class="card">${rows.map(ksBarHtml).join("")}
      <div class="btnrow"><button class="btn small" data-bld="${esc(b)}">Åbn bygning ${esc(b)}</button></div></div>`;
  }
  m.innerHTML = h;
  m.querySelectorAll("[data-bld]").forEach((x) => x.onclick = () => openBuilding(x.dataset.bld));
}
async function viewDalux(m) {
  const my = renderSeq;
  setTop("Dalux-pakke", "Vælg opgange");
  const saved = await metaGet("daluxOpgs", null), inclDone = await metaGet("daluxInclDone", false);
  if (my !== renderSeq) return;
  const cnt = {}, chg = {}, done = {};
  for (const r of REGS.values()) if (daluxRelevant(r)) {
    const st = daluxState(r);
    if (st === "done") done[r.opg] = (done[r.opg] || 0) + 1; else cnt[r.opg] = (cnt[r.opg] || 0) + 1;
    if (st === "changed") chg[r.opg] = (chg[r.opg] || 0) + 1;
    if (inclDone && st === "done") cnt[r.opg] = (cnt[r.opg] || 0) + 1;
  }
  let h = `<div class="card small">Pakken er en zip-fil med en mappe pr. opgang og en undermappe pr. bolig. Hver bolig har sine billeder (navngivet efter boligen) og en Dalux-tekstfil med overskrift og tekst klar til at kopiere – én blok pr. slags afvigelse (indstøbningsdåse, rør/udsparing, andet). Kun registreringer med afvigelse eller billeder kommer med.</div>
    <div class="btnrow"><button class="btn small" id="dAll">Vælg alle med registreringer</button><button class="btn small" id="dNone">Fravælg alle</button></div>`;
  for (const b of BUILDINGS) {
    const ops = [...OPG.values()].filter((o) => o.b === b);
    h += `<h2>Bygning ${esc(b)}</h2><div class="grid">`;
    for (const o of ops) {
      const n = cnt[o.id] || 0, on = saved ? saved.includes(o.id) : false;
      const nn = n - (inclDone ? done[o.id] || 0 : 0);
      h += `<button class="tile dsel ${on ? "on" : ""}" data-dopg="${esc(o.id)}"${n ? "" : " disabled"}><b>${on ? "☑" : "☐"} ${esc(o.id)}</b>
        <span class="sub">${nn ? `${nn} ny${nn > 1 ? "e" : ""}${chg[o.id] ? ` (${chg[o.id]} ændret)` : ""}` : n ? "Ingen nye" : "Intet nyt at sende"}</span>${done[o.id] ? `<span class="sub">✓ ${done[o.id]} i Dalux</span>` : ""}</button>`;
    }
    h += `</div>`;
  }
  h += `<div class="list" style="margin-top:14px"><button class="check ${inclDone ? "on" : ""}" id="dIncl"><span class="box">${inclDone ? "✓" : ""}</span><span>Medtag også dem, der allerede er oprettet i Dalux</span></button></div>
    <div class="btnrow" style="margin-top:12px"><button class="btn primary" id="dGo">📦 Hent Dalux-pakke</button></div><div class="small" id="dMsg"></div>`;
  m.innerHTML = h;
  const sel = () => [...m.querySelectorAll(".dsel.on")].map((b) => b.dataset.dopg);
  const paint = (b, on) => { b.classList.toggle("on", on); b.querySelector("b").textContent = `${on ? "☑" : "☐"} ${b.dataset.dopg}`; };
  m.querySelectorAll(".dsel").forEach((b) => b.onclick = () => { paint(b, !b.classList.contains("on")); metaSet("daluxOpgs", sel()); });
  $("#dAll").onclick = () => { m.querySelectorAll(".dsel:not([disabled])").forEach((b) => paint(b, true)); metaSet("daluxOpgs", sel()); };
  $("#dNone").onclick = () => { m.querySelectorAll(".dsel").forEach((b) => paint(b, false)); metaSet("daluxOpgs", sel()); };
  $("#dIncl").onclick = async () => { await metaSet("daluxInclDone", !inclDone); viewDalux(m); };
  $("#dGo").onclick = async () => {
    const opgs = sel(); if (!opgs.length) return toast("Sæt flueben ved mindst én opgang");
    const btn = $("#dGo"); btn.disabled = true; $("#dMsg").innerHTML = `<span class="spinner"></span> Pakker …`;
    try { await buildDalux(opgs, inclDone, (t) => { const e = $("#dMsg"); if (e) e.innerHTML = `<span class="spinner"></span> ${esc(t)}`; }); }
    catch (e) { console.error(e); toast("Pakken kunne ikke laves: " + e.message, 4000); }
    btn.disabled = false; const e = $("#dMsg"); if (e) e.textContent = "";
  };
}
async function buildDalux(opgs, inclDone, progress) {
  const take = (r) => daluxRelevant(r) && (inclDone || daluxState(r) !== "done");
  const packed = [];
  const enc = new TextEncoder(), files = [], root = `Dalux SP2 ${today()}`;
  const q = (v) => { v = String(v ?? ""); return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const rows = [["Opgang", "Etage", "Bolig", "Tegning side", "Registrering nr.", "Type", "Rum", "Afvigelse dåse", "Afvigelse rør/udsparing", "Anden afvigelse", "Billeder", "Mappe", "Registreret af", "Dato"]];
  let nRegs = 0, nPh = 0, missing = 0;
  for (const opg of opgs) {
    const units = [...new Set(allRegsSorted(opg).map((r) => r.unit))];
    for (const unitId of units) {
      const u = UNITS.get(unitId); if (!u) continue;
      const regs = regsOf(unitId), rel = regs.filter(take); if (!rel.length) continue;
      packed.push(...rel);
      const un = unitName(u), folder = `${root}/${fileSafe(opg)}/${fileSafe(`${u.f[0]} – ${un}${u.real ? ` (side ${u.id})` : ""}`)}`;
      const base = `${nameSafe(opg)}_${nameSafe(un)}`;
      // Dalux-blokke: én pr. slags afvigelse (dåse / rør / andet) med overskrift og tekst klar til at kopiere
      const KINDS = [["devBox", "devBoxNote", "Indstøbningsdåse"], ["devPipe", "devPipeNote", "Rør/udsparing"], ["devOther", "devOtherNote", "Andet"], ["ks", "ksNote", "Kvalitetssikring (KS)"]];
      const sentence = (t) => { t = String(t || "").trim().replace(/\s+/g, " "); if (!t) return ""; t = t[0].toUpperCase() + t.slice(1); return /[.!?]$/.test(t) ? t : t + "."; };
      const blocks = KINDS.map(([k, nk, label]) => ({ k, nk, label, lines: [], pics: [] }));
      const docPics = [];
      let pn = 0;
      for (const r of rel) {
        const i = regs.indexOf(r) + 1; nRegs++;
        progress(`${opg} · ${un} – registrering ${i}`);
        const names = [];
        for (const pid of r.photos || []) {
          const p = await getPhoto(pid);
          if (!p) { missing++; continue; }
          pn++; nPh++; const fn = `${base}_${pn}.jpg`; names.push(fn);
          files.push({ name: `${folder}/${fn}`, data: new Uint8Array(await p.blob.arrayBuffer()) });
        }
        let anyDev = false;
        for (const bl of blocks) if (r[bl.k]) {
          anyDev = true;
          bl.lines.push(`${bl.k === "ks" && r.ksp ? `[${ksName(r.ksp, r.kss)}] ` : ""}${sentence(r.room || "Bolig").replace(/\.$/, "")}: ${sentence(r[bl.nk]) || sentence(`${typeLabel(r)} – ${bl.k === "ks" ? "kvalitetssikring" : "afvigelse"}`)}`);
          bl.pics.push(...names);
        }
        if (!anyDev) docPics.push(...names.map((n) => `${n} (${r.room || "bolig"} – ${typeLabel(r)})`));
        rows.push([opg, u.f.join("–"), un, u.real ? u.id : "", i, typeLabel(r), r.room, r.devBox ? r.devBoxNote || "ja" : "", r.devPipe ? r.devPipeNote || "ja" : "", r.devOther ? r.devOtherNote || "ja" : "", names.join(", "), folder.slice(root.length + 1), r.by || "", fmtDate(r.created)]);
      }
      let txt = `DALUX – ${opg} · ${un}${u.real ? ` (tegning side ${u.id}, ${u.f.join("–")})` : ` (${u.f.join("–")})`}\r\n`;
      if (rel.some((r) => daluxState(r) === "changed")) txt += `\r\nOBS: Mindst én registrering er ændret, efter den blev oprettet i Dalux – ret den eksisterende mangel i stedet for at oprette en ny.\r\n`;
      if (rel.some((r) => daluxState(r) === "done")) txt += `\r\n(Indeholder også registreringer, der allerede er oprettet i Dalux.)\r\n`;
      let nb = 0;
      for (const bl of blocks) if (bl.lines.length) {
        nb++;
        txt += `\r\n────────── ${nb} ──────────\r\nOverskrift:\r\n${opg}, ${un} – ${bl.label}\r\n\r\nTekst:\r\n${bl.lines.join("\r\n")}\r\n`;
        if (bl.pics.length) txt += `\r\nBilleder: ${[...new Set(bl.pics)].join(", ")}\r\n`;
      }
      if (docPics.length) txt += `\r\n────────── Øvrige billeder (ingen afvigelse) ──────────\r\n${docPics.join("\r\n")}\r\n`;
      files.push({ name: `${folder}/${base}_Dalux.txt`, data: enc.encode("﻿" + txt) });
    }
  }
  if (!nRegs) return toast(inclDone ? "Der er ingen registreringer med afvigelse eller billeder i de valgte opgange" : "Der er ikke noget nyt til Dalux i de valgte opgange");
  files.unshift({ name: `${root}/oversigt.csv`, data: enc.encode("﻿" + rows.map((r) => r.map(q).join(";")).join("\r\n")) });
  progress("Laver zip-fil …");
  const blob = await zipBlob(files);
  const ok = await offerFile(blob, `Dalux-SP2-${opgs.length === 1 ? nameSafe(opgs[0]) + "-" : ""}${today()}.zip`,
    `Dalux-pakke med ${nRegs} registreringer og ${nPh} billeder er klar.${missing ? ` ${missing} billede(r) kunne ikke hentes uden dækning.` : ""}`);
  if (!ok) return;
  const toMark = packed.filter((r) => daluxState(r) !== "done");
  if (!toMark.length) return;
  const v = await dialog(`Når de er lagt i Dalux: markér de ${toMark.length} registreringer som oprettet, så de ikke kommer med igen næste gang?`,
    [{ label: "Ja, markér dem", value: true, cls: "primary" }, { label: "Ikke endnu", value: null }]);
  if (!v) return;
  for (const r of toMark) await setDalux(r, true);
  syncSoon(); toast(`${toMark.length} markeret som oprettet i Dalux`); render();
}

/* ---------------- Ekstraarbejde (arbejdssedler) ----------------
   Gemmes i den delte liste (kind: "extra"). Alle kan oprette; den der oprettede og Morten kan rette; kun Morten kan slette.
   Oversigten er låst med en ekstra kode, som Morten vælger på sin telefon (gemmes som hash i den delte liste). */
const isExtra = (x) => x.kind === "extra" && !x.deleted;
const extrasOf = (store, withArchived = false) => Object.values(store).filter((x) => isExtra(x) && (withArchived || !x.archived)).sort((a, b) => (b.nr || 0) - (a.nr || 0) || b.created.localeCompare(a.created));
// Næste nummer = højeste nummer blandt sedler der findes (også arkiverede) + 1. Slettede sedler tæller ikke, så nummeret bliver ledigt igen.
const extraProj = () => PLADS.name;
const nextExtraNr = (store) => Object.values(store).filter((x) => x.kind === "extra" && !x.deleted).reduce((n, x) => Math.max(n, Number(x.nr) || 0), 0) + 1;
const canEditExtra = (x) => isBoss() || (x.by && normName(x.by) === normName(MY_NAME));
const hNum = (v) => { const n = parseFloat(String(v || "").replace(",", ".")); return isFinite(n) && n > 0 ? n : 0; };
// En seddel kan have flere datoer med hver sine timer: første række i x.when/x.hours, resten i x.more
const extraRows = (x) => [{ when: x.when || "", hours: x.hours || "" }, ...((x.more || []).filter(Boolean))];
const extraMulti = (x) => (x.more || []).length > 0;
const extraWhen = (x) => extraRows(x).map((r) => r.when).filter(Boolean).join(", ");
const hoursOf = (x) => extraRows(x).reduce((a, r) => a + hNum(r.hours), 0);
const fmtH = (h) => (Math.round(h * 100) / 100).toString().replace(".", ",");
function extraCardHtml(store) {
  const xs = extrasOf(store);
  const lines = xs.slice(0, 3).map((x) => `<div class="matline">Nr. ${esc(x.nr)} – ${esc(x.title || "(uden overskrift)")}</div>`).join("");
  return `<button class="card matcard" data-go="/ekstra"><div class="mattitle"><b>Ekstraarbejde</b><span class="count ${xs.length ? "has" : ""}">${xs.length}</span></div>
    ${lines || `<div class="matline muted">Ingen sedler – tryk for at oprette</div>`}${xs.length > 3 ? `<div class="matline muted">+ ${xs.length - 3} mere …</div>` : ""}</button>`;
}
function extraText(x) {
  const parts = [`Ekstraarbejde nr. ${x.nr}${x.title ? " – " + x.title : ""}` + (extraWhen(x) ? `\nDato/uge: ${extraWhen(x)}` : "")];
  if (x.desc) parts.push(`Beskrivelse:\n${x.desc.trim()}`);
  if (x.mats) parts.push(`Materialer:\n${x.mats.trim()}`);
  if (x.hours) parts.push(`Timer: ${x.hours}`);
  return parts.join("\n\n");
}
async function viewExtras(m) {
  const my = renderSeq;
  setTop("Ekstraarbejde", syncConfigured() ? "Delt med holdet" : "", false, PLADS.short);
  const store = await metaGet("materials", {});
  if (my !== renderSeq) return;
  const xs = extrasOf(store);
  m.innerHTML = `<div class="btnrow"><button class="btn primary" id="xNew">＋ Opret ekstraarbejde</button></div>
    ${isBoss() ? `<div class="btnrow"><button class="btn" data-go="/ekstra/oversigt">📊 Oversigt (timer) 🔒</button></div>` : ""}
    <div class="list">${xs.map((x) => `<button class="row" data-go="/ekstra/${encodeURIComponent(x.id)}"><div class="main">
      <div class="name">Nr. ${esc(x.nr)} – ${esc(x.title || "(uden overskrift)")}</div>
      <div class="sub">${esc(extraWho(x) || "?")}${extraWhen(x) ? ` · ${esc(extraWhen(x))}` : ""}${hoursOf(x) ? ` · ${esc(fmtH(hoursOf(x)))} t` : ""}${(x.photos || []).length ? ` · 📷 ${x.photos.length}` : ""}</div></div><span class="chev">›</span></button>`).join("") || `<p class="muted">Ingen sedler endnu.</p>`}</div>
    ${syncConfigured() ? `<p class="small muted" id="syncLine">${esc(syncStatusText())}</p>` : ""}`;
  $("#xNew").onclick = async () => {
    const st = await metaGet("materials", {}), d = new Date();
    const me = whoChoices(st).find((n) => normName(n) === normName(MY_NAME));
    const x = { id: uid(), kind: "extra", nr: nextExtraNr(st), who: me || "", title: "", when: `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`, desc: "", mats: "", hours: "", photos: [], by: MY_NAME || "", created: nowIso() };
    await saveMat(x); go("/ekstra/" + encodeURIComponent(x.id));
  };
}
async function viewExtra(m, id) {
  const my = renderSeq;
  const store = await metaGet("materials", {});
  if (my !== renderSeq) return;
  const x = store[id];
  if (!x || x.deleted || (x.archived && !isBoss())) { setTop("Ekstraarbejde"); m.innerHTML = `<p class="muted">Sedlen findes ikke længere${x && x.archived ? " – den er arkiveret" : ""}.</p>`; return; }
  x.photos = x.photos || [];
  const ed = canEditExtra(x), ro = ed ? "" : " readonly";
  setTop(`Ekstraarbejde nr. ${x.nr}`, x.by ? `Oprettet af ${x.by}` : "");
  // Flere kan have været med: "Morten og Daniel" ⇄ valgte knapper + evt. andre navne
  const whoNames = splitWho(extraWho(x)), choices = whoChoices(store);
  const whoSel = new Set(whoNames.map(normName).filter((n) => choices.some((c) => normName(c) === n)));
  const whoOther = whoNames.filter((n) => !choices.some((c) => normName(c) === normName(n)));
  m.innerHTML = `
    ${isBoss() ? `<label class="lbl" for="xNr">Nummer</label><input type="number" id="xNr" value="${esc(x.nr)}" inputmode="numeric">` : ""}
    <label class="lbl" for="xTitle">Overskrift</label><input type="text" id="xTitle" value="${esc(x.title)}" placeholder="Fx Ekstra stikkontakt i skur"${ro}>
    <label class="lbl">Dato og timer</label>
    <div id="xRows"></div>
    ${ed ? `<div class="btnrow" style="margin-top:2px"><button class="btn small" id="xAddRow">＋ Tilføj dato</button></div>` : ""}
    <label class="lbl">Udført af</label>
    <div class="chips" id="xWho">${whoChoices(store).map((n) => `<button class="chip ${whoSel.has(normName(n)) ? "on" : ""}" data-who="${esc(n)}"${ed ? "" : " disabled"}>${esc(n)}</button>`).join("")}<button class="chip ${whoOther.length ? "on" : ""}" data-who=""${ed ? "" : " disabled"}>Andre</button></div>
    <div id="xWhoOther" ${whoOther.length ? "" : "hidden"}><input type="text" id="xWhoName" value="${esc(whoOther.join(", "))}" placeholder="Navn – flere adskilles med komma" autocomplete="off"${ro}></div>
    ${ed ? `<div class="small muted">Tryk på alle, der har været med.</div>` : ""}
    <label class="lbl" for="xDesc">Beskrivelse – hvor og hvad er lavet</label><textarea id="xDesc" rows="5"${ro}>${esc(x.desc)}</textarea>
    <label class="lbl" for="xMats">Materialer (hvis brugt)</label><textarea id="xMats" rows="3" placeholder="Fx 1 stk. dobbelt stikkontakt, 10 m PVL 3G1,5"${ro}>${esc(x.mats)}</textarea>
    <label class="lbl">Billeder (${x.photos.length})</label>
    <div class="thumbs" id="xThumbs"></div>
    ${ed ? `<div class="btnrow"><button class="btn yellow" id="xAddPhoto">＋ Billede</button></div>
    <input type="file" id="xFile" accept="image/*" multiple hidden>
    <div id="xBusy" class="small" hidden><span class="spinner"></span> Komprimerer billede …</div>` : `<p class="small muted">Kun ${esc(x.by || "den der oprettede sedlen")} og Morten kan rette i den.</p>`}
    <div class="btnrow" style="margin-top:16px"><button class="btn primary" id="xPdfOne">📄 Lav PDF</button></div>
    <div class="btnrow"><button class="btn primary" id="xDone">Færdig</button></div>
    ${isBoss() ? `<div class="btnrow"><button class="btn small" id="xArch">${x.archived ? "↩︎ Hent tilbage fra arkivet" : "🗄️ Arkivér (skjul for de andre)"}</button></div>
      <div class="btnrow"><button class="btn danger small" id="xDel">Slet sedlen</button></div>` : ""}
    ${x.archived ? `<p class="small muted">Arkiveret ${fmtWhen(x.archivedAt)} – kun synlig i din oversigt.</p>` : ""}
    <p class="small muted">Gemmes automatisk${syncConfigured() ? " og deles med holdet" : ""}.</p>`;
  let t = null;
  const save = () => { clearTimeout(t); return saveMat(x); };
  const soon = () => { clearTimeout(t); t = setTimeout(save, 700); };
  const getRow = (i) => i ? x.more[i - 1] : { when: x.when || "", hours: x.hours || "" };
  const setRow = (i, k, v) => { if (i) x.more[i - 1][k] = v; else x[k] = v; };
  function rows() {
    const rs = extraRows(x), tot = hoursOf(x);
    $("#xRows").innerHTML = rs.map((r, i) => `<div class="xrow" data-i="${i}">
      <input type="text" value="${esc(r.when)}" placeholder="${i ? "Dato eller uge" : "Fx 24.11.2026 eller uge 48"}"${ro}>
      ${ed ? `<button class="btn xcal" aria-label="Vælg dato i kalender">📅</button>` : ""}
      <button class="hval hbtn xh${hNum(r.hours) ? " has" : ""}"${ed ? "" : " disabled"}>${hNum(r.hours) ? hTxt(hNum(r.hours)) : (r.hours ? esc(r.hours) : "Timer")}</button>
      ${ed && i ? `<button class="mdel" aria-label="Fjern datoen">✕</button>` : ""}</div>`).join("")
      + (rs.length > 1 ? `<div class="xtot">I alt <b>${tot ? esc(tTxt(tot)) : "0 timer"}</b></div>` : "");
    if (!ed) return;
    $("#xRows").querySelectorAll(".xrow").forEach((el) => {
      const i = Number(el.dataset.i);
      el.querySelector("input").oninput = (e) => { setRow(i, "when", e.target.value); soon(); };
      el.querySelector(".xcal").onclick = async () => {
        const m_ = String(getRow(i).when || "").match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
        const cur = m_ ? ymd(new Date(Number(m_[3].length === 2 ? "20" + m_[3] : m_[3]), Number(m_[2]) - 1, Number(m_[1]))) : "";
        const v = await pickDate(cur, "Vælg dato"); if (v === null) return;
        const d = v ? parseYmd(v) : null; setRow(i, "when", d ? `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}` : ""); rows(); save();
      };
      el.querySelector(".xh").onclick = async () => {
        const v = await pickHours(hNum(getRow(i).hours), "Timer" + (getRow(i).when ? " – " + getRow(i).when : ""), 100); if (v === null) return;
        setRow(i, "hours", v ? fmtHr(v) : ""); rows(); soon();
      };
      const del = el.querySelector(".mdel"); if (del) del.onclick = () => { x.more.splice(i - 1, 1); rows(); save(); };
    });
  }
  rows();
  if (ed) {
    [["xTitle", "title"], ["xDesc", "desc"], ["xMats", "mats"]].forEach(([el, k]) => { $("#" + el).oninput = (e) => { x[k] = e.target.value; soon(); }; });
  }
  if (ed) {
    $("#xAddRow").onclick = () => { x.more = [...(x.more || []), { when: "", hours: "" }]; rows(); save(); const ins = m.querySelectorAll(".xrow input"); ins[ins.length - 1]?.focus(); };
    const setWho = () => {
      const picked = [...m.querySelectorAll("[data-who].on")].map((b) => b.dataset.who).filter(Boolean);
      const others = $("#xWhoOther").hidden ? [] : splitWho($("#xWhoName").value);
      x.who = joinWho([...picked, ...others]); soon();
    };
    m.querySelectorAll("[data-who]").forEach((b) => b.onclick = () => {
      b.classList.toggle("on"); haptic();
      if (!b.dataset.who) { $("#xWhoOther").hidden = !b.classList.contains("on"); if (!$("#xWhoOther").hidden) $("#xWhoName").focus(); }
      setWho();
    });
    $("#xWhoName").oninput = setWho;
  }
  const nr = $("#xNr"); if (nr) nr.oninput = () => { const v = parseInt(nr.value); if (v > 0) { x.nr = v; setTop(`Ekstraarbejde nr. ${v}`, x.by ? `Oprettet af ${x.by}` : ""); soon(); } };
  const thumbs = async () => {
    const box = $("#xThumbs"); if (!box) return; box.innerHTML = "";
    box.previousElementSibling.textContent = `Billeder (${x.photos.length})`;
    for (const pid of x.photos) {
      const p = await getPhoto(pid); const b = document.createElement("button");
      if (!p) { b.innerHTML = `<span class="small muted">Billedet hentes, når der er dækning</span>`; box.appendChild(b); continue; }
      const url = URL.createObjectURL(p.blob); b.innerHTML = `<img src="${url}" alt="Billede">`;
      b.onclick = () => openPhoto(pid, url, ed ? async () => { x.photos = x.photos.filter((q) => q !== pid); await dbDel("photos", pid); await save(); thumbs(); } : null);
      box.appendChild(b);
    }
  };
  thumbs();
  if (ed) {
    $("#xAddPhoto").onclick = () => $("#xFile").click();
    $("#xFile").onchange = (e) => addPhotoFiles(e, "#xBusy", async (blob) => { const pid = uid(); await dbPut("photos", { id: pid, reg: "extra:" + x.id, blob, created: nowIso() }); x.photos.push(pid); await save(); await thumbs(); });
  }
  // Én seddel som A4-PDF: telefonens udskriv-vindue → Del/Gem som PDF → mail
  $("#xPdfOne").onclick = async () => {
    await save(); toast("Laver PDF …");
    const blob = await extraPdfBlob([x]);
    await offerFile(blob, `Ekstraarbejde nr ${x.nr} - ${extraProj(x)}.pdf`, `PDF af ekstraarbejde nr. ${x.nr} er klar.`);
  };
  $("#xDone").onclick = async () => { await save(); location.replace("#/ekstra"); };
  const del = $("#xDel"); if (del) del.onclick = async () => { if (!(await confirmBox(`Slet ekstraarbejde nr. ${x.nr}?`, "Slet"))) return; x.deleted = true; await save(); location.replace("#/ekstra"); };
  const ar = $("#xArch"); if (ar) ar.onclick = async () => {
    x.archived = !x.archived; x.archivedAt = x.archived ? nowIso() : "";
    await save(); toast(x.archived ? `Nr. ${x.nr} er arkiveret` : `Nr. ${x.nr} er hentet tilbage`);
    location.replace(x.archived ? "#/ekstra/oversigt" : "#/ekstra");
  };
}
// Valgmuligheder til "Udført af": holdets personer (Tommy, Daniel, Stephan, Morten + evt. flere)
const whoChoices = (store) => { const p = peopleOf(store).map((q) => q.name), order = ["Tommy", "Daniel", "Stephan", "Morten"]; return [...order.filter((n) => p.includes(n)), ...p.filter((n) => !order.includes(n))]; };
// Udført af: eget felt (who); ældre sedler bruger den der oprettede
const extraWho = (x) => (x.who !== undefined ? x.who : x.by) || "";
const splitWho = (t) => String(t || "").split(/\s*(?:,|&|\+|\bog\b)\s*/i).map((n) => n.trim()).filter(Boolean);
const joinWho = (ns) => { ns = [...new Set(ns)]; return ns.length > 1 ? ns.slice(0, -1).join(", ") + " og " + ns[ns.length - 1] : (ns[0] || ""); };
// "28/11 – 2 timer – Tommy" (dele uden indhold udelades)
const tTxt = (h) => `${fmtH(h)} ${h === 1 ? "time" : "timer"}`;
function extraLine(x) {
  const h = hoursOf(x);
  if (!extraMulti(x)) return [x.when || "", h ? tTxt(h) : "", extraWho(x)].filter(Boolean).join(" – ");
  return [extraRows(x).map((r) => [r.when, hNum(r.hours) ? fmtH(hNum(r.hours)) + " t" : ""].filter(Boolean).join(": ")).filter(Boolean).join(" · "), h ? "i alt " + tTxt(h) : "", extraWho(x)].filter(Boolean).join(" – ");
}
// Til PDF: én linje pr. dato, og til sidst i alt + udført af
function extraLines(x) {
  if (!extraMulti(x)) return [extraLine(x)];
  const h = hoursOf(x);
  return [...extraRows(x).map((r) => [r.when || "Uden dato", hNum(r.hours) ? tTxt(hNum(r.hours)) : ""].filter(Boolean).join(" – ")),
    ["I alt " + tTxt(h), extraWho(x)].filter(Boolean).join(" – ")];
}
// Én A4-side pr. ekstraarbejde (til print/PDF)
async function extraPagesHtml(xs) {
  const nl = (t) => esc((t || "").trim()).replace(/\n/g, "<br>");
  let h = "";
  for (const x of xs) {
    const imgs = [];
    for (const pid of (x.photos || []).slice(0, 4)) { const p = await getPhoto(pid); if (p) imgs.push(await blobToDataUrl(p.blob)); }
    // Felterne strækkes, så siden altid er fyldt: med billeder deles pladsen, uden billeder får teksten det hele
    h += `<section class="xp">
      <div class="xptop"><div><div class="xpproj">${esc(extraProj(x))}</div><div class="xpkind">Ekstraarbejde</div></div>
        <div class="xpnr"><span>Nr.</span><b>${esc(x.nr)}</b></div></div>
      <div class="xptitle">${esc(x.title || "Uden overskrift")}</div>
      <div class="xpsec ${imgs.length ? "grow1" : "grow2"}"><div class="xplabel">Beskrivelse af arbejdet</div><div class="xpfield">${nl(x.desc)}</div></div>
      <div class="xpsec grow1"><div class="xplabel">Materialer</div><div class="xpfield">${nl(x.mats)}</div></div>
      <div class="xpsec"><div class="xplabel">Dato, timer og udført af</div><div class="xpfield xpline">${esc(extraLine(x)) || "&nbsp;"}</div></div>
      ${imgs.length ? `<div class="xpsec grow2"><div class="xplabel">Billeder</div><div class="xpimgs n${imgs.length}">${imgs.map((u) => `<div><img src="${u}" alt=""></div>`).join("")}</div></div>` : ""}
      <div class="xpfoot"><span>${esc(extraProj(x))} · Ekstraarbejde nr. ${esc(x.nr)}</span><span>Udskrevet ${new Date().toLocaleDateString("da-DK")}${(x.photos || []).length > 4 ? ` · ${x.photos.length - 4} billede(r) mere i appen` : ""}</span></div>
    </section>`;
  }
  return h;
}
/* ---------------- Ekstraarbejde som rigtig PDF-fil ----------------
   iPhone-hjemmeskærms-apps kan ikke åbne udskriv-vinduet, så vi bygger selv en A4-PDF
   (Helvetica + JPEG-billeder) og tilbyder den via del-arket. */
const PDF_W = 595.28, PDF_H = 841.89;
const pdfMeasure = (() => { const c = document.createElement("canvas").getContext("2d"); return (t, size, bold) => { c.font = `${bold ? "bold " : ""}${size}px Helvetica, Arial, sans-serif`; return c.measureText(t).width; }; })();
const PDF_MAP = { "–": 0x96, "—": 0x97, "€": 0x80, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "…": 0x85 };
function pdfStr(t) {
  let o = "";
  for (const ch of String(t)) {
    let c = PDF_MAP[ch] ?? ch.codePointAt(0);
    if (c > 255 || (c < 32 && c !== 9)) c = 63;
    if (c === 40 || c === 41 || c === 92) o += "\\" + ch;
    else if (c < 128) o += String.fromCharCode(c);
    else o += "\\" + c.toString(8).padStart(3, "0");
  }
  return "(" + o + ")";
}
function pdfWrap(text, size, maxW, bold) {
  const out = [];
  for (const para of String(text || "").replace(/\r/g, "").split("\n")) {
    let line = "";
    for (const w of para.split(/ +/)) {
      const tryL = line ? line + " " + w : w;
      if (pdfMeasure(tryL, size, bold) <= maxW) { line = tryL; continue; }
      if (line) out.push(line);
      line = w;
      while (pdfMeasure(line, size, bold) > maxW && line.length > 1) { // meget lange ord brydes
        let k = line.length; while (k > 1 && pdfMeasure(line.slice(0, k), size, bold) > maxW) k--;
        out.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    out.push(line);
  }
  return out;
}
async function pdfJpeg(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const s = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
    const jb = await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.82));
    return { w, h, bytes: new Uint8Array(await jb.arrayBuffer()) };
  } catch (e) { return null; }
}
async function extraPdfBlob(xs) {
  const M = 40, CW = PDF_W - 2 * M;
  const pages = [], images = [];
  const today_ = new Date().toLocaleDateString("da-DK");
  for (const x of xs) {
    const ops = [], imgs = [];
    // Farver og typografi som arbejdsseddel 143 (Chromium-udskriften): sort streg under hovedet, ingen ramme om nummeret
    const COL = { ink: "0.07 0.07 0.07", text: "0.17 0.17 0.17", mute: "0.42 0.42 0.42", line: "0.80 0.80 0.80" };
    const T = (str, px, py, size, bold, col = "ink", sp = 0) => ops.push(`BT ${COL[col]} rg /${bold ? "F2" : "F1"} ${size} Tf ${sp ? sp + " Tc " : ""}${px.toFixed(2)} ${py.toFixed(2)} Td ${pdfStr(str)} Tj ${sp ? "0 Tc " : ""}ET`);
    const W = (str, size, bold, sp = 0) => pdfMeasure(str, size, bold) + sp * Math.max(0, [...str].length - 1);
    const TR = (str, rx, py, size, bold, col, sp = 0) => T(str, rx - W(str, size, bold, sp), py, size, bold, col, sp);
    const HL = (hy, w, col = "line") => ops.push(`${COL[col]} RG ${w} w ${M} ${hy.toFixed(2)} m ${(PDF_W - M).toFixed(2)} ${hy.toFixed(2)} l S`);
    const R = (rx, ry, rw, rh, r = 5) => { const k = 0.5523 * r, f = (v) => v.toFixed(2);
      ops.push(`${COL.line} RG 0.75 w ${f(rx + r)} ${f(ry)} m ${f(rx + rw - r)} ${f(ry)} l ${f(rx + rw - r + k)} ${f(ry)} ${f(rx + rw)} ${f(ry + r - k)} ${f(rx + rw)} ${f(ry + r)} c ${f(rx + rw)} ${f(ry + rh - r)} l ${f(rx + rw)} ${f(ry + rh - r + k)} ${f(rx + rw - r + k)} ${f(ry + rh)} ${f(rx + rw - r)} ${f(ry + rh)} c ${f(rx + r)} ${f(ry + rh)} l ${f(rx + r - k)} ${f(ry + rh)} ${f(rx)} ${f(ry + rh - r + k)} ${f(rx)} ${f(ry + rh - r)} c ${f(rx)} ${f(ry + r)} l ${f(rx)} ${f(ry + r - k)} ${f(rx + r - k)} ${f(ry)} ${f(rx + r)} ${f(ry)} c S`); };
    const proj = extraProj(x), nr = String(x.nr ?? "");
    let y = PDF_H - 34; // y = toppen af næste element
    // Hoved
    T(proj.toUpperCase(), M, y - 8, 7.5, false, "text", 1.6);
    T("Ekstraarbejde", M, y - 32, 22, false, "text");
    TR("NR.", PDF_W - M, y - 8, 6.5, false, "mute", 1.4);
    TR(nr, PDF_W - M, y - 33, 26, true, "ink");
    y -= 44; HL(y, 1.8, "ink"); y -= 12;
    for (const l of pdfWrap(x.title || "Uden overskrift", 14.5, CW, true).slice(0, 2)) { T(l, M, y - 14, 14.5, true); y -= 19; }
    y -= 16;
    // Billeder
    const pids = (x.photos || []).slice(0, 4);
    for (const pid of pids) { const p = await getPhoto(pid); if (p) { const j = await pdfJpeg(p.blob); if (j) imgs.push(j); } }
    // Felter: fast højde til linjen, resten fordeles som i HTML-udgaven
    const footH = 30, lineH = 32, gap = 14, labelH = 13;
    const secs = [
      { label: "BESKRIVELSE AF ARBEJDET", text: x.desc, grow: imgs.length ? 1 : 2 },
      { label: "MATERIALER", text: x.mats, grow: 1 },
      { label: "DATO, TIMER OG UDFØRT AF", lines: extraLines(x), fixed: extraLines(x).length > 1 ? 18 + extraLines(x).length * 15 : lineH, strong: true },
      ...(imgs.length ? [{ label: "BILLEDER", img: true, grow: 2 }] : []),
    ];
    const avail = y - (M + footH) - secs.length * (labelH + gap) - secs.filter((s) => s.fixed).reduce((a, s) => a + s.fixed, 0);
    const growSum = secs.reduce((a, s) => a + (s.grow || 0), 0);
    for (const s of secs) {
      const h = s.fixed || Math.max(40, (avail * s.grow) / growSum);
      T(s.label, M, y - 7, 6.5, false, "mute", 1.4); y -= labelH;
      R(M, y - h, CW, h);
      if (s.img) {
        const n = imgs.length, cols = n === 1 ? 1 : 2, rows = n <= 2 ? 1 : 2, pad = 8;
        const cw = (CW - pad * (cols + 1)) / cols, ch = (h - pad * (rows + 1)) / rows;
        imgs.forEach((im, i) => {
          const c = i % cols, r = Math.floor(i / cols), sc = Math.min(cw / im.w, ch / im.h);
          const dw = im.w * sc, dh = im.h * sc;
          const dx = M + pad + c * (cw + pad) + (cw - dw) / 2, dy = y - pad - r * (ch + pad) - (ch - dh) / 2 - dh;
          const name = "Im" + (images.length + 1); images.push(im);
          ops.push(`q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${dx.toFixed(2)} ${dy.toFixed(2)} cm /${name} Do Q`);
        });
      } else if (s.strong) {
        if (s.lines.length === 1) T(s.lines[0] || "", M + 10, y - h / 2 - 3.5, 10, true, "ink");
        else s.lines.forEach((l, i) => T(l, M + 10, y - 9 - 10 - i * 15, 10, i === s.lines.length - 1, i === s.lines.length - 1 ? "ink" : "text"));
      } else {
        const txt = String(s.text || "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
        let size = 9.5, lines;
        for (;;) { lines = pdfWrap(txt, size, CW - 22); if (lines.length * size * 1.75 <= h - 18 || size <= 6.5) break; size -= 0.5; }
        const lh = size * 1.75, max = Math.floor((h - 18) / lh);
        lines.slice(0, max).forEach((l, i) => T(l, M + 11, y - 11 - size - i * lh, size, false, "text"));
      }
      y -= h + gap;
    }
    // Fod
    HL(M + 16, 0.6);
    const extra = (x.photos || []).length > 4 ? ` · ${x.photos.length - 4} billede(r) mere i appen` : "";
    T(`${proj} · Ekstraarbejde nr. ${nr}`, M, M + 2, 7, false, "mute", 0.3);
    TR(`Udskrevet ${today_}${extra}`, PDF_W - M, M + 2, 7, false, "mute", 0.3);
    pages.push({ ops, first: images.length - imgs.length, count: imgs.length });
  }
  // Saml filen
  const enc = new TextEncoder(), chunks = [], offs = [];
  let len = 0;
  const put = (d) => { const b = typeof d === "string" ? Uint8Array.from(d, (c) => c.charCodeAt(0) & 255) : d; chunks.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; put(`${n} 0 obj\n`); for (const b of [].concat(body)) put(b); put("\nendobj\n"); };
  put("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const nP = pages.length, firstPage = 5, firstImg = firstPage + nP * 2;
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${nP} /Kids [${pages.map((_, i) => `${firstPage + i * 2} 0 R`).join(" ")}] >>`);
  obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  obj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  pages.forEach((p, i) => {
    const pn = firstPage + i * 2, cn = pn + 1;
    const xo = Array.from({ length: p.count }, (_, k) => `/Im${p.first + k + 1} ${firstImg + p.first + k} 0 R`).join(" ");
    obj(pn, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_W} ${PDF_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${xo} >> >> /Contents ${cn} 0 R >>`);
    const content = p.ops.join("\n");
    obj(cn, [`<< /Length ${content.length} >>\nstream\n`, content, "\nendstream"]);
  });
  images.forEach((im, k) => obj(firstImg + k, [`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`, im.bytes, "\nendstream"]));
  const total = firstImg + images.length, xref = len;
  put(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) put(String(offs[n]).padStart(10, "0") + " 00000 n \n");
  put(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  void enc;
  return new Blob(chunks, { type: "application/pdf" });
}
// Oversigt med egen kode (kun Morten)
async function sha256hex(s) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
async function viewExtraOverview(m) {
  const my = renderSeq;
  setTop("Ekstraarbejde – oversigt", "Kun for Morten");
  const store = await metaGet("materials", {}), unlocked = await metaGet("extraUnlocked", "");
  if (my !== renderSeq) return;
  const lock = store["extralock"] && !store["extralock"].deleted ? store["extralock"] : null;
  if (!lock) {
    if (!isBoss()) { m.innerHTML = `<p class="muted">Oversigten er ikke slået til.</p>`; return; }
    m.innerHTML = `<div class="card"><b>Vælg en kode til oversigten</b><div class="small muted">Koden gælder kun oversigten over timer. Den deles ikke med nogen, og telefonen husker den bagefter. Mindst 4 tegn.</div>
      <label class="lbl" for="lk1">Kode</label><input type="password" id="lk1" autocomplete="new-password">
      <label class="lbl" for="lk2">Gentag koden</label><input type="password" id="lk2" autocomplete="new-password">
      <div class="btnrow"><button class="btn primary" id="lkSet">Gem kode</button></div></div>`;
    $("#lkSet").onclick = async () => {
      const a = $("#lk1").value, b = $("#lk2").value;
      if (a.length < 4) return toast("Koden skal være mindst 4 tegn"); if (a !== b) return toast("De to koder er ikke ens");
      const salt = uid(), hash = await sha256hex(salt + a);
      await saveMat({ id: "extralock", kind: "extralock", salt, hash, created: nowIso() }); await metaSet("extraUnlocked", hash);
      toast("Koden er gemt"); viewExtraOverview(m);
    };
    return;
  }
  if (unlocked !== lock.hash) {
    m.innerHTML = `<div class="card"><b>🔒 Oversigten er låst</b><label class="lbl" for="lkIn">Kode</label><input type="password" id="lkIn" autocomplete="current-password">
      <div class="btnrow"><button class="btn primary" id="lkGo">Lås op</button></div></div>`;
    const go_ = async () => { if ((await sha256hex(lock.salt + $("#lkIn").value)) === lock.hash) { await metaSet("extraUnlocked", lock.hash); viewExtraOverview(m); } else toast("Forkert kode"); };
    $("#lkGo").onclick = go_; $("#lkIn").onkeydown = (e) => { if (e.key === "Enter") go_(); };
    return;
  }
  const showArch = await metaGet("extraShowArch", true);
  const xs = extrasOf(store, showArch).sort((a, b) => (a.nr || 0) - (b.nr || 0));
  const total = xs.reduce((n, x) => n + hoursOf(x), 0);
  const picked = new Set(await metaGet("extraPicked", []));
  m.innerHTML = `<div class="btnrow"><button class="btn small" id="xArchTog">${showArch ? "Skjul arkiverede" : "Vis også arkiverede"}</button><button class="btn small" id="xPickAll">Vælg alle</button></div>
    <div class="xtable"><table><thead><tr><th class="c">✓</th><th>Nr.</th><th>Overskrift</th><th>Dato/uge</th><th class="r">Timer</th><th>Af</th></tr></thead><tbody>
    ${xs.map((x) => `<tr class="${x.archived ? "arch" : ""}"><td class="c"><button class="xpick ${picked.has(x.id) ? "on" : ""}" data-xpick="${esc(x.id)}" aria-label="Vælg nr. ${esc(x.nr)}">${picked.has(x.id) ? "✓" : ""}</button></td>
      <td data-go="/ekstra/${encodeURIComponent(x.id)}">${esc(x.nr)}</td><td data-go="/ekstra/${encodeURIComponent(x.id)}">${esc(x.title || "")}${x.archived ? ` <span class="badge">arkiveret</span>` : ""}</td><td data-go="/ekstra/${encodeURIComponent(x.id)}">${esc(extraWhen(x))}</td><td class="r" data-go="/ekstra/${encodeURIComponent(x.id)}">${hoursOf(x) ? esc(fmtH(hoursOf(x))) : ""}</td><td data-go="/ekstra/${encodeURIComponent(x.id)}">${esc(extraWho(x))}</td></tr>`).join("")}
    </tbody><tfoot><tr><td></td><td></td><td><b>I alt</b></td><td></td><td class="r"><b>${fmtH(total)}</b></td><td></td></tr></tfoot></table></div>
    <div class="btnrow"><button class="btn primary" id="xPdf">🖨️ PDF af valgte (én A4 pr. seddel)</button></div>
    <div class="btnrow"><button class="btn" id="xPdfFile">Gem valgte som fil (HTML)</button><button class="btn" id="xArchSel">🗄️ Arkivér valgte</button></div>
    <div class="btnrow"><button class="btn" id="xCsv">Hent som Excel (CSV)</button></div>
    <div class="btnrow"><button class="btn small" id="xLock">Lås oversigten igen på denne telefon</button><button class="btn small" id="xNewCode">Skift kode</button></div>`;
  $("#xCsv").onclick = async () => {
    const q = (v) => { v = String(v ?? ""); return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    const rows = [["Nr.", "Overskrift", "Dato/uge", "Timer", "Beskrivelse", "Materialer", "Oprettet af", "Oprettet", "Billeder", "Arkiveret"],
      ...xs.map((x) => [x.nr, x.title, extraWhen(x), hoursOf(x) ? fmtH(hoursOf(x)) : "", x.desc, x.mats, extraWho(x), fmtDate(x.created), (x.photos || []).length, x.archived ? fmtDate(x.archivedAt) : ""]), [], ["", "I alt", "", fmtH(total)]];
    await offerFile(new Blob(["﻿" + rows.map((r) => r.map(q).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" }), `Ekstraarbejde-SP2-${today()}.csv`, `Oversigt med ${xs.length} sedler og ${fmtH(total)} timer er klar.`);
  };
  const sel = () => xs.filter((x) => picked.has(x.id));
  m.querySelectorAll("[data-xpick]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.xpick; picked.has(id) ? picked.delete(id) : picked.add(id);
    b.classList.toggle("on", picked.has(id)); b.textContent = picked.has(id) ? "✓" : ""; await metaSet("extraPicked", [...picked]);
  });
  $("#xPickAll").onclick = async () => { const all = xs.every((x) => picked.has(x.id)); xs.forEach((x) => all ? picked.delete(x.id) : picked.add(x.id)); await metaSet("extraPicked", [...picked]); viewExtraOverview(m); };
  $("#xArchTog").onclick = async () => { await metaSet("extraShowArch", !showArch); viewExtraOverview(m); };
  $("#xPdf").onclick = async () => {
    const s_ = sel(); if (!s_.length) return toast("Sæt flueben ved de sedler, der skal med");
    toast("Laver PDF …"); const p = $("#print"); p.innerHTML = await extraPagesHtml(s_);
    await Promise.all([...p.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
    window.print();
  };
  $("#xPdfFile").onclick = async () => {
    const s_ = sel(); if (!s_.length) return toast("Sæt flueben ved de sedler, der skal med");
    const css = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules].map((r) => r.cssText); } catch { return []; } }).filter((t) => t.startsWith(".xp")).join("\n");
    const html = `<!DOCTYPE html><html lang="da"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ekstraarbejde SP2 ${today()}</title><style>body{margin:0}${css}@page{size:A4;margin:12mm}</style></head><body>${await extraPagesHtml(s_)}</body></html>`;
    await offerFile(new Blob([html], { type: "text/html" }), `Ekstraarbejde-SP2-${today()}.html`, `${s_.length} sedler er klar. Åbn filen og vælg Udskriv → Gem som PDF.`);
  };
  $("#xArchSel").onclick = async () => {
    const s_ = sel().filter((x) => !x.archived); if (!s_.length) return toast("Ingen valgte, der ikke allerede er arkiveret");
    if (!(await confirmBox(`Arkivér ${s_.length} seddel/sedler? De forsvinder hos de andre, men bliver her i oversigten.`, "Arkivér"))) return;
    for (const x of s_) { x.archived = true; x.archivedAt = nowIso(); await saveMat(x); }
    toast(`${s_.length} arkiveret`); viewExtraOverview(m);
  };
  $("#xLock").onclick = async () => { await metaSet("extraUnlocked", ""); go("/ekstra"); };
  $("#xNewCode").onclick = async () => { if (!(await confirmBox("Vælg en ny kode til oversigten?", "Ny kode"))) return; await saveMat({ ...lock, deleted: true }); await metaSet("extraUnlocked", ""); viewExtraOverview(m); };
}

/* ---------------- Materialeliste ---------------- */
const openMats = (mats) => Object.values(mats).filter((x) => !x.kind && !x.deleted && !x.done).sort((a, b) => a.created.localeCompare(b.created));
function materialsCardHtml(mats) {
  const open = openMats(mats);
  const lines = open.slice(0, 3).map((x) => `<div class="matline">• ${esc(x.text)}</div>`).join("");
  return `<button class="card matcard" data-go="/materialer"><div class="mattitle"><b>Materialeliste</b><span class="count ${open.length ? "has" : ""}">${open.length}</span></div>
    ${lines || `<div class="matline muted">Tom – tryk for at tilføje</div>`}${open.length > 3 ? `<div class="matline muted">+ ${open.length - 3} mere …</div>` : ""}</button>`;
}
function saveMat(item) {
  return locked(async () => {
    const mats = await metaGet("materials", {});
    item.updated = nowIso(); item.dirty = true; mats[item.id] = { ...item };
    await metaSet("materials", mats);
  }).then(() => syncSoon(1500));
}
async function viewMaterials(m) {
  const my = renderSeq;
  setTop("Materialer", syncConfigured() ? "Delt med holdet" : "", false, PLADS.short);
  const mats = await metaGet("materials", {});
  if (my !== renderSeq) return;
  const open = openMats(mats);
  const done = Object.values(mats).filter((x) => !x.kind && !x.deleted && x.done).sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
  const label = (x) => x.name ? `<span>${x.qty ? `<b class="mqty">${esc(fmtQty(x.qty))} ${esc(x.unit || "")}</b> ` : ""}${esc(x.name)}</span>` : `<span>${esc(x.text)}</span>`;
  const row = (x) => `<div class="mrow${x.done ? " done" : ""}">
      <button class="mbox" data-mtog="${esc(x.id)}" aria-label="${x.done ? "Fjern flueben" : "Kryds af"}"><span>${x.done ? "✓" : ""}</span></button>
      <div class="mtxt">${label(x)}</div>
      <button class="mdel" data-mdel="${esc(x.id)}" aria-label="Slet linjen">✕</button></div>`;
  m.innerHTML = `
    <button class="btn primary bigadd" id="matAdd">＋ Tilføj materiale</button>
    <h2>Mangler (${open.length})</h2>
    ${open.length ? `<div class="mlist">${open.map(row).join("")}</div>` : `<p class="muted">Intet på listen.</p>`}
    ${done.length ? `<h2>Afkrydset (${done.length})</h2><div class="mlist">${done.map(row).join("")}</div>
      <div class="btnrow"><button class="btn small" id="matClear">Ryd afkrydsede</button></div>` : ""}
    ${syncConfigured() ? `<p class="small muted" id="syncLine">${esc(syncStatusText())}</p>` : ""}`;
  $("#matAdd").onclick = async () => { if (await newMatDialog(mats)) viewMaterials(m); };
  m.querySelectorAll("[data-mtog]").forEach((b) => b.onclick = async () => { const x = mats[b.dataset.mtog]; x.done = !x.done; await saveMat(x); viewMaterials(m); });
  m.querySelectorAll("[data-mdel]").forEach((b) => b.onclick = async () => { const x = mats[b.dataset.mdel]; x.deleted = true; await saveMat(x); viewMaterials(m); });
  const c = $("#matClear"); if (c) c.onclick = async () => { if (!(await confirmBox(`Slet ${done.length} afkrydsede linjer?`, "Slet"))) return; for (const x of done) { x.deleted = true; await saveMat(x); } viewMaterials(m); };
}
/* Favoritter: en fast startliste + Mortens egne (kind "matfav" i den delte liste). Morten kan fjerne alle. */
const DEFAULT_FAVS = [
  ["Kabler", "m", ["3G1,5 Qaddy", "5G1,5 Qaddy", "7G1,5 Qaddy", "3G2,5 Qaddy", "5G2,5 Qaddy"]],
  ["Slutmontering", "stk", ["Stikkontakt 1-fag", "Stikkontakt 2-fag", "Afbryder 1-pol", "Korrespondanceafbryder", "Lampeudtag (DCL)", "Dåse"]],
  ["Andet materiel", "stk", ["Clips", "Strips", "Skruer"]],
];
const FAV_GROUPS = DEFAULT_FAVS.map((g) => g[0]);
const favId = (t) => "fav:" + normName(t);
function favsOf(mats) {
  const out = new Map(); let i = 0;
  for (const [g, unit, items] of DEFAULT_FAVS) for (const t of items) out.set(favId(t), { id: favId(t), text: t, unit, group: g, order: i++ });
  const OLDG = { Afbrydermateriel: "Slutmontering", Andet: "Andet materiel" };
  for (const x of Object.values(mats)) if (x.kind === "matfav") { if (x.deleted) out.delete(x.id); else { const f = { order: 1000, ...out.get(x.id), ...x }; f.group = OLDG[f.group] || f.group; out.set(x.id, f); } }
  return [...out.values()];
}
const fmtQty = (n) => String(n).replace(".", ",");
const MUNITS = ["stk", "m"];
function newMatDialog(mats) {
  return new Promise((done) => {
    let qty = 1, editFav = false; const unit = "stk/m";
    const ov = document.createElement("div"); ov.className = "calov";
    // Normalt: én rulleliste pr. gruppe. "Rediger": alle favoritter som knapper med ✕
    const favHtml = () => { const fs = favsOf(mats);
      const groups = FAV_GROUPS.concat([...new Set(fs.map((f) => f.group))].filter((g) => !FAV_GROUPS.includes(g))).map((g) => [g, fs.filter((f) => f.group === g)]).filter((g) => g[1].length);
      if (editFav) return groups.map(([g, items]) => `<div class="fgrp">${esc(g)}</div><div class="chips">${items.map((f) => `<button class="chip fav edit" data-fav="${esc(f.id)}">${esc(f.text)} ✕</button>`).join("")}</div>`).join("");
      return `<div class="favsel">${groups.map(([g, items]) => `<label class="fsel"><span>${esc(g)}</span><select data-fsel aria-label="${esc(g)}"><option value="">Vælg …</option>${items.map((f) => `<option value="${esc(f.id)}">${esc(f.text)}</option>`).join("")}</select></label>`).join("")}</div>`; };
    ov.innerHTML = `<div class="calbox ntask" role="dialog" aria-label="Tilføj materiale">
      <div class="nthead"><b>Tilføj materiale</b><button class="ntx" data-x="no" aria-label="Luk">✕</button></div>
      <div class="ntbody">
        <label class="lbl">Antal</label>
        <div class="qtyrow"><button class="btn qbtn" id="mqMinus" aria-label="Færre">−</button><input id="mqVal" inputmode="decimal" value="1" aria-label="Antal"><button class="btn qbtn" id="mqPlus" aria-label="Flere">＋</button></div>
        <label class="lbl" for="mqText">Hvad</label>
        <input type="text" id="mqText" placeholder="Fx 3G1,5 Qaddy, clips, skruer …" autocomplete="off" enterkeyhint="done">
        ${isBoss() ? `<button class="btn small" id="mqStar" style="margin-top:8px;width:100%">☆ Gem som favorit</button>` : ""}
        <div class="favhead"><span class="lbl" style="margin:0">Favoritter</span>${isBoss() ? `<button class="linkbtn" id="mqEditFav">Rediger</button>` : ""}</div>
        <div id="mqFavs">${favHtml()}</div>
      </div>
      <div class="btnrow ntfoot"><button class="btn" data-x="no">Annullér</button><button class="btn primary" id="mqSave">Tilføj til listen</button></div></div>`;
    document.body.appendChild(ov);
    const q = (s) => ov.querySelector(s);
    const setQty = (v) => { qty = Math.max(0, Math.round(v * 2) / 2); q("#mqVal").value = fmtQty(qty); };
    q("#mqMinus").onclick = () => setQty(qty - 1);
    q("#mqPlus").onclick = () => setQty(qty + 1);
    q("#mqVal").onchange = () => { const v = parseFloat(q("#mqVal").value.replace(",", ".")); setQty(Number.isFinite(v) ? v : 1); };
    q("#mqVal").onfocus = () => q("#mqVal").select();
    const close = (v) => { ov.remove(); done(v); };
    ov.addEventListener("click", (e) => { if (e.target.closest("[data-x]")) close(false); });
    const useFav = (f) => { q("#mqText").value = f.text; };
    const bindFavs = () => { ov.querySelectorAll("[data-fsel]").forEach((sel) => sel.onchange = () => {
      const f = favsOf(mats).find((x) => x.id === sel.value); if (!f) return; useFav(f);
      ov.querySelectorAll("[data-fsel]").forEach((o) => { o.closest(".fsel").classList.toggle("on", o === sel); if (o !== sel) o.value = ""; }); });
      ov.querySelectorAll("[data-fav]").forEach((b) => b.onclick = async () => {
      const f = favsOf(mats).find((x) => x.id === b.dataset.fav); if (!f) return;
      if (editFav) { if (!(await confirmBox(`Fjern „${f.text}“ fra favoritter?`, "Fjern"))) return;
        const x = { ...(mats[f.id] || { id: f.id, kind: "matfav", text: f.text, unit: f.unit, group: f.group }), deleted: true, updated: nowIso() }; mats[f.id] = x; await saveMat(x);
        q("#mqFavs").innerHTML = favHtml(); bindFavs(); return; }
      useFav(f);
    }); };
    bindFavs();
    const ef = q("#mqEditFav"); if (ef) ef.onclick = () => { editFav = !editFav; ef.textContent = editFav ? "Færdig" : "Rediger"; q("#mqFavs").innerHTML = favHtml(); bindFavs(); };
    const st = q("#mqStar"); if (st) st.onclick = async () => {
      const t = q("#mqText").value.trim(); if (!t) { q("#mqText").focus(); return toast("Skriv først hvad det er"); }
      const g = await dialog(`Gem „${t}“ som favorit – vælg gruppe`, [...FAV_GROUPS.map((x) => ({ label: x, value: x, cls: "primary" })), { label: "Annullér", value: null }]);
      if (!g) return;
      const x = { id: favId(t), kind: "matfav", text: t, unit, group: g, created: nowIso(), updated: nowIso(), deleted: false };
      mats[x.id] = x; await saveMat(x); toast("Gemt som favorit"); q("#mqFavs").innerHTML = favHtml(); bindFavs();
    };
    q("#mqSave").onclick = async () => {
      const name = q("#mqText").value.replace(/\s+/g, " ").trim();
      if (!name) { q("#mqText").focus(); return toast("Skriv hvad der mangler"); }
      const text = `${qty ? `${fmtQty(qty)} ${unit} ` : ""}${name}`; // hele teksten – så den gamle app også kan læse linjen
      await saveMat({ id: uid(), text, qty, unit, name, done: false, by: MY_NAME || "", created: nowIso() });
      toast("Tilføjet"); close(true);
    };
  });
}

/* ---------------- Opgaver (et kort pr. person + fælles) ----------------
   Gemmes i samme delte liste som materialerne (kind: "task" / "person"), så der ikke skal ændres noget i databasen.
   Høflighedslås: Morten kan tilføje på alle lister, de andre kun på den fælles. Alle kan krydse alt af. */
const SHARED = "faelles";
const DEFAULT_PEOPLE = ["Morten", "Tommy", "Daniel", "Stephan"];
const normName = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ph/g, "f").replace(/[^a-zæøå0-9]/g, "");
const personId = (name) => "person:" + normName(name);
const isBoss = () => !MY_NAME || normName(MY_NAME) === "morten";
// Må se alle timer (kun læse – rette og godkende er stadig kun Morten)
const canSeeAllHours = () => isBoss() || normName(MY_NAME) === "daniel";
const canAddTo = (list) => list === SHARED || isBoss();
const isTask = (x) => x.kind === "task";
function peopleOf(store) {
  const out = new Map();
  DEFAULT_PEOPLE.forEach((n, i) => out.set(personId(n), { id: personId(n), name: n, order: i }));
  for (const x of Object.values(store)) if (x.kind === "person") {
    if (x.deleted) out.delete(x.id); else out.set(x.id, { id: x.id, name: x.name, order: out.get(x.id)?.order ?? 100 });
  }
  const me = personId(MY_NAME || "");
  return [...out.values()].sort((a, b) => (b.id === me) - (a.id === me) || a.order - b.order || a.name.localeCompare(b.name, "da"));
}
const listName = (store, list) => list === SHARED ? "Fælles" : (peopleOf(store).find((p) => p.id === list)?.name || "Ukendt");
const tasksIn = (store, list) => Object.values(store).filter((x) => isTask(x) && !x.deleted && x.list === list);
const openTasks = (store, list) => tasksIn(store, list).filter((x) => !x.done).sort((a, b) => a.created.localeCompare(b.created));
function fmtWhen(iso) {
  if (!iso) return ""; const d = new Date(iso), t = d.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" });
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 864e5);
  return diff === 0 ? `i dag ${t}` : diff === 1 ? `i går ${t}` : `${d.getDate()}/${d.getMonth() + 1} ${t}`;
}
function tasksCardHtml(store) {
  const lists = [...peopleOf(store).map((p) => ({ id: p.id, name: p.name })), { id: SHARED, name: "Fælles" }];
  const me = personId(MY_NAME || "");
  const total = lists.reduce((n, l) => n + openTasks(store, l.id).length, 0);
  const rows = lists.map((l) => { const n = openTasks(store, l.id).length;
    return `<div class="tline${l.id === me ? " me" : ""}"><span>${esc(l.name)}${l.id === me ? " (dig)" : ""}</span><span class="tn ${n ? "has" : ""}">${n}</span></div>`; }).join("");
  return `<button class="card matcard" data-go="/opgaver"><div class="mattitle"><b>Opgaver</b><span class="count ${total ? "has" : ""}">${total}</span></div><div class="tgrid">${rows}</div></button>`;
}
// Deadline (gemmes som ÅÅÅÅ-MM-DD)
const DAYS = ["søn", "man", "tir", "ons", "tor", "fre", "lør"], MONTHS = ["januar", "februar", "marts", "april", "maj", "juni", "juli", "august", "september", "oktober", "november", "december"];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseYmd = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
function fmtDeadline(s) {
  if (!s) return ""; const d = parseYmd(s), t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((d - t) / 864e5);
  const rel = diff === 0 ? "i dag" : diff === 1 ? "i morgen" : diff === -1 ? "i går" : `${DAYS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`;
  return rel;
}
const deadlineLate = (x) => x.deadline && !x.done && parseYmd(x.deadline) < new Date(new Date().setHours(0, 0, 0, 0));
const deadlineSoon = (x) => x.deadline && !x.done && !deadlineLate(x) && (parseYmd(x.deadline) - new Date(new Date().setHours(0, 0, 0, 0))) / 864e5 <= 1;
// Enkel kalender: store dage, pile til måneder. Svarer med "ÅÅÅÅ-MM-DD", "" (ingen deadline) eller null (annulleret)
// Én billedknap: uden "capture" viser telefonen selv menuen (Fotobibliotek / Tag billede / Vælg fil). Flere billeder ad gangen er tilladt.
async function addPhotoFiles(e, busySel, store) {
  const files = [...(e.target.files || [])]; e.target.value = ""; if (!files.length) return;
  const busy = $(busySel); if (busy) busy.hidden = false;
  let ok = 0, kb = 0;
  for (const f of files) {
    try { const blob = await compressImage(f); await store(blob); ok++; kb += blob.size / 1024; }
    catch (err) { console.error(err); toast("Kunne ikke gemme billedet: " + err.message, 4000); }
  }
  if (busy) busy.hidden = true;
  if (ok) toast(ok === 1 ? `Billede gemt (${Math.round(kb)} kB)` : `${ok} billeder gemt`);
}
// ISO-ugenummer (dansk standard: uge 1 er ugen med årets første torsdag)
function isoWeek(dt) {
  const d = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate())), wd = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - wd);
  return Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}
function pickDate(current, title = "Vælg deadline") {
  return new Promise((resolve) => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let view = current ? parseYmd(current) : new Date(today); view.setDate(1);
    const ov = document.createElement("div"); ov.className = "calov";
    const done = (v) => { ov.remove(); resolve(v); };
    const paint = () => {
      const y = view.getFullYear(), mo = view.getMonth(), first = (new Date(y, mo, 1).getDay() + 6) % 7, n = new Date(y, mo + 1, 0).getDate();
      let cells = ""; for (let i = 0; i < first; i++) { if (i === 0) cells += `<span class="calwk"><small>uge</small>${isoWeek(new Date(y, mo, 1))}</span>`; cells += `<span></span>`; }
      for (let d = 1; d <= n; d++) {
        const dt = new Date(y, mo, d), v = ymd(dt);
        if ((first + d - 1) % 7 === 0) cells += `<span class="calwk"><small>uge</small>${isoWeek(dt)}</span>`;
        cells += `<button class="calday${v === current ? " sel" : ""}${dt.getTime() === today.getTime() ? " today" : ""}${dt < today ? " past" : ""}" data-d="${v}">${d}</button>`;
      }
      ov.innerHTML = `<div class="calbox"><div class="calhead"><b>${esc(title)}</b><button class="btn small" data-x>✕</button></div>
        <div class="calnav"><button class="calarrow" data-m="-1" aria-label="Forrige måned">‹</button><b>${MONTHS[mo]} ${y}</b><button class="calarrow" data-m="1" aria-label="Næste måned">›</button></div>
        <div class="calgrid calwd"><span></span><span>man</span><span>tir</span><span>ons</span><span>tor</span><span>fre</span><span>lør</span><span>søn</span></div>
        <div class="calgrid">${cells}</div>
        <div class="btnrow">${current ? `<button class="btn small" data-none>Ingen deadline</button>` : ""}<button class="btn small" data-today>I dag</button></div></div>`;
    };
    ov.onclick = (e) => {
      const t = e.target;
      if (t === ov || t.closest("[data-x]")) return done(null);
      const m = t.closest("[data-m]"); if (m) { view.setMonth(view.getMonth() + Number(m.dataset.m)); return paint(); }
      const d = t.closest("[data-d]"); if (d) return done(d.dataset.d);
      if (t.closest("[data-none]")) return done("");
      if (t.closest("[data-today]")) return done(ymd(today));
    };
    paint(); document.body.appendChild(ov);
  });
}
const canEditTask = (x) => isBoss() || (x.by && normName(x.by) === normName(MY_NAME));
function taskRow(x) {
  // Den grå linje: kun deadline (og hvem der krydsede af) – hvem/hvornår den blev oprettet, står inde i opgaven
  const parts = [];
  if (x.done) parts.push(`✓ ${esc(x.doneBy || "?")}, ${fmtWhen(x.doneAt)}`);
  if (x.where) parts.push(`📍 ${esc(x.where)}`);
  if (x.deadline && !x.done) parts.push(`<span class="dl${deadlineLate(x) ? " late" : deadlineSoon(x) ? " soon" : ""}">⏰ ${esc(fmtDeadline(x.deadline))}</span>`);
  if (x.isExtra && !x.extraId) parts.push(`<span class="xtag">Ekstraarbejde</span>`);
  if ((x.note || "").trim()) parts.push("📝"); if ((x.photos || []).length) parts.push(`📷 ${x.photos.length}`); if (x.extraId) parts.push("➜ ekstraarbejde");
  const meta = parts.join(" · "), extra = "";
  // Kun firkanten krydser af – teksten åbner opgaven
  return `<div class="mrow trow2${x.done ? " done" : ""}">
    <button class="mbox" data-ttog="${esc(x.id)}" aria-label="${x.done ? "Fjern flueben" : "Kryds af"}"><span>${x.done ? "✓" : ""}</span></button>
    <button class="mtxt topen" data-topen="${esc(x.id)}"><span class="tt">${esc(x.text)}</span>${meta ? `<span class="tmeta">${meta}${extra}</span>` : ""}</button>
    <span class="tchev" aria-hidden="true">›</span></div>`;
}
// Opret ekstraarbejde ud fra en opgave (opgaven bliver stående; sedlen lever sit eget liv)
async function taskToExtra(x, hours = "") {
  const st = await metaGet("materials", {}), d = x.doneAt ? new Date(x.doneAt) : new Date();
  const photos = [];
  for (const pid of x.photos || []) { const p = await getPhoto(pid); if (!p) continue; const np = uid(); await dbPut("photos", { id: np, reg: "extra:", blob: p.blob, created: nowIso() }); photos.push(np); }
  const ex = { id: uid(), kind: "extra", nr: nextExtraNr(st), title: x.text, when: `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`, desc: x.note || "", mats: "", hours,
    photos, by: MY_NAME || "", who: x.doneBy || MY_NAME || "", created: nowIso(), fromTask: x.id };
  await saveMat(ex); x.extraId = ex.id; await saveMat(x);
  return ex;
}
// Lille vindue: "Hvor mange timer?" – svarer med tekst, "" (spring over) eller null (fortryd)
function askHours(title) {
  return new Promise((resolve) => {
    const ov = document.createElement("div"); ov.className = "calov";
    ov.innerHTML = `<div class="calbox"><div class="calhead"><b>Ekstraarbejde</b></div>
      <div class="small muted" style="margin-bottom:8px">${esc(title)}</div>
      <label class="lbl">Hvor mange timer har du brugt?</label>
      <button class="hval hbtn" id="ahIn">Vælg timer</button>
      <div class="btnrow"><button class="btn primary" data-ok>Gem og kryds af</button></div>
      <div class="btnrow"><button class="btn small" data-skip>Ved ikke – udfyld senere</button><button class="btn small" data-no>Fortryd</button></div></div>`;
    let val = 0;
    const done = (v) => { ov.remove(); resolve(v); };
    ov.onclick = (e) => {
      if (e.target.closest("#ahIn")) { pickHours(val || 0, "Timer brugt").then((v) => { if (v === null) return; val = v; const b = $("#ahIn"); b.textContent = v ? hTxt(v) : "Vælg timer"; b.classList.toggle("has", !!v); }); return; }
      if (e.target.closest("[data-ok]")) { if (!val) return $("#ahIn").click(); return done(fmtHr(val)); }
      if (e.target.closest("[data-skip]")) return done("");
      if (e.target.closest("[data-no]") || e.target === ov) return done(null);
    };
    document.body.appendChild(ov);
  });
}
// Kryds af / fjern flueben. Er opgaven ekstraarbejde, spørges om timer, og sedlen oprettes automatisk.
async function toggleTaskDone(x) {
  if (!x.done && x.isExtra && !x.extraId) {
    const h = await askHours(x.text); if (h === null) return false;
    x.done = true; x.doneBy = MY_NAME || ""; x.doneAt = nowIso(); await saveMat(x);
    const ex = await taskToExtra(x, h);
    toast(`Krydset af og lagt i ekstraarbejde nr. ${ex.nr}${h ? "" : " – timer mangler"}`, 3500);
    return true;
  }
  x.done = !x.done;
  if (x.done) { x.doneBy = MY_NAME || ""; x.doneAt = nowIso(); } else { x.doneBy = ""; x.doneAt = ""; }
  await saveMat(x); return true;
}
function bindTaskRows(m, store, rerender) {
  m.querySelectorAll("[data-ttog]").forEach((b) => b.onclick = async () => {
    const x = store[b.dataset.ttog]; if (await toggleTaskDone(x)) rerender();
  });
  m.querySelectorAll("[data-topen]").forEach((b) => b.onclick = () => { taskBack = location.hash.slice(1) || "/opgaver"; go("/opgaver/t/" + encodeURIComponent(b.dataset.topen)); });
}
// Opgaver: Mine · Fælles · Alle i stedet for et kort pr. person
let taskSeg = null;
async function viewTasks(m) {
  const my = renderSeq;
  setTop("Opgaver", syncConfigured() ? "Delt med holdet" : "", false, PLADS.short);
  const store = await metaGet("materials", {});
  if (my !== renderSeq) return;
  const people = peopleOf(store), me = personId(MY_NAME || ""), meIsPerson = people.some((p) => p.id === me);
  if (!taskSeg) taskSeg = meIsPerson ? "mine" : "alle";
  if (taskSeg === "mine" && !meIsPerson) taskSeg = "alle";
  const lists = [...people.map((p) => ({ id: p.id, name: p.name })), { id: SHARED, name: "Fælles" }];
  const openN = (id) => tasksIn(store, id).filter((x) => !x.done).length;
  const segs = [...(meIsPerson ? [["mine", "Mine", openN(me)]] : []), ["faelles", "Fælles", openN(SHARED)], ["alle", "Alle", lists.reduce((n, l) => n + openN(l.id), 0)]];
  const sorted = (id) => tasksIn(store, id).sort((a, b) => (a.done - b.done) || (a.deadline || "9").localeCompare(b.deadline || "9") || a.created.localeCompare(b.created));
  const addList = taskSeg === "mine" ? me : taskSeg === "faelles" ? SHARED : null;
  let h = `<div class="seg" role="tablist">${segs.map(([k, l, n]) => `<button role="tab" class="${taskSeg === k ? "on" : ""}" data-seg="${k}">${l}${n ? ` <i>${n}</i>` : ""}</button>`).join("")}</div>`;
  h += `<button class="btn primary bigadd" id="tAdd">＋ Tilføj opgave</button>`;
  if (taskSeg === "alle") {
    for (const l of lists) {
      const all = sorted(l.id); if (!all.length && l.id !== SHARED) continue;
      h += `<div class="tsec${l.id === me ? " me" : ""}"><button class="thead" data-go="/opgaver/${encodeURIComponent(l.id)}"><b>${esc(l.name)}${l.id === me ? " (dig)" : ""}</b><span class="small muted">${openN(l.id)} åbne · åbn ›</span></button>
        ${all.length ? `<div class="mlist">${all.map(taskRow).join("")}</div>` : `<p class="muted small" style="margin:4px 2px">Ingen opgaver.</p>`}</div>`;
    }
  } else {
    const all = sorted(addList);
    h += all.length ? `<div class="mlist">${all.map(taskRow).join("")}</div>` : `<p class="muted">Ingen opgaver her.</p>`;
    if (taskSeg === "mine" && !isBoss()) h += `<p class="small muted">Morten lægger dine opgaver her. Du kan krydse af, når de er udført.</p>`;
  }
  if (isBoss()) h += `<div class="btnrow" style="margin-top:16px"><button class="btn" id="tPaste">📋 Indsæt opgaver</button><button class="btn" id="tPerson">+ Tilføj person</button></div>`;
  if (syncConfigured()) h += `<p class="small muted" id="syncLine">${esc(syncStatusText())}</p>`;
  m.innerHTML = h;
  bindTaskRows(m, store, () => viewTasks(m));
  m.querySelectorAll("[data-seg]").forEach((b) => b.onclick = () => { taskSeg = b.dataset.seg; viewTasks(m); });
  $("#tAdd").onclick = async () => {
    const def = addList && canAddTo(addList) ? addList : SHARED;
    if (await newTaskDialog(store, lists.filter((l) => canAddTo(l.id)), def)) viewTasks(m);
  };
  const tp = $("#tPaste"); if (tp) tp.onclick = () => go("/opgaver/indsaet");
  const pe = $("#tPerson"); if (pe) pe.onclick = async () => {
    const n = (prompt("Navn på den nye person") || "").trim(); if (!n) return;
    const id = personId(n); if (lists.some((l) => l.id === id)) return toast(`${n} findes allerede`);
    await saveMat({ id, kind: "person", name: n, created: nowIso() }); viewTasks(m);
  };
}
async function viewTaskList(m, list) {
  const my = renderSeq;
  const store = await metaGet("materials", {});
  if (my !== renderSeq) return;
  const name = listName(store, list);
  setTop(name === "Fælles" ? "Fælles opgaver" : `Opgaver – ${name}`, syncConfigured() ? "Delt med holdet" : "");
  const open = openTasks(store, list);
  const done = tasksIn(store, list).filter((x) => x.done).sort((a, b) => (b.doneAt || "").localeCompare(a.doneAt || ""));
  const add = canAddTo(list);
  m.innerHTML = `${add ? `<div class="matadd"><input type="text" id="tText" placeholder="Ny opgave …" enterkeyhint="done" autocomplete="off">
      <button class="btn primary" id="tAdd">Tilføj</button></div>` : `<p class="small muted">Morten lægger opgaverne her. Du kan krydse af, når de er udført.</p>`}
    <h2>Opgaver (${open.length} åbne${done.length ? `, ${done.length} udført` : ""})</h2>
    ${tasksIn(store, list).length ? `<div class="mlist">${tasksIn(store, list).sort((a, b) => a.created.localeCompare(b.created)).map(taskRow).join("")}</div>` : `<p class="muted">Ingen opgaver.</p>`}
    ${done.length && isBoss() ? `<div class="btnrow"><button class="btn small" id="tClear">Ryd udførte (${done.length})</button></div>` : ""}
    ${isBoss() && list !== SHARED && !DEFAULT_PEOPLE.some((n) => personId(n) === list) ? `<div class="btnrow"><button class="btn small danger" id="tRmPerson">Fjern ${esc(name)} fra opgaver</button></div>` : ""}
    ${syncConfigured() ? `<p class="small muted" id="syncLine">${esc(syncStatusText())}</p>` : ""}`;
  const rer = () => viewTaskList(m, list);
  bindTaskRows(m, store, rer);
  if (add) {
    const doAdd = async () => {
      const t = $("#tText").value.trim(); if (!t) return $("#tText").focus();
      await saveMat({ id: uid(), kind: "task", list, text: t, done: false, by: MY_NAME || "", created: nowIso() });
      await rer(); $("#tText").focus();
    };
    $("#tAdd").onclick = doAdd;
    $("#tText").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); doAdd(); } };
  }
  const c = $("#tClear"); if (c) c.onclick = async () => { if (!(await confirmBox(`Slet ${done.length} udførte opgaver?`, "Slet"))) return; for (const x of done) { x.deleted = true; await saveMat(x); } rer(); };
  const rp = $("#tRmPerson"); if (rp) rp.onclick = async () => {
    if (!(await confirmBox(`Fjern ${name}? ${open.length ? `De ${open.length} åbne opgaver flyttes til Fælles.` : ""}`, "Fjern"))) return;
    for (const x of open) { x.list = SHARED; await saveMat(x); }
    await saveMat({ ...(store[list] || { id: list, kind: "person", name, created: nowIso() }), deleted: true }); go("/opgaver");
  };
}
/* ---------- Én opgave: overskrift + evt. beskrivelse og billeder ---------- */
let taskBack = "/opgaver";
async function viewTask(m, id) {
  const my = renderSeq;
  const store = await metaGet("materials", {});
  if (my !== renderSeq) return;
  const x = store[id];
  if (!x || x.deleted) { setTop("Opgave"); m.innerHTML = `<p class="muted">Opgaven findes ikke længere.</p>`; return; }
  x.photos = x.photos || [];
  const edit = canEditTask(x);
  setTop("Opgave", listName(store, x.list));
  const lists = [...peopleOf(store).map((p) => ({ id: p.id, name: p.name })), { id: SHARED, name: "Fælles" }];
  m.innerHTML = `
    ${x.done ? `<div class="tdonebar">✓ Udført – ${esc(x.doneBy || "?")}, ${esc(fmtWhen(x.doneAt))}</div>` : ""}
    <label class="lbl" for="tTitle">Opgave</label>
    ${edit ? `<textarea id="tTitle" class="ttitle big" rows="3">${esc(x.text)}</textarea>` : `<h1 class="ttitle ro">${esc(x.text)}</h1>`}
    <div class="small muted" style="margin:4px 2px 4px">${x.by ? `Lagt ind af ${esc(x.by)} · ` : ""}${fmtWhen(x.created)}</div>
    <label class="lbl" for="tNote">Beskrivelse</label>
    <textarea id="tNote" rows="4" placeholder="Fx hvad der skal bruges, hvem man skal tale med …"${edit ? "" : " readonly"}>${esc(x.note || "")}</textarea>
    <label class="lbl" for="tWhere">Sted</label>
    ${edit ? `<select id="tWhere">${whereOptions(x.where)}</select>` : `<div class="small">${x.where ? `📍 ${esc(x.where)}` : "Ikke angivet"}</div>`}
    <label class="lbl">Deadline</label>
    ${edit ? `<button class="btn dlbtn${deadlineLate(x) ? " late" : ""}" id="tDl">${x.deadline ? `⏰ ${esc(fmtDeadline(x.deadline))} (${esc(parseYmd(x.deadline).toLocaleDateString("da-DK"))}) – tryk for at ændre` : "＋ Vælg deadline (valgfri)"}</button>`
      : `<div class="small">${x.deadline ? `⏰ ${esc(fmtDeadline(x.deadline))} (${esc(parseYmd(x.deadline).toLocaleDateString("da-DK"))})` : "Ingen deadline"}</div>`}
    ${edit && !x.extraId ? `<button class="check ${x.isExtra ? "on" : ""}" id="tIsExtra" style="margin-top:14px"><span class="box">${x.isExtra ? "✓" : ""}</span><span>Det er ekstraarbejde<span class="small muted" style="display:block;font-weight:400">Når den krydses af, spørger appen om timer og lægger den i ekstraarbejde</span></span></button>` : ""}
    <div class="btnrow">${x.extraId && store[x.extraId] && !store[x.extraId].deleted
      ? `<button class="btn" data-go="/ekstra/${encodeURIComponent(x.extraId)}">➜ Overført til ekstraarbejde nr. ${esc(store[x.extraId].nr)} – åbn</button>`
      : `<button class="btn" id="tToExtra">➜ Overfør til ekstraarbejde</button>`}</div>
    <label class="lbl">Billeder (${x.photos.length})</label>
    <div class="thumbs" id="tThumbs"></div>
    <div class="btnrow"><button class="btn yellow" id="tAddPhoto">＋ Billede</button></div>
    <input type="file" id="tFile" accept="image/*" multiple hidden>
    <div id="tBusy" class="small" hidden><span class="spinner"></span> Komprimerer billede …</div>
    ${isBoss() ? `<label class="lbl" for="tList">Liste</label><select id="tList">${lists.map((l) => `<option value="${esc(l.id)}"${l.id === x.list ? " selected" : ""}>${esc(l.name)}</option>`).join("")}</select>` : ""}
    <div class="btnrow" style="margin-top:18px"><button class="btn primary" id="tBack">Færdig</button></div>
    ${edit ? `<div class="btnrow"><button class="btn danger small" id="tDel">Slet opgaven</button></div>` : ""}
    <p class="small muted">Gemmes automatisk${syncConfigured() ? " og deles med holdet" : ""}.</p>`;
  let t = null;
  const save = () => { clearTimeout(t); return saveMat(x); };
  const saveSoon = () => { clearTimeout(t); t = setTimeout(save, 700); };
  const ti = $("#tTitle"); if (ti) ti.oninput = () => { const v = ti.value.replace(/\s+/g, " ").trim(); if (v) { x.text = v; saveSoon(); } };
  $("#tNote").oninput = (e) => { x.note = e.target.value; saveSoon(); };
  const tw = $("#tWhere"); if (tw) tw.onchange = async () => { x.where = tw.value; await save(); };
  const tx = $("#tIsExtra"); if (tx) tx.onclick = async () => { x.isExtra = !x.isExtra; await save(); viewTask(m, id); };
  const dlb = $("#tDl"); if (dlb) dlb.onclick = async () => {
    const v = await pickDate(x.deadline || ""); if (v === null) return;
    x.deadline = v; await save(); viewTask(m, id);
  };
  const te = $("#tToExtra"); if (te) te.onclick = async () => {
    if (!(await confirmBox(`Opret ekstraarbejde ud fra "${x.text}"? Opgaven bliver stående her.`, "Overfør"))) return;
    await save(); const ex = await taskToExtra(x);
    toast(`Overført som ekstraarbejde nr. ${ex.nr} – udfyld timer og materialer`); go("/ekstra/" + encodeURIComponent(ex.id));
  };
  const tl = $("#tList"); if (tl) tl.onchange = async () => { x.list = tl.value; await save(); setTop("Opgave", listName(store, x.list)); toast(`Flyttet til ${listName(store, x.list)}`); };
  const thumbs = async () => {
    const box = $("#tThumbs"); if (!box) return; box.innerHTML = "";
    box.previousElementSibling.textContent = `Billeder (${x.photos.length})`;
    for (const pid of x.photos) {
      const p = await getPhoto(pid); const b = document.createElement("button");
      if (!p) { b.innerHTML = `<span class="small muted">Billedet hentes, når der er dækning</span>`; box.appendChild(b); continue; }
      const url = URL.createObjectURL(p.blob); b.innerHTML = `<img src="${url}" alt="Billede">`;
      b.onclick = () => openPhoto(pid, url, async () => { x.photos = x.photos.filter((q) => q !== pid); await dbDel("photos", pid); await save(); thumbs(); });
      box.appendChild(b);
    }
  };
  thumbs();
  $("#tAddPhoto").onclick = () => $("#tFile").click();
  $("#tFile").onchange = (e) => addPhotoFiles(e, "#tBusy", async (blob) => { const pid = uid(); await dbPut("photos", { id: pid, reg: "task:" + x.id, blob, created: nowIso() }); x.photos.push(pid); await save(); await thumbs(); });
  $("#tBack").onclick = async () => { await save(); location.replace("#" + taskBack); };
  const del = $("#tDel"); if (del) del.onclick = async () => {
    if (!(await confirmBox(`Slet opgaven "${x.text}"?`, "Slet"))) return;
    x.deleted = true; await save(); location.replace("#" + taskBack);
  };
}
/* Indsæt opgaver: linjer som "Tommy: hjælp Daniel i kælderen". En linje med kun "Tommy:" gælder for linjerne under. */
function parseTaskText(text, people) {
  const byNorm = new Map(people.map((p) => [normName(p.name), p]));
  const shared = new Set(["faelles", "fælles", "alle", "faelleslisten", "fælleslisten"]);
  const items = []; let cur = null;
  for (let raw of String(text).split(/\r?\n/)) {
    const clean = raw.replace(/\*\*|__|`/g, "");
    const bullet = /^\s*(?:[-•*–·]|\d+[.)])\s+/.test(clean);
    let line = clean.replace(/^\s*(?:[-•*–·]|\d+[.)])\s+/, "").trim();
    if (!line) continue;
    if (!bullet) cur = null; // en overskrift ("Daniel:") gælder kun for punkt-linjerne lige under den
    const mm = line.match(/^([A-Za-zÆØÅæøåÉé .'-]{2,30}?)\s*:\s*(.*)$/);
    if (mm && mm[1].trim().split(/\s+/).length <= 3) {
      const n = mm[1].trim(), key = normName(n);
      const target = shared.has(key) ? { list: SHARED, name: "Fælles" } : byNorm.get(key) ? { list: byNorm.get(key).id, name: byNorm.get(key).name } : { list: personId(n), name: n[0].toUpperCase() + n.slice(1), isNew: true };
      if (!mm[2].trim()) { cur = target; continue; }
      items.push({ ...target, text: mm[2].trim() }); continue;
    }
    items.push({ ...(cur || { list: SHARED, name: "Fælles" }), text: line });
  }
  return items;
}
async function viewTaskPaste(m) {
  const my = renderSeq;
  setTop("Indsæt opgaver", "Fx kopieret fra Claude");
  const store = await metaGet("materials", {});
  if (my !== renderSeq) return;
  const people = peopleOf(store);
  m.innerHTML = `<div class="card small">Én opgave pr. linje, med navnet foran: <b>Tommy: hjælp Daniel i kælderen</b>. Linjer uden navn lægges på Fælles.</div>
    <div class="btnrow"><button class="btn" id="tpClip">📋 Sæt ind fra udklipsholder</button></div>
    <textarea id="tpText" rows="7" placeholder="Tommy: Hjælp Daniel i kælderen&#10;Stephan: Lav dørtelefon hos beboer i B1&#10;Morten: Lav SKS-test i blok K"></textarea>
    <div id="tpPrev"></div>
    <div class="btnrow"><button class="btn primary" id="tpAdd" disabled>Tilføj</button></div>`;
  const prev = () => {
    const items = parseTaskText($("#tpText").value, people);
    const groups = new Map(); for (const it of items) { if (!groups.has(it.list)) groups.set(it.list, { ...it, tasks: [] }); groups.get(it.list).tasks.push(it.text); }
    $("#tpPrev").innerHTML = items.length ? [...groups.values()].map((g) => `<div class="card"><b>${esc(g.name)}</b>${g.isNew ? ` <span class="badge b-afv">ny person</span>` : ""}
      ${g.tasks.map((t) => `<div class="matline">• ${esc(t)}</div>`).join("")}</div>`).join("") : "";
    $("#tpAdd").disabled = !items.length;
    $("#tpAdd").textContent = items.length ? `Tilføj ${items.length} opgave${items.length > 1 ? "r" : ""}` : "Tilføj";
    return items;
  };
  $("#tpText").oninput = prev;
  $("#tpClip").onclick = async () => {
    try { const t = await navigator.clipboard.readText(); if (!t) return toast("Udklipsholderen er tom"); $("#tpText").value = t; prev(); }
    catch { toast("Tryk i feltet og vælg Sæt ind"); $("#tpText").focus(); }
  };
  $("#tpAdd").onclick = async () => {
    const items = prev(); if (!items.length) return;
    const now = nowIso();
    for (const it of items) if (it.isNew && !store[it.list]) { await saveMat({ id: it.list, kind: "person", name: it.name, created: now }); store[it.list] = { id: it.list }; }
    for (const it of items) await saveMat({ id: uid(), kind: "task", list: it.list, text: it.text, done: false, by: MY_NAME || "", created: nowIso() });
    toast(`${items.length} opgave${items.length > 1 ? "r" : ""} tilføjet`);
    go("/opgaver");
  };
}

async function backupNudge() {
  if (!REGS.size || (syncConfigured() && SESSION)) return "";
  const last = await metaGet("lastBackup", null);
  const days = last ? (Date.now() - new Date(last)) / 864e5 : 999;
  if (days < 7) return "";
  return `<div style="margin-top:8px">⚠️ ${last ? `Sidste backup: ${fmtDate(last)}.` : "Der er ikke taget backup endnu."} Tag en backup under Menu, så data også findes uden for telefonen.</div>`;
}

/* ---------------- Opgang ---------------- */
// Opgang som et snit gennem bygningen: tag øverst, kælder nederst, en knap pr. bolig på hver etage
async function viewOpgang(m, opgId) {
  const o = OPG.get(opgId);
  setTop(opgLabel(opgId), "Vælg bolig", true, `${PLADS.short} › Bygning ${o.b}`);
  addRecent("o", opgId);
  let h = `<div class="btnrow"><button class="btn small" data-go="/ov/${encodeURIComponent(opgId)}">Overblik</button>
    <button class="btn small" data-draw="${ovImg(o.b)}" data-dtitle="Oversigtsplan ${o.b}">Oversigtsplan</button></div><div class="snit">`;
  for (const f of [...o.floors].reverse()) {
    const pl = plansFor(opgId, f);
    const all = unitsOn(opgId, f).filter((u) => primaryFloor(u) === f), us = all.filter((u) => u.real), fael = all.filter((u) => !u.real);
    const label = (u) => { const n = unitName(u); return n.length <= 3 ? "Bolig" : n; };
    // Etager uden boliger, uden tegning og uden registreringer (fx kælder i K1/K3) vises ikke
    if (!us.length && !pl.length && !fael.some((u) => regsOf(u.id).length) && !(f === "Tag" && TAG[opgId])) continue;
    const faelBtn = fael.map((u) => { const s = stats(regsOf(u.id)); return `<button class="eplan efael" data-go="/u/${encodeURIComponent(u.id)}"><span>Trappe</span>${s.dev ? `<span class="bafv">${s.dev}</span>` : ""}</button>`; }).join("");
    const cols = Math.min(Math.max(us.length, 1), 3);
    h += `<section class="etage"><div class="ehead">
        <button class="ename" data-go="/o/${encodeURIComponent(opgId)}/e/${encodeURIComponent(f)}">${esc(f)}<span class="chev">›</span></button>
        <span class="eplans">${faelBtn}${pl.map((p) => drawBtn("eplan", `${planIcon(p)}<span>${p.k === "brand" ? "Brand" : p.k === "faelles" ? "Fælles" : "Plan"}</span>`, planDraw(p), { opg: opgId, floor: f })).join("")}</span></div>`;
    if (us.length) h += `<div class="ebolig" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${us.map((u) => { const s = stats(regsOf(u.id));
        return `<button class="bolig" data-go="/u/${encodeURIComponent(u.id)}"><span class="bn">${esc(label(u))}</span>${s.dev ? `<span class="bafv">${s.dev}</span>` : ""}</button>`; }).join("")}</div>`;
    else h += `<div class="small muted enone">${f === "Tag" && TAG[opgId] ? "Har tagnoter" : "Ingen boliger"}</div>`;
    h += `</section>`;
  }
  h += `</div><p class="small muted">Rødt tal = antal afvigelser. Tryk på etagens navn for etageplan og alle detaljer.</p>${ksCardHtml(o.b)}${tagNoteHtml(opgId)}`;
  m.innerHTML = h;
  bindTagNote(opgId);
}
function tagNoteHtml(opgId) {
  return `<label class="lbl" for="tagNote">Noter om tag – ${esc(opgId)}</label>
    <textarea id="tagNote" rows="4" placeholder="Fx gennemføringer, rør til solceller, ventilation …">${esc(TAG[opgId] || "")}</textarea>
    <div class="small muted" id="tagSaved">Gemmes automatisk</div>`;
}
function bindTagNote(opgId) {
  const t = $("#tagNote"); if (!t) return;
  let tm;
  t.oninput = () => { clearTimeout(tm); tm = setTimeout(async () => { TAG[opgId] = t.value; await metaSet("tag", TAG); markMetaDirty("tag:" + opgId); $("#tagSaved").textContent = "Gemt " + new Date().toLocaleTimeString("da-DK"); }, 400); };
}

/* ---------------- Etage ---------------- */
async function viewFloor(m, opgId, floor) {
  setTop(floor, "Vælg bolig", true, `${OPG.get(opgId)?.b || ""} › ${opgId}`);
  lastFloor[opgId] = floor;
  const us = unitsOn(opgId, floor);
  const pl = plansFor(opgId, floor);
  let h = pl.length
    ? `<div class="list" style="margin-bottom:14px">${pl.map((p) => drawBtn("btn", `${planIcon(p)} ${esc(p.s)}`, planDraw(p), { opg: opgId, floor })).join("")}</div>`
    : `<p class="small muted">Ingen etageplan for denne etage i appen endnu.</p>`;
  h += `<div class="list">`;
  for (const u of us) {
    const s = stats(regsOf(u.id));
    const span = u.f.length > 1 && primaryFloor(u) !== floor ? ` · (registreres samlet, start ${primaryFloor(u)})` : "";
    h += `<button class="row" data-go="/u/${encodeURIComponent(u.id)}">
      <div class="main"><div class="name">${esc(unitName(u))} ${u.erhverv ? `<span class="badge">erhverv</span>` : isProposed(u) ? `<span class="badge b-prop">foreslået</span>` : ""}</div>
      <div class="sub">${u.real ? `Side ${esc(u.id)} · ${esc(u.k)}${span}` : "Uden boligtegning"}</div></div>
      ${s.dev ? `<span class="badge b-afv">${s.dev} afv.</span>` : ""}<span class="chev">›</span></button>`;
  }
  h += `</div>`;
  if (floor === "Tag") h += tagNoteHtml(opgId);
  m.innerHTML = h;
  if (floor === "Tag") bindTagNote(opgId);
}

/* ---------------- Bolig ---------------- */
async function viewUnit(m, unitId) {
  const u = UNITS.get(unitId);
  setTop(unitName(u), u.real ? `Side ${u.id} · ${u.k}` : "", true, `${u.b} › ${u.o} › ${u.f.join(", ")}`);
  if (u.real) addRecent("u", unitId);
  const regs = regsOf(unitId);
  let h = `<div class="btnrow"><button class="btn primary" data-go="/d/new/${encodeURIComponent(unitId)}">＋ Ny registrering</button></div>
    ${drawBtn("uthumb", `<canvas id="uThumb"></canvas><span class="uthumbtxt">Tryk for stor tegning · zoom og mål</span>`, unitDraw(u), { unit: u.id })}${elUnitHtml(u)}`;
  if (u.erhverv) h += `<div class="card small">Boligen er udgået i den nye revision af tegningerne (N930 rev. 1). Arealet er nu erhverv – tegningen herover er erhvervstegningen (N932 side K3-13).</div>`;
  if (u.real) {
    h += `<div class="card"><div><b>Navn:</b> ${esc(unitName(u))} ${isProposed(u) ? `<span class="badge b-prop">foreslået</span>` : ""}</div>
      <div class="small muted">Tegningen viser ikke tv./th. – tjek på stedet og ret navnet hvis det er forkert.</div>
      <div class="btnrow"><button class="btn small" id="uRename">Ret navn</button>${isProposed(u) ? `<button class="btn small" id="uConfirm">Navnet er rigtigt</button>` : ""}</div>
      <div id="renameBox" hidden><input type="text" id="uName" value="${esc(unitName(u))}" autocomplete="off">
      <div class="btnrow"><button class="btn primary small" id="uSave">Gem navn</button><button class="btn small" id="uReset">Brug forslag (${esc(u.n)})</button></div></div></div>`;
  }
  if (u.f.includes("Tag")) h += tagNoteHtml(u.o);
  h += `<h2>Dalux KS</h2><div class="kschips">${KS_POINTS.flatMap((p) => (p.sub || [null]).map((sub) => { const n = regs.filter((r) => r.ks && r.ksp === p.c && (!sub || r.kss === sub)).length;
    return `<button class="kschip${n ? " on" : ""}" data-ksnew="${p.c}${sub ? ":" + sub : ""}"><b>${p.c}</b><span>${esc(sub ? "Gennemføring, " + sub : p.n)}</span><i>${n ? `✓ ${n}` : "＋"}</i></button>`; })).join("")}</div>
    <div class="small muted">Tryk på et punkt for at tage KS-billeder til Dalux her.</div>`;
  h += `<h2>Registreringer (${regs.length})</h2>`;
  if (!regs.length) h += `<p class="muted">Ingen registreringer endnu.</p>`;
  h += `<div class="list">`;
  regs.forEach((r, i) => {
    h += `<button class="row" data-go="/d/${encodeURIComponent(r.id)}"><div class="main">
      <div class="name">Registrering ${i + 1} · ${esc(r.ks && r.ksp && !r.types.length ? ksName(r.ksp, r.kss) : typeLabel(r))}</div>
      <div class="sub">${esc(r.room || "Intet rum angivet")} · ${r.photos.length} billede${r.photos.length === 1 ? "" : "r"}${r.by ? ` · ${esc(r.by)}` : ""}</div>
      <div>${r.devBox ? `<span class="badge b-afv">Afv. dåse</span>` : ""}${r.devPipe ? `<span class="badge b-afv">Afv. rør/udsp.</span>` : ""}${r.devOther ? `<span class="badge b-afv">Anden afv.</span>` : ""}${r.ks ? `<span class="badge b-fixed">KS ${esc(r.ksp || "")}${r.kss ? " " + esc(r.kss) : ""}</span>` : ""}${r.fixed ? `<span class="badge b-fixed">✓ Udbedret</span>` : ""}${daluxBadge(r)}</div>
      </div><span class="chev">›</span></button>`;
  });
  h += `</div>`;
  m.innerHTML = h;
  m.querySelectorAll("[data-ksnew]").forEach((b) => b.onclick = () => { ksPreset = b.dataset.ksnew; draft = null; go("/d/new/" + encodeURIComponent(unitId)); });
  paintUnitThumb(unitDraw(u).src);
  if (u.real && EL[u.id] && EL[u.id].pub) elThumb($("#elThumb"), elSrc(u.id, "pub"));
  if (u.f.includes("Tag")) bindTagNote(u.o);
  if (u.real) {
    $("#uRename").onclick = () => { $("#renameBox").hidden = false; $("#uName").focus(); };
    const c = $("#uConfirm"); if (c) c.onclick = async () => { CONFIRMED[u.id] = true; await metaSet("confirmed", CONFIRMED); markMetaDirty("conf:" + u.id); render(); };
    $("#uSave").onclick = async () => {
      const v = $("#uName").value.trim();
      if (!v) return toast("Skriv et navn");
      if (v === u.n) { delete NAMES[u.id]; CONFIRMED[u.id] = true; } else NAMES[u.id] = v;
      await metaSet("names", NAMES); await metaSet("confirmed", CONFIRMED); markMetaDirty("name:" + u.id); markMetaDirty("conf:" + u.id); toast("Navn gemt"); render();
    };
    $("#uReset").onclick = async () => { delete NAMES[u.id]; delete CONFIRMED[u.id]; await metaSet("names", NAMES); await metaSet("confirmed", CONFIRMED); markMetaDirty("name:" + u.id); markMetaDirty("conf:" + u.id); render(); };
  }
}

// Lille udgave af boligtegningen på boligsiden (kun selve planen, uden titelfelt)
async function paintUnitThumb(src) {
  const c = $("#uThumb"); if (!c) return;
  const img = new Image(); img.src = src;
  try { await img.decode(); } catch { c.parentElement.querySelector(".uthumbtxt").textContent = "📐 Tegning – tryk for at åbne"; c.remove(); return; }
  if (!c.isConnected) return;
  const f = window.SP2_FIT && window.SP2_FIT[src.split("/").pop().replace(".png", "")];
  const w = img.naturalWidth, h = img.naturalHeight;
  const [sx, sy, sw, sh] = f ? [f[0] * w, f[1] * h, (f[2] - f[0]) * w, (f[3] - f[1]) * h] : [0, 0, w, h];
  const cw = c.parentElement.clientWidth || 360, dpr = Math.min(window.devicePixelRatio || 1, 3);
  const ch = Math.min(cw * sh / sw, 520);
  const k = Math.min(cw / sw, ch / sh);
  c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); c.style.height = ch + "px";
  // nedskaler i trin for skarp linjegrafik
  let srcCv = img, ssx = sx, ssy = sy, ssw = sw, ssh = sh;
  while (ssw / 2 > sw * k * dpr * 1.2) {
    const t = document.createElement("canvas"); t.width = Math.round(ssw / 2); t.height = Math.round(ssh / 2);
    const tx = t.getContext("2d"); tx.imageSmoothingQuality = "high"; tx.drawImage(srcCv, ssx, ssy, ssw, ssh, 0, 0, t.width, t.height);
    srcCv = t; ssx = 0; ssy = 0; ssw = t.width; ssh = t.height;
  }
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingQuality = "high";
  const dw = sw * k * dpr, dh = sh * k * dpr;
  x.drawImage(srcCv, ssx, ssy, ssw, ssh, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
}

/* ---------------- Dåse (registrering) ---------------- */
let draft = null; // registrering under redigering
function blankReg(unitId) {
  const u = UNITS.get(unitId);
  return { id: uid(), unit: unitId, opg: u.o, floor: u.f[0], type: "", types: [], typeOther: "", room: "", devBox: false, devBoxNote: "", devPipe: false, devPipeNote: "", devOther: false, devOtherNote: "", ks: false, ksp: "", ksNote: "", photos: [], by: MY_NAME || "", created: nowIso(), updated: nowIso(), saved: false };
}
const regHasContent = (r) => r.ks || (r.ksNote || "").trim() || r.types.length || r.room.trim() || r.devBox || r.devPipe || r.devOther || r.devBoxNote.trim() || r.devPipeNote.trim() || r.devOtherNote.trim() || r.photos.length;
async function saveDraft() {
  if (!draft) return;
  if (!draft.saved && !regHasContent(draft)) return;
  draft.updated = nowIso(); draft.saved = true;
  draft.type = draft.types.join(", "); // læsbar tekst til ældre versioner/backup
  const copy = { ...draft, photos: [...draft.photos], types: [...draft.types], dirty: true };
  REGS.set(copy.id, copy);
  await dbPut("regs", copy);
  syncSoon();
  const p = parseRoute();
  if (p[0] === "d" && p[1] === "new") history.replaceState(null, "", "#/d/" + encodeURIComponent(draft.id));
}
let saveT;
function saveSoon() { clearTimeout(saveT); saveT = setTimeout(saveDraft, 300); }

async function viewReg(m, idOrNew, unitArg) {
  if (idOrNew === "new") {
    if (!UNITS.has(unitArg)) return go("/");
    if (!draft || draft.unit !== unitArg || draft.saved || ksPreset) draft = blankReg(unitArg);
    if (ksPreset) { const [c, sub] = ksPreset.split(":"); draft.ks = true; draft.ksp = c; draft.kss = sub || ""; ksPreset = null; }
  } else {
    const r = REGS.get(idOrNew);
    if (!r) { m.innerHTML = `<div class="card">Registreringen findes ikke (måske slettet).</div>`; return; }
    if (!draft || draft.id !== r.id) { normReg(r); draft = { ...r, photos: [...r.photos], types: [...r.types] }; }
  }
  const r = draft, u = UNITS.get(r.unit);
  const idx = regsOf(u.id).findIndex((x) => x.id === r.id);
  setTop(`${u.o} · ${unitName(u)}`, idx >= 0 ? `Registrering ${idx + 1}` : "Ny registrering");
  const rooms = [...new Set(["Alle rum", ...u.r, ...DEFAULT_ROOMS, ...regsOf(u.id).map((x) => x.room).filter(Boolean)])];
  const dst = r.saved ? daluxState(r) : "new";
  // KS-tilstand: KS-registreringer uden afvigelse/type viser kun KS, rum og billeder (resten bag en knap)
  const ksMode = !!r.ks && !isDev(r) && !r.types.length;
  const ksBlock = `<div class="devblock ksblock">${checkHtml("ks", "", !!r.ks)}
      <div class="kspick" id="ksPick" ${r.ks ? "" : "hidden"}>${KS_POINTS.flatMap((p) => (p.sub || [null]).map((sub) => { const k = p.c + (sub ? ":" + sub : "");
        return `<button class="chip ${ksKey(r) === k ? "on" : ""}" data-ksp="${k}">${p.c} ${esc(sub ? "Gennemføring, " + sub : p.n)}</button>`; })).join("")}</div>
      <textarea id="fKsNote" placeholder="Kort tekst til Dalux (valgfri) – fx hvad billederne viser">${esc(r.ksNote || "")}</textarea></div>`;
  m.innerHTML = `
    ${dst !== "new" ? `<button class="dlxbar ${dst}" id="bDalux">${dst === "done" ? `✓ Oprettet i Dalux ${fmtWhen(r.dalux.at)}${r.dalux.by ? " af " + esc(r.dalux.by) : ""}` : `⚠ Ændret efter den blev oprettet i Dalux – ret manglen dér`}<span class="small"> · tryk for at ændre</span></button>` : ""}
    ${ksMode ? `<label class="lbl">Dalux KS</label>${ksBlock}` : ""}
    <div id="regTypeWrap" ${ksMode ? "hidden" : ""}>
    <label class="lbl">Type <span class="small muted">(vælg en eller flere)</span></label>
    <div class="types">${TYPES.map((t) => `<button class="typebtn ${r.types.includes(t) ? "on" : ""}" data-type="${t}">${t}</button>`).join("")}</div>
    <div id="otherBox" ${r.types.includes("Andet") ? "" : "hidden"}><label class="lbl" for="fOther">Hvilken type?</label>
      <input type="text" id="fOther" value="${esc(r.typeOther)}" autocomplete="off"></div></div>
    <label class="lbl" for="fRoom">Rum</label>
    <input type="text" id="fRoom" value="${esc(r.room)}" placeholder="Fx Køkken/alrum" autocomplete="off">
    <div class="chips">${rooms.map((x) => `<button class="chip ${r.room === x ? "on" : ""}" data-room="${esc(x)}">${esc(x)}</button>`).join("")}</div>

    <div id="regDevWrap" ${ksMode ? "hidden" : ""}>
    <label class="lbl">Kontrol</label>
    <div class="devblock">${checkHtml("devBox", "Afvigelse dåse", r.devBox)}
      <textarea id="fBoxNote" placeholder="Note om dåsen">${esc(r.devBoxNote)}</textarea></div>
    <div class="devblock">${checkHtml("devPipe", CHECKS.devPipe, r.devPipe)}
      <textarea id="fPipeNote" placeholder="Note om rør/udsparing">${esc(r.devPipeNote)}</textarea></div>
    <div class="devblock">${checkHtml("devOther", CHECKS.devOther, r.devOther)}
      <textarea id="fOtherNote" placeholder="Note om anden afvigelse">${esc(r.devOtherNote)}</textarea></div>
    ${ksMode ? "" : ksBlock}
    <div id="fFixedWrap" ${isDev(r) ? "" : "hidden"}><button class="check fixbtn${r.fixed ? " on" : ""}" id="fFixed"><span class="box">${r.fixed ? "✓" : ""}</span><span>Udbedret${r.fixed ? `<span class="small muted" style="display:block;font-weight:400">${esc(r.fixed.by || "")} · ${esc(fmtWhen(r.fixed.at))}</span>` : `<span class="small muted" style="display:block;font-weight:400">Kryds af, når afvigelsen er rettet</span>`}</span></button></div></div>
    ${ksMode ? `<div class="btnrow"><button class="btn small" id="bShowDev">Vis type og afvigelser</button></div>` : ""}

    <label class="lbl">Billeder (${r.photos.length})</label>
    <div class="thumbs" id="thumbs"></div>
    <div class="btnrow">
      <button class="btn yellow" id="bPhoto">＋ Billede</button>
      ${drawBtn("btn", "📐 Tegning", unitDraw(u), { unit: u.id })}
    </div>
    <input type="file" id="fFile" accept="image/*" multiple hidden>
    <div id="photoBusy" class="small" hidden><span class="spinner"></span> Komprimerer billede …</div>

    <div class="btnrow" style="margin-top:22px"><button class="btn primary" id="bDone">Færdig</button></div>
    <div class="btnrow"><button class="btn" id="bNext">Gem og ny registrering</button></div>
    <div class="btnrow"><button class="btn danger small" id="bDel">Slet denne registrering</button></div>
    <p class="small muted">Alt gemmes automatisk på telefonen.</p>`;
  renderThumbs();

  m.querySelectorAll("[data-type]").forEach((b) => b.onclick = () => {
    const t = b.dataset.type;
    r.types = r.types.includes(t) ? r.types.filter((x) => x !== t) : TYPES.filter((x) => x === t || r.types.includes(x));
    b.classList.toggle("on", r.types.includes(t));
    $("#otherBox").hidden = !r.types.includes("Andet");
    if (t === "Andet" && r.types.includes("Andet")) $("#fOther").focus();
    saveSoon();
  });
  $("#fOther").oninput = (e) => { r.typeOther = e.target.value; saveSoon(); };
  $("#fRoom").oninput = (e) => { r.room = e.target.value; m.querySelectorAll("[data-room]").forEach((x) => x.classList.toggle("on", x.dataset.room === r.room)); saveSoon(); };
  m.querySelectorAll("[data-room]").forEach((b) => b.onclick = () => { r.room = b.dataset.room; $("#fRoom").value = r.room; m.querySelectorAll("[data-room]").forEach((x) => x.classList.toggle("on", x === b)); saveSoon(); });
  viewRegRebindChecks(m, r);
  $("#fBoxNote").oninput = (e) => { r.devBoxNote = e.target.value; saveSoon(); };
  $("#fPipeNote").oninput = (e) => { r.devPipeNote = e.target.value; saveSoon(); };
  $("#fOtherNote").oninput = (e) => { r.devOtherNote = e.target.value; saveSoon(); };
  $("#fKsNote").oninput = (e) => { r.ksNote = e.target.value; saveSoon(); };
  m.querySelectorAll("[data-ksp]").forEach((b) => b.onclick = () => {
    const [c, sub] = ksKey(r) === b.dataset.ksp ? ["", ""] : b.dataset.ksp.split(":"); r.ksp = c; r.kss = sub || ""; haptic();
    m.querySelectorAll("[data-ksp]").forEach((x) => x.classList.toggle("on", x.dataset.ksp === ksKey(r))); saveSoon();
  });
  const bd = $("#bDalux"); if (bd) bd.onclick = async () => {
    const v = await dialog(daluxState(r) === "changed" ? "Registreringen er ændret, efter den blev oprettet i Dalux." : "Registreringen er markeret som oprettet i Dalux.",
      [...(daluxState(r) === "changed" ? [{ label: "Er rettet i Dalux – markér igen", value: "re", cls: "primary" }] : []), { label: "Fjern Dalux-markering", value: "off" }, { label: "Annullér", value: null }]);
    if (!v) return;
    await saveDraft(); await setDalux(REGS.get(r.id), v === "re"); syncSoon(); render();
  };
  const sd = $("#bShowDev"); if (sd) sd.onclick = () => { $("#regTypeWrap").hidden = false; $("#regDevWrap").hidden = false; sd.parentElement.remove(); };
  $("#bPhoto").onclick = () => $("#fFile").click();
  $("#fFile").onchange = (e) => addPhotoFiles(e, "#photoBusy", async (blob) => { const pid = uid(); await dbPut("photos", { id: pid, reg: r.id, blob, created: nowIso() }); r.photos.push(pid); await saveDraft(); renderThumbs(); });
  $("#bDone").onclick = async () => { await saveDraft(); const uidd = r.unit; draft = null; go("/u/" + encodeURIComponent(uidd)); };
  $("#bNext").onclick = async () => {
    if (!regHasContent(r)) return toast("Udfyld mindst type, rum eller billede");
    await saveDraft(); const uidd = r.unit; draft = blankReg(uidd);
    history.replaceState(null, "", "#/d/new/" + encodeURIComponent(uidd)); render(); toast("Gemt – klar til næste registrering");
  };
  $("#bDel").onclick = async () => {
    if (!(await confirmBox("Slet denne registrering og dens billeder?", "Slet registrering"))) return;
    if (REGS.has(r.id)) { for (const pid of r.photos) await dbDel("photos", pid); await dbDel("regs", r.id); REGS.delete(r.id); if (syncConfigured()) await markRegDeleted(r.id); }
    const uidd = r.unit; draft = null; toast("Registrering slettet");
    go("/u/" + encodeURIComponent(uidd));
  };
}
function checkHtml(key, label, on) {
  if (key === "ks") return `<button class="check ks ${on ? "on" : ""}" data-check="ks"><span class="box">${on ? "✓" : ""}</span>Dalux KS<span class="state">${on ? "KS" : ""}</span></button>`;
  return `<button class="check ${on ? "on" : ""}" data-check="${key}"><span class="box">${on ? "✓" : ""}</span>${label}<span class="state">${on ? "AFVIGELSE" : "OK"}</span></button>`;
}
function viewRegRebindChecks(m, r) {
  m.querySelectorAll("[data-check]").forEach((b) => b.onclick = () => {
    const k = b.dataset.check; r[k] = !r[k];
    b.outerHTML = checkHtml(k, CHECKS[k] || "", r[k]);
    viewRegRebindChecks(m, r); saveSoon();
    const fw = $("#fFixedWrap"); if (fw) fw.hidden = !isDev(r);
    const kp = $("#ksPick"); if (kp) kp.hidden = !r.ks;
  });
  const fx = $("#fFixed"); if (fx) fx.onclick = () => {
    r.fixed = r.fixed ? null : { by: MY_NAME || "", at: nowIso() };
    fx.classList.toggle("on", !!r.fixed); fx.querySelector(".box").textContent = r.fixed ? "✓" : "";
    fx.querySelector(".small").textContent = r.fixed ? `${r.fixed.by} · ${fmtWhen(r.fixed.at)}` : "Kryds af, når afvigelsen er rettet";
    saveSoon();
  };
}
const thumbUrls = [];
async function renderThumbs() {
  const box = $("#thumbs"); if (!box || !draft) return;
  thumbUrls.splice(0).forEach(URL.revokeObjectURL);
  box.innerHTML = "";
  for (const pid of draft.photos) {
    const p = await getPhoto(pid);
    if (!p) { const b = document.createElement("button"); b.innerHTML = `<span class="small muted">Billedet hentes, når der er dækning</span>`; box.appendChild(b); continue; }
    const url = URL.createObjectURL(p.blob); thumbUrls.push(url);
    const b = document.createElement("button");
    b.innerHTML = `<img src="${url}" alt="Billede">`;
    b.onclick = () => openPhoto(pid, url);
    box.appendChild(b);
  }
  const l = box.previousElementSibling; if (l) l.textContent = `Billeder (${draft.photos.length})`;
}
function openPhoto(pid, url, onDelete) {
  const v = $("#photoView"); $("#pvImg").src = url; v.hidden = false;
  $("#pvDelete").hidden = onDelete === null; // null = må ikke slette (fx andres ekstraarbejde)
  $("#pvClose").onclick = () => (v.hidden = true);
  $("#pvDelete").onclick = async () => {
    if (!(await confirmBox("Slet dette billede?", "Slet billede"))) return;
    if (onDelete) { await onDelete(); v.hidden = true; return; }
    draft.photos = draft.photos.filter((x) => x !== pid);
    await dbDel("photos", pid); await saveDraft(); v.hidden = true; renderThumbs();
  };
}

/* Komprimering: længste side max 1600 px, JPEG kvalitet 0,7 (typisk 150–350 kB) */
async function compressImage(file, maxSide = 1600, q = 0.7) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    let w = img.naturalWidth, h = img.naturalHeight;
    const k = Math.min(1, maxSide / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, w, h);
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", q));
    c.width = c.height = 0;
    if (!blob) throw new Error("Billedet kunne ikke komprimeres");
    return blob;
  } finally { URL.revokeObjectURL(url); }
}

/* ---------------- Overblik ---------------- */
async function viewOverview(m, opgId) {
  if (opgId && OPG.has(opgId)) {
    const o = OPG.get(opgId);
    setTop(`Overblik ${opgId}`, "Pr. etage og bolig");
    let h = "";
    for (const f of o.floors) {
      const all = unitsOn(opgId, f).filter((u) => primaryFloor(u) === f), us = all.filter((u) => u.real), fael = all.filter((u) => !u.real);
    const label = (u) => { const n = unitName(u); return n.length <= 3 ? "Bolig" : n; };
    // Etager uden boliger, uden tegning og uden registreringer (fx kælder i K1/K3) vises ikke
    if (!us.length && !pl.length && !fael.some((u) => regsOf(u.id).length) && !(f === "Tag" && TAG[opgId])) continue;
    const faelBtn = fael.map((u) => { const s = stats(regsOf(u.id)); return `<button class="eplan efael" data-go="/u/${encodeURIComponent(u.id)}"><span>Trappe</span>${s.dev ? `<span class="bafv">${s.dev}</span>` : ""}</button>`; }).join("");
      const s = statsUnits(us);
      h += `<h3>${esc(f)} – ${s.n} registreringer${s.dev ? `, <span class="badge b-afv">${s.dev} afv.</span>` : ""}</h3>
        <div class="tablewrap"><table class="sumtable"><tr><th>Bolig</th><th>Reg.</th><th>Afv.</th><th>Typer</th></tr>`;
      for (const u of us) {
        const regs = regsOf(u.id), su = stats(regs);
        const types = {}; regs.forEach((r) => typeParts(r).forEach((t) => { types[t] = (types[t] || 0) + 1; }));
        h += `<tr data-go="/u/${encodeURIComponent(u.id)}"><td><b>${esc(unitName(u))}</b>${isProposed(u) ? " <span class='badge b-prop'>foreslået</span>" : ""}<div class="small muted">${u.real ? "Side " + esc(u.id) : ""}</div></td>
          <td class="n">${su.n || "–"}</td><td class="n">${su.dev ? `<span class="badge b-afv">${su.dev}</span>` : "–"}</td>
          <td class="small">${Object.entries(types).map(([t, n]) => `${esc(t)} ${n}`).join(", ")}</td></tr>`;
      }
      h += `</table></div>`;
    }
    h += tagNoteHtml(opgId);
    m.innerHTML = h; bindTagNote(opgId);
    return;
  }
  setTop("Overblik", "Alle opgange");
  let h = `<p class="small muted">Tryk på en opgang for detaljer.</p><div class="tablewrap"><table class="sumtable"><tr><th>Opgang</th>${FLOOR_ORDER.map((f) => `<th>${FLOOR_SHORT[f]}</th>`).join("")}<th>I alt</th></tr>`;
  for (const o of OPG.values()) {
    let tot = { n: 0, dev: 0 };
    h += `<tr data-go="/ov/${encodeURIComponent(o.id)}"><td><b>${esc(o.id)}</b></td>`;
    for (const f of FLOOR_ORDER) {
      if (!o.floors.includes(f)) { h += `<td class="n muted">·</td>`; continue; }
      const s = statsUnits(unitsOn(o.id, f).filter((u) => primaryFloor(u) === f));
      tot.n += s.n; tot.dev += s.dev;
      h += `<td class="n">${s.n ? s.n : "–"}${s.dev ? `<br><span class="badge b-afv">${s.dev}</span>` : ""}</td>`;
    }
    h += `<td class="n"><b>${tot.n}</b>${tot.dev ? `<br><span class="badge b-afv">${tot.dev}</span>` : ""}</td></tr>`;
  }
  h += `</table></div><p class="small muted">Tal = antal registreringer. Rødt = antal med afvigelse.</p>`;
  m.innerHTML = h;
}

/* ---------------- Menu ---------------- */
async function viewMenu(m) {
  const my = renderSeq;
  setTop("Mere", "", false, PLADS.short);
  const total = ALL_DRAWINGS().length, cached = await countCachedDrawings();
  const last = await metaGet("lastBackup", null);
  let est = "";
  try { if (navigator.storage?.estimate) { const e = await navigator.storage.estimate(); est = `Brugt plads: ${(e.usage / 1e6).toFixed(0)} MB${e.quota ? ` af ca. ${(e.quota / 1e9).toFixed(1)} GB` : ""}`; } } catch {}
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted().catch(() => false) : false;
  if (my !== renderSeq) return;
  m.innerHTML = `
    <h2>Plads</h2>
    <div class="card pladscard"><div class="pname">${esc(PLADS.name)}</div>
      <div class="small muted">${BUILDINGS.length} bygninger · ${[...UNITS.values()].filter((u) => u.real).length} boliger${MY_NAME ? ` · du er logget ind som <b>${esc(MY_NAME)}</b>` : ""}</div>
      <div class="small muted" style="margin-top:6px">Flere pladser kommer her, når de er samlet ind med indsamlings-appen.</div></div>
    <h2>Offline</h2>
    <div class="card"><div>Tegninger på telefonen: <b id="cCount">${cached} / ${total}</b></div>
      <progress id="cProg" max="${total}" value="${cached}"></progress>
      <div class="btnrow"><button class="btn yellow" id="mHent">Hent alle tegninger (ca. 60 MB)</button></div>
      <div class="small muted">Gør det på wifi. Appen selv gemmes automatisk. ${esc(est)}${persisted ? " · Lagring er markeret som varig." : ""}</div></div>
    ${syncConfigured() ? `<h2>Deling med holdet</h2>
    <div class="card"><div id="syncLine">${esc(syncStatusText())}</div>
      ${SESSION ? `<div class="small muted" style="margin-top:6px">Dit navn: <b>${esc(MY_NAME || "ikke angivet")}</b></div>
      <div class="btnrow"><button class="btn small primary" id="mSync">Del nu</button><button class="btn small" id="mName">Skift navn</button></div>
      <div class="btnrow"><button class="btn small danger" id="mLogout">Afbryd deling på denne telefon</button></div>`
      : `<div class="btnrow"><button class="btn small primary" data-go="/">Skriv fælles kode på forsiden</button></div>`}</div>` : ""}
    <h2>Overblik og rapport</h2>
    <div class="list">
      <button class="btn" data-go="/ov">Overblik – alle opgange</button>
      <button class="btn" data-go="/rapport">Rapport (print / PDF)</button>
      <button class="btn" data-go="/ks">✅ Dalux KS – hvad mangler?</button>
      <button class="btn" data-go="/dalux">📦 Dalux-pakke (zip med billeder)</button>
      <button class="btn" id="mCsv">Eksportér CSV</button>
      ${isBoss() ? `<button class="btn" id="mExtraPdf">📄 PDF med alle åbne ekstraarbejdssedler</button>` : ""}
    </div>
    <h2>Backup</h2>
    <div class="card small">${last ? `Sidste backup: <b>${fmtDate(last)}</b>` : "Der er ikke taget backup endnu."}<br>
      Backup-filen indeholder alle registreringer, navne, tagnoter og billeder. Gem den i Filer/iCloud eller send den på mail.</div>
    <div class="list">
      <button class="btn primary" id="mBackup">Tag backup (fil)</button>
      <button class="btn" id="mRestore">Gendan fra backup-fil</button>
      <input type="file" id="mRestoreFile" accept=".zip,application/zip" hidden>
    </div>
    <h2>Om</h2>
    <div class="card small">${APP_NAME} · version <b id="mVer">…</b><br>
      ${REGS.size} registreringer i alt.<br>Tegninger: Artelia ${esc(window.SP2_DRAW_REV || "N930 og N931")}.
      <div class="btnrow"><button class="btn small" id="mUpd">Søg efter ny version</button></div></div>`;
  swVersion().then((v) => { const e = $("#mVer"); if (e) e.textContent = v || "ukendt"; });
  $("#mHent").onclick = downloadAll;
  const ms = $("#mSync"); if (ms) ms.onclick = () => syncNow();
  const mn = $("#mName"); if (mn) mn.onclick = async () => { const v = prompt("Dit navn (vises ved dine registreringer og materialer)", MY_NAME); if (v !== null) { MY_NAME = v.trim(); await metaSet("myName", MY_NAME); render(); } };
  const ml = $("#mLogout"); if (ml) ml.onclick = async () => { if (await confirmBox("Afbryd deling på denne telefon? Dine registreringer bliver liggende her. Ændringer, der ikke er delt endnu, bliver først delt, når koden skrives igen.", "Afbryd deling")) { await syncLogout(); render(); } };
  // Alle ekstraarbejdssedler, der ikke er afsluttet (arkiveret), samlet i én PDF
  const mx = $("#mExtraPdf"); if (mx) mx.onclick = async () => {
    const st = await metaGet("materials", {});
    const xs = Object.values(st).filter((x) => x.kind === "extra" && !x.deleted && !x.archived)
      .sort((a, b) => extraProj(a).localeCompare(extraProj(b), "da") || (Number(a.nr) || 0) - (Number(b.nr) || 0));
    if (!xs.length) return toast("Der er ingen åbne ekstraarbejdssedler");
    toast(`Laver PDF med ${xs.length} sedler …`);
    const blob = await extraPdfBlob(xs);
    await offerFile(blob, `Ekstraarbejde - aabne sedler ${today()}.pdf`, `PDF med ${xs.length} åbne ekstraarbejdssedler er klar.`);
  };
  $("#mCsv").onclick = exportCsv;
  $("#mBackup").onclick = makeBackup;
  $("#mRestore").onclick = () => $("#mRestoreFile").click();
  $("#mRestoreFile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) restoreBackup(f); };
  $("#mUpd").onclick = async () => {
    const r = await navigator.serviceWorker?.getRegistration(); if (!r) return toast("Ikke tilgængelig her");
    $("#mUpd").textContent = "Søger …";
    await r.update().catch(() => {});
    // Vent til en ny version er hentet færdig (op til 15 sek.)
    for (let i = 0; i < 30 && r.installing && !r.waiting; i++) await new Promise((ok) => setTimeout(ok, 500));
    if (r.waiting) { await saveDraft(); toast("Opdaterer …"); window.__swUpdateRequested = true; r.waiting.postMessage("skipWaiting"); setTimeout(() => location.reload(), 3000); }
    else { $("#mUpd").textContent = "Søg efter ny version"; toast("Du har den nyeste version"); }
  };
}

/* ---------------- Offline: tegninger ---------------- */
const DRAW_CACHE = "sp2-tegninger-v1";
async function countCachedDrawings() {
  if (!("caches" in window)) return 0;
  try { const c = await caches.open(DRAW_CACHE); const keys = await c.keys(); const want = new Set(ALL_DRAWINGS().map((x) => new URL(x, location.href).href)); return keys.filter((k) => want.has(k.url.split("?")[0])).length; } catch { return 0; }
}
let downloading = false;
async function downloadAll() {
  if (downloading) return;
  if (!("caches" in window)) return toast("Browseren understøtter ikke offline-lagring");
  downloading = true;
  try { await navigator.storage?.persist?.(); } catch {}
  const btn = $("#mHent"); if (btn) { btn.disabled = true; btn.textContent = "Henter …"; }
  const c = await caches.open(DRAW_CACHE);
  const list = ALL_DRAWINGS();
  const have = new Set((await c.keys()).map((k) => k.url.split("?")[0]));
  const todo = list.filter((x) => !have.has(new URL(x, location.href).href));
  let done = list.length - todo.length, failed = 0;
  const upd = () => { const p = $("#cProg"), t = $("#cCount"); if (p) p.value = done; if (t) t.textContent = `${done} / ${list.length}`; };
  upd();
  let i = 0;
  async function worker() {
    while (i < todo.length) {
      const url = todo[i++];
      try { const r = await fetch(url, { cache: "no-store" }); if (!r.ok) throw 0; await c.put(url, r); done++; } catch { failed++; }
      upd();
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  downloading = false;
  if (btn) { btn.disabled = false; btn.textContent = "Hent alle tegninger (ca. 60 MB)"; }
  toast(failed ? `${failed} tegninger kunne ikke hentes – prøv igen med bedre dækning` : "Alle tegninger er gemt på telefonen", 3500);
}

/* ---------------- Tegningsviser (pinch-zoom på canvas = altid skarp) ---------------- */
const V = { img: null, mip: null, s: 1, tx: 0, ty: 0, rot: 0, pts: new Map(), raf: 0, lastTap: 0, ctx: {}, base: null, cur: null,
  measure: false, mp: [], drag: null, aim: null, aimOff: null, aimPt: null, cross: null, snapT: null, route: false, lineSnap: true, lineHit: null, lineDir: null, multi: false, cal: null };
const AIM_OFF = 90; // sigtekorset sidder så mange pixels over fingeren
const LOUPE_R = 52, LOUPE_Z = 3;
document.addEventListener("click", (e) => {
  const d = e.target.closest("[data-draw]");
  if (d) { e.preventDefault(); const ds = d.dataset; openDrawing({ src: ds.draw, title: ds.dtitle, full: ds.full }, { unit: ds.unit, opg: ds.opg, floor: ds.floor }); return; }
  const g = e.target.closest("[data-go]");
  if (g) { e.preventDefault(); go(g.dataset.go); }
});
async function openDrawing(d, ctx) {
  $("#viewer").hidden = false;
  if (ctx) V.ctx = ctx;
  if (isElSrc(d.src)) { const p = elParse(d.src); d = elDraw(p.unit, p.which) || d; }
  V.base = d; V.whole = false; elViewerOpen(d);
  $("#vtitle").textContent = d.title || "";
  await loadImg(d.src);
}
// Tegninger der hører til det, man står i: bolig, etageplan(er), oversigtsplan, signatur
function relatedDrawings() {
  const u = V.ctx.unit && UNITS.get(V.ctx.unit);
  const opg = V.ctx.opg || u?.o;
  const floors = V.ctx.floor ? [V.ctx.floor] : u ? u.f : [];
  const out = [];
  if (u?.img) out.push({ src: u.img, title: `${u.o} ${unitName(u)} – side ${u.id}`, label: `Bolig: ${unitName(u)} (side ${u.id})` });
  const eld = u?.real && elDraw(u.id, "pub"); if (eld) out.push({ ...eld, label: `⚡ Kabeltræk rev. ${EL[u.id].pub.rev}` });
  if (isElSrc(V.base?.src) && elParse(V.base.src).which === "draft") out.push({ ...V.base, label: "✏️ Kabeltræk (kladde)" });
  for (const f of floors) for (const p of plansFor(opg, f)) out.push({ ...planDraw(p), label: (p.k ? planIcon(p) + " " : "") + p.s });
  const b = OPG.get(opg)?.b || u?.b;
  if (b) out.push({ src: ovImg(b), title: `Oversigtsplan ${b}`, label: `Oversigtsplan bygning ${b}` });
  out.push({ src: SIG_IMG, title: "Signaturforklaring", label: "Signaturforklaring (boliger)" });
  return out;
}
async function loadImg(src) {
  if (V.cur === src && V.img) { fitView(); return; }
  V.cur = src; V.img = null; V.mip = null; V.rot = 0; V.mp = []; V.drag = null; V.cross = null; V.aim = null;
  updateMeasureUI();
  const msg = $("#vmsg"); msg.hidden = false; msg.innerHTML = `<span class="spinner"></span> Åbner tegning …`;
  draw();
  try {
    const url = isElSrc(src) ? await elUrl(src) : src; if (!url) throw new Error("mangler");
    const img = new Image(); img.decoding = "async"; img.src = url; await img.decode();
    if (V.cur !== src) return;
    V.img = img;
    // Nedskaleret udgave til oversigtsvisning (pænere og hurtigere når der er zoomet ud)
    const k = 0.25, c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, c.width, c.height);
    V.mip = c;
    msg.hidden = true; fitView();
  } catch (e) {
    msg.innerHTML = `Tegningen kunne ikke åbnes.<br>${navigator.onLine ? "" : "Du er offline, og tegningen er ikke hentet. "}Brug <b>Menu → Hent alle tegninger</b> når du har dækning.`;
  }
}
function vSize() { const c = $("#vcanvas"); const r = c.getBoundingClientRect(); const dpr = Math.min(window.devicePixelRatio || 1, 3);
  if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
  return { W: r.width, H: r.height, dpr }; }
function contentSize() { const w = V.img.naturalWidth, h = V.img.naturalHeight; return V.rot % 2 ? { cw: h, ch: w } : { cw: w, ch: h }; }
function fitScale() { const { W, H } = vSize(); const { cw, ch } = contentSize(); return Math.min(W / cw, H / ch); }
// Udsnit (0–1) af tegningen der indeholder selve planen – uden titelfelt
function planRect() {
  const f = isElSrc(V.cur) ? elInfo(V.cur)?.fit : window.SP2_FIT && window.SP2_FIT[(V.cur || "").split("/").pop().replace(".png", "")];
  const w = V.img.naturalWidth, h = V.img.naturalHeight;
  if (!f || V.whole) return [0, 0, ...Object.values(contentSize())];
  const u0 = f[0] * w, v0 = f[1] * h, u1 = f[2] * w, v1 = f[3] * h;
  if (V.rot === 1) return [h - v1, u0, h - v0, u1];
  if (V.rot === 2) return [w - u1, h - v1, w - u0, h - v0];
  if (V.rot === 3) return [v0, w - u1, v1, w - u0];
  return [u0, v0, u1, v1];
}
function fitView() {
  if (!V.img) return;
  const { W, H } = vSize(); const [x0, y0, x1, y1] = planRect();
  V.s = Math.min(W / (x1 - x0), H / (y1 - y0));
  V.tx = (W - (x1 - x0) * V.s) / 2 - x0 * V.s; V.ty = (H - (y1 - y0) * V.s) / 2 - y0 * V.s;
  const b = $("#vFitBtn"); if (b) b.textContent = V.whole ? "Udsnit" : "Hele ark";
  draw();
}
function draw() { cancelAnimationFrame(V.raf); V.raf = requestAnimationFrame(paint); }
function paint() {
  const c = $("#vcanvas"); const { W, H, dpr } = vSize(); const x = c.getContext("2d");
  x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  if (!V.img) return;
  const w = V.img.naturalWidth, h = V.img.naturalHeight;
  x.setTransform(dpr * V.s, 0, 0, dpr * V.s, dpr * V.tx, dpr * V.ty);
  if (V.rot === 1) { x.translate(h, 0); x.rotate(Math.PI / 2); }
  else if (V.rot === 2) { x.translate(w, h); x.rotate(Math.PI); }
  else if (V.rot === 3) { x.translate(0, w); x.rotate(-Math.PI / 2); }
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
  if (V.mip && V.s * dpr < 0.3) x.drawImage(V.mip, 0, 0, w, h); else x.drawImage(V.img, 0, 0);
  elPaintViewer(x);
  if (V.measure) {
    if (!V.cross) { const { W, H } = vSize(); V.cross = screenToImg(W / 2, H / 2); }
    paintMeasure(x, dpr);
    paintCross(x, dpr);
  }
}
// Sigtekorset står altid på tegningen. Mens fingeren er nede, bliver det til et forstørrelsesglas (3x) omkring sigtepunktet.
function paintCross(x, dpr) {
  const aiming = !!V.aim, pt = aiming ? V.aimPt : V.cross;
  if (!pt) return;
  const a = imgToScreen(pt.u, pt.v), R = LOUPE_R, Z = LOUPE_Z, col = aiming && V.snapT !== null ? "#e07800" : aiming && V.lineHit ? "#0a6cff" : "#12a150";
  const cross = (px, py, r, g) => { x.beginPath(); x.moveTo(px - r, py); x.lineTo(px - g, py); x.moveTo(px + g, py); x.lineTo(px + r, py); x.moveTo(px, py - r); x.lineTo(px, py - g); x.moveTo(px, py + g); x.lineTo(px, py + r); x.stroke(); };
  x.save();
  if (aiming) {
    const w = V.img.naturalWidth, h = V.img.naturalHeight;
    const cx = (a.x - V.tx) / V.s, cy = (a.y - V.ty) / V.s, S2 = V.s * Z;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.beginPath(); x.arc(a.x, a.y, R, 0, 7); x.closePath(); x.fillStyle = "#fff"; x.fill(); x.clip();
    x.setTransform(dpr * S2, 0, 0, dpr * S2, dpr * (a.x - cx * S2), dpr * (a.y - cy * S2));
    if (V.rot === 1) { x.translate(h, 0); x.rotate(Math.PI / 2); }
    else if (V.rot === 2) { x.translate(w, h); x.rotate(Math.PI); }
    else if (V.rot === 3) { x.translate(0, w); x.rotate(-Math.PI / 2); }
    x.imageSmoothingEnabled = true; x.drawImage(V.img, 0, 0);
    x.restore(); x.save();
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.lineWidth = 3; x.strokeStyle = col; x.beginPath(); x.arc(a.x, a.y, R, 0, 7); x.stroke();
    if (V.lineHit === "point") { x.lineWidth = 2.5; x.strokeStyle = "#0a6cff"; x.strokeRect(a.x - 9, a.y - 9, 18, 18); }
    x.lineWidth = 3; x.strokeStyle = "rgba(255,255,255,.9)"; cross(a.x, a.y, R - 6, 5);
    x.lineWidth = 1.5; x.strokeStyle = col; cross(a.x, a.y, R - 6, 5);
  } else {
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.lineWidth = 4; x.strokeStyle = "rgba(255,255,255,.9)"; cross(a.x, a.y, 18, 4);
    x.lineWidth = 2; x.strokeStyle = col; cross(a.x, a.y, 18, 4);
  }
  x.beginPath(); x.arc(a.x, a.y, 2.5, 0, 7); x.fillStyle = col; x.fill();
  if (aiming && V.lineDir) { // stregen der er fanget
    x.save(); x.beginPath(); x.arc(a.x, a.y, R - 1, 0, 7); x.clip();
    x.globalAlpha = .55; x.lineWidth = 5; x.strokeStyle = "#0a6cff"; x.beginPath();
    x.moveTo(a.x - V.lineDir.x * R, a.y - V.lineDir.y * R); x.lineTo(a.x + V.lineDir.x * R, a.y + V.lineDir.y * R); x.stroke(); x.restore();
  }
  x.restore();
}
// Let vibration (Android: vibrate, iPhone: kontakt-trick der giver et lille "tik" på nyere iOS)
let hapticEl = null;
function haptic() {
  try { if (navigator.vibrate && navigator.vibrate(15)) return; } catch {}
  try {
    if (!hapticEl) { hapticEl = document.createElement("label"); hapticEl.setAttribute("aria-hidden", "true");
      hapticEl.style.cssText = "position:fixed;left:-200px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
      hapticEl.innerHTML = '<input type="checkbox" switch tabindex="-1">'; document.body.appendChild(hapticEl); }
    hapticEl.click();
  } catch {}
}
// Vinkel (0–180°) på skærmen mellem to skærmpunkter: vandret = 0°, lodret = 90°
const angOf = (A, B) => { let d = Math.atan2(-(B.y - A.y), B.x - A.x) * 180 / Math.PI; d = ((d % 180) + 180) % 180; return d; };
const angDiff = (a, t) => ((((a - t) % 180) + 270) % 180) - 90;
// Punktet der måles fra, mens man sigter (det andet punkt), eller null
function aimAnchor() {
  if (V.drag !== null) return V.drag > 0 ? V.mp[V.drag - 1] : V.mp.length > 1 ? V.mp[1] : null;
  if (V.route) return V.mp.length ? V.mp[V.mp.length - 1] : null;
  return V.mp.length === 1 ? V.mp[0] : null;
}
// Beregn sigtepunkt ud fra fingeren – med let lås ved hver 45°
// Fang streg: find nærmeste streg på tegningen omkring q (billedkoordinater).
// Returnerer { pt, dir } (dir = stregens retning) eller { pt, dir: null } ved hjørne/kryds, eller null.
let snapCv = null;
// Finder stregen tættest på sigtet (uanset tykkelse): nærmeste blæk-pixel, og derefter kun den streg, den pixel hører til.
function findLine(q) {
  const img = V.img; if (!img) return null;
  const R = Math.max(3, Math.min(70, 12 / V.s)), PR = 8; // søgeradius (≈12 skærmpixels) og stykke af stregen der analyseres
  const u0 = Math.max(0, Math.floor(q.u - R - PR)), v0 = Math.max(0, Math.floor(q.v - R - PR));
  const u1 = Math.min(img.naturalWidth, Math.ceil(q.u + R + PR)), v1 = Math.min(img.naturalHeight, Math.ceil(q.v + R + PR));
  const w = u1 - u0, h = v1 - v0; if (w < 3 || h < 3) return null;
  if (!snapCv) snapCv = document.createElement("canvas");
  if (snapCv.width < w || snapCv.height < h) { snapCv.width = Math.max(w, snapCv.width); snapCv.height = Math.max(h, snapCv.height); }
  const cx = snapCv.getContext("2d", { willReadFrequently: true });
  cx.fillStyle = "#fff"; cx.fillRect(0, 0, w, h);
  cx.drawImage(img, u0, v0, w, h, 0, 0, w, h);
  const d = cx.getImageData(0, 0, w, h).data;
  const inkA = new Uint8Array(w * h);
  for (let i = 0, k = 0; k < w * h; i += 4, k++) { const m = 255 - Math.min(d[i], d[i + 1], d[i + 2]); inkA[k] = m > 105 ? m : 0; }
  const qx = q.u - u0 - 0.5, qy = q.v - v0 - 0.5;
  let best = -1, bd = R * R;
  for (let y = Math.max(0, Math.floor(qy - R)); y <= Math.min(h - 1, Math.ceil(qy + R)); y++)
    for (let x = Math.max(0, Math.floor(qx - R)); x <= Math.min(w - 1, Math.ceil(qx + R)); x++) {
      const dd = (x - qx) ** 2 + (y - qy) ** 2; if (dd < bd && inkA[y * w + x]) { bd = dd; best = y * w + x; }
    }
  if (best < 0) return null;
  // Kun den sammenhængende streg omkring den nærmeste pixel (så en tyk streg ved siden af ikke trækker)
  const bx = best % w, by = (best / w) | 0, seen = new Uint8Array(w * h), st = [best]; seen[best] = 1;
  let W = 0, mx = 0, my = 0; const pts = [];
  while (st.length) {
    const k = st.pop(), x = k % w, y = (k / w) | 0, m = inkA[k];
    pts.push([x, y, m]); W += m; mx += x * m; my += y * m;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const n = ny * w + nx; if (seen[n] || !inkA[n] || (nx - bx) ** 2 + (ny - by) ** 2 > PR * PR) continue;
      seen[n] = 1; st.push(n);
    }
  }
  if (W < 255 * 2) return null;
  mx /= W; my /= W;
  let a = 0, b = 0, c = 0;
  for (const [x, y, k] of pts) { a += k * (x - mx) ** 2; b += k * (x - mx) * (y - my); c += k * (y - my) ** 2; }
  a /= W; b /= W; c /= W;
  const tr = (a + c) / 2, df = Math.sqrt(((a - c) / 2) ** 2 + b * b), l1 = tr + df, l2 = tr - df;
  const C = { u: mx + u0 + 0.5, v: my + v0 + 0.5 };
  if (l1 > 4 * l2 + 0.5) {
    const t = 0.5 * Math.atan2(2 * b, a - c), du = Math.cos(t), dv = Math.sin(t);
    const L = (q.u - C.u) * du + (q.v - C.v) * dv;
    return { pt: { u: C.u + du * L, v: C.v + dv * L }, dir: { u: du, v: dv } };
  }
  return { pt: C, dir: null }; // hjørne, kryds eller lille symbol
}
let lastTick = 0;
function tick() { const t = Date.now(); if (t - lastTick > 120) { lastTick = t; haptic(); } }
// Beregn sigtepunkt ud fra fingeren – med fang streg og let lås ved hver 45°
function updateAim(f) {
  V.aim = { x: f.x + V.aimOff.dx, y: f.y + V.aimOff.dy };
  const raw = V.aim;
  let line = null;
  if (V.lineSnap) { try { line = findLine(screenToImg(raw.x, raw.y)); } catch { line = null; } }
  // stregen i skærmkoordinater
  let Ls = null;
  if (line) {
    const p = imgToScreen(line.pt.u, line.pt.v);
    Ls = { p, d: null };
    if (line.dir) { const p2 = imgToScreen(line.pt.u + line.dir.u * 10, line.pt.v + line.dir.v * 10), n = Math.hypot(p2.x - p.x, p2.y - p.y); Ls.d = { x: (p2.x - p.x) / n, y: (p2.y - p.y) / n }; }
  }
  if (Ls && !Ls.d && Math.hypot(Ls.p.x - raw.x, Ls.p.y - raw.y) > 10) Ls = null; // hjørne/kryds kun når sigtet næsten står på det
  let P = Ls ? Ls.p : raw, snap = null;
  const an = aimAnchor();
  if (an && !(Ls && !Ls.d)) { // ved hjørne/kryds vinder punktet
    const A = imgToScreen(an.u, an.v), dx = raw.x - A.x, dy = raw.y - A.y;
    if (Math.hypot(dx, dy) > 30) {
      const ang = angOf(A, raw), t = Math.round(ang / 45) * 45 % 180;
      if (V.snapT !== null && Math.abs(angDiff(ang, V.snapT)) < 4.5) snap = V.snapT;
      else if (Math.abs(angDiff(ang, t)) < 2.5) snap = t;
      if (snap !== null) {
        const r = snap * Math.PI / 180, ux = Math.cos(r), uy = -Math.sin(r);
        let done = false;
        if (Ls && Ls.d) { // skæring mellem vinkel-linjen og stregen
          const cr = ux * Ls.d.y - uy * Ls.d.x;
          if (Math.abs(cr) > 0.25) {
            const s_ = ((Ls.p.x - A.x) * Ls.d.y - (Ls.p.y - A.y) * Ls.d.x) / cr, X = { x: A.x + ux * s_, y: A.y + uy * s_ };
            if (Math.hypot(X.x - raw.x, X.y - raw.y) < 40) { P = X; done = true; }
          }
        }
        if (!done) { const L = dx * ux + dy * uy; P = { x: A.x + ux * L, y: A.y + uy * L }; if (Ls && Ls.d && Math.abs(ux * Ls.d.y - uy * Ls.d.x) > 0.25) Ls = null; }
      }
    }
  }
  if (snap !== null && snap !== V.snapT) haptic();
  else if (Ls && !V.lineHit) tick();
  V.snapT = snap; V.lineHit = Ls ? (Ls.d ? "line" : "point") : null; V.lineDir = Ls && Ls.d;
  V.aimPt = screenToImg(P.x, P.y);
  if (V.drag !== null) { V.mp[V.drag] = V.aimPt; }
}

/* ---------------- Måleværktøj ---------------- */
// Billedkoordinater (pixels i tegningen) <-> skærmkoordinater, med samme rotation som paint()
function imgToScreen(u, v) {
  const w = V.img.naturalWidth, h = V.img.naturalHeight;
  const [x, y] = V.rot === 1 ? [h - v, u] : V.rot === 2 ? [w - u, h - v] : V.rot === 3 ? [v, w - u] : [u, v];
  return { x: x * V.s + V.tx, y: y * V.s + V.ty };
}
function screenToImg(X, Y) {
  const w = V.img.naturalWidth, h = V.img.naturalHeight, x = (X - V.tx) / V.s, y = (Y - V.ty) / V.s;
  return V.rot === 1 ? { u: y, v: h - x } : V.rot === 2 ? { u: w - x, v: h - y } : V.rot === 3 ? { u: w - y, v: x } : { u: x, v: y };
}
const scaleOf = (src) => (window.SP2_SCALE || {})[src] || (isElSrc(src) && elInfo(src)?.mm) || 0; // mm pr. pixel
function calOf(src) { return (V.cal && V.cal[src]) || 1; }
// Punkterne der vises: de satte punkter + det punkt man er ved at sigte på
function shownPts() {
  if (V.aim && V.aimPt && V.drag === null) {
    if (V.route) return [...V.mp, V.aimPt];
    return V.mp.length === 1 ? [V.mp[0], V.aimPt] : [];
  }
  return V.mp;
}
const segM = (a, b) => Math.hypot(a.u - b.u, a.v - b.v) * scaleOf(V.cur) * calOf(V.cur) / 1000;
function measuredMeters(pts = shownPts()) {
  if (pts.length < 2) return null;
  let t = 0; for (let i = 1; i < pts.length; i++) t += segM(pts[i - 1], pts[i]);
  return t;
}
function measuredAngle(pts = shownPts(), i = pts.length - 1) {
  if (pts.length < 2) return null;
  const a = pts[i - 1], b = pts[i];
  return angOf(imgToScreen(a.u, a.v), imgToScreen(b.u, b.v));
}
const fmtA = (a) => { const r = Math.round(a * 10) / 10; return (r % 1 ? r.toFixed(1).replace(".", ",") : String(r % 180)) + "°"; };
const fmtM = (m) => m.toFixed(2).replace(".", ",") + " m";
function paintMeasure(x, dpr) {
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pts = shownPts(), P = pts.map((p) => imgToScreen(p.u, p.v)), locked = V.aim && V.snapT !== null;
  const { W } = vSize();
  if (P.length >= 2) {
    x.lineCap = "round"; x.lineJoin = "round";
    const path = () => { x.beginPath(); x.moveTo(P[0].x, P[0].y); for (let i = 1; i < P.length; i++) x.lineTo(P[i].x, P[i].y); x.stroke(); };
    x.strokeStyle = "#fff"; x.lineWidth = 7; path();
    x.strokeStyle = "#12a150"; x.lineWidth = 3.5; path();
  }
  for (const q of V.mp.map((p) => imgToScreen(p.u, p.v))) {
    const r = V.route ? 14 : 22;
    x.fillStyle = "rgba(18,161,80,.18)"; x.beginPath(); x.arc(q.x, q.y, r, 0, 7); x.fill();
    x.strokeStyle = "#12a150"; x.lineWidth = 2.5; x.beginPath(); x.arc(q.x, q.y, r, 0, 7); x.stroke();
    x.beginPath(); x.moveTo(q.x - 7, q.y); x.lineTo(q.x + 7, q.y); x.moveTo(q.x, q.y - 7); x.lineTo(q.x, q.y + 7); x.stroke();
  }
  const label = (t, mx, my, size, bg) => {
    x.font = `bold ${size}px -apple-system, Arial, sans-serif`;
    const tw = x.measureText(t).width, hh = size + 12;
    mx = Math.max(tw / 2 + 12, Math.min(W - tw / 2 - 12, mx));
    x.fillStyle = bg; x.fillRect(mx - tw / 2 - 8, my - hh / 2, tw + 16, hh);
    x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(t, mx, my);
    x.textAlign = "start"; x.textBaseline = "alphabetic";
  };
  const live = V.aim && V.aimPt;
  if (V.route) {
    // Længde på hvert stykke ved stregen (det stykke man er ved at sigte, står over forstørrelsesglasset)
    for (let i = 1; i < P.length; i++) {
      if (live && V.drag === null && i === P.length - 1) continue;
      label(fmtM(segM(pts[i - 1], pts[i])), (P[i - 1].x + P[i].x) / 2, (P[i - 1].y + P[i].y) / 2, 15, "rgba(0,0,0,.75)");
    }
  }
  if (P.length < 2) return;
  const ai = V.drag !== null ? Math.max(1, V.drag) : P.length - 1;
  if (V.route && !live) return;
  const seg = segM(pts[ai - 1], pts[ai]), ang = locked ? V.snapT : measuredAngle(pts, ai);
  let t = fmtM(V.route ? seg : measuredMeters(pts)) + "  " + (locked ? "🔒 " : "") + fmtA(ang);
  if (V.route && P.length > 2) t += `  · i alt ${fmtM(measuredMeters(pts))}`;
  let mx = (P[0].x + P[1].x) / 2, my = (P[0].y + P[1].y) / 2 - 30;
  if (live) { const A = imgToScreen(V.aimPt.u, V.aimPt.v); mx = A.x; my = A.y - LOUPE_R - 26; if (my < 24) my = A.y + LOUPE_R + 26; }
  label(t, mx, my, 20, locked ? "rgba(200,105,0,.94)" : "rgba(0,0,0,.82)");
}
function updateMeasureUI() {
  const btn = $("#vMeasureBtn"), bar = $("#vmeasure");
  const has = !!scaleOf(V.cur);
  if (btn) { btn.hidden = !has; btn.classList.toggle("on", V.measure && has); }
  if (!has) V.measure = false;
  if (!bar) return;
  bar.hidden = !V.measure;
  if (!V.measure) return;
  const m = measuredMeters(V.mp), an = measuredAngle(V.mp), kal = calOf(V.cur) !== 1 ? ' <span class="small">(kalibreret)</span>' : "";
  $("#vmText").innerHTML = V.route
    ? (m !== null ? `Rute: <b>${fmtM(m)}</b> · ${V.mp.length - 1} stk.${kal}` : V.mp.length ? "Sæt fingeren under næste punkt" : "Sæt fingeren under første punkt")
    : m !== null ? `<b>${fmtM(m)}</b> · ${fmtA(an)}${kal}` : V.mp.length === 1 ? "Sæt fingeren under punkt 2" : "Sæt fingeren under første punkt";
  $("#vmP2P").classList.toggle("on", !V.route); $("#vmRoute").classList.toggle("on", V.route);
  $("#vmSnap").classList.toggle("on", V.lineSnap);
  $("#vmUndo").hidden = !V.route; $("#vmUndo").disabled = !V.mp.length;
  $("#vmCal").disabled = m === null && calOf(V.cur) === 1;
}
async function calibrate() {
  const m = measuredMeters(V.mp);
  if (!V.cal) V.cal = await metaGet("cal", {});
  if (m === null) {
    if (calOf(V.cur) !== 1 && confirm("Nulstil kalibreringen for denne tegning?")) { delete V.cal[V.cur]; await metaSet("cal", V.cal); updateMeasureUI(); draw(); }
    return;
  }
  const raw = m / calOf(V.cur);
  const v = prompt(`Mål et kendt mål på tegningen (fx et påskrevet mål) og skriv den rigtige længde i meter.\n\nAppen måler nu ${fmtM(m)}. Rigtig længde:`, m.toFixed(2).replace(".", ","));
  if (v === null) return;
  const real = parseFloat(String(v).replace(",", "."));
  if (!(real > 0)) return toast("Skriv en længde i meter, fx 3,60");
  V.cal[V.cur] = real / raw;
  await metaSet("cal", V.cal);
  toast(`Kalibreret – målene på denne tegning rettes med ${((real / raw - 1) * 100).toFixed(1).replace(".", ",")} %`);
  updateMeasureUI(); draw();
}
function clampScale(s) { const f = fitScale(); return Math.max(f * 0.8, Math.min(s, 3)); }
function zoomAt(px, py, ns) { ns = clampScale(ns); const k = ns / V.s; V.tx = px - (px - V.tx) * k; V.ty = py - (py - V.ty) * k; V.s = ns; draw(); }
(function bindViewer() {
  const c = $("#vcanvas");
  const pos = (e) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  let prev = null;
  const state = () => { const p = [...V.pts.values()]; if (p.length >= 2) return { cx: (p[0].x + p[1].x) / 2, cy: (p[0].y + p[1].y) / 2, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) }; if (p.length === 1) return { cx: p[0].x, cy: p[0].y, d: 0 }; return null; };
  c.addEventListener("pointerdown", (e) => {
    c.setPointerCapture(e.pointerId); V.pts.set(e.pointerId, pos(e)); prev = state();
    if (V.elEdit && V.img && elDown(pos(e))) return;
    if (V.measure && V.img) {
      const f = pos(e);
      if (V.pts.size === 1 && !V.multi) {
        // Én finger = sigte. Sigtekorset sidder over fingeren, så man kan se, hvor punktet lander.
        // Starter man tæt på et eksisterende punkt (eller dets sigte), flyttes det punkt med samme afstand til fingeren.
        const near = (q) => { const sp = imgToScreen(q.u, q.v); return Math.min(Math.hypot(sp.x - f.x, sp.y - f.y), Math.hypot(sp.x - f.x, sp.y - (f.y - AIM_OFF))); };
        let best = -1, bd = 40;
        V.mp.forEach((q, i) => { const d = near(q); if (d < bd) { bd = d; best = i; } });
        V.snapT = null; V.drag = null; V.aimOff = { dx: 0, dy: -AIM_OFF }; V.lastF = f;
        // Et tryk sætter altid et nyt punkt – også tæt på et andet. Hold fingeren stille på/under et punkt i ½ sekund for at flytte det;
        // punktet hopper så op lige over fingeren, så forstørrelsesglasset aldrig ligger under fingeren.
        clearTimeout(V.grab?.t);
        V.grab = best >= 0 ? { i: best, f, t: setTimeout(() => {
          if (!V.grab || V.pts.size !== 1 || !V.aim) return;
          V.drag = V.grab.i; V.grab = null; V.snapT = null; haptic();
          updateAim(V.lastF); updateMeasureUI(); draw();
        }, 450) } : null;
        updateAim(f);
        draw();
      } else { clearTimeout(V.grab?.t); V.multi = true; V.aim = null; V.drag = null; V.grab = null; draw(); }
      return;
    }
    if (V.pts.size === 1) {
      const t = Date.now(), p = pos(e);
      if (t - V.lastTap < 300 && V.img) { const s0 = V.s; fitView(); if (s0 <= V.s * 1.2) zoomAt(p.x, p.y, V.s * 2.5); V.lastTap = 0; }
      else V.lastTap = t;
    }
  });
  c.addEventListener("pointermove", (e) => {
    if (!V.pts.has(e.pointerId) || !V.img) return;
    V.pts.set(e.pointerId, pos(e));
    if (V.elEdit && elMove(pos(e))) return;
    if (V.measure && V.aim && V.pts.size === 1) {
      const f = pos(e); V.lastF = f;
      if (V.grab && Math.hypot(f.x - V.grab.f.x, f.y - V.grab.f.y) > 8) { clearTimeout(V.grab.t); V.grab = null; }
      updateAim(f);
      if (V.drag !== null) updateMeasureUI();
      draw(); return;
    }
    const s = state(); if (!s || !prev) { prev = s; return; }
    if (s.d && prev.d) { const ns = clampScale(V.s * (s.d / prev.d)); const k = ns / V.s; V.tx = s.cx - (prev.cx - V.tx) * k; V.ty = s.cy - (prev.cy - V.ty) * k; V.s = ns; }
    else { V.tx += s.cx - prev.cx; V.ty += s.cy - prev.cy; }
    prev = s; draw();
  });
  const up = (e) => {
    const wasSingle = V.pts.size === 1;
    V.pts.delete(e.pointerId); prev = state();
    if (V.elEdit) elUp(pos(e), e.type);
    if (V.measure && V.img) {
      if (wasSingle && V.aim && V.aimPt) {
        if (e.type === "pointerup" && V.drag === null) { const pt = V.aimPt; V.mp = V.route ? [...V.mp, pt].slice(-60) : V.mp.length >= 2 ? [pt] : [...V.mp, pt]; }
        if (e.type === "pointerup" || V.drag === null) V.cross = V.aimPt;
        updateMeasureUI();
      }
      if (V.pts.size === 0) V.multi = false;
      clearTimeout(V.grab?.t);
      V.aim = null; V.aimPt = null; V.drag = null; V.grab = null; V.snapT = null; V.lineHit = null; V.lineDir = null; draw();
    }
  };
  c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up);
  c.addEventListener("wheel", (e) => { e.preventDefault(); if (!V.img) return; const p = pos(e); zoomAt(p.x, p.y, V.s * Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  ["gesturestart", "gesturechange"].forEach((n) => c.addEventListener(n, (e) => e.preventDefault()));
  window.addEventListener("resize", () => { if (!$("#viewer").hidden) fitView(); });
  $("#viewer").addEventListener("click", (e) => {
    const b = e.target.closest("[data-v]"); if (!b) return;
    const a = b.dataset.v;
    if (a === "close") { $("#viewer").hidden = true; V.pts.clear(); elViewerClose(); }
    if (a === "eledit" || a.startsWith("el-")) elViewerAction(a);
    if (a === "fit") {
      V.whole = !V.whole;
      // Etage-/kældertegninger: skift mellem skarpt udsnit og hele arket (med signaturer og titelfelt)
      if (V.base?.full) loadImg(V.whole ? V.base.full : V.base.src); else fitView();
    }
    if (a === "rot" && V.img) { V.rot = (V.rot + 1) % 4; fitView(); }
    if (a === "measure") {
      if (V.elEdit) { V.elEdit = false; elViewerUI(); }
      V.measure = !V.measure; V.mp = []; V.cross = null;
      if (V.measure && !V.cal) metaGet("cal", {}).then((c) => { V.cal = c; updateMeasureUI(); });
      if (V.measure) metaGet("measureSnap", true).then((v) => { V.lineSnap = v; updateMeasureUI(); });
      if (V.measure) metaGet("measureRoute", false).then((r) => { if (r !== V.route && !V.mp.length) { V.route = r; updateMeasureUI(); draw(); } });
      updateMeasureUI(); draw();
    }
    if (a === "mclear") { V.mp = []; updateMeasureUI(); draw(); }
    if (a === "mp2p" || a === "mroute") { const r = a === "mroute"; if (r !== V.route) { V.route = r; V.mp = []; metaSet("measureRoute", r); } updateMeasureUI(); draw(); }
    if (a === "msnap") { V.lineSnap = !V.lineSnap; metaSet("measureSnap", V.lineSnap); updateMeasureUI(); toast(V.lineSnap ? "Fang streg er slået til" : "Fang streg er slået fra – frit sigte"); }
    if (a === "mundo") { V.mp.pop(); if (V.mp.length) V.cross = V.mp[V.mp.length - 1]; updateMeasureUI(); draw(); }
    if (a === "mcal") calibrate();
    if (a === "list") {
      const list = relatedDrawings();
      dialog("Vælg tegning", [...list.map((d, i) => ({ label: (d.src === V.base?.src ? "● " : "") + d.label, value: i, cls: d.src === V.base?.src ? "primary" : "" })), { label: "Annullér", value: null }])
        .then((i) => { if (i !== null && i !== undefined) openDrawing(list[i]); });
    }
  });
})();

/* ---------------- CSV ---------------- */
function allRegsSorted(filterOpg) {
  const order = [...UNITS.keys()];
  return [...REGS.values()].filter((r) => !filterOpg || r.opg === filterOpg)
    .sort((a, b) => order.indexOf(a.unit) - order.indexOf(b.unit) || a.created.localeCompare(b.created));
}
async function exportCsv() {
  const q = (v) => { v = String(v ?? ""); return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const rows = [["Bygning", "Opgang", "Etage", "Bolig", "Navn foreslået", "Tegning side", "Registrering nr.", "Type", "Rum", "Dåse", "Note dåse", "Rør/udsparing", "Note rør/udsparing", "Anden afvigelse", "Note anden afvigelse", "Antal billeder", "Registreret af", "Oprettet", "Senest ændret"]];
  const counters = {};
  for (const r of allRegsSorted()) {
    const u = UNITS.get(r.unit); counters[r.unit] = (counters[r.unit] || 0) + 1;
    rows.push([u.b, u.o, u.f.join("–"), unitName(u), isProposed(u) ? "ja" : "", u.real ? u.id : "", counters[r.unit], typeLabel(r), r.room,
      r.devBox ? "AFVIGELSE" : "OK", r.devBoxNote, r.devPipe ? "AFVIGELSE" : "OK", r.devPipeNote, r.devOther ? "AFVIGELSE" : "", r.devOtherNote, r.photos.length, r.by || "", fmtDate(r.created), fmtDate(r.updated)]);
  }
  rows.push([]); rows.push(["Tagnoter"]);
  for (const [o, t] of Object.entries(TAG)) if (t && t.trim()) rows.push(["", o, "Tag", "", "", "", "", "", "", "", t]);
  const csv = "﻿" + rows.map((r) => r.map(q).join(";")).join("\r\n");
  await offerFile(new Blob([csv], { type: "text/csv;charset=utf-8" }), `SP2-daasekontrol-${today()}.csv`, `CSV med ${REGS.size} registreringer er klar.`);
}

/* Filudlevering: del-ark på iPhone, ellers download */
async function offerFile(blob, name, text) {
  const file = new File([blob], name, { type: blob.type });
  const canShare = navigator.canShare && navigator.canShare({ files: [file] });
  const choice = await dialog(`${text}\n${name} (${(blob.size / 1e6).toFixed(1)} MB)`,
    [...(canShare ? [{ label: "Del / gem i Filer", value: "share", cls: "primary" }] : []), { label: "Download", value: "dl", cls: canShare ? "" : "primary" }, { label: "Luk", value: null }]);
  if (choice === "share") { try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e.name !== "AbortError") toast("Deling mislykkedes – prøv Download"); return false; } }
  if (choice === "dl") { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000); return true; }
  return false;
}

/* ---------------- Rapport ---------------- */
let repUrls = [];
async function viewReport(m) {
  const my = renderSeq;
  setTop("Rapport", "Print eller gem som PDF");
  const saved = await metaGet("repOpts", {});
  const opts = { opg: saved.opg || "", photos: saved.photos || "dev", cats: saved.cats || { devBox: true, devPipe: true, devOther: true }, withOk: saved.withOk ?? !saved.onlyDev };
  if (my !== renderSeq) return;
  const chk = (id, label, on) => `<button class="check ${on ? "on" : ""}" id="${id}"><span class="box">${on ? "✓" : ""}</span>${label}</button>`;
  m.innerHTML = `
    <label class="lbl" for="rOpg">Omfang</label>
    <select id="rOpg"><option value="">Alle opgange</option>${[...OPG.keys()].map((o) => `<option ${opts.opg === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>
    <label class="lbl">Afvigelser i rapporten</label>
    <div class="list">${Object.entries(CHECKS).map(([k, l]) => chk("rc-" + k, l, opts.cats[k])).join("")}</div>
    <label class="lbl">Øvrige registreringer</label>
    ${chk("rOk", "Medtag også registreringer uden afvigelse", opts.withOk)}
    <label class="lbl" for="rPh">Billeder</label>
    <select id="rPh"><option value="none">Ingen billeder</option><option value="dev">Kun ved afvigelser</option><option value="all">Alle billeder</option></select>
    <div class="btnrow" style="margin-top:18px"><button class="btn primary" id="rPrint">Udskriv / gem som PDF</button></div>
    <div class="btnrow"><button class="btn" id="rFile">Gem rapport som fil (HTML)</button></div>
    <p class="small muted">På iPhone: tryk Udskriv, knib ud på forhåndsvisningen eller vælg Del → Gem i Filer for at få en PDF. Virker print ikke i appen, så brug "Gem rapport som fil" og åbn den i Safari.</p>
    <div class="reppreview" id="rPrev"></div>`;
  $("#rPh").value = opts.photos;
  const on = (id) => $("#" + id).classList.contains("on");
  const read = () => ({ opg: $("#rOpg").value, photos: $("#rPh").value, withOk: on("rOk"), cats: Object.fromEntries(Object.keys(CHECKS).map((k) => [k, on("rc-" + k)])) });
  const refresh = async () => { const o = read(); await metaSet("repOpts", o); $("#rPrev").innerHTML = await reportHtml(o, false); };
  $("#rOpg").onchange = refresh; $("#rPh").onchange = refresh;
  m.querySelectorAll("[id^=rc-], #rOk").forEach((b) => b.onclick = () => { b.classList.toggle("on"); b.querySelector(".box").textContent = b.classList.contains("on") ? "✓" : ""; refresh(); });
  $("#rPrint").onclick = async () => {
    const p = $("#print"); p.innerHTML = await reportHtml(read(), false);
    await Promise.all([...p.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
    window.print();
  };
  $("#rFile").onclick = async () => {
    toast("Laver rapport …");
    const body = await reportHtml(read(), true);
    const css = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules].map((r) => r.cssText); } catch { return []; } }).filter((t) => t.startsWith(".rep")).join("\n");
    const html = `<!DOCTYPE html><html lang="da"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SP2 Dåsekontrol rapport ${today()}</title><style>body{margin:0;font-family:Arial,sans-serif}${css}@page{size:A4;margin:12mm}</style></head><body>${body}</body></html>`;
    await offerFile(new Blob([html], { type: "text/html" }), `SP2-rapport-${today()}.html`, "Rapporten er klar.");
  };
  refresh();
}
const blobToDataUrl = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
async function reportHtml(o, embed) {
  if (!embed && repUrls.length > 400) repUrls.splice(0, 200).forEach(URL.revokeObjectURL);
  // Valgte afvigelsestyper (dåse / rør / anden)
  const cats = Object.keys(CHECKS).filter((k) => o.cats?.[k]);
  const relDev = (r) => cats.some((k) => r[k]);
  const regs = allRegsSorted(o.opg).filter((r) => o.withOk || relDev(r));
  const opgs = o.opg ? [o.opg] : [...OPG.keys()];
  const all = allRegsSorted(o.opg);
  const COLS = { devBox: ["Dåse", "devBoxNote", "OK"], devPipe: ["Rør/udsparing", "devPipeNote", "OK"], devOther: ["Anden afvigelse", "devOtherNote", "–"] };
  let h = `<div class="rep"><h1>Stejlepladsen etape 2 – registreringer</h1>
    <div>Rapport ${new Date().toLocaleString("da-DK")} · ${o.opg ? esc(opgLabel(o.opg)) : "Alle opgange"} · ${all.length} registreringer · <span class="afv">${all.filter(relDev).length} med valgte afvigelser</span></div>
    <div>Viser: ${cats.length ? cats.map((k) => CHECKS[k].toLowerCase()).join(", ") : "ingen afvigelsestyper valgt"}${o.withOk ? " + registreringer uden afvigelse" : ""}</div>
    <h2>Opsummering</h2><table><tr><th>Opgang</th><th>Etage</th><th>Boliger med registrering</th><th>Registreringer</th>${cats.map((k) => `<th>${COLS[k][0]}</th>`).join("")}</tr>`;
  for (const oid of opgs) {
    const og = OPG.get(oid);
    for (const f of og.floors) {
      const us = unitsOn(oid, f).filter((u) => primaryFloor(u) === f);
      const s = statsUnits(us); if (!s.n) continue;
      const rr = us.flatMap((u) => regsOf(u.id));
      h += `<tr><td>${esc(oid)}</td><td>${esc(f)}</td><td>${s.done} / ${us.length}</td><td>${s.n}</td>${cats.map((k) => { const c = rr.filter((r) => r[k]).length; return `<td class="${c ? "afv" : ""}">${c}</td>`; }).join("")}</tr>`;
    }
  }
  h += `</table>`;
  const tags = opgs.filter((x) => TAG[x] && TAG[x].trim());
  if (tags.length) { h += `<h2>Noter om tag</h2><table>`; for (const x of tags) h += `<tr><th style="width:80px">${esc(x)}</th><td style="white-space:pre-wrap">${esc(TAG[x])}</td></tr>`; h += `</table>`; }
  h += `<h2>Registreringer</h2>`;
  if (!regs.length) h += `<p>Ingen registreringer at vise.</p>`;
  let curUnit = null, n = 0;
  const numbering = {}; for (const r of all) { numbering[r.unit] = (numbering[r.unit] || 0) + 1; r._nr = numbering[r.unit]; }
  for (const r of regs) {
    const u = UNITS.get(r.unit);
    if (r.unit !== curUnit) {
      if (curUnit) h += `</table>`;
      curUnit = r.unit;
      h += `<h3>${esc(u.o)} · ${esc(u.f.join("–"))} · ${esc(unitName(u))}${isProposed(u) ? " (foreslået navn)" : ""}${u.real ? ` · tegning side ${esc(u.id)}` : ""}</h3>
        <table><tr><th style="width:34px">Nr.</th><th style="width:22%">Type / rum</th>${cats.map((k) => `<th>${COLS[k][0]}</th>`).join("")}</tr>`;
    }
    let ph = "";
    if (o.photos === "all" || (o.photos === "dev" && relDev(r))) {
      for (const pid of r.photos) {
        const p = await getPhoto(pid); if (!p) continue;
        let src; if (embed) src = await blobToDataUrl(p.blob); else { src = URL.createObjectURL(p.blob); repUrls.push(src); }
        ph += `<img src="${src}" alt="">`;
      }
    }
    h += `<tr><td>${r._nr}</td><td><b>${esc(typeLabel(r))}</b><br>${esc(r.room)}</td>
      ${cats.map((k) => `<td>${r[k] ? `<span class="afv">AFVIGELSE</span>` : COLS[k][2]}${r[COLS[k][1]] ? `<br>${esc(r[COLS[k][1]])}` : ""}</td>`).join("")}</tr>
      ${ph ? `<tr><td></td><td colspan="${1 + cats.length}"><div class="ph">${ph}</div></td></tr>` : ""}`;
    n++;
  }
  if (curUnit) h += `</table>`;
  h += `</div>`;
  return h;
}

/* ---------------- Backup (ZIP uden komprimering) ---------------- */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
async function zipBlob(files) { // files: [{name, data:Uint8Array}]
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dt, true); lh.setUint16(12, dd, true); lh.setUint32(14, crc, true); lh.setUint32(18, sz, true); lh.setUint32(22, sz, true);
    lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, nm, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dt, true); ch.setUint16(14, dd, true); ch.setUint32(16, crc, true); ch.setUint32(20, sz, true); ch.setUint32(24, sz, true);
    ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    central.push(ch.buffer, nm);
    off += 30 + nm.length + sz;
  }
  const cs = central.reduce((a, b) => a + b.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cs, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}
async function unzip(file) {
  const buf = new Uint8Array(await file.arrayBuffer()), dv = new DataView(buf.buffer);
  let e = buf.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("Ikke en gyldig backup-fil");
  const count = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  const dec = new TextDecoder(), out = {};
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("Beskadiget backup-fil");
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nl));
    if (method !== 0) throw new Error("Backup-filen er pakket om af et andet program. Brug den originale fil.");
    const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
    out[name] = buf.subarray(ds, ds + size);
    p += 46 + nl + xl + cl;
  }
  return out;
}
async function makeBackup() {
  toast("Laver backup …", 10000);
  const PRIVATE = (k) => k === "session" || k === "syncInit" || k === "dirtyMeta" || k === "pendingDel" || k.startsWith("cursor:");
  const regs = await dbGetAll("regs"), photos = await dbGetAll("photos"), meta = (await dbGetAll("meta")).filter((x) => !PRIVATE(x.key));
  const files = [];
  const pmeta = [];
  for (const p of photos) { files.push({ name: `billeder/${p.id}.jpg`, data: new Uint8Array(await p.blob.arrayBuffer()) }); pmeta.push({ id: p.id, reg: p.reg, created: p.created }); }
  const data = { app: "sp2-daasekontrol", format: 1, exported: nowIso(), regs, photos: pmeta, meta };
  files.unshift({ name: "data.json", data: new TextEncoder().encode(JSON.stringify(data, null, 1)) });
  const blob = await zipBlob(files);
  $("#toast").hidden = true;
  const ok = await offerFile(blob, `SP2-backup-${today()}.zip`, `Backup med ${regs.length} registreringer og ${photos.length} billeder er klar.`);
  if (ok) { await metaSet("lastBackup", nowIso()); if (parseRoute()[0] === "menu") render(); }
}
async function restoreBackup(file) {
  try {
    const z = await unzip(file);
    if (!z["data.json"]) throw new Error("Filen er ikke en SP2-backup");
    const data = JSON.parse(new TextDecoder().decode(z["data.json"]));
    if (data.app !== "sp2-daasekontrol") throw new Error("Filen er ikke en SP2-backup");
    if (!(await confirmBox(`Backup fra ${fmtDate(data.exported)} med ${data.regs.length} registreringer.\n\nDen flettes ind i det, der allerede er på telefonen. Intet bliver slettet. Er samme registrering ændret begge steder, beholdes den nyeste udgave.`, "Gendan", "primary"))) return;
    let added = 0, updated = 0, ph = 0;
    for (const p of data.photos) {
      if (await dbGet("photos", p.id)) continue;
      const bytes = z[`billeder/${p.id}.jpg`]; if (!bytes) continue;
      await dbPut("photos", { ...p, blob: new Blob([bytes.slice()], { type: "image/jpeg" }) }); ph++;
    }
    for (const r of data.regs) {
      const ex = await dbGet("regs", r.id);
      normReg(r);
      if (!ex) { await dbPut("regs", r); added++; }
      else if ((r.updated || "") > (ex.updated || "")) { await dbPut("regs", { ...r, photos: [...new Set([...r.photos, ...ex.photos])] }); updated++; }
    }
    const m = Object.fromEntries(data.meta.map((x) => [x.key, x.value]));
    const names = await metaGet("names", {}); await metaSet("names", { ...(m.names || {}), ...names });
    const conf = await metaGet("confirmed", {}); await metaSet("confirmed", { ...(m.confirmed || {}), ...conf });
    const tag = await metaGet("tag", {});
    for (const [k, v] of Object.entries(m.tag || {})) { if (!v || !v.trim()) continue; if (!tag[k] || !tag[k].trim()) tag[k] = v; else if (!tag[k].includes(v)) tag[k] = tag[k] + "\n--- fra backup ---\n" + v; }
    await metaSet("tag", tag);
    if (m.materials) { const cur = await metaGet("materials", {}); for (const [k, v] of Object.entries(m.materials)) if (!cur[k] || (v.updated || "") > (cur[k].updated || "")) cur[k] = v; await metaSet("materials", cur); }
    await loadAll();
    if (syncConfigured() && SESSION) { await markAllDirty(); syncSoon(500); }
    await dialog(`Gendannelse færdig.\n${added} nye registreringer, ${updated} opdateret, ${ph} billeder tilføjet.`, [{ label: "OK", value: 1, cls: "primary" }]);
    render();
  } catch (e) { console.error(e); dialog("Kunne ikke gendanne: " + e.message, [{ label: "OK", value: 1 }]); }
}

/* ---------------- Service worker og opdatering ---------------- */
function swVersion() {
  return new Promise((res) => {
    const c = navigator.serviceWorker?.controller; if (!c) return res(null);
    const ch = new MessageChannel(); ch.port1.onmessage = (e) => res(e.data); c.postMessage("version", [ch.port2]); setTimeout(() => res(null), 1500);
  });
}
async function initSW() {
  if (!("serviceWorker" in navigator)) return;
  let reloading = false, updateRequested = false;
  // Genindlæs kun når brugeren selv har trykket "Opdater nu" (ikke ved første installation)
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!(updateRequested || window.__swUpdateRequested) || reloading) return; reloading = true; location.reload(); });
  try {
    const reg = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
    const showUpdate = (w) => {
      $("#updateBar").hidden = false;
      $("#btnUpdate").onclick = async () => { await saveDraft(); updateRequested = true; $("#btnUpdate").textContent = "Opdaterer …"; w.postMessage("skipWaiting"); };
    };
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      w?.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) showUpdate(w); });
    });
    const check = () => reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    setInterval(check, 30 * 60 * 1000);
  } catch (e) { console.warn("SW fejlede", e); }
}

/* ---------------- Start ---------------- */
(async function start() {
  try { await loadAll(); } catch (e) { $("#main").innerHTML = `<div class="card">Kan ikke åbne den lokale database: ${esc(e.message)}<br>Privat browsing understøttes ikke.</div>`; return; }
  try { await initSync(); } catch (e) { console.warn(e); }
  render();
  initSW();
  try { if (REGS.size) await navigator.storage?.persist?.(); } catch {}
})();

/* ---------------- Timer (løn og fakturering) ----------------
 * Ét felt pr. person pr. dag, delt på ugenumre. Hver ser sine egne; Morten ser alle bag
 * samme kode som ekstraarbejde-oversigten. Gemmes i den delte liste som kind "hours". */
const isHours = (x) => x.kind === "hours" && !x.deleted;
const hoursId = (pid, date) => `hours:${pid.replace(/^person:/, "")}:${date}`;
const parseH = (v) => { const n = parseFloat(String(v).replace(",", ".").trim()); return Number.isFinite(n) && n >= 0 && n <= 24 ? Math.round(n * 4) / 4 : null; };
const fmtHr = (n) => n ? String(n).replace(".", ",") : "";
const mondayOf = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const HDAYS = ["Man", "Tir", "Ons", "Tor", "Fre", "Lør", "Søn"], HDAYS_L = ["Mandag", "Tirsdag", "Onsdag", "Torsdag", "Fredag", "Lørdag", "Søndag"];
const MON_S = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const hTxt = (v) => `${v ? fmtHr(v) : "0"} ${v === 1 ? "time" : "timer"}`;
let hoursWeek = null, hoursSeg = "mine";
async function hoursUnlocked(store) {
  const lock = store["extralock"] && !store["extralock"].deleted ? store["extralock"] : null;
  return !!lock && (await metaGet("extraUnlocked", "")) === lock.hash;
}
function weekBar() {
  const mon = hoursWeek, sun = addDays(mon, 6), f = (d) => `${d.getDate()}/${d.getMonth() + 1}`;
  return `<div class="weekbar"><button class="btn small" id="wPrev" aria-label="Forrige uge">‹</button>
    <button class="wlabel" id="wNow"><b>Uge ${isoWeek(mon)}</b><span>${f(mon)} – ${f(sun)}</span></button>
    <button class="btn small" id="wNext" aria-label="Næste uge">›</button></div>`;
}
function bindWeekBar(redraw) {
  $("#wPrev").onclick = () => { hoursWeek = addDays(hoursWeek, -7); redraw(); };
  $("#wNext").onclick = () => { hoursWeek = addDays(hoursWeek, 7); redraw(); };
  $("#wNow").onclick = () => { hoursWeek = mondayOf(new Date()); redraw(); };
}
// Godkendelse af en uge: kind "hoursok", én pr. person pr. uge. Godkendt uge kan kun rettes af Morten.
const okId = (pid, mon) => `hoursok:${pid.replace(/^person:/, "")}:${ymd(mon)}`;
const weekOk = (store, pid, mon) => { const x = store[okId(pid, mon)]; return x && !x.deleted ? x : null; };
// Påmindelse i appen: mangler der timer på hverdage i den forløbne/igangværende uge?
function hoursMissing(store, pid) {
  const now = new Date(), today = ymd(now), wd = (now.getDay() + 6) % 7; // 0 = mandag
  const check = (mon, uptoIdx) => { const miss = []; for (let i = 0; i <= Math.min(uptoIdx, 4); i++) { const d = ymd(addDays(mon, i)); if (d > today) break; const x = store[hoursId(pid, d)]; if (!x || x.deleted || (!x.h && !x.off)) miss.push(i); } return miss; };
  const thisMon = mondayOf(now), lastMon = addDays(thisMon, -7);
  if (wd <= 1 && !weekOk(store, pid, lastMon)) { const m = check(lastMon, 4); if (m.length) return { mon: lastMon, days: m }; }
  if (wd >= 4) { const m = check(thisMon, 4); if (m.length) return { mon: thisMon, days: m }; }
  return null;
}
function hoursReminderHtml(store) {
  if (!MY_NAME) return "";
  const r = hoursMissing(store, personId(MY_NAME)); if (!r) return "";
  return `<button class="hremind" data-hweek="${ymd(r.mon)}">⏰ Husk timer for uge ${isoWeek(r.mon)} – mangler ${r.days.map((i) => HDAYS[i].toLowerCase()).join(", ")}<span>›</span></button>`;
}
function bindHoursReminder(m) { m.querySelectorAll("[data-hweek]").forEach((b) => b.onclick = () => { hoursWeek = parseYmd(b.dataset.hweek); hoursSeg = "mine"; go("/timer"); }); }
async function viewHours(m, who) {
  const my = renderSeq;
  if (!hoursWeek) hoursWeek = mondayOf(new Date());
  const store = await metaGet("materials", {});
  if (my !== renderSeq) return;
  if (!MY_NAME && !who) {
    setTop("Timer", "", false, PLADS.short);
    m.innerHTML = `<div class="card"><b>Skriv dit navn først</b><div class="small muted">Timer gemmes på dit navn. Forbind med den fælles kode på forsiden.</div><div class="btnrow"><button class="btn primary" data-go="/">Til forsiden</button></div></div>`; return;
  }
  const people = peopleOf(store);
  if (who && !canSeeAllHours()) who = null;
  if (who) return viewHoursWeek(m, store, who, people.find((p) => p.id === who)?.name || who.replace(/^person:/, ""), true);
  setTop("Timer", "", false, PLADS.short);
  if (!canSeeAllHours()) hoursSeg = "mine"; // "Alle" er kun for Morten og Daniel
  let h = canSeeAllHours() ? `<div class="seg"><button class="${hoursSeg === "mine" ? "on" : ""}" data-hseg="mine">Mine</button><button class="${hoursSeg === "alle" ? "on" : ""}" data-hseg="alle">Alle</button></div>` : "";
  if (hoursSeg === "alle") {
    const days = [...Array(7)].map((_, i) => ymd(addDays(hoursWeek, i)));
    const hs = Object.values(store).filter(isHours);
    const names = new Map(people.map((p) => [p.id, p.name]));
    for (const x of hs) if (!names.has(x.person)) names.set(x.person, x.name || x.person.replace(/^person:/, ""));
    h += weekBar() + `<div class="htable"><div class="hrow hhead"><span>Navn</span>${HDAYS.map((d) => `<span>${d.slice(0, 2)}</span>`).join("")}<span>Ialt</span></div>`;
    let tot = 0;
    for (const [pid, name] of names) {
      const xs = days.map((d) => store[hoursId(pid, d)]).map((x) => x && !x.deleted ? x : null), v = xs.map((x) => x ? x.h || 0 : 0), sum = v.reduce((a, b) => a + b, 0); tot += sum;
      const ok = weekOk(store, pid, hoursWeek);
      h += `<button class="hrow${ok ? " ok" : ""}" data-go="/timer/${encodeURIComponent(pid)}"><span class="hn">${ok ? "✓ " : ""}${esc(name)}</span>${xs.map((x, i) => x && x.off ? `<span class="hoff">${x.off === "syg" ? "S" : "F"}</span>` : `<span>${fmtHr(v[i])}</span>`).join("")}<span class="hs">${fmtHr(sum) || "0"}</span></button>`;
    }
    h += `<div class="hrow hfoot"><span>I alt</span>${days.map(() => "<span></span>").join("")}<span class="hs">${fmtHr(tot) || "0"}</span></div></div>
      <p class="small muted">S = syg · F = fri. ✓ = ugen er godkendt. Tryk på et navn for at se ugen${isBoss() ? ", rette og godkende" : ""}.</p>
      ${canSeeAllHours() ? `<div class="btnrow"><button class="btn" id="hCsv">⬇︎ Hent måned som regneark (CSV)</button></div>` : ""}`;
    m.innerHTML = h; bindSeg(m); bindWeekBar(() => viewHours(m));
    const cv = $("#hCsv"); if (cv) cv.onclick = () => hoursCsv(store, names);
    return;
  }
  m.innerHTML = h + hoursReminderHtml(store) + `<div id="hWeek"></div>`; bindSeg(m); bindHoursReminder(m);
  viewHoursWeek($("#hWeek"), store, personId(MY_NAME), MY_NAME, false);
}
function bindSeg(m) { m.querySelectorAll("[data-hseg]").forEach((b) => b.onclick = () => { hoursSeg = b.dataset.hseg; viewHours(m); }); }
const dayTxt = (x) => x && x.off ? OFF_TXT[x.off] : hTxt(x ? x.h : 0);
function viewHoursWeek(el, store, pid, name, other) {
  if (other) setTop(name, "Timer", true, "Timer › Alle");
  const days = [...Array(7)].map((_, i) => addDays(hoursWeek, i)), today = ymd(new Date());
  const get = (d) => { const x = store[hoursId(pid, ymd(d))]; return x && !x.deleted ? x : null; };
  const sum = () => days.reduce((a, d) => a + ((get(d) || {}).h || 0), 0);
  const ok = weekOk(store, pid, hoursWeek);
  const canEdit = isBoss() || (!other && !ok);
  el.innerHTML = weekBar() + (ok ? `<div class="hokbar">✓ Uge ${isoWeek(hoursWeek)} er godkendt og lukket</div>` : "")
    + `<div class="hdays">${days.map((d, i) => { const x = get(d), k = ymd(d);
      return `<button class="hday${i > 4 ? " we" : ""}${k === today ? " today" : ""}" data-d="${k}" data-lbl="${HDAYS_L[i]} ${d.getDate()}. ${MON_S[d.getMonth()]}"${canEdit ? "" : " disabled"}>
        <span class="hdl"><b>${HDAYS_L[i]}</b><span>${d.getDate()}. ${MON_S[d.getMonth()]}</span></span>
        <span class="hval${x ? " has" : ""}${x && x.off ? " off" : ""}">${dayTxt(x)}</span></button>`; }).join("")}</div>
    <div class="hsum">Uge ${isoWeek(hoursWeek)} i alt: <b id="hSum">${fmtHr(sum()) || "0"}</b> timer</div>
    ${isBoss() ? `<div class="btnrow"><button class="btn ${ok ? "" : "primary"}" id="hOk">${ok ? "Fjern godkendelse" : `✓ Godkend uge ${isoWeek(hoursWeek)}`}</button></div>` : ""}`;
  const redraw = () => other ? viewHours($("#main"), pid) : viewHoursWeek(el, store, pid, name, false);
  bindWeekBar(redraw);
  const okb = $("#hOk"); if (okb) okb.onclick = async () => {
    const id = okId(pid, hoursWeek), x = { ...(store[id] || { id, kind: "hoursok", person: pid, week: ymd(hoursWeek), created: nowIso() }), by: MY_NAME || "", at: nowIso(), updated: nowIso(), deleted: !!ok };
    store[id] = x; await saveMat(x); toast(ok ? "Godkendelse fjernet" : `Uge ${isoWeek(hoursWeek)} godkendt`); redraw();
  };
  el.querySelectorAll(".hday").forEach((btn) => btn.onclick = async () => {
    if (!canEdit) return;
    const k = btn.dataset.d, id = hoursId(pid, k), old = store[id];
    const v = await pickHours(old && !old.deleted ? (old.off || old.h) : 0, btn.dataset.lbl, 16, true);
    if (v === null) return;
    const offV = OFF_TXT[v] ? v : "";
    const x = { ...(old || { id, kind: "hours", person: pid, name, date: k, created: nowIso() }), h: offV ? 0 : v, off: offV, by: MY_NAME || "", updated: nowIso(), deleted: !v };
    store[id] = x; await saveMat(x);
    const hv = btn.querySelector(".hval"); hv.textContent = dayTxt(x); hv.classList.toggle("has", !!v); hv.classList.toggle("off", !!offV);
    $("#hSum").textContent = fmtHr(sum()) || "0";
  });
}
// Rullehjul med timer i halve timer (0–16)
// off = true: "Syg" og "Fri" øverst på hjulet (kun på timesedlen)
const OFF_TXT = { syg: "Syg", fri: "Fri" };
function pickHours(cur, title, max = 16, off = false) {
  return new Promise((done) => {
    const vals = off ? ["syg", "fri"] : []; for (let v = 0; v <= max; v += 0.5) vals.push(v);
    const IH = 52, ov = document.createElement("div");
    ov.className = "calov";
    ov.innerHTML = `<div class="calbox hpick" role="dialog" aria-label="Vælg timer"><div class="caltitle">${esc(title)}</div>
      <div class="wheel"><div class="wsel" aria-hidden="true"></div><div class="wlist" tabindex="0">${vals.map((v) => `<div class="witem${OFF_TXT[v] ? " woff" : ""}" data-v="${v}">${OFF_TXT[v] || hTxt(v)}</div>`).join("")}</div></div>
      <div class="small muted" style="text-align:center">Rul og tryk OK · 0 sletter dagen</div>
      <div class="btnrow"><button class="btn" data-x="no">Annullér</button><button class="btn primary" data-x="ok">OK</button></div></div>`;
    document.body.appendChild(ov);
    const list = ov.querySelector(".wlist");
    const idx = () => Math.max(0, Math.min(vals.length - 1, Math.round(list.scrollTop / IH)));
    let last = -1;
    const mark = () => { const i = idx(); if (i === last) return; if (last >= 0) haptic(); last = i; list.querySelectorAll(".witem").forEach((e, j) => e.classList.toggle("on", j === i)); };
    requestAnimationFrame(() => { const ci = OFF_TXT[cur] ? vals.indexOf(cur) : vals.indexOf(Number(cur) || 0); list.scrollTop = (cur && ci >= 0 ? ci : vals.indexOf(7.5)) * IH; mark(); });
    list.onscroll = mark;
    list.querySelectorAll(".witem").forEach((e, j) => e.onclick = () => list.scrollTo({ top: j * IH, behavior: "smooth" }));
    const close = (v) => { ov.remove(); done(v); };
    ov.onclick = (e) => { if (e.target === ov) close(null); const x = e.target.closest("[data-x]"); if (x) close(x.dataset.x === "ok" ? vals[idx()] : null); };
  });
}
function hoursCsv(store, names) {
  const y = hoursWeek.getFullYear(), mo = hoursWeek.getMonth(), pre = `${y}-${String(mo + 1).padStart(2, "0")}`;
  const rows = [["Navn", "Dato", "Uge", "Timer"]];
  const hs = Object.values(store).filter((x) => isHours(x) && x.date.startsWith(pre)).sort((a, b) => (names.get(a.person) || "").localeCompare(names.get(b.person) || "", "da") || a.date.localeCompare(b.date));
  for (const x of hs) { const [yy, mm, dd] = x.date.split("-").map(Number); rows.push([names.get(x.person) || x.name, `${dd}-${mm}-${yy}`, isoWeek(new Date(yy, mm - 1, dd)), x.off ? OFF_TXT[x.off] : String(x.h).replace(".", ",")]); }
  const csv = "\ufeff" + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `Timer ${PLADS.short} ${pre}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------- Ny opgave (popup) ---------------- */
// Hvor: alfabetisk – bygning, dens opgange og evt. "kld." (kun bygninger med kælder)
function whereOptions(cur) {
  const coll = new Intl.Collator("da", { numeric: true });
  const groups = [];
  for (const b of [...BUILDINGS].sort(coll.compare)) {
    const vals = [];
    const ops = [...OPG.values()].filter((o) => o.b === b).sort((x, y) => coll.compare(x.id, y.id));
    if (ops.length > 1 || !ops.length || ops[0].id !== b) vals.push(b);
    for (const o of ops) vals.push(o.id);
    if (ops.some((o) => o.floors.includes("Kælder") && plansFor(o.id, "Kælder").length)) vals.push(`${b} kld.`);
    groups.push([b, [...new Set(vals)]]);
  }
  const all = groups.flatMap((g) => g[1]), opt = (v) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(v)}</option>`;
  return `<option value="">Ikke angivet</option>${opt("Hele pladsen")}` + groups.map(([b, vs]) => `<optgroup label="Bygning ${esc(b)}">${vs.map(opt).join("")}</optgroup>`).join("") +
    (cur && !all.includes(cur) && cur !== "Hele pladsen" ? opt(cur) : "");
}
function newTaskDialog(store, lists, def) {
  return new Promise((done) => {
    const blobs = []; let deadline = "", isExtra = false;
    const ov = document.createElement("div");
    ov.className = "calov";
    ov.innerHTML = `<div class="calbox ntask" role="dialog" aria-label="Ny opgave">
      <div class="nthead"><b>Ny opgave</b><button class="ntx" data-x="no" aria-label="Luk">✕</button></div>
      <div class="ntbody">
        <label class="lbl" for="ntText">Opgave</label>
        <textarea id="ntText" rows="2" placeholder="Hvad skal laves?"></textarea>
        <label class="lbl" for="ntWhere">Hvor</label>
        <select id="ntWhere">${whereOptions("")}</select>
        ${lists.length > 1 ? `<label class="lbl" for="ntList">Til</label><select id="ntList">${lists.map((l) => `<option value="${esc(l.id)}"${l.id === def ? " selected" : ""}>${esc(l.name)}</option>`).join("")}</select>` : ""}
        <label class="lbl">Deadline</label>
        <button class="btn dlbtn" id="ntDl">＋ Vælg deadline (valgfri)</button>
        <button class="check" id="ntExtra" style="margin-top:12px"><span class="box"></span><span>Det er ekstraarbejde</span></button>
        <label class="lbl" for="ntNote">Noter (valgfri)</label>
        <textarea id="ntNote" rows="3" placeholder="Fx hvad der skal bruges, hvem man skal tale med …"></textarea>
        <div class="thumbs" id="ntThumbs"></div>
        <button class="btn yellow" id="ntPhoto" style="margin-top:8px">＋ Billede</button>
        <input type="file" id="ntFile" accept="image/*" multiple hidden>
        <div id="ntBusy" class="small" hidden><span class="spinner"></span> Komprimerer billede …</div>
      </div>
      <div class="btnrow ntfoot"><button class="btn" data-x="no">Annullér</button><button class="btn primary" id="ntSave">Gem opgave</button></div></div>`;
    document.body.appendChild(ov);
    const q = (sel) => ov.querySelector(sel);
    setTimeout(() => q("#ntText").focus(), 50);
    const close = (v) => { ov.remove(); done(v); };
    ov.addEventListener("click", (e) => { const x = e.target.closest("[data-x]"); if (x) close(false); });
    q("#ntDl").onclick = async () => {
      const v = await pickDate(deadline); if (v === null) return; deadline = v;
      q("#ntDl").textContent = v ? `⏰ ${fmtDeadline(v)} (${parseYmd(v).toLocaleDateString("da-DK")}) – tryk for at ændre` : "＋ Vælg deadline (valgfri)";
    };
    q("#ntExtra").onclick = () => { isExtra = !isExtra; q("#ntExtra").classList.toggle("on", isExtra); q("#ntExtra .box").textContent = isExtra ? "✓" : ""; };
    const thumbs = () => { q("#ntThumbs").innerHTML = blobs.map((b, i) => `<span class="thumb"><img src="${URL.createObjectURL(b)}" alt="Billede ${i + 1}"></span>`).join(""); };
    q("#ntPhoto").onclick = () => q("#ntFile").click();
    q("#ntFile").onchange = (e) => addPhotoFiles(e, "#ntBusy", async (blob) => { blobs.push(blob); thumbs(); });
    q("#ntSave").onclick = async () => {
      const text = q("#ntText").value.replace(/\s+/g, " ").trim();
      if (!text) { q("#ntText").focus(); return toast("Skriv hvad opgaven går ud på"); }
      const id = uid(), photos = [];
      for (const blob of blobs) { const pid = uid(); await dbPut("photos", { id: pid, reg: "task:" + id, blob, created: nowIso() }); photos.push(pid); }
      const list = q("#ntList") ? q("#ntList").value : def;
      await saveMat({ id, kind: "task", list, text, where: q("#ntWhere").value, deadline, isExtra, note: q("#ntNote").value.trim(), photos, done: false, by: MY_NAME || "", created: nowIso() });
      toast("Opgaven er gemt"); close(true);
    };
  });
}
