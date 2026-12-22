import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { randomBytes } from 'node:crypto';
import zlib from 'node:zlib';
import express from 'express';
import bcrypt from 'bcrypt';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import authRouter from '../src/controllers/auth.controller';
import exportRouter from '../src/controllers/export.controller';
import importRouter from '../src/controllers/import.controller';
import auditEventRouter from '../src/controllers/audit-event.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { clientInfo } from '../src/middleware/client-info';
import { AcademicYear } from '../src/entities/AcademicYear';
import { Course } from '../src/entities/Course';
import { Institution } from '../src/entities/Institution';
import { Quarter } from '../src/entities/Quarter';
import { Role } from '../src/entities/Role';
import { RolePermission } from '../src/entities/RolePermission';
import { buildRosterWorkbook } from './helpers/roster-workbook';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import { recordEvents } from '../src/services/domain-event.service';

// The access trail: logins, failed attempts, exports and imports. The
// migrations the trail needs are the ones of the table itself, the actor
// snapshot and the platform access (migration 39).
const MIGRATION_FILES = [
  '28_domain_events.sql',
  '38_domain_events_actor_snapshot.sql',
  '39_domain_events_platform_access.sql',
];

const TEST_INST_PREFIX = '__test_acc_inst_';
const TEST_ROLE_PREFIX = '__test_acc_role_';
const TEST_USER_PREFIX = 'testuser_acc_';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let excelServer: http.Server;
let previousExcelUrl: string | undefined;
let previousClientIpHeader: string | undefined;

// The stub of excel-service: it answers with a few bytes, or with an error
// status while the flag is set.
let excelStatus = 200;

let counter = 0;
let testUserIds: number[] = [];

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

// The rows of the audit table are removed only inside a transaction with the
// purge flag set: the table is append-only.
async function purgeRows(sql: string, params: unknown[] = []): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(sql, params);
  });
}

// The tenantless access rows an aborted run of the suites of the access
// trail can leave behind (a blocked login, a failed attempt of a test user).
// They are purged before the migration of the platform events runs: that
// migration narrows the check of the tenantless rows, and a leftover of a
// later type would make it fail. Only the prefixes of those suites are
// purged, never a row of a real user.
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
  // The ids are copied before the list is emptied: the rows of the access
  // events are found by the user they name, and a row of a user that no
  // longer exists has to be purged too.
  const ids = testUserIds;
  testUserIds = [];

  // The tenantless rows cannot be purged by institution: they are found by
  // the user they name instead — by the entity they point at, by the
  // attempted username or by the actor they name.
  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)
         OR (entity_type = 'access'
             AND (entity_id = ANY($2::int[]) OR payload->>'username' LIKE $3 OR actor_username LIKE $3))`,
    [`${TEST_INST_PREFIX}%`, ids, `${TEST_USER_PREFIX}%`],
  );

  const inst = [`${TEST_INST_PREFIX}%`];
  const users = [`${TEST_USER_PREFIX}%`];

  await AppDataSource.query(`DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM guardians WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`, users);
  await AppDataSource.query(`DELETE FROM user_courses WHERE academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`, inst);
  await AppDataSource.query(`DELETE FROM user_modules WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`, users);
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(`DELETE FROM quarters WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

async function createTestRole(perms: Array<{ resource: string; canRead?: boolean; canCreate?: boolean }>): Promise<Role> {
  const roleRepo = AppDataSource.getRepository(Role);
  const role = await roleRepo.save(roleRepo.create({
    name: uniqueName(TEST_ROLE_PREFIX),
    description: null,
    isActive: true,
    deletedAt: null,
  }));

  const permRepo = AppDataSource.getRepository(RolePermission);
  for (const p of perms) {
    await permRepo.save(permRepo.create({
      roleId: role.id,
      resource: p.resource,
      canRead: p.canRead ?? false,
      canCreate: p.canCreate ?? false,
      canUpdate: false,
      canDelete: false,
    }));
  }
  return role;
}

interface TestUser {
  id: number;
  username: string;
  password: string;
  passwordHash: string;
  token: string;
}

// Every attempt carries its own random password: a shared one would not
// prove that the trail leaves it out.
function randomPassword(): string {
  return `Aa1${randomBytes(12).toString('hex')}`;
}

// Every test user has its own random password: the trail must never carry
// it, and a shared password would not prove it.
async function newUser(roleName: string | null, institutionId: number | null): Promise<TestUser> {
  const username = uniqueName(TEST_USER_PREFIX);
  const password = randomPassword();
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await createTestUser({ username, roleName: roleName ?? undefined, institutionId });
  await AppDataSource.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [user.id, passwordHash]);
  testUserIds.push(user.id);

  return { id: user.id, username, password, passwordHash, token: user.token };
}

interface Fixture {
  instA: Institution;
  instB: Institution;
  yearA: AcademicYear;
  courseA1: Course;
  courseA2: Course;
  quarterA: Quarter;
  adminA: TestUser;
  plainA: TestUser;
  userB: TestUser;
  superadmin: TestUser;
}

async function createFixture(): Promise<Fixture> {
  const instRepo = AppDataSource.getRepository(Institution);
  const instA = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX), isActive: true, logoUrl: null, primaryColor: null, secondaryColor: null,
  }));
  const instB = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX), isActive: true, logoUrl: null, primaryColor: null, secondaryColor: null,
  }));

  const yearRepo = AppDataSource.getRepository(AcademicYear);
  const yearA = await yearRepo.save(yearRepo.create({
    name: uniqueName('y'), institutionId: instA.id,
    startDate: '2026-01-01', endDate: '2026-12-31', isActive: true, deletedAt: null,
  }));

  const courseRepo = AppDataSource.getRepository(Course);
  const courseA1 = await courseRepo.save(courseRepo.create({
    name: uniqueName('__test_acc_course_'), fullName: null, section: null,
    institutionId: instA.id, shift: 'MATUTINA', isActive: true, deletedAt: null,
  }));
  const courseA2 = await courseRepo.save(courseRepo.create({
    name: uniqueName('__test_acc_course_'), fullName: null, section: null,
    institutionId: instA.id, shift: 'MATUTINA', isActive: true, deletedAt: null,
  }));

  const quarterRepo = AppDataSource.getRepository(Quarter);
  const quarterA = await quarterRepo.save(quarterRepo.create({
    academicYearId: yearA.id, institutionId: instA.id, name: uniqueName('__test_acc_q_'),
    sequenceNumber: 1, startDate: '2026-01-01', endDate: '2026-03-31',
    description: null, isActive: true, deletedAt: null,
  }));

  // The admin of A is the seeded admin role: it reads the audit trail,
  // exports and imports.
  const adminA = await newUser('admin', instA.id);

  // The plain user of A has its own role and is scoped to one course, so
  // the export of another course is out of its scope.
  const plainRole = await createTestRole([
    { resource: 'export', canRead: true },
    { resource: 'import', canCreate: true },
    { resource: 'audit-events', canRead: true },
  ]);
  const plainA = await newUser(plainRole.name, instA.id);
  await AppDataSource.query(
    `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
    [plainA.id, courseA1.id, yearA.id],
  );

  const userB = await newUser(plainRole.name, instB.id);
  const superadmin = await newUser('superadmin', null);

  // One signer, so the export really sends signers to excel-service.
  await AppDataSource.query(
    `UPDATE users SET signature_label = 'Rector', title = 'Rector' WHERE id = $1`,
    [adminA.id],
  );

  return { instA, instB, yearA, courseA1, courseA2, quarterA, adminA, plainA, userB, superadmin };
}

interface ReqOpts {
  token?: string | null;
  institutionId?: number | null;
  body?: unknown;
  headers?: Record<string, string>;
  form?: FormData;
}

async function request(method: string, urlPath: string, opts: ReqOpts = {}): Promise<{ status: number; body: any; text: string }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  if (opts.institutionId != null) headers['X-Institution-Id'] = String(opts.institutionId);
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body, text };
}

// A request without the headers fetch adds by itself: the User-Agent case
// needs a request that really carries none.
function rawGet(urlPath: string, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const url = new URL(`${baseUrl}${urlPath}`);
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c as Buffer));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let body: any = null;
        try { body = text ? JSON.parse(text) : null; } catch { body = text; }
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// The deployment setting the address is read from, set for the length of one
// case.
async function withClientIpHeader<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.CLIENT_IP_HEADER;
  if (value === undefined) delete process.env.CLIENT_IP_HEADER;
  else process.env.CLIENT_IP_HEADER = value;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.CLIENT_IP_HEADER;
    else process.env.CLIENT_IP_HEADER = previous;
  }
}

// The events of one institution, read straight from the table.
async function eventsOfInstitution(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, event_type, entity_type, entity_id, actor_user_id, actor_username, actor_name,
            payload, institution_id, occurred_at
       FROM domain_events WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

// The events of one user, whichever institution they belong to.
async function eventsOfUser(userId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, event_type, entity_type, entity_id, actor_user_id, actor_username, actor_name,
            payload, institution_id
       FROM domain_events WHERE entity_id = $1 ORDER BY id`,
    [userId],
  );
}

async function countEvents(): Promise<number> {
  const [row] = await AppDataSource.query(`SELECT count(*)::int AS n FROM domain_events`);
  return Number(row.n);
}

// The payload of a login event carries no password: neither the submitted
// one, nor the stored hash, nor a key that could hold them.
function assertNoPassword(payload: Record<string, unknown>, secrets: string[]): void {
  const text = JSON.stringify(payload);
  for (const secret of secrets) {
    assert.equal(text.includes(secret), false, 'the payload carries a secret');
  }

  const walk = (value: unknown): void => {
    if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        assert.equal(/^password(_?hash)?$/i.test(key), false, `the payload has a "${key}" key`);
        walk(inner);
      }
    }
  };
  walk(payload);
}

function assertKeys(payload: Record<string, unknown>, expected: string[]): void {
  assert.deepEqual(Object.keys(payload).sort(), [...expected].sort(), 'the payload has exactly the expected keys');
}

// A trigger that rejects the event of one login: the write that records the
// access event has to fail with it.
async function installFailingLoginTrigger(userId: number): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_acc_fail_login ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_acc_fail_login()`);
  await AppDataSource.query(
    `CREATE OR REPLACE FUNCTION test_acc_fail_login() RETURNS trigger AS $$
     BEGIN
       IF NEW.event_type = 'LoginSucceeded' AND NEW.entity_id = ${userId} THEN
         RAISE EXCEPTION 'domain event insert failed';
       END IF;
       RETURN NEW;
     END;
     $$ LANGUAGE plpgsql`,
  );
  await AppDataSource.query(
    `CREATE TRIGGER trg_test_acc_fail_login
       BEFORE INSERT ON domain_events
       FOR EACH ROW EXECUTE FUNCTION test_acc_fail_login()`,
  );
}

async function removeFailingLoginTrigger(): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_acc_fail_login ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_acc_fail_login()`);
}

// A trigger that rejects the events of one course: the sheet that writes
// that course has to roll back with its events.
async function installFailingCourseEventTrigger(courseId: number): Promise<void> {
  await removeFailingCourseEventTrigger();
  await AppDataSource.query(
    `CREATE OR REPLACE FUNCTION test_acc_fail_course_event() RETURNS trigger AS $$
     BEGIN
       IF (NEW.payload->'after'->>'courseId')::int = ${courseId} THEN
         RAISE EXCEPTION 'domain event insert failed';
       END IF;
       RETURN NEW;
     END;
     $$ LANGUAGE plpgsql`,
  );
  await AppDataSource.query(
    `CREATE TRIGGER trg_test_acc_fail_course_event
       BEFORE INSERT ON domain_events
       FOR EACH ROW EXECUTE FUNCTION test_acc_fail_course_event()`,
  );
}

async function removeFailingCourseEventTrigger(): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_acc_fail_course_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_acc_fail_course_event()`);
}

const HEADERS = [
  'CEDULA', 'APELLIDOS NOMBRES', 'SEXO', 'NACIMIENTO',
  'REPRESENTANTE LEGAL', 'TELEFONO ESTUDIANTE', 'CORREO ESTUDIANTE',
  'TELEFONO REPRESENTANTE', 'CORREO REPRESENTANTE',
];

type RosterRow = {
  cedula?: string;
  nombre: string;
  sexo?: string;
  nacimiento?: string;
  representante?: string;
};

async function buildWorkbook(sheets: Array<{ name: string; rows: RosterRow[] }>): Promise<Buffer> {
  return buildRosterWorkbook(sheets.map(sheet => ({
    name: sheet.name,
    rows: [
      ['COLEGIO'],
      [],
      [],
      [],
      [],
      HEADERS,
      ...sheet.rows.map(r => [
        r.cedula ?? '',
        r.nombre,
        r.sexo ?? '',
        r.nacimiento ?? '',
        r.representante ?? '',
        '',
        '',
        '',
        '',
      ]),
    ],
  })));
}

// A workbook whose directory declares 1 KB for an entry that really
// inflates to 101 MB of zeros: the reader would hold all of it in memory
// before noticing that the entry is not the size it declared.
function bombWorkbook(): Buffer {
  const zeros = Buffer.alloc(101 * 1024 * 1024);
  const compressed = zlib.deflateRawSync(zeros);
  const crc = zlib.crc32(zeros);
  const nameBytes = Buffer.from('xl/worksheets/sheet1.xml', 'utf8');

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(1024, 22);
  local.writeUInt16LE(nameBytes.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(1024, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBytes.length, 12);
  end.writeUInt32LE(local.length + nameBytes.length + compressed.length, 16);

  return Buffer.concat([local, nameBytes, compressed, central, nameBytes, end]);
}

function rosterForm(buffer: Buffer, fileName: string): FormData {
  const form = new FormData();
  // The bytes are copied into a plain ArrayBuffer: a Node buffer is backed by
  // a shared one, which the Blob type does not accept.
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  form.append('file', new Blob([bytes.buffer]), fileName);
  return form;
}

before(async () => {
  await AppDataSource.initialize();
  for (const file of MIGRATION_FILES) {
    if (file === '39_domain_events_platform_access.sql') await purgeTenantlessLeftovers();
    await runMigration(file);
  }

  excelServer = http.createServer((req, res) => {
    if (excelStatus !== 200) {
      res.writeHead(excelStatus, { 'content-type': 'text/plain' });
      res.end('excel-service error');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    res.end(Buffer.from('PKfake'));
  });
  await new Promise<void>((resolve) => excelServer.listen(0, '127.0.0.1', () => resolve()));
  previousExcelUrl = process.env.EXCEL_SERVICE_URL;
  process.env.EXCEL_SERVICE_URL = `http://127.0.0.1:${(excelServer.address() as AddressInfo).port}`;

  // The deployment setting is off by default: the address of the socket is
  // what the trail stores unless a case asks for another one.
  previousClientIpHeader = process.env.CLIENT_IP_HEADER;
  delete process.env.CLIENT_IP_HEADER;

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/auth', authRouter);
  // A small route to read the client info on its own.
  app.get('/api/test/client-info', (req, res) => { res.json(clientInfo(req)); });
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/export', exportRouter);
  app.use('/api/import', importRouter);
  app.use('/api/audit-events', auditEventRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await new Promise<void>((r) => excelServer.close(() => r()));
  await removeFailingLoginTrigger();
  await removeFailingCourseEventTrigger();
  await purge();
  if (previousExcelUrl === undefined) delete process.env.EXCEL_SERVICE_URL;
  else process.env.EXCEL_SERVICE_URL = previousExcelUrl;
  if (previousClientIpHeader === undefined) delete process.env.CLIENT_IP_HEADER;
  else process.env.CLIENT_IP_HEADER = previousClientIpHeader;
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(purge);

// ─────────────────────────────────────────────────────────────────────
// R4 — the tenant of the access events
// ─────────────────────────────────────────────────────────────────────
test('R4: only a login event may have no institution, and only a failed attempt may have no entity', async () => {
  const fx = await createFixture();

  // b: an event of another type without an institution is refused by the
  // database, not by the code.
  await assert.rejects(
    () => recordEvents(AppDataSource.manager, [{
      institutionId: null,
      eventType: 'ExcelExported',
      entityType: 'academic_year',
      entityId: fx.yearA.id,
      actorUserId: fx.adminA.id,
      payload: { before: null, after: null },
    }]),
    /chk_domain_events_institution/,
    'an export without an institution is refused',
  );

  // c: an entity-less event outside a tenantless failed attempt is refused
  // too.
  await assert.rejects(
    () => recordEvents(AppDataSource.manager, [{
      institutionId: fx.instA.id,
      eventType: 'LoginSucceeded',
      entityType: 'access',
      entityId: null,
      actorUserId: fx.adminA.id,
      payload: { before: null, after: null },
    }]),
    /chk_domain_events_entity/,
    'a login event without an entity is refused',
  );

  await assert.rejects(
    () => recordEvents(AppDataSource.manager, [{
      institutionId: fx.instA.id,
      eventType: 'LoginFailed',
      entityType: 'access',
      entityId: null,
      actorUserId: null,
      payload: { before: null, after: null },
    }]),
    /chk_domain_events_entity/,
    'a failed attempt of an institution without an entity is refused',
  );

  // The one combination the schema allows: a failed attempt with a username
  // that matches no user.
  //
  // The username is unique per run and the rows are counted and purged by
  // it: the attempt of a real user that happens to live in this database
  // belongs to nobody but its own audit trail.
  const allowedUsername = uniqueName(`${TEST_USER_PREFIX}allowed_`);
  await recordEvents(AppDataSource.manager, [{
    institutionId: null,
    eventType: 'LoginFailed',
    entityType: 'access',
    entityId: null,
    actorUserId: null,
    payload: { before: null, after: null, username: allowedUsername },
  }]);
  const allowed = await AppDataSource.query(
    `SELECT count(*)::int AS n FROM domain_events
      WHERE event_type = 'LoginFailed' AND institution_id IS NULL AND entity_id IS NULL
        AND payload->>'username' = $1`,
    [allowedUsername],
  );
  assert.equal(Number(allowed[0].n), 1, 'the tenantless failed attempt was stored');
  await purgeRows(
    `DELETE FROM domain_events
      WHERE event_type = 'LoginFailed' AND institution_id IS NULL AND entity_id IS NULL
        AND payload->>'username' = $1`,
    [allowedUsername],
  );

  // d: the migration can be applied twice and changes nothing.
  await runMigration('39_domain_events_platform_access.sql');
  await runMigration('39_domain_events_platform_access.sql');

  const constraints = await AppDataSource.query(
    `SELECT conname, count(*)::int AS n
       FROM pg_constraint
      WHERE conrelid = 'domain_events'::regclass
        AND conname IN ('chk_domain_events_institution', 'chk_domain_events_entity')
      GROUP BY conname`,
  );
  const byName = new Map(constraints.map((c: any) => [c.conname, Number(c.n)]));
  assert.equal(byName.get('chk_domain_events_institution'), 1, 'the institution constraint exists once');
  assert.equal(byName.get('chk_domain_events_entity'), 1, 'the entity constraint exists once');
});

// ─────────────────────────────────────────────────────────────────────
// R8 — the client address and the user agent
// ─────────────────────────────────────────────────────────────────────
test('R8: the client address comes from the configured header, and the user agent is cut to 256', async () => {
  const loopback = /^(::ffff:)?127\.0\.0\.1$|^::1$/;

  // b: the name of the header is read without case.
  await withClientIpHeader('CF-Connecting-IP', async () => {
    const res = await request('GET', '/api/test/client-info', { headers: { 'cf-connecting-ip': '203.0.113.7' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.ip, '203.0.113.7', 'the configured header names the client');
  });

  // c: no such header — the address the server saw.
  await withClientIpHeader('cf-connecting-ip', async () => {
    const res = await request('GET', '/api/test/client-info');
    assert.match(String(res.body.ip), loopback, 'the address of the socket is used');
  });

  // d: the setting is off — the header is ignored.
  await withClientIpHeader(undefined, async () => {
    const res = await request('GET', '/api/test/client-info', { headers: { 'cf-connecting-ip': '203.0.113.7' } });
    assert.match(String(res.body.ip), loopback, 'the header is not read when the setting is off');
    assert.notEqual(res.body.ip, '203.0.113.7');
  });

  // e: a value that is not a single address falls back to the socket.
  await withClientIpHeader('cf-connecting-ip', async () => {
    for (const value of ['not-an-ip', '203.0.113.7, 198.51.100.1']) {
      const res = await request('GET', '/api/test/client-info', { headers: { 'cf-connecting-ip': value } });
      assert.match(String(res.body.ip), loopback, `"${value}" is not an address`);
    }
  });

  // f: X-Forwarded-For is never read: the hop count cannot be trusted.
  await withClientIpHeader(undefined, async () => {
    const res = await request('GET', '/api/test/client-info', { headers: { 'x-forwarded-for': '198.51.100.9' } });
    assert.match(String(res.body.ip), loopback, 'the forwarded header is ignored');
    assert.notEqual(res.body.ip, '198.51.100.9');
  });

  // g: the user agent is cut to 256 characters.
  {
    const res = await request('GET', '/api/test/client-info', { headers: { 'user-agent': 'U'.repeat(600) } });
    assert.equal(res.body.userAgent.length, 256, 'the user agent is cut');
    assert.equal(res.body.userAgent, 'U'.repeat(256));
  }

  // h: a request without a user agent stores none.
  {
    const res = await rawGet('/api/test/client-info');
    assert.equal(res.status, 200);
    assert.equal(res.body.userAgent, null, 'a request without a user agent stores none');
  }
});

// ─────────────────────────────────────────────────────────────────────
// R1 — a successful login
// ─────────────────────────────────────────────────────────────────────
test('R1: a successful login records the access event, and the password never reaches it', async () => {
  const fx = await createFixture();

  // a: the login of a user of an institution.
  const res = await request('POST', '/api/auth/login', {
    body: { username: fx.adminA.username, password: fx.adminA.password },
    headers: { 'user-agent': 'TestAgent/1.0' },
  });
  assert.equal(res.status, 200, 'the login answered');

  const events = await eventsOfInstitution(fx.instA.id);
  assert.equal(events.length, 1, 'one event was recorded');

  const event = events[0];
  assert.equal(event.event_type, 'LoginSucceeded');
  assert.equal(event.entity_type, 'access');
  assert.equal(event.entity_id, fx.adminA.id);
  assert.equal(event.actor_user_id, fx.adminA.id);
  assert.equal(event.actor_username, fx.adminA.username);
  assert.equal(event.institution_id, fx.instA.id);

  // R3: the payload carries no password, and exactly the expected keys.
  assertNoPassword(event.payload, [fx.adminA.password, fx.adminA.passwordHash]);
  assertKeys(event.payload, ['before', 'after', 'ip', 'userAgent']);
  assert.equal(event.payload.before, null);
  assert.equal(event.payload.after, null);
  assert.equal(event.payload.userAgent, 'TestAgent/1.0');

  // R8: the address of the client is the one of the configured header.
  await withClientIpHeader('cf-connecting-ip', async () => {
    const withHeader = await request('POST', '/api/auth/login', {
      body: { username: fx.plainA.username, password: fx.plainA.password },
      headers: { 'cf-connecting-ip': '203.0.113.7' },
    });
    assert.equal(withHeader.status, 200);
    const plainEvents = await eventsOfUser(fx.plainA.id);
    assert.equal(plainEvents.length, 1);
    assert.equal(plainEvents[0].payload.ip, '203.0.113.7', 'the event carries the client address');
    assertNoPassword(plainEvents[0].payload, [fx.plainA.password, fx.plainA.passwordHash]);
    assertKeys(plainEvents[0].payload, ['before', 'after', 'ip', 'userAgent']);
  });

  // b: a superadmin has no institution, so its event has no tenant either.
  const superRes = await request('POST', '/api/auth/login', {
    body: { username: fx.superadmin.username, password: fx.superadmin.password },
    headers: { 'user-agent': 'TestAgent/1.1' },
  });
  assert.equal(superRes.status, 200);

  const superEvents = await eventsOfUser(fx.superadmin.id);
  assert.equal(superEvents.length, 1, 'the superadmin recorded one event');
  assert.equal(superEvents[0].event_type, 'LoginSucceeded');
  assert.equal(superEvents[0].institution_id, null, 'the event of a superadmin has no institution');
  assert.equal(superEvents[0].entity_id, fx.superadmin.id);
  assert.equal(superEvents[0].actor_user_id, fx.superadmin.id);
  assert.equal(superEvents[0].payload.userAgent, 'TestAgent/1.1');
  assertNoPassword(superEvents[0].payload, [fx.superadmin.password, fx.superadmin.passwordHash]);
  assertKeys(superEvents[0].payload, ['before', 'after', 'ip', 'userAgent']);

  // c: the event is written before the token: a failing write answers 500
  // and issues no session.
  await installFailingLoginTrigger(fx.userB.id);
  try {
    const failed = await request('POST', '/api/auth/login', {
      body: { username: fx.userB.username, password: fx.userB.password },
    });
    assert.equal(failed.status, 500, 'the failing event answers 500');
    assert.equal(failed.body.token, undefined, 'no token was issued');
    assert.equal((await eventsOfUser(fx.userB.id)).length, 0, 'no event was stored');
  } finally {
    await removeFailingLoginTrigger();
  }
});

// ─────────────────────────────────────────────────────────────────────
// R2 — a rejected login
// ─────────────────────────────────────────────────────────────────────
test('R2: a rejected login records the attempt, and the password never reaches it', async () => {
  const fx = await createFixture();

  // a: the password of a live user of an institution is wrong.
  const wrongPassword = randomPassword();
  const wrong = await request('POST', '/api/auth/login', {
    body: { username: fx.adminA.username, password: wrongPassword },
    headers: { 'user-agent': 'TestAgent/2.0' },
  });
  assert.equal(wrong.status, 401);

  const wrongEvents = await eventsOfUser(fx.adminA.id);
  assert.equal(wrongEvents.length, 1, 'one event was recorded');
  const wrongEvent = wrongEvents[0];
  assert.equal(wrongEvent.event_type, 'LoginFailed');
  assert.equal(wrongEvent.entity_type, 'access');
  assert.equal(wrongEvent.entity_id, fx.adminA.id);
  assert.equal(wrongEvent.actor_user_id, null, 'nobody authenticated, so there is no actor');
  assert.equal(wrongEvent.institution_id, fx.instA.id);
  assert.equal(wrongEvent.payload.reason, 'wrong_password');
  assert.equal(wrongEvent.payload.username, fx.adminA.username);
  assert.equal(wrongEvent.payload.userAgent, 'TestAgent/2.0');
  assertNoPassword(wrongEvent.payload, [wrongPassword, fx.adminA.password, fx.adminA.passwordHash]);
  assertKeys(wrongEvent.payload, ['before', 'after', 'username', 'reason', 'ip', 'userAgent']);

  // b: the username matches no user.
  const unknownName = uniqueName(TEST_USER_PREFIX);
  const unknownPassword = randomPassword();
  const unknown = await request('POST', '/api/auth/login', {
    body: { username: unknownName, password: unknownPassword },
    headers: { 'user-agent': 'TestAgent/2.0' },
  });
  assert.equal(unknown.status, 401);

  const unknownEvents = await AppDataSource.query(
    `SELECT id, event_type, entity_type, entity_id, actor_user_id, payload, institution_id
       FROM domain_events
      WHERE event_type = 'LoginFailed' AND payload->>'username' = $1`,
    [unknownName],
  );
  assert.equal(unknownEvents.length, 1, 'one event was recorded');
  assert.equal(unknownEvents[0].entity_id, null, 'there is no user to point at');
  assert.equal(unknownEvents[0].institution_id, null, 'there is no institution either');
  assert.equal(unknownEvents[0].payload.reason, 'unknown_user');
  assert.equal(unknownEvents[0].payload.username, unknownName);
  assert.equal(unknownEvents[0].payload.userAgent, 'TestAgent/2.0');
  assertNoPassword(unknownEvents[0].payload, [unknownPassword]);
  assertKeys(unknownEvents[0].payload, ['before', 'after', 'username', 'reason', 'ip', 'userAgent']);

  // c: the account is disabled. The attempt carries the real password of
  // the account: the trail must not keep it.
  await AppDataSource.query(`UPDATE users SET is_active = false WHERE id = $1`, [fx.plainA.id]);
  const inactive = await request('POST', '/api/auth/login', {
    body: { username: fx.plainA.username, password: fx.plainA.password },
    headers: { 'user-agent': 'TestAgent/2.0' },
  });
  assert.equal(inactive.status, 401);
  const inactiveEvents = await eventsOfUser(fx.plainA.id);
  assert.equal(inactiveEvents.length, 1);
  assert.equal(inactiveEvents[0].payload.reason, 'inactive_user');
  assert.equal(inactiveEvents[0].entity_id, fx.plainA.id);
  assert.equal(inactiveEvents[0].institution_id, fx.instA.id);
  assert.equal(inactiveEvents[0].payload.userAgent, 'TestAgent/2.0');
  assertNoPassword(inactiveEvents[0].payload, [fx.plainA.password, fx.plainA.passwordHash]);
  assertKeys(inactiveEvents[0].payload, ['before', 'after', 'username', 'reason', 'ip', 'userAgent']);

  // d: the account was soft-deleted, with its real password.
  const deleted = await newUser('admin', fx.instA.id);
  await AppDataSource.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [deleted.id]);
  const softDeleted = await request('POST', '/api/auth/login', {
    body: { username: deleted.username, password: deleted.password },
    headers: { 'user-agent': 'TestAgent/2.0' },
  });
  assert.equal(softDeleted.status, 401);
  const deletedEvents = await eventsOfUser(deleted.id);
  assert.equal(deletedEvents.length, 1);
  assert.equal(deletedEvents[0].payload.reason, 'inactive_user');
  assert.equal(deletedEvents[0].entity_id, deleted.id);
  assert.equal(deletedEvents[0].institution_id, fx.instA.id);
  assert.equal(deletedEvents[0].payload.userAgent, 'TestAgent/2.0');
  assertNoPassword(deletedEvents[0].payload, [deleted.password, deleted.passwordHash]);
  assertKeys(deletedEvents[0].payload, ['before', 'after', 'username', 'reason', 'ip', 'userAgent']);

  // e: a superadmin with a wrong password.
  const superPassword = randomPassword();
  const superWrong = await request('POST', '/api/auth/login', {
    body: { username: fx.superadmin.username, password: superPassword },
    headers: { 'user-agent': 'TestAgent/2.0' },
  });
  assert.equal(superWrong.status, 401);
  const superEvents = await eventsOfUser(fx.superadmin.id);
  assert.equal(superEvents.length, 1);
  assert.equal(superEvents[0].event_type, 'LoginFailed');
  assert.equal(superEvents[0].payload.reason, 'wrong_password');
  assert.equal(superEvents[0].entity_id, fx.superadmin.id);
  assert.equal(superEvents[0].institution_id, null, 'a superadmin has no institution');
  assert.equal(superEvents[0].payload.userAgent, 'TestAgent/2.0');
  assertNoPassword(superEvents[0].payload, [superPassword, fx.superadmin.password, fx.superadmin.passwordHash]);
  assertKeys(superEvents[0].payload, ['before', 'after', 'username', 'reason', 'ip', 'userAgent']);

  // f: an unknown username of 500 characters is cut to 100.
  const longName = `${uniqueName(TEST_USER_PREFIX)}${'x'.repeat(500)}`;
  const longPassword = randomPassword();
  const longRes = await request('POST', '/api/auth/login', {
    body: { username: longName, password: longPassword },
    headers: { 'user-agent': 'TestAgent/2.0' },
  });
  assert.equal(longRes.status, 401);
  const longEvents = await AppDataSource.query(
    `SELECT payload FROM domain_events
      WHERE event_type = 'LoginFailed' AND entity_id IS NULL AND payload->>'username' LIKE $1`,
    [`${longName.slice(0, 40)}%`],
  );
  assert.equal(longEvents.length, 1, 'one event was recorded');
  assert.equal(longEvents[0].payload.username.length, 100, 'the attempted username is cut');
  assert.equal(longEvents[0].payload.username, longName.slice(0, 100));
  assert.equal(longEvents[0].payload.userAgent, 'TestAgent/2.0');
  assertNoPassword(longEvents[0].payload, [longPassword]);
  assertKeys(longEvents[0].payload, ['before', 'after', 'username', 'reason', 'ip', 'userAgent']);

  // g: a request without a field is not an attempt.
  const before = await countEvents();
  const noUser = await request('POST', '/api/auth/login', { body: { password: randomPassword() } });
  const noPass = await request('POST', '/api/auth/login', { body: { username: fx.adminA.username } });
  assert.equal(noUser.status, 400);
  assert.equal(noPass.status, 400);
  assert.equal(await countEvents(), before, 'no event was recorded');

  // R8: the address of the client is stored on a failed attempt too.
  await withClientIpHeader('cf-connecting-ip', async () => {
    const withHeaderPassword = randomPassword();
    const withHeader = await request('POST', '/api/auth/login', {
      body: { username: fx.userB.username, password: withHeaderPassword },
      headers: { 'cf-connecting-ip': '203.0.113.7' },
    });
    assert.equal(withHeader.status, 401);
    const userEvents = await eventsOfUser(fx.userB.id);
    assert.equal(userEvents.length, 1);
    assert.equal(userEvents[0].payload.ip, '203.0.113.7', 'the event carries the client address');
    assertNoPassword(userEvents[0].payload, [withHeaderPassword, fx.userB.password, fx.userB.passwordHash]);
    assertKeys(userEvents[0].payload, ['before', 'after', 'username', 'reason', 'ip', 'userAgent']);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R5 — an export
// ─────────────────────────────────────────────────────────────────────
test('R5: an export records the filters it used, and a rejected one records nothing', async () => {
  const fx = await createFixture();
  const from = '2026-01-01';
  const to = '2026-03-31';

  // a: the courses are sorted and without duplicates.
  const res = await request('GET',
    `/api/export/excel?mode=custom&course_ids=${fx.courseA2.id},${fx.courseA1.id},${fx.courseA2.id}&academic_year_id=${fx.yearA.id}&date_from=${from}&date_to=${to}`,
    { token: fx.adminA.token, headers: { 'user-agent': 'TestAgent/5.0' } },
  );
  assert.equal(res.status, 200, 'the file was answered');

  const events = await eventsOfInstitution(fx.instA.id);
  assert.equal(events.length, 1, 'one event was recorded');

  const event = events[0];
  assert.equal(event.event_type, 'ExcelExported');
  assert.equal(event.entity_type, 'academic_year');
  assert.equal(event.entity_id, fx.yearA.id);
  assert.equal(event.actor_user_id, fx.adminA.id);
  assert.equal(event.actor_username, fx.adminA.username);
  assert.equal(event.institution_id, fx.instA.id);
  assert.deepEqual(event.payload.filters.courseIds, [fx.courseA1.id, fx.courseA2.id].sort((a, b) => a - b));
  assert.equal(event.payload.filters.academicYearId, fx.yearA.id);
  assert.equal(event.payload.filters.dateFrom, from);
  assert.equal(event.payload.filters.dateTo, to);
  assert.equal(event.payload.filters.quarterId, null, 'there was no quarter');
  assert.equal(event.payload.before, null);
  assert.equal(event.payload.after, null);
  assert.equal(event.payload.userAgent, 'TestAgent/5.0', 'the event carries the user agent of the request');

  // e: the signers are not a filter of the report.
  assert.equal('signers' in event.payload.filters, false, 'the payload has no signers');
  assert.equal('signers' in event.payload, false);

  // b: the quarter of the request.
  const withQuarter = await request('GET',
    `/api/export/excel?mode=quarter&course_ids=${fx.courseA1.id}&academic_year_id=${fx.yearA.id}&quarter_id=${fx.quarterA.id}`,
    { token: fx.adminA.token },
  );
  assert.equal(withQuarter.status, 200);
  const quarterEvents = await eventsOfInstitution(fx.instA.id);
  const quarterEvent = quarterEvents[quarterEvents.length - 1];
  assert.equal(quarterEvent.event_type, 'ExcelExported');
  assert.equal(quarterEvent.payload.filters.quarterId, fx.quarterA.id);

  // R4 a: a superadmin exports under the institution it chose.
  const superExport = await request('GET',
    `/api/export/excel?mode=custom&course_ids=${fx.courseA1.id}&academic_year_id=${fx.yearA.id}&date_from=${from}&date_to=${to}`,
    { token: fx.superadmin.token, institutionId: fx.instA.id },
  );
  assert.equal(superExport.status, 200);
  const superEvents = await eventsOfInstitution(fx.instA.id);
  const superEvent = superEvents[superEvents.length - 1];
  assert.equal(superEvent.event_type, 'ExcelExported');
  assert.equal(superEvent.institution_id, fx.instA.id, 'the export is filed under the chosen institution');
  assert.equal(superEvent.actor_user_id, fx.superadmin.id);

  // R8: the address of the client is stored on the export too.
  await withClientIpHeader('cf-connecting-ip', async () => {
    const withHeader = await request('GET',
      `/api/export/excel?mode=custom&course_ids=${fx.courseA1.id}&academic_year_id=${fx.yearA.id}&date_from=${from}&date_to=${to}`,
      { token: fx.adminA.token, headers: { 'cf-connecting-ip': '203.0.113.7', 'user-agent': 'TestAgent/3.0' } },
    );
    assert.equal(withHeader.status, 200);
    const last = (await eventsOfInstitution(fx.instA.id)).pop();
    assert.equal(last.payload.ip, '203.0.113.7');
    assert.equal(last.payload.userAgent, 'TestAgent/3.0');
  });

  // c: excel-service answers an error — the export failed, so nothing is
  // recorded.
  const beforeError = await countEvents();
  excelStatus = 500;
  try {
    const failed = await request('GET',
      `/api/export/excel?mode=custom&course_ids=${fx.courseA1.id}&academic_year_id=${fx.yearA.id}&date_from=${from}&date_to=${to}`,
      { token: fx.adminA.token },
    );
    assert.equal(failed.status, 500, 'the error of excel-service is answered');
  } finally {
    excelStatus = 200;
  }
  assert.equal(await countEvents(), beforeError, 'no event was recorded');

  // d: a rejected request records nothing.
  const beforeRejected = await countEvents();

  const noFilters = await request('GET', `/api/export/excel?mode=custom&academic_year_id=${fx.yearA.id}&date_from=${from}&date_to=${to}`, { token: fx.adminA.token });
  assert.equal(noFilters.status, 400);

  const badCourses = await request('GET', `/api/export/excel?mode=custom&course_ids=abc&academic_year_id=${fx.yearA.id}&date_from=${from}&date_to=${to}`, { token: fx.adminA.token });
  assert.equal(badCourses.status, 400);

  const badQuarter = await request('GET', `/api/export/excel?mode=quarter&course_ids=${fx.courseA1.id}&academic_year_id=${fx.yearA.id}&quarter_id=0`, { token: fx.adminA.token });
  assert.equal(badQuarter.status, 400);

  // The plain user is scoped to one course: another one is out of its scope.
  const outOfScope = await request('GET',
    `/api/export/excel?mode=custom&course_ids=${fx.courseA2.id}&academic_year_id=${fx.yearA.id}&date_from=${from}&date_to=${to}`,
    { token: fx.plainA.token },
  );
  assert.equal(outOfScope.status, 404);

  // A quarter of another academic year does not exist.
  const otherYear = await AppDataSource.getRepository(AcademicYear).save(
    AppDataSource.getRepository(AcademicYear).create({
      name: uniqueName('y'), institutionId: fx.instA.id,
      startDate: '2025-01-01', endDate: '2025-12-31', isActive: false, deletedAt: null,
    }),
  );
  const otherQuarter = await AppDataSource.getRepository(Quarter).save(
    AppDataSource.getRepository(Quarter).create({
      academicYearId: otherYear.id, institutionId: fx.instA.id, name: uniqueName('__test_acc_q_'),
      sequenceNumber: 1, startDate: null, endDate: null, description: null, isActive: true, deletedAt: null,
    }),
  );
  const wrongQuarter = await request('GET',
    `/api/export/excel?mode=quarter&course_ids=${fx.courseA1.id}&academic_year_id=${fx.yearA.id}&quarter_id=${otherQuarter.id}`,
    { token: fx.adminA.token },
  );
  assert.equal(wrongQuarter.status, 404);

  assert.equal(await countEvents(), beforeRejected, 'no rejected export recorded anything');
});

// ─────────────────────────────────────────────────────────────────────
// R6 — an import
// ─────────────────────────────────────────────────────────────────────
test('R6: an import records the summary of the report, and a rejected one records nothing', async () => {
  const fx = await createFixture();

  // a: a workbook with two valid sheets.
  const sheetA = uniqueName('__test_acc_sheet_');
  const sheetB = uniqueName('__test_acc_sheet_');
  const buffer = await buildWorkbook([
    { name: sheetA, rows: [
      { cedula: '0912345678', nombre: 'ALVAREZ JUAN', sexo: 'M', nacimiento: '01/02/2010' },
      { cedula: '0912345679', nombre: 'PEREZ MARIA', sexo: 'F', nacimiento: '03/04/2011' },
    ] },
    { name: sheetB, rows: [
      { cedula: '0912345680', nombre: 'GOMEZ LUIS', sexo: 'M', nacimiento: '05/06/2012' },
    ] },
  ]);

  const res = await request('POST', '/api/import/roster', {
    token: fx.adminA.token,
    form: rosterForm(buffer, 'nomina.xlsx'),
  });
  assert.equal(res.status, 200, 'the report was answered');
  assert.deepEqual(res.body.errors, [], 'no sheet failed');
  assert.equal(res.body.coursesProcessed, 2);

  const events = await eventsOfInstitution(fx.instA.id);
  const importEvents = events.filter((e: any) => e.event_type === 'RosterImported');
  assert.equal(importEvents.length, 1, 'the import recorded exactly one event');
  const importEvent = importEvents[0];
  assert.equal(importEvent.entity_type, 'academic_year');
  assert.equal(importEvent.entity_id, fx.yearA.id);
  assert.equal(importEvent.actor_user_id, fx.adminA.id);
  assert.equal(importEvent.institution_id, fx.instA.id);
  assert.equal(importEvent.payload.fileName, 'nomina.xlsx');

  const summary = importEvent.payload.summary;
  assert.equal(summary.coursesProcessed, res.body.coursesProcessed);
  assert.equal(summary.studentsCreated, res.body.studentsCreated);
  assert.equal(summary.studentsUpdated, res.body.studentsUpdated);
  assert.equal(summary.enrollmentsCreated, res.body.enrollmentsCreated);
  assert.equal(summary.enrollmentsUpdated, res.body.enrollmentsUpdated);
  assert.equal(summary.guardiansUpdated, res.body.guardiansUpdated);
  assert.equal(summary.errorCount, 0);
  assert.deepEqual(summary.errors, []);
  assert.equal(importEvent.payload.before, null);
  assert.equal(importEvent.payload.after, null);

  // P4: the report of the import and the per-row events are unchanged.
  assert.deepEqual(
    Object.keys(res.body).sort(),
    ['coursesProcessed', 'enrollmentsCreated', 'enrollmentsUpdated', 'errors', 'guardiansUpdated', 'sheets', 'studentsCreated', 'studentsUpdated'],
    'the report has the same keys',
  );
  const enrollmentEvents = events.filter((e: any) => e.event_type === 'EnrollmentCreated');
  assert.equal(enrollmentEvents.length, 3, 'every row recorded its own event');

  // b: a sheet that fails and a sheet that works.
  const failSheet = uniqueName('__test_acc_sheet_');
  const okSheet = uniqueName('__test_acc_sheet_');
  const failBuffer = await buildWorkbook([
    { name: failSheet, rows: [{ cedula: '0912345681', nombre: 'FALLA JUAN' }] },
    { name: okSheet, rows: [{ cedula: '0912345682', nombre: 'SIRVE MARIA' }] },
  ]);
  const failCourse = await AppDataSource.getRepository(Course).save(
    AppDataSource.getRepository(Course).create({
      // The import matches the course by the name of the sheet, in upper
      // case.
      name: failSheet.toUpperCase(), fullName: null, section: null, institutionId: fx.instA.id,
      shift: 'MATUTINA', isActive: true, deletedAt: null,
    }),
  );
  await installFailingCourseEventTrigger(failCourse.id);
  try {
    const failRes = await request('POST', '/api/import/roster', {
      token: fx.adminA.token,
      form: rosterForm(failBuffer, 'nomina2.xlsx'),
    });
    assert.equal(failRes.status, 200);
    assert.equal(failRes.body.errors.length, 1, 'the failing sheet reported its error');

    const afterFail = await eventsOfInstitution(fx.instA.id);
    const failEvent = afterFail.filter((e: any) => e.event_type === 'RosterImported').pop();
    assert.equal(failEvent.payload.summary.errorCount, failRes.body.errors.length, 'the count matches the report');
    assert.deepEqual(failEvent.payload.summary.errors, failRes.body.errors, 'the errors match the report');
    assert.equal(failEvent.payload.summary.coursesProcessed, failRes.body.coursesProcessed);
  } finally {
    await removeFailingCourseEventTrigger();
  }

  // c: a workbook with sixty errors: the event keeps the first fifty.
  const errorSheet = uniqueName('__test_acc_sheet_');
  const errorRows = Array.from({ length: 60 }, (_, i) => ({
    cedula: '9'.repeat(30),
    nombre: `ERROR NUMERO ${i}`,
  }));
  const errorBuffer = await buildWorkbook([{ name: errorSheet, rows: errorRows }]);
  const errorRes = await request('POST', '/api/import/roster', {
    token: fx.adminA.token,
    form: rosterForm(errorBuffer, 'nomina3.xlsx'),
  });
  assert.equal(errorRes.status, 200);
  assert.equal(errorRes.body.errors.length, 60, 'every row failed');

  const errorEvents = await eventsOfInstitution(fx.instA.id);
  const errorEvent = errorEvents.filter((e: any) => e.event_type === 'RosterImported').pop();
  assert.equal(errorEvent.payload.summary.errorCount, 60, 'the count is the real one');
  assert.equal(errorEvent.payload.summary.errors.length, 50, 'the errors are cut to fifty');
  assert.deepEqual(errorEvent.payload.summary.errors, errorRes.body.errors.slice(0, 50), 'the first fifty in order');

  // d: a request without a file records nothing.
  const beforeRejected = await countEvents();
  const noFile = await request('POST', '/api/import/roster', { token: fx.adminA.token });
  assert.equal(noFile.status, 400);
  assert.equal(await countEvents(), beforeRejected, 'no event was recorded');

  // d: an institution without an active academic year rejects the whole
  // import and records nothing.
  const importsBefore = (await eventsOfInstitution(fx.instA.id))
    .filter((e: any) => e.event_type === 'RosterImported').length;
  await AppDataSource.query(`UPDATE academic_years SET is_active = false WHERE id = $1`, [fx.yearA.id]);
  try {
    const beforeNoYear = await countEvents();
    const noYear = await request('POST', '/api/import/roster', {
      token: fx.adminA.token,
      form: rosterForm(buffer, 'nomina-sin-ano.xlsx'),
    });
    assert.equal(noYear.status, 400);
    assert.equal(await countEvents(), beforeNoYear, 'no event was recorded');
    const importsAfter = (await eventsOfInstitution(fx.instA.id))
      .filter((e: any) => e.event_type === 'RosterImported').length;
    assert.equal(importsAfter, importsBefore, 'the import recorded no event');
  } finally {
    await AppDataSource.query(`UPDATE academic_years SET is_active = true WHERE id = $1`, [fx.yearA.id]);
  }

  // e: the name of the file is cut to 255 characters.
  const longName = `${'n'.repeat(300)}.xlsx`;
  const longRes = await request('POST', '/api/import/roster', {
    token: fx.adminA.token,
    form: rosterForm(buffer, longName),
  });
  assert.equal(longRes.status, 200);
  const longEvents = await eventsOfInstitution(fx.instA.id);
  const longEvent = longEvents.filter((e: any) => e.event_type === 'RosterImported').pop();
  assert.equal(longEvent.payload.fileName.length, 255, 'the name of the file is cut');
  assert.equal(longEvent.payload.fileName, longName.slice(0, 255));

  // R4 a: a superadmin imports under the institution it chose.
  const superImport = await request('POST', '/api/import/roster', {
    token: fx.superadmin.token,
    institutionId: fx.instA.id,
    form: rosterForm(buffer, 'nomina-super.xlsx'),
  });
  assert.equal(superImport.status, 200);
  const superEvents = await eventsOfInstitution(fx.instA.id);
  const superEvent = superEvents.filter((e: any) => e.event_type === 'RosterImported').pop();
  assert.equal(superEvent.institution_id, fx.instA.id, 'the import is filed under the chosen institution');
  assert.equal(superEvent.actor_user_id, fx.superadmin.id);

  // R8: the address of the client is stored on the import too.
  await withClientIpHeader('cf-connecting-ip', async () => {
    const withHeader = await request('POST', '/api/import/roster', {
      token: fx.adminA.token,
      headers: { 'cf-connecting-ip': '203.0.113.7', 'user-agent': 'TestAgent/4.0' },
      form: rosterForm(buffer, 'nomina-ip.xlsx'),
    });
    assert.equal(withHeader.status, 200);
    const last = (await eventsOfInstitution(fx.instA.id)).filter((e: any) => e.event_type === 'RosterImported').pop();
    assert.equal(last.payload.ip, '203.0.113.7');
    assert.equal(last.payload.userAgent, 'TestAgent/4.0');
  });

  // R4b: a file whose entries inflate over the limit is refused with its own
  // message and records nothing.
  const beforeBomb = await countEvents();
  const bomb = await request('POST', '/api/import/roster', {
    token: fx.adminA.token,
    form: rosterForm(bombWorkbook(), 'bomba.xlsx'),
  });
  assert.equal(bomb.status, 400);
  assert.equal(bomb.body.error, 'El archivo es demasiado grande una vez descomprimido (máximo 100 MB)');
  assert.equal(await countEvents(), beforeBomb, 'the refused file recorded no event');
});

// ─────────────────────────────────────────────────────────────────────
// R7 — the platform view
// ─────────────────────────────────────────────────────────────────────
test('R7: the platform view answers only a superadmin, and only for the events with no institution', async () => {
  const fx = await createFixture();

  // The three events the view has to separate: the login of a superadmin
  // (no institution), the attempt of an unknown username (no institution,
  // no user) and the login of a user of A (with institution).
  await request('POST', '/api/auth/login', {
    body: { username: fx.superadmin.username, password: fx.superadmin.password },
  });
  const unknownName = uniqueName(TEST_USER_PREFIX);
  await request('POST', '/api/auth/login', {
    body: { username: unknownName, password: 'WhateverPassword123!' },
  });
  await request('POST', '/api/auth/login', {
    body: { username: fx.adminA.username, password: fx.adminA.password },
  });

  const superLogin = (await eventsOfUser(fx.superadmin.id))[0];
  const institutionLogin = (await eventsOfUser(fx.adminA.id))[0];
  const unknownLogin = (await AppDataSource.query(
    `SELECT id FROM domain_events WHERE event_type = 'LoginFailed' AND payload->>'username' = $1`,
    [unknownName],
  ))[0];

  // a: the superadmin sees the two tenantless events and not the one of
  // the institution.
  const res = await request('GET', '/api/audit-events?scope=platform', { token: fx.superadmin.token });
  assert.equal(res.status, 200);

  const ids = res.body.items.map((i: any) => Number(i.id));
  assert.ok(ids.includes(Number(superLogin.id)), 'the login of the superadmin is in the view');
  assert.ok(ids.includes(Number(unknownLogin.id)), 'the attempt of the unknown username is in the view');
  assert.equal(ids.includes(Number(institutionLogin.id)), false, 'the login of the institution is not in the view');

  // The order is the newest first: the attempt came after the login.
  const superIndex = ids.indexOf(Number(superLogin.id));
  const unknownIndex = ids.indexOf(Number(unknownLogin.id));
  assert.ok(unknownIndex < superIndex, 'the newest event comes first');

  // The item of the unknown username has no entity.
  const unknownItem = res.body.items.find((i: any) => Number(i.id) === Number(unknownLogin.id));
  assert.equal(unknownItem.entityId, null, 'the attempt of an unknown user has no entity');

  // Every item of the view belongs to no institution.
  const institutions = await AppDataSource.query(
    `SELECT DISTINCT institution_id FROM domain_events WHERE id = ANY($1::bigint[])`,
    [ids],
  );
  assert.equal(institutions.length, 1, 'one distinct tenant in the view');
  assert.equal(institutions[0].institution_id, null, 'the view answers for the rows with no institution');

  // b: the chosen institution does not change the view.
  const withInstitution = await request('GET', '/api/audit-events?scope=platform', {
    token: fx.superadmin.token, institutionId: fx.instA.id,
  });
  assert.equal(withInstitution.status, 200);
  assert.deepEqual(
    withInstitution.body.items.map((i: any) => Number(i.id)),
    ids,
    'the chosen institution does not change the view',
  );

  // c: another role is refused, whatever its permissions.
  const refused = await request('GET', '/api/audit-events?scope=platform', { token: fx.adminA.token });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error, 'Solo un superadmin puede ver los eventos de plataforma');

  // d: the filter of the event type applies.
  const onlyFailed = await request('GET', '/api/audit-events?scope=platform&event_type=LoginFailed', {
    token: fx.superadmin.token,
  });
  assert.equal(onlyFailed.status, 200);
  assert.ok(onlyFailed.body.items.length > 0);
  assert.ok(onlyFailed.body.items.every((i: any) => i.eventType === 'LoginFailed'), 'only failed attempts');

  // e: the filter of the entity applies.
  const onlySuper = await request('GET', `/api/audit-events?scope=platform&entity_type=access&entity_id=${fx.superadmin.id}`, {
    token: fx.superadmin.token,
  });
  assert.equal(onlySuper.status, 200);
  assert.ok(onlySuper.body.items.length > 0);
  assert.ok(onlySuper.body.items.every((i: any) => Number(i.entityId) === fx.superadmin.id), 'only the events of the superadmin');

  // f: the paging walks the tenantless events.
  await request('POST', '/api/auth/login', {
    body: { username: fx.superadmin.username, password: fx.superadmin.password },
  });
  const page1 = await request('GET', `/api/audit-events?scope=platform&entity_type=access&entity_id=${fx.superadmin.id}&limit=1`, {
    token: fx.superadmin.token,
  });
  assert.equal(page1.status, 200);
  assert.equal(page1.body.items.length, 1, 'the page holds one item');
  assert.ok(page1.body.nextBeforeId, 'the page names the next one');

  const page2 = await request('GET', `/api/audit-events?scope=platform&entity_type=access&entity_id=${fx.superadmin.id}&limit=1&before_id=${page1.body.nextBeforeId}`, {
    token: fx.superadmin.token,
  });
  assert.equal(page2.status, 200);
  assert.equal(page2.body.items.length, 1, 'the second page holds one item');
  assert.notEqual(Number(page2.body.items[0].id), Number(page1.body.items[0].id), 'the pages do not overlap');
  assert.ok(
    Number(page2.body.items[0].id) < Number(page1.body.items[0].id),
    'the second page is the older one',
  );

  // g: an event of an institution is never a paging anchor.
  const anchored = await request('GET', `/api/audit-events?scope=platform&before_id=${institutionLogin.id}`, {
    token: fx.superadmin.token,
  });
  assert.equal(anchored.status, 200);
  assert.deepEqual(anchored.body.items, [], 'the page is empty');

  // h: the enrollment filter does not exist in the platform view.
  const withEnrollment = await request('GET', '/api/audit-events?scope=platform&enrollment_id=1', {
    token: fx.superadmin.token,
  });
  assert.equal(withEnrollment.status, 400);
  assert.equal(withEnrollment.body.error, 'Parámetros de consulta inválidos');

  // i: another scope is a bad query.
  const wrongScope = await request('GET', '/api/audit-events?scope=all', { token: fx.superadmin.token });
  assert.equal(wrongScope.status, 400);

  // j: the limit is validated as in the institution listing.
  const badLimit = await request('GET', '/api/audit-events?scope=platform&limit=0', { token: fx.superadmin.token });
  assert.equal(badLimit.status, 400);
});

// ─────────────────────────────────────────────────────────────────────
// P1 — the answers of the login did not change
// ─────────────────────────────────────────────────────────────────────
test('P1: the login answers the same body and the same messages', async () => {
  const fx = await createFixture();

  const ok = await request('POST', '/api/auth/login', {
    body: { username: fx.adminA.username, password: fx.adminA.password },
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.body).sort(), ['token', 'user']);
  assert.ok(ok.body.token, 'the body carries a token');
  assert.deepEqual(
    Object.keys(ok.body.user).sort(),
    [
      'avatarUrl', 'email', 'fullName', 'id', 'institution', 'institutionId', 'moduleKeys',
      'roleId', 'roleName', 'signatureLabel', 'title', 'username',
    ],
    'the user carries the same fields',
  );

  // Every rejected login answers the same message.
  const unknown = await request('POST', '/api/auth/login', {
    body: { username: uniqueName(TEST_USER_PREFIX), password: 'WhateverPassword123!' },
  });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.body.error, 'Credenciales inválidas');

  const wrong = await request('POST', '/api/auth/login', {
    body: { username: fx.adminA.username, password: 'WrongPassword123!' },
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error, 'Credenciales inválidas');

  const inactiveUser = await newUser('admin', fx.instA.id);
  await AppDataSource.query(`UPDATE users SET is_active = false WHERE id = $1`, [inactiveUser.id]);
  const inactive = await request('POST', '/api/auth/login', {
    body: { username: inactiveUser.username, password: inactiveUser.password },
  });
  assert.equal(inactive.status, 401);
  assert.equal(inactive.body.error, 'Credenciales inválidas');

  // A request without a field answers the same message.
  const missing = await request('POST', '/api/auth/login', { body: { username: fx.adminA.username } });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, 'username y password requeridos');
});

// ─────────────────────────────────────────────────────────────────────
// P2 — the institution listing did not change
// ─────────────────────────────────────────────────────────────────────
test('P2: the listing of an institution answers only for that institution', async () => {
  const fx = await createFixture();

  await request('POST', '/api/auth/login', {
    body: { username: fx.superadmin.username, password: fx.superadmin.password },
  });
  await request('POST', '/api/auth/login', {
    body: { username: fx.adminA.username, password: fx.adminA.password },
  });
  await request('POST', '/api/auth/login', {
    body: { username: fx.userB.username, password: fx.userB.password },
  });

  // A superadmin with an institution chosen does not see the tenantless
  // login events.
  const superList = await request('GET', '/api/audit-events', {
    token: fx.superadmin.token, institutionId: fx.instA.id,
  });
  assert.equal(superList.status, 200);
  const superIds = superList.body.items.map((i: any) => Number(i.id));
  const superLogin = (await eventsOfUser(fx.superadmin.id))[0];
  assert.equal(superIds.includes(Number(superLogin.id)), false, 'the tenantless login is not in the listing');

  // The admin of A does not see the login of the user of B.
  const adminList = await request('GET', '/api/audit-events', { token: fx.adminA.token });
  assert.equal(adminList.status, 200);
  const adminIds = adminList.body.items.map((i: any) => Number(i.id));
  const userBLogin = (await eventsOfUser(fx.userB.id))[0];
  assert.equal(adminIds.includes(Number(userBLogin.id)), false, 'the login of the other institution is not in the listing');
  const adminLogin = (await eventsOfUser(fx.adminA.id))[0];
  assert.ok(adminIds.includes(Number(adminLogin.id)), 'the login of the institution is in the listing');

  // A superadmin without an institution chosen gets the same 400.
  const noInstitution = await request('GET', '/api/audit-events', { token: fx.superadmin.token });
  assert.equal(noInstitution.status, 400);
  assert.equal(noInstitution.body.error, 'Selecciona una institución');
});

// ─────────────────────────────────────────────────────────────────────
// P3 — no other request records anything
// ─────────────────────────────────────────────────────────────────────
test('P3: no request other than the login, the export and the import records an event', async () => {
  const fx = await createFixture();

  const before = await countEvents();

  const me = await request('GET', '/api/auth/me', { token: fx.adminA.token });
  assert.equal(me.status, 200);

  const logout = await request('POST', '/api/auth/logout', { token: fx.adminA.token });
  assert.equal(logout.status, 200);

  const listing = await request('GET', '/api/audit-events', { token: fx.adminA.token });
  assert.equal(listing.status, 200);

  assert.equal(await countEvents(), before, 'no event was recorded');
});
