// Real-browser keyboard and focus check for the Remote Access card, written before RemoteAccessCard moves out of App.jsx
// (W-245, Codex 7747230248). Enter and Space toggle the summary; focus stays on it; nothing reflows into the tab order.
import { expect, test } from '@playwright/test';

async function openConfig(page) {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' && !url.pathname.startsWith('/api/')) return route.continue();
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/actuator/')) return route.abort();
    const list = ['/api/devices', '/api/events', '/api/workflows', '/api/locations'].some(p => url.pathname.startsWith(p));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(list ? [] : {}) });
  });
  await page.goto('/?panel=FAMILY_CONFIG');
}

for (const width of [390, 1280]) {
  test(`Remote Access card ${width}: Enter and Space open and close it and focus stays on the summary`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await openConfig(page);
    const summary = page.getByText('Connect a new clone', { exact: true });
    await summary.scrollIntoViewIfNeeded();
    await expect(page.locator('.meta-chips .meta-chip').first()).toBeVisible();
    const details = page.locator('details.remote-access-clone');
    await expect(details).not.toHaveAttribute('open', '');
    await summary.focus();
    for (const key of ['Enter', 'Space', 'Enter', 'Space']) {
      const wasOpen = await details.evaluate(el => el.open);
      await page.keyboard.press(key);
      expect(await details.evaluate(el => el.open)).toBe(!wasOpen);
      expect(await summary.evaluate(el => el === document.activeElement)).toBe(true);
    }
    await page.keyboard.press('Enter');
    await expect(details.getByText('Before you start')).toBeVisible();
    expect(await details.locator('h4').allTextContents()).toEqual(['Before you start', "Run on the clone's host", 'Change before running', 'Then']);
  });
}
