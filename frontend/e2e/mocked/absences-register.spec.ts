import { test, expect, type Page } from '../support/fixtures';
import type { MockApi } from '../support/fixtures';
import { stubWindowOpen } from '../support/fixtures';
import type { Locator } from '@playwright/test';
import { INSTITUTION } from '../support/data';

// The "Registrar" tab of the absences screen: the mode selector remembered per
// user, Buscar over the whole institution with an instant save and Deshacer, and
// Lista del curso restyled. Every /api call is mocked and the clock is pinned to
// Tuesday 2026-12-08.

test.use({ serviceWorkers: 'block' });

const NOW = '2026-12-08T10:00:00';
const TODAY = '2026-12-08';
const YESTERDAY = '2026-12-07';

const student = (id: number, fullName: string, course = '10mo B', courseId = 7) => ({
  enrollmentId: id,
  academicYearId: 1,
  academicYear: 'Año Lectivo 2026',
  courseId,
  course,
  teacher: null,
  studentId: id,
  rosterNumber: id,
  idNumber: null,
  fullName,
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
});

const absenceRow = (
  id: number,
  enrollmentId: number,
  type: 'F' | 'AT',
  date: string,
  studentName: string,
  course = '10mo B',
) => ({
  id,
  enrollmentId,
  date,
  type,
  notes: null,
  photoSource: null,
  isJustified: false,
  isActive: true,
  studentName,
  rosterNumber: null,
  course,
  academicYear: 'Año Lectivo 2026',
  guardianPhone: null,
  whatsappLink: null,
});

const ANA = student(1, 'Morales Pinos Ana Lucía');
const JHON = student(2, 'Morocho Tacuri Jhon', '8vo A', 8);
const ROSTER = [ANA, JHON];

interface Setup {
  mode?: 'search' | 'roster';
  enrollments?: unknown[];
  dayAbsences?: unknown[];
  post?: unknown;
  postStatus?: number;
  deleteStatus?: number;
  prefsStatus?: number;
  enrollStatus?: number;
  dayStatus?: number;
  courseId?: number | null;
  putStatus?: number;
}

const mockScreen = (api: MockApi, opts: Setup = {}): void => {
  api
    .on('GET', '/api/notification-templates', [])
    .on('GET', '/api/institutions', [{ ...INSTITUTION, logoUrl: null, isActive: true }])
    .on('GET', '/api/jobs/voice-logs', { data: [] })
    .on(
      'GET',
      '/api/auth/me/preferences',
      {
        absenceRegisterMode: opts.mode ?? 'search',
        absenceRegisterCourseId: opts.courseId ?? null,
      },
      opts.prefsStatus ?? 200,
    )
    .on('GET', /^\/api\/absences/, opts.dayAbsences ?? [], opts.dayStatus ?? 200)
    .on(
      'GET',
      /^\/api\/absences\?academic_year_id=/,
      (_route, url) =>
        (opts.dayAbsences ?? []).filter(
          (row: { date: string }) => row.date === url.searchParams.get('date_from'),
        ),
      opts.dayStatus ?? 200,
    )
    .on('GET', /^\/api\/enrollments/, opts.enrollments ?? ROSTER, opts.enrollStatus ?? 200)
    .on(
      'POST',
      '/api/absences',
      opts.post ?? { created: 1, skipped: 0, skippedDetails: [] },
      opts.postStatus ?? 200,
    )
    .on('DELETE', /^\/api\/absences\//, {}, opts.deleteStatus ?? 200)
    .on(
      'PUT',
      '/api/auth/me/preferences',
      {
        absenceRegisterMode: opts.mode ?? 'search',
        absenceRegisterCourseId: opts.courseId ?? null,
      },
      opts.putStatus ?? 200,
    );
};

type LoginAs = (overrides?: Record<string, unknown>) => Promise<void>;

const go = async (
  page: Page,
  loginAs: LoginAs,
  path = '/inspectors/absences',
  role = 'admin',
): Promise<void> => {
  await page.clock.setFixedTime(NOW);
  await loginAs({ roleName: role });
  await page.goto(path);
};

const searchField = (page: Page) => page.getByRole('textbox', { name: 'Nombre del estudiante' });
const datePill = (page: Page) => page.getByRole('button', { name: 'Fecha' });
// Picks a day once the datepicker has finished opening (Material ignores close() while
// the open animation runs, so an early pick leaves it open), then waits for the overlay
// to close so it can't intercept the next click under parallel load.
const pickDay = async (page: Page, day: string) => {
  await expect(page.locator('.mat-calendar')).toBeVisible();
  await page.waitForFunction(() => {
    const content = document.querySelector('.mat-datepicker-content');
    return !!content && content.getAnimations({ subtree: true }).length === 0;
  });
  await page.locator('.mat-calendar').getByText(day, { exact: true }).click();
  await expect(page.locator('.mat-calendar')).toHaveCount(0);
};
const modeOption = (page: Page, name: string) => page.getByRole('radio', { name });
const faltaOf = (page: Page, name: string) =>
  page.getByRole('button', { name: `Anotar falta a ${name}` });
const atrasoOf = (page: Page, name: string) =>
  page.getByRole('button', { name: `Anotar atraso a ${name}` });
const card = (page: Page) => page.locator('app-absence-register-search [role="status"]');

const callsOf = (api: MockApi, method: string, pattern: RegExp) =>
  api.calls.filter((call) => call.method === method && pattern.test(call.path));

const dayCalls = (api: MockApi) => callsOf(api, 'GET', /^\/api\/absences\?academic_year_id=/);

// ---------------------------------------------------------------- R1

test('R1 a/c: quien no es superadmin ve Registrar y Listado, y la barra de filtros se oculta', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await go(page, loginAs);

  await expect(page.getByRole('tab')).toHaveText([/Registrar\s*$/, /Listado\s*$/]);
  await expect(page.getByRole('tab', { selected: true })).toHaveText(/Registrar\s*$/);
  await expect(page.getByRole('combobox', { name: 'Período' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Curso' })).toHaveCount(0);
});

test('R1 b: el superadmin ve las cinco pestañas', async ({ page, api, loginAs }) => {
  mockScreen(api);
  await go(page, loginAs, '/inspectors/absences', 'superadmin');

  await expect(page.getByRole('tab')).toHaveText([
    /Desde foto\s*En desarrollo/,
    /Registrar\s*$/,
    /Voz\s*En desarrollo/,
    /Listado\s*$/,
    /Historial\s*En desarrollo/,
  ]);
});

test('R1 d: la barra de filtros vuelve en Listado', async ({ page, api, loginAs }) => {
  mockScreen(api);
  await go(page, loginAs);

  await page.getByRole('tab', { name: 'Listado' }).click();
  await expect(page.getByRole('combobox', { name: 'Período' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Curso' })).toBeVisible();
});

test('R1 e: el aviso de nombre no encontrado apunta a la pestaña Registrar', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster' });
  api.on('POST', '/api/ai/photo-absence', { jobId: 'j1' }).on('GET', '/api/jobs/j1', {
    status: 'completed',
    result: { date: TODAY, matched: [], notFound: ['Nombre Raro'], total: 1 },
  });
  await go(page, loginAs, '/inspectors/absences?tab=foto&course=1', 'superadmin');

  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from([1, 2, 3]) });
  await page.getByRole('button', { name: 'Buscar manual' }).click();

  await expect(page.getByText('Busca "Nombre Raro" en la pestaña Registrar')).toBeVisible();
});

// ---------------------------------------------------------------- R2

test('R2 a: la preferencia search abre Buscar estudiante', async ({ page, api, loginAs }) => {
  mockScreen(api, { mode: 'search' });
  await go(page, loginAs);

  await expect(modeOption(page, 'Buscar estudiante')).toHaveAttribute('aria-checked', 'true');
  await expect(searchField(page)).toBeVisible();
});

test('R2 b: la preferencia roster abre Lista del curso', async ({ page, api, loginAs }) => {
  mockScreen(api, { mode: 'roster' });
  await go(page, loginAs);

  await expect(modeOption(page, 'Lista del curso')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('combobox', { name: 'Curso' })).toBeVisible();
  await expect(searchField(page)).toHaveCount(0);
});

test('R2 c: si la preferencia falla, se abre Buscar sin aviso', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { prefsStatus: 500 });
  await go(page, loginAs);

  await expect(searchField(page)).toBeVisible();
  await expect(page.getByText('No se pudo recordar tu elección')).toHaveCount(0);
});

test('R2 d: mientras la preferencia no responde, se muestra Cargando…', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  api.on('GET', '/api/auth/me/preferences', () => new Promise(() => undefined));
  await go(page, loginAs);

  await expect(page.getByText('Cargando…')).toBeVisible();
  await expect(searchField(page)).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Curso' })).toHaveCount(0);
});

test('R2 e/f: elegir el otro modo lo guarda con un PUT; elegir el mismo no guarda', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'search' });
  await go(page, loginAs);

  await modeOption(page, 'Lista del curso').click();
  await expect(page.getByRole('combobox', { name: 'Curso' })).toBeVisible();

  const puts = () => callsOf(api, 'PUT', /^\/api\/auth\/me\/preferences/);
  await expect.poll(() => puts().length).toBe(1);
  expect(puts()[0].body).toEqual({ absenceRegisterMode: 'roster' });

  await modeOption(page, 'Lista del curso').click();
  await page.waitForTimeout(300);
  expect(puts().length).toBe(1);
});

test('R2 g: si el PUT falla, el modo se mantiene y se avisa', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { mode: 'search' });
  api.on('PUT', '/api/auth/me/preferences', { error: 'x' }, 500);
  await go(page, loginAs);

  await modeOption(page, 'Lista del curso').click();

  await expect(page.getByRole('combobox', { name: 'Curso' })).toBeVisible();
  await expect(
    page.getByText('No se pudo recordar tu elección. Se usará solo en esta visita.'),
  ).toBeVisible();
});

test('R2 h: volver a Registrar no vuelve a pedir la preferencia', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'search' });
  await go(page, loginAs);

  await modeOption(page, 'Lista del curso').click();
  await expect(page.getByRole('combobox', { name: 'Curso' })).toBeVisible();
  await page.getByRole('tab', { name: 'Listado' }).click();
  await page.getByRole('tab', { name: 'Registrar' }).click();

  await expect(modeOption(page, 'Lista del curso')).toHaveAttribute('aria-checked', 'true');
  expect(callsOf(api, 'GET', /^\/api\/auth\/me\/preferences/).length).toBe(1);
});

test('R2: salir de Faltas y volver vuelve a leer la preferencia, sin mostrar Buscar antes', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'search' });
  const prefGets = () => callsOf(api, 'GET', /^\/api\/auth\/me\/preferences/);
  await go(page, loginAs);

  await modeOption(page, 'Lista del curso').click();
  await expect(page.getByRole('combobox', { name: 'Curso' })).toBeVisible();
  expect(callsOf(api, 'PUT', /^\/api\/auth\/me\/preferences/).length).toBe(1);
  expect(prefGets().length).toBe(1);

  // Another device saved Lista meanwhile; the next visit answers it, but only on demand.
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  api.on('GET', '/api/auth/me/preferences', async () => {
    await answered;
    return { absenceRegisterMode: 'roster', absenceRegisterCourseId: null };
  });

  // Leave the page inside the app (no reload), then come back with the back button.
  await page.evaluate(() => {
    history.pushState({}, '', '/teachers/grades');
    dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  });
  await expect(page).toHaveURL(/\/teachers\/grades$/);
  await expect(searchField(page)).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/inspectors\/absences/);

  await expect.poll(() => prefGets().length).toBe(2);
  await expect(page.getByText('Cargando…')).toBeVisible();
  await expect(searchField(page)).toHaveCount(0);
  answer();
  await expect(modeOption(page, 'Lista del curso')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('combobox', { name: 'Curso' })).toBeVisible();
});

test('R2 i: el selector es un radiogroup con las dos opciones y las flechas lo mueven', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'search' });
  await go(page, loginAs);

  const group = page.getByRole('radiogroup', { name: 'Forma de registrar' });
  await expect(group).toBeVisible();
  await expect(modeOption(page, 'Buscar estudiante')).toBeVisible();
  await expect(modeOption(page, 'Lista del curso')).toBeVisible();

  await modeOption(page, 'Buscar estudiante').focus();
  await page.keyboard.press('ArrowRight');
  await expect(modeOption(page, 'Lista del curso')).toHaveAttribute('aria-checked', 'true');
});

// ---------------------------------------------------------------- R3

test('R3 a/e: una sola carga de estudiantes del año, sin curso, y cada resultado trae nombre y curso', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await expect(page.getByText('Morales Pinos Ana Lucía')).toBeVisible();
  await expect(page.getByText('10mo B')).toBeVisible();

  const enrolls = callsOf(api, 'GET', /^\/api\/enrollments/);
  expect(enrolls.length).toBe(1);
  expect(enrolls[0].path).toBe('/api/enrollments?academic_year_id=1');
});

test('R3 b/f/g/h: menos de dos letras, tope de 8, conteo y sin coincidencias', async ({
  page,
  api,
  loginAs,
}) => {
  const many = Array.from({ length: 11 }, (_, i) =>
    student(i + 1, `Pérez Estudiante ${String(i + 1).padStart(2, '0')}`),
  );
  mockScreen(api, { enrollments: [...many, ANA, JHON] });
  await go(page, loginAs);

  await searchField(page).fill('m');
  await expect(page.getByText(/coincidencias?/)).toHaveCount(0);

  await searchField(page).fill('perez');
  await expect(page.getByText('11 coincidencias')).toBeVisible();
  await expect(page.getByText('Mostrando 8 de 11. Escribe más para afinar.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Anotar falta a / })).toHaveCount(8);

  await searchField(page).fill('morales pinos');
  await expect(page.getByText('1 coincidencia')).toBeVisible();

  await searchField(page).fill('xyz');
  await expect(
    page.getByText(
      'Ningún estudiante coincide con "xyz". Revisa la escritura o prueba con el apellido.',
    ),
  ).toBeVisible();
});

test('R3 i: si falla la carga de estudiantes, se puede reintentar', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api);
  let firstTry = true;
  api.on('GET', /^\/api\/enrollments/, (route) => {
    if (!firstTry) return ROSTER;
    firstTry = false;
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'x' }),
    });
  });
  await go(page, loginAs);

  await expect(page.getByText('No se pudo cargar la lista de estudiantes.')).toBeVisible();
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(searchField(page)).toBeVisible();
  expect(callsOf(api, 'GET', /^\/api\/enrollments/).length).toBe(2);
});

test('R3 j: al cambiar el año lectivo se piden los estudiantes de ese año y la búsqueda se rehace', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  api.on('GET', /^\/api\/enrollments/, (_route, url) =>
    url.searchParams.get('academic_year_id') === '2'
      ? [student(5, 'Morán Vera Pedro', '9no C', 9)]
      : ROSTER,
  );
  await go(page, loginAs);

  await searchField(page).fill('mor');
  await expect(page.getByText('Morales Pinos Ana Lucía')).toBeVisible();

  // The year switcher reloads the page; answer that reload with 204 so the
  // browser keeps the current document and the year change is seen in place.
  await page.route(
    (url) => url.pathname === '/inspectors/absences',
    (route) =>
      route.request().isNavigationRequest() ? route.fulfill({ status: 204 }) : route.continue(),
  );
  await page.getByRole('button', { name: 'Cambiar año lectivo, Año Lectivo 2026' }).click();
  await page.getByRole('menuitemradio', { name: 'Año Lectivo 2025' }).click();

  await expect
    .poll(() => callsOf(api, 'GET', /^\/api\/enrollments/).map((call) => call.path))
    .toEqual(['/api/enrollments?academic_year_id=1', '/api/enrollments?academic_year_id=2']);
  await expect(page.getByText('Morán Vera Pedro')).toBeVisible();
  await expect(page.getByText('Morales Pinos Ana Lucía')).toHaveCount(0);
  await expect(page.getByText('1 coincidencia')).toBeVisible();
});

test('R3 k: escribir más letras y cambiar de modo no vuelve a pedir los estudiantes', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await go(page, loginAs);

  await searchField(page).fill('mo');
  await searchField(page).fill('mor');
  await modeOption(page, 'Lista del curso').click();
  await modeOption(page, 'Buscar estudiante').click();

  await expect(searchField(page)).toBeVisible();
  expect(callsOf(api, 'GET', /^\/api\/enrollments/).length).toBe(1);
});

// ---------------------------------------------------------------- R4

test('R4 a/b/c/d: una sola fecha, hoy por defecto, que se conserva entre modos y se reinicia al recargar', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await go(page, loginAs);

  await expect(datePill(page)).toContainText('Hoy, martes 8 de diciembre');

  await datePill(page).click();
  await pickDay(page, '7');
  await expect(datePill(page)).toContainText('Lunes 7 de diciembre');
  await expect.poll(() => dayCalls(api).length).toBe(2);
  expect(dayCalls(api)[1].path).toContain(`date_from=${YESTERDAY}&date_to=${YESTERDAY}`);

  await modeOption(page, 'Lista del curso').click();
  await modeOption(page, 'Buscar estudiante').click();
  await expect(datePill(page)).toContainText('Lunes 7 de diciembre');

  await page.reload();
  await expect(datePill(page)).toContainText('Hoy, martes 8 de diciembre');
});

test('R4 e: los días posteriores a hoy están deshabilitados', async ({ page, api, loginAs }) => {
  mockScreen(api);
  await go(page, loginAs);

  await datePill(page).click();
  const day9 = page
    .getByText('9', { exact: true })
    .locator('xpath=ancestor-or-self::*[@aria-disabled="true"][1]');
  await expect(day9).toHaveCount(1);
  await day9.click({ force: true });

  await expect(datePill(page)).toContainText('Hoy, martes 8 de diciembre');
  expect(dayCalls(api).length).toBe(1);
});

// ---------------------------------------------------------------- R5

test('R5 a/b/c/d: un estudiante ya anotado ese día muestra el tipo en lugar de los botones', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    dayAbsences: [
      absenceRow(10, 1, 'F', TODAY, 'Morales Pinos Ana Lucía'),
      absenceRow(12, 1, 'F', YESTERDAY, 'Morales Pinos Ana Lucía'),
      absenceRow(11, 2, 'AT', TODAY, 'Morocho Tacuri Jhon', '8vo A'),
    ],
  });
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await expect(page.getByText('Falta anotada hoy')).toBeVisible();
  await expect(faltaOf(page, 'Morales Pinos Ana Lucía')).toHaveCount(0);

  await searchField(page).fill('morocho');
  await expect(page.getByText('Atraso anotado hoy')).toBeVisible();

  await datePill(page).click();
  await pickDay(page, '7');
  await searchField(page).fill('morales');
  await expect(page.getByText('Falta anotada el 7 de diciembre')).toBeVisible();

  await searchField(page).fill('morocho');
  await expect(faltaOf(page, 'Morocho Tacuri Jhon')).toBeVisible();
  await expect(atrasoOf(page, 'Morocho Tacuri Jhon')).toBeVisible();
});

test('R5 e: si fallan las faltas del día, se muestran los botones y se avisa', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { dayStatus: 500 });
  await go(page, loginAs);

  await searchField(page).fill('morales');
  // The list of the day now shows its own error with Reintentar, so the toast is
  // the one this case is about.
  await expect(
    page.locator('.app-toast-panel').getByText('No se pudieron cargar las faltas del día'),
  ).toBeVisible();
  await expect(faltaOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();
});

// ---------------------------------------------------------------- R6

test('R6 a/f: Falta y Atraso guardan al instante, sin diálogo', async ({ page, api, loginAs }) => {
  mockScreen(api);
  api.on('GET', /^\/api\/absences\?enrollment_id=/, [
    absenceRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía'),
  ]);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();

  await expect(page.getByText('Falta anotada hoy')).toBeVisible();
  const posts = callsOf(api, 'POST', /^\/api\/absences$/);
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0].body).toEqual({
    enrollmentId: 1,
    type: 'F',
    dateFrom: TODAY,
    dateTo: TODAY,
  });
  await expect(page.locator('mat-dialog-container')).toHaveCount(0);

  await searchField(page).fill('morocho');
  await atrasoOf(page, 'Morocho Tacuri Jhon').click();
  await expect.poll(() => callsOf(api, 'POST', /^\/api\/absences$/).length).toBe(2);
  expect(callsOf(api, 'POST', /^\/api\/absences$/)[1].body).toMatchObject({ type: 'AT' });
});

test('R6 b: el mismo tipo ya anotado avisa y no muestra tarjeta', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    post: {
      created: 0,
      skipped: 1,
      skippedDetails: [{ date: TODAY, existingType: 'F', conflict: false }],
    },
  });
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();

  await expect(
    page.getByText('Morales Pinos Ana Lucía ya tenía una falta anotada ese día.'),
  ).toBeVisible();
  await expect(page.getByText('Falta anotada hoy')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test('R6 c: un conflicto abre el diálogo de resultado existente', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    post: {
      created: 0,
      skipped: 1,
      skippedDetails: [{ date: TODAY, existingType: 'AT', conflict: true }],
    },
  });
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();

  await expect(page.locator('mat-dialog-container')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test('R6 d: un error del backend se muestra y la fila conserva sus botones', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/400 \(Bad Request\)/);
  mockScreen(api, { post: { error: 'Ese día no es lectivo' }, postStatus: 400 });
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();

  await expect(page.getByText('Ese día no es lectivo')).toBeVisible();
  await expect(faltaOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test('R6 e: un doble clic envía un solo POST', async ({ page, api, loginAs }) => {
  mockScreen(api);
  api.on('GET', /^\/api\/absences\?enrollment_id=/, [
    absenceRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía'),
  ]);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').dblclick();

  await expect(card(page)).toBeVisible();
  expect(callsOf(api, 'POST', /^\/api\/absences$/).length).toBe(1);
});

test('R6 e: mientras el guardado no responde, los dos botones de la fila quedan deshabilitados', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  api.on('GET', /^\/api\/absences\?enrollment_id=/, [
    absenceRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía'),
  ]);
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  api.on('POST', '/api/absences', async () => {
    await answered;
    return { created: 1, skipped: 0, skippedDetails: [] };
  });
  await go(page, loginAs);

  await searchField(page).fill('morales');
  const falta = faltaOf(page, 'Morales Pinos Ana Lucía');
  const atraso = atrasoOf(page, 'Morales Pinos Ana Lucía');
  await falta.dblclick();

  await expect.poll(() => callsOf(api, 'POST', /^\/api\/absences$/).length).toBe(1);
  await expect(falta).toBeDisabled();
  await expect(atraso).toBeDisabled();
  await falta.click({ force: true });
  await atraso.click({ force: true });

  answer();
  await expect(card(page)).toBeVisible();
  expect(callsOf(api, 'POST', /^\/api\/absences$/).length).toBe(1);
});

// ---------------------------------------------------------------- R7

test('R7 a/b/c: la tarjeta confirma, y Deshacer borra solo lo creado', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  api.on('GET', /^\/api\/absences\?enrollment_id=/, [
    absenceRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía'),
    absenceRow(30, 1, 'F', '2026-12-01', 'Morales Pinos Ana Lucía'),
  ]);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();

  await expect(card(page)).toHaveText(/Falta anotada a Morales Pinos Ana Lucía, 10mo B/);
  await expect(page.getByRole('button', { name: 'Cerrar aviso' })).toBeVisible();
  expect(callsOf(api, 'GET', /^\/api\/absences\?enrollment_id=/).length).toBe(1);

  await page.getByRole('button', { name: 'Deshacer' }).click();

  await expect(page.getByText('Se quitó la falta de Morales Pinos Ana Lucía.')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  const deletes = callsOf(api, 'DELETE', /^\/api\/absences\//);
  expect(deletes.map((call) => call.path)).toEqual(['/api/absences/41']);
  await expect(faltaOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();
});

test('R7 d: si el DELETE falla, la tarjeta se queda', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/409 \(Conflict\)/);
  mockScreen(api, { deleteStatus: 409 });
  api.on('GET', /^\/api\/absences\?enrollment_id=/, [
    absenceRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía'),
  ]);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();
  await page.getByRole('button', { name: 'Deshacer' }).click();

  await expect(page.getByText('No se pudo deshacer. Revisa en Listado.')).toBeVisible();
  await expect(card(page)).toBeVisible();
});

test('R7 e: si no se puede leer el id, la tarjeta sale sin Deshacer', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api);
  api.on('GET', /^\/api\/absences\?enrollment_id=/, { error: 'x' }, 500);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();

  await expect(card(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deshacer' })).toHaveCount(0);
});

test('R7 f/g: la tarjeta se reemplaza o se cierra sin borrar nada', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [...ROSTER, student(3, 'Zambrano Paz Luis')] });
  api.on('GET', /^\/api\/absences\?enrollment_id=/, (_route, url) => [
    absenceRow(
      Number(url.searchParams.get('enrollment_id')) + 40,
      Number(url.searchParams.get('enrollment_id')),
      'F',
      TODAY,
      'x',
    ),
  ]);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();
  await expect(card(page)).toHaveText(/Morales Pinos Ana Lucía/);

  await searchField(page).fill('morocho');
  await faltaOf(page, 'Morocho Tacuri Jhon').click();
  await expect(card(page)).toHaveText(/Morocho Tacuri Jhon/);
  expect(callsOf(api, 'POST', /^\/api\/absences$/).length).toBe(2);

  await page.getByRole('button', { name: 'Cerrar aviso' }).click();
  await expect(card(page)).toHaveCount(0);
  expect(callsOf(api, 'DELETE', /^\/api\/absences\//).length).toBe(0);

  await searchField(page).fill('zambrano');
  await faltaOf(page, 'Zambrano Paz Luis').click();
  await expect(card(page)).toBeVisible();
  await page.getByRole('tab', { name: 'Listado' }).click();
  await expect(card(page)).toHaveCount(0);
  expect(callsOf(api, 'DELETE', /^\/api\/absences\//).length).toBe(0);
  await page.getByRole('tab', { name: 'Registrar' }).click();

  // A date change drops the card.
  await datePill(page).click();
  await pickDay(page, '7');
  await expect(datePill(page)).toContainText('Lunes 7 de diciembre');
  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();
  await expect(card(page)).toBeVisible();
  await datePill(page).click();
  await pickDay(page, '4');
  await expect(datePill(page)).toContainText('Viernes 4 de diciembre');
  await expect(card(page)).toHaveCount(0);
  expect(callsOf(api, 'DELETE', /^\/api\/absences\//).length).toBe(0);

  // So does a mode change, and it stays gone when coming back to Buscar.
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();
  await expect(card(page)).toBeVisible();
  await modeOption(page, 'Lista del curso').click();
  await modeOption(page, 'Buscar estudiante').click();
  await expect(searchField(page)).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect(callsOf(api, 'DELETE', /^\/api\/absences\//).length).toBe(0);
});

test('R7 h: en móvil la tarjeta queda fija abajo', async ({ page, api, loginAs }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  mockScreen(api);
  api.on('GET', /^\/api\/absences\?enrollment_id=/, [
    absenceRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía'),
  ]);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();
  await expect(card(page)).toBeVisible();

  const box = await card(page).boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeLessThanOrEqual(13);
  expect(box!.width).toBeGreaterThanOrEqual(364);
  expect(box!.y + box!.height).toBeGreaterThan(844 - 40);
});

// ---------------------------------------------------------------- R9

const tokenRgb = (page: Page, name: string) =>
  page.evaluate((token) => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    const hex = /^#([0-9a-f]{6})$/i.exec(raw);
    if (!hex) return raw;
    const value = parseInt(hex[1], 16);
    return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
  }, name);

const colorOf = (page: Page, name: string, prop: 'backgroundColor' | 'color') =>
  page.evaluate(
    ([label, property]) => {
      const el = document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
      return el ? getComputedStyle(el)[property as 'color'] : null;
    },
    [name, prop] as const,
  );

for (const theme of ['light', 'dark'] as const) {
  test(`R9 a/b/c: los colores de Falta, Atraso y la superficie usan los tokens (${theme})`, async ({
    page,
    api,
    loginAs,
  }) => {
    await page.addInitScript((dark) => {
      localStorage.setItem('darkMode', String(dark));
    }, theme === 'dark');
    mockScreen(api);
    await go(page, loginAs);

    await searchField(page).fill('morales');
    await expect(faltaOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();

    expect(await colorOf(page, 'Anotar falta a Morales Pinos Ana Lucía', 'backgroundColor')).toBe(
      await tokenRgb(page, '--color-f-soft'),
    );
    expect(await colorOf(page, 'Anotar falta a Morales Pinos Ana Lucía', 'color')).toBe(
      await tokenRgb(page, '--color-f-ink'),
    );
    expect(await colorOf(page, 'Anotar atraso a Morales Pinos Ana Lucía', 'backgroundColor')).toBe(
      await tokenRgb(page, '--color-at-soft'),
    );
    expect(await colorOf(page, 'Anotar atraso a Morales Pinos Ana Lucía', 'color')).toBe(
      await tokenRgb(page, '--color-at-ink'),
    );

    const surface = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.bg-card');
      return el ? getComputedStyle(el).backgroundColor : null;
    });
    expect(surface).toBe(await tokenRgb(page, '--color-card'));
  });
}

test('R9 d: en 390px todo es de ancho completo, de 44px y sin scroll horizontal', async ({
  page,
  api,
  loginAs,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  mockScreen(api);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await expect(faltaOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();

  const noScroll = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(noScroll).toBe(true);

  for (const locator of [
    datePill(page),
    searchField(page).locator('xpath=..'),
    page.getByRole('radiogroup', { name: 'Forma de registrar' }),
  ]) {
    const box = await locator.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(350);
  }
  for (const locator of [
    faltaOf(page, 'Morales Pinos Ana Lucía'),
    atrasoOf(page, 'Morales Pinos Ana Lucía'),
    modeOption(page, 'Buscar estudiante'),
    modeOption(page, 'Lista del curso'),
    datePill(page),
  ]) {
    const box = await locator.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
});

test('R9 e: el foco de teclado se ve en el botón Falta', async ({ page, api, loginAs }) => {
  mockScreen(api);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await searchField(page).press('Tab');

  await expect(faltaOf(page, 'Morales Pinos Ana Lucía')).toBeFocused();
  const outline = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const style = getComputedStyle(el);
    return { width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor };
  });
  expect(outline).toEqual({
    width: '3px',
    style: 'solid',
    color: await tokenRgb(page, '--color-acc'),
  });
});

test('R9: desde 768px la fecha va en la fila del selector de modo; en móvil va debajo @responsive', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api);
  await go(page, loginAs);

  const selector = page.getByRole('radiogroup', { name: 'Forma de registrar' });
  await expect(datePill(page)).toBeVisible();
  const mode = (await selector.boundingBox())!;
  const pill = (await datePill(page).boundingBox())!;
  expect(pill.x).toBeGreaterThan(mode.x + mode.width);
  expect(Math.abs(pill.y + pill.height / 2 - (mode.y + mode.height / 2))).toBeLessThanOrEqual(2);
  const help = (await page.getByText('Escribe el nombre de cualquier estudiante').boundingBox())!;
  expect(help.y).toBeGreaterThan(pill.y + pill.height);

  await page.setViewportSize({ width: 390, height: 844 });
  // Both boxes are re-read on each poll: the selector also moves while the layout reflows.
  await expect
    .poll(async () => (await datePill(page).boundingBox())!.y - (await selector.boundingBox())!.y)
    .toBeGreaterThan(40);
});

// ------------------------------------------------- motivo, WhatsApp y Avisado

const TEMPLATE = '{{nombre}} {{tipo}} {{fecha}} {{curso}} ({{motivo}})';
const LINK = 'https://wa.me/593999999999';

const catalog = (template = TEMPLATE) => [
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
    defaultTemplate: template,
    template,
    isCustom: true,
  },
];

const withGuardian = (overrides: Record<string, unknown> = {}) => ({
  ...student(1, 'Morales Pinos Ana Lucía'),
  guardianName: 'Rosa Pinos',
  whatsappLink: LINK,
  ...overrides,
});

const createdRow = (overrides: Record<string, unknown> = {}) => ({
  ...absenceRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía'),
  whatsappLink: LINK,
  notifiedAt: null,
  notifiedByUserId: null,
  notifiedByName: null,
  ...overrides,
});

interface NoticeSetup {
  template?: string;
  notes?: unknown;
  notesStatus?: number;
  notified?: unknown;
  notifiedStatus?: number;
  createdRow?: unknown;
  createdStatus?: number;
}

const mockNotice = (api: MockApi, opts: NoticeSetup = {}): void => {
  api.on('GET', '/api/notification-templates', catalog(opts.template));
  api.on(
    'GET',
    /^\/api\/absences\?enrollment_id=/,
    opts.createdRow ?? [createdRow()],
    opts.createdStatus ?? 200,
  );
  api.on('PUT', /^\/api\/absences\/\d+$/, opts.notes ?? {}, opts.notesStatus ?? 200);
  api.on(
    'PUT',
    /^\/api\/absences\/\d+\/notified$/,
    opts.notified ?? {
      id: 41,
      notified: true,
      notifiedAt: '2026-12-08T10:00:00.000Z',
      notifiedByUserId: 3,
      notifiedByName: 'Ana Pérez',
    },
    opts.notifiedStatus ?? 200,
  );
};

const cardEl = (page: Page) => card(page);
const motivoField = (page: Page) =>
  cardEl(page).getByRole('textbox', { name: 'Motivo (opcional)' });
const chipOf = (page: Page, label: string) =>
  cardEl(page).getByRole('button', { name: label, exact: true });
const putCalls = (api: MockApi, pattern: RegExp) =>
  api.calls.filter((call) => call.method === 'PUT' && pattern.test(call.path));
const notesPuts = (api: MockApi) => putCalls(api, /^\/api\/absences\/\d+$/);
const notifiedPuts = (api: MockApi) => putCalls(api, /^\/api\/absences\/\d+\/notified$/);
const textOf = (url: string): string | null => new URL(url).searchParams.get('text');

// The debounce cases install the clock so the 800 ms of the motivo is advanced,
// never waited for.
const goFrozen = async (page: Page, loginAs: LoginAs, role = 'admin'): Promise<void> => {
  await page.clock.install({ time: new Date(NOW) });
  await loginAs({ roleName: role });
  await page.goto('/inspectors/absences');
};

// The installed clock keeps ticking in real time, so a case that measures the
// debounce stops it right before typing: from then on only runFor moves it.
const freeze = (page: Page) => page.clock.pauseAt(new Date('2026-12-08T11:00:00'));
const thaw = (page: Page) => page.clock.resume();

const markAna = async (page: Page): Promise<void> => {
  await searchField(page).fill('morales');
  await faltaOf(page, 'Morales Pinos Ana Lucía').click();
  await expect(cardEl(page)).toBeVisible();
};

// ---------------------------------------------------------------- R1

test('R1 a/b/c: el motivo se ofrece con sus cuatro chips y se guarda al elegirlo', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api);
  await go(page, loginAs);

  await markAna(page);

  await expect(motivoField(page)).toBeVisible();
  await expect(cardEl(page).locator('.reg-chip')).toHaveText([
    'Cita médica',
    'Enfermedad',
    'Calamidad doméstica',
    'Transporte',
  ]);
  await expect(
    cardEl(page).getByText(
      'El motivo se guarda solo al escribirlo o elegirlo. Si buscas a otro estudiante, la falta queda sin motivo.',
    ),
  ).toBeVisible();

  await chipOf(page, 'Enfermedad').click();

  await expect.poll(() => notesPuts(api).length).toBe(1);
  expect(notesPuts(api)[0].path).toBe('/api/absences/41');
  expect(notesPuts(api)[0].body).toEqual({ notes: 'Enfermedad' });
  await expect(motivoField(page)).toHaveValue('Enfermedad');
  await expect(chipOf(page, 'Enfermedad')).toHaveAttribute('aria-pressed', 'true');
  await expect(chipOf(page, 'Cita médica')).toHaveAttribute('aria-pressed', 'false');

  await chipOf(page, 'Enfermedad').click();

  await expect.poll(() => notesPuts(api).length).toBe(2);
  expect(notesPuts(api)[1].body).toEqual({ notes: null });
  await expect(motivoField(page)).toHaveValue('');
  await expect(cardEl(page).locator('.reg-chip[aria-pressed="true"]')).toHaveCount(0);
});

test('R1 d: el motivo escrito se guarda 800 ms después de la última tecla', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api);
  await goFrozen(page, loginAs);

  await markAna(page);
  await freeze(page);
  await motivoField(page).fill('Fiebre alta');

  await page.clock.runFor(799);
  expect(notesPuts(api).map((call) => call.path + ' ' + JSON.stringify(call.body))).toEqual([]);
  await page.clock.runFor(1);

  await expect.poll(() => notesPuts(api).length).toBe(1);
  expect(notesPuts(api)[0].body).toEqual({ notes: 'Fiebre alta' });
  await thaw(page);
});

test('R1 e: Ahora no guarda el motivo escrito y cierra la tarjeta', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api);
  await goFrozen(page, loginAs);

  await markAna(page);
  await freeze(page);
  await motivoField(page).fill('  Gripe ');
  await cardEl(page).getByRole('button', { name: 'Ahora no' }).click();

  // Frozen: the PUT can only come from the flush of the click, not from the debounce.
  await expect.poll(() => notesPuts(api).length).toBe(1);
  expect(notesPuts(api)[0].body).toEqual({ notes: 'Gripe' });
  await thaw(page);

  await expect(cardEl(page)).toHaveCount(0);
  expect(callsOf(api, 'DELETE', /^\/api\/absences\//).length).toBe(0);
});

test('R1 f: marcar a otro estudiante guarda el motivo pendiente y abre una tarjeta limpia', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian(), JHON] });
  mockNotice(api);
  await goFrozen(page, loginAs);

  await markAna(page);
  await freeze(page);
  await motivoField(page).fill('Gripe');

  await searchField(page).fill('morocho');
  await page.clock.runFor(50); // one frame for the results, still far from the 800 ms
  await faltaOf(page, 'Morocho Tacuri Jhon').click();

  await expect.poll(() => notesPuts(api).length).toBe(1);
  expect(notesPuts(api)[0].path).toBe('/api/absences/41');
  expect(notesPuts(api)[0].body).toEqual({ notes: 'Gripe' });
  await thaw(page);

  await expect(cardEl(page)).toHaveText(/Morocho Tacuri Jhon/);
  await expect(motivoField(page)).toHaveValue('');
});

test('R1 g: si el motivo no se guarda, se avisa y el texto se conserva', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api, { notes: { error: 'No se pudo actualizar' }, notesStatus: 500 });
  await go(page, loginAs);

  await markAna(page);
  await chipOf(page, 'Transporte').click();

  await expect(page.getByText('No se pudo actualizar')).toBeVisible();
  await expect(motivoField(page)).toHaveValue('Transporte');
});

test('R1 h: sin id de inasistencia la tarjeta no ofrece motivo', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api, { createdStatus: 500 });
  await go(page, loginAs);

  await markAna(page);

  await expect(motivoField(page)).toHaveCount(0);
  await expect(cardEl(page).locator('.reg-chip')).toHaveCount(0);
});

test('R1 i: el motivo admite 120 caracteres', async ({ page, api, loginAs }) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api);
  await go(page, loginAs);

  await markAna(page);
  await motivoField(page).fill('a'.repeat(121));

  await expect(motivoField(page)).toHaveValue('a'.repeat(120));
});

// ---------------------------------------------------------------- R2

test('R2 a/b: la tarjeta dice para quién es el WhatsApp y ofrece enviarlo o esperar', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api);
  await go(page, loginAs);

  await markAna(page);

  await expect(
    cardEl(page).getByText(
      'Se abrirá WhatsApp con tu mensaje para Rosa Pinos, su representante. Lo puedes revisar antes de enviarlo.',
    ),
  ).toBeVisible();
  await expect(cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' })).toBeVisible();
  await expect(cardEl(page).getByRole('button', { name: 'Ahora no' })).toBeVisible();
  await expect(cardEl(page).getByRole('button', { name: 'Deshacer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cerrar aviso' })).toHaveCount(0);
});

test('R2 b: sin nombre del representante la línea no lo inventa', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian({ guardianName: null })] });
  mockNotice(api);
  await go(page, loginAs);

  await markAna(page);

  await expect(
    cardEl(page).getByText(
      'Se abrirá WhatsApp con tu mensaje para su representante. Lo puedes revisar antes de enviarlo.',
    ),
  ).toBeVisible();
});

test('R2 c/d: sin número la tarjeta solo cierra; Ahora no no borra ni marca', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian({ whatsappLink: null })] });
  mockNotice(api);
  await go(page, loginAs);

  await markAna(page);

  await expect(cardEl(page).getByText('Sin número de representante.')).toBeVisible();
  await expect(cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' })).toHaveCount(0);
  await expect(cardEl(page).getByRole('button', { name: 'Ahora no' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cerrar aviso' })).toBeVisible();
  await expect(cardEl(page).getByRole('button', { name: 'Deshacer' })).toBeVisible();

  await page.getByRole('button', { name: 'Cerrar aviso' }).click();
  await expect(cardEl(page)).toHaveCount(0);
  expect(callsOf(api, 'DELETE', /^\/api\/absences\//).length).toBe(0);
  expect(notifiedPuts(api).length).toBe(0);
});

test('R2 e: Enviar WhatsApp abre el chat, marca avisado y deja la tarjeta con Deshacer', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api);
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await markAna(page);
  await cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' }).click();

  await expect.poll(() => opened.urls()).toHaveLength(1);
  await expect.poll(() => notifiedPuts(api).length).toBe(1);
  expect(notifiedPuts(api)[0].path).toBe('/api/absences/41/notified');
  expect(notifiedPuts(api)[0].body).toEqual({ notified: true });

  await expect(cardEl(page).getByText('Avisado')).toBeVisible();
  await expect(cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' })).toHaveCount(0);
  await expect(cardEl(page).getByRole('button', { name: 'Ahora no' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cerrar aviso' })).toBeVisible();
  await expect(cardEl(page).getByRole('button', { name: 'Deshacer' })).toBeVisible();
});

test('R2 f: sin id de inasistencia se abre el chat, no se marca avisado y la tarjeta se cierra', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api, { createdStatus: 500 });
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await markAna(page);
  await cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' }).click();

  await expect.poll(() => opened.urls()).toHaveLength(1);
  expect(notifiedPuts(api).length).toBe(0);
  await expect(cardEl(page)).toHaveCount(0);
});

test('R2 g: si el aviso falla, la tarjeta vuelve a ofrecer el WhatsApp y se avisa', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api, { notified: {}, notifiedStatus: 500 });
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await markAna(page);
  await cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' }).click();

  await expect(page.getByText('No se pudo marcar como avisado.')).toBeVisible();
  await expect(cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' })).toBeVisible();
  await expect(cardEl(page).getByRole('button', { name: 'Ahora no' })).toBeVisible();
  await expect(cardEl(page).getByText('Avisado')).toHaveCount(0);
  expect(await opened.urls()).toHaveLength(1);
});

const todayList = (page: Page) => page.locator('app-absence-register-today');
const rowOf = (page: Page, name: string) =>
  todayList(page).locator('.reg-row').filter({ hasText: name });
const avisarOf = (page: Page, name: string) =>
  todayList(page).getByRole('button', { name: `Avisar a la representación de ${name}` });
const menuOf = (page: Page, name: string) =>
  todayList(page).getByRole('button', { name: `Más acciones para ${name}` });

const dayRow = (
  id: number,
  enrollmentId: number,
  type: 'F' | 'AT',
  date: string,
  studentName: string,
  course: string,
  extra: Record<string, unknown> = {},
) => ({
  ...absenceRow(id, enrollmentId, type, date, studentName, course),
  notifiedAt: null,
  notifiedByUserId: null,
  notifiedByName: null,
  ...extra,
});

// ---------------------------------------------------------------- R3

test('R3 a/b: el mensaje lleva el motivo elegido o "sin motivo indicado"', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    enrollments: [
      withGuardian(),
      withGuardian({
        enrollmentId: 2,
        studentId: 2,
        courseId: 8,
        course: '8vo A',
        fullName: 'Morocho Tacuri Jhon',
      }),
    ],
  });
  mockNotice(api);
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await markAna(page);
  await chipOf(page, 'Cita médica').click();
  await expect.poll(() => notesPuts(api).length).toBe(1);
  await cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' }).click();

  await expect.poll(() => opened.urls()).toHaveLength(1);
  const [withMotivo] = await opened.urls();
  expect(withMotivo.startsWith(`${LINK}?text=`)).toBe(true);
  expect(textOf(withMotivo)).toBe(
    'Morales Pinos Ana Lucía una falta 2026-12-08 10mo B (Cita médica)',
  );

  // A second student without motivo: the placeholder falls back.
  await page.getByRole('button', { name: 'Cerrar aviso' }).click();
  api.on('GET', /^\/api\/absences\?enrollment_id=/, [
    createdRow({
      id: 42,
      enrollmentId: 2,
      studentName: 'Morocho Tacuri Jhon',
      course: '8vo A',
    }),
  ]);
  await searchField(page).fill('morocho');
  await faltaOf(page, 'Morocho Tacuri Jhon').click();
  await expect(cardEl(page)).toHaveText(/Morocho Tacuri Jhon/);
  await cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' }).click();

  await expect.poll(() => opened.urls()).toHaveLength(2);
  expect(textOf((await opened.urls())[1])).toBe(
    'Morocho Tacuri Jhon una falta 2026-12-08 8vo A (sin motivo indicado)',
  );
});

test('R3 c: un motivo recién escrito llega al mensaje y se guarda', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api);
  const opened = await stubWindowOpen(page);
  await goFrozen(page, loginAs);

  await markAna(page);
  await freeze(page);
  await motivoField(page).fill('Gripe');
  await page.clock.runFor(200);
  await cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' }).click();

  await expect.poll(() => opened.urls()).toHaveLength(1);
  expect(textOf((await opened.urls())[0])).toBe(
    'Morales Pinos Ana Lucía una falta 2026-12-08 10mo B (Gripe)',
  );
  await expect.poll(() => notesPuts(api).length).toBe(1);
  expect(notesPuts(api)[0].body).toEqual({ notes: 'Gripe' });
  await thaw(page);
});

test('R3 f: una plantilla sin {{motivo}} conserva el texto de siempre', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api, { template: '{{nombre}} {{tipo}} {{fecha}} {{curso}}' });
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await markAna(page);
  await cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' }).click();

  await expect.poll(() => opened.urls()).toHaveLength(1);
  expect(textOf((await opened.urls())[0])).toBe(
    'Morales Pinos Ana Lucía una falta 2026-12-08 10mo B',
  );
});

test('R3 d/g: Avisar usa el motivo de la fila y una falta justificada abre el chat vacío', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    dayAbsences: [
      dayRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía', '10mo B', {
        notes: '  ',
        whatsappLink: LINK,
      }),
      dayRow(42, 2, 'F', TODAY, 'Morocho Tacuri Jhon', '8vo A', {
        isJustified: true,
        notes: 'Enfermedad',
        whatsappLink: LINK,
      }),
    ],
  });
  mockNotice(api);
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await avisarOf(page, 'Morales Pinos Ana Lucía').click();

  await expect.poll(() => opened.urls()).toHaveLength(1);
  expect(textOf((await opened.urls())[0])).toBe(
    'Morales Pinos Ana Lucía una falta 2026-12-08 10mo B (sin motivo indicado)',
  );

  await avisarOf(page, 'Morocho Tacuri Jhon').click();

  await expect.poll(() => opened.urls()).toHaveLength(2);
  expect((await opened.urls())[1]).toBe(LINK);
  await expect.poll(() => notifiedPuts(api).length).toBe(2);
  expect(notifiedPuts(api).map((call) => call.path)).toEqual([
    '/api/absences/41/notified',
    '/api/absences/42/notified',
  ]);
  expect(notifiedPuts(api)[1].body).toEqual({ notified: true });
});

// ---------------------------------------------------------------- R4

test('R4 a/b/c: marcar y desmarcar guardan el estado y la respuesta manda', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    dayAbsences: [
      dayRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía', '10mo B', { whatsappLink: LINK }),
    ],
  });
  mockNotice(api);
  await go(page, loginAs);

  await menuOf(page, 'Morales Pinos Ana Lucía').click();
  await page.getByRole('menuitem', { name: 'Marcar como avisado' }).click();

  await expect.poll(() => notifiedPuts(api).length).toBe(1);
  expect(notifiedPuts(api)[0].path).toBe('/api/absences/41/notified');
  expect(notifiedPuts(api)[0].body).toEqual({ notified: true });
  await expect(todayList(page).getByLabel('Avisado por Ana Pérez')).toBeVisible();
  await expect(avisarOf(page, 'Morales Pinos Ana Lucía')).toHaveCount(0);

  api.on('PUT', /^\/api\/absences\/\d+\/notified$/, {
    id: 41,
    notified: false,
    notifiedAt: null,
    notifiedByUserId: null,
    notifiedByName: null,
  });
  await menuOf(page, 'Morales Pinos Ana Lucía').click();
  await page.getByRole('menuitem', { name: 'Quitar avisado' }).click();

  await expect.poll(() => notifiedPuts(api).length).toBe(2);
  expect(notifiedPuts(api)[1].body).toEqual({ notified: false });
  await expect(avisarOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();
});

test('R4 a: el estado se muestra antes de que el servidor responda', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    dayAbsences: [
      dayRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía', '10mo B', { whatsappLink: LINK }),
    ],
  });
  mockNotice(api);
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  api.on('PUT', /^\/api\/absences\/\d+\/notified$/, async () => {
    await answered;
    return {
      id: 41,
      notified: true,
      notifiedAt: '2026-12-08T10:00:00.000Z',
      notifiedByUserId: 3,
      notifiedByName: 'Ana Pérez',
    };
  });
  await go(page, loginAs);

  await menuOf(page, 'Morales Pinos Ana Lucía').click();
  await page.getByRole('menuitem', { name: 'Marcar como avisado' }).click();

  await expect(rowOf(page, 'Morales Pinos Ana Lucía').getByText('Avisado')).toBeVisible();
  await expect(menuOf(page, 'Morales Pinos Ana Lucía')).toBeDisabled();

  answer();
  await expect(todayList(page).getByLabel('Avisado por Ana Pérez')).toBeVisible();
  await expect(menuOf(page, 'Morales Pinos Ana Lucía')).toBeEnabled();
});

test('R4 d/e: un error del aviso restaura el estado y avisa', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/409 \(Conflict\)/);
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, {
    dayAbsences: [
      dayRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía', '10mo B', { whatsappLink: LINK }),
    ],
  });
  mockNotice(api, {
    notified: { error: 'La matrícula está retirada' },
    notifiedStatus: 409,
  });
  await go(page, loginAs);

  await menuOf(page, 'Morales Pinos Ana Lucía').click();
  await page.getByRole('menuitem', { name: 'Marcar como avisado' }).click();

  await expect(page.getByText('La matrícula está retirada')).toBeVisible();
  await expect(avisarOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();
  await expect(todayList(page).getByText('Avisado')).toHaveCount(0);

  api.on('PUT', /^\/api\/absences\/\d+\/notified$/, {}, 500);
  await menuOf(page, 'Morales Pinos Ana Lucía').click();
  await page.getByRole('menuitem', { name: 'Marcar como avisado' }).click();
  await expect(page.getByText('No se pudo marcar como avisado.')).toBeVisible();
  await expect(avisarOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();
});

test('R4 e: quitar el aviso fallido avisa con su propio texto', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, {
    dayAbsences: [
      dayRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía', '10mo B', {
        notifiedAt: '2026-12-08T09:00:00.000Z',
        notifiedByName: 'Ana Pérez',
      }),
    ],
  });
  mockNotice(api, { notified: {}, notifiedStatus: 500 });
  await go(page, loginAs);

  await menuOf(page, 'Morales Pinos Ana Lucía').click();
  await page.getByRole('menuitem', { name: 'Quitar avisado' }).click();

  await expect(page.getByText('No se pudo quitar el aviso.')).toBeVisible();
  await expect(todayList(page).getByLabel('Avisado por Ana Pérez')).toBeVisible();
});

test('R4 f: un doble clic en Avisar envía un solo PUT', async ({ page, api, loginAs }) => {
  mockScreen(api, {
    dayAbsences: [
      dayRow(41, 1, 'F', TODAY, 'Morales Pinos Ana Lucía', '10mo B', { whatsappLink: LINK }),
    ],
  });
  mockNotice(api);
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  api.on('PUT', /^\/api\/absences\/\d+\/notified$/, async () => {
    await answered;
    return {
      id: 41,
      notified: true,
      notifiedAt: '2026-12-08T10:00:00.000Z',
      notifiedByUserId: 3,
      notifiedByName: 'Ana Pérez',
    };
  });
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await avisarOf(page, 'Morales Pinos Ana Lucía').dblclick();

  await expect.poll(() => notifiedPuts(api).length).toBe(1);
  await expect(rowOf(page, 'Morales Pinos Ana Lucía').getByText('Avisado')).toBeVisible();
  expect(await opened.urls()).toHaveLength(1);

  answer();
  await expect(todayList(page).getByLabel('Avisado por Ana Pérez')).toBeVisible();
  expect(notifiedPuts(api).length).toBe(1);
});

test('R4 g: lo marcado en la tarjeta es la misma fila de la lista', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api);
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await markAna(page);
  await cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' }).click();

  await expect.poll(() => notifiedPuts(api).length).toBe(1);
  await expect(rowOf(page, 'Morales Pinos Ana Lucía').getByText('Avisado')).toBeVisible();
  await expect(cardEl(page).getByText('Avisado')).toBeVisible();
  expect(await opened.urls()).toHaveLength(1);
});

// ---------------------------------------------------------------- R5

const DAY = [
  dayRow(51, 11, 'F', TODAY, 'Naula Pintado Kevin', '8vo A', { whatsappLink: LINK }),
  dayRow(52, 12, 'AT', TODAY, 'Quizhpi Ortega Daniela', '8vo A', { whatsappLink: LINK }),
  dayRow(53, 13, 'F', TODAY, 'Ávila Mora Ana', '9no A'),
  dayRow(54, 14, 'F', TODAY, 'Zambrano Paz Luis', '9no A'),
  dayRow(55, 15, 'F', TODAY, 'Morales Pinos Ana Lucía', '10mo B', {
    notes: 'Cita médica',
    whatsappLink: LINK,
  }),
  dayRow(56, 16, 'AT', TODAY, 'Morocho Tacuri Jhon', '10mo B', { whatsappLink: LINK }),
  dayRow(57, 17, 'F', TODAY, 'Pérez Ana', '10mo B'),
];

test('R5 a/b: la lista del día se agrupa por curso y cuenta sus tipos', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { dayAbsences: DAY });
  mockNotice(api);
  await go(page, loginAs);

  await expect(todayList(page).getByRole('heading', { name: 'Anotadas hoy' })).toBeVisible();
  await expect(todayList(page).getByText('5 faltas y 2 atrasos')).toBeVisible();
  await expect(todayList(page).locator('h3')).toHaveText(['8vo A', '9no A', '10mo B']);
  await expect(rowOf(page, 'Naula Pintado Kevin').getByText('Falta')).toBeVisible();
  await expect(rowOf(page, 'Quizhpi Ortega Daniela').getByText('Atraso')).toBeVisible();
  await expect(rowOf(page, 'Morales Pinos Ana Lucía').getByText('Cita médica')).toBeVisible();

  const first = (await rowOf(page, 'Naula Pintado Kevin').boundingBox())!;
  const second = (await rowOf(page, 'Quizhpi Ortega Daniela').boundingBox())!;
  expect(first.y).toBeLessThan(second.y);
});

const countCases: [string, unknown[], string][] = [
  ['1 falta', [dayRow(51, 11, 'F', TODAY, 'Naula Pintado Kevin', '8vo A')], '1 falta'],
  ['1 atraso', [dayRow(52, 12, 'AT', TODAY, 'Quizhpi Ortega Daniela', '8vo A')], '1 atraso'],
  [
    '1 falta y 1 atraso',
    [
      dayRow(51, 11, 'F', TODAY, 'Naula Pintado Kevin', '8vo A'),
      dayRow(52, 12, 'AT', TODAY, 'Quizhpi Ortega Daniela', '8vo A'),
    ],
    '1 falta y 1 atraso',
  ],
];

for (const [name, rows, expected] of countCases) {
  test(`R5 c: el conteo de la lista dice "${name}"`, async ({ page, api, loginAs }) => {
    mockScreen(api, { dayAbsences: rows });
    mockNotice(api);
    await go(page, loginAs);

    await expect(todayList(page).getByText(expected, { exact: true })).toBeVisible();
  });
}

test('R5 d: sin faltas del día la lista lo dice', async ({ page, api, loginAs }) => {
  mockScreen(api);
  mockNotice(api);
  await go(page, loginAs);

  await expect(
    todayList(page).getByText(
      'Todavía no hay faltas ni atrasos anotados hoy. Busca un estudiante para anotar el primero.',
    ),
  ).toBeVisible();
});

test('R5 e: una fecha pasada muestra su título y solo sus filas', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    dayAbsences: [
      dayRow(51, 11, 'F', TODAY, 'Naula Pintado Kevin', '8vo A'),
      dayRow(58, 11, 'F', YESTERDAY, 'Naula Pintado Kevin', '8vo A'),
    ],
  });
  mockNotice(api);
  await go(page, loginAs);

  await datePill(page).click();
  await pickDay(page, '7');

  await expect(
    todayList(page).getByRole('heading', { name: 'Anotadas el 7 de diciembre' }),
  ).toBeVisible();
  await expect(todayList(page).getByText('1 falta', { exact: true })).toBeVisible();
  await expect(todayList(page).getByText('Todavía no hay')).toHaveCount(0);
});

test('R5 f/g/h: la fila aparece con los datos del servidor, se va al deshacer y muestra el motivo', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()] });
  mockNotice(api);
  await go(page, loginAs);

  await expect.poll(() => dayCalls(api).length).toBe(1);
  await markAna(page);

  await expect(rowOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();
  await expect(avisarOf(page, 'Morales Pinos Ana Lucía')).toBeVisible();
  expect(dayCalls(api).length).toBe(1);

  await chipOf(page, 'Enfermedad').click();
  await expect(rowOf(page, 'Morales Pinos Ana Lucía').getByText('Enfermedad')).toBeVisible();

  await cardEl(page).getByRole('button', { name: 'Deshacer' }).click();

  await expect(rowOf(page, 'Morales Pinos Ana Lucía')).toHaveCount(0);
  await expect(todayList(page).getByText('Todavía no hay')).toBeVisible();
});

test('R5 i: si falla la lista del día se puede reintentar', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { dayStatus: 500 });
  mockNotice(api);
  await go(page, loginAs);

  await expect(
    todayList(page).getByText('No se pudieron cargar las faltas del día.'),
  ).toBeVisible();
  await todayList(page).getByRole('button', { name: 'Reintentar' }).click();

  await expect.poll(() => dayCalls(api).length).toBe(2);
});

// ---------------------------------------------------------------- R6

test('R6 a/b/c: cada fila muestra su estado de aviso', async ({ page, api, loginAs }) => {
  mockScreen(api, {
    dayAbsences: [
      dayRow(51, 11, 'F', TODAY, 'Naula Pintado Kevin', '8vo A', {
        notifiedAt: '2026-12-08T09:00:00.000Z',
        notifiedByName: 'Ana Pérez',
      }),
      dayRow(52, 12, 'AT', TODAY, 'Quizhpi Ortega Daniela', '8vo A', { whatsappLink: LINK }),
      dayRow(53, 13, 'F', TODAY, 'Ávila Mora Ana', '9no A'),
    ],
  });
  mockNotice(api);
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await expect(rowOf(page, 'Naula Pintado Kevin').getByText('Avisado')).toBeVisible();
  await expect(avisarOf(page, 'Naula Pintado Kevin')).toHaveCount(0);

  await expect(avisarOf(page, 'Quizhpi Ortega Daniela')).toBeVisible();
  await avisarOf(page, 'Quizhpi Ortega Daniela').click();
  await expect.poll(() => notifiedPuts(api).length).toBe(1);
  expect(notifiedPuts(api)[0].body).toEqual({ notified: true });
  expect(await opened.urls()).toHaveLength(1);

  await expect(rowOf(page, 'Ávila Mora Ana').getByText('Sin número')).toBeVisible();
  await expect(avisarOf(page, 'Ávila Mora Ana')).toHaveCount(0);
});

test('R6 d/e/f: el menú de la fila marca o quita el aviso sin abrir el chat', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    dayAbsences: [
      dayRow(51, 11, 'F', TODAY, 'Naula Pintado Kevin', '8vo A'),
      dayRow(52, 12, 'AT', TODAY, 'Quizhpi Ortega Daniela', '8vo A', {
        notifiedAt: '2026-12-08T09:00:00.000Z',
      }),
    ],
  });
  mockNotice(api);
  const opened = await stubWindowOpen(page);
  await go(page, loginAs);

  await menuOf(page, 'Naula Pintado Kevin').click();
  await expect(page.getByRole('menuitem')).toHaveText(['Marcar como avisado']);
  await page.getByRole('menuitem', { name: 'Marcar como avisado' }).click();

  await expect.poll(() => notifiedPuts(api).length).toBe(1);
  expect(notifiedPuts(api)[0].body).toEqual({ notified: true });
  expect(await opened.urls()).toEqual([]);

  await menuOf(page, 'Quizhpi Ortega Daniela').click();
  await expect(page.getByRole('menuitem')).toHaveText(['Quitar avisado']);
  await page.getByRole('menuitem', { name: 'Quitar avisado' }).click();

  await expect.poll(() => notifiedPuts(api).length).toBe(2);
  expect(notifiedPuts(api)[1].body).toEqual({ notified: false });
});

// ---------------------------------------------------------------- R8

const bgOf = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
const fgOf = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).color);

const focusRing = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const style = getComputedStyle(el);
    return {
      width: style.outlineWidth,
      style: style.outlineStyle,
      color: style.outlineColor,
    };
  });

for (const theme of ['light', 'dark'] as const) {
  test(`R8 a/b/c/d: chip, WhatsApp, Avisado y la lista usan los tokens (${theme})`, async ({
    page,
    api,
    loginAs,
  }) => {
    await page.addInitScript((dark) => {
      localStorage.setItem('darkMode', String(dark));
    }, theme === 'dark');
    mockScreen(api, { enrollments: [withGuardian()] });
    mockNotice(api);
    const opened = await stubWindowOpen(page);
    await go(page, loginAs);

    await markAna(page);
    await chipOf(page, 'Enfermedad').click();
    await expect.poll(() => notesPuts(api).length).toBe(1);

    // ds-btn transitions its colours for 120 ms: read them once the pressed state settled.
    await expect
      .poll(() => bgOf(chipOf(page, 'Enfermedad')))
      .toBe(await tokenRgb(page, '--color-acc-soft'));
    await expect
      .poll(() => fgOf(chipOf(page, 'Enfermedad')))
      .toBe(await tokenRgb(page, '--color-acc-ink'));

    const send = cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' });
    await expect.poll(() => bgOf(send)).toBe(await tokenRgb(page, '--color-acc'));
    await expect.poll(() => fgOf(send)).toBe(await tokenRgb(page, '--color-on-acc'));

    await send.click();
    await expect.poll(() => opened.urls()).toHaveLength(1);
    const avisado = cardEl(page).getByText('Avisado');
    await expect(avisado).toBeVisible();
    await expect.poll(() => fgOf(avisado)).toBe(await tokenRgb(page, '--color-good'));

    const surface = await todayList(page)
      .locator('.ds-card')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(surface).toBe(await tokenRgb(page, '--color-card'));
  });
}

test('R8 e: en 1440px la lista del día es la columna de la derecha', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { dayAbsences: DAY });
  mockNotice(api);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await expect(page.getByText('Morales Pinos Ana Lucía').first()).toBeVisible();

  const field = (await searchField(page).boundingBox())!;
  const list = (await todayList(page).boundingBox())!;
  expect(list.x).toBeGreaterThanOrEqual(field.x + field.width);
});

test('R8 f: en 390px la lista va debajo, todo es de 44px y la tarjeta no tapa la última fila', async ({
  page,
  api,
  loginAs,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  mockScreen(api, { enrollments: [withGuardian()], dayAbsences: DAY });
  mockNotice(api);
  await go(page, loginAs);

  await searchField(page).fill('morales');
  await expect(
    page.getByRole('button', { name: 'Anotar falta a Morales Pinos Ana Lucía' }),
  ).toBeVisible();

  const falta = (await page
    .getByRole('button', { name: 'Anotar falta a Morales Pinos Ana Lucía' })
    .boundingBox())!;
  const list = (await todayList(page).boundingBox())!;
  expect(list.y).toBeGreaterThan(falta.y);

  await markAna(page);

  // The card enters with a 120 ms `reg-in` animation. While it runs, the chips are
  // measured through the animated layer and a 44px chip can read 43.99997px, so
  // measure only once the entry animation has finished.
  await expect
    .poll(() => cardEl(page).evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);

  const chips = cardEl(page).locator('.reg-chip');
  const chipBoxes = await chips.evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect();
      return { y: box.y, height: box.height };
    }),
  );
  expect(chipBoxes).toHaveLength(4);
  for (const box of chipBoxes) expect(box.height).toBeGreaterThanOrEqual(44);
  expect(chipBoxes[3].y).toBeGreaterThan(chipBoxes[0].y);

  for (const locator of [
    cardEl(page).getByRole('button', { name: 'Enviar WhatsApp' }),
    cardEl(page).getByRole('button', { name: 'Ahora no' }),
    avisarOf(page, 'Naula Pintado Kevin'),
    menuOf(page, 'Naula Pintado Kevin'),
  ]) {
    expect((await locator.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }

  const noScroll = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(noScroll).toBe(true);

  // The shell scrolls its own content area, not the document.
  await page.evaluate(() => {
    let scroller: HTMLElement | null = document.querySelector('app-absence-register-today');
    while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
      scroller = scroller.parentElement;
    }
    scroller?.scrollTo(0, scroller.scrollHeight);
  });
  const lastRow = (await todayList(page).locator('.reg-row').last().boundingBox())!;
  const cardBox = (await cardEl(page).boundingBox())!;
  expect(lastRow.y + lastRow.height).toBeLessThanOrEqual(cardBox.y);
});

test('R8 g: el foco de teclado se ve en un chip, en Avisar y en el menú de la fila', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { enrollments: [withGuardian()], dayAbsences: DAY });
  mockNotice(api);
  await go(page, loginAs);

  await markAna(page);
  await motivoField(page).focus();
  await page.keyboard.press('Tab');
  await expect(chipOf(page, 'Cita médica')).toBeFocused();
  expect(await focusRing(page)).toEqual({
    width: '3px',
    style: 'solid',
    color: await tokenRgb(page, '--color-acc'),
  });

  await avisarOf(page, 'Naula Pintado Kevin').focus();
  expect(await focusRing(page)).toEqual({
    width: '3px',
    style: 'solid',
    color: await tokenRgb(page, '--color-acc'),
  });

  await page.keyboard.press('Tab');
  await expect(menuOf(page, 'Naula Pintado Kevin')).toBeFocused();
  expect(await focusRing(page)).toEqual({
    width: '3px',
    style: 'solid',
    color: await tokenRgb(page, '--color-acc'),
  });
});

// ------------------------------------------------- Lista del curso (feature 127)

test('Roster P1 a: ?tab=listado&course= filtra Listado y elegir curso en la lista no cambia filtro ni URL', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster' });
  await go(page, loginAs, '/inspectors/absences?tab=listado&course=1');

  const filterCourse = page.locator('.filter-bar').getByRole('combobox', { name: 'Curso' });
  await expect(filterCourse).toHaveText(/5° A/);

  await page.getByRole('tab', { name: 'Registrar' }).click();
  // Scoped to the panel: right after the tab change the hidden Listado filter is still
  // in the accessibility tree, and an unscoped combobox resolves to it under load.
  await page
    .locator('app-absence-register-roster')
    .getByRole('combobox', { name: 'Curso' })
    .click();
  await page.getByRole('option', { name: '5° B' }).click();
  await expect
    .poll(() => callsOf(api, 'GET', /^\/api\/enrollments\?course_id=2&/).length)
    .toBeGreaterThan(0);

  await page.getByRole('tab', { name: 'Listado' }).click();
  await expect(filterCourse).toHaveText(/5° A/);
  expect(new URL(page.url()).searchParams.get('course')).toBe('1');
});

test('Roster R1 a: el curso recordado se preselecciona y se piden sus estudiantes', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1 });
  await go(page, loginAs);

  await expect(page.getByRole('combobox', { name: 'Curso' })).toHaveText(/5° A/);
  await expect
    .poll(() => callsOf(api, 'GET', /^\/api\/enrollments\?course_id=1&/).length)
    .toBeGreaterThan(0);
  expect(callsOf(api, 'PUT', /^\/api\/auth\/me\/preferences/).length).toBe(0);
});

for (const [name, courseId] of [
  ['sin curso recordado', null],
  ['un curso que ya no está en la lista', 99],
]) {
  test(`Roster R1 b: ${name}, no se elige curso ni se piden sus estudiantes`, async ({
    page,
    api,
    loginAs,
  }) => {
    mockScreen(api, { mode: 'roster', courseId });
    await go(page, loginAs);

    await expect(page.getByText('Elige un curso para ver su lista.')).toBeVisible();
    expect(callsOf(api, 'GET', /^\/api\/enrollments\?course_id=/).length).toBe(0);
  });
}

test('Roster R1 c: elegir un curso lo recuerda con un PUT y carga su lista', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster' });
  await go(page, loginAs);

  await page.getByRole('combobox', { name: 'Curso' }).click();
  await page.getByRole('option', { name: '5° B' }).click();

  const puts = () => callsOf(api, 'PUT', /^\/api\/auth\/me\/preferences/);
  await expect.poll(() => puts().length).toBe(1);
  expect(puts()[0].body).toEqual({ absenceRegisterCourseId: 2 });
  await expect
    .poll(() => callsOf(api, 'GET', /^\/api\/enrollments\?course_id=2&/).length)
    .toBeGreaterThan(0);
  await expect(page.getByText('Elige un curso para ver su lista.')).toHaveCount(0);
});

test('Roster R1 d: si el PUT falla, se avisa y el curso se mantiene', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { mode: 'roster' });
  api.on('PUT', '/api/auth/me/preferences', { error: 'x' }, 500);
  await go(page, loginAs);

  await page.getByRole('combobox', { name: 'Curso' }).click();
  await page.getByRole('option', { name: '5° B' }).click();

  await expect(
    page.getByText('No se pudo recordar el curso. Se usará solo en esta visita.'),
  ).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Curso' })).toHaveText(/5° B/);
});

// ---------------------------------- T4/T5: fecha, marcas del día, buscador y barra

const rosterPanel = (page: Page) => page.locator('app-absence-register-roster');
const rosterPill = (page: Page) => rosterPanel(page).getByRole('button', { name: 'Fecha' });
const rosterRows = (page: Page) => rosterPanel(page).locator('.reg-row');
const rosterSearch = (page: Page) =>
  rosterPanel(page).getByRole('textbox', { name: 'Buscar en la lista del curso' });
const rosterCourse = (page: Page) => rosterPanel(page).getByRole('combobox', { name: 'Curso' });
const groupOf = (page: Page, name: string) =>
  rosterPanel(page).getByRole('group', { name: `Asistencia de ${name}` });
const markOf = (page: Page, name: string, option: string) =>
  groupOf(page, name).getByRole('button', { name: option });
const unsavedBar = (page: Page) => rosterPanel(page).locator('.reg-bar');

const rosterStudent = (id: number, fullName: string, rosterNumber: number | null = id) => ({
  ...student(id, fullName, '5° A', 1),
  rosterNumber,
});

// The order of the response is not the localeCompare('es') one: ALVAREZ, NARANJO,
// ZAMBRANO, ÁLVAREZ and ÑAUTA come in that order, and the last row has no number.
const ROSTER_14 = [
  rosterStudent(1, 'Alvarez Mora Luis', 2),
  rosterStudent(2, 'Naranjo Peña Carla', 3),
  rosterStudent(3, 'Zambrano Ruiz Ana', 1),
  rosterStudent(4, 'Álvarez Moya Luis', 4),
  rosterStudent(5, 'Ñauta Pilca Pedro', 5),
  rosterStudent(6, 'Morales Pinos Ana Lucía', 6),
  rosterStudent(7, 'Morocho Tacuri Jhon', 7),
  rosterStudent(8, 'Cevallos Ríos María', 8),
  rosterStudent(9, 'Paredes Taco Diego', 9),
  rosterStudent(10, 'Quizhpe Morocho Ana', 10),
  rosterStudent(11, 'Salazar Tito Kevin', 11),
  rosterStudent(12, 'Vera Olmedo Sofía', 12),
  rosterStudent(13, 'Gómez Lara Ruth', 13),
  rosterStudent(14, 'Pintado Naula Kevin', null),
];

const rosterDay = (api: MockApi, rows: unknown[]): void => {
  api.on('GET', /^\/api\/absences\?course_id=/, (_route, url) =>
    (rows as { date: string }[]).filter((row) => row.date === url.searchParams.get('date_from')),
  );
};

// Holds every answer of the day's absences until the gate of its course|date is released.
const holdRosterDay = (api: MockApi, rowsFor: (key: string) => unknown[]) => {
  const gates = new Map<string, () => void>();
  api.on('GET', /^\/api\/absences\?course_id=/, async (_route, url) => {
    const key = `${url.searchParams.get('course_id')}|${url.searchParams.get('date_from')}`;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    gates.set(key, release);
    await gate;
    return rowsFor(key);
  });
  return gates;
};

test('Roster R2 a: la fecha del panel es hoy por defecto', async ({ page, api, loginAs }) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);

  await expect(rosterPill(page)).toContainText('Hoy, martes 8 de diciembre');
});

test('Roster R2 b: los días posteriores a hoy no se pueden elegir', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);

  await rosterPill(page).click();
  const day9 = page
    .getByText('9', { exact: true })
    .locator('xpath=ancestor-or-self::*[@aria-disabled="true"][1]');
  await expect(day9).toHaveCount(1);
  await day9.click({ force: true });

  await expect(rosterPill(page)).toContainText('Hoy, martes 8 de diciembre');
  expect(callsOf(api, 'GET', /^\/api\/absences\?course_id=1&date_from=2026-12-08/).length).toBe(1);
});

test('Roster R2 c: otra fecha pasada pide las faltas de ese día y las filas lo reflejan', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  rosterDay(api, [absenceRow(50, 7, 'AT', YESTERDAY, 'Morocho Tacuri Jhon', '5° A')]);
  await go(page, loginAs);

  await expect(markOf(page, 'Morocho Tacuri Jhon', 'Falta')).toBeVisible();

  await rosterPill(page).click();
  await pickDay(page, '7');

  await expect(rosterPill(page)).toContainText('Lunes 7 de diciembre');
  await expect
    .poll(
      () =>
        callsOf(
          api,
          'GET',
          /^\/api\/absences\?course_id=1&date_from=2026-12-07&date_to=2026-12-07$/,
        ).length,
    )
    .toBe(1);
  await expect(rosterPanel(page).getByText('Atraso anotado el 7 de diciembre')).toBeVisible();
  await expect(groupOf(page, 'Morocho Tacuri Jhon')).toHaveCount(0);
});

test('Roster R3 a: 14 filas en el orden de la respuesta, con su número y Presente marcado', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);

  await expect(rosterPanel(page).locator('.reg-count')).toHaveText(
    '14 estudiantes. Todos cuentan como presentes hasta que marques otra cosa.',
  );
  await expect(rosterRows(page)).toHaveCount(14);
  const names = ROSTER_14.map((row) => row.fullName);
  expect(await rosterRows(page).locator('.reg-name').allTextContents()).toEqual(names);
  expect([...names].sort((a, b) => a.localeCompare(b, 'es'))).not.toEqual(names);
  expect(await rosterRows(page).locator('.reg-num').allTextContents()).toEqual(
    ROSTER_14.map((row) => (row.rosterNumber === null ? '' : String(row.rosterNumber))),
  );
  for (const name of names) {
    await expect(markOf(page, name, 'Presente')).toHaveAttribute('aria-pressed', 'true');
    await expect(markOf(page, name, 'Falta')).toHaveAttribute('aria-pressed', 'false');
    await expect(markOf(page, name, 'Atraso')).toHaveAttribute('aria-pressed', 'false');
  }
});

test('Roster R3 b: Falta, Atraso y Presente dejan una sola opción marcada', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);

  const presente = markOf(page, 'Alvarez Mora Luis', 'Presente');
  const falta = markOf(page, 'Alvarez Mora Luis', 'Falta');
  const atraso = markOf(page, 'Alvarez Mora Luis', 'Atraso');

  await falta.click();
  await expect(falta).toHaveAttribute('aria-pressed', 'true');
  await expect(presente).toHaveAttribute('aria-pressed', 'false');
  await expect(atraso).toHaveAttribute('aria-pressed', 'false');

  await atraso.click();
  await expect(atraso).toHaveAttribute('aria-pressed', 'true');
  await expect(falta).toHaveAttribute('aria-pressed', 'false');
  await expect(presente).toHaveAttribute('aria-pressed', 'false');

  await presente.click();
  await expect(presente).toHaveAttribute('aria-pressed', 'true');
  await expect(falta).toHaveAttribute('aria-pressed', 'false');
  await expect(atraso).toHaveAttribute('aria-pressed', 'false');
});

test('Roster R3 c: un estudiante ya anotado ese día muestra el tipo y no los botones', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  rosterDay(api, [
    absenceRow(60, 6, 'F', TODAY, 'Morales Pinos Ana Lucía', '5° A'),
    absenceRow(61, 7, 'AT', TODAY, 'Morocho Tacuri Jhon', '5° A'),
  ]);
  await go(page, loginAs);

  await expect(rosterPanel(page).getByText('Falta anotada hoy')).toBeVisible();
  await expect(rosterPanel(page).getByText('Atraso anotado hoy')).toBeVisible();
  await expect(groupOf(page, 'Morales Pinos Ana Lucía')).toHaveCount(0);
  await expect(groupOf(page, 'Morocho Tacuri Jhon')).toHaveCount(0);
  await expect(rosterRows(page)).toHaveCount(14);
});

test('Roster R3 d: con el día pendiente los botones se deshabilitan y una respuesta tardía de otro curso no cambia nada', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  const gates = holdRosterDay(api, (key) =>
    key.startsWith('1|') ? [absenceRow(70, 6, 'F', TODAY, 'Morales Pinos Ana Lucía', '5° A')] : [],
  );
  await go(page, loginAs);

  const falta = markOf(page, 'Morales Pinos Ana Lucía', 'Falta');
  await expect.poll(() => gates.has(`1|${TODAY}`)).toBe(true);
  await expect(falta).toBeDisabled();

  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();
  await expect.poll(() => gates.has(`2|${TODAY}`)).toBe(true);
  await expect(falta).toBeDisabled();

  gates.get(`2|${TODAY}`)?.();
  await expect(falta).toBeEnabled();

  // The answer of the previous course arrives late: it must change nothing.
  gates.get(`1|${TODAY}`)?.();
  await expect(rosterPanel(page).locator('.ds-type-mark')).toHaveCount(0);
  await expect(falta).toBeEnabled();
});

test('Roster R3 d: una respuesta tardía de otra fecha no cambia nada', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  const gates = holdRosterDay(api, (key) =>
    key.endsWith(TODAY) ? [absenceRow(71, 6, 'F', TODAY, 'Morales Pinos Ana Lucía', '5° A')] : [],
  );
  await go(page, loginAs);

  const falta = markOf(page, 'Morales Pinos Ana Lucía', 'Falta');
  await expect.poll(() => gates.has(`1|${TODAY}`)).toBe(true);
  await expect(falta).toBeDisabled();

  await rosterPill(page).click();
  await pickDay(page, '7');
  await expect.poll(() => gates.has(`1|${YESTERDAY}`)).toBe(true);
  await expect(falta).toBeDisabled();

  gates.get(`1|${YESTERDAY}`)?.();
  await expect(falta).toBeEnabled();

  // The answer of the previous date arrives late: it must change nothing.
  gates.get(`1|${TODAY}`)?.();
  await expect(rosterPanel(page).locator('.ds-type-mark')).toHaveCount(0);
  await expect(falta).toBeEnabled();
});

test('Roster R3 e: si fallan las faltas del día, se avisa y todas las filas se pueden marcar', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  api.on('GET', /^\/api\/absences\?course_id=/, { error: 'Sin acceso a las faltas' }, 500);
  await go(page, loginAs);

  await expect(page.locator('.app-toast-panel').getByText('Sin acceso a las faltas')).toBeVisible();
  const falta = markOf(page, 'Alvarez Mora Luis', 'Falta');
  await expect(falta).toBeEnabled();
  await falta.click();
  await expect(falta).toHaveAttribute('aria-pressed', 'true');

  // Without a server text, the generic one.
  api.on('GET', /^\/api\/absences\?course_id=/, {}, 500);
  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();
  // The mark above is unsaved, so the course change asks first (R6); discarding lets it through.
  await discardDialog(page).getByRole('button', { name: 'Descartar' }).click();

  await expect(
    page.locator('.app-toast-panel').getByText('No se pudieron cargar las faltas del día'),
  ).toBeVisible();
  await expect(markOf(page, 'Morocho Tacuri Jhon', 'Atraso')).toBeEnabled();
});

test('Roster R4 a: buscar en la lista filtra las filas y conserva las marcas ocultas', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);

  await markOf(page, 'Alvarez Mora Luis', 'Falta').click();
  await rosterSearch(page).fill('mor tac');

  await expect(rosterRows(page)).toHaveCount(1);
  await expect(rosterRows(page).locator('.reg-name')).toHaveText('Morocho Tacuri Jhon');
  await expect(rosterPanel(page).locator('.reg-count')).toHaveText('1 de 14');

  await rosterSearch(page).fill('');
  await expect(rosterRows(page)).toHaveCount(14);
  await expect(markOf(page, 'Alvarez Mora Luis', 'Falta')).toHaveAttribute('aria-pressed', 'true');
});

test('Roster R4 b: sin coincidencias lo dice', async ({ page, api, loginAs }) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);

  await rosterSearch(page).fill('zzz');

  await expect(rosterRows(page)).toHaveCount(0);
  await expect(rosterPanel(page).getByText('Ningún estudiante coincide con "zzz"')).toBeVisible();
});

test('Roster R5 a: la barra cuenta las marcas sin guardar', async ({ page, api, loginAs }) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);

  await expect(unsavedBar(page)).toHaveCount(0);

  await markOf(page, 'Alvarez Mora Luis', 'Falta').click();
  await expect(unsavedBar(page)).toContainText('1 falta sin guardar');
  await expect(unsavedBar(page).getByRole('button', { name: 'Descartar' })).toBeVisible();

  await markOf(page, 'Naranjo Peña Carla', 'Falta').click();
  await markOf(page, 'Zambrano Ruiz Ana', 'Atraso').click();
  await expect(unsavedBar(page)).toContainText('2 faltas y 1 atraso sin guardar');

  await markOf(page, 'Alvarez Mora Luis', 'Presente').click();
  await markOf(page, 'Naranjo Peña Carla', 'Presente').click();
  await expect(unsavedBar(page)).toContainText('1 atraso sin guardar');

  await markOf(page, 'Zambrano Ruiz Ana', 'Presente').click();
  await expect(unsavedBar(page)).toHaveCount(0);
});

const discardDialog = (page: Page) => page.getByRole('dialog');
const barDiscard = (page: Page) => unsavedBar(page).getByRole('button', { name: 'Descartar' });

// Two faltas and one atraso: the R6 a message reads "2 faltas y 1 atraso sin guardar".
const markThree = async (page: Page) => {
  await markOf(page, 'Alvarez Mora Luis', 'Falta').click();
  await markOf(page, 'Naranjo Peña Carla', 'Falta').click();
  await markOf(page, 'Zambrano Ruiz Ana', 'Atraso').click();
  await expect(unsavedBar(page)).toContainText('2 faltas y 1 atraso sin guardar');
};

const dataCalls = (api: MockApi) => ({
  posts: callsOf(api, 'POST', /^\/api\/absences/).length,
  puts: callsOf(api, 'PUT', /^\/api\/auth\/me\/preferences/).length,
  deletes: callsOf(api, 'DELETE', /^\/api\/absences/).length,
  days: callsOf(api, 'GET', /^\/api\/absences\?course_id=/).length,
  enrollments: callsOf(api, 'GET', /^\/api\/enrollments/).length,
});

test('Roster R5 b: Descartar y "Seguir marcando" conserva las marcas y la barra', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);
  const before = dataCalls(api);

  await barDiscard(page).click();

  await expect(discardDialog(page)).toContainText('¿Descartar las marcas sin guardar?');
  await expect(discardDialog(page)).toContainText(
    'Tienes 2 faltas y 1 atraso sin guardar en 5° A.',
  );
  await discardDialog(page).getByRole('button', { name: 'Seguir marcando' }).click();

  await expect(discardDialog(page)).toHaveCount(0);
  await expect(unsavedBar(page)).toContainText('2 faltas y 1 atraso sin guardar');
  await expect(markOf(page, 'Alvarez Mora Luis', 'Falta')).toHaveAttribute('aria-pressed', 'true');
  await expect(markOf(page, 'Naranjo Peña Carla', 'Falta')).toHaveAttribute('aria-pressed', 'true');
  await expect(markOf(page, 'Zambrano Ruiz Ana', 'Atraso')).toHaveAttribute('aria-pressed', 'true');
  expect(dataCalls(api)).toEqual(before);
});

test('Roster R5 c: Descartar y "Descartar" deja todo en Presente y no envía peticiones', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);
  const before = dataCalls(api);

  await barDiscard(page).click();
  await discardDialog(page).getByRole('button', { name: 'Descartar' }).click();

  await expect(discardDialog(page)).toHaveCount(0);
  await expect(unsavedBar(page)).toHaveCount(0);
  await expect(rosterPanel(page).locator('.reg-mark--p')).toHaveCount(14);
  await page.waitForTimeout(300);
  expect(dataCalls(api)).toEqual(before);
});

test('Roster R6 a: cambiar de curso con marcas abre la confirmación', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);

  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();

  await expect(discardDialog(page)).toContainText('¿Descartar las marcas sin guardar?');
  await expect(discardDialog(page)).toContainText(
    'Tienes 2 faltas y 1 atraso sin guardar en 5° A.',
  );
  await expect(discardDialog(page).getByRole('button', { name: 'Seguir marcando' })).toBeVisible();
  await expect(discardDialog(page).getByRole('button', { name: 'Descartar' })).toBeVisible();
});

test('Roster R6 b: "Seguir marcando" devuelve el curso anterior y no envía nada', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);
  const before = dataCalls(api);

  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();
  await discardDialog(page).getByRole('button', { name: 'Seguir marcando' }).click();

  await expect(discardDialog(page)).toHaveCount(0);
  await expect(rosterCourse(page)).toHaveText(/5° A/);
  await expect(unsavedBar(page)).toContainText('2 faltas y 1 atraso sin guardar');
  await expect(markOf(page, 'Alvarez Mora Luis', 'Falta')).toHaveAttribute('aria-pressed', 'true');
  expect(dataCalls(api)).toEqual(before);
});

test('Roster R6 b: cerrar el diálogo con Escape equivale a "Seguir marcando"', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);
  const before = dataCalls(api);

  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();
  await expect(discardDialog(page)).toBeVisible();
  await page.keyboard.press('Escape');

  await expect(discardDialog(page)).toHaveCount(0);
  await expect(rosterCourse(page)).toHaveText(/5° A/);
  await expect(unsavedBar(page)).toContainText('2 faltas y 1 atraso sin guardar');
  expect(dataCalls(api)).toEqual(before);
});

test('Roster R6 c: "Descartar" cambia de curso, lo recuerda y carga su lista sin marcas', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);
  await rosterSearch(page).fill('mor');
  await expect(rosterSearch(page)).toHaveValue('mor');

  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();
  await discardDialog(page).getByRole('button', { name: 'Descartar' }).click();

  await expect(rosterCourse(page)).toHaveText(/5° B/);
  await expect(rosterSearch(page)).toHaveValue('');
  const puts = () => callsOf(api, 'PUT', /^\/api\/auth\/me\/preferences/);
  await expect.poll(() => puts().length).toBe(1);
  expect(puts()[0].body).toEqual({ absenceRegisterCourseId: 2 });
  await expect
    .poll(() => callsOf(api, 'GET', /^\/api\/enrollments\?course_id=2&/).length)
    .toBeGreaterThan(0);

  await expect(rosterRows(page)).toHaveCount(14);
  await expect(unsavedBar(page)).toHaveCount(0);
  await expect(rosterPanel(page).locator('.reg-mark--p')).toHaveCount(14);
});

test('Roster R6 d: cambiar de modo con marcas, "Seguir marcando" conserva Lista del curso', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);
  const before = dataCalls(api);

  await modeOption(page, 'Buscar estudiante').click();

  await expect(discardDialog(page)).toContainText('¿Descartar las marcas sin guardar?');
  await expect(discardDialog(page)).toContainText(
    'Tienes 2 faltas y 1 atraso sin guardar en 5° A.',
  );
  await discardDialog(page).getByRole('button', { name: 'Seguir marcando' }).click();

  await expect(discardDialog(page)).toHaveCount(0);
  await expect(modeOption(page, 'Lista del curso')).toHaveAttribute('aria-checked', 'true');
  await expect(rosterPanel(page)).toBeVisible();
  await expect(unsavedBar(page)).toContainText('2 faltas y 1 atraso sin guardar');
  expect(dataCalls(api)).toEqual(before);
});

test('Roster R6 d: cambiar de modo con marcas, "Descartar" cambia y envía el PUT', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);

  await modeOption(page, 'Buscar estudiante').click();
  await discardDialog(page).getByRole('button', { name: 'Descartar' }).click();

  const puts = () => callsOf(api, 'PUT', /^\/api\/auth\/me\/preferences/);
  await expect.poll(() => puts().length).toBe(1);
  expect(puts()[0].body).toEqual({ absenceRegisterMode: 'search' });
  await expect(modeOption(page, 'Buscar estudiante')).toHaveAttribute('aria-checked', 'true');
  await expect(rosterPanel(page)).toHaveCount(0);
  await expect(searchField(page)).toBeVisible();
});

test('Roster R6 e: cambiar la fecha con marcas abre la confirmación y "Seguir marcando" la conserva', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);
  const before = dataCalls(api);

  await rosterPill(page).click();
  await pickDay(page, '7');

  await expect(discardDialog(page)).toContainText('¿Descartar las marcas sin guardar?');
  await discardDialog(page).getByRole('button', { name: 'Seguir marcando' }).click();

  await expect(discardDialog(page)).toHaveCount(0);
  await expect(rosterPill(page)).toContainText('Hoy, martes 8 de diciembre');
  await expect(unsavedBar(page)).toContainText('2 faltas y 1 atraso sin guardar');

  // The calendar still has the previous day selected (the datepicker input was put
  // back), and picking the same day again asks again.
  await rosterPill(page).click();
  await expect(page.locator('.mat-calendar')).toBeVisible();
  await expect(page.locator('.mat-calendar .mat-calendar-body-selected')).toHaveText('8');
  await pickDay(page, '7');
  await expect(discardDialog(page)).toContainText('¿Descartar las marcas sin guardar?');
  await discardDialog(page).getByRole('button', { name: 'Seguir marcando' }).click();
  await expect(discardDialog(page)).toHaveCount(0);
  expect(dataCalls(api)).toEqual(before);
});

test('Roster R6 e: "Descartar" en un cambio de fecha cambia la fecha y descarta las marcas', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);

  await rosterPill(page).click();
  await pickDay(page, '7');
  await discardDialog(page).getByRole('button', { name: 'Descartar' }).click();

  await expect(discardDialog(page)).toHaveCount(0);
  await expect(rosterPill(page)).toContainText('Lunes 7 de diciembre');
  await expect(unsavedBar(page)).toHaveCount(0);
});

test('Roster R6 e: sin marcas, cambiar curso, fecha y modo no abre ninguna confirmación', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);

  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();
  await expect(rosterCourse(page)).toHaveText(/5° B/);
  await expect(discardDialog(page)).toHaveCount(0);

  await rosterPill(page).click();
  await pickDay(page, '7');
  await expect(rosterPill(page)).toContainText('Lunes 7 de diciembre');
  await expect(discardDialog(page)).toHaveCount(0);

  await modeOption(page, 'Buscar estudiante').click();
  await expect(searchField(page)).toBeVisible();
  await expect(discardDialog(page)).toHaveCount(0);
});

// ------------------------------------- Ronda 2: barra fija, marca en móvil y respuestas tardías

const ROSTER_B = [
  { ...student(101, 'Bermúdez Ortiz Elena', '5° B', 2), rosterNumber: 1 },
  { ...student(102, 'Cárdenas Ruiz Pablo', '5° B', 2), rosterNumber: 2 },
  { ...student(103, 'Delgado Vivas Sara', '5° B', 2), rosterNumber: 3 },
];
const ROSTER_B_NAMES = ROSTER_B.map((row) => row.fullName);

// Holds every answer of GET /api/enrollments until the gate of its course is released.
const holdRosterEnrollments = (
  api: MockApi,
  answer: (courseId: string) => { status: number; body: unknown },
) => {
  const gates = new Map<string, () => void>();
  api.on('GET', /^\/api\/enrollments\?course_id=/, async (route, url) => {
    const key = url.searchParams.get('course_id') ?? '';
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    gates.set(key, release);
    await gate;
    const { status, body } = answer(key);
    // The handler answers the route itself, so the rule's status does not apply.
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return gates;
};

for (const [label, size] of [
  ['escritorio', { width: 1440, height: 900 }],
  ['390px', { width: 390, height: 844 }],
] as const) {
  test(`Roster R5 a: la barra queda dentro del viewport con la primera fila marcada y la página arriba (${label})`, async ({
    page,
    api,
    loginAs,
  }) => {
    mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
    await page.setViewportSize(size);
    await go(page, loginAs);

    await markOf(page, 'Alvarez Mora Luis', 'Falta').click();
    const bar = unsavedBar(page);
    await expect(bar).toContainText('1 falta sin guardar');
    // The page is at the top and 14 rows are below: the bar must not wait for the end of the list.
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      for (const el of document.querySelectorAll('*')) {
        if (el.scrollTop > 0) el.scrollTop = 0;
      }
    });

    const box = await bar.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
  });
}

test('Roster R3 c: en 390px la marca ocupa una línea y su cuadro de color se ve', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  rosterDay(api, [absenceRow(60, 6, 'F', TODAY, 'Morales Pinos Ana Lucía', '5° A')]);
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, loginAs);

  const mark = rosterPanel(page).locator('.ds-type-mark');
  await expect(mark).toHaveCount(1);
  const box = await mark.boundingBox();
  expect(box).not.toBeNull();
  // One line of 14px text, not the three lines the 36px number column used to force.
  expect(box!.height).toBeLessThan(32);

  const square = await mark.evaluate((el) => {
    const before = getComputedStyle(el, '::before');
    return {
      width: parseFloat(before.width) || parseFloat(before.inlineSize) || 0,
      height: parseFloat(before.height) || parseFloat(before.blockSize) || 0,
      background: before.backgroundColor,
    };
  });
  expect(square.width).toBeGreaterThanOrEqual(8);
  expect(square.height).toBeGreaterThanOrEqual(8);
  expect(square.background).not.toBe('rgba(0, 0, 0, 0)');
});

test('Roster R3 d: una respuesta tardía de los estudiantes de otro curso no cambia nada', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  const gates = holdRosterEnrollments(api, (courseId) => ({
    status: 200,
    body: courseId === '1' ? ROSTER_14 : ROSTER_B,
  }));
  await go(page, loginAs);

  await expect.poll(() => gates.has('1')).toBe(true);

  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();
  await expect.poll(() => gates.has('2')).toBe(true);
  gates.get('2')?.();

  await expect(rosterRows(page)).toHaveCount(ROSTER_B.length);
  expect(await rosterRows(page).locator('.reg-name').allTextContents()).toEqual(ROSTER_B_NAMES);

  // The answer of the previous course arrives late: the rows must stay those of 5° B.
  gates.get('1')?.();
  await page.waitForTimeout(300);
  expect(await rosterRows(page).locator('.reg-name').allTextContents()).toEqual(ROSTER_B_NAMES);
  await expect(rosterPanel(page).getByText('Alvarez Mora Luis')).toHaveCount(0);
});

test('Roster R3 d: un error tardío de los estudiantes de otro curso no se muestra', async ({
  page,
  api,
  loginAs,
  consoleErrors,
}) => {
  consoleErrors.allow(/500 \(Internal Server Error\)/);
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  const gates = holdRosterEnrollments(api, (courseId) =>
    courseId === '1'
      ? { status: 500, body: { error: 'Sin acceso a los estudiantes' } }
      : { status: 200, body: ROSTER_B },
  );
  await go(page, loginAs);

  await expect.poll(() => gates.has('1')).toBe(true);

  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();
  await expect.poll(() => gates.has('2')).toBe(true);
  gates.get('2')?.();

  await expect(rosterRows(page)).toHaveCount(ROSTER_B.length);

  // The failure of the previous course arrives late: no error block, same rows.
  gates.get('1')?.();
  await page.waitForTimeout(300);
  await expect(rosterPanel(page).getByText('No se pudo cargar la lista del curso.')).toHaveCount(0);
  expect(await rosterRows(page).locator('.reg-name').allTextContents()).toEqual(ROSTER_B_NAMES);
});

test('Roster R3 f: un curso sin estudiantes no dice que ninguno coincide', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: [] });
  await go(page, loginAs);

  await expect(rosterPanel(page).locator('.reg-count')).toContainText('0 estudiantes.');
  await expect(rosterRows(page)).toHaveCount(0);
  await expect(rosterPanel(page).getByText('Ningún estudiante coincide')).toHaveCount(0);
});

// A key press that reaches a control behind the modal dialog, the way a second change
// that arrives while the confirmation is still opening does.
const pressKeyOn = (target: Locator, key: string, keyCode: number) =>
  target.evaluate(
    (el, { key, keyCode }) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      Object.defineProperty(event, 'keyCode', { get: () => keyCode });
      el.dispatchEvent(event);
    },
    { key, keyCode },
  );

test('Roster R6 f: un cambio de curso con el diálogo de la fecha abierto no abre otro diálogo', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);
  const before = dataCalls(api);

  await rosterPill(page).click();
  await pickDay(page, '7');
  await expect(discardDialog(page)).toHaveCount(1);

  // Behind the modal the panel is aria-hidden, so the controls are reached by selector.
  const select = rosterPanel(page).locator('mat-select');
  await pressKeyOn(select, 'ArrowDown', 40);

  await expect(discardDialog(page)).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(discardDialog(page)).toHaveCount(1);
  await expect(select).toHaveText(/5° A/);

  await discardDialog(page).getByRole('button', { name: 'Seguir marcando' }).click();

  await expect(discardDialog(page)).toHaveCount(0);
  await expect(rosterPill(page)).toContainText('Hoy, martes 8 de diciembre');
  await expect(rosterCourse(page)).toHaveText(/5° A/);
  await expect(unsavedBar(page)).toContainText('2 faltas y 1 atraso sin guardar');
  expect(dataCalls(api)).toEqual(before);
});

test('Roster R6 f: un cambio de modo con el diálogo del curso abierto no desincroniza el selector', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);
  const before = dataCalls(api);

  await rosterCourse(page).click();
  await page.getByRole('option', { name: '5° B' }).click();
  await expect(discardDialog(page)).toHaveCount(1);

  // Behind the modal the panel is aria-hidden, so the controls are reached by selector.
  const rosterOption = page.locator('.reg-mode .ds-segmented__option').nth(1);
  await pressKeyOn(rosterOption, 'ArrowDown', 40);

  await expect(discardDialog(page)).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(discardDialog(page)).toHaveCount(1);
  await expect(rosterOption).toHaveAttribute('aria-checked', 'true');

  await discardDialog(page).getByRole('button', { name: 'Seguir marcando' }).click();

  await expect(discardDialog(page)).toHaveCount(0);
  await expect(modeOption(page, 'Lista del curso')).toHaveAttribute('aria-checked', 'true');
  await expect(rosterPanel(page)).toBeVisible();
  await expect(rosterCourse(page)).toHaveText(/5° A/);
  await expect(unsavedBar(page)).toContainText('2 faltas y 1 atraso sin guardar');
  expect(dataCalls(api)).toEqual(before);
});

const rosterCard = (page: Page) => rosterPanel(page).locator('.reg-card');

const scrollPageTop = async (page: Page) => {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    const shell = document.querySelector('.shell-content');
    if (shell) shell.scrollTop = 0;
  });
};

const expectBarMatchesCard = async (page: Page, width: number, height: number) => {
  const card = await rosterCard(page).boundingBox();
  const bar = await unsavedBar(page).boundingBox();
  expect(card).not.toBeNull();
  expect(bar).not.toBeNull();
  expect(Math.abs(bar!.x - card!.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(bar!.x + bar!.width - (card!.x + card!.width))).toBeLessThanOrEqual(2);
  expect(bar!.y).toBeGreaterThanOrEqual(0);
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(height);
  expect(bar!.x).toBeGreaterThanOrEqual(0);
  expect(bar!.x + bar!.width).toBeLessThanOrEqual(width);
};

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [768, 900],
] as const) {
  test(`Roster R5 a: la barra comparte los bordes de la tarjeta a ${width}px`, async ({
    page,
    api,
    loginAs,
  }) => {
    mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
    await page.setViewportSize({ width, height });
    await go(page, loginAs);

    await markOf(page, 'Alvarez Mora Luis', 'Falta').click();
    await expect(unsavedBar(page)).toContainText('1 falta sin guardar');
    await scrollPageTop(page);

    await expectBarMatchesCard(page, width, height);
  });
}

test('Roster R5 a: con el menú lateral contraído la barra comparte los bordes de la tarjeta', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(page, loginAs);

  await page.getByRole('button', { name: 'Contraer menú' }).click();
  await expect(page.locator('.shell-rail')).toHaveClass(/collapsed/);
  await page.waitForFunction(() => {
    const rail = document.querySelector('.shell-rail');
    return !!rail && rail.getBoundingClientRect().width <= 81;
  });

  await markOf(page, 'Alvarez Mora Luis', 'Falta').click();
  await expect(unsavedBar(page)).toContainText('1 falta sin guardar');
  await scrollPageTop(page);

  await expectBarMatchesCard(page, 1440, 900);
});

test('Roster R5 a: a 1920 modo, Curso, fecha y aviso comparten el centro vertical', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await go(page, loginAs);

  const boxes = await Promise.all([
    page.locator('.reg-mode app-segmented').boundingBox(),
    rosterCourse(page).boundingBox(),
    rosterPill(page).boundingBox(),
    rosterPanel(page).locator('.reg-hint').boundingBox(),
  ]);
  for (const box of boxes) expect(box).not.toBeNull();
  const centers = boxes.map((box) => box!.y + box!.height / 2);
  for (const center of centers) {
    expect(Math.abs(center - centers[0])).toBeLessThanOrEqual(2);
  }
});

test('Roster R5 a: la animación de pestañas no se pinta fuera del panel', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await expect(rosterRows(page)).toHaveCount(14);
  await expect(page.locator('.mat-mdc-tab-group').first()).toHaveCSS('overflow-x', 'clip');
  await expect(page.locator('.mat-mdc-tab-body-active').first()).toHaveCSS('overflow-x', 'clip');
});

test('Roster R6 g: el selector de modo conserva su posición al cambiar de modo a 1440', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'search' });
  await go(page, loginAs);

  const selector = page.locator('.reg-mode app-segmented');
  const before = await selector.boundingBox();

  await modeOption(page, 'Lista del curso').click();
  await expect(rosterPanel(page)).toBeVisible();
  const after = await selector.boundingBox();

  expect(before).not.toBeNull();
  expect(after).not.toBeNull();
  expect(Math.abs(after!.x - before!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(2);
});

test('Roster R6 g: con el foco en el selector, ArrowRight y ArrowLeft dejan el foco en la opción marcada', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'search' });
  await go(page, loginAs);

  const searchChoice = modeOption(page, 'Buscar estudiante');
  const rosterChoice = modeOption(page, 'Lista del curso');
  await searchChoice.focus();
  await expect(searchChoice).toBeFocused();

  await page.keyboard.press('ArrowRight');
  await expect(rosterChoice).toHaveAttribute('aria-checked', 'true');
  await expect(rosterChoice).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await expect(searchChoice).toHaveAttribute('aria-checked', 'true');
  await expect(searchChoice).toBeFocused();
});

test('Roster R6 g: con marcas, "Descartar" deja el foco en la opción marcada', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);

  const searchChoice = modeOption(page, 'Buscar estudiante');
  const rosterChoice = modeOption(page, 'Lista del curso');
  await rosterChoice.focus();

  await page.keyboard.press('ArrowRight');
  await expect(discardDialog(page)).toHaveCount(1);
  await discardDialog(page).getByRole('button', { name: 'Descartar' }).click();
  await expect(discardDialog(page)).toHaveCount(0);

  await expect(searchChoice).toHaveAttribute('aria-checked', 'true');
  await expect(searchChoice).toBeFocused();
});

test('Roster R6 g: con marcas, "Seguir marcando" deja el foco en la opción marcada', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await go(page, loginAs);
  await markThree(page);

  const rosterChoice = modeOption(page, 'Lista del curso');
  await modeOption(page, 'Buscar estudiante').click();

  await expect(discardDialog(page)).toHaveCount(1);
  await discardDialog(page).getByRole('button', { name: 'Seguir marcando' }).click();
  await expect(discardDialog(page)).toHaveCount(0);

  await expect(rosterChoice).toHaveAttribute('aria-checked', 'true');
  await expect(rosterChoice).toBeFocused();
});

test('Roster R6 g: dos clics seguidos en el selector no lo dejan bloqueado', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, { mode: 'search' });
  await go(page, loginAs);
  await expect(modeOption(page, 'Buscar estudiante')).toHaveAttribute('aria-checked', 'true');

  await page.evaluate(() => {
    const options = document.querySelectorAll<HTMLButtonElement>('.reg-mode .ds-segmented__option');
    options[1]?.click();
    options[0]?.click();
  });

  await modeOption(page, 'Lista del curso').click();
  await expect(rosterPanel(page)).toBeVisible();
  await expect(modeOption(page, 'Lista del curso')).toHaveAttribute('aria-checked', 'true');
});

test('Roster R5 d: el aviso se oculta por debajo de 768px', async ({ page, api, loginAs }) => {
  mockScreen(api, { mode: 'roster', courseId: 1, enrollments: ROSTER_14 });
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, loginAs);
  // toBeHidden() also passes when the element is not in the page yet: wait for the list.
  await expect(rosterRows(page)).toHaveCount(14);
  await expect(rosterRows(page).nth(13)).toBeVisible();
  await expect(rosterPanel(page).locator('.reg-hint')).toBeHidden();

  await page.setViewportSize({ width: 768, height: 900 });
  await expect(rosterPanel(page).locator('.reg-hint')).toBeVisible();
});
