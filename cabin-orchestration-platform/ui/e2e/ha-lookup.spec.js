import { test, expect } from '@playwright/test';
import { build } from 'vite';
import { fileURLToPath } from 'node:url';

// W-222. No backend, service worker, credentials or live discovery.
test.use({ serviceWorkers: 'block' });
const origin = 'https://fixture.invalid';
const cabin = '/cabin/api/devices';
const lookup = '/api/devices/discovery/ha-lookup';
const revision = 'ab12'.repeat(10);
const sourceUrl = `https://github.com/home-assistant/works-with.home-assistant.io/blob/${revision}/src/data/devices/test-1.json`;
const exact = { status: 'exact', revision, products: [{
  brand: 'Example', model: 'X1', name: 'Catalog sensor', category: 'Air quality', protocols: ['Zigbee'], regions: ['US'], sourceUrl,
}] };

let script, css;
test.beforeAll(async () => {
  const input = fileURLToPath(new URL('./ha-lookup-view.jsx', import.meta.url));
  const { output } = await build({
    logLevel: 'error',
    define: { 'import.meta.env.VITE_CABIN_API_BASE': '"/cabin"', 'import.meta.env.VITE_HOME_API_BASE': '"/home"' },
    build: { write: false, rollupOptions: { input } },
  });
  script = output.find(file => file.isEntry).code;
  css = output.filter(file => file.fileName.endsWith('.css')).map(file => file.source).join('\n');
});

async function mount(page, handlers, hash = '') {
  const calls = [];
  await page.context().route('**/*', route => {
    const req = route.request();
    if (req.url() === origin + '/' && req.isNavigationRequest()) {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main id="fixture"></main>' });
    }
    const url = new URL(req.url());
    const path = url.pathname + url.search;
    const body = req.headers()['content-type'] === 'application/json' ? req.postDataJSON() : req.postData();
    // Record before blocking. A swallowed fetch error must still fail the request assertion.
    calls.push([req.method(), url.origin === origin ? path : req.url(), body]);
    return url.origin === origin && handlers[path] ? handlers[path](route) : route.abort();
  });
  await page.clock.install({ time: new Date('2026-12-12T18:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-12T18:01:00Z'));
  await page.goto(origin + '/' + hash);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ type: 'module', content: script });
  return calls;
}

async function checkPanel(page) {
  const panel = page.getByRole('region', { name: 'Works with Home Assistant' });
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS('display', 'grid');
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth &&
    el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
}

for (const width of [375, 390]) {
  test.describe(`HA lookup at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test('existing device keeps assisted discovery usable when the catalog fails', async ({ page }) => {
      const receipt = { deviceId: 'existing', runId: 'run-1' };
      const match = { summary: 'Separate assisted result', suggestedName: 'Suggested', confidence: 'medium',
        installGuide: { mode: 'linkonly', content: 'Synthetic guide' }, sources: [] };
      const discovery = cabin + '/existing/discovery';
      const calls = await mount(page, {
        [discovery + '/run']: r => r.fulfill({ json: receipt }),
        [discovery + '/latest']: r => r.fulfill({ json: { ...receipt, matches: [match] } }),
        ['/cabin' + lookup]: r => r.fulfill({ status: 503, json: {} }),
      }, '#edit');
      await page.getByRole('button', { name: 'Re-check device info' }).click();
      await expect(page.getByText(match.summary)).toBeVisible();
      await page.clock.runFor(50);
      await expect(page.getByRole('status')).toContainText('Catalog unavailable');
      await checkPanel(page);
      const replace = page.getByRole('button', { name: /Replace device settings/ });
      await replace.click({ trial: true });
      await expect(replace).toBeInViewport();
      // The assisted run and the independent product lookup may start in either order.
      expect(calls).toHaveLength(3);
      expect(calls).toEqual(expect.arrayContaining([
        ['POST', discovery + '/run', null], ['GET', discovery + '/latest', null],
        ['POST', '/cabin' + lookup, { deviceId: 'existing' }],
      ]));
    });

    test('manual add debounces, discards the previous site and keeps registration independent', async ({ page }) => {
      let pending;
      const calls = await mount(page, {
        ['/cabin' + lookup]: r => { pending = r; },
        ['/home' + lookup]: r => r.fulfill({ json: { status: 'unavailable', revision: '', products: [] } }),
      });
      await page.getByText('Register manually').click();
      await page.getByLabel('Device ID').fill('manual-id');
      await page.getByLabel('Display Name').fill('Private name');
      const brand = page.getByLabel('Brand');
      const model = page.getByLabel('Model');
      await brand.fill(' Example ');
      await page.clock.runFor(500);
      await model.fill('X');
      await page.clock.runFor(250);
      await model.fill('X1');
      await page.clock.runFor(250);
      expect(calls).toEqual([]);
      await page.clock.runFor(250);
      await expect.poll(() => calls.length).toBe(1);
      await page.getByLabel('Location').selectOption('home');
      await expect(brand).toHaveValue('');
      await expect(model).toHaveValue('');
      await pending.fulfill({ json: exact });
      await page.clock.runFor(500);
      await expect(page.getByRole('status')).toBeEmpty();
      await brand.fill('Other');
      await model.fill('Y2');
      await page.getByRole('button', { name: 'Search catalog' }).click();
      await page.clock.runFor(50);
      await expect(page.getByRole('status')).toContainText('Catalog unavailable');
      await checkPanel(page);
      await page.clock.runFor(500);
      await expect(page.getByText('Catalog sensor')).toHaveCount(0);
      await expect(page.getByLabel('Device ID')).toHaveValue('manual-id');
      await expect(page.getByLabel('Display Name')).toHaveValue('Private name');
      await page.getByRole('button', { name: 'Register Device', exact: true }).click({ trial: true });
      expect(calls).toEqual([
        ['POST', '/cabin' + lookup, { vendor: 'Example', model: 'X1' }],
        ['POST', '/home' + lookup, { vendor: 'Other', model: 'Y2' }],
      ]);
    });

    for (const [choice, start, action] of [
      ['Pair a Zigbee device', 'Open pairing window', 'permit-join'],
      ['Scan for devices', 'Start scan', 'network-scan'],
    ]) {
      test(`${choice} checks a new result once across polling and completion`, async ({ page }) => {
        const existing = { deviceId: 'already-known', location: 'cabin' };
        const found = { deviceId: 'found', name: 'Synthetic', location: 'home' };
        const control = cabin + '/' + action;
        const inventories = [[existing], [existing, found], [existing, { ...found, name: 'Updated' }]];
        const calls = await mount(page, {
          [cabin]: r => r.fulfill({ json: inventories.shift() }),
          [control]: r => r.fulfill({ json: {} }),
          ['/home' + lookup]: r => r.fulfill({ json: exact }),
        });
        await page.getByText(choice, { exact: true }).click();
        await page.getByText(start, { exact: true }).click();
        const stop = page.getByText('Stop early');
        await expect(stop).toBeVisible();
        await page.clock.runFor(3000);
        const summary = page.locator('summary');
        await expect(summary).toBeVisible();
        await page.clock.runFor(50);
        await expect(summary).toContainText('Catalog sensor');
        await summary.click();
        await checkPanel(page);
        await page.clock.runFor(3000);
        await expect(page.getByText('Updated (found)')).toBeVisible();
        await stop.click();
        await expect(page.getByText('See all devices')).toBeVisible();
        await page.clock.runFor(50);
        await expect(page.getByRole('link', { name: /Product source/ })).toHaveAttribute('href', sourceUrl);
        await expect(page.getByText('Exact match')).toBeVisible();
        expect(calls).toEqual([
          ['GET', cabin, null], ['POST', control, { enable: true, duration: 254 }],
          ['GET', cabin, null], ['POST', '/home' + lookup, { deviceId: 'found' }],
          ['GET', cabin, null], ['POST', control, { enable: false, duration: 0 }],
        ]);
      });
    }
  });
}
