// W-237 visual verification harness (skeleton). Offline, no network, no live data. DIAGNOSTIC evidence only:
// the output is never release sign-off (see results.json "release_signoff": false and "limitations").
// Usage: node run.mjs --hub <family-hub dir> --ui <ui dist dir> --out <dir> [--themes modern,clean] [--api-fixtures <json>]
// Needs: playwright, axe-core, pngjs resolvable (NODE_PATH). CHROMIUM_PATH optional.
// Status words: PASS, FAIL, INCOMPLETE (axe could not decide), NOT_RUN, MANUAL. Only PASS is a pass.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { serve, openPage, pixelContrast, contrastStatus, axeCheck, axeStatus, switchCheck, THRESH, originOf } from "./lib.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > -1 ? process.argv[i + 1] : d; };
const HUB = path.resolve(arg("hub")), UI = path.resolve(arg("ui")), OUT = path.resolve(arg("out", "w237-out"));
const THEMES = arg("themes", "modern,clean").split(",");
const FIX = arg("api-fixtures") ? JSON.parse(fs.readFileSync(arg("api-fixtures"), "utf8")) : null;
const VIEWPORTS = [{ id: "390", w: 390, h: 844 }, { id: "768", w: 768, h: 1024 }, { id: "1280", w: 1280, h: 800 }, { id: "kiosk", w: 1920, h: 1080 }];
const SURFACES = [{ id: "hub", root: HUB, entry: "family-hub.html" }, { id: "cabin", root: UI, entry: "index.html" }];

const results = []; const add = (r) => { results.push(r); console.log(r.status.padEnd(10), r.id); };
fs.mkdirSync(OUT, { recursive: true });
const servers = {}; for (const s of SURFACES) servers[s.id] = await serve(s.root);
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const settle = async (page) => { await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }); await page.waitForTimeout(1200); };

for (const s of SURFACES) {
  const url = `${originOf(servers[s.id])}/${s.entry}`;
  for (const t of THEMES) for (const v of VIEWPORTS) {
    const key = `${s.id}.${t}.${v.id}`;
    const { page, ctx, log } = await openPage(browser, { server: servers[s.id], viewport: { width: v.w, height: v.h }, theme: t, fixtures: FIX });
    try {
      await page.goto(url, { waitUntil: "load" }); await settle(page);
      if (s.id === "hub") await page.addStyleTag({ content: "#auth-overlay,.auth-overlay{display:none!important}" }).catch(() => {});
      const th = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
      add({ id: `${key}.theme-applied`, status: th === t ? "PASS" : "FAIL", detail: `data-theme=${th}` });
      const shot = await page.screenshot({ path: path.join(OUT, `${key}.png`), fullPage: false });
      const ax = await axeCheck(page);
      add({ id: `${key}.axe`, status: axeStatus(ax), detail: `violations=${ax.violations.length} incomplete=${ax.incomplete.length}`, violations: ax.violations, incomplete: ax.incomplete, coverage: ax.incomplete.length ? "INCOMPLETE" : "COMPLETE" });
      const pc = await pixelContrast(page, shot);
      add({ id: `${key}.pixel-contrast`, status: contrastStatus(pc), detail: `sampled=${pc.sampled} fails=${pc.fails.length}`, fails: pc.fails.slice(0, 20), note: "text over photos or images is not covered" });
      add({ id: `${key}.pageerrors`, status: log.pageErrors.length ? "FAIL" : "PASS", detail: log.pageErrors.slice(0, 3).join(" | ") });
      add({ id: `${key}.requests`, status: "PASS", detail: `fixture_hits=${log.fixtureHits.length} empty_api=${log.emptyApi.length} blocked_origins=${[...new Set(log.blocked)].join(",") || "none"} blocked_sockets=${log.blockedSockets}`, note: "informational: shows what the guard blocked or answered" });
      let bad = 0, seen = 0;
      for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); const r = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const c = getComputedStyle(e); return { o: c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0, s: c.boxShadow !== "none" }; }); if (r) { seen++; if (!r.o && !r.s) bad++; } }
      add({ id: `${key}.focus-walk`, status: seen === 0 ? "NOT_RUN" : bad ? "FAIL" : "PASS", detail: `stops=${seen} without_indicator=${bad}`, note: "computed outline or shadow only; the look of the ring is MANUAL" });
    } catch (e) { add({ id: `${key}.run`, status: "FAIL", detail: String(e).slice(0, 200) }); }
    await ctx.close();
  }
}
// Live switching, Family Hub only (applyTheme is a page global), through the same opener and fixtures as above.
for (const [from, to] of [["modern", "clean"], ["clean", "modern"]]) {
  if (!THEMES.includes(from) || !THEMES.includes(to)) { add({ id: `hub.switch.${from}-to-${to}`, status: "NOT_RUN", detail: "theme not registered at this head" }); continue; }
  const { page, ctx, log } = await openPage(browser, { server: servers.hub, viewport: { width: 1280, height: 800 }, theme: from, fixtures: FIX });
  const r = await switchCheck(page, `${originOf(servers.hub)}/family-hub.html`, from, to);
  add({ id: `hub.switch.${from}-to-${to}`, status: r.status, detail: r.detail, blocked: [...new Set(log.blocked)] });
  await page.screenshot({ path: path.join(OUT, `hub.switch.${from}-to-${to}.png`) }); await ctx.close();
}
const rest = { "cabin.switch.modern-to-clean": "MANUAL", "cabin.switch.clean-to-modern": "MANUAL", "populated-chart.hub": FIX ? "MANUAL" : "NOT_RUN", "populated-chart.cabin": FIX ? "MANUAL" : "NOT_RUN", "hover-walk": "MANUAL", "kiosk-real-display": "NOT_RUN", "real-device": "NOT_RUN", "screen-reader": "NOT_RUN", "safari": "NOT_RUN", "zoom-200": "NOT_RUN", "forced-colors": "NOT_RUN", "text-over-images": "NOT_RUN", "camera-and-alert-rows-live": "NOT_RUN" };
for (const [id, status] of Object.entries(rest)) add({ id, status, detail: status === "MANUAL" ? "a person judges this; not automated here" : "not automated in this skeleton" });
await browser.close(); for (const k in servers) servers[k].close();
const sum = results.reduce((m, r) => (m[r.status] = (m[r.status] || 0) + 1, m), {});
const limitations = ["Diagnostic only, not release sign-off.", "Evidence for the head it was run on and nothing else.", "Pixel sample reads the background around the text box and is noisy; text over photos is not covered.", "Axe INCOMPLETE nodes were not decided by axe.", "Tab walk proves an indicator exists, not that it is visible.", "No live data, real device, screen reader, Safari, zoom or forced-colors evidence."];
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ kind: "diagnostic", release_signoff: false, threshold: THRESH, summary: sum, limitations, results }, null, 1));
fs.writeFileSync(path.join(OUT, "results.md"), `Diagnostic evidence. Not release sign-off.\n\n| id | status | detail |\n|---|---|---|\n` + results.map((r) => `| ${r.id} | ${r.status} | ${(r.detail || "").replace(/\|/g, "/")} |`).join("\n") + "\n\nLimitations:\n" + limitations.map((l) => `- ${l}`).join("\n") + "\n");
console.log(JSON.stringify(sum)); process.exit(0);
