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
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_FILE = '42_absence_register_prefs_and_notified.sql';

const TEST_INST_PREFIX = '__test_upref_';
const TEST_USER_PREFIX = 'testuser_upref_';

const MODE_INVALID = "El modo de registro debe ser 'search' o 'roster'";
const COURSE_INVALID = 'absenceRegisterCourseId debe ser un entero positivo o null';
const PREFERENCES_EMPTY = 'Indica absenceRegisterMode o absenceRegisterCourseId';
const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
const COURSE_NOT_FOUND = 'Curso no encontrado';
const INSTITUTION_REQUIRED = 'Selecciona una institución';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

function migrationPath(filename: string): string {
  const candidates = [
    path.resolve(process.cwd(), '..', 'postgres', filename),
    path.resolve(__dirname, '..', '..', 'postgres', filename),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return found;
}

async function runMigration(): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(MIGRATION_FILE), 'utf8'));
}

async function columnsOf(table: string): Promise<Array<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>> {
  return AppDataSource.query(
    `SELECT column_name, data_type, is_nullable, column_default
       FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = $1
      ORDER BY ordinal_position`,
    [table],
  );
}

async function cleanup(): Promise<void> {
  await AppDataSource.query(
    `DELETE FROM user_preferences WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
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
    `DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
  );
  await AppDataSource.query(
    `DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, [`${TEST_INST_PREFIX}%`]);
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

async function createInstitution(): Promise<number> {
  return insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
}

async function createCourse(institutionId: number): Promise<number> {
  return insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_upref_course_'), institutionId],
  );
}

async function createActiveYear(institutionId: number): Promise<number> {
  return insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
    [`Y${++counter}`, institutionId],
  );
}

interface TestUser {
  id: number;
  username: string;
  token: string;
}

async function createUser(institutionId: number | null, roleName = 'admin'): Promise<TestUser> {
  return createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName,
    institutionId,
  });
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

const getPreferences = (token: string | null, institutionId?: number | null) =>
  request('GET', '/api/auth/me/preferences', { token, institutionId });

const putPreferences = (token: string | null, body: unknown, institutionId?: number | null) =>
  request('PUT', '/api/auth/me/preferences', { token, institutionId, body });

// The stored row, whatever the API answered.
async function preferenceRow(userId: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT user_id, absence_register_mode, absence_register_course_id, updated_at
       FROM user_preferences WHERE user_id = $1`,
    [userId],
  );
  return row ?? null;
}

async function preferenceRowsOf(userId: number): Promise<any[]> {
  return AppDataSource.query(`SELECT user_id FROM user_preferences WHERE user_id = $1`, [userId]);
}

before(async () => {
  await AppDataSource.initialize();
  // The academic year of the course scope (the user_courses table) is added
  // here, so the file does not depend on the order the suite runs its files in.
  await AppDataSource.query(`ALTER TABLE user_courses ADD COLUMN IF NOT EXISTS academic_year_id INTEGER`);
  await runMigration();

  const app = express();
  app.use(express.json());
  // The preference routes bring their own authMiddleware and
  // institutionMiddleware, like every /api/auth route.
  app.use('/api/auth', authRouter);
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

// ─────────────────────────────────────────────────────────────────────
// R1 — migration 42 (cases c, d, g; a, b, e and f live in absence-notified)
// ─────────────────────────────────────────────────────────────────────
test('R1 c — the migration creates user_preferences with one typed column per preference', async () => {
  const columns = await columnsOf('user_preferences');
  const byName = new Map(columns.map((c) => [c.column_name, c]));

  assert.deepEqual(
    columns.map((c) => c.column_name),
    ['user_id', 'absence_register_mode', 'absence_register_course_id', 'updated_at'],
  );

  const userId = byName.get('user_id')!;
  assert.equal(userId.data_type, 'integer');
  assert.equal(userId.is_nullable, 'NO');

  const mode = byName.get('absence_register_mode')!;
  assert.equal(mode.is_nullable, 'NO');
  assert.ok(String(mode.column_default).includes('search'), `the mode defaults to 'search' (${mode.column_default})`);

  const course = byName.get('absence_register_course_id')!;
  assert.equal(course.data_type, 'integer');
  assert.equal(course.is_nullable, 'YES');

  assert.ok(byName.get('updated_at'), 'updated_at exists');

  const [pk] = await AppDataSource.query(
    `SELECT a.attname AS column_name
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
      WHERE n.nspname = current_schema() AND t.relname = 'user_preferences' AND c.contype = 'p'`,
  );
  assert.equal(pk.column_name, 'user_id', 'user_id is the primary key');

  const fks = await AppDataSource.query(
    `SELECT a.attname AS column_name, c.confrelid::regclass::text AS ref, c.confdeltype::text AS on_delete
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
      WHERE n.nspname = current_schema() AND t.relname = 'user_preferences' AND c.contype = 'f'
      ORDER BY a.attname`,
  );
  const userFk = fks.find((f: any) => f.column_name === 'user_id');
  const courseFk = fks.find((f: any) => f.column_name === 'absence_register_course_id');
  assert.ok(userFk && String(userFk.ref).endsWith('users'), 'user_id points at users');
  assert.equal(userFk.on_delete, 'c', 'deleting the user deletes the preference row');
  assert.ok(courseFk && String(courseFk.ref).endsWith('courses'), 'the course points at courses');
  assert.equal(courseFk.on_delete, 'n', 'deleting the course leaves the column NULL');
});

test('R1 d — a mode outside search/roster is refused by the database', async () => {
  const user = await createUser(null);

  await assert.rejects(
    () => AppDataSource.query(
      `INSERT INTO user_preferences (user_id, absence_register_mode) VALUES ($1, 'grid')`,
      [user.id],
    ),
    (err: any) => {
      assert.equal(err.code, '23514', `a CHECK constraint refuses it (${err.code} ${err.message})`);
      return true;
    },
  );

  assert.equal(await preferenceRow(user.id), null, 'nothing was stored');
});

test('R1 g — a hard-deleted course leaves the preference row with a NULL course', async () => {
  const institutionId = await createInstitution();
  const courseId = await createCourse(institutionId);
  const user = await createUser(institutionId);

  await AppDataSource.query(
    `INSERT INTO user_preferences (user_id, absence_register_mode, absence_register_course_id)
     VALUES ($1, 'roster', $2)`,
    [user.id, courseId],
  );

  await AppDataSource.query(`DELETE FROM courses WHERE id = $1`, [courseId]);

  const row = await preferenceRow(user.id);
  assert.ok(row, 'the preference row stays');
  assert.equal(row.absence_register_course_id, null, 'the course column became NULL');
  assert.equal(row.absence_register_mode, 'roster', 'the mode is untouched');
});

// ─────────────────────────────────────────────────────────────────────
// R2 — reading the preferences
// ─────────────────────────────────────────────────────────────────────
test('R2 — GET /api/auth/me/preferences answers the preferences of the caller', async (t) => {
  const cases: Array<{
    name: string;
    prepare: () => Promise<{ reader: TestUser; owner: TestUser; institutionId: number | null }>;
    expected: { absenceRegisterMode: string; absenceRegisterCourseId: number | null };
    checkRow?: (owner: TestUser) => Promise<void>;
  }> = [
    {
      name: 'a — a user that never saved one reads the defaults and no row is created',
      prepare: async () => {
        const user = await createUser(null);
        return { reader: user, owner: user, institutionId: null };
      },
      expected: { absenceRegisterMode: 'search', absenceRegisterCourseId: null },
      checkRow: async (owner) => {
        assert.equal(await preferenceRow(owner.id), null, 'the read creates no row');
      },
    },
    {
      name: 'b — a user that saved roster reads roster',
      prepare: async () => {
        const user = await createUser(null);
        await AppDataSource.query(
          `INSERT INTO user_preferences (user_id, absence_register_mode) VALUES ($1, 'roster')`,
          [user.id],
        );
        return { reader: user, owner: user, institutionId: null };
      },
      expected: { absenceRegisterMode: 'roster', absenceRegisterCourseId: null },
    },
    {
      name: 'c — a user that never saved one reads search while another saved roster',
      prepare: async () => {
        const owner = await createUser(null);
        await AppDataSource.query(
          `INSERT INTO user_preferences (user_id, absence_register_mode) VALUES ($1, 'roster')`,
          [owner.id],
        );
        const reader = await createUser(null);
        return { reader, owner, institutionId: null };
      },
      expected: { absenceRegisterMode: 'search', absenceRegisterCourseId: null },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const { reader, owner, institutionId } = await c.prepare();

      const res = await getPreferences(reader.token, institutionId);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body, c.expected);
      if (c.checkRow) await c.checkRow(owner);
    });
  }

  await t.test('d — without a token the read is refused', async () => {
    const res = await getPreferences(null);
    assert.equal(res.status, 401);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R3 — saving the register mode
// ─────────────────────────────────────────────────────────────────────
test('R3 — PUT /api/auth/me/preferences stores the keys sent for the caller only', async (t) => {
  interface Case {
    name: string;
    run: () => Promise<void>;
  }

  const cases: Case[] = [
    {
      name: 'a — a first save of roster answers roster and a null course',
      run: async () => {
        const user = await createUser(null);

        const res = await putPreferences(user.token, { absenceRegisterMode: 'roster' });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(res.body, { absenceRegisterMode: 'roster', absenceRegisterCourseId: null });

        const read = await getPreferences(user.token);
        assert.equal(read.status, 200);
        assert.deepEqual(read.body, { absenceRegisterMode: 'roster', absenceRegisterCourseId: null });

        const row = await preferenceRow(user.id);
        assert.equal(row.absence_register_mode, 'roster');
        assert.equal(row.absence_register_course_id, null);
      },
    },
    {
      name: 'b — saving search after roster answers search and keeps one row',
      run: async () => {
        const user = await createUser(null);
        await putPreferences(user.token, { absenceRegisterMode: 'roster' });

        const res = await putPreferences(user.token, { absenceRegisterMode: 'search' });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(res.body, { absenceRegisterMode: 'search', absenceRegisterCourseId: null });

        assert.equal((await preferenceRowsOf(user.id)).length, 1, 'still one row for the user');
        assert.equal((await preferenceRow(user.id)).absence_register_mode, 'search');
      },
    },
    {
      name: "c — one user's save leaves another user's preferences untouched",
      run: async () => {
        const a = await createUser(null);
        const b = await createUser(null);

        const res = await putPreferences(a.token, { absenceRegisterMode: 'roster' });
        assert.equal(res.status, 200, JSON.stringify(res.body));

        assert.equal(await preferenceRow(b.id), null, 'the other user has no row');
        const read = await getPreferences(b.token);
        assert.deepEqual(read.body, { absenceRegisterMode: 'search', absenceRegisterCourseId: null });
      },
    },
    {
      name: 'd — a mode outside search/roster is refused and nothing is stored',
      run: async () => {
        const user = await createUser(null);

        const res = await putPreferences(user.token, { absenceRegisterMode: 'grid' });
        assert.equal(res.status, 400);
        assert.equal(res.body.error, MODE_INVALID);
        assert.equal(await preferenceRow(user.id), null, 'nothing was stored');
      },
    },
    {
      name: 'e — a body with neither key is refused and nothing is stored',
      run: async () => {
        const user = await createUser(null);

        const res = await putPreferences(user.token, {});
        assert.equal(res.status, 400);
        assert.equal(res.body.error, PREFERENCES_EMPTY);
        assert.equal(await preferenceRow(user.id), null, 'nothing was stored');
      },
    },
    {
      name: 'f — a body that is not a JSON object is refused and nothing is stored',
      run: async () => {
        const user = await createUser(null);

        const res = await putPreferences(user.token, []);
        assert.equal(res.status, 400);
        assert.equal(res.body.error, BODY_NOT_OBJECT);
        assert.equal(await preferenceRow(user.id), null, 'nothing was stored');
      },
    },
    {
      name: 'g — a superadmin without X-Institution-Id saves the mode and reads it back',
      run: async () => {
        const user = await createUser(null, 'superadmin');

        const res = await putPreferences(user.token, { absenceRegisterMode: 'roster' });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(res.body, { absenceRegisterMode: 'roster', absenceRegisterCourseId: null });

        const read = await getPreferences(user.token);
        assert.equal(read.status, 200);
        assert.equal(read.body.absenceRegisterMode, 'roster');
      },
    },
    {
      name: 'h — saving only the mode keeps the stored course',
      run: async () => {
        const institutionId = await createInstitution();
        const courseId = await createCourse(institutionId);
        const user = await createUser(institutionId);
        await AppDataSource.query(
          `INSERT INTO user_preferences (user_id, absence_register_mode, absence_register_course_id)
           VALUES ($1, 'roster', $2)`,
          [user.id, courseId],
        );

        const res = await putPreferences(user.token, { absenceRegisterMode: 'search' });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(res.body, { absenceRegisterMode: 'search', absenceRegisterCourseId: courseId });

        const row = await preferenceRow(user.id);
        assert.equal(row.absence_register_mode, 'search');
        assert.equal(Number(row.absence_register_course_id), courseId, 'the course was kept');
      },
    },
    {
      name: 'i — an invalid mode with a valid course is refused and nothing is stored',
      run: async () => {
        const institutionId = await createInstitution();
        const courseId = await createCourse(institutionId);
        const user = await createUser(institutionId);

        const res = await putPreferences(user.token, { absenceRegisterMode: 'grid', absenceRegisterCourseId: courseId });
        assert.equal(res.status, 400);
        assert.equal(res.body.error, MODE_INVALID);
        assert.equal(await preferenceRow(user.id), null, 'nothing was stored');
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      await c.run();
    });
  }
});

// ─────────────────────────────────────────────────────────────────────
// R10 — remembering the register course
// ─────────────────────────────────────────────────────────────────────
interface CourseWorld {
  institutionA: number;
  institutionB: number;
  courseIn: number;
  courseOut: number;
  courseB: number;
  yearA: number;
  unscoped: TestUser;
  scoped: TestUser;
  superadmin: TestUser;
}

async function createCourseWorld(): Promise<CourseWorld> {
  const institutionA = await createInstitution();
  const institutionB = await createInstitution();
  const courseIn = await createCourse(institutionA);
  const courseOut = await createCourse(institutionA);
  const courseB = await createCourse(institutionB);
  const yearA = await createActiveYear(institutionA);

  // A user of institution A without user_courses rows sees every course.
  const unscoped = await createUser(institutionA);
  // A user of institution A scoped to courseIn only.
  const scoped = await createUser(institutionA);
  await AppDataSource.query(
    `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
    [scoped.id, courseIn, yearA],
  );
  const superadmin = await createUser(null, 'superadmin');

  return { institutionA, institutionB, courseIn, courseOut, courseB, yearA, unscoped, scoped, superadmin };
}

test('R10 — PUT /api/auth/me/preferences stores a course only when the caller may use it', async (t) => {
  interface Case {
    name: string;
    run: (w: CourseWorld) => Promise<void>;
  }

  const refusal = async (user: TestUser, body: unknown, institutionId: number | null | undefined, status: number, message: string) => {
    const before = await preferenceRow(user.id);
    const res = await putPreferences(user.token, body, institutionId);
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.error, message);
    assert.deepEqual(await preferenceRow(user.id), before, 'the stored row is unchanged');
    return res;
  };

  const cases: Case[] = [
    {
      name: 'a — a course of the institution is stored and read back',
      run: async (w) => {
        const res = await putPreferences(w.unscoped.token, { absenceRegisterCourseId: w.courseIn });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(res.body, { absenceRegisterMode: 'search', absenceRegisterCourseId: w.courseIn });

        const read = await getPreferences(w.unscoped.token);
        assert.equal(read.body.absenceRegisterCourseId, w.courseIn);

        const row = await preferenceRow(w.unscoped.id);
        assert.equal(Number(row.absence_register_course_id), w.courseIn);
        assert.equal(row.absence_register_mode, 'search', 'the mode is unchanged');
      },
    },
    {
      name: 'b — null clears the course and keeps the mode',
      run: async (w) => {
        await putPreferences(w.unscoped.token, { absenceRegisterMode: 'roster', absenceRegisterCourseId: w.courseIn });

        const res = await putPreferences(w.unscoped.token, { absenceRegisterCourseId: null });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(res.body, { absenceRegisterMode: 'roster', absenceRegisterCourseId: null });

        const row = await preferenceRow(w.unscoped.id);
        assert.equal(row.absence_register_course_id, null, 'the column is NULL');
        assert.equal(row.absence_register_mode, 'roster', 'the mode is unchanged');
      },
    },
    {
      name: 'c — a course of another institution is refused with 404',
      run: async (w) => {
        await putPreferences(w.unscoped.token, { absenceRegisterCourseId: w.courseIn });
        await refusal(w.unscoped, { absenceRegisterCourseId: w.courseB }, undefined, 404, COURSE_NOT_FOUND);
      },
    },
    {
      name: 'd — a course outside the scope of a course-scoped caller is refused with 404',
      run: async (w) => {
        await putPreferences(w.scoped.token, { absenceRegisterCourseId: w.courseIn });
        await refusal(w.scoped, { absenceRegisterCourseId: w.courseOut }, undefined, 404, COURSE_NOT_FOUND);
      },
    },
    {
      name: 'e — a course inside the scope of a course-scoped caller is stored',
      run: async (w) => {
        const res = await putPreferences(w.scoped.token, { absenceRegisterCourseId: w.courseIn });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.absenceRegisterCourseId, w.courseIn);
        assert.equal(Number((await preferenceRow(w.scoped.id)).absence_register_course_id), w.courseIn);
      },
    },
    {
      name: 'f — a course that does not exist or is soft-deleted is refused with 404',
      run: async (w) => {
        await putPreferences(w.unscoped.token, { absenceRegisterCourseId: w.courseIn });

        await refusal(w.unscoped, { absenceRegisterCourseId: 99999999 }, undefined, 404, COURSE_NOT_FOUND);

        const deleted = await createCourse(w.institutionA);
        await AppDataSource.query(`UPDATE courses SET deleted_at = NOW() WHERE id = $1`, [deleted]);
        await refusal(w.unscoped, { absenceRegisterCourseId: deleted }, undefined, 404, COURSE_NOT_FOUND);
      },
    },
    {
      name: 'g — a malformed course id is a validation error',
      run: async (w) => {
        for (const value of ['abc', 0, 1.5, '12']) {
          await refusal(w.unscoped, { absenceRegisterCourseId: value }, undefined, 400, COURSE_INVALID);
        }
      },
    },
    {
      name: 'h — a superadmin with X-Institution-Id stores a course of that institution',
      run: async (w) => {
        const res = await putPreferences(w.superadmin.token, { absenceRegisterCourseId: w.courseIn }, w.institutionA);
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.absenceRegisterCourseId, w.courseIn);
        assert.equal(Number((await preferenceRow(w.superadmin.id)).absence_register_course_id), w.courseIn);
      },
    },
    {
      name: 'i — a superadmin without X-Institution-Id cannot save a course',
      run: async (w) => {
        await refusal(w.superadmin, { absenceRegisterCourseId: w.courseIn }, undefined, 400, INSTITUTION_REQUIRED);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const world = await createCourseWorld();
      await c.run(world);
    });
  }
});

test('R10 — the read returns the stored course only while it is still usable', async (t) => {
  await t.test('j — a soft-deleted course reads null and the row keeps it', async () => {
    const w = await createCourseWorld();
    await putPreferences(w.unscoped.token, { absenceRegisterCourseId: w.courseIn });
    await AppDataSource.query(`UPDATE courses SET deleted_at = NOW() WHERE id = $1`, [w.courseIn]);

    const read = await getPreferences(w.unscoped.token);
    assert.equal(read.status, 200);
    assert.equal(read.body.absenceRegisterCourseId, null);
    assert.equal(Number((await preferenceRow(w.unscoped.id)).absence_register_course_id), w.courseIn, 'the row still holds it');
  });

  await t.test('k — a course that left the caller scope reads null', async () => {
    const w = await createCourseWorld();
    // The caller stays course-scoped (a second course keeps it scoped); only
    // the stored course leaves its scope.
    await AppDataSource.query(
      `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
      [w.scoped.id, w.courseOut, w.yearA],
    );
    await putPreferences(w.scoped.token, { absenceRegisterCourseId: w.courseIn });
    await AppDataSource.query(`DELETE FROM user_courses WHERE user_id = $1 AND course_id = $2`, [w.scoped.id, w.courseIn]);

    const read = await getPreferences(w.scoped.token);
    assert.equal(read.status, 200);
    assert.equal(read.body.absenceRegisterCourseId, null);
    assert.equal(Number((await preferenceRow(w.scoped.id)).absence_register_course_id), w.courseIn, 'the row still holds it');
  });

  await t.test('l — a superadmin reads null on another institution and without the header', async () => {
    const w = await createCourseWorld();
    await putPreferences(w.superadmin.token, { absenceRegisterCourseId: w.courseIn }, w.institutionA);

    const other = await getPreferences(w.superadmin.token, w.institutionB);
    assert.equal(other.status, 200);
    assert.equal(other.body.absenceRegisterCourseId, null);

    const without = await getPreferences(w.superadmin.token);
    assert.equal(without.status, 200);
    assert.equal(without.body.absenceRegisterCourseId, null);

    const own = await getPreferences(w.superadmin.token, w.institutionA);
    assert.equal(own.body.absenceRegisterCourseId, w.courseIn, 'the stored course is still there for its institution');
  });
});
