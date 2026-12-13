import { test, expect } from '@playwright/test';
import { build } from 'vite';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import profiles from '../src/attentionProfiles.json' with { type: 'json' };

// W-235 rank 5. Applied styles only. Human comprehension NOT_RUN.
// Independent inputs and expectations. An old report alone tests stale presentation,
// not whether a later metadata update republishes cached humidity as fresh.
const id = 'z2m-temp_kitchen';
const now = Date.parse('2026-12-12T18:00:00Z');
const cases = [
  ['normal', 45, 5, 'Humidity normal: Preferred moisture range'],
  ['watch', 55, 5, 'Humidity watch, high: Elevated moisture (preferred 30 to 50%)'],
  ['last-known-alert', 65, 120, 'Humidity reading is stale. Last known alert, high: High moisture; investigate'],
  ['unavailable', 45, null, 'Humidity not classified: freshness unknown'],
];

let script, css;
test.beforeAll(async () => {
  expect(profiles.profiles['indoor-rh']).toMatchObject({ bindings: [id], unit: '%' });
  expect(profiles.measurements.humidity_percent.semanticField).toBe('humidity');
  // Use the real Vite configuration without adding a route or writing to dist.
  const input = fileURLToPath(new URL('./humidity-view.jsx', import.meta.url));
  const { output } = await build({ logLevel: 'error', build: { write: false, rollupOptions: { input } } });
  script = output.find(file => file.isEntry).code;
  css = output.filter(file => file.fileName.endsWith('.css')).map(file => file.source).join('\n');
});

async function mount(page, theme, humidity, minutes) {
  await page.clock.setFixedTime(new Date(now));
  await page.route('**/*', route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (route.request().isNavigationRequest()) {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main id="fixture"></main>' });
    }
    if (pathname === '/api/devices/checkin-details') {
      return route.fulfill({ json: { [id]: { source: 'declared', freshnessMinutes: 60 } } });
    }
    if (pathname === '/api/events' && searchParams.get('camera') === id &&
        searchParams.get('reportedField') === 'humidity') {
      return route.fulfill({ json: minutes === null ? [] : [{
        sourceDeviceId: id, eventType: 'TELEMETRY',
        provenance: { version: 1, receivedKeys: ['humidity'], retained: false },
        timestamp: new Date(now - minutes * 60000).toISOString(), payload: { humidity },
      }] });
    }
    return pathname.startsWith('/api/') ? route.fulfill({ json: {} }) : route.abort();
  });
  await page.goto('/');
  await page.evaluate(({ theme, humidity }) => {
    localStorage.setItem('cabin-theme', theme);
    window.fixtureHumidity = humidity;
  }, { theme, humidity });
  await page.addStyleTag({ content: css });
  const events = page.waitForResponse(r => {
    const url = new URL(r.url());
    return url.pathname === '/api/events' && url.searchParams.get('camera') === id &&
      url.searchParams.get('reportedField') === 'humidity';
  });
  await page.addScriptTag({ type: 'module', content: script });
  const response = await events;
  expect(response.ok()).toBe(true);
  await response.finished();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

for (const theme of ['modern', 'signal']) {
  for (const width of [375, 390]) {
    for (const [state, humidity, minutes, text] of cases) {
      test(`W-235 humidity ${theme} ${width} ${state}`, async ({ page }, info) => {
        await page.setViewportSize({ width, height: 850 });
        await mount(page, theme, humidity, minutes);
        const grid = page.locator('.kpi-grid');
        const tile = grid.locator(`[data-tile-id="${id}"]`);
        const note = tile.locator('.kpi-footnote');
        const chip = note.locator('span');
        await expect(chip).toBeVisible();
        await expect(chip).toHaveText(text);
        await expect(tile.locator('.kpi-value')).toContainText(humidity + '%');
        const metrics = await chip.evaluate(el => {
          const card = el.closest('.kpi-tile');
          const grid = card.closest('.kpi-grid');
          const style = getComputedStyle(el);
          const icon = getComputedStyle(el, '::before');
          const rect = selector => card.querySelector(selector).getBoundingClientRect();
          const note = rect('.kpi-footnote');
          const box = card.getBoundingClientRect();
          return {
            text: el.parentElement.innerText, chip: el.getAttribute('data-attn-chip'),
            color: style.color, background: style.backgroundColor, outline: style.outlineStyle,
            outlineWidth: style.outlineWidth, outlineColor: style.outlineColor,
            mask: icon.maskImage, iconWidth: icon.width, font: style.fontSize,
            columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
            bodyOverflow: document.documentElement.scrollWidth - innerWidth,
            tileOverflow: Math.max(card.scrollWidth - card.clientWidth, card.scrollHeight - card.clientHeight),
            cueOverflow: Math.max(el.parentElement.scrollWidth - el.parentElement.clientWidth,
              el.parentElement.scrollHeight - el.parentElement.clientHeight),
            box, note, valueBottom: rect('.kpi-value').bottom, badgeTop: rect('.state-badge').top,
          };
        });
        await writeFile(info.outputPath('applied.json'), JSON.stringify({
          theme, width, state, humidity, minutes, humanComprehension: 'NOT_RUN', ...metrics,
        }, null, 2));
        await grid.screenshot({ path: info.outputPath('grid.png') });
        await expect(grid.locator('.kpi-footnote')).toHaveCount(1);
        await expect(tile.locator('.state-badge')).toHaveText('ONLINE');
        if (minutes === null) await expect(note.locator('div')).toHaveCount(0);
        else await expect(note.locator('div')).toHaveText(minutes === 120 ? 'reported 2 h ago' : 'reported 5 min ago');
        expect(metrics.columns).toBeGreaterThanOrEqual(3);
        expect(metrics.bodyOverflow).toBe(0);
        expect(Math.max(metrics.tileOverflow, metrics.cueOverflow)).toBeLessThanOrEqual(1);
        expect(metrics.note.top).toBeGreaterThanOrEqual(metrics.valueBottom);
        expect(metrics.note.bottom).toBeLessThanOrEqual(metrics.badgeTop);
        expect(metrics.note.left).toBeGreaterThanOrEqual(metrics.box.left);
        expect(metrics.note.right).toBeLessThanOrEqual(metrics.box.right);
        expect(metrics.font).toBe('12px');
        if (theme === 'modern') {
          expect(metrics.chip).toBeNull();
          expect(metrics.mask).toBe('none');
          return;
        }
        expect(metrics.chip).toBe(state);
        expect(metrics.mask).toContain('data:image/svg+xml');
        expect(parseFloat(metrics.iconWidth)).toBeGreaterThan(0);
        const icon = decodeURIComponent(metrics.mask);
        expect(icon.includes('stroke-dasharray')).toBe(state === 'last-known-alert' || state === 'unavailable');
        expect(icon.includes('<circle')).toBe(state === 'normal' || state === 'unavailable');
        if (state === 'normal' || state === 'watch') {
          expect(metrics.background).toBe(state === 'normal' ? 'rgb(132, 162, 27)' : 'rgb(254, 213, 27)');
          expect(metrics.color).toBe('rgb(4, 7, 15)');
        } else {
          expect(metrics.background).toBe('rgba(0, 0, 0, 0)');
          expect(metrics.outline).toBe('dashed');
          expect(metrics.outlineWidth).toBe(state === 'last-known-alert' ? '2px' : '1px');
          expect(metrics.outlineColor).toBe(state === 'last-known-alert' ? 'rgb(207, 26, 5)' : metrics.color);
        }
      });
    }
  }
}
