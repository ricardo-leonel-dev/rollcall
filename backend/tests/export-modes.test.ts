import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import http from 'http';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import exportRouter from '../src/controllers/export.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { AcademicYear } from '../src/entities/AcademicYear';
import { Course } from '../src/entities/Course';
import { Institution } from '../src/entities/Institution';
import { Quarter } from '../src/entities/Quarter';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_FILES = [
  '28_domain_events.sql',
  '38_domain_events_actor_snapshot.sql',
  '39_domain_events_platform_access.sql',
];

const TEST_INST_PREFIX = '__test_exp_inst_';
const TEST_ROLE_PREFIX = '__test_exp_role_';
const TEST_USER_PREFIX = 'testuser_exp_';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ZIP_TYPE = 'application/zip';
const FILE_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00]);

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let excelServer: http.Server;
let previousExcelUrl: string | undefined;

interface StubAnswer {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

function okAnswer(): StubAnswer {
  return { status: 200, headers: { 'content-type': XLSX_TYPE }, body: FILE_BYTES };
}

let stubAnswer: StubAnswer = okAnswer();
const receivedQueries: URLSearchParams[] = [];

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
  const p = candidates.find(p => fs.existsSync(p));
  if (!p) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return p;
}

async function runMigration(filename: string): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(filename), 'utf8'));
}

async function purgeRows(sql: string, params: unknown[] = []): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(sql, params);
  });
}

const LEFTOVER_PREFIXES = ['testuser\\_acc\\_%', 'testuser\\_rl\\_%', 'testuser\\_tf\\_%', '\\_\\_test\\_tf\\_attempt\\_%'];

async function purgeTenantlessLeftovers(): Promise<void> {
  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IS NULL AND entity_type = 'access'
        AND (payload->>'username' LIKE ANY($1::text[]) OR actor_username LIKE ANY($1::text[]))`,
    [LEFTOVER_PREFIXES],
  );
}

async function purge(): Promise<void> {
  const inst = [`${TEST_INST_PREFIX}%`];
  const users = [`${TEST_USER_PREFIX}%`];

  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(`DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`, users);
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(`DELETE FROM quarters WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

interface Fixture {
  inst: Institution;
  year: AcademicYear;
  course1: Course;
  course2: Course;
  quarter: Quarter;
  otherQuarter: Quarter;
  admin: { id: number; username: string; token: string };
  scoped: { id: number; username: string; token: string };
}

async function createFixture(): Promise<Fixture> {
  const instRepo = AppDataSource.getRepository(Institution);
  const inst = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX), isActive: true, logoUrl: null, primaryColor: null, secondaryColor: null,
  }));

  const yearRepo = AppDataSource.getRepository(AcademicYear);
  const year = await yearRepo.save(yearRepo.create({
    name: uniqueName('ey'), institutionId: inst.id,
    startDate: '2026-01-01', endDate: '2026-12-31', isActive: true, deletedAt: null,
  }));
  const otherYear = await yearRepo.save(yearRepo.create({
    name: uniqueName('eo'), institutionId: inst.id,
    startDate: '2025-01-01', endDate: '2025-12-31', isActive: false, deletedAt: null,
  }));

  const courseRepo = AppDataSource.getRepository(Course);
  const course1 = await courseRepo.save(courseRepo.create({
    name: uniqueName('__test_exp_course_'), fullName: null, section: null,
    institutionId: inst.id, shift: 'MATUTINA', isActive: true, deletedAt: null,
  }));
  const course2 = await courseRepo.save(courseRepo.create({
    name: uniqueName('__test_exp_course_'), fullName: null, section: null,
    institutionId: inst.id, shift: 'MATUTINA', isActive: true, deletedAt: null,
  }));

  const quarterRepo = AppDataSource.getRepository(Quarter);
  const quarter = await quarterRepo.save(quarterRepo.create({
    academicYearId: year.id, institutionId: inst.id, name: 'Segundo Trimestre',
    sequenceNumber: 2, startDate: '2026-04-01', endDate: '2026-06-30',
    description: null, isActive: true, deletedAt: null,
  }));
  const otherQuarter = await quarterRepo.save(quarterRepo.create({
    academicYearId: otherYear.id, institutionId: inst.id, name: 'Trimestre de otro año',
    sequenceNumber: 1, startDate: '2025-01-01', endDate: '2025-03-31',
    description: null, isActive: true, deletedAt: null,
  }));

  const admin = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX), roleName: 'admin', institutionId: inst.id,
  });

  // A caller scoped to one course: it may export that course and no other.
  const [roleRow] = await AppDataSource.query(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id, name`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'export', true, false, false, false)`,
    [roleRow.id],
  );
  const scoped = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX), roleName: roleRow.name, institutionId: inst.id,
  });
  await AppDataSource.query(
    `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
    [scoped.id, course1.id, year.id],
  );

  return { inst, year, course1, course2, quarter, otherQuarter, admin, scoped };
}

interface ExportResponse {
  status: number;
  headers: Headers;
  buffer: Buffer;
  text: string;
  json: any;
}

async function exportRequest(query: string, token: string): Promise<ExportResponse> {
  const res = await fetch(`${baseUrl}/api/export/excel?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  const text = buffer.toString('utf8');
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, headers: res.headers, buffer, text, json };
}

async function exportEvents(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, event_type, payload FROM domain_events
      WHERE institution_id = $1 AND event_type = 'ExcelExported' ORDER BY id`,
    [institutionId],
  );
}

function lastQuery(): URLSearchParams {
  return receivedQueries[receivedQueries.length - 1];
}

before(async () => {
  await AppDataSource.initialize();
  for (const file of MIGRATION_FILES) {
    if (file === '39_domain_events_platform_access.sql') await purgeTenantlessLeftovers();
    await runMigration(file);
  }

  excelServer = http.createServer((req, res) => {
    receivedQueries.push(new URL(req.url || '/', 'http://127.0.0.1').searchParams);
    res.writeHead(stubAnswer.status, stubAnswer.headers);
    res.end(stubAnswer.body);
  });
  await new Promise<void>((resolve) => excelServer.listen(0, '127.0.0.1', () => resolve()));
  previousExcelUrl = process.env.EXCEL_SERVICE_URL;
  process.env.EXCEL_SERVICE_URL = `http://127.0.0.1:${(excelServer.address() as AddressInfo).port}`;

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/export', exportRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await new Promise<void>((r) => excelServer.close(() => r()));
  await purge();
  if (previousExcelUrl === undefined) delete process.env.EXCEL_SERVICE_URL;
  else process.env.EXCEL_SERVICE_URL = previousExcelUrl;
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(async () => {
  await purge();
  receivedQueries.length = 0;
  stubAnswer = okAnswer();
});

// ─────────────────────────────────────────────────────────────────────
// R1, R3c/d — the mode and the params each mode accepts
// ─────────────────────────────────────────────────────────────────────
test('mode and the params each mode accepts', async () => {
  const fx = await createFixture();
  const base = `course_ids=${fx.course1.id}&academic_year_id=${fx.year.id}`;
  const dates = 'date_from=2026-10-15&date_to=2027-01-20';
  const modeMessage = 'mode debe ser quarter, full_year o custom';
  const enrollmentMessage = 'enrollment_ids debe ser una lista de enteros positivos';
  const courseIdsMessage = 'course_ids debe ser una lista de enteros separados por coma';
  const yearMessage = 'academic_year_id debe ser un entero positivo';

  const rows: Array<{ name: string; query: string; error: string; path: string }> = [
    { name: 'a: an unknown mode', query: `${base}&mode=bogus`, error: modeMessage, path: 'mode' },
    { name: 'a: another unknown mode', query: `${base}&mode=trimester`, error: modeMessage, path: 'mode' },
    { name: 'b: quarter without quarter_id', query: `${base}&mode=quarter`, error: 'quarter_id es requerido con mode=quarter', path: 'quarter_id' },
    { name: 'c: quarter with date_from', query: `${base}&mode=quarter&quarter_id=${fx.quarter.id}&date_from=2026-10-15`, error: 'date_from y date_to no se pueden usar con mode=quarter', path: 'date_from' },
    { name: 'c: quarter with date_to', query: `${base}&mode=quarter&quarter_id=${fx.quarter.id}&date_to=2027-01-20`, error: 'date_from y date_to no se pueden usar con mode=quarter', path: 'date_to' },
    { name: 'd: full_year with quarter_id', query: `${base}&mode=full_year&quarter_id=${fx.quarter.id}`, error: 'quarter_id, date_from y date_to no se pueden usar con mode=full_year', path: 'quarter_id' },
    { name: 'd: full_year with date_from', query: `${base}&mode=full_year&date_from=2026-10-15`, error: 'quarter_id, date_from y date_to no se pueden usar con mode=full_year', path: 'quarter_id' },
    { name: 'd: full_year with date_to', query: `${base}&mode=full_year&date_to=2027-01-20`, error: 'quarter_id, date_from y date_to no se pueden usar con mode=full_year', path: 'quarter_id' },
    { name: 'e: custom without dates', query: `${base}&mode=custom`, error: 'date_from y date_to son requeridos con mode=custom', path: 'date_from' },
    { name: 'e: custom without date_to', query: `${base}&mode=custom&date_from=2026-10-15`, error: 'date_from y date_to son requeridos con mode=custom', path: 'date_to' },
    { name: 'e: custom without date_from', query: `${base}&mode=custom&date_to=2027-01-20`, error: 'date_from y date_to son requeridos con mode=custom', path: 'date_from' },
    { name: 'f: custom with quarter_id', query: `${base}&mode=custom&${dates}&quarter_id=${fx.quarter.id}`, error: 'quarter_id no se puede usar con mode=custom', path: 'quarter_id' },
    { name: 'g: quarter_id zero', query: `${base}&mode=quarter&quarter_id=0`, error: 'quarter_id debe ser un entero positivo', path: 'quarter_id' },
    { name: 'g: quarter_id not a number', query: `${base}&mode=quarter&quarter_id=abc`, error: 'quarter_id debe ser un entero positivo', path: 'quarter_id' },
    { name: 'h: without course_ids', query: `academic_year_id=${fx.year.id}&mode=custom&${dates}`, error: 'course_ids y academic_year_id son requeridos', path: 'course_ids' },
    { name: 'h: without academic_year_id', query: `course_ids=${fx.course1.id}&mode=custom&${dates}`, error: 'course_ids y academic_year_id son requeridos', path: 'academic_year_id' },
    { name: 'i: without mode', query: `${base}&${dates}`, error: modeMessage, path: 'mode' },
    { name: 'i: with an empty mode', query: `${base}&mode=&${dates}`, error: modeMessage, path: 'mode' },
    { name: 'j: with a repeated mode', query: `${base}&mode=quarter&mode=custom&quarter_id=${fx.quarter.id}&${dates}`, error: modeMessage, path: 'mode' },
    { name: 'R3c: enrollment_ids abc', query: `${base}&mode=custom&${dates}&enrollment_ids=abc`, error: enrollmentMessage, path: 'enrollment_ids' },
    { name: 'R3c: enrollment_ids 1,x', query: `${base}&mode=custom&${dates}&enrollment_ids=1,x`, error: enrollmentMessage, path: 'enrollment_ids' },
    { name: 'R3c: enrollment_ids 0', query: `${base}&mode=custom&${dates}&enrollment_ids=0`, error: enrollmentMessage, path: 'enrollment_ids' },
    { name: 'R3c: enrollment_ids -3', query: `${base}&mode=custom&${dates}&enrollment_ids=-3`, error: enrollmentMessage, path: 'enrollment_ids' },
    { name: 'R3c: enrollment_ids 1.5', query: `${base}&mode=custom&${dates}&enrollment_ids=1.5`, error: enrollmentMessage, path: 'enrollment_ids' },
    { name: 'R3c: enrollment_ids 1,,2', query: `${base}&mode=custom&${dates}&enrollment_ids=1,,2`, error: enrollmentMessage, path: 'enrollment_ids' },
    { name: 'R3d: enrollment_ids empty', query: `${base}&mode=custom&${dates}&enrollment_ids=`, error: enrollmentMessage, path: 'enrollment_ids' },
    { name: 'a: an empty course_ids', query: `course_ids=&academic_year_id=${fx.year.id}&mode=custom&${dates}`, error: 'course_ids y academic_year_id son requeridos', path: 'course_ids' },
    { name: 'b: course_ids 12abc', query: `course_ids=12abc&academic_year_id=${fx.year.id}&mode=custom&${dates}`, error: courseIdsMessage, path: 'course_ids' },
    { name: 'b: course_ids 0', query: `course_ids=0&academic_year_id=${fx.year.id}&mode=custom&${dates}`, error: courseIdsMessage, path: 'course_ids' },
    { name: 'b: course_ids -1', query: `course_ids=-1&academic_year_id=${fx.year.id}&mode=custom&${dates}`, error: courseIdsMessage, path: 'course_ids' },
    { name: 'b: course_ids 1.5', query: `course_ids=1.5&academic_year_id=${fx.year.id}&mode=custom&${dates}`, error: courseIdsMessage, path: 'course_ids' },
    { name: 'b: course_ids abc', query: `course_ids=abc&academic_year_id=${fx.year.id}&mode=custom&${dates}`, error: courseIdsMessage, path: 'course_ids' },
    { name: 'b: course_ids 1,x', query: `course_ids=1,x&academic_year_id=${fx.year.id}&mode=custom&${dates}`, error: courseIdsMessage, path: 'course_ids' },
    { name: 'b: course_ids 1,,2', query: `course_ids=1,,2&academic_year_id=${fx.year.id}&mode=custom&${dates}`, error: courseIdsMessage, path: 'course_ids' },
    { name: 'c: academic_year_id abc', query: `course_ids=${fx.course1.id}&academic_year_id=abc&mode=custom&${dates}`, error: yearMessage, path: 'academic_year_id' },
    { name: 'c: academic_year_id 0', query: `course_ids=${fx.course1.id}&academic_year_id=0&mode=custom&${dates}`, error: yearMessage, path: 'academic_year_id' },
    { name: 'c: academic_year_id 1.5', query: `course_ids=${fx.course1.id}&academic_year_id=1.5&mode=custom&${dates}`, error: yearMessage, path: 'academic_year_id' },
    { name: 'e: quarter_id 12abc', query: `${base}&mode=quarter&quarter_id=12abc`, error: 'quarter_id debe ser un entero positivo', path: 'quarter_id' },
    { name: 'f: date_from 2026/10/15', query: `${base}&mode=custom&date_from=2026/10/15&date_to=2027-01-20`, error: 'date_from debe tener formato YYYY-MM-DD', path: 'date_from' },
    { name: 'f: date_from 2026-02-30', query: `${base}&mode=custom&date_from=2026-02-30&date_to=2027-01-20`, error: 'date_from debe tener formato YYYY-MM-DD', path: 'date_from' },
    { name: 'f: date_from abc', query: `${base}&mode=custom&date_from=abc&date_to=2027-01-20`, error: 'date_from debe tener formato YYYY-MM-DD', path: 'date_from' },
    { name: 'f: date_to 2026/10/15', query: `${base}&mode=custom&date_from=2026-10-15&date_to=2026/10/15`, error: 'date_to debe tener formato YYYY-MM-DD', path: 'date_to' },
    { name: 'f: date_to 2026-02-30', query: `${base}&mode=custom&date_from=2026-10-15&date_to=2026-02-30`, error: 'date_to debe tener formato YYYY-MM-DD', path: 'date_to' },
    { name: 'f: date_to abc', query: `${base}&mode=custom&date_from=2026-10-15&date_to=abc`, error: 'date_to debe tener formato YYYY-MM-DD', path: 'date_to' },
  ];

  for (const row of rows) {
    const res = await exportRequest(row.query, fx.admin.token);
    assert.equal(res.status, 400, row.name);
    assert.equal(res.json?.error, row.error, row.name);
    assert.equal(res.json?.issues?.[0]?.location, 'query', row.name);
    assert.equal(res.json?.issues?.[0]?.path, row.path, row.name);
  }

  // k: none of them reached excel-service, and none recorded an event.
  assert.equal(receivedQueries.length, 0, 'excel-service received no request');
  assert.equal((await exportEvents(fx.inst.id)).length, 0, 'no ExcelExported event was recorded');
});

// ─────────────────────────────────────────────────────────────────────
// The lists of the query keep the value the request means
// ─────────────────────────────────────────────────────────────────────
test('a repeated and a spaced list keep the value the request means', async () => {
  const fx = await createFixture();
  const dates = 'date_from=2026-10-15&date_to=2027-01-20';

  // h: a repeated course_ids exports the first one only.
  const repeated = await exportRequest(
    `course_ids=${fx.course1.id}&course_ids=${fx.course2.id}&academic_year_id=${fx.year.id}&mode=custom&${dates}`,
    fx.admin.token,
  );
  assert.equal(repeated.status, 200);
  assert.equal(lastQuery().get('course_ids'), String(fx.course1.id));

  // i: duplicates and the spaces around the items are forwarded as sent.
  const list = await exportRequest(
    `course_ids=${fx.course2.id},${fx.course1.id},${fx.course2.id}&academic_year_id=${fx.year.id}&mode=custom&${dates}&enrollment_ids=%2042%20,%207%20`,
    fx.admin.token,
  );
  assert.equal(list.status, 200);
  assert.equal(lastQuery().get('course_ids'), `${fx.course2.id},${fx.course1.id},${fx.course2.id}`);
  assert.equal(lastQuery().get('enrollment_ids'), '42,7');
});

// ─────────────────────────────────────────────────────────────────────
// R2, R3a/b/e — only the params of the mode are forwarded
// ─────────────────────────────────────────────────────────────────────
test('only the params of the mode are forwarded', async () => {
  const fx = await createFixture();
  const base = `course_ids=${fx.course1.id}&academic_year_id=${fx.year.id}`;

  // a: quarter — the quarter of the request, never the dates.
  const quarter = await exportRequest(`${base}&mode=quarter&quarter_id=${fx.quarter.id}`, fx.admin.token);
  assert.equal(quarter.status, 200);
  const quarterQuery = lastQuery();
  assert.equal(quarterQuery.get('mode'), 'quarter');
  assert.equal(quarterQuery.get('quarter_sequence'), '2');
  assert.equal(quarterQuery.get('quarter_name'), 'Segundo Trimestre');
  assert.equal(quarterQuery.get('institution_id'), String(fx.inst.id));
  assert.equal(quarterQuery.get('course_ids'), String(fx.course1.id));
  assert.equal(quarterQuery.get('academic_year_id'), String(fx.year.id));
  assert.equal(quarterQuery.has('date_from'), false);
  assert.equal(quarterQuery.has('date_to'), false);
  assert.equal(quarterQuery.has('enrollment_ids'), false, 'd: no filter, no enrollment_ids');

  // b: full_year — nothing else.
  const fullYear = await exportRequest(`${base}&mode=full_year`, fx.admin.token);
  assert.equal(fullYear.status, 200);
  const fullYearQuery = lastQuery();
  assert.equal(fullYearQuery.get('mode'), 'full_year');
  assert.equal(fullYearQuery.has('date_from'), false);
  assert.equal(fullYearQuery.has('date_to'), false);
  assert.equal(fullYearQuery.has('quarter_sequence'), false);
  assert.equal(fullYearQuery.has('quarter_name'), false);
  assert.equal(fullYearQuery.has('enrollment_ids'), false, 'd: no filter, no enrollment_ids');

  // c: custom — the dates, never the quarter.
  const custom = await exportRequest(`${base}&mode=custom&date_from=2026-10-15&date_to=2027-01-20`, fx.admin.token);
  assert.equal(custom.status, 200);
  const customQuery = lastQuery();
  assert.equal(customQuery.get('mode'), 'custom');
  assert.equal(customQuery.get('date_from'), '2026-10-15');
  assert.equal(customQuery.get('date_to'), '2027-01-20');
  assert.equal(customQuery.has('quarter_sequence'), false);
  assert.equal(customQuery.has('quarter_name'), false);
  assert.equal(customQuery.has('enrollment_ids'), false, 'd: no filter, no enrollment_ids');

  // R3a: one student.
  const one = await exportRequest(`${base}&mode=custom&date_from=2026-10-15&date_to=2027-01-20&enrollment_ids=42`, fx.admin.token);
  assert.equal(one.status, 200);
  assert.equal(lastQuery().get('enrollment_ids'), '42');

  // R3b: the values are forwarded as sent, in order.
  const many = await exportRequest(`${base}&mode=custom&date_from=2026-10-15&date_to=2027-01-20&enrollment_ids=42,7,42`, fx.admin.token);
  assert.equal(many.status, 200);
  assert.deepEqual((lastQuery().get('enrollment_ids') || '').split(','), ['42', '7', '42']);

  // R3e: the filter travels in every mode.
  const filteredQuarter = await exportRequest(`${base}&mode=quarter&quarter_id=${fx.quarter.id}&enrollment_ids=42,7`, fx.admin.token);
  assert.equal(filteredQuarter.status, 200);
  assert.deepEqual((lastQuery().get('enrollment_ids') || '').split(','), ['42', '7']);

  const filteredFullYear = await exportRequest(`${base}&mode=full_year&enrollment_ids=42,7`, fx.admin.token);
  assert.equal(filteredFullYear.status, 200);
  assert.deepEqual((lastQuery().get('enrollment_ids') || '').split(','), ['42', '7']);

  const filteredCustom = await exportRequest(`${base}&mode=custom&date_from=2026-10-15&date_to=2027-01-20&enrollment_ids=42,7`, fx.admin.token);
  assert.equal(filteredCustom.status, 200);
  assert.deepEqual((lastQuery().get('enrollment_ids') || '').split(','), ['42', '7']);

  // e: a quarter of another academic year is not found, and excel-service
  // is never called.
  const before = receivedQueries.length;
  const wrongQuarter = await exportRequest(`${base}&mode=quarter&quarter_id=${fx.otherQuarter.id}`, fx.admin.token);
  assert.equal(wrongQuarter.status, 404);
  assert.deepEqual(wrongQuarter.json, { error: 'Trimestre no encontrado' });
  assert.equal(receivedQueries.length, before, 'excel-service received no request');
});

// ─────────────────────────────────────────────────────────────────────
// P3 — a course outside the scope of the caller keeps its 404
// ─────────────────────────────────────────────────────────────────────
test('a course outside the scope of the caller is not found', async () => {
  const fx = await createFixture();

  const res = await exportRequest(
    `course_ids=${fx.course2.id}&academic_year_id=${fx.year.id}&mode=full_year`,
    fx.scoped.token,
  );

  assert.equal(res.status, 404);
  assert.deepEqual(res.json, { error: 'Curso no encontrado' });
  assert.equal(receivedQueries.length, 0, 'excel-service received no request');
});

// ─────────────────────────────────────────────────────────────────────
// R4 — excel-service errors reach the client without prefix
// ─────────────────────────────────────────────────────────────────────
test('excel-service errors reach the client without prefix', async () => {
  const fx = await createFixture();
  const query = `course_ids=${fx.course1.id}&academic_year_id=${fx.year.id}&mode=custom&date_from=2026-10-15&date_to=2027-01-20`;

  const rows = [
    { name: 'a', status: 422, body: 'El curso 10MO A no tiene estudiantes para exportar\n', error: 'El curso 10MO A no tiene estudiantes para exportar' },
    { name: 'b', status: 404, body: 'Matrícula 99 no encontrada', error: 'Matrícula 99 no encontrada' },
    { name: 'c', status: 400, body: 'Formato de fecha inválido. Use AAAA-MM-DD', error: 'Formato de fecha inválido. Use AAAA-MM-DD' },
    { name: 'd', status: 500, body: 'pq: relation "attendance.absences" does not exist', error: 'No se pudo generar el Excel' },
    { name: 'e', status: 422, body: '', error: 'No se pudo generar el Excel' },
    { name: 'f', status: 422, body: 'Los cursos 10MO A, 10MO B no tienen estudiantes para exportar', error: 'Los cursos 10MO A, 10MO B no tienen estudiantes para exportar' },
  ];

  for (const row of rows) {
    stubAnswer = { status: row.status, headers: { 'content-type': 'text/plain' }, body: Buffer.from(row.body) };
    const eventsBefore = (await exportEvents(fx.inst.id)).length;

    const res = await exportRequest(query, fx.admin.token);

    assert.equal(res.status, row.status, `R4${row.name}: the status is forwarded`);
    assert.deepEqual(res.json, { error: row.error }, `R4${row.name}: the message reaches the client`);
    assert.equal(res.text.includes('Error en excel-service'), false, `R4${row.name}: no prefix`);

    if (row.status >= 500) {
      assert.equal(res.text.includes('pq: relation'), false, 'the original text is not in the body');
      const headerText = JSON.stringify([...res.headers.entries()]);
      assert.equal(headerText.includes('pq: relation'), false, 'the original text is not in a header');
    }

    assert.equal((await exportEvents(fx.inst.id)).length, eventsBefore, `R4${row.name}: no event was recorded`);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R5 — the file is passed through with its headers
// ─────────────────────────────────────────────────────────────────────
test('the file is passed through with its headers', async () => {
  const fx = await createFixture();
  const base = `course_ids=${fx.course1.id}&academic_year_id=${fx.year.id}`;

  // a: a zip.
  const zipDisposition = 'attachment; filename="asistencias_2026-10-15_2027-01-20.zip"';
  stubAnswer = { status: 200, headers: { 'content-type': ZIP_TYPE, 'content-disposition': zipDisposition }, body: FILE_BYTES };
  const zip = await exportRequest(`${base}&mode=custom&date_from=2026-10-15&date_to=2027-01-20`, fx.admin.token);
  assert.equal(zip.status, 200);
  assert.equal(zip.headers.get('content-type'), ZIP_TYPE);
  assert.equal(zip.headers.get('content-disposition'), zipDisposition);
  assert.equal(Buffer.compare(zip.buffer, FILE_BYTES), 0, 'the bytes are identical');

  // b: an xlsx with the full-year name.
  const xlsxDisposition = 'attachment; filename="absences_10MO_A_full_year_2026-09-01_2027-06-30.xlsx"';
  stubAnswer = { status: 200, headers: { 'content-type': XLSX_TYPE, 'content-disposition': xlsxDisposition }, body: FILE_BYTES };
  const xlsx = await exportRequest(`${base}&mode=full_year`, fx.admin.token);
  assert.equal(xlsx.status, 200);
  assert.equal(xlsx.headers.get('content-type'), XLSX_TYPE);
  assert.equal(xlsx.headers.get('content-disposition'), xlsxDisposition);
  assert.equal(Buffer.compare(xlsx.buffer, FILE_BYTES), 0, 'the bytes are identical');

  // c: no headers at all — the fallbacks.
  stubAnswer = { status: 200, headers: {}, body: FILE_BYTES };
  const fallback = await exportRequest(`${base}&mode=full_year`, fx.admin.token);
  assert.equal(fallback.status, 200);
  assert.equal(fallback.headers.get('content-type'), XLSX_TYPE);
  assert.equal(fallback.headers.get('content-disposition'), 'attachment; filename="asistencia.xlsx"');
  assert.equal(Buffer.compare(fallback.buffer, FILE_BYTES), 0, 'the bytes are identical');
});

// ─────────────────────────────────────────────────────────────────────
// R6 — the export event records mode and student filter
// ─────────────────────────────────────────────────────────────────────
test('the export event records mode and student filter', async () => {
  const fx = await createFixture();

  // a: custom without a filter.
  const custom = await exportRequest(
    `course_ids=${fx.course1.id}&academic_year_id=${fx.year.id}&mode=custom&date_from=2026-10-15&date_to=2027-01-20`,
    fx.admin.token,
  );
  assert.equal(custom.status, 200);
  let events = await exportEvents(fx.inst.id);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].payload.filters, {
    courseIds: [fx.course1.id],
    academicYearId: fx.year.id,
    mode: 'custom',
    dateFrom: '2026-10-15',
    dateTo: '2027-01-20',
    quarterId: null,
    enrollmentIds: null,
  });

  // b: quarter.
  const quarter = await exportRequest(
    `course_ids=${fx.course1.id}&academic_year_id=${fx.year.id}&mode=quarter&quarter_id=${fx.quarter.id}`,
    fx.admin.token,
  );
  assert.equal(quarter.status, 200);
  events = await exportEvents(fx.inst.id);
  assert.equal(events.length, 2);
  assert.deepEqual(events[1].payload.filters, {
    courseIds: [fx.course1.id],
    academicYearId: fx.year.id,
    mode: 'quarter',
    dateFrom: null,
    dateTo: null,
    quarterId: fx.quarter.id,
    enrollmentIds: null,
  });

  // c: full_year with a student filter.
  const fullYear = await exportRequest(
    `course_ids=${fx.course1.id}&academic_year_id=${fx.year.id}&mode=full_year&enrollment_ids=9,3,9`,
    fx.admin.token,
  );
  assert.equal(fullYear.status, 200);
  events = await exportEvents(fx.inst.id);
  assert.equal(events.length, 3);
  assert.deepEqual(events[2].payload.filters, {
    courseIds: [fx.course1.id],
    academicYearId: fx.year.id,
    mode: 'full_year',
    dateFrom: null,
    dateTo: null,
    quarterId: null,
    enrollmentIds: [3, 9],
  });

  // d: the courses are sorted and without duplicates, and the signers are
  // not a filter of the report.
  const repeated = await exportRequest(
    `course_ids=${fx.course2.id},${fx.course1.id},${fx.course2.id}&academic_year_id=${fx.year.id}&mode=custom&date_from=2026-10-15&date_to=2027-01-20`,
    fx.admin.token,
  );
  assert.equal(repeated.status, 200);
  events = await exportEvents(fx.inst.id);
  assert.equal(events.length, 4);
  assert.deepEqual(events[3].payload.filters, {
    courseIds: [fx.course1.id, fx.course2.id].sort((a, b) => a - b),
    academicYearId: fx.year.id,
    mode: 'custom',
    dateFrom: '2026-10-15',
    dateTo: '2027-01-20',
    quarterId: null,
    enrollmentIds: null,
  });
  assert.equal('signers' in events[3].payload.filters, false, 'the filters carry no signers');
});
