import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import absenceRouter from '../src/controllers/absence.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_ajr_inst_';
const TEST_USER_PREFIX = 'testuser_ajr_';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

async function cleanup(): Promise<void> {
  const inst = [`${TEST_INST_PREFIX}%`];
  const byInstitution = (table: string) =>
    AppDataSource.query(`DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(
    `DELETE FROM justification_absences WHERE justification_id IN (
        SELECT j.id FROM justifications j JOIN institutions i ON i.id = j.institution_id WHERE i.name LIKE $1)`,
    inst,
  );
  await byInstitution('justifications');
  await byInstitution('absences');
  await byInstitution('student_withdrawals');
  await byInstitution('enrollments');
  await byInstitution('students');
  await byInstitution('withdrawal_reasons');
  await byInstitution('academic_years');
  await byInstitution('courses');
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

async function createEnrollment(institutionId: number): Promise<number> {
  const courseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_ajr_course_'), institutionId],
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
  return insertRow(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4, true) RETURNING id`,
    [studentId, courseId, yearId, institutionId],
  );
}

async function insertAbsence(institutionId: number, enrollmentId: number, date: string): Promise<number> {
  return insertRow(
    `INSERT INTO absences (institution_id, enrollment_id, date, type, is_active) VALUES ($1, $2, $3, 'F', true) RETURNING id`,
    [institutionId, enrollmentId, date],
  );
}

async function insertJustification(
  institutionId: number,
  enrollmentId: number,
  absenceIds: number[],
  reason: string,
): Promise<number> {
  const id = await insertRow(
    `INSERT INTO justifications (institution_id, enrollment_id, reason) VALUES ($1, $2, $3) RETURNING id`,
    [institutionId, enrollmentId, reason],
  );
  for (const absenceId of absenceIds) {
    await AppDataSource.query(`INSERT INTO justification_absences (justification_id, absence_id) VALUES ($1, $2)`, [id, absenceId]);
  }
  return id;
}

async function get(token: string, institutionId: number): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/absences`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Institution-Id': String(institutionId),
    },
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

interface Fixture {
  token: string;
  institutionId: number;
  enrollmentId: number;
  justifiedAbsenceId: number;
  freeAbsenceId: number;
}

async function createFixture(): Promise<Fixture> {
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
  const enrollmentId = await createEnrollment(institutionId);
  const justifiedAbsenceId = await insertAbsence(institutionId, enrollmentId, '2026-03-02');
  const freeAbsenceId = await insertAbsence(institutionId, enrollmentId, '2026-03-03');
  await insertJustification(institutionId, enrollmentId, [justifiedAbsenceId], 'Consulta médica');
  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });
  return { token, institutionId, enrollmentId, justifiedAbsenceId, freeAbsenceId };
}

before(async () => {
  await AppDataSource.initialize();
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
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

test('the listing carries the reason of the justification of a justified absence', async () => {
  const fx = await createFixture();

  const res = await get(fx.token, fx.institutionId);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.length, 2, 'the listing has both absences');

  const justified = res.body.find((r: any) => Number(r.id) === fx.justifiedAbsenceId);
  assert.equal(justified.isJustified, true);
  assert.equal(justified.justificationReason, 'Consulta médica');
});

test('an absence without a justification carries no reason', async () => {
  const fx = await createFixture();

  const res = await get(fx.token, fx.institutionId);
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const free = res.body.find((r: any) => Number(r.id) === fx.freeAbsenceId);
  assert.equal(free.isJustified, false);
  assert.equal(free.justificationReason, null, 'the unjustified absence has no reason');
});

test('each absence carries the reason of its own justification', async () => {
  const fx = await createFixture();
  const otherAbsenceId = await insertAbsence(fx.institutionId, fx.enrollmentId, '2026-03-04');
  await insertJustification(fx.institutionId, fx.enrollmentId, [otherAbsenceId], 'Viaje familiar');

  const res = await get(fx.token, fx.institutionId);
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const reasons = new Map(res.body.map((r: any) => [Number(r.id), r.justificationReason]));
  assert.equal(reasons.get(fx.justifiedAbsenceId), 'Consulta médica');
  assert.equal(reasons.get(otherAbsenceId), 'Viaje familiar');
  assert.equal(reasons.get(fx.freeAbsenceId), null);
});
