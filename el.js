/* Stejlepladsen etape 2 – eltegninger (kabeltræk)
 *
 * Kabeltræk-tegningerne laves uden for appen og hentes ind som en zip-pakke (manifest.json + ét JPEG pr. bolig).
 * De ligger først som KLADDE, som kun ses i den låste undermenu "Eltegninger" (samme kode som oversigten over
 * ekstraarbejde). Her kan der tegnes rettelser oven på tegningen (grøn streg = ny føring, bølget = fjernes,
 * pil = tilgang, tekst), og rettelserne kan hentes ud som en pakke. "Godkend tegning endeligt" lægger tegningen
 * på boligen, hvor hele holdet kan se den.
 *
 * Lager: én post pr. bolig i den delte liste (kind: "el", id "el:<bolig>") med
 *   draft / pub: { pid, rev, w, h, mm (mm pr. pixel), fit [x0,y0,x1,y1], ptw, pth (arkets mål i PDF-punkter), at }
 *   marks: [{ t: "ny"|"vaek"|"pil"|"txt", p: [[u,v] …] (0–1 af billedet), s: tekst }], note
 * Selve billedet ligger som et "billede" (photos) med id = pid og deles som de andre billeder.
 * Bemærk: låsen skjuler kladderne i appen – den er ikke en kryptering.
 */
"use strict";
let EL = {};                       // bolig-id -> post
const EL_GREEN = "#0a9a3c";
const elUrls = new Map();          // pid -> blob-url
const isElSrc = (s) => typeof s === "string" && s.startsWith("el:");
const elParse = (src) => { const p = src.split(":"); return { unit: p[1], which: p[2] || "pub" }; };
const elInfo = (src) => { const { unit, which } = elParse(src); const r = EL[unit]; return (r && r[which]) || null; };
const elSrc = (unit, which) => `el:${unit}:${which}`;
async function elRefresh() {
  const s = await metaGet("materials", {}), o = {};
  for (const x of Object.values(s)) if (x.kind === "el" && !x.deleted && x.unit) o[x.unit] = x;
  EL = o;
}
async function elSave(rec) { EL[rec.unit] = rec; await saveMat(rec); }
async function elUrl(src) {
  const i = elInfo(src); if (!i) return null;
  if (elUrls.has(i.pid)) return elUrls.get(i.pid);
  const p = await getPhoto(i.pid); if (!p) return null;
  const u = URL.createObjectURL(p.blob); elUrls.set(i.pid, u); return u;
}
function elDraw(unit, which) {
  const u = UNITS.get(unit), i = EL[unit] && EL[unit][which]; if (!u || !i) return null;
  return { src: elSrc(unit, which), title: `${u.o} ${unitName(u)} – kabeltræk rev. ${i.rev}${which === "draft" ? " (kladde)" : ""}` };
}
// Godkendte tegninger hentes ned på alle telefoner, så de også virker uden dækning
async function elPrefetch() {
  if (!syncConfigured() || !SESSION || !navigator.onLine) return;
  await elRefresh();
  for (const r of Object.values(EL)) if (r.pub && r.pub.pid && !(await dbGet("photos", r.pub.pid))) await getPhoto(r.pub.pid);
}

/* ---------- Tegning af rettelser (fælles for viser, miniature og eksport) ---------- */
function elPath(x, pts) {
  x.beginPath(); x.moveTo(pts[0][0], pts[0][1]);
  if (pts.length < 3) { for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]); return; }
  for (let i = 1; i < pts.length - 1; i++) x.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
  x.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
}
function elWavy(pts, lw) {
  // Bølget streg langs stien: punkter med fast afstand, skubbet til siden med en sinus
  const out = [], step = lw * 0.9, amp = lw * 1.6, wl = lw * 9; let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], d = Math.hypot(bx - ax, by - ay); if (!d) continue;
    const nx = -(by - ay) / d, ny = (bx - ax) / d;
    for (let t = 0; t < d; t += step) { const o = Math.sin(((s + t) / wl) * 2 * Math.PI) * amp; out.push([ax + (bx - ax) * (t / d) + nx * o, ay + (by - ay) * (t / d) + ny * o]); }
    s += d;
  }
  out.push(pts[pts.length - 1]); return out;
}
function elPaintMarks(x, marks, W, H, lw) {
  x.save(); x.lineCap = "round"; x.lineJoin = "round"; x.strokeStyle = EL_GREEN; x.fillStyle = EL_GREEN; x.lineWidth = lw;
  for (const m of marks) {
    const pts = m.p.map(([u, v]) => [u * W, v * H]); if (!pts.length) continue;
    if (m.t === "ny") { if (pts.length > 1) { elPath(x, pts); x.stroke(); } }
    else if (m.t === "vaek") { if (pts.length > 1) { const w = elWavy(pts, lw); x.beginPath(); x.moveTo(w[0][0], w[0][1]); for (const q of w) x.lineTo(q[0], q[1]); x.stroke(); } }
    else if (m.t === "pil") {
      if (pts.length < 2) continue;
      const [a, b] = [pts[0], pts[pts.length - 1]], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / d, uy = (b[1] - a[1]) / d, hs = Math.min(lw * 5.5, d * 0.6);
      x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0] - ux * hs * 0.7, b[1] - uy * hs * 0.7); x.stroke();
      x.beginPath(); x.moveTo(b[0], b[1]); x.lineTo(b[0] - ux * hs - uy * hs * 0.5, b[1] - uy * hs + ux * hs * 0.5); x.lineTo(b[0] - ux * hs + uy * hs * 0.5, b[1] - uy * hs - ux * hs * 0.5); x.closePath(); x.fill();
    } else if (m.t === "txt") {
      const fs = lw * 6.5; x.font = `700 ${fs}px -apple-system, "Segoe UI", Arial, sans-serif`; x.textBaseline = "middle";
      const lines = String(m.s || "").split("\n");
      lines.forEach((ln, i) => {
        const y = pts[0][1] + i * fs * 1.2, tw = x.measureText(ln).width;
        x.fillStyle = "rgba(255,255,255,.88)"; x.fillRect(pts[0][0] - fs * 0.2, y - fs * 0.62, tw + fs * 0.4, fs * 1.24);
        x.fillStyle = EL_GREEN; x.fillText(ln, pts[0][0], y);
      });
      x.beginPath(); x.arc(pts[0][0] - fs * 0.45, pts[0][1], lw * 0.9, 0, 7); x.fill();
    }
  }
  x.restore();
}
const elBaseLw = (W) => W / 330; // ca. 10 px på et ark i 200 dpi

async function elLoadImage(src) {
  const url = await elUrl(src); if (!url) throw new Error("Tegningen er ikke hentet");
  const img = new Image(); img.decoding = "async"; img.src = url; await img.decode(); return img;
}
// Miniature: udsnit af tegningen (uden titelfelt) med evt. rettelser
async function elThumb(canvas, src, marks) {
  if (!canvas) return;
  const txt = canvas.parentElement.querySelector(".uthumbtxt");
  let img; try { img = await elLoadImage(src); } catch { if (txt) txt.textContent = navigator.onLine ? "⚡ Kabeltræk – tryk for at åbne" : "⚡ Kabeltræk – ikke hentet endnu (kræver dækning første gang)"; canvas.remove(); return; }
  if (!canvas.isConnected) return;
  const i = elInfo(src), f = (i && i.fit) || [0, 0, 1, 1], w = img.naturalWidth, h = img.naturalHeight;
  const sx = f[0] * w, sy = f[1] * h, sw = (f[2] - f[0]) * w, sh = (f[3] - f[1]) * h;
  const cw = canvas.parentElement.clientWidth || 360, dpr = Math.min(window.devicePixelRatio || 1, 3), ch = Math.min(cw * sh / sw, 520), k = Math.min(cw / sw, ch / sh);
  canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr); canvas.style.height = ch + "px";
  let srcCv = img, ssx = sx, ssy = sy, ssw = sw, ssh = sh;
  while (ssw / 2 > sw * k * dpr * 1.2) {
    const t = document.createElement("canvas"); t.width = Math.round(ssw / 2); t.height = Math.round(ssh / 2);
    const tx = t.getContext("2d"); tx.imageSmoothingQuality = "high"; tx.drawImage(srcCv, ssx, ssy, ssw, ssh, 0, 0, t.width, t.height);
    srcCv = t; ssx = 0; ssy = 0; ssw = t.width; ssh = t.height;
  }
  const x = canvas.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, canvas.width, canvas.height); x.imageSmoothingQuality = "high";
  const dw = sw * k * dpr, dh = sh * k * dpr, ox = (canvas.width - dw) / 2, oy = (canvas.height - dh) / 2;
  x.drawImage(srcCv, ssx, ssy, ssw, ssh, ox, oy, dw, dh);
  if (marks && marks.length) {
    const z = dw / sw; x.save(); x.beginPath(); x.rect(ox, oy, dw, dh); x.clip(); x.translate(ox - sx * z, oy - sy * z);
    elPaintMarks(x, marks, w * z, h * z, Math.max(elBaseLw(w) * z, 2 * dpr)); x.restore();
  }
}

/* ---------- Lås (samme kode som oversigten over ekstraarbejde) ---------- */
async function elLock() { const s = await metaGet("materials", {}); return s.extralock && !s.extralock.deleted ? s.extralock : null; }
async function elUnlocked() { const l = await elLock(); return !!l && (await metaGet("extraUnlocked", "")) === l.hash; }
async function elGate(m, again) {
  const lock = await elLock();
  if (!lock) {
    if (!isBoss()) { m.innerHTML = `<p class="muted">Eltegninger er ikke slået til.</p>`; return false; }
    m.innerHTML = `<div class="card"><b>Vælg en kode</b><div class="small muted">Koden låser både eltegninger og oversigten over ekstraarbejde. Den deles ikke med nogen, og telefonen husker den bagefter. Mindst 4 tegn.</div>
      <label class="lbl" for="lk1">Kode</label><input type="password" id="lk1" autocomplete="new-password">
      <label class="lbl" for="lk2">Gentag koden</label><input type="password" id="lk2" autocomplete="new-password">
      <div class="btnrow"><button class="btn primary" id="lkSet">Gem kode</button></div></div>`;
    $("#lkSet").onclick = async () => {
      const a = $("#lk1").value, b = $("#lk2").value;
      if (a.length < 4) return toast("Koden skal være mindst 4 tegn"); if (a !== b) return toast("De to koder er ikke ens");
      const salt = uid(), hash = await sha256hex(salt + a);
      await saveMat({ id: "extralock", kind: "extralock", salt, hash, created: nowIso() }); await metaSet("extraUnlocked", hash);
      toast("Koden er gemt"); again();
    };
    return false;
  }
  if ((await metaGet("extraUnlocked", "")) === lock.hash) return true;
  m.innerHTML = `<div class="card"><b>🔒 Eltegninger er låst</b><div class="small muted">Samme kode som oversigten over ekstraarbejde.</div><label class="lbl" for="lkIn">Kode</label><input type="password" id="lkIn" autocomplete="current-password">
    <div class="btnrow"><button class="btn primary" id="lkGo">Lås op</button></div></div>`;
  const go_ = async () => { if ((await sha256hex(lock.salt + $("#lkIn").value)) === lock.hash) { await metaSet("extraUnlocked", lock.hash); again(); } else toast("Forkert kode"); };
  $("#lkGo").onclick = go_; $("#lkIn").onkeydown = (e) => { if (e.key === "Enter") go_(); };
  return false;
}

/* ---------- Visninger ---------- */
function elBadges(unit) {
  const r = EL[unit]; if (!r || (!r.draft && !r.pub)) return `<span class="badge">Ingen tegning</span>`;
  const n = (r.marks || []).length;
  return (r.pub ? `<span class="badge b-ok">✓ Godkendt rev. ${esc(r.pub.rev)}</span>` : "") + (r.draft ? `<span class="badge b-prop">Kladde rev. ${esc(r.draft.rev)}</span>` : "")
    + (r.draft && n ? `<span class="badge b-afv">${n} rettelse${n === 1 ? "" : "r"}</span>` : "") + (r.draft && r.note ? `<span class="badge">💬 note</span>` : "");
}
const elHasFix = (r) => r && r.draft && ((r.marks || []).length || (r.note || "").trim());
function elCount(units) {
  let draft = 0, pub = 0, fix = 0;
  for (const u of units) { const r = EL[u.id]; if (!r) continue; if (r.draft) draft++; if (r.pub) pub++; if (elHasFix(r)) fix++; }
  return { draft, pub, fix };
}
// Knap på forsiden – vises kun for Morten (eller når låsen er åbnet på telefonen)
function elHomeHtml(unlocked) {
  if (!unlocked && !(MY_NAME && normName(MY_NAME) === "morten")) return "";
  const c = elCount([...UNITS.values()].filter((u) => u.real));
  return `<button class="row" data-go="/el"><div class="main"><div class="name">⚡ Eltegninger (kabeltræk) 🔒</div>
    <div class="sub">Kun for Morten · ${c.draft} kladde${c.draft === 1 ? "" : "r"} · ${c.pub} godkendt${c.fix ? ` · ${c.fix} med rettelser` : ""}</div></div><span class="chev">›</span></button>`;
}
// På boligsiden: den godkendte kabeltræk-tegning (for hele holdet)
function elUnitHtml(u) {
  const d = u.real && elDraw(u.id, "pub"); if (!d) return "";
  return `<button class="uthumb" data-draw="${esc(d.src)}" data-dtitle="${esc(d.title)}" data-unit="${esc(u.id)}"><canvas id="elThumb"></canvas><span class="uthumbtxt">⚡ Kabeltræk rev. ${esc(EL[u.id].pub.rev)} · tryk for stor tegning</span></button>`;
}
async function viewEl(m, p) {
  const my = renderSeq;
  setTop("Eltegninger", "Kabeltræk · kun for Morten");
  if (!(await elGate(m, () => render()))) return;
  if (my !== renderSeq) return;
  if (p[1] === "o" && OPG.has(p[2])) return elViewOpg(m, p[2]);
  if (p[1] === "u" && UNITS.has(p[2]) && UNITS.get(p[2]).real) return elViewUnit(m, p[2]);
  return elViewHome(m);
}
function elViewHome(m) {
  const all = [...UNITS.values()].filter((u) => u.real), c = elCount(all), fix = all.filter((u) => elHasFix(EL[u.id]));
  let h = `<div class="card small">Nye tegninger fra Claude hentes med knappen herunder og ligger som <b>kladde</b>, indtil du trykker <b>Godkend tegning endeligt</b> på boligen. Først da kan de andre se den.
    <div style="margin-top:6px"><b>${c.draft}</b> kladde${c.draft === 1 ? "" : "r"} · <b>${c.pub}</b> godkendt af ${all.length} boliger</div></div>
    <div class="btnrow"><button class="btn primary" id="elNew">🔄 Hent nye tegninger</button></div>
    <div class="card small">${fix.length ? `<b>${fix.length} bolig${fix.length === 1 ? "" : "er"} har rettelser:</b> ${fix.map((u) => esc(u.id)).join(", ")}.<br>` : ""}Rettelser og bemærkninger deles automatisk. Skriv til Claude, hvilke boliger der skal rettes – der skal ikke sendes filer.</div>`;
  const tail = `<h2>Med filer (reserve)</h2><div class="btnrow"><button class="btn small" id="elImp">📥 Hent ind fra zip</button><input type="file" id="elImpFile" accept=".zip,application/zip" hidden><button class="btn small" id="elExp"${fix.length ? "" : " disabled"}>📤 Rettelser som zip</button></div>`;
  for (const b of BUILDINGS) {
    const ops = [...OPG.values()].filter((o) => o.b === b);
    h += `<h2>Bygning ${b}</h2><div class="grid">`;
    for (const o of ops) {
      const s = elCount(o.units);
      h += `<button class="tile" data-go="/el/o/${encodeURIComponent(o.id)}"><b>${esc(o.id)}</b>
        <span class="sub">${s.pub} / ${o.units.length} godkendt</span>
        <span class="sub">${s.draft ? `<span class="badge b-prop">${s.draft} kladde${s.draft === 1 ? "" : "r"}</span>` : "Ingen kladder"}${s.fix ? `<span class="badge b-afv">${s.fix} rettes</span>` : ""}</span></button>`;
    }
    h += `</div>`;
  }
  h += tail + `<div class="btnrow" style="margin-top:18px"><button class="btn small" id="elLockBtn">Lås eltegninger igen på denne telefon</button></div>`;
  m.innerHTML = h;
  $("#elNew").onclick = elFetchNew;
  $("#elImp").onclick = () => $("#elImpFile").click();
  $("#elImpFile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) elImport(f); };
  $("#elExp").onclick = () => elExport(fix.map((u) => u.id));
  $("#elLockBtn").onclick = async () => { await metaSet("extraUnlocked", ""); go("/"); };
}
function elViewOpg(m, opgId) {
  const o = OPG.get(opgId);
  setTop(`Eltegninger · ${opgId}`, "Kabeltræk · kun for Morten");
  const fix = o.units.filter((u) => elHasFix(EL[u.id]));
  let h = "";
  for (const f of o.floors) {
    const list = unitsOn(opgId, f).filter((u) => u.real && u.f[0] === f); if (!list.length) continue;
    h += `<h2>${esc(f)}</h2><div class="list">`;
    for (const u of list) h += `<button class="row" data-go="/el/u/${encodeURIComponent(u.id)}"><div class="main"><div class="name">${esc(unitName(u))}</div>
      <div class="sub">Side ${esc(u.id)} · ${esc(u.k)}</div><div>${elBadges(u.id)}</div></div><span class="chev">›</span></button>`;
    h += `</div>`;
  }
  h += `<div class="btnrow" style="margin-top:14px"><button class="btn" id="elExp"${fix.length ? "" : " disabled"}>📤 Rettelsespakke for ${esc(opgId)}${fix.length ? ` (${fix.length})` : ""}</button></div>`;
  m.innerHTML = h;
  $("#elExp").onclick = () => elExport(fix.map((u) => u.id));
}
function elViewUnit(m, unit) {
  const u = UNITS.get(unit), r = EL[unit];
  setTop(`${u.o} · ${unitName(u)}`, `Eltegning · side ${u.id}`);
  if (!r || (!r.draft && !r.pub)) { m.innerHTML = `<div class="card">Der er ikke lagt en kabeltræk-tegning ind for denne bolig endnu.</div>`; return; }
  const n = (r.marks || []).length;
  let h = `<div>${elBadges(unit)}</div>`;
  if (r.draft) {
    const d = elDraw(unit, "draft");
    h += `<button class="uthumb" data-draw="${esc(d.src)}" data-dtitle="${esc(d.title)}" data-unit="${esc(unit)}"><canvas id="elThumbD"></canvas><span class="uthumbtxt">✏️ Kladde rev. ${esc(r.draft.rev)} · tryk for at åbne og rette</span></button>
      <label class="lbl" for="elNote">Bemærkning til rettelserne (valgfri)</label><textarea id="elNote" placeholder="Fx: UDV skal have eget kabel fra tavlen">${esc(r.note || "")}</textarea>
      <div class="btnrow"><button class="btn primary" id="elOk">✅ Godkend tegning endeligt</button></div>
      <div class="btnrow"><button class="btn small" id="elExp1"${elHasFix(r) ? "" : " disabled"}>📤 Rettelsespakke (kun denne)</button>${n ? `<button class="btn small danger" id="elClr">Slet de ${n} rettelser</button>` : ""}</div>`;
  }
  if (r.pub) {
    const d = elDraw(unit, "pub");
    h += `<div class="card"><b>✓ Godkendt rev. ${esc(r.pub.rev)}</b><div class="small muted">${fmtDate(r.pub.at)}${r.pub.by ? ` · ${esc(r.pub.by)}` : ""} · ligger på boligen, hvor hele holdet kan se den.</div>
      <div class="btnrow"><button class="btn small" data-draw="${esc(d.src)}" data-dtitle="${esc(d.title)}" data-unit="${esc(unit)}">Se den godkendte</button><button class="btn small" id="elBack">↩︎ Træk godkendelsen tilbage</button></div></div>`;
  }
  h += `<div class="btnrow"><button class="btn small" data-go="/u/${encodeURIComponent(unit)}">Gå til boligen</button></div>`;
  m.innerHTML = h;
  if (r.draft) {
    elThumb($("#elThumbD"), elSrc(unit, "draft"), r.marks || []);
    let t; $("#elNote").oninput = (e) => { clearTimeout(t); const v = e.target.value; t = setTimeout(() => { const cur = EL[unit]; if (cur) { cur.note = v; elSave(cur); } }, 500); };
    $("#elExp1").onclick = () => elExport([unit]);
    const c = $("#elClr"); if (c) c.onclick = async () => { if (!(await confirmBox(`Slet alle ${n} rettelser på kladden?`, "Slet rettelser"))) return; const cur = EL[unit]; cur.marks = []; await elSave(cur); render(); };
    $("#elOk").onclick = async () => {
      const cur = EL[unit];
      const q = (cur.marks || []).length ? `Der er ${cur.marks.length} rettelse${cur.marks.length === 1 ? "" : "r"} på kladden, som ikke er tegnet ind i tegningen. Godkender du nu, slettes rettelserne, og tegningen lægges ud, som den er.\n\nGodkend alligevel?`
        : `Godkend kabeltræk rev. ${cur.draft.rev} for ${u.o} ${unitName(u)} endeligt?\n\nTegningen bliver synlig for hele holdet på boligen.`;
      if (!(await confirmBox(q, "Godkend endeligt", "primary"))) return;
      const old = cur.pub && cur.pub.pid;
      cur.pub = { ...cur.draft, at: nowIso(), by: MY_NAME || "" }; cur.draft = null; cur.marks = []; cur.note = "";
      await elSave(cur);
      if (old && old !== cur.pub.pid) await dbDel("photos", old);
      toast("Godkendt – tegningen ligger nu på boligen", 3000); render();
    };
  }
  const bk = $("#elBack"); if (bk) bk.onclick = async () => {
    if (!(await confirmBox("Træk godkendelsen tilbage? Tegningen forsvinder fra boligen hos de andre og bliver til en kladde igen.", "Træk tilbage"))) return;
    const cur = EL[unit]; if (!cur.draft) { const { at: _a, by: _b, ...rest } = cur.pub; cur.draft = { ...rest, at: nowIso() }; }
    cur.pub = null; await elSave(cur); render();
  };
}

/* ---------- Hent tegninger ind ---------- */
async function elPutDraft(unit, i, rev, blob) {
  const pid = `el-${unit}-r${rev}`;
  await dbPut("photos", { id: pid, blob, uploaded: false, created: nowIso(), el: unit });
  if (elUrls.has(pid)) { URL.revokeObjectURL(elUrls.get(pid)); elUrls.delete(pid); }
  const rec = EL[unit] ? { ...EL[unit] } : { id: "el:" + unit, kind: "el", unit, created: nowIso(), draft: null, pub: null };
  const old = rec.draft && rec.draft.pid;
  rec.draft = { pid, rev, w: i.w, h: i.h, mm: i.mm, fit: i.fit || null, ptw: i.ptw, pth: i.pth, at: nowIso() };
  rec.marks = []; rec.note = "";
  await elSave(rec);
  if (old && old !== pid && !(rec.pub && rec.pub.pid === old)) await dbDel("photos", old);
}
// Nye revisioner ligger sammen med appen (el/index.json + ét billede pr. bolig) og hentes med én knap.
// Fra 0.8.2 ligger el/-mappen i byggeplads-lageret selv (før: /sp2/el/).
const EL_BASE = new URL("./", document.baseURI).pathname;
// En bolig hentes kun, når revisionen er nyere end både kladden og den godkendte tegning på telefonen.
const elRevOf = (unit) => { const r = EL[unit] || {}; return Math.max(r.draft ? Number(r.draft.rev) : -1, r.pub ? Number(r.pub.rev) : -1); };
async function elFetchNew() {
  if (!navigator.onLine) return toast("Du er offline – prøv igen med dækning");
  toast("Ser efter nye tegninger …", 15000);
  try {
    const r = await fetch(EL_BASE + "el/index.json?t=" + Date.now(), { cache: "no-store" }); if (!r.ok) throw new Error("Listen over tegninger kunne ikke hentes");
    const idx = await r.json();
    const items = Object.entries(idx.units || {}).filter(([unit, i]) => UNITS.has(unit) && UNITS.get(unit).real && Number(i.rev) > elRevOf(unit));
    $("#toast").hidden = true;
    if (!items.length) { await dialog("Der er ingen nye tegninger. Alt på telefonen er nyeste revision.", [{ label: "OK", value: 1, cls: "primary" }]); return; }
    const withFix = items.filter(([unit]) => elHasFix(EL[unit])).length;
    if (!(await confirmBox(`${items.length} ny${items.length === 1 ? "" : "e"} tegning${items.length === 1 ? "" : "er"}:\n${items.map(([unit, i]) => `${unit} rev. ${i.rev}`).join(", ")}\n\nDe lægges ind som kladder. Godkendte tegninger bliver liggende, til du godkender de nye.${withFix ? `\n\n${withFix} af boligerne har rettelser på den gamle kladde. De slettes.` : ""}`, "Hent", "primary"))) return;
    let n = 0;
    for (const [unit, i] of items) {
      toast(`Henter ${++n} af ${items.length} …`, 20000);
      const f = await fetch((/^\//.test(i.file) ? "" : EL_BASE) + i.file + "?t=" + Date.now(), { cache: "no-store" }); if (!f.ok) throw new Error(`${unit} kunne ikke hentes`);
      await elPutDraft(unit, i, i.rev, new Blob([await f.arrayBuffer()], { type: "image/jpeg" }));
    }
    $("#toast").hidden = true; toast(`${items.length} tegning${items.length === 1 ? "" : "er"} hentet som kladde`, 3000); render();
  } catch (e) { console.error(e); $("#toast").hidden = true; dialog("Kunne ikke hente tegninger: " + e.message, [{ label: "OK", value: 1 }]); }
}
async function elImport(file) {
  try {
    const z = await unzip(file);
    if (!z["manifest.json"]) throw new Error("Filen er ikke en tegningspakke (manifest.json mangler)");
    const man = JSON.parse(new TextDecoder().decode(z["manifest.json"]));
    if (man.format !== "sp2-el" || !man.units) throw new Error("Filen er ikke en tegningspakke til eltegninger");
    const items = Object.entries(man.units).filter(([unit, i]) => UNITS.has(unit) && UNITS.get(unit).real && z[i.file]);
    const skipped = Object.keys(man.units).length - items.length;
    if (!items.length) throw new Error("Pakken indeholder ingen tegninger, der passer til boligerne i appen");
    const withFix = items.filter(([unit]) => elHasFix(EL[unit])).length;
    if (!(await confirmBox(`Pakke: ${man.title || "eltegninger"} · rev. ${man.rev}\n${items.length} tegning${items.length === 1 ? "" : "er"}: ${items.map(([unit]) => unit).join(", ")}\n\nDe lægges ind som kladder, som kun ses her under Eltegninger. Godkendte tegninger bliver liggende, til du godkender de nye.${withFix ? `\n\n${withFix} af boligerne har rettelser på den gamle kladde. De slettes.` : ""}${skipped ? `\n\n${skipped} fil(er) i pakken passer ikke til en bolig og springes over.` : ""}`, "Hent ind", "primary"))) return;
    toast("Henter tegninger ind …", 20000);
    for (const [unit, i] of items) await elPutDraft(unit, i, i.rev ?? man.rev, new Blob([z[i.file].slice()], { type: "image/jpeg" }));
    $("#toast").hidden = true;
    await dialog(`${items.length} tegning${items.length === 1 ? " er" : "er er"} lagt ind som kladde (rev. ${man.rev}).`, [{ label: "OK", value: 1, cls: "primary" }]);
    render();
  } catch (e) { console.error(e); $("#toast").hidden = true; dialog("Kunne ikke hente pakken ind: " + String(e.message).replace(/backup-fil/g, "zip-fil"), [{ label: "OK", value: 1 }]); }
}

/* ---------- Rettelsespakke: tegning med rettelser + rettelserne som tal ---------- */
async function elExport(units) {
  units = units.filter((u) => elHasFix(EL[u]));
  if (!units.length) return toast("Der er ingen rettelser at sende");
  toast("Laver rettelsespakke …", 20000);
  try {
    const enc = new TextEncoder(), files = [], out = { format: "sp2-el-rettelser", made: nowIso(), by: MY_NAME || "", units: {} }, txt = [];
    const r1 = (v) => Math.round(v * 10) / 10;
    for (const unit of units) {
      const rec = EL[unit], i = rec.draft, u = UNITS.get(unit), marks = rec.marks || [];
      out.units[unit] = { opgang: u.o, navn: unitName(u), rev: i.rev, note: rec.note || "", ark_pt: [i.ptw, i.pth],
        rettelser: marks.map((m, k) => ({ nr: k + 1, type: { ny: "ny føring", vaek: "fjernes", pil: "pil (tilgang)", txt: "tekst" }[m.t] || m.t, tekst: m.s || undefined, punkter_pt: m.p.map(([a, b]) => [r1(a * i.ptw), r1(b * i.pth)]) })) };
      txt.push(`${unit} (${u.o} ${unitName(u)}) – rev. ${i.rev}: ${marks.length} rettelse${marks.length === 1 ? "" : "r"}${rec.note ? `\n  Bemærkning: ${rec.note}` : ""}`);
      const img = await elLoadImage(elSrc(unit, "draft"));
      const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext("2d"); x.drawImage(img, 0, 0); elPaintMarks(x, marks, c.width, c.height, elBaseLw(c.width));
      const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.8));
      files.push({ name: `${unit}_rev${i.rev}_rettelser.jpg`, data: new Uint8Array(await blob.arrayBuffer()) });
    }
    files.unshift({ name: "rettelser.json", data: enc.encode(JSON.stringify(out, null, 1)) });
    files.unshift({ name: "LÆS MIG.txt", data: enc.encode(`Rettelser til kabeltræk – Stejlepladsen etape 2\n${fmtDate(out.made)}\n\nGrøn streg = ny føring · bølget streg = fjernes · pil = tilgang · tekst = bemærkning.\nSend zip-filen til Claude i tråden med eltegningerne.\n\n${txt.join("\n")}\n`) });
    const blob = await zipBlob(files);
    $("#toast").hidden = true;
    await offerFile(blob, `Rettelser-eltegninger-${today()}.zip`, `Rettelser for ${units.length} bolig${units.length === 1 ? "" : "er"} er klar. Send filen til Claude.`);
  } catch (e) { console.error(e); $("#toast").hidden = true; dialog("Kunne ikke lave pakken: " + e.message, [{ label: "OK", value: 1 }]); }
}

/* ---------- Rettelser i tegningsviseren ---------- */
const EL_TOOLS = { ny: "Tegn den nye føring med én finger", vaek: "Tegn hen over det, der skal væk", pil: "Træk pilen – spidsen ender, hvor du slipper", txt: "Tryk, hvor teksten skal stå", slet: "Tryk på en rettelse for at slette den", flyt: "Flyt tegningen med én finger" };
function elViewerOpen(d) {
  V.elEdit = false; V.elCur = null; V.elTool = V.elTool || "ny";
  const draft = isElSrc(d.src) && elParse(d.src).which === "draft";
  const b = $("#vElBtn"); if (b) { b.hidden = !draft; b.classList.remove("on"); }
  const bar = $("#vel"); if (bar) bar.hidden = true;
  const rot = document.querySelector('#viewer [data-v="rot"]'); if (rot) rot.hidden = draft; // plads til "Ret"
}
function elViewerUI() {
  const bar = $("#vel"); if (!bar) return;
  bar.hidden = !V.elEdit; $("#vElBtn").classList.toggle("on", !!V.elEdit);
  if (!V.elEdit) return;
  const r = EL[elParse(V.cur).unit], n = r ? (r.marks || []).length : 0;
  $("#velText").textContent = `${EL_TOOLS[V.elTool]} · to fingre flytter og zoomer${n ? ` · ${n} rettelse${n === 1 ? "" : "r"}` : ""}`;
  bar.querySelectorAll("[data-v^='el-']").forEach((x) => x.classList.toggle("on", x.dataset.v === "el-" + V.elTool));
  $("#velUndo").disabled = !n;
}
let elSaveT;
function elSaveSoon() { clearTimeout(elSaveT); const unit = elParse(V.cur).unit; elSaveT = setTimeout(() => { if (EL[unit]) elSave(EL[unit]); }, 400); }
function elViewerAction(a) {
  if (!isElSrc(V.cur)) return;
  if (a === "eledit") {
    V.elEdit = !V.elEdit; V.elCur = null;
    if (V.elEdit && V.measure) { V.measure = false; V.mp = []; updateMeasureUI(); }
    if (V.rot) { V.rot = 0; fitView(); }
  } else if (a === "el-undo") { const r = EL[elParse(V.cur).unit]; if (r && r.marks && r.marks.length) { r.marks.pop(); elSaveSoon(); } }
  else if (a.startsWith("el-")) V.elTool = a.slice(3);
  elViewerUI(); draw();
}
async function elViewerClose() {
  if (!isElSrc(V.cur) || elParse(V.cur).which !== "draft") return;
  const unit = elParse(V.cur).unit; clearTimeout(elSaveT);
  if (V.elEdit && EL[unit]) await elSave(EL[unit]);
  V.elEdit = false; V.elCur = null;
  if (parseRoute()[0] === "el") render();
}
function elPaintViewer(x) {
  if (!isElSrc(V.cur) || elParse(V.cur).which !== "draft") return;
  const r = EL[elParse(V.cur).unit]; if (!r) return;
  const w = V.img.naturalWidth, h = V.img.naturalHeight, marks = V.elCur && V.elCur.p && V.elCur.p.length > 1 ? [...(r.marks || []), V.elCur] : (r.marks || []);
  if (marks.length) elPaintMarks(x, marks, w, h, Math.max(elBaseLw(w), 2.5 / V.s));
}
const elPt = (f) => { const q = screenToImg(f.x, f.y); return [q.u / V.img.naturalWidth, q.v / V.img.naturalHeight]; };
function elDown(f) {
  if (V.elTool === "flyt") return false;
  if (V.pts.size > 1) { V.elCur = null; draw(); return false; }
  V.elCur = { t: V.elTool, p: [elPt(f)], f0: f, last: f, len: 0 };
  return true;
}
function elMove(f) {
  const c = V.elCur; if (!c || V.pts.size !== 1) return false;
  const d = Math.hypot(f.x - c.last.x, f.y - c.last.y);
  if (c.t === "pil") { c.p[1] = elPt(f); c.len = Math.hypot(f.x - c.f0.x, f.y - c.f0.y); }
  else if ((c.t === "ny" || c.t === "vaek") && d > 3) { c.p.push(elPt(f)); c.len += d; c.last = f; }
  draw(); return true;
}
// Udtynd punkterne (Douglas-Peucker), så en streg ikke fylder hundredvis af punkter
function elSimplify(pts, eps) {
  if (pts.length < 3) return pts;
  let md = 0, mi = 0; const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1], L = Math.hypot(bx - ax, by - ay) || 1e-9;
  for (let i = 1; i < pts.length - 1; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > md) { md = d; mi = i; } }
  if (md <= eps) return [pts[0], pts[pts.length - 1]];
  return [...elSimplify(pts.slice(0, mi + 1), eps).slice(0, -1), ...elSimplify(pts.slice(mi), eps)];
}
function elUp(f, type) {
  const c = V.elCur; V.elCur = null; if (!c) return;
  const unit = elParse(V.cur).unit, r = EL[unit];
  if (type !== "pointerup" || !r) { draw(); return; }
  r.marks = r.marks || [];
  const rnd = (p) => p.map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]);
  if ((c.t === "ny" || c.t === "vaek") && c.len > 10) r.marks.push({ t: c.t, p: rnd(elSimplify(c.p, 0.0012)) });
  else if (c.t === "pil" && c.len > 10 && c.p[1]) r.marks.push({ t: "pil", p: rnd([c.p[0], c.p[1]]) });
  else if (c.t === "txt") { const s = prompt("Tekst på tegningen", ""); if (s && s.trim()) r.marks.push({ t: "txt", p: rnd([c.p[0]]), s: s.trim().slice(0, 200) }); }
  else if (c.t === "slet") {
    const w = V.img.naturalWidth, h = V.img.naturalHeight; let best = -1, bd = 26;
    r.marks.forEach((m, i) => {
      const sp = m.p.map(([a, b]) => imgToScreen(a * w, b * h)); let d = 1e9;
      if (sp.length === 1 || m.t === "txt") d = Math.hypot(sp[0].x - f.x, sp[0].y - f.y) - (m.t === "txt" ? 30 : 0);
      for (let k = 1; k < sp.length; k++) { const a = sp[k - 1], b = sp[k], L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1e-9, t = Math.max(0, Math.min(1, ((f.x - a.x) * (b.x - a.x) + (f.y - a.y) * (b.y - a.y)) / L2)); d = Math.min(d, Math.hypot(a.x + t * (b.x - a.x) - f.x, a.y + t * (b.y - a.y) - f.y)); }
      if (d < bd) { bd = d; best = i; }
    });
    if (best >= 0) r.marks.splice(best, 1); else { draw(); return; }
  } else { draw(); return; }
  elSaveSoon(); elViewerUI(); draw();
}
