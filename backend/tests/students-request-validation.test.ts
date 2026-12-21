import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import authRouter from '../src/controllers/auth.controller';
import studentRouter from '../src/controllers/student.controller';
import guardianRouter from '../src/controllers/guardian.controller';
import enrollmentRouter from '../src/controllers/enrollment.controller';
import studentWithdrawalRouter from '../src/controllers/student-withdrawal.controller';
import studentHistoryRouter from '../src/controllers/student-history.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import * as studentService from '../src/services/student.service';
import * as guardianService from '../src/services/guardian.service';

const MIGRATION_FILE = '29_student_withdrawals.sql';

const TEST_INST_PREFIX = '__test_srv_inst_';
const TEST_ROLE_PREFIX = '__test_srv_role_';
const TEST_USER_PREFIX = 'testuser_srv_';

const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
const ID_INVALID = 'El id debe ser un entero positivo';
const IS_ACTIVE_INVALID = 'isActive debe ser true o false';
const ACADEMIC_YEAR_QUERY_INVALID = 'academic_year_id inválido';
const QUERY_INVALID = 'Parámetros de consulta inválidos';
const STUDENT_NAME_REQUIRED = 'El nombre del estudiante es obligatorio';
const STUDENT_NAME_TOO_LONG = 'El nombre del estudiante no puede superar 200 caracteres';
const GUARDIAN_NAME_REQUIRED = 'El nombre del representante es obligatorio';
const GUARDIAN_NAME_TOO_LONG = 'El nombre del representante no puede superar 200 caracteres';
const ID_NUMBER_NOT_TEXT = 'La cédula debe ser texto';
const ID_NUMBER_TOO_LONG = 'La cédula no puede superar 20 caracteres';
const GENDER_NOT_TEXT = 'El sexo debe ser texto';
const GENDER_TOO_LONG = 'El sexo debe tener un solo carácter';
const BIRTH_DATE_INVALID = 'La fecha de nacimiento debe tener formato YYYY-MM-DD';
const PHONE_NOT_TEXT = 'El teléfono debe ser texto';
const PHONE_TOO_LONG = 'El teléfono no puede superar 20 caracteres';
const EMAIL_NOT_TEXT = 'El correo debe ser texto';
const EMAIL_TOO_LONG = 'El correo no puede superar 150 caracteres';
const ENROLLMENT_REQUIRED = 'La matrícula es obligatoria';
const REASON_REQUIRED = 'El motivo del retiro es obligatorio';
const WITHDRAWAL_DATE_INVALID = 'withdrawalDate debe tener formato YYYY-MM-DD';
const NOTES_TOO_LONG = 'Las observaciones no pueden superar 1000 caracteres';
const STATS_VISIBILITY_INVALID = 'statsVisibility inválido';
const COURSE_IDS_INVALID = 'course_ids inválidos';
const ENROLLMENT_PHONE_NOT_TEXT = 'El teléfono del estudiante debe ser texto';
const ENROLLMENT_PHONE_TOO_LONG = 'El teléfono del estudiante no puede superar 20 caracteres';
const ENROLLMENT_EMAIL_NOT_TEXT = 'El correo del estudiante debe ser texto';
const ENROLLMENT_EMAIL_TOO_LONG = 'El correo del estudiante no puede superar 150 caracteres';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
}

function migrationPath(filename: string): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'postgres', filename),
    path.resolve(process.cwd(), '..', 'postgres', filename),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return found;
}

async function runMigration(filename: string): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(filename), 'utf8'));
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

// The audit table is append-only: its rows only go away inside a transaction
// with the purge flag set.
async function purgeRows(sql: string, params: unknown[] = []): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(sql, params);
  });
}

// ─────────────────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────────────────

interface Answer { status: number; body: any }

interface RequestOptions {
  token?: string;
  institutionId?: number;
  body?: unknown;
}

async function request(method: string, urlPath: string, opts: RequestOptions = {}): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.institutionId !== undefined) headers['X-Institution-Id'] = String(opts.institutionId);
  let payload: string | undefined;
  if (opts.body !== undefined) {
    payload = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}

function assertIssue(res: Answer, location: string, pathValue: string, error: string): void {
  assert.equal(res.status, 400, `status of ${JSON.stringify(res.body)}`);
  assert.equal(res.body?.error, error);
  assert.ok(Array.isArray(res.body?.issues), 'the answer carries issues');
  assert.equal(res.body.issues[0].location, location);
  assert.equal(res.body.issues[0].path, pathValue);
}

function assertNoIssues(res: Answer): void {
  assert.equal(res.body?.issues, undefined, 'the answer carries no issues');
}

// ─────────────────────────────────────────────────────────────────────
// Database reads
// ─────────────────────────────────────────────────────────────────────

async function studentRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, name, id_number, gender, birth_date::text AS birth_date, institution_id, is_active, deleted_at
       FROM students WHERE id = $1`,
    [id],
  );
  return row;
}

async function guardianRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(`SELECT * FROM guardians WHERE id = $1`, [id]);
  return row;
}

async function guardiansOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, name, id_number, phone, email, whatsapp_link, institution_id, is_active, deleted_at
       FROM guardians WHERE institution_id = $1 AND deleted_at IS NULL ORDER BY id`,
    [institutionId],
  );
}

async function enrollmentRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(`SELECT * FROM enrollments WHERE id = $1`, [id]);
  return row;
}

async function withdrawalRows(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, enrollment_id, reason_id, withdrawal_date::text AS withdrawal_date, notes, stats_visibility, reverted_at
       FROM student_withdrawals WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function eventCount(institutionId: number, eventType: string): Promise<number> {
  const rows = await AppDataSource.query(
    `SELECT count(*)::int AS n FROM domain_events WHERE institution_id = $1 AND event_type = $2`,
    [institutionId, eventType],
  );
  return Number(rows[0].n);
}

async function todayInGuayaquil(): Promise<string> {
  const [row] = await AppDataSource.query(
    `SELECT (now() AT TIME ZONE 'America/Guayaquil')::date::text AS today`,
  );
  return row.today as string;
}

async function studentsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, name, id_number, gender, birth_date::text AS birth_date, institution_id, is_active, deleted_at
       FROM students WHERE institution_id = $1 AND deleted_at IS NULL ORDER BY id`,
    [institutionId],
  );
}

// ─────────────────────────────────────────────────────────────────────
// Fixture
// ─────────────────────────────────────────────────────────────────────

interface Fixture {
  institutionId: number;
  otherInstitutionId: number;
  yearId: number;
  otherYearId: number;
  courseId: number;
  secondCourseId: number;
  otherCourseId: number;
  reasonId: number;
  otherReasonId: number;
  foreignStudentId: number;
  foreignGuardianId: number;
  adminToken: string;
  adminUserId: number;
  limitedToken: string;
  noPermissionToken: string;
  otherToken: string;
  otherUserId: number;
}

let fx!: Fixture;

async function createFixture(): Promise<Fixture> {
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active, primary_color, secondary_color)
     VALUES ($1, true, '#123456', '#654321') RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
  const otherInstitutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );

  const yearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2000-01-01', '2099-12-31', true) RETURNING id`,
    [uniqueName('y'), institutionId],
  );
  const otherYearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2000-01-01', '2099-12-31', true) RETURNING id`,
    [uniqueName('y'), otherInstitutionId],
  );

  const courseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_srv_c_'), institutionId],
  );
  const secondCourseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'VESPERTINA', true) RETURNING id`,
    [uniqueName('__test_srv_c_'), institutionId],
  );
  const otherCourseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_srv_c_'), otherInstitutionId],
  );

  const reasonId = await insertRow(
    `INSERT INTO withdrawal_reasons (institution_id, name, is_active) VALUES ($1, 'Cambio de domicilio', true) RETURNING id`,
    [institutionId],
  );
  const otherReasonId = await insertRow(
    `INSERT INTO withdrawal_reasons (institution_id, name, is_active) VALUES ($1, 'Otro motivo', true) RETURNING id`,
    [otherInstitutionId],
  );

  const adminRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'students', true, true, true, true),
            ($1, 'guardians', true, true, true, true),
            ($1, 'enrollments', true, true, true, true),
            ($1, 'student-withdrawals', true, true, true, true)`,
    [adminRoleId],
  );
  const limitedRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  const noPermissionRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'students', true, true, false, false),
            ($1, 'guardians', true, true, false, false),
            ($1, 'enrollments', true, true, false, false),
            ($1, 'student-withdrawals', true, true, false, false)`,
    [limitedRoleId],
  );

  const [adminRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [adminRoleId]);
  const [limitedRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [limitedRoleId]);
  const [noPermissionRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [noPermissionRoleId]);

  const admin = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: adminRole.name, institutionId });
  const limited = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: limitedRole.name, institutionId });
  const other = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: adminRole.name, institutionId: otherInstitutionId });
  const noPermission = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: noPermissionRole.name, institutionId });

  const foreignStudentId = await insertRow(
    `INSERT INTO students (institution_id, name, is_active) VALUES ($1, 'EXTRANJERO', true) RETURNING id`,
    [otherInstitutionId],
  );
  const foreignGuardianId = await insertRow(
    `INSERT INTO guardians (institution_id, name, is_active) VALUES ($1, 'EXTRANJERO', true) RETURNING id`,
    [otherInstitutionId],
  );

  return {
    institutionId,
    otherInstitutionId,
    yearId,
    otherYearId,
    courseId,
    secondCourseId,
    otherCourseId,
    reasonId,
    otherReasonId,
    foreignStudentId,
    foreignGuardianId,
    adminToken: admin.token,
    adminUserId: admin.id,
    limitedToken: limited.token,
    noPermissionToken: noPermission.token,
    otherToken: other.token,
    otherUserId: other.id,
  };
}

async function cleanup(): Promise<void> {
  const inst = `${TEST_INST_PREFIX}%`;
  const users = `${TEST_USER_PREFIX}%`;

  await purgeRows(
    `DELETE FROM domain_events WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM student_withdrawals WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM absences WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM guardians WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM withdrawal_reasons WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM user_courses
      WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)
         OR course_id IN (SELECT id FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))
         OR academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))`,
    [users, inst],
  );
  await AppDataSource.query(
    `DELETE FROM user_modules WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [users],
  );
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`,
    [`${TEST_ROLE_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(
    `DELETE FROM quarters WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, [inst]);
}

async function newStudent(name = 'ESTUDIANTE'): Promise<number> {
  return insertRow(
    `INSERT INTO students (institution_id, name, is_active) VALUES ($1, $2, true) RETURNING id`,
    [fx.institutionId, name],
  );
}

async function newGuardian(name = 'REPRESENTANTE'): Promise<number> {
  return insertRow(
    `INSERT INTO guardians (institution_id, name, is_active) VALUES ($1, $2, true) RETURNING id`,
    [fx.institutionId, name],
  );
}

async function newEnrollment(opts: {
  institutionId?: number;
  studentId: number;
  courseId?: number;
  academicYearId?: number;
  guardianId?: number | null;
}): Promise<number> {
  return insertRow(
    `INSERT INTO enrollments (institution_id, student_id, course_id, academic_year_id, guardian_id, is_active)
     VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
    [
      opts.institutionId ?? fx.institutionId,
      opts.studentId,
      opts.courseId ?? fx.courseId,
      opts.academicYearId ?? fx.yearId,
      opts.guardianId ?? null,
    ],
  );
}

before(async () => {
  await AppDataSource.initialize();
  await AppDataSource.query(`ALTER TABLE user_courses ADD COLUMN IF NOT EXISTS academic_year_id INTEGER`);
  await runMigration(MIGRATION_FILE);

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/auth', authRouter);
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/students', studentRouter);
  app.use('/api/guardians', guardianRouter);
  app.use('/api/enrollments', enrollmentRouter);
  app.use('/api/student-withdrawals', studentWithdrawalRouter);
  app.use('/api/student-history', studentHistoryRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await cleanup();
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(async () => {
  await cleanup();
  fx = await createFixture();
});

// ─────────────────────────────────────────────────────────────────────
// R1 — record ids in the path
// ─────────────────────────────────────────────────────────────────────

test('a malformed id in the path is refused before anything is read', async (t) => {
  const badIds = ['abc', '0', '-1', '1.5'];

  await t.test('students, guardians and enrollments refuse a malformed id', async () => {
    const student = await newStudent('ESTUDIANTE');
    const guardian = await newGuardian('REPRESENTANTE');
    const enrollment = await newEnrollment({ studentId: student });
    const events = await eventCount(fx.institutionId, 'EnrollmentUpdated');

    for (const id of badIds) {
      assertIssue(await request('PUT', `/api/students/${id}`, { token: fx.adminToken, body: { name: 'X' } }), 'params', 'id', ID_INVALID);
      assertIssue(await request('DELETE', `/api/students/${id}`, { token: fx.adminToken }), 'params', 'id', ID_INVALID);
      assertIssue(await request('PUT', `/api/guardians/${id}`, { token: fx.adminToken, body: { name: 'X' } }), 'params', 'id', ID_INVALID);
      assertIssue(await request('DELETE', `/api/guardians/${id}`, { token: fx.adminToken }), 'params', 'id', ID_INVALID);
      assertIssue(await request('PUT', `/api/enrollments/${id}`, { token: fx.adminToken, body: { studentPhone: '0991234567' } }), 'params', 'id', ID_INVALID);
      assertIssue(await request('DELETE', `/api/enrollments/${id}`, { token: fx.adminToken }), 'params', 'id', ID_INVALID);
    }

    assert.equal((await studentRow(student)).name, 'ESTUDIANTE', 'no student was changed');
    assert.equal((await guardianRow(guardian)).name, 'REPRESENTANTE', 'no guardian was changed');
    assert.equal((await enrollmentRow(enrollment)).deleted_at, null, 'no enrollment was deleted');
    assert.equal(await eventCount(fx.institutionId, 'EnrollmentUpdated'), events, 'no event was recorded');
  });

  await t.test('the withdrawal routes refuse a malformed id', async () => {
    const student = await newStudent('ESTUDIANTE');
    const enrollmentId = await newEnrollment({ studentId: student });
    const created = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId, reasonId: fx.reasonId },
    });
    assert.equal(created.status, 201);

    const before = (await withdrawalRows(fx.institutionId))[0];
    const events = await eventCount(fx.institutionId, 'WithdrawalVisibilityChanged');

    for (const id of badIds) {
      const patched = await request('PATCH', `/api/student-withdrawals/${id}`, {
        token: fx.adminToken,
        body: { statsVisibility: 'until_withdrawal' },
      });
      assertIssue(patched, 'params', 'id', ID_INVALID);
    }
    for (const id of ['abc', '0', '-1']) {
      const reverted = await request('POST', `/api/student-withdrawals/${id}/revert`, { token: fx.adminToken });
      assertIssue(reverted, 'params', 'id', ID_INVALID);
    }

    const after = (await withdrawalRows(fx.institutionId))[0];
    assert.equal(after.stats_visibility, before.stats_visibility, 'the withdrawal was not changed');
    assert.equal(after.reverted_at, null, 'the withdrawal was not reverted');
    assert.equal(await eventCount(fx.institutionId, 'WithdrawalVisibilityChanged'), events, 'no event was recorded');
  });

  await t.test('the withdrawal history refuses a malformed studentId', async () => {
    for (const id of ['abc', '0']) {
      const res = await request('GET', `/api/student-withdrawals/students/${id}/history`, { token: fx.adminToken });
      assertIssue(res, 'params', 'studentId', ID_INVALID);
    }
  });

  await t.test('the history routes refuse a malformed enrollmentId', async () => {
    for (const id of badIds) {
      for (const route of ['summary', 'timeline']) {
        const res = await request('GET', `/api/student-history/${id}/${route}`, { token: fx.adminToken });
        assertIssue(res, 'params', 'enrollmentId', ID_INVALID);
      }
    }
  });

  await t.test('the permission is checked before the id', async () => {
    for (const id of badIds) {
      const routes: Array<[string, string, unknown]> = [
        ['PUT', `/api/students/${id}`, { name: 'X' }],
        ['DELETE', `/api/students/${id}`, undefined],
        ['PUT', `/api/guardians/${id}`, { name: 'X' }],
        ['DELETE', `/api/guardians/${id}`, undefined],
        ['PUT', `/api/enrollments/${id}`, { studentPhone: '0991234567' }],
        ['DELETE', `/api/enrollments/${id}`, undefined],
        ['PATCH', `/api/student-withdrawals/${id}`, { statsVisibility: 'whole_year' }],
        ['POST', `/api/student-withdrawals/${id}/revert`, undefined],
      ];
      for (const [method, urlPath, body] of routes) {
        const res = await request(method, urlPath, { token: fx.limitedToken, body });
        assert.equal(res.status, 403, `${method} ${urlPath}`);
      }
    }

    // The history routes read `students`, which the limited role holds.
    for (const id of badIds) {
      for (const route of ['summary', 'timeline']) {
        const res = await request('GET', `/api/student-history/${id}/${route}`, { token: fx.noPermissionToken });
        assert.equal(res.status, 403, `GET /api/student-history/${id}/${route}`);
      }
    }
  });

  await t.test('a well formed id that does not exist keeps its 404', async () => {
    const cases: Array<[string, string, unknown, string]> = [
      ['PUT', '/api/students/99999999', { name: 'X' }, 'Estudiante no encontrado'],
      ['DELETE', '/api/students/99999999', undefined, 'Estudiante no encontrado'],
      ['PUT', '/api/guardians/99999999', { name: 'X' }, 'Representante no encontrado'],
      ['DELETE', '/api/guardians/99999999', undefined, 'Representante no encontrado'],
      ['PUT', '/api/enrollments/99999999', { studentPhone: '0991234567' }, 'Matrícula no encontrada'],
      ['DELETE', '/api/enrollments/99999999', undefined, 'Matrícula no encontrada'],
      ['PATCH', '/api/student-withdrawals/99999999', { statsVisibility: 'whole_year' }, 'Retiro no encontrado'],
      ['POST', '/api/student-withdrawals/99999999/revert', undefined, 'Retiro no encontrado'],
      ['GET', '/api/student-withdrawals/students/99999999/history', undefined, 'Estudiante no encontrado'],
    ];

    for (const [method, urlPath, body, error] of cases) {
      const res = await request(method, urlPath, { token: fx.adminToken, body });
      assert.equal(res.status, 404, `${method} ${urlPath}`);
      assert.equal(res.body.error, error);
      assertNoIssues(res);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R2 — student and guardian list filters
// ─────────────────────────────────────────────────────────────────────

test('the student and guardian list filters are validated', async (t) => {
  await t.test('a malformed academic_year_id is refused', async () => {
    for (const value of ['abc', '0', '-3', '1.5', '12abc', '1e3']) {
      const res = await request('GET', `/api/students?academic_year_id=${value}`, { token: fx.adminToken });
      assertIssue(res, 'query', 'academic_year_id', ACADEMIC_YEAR_QUERY_INVALID);
    }
  });

  await t.test('an empty filter and no filter list every live student', async () => {
    const one = await newStudent('UNO');
    const two = await newStudent('DOS');

    const empty = await request('GET', '/api/students?academic_year_id=', { token: fx.adminToken });
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.map((s: any) => Number(s.id)).sort(), [one, two].sort());

    const none = await request('GET', '/api/students', { token: fx.adminToken });
    assert.equal(none.status, 200);
    assert.deepEqual(none.body.map((s: any) => Number(s.id)).sort(), [one, two].sort());
  });

  await t.test('a repeated filter uses its first value', async () => {
    const enrolled = await newStudent('MATRICULADO');
    await newStudent('SIN MATRICULA');
    await newEnrollment({ studentId: enrolled });

    const res = await request('GET', `/api/students?academic_year_id=${fx.yearId}&academic_year_id=abc`, { token: fx.adminToken });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((s: any) => Number(s.id)), [enrolled]);
  });

  await t.test('a well formed year that does not exist answers 404', async () => {
    const res = await request('GET', '/api/students?academic_year_id=987654', { token: fx.adminToken });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'Año lectivo no encontrado');
    assertNoIssues(res);
  });

  await t.test('search filters the students by its first value', async () => {
    await newStudent('ANA PEREZ');
    await newStudent('BRUNO');

    for (const query of ['search=ana', 'search=ana&search=x']) {
      const students = await request('GET', `/api/students?${query}`, { token: fx.adminToken });
      assert.equal(students.status, 200);
      assert.deepEqual(students.body.map((s: any) => s.name), ['ANA PEREZ']);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R3 — student body
// ─────────────────────────────────────────────────────────────────────

test('the student body is validated', async (t) => {
  const names: Array<{ label: string; patch?: Record<string, unknown> }> = [
    { label: 'null', patch: { name: null } },
    { label: 'a number', patch: { name: 5 } },
    { label: 'empty', patch: { name: '' } },
    { label: 'blank', patch: { name: '   ' } },
  ];

  await t.test('create: a missing name', async () => {
    const before = (await studentsOf(fx.institutionId)).length;
    const res = await request('POST', '/api/students', { token: fx.adminToken, body: { idNumber: '1' } });
    assertIssue(res, 'body', 'name', STUDENT_NAME_REQUIRED);
    assert.equal((await studentsOf(fx.institutionId)).length, before, 'no student was created');
  });

  for (const row of names) {
    await t.test(`create: a ${row.label} name`, async () => {
      const before = (await studentsOf(fx.institutionId)).length;
      const res = await request('POST', '/api/students', { token: fx.adminToken, body: { name: 'ANA PEREZ', ...row.patch } });
      assertIssue(res, 'body', 'name', STUDENT_NAME_REQUIRED);
      assert.equal((await studentsOf(fx.institutionId)).length, before, 'no student was created');
    });

    await t.test(`edit: a ${row.label} name`, async () => {
      const id = await newStudent('ORIGINAL');
      const res = await request('PUT', `/api/students/${id}`, { token: fx.adminToken, body: { ...row.patch } });
      assertIssue(res, 'body', 'name', STUDENT_NAME_REQUIRED);
      assert.equal((await studentRow(id)).name, 'ORIGINAL', 'the student was not changed');
    });
  }

  await t.test('a name longer than 200 characters', async () => {
    const before = (await studentsOf(fx.institutionId)).length;
    const create = await request('POST', '/api/students', { token: fx.adminToken, body: { name: 'a'.repeat(201) } });
    assertIssue(create, 'body', 'name', STUDENT_NAME_TOO_LONG);
    assert.equal((await studentsOf(fx.institutionId)).length, before, 'no student was created');

    const id = await newStudent('ORIGINAL');
    const edit = await request('PUT', `/api/students/${id}`, { token: fx.adminToken, body: { name: 'a'.repeat(201) } });
    assertIssue(edit, 'body', 'name', STUDENT_NAME_TOO_LONG);
    assert.equal((await studentRow(id)).name, 'ORIGINAL', 'the student was not changed');
  });

  const fields: Array<{ label: string; patch: Record<string, unknown>; error: string; path: string }> = [
    { label: 'a numeric cédula', patch: { idNumber: 5 }, error: ID_NUMBER_NOT_TEXT, path: 'idNumber' },
    { label: 'a cédula of 21 characters', patch: { idNumber: 'x'.repeat(21) }, error: ID_NUMBER_TOO_LONG, path: 'idNumber' },
    { label: 'a numeric sex', patch: { gender: 5 }, error: GENDER_NOT_TEXT, path: 'gender' },
    { label: 'a sex of more than one character', patch: { gender: 'Hombre' }, error: GENDER_TOO_LONG, path: 'gender' },
    { label: 'a birth date that is not a day', patch: { birthDate: '2026-02-30' }, error: BIRTH_DATE_INVALID, path: 'birthDate' },
    { label: 'a birth date in another format', patch: { birthDate: '16/11/2010' }, error: BIRTH_DATE_INVALID, path: 'birthDate' },
    { label: 'a numeric birth date', patch: { birthDate: 20101116 }, error: BIRTH_DATE_INVALID, path: 'birthDate' },
  ];

  for (const row of fields) {
    await t.test(`create: ${row.label}`, async () => {
      const before = (await studentsOf(fx.institutionId)).length;
      const res = await request('POST', '/api/students', { token: fx.adminToken, body: { name: 'ANA PEREZ', ...row.patch } });
      assertIssue(res, 'body', row.path, row.error);
      assert.equal((await studentsOf(fx.institutionId)).length, before, 'no student was created');
    });

    await t.test(`edit: ${row.label}`, async () => {
      const id = await newStudent('ORIGINAL');
      const res = await request('PUT', `/api/students/${id}`, { token: fx.adminToken, body: { ...row.patch } });
      assertIssue(res, 'body', row.path, row.error);
      assert.equal((await studentRow(id)).name, 'ORIGINAL', 'the student was not changed');
    });
  }

  await t.test('edit: isActive has to be a boolean', async () => {
    const id = await newStudent('ORIGINAL');
    for (const value of ['false', 1, null]) {
      const res = await request('PUT', `/api/students/${id}`, { token: fx.adminToken, body: { isActive: value } });
      assertIssue(res, 'body', 'isActive', IS_ACTIVE_INVALID);
      assert.equal((await studentRow(id)).is_active, true, 'the student was not changed');
    }
  });

  await t.test('a request without a JSON body', async () => {
    const create = await request('POST', '/api/students', { token: fx.adminToken });
    assertIssue(create, 'body', '', BODY_NOT_OBJECT);

    const id = await newStudent('ORIGINAL');
    const edit = await request('PUT', `/api/students/${id}`, { token: fx.adminToken });
    assertIssue(edit, 'body', '', BODY_NOT_OBJECT);
    assert.equal((await studentRow(id)).name, 'ORIGINAL', 'the student was not changed');
  });

  await t.test('the body of the dialog is stored as today', async () => {
    const create = await request('POST', '/api/students', {
      token: fx.adminToken,
      body: { name: 'ana pérez', idNumber: null, gender: 'M', birthDate: '2012-03-04' },
    });
    assert.equal(create.status, 201);
    const created = await studentRow(Number(create.body.id));
    assert.equal(created.name, 'ANA PÉREZ');
    assert.equal(created.id_number, null);
    assert.equal(created.gender, 'M');
    assert.equal(created.birth_date, '2012-03-04');

    const edit = await request('PUT', `/api/students/${created.id}`, {
      token: fx.adminToken,
      body: { name: 'ana pérez', idNumber: null, gender: 'M', birthDate: '2012-03-04' },
    });
    assert.equal(edit.status, 200);
    assert.equal((await studentRow(created.id)).name, 'ANA PÉREZ');
  });

  await t.test('empty text fields are stored as sent', async () => {
    const create = await request('POST', '/api/students', {
      token: fx.adminToken,
      body: { name: 'x', idNumber: '', gender: null, birthDate: null },
    });
    assert.equal(create.status, 201);
    const row = await studentRow(Number(create.body.id));
    assert.equal(row.name, 'X');
    assert.equal(row.id_number, '');
    assert.equal(row.gender, null);
    assert.equal(row.birth_date, null);

    const longest = await request('POST', '/api/students', { token: fx.adminToken, body: { name: 'a'.repeat(200) } });
    assert.equal(longest.status, 201);
    assert.equal((await studentRow(Number(longest.body.id))).name.length, 200);
  });

  await t.test('an edit that does not send the name keeps it', async () => {
    const id = await newStudent('ORIGINAL');
    const res = await request('PUT', `/api/students/${id}`, { token: fx.adminToken, body: { idNumber: '0912345678' } });
    assert.equal(res.status, 200);
    const row = await studentRow(id);
    assert.equal(row.name, 'ORIGINAL');
    assert.equal(row.id_number, '0912345678');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R4 — guardian body
// ─────────────────────────────────────────────────────────────────────

test('the guardian body is validated', async (t) => {
  await t.test('the search filter uses its first value', async () => {
    const guardian = await newGuardian('ANA LOPEZ');
    await newGuardian('CARLOS');

    for (const query of ['search=ana', 'search=ana&search=x']) {
      const res = await request('GET', `/api/guardians?${query}`, { token: fx.adminToken });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.map((g: any) => Number(g.id)), [guardian]);
    }
  });

  const names: Array<{ label: string; patch: Record<string, unknown> }> = [
    { label: 'null', patch: { name: null } },
    { label: 'a number', patch: { name: 5 } },
    { label: 'empty', patch: { name: '' } },
    { label: 'blank', patch: { name: '   ' } },
  ];

  await t.test('create: a missing name', async () => {
    const before = (await guardiansOf(fx.institutionId)).length;
    const res = await request('POST', '/api/guardians', { token: fx.adminToken, body: { phone: '0991234567' } });
    assertIssue(res, 'body', 'name', GUARDIAN_NAME_REQUIRED);
    assert.equal((await guardiansOf(fx.institutionId)).length, before, 'no guardian was created');
  });

  for (const row of names) {
    await t.test(`create: a ${row.label} name`, async () => {
      const before = (await guardiansOf(fx.institutionId)).length;
      const res = await request('POST', '/api/guardians', { token: fx.adminToken, body: { name: 'LUIS', ...row.patch } });
      assertIssue(res, 'body', 'name', GUARDIAN_NAME_REQUIRED);
      assert.equal((await guardiansOf(fx.institutionId)).length, before, 'no guardian was created');
    });

    await t.test(`edit: a ${row.label} name`, async () => {
      const id = await newGuardian('ORIGINAL');
      const res = await request('PUT', `/api/guardians/${id}`, { token: fx.adminToken, body: { ...row.patch } });
      assertIssue(res, 'body', 'name', GUARDIAN_NAME_REQUIRED);
      assert.equal((await guardianRow(id)).name, 'ORIGINAL', 'the guardian was not changed');
    });
  }

  await t.test('a name longer than 200 characters', async () => {
    const before = (await guardiansOf(fx.institutionId)).length;
    const create = await request('POST', '/api/guardians', { token: fx.adminToken, body: { name: 'a'.repeat(201) } });
    assertIssue(create, 'body', 'name', GUARDIAN_NAME_TOO_LONG);
    assert.equal((await guardiansOf(fx.institutionId)).length, before, 'no guardian was created');

    const id = await newGuardian('ORIGINAL');
    const edit = await request('PUT', `/api/guardians/${id}`, { token: fx.adminToken, body: { name: 'a'.repeat(201) } });
    assertIssue(edit, 'body', 'name', GUARDIAN_NAME_TOO_LONG);
    assert.equal((await guardianRow(id)).name, 'ORIGINAL', 'the guardian was not changed');
  });

  const fields: Array<{ label: string; patch: Record<string, unknown>; error: string; path: string }> = [
    { label: 'a numeric cédula', patch: { idNumber: 5 }, error: ID_NUMBER_NOT_TEXT, path: 'idNumber' },
    { label: 'a cédula of 21 characters', patch: { idNumber: 'x'.repeat(21) }, error: ID_NUMBER_TOO_LONG, path: 'idNumber' },
    { label: 'a numeric phone', patch: { phone: 991234567 }, error: PHONE_NOT_TEXT, path: 'phone' },
    { label: 'a phone of 21 characters', patch: { phone: 'x'.repeat(21) }, error: PHONE_TOO_LONG, path: 'phone' },
    { label: 'a numeric email', patch: { email: 5 }, error: EMAIL_NOT_TEXT, path: 'email' },
    { label: 'an email of 151 characters', patch: { email: 'x'.repeat(151) }, error: EMAIL_TOO_LONG, path: 'email' },
  ];

  for (const row of fields) {
    await t.test(`create: ${row.label}`, async () => {
      const before = (await guardiansOf(fx.institutionId)).length;
      const res = await request('POST', '/api/guardians', { token: fx.adminToken, body: { name: 'LUIS', ...row.patch } });
      assertIssue(res, 'body', row.path, row.error);
      assert.equal((await guardiansOf(fx.institutionId)).length, before, 'no guardian was created');
    });

    await t.test(`edit: ${row.label}`, async () => {
      const id = await newGuardian('ORIGINAL');
      const res = await request('PUT', `/api/guardians/${id}`, { token: fx.adminToken, body: { ...row.patch } });
      assertIssue(res, 'body', row.path, row.error);
      assert.equal((await guardianRow(id)).name, 'ORIGINAL', 'the guardian was not changed');
    });
  }

  await t.test('edit: isActive has to be a boolean', async () => {
    const id = await newGuardian('ORIGINAL');
    const res = await request('PUT', `/api/guardians/${id}`, { token: fx.adminToken, body: { isActive: 'true' } });
    assertIssue(res, 'body', 'isActive', IS_ACTIVE_INVALID);
    assert.equal((await guardianRow(id)).is_active, true, 'the guardian was not changed');
  });

  await t.test('a request without a JSON body', async () => {
    const create = await request('POST', '/api/guardians', { token: fx.adminToken });
    assertIssue(create, 'body', '', BODY_NOT_OBJECT);

    const id = await newGuardian('ORIGINAL');
    const edit = await request('PUT', `/api/guardians/${id}`, { token: fx.adminToken });
    assertIssue(edit, 'body', '', BODY_NOT_OBJECT);
    assert.equal((await guardianRow(id)).name, 'ORIGINAL', 'the guardian was not changed');
  });

  await t.test('the body of the dialog is stored as today', async () => {
    const create = await request('POST', '/api/guardians', {
      token: fx.adminToken,
      body: { name: 'luis', idNumber: '', phone: '0991234567', email: '' },
    });
    assert.equal(create.status, 201);
    const created = await guardianRow(Number(create.body.id));
    assert.equal(created.name, 'LUIS');
    assert.equal(created.id_number, '');
    assert.equal(created.email, '');
    assert.equal(created.whatsapp_link, 'https://wa.me/593991234567');

    const edit = await request('PUT', `/api/guardians/${created.id}`, {
      token: fx.adminToken,
      body: { name: 'luis', idNumber: '', phone: '0991234567', email: '' },
    });
    assert.equal(edit.status, 200);
    assert.equal((await guardianRow(created.id)).name, 'LUIS');
  });

  await t.test('an edit that clears the phone clears the whatsapp link', async () => {
    const id = await newGuardian('ORIGINAL');
    await AppDataSource.query(
      `UPDATE guardians SET phone = '0991234567', whatsapp_link = 'https://wa.me/593991234567' WHERE id = $1`,
      [id],
    );

    const res = await request('PUT', `/api/guardians/${id}`, { token: fx.adminToken, body: { phone: null } });
    assert.equal(res.status, 200);
    const row = await guardianRow(id);
    assert.equal(row.phone, null);
    assert.equal(row.whatsapp_link, null);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R5 — enrollment list filters
// ─────────────────────────────────────────────────────────────────────

test('the enrollment list filters are validated', async (t) => {
  await t.test('a malformed course_id is refused', async () => {
    for (const value of ['abc', '0', '-1', '1.5']) {
      const res = await request('GET', `/api/enrollments?course_id=${value}`, { token: fx.adminToken });
      assertIssue(res, 'query', 'course_id', 'course_id debe ser un entero positivo');
    }
  });

  await t.test('a malformed academic_year_id or student_id is refused', async () => {
    const year = await request('GET', '/api/enrollments?academic_year_id=abc', { token: fx.adminToken });
    assertIssue(year, 'query', 'academic_year_id', 'academic_year_id debe ser un entero positivo');

    const student = await request('GET', '/api/enrollments?student_id=0', { token: fx.adminToken });
    assertIssue(student, 'query', 'student_id', 'student_id debe ser un entero positivo');
  });

  await t.test('a malformed course_ids is refused', async () => {
    for (const value of ['1,abc', 'abc', '1,,2', '0']) {
      const res = await request('GET', `/api/enrollments?course_ids=${value}`, { token: fx.adminToken });
      assertIssue(res, 'query', 'course_ids', COURSE_IDS_INVALID);
    }
  });

  await t.test('the filters narrow the list as today', async () => {
    const first = await newStudent('PRIMERO');
    const second = await newStudent('SEGUNDO');
    const inCourse = await newEnrollment({ studentId: first, courseId: fx.courseId });
    const inSecondCourse = await newEnrollment({ studentId: second, courseId: fx.secondCourseId });

    const byCourse = await request('GET', `/api/enrollments?course_id=${fx.courseId}&academic_year_id=${fx.yearId}`, { token: fx.adminToken });
    assert.equal(byCourse.status, 200);
    assert.deepEqual(byCourse.body.map((e: any) => Number(e.enrollmentId)), [inCourse]);
    assert.equal(typeof byCourse.body[0].rosterNumber, 'number');

    const byCourses = await request('GET', `/api/enrollments?course_ids=${fx.courseId},${fx.secondCourseId}&academic_year_id=${fx.yearId}`, { token: fx.adminToken });
    assert.equal(byCourses.status, 200);
    assert.deepEqual(byCourses.body.map((e: any) => Number(e.enrollmentId)).sort(), [inCourse, inSecondCourse].sort());

    const byStudent = await request('GET', `/api/enrollments?student_id=${second}`, { token: fx.adminToken });
    assert.equal(byStudent.status, 200);
    assert.deepEqual(byStudent.body.map((e: any) => Number(e.enrollmentId)), [inSecondCourse]);
  });

  await t.test('empty filters and no filter list every enrollment of the scope', async () => {
    const student = await newStudent('UNICO');
    const enrollment = await newEnrollment({ studentId: student });

    const empty = await request('GET', '/api/enrollments?course_id=&course_ids=', { token: fx.adminToken });
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.map((e: any) => Number(e.enrollmentId)), [enrollment]);

    const none = await request('GET', '/api/enrollments', { token: fx.adminToken });
    assert.equal(none.status, 200);
    assert.deepEqual(none.body.map((e: any) => Number(e.enrollmentId)), [enrollment]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R6 — enrollment creation body
// ─────────────────────────────────────────────────────────────────────

test('the enrollment creation body is validated', async (t) => {
  const ownerRows: Array<{ field: string; patch: Record<string, unknown> }> = [
    { field: 'studentId', patch: { studentId: '5' } },
    { field: 'studentId', patch: { studentId: 0 } },
    { field: 'studentId', patch: { studentId: 1.5 } },
    { field: 'courseId', patch: { courseId: '5' } },
    { field: 'courseId', patch: { courseId: 0 } },
    { field: 'courseId', patch: { courseId: 1.5 } },
    { field: 'academicYearId', patch: { academicYearId: '5' } },
    { field: 'academicYearId', patch: { academicYearId: 0 } },
    { field: 'academicYearId', patch: { academicYearId: 1.5 } },
  ];

  const valid = async () => ({
    studentId: await newStudent('ESTUDIANTE'),
    courseId: fx.courseId,
    academicYearId: fx.yearId,
  });

  for (const row of ownerRows) {
    await t.test(`a ${row.field} that is not a positive integer: ${JSON.stringify(row.patch)}`, async () => {
      const events = await eventCount(fx.institutionId, 'EnrollmentCreated');
      const res = await request('POST', '/api/enrollments', { token: fx.adminToken, body: { ...(await valid()), ...row.patch } });
      assertIssue(res, 'body', row.field, `${row.field} debe ser un entero positivo`);
      assert.equal(await eventCount(fx.institutionId, 'EnrollmentCreated'), events, 'no event was recorded');
    });
  }

  for (const field of ['studentId', 'courseId', 'academicYearId']) {
    await t.test(`a missing or null ${field}`, async () => {
      const events = await eventCount(fx.institutionId, 'EnrollmentCreated');
      const base = await valid();
      for (const body of [{ ...base, [field]: undefined }, { ...base, [field]: null }]) {
        const res = await request('POST', '/api/enrollments', { token: fx.adminToken, body });
        assertIssue(res, 'body', field, `${field} debe ser un entero positivo`);
      }
      assert.equal(await eventCount(fx.institutionId, 'EnrollmentCreated'), events, 'no event was recorded');
    });
  }

  await t.test('a guardianId that is not a positive integer', async () => {
    for (const value of ['5', 0]) {
      const res = await request('POST', '/api/enrollments', { token: fx.adminToken, body: { ...(await valid()), guardianId: value } });
      assertIssue(res, 'body', 'guardianId', 'guardianId debe ser un entero positivo');
    }
  });

  const texts: Array<{ label: string; patch: Record<string, unknown>; error: string; path: string }> = [
    { label: 'a numeric phone', patch: { studentPhone: 5 }, error: ENROLLMENT_PHONE_NOT_TEXT, path: 'studentPhone' },
    { label: 'a phone of 21 characters', patch: { studentPhone: 'x'.repeat(21) }, error: ENROLLMENT_PHONE_TOO_LONG, path: 'studentPhone' },
    { label: 'a numeric email', patch: { studentEmail: 5 }, error: ENROLLMENT_EMAIL_NOT_TEXT, path: 'studentEmail' },
    { label: 'an email of 151 characters', patch: { studentEmail: 'x'.repeat(151) }, error: ENROLLMENT_EMAIL_TOO_LONG, path: 'studentEmail' },
  ];

  for (const row of texts) {
    await t.test(row.label, async () => {
      const events = await eventCount(fx.institutionId, 'EnrollmentCreated');
      const res = await request('POST', '/api/enrollments', { token: fx.adminToken, body: { ...(await valid()), ...row.patch } });
      assertIssue(res, 'body', row.path, row.error);
      assert.equal(await eventCount(fx.institutionId, 'EnrollmentCreated'), events, 'no event was recorded');
    });
  }

  await t.test('a request without a JSON body', async () => {
    const res = await request('POST', '/api/enrollments', { token: fx.adminToken });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('the body of the dialog creates the enrollment as today', async () => {
    const guardian = await newGuardian('REPRESENTANTE');
    const events = await eventCount(fx.institutionId, 'EnrollmentCreated');

    const without = await request('POST', '/api/enrollments', { token: fx.adminToken, body: await valid() });
    assert.equal(without.status, 201, JSON.stringify(without.body));
    assert.equal((await enrollmentRow(Number(without.body.id))).guardian_id, null);

    const withGuardian = await request('POST', '/api/enrollments', {
      token: fx.adminToken,
      body: { studentId: await newStudent('OTRO'), courseId: fx.courseId, academicYearId: fx.yearId, guardianId: guardian },
    });
    assert.equal(withGuardian.status, 201);
    assert.equal((await enrollmentRow(Number(withGuardian.body.id))).guardian_id, guardian);

    const withNull = await request('POST', '/api/enrollments', {
      token: fx.adminToken,
      body: { studentId: await newStudent('TERCERO'), courseId: fx.courseId, academicYearId: fx.yearId, guardianId: null },
    });
    assert.equal(withNull.status, 201);
    assert.equal((await enrollmentRow(Number(withNull.body.id))).guardian_id, null);

    assert.equal(await eventCount(fx.institutionId, 'EnrollmentCreated'), events + 3, 'one event per enrollment');
  });

  await t.test('a well formed studentId that does not exist answers 404', async () => {
    const res = await request('POST', '/api/enrollments', {
      token: fx.adminToken,
      body: { studentId: 99999999, courseId: fx.courseId, academicYearId: fx.yearId },
    });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'Estudiante no encontrado');
    assertNoIssues(res);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R7 — enrollment edit body
// ─────────────────────────────────────────────────────────────────────

test('the enrollment edit body is validated', async (t) => {
  const newTarget = async () => {
    const student = await newStudent('ESTUDIANTE');
    return newEnrollment({ studentId: student });
  };

  await t.test('a guardianId that is not a positive integer', async () => {
    const id = await newTarget();
    const events = await eventCount(fx.institutionId, 'EnrollmentUpdated');
    for (const value of ['5', 0, 1.5]) {
      const res = await request('PUT', `/api/enrollments/${id}`, { token: fx.adminToken, body: { guardianId: value } });
      assertIssue(res, 'body', 'guardianId', 'guardianId debe ser un entero positivo');
    }
    assert.equal((await enrollmentRow(id)).guardian_id, null, 'the enrollment was not changed');
    assert.equal(await eventCount(fx.institutionId, 'EnrollmentUpdated'), events, 'no event was recorded');
  });

  const texts: Array<{ label: string; patch: Record<string, unknown>; error: string; path: string }> = [
    { label: 'a numeric phone', patch: { studentPhone: 5 }, error: ENROLLMENT_PHONE_NOT_TEXT, path: 'studentPhone' },
    { label: 'a phone of 21 characters', patch: { studentPhone: 'x'.repeat(21) }, error: ENROLLMENT_PHONE_TOO_LONG, path: 'studentPhone' },
    { label: 'a numeric email', patch: { studentEmail: 5 }, error: ENROLLMENT_EMAIL_NOT_TEXT, path: 'studentEmail' },
    { label: 'an email of 151 characters', patch: { studentEmail: 'x'.repeat(151) }, error: ENROLLMENT_EMAIL_TOO_LONG, path: 'studentEmail' },
  ];

  for (const row of texts) {
    await t.test(row.label, async () => {
      const id = await newTarget();
      const events = await eventCount(fx.institutionId, 'EnrollmentUpdated');
      const res = await request('PUT', `/api/enrollments/${id}`, { token: fx.adminToken, body: { ...row.patch } });
      assertIssue(res, 'body', row.path, row.error);
      assert.equal((await enrollmentRow(id)).student_phone, null, 'the enrollment was not changed');
      assert.equal(await eventCount(fx.institutionId, 'EnrollmentUpdated'), events, 'no event was recorded');
    });
  }

  await t.test('isActive has to be a boolean', async () => {
    const id = await newTarget();
    for (const value of ['false', 1, null]) {
      const res = await request('PUT', `/api/enrollments/${id}`, { token: fx.adminToken, body: { isActive: value } });
      assertIssue(res, 'body', 'isActive', IS_ACTIVE_INVALID);
    }
    assert.equal((await enrollmentRow(id)).is_active, true, 'the enrollment was not changed');
  });

  await t.test('a request without a JSON body', async () => {
    const id = await newTarget();
    const res = await request('PUT', `/api/enrollments/${id}`, { token: fx.adminToken });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('the edit of the dialog sets, clears and leaves the enrollment', async () => {
    const id = await newTarget();
    const guardian = await newGuardian('REPRESENTANTE');

    const set = await request('PUT', `/api/enrollments/${id}`, { token: fx.adminToken, body: { guardianId: guardian } });
    assert.equal(set.status, 200);
    assert.equal((await enrollmentRow(id)).guardian_id, guardian);

    const cleared = await request('PUT', `/api/enrollments/${id}`, { token: fx.adminToken, body: { guardianId: null } });
    assert.equal(cleared.status, 200);
    assert.equal((await enrollmentRow(id)).guardian_id, null);

    const events = await eventCount(fx.institutionId, 'EnrollmentUpdated');
    const noop = await request('PUT', `/api/enrollments/${id}`, { token: fx.adminToken, body: {} });
    assert.equal(noop.status, 200);
    assert.equal(await eventCount(fx.institutionId, 'EnrollmentUpdated'), events, 'an empty edit records no event');
  });

  await t.test('the shape of the body is checked before the withdrawal of the enrollment', async () => {
    const id = await newTarget();
    const withdrawn = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: id, reasonId: fx.reasonId },
    });
    assert.equal(withdrawn.status, 201);

    const res = await request('PUT', `/api/enrollments/${id}`, { token: fx.adminToken, body: { guardianId: '5' } });
    assertIssue(res, 'body', 'guardianId', 'guardianId debe ser un entero positivo');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R8 — only declared fields reach the record
// ─────────────────────────────────────────────────────────────────────

test('fields the schema does not declare never reach a record', async (t) => {
  await t.test('a student create cannot write another institution row', async () => {
    const foreignBefore = await studentRow(fx.foreignStudentId);
    const res = await request('POST', '/api/students', {
      token: fx.adminToken,
      body: {
        name: 'nuevo',
        id: fx.foreignStudentId,
        institutionId: fx.otherInstitutionId,
        deletedAt: '2026-01-01',
        isActive: false,
      },
    });
    assert.equal(res.status, 201);
    const createdId = Number(res.body.id);
    assert.notEqual(createdId, fx.foreignStudentId, 'a new row was created');

    const created = await studentRow(createdId);
    assert.equal(created.institution_id, fx.institutionId);
    assert.equal(created.is_active, true);
    assert.equal(created.deleted_at, null);

    const foreignAfter = await studentRow(fx.foreignStudentId);
    assert.equal(foreignAfter.name, foreignBefore.name);
    assert.equal(foreignAfter.institution_id, fx.otherInstitutionId);
    assert.equal(foreignAfter.deleted_at, null);
  });

  await t.test('a student edit cannot move or delete another institution row', async () => {
    const mine = await newStudent('ORIGINAL');
    const foreignBefore = await studentRow(fx.foreignStudentId);

    const res = await request('PUT', `/api/students/${mine}`, {
      token: fx.adminToken,
      body: {
        name: 'x',
        id: fx.foreignStudentId,
        institutionId: fx.otherInstitutionId,
        deletedAt: '2026-01-01',
      },
    });
    assert.equal(res.status, 200);

    const row = await studentRow(mine);
    assert.equal(row.name, 'X');
    assert.equal(row.institution_id, fx.institutionId);
    assert.equal(row.deleted_at, null);

    const foreignAfter = await studentRow(fx.foreignStudentId);
    assert.equal(foreignAfter.name, foreignBefore.name);
    assert.equal(foreignAfter.institution_id, fx.otherInstitutionId);
    assert.equal(foreignAfter.deleted_at, null);
  });

  await t.test('a guardian create cannot write another institution row', async () => {
    const foreignBefore = await guardianRow(fx.foreignGuardianId);
    const res = await request('POST', '/api/guardians', {
      token: fx.adminToken,
      body: { name: 'g', id: fx.foreignGuardianId, institutionId: fx.otherInstitutionId },
    });
    assert.equal(res.status, 201);
    const createdId = Number(res.body.id);
    assert.notEqual(createdId, fx.foreignGuardianId, 'a new row was created');
    assert.equal((await guardianRow(createdId)).institution_id, fx.institutionId);

    const foreignAfter = await guardianRow(fx.foreignGuardianId);
    assert.equal(foreignAfter.name, foreignBefore.name);
    assert.equal(foreignAfter.institution_id, fx.otherInstitutionId);
    assert.equal(foreignAfter.deleted_at, null);
  });

  await t.test('a guardian edit cannot move, delete or relink the row', async () => {
    const id = await newGuardian('ORIGINAL');
    await AppDataSource.query(
      `UPDATE guardians SET phone = '0991234567', whatsapp_link = 'https://wa.me/593991234567' WHERE id = $1`,
      [id],
    );

    const link = await request('PUT', `/api/guardians/${id}`, {
      token: fx.adminToken,
      body: { whatsappLink: 'https://evil.test' },
    });
    assert.equal(link.status, 200);

    const move = await request('PUT', `/api/guardians/${id}`, {
      token: fx.adminToken,
      body: { institutionId: fx.otherInstitutionId, deletedAt: '2026-01-01' },
    });
    assert.equal(move.status, 200);

    const row = await guardianRow(id);
    assert.equal(row.whatsapp_link, 'https://wa.me/593991234567');
    assert.equal(row.institution_id, fx.institutionId);
    assert.equal(row.deleted_at, null);
  });

  await t.test('an enrollment create cannot write another institution or another user', async () => {
    const existingStudent = await newStudent('EXISTENTE');
    const existing = await newEnrollment({ studentId: existingStudent });
    const student = await newStudent('NUEVO');

    const res = await request('POST', '/api/enrollments', {
      token: fx.adminToken,
      body: {
        studentId: student,
        courseId: fx.courseId,
        academicYearId: fx.yearId,
        institutionId: fx.otherInstitutionId,
        createdByUserId: fx.otherUserId,
        id: existing,
      },
    });
    assert.equal(res.status, 201);

    const createdId = Number(res.body.id);
    assert.notEqual(createdId, existing, 'a new row was created');
    const created = await enrollmentRow(createdId);
    assert.equal(created.institution_id, fx.institutionId);
    assert.equal(created.created_by_user_id, fx.adminUserId);
    assert.equal(created.student_id, student);

    const untouched = await enrollmentRow(existing);
    assert.equal(untouched.student_id, existingStudent);
    assert.equal(untouched.institution_id, fx.institutionId);
  });
});

test('the student and guardian services write only the fields a request may set', async (t) => {
  // Called directly, without the request schema in front: the services
  // themselves must drop keys a body does not declare.
  const extras = (id: number) => ({
    id,
    institutionId: fx.otherInstitutionId,
    deletedAt: new Date('2026-01-01T00:00:00Z'),
    createdAt: new Date('2000-01-01T00:00:00Z'),
  });

  await t.test('a student create ignores the id, institution, deletion and active flag', async () => {
    const foreignBefore = await studentRow(fx.foreignStudentId);
    const saved = await studentService.create(fx.institutionId, {
      name: 'directo', idNumber: '0102030405', gender: 'F', birthDate: '2010-05-04',
      ...extras(fx.foreignStudentId), isActive: false,
    } as any);

    const createdId = Number(saved.id);
    assert.notEqual(createdId, fx.foreignStudentId, 'a new row was created');
    const row = await studentRow(createdId);
    assert.equal(row.name, 'DIRECTO');
    assert.equal(row.id_number, '0102030405');
    assert.equal(row.gender, 'F');
    assert.equal(row.birth_date, '2010-05-04');
    assert.equal(row.institution_id, fx.institutionId);
    assert.equal(row.is_active, true);
    assert.equal(row.deleted_at, null);
    assert.deepEqual(await studentRow(fx.foreignStudentId), foreignBefore);
  });

  await t.test('a student update ignores the id, institution and deletion', async () => {
    const mine = await newStudent('ORIGINAL');
    const foreignBefore = await studentRow(fx.foreignStudentId);
    await studentService.update(fx.institutionId, null, mine, {
      name: 'editado', isActive: false, ...extras(fx.foreignStudentId),
    } as any);

    const row = await studentRow(mine);
    assert.equal(row.name, 'EDITADO');
    assert.equal(row.is_active, false, 'a declared field is still written');
    assert.equal(row.institution_id, fx.institutionId);
    assert.equal(row.deleted_at, null);
    assert.deepEqual(await studentRow(fx.foreignStudentId), foreignBefore);
  });

  await t.test('a guardian create ignores the id, institution, deletion, active flag and link', async () => {
    const foreignBefore = await guardianRow(fx.foreignGuardianId);
    const saved = await guardianService.create(fx.institutionId, {
      name: 'tutor', phone: '0991234567', email: 'tutor@example.test',
      ...extras(fx.foreignGuardianId), isActive: false, whatsappLink: 'https://evil.test',
    } as any);

    const createdId = Number(saved.id);
    assert.notEqual(createdId, fx.foreignGuardianId, 'a new row was created');
    const row = await guardianRow(createdId);
    assert.equal(row.name, 'TUTOR');
    assert.equal(row.phone, '0991234567');
    assert.equal(row.email, 'tutor@example.test');
    assert.equal(row.whatsapp_link, 'https://wa.me/593991234567');
    assert.equal(row.institution_id, fx.institutionId);
    assert.equal(row.is_active, true);
    assert.equal(row.deleted_at, null);
    assert.deepEqual(await guardianRow(fx.foreignGuardianId), foreignBefore);
  });

  await t.test('a guardian update ignores the id, institution, deletion and link', async () => {
    const id = await newGuardian('ORIGINAL');
    await AppDataSource.query(
      `UPDATE guardians SET phone = '0991234567', whatsapp_link = 'https://wa.me/593991234567' WHERE id = $1`,
      [id],
    );
    const foreignBefore = await guardianRow(fx.foreignGuardianId);
    await guardianService.update(fx.institutionId, id, {
      name: 'editado', ...extras(fx.foreignGuardianId), whatsappLink: 'https://evil.test',
    } as any);

    const row = await guardianRow(id);
    assert.equal(row.name, 'EDITADO');
    assert.equal(row.whatsapp_link, 'https://wa.me/593991234567');
    assert.equal(row.institution_id, fx.institutionId);
    assert.equal(row.deleted_at, null);
    assert.deepEqual(await guardianRow(fx.foreignGuardianId), foreignBefore);

    await guardianService.update(fx.institutionId, id, { phone: '0987654321' } as any);
    assert.equal((await guardianRow(id)).whatsapp_link, 'https://wa.me/593987654321', 'a new phone still relinks');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R9 — withdrawal creation body
// ─────────────────────────────────────────────────────────────────────

test('the withdrawal creation body is validated', async (t) => {
  const valid = async () => {
    const student = await newStudent('ESTUDIANTE');
    return { enrollmentId: await newEnrollment({ studentId: student }), reasonId: fx.reasonId };
  };

  const assertNothingWritten = async (events: number) => {
    assert.equal((await withdrawalRows(fx.institutionId)).length, 0, 'no withdrawal was written');
    assert.equal(await eventCount(fx.institutionId, 'StudentWithdrawn'), events, 'no event was recorded');
  };

  await t.test('an enrollmentId that is not a positive integer', async () => {
    const base = await valid();
    const events = await eventCount(fx.institutionId, 'StudentWithdrawn');
    const bodies = [
      { reasonId: base.reasonId },
      { ...base, enrollmentId: null },
      { ...base, enrollmentId: 0 },
      { ...base, enrollmentId: -1 },
      { ...base, enrollmentId: 'abc' },
      { ...base, enrollmentId: 1.5 },
    ];
    for (const body of bodies) {
      const res = await request('POST', '/api/student-withdrawals', { token: fx.adminToken, body });
      assertIssue(res, 'body', 'enrollmentId', ENROLLMENT_REQUIRED);
    }
    await assertNothingWritten(events);
  });

  await t.test('a reasonId that is not a positive integer', async () => {
    const base = await valid();
    const events = await eventCount(fx.institutionId, 'StudentWithdrawn');
    const bodies = [
      { enrollmentId: base.enrollmentId },
      { ...base, reasonId: null },
      { ...base, reasonId: 0 },
      { ...base, reasonId: -1 },
      { ...base, reasonId: 'abc' },
      { ...base, reasonId: 1.5 },
    ];
    for (const body of bodies) {
      const res = await request('POST', '/api/student-withdrawals', { token: fx.adminToken, body });
      assertIssue(res, 'body', 'reasonId', REASON_REQUIRED);
    }
    await assertNothingWritten(events);
  });

  await t.test('a withdrawalDate that is not a calendar day', async () => {
    const base = await valid();
    const events = await eventCount(fx.institutionId, 'StudentWithdrawn');
    for (const value of ['16-11-2026', '2026/11/16', '2026-13-01', '2026-02-30', 'hoy', 20261116]) {
      const res = await request('POST', '/api/student-withdrawals', {
        token: fx.adminToken,
        body: { ...base, withdrawalDate: value },
      });
      assertIssue(res, 'body', 'withdrawalDate', WITHDRAWAL_DATE_INVALID);
    }
    await assertNothingWritten(events);
  });

  await t.test('notes that are too long or not text', async () => {
    const base = await valid();
    const events = await eventCount(fx.institutionId, 'StudentWithdrawn');
    for (const value of ['a'.repeat(1001), 42, { a: 1 }]) {
      const res = await request('POST', '/api/student-withdrawals', { token: fx.adminToken, body: { ...base, notes: value } });
      assertIssue(res, 'body', 'notes', NOTES_TOO_LONG);
    }
    await assertNothingWritten(events);
  });

  await t.test('a statsVisibility that is not one of the options', async () => {
    const base = await valid();
    const events = await eventCount(fx.institutionId, 'StudentWithdrawn');
    for (const value of ['foo', '', null, 1]) {
      const res = await request('POST', '/api/student-withdrawals', {
        token: fx.adminToken,
        body: { ...base, statsVisibility: value },
      });
      assertIssue(res, 'body', 'statsVisibility', STATS_VISIBILITY_INVALID);
    }
    await assertNothingWritten(events);
  });

  await t.test('a request without a JSON body', async () => {
    const res = await request('POST', '/api/student-withdrawals', { token: fx.adminToken });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('the notes are trimmed and the date defaults to today', async () => {
    const today = await todayInGuayaquil();

    const first = await valid();
    const trimmed = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { ...first, notes: '  hola  ' },
    });
    assert.equal(trimmed.status, 201);
    const trimmedRow = (await withdrawalRows(fx.institutionId)).find((r) => r.id === Number(trimmed.body.id));
    assert.equal(trimmedRow.notes, 'hola');
    assert.equal(trimmedRow.withdrawal_date, today);

    const second = await valid();
    const blank = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { ...second, notes: '   ' },
    });
    assert.equal(blank.status, 201);
    const blankRow = (await withdrawalRows(fx.institutionId)).find((r) => r.id === Number(blank.body.id));
    assert.equal(blankRow.notes, null);

    const third = await valid();
    const nullDate = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { ...third, withdrawalDate: null },
    });
    assert.equal(nullDate.status, 201);
    const nullDateRow = (await withdrawalRows(fx.institutionId)).find((r) => r.id === Number(nullDate.body.id));
    assert.equal(nullDateRow.withdrawal_date, today);
  });

  await t.test('the shape is checked before the enrollment is looked up', async () => {
    const res = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: 99999999, reasonId: fx.reasonId, notes: 'a'.repeat(1001) },
    });
    assertIssue(res, 'body', 'notes', NOTES_TOO_LONG);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R10 — withdrawal visibility body
// ─────────────────────────────────────────────────────────────────────

test('the withdrawal visibility body is validated', async (t) => {
  const withdrawOne = async () => {
    const student = await newStudent('ESTUDIANTE');
    const enrollmentId = await newEnrollment({ studentId: student });
    const res = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId, reasonId: fx.reasonId },
    });
    assert.equal(res.status, 201);
    return Number(res.body.id);
  };

  await t.test('a missing or unknown statsVisibility', async () => {
    const id = await withdrawOne();
    const before = (await withdrawalRows(fx.institutionId))[0];
    const events = await eventCount(fx.institutionId, 'WithdrawalVisibilityChanged');

    for (const body of [{}, { statsVisibility: 'foo' }, { statsVisibility: '' }, { statsVisibility: null }]) {
      const res = await request('PATCH', `/api/student-withdrawals/${id}`, { token: fx.adminToken, body });
      assertIssue(res, 'body', 'statsVisibility', STATS_VISIBILITY_INVALID);
    }

    const after = (await withdrawalRows(fx.institutionId))[0];
    assert.equal(after.stats_visibility, before.stats_visibility, 'the stored value did not change');
    assert.equal(await eventCount(fx.institutionId, 'WithdrawalVisibilityChanged'), events, 'no event was recorded');
  });

  await t.test('a request without a JSON body', async () => {
    const id = await withdrawOne();
    const res = await request('PATCH', `/api/student-withdrawals/${id}`, { token: fx.adminToken });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('the shape is checked before a reverted withdrawal', async () => {
    const id = await withdrawOne();
    const reverted = await request('POST', `/api/student-withdrawals/${id}/revert`, { token: fx.adminToken });
    assert.equal(reverted.status, 200);

    const res = await request('PATCH', `/api/student-withdrawals/${id}`, {
      token: fx.adminToken,
      body: { statsVisibility: 'foo' },
    });
    assertIssue(res, 'body', 'statsVisibility', STATS_VISIBILITY_INVALID);

    const valid = await request('PATCH', `/api/student-withdrawals/${id}`, {
      token: fx.adminToken,
      body: { statsVisibility: 'whole_year' },
    });
    assert.equal(valid.status, 409);
    assert.equal(valid.body.error, 'El retiro ya fue revertido');
    assertNoIssues(valid);
  });

  await t.test('only the visibility changes', async () => {
    const id = await withdrawOne();
    const before = (await withdrawalRows(fx.institutionId))[0];

    const res = await request('PATCH', `/api/student-withdrawals/${id}`, {
      token: fx.adminToken,
      body: { statsVisibility: 'until_withdrawal', reasonId: 999999, notes: 'x' },
    });
    assert.equal(res.status, 200);

    const after = (await withdrawalRows(fx.institutionId))[0];
    assert.equal(after.stats_visibility, 'until_withdrawal');
    assert.equal(after.reason_id, before.reason_id, 'the reason did not change');
    assert.equal(after.notes, before.notes, 'the notes did not change');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R11 — withdrawal list and statistics filters
// ─────────────────────────────────────────────────────────────────────

test('the withdrawal list and statistics filters are validated', async (t) => {
  const listFilters: Array<[string, string]> = [
    ['status', 'todo'],
    ['status', ''],
    ['academic_year_id', '0'],
    ['academic_year_id', 'abc'],
    ['academic_year_id', '-1'],
    ['course_id', '0'],
    ['course_id', 'abc'],
    ['reason_id', '0'],
    ['reason_id', 'abc'],
    ['student_id', '0'],
    ['student_id', 'abc'],
    ['date_from', 'not-a-date'],
    ['date_from', '2026-13-01'],
    ['date_from', '2026-02-30'],
    ['date_to', '2026-99-99'],
  ];

  const statsFilters: Array<[string, string]> = [
    ['academic_year_id', '0'],
    ['academic_year_id', 'abc'],
    ['course_id', '-1'],
    ['course_id', 'abc'],
    ['reason_id', '0'],
    ['reason_id', 'abc'],
    ['reason_id', '-1'],
    ['reason_id', ''],
    ['date_from', 'not-a-date'],
    ['date_from', '2026-13-01'],
    ['date_from', '2026-02-30'],
    ['date_to', 'not-a-date'],
    ['date_to', '2026-99-99'],
    ['date_to', ''],
  ];

  await t.test('the list refuses every malformed filter', async () => {
    for (const [name, value] of listFilters) {
      const res = await request('GET', `/api/student-withdrawals?${name}=${value}`, { token: fx.adminToken });
      assertIssue(res, 'query', name, QUERY_INVALID);
    }
  });

  await t.test('the statistics refuse every malformed filter, and so does the list', async () => {
    for (const [name, value] of statsFilters) {
      const stats = await request('GET', `/api/student-withdrawals/stats?${name}=${value}`, { token: fx.adminToken });
      assertIssue(stats, 'query', name, QUERY_INVALID);

      const list = await request('GET', `/api/student-withdrawals?${name}=${value}`, { token: fx.adminToken });
      assertIssue(list, 'query', name, QUERY_INVALID);
    }
  });

  await t.test('the status filter keeps its behavior', async () => {
    const student = await newStudent('ESTUDIANTE');
    const active = await newEnrollment({ studentId: student });
    const revertedStudent = await newStudent('REVERTIDO');
    const reverted = await newEnrollment({ studentId: revertedStudent });

    const first = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: active, reasonId: fx.reasonId },
    });
    assert.equal(first.status, 201);

    const second = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: reverted, reasonId: fx.reasonId },
    });
    assert.equal(second.status, 201);
    const revert = await request('POST', `/api/student-withdrawals/${second.body.id}/revert`, { token: fx.adminToken });
    assert.equal(revert.status, 200);

    const byDefault = await request('GET', '/api/student-withdrawals', { token: fx.adminToken });
    assert.equal(byDefault.status, 200);
    assert.deepEqual(byDefault.body.map((w: any) => Number(w.id)), [Number(first.body.id)]);

    const all = await request('GET', '/api/student-withdrawals?status=all', { token: fx.adminToken });
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.map((w: any) => Number(w.id)).sort(), [Number(first.body.id), Number(second.body.id)].sort());

    const onlyReverted = await request('GET', '/api/student-withdrawals?status=reverted&status=x', { token: fx.adminToken });
    assert.equal(onlyReverted.status, 200);
    assert.deepEqual(onlyReverted.body.map((w: any) => Number(w.id)), [Number(second.body.id)]);
  });

  await t.test('the statistics ignore the filters they do not read', async () => {
    const res = await request('GET', '/api/student-withdrawals/stats?status=todo&student_id=abc', { token: fx.adminToken });
    assert.equal(res.status, 200);
    assert.equal(typeof res.body.total, 'number');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R12 — student history range
// ─────────────────────────────────────────────────────────────────────

test('the student history range is validated', async (t) => {
  const routes = ['summary', 'timeline'];

  // Two absences inside the range of row c and one after it.
  async function historyEnrollment(): Promise<number> {
    const student = await newStudent('ESTUDIANTE HISTORIAL');
    const enrollment = await newEnrollment({ studentId: student });
    await AppDataSource.query(
      `INSERT INTO absences (institution_id, enrollment_id, date, type)
       VALUES ($1, $2, '2026-06-10', 'F'), ($1, $2, '2026-06-18', 'F'), ($1, $2, '2026-07-01', 'F')`,
      [fx.institutionId, enrollment],
    );
    return enrollment;
  }

  await t.test('a date that is not a calendar day is refused on both routes', async () => {
    const enrollment = await historyEnrollment();
    const cases: Array<[string, string, string]> = [
      ['date_from=2026-02-30', 'date_from', 'date_from debe tener formato YYYY-MM-DD'],
      ['date_from=hoy', 'date_from', 'date_from debe tener formato YYYY-MM-DD'],
      ['date_to=16/11/2026', 'date_to', 'date_to debe tener formato YYYY-MM-DD'],
    ];

    for (const route of routes) {
      for (const [query, param, error] of cases) {
        const res = await request('GET', `/api/student-history/${enrollment}/${route}?${query}`, { token: fx.adminToken });
        assertIssue(res, 'query', param, error);
      }
    }
  });

  await t.test('an empty range and no range return the whole history', async () => {
    const enrollment = await historyEnrollment();

    for (const query of ['', '?date_from=', '?date_to=']) {
      const summary = await request('GET', `/api/student-history/${enrollment}/summary${query}`, { token: fx.adminToken });
      assert.equal(summary.status, 200, JSON.stringify(summary.body));
      assert.equal(summary.body.absences.total, 3);

      const timeline = await request('GET', `/api/student-history/${enrollment}/timeline${query}`, { token: fx.adminToken });
      assert.equal(timeline.status, 200, JSON.stringify(timeline.body));
      assert.equal(timeline.body.filter((e: any) => e.type === 'absence').length, 3);
    }
  });

  await t.test('a range keeps only the records inside it', async () => {
    const enrollment = await historyEnrollment();
    const query = '?date_from=2026-06-05&date_to=2026-06-20';

    const summary = await request('GET', `/api/student-history/${enrollment}/summary${query}`, { token: fx.adminToken });
    assert.equal(summary.status, 200, JSON.stringify(summary.body));
    assert.equal(summary.body.absences.total, 2);

    const timeline = await request('GET', `/api/student-history/${enrollment}/timeline${query}`, { token: fx.adminToken });
    assert.equal(timeline.status, 200, JSON.stringify(timeline.body));
    const absences = timeline.body.filter((e: any) => e.type === 'absence');
    assert.deepEqual(absences.map((e: any) => e.occurredAt).sort(), ['2026-06-10', '2026-06-18']);
  });
});

// ─────────────────────────────────────────────────────────────────────
// P1 — database-dependent answers keep { error }
// ─────────────────────────────────────────────────────────────────────

test('the answers of the services keep their text without issues', async (t) => {
  const ENROLLMENT_HAS_RECORDS =
    'La matrícula tiene faltas, atrasos, justificaciones, citaciones o un retiro registrados: no se puede borrar, use Retirar';
  const ENROLLMENTS_HAVE_RECORDS =
    'Alguna de sus matrículas tiene faltas, atrasos, justificaciones, citaciones o un retiro registrados: no se puede borrar, retire esas matrículas';

  function assertAnswer(res: Answer, status: number, error: string): void {
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body?.error, error);
    assertNoIssues(res);
  }

  await t.test('a record that does not exist answers 404', async () => {
    const student = await newStudent('ESTUDIANTE');

    assertAnswer(await request('PUT', '/api/students/99999999', { token: fx.adminToken, body: { name: 'X' } }), 404, 'Estudiante no encontrado');
    assertAnswer(await request('DELETE', '/api/students/99999999', { token: fx.adminToken }), 404, 'Estudiante no encontrado');
    assertAnswer(await request('PUT', '/api/guardians/99999999', { token: fx.adminToken, body: { name: 'X' } }), 404, 'Representante no encontrado');
    assertAnswer(await request('DELETE', '/api/guardians/99999999', { token: fx.adminToken }), 404, 'Representante no encontrado');
    assertAnswer(await request('PUT', '/api/enrollments/99999999', { token: fx.adminToken, body: { studentPhone: '0991234567' } }), 404, 'Matrícula no encontrada');
    assertAnswer(await request('DELETE', '/api/enrollments/99999999', { token: fx.adminToken }), 404, 'Matrícula no encontrada');
    assertAnswer(await request('GET', '/api/students?academic_year_id=987654', { token: fx.adminToken }), 404, 'Año lectivo no encontrado');
    assertAnswer(await request('POST', '/api/enrollments', {
      token: fx.adminToken,
      body: { studentId: student, courseId: 99999999, academicYearId: fx.yearId },
    }), 404, 'Curso no encontrado');
    assertAnswer(await request('POST', '/api/enrollments', {
      token: fx.adminToken,
      body: { studentId: student, courseId: fx.courseId, academicYearId: 99999999 },
    }), 404, 'Año lectivo no encontrado');
    assertAnswer(await request('PATCH', '/api/student-withdrawals/99999999', { token: fx.adminToken, body: { statsVisibility: 'whole_year' } }), 404, 'Retiro no encontrado');
    assertAnswer(await request('POST', '/api/student-withdrawals/99999999/revert', { token: fx.adminToken }), 404, 'Retiro no encontrado');
    assertAnswer(await request('GET', '/api/student-withdrawals/students/99999999/history', { token: fx.adminToken }), 404, 'Estudiante no encontrado');
  });

  await t.test('the withdrawal date and the reason keep their 400', async () => {
    const student = await newStudent('ESTUDIANTE');
    const enrollment = await newEnrollment({ studentId: student });
    const today = await todayInGuayaquil();
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

    assertAnswer(await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: enrollment, reasonId: fx.reasonId, withdrawalDate: tomorrow },
    }), 400, 'La fecha de retiro no puede ser futura');
    assertAnswer(await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: enrollment, reasonId: fx.reasonId, withdrawalDate: '1999-12-31' },
    }), 400, 'La fecha de retiro debe estar dentro del año lectivo');
    assertAnswer(await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: enrollment, reasonId: 99999999 },
    }), 400, 'Motivo de retiro inválido');

    assert.equal((await withdrawalRows(fx.institutionId)).length, 0, 'no withdrawal was written');
  });

  await t.test('a withdrawn enrollment and a reverted withdrawal answer 409', async () => {
    const student = await newStudent('ESTUDIANTE');
    const enrollment = await newEnrollment({ studentId: student });
    const created = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: enrollment, reasonId: fx.reasonId },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));

    assertAnswer(await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: enrollment, reasonId: fx.reasonId },
    }), 409, 'La matrícula ya está retirada');
    assertAnswer(await request('PUT', `/api/enrollments/${enrollment}`, {
      token: fx.adminToken,
      body: { studentPhone: '0991234567' },
    }), 409, 'La matrícula está retirada');

    const reverted = await request('POST', `/api/student-withdrawals/${created.body.id}/revert`, { token: fx.adminToken });
    assert.equal(reverted.status, 200, JSON.stringify(reverted.body));

    assertAnswer(await request('POST', `/api/student-withdrawals/${created.body.id}/revert`, { token: fx.adminToken }), 409, 'El retiro ya fue revertido');
    assertAnswer(await request('PATCH', `/api/student-withdrawals/${created.body.id}`, {
      token: fx.adminToken,
      body: { statsVisibility: 'until_withdrawal' },
    }), 409, 'El retiro ya fue revertido');
  });

  await t.test('a reinstatement outside the current year answers 409', async () => {
    const yearId = await insertRow(
      `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
       VALUES ($1, $2, '2000-01-01', '2099-12-31', false) RETURNING id`,
      [uniqueName('y'), fx.institutionId],
    );
    const student = await newStudent('ESTUDIANTE');
    const enrollment = await newEnrollment({ studentId: student, academicYearId: yearId });
    const created = await request('POST', '/api/student-withdrawals', {
      token: fx.adminToken,
      body: { enrollmentId: enrollment, reasonId: fx.reasonId },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));

    assertAnswer(await request('POST', `/api/student-withdrawals/${created.body.id}/revert`, { token: fx.adminToken }), 409, 'Solo se puede reincorporar en el año lectivo actual');
  });

  await t.test('the delete conflicts and the duplicate enrollment answer 409', async () => {
    const student = await newStudent('ESTUDIANTE');
    const enrollment = await newEnrollment({ studentId: student });
    await AppDataSource.query(
      `INSERT INTO absences (institution_id, enrollment_id, date, type) VALUES ($1, $2, '2026-06-10', 'F')`,
      [fx.institutionId, enrollment],
    );

    assertAnswer(await request('DELETE', `/api/enrollments/${enrollment}`, { token: fx.adminToken }), 409, ENROLLMENT_HAS_RECORDS);
    assertAnswer(await request('DELETE', `/api/students/${student}`, { token: fx.adminToken }), 409, ENROLLMENTS_HAVE_RECORDS);

    const second = await newStudent('ESTUDIANTE DOS');
    const secondEnrollment = await newEnrollment({ studentId: second });
    assertAnswer(await request('POST', '/api/enrollments', {
      token: fx.adminToken,
      body: { studentId: second, courseId: fx.courseId, academicYearId: fx.yearId },
    }), 409, 'Registro duplicado');

    assert.equal((await enrollmentRow(secondEnrollment)).deleted_at, null, 'the existing enrollment stays');
    assert.equal((await studentRow(student)).deleted_at, null, 'the student stays');
  });
});
