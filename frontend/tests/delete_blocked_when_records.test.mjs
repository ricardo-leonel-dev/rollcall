// What the app does when the backend refuses a delete because the record
// still holds records: the message of the backend is shown as it comes, the
// student screen offers the way out (Retirar) and the confirmation texts
// stop promising a cascade that no longer happens.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/roster_import_errors_feedback.test.mjs. The pure helpers (the
// reading of a failed delete and the confirmation texts) are imported
// straight from their TypeScript source with Node's type stripping; the
// components are read as text and asserted on what they do.
//
//   node --test tests/delete_blocked_when_records.test.mjs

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
  DELETE_CONFLICT_STATUS,
  GENERIC_DELETE_ERROR,
  RELOAD_AFTER_DELETE_ERROR,
  STUDENT_DELETE_CONFIRM_MESSAGE,
  deleteFailure,
  deleteFailureMessage,
  deleteThenReload,
  deleteTargetUrl,
  isDeleteConflict,
} = deleteConflictUtil;

const managementSource = readSource('src/app/features/students/student-management.component.ts');
const adminSource = readSource('src/app/features/admin/admin.component.ts');

const ENROLLMENT_MESSAGE =
  'La matrícula tiene faltas, atrasos, justificaciones, citaciones o un retiro registrados: no se puede borrar, use Retirar';
const OWNER_MESSAGE =
  'Alguna de sus matrículas tiene faltas, atrasos, justificaciones, citaciones o un retiro registrados: no se puede borrar, retire esas matrículas';

const conflictOn = (target, id) => {
  const message = target === 'enrollment' ? ENROLLMENT_MESSAGE : OWNER_MESSAGE;
  return { status: DELETE_CONFLICT_STATUS, error: { error: message } };
};

const failWith = (status) => ({ status, error: { error: 'Error al eliminar' } });

// One method of a component, read from its signature to the end of its body.
function readMethod(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `${signature} exists`);
  const end = source.indexOf('\n  }\n', start);
  assert.notEqual(end, -1, `${signature} has a body`);
  return source.slice(start, end);
}

// ----- The four deletes the backend can refuse -----

test('the four deletes the backend can refuse are known by the helper', () => {
  assert.equal(deleteTargetUrl('enrollment', 7), '/api/enrollments/7');
  assert.equal(deleteTargetUrl('student', 7), '/api/students/7');
  assert.equal(deleteTargetUrl('course', 7), '/api/courses/7');
  assert.equal(deleteTargetUrl('academicYear', 7), '/api/academic-years/7');
});

test('a refused enrollment shows the message of the backend', () => {
  const failure = deleteFailure(conflictOn('enrollment', 1));

  assert.equal(failure.isConflict, true);
  assert.equal(failure.message, ENROLLMENT_MESSAGE);
});

test('a refused student shows the message of the backend', () => {
  const failure = deleteFailure(conflictOn('student', 1));

  assert.equal(failure.isConflict, true);
  assert.equal(failure.message, OWNER_MESSAGE);
});

test('a refused course shows the message of the backend', () => {
  const failure = deleteFailure(conflictOn('course', 1));

  assert.equal(failure.isConflict, true);
  assert.equal(failure.message, OWNER_MESSAGE);
});

test('a refused academic year shows the message of the backend', () => {
  const failure = deleteFailure(conflictOn('academicYear', 1));

  assert.equal(failure.isConflict, true);
  assert.equal(failure.message, OWNER_MESSAGE);
});

test('the message of the backend is shown as it comes, not shortened', () => {
  const failure = deleteFailure(conflictOn('enrollment', 1));

  assert.equal(failure.message.includes(ENROLLMENT_MESSAGE), true);
  assert.equal(failure.message, conflictOn('enrollment', 1).error.error);
});

// ----- A failure that is not a refusal -----

test('a failure that is not a refusal falls back to the generic message', () => {
  for (const status of [400, 403, 404, 422, 500]) {
    assert.equal(deleteFailureMessage(failWith(status)), GENERIC_DELETE_ERROR);
    assert.equal(deleteFailure(failWith(status)).isConflict, false);
  }
});

test('a failure without a status falls back to the generic message', () => {
  assert.equal(deleteFailureMessage(new Error('network down')), GENERIC_DELETE_ERROR);
  assert.equal(deleteFailure(undefined).message, GENERIC_DELETE_ERROR);
  assert.equal(deleteFailure(undefined).isConflict, false);
});

test('only a refusal is read as a refusal', () => {
  assert.equal(isDeleteConflict(conflictOn('student', 1)), true);
  assert.equal(isDeleteConflict(failWith(409 - 1)), false);
  assert.equal(isDeleteConflict(failWith(409 + 1)), false);
});

// ----- The confirmation texts -----

const CONFIRM_TEXTS = [
  ['el estudiante', STUDENT_DELETE_CONFIRM_MESSAGE],
  ['el curso', COURSE_DELETE_CONFIRM_MESSAGE],
  ['el año lectivo', ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE],
];

test('no confirmation text promises that the records of the others go away', () => {
  for (const [what, text] of CONFIRM_TEXTS) {
    assert.doesNotMatch(text, /También se eliminarán/, `${what} no promises a cascade`);
    assert.doesNotMatch(text, /faltas y justificaciones asociadas/, `${what} no promises a cascade`);
    assert.doesNotMatch(text, /se eliminan sus matrículas/, `${what} no promises a cascade`);
  }
});

test('every confirmation text states the rule of the new delete', () => {
  for (const [what, text] of CONFIRM_TEXTS) {
    assert.match(text, /Solo se elimina si/, `${what} states when it can be deleted`);
    assert.match(text, /faltas, atrasos, justificaciones, citaciones o un retiro registrado/, `${what} names the records`);
    assert.match(text, /no se puede deshacer/, `${what} warns that it cannot be undone`);
  }
});

test('only the student text points at Retirar; course and year say the delete is refused', () => {
  assert.match(STUDENT_DELETE_CONFIRM_MESSAGE, /usa Retirar/, 'the student points at the way out');
  for (const [what, text] of CONFIRM_TEXTS.slice(1)) {
    assert.doesNotMatch(text, /Retirar/, `${what} does not offer Retirar`);
    assert.match(text, /Si tienen registros, no se podrá eliminar/, `${what} says it cannot be deleted`);
  }
});

test('the three screens ask for the delete with the text of the rule', () => {
  assert.match(managementSource, /message: STUDENT_DELETE_CONFIRM_MESSAGE/);
  assert.match(adminSource, /message: COURSE_DELETE_CONFIRM_MESSAGE/);
  assert.match(adminSource, /message: ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE/);
});

test('the old texts that promised the cascade are gone', () => {
  for (const source of [managementSource, adminSource]) {
    assert.doesNotMatch(source, /También se eliminarán/);
    assert.doesNotMatch(source, /faltas y justificaciones asociadas/);
  }
});

// ----- The delete of the student -----

const deleteStudent = readMethod(managementSource, 'deleteStudent(e: Enrollment): void');
const handleDeleteFailure = readMethod(managementSource, 'private handleDeleteFailure(e: Enrollment, err: unknown): void');

test('the delete of the student asks the backend for that student', () => {
  assert.match(deleteStudent, /this\.http\.delete\(deleteTargetUrl\('student', e\.studentId\)\)/);
});

test('a delete of the student that fails is read as a failure', () => {
  assert.match(deleteStudent, /onDeleteFailure: \(err\) => this\.handleDeleteFailure\(e, err\)/);
});

test('a refused delete of the student shows the message of the backend', () => {
  assert.match(handleDeleteFailure, /const failure = deleteFailure\(err\);/);
  assert.match(handleDeleteFailure, /this\.notify\.error\(failure\.message\)/);
});

test('a refused delete of the student offers the way out of it', () => {
  assert.match(handleDeleteFailure, /confirmLabel: 'Retirar'/);
  assert.match(handleDeleteFailure, /message: failure\.message/);
  assert.match(handleDeleteFailure, /this\.openWithdraw\(e\)/);
});

test('the way out of a refused delete is offered only to whoever may withdraw', () => {
  assert.match(handleDeleteFailure, /!this\.withdrawalFlags\(\)\.canCreate/);
});

test('the menus of the rows keep the way out next to the delete', () => {
  assert.match(managementSource, /@if \(withdrawalFlags\(\)\.canCreate\) \{\s*<button mat-menu-item \(click\)="openWithdraw\(e\)">/);
});

// ----- The delete of the course and of the academic year -----

const deleteCourse = readMethod(adminSource, 'deleteCourse(id: number): void');
const deleteYear = readMethod(adminSource, 'deleteYear(id: number): void');

test('the delete of the course asks the backend for that course', () => {
  assert.match(deleteCourse, /this\.http\.delete\(deleteTargetUrl\('course', id\)\)/);
  assert.match(deleteCourse, /this\.notify\.error\(deleteFailureMessage\(err\)\)/);
});

test('the delete of the academic year asks the backend for that year', () => {
  assert.match(deleteYear, /this\.http\.delete\(deleteTargetUrl\('academicYear', id\)\)/);
  assert.match(deleteYear, /this\.notify\.error\(deleteFailureMessage\(err\)\)/);
});

test('the course and the academic year show the message of the backend when the delete is refused', () => {
  for (const [what, method] of [['el curso', deleteCourse], ['el año lectivo', deleteYear]]) {
    assert.match(method, /onDeleteFailure: \(err\) => this\.notify\.error\(deleteFailureMessage\(err\)\)/, `${what} shows the message of the backend`);
  }
});

// ----- The delete and the reload that follows it -----
//
// The reload of the list happens after the record is already gone. When it
// fails, the delete did happen: saying "Error al eliminar" would tell the
// user the opposite of what the server did.

const recorder = () => {
  const calls = [];
  return {
    calls,
    notify: {
      success: (message) => calls.push({ kind: 'success', message }),
      error: (message) => calls.push({ kind: 'error', message }),
    },
  };
};

test('a delete that fails is reported as a delete that failed', async () => {
  const { calls, notify } = recorder();
  const refusal = conflictOn('student', 1);
  let reloaded = false;

  await deleteThenReload({
    remove: async () => { throw refusal; },
    reload: async () => { reloaded = true; },
    notify,
    successMessage: 'Eliminado',
    onDeleteFailure: (error) => calls.push({ kind: 'deleteFailure', error }),
  });

  assert.deepEqual(calls, [{ kind: 'deleteFailure', error: refusal }]);
  assert.equal(reloaded, false, 'a delete that failed does not reload the list');
});

test('a delete that works announces the success and reloads the list', async () => {
  const { calls, notify } = recorder();
  let reloaded = false;

  await deleteThenReload({
    remove: async () => undefined,
    reload: async () => { reloaded = true; },
    notify,
    successMessage: 'Eliminado',
    onDeleteFailure: () => calls.push({ kind: 'deleteFailure' }),
  });

  assert.deepEqual(calls, [{ kind: 'success', message: 'Eliminado' }]);
  assert.equal(reloaded, true, 'the list is reloaded after the delete');
});

test('a reload that fails after a successful delete is not a failed delete', async () => {
  const { calls, notify } = recorder();

  await deleteThenReload({
    remove: async () => undefined,
    reload: async () => { throw new Error('network down'); },
    notify,
    successMessage: 'Eliminado',
    onDeleteFailure: () => calls.push({ kind: 'deleteFailure' }),
  });

  assert.deepEqual(calls, [
    { kind: 'success', message: 'Eliminado' },
    { kind: 'error', message: RELOAD_AFTER_DELETE_ERROR },
  ]);
});

test('a failed reload never wears the message of a failed delete', () => {
  assert.notEqual(RELOAD_AFTER_DELETE_ERROR, GENERIC_DELETE_ERROR);
  assert.doesNotMatch(RELOAD_AFTER_DELETE_ERROR, /Error al eliminar/);
});

test('the three deletes reload the list that shows them', () => {
  assert.match(deleteStudent, /reload: \(\) => this\.load\(\)/);
  assert.match(deleteCourse, /reload: \(\) => this\.loadAll\(\)/);
  assert.match(deleteYear, /reload: \(\) => this\.loadAll\(\)/);
});

test('the three deletes go through the flow that tells the delete and the reload apart', () => {
  for (const [what, method] of [
    ['el estudiante', deleteStudent],
    ['el curso', deleteCourse],
    ['el año lectivo', deleteYear],
  ]) {
    assert.match(method, /await deleteThenReload\(\{/, `${what} uses the shared flow`);
    assert.match(method, /remove: \(\) => firstValueFrom\(this\.http\.delete\(/, `${what} deletes through the backend`);
    assert.match(method, /onDeleteFailure:/, `${what} tells a failed delete apart`);
  }
});
