import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import absenceRouter from '../src/controllers/absence.controller';
import justificationRouter from '../src/controllers/justification.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { Role } from '../src/entities/Role';
import { RolePermission } from '../src/entities/RolePermission';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_jcas_inst_';
const TEST_ROLE_PREFIX = '__test_jcas_role_';
const TEST_USER_PREFIX = 'testuser_jcas_';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  // Short enough to fit the narrowest name column (academic_years.name is
  // varchar(20)) while still being unique inside the run.
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
}

async function cleanup(): Promise<void> {
  // The audit table is append-only, so its rows only go away with the purge
  // flag set inside the very transaction that deletes them.
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
      [`${TEST_INST_PREFIX}%`],
    );
  });

  const inst = [`${TEST_INST_PREFIX}%`];
  // The attachments table only exists once another test file created it.
  const [attachments] = await AppDataSource.query(
    `SELECT to_regclass(current_schema() || '.justification_attachments') AS regclass`,
  );
  if (attachments?.regclass) {
    await AppDataSource.query(
      `DELETE FROM justification_attachments WHERE justification_id IN (
          SELECT j.id FROM justifications j JOIN institutions i ON i.id = j.institution_id WHERE i.name LIKE $1)`,
      inst,
    );
  }
  await AppDataSource.query(
    `DELETE FROM justification_absences WHERE justification_id IN (
        SELECT j.id FROM justifications j JOIN institutions i ON i.id = j.institution_id WHERE i.name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM justification_absences WHERE absence_id IN (
        SELECT a.id FROM absences a JOIN institutions i ON i.id = a.institution_id WHERE i.name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM justifications WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  const byInstitution = (table: string) =>
    AppDataSource.query(`DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await byInstitution('absences');
  await byInstitution('student_withdrawals');
  await byInstitution('enrollments');
  await byInstitution('students');
  await byInstitution('academic_years');
  await byInstitution('courses');
  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
  await AppDataSource.query(
    `DELETE FROM user_modules WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`,
    [`${TEST_ROLE_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

// The role of the caller: it may read, create, update and delete both
// absences and justifications, and it is bound to one institution.
async function createTestRole(): Promise<Role> {
  const repo = AppDataSource.getRepository(Role);
  const role = await repo.save(repo.create({
    name: uniqueName(TEST_ROLE_PREFIX),
    description: null,
    isActive: true,
    deletedAt: null,
  }));
  const permRepo = AppDataSource.getRepository(RolePermission);
  for (const resource of ['absences', 'justifications']) {
    await permRepo.save(permRepo.create({
      roleId: role.id,
      resource,
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    }));
  }
  return role;
}

interface Fixture {
  token: string;
  userId: number;
  username: string;
  institutionId: number;
  enrollmentId: number;
}

async function createFixture(): Promise<Fixture> {
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
  const courseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_jcas_course_'), institutionId],
  );
  const yearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', false) RETURNING id`,
    [uniqueName('J'), institutionId],
  );
  const studentId = await insertRow(
    `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('ALUMNO '), institutionId],
  );
  const enrollmentId = await insertRow(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4, true) RETURNING id`,
    [studentId, courseId, yearId, institutionId],
  );
  const role = await createTestRole();
  const { token, id: userId, username } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: role.name,
    institutionId,
  });
  return { token, userId, username, institutionId, enrollmentId };
}

async function api(
  method: string,
  urlPath: string,
  opts: { token: string; institutionId: number; body?: unknown },
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
    'X-Institution-Id': String(opts.institutionId),
  };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

// The absences are created through the API, so their rows and their links
// are the ones the application writes.
async function createAbsences(fx: Fixture, dateFrom: string, dateTo: string): Promise<number[]> {
  const res = await api('POST', '/api/absences', {
    token: fx.token,
    institutionId: fx.institutionId,
    body: { enrollmentId: fx.enrollmentId, type: 'F', dateFrom, dateTo },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const rows = await absencesOf(fx.enrollmentId);
  return rows.map((r: any) => Number(r.id));
}

async function createJustification(fx: Fixture, absenceIds: number[]): Promise<number> {
  const res = await api('POST', '/api/justifications', {
    token: fx.token,
    institutionId: fx.institutionId,
    body: { enrollmentId: fx.enrollmentId, reason: 'Cita medica', notifiedBy: 'Madre', absenceIds },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return Number(res.body.id);
}

async function deleteAbsence(fx: Fixture, absenceId: number): Promise<{ status: number; body: any }> {
  return api('DELETE', `/api/absences/${absenceId}`, {
    token: fx.token,
    institutionId: fx.institutionId,
  });
}

async function eventsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, institution_id, event_type, entity_type, entity_id, actor_user_id,
            actor_username, actor_name, payload
       FROM domain_events WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function absencesOf(enrollmentId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, enrollment_id, date::text AS date, type, notes, is_active, deleted_at
       FROM absences WHERE enrollment_id = $1 ORDER BY id`,
    [enrollmentId],
  );
}

async function absenceRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, enrollment_id, date::text AS date, type, is_active, deleted_at FROM absences WHERE id = $1`,
    [id],
  );
  return row;
}

async function justificationRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, enrollment_id, reason, notified_by, is_active, deleted_at FROM justifications WHERE id = $1`,
    [id],
  );
  return row;
}

async function linkedAbsences(justificationId: number): Promise<number[]> {
  const rows = await AppDataSource.query(
    `SELECT absence_id FROM justification_absences WHERE justification_id = $1 ORDER BY absence_id`,
    [justificationId],
  );
  return rows.map((r: any) => Number(r.absence_id));
}

// A trigger that rejects the event insert of one institution: the delete
// that writes the event has to roll back with it.
async function installFailingEventTrigger(institutionId: number): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_jcas_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_jcas_fail_event()`);
  await AppDataSource.query(
    `CREATE OR REPLACE FUNCTION test_jcas_fail_event() RETURNS trigger AS $$
     BEGIN
       IF NEW.institution_id = ${institutionId} THEN
         RAISE EXCEPTION 'domain event insert failed';
       END IF;
       RETURN NEW;
     END;
     $$ LANGUAGE plpgsql`,
  );
  await AppDataSource.query(
    `CREATE TRIGGER trg_test_jcas_fail_event
       BEFORE INSERT ON domain_events
       FOR EACH ROW EXECUTE FUNCTION test_jcas_fail_event()`,
  );
}

async function removeFailingEventTrigger(): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_jcas_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_jcas_fail_event()`);
}

before(async () => {
  await AppDataSource.initialize();
  // The actor snapshot of the audit rows (migration 38) and the academic year
  // of the course scope (the user_courses table) are added here, so the file
  // does not depend on the order the suite runs its files in.
  await AppDataSource.query(`ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_username VARCHAR(100) NULL`);
  await AppDataSource.query(`ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_name VARCHAR(200) NULL`);
  await AppDataSource.query(`ALTER TABLE user_courses ADD COLUMN IF NOT EXISTS academic_year_id INTEGER`);

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/absences', absenceRouter);
  app.use('/api/justifications', justificationRouter);
  app.use(errorMiddleware);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await cleanup();
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(cleanup);

// ─────────────────────────────────────────────────────────────────────
// R1 — the last absence of a justification takes it down with it
// ─────────────────────────────────────────────────────────────────────
test('deleting the last absence of a justification records JustificationDeleted', async () => {
  const fx = await createFixture();
  const [absenceId] = await createAbsences(fx, '2026-03-02', '2026-03-02');
  const justificationId = await createJustification(fx, [absenceId]);

  const recordedBefore = (await eventsOf(fx.institutionId)).length;
  const res = await deleteAbsence(fx, absenceId);
  assert.equal(res.status, 204, 'the delete is still accepted');

  const events = (await eventsOf(fx.institutionId)).slice(recordedBefore);

  // a — the event names the justification
  const deleted = events.filter((e: any) => e.event_type === 'JustificationDeleted');
  assert.equal(deleted.length, 1, 'exactly one JustificationDeleted was recorded');
  const [event] = deleted;
  assert.equal(event.entity_type, 'justification');
  assert.equal(Number(event.entity_id), justificationId);

  // b — the event belongs to the institution of the absence
  assert.equal(Number(event.institution_id), fx.institutionId);

  // c — the event carries the actor and its snapshot
  assert.equal(Number(event.actor_user_id), fx.userId, 'the event names the deleting user');
  assert.equal(event.actor_username, fx.username, 'the event carries the username of the actor');
  assert.equal(event.actor_name, `Test ${fx.username}`, 'the event carries the name of the actor');

  // d — the "before" is the justification as it was before the delete
  assert.deepEqual(event.payload.before, {
    id: justificationId,
    enrollmentId: fx.enrollmentId,
    reason: 'Cita medica',
    notifiedBy: 'Madre',
    absenceIds: [absenceId],
  });

  // e — the justification is gone, so there is no "after"
  assert.equal(event.payload.after, null);

  // f — the absence and the justification, and nothing else
  assert.deepEqual(
    events.map((e: any) => e.event_type),
    ['AbsenceDeleted', 'JustificationDeleted'],
    'the absence and the cascaded justification are the only events',
  );
  assert.equal(Number(events[0].entity_id), absenceId, 'the AbsenceDeleted names the absence');
  assert.equal(
    events.filter((e: any) => e.event_type === 'JustificationUpdated').length,
    0,
    'the justification was not updated',
  );

  // P2 — the cascade still changes the same rows
  const absence = await absenceRow(absenceId);
  assert.ok(absence.deleted_at, 'the absence is soft-deleted');
  assert.equal(absence.is_active, false, 'the absence is no longer active');
  assert.deepEqual(await linkedAbsences(justificationId), [], 'the link is gone');
  const justification = await justificationRow(justificationId);
  assert.ok(justification.deleted_at, 'the justification is soft-deleted');
  assert.equal(justification.is_active, false, 'the justification is no longer active');
});

// ─────────────────────────────────────────────────────────────────────
// R2 — one absence of several only unlinks itself
// ─────────────────────────────────────────────────────────────────────
test('deleting one of several absences records JustificationUpdated', async () => {
  const fx = await createFixture();
  const absenceIds = await createAbsences(fx, '2026-03-02', '2026-03-04');
  assert.equal(absenceIds.length, 3, 'the fixture holds three absences');
  const justificationId = await createJustification(fx, absenceIds);
  const targetId = absenceIds[1];

  const recordedBefore = (await eventsOf(fx.institutionId)).length;
  const res = await deleteAbsence(fx, targetId);
  assert.equal(res.status, 204, 'the delete is still accepted');

  const events = (await eventsOf(fx.institutionId)).slice(recordedBefore);

  // a — the event names the justification
  const updated = events.filter((e: any) => e.event_type === 'JustificationUpdated');
  assert.equal(updated.length, 1, 'exactly one JustificationUpdated was recorded');
  const [event] = updated;
  assert.equal(event.entity_type, 'justification');
  assert.equal(Number(event.entity_id), justificationId);

  // b — the event carries the actor and its snapshot
  assert.equal(Number(event.actor_user_id), fx.userId, 'the event names the deleting user');
  assert.equal(event.actor_username, fx.username, 'the event carries the username of the actor');
  assert.equal(event.actor_name, `Test ${fx.username}`, 'the event carries the name of the actor');

  // c — the "before" holds every linked absence, the deleted one included
  assert.deepEqual(
    event.payload.before.absenceIds,
    [...absenceIds].sort((a, b) => a - b),
    'the "before" holds every linked absence, sorted',
  );

  // d — the "after" holds the same list without the deleted absence
  assert.deepEqual(
    event.payload.after.absenceIds,
    absenceIds.filter((id) => id !== targetId).sort((a, b) => a - b),
    'the "after" holds the remaining absences',
  );

  // e — the rest of the snapshot did not change
  const row = await justificationRow(justificationId);
  for (const field of ['id', 'enrollmentId', 'reason', 'notifiedBy']) {
    assert.equal(
      event.payload.before[field],
      event.payload.after[field],
      `${field} is the same on both sides`,
    );
  }
  assert.equal(event.payload.before.id, row.id);
  assert.equal(event.payload.before.enrollmentId, row.enrollment_id);
  assert.equal(event.payload.before.reason, row.reason);
  assert.equal(event.payload.before.notifiedBy, row.notified_by);

  // f — the absence and the justification, and nothing else
  assert.deepEqual(
    events.map((e: any) => e.event_type),
    ['AbsenceDeleted', 'JustificationUpdated'],
    'the absence and the relinked justification are the only events',
  );
  assert.equal(Number(events[0].entity_id), targetId, 'the AbsenceDeleted names the deleted absence');
  assert.equal(
    events.filter((e: any) => e.event_type === 'JustificationDeleted').length,
    0,
    'the justification was not deleted',
  );
  const justification = await justificationRow(justificationId);
  assert.equal(justification.deleted_at, null, 'the justification is still live');
  assert.equal(justification.is_active, true, 'the justification is still active');

  // P2 — the cascade still changes the same rows
  const absence = await absenceRow(targetId);
  assert.ok(absence.deleted_at, 'the absence is soft-deleted');
  assert.equal(absence.is_active, false, 'the absence is no longer active');
  assert.deepEqual(
    await linkedAbsences(justificationId),
    absenceIds.filter((id) => id !== targetId).sort((a, b) => a - b),
    'the other links are still there',
  );
});

// ─────────────────────────────────────────────────────────────────────
// R3 — a failing event insert rolls the whole delete back
// ─────────────────────────────────────────────────────────────────────
test('a failing event insert rolls the cascade back', async (t) => {
  const cases: Array<{ name: string; absenceCount: number }> = [
    { name: 'the last linked absence', absenceCount: 1 },
    { name: 'one of several linked absences', absenceCount: 3 },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      // The fixture is written with SQL, so the institution holds no event
      // before the request: "no event at all" is then literally true.
      const absenceIds: number[] = [];
      for (let i = 0; i < c.absenceCount; i++) {
        absenceIds.push(await insertRow(
          `INSERT INTO absences (institution_id, enrollment_id, date, type) VALUES ($1, $2, $3, 'F') RETURNING id`,
          [fx.institutionId, fx.enrollmentId, `2026-03-0${i + 2}`],
        ));
      }
      const justificationId = await insertRow(
        `INSERT INTO justifications (institution_id, enrollment_id, reason, notified_by)
         VALUES ($1, $2, 'Cita medica', 'Madre') RETURNING id`,
        [fx.institutionId, fx.enrollmentId],
      );
      for (const absenceId of absenceIds) {
        await AppDataSource.query(
          `INSERT INTO justification_absences (justification_id, absence_id) VALUES ($1, $2)`,
          [justificationId, absenceId],
        );
      }
      const targetId = absenceIds[Math.floor(absenceIds.length / 2)];

      assert.equal((await eventsOf(fx.institutionId)).length, 0, 'the fixture recorded no event');

      await installFailingEventTrigger(fx.institutionId);
      try {
        const res = await deleteAbsence(fx, targetId);
        assert.ok(res.status >= 500, `the failing insert surfaces as a server error (got ${res.status})`);
      } finally {
        await removeFailingEventTrigger();
      }

      const absence = await absenceRow(targetId);
      assert.equal(absence.deleted_at, null, 'the absence deletion was rolled back');
      assert.equal(absence.is_active, true, 'the absence is still active');
      assert.deepEqual(await linkedAbsences(justificationId), absenceIds, 'the links are still there');
      const justification = await justificationRow(justificationId);
      assert.equal(justification.deleted_at, null, 'the justification was not soft-deleted');
      assert.equal(justification.is_active, true, 'the justification is still active');
      assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was stored');
    });
  }
});

// ─────────────────────────────────────────────────────────────────────
// P1 — an absence without a justification is unchanged
// ─────────────────────────────────────────────────────────────────────
test('deleting an absence without a justification records only AbsenceDeleted', async () => {
  const fx = await createFixture();
  const [absenceId] = await createAbsences(fx, '2026-03-02', '2026-03-02');

  const recordedBefore = (await eventsOf(fx.institutionId)).length;
  const res = await deleteAbsence(fx, absenceId);
  assert.equal(res.status, 204, 'the delete is still accepted');

  const events = (await eventsOf(fx.institutionId)).slice(recordedBefore);
  assert.equal(
    events.filter((e: any) => e.event_type === 'AbsenceDeleted').length,
    1,
    'exactly one AbsenceDeleted was recorded',
  );
  assert.equal(
    events.filter((e: any) => e.entity_type === 'justification').length,
    0,
    'no justification event was recorded',
  );

  const absence = await absenceRow(absenceId);
  assert.ok(absence.deleted_at, 'the absence is soft-deleted');
  assert.equal(absence.is_active, false, 'the absence is no longer active');
});
