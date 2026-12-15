import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import citationReasonRouter from '../src/controllers/citation-reason.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_ruc_inst_';
const TEST_ROLE_PREFIX = '__test_ruc_role_';
const TEST_USER_PREFIX = 'testuser_ruc_';

const ACADEMIC_YEAR_REQUIRED = 'El año lectivo es obligatorio';
const ACADEMIC_YEAR_INVALID = 'academic_year_id debe ser un entero positivo';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${counter}`;
}

async function cleanup(): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
      [`${TEST_INST_PREFIX}%`],
    );
  });

  const inst = [`${TEST_INST_PREFIX}%`];
  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
  const byInstitution = (table: string) =>
    AppDataSource.query(`DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);

  await AppDataSource.query(
    `DELETE FROM citation_citation_reasons WHERE citation_id IN (SELECT id FROM citations WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`,
    inst,
  );
  await byInstitution('citations');
  await byInstitution('citation_reasons');
  await byInstitution('student_withdrawals');
  await byInstitution('withdrawal_reasons');
  await byInstitution('enrollments');
  await byInstitution('students');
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
  return insertRow(`INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`, [uniqueName(TEST_INST_PREFIX)]);
}

async function createCourse(institutionId: number): Promise<number> {
  return insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_ruc_course_'), institutionId],
  );
}

async function createAcademicYear(institutionId: number, active = true): Promise<number> {
  return insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', $3) RETURNING id`,
    [`Y${process.pid}_${++counter}`, institutionId, active],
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

async function createReason(
  institutionId: number,
  name: string,
  state: { isActive?: boolean; deleted?: boolean } = {},
): Promise<number> {
  return insertRow(
    `INSERT INTO citation_reasons (institution_id, name, severity, is_active, deleted_at)
     VALUES ($1, $2, 'medium', $3, $4) RETURNING id`,
    [institutionId, name, state.isActive ?? true, state.deleted ? new Date() : null],
  );
}

async function createCitation(
  institutionId: number,
  enrollmentId: number,
  reasonIds: number[],
  deleted = false,
  date = '2026-03-05',
): Promise<number> {
  const id = await insertRow(
    `INSERT INTO citations (institution_id, enrollment_id, date, time, status, is_active, deleted_at)
     VALUES ($1, $2, $5, '07:55', 'pending', $3, $4) RETURNING id`,
    [institutionId, enrollmentId, !deleted, deleted ? new Date() : null, date],
  );
  for (const reasonId of reasonIds) {
    await AppDataSource.query(
      `INSERT INTO citation_citation_reasons (citation_id, citation_reason_id) VALUES ($1, $2)`,
      [id, reasonId],
    );
  }
  return id;
}

async function createWithdrawal(
  institutionId: number,
  enrollmentId: number,
  withdrawalDate: string,
  statsVisibility: 'until_withdrawal' | 'until_quarter_start' | 'whole_year',
): Promise<number> {
  const reasonId = await insertRow(
    `INSERT INTO withdrawal_reasons (institution_id, name) VALUES ($1, $2) RETURNING id`,
    [institutionId, uniqueName('__test_ruc_motivo_retiro_')],
  );
  return insertRow(
    `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date, stats_visibility)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [institutionId, enrollmentId, reasonId, withdrawalDate, statsVisibility],
  );
}

async function createRole(withReadPermission: boolean): Promise<string> {
  const name = uniqueName(TEST_ROLE_PREFIX);
  const roleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, null, true) RETURNING id`,
    [name],
  );
  if (withReadPermission) {
    await AppDataSource.query(
      `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
       VALUES ($1, 'citation-reasons', true, true, true, true)`,
      [roleId],
    );
  }
  return name;
}

async function createUser(institutionId: number, roleName: string): Promise<{ id: number; token: string }> {
  const { id, token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName,
    institutionId,
  });
  return { id, token };
}

interface Fixture {
  institutionId: number;
  yearId: number;
  otherYearId: number;
  courseId: number;
  otherCourseId: number;
  enrollmentId: number;
  otherCourseEnrollmentId: number;
  otherYearEnrollmentId: number;
  reasonA: number;
  reasonB: number;
  reasonUnused: number;
  nameA: string;
  nameB: string;
  nameUnused: string;
  token: string;
}

async function createFixture(): Promise<Fixture> {
  const institutionId = await createInstitution();
  const yearId = await createAcademicYear(institutionId, true);
  const otherYearId = await createAcademicYear(institutionId, false);
  const courseId = await createCourse(institutionId);
  const otherCourseId = await createCourse(institutionId);
  const studentId = await createStudent(institutionId);

  const enrollmentId = await createEnrollment(institutionId, courseId, yearId, studentId);
  const otherCourseEnrollmentId = await createEnrollment(institutionId, otherCourseId, yearId, await createStudent(institutionId));
  const otherYearEnrollmentId = await createEnrollment(institutionId, courseId, otherYearId, await createStudent(institutionId));

  const nameA = 'A motivo';
  const nameB = 'B motivo';
  const nameUnused = 'C motivo';
  const reasonA = await createReason(institutionId, nameA);
  const reasonB = await createReason(institutionId, nameB);
  const reasonUnused = await createReason(institutionId, nameUnused);

  const roleName = await createRole(true);
  const { token } = await createUser(institutionId, roleName);

  return {
    institutionId, yearId, otherYearId, courseId, otherCourseId,
    enrollmentId, otherCourseEnrollmentId, otherYearEnrollmentId,
    reasonA, reasonB, reasonUnused, nameA, nameB, nameUnused, token,
  };
}

async function get(urlPath: string, token: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}${urlPath}`, { headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function usage(fx: Fixture, yearId: number, token = fx.token): Promise<{ status: number; body: any }> {
  return get(`/api/citation-reasons/usage?academic_year_id=${yearId}`, token);
}

function countOf(body: any[], reasonId: number): number | undefined {
  return body.find((r: any) => r.reasonId === reasonId)?.count;
}

before(async () => {
  await AppDataSource.initialize();

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/citation-reasons', citationReasonRouter);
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

test('the usage counts every citation of the year per reason, a citation with two reasons counts for both', async () => {
  const fx = await createFixture();
  await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA, fx.reasonB]);
  await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA]);

  const res = await usage(fx, fx.yearId);

  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body, [
    { reasonId: fx.reasonA, reasonName: fx.nameA, count: 2 },
    { reasonId: fx.reasonB, reasonName: fx.nameB, count: 1 },
    { reasonId: fx.reasonUnused, reasonName: fx.nameUnused, count: 0 },
  ], 'the reasons come in the order of the list and an unused one counts zero');
});

test('citations of another academic year are not counted, and neither institution sees the other', async () => {
  const fx = await createFixture();
  await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA]);

  // The citation of the other institution sits on an enrollment of the very
  // year being asked for, so only the institution of the citation keeps it
  // out of the count.
  const otherInstitution = await createInstitution();
  const otherCourse = await createCourse(otherInstitution);
  const otherEnrollment = await createEnrollment(otherInstitution, otherCourse, fx.yearId, await createStudent(otherInstitution));
  await createCitation(otherInstitution, otherEnrollment, [fx.reasonA]);
  const otherReason = await createReason(otherInstitution, 'Z motivo de otra institucion');

  await createCitation(fx.institutionId, fx.otherYearEnrollmentId, [fx.reasonA, fx.reasonB]);

  const res = await usage(fx, fx.yearId);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(countOf(res.body, fx.reasonA), 1, 'the citation of the other institution is not counted');
  assert.equal(countOf(res.body, fx.reasonB), 0);
  assert.ok(
    !res.body.some((r: any) => r.reasonId === otherReason),
    'a reason of the other institution is not listed',
  );

  const otherYearRes = await usage(fx, fx.otherYearId);
  assert.equal(otherYearRes.status, 200, JSON.stringify(otherYearRes.body));
  assert.equal(countOf(otherYearRes.body, fx.reasonA), 1, 'the citation of the other year counts in its own year');
  assert.equal(countOf(otherYearRes.body, fx.reasonB), 1);
});

test('a deleted citation is not counted', async () => {
  const fx = await createFixture();
  await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA]);
  await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA, fx.reasonB], true);

  const res = await usage(fx, fx.yearId);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(countOf(res.body, fx.reasonA), 1);
  assert.equal(countOf(res.body, fx.reasonB), 0);
});

test('the citations of a withdrawn enrollment outside its visibility window are not counted', async (t) => {
  await t.test('whole_year hides every citation of the withdrawn enrollment', async () => {
    const fx = await createFixture();
    await createWithdrawal(fx.institutionId, fx.enrollmentId, '2026-06-10', 'whole_year');
    await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA], false, '2026-03-05');
    await createCitation(fx.institutionId, fx.otherCourseEnrollmentId, [fx.reasonA]);

    const res = await usage(fx, fx.yearId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(countOf(res.body, fx.reasonA), 1, 'only the citation of the enrollment that is not withdrawn counts');
  });

  await t.test('until_withdrawal counts a citation before the withdrawal date and not one after it', async () => {
    const fx = await createFixture();
    await createWithdrawal(fx.institutionId, fx.enrollmentId, '2026-06-10', 'until_withdrawal');
    await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA], false, '2026-03-05');
    await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonB], false, '2026-09-01');

    const res = await usage(fx, fx.yearId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(countOf(res.body, fx.reasonA), 1, 'the citation dated before the withdrawal counts');
    assert.equal(countOf(res.body, fx.reasonB), 0, 'the citation dated after the withdrawal does not count');
  });
});

test('an inactive or deleted reason is listed only when it was used in the year', async () => {
  const fx = await createFixture();
  const inactiveUsed = await createReason(fx.institutionId, 'D motivo', { isActive: false });
  const inactiveUnused = await createReason(fx.institutionId, 'E motivo', { isActive: false });
  const deletedUsed = await createReason(fx.institutionId, 'F motivo', { isActive: false, deleted: true });
  const deletedUnused = await createReason(fx.institutionId, 'G motivo', { isActive: false, deleted: true });

  await createCitation(fx.institutionId, fx.enrollmentId, [inactiveUsed, deletedUsed]);
  await createCitation(fx.institutionId, fx.otherYearEnrollmentId, [inactiveUnused, deletedUnused]);

  const res = await usage(fx, fx.yearId);
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const listed = res.body.map((r: any) => r.reasonId);
  assert.ok(listed.includes(inactiveUsed), 'an inactive reason used in the year is listed');
  assert.ok(listed.includes(deletedUsed), 'a deleted reason used in the year is listed');
  assert.ok(!listed.includes(inactiveUnused), 'an inactive reason without citations in the year is not listed');
  assert.ok(!listed.includes(deletedUnused), 'a deleted reason without citations in the year is not listed');
  assert.ok(listed.includes(fx.reasonUnused), 'an active reason without citations is still listed');
  assert.equal(countOf(res.body, inactiveUsed), 1);
  assert.equal(countOf(res.body, deletedUsed), 1);
  assert.equal(countOf(res.body, fx.reasonUnused), 0);
});

test('a course-scoped user counts only the citations of their courses', async () => {
  const fx = await createFixture();
  await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA]);
  await createCitation(fx.institutionId, fx.otherCourseEnrollmentId, [fx.reasonA, fx.reasonB]);

  const roleName = await createRole(true);
  const scoped = await createUser(fx.institutionId, roleName);
  await AppDataSource.query(
    `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
    [scoped.id, fx.courseId, fx.yearId],
  );

  const res = await usage(fx, fx.yearId, scoped.token);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(countOf(res.body, fx.reasonA), 1, 'only the citation of the course of the user counts');
  assert.equal(countOf(res.body, fx.reasonB), 0);

  const unscoped = await usage(fx, fx.yearId);
  assert.equal(countOf(unscoped.body, fx.reasonA), 2, 'a user without courses sees every course');
});

test('an academic_year_id that is missing or not a positive integer answers 400 with issues', async (t) => {
  const cases: Array<{ name: string; query: string; error: string }> = [
    { name: 'a missing academic_year_id', query: '', error: ACADEMIC_YEAR_REQUIRED },
    { name: 'a non-numeric academic_year_id', query: '?academic_year_id=abc', error: ACADEMIC_YEAR_INVALID },
    { name: 'a zero academic_year_id', query: '?academic_year_id=0', error: ACADEMIC_YEAR_INVALID },
    { name: 'a negative academic_year_id', query: '?academic_year_id=-3', error: ACADEMIC_YEAR_INVALID },
    { name: 'a fractional academic_year_id', query: '?academic_year_id=1.5', error: ACADEMIC_YEAR_INVALID },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA]);

      const res = await get(`/api/citation-reasons/usage${c.query}`, fx.token);

      assert.equal(res.status, 400);
      assert.equal(res.body.error, c.error);
      assert.deepEqual(res.body.issues, [
        { location: 'query', path: 'academic_year_id', message: c.error },
      ]);
    });
  }
});

test('a user without the read permissions answers 403', async () => {
  const fx = await createFixture();
  await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA]);

  const roleName = await createRole(false);
  const { token } = await createUser(fx.institutionId, roleName);

  const res = await usage(fx, fx.yearId, token);
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'Sin permisos para este recurso');
});

test('the existing routes of the resource keep their behavior', async () => {
  const fx = await createFixture();
  await createCitation(fx.institutionId, fx.enrollmentId, [fx.reasonA]);

  const list = await get('/api/citation-reasons', fx.token);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.map((r: any) => r.id), [fx.reasonA, fx.reasonB, fx.reasonUnused], 'the list is unchanged');

  const created = await fetch(`${baseUrl}/api/citation-reasons`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${fx.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'D motivo creado', severity: 'high' }),
  });
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.name, 'D motivo creado');
  assert.equal(createdBody.severity, 'high');

  const update = await fetch(`${baseUrl}/api/citation-reasons/${fx.reasonB}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${fx.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'B motivo renombrado' }),
  });
  assert.equal(update.status, 200);
  assert.equal((await update.json()).name, 'B motivo renombrado');

  const remove = await fetch(`${baseUrl}/api/citation-reasons/${fx.reasonUnused}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${fx.token}` },
  });
  assert.equal(remove.status, 204);

  const after = await get('/api/citation-reasons', fx.token);
  assert.deepEqual(
    after.body.map((r: any) => r.id),
    [fx.reasonA, fx.reasonB, createdBody.id],
    'the created reason is listed and the deleted reason left the list',
  );

  const usageRes = await usage(fx, fx.yearId);
  assert.equal(usageRes.status, 200, 'the /usage route is not read as an id');
  assert.equal(countOf(usageRes.body, fx.reasonA), 1);
  assert.ok(!usageRes.body.some((r: any) => r.reasonId === fx.reasonUnused), 'the deleted reason has no citations in the year');
});
