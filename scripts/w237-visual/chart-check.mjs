// Populated Sensor History chart check for the Cabin UI, offline, synthetic data only. Diagnostic evidence, not sign-off.
// Build the UI same-origin so the fixture reaches it: VITE_CABIN_API_BASE=. VITE_HOME_API_BASE=. npx vite build --outDir <dir>
// Run:      node chart-check.mjs --ui <dir> --out <dir> [--themes modern,clean]
// Selftest: node chart-check.mjs --ui <dir> --out <dir> --selftest   (populated must PASS; missing data and a 7-sensor set must FAIL)
// Needs playwright resolvable (NODE_PATH). CHROMIUM_PATH optional. Exit 1 on any unexpected result.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { serve, openPage, originOf, ratio } from "./lib.mjs";
import { makeFixture, SENSORS } from "./chart-fixture.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > -1 ? process.argv[i + 1] : d; };
const UI = path.resolve(arg("ui")), OUT = path.resolve(arg("out", "chart-out")), THEMES = arg("themes", "modern,clean").split(",");
const MIN_LINE = 3.0; // WCAG 1.4.11 non-text contrast, line against the chart ground
fs.mkdirSync(OUT, { recursive: true });
const rgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);

async function check(browser, server, { fixtures, theme, width, tag }) {
  const { page, ctx, log } = await openPage(browser, { server, viewport: { width, height: width < 500 ? 844 : 800 }, theme, fixtures });
  const row = { id: `chart.${tag}.${theme}.${width}`, status: "FAIL", reasons: [] };
  try {
    await page.goto(`${originOf(server)}/index.html`);
    const deviceHits = log.fixtureHits.filter((u) => u.includes("deviceId=")).length;
    const rendered = await page.waitForSelector("svg.sensor-history-chart", { timeout: 6000 }).then(() => true).catch(() => false);
    const hitsAfter = log.fixtureHits.filter((u) => u.includes("deviceId=")).length;
    if (!log.fixtureHits.some((u) => u.startsWith("/api/devices")) ) row.reasons.push("missing data: no /api/devices fixture hit");
    if (hitsAfter < SENSORS) row.reasons.push(`missing data: ${hitsAfter} of ${SENSORS} history fixture hits`);
    if (!rendered) row.reasons.push("chart did not render");
    else {
      await page.addStyleTag({ content: "*{animation:none!important;transition:none!important}" }); await page.waitForTimeout(500);
      const info = await page.evaluate(() => {
        const s = document.querySelector("svg.sensor-history-chart");
        const paths = [...s.querySelectorAll("path,polyline")].filter((p) => { const st = getComputedStyle(p); return st.stroke && st.stroke !== "none" && st.fill === "none" && (p.getAttribute("d") || p.getAttribute("points") || "").length > 40; });
        let g = s, bg = "rgba(0, 0, 0, 0)"; while (g && g !== document.documentElement) { const c = getComputedStyle(g).backgroundColor; if (c !== "rgba(0, 0, 0, 0)" && c !== "transparent") { bg = c; break; } g = g.parentElement; }
        return { series: paths.length, strokes: [...new Set(paths.map((p) => getComputedStyle(p).stroke))], bg };
      });
      const min = info.strokes.length ? Math.min(...info.strokes.map((s) => ratio(rgb(s), rgb(info.bg)))) : 0;
      Object.assign(row, { series: info.series, distinct: info.strokes.length, ground: info.bg, minLineContrast: +min.toFixed(2) });
      if (info.series !== SENSORS) row.reasons.push(`series ${info.series}, expected ${SENSORS}`);
      if (info.strokes.length !== SENSORS) row.reasons.push(`distinct strokes ${info.strokes.length}, expected ${SENSORS}`);
      if (min < MIN_LINE) row.reasons.push(`line contrast ${min.toFixed(2)} below ${MIN_LINE}`);
      await (await page.$("svg.sensor-history-chart")).screenshot({ path: path.join(OUT, `${row.id}.png`) }).catch(() => {});
    }
    if (log.pageErrors.length) row.reasons.push(`page errors: ${log.pageErrors.length}`);
    row.blocked = [...new Set(log.blocked)]; row.fixtureHits = log.fixtureHits.length;
    if (!row.reasons.length) row.status = "PASS";
  } catch (e) { row.reasons.push(String(e).slice(0, 160)); }
  await ctx.close(); return row;
}

const server = await serve(UI);
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const rows = []; let bad = 0;
const widths = [390, 1280];
if (process.argv.includes("--selftest")) {
  const cases = [["populated", makeFixture(), "PASS"], ["missing-data", null, "FAIL"], ["seven-sensors", makeFixture(SENSORS - 1), "FAIL"]];
  for (const [tag, fixtures, want] of cases) for (const w of widths) {
    const r = await check(browser, server, { fixtures, theme: THEMES[0], width: w, tag }); r.expected = want; rows.push(r);
    const ok = r.status === want; if (!ok) bad++; console.log(ok ? "OK " : "BAD", r.id, "got=" + r.status, "want=" + want, r.reasons.join("; "));
  }
} else {
  for (const t of THEMES) for (const w of widths) { const r = await check(browser, server, { fixtures: makeFixture(), theme: t, width: w, tag: "populated" }); rows.push(r); if (r.status !== "PASS") bad++; console.log(r.status.padEnd(5), r.id, `series=${r.series} distinct=${r.distinct} minLine=${r.minLineContrast}`, r.reasons.join("; ")); }
}
await browser.close(); server.close();
fs.writeFileSync(path.join(OUT, "chart-results.json"), JSON.stringify({ kind: "diagnostic", release_signoff: false, not_judged: ["legend", "colour-vision separation", "axis labels", "hover", "focus"], rows }, null, 1));
console.log(bad ? `CHART CHECK: ${bad} UNEXPECTED` : "CHART CHECK OK"); process.exit(bad ? 1 : 0);
