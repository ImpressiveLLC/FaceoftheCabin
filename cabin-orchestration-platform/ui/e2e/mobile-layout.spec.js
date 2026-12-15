import { test, expect } from '@playwright/test';
import profiles from '../src/attentionProfiles.json' with { type: 'json' };

// Registry-shaped synthetic data, not cabin inventory. Derive the supported
// measurement/unit from the compiled ontology, not a second threshold table.
const measurement = profiles.measurements.humidity_percent;
const devices = Array.from({ length: 8 }, (_, i) => ({
  deviceId: `fixture-${i}`, name: i === 0 ? 'Long_registry_device_name_without_spaces_123456789' : `Fixture ${i}`,
  type: 'HUMIDITY_SENSOR', state: i === 5 ? 'OFFLINE' : 'ONLINE', location: 'cabin',
  lastSeen: '2026-12-08T12:00:00Z',
  attributes: { enabled: true, [measurement.semanticField]: 42 + i },
}));
async function fixture(page, theme, count = 6, { origin = '', preferencesFail = false } = {}) {
  let registry = devices.slice(0, count);
  await page.addInitScript(theme => localStorage.setItem('cabin-theme', theme), theme);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' && !url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname;
    if (preferencesFail && path.includes('/monitoring-preferences')) return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    let body = {};
    if (path === '/api/devices') body = registry;
    else if (path.includes('/reported-fields')) body = Object.fromEntries(registry.map(d => [d.deviceId, [measurement.semanticField]]));
    else if (path.includes('/telemetry-history')) body = { requestedDays: 30, effectiveDays: 30, clamped: false,
      points: ['2026-12-06', '2026-12-07', '2026-12-08'].map((day, i) => ({ day: `${day}T00:00:00Z`, avg: 42 + i, min: 41 + i, max: 43 + i, sampleCount: 24 })) };
    else if (path.includes('/weather/outdoor-history')) body = { points: [], stations: [] };
    else if (path.includes('/api/alerts/active')) body = { alerts: [], generatedAt: '2026-12-08T12:00:00Z' };
    else if (path.includes('/api/events') || path.includes('/api/workflows') || path.includes('/api/locations')) body = [];
    if (!path.startsWith('/api/') && !path.startsWith('/actuator/')) return route.abort();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(`${origin}/?panel=MONITORING`);
  return next => { registry = next; };
}
for (const theme of ['modern', 'signal']) {
  for (const width of [375, 390, 430, 1280]) {
    test(`M1/M2 ${theme} ${width}: real Monitoring fits registry and chart`, async ({ page }) => {
      await page.setViewportSize({ width, height: 850 });
      await fixture(page, theme);
      await expect(page.locator('.kpi-tile').first()).toBeVisible();
      const chart = page.getByRole('img', { name: 'Sensor history chart' });
      await expect(chart).toBeVisible();
      const box = await chart.boundingBox();
      if (width <= 600) {
        const rail = await page.locator('.nav-rail').boundingBox();
        expect(rail.width).toBe(width);
        for (const target of await page.locator('.nav-rail > button, .nav-more summary').all()) {
          const rect = await target.boundingBox();
          expect(rect.width).toBeGreaterThanOrEqual(44);
          expect(rect.height).toBeGreaterThanOrEqual(44);
        }
        expect(box.width).toBeGreaterThanOrEqual(width - 60);
        expect(box.height).toBeGreaterThanOrEqual(65);
        const cols = await page.locator('.kpi-grid').first().evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
        expect(cols).toBeGreaterThanOrEqual(3);
        for (const id of ['FAMILY_CONFIG','DEVICE_MANAGER','MONITORING','CAMERA_EVENTS','HELPDESK'])
          await expect(page.locator(`.nav-rail [data-destination="${id}"]`)).toBeVisible();
        await page.locator('.nav-more summary').click();
      }
      await expect(page.locator('[data-destination="RULES_ENGINE"]')).toBeVisible();
      const overflow = await page.evaluate(() => ({ body: document.documentElement.scrollWidth > innerWidth,
        cards: [...document.querySelectorAll('.kpi-tile')].some(el => el.scrollWidth > el.clientWidth + 1) }));
      expect(overflow).toEqual({ body: false, cards: false });
      await expect(page.locator('.sensor-history-axis-label').first()).toHaveCSS('font-size', '12px');
      await chart.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `test-results/${theme}-${width}.png`, fullPage: true });
    });
  }
}
test('M2 registry addition/removal does not depend on a fixed device list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  const setRegistry = await fixture(page, 'signal', 3);
  await expect(page.locator('.kpi-tile')).toHaveCount(3);
  setRegistry(devices.slice(0, 7));
  await page.reload();
  await expect(page.locator('.kpi-tile')).toHaveCount(7);
  setRegistry(devices.slice(0, 2).map(d => ({ ...d, name: 'Amended_' + d.name, state: 'OFFLINE' })));
  await page.reload();
  await expect(page.locator('.kpi-tile')).toHaveCount(2);
  await expect(page.locator('.kpi-tile').first()).toContainText('Amended_');
  expect(await page.locator('.kpi-tile').first().evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('M1 responsive disclosure and kiosk preserve every destination', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await fixture(page, 'signal');
  await page.locator('.nav-more summary').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.nav-more')).not.toHaveAttribute('open');
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.locator('[data-destination="RULES_ENGINE"]').click();
  await expect(page.locator('[data-destination="FAMILY_HUB"]')).toBeVisible();
  await page.locator('[data-destination="FAMILY_HUB"]').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-destination="RULES_ENGINE"]')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 850 });
  await page.getByRole('switch', { name: /kiosk/i }).click();
  await expect(page.locator('.nav-rail')).toBeHidden();
  await page.getByRole('switch', { name: /kiosk/i }).click();
  await expect(page.locator('.nav-rail')).toBeVisible();
});

for (const theme of ['modern', 'signal']) {
  test(`M1 ${theme}: More fits and toggles, final card clears navigation, landscape stays usable`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await fixture(page, theme);
    const summary = page.locator('.nav-more summary');
    await summary.click();
    for (const button of await page.locator('.nav-more-items button').all()) {
      const box = await button.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(box.y + box.height).toBeLessThanOrEqual(700);
      expect(await button.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
    }
    await summary.click();
    await expect(page.locator('.nav-more')).not.toHaveAttribute('open');
    const lastCard = page.locator('.kpi-tile').last();
    await lastCard.scrollIntoViewIfNeeded();
    const card = await lastCard.boundingBox();
    const rail = await page.locator('.nav-rail').boundingBox();
    // Subpixel border rounding may differ by half a CSS pixel.
    expect(card.y + card.height).toBeLessThanOrEqual(rail.y + 1);
    await page.setViewportSize({ width: 844, height: 390 });
    const chart = page.getByRole('img', { name: 'Sensor history chart' });
    await chart.scrollIntoViewIfNeeded();
    expect((await chart.boundingBox()).width).toBeGreaterThanOrEqual(600);
    for (const button of await page.locator('.nav-rail button[data-destination]').all()) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport();
      expect(await button.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

for (const theme of ['modern', 'signal']) {
  for (const width of [667, 844]) {
    test(`M1 Kiosk narrow landscape ${theme} ${width}: visible before any scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height: 375 });
      await fixture(page, theme);
      const kiosk = page.getByRole('switch', { name: /kiosk/i });
      const reachable = async () => {
        const box = await kiosk.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.y + box.height).toBeLessThanOrEqual(375);
        expect(await kiosk.evaluate(el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })).toBe(true);
      };
      await expect(kiosk).toBeVisible();
      await reachable();
      await kiosk.click();
      await expect(page.locator('.nav-rail')).toBeHidden();
      await reachable();
      await kiosk.click();
      await expect(page.locator('.nav-rail')).toBeVisible();
      await reachable();
    });
  }
}

// W-177: the verdict control and its ranges are read together. On a phone the one panel sits directly after the active card's
// row, and the page moves at most once, by the least amount, never so far that the control that was used leaves the visible
// area (the scrolling region between the header and the bottom navigation).
// 'prefs-error' is the build with shared Monitoring preferences on and the preferences read failing, which adds a status line
// above the tiles ("Saved order unavailable"). It must not take a grid cell and shift the rows.
const W177_ORIGINS = [['default', {}], ['prefs-error', { origin: 'http://127.0.0.1:5190', preferencesFail: true }]];
for (const [origin, options] of W177_ORIGINS) for (const theme of ['modern', 'signal']) {
  for (const height of [844, 667]) {
    test(`W-177 ${origin} ${theme} 390x${height}: control and ranges are visible together, by keyboard and by tap`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height });
      const setRegistry = await fixture(page, theme, 6, options);
      // A reading gets a verdict when it is room air: indoor, with an air sensor on the same box.
      const air = { deviceId: 'fixture-air', name: 'Air', type: 'CO2_SENSOR', state: 'ONLINE', location: 'cabin', lastSeen: '2026-12-08T12:00:00Z',
        attributes: { enabled: true, co2: 720, placement: 'indoor', haDeviceId: 'fixture-box' } };
      setRegistry([...devices.slice(0, 6).map(d => ({ ...d, attributes: { ...d.attributes, placement: 'indoor', haDeviceId: 'fixture-box' } })), air]);
      await page.reload();
      await expect(page.locator('.kpi-tile').first()).toBeVisible();
      if (origin === 'prefs-error') await expect(page.getByText('Saved order unavailable')).toBeVisible();
      const triggers = page.getByRole('button', { name: /show ranges/ });
      const count = await triggers.count();
      expect(count).toBeGreaterThan(2);
      const area = () => page.evaluate(() => {
        let s = document.querySelector('.kpi-grid').parentElement;
        while (s && !/(auto|scroll)/.test(getComputedStyle(s).overflowY)) s = s.parentElement;
        const r = s ? s.getBoundingClientRect() : { top: 0, bottom: innerHeight };
        return { top: r.top, bottom: r.bottom };
      });
      const clear = async locator => {
        const a = await area();
        const r = await locator.boundingBox();
        expect(r.y).toBeGreaterThanOrEqual(a.top - 1);
        expect(r.y + r.height).toBeLessThanOrEqual(a.bottom + 1);
        expect(await locator.evaluate(el => {
          const b = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(b.x + Math.min(b.width / 2, 20), b.y + b.height / 2));
        })).toBe(true);
      };
      let widest = 1;
      for (let index = 0; index < count; index += 1) {   // every card: both sides of each row break
        const trigger = triggers.nth(index);
        await trigger.scrollIntoViewIfNeeded();
        await trigger.focus();
        await page.keyboard.press('Enter');
        const panel = page.getByRole('region', { name: 'Reading ranges' });
        await expect(panel).toBeVisible();
        await clear(trigger);
        const a = await area();
        const t = await trigger.boundingBox();
        const p = await panel.boundingBox();
        if (p.y + p.height - t.y <= a.bottom - a.top - 16) await clear(panel);   // when both fit, both are in view
        // Real row geometry: the panel starts at or below the bottom of the active card's row, the cards of that row end above it,
        // and every card of a later row starts below it. A panel a row late, or inside the row, fails one of these.
        const geometry = await trigger.evaluate(button => {
          const mine = button.closest('.kpi-tile').getBoundingClientRect();
          const panelRect = document.querySelector('.reading-detail').getBoundingClientRect();
          const tiles = [...document.querySelectorAll('.kpi-tile')].map(t => t.getBoundingClientRect());
          const sameRow = tiles.filter(r => Math.abs(r.top - mine.top) < 2);
          const later = tiles.filter(r => r.top > mine.top + 2);
          return { rowBottom: Math.max(...sameRow.map(r => r.bottom)), panelTop: panelRect.top, panelBottom: panelRect.bottom,
                   nextRowTop: later.length ? Math.min(...later.map(r => r.top)) : Infinity, rowSize: sameRow.length };
        });
        expect(geometry.panelTop).toBeGreaterThanOrEqual(geometry.rowBottom - 1);
        expect(geometry.nextRowTop).toBeGreaterThanOrEqual(geometry.panelBottom - 1);
        widest = Math.max(widest, geometry.rowSize);
        await page.keyboard.press('Space');
        await expect(panel).toBeHidden();
        await clear(trigger);
        await trigger.click();                       // a tap opens it the same way
        await expect(panel).toBeVisible();
        await clear(trigger);
        await trigger.click();
        await expect(panel).toBeHidden();
      }
      expect(widest).toBeGreaterThan(1);   // the geometry was checked on rows holding more than one card
    });
  }
}
