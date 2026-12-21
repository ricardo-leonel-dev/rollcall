import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import academicYearRouter from '../src/controllers/academic-year.controller';
import courseRouter from '../src/controllers/course.controller';
import quarterRouter from '../src/controllers/quarter.controller';
import courseAcademicYearRouter from '../src/controllers/course-academic-year.controller';
import userRouter from '../src/controllers/user.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_aycd_inst_';
const TEST_USER_PREFIX = 'testuser_aycd_';
const TEST_ROLE_PREFIX = 'aycd_role_';

const YEAR_ONLY = 'Solo un superadmin puede borrar años lectivos';
const COURSE_ONLY = 'Solo un superadmin puede borrar cursos';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;
let grantedRole = '';
let deniedRole = '';

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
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
  const byInstitution = (table: string) =>
    AppDataSource.query(
      `DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
      inst,
    );
  // The assignments point at users, courses and academic years: they go
  // before any of them.
  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)
        OR course_id IN (SELECT id FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))
        OR academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))`,
    [`${TEST_USER_PREFIX}%`, `${TEST_INST_PREFIX}%`],
  );
  await byInstitution('voice_absence_logs');
  await byInstitution('photo_absence_logs');
  await byInstitution('student_withdrawals');
  await byInstitution('citations');
  await byInstitution('justifications');
  await byInstitution('absences');
  await byInstitution('enrollments');
  await byInstitution('quarters');
  await byInstitution('course_academic_years');
  await byInstitution('withdrawal_reasons');
  await byInstitution('students');
  await byInstitution('guardians');
  await byInstitution('academic_years');
  await byInstitution('courses');
  await AppDataSource.query(
    `DELETE FROM user_modules WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

// The roles live for the whole file: the actors of every test need them.
async function cleanupRoles(): Promise<void> {
  await AppDataSource.query(
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`,
    [`${TEST_ROLE_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
}

interface Fixture {
  institutionId: number;
  yearId: number;
  courseId: number;
  studentId: number;
  guardianId: number;
  superadmin: { id: number; token: string };
  admin: { id: number; token: string };
}

async function createRole(
  name: string,
  resources: Array<{ resource: string; canRead: boolean; canCreate: boolean; canUpdate: boolean; canDelete: boolean }>,
): Promise<string> {
  const roleId = await insertRow(
    `INSERT INTO roles (name, description) VALUES ($1, $2) RETURNING id`,
    [name, 'role de prueba'],
  );
  for (const r of resources) {
    await AppDataSource.query(
      `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [roleId, r.resource, r.canRead, r.canCreate, r.canUpdate, r.canDelete],
    );
  }
  return name;
}

async function createFixture(): Promise<Fixture> {
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
  const yearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
    [`Y${++counter}`, institutionId],
  );
  const courseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_aycd_course_'), institutionId],
  );
  const studentId = await insertRow(
    `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('ALUMNO '), institutionId],
  );
  const guardianId = await insertRow(
    `INSERT INTO guardians (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('TUTOR '), institutionId],
  );
  const superadmin = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX), roleName: 'superadmin', institutionId: null,
  });
  const admin = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX), roleName: grantedRole, institutionId,
  });
  return { institutionId, yearId, courseId, studentId, guardianId, superadmin, admin };
}

interface Response { status: number; body: any }

async function send(
  method: string,
  url: string,
  opts: { token: string; institutionId?: number | null; body?: unknown },
): Promise<Response> {
  const headers: Record<string, string> = {};
  headers['Authorization'] = `Bearer ${opts.token}`;
  if (opts.institutionId) headers['X-Institution-Id'] = String(opts.institutionId);
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function ownerRequest(method: string, url: string, fx: Fixture, body?: unknown): Promise<Response> {
  return send(method, url, { token: fx.superadmin.token, institutionId: fx.institutionId, body });
}

async function deletedAt(table: string, id: number): Promise<string | null> {
  const [row] = await AppDataSource.query(
    `SELECT deleted_at::text AS deleted_at FROM ${table} WHERE id = $1`,
    [id],
  );
  return row?.deleted_at ?? null;
}

async function isActiveOf(table: string, id: number): Promise<boolean | null> {
  const [row] = await AppDataSource.query(`SELECT is_active FROM ${table} WHERE id = $1`, [id]);
  return row ? row.is_active : null;
}

async function addEnrollment(
  fx: Fixture,
  yearId: number,
  courseId: number,
  studentId: number = fx.studentId,
): Promise<number> {
  return insertRow(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, guardian_id, is_active)
     VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
    [studentId, courseId, yearId, fx.institutionId, fx.guardianId],
  );
}

async function addAbsence(fx: Fixture, enrollmentId: number): Promise<void> {
  await AppDataSource.query(
    `INSERT INTO absences (institution_id, enrollment_id, date, type) VALUES ($1, $2, '2026-03-02', 'F')`,
    [fx.institutionId, enrollmentId],
  );
}

async function addWithdrawal(fx: Fixture, enrollmentId: number): Promise<void> {
  const reasonId = await insertRow(
    `INSERT INTO withdrawal_reasons (institution_id, name) VALUES ($1, $2) RETURNING id`,
    [fx.institutionId, uniqueName('Motivo ')],
  );
  await AppDataSource.query(
    `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date)
     VALUES ($1, $2, $3, '2026-07-15')`,
    [fx.institutionId, enrollmentId, reasonId],
  );
}

async function addQuarter(
  fx: Fixture,
  yearId: number,
  opts: {
    name?: string; sequence?: number;
    startDate?: string | null; endDate?: string | null;
    description?: string | null; isActive?: boolean;
  } = {},
): Promise<number> {
  return insertRow(
    `INSERT INTO quarters (academic_year_id, institution_id, name, sequence_number, start_date, end_date, description, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      yearId, fx.institutionId, opts.name ?? 'Bimestre A', opts.sequence ?? 1,
      opts.startDate ?? null, opts.endDate ?? null, opts.description ?? null, opts.isActive ?? true,
    ],
  );
}

async function addLink(fx: Fixture, courseId: number, yearId: number, isActive = true): Promise<number> {
  return insertRow(
    `INSERT INTO course_academic_years (course_id, academic_year_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [courseId, yearId, fx.institutionId, isActive],
  );
}

async function addAssignment(fx: Fixture, userId: number, courseId: number, yearId: number): Promise<number> {
  return insertRow(
    `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3) RETURNING id`,
    [userId, courseId, yearId],
  );
}

// The year the API creates comes with its three seeded quarters.
async function createYearWithQuarters(fx: Fixture): Promise<number> {
  const res = await ownerRequest('POST', '/api/academic-years', fx, { name: `A${++counter}` });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return (res.body as { id: number }).id;
}

async function quartersOf(fx: Fixture): Promise<Array<Record<string, unknown>>> {
  return AppDataSource.query(
    `SELECT id, deleted_at::text AS deleted_at, is_active, start_date::text AS start_date,
            end_date::text AS end_date, description
       FROM quarters WHERE institution_id = $1 ORDER BY id`,
    [fx.institutionId],
  );
}

// Everything the delete could touch: the owners, their enrollments, their
// quarters (touched or not), the links, the assignments and the audit trail.
async function snapshot(fx: Fixture): Promise<Record<string, unknown>> {
  const [year] = await AppDataSource.query(
    `SELECT deleted_at::text AS deleted_at, is_active FROM academic_years WHERE id = $1`,
    [fx.yearId],
  );
  const [course] = await AppDataSource.query(
    `SELECT deleted_at::text AS deleted_at, is_active FROM courses WHERE id = $1`,
    [fx.courseId],
  );
  return {
    year,
    course,
    enrollments: await AppDataSource.query(
      `SELECT id, deleted_at::text AS deleted_at, is_active FROM enrollments WHERE institution_id = $1 ORDER BY id`,
      [fx.institutionId],
    ),
    quarters: await quartersOf(fx),
    links: await AppDataSource.query(
      `SELECT id, deleted_at::text AS deleted_at, is_active FROM course_academic_years WHERE institution_id = $1 ORDER BY id`,
      [fx.institutionId],
    ),
    assignments: await AppDataSource.query(
      `SELECT id, user_id, course_id, academic_year_id FROM user_courses
        WHERE course_id = $1 OR academic_year_id = $2 ORDER BY id`,
      [fx.courseId, fx.yearId],
    ),
    events: await AppDataSource.query(
      `SELECT event_type, entity_id FROM domain_events WHERE institution_id = $1 ORDER BY id`,
      [fx.institutionId],
    ),
  };
}

// The backend pids of the statements matching the pattern that wait on a
// lock, in the order they started, once there are `count` of them.
async function waitForLockWaits(pattern: string, count: number, exclude: number[] = []): Promise<number[]> {
  for (let i = 0; i < 200; i++) {
    const rows = await AppDataSource.query(
      `SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1
        ORDER BY query_start`,
      [pattern],
    );
    const pids: number[] = rows.map((r: any) => Number(r.pid)).filter((p: number) => !exclude.includes(p));
    if (pids.length >= count) return pids;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`fewer than ${count} statements matching ${pattern} ever waited on a lock`);
}

// Keeps a row locked in its own transaction while `body` runs; the holder
// commits or rolls back when `body` says so.
async function withHolder<T>(
  holdSql: string,
  holdParams: unknown[],
  body: (release: (how: 'commit' | 'rollback') => Promise<void>) => Promise<T>,
): Promise<T> {
  const holder = AppDataSource.createQueryRunner();
  await holder.connect();
  await holder.startTransaction();
  let released = false;
  const release = async (how: 'commit' | 'rollback'): Promise<void> => {
    if (released) return;
    released = true;
    if (how === 'commit') await holder.commitTransaction();
    else await holder.rollbackTransaction();
  };
  try {
    await holder.query(holdSql, holdParams);
    const result = await body(release);
    await release('commit');
    return result;
  } finally {
    if (!released && holder.isTransactionActive) await holder.rollbackTransaction();
    await holder.release();
  }
}

// Runs two requests that need the same row lock, in a fixed order: a holder
// keeps the row FOR UPDATE, `first` is sent and waits on it, then `second`
// is sent and waits behind `first`. Releasing the holder lets `first` go and
// `second` only after `first` ends.
async function inOrder(
  holdSql: string,
  holdParams: unknown[],
  firstPattern: string,
  secondPattern: string,
  first: () => Promise<Response>,
  second: () => Promise<Response>,
): Promise<[Response, Response]> {
  const holder = AppDataSource.createQueryRunner();
  await holder.connect();
  await holder.startTransaction();
  try {
    await holder.query(holdSql, holdParams);
    const firstRes = first();
    firstRes.catch(() => {});
    const [firstPid] = await waitForLockWaits(firstPattern, 1);
    const secondRes = second();
    secondRes.catch(() => {});
    const secondPid = (await waitForLockWaits(secondPattern, 1, [firstPid]))[0];
    const [{ blockers }] = await AppDataSource.query(`SELECT pg_blocking_pids($1) AS blockers`, [secondPid]);
    assert.ok(blockers.map(Number).includes(firstPid), 'the second request waits for the first one');
    await holder.commitTransaction();
    return [await firstRes, await secondRes];
  } finally {
    if (holder.isTransactionActive) await holder.rollbackTransaction();
    await holder.release();
  }
}

before(async () => {
  await AppDataSource.initialize();
  grantedRole = await createRole(`${TEST_ROLE_PREFIX}granted_${process.pid}`, [
    { resource: 'academic_years', canRead: true, canCreate: true, canUpdate: true, canDelete: true },
    { resource: 'courses', canRead: true, canCreate: true, canUpdate: true, canDelete: true },
    { resource: 'users', canRead: true, canCreate: true, canUpdate: true, canDelete: true },
  ]);
  deniedRole = await createRole(`${TEST_ROLE_PREFIX}denied_${process.pid}`, []);

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/academic-years', academicYearRouter);
  app.use('/api/courses', courseRouter);
  app.use('/api/quarters', quarterRouter);
  app.use('/api/course-academic-years', courseAcademicYearRouter);
  app.use('/api/users', userRouter);
  app.use(errorMiddleware);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await cleanup();
  await cleanupRoles();
  await new Promise<void>((r) => server.close(() => r()));
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(cleanup);

test('only a superadmin deletes academic years and courses', async (t) => {
  await t.test('an admin whose role grants the delete is refused the academic year', async () => {
    const fx = await createFixture();
    const res = await send('DELETE', `/api/academic-years/${fx.yearId}`, {
      token: fx.admin.token, institutionId: fx.institutionId,
    });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.deepEqual(res.body, { error: YEAR_ONLY });
    assert.equal(await deletedAt('academic_years', fx.yearId), null, 'the year is still there');
  });

  await t.test('an admin whose role grants the delete is refused the course', async () => {
    const fx = await createFixture();
    const res = await send('DELETE', `/api/courses/${fx.courseId}`, {
      token: fx.admin.token, institutionId: fx.institutionId,
    });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.deepEqual(res.body, { error: COURSE_ONLY });
    assert.equal(await deletedAt('courses', fx.courseId), null, 'the course is still there');
  });

  await t.test('an admin is refused an unknown academic year', async () => {
    const fx = await createFixture();
    const res = await send('DELETE', '/api/academic-years/999999999', {
      token: fx.admin.token, institutionId: fx.institutionId,
    });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.deepEqual(res.body, { error: YEAR_ONLY });
  });

  await t.test('an admin is refused an unknown course', async () => {
    const fx = await createFixture();
    const res = await send('DELETE', '/api/courses/999999999', {
      token: fx.admin.token, institutionId: fx.institutionId,
    });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.deepEqual(res.body, { error: COURSE_ONLY });
  });

  await t.test('the superadmin deletes an empty academic year and an empty course', async () => {
    const fx = await createFixture();
    const year = await ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
    assert.equal(year.status, 204, JSON.stringify(year.body));
    const course = await ownerRequest('DELETE', `/api/courses/${fx.courseId}`, fx);
    assert.equal(course.status, 204, JSON.stringify(course.body));
  });
});

type Owner = 'academicYear' | 'course';

type RelatedCase = {
  name: string;
  owner: Owner;
  arrange: (fx: Fixture) => Promise<number>;
  kinds: string;
};

const RELATED_CASES: RelatedCase[] = [
  {
    name: 'the year has a live enrollment with no records',
    owner: 'academicYear',
    kinds: 'matrículas',
    arrange: async (fx) => { await addEnrollment(fx, fx.yearId, fx.courseId); return fx.yearId; },
  },
  {
    name: 'the year has a live enrollment with an absence',
    owner: 'academicYear',
    kinds: 'matrículas',
    arrange: async (fx) => {
      const id = await addEnrollment(fx, fx.yearId, fx.courseId);
      await addAbsence(fx, id);
      return fx.yearId;
    },
  },
  {
    name: 'the year has a live enrollment with an active withdrawal',
    owner: 'academicYear',
    kinds: 'matrículas',
    arrange: async (fx) => {
      const id = await addEnrollment(fx, fx.yearId, fx.courseId);
      await addWithdrawal(fx, id);
      return fx.yearId;
    },
  },
  {
    name: 'the year has a live quarter with only a start date',
    owner: 'academicYear',
    kinds: 'trimestres',
    arrange: async (fx) => {
      await addQuarter(fx, fx.yearId, { startDate: '2026-03-01' });
      return fx.yearId;
    },
  },
  {
    name: 'the year has its three quarters and one of them was given an end date',
    owner: 'academicYear',
    kinds: 'trimestres',
    arrange: async (fx) => {
      const yearId = await createYearWithQuarters(fx);
      await AppDataSource.query(
        `UPDATE quarters SET end_date = '2026-06-30' WHERE academic_year_id = $1 AND sequence_number = 1`,
        [yearId],
      );
      return yearId;
    },
  },
  {
    name: 'the year has an inactive quarter with a description',
    owner: 'academicYear',
    kinds: 'trimestres',
    arrange: async (fx) => {
      await addQuarter(fx, fx.yearId, { description: 'Feriados', isActive: false });
      return fx.yearId;
    },
  },
  {
    name: 'the year has a live course-year link',
    owner: 'academicYear',
    kinds: 'asignaciones curso-año',
    arrange: async (fx) => { await addLink(fx, fx.courseId, fx.yearId); return fx.yearId; },
  },
  {
    name: 'the year has the course assignment of a live user',
    owner: 'academicYear',
    kinds: 'asignaciones de usuarios',
    arrange: async (fx) => {
      await addAssignment(fx, fx.admin.id, fx.courseId, fx.yearId);
      return fx.yearId;
    },
  },
  {
    name: 'the year has every kind of related data',
    owner: 'academicYear',
    kinds: 'matrículas, trimestres, asignaciones curso-año, asignaciones de usuarios',
    arrange: async (fx) => {
      await addEnrollment(fx, fx.yearId, fx.courseId);
      await addQuarter(fx, fx.yearId, { startDate: '2026-03-01', endDate: '2026-06-30' });
      await addLink(fx, fx.courseId, fx.yearId);
      await addAssignment(fx, fx.admin.id, fx.courseId, fx.yearId);
      return fx.yearId;
    },
  },
  {
    name: 'the year has a live enrollment and its three untouched quarters',
    owner: 'academicYear',
    kinds: 'matrículas',
    arrange: async (fx) => {
      const yearId = await createYearWithQuarters(fx);
      await addEnrollment(fx, yearId, fx.courseId);
      return yearId;
    },
  },
  {
    name: 'the course has a live enrollment with no records',
    owner: 'course',
    kinds: 'matrículas',
    arrange: async (fx) => { await addEnrollment(fx, fx.yearId, fx.courseId); return fx.courseId; },
  },
  {
    name: 'the course has a live enrollment with an absence',
    owner: 'course',
    kinds: 'matrículas',
    arrange: async (fx) => {
      const id = await addEnrollment(fx, fx.yearId, fx.courseId);
      await addAbsence(fx, id);
      return fx.courseId;
    },
  },
  {
    name: 'the course has a live enrollment with an active withdrawal',
    owner: 'course',
    kinds: 'matrículas',
    arrange: async (fx) => {
      const id = await addEnrollment(fx, fx.yearId, fx.courseId);
      await addWithdrawal(fx, id);
      return fx.courseId;
    },
  },
  {
    name: 'the course has an inactive course-year link',
    owner: 'course',
    kinds: 'asignaciones curso-año',
    arrange: async (fx) => { await addLink(fx, fx.courseId, fx.yearId, false); return fx.courseId; },
  },
  {
    name: 'the course has the course assignment of a live user',
    owner: 'course',
    kinds: 'asignaciones de usuarios',
    arrange: async (fx) => {
      await addAssignment(fx, fx.admin.id, fx.courseId, fx.yearId);
      return fx.courseId;
    },
  },
  {
    name: 'the course has every kind of related data',
    owner: 'course',
    kinds: 'matrículas, asignaciones curso-año, asignaciones de usuarios',
    arrange: async (fx) => {
      await addEnrollment(fx, fx.yearId, fx.courseId);
      await addLink(fx, fx.courseId, fx.yearId);
      await addAssignment(fx, fx.admin.id, fx.courseId, fx.yearId);
      return fx.courseId;
    },
  },
];

test('an academic year or a course with related data is not deleted', async (t) => {
  for (const c of RELATED_CASES) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      const ownerId = await c.arrange(fx);
      const before = await snapshot(fx);

      const url = c.owner === 'academicYear'
        ? `/api/academic-years/${ownerId}`
        : `/api/courses/${ownerId}`;
      const res = await ownerRequest('DELETE', url, fx);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      const subject = c.owner === 'academicYear' ? 'El año lectivo' : 'El curso';
      assert.equal(
        res.body.error,
        `${subject} tiene datos relacionados (${c.kinds}): no se puede borrar`,
      );

      const after = await snapshot(fx);
      assert.deepEqual(after, before, 'nothing changed');
      const table = c.owner === 'academicYear' ? 'academic_years' : 'courses';
      assert.equal(await deletedAt(table, ownerId), null, 'the owner is still there');
    });
  }
});

test('an academic year or a course without related data is deleted with only its untouched quarters', async (t) => {
  await t.test('an academic year with nothing points at it', async () => {
    const fx = await createFixture();
    const res = await ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('academic_years', fx.yearId), null);
    assert.equal(await isActiveOf('academic_years', fx.yearId), false);
  });

  await t.test('a course with nothing points at it', async () => {
    const fx = await createFixture();
    const res = await ownerRequest('DELETE', `/api/courses/${fx.courseId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('courses', fx.courseId), null);
    assert.equal(await isActiveOf('courses', fx.courseId), false);
  });

  await t.test('the academic year with only deleted rows pointing at it', async () => {
    const fx = await createFixture();
    const enrollmentId = await addEnrollment(fx, fx.yearId, fx.courseId);
    const quarterId = await addQuarter(fx, fx.yearId, { startDate: '2026-03-01' });
    const linkId = await addLink(fx, fx.courseId, fx.yearId);
    await AppDataSource.query(`UPDATE enrollments SET deleted_at = now() WHERE id = $1`, [enrollmentId]);
    await AppDataSource.query(`UPDATE quarters SET deleted_at = now() WHERE id = $1`, [quarterId]);
    await AppDataSource.query(`UPDATE course_academic_years SET deleted_at = now() WHERE id = $1`, [linkId]);
    const before = await snapshot(fx);

    const res = await ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('academic_years', fx.yearId), null);

    const after = await snapshot(fx);
    assert.deepEqual(after.enrollments, before.enrollments, 'the deleted enrollment is untouched');
    assert.deepEqual(after.quarters, before.quarters, 'the deleted quarter is untouched');
    assert.deepEqual(after.links, before.links, 'the deleted link is untouched');
    assert.deepEqual(after.events, [], 'no event was recorded');
  });

  await t.test('the course with only deleted rows pointing at it', async () => {
    const fx = await createFixture();
    const enrollmentId = await addEnrollment(fx, fx.yearId, fx.courseId);
    const linkId = await addLink(fx, fx.courseId, fx.yearId);
    await AppDataSource.query(`UPDATE enrollments SET deleted_at = now() WHERE id = $1`, [enrollmentId]);
    await AppDataSource.query(`UPDATE course_academic_years SET deleted_at = now() WHERE id = $1`, [linkId]);
    const before = await snapshot(fx);

    const res = await ownerRequest('DELETE', `/api/courses/${fx.courseId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('courses', fx.courseId), null);

    const after = await snapshot(fx);
    assert.deepEqual(after.enrollments, before.enrollments, 'the deleted enrollment is untouched');
    assert.deepEqual(after.links, before.links, 'the deleted link is untouched');
    assert.deepEqual(after.events, [], 'no event was recorded');
  });

  await t.test('the academic year with only the assignment of a deleted user', async () => {
    const fx = await createFixture();
    await addAssignment(fx, fx.admin.id, fx.courseId, fx.yearId);
    await AppDataSource.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [fx.admin.id]);
    const before = await snapshot(fx);

    const res = await ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('academic_years', fx.yearId), null);
    const after = await snapshot(fx);
    assert.deepEqual(after.assignments, before.assignments, 'the assignment is untouched');
  });

  await t.test('the course with only the assignment of a deleted user', async () => {
    const fx = await createFixture();
    await addAssignment(fx, fx.admin.id, fx.courseId, fx.yearId);
    await AppDataSource.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [fx.admin.id]);
    const before = await snapshot(fx);

    const res = await ownerRequest('DELETE', `/api/courses/${fx.courseId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('courses', fx.courseId), null);
    const after = await snapshot(fx);
    assert.deepEqual(after.assignments, before.assignments, 'the assignment is untouched');
  });

  await t.test('the academic year with only a voice and a photo absence log', async () => {
    const fx = await createFixture();
    await AppDataSource.query(
      `INSERT INTO voice_absence_logs (job_id, institution_id, academic_year_id, status) VALUES ($1, $2, $3, 'completed')`,
      [uniqueName('job_'), fx.institutionId, fx.yearId],
    );
    await AppDataSource.query(
      `INSERT INTO photo_absence_logs (job_id, institution_id, academic_year_id, status) VALUES ($1, $2, $3, 'completed')`,
      [uniqueName('job_'), fx.institutionId, fx.yearId],
    );

    const res = await ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('academic_years', fx.yearId), null);
  });

  await t.test('the course with only a voice and a photo absence log', async () => {
    const fx = await createFixture();
    await AppDataSource.query(
      `INSERT INTO voice_absence_logs (job_id, institution_id, course_id, status) VALUES ($1, $2, $3, 'completed')`,
      [uniqueName('job_'), fx.institutionId, fx.courseId],
    );
    await AppDataSource.query(
      `INSERT INTO photo_absence_logs (job_id, institution_id, course_id, status) VALUES ($1, $2, $3, 'completed')`,
      [uniqueName('job_'), fx.institutionId, fx.courseId],
    );

    const res = await ownerRequest('DELETE', `/api/courses/${fx.courseId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('courses', fx.courseId), null);
  });

  await t.test('the academic year takes its three untouched quarters with it', async () => {
    const fx = await createFixture();
    const yearId = await createYearWithQuarters(fx);
    const before = await quartersOf(fx);
    assert.equal(before.length, 3);

    const res = await ownerRequest('DELETE', `/api/academic-years/${yearId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('academic_years', yearId), null);

    const after = await quartersOf(fx);
    for (const q of after) {
      assert.notEqual(q.deleted_at, null, `the quarter ${q.id} is deleted`);
      assert.equal(q.is_active, false, `the quarter ${q.id} is inactive`);
    }
    assert.deepEqual(after.map((q) => q.id), before.map((q) => q.id));
  });

  await t.test('the academic year takes a renamed and inactive quarter with it', async () => {
    const fx = await createFixture();
    const quarterId = await addQuarter(fx, fx.yearId, { name: 'Bimestre A', isActive: false, description: '   ' });

    const res = await ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('academic_years', fx.yearId), null);
    assert.notEqual(await deletedAt('quarters', quarterId), null, 'the quarter is deleted');
  });

  await t.test('the academic year takes its live quarter and leaves the deleted one', async () => {
    const fx = await createFixture();
    const liveId = await addQuarter(fx, fx.yearId, { name: 'Bimestre A', sequence: 1 });
    const deletedId = await addQuarter(fx, fx.yearId, { name: 'Bimestre B', sequence: 2, startDate: '2026-03-01' });
    await AppDataSource.query(`UPDATE quarters SET deleted_at = now() WHERE id = $1`, [deletedId]);
    const deletedAtBefore = await deletedAt('quarters', deletedId);

    const res = await ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('academic_years', fx.yearId), null);
    assert.notEqual(await deletedAt('quarters', liveId), null, 'the live quarter is deleted');
    assert.equal(await deletedAt('quarters', deletedId), deletedAtBefore, 'the deleted quarter is untouched');
  });

  await t.test('the academic year and its quarter are deleted together or not at all', async () => {
    const fx = await createFixture();
    const quarterId = await addQuarter(fx, fx.yearId, { name: 'Bimestre A' });
    const trigger = `aycd_fail_update_${process.pid}`;
    await AppDataSource.query(
      `CREATE OR REPLACE FUNCTION ${trigger}() RETURNS trigger AS $$
       BEGIN
         IF OLD.id = ${fx.yearId} THEN
           RAISE EXCEPTION 'fallo de prueba';
         END IF;
         RETURN NEW;
       END;
       $$ LANGUAGE plpgsql`,
    );
    await AppDataSource.query(
      `CREATE TRIGGER ${trigger} BEFORE UPDATE ON academic_years FOR EACH ROW EXECUTE FUNCTION ${trigger}()`,
    );
    try {
      const res = await ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
      assert.ok(res.status >= 400, `the delete fails (${res.status})`);
      assert.equal(await deletedAt('academic_years', fx.yearId), null, 'the year is still there');
      assert.equal(await deletedAt('quarters', quarterId), null, 'the quarter is still there');
    } finally {
      await AppDataSource.query(`DROP TRIGGER IF EXISTS ${trigger} ON academic_years`);
      await AppDataSource.query(`DROP FUNCTION IF EXISTS ${trigger}()`);
    }
  });
});

test('writers of related data reject a deleted or being-deleted owner', async (t) => {
  await t.test('the course-year link of a deleted course is refused', async () => {
    const fx = await createFixture();
    await AppDataSource.query(`UPDATE courses SET deleted_at = now() WHERE id = $1`, [fx.courseId]);

    const res = await ownerRequest('POST', '/api/course-academic-years', fx, {
      courseId: fx.courseId, academicYearId: fx.yearId,
    });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Curso no encontrado');
    const rows = await AppDataSource.query(
      `SELECT id FROM course_academic_years WHERE course_id = $1`, [fx.courseId],
    );
    assert.deepEqual(rows, [], 'no link was written');
  });

  await t.test('the course-year link of a deleted academic year is refused', async () => {
    const fx = await createFixture();
    await AppDataSource.query(`UPDATE academic_years SET deleted_at = now() WHERE id = $1`, [fx.yearId]);

    const res = await ownerRequest('POST', '/api/course-academic-years', fx, {
      courseId: fx.courseId, academicYearId: fx.yearId,
    });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Año lectivo no encontrado');
    const rows = await AppDataSource.query(
      `SELECT id FROM course_academic_years WHERE academic_year_id = $1`, [fx.yearId],
    );
    assert.deepEqual(rows, [], 'no link was written');
  });

  await t.test('the course assignment of a deleted course is refused', async () => {
    const fx = await createFixture();
    await addAssignment(fx, fx.admin.id, fx.courseId, fx.yearId);
    await AppDataSource.query(`UPDATE courses SET deleted_at = now() WHERE id = $1`, [fx.courseId]);
    const before = await AppDataSource.query(
      `SELECT id, user_id, course_id, academic_year_id FROM user_courses WHERE user_id = $1 ORDER BY id`,
      [fx.admin.id],
    );

    const res = await ownerRequest('PUT', `/api/users/${fx.admin.id}/courses`, fx, {
      academicYearId: fx.yearId, courseIds: [fx.courseId],
    });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Uno o más cursos no encontrados');
    const after = await AppDataSource.query(
      `SELECT id, user_id, course_id, academic_year_id FROM user_courses WHERE user_id = $1 ORDER BY id`,
      [fx.admin.id],
    );
    assert.deepEqual(after, before, 'the previous assignments are unchanged');
  });

  await t.test('the course assignment of a deleted academic year is refused', async () => {
    const fx = await createFixture();
    await addAssignment(fx, fx.admin.id, fx.courseId, fx.yearId);
    await AppDataSource.query(`UPDATE academic_years SET deleted_at = now() WHERE id = $1`, [fx.yearId]);
    const before = await AppDataSource.query(
      `SELECT id, user_id, course_id, academic_year_id FROM user_courses WHERE user_id = $1 ORDER BY id`,
      [fx.admin.id],
    );

    const res = await ownerRequest('PUT', `/api/users/${fx.admin.id}/courses`, fx, {
      academicYearId: fx.yearId, courseIds: [fx.courseId],
    });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Año lectivo no encontrado');
    const after = await AppDataSource.query(
      `SELECT id, user_id, course_id, academic_year_id FROM user_courses WHERE user_id = $1 ORDER BY id`,
      [fx.admin.id],
    );
    assert.deepEqual(after, before, 'the previous assignments are unchanged');
  });

  await t.test('the quarter of a deleted academic year is refused', async () => {
    const fx = await createFixture();
    const hold = `SELECT 1 FROM academic_years WHERE id = $1 FOR UPDATE`;
    const [deleted, created] = await inOrder(
      hold, [fx.yearId],
      '%from academic_years%for update%',
      '%from academic_years%for share%',
      () => ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx),
      () => ownerRequest('POST', '/api/quarters', fx, {
        name: 'Bimestre A', startDate: '2026-03-01', endDate: '2026-06-30',
      }),
    );
    assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
    assert.equal(created.status, 404, JSON.stringify(created.body));
    const rows = await AppDataSource.query(
      `SELECT id FROM quarters WHERE academic_year_id = $1`, [fx.yearId],
    );
    assert.deepEqual(rows, [], 'no quarter was written');
  });

  await t.test('the quarter written before the delete stops the delete', async () => {
    const fx = await createFixture();
    const hold = `SELECT 1 FROM academic_years WHERE id = $1 FOR UPDATE`;
    const [created, deleted] = await inOrder(
      hold, [fx.yearId],
      '%from academic_years%for share%',
      '%from academic_years%for update%',
      () => ownerRequest('POST', '/api/quarters', fx, {
        name: 'Bimestre A', startDate: '2026-03-01', endDate: '2026-06-30',
      }),
      () => ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx),
    );
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(deleted.status, 409, JSON.stringify(deleted.body));
    assert.equal(
      deleted.body.error,
      'El año lectivo tiene datos relacionados (trimestres): no se puede borrar',
    );
  });

  await t.test('the course-year link written before the delete stops the delete', async () => {
    const fx = await createFixture();
    const hold = `SELECT 1 FROM courses WHERE id = $1 FOR UPDATE`;
    const [created, deleted] = await inOrder(
      hold, [fx.courseId],
      '%from courses%for share%',
      '%from courses%for update%',
      () => ownerRequest('POST', '/api/course-academic-years', fx, {
        courseId: fx.courseId, academicYearId: fx.yearId,
      }),
      () => ownerRequest('DELETE', `/api/courses/${fx.courseId}`, fx),
    );
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(deleted.status, 409, JSON.stringify(deleted.body));
    assert.equal(
      deleted.body.error,
      'El curso tiene datos relacionados (asignaciones curso-año): no se puede borrar',
    );
  });

  await t.test('the course assignment written before the delete stops the delete', async () => {
    const fx = await createFixture();
    const hold = `SELECT 1 FROM courses WHERE id = $1 FOR UPDATE`;
    const [assigned, deleted] = await inOrder(
      hold, [fx.courseId],
      '%from courses%for share%',
      '%from courses%for update%',
      () => ownerRequest('PUT', `/api/users/${fx.admin.id}/courses`, fx, {
        academicYearId: fx.yearId, courseIds: [fx.courseId],
      }),
      () => ownerRequest('DELETE', `/api/courses/${fx.courseId}`, fx),
    );
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    assert.equal(deleted.status, 409, JSON.stringify(deleted.body));
    assert.equal(
      deleted.body.error,
      'El curso tiene datos relacionados (asignaciones de usuarios): no se puede borrar',
    );
  });
});

test('a quarter edited during an academic year delete is never lost or left live', async (t) => {
  await t.test('the edit commits first: the delete answers 409', async () => {
    const fx = await createFixture();
    const quarterId = await addQuarter(fx, fx.yearId, { name: 'Bimestre A' });

    const res = await withHolder(
      `UPDATE quarters SET start_date = '2026-03-01' WHERE id = $1`,
      [quarterId],
      async (release) => {
        const deleted = ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
        deleted.catch(() => {});
        await waitForLockWaits('%from quarters%for update%', 1);
        await release('commit');
        return deleted;
      },
    );

    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(
      res.body.error,
      'El año lectivo tiene datos relacionados (trimestres): no se puede borrar',
    );
    assert.equal(await deletedAt('academic_years', fx.yearId), null, 'the year is still there');
    assert.equal(await deletedAt('quarters', quarterId), null, 'the quarter is still there');
    const [q] = await AppDataSource.query(`SELECT start_date::text AS start_date FROM quarters WHERE id = $1`, [quarterId]);
    assert.equal(q.start_date, '2026-03-01', 'the edit is kept');
  });

  await t.test('the edit rolls back: the delete answers 204', async () => {
    const fx = await createFixture();
    const quarterId = await addQuarter(fx, fx.yearId, { name: 'Bimestre A' });

    const res = await withHolder(
      `UPDATE quarters SET description = 'feriados' WHERE id = $1`,
      [quarterId],
      async (release) => {
        const deleted = ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
        deleted.catch(() => {});
        await waitForLockWaits('%from quarters%for update%', 1);
        await release('rollback');
        return deleted;
      },
    );

    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.notEqual(await deletedAt('academic_years', fx.yearId), null, 'the year is deleted');
    assert.notEqual(await deletedAt('quarters', quarterId), null, 'the quarter is deleted');
  });

  await t.test('the edit arrives behind the delete: no live quarter is left', async () => {
    const fx = await createFixture();
    const quarterId = await addQuarter(fx, fx.yearId, { name: 'Bimestre A' });
    const hold = `SELECT 1 FROM quarters WHERE id = $1 FOR UPDATE`;

    const [deleted, edited] = await inOrder(
      hold, [quarterId],
      '%from quarters%for update%',
      '%update%quarters%',
      () => ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx),
      () => ownerRequest('PUT', `/api/quarters/${quarterId}`, fx, {
        startDate: '2026-03-01', endDate: '2026-06-30',
      }),
    );

    assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
    assert.notEqual(await deletedAt('academic_years', fx.yearId), null, 'the year is deleted');
    assert.notEqual(await deletedAt('quarters', quarterId), null, 'the quarter is deleted');
    assert.ok(edited.status >= 200 && edited.status < 500, `the edit answers (${edited.status})`);
    const live = await AppDataSource.query(
      `SELECT id FROM quarters WHERE academic_year_id = $1 AND deleted_at IS NULL`,
      [fx.yearId],
    );
    assert.deepEqual(live, [], 'no live quarter points at the year');
  });
});

test('the other academic year, course and quarter routes keep their role permissions', async (t) => {
  await t.test('a role with the grant may write years, courses and quarters', async () => {
    const fx = await createFixture();
    const admin = { token: fx.admin.token, institutionId: fx.institutionId };

    const year = await send('POST', '/api/academic-years', { ...admin, body: { name: `A${++counter}` } });
    assert.equal(year.status, 201, JSON.stringify(year.body));

    const course = await send('POST', '/api/courses', { ...admin, body: { name: uniqueName('CURSO ') } });
    assert.equal(course.status, 201, JSON.stringify(course.body));

    const quarter = await send('POST', '/api/quarters', {
      ...admin, body: { name: 'Bimestre A', startDate: '2026-03-01', endDate: '2026-06-30' },
    });
    assert.equal(quarter.status, 201, JSON.stringify(quarter.body));

    const quarterId = (quarter.body as { id: number }).id;
    const removed = await send('DELETE', `/api/quarters/${quarterId}`, admin);
    assert.equal(removed.status, 204, JSON.stringify(removed.body));
  });

  await t.test('a role without the grant may not write years, courses or quarters', async () => {
    const fx = await createFixture();
    const deniedUser = await createTestUser({
      username: uniqueName(TEST_USER_PREFIX), roleName: deniedRole, institutionId: fx.institutionId,
    });
    const denied = { token: deniedUser.token, institutionId: fx.institutionId };

    const year = await send('POST', '/api/academic-years', { ...denied, body: { name: `A${++counter}` } });
    assert.equal(year.status, 403, JSON.stringify(year.body));

    const course = await send('POST', '/api/courses', { ...denied, body: { name: uniqueName('CURSO ') } });
    assert.equal(course.status, 403, JSON.stringify(course.body));

    const quarterId = await addQuarter(fx, fx.yearId, { name: 'Bimestre A' });
    const quarter = await send('DELETE', `/api/quarters/${quarterId}`, denied);
    assert.equal(quarter.status, 403, JSON.stringify(quarter.body));
    assert.equal(await deletedAt('quarters', quarterId), null, 'the quarter is still there');
  });
});

test('a superadmin deleting an unknown or deleted academic year or course gets 404', async (t) => {
  await t.test('an unknown academic year', async () => {
    const fx = await createFixture();
    const res = await ownerRequest('DELETE', '/api/academic-years/999999999', fx);
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Año lectivo no encontrado');
  });

  await t.test('an unknown course', async () => {
    const fx = await createFixture();
    const res = await ownerRequest('DELETE', '/api/courses/999999999', fx);
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Curso no encontrado');
  });

  await t.test('a deleted academic year', async () => {
    const fx = await createFixture();
    await AppDataSource.query(`UPDATE academic_years SET deleted_at = now() WHERE id = $1`, [fx.yearId]);
    const res = await ownerRequest('DELETE', `/api/academic-years/${fx.yearId}`, fx);
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Año lectivo no encontrado');
  });

  await t.test('a deleted course', async () => {
    const fx = await createFixture();
    await AppDataSource.query(`UPDATE courses SET deleted_at = now() WHERE id = $1`, [fx.courseId]);
    const res = await ownerRequest('DELETE', `/api/courses/${fx.courseId}`, fx);
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Curso no encontrado');
  });
});
