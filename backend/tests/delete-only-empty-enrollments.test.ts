import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import enrollmentRouter from '../src/controllers/enrollment.controller';
import studentRouter from '../src/controllers/student.controller';
import courseRouter from '../src/controllers/course.controller';
import academicYearRouter from '../src/controllers/academic-year.controller';
import studentWithdrawalRouter from '../src/controllers/student-withdrawal.controller';
import importRouter from '../src/controllers/import.controller';
import * as XLSX from 'xlsx';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_doee_inst_';
const TEST_USER_PREFIX = 'testuser_doee_';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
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
    AppDataSource.query(`DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await byInstitution('citations');
  await byInstitution('justifications');
  await byInstitution('absences');
  await byInstitution('student_withdrawals');
  await byInstitution('withdrawal_reasons');
  await byInstitution('enrollments');
  await byInstitution('guardians');
  await byInstitution('students');
  await byInstitution('quarters');
  await byInstitution('academic_years');
  await byInstitution('courses');
  await AppDataSource.query(
    `DELETE FROM user_modules WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

interface Fixture {
  token: string;
  userId: number;
  institutionId: number;
  courseId: number;
  otherCourseId: number;
  yearId: number;
  studentId: number;
  guardianId: number;
  // Two enrollments of the student, in the same year, one per course.
  enrollmentId: number;
  otherEnrollmentId: number;
}

async function createFixture(opts: { withEnrollments?: boolean } = {}): Promise<Fixture> {
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
  const course = () => insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_doee_course_'), institutionId],
  );
  const courseId = await course();
  const otherCourseId = await course();
  const yearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
    [`Y${++counter}`, institutionId],
  );
  const studentId = await insertRow(
    `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('ALUMNO '), institutionId],
  );
  const guardianId = await insertRow(
    `INSERT INTO guardians (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('TUTOR '), institutionId],
  );
  const enrollment = (c: number) => insertRow(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, guardian_id, is_active)
     VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
    [studentId, c, yearId, institutionId, guardianId],
  );
  // A fixture without enrollments is used by the races whose owner must be
  // deletable: an enrollment is related data of its course and year.
  const withEnrollments = opts.withEnrollments ?? true;
  const enrollmentId = withEnrollments ? await enrollment(courseId) : 0;
  const otherEnrollmentId = withEnrollments ? await enrollment(otherCourseId) : 0;
  const { token, id: userId } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });
  return {
    token, userId, institutionId, courseId, otherCourseId, yearId, studentId, guardianId,
    enrollmentId, otherEnrollmentId,
  };
}

async function withdrawalReason(institutionId: number): Promise<number> {
  return insertRow(
    `INSERT INTO withdrawal_reasons (institution_id, name) VALUES ($1, $2) RETURNING id`,
    [institutionId, uniqueName('Motivo ')],
  );
}

// One record of each kind that keeps an enrollment from being deleted.
const recordKinds: Array<{ name: string; add: (fx: Fixture, enrollmentId: number) => Promise<unknown> }> = [
  {
    name: 'an absence',
    add: (fx, id) => AppDataSource.query(
      `INSERT INTO absences (institution_id, enrollment_id, date, type) VALUES ($1, $2, '2026-03-02', 'F')`,
      [fx.institutionId, id],
    ),
  },
  {
    name: 'a tardy',
    add: (fx, id) => AppDataSource.query(
      `INSERT INTO absences (institution_id, enrollment_id, date, type) VALUES ($1, $2, '2026-03-02', 'AT')`,
      [fx.institutionId, id],
    ),
  },
  {
    name: 'a justification',
    add: (fx, id) => AppDataSource.query(
      `INSERT INTO justifications (institution_id, enrollment_id, reason) VALUES ($1, $2, 'Cita médica')`,
      [fx.institutionId, id],
    ),
  },
  {
    name: 'a citation',
    add: (fx, id) => AppDataSource.query(
      `INSERT INTO citations (institution_id, enrollment_id, guardian_id, date, time, status, is_active)
       VALUES ($1, $2, $3, '2026-03-05', '07:55', 'pending', true)`,
      [fx.institutionId, id, fx.guardianId],
    ),
  },
  {
    name: 'an active withdrawal',
    add: async (fx, id) => AppDataSource.query(
      `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date)
       VALUES ($1, $2, $3, '2026-07-15')`,
      [fx.institutionId, id, await withdrawalReason(fx.institutionId)],
    ),
  },
  {
    name: 'a reverted withdrawal',
    add: async (fx, id) => AppDataSource.query(
      `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date, reverted_at)
       VALUES ($1, $2, $3, '2026-07-15', now())`,
      [fx.institutionId, id, await withdrawalReason(fx.institutionId)],
    ),
  },
];

async function send(method: string, url: string, fx: Fixture, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${fx.token}`,
      'X-Institution-Id': String(fx.institutionId),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function eventsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT event_type, entity_id, actor_user_id FROM domain_events WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function deletedEnrollments(fx: Fixture): Promise<number[]> {
  const rows = await AppDataSource.query(
    `SELECT id FROM enrollments WHERE id = ANY($1) AND deleted_at IS NOT NULL ORDER BY id`,
    [[fx.enrollmentId, fx.otherEnrollmentId]],
  );
  return rows.map((r: any) => Number(r.id));
}

// The deletes of a student, a course and an academic year of the fixture;
// `enrollments` are the ones each one covers. A course and an academic year
// keep their enrollments as related data, so their delete is refused; only
// the student delete takes its empty enrollments with it.
const owners: Array<{ name: string; table: string; id: (fx: Fixture) => number; url: (fx: Fixture) => string; enrollments: (fx: Fixture) => number[]; relatedMessage?: string }> = [
  {
    name: 'a student',
    table: 'students',
    id: (fx) => fx.studentId,
    url: (fx) => `/api/students/${fx.studentId}`,
    enrollments: (fx) => [fx.enrollmentId, fx.otherEnrollmentId],
  },
  {
    name: 'a course',
    table: 'courses',
    id: (fx) => fx.courseId,
    url: (fx) => `/api/courses/${fx.courseId}`,
    enrollments: (fx) => [fx.enrollmentId],
    relatedMessage: 'El curso tiene datos relacionados (matrículas): no se puede borrar',
  },
  {
    name: 'an academic year',
    table: 'academic_years',
    id: (fx) => fx.yearId,
    url: (fx) => `/api/academic-years/${fx.yearId}`,
    enrollments: (fx) => [fx.enrollmentId, fx.otherEnrollmentId],
    relatedMessage: 'El año lectivo tiene datos relacionados (matrículas): no se puede borrar',
  },
];

async function ownerDeletedAt(table: string, id: number): Promise<Date | null> {
  const [row] = await AppDataSource.query(`SELECT deleted_at FROM ${table} WHERE id = $1`, [id]);
  return row.deleted_at;
}

// The backend pids of the statements matching the pattern that wait on a
// lock, in the order they started, once there are `count` of them.
async function waitForLockWaits(pattern: string, count: number): Promise<number[]> {
  for (let i = 0; i < 200; i++) {
    const rows = await AppDataSource.query(
      `SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1
        ORDER BY query_start`,
      [pattern],
    );
    if (rows.length >= count) return rows.map((r: any) => Number(r.pid));
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`fewer than ${count} statements matching ${pattern} ever waited on a lock`);
}

before(async () => {
  await AppDataSource.initialize();
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/enrollments', enrollmentRouter);
  app.use('/api/students', studentRouter);
  app.use('/api/courses', courseRouter);
  app.use('/api/academic-years', academicYearRouter);
  app.use('/api/student-withdrawals', studentWithdrawalRouter);
  app.use('/api/import', importRouter);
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

test('an enrollment with records cannot be deleted', async (t) => {
  for (const kind of recordKinds) {
    await t.test(`an enrollment with ${kind.name}`, async () => {
      const fx = await createFixture();
      await kind.add(fx, fx.enrollmentId);

      const res = await send('DELETE', `/api/enrollments/${fx.enrollmentId}`, fx);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      if (kind.name === 'an active withdrawal') {
        assert.equal(res.body.error, 'La matrícula está retirada', 'a withdrawn enrollment keeps its answer');
      } else {
        assert.match(res.body.error, /use Retirar/, 'the answer points to the withdrawal instead');
      }
      assert.deepEqual(await deletedEnrollments(fx), [], 'nothing was deleted');
      assert.deepEqual(await eventsOf(fx.institutionId), [], 'no event was recorded');
    });
  }
});

test('an enrollment whose records are all deleted is empty and can be deleted', async () => {
  const fx = await createFixture();
  // An absence, a justification and a citation (a tardy would share the
  // absence's date), all deleted afterwards.
  for (const kind of [recordKinds[0], recordKinds[2], recordKinds[3]]) await kind.add(fx, fx.enrollmentId);
  for (const table of ['absences', 'justifications', 'citations']) {
    await AppDataSource.query(`UPDATE ${table} SET deleted_at = now() WHERE enrollment_id = $1`, [fx.enrollmentId]);
  }

  const res = await send('DELETE', `/api/enrollments/${fx.enrollmentId}`, fx);
  assert.equal(res.status, 204, JSON.stringify(res.body));
  assert.deepEqual(await deletedEnrollments(fx), [fx.enrollmentId]);
  const events = await eventsOf(fx.institutionId);
  assert.deepEqual(events.map((e) => [e.event_type, Number(e.entity_id)]), [['EnrollmentDeleted', fx.enrollmentId]]);
});

test('a student, a course or an academic year with an enrollment with records cannot be deleted', async (t) => {
  for (const owner of owners) {
    for (const kind of recordKinds) {
      await t.test(`${owner.name} with ${kind.name}`, async () => {
        const fx = await createFixture();
        // The records sit on the enrollment every owner covers; the other
        // enrollment of the owner is empty and is not deleted either.
        await kind.add(fx, fx.enrollmentId);

        const res = await send('DELETE', owner.url(fx), fx);
        assert.equal(res.status, 409, JSON.stringify(res.body));
        if (owner.relatedMessage) {
          assert.equal(res.body.error, owner.relatedMessage, 'the answer names the related data');
        } else {
          assert.match(res.body.error, /retire/i, 'the answer points to the withdrawal instead');
        }
        assert.equal(await ownerDeletedAt(owner.table, owner.id(fx)), null, `the ${owner.table} row is still there`);
        assert.deepEqual(await deletedEnrollments(fx), [], 'no enrollment was deleted');
        assert.deepEqual(await eventsOf(fx.institutionId), [], 'no event was recorded');
      });
    }
  }
});

test('a student whose enrollments are empty is deleted with one event per enrollment', async (t) => {
  for (const owner of owners.filter((o) => o.table === 'students')) {
    await t.test(owner.name, async () => {
      const fx = await createFixture();

      const res = await send('DELETE', owner.url(fx), fx);
      assert.equal(res.status, 204, JSON.stringify(res.body));
      assert.notEqual(await ownerDeletedAt(owner.table, owner.id(fx)), null, `the ${owner.table} row is deleted`);
      const expected = owner.enrollments(fx);
      assert.deepEqual(await deletedEnrollments(fx), expected);
      const events = await eventsOf(fx.institutionId);
      assert.deepEqual(
        events.map((e) => [e.event_type, Number(e.entity_id), Number(e.actor_user_id)]),
        expected.map((id) => ['EnrollmentDeleted', id, fx.userId]),
        'one event per deleted enrollment, naming the caller',
      );
    });
  }
});

test('a course or an academic year whose enrollments are empty is not deleted', async (t) => {
  for (const owner of owners.filter((o) => o.table !== 'students')) {
    await t.test(owner.name, async () => {
      const fx = await createFixture();

      const res = await send('DELETE', owner.url(fx), fx);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.error, owner.relatedMessage);
      assert.equal(await ownerDeletedAt(owner.table, owner.id(fx)), null, `the ${owner.table} row is still there`);
      assert.deepEqual(await deletedEnrollments(fx), [], 'no enrollment was deleted');
      assert.deepEqual(await eventsOf(fx.institutionId), [], 'no event was recorded');
    });
  }
});

// The student delete locks its own enrollments; the course delete does not
// lock them at all, so the two never wait for each other: the course delete
// sees the enrollment still live and refuses, and the student delete takes
// its empty enrollments with it.
test('a student delete and a course delete that share an enrollment do not deadlock', async () => {
  const fx = await createFixture();

  const holder = AppDataSource.createQueryRunner();
  await holder.connect();
  await holder.startTransaction();
  try {
    // The enrollment with the highest id is held, so the student delete
    // stops after locking the lower one.
    await holder.query(`SELECT 1 FROM enrollments WHERE id = $1 FOR UPDATE`, [fx.otherEnrollmentId]);

    const studentDelete = send('DELETE', `/api/students/${fx.studentId}`, fx);
    studentDelete.catch(() => {});
    await waitForLockWaits('%from enrollments%order by id for update%', 1);

    // The course delete does not wait for the enrollment the student delete
    // holds: it finds the enrollment live and refuses the delete.
    const courseDelete = await send('DELETE', `/api/courses/${fx.courseId}`, fx);
    assert.equal(courseDelete.status, 409, JSON.stringify(courseDelete.body));
    assert.equal(
      courseDelete.body.error,
      'El curso tiene datos relacionados (matrículas): no se puede borrar',
    );
    assert.equal(await ownerDeletedAt('courses', fx.courseId), null, 'the course is still there');

    await holder.commitTransaction();
    const studentRes = await studentDelete;
    assert.equal(studentRes.status, 204, JSON.stringify(studentRes.body));
    assert.deepEqual(
      await liveEnrollmentsUnderDeletedOwners(fx.institutionId),
      [],
      'no live enrollment is left under a deleted owner',
    );

    const events = await eventsOf(fx.institutionId);
    assert.deepEqual(
      events.map((e) => Number(e.entity_id)).sort((a, b) => a - b),
      [fx.enrollmentId, fx.otherEnrollmentId].sort((a, b) => a - b),
      'each enrollment of the student is deleted once',
    );
  } finally {
    if (holder.isTransactionActive) await holder.rollbackTransaction();
    await holder.release();
  }
});

type Response = { status: number; body: any };

// Runs two requests that lock the same row, in a fixed order: a holder takes
// the row FOR UPDATE, `first` is sent and waits on it, then `second` is sent
// and waits behind `first`. Releasing the holder lets `first` go and
// `second` only after `first` ends.
async function inOrder(
  holdSql: string, holdParams: unknown[], pattern: string,
  first: () => Promise<Response>, second: () => Promise<Response>,
): Promise<[Response, Response]> {
  const holder = AppDataSource.createQueryRunner();
  await holder.connect();
  await holder.startTransaction();
  try {
    await holder.query(holdSql, holdParams);
    const firstRes = first();
    firstRes.catch(() => {});
    const [firstPid] = await waitForLockWaits(pattern, 1);
    const secondRes = second();
    secondRes.catch(() => {});
    const pids = await waitForLockWaits(pattern, 2);
    const secondPid = pids.find((p) => p !== firstPid)!;
    const [{ blockers }] = await AppDataSource.query(`SELECT pg_blocking_pids($1) AS blockers`, [secondPid]);
    assert.ok(blockers.map(Number).includes(firstPid), 'the second request waits for the first one');
    await holder.commitTransaction();
    return [await firstRes, await secondRes];
  } finally {
    if (holder.isTransactionActive) await holder.rollbackTransaction();
    await holder.release();
  }
}

// Live enrollments of the institution whose student, course or academic
// year is deleted.
async function liveEnrollmentsUnderDeletedOwners(institutionId: number): Promise<number[]> {
  const rows = await AppDataSource.query(
    `SELECT e.id FROM enrollments e
       JOIN students s ON s.id = e.student_id
       JOIN courses c ON c.id = e.course_id
       JOIN academic_years ay ON ay.id = e.academic_year_id
      WHERE e.institution_id = $1 AND e.deleted_at IS NULL
        AND (s.deleted_at IS NOT NULL OR c.deleted_at IS NOT NULL OR ay.deleted_at IS NOT NULL)`,
    [institutionId],
  );
  return rows.map((r: any) => Number(r.id));
}

test('a withdrawal racing the delete of its enrollment never lands on a deleted enrollment', async (t) => {
  const withdraw = (fx: Fixture, reasonId: number) => send('POST', '/api/student-withdrawals', fx, {
    enrollmentId: fx.enrollmentId, reasonId, withdrawalDate: '2026-07-15',
  });
  const withdrawals = async (fx: Fixture) => AppDataSource.query(
    `SELECT id FROM student_withdrawals WHERE enrollment_id = $1`, [fx.enrollmentId],
  );
  const hold = `SELECT 1 FROM enrollments WHERE id = $1 FOR UPDATE`;
  const pattern = '%enrollments%for update%';

  await t.test('the delete first: the withdrawal answers 404', async () => {
    const fx = await createFixture();
    const reasonId = await withdrawalReason(fx.institutionId);
    const [deleted, withdrawn] = await inOrder(hold, [fx.enrollmentId], pattern,
      () => send('DELETE', `/api/enrollments/${fx.enrollmentId}`, fx),
      () => withdraw(fx, reasonId));
    assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
    assert.equal(withdrawn.status, 404, JSON.stringify(withdrawn.body));
    assert.equal(withdrawn.body.error, 'Enrollment not found');
    assert.deepEqual(await withdrawals(fx), [], 'no withdrawal on the deleted enrollment');
    assert.deepEqual(
      (await eventsOf(fx.institutionId)).map((e) => e.event_type), ['EnrollmentDeleted'],
      'only the delete left an event',
    );
  });

  await t.test('the withdrawal first: the delete answers 409', async () => {
    const fx = await createFixture();
    const reasonId = await withdrawalReason(fx.institutionId);
    const [withdrawn, deleted] = await inOrder(hold, [fx.enrollmentId], pattern,
      () => withdraw(fx, reasonId),
      () => send('DELETE', `/api/enrollments/${fx.enrollmentId}`, fx));
    assert.equal(withdrawn.status, 201, JSON.stringify(withdrawn.body));
    assert.equal(deleted.status, 409, JSON.stringify(deleted.body));
    assert.equal(deleted.body.error, 'La matrícula está retirada');
    assert.equal((await withdrawals(fx)).length, 1);
    assert.deepEqual(await deletedEnrollments(fx), [], 'the withdrawn enrollment is not deleted');
  });
});

test('an enrollment created while its student, course or academic year is deleted never stays alive under a deleted owner', async (t) => {
  const notFound: Record<string, string> = {
    students: 'Student not found', courses: 'Course not found', academic_years: 'Academic year not found',
  };
  for (const owner of owners) {
    // The new enrollment is of a student with no other one; the owner of the
    // race is a row with no enrollment of its own, so the delete can succeed
    // when it goes first.
    const setup = async () => {
      const fx = await createFixture();
      const newStudentId = await insertRow(
        `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
        [uniqueName('ALUMNO '), fx.institutionId],
      );
      let ownerId = owner.table === 'students' ? newStudentId : owner.id(fx);
      let courseId = fx.courseId;
      let academicYearId = fx.yearId;
      if (owner.table === 'courses') {
        ownerId = await insertRow(
          `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
          [uniqueName('__test_doee_course_'), fx.institutionId],
        );
        courseId = ownerId;
      } else if (owner.table === 'academic_years') {
        ownerId = await insertRow(
          `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
           VALUES ($1, $2, '2026-01-01', '2026-12-31', false) RETURNING id`,
          [`Y${++counter}`, fx.institutionId],
        );
        academicYearId = ownerId;
      }
      const url = owner.table === 'students'
        ? `/api/students/${newStudentId}`
        : owner.table === 'courses'
          ? `/api/courses/${ownerId}`
          : `/api/academic-years/${ownerId}`;
      const create = () => send('POST', '/api/enrollments', fx, {
        studentId: newStudentId, courseId, academicYearId,
      });
      return { fx, ownerId, url, create, hold: `SELECT 1 FROM ${owner.table} WHERE id = $1 FOR UPDATE` };
    };
    const pattern = `%from ${owner.table}%for %`;

    await t.test(`${owner.name}, the delete first: the creation answers 404`, async () => {
      const { fx, ownerId, url, create, hold } = await setup();
      const [deleted, created] = await inOrder(hold, [ownerId], pattern,
        () => send('DELETE', url, fx), create);
      assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
      assert.equal(created.status, 404, JSON.stringify(created.body));
      assert.equal(created.body.error, notFound[owner.table]);
      assert.notEqual(await ownerDeletedAt(owner.table, ownerId), null);
      assert.deepEqual(await liveEnrollmentsUnderDeletedOwners(fx.institutionId), []);
      assert.ok(
        !(await eventsOf(fx.institutionId)).some((e) => e.event_type === 'EnrollmentCreated'),
        'no creation event',
      );
    });

    await t.test(`${owner.name}, the creation first: the delete refuses the owner that now has the enrollment`, async () => {
      const { fx, ownerId, url, create, hold } = await setup();
      const [created, deleted] = await inOrder(hold, [ownerId], pattern,
        create, () => send('DELETE', url, fx));
      assert.equal(created.status, 201, JSON.stringify(created.body));
      if (owner.relatedMessage) {
        assert.equal(deleted.status, 409, JSON.stringify(deleted.body));
        assert.equal(deleted.body.error, owner.relatedMessage);
        assert.equal(await ownerDeletedAt(owner.table, ownerId), null, `the ${owner.table} row is still there`);
        const [row] = await AppDataSource.query(`SELECT deleted_at FROM enrollments WHERE id = $1`, [created.body.id]);
        assert.equal(row.deleted_at, null, 'the new enrollment is still live');
        assert.deepEqual(await liveEnrollmentsUnderDeletedOwners(fx.institutionId), []);
        const events = (await eventsOf(fx.institutionId)).filter((e) => Number(e.entity_id) === Number(created.body.id));
        assert.deepEqual(events.map((e) => e.event_type), ['EnrollmentCreated'], 'the creation is the only event');
      } else {
        assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
        assert.notEqual(await ownerDeletedAt(owner.table, ownerId), null);
        const [row] = await AppDataSource.query(`SELECT deleted_at FROM enrollments WHERE id = $1`, [created.body.id]);
        assert.notEqual(row.deleted_at, null, 'the new enrollment is deleted with its owner');
        assert.deepEqual(await liveEnrollmentsUnderDeletedOwners(fx.institutionId), []);
        const events = (await eventsOf(fx.institutionId)).filter((e) => Number(e.entity_id) === Number(created.body.id));
        assert.deepEqual(events.map((e) => e.event_type), ['EnrollmentCreated', 'EnrollmentDeleted']);
      }
    });
  }
});

// A roster workbook with one sheet for the course: the first row updates the
// fixture student's enrollment (a new phone), the second enrolls a new
// student, so the import writes an existing enrollment and inserts another.
async function importOverOwners(fx: Fixture): Promise<{ courseName: string; upload: () => Promise<Response> }> {
  const courseName = `R${process.pid % 1000}X${++counter}`;
  await AppDataSource.query(`UPDATE courses SET name = $1 WHERE id = $2`, [courseName, fx.courseId]);
  const [{ name: studentName }] = await AppDataSource.query(`SELECT name FROM students WHERE id = $1`, [fx.studentId]);
  const row = (n: string, name: string, phone: string) => [n, '', name, 'M', '04/05/2010', '', phone, '', '', ''];
  const aoa: any[][] = [
    ['COLEGIO'], ['LISTA'], [''], [''], [''],
    ['N°', 'CEDULA', 'APELLIDOS', 'SEXO', 'NACIMIENTO', 'REPRESENTANTE LEGAL',
      'TELEFONO ESTUDIANTE', 'CORREO ESTUDIANTE', 'TELEFONO REPRESENTANTE', 'CORREO REPRESENTANTE'],
    row('1', studentName, '0991111111'),
    row('2', uniqueName('NUEVO ALUMNO '), '0993333333'),
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), courseName);
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const upload = async (): Promise<Response> => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buffer)]), 'roster.xlsx');
    const res = await fetch(`${baseUrl}/api/import/roster`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fx.token}`, 'X-Institution-Id': String(fx.institutionId) },
      body: form,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return { courseName, upload };
}

test('a roster import racing the delete of its course or academic year neither deadlocks nor leaves an enrollment under a deleted owner', async (t) => {
  const cases = [
    { name: 'the course', table: 'courses', id: (fx: Fixture) => fx.courseId, url: (fx: Fixture) => `/api/courses/${fx.courseId}`, notFound: 'Course not found', relatedMessage: 'El curso tiene datos relacionados (matrículas): no se puede borrar' },
    { name: 'the academic year', table: 'academic_years', id: (fx: Fixture) => fx.yearId, url: (fx: Fixture) => `/api/academic-years/${fx.yearId}`, notFound: 'Academic year not found', relatedMessage: 'El año lectivo tiene datos relacionados (matrículas): no se puede borrar' },
  ];
  for (const owner of cases) {
    const hold = `SELECT 1 FROM ${owner.table} WHERE id = $1 FOR UPDATE`;
    const pattern = `%from ${owner.table}%for %`;

    await t.test(`${owner.name}, the delete first: the import reports the sheet and writes nothing`, async () => {
      const fx = await createFixture({ withEnrollments: false });
      const { upload } = await importOverOwners(fx);
      const [deleted, imported] = await inOrder(hold, [owner.id(fx)], pattern,
        () => send('DELETE', owner.url(fx), fx), upload);
      assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
      assert.equal(imported.status, 200, JSON.stringify(imported.body));
      assert.equal(imported.body.errors.length, 1, 'the sheet that found the owner gone is reported');
      assert.ok(String(imported.body.errors[0]).includes(owner.notFound),
        `the error names the owner that is gone (${imported.body.errors[0]})`);
      assert.equal(imported.body.coursesProcessed, 0, 'the rolled back sheet is not counted');
      assert.equal(imported.body.enrollmentsCreated, 0, 'the counters do not count the rolled back work');
      assert.notEqual(await ownerDeletedAt(owner.table, owner.id(fx)), null);
      assert.deepEqual(await liveEnrollmentsUnderDeletedOwners(fx.institutionId), []);
      const [{ count }] = await AppDataSource.query(
        `SELECT count(*)::int AS count FROM students WHERE institution_id = $1 AND name LIKE 'NUEVO ALUMNO %'`,
        [fx.institutionId],
      );
      assert.equal(count, 0, 'the sheet was rolled back as a whole');
      assert.ok(
        !(await eventsOf(fx.institutionId)).some((e) => e.event_type === 'EnrollmentCreated'),
        'no creation event',
      );
    });

    await t.test(`${owner.name}, the import first: the delete refuses the owner that now has the imported enrollments`, async () => {
      const fx = await createFixture({ withEnrollments: false });
      const { upload } = await importOverOwners(fx);
      const [imported, deleted] = await inOrder(hold, [owner.id(fx)], pattern,
        upload, () => send('DELETE', owner.url(fx), fx));
      assert.equal(imported.status, 200, JSON.stringify(imported.body));
      assert.deepEqual(imported.body.errors, []);
      assert.equal(imported.body.enrollmentsUpdated, 0, 'there was no enrollment to write');
      assert.equal(imported.body.enrollmentsCreated, 2, 'the sheet enrolled its two students');
      assert.equal(deleted.status, 409, JSON.stringify(deleted.body));
      assert.equal(deleted.body.error, owner.relatedMessage);
      assert.equal(await ownerDeletedAt(owner.table, owner.id(fx)), null, `the ${owner.table} row is still there`);
      assert.deepEqual(await deletedEnrollments(fx), [], 'no enrollment was deleted');
      const [{ live }] = await AppDataSource.query(
        `SELECT count(*)::int AS live FROM enrollments WHERE institution_id = $1 AND deleted_at IS NULL`,
        [fx.institutionId],
      );
      assert.equal(live, 2, 'the imported enrollments stay live');
      assert.deepEqual(await liveEnrollmentsUnderDeletedOwners(fx.institutionId), []);
    });
  }
});
