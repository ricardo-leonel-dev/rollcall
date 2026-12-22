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
    .on('GET', '/api/auth/me/preferences', {
      absenceRegisterMode: 'roster',
      absenceRegisterCourseId: null,
    })
    .on('GET', /^\/api\/absences/, [])
    .on('GET', /^\/api\/enrollments/, []);
};

const voiceLogCalls = (api: MockApi): number =>
  api.calls.filter((call) => call.path.startsWith('/api/jobs/voice-logs')).length;

const selectedTab = (page: Page) => page.getByRole('tab', { selected: true });

test('quien no es superadmin ve solo Registrar y Listado y entra en Registrar @responsive', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await loginAs({ roleName: 'admin' });
  await page.goto('/inspectors/absences');

  await expect(page.getByRole('tab')).toHaveText([/Registrar\s*$/, /Listado\s*$/]);
  await expect(selectedTab(page)).toHaveText(/Registrar\s*$/);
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
    /Registrar\s*$/,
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
  test(`?tab=${raw} cae en Registrar para quien no es superadmin, sin pedir el historial de voz`, async ({
    page,
    api,
    loginAs,
  }) => {
    mockScreen(api);
    await loginAs({ roleName: 'admin' });
    await page.goto(`/inspectors/absences?tab=${raw}`);

    await expect(selectedTab(page)).toHaveText(/Registrar\s*$/);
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
  await page.getByRole('tab', { name: 'Registrar' }).click();
  await expect(selectedTab(page)).toHaveText(/Registrar\s*$/);

  expect(voiceLogCalls(api)).toBe(0);
});

test('?tab=manual&course= abre Registrar con ese curso en Lista del curso y en el Curso de Listado', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  api.on('GET', /^\/api\/enrollments/, [
    {
      enrollmentId: 1,
      academicYearId: 1,
      academicYear: 'Año Lectivo 2026',
      courseId: 1,
      course: '5° A',
      teacher: null,
      studentId: 1,
      rosterNumber: 1,
      idNumber: null,
      fullName: 'Morocho Tacuri Jhon',
      gender: null,
      birthDate: null,
      age: null,
      studentPhone: null,
      studentEmail: null,
      guardianId: null,
      guardianName: null,
      guardianPhone: null,
      whatsappLink: null,
      guardianEmail: null,
    },
  ]);
  await loginAs({ roleName: 'admin' });
  await page.goto('/inspectors/absences?tab=manual&course=1');

  await expect(selectedTab(page)).toHaveText(/Registrar\s*$/);
  await expect(page.getByRole('combobox', { name: 'Curso' })).toHaveText(/5° A/);
  await expect(page.getByText('Morocho Tacuri Jhon')).toBeVisible();

  await page.getByRole('tab', { name: 'Listado' }).click();
  await expect(page.getByRole('combobox', { name: 'Curso' })).toHaveText(/5° A/);
});

test('Listado conserva el selector de período, el Curso y su lista', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  api.on('GET', /^\/api\/absences/, [
    {
      id: 7,
      enrollmentId: 1,
      date: '2026-12-08',
      type: 'F',
      notes: null,
      photoSource: null,
      isJustified: false,
      isActive: true,
      studentName: 'Morocho Tacuri Jhon',
      rosterNumber: 1,
      course: '5° A',
      academicYear: 'Año Lectivo 2026',
      guardianPhone: null,
      whatsappLink: null,
    },
  ]);
  await loginAs({ roleName: 'admin' });
  await page.goto('/inspectors/absences?tab=listado&course=1');

  await expect(selectedTab(page)).toHaveText(/Listado\s*$/);
  await expect(page.getByRole('combobox', { name: 'Período' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Curso' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Morocho Tacuri Jhon' })).toBeVisible();
});
