// Behavioral integration check; no backend, sign-in, or live devices.
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

(async () => {
  const server = http.createServer((req, res) => {
    const file = path.join(root, new URL(req.url, 'http://localhost').pathname);
    fs.readFile(file, (error, bytes) => {
      res.writeHead(error ? 404 : 200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
      res.end(error ? 'Not found' : bytes);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch();
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 720 }]) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/family-hub.html?kiosk=1`);
    // Auth is outside this local check; expose the signed-in hub fixture.
    await page.evaluate(() => document.getElementById('auth-overlay').classList.add('hidden'));
    // 2026-12-10: the decorative bottom-bar mark was removed with the unicorn branding.
    assert.equal(await page.locator('#bottom-bar img').count(), 0);
    assert.equal(await page.locator('#bottom-bar [data-unicorn-pong]').count(), 0);
    assert.equal(await page.locator('#next-photo-btn').isVisible(), true);
    assert.equal(await page.locator('#bottom-bar').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    if (viewport.width === 390) {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await page.evaluate(() => toggleSettings());
    const entry = page.getByRole('button', { name: 'Screen Saver', exact: true });
    await entry.waitFor({ state: 'visible' });
    // 2026-12-10 kiosk collision check (measured, not assumed): the launcher must not meet the fixed Kiosk controls
    // and must be the element that receives a click at its centre.
    await page.waitForTimeout(700);
    const geometry = await page.evaluate(() => {
      const rect = el => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, r: b.right, b: b.bottom }; };
      const launcher = document.querySelector('.unicorn-pong-entry button');
      const nav = document.getElementById('kiosk-controls');
      const a = rect(launcher), n = rect(nav);
      const top = document.elementFromPoint((a.x + a.r) / 2, (a.y + a.b) / 2);
      return { apart: a.r <= n.x || n.r <= a.x || a.b <= n.y || n.b <= a.y, hit: top === launcher || launcher.contains(top) };
    });
    assert.deepEqual(geometry, { apart: true, hit: true }, `launcher overlaps Kiosk controls or is covered at ${viewport.width}px`);
    assert.equal(await page.locator('dialog.unicorn-pong').count(), 0);
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('dialog.unicorn-pong').count(), 0);
    assert.equal(await entry.locator('img').evaluate(img => img.complete && img.naturalWidth > 0), true);
    await entry.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Screen Saver' });
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await dialog.getByRole('button', { name: 'Resume' }).count(), 1);
    await dialog.getByRole('button', { name: 'Resume' }).click();
    assert.equal(await page.locator('#settings-panel').evaluate(el => el.classList.contains('open')), true);
    await dialog.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await entry.evaluate(el => document.activeElement === el), true);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('kiosk-mode')), true);
    assert.equal(await page.locator('#settings-panel').evaluate(el => el.classList.contains('open')), true);
    await page.keyboard.press('Space');
    await dialog.waitFor({ state: 'visible' });
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('dialog.unicorn-pong').count(), 1);
    assert.equal(await page.locator('#settings-panel').evaluate(el => el.classList.contains('open')), true);
    // Once Pong closes, the original app shortcuts take over again.
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#settings-panel').evaluate(el => el.classList.contains('open')), false);
    if (viewport.width > 900) {
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('kiosk-mode')), true);
      await page.keyboard.press('Escape');
    }
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('kiosk-mode')), false);
    await page.close();
    console.log(`PASS Family Hub ${viewport.width}px: no overflow, window-mark entry clear of the Kiosk controls, optional entry, keyboard open/close, reduced motion, focus return, kiosk/settings preserved, single dialog`);
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
