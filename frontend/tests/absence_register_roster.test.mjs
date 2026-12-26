// The pure helpers of Lista del curso (feature 127): the label of the unsaved
// marks bar and the search inside the roster.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/absence_register_search.test.mjs. The helpers are imported straight
// from their TypeScript source with Node's type stripping.
//
//   node --test tests/absence_register_roster.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const { unsavedMarksLabel, filterRoster } = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/features/absences/absence-register.util.ts')).href
);

// ----- unsavedMarksLabel -----

const labelCases = [
  ['sin marcas', 0, 0, ''],
  ['una falta', 1, 0, '1 falta sin guardar'],
  ['dos faltas y un atraso', 2, 1, '2 faltas y 1 atraso sin guardar'],
  ['un atraso', 0, 1, '1 atraso sin guardar'],
  ['dos atrasos', 0, 2, '2 atrasos sin guardar'],
];

for (const [name, faltas, atrasos, expected] of labelCases) {
  test(`unsavedMarksLabel: ${name}`, () => {
    assert.equal(unsavedMarksLabel(faltas, atrasos), expected);
  });
}

// ----- filterRoster -----

const roster = [
  { enrollmentId: 1, fullName: 'Morales Pinos Ana Lucía' },
  { enrollmentId: 2, fullName: 'Morocho Tacuri Jhon' },
  { enrollmentId: 3, fullName: 'Ávila Mora Ana' },
  { enrollmentId: 4, fullName: 'Zambrano Paz Luis' },
  { enrollmentId: 5, fullName: 'Ñauta Vélez Ana' },
];

const filterCases = [
  ['cada palabra en cualquier orden', 'mor tac', [2]],
  ['sin tildes ni mayúsculas', 'MORÁLES', [1]],
  ['con tildes', 'ávila', [3]],
  ['la Ñ se escribe sin tilde', 'nauta', [5]],
  ['varias coincidencias, en el orden de la lista', 'ana', [1, 3, 5]],
  ['sin coincidencias', 'zzz', []],
  ['sin texto, toda la lista', '', [1, 2, 3, 4, 5]],
  ['solo espacios, toda la lista', '   ', [1, 2, 3, 4, 5]],
];

for (const [name, query, expected] of filterCases) {
  test(`filterRoster: ${name}`, () => {
    assert.deepEqual(
      filterRoster(roster, query).map((e) => e.enrollmentId),
      expected,
    );
  });
}

test('filterRoster devuelve los mismos objetos de la lista', () => {
  const result = filterRoster(roster, 'zambrano');
  assert.equal(result.length, 1);
  assert.equal(result[0], roster[3]);
});

test('filterRoster no ordena: conserva el orden de la respuesta', () => {
  const unsorted = [roster[3], roster[0], roster[2]];
  assert.deepEqual(
    filterRoster(unsorted, '').map((e) => e.enrollmentId),
    [4, 1, 3],
  );
});
