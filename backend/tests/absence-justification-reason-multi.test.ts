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

const TEST_INST_PREFIX = '__test_ajrm_inst_';
const TEST_USER_PREFIX = 'testuser_ajrm_';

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
    [uniqueName('__test_ajrm_course_'), institutionId],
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

async function insertJustification(institutionId: number, enrollmentId: number, reason: string): Promise<number> {
  return insertRow(
    `INSERT INTO justifications (institution_id, enrollment_id, reason) VALUES ($1, $2, $3) RETURNING id`,
    [institutionId, enrollmentId, reason],
  );
}

async function linkJustification(justificationId: number, absenceId: number): Promise<void> {
  await AppDataSource.query(
    `INSERT INTO justification_absences (justification_id, absence_id) VALUES ($1, $2)`,
    [justificationId, absenceId],
  );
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
  absenceId: number;
  olderJustificationId: number;
  newerJustificationId: number;
}

async function createFixture(): Promise<Fixture> {
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
  const enrollmentId = await createEnrollment(institutionId);
  const absenceId = await insertAbsence(institutionId, enrollmentId, '2026-04-06');
  // The oldest justification gets the alphabetically later reason and is linked
  // last, so neither alphabetical order nor insertion order picks it: only the
  // lowest id does.
  const olderJustificationId = await insertJustification(institutionId, enrollmentId, 'Viaje familiar');
  const newerJustificationId = await insertJustification(institutionId, enrollmentId, 'Consulta médica');
  assert.ok(olderJustificationId < newerJustificationId, 'the older justification has the lower id');
  await linkJustification(newerJustificationId, absenceId);
  await linkJustification(olderJustificationId, absenceId);
  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });
  return { token, institutionId, enrollmentId, absenceId, olderJustificationId, newerJustificationId };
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

test('an absence with two justifications is listed once', async () => {
  const fx = await createFixture();

  const res = await get(fx.token, fx.institutionId);
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const rows = res.body.filter((r: any) => Number(r.id) === fx.absenceId);
  assert.equal(rows.length, 1, 'the absence is not duplicated by its two justifications');
  assert.equal(rows[0].isJustified, true);
});

test('an absence with two justifications carries the reason of the oldest one', async () => {
  const fx = await createFixture();

  const res = await get(fx.token, fx.institutionId);
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const row = res.body.find((r: any) => Number(r.id) === fx.absenceId);
  assert.equal(row.justificationReason, 'Viaje familiar');
});
