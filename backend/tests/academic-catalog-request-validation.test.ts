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
import academicYearRouter from '../src/controllers/academic-year.controller';
import courseRouter from '../src/controllers/course.controller';
import courseAcademicYearRouter from '../src/controllers/course-academic-year.controller';
import quarterRouter from '../src/controllers/quarter.controller';
import institutionRouter from '../src/controllers/institution.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_acrv_inst_';
const TEST_ROLE_PREFIX = '__test_acrv_role_';
const TEST_USER_PREFIX = 'testuser_acrv_';

const ID_INVALID = 'El id debe ser un entero positivo';
const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
const IS_ACTIVE_INVALID = 'isActive debe ser true o false';
const START_DATE_INVALID = 'La fecha de inicio debe ser una fecha válida (YYYY-MM-DD)';
const END_DATE_INVALID = 'La fecha de fin debe ser una fecha válida (YYYY-MM-DD)';
const PERIOD_DATES_REQUIRED = 'El período debe tener fecha de inicio y fecha de fin.';
const PERIOD_NAME_EMPTY = 'El nombre del período no puede estar vacío';
const PERIOD_NAME_TOO_LONG = 'El nombre del período no puede superar 60 caracteres';
const SEQUENCE_INVALID = 'sequenceNumber debe ser un entero positivo';
const DESCRIPTION_INVALID = 'La descripción debe ser texto';
const COLOR_INVALID = 'El color debe tener formato #RRGGBB';
const LOGO_REQUIRED = 'Logo requerido';
const LOGO_TYPE_INVALID = 'Solo se permiten imágenes JPG, PNG, WEBP o SVG';

const LOGOS_DIR = path.join(process.cwd(), 'uploads', 'logos');

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;
let filesBefore = new Set<string>();

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

function listLogos(): Set<string> {
  if (!fs.existsSync(LOGOS_DIR)) return new Set();
  return new Set(fs.readdirSync(LOGOS_DIR).map(name => path.join(LOGOS_DIR, name)));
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

  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)
        OR course_id IN (SELECT id FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))
        OR academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))`,
    [`${TEST_USER_PREFIX}%`, `${TEST_INST_PREFIX}%`],
  );
  await byInstitution('quarters');
  await byInstitution('course_academic_years');
  await byInstitution('withdrawal_reasons');
  await byInstitution('academic_years');
  await byInstitution('courses');
  await AppDataSource.query(
    `DELETE FROM user_modules WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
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

interface Fixture {
  token: string;
  scopedToken: string;
  institutionId: number;
  institutionName: string;
  otherInstitutionId: number;
  academicYearId: number;
  otherAcademicYearId: number;
  courseId: number;
  secondCourseId: number;
  linkId: number;
  quarterId: number;
  openQuarterId: number;
}

async function createFixture(): Promise<Fixture> {
  const institutionName = uniqueName(TEST_INST_PREFIX);
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active, primary_color, secondary_color)
     VALUES ($1, true, '#123456', '#654321') RETURNING id`,
    [institutionName],
  );
  const otherInstitutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );

  const academicYearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
    [`Y${++counter}`, institutionId],
  );
  const otherAcademicYearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
    [`Y${++counter}`, otherInstitutionId],
  );

  const quarterId = await insertRow(
    `INSERT INTO quarters (academic_year_id, institution_id, name, sequence_number, start_date, end_date, description, is_active)
     VALUES ($1, $2, 'Primer Trimestre', 1, '2026-01-01', '2026-03-31', 'Original', true) RETURNING id`,
    [academicYearId, institutionId],
  );
  await insertRow(
    `INSERT INTO quarters (academic_year_id, institution_id, name, sequence_number, start_date, end_date, description, is_active)
     VALUES ($1, $2, 'Segundo Trimestre', 2, '2026-06-01', '2026-08-31', null, true) RETURNING id`,
    [academicYearId, institutionId],
  );
  const openQuarterId = await insertRow(
    `INSERT INTO quarters (academic_year_id, institution_id, name, sequence_number, start_date, end_date, description, is_active)
     VALUES ($1, $2, 'Tercer Trimestre', 3, null, null, null, true) RETURNING id`,
    [academicYearId, institutionId],
  );

  const courseId = await insertRow(
    `INSERT INTO courses (name, full_name, section, institution_id, shift, is_active)
     VALUES ('CURSO BASE', 'Curso Base', 'A', $1, 'MATUTINA', true) RETURNING id`,
    [institutionId],
  );
  const secondCourseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active)
     VALUES ('OTRO CURSO', $1, 'VESPERTINA', true) RETURNING id`,
    [institutionId],
  );
  await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active)
     VALUES ('CURSO AJENO', $1, 'MATUTINA', true) RETURNING id`,
    [otherInstitutionId],
  );

  const linkId = await insertRow(
    `INSERT INTO course_academic_years (course_id, academic_year_id, institution_id, teacher, is_active)
     VALUES ($1, $2, $3, 'Docente Original', true) RETURNING id`,
    [courseId, academicYearId, institutionId],
  );

  const roleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'academic_years', true, false, false, false),
            ($1, 'courses', true, false, false, false),
            ($1, 'institutions', true, false, false, false)`,
    [roleId],
  );
  const role = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [roleId]);

  const superadmin = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });
  const scoped = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: role[0].name,
    institutionId,
  });

  return {
    token: superadmin.token,
    scopedToken: scoped.token,
    institutionId,
    institutionName,
    otherInstitutionId,
    academicYearId,
    otherAcademicYearId,
    courseId,
    secondCourseId,
    linkId,
    quarterId,
    openQuarterId,
  };
}

interface Answer { status: number; body: any }

async function request(
  fx: Fixture,
  method: string,
  urlPath: string,
  opts: { body?: unknown; token?: string } = {},
): Promise<Answer> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token ?? fx.token}`,
    'X-Institution-Id': String(fx.institutionId),
  };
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
  fx: Fixture,
  urlPath: string,
  parts: Array<{ field: string; file: File }>,
  extraFields: Record<string, string> = {},
): Promise<Answer> {
  const form = new FormData();
  for (const part of parts) form.append(part.field, part.file);
  for (const [key, value] of Object.entries(extraFields)) form.append(key, value);
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${fx.token}`,
      'X-Institution-Id': String(fx.institutionId),
    },
    body: form,
  });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}

function pngFile(name = 'logo.png'): File {
  return new File([new Uint8Array(1024)], name, { type: 'image/png' });
}

function textFile(name = 'nota.txt'): File {
  return new File([new Uint8Array(16)], name, { type: 'text/plain' });
}

function assertValidationIssue(res: Answer, location: string, pathValue: string, error: string): void {
  assert.equal(res.status, 400, `status of ${JSON.stringify(res.body)}`);
  assert.equal(res.body?.error, error);
  assert.ok(Array.isArray(res.body?.issues), 'the answer carries issues');
  assert.equal(res.body.issues[0].location, location);
  assert.equal(res.body.issues[0].path, pathValue);
}

function assertNoIssues(res: Answer): void {
  assert.equal(res.body?.issues, undefined, 'the answer carries no issues');
  assert.equal(res.body?.issues, undefined);
}

async function institutionRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, name, is_active, logo_url, primary_color, secondary_color FROM institutions WHERE id = $1`,
    [id],
  );
  return row;
}

async function academicYearRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, name, institution_id, start_date::text AS start_date, end_date::text AS end_date, is_active, deleted_at::text AS deleted_at
       FROM academic_years WHERE id = $1`,
    [id],
  );
  return row;
}

async function academicYearCount(institutionId: number): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT COUNT(*)::int AS count FROM academic_years WHERE institution_id = $1`,
    [institutionId],
  );
  return Number(row.count);
}

async function courseRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, name, full_name, section, institution_id, shift, is_active, deleted_at::text AS deleted_at
       FROM courses WHERE id = $1`,
    [id],
  );
  return row;
}

async function courseCount(institutionId: number): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT COUNT(*)::int AS count FROM courses WHERE institution_id = $1`,
    [institutionId],
  );
  return Number(row.count);
}

async function linkRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, course_id, academic_year_id, teacher, is_active, deleted_at::text AS deleted_at
       FROM course_academic_years WHERE id = $1`,
    [id],
  );
  return row;
}

async function linkRows(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, course_id, academic_year_id, teacher, is_active
       FROM course_academic_years WHERE institution_id = $1 AND deleted_at IS NULL ORDER BY id`,
    [institutionId],
  );
}

async function quarterRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, academic_year_id, name, sequence_number, start_date::text AS start_date, end_date::text AS end_date, description, is_active
       FROM quarters WHERE id = $1`,
    [id],
  );
  return row;
}

async function quarterRows(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, academic_year_id, name, sequence_number, start_date::text AS start_date, end_date::text AS end_date, description, is_active
       FROM quarters WHERE institution_id = $1 AND deleted_at IS NULL ORDER BY id`,
    [institutionId],
  );
}

async function quarterCount(institutionId: number): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT COUNT(*)::int AS count FROM quarters WHERE institution_id = $1 AND deleted_at IS NULL`,
    [institutionId],
  );
  return Number(row.count);
}

async function institutionCountByPrefix(prefix: string): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT COUNT(*)::int AS count FROM institutions WHERE name LIKE $1`,
    [`${prefix}%`],
  );
  return Number(row.count);
}

async function withdrawalReasonCountByPrefix(prefix: string): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT COUNT(*)::int AS count FROM withdrawal_reasons
      WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${prefix}%`],
  );
  return Number(row.count);
}

before(async () => {
  await AppDataSource.initialize();
  filesBefore = listLogos();

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/academic-years', academicYearRouter);
  app.use('/api/courses', courseRouter);
  app.use('/api/course-academic-year', courseAcademicYearRouter);
  app.use('/api/quarters', quarterRouter);
  app.use('/api/institutions', institutionRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await cleanup();
  for (const file of listLogos()) {
    if (!filesBefore.has(file)) fs.rmSync(file, { force: true });
  }
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(cleanup);

// ─────────────────────────────────────────────────────────────────────
// The id of the path
// ─────────────────────────────────────────────────────────────────────
test('an id that is not a positive integer is rejected before the record is touched', async (t) => {
  const badIds = ['abc', '0', '-3', '1.5'];

  await t.test('every route with an id', async () => {
    const fx = await createFixture();
    const before = {
      year: await academicYearRow(fx.academicYearId),
      course: await courseRow(fx.courseId),
      quarter: await quarterRow(fx.quarterId),
      institution: await institutionRow(fx.institutionId),
      link: await linkRow(fx.linkId),
    };

    const routes: Array<{ name: string; method: string; url: string; body?: unknown }> = [
      { name: 'PUT academic years', method: 'PUT', url: '/api/academic-years/{id}', body: { name: 'Renombrado' } },
      { name: 'DELETE academic years', method: 'DELETE', url: '/api/academic-years/{id}' },
      { name: 'PUT courses', method: 'PUT', url: '/api/courses/{id}', body: { name: 'cambio' } },
      { name: 'DELETE courses', method: 'DELETE', url: '/api/courses/{id}' },
      { name: 'PUT course-academic-year', method: 'PUT', url: '/api/course-academic-year/{id}', body: { teacher: 'Cambio' } },
      { name: 'PUT quarters', method: 'PUT', url: '/api/quarters/{id}', body: { startDate: '2026-04-01', endDate: '2026-04-30', name: 'Renombrado' } },
      { name: 'DELETE quarters', method: 'DELETE', url: '/api/quarters/{id}' },
      { name: 'PUT institutions', method: 'PUT', url: '/api/institutions/{id}', body: { name: uniqueName(TEST_INST_PREFIX) } },
      { name: 'DELETE institutions', method: 'DELETE', url: '/api/institutions/{id}' },
    ];

    for (const id of badIds) {
      for (const route of routes) {
        const res = await request(fx, route.method, route.url.replace('{id}', id), { body: route.body });
        assertValidationIssue(res, 'params', 'id', ID_INVALID);
      }
    }

    assert.deepEqual(await academicYearRow(fx.academicYearId), before.year, 'the academic year is unchanged');
    assert.deepEqual(await courseRow(fx.courseId), before.course, 'the course is unchanged');
    assert.deepEqual(await quarterRow(fx.quarterId), before.quarter, 'the quarter is unchanged');
    assert.deepEqual(await institutionRow(fx.institutionId), before.institution, 'the institution is unchanged');
    assert.deepEqual(await linkRow(fx.linkId), before.link, 'the link is unchanged');
  });

  await t.test('an upload on a bad id writes no file', async () => {
    const fx = await createFixture();
    const filesBeforeUpload = listLogos();
    const before = await institutionRow(fx.institutionId);

    const res = await upload(fx, '/api/institutions/abc/logo/upload', [{ field: 'logo', file: pngFile() }]);
    assertValidationIssue(res, 'params', 'id', ID_INVALID);

    assert.deepEqual([...listLogos()].sort(), [...filesBeforeUpload].sort(), 'no new file was written');
    assert.deepEqual(await institutionRow(fx.institutionId), before, 'the institution is unchanged');
  });

  await t.test('a valid id that does not exist keeps the 404 of today', async () => {
    const fx = await createFixture();
    const cases: Array<{ name: string; method: string; url: string; body: unknown; error: string }> = [
      { name: 'academic year', method: 'PUT', url: '/api/academic-years/99999999', body: { name: 'X' }, error: 'Año lectivo no encontrado' },
      { name: 'course', method: 'PUT', url: '/api/courses/99999999', body: { name: 'X' }, error: 'Curso no encontrado' },
      { name: 'course-academic-year', method: 'PUT', url: '/api/course-academic-year/99999999', body: { teacher: 'T' }, error: 'Asignación no encontrada' },
      { name: 'quarter', method: 'PUT', url: '/api/quarters/99999999', body: { description: 'X' }, error: 'Trimestre no encontrado' },
      { name: 'institution', method: 'PUT', url: '/api/institutions/99999999', body: { name: uniqueName(TEST_INST_PREFIX) }, error: 'Institución no encontrada' },
    ];
    for (const c of cases) {
      const res = await request(fx, c.method, c.url, { body: c.body });
      assert.equal(res.status, 404, c.name);
      assert.equal(res.body?.error, c.error, c.name);
      assertNoIssues(res);
    }
  });

  await t.test('the permission check still answers 403 first', async () => {
    const fx = await createFixture();

    const del = await request(fx, 'DELETE', '/api/courses/abc', { token: fx.scopedToken });
    assert.equal(del.status, 403);
    assert.equal(del.body?.error, 'Solo un superadmin puede borrar cursos');

    const put = await request(fx, 'PUT', '/api/quarters/abc', { token: fx.scopedToken, body: { description: 'X' } });
    assert.equal(put.status, 403);
    assert.ok(typeof put.body?.error === 'string');
  });
});

// ─────────────────────────────────────────────────────────────────────
// The academic year body
// ─────────────────────────────────────────────────────────────────────
test('an academic year body that is not valid is rejected and writes nothing', async (t) => {
  const NAME_REQUIRED = 'El nombre del año lectivo es obligatorio';

  await t.test('a request without a body', async () => {
    const fx = await createFixture();
    const beforeYears = await academicYearCount(fx.institutionId);
    const beforeQuarters = await quarterCount(fx.institutionId);
    const beforeYear = await academicYearRow(fx.academicYearId);

    const post = await request(fx, 'POST', '/api/academic-years');
    assertValidationIssue(post, 'body', '', BODY_NOT_OBJECT);
    const put = await request(fx, 'PUT', `/api/academic-years/${fx.academicYearId}`);
    assertValidationIssue(put, 'body', '', BODY_NOT_OBJECT);

    assert.equal(await academicYearCount(fx.institutionId), beforeYears, 'no academic year was created');
    assert.equal(await quarterCount(fx.institutionId), beforeQuarters, 'no quarter was created');
    assert.deepEqual(await academicYearRow(fx.academicYearId), beforeYear, 'the active year is unchanged');
  });

  await t.test('a missing, null, numeric, empty or blank name on POST', async () => {
    const fx = await createFixture();
    const beforeYears = await academicYearCount(fx.institutionId);
    const beforeQuarters = await quarterCount(fx.institutionId);
    const beforeYear = await academicYearRow(fx.academicYearId);

    const bodies: Array<[string, unknown]> = [
      ['missing', { startDate: '2026-01-01', endDate: '2026-12-31' }],
      ['null', { name: null }],
      ['numeric', { name: 42 }],
      ['empty', { name: '' }],
      ['blank', { name: '   ' }],
    ];
    for (const [label, body] of bodies) {
      const res = await request(fx, 'POST', '/api/academic-years', { body });
      assertValidationIssue(res, 'body', 'name', NAME_REQUIRED);
      assert.equal(res.status, 400, label);
    }

    assert.equal(await academicYearCount(fx.institutionId), beforeYears, 'no academic year was created');
    assert.equal(await quarterCount(fx.institutionId), beforeQuarters, 'no quarter was created');
    assert.deepEqual(await academicYearRow(fx.academicYearId), beforeYear, 'the active year is unchanged');
  });

  await t.test('an empty, blank or numeric name on PUT', async () => {
    const fx = await createFixture();
    const before = await academicYearRow(fx.academicYearId);

    for (const name of ['', '   ', 42]) {
      const res = await request(fx, 'PUT', `/api/academic-years/${fx.academicYearId}`, { body: { name } });
      assertValidationIssue(res, 'body', 'name', NAME_REQUIRED);
    }

    assert.deepEqual(await academicYearRow(fx.academicYearId), before, 'the year is unchanged');
  });

  await t.test('an invalid start date on POST and PUT', async () => {
    const fx = await createFixture();
    const beforeYear = await academicYearRow(fx.academicYearId);
    const beforeYears = await academicYearCount(fx.institutionId);

    for (const startDate of ['2026/03/01', '2026-02-30', '', 42]) {
      const post = await request(fx, 'POST', '/api/academic-years', { body: { name: 'Año nuevo', startDate } });
      assertValidationIssue(post, 'body', 'startDate', START_DATE_INVALID);

      const put = await request(fx, 'PUT', `/api/academic-years/${fx.academicYearId}`, { body: { startDate } });
      assertValidationIssue(put, 'body', 'startDate', START_DATE_INVALID);
    }

    assert.equal(await academicYearCount(fx.institutionId), beforeYears, 'no academic year was created');
    assert.deepEqual(await academicYearRow(fx.academicYearId), beforeYear, 'the year is unchanged');
  });

  await t.test('an invalid end date on POST and PUT', async () => {
    const fx = await createFixture();
    const beforeYear = await academicYearRow(fx.academicYearId);
    const beforeYears = await academicYearCount(fx.institutionId);

    for (const endDate of ['2026/03/01', '2026-02-30', '', 42]) {
      const post = await request(fx, 'POST', '/api/academic-years', { body: { name: 'Año nuevo', endDate } });
      assertValidationIssue(post, 'body', 'endDate', END_DATE_INVALID);

      const put = await request(fx, 'PUT', `/api/academic-years/${fx.academicYearId}`, { body: { endDate } });
      assertValidationIssue(put, 'body', 'endDate', END_DATE_INVALID);
    }

    assert.equal(await academicYearCount(fx.institutionId), beforeYears, 'no academic year was created');
    assert.deepEqual(await academicYearRow(fx.academicYearId), beforeYear, 'the year is unchanged');
  });

  await t.test('isActive must be a JSON boolean', async () => {
    const fx = await createFixture();
    const before = await academicYearRow(fx.academicYearId);

    for (const isActive of ['yes', 1]) {
      const res = await request(fx, 'PUT', `/api/academic-years/${fx.academicYearId}`, { body: { isActive } });
      assertValidationIssue(res, 'body', 'isActive', IS_ACTIVE_INVALID);
    }

    assert.deepEqual(await academicYearRow(fx.academicYearId), before, 'the year is unchanged');
  });

  await t.test('null dates are accepted and stored as null', async () => {
    const fx = await createFixture();

    const post = await request(fx, 'POST', '/api/academic-years', {
      body: { name: 'Año sin fechas', startDate: null, endDate: null },
    });
    assert.equal(post.status, 201, JSON.stringify(post.body));
    const created = await academicYearRow(Number(post.body.id));
    assert.equal(created.start_date, null);
    assert.equal(created.end_date, null);

    const put = await request(fx, 'PUT', `/api/academic-years/${fx.academicYearId}`, {
      body: { name: 'Año editado', startDate: null, endDate: null },
    });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const updated = await academicYearRow(fx.academicYearId);
    assert.equal(updated.start_date, null);
    assert.equal(updated.end_date, null);
  });
});

// ─────────────────────────────────────────────────────────────────────
// The course body
// ─────────────────────────────────────────────────────────────────────
test('a course body that is not valid is rejected and writes nothing', async (t) => {
  const NAME_REQUIRED = 'El nombre del curso es obligatorio';
  const SHIFT_INVALID = 'Jornada inválida';
  const SECTION_TOO_LONG = 'La sección no puede superar 10 caracteres';

  await t.test('a request without a body', async () => {
    const fx = await createFixture();
    const post = await request(fx, 'POST', '/api/courses');
    assertValidationIssue(post, 'body', '', BODY_NOT_OBJECT);
    const put = await request(fx, 'PUT', `/api/courses/${fx.courseId}`);
    assertValidationIssue(put, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('the name is required on POST and PUT', async () => {
    const fx = await createFixture();
    const before = await courseRow(fx.courseId);
    const beforeCount = await courseCount(fx.institutionId);

    const postBodies: unknown[] = [
      {},
      { name: null },
      { name: 42 },
      { name: '' },
      { name: '   ' },
    ];
    for (const body of postBodies) {
      const res = await request(fx, 'POST', '/api/courses', { body });
      assertValidationIssue(res, 'body', 'name', NAME_REQUIRED);
    }
    for (const name of ['', '   ', 42]) {
      const res = await request(fx, 'PUT', `/api/courses/${fx.courseId}`, { body: { name } });
      assertValidationIssue(res, 'body', 'name', NAME_REQUIRED);
    }

    assert.equal(await courseCount(fx.institutionId), beforeCount, 'no course was created');
    assert.deepEqual(await courseRow(fx.courseId), before, 'the course is unchanged');
  });

  await t.test('fullName must be text', async () => {
    const fx = await createFixture();
    const before = await courseRow(fx.courseId);

    const post = await request(fx, 'POST', '/api/courses', { body: { name: 'Octavo', fullName: 42 } });
    assertValidationIssue(post, 'body', 'fullName', 'El nombre completo debe ser texto');
    const put = await request(fx, 'PUT', `/api/courses/${fx.courseId}`, { body: { fullName: 42 } });
    assertValidationIssue(put, 'body', 'fullName', 'El nombre completo debe ser texto');

    assert.deepEqual(await courseRow(fx.courseId), before, 'the course is unchanged');
  });

  await t.test('section must be text of at most 10 characters', async () => {
    const fx = await createFixture();
    const before = await courseRow(fx.courseId);

    const numeric = await request(fx, 'POST', '/api/courses', { body: { name: 'Octavo', section: 42 } });
    assertValidationIssue(numeric, 'body', 'section', 'La sección debe ser texto');
    const numericPut = await request(fx, 'PUT', `/api/courses/${fx.courseId}`, { body: { section: 42 } });
    assertValidationIssue(numericPut, 'body', 'section', 'La sección debe ser texto');

    for (const method of ['POST', 'PUT'] as const) {
      const url = method === 'POST' ? '/api/courses' : `/api/courses/${fx.courseId}`;
      const body = method === 'POST'
        ? { name: 'Octavo', section: 'ABCDEFGHIJK' }
        : { section: 'ABCDEFGHIJK' };
      const res = await request(fx, method, url, { body });
      assertValidationIssue(res, 'body', 'section', SECTION_TOO_LONG);
    }

    assert.deepEqual(await courseRow(fx.courseId), before, 'the course is unchanged');
  });

  await t.test('shift must be one of the allowed shifts', async () => {
    const fx = await createFixture();
    const before = await courseRow(fx.courseId);
    const beforeCount = await courseCount(fx.institutionId);

    for (const shift of ['NOCHE', '', null, 42]) {
      const post = await request(fx, 'POST', '/api/courses', { body: { name: 'Octavo', shift } });
      assertValidationIssue(post, 'body', 'shift', SHIFT_INVALID);

      const put = await request(fx, 'PUT', `/api/courses/${fx.courseId}`, { body: { shift } });
      assertValidationIssue(put, 'body', 'shift', SHIFT_INVALID);
    }

    assert.equal(await courseCount(fx.institutionId), beforeCount, 'no course was created');
    assert.deepEqual(await courseRow(fx.courseId), before, 'the course is unchanged');
  });

  await t.test('isActive must be a JSON boolean on PUT', async () => {
    const fx = await createFixture();
    const before = await courseRow(fx.courseId);

    const res = await request(fx, 'PUT', `/api/courses/${fx.courseId}`, { body: { isActive: 'yes' } });
    assertValidationIssue(res, 'body', 'isActive', IS_ACTIVE_INVALID);

    assert.deepEqual(await courseRow(fx.courseId), before, 'the course is unchanged');
  });

  await t.test('a valid body still stores the upper-cased values', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'POST', '/api/courses', { body: { name: 'octavo', shift: 'vespertina', section: 'b' } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.name, 'OCTAVO');
    assert.equal(res.body.shift, 'VESPERTINA');
    assert.equal(res.body.section, 'B');
    const row = await courseRow(Number(res.body.id));
    assert.equal(row.name, 'OCTAVO');
    assert.equal(row.shift, 'VESPERTINA');
    assert.equal(row.section, 'B');
  });
});

// ─────────────────────────────────────────────────────────────────────
// The list filters of the course-year links
// ─────────────────────────────────────────────────────────────────────
test('the list filters of the course-year links are validated', async (t) => {
  await t.test('an invalid id is rejected', async () => {
    const fx = await createFixture();
    for (const name of ['course_id', 'academic_year_id']) {
      for (const value of ['abc', '0', '1.5']) {
        const res = await request(fx, 'GET', `/api/course-academic-year?${name}=${encodeURIComponent(value)}`);
        assertValidationIssue(res, 'query', name, `${name} debe ser un entero positivo`);
      }
    }
  });

  await t.test('empty parameters are ignored', async () => {
    const fx = await createFixture();
    await AppDataSource.query(
      `INSERT INTO course_academic_years (course_id, academic_year_id, institution_id, teacher, is_active)
       VALUES ($1, $2, $3, 'Segundo', true)`,
      [fx.secondCourseId, fx.academicYearId, fx.institutionId],
    );

    const res = await request(fx, 'GET', '/api/course-academic-year?course_id=&academic_year_id=');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.length, 2);
  });

  await t.test('a repeated parameter uses its first value', async () => {
    const fx = await createFixture();
    await AppDataSource.query(
      `INSERT INTO course_academic_years (course_id, academic_year_id, institution_id, teacher, is_active)
       VALUES ($1, $2, $3, 'Segundo', true)`,
      [fx.secondCourseId, fx.academicYearId, fx.institutionId],
    );

    const res = await request(fx, 'GET', `/api/course-academic-year?course_id=${fx.courseId}&course_id=${fx.secondCourseId}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.length, 1);
    assert.equal(Number(res.body[0].courseId), fx.courseId);
  });

  await t.test('a valid filter lists only the matching links', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', `/api/course-academic-year?course_id=${fx.courseId}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.length, 1);
    assert.equal(Number(res.body[0].courseId), fx.courseId);
  });
});

// ─────────────────────────────────────────────────────────────────────
// The body of the course-year link
// ─────────────────────────────────────────────────────────────────────
test('a course-year link body that is not valid is rejected and writes nothing', async (t) => {
  const COURSE_REQUIRED = 'El curso es obligatorio';
  const YEAR_REQUIRED = 'El año lectivo es obligatorio';
  const TEACHER_TEXT = 'El docente debe ser texto';

  await t.test('a request without a body', async () => {
    const fx = await createFixture();
    const post = await request(fx, 'POST', '/api/course-academic-year');
    assertValidationIssue(post, 'body', '', BODY_NOT_OBJECT);
    const put = await request(fx, 'PUT', `/api/course-academic-year/${fx.linkId}`);
    assertValidationIssue(put, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('courseId must be a positive JSON integer', async () => {
    const fx = await createFixture();
    const before = await linkRows(fx.institutionId);

    const bodies: unknown[] = [
      { academicYearId: fx.academicYearId },
      { courseId: null, academicYearId: fx.academicYearId },
      { courseId: '12', academicYearId: fx.academicYearId },
      { courseId: 0, academicYearId: fx.academicYearId },
      { courseId: 1.5, academicYearId: fx.academicYearId },
    ];
    for (const body of bodies) {
      const res = await request(fx, 'POST', '/api/course-academic-year', { body });
      assertValidationIssue(res, 'body', 'courseId', COURSE_REQUIRED);
    }

    assert.deepEqual(await linkRows(fx.institutionId), before, 'no link was created');
  });

  await t.test('academicYearId must be a positive JSON integer', async () => {
    const fx = await createFixture();
    const before = await linkRows(fx.institutionId);

    const bodies: unknown[] = [
      { courseId: fx.secondCourseId },
      { courseId: fx.secondCourseId, academicYearId: null },
      { courseId: fx.secondCourseId, academicYearId: '12' },
      { courseId: fx.secondCourseId, academicYearId: 0 },
      { courseId: fx.secondCourseId, academicYearId: 1.5 },
    ];
    for (const body of bodies) {
      const res = await request(fx, 'POST', '/api/course-academic-year', { body });
      assertValidationIssue(res, 'body', 'academicYearId', YEAR_REQUIRED);
    }

    assert.deepEqual(await linkRows(fx.institutionId), before, 'no link was created');
  });

  await t.test('teacher must be text', async () => {
    const fx = await createFixture();
    const before = await linkRow(fx.linkId);

    const post = await request(fx, 'POST', '/api/course-academic-year', {
      body: { courseId: fx.secondCourseId, academicYearId: fx.academicYearId, teacher: 42 },
    });
    assertValidationIssue(post, 'body', 'teacher', TEACHER_TEXT);

    const put = await request(fx, 'PUT', `/api/course-academic-year/${fx.linkId}`, { body: { teacher: 42 } });
    assertValidationIssue(put, 'body', 'teacher', TEACHER_TEXT);

    assert.deepEqual(await linkRow(fx.linkId), before, 'the link is unchanged');
  });

  await t.test('isActive must be a JSON boolean on PUT', async () => {
    const fx = await createFixture();
    const before = await linkRow(fx.linkId);
    const res = await request(fx, 'PUT', `/api/course-academic-year/${fx.linkId}`, { body: { isActive: 'yes' } });
    assertValidationIssue(res, 'body', 'isActive', IS_ACTIVE_INVALID);
    assert.deepEqual(await linkRow(fx.linkId), before, 'the link is unchanged');
  });

  await t.test('a valid body with a null teacher creates the link', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'POST', '/api/course-academic-year', {
      body: { courseId: fx.secondCourseId, academicYearId: fx.academicYearId, teacher: null },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = await linkRow(Number(res.body.id));
    assert.equal(row.teacher, null);
  });
});

// ─────────────────────────────────────────────────────────────────────
// The filter of the quarter list
// ─────────────────────────────────────────────────────────────────────
test('the academic_year_id filter of the quarter list is validated', async (t) => {
  const FILTER_INVALID = 'academic_year_id debe ser un entero positivo';

  await t.test('an invalid id is rejected', async () => {
    const fx = await createFixture();
    for (const value of ['abc', '0', '-1', '1.5', '12abc']) {
      const res = await request(fx, 'GET', `/api/quarters?academic_year_id=${encodeURIComponent(value)}`);
      assertValidationIssue(res, 'query', 'academic_year_id', FILTER_INVALID);
    }
  });

  await t.test('an empty parameter lists the active year quarters', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/quarters?academic_year_id=');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.length, 3);
    assert.deepEqual(res.body.map((q: any) => Number(q.academicYearId)), [fx.academicYearId, fx.academicYearId, fx.academicYearId]);
  });

  await t.test('a repeated parameter uses its first value', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', `/api/quarters?academic_year_id=${fx.academicYearId}&academic_year_id=abc`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.length, 3);
    assert.ok(res.body.every((q: any) => Number(q.academicYearId) === fx.academicYearId));
  });

  await t.test('a valid id of another institution keeps the 404 of today', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', `/api/quarters?academic_year_id=${fx.otherAcademicYearId}`);
    assert.equal(res.status, 404);
    assert.equal(res.body?.error, 'Año lectivo no encontrado');
    assertNoIssues(res);
  });
});

// ─────────────────────────────────────────────────────────────────────
// The quarter creation body
// ─────────────────────────────────────────────────────────────────────
test('a quarter creation body that is not valid is rejected and writes nothing', async (t) => {
  await t.test('a request without a body', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);
    const res = await request(fx, 'POST', '/api/quarters');
    assertValidationIssue(res, 'body', '', BODY_NOT_OBJECT);
    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });

  await t.test('missing or null dates give the period message', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);

    const cases: Array<{ name: string; body: unknown; path: string }> = [
      { name: 'missing startDate', body: { endDate: '2026-04-30', name: 'Cuarto' }, path: 'startDate' },
      { name: 'null startDate', body: { startDate: null, endDate: '2026-04-30', name: 'Cuarto' }, path: 'startDate' },
      { name: 'missing endDate', body: { startDate: '2026-04-01', name: 'Cuarto' }, path: 'endDate' },
      { name: 'null endDate', body: { startDate: '2026-04-01', endDate: null, name: 'Cuarto' }, path: 'endDate' },
    ];
    for (const c of cases) {
      const res = await request(fx, 'POST', '/api/quarters', { body: c.body });
      assertValidationIssue(res, 'body', c.path, PERIOD_DATES_REQUIRED);
    }

    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });

  await t.test('malformed start and end dates are rejected', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);

    for (const startDate of ['2026/03/01', '2026-02-30', '']) {
      const res = await request(fx, 'POST', '/api/quarters', {
        body: { startDate, endDate: '2026-04-30', name: 'Cuarto' },
      });
      assertValidationIssue(res, 'body', 'startDate', START_DATE_INVALID);
    }
    for (const endDate of ['2026/03/01', '2026-02-30', '']) {
      const res = await request(fx, 'POST', '/api/quarters', {
        body: { startDate: '2026-04-01', endDate, name: 'Cuarto' },
      });
      assertValidationIssue(res, 'body', 'endDate', END_DATE_INVALID);
    }

    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });

  await t.test('a date that is not text gets the format message', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);

    const start = await request(fx, 'POST', '/api/quarters', {
      body: { startDate: 42, endDate: '2026-04-30', name: 'Cuarto' },
    });
    assertValidationIssue(start, 'body', 'startDate', START_DATE_INVALID);

    const end = await request(fx, 'POST', '/api/quarters', {
      body: { startDate: '2026-04-01', endDate: 42, name: 'Cuarto' },
    });
    assertValidationIssue(end, 'body', 'endDate', END_DATE_INVALID);

    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });

  await t.test('the name is required and at most 60 characters', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);

    for (const body of [
      { startDate: '2026-04-01', endDate: '2026-04-30' },
      { startDate: '2026-04-01', endDate: '2026-04-30', name: 42 },
      { startDate: '2026-04-01', endDate: '2026-04-30', name: '' },
      { startDate: '2026-04-01', endDate: '2026-04-30', name: '   ' },
    ]) {
      const res = await request(fx, 'POST', '/api/quarters', { body });
      assertValidationIssue(res, 'body', 'name', PERIOD_NAME_EMPTY);
    }

    const long = await request(fx, 'POST', '/api/quarters', {
      body: { startDate: '2026-04-01', endDate: '2026-04-30', name: 'a'.repeat(61) },
    });
    assertValidationIssue(long, 'body', 'name', PERIOD_NAME_TOO_LONG);

    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });

  await t.test('sequenceNumber must be a positive integer', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);

    for (const sequenceNumber of [0, 1.5, '2', null]) {
      const res = await request(fx, 'POST', '/api/quarters', {
        body: { startDate: '2026-04-01', endDate: '2026-04-30', name: 'Cuarto', sequenceNumber },
      });
      assertValidationIssue(res, 'body', 'sequenceNumber', SEQUENCE_INVALID);
    }

    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });

  await t.test('description must be text', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);
    const res = await request(fx, 'POST', '/api/quarters', {
      body: { startDate: '2026-04-01', endDate: '2026-04-30', name: 'Cuarto', description: 42 },
    });
    assertValidationIssue(res, 'body', 'description', DESCRIPTION_INVALID);
    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });

  await t.test('missing dates and name report all three with the period message first', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);
    const res = await request(fx, 'POST', '/api/quarters', { body: {} });
    assert.equal(res.status, 400);
    assert.equal(res.body?.error, PERIOD_DATES_REQUIRED);
    assert.ok(Array.isArray(res.body?.issues));
    assert.equal(res.body.issues.length, 3);
    assert.deepEqual(res.body.issues.map((i: any) => i.path), ['startDate', 'endDate', 'name']);
    assert.equal(res.body.issues[0].message, PERIOD_DATES_REQUIRED);
    assert.equal(res.body.issues[1].message, PERIOD_DATES_REQUIRED);
    assert.equal(res.body.issues[2].message, PERIOD_NAME_EMPTY);
    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });

  await t.test('the name is trimmed and stored', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'POST', '/api/quarters', {
      body: { startDate: '2026-10-01', endDate: '2026-10-31', name: '  Bimestre A  ' },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.name, 'Bimestre A');
    const row = await quarterRow(Number(res.body.id));
    assert.equal(row.name, 'Bimestre A');
  });

  await t.test('overlapping dates keep their 400 without issues', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);
    const res = await request(fx, 'POST', '/api/quarters', {
      body: { startDate: '2026-03-01', endDate: '2026-04-15', name: 'Solapado' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body?.error, 'Las fechas se solapan con Primer Trimestre (2026-01-01 a 2026-03-31)');
    assertNoIssues(res);
    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });

  await t.test('dates outside the academic year keep their 400 without issues', async () => {
    const fx = await createFixture();
    const before = await quarterCount(fx.institutionId);
    const res = await request(fx, 'POST', '/api/quarters', {
      body: { startDate: '2025-12-01', endDate: '2025-12-31', name: 'Fuera' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body?.error, 'Las fechas del trimestre deben estar dentro del año lectivo (2026-01-01 a 2026-12-31)');
    assertNoIssues(res);
    assert.equal(await quarterCount(fx.institutionId), before, 'no quarter was created');
  });
});

// ─────────────────────────────────────────────────────────────────────
// The quarter edit body
// ─────────────────────────────────────────────────────────────────────
test('a quarter edit body that is not valid is rejected and changes nothing', async (t) => {
  await t.test('a request without a body', async () => {
    const fx = await createFixture();
    const before = await quarterRow(fx.quarterId);
    const res = await request(fx, 'PUT', `/api/quarters/${fx.quarterId}`);
    assertValidationIssue(res, 'body', '', BODY_NOT_OBJECT);
    assert.deepEqual(await quarterRow(fx.quarterId), before, 'the quarter is unchanged');
  });

  await t.test('every invalid body leaves the quarter unchanged', async () => {
    const fx = await createFixture();
    const before = await quarterRow(fx.quarterId);

    const cases: Array<{ name: string; body?: unknown; path: string; error?: string }> = [
      { name: 'null startDate', body: { startDate: null }, path: 'startDate', error: PERIOD_DATES_REQUIRED },
      { name: 'null endDate', body: { endDate: null }, path: 'endDate', error: PERIOD_DATES_REQUIRED },
      { name: 'startDate with slashes', body: { startDate: '2026/03/01' }, path: 'startDate', error: START_DATE_INVALID },
      { name: 'startDate that does not exist', body: { startDate: '2026-02-30' }, path: 'startDate', error: START_DATE_INVALID },
      { name: 'empty startDate', body: { startDate: '' }, path: 'startDate', error: START_DATE_INVALID },
      { name: 'endDate with slashes', body: { endDate: '2026/03/01' }, path: 'endDate', error: END_DATE_INVALID },
      { name: 'endDate that does not exist', body: { endDate: '2026-02-30' }, path: 'endDate', error: END_DATE_INVALID },
      { name: 'empty endDate', body: { endDate: '' }, path: 'endDate', error: END_DATE_INVALID },
      { name: 'empty name', body: { name: '' }, path: 'name', error: PERIOD_NAME_EMPTY },
      { name: 'blank name', body: { name: '   ' }, path: 'name', error: PERIOD_NAME_EMPTY },
      { name: 'numeric name', body: { name: 42 }, path: 'name', error: PERIOD_NAME_EMPTY },
      { name: 'long name', body: { name: 'a'.repeat(61) }, path: 'name', error: PERIOD_NAME_TOO_LONG },
      { name: 'zero sequence', body: { sequenceNumber: 0 }, path: 'sequenceNumber', error: SEQUENCE_INVALID },
      { name: 'decimal sequence', body: { sequenceNumber: 1.5 }, path: 'sequenceNumber', error: SEQUENCE_INVALID },
      { name: 'numeric string sequence', body: { sequenceNumber: '2' }, path: 'sequenceNumber', error: SEQUENCE_INVALID },
      { name: 'null sequence', body: { sequenceNumber: null }, path: 'sequenceNumber', error: SEQUENCE_INVALID },
      { name: 'numeric description', body: { description: 42 }, path: 'description', error: DESCRIPTION_INVALID },
    ];

    for (const c of cases) {
      if (c.body === undefined) continue;
      const res = await request(fx, 'PUT', `/api/quarters/${fx.quarterId}`, { body: c.body });
      assertValidationIssue(res, 'body', c.path, c.error!);
      assert.deepEqual(await quarterRow(fx.quarterId), before, `the quarter is unchanged after: ${c.name}`);
    }
  });

  await t.test('a start date that is not text gets the format message', async () => {
    const fx = await createFixture();
    const before = await quarterRow(fx.quarterId);
    const res = await request(fx, 'PUT', `/api/quarters/${fx.quarterId}`, { body: { startDate: 42 } });
    assertValidationIssue(res, 'body', 'startDate', START_DATE_INVALID);
    assert.deepEqual(await quarterRow(fx.quarterId), before, 'the quarter is unchanged');
  });

  await t.test('a null description clears it', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'PUT', `/api/quarters/${fx.quarterId}`, { body: { description: null } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await quarterRow(fx.quarterId);
    assert.equal(row.description, null);
  });

  await t.test('a start date on a quarter without end date keeps the merged-range 400 without issues', async () => {
    const fx = await createFixture();
    const before = await quarterRow(fx.openQuarterId);
    const res = await request(fx, 'PUT', `/api/quarters/${fx.openQuarterId}`, { body: { startDate: '2026-10-01' } });
    assert.equal(res.status, 400);
    assert.equal(res.body?.error, PERIOD_DATES_REQUIRED);
    assertNoIssues(res);
    assert.deepEqual(await quarterRow(fx.openQuarterId), before, 'the quarter is unchanged');
  });
});

// ─────────────────────────────────────────────────────────────────────
// The institution body
// ─────────────────────────────────────────────────────────────────────
test('an institution body that is not valid is rejected and writes nothing', async (t) => {
  const NAME_REQUIRED = 'El nombre de la institución es obligatorio';
  const NAME_TOO_LONG = 'El nombre de la institución no puede superar 200 caracteres';

  await t.test('a request without a body', async () => {
    const fx = await createFixture();
    const post = await request(fx, 'POST', '/api/institutions');
    assertValidationIssue(post, 'body', '', BODY_NOT_OBJECT);
    const put = await request(fx, 'PUT', `/api/institutions/${fx.institutionId}`);
    assertValidationIssue(put, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('the name is required on POST and PUT', async () => {
    const fx = await createFixture();
    const beforeCount = await institutionCountByPrefix(TEST_INST_PREFIX);
    const beforeReasons = await withdrawalReasonCountByPrefix(TEST_INST_PREFIX);
    const beforeOwn = await institutionRow(fx.institutionId);
    const beforeOther = await institutionRow(fx.otherInstitutionId);

    for (const body of [{}, { name: null }, { name: 42 }, { name: '' }, { name: '   ' }]) {
      const res = await request(fx, 'POST', '/api/institutions', { body });
      assertValidationIssue(res, 'body', 'name', NAME_REQUIRED);
    }
    for (const name of ['', '   ']) {
      const res = await request(fx, 'PUT', `/api/institutions/${fx.otherInstitutionId}`, { body: { name } });
      assertValidationIssue(res, 'body', 'name', NAME_REQUIRED);
    }

    assert.equal(await institutionCountByPrefix(TEST_INST_PREFIX), beforeCount, 'no institution was created');
    assert.equal(await withdrawalReasonCountByPrefix(TEST_INST_PREFIX), beforeReasons, 'no withdrawal reason was created');
    assert.deepEqual(await institutionRow(fx.institutionId), beforeOwn, 'the own institution is unchanged');
    assert.deepEqual(await institutionRow(fx.otherInstitutionId), beforeOther, 'the other institution is unchanged');
  });

  await t.test('the name is at most 200 characters', async () => {
    const fx = await createFixture();
    const longName = uniqueName(TEST_INST_PREFIX) + 'a'.repeat(201);

    const post = await request(fx, 'POST', '/api/institutions', { body: { name: longName } });
    assertValidationIssue(post, 'body', 'name', NAME_TOO_LONG);

    const put = await request(fx, 'PUT', `/api/institutions/${fx.otherInstitutionId}`, { body: { name: longName } });
    assertValidationIssue(put, 'body', 'name', NAME_TOO_LONG);
  });

  await t.test('the colors must have the #RRGGBB format', async () => {
    const fx = await createFixture();
    const beforeOwn = await institutionRow(fx.institutionId);
    const beforeCount = await institutionCountByPrefix(TEST_INST_PREFIX);

    for (const field of ['primaryColor', 'secondaryColor']) {
      for (const value of ['rojo', '#12345', '#GGGGGG', 42]) {
        const post = await request(fx, 'POST', '/api/institutions', {
          body: { name: uniqueName(TEST_INST_PREFIX), [field]: value },
        });
        assertValidationIssue(post, 'body', field, COLOR_INVALID);

        const put = await request(fx, 'PUT', `/api/institutions/${fx.institutionId}`, { body: { [field]: value } });
        assertValidationIssue(put, 'body', field, COLOR_INVALID);
      }
    }

    assert.deepEqual(await institutionRow(fx.institutionId), beforeOwn, 'the institution is unchanged');
    assert.equal(await institutionCountByPrefix(TEST_INST_PREFIX), beforeCount, 'no institution was created');
  });

  await t.test('isActive must be a JSON boolean on PUT', async () => {
    const fx = await createFixture();
    const before = await institutionRow(fx.institutionId);
    const res = await request(fx, 'PUT', `/api/institutions/${fx.institutionId}`, { body: { isActive: 'yes' } });
    assertValidationIssue(res, 'body', 'isActive', IS_ACTIVE_INVALID);
    assert.deepEqual(await institutionRow(fx.institutionId), before, 'the institution is unchanged');
  });

  await t.test('a null primary color is accepted', async () => {
    const fx = await createFixture();
    const post = await request(fx, 'POST', '/api/institutions', {
      body: { name: uniqueName(TEST_INST_PREFIX), primaryColor: null },
    });
    assert.equal(post.status, 201, JSON.stringify(post.body));
    const created = await institutionRow(Number(post.body.id));
    assert.equal(created.primary_color, null);

    const put = await request(fx, 'PUT', `/api/institutions/${fx.institutionId}`, { body: { primaryColor: null } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const updated = await institutionRow(fx.institutionId);
    assert.equal(updated.primary_color, null);
  });

  await t.test('an invalid color without a name reports the color first and both issues', async () => {
    const fx = await createFixture();
    const beforeCount = await institutionCountByPrefix(TEST_INST_PREFIX);
    const res = await request(fx, 'POST', '/api/institutions', { body: { primaryColor: 'rojo' } });
    assert.equal(res.status, 400);
    assert.equal(res.body?.error, COLOR_INVALID);
    assert.ok(Array.isArray(res.body?.issues));
    assert.deepEqual(res.body.issues.map((i: any) => i.path), ['primaryColor', 'name']);
    assert.equal(res.body.issues[1].message, NAME_REQUIRED);
    assert.equal(await institutionCountByPrefix(TEST_INST_PREFIX), beforeCount, 'no institution was created');
  });

  await t.test('a duplicate name keeps its 409 without issues', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'POST', '/api/institutions', { body: { name: fx.institutionName } });
    assert.equal(res.status, 409);
    assert.equal(res.body?.error, 'Registro duplicado');
    assertNoIssues(res);
  });

  await t.test('invalid requests write nothing at all', async () => {
    const fx = await createFixture();
    const beforeCount = await institutionCountByPrefix(TEST_INST_PREFIX);
    const beforeReasons = await withdrawalReasonCountByPrefix(TEST_INST_PREFIX);
    const beforeOther = await institutionRow(fx.otherInstitutionId);

    for (const body of [
      {},
      { name: '   ' },
      { name: uniqueName(TEST_INST_PREFIX) + 'a'.repeat(201) },
      { name: uniqueName(TEST_INST_PREFIX), primaryColor: 'rojo' },
      { primaryColor: 'rojo' },
    ]) {
      const res = await request(fx, 'POST', '/api/institutions', { body });
      assert.equal(res.status, 400);
    }
    const noBodyPut = await request(fx, 'PUT', `/api/institutions/${fx.otherInstitutionId}`);
    assert.equal(noBodyPut.status, 400);
    for (const body of [
      { name: '   ' },
      { name: uniqueName(TEST_INST_PREFIX) + 'a'.repeat(201) },
      { primaryColor: '#GGGGGG' },
      { isActive: 'yes' },
    ]) {
      const res = await request(fx, 'PUT', `/api/institutions/${fx.otherInstitutionId}`, { body });
      assert.equal(res.status, 400);
    }

    assert.equal(await institutionCountByPrefix(TEST_INST_PREFIX), beforeCount, 'no institution was created');
    assert.equal(await withdrawalReasonCountByPrefix(TEST_INST_PREFIX), beforeReasons, 'no withdrawal reason was created');
    assert.deepEqual(await institutionRow(fx.otherInstitutionId), beforeOther, 'the institution is unchanged');
  });
});

// ─────────────────────────────────────────────────────────────────────
// The institution logo upload
// ─────────────────────────────────────────────────────────────────────
test('the institution logo upload validates its file', async (t) => {
  await t.test('no file is rejected in the validation format', async () => {
    const fx = await createFixture();
    const filesBeforeUpload = listLogos();
    const before = await institutionRow(fx.institutionId);

    const res = await upload(fx, `/api/institutions/${fx.institutionId}/logo/upload`, [], { note: 'sin archivo' });
    assertValidationIssue(res, 'body', 'logo', LOGO_REQUIRED);

    assert.deepEqual([...listLogos()].sort(), [...filesBeforeUpload].sort(), 'no new file was written');
    assert.deepEqual(await institutionRow(fx.institutionId), before, 'the institution is unchanged');
  });

  await t.test('a non-image file is refused with 400 and no issues', async () => {
    const fx = await createFixture();
    const filesBeforeUpload = listLogos();
    const before = await institutionRow(fx.institutionId);

    const res = await upload(fx, `/api/institutions/${fx.institutionId}/logo/upload`, [
      { field: 'logo', file: textFile() },
    ]);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body?.error, LOGO_TYPE_INVALID);
    assertNoIssues(res);

    assert.deepEqual([...listLogos()].sort(), [...filesBeforeUpload].sort(), 'no new file was written');
    assert.deepEqual(await institutionRow(fx.institutionId), before, 'the institution is unchanged');
  });

  await t.test('a valid id that does not exist answers 404 and writes no file', async () => {
    const fx = await createFixture();
    const filesBeforeUpload = listLogos();

    const res = await upload(fx, '/api/institutions/99999999/logo/upload', [{ field: 'logo', file: pngFile() }]);
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body?.error, 'Institución no encontrada');

    assert.deepEqual([...listLogos()].sort(), [...filesBeforeUpload].sort(), 'no new file was written');
  });

  await t.test('a valid png image is accepted', async () => {
    const fx = await createFixture();
    const res = await upload(fx, `/api/institutions/${fx.institutionId}/logo/upload`, [
      { field: 'logo', file: pngFile() },
    ]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(String(res.body.logoUrl).startsWith('/api/uploads/logos/'));
    const row = await institutionRow(fx.institutionId);
    assert.ok(String(row.logo_url).startsWith('/api/uploads/logos/'));
  });
});

// ─────────────────────────────────────────────────────────────────────
// Fields outside the schema are ignored
// ─────────────────────────────────────────────────────────────────────
test('an edit writes only the declared fields', async (t) => {
  await t.test('academic year', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'PUT', `/api/academic-years/${fx.academicYearId}`, {
      body: { name: 'Año renombrado', institutionId: fx.otherInstitutionId },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await academicYearRow(fx.academicYearId);
    assert.equal(row.name, 'Año renombrado');
    assert.equal(Number(row.institution_id), fx.institutionId);
  });

  await t.test('course', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'PUT', `/api/courses/${fx.courseId}`, {
      body: { name: 'x', institutionId: fx.otherInstitutionId, deletedAt: '2026-01-01' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await courseRow(fx.courseId);
    assert.equal(row.name, 'X');
    assert.equal(Number(row.institution_id), fx.institutionId);
    assert.equal(row.deleted_at, null);
  });

  await t.test('course-year link', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'PUT', `/api/course-academic-year/${fx.linkId}`, {
      body: { teacher: 'T', courseId: fx.secondCourseId },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await linkRow(fx.linkId);
    assert.equal(row.teacher, 'T');
    assert.equal(Number(row.course_id), fx.courseId);
  });

  await t.test('institution', async () => {
    const fx = await createFixture();
    const newName = uniqueName(TEST_INST_PREFIX);
    const res = await request(fx, 'PUT', `/api/institutions/${fx.institutionId}`, {
      body: { name: newName, logoUrl: 'http://example.invalid/x.png' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await institutionRow(fx.institutionId);
    assert.equal(row.name, newName);
    assert.equal(row.logo_url, null);
  });
});
