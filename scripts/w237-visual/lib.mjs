// Shared pieces for the W-237 harness. One page opener, one request guard, one set of status rules.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { PNG } = require("pngjs");
export const axeSource = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
export const THRESH = 4.5;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json" };

export function serve(root) {
  return new Promise((res) => {
    const s = http.createServer((q, r) => {
      const p = path.join(root, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
      if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { "content-type": MIME[path.extname(p)] || "application/octet-stream" }); fs.createReadStream(p).pipe(r);
    }).listen(0, "127.0.0.1", () => res(s));
  });
}
export const originOf = (server) => `http://127.0.0.1:${server.address().port}`;

// The one opener. Exactly one origin is allowed (the test server). Every other network request, every
// WebSocket and every service worker is blocked and counted. /api/ on the allowed origin is answered from
// the fixture map (URL fragment -> JSON), or [] when no fragment matches. data: and blob: are not network.
export async function openPage(browser, { server, viewport, theme, fixtures, init }) {
  const origin = originOf(server);
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, serviceWorkers: "block" });
  const log = { blocked: [], blockedSockets: 0, fixtureHits: [], emptyApi: [], pageErrors: [] };
  if (theme) await ctx.addInitScript((th) => { try { if (!localStorage.getItem("cabin-theme")) localStorage.setItem("cabin-theme", th); } catch (e) {} }, theme);
  if (init) await ctx.addInitScript(init);
  await ctx.route("**/*", (rt) => {
    const u = rt.request().url();
    if (/^(data|blob):/.test(u)) return rt.continue();
    let o = ""; try { o = new URL(u).origin; } catch (e) {}
    if (o !== origin) { log.blocked.push(o || u.slice(0, 60)); return rt.abort(); }
    if (/\/api\//.test(new URL(u).pathname)) {
      const hit = fixtures && Object.keys(fixtures).find((k) => u.includes(k));
      (hit ? log.fixtureHits : log.emptyApi).push(u.replace(origin, ""));
      return rt.fulfill({ contentType: "application/json", body: JSON.stringify(hit ? fixtures[hit] : []) });
    }
    return rt.continue();
  });
  await ctx.routeWebSocket(/.*/, (ws) => { log.blockedSockets++; ws.close(); });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log.pageErrors.push(String(e)));
  return { page, ctx, log, origin };
}

const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const parseRgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);

export async function pixelContrast(page, shot) {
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
// Zero sampled text is a blank or unrendered page: NOT_RUN, never PASS.
export const contrastStatus = (pc) => (pc.sampled === 0 ? "NOT_RUN" : pc.fails.length ? "FAIL" : "PASS");

export async function axeCheck(page) {
  await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const r = await axe.run(document, { runOnly: ["color-contrast", "label", "button-name", "link-name", "image-alt"] });
    const nodes = (x) => x.nodes.slice(0, 4).map((m) => m.target.join(" ") + " :: " + ((m.any[0] || m.all[0] || m.none[0] || {}).message || "").slice(0, 90));
    return { violations: r.violations.map((x) => ({ id: x.id, n: x.nodes.length, nodes: nodes(x) })), incomplete: r.incomplete.map((x) => ({ id: x.id, n: x.nodes.length, nodes: nodes(x) })) };
  });
}
// Incomplete nodes were not decided by axe: coverage is incomplete, so never PASS.
export const axeStatus = (a) => (a.violations.length ? "FAIL" : a.incomplete.length ? "INCOMPLETE" : "PASS");

// Live switch. PASS needs: starting theme confirmed in the DOM and in storage, target applied in the DOM and in
// storage, the ground colour changed, and the target still applied after a reload.
export async function switchCheck(page, url, from, to) {
  await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(500);
  const read = () => page.evaluate(() => ({ dom: document.documentElement.getAttribute("data-theme"), ls: (() => { try { return localStorage.getItem("cabin-theme"); } catch (e) { return "ERR"; } })(), bg: getComputedStyle(document.body).backgroundColor }));
  const s0 = await read();
  if (s0.dom !== from || s0.ls !== from) return { status: "FAIL", detail: `start not confirmed: ${JSON.stringify(s0)}` };
  const err = await page.evaluate((t) => { try { applyTheme(t); return null; } catch (e) { return String(e); } }, to);
  if (err) return { status: "FAIL", detail: `applyTheme threw: ${err}` };
  const s1 = await read();
  await page.reload({ waitUntil: "load" }); await page.waitForTimeout(400);
  const s2 = await read();
  const ok = s1.dom === to && s1.ls === to && s1.bg !== s0.bg && s2.dom === to;
  return { status: ok ? "PASS" : "FAIL", detail: JSON.stringify({ start: s0, after: s1, reloaded: s2 }) };
}
export const statusRank = { FAIL: 0, INCOMPLETE: 1, NOT_RUN: 2, MANUAL: 3, PASS: 4 };
