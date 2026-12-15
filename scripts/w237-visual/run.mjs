// W-237 visual verification harness (skeleton). Offline, no network, no live data.
// Usage: node run.mjs --hub <family-hub dir> --ui <ui dist dir> --out <dir> [--themes modern,clean] [--api-fixtures <json>]
// Needs: playwright, axe-core, pngjs resolvable (NODE_PATH). CHROMIUM_PATH optional.
// Result vocabulary: PASS, FAIL, NOT_RUN, MANUAL. MANUAL and NOT_RUN are never reported as PASS.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { PNG } = require("pngjs");
const axeSource = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > -1 ? process.argv[i + 1] : d; };
const HUB = path.resolve(arg("hub")), UI = path.resolve(arg("ui")), OUT = path.resolve(arg("out", "w237-out"));
const THEMES = arg("themes", "modern,clean").split(",");
const FIX = arg("api-fixtures") ? JSON.parse(fs.readFileSync(arg("api-fixtures"), "utf8")) : null;
const THRESH = 4.5;
const VIEWPORTS = [
  { id: "390", w: 390, h: 844 }, { id: "768", w: 768, h: 1024 },
  { id: "1280", w: 1280, h: 800 }, { id: "kiosk", w: 1920, h: 1080 },
];
const SURFACES = [{ id: "hub", root: HUB, entry: "family-hub.html" }, { id: "cabin", root: UI, entry: "index.html" }];
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json" };

function serve(root) {
  return new Promise((res) => {
    const s = http.createServer((q, r) => {
      const p = path.join(root, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
      if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { "content-type": MIME[path.extname(p)] || "application/octet-stream" }); fs.createReadStream(p).pipe(r);
    }).listen(0, "127.0.0.1", () => res(s));
  });
}
const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const parseRgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);

// Pixel-sampled contrast: text colour from computed style, background from the screenshot around the text box.
async function pixelContrast(page, shot) {
  const png = PNG.sync.read(shot);
  const boxes = await page.evaluate(() => {
    const out = []; const dpr = devicePixelRatio;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n; while ((n = w.nextNode()) && out.length < 400) {
      if (!n.nodeValue.trim()) continue; const el = n.parentElement; if (!el) continue;
      const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity === 0) continue;
      const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect();
      if (b.width < 4 || b.height < 4 || b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth) continue;
      out.push({ t: n.nodeValue.trim().slice(0, 30), c: cs.color, x: b.left * dpr, y: b.top * dpr, w: b.width * dpr, h: b.height * dpr, img: !!el.closest("img,video,canvas") });
    } return out;
  });
  const fails = []; let n = 0;
  for (const b of boxes) {
    const fg = parseRgb(b.c); if (fg.length < 3) continue;
    const pts = [[b.x - 2, b.y - 2], [b.x + b.w + 1, b.y - 2], [b.x - 2, b.y + b.h + 1], [b.x + b.w + 1, b.y + b.h + 1]]
      .filter(([x, y]) => x >= 0 && y >= 0 && x < png.width && y < png.height).map(([x, y]) => { const i = (png.width * (y | 0) + (x | 0)) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]]; });
    if (!pts.length) continue; n++;
    const worst = Math.min(...pts.map((p) => ratio(fg, p)));
    if (worst < THRESH) fails.push({ text: b.t, ratio: +worst.toFixed(2), image_adjacent: b.img });
  }
  return { sampled: n, fails };
}

const results = []; const add = (r) => { results.push(r); console.log(r.status.padEnd(8), r.id); };
fs.mkdirSync(OUT, { recursive: true });
const servers = {}; for (const s of SURFACES) servers[s.id] = await serve(s.root);
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

for (const s of SURFACES) {
  const base = `http://127.0.0.1:${servers[s.id].address().port}/${s.entry}`;
  for (const t of THEMES) for (const v of VIEWPORTS) {
    const key = `${s.id}.${t}.${v.id}`;
    const ctx = await browser.newContext({ viewport: { width: v.w, height: v.h }, deviceScaleFactor: 1 });
    await ctx.addInitScript((th) => { try { localStorage.setItem("cabin-theme", th); } catch (e) {} }, t);
    const page = await ctx.newPage(); const errs = [];
    page.on("pageerror", (e) => errs.push(String(e)));
    await page.route("**/*", (rt) => {
      const u = rt.request().url();
      if (u.startsWith("http://127.0.0.1")) {
        if (/\/api\//.test(u)) { const hit = FIX && Object.keys(FIX).find((k) => u.includes(k)); return rt.fulfill({ contentType: "application/json", body: JSON.stringify(hit ? FIX[hit] : []) }); }
        return rt.continue();
      } return rt.abort();
    });
    try {
      await page.goto(base, { waitUntil: "load" }); await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }); await page.waitForTimeout(1200);
      if (s.id === "hub") await page.addStyleTag({ content: "#auth-overlay,.auth-overlay{display:none!important}" }).catch(() => {});
      const th = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
      add({ id: `${key}.theme-applied`, status: th === t ? "PASS" : "FAIL", detail: `data-theme=${th}` });
      const shot = await page.screenshot({ path: path.join(OUT, `${key}.png`), fullPage: false });
      await page.evaluate(axeSource);
      const ax = await page.evaluate(async () => (await axe.run(document, { runOnly: ["color-contrast", "label", "button-name", "link-name", "image-alt"] })).violations.map((x) => ({ id: x.id, n: x.nodes.length, nodes: x.nodes.slice(0, 4).map((m) => m.target.join(" ") + " :: " + (m.any[0] ? m.any[0].message.slice(0, 90) : "")) })));
      add({ id: `${key}.axe`, status: ax.length ? "FAIL" : "PASS", detail: JSON.stringify(ax) });
      const pc = await pixelContrast(page, shot);
      add({ id: `${key}.pixel-contrast`, status: pc.fails.length ? "FAIL" : "PASS", detail: `sampled=${pc.sampled} fails=${pc.fails.length}`, fails: pc.fails.slice(0, 20), note: "text over photos or images is not covered" });
      add({ id: `${key}.pageerrors`, status: errs.length ? "FAIL" : "PASS", detail: errs.slice(0, 3).join(" | ") });
      // focus walk: 12 Tab stops, focus indicator must be visibly different from unfocused (outline or box-shadow present)
      let bad = 0, seen = 0;
      for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); const r = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const c = getComputedStyle(e); return { o: c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0, s: c.boxShadow !== "none" }; }); if (r) { seen++; if (!r.o && !r.s) bad++; } }
      add({ id: `${key}.focus-walk`, status: seen === 0 ? "NOT_RUN" : bad ? "FAIL" : "PASS", detail: `stops=${seen} without_indicator=${bad}`, note: "computed outline or shadow only; look of the ring is MANUAL" });
    } catch (e) { add({ id: `${key}.run`, status: "FAIL", detail: String(e).slice(0, 200) }); }
    await ctx.close();
  }
}
// Live theme switching, both directions, Family Hub only (applyTheme is a page global). Cabin UI switching is MANUAL.
for (const [from, to] of [["modern", "clean"], ["clean", "modern"]]) {
  if (!THEMES.includes(from) || !THEMES.includes(to)) { add({ id: `hub.switch.${from}-to-${to}`, status: "NOT_RUN", detail: "theme not registered at this head" }); continue; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript((th) => { try { localStorage.setItem("cabin-theme", th); } catch (e) {} }, from);
  const page = await ctx.newPage(); await page.route("**/*", (rt) => rt.request().url().startsWith("http://127.0.0.1") ? rt.continue() : rt.abort());
  await page.goto(`http://127.0.0.1:${servers.hub.address().port}/family-hub.html`); await page.waitForTimeout(500);
  const r = await page.evaluate((to) => { try { const b0 = getComputedStyle(document.body).backgroundColor; applyTheme(to); return { b0, b1: getComputedStyle(document.body).backgroundColor, th: document.documentElement.getAttribute("data-theme"), ls: localStorage.getItem("cabin-theme") }; } catch (e) { return { err: String(e) }; } }, to);
  add({ id: `hub.switch.${from}-to-${to}`, status: r.err ? "FAIL" : r.th === to && r.b0 !== r.b1 ? "PASS" : "FAIL", detail: JSON.stringify(r) });
  await page.screenshot({ path: path.join(OUT, `hub.switch.${from}-to-${to}.png`) }); await ctx.close();
}
for (const id of ["cabin.switch.modern-to-clean", "cabin.switch.clean-to-modern", "populated-chart.hub", "populated-chart.cabin", "hover-walk", "kiosk-real-display", "real-device", "screen-reader", "safari", "zoom-200", "forced-colors", "text-over-images", "camera-and-alert-rows-live"]) {
  const popul = id.startsWith("populated") ? (FIX ? "MANUAL" : "NOT_RUN") : null;
  add({ id, status: popul || (id.endsWith("switch.modern-to-clean") || id.includes("switch.clean") ? "MANUAL" : id === "hover-walk" ? "MANUAL" : "NOT_RUN"), detail: popul === "MANUAL" ? "fixtures supplied, a person judges the chart" : "not automated in this skeleton" });
}
await browser.close(); for (const k in servers) servers[k].close();
const sum = results.reduce((m, r) => (m[r.status] = (m[r.status] || 0) + 1, m), {});
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ threshold: THRESH, summary: sum, results }, null, 1));
fs.writeFileSync(path.join(OUT, "results.md"), `| id | status | detail |\n|---|---|---|\n` + results.map((r) => `| ${r.id} | ${r.status} | ${(r.detail || "").replace(/\|/g, "/")} |`).join("\n") + "\n");
console.log(JSON.stringify(sum)); process.exit(0);
