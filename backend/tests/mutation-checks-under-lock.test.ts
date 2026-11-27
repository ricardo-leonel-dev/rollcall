import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { QueryRunner } from 'typeorm';
import { AppDataSource } from '../src/data-source';
import citationRouter from '../src/controllers/citation.controller';
import absenceRouter from '../src/controllers/absence.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_mcul_inst_';
const TEST_USER_PREFIX = 'testuser_mcul_';

const CITATION_DATE = '2026-03-05';
const CITATION_TIME = '07:55';
const OTHER_DATE = '2026-03-06';
const OTHER_TIME = '09:00';
const OBSERVATIONS = 'Llegó tarde';
const ABSENCE_DATE = '2026-03-02';
const ABSENCE_NOTES = 'Original';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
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
  const byInstitution = (table: string) =>
    AppDataSource.query(`DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);

  await AppDataSource.query(
    `DELETE FROM citation_citation_reasons WHERE citation_id IN (SELECT id FROM citations WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM citation_attachments WHERE citation_id IN (SELECT id FROM citations WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`,
    inst,
  );
  await byInstitution('citations');
  await byInstitution('citation_reasons');
  await byInstitution('absences');
  await byInstitution('student_withdrawals');
  await byInstitution('withdrawal_reasons');
  await byInstitution('enrollments');
  await byInstitution('guardians');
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
  yearId: number;
  studentId: number;
  guardianId: number;
  enrollmentId: number;
  otherEnrollmentId: number;
  reasonIds: number[];
  citationId: number;
  absenceId: number;
}

async function createFixture(): Promise<Fixture> {
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
  const courseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_mcul_course_'), institutionId],
  );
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
  const enrollmentId = await insertRow(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, guardian_id, is_active)
     VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
    [studentId, courseId, yearId, institutionId, guardianId],
  );
  const otherStudentId = await insertRow(
    `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('ALUMNO '), institutionId],
  );
  const otherEnrollmentId = await insertRow(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, guardian_id, is_active)
     VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
    [otherStudentId, courseId, yearId, institutionId, guardianId],
  );
  const reasonIds = [
    await insertRow(
      `INSERT INTO citation_reasons (institution_id, name, severity) VALUES ($1, $2, 'medium') RETURNING id`,
      [institutionId, uniqueName('Motivo ')],
    ),
  ];
  const citationId = await insertRow(
    `INSERT INTO citations (institution_id, enrollment_id, guardian_id, date, time, status, observations, is_active)
     VALUES ($1, $2, $3, $4, $5, 'pending', $6, true) RETURNING id`,
    [institutionId, enrollmentId, guardianId, CITATION_DATE, CITATION_TIME, OBSERVATIONS],
  );
  await AppDataSource.query(
    `INSERT INTO citation_citation_reasons (citation_id, citation_reason_id) VALUES ($1, $2)`,
    [citationId, reasonIds[0]],
  );
  const absenceId = await insertRow(
    `INSERT INTO absences (institution_id, enrollment_id, date, type, notes) VALUES ($1, $2, $3, 'F', $4) RETURNING id`,
    [institutionId, enrollmentId, ABSENCE_DATE, ABSENCE_NOTES],
  );
  const { token, id: userId } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });
  return {
    token, userId, institutionId, courseId, yearId, studentId, guardianId,
    enrollmentId, otherEnrollmentId, reasonIds, citationId, absenceId,
  };
}

// A citation of the same guardian on another date and hour: it conflicts
// with the citation of the fixture only when that one is moved to that
// date and hour.
async function createCitationAt(
  institutionId: number,
  enrollmentId: number,
  guardianId: number,
  date: string,
  time: string,
): Promise<number> {
  return insertRow(
    `INSERT INTO citations (institution_id, enrollment_id, guardian_id, date, time, status, is_active)
     VALUES ($1, $2, $3, $4, $5, 'pending', true) RETURNING id`,
    [institutionId, enrollmentId, guardianId, date, time],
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

// Another session takes the row lock and keeps it: the request that arrives
// afterwards has to wait for it.
async function holdRowLock(table: 'citations' | 'absences', id: number): Promise<QueryRunner> {
  const runner = AppDataSource.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  await runner.query(`SELECT 1 FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
  return runner;
}

// Waits until the request is blocked on the row lock of the table.
async function waitForBlockedRequest(table: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const rows = await AppDataSource.query(
      `SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND query ILIKE $1
          AND query ILIKE '%for update%'`,
      [`%${table}%`],
    );
    if (rows.length > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`the request never waited on the ${table} row lock`);
}

async function putCitation(token: string, institutionId: number, id: number, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/citations/${id}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Institution-Id': String(institutionId),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function closeCitation(token: string, institutionId: number, id: number): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/citations/${id}/close`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Institution-Id': String(institutionId),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function deleteCitation(token: string, institutionId: number, id: number): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/citations/${id}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Institution-Id': String(institutionId),
    },
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function deleteAbsence(token: string, institutionId: number, id: number): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/absences/${id}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Institution-Id': String(institutionId),
    },
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function eventsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT event_type, entity_type, entity_id, payload FROM domain_events WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function citationRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, date::text AS date, time::text AS time, status, observations, is_active, deleted_at
       FROM citations WHERE id = $1`,
    [id],
  );
  return row;
}

async function absenceRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, date::text AS date, type, notes, is_active, deleted_at FROM absences WHERE id = $1`,
    [id],
  );
  return row;
}

before(async () => {
  await AppDataSource.initialize();
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/citations', citationRouter);
  app.use('/api/absences', absenceRouter);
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

test('an edit rejected after the row lock records no event and keeps the citation', async () => {
  const fx = await createFixture();

  const other = await holdRowLock('citations', fx.citationId);
  try {
    const pending = putCitation(fx.token, fx.institutionId, fx.citationId, { observations: 'Salió del salón' });
    pending.catch(() => {});
    await waitForBlockedRequest('citations');

    // The withdrawal lands while the request waits for the row lock.
    await withdrawEnrollment(fx.institutionId, fx.enrollmentId);
    await other.commitTransaction();

    const res = await pending;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body?.error, 'La matrícula está retirada');

    assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
    const row = await citationRow(fx.citationId);
    assert.equal(row.observations, OBSERVATIONS, 'the citation was not edited');
    assert.equal(row.deleted_at, null, 'the citation is still there');
  } finally {
    if (other.isTransactionActive) await other.rollbackTransaction();
    await other.release();
  }
});

test('a closing rejected after the row lock records no event and keeps the citation open', async () => {
  const fx = await createFixture();

  const other = await holdRowLock('citations', fx.citationId);
  try {
    const pending = closeCitation(fx.token, fx.institutionId, fx.citationId);
    pending.catch(() => {});
    await waitForBlockedRequest('citations');

    await withdrawEnrollment(fx.institutionId, fx.enrollmentId);
    await other.commitTransaction();

    const res = await pending;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body?.error, 'La matrícula está retirada');

    assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
    const row = await citationRow(fx.citationId);
    assert.equal(row.status, 'pending', 'the citation is still open');
    assert.equal(row.deleted_at, null, 'the citation is still there');
  } finally {
    if (other.isTransactionActive) await other.rollbackTransaction();
    await other.release();
  }
});

test('a deletion rejected after the row lock records no event and keeps the citation', async () => {
  const fx = await createFixture();

  const other = await holdRowLock('citations', fx.citationId);
  try {
    const pending = deleteCitation(fx.token, fx.institutionId, fx.citationId);
    pending.catch(() => {});
    await waitForBlockedRequest('citations');

    await withdrawEnrollment(fx.institutionId, fx.enrollmentId);
    await other.commitTransaction();

    const res = await pending;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body?.error, 'La matrícula está retirada');

    assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
    const row = await citationRow(fx.citationId);
    assert.equal(row.is_active, true, 'the citation is still there');
    assert.equal(row.deleted_at, null, 'the citation was not deleted');
  } finally {
    if (other.isTransactionActive) await other.rollbackTransaction();
    await other.release();
  }
});

test('a deletion of an absence rejected after the row lock records no event and keeps the absence', async () => {
  const fx = await createFixture();

  const other = await holdRowLock('absences', fx.absenceId);
  try {
    const pending = deleteAbsence(fx.token, fx.institutionId, fx.absenceId);
    pending.catch(() => {});
    await waitForBlockedRequest('absences');

    await withdrawEnrollment(fx.institutionId, fx.enrollmentId);
    await other.commitTransaction();

    const res = await pending;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body?.error, 'La matrícula está retirada');

    assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
    const row = await absenceRow(fx.absenceId);
    assert.equal(row.is_active, true, 'the absence is still there');
    assert.equal(row.deleted_at, null, 'the absence was not deleted');
  } finally {
    if (other.isTransactionActive) await other.rollbackTransaction();
    await other.release();
  }
});

test('the snapshot of a deleted absence is the one of the locked row', async () => {
  const fx = await createFixture();

  // Another session changes the absence and keeps the row locked: the
  // deletion has to describe the state it finds under the lock, not the one
  // it read before waiting for it.
  const other = AppDataSource.createQueryRunner();
  await other.connect();
  await other.startTransaction();
  await other.query(`UPDATE absences SET notes = 'Cambio ajeno' WHERE id = $1`, [fx.absenceId]);
  try {
    const pending = deleteAbsence(fx.token, fx.institutionId, fx.absenceId);
    pending.catch(() => {});
    await waitForBlockedRequest('absences');
    await other.commitTransaction();

    const res = await pending;
    assert.equal(res.status, 204, JSON.stringify(res.body));

    const events = await eventsOf(fx.institutionId);
    assert.equal(events.length, 1, 'exactly one event was recorded');
    const [event] = events;
    assert.equal(event.event_type, 'AbsenceDeleted');
    assert.equal(event.payload.after, null, 'nothing is left after the deletion');
    assert.deepEqual(event.payload.before, {
      id: fx.absenceId,
      enrollmentId: fx.enrollmentId,
      date: ABSENCE_DATE,
      type: 'F',
      notes: 'Cambio ajeno',
    }, 'the snapshot is the one of the locked row');
  } finally {
    if (other.isTransactionActive) await other.rollbackTransaction();
    await other.release();
  }
});

test('an edit is rejected when the guardian conflict appears while it waits for the row lock', async () => {
  const fx = await createFixture();

  const other = await holdRowLock('citations', fx.citationId);
  try {
    const pending = putCitation(fx.token, fx.institutionId, fx.citationId, { observations: 'Salió del salón' });
    pending.catch(() => {});
    await waitForBlockedRequest('citations');

    // The conflict is committed while the request waits for the row lock.
    await createCitationAt(fx.institutionId, fx.otherEnrollmentId, fx.guardianId, CITATION_DATE, CITATION_TIME);
    await other.commitTransaction();

    const res = await pending;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(
      res.body?.error,
      'Ya existe una citación pendiente para este representante en un horario cercano',
    );

    assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
    const row = await citationRow(fx.citationId);
    assert.equal(row.observations, OBSERVATIONS, 'the citation was not edited');
  } finally {
    if (other.isTransactionActive) await other.rollbackTransaction();
    await other.release();
  }
});

test('the guardian conflict of an edit is looked up with the date and hour of the locked row', async () => {
  const fx = await createFixture();
  await createCitationAt(fx.institutionId, fx.otherEnrollmentId, fx.guardianId, OTHER_DATE, OTHER_TIME);

  // Another session moves the citation of the fixture to the day and hour of
  // the conflicting citation and keeps the row locked.
  const other = AppDataSource.createQueryRunner();
  await other.connect();
  await other.startTransaction();
  await other.query(`UPDATE citations SET date = $1, time = $2 WHERE id = $3`, [OTHER_DATE, OTHER_TIME, fx.citationId]);
  try {
    const pending = putCitation(fx.token, fx.institutionId, fx.citationId, { observations: 'Salió del salón' });
    pending.catch(() => {});
    await waitForBlockedRequest('citations');
    await other.commitTransaction();

    const res = await pending;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(
      res.body?.error,
      'Ya existe una citación pendiente para este representante en un horario cercano',
    );

    assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
    const row = await citationRow(fx.citationId);
    assert.equal(row.observations, OBSERVATIONS, 'the citation was not edited');
  } finally {
    if (other.isTransactionActive) await other.rollbackTransaction();
    await other.release();
  }
});
