// Harness self-test: proves the rules Codex asked for on synthetic pages. Exit 1 if any expectation fails.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { serve, openPage, pixelContrast, contrastStatus, axeCheck, axeStatus, switchCheck, originOf } from "./lib.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "w237-self-"));
const page = (name, body) => fs.writeFileSync(path.join(dir, name), `<!doctype html><meta charset=utf-8><body style="margin:0;background:#fff;color:#111;font:16px sans-serif">${body}`);
page("blank.html", "<div style='height:300px'></div>");
page("populated.html", "<h1 id=h>Loading</h1><script>fetch('/api/items').then(r=>r.json()).then(d=>{document.getElementById('h').textContent=d.map(x=>x.name).join(' ')||''})</script>");
page("gradient.html", "<div style='padding:40px;background:linear-gradient(90deg,#fff,#222)'><p style='color:#777'>Text over a gradient</p></div>");
const sw = (persist) => `<html><script>var K='cabin-theme';var st=null;try{st=localStorage.getItem(K)}catch(e){}if(!st){st='modern';localStorage.setItem(K,st)}document.documentElement.setAttribute('data-theme',st);function paint(t){document.body.style.background=t==='clean'?'#f5f4ef':'#101010'}function applyTheme(t){document.documentElement.setAttribute('data-theme',t);paint(t);${persist ? "localStorage.setItem(K,t);" : ""}}addEventListener('DOMContentLoaded',function(){paint(document.documentElement.getAttribute('data-theme'))})</script><body><p>hi</p>`;
fs.writeFileSync(path.join(dir, "persist-ok.html"), `<!doctype html>${sw(true)}`);
fs.writeFileSync(path.join(dir, "persist-fail.html"), `<!doctype html>${sw(false)}`);
const server = await serve(dir), other = await serve(dir);
page("leaky.html", `<p>leak test</p><script>fetch('http://example.invalid/x').catch(()=>{});fetch('${originOf(other)}/blank.html').catch(()=>{});try{new WebSocket('ws://127.0.0.1:9/x')}catch(e){}</script>`);
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = 0; const expect = (name, got, want) => { const ok = got === want; if (!ok) failed++; console.log(ok ? "OK  " : "BAD ", name, "got=" + got, "want=" + want); };
const vp = { width: 800, height: 600 };
async function open(opts = {}) { return openPage(browser, { server, viewport: vp, ...opts }); }

{ // empty: blank render samples zero pixels
  const { page: p, ctx } = await open(); await p.goto(`${originOf(server)}/blank.html`);
  const pc = await pixelContrast(p, await p.screenshot()); expect("empty render -> pixel-contrast", contrastStatus(pc), "NOT_RUN"); expect("empty render sampled", pc.sampled, 0); await ctx.close(); }
{ // populated: fixture fills the page, text is sampled and passes
  const { page: p, ctx, log } = await open({ fixtures: { "/api/items": [{ name: "Fixture text" }] } }); await p.goto(`${originOf(server)}/populated.html`); await p.waitForTimeout(500);
  const pc = await pixelContrast(p, await p.screenshot()); expect("populated -> pixel-contrast", contrastStatus(pc), "PASS"); expect("populated fixture hit", log.fixtureHits.length, 1); await ctx.close(); }
{ // same page without a fixture: API answers [], page stays empty of data text
  const { page: p, ctx, log } = await open(); await p.goto(`${originOf(server)}/populated.html`); await p.waitForTimeout(500);
  expect("no fixture -> empty api answered", log.emptyApi.length, 1); await ctx.close(); }
{ // axe incomplete: text over a gradient cannot be decided
  const { page: p, ctx } = await open(); await p.goto(`${originOf(server)}/gradient.html`);
  const a = await axeCheck(p); expect("gradient -> axe status", axeStatus(a), "INCOMPLETE"); expect("gradient incomplete recorded", a.incomplete.length > 0 || a.violations.length > 0, true); await ctx.close(); }
{ // switch: persists vs fails to persist
  for (const [name, want] of [["persist-ok.html", "PASS"], ["persist-fail.html", "FAIL"]]) {
    const { page: p, ctx } = await open(); const r = await switchCheck(p, `${originOf(server)}/${name}`, "modern", "clean"); expect(`switch ${name}`, r.status, want); await ctx.close(); }
  const { page: p, ctx } = await open(); const r = await switchCheck(p, `${originOf(server)}/persist-ok.html`, "clean", "modern"); expect("switch wrong starting theme", r.status, "FAIL"); await ctx.close(); }
{ // blocked: other origin, other port on localhost, websocket
  const { page: p, ctx, log } = await open(); await p.goto(`${originOf(server)}/leaky.html`); await p.waitForTimeout(800);
  expect("blocked non-fixture origins", log.blocked.length >= 2, true);
  expect("other localhost port blocked", log.blocked.includes(originOf(other)), true);
  expect("websocket blocked", log.blockedSockets >= 1, true); await ctx.close(); }
await browser.close(); server.close(); other.close();
console.log(failed ? `SELFTEST FAILED ${failed}` : "SELFTEST OK"); process.exit(failed ? 1 : 0);
