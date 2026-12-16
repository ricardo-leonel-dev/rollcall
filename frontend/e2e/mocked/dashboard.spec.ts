import { test, expect, type Page } from '../support/fixtures';
import type { MockApi } from '../support/fixtures';
import { INSTITUTIONS, PERMISSIONS_ALL, SUPERADMIN } from '../support/data';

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

const mockApi = (api: MockApi): void => {
  api
    .on('GET', /^\/api\/quarters/, QUARTERS)
    .on('GET', /^\/api\/courses(\?|$)/, COURSES)
    .on('GET', /^\/api\/dashboard\/summary/, SUMMARY)
    .on('GET', '/api/permissions/me', PERMISSIONS_ALL)
    .on('GET', /^\/api\/citations/, ROSTER)
    .on('GET', '/api/citation-reasons', []);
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

const summaryParams = (api: MockApi): URLSearchParams => {
  const call = api.calls.filter((item) => item.path.startsWith('/api/dashboard/summary')).at(-1);
  return new URL(call?.path ?? '', 'http://localhost').searchParams;
};

const summaryCalls = (api: MockApi): string[] =>
  api.calls
    .filter((item) => item.path.startsWith('/api/dashboard/summary'))
    .map((item) => item.path);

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
    await expect(page.getByText('Faltas vs. período anterior')).toHaveCount(0);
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

    expect(await overflow(page)).toEqual({ document: 0, main: 0 });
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
    api.on('GET', /^\/api\/dashboard\/summary/, async () => {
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
    api.on('GET', /^\/api\/dashboard\/summary/, async () => {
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
    test(`no aparece la banda Hoy, las tendencias ni la exportación para ${role}`, async ({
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

      await expect(page.getByText(/^Hoy,/)).toHaveCount(0);
      await expect(page.getByText('Registrar inasistencias')).toHaveCount(0);
      await expect(page.getByText(/vs\. .* anteriores/)).toHaveCount(0);
      await expect(page.getByText('Exportar a Excel')).toHaveCount(0);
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
