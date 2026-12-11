import { test, expect, loginThroughForm, superadminPassword } from '../support/live';

// Reference live spec: real backend, no mocks. Read-only, so it needs no teardown.
test('superadmin inicia sesión con el formulario real', async ({ page }) => {
  await loginThroughForm(page, 'superadmin', superadminPassword());
  await expect(page).toHaveURL(/\/home/);
});
