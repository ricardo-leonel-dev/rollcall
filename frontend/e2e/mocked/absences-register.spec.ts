import { test, expect, type Page } from '../support/fixtures';
import type { MockApi } from '../support/fixtures';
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
}

const mockScreen = (api: MockApi, opts: Setup = {}): void => {
  api
    .on('GET', '/api/notification-templates', [])
    .on('GET', '/api/institutions', [{ ...INSTITUTION, logoUrl: null, isActive: true }])
    .on('GET', '/api/jobs/voice-logs', { data: [] })
    .on(
      'GET',
      '/api/auth/me/preferences',
      { absenceRegisterMode: opts.mode ?? 'search', absenceRegisterCourseId: null },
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
    .on('PUT', '/api/auth/me/preferences', {
      absenceRegisterMode: opts.mode ?? 'search',
      absenceRegisterCourseId: null,
    });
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
  await expect(page.getByText('No se pudieron cargar las faltas del día')).toBeVisible();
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

// ---------------------------------------------------------------- R8

test('R8 a/b/c/d/f/g: Lista del curso con su Curso, conteo, filtro y marcas de hoy', async ({
  page,
  api,
  loginAs,
}) => {
  const course = [
    ...Array.from({ length: 12 }, (_, i) =>
      student(i + 1, `Estudiante ${String(i + 1).padStart(2, '0')}`, '5° A', 1),
    ),
    student(13, 'Morales Pinos Ana Lucía', '5° A', 1),
    student(14, 'Morocho Tacuri Jhon', '5° A', 1),
  ];
  mockScreen(api, {
    mode: 'roster',
    enrollments: course,
    dayAbsences: [absenceRow(9, 13, 'F', TODAY, 'Morales Pinos Ana Lucía', '5° A')],
  });
  await go(page, loginAs);

  await expect(page.getByText('Elige un curso para ver su lista.')).toBeVisible();

  await page.getByRole('combobox', { name: 'Curso' }).click();
  await page.getByRole('option', { name: '5° A' }).click();

  await expect(page.getByText('14 estudiantes')).toBeVisible();
  await expect(page.getByText('Falta hoy')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Falta' })).toHaveCount(14);
  await expect(page.getByRole('button', { name: 'Atraso' })).toHaveCount(14);
  expect(callsOf(api, 'GET', /course_id=1/).length).toBeGreaterThan(0);

  await page.getByRole('textbox', { name: 'Buscar en la lista del curso' }).fill('mo');
  await expect(page.getByText('2 de 14')).toBeVisible();

  await page.getByRole('textbox', { name: 'Buscar en la lista del curso' }).fill('xyz');
  await expect(page.getByText('Ningún estudiante coincide con "xyz"')).toBeVisible();

  // The panel's course is the same one Listado filters by.
  await page.getByRole('tab', { name: 'Listado' }).click();
  await expect(page.locator('.filter-bar').getByRole('combobox', { name: 'Curso' })).toHaveText(
    /5° A/,
  );
});

test('R8 e: Falta en Lista del curso abre el diálogo Desde–Hasta–Motivo', async ({
  page,
  api,
  loginAs,
}) => {
  mockScreen(api, {
    mode: 'roster',
    enrollments: [student(1, 'Morales Pinos Ana Lucía', '5° A', 1)],
  });
  await go(page, loginAs, '/inspectors/absences?course=1');

  await page.getByRole('button', { name: 'Falta' }).click();
  await expect(page.locator('mat-dialog-container')).toBeVisible();
  // MatDialog focuses its first field (Desde) when the open animation ends; wait for that
  // so the focus move can't land "Cita médica" in Desde under parallel load.
  const dialog = page.locator('mat-dialog-container');
  await expect(dialog.getByRole('textbox', { name: 'Desde' })).toBeFocused();
  await expect(dialog.getByRole('textbox', { name: 'Desde' })).not.toHaveValue('');
  await dialog.getByRole('textbox', { name: 'Motivo (opcional)' }).fill('Cita médica');
  await expect(dialog.getByRole('textbox', { name: 'Motivo (opcional)' })).toHaveValue(
    'Cita médica',
  );
  await page
    .getByRole('button', { name: /Guardar|Confirmar/ })
    .first()
    .click();

  await expect.poll(() => callsOf(api, 'POST', /^\/api\/absences$/).length).toBe(1);
  expect(callsOf(api, 'POST', /^\/api\/absences$/)[0].body).toEqual({
    enrollmentId: 1,
    type: 'F',
    dateFrom: TODAY,
    dateTo: TODAY,
    notes: 'Cita médica',
  });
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
