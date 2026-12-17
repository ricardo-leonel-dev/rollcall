import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import authRouter from '../src/controllers/auth.controller';
import userRouter from '../src/controllers/user.controller';
import absenceRouter from '../src/controllers/absence.controller';
import quarterRouter from '../src/controllers/quarter.controller';
import academicYearRouter from '../src/controllers/academic-year.controller';
import nonSchoolDayRouter from '../src/controllers/non-school-day.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import { nonSchoolDayCreate } from '../src/schemas/non-school-day.schema';

const MIGRATION_FILE = '41_non_school_days.sql';

const TEST_INST_PREFIX = '__test_nsd_';
const TEST_ROLE_PREFIX = '__test_nsd_role_';
const TEST_USER_PREFIX = 'testuser_nsd_';
const YEAR_PREFIX = '__nsd_';

const PERIOD_INVALID = 'Las fechas deben estar dentro del período escolar de un mismo año lectivo (del inicio del primer trimestre al fin del último)';
const NO_BUSINESS_DAYS = 'El rango no contiene días hábiles';
const ALL_REGISTERED = 'Todas las fechas ya están registradas como días sin clases';
const NOT_FOUND = 'Día sin clases no encontrado';

const QUARTER_NAMES = ['Primer Trimestre', 'Segundo Trimestre', 'Tercer Trimestre'];

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

function migrationPath(filename: string): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'postgres', filename),
    path.resolve(process.cwd(), '..', 'postgres', filename),
  ];
  const p = candidates.find((candidate) => fs.existsSync(candidate));
  if (!p) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return p;
}

async function runMigration(): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(MIGRATION_FILE), 'utf8'));
}

async function deleteByInstitution(table: string): Promise<void> {
  await AppDataSource.query(
    `DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
  );
}

// Everything a test writes, minus the academic years and quarters of the
// shared fixture: those are rebuilt once and must survive every test.
async function cleanupData(): Promise<void> {
  // The audit table is append-only: its rows only go away with the purge flag
  // set inside the very transaction that deletes them.
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events
        WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)
           OR actor_username LIKE $2
           OR entity_id IN (SELECT id FROM users WHERE username LIKE $2)`,
      [`${TEST_INST_PREFIX}%`, `${TEST_USER_PREFIX}%`],
    );
  });
  await deleteByInstitution('non_school_days');
  await deleteByInstitution('absences');
  await deleteByInstitution('enrollments');
  await deleteByInstitution('students');
  await deleteByInstitution('courses');
  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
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
}

async function cleanupAll(): Promise<void> {
  await cleanupData();
  await deleteByInstitution('quarters');
  await deleteByInstitution('academic_years');
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, [`${TEST_INST_PREFIX}%`]);
}

async function createTestInstitution(): Promise<number> {
  const [row] = await AppDataSource.query(
    `INSERT INTO institutions (name, is_active) VALUES ($1, TRUE) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
  return Number(row.id);
}

async function createTestRole(perms: Array<{
  resource: string;
  canRead?: boolean;
  canCreate?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
}>): Promise<{ id: number; name: string }> {
  const name = uniqueName(TEST_ROLE_PREFIX);
  const [role] = await AppDataSource.query(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, NULL, TRUE) RETURNING id, name`,
    [name],
  );
  for (const p of perms) {
    await AppDataSource.query(
      `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [role.id, p.resource, p.canRead ?? false, p.canCreate ?? false, p.canUpdate ?? false, p.canDelete ?? false],
    );
  }
  return { id: Number(role.id), name };
}

async function createUser(roleName: string, institutionId: number | null) {
  return createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName,
    institutionId,
  });
}

interface YearOptions {
  isActive?: boolean;
  startDate?: string | null;
  endDate?: string | null;
  deleted?: boolean;
}

async function insertYear(institutionId: number, options: YearOptions = {}): Promise<number> {
  counter += 1;
  const [row] = await AppDataSource.query(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active, deleted_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      `${YEAR_PREFIX}y${counter}`,
      institutionId,
      options.startDate ?? null,
      options.endDate ?? null,
      options.isActive ?? false,
      options.deleted ? new Date() : null,
    ],
  );
  return Number(row.id);
}

async function insertQuarter(
  academicYearId: number,
  institutionId: number,
  sequenceNumber: number,
  startDate: string | null,
  endDate: string | null,
  options: { deleted?: boolean } = {},
): Promise<number> {
  const [row] = await AppDataSource.query(
    `INSERT INTO quarters (academic_year_id, institution_id, name, sequence_number, start_date, end_date, is_active, deleted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      academicYearId,
      institutionId,
      QUARTER_NAMES[sequenceNumber - 1],
      sequenceNumber,
      startDate,
      endDate,
      !options.deleted,
      options.deleted ? new Date() : null,
    ],
  );
  return Number(row.id);
}

async function insertDay(
  institutionId: number,
  date: string,
  reason: string,
  createdBy: number | null = null,
): Promise<number> {
  const [row] = await AppDataSource.query(
    `INSERT INTO non_school_days (institution_id, date, reason, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
    [institutionId, date, reason, createdBy],
  );
  return Number(row.id);
}

async function daysOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, institution_id, date::text AS date, reason, created_by, created_at, updated_at,
            is_active, deleted_at, deleted_by
       FROM non_school_days WHERE institution_id = $1 ORDER BY date, id`,
    [institutionId],
  );
}

async function liveDaysOf(institutionId: number): Promise<any[]> {
  return (await daysOf(institutionId)).filter((row) => row.deleted_at === null);
}

async function request(
  method: string,
  urlPath: string,
  opts: { token?: string | null; institutionId?: number | null; body?: unknown } = {},
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  if (opts.institutionId != null) headers['X-Institution-Id'] = String(opts.institutionId);
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

// ── shared fixture (R13) ──────────────────────────────────────────────
// Institution A: active year AY1, non-active year AY0, a year whose quarters
// are all soft-deleted (AYN) and a soft-deleted year with live quarters (AYD).
// Institution B: one year spanning 2028-02-07..2028-11-24.
interface Fixture {
  a: number;
  b: number;
  ay1: number;
  ay0: number;
  ayn: number;
  ayd: number;
}

let fixture: Fixture;

async function buildFixture(): Promise<void> {
  const a = await createTestInstitution();
  const b = await createTestInstitution();

  const ay1 = await insertYear(a, { isActive: true });
  await insertQuarter(ay1, a, 1, '2026-02-02', '2026-04-30');
  await insertQuarter(ay1, a, 2, '2026-05-11', '2026-07-31');
  await insertQuarter(ay1, a, 3, '2026-08-10', '2026-11-27');

  const ay0 = await insertYear(a);
  await insertQuarter(ay0, a, 1, '2025-02-03', '2025-05-30');
  await insertQuarter(ay0, a, 2, '2025-06-09', '2025-09-26');
  await insertQuarter(ay0, a, 3, '2025-10-06', '2026-01-30');

  const ayn = await insertYear(a, { startDate: '2029-01-01', endDate: '2029-12-31' });
  await insertQuarter(ayn, a, 1, '2029-02-05', '2029-04-27', { deleted: true });
  await insertQuarter(ayn, a, 2, '2029-05-14', '2029-07-27', { deleted: true });
  await insertQuarter(ayn, a, 3, '2029-08-13', '2029-11-30', { deleted: true });

  const ayd = await insertYear(a, { deleted: true });
  await insertQuarter(ayd, a, 1, '2030-02-04', '2030-04-26');
  await insertQuarter(ayd, a, 2, '2030-05-13', '2030-07-26');
  await insertQuarter(ayd, a, 3, '2030-08-12', '2030-11-29');

  const bYear = await insertYear(b, { isActive: true });
  await insertQuarter(bYear, b, 1, '2028-02-07', '2028-04-28');
  await insertQuarter(bYear, b, 2, '2028-05-08', '2028-07-28');
  await insertQuarter(bYear, b, 3, '2028-08-07', '2028-11-24');

  fixture = { a, b, ay1, ay0, ayn, ayd };
}

before(async () => {
  await AppDataSource.initialize();
  // The institution middleware resolves the course scope through
  // user_courses.academic_year_id, and the audit rows keep the actor snapshot:
  // columns the seeded schema of this database does not carry.
  await AppDataSource.query(`ALTER TABLE user_courses ADD COLUMN IF NOT EXISTS academic_year_id INTEGER`);
  await AppDataSource.query(`ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_username VARCHAR(100) NULL`);
  await AppDataSource.query(`ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_name VARCHAR(200) NULL`);
  await runMigration();

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/auth', authRouter);
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/users', userRouter);
  app.use('/api/absences', absenceRouter);
  app.use('/api/quarters', quarterRouter);
  app.use('/api/academic-years', academicYearRouter);
  app.use('/api/non-school-days', nonSchoolDayRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  await buildFixture();
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await cleanupAll();
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(cleanupData);

// ─────────────────────────────────────────────────────────────────────
// R1 — the table
// ─────────────────────────────────────────────────────────────────────
test('the migration creates non_school_days with the expected columns and constraints', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the table has the expected columns',
      run: async () => {
        const columns = await AppDataSource.query(
          `SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
             FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'non_school_days'`,
        );
        const byName = new Map<string, any>(columns.map((c: any) => [c.column_name, c]));

        const expected: Array<[string, string, boolean]> = [
          ['id', 'integer', false],
          ['institution_id', 'integer', false],
          ['date', 'date', false],
          ['reason', 'character varying', false],
          ['created_by', 'integer', true],
          ['created_at', 'timestamp with time zone', false],
          ['updated_at', 'timestamp with time zone', false],
          ['is_active', 'boolean', false],
          ['deleted_at', 'timestamp with time zone', true],
          ['deleted_by', 'integer', true],
        ];
        for (const [name, type, nullable] of expected) {
          const col = byName.get(name);
          assert.ok(col, `column ${name} exists`);
          assert.equal(col.data_type, type, `column ${name} type`);
          assert.equal(col.is_nullable, nullable ? 'YES' : 'NO', `column ${name} nullability`);
        }
        assert.equal(byName.get('reason').character_maximum_length, 150, 'reason is varchar(150)');
        assert.match(String(byName.get('is_active').column_default), /true/i, 'is_active defaults to true');
        assert.match(String(byName.get('created_at').column_default), /now\(\)/i, 'created_at defaults to now()');
        assert.match(String(byName.get('updated_at').column_default), /now\(\)/i, 'updated_at defaults to now()');

        const pk = await AppDataSource.query(
          `SELECT kcu.column_name
             FROM information_schema.table_constraints tc
             JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name
            WHERE tc.table_schema = current_schema()
              AND tc.table_name = 'non_school_days'
              AND tc.constraint_type = 'PRIMARY KEY'`,
        );
        assert.deepEqual(pk.map((r: any) => r.column_name), ['id'], 'id is the primary key');

        const fks = await AppDataSource.query(
          `SELECT kcu.column_name, ccu.table_name AS referenced_table
             FROM information_schema.table_constraints tc
             JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name
             JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
            WHERE tc.table_schema = current_schema()
              AND tc.table_name = 'non_school_days'
              AND tc.constraint_type = 'FOREIGN KEY'
            ORDER BY kcu.column_name`,
        );
        assert.deepEqual(
          fks.map((f: any) => `${f.column_name}->${f.referenced_table}`),
          ['created_by->users', 'deleted_by->users', 'institution_id->institutions'],
          'the foreign keys point at institutions and users',
        );
      },
    },
    {
      name: 'two live rows with the same institution and date cannot coexist',
      run: async () => {
        const inst = await createTestInstitution();
        await insertDay(inst, '2026-03-04', 'Paro');

        await assert.rejects(
          () => insertDay(inst, '2026-03-04', 'Otro'),
          (err: Error) =>
            /duplicate key/.test(err.message) &&
            err.message.includes('uq_non_school_days_institution_date'),
        );

        assert.equal((await liveDaysOf(inst)).length, 1, 'the second insert did not create a row');
      },
    },
    {
      name: 'a date freed by a soft delete can be registered again',
      run: async () => {
        const inst = await createTestInstitution();
        await insertDay(inst, '2026-03-04', 'Paro');
        await AppDataSource.query(
          `UPDATE non_school_days SET deleted_at = NOW(), is_active = FALSE WHERE institution_id = $1`,
          [inst],
        );

        await insertDay(inst, '2026-03-04', 'Feriado');

        const rows = await daysOf(inst);
        assert.equal(rows.length, 2, 'the deleted row and the new one coexist');
        assert.equal((await liveDaysOf(inst)).length, 1, 'only one row is live');
      },
    },
    {
      name: 'the same date can exist in two different institutions',
      run: async () => {
        const a = await createTestInstitution();
        const b = await createTestInstitution();

        await insertDay(a, '2026-03-04', 'Paro');
        await insertDay(b, '2026-03-04', 'Paro');

        assert.equal((await liveDaysOf(a)).length, 1);
        assert.equal((await liveDaysOf(b)).length, 1);
      },
    },
    {
      name: 'the migration can be applied twice in a row without error',
      run: async () => {
        const columnsBefore = await AppDataSource.query(
          `SELECT column_name, data_type, character_maximum_length, is_nullable
             FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'non_school_days'
            ORDER BY column_name`,
        );
        const permissionsBefore = await AppDataSource.query(
          `SELECT role_id, resource, can_read, can_create, can_update, can_delete
             FROM role_permissions WHERE resource = 'non-school-days' ORDER BY role_id`,
        );

        await runMigration();
        await runMigration();

        const columnsAfter = await AppDataSource.query(
          `SELECT column_name, data_type, character_maximum_length, is_nullable
             FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'non_school_days'
            ORDER BY column_name`,
        );
        const permissionsAfter = await AppDataSource.query(
          `SELECT role_id, resource, can_read, can_create, can_update, can_delete
             FROM role_permissions WHERE resource = 'non-school-days' ORDER BY role_id`,
        );

        assert.deepEqual(columnsAfter, columnsBefore, 'the columns did not change');
        assert.deepEqual(permissionsAfter, permissionsBefore, 'the permission rows did not change');
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R2 — the initial permissions of the new resource
// ─────────────────────────────────────────────────────────────────────
test('the migration seeds the non-school-days permission for the four roles only', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'rector, admin, inspector general and superadmin can read, create and delete',
      run: async () => {
        const rows = await AppDataSource.query(
          `SELECT r.name AS role_name, rp.can_read, rp.can_create, rp.can_update, rp.can_delete
             FROM role_permissions rp
             JOIN roles r ON r.id = rp.role_id
            WHERE rp.resource = 'non-school-days'`,
        );

        for (const roleName of ['rector', 'admin', 'inspector general', 'superadmin']) {
          const matching = rows.filter((r: any) => r.role_name === roleName);
          assert.equal(matching.length, 1, `one non-school-days row for ${roleName}`);
          assert.equal(matching[0].can_read, true, `${roleName} can read`);
          assert.equal(matching[0].can_create, true, `${roleName} can create`);
          assert.equal(matching[0].can_update, false, `${roleName} cannot update`);
          assert.equal(matching[0].can_delete, true, `${roleName} can delete`);
        }
      },
    },
    {
      name: 'no other role gets a non-school-days row',
      run: async () => {
        const rows = await AppDataSource.query(
          `SELECT r.name AS role_name
             FROM role_permissions rp
             JOIN roles r ON r.id = rp.role_id
            WHERE rp.resource = 'non-school-days' AND r.name LIKE $1`,
          [`${TEST_ROLE_PREFIX}%`],
        );
        assert.deepEqual(rows, [], 'the test roles of this file are not seeded');

        const others = await AppDataSource.query(
          `SELECT r.name AS role_name
             FROM role_permissions rp
             JOIN roles r ON r.id = rp.role_id
            WHERE rp.resource = 'non-school-days'
              AND r.name IN ('teacher', 'inspector de apoyo', 'readonly')`,
        );
        assert.deepEqual(others, [], 'teacher, inspector de apoyo and readonly have no row');
      },
    },
    {
      name: 'a row that already exists for the resource is left as it was',
      run: async () => {
        const role = await createTestRole([
          { resource: 'non-school-days', canRead: false, canCreate: true, canUpdate: true, canDelete: false },
        ]);

        await runMigration();

        const rows = await AppDataSource.query(
          `SELECT can_read, can_create, can_update, can_delete
             FROM role_permissions WHERE role_id = $1 AND resource = 'non-school-days'`,
          [role.id],
        );
        assert.equal(rows.length, 1, 'still exactly one row');
        assert.deepEqual(
          [rows[0].can_read, rows[0].can_create, rows[0].can_update, rows[0].can_delete],
          [false, true, true, false],
          'the flags were not changed',
        );
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// P1 — the absence range keeps skipping weekends
// ─────────────────────────────────────────────────────────────────────
async function createEnrollmentFixture(institutionId: number, academicYearId: number): Promise<number> {
  const [course] = await AppDataSource.query(
    `INSERT INTO courses (name, institution_id, is_active) VALUES ($1, $2, TRUE) RETURNING id`,
    [uniqueName('__nsd_course_'), institutionId],
  );
  const [student] = await AppDataSource.query(
    `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, TRUE) RETURNING id`,
    [uniqueName('__nsd_student_'), institutionId],
  );
  const [enrollment] = await AppDataSource.query(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4, TRUE) RETURNING id`,
    [student.id, course.id, academicYearId, institutionId],
  );
  return Number(enrollment.id);
}

async function absencesOf(enrollmentId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT date::text AS date, type FROM absences WHERE enrollment_id = $1 AND deleted_at IS NULL ORDER BY date`,
    [enrollmentId],
  );
}

test('the absence range still creates absences only on weekdays', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a Friday to Monday range creates the Friday and the Monday only',
      run: async () => {
        const enrollmentId = await createEnrollmentFixture(fixture.a, fixture.ay1);
        const { token } = await createUser('superadmin', null);

        const res = await request('POST', '/api/absences', {
          token,
          institutionId: fixture.a,
          body: { enrollmentId, type: 'F', dateFrom: '2026-03-06', dateTo: '2026-03-09' },
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.created, 2);
        assert.deepEqual(
          (await absencesOf(enrollmentId)).map((r) => r.date),
          ['2026-03-06', '2026-03-09'],
        );
      },
    },
    {
      name: 'a weekend-only range is rejected and writes nothing',
      run: async () => {
        const enrollmentId = await createEnrollmentFixture(fixture.a, fixture.ay1);
        const { token } = await createUser('superadmin', null);

        const res = await request('POST', '/api/absences', {
          token,
          institutionId: fixture.a,
          body: { enrollmentId, type: 'F', dateFrom: '2026-03-07', dateTo: '2026-03-08' },
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.error, NO_BUSINESS_DAYS);
        assert.deepEqual(await absencesOf(enrollmentId), []);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

async function createWriter(institutionId: number | null): Promise<{ id: number; token: string }> {
  const role = await createTestRole([
    { resource: 'non-school-days', canRead: true, canCreate: true, canDelete: true },
  ]);
  return createUser(role.name, institutionId);
}

function weekdaysBetween(dateFrom: string, dateTo: string): number {
  const [fy, fm, fd] = dateFrom.split('-').map(Number);
  const [ty, tm, td] = dateTo.split('-').map(Number);
  let count = 0;
  for (let t = Date.UTC(fy, fm - 1, fd); t <= Date.UTC(ty, tm - 1, td); t += 86400000) {
    const day = new Date(t).getUTCDay();
    if (day !== 0 && day !== 6) count += 1;
  }
  return count;
}

// ─────────────────────────────────────────────────────────────────────
// R3 — list the days between two dates
// ─────────────────────────────────────────────────────────────────────
test('the list returns the live days of the institution between the two dates', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a teacher without the permission sees the March days in date order',
      run: async () => {
        await insertDay(fixture.a, '2026-03-02', 'Feriado');
        await insertDay(fixture.a, '2026-03-04', 'Paro');
        await insertDay(fixture.a, '2026-04-01', 'Abril');
        const { token } = await createUser('teacher', fixture.a);

        const res = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', {
          token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 200);
        assert.deepEqual(res.body.map((r: any) => r.date), ['2026-03-02', '2026-03-04']);
        assert.deepEqual(res.body.map((r: any) => r.reason), ['Feriado', 'Paro']);
        for (const row of res.body) {
          assert.match(row.date, /^\d{4}-\d{2}-\d{2}$/);
          assert.ok(Number.isInteger(row.id));
          assert.ok('createdBy' in row && 'createdByName' in row && 'createdAt' in row);
        }
      },
    },
    {
      name: 'a day on exactly date_from and one on exactly date_to are listed',
      run: async () => {
        await insertDay(fixture.a, '2026-03-02', 'Inicio');
        await insertDay(fixture.a, '2026-03-31', 'Fin');
        await insertDay(fixture.a, '2026-04-01', 'Fuera');
        const { token } = await createUser('teacher', fixture.a);

        const res = await request('GET', '/api/non-school-days?date_from=2026-03-02&date_to=2026-03-31', {
          token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 200);
        assert.deepEqual(res.body.map((r: any) => r.date), ['2026-03-02', '2026-03-31']);
      },
    },
    {
      name: 'a soft-deleted day inside the range is not listed',
      run: async () => {
        await insertDay(fixture.a, '2026-03-02', 'Vivo');
        await insertDay(fixture.a, '2026-03-04', 'Borrado');
        await AppDataSource.query(
          `UPDATE non_school_days SET deleted_at = NOW(), is_active = FALSE
            WHERE institution_id = $1 AND date = '2026-03-04'`,
          [fixture.a],
        );
        const { token } = await createUser('teacher', fixture.a);

        const res = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', {
          token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 200);
        assert.deepEqual(res.body.map((r: any) => r.date), ['2026-03-02']);
      },
    },
    {
      name: 'the creator id and name are the ones of the user who created the day',
      run: async () => {
        const creator = await createWriter(fixture.a);
        const created = await request('POST', '/api/non-school-days', {
          token: creator.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', reason: 'Paro' },
        });
        assert.equal(created.status, 201);

        const [user] = await AppDataSource.query(`SELECT full_name FROM users WHERE id = $1`, [creator.id]);
        const res = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', {
          token: creator.token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 200);
        assert.equal(res.body.length, 1);
        assert.equal(res.body[0].createdBy, creator.id);
        assert.equal(res.body[0].createdByName, user.full_name);
      },
    },
    {
      name: 'a range without days answers an empty list',
      run: async () => {
        const { token } = await createUser('teacher', fixture.a);

        const res = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', {
          token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 200);
        assert.deepEqual(res.body, []);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R4 — list query validation
// ─────────────────────────────────────────────────────────────────────
test('an invalid list query is rejected with 400 and reads nothing', async (t) => {
  const invalid: Array<{ name: string; query: string; error: string }> = [
    { name: 'date_from missing', query: 'date_to=2026-03-31', error: 'date_from es obligatorio' },
    { name: 'date_from empty', query: 'date_from=&date_to=2026-03-31', error: 'date_from es obligatorio' },
    { name: 'date_to missing', query: 'date_from=2026-03-01', error: 'date_to es obligatorio' },
    { name: 'date_to empty', query: 'date_from=2026-03-01&date_to=', error: 'date_to es obligatorio' },
    { name: 'date_from not a real day', query: 'date_from=2026-02-30&date_to=2026-03-31', error: 'date_from debe tener formato YYYY-MM-DD' },
    { name: 'date_from in another format', query: 'date_from=03/01/2026&date_to=2026-03-31', error: 'date_from debe tener formato YYYY-MM-DD' },
    { name: 'date_to not a real day', query: 'date_from=2026-03-01&date_to=2026-02-30', error: 'date_to debe tener formato YYYY-MM-DD' },
    { name: 'date_from after date_to', query: 'date_from=2026-03-31&date_to=2026-03-01', error: 'date_from debe ser anterior o igual a date_to' },
    { name: 'more than 366 days', query: 'date_from=2026-01-01&date_to=2027-01-02', error: 'El rango de consulta no puede superar 366 días' },
  ];

  const cases: Array<{ name: string; run: () => Promise<void> }> = invalid.map((c) => ({
    name: c.name,
    run: async () => {
      await insertDay(fixture.a, '2026-03-04', 'Paro');
      const { token } = await createUser('teacher', fixture.a);

      const res = await request(`GET`, `/api/non-school-days?${c.query}`, {
        token,
        institutionId: fixture.a,
      });

      assert.equal(res.status, 400, c.name);
      assert.equal(res.body.error, c.error, c.name);
      assert.ok(Array.isArray(res.body.issues), 'the answer carries the issues');
    },
  }));

  cases.push({
    name: 'exactly 366 days is accepted',
    run: async () => {
      const { token } = await createUser('teacher', fixture.a);

      const res = await request('GET', '/api/non-school-days?date_from=2026-01-01&date_to=2027-01-01', {
        token,
        institutionId: fixture.a,
      });

      assert.equal(res.status, 200);
      assert.deepEqual(res.body, []);
    },
  });

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R5 — add one day or a range
// ─────────────────────────────────────────────────────────────────────
test('a day or a range is stored with the reason, the caller and the institution', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a single day is created with the reason as sent',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', reason: 'Feriado de Carnaval' },
        });

        assert.equal(res.status, 201);
        assert.deepEqual(res.body, { created: 1, skipped: 0, skippedDates: [] });
        const rows = await liveDaysOf(fixture.a);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].date, '2026-03-04');
        assert.equal(rows[0].reason, 'Feriado de Carnaval');
        assert.equal(rows[0].institution_id, fixture.a);
      },
    },
    {
      name: 'a Monday to Friday range creates five rows with the trimmed reason',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-02', dateTo: '2026-03-06', reason: '  Vacaciones  ' },
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.created, 5);
        const rows = await liveDaysOf(fixture.a);
        assert.deepEqual(rows.map((r) => r.date), [
          '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06',
        ]);
        for (const row of rows) assert.equal(row.reason, 'Vacaciones');
      },
    },
    {
      name: 'dateTo equal to dateFrom creates a single day',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', dateTo: '2026-03-04', reason: 'Paro' },
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.created, 1);
        assert.equal((await liveDaysOf(fixture.a)).length, 1);
      },
    },
    {
      name: 'the new rows carry the caller as created_by',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-02', dateTo: '2026-03-03', reason: 'Paro' },
        });

        assert.equal(res.status, 201);
        const rows = await liveDaysOf(fixture.a);
        assert.equal(rows.length, 2);
        for (const row of rows) assert.equal(row.created_by, writer.id);
      },
    },
    {
      name: 'a superadmin with X-Institution-Id stores the rows under that institution',
      run: async () => {
        const { token } = await createUser('superadmin', null);

        const res = await request('POST', '/api/non-school-days', {
          token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', reason: 'Paro' },
        });

        assert.equal(res.status, 201);
        const rows = await liveDaysOf(fixture.a);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].institution_id, fixture.a);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R6 — weekends are left out
// ─────────────────────────────────────────────────────────────────────
test('a range stores no weekend day and a weekend-only range is rejected', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a Friday to Monday range creates the Friday and the Monday only',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-06', dateTo: '2026-03-09', reason: 'Puente' },
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.created, 2);
        assert.deepEqual((await liveDaysOf(fixture.a)).map((r) => r.date), ['2026-03-06', '2026-03-09']);
      },
    },
    {
      name: 'a single Saturday is rejected and writes nothing',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-07', reason: 'Sábado' },
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.error, NO_BUSINESS_DAYS);
        assert.deepEqual(await liveDaysOf(fixture.a), []);
      },
    },
    {
      name: 'a Saturday to Sunday range is rejected and writes nothing',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-07', dateTo: '2026-03-08', reason: 'Fin de semana' },
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.error, NO_BUSINESS_DAYS);
        assert.deepEqual(await liveDaysOf(fixture.a), []);
      },
    },
    {
      name: 'the weekend days of a range are not counted as skipped',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-06', dateTo: '2026-03-09', reason: 'Puente' },
        });

        assert.equal(res.status, 201);
        assert.deepEqual(res.body, { created: 2, skipped: 0, skippedDates: [] });
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R7 — dates already registered
// ─────────────────────────────────────────────────────────────────────
test('dates the institution already has are kept and reported', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the registered day keeps its row and the others are created',
      run: async () => {
        const writer = await createWriter(fixture.a);
        const [existing] = await AppDataSource.query(
          `INSERT INTO non_school_days (institution_id, date, reason, created_by)
           VALUES ($1, '2026-03-04', 'Paro', $2) RETURNING id`,
          [fixture.a, writer.id],
        );

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-02', dateTo: '2026-03-06', reason: 'Vacaciones' },
        });

        assert.equal(res.status, 201);
        assert.deepEqual(res.body, { created: 4, skipped: 1, skippedDates: ['2026-03-04'] });
        const rows = await liveDaysOf(fixture.a);
        assert.equal(rows.length, 5);
        const kept = rows.find((r) => r.date === '2026-03-04');
        assert.equal(kept.id, Number(existing.id), 'the existing row is the same one');
        assert.equal(kept.reason, 'Paro');
        assert.equal(kept.created_by, writer.id);
      },
    },
    {
      name: 'a single day already registered answers 409 and creates nothing',
      run: async () => {
        const writer = await createWriter(fixture.a);
        await insertDay(fixture.a, '2026-03-04', 'Paro');

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', reason: 'Otro' },
        });

        assert.equal(res.status, 409);
        assert.equal(res.body.error, ALL_REGISTERED);
        const rows = await liveDaysOf(fixture.a);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].reason, 'Paro');
      },
    },
    {
      name: 'a range whose weekdays are all registered answers 409 and creates nothing',
      run: async () => {
        const writer = await createWriter(fixture.a);
        for (const date of ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']) {
          await insertDay(fixture.a, date, 'Paro');
        }

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-02', dateTo: '2026-03-08', reason: 'Vacaciones' },
        });

        assert.equal(res.status, 409);
        assert.equal(res.body.error, ALL_REGISTERED);
        assert.equal((await liveDaysOf(fixture.a)).length, 5);
      },
    },
    {
      name: 'a day that only exists soft-deleted is created again',
      run: async () => {
        const writer = await createWriter(fixture.a);
        await insertDay(fixture.a, '2026-03-04', 'Paro');
        await AppDataSource.query(
          `UPDATE non_school_days SET deleted_at = NOW(), is_active = FALSE WHERE institution_id = $1`,
          [fixture.a],
        );

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', reason: 'Feriado' },
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.created, 1);
        const rows = await liveDaysOf(fixture.a);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].reason, 'Feriado');
      },
    },
    {
      name: 'a day registered only in another institution is created here',
      run: async () => {
        const writer = await createWriter(fixture.a);
        await insertDay(fixture.b, '2026-03-04', 'Paro ajeno');

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', reason: 'Paro' },
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.created, 1);
        assert.equal((await liveDaysOf(fixture.a)).length, 1);
        assert.equal((await liveDaysOf(fixture.b)).length, 1);
      },
    },
    {
      name: 'two concurrent posts for the same day create exactly one row',
      run: async () => {
        const writer = await createWriter(fixture.a);
        const body = { dateFrom: '2026-03-04', reason: 'Paro' };

        const [first, second] = await Promise.all([
          request('POST', '/api/non-school-days', { token: writer.token, institutionId: fixture.a, body }),
          request('POST', '/api/non-school-days', { token: writer.token, institutionId: fixture.a, body }),
        ]);

        assert.deepEqual([first.status, second.status].sort(), [201, 409]);
        assert.equal((await liveDaysOf(fixture.a)).length, 1);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R8 — add request validation
// ─────────────────────────────────────────────────────────────────────
test('an invalid add body is rejected with 400 and stores nothing', async (t) => {
  const invalid: Array<{ name: string; body: unknown; error: string }> = [
    { name: 'an array', body: [], error: 'El cuerpo de la solicitud debe ser un objeto JSON' },
    { name: 'no body at all', body: undefined, error: 'El cuerpo de la solicitud debe ser un objeto JSON' },
    { name: 'dateFrom missing', body: { reason: 'Paro' }, error: 'La fecha de inicio debe ser una fecha válida (YYYY-MM-DD)' },
    { name: 'dateFrom not a real day', body: { dateFrom: '2026-02-30', reason: 'Paro' }, error: 'La fecha de inicio debe ser una fecha válida (YYYY-MM-DD)' },
    { name: 'dateTo not a real day', body: { dateFrom: '2026-03-02', dateTo: '2026-02-30', reason: 'Paro' }, error: 'La fecha de fin debe ser una fecha válida (YYYY-MM-DD)' },
    { name: 'dateFrom after dateTo', body: { dateFrom: '2026-03-06', dateTo: '2026-03-02', reason: 'Paro' }, error: 'La fecha de inicio debe ser anterior o igual a la fecha de fin' },
    { name: 'reason missing', body: { dateFrom: '2026-03-04' }, error: 'El motivo es obligatorio' },
    { name: 'reason not a string', body: { dateFrom: '2026-03-04', reason: 42 }, error: 'El motivo es obligatorio' },
    { name: 'reason empty', body: { dateFrom: '2026-03-04', reason: '' }, error: 'El motivo es obligatorio' },
    { name: 'reason only spaces', body: { dateFrom: '2026-03-04', reason: '   ' }, error: 'El motivo es obligatorio' },
    { name: 'reason longer than 150 characters', body: { dateFrom: '2026-03-04', reason: `  ${'a'.repeat(151)}  ` }, error: 'El motivo no puede superar 150 caracteres' },
  ];

  const cases: Array<{ name: string; run: () => Promise<void> }> = invalid.map((c) => ({
    name: c.name,
    run: async () => {
      const writer = await createWriter(fixture.a);

      const res = await request('POST', '/api/non-school-days', {
        token: writer.token,
        institutionId: fixture.a,
        body: c.body,
      });

      assert.equal(res.status, 400, c.name);
      assert.equal(res.body.error, c.error, c.name);
      assert.ok(Array.isArray(res.body.issues), 'the answer carries the issues');
      assert.deepEqual(await liveDaysOf(fixture.a), [], 'nothing was stored');
    },
  }));

  cases.push({
    name: 'a body that is not a JSON object is refused by the schema',
    run: async () => {
      // The JSON body parser of the app refuses a bare JSON string before the
      // request reaches the route, so the rule itself is checked on the schema.
      for (const body of ['texto', 42, true]) {
        const parsed = nonSchoolDayCreate.safeParse(body);
        assert.equal(parsed.success, false, `body ${JSON.stringify(body)}`);
        assert.equal(parsed.error?.issues[0].message, 'El cuerpo de la solicitud debe ser un objeto JSON');
      }
    },
  });

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R9 — delete a day
// ─────────────────────────────────────────────────────────────────────
test('deleting a day soft-deletes it and hides it from the list', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the row stays in the table, marked as deleted, and disappears from the list',
      run: async () => {
        const writer = await createWriter(fixture.a);
        const dayId = await insertDay(fixture.a, '2026-03-04', 'Paro');

        const res = await request('DELETE', `/api/non-school-days/${dayId}`, {
          token: writer.token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 204);
        const rows = await daysOf(fixture.a);
        assert.equal(rows.length, 1, 'the row is still in the table');
        assert.notEqual(rows[0].deleted_at, null);
        assert.equal(rows[0].is_active, false);
        assert.equal(rows[0].deleted_by, writer.id);

        const list = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', {
          token: writer.token,
          institutionId: fixture.a,
        });
        assert.equal(list.status, 200);
        assert.deepEqual(list.body, []);
      },
    },
    {
      name: 'an already deleted id answers 404',
      run: async () => {
        const writer = await createWriter(fixture.a);
        const dayId = await insertDay(fixture.a, '2026-03-04', 'Paro');
        await AppDataSource.query(
          `UPDATE non_school_days SET deleted_at = NOW(), is_active = FALSE WHERE id = $1`,
          [dayId],
        );

        const res = await request('DELETE', `/api/non-school-days/${dayId}`, {
          token: writer.token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 404);
        assert.equal(res.body.error, NOT_FOUND);
      },
    },
    {
      name: 'an id that does not exist answers 404',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('DELETE', '/api/non-school-days/999999999', {
          token: writer.token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 404);
        assert.equal(res.body.error, NOT_FOUND);
      },
    },
    {
      name: 'the id of a day of another institution answers 404 and leaves that row alone',
      run: async () => {
        const writer = await createWriter(fixture.a);
        const foreignId = await insertDay(fixture.b, '2026-03-04', 'Paro ajeno');
        const before = await daysOf(fixture.b);

        const res = await request('DELETE', `/api/non-school-days/${foreignId}`, {
          token: writer.token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 404);
        assert.equal(res.body.error, NOT_FOUND);
        assert.deepEqual(await daysOf(fixture.b), before, 'the foreign row is unchanged');
      },
    },
    {
      name: 'an id that is not a positive integer answers 400',
      run: async () => {
        const writer = await createWriter(fixture.a);
        await insertDay(fixture.a, '2026-03-04', 'Paro');

        for (const id of ['abc', '0']) {
          const res = await request('DELETE', `/api/non-school-days/${id}`, {
            token: writer.token,
            institutionId: fixture.a,
          });
          assert.equal(res.status, 400, `id ${id}`);
          assert.equal(res.body.error, 'El id debe ser un entero positivo', `id ${id}`);
        }
        assert.equal((await liveDaysOf(fixture.a)).length, 1, 'nothing was deleted');
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R10 — write permissions
// ─────────────────────────────────────────────────────────────────────
test('only the roles with the non-school-days flags can write', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a teacher cannot create a day',
      run: async () => {
        const { token } = await createUser('teacher', fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', reason: 'Paro' },
        });

        assert.equal(res.status, 403);
        assert.deepEqual(await liveDaysOf(fixture.a), []);
      },
    },
    {
      name: 'a teacher cannot delete a day',
      run: async () => {
        const { token } = await createUser('teacher', fixture.a);
        const dayId = await insertDay(fixture.a, '2026-03-04', 'Paro');

        const res = await request('DELETE', `/api/non-school-days/${dayId}`, {
          token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 403);
        const rows = await daysOf(fixture.a);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].deleted_at, null);
      },
    },
    ...['rector', 'inspector general', 'admin'].map((roleName) => ({
      name: `a ${roleName} can create and delete`,
      run: async () => {
        const { token } = await createUser(roleName, fixture.a);

        const created = await request('POST', '/api/non-school-days', {
          token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', reason: 'Paro' },
        });
        assert.equal(created.status, 201, `${roleName} creates`);

        const [row] = await liveDaysOf(fixture.a);
        const deleted = await request('DELETE', `/api/non-school-days/${row.id}`, {
          token,
          institutionId: fixture.a,
        });
        assert.equal(deleted.status, 204, `${roleName} deletes`);
        assert.equal((await liveDaysOf(fixture.a)).length, 0);
      },
    })),
    {
      name: 'a role with only the create flag cannot delete',
      run: async () => {
        const role = await createTestRole([{ resource: 'non-school-days', canCreate: true }]);
        const { token } = await createUser(role.name, fixture.a);
        const dayId = await insertDay(fixture.a, '2026-03-04', 'Paro');

        const res = await request('DELETE', `/api/non-school-days/${dayId}`, {
          token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 403);
        const rows = await daysOf(fixture.a);
        assert.equal(rows[0].deleted_at, null, 'the row was not deleted');
      },
    },
    {
      name: 'a superadmin with X-Institution-Id can create and delete',
      run: async () => {
        const { token } = await createUser('superadmin', null);

        const created = await request('POST', '/api/non-school-days', {
          token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-04', reason: 'Paro' },
        });
        assert.equal(created.status, 201);

        const [row] = await liveDaysOf(fixture.a);
        const deleted = await request('DELETE', `/api/non-school-days/${row.id}`, {
          token,
          institutionId: fixture.a,
        });
        assert.equal(deleted.status, 204);
        assert.equal((await liveDaysOf(fixture.a)).length, 0);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R11 — institution scope
// ─────────────────────────────────────────────────────────────────────
test('the days are read and written only for the institution of the request', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a user of A listing a range that covers both institutions sees only A',
      run: async () => {
        await insertDay(fixture.a, '2026-03-04', 'Paro A');
        await insertDay(fixture.b, '2026-03-05', 'Paro B');
        const { token } = await createUser('teacher', fixture.a);

        const res = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', {
          token,
          institutionId: fixture.a,
        });

        assert.equal(res.status, 200);
        assert.deepEqual(res.body.map((r: any) => r.reason), ['Paro A']);
      },
    },
    {
      name: 'the X-Institution-Id header of a user of A is ignored',
      run: async () => {
        await insertDay(fixture.a, '2026-03-04', 'Paro A');
        await insertDay(fixture.b, '2026-03-05', 'Paro B');
        const writer = await createWriter(fixture.a);

        const list = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', {
          token: writer.token,
          institutionId: fixture.b,
        });
        assert.equal(list.status, 200);
        assert.deepEqual(list.body.map((r: any) => r.reason), ['Paro A']);

        const created = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.b,
          body: { dateFrom: '2026-03-06', reason: 'Nuevo' },
        });
        assert.equal(created.status, 201);
        const rowsA = await liveDaysOf(fixture.a);
        assert.equal(rowsA.length, 2, 'the row was created under A');
        assert.equal((await liveDaysOf(fixture.b)).length, 1, 'nothing was written under B');
      },
    },
    {
      name: 'a superadmin with X-Institution-Id of B sees only B',
      run: async () => {
        await insertDay(fixture.a, '2026-03-04', 'Paro A');
        await insertDay(fixture.b, '2026-03-05', 'Paro B');
        const { token } = await createUser('superadmin', null);

        const res = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', {
          token,
          institutionId: fixture.b,
        });

        assert.equal(res.status, 200);
        assert.deepEqual(res.body.map((r: any) => r.reason), ['Paro B']);
      },
    },
    {
      name: 'a superadmin without X-Institution-Id is asked for one and writes nothing',
      run: async () => {
        const { token } = await createUser('superadmin', null);
        const dayId = await insertDay(fixture.a, '2026-03-04', 'Paro');

        const list = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', { token });
        const created = await request('POST', '/api/non-school-days', {
          token,
          body: { dateFrom: '2026-03-05', reason: 'Paro' },
        });
        const deleted = await request('DELETE', `/api/non-school-days/${dayId}`, { token });

        for (const res of [list, created, deleted]) {
          assert.equal(res.status, 400);
          assert.equal(res.body.error, 'Selecciona una institución');
        }
        const rows = await daysOf(fixture.a);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].deleted_at, null, 'nothing was written or deleted');
      },
    },
    {
      name: 'a request without a token is rejected with 401',
      run: async () => {
        const dayId = await insertDay(fixture.a, '2026-03-04', 'Paro');

        const list = await request('GET', '/api/non-school-days?date_from=2026-03-01&date_to=2026-03-31', {
          institutionId: fixture.a,
        });
        const created = await request('POST', '/api/non-school-days', {
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-05', reason: 'Paro' },
        });
        const deleted = await request('DELETE', `/api/non-school-days/${dayId}`, { institutionId: fixture.a });

        for (const res of [list, created, deleted]) assert.equal(res.status, 401);
        assert.equal((await liveDaysOf(fixture.a)).length, 1);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R12 — the module key of the admin screen
// ─────────────────────────────────────────────────────────────────────
test('admin:non-school-days is a valid module key', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the key is accepted and stored next to the other modules',
      run: async () => {
        const { token } = await createUser('superadmin', null);
        const target = await createUser('readonly', fixture.a);

        const res = await request('PUT', `/api/users/${target.id}/modules`, {
          token,
          institutionId: fixture.a,
          body: { moduleKeys: ['admin', 'admin:non-school-days'] },
        });

        assert.equal(res.status, 200);
        const rows = await AppDataSource.query(
          `SELECT module_key FROM user_modules WHERE user_id = $1 ORDER BY module_key`,
          [target.id],
        );
        assert.deepEqual(rows.map((r: any) => r.module_key), ['admin', 'admin:non-school-days']);
      },
    },
    {
      name: 'a misspelled key is rejected with 400 and nothing is stored',
      run: async () => {
        const { token } = await createUser('superadmin', null);
        const target = await createUser('readonly', fixture.a);

        const res = await request('PUT', `/api/users/${target.id}/modules`, {
          token,
          institutionId: fixture.a,
          body: { moduleKeys: ['admin:non-school-day'] },
        });

        assert.equal(res.status, 400);
        const rows = await AppDataSource.query(
          `SELECT module_key FROM user_modules WHERE user_id = $1`,
          [target.id],
        );
        assert.deepEqual(rows, []);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R13 — the dates must fall inside a school period
// ─────────────────────────────────────────────────────────────────────
test('the days of a request must fall inside the school period of a single year', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a range inside the active year is accepted',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-03-02', dateTo: '2026-03-06', reason: 'Vacaciones' },
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.created, 5);
        assert.equal((await liveDaysOf(fixture.a)).length, 5);
      },
    },
    {
      name: 'a range inside a non-active year is accepted and stored under the institution',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2025-06-09', dateTo: '2025-06-13', reason: 'Vacaciones' },
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.created, 5);
        const rows = await liveDaysOf(fixture.a);
        assert.equal(rows.length, 5);
        for (const row of rows) assert.equal(row.institution_id, fixture.a);
      },
    },
    {
      name: 'the whole period of a year is accepted at once',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-02-02', dateTo: '2026-11-27', reason: 'Vacaciones' },
        });

        assert.equal(res.status, 201);
        const expected = weekdaysBetween('2026-02-02', '2026-11-27');
        assert.equal(res.body.created, expected);
        assert.equal((await liveDaysOf(fixture.a)).length, expected);
      },
    },
    {
      name: 'a range in the break between two quarters is accepted',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-05-04', dateTo: '2026-05-08', reason: 'Receso' },
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.created, 5);
      },
    },
    {
      name: 'the first and the last day of a period are accepted',
      run: async () => {
        const writer = await createWriter(fixture.a);

        for (const date of ['2026-02-02', '2026-11-27']) {
          const res = await request('POST', '/api/non-school-days', {
            token: writer.token,
            institutionId: fixture.a,
            body: { dateFrom: date, reason: 'Feriado' },
          });
          assert.equal(res.status, 201, date);
          assert.equal(res.body.created, 1, date);
        }
        assert.deepEqual((await liveDaysOf(fixture.a)).map((r) => r.date), ['2026-02-02', '2026-11-27']);
      },
    },
    {
      name: 'a day outside the period rejects the whole request',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const single = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-11-30', reason: 'Feriado' },
        });
        assert.equal(single.status, 400);
        assert.equal(single.body.error, PERIOD_INVALID);

        const range = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-11-23', dateTo: '2026-11-30', reason: 'Vacaciones' },
        });
        assert.equal(range.status, 400);
        assert.equal(range.body.error, PERIOD_INVALID);

        assert.deepEqual(await liveDaysOf(fixture.a), [], 'not even the days inside the period were stored');
      },
    },
    {
      name: 'a day outside every year is rejected',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2027-03-03', reason: 'Feriado' },
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.error, PERIOD_INVALID);
        assert.deepEqual(await liveDaysOf(fixture.a), []);
      },
    },
    {
      name: 'a range crossing the boundary of two years is rejected',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2026-01-26', dateTo: '2026-02-06', reason: 'Vacaciones' },
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.error, PERIOD_INVALID);
        assert.deepEqual(await liveDaysOf(fixture.a), []);
      },
    },
    {
      name: 'a year whose quarters are all deleted has no period',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2029-03-07', reason: 'Feriado' },
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.error, PERIOD_INVALID);
        assert.deepEqual(await liveDaysOf(fixture.a), []);
      },
    },
    {
      name: 'a soft-deleted year gives no period even with live quarters',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2030-03-06', reason: 'Feriado' },
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.error, PERIOD_INVALID);
        assert.deepEqual(await liveDaysOf(fixture.a), []);
      },
    },
    {
      name: 'the year of another institution does not count',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2028-03-08', reason: 'Feriado' },
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.error, PERIOD_INVALID);
        assert.deepEqual(await liveDaysOf(fixture.a), []);
        assert.deepEqual(await liveDaysOf(fixture.b), []);
      },
    },
    {
      name: 'the same day is accepted under the institution that owns the year',
      run: async () => {
        const { token } = await createUser('superadmin', null);

        const res = await request('POST', '/api/non-school-days', {
          token,
          institutionId: fixture.b,
          body: { dateFrom: '2028-03-08', reason: 'Feriado' },
        });

        assert.equal(res.status, 201);
        const rows = await liveDaysOf(fixture.b);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].institution_id, fixture.b);
      },
    },
    {
      name: 'a weekend-only range outside every period answers the period message',
      run: async () => {
        const writer = await createWriter(fixture.a);

        const res = await request('POST', '/api/non-school-days', {
          token: writer.token,
          institutionId: fixture.a,
          body: { dateFrom: '2027-03-06', dateTo: '2027-03-07', reason: 'Fin de semana' },
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.error, PERIOD_INVALID);
        assert.deepEqual(await liveDaysOf(fixture.a), []);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// R14 — the days left outside every period are removed with the quarter or the year
// ─────────────────────────────────────────────────────────────────────
interface CFixture {
  institutionId: number;
  cy1: number;
  cy0: number;
  q1: number;
  q2: number;
  q3: number;
}

async function buildCFixture(): Promise<CFixture> {
  const institutionId = await createTestInstitution();
  const cy1 = await insertYear(institutionId, { isActive: true });
  const q1 = await insertQuarter(cy1, institutionId, 1, '2026-02-02', '2026-04-30');
  const q2 = await insertQuarter(cy1, institutionId, 2, '2026-05-11', '2026-07-31');
  const q3 = await insertQuarter(cy1, institutionId, 3, '2026-08-10', '2026-11-27');
  const cy0 = await insertYear(institutionId);
  await insertQuarter(cy0, institutionId, 1, '2025-02-03', '2025-05-30');
  await insertQuarter(cy0, institutionId, 2, '2025-06-09', '2025-09-26');
  await insertQuarter(cy0, institutionId, 3, '2025-10-06', '2026-01-30');
  for (const [date, reason] of [
    ['2025-06-11', 'CY0'],
    ['2026-03-04', 'Q1'],
    ['2026-05-06', 'Q1-Q2'],
    ['2026-06-10', 'Q2'],
    ['2026-09-09', 'Q3'],
  ] as const) {
    await insertDay(institutionId, date, reason);
  }
  return { institutionId, cy1, cy0, q1, q2, q3 };
}

function rowOf(rows: any[], date: string): any {
  const row = rows.find((r) => r.date === date);
  assert.ok(row, `the row of ${date} exists`);
  return row;
}

function assertKept(before: any[], after: any[], date: string): void {
  assert.deepEqual(rowOf(after, date), rowOf(before, date), `the row of ${date} is unchanged`);
}

function assertRemoved(after: any[], date: string, callerId: number): void {
  const row = rowOf(after, date);
  assert.notEqual(row.deleted_at, null, `the row of ${date} is soft-deleted`);
  assert.equal(row.is_active, false, `the row of ${date} is inactive`);
  assert.equal(row.deleted_by, callerId, `the row of ${date} records who deleted it`);
}

test('deleting a quarter or a year removes the days left outside every school period', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'deleting a middle quarter keeps every day',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);
        const before = await daysOf(c.institutionId);

        const res = await request('DELETE', `/api/quarters/${c.q2}`, {
          token: caller.token,
          institutionId: c.institutionId,
        });

        assert.equal(res.status, 204);
        const after = await daysOf(c.institutionId);
        for (const row of before) assertKept(before, after, row.date);
      },
    },
    {
      name: 'deleting the last quarter removes the days after the new end of the year',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);
        const before = await daysOf(c.institutionId);

        const res = await request('DELETE', `/api/quarters/${c.q3}`, {
          token: caller.token,
          institutionId: c.institutionId,
        });

        assert.equal(res.status, 204);
        const after = await daysOf(c.institutionId);
        assertRemoved(after, '2026-09-09', caller.id);
        for (const date of ['2026-06-10', '2026-05-06', '2026-03-04', '2025-06-11']) {
          assertKept(before, after, date);
        }
      },
    },
    {
      name: 'deleting every quarter of the year removes its days and keeps the other year',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);
        const before = await daysOf(c.institutionId);

        for (const quarterId of [c.q1, c.q2, c.q3]) {
          const res = await request('DELETE', `/api/quarters/${quarterId}`, {
            token: caller.token,
            institutionId: c.institutionId,
          });
          assert.equal(res.status, 204, `quarter ${quarterId}`);
        }

        const after = await daysOf(c.institutionId);
        for (const date of ['2026-03-04', '2026-05-06', '2026-06-10', '2026-09-09']) {
          assertRemoved(after, date, caller.id);
        }
        assertKept(before, after, '2025-06-11');
      },
    },
    {
      name: 'a day already soft-deleted keeps its original deletion',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);
        const other = await createUser('teacher', c.institutionId);
        const dayId = await insertDay(c.institutionId, '2026-09-10', 'Borrado');
        const deletedAt = new Date('2026-01-15T10:00:00Z');
        await AppDataSource.query(
          `UPDATE non_school_days SET deleted_at = $2, is_active = FALSE, deleted_by = $3 WHERE id = $1`,
          [dayId, deletedAt, other.id],
        );
        const before = await daysOf(c.institutionId);

        const res = await request('DELETE', `/api/quarters/${c.q3}`, {
          token: caller.token,
          institutionId: c.institutionId,
        });

        assert.equal(res.status, 204);
        const after = await daysOf(c.institutionId);
        assert.deepEqual(rowOf(after, '2026-09-10'), rowOf(before, '2026-09-10'));
      },
    },
    {
      name: 'the days of another institution are left alone',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);
        await insertDay(fixture.a, '2031-03-05', 'Fuera de todo período');
        const beforeA = await daysOf(fixture.a);

        const res = await request('DELETE', `/api/quarters/${c.q3}`, {
          token: caller.token,
          institutionId: c.institutionId,
        });

        assert.equal(res.status, 204);
        assert.deepEqual(await daysOf(fixture.a), beforeA, 'the row of A is kept');
      },
    },
    {
      name: 'deleting a year removes a day that was already outside every period',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);
        const cyx = await insertYear(c.institutionId);
        for (const sequenceNumber of [1, 2, 3]) {
          await insertQuarter(cyx, c.institutionId, sequenceNumber, null, null);
        }
        await insertDay(c.institutionId, '2027-03-03', 'Fuera de todo período');
        const before = await daysOf(c.institutionId);

        const res = await request('DELETE', `/api/academic-years/${cyx}`, {
          token: caller.token,
          institutionId: c.institutionId,
        });

        assert.equal(res.status, 204);
        const after = await daysOf(c.institutionId);
        assertRemoved(after, '2027-03-03', caller.id);
        for (const date of ['2025-06-11', '2026-03-04', '2026-05-06', '2026-06-10', '2026-09-09']) {
          assertKept(before, after, date);
        }
      },
    },
    {
      name: 'changing the dates of a quarter keeps every day',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);
        const added = await request('POST', '/api/non-school-days', {
          token: caller.token,
          institutionId: c.institutionId,
          body: { dateFrom: '2026-11-20', reason: 'Feriado' },
        });
        assert.equal(added.status, 201);
        const before = await daysOf(c.institutionId);

        const res = await request('PUT', `/api/quarters/${c.q3}`, {
          token: caller.token,
          institutionId: c.institutionId,
          body: { endDate: '2026-10-30' },
        });

        assert.equal(res.status, 200);
        const after = await daysOf(c.institutionId);
        assertKept(before, after, '2026-11-20');
        assertKept(before, after, '2026-09-09');

        const list = await request('GET', '/api/non-school-days?date_from=2026-01-01&date_to=2026-12-31', {
          token: caller.token,
          institutionId: c.institutionId,
        });
        assert.equal(list.status, 200);
        const listed = list.body.map((r: any) => r.date);
        assert.ok(listed.includes('2026-11-20'), 'the day outside the new period is still listed');
        assert.ok(listed.includes('2026-09-09'));
      },
    },
    {
      name: 'a refused delete changes no day of any institution',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);
        await insertDay(c.institutionId, '2027-03-03', 'Fuera de todo período');
        const [quarterOfA] = await AppDataSource.query(
          `SELECT id FROM quarters WHERE institution_id = $1 ORDER BY id LIMIT 1`,
          [fixture.a],
        );
        const beforeC = await daysOf(c.institutionId);
        const beforeA = await daysOf(fixture.a);

        const foreignQuarter = await request('DELETE', `/api/quarters/${quarterOfA.id}`, {
          token: caller.token,
          institutionId: c.institutionId,
        });
        assert.equal(foreignQuarter.status, 404);

        const yearWithData = await request('DELETE', `/api/academic-years/${c.cy0}`, {
          token: caller.token,
          institutionId: c.institutionId,
        });
        assert.equal(yearWithData.status, 409);

        assert.deepEqual(await daysOf(c.institutionId), beforeC, 'no day of C changed');
        assert.deepEqual(await daysOf(fixture.a), beforeA, 'no day of A changed');
      },
    },
    {
      name: 'a removed day is no longer listed and cannot be posted again',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);

        const res = await request('DELETE', `/api/quarters/${c.q3}`, {
          token: caller.token,
          institutionId: c.institutionId,
        });
        assert.equal(res.status, 204);

        const list = await request('GET', '/api/non-school-days?date_from=2026-01-01&date_to=2026-12-31', {
          token: caller.token,
          institutionId: c.institutionId,
        });
        assert.equal(list.status, 200);
        assert.ok(!list.body.some((r: any) => r.date === '2026-09-09'), 'the removed day is not listed');

        const again = await request('POST', '/api/non-school-days', {
          token: caller.token,
          institutionId: c.institutionId,
          body: { dateFrom: '2026-09-09', reason: 'Feriado' },
        });
        assert.equal(again.status, 400);
        assert.equal(again.body.error, PERIOD_INVALID);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// P2 — a year whose quarters carry data is not deleted
// ─────────────────────────────────────────────────────────────────────
test('a year whose quarters carry data is not deleted', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a year with a dated quarter answers 409 and changes nothing',
      run: async () => {
        const c = await buildCFixture();
        const caller = await createUser('superadmin', null);
        const before = await daysOf(c.institutionId);

        const res = await request('DELETE', `/api/academic-years/${c.cy1}`, {
          token: caller.token,
          institutionId: c.institutionId,
        });

        assert.equal(res.status, 409);
        assert.equal(res.body.error, 'El año lectivo tiene datos relacionados (trimestres): no se puede borrar');
        assert.deepEqual(await daysOf(c.institutionId), before, 'no day changed');

        const [year] = await AppDataSource.query(
          `SELECT deleted_at FROM academic_years WHERE id = $1`,
          [c.cy1],
        );
        assert.equal(year.deleted_at, null, 'the year is still live');
        const liveQuarters = await AppDataSource.query(
          `SELECT id FROM quarters WHERE academic_year_id = $1 AND deleted_at IS NULL`,
          [c.cy1],
        );
        assert.equal(liveQuarters.length, 3, 'its quarters are still live');
      },
    },
    {
      name: 'a year with only untouched quarters is deleted and leaves no live quarter',
      run: async () => {
        const institutionId = await createTestInstitution();
        const year = await insertYear(institutionId, { isActive: true });
        for (const sequenceNumber of [1, 2, 3]) {
          await insertQuarter(year, institutionId, sequenceNumber, null, null);
        }
        const caller = await createUser('superadmin', null);

        const res = await request('DELETE', `/api/academic-years/${year}`, {
          token: caller.token,
          institutionId,
        });

        assert.equal(res.status, 204);
        const liveQuarters = await AppDataSource.query(
          `SELECT id FROM quarters WHERE academic_year_id = $1 AND deleted_at IS NULL`,
          [year],
        );
        assert.deepEqual(liveQuarters, [], 'no live quarter is left');
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

