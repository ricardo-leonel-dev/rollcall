import { defineConfig, devices } from '@playwright/test';

/**
 * Two projects:
 *  - mocked: every /api/* call is answered by fixtures in e2e/support/ (no backend
 *    needed). Layout, states, guards, console errors. This is the default gate.
 *  - live:   the same build against the real backend (docker compose). Opt-in:
 *    `pnpm e2e:live`. Specs use disposable records and clean up after themselves.
 *
 * Both run against the production build served by e2e/serve.mjs, so `pnpm build`
 * must have run after the last change (pnpm e2e:build does both).
 */
const PORT = Number(process.env.E2E_PORT || 4400);

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'es-EC',
    timezoneId: 'America/Guayaquil',
    // Evidence an agent can open with Read: a PNG per test and a trace when it fails.
    screenshot: 'on',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'mocked',
      testDir: './e2e/mocked',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mocked-tablet',
      testDir: './e2e/mocked',
      grep: /@responsive/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1024, height: 768 } },
    },
    {
      name: 'live',
      testDir: './e2e/live',
      fullyParallel: false,
      workers: 1,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: 'node e2e/serve.mjs',
    url: `http://localhost:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 20_000,
  },
});
