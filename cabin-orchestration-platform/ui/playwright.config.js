import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e', timeout: 30000, workers: 1,
  use: { baseURL: 'http://127.0.0.1:5189', browserName: 'chromium', trace: 'retain-on-failure' },
  webServer: [
    { command: 'npm run preview -- --host 127.0.0.1 --port 5189', url: 'http://127.0.0.1:5189', reuseExistingServer: false },
    // The same app built with shared Monitoring preferences on, so a failed preferences read can be reproduced in a real browser.
    { command: 'vite build --mode prefs --outDir dist-prefs && vite preview --outDir dist-prefs --host 127.0.0.1 --port 5190',
      url: 'http://127.0.0.1:5190', reuseExistingServer: false, timeout: 240000 },
  ],
});
