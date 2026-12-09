/* Byggeplads – fælles kilde.
 * Tegninger, data.js og config.js ligger fra 0.9.0 i appens egen mappe (før: i den gamle
 * Stejlepladsen-app, /sp2/). Alle tegningsstier i data.js er relative; her får de den fulde
 * sti. Kaldes lige efter data.js. */
(function () {
  const BASE = window.BP_BASE = new URL("./", document.baseURI).pathname;
  const fix = (s) => typeof s === "string" && /^(tegninger|el)\//.test(s) ? BASE + s : s;
  const walk = (v, depth) => {
    if (depth > 6 || !v || typeof v !== "object") return v;
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = typeof v[i] === "string" ? fix(v[i]) : walk(v[i], depth + 1); return v; }
    for (const k of Object.keys(v)) v[k] = typeof v[k] === "string" ? fix(v[k]) : walk(v[k], depth + 1);
    return v;
  };
  for (const k of Object.keys(window)) {
    if (!k.startsWith("SP2_") || k === "SP2_SYNC") continue;
    if (typeof window[k] === "string") window[k] = fix(window[k]);
    else if (k === "SP2_SCALE") { const o = {}; for (const [p, mm] of Object.entries(window[k])) o[fix(p)] = mm; window[k] = o; }
    else walk(window[k], 0);
  }
  if (!window.SP2_DRAW_DIR) window.SP2_DRAW_DIR = BASE + "tegninger";
})();
