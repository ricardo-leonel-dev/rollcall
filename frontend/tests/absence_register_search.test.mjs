// The pure helpers of the "Registrar" tab: the search over the whole
// institution, the single date and the label of a student already marked.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/absences_tabs.test.mjs. The helpers are imported straight from their
// TypeScript source with Node's type stripping.
//
//   node --test tests/absence_register_search.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const {
  normalizeName,
  searchEnrollments,
  matchCountLabel,
  registerDateLabel,
  dayMonthLabel,
  markedLabel,
} = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/features/absences/absence-register.util.ts')).href
);

const TODAY = '2026-12-08';

const roster = [
  { enrollmentId: 1, fullName: 'Morales Pinos Ana Lucía' },
  { enrollmentId: 2, fullName: 'Morocho Tacuri Jhon' },
  { enrollmentId: 3, fullName: 'Ávila Mora Ana' },
  { enrollmentId: 4, fullName: 'Zambrano Paz Luis' },
];

// ----- normalizeName -----

const normalizeCases = [
  ['MORÁLES', 'morales'],
  ['Morales   Pinos', 'morales pinos'],
  ['  Ana Lucía ', 'ana lucia'],
  ['Peña', 'pena'],
];

for (const [input, expected] of normalizeCases) {
  test(`normalizeName("${input}") -> "${expected}"`, () => {
    assert.equal(normalizeName(input), expected);
  });
}

// ----- searchEnrollments -----

const searchCases = [
  ['una sola letra no lista nada', 'm', null],
  ['sin tildes ni mayúsculas', 'MORÁLES', [1]],
  ['cada palabra en cualquier orden', 'ana morales', [1]],
  ['varias coincidencias, ordenadas por nombre', 'ana', [3, 1]],
  ['sin coincidencias', 'xyz', []],
];

for (const [name, query, expected] of searchCases) {
  test(`searchEnrollments: ${name}`, () => {
    const result = searchEnrollments(roster, query);
    if (expected === null) {
      assert.equal(result, null);
      return;
    }
    assert.deepEqual(
      result.shown.map((e) => e.enrollmentId),
      expected,
    );
    assert.equal(result.total, expected.length);
  });
}

test('searchEnrollments muestra como máximo 8 y cuenta el total', () => {
  const many = Array.from({ length: 11 }, (_, i) => ({
    enrollmentId: i + 1,
    fullName: `Estudiante ${String(i + 1).padStart(2, '0')} Pérez`,
  }));
  const result = searchEnrollments(many, 'perez');
  assert.equal(result.total, 11);
  assert.equal(result.shown.length, 8);
  assert.deepEqual(
    result.shown.map((e) => e.fullName),
    [...many]
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'))
      .slice(0, 8)
      .map((e) => e.fullName),
  );
});

// ----- matchCountLabel -----

const countCases = [
  [1, '1 coincidencia'],
  [3, '3 coincidencias'],
  [11, '11 coincidencias'],
  [0, '0 coincidencias'],
];

for (const [total, expected] of countCases) {
  test(`matchCountLabel(${total})`, () => {
    assert.equal(matchCountLabel(total), expected);
  });
}

// ----- registerDateLabel -----

const dateCases = [
  ['hoy', '2026-12-08', 'Hoy, martes 8 de diciembre'],
  ['ayer', '2026-12-07', 'Lunes 7 de diciembre'],
  ['otro mes', '2026-11-03', 'Martes 3 de noviembre'],
  ['domingo', '2026-12-06', 'Domingo 6 de diciembre'],
];

for (const [name, date, expected] of dateCases) {
  test(`registerDateLabel: ${name}`, () => {
    assert.equal(registerDateLabel(date, TODAY), expected);
  });
}

// ----- dayMonthLabel -----

const dayMonthCases = [
  ['2026-12-08', '8 de diciembre'],
  ['2026-12-07', '7 de diciembre'],
  ['2026-11-03', '3 de noviembre'],
];

for (const [date, expected] of dayMonthCases) {
  test(`dayMonthLabel(${date}) -> "${expected}"`, () => {
    assert.equal(dayMonthLabel(date), expected);
  });
}

// ----- markedLabel -----

const markedCases = [
  ['F', '2026-12-08', 'Falta anotada hoy'],
  ['AT', '2026-12-08', 'Atraso anotado hoy'],
  ['F', '2026-12-07', 'Falta anotada el 7 de diciembre'],
  ['AT', '2026-12-07', 'Atraso anotado el 7 de diciembre'],
];

for (const [type, date, expected] of markedCases) {
  test(`markedLabel(${type}, ${date})`, () => {
    assert.equal(markedLabel(type, date, TODAY), expected);
  });
}
