import type { Page } from '@playwright/test';
import { test, expect, type MockApi } from '../support/fixtures';
import {
  ABSENCES,
  CITATION_REASONS,
  DASHBOARD_SUMMARY,
  EFFECTIVE_PERMISSIONS,
  ENROLLMENTS,
  JUSTIFICATIONS,
  NOTIFICATION_TEMPLATES,
  ROLE_MATRIX,
  ROLES,
  USERS,
  WITHDRAWAL_REASONS,
} from './data';

/**
 * Visual baseline of the main screens.
 *
 * Purpose: prove that a tooling change (e.g. the Tailwind v4 migration) does
 * not move a single pixel of the product. The baseline PNGs live outside the
 * repository, in the folder given by VISUAL_SNAPSHOT_DIR (required), and are
 * compared with Playwright's native comparator:
 *
 *   VISUAL_SNAPSHOT_DIR=/ruta/a/capturas \
 *     pnpm e2e:visual -- --update-snapshots   # writes the baseline
 *   VISUAL_SNAPSHOT_DIR=/ruta/a/capturas \
 *     pnpm e2e:visual                          # compares against it (0 px allowed)
 *
 * Every screen is rendered against the production build with the API mocked,
 * so the comparison is about CSS only — no backend, no real data.
 *
 * The spec has its own testDir (e2e/visual) and its own config
 * (playwright.visual.config.ts) so it never mixes with `pnpm e2e`.
 */

function mockEverything(api: MockApi): void {
  api
    .on('GET', /^\/api\/dashboard\/summary/, DASHBOARD_SUMMARY)
    .on('GET', /^\/api\/non-school-days/, [])
    .on('GET', /^\/api\/enrollments/, ENROLLMENTS)
    .on('GET', /^\/api\/absences/, ABSENCES)
    .on('GET', /^\/api\/justifications/, JUSTIFICATIONS)
    .on('GET', /^\/api\/users/, USERS)
    .on('GET', /^\/api\/roles$/, ROLES)
    .on('GET', /^\/api\/roles\/permissions\//, ROLE_MATRIX)
    .on('GET', /^\/api\/permissions\/me/, EFFECTIVE_PERMISSIONS)
    .on('GET', /^\/api\/citation-reasons/, CITATION_REASONS)
    .on('GET', /^\/api\/withdrawal-reasons/, WITHDRAWAL_REASONS)
    .on('GET', /^\/api\/notification-templates/, NOTIFICATION_TEMPLATES);
}

interface Screen {
  id: string;
  path: string;
  auth: boolean;
  ready: (page: Page) => Promise<unknown>;
}

const SCREENS: Screen[] = [
  {
    id: 'login',
    path: '/login',
    auth: false,
    ready: async (page) =>
      expect(page.getByRole('button', { name: /ingresar|iniciar/i })).toBeVisible(),
  },
  {
    id: 'dashboard',
    path: '/inspectors/dashboard',
    auth: true,
    ready: async (page) => expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible(),
  },
  {
    id: 'absences',
    path: '/inspectors/absences',
    auth: true,
    ready: async (page) =>
      expect(page.getByRole('heading', { name: 'Inasistencias' })).toBeVisible(),
  },
  {
    id: 'justifications',
    path: '/inspectors/justifications',
    auth: true,
    ready: async (page) =>
      expect(page.getByRole('heading', { name: 'Justificaciones' })).toBeVisible(),
  },
  {
    id: 'students-manage',
    path: '/students/manage',
    auth: true,
    ready: async (page) =>
      expect(page.getByRole('heading', { name: 'Administración de estudiantes' })).toBeVisible(),
  },
  {
    id: 'admin',
    path: '/admin',
    auth: true,
    ready: async (page) => expect(page.locator('app-chapter-header')).toBeVisible(),
  },
];

/** Waits until the screen is stable enough to be photographed. */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  // Chart.js animates its canvas for ~1s; the frame has to be the final one.
  await page.waitForTimeout(1500);
}

for (const screen of SCREENS) {
  test(`screen ${screen.id}`, async ({ page, api, loginAs, consoleErrors }) => {
    if (screen.auth) await loginAs();
    mockEverything(api);
    // Pre-existing app error: the Material autocomplete of the absences screen
    // writes a null value into the student filter and displayEnrollment() does
    // not guard it. It happens the same way with and without the Tailwind
    // migration and it does not alter the rendering, so the baseline stays
    // comparable.
    consoleErrors.allow(/Cannot read properties of null \(reading 'fullName'\)/);
    await page.goto(screen.path);
    await screen.ready(page);
    await settle(page);
    await expect(page).toHaveScreenshot(`${screen.id}.png`, {
      animations: 'disabled',
      maxDiffPixels: 0,
    });
  });
}
