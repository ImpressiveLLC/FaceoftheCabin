import { test, expect } from '@playwright/test';

// 2026-12-10: on normal monitors the Screen Saver launcher (in-flow footer) sat under the fixed bottom-left Kiosk switch,
// hidden and unclickable in kiosk mode. Measured rectangles, not coordinates: they must not intersect and both must be
// reachable (the element at each centre is the control itself), with kiosk on and off, across desktop widths, a short
// viewport and the mobile fallback. Pong behaviour has its own tests.
const sizes = [[1280, 720], [1366, 768], [1440, 900], [1920, 1080], [601, 700], [1280, 500], [390, 844]];

async function open(page, w, h, kiosk) {
  await page.setViewportSize({ width: w, height: h });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' && !url.pathname.startsWith('/api/')) return route.continue();
    if (!url.pathname.startsWith('/api/')) return route.abort();
    await route.fulfill({ status: 200, contentType: 'application/json', body: url.pathname.endsWith('devices') ? '[]' : '{}' });
  });
  await page.goto(`/?panel=MONITORING&kiosk=${kiosk}`);
  await expect(page.locator('.kiosk-toggle')).toBeVisible();
}

const reach = el => {
  const b = el.getBoundingClientRect();
  const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
  return { inView: b.x >= 0 && b.y >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, hit: !!top && (top === el || el.contains(top)) };
};

for (const kiosk of ['0', '1']) {
  for (const [w, h] of sizes) {
    test(`kiosk=${kiosk} ${w}x${h}: launcher and Kiosk switch do not overlap and both are reachable`, async ({ page }) => {
      await open(page, w, h, kiosk);
      const launcher = page.locator('.unicorn-pong-entry button');
      await launcher.scrollIntoViewIfNeeded();
      const toggle = page.locator('.kiosk-toggle');
      const a = await toggle.boundingBox();
      const b = await launcher.boundingBox();
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      expect(apart, `toggle ${JSON.stringify(a)} launcher ${JSON.stringify(b)}`).toBe(true);
      for (const loc of [toggle, launcher]) {
        const r = await loc.evaluate(reach);
        expect(r.inView && r.hit, `${await loc.getAttribute('class') ?? 'launcher'} ${JSON.stringify(r)}`).toBe(true);
      }
      if (w >= 601 && h >= 501) {
        // Explicit spacing from the viewport edges, safe areas included (none in this browser).
        expect(w - (b.x + b.width)).toBeGreaterThanOrEqual(12);
        expect(h - (b.y + b.height)).toBeGreaterThanOrEqual(12);
      }
    });
  }
}
