// Las reglas del dashboard rediseñado: saludo, subtítulo de contexto, menú de
// rangos, KPIs del período, días del gráfico, alertas, franja de 10 días,
// tabla de cursos y los parámetros de "Ver todo".
//
//   node --test tests/dashboard_view.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FE_ROOT = resolve(__dirname, '..');

const view = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/features/dashboard/dashboard-view.ts')).href
);

const {
  greeting,
  resolvePresetRange,
  initialRange,
  rangeMenuSections,
  rangeLabel,
  formatRangePhrase,
  contextSubtitle,
  validateCustomRange,
  customRangeState,
  normalizeSummary,
  periodKpis,
  chartDays,
  chartBarLabel,
  chartSummaryText,
  alertStudents,
  alertTitle,
  stripDays,
  studentStrip,
  stripLabel,
  courseRows,
  seeAllQueryParams,
  todayHeading,
  todayHeadline,
  todayChips,
  registerQueryParams,
  comparisonLookup,
  previousPeriod,
  comparisonWords,
  delta,
  doubledItems,
  courseIdByName,
  oldUnjustifiedCutoff,
  longDate,
  oldUnjustified,
} = view;

const { canRegisterAbsences } = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/permission.util.ts')).href
);

const quarter = (id, name, startDate, endDate) => ({
  id,
  academicYearId: 1,
  institutionId: 1,
  name,
  sequenceNumber: id,
  startDate,
  endDate,
  description: null,
  isActive: true,
  createdAt: '',
  updatedAt: '',
});

const year = (name, startDate, endDate) => ({ id: 1, name, startDate, endDate, isActive: true });

const QUARTERS = [
  quarter(1, 'Primer trimestre', '2025-09-01', '2025-11-28'),
  quarter(2, 'Segundo trimestre', '2025-12-01', '2026-03-13'),
  quarter(3, 'Tercer trimestre', null, null),
];

const TODAY = '2025-12-15';

const range = (preset, from = null, to = null, quarterId = null) => ({
  preset,
  from,
  to,
  quarterId,
});

const student = (overrides = {}) => ({
  studentName: 'Kevin Naula Pintado',
  rosterNumber: null,
  courseId: 7,
  course: '10mo A',
  enrollmentId: 41,
  totalAbsences: 7,
  totalTardies: 2,
  totalJustified: 1,
  breakdown: [],
  ...overrides,
});

const summary = (overrides = {}) => ({
  totalAbsences: 0,
  totalTardies: 0,
  justifiedCount: 0,
  unjustifiedCount: 0,
  justifiedPercent: 0,
  topStudents: [],
  byCourse: [],
  absencesByDay: [],
  ...overrides,
});

// ----- Saludo -----

test('el saludo depende de la hora local y usa el primer nombre', () => {
  assert.equal(
    greeting(new Date(2025, 11, 15, 8, 30), 'María Rodas', 'mrodas'),
    'Buenos días, María',
  );
  assert.equal(
    greeting(new Date(2025, 11, 15, 15, 0), 'María Rodas', 'mrodas'),
    'Buenas tardes, María',
  );
  assert.equal(
    greeting(new Date(2025, 11, 15, 21, 0), 'María Rodas', 'mrodas'),
    'Buenas noches, María',
  );
});

test('sin nombre completo el saludo usa el usuario, y sin ninguno queda solo', () => {
  assert.equal(greeting(new Date(2025, 11, 15, 8, 30), null, 'mrodas'), 'Buenos días, mrodas');
  assert.equal(greeting(new Date(2025, 11, 15, 8, 30), null, null), 'Buenos días');
  assert.equal(greeting(new Date(2025, 11, 15, 8, 30), '   ', ''), 'Buenos días');
});

test('las fronteras del saludo son las 05:00, las 12:00 y las 19:00', () => {
  assert.equal(greeting(new Date(2025, 11, 15, 4, 59), null, null), 'Buenas noches');
  assert.equal(greeting(new Date(2025, 11, 15, 5, 0), null, null), 'Buenos días');
  assert.equal(greeting(new Date(2025, 11, 15, 11, 59), null, null), 'Buenos días');
  assert.equal(greeting(new Date(2025, 11, 15, 12, 0), null, null), 'Buenas tardes');
  assert.equal(greeting(new Date(2025, 11, 15, 18, 59), null, null), 'Buenas tardes');
  assert.equal(greeting(new Date(2025, 11, 15, 19, 0), null, null), 'Buenas noches');
});

// ----- Frase del rango -----

test('la frase del rango nombra el día, el mes o los dos extremos', () => {
  assert.equal(formatRangePhrase('2025-12-15', '2025-12-15'), '15 de diciembre');
  assert.equal(formatRangePhrase('2025-12-01', '2025-12-15'), 'del 1 al 15 de diciembre');
  assert.equal(
    formatRangePhrase('2025-09-01', '2025-11-28'),
    'del 1 de septiembre al 28 de noviembre',
  );
  assert.equal(
    formatRangePhrase('2026-12-28', '2027-01-05'),
    'del 28 de diciembre de 2026 al 5 de enero de 2027',
  );
});

// ----- Subtítulo -----

test('el subtítulo une el contexto y la frase del rango', () => {
  assert.equal(
    contextSubtitle(
      range('15d', '2025-12-01', '2025-12-15'),
      QUARTERS,
      year('2025-2026', null, null),
      TODAY,
    ),
    'Segundo trimestre · del 1 al 15 de diciembre',
  );
  assert.equal(
    contextSubtitle(
      range('quarter', '2025-09-01', '2025-11-28', 1),
      QUARTERS,
      year('2025-2026', null, null),
      TODAY,
    ),
    'Primer trimestre · del 1 de septiembre al 28 de noviembre',
  );
  assert.equal(
    contextSubtitle(
      range('today', '2025-12-15', '2025-12-15'),
      QUARTERS,
      year('2025-2026', null, null),
      TODAY,
    ),
    'Segundo trimestre · 15 de diciembre',
  );
  assert.equal(
    contextSubtitle(range('full'), QUARTERS, year('2026-2027', null, null), TODAY),
    '2026-2027 · año completo',
  );
});

test('un rango que no cae en ningún trimestre con fechas muestra el año lectivo', () => {
  assert.equal(
    contextSubtitle(
      range('custom', '2025-11-29', '2025-11-30'),
      QUARTERS,
      year('2025-2026', null, null),
      TODAY,
    ),
    '2025-2026 · del 29 al 30 de noviembre',
  );
  assert.equal(
    contextSubtitle(
      range('custom', '2026-12-28', '2027-01-05'),
      QUARTERS,
      year('2026-2027', null, null),
      TODAY,
    ),
    '2026-2027 · del 28 de diciembre de 2026 al 5 de enero de 2027',
  );
});

// ----- Presets y rango inicial -----

test('cada preset resuelve sus fechas a partir de hoy', () => {
  assert.deepEqual(resolvePresetRange('today', '2026-12-15'), {
    from: '2026-12-15',
    to: '2026-12-15',
  });
  assert.deepEqual(resolvePresetRange('yesterday', '2026-12-15'), {
    from: '2026-12-14',
    to: '2026-12-14',
  });
  assert.deepEqual(resolvePresetRange('7d', '2026-12-15'), {
    from: '2026-12-09',
    to: '2026-12-15',
  });
  assert.deepEqual(resolvePresetRange('15d', '2026-12-15'), {
    from: '2026-12-01',
    to: '2026-12-15',
  });
  assert.deepEqual(resolvePresetRange('30d', '2026-12-15'), {
    from: '2026-11-16',
    to: '2026-12-15',
  });
  assert.deepEqual(resolvePresetRange('full', '2026-12-15'), { from: null, to: null });
});

test('el rango inicial es el trimestre por defecto cuando tiene ambas fechas', () => {
  assert.deepEqual(initialRange(QUARTERS, 2), {
    preset: 'quarter',
    from: '2025-12-01',
    to: '2026-03-13',
    quarterId: 2,
  });
});

test('sin trimestre por defecto, o sin fechas, el rango inicial es el año completo', () => {
  assert.deepEqual(initialRange(QUARTERS, null), {
    preset: 'full',
    from: null,
    to: null,
    quarterId: null,
  });
  assert.deepEqual(initialRange(QUARTERS, 3), {
    preset: 'full',
    from: null,
    to: null,
    quarterId: null,
  });
  assert.deepEqual(initialRange(QUARTERS, 99), {
    preset: 'full',
    from: null,
    to: null,
    quarterId: null,
  });
});

// ----- Menú de rangos -----

test('el menú ofrece Días, Trimestres, Año completo y Personalizado en ese orden', () => {
  const sections = rangeMenuSections(QUARTERS);

  assert.deepEqual(
    sections.map((section) => section.heading),
    ['Días', 'Trimestres', null, null],
  );
  assert.deepEqual(
    sections[0].items.map((item) => item.label),
    ['Hoy', 'Ayer', 'Últimos 7 días', 'Últimos 15 días', 'Últimos 30 días'],
  );
  assert.deepEqual(
    sections[1].items.map((item) => item.label),
    ['Primer trimestre', 'Segundo trimestre'],
  );
  assert.deepEqual(
    sections[2].items.map((item) => item.label),
    ['Año completo'],
  );
  assert.deepEqual(
    sections[3].items.map((item) => item.label),
    ['Personalizado'],
  );
});

test('un trimestre sin ambas fechas no se ofrece y su sección se oculta si no queda ninguno', () => {
  const sections = rangeMenuSections([
    quarter(3, 'Tercer trimestre', null, null),
    quarter(4, 'Cuarto', '2026-04-01', null),
  ]);

  assert.deepEqual(
    sections.map((section) => section.heading),
    ['Días', null, null],
  );
});

// ----- Etiqueta del rango -----

test('la etiqueta del rango es el nombre del trimestre, el preset o las fechas propias', () => {
  assert.equal(
    rangeLabel(range('quarter', '2025-12-01', '2026-03-13', 2), QUARTERS),
    'Segundo trimestre',
  );
  assert.equal(rangeLabel(range('full'), QUARTERS), 'Año completo');
  assert.equal(rangeLabel(range('7d', '2026-12-09', '2026-12-15'), QUARTERS), 'Últimos 7 días');
  assert.equal(
    rangeLabel(range('custom', '2026-12-01', '2026-12-10'), QUARTERS),
    'Del 1 al 10 de diciembre',
  );
  assert.equal(rangeLabel(range('custom'), QUARTERS), 'Personalizado');
});

// ----- Rango personalizado -----

test('el rango personalizado solo es válido con ambas fechas y en orden', () => {
  assert.equal(validateCustomRange(null, '2026-12-10'), 'incomplete');
  assert.equal(validateCustomRange('2026-12-01', null), 'incomplete');
  assert.equal(validateCustomRange('2026-12-10', '2026-12-01'), 'inverted');
  assert.equal(validateCustomRange('2026-12-01', '2026-12-01'), 'ok');
  assert.equal(validateCustomRange('2026-12-01', '2026-12-10'), 'ok');
});

test('solo el rango personalizado sin las dos fechas queda incompleto', () => {
  assert.equal(customRangeState(range('custom')), 'incomplete');
  assert.equal(customRangeState(range('custom', '2026-12-01')), 'incomplete');
  assert.equal(customRangeState(range('custom', null, '2026-12-10')), 'incomplete');
  assert.equal(customRangeState(range('custom', '2026-12-01', '2026-12-10')), 'ok');
});

test('un rango personalizado invertido se distingue del que está incompleto', () => {
  assert.equal(customRangeState(range('custom', '2026-12-10', '2026-12-01')), 'inverted');
});

test('los demás rangos no piden fechas aunque no las tengan', () => {
  assert.equal(customRangeState(range('full')), 'ok');
  assert.equal(customRangeState(range('quarter', '2026-09-01', '2026-11-28', 1)), 'ok');
  assert.equal(customRangeState(range('today', '2026-12-15', '2026-12-15')), 'ok');
});

// ----- Conteos -----

test('los conteos que llegan como texto se convierten en números', () => {
  const normalized = normalizeSummary(
    summary({
      totalAbsences: '74',
      totalTardies: '31',
      justifiedCount: '27',
      unjustifiedCount: '47',
      justifiedPercent: '36',
      topStudents: [
        student({ totalAbsences: '7', totalTardies: '2', totalJustified: '1', rosterNumber: '12' }),
      ],
      byCourse: [
        {
          course: '10mo A',
          totalAbsences: '13',
          totalTardies: '6',
          justifiedAbsences: '5',
          justifiedTardies: '1',
        },
      ],
      absencesByDay: [{ date: '2025-12-01', count: '3', absences: '2', tardies: '1' }],
    }),
  );

  assert.equal(normalized.totalAbsences, 74);
  assert.equal(normalized.totalTardies, 31);
  assert.equal(normalized.topStudents[0].totalAbsences, 7);
  assert.equal(normalized.topStudents[0].totalTardies, 2);
  assert.equal(normalized.topStudents[0].totalJustified, 1);
  assert.equal(normalized.topStudents[0].rosterNumber, 12);
  assert.equal(normalized.byCourse[0].justifiedAbsences, 5);
  assert.equal(normalized.absencesByDay[0].absences, 2);
  assert.equal(normalized.absencesByDay[0].tardies, 1);
});

test('un conteo ausente o vacío vale cero y un número de lista vacío queda en null', () => {
  const normalized = normalizeSummary(
    summary({
      topStudents: [student({ rosterNumber: null })],
      byCourse: [{ course: '8vo A', totalAbsences: 11, totalTardies: 4 }],
      absencesByDay: [{ date: '2025-12-02', count: 4 }],
    }),
  );

  assert.equal(normalized.topStudents[0].rosterNumber, null);
  assert.equal(normalized.byCourse[0].justifiedAbsences, 0);
  assert.equal(normalized.absencesByDay[0].absences, 0);
  assert.equal(normalized.absencesByDay[0].tardies, 0);
});

// ----- KPIs del período -----

test('las justificadas son un porcentaje de las faltas del período', () => {
  const kpis = periodKpis(
    summary({
      totalAbsences: 74,
      totalTardies: 31,
      byCourse: [
        {
          course: '10mo A',
          totalAbsences: 13,
          totalTardies: 6,
          justifiedAbsences: 15,
          justifiedTardies: 2,
        },
        {
          course: '8vo A',
          totalAbsences: 11,
          totalTardies: 4,
          justifiedAbsences: 12,
          justifiedTardies: 1,
        },
      ],
    }),
  );

  assert.deepEqual(kpis, { faltas: 74, atrasos: 31, justifiedFaltas: 27, justifiedPercent: 36 });
});

test('sin faltas no hay porcentaje de justificadas', () => {
  const kpis = periodKpis(summary({ totalAbsences: 0, totalTardies: 3 }));

  assert.equal(kpis.justifiedPercent, null);
  assert.equal(kpis.justifiedFaltas, 0);
});

test('el porcentaje de justificadas se redondea al entero más cercano', () => {
  const kpis = periodKpis(
    summary({
      totalAbsences: 3,
      byCourse: [
        {
          course: '9no A',
          totalAbsences: 3,
          totalTardies: 0,
          justifiedAbsences: 1,
          justifiedTardies: 0,
        },
      ],
    }),
  );

  assert.equal(kpis.justifiedPercent, 33);
});

// ----- Días del gráfico -----

const NOVEMBER_RANGE = range('custom', '2025-11-26', '2025-12-09');

test('el gráfico dibuja un día hábil por barra y separa las semanas', () => {
  const days = chartDays(NOVEMBER_RANGE, null, [], '2025-12-09');

  assert.equal(days.length, 10);
  assert.deepEqual(
    days.map((day) => `${day.weekday} ${day.day}`),
    ['Mi 26', 'J 27', 'V 28', 'L 1', 'Ma 2', 'Mi 3', 'J 4', 'V 5', 'L 8', 'Ma 9'],
  );
  assert.deepEqual(
    days.map((day) => day.weekStart),
    [false, false, false, true, false, false, false, false, true, false],
  );
  assert.ok(days.every((day) => day.labelled));
});

test('un día hábil sin registros aparece con altura cero', () => {
  const days = chartDays(
    NOVEMBER_RANGE,
    null,
    [{ date: '2025-12-01', count: 8, absences: 6, tardies: 2 }],
    '2025-12-09',
  );

  assert.equal(days.length, 10);
  assert.deepEqual(
    days.map((day) => [day.date, day.absences, day.tardies]),
    [
      ['2025-11-26', 0, 0],
      ['2025-11-27', 0, 0],
      ['2025-11-28', 0, 0],
      ['2025-12-01', 6, 2],
      ['2025-12-02', 0, 0],
      ['2025-12-03', 0, 0],
      ['2025-12-04', 0, 0],
      ['2025-12-05', 0, 0],
      ['2025-12-08', 0, 0],
      ['2025-12-09', 0, 0],
    ],
  );
});

test('un fin de semana solo aparece si tiene registros', () => {
  const days = chartDays(
    range('custom', '2025-11-28', '2025-12-01'),
    null,
    [{ date: '2025-11-29', count: 1, absences: 1, tardies: 0 }],
    '2025-12-01',
  );

  assert.deepEqual(
    days.map((day) => `${day.weekday} ${day.day}`),
    ['V 28', 'S 29', 'L 1'],
  );
  assert.ok(days.every((day) => day.labelled));
});

test('no se dibujan barras después de hoy', () => {
  const days = chartDays(range('custom', '2025-12-08', '2025-12-19'), null, [], '2025-12-10');

  assert.deepEqual(
    days.map((day) => day.date),
    ['2025-12-08', '2025-12-09', '2025-12-10'],
  );
});

test('con más de 15 barras solo se etiquetan los lunes', () => {
  const days = chartDays(range('custom', '2025-09-01', '2025-10-31'), null, [], '2025-12-15');

  assert.ok(days.length > 15);
  assert.deepEqual(
    days.filter((day) => day.labelled).map((day) => day.weekday),
    days.filter((day) => day.weekday === 'L').map((day) => day.weekday),
  );
});

test('el año completo usa las fechas del año lectivo o los días con registros', () => {
  const withYear = chartDays(
    range('full'),
    year('2025-2026', '2025-09-01', '2026-06-30'),
    [],
    '2025-09-03',
  );
  assert.deepEqual(
    withYear.map((day) => day.date),
    ['2025-09-01', '2025-09-02', '2025-09-03'],
  );

  const withoutYear = chartDays(
    range('full'),
    year('2025-2026', null, null),
    [
      { date: '2025-09-03', count: 1, absences: 1, tardies: 0 },
      { date: '2025-12-12', count: 2, absences: 1, tardies: 1 },
    ],
    '2025-12-15',
  );
  assert.equal(withoutYear[0].date, '2025-09-03');
  assert.equal(withoutYear[withoutYear.length - 1].date, '2025-12-12');

  assert.deepEqual(chartDays(range('full'), year('2025-2026', null, null), [], '2025-12-15'), []);
});

test('la etiqueta de cada barra concuerda en número', () => {
  const day = (absences, tardies) => ({
    date: '2025-12-09',
    weekday: 'Ma',
    day: 9,
    absences,
    tardies,
    weekStart: false,
    labelled: true,
  });

  assert.equal(chartBarLabel(day(6, 2)), 'Ma 9: 6 faltas, 2 atrasos');
  assert.equal(chartBarLabel(day(1, 1)), 'Ma 9: 1 falta, 1 atraso');
  assert.equal(chartBarLabel(day(1, 0)), 'Ma 9: 1 falta, 0 atrasos');
  assert.equal(chartBarLabel(day(0, 3)), 'Ma 9: 0 faltas, 3 atrasos');
});

test('el resumen del gráfico concuerda en número', () => {
  const days = chartDays(
    range('custom', '2025-12-08', '2025-12-09'),
    null,
    [{ date: '2025-12-08', count: 1, absences: 1, tardies: 0 }],
    '2025-12-09',
  );

  assert.equal(chartSummaryText(days), '1 falta y 0 atrasos en 2 días hábiles');
  assert.equal(chartSummaryText(days.slice(0, 1)), '1 falta y 0 atrasos en 1 día hábil');
  assert.equal(
    chartSummaryText([
      {
        date: '2025-12-08',
        weekday: 'L',
        day: 8,
        absences: 6,
        tardies: 1,
        weekStart: false,
        labelled: true,
      },
      {
        date: '2025-12-09',
        weekday: 'Ma',
        day: 9,
        absences: 2,
        tardies: 3,
        weekStart: false,
        labelled: true,
      },
    ]),
    '8 faltas y 4 atrasos en 2 días hábiles',
  );
  assert.equal(chartSummaryText([]), '0 faltas y 0 atrasos en 0 días hábiles');
});

test('un rango personalizado sin las dos fechas no dibuja gráfico ni franja', () => {
  assert.deepEqual(chartDays(range('custom', '2025-12-01', null), null, [], '2025-12-15'), []);
  assert.deepEqual(chartDays(range('custom', null, '2025-12-10'), null, [], '2025-12-15'), []);
  assert.deepEqual(stripDays(range('custom', '2025-12-01', null), null, '2025-12-15'), []);
  assert.deepEqual(stripDays(range('custom', null, '2025-12-10'), null, '2025-12-15'), []);
});

// ----- Para atender -----

test('solo se listan los estudiantes con 5 o más faltas sin justificar', () => {
  const listed = alertStudents(
    summary({
      topStudents: [
        student({ studentName: 'Kevin Naula Pintado', totalAbsences: 7 }),
        student({ studentName: 'Daniela Quizhpi Ortega', totalAbsences: 5 }),
        student({ studentName: 'Mateo Guamán Loja', totalAbsences: 4 }),
      ],
    }),
  );

  assert.deepEqual(
    listed.map((item) => item.studentName),
    ['Kevin Naula Pintado', 'Daniela Quizhpi Ortega'],
  );
});

test('el título de la alerta concuerda en número', () => {
  assert.equal(alertTitle(3), '3 estudiantes tienen 5 o más faltas sin justificar');
  assert.equal(alertTitle(1), '1 estudiante tiene 5 o más faltas sin justificar');
});

// ----- Franja de 10 días -----

test('la franja son los últimos 10 días hábiles del rango', () => {
  assert.deepEqual(stripDays(NOVEMBER_RANGE, null, '2025-12-09'), [
    '2025-11-26',
    '2025-11-27',
    '2025-11-28',
    '2025-12-01',
    '2025-12-02',
    '2025-12-03',
    '2025-12-04',
    '2025-12-05',
    '2025-12-08',
    '2025-12-09',
  ]);
});

test('la franja no pasa de hoy ni se sale del rango', () => {
  assert.deepEqual(stripDays(range('custom', '2025-12-01', '2025-12-19'), null, '2025-12-03'), [
    '2025-12-01',
    '2025-12-02',
    '2025-12-03',
  ]);
});

test('con "Año completo" y un año sin fechas la franja son los últimos 10 días hábiles que terminan hoy', () => {
  const expected = [
    '2025-11-26',
    '2025-11-27',
    '2025-11-28',
    '2025-12-01',
    '2025-12-02',
    '2025-12-03',
    '2025-12-04',
    '2025-12-05',
    '2025-12-08',
    '2025-12-09',
  ];
  assert.deepEqual(stripDays(range('full'), year('2025-2026', null, null), '2025-12-09'), expected);
  assert.deepEqual(stripDays(range('full'), null, '2025-12-09'), expected);

  // Hoy sábado 13: la franja termina en el viernes anterior y salta el fin de semana.
  assert.deepEqual(stripDays(range('full'), year('2025-2026', null, null), '2025-12-13'), [
    '2025-12-01',
    '2025-12-02',
    '2025-12-03',
    '2025-12-04',
    '2025-12-05',
    '2025-12-08',
    '2025-12-09',
    '2025-12-10',
    '2025-12-11',
    '2025-12-12',
  ]);
});

const DAYS = ['2025-12-01', '2025-12-02', '2025-12-03', '2025-12-04', '2025-12-05'];

test('cada día de la franja muestra un estado según su precedencia', () => {
  const cases = [
    {
      name: 'falta sin justificar',
      breakdown: [{ date: '2025-12-01', type: 'F', isJustified: false }],
      cell: 'F',
    },
    {
      name: 'falta justificada',
      breakdown: [{ date: '2025-12-01', type: 'F', isJustified: true }],
      cell: 'FJ',
    },
    {
      name: 'atraso sin justificar',
      breakdown: [{ date: '2025-12-01', type: 'AT', isJustified: false }],
      cell: 'AT',
    },
    {
      name: 'atraso justificado',
      breakdown: [{ date: '2025-12-01', type: 'AT', isJustified: true }],
      cell: 'ATJ',
    },
    { name: 'sin registros', breakdown: [], cell: null },
    {
      name: 'atraso sin justificar y falta justificada',
      breakdown: [
        { date: '2025-12-01', type: 'AT', isJustified: false },
        { date: '2025-12-01', type: 'F', isJustified: true },
      ],
      cell: 'AT',
    },
    {
      name: 'falta y atraso sin justificar',
      breakdown: [
        { date: '2025-12-01', type: 'AT', isJustified: false },
        { date: '2025-12-01', type: 'F', isJustified: false },
      ],
      cell: 'F',
    },
    {
      name: 'falta y atraso justificados',
      breakdown: [
        { date: '2025-12-01', type: 'AT', isJustified: true },
        { date: '2025-12-01', type: 'F', isJustified: true },
      ],
      cell: 'FJ',
    },
    {
      name: 'falta sin justificar y atraso justificado',
      breakdown: [
        { date: '2025-12-01', type: 'AT', isJustified: true },
        { date: '2025-12-01', type: 'F', isJustified: false },
      ],
      cell: 'F',
    },
  ];

  for (const { name, breakdown, cell } of cases) {
    assert.deepEqual(studentStrip(DAYS, breakdown), [cell, null, null, null, null], name);
  }
});

test('la etiqueta de la franja cuenta los cuatro estados y omite los ceros', () => {
  assert.equal(
    stripLabel(['F', 'F', 'F', 'FJ', 'AT', 'AT', 'ATJ', null, null, null]),
    'En los últimos 10 días hábiles: 3 faltas, 1 falta justificada, 2 atrasos, 1 atraso justificado',
  );
  assert.equal(stripLabel(['F', null, null]), 'En los últimos 10 días hábiles: 1 falta');
  assert.equal(
    stripLabel([null, 'ATJ', 'ATJ']),
    'En los últimos 10 días hábiles: 2 atrasos justificados',
  );
  assert.equal(stripLabel([null, null, null]), 'Sin registros en los últimos 10 días hábiles');
});

// ----- Cursos -----

test('los cursos se ordenan por faltas y su barra es relativa al mayor', () => {
  const rows = courseRows([
    {
      course: '8vo A',
      totalAbsences: 11,
      totalTardies: 4,
      justifiedAbsences: 5,
      justifiedTardies: 1,
    },
    {
      course: '10mo A',
      totalAbsences: 13,
      totalTardies: 6,
      justifiedAbsences: 5,
      justifiedTardies: 2,
    },
  ]);

  assert.deepEqual(
    rows.map((row) => [row.course, row.barPercent, row.justifiedPercent]),
    [
      ['10mo A', 100, 38],
      ['8vo A', 85, 45],
    ],
  );
});

test('con las mismas faltas los cursos van en orden alfabético', () => {
  const rows = courseRows([
    {
      course: '9no A',
      totalAbsences: 9,
      totalTardies: 4,
      justifiedAbsences: 3,
      justifiedTardies: 0,
    },
    {
      course: '10mo A',
      totalAbsences: 9,
      totalTardies: 4,
      justifiedAbsences: 3,
      justifiedTardies: 0,
    },
  ]);

  assert.deepEqual(
    rows.map((row) => row.course),
    ['10mo A', '9no A'],
  );
});

test('un curso sin faltas no muestra porcentaje ni barra', () => {
  const rows = courseRows([
    {
      course: '8vo B',
      totalAbsences: 0,
      totalTardies: 2,
      justifiedAbsences: 0,
      justifiedTardies: 0,
    },
    {
      course: '10mo A',
      totalAbsences: 13,
      totalTardies: 6,
      justifiedAbsences: 5,
      justifiedTardies: 2,
    },
  ]);

  const without = rows.find((row) => row.course === '8vo B');
  assert.equal(without.justifiedPercent, null);
  assert.equal(without.barPercent, 0);
});

test('una tabla de cursos vacía no produce filas', () => {
  assert.deepEqual(courseRows([]), []);
});

// ----- Ver todo -----

test('"Ver todo" lleva el rango y el curso elegidos', () => {
  assert.deepEqual(seeAllQueryParams(range('custom', '2026-12-01', '2026-12-15'), 7, null, []), {
    tab: 'listado',
    course: '7',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-15',
  });
});

test('"Ver todo" sin curso no envía el parámetro de curso', () => {
  assert.deepEqual(seeAllQueryParams(range('custom', '2026-12-01', '2026-12-15'), null, null, []), {
    tab: 'listado',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-15',
  });
});

test('"Ver todo" con el año completo usa las fechas del año lectivo', () => {
  assert.deepEqual(
    seeAllQueryParams(range('full'), 7, year('2026-2027', '2026-09-01', '2027-06-30'), []),
    { tab: 'listado', course: '7', dateFrom: '2026-09-01', dateTo: '2027-06-30' },
  );
});

test('"Ver todo" con un año sin fechas usa el primer y el último día con registros', () => {
  assert.deepEqual(
    seeAllQueryParams(range('full'), 7, year('2026-2027', null, null), [
      { date: '2026-12-12', count: 3, absences: 2, tardies: 1 },
      { date: '2026-09-03', count: 1, absences: 1, tardies: 0 },
    ]),
    { tab: 'listado', course: '7', dateFrom: '2026-09-03', dateTo: '2026-12-12' },
  );
});

test('"Ver todo" sin rango ni registros solo lleva la pestaña y el curso', () => {
  assert.deepEqual(seeAllQueryParams(range('full'), 7, year('2026-2027', null, null), []), {
    tab: 'listado',
    course: '7',
  });
  assert.deepEqual(seeAllQueryParams(range('full'), null, year('2026-2027', null, null), []), {
    tab: 'listado',
  });
});

// ----- Banda Hoy -----

const todayCourse = (course, totalAbsences, totalTardies) => ({
  course,
  totalAbsences,
  totalTardies,
  justifiedAbsences: 0,
  justifiedTardies: 0,
});

const todaySummary = (totalAbsences, totalTardies, byCourse = []) =>
  summary({ totalAbsences, totalTardies, byCourse });

const coursesWithRecords = (count) =>
  Array.from({ length: count }, (_, index) => todayCourse(`Curso ${index + 1}`, 1, 0));

test('el encabezado de la banda nombra el día de hoy', () => {
  assert.equal(todayHeading('2026-12-08'), 'Hoy, martes 8 de diciembre');
  assert.equal(todayHeading('2026-12-09'), 'Hoy, miércoles 9 de diciembre');
  assert.equal(todayHeading('2026-12-12'), 'Hoy, sábado 12 de diciembre');
});

test('el titular cuenta las faltas, los atrasos y los cursos de hoy', () => {
  assert.equal(
    todayHeadline(todaySummary(12, 5, coursesWithRecords(7)), null),
    '12 faltas y 5 atrasos en 7 cursos',
  );
  assert.equal(
    todayHeadline(todaySummary(1, 1, coursesWithRecords(1)), null),
    '1 falta y 1 atraso en 1 curso',
  );
  assert.equal(
    todayHeadline(todaySummary(3, 0, coursesWithRecords(2)), null),
    '3 faltas en 2 cursos',
  );
  assert.equal(
    todayHeadline(todaySummary(0, 2, coursesWithRecords(1)), null),
    '2 atrasos en 1 curso',
  );
});

test('un día sin registros lo dice y no cuenta cursos', () => {
  assert.equal(todayHeadline(todaySummary(0, 0), null), 'Sin faltas ni atrasos registrados hoy.');
  assert.equal(
    todayHeadline(todaySummary(0, 0, coursesWithRecords(3)), null),
    'Sin faltas ni atrasos registrados hoy.',
  );
});

test('con un curso elegido el titular nombra el curso', () => {
  assert.equal(
    todayHeadline(todaySummary(2, 1, [todayCourse('10mo A', 2, 1)]), '10mo A'),
    '2 faltas y 1 atraso en 10mo A',
  );
  assert.equal(
    todayHeadline(todaySummary(0, 0), '10mo A'),
    'Sin faltas ni atrasos registrados hoy en 10mo A.',
  );
});

test('los conteos que llegan como texto se leen igual que los números', () => {
  assert.equal(
    todayHeadline(todaySummary('12', '5', coursesWithRecords(7)), null),
    '12 faltas y 5 atrasos en 7 cursos',
  );
  assert.equal(
    todayHeadline(todaySummary('0', '2', coursesWithRecords(1)), null),
    '2 atrasos en 1 curso',
  );
});

test('cada chip muestra el curso y sus conteos sin las partes en cero', () => {
  assert.deepEqual(todayChips([todayCourse('8vo A', 2, 0)]), [
    { course: '8vo A', counts: '2 F', spoken: '8vo A: 2 faltas' },
  ]);
  assert.deepEqual(todayChips([todayCourse('8vo B', 1, 1)]), [
    { course: '8vo B', counts: '1 F, 1 AT', spoken: '8vo B: 1 falta, 1 atraso' },
  ]);
  assert.deepEqual(todayChips([todayCourse('9no A', 0, 2)]), [
    { course: '9no A', counts: '2 AT', spoken: '9no A: 2 atrasos' },
  ]);
});

test('los chips van por faltas, luego atrasos y al final por nombre', () => {
  const chips = todayChips([
    todayCourse('8vo B', 2, 1),
    todayCourse('8vo A', 2, 2),
    todayCourse('10mo A', 3, 0),
  ]);

  assert.deepEqual(
    chips.map((chip) => chip.course),
    ['10mo A', '8vo A', '8vo B'],
  );
});

test('con las mismas faltas y atrasos los chips van en orden alfabético', () => {
  const chips = todayChips([todayCourse('9no A', 2, 1), todayCourse('10mo A', 2, 1)]);

  assert.deepEqual(
    chips.map((chip) => chip.course),
    ['10mo A', '9no A'],
  );
});

test('un día sin registros no produce chips', () => {
  assert.deepEqual(todayChips([]), []);
  assert.deepEqual(todayChips([todayCourse('8vo A', 0, 0)]), []);
});

test('el enlace de registro abre la pestaña manual con el curso elegido', () => {
  assert.deepEqual(registerQueryParams(null), { tab: 'manual' });
  assert.deepEqual(registerQueryParams(7), { tab: 'manual', course: '7' });
});

const absencesRow = (canCreate) => [
  { resource: 'absences', canRead: true, canCreate, canUpdate: false, canDelete: false },
];

test('el registro de inasistencias pide el módulo y el permiso de creación', () => {
  assert.equal(canRegisterAbsences(absencesRow(true), false, true), true);
  assert.equal(canRegisterAbsences(absencesRow(false), false, true), false);
  assert.equal(canRegisterAbsences(absencesRow(true), false, false), false);
  assert.equal(canRegisterAbsences(null, false, true), false);
});

test('el permiso de creación de otro recurso no abre el registro de inasistencias', () => {
  const otherResource = [
    { resource: 'citations', canRead: true, canCreate: true, canUpdate: true, canDelete: true },
  ];

  assert.equal(canRegisterAbsences(otherResource, false, true), false);
  assert.equal(canRegisterAbsences(otherResource, true, false), true);
});

test('el superadmin registra inasistencias sin consultar sus permisos', () => {
  assert.equal(canRegisterAbsences(null, true, true), true);
  assert.equal(canRegisterAbsences(null, true, false), true);
});

// ----- Período anterior -----

const LOOKUP_TODAY = '2026-12-15';
const RANGE_15D = range('15d', '2026-12-01', '2026-12-15');

test('la ventana de días sin clases arranca 365 días antes del último día del rango', () => {
  assert.deepEqual(comparisonLookup(RANGE_15D, LOOKUP_TODAY), {
    from: '2025-12-15',
    to: '2026-12-15',
  });
  assert.deepEqual(comparisonLookup(range('today', '2026-12-15', '2026-12-15'), LOOKUP_TODAY), {
    from: '2025-12-15',
    to: '2026-12-15',
  });
});

test('un rango que termina en el futuro se recorta a hoy', () => {
  assert.deepEqual(comparisonLookup(range('quarter', '2026-12-01', '2027-02-26'), LOOKUP_TODAY), {
    from: '2025-12-15',
    to: '2026-12-15',
  });
});

test('el año completo, un personalizado incompleto o invertido y un rango futuro no se comparan', () => {
  assert.equal(comparisonLookup(range('full'), LOOKUP_TODAY), null);
  assert.equal(comparisonLookup(range('custom', '2026-12-01', null), LOOKUP_TODAY), null);
  assert.equal(comparisonLookup(range('custom', null, '2026-12-01'), LOOKUP_TODAY), null);
  assert.equal(comparisonLookup(range('custom', '2026-12-15', '2026-12-01'), LOOKUP_TODAY), null);
  assert.equal(comparisonLookup(range('custom', '2027-03-01', '2027-03-31'), LOOKUP_TODAY), null);
});

test('el período anterior son los mismos días hábiles justo antes del rango', () => {
  assert.deepEqual(previousPeriod(RANGE_15D, LOOKUP_TODAY, [], '2025-12-15', null), {
    from: '2026-11-16',
    to: '2026-11-30',
    schoolDays: 11,
  });
});

test('un día sin clases del período anterior lo alarga hacia atrás', () => {
  assert.deepEqual(previousPeriod(RANGE_15D, LOOKUP_TODAY, ['2026-11-20'], '2025-12-15', null), {
    from: '2026-11-13',
    to: '2026-11-30',
    schoolDays: 11,
  });
});

test('un día sin clases dentro del rango acorta la comparación', () => {
  assert.deepEqual(previousPeriod(RANGE_15D, LOOKUP_TODAY, ['2026-12-08'], '2025-12-15', null), {
    from: '2026-11-17',
    to: '2026-11-30',
    schoolDays: 10,
  });
});

test('el día de hoy se compara con el día hábil anterior', () => {
  assert.deepEqual(
    previousPeriod(
      range('today', '2026-12-15', '2026-12-15'),
      '2026-12-15',
      [],
      '2025-12-15',
      null,
    ),
    { from: '2026-12-14', to: '2026-12-14', schoolDays: 1 },
  );
  assert.deepEqual(
    previousPeriod(
      range('today', '2026-12-14', '2026-12-14'),
      '2026-12-14',
      [],
      '2025-12-14',
      null,
    ),
    { from: '2026-12-11', to: '2026-12-13', schoolDays: 1 },
  );
});

test('un rango sin días hábiles no tiene período anterior', () => {
  assert.equal(
    previousPeriod(
      range('today', '2026-12-19', '2026-12-19'),
      '2026-12-19',
      [],
      '2025-12-19',
      null,
    ),
    null,
  );
  assert.equal(
    previousPeriod(
      range('yesterday', '2026-12-13', '2026-12-13'),
      '2026-12-14',
      [],
      '2025-12-14',
      null,
    ),
    null,
  );
  assert.equal(
    previousPeriod(
      RANGE_15D,
      LOOKUP_TODAY,
      [
        '2026-12-01',
        '2026-12-02',
        '2026-12-03',
        '2026-12-04',
        '2026-12-07',
        '2026-12-08',
        '2026-12-09',
        '2026-12-10',
        '2026-12-11',
        '2026-12-14',
        '2026-12-15',
      ],
      '2025-12-15',
      null,
    ),
    null,
  );
});

test('el año completo y un personalizado sin las dos fechas no tienen período anterior', () => {
  assert.equal(previousPeriod(range('full'), LOOKUP_TODAY, [], '2025-12-15', null), null);
  assert.equal(
    previousPeriod(range('custom', '2026-12-01', null), LOOKUP_TODAY, [], '2025-12-15', null),
    null,
  );
  assert.equal(
    previousPeriod(
      range('custom', '2026-12-15', '2026-12-01'),
      LOOKUP_TODAY,
      [],
      '2025-12-15',
      null,
    ),
    null,
  );
});

test('un trimestre en curso se cuenta solo hasta hoy', () => {
  assert.deepEqual(
    previousPeriod(
      range('quarter', '2026-12-01', '2027-02-26'),
      LOOKUP_TODAY,
      [],
      '2025-12-15',
      null,
    ),
    { from: '2026-11-16', to: '2026-11-30', schoolDays: 11 },
  );
});

test('un rango que empieza después de hoy no se compara', () => {
  assert.equal(
    previousPeriod(
      range('custom', '2027-03-01', '2027-03-31'),
      LOOKUP_TODAY,
      [],
      '2025-12-15',
      null,
    ),
    null,
  );
});

test('el período anterior no puede empezar antes del año lectivo', () => {
  assert.equal(previousPeriod(RANGE_15D, LOOKUP_TODAY, [], '2025-12-15', '2026-11-20'), null);
  assert.deepEqual(previousPeriod(RANGE_15D, LOOKUP_TODAY, [], '2025-12-15', null), {
    from: '2026-11-16',
    to: '2026-11-30',
    schoolDays: 11,
  });
});

test('un rango que empieza antes de la ventana consultada no se compara', () => {
  assert.equal(
    previousPeriod(
      range('custom', '2025-09-01', '2026-12-15'),
      LOOKUP_TODAY,
      [],
      '2025-12-15',
      null,
    ),
    null,
  );
});

test('el período anterior no puede salirse de la ventana consultada', () => {
  assert.equal(
    previousPeriod(
      range('today', '2026-01-05', '2026-01-05'),
      '2026-01-05',
      [],
      '2026-01-04',
      null,
    ),
    null,
  );
});

// ----- Palabras de la comparación -----

test('los presets de días nombran los días del preset', () => {
  assert.deepEqual(comparisonWords(range('15d'), 11, false), {
    kpi: 'vs. 15 días anteriores',
    current: 'estos 15 días',
    previous: 'en los 15 anteriores',
  });
  assert.deepEqual(comparisonWords(range('15d'), 11, true), {
    kpi: 'vs. 15 días antes',
    current: 'estos 15 días',
    previous: 'en los 15 anteriores',
  });
  assert.equal(comparisonWords(range('7d'), 5, false).kpi, 'vs. 7 días anteriores');
  assert.equal(comparisonWords(range('30d'), 22, false).kpi, 'vs. 30 días anteriores');
  assert.equal(comparisonWords(range('30d'), 22, true).kpi, 'vs. 30 días antes');
});

test('hoy y ayer se comparan con el día hábil anterior', () => {
  assert.deepEqual(comparisonWords(range('today'), 1, false), {
    kpi: 'vs. el día hábil anterior',
    current: 'hoy',
    previous: 'el día hábil anterior',
  });
  assert.deepEqual(comparisonWords(range('yesterday'), 1, true), {
    kpi: 'vs. el día hábil anterior',
    current: 'ayer',
    previous: 'el día hábil anterior',
  });
});

test('un trimestre y un personalizado nombran sus días hábiles', () => {
  assert.deepEqual(comparisonWords(range('quarter'), 48, false), {
    kpi: 'vs. los 48 días hábiles anteriores',
    current: 'en este trimestre',
    previous: 'en los 48 días hábiles anteriores',
  });
  assert.equal(comparisonWords(range('quarter'), 48, true).kpi, 'vs. 48 días hábiles antes');
  assert.deepEqual(comparisonWords(range('custom'), 3, false), {
    kpi: 'vs. los 3 días hábiles anteriores',
    current: 'en este período',
    previous: 'en los 3 días hábiles anteriores',
  });
});

test('con un solo día hábil el trimestre y el personalizado usan el singular', () => {
  assert.deepEqual(comparisonWords(range('quarter'), 1, false), {
    kpi: 'vs. el día hábil anterior',
    current: 'en este trimestre',
    previous: 'el día hábil anterior',
  });
  assert.deepEqual(comparisonWords(range('custom'), 1, true), {
    kpi: 'vs. el día hábil anterior',
    current: 'en este período',
    previous: 'el día hábil anterior',
  });
});

// ----- Diferencias -----

test('la diferencia marca el sentido y usa el signo menos tipográfico', () => {
  assert.deepEqual(delta(74, 65), { direction: 'up', text: '+9' });
  assert.deepEqual(delta(31, 35), { direction: 'down', text: '\u22124' });
  assert.deepEqual(delta(20, 20), { direction: 'equal', text: 'Sin cambio' });
  assert.deepEqual(delta('74', '65'), { direction: 'up', text: '+9' });
  assert.deepEqual(delta('31', '35'), { direction: 'down', text: '\u22124' });
  assert.deepEqual(delta(null, undefined), { direction: 'equal', text: 'Sin cambio' });
});

// ----- Cursos con período anterior -----

const courseRow = (course, totalAbsences, totalTardies = 0) => ({
  course,
  totalAbsences,
  totalTardies,
  justifiedAbsences: 0,
  justifiedTardies: 0,
});

test('cada curso muestra su diferencia de faltas contra el período anterior', () => {
  const rows = courseRows(
    [
      courseRow('10mo A', 13),
      courseRow('2do BGU A', 10),
      courseRow('1ro BGU A', 8),
      courseRow('8vo B', 4),
    ],
    [
      courseRow('10mo A', 8),
      courseRow('2do BGU A', 12),
      courseRow('1ro BGU A', 8),
      courseRow('9no A', 5),
    ],
  );

  assert.deepEqual(
    rows.map((row) => [row.course, row.delta]),
    [
      ['10mo A', { direction: 'up', text: '+5' }],
      ['2do BGU A', { direction: 'down', text: '\u22122' }],
      ['1ro BGU A', { direction: 'equal', text: 'Sin cambio' }],
      ['8vo B', { direction: 'up', text: '+4' }],
    ],
  );
});

test('sin período anterior las filas no llevan diferencia', () => {
  const rows = courseRows([courseRow('10mo A', 13)], null);
  assert.equal(rows[0].delta, null);
  assert.equal(courseRows([courseRow('10mo A', 13)])[0].delta, null);
});

test('con período anterior el orden de las filas sigue siendo por faltas', () => {
  const rows = courseRows(
    [courseRow('8vo A', 11), courseRow('10mo A', 13), courseRow('9no A', 11)],
    [courseRow('8vo A', 1), courseRow('10mo A', 1), courseRow('9no A', 1)],
  );
  assert.deepEqual(
    rows.map((row) => row.course),
    ['10mo A', '8vo A', '9no A'],
  );
});

// ----- Duplicó -----

const WORDS_15D = comparisonWords(range('15d'), 11, false);

const doubledSummary = (byCourse, totals = {}) =>
  summary({
    totalAbsences: byCourse.reduce((sum, course) => sum + course.totalAbsences, 0),
    totalTardies: byCourse.reduce((sum, course) => sum + course.totalTardies, 0),
    byCourse,
    ...totals,
  });

test('un curso que duplica sus atrasos produce su aviso', () => {
  const items = doubledItems(
    doubledSummary([courseRow('10mo A', 13, 6)]),
    doubledSummary([courseRow('10mo A', 8, 3)]),
    WORDS_15D,
  );

  assert.deepEqual(items, [
    {
      course: '10mo A',
      type: 'AT',
      current: 6,
      previous: 3,
      title: '10mo A duplicó sus atrasos',
      detail: '6 atrasos estos 15 días; 3 en los 15 anteriores',
    },
  ]);
});

test('sin llegar al doble no hay aviso, y no hay mínimo de faltas', () => {
  assert.deepEqual(
    doubledItems(
      doubledSummary([courseRow('8vo A', 5)]),
      doubledSummary([courseRow('8vo A', 3)]),
      WORDS_15D,
    ),
    [],
  );

  const small = doubledItems(
    doubledSummary([courseRow('9no A', 2)]),
    doubledSummary([courseRow('9no A', 1)]),
    WORDS_15D,
  );
  assert.deepEqual(
    small.map((item) => [item.course, item.type, item.title, item.detail]),
    [['9no A', 'F', '9no A duplicó sus faltas', '2 faltas estos 15 días; 1 en los 15 anteriores']],
  );
});

test('subir desde cero no dice "duplicó" y cuenta el singular', () => {
  const items = doubledItems(
    doubledSummary([courseRow('3ro BGU B', 0, 2), courseRow('9no A', 1), courseRow('8vo A', 3)]),
    doubledSummary([courseRow('3ro BGU B', 0, 0), courseRow('9no A', 0), courseRow('8vo A', 2)]),
    WORDS_15D,
  );

  assert.deepEqual(
    items.map((item) => [item.title, item.detail]),
    [
      ['3ro BGU B subió sus atrasos', '2 atrasos estos 15 días; ninguno en los 15 anteriores'],
      ['9no A subió sus faltas', '1 falta estos 15 días; ninguno en los 15 anteriores'],
    ],
  );
});

test('un conteo que sigue en cero y un curso que duplica ambas cosas', () => {
  assert.deepEqual(
    doubledItems(
      doubledSummary([courseRow('8vo B', 0, 0)]),
      doubledSummary([courseRow('8vo B', 0, 0)]),
      WORDS_15D,
    ),
    [],
  );

  const both = doubledItems(
    doubledSummary([courseRow('10mo A', 6, 6)]),
    doubledSummary([courseRow('10mo A', 3, 3)]),
    WORDS_15D,
  );
  assert.deepEqual(
    both.map((item) => [item.course, item.type]),
    [
      ['10mo A', 'F'],
      ['10mo A', 'AT'],
    ],
  );
});

test('los avisos van por cantidad actual, luego nombre y luego faltas antes que atrasos', () => {
  const items = doubledItems(
    doubledSummary([courseRow('9no A', 4), courseRow('10mo A', 6, 6), courseRow('8vo B', 6)]),
    doubledSummary([courseRow('9no A', 2), courseRow('10mo A', 3, 3), courseRow('8vo B', 2)]),
    WORDS_15D,
  );

  assert.deepEqual(
    items.map((item) => [item.course, item.type]),
    [
      ['10mo A', 'F'],
      ['10mo A', 'AT'],
      ['8vo B', 'F'],
      ['9no A', 'F'],
    ],
  );
});

test('si el período anterior no tuvo ningún registro no hay avisos de duplicó', () => {
  const items = doubledItems(
    doubledSummary([courseRow('10mo A', 13, 6)]),
    doubledSummary([courseRow('10mo A', 0, 0)]),
    WORDS_15D,
  );
  assert.deepEqual(items, []);
});

test('no hay tope de avisos', () => {
  const courses = Array.from({ length: 7 }, (_, index) => courseRow(`Curso ${index + 1}`, 4));
  const before = courses.map((course) => courseRow(course.course, 2));
  assert.equal(doubledItems(doubledSummary(courses), doubledSummary(before), WORDS_15D).length, 7);
});

// ----- Curso por nombre -----

const filterCourse = (id, name) => ({
  id,
  name,
  fullName: null,
  section: null,
  shift: 'Matutina',
  isActive: true,
});

test('el id del curso sale del nombre exacto cuando hay uno solo', () => {
  assert.equal(courseIdByName([filterCourse(7, '10mo A'), filterCourse(8, '8vo A')], '10mo A'), 7);
  assert.equal(courseIdByName([filterCourse(7, '10mo A')], '10mo B'), null);
  assert.equal(
    courseIdByName([filterCourse(7, '10mo A'), filterCourse(9, '10mo A')], '10mo A'),
    null,
  );
});

// ----- Faltas sin justificar de hace más de 3 días -----

const absence = (enrollmentId, studentName, course, date) => ({
  id: `${enrollmentId}-${date}`,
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

test('el corte de "más de 3 días" es hace cuatro días calendario', () => {
  assert.equal(oldUnjustifiedCutoff('2026-12-15'), '2026-12-11');
  assert.equal(oldUnjustifiedCutoff('2026-01-03'), '2025-12-30');
});

test('la fecha larga nombra el día, el mes y el año cuando es otro', () => {
  assert.equal(longDate('2026-11-26', '2026-12-15'), '26 de noviembre');
  assert.equal(longDate('2025-11-26', '2026-12-15'), '26 de noviembre de 2025');
  assert.equal(longDate('2026-01-02', '2026-12-15'), '2 de enero');
});

test('el aviso cuenta las faltas y nombra la más antigua', () => {
  const old = oldUnjustified(
    [
      absence(101, 'Kevin Naula', '10mo A', '2026-11-26'),
      absence(102, 'Ana Ruiz', '8vo A', '2026-12-02'),
      absence(101, 'Kevin Naula', '10mo A', '2026-12-01'),
    ],
    '2026-12-15',
  );

  assert.equal(old.total, 3);
  assert.equal(old.oldest, '2026-11-26');
  assert.equal(old.title, '3 faltas sin justificar de hace más de 3 días');
  assert.equal(old.detail, 'La más antigua es del 26 de noviembre');
});

test('con una sola falta el aviso usa el singular', () => {
  const old = oldUnjustified([absence(101, 'Kevin Naula', '10mo A', '2026-12-02')], '2026-12-15');
  assert.equal(old.title, '1 falta sin justificar de hace más de 3 días');
  assert.equal(old.detail, 'Es del 2 de diciembre');
});

test('una falta de otro año lleva el año', () => {
  const old = oldUnjustified([absence(101, 'Kevin Naula', '10mo A', '2025-11-26')], '2026-12-15');
  assert.equal(old.detail, 'Es del 26 de noviembre de 2025');
});

test('sin faltas no hay aviso', () => {
  assert.deepEqual(oldUnjustified([], '2026-12-15'), {
    total: 0,
    oldest: null,
    title: '',
    detail: '',
    students: [],
  });
});

test('la lista agrupa por matrícula y ordena por la falta más antigua', () => {
  const old = oldUnjustified(
    [
      absence(101, 'Kevin Naula', '10mo A', '2026-11-26'),
      absence(101, 'Kevin Naula', '10mo A', '2026-11-27'),
      absence(101, 'Kevin Naula', '10mo A', '2026-12-01'),
      absence(102, 'Ana Ruiz', '8vo A', '2026-12-02'),
    ],
    '2026-12-15',
  );

  assert.deepEqual(
    old.students.map((student) => [
      student.enrollmentId,
      student.studentName,
      student.count,
      student.detail,
    ]),
    [
      [101, 'Kevin Naula', 3, '10mo A · 3 faltas · desde el 26 de noviembre'],
      [102, 'Ana Ruiz', 1, '8vo A · 1 falta · desde el 2 de diciembre'],
    ],
  );
});

test('con la misma fecha antigua va primero quien tiene más faltas', () => {
  const old = oldUnjustified(
    [
      absence(101, 'Ana Ruiz', '8vo A', '2026-11-26'),
      absence(102, 'Kevin Naula', '10mo A', '2026-11-26'),
      absence(102, 'Kevin Naula', '10mo A', '2026-11-27'),
    ],
    '2026-12-15',
  );

  assert.deepEqual(
    old.students.map((student) => student.studentName),
    ['Kevin Naula', 'Ana Ruiz'],
  );
});

test('con la misma fecha y las mismas faltas se ordena por nombre', () => {
  const old = oldUnjustified(
    [
      absence(101, 'Zoila Ruiz', '8vo A', '2026-11-26'),
      absence(102, 'Kevin Naula', '10mo A', '2026-11-26'),
    ],
    '2026-12-15',
  );

  assert.deepEqual(
    old.students.map((student) => student.studentName),
    ['Kevin Naula', 'Zoila Ruiz'],
  );
});

test('dos estudiantes con el mismo nombre siguen siendo filas aparte', () => {
  const old = oldUnjustified(
    [
      absence(101, 'Kevin Naula', '10mo A', '2026-11-26'),
      absence(102, 'Kevin Naula', '8vo A', '2026-11-27'),
    ],
    '2026-12-15',
  );

  assert.deepEqual(
    old.students.map((student) => student.enrollmentId),
    [101, 102],
  );
});

test('la lista no tiene tope de estudiantes', () => {
  const rows = Array.from({ length: 40 }, (_, index) =>
    absence(200 + index, `Estudiante ${index + 1}`, '10mo A', '2026-11-26'),
  );
  assert.equal(oldUnjustified(rows, '2026-12-15').students.length, 40);
});
