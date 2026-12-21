import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import authRouter from '../src/controllers/auth.controller';
import absenceRouter from '../src/controllers/absence.controller';
import auditEventRouter from '../src/controllers/audit-event.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_FILE = '42_absence_register_prefs_and_notified.sql';

const TEST_INST_PREFIX = '__test_anot_';
const TEST_ROLE_PREFIX = '__test_anot_role_';
const TEST_USER_PREFIX = 'testuser_anot_';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;
// The columns of v_absences_detail before the migration is applied (R1 f).
let viewColumnsBefore: string[] = [];

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

function migrationPath(filename: string): string {
  const candidates = [
    path.resolve(process.cwd(), '..', 'postgres', filename),
    path.resolve(__dirname, '..', '..', 'postgres', filename),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return found;
}

async function runMigration(): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(MIGRATION_FILE), 'utf8'));
}

async function columnsOf(table: string): Promise<Array<{ column_name: string; data_type: string; is_nullable: string }>> {
  return AppDataSource.query(
    `SELECT column_name, data_type, is_nullable
       FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = $1
      ORDER BY ordinal_position`,
    [table],
  );
}

async function viewColumns(): Promise<string[]> {
  return (await columnsOf('v_absences_detail')).map((c) => c.column_name);
}

async function catalogRow(actionKey: string): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT action_key, placeholders, default_template FROM message_template_actions WHERE action_key = $1`,
    [actionKey],
  );
  return row;
}

async function cleanup(): Promise<void> {
  // The audit table is append-only, so its rows only go away with the purge
  // flag set inside the very transaction that deletes them.
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events
        WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)
           OR actor_username LIKE $2`,
      [`${TEST_INST_PREFIX}%`, `${TEST_USER_PREFIX}%`],
    );
  });

  await AppDataSource.query(
    `DELETE FROM user_preferences WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );

  const inst = [`${TEST_INST_PREFIX}%`];
  const byInstitution = (table: string) =>
    AppDataSource.query(`DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await byInstitution('absences');
  await byInstitution('student_withdrawals');
  await byInstitution('withdrawal_reasons');
  await byInstitution('enrollments');
  await byInstitution('students');
  // The course scope points at the years and the courses of the institution,
  // so it goes before them.
  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
  await AppDataSource.query(
    `DELETE FROM user_modules WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
  await byInstitution('academic_years');
  await byInstitution('courses');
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

async function createInstitution(): Promise<number> {
  return insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
}

async function createCourse(institutionId: number): Promise<number> {
  return insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_anot_course_'), institutionId],
  );
}

async function createAcademicYear(institutionId: number, isActive: boolean): Promise<number> {
  return insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', $3) RETURNING id`,
    [`Y${++counter}`, institutionId, isActive],
  );
}

async function createStudent(institutionId: number): Promise<number> {
  return insertRow(
    `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('ALUMNO '), institutionId],
  );
}

async function createEnrollment(institutionId: number, courseId: number, yearId: number, studentId: number): Promise<number> {
  return insertRow(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4, true) RETURNING id`,
    [studentId, courseId, yearId, institutionId],
  );
}

async function createAbsence(
  institutionId: number,
  enrollmentId: number,
  date: string,
  type: 'F' | 'AT' = 'F',
  notes: string | null = 'Original',
): Promise<number> {
  return insertRow(
    `INSERT INTO absences (institution_id, enrollment_id, date, type, notes) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [institutionId, enrollmentId, date, type, notes],
  );
}

async function createRole(perms: Array<{
  resource: string;
  canRead?: boolean;
  canCreate?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
}>): Promise<{ id: number; name: string }> {
  const name = uniqueName(TEST_ROLE_PREFIX);
  const [role] = await AppDataSource.query(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, NULL, TRUE) RETURNING id, name`,
    [name],
  );
  for (const p of perms) {
    await AppDataSource.query(
      `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [role.id, p.resource, p.canRead ?? false, p.canCreate ?? false, p.canUpdate ?? false, p.canDelete ?? false],
    );
  }
  return { id: Number(role.id), name };
}

async function createUser(roleName: string, institutionId: number | null) {
  return createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName,
    institutionId,
  });
}

interface Fixture {
  token: string;
  userId: number;
  username: string;
  institutionId: number;
  courseId: number;
  yearId: number;
  enrollmentId: number;
  absenceId: number;
}

// One institution with an active year (the course scope is resolved against
// it), one course, one enrollment and one absence of 2026-03-02. The caller
// is a superadmin that names the institution in the header.
async function createFixture(opts: { type?: 'F' | 'AT' } = {}): Promise<Fixture> {
  const institutionId = await createInstitution();
  const courseId = await createCourse(institutionId);
  const yearId = await createAcademicYear(institutionId, true);
  const studentId = await createStudent(institutionId);
  const enrollmentId = await createEnrollment(institutionId, courseId, yearId, studentId);
  const absenceId = await createAbsence(institutionId, enrollmentId, '2026-03-02', opts.type ?? 'F');
  const { token, id: userId, username } = await createUser('superadmin', null);
  return { token, userId, username, institutionId, courseId, yearId, enrollmentId, absenceId };
}

async function request(
  method: string,
  urlPath: string,
  opts: { token?: string | null; institutionId?: number | null; body?: unknown } = {},
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  if (opts.institutionId != null) headers['X-Institution-Id'] = String(opts.institutionId);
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

async function putNotified(
  token: string,
  institutionId: number | null,
  id: number | string,
  body: unknown,
): Promise<{ status: number; body: any }> {
  return request('PUT', `/api/absences/${id}/notified`, { token, institutionId, body });
}

async function absenceRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, enrollment_id, date::text AS date, type, notes, deleted_at,
            notified_at, notified_by_user_id
       FROM absences WHERE id = $1`,
    [id],
  );
  return row;
}

async function eventsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT event_type, entity_type, entity_id, actor_user_id, payload
       FROM domain_events WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

before(async () => {
  await AppDataSource.initialize();
  // The actor snapshot of the audit rows (migration 38) and the academic year
  // of the course scope (the user_courses table) are added here, so the file
  // does not depend on the order the suite runs its files in.
  await AppDataSource.query(`ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_username VARCHAR(100) NULL`);
  await AppDataSource.query(`ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_name VARCHAR(200) NULL`);
  await AppDataSource.query(`ALTER TABLE user_courses ADD COLUMN IF NOT EXISTS academic_year_id INTEGER`);

  viewColumnsBefore = await viewColumns();
  await runMigration();

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/absences', absenceRouter);
  app.use('/api/audit-events', auditEventRouter);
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
// R1 — migration 42 (cases a, b, e, f; c, d and g live in user-preferences)
// ─────────────────────────────────────────────────────────────────────
test('R1 a — the migration adds the notified columns to absences', async () => {
  const columns = await columnsOf('absences');
  const notifiedAt = columns.find((c) => c.column_name === 'notified_at');
  const notifiedBy = columns.find((c) => c.column_name === 'notified_by_user_id');

  assert.ok(notifiedAt, 'notified_at exists');
  assert.equal(notifiedAt.data_type, 'timestamp with time zone');
  assert.equal(notifiedAt.is_nullable, 'YES');

  assert.ok(notifiedBy, 'notified_by_user_id exists');
  assert.equal(notifiedBy.data_type, 'integer');
  assert.equal(notifiedBy.is_nullable, 'YES');

  const [fk] = await AppDataSource.query(
    `SELECT c.confrelid::regclass::text AS ref, c.confdeltype::text AS on_delete
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
      WHERE n.nspname = current_schema() AND t.relname = 'absences' AND c.contype = 'f'
        AND a.attname = 'notified_by_user_id'`,
  );
  assert.ok(fk, 'notified_by_user_id has a foreign key');
  assert.ok(String(fk.ref).endsWith('users'), `the key points at users (${fk.ref})`);
  assert.equal(fk.on_delete, 'n', 'deleting the user leaves the column NULL');
});

test('R1 b — an absence inserted without the new columns reads NULL and a marked row survives a re-apply', async () => {
  const fx = await createFixture();

  const fresh = await absenceRow(fx.absenceId);
  assert.equal(fresh.notified_at, null, 'an absence written without the columns has no notice');
  assert.equal(fresh.notified_by_user_id, null);

  await AppDataSource.query(
    `UPDATE absences SET notified_at = NOW(), notified_by_user_id = $2 WHERE id = $1`,
    [fx.absenceId, fx.userId],
  );
  const marked = await absenceRow(fx.absenceId);
  assert.ok(marked.notified_at, 'the row is marked');

  await runMigration();

  assert.deepEqual(await absenceRow(fx.absenceId), marked, 'applying the file again rewrites no row');
});

test('R1 e — applying the file a second time changes neither the schema nor the data', async () => {
  const fx = await createFixture();
  await AppDataSource.query(
    `UPDATE absences SET notified_at = NOW(), notified_by_user_id = $2 WHERE id = $1`,
    [fx.absenceId, fx.userId],
  );

  const before = {
    absences: await columnsOf('absences'),
    preferences: await columnsOf('user_preferences'),
    row: await absenceRow(fx.absenceId),
    catalog: await catalogRow('absences'),
  };

  await runMigration();

  assert.deepEqual(await columnsOf('absences'), before.absences);
  assert.deepEqual(await columnsOf('user_preferences'), before.preferences);
  assert.deepEqual(await absenceRow(fx.absenceId), before.row);
  assert.deepEqual(await catalogRow('absences'), before.catalog, 'the catalog row of the absences action is unchanged');
});

test('R1 f — v_absences_detail stays selectable with the same columns', async () => {
  const rows = await AppDataSource.query(`SELECT * FROM v_absences_detail LIMIT 0`);
  assert.ok(Array.isArray(rows), 'the view is still selectable');
  assert.deepEqual(await viewColumns(), viewColumnsBefore, 'the view keeps the columns it had before the migration');
});

// ─────────────────────────────────────────────────────────────────────
// Helpers of the notified endpoint
// ─────────────────────────────────────────────────────────────────────
const NOTIFIED_INVALID = 'notified debe ser true o false';
const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
const ID_INVALID = 'El id debe ser un entero positivo';
const ABSENCE_NOT_FOUND = 'Ausencia no encontrada';
const ENROLLMENT_NOT_FOUND = 'Matrícula no encontrada';
const ENROLLMENT_WITHDRAWN = 'La matrícula está retirada';

async function markDirectly(absenceId: number, userId: number | null, at: Date = new Date()): Promise<void> {
  await AppDataSource.query(
    `UPDATE absences SET notified_at = $2, notified_by_user_id = $3 WHERE id = $1`,
    [absenceId, at, userId],
  );
}

async function withdrawEnrollment(institutionId: number, enrollmentId: number): Promise<void> {
  const reasonId = await insertRow(
    `INSERT INTO withdrawal_reasons (institution_id, name) VALUES ($1, $2) RETURNING id`,
    [institutionId, uniqueName('Motivo ')],
  );
  await AppDataSource.query(
    `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date) VALUES ($1, $2, $3, '2026-07-15')`,
    [institutionId, enrollmentId, reasonId],
  );
}

// A trigger that rejects the event insert of one institution: the change that
// writes the event has to roll back with it.
async function installFailingEventTrigger(institutionId: number): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_anot_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_anot_fail_event()`);
  await AppDataSource.query(
    `CREATE OR REPLACE FUNCTION test_anot_fail_event() RETURNS trigger AS $$
     BEGIN
       IF NEW.institution_id = ${institutionId} THEN
         RAISE EXCEPTION 'domain event insert failed';
       END IF;
       RETURN NEW;
     END;
     $$ LANGUAGE plpgsql`,
  );
  await AppDataSource.query(
    `CREATE TRIGGER trg_test_anot_fail_event
       BEFORE INSERT ON domain_events
       FOR EACH ROW EXECUTE FUNCTION test_anot_fail_event()`,
  );
}

async function removeFailingEventTrigger(): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_anot_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_anot_fail_event()`);
}

async function listAbsences(token: string, institutionId: number, query = '') {
  return request('GET', `/api/absences${query}`, { token, institutionId });
}

// A user of the fixture's institution whose role grants the given absences
// permissions, optionally scoped to some courses of the active year.
async function createInstitutionUser(
  fx: Fixture,
  perms: Array<{ resource: string; canRead?: boolean; canUpdate?: boolean }>,
  courseIds: number[] = [],
): Promise<{ id: number; username: string; token: string }> {
  const role = await createRole(perms);
  const user = await createUser(role.name, fx.institutionId);
  for (const courseId of courseIds) {
    await AppDataSource.query(
      `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
      [user.id, courseId, fx.yearId],
    );
  }
  return user;
}

// ─────────────────────────────────────────────────────────────────────
// R5 — validation of the notified request
// ─────────────────────────────────────────────────────────────────────
test('R5 — an invalid id or body is refused with 400 and changes nothing', async (t) => {
  const cases: Array<{ name: string; id: string; body: unknown; message: string }> = [
    { name: 'a — a body without notified', id: 'ID', body: {}, message: NOTIFIED_INVALID },
    { name: 'b — notified as a string', id: 'ID', body: { notified: 'true' }, message: NOTIFIED_INVALID },
    { name: 'c — a body that is not a JSON object', id: 'ID', body: [], message: BODY_NOT_OBJECT },
    { name: 'd — an id that is not a positive integer', id: 'abc', body: { notified: true }, message: ID_INVALID },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      const before = await absenceRow(fx.absenceId);

      const res = await putNotified(fx.token, fx.institutionId, c.id === 'ID' ? fx.absenceId : c.id, c.body);
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.equal(res.body.error, c.message);

      assert.deepEqual(await absenceRow(fx.absenceId), before, 'the absence is unchanged');
      assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
    });
  }
});

// ─────────────────────────────────────────────────────────────────────
// R4 — marking and unmarking an absence as notified
// ─────────────────────────────────────────────────────────────────────
test('R4 — PUT /api/absences/:id/notified sets or clears the notified state', async (t) => {
  await t.test('a — marking an absence that is not notified', async () => {
    const fx = await createFixture();

    const startedAt = new Date();
    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
    const finishedAt = new Date();

    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body).sort(), ['id', 'notified', 'notifiedAt', 'notifiedByName', 'notifiedByUserId']);
    assert.equal(res.body.id, fx.absenceId);
    assert.equal(res.body.notified, true);
    assert.equal(res.body.notifiedByUserId, fx.userId);
    assert.equal(res.body.notifiedByName, `Test ${fx.username}`, "the caller's full name");

    const notifiedAt = new Date(res.body.notifiedAt);
    assert.ok(notifiedAt >= startedAt && notifiedAt <= finishedAt, `notifiedAt is within the request (${res.body.notifiedAt})`);

    const row = await absenceRow(fx.absenceId);
    assert.equal(new Date(row.notified_at).toISOString(), res.body.notifiedAt, 'the row stores the same instant');
    assert.equal(Number(row.notified_by_user_id), fx.userId);
  });

  await t.test('b — unmarking a notified absence', async () => {
    const fx = await createFixture();
    await markDirectly(fx.absenceId, fx.userId);

    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: false });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, {
      id: fx.absenceId,
      notified: false,
      notifiedAt: null,
      notifiedByUserId: null,
      notifiedByName: null,
    });

    const row = await absenceRow(fx.absenceId);
    assert.equal(row.notified_at, null, 'the row is cleared');
    assert.equal(row.notified_by_user_id, null);
  });

  await t.test('c — marking an absence already notified by someone else keeps who and when', async () => {
    const fx = await createFixture();
    const other = await createUser('superadmin', null);
    await markDirectly(fx.absenceId, other.id, new Date('2026-03-02T15:00:00.000Z'));
    const before = await absenceRow(fx.absenceId);

    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.notified, true);
    assert.equal(res.body.notifiedByUserId, other.id, "the first notifier is kept");
    assert.equal(res.body.notifiedByName, `Test ${other.username}`);
    assert.equal(new Date(res.body.notifiedAt).toISOString(), new Date(before.notified_at).toISOString());

    assert.deepEqual(await absenceRow(fx.absenceId), before, 'the row is unchanged');
  });

  await t.test('d — unmarking an absence that is not notified changes nothing', async () => {
    const fx = await createFixture();
    const before = await absenceRow(fx.absenceId);

    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: false });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, {
      id: fx.absenceId,
      notified: false,
      notifiedAt: null,
      notifiedByUserId: null,
      notifiedByName: null,
    });

    assert.deepEqual(await absenceRow(fx.absenceId), before, 'the row is unchanged');
  });

  await t.test('e — an atraso (AT) is marked like a falta', async () => {
    const fx = await createFixture({ type: 'AT' });

    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.notified, true);
    assert.equal(res.body.notifiedByUserId, fx.userId);
    assert.equal(res.body.notifiedByName, `Test ${fx.username}`);

    const row = await absenceRow(fx.absenceId);
    assert.ok(row.notified_at, 'the row is marked');
    assert.equal(Number(row.notified_by_user_id), fx.userId);
  });

  await t.test('f — a caller without a full name answers its username', async () => {
    const fx = await createFixture();
    await AppDataSource.query(`UPDATE users SET full_name = NULL WHERE id = $1`, [fx.userId]);

    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.notifiedByName, fx.username);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R6 — who may change the notified state
// ─────────────────────────────────────────────────────────────────────
test('R6 — a caller that may not change the absence is refused and changes nothing', async (t) => {
  const updatePerm = [{ resource: 'absences', canRead: true, canUpdate: true }];

  await t.test('a — a role without absences:update gets 403', async () => {
    const fx = await createFixture();
    const reader = await createInstitutionUser(fx, [{ resource: 'absences', canRead: true, canUpdate: false }]);

    const res = await putNotified(reader.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 403, JSON.stringify(res.body));

    const row = await absenceRow(fx.absenceId);
    assert.equal(row.notified_at, null, 'the absence is unchanged');
  });

  await t.test('b — a course-scoped caller gets 404 for an absence outside its scope', async () => {
    const fx = await createFixture();
    const otherCourseId = await createCourse(fx.institutionId);
    const scoped = await createInstitutionUser(fx, updatePerm, [otherCourseId]);

    const res = await putNotified(scoped.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, ENROLLMENT_NOT_FOUND);

    const row = await absenceRow(fx.absenceId);
    assert.equal(row.notified_at, null, 'the absence is unchanged');
  });

  await t.test('c — an absence of another institution is not found', async () => {
    const fx = await createFixture();
    const otherInstitutionId = await createInstitution();
    const otherCourseId = await createCourse(otherInstitutionId);
    const otherYearId = await createAcademicYear(otherInstitutionId, true);
    const otherStudentId = await createStudent(otherInstitutionId);
    const otherEnrollmentId = await createEnrollment(otherInstitutionId, otherCourseId, otherYearId, otherStudentId);
    const otherAbsenceId = await createAbsence(otherInstitutionId, otherEnrollmentId, '2026-03-05');

    const res = await putNotified(fx.token, fx.institutionId, otherAbsenceId, { notified: true });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, ABSENCE_NOT_FOUND);

    const row = await absenceRow(otherAbsenceId);
    assert.equal(row.notified_at, null, 'the absence is unchanged');
  });

  await t.test('d — a soft-deleted absence is not found', async () => {
    const fx = await createFixture();
    await AppDataSource.query(`UPDATE absences SET deleted_at = NOW() WHERE id = $1`, [fx.absenceId]);

    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, ABSENCE_NOT_FOUND);

    const row = await absenceRow(fx.absenceId);
    assert.equal(row.notified_at, null, 'the absence is unchanged');
  });

  await t.test('e — an absence of a withdrawn enrollment is refused with 409', async () => {
    const fx = await createFixture();
    await withdrawEnrollment(fx.institutionId, fx.enrollmentId);

    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, ENROLLMENT_WITHDRAWN);

    const row = await absenceRow(fx.absenceId);
    assert.equal(row.notified_at, null, 'the absence is unchanged');
  });

  await t.test('f — a course-scoped caller marks an absence inside its scope', async () => {
    const fx = await createFixture();
    const scoped = await createInstitutionUser(fx, updatePerm, [fx.courseId]);

    const res = await putNotified(scoped.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.notified, true);
    assert.equal(res.body.notifiedByUserId, scoped.id);
    assert.equal(res.body.notifiedByName, `Test ${scoped.username}`);

    const row = await absenceRow(fx.absenceId);
    assert.ok(row.notified_at, 'the row is marked');
    assert.equal(Number(row.notified_by_user_id), scoped.id);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R7 — the audit event of a notified change
// ─────────────────────────────────────────────────────────────────────
test('R7 — a real change of the notified state writes one AbsenceNotifiedChanged event', async (t) => {
  await t.test('a — marking writes the before and after of the notice', async () => {
    const fx = await createFixture();

    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await eventsOf(fx.institutionId);
    assert.equal(events.length, 1, 'exactly one event was recorded');
    const [event] = events;
    assert.equal(event.event_type, 'AbsenceNotifiedChanged');
    assert.equal(event.entity_type, 'absence');
    assert.equal(Number(event.entity_id), fx.absenceId);
    assert.equal(Number(event.actor_user_id), fx.userId, 'the event names the caller');

    assert.deepEqual(Object.keys(event.payload.before).sort(), [
      'date', 'enrollmentId', 'id', 'notified', 'notifiedAt', 'notifiedByUserId',
    ]);
    assert.equal(event.payload.before.notified, false);
    assert.equal(event.payload.before.notifiedAt, null);
    assert.equal(event.payload.before.notifiedByUserId, null);
    assert.equal(event.payload.before.enrollmentId, fx.enrollmentId);

    assert.equal(event.payload.after.notified, true);
    assert.equal(event.payload.after.notifiedByUserId, fx.userId);
    assert.equal(event.payload.after.enrollmentId, fx.enrollmentId);
    assert.equal(event.payload.after.notifiedAt, res.body.notifiedAt);
    assert.equal(event.payload.after.id, fx.absenceId);
    assert.equal(event.payload.after.date, '2026-03-02');
  });

  await t.test('b — unmarking writes the cleared state', async () => {
    const fx = await createFixture();
    await markDirectly(fx.absenceId, fx.userId, new Date('2026-03-02T15:00:00.000Z'));

    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: false });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await eventsOf(fx.institutionId);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.event_type, 'AbsenceNotifiedChanged');
    assert.equal(event.payload.before.notified, true);
    assert.equal(event.payload.before.notifiedByUserId, fx.userId);
    assert.equal(event.payload.before.notifiedAt, '2026-03-02T15:00:00.000Z');
    assert.equal(event.payload.after.notified, false);
    assert.equal(event.payload.after.notifiedAt, null);
    assert.equal(event.payload.after.notifiedByUserId, null);
  });

  await t.test('c — a request that changes nothing writes no event', async () => {
    const fx = await createFixture();
    await markDirectly(fx.absenceId, fx.userId);
    const other = await createUser('superadmin', null);

    const alreadyMarked = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(alreadyMarked.status, 200, JSON.stringify(alreadyMarked.body));

    await AppDataSource.query(`UPDATE absences SET notified_at = NULL, notified_by_user_id = NULL WHERE id = $1`, [fx.absenceId]);
    const alreadyClear = await putNotified(other.token, fx.institutionId, fx.absenceId, { notified: false });
    assert.equal(alreadyClear.status, 200, JSON.stringify(alreadyClear.body));

    assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
  });

  await t.test('d — the event shows in the audit listing of the enrollment', async () => {
    const fx = await createFixture();
    const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const audit = await request('GET', `/api/audit-events?enrollment_id=${fx.enrollmentId}`, {
      token: fx.token,
      institutionId: fx.institutionId,
    });
    assert.equal(audit.status, 200, JSON.stringify(audit.body));
    const found = audit.body.items.filter((item: any) => item.eventType === 'AbsenceNotifiedChanged');
    assert.equal(found.length, 1, 'the event of the enrollment is listed');
    assert.equal(found[0].entityId, fx.absenceId);
    assert.equal(found[0].payload.after.notified, true);
  });

  await t.test('e — a failing event insert rolls the notified change back', async () => {
    const fx = await createFixture();
    await installFailingEventTrigger(fx.institutionId);
    try {
      const res = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
      assert.equal(res.status, 500, 'the failing insert surfaces as a server error');

      const row = await absenceRow(fx.absenceId);
      assert.equal(row.notified_at, null, 'the change was rolled back');
      assert.equal(row.notified_by_user_id, null);
      assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was stored');
    } finally {
      await removeFailingEventTrigger();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R8 — the listing shows the notified state and who notified
// ─────────────────────────────────────────────────────────────────────
test('R8 — GET /api/absences carries the notified state of each row', async (t) => {
  const listedRow = async (fx: Fixture) => {
    const res = await listAbsences(fx.token, fx.institutionId, `?enrollment_id=${fx.enrollmentId}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = res.body.find((item: any) => item.id === fx.absenceId);
    assert.ok(row, 'the absence is listed');
    return row;
  };

  await t.test('a — a row marked by a user with a full name', async () => {
    const fx = await createFixture();
    const marker = await createUser('superadmin', null);
    await AppDataSource.query(`UPDATE users SET full_name = 'Ana Pérez' WHERE id = $1`, [marker.id]);
    const res = await putNotified(marker.token, fx.institutionId, fx.absenceId, { notified: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const row = await listedRow(fx);
    assert.ok(row.notifiedAt, 'notifiedAt is not null');
    assert.equal(row.notifiedByUserId, marker.id);
    assert.equal(row.notifiedByName, 'Ana Pérez');
  });

  await t.test('b — a row that was never marked', async () => {
    const fx = await createFixture();

    const row = await listedRow(fx);
    assert.equal(row.notifiedAt, null);
    assert.equal(row.notifiedByUserId, null);
    assert.equal(row.notifiedByName, null);
  });

  await t.test('c — the notifier was soft-deleted afterwards', async () => {
    const fx = await createFixture();
    const marker = await createUser('superadmin', null);
    await putNotified(marker.token, fx.institutionId, fx.absenceId, { notified: true });
    await AppDataSource.query(`UPDATE users SET deleted_at = NOW() WHERE id = $1`, [marker.id]);

    const row = await listedRow(fx);
    assert.ok(row.notifiedAt, 'notifiedAt is kept');
    assert.equal(row.notifiedByUserId, marker.id, 'the id is kept');
    assert.equal(row.notifiedByName, null, 'the name of a deleted user is not shown');
  });

  await t.test('d — the notifier was hard-deleted afterwards', async () => {
    const fx = await createFixture();
    const marker = await createUser('superadmin', null);
    await putNotified(marker.token, fx.institutionId, fx.absenceId, { notified: true });
    await AppDataSource.query(`DELETE FROM users WHERE id = $1`, [marker.id]);

    const row = await listedRow(fx);
    assert.ok(row.notifiedAt, 'notifiedAt is kept');
    assert.equal(row.notifiedByUserId, null);
    assert.equal(row.notifiedByName, null);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R9 — a restored absence comes back not notified
// ─────────────────────────────────────────────────────────────────────
test('R9 — recording again an absence that was deleted clears its notice', async () => {
  const fx = await createFixture();
  const marked = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
  assert.equal(marked.status, 200, JSON.stringify(marked.body));

  const deleted = await request('DELETE', `/api/absences/${fx.absenceId}`, { token: fx.token, institutionId: fx.institutionId });
  assert.equal(deleted.status, 204, JSON.stringify(deleted.body));

  const recorded = await request('POST', '/api/absences', {
    token: fx.token,
    institutionId: fx.institutionId,
    body: { enrollmentId: fx.enrollmentId, type: 'F', dateFrom: '2026-03-02', dateTo: '2026-03-02' },
  });
  assert.equal(recorded.status, 201, JSON.stringify(recorded.body));
  assert.equal(recorded.body.created, 1, 'the absence was restored');

  const row = await absenceRow(fx.absenceId);
  assert.equal(row.deleted_at, null, 'the row is live again');
  assert.equal(row.notified_at, null, 'the notice is gone');
  assert.equal(row.notified_by_user_id, null);

  const listed = await listAbsences(fx.token, fx.institutionId, `?enrollment_id=${fx.enrollmentId}`);
  const item = listed.body.find((r: any) => r.id === fx.absenceId);
  assert.ok(item, 'the restored absence is listed');
  assert.equal(item.notifiedAt, null);
  assert.equal(item.notifiedByName, null);
});

// ─────────────────────────────────────────────────────────────────────
// P1 — editing an absence keeps its notified state and its audit event
// ─────────────────────────────────────────────────────────────────────
test('P1 — an edit leaves the notice untouched and keeps the AbsenceUpdated payload', async () => {
  const fx = await createFixture();
  const marked = await putNotified(fx.token, fx.institutionId, fx.absenceId, { notified: true });
  assert.equal(marked.status, 200, JSON.stringify(marked.body));
  const before = await absenceRow(fx.absenceId);

  const res = await request('PUT', `/api/absences/${fx.absenceId}`, {
    token: fx.token,
    institutionId: fx.institutionId,
    body: { notes: 'Tarde' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const after = await absenceRow(fx.absenceId);
  assert.equal(after.notes, 'Tarde', 'the edit landed');
  assert.equal(new Date(after.notified_at).toISOString(), new Date(before.notified_at).toISOString(), 'the notice is untouched');
  assert.equal(Number(after.notified_by_user_id), fx.userId);

  const events = await eventsOf(fx.institutionId);
  const updated = events.filter((e: any) => e.event_type === 'AbsenceUpdated');
  assert.equal(updated.length, 1, 'one AbsenceUpdated was recorded');
  assert.deepEqual(Object.keys(updated[0].payload.after).sort(), [
    'date', 'enrollmentId', 'id', 'notes', 'type',
  ]);
  assert.deepEqual(Object.keys(updated[0].payload.before).sort(), [
    'date', 'enrollmentId', 'id', 'notes', 'type',
  ]);
});
