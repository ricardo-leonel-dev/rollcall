// The delete of an academic year and the delete of a course are reserved to
// the superadmin: the button is not rendered for anybody else, and when the
// backend refuses the delete the reason it sends is the one the user reads.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/delete_blocked_when_records.test.mjs. The pure helper (the reading
// of a failed delete) is imported straight from its TypeScript source with
// Node's type stripping; the component is read as text and asserted on what
// it does.
//
//   node --test tests/academic_year_course_delete_superadmin_ui.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FE_ROOT = resolve(__dirname, '..');

const readSource = (relativePath) => readFileSync(resolve(FE_ROOT, relativePath), 'utf8');

const deleteConflictUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/delete-conflict.util.ts')).href
);

const {
  ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE,
  COURSE_DELETE_CONFIRM_MESSAGE,
  GENERIC_DELETE_ERROR,
  SUPERADMIN_DELETE_REFUSAL_STATUSES,
  superadminDeleteFailureMessage,
} = deleteConflictUtil;

const adminSource = readSource('src/app/features/admin/admin.component.ts');

// One method of a component, read from its signature to the end of its body.
function readMethod(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `${signature} exists`);
  const end = source.indexOf('\n  }\n', start);
  assert.notEqual(end, -1, `${signature} has a body`);
  return source.slice(start, end);
}

// Every place where a piece of text shows up in the source.
function indexesOf(source, needle) {
  const found = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(needle, from);
    if (at === -1) break;
    found.push(at);
    from = at + needle.length;
  }
  return found;
}

// The `@if` that opens the block a button lives in. The button is rendered
// for everybody or only for the superadmin depending on that block, so what
// sits right before it decides who sees it.
function blockBefore(source, index) {
  const buttonStart = source.lastIndexOf('<button', index);
  const before = source.slice(0, buttonStart);
  const lastIf = before.lastIndexOf('@if');
  if (lastIf === -1) return '';
  return before.slice(lastIf);
}

const SUPERADMIN_BLOCK = /^@if \(auth\.isSuperAdmin\(\)\) \{\s*$/;

const isGuardedForSuperadmin = (source, index) => SUPERADMIN_BLOCK.test(blockBefore(source, index));

// The whole button a click lives in.
function buttonElement(source, index) {
  const start = source.lastIndexOf('<button', index);
  const end = source.indexOf('</button>', index);
  return source.slice(start, end);
}

// ----- R2: the reason of the backend is the one the user reads -----

const YEAR_REFUSAL =
  'El año lectivo tiene datos relacionados (matrículas, trimestres): no se puede borrar';
const COURSE_REFUSAL =
  'El curso tiene datos relacionados (asignaciones curso-año, asignaciones de usuarios): no se puede borrar';
const YEAR_FORBIDDEN = 'Solo un superadmin puede borrar años lectivos';
const COURSE_FORBIDDEN = 'Solo un superadmin puede borrar cursos';

const refused = (status, message) => ({ status, error: { error: message } });

test('the statuses that carry the reason of the backend are known', () => {
  assert.deepEqual([...SUPERADMIN_DELETE_REFUSAL_STATUSES], [403, 409]);
});

test('a refused academic year shows the reason of the backend', () => {
  assert.equal(superadminDeleteFailureMessage(refused(409, YEAR_REFUSAL)), YEAR_REFUSAL);
});

test('a refused course shows the reason of the backend', () => {
  assert.equal(superadminDeleteFailureMessage(refused(409, COURSE_REFUSAL)), COURSE_REFUSAL);
});

test('a delete refused because of the role shows the reason of the backend', () => {
  assert.equal(superadminDeleteFailureMessage(refused(403, YEAR_FORBIDDEN)), YEAR_FORBIDDEN);
  assert.equal(superadminDeleteFailureMessage(refused(403, COURSE_FORBIDDEN)), COURSE_FORBIDDEN);
});

test('a failure that is not a refusal falls back to the generic message', () => {
  assert.equal(superadminDeleteFailureMessage(refused(500, YEAR_REFUSAL)), GENERIC_DELETE_ERROR);
  assert.equal(superadminDeleteFailureMessage(refused(404, YEAR_REFUSAL)), GENERIC_DELETE_ERROR);
  assert.equal(superadminDeleteFailureMessage(refused(400, YEAR_REFUSAL)), GENERIC_DELETE_ERROR);
});

test('a refusal without a message falls back to the generic message', () => {
  for (const status of [403, 409]) {
    assert.equal(
      superadminDeleteFailureMessage({ status, error: { error: '' } }),
      GENERIC_DELETE_ERROR,
    );
    assert.equal(superadminDeleteFailureMessage({ status, error: {} }), GENERIC_DELETE_ERROR);
    assert.equal(
      superadminDeleteFailureMessage({ status, error: { error: '   ' } }),
      GENERIC_DELETE_ERROR,
    );
    assert.equal(superadminDeleteFailureMessage({ status }), GENERIC_DELETE_ERROR);
  }
});

test('a delete that never reached the backend falls back to the generic message', () => {
  assert.equal(superadminDeleteFailureMessage({ status: 0 }), GENERIC_DELETE_ERROR);
  assert.equal(superadminDeleteFailureMessage(new Error('network down')), GENERIC_DELETE_ERROR);
  assert.equal(superadminDeleteFailureMessage(undefined), GENERIC_DELETE_ERROR);
  assert.equal(superadminDeleteFailureMessage(null), GENERIC_DELETE_ERROR);
});

test('the reason of the backend is shown as it comes, not shortened', () => {
  assert.equal(
    superadminDeleteFailureMessage(refused(409, YEAR_REFUSAL)),
    refused(409, YEAR_REFUSAL).error.error,
  );
});

test('another message can be used as the fallback', () => {
  assert.equal(
    superadminDeleteFailureMessage(refused(500, YEAR_REFUSAL), 'No se pudo borrar'),
    'No se pudo borrar',
  );
});

// ----- R2: the two screens of the admin use that reading -----

const deleteYear = readMethod(adminSource, 'deleteYear(id: number): void');
const deleteCourse = readMethod(adminSource, 'deleteCourse(id: number): void');

test('a failed delete of an academic year shows the reason of the backend', () => {
  assert.match(
    deleteYear,
    /onDeleteFailure: \(err\) => this\.notify\.error\(superadminDeleteFailureMessage\(err\)\)/,
  );
});

test('a failed delete of a course shows the reason of the backend', () => {
  assert.match(
    deleteCourse,
    /onDeleteFailure: \(err\) => this\.notify\.error\(superadminDeleteFailureMessage\(err\)\)/,
  );
});

test('the two deletes still go through the flow that tells the delete and the reload apart', () => {
  for (const [what, method] of [
    ['el año lectivo', deleteYear],
    ['el curso', deleteCourse],
  ]) {
    assert.match(method, /await deleteThenReload\(\{/, `${what} uses the shared flow`);
    assert.match(
      method,
      /remove: \(\) => firstValueFrom\(this\.http\.delete\(/,
      `${what} deletes through the backend`,
    );
    assert.match(method, /reload: \(\) => this\.loadAll\(\)/, `${what} reloads the list`);
  }
});

// ----- R3: the confirmation states the rule the backend applies -----

test('the confirmation of an academic year names what blocks the delete', () => {
  for (const fragment of [
    'Solo se elimina si no tiene',
    'matrículas',
    'trimestres con fechas o descripción',
    'cursos asignados',
    'usuarios asignados',
    'no se puede deshacer',
  ]) {
    assert.ok(
      ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE.includes(fragment),
      `la confirmación del año lectivo nombra "${fragment}"`,
    );
  }
});

test('the confirmation of a course names what blocks the delete', () => {
  for (const fragment of [
    'Solo se elimina si no tiene',
    'matrículas',
    'años lectivos asignados',
    'usuarios asignados',
    'no se puede deshacer',
  ]) {
    assert.ok(
      COURSE_DELETE_CONFIRM_MESSAGE.includes(fragment),
      `la confirmación del curso nombra "${fragment}"`,
    );
  }
});

test('the confirmations of the year and the course do not speak of the old rule', () => {
  for (const [what, text] of [
    ['el año lectivo', ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE],
    ['el curso', COURSE_DELETE_CONFIRM_MESSAGE],
  ]) {
    assert.doesNotMatch(text, /Retirar/, `${what} no ofrece Retirar`);
    assert.doesNotMatch(
      text,
      /faltas, atrasos, justificaciones, citaciones o un retiro registrado/,
      `${what} no speaks of the old rule`,
    );
  }
});

test('the confirmation of a course does not speak of the quarters', () => {
  assert.doesNotMatch(COURSE_DELETE_CONFIRM_MESSAGE, /trimestres/);
});

test('the two screens ask for the delete with the text of the rule', () => {
  assert.match(deleteYear, /message: ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE/);
  assert.match(deleteCourse, /message: COURSE_DELETE_CONFIRM_MESSAGE/);
});

// ----- R1: the delete button is only rendered for the superadmin -----

const YEAR_DELETE = '(click)="deleteYear(y.id)"';
const COURSE_DELETE = '(click)="deleteCourse(c.id)"';

const yearDeletes = indexesOf(adminSource, YEAR_DELETE);
const courseDeletes = indexesOf(adminSource, COURSE_DELETE);

test('there is one delete button for the academic year and two for the course', () => {
  assert.equal(yearDeletes.length, 1, 'the year row has one delete button');
  assert.equal(
    courseDeletes.length,
    2,
    'the course table and the course card have one delete button each',
  );
});

test('the delete of the academic year is only rendered for the superadmin', () => {
  for (const at of yearDeletes) {
    assert.ok(
      isGuardedForSuperadmin(adminSource, at),
      'the delete of the year sits inside the superadmin block',
    );
  }
});

test('the delete of the course is only rendered for the superadmin', () => {
  for (const at of courseDeletes) {
    assert.ok(
      isGuardedForSuperadmin(adminSource, at),
      'the delete of the course sits inside the superadmin block',
    );
  }
});

test('the delete buttons say what they delete', () => {
  assert.equal(indexesOf(adminSource, 'aria-label="Eliminar año lectivo"').length, 1);
  assert.equal(indexesOf(adminSource, 'aria-label="Eliminar curso"').length, 2);
  for (const at of yearDeletes) {
    assert.ok(buttonElement(adminSource, at).includes('aria-label="Eliminar año lectivo"'));
  }
  for (const at of courseDeletes) {
    assert.ok(buttonElement(adminSource, at).includes('aria-label="Eliminar curso"'));
  }
});

test('the edit buttons are rendered for everybody', () => {
  for (const needle of ['(click)="openYearDialog(y)"', '(click)="openCourseDialog(c)"']) {
    const found = indexesOf(adminSource, needle);
    assert.ok(found.length > 0, `${needle} exists`);
    for (const at of found) {
      assert.equal(
        isGuardedForSuperadmin(adminSource, at),
        false,
        `${needle} is not inside the superadmin block`,
      );
    }
  }
});

test('the quarters and the activation of a year are rendered for everybody', () => {
  for (const needle of ['(click)="openQuartersDialog(y)"', '(click)="activateYear(y.id)"']) {
    const found = indexesOf(adminSource, needle);
    assert.ok(found.length > 0, `${needle} exists`);
    for (const at of found) {
      assert.equal(
        isGuardedForSuperadmin(adminSource, at),
        false,
        `${needle} is not inside the superadmin block`,
      );
    }
  }
});
