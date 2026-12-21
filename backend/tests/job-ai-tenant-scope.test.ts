import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import jobsRouter from '../src/controllers/jobs.controller';
import aiRouter from '../src/controllers/ai.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { voiceAbsenceQueue } from '../src/queues/voice-absence.queue';
import { photoAbsenceQueue } from '../src/queues/photo-absence.queue';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_jats_inst_';
const TEST_ROLE_PREFIX = '__test_jats_role_';
const TEST_USER_PREFIX = 'testuser_jats_';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

async function cleanup(): Promise<void> {
  const inst = `${TEST_INST_PREFIX}%`;
  const users = `${TEST_USER_PREFIX}%`;

  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)
        OR course_id IN (SELECT id FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))
        OR academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))`,
    [users, inst],
  );
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`,
    [`${TEST_ROLE_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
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

interface Fixture {
  institutionId: number;
  otherInstitutionId: number;
  academicYearId: number;
  courseId: number;
  secondCourseId: number;
  deletedCourseId: number;
  otherCourseId: number;
  superToken: string;
  adminToken: string;
  scopedToken: string;
  creatorToken: string;
  outsiderToken: string;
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
     VALUES ('CURSO A1', 'Curso A1', 'A', $1, 'MATUTINA', true) RETURNING id`,
    [institutionId],
  );
  const secondCourseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active)
     VALUES ('CURSO A2', $1, 'VESPERTINA', true) RETURNING id`,
    [institutionId],
  );
  const deletedCourseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active, deleted_at)
     VALUES ('CURSO A3', $1, 'MATUTINA', false, now()) RETURNING id`,
    [institutionId],
  );
  const otherCourseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active)
     VALUES ('CURSO B1', $1, 'MATUTINA', true) RETURNING id`,
    [otherInstitutionId],
  );

  const fullRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'absences', true, true, false, false)`,
    [fullRoleId],
  );

  const creatorRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'absences', false, true, false, false)`,
    [creatorRoleId],
  );

  const outsiderRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );

  const [fullRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [fullRoleId]);
  const [creatorRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [creatorRoleId]);
  const [outsiderRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [outsiderRoleId]);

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
  const creator = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: creatorRole.name,
    institutionId,
  });
  const outsider = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: outsiderRole.name,
    institutionId,
  });

  return {
    institutionId,
    otherInstitutionId,
    academicYearId,
    courseId,
    secondCourseId,
    deletedCourseId,
    otherCourseId,
    superToken: superadmin.token,
    adminToken: admin.token,
    scopedToken: scoped.token,
    creatorToken: creator.token,
    outsiderToken: outsider.token,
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
  data?: { institutionId?: number; courseId?: number };
  returnvalue?: unknown;
  failedReason?: string;
}

const voiceAdded: RecordedJob[] = [];
const photoAdded: RecordedJob[] = [];
const voiceLookups: string[] = [];
const photoLookups: string[] = [];
const voiceJobs = new Map<string, FakeJob>();
const photoJobs = new Map<string, FakeJob>();

const realVoiceAdd = (voiceAbsenceQueue as any).add;
const realPhotoAdd = (photoAbsenceQueue as any).add;
const realVoiceGetJob = (voiceAbsenceQueue as any).getJob;
const realPhotoGetJob = (photoAbsenceQueue as any).getJob;

function jobOf(job: FakeJob | undefined) {
  if (!job) return undefined;
  return {
    id: job.id,
    data: job.data,
    returnvalue: job.returnvalue,
    failedReason: job.failedReason,
    getState: async () => job.state,
  };
}

function seedVoice(id: string, job: Omit<FakeJob, 'id'>): void {
  voiceJobs.set(id, { id, ...job });
}

function seedPhoto(id: string, job: Omit<FakeJob, 'id'>): void {
  photoJobs.set(id, { id, ...job });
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
    return jobOf(voiceJobs.get(id));
  };
  (photoAbsenceQueue as any).getJob = async (id: string) => {
    photoLookups.push(id);
    return jobOf(photoJobs.get(id));
  };
}

function restoreQueues(): void {
  (voiceAbsenceQueue as any).add = realVoiceAdd;
  (photoAbsenceQueue as any).add = realPhotoAdd;
  (voiceAbsenceQueue as any).getJob = realVoiceGetJob;
  (photoAbsenceQueue as any).getJob = realPhotoGetJob;
}

function resetLookups(): void {
  voiceLookups.length = 0;
  photoLookups.length = 0;
}

function resetRecorders(): void {
  voiceAdded.length = 0;
  photoAdded.length = 0;
  voiceLookups.length = 0;
  photoLookups.length = 0;
  voiceJobs.clear();
  photoJobs.clear();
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

before(async () => {
  await AppDataSource.initialize();
  await cleanup();
  installQueueRecorders();

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/jobs', jobsRouter);
  app.use('/api/ai', aiRouter);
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
// The permission of the job polling
// ─────────────────────────────────────────────────────────────────────
test('polling a job requires read access to the absences', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();

  await t.test('a role without an absences row is refused and reads no queue', async () => {
    resetLookups();
    const res = await request('GET', '/api/jobs/21', { token: fx.outsiderToken });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Sin permisos para este recurso');
    assert.deepEqual(voiceLookups, [], 'no queue was read');
    assert.deepEqual(photoLookups, [], 'no queue was read');
  });

  await t.test('a role that can create but not read is refused and reads no queue', async () => {
    resetLookups();
    const res = await request('GET', '/api/jobs/21', { token: fx.creatorToken });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Sin permiso de read en absences');
    assert.deepEqual(voiceLookups, [], 'no queue was read');
    assert.deepEqual(photoLookups, [], 'no queue was read');
  });

  await t.test('a caller with read access polls the job of its own course', async () => {
    seedVoice('21', { state: 'active', data: { institutionId: fx.institutionId, courseId: fx.courseId } });

    const res = await request('GET', '/api/jobs/21', { token: fx.scopedToken });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { status: 'active' });
  });

  await t.test('a superadmin that chose the institution polls the job', async () => {
    seedVoice('22', { state: 'active', data: { institutionId: fx.institutionId, courseId: fx.courseId } });

    const res = await request('GET', '/api/jobs/22', { token: fx.superToken, institutionId: fx.institutionId });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { status: 'active' });
  });

  await t.test('the permission is answered before the id is validated', async () => {
    resetLookups();
    const res = await request('GET', '/api/jobs/abc', { token: fx.outsiderToken });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Sin permisos para este recurso');
    assert.deepEqual(voiceLookups, [], 'no queue was read');
    assert.deepEqual(photoLookups, [], 'no queue was read');
  });
});


// ─────────────────────────────────────────────────────────────────────
// The scope of the job result
// ─────────────────────────────────────────────────────────────────────
interface ScopeCase {
  name: string;
  caller: RequestOptions;
  id: string;
  seed: () => void;
  status: number;
  body: unknown;
}

test('a job result is answered only inside the scope of the caller', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();
  const NOT_FOUND = { error: 'Job no encontrado' };

  const cases: ScopeCase[] = [
    {
      name: 'the completed job of the institution comes back',
      caller: { token: fx.adminToken },
      id: '31',
      seed: () => seedVoice('31', {
        state: 'completed',
        returnvalue: { records: 2 },
        data: { institutionId: fx.institutionId, courseId: fx.courseId },
      }),
      status: 200,
      body: { status: 'completed', result: { records: 2 } },
    },
    {
      name: 'the job of another institution is not found',
      caller: { token: fx.adminToken },
      id: '32',
      seed: () => seedVoice('32', {
        state: 'completed',
        returnvalue: { records: 1 },
        data: { institutionId: fx.otherInstitutionId, courseId: fx.otherCourseId },
      }),
      status: 404,
      body: NOT_FOUND,
    },
    {
      name: 'the job of a course outside the scope is not found',
      caller: { token: fx.scopedToken },
      id: '33',
      seed: () => seedPhoto('33', {
        state: 'completed',
        returnvalue: { records: 1 },
        data: { institutionId: fx.institutionId, courseId: fx.secondCourseId },
      }),
      status: 404,
      body: NOT_FOUND,
    },
    {
      name: 'the active job of the scoped course comes back',
      caller: { token: fx.scopedToken },
      id: '34',
      seed: () => seedPhoto('34', {
        state: 'active',
        data: { institutionId: fx.institutionId, courseId: fx.courseId },
      }),
      status: 200,
      body: { status: 'active' },
    },
    {
      name: 'the failed job of another institution answers nothing of its failure',
      caller: { token: fx.adminToken },
      id: '35',
      seed: () => seedVoice('35', {
        state: 'failed',
        failedReason: 'No se pudo transcribir',
        data: { institutionId: fx.otherInstitutionId, courseId: fx.otherCourseId },
      }),
      status: 404,
      body: NOT_FOUND,
    },
    {
      name: 'a superadmin that chose the institution of the job reads it',
      caller: { token: fx.superToken, institutionId: fx.institutionId },
      id: '36',
      seed: () => seedVoice('36', {
        state: 'active',
        data: { institutionId: fx.institutionId, courseId: fx.courseId },
      }),
      status: 200,
      body: { status: 'active' },
    },
    {
      name: 'a superadmin that chose another institution does not read it',
      caller: { token: fx.superToken, institutionId: fx.otherInstitutionId },
      id: '37',
      seed: () => seedVoice('37', {
        state: 'active',
        data: { institutionId: fx.institutionId, courseId: fx.courseId },
      }),
      status: 404,
      body: NOT_FOUND,
    },
    {
      name: 'a job whose data names no institution is not found',
      caller: { token: fx.adminToken },
      id: '38',
      seed: () => seedVoice('38', { state: 'active', data: { courseId: fx.courseId } }),
      status: 404,
      body: NOT_FOUND,
    },
    {
      name: 'the photo job of the caller answers when the voice job of that id is foreign',
      caller: { token: fx.adminToken },
      id: '39',
      seed: () => {
        seedVoice('39', {
          state: 'completed',
          returnvalue: { from: 'voice' },
          data: { institutionId: fx.otherInstitutionId, courseId: fx.otherCourseId },
        });
        seedPhoto('39', {
          state: 'active',
          data: { institutionId: fx.institutionId, courseId: fx.courseId },
        });
      },
      status: 200,
      body: { status: 'active' },
    },
    {
      name: 'the voice job of the caller answers when both queues hold that id',
      caller: { token: fx.adminToken },
      id: '40',
      seed: () => {
        seedVoice('40', {
          state: 'active',
          data: { institutionId: fx.institutionId, courseId: fx.courseId },
        });
        seedPhoto('40', {
          state: 'completed',
          returnvalue: { from: 'photo' },
          data: { institutionId: fx.institutionId, courseId: fx.courseId },
        });
      },
      status: 200,
      body: { status: 'active' },
    },
  ];

  const outOfScopeBodies: unknown[] = [];

  for (const scopeCase of cases) {
    await t.test(scopeCase.name, async () => {
      resetRecorders();
      scopeCase.seed();

      const res = await request('GET', `/api/jobs/${scopeCase.id}`, scopeCase.caller);
      assert.equal(res.status, scopeCase.status, JSON.stringify(res.body));
      assert.deepEqual(res.body, scopeCase.body);
      if (scopeCase.status === 404) outOfScopeBodies.push(res.body);
    });
  }

  await t.test('an out-of-scope job answers exactly what an id that no queue holds answers', async () => {
    resetRecorders();
    const missing = await request('GET', '/api/jobs/999999', { token: fx.adminToken });
    assert.equal(missing.status, 404, JSON.stringify(missing.body));

    assert.equal(outOfScopeBodies.length, cases.filter(c => c.status === 404).length, 'every refused case was recorded');
    for (const body of outOfScopeBodies) assert.deepEqual(body, missing.body);
  });
});


// ─────────────────────────────────────────────────────────────────────
// The course of the uploads
// ─────────────────────────────────────────────────────────────────────
interface UploadCase {
  name: string;
  caller: RequestOptions;
  courseId: number;
  status: number;
}

test('an upload enqueues only a course inside the scope of the caller', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();

  const cases: UploadCase[] = [
    {
      name: 'a course of the institution outside the scope is not found',
      caller: { token: fx.scopedToken },
      courseId: fx.secondCourseId,
      status: 404,
    },
    {
      name: 'the course of the scope is enqueued',
      caller: { token: fx.scopedToken },
      courseId: fx.courseId,
      status: 202,
    },
    {
      name: 'a course of another institution is not found',
      caller: { token: fx.adminToken },
      courseId: fx.otherCourseId,
      status: 404,
    },
    {
      name: 'a deleted course of the institution is not found',
      caller: { token: fx.adminToken },
      courseId: fx.deletedCourseId,
      status: 404,
    },
    {
      name: 'another course of the institution is enqueued',
      caller: { token: fx.adminToken },
      courseId: fx.secondCourseId,
      status: 202,
    },
    {
      name: 'a course of another institution is not found for a superadmin that chose this one',
      caller: { token: fx.superToken, institutionId: fx.institutionId },
      courseId: fx.otherCourseId,
      status: 404,
    },
  ];

  const endpoints = [
    { path: '/api/ai/voice-absence', field: 'audio', file: audioFile(), added: voiceAdded },
    { path: '/api/ai/photo-absence', field: 'image', file: imageFile(), added: photoAdded },
  ];

  for (const endpoint of endpoints) {
    for (const uploadCase of cases) {
      await t.test(`${endpoint.path}: ${uploadCase.name}`, async () => {
        resetRecorders();

        const res = await upload(endpoint.path, {
          token: uploadCase.caller.token,
          institutionId: uploadCase.caller.institutionId,
          parts: [{ field: endpoint.field, file: endpoint.file }],
          fields: {
            course_id: String(uploadCase.courseId),
            academic_year_id: String(fx.academicYearId),
          },
        });

        assert.equal(res.status, uploadCase.status, JSON.stringify(res.body));
        if (uploadCase.status === 404) {
          assert.equal(res.body.error, 'Curso no encontrado');
          assert.equal(voiceAdded.length + photoAdded.length, 0, 'no job was enqueued');
        } else {
          assert.ok(res.body.jobId, 'the answer names the job');
          assert.equal(endpoint.added.length, 1, 'one job was enqueued');
          assert.equal(endpoint.added[0].data.institutionId, fx.institutionId);
          assert.equal(endpoint.added[0].data.courseId, uploadCase.courseId);
        }
      });
    }
  }
});


// ─────────────────────────────────────────────────────────────────────
// The institution a superadmin has to choose
// ─────────────────────────────────────────────────────────────────────
test('a superadmin that chose no institution is asked for one', async (t) => {
  await cleanup();
  resetRecorders();
  const fx = await createFixture();
  const fields = {
    course_id: String(fx.courseId),
    academic_year_id: String(fx.academicYearId),
  };

  await t.test('polling a job', async () => {
    const res = await request('GET', '/api/jobs/51', { token: fx.superToken });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Selecciona una institución');
    assert.deepEqual(voiceLookups, [], 'no queue was read');
    assert.deepEqual(photoLookups, [], 'no queue was read');
  });

  await t.test('the voice upload', async () => {
    const res = await upload('/api/ai/voice-absence', {
      token: fx.superToken,
      parts: [{ field: 'audio', file: audioFile() }],
      fields,
    });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Selecciona una institución');
    assert.equal(voiceAdded.length, 0, 'no job was enqueued');
  });

  await t.test('the photo upload', async () => {
    const res = await upload('/api/ai/photo-absence', {
      token: fx.superToken,
      parts: [{ field: 'image', file: imageFile() }],
      fields,
    });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Selecciona una institución');
    assert.equal(photoAdded.length, 0, 'no job was enqueued');
  });
});
