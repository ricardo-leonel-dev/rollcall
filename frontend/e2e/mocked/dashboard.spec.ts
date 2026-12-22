import { test, expect, type Page } from '../support/fixtures';
import type { MockApi } from '../support/fixtures';
import { ALL_MODULES, INSTITUTIONS, PERMISSIONS_ALL, SUPERADMIN } from '../support/data';

test.use({ serviceWorkers: 'block' });

const TODAY = new Date('2026-12-15T10:00:00-05:00');

const QUARTERS = [
  {
    id: 1,
    academicYearId: 1,
    institutionId: 1,
    name: 'Primer trimestre',
    sequenceNumber: 1,
    startDate: '2026-09-01',
    endDate: '2026-11-28',
    description: null,
    isActive: true,
  },
  {
    id: 2,
    academicYearId: 1,
    institutionId: 1,
    name: 'Segundo trimestre',
    sequenceNumber: 2,
    startDate: '2026-12-01',
    endDate: '2026-12-15',
    description: null,
    isActive: true,
  },
  {
    id: 3,
    academicYearId: 1,
    institutionId: 1,
    name: 'Tercer trimestre',
    sequenceNumber: 3,
    startDate: null,
    endDate: null,
    description: null,
    isActive: true,
  },
];

const COURSES = [
  { id: 7, name: '10mo A', fullName: 'Décimo A', section: 'A', shift: 'Matutina', isActive: true },
  { id: 8, name: '8vo A', fullName: 'Octavo A', section: 'A', shift: 'Matutina', isActive: true },
];

const KEVIN_BREAKDOWN = [
  { date: '2026-12-02', type: 'F', isJustified: false },
  { date: '2026-12-03', type: 'F', isJustified: true },
  { date: '2026-12-04', type: 'AT', isJustified: false },
  { date: '2026-12-07', type: 'F', isJustified: false },
  { date: '2026-12-07', type: 'AT', isJustified: false },
  { date: '2026-12-08', type: 'AT', isJustified: false },
  { date: '2026-12-08', type: 'F', isJustified: true },
  { date: '2026-12-09', type: 'F', isJustified: true },
  { date: '2026-12-09', type: 'AT', isJustified: true },
  { date: '2026-12-10', type: 'AT', isJustified: true },
  { date: '2026-12-14', type: 'F', isJustified: false },
  { date: '2026-12-15', type: 'F', isJustified: false },
];

const topStudent = (
  studentName: string,
  enrollmentId: number,
  course: string,
  totalAbsences: string,
  totalTardies: string,
  breakdown: unknown[] = [],
) => ({
  studentName,
  rosterNumber: null,
  courseId: 7,
  course,
  enrollmentId,
  totalAbsences,
  totalTardies,
  totalJustified: '1',
  breakdown,
});

const TOP_STUDENTS = [
  topStudent('Kevin Naula Pintado', 41, '10mo A', '7', '2', KEVIN_BREAKDOWN),
  topStudent('Daniela Quizhpi Ortega', 42, '8vo A', '6', '1'),
  topStudent('Mateo Guamán Loja', 43, '1ro BGU A', '5', '3'),
  topStudent('Valentina Sarmiento Ochoa', 44, '10mo A', '4', '2'),
  topStudent('Josué Peralta Vintimilla', 45, '3ro BGU B', '4', '1'),
  topStudent('Camila Tenesaca Uyaguari', 46, '9no A', '3', '3'),
  topStudent('Santiago Cabrera León', 47, '2do BGU A', '3', '2'),
  topStudent('Ariana Matute Cordero', 48, '8vo B', '3', '1'),
  topStudent('Joel Yunga Pesántez', 49, '2do BGU A', '3', '0'),
  topStudent('Emilia Bermeo Rivas', 50, '9no A', '2', '2'),
];

const BY_COURSE = [
  {
    course: '10mo A',
    totalAbsences: 13,
    totalTardies: 6,
    justifiedAbsences: 5,
    justifiedTardies: 2,
  },
  {
    course: '8vo A',
    totalAbsences: 11,
    totalTardies: 4,
    justifiedAbsences: 5,
    justifiedTardies: 1,
  },
  {
    course: '2do BGU A',
    totalAbsences: 10,
    totalTardies: 4,
    justifiedAbsences: 4,
    justifiedTardies: 1,
  },
  { course: '9no A', totalAbsences: 9, totalTardies: 4, justifiedAbsences: 3, justifiedTardies: 1 },
  {
    course: '3ro BGU B',
    totalAbsences: 9,
    totalTardies: 5,
    justifiedAbsences: 2,
    justifiedTardies: 1,
  },
  {
    course: '1ro BGU A',
    totalAbsences: 8,
    totalTardies: 3,
    justifiedAbsences: 2,
    justifiedTardies: 1,
  },
  { course: '8vo B', totalAbsences: 7, totalTardies: 3, justifiedAbsences: 2, justifiedTardies: 1 },
  {
    course: '3ro BGU A',
    totalAbsences: 7,
    totalTardies: 2,
    justifiedAbsences: 4,
    justifiedTardies: 1,
  },
];

const ABSENCES_BY_DAY = [
  { date: '2026-12-01', count: 8, absences: 6, tardies: 2 },
  { date: '2026-12-02', count: 3, absences: 2, tardies: 1 },
  { date: '2026-12-04', count: 5, absences: 3, tardies: 2 },
  { date: '2026-12-07', count: 9, absences: 7, tardies: 2 },
  { date: '2026-12-09', count: 8, absences: 6, tardies: 2 },
  { date: '2026-12-11', count: 2, absences: 1, tardies: 1 },
  { date: '2026-12-15', count: 4, absences: 3, tardies: 1 },
];

const SUMMARY = {
  totalAbsences: 74,
  totalTardies: 31,
  justifiedCount: 27,
  unjustifiedCount: 78,
  justifiedPercent: 26,
  topStudents: TOP_STUDENTS,
  byCourse: BY_COURSE,
  absencesByDay: ABSENCES_BY_DAY,
};

const PENDING_CITATION = {
  id: 1,
  date: '2026-12-20',
  time: '10:00',
  guardianId: 1,
  status: 'pending',
  observations: null,
  closedAt: null,
  closedByUserId: null,
  createdByUserId: 1,
  createdAt: '2026-12-10T10:00:00.000Z',
  reasonIds: [1],
  attachments: [],
};

const CLOSED_CITATION = {
  ...PENDING_CITATION,
  id: 2,
  date: '2026-11-05',
  time: '08:30',
  status: 'closed',
  closedAt: '2026-11-06T10:00:00.000Z',
  closedByUserId: 1,
  createdAt: '2026-10-28T10:00:00.000Z',
};

const ROSTER = [
  {
    enrollmentId: 41,
    rosterNumber: 1,
    studentName: 'Kevin Naula Pintado',
    guardianId: 1,
    guardianName: 'Representante de Kevin',
    guardianPhone: '0999999999',
    whatsappLink: 'https://wa.me/593999999999',
    citations: [PENDING_CITATION, CLOSED_CITATION],
  },
  {
    enrollmentId: 42,
    rosterNumber: 2,
    studentName: 'Daniela Quizhpi Ortega',
    guardianId: 2,
    guardianName: 'Representante de Daniela',
    guardianPhone: '0888888888',
    whatsappLink: null,
    citations: [],
  },
];

const CITACIONES_READ_CREATE = [
  { resource: 'citaciones', canRead: true, canCreate: true, canUpdate: true, canDelete: false },
];

const CITACIONES_READ_ONLY = [
  { resource: 'citaciones', canRead: true, canCreate: false, canUpdate: false, canDelete: false },
];

const ABSENCES_READ_ONLY = [
  { resource: 'absences', canRead: true, canCreate: false, canUpdate: false, canDelete: false },
];

const TODAY_DATE = '2026-12-15';

// La banda pide el resumen de un solo día: el de hoy.
const isBandQuery = (url: URL): boolean =>
  url.searchParams.get('date_from') === TODAY_DATE &&
  url.searchParams.get('date_to') === TODAY_DATE;

const BAND_QUERY = /date_from=2026-12-15&date_to=2026-12-15/;

const TODAY_BY_COURSE = [
  {
    course: '10mo A',
    totalAbsences: '3',
    totalTardies: 0,
    justifiedAbsences: 0,
    justifiedTardies: 0,
  },
  { course: '8vo A', totalAbsences: 2, totalTardies: 2, justifiedAbsences: 0, justifiedTardies: 0 },
  { course: '8vo B', totalAbsences: 2, totalTardies: 1, justifiedAbsences: 0, justifiedTardies: 0 },
  { course: '9no A', totalAbsences: 0, totalTardies: 2, justifiedAbsences: 0, justifiedTardies: 0 },
];

const TODAY_SUMMARY = {
  totalAbsences: '7',
  totalTardies: '5',
  justifiedCount: 0,
  unjustifiedCount: 12,
  justifiedPercent: 0,
  topStudents: [],
  byCourse: TODAY_BY_COURSE,
  absencesByDay: [],
};

const TODAY_COURSE_7 = {
  ...TODAY_SUMMARY,
  totalAbsences: 2,
  totalTardies: 1,
  byCourse: [
    {
      course: '10mo A',
      totalAbsences: 2,
      totalTardies: 1,
      justifiedAbsences: 0,
      justifiedTardies: 0,
    },
  ],
};

const EMPTY_TODAY_SUMMARY = { ...TODAY_SUMMARY, totalAbsences: 0, totalTardies: 0, byCourse: [] };

const PREVIOUS_FROM = '2026-11-16';
const PREVIOUS_QUERY = new RegExp(`^\\/api\\/dashboard\\/summary\\?.*date_from=${PREVIOUS_FROM}`);

// El período anterior del rango por defecto (2026-12-01..2026-12-15) y de
// "Últimos 15 días": 11 días hábiles, 2026-11-16..2026-11-30.
const PREVIOUS_BY_COURSE = [
  {
    course: '10mo A',
    totalAbsences: 8,
    totalTardies: 3,
    justifiedAbsences: 3,
    justifiedTardies: 1,
  },
  { course: '8vo A', totalAbsences: 9, totalTardies: 8, justifiedAbsences: 4, justifiedTardies: 2 },
  {
    course: '2do BGU A',
    totalAbsences: 12,
    totalTardies: 6,
    justifiedAbsences: 5,
    justifiedTardies: 1,
  },
  { course: '9no A', totalAbsences: 7, totalTardies: 6, justifiedAbsences: 2, justifiedTardies: 1 },
  {
    course: '3ro BGU B',
    totalAbsences: 8,
    totalTardies: 0,
    justifiedAbsences: 3,
    justifiedTardies: 0,
  },
  {
    course: '1ro BGU A',
    totalAbsences: 8,
    totalTardies: 6,
    justifiedAbsences: 2,
    justifiedTardies: 1,
  },
  {
    course: '8vo B',
    totalAbsences: 13,
    totalTardies: 6,
    justifiedAbsences: 3,
    justifiedTardies: 1,
  },
];

const PREVIOUS_SUMMARY = {
  totalAbsences: 65,
  totalTardies: 35,
  justifiedCount: 0,
  unjustifiedCount: 0,
  justifiedPercent: 0,
  topStudents: [],
  byCourse: PREVIOUS_BY_COURSE,
  absencesByDay: [],
};

const mockApi = (api: MockApi): void => {
  api
    .on('GET', /^\/api\/quarters/, QUARTERS)
    .on('GET', /^\/api\/courses(\?|$)/, COURSES)
    .on('GET', /^\/api\/dashboard\/summary/, (_route, url) =>
      isBandQuery(url) ? TODAY_SUMMARY : SUMMARY,
    )
    .on('GET', PREVIOUS_QUERY, PREVIOUS_SUMMARY)
    .on('GET', /^\/api\/non-school-days/, [])
    .on('GET', /^\/api\/absences/, [])
    .on('GET', '/api/permissions/me', PERMISSIONS_ALL)
    .on('GET', /^\/api\/citations/, ROSTER)
    .on('GET', '/api/citation-reasons', [])
    .on('GET', '/api/auth/me/preferences', {
      absenceRegisterMode: 'roster',
      absenceRegisterCourseId: null,
    });
};

const mockAbsencesScreen = (api: MockApi): void => {
  api
    .on('GET', '/api/notification-templates', [])
    .on('GET', '/api/institutions', INSTITUTIONS)
    .on('GET', '/api/jobs/voice-logs', { data: [] })
    .on('GET', /^\/api\/absences/, [])
    .on('GET', /^\/api\/enrollments/, []);
};

type LoginAs = (overrides?: Record<string, unknown>) => Promise<void>;

const go = async (
  page: Page,
  loginAs: LoginAs,
  overrides?: Record<string, unknown>,
): Promise<void> => {
  await page.clock.setFixedTime(TODAY);
  await loginAs(overrides);
  await page.goto('/inspectors/dashboard');
};
const queryOf = (path: string): URLSearchParams => new URL(path, 'http://localhost').searchParams;

// El rango comparado es el último resumen pedido antes de una lectura de días
// sin clases; su comparación es el resumen que llega después de esa lectura,
// termina antes del rango y no es la banda de hoy. Repetir una ruta que ya
// respondió con error, sin una respuesta exitosa de esa misma ruta en medio,
// es un Reintentar: hereda la clasificación de la petición que falló, así que
// sigue siendo comparación contra el mismo rango.
const summaryEntries = (api: MockApi): { path: string; previous: boolean }[] => {
  const rows: { path: string; status: number; readAfter: boolean; retryOf: number }[] = [];
  const failed = new Map<string, number>();

  for (const call of api.calls) {
    if (call.path.startsWith('/api/non-school-days')) {
      if (rows.length > 0) rows[rows.length - 1].readAfter = true;
      continue;
    }
    if (!call.path.startsWith('/api/dashboard/summary')) continue;
    rows.push({
      path: call.path,
      status: call.status,
      readAfter: false,
      retryOf: failed.get(call.path) ?? -1,
    });
    if (call.status >= 400) failed.set(call.path, rows.length - 1);
    else if (call.status !== 0) failed.delete(call.path);
  }

  // La lectura que sigue a una petición que después se reintenta pertenece al
  // reintento: no convierte en rango a la petición que falló.
  const retried = new Set(rows.filter((row) => row.retryOf >= 0).map((row) => row.retryOf));

  const entries: { path: string; previous: boolean }[] = [];
  let range = -1;
  rows.forEach((row, index) => {
    const readAfter = row.readAfter && !retried.has(index);
    let previous: boolean;
    if (row.retryOf >= 0) {
      previous = entries[row.retryOf].previous;
    } else {
      const url = new URL(row.path, 'http://localhost');
      const to = url.searchParams.get('date_to');
      const rangeFrom = range >= 0 ? queryOf(rows[range].path).get('date_from') : null;
      previous =
        !readAfter && rangeFrom !== null && to !== null && to < rangeFrom && !isBandQuery(url);
    }
    if (readAfter && !previous) range = index;
    entries.push({ path: row.path, previous });
  });
  return entries;
};

const previousPaths = (api: MockApi): string[] =>
  summaryEntries(api)
    .filter((entry) => entry.previous)
    .map((entry) => entry.path);

const nonSchoolCalls = (api: MockApi): string[] =>
  api.calls.filter((item) => item.path.startsWith('/api/non-school-days')).map((item) => item.path);

const absenceCalls = (api: MockApi): string[] =>
  api.calls.filter((item) => item.path.startsWith('/api/absences')).map((item) => item.path);

const summaryParams = (api: MockApi): URLSearchParams => {
  const call = summaryCalls(api).at(-1);
  return new URL(call ?? '', 'http://localhost').searchParams;
};

const summaryCalls = (api: MockApi): string[] =>
  summaryEntries(api)
    .filter((entry) => !entry.previous)
    .map((entry) => entry.path);

const bandCalls = (api: MockApi): string[] =>
  summaryCalls(api).filter((path) => isBandQuery(new URL(path, 'http://localhost')));

const periodCalls = (api: MockApi): string[] =>
  summaryCalls(api).filter((path) => !isBandQuery(new URL(path, 'http://localhost')));

const todayBand = (page: Page) => page.getByRole('region', { name: 'Hoy' });

const todayChips = (page: Page) => todayBand(page).getByRole('listitem');

const registerLink = (page: Page) =>
  todayBand(page).getByRole('link', { name: 'Registrar inasistencias' });

// El contenedor real de los avisos emergentes: NotificationService los abre con
// MatSnackBar y la clase de panel 'app-toast-panel'.
const toasts = (page: Page) => page.locator('mat-snack-bar-container.app-toast-panel');

const tokenColor = (page: Page, token: string): Promise<string> =>
  page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    document.body.appendChild(probe);
    probe.style.color = `var(${name})`;
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, token);

const styleOf = (locator: ReturnType<Page['locator']>, property: string): Promise<string> =>
  locator.evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property);

const overflow = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main') as HTMLElement;
    return {
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: main.scrollWidth - main.clientWidth,
    };
  });

const studentsCard = (page: Page) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: /inasistencias/i }) });

const studentRows = (page: Page) =>
  studentsCard(page).getByRole('button', { name: /faltas sin justificar/ });

// La franja de Kevin: 0 falta, 1 falta justificada, 2 atraso, 6 atraso justificado.
const kevinStripCells = (page: Page) =>
  page
    .getByRole('img', {
      name: 'En los últimos 10 días hábiles: 4 faltas, 2 faltas justificadas, 2 atrasos, 1 atraso justificado',
    })
    .locator('span');

// En cada barra el segmento de atrasos va encima del de faltas.
const firstBarSegments = (page: Page) =>
  page.getByLabel('Ma 1: 6 faltas, 2 atrasos').locator('span > span');

const controlHeights = (page: Page) =>
  page
    .getByRole('main')
    .getByRole('button')
    .evaluateAll((els) =>
      els
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => ({
          name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim(),
          height: el.getBoundingClientRect().height,
        })),
    );

const attentionCard = (page: Page) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: 'Para atender' }) });

// La tarjeta del período es la que lleva el nombre del rango como título.
const periodCard = (page: Page) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: 'Personalizado' }) });

const coursesCard = (page: Page) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: 'Cursos' }) });

test.describe('dashboard — cabecera, filtros y período', () => {
  test('saluda por la hora y muestra el contexto del rango', async ({ page, api, loginAs }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Buenos días, Admin');
    await expect(page.getByText('Segundo trimestre · del 1 al 15 de diciembre')).toBeVisible();
    await expect(page.getByText('Inspectoría · Resumen del período')).toHaveCount(0);
  });

  test('el menú de rango ofrece sus secciones y marca la opción actual', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await page.getByRole('button', { name: /Rango de fechas/ }).click();

    await expect(page.getByText('Días', { exact: true })).toBeVisible();
    await expect(page.getByText('Trimestres', { exact: true })).toBeVisible();

    const items = await page.getByRole('menuitemradio').evaluateAll((els) =>
      els.map((el) => ({
        label: (el.textContent ?? '').replace('check', '').trim(),
        checked: el.getAttribute('aria-checked'),
      })),
    );

    expect(items.map((item) => item.label)).toEqual([
      'Hoy',
      'Ayer',
      'Últimos 7 días',
      'Últimos 15 días',
      'Últimos 30 días',
      'Primer trimestre',
      'Segundo trimestre',
      'Año completo',
      'Personalizado',
    ]);
    expect(items.find((item) => item.label === 'Segundo trimestre')?.checked).toBe('true');
  });

  test('un trimestre sin fechas no aparece en el menú', async ({ page, api, loginAs }) => {
    mockApi(api);
    await go(page, loginAs);

    await page.getByRole('button', { name: /Rango de fechas/ }).click();

    await expect(page.getByRole('menuitemradio', { name: 'Tercer trimestre' })).toHaveCount(0);
  });

  test('elegir un rango o un curso cambia los parámetros del resumen', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect.poll(() => summaryParams(api).get('date_from')).toBe('2026-12-01');
    expect(summaryParams(api).get('academic_year_id')).toBe('1');
    expect(summaryParams(api).get('course_id')).toBeNull();

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Últimos 7 días' }).click();

    await expect.poll(() => summaryParams(api).get('date_from')).toBe('2026-12-09');
    expect(summaryParams(api).get('date_to')).toBe('2026-12-15');
    await expect(
      page.getByRole('button', { name: /Rango de fechas, Últimos 7 días/ }),
    ).toBeVisible();

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Año completo' }).click();

    await expect.poll(() => summaryParams(api).get('date_from')).toBeNull();
    await expect(page.getByRole('button', { name: /Rango de fechas, Año completo/ })).toBeVisible();

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();

    await expect.poll(() => summaryParams(api).get('course_id')).toBe('7');
    await expect(page.getByRole('button', { name: /Curso, 10mo A/ })).toBeVisible();

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: 'Todos los cursos' }).click();

    await expect.poll(() => summaryParams(api).get('course_id')).toBeNull();
  });

  test('un rango personalizado invertido muestra el error y no pide el resumen', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const before = summaryCalls(api).length;

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Personalizado' }).click();

    await expect(page.getByLabel('Desde')).toBeVisible();
    await expect(page.getByLabel('Hasta')).toBeVisible();

    await page.getByLabel('Desde').fill('12/10/2026');
    await page.getByLabel('Hasta').fill('12/01/2026');

    await expect(page.getByText('La fecha Desde debe ser anterior o igual a Hasta.')).toBeVisible();
    await expect(page.getByText('Elige la fecha Desde y Hasta para ver el período.')).toHaveCount(
      0,
    );
    expect(summaryCalls(api).length).toBe(before);
  });

  test('un rango personalizado incompleto pide las dos fechas y no muestra ceros', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);
    await expect(page.getByText('27 de 74 faltas')).toBeVisible();

    const before = summaryCalls(api).length;
    const period = periodCard(page);
    const hint = period.getByText('Elige la fecha Desde y Hasta para ver el período.');

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Personalizado' }).click();

    // El aviso vive dentro de la tarjeta del período.
    await expect(hint).toBeVisible();

    // Las otras tres tarjetas siguen en pantalla con sus estados vacíos de siempre.
    await expect(
      attentionCard(page).getByText(
        'Nada pendiente: ningún estudiante tiene 5 o más faltas sin justificar en este período.',
      ),
    ).toBeVisible();
    await expect(
      studentsCard(page).getByText(
        'Ningún estudiante tiene faltas o atrasos sin justificar en este período.',
      ),
    ).toBeVisible();
    await expect(
      coursesCard(page).getByText(
        'Sin registros en este período. Prueba con otro rango de fechas.',
      ),
    ).toBeVisible();

    // En la tarjeta del período no quedan KPIs en 0, gráfico ni su texto vacío.
    await expect(period.getByText('Faltas', { exact: true })).toHaveCount(0);
    await expect(period.getByText('Atrasos', { exact: true })).toHaveCount(0);
    await expect(period.getByText('Justificadas', { exact: true })).toHaveCount(0);
    await expect(period.getByText('Sin faltas en este período')).toHaveCount(0);
    await expect(period.getByText('Sin faltas ni atrasos en este período.')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Faltas y atrasos por día' })).toHaveCount(0);
    await expect(page.getByText('27 de 74 faltas')).toHaveCount(0);
    expect(summaryCalls(api).length).toBe(before);

    await page.getByLabel('Desde').fill('12/01/2026');

    await expect(hint).toBeVisible();
    await expect(period.getByText('Faltas', { exact: true })).toHaveCount(0);
    await expect(page.getByText('27 de 74 faltas')).toHaveCount(0);
    expect(summaryCalls(api).length).toBe(before);

    await page.getByLabel('Hasta').fill('12/10/2026');

    await expect.poll(() => summaryParams(api).get('date_to')).toBe('2026-12-10');
    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    // El aviso desaparece de toda la pantalla, no solo de la tarjeta que ya cambió de título.
    await expect(page.getByText('Elige la fecha Desde y Hasta para ver el período.')).toHaveCount(
      0,
    );
  });

  test('la tarjeta del período muestra los totales y las justificadas', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect(page.getByText('74', { exact: true })).toBeVisible();
    await expect(page.getByText('31', { exact: true })).toBeVisible();
    await expect(page.getByText('36 %')).toBeVisible();
    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    await expect(page.getByText('% Justificado')).toHaveCount(0);
    await expect(page.getByText('Faltas vs Atrasos')).toHaveCount(0);
  });

  test('sin faltas no hay porcentaje de justificadas', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, { ...SUMMARY, totalAbsences: 0, byCourse: [] });
    await go(page, loginAs);

    await expect(page.getByText('Sin faltas en este período')).toBeVisible();
    await expect(page.getByText('—', { exact: true })).toBeVisible();
  });

  test('el gráfico nombra cada barra y muestra su detalle al apuntarla', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect(page.getByRole('group', { name: 'Faltas y atrasos por día' })).toBeVisible();
    await expect(page.getByText('28 faltas y 11 atrasos en 11 días hábiles')).toBeVisible();

    const bar = page.getByLabel('Mi 9: 6 faltas, 2 atrasos');
    await bar.hover();
    await expect(page.getByText('Mi 9: 6 faltas, 2 atrasos')).toBeVisible();

    await page.getByLabel('Ma 15: 3 faltas, 1 atraso').focus();
    await expect(page.getByText('Ma 15: 3 faltas, 1 atraso')).toBeVisible();
  });

  test('sin registros el gráfico se reemplaza por su mensaje', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, { ...SUMMARY, absencesByDay: [] });
    await go(page, loginAs);

    await expect(
      page.getByText('Sin faltas ni atrasos en este período. Prueba con otro rango de fechas.'),
    ).toBeVisible();
  });
});

test.describe('dashboard — para atender y citaciones', () => {
  test('lista a quienes tienen 5 o más faltas sin justificar', async ({ page, api, loginAs }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect(
      page.getByText('3 estudiantes tienen 5 o más faltas sin justificar'),
    ).toBeVisible();
    const card = attentionCard(page);
    await expect(card.getByText('Kevin Naula Pintado')).toBeVisible();
    await expect(card.getByText('Daniela Quizhpi Ortega')).toBeVisible();
    await expect(card.getByText('Mateo Guamán Loja')).toBeVisible();
    await expect(card.getByText('Valentina Sarmiento Ochoa')).toHaveCount(0);
    await expect(card.getByText('7 faltas sin justificar')).toBeVisible();
  });

  test('un solo estudiante usa el singular', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, {
      ...SUMMARY,
      topStudents: [TOP_STUDENTS[0]],
    });
    await go(page, loginAs);

    await expect(page.getByText('1 estudiante tiene 5 o más faltas sin justificar')).toBeVisible();
  });

  test('sin estudiantes pendientes muestra el estado vacío', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, { ...SUMMARY, topStudents: [] });
    await go(page, loginAs);

    await expect(
      page.getByText(
        'Nada pendiente: ningún estudiante tiene 5 o más faltas sin justificar en este período.',
      ),
    ).toBeVisible();
  });

  test('Citar aparece con lectura y creación, y abre el diálogo del estudiante', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', '/api/permissions/me', CITACIONES_READ_CREATE);
    await go(page, loginAs);

    const citar = page.getByRole('button', { name: 'Citar' }).first();
    await expect(citar).toBeVisible();
    await citar.click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').getByText('Kevin Naula Pintado')).toBeVisible();

    const rosterCall = api.calls.find((item) => item.path.startsWith('/api/citations?'));
    expect(rosterCall?.path).toContain('course_id=7');
    expect(rosterCall?.path).toContain('academic_year_id=1');
  });

  test('mientras se pide la nómina, Citar queda deshabilitado y un segundo clic no abre nada', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', '/api/permissions/me', CITACIONES_READ_CREATE);
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    api.on('GET', /^\/api\/citations/, async () => {
      await gate;
      return ROSTER;
    });
    await go(page, loginAs);

    const citar = page.getByRole('button', { name: 'Citar' }).first();
    await citar.click();

    await expect(citar).toBeDisabled();
    await citar.click({ force: true });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(api.calls.filter((item) => item.path.startsWith('/api/citations?')).length).toBe(1);

    release();

    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(citar).toBeEnabled();
  });

  test('el diálogo solo recibe las citaciones pendientes del estudiante', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', '/api/permissions/me', CITACIONES_READ_CREATE);
    await go(page, loginAs);

    await page.getByRole('button', { name: 'Citar' }).first().click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Este estudiante ya tiene citaciones pendientes')).toBeVisible();
    // La citación pendiente (20 de diciembre) sí llega; la cerrada (5 de noviembre) no.
    await expect(dialog.getByRole('listitem')).toHaveCount(1);
    await expect(dialog.getByRole('listitem')).toContainText('20 de diciembre');
    await expect(dialog.getByText('5 de noviembre')).toHaveCount(0);
  });

  test('al cerrar el diálogo el dashboard conserva sus filtros y no vuelve a pedir el resumen', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', '/api/permissions/me', CITACIONES_READ_CREATE);
    await go(page, loginAs);

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();
    await expect.poll(() => summaryParams(api).get('course_id')).toBe('7');

    const before = summaryCalls(api).length;

    await page.getByRole('button', { name: 'Citar' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    expect(summaryCalls(api).length).toBe(before);
    expect(summaryParams(api).get('course_id')).toBe('7');
    await expect(page).toHaveURL(/\/inspectors\/dashboard/);
    await expect(page.getByRole('button', { name: /Curso, 10mo A/ })).toBeVisible();
  });

  test('sin año lectivo seleccionado no aparece Citar', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', '/api/permissions/me', CITACIONES_READ_CREATE);
    api.on('GET', '/api/academic-years', [
      {
        id: 1,
        name: 'Año Lectivo 2026',
        startDate: '2026-09-01',
        endDate: '2027-06-30',
        isActive: false,
      },
    ]);
    await go(page, loginAs);

    await expect(
      page.getByText('3 estudiantes tienen 5 o más faltas sin justificar'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Citar' })).toHaveCount(0);
    expect(summaryParams(api).get('academic_year_id')).toBeNull();
  });

  test('Citar se oculta sin permiso de creación', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', '/api/permissions/me', CITACIONES_READ_ONLY);
    await go(page, loginAs);

    await expect(
      page.getByText('3 estudiantes tienen 5 o más faltas sin justificar'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Citar' })).toHaveCount(0);
  });

  test('Citar se oculta y no avisa cuando los permisos no se pudieron leer', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', '/api/permissions/me', { message: 'sin permisos' }, 500);
    await go(page, loginAs);

    await expect(
      page.getByText('3 estudiantes tienen 5 o más faltas sin justificar'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Citar' })).toHaveCount(0);
    await expect(page.getByText('sin permisos')).toHaveCount(0);
  });

  test('el superadmin ve Citar sin pedir sus permisos', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', '/api/institutions', INSTITUTIONS);
    await go(page, loginAs, { ...SUPERADMIN });

    await expect(page.getByRole('button', { name: 'Citar' }).first()).toBeVisible();
    expect(api.calls.some((item) => item.path.startsWith('/api/permissions/me'))).toBe(false);
  });

  test('si el estudiante ya no está en la nómina se avisa y no se abre el diálogo', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', '/api/permissions/me', CITACIONES_READ_CREATE);
    api.on('GET', /^\/api\/citations/, [ROSTER[1]]);
    await go(page, loginAs);

    await page.getByRole('button', { name: 'Citar' }).first().click();

    await expect(
      page.getByText('Este estudiante ya no figura en la nómina del curso.'),
    ).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('si la nómina falla se muestra el mensaje del servidor', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', '/api/permissions/me', CITACIONES_READ_CREATE);
    api.on('GET', /^\/api\/citations/, { error: 'La nómina no está disponible' }, 500);
    await go(page, loginAs);

    await page.getByRole('button', { name: 'Citar' }).first().click();

    await expect(page.getByText('La nómina no está disponible')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test.describe('dashboard — estudiantes y cursos', () => {
  test('cada fila muestra su franja, sus totales y abre sus inasistencias', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    mockAbsencesScreen(api);
    await go(page, loginAs);

    await expect(page.getByText('Estudiantes con más inasistencias')).toBeVisible();
    await expect(studentRows(page)).toHaveCount(10);

    await expect(page.getByText('Falta', { exact: true })).toBeVisible();
    await expect(page.getByText('Falta justificada')).toBeVisible();
    await expect(page.getByText('Atraso', { exact: true })).toBeVisible();
    await expect(page.getByText('Atraso justificado')).toBeVisible();

    await expect(
      page.getByRole('img', {
        name: 'En los últimos 10 días hábiles: 4 faltas, 2 faltas justificadas, 2 atrasos, 1 atraso justificado',
      }),
    ).toBeVisible();

    await expect(
      page.getByRole('button', { name: /7 faltas sin justificar, 2 atrasos sin justificar/ }),
    ).toBeVisible();

    await expect(page.getByText('Detalle')).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Justificadas' })).toHaveCount(1);

    // Cada marca de la leyenda lleva el color de su estado, no solo su texto.
    const falta = await tokenColor(page, '--color-f');
    const atraso = await tokenColor(page, '--color-at');
    const legendItems = page
      .getByRole('list')
      .filter({ hasText: 'Atraso justificado' })
      .first()
      .getByRole('listitem');
    await expect(legendItems).toHaveCount(4);
    expect((await legendItems.allTextContents()).map((text) => text.trim())).toEqual([
      'Falta',
      'Falta justificada',
      'Atraso',
      'Atraso justificado',
    ]);

    const markStyle = (index: number, property: string) =>
      legendItems
        .nth(index)
        .locator('span')
        .first()
        .evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property);

    expect(await markStyle(0, 'background-color')).toBe(falta);
    expect(await markStyle(2, 'background-color')).toBe(atraso);
    expect(await markStyle(1, 'box-shadow')).toContain(falta);
    expect(await markStyle(3, 'box-shadow')).toContain(atraso);

    await studentRows(page).first().click();

    await expect(page).toHaveURL(/absences\?course=7&student=Kevin(%20|\+)Naula(%20|\+)Pintado/);
  });

  test('sin estudiantes ni cursos se muestran los dos estados vacíos', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, {
      ...SUMMARY,
      topStudents: [],
      byCourse: [],
    });
    await go(page, loginAs);

    await expect(
      page.getByText('Ningún estudiante tiene faltas o atrasos sin justificar en este período.'),
    ).toBeVisible();
    await expect(
      page.getByText('Sin registros en este período. Prueba con otro rango de fechas.'),
    ).toBeVisible();
  });

  test('la tabla de cursos se ordena por faltas y muestra sus justificadas', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect(page.locator('table tbody tr')).toHaveCount(8);
    const names = await page
      .locator('table tbody tr td:first-child')
      .evaluateAll((cells) => cells.map((cell) => cell.textContent?.trim()));

    expect(names).toEqual([
      '10mo A',
      '8vo A',
      '2do BGU A',
      '3ro BGU B',
      '9no A',
      '1ro BGU A',
      '3ro BGU A',
      '8vo B',
    ]);

    await expect(page.getByRole('row', { name: /10mo A/ }).getByText('38 %')).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'Faltas vs. período anterior' }),
    ).toBeVisible();
    await expect(page.getByText('Exportar a Excel')).toHaveCount(0);
  });

  test('la cabecera de la franja muestra los números de los diez días hábiles', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect(studentRows(page)).toHaveCount(10);

    const dayNumbers = page
      .getByText('Estudiante', { exact: true })
      .locator('xpath=../span[3]/span');

    await expect(dayNumbers).toHaveText(['2', '3', '4', '7', '8', '9', '10', '11', '14', '15']);
  });
});

test.describe('dashboard — móvil', () => {
  test('muestra cinco estudiantes y "Ver todo" abre el listado filtrado @responsive', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    mockAbsencesScreen(api);
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, loginAs);

    await expect(page.getByText('Más inasistencias')).toBeVisible();
    await expect(studentRows(page)).toHaveCount(5);
    // T17 evidence: the dashboard itself at 390px, to compare with the mobile board.
    await page.screenshot({ path: 'test-results/dashboard-mobile-390.png', fullPage: true });

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();
    await expect.poll(() => summaryParams(api).get('course_id')).toBe('7');

    await page.getByRole('button', { name: 'Ver todo' }).click();

    await expect(page).toHaveURL(/absences\?/);
    const params = new URL(page.url()).searchParams;
    expect(params.get('tab')).toBe('listado');
    expect(params.get('dateFrom')).toBe('2026-12-01');
    expect(params.get('dateTo')).toBe('2026-12-15');
    expect(params.get('course')).toBe('7');

    await expect(page.getByRole('tab', { selected: true })).toHaveText(/Listado/);
    expect(await overflow(page)).toEqual({ document: 0, main: 0 });
  });

  test('con el año completo sin fechas "Ver todo" usa los días con registros @responsive', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    mockAbsencesScreen(api);
    api.on('GET', '/api/academic-years', [
      { id: 1, name: 'Año Lectivo 2026', startDate: null, endDate: null, isActive: true },
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, loginAs);

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Año completo' }).click();
    await expect.poll(() => summaryParams(api).get('date_from')).toBeNull();

    await page.getByRole('button', { name: 'Ver todo' }).click();

    await expect(page).toHaveURL(/absences\?/);
    const params = new URL(page.url()).searchParams;
    expect(params.get('tab')).toBe('listado');
    expect(params.get('dateFrom')).toBe('2026-12-01');
    expect(params.get('dateTo')).toBe('2026-12-15');
    expect(params.get('course')).toBeNull();
  });

  test('en escritorio se ven los diez estudiantes y no hay "Ver todo" @responsive', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, loginAs);

    await expect(studentRows(page)).toHaveCount(5);

    await page.setViewportSize({ width: 1440, height: 900 });

    await expect(studentRows(page)).toHaveCount(10);
    await expect(page.getByRole('button', { name: 'Ver todo' })).toHaveCount(0);
  });

  test('en móvil cada control mide al menos 44px y no hay scroll horizontal @responsive', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, loginAs);

    await expect(studentRows(page)).toHaveCount(5);
    await expect(page.getByRole('button', { name: /Rango de fechas/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Curso/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ver todo' })).toBeVisible();

    const controls = await controlHeights(page);
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      expect(control.height, control.name).toBeGreaterThanOrEqual(44);
    }

    await expect.poll(() => overflow(page)).toEqual({ document: 0, main: 0 });
  });
});

test.describe('dashboard — tokens y temas', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`las marcas usan los tokens del tema ${theme}`, async ({ page, api, loginAs }) => {
      await page.addInitScript((dark) => {
        localStorage.setItem('darkMode', String(dark));
      }, theme === 'dark');
      mockApi(api);
      await go(page, loginAs);

      await expect(studentRows(page)).toHaveCount(10);

      const falta = await tokenColor(page, '--color-f');
      const atraso = await tokenColor(page, '--color-at');

      expect(await styleOf(kevinStripCells(page).nth(0), 'background-color')).toBe(falta);
      expect(await styleOf(kevinStripCells(page).nth(2), 'background-color')).toBe(atraso);
      expect(await styleOf(kevinStripCells(page).nth(1), 'box-shadow')).toContain(falta);
      expect(await styleOf(kevinStripCells(page).nth(6), 'box-shadow')).toContain(atraso);
      expect(await styleOf(firstBarSegments(page).nth(1), 'background-color')).toBe(falta);
      expect(await styleOf(firstBarSegments(page).nth(0), 'background-color')).toBe(atraso);

      await expect(page.locator('canvas')).toHaveCount(0);
    });
  }

  test('cambiar de tema con la pantalla abierta cambia los colores', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect(studentRows(page)).toHaveCount(10);

    const lightFalta = await tokenColor(page, '--color-f');
    expect(await styleOf(kevinStripCells(page).nth(0), 'background-color')).toBe(lightFalta);

    await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();

    const darkFalta = await tokenColor(page, '--color-f');
    expect(darkFalta).not.toBe(lightFalta);
    await expect
      .poll(() => styleOf(kevinStripCells(page).nth(0), 'background-color'))
      .toBe(darkFalta);
  });
});

test.describe('dashboard — carga y error', () => {
  test('mientras carga muestra el aviso y los filtros siguen disponibles', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, async (_route, url) => {
      if (isBandQuery(url)) return TODAY_SUMMARY;
      await new Promise((resolve) => setTimeout(resolve, 500));
      return SUMMARY;
    });
    await go(page, loginAs);

    await expect(page.getByText('Cargando el resumen…')).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /Rango de fechas/ })).toBeEnabled();

    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
  });

  test('un error muestra la tarjeta con Reintentar y repetir la petición', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, { message: 'caído' }, 500);
    api.on('GET', BAND_QUERY, TODAY_SUMMARY);
    await go(page, loginAs);

    await expect(page.getByRole('main').getByText('No se pudo cargar el resumen.')).toBeVisible();
    const before = summaryCalls(api).length;

    api.on('GET', /^\/api\/dashboard\/summary/, SUMMARY);
    await page.getByRole('button', { name: 'Reintentar' }).click();

    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    expect(summaryCalls(api).length).toBe(before + 1);
  });

  test('Reintentar repite la petición con los mismos filtros', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, { message: 'caído' }, 500);
    api.on('GET', BAND_QUERY, TODAY_SUMMARY);
    await go(page, loginAs);

    await expect(page.getByRole('main').getByText('No se pudo cargar el resumen.')).toBeVisible();

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();
    await expect.poll(() => summaryParams(api).get('course_id')).toBe('7');

    const before = summaryCalls(api).length;
    api.on('GET', /^\/api\/dashboard\/summary/, SUMMARY);

    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(page.getByText('27 de 74 faltas')).toBeVisible();

    expect(summaryCalls(api).length).toBe(before + 1);
    expect(summaryParams(api).get('academic_year_id')).toBe('1');
    expect(summaryParams(api).get('course_id')).toBe('7');
    expect(summaryParams(api).get('date_from')).toBe('2026-12-01');
    expect(summaryParams(api).get('date_to')).toBe('2026-12-15');
  });

  test('dos cambios de filtro seguidos muestran solo la última respuesta', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    let call = 0;
    api.on('GET', /^\/api\/dashboard\/summary/, async (_route, url) => {
      if (isBandQuery(url)) return TODAY_SUMMARY;
      call += 1;
      if (call === 2) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        return { ...SUMMARY, totalAbsences: 999, byCourse: [] };
      }
      return SUMMARY;
    });
    await go(page, loginAs);

    await expect(page.getByText('27 de 74 faltas')).toBeVisible();

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Últimos 7 días' }).click();
    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Últimos 15 días' }).click();

    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    await expect(page.getByText('999', { exact: true })).toHaveCount(0);
  });
});

test.describe('dashboard — lo que pertenece a otras pantallas', () => {
  for (const role of ['admin', 'superadmin'] as const) {
    test(`no aparece la exportación, y la banda no registra por foto ni voz para ${role}`, async ({
      page,
      api,
      loginAs,
    }) => {
      mockApi(api);
      api.on('GET', '/api/institutions', INSTITUTIONS);
      if (role === 'superadmin') {
        await go(page, loginAs, { ...SUPERADMIN });
      } else {
        await go(page, loginAs);
      }

      await expect(
        page.getByText('3 estudiantes tienen 5 o más faltas sin justificar'),
      ).toBeVisible();

      await expect(page.getByText('vs. los 11 días hábiles anteriores').first()).toBeVisible();
      await expect(page.getByText('Exportar a Excel')).toHaveCount(0);

      const band = todayBand(page);
      await expect(band).toBeVisible();
      await expect(band.getByRole('button', { name: /foto|voz/i })).toHaveCount(0);
      await expect(band.getByRole('link', { name: /foto|voz/i })).toHaveCount(0);
      await expect(band.getByText('Desde una foto')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /foto|voz/i })).toHaveCount(0);
      await expect(page.getByText('Desde una foto')).toHaveCount(0);
    });
  }

  test('el resumen se pide con el año, el curso y las fechas', async ({ page, api, loginAs }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect.poll(() => summaryParams(api).get('academic_year_id')).toBe('1');
    expect(summaryParams(api).get('course_id')).toBeNull();
    expect(summaryParams(api).get('date_from')).toBe('2026-12-01');
    expect(summaryParams(api).get('date_to')).toBe('2026-12-15');
  });
});

const parseColor = (value: string): number[] => {
  const rgb = value.match(/^rgba?\(([^)]+)\)/);
  if (rgb) {
    return rgb[1]
      .split(/[,/\s]+/)
      .filter((part) => part.length > 0)
      .slice(0, 3)
      .map(Number);
  }
  const srgb = value.match(/^color\(srgb ([^)]+)\)/);
  if (srgb) {
    return srgb[1]
      .split(/[/\s]+/)
      .filter((part) => part.length > 0)
      .slice(0, 3)
      .map((part) => Number(part) * 255);
  }
  throw new Error(`color no reconocida: ${value}`);
};

const luminance = ([r, g, b]: number[]): number => {
  const channel = (value: number): number => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

const contrastRatio = (foreground: string, background: string): number => {
  const first = luminance(parseColor(foreground));
  const second = luminance(parseColor(background));
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
};

const MANY_TODAY_COURSES = Array.from({ length: 25 }, (_, index) => ({
  course: `${index + 1}ro BGU ${String.fromCharCode(65 + (index % 6))}`,
  totalAbsences: 2,
  totalTardies: 1,
  justifiedAbsences: 0,
  justifiedTardies: 0,
}));

test.describe('dashboard — banda Hoy', () => {
  test('muestra la fecha, el titular y los cursos de hoy', async ({ page, api, loginAs }) => {
    mockApi(api);
    await go(page, loginAs);

    const band = todayBand(page);
    await expect(band.getByText('Hoy, martes 15 de diciembre')).toBeVisible();
    await expect(band.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();

    const chips = todayChips(page);
    await expect(chips).toHaveCount(4);
    await expect(chips).toContainText(['10mo A', '8vo A', '8vo B', '9no A']);
    await expect(chips).toContainText(['3 F', '2 F, 2 AT', '2 F, 1 AT', '2 AT']);
    await expect(chips).toContainText([
      '10mo A: 3 faltas',
      '8vo A: 2 faltas, 2 atrasos',
      '8vo B: 2 faltas, 1 atraso',
      '9no A: 2 atrasos',
    ]);
  });

  test('pide el resumen de hoy una sola vez al abrir', async ({ page, api, loginAs }) => {
    mockApi(api);
    await go(page, loginAs);
    await expect(page.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();

    expect(bandCalls(api)).toHaveLength(1);
    const params = new URL(bandCalls(api)[0], 'http://localhost').searchParams;
    expect(params.get('date_from')).toBe('2026-12-15');
    expect(params.get('date_to')).toBe('2026-12-15');
    expect(params.get('academic_year_id')).toBe('1');
    expect(params.get('course_id')).toBeNull();
  });

  test('elegir un curso pide el día de ese curso y volver lo pide sin curso', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', BAND_QUERY, (_route, url) =>
      url.searchParams.get('course_id') === '7' ? TODAY_COURSE_7 : TODAY_SUMMARY,
    );
    await go(page, loginAs);
    await expect(page.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();

    await expect(todayBand(page).getByText('2 faltas y 1 atraso en 10mo A')).toBeVisible();
    await expect(todayChips(page)).toHaveCount(1);
    await expect.poll(() => bandCalls(api).length).toBe(2);
    expect(new URL(bandCalls(api)[1], 'http://localhost').searchParams.get('course_id')).toBe('7');

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: 'Todos los cursos' }).click();

    await expect(todayBand(page).getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
    await expect.poll(() => bandCalls(api).length).toBe(3);
    expect(new URL(bandCalls(api)[2], 'http://localhost').searchParams.get('course_id')).toBeNull();
  });

  test('cambiar el rango no vuelve a pedir el día ni cambia la banda', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);
    await expect(page.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
    const before = bandCalls(api).length;

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Últimos 7 días' }).click();
    await expect.poll(() => summaryParams(api).get('date_from')).toBe('2026-12-09');

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Personalizado' }).click();
    await expect(page.getByLabel('Desde')).toBeVisible();

    expect(bandCalls(api).length).toBe(before);
    await expect(todayBand(page).getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
  });

  test('un día sin registros lo dice y no muestra cursos', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', BAND_QUERY, EMPTY_TODAY_SUMMARY);
    await go(page, loginAs);

    await expect(todayBand(page).getByText('Sin faltas ni atrasos registrados hoy.')).toBeVisible();
    await expect(todayChips(page)).toHaveCount(0);
  });

  test('dos cambios de curso seguidos dejan la banda con la última respuesta', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', BAND_QUERY, async (_route, url) => {
      const course = url.searchParams.get('course_id');
      if (course === '7') {
        await new Promise((resolve) => setTimeout(resolve, 600));
        return { ...TODAY_COURSE_7, totalAbsences: 999 };
      }
      if (course === '8') {
        return {
          ...TODAY_SUMMARY,
          totalAbsences: 1,
          totalTardies: 0,
          byCourse: [
            {
              course: '8vo A',
              totalAbsences: 1,
              totalTardies: 0,
              justifiedAbsences: 0,
              justifiedTardies: 0,
            },
          ],
        };
      }
      return TODAY_SUMMARY;
    });
    await go(page, loginAs);
    await expect(page.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();
    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '8vo A' }).click();

    await expect(todayBand(page).getByText('1 falta en 8vo A')).toBeVisible();
    await page.waitForTimeout(800);
    await expect(todayBand(page).getByText('1 falta en 8vo A')).toBeVisible();
    await expect(todayBand(page).getByText(/999/)).toHaveCount(0);
  });
});

test.describe('dashboard — banda Hoy: carga y error', () => {
  test('mientras carga el día muestra su aviso y el botón sigue visible', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    let release = (): void => undefined;
    const answered = new Promise<void>((resolve) => {
      release = resolve;
    });
    api.on('GET', BAND_QUERY, async () => {
      await answered;
      return TODAY_SUMMARY;
    });
    await go(page, loginAs);

    const band = todayBand(page);
    await expect(band.getByText('Cargando el día…')).toBeVisible();
    await expect(band).toHaveAttribute('aria-busy', 'true');
    await expect(registerLink(page)).toBeVisible();
    await expect(todayChips(page)).toHaveCount(0);

    release();
    await expect(band.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
  });

  test('si el día falla avisa en la banda, sin aviso emergente, y el período se ve igual', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', BAND_QUERY, { message: 'caído' }, 500);
    await go(page, loginAs);

    const band = todayBand(page);
    await expect(band.getByText('No se pudo cargar el día de hoy.')).toBeVisible();
    await expect(band.getByRole('button', { name: 'Reintentar' })).toBeVisible();
    await expect(toasts(page)).toHaveCount(0);
    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    await expect(page.getByText(/No se pudo cargar/)).toHaveCount(1);
    await expect(toasts(page)).toHaveCount(0);
  });

  test('Reintentar repite solo la petición del día, con el mismo curso', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', BAND_QUERY, { message: 'caído' }, 500);
    await go(page, loginAs);

    await expect(todayBand(page).getByText('No se pudo cargar el día de hoy.')).toBeVisible();

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();
    await expect.poll(() => bandCalls(api).length).toBe(2);

    const bandBefore = bandCalls(api).length;
    const periodBefore = periodCalls(api).length;

    api.on('GET', BAND_QUERY, (_route, url) =>
      url.searchParams.get('course_id') === '7' ? TODAY_COURSE_7 : TODAY_SUMMARY,
    );

    await todayBand(page).getByRole('button', { name: 'Reintentar' }).click();

    await expect(todayBand(page).getByText('2 faltas y 1 atraso en 10mo A')).toBeVisible();
    expect(bandCalls(api).length).toBe(bandBefore + 1);
    expect(periodCalls(api).length).toBe(periodBefore);
    expect(
      new URL(bandCalls(api).at(-1) ?? '', 'http://localhost').searchParams.get('course_id'),
    ).toBe('7');
  });

  test('si falla el período la banda sigue mostrando el día', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, { message: 'caído' }, 500);
    api.on('GET', BAND_QUERY, TODAY_SUMMARY);
    await go(page, loginAs);

    await expect(todayBand(page).getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
    await expect(page.getByRole('main').getByText('No se pudo cargar el resumen.')).toBeVisible();
  });
});

test.describe('dashboard — registrar inasistencias', () => {
  test('el enlace aparece con el módulo y el permiso de creación, y los permisos se piden una vez', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect(registerLink(page)).toBeVisible();
    expect(api.calls.filter((item) => item.path.startsWith('/api/permissions/me')).length).toBe(1);
  });

  test('sin permiso de creación no aparece', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', '/api/permissions/me', ABSENCES_READ_ONLY);
    await go(page, loginAs);

    await expect(page.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
    await expect(registerLink(page)).toHaveCount(0);
  });

  test('sin el módulo de faltas no aparece', async ({ page, api, loginAs }) => {
    mockApi(api);
    await go(page, loginAs, { moduleKeys: ALL_MODULES.filter((key) => key !== 'absences') });

    await expect(page.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
    await expect(registerLink(page)).toHaveCount(0);
  });

  test('si los permisos no se pudieron leer no aparece y no se avisa', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', '/api/permissions/me', { message: 'sin permisos' }, 500);
    await go(page, loginAs);

    await expect(page.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
    await expect(registerLink(page)).toHaveCount(0);
    await expect(page.getByText('sin permisos')).toHaveCount(0);
  });

  test('el superadmin lo ve sin pedir sus permisos', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', '/api/institutions', INSTITUTIONS);
    await go(page, loginAs, { ...SUPERADMIN });

    await expect(registerLink(page)).toBeVisible();
    expect(api.calls.some((item) => item.path.startsWith('/api/permissions/me'))).toBe(false);
  });

  test('abre la pestaña manual', async ({ page, api, loginAs }) => {
    mockApi(api);
    mockAbsencesScreen(api);
    await go(page, loginAs);
    await expect(registerLink(page)).toBeVisible();

    await registerLink(page).click();

    await expect(page).toHaveURL(/\/inspectors\/absences\?/);
    const params = new URL(page.url()).searchParams;
    expect(params.get('tab')).toBe('manual');
    expect(params.get('course')).toBeNull();
    await expect(page.getByRole('tab', { selected: true })).toHaveText(/Registrar\s*$/);
  });

  test('con un curso elegido abre la pestaña manual con ese curso', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    mockAbsencesScreen(api);
    await go(page, loginAs);
    await expect(registerLink(page)).toBeVisible();

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();
    await expect.poll(() => summaryParams(api).get('course_id')).toBe('7');

    await registerLink(page).click();

    await expect(page).toHaveURL(/\/inspectors\/absences\?/);
    const params = new URL(page.url()).searchParams;
    expect(params.get('tab')).toBe('manual');
    expect(params.get('course')).toBe('7');
    await expect(page.getByRole('tab', { selected: true })).toHaveText(/Registrar\s*$/);
    expect(
      api.calls.some(
        (item) => item.path.startsWith('/api/enrollments') && item.path.includes('course_id=7'),
      ),
    ).toBe(true);
  });

  test('el superadmin abre la pestaña manual, no la de foto', async ({ page, api, loginAs }) => {
    mockApi(api);
    mockAbsencesScreen(api);
    api.on('GET', '/api/institutions', INSTITUTIONS);
    await go(page, loginAs, { ...SUPERADMIN });
    await expect(registerLink(page)).toBeVisible();

    await registerLink(page).click();

    await expect(page).toHaveURL(/\/inspectors\/absences\?/);
    expect(new URL(page.url()).searchParams.get('tab')).toBe('manual');
    await expect(page.getByRole('tab', { selected: true })).toHaveText(/Registrar\s*$/);
  });
});

test.describe('dashboard — banda Hoy: colores', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`la banda usa los tokens de acento del tema ${theme}`, async ({ page, api, loginAs }) => {
      await page.addInitScript((dark) => {
        localStorage.setItem('darkMode', String(dark));
      }, theme === 'dark');
      mockApi(api);
      await go(page, loginAs);

      const band = todayBand(page);
      const headline = band.getByText('7 faltas y 5 atrasos en 4 cursos');
      const date = band.getByText('Hoy, martes 15 de diciembre');
      const chip = todayChips(page).first();
      const chipName = chip.getByText('10mo A', { exact: true });
      const chipCounts = chip.getByText('3 F', { exact: true });
      const action = registerLink(page);

      await expect(chipCounts).toBeVisible();

      const accSoft = await tokenColor(page, '--color-acc-soft');
      const ink = await tokenColor(page, '--color-ink');
      const accInk = await tokenColor(page, '--color-acc-ink');
      const acc = await tokenColor(page, '--color-acc');
      const onAcc = await tokenColor(page, '--color-on-acc');

      const bandBackground = await styleOf(band, 'background-color');
      const headlineColor = await styleOf(headline, 'color');
      const dateColor = await styleOf(date, 'color');
      const chipBackground = await styleOf(chip, 'background-color');
      const chipNameColor = await styleOf(chipName, 'color');
      const chipCountsColor = await styleOf(chipCounts, 'color');
      const actionBackground = await styleOf(action, 'background-color');
      const actionColor = await styleOf(action, 'color');

      expect(bandBackground).toBe(accSoft);
      expect(headlineColor).toBe(ink);
      expect(dateColor).toBe(accInk);
      expect(chipNameColor).toBe(ink);
      expect(chipCountsColor).toBe(accInk);
      expect(actionBackground).toBe(acc);
      expect(actionColor).toBe(onAcc);

      const pairs: [string, string, string][] = [
        ['titular sobre banda', headlineColor, bandBackground],
        ['fecha sobre banda', dateColor, bandBackground],
        ['nombre del curso sobre chip', chipNameColor, chipBackground],
        ['conteo del chip sobre chip', chipCountsColor, chipBackground],
        ['texto del botón sobre botón', actionColor, actionBackground],
      ];
      for (const [name, foreground, background] of pairs) {
        expect(contrastRatio(foreground, background), name).toBeGreaterThanOrEqual(4.5);
      }

      // La banda no usa los tokens del panel de marca del login.
      const brandPanel = await tokenColor(page, '--color-brand-panel');
      const onBrandPanel = await tokenColor(page, '--color-on-brand-panel');
      const onBrandPanel2 = await tokenColor(page, '--color-on-brand-panel-2');
      for (const color of [
        bandBackground,
        headlineColor,
        dateColor,
        chipNameColor,
        chipCountsColor,
      ]) {
        expect([brandPanel, onBrandPanel, onBrandPanel2]).not.toContain(color);
      }
    });
  }

  test('cambiar de tema con la pantalla abierta cambia los colores de la banda', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);
    await expect(page.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();

    const lightBackground = await styleOf(todayBand(page), 'background-color');
    expect(lightBackground).toBe(await tokenColor(page, '--color-acc-soft'));

    await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();

    const darkAccSoft = await tokenColor(page, '--color-acc-soft');
    expect(darkAccSoft).not.toBe(lightBackground);
    await expect.poll(() => styleOf(todayBand(page), 'background-color')).toBe(darkAccSoft);
  });
});

test.describe('dashboard — banda Hoy: distribución', () => {
  test('en escritorio la banda va entre los filtros y "Para atender" @responsive', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await page.setViewportSize({ width: 1440, height: 900 });
    await go(page, loginAs);
    await expect(page.getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
    // La banda aparece antes que el resumen del período: hasta que "Para atender"
    // no está en pantalla el resto de la página sigue moviendo el layout.
    await expect(page.getByText('Segundo trimestre · del 1 al 15 de diciembre')).toBeVisible();
    await expect(attentionCard(page)).toBeVisible();

    // Las cinco cajas se leen en una sola pasada del navegador, así todas
    // corresponden al mismo instante del layout.
    const layout = () =>
      page.evaluate(() => {
        const box = (element: Element | null | undefined) => {
          if (!element) return null;
          const rect = element.getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        };
        const band = document.querySelector('section[aria-label="Hoy"]');
        const filters = Array.from(document.querySelectorAll('button')).find((button) =>
          (button.getAttribute('aria-label') ?? '').startsWith('Rango de fechas'),
        );
        const attention = Array.from(document.querySelectorAll('section')).find((section) =>
          Array.from(section.querySelectorAll('h2')).some(
            (heading) => heading.textContent?.trim() === 'Para atender',
          ),
        );
        const headline = Array.from(band?.querySelectorAll('p') ?? []).find(
          (paragraph) => paragraph.textContent?.trim() === '7 faltas y 5 atrasos en 4 cursos',
        );
        const action = Array.from(band?.querySelectorAll('a') ?? []).find((link) =>
          link.textContent?.includes('Registrar inasistencias'),
        );
        return {
          filters: box(filters),
          band: box(band),
          attention: box(attention),
          headline: box(headline),
          action: box(action),
        };
      });

    await expect
      .poll(async () => {
        const { filters, band, attention, headline, action } = await layout();
        if (!filters || !band || !attention || !headline || !action) {
          return { belowFilters: false, aboveAttention: false, actionRightOfHeadline: false };
        }
        return {
          belowFilters: band.y >= filters.y + filters.height,
          aboveAttention: band.y + band.height <= attention.y,
          actionRightOfHeadline: action.x >= headline.x + headline.width,
        };
      })
      .toEqual({ belowFilters: true, aboveAttention: true, actionRightOfHeadline: true });
  });

  test('en móvil la banda sigue a los filtros y el botón ocupa el ancho @responsive', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', BAND_QUERY, {
      ...TODAY_SUMMARY,
      totalAbsences: 50,
      totalTardies: 25,
      byCourse: MANY_TODAY_COURSES,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, loginAs);
    await expect(todayChips(page)).toHaveCount(25);
    // Hasta que "Para atender" y el período están en pantalla el layout sigue
    // moviéndose; las cajas se leen juntas y se reintenta hasta que se asiente.
    await expect(page.getByText('Segundo trimestre · del 1 al 15 de diciembre')).toBeVisible();
    await expect(attentionCard(page)).toBeVisible();

    const layout = () =>
      page.evaluate(() => {
        const box = (element: Element | null | undefined) => {
          if (!element) return null;
          const rect = element.getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        };
        const band = document.querySelector('section[aria-label="Hoy"]');
        const filters = Array.from(document.querySelectorAll('button')).find((button) =>
          (button.getAttribute('aria-label') ?? '').startsWith('Rango de fechas'),
        );
        const headline = Array.from(band?.querySelectorAll('p') ?? []).find(
          (paragraph) => paragraph.textContent?.trim() === '50 faltas y 25 atrasos en 25 cursos',
        );
        const action = Array.from(band?.querySelectorAll('a') ?? []).find((link) =>
          link.textContent?.includes('Registrar inasistencias'),
        );
        return {
          filters: box(filters),
          band: box(band),
          headline: box(headline),
          action: box(action),
        };
      });

    await expect
      .poll(async () => {
        const { filters, band, headline, action } = await layout();
        if (!filters || !band || !headline || !action) return null;
        return {
          belowFilters: band.y >= filters.y + filters.height,
          actionBelowHeadline: action.y >= headline.y + headline.height,
          actionFullWidth: Math.abs(action.width - (band.width - 40)) <= 1,
          actionTall: action.height >= 44,
        };
      })
      .toEqual({
        belowFilters: true,
        actionBelowHeadline: true,
        actionFullWidth: true,
        actionTall: true,
      });

    await expect.poll(() => overflow(page)).toEqual({ document: 0, main: 0 });
  });
});

// ----- Comparación con el período anterior -----

const periodSummaryCard = (page: Page) =>
  page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: /Segundo trimestre|Últimos \d+ días/ }) });

const absence = (
  id: number,
  enrollmentId: number,
  studentName: string,
  course: string,
  date: string,
) => ({
  id,
  enrollmentId,
  date,
  type: 'F',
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

const KEVIN_ABSENCES = [
  absence(1, 101, 'Kevin Naula Pintado', '10mo A', '2026-11-26'),
  absence(2, 101, 'Kevin Naula Pintado', '10mo A', '2026-11-27'),
  absence(3, 101, 'Kevin Naula Pintado', '10mo A', '2026-12-01'),
];

const ANA_ABSENCES = [absence(4, 102, 'Ana Ruiz', '8vo A', '2026-12-02')];

const NINE_ABSENCES = [
  ...KEVIN_ABSENCES,
  ...ANA_ABSENCES,
  absence(5, 103, 'Mateo Guamán Loja', '1ro BGU A', '2026-12-03'),
  absence(6, 103, 'Mateo Guamán Loja', '1ro BGU A', '2026-12-04'),
  absence(7, 104, 'Valentina Sarmiento Ochoa', '10mo A', '2026-12-07'),
  absence(8, 105, 'Josué Peralta Vintimilla', '3ro BGU B', '2026-12-08'),
  absence(9, 106, 'Camila Tenesaca Uyaguari', '9no A', '2026-12-09'),
];

const TEN_STUDENT_ABSENCES = Array.from({ length: 10 }, (_, index) =>
  absence(100 + index, 200 + index, `Estudiante ${index + 1} de Prueba`, '10mo A', '2026-11-26'),
);

test.describe('dashboard — comparación: peticiones', () => {
  test('al abrir pide los días sin clases y después el resumen del período anterior', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect.poll(() => previousPaths(api).length).toBe(1);
    expect(nonSchoolCalls(api)).toHaveLength(1);

    const days = new URL(nonSchoolCalls(api)[0], 'http://localhost').searchParams;
    expect(days.get('date_from')).toBe('2025-12-15');
    expect(days.get('date_to')).toBe('2026-12-15');

    const previous = new URL(previousPaths(api)[0], 'http://localhost').searchParams;
    expect(previous.get('academic_year_id')).toBe('1');
    expect(previous.get('course_id')).toBeNull();
    expect(previous.get('date_from')).toBe('2026-11-16');
    expect(previous.get('date_to')).toBe('2026-11-30');
  });

  test('con un curso elegido el resumen del período anterior lleva ese curso', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();

    await expect.poll(() => previousPaths(api).length).toBe(2);
    const params = new URL(previousPaths(api)[1], 'http://localhost').searchParams;
    expect(params.get('course_id')).toBe('7');
    expect(params.get('date_from')).toBe('2026-11-16');
  });

  test('con "Ayer" la comparación es el día hábil anterior y no el propio rango', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Ayer' }).click();

    // La llamada principal del rango es la de ayer, no la de su comparación.
    await expect.poll(() => summaryParams(api).get('date_from')).toBe('2026-12-14');
    expect(summaryParams(api).get('date_to')).toBe('2026-12-14');

    await expect.poll(() => previousPaths(api).length).toBe(2);
    const previous = new URL(previousPaths(api).at(-1) ?? '', 'http://localhost').searchParams;
    expect(previous.get('date_from')).toBe('2026-12-11');
    expect(previous.get('date_to')).toBe('2026-12-13');
    await expect(page.getByText('vs. el día hábil anterior')).toHaveCount(2);
  });

  test('con el año completo no se pide ninguna comparación', async ({ page, api, loginAs }) => {
    mockApi(api);
    await go(page, loginAs);
    await expect(page.getByText('+9', { exact: true })).toBeVisible();

    const daysBefore = nonSchoolCalls(api).length;
    const previousBefore = previousPaths(api).length;

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Año completo' }).click();
    await expect.poll(() => summaryParams(api).get('date_from')).toBeNull();

    await expect(page.getByText('vs. los 11 días hábiles anteriores')).toHaveCount(0);
    await expect(
      page.getByRole('columnheader', { name: 'Faltas vs. período anterior' }),
    ).toHaveCount(0);
    await expect(page.getByText('10mo A duplicó sus atrasos')).toHaveCount(0);
    expect(nonSchoolCalls(api)).toHaveLength(daysBefore);
    expect(previousPaths(api)).toHaveLength(previousBefore);
  });

  test('con un personalizado incompleto no se pide ninguna comparación', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);
    await expect(page.getByText('+9', { exact: true })).toBeVisible();

    const daysBefore = nonSchoolCalls(api).length;
    const previousBefore = previousPaths(api).length;

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Personalizado' }).click();
    await expect(page.getByText('Elige la fecha Desde y Hasta para ver el período.')).toBeVisible();

    expect(nonSchoolCalls(api)).toHaveLength(daysBefore);
    expect(previousPaths(api)).toHaveLength(previousBefore);
  });

  test('si la comparación falla se avisa en la tarjeta del período, sin aviso emergente', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', /^\/api\/non-school-days/, { message: 'caído' }, 500);
    await go(page, loginAs);

    await expect(page.getByText('No se pudo comparar con el período anterior.')).toBeVisible();
    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    await expect(todayBand(page).getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
    await expect(page.locator('table tbody tr')).toHaveCount(8);
    await expect(toasts(page)).toHaveCount(0);
    await expect(page.getByText('+9', { exact: true })).toHaveCount(0);

    const summariesBefore = summaryCalls(api).length;
    const daysBefore = nonSchoolCalls(api).length;
    api.on('GET', /^\/api\/non-school-days/, []);

    await periodSummaryCard(page).getByRole('button', { name: 'Reintentar' }).click();

    await expect(page.getByText('+9', { exact: true })).toBeVisible();
    await expect(page.getByText('No se pudo comparar con el período anterior.')).toHaveCount(0);
    expect(nonSchoolCalls(api)).toHaveLength(daysBefore + 1);
    expect(summaryCalls(api)).toHaveLength(summariesBefore);
  });

  test('si falla el resumen del período anterior, Reintentar lo repite y sigue siendo comparación', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', PREVIOUS_QUERY, { message: 'caído' }, 500);
    await go(page, loginAs);

    await expect(page.getByText('No se pudo comparar con el período anterior.')).toBeVisible();
    await expect.poll(() => previousPaths(api).length).toBe(1);

    const summariesBefore = summaryCalls(api).length;
    api.on('GET', PREVIOUS_QUERY, PREVIOUS_SUMMARY);

    await periodSummaryCard(page).getByRole('button', { name: 'Reintentar' }).click();

    await expect(page.getByText('+9', { exact: true })).toBeVisible();
    await expect.poll(() => previousPaths(api).length).toBe(2);
    expect(summaryCalls(api)).toHaveLength(summariesBefore);
  });

  test('una respuesta del período anterior que llega tarde se descarta', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    let first = true;
    api.on('GET', PREVIOUS_QUERY, async () => {
      if (first) {
        first = false;
        await new Promise((resolve) => setTimeout(resolve, 700));
        return { ...PREVIOUS_SUMMARY, totalAbsences: 999, byCourse: [] };
      }
      return PREVIOUS_SUMMARY;
    });
    await go(page, loginAs);
    await expect(page.getByText('27 de 74 faltas')).toBeVisible();

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Últimos 15 días' }).click();

    await expect(page.getByText('+9', { exact: true })).toBeVisible();
    await page.waitForTimeout(900);
    await expect(page.getByText('+9', { exact: true })).toBeVisible();
    await expect(page.getByText('−925', { exact: true })).toHaveCount(0);
  });

  test('mientras la comparación carga no se ve ninguna diferencia', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    // La respuesta del período anterior queda retenida hasta que el test
    // termina de mirar la pantalla en estado de carga.
    let releasePrevious!: () => void;
    const previousHeld = new Promise<void>((resolve) => (releasePrevious = resolve));
    api.on('GET', PREVIOUS_QUERY, async () => {
      await previousHeld;
      return PREVIOUS_SUMMARY;
    });
    await go(page, loginAs);

    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    await expect.poll(() => previousPaths(api).length).toBe(1);
    await expect(page.getByText('vs. los 11 días hábiles anteriores')).toHaveCount(0);
    await expect(page.getByText('+9', { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole('columnheader', { name: 'Faltas vs. período anterior' }),
    ).toHaveCount(0);
    await expect(page.getByText('No se pudo comparar con el período anterior.')).toHaveCount(0);

    releasePrevious();
    await expect(page.getByText('+9', { exact: true })).toBeVisible();
  });

  test('si falla la comparación y las faltas sin justificar, la banda y el período siguen en pantalla', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', /^\/api\/non-school-days/, { message: 'caído' }, 500);
    api.on('GET', /^\/api\/absences/, { message: 'caído' }, 500);
    await go(page, loginAs);

    await expect(page.getByText('No se pudo comparar con el período anterior.')).toBeVisible();
    await expect(
      attentionCard(page).getByText('No se pudieron cargar las faltas sin justificar.'),
    ).toBeVisible();
    await expect(todayBand(page).getByText('7 faltas y 5 atrasos en 4 cursos')).toBeVisible();
    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    await expect(page.locator('table tbody tr')).toHaveCount(8);
    await expect(toasts(page)).toHaveCount(0);
  });
});

test.describe('dashboard — comparación: diferencias', () => {
  test('los KPI de faltas y atrasos muestran su diferencia con su flecha', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    const card = periodSummaryCard(page);
    await expect(card.getByText('+9', { exact: true })).toBeVisible();
    await expect(card.getByText('−4', { exact: true })).toBeVisible();
    await expect(card.getByText('vs. los 11 días hábiles anteriores')).toHaveCount(2);
    await expect(card.getByText('trending_up', { exact: true })).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    await expect(card.getByText('trending_down', { exact: true })).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    await expect(card.getByText('Sin cambio', { exact: true })).toHaveCount(0);
  });

  test('cuando los totales son iguales el KPI dice "Sin cambio"', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', PREVIOUS_QUERY, {
      ...PREVIOUS_SUMMARY,
      totalAbsences: 74,
      totalTardies: 31,
    });
    await go(page, loginAs);

    const card = periodSummaryCard(page);
    await expect(card.getByText('Sin cambio', { exact: true })).toHaveCount(2);
    await expect(card.getByText('trending_flat', { exact: true })).toHaveCount(2);
    await expect(card.getByText('vs. los 11 días hábiles anteriores')).toHaveCount(2);
  });

  test('con "Últimos 15 días" el texto nombra los días del preset', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Últimos 15 días' }).click();

    await expect(page.getByText('vs. 15 días anteriores')).toHaveCount(2);
    await expect(page.getByText('+9', { exact: true })).toBeVisible();
  });

  test('la columna de cursos muestra la diferencia de cada fila', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    const table = coursesCard(page);
    await expect(
      table.getByRole('columnheader', { name: 'Faltas vs. período anterior' }),
    ).toBeVisible();

    const row = (name: string) => table.getByRole('row', { name: new RegExp(name) });
    await expect(row('10mo A').getByText('+5', { exact: true })).toBeVisible();
    await expect(row('2do BGU A').getByText('−2', { exact: true })).toBeVisible();
    await expect(row('1ro BGU A').getByText('igual', { exact: true })).toBeVisible();
    await expect(row('8vo B').getByText('−6', { exact: true })).toBeVisible();
    await expect(row('3ro BGU A').getByText('+7', { exact: true })).toBeVisible();
    await expect(table.getByText('arrow_upward', { exact: true }).first()).toHaveAttribute(
      'aria-hidden',
      'true',
    );
  });

  test('en móvil el texto de los KPI dice "antes" @responsive', async ({ page, api, loginAs }) => {
    mockApi(api);
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, loginAs);

    await expect(page.getByText('vs. 11 días hábiles antes')).toHaveCount(2);
    await expect(page.getByText('+9', { exact: true })).toBeVisible();
  });
});

test.describe('dashboard — comparación: avisos de duplicó', () => {
  test('un curso que duplicó sus atrasos y uno que subió desde cero aparecen en "Para atender"', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    const card = attentionCard(page);
    await expect(card.getByText('10mo A duplicó sus atrasos')).toBeVisible();
    await expect(
      card.getByText('6 atrasos en este trimestre; 3 en los 11 días hábiles anteriores'),
    ).toBeVisible();
    await expect(card.getByText('3ro BGU B subió sus atrasos')).toBeVisible();
    await expect(
      card.getByText('5 atrasos en este trimestre; ninguno en los 11 días hábiles anteriores'),
    ).toBeVisible();
    await expect(card.getByText('3ro BGU A subió sus faltas')).toBeVisible();
  });

  test('sin registros en el período anterior no hay avisos, pero sí diferencias', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', PREVIOUS_QUERY, {
      ...PREVIOUS_SUMMARY,
      totalAbsences: 0,
      totalTardies: 0,
      byCourse: [],
    });
    await go(page, loginAs);

    await expect(page.getByText('+74', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'Faltas vs. período anterior' }),
    ).toBeVisible();
    await expect(attentionCard(page).getByText(/duplicó|subió/)).toHaveCount(0);
  });

  test('"Ver curso" elige el curso, recarga todo y deja el foco en la pastilla', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    const item = attentionCard(page)
      .locator('li')
      .filter({ hasText: '10mo A duplicó sus atrasos' });
    await item.getByRole('button', { name: 'Ver curso' }).click();

    await expect(page.getByRole('button', { name: /Curso, 10mo A/ })).toBeVisible();
    await expect.poll(() => summaryParams(api).get('course_id')).toBe('7');
    await expect
      .poll(() =>
        new URL(bandCalls(api).at(-1) ?? '', 'http://localhost').searchParams.get('course_id'),
      )
      .toBe('7');
    await expect
      .poll(() =>
        new URL(previousPaths(api).at(-1) ?? '', 'http://localhost').searchParams.get('course_id'),
      )
      .toBe('7');
    await expect(page).toHaveURL(/\/inspectors\/dashboard/);
    await expect(page.getByRole('button', { name: /Curso, 10mo A/ })).toBeFocused();
  });

  test('sin un curso con ese nombre, o con el curso ya elegido, no se ofrece "Ver curso"', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    const unknown = attentionCard(page)
      .locator('li')
      .filter({ hasText: '3ro BGU B subió sus atrasos' });
    await expect(unknown.getByRole('button', { name: 'Ver curso' })).toHaveCount(0);

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();

    const chosen = attentionCard(page)
      .locator('li')
      .filter({ hasText: '10mo A duplicó sus atrasos' });
    await expect(chosen).toBeVisible();
    await expect(chosen.getByRole('button', { name: 'Ver curso' })).toHaveCount(0);
  });
});

test.describe('dashboard — faltas sin justificar de hace más de 3 días', () => {
  test('pide las faltas sin justificar hasta hace cuatro días y sigue al curso', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect.poll(() => absenceCalls(api).length).toBe(1);
    const params = new URL(absenceCalls(api)[0], 'http://localhost').searchParams;
    expect(params.get('type')).toBe('F');
    expect(params.get('is_justified')).toBe('false');
    expect(params.get('academic_year_id')).toBe('1');
    expect(params.get('date_to')).toBe('2026-12-11');
    expect(params.get('course_id')).toBeNull();

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();

    await expect.poll(() => absenceCalls(api).length).toBe(2);
    expect(new URL(absenceCalls(api)[1], 'http://localhost').searchParams.get('course_id')).toBe(
      '7',
    );
  });

  test('el aviso cuenta las faltas y nombra la más antigua', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, NINE_ABSENCES);
    await go(page, loginAs);

    const card = attentionCard(page);
    await expect(card.getByText('9 faltas sin justificar de hace más de 3 días')).toBeVisible();
    await expect(card.getByText('La más antigua es del 26 de noviembre')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Revisar' })).toBeVisible();
  });

  test('con una sola falta el aviso usa el singular', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, [
      absence(1, 101, 'Kevin Naula Pintado', '10mo A', '2026-12-02'),
    ]);
    await go(page, loginAs);

    const card = attentionCard(page);
    await expect(card.getByText('1 falta sin justificar de hace más de 3 días')).toBeVisible();
    await expect(card.getByText('Es del 2 de diciembre')).toBeVisible();
  });

  test('una falta de otro año lleva el año', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, [
      absence(1, 101, 'Kevin Naula Pintado', '10mo A', '2025-11-26'),
      absence(2, 101, 'Kevin Naula Pintado', '10mo A', '2025-11-27'),
    ]);
    await go(page, loginAs);

    await expect(
      attentionCard(page).getByText('La más antigua es del 26 de noviembre de 2025'),
    ).toBeVisible();
  });

  test('sin faltas sin justificar no hay aviso', async ({ page, api, loginAs }) => {
    mockApi(api);
    await go(page, loginAs);

    await expect.poll(() => absenceCalls(api).length).toBe(1);
    await expect(
      attentionCard(page).getByText(/faltas sin justificar de hace más de 3 días/),
    ).toHaveCount(0);
  });

  test('cambiar el rango no vuelve a pedir las faltas sin justificar', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);
    await expect.poll(() => absenceCalls(api).length).toBe(1);

    await page.getByRole('button', { name: /Rango de fechas/ }).click();
    await page.getByRole('menuitemradio', { name: 'Últimos 7 días' }).click();
    await expect.poll(() => summaryParams(api).get('date_from')).toBe('2026-12-09');

    expect(absenceCalls(api)).toHaveLength(1);
  });

  test('sin permiso de lectura de faltas no se piden ni se muestran', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', '/api/permissions/me', CITACIONES_READ_CREATE);
    await go(page, loginAs);

    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    expect(absenceCalls(api)).toHaveLength(0);
    await expect(
      attentionCard(page).getByText(/faltas sin justificar de hace más de 3 días/),
    ).toHaveCount(0);
  });

  test('si los permisos no se pudieron leer no se piden las faltas', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', '/api/permissions/me', { message: 'caído' }, 500);
    await go(page, loginAs);

    await expect(page.getByText('27 de 74 faltas')).toBeVisible();
    expect(absenceCalls(api)).toHaveLength(0);
  });

  test('el superadmin las pide sin consultar sus permisos', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', '/api/institutions', INSTITUTIONS);
    await go(page, loginAs, { ...SUPERADMIN });

    await expect.poll(() => absenceCalls(api).length).toBe(1);
    expect(api.calls.some((item) => item.path.startsWith('/api/permissions/me'))).toBe(false);
  });

  test('si fallan se avisa en "Para atender" y Reintentar repite solo esa petición', async ({
    page,
    api,
    loginAs,
    consoleErrors,
  }) => {
    consoleErrors.allow(/500 \(Internal Server Error\)/);
    mockApi(api);
    api.on('GET', /^\/api\/absences/, { message: 'caído' }, 500);
    await go(page, loginAs);

    const card = attentionCard(page);
    await expect(card.getByText('No se pudieron cargar las faltas sin justificar.')).toBeVisible();
    await expect(toasts(page)).toHaveCount(0);

    const summariesBefore = summaryCalls(api).length;
    const daysBefore = nonSchoolCalls(api).length;
    const absencesBefore = absenceCalls(api).length;
    api.on('GET', /^\/api\/absences/, NINE_ABSENCES);

    await card.getByRole('button', { name: 'Reintentar' }).click();

    await expect(card.getByText('9 faltas sin justificar de hace más de 3 días')).toBeVisible();
    expect(absenceCalls(api)).toHaveLength(absencesBefore + 1);
    expect(summaryCalls(api)).toHaveLength(summariesBefore);
    expect(nonSchoolCalls(api)).toHaveLength(daysBefore);
  });
});

test.describe('dashboard — lista de "Revisar"', () => {
  test('"Revisar" abre la lista agrupada por estudiante y "Ocultar" la cierra', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, [...KEVIN_ABSENCES, ...ANA_ABSENCES]);
    await go(page, loginAs);

    const card = attentionCard(page);
    const rows = card
      .locator('li')
      .filter({ has: page.getByRole('link', { name: 'Justificar' }) })
      .filter({ hasNot: page.locator('li') });
    const toggle = card.getByRole('button', { name: 'Revisar' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(rows).toHaveCount(0);

    await toggle.click();

    await expect(card.getByRole('button', { name: 'Ocultar' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).getByText('Kevin Naula Pintado')).toBeVisible();
    await expect(
      rows.nth(0).getByText('10mo A · 3 faltas · desde el 26 de noviembre'),
    ).toBeVisible();
    await expect(rows.nth(1).getByText('Ana Ruiz')).toBeVisible();
    await expect(rows.nth(1).getByText('8vo A · 1 falta · desde el 2 de diciembre')).toBeVisible();

    const kevin = await rows.nth(0).boundingBox();
    const ana = await rows.nth(1).boundingBox();
    expect(kevin!.y).toBeLessThan(ana!.y);

    await card.getByRole('button', { name: 'Ocultar' }).click();

    await expect(card.getByRole('button', { name: 'Revisar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(rows).toHaveCount(0);
  });

  test('cambiar de curso cierra la lista desplegada', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, [...KEVIN_ABSENCES, ...ANA_ABSENCES]);
    await go(page, loginAs);

    const card = attentionCard(page);
    await card.getByRole('button', { name: 'Revisar' }).click();
    await expect(card.getByRole('button', { name: 'Ocultar' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(card.getByRole('link', { name: 'Justificar' })).toHaveCount(2);

    await page.getByRole('button', { name: /Curso/ }).click();
    await page.getByRole('menuitemradio', { name: '10mo A' }).click();

    await expect(card.getByRole('button', { name: 'Revisar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(card.getByRole('link', { name: 'Justificar' })).toHaveCount(0);
  });

  test('"Justificar" abre las justificaciones del curso y la matrícula del estudiante', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    mockAbsencesScreen(api);
    api.on('GET', /^\/api\/absences/, KEVIN_ABSENCES);
    api.on('GET', /^\/api\/justifications/, []);
    await go(page, loginAs);

    await attentionCard(page).getByRole('button', { name: 'Revisar' }).click();

    const link = attentionCard(page).getByRole('link', { name: 'Justificar' });
    await expect(link).toHaveAttribute(
      'href',
      /\/inspectors\/justifications\?course=7&enrollmentId=101/,
    );

    await link.click();

    await expect(page).toHaveURL(/\/inspectors\/justifications/);
    await expect
      .poll(() =>
        api.calls.some(
          (item) =>
            item.path.startsWith('/api/justifications') && item.path.includes('course_id=7'),
        ),
      )
      .toBe(true);
  });

  test('sin el módulo de justificaciones, o sin un curso con ese nombre, no hay "Justificar"', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, [
      ...KEVIN_ABSENCES,
      absence(9, 109, 'Josué Peralta Vintimilla', '3ro BGU B', '2026-12-02'),
    ]);
    await go(page, loginAs, {
      moduleKeys: ALL_MODULES.filter((module) => module !== 'justifications'),
    });

    await attentionCard(page).getByRole('button', { name: 'Revisar' }).click();
    await expect(attentionCard(page).getByRole('link', { name: 'Justificar' })).toHaveCount(0);
  });

  test('un curso que no está en el filtro deja la fila sin "Justificar"', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, [
      ...KEVIN_ABSENCES,
      absence(9, 109, 'Josué Peralta Vintimilla', '3ro BGU B', '2026-12-02'),
    ]);
    await go(page, loginAs);

    await attentionCard(page).getByRole('button', { name: 'Revisar' }).click();

    const card = attentionCard(page);
    await expect(card.getByRole('link', { name: 'Justificar' })).toHaveCount(1);
    const row = card
      .locator('li')
      .filter({ hasText: 'Josué Peralta Vintimilla' })
      .filter({ hasNot: page.getByRole('link', { name: 'Justificar' }) });
    await expect(row).toHaveCount(1);
  });
});

test.describe('dashboard — orden de "Para atender"', () => {
  test('van la alerta de 5 o más faltas, las faltas antiguas y los avisos de duplicó', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, [...KEVIN_ABSENCES, ...ANA_ABSENCES]);
    await go(page, loginAs);

    const card = attentionCard(page);
    const alert = card.getByText('3 estudiantes tienen 5 o más faltas sin justificar');
    const old = card.getByText('4 faltas sin justificar de hace más de 3 días');
    const doubled = card.getByText('10mo A duplicó sus atrasos');

    await expect(alert).toBeVisible();
    await expect(old).toBeVisible();
    await expect(doubled).toBeVisible();

    const alertBox = await alert.boundingBox();
    const oldBox = await old.boundingBox();
    const doubledBox = await doubled.boundingBox();
    expect(alertBox!.y).toBeLessThan(oldBox!.y);
    expect(oldBox!.y).toBeLessThan(doubledBox!.y);

    await expect(
      card.getByText('Nada pendiente: ningún estudiante tiene 5 o más faltas sin justificar'),
    ).toHaveCount(0);
  });

  test('con solo avisos de duplicó no se muestra el texto de "nada pendiente"', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', /^\/api\/dashboard\/summary/, (_route, url) =>
      isBandQuery(url) ? TODAY_SUMMARY : { ...SUMMARY, topStudents: [] },
    );
    api.on('GET', PREVIOUS_QUERY, PREVIOUS_SUMMARY);
    await go(page, loginAs);

    const card = attentionCard(page);
    await expect(card.getByText('10mo A duplicó sus atrasos')).toBeVisible();
    await expect(
      card.getByText('Nada pendiente: ningún estudiante tiene 5 o más faltas sin justificar'),
    ).toHaveCount(0);
  });
});

test.describe('dashboard — comparación: colores y tamaños', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`las diferencias usan los tokens del tema ${theme}`, async ({ page, api, loginAs }) => {
      await page.addInitScript((dark) => {
        localStorage.setItem('darkMode', String(dark));
      }, theme === 'dark');
      mockApi(api);
      await go(page, loginAs);

      const up = periodSummaryCard(page).getByText('+9', { exact: true });
      const down = periodSummaryCard(page).getByText('−4', { exact: true });
      const equal = coursesCard(page).getByText('igual', { exact: true });

      const bad = await tokenColor(page, '--color-bad');
      const good = await tokenColor(page, '--color-good');
      const muted = await tokenColor(page, '--color-muted');
      const card = await tokenColor(page, '--color-card');

      expect(await styleOf(up, 'color')).toBe(bad);
      expect(await styleOf(down, 'color')).toBe(good);
      expect(await styleOf(equal, 'color')).toBe(muted);

      for (const [name, color] of [
        ['sube', bad],
        ['baja', good],
        ['igual', muted],
      ] as const) {
        expect(contrastRatio(color, card), name).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  test('cambiar de tema cambia los colores de las diferencias sin recargar', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    await go(page, loginAs);

    const up = periodSummaryCard(page).getByText('+9', { exact: true });
    const light = await styleOf(up, 'color');
    expect(light).toBe(await tokenColor(page, '--color-bad'));

    await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();

    const dark = await tokenColor(page, '--color-bad');
    expect(dark).not.toBe(light);
    await expect.poll(() => styleOf(up, 'color')).toBe(dark);
  });

  test('los botones de los avisos miden al menos 44px', async ({ page, api, loginAs }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, KEVIN_ABSENCES);
    await go(page, loginAs);

    const card = attentionCard(page);
    const verCurso = await card.getByRole('button', { name: 'Ver curso' }).first().boundingBox();
    const revisar = await card.getByRole('button', { name: 'Revisar' }).boundingBox();
    expect(verCurso!.height).toBeGreaterThanOrEqual(44);
    expect(revisar!.height).toBeGreaterThanOrEqual(44);

    await card.getByRole('button', { name: 'Revisar' }).click();

    const ocultar = await card.getByRole('button', { name: 'Ocultar' }).boundingBox();
    const justificar = await card.getByRole('link', { name: 'Justificar' }).first().boundingBox();
    expect(ocultar!.height).toBeGreaterThanOrEqual(44);
    expect(justificar!.height).toBeGreaterThanOrEqual(44);
  });

  test('en móvil no hay scroll horizontal con la lista abierta @responsive', async ({
    page,
    api,
    loginAs,
  }) => {
    mockApi(api);
    api.on('GET', /^\/api\/absences/, TEN_STUDENT_ABSENCES);
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, loginAs);

    await expect(page.locator('table tbody tr')).toHaveCount(8);
    await attentionCard(page).getByRole('button', { name: 'Revisar' }).click();
    await expect(attentionCard(page).getByRole('link', { name: 'Justificar' })).toHaveCount(10);

    expect(await overflow(page)).toEqual({ document: 0, main: 0 });

    const cardBox = await attentionCard(page).boundingBox();
    const buttonBox = await attentionCard(page)
      .getByRole('button', { name: 'Ocultar' })
      .boundingBox();
    expect(buttonBox!.x).toBeGreaterThanOrEqual(cardBox!.x);
    expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
  });
});
