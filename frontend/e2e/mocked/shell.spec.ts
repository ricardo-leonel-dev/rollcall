import { test, expect } from '../support/fixtures';

// Reference spec: copy its shape for a feature's own spec in e2e/mocked/<feature>.spec.ts.

test('login muestra el formulario @responsive', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('button', { name: /ingresar|iniciar/i })).toBeVisible();
});

test('admin ve el resumen del dashboard @responsive', async ({ page, api, loginAs }) => {
  // Feature data goes in the spec; shared defaults live in e2e/support/data.ts.
  api
    .on('GET', '/api/permissions/me', [])
    .on('GET', /^\/api\/non-school-days/, [])
    .on('GET', /^\/api\/dashboard\/summary/, {
      totalAbsences: 12,
      totalTardies: 5,
      justifiedCount: 4,
      unjustifiedCount: 8,
      justifiedPercent: 33,
      topStudents: [],
      byCourse: [{ course: '5° A', totalAbsences: 12, totalTardies: 5 }],
      absencesByDay: [
        { date: '2026-09-01', count: 3 },
        { date: '2026-09-02', count: 9 },
      ],
    });
  await loginAs();
  await page.goto('/inspectors/dashboard');
  await expect(page.getByText('12', { exact: true }).first()).toBeVisible();
  // Assert behavior the user sees, not DOM structure. The screenshot (screenshot: 'on')
  // lands in test-results/<test>/ — open it with Read before declaring the feature done.
});

test('moduleGuard redirige a /home sin el módulo admin', async ({ page, loginAs }) => {
  await loginAs({ roleName: 'teacher', moduleKeys: ['dashboard'] });
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/home$/);
});
