// The panel of the roster import: what it says when the file came in clean
// and what it says when the import brought errors.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/withdrawal_stats_panel.test.mjs. The pure helpers (the tone of the
// panel, its heading, the list of messages and the tone of the toast) are
// imported straight from their TypeScript source with Node's type
// stripping; the panel is read as text and asserted on what it shows.
//
//   node --test tests/roster_import_errors_feedback.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FE_ROOT = resolve(__dirname, '..');

const readSource = (relativePath) => readFileSync(resolve(FE_ROOT, relativePath), 'utf8');

const rosterImportUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/roster-import.util.ts')).href
);

const {
  ROSTER_IMPORT_TONE_STYLES,
  rosterImportErrors,
  rosterImportFeedback,
  rosterImportHasErrors,
} = rosterImportUtil;

const adminSource = readSource('src/app/features/admin/admin.component.ts');

const cleanImport = {
  coursesProcessed: 2,
  studentsCreated: 30,
  studentsUpdated: 4,
  enrollmentsCreated: 28,
  enrollmentsUpdated: 5,
  guardiansUpdated: 12,
  errors: [],
};

const failedImport = {
  coursesProcessed: 1,
  studentsCreated: 30,
  studentsUpdated: 0,
  enrollmentsCreated: 28,
  enrollmentsUpdated: 0,
  guardiansUpdated: 12,
  errors: [
    'Row 9: El apellido del estudiante está vacío',
    'Sheet 5° B: Violación de la restricción de unicidad',
  ],
};

// ----- The panel without errors -----

test('an import without errors keeps the green box of a completed import', () => {
  const feedback = rosterImportFeedback(cleanImport);

  assert.equal(feedback.tone, 'success');
  assert.equal(feedback.heading, 'Importación completada');
  assert.equal(feedback.style.background, '#f0fdf4');
  assert.equal(feedback.style.text, '#15803d');
  assert.equal(feedback.icon, 'check_circle');
});

test('an import without errors lists no message', () => {
  const feedback = rosterImportFeedback(cleanImport);

  assert.deepEqual(feedback.errors, []);
  assert.equal(feedback.errors.length, 0);
});

test('an import without errors is announced as a success', () => {
  const feedback = rosterImportFeedback(cleanImport);

  assert.equal(feedback.toastType, 'success');
  assert.equal(feedback.toastMessage, 'Nómina importada correctamente');
  assert.doesNotMatch(feedback.toastMessage, /error/i);
});

// ----- The panel with errors -----

test('an import with errors drops the green box of a completed import', () => {
  const feedback = rosterImportFeedback(failedImport);

  assert.equal(feedback.tone, 'warning');
  assert.notEqual(feedback.style.background, '#f0fdf4');
  assert.notEqual(feedback.style.border, ROSTER_IMPORT_TONE_STYLES.success.border);
  assert.equal(feedback.style.background, '#fef3c7');
  assert.equal(feedback.style.text, '#b45309');
  assert.notEqual(feedback.icon, 'check_circle');
});

test('the heading of an import with errors says that it finished with errors', () => {
  const feedback = rosterImportFeedback(failedImport);

  assert.match(feedback.heading, /errores/);
  assert.doesNotMatch(feedback.heading, /^Importación completada$/);
});

test('an import with errors lists every message of the answer', () => {
  const feedback = rosterImportFeedback(failedImport);

  assert.deepEqual(feedback.errors, failedImport.errors);
  assert.equal(feedback.errors.length, 2);
});

test('the message of a reverted sheet is listed like any other error', () => {
  const feedback = rosterImportFeedback({
    ...cleanImport,
    errors: ['Sheet 5° B: Violación de la restricción de unicidad'],
  });

  assert.deepEqual(feedback.errors, ['Sheet 5° B: Violación de la restricción de unicidad']);
  assert.equal(feedback.tone, 'warning');
});

test('an import with errors is not announced as a success', () => {
  const feedback = rosterImportFeedback(failedImport);

  assert.equal(feedback.toastType, 'warning');
  assert.match(feedback.toastMessage, /errores/);
  assert.doesNotMatch(feedback.toastMessage, /correctamente/);
});

test('the toast of an import with errors counts the errors it found', () => {
  assert.match(rosterImportFeedback(failedImport).toastMessage, /2 errores/);
  assert.match(
    rosterImportFeedback({ ...cleanImport, errors: ['Row 9: El apellido está vacío'] })
      .toastMessage,
    /1 error/,
  );
});

// ----- The reading of the answer -----

test('an answer without errors is read as an import without errors', () => {
  assert.equal(rosterImportHasErrors(cleanImport), false);
  assert.deepEqual(rosterImportErrors(cleanImport), []);
});

test('an answer with errors is read as an import with errors', () => {
  assert.equal(rosterImportHasErrors(failedImport), true);
  assert.equal(rosterImportErrors(failedImport).length, 2);
});

test('an answer that is not there yet is read as an import without errors', () => {
  assert.equal(rosterImportHasErrors(null), false);
  assert.deepEqual(rosterImportErrors(null), []);
  assert.equal(rosterImportFeedback(null).tone, 'success');
});

test('an answer without the field of the errors is read as an import without errors', () => {
  const withoutField = { ...cleanImport };
  delete withoutField.errors;

  assert.equal(rosterImportHasErrors(withoutField), false);
  assert.deepEqual(rosterImportErrors(withoutField), []);
});

// ----- The panel of the import -----

const panel = (() => {
  const start = adminSource.indexOf('@if (importResult(); as result) {');
  assert.notEqual(start, -1, 'the panel of the import is in the template of the admin');
  const end = adminSource.indexOf('\n  `,\n})', start);
  assert.notEqual(end, -1, 'the template of the admin ends after the panel of the import');
  return adminSource.slice(start, end);
})();

test('the panel of the import takes the tone of the answer', () => {
  assert.match(panel, /\[style\.background\]="importFeedback\(\)\.style\.background"/);
  assert.match(panel, /\[style\.border\]="importFeedback\(\)\.style\.border"/);
  assert.match(panel, /\[style\.color\]="importFeedback\(\)\.style\.text"/);
});

test('the panel of the import shows the heading and the icon of the answer', () => {
  assert.match(panel, /\{\{\s*importFeedback\(\)\.heading\s*\}\}/);
  assert.match(panel, /\{\{\s*importFeedback\(\)\.icon\s*\}\}/);
});

test('the panel of the import lists the messages of the answer', () => {
  assert.match(panel, /@if \(importFeedback\(\)\.errors\.length > 0\) \{/);
  assert.match(panel, /@for \(message of importFeedback\(\)\.errors; track \$index\) \{/);
  assert.match(panel, /\{\{\s*message\s*\}\}/);
});

test('the panel of the import does not hardcode the green box of a completed import', () => {
  assert.doesNotMatch(panel, /#f0fdf4/);
  assert.doesNotMatch(panel, /check_circle/);
});

test('the six counters of the import are shown with errors and without them', () => {
  const errorsStart = panel.indexOf('@if (importFeedback().errors.length > 0) {');
  const errorsEnd = panel.indexOf('</ul>');
  const gridStart = panel.indexOf('display:grid;grid-template-columns:1fr 1fr');
  assert.notEqual(errorsStart, -1, 'the list of the errors is in the panel');
  assert.notEqual(errorsEnd, -1, 'the list of the errors is closed in the panel');
  assert.notEqual(gridStart, -1, 'the grid of the counters is in the panel');

  const errorsBlock = panel.slice(errorsStart, errorsEnd);
  const grid = panel.slice(gridStart);

  for (const label of [
    'Cursos procesados',
    'Estudiantes creados',
    'Actualizados',
    'Matrículas creadas',
    'Matrículas actualizadas',
    'Representantes actualizados',
  ]) {
    assert.match(grid, new RegExp(label), `${label} is in the grid of the counters`);
  }

  assert.doesNotMatch(errorsBlock, /coursesProcessed/);
  assert.doesNotMatch(errorsBlock, /display:grid/);
  assert.ok(
    errorsEnd < gridStart,
    'the grid of the counters comes after the list of the errors, not inside it',
  );
});

test('the six counters of the import read the answer of the import', () => {
  for (const counter of [
    'coursesProcessed',
    'studentsCreated',
    'studentsUpdated',
    'enrollmentsCreated',
    'enrollmentsUpdated',
    'guardiansUpdated',
  ]) {
    assert.match(
      panel,
      new RegExp(`\\{\\{\\s*result\\.${counter}\\s*\\}\\}`),
      `${counter} is read from the answer`,
    );
  }
});

// ----- The toast of the import -----

const onRosterFile = (() => {
  const start = adminSource.indexOf('async onRosterFile(');
  assert.notEqual(start, -1, 'the admin reads the roster file in onRosterFile');
  const end = adminSource.indexOf('\n  }\n', start);
  assert.notEqual(end, -1, 'onRosterFile ends in the admin');
  return adminSource.slice(start, end);
})();

test('the toast of the import warns when the answer brings errors', () => {
  assert.match(onRosterFile, /const feedback = rosterImportFeedback\(result\);/);
  assert.match(onRosterFile, /if \(feedback\.toastType === 'warning'\) \{/);
  assert.match(onRosterFile, /this\.notify\.warning\(feedback\.toastMessage/);
  assert.match(onRosterFile, /this\.notify\.success\(feedback\.toastMessage/);
});

test('the toast of the import does not announce a success that was never read', () => {
  assert.doesNotMatch(onRosterFile, /notify\.success\('Nómina importada correctamente'/);
});

test('the answer of the import is typed and not read as any', () => {
  assert.match(adminSource, /readonly importResult = signal<RosterImportResult \| null>\(null\);/);
  assert.match(adminSource, /this\.http\.post<RosterImportResult>\('\/api\/import\/roster', fd\)/);
});
