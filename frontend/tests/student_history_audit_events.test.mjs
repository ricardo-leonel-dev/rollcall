// The audit trail of the history of a student: who may read it, what an
// event says and how its pages are asked for.
//
// Plain JS test, runs under `node --test` with no compilation step, like
// tests/history_timeline_withdrawal_types.test.mjs. The helpers are imported
// straight from their TypeScript source with Node's type stripping.
//
// What the user SEES on the screen is not asserted here — that needs a
// browser. What is asserted here is the decision behind it: the gate, the
// names of the events, the summary of a change and the address of a page.
//
//   node --test tests/student_history_audit_events.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FE_ROOT = resolve(__dirname, '..');

const dialogSource = readFileSync(
  resolve(FE_ROOT, 'src/app/features/students/student-history-dialog.component.ts'), 'utf8',
);

// One method of a component, read from its signature to the end of its body.
function readMethod(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `${signature} exists`);
  const end = source.indexOf('\n  }\n', start);
  assert.notEqual(end, -1, `${signature} has a body`);
  return source.slice(start, end);
}

const auditUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/audit-event.util.ts')).href
);
const permissionUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/permission.util.ts')).href
);
const markUtil = await import(
  pathToFileURL(resolve(FE_ROOT, 'src/app/shared/utils/timeline-meta.util.ts')).href
);

const {
  AUDIT_EVENT_LABELS,
  auditActorName,
  auditChangeSummary,
  auditDateTime,
  auditEventLabel,
  auditEventsUrl,
  auditValue,
} = auditUtil;
const { canReadResource } = permissionUtil;
const { auditEntityMeta } = markUtil;

// ----- who may read the trail -----

const row = (resource, canRead) => ({ resource, canRead, canCreate: false, canUpdate: false, canDelete: false });

test('the trail is read by the roles that may read it', () => {
  assert.equal(canReadResource([row('audit-events', true)], 'audit-events', false), true);
});

test('a role that may not read the trail does not see it', () => {
  assert.equal(canReadResource([row('audit-events', false)], 'audit-events', false), false);
});

test('a role without the resource does not see the trail', () => {
  assert.equal(canReadResource([row('absences', true)], 'audit-events', false), false);
});

test('a request that failed leaves the trail hidden', () => {
  assert.equal(canReadResource(null, 'audit-events', false), false);
});

test('the superadmin reads the trail without a permission of its own', () => {
  assert.equal(canReadResource(null, 'audit-events', true), true);
});

// The rule of the superadmin lives in the utility: the dialog asks it with
// the flag of the user and does not decide on its own.
const loadAuditPermission = readMethod(dialogSource, 'private async loadAuditPermission');

test('the dialog asks the utility with the flag of the user', () => {
  assert.match(loadAuditPermission, /const isSuperAdmin = this\.auth\.isSuperAdmin\(\)/);
  assert.match(loadAuditPermission, /canReadResource\(rows, 'audit-events', isSuperAdmin\)/);
});

test('the dialog does not decide the superadmin case on its own', () => {
  assert.doesNotMatch(loadAuditPermission, /this\.canSeeAudit\.set\(true\)/);
  assert.doesNotMatch(loadAuditPermission, /if \(this\.auth\.isSuperAdmin\(\)\)/);
});

test('the superadmin does not ask for the permissions the backend does not need', () => {
  assert.match(loadAuditPermission, /isSuperAdmin\s*\n?\s*\?\s*null/);
  assert.match(loadAuditPermission, /this\.http\.get<RolePermission\[\]>\(`\/api\/roles\/permissions\/\$\{roleId\}`\)/);
});

test('a user without a role does not see the trail', () => {
  assert.match(loadAuditPermission, /if \(!isSuperAdmin && roleId === null\) return;/);
});

// ----- the names of the events -----

const BACKEND_EVENT_TYPES = [
  'AbsenceRecorded', 'AbsenceUpdated', 'AbsenceDeleted',
  'CitationCreated', 'CitationUpdated', 'CitationClosed', 'CitationDeleted',
  'EnrollmentCreated', 'EnrollmentUpdated', 'EnrollmentDeleted',
  'JustificationCreated', 'JustificationUpdated', 'JustificationDeleted',
  'StudentWithdrawn', 'StudentReinstated', 'WithdrawalVisibilityChanged',
];

test('the trail knows every event the backend writes', () => {
  assert.deepEqual(Object.keys(AUDIT_EVENT_LABELS).sort(), [...BACKEND_EVENT_TYPES].sort());
});

test('every event of the trail is named in Spanish', () => {
  for (const type of BACKEND_EVENT_TYPES) {
    const label = auditEventLabel(type);
    assert.ok(label && label !== type, `${type} has a name of its own`);
    assert.match(label, /[a-záéíóúñ]/i, `${type} is named in words`);
  }
});

test('the names of the trail say what happened, not only what it is', () => {
  assert.equal(auditEventLabel('AbsenceRecorded'), 'Falta registrada');
  assert.equal(auditEventLabel('AbsenceDeleted'), 'Falta eliminada');
  assert.equal(auditEventLabel('StudentReinstated'), 'Estudiante reincorporado');
});

test('an event the build has never heard of is still named', () => {
  assert.equal(auditEventLabel('PromotionRecorded'), 'Evento de auditoría');
});

// ----- what an event says -----

test('a creation says what the new record carries', () => {
  const summary = auditChangeSummary({
    before: null,
    after: { id: 7, enrollmentId: 3, date: '2026-12-01', notes: null },
  });

  assert.equal(summary.kind, 'created');
  assert.deepEqual(summary.changes.map(c => c.field), ['date']);
  assert.equal(summary.changes[0].after, '01/12/2026');
});

test('a deletion says what the record carried', () => {
  const summary = auditChangeSummary({
    before: { id: 7, enrollmentId: 3, reason: 'Cita del tutor' },
    after: null,
  });

  assert.equal(summary.kind, 'deleted');
  assert.deepEqual(summary.changes.map(c => c.field), ['reason']);
  assert.equal(summary.changes[0].before, 'Cita del tutor');
});

test('the identity of the record is not part of the change, but a change of enrollment is', () => {
  const moved = auditChangeSummary({
    before: { enrollmentId: 3, reason: 'Cita del tutor' },
    after: { enrollmentId: 4, reason: 'Cita del tutor' },
  });

  assert.deepEqual(moved.changes.map(c => c.field), ['enrollmentId']);
  assert.equal(moved.changes[0].before, '3');
  assert.equal(moved.changes[0].after, '4');
});

test('an update says what changed and nothing else', () => {
  const summary = auditChangeSummary({
    before: { date: '2026-12-01', type: 'falta', notes: 'Old' },
    after: { date: '2026-12-01', type: 'atraso', notes: 'Old' },
  });

  assert.equal(summary.kind, 'updated');
  assert.deepEqual(summary.changes.map(c => c.field), ['type']);
  assert.equal(summary.changes[0].before, 'falta');
  assert.equal(summary.changes[0].after, 'atraso');
});

test('a field that became empty is still a change', () => {
  const summary = auditChangeSummary({
    before: { notes: 'Se justificó' },
    after: { notes: null },
  });

  assert.equal(summary.kind, 'updated');
  assert.equal(summary.changes.length, 1);
  assert.equal(summary.changes[0].before, 'Se justificó');
  assert.equal(summary.changes[0].after, '—');
});

test('an event without a payload changes nothing', () => {
  const summary = auditChangeSummary({});

  assert.equal(summary.kind, 'created');
  assert.deepEqual(summary.changes, []);
});

// ----- the values of a change -----

test('a date is read in the format of the school', () => {
  assert.equal(auditValue('2026-12-01'), '01/12/2026');
});

test('a moment in time is read like the moment of the event', () => {
  const value = auditValue('2026-12-06T12:00:00.000Z');

  assert.match(value, /diciembre de 2026/);
  assert.match(value, /\d{2}:\d{2}/);
  assert.doesNotMatch(value, /T12:00/);
});

test('a plain date keeps the date it was read with', () => {
  assert.equal(auditValue('2026-12-01'), '01/12/2026');
  assert.doesNotMatch(auditValue('2026-12-01'), /:/);
});

test('a name, a username and a free text are left as they came', () => {
  assert.equal(auditValue('Cita del tutor'), 'Cita del tutor');
  assert.equal(auditValue('mferna'), 'mferna');
  assert.equal(auditValue('Se justificó la falta el 2026-12-01'), 'Se justificó la falta el 2026-12-01');
});

test('the moment a change carries is read like any other value of the change', () => {
  const summary = auditChangeSummary({
    before: null,
    after: { id: 11, enrollmentId: 101, revertedAt: '2026-12-06T12:00:00.000Z' },
  });

  const reverted = summary.changes.find(c => c.field === 'revertedAt');
  assert.ok(reverted, 'the change carries the moment of the reversion');
  assert.match(reverted.after, /diciembre de 2026/);
  assert.doesNotMatch(reverted.after, /T12:00/);
});

test('a yes or no field is read as a word', () => {
  assert.equal(auditValue(true), 'Sí');
  assert.equal(auditValue(false), 'No');
});

test('an empty value is read as a dash', () => {
  assert.equal(auditValue(null), '—');
  assert.equal(auditValue(undefined), '—');
});

test('a list of identifiers is read as a list', () => {
  assert.equal(auditValue([12, 13]), '12, 13');
  assert.equal(auditValue([]), '—');
});

test('the fields of a change are named in the words of the school', () => {
  const summary = auditChangeSummary({
    before: null,
    after: { studentId: 3, withdrawalDate: '2026-12-01' },
  });

  assert.deepEqual(summary.changes.map(c => c.label), ['Estudiante', 'Fecha del retiro']);
});

// ----- who did it and when -----

test('the actor is named by the name it had at the moment of the event', () => {
  assert.equal(auditActorName({ actorName: 'María Fernández', actorUsername: 'mferna' }), 'María Fernández');
});

test('an actor without a name is named by its username', () => {
  assert.equal(auditActorName({ actorName: null, actorUsername: 'mferna' }), 'mferna');
});

test('an event without an actor is a movement of the system', () => {
  assert.equal(auditActorName({ actorName: null, actorUsername: null }), 'Sistema');
});

test('the moment of an event is read in Spanish and in the timezone of the browser', () => {
  assert.match(auditDateTime('2026-12-06T12:00:00.000Z'), /diciembre de 2026/);
});

test('a moment that cannot be read is left as it came', () => {
  assert.equal(auditDateTime('not a date'), 'not a date');
});

test('the trail draws the mark of the record the event belongs to', () => {
  const absence = auditEntityMeta('absence');
  const withdrawal = auditEntityMeta('student_withdrawal');

  assert.notEqual(absence.icon, withdrawal.icon);
  assert.equal(withdrawal.icon, 'logout');
});

// ----- the pages of the trail -----

test('the first page asks for the events of the enrollment', () => {
  const url = auditEventsUrl(42, null, 50);

  assert.match(url, /^\/api\/audit-events\?/);
  assert.match(url, /enrollment_id=42/);
  assert.match(url, /limit=50/);
  assert.doesNotMatch(url, /before_id/);
});

test('the next page asks for the events before the cursor', () => {
  const url = auditEventsUrl(42, 900, 50);

  assert.match(url, /enrollment_id=42/);
  assert.match(url, /before_id=900/);
});
