import { test, expect } from '../support/fixtures';
import type { MockApi } from '../support/fixtures';
import { INSTITUTION } from '../support/data';

// Perfil → Mensajes: the preview of a template replaces every placeholder with
// its sample, and the chips of the placeholders keep the catalog order.

test.use({ serviceWorkers: 'block' });

const mockCatalog = (api: MockApi): void => {
  api
    .on('GET', '/api/notification-templates', [
      {
        actionKey: 'absences',
        label: 'Faltas',
        description: null,
        placeholders: [
          { key: 'nombre', label: 'Nombre' },
          { key: 'fecha', label: 'Fecha' },
          { key: 'tipo', label: 'Tipo' },
          { key: 'curso', label: 'Curso' },
          { key: 'motivo', label: 'Motivo' },
        ],
        defaultTemplate: 'Motivo: {{motivo}}',
        template: 'Motivo: {{motivo}}',
        isCustom: true,
      },
      {
        actionKey: 'citations',
        label: 'Citaciones',
        description: null,
        placeholders: [
          { key: 'nombre', label: 'Nombre' },
          { key: 'otro', label: 'Otro' },
        ],
        defaultTemplate: '{{nombre}} {{otro}}',
        template: '{{nombre}} {{otro}}',
        isCustom: true,
      },
    ])
    .on('GET', '/api/institutions', [{ ...INSTITUTION, logoUrl: null, isActive: true }])
    .on('GET', '/api/jobs/voice-logs', { data: [] });
};

test('la vista previa de un mensaje de faltas reemplaza {{motivo}} por su muestra', async ({
  page,
  api,
  loginAs,
}) => {
  mockCatalog(api);
  await loginAs({ roleName: 'admin' });
  await page.goto('/profile?tab=mensajes');

  const card = page.getByRole('region', { name: 'Faltas' });
  await expect(card).toBeVisible();
  await expect(card.getByText('Motivo: Cita médica')).toBeVisible();
});

test('los marcadores de un mensaje de faltas se listan en el orden del catálogo', async ({
  page,
  api,
  loginAs,
}) => {
  mockCatalog(api);
  await loginAs({ roleName: 'admin' });
  await page.goto('/profile?tab=mensajes');

  const card = page.getByRole('region', { name: 'Faltas' });
  await expect(card).toBeVisible();
  const chips = card.locator('.ph-chip');
  await expect(chips).toHaveText([
    '{{nombre}}',
    '{{fecha}}',
    '{{tipo}}',
    '{{curso}}',
    '{{motivo}}',
  ]);
});

test('un marcador sin muestra se muestra como [Etiqueta]', async ({ page, api, loginAs }) => {
  mockCatalog(api);
  await loginAs({ roleName: 'admin' });
  await page.goto('/profile?tab=mensajes');

  const card = page.getByRole('region', { name: 'Citaciones' });
  await expect(card).toBeVisible();
  await expect(card.getByText('JUAN PÉREZ [Otro]')).toBeVisible();
});
