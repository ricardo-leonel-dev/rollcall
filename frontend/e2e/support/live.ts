import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';

/**
 * Helpers for the live project (real backend through e2e/serve.mjs's /api proxy).
 * Rules: never mutate pre-existing data — create disposable records (suffix them
 * with Date.now()) and delete them in afterAll/afterEach.
 */

const BACKEND = process.env.E2E_BACKEND || 'http://localhost:3000';

// Read from the backend seed so no credential is written in the repo.
// E2E_SUPERADMIN_PASSWORD wins when set.
export function superadminPassword(): string {
  if (process.env.E2E_SUPERADMIN_PASSWORD) return process.env.E2E_SUPERADMIN_PASSWORD;
  const seedPath = resolve(__dirname, '..', '..', '..', 'backend', 'src', 'seed.ts');
  if (!existsSync(seedPath))
    throw new Error(`No existe ${seedPath} — define E2E_SUPERADMIN_PASSWORD.`);
  const seed = readFileSync(seedPath, 'utf8');
  const usernameAt = seed.indexOf("username: 'superadmin'");
  const hashes = [...seed.matchAll(/bcrypt\.hash\(\s*['"]([^'"]+)['"]/g)];
  const own = hashes.filter((m) => usernameAt === -1 || (m.index ?? 0) < usernameAt).pop();
  if (!own)
    throw new Error(
      'No se encontró la contraseña del superadmin en el seed — define E2E_SUPERADMIN_PASSWORD.',
    );
  return own[1];
}

export async function backendIsUp(): Promise<boolean> {
  try {
    const res = await fetch(`${BACKEND}/api/health`);
    return res.ok;
  } catch {
    return false;
  }
}

/** Logs in through the real form. */
export async function loginThroughForm(
  page: Page,
  username: string,
  password: string,
): Promise<void> {
  await page.goto('/login');
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/login/);
}

export const test = base.extend({});
test.beforeAll(async () => {
  test.skip(!(await backendIsUp()), `backend no responde en ${BACKEND} (docker compose up -d)`);
});

export { expect };
