// Populated Sensor History chart check for the Cabin UI, offline, synthetic data only. Diagnostic evidence, not sign-off.
// Build the UI same-origin so the fixture reaches it: VITE_CABIN_API_BASE=. VITE_HOME_API_BASE=. npx vite build --outDir <dir>
// Run:      node chart-check.mjs --ui <dir> --out <dir> [--themes modern,clean]
// Selftest: node chart-check.mjs --ui <dir> --out <dir> --selftest
//   negative controls must fail for the EXPECTED reason code and with no exception reason, so an unrelated crash cannot turn them green.
// Needs playwright resolvable (NODE_PATH). CHROMIUM_PATH optional. Exit 1 on any unexpected result.
// Reason codes: THEME_IGNORED, MISSING_DATA, DEVICE_IDS, CHART_NOT_RENDERED, SERIES, STROKES, GROUND_UNKNOWN, COLOUR_UNPARSEABLE, CONTRAST_NONFINITE, CONTRAST_LOW, PAGE_ERRORS, EXCEPTION.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { serve, openPage, originOf, ratio } from "./lib.mjs";
import { makeFixture, expectedIds, SENSORS } from "./chart-fixture.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > -1 ? process.argv[i + 1] : d; };
const UI = path.resolve(arg("ui")), OUT = path.resolve(arg("out", "chart-out")), THEMES = arg("themes", "modern,clean").split(",");
const MIN_LINE = 3.0; // WCAG 1.4.11 non-text contrast, line against the chart ground
fs.mkdirSync(OUT, { recursive: true });
const contrastCode = (min) => (!Number.isFinite(min) ? "CONTRAST_NONFINITE" : min < MIN_LINE ? "CONTRAST_LOW" : null);

// In-page: effective ground (layers from the svg up to the root, composited over the first opaque layer; null if none is opaque),
// and each series' stroke composited over that ground with stroke-opacity and element opacity applied.
function measure() {
  const num = (s) => (s.match(/-?[\d.]+(?:e-?\d+)?/gi) || []).map(Number);
  const parse = (s) => { if (!/^rgba?\(/.test(s)) return { bad: s }; const n = num(s); return { r: n[0], g: n[1], b: n[2], a: n.length > 3 ? n[3] : 1 }; };
  const over = (top, base) => ({ r: top.r * top.a + base.r * (1 - top.a), g: top.g * top.a + base.g * (1 - top.a), b: top.b * top.a + base.b * (1 - top.a), a: 1 });
  const s = document.querySelector("svg.sensor-history-chart");
  const layers = []; for (let g = s; g; g = g.parentElement) { const c = parse(getComputedStyle(g).backgroundColor); if (c.bad) return { err: "COLOUR_UNPARSEABLE", detail: c.bad }; if (c.a > 0) layers.push(c); }
  let ground = null; const i = layers.findIndex((l) => l.a >= 1);
  if (i >= 0) { ground = layers[i]; for (let k = i - 1; k >= 0; k--) ground = over(layers[k], ground); }
  const paths = [...s.querySelectorAll("path,polyline")].filter((p) => { const st = getComputedStyle(p); return st.stroke && st.stroke !== "none" && st.fill === "none" && (p.getAttribute("d") || p.getAttribute("points") || "").length > 40; });
  const strokes = []; for (const p of paths) { const st = getComputedStyle(p); const c = parse(st.stroke); if (c.bad) return { err: "COLOUR_UNPARSEABLE", detail: c.bad }; let a = c.a * parseFloat(st.strokeOpacity || 1); for (let e = p; e && e !== document.documentElement; e = e.parentElement) a *= parseFloat(getComputedStyle(e).opacity); strokes.push({ r: c.r, g: c.g, b: c.b, a, key: st.stroke }); }
  return { ground, series: paths.length, strokes, theme: document.documentElement.getAttribute("data-theme") };
}

async function check(browser, server, { fixtures, theme, width, tag, page: pageName = "index.html", fixtureChecks = true }) {
  const { page, ctx, log } = await openPage(browser, { server, viewport: { width, height: width < 500 ? 844 : 800 }, theme, fixtures });
  const row = { id: `chart.${tag}.${theme}.${width}`, status: "FAIL", reasons: [], codes: [] };
  const fail = (code, text) => { row.codes.push(code); row.reasons.push(`${code}: ${text}`); };
  try {
    await page.goto(`${originOf(server)}/${pageName}`);
    const rendered = await page.waitForSelector("svg.sensor-history-chart", { timeout: 6000 }).then(() => true).catch(() => false);
    if (rendered) { await page.addStyleTag({ content: "*{animation:none!important;transition:none!important}" }); await page.waitForTimeout(500); }
    row.appliedTheme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    if (row.appliedTheme !== theme) fail("THEME_IGNORED", `requested ${theme}, applied ${row.appliedTheme}`);
    if (fixtureChecks) {
      if (!log.fixtureHits.some((u) => u.startsWith("/api/devices?") || u === "/api/devices")) fail("MISSING_DATA", "no /api/devices fixture hit");
      const got = new Set(log.fixtureHits.map((u) => (u.match(/deviceId=([^&]+)/) || [])[1]).filter(Boolean));
      const want = expectedIds(); const missing = want.filter((i) => !got.has(i));
      if (got.size === 0) fail("MISSING_DATA", "no per-sensor history fixture hit");
      else if (missing.length) fail("DEVICE_IDS", `distinct deviceIds ${got.size} of ${want.length}, missing ${missing.join(",")}`);
    }
    if (!rendered) fail("CHART_NOT_RENDERED", "svg.sensor-history-chart never appeared");
    else {
      const m = await page.evaluate(measure);
      if (m.err) fail(m.err, m.detail);
      else {
        row.series = m.series; row.distinct = new Set(m.strokes.map((x) => x.key)).size;
        if (m.series !== SENSORS) fail("SERIES", `series ${m.series}, expected ${SENSORS}`);
        if (row.distinct !== SENSORS) fail("STROKES", `distinct strokes ${row.distinct}, expected ${SENSORS}`);
        if (!m.ground) fail("GROUND_UNKNOWN", "no opaque ground behind the chart; translucent layers cannot be composited");
        else if (m.strokes.length) {
          const g = [m.ground.r, m.ground.g, m.ground.b]; row.ground = g.map((v) => Math.round(v)).join(",");
          const rs = m.strokes.map((x) => { const c = [x.r * x.a + g[0] * (1 - x.a), x.g * x.a + g[1] * (1 - x.a), x.b * x.a + g[2] * (1 - x.a)]; return ratio(c, g); });
          const min = Math.min(...rs);
          const cc = contrastCode(min); if (Number.isFinite(min)) row.minLineContrast = +min.toFixed(2);
          if (cc) fail(cc, `line contrast ${min} (minimum ${MIN_LINE})`);
        }
      }
      await (await page.$("svg.sensor-history-chart")).screenshot({ path: path.join(OUT, `${row.id}.png`) }).catch(() => {});
    }
    if (log.pageErrors.length) fail("PAGE_ERRORS", `${log.pageErrors.length}`);
    row.blocked = [...new Set(log.blocked)]; row.fixtureHits = log.fixtureHits.length;
    if (!row.codes.length) row.status = "PASS";
  } catch (e) { fail("EXCEPTION", String(e).slice(0, 160)); }
  await ctx.close(); return row;
}

const server = await serve(UI);
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const rows = []; let bad = 0; const widths = [390, 1280];
if (process.argv.includes("--selftest")) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "w237-chart-")); const synth = await (async () => { const s = await serve(dir); return s; })();
  const svg = (ground, stroke, extra = "") => `<!doctype html><html data-theme="modern"><body style="margin:0;background:transparent"><div style="${ground}"><svg class="sensor-history-chart" width="300" height="200">${Array.from({ length: SENSORS }, (_, i) => `<path d="M0 ${20 + i * 20} L50 ${10 + i * 20} L100 ${30 + i * 20} L150 ${15 + i * 20} L200 ${25 + i * 20} L250 ${18 + i * 20}" fill="none" stroke="${stroke(i)}" stroke-width="2" ${extra}/>`).join("")}</svg></div>`;
  const dark = (i) => `rgb(${20 + i * 3},${20 + i * 3},${30 + i * 4})`;
  fs.writeFileSync(path.join(dir, "ok-composited.html"), svg("background:rgba(255,255,255,.9)", dark).replace("background:transparent", "background:#fff"));
  fs.writeFileSync(path.join(dir, "ground-unknown.html"), svg("background:rgba(255,255,255,.5)", dark));
  fs.writeFileSync(path.join(dir, "colour-unparseable.html"), svg("background:#fff", (i) => `oklch(0.3 0.1 ${i * 40})`));
  fs.writeFileSync(path.join(dir, "faint-stroke.html"), svg("background:#fff", dark, 'stroke-opacity="0.15"'));
  const widthsS = [1280];
  const real = (tag, fixtures, theme, want) => ({ tag, fixtures, theme, want, server });
  const cases = [
    { tag: "populated", fixtures: makeFixture(), theme: THEMES[0], want: "PASS", server },
    { tag: "theme-ignored", fixtures: makeFixture(), theme: "no-such-theme", want: "THEME_IGNORED", server },
    { tag: "missing-data", fixtures: null, theme: THEMES[0], want: "MISSING_DATA", server },
    { tag: "seven-sensors", fixtures: makeFixture(SENSORS - 1), theme: THEMES[0], want: "DEVICE_IDS", server },
    { tag: "synthetic-composited-ground", fixtures: null, theme: "modern", want: "PASS", server: synth, page: "ok-composited.html", fixtureChecks: false },
    { tag: "synthetic-modern-ignores-clean", fixtures: null, theme: "clean", want: "THEME_IGNORED", server: synth, page: "ok-composited.html", fixtureChecks: false },
    { tag: "synthetic-ground-unknown", fixtures: null, theme: "modern", want: "GROUND_UNKNOWN", server: synth, page: "ground-unknown.html", fixtureChecks: false },
    { tag: "synthetic-colour-unparseable", fixtures: null, theme: "modern", want: "COLOUR_UNPARSEABLE", server: synth, page: "colour-unparseable.html", fixtureChecks: false },
    { tag: "synthetic-faint-stroke", fixtures: null, theme: "modern", want: "CONTRAST_LOW", server: synth, page: "faint-stroke.html", fixtureChecks: false },
  ];
  for (const c of cases) for (const w of c.server === server ? widths : widthsS) {
    const r = await check(browser, c.server, { ...c, width: w }); r.expected = c.want; rows.push(r);
    const ok = c.want === "PASS" ? r.status === "PASS" : r.status === "FAIL" && r.codes.includes(c.want) && !r.codes.includes("EXCEPTION");
    if (!ok) bad++; console.log(ok ? "OK " : "BAD", r.id, "got=" + r.status, "want=" + c.want, "codes=" + r.codes.join(","));
  }
  synth.close();
  for (const [v, want] of [[NaN, "CONTRAST_NONFINITE"], [Infinity, "CONTRAST_NONFINITE"], [2.9, "CONTRAST_LOW"], [3.0, null]]) { const got = contrastCode(v), ok = got === want; if (!ok) bad++; console.log(ok ? "OK " : "BAD", `contrastCode(${v})`, "got=" + got, "want=" + want); }
} else {
  for (const t of THEMES) for (const w of widths) { const r = await check(browser, server, { fixtures: makeFixture(), theme: t, width: w, tag: "populated" }); rows.push(r); if (r.status !== "PASS") bad++; console.log(r.status.padEnd(5), r.id, `applied=${r.appliedTheme} series=${r.series} distinct=${r.distinct} minLine=${r.minLineContrast}`, r.reasons.join("; ")); }
}
await browser.close(); server.close();
fs.writeFileSync(path.join(OUT, "chart-results.json"), JSON.stringify({ kind: "diagnostic", release_signoff: false, not_judged: ["legend", "colour-vision separation", "axis labels", "hover", "focus"], rows }, null, 1));
console.log(bad ? `CHART CHECK: ${bad} UNEXPECTED` : "CHART CHECK OK"); process.exit(bad ? 1 : 0);
