import { test, expect, type Page } from '../support/fixtures';
import type { MockApi } from '../support/fixtures';
import { INSTITUTION } from '../support/data';

// The tabs of the administration of absences, by role. The label of a tab
// carries the ligature of its icon, so its text is matched from the end.
// Every test opens the screen once: the service worker of the production
// build answers the requests of a second navigation outside the page routes.

const mockScreen = (api: MockApi): void => {
  api
    .on('GET', '/api/notification-templates', [])
    .on('GET', '/api/institutions', [{ ...INSTITUTION, logoUrl: null, isActive: true }])
    .on('GET', '/api/jobs/voice-logs', { data: [] })
    .on('GET', /^\/api\/absences/, [])
    .on('GET', /^\/api\/enrollments/, []);
};

const voiceLogCalls = (api: MockApi): number =>
  api.calls.filter((call) => call.path.startsWith('/api/jobs/voice-logs')).length;

const selectedTab = (page: Page) => page.getByRole('tab', { selected: true });

test('quien no es superadmin ve solo Manual y Listado y entra en Manual @responsive', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await loginAs({ roleName: 'admin' });
  await page.goto('/inspectors/absences');

  await expect(page.getByRole('tab')).toHaveText([/Manual\s*$/, /Listado\s*$/]);
  await expect(selectedTab(page)).toHaveText(/Manual\s*$/);
  await expect(page.getByText('En desarrollo')).toHaveCount(0);
});

test('el superadmin ve las cinco pestañas y las tres en desarrollo llevan su marca @responsive', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await loginAs({ roleName: 'superadmin' });
  await page.goto('/inspectors/absences');

  await expect(page.getByRole('tab')).toHaveText([
    /Desde foto\s*En desarrollo/,
    /Manual\s*$/,
    /Voz\s*En desarrollo/,
    /Listado\s*$/,
    /Historial\s*En desarrollo/,
  ]);
  await expect(page.getByText('En desarrollo')).toHaveCount(3);
});

const linkCases = [
  { name: 'la posición antigua de Listado', raw: '3', role: 'superadmin', tab: /Listado\s*$/ },
  { name: 'el nombre de Listado', raw: 'listado', role: 'superadmin', tab: /Listado\s*$/ },
  { name: 'la posición antigua de Historial', raw: '4', role: 'superadmin', tab: /Historial/ },
  { name: 'el nombre de Historial', raw: 'historial', role: 'superadmin', tab: /Historial/ },
  { name: 'la posición antigua de Listado', raw: '3', role: 'admin', tab: /Listado\s*$/ },
  { name: 'el nombre de Listado', raw: 'listado', role: 'admin', tab: /Listado\s*$/ },
];

for (const { name, raw, role, tab } of linkCases) {
  test(`?tab= con ${name} abre la pestaña para ${role}`, async ({ page, api, loginAs }) => {
    mockScreen(api);
    await loginAs({ roleName: role });
    await page.goto(`/inspectors/absences?tab=${raw}`);

    await expect(selectedTab(page)).toHaveText(tab);
  });
}

test('el superadmin que abre Historial pide el historial de voz', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await loginAs({ roleName: 'superadmin' });
  await page.goto('/inspectors/absences?tab=4');

  await expect(selectedTab(page)).toHaveText(/Historial/);
  await expect.poll(() => voiceLogCalls(api)).toBe(1);
});

for (const raw of ['0', '2', '4', 'foto', 'historial', '9', 'abc']) {
  test(`?tab=${raw} cae en Manual para quien no es superadmin, sin pedir el historial de voz`, async ({
    page,
    api,
    loginAs,
  }) => {
    mockScreen(api);
    await loginAs({ roleName: 'admin' });
    await page.goto(`/inspectors/absences?tab=${raw}`);

    await expect(selectedTab(page)).toHaveText(/Manual\s*$/);
    expect(voiceLogCalls(api)).toBe(0);
  });
}

test('quien no es superadmin no pide el historial de voz ni al recorrer sus pestañas', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await loginAs({ roleName: 'admin' });
  await page.goto('/inspectors/absences?tab=4');

  await page.getByRole('tab', { name: 'Listado' }).click();
  await expect(selectedTab(page)).toHaveText(/Listado\s*$/);
  await page.getByRole('tab', { name: 'Manual' }).click();
  await expect(selectedTab(page)).toHaveText(/Manual\s*$/);

  expect(voiceLogCalls(api)).toBe(0);
});
