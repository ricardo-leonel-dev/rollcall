import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import reportsRouter from '../src/controllers/reports.controller';
import dashboardRouter from '../src/controllers/dashboard.controller';
import auditEventRouter from '../src/controllers/audit-event.controller';
import jobsRouter from '../src/controllers/jobs.controller';
import aiRouter from '../src/controllers/ai.controller';
import importRouter from '../src/controllers/import.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { voiceAbsenceQueue } from '../src/queues/voice-absence.queue';
import { photoAbsenceQueue } from '../src/queues/photo-absence.queue';
import { recordEvents } from '../src/services/domain-event.service';
import type { DomainEventInput } from '../src/services/domain-event.service';
import { buildRosterWorkbook } from './helpers/roster-workbook';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_FILES = [
  '28_domain_events.sql',
  '38_domain_events_actor_snapshot.sql',
  '39_domain_events_platform_access.sql',
  '40_domain_events_login_rate_limited.sql',
];

const TEST_INST_PREFIX = '__test_rjv_inst_';
const TEST_ROLE_PREFIX = '__test_rjv_role_';
const TEST_USER_PREFIX = 'testuser_rjv_';
const TEST_JOB_PREFIX = 'rjv_job_';

const INVALID_QUERY = 'Parámetros de consulta inválidos';
const REQUIRED_REPORT = 'Se requieren course_ids, academic_year_id, date_from y date_to';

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
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return found;
}

async function runMigration(filename: string): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(filename), 'utf8'));
}

// The audit table is append-only: its rows only go away inside a transaction
// with the purge flag set.
async function purgeRows(sql: string, params: unknown[] = []): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(sql, params);
  });
}

async function cleanup(): Promise<void> {
  const inst = [`${TEST_INST_PREFIX}%`];
  const users = [`${TEST_USER_PREFIX}%`];

  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)
         OR (institution_id IS NULL AND (payload->>'username' LIKE $2 OR actor_username LIKE $2))`,
    [inst[0], users[0]],
  );

  await AppDataSource.query(
    `DELETE FROM voice_absence_logs WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM absences WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)
        OR course_id IN (SELECT id FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))
        OR academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))`,
    [users[0], inst[0]],
  );
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`,
    [`${TEST_ROLE_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(
    `DELETE FROM quarters WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

interface Fixture {
  institutionId: number;
  otherInstitutionId: number;
  academicYearId: number;
  courseId: number;
  secondCourseId: number;
  enrollmentId: number;
  absenceId: number;
  superToken: string;
  adminToken: string;
  scopedToken: string;
  readerToken: string;
  otherToken: string;
}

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

  const academicYearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
    [uniqueName('y'), institutionId],
  );

  const courseId = await insertRow(
    `INSERT INTO courses (name, full_name, section, institution_id, shift, is_active)
     VALUES ('CURSO A', 'Curso A', 'A', $1, 'MATUTINA', true) RETURNING id`,
    [institutionId],
  );
  const secondCourseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active)
     VALUES ('CURSO B', $1, 'VESPERTINA', true) RETURNING id`,
    [institutionId],
  );

  const studentId = await insertRow(
    `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('__test_rjv_student_'), institutionId],
  );
  const enrollmentId = await insertRow(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4, true) RETURNING id`,
    [studentId, courseId, academicYearId, institutionId],
  );
  const absenceId = await insertRow(
    `INSERT INTO absences (enrollment_id, institution_id, type, date, is_active)
     VALUES ($1, $2, 'F', '2026-03-02', true) RETURNING id`,
    [enrollmentId, institutionId],
  );

  const fullRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'reports', true, false, false, false),
            ($1, 'dashboard', true, false, false, false),
            ($1, 'audit-events', true, false, false, false),
            ($1, 'absences', true, true, false, false),
            ($1, 'import', false, true, false, false)`,
    [fullRoleId],
  );

  const readerRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'absences', true, false, false, false)`,
    [readerRoleId],
  );

  const [fullRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [fullRoleId]);
  const [readerRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [readerRoleId]);

  const superadmin = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });
  const admin = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: fullRole.name,
    institutionId,
  });
  const scoped = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: fullRole.name,
    institutionId,
  });
  await AppDataSource.query(
    `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
    [scoped.id, courseId, academicYearId],
  );
  const reader = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: readerRole.name,
    institutionId,
  });
  const other = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: fullRole.name,
    institutionId: otherInstitutionId,
  });

  fakeJobScope.institutionId = institutionId;
  fakeJobScope.courseId = courseId;

  return {
    institutionId,
    otherInstitutionId,
    academicYearId,
    courseId,
    secondCourseId,
    enrollmentId,
    absenceId,
    superToken: superadmin.token,
    adminToken: admin.token,
    scopedToken: scoped.token,
    readerToken: reader.token,
    otherToken: other.token,
  };
}

// ─────────────────────────────────────────────────────────────────────
// The queues of the jobs and the uploads, replaced by recorders
// ─────────────────────────────────────────────────────────────────────

interface RecordedJob {
  name: string;
  data: Record<string, unknown>;
}

interface FakeJob {
  id: string;
  state: string;
  returnvalue?: unknown;
  failedReason?: string;
}

const voiceAdded: RecordedJob[] = [];
const photoAdded: RecordedJob[] = [];
const voiceLookups: string[] = [];
const photoLookups: string[] = [];
const fakeJobs = new Map<string, FakeJob>();
const fakeJobScope = { institutionId: 0, courseId: 0 };

const realVoiceAdd = (voiceAbsenceQueue as any).add;
const realPhotoAdd = (photoAbsenceQueue as any).add;
const realVoiceGetJob = (voiceAbsenceQueue as any).getJob;
const realPhotoGetJob = (photoAbsenceQueue as any).getJob;

function fakeJobOf(id: string) {
  const job = fakeJobs.get(id);
  if (!job) return null;
  return {
    id: job.id,
    data: { institutionId: fakeJobScope.institutionId, courseId: fakeJobScope.courseId },
    returnvalue: job.returnvalue,
    failedReason: job.failedReason,
    getState: async () => job.state,
  };
}

function installQueueRecorders(): void {
  (voiceAbsenceQueue as any).add = async (name: string, data: Record<string, unknown>) => {
    voiceAdded.push({ name, data });
    return { id: String(voiceAdded.length) };
  };
  (photoAbsenceQueue as any).add = async (name: string, data: Record<string, unknown>) => {
    photoAdded.push({ name, data });
    return { id: String(photoAdded.length) };
  };
  (voiceAbsenceQueue as any).getJob = async (id: string) => {
    voiceLookups.push(id);
    return fakeJobOf(id);
  };
  (photoAbsenceQueue as any).getJob = async (id: string) => {
    photoLookups.push(id);
    return fakeJobOf(id);
  };
}

function restoreQueues(): void {
  (voiceAbsenceQueue as any).add = realVoiceAdd;
  (photoAbsenceQueue as any).add = realPhotoAdd;
  (voiceAbsenceQueue as any).getJob = realVoiceGetJob;
  (photoAbsenceQueue as any).getJob = realPhotoGetJob;
}

function resetRecorders(): void {
  voiceAdded.length = 0;
  photoAdded.length = 0;
  voiceLookups.length = 0;
  photoLookups.length = 0;
  fakeJobs.clear();
}

// ─────────────────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────────────────

interface Answer { status: number; body: any }

interface RequestOptions {
  token: string;
  institutionId?: number;
  body?: unknown;
}

async function request(method: string, urlPath: string, opts: RequestOptions): Promise<Answer> {
  const headers: Record<string, string> = { Authorization: `Bearer ${opts.token}` };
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

async function upload(
  urlPath: string,
  opts: RequestOptions & { parts?: Array<{ field: string; file: File }>; fields?: Record<string, string> },
): Promise<Answer> {
  const form = new FormData();
  for (const part of opts.parts ?? []) form.append(part.field, part.file);
  for (const [key, value] of Object.entries(opts.fields ?? {})) form.append(key, value);
  const headers: Record<string, string> = { Authorization: `Bearer ${opts.token}` };
  if (opts.institutionId !== undefined) headers['X-Institution-Id'] = String(opts.institutionId);
  const res = await fetch(`${baseUrl}${urlPath}`, { method: 'POST', headers, body: form });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}

function audioFile(name = 'audio.webm'): File {
  return new File([new Uint8Array(64)], name, { type: 'audio/webm' });
}

function imageFile(name = 'photo.png'): File {
  return new File([new Uint8Array(64)], name, { type: 'image/png' });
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

async function record(events: DomainEventInput[]): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await recordEvents(em, events);
  });
}

async function logRows(jobId: string, institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, job_id, institution_id, confirmed, absence_id FROM voice_absence_logs
      WHERE job_id = $1 AND institution_id = $2`,
    [jobId, institutionId],
  );
}

async function clearVoiceLogs(institutionId: number): Promise<void> {
  await AppDataSource.query(`DELETE FROM voice_absence_logs WHERE institution_id = $1`, [institutionId]);
}

// The rows come back newest first: the first one seeded is the newest.
async function seedVoiceLogs(
  institutionId: number,
  courseId: number,
  academicYearId: number,
  tag: string,
  count: number,
): Promise<string[]> {
  const values: unknown[] = [];
  const tuples: string[] = [];
  const jobIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = values.length + 1;
    const jobId = `${TEST_JOB_PREFIX}${tag}_${i}`;
    jobIds.push(jobId);
    values.push(jobId, institutionId, courseId, academicYearId);
    tuples.push(
      `($${at}, $${at + 1}, $${at + 2}, $${at + 3}, 'completed', now() - interval '${i} seconds')`,
    );
  }
  await AppDataSource.query(
    `INSERT INTO voice_absence_logs (job_id, institution_id, course_id, academic_year_id, status, created_at)
     VALUES ${tuples.join(', ')}`,
    values,
  );
  return jobIds;
}

async function seedOneLog(institutionId: number, courseId: number, academicYearId: number, jobId: string): Promise<void> {
  await AppDataSource.query(
    `INSERT INTO voice_absence_logs (job_id, institution_id, course_id, academic_year_id, status)
     VALUES ($1, $2, $3, $4, 'completed')`,
    [jobId, institutionId, courseId, academicYearId],
  );
}

function textFile(name = 'nota.txt'): File {
  return new File([new Uint8Array(16)], name, { type: 'text/plain' });
}

function workbookFile(buffer: Buffer): File {
  return new File([new Uint8Array(buffer)], 'roster.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

async function studentCount(institutionId: number): Promise<number> {
  const [row] = await AppDataSource.query(`SELECT COUNT(*)::int AS n FROM students WHERE institution_id = $1`, [institutionId]);
  return Number(row.n);
}

async function eventCount(institutionId: number, eventType: string): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT COUNT(*)::int AS n FROM domain_events WHERE institution_id = $1 AND event_type = $2`,
    [institutionId, eventType],
  );
  return Number(row.n);
}

// An enrollment of the other institution of the fixture.
async function createOtherEnrollment(fx: Fixture): Promise<number> {
  // A year that is not active: the other institution stays without an active one.
  const yearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', false) RETURNING id`,
    [uniqueName('oy'), fx.otherInstitutionId],
  );
  const courseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ('CURSO AJENO', $1, 'MATUTINA', true) RETURNING id`,
    [fx.otherInstitutionId],
  );
  const studentId = await insertRow(
    `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('__test_rjv_other_student_'), fx.otherInstitutionId],
  );
  return insertRow(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4, true) RETURNING id`,
    [studentId, courseId, yearId, fx.otherInstitutionId],
  );
}

const ROSTER_HEADERS = [
  'CEDULA', 'APELLIDOS NOMBRES', 'SEXO', 'NACIMIENTO',
  'REPRESENTANTE LEGAL', 'TELEFONO ESTUDIANTE', 'CORREO ESTUDIANTE',
  'TELEFONO REPRESENTANTE', 'CORREO REPRESENTANTE',
];

async function rosterWorkbook(sheetName: string): Promise<Buffer> {
  return buildRosterWorkbook([{
    name: sheetName,
    rows: [
      ['COLEGIO'], [], [], [], [], ROSTER_HEADERS,
      ['0998765432', 'IMPORTADO UNO', 'M', '01/02/2010', '', '', '', '', ''],
    ],
  }]);
}

before(async () => {
  await AppDataSource.initialize();
  for (const file of MIGRATION_FILES) await runMigration(file);
  await cleanup();
  installQueueRecorders();

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/reports', reportsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/audit-events', auditEventRouter);
  app.use('/api/jobs', jobsRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api/import', importRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  restoreQueues();
  await voiceAbsenceQueue.close();
  await photoAbsenceQueue.close();
  await cleanup();
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

// ─────────────────────────────────────────────────────────────────────
// The query of the student summary report
// ─────────────────────────────────────────────────────────────────────
test('the student summary report validates its query', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();
  const dates = 'date_from=2026-03-01&date_to=2026-03-31';
  const withParam = (name: string, value: string) =>
    `course_ids=${name === 'course_ids' ? value : fx.courseId}&academic_year_id=${name === 'academic_year_id' ? value : fx.academicYearId}&date_from=${name === 'date_from' ? value : '2026-03-01'}&date_to=${name === 'date_to' ? value : '2026-03-31'}`;

  await t.test('a missing or empty parameter is refused', async () => {
    for (const name of ['course_ids', 'academic_year_id', 'date_from', 'date_to']) {
      for (const value of ['', '']) {
        const query = name === 'course_ids'
          ? `academic_year_id=${fx.academicYearId}&${dates}`
          : name === 'academic_year_id'
            ? `course_ids=${fx.courseId}&${dates}`
            : name === 'date_from'
              ? `course_ids=${fx.courseId}&academic_year_id=${fx.academicYearId}&date_to=2026-03-31`
              : `course_ids=${fx.courseId}&academic_year_id=${fx.academicYearId}&date_from=2026-03-01`;
        const missing = await request('GET', `/api/reports/student-summary?${query}`, { token: fx.adminToken });
        assertIssue(missing, 'query', name, REQUIRED_REPORT);
      }
    }

    for (const name of ['course_ids', 'academic_year_id', 'date_from', 'date_to']) {
      const res = await request('GET', `/api/reports/student-summary?${withParam(name, '')}`, { token: fx.adminToken });
      assertIssue(res, 'query', name, REQUIRED_REPORT);
    }
  });

  await t.test('the course ids must be positive integers', async () => {
    for (const value of ['abc', '1,x', '1,,2', '0', '1.5']) {
      const res = await request('GET', `/api/reports/student-summary?${withParam('course_ids', value)}`, { token: fx.adminToken });
      assertIssue(res, 'query', 'course_ids', 'course_ids inválidos');
    }
  });

  await t.test('the academic year must be a positive integer', async () => {
    for (const value of ['abc', '0', '1.5']) {
      const res = await request('GET', `/api/reports/student-summary?${withParam('academic_year_id', value)}`, { token: fx.adminToken });
      assertIssue(res, 'query', 'academic_year_id', 'academic_year_id inválido');
    }
  });

  await t.test('the dates must be real days', async () => {
    for (const name of ['date_from', 'date_to']) {
      for (const value of ['2026/03/01', '2026-02-30', 'abc']) {
        const res = await request('GET', `/api/reports/student-summary?${withParam(name, value)}`, { token: fx.adminToken });
        assertIssue(res, 'query', name, `${name} debe tener formato YYYY-MM-DD`);
      }
    }
  });

  await t.test('a repeated course_ids answers for the first one', async () => {
    const res = await request(
      'GET',
      `/api/reports/student-summary?course_ids=${fx.courseId}&course_ids=${fx.secondCourseId}&academic_year_id=${fx.academicYearId}&${dates}`,
      { token: fx.adminToken },
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.length, 1, 'only the first course comes back');
    assert.equal(Number(res.body[0].course.id), fx.courseId);
  });

  await t.test('a course outside the scope of the caller answers an empty report', async () => {
    const res = await request(
      'GET',
      `/api/reports/student-summary?course_ids=${fx.secondCourseId}&academic_year_id=${fx.academicYearId}&${dates}`,
      { token: fx.scopedToken },
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, []);
  });
});

// ─────────────────────────────────────────────────────────────────────
// The filters of the dashboard summary
// ─────────────────────────────────────────────────────────────────────
test('the dashboard summary validates its filters', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();
  const noFilter = await request('GET', '/api/dashboard/summary', { token: fx.adminToken });
  assert.equal(noFilter.status, 200, JSON.stringify(noFilter.body));

  await t.test('the ids must be positive integers', async () => {
    for (const name of ['course_id', 'academic_year_id']) {
      for (const value of ['abc', '0', '-1', '1.5']) {
        const res = await request('GET', `/api/dashboard/summary?${name}=${value}`, { token: fx.adminToken });
        assertIssue(res, 'query', name, `${name} debe ser un entero positivo`);
      }
    }
  });

  await t.test('the dates must be real days', async () => {
    for (const name of ['date_from', 'date_to']) {
      for (const value of ['2026/03/01', '2026-02-30', 'abc']) {
        const res = await request('GET', `/api/dashboard/summary?${name}=${value}`, { token: fx.adminToken });
        assertIssue(res, 'query', name, `${name} debe tener formato YYYY-MM-DD`);
      }
    }
  });

  await t.test('empty filters answer as no filter at all', async () => {
    const res = await request(
      'GET',
      '/api/dashboard/summary?course_id=&academic_year_id=&date_from=&date_to=',
      { token: fx.adminToken },
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, noFilter.body);
  });

  await t.test('a repeated filter answers as its first value', async () => {
    const first = await request('GET', `/api/dashboard/summary?course_id=${fx.courseId}`, { token: fx.adminToken });
    assert.equal(first.status, 200, JSON.stringify(first.body));

    const repeated = await request(
      'GET',
      `/api/dashboard/summary?course_id=${fx.courseId}&course_id=${fx.secondCourseId}`,
      { token: fx.adminToken },
    );
    assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
    assert.deepEqual(repeated.body, first.body);
  });
});

// ─────────────────────────────────────────────────────────────────────
// The filters of the audit listing
// ─────────────────────────────────────────────────────────────────────
test('the audit listing rejects an invalid filter', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();
  const listing = (query: string, token: string = fx.adminToken) =>
    request('GET', `/api/audit-events?${query}`, { token });

  await t.test('the limit must be an integer between 1 and 200', async () => {
    for (const value of ['0', '201', 'abc', '-1', '1.5', '']) {
      const res = await listing(`limit=${value}`);
      assertIssue(res, 'query', 'limit', INVALID_QUERY);
    }
  });

  await t.test('the ids must be positive integers', async () => {
    for (const name of ['entity_id', 'actor_user_id', 'before_id', 'enrollment_id']) {
      for (const value of ['0', '-1', 'abc', '1.5', '', '007']) {
        const res = await listing(`${name}=${value}`);
        assertIssue(res, 'query', name, INVALID_QUERY);
      }
    }
  });

  await t.test('the dates must be real days', async () => {
    for (const name of ['date_from', 'date_to']) {
      for (const value of ['not-a-date', '2026-13-01', '2026-02-30', '']) {
        const res = await listing(`${name}=${encodeURIComponent(value)}`);
        assertIssue(res, 'query', name, INVALID_QUERY);
      }
    }
  });

  await t.test('the types must be between one and sixty-four characters', async () => {
    for (const name of ['entity_type', 'event_type']) {
      for (const value of ['', 'a'.repeat(65)]) {
        const res = await listing(`${name}=${value}`);
        assertIssue(res, 'query', name, INVALID_QUERY);
      }
    }
  });

  await t.test('a search term is neither empty nor longer than 255 characters', async () => {
    for (const name of ['username', 'ip']) {
      for (const value of ['', '%20%20%20', 'a'.repeat(256)]) {
        const res = await listing(`${name}=${value}`);
        assertIssue(res, 'query', name, INVALID_QUERY);
      }
    }
  });

  await t.test('a term of 255 characters is accepted', async () => {
    const ip = await listing(`ip=${'a'.repeat(255)}`);
    assert.equal(ip.status, 200, JSON.stringify(ip.body));
    const username = await listing(`username=${'a'.repeat(255)}%20%20`);
    assert.equal(username.status, 200, JSON.stringify(username.body));
  });

  await t.test('a repeated search term answers for the first one', async () => {
    await record([
      {
        institutionId: fx.institutionId, eventType: 'AbsenceRecorded', entityType: 'absence',
        entityId: 9001, actorUserId: null, payload: { before: null, after: { id: 9001 }, username: 'rjv_a' },
      },
      {
        institutionId: fx.institutionId, eventType: 'AbsenceRecorded', entityType: 'absence',
        entityId: 9002, actorUserId: null, payload: { before: null, after: { id: 9002 }, username: 'rjv_b' },
      },
    ]);

    const res = await listing('username=rjv_a&username=rjv_b');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.items.length, 1, 'only the events of the first term come back');
    assert.equal(Number(res.body.items[0].entityId), 9001);
  });

  await t.test('without a limit the listing answers fifty events', async () => {
    const events: DomainEventInput[] = [];
    for (let i = 0; i < 60; i += 1) {
      events.push({
        institutionId: fx.institutionId, eventType: 'AbsenceRecorded', entityType: 'absence',
        entityId: 9100 + i, actorUserId: null, payload: { before: null, after: { id: 9100 + i } },
      });
    }
    await record(events);

    const res = await listing('entity_type=absence');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.items.length, 50, 'the default limit is fifty');
    assert.ok(res.body.nextBeforeId, 'the page names the next one');
  });

  await t.test('the platform view refuses the enrollment filter', async () => {
    const res = await request('GET', '/api/audit-events?scope=platform&enrollment_id=1', { token: fx.superToken });
    assertIssue(res, 'query', 'enrollment_id', INVALID_QUERY);
  });

  await t.test('a caller of one course is refused before the filters', async () => {
    const res = await request('GET', '/api/audit-events?limit=0', { token: fx.scopedToken });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error, 'El historial de auditoría requiere acceso a toda la institución');
    assertNoIssues(res);
  });

  await t.test('the platform view stays closed to a role that is not the superadmin', async () => {
    const res = await request('GET', '/api/audit-events?scope=platform&limit=0', { token: fx.adminToken });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Solo un superadmin puede ver los eventos de plataforma');
  });
});


// ─────────────────────────────────────────────────────────────────────
// The scope of the audit listing
// ─────────────────────────────────────────────────────────────────────
test('the audit listing routes the scope', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();

  await t.test('a scope that is not the platform one is refused', async () => {
    for (const token of [fx.superToken, fx.adminToken]) {
      for (const query of ['scope=all', 'scope=', 'scope=platform&scope=platform']) {
        const res = await request('GET', `/api/audit-events?${query}`, { token, institutionId: fx.institutionId });
        assertIssue(res, 'query', 'scope', INVALID_QUERY);
      }
    }
  });

  await t.test('the platform scope answers the events of no institution', async () => {
    await record([{
      institutionId: null, eventType: 'LoginFailed', entityType: 'access',
      entityId: null, actorUserId: null,
      payload: { before: null, after: null, username: `${TEST_USER_PREFIX}attempt` },
    }]);

    const res = await request('GET', '/api/audit-events?scope=platform', { token: fx.superToken });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(
      res.body.items.some((item: any) => item.payload?.username === `${TEST_USER_PREFIX}attempt`),
      'the attempt without an institution comes back',
    );
  });

  await t.test('a superadmin that chose no institution is asked for one', async () => {
    const res = await request('GET', '/api/audit-events', { token: fx.superToken });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Selecciona una institución');
    assertNoIssues(res);
  });
});


// ─────────────────────────────────────────────────────────────────────
// The filters of the voice log listing
// ─────────────────────────────────────────────────────────────────────
test('the voice log listing validates its filters', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();
  const listing = (query: string) => request('GET', `/api/jobs/voice-logs?${query}`, { token: fx.adminToken });

  await t.test('the limit must be a positive integer', async () => {
    for (const value of ['0', '-5', 'abc', '1.5']) {
      const res = await listing(`limit=${value}`);
      assertIssue(res, 'query', 'limit', 'limit debe ser un entero positivo');
    }
  });

  await t.test('the offset must be an integer of zero or more', async () => {
    for (const value of ['-1', 'abc', '1.5']) {
      const res = await listing(`offset=${value}`);
      assertIssue(res, 'query', 'offset', 'offset debe ser un entero mayor o igual a 0');
    }
  });

  await t.test('the ids must be positive integers', async () => {
    for (const name of ['course_id', 'academic_year_id']) {
      for (const value of ['abc', '0', '1.5']) {
        const res = await listing(`${name}=${value}`);
        assertIssue(res, 'query', name, `${name} debe ser un entero positivo`);
      }
    }
  });

  await t.test('the dates must be real days', async () => {
    for (const name of ['date_from', 'date_to']) {
      for (const value of ['2026/03/01', 'abc']) {
        const res = await listing(`${name}=${encodeURIComponent(value)}`);
        assertIssue(res, 'query', name, `${name} debe tener formato YYYY-MM-DD`);
      }
    }
  });

  await t.test('a limit above a hundred is capped', async () => {
    await clearVoiceLogs(fx.institutionId);
    await seedVoiceLogs(fx.institutionId, fx.courseId, fx.academicYearId, 'cap', 101);

    const res = await listing('limit=500');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.length, 100, 'the page is capped to a hundred rows');
    assert.equal(res.body.total, 101);
  });

  await t.test('without filters the listing answers the first twenty rows', async () => {
    await clearVoiceLogs(fx.institutionId);
    await seedVoiceLogs(fx.institutionId, fx.courseId, fx.academicYearId, 'defaults', 25);

    const noQuery = await request('GET', '/api/jobs/voice-logs', { token: fx.adminToken });
    assert.equal(noQuery.status, 200, JSON.stringify(noQuery.body));
    assert.equal(noQuery.body.data.length, 20);
    assert.equal(noQuery.body.total, 25);

    const empty = await listing('limit=&offset=&course_id=&academic_year_id=&date_from=&date_to=');
    assert.equal(empty.status, 200, JSON.stringify(empty.body));
    assert.equal(empty.body.data.length, 20);
    assert.equal(empty.body.total, 25);
  });

  await t.test('the filters and the page answer the rows of that course', async () => {
    await clearVoiceLogs(fx.institutionId);
    const ofCourse = await seedVoiceLogs(fx.institutionId, fx.courseId, fx.academicYearId, 'a', 5);
    await seedVoiceLogs(fx.institutionId, fx.secondCourseId, fx.academicYearId, 'b', 3);

    const res = await listing(`course_id=${fx.courseId}&limit=2&offset=1`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(
      res.body.data.map((row: any) => row.job_id),
      [ofCourse[1], ofCourse[2]],
      'the second and the third newest rows of that course come back',
    );
  });
});


// ─────────────────────────────────────────────────────────────────────
// The job id of the path
// ─────────────────────────────────────────────────────────────────────
test('the job id of the path is validated', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();

  await t.test('an id that is not a positive integer reads no queue', async () => {
    for (const id of ['abc', '0', '-1', '1.5']) {
      const res = await request('GET', `/api/jobs/${id}`, { token: fx.adminToken });
      assertIssue(res, 'params', 'id', 'El id del proceso debe ser un entero positivo');
    }
    assert.deepEqual(voiceLookups, [], 'no queue was read');
    assert.deepEqual(photoLookups, [], 'no queue was read');
  });

  await t.test('a confirmation of an id that is not a positive integer changes no row', async () => {
    await seedOneLog(fx.institutionId, fx.courseId, fx.academicYearId, '5001');
    const before = await logRows('5001', fx.institutionId);

    const res = await request('PATCH', '/api/jobs/abc/confirm', { token: fx.adminToken, body: { confirmed: true } });
    assertIssue(res, 'params', 'jobId', 'El id del proceso debe ser un entero positivo');

    assert.deepEqual(await logRows('5001', fx.institutionId), before, 'the row is unchanged');
  });

  await t.test('an existing job answers its state', async () => {
    fakeJobs.set('11', { id: '11', state: 'completed', returnvalue: { records: 2 } });
    fakeJobs.set('12', { id: '12', state: 'failed', failedReason: 'No se pudo transcribir' });
    fakeJobs.set('13', { id: '13', state: 'active' });

    const completed = await request('GET', '/api/jobs/11', { token: fx.adminToken });
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    assert.deepEqual(completed.body, { status: 'completed', result: { records: 2 } });

    const failed = await request('GET', '/api/jobs/12', { token: fx.adminToken });
    assert.equal(failed.status, 422, JSON.stringify(failed.body));
    assert.deepEqual(failed.body, { status: 'failed', error: 'No se pudo transcribir' });

    const active = await request('GET', '/api/jobs/13', { token: fx.adminToken });
    assert.equal(active.status, 200, JSON.stringify(active.body));
    assert.deepEqual(active.body, { status: 'active' });
  });

  await t.test('a job of no queue is not found', async () => {
    const res = await request('GET', '/api/jobs/999999', { token: fx.adminToken });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Job no encontrado');
  });

  await t.test('a caller without the permission is refused before the id', async () => {
    const res = await request('PATCH', '/api/jobs/abc/confirm', { token: fx.readerToken, body: { confirmed: true } });
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });
});


// ─────────────────────────────────────────────────────────────────────
// The body of the job confirmation
// ─────────────────────────────────────────────────────────────────────
test('the job confirmation body is validated', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();

  await t.test('a request without a body is refused', async () => {
    const res = await request('PATCH', '/api/jobs/5001/confirm', { token: fx.adminToken });
    assertIssue(res, 'body', '', 'El cuerpo de la solicitud debe ser un objeto JSON');
  });

  await t.test('confirmed must be a boolean', async () => {
    for (const body of [{}, { confirmed: 'true' }, { confirmed: 1 }, { confirmed: null }]) {
      const res = await request('PATCH', '/api/jobs/5001/confirm', { token: fx.adminToken, body });
      assertIssue(res, 'body', 'confirmed', 'El campo confirmed debe ser booleano');
    }
  });

  await t.test('absenceId must be a positive integer', async () => {
    for (const value of ['5', 0, 1.5]) {
      const res = await request('PATCH', '/api/jobs/5001/confirm', { token: fx.adminToken, body: { confirmed: true, absenceId: value } });
      assertIssue(res, 'body', 'absenceId', 'absenceId debe ser un entero positivo');
    }
  });

  await t.test('a valid body is stored in the row of the caller institution', async () => {
    await seedOneLog(fx.institutionId, fx.courseId, fx.academicYearId, '5001');

    const withAbsence = await request('PATCH', '/api/jobs/5001/confirm', {
      token: fx.adminToken,
      body: { confirmed: true, absenceId: fx.absenceId },
    });
    assert.equal(withAbsence.status, 200, JSON.stringify(withAbsence.body));
    assert.deepEqual(withAbsence.body, { ok: true });
    let rows = await logRows('5001', fx.institutionId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].confirmed, true);
    assert.equal(Number(rows[0].absence_id), fx.absenceId);

    const refused = await request('PATCH', '/api/jobs/5001/confirm', { token: fx.adminToken, body: { confirmed: false } });
    assert.equal(refused.status, 200, JSON.stringify(refused.body));
    rows = await logRows('5001', fx.institutionId);
    assert.equal(rows[0].confirmed, false);
    assert.equal(rows[0].absence_id, null);

    const withoutAbsence = await request('PATCH', '/api/jobs/5001/confirm', {
      token: fx.adminToken,
      body: { confirmed: true, absenceId: null },
    });
    assert.equal(withoutAbsence.status, 200, JSON.stringify(withoutAbsence.body));
    rows = await logRows('5001', fx.institutionId);
    assert.equal(rows[0].confirmed, true);
    assert.equal(rows[0].absence_id, null);
  });

  await t.test('the row of another institution is left alone', async () => {
    await seedOneLog(fx.otherInstitutionId, fx.courseId, fx.academicYearId, '5002');
    const before = await logRows('5002', fx.otherInstitutionId);

    const res = await request('PATCH', '/api/jobs/5002/confirm', { token: fx.adminToken, body: { confirmed: true } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { ok: true });
    assert.deepEqual(await logRows('5002', fx.otherInstitutionId), before, 'the row of the other institution is unchanged');
  });
});


// ─────────────────────────────────────────────────────────────────────
// The fields of the voice and photo uploads
// ─────────────────────────────────────────────────────────────────────
test('the voice and photo uploads validate their fields', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();
  const validFields = { course_id: String(fx.courseId), academic_year_id: String(fx.academicYearId) };
  const VOICE_REQUIRED = 'Debes seleccionar un curso antes de registrar una inasistencia por voz';
  const PHOTO_REQUIRED = 'Debes seleccionar un curso antes de procesar una foto';

  await t.test('the file is required', async () => {
    const voice = await upload('/api/ai/voice-absence', { token: fx.adminToken, fields: validFields });
    assertIssue(voice, 'body', 'audio', 'Audio requerido');

    const photo = await upload('/api/ai/photo-absence', { token: fx.adminToken, fields: validFields });
    assertIssue(photo, 'body', 'image', 'Imagen requerida');
  });

  await t.test('the course and the year of a voice upload must be ids', async () => {
    for (const field of ['course_id', 'academic_year_id']) {
      for (const value of [undefined, '', 'abc', '0', '1.5']) {
        const fields: Record<string, string> = { ...validFields };
        if (value === undefined) delete fields[field];
        else fields[field] = value;

        const res = await upload('/api/ai/voice-absence', {
          token: fx.adminToken,
          parts: [{ field: 'audio', file: audioFile() }],
          fields,
        });
        assertIssue(res, 'body', field, VOICE_REQUIRED);
      }
    }
  });

  await t.test('the course and the year of a photo upload must be ids', async () => {
    for (const field of ['course_id', 'academic_year_id']) {
      for (const value of [undefined, '', 'abc', '0', '1.5']) {
        const fields: Record<string, string> = { ...validFields };
        if (value === undefined) delete fields[field];
        else fields[field] = value;

        const res = await upload('/api/ai/photo-absence', {
          token: fx.adminToken,
          parts: [{ field: 'image', file: imageFile() }],
          fields,
        });
        assertIssue(res, 'body', field, PHOTO_REQUIRED);
      }
    }
  });

  await t.test('the date of a photo must be a real day', async () => {
    for (const value of ['2026/03/01', '2026-02-30', 'abc']) {
      const res = await upload('/api/ai/photo-absence', {
        token: fx.adminToken,
        parts: [{ field: 'image', file: imageFile() }],
        fields: { ...validFields, date: value },
      });
      assertIssue(res, 'body', 'date', 'date debe tener formato YYYY-MM-DD');
    }
  });

  await t.test('without a file and without a course the file message comes first', async () => {
    const res = await upload('/api/ai/voice-absence', { token: fx.adminToken, fields: { note: 'sin archivo' } });
    assertIssue(res, 'body', 'audio', 'Audio requerido');
  });

  await t.test('a valid upload enqueues the job of the caller', async () => {
    const voice = await upload('/api/ai/voice-absence', {
      token: fx.adminToken,
      parts: [{ field: 'audio', file: audioFile() }],
      fields: validFields,
    });
    assert.equal(voice.status, 202, JSON.stringify(voice.body));
    assert.ok(voice.body.jobId, 'the answer names the job');
    assert.equal(voiceAdded.length, 1);
    assert.equal(voiceAdded[0].data.courseId, fx.courseId);
    assert.equal(voiceAdded[0].data.academicYearId, fx.academicYearId);
    assert.equal(voiceAdded[0].data.institutionId, fx.institutionId);

    const photo = await upload('/api/ai/photo-absence', {
      token: fx.adminToken,
      parts: [{ field: 'image', file: imageFile() }],
      fields: { ...validFields, date: '2026-03-02' },
    });
    assert.equal(photo.status, 202, JSON.stringify(photo.body));
    assert.equal(photoAdded.length, 1);
    assert.equal(photoAdded[0].data.courseId, fx.courseId);
    assert.equal(photoAdded[0].data.academicYearId, fx.academicYearId);
    assert.equal(photoAdded[0].data.institutionId, fx.institutionId);
    assert.equal(photoAdded[0].data.date, '2026-03-02');

    const withoutDate = await upload('/api/ai/photo-absence', {
      token: fx.adminToken,
      parts: [{ field: 'image', file: imageFile() }],
      fields: { ...validFields, date: '' },
    });
    assert.equal(withoutDate.status, 202, JSON.stringify(withoutDate.body));
    assert.equal(photoAdded.length, 2);
    assert.equal(photoAdded[1].data.date, undefined);
  });

  await t.test('no refused upload enqueued a job', async () => {
    assert.equal(voiceAdded.length, 1, 'only the valid voice upload was enqueued');
    assert.equal(photoAdded.length, 2, 'only the valid photo uploads were enqueued');
  });
});


// ─────────────────────────────────────────────────────────────────────
// The file of the roster import
// ─────────────────────────────────────────────────────────────────────
test('the roster import requires its file', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();

  await t.test('a request without a file imports nothing', async () => {
    const before = await studentCount(fx.institutionId);

    const multipart = await upload('/api/import/roster', { token: fx.adminToken, fields: { note: 'sin archivo' } });
    assertIssue(multipart, 'body', 'file', 'Archivo requerido');

    const json = await request('POST', '/api/import/roster', { token: fx.adminToken, body: { file: 'x' } });
    assertIssue(json, 'body', 'file', 'Archivo requerido');

    assert.equal(await studentCount(fx.institutionId), before, 'no student was created');
    assert.equal(await eventCount(fx.institutionId, 'RosterImported'), 0, 'no RosterImported event was recorded');
  });

  await t.test('a valid workbook is imported', async () => {
    const res = await upload('/api/import/roster', {
      token: fx.adminToken,
      parts: [{ field: 'file', file: workbookFile(await rosterWorkbook(uniqueName('5TOA'))) }],
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.studentsCreated, 1);
    assert.deepEqual(res.body.errors, []);
  });
});


// ─────────────────────────────────────────────────────────────────────
// The answers that depend on the database keep their shape
// ─────────────────────────────────────────────────────────────────────
test('the answers that depend on the database keep their shape', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();

  await t.test('an enrollment of another institution is not found', async () => {
    const otherEnrollmentId = await createOtherEnrollment(fx);

    const res = await request('GET', `/api/audit-events?enrollment_id=${otherEnrollmentId}`, { token: fx.adminToken });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Matrícula no encontrada');
    assertNoIssues(res);
  });

  await t.test('a file that is not a workbook is refused', async () => {
    const res = await upload('/api/import/roster', {
      token: fx.adminToken,
      parts: [{ field: 'file', file: textFile() }],
    });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Archivo inválido: se espera un libro de Excel .xlsx');
    assertNoIssues(res);
  });

  await t.test('an import without an active year is refused', async () => {
    const res = await upload('/api/import/roster', {
      token: fx.otherToken,
      parts: [{ field: 'file', file: workbookFile(await rosterWorkbook(uniqueName('6TOB'))) }],
    });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, 'No active academic year found');
    assertNoIssues(res);
  });
});

