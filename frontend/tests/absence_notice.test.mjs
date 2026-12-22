// The pure helpers of the WhatsApp notice and of the "Anotadas hoy" list:
// the message variables (with {{motivo}}), the motivo normalization, the
// count line and the grouping by course.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/absence_register_search.test.mjs. The helpers are imported straight
// from their TypeScript source with Node's type stripping.
//
//   node --test tests/absence_notice.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const {
  MOTIVO_CHIPS,
  MOTIVO_EMPTY,
  MOTIVO_MAX,
  absenceMessageVars,
  dayCountLabel,
  groupByCourse,
  normalizeMotivo,
} = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/features/absences/absence-notice.util.ts')).href
);

// ----- absenceMessageVars -----

const varsCases = [
  [
    'motivo guardado',
    {
      studentName: 'Morales Pinos Ana Lucía',
      date: '2026-12-08',
      type: 'F',
      course: '10mo B',
      notes: 'Cita médica',
    },
    {
      nombre: 'Morales Pinos Ana Lucía',
      fecha: '2026-12-08',
      tipo: 'una falta',
      curso: '10mo B',
      motivo: 'Cita médica',
    },
  ],
  [
    'sin motivo',
    {
      studentName: 'Morales Pinos Ana Lucía',
      date: '2026-12-08',
      type: 'F',
      course: '10mo B',
      notes: null,
    },
    {
      nombre: 'Morales Pinos Ana Lucía',
      fecha: '2026-12-08',
      tipo: 'una falta',
      curso: '10mo B',
      motivo: MOTIVO_EMPTY,
    },
  ],
  [
    'motivo en blanco',
    {
      studentName: 'Morales Pinos Ana Lucía',
      date: '2026-12-08',
      type: 'F',
      course: '10mo B',
      notes: '   ',
    },
    {
      nombre: 'Morales Pinos Ana Lucía',
      fecha: '2026-12-08',
      tipo: 'una falta',
      curso: '10mo B',
      motivo: MOTIVO_EMPTY,
    },
  ],
  [
    'atraso con motivo',
    {
      studentName: 'Morocho Tacuri Jhon',
      date: '2026-12-07',
      type: 'AT',
      course: '8vo A',
      notes: 'Transporte',
    },
    {
      nombre: 'Morocho Tacuri Jhon',
      fecha: '2026-12-07',
      tipo: 'un atraso',
      curso: '8vo A',
      motivo: 'Transporte',
    },
  ],
];

for (const [name, input, expected] of varsCases) {
  test(`absenceMessageVars: ${name}`, () => {
    assert.deepEqual(absenceMessageVars(input), expected);
  });
}

// ----- normalizeMotivo -----

const motivoCases = [
  ['recorta los espacios', '  Gripe ', 'Gripe'],
  ['texto vacío', '', null],
  ['solo espacios', '   ', null],
  ['conserva el texto interior', 'Cita médica', 'Cita médica'],
  [`corta a ${MOTIVO_MAX} caracteres`, 'a'.repeat(MOTIVO_MAX + 1), 'a'.repeat(MOTIVO_MAX)],
];

for (const [name, input, expected] of motivoCases) {
  test(`normalizeMotivo: ${name}`, () => {
    assert.equal(normalizeMotivo(input), expected);
  });
}

test('los chips del motivo son los cuatro acordados, en orden', () => {
  assert.deepEqual(
    [...MOTIVO_CHIPS],
    ['Cita médica', 'Enfermedad', 'Calamidad doméstica', 'Transporte'],
  );
});

// ----- dayCountLabel -----

const countCases = [
  [5, 2, '5 faltas y 2 atrasos'],
  [1, 0, '1 falta'],
  [0, 1, '1 atraso'],
  [1, 1, '1 falta y 1 atraso'],
  [2, 0, '2 faltas'],
  [0, 2, '2 atrasos'],
  [0, 0, ''],
];

for (const [faltas, atrasos, expected] of countCases) {
  test(`dayCountLabel(${faltas}, ${atrasos}) -> "${expected}"`, () => {
    assert.equal(dayCountLabel(faltas, atrasos), expected);
  });
}

// ----- groupByCourse -----

const row = (id, course, studentName) => ({ id, course, studentName });

test('groupByCourse: cursos en orden numérico y filas por nombre', () => {
  const rows = [
    row(1, '10mo B', 'Zambrano Paz Luis'),
    row(2, '8vo A', 'Naula Pintado Kevin'),
    row(3, '9no A', 'Quizhpi Ortega Daniela'),
    row(4, '10mo B', 'Ávila Mora Ana'),
    row(5, '8vo A', 'Morales Pinos Ana Lucía'),
  ];

  assert.deepEqual(
    groupByCourse(rows).map((group) => [group.course, group.rows.map((r) => r.id)]),
    [
      ['8vo A', [5, 2]],
      ['9no A', [3]],
      ['10mo B', [4, 1]],
    ],
  );
});

test('groupByCourse: sin filas no hay grupos', () => {
  assert.deepEqual(groupByCourse([]), []);
});

test('groupByCourse: no muta la lista recibida', () => {
  const rows = [row(1, '10mo B', 'Zambrano Paz Luis'), row(2, '8vo A', 'Naula Pintado Kevin')];
  const before = rows.map((r) => r.id);
  groupByCourse(rows);
  assert.deepEqual(
    rows.map((r) => r.id),
    before,
  );
});
