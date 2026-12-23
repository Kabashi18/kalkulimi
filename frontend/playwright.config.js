import { defineConfig, devices } from '@playwright/test';

// npm run test:browser      -> Chrome i instaluar
// npm run test:browser:all  -> + Edge, Firefox dhe Safari (WebKit); kërkon `npx playwright install firefox webkit`
const all = process.env.ALL_BROWSERS === '1';
const phone = { ...devices['Pixel 7'], channel: 'chrome' };
export default defineConfig({
  testDir: 'tests/browser',
  testMatch: '*.spec.js',
  globalSetup: './tests/browser/global-setup.mjs',
  fullyParallel: true,
  workers: 4,
  timeout: 45000,
  expect: { timeout: 10000 },
  reporter: [['list']],
  outputDir: 'node_modules/.kalkulimi-tests/results',
  use: { trace: process.env.CI ? 'retain-on-failure' : 'off', screenshot: 'only-on-failure', locale: 'sq-AL', timezoneId: 'Europe/Belgrade' },
  projects: [
    { name: 'chrome-android', use: phone },
    ...(all
      ? [
          { name: 'edge-desktop', use: { ...devices['Desktop Edge'], channel: 'msedge' }, testMatch: 'screens.spec.js' },
          { name: 'firefox', use: devices['Desktop Firefox'], testMatch: 'screens.spec.js' },
          { name: 'safari-iphone', use: devices['iPhone 14'], testMatch: 'screens.spec.js' }
        ]
      : [])
  ]
});
