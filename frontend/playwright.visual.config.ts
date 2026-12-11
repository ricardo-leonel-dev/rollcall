import { defineConfig, devices } from '@playwright/test';

/**
 * Visual regression config — separate from playwright.config.ts on purpose:
 * `pnpm e2e` (the functional gate) must not pick these specs up, and these
 * specs must not slow the functional gate down.
 *
 * The baseline PNGs are not versioned: they live outside the repository, in
 * the folder given by VISUAL_SNAPSHOT_DIR. That variable is required — the
 * suite fails fast when it is unset, so it can never fall back to a default
 * and compare the build against itself.
 *
 *   VISUAL_SNAPSHOT_DIR=/ruta/a/capturas \
 *     pnpm e2e:visual -- --update-snapshots     # write the baseline
 *   VISUAL_SNAPSHOT_DIR=/ruta/a/capturas \
 *     pnpm e2e:visual                            # compare (0 px allowed)
 */
const PORT = Number(process.env.E2E_VISUAL_PORT || 4401);
const SNAPSHOT_DIR = process.env.VISUAL_SNAPSHOT_DIR;
if (!SNAPSHOT_DIR) {
  throw new Error('VISUAL_SNAPSHOT_DIR es obligatorio: carpeta de capturas base, fuera de git');
}

export default defineConfig({
  testDir: './e2e/visual',
  outputDir: './test-results/visual',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  snapshotPathTemplate: `${SNAPSHOT_DIR}/{projectName}/{arg}{ext}`,
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'es-EC',
    timezoneId: 'America/Guayaquil',
    screenshot: 'off',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'visual-desktop',
      testDir: './e2e/visual',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'visual-mobile',
      testDir: './e2e/visual',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        isMobile: false,
        hasTouch: false,
      },
    },
  ],
  webServer: {
    command: 'node e2e/serve.mjs',
    url: `http://localhost:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 20_000,
    env: { E2E_PORT: String(PORT) },
  },
});
