import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { AddressInfo } from 'net';
import { QueryRunner } from 'typeorm';
import { AppDataSource } from '../src/data-source';
import citationRouter from '../src/controllers/citation.controller';
import institutionRouter from '../src/controllers/institution.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_FILE = '43_citation_agenda_slot.sql';

const TEST_INST_PREFIX = '__test_citslot_inst_';
const TEST_ROLE_PREFIX = '__test_citslot_role_';
const TEST_USER_PREFIX = 'testuser_citslot_';

const DATE = '2026-03-05';
const OTHER_DATE = '2026-03-06';
const TIME = '07:00';
const OTHER_TIME = '09:00';

const GUARDIAN_BUSY = 'Ya existe una citación pendiente para este representante en un horario cercano';
const AGENDA_BUSY = 'Tu agenda ya tiene una citación pendiente en un horario cercano';
const INSPECTOR_BUSY = 'Otro inspector de este curso ya tiene una citación pendiente en un horario cercano';
const SLOT_INVALID = 'slotMinutes debe ser uno de: 10, 15, 20, 30, 45, 60';
const INSTITUTION_NOT_FOUND = 'Institución no encontrada';
const ENROLLMENT_NOT_FOUND = 'Matrícula no encontrada';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniq(prefix: string): string {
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

// The same file without the transaction it opens and closes, so it can run
// inside one that is rolled back afterwards.
function migrationSqlInsideTransaction(): string {
  return fs.readFileSync(migrationPath(MIGRATION_FILE), 'utf8')
    .replace(/^[ \t]*BEGIN[ \t]*;[ \t]*$/im, '')
    .replace(/^[ \t]*COMMIT[ \t]*;[ \t]*$/im, '');
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

async function cleanup(): Promise<void> {
  // The audit table is append-only, so its rows only go away with the purge
  // flag set inside the very transaction that deletes them.
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events
        WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)
           OR actor_username LIKE $2`,
      [`${TEST_INST_PREFIX}%`, `${TEST_USER_PREFIX}%`],
    );
  });

  const inst = [`${TEST_INST_PREFIX}%`];
  const byInstitution = (table: string) =>
    AppDataSource.query(`DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);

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
  await AppDataSource.query(
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`,
    [`${TEST_ROLE_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

async function createRole(perms: Array<{
  resource: string;
  canRead?: boolean;
  canCreate?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
}>): Promise<{ id: number; name: string }> {
  const name = uniq(TEST_ROLE_PREFIX);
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

async function createInstitution(): Promise<number> {
  return insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniq(TEST_INST_PREFIX)],
  );
}

// One institution with an active year and a second, inactive one. Courses are
// created on demand by key so a case only names the ones it needs.
class World {
  private courses: Record<string, number> = {};

  constructor(
    readonly institutionId: number,
    readonly activeYearId: number | null,
    readonly otherYearId: number,
  ) {}

  // Without an active year every enrollment lives in the other one.
  year(key: 'active' | 'other'): number {
    if (key === 'active' && this.activeYearId !== null) return this.activeYearId;
    return this.otherYearId;
  }

  async course(key: string): Promise<number> {
    if (!this.courses[key]) {
      this.courses[key] = await insertRow(
        `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
        [`${uniq('__test_citslot_course_')}${key}`, this.institutionId],
      );
    }
    return this.courses[key];
  }

  async guardian(name?: string): Promise<number> {
    return insertRow(
      `INSERT INTO guardians (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
      [name ?? uniq('TUTOR '), this.institutionId],
    );
  }

  async enrollment(
    courseKey: string,
    opts: { year?: 'active' | 'other'; guardianId?: number | null; studentName?: string } = {},
  ): Promise<{ enrollmentId: number; guardianId: number | null; courseId: number }> {
    const courseId = await this.course(courseKey);
    const studentId = await insertRow(
      `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
      [opts.studentName ?? uniq('ALUMNO '), this.institutionId],
    );
    const guardianId = opts.guardianId === undefined ? await this.guardian() : opts.guardianId;
    const enrollmentId = await insertRow(
      `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, guardian_id, is_active)
       VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
      [studentId, courseId, this.year(opts.year ?? 'active'), this.institutionId, guardianId],
    );
    return { enrollmentId, guardianId, courseId };
  }

  async reason(severity: 'low' | 'medium' | 'high' = 'medium', name?: string): Promise<number> {
    return insertRow(
      `INSERT INTO citation_reasons (institution_id, name, severity) VALUES ($1, $2, $3) RETURNING id`,
      [this.institutionId, name ?? uniq('Motivo '), severity],
    );
  }

  async citation(opts: {
    enrollmentId: number;
    guardianId?: number | null;
    date?: string;
    time?: string;
    createdBy?: number | null;
    status?: 'pending' | 'closed';
    deleted?: boolean;
    observations?: string | null;
  }): Promise<number> {
    return insertRow(
      `INSERT INTO citations (institution_id, enrollment_id, guardian_id, date, time, status, observations,
                              created_by_user_id, is_active, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9) RETURNING id`,
      [
        this.institutionId,
        opts.enrollmentId,
        opts.guardianId ?? null,
        opts.date ?? DATE,
        opts.time ?? TIME,
        opts.status ?? 'pending',
        opts.observations ?? null,
        opts.createdBy ?? null,
        opts.deleted ? new Date() : null,
      ],
    );
  }

  async user(opts: {
    role?: string;
    courses?: string[];
    year?: 'active' | 'other';
    active?: boolean;
    deleted?: boolean;
    institutionId?: number | null;
  } = {}): Promise<{ id: number; token: string; username: string }> {
    const { id, token, username } = await createTestUser({
      username: uniq(TEST_USER_PREFIX),
      roleName: opts.role ?? 'inspector general',
      institutionId: opts.institutionId === undefined ? this.institutionId : opts.institutionId,
    });
    for (const key of opts.courses ?? []) {
      await AppDataSource.query(
        `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
        [id, await this.course(key), this.year(opts.year ?? 'active')],
      );
    }
    if (opts.active === false) await AppDataSource.query(`UPDATE users SET is_active = false WHERE id = $1`, [id]);
    if (opts.deleted) await AppDataSource.query(`UPDATE users SET deleted_at = NOW() WHERE id = $1`, [id]);
    return { id, token, username };
  }

  async withdraw(enrollmentId: number): Promise<void> {
    const reasonId = await insertRow(
      `INSERT INTO withdrawal_reasons (institution_id, name) VALUES ($1, $2) RETURNING id`,
      [this.institutionId, uniq('Motivo retiro ')],
    );
    await AppDataSource.query(
      `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date)
       VALUES ($1, $2, $3, '2026-01-15')`,
      [this.institutionId, enrollmentId, reasonId],
    );
  }

  async revertWithdrawal(enrollmentId: number): Promise<void> {
    await AppDataSource.query(
      `UPDATE student_withdrawals SET reverted_at = NOW() WHERE enrollment_id = $1`,
      [enrollmentId],
    );
  }

  async slot(minutes: number): Promise<void> {
    await AppDataSource.query(`UPDATE institutions SET citation_slot_minutes = $2 WHERE id = $1`, [this.institutionId, minutes]);
  }
}

async function newWorld(opts: { activeYear?: boolean } = {}): Promise<World> {
  const institutionId = await createInstitution();
  const otherYearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2025-01-01', '2025-12-31', false) RETURNING id`,
    [`Y${++counter}`, institutionId],
  );
  const activeYearId = opts.activeYear === false
    ? null
    : await insertRow(
      `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
       VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
      [`Y${++counter}`, institutionId],
    );
  return new World(institutionId, activeYearId, otherYearId);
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

// Creates a citation through the API and answers the whole HTTP answer.
async function cite(
  token: string,
  institutionId: number,
  enrollmentId: number,
  reasonIds: number[],
  opts: { date?: string; time?: string } = {},
): Promise<{ status: number; body: any }> {
  return request('POST', '/api/citations', {
    token,
    institutionId,
    body: {
      enrollmentId,
      reasonIds,
      date: opts.date ?? DATE,
      time: opts.time ?? TIME,
    },
  });
}

async function citationRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, date::text AS date, time::text AS time, status, observations, guardian_id, created_by_user_id, deleted_at
       FROM citations WHERE id = $1`,
    [id],
  );
  return row;
}

async function citationsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, enrollment_id, date::text AS date, time::text AS time, status, deleted_at
       FROM citations WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function eventsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT event_type, entity_type, entity_id, payload FROM domain_events WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function slotOf(institutionId: number): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT citation_slot_minutes FROM institutions WHERE id = $1`,
    [institutionId],
  );
  return Number(row.citation_slot_minutes);
}

before(async () => {
  await AppDataSource.initialize();
  await runMigration();

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/citations', citationRouter);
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
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(cleanup);

// ─────────────────────────────────────────────────────────────────────
// R1 — the migration stores a slot length per institution
// ─────────────────────────────────────────────────────────────────────
test('R1 — migration 43 gives every institution a slot length of 30 minutes', async (t) => {
  await t.test('a — an institution that existed before the migration gets 30', async () => {
    const keptId = await createInstitution();
    await AppDataSource.query(`UPDATE institutions SET citation_slot_minutes = 45 WHERE id = $1`, [keptId]);

    // The drop, the file and the check share one transaction of a single
    // connection that is rolled back, so no other row loses the length it
    // was set to.
    const runner = AppDataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`ALTER TABLE institutions DROP COLUMN IF EXISTS citation_slot_minutes`);
      const [created] = await runner.query(
        `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
        [uniq(TEST_INST_PREFIX)],
      );
      await runner.query(migrationSqlInsideTransaction());
      const [row] = await runner.query(
        `SELECT citation_slot_minutes FROM institutions WHERE id = $1`,
        [created.id],
      );
      assert.equal(Number(row.citation_slot_minutes), 30);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }

    assert.equal(await slotOf(keptId), 45, 'the length of the other institution is untouched');
  });

  await t.test('b — an institution created afterwards without naming a length gets 30', async () => {
    const institutionId = await createInstitution();
    assert.equal(await slotOf(institutionId), 30);
  });

  await t.test('c — the database rejects 25, 0 and NULL', async () => {
    const institutionId = await createInstitution();
    for (const value of ['25', '0', 'NULL']) {
      await assert.rejects(
        () => AppDataSource.query(`UPDATE institutions SET citation_slot_minutes = ${value} WHERE id = $1`, [institutionId]),
        /chk_institutions_citation_slot_minutes|not-null|null value/,
        `writing ${value} is rejected`,
      );
    }
    assert.equal(await slotOf(institutionId), 30, 'the stored value did not change');
  });

  await t.test('d — applying the file again keeps the length an institution was set to', async () => {
    const institutionId = await createInstitution();
    await AppDataSource.query(`UPDATE institutions SET citation_slot_minutes = 45 WHERE id = $1`, [institutionId]);
    try {
      await runMigration();
      assert.equal(await slotOf(institutionId), 45);
    } finally {
      await AppDataSource.query(`UPDATE institutions SET citation_slot_minutes = 30 WHERE id = $1`, [institutionId]);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R2 — reading the slot length
// ─────────────────────────────────────────────────────────────────────
test('R2 — GET /api/citations/settings answers the slot length of the institution', async (t) => {
  await t.test('a — an institution that never changed it answers 30', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const res = await request('GET', '/api/citations/settings', { token: caller.token, institutionId: w.institutionId });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { slotMinutes: 30 });
  });

  await t.test('b — each institution answers its own length', async () => {
    const a = await newWorld();
    const b = await newWorld();
    await a.slot(45);
    const callerA = await a.user();
    const callerB = await b.user();

    const resA = await request('GET', '/api/citations/settings', { token: callerA.token, institutionId: a.institutionId });
    const resB = await request('GET', '/api/citations/settings', { token: callerB.token, institutionId: b.institutionId });
    assert.deepEqual(resA.body, { slotMinutes: 45 });
    assert.deepEqual(resB.body, { slotMinutes: 30 });
  });

  await t.test('c — a role without citaciones read gets 403', async () => {
    const w = await newWorld();
    const role = await createRole([]);
    const caller = await w.user({ role: role.name });
    const res = await request('GET', '/api/citations/settings', { token: caller.token, institutionId: w.institutionId });
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  await t.test('d — a superadmin naming an institution that does not exist gets 404', async () => {
    const w = await newWorld();
    const caller = await w.user({ role: 'superadmin', institutionId: null });
    const res = await request('GET', '/api/citations/settings', { token: caller.token, institutionId: 99999999 });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, INSTITUTION_NOT_FOUND);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R3 — changing the slot length
// ─────────────────────────────────────────────────────────────────────
test('R3 — PUT /api/citations/settings stores the slot length of the institution', async (t) => {
  const putSettings = (token: string, institutionId: number | null, body: unknown) =>
    request('PUT', '/api/citations/settings', { token, institutionId, body });
  const getSettings = (token: string, institutionId: number | null) =>
    request('GET', '/api/citations/settings', { token, institutionId });

  await t.test('a — each allowed length is stored and read back', async () => {
    const w = await newWorld();
    const caller = await w.user({ role: 'admin' });
    for (const minutes of [10, 15, 20, 30, 45, 60]) {
      const res = await putSettings(caller.token, w.institutionId, { slotMinutes: minutes });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body, { slotMinutes: minutes });
      assert.equal((await getSettings(caller.token, w.institutionId)).body.slotMinutes, minutes);
      assert.equal(await slotOf(w.institutionId), minutes, 'the row stores it');
    }
  });

  await t.test('b — another value is refused and nothing is stored', async () => {
    const w = await newWorld();
    const caller = await w.user({ role: 'admin' });
    const bodies: unknown[] = [{ slotMinutes: 25 }, { slotMinutes: 0 }, { slotMinutes: -30 }, { slotMinutes: 30.5 },
      { slotMinutes: '30' }, { slotMinutes: null }, {}];
    for (const body of bodies) {
      const res = await putSettings(caller.token, w.institutionId, body);
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.equal(res.body.error, SLOT_INVALID, JSON.stringify(body));
      assert.equal(await slotOf(w.institutionId), 30, 'the stored value did not change');
    }
  });

  await t.test('c — an inspector general cannot change it', async () => {
    const w = await newWorld();
    const caller = await w.user({ role: 'inspector general' });
    const res = await putSettings(caller.token, w.institutionId, { slotMinutes: 45 });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(await slotOf(w.institutionId), 30);
  });

  await t.test('d — existing citations are never changed', async () => {
    const w = await newWorld();
    const caller = await w.user({ role: 'admin' });
    const first = await w.enrollment('A');
    const second = await w.enrollment('A');
    const one = await w.citation({ enrollmentId: first.enrollmentId, guardianId: first.guardianId, time: '07:00' });
    const two = await w.citation({ enrollmentId: second.enrollmentId, guardianId: second.guardianId, time: '07:20' });
    const before = await citationsOf(w.institutionId);

    const res = await putSettings(caller.token, w.institutionId, { slotMinutes: 60 });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    assert.deepEqual(await citationsOf(w.institutionId), before, 'no citation row changed');
    assert.equal((await citationRow(one)).time, '07:00:00');
    assert.equal((await citationRow(two)).time, '07:20:00');
  });

  await t.test('e — a superadmin naming an institution that does not exist gets 404', async () => {
    const w = await newWorld();
    const caller = await w.user({ role: 'superadmin', institutionId: null });
    const res = await putSettings(caller.token, 99999999, { slotMinutes: 45 });
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.error, INSTITUTION_NOT_FOUND);
  });
});

// ─────────────────────────────────────────────────────────────────────
// P3 — the institution endpoints stay the same
// ─────────────────────────────────────────────────────────────────────
test('P3 — /api/institutions neither returns nor accepts the slot length', async (t) => {
  await t.test('a — creating and listing an institution carries no slot length', async () => {
    const caller = await createTestUser({ username: uniq(TEST_USER_PREFIX), roleName: 'superadmin', institutionId: null });
    const name = uniq(TEST_INST_PREFIX);

    const created = await request('POST', '/api/institutions', {
      token: caller.token,
      body: { name, citationSlotMinutes: 45, slotMinutes: 45 },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = Number(created.body.id);
    assert.equal(/slotMinutes|citation_slot/i.test(JSON.stringify(created.body)), false, 'the answer carries no slot length');
    assert.equal(await slotOf(id), 30, 'the length sent was not stored');

    const listed = await request('GET', '/api/institutions', { token: caller.token });
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    assert.equal(/slotMinutes|citation_slot/i.test(JSON.stringify(listed.body)), false, 'the listing carries no slot length');
    assert.ok(listed.body.some((row: any) => Number(row.id) === id), 'the institution is listed');
  });

  await t.test('b — updating an institution cannot change the slot length', async () => {
    const caller = await createTestUser({ username: uniq(TEST_USER_PREFIX), roleName: 'superadmin', institutionId: null });
    const institutionId = await createInstitution();

    const res = await request('PUT', `/api/institutions/${institutionId}`, {
      token: caller.token,
      body: { name: uniq(TEST_INST_PREFIX), citationSlotMinutes: 45, slotMinutes: 45 },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(/slotMinutes|citation_slot/i.test(JSON.stringify(res.body)), false, 'the answer carries no slot length');
    assert.equal(await slotOf(institutionId), 30, 'the length sent was not stored');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R4 — when two citations clash
// ─────────────────────────────────────────────────────────────────────
test('R4 — two citations clash when they start less than one slot apart on the same date', async (t) => {
  const rows = [
    { name: 'a', slot: 30, existing: '07:00', requested: '07:00', clash: true },
    { name: 'b', slot: 30, existing: '07:00', requested: '07:29', clash: true },
    { name: 'c', slot: 30, existing: '07:30', requested: '07:01', clash: true },
    { name: 'd', slot: 30, existing: '07:00', requested: '07:30', clash: false },
    { name: 'e', slot: 30, existing: '07:00', requested: '07:00', clash: false, otherDate: true },
    { name: 'f', slot: 15, existing: '07:00', requested: '07:15', clash: false },
    { name: 'g', slot: 60, existing: '07:00', requested: '07:59', clash: true },
  ];

  for (const row of rows) {
    await t.test(`${row.name} — slot ${row.slot}, existing ${row.existing}, requested ${row.requested}${row.otherDate ? ' on another date' : ''}`, async () => {
      const w = await newWorld();
      await w.slot(row.slot);
      const caller = await w.user({ courses: ['A'] });
      const reasonIds = [await w.reason()];
      const cited = await w.enrollment('A');
      const other = await w.enrollment('A', { guardianId: cited.guardianId });
      await w.citation({ enrollmentId: other.enrollmentId, guardianId: cited.guardianId, time: row.existing });

      const res = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds, {
        time: row.requested,
        date: row.otherDate ? OTHER_DATE : DATE,
      });
      assert.equal(res.status, row.clash ? 409 : 201, JSON.stringify(res.body));
      if (row.clash) assert.equal(res.body.conflict.type, 'guardian');
    });
  }
});

// ─────────────────────────────────────────────────────────────────────
// R6 — the guardian's agenda
// ─────────────────────────────────────────────────────────────────────
interface GuardianCase {
  callerCourses?: string[];
  existingCourse?: string;
  existingCreatedBy?: 'caller' | 'other' | null;
  existingStatus?: 'pending' | 'closed';
  existingDeleted?: boolean;
  existingWithdrawn?: boolean;
  existingYear?: 'active' | 'other';
  citeYear?: 'active' | 'other';
  activeYear?: boolean;
}

// A caller cites in B for a student whose guardian already has a citation in
// another enrollment. Nothing is written when the request is refused.
async function guardianCase(opts: GuardianCase = {}): Promise<{ res: { status: number; body: any }; w: World; existingEnrollmentId: number }> {
  const w = await newWorld({ activeYear: opts.activeYear });
  const caller = await w.user({ courses: opts.callerCourses ?? ['B'] });
  const reasonIds = [await w.reason()];
  const cited = await w.enrollment('B', { year: opts.citeYear ?? 'active' });
  const existing = await w.enrollment(opts.existingCourse ?? 'A', {
    year: opts.existingYear ?? 'active',
    guardianId: cited.guardianId,
  });
  const createdBy = opts.existingCreatedBy === 'caller'
    ? caller.id
    : opts.existingCreatedBy === 'other'
      ? (await w.user()).id
      : null;
  await w.citation({
    enrollmentId: existing.enrollmentId,
    guardianId: cited.guardianId,
    createdBy,
    status: opts.existingStatus,
    deleted: opts.existingDeleted,
  });
  if (opts.existingWithdrawn) await w.withdraw(existing.enrollmentId);

  const citationsBefore = await citationsOf(w.institutionId);
  const res = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds);
  if (res.status === 409) {
    assert.deepEqual(await citationsOf(w.institutionId), citationsBefore, 'nothing was written');
    assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
  }
  return { res, w, existingEnrollmentId: existing.enrollmentId };
}

test('R6 — a guardian never gets two clashing pending citations', async (t) => {
  await t.test('a — another student of the same course', async () => {
    const { res } = await guardianCase({ existingCourse: 'B' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, GUARDIAN_BUSY);
    assert.equal(res.body.conflict.type, 'guardian');
  });

  await t.test('b — another student in a course the caller cannot access', async () => {
    const { res } = await guardianCase({ callerCourses: ['B'], existingCourse: 'A' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'guardian');
  });

  await t.test('c — the caller sees every course and someone else created it', async () => {
    const { res } = await guardianCase({ callerCourses: [], existingCourse: 'A', existingCreatedBy: 'other' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'guardian');
  });

  await t.test('d — the other citation is closed or deleted', async () => {
    for (const variant of [{ existingStatus: 'closed' as const }, { existingDeleted: true }]) {
      const { res } = await guardianCase(variant);
      assert.equal(res.status, 201, JSON.stringify(res.body));
    }
  });

  await t.test('e — the other citation is of a withdrawn student', async () => {
    const { res } = await guardianCase({ existingWithdrawn: true });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  await t.test('f — the withdrawal is reverted and it blocks again', async () => {
    const { res, w } = await guardianCase({ existingWithdrawn: true });
    assert.equal(res.status, 201, JSON.stringify(res.body));

    await w.revertWithdrawal((await AppDataSource.query(
      `SELECT enrollment_id FROM citations WHERE institution_id = $1 ORDER BY id LIMIT 1`,
      [w.institutionId],
    ))[0].enrollment_id);

    const caller = await w.user({ courses: ['B'] });
    const reasonIds = [await w.reason()];
    const cited = await w.enrollment('B', {
      guardianId: Number((await AppDataSource.query(
        `SELECT guardian_id FROM citations WHERE institution_id = $1 ORDER BY id LIMIT 1`,
        [w.institutionId],
      ))[0].guardian_id),
    });
    const again = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds, { time: '07:10' });
    assert.equal(again.status, 409, JSON.stringify(again.body));
    assert.equal(again.body.conflict.type, 'guardian');
  });

  await t.test('g — the other citation belongs to a non-active year', async () => {
    const { res } = await guardianCase({ existingYear: 'other' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'guardian');
  });

  await t.test('h — the enrollment being cited belongs to a non-active year', async () => {
    const { res } = await guardianCase({ citeYear: 'other' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'guardian');
  });

  await t.test('i — the institution has no active year', async () => {
    const { res } = await guardianCase({ activeYear: false });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'guardian');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R8 — what the refusal says (guardian)
// ─────────────────────────────────────────────────────────────────────
test('R8 — a refusal describes the clashing citation', async (t) => {
  await t.test('a — the guardian is busy', async () => {
    const { res } = await guardianCase({ callerCourses: ['B'], existingCourse: 'B' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, GUARDIAN_BUSY);
    assert.equal(res.body.conflict.type, 'guardian');
  });

  await t.test('d — the caller can access the clashing citation', async () => {
    const { res } = await guardianCase({ callerCourses: ['A', 'B'], existingCourse: 'A' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body.conflict).sort(), [
      'courseName', 'date', 'guardianName', 'guardianPhone', 'id', 'studentName', 'time', 'type',
    ]);
    assert.equal(res.body.conflict.date, DATE);
    assert.equal(res.body.conflict.time, '07:00:00');
    assert.ok(res.body.conflict.studentName, 'the student is named');
    assert.ok(res.body.conflict.guardianName, 'the guardian is named');
    assert.ok(res.body.conflict.courseName, 'the course is named');
  });

  await t.test('e — the caller cannot access the clashing citation', async () => {
    const { res } = await guardianCase({ callerCourses: ['B'], existingCourse: 'A' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body.conflict).sort(), ['date', 'id', 'time', 'type']);
  });

  await t.test('f — two clashing citations of the guardian, the earliest is described', async () => {
    const w = await newWorld();
    await w.slot(60);
    const caller = await w.user({ courses: ['B'] });
    const reasonIds = [await w.reason()];
    const cited = await w.enrollment('B');
    const one = await w.enrollment('B', { guardianId: cited.guardianId });
    const two = await w.enrollment('B', { guardianId: cited.guardianId });
    // The latest of the two is inserted first.
    await w.citation({ enrollmentId: one.enrollmentId, guardianId: cited.guardianId, time: '08:30' });
    const earliest = await w.citation({ enrollmentId: two.enrollmentId, guardianId: cited.guardianId, time: '07:00' });

    const res = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds, { time: '07:45' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'guardian');
    assert.equal(Number(res.body.conflict.id), earliest);
    assert.equal(res.body.conflict.time, '07:00:00');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R5 — the caller's own agenda
// ─────────────────────────────────────────────────────────────────────
interface AgendaCase {
  callerCourses?: string[];
  citeCourse?: string;
  citeYear?: 'active' | 'other';
  existingCourse?: string;
  existingCreatedBy?: 'caller' | 'other' | null;
  existingStatus?: 'pending' | 'closed';
  existingDeleted?: boolean;
  existingWithdrawn?: boolean;
  existingYear?: 'active' | 'other';
  existingNoGuardian?: boolean;
  activeYear?: boolean;
}

// The caller cites in B for a guardian of their own, with a pending citation
// of another guardian already in place. Nobody else is assigned to B.
async function agendaCase(opts: AgendaCase = {}): Promise<{ res: { status: number; body: any }; w: World }> {
  const w = await newWorld({ activeYear: opts.activeYear });
  const caller = await w.user({ courses: opts.callerCourses ?? [] });
  const reasonIds = [await w.reason()];
  const cited = await w.enrollment(opts.citeCourse ?? 'B', { year: opts.citeYear ?? 'active' });
  const existing = await w.enrollment(opts.existingCourse ?? 'A', { year: opts.existingYear ?? 'active' });
  const createdBy = opts.existingCreatedBy === 'caller'
    ? caller.id
    : opts.existingCreatedBy === 'other'
      ? (await w.user()).id
      : null;
  await w.citation({
    enrollmentId: existing.enrollmentId,
    guardianId: opts.existingNoGuardian ? null : existing.guardianId,
    createdBy,
    status: opts.existingStatus,
    deleted: opts.existingDeleted,
  });
  if (opts.existingWithdrawn) await w.withdraw(existing.enrollmentId);

  const citationsBefore = await citationsOf(w.institutionId);
  const res = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds);
  if (res.status === 409) {
    assert.deepEqual(await citationsOf(w.institutionId), citationsBefore, 'nothing was written');
    assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
  }
  return { res, w };
}

test('R5 — a pending citation of the caller\'s agenda refuses the slot', async (t) => {
  const rows: Array<{ name: string; text: string; opts: AgendaCase; status: number }> = [
    { name: 'a', text: 'scoped to A and B, the citation in A was created by the caller', opts: { callerCourses: ['A', 'B'], existingCreatedBy: 'caller' }, status: 409 },
    { name: 'b', text: 'scoped to A and B, the citation in A was created by someone else', opts: { callerCourses: ['A', 'B'], existingCreatedBy: 'other' }, status: 409 },
    { name: 'c', text: 'scoped to B, the citation is in A', opts: { callerCourses: ['B'], existingCreatedBy: 'other' }, status: 201 },
    { name: 'd', text: 'the caller sees every course and created it', opts: { callerCourses: [], existingCourse: 'B', existingCreatedBy: 'caller' }, status: 409 },
    { name: 'e', text: 'the caller sees every course and someone else created it', opts: { callerCourses: [], existingCourse: 'A', existingCreatedBy: 'other' }, status: 201 },
    { name: 'f', text: 'the caller sees every course and nobody created it', opts: { callerCourses: [], existingCourse: 'A', existingCreatedBy: null }, status: 201 },
    { name: 'g', text: 'scoped to B, the citation was created in A before losing it', opts: { callerCourses: ['B'], existingCourse: 'A', existingCreatedBy: 'caller' }, status: 201 },
    { name: 'h1', text: 'scoped to A and B, the citation has no recorded creator', opts: { callerCourses: ['A', 'B'], existingCreatedBy: null }, status: 409 },
    { name: 'h2', text: 'scoped to A and B, the citation has no recorded guardian', opts: { callerCourses: ['A', 'B'], existingNoGuardian: true }, status: 409 },
    { name: 'j1', text: 'the citation is closed', opts: { callerCourses: ['A', 'B'], existingStatus: 'closed' }, status: 201 },
    { name: 'j2', text: 'the citation is deleted', opts: { callerCourses: ['A', 'B'], existingDeleted: true }, status: 201 },
    { name: 'k', text: 'the citation is of a withdrawn student', opts: { callerCourses: ['A', 'B'], existingWithdrawn: true }, status: 201 },
    { name: 'l', text: 'the citation belongs to a non-active year', opts: { callerCourses: ['A', 'B'], existingYear: 'other' }, status: 201 },
    { name: 'm', text: 'the enrollment being cited belongs to a non-active year', opts: { callerCourses: ['A', 'B'], citeYear: 'other' }, status: 201 },
    { name: 'n', text: 'the institution has no active year', opts: { activeYear: false, existingCreatedBy: 'caller' }, status: 201 },
  ];

  for (const row of rows) {
    await t.test(`${row.name} — ${row.text}`, async () => {
      const { res } = await agendaCase(row.opts);
      assert.equal(res.status, row.status, JSON.stringify(res.body));
      if (row.status === 409) {
        assert.equal(res.body.error, AGENDA_BUSY);
        assert.equal(res.body.conflict.type, 'agenda');
      }
    });
  }

  await t.test('i — a superadmin\'s citation in another institution does not block', async () => {
    const w = await newWorld();
    const other = await newWorld();
    const caller = await w.user({ role: 'superadmin', institutionId: null });
    const reasonIds = [await w.reason()];
    const cited = await w.enrollment('B');
    const elsewhere = await other.enrollment('A');
    await other.citation({ enrollmentId: elsewhere.enrollmentId, guardianId: elsewhere.guardianId, createdBy: caller.id });

    const res = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds);
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });
});

// ─────────────────────────────────────────────────────────────────────
// R8 — what the refusal says (the caller's agenda)
// ─────────────────────────────────────────────────────────────────────
test('R8 — the refusal of a busy agenda', async (t) => {
  await t.test('b — the caller\'s own agenda is busy', async () => {
    const { res } = await agendaCase({ callerCourses: ['A', 'B'], existingCreatedBy: 'other' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, AGENDA_BUSY);
    assert.equal(res.body.conflict.type, 'agenda');
  });

  await t.test('c — the guardian and an agenda are busy', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A', 'B'] });
    const reasonIds = [await w.reason()];
    const cited = await w.enrollment('B');
    const own = await w.enrollment('A');
    const sameGuardian = await w.enrollment('C', { guardianId: cited.guardianId });
    await w.citation({ enrollmentId: own.enrollmentId, guardianId: own.guardianId, createdBy: caller.id });
    await w.citation({ enrollmentId: sameGuardian.enrollmentId, guardianId: cited.guardianId, createdBy: null });

    const res = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, GUARDIAN_BUSY);
    assert.equal(res.body.conflict.type, 'guardian');
  });

  await t.test('d — two clashing citations of the caller, the earliest is described', async () => {
    const w = await newWorld();
    await w.slot(60);
    const caller = await w.user({ courses: ['A', 'B'] });
    const reasonIds = [await w.reason()];
    const cited = await w.enrollment('B');
    const one = await w.enrollment('A');
    const two = await w.enrollment('A');
    // The latest of the two is inserted first.
    await w.citation({ enrollmentId: one.enrollmentId, guardianId: one.guardianId, createdBy: caller.id, time: '08:30' });
    const earliest = await w.citation({ enrollmentId: two.enrollmentId, guardianId: two.guardianId, createdBy: caller.id, time: '07:00' });

    const res = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds, { time: '07:45' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, AGENDA_BUSY);
    assert.equal(res.body.conflict.type, 'agenda');
    assert.equal(Number(res.body.conflict.id), earliest);
    assert.equal(res.body.conflict.time, '07:00:00');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R13 — the agendas of the other inspectors of the course
// ─────────────────────────────────────────────────────────────────────
interface InspectorCase {
  callerCourses?: string[];
  xCourses?: string[];
  xYear?: 'active' | 'other';
  xRole?: string;
  xNoCreate?: boolean;
  xInactive?: boolean;
  xDeleted?: boolean;
  yCourses?: string[];
  existingCourse?: string;
  existingCreatedBy?: 'x' | 'other';
  existingStatus?: 'pending' | 'closed';
  existingDeleted?: boolean;
  existingWithdrawn?: boolean;
  existingYear?: 'active' | 'other';
  citeYear?: 'active' | 'other';
}

// The caller cites in B. X is another inspector assigned to A and B by
// default; the caller has no citation of their own and every row uses a
// different guardian at the same date and time.
async function inspectorCase(opts: InspectorCase = {}): Promise<{ res: { status: number; body: any }; w: World }> {
  const w = await newWorld();
  const caller = await w.user({ courses: opts.callerCourses ?? ['B'] });
  const reasonIds = [await w.reason()];
  const cited = await w.enrollment('B', { year: opts.citeYear ?? 'active' });

  // A role of its own without citaciones create, never a changed permission
  // of a shared role.
  const xRole = opts.xNoCreate
    ? (await createRole([{ resource: 'citaciones', canRead: true, canUpdate: true }])).name
    : opts.xRole ?? 'inspector general';
  const x = await w.user({
    role: xRole,
    courses: opts.xCourses ?? ['A', 'B'],
    year: opts.xYear,
    active: opts.xInactive ? false : undefined,
    deleted: opts.xDeleted,
  });
  if (opts.yCourses) await w.user({ courses: opts.yCourses });

  const existing = await w.enrollment(opts.existingCourse ?? 'A', { year: opts.existingYear ?? 'active' });
  const createdBy = opts.existingCreatedBy === 'x' ? x.id : opts.existingCreatedBy === 'other' ? (await w.user()).id : null;
  await w.citation({
    enrollmentId: existing.enrollmentId,
    guardianId: existing.guardianId,
    createdBy,
    status: opts.existingStatus,
    deleted: opts.existingDeleted,
  });
  if (opts.existingWithdrawn) await w.withdraw(existing.enrollmentId);

  const citationsBefore = await citationsOf(w.institutionId);
  const res = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds);
  if (res.status === 409) {
    assert.deepEqual(await citationsOf(w.institutionId), citationsBefore, 'nothing was written');
    assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
  }
  return { res, w };
}

test('R13 — a pending citation of another inspector of the course refuses the slot', async (t) => {
  const rows: Array<{ name: string; text: string; opts: InspectorCase; status: number }> = [
    { name: 'a', text: 'the caller is scoped to B and the citation is in A', opts: { callerCourses: ['B'] }, status: 409 },
    { name: 'b', text: 'the caller sees every course and the citation in A was created by someone else', opts: { callerCourses: [], existingCreatedBy: 'other' }, status: 409 },
    { name: 'c', text: 'the caller sees every course and the citation in B was created by someone else', opts: { callerCourses: [], existingCourse: 'B', existingCreatedBy: 'other' }, status: 409 },
    { name: 'd', text: 'X is assigned only to A', opts: { xCourses: ['A'] }, status: 201 },
    { name: 'e', text: 'X has A and B, Y has A and C and the citation is in C', opts: { yCourses: ['A', 'C'], existingCourse: 'C' }, status: 201 },
    { name: 'f', text: 'the role of X cannot create citations', opts: { xNoCreate: true }, status: 201 },
    { name: 'g1', text: 'X is deactivated', opts: { xInactive: true }, status: 201 },
    { name: 'g2', text: 'X is deleted', opts: { xDeleted: true }, status: 201 },
    { name: 'h', text: 'the assignments of X belong to a non-active year', opts: { xYear: 'other' }, status: 201 },
    { name: 'i', text: 'X has no assignments and created the citation in A', opts: { xCourses: [], existingCreatedBy: 'x' }, status: 201 },
    { name: 'j', text: 'X has A and B and created the citation in C', opts: { existingCourse: 'C', existingCreatedBy: 'x' }, status: 201 },
    { name: 'k1', text: 'the citation in A is closed', opts: { existingStatus: 'closed' }, status: 201 },
    { name: 'k2', text: 'the citation in A is deleted', opts: { existingDeleted: true }, status: 201 },
    { name: 'k3', text: 'the citation in A is of a withdrawn student', opts: { existingWithdrawn: true }, status: 201 },
    { name: 'l', text: 'the citation in A belongs to a non-active year', opts: { existingYear: 'other' }, status: 201 },
    { name: 'm', text: 'the enrollment being cited belongs to a non-active year', opts: { citeYear: 'other' }, status: 201 },
  ];

  for (const row of rows) {
    await t.test(`${row.name} — ${row.text}`, async () => {
      const { res } = await inspectorCase(row.opts);
      assert.equal(res.status, row.status, JSON.stringify(res.body));
      if (row.status === 409) {
        assert.equal(res.body.error, INSPECTOR_BUSY);
        assert.equal(res.body.conflict.type, 'inspector');
      }
    });
  }
});

// ─────────────────────────────────────────────────────────────────────
// R8 — what the refusal says (another inspector)
// ─────────────────────────────────────────────────────────────────────
test('R8 — the refusal of a busy agenda of another inspector', async (t) => {
  await t.test('f — only another inspector of the course is busy', async () => {
    const { res } = await inspectorCase({ callerCourses: ['B'] });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, INSPECTOR_BUSY);
    assert.equal(res.body.conflict.type, 'inspector');
  });

  await t.test('g — the caller\'s agenda and another inspector\'s are busy', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['B'] });
    await w.user({ courses: ['A', 'B'] });
    const reasonIds = [await w.reason()];
    const cited = await w.enrollment('B');
    const own = await w.enrollment('B');
    const other = await w.enrollment('A');
    await w.citation({ enrollmentId: own.enrollmentId, guardianId: own.guardianId, createdBy: caller.id });
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, createdBy: null });

    const res = await cite(caller.token, w.institutionId, cited.enrollmentId, reasonIds);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, AGENDA_BUSY);
    assert.equal(res.body.conflict.type, 'agenda');
  });

  await t.test('h — the caller sees every course', async () => {
    const { res } = await inspectorCase({ callerCourses: [] });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body.conflict).sort(), [
      'courseName', 'date', 'guardianName', 'guardianPhone', 'id', 'studentName', 'time', 'type',
    ]);
  });

  await t.test('i — the caller is scoped to other courses', async () => {
    const { res } = await inspectorCase({ callerCourses: ['B'] });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body.conflict).sort(), ['date', 'id', 'time', 'type']);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R7 — which edits are checked
// ─────────────────────────────────────────────────────────────────────
async function putCitation(
  token: string,
  institutionId: number,
  id: number,
  body: unknown,
): Promise<{ status: number; body: any }> {
  return request('PUT', `/api/citations/${id}`, { token, institutionId, body });
}

// Everything a refused edit must leave as it was.
async function editState(w: World, citationId: number): Promise<unknown> {
  const links = await AppDataSource.query(
    `SELECT citation_reason_id FROM citation_citation_reasons WHERE citation_id = $1 ORDER BY citation_reason_id`,
    [citationId],
  );
  return {
    row: await citationRow(citationId),
    reasons: links.map((link: any) => Number(link.citation_reason_id)),
    events: await eventsOf(w.institutionId),
  };
}

// A pending citation of the caller in B, at DATE/TIME, with one reason.
async function editWorld(opts: { status?: 'pending' | 'closed'; year?: 'active' | 'other'; callerCourses?: string[] } = {}) {
  const w = await newWorld();
  const caller = await w.user({ courses: opts.callerCourses ?? ['A', 'B'] });
  const reasonIds = [await w.reason()];
  const target = await w.enrollment('B', { year: opts.year ?? 'active' });
  const citationId = await w.citation({
    enrollmentId: target.enrollmentId,
    guardianId: target.guardianId,
    status: opts.status ?? 'pending',
    createdBy: caller.id,
  });
  await AppDataSource.query(
    `INSERT INTO citation_citation_reasons (citation_id, citation_reason_id) VALUES ($1, $2)`,
    [citationId, reasonIds[0]],
  );
  return { w, caller, reasonIds, target, citationId };
}

test('R7 — an edit is checked only when it changes the date or the time of a pending citation', async (t) => {
  await t.test('a — moved to a slot busy in the caller\'s agenda', async () => {
    const { w, caller, citationId } = await editWorld();
    const other = await w.enrollment('A');
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, date: OTHER_DATE, time: OTHER_TIME, createdBy: caller.id });
    const before = await editState(w, citationId);

    const res = await putCitation(caller.token, w.institutionId, citationId, { date: OTHER_DATE, time: OTHER_TIME });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'agenda');
    assert.deepEqual(await editState(w, citationId), before, 'row, reasons and events are unchanged');
  });

  await t.test('b — moved to a slot busy for the guardian', async () => {
    const { w, caller, target, citationId } = await editWorld();
    const sibling = await w.enrollment('A', { guardianId: target.guardianId });
    await w.citation({ enrollmentId: sibling.enrollmentId, guardianId: target.guardianId, date: OTHER_DATE, time: OTHER_TIME });
    const before = await editState(w, citationId);

    const res = await putCitation(caller.token, w.institutionId, citationId, { date: OTHER_DATE, time: OTHER_TIME });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'guardian');
    assert.deepEqual(await editState(w, citationId), before, 'row, reasons and events are unchanged');
  });

  await t.test('c — moved ten minutes with nothing else nearby', async () => {
    const { w, caller, citationId } = await editWorld();
    const res = await putCitation(caller.token, w.institutionId, citationId, { time: '07:10' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await citationRow(citationId)).time, '07:10:00');
  });

  await t.test('d — it already clashes and only observations or reasons are sent', async () => {
    const { w, caller, reasonIds, citationId } = await editWorld();
    const other = await w.enrollment('A');
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, createdBy: caller.id });

    const observations = await putCitation(caller.token, w.institutionId, citationId, { observations: 'Nueva nota' });
    assert.equal(observations.status, 200, JSON.stringify(observations.body));
    assert.equal((await citationRow(citationId)).observations, 'Nueva nota');

    const secondReason = await w.reason('high');
    const reasons = await putCitation(caller.token, w.institutionId, citationId, { reasonIds: [reasonIds[0], secondReason] });
    assert.equal(reasons.status, 200, JSON.stringify(reasons.body));
    const links = await AppDataSource.query(
      `SELECT count(*)::int AS n FROM citation_citation_reasons WHERE citation_id = $1`, [citationId],
    );
    assert.equal(Number(links[0].n), 2);
  });

  await t.test('e — it already clashes and the same date and time are resent', async () => {
    const { w, caller, citationId } = await editWorld();
    const other = await w.enrollment('A');
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, createdBy: caller.id });

    const res = await putCitation(caller.token, w.institutionId, citationId, { date: DATE, time: '07:00', observations: 'Nueva nota' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await citationRow(citationId);
    assert.equal(row.date, DATE);
    assert.equal(row.time, '07:00:00');
    assert.equal(row.observations, 'Nueva nota');
  });

  await t.test('f — it already clashes and is moved to a free slot', async () => {
    const { w, caller, citationId } = await editWorld();
    const other = await w.enrollment('A');
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, createdBy: caller.id });

    const res = await putCitation(caller.token, w.institutionId, citationId, { date: OTHER_DATE, time: OTHER_TIME });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await citationRow(citationId)).date, OTHER_DATE);
  });

  await t.test('g — a closed citation is moved to a busy slot', async () => {
    const { w, caller, citationId } = await editWorld({ status: 'closed' });
    const other = await w.enrollment('A');
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, date: OTHER_DATE, time: OTHER_TIME, createdBy: caller.id });

    const res = await putCitation(caller.token, w.institutionId, citationId, { date: OTHER_DATE, time: OTHER_TIME });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await citationRow(citationId)).date, OTHER_DATE);
  });

  await t.test('h — only the time is sent, so the stored date is used', async () => {
    const { w, caller, target, citationId } = await editWorld();
    const sibling = await w.enrollment('A', { guardianId: target.guardianId });
    await w.citation({ enrollmentId: sibling.enrollmentId, guardianId: target.guardianId, date: DATE, time: OTHER_TIME });

    const res = await putCitation(caller.token, w.institutionId, citationId, { time: OTHER_TIME });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'guardian');
  });

  await t.test('i — moved to a slot busy only for another inspector of the course', async () => {
    // Scoped to B, so the citation in A is only in the agenda of the other
    // inspector, never in the caller's.
    const { w, caller, citationId } = await editWorld({ callerCourses: ['B'] });
    await w.user({ courses: ['A', 'B'] });
    const other = await w.enrollment('A');
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, date: OTHER_DATE, time: OTHER_TIME });
    const before = await editState(w, citationId);

    const res = await putCitation(caller.token, w.institutionId, citationId, { date: OTHER_DATE, time: OTHER_TIME });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.conflict.type, 'inspector');
    assert.deepEqual(await editState(w, citationId), before, 'row, reasons and events are unchanged');
  });

  await t.test('j — a citation of a non-active year is moved to a busy slot', async () => {
    const { w, caller, citationId } = await editWorld({ year: 'other' });
    const other = await w.enrollment('A');
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, date: OTHER_DATE, time: OTHER_TIME, createdBy: caller.id });
    await w.user({ courses: ['A', 'B'] });

    const res = await putCitation(caller.token, w.institutionId, citationId, { date: OTHER_DATE, time: OTHER_TIME });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await citationRow(citationId)).date, OTHER_DATE);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R9 — simultaneous requests
// ─────────────────────────────────────────────────────────────────────
// Another session holds the audit table, so a request stops at its own
// event and keeps its transaction open.
async function holdEventLock(): Promise<QueryRunner> {
  const runner = AppDataSource.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  await runner.query(`LOCK TABLE domain_events IN SHARE MODE`);
  return runner;
}

// Waits until `count` requests are blocked on a lock: at their event, or on
// the lock of the institution and date.
async function waitForBlockedRequests(count: number): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const [{ n }] = await AppDataSource.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND (query ILIKE '%pg_advisory_xact_lock%' OR query ILIKE '%insert into%domain_events%')`,
    );
    if (Number(n) >= count) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`fewer than ${count} requests waited on a lock`);
}

type Answer = { status: number; body: any };

// Sends both requests while they are held inside their transactions, then
// releases the holder and answers both results.
async function simultaneous(
  first: () => Promise<Answer>,
  second: () => Promise<Answer>,
): Promise<[Answer, Answer]> {
  const holder = await holdEventLock();
  try {
    const pendingFirst = first();
    pendingFirst.catch(() => {});
    await waitForBlockedRequests(1);

    const pendingSecond = second();
    pendingSecond.catch(() => {});
    await waitForBlockedRequests(2);

    await holder.commitTransaction();
    return await Promise.all([pendingFirst, pendingSecond]);
  } finally {
    if (holder.isTransactionActive) await holder.rollbackTransaction();
    await holder.release();
  }
}

function onlyRefusal(answers: [Answer, Answer]): Answer {
  const statuses = answers.map((a) => a.status).sort();
  assert.deepEqual(statuses, [201, 409], JSON.stringify(answers.map((a) => a.body)));
  return answers[0].status === 409 ? answers[0] : answers[1];
}

test('R9 — a request that takes a slot makes the others wait before checking', async (t) => {
  await t.test('a — the same caller cites two students at the same hour', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A', 'B'] });
    const reasonIds = [await w.reason()];
    const one = await w.enrollment('A');
    const two = await w.enrollment('B');

    const answers = await simultaneous(
      () => cite(caller.token, w.institutionId, one.enrollmentId, reasonIds),
      () => cite(caller.token, w.institutionId, two.enrollmentId, reasonIds),
    );
    assert.equal(onlyRefusal(answers).body.conflict.type, 'agenda');
  });

  await t.test('b — two callers with no course in common cite the same guardian', async () => {
    const w = await newWorld();
    const callerA = await w.user({ courses: ['A'] });
    const callerB = await w.user({ courses: ['B'] });
    const reasonIds = [await w.reason()];
    const guardianId = await w.guardian();
    const one = await w.enrollment('A', { guardianId });
    const two = await w.enrollment('B', { guardianId });

    const answers = await simultaneous(
      () => cite(callerA.token, w.institutionId, one.enrollmentId, reasonIds),
      () => cite(callerB.token, w.institutionId, two.enrollmentId, reasonIds),
    );
    assert.equal(onlyRefusal(answers).body.conflict.type, 'guardian');
  });

  await t.test('c — one creates and the other moves a citation to the same slot', async () => {
    const w = await newWorld();
    const callerA = await w.user({ courses: ['A'] });
    const callerB = await w.user({ courses: ['B'] });
    const reasonIds = [await w.reason()];
    const guardianId = await w.guardian();
    const one = await w.enrollment('A', { guardianId });
    const two = await w.enrollment('B', { guardianId });
    const movableId = await w.citation({
      enrollmentId: two.enrollmentId,
      guardianId,
      time: '08:00',
      createdBy: callerB.id,
    });

    const answers = await simultaneous(
      () => cite(callerA.token, w.institutionId, one.enrollmentId, reasonIds),
      () => putCitation(callerB.token, w.institutionId, movableId, { time: TIME }),
    );
    // Either the creation or the move takes the slot; the other one is refused.
    const refused = answers.find((a) => a.status === 409);
    const succeeded = answers.find((a) => a.status !== 409);
    assert.ok(refused, JSON.stringify(answers.map((a) => a.body)));
    assert.ok(succeeded && [200, 201].includes(succeeded.status), JSON.stringify(answers.map((a) => a.body)));
    assert.equal(refused.body.conflict.type, 'guardian');
  });

  await t.test('d — nobody is assigned to both courses, so both are created', async () => {
    const w = await newWorld();
    const callerA = await w.user({ courses: ['A'] });
    const callerB = await w.user({ courses: ['B'] });
    const reasonIds = [await w.reason()];
    const one = await w.enrollment('A');
    const two = await w.enrollment('B');

    const answers = await simultaneous(
      () => cite(callerA.token, w.institutionId, one.enrollmentId, reasonIds),
      () => cite(callerB.token, w.institutionId, two.enrollmentId, reasonIds),
    );
    assert.deepEqual(answers.map((a) => a.status), [201, 201], JSON.stringify(answers.map((a) => a.body)));
  });

  await t.test('e — a third inspector is assigned to both courses', async () => {
    const w = await newWorld();
    const callerA = await w.user({ courses: ['A'] });
    const callerB = await w.user({ courses: ['B'] });
    await w.user({ courses: ['A', 'B'] });
    const reasonIds = [await w.reason()];
    const one = await w.enrollment('A');
    const two = await w.enrollment('B');

    const answers = await simultaneous(
      () => cite(callerA.token, w.institutionId, one.enrollmentId, reasonIds),
      () => cite(callerB.token, w.institutionId, two.enrollmentId, reasonIds),
    );
    assert.equal(onlyRefusal(answers).body.conflict.type, 'inspector');
  });
});

// ─────────────────────────────────────────────────────────────────────
// P2 — closing and deleting a citation that clashes
// ─────────────────────────────────────────────────────────────────────
test('P2 — a citation that clashes with another can still be closed and deleted', async () => {
  const w = await newWorld();
  const caller = await w.user({ courses: ['A', 'B'] });
  const reasonIds = [await w.reason()];
  const one = await w.enrollment('A');
  const two = await w.enrollment('A', { guardianId: one.guardianId });
  const third = await w.enrollment('B', { guardianId: one.guardianId });
  const first = await w.citation({ enrollmentId: one.enrollmentId, guardianId: one.guardianId, createdBy: caller.id });
  const second = await w.citation({ enrollmentId: two.enrollmentId, guardianId: one.guardianId, createdBy: caller.id });

  // The two citations already clash: a new one at that hour is refused.
  const refused = await cite(caller.token, w.institutionId, third.enrollmentId, reasonIds);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));

  const closed = await request('PUT', `/api/citations/${first}/close`, {
    token: caller.token,
    institutionId: w.institutionId,
    body: { outcome: 'attended' },
  });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  assert.equal((await citationRow(first)).status, 'closed');

  const deleted = await request('DELETE', `/api/citations/${second}`, {
    token: caller.token,
    institutionId: w.institutionId,
  });
  assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
  assert.notEqual((await citationRow(second)).deleted_at, null);

  assert.deepEqual((await eventsOf(w.institutionId)).map((event: any) => event.event_type), [
    'CitationClosed', 'CitationDeleted',
  ]);
});

// ── end of file ──








