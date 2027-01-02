import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import fs from 'fs';
import path from 'path';
import { QueryRunner } from 'typeorm';
import { AppDataSource } from '../src/data-source';
import citationRouter from '../src/controllers/citation.controller';
import absenceRouter from '../src/controllers/absence.controller';
import justificationRouter from '../src/controllers/justification.controller';
import enrollmentRouter from '../src/controllers/enrollment.controller';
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

  // The scoped users point at the courses and years about to go.
  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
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
  await AppDataSource.query(
    `DELETE FROM justification_absences WHERE justification_id IN (SELECT id FROM justifications WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`,
    inst,
  );
  await byInstitution('justifications');
  await byInstitution('absences');
  await byInstitution('student_withdrawals');
  await byInstitution('withdrawal_reasons');
  await byInstitution('enrollments');
  await byInstitution('guardians');
  await byInstitution('students');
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

// Another session takes the row lock and keeps it: the request that arrives
// afterwards has to wait for it.
async function holdRowLock(table: 'citations' | 'absences', id: number): Promise<QueryRunner> {
  const runner = AppDataSource.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  await runner.query(`SELECT 1 FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
  return runner;
}

// Waits until the request is blocked on the row lock of the table. The waiting
// statement must be a read, because an UPDATE or DELETE also waits on a held
// row lock. FOR UPDATE is not matched, as pg_stat_activity cuts the text of a
// long statement: a plain SELECT never waits on a row lock, so a waiting one is
// the locking read.
async function waitForBlockedRequest(table: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const rows = await AppDataSource.query(
      `SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND query ILIKE 'select%'
          AND query ILIKE $1`,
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
    body: JSON.stringify({ outcome: 'attended' }),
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

// The backend pid of the statement that waits on a lock and matches the
// pattern, once it waits.
async function waitForLockWait(pattern: string): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const rows = await AppDataSource.query(
      `SELECT pid FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND query ILIKE $1`,
      [pattern],
    );
    if (rows.length > 0) return Number(rows[0].pid);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`no statement matching ${pattern} ever waited on a lock`);
}

async function withdrawalReason(institutionId: number): Promise<number> {
  return insertRow(
    `INSERT INTO withdrawal_reasons (institution_id, name) VALUES ($1, $2) RETURNING id`,
    [institutionId, uniqueName('Motivo ')],
  );
}

const INSERT_WITHDRAWAL =
  `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date) VALUES ($1, $2, $3, '2026-07-15')`;

before(async () => {
  await AppDataSource.initialize();
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/citations', citationRouter);
  app.use('/api/absences', absenceRouter);
  app.use('/api/justifications', justificationRouter);
  app.use('/api/enrollments', enrollmentRouter);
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

// The mutation locks the enrollment before the record, so a withdrawal that
// arrives while the mutation waits for the record lock waits for the
// mutation, and lands only once it commits.
const rowLockCases: Array<{
  name: string;
  table: 'citations' | 'absences';
  id: (fx: Fixture) => number;
  send: (fx: Fixture) => Promise<{ status: number; body: any }>;
  succeeded: number;
}> = [
  {
    name: 'an edit of a citation',
    table: 'citations',
    id: (fx) => fx.citationId,
    send: (fx) => putCitation(fx.token, fx.institutionId, fx.citationId, { observations: 'Salió del salón' }),
    succeeded: 200,
  },
  {
    name: 'the closing of a citation',
    table: 'citations',
    id: (fx) => fx.citationId,
    send: (fx) => closeCitation(fx.token, fx.institutionId, fx.citationId),
    succeeded: 200,
  },
  {
    name: 'the deletion of a citation',
    table: 'citations',
    id: (fx) => fx.citationId,
    send: (fx) => deleteCitation(fx.token, fx.institutionId, fx.citationId),
    succeeded: 204,
  },
  {
    name: 'the deletion of an absence',
    table: 'absences',
    id: (fx) => fx.absenceId,
    send: (fx) => deleteAbsence(fx.token, fx.institutionId, fx.absenceId),
    succeeded: 204,
  },
];

test('a withdrawal that arrives while a mutation waits for the row lock waits for the mutation', async (t) => {
  for (const c of rowLockCases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      const reasonId = await withdrawalReason(fx.institutionId);

      const other = await holdRowLock(c.table, c.id(fx));
      const withdrawal = AppDataSource.createQueryRunner();
      await withdrawal.connect();
      await withdrawal.startTransaction();
      try {
        const pending = c.send(fx);
        pending.catch(() => {});
        // No FOR UPDATE in the pattern, for the reason in waitForBlockedRequest.
        const mutationPid = await waitForLockWait(`select%${c.table}%`);

        const inserting = withdrawal.query(INSERT_WITHDRAWAL, [fx.institutionId, fx.enrollmentId, reasonId]);
        inserting.catch(() => {});
        const withdrawalPid = await waitForLockWait('%insert into student_withdrawals%');
        const [{ blockers }] = await AppDataSource.query(
          `SELECT pg_blocking_pids($1) AS blockers`,
          [withdrawalPid],
        );
        assert.deepEqual(blockers.map(Number), [mutationPid], 'the withdrawal waits for the mutation');

        await other.commitTransaction();
        const res = await pending;
        assert.equal(res.status, c.succeeded, JSON.stringify(res.body));
        assert.equal((await eventsOf(fx.institutionId)).length, 1, 'the mutation recorded its event');

        await inserting;
        await withdrawal.commitTransaction();
        const [row] = await AppDataSource.query(
          `SELECT 1 FROM student_withdrawals WHERE enrollment_id = $1 AND reverted_at IS NULL`,
          [fx.enrollmentId],
        );
        assert.ok(row, 'the withdrawal landed once the mutation committed');
      } finally {
        if (other.isTransactionActive) await other.rollbackTransaction();
        if (withdrawal.isTransactionActive) await withdrawal.rollbackTransaction();
        await other.release();
        await withdrawal.release();
      }
    });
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
    // The edit moves the citation to another date and hour, so it is checked.
    const pending = putCitation(fx.token, fx.institutionId, fx.citationId, { date: OTHER_DATE, time: OTHER_TIME });
    pending.catch(() => {});
    await waitForBlockedRequest('citations');

    // The conflict is committed while the request waits for the row lock.
    await createCitationAt(fx.institutionId, fx.otherEnrollmentId, fx.guardianId, OTHER_DATE, OTHER_TIME);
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
  await other.query(`UPDATE citations SET date = $1 WHERE id = $2`, [OTHER_DATE, fx.citationId]);
  try {
    // Only the hour is sent: the date of the check is the one of the locked row.
    const pending = putCitation(fx.token, fx.institutionId, fx.citationId, { time: OTHER_TIME });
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

// ─────────────────────────────────────────────────────────────────────
// Withdrawals racing a mutation
// ─────────────────────────────────────────────────────────────────────

const CITATION_UPLOADS = path.join(process.cwd(), 'uploads', 'citaciones');
const NEW_ABSENCE_DATE = '2026-03-03';

interface Mutation {
  name: string;
  // The table the mutation writes after the withdrawal check: holding it
  // locked keeps the mutation inside its transaction, past the check.
  writes: string;
  send: (fx: Fixture) => Promise<{ status: number; body: any }>;
  succeeded: number;
  // What the mutation leaves behind when it is rejected must equal what was
  // there before it.
  state: (fx: Fixture) => Promise<unknown>;
}

async function send(
  method: string,
  url: string,
  fx: Fixture,
  body?: unknown,
): Promise<{ status: number; body: any }> {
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

async function uploadCitationAttachment(fx: Fixture): Promise<{ status: number; body: any }> {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' }), 'prueba.pdf');
  const res = await fetch(`${baseUrl}/api/citations/${fx.citationId}/attachments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${fx.token}`,
      'X-Institution-Id': String(fx.institutionId),
    },
    body: form,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const citationState = (fx: Fixture) => citationRow(fx.citationId);
const absencesState = (fx: Fixture) => AppDataSource.query(
  `SELECT id, date::text AS date, type, notes, is_active, deleted_at FROM absences WHERE enrollment_id = $1 ORDER BY id`,
  [fx.enrollmentId],
);

const mutations: Mutation[] = [
  {
    name: 'an edit of a citation',
    writes: 'domain_events',
    send: (fx) => send('PUT', `/api/citations/${fx.citationId}`, fx, { observations: 'Salió del salón' }),
    succeeded: 200,
    state: citationState,
  },
  {
    name: 'the closing of a citation',
    writes: 'domain_events',
    send: (fx) => send('PUT', `/api/citations/${fx.citationId}/close`, fx, { outcome: 'attended' }),
    succeeded: 200,
    state: citationState,
  },
  {
    name: 'the deletion of a citation',
    writes: 'domain_events',
    send: (fx) => send('DELETE', `/api/citations/${fx.citationId}`, fx),
    succeeded: 204,
    state: citationState,
  },
  {
    name: 'the deletion of an absence',
    writes: 'domain_events',
    send: (fx) => send('DELETE', `/api/absences/${fx.absenceId}`, fx),
    succeeded: 204,
    state: absencesState,
  },
  {
    name: 'the recording of an absence',
    writes: 'domain_events',
    send: (fx) => send('POST', '/api/absences', fx, {
      enrollmentId: fx.enrollmentId, type: 'F', dateFrom: NEW_ABSENCE_DATE, dateTo: NEW_ABSENCE_DATE,
    }),
    succeeded: 201,
    state: absencesState,
  },
  {
    name: 'the creation of a justification',
    writes: 'domain_events',
    send: (fx) => send('POST', '/api/justifications', fx, {
      enrollmentId: fx.enrollmentId, reason: 'Cita médica', absenceIds: [fx.absenceId],
    }),
    succeeded: 201,
    state: (fx) => AppDataSource.query(
      `SELECT id FROM justifications WHERE enrollment_id = $1`,
      [fx.enrollmentId],
    ),
  },
  {
    name: 'an upload of citation attachments',
    writes: 'citation_attachments',
    send: uploadCitationAttachment,
    succeeded: 201,
    state: async (fx) => ({
      rows: await AppDataSource.query(`SELECT id FROM citation_attachments WHERE citation_id = $1`, [fx.citationId]),
      files: fs.readdirSync(CITATION_UPLOADS).sort(),
    }),
  },
];

function removeUploadedFiles(body: any): void {
  if (!Array.isArray(body)) return;
  for (const a of body) {
    if (a?.fileName) fs.rmSync(path.join(CITATION_UPLOADS, a.fileName), { force: true });
  }
}

test('a withdrawal started after the check waits until the mutation commits', async (t) => {
  fs.mkdirSync(CITATION_UPLOADS, { recursive: true });

  for (const m of mutations) {
    await t.test(m.name, async () => {
      const fx = await createFixture();
      const reasonId = await withdrawalReason(fx.institutionId);

      // Another session keeps the table the mutation writes locked, so the
      // mutation stops after the withdrawal check, with its transaction open.
      const holder = AppDataSource.createQueryRunner();
      await holder.connect();
      await holder.startTransaction();
      await holder.query(`LOCK TABLE ${m.writes} IN SHARE MODE`);

      const withdrawal = AppDataSource.createQueryRunner();
      await withdrawal.connect();
      await withdrawal.startTransaction();
      let res: { status: number; body: any } | undefined;
      try {
        const pending = m.send(fx);
        pending.catch(() => {});
        const mutationPid = await waitForLockWait(`%insert into%${m.writes}%`);

        const inserting = withdrawal.query(INSERT_WITHDRAWAL, [fx.institutionId, fx.enrollmentId, reasonId]);
        inserting.catch(() => {});
        const withdrawalPid = await waitForLockWait('%insert into student_withdrawals%');

        const [{ blockers }] = await AppDataSource.query(
          `SELECT pg_blocking_pids($1) AS blockers`,
          [withdrawalPid],
        );
        assert.deepEqual(blockers.map(Number), [mutationPid], 'the withdrawal waits for the mutation');

        await holder.commitTransaction();
        res = await pending;
        assert.equal(res.status, m.succeeded, JSON.stringify(res.body));

        await inserting;
        await withdrawal.commitTransaction();

        const [row] = await AppDataSource.query(
          `SELECT 1 FROM student_withdrawals WHERE enrollment_id = $1 AND reverted_at IS NULL`,
          [fx.enrollmentId],
        );
        assert.ok(row, 'the withdrawal landed once the mutation committed');
      } finally {
        if (res) removeUploadedFiles(res.body);
        if (holder.isTransactionActive) await holder.rollbackTransaction();
        if (withdrawal.isTransactionActive) await withdrawal.rollbackTransaction();
        await holder.release();
        await withdrawal.release();
      }
    });
  }
});

test('a mutation that reaches the check while a withdrawal is being written is rejected once it lands', async (t) => {
  fs.mkdirSync(CITATION_UPLOADS, { recursive: true });

  for (const m of mutations) {
    await t.test(m.name, async () => {
      const fx = await createFixture();
      const reasonId = await withdrawalReason(fx.institutionId);
      const before = await m.state(fx);

      const withdrawal = AppDataSource.createQueryRunner();
      await withdrawal.connect();
      await withdrawal.startTransaction();
      let res: { status: number; body: any } | undefined;
      try {
        await withdrawal.query(INSERT_WITHDRAWAL, [fx.institutionId, fx.enrollmentId, reasonId]);

        const pending = m.send(fx);
        pending.catch(() => {});
        await waitForBlockedRequest('enrollments');

        await withdrawal.commitTransaction();
        res = await pending;
        assert.equal(res.status, 409, JSON.stringify(res.body));
        assert.equal(res.body?.error, 'La matrícula está retirada');

        assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
        assert.deepEqual(await m.state(fx), before, 'the mutation left nothing behind');
      } finally {
        if (res) removeUploadedFiles(res.body);
        if (withdrawal.isTransactionActive) await withdrawal.rollbackTransaction();
        await withdrawal.release();
      }
    });
  }
});

// ─────────────────────────────────────────────────────────────────────
// An enrollment delete racing a delete of one of its absences
// ─────────────────────────────────────────────────────────────────────

async function enrollmentRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT is_active, deleted_at FROM enrollments WHERE id = $1`,
    [id],
  );
  return row;
}

test('an enrollment delete and a delete of one of its absences both finish without an error', async (t) => {
  await t.test('the absence delete holds the enrollment when the enrollment delete arrives', async () => {
    const fx = await createFixture();
    // The absence is the only record left, so the enrollment is empty once
    // the absence delete commits.
    await AppDataSource.query(`UPDATE citations SET deleted_at = now() WHERE id = $1`, [fx.citationId]);

    // The absence delete locks the enrollment and stops at the absence row,
    // held by another session; the enrollment delete then waits for it.
    const other = await holdRowLock('absences', fx.absenceId);
    try {
      const absenceDelete = deleteAbsence(fx.token, fx.institutionId, fx.absenceId);
      absenceDelete.catch(() => {});
      const absencePid = await waitForLockWait('%absences%for update%');

      const enrollmentDelete = send('DELETE', `/api/enrollments/${fx.enrollmentId}`, fx);
      enrollmentDelete.catch(() => {});
      const enrollmentPid = await waitForLockWait('%enrollments%for update%');
      const [{ blockers }] = await AppDataSource.query(
        `SELECT pg_blocking_pids($1) AS blockers`,
        [enrollmentPid],
      );
      assert.deepEqual(blockers.map(Number), [absencePid], 'the enrollment delete waits for the absence delete');

      await other.commitTransaction();
      const [absRes, enrRes] = await Promise.all([absenceDelete, enrollmentDelete]);
      assert.equal(absRes.status, 204, JSON.stringify(absRes.body));
      assert.equal(enrRes.status, 204, JSON.stringify(enrRes.body));

      assert.notEqual((await absenceRow(fx.absenceId)).deleted_at, null, 'the absence is deleted');
      assert.notEqual((await enrollmentRow(fx.enrollmentId)).deleted_at, null, 'the enrollment is deleted');
      const types = (await eventsOf(fx.institutionId)).map((e) => e.event_type);
      assert.deepEqual(types, ['AbsenceDeleted', 'EnrollmentDeleted']);
    } finally {
      if (other.isTransactionActive) await other.rollbackTransaction();
      await other.release();
    }
  });

  await t.test('the enrollment delete holds the enrollment when the absence delete arrives', async () => {
    const fx = await createFixture();

    // The enrollment delete stops at the withdrawal lookup with the
    // enrollment locked; the absence delete waits for it. The enrollment
    // still has its absence, so its delete is refused and the absence
    // delete then goes ahead.
    const holder = AppDataSource.createQueryRunner();
    await holder.connect();
    await holder.startTransaction();
    await holder.query(`LOCK TABLE student_withdrawals IN ACCESS EXCLUSIVE MODE`);
    try {
      const enrollmentDelete = send('DELETE', `/api/enrollments/${fx.enrollmentId}`, fx);
      enrollmentDelete.catch(() => {});
      const enrollmentPid = await waitForLockWait('%from student_withdrawals%');

      const absenceDelete = deleteAbsence(fx.token, fx.institutionId, fx.absenceId);
      absenceDelete.catch(() => {});
      const absencePid = await waitForLockWait('%enrollments%for update%');
      const [{ blockers }] = await AppDataSource.query(
        `SELECT pg_blocking_pids($1) AS blockers`,
        [absencePid],
      );
      assert.deepEqual(blockers.map(Number), [enrollmentPid], 'the absence delete waits for the enrollment delete');

      await holder.commitTransaction();
      const [enrRes, absRes] = await Promise.all([enrollmentDelete, absenceDelete]);
      assert.equal(enrRes.status, 409, JSON.stringify(enrRes.body));
      assert.equal(absRes.status, 204, JSON.stringify(absRes.body));

      assert.notEqual((await absenceRow(fx.absenceId)).deleted_at, null, 'the absence is deleted');
      assert.equal((await enrollmentRow(fx.enrollmentId)).deleted_at, null, 'the enrollment is still there');
      const types = (await eventsOf(fx.institutionId)).map((e) => e.event_type);
      assert.deepEqual(types, ['AbsenceDeleted']);
    } finally {
      if (holder.isTransactionActive) await holder.rollbackTransaction();
      await holder.release();
    }
  });
});

// A record created at the same time as the delete of its enrollment either
// lands first, and the delete is refused, or finds the enrollment gone: no
// live record is ever left on a deleted enrollment.
const recordCreations: Array<{
  name: string;
  table: 'absences' | 'citations';
  create: (fx: Fixture) => Promise<{ status: number; body: any }>;
  createdEvent: string;
}> = [
  {
    name: 'an absence',
    table: 'absences',
    create: (fx) => send('POST', '/api/absences', fx, {
      enrollmentId: fx.otherEnrollmentId, type: 'F', dateFrom: ABSENCE_DATE, dateTo: ABSENCE_DATE,
    }),
    createdEvent: 'AbsenceRecorded',
  },
  {
    name: 'a citation',
    table: 'citations',
    create: (fx) => send('POST', '/api/citations', fx, {
      enrollmentId: fx.otherEnrollmentId, date: OTHER_DATE, time: OTHER_TIME, reasonIds: fx.reasonIds,
    }),
    createdEvent: 'CitationCreated',
  },
];

async function liveRecordsOf(table: 'absences' | 'citations', enrollmentId: number): Promise<number> {
  const [{ n }] = await AppDataSource.query(
    `SELECT count(*)::int AS n FROM ${table} WHERE enrollment_id = $1 AND deleted_at IS NULL`,
    [enrollmentId],
  );
  return n;
}

test('a record created while its enrollment is being deleted never stays alive on a deleted enrollment', async (t) => {
  for (const c of recordCreations) {
    await t.test(`${c.name} that waits for the delete finds the enrollment gone`, async () => {
      const fx = await createFixture();

      // The delete of the empty enrollment stops at its event with the
      // enrollment locked; the creation waits for it.
      const holder = AppDataSource.createQueryRunner();
      await holder.connect();
      await holder.startTransaction();
      await holder.query(`LOCK TABLE domain_events IN SHARE MODE`);
      try {
        const enrollmentDelete = send('DELETE', `/api/enrollments/${fx.otherEnrollmentId}`, fx);
        enrollmentDelete.catch(() => {});
        const deletePid = await waitForLockWait('%insert into%domain_events%');

        const creation = c.create(fx);
        creation.catch(() => {});
        const creationPid = await waitForLockWait('%enrollments%for update%');
        const [{ blockers }] = await AppDataSource.query(
          `SELECT pg_blocking_pids($1) AS blockers`,
          [creationPid],
        );
        assert.deepEqual(blockers.map(Number), [deletePid], 'the creation waits for the delete');

        await holder.commitTransaction();
        const [delRes, createRes] = await Promise.all([enrollmentDelete, creation]);
        assert.equal(delRes.status, 204, JSON.stringify(delRes.body));
        assert.equal(createRes.status, 404, JSON.stringify(createRes.body));

        assert.notEqual((await enrollmentRow(fx.otherEnrollmentId)).deleted_at, null, 'the enrollment is deleted');
        assert.equal(await liveRecordsOf(c.table, fx.otherEnrollmentId), 0, 'no record was left on it');
        const types = (await eventsOf(fx.institutionId)).map((e) => e.event_type);
        assert.deepEqual(types, ['EnrollmentDeleted']);
      } finally {
        if (holder.isTransactionActive) await holder.rollbackTransaction();
        await holder.release();
      }
    });

    await t.test(`${c.name} that lands first makes the delete fail`, async () => {
      const fx = await createFixture();

      // The creation stops at its event with the enrollment locked; the
      // delete waits for it and then finds the new record.
      const holder = AppDataSource.createQueryRunner();
      await holder.connect();
      await holder.startTransaction();
      await holder.query(`LOCK TABLE domain_events IN SHARE MODE`);
      try {
        const creation = c.create(fx);
        creation.catch(() => {});
        const creationPid = await waitForLockWait('%insert into%domain_events%');

        const enrollmentDelete = send('DELETE', `/api/enrollments/${fx.otherEnrollmentId}`, fx);
        enrollmentDelete.catch(() => {});
        const deletePid = await waitForLockWait('%enrollments%for update%');
        const [{ blockers }] = await AppDataSource.query(
          `SELECT pg_blocking_pids($1) AS blockers`,
          [deletePid],
        );
        assert.deepEqual(blockers.map(Number), [creationPid], 'the delete waits for the creation');

        await holder.commitTransaction();
        const [createRes, delRes] = await Promise.all([creation, enrollmentDelete]);
        assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
        assert.equal(delRes.status, 409, JSON.stringify(delRes.body));

        assert.equal((await enrollmentRow(fx.otherEnrollmentId)).deleted_at, null, 'the enrollment is still there');
        assert.equal(await liveRecordsOf(c.table, fx.otherEnrollmentId), 1, 'the new record is alive on it');
        const types = (await eventsOf(fx.institutionId)).map((e) => e.event_type);
        assert.deepEqual(types, [c.createdEvent]);
      } finally {
        if (holder.isTransactionActive) await holder.rollbackTransaction();
        await holder.release();
      }
    });
  }
});

// ─────────────────────────────────────────────────────────────────────
// Course scope before the withdrawal check
// ─────────────────────────────────────────────────────────────────────

// A caller scoped to other courses gets the 404 of a record it cannot see,
// not the 409 of a withdrawn enrollment, and takes no lock on an enrollment
// outside its courses: the request answers while another session holds that
// enrollment locked.
test('a caller outside the course of a withdrawn enrollment gets a 404 and changes nothing', async (t) => {
  const scopedCases: Array<{
    name: string;
    send: (fx: Fixture, token: string) => Promise<{ status: number; body: any }>;
    state: (fx: Fixture) => Promise<unknown>;
  }> = [
    {
      name: 'an edit of an absence',
      send: (fx, token) => send('PUT', `/api/absences/${fx.absenceId}`, { ...fx, token }, { notes: 'Otra nota' }),
      state: (fx) => absenceRow(fx.absenceId),
    },
    {
      name: 'the deletion of an absence',
      send: (fx, token) => send('DELETE', `/api/absences/${fx.absenceId}`, { ...fx, token }),
      state: (fx) => absenceRow(fx.absenceId),
    },
    {
      name: 'an edit of a citation',
      send: (fx, token) => send('PUT', `/api/citations/${fx.citationId}`, { ...fx, token }, { observations: 'Salió del salón' }),
      state: citationState,
    },
    {
      name: 'the closing of a citation',
      send: (fx, token) => send('PUT', `/api/citations/${fx.citationId}/close`, { ...fx, token }, { outcome: 'attended' }),
      state: citationState,
    },
    {
      name: 'the deletion of a citation',
      send: (fx, token) => send('DELETE', `/api/citations/${fx.citationId}`, { ...fx, token }),
      state: citationState,
    },
  ];

  for (const c of scopedCases) {
    await t.test(c.name, async () => {
      await cleanup();
      const fx = await createFixture();
      const otherCourseId = await insertRow(
        `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
        [uniqueName('__test_mcul_course_'), fx.institutionId],
      );
      const { token, id: userId } = await createTestUser({
        username: uniqueName(TEST_USER_PREFIX),
        roleName: 'admin',
        institutionId: fx.institutionId,
      });
      await AppDataSource.query(
        `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
        [userId, otherCourseId, fx.yearId],
      );
      const reasonId = await withdrawalReason(fx.institutionId);
      await AppDataSource.query(INSERT_WITHDRAWAL, [fx.institutionId, fx.enrollmentId, reasonId]);
      const beforeState = await c.state(fx);

      const holder = AppDataSource.createQueryRunner();
      await holder.connect();
      await holder.startTransaction();
      try {
        await holder.query(`SELECT 1 FROM enrollments WHERE id = $1 FOR UPDATE`, [fx.enrollmentId]);
        let timer: NodeJS.Timeout | undefined;
        const res = await Promise.race([
          c.send(fx, token),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('the request waited on the enrollment lock')), 5000);
          }),
        ]).finally(() => clearTimeout(timer));
        assert.equal(res.status, 404, JSON.stringify(res.body));
      } finally {
        if (holder.isTransactionActive) await holder.rollbackTransaction();
        await holder.release();
      }

      assert.equal((await eventsOf(fx.institutionId)).length, 0, 'no event was recorded');
      assert.deepEqual(await c.state(fx), beforeState, 'the record is unchanged');
    });
  }
});
