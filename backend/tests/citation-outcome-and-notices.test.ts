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
import citationRouter from '../src/controllers/citation.controller';
import studentHistoryRouter from '../src/controllers/student-history.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import { localDay } from '../src/services/domain-event.service';

const MIGRATION_FILE = '44_citation_outcome_and_notices.sql';

const TEST_INST_PREFIX = '__test_citout_inst_';
const TEST_ROLE_PREFIX = '__test_citout_role_';
const TEST_USER_PREFIX = 'testuser_citout_';

const PAST_DATE = '2026-03-10';
const TIME = '07:00';

const OUTCOME_INVALID = 'outcome debe ser uno de: attended, no_show';
const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
const CITATION_NOT_FOUND = 'Citación no encontrada';
const ENROLLMENT_NOT_FOUND = 'Matrícula no encontrada';
const WITHDRAWN = 'La matrícula está retirada';
const ALREADY_CLOSED = 'La citación ya está cerrada';
const NOT_CLOSED = 'La citación todavía no está cerrada';
const TOO_EARLY = 'No se puede registrar el resultado antes de la fecha de la citación';
const MOVE_FUTURE = 'No se puede mover a una fecha futura una citación que ya tiene resultado';
const ID_INVALID = 'El id debe ser un entero positivo';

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
  await AppDataSource.query(
    `DELETE FROM citation_notices WHERE citation_id IN (SELECT id FROM citations WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`,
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

  year(key: 'active' | 'other'): number {
    if (key === 'active' && this.activeYearId !== null) return this.activeYearId;
    return this.otherYearId;
  }

  async course(key: string): Promise<number> {
    if (!this.courses[key]) {
      this.courses[key] = await insertRow(
        `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
        [`${uniq('__test_citout_course_')}${key}`, this.institutionId],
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
    status?: 'pending' | 'closed';
    outcome?: 'attended' | 'no_show' | 'rescheduled' | null;
    observations?: string | null;
    createdBy?: number | null;
    closedBy?: number | null;
    closedAt?: Date | null;
    reasonIds?: number[];
    deleted?: boolean;
  }): Promise<number> {
    const status = opts.status ?? 'pending';
    const closedAt = opts.closedAt !== undefined ? opts.closedAt : (status === 'closed' ? new Date() : null);
    const id = await insertRow(
      `INSERT INTO citations (institution_id, enrollment_id, guardian_id, date, time, status, observations,
                              outcome, closed_at, closed_by_user_id, created_by_user_id, is_active, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, $12) RETURNING id`,
      [
        this.institutionId,
        opts.enrollmentId,
        opts.guardianId ?? null,
        opts.date ?? PAST_DATE,
        opts.time ?? TIME,
        status,
        opts.observations ?? null,
        opts.outcome ?? null,
        closedAt,
        opts.closedBy ?? null,
        opts.createdBy ?? null,
        opts.deleted ? new Date() : null,
      ],
    );
    for (const reasonId of opts.reasonIds ?? []) {
      await AppDataSource.query(
        `INSERT INTO citation_citation_reasons (citation_id, citation_reason_id) VALUES ($1, $2)`,
        [id, reasonId],
      );
    }
    return id;
  }

  async notice(citationId: number, userId: number | null, notifiedAt?: Date): Promise<number> {
    return insertRow(
      `INSERT INTO citation_notices (citation_id, notified_by_user_id, notified_at)
       VALUES ($1, $2, COALESCE($3, NOW())) RETURNING id`,
      [citationId, userId, notifiedAt ?? null],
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
      date: opts.date ?? PAST_DATE,
      time: opts.time ?? TIME,
    },
  });
}

async function citationRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, date::text AS date, time::text AS time, status, observations, outcome,
            closed_at::text AS "closedAt", closed_by_user_id AS "closedByUserId",
            updated_at::text AS "updatedAt", deleted_at::text AS "deletedAt"
       FROM citations WHERE id = $1`,
    [id],
  );
  return row;
}

async function eventsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT event_type, entity_type, entity_id, actor_user_id, payload
       FROM domain_events WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function noticeRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, citation_id AS "citationId", notified_by_user_id AS "notifiedByUserId",
            notified_at::text AS "notifiedAt"
       FROM citation_notices WHERE id = $1`,
    [id],
  );
  return row;
}

async function noticesOf(citationId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, citation_id AS "citationId", notified_by_user_id AS "notifiedByUserId",
            notified_at::text AS "notifiedAt"
       FROM citation_notices WHERE citation_id = $1 ORDER BY id`,
    [citationId],
  );
}

before(async () => {
  await AppDataSource.initialize();
  await runMigration();

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/citations', citationRouter);
  app.use('/api/student-history', studentHistoryRouter);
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
// R1 — migration 44
// ─────────────────────────────────────────────────────────────────────
test('R1 — migration 44 stores the outcome on closed citations and the notices', async (t) => {
  await t.test('a — only a closed citation accepts a known outcome', async () => {
    const w = await newWorld();
    const enr = await w.enrollment('A');

    for (const outcome of ['attended', 'no_show', 'rescheduled']) {
      const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed' });
      await AppDataSource.query(`UPDATE citations SET outcome = $1 WHERE id = $2`, [outcome, id]);
      assert.equal((await citationRow(id)).outcome, outcome, `${outcome} is stored`);
    }

    const closed = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed' });
    await assert.rejects(
      () => AppDataSource.query(`UPDATE citations SET outcome = 'other' WHERE id = $1`, [closed]),
      /chk_citations_outcome/,
      'an unknown outcome is rejected',
    );
    assert.equal((await citationRow(closed)).outcome, null);

    const pending = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });
    await assert.rejects(
      () => AppDataSource.query(`UPDATE citations SET outcome = 'attended' WHERE id = $1`, [pending]),
      /chk_citations_outcome/,
      'a pending citation cannot have an outcome',
    );
    assert.equal((await citationRow(pending)).outcome, null);
  });

  await t.test('b — applying the file again keeps the stored rows as they were', async () => {
    const w = await newWorld();
    const enr = await w.enrollment('A');
    const user = await w.user();
    const closedNoOutcome = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', closedBy: user.id,
    });
    const closedAttended = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', outcome: 'attended', closedBy: user.id,
    });
    const noticeId = await w.notice(closedAttended, user.id);

    const beforeRow = await citationRow(closedAttended);
    const beforeNotice = await noticeRow(noticeId);

    await runMigration();

    assert.equal((await citationRow(closedNoOutcome)).outcome, null, 'the closed citation without outcome stays NULL');
    assert.deepEqual(await citationRow(closedAttended), beforeRow, 'the closed citation with outcome is unchanged');
    assert.deepEqual(await noticeRow(noticeId), beforeNotice, 'the stored notice is unchanged');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R2 — close with an outcome
// ─────────────────────────────────────────────────────────────────────
test('R2 — closing a pending citation requires an outcome', async (t) => {
  const close = (token: string, institutionId: number, id: number, body?: unknown) =>
    request('PUT', `/api/citations/${id}/close`, { token, institutionId, body });

  await t.test('a — attended and no_show close the citation with that outcome', async () => {
    for (const outcome of ['attended', 'no_show']) {
      const w = await newWorld();
      const caller = await w.user();
      const enr = await w.enrollment('A');
      const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });

      const res = await close(caller.token, w.institutionId, id, { outcome });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.status, 'closed');
      assert.equal(res.body.outcome, outcome);

      const row = await citationRow(id);
      assert.equal(row.status, 'closed');
      assert.equal(row.outcome, outcome);
      assert.ok(row.closedAt, 'the closing time is stored');
      assert.equal(Number(row.closedByUserId), caller.id);
    }
  });

  await t.test('b — a request without a body answers 400 and leaves it pending', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });

    const res = await close(caller.token, w.institutionId, id);
    assert.equal(res.status, 400);
    assert.equal(res.body.error, BODY_NOT_OBJECT);

    const row = await citationRow(id);
    assert.equal(row.status, 'pending');
    assert.equal(row.outcome, null);
    assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
  });

  await t.test('c — an empty body or another outcome answers 400 and leaves it pending', async () => {
    const bodies: Array<{ name: string; body: unknown }> = [
      { name: 'an empty body', body: {} },
      { name: 'rescheduled', body: { outcome: 'rescheduled' } },
      { name: 'other', body: { outcome: 'other' } },
      { name: 'null', body: { outcome: null } },
    ];
    for (const c of bodies) {
      const w = await newWorld();
      const caller = await w.user();
      const enr = await w.enrollment('A');
      const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });

      const res = await close(caller.token, w.institutionId, id, c.body);
      assert.equal(res.status, 400, `${c.name}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.error, OUTCOME_INVALID, c.name);

      const row = await citationRow(id);
      assert.equal(row.status, 'pending', c.name);
      assert.equal(row.outcome, null, c.name);
      assert.equal((await eventsOf(w.institutionId)).length, 0, `${c.name}: no event was recorded`);
    }
  });

  await t.test('d — closing a closed citation answers 409 and keeps its outcome', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', outcome: 'attended', closedBy: caller.id,
    });

    const res = await close(caller.token, w.institutionId, id, { outcome: 'no_show' });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, ALREADY_CLOSED);

    const row = await citationRow(id);
    assert.equal(row.outcome, 'attended');
    assert.equal(row.status, 'closed');
    assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R7 — audit events
// ─────────────────────────────────────────────────────────────────────
test('R7 a — closing records one CitationClosed event with the outcome', async () => {
  const w = await newWorld();
  const caller = await w.user();
  const enr = await w.enrollment('A');
  const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });

  const res = await request('PUT', `/api/citations/${id}/close`, {
    token: caller.token, institutionId: w.institutionId, body: { outcome: 'attended' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const events = await eventsOf(w.institutionId);
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.event_type, 'CitationClosed');
  assert.equal(event.entity_type, 'citation');
  assert.equal(Number(event.entity_id), id);
  assert.equal(Number(event.actor_user_id), caller.id);
  assert.equal(event.payload.before.status, 'pending');
  assert.equal(event.payload.before.outcome, null);
  assert.equal(event.payload.after.status, 'closed');
  assert.equal(event.payload.after.outcome, 'attended');
});

// ─────────────────────────────────────────────────────────────────────
// R8 — no outcome before the day of the citation
// ─────────────────────────────────────────────────────────────────────
async function todayInGuayaquil(): Promise<string> {
  const [row] = await AppDataSource.query(
    `SELECT (now() AT TIME ZONE 'America/Guayaquil')::date::text AS today`,
  );
  return row.today as string;
}

function shiftDay(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

// The attempt only creates its own data and sends its requests, and returns the
// checks to run afterwards. The day is read again once the requests are done: if
// it changed in between, the whole attempt is repeated once with fresh data and
// only the last attempt is checked.
async function withTomorrow(
  attempt: (tomorrow: string, today: string) => Promise<() => Promise<void>>,
): Promise<void> {
  let check: () => Promise<void> = async () => {};
  for (let n = 0; n < 2; n++) {
    const today = await todayInGuayaquil();
    check = await attempt(shiftDay(today, 1), today);
    if (await todayInGuayaquil() === today) break;
  }
  await check();
}

test('R8 a — closing a pending citation dated tomorrow is refused and changes nothing', async () => {
  await withTomorrow(async (tomorrow) => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: tomorrow });

    const res = await request('PUT', `/api/citations/${id}/close`, {
      token: caller.token, institutionId: w.institutionId, body: { outcome: 'attended' },
    });
    return async () => {
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.error, TOO_EARLY);

      const row = await citationRow(id);
      assert.equal(row.status, 'pending');
      assert.equal(row.outcome, null);
      assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
    };
  });
});

test('R8 b — closing a pending citation dated today is accepted', async () => {
  const today = await todayInGuayaquil();
  const w = await newWorld();
  const caller = await w.user();
  const enr = await w.enrollment('A');
  const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: today });

  const res = await request('PUT', `/api/citations/${id}/close`, {
    token: caller.token, institutionId: w.institutionId, body: { outcome: 'attended' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, 'closed');
  assert.equal(res.body.outcome, 'attended');
});

test('R8 h — a closed citation dated today accepts a corrected outcome', async () => {
  await withTomorrow(async (_tomorrow, today) => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: today,
      status: 'closed', outcome: 'attended', closedBy: caller.id,
    });

    const res = await request('PUT', `/api/citations/${id}/outcome`, {
      token: caller.token, institutionId: w.institutionId, body: { outcome: 'no_show' },
    });
    return async () => {
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.outcome, 'no_show');

      const row = await citationRow(id);
      assert.equal(row.outcome, 'no_show', 'the corrected outcome is stored');
      assert.equal(row.status, 'closed');
    };
  });
});

test('R8 d — the local day is the calendar day in Guayaquil', () => {
  assert.equal(localDay(new Date('2026-07-11T04:59:59Z')), '2026-07-10');
  assert.equal(localDay(new Date('2026-07-11T05:00:00Z')), '2026-07-11');
});

// ─────────────────────────────────────────────────────────────────────
// R3 — correct the outcome
// ─────────────────────────────────────────────────────────────────────
test('R3 — correcting the outcome of a closed citation', async (t) => {
  const outcomeOf = (token: string, institutionId: number, id: number, body?: unknown) =>
    request('PUT', `/api/citations/${id}/outcome`, { token, institutionId, body });

  await t.test('a — replaces the outcome and keeps who closed it and when', async () => {
    for (const initial of ['attended', null] as const) {
      const w = await newWorld();
      const closer = await w.user();
      const actor = await w.user();
      const enr = await w.enrollment('A');
      const closedAt = new Date('2026-03-01T12:00:00Z');
      const id = await w.citation({
        enrollmentId: enr.enrollmentId, guardianId: enr.guardianId,
        status: 'closed', outcome: initial, closedBy: closer.id, closedAt,
      });
      const beforeRow = await citationRow(id);

      const res = await outcomeOf(actor.token, w.institutionId, id, { outcome: 'no_show' });
      assert.equal(res.status, 200, `${initial}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.outcome, 'no_show');

      const row = await citationRow(id);
      assert.equal(row.outcome, 'no_show', `${initial}: the new outcome is stored`);
      assert.equal(row.status, 'closed');
      assert.equal(row.closedAt, beforeRow.closedAt, 'the closing time is unchanged');
      assert.equal(Number(row.closedByUserId), closer.id, 'the one who closed it is unchanged');
    }
  });

  await t.test('b — the outcome it already has changes nothing and records no event', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', outcome: 'attended', closedBy: caller.id,
    });
    const beforeRow = await citationRow(id);

    const res = await outcomeOf(caller.token, w.institutionId, id, { outcome: 'attended' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.outcome, 'attended');

    const row = await citationRow(id);
    assert.equal(row.updatedAt, beforeRow.updatedAt, 'the row was not written');
    assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
  });

  await t.test('c — a pending citation answers 409 and stays unchanged', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });

    const res = await outcomeOf(caller.token, w.institutionId, id, { outcome: 'no_show' });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, NOT_CLOSED);

    const row = await citationRow(id);
    assert.equal(row.status, 'pending');
    assert.equal(row.outcome, null);
    assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
  });

  await t.test('d — an empty body or another outcome answers 400 and changes nothing', async () => {
    const bodies: Array<{ name: string; body: unknown }> = [
      { name: 'an empty body', body: {} },
      { name: 'rescheduled', body: { outcome: 'rescheduled' } },
      { name: 'other', body: { outcome: 'other' } },
      { name: 'null', body: { outcome: null } },
    ];
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', outcome: 'attended', closedBy: caller.id,
    });

    for (const c of bodies) {
      const res = await outcomeOf(caller.token, w.institutionId, id, c.body);
      assert.equal(res.status, 400, `${c.name}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.error, OUTCOME_INVALID, c.name);

      const row = await citationRow(id);
      assert.equal(row.outcome, 'attended', `${c.name}: the outcome is unchanged`);
      assert.equal((await eventsOf(w.institutionId)).length, 0, `${c.name}: no event was recorded`);
    }
  });
});

test('R7 b — correcting the outcome records CitationOutcomeChanged with both snapshots', async () => {
  const w = await newWorld();
  const caller = await w.user();
  const enr = await w.enrollment('A');
  const reason = await w.reason();
  const id = await w.citation({
    enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', outcome: 'attended',
    observations: 'Falta', reasonIds: [reason], closedBy: caller.id,
  });

  const res = await request('PUT', `/api/citations/${id}/outcome`, {
    token: caller.token, institutionId: w.institutionId, body: { outcome: 'no_show' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const events = await eventsOf(w.institutionId);
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.event_type, 'CitationOutcomeChanged');
  assert.equal(event.entity_type, 'citation');
  assert.equal(Number(event.entity_id), id);
  assert.equal(Number(event.actor_user_id), caller.id);

  const base = {
    id,
    enrollmentId: enr.enrollmentId,
    guardianId: enr.guardianId,
    date: PAST_DATE,
    time: `${TIME}:00`,
    status: 'closed',
    observations: 'Falta',
    reasonIds: [reason],
  };
  assert.deepEqual(event.payload.before, { ...base, outcome: 'attended' });
  assert.deepEqual(event.payload.after, { ...base, outcome: 'no_show' });
});

test('R8 c — a closed citation without outcome dated tomorrow accepts no outcome', async () => {
  await withTomorrow(async (tomorrow) => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: tomorrow, status: 'closed', closedBy: caller.id,
    });

    const corrected = await request('PUT', `/api/citations/${id}/outcome`, {
      token: caller.token, institutionId: w.institutionId, body: { outcome: 'attended' },
    });
    const closedAgain = await request('PUT', `/api/citations/${id}/close`, {
      token: caller.token, institutionId: w.institutionId, body: { outcome: 'attended' },
    });
    return async () => {
      assert.equal(corrected.status, 409, JSON.stringify(corrected.body));
      assert.equal(corrected.body.error, TOO_EARLY);
      assert.equal(closedAgain.status, 409, JSON.stringify(closedAgain.body));
      assert.equal(closedAgain.body.error, ALREADY_CLOSED);

      const row = await citationRow(id);
      assert.equal(row.outcome, null, 'still without outcome');
      assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
    };
  });
});

test('R8 e — a closed citation with an outcome cannot move to a future date', async () => {
  await withTomorrow(async (tomorrow) => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const reasonA = await w.reason();
    const reasonB = await w.reason();
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: PAST_DATE, status: 'closed',
      outcome: 'attended', observations: 'Original', reasonIds: [reasonA], closedBy: caller.id,
    });

    const res = await request('PUT', `/api/citations/${id}`, {
      token: caller.token,
      institutionId: w.institutionId,
      body: { date: tomorrow, reasonIds: [reasonB], observations: 'Cambio' },
    });
    return async () => {
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.error, MOVE_FUTURE);

      const row = await citationRow(id);
      assert.equal(row.date, PAST_DATE, 'the date is unchanged');
      assert.equal(row.observations, 'Original', 'the observations are unchanged');
      assert.equal(row.outcome, 'attended', 'the outcome is unchanged');
      assert.deepEqual(await reasonIdsOf(id), [reasonA], 'the reasons are unchanged');
      assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
    };
  });
});

async function reasonIdsOf(citationId: number): Promise<number[]> {
  const rows = await AppDataSource.query(
    `SELECT citation_reason_id FROM citation_citation_reasons WHERE citation_id = $1 ORDER BY citation_reason_id`,
    [citationId],
  );
  return rows.map((r: any) => Number(r.citation_reason_id));
}

test('R8 f — a closed citation with an outcome still moves to a past date or today and edits its other fields', async (t) => {
  interface Setup {
    w: World;
    caller: { id: number; token: string; username: string };
    enr: { enrollmentId: number; guardianId: number | null; courseId: number };
    reasonA: number;
    reasonB: number;
    id: number;
  }
  const setup = async (): Promise<Setup> => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const reasonA = await w.reason();
    const reasonB = await w.reason();
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: PAST_DATE, status: 'closed',
      outcome: 'attended', observations: 'Original', reasonIds: [reasonA], closedBy: caller.id,
    });
    return { w, caller, enr, reasonA, reasonB, id };
  };

  const cases: Array<{
    name: string;
    body: (fx: Setup, today: string) => unknown;
    check: (fx: Setup, row: any, reasons: number[], today: string) => void;
  }> = [
    {
      name: 'moved to another past date',
      body: () => ({ date: '2026-03-20' }),
      check: (_fx, row) => assert.equal(row.date, '2026-03-20'),
    },
    {
      name: 'moved to today',
      body: (_fx, today) => ({ date: today }),
      check: (_fx, row, _reasons, today) => {
        assert.equal(row.date, today);
      },
    },
    {
      name: 'its own date resent with another time, reasons and observations',
      body: (fx) => ({ date: PAST_DATE, time: '08:00', reasonIds: [fx.reasonB], observations: 'Otro' }),
      check: (fx, row, reasons) => {
        assert.equal(row.date, PAST_DATE);
        assert.equal(row.time, '08:00:00');
        assert.equal(row.observations, 'Otro');
        assert.deepEqual(reasons, [fx.reasonB]);
      },
    },
    {
      name: 'without date: only the time',
      body: () => ({ time: '09:30' }),
      check: (_fx, row) => {
        assert.equal(row.date, PAST_DATE);
        assert.equal(row.time, '09:30:00');
      },
    },
    {
      name: 'without date: only the reasons',
      body: (fx) => ({ reasonIds: [fx.reasonB] }),
      check: (fx, row, reasons) => {
        assert.equal(row.date, PAST_DATE);
        assert.deepEqual(reasons, [fx.reasonB]);
      },
    },
    {
      name: 'without date: only the observations',
      body: () => ({ observations: 'Otro' }),
      check: (_fx, row) => {
        assert.equal(row.date, PAST_DATE);
        assert.equal(row.observations, 'Otro');
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await setup();
      const today = await todayInGuayaquil();
      const res = await request('PUT', `/api/citations/${fx.id}`, {
        token: fx.caller.token,
        institutionId: fx.w.institutionId,
        body: c.body(fx, today),
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const row = await citationRow(fx.id);
      assert.equal(row.outcome, 'attended', 'the outcome is kept');
      const reasons = await reasonIdsOf(fx.id);
      c.check(fx, row, reasons, today);
    });
  }
});

test('R8 g — a closed citation without outcome moves to tomorrow and stays without outcome', async () => {
  await withTomorrow(async (tomorrow) => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: PAST_DATE, status: 'closed', closedBy: caller.id,
    });

    const res = await request('PUT', `/api/citations/${id}`, {
      token: caller.token, institutionId: w.institutionId, body: { date: tomorrow },
    });
    return async () => {
      assert.equal(res.status, 200, JSON.stringify(res.body));

      const row = await citationRow(id);
      assert.equal(row.date, tomorrow);
      assert.equal(row.outcome, null, 'still without outcome');
    };
  });
});

// ─────────────────────────────────────────────────────────────────────
// R4 — record a notice
// ─────────────────────────────────────────────────────────────────────
test('R4 — recording a notice on a pending citation', async (t) => {
  const notify = (token: string, institutionId: number, id: number) =>
    request('POST', `/api/citations/${id}/notices`, { token, institutionId });

  await t.test('a — the first notice stores who and when and answers 201', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });

    const before = new Date();
    const res = await notify(caller.token, w.institutionId, id);
    const after = new Date();
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body).sort(), ['id', 'notifiedAt', 'notifiedByName', 'notifiedByUserId']);
    assert.equal(res.body.notifiedByUserId, caller.id);
    assert.equal(res.body.notifiedByName, `Test ${caller.username}`);

    const at = new Date(res.body.notifiedAt).getTime();
    assert.ok(at >= before.getTime(), 'the time is not before the request');
    assert.ok(at <= after.getTime(), 'the time is not after the request');

    const rows = await noticesOf(id);
    assert.equal(rows.length, 1, 'one row was stored');
    assert.equal(Number(rows[0].id), res.body.id);
    assert.equal(Number(rows[0].notifiedByUserId), caller.id);
    assert.equal(new Date(rows[0].notifiedAt).getTime(), at);
  });

  await t.test('b — every click is its own notice and an empty full name falls back to the username', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const nameless = await w.user();
    await AppDataSource.query(`UPDATE users SET full_name = '' WHERE id = $1`, [nameless.id]);
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });

    const first = await notify(caller.token, w.institutionId, id);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const firstRow = await noticeRow(first.body.id);

    const second = await notify(caller.token, w.institutionId, id);
    assert.equal(second.status, 201, JSON.stringify(second.body));

    const third = await notify(nameless.token, w.institutionId, id);
    assert.equal(third.status, 201, JSON.stringify(third.body));
    assert.equal(third.body.notifiedByUserId, nameless.id);
    assert.equal(third.body.notifiedByName, nameless.username, 'an empty full name falls back to the username');

    const rows = await noticesOf(id);
    assert.equal(rows.length, 3, 'three rows were stored');
    assert.deepEqual(await noticeRow(first.body.id), firstRow, 'the first notice is unchanged');
  });

  await t.test('c — a closed citation answers 409 and stores no notice', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', closedBy: caller.id,
    });

    const res = await notify(caller.token, w.institutionId, id);
    assert.equal(res.status, 409);
    assert.equal(res.body.error, ALREADY_CLOSED);
    assert.equal((await noticesOf(id)).length, 0, 'no notice was stored');
    assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was recorded');
  });
});

test('R7 c — recording a notice writes CitationNoticeRecorded with the citation and the notice', async () => {
  const w = await newWorld();
  const caller = await w.user();
  const enr = await w.enrollment('A');
  const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });

  const res = await request('POST', `/api/citations/${id}/notices`, {
    token: caller.token, institutionId: w.institutionId,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));

  const events = await eventsOf(w.institutionId);
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.event_type, 'CitationNoticeRecorded');
  assert.equal(event.entity_type, 'citation');
  assert.equal(Number(event.entity_id), id);
  assert.equal(Number(event.actor_user_id), caller.id);
  assert.equal(event.payload.before, null);
  assert.deepEqual(Object.keys(event.payload.after).sort(), [
    'date', 'enrollmentId', 'id', 'noticeId', 'notifiedAt', 'notifiedByUserId',
  ]);
  assert.equal(event.payload.after.id, id, 'the id is the citation');
  assert.equal(event.payload.after.enrollmentId, enr.enrollmentId);
  assert.equal(event.payload.after.date, PAST_DATE);
  assert.equal(event.payload.after.noticeId, res.body.id);
  assert.equal(event.payload.after.notifiedByUserId, caller.id);
  assert.equal(new Date(event.payload.after.notifiedAt).getTime(), new Date(res.body.notifiedAt).getTime());
});

// ─────────────────────────────────────────────────────────────────────
// R5 — access
// ─────────────────────────────────────────────────────────────────────
test('R5 — a caller that may not change the citation is refused on all three routes', async (t) => {
  interface Route {
    name: string;
    method: string;
    url: (id: number | string) => string;
    body?: unknown;
  }
  const ROUTES: Route[] = [
    { name: 'close', method: 'PUT', url: (id) => `/api/citations/${id}/close`, body: { outcome: 'attended' } },
    { name: 'outcome', method: 'PUT', url: (id) => `/api/citations/${id}/outcome`, body: { outcome: 'no_show' } },
    { name: 'notices', method: 'POST', url: (id) => `/api/citations/${id}/notices` },
  ];

  // A citation in the state each route accepts for a caller who may change it.
  const readyCitation = async (w: World, enr: { enrollmentId: number; guardianId: number | null }, routeName: string): Promise<number> => {
    if (routeName === 'outcome') {
      return w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', outcome: 'attended' });
    }
    return w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });
  };

  await t.test('a — a role with read but not update answers 403', async () => {
    for (const route of ROUTES) {
      const w = await newWorld();
      const role = await createRole([{ resource: 'citaciones', canRead: true }]);
      const caller = await w.user({ role: role.name });
      const enr = await w.enrollment('A');
      const id = await readyCitation(w, enr, route.name);
      const before = await citationRow(id);

      const res = await request(route.method, route.url(id), { token: caller.token, institutionId: w.institutionId, body: route.body });
      assert.equal(res.status, 403, `${route.name}: ${JSON.stringify(res.body)}`);
      assert.deepEqual(await citationRow(id), before, `${route.name}: the citation is unchanged`);
      assert.equal((await eventsOf(w.institutionId)).length, 0, `${route.name}: no event was recorded`);
      assert.equal((await noticesOf(id)).length, 0, `${route.name}: no notice was stored`);
    }
  });

  await t.test('b — a caller limited to some courses only reaches its own course', async () => {
    for (const route of ROUTES) {
      const w = await newWorld();
      const caller = await w.user({ courses: ['A'] });
      const own = await w.enrollment('A');
      const other = await w.enrollment('B');
      const ownId = await readyCitation(w, own, route.name);
      const otherId = await readyCitation(w, other, route.name);
      const beforeOther = await citationRow(otherId);

      const refused = await request(route.method, route.url(otherId), {
        token: caller.token, institutionId: w.institutionId, body: route.body,
      });
      assert.equal(refused.status, 404, `${route.name}: ${JSON.stringify(refused.body)}`);
      assert.equal(refused.body.error, ENROLLMENT_NOT_FOUND);
      assert.deepEqual(await citationRow(otherId), beforeOther, `${route.name}: the other course is unchanged`);
      assert.equal((await eventsOf(w.institutionId)).length, 0, `${route.name}: no event was recorded`);

      const accepted = await request(route.method, route.url(ownId), {
        token: caller.token, institutionId: w.institutionId, body: route.body,
      });
      assert.equal(accepted.status, route.name === 'notices' ? 201 : 200, `${route.name}: ${JSON.stringify(accepted.body)}`);
      assert.equal((await eventsOf(w.institutionId)).length, 1, `${route.name}: one event was recorded`);
    }
  });

  await t.test('c — a citation of another institution or deleted answers 404', async () => {
    for (const route of ROUTES) {
      const w = await newWorld();
      const otherWorld = await newWorld();
      const caller = await w.user();
      const enr = await w.enrollment('A');
      const foreignEnr = await otherWorld.enrollment('A');
      const foreignId = await readyCitation(otherWorld, foreignEnr, route.name);
      const deletedId = route.name === 'outcome'
        ? await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', outcome: 'attended', deleted: true })
        : await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, deleted: true });

      for (const id of [foreignId, deletedId]) {
        const res = await request(route.method, route.url(id), { token: caller.token, institutionId: w.institutionId, body: route.body });
        assert.equal(res.status, 404, `${route.name}: ${JSON.stringify(res.body)}`);
        assert.equal(res.body.error, CITATION_NOT_FOUND);
      }
      assert.equal((await eventsOf(w.institutionId)).length, 0, `${route.name}: no event was recorded`);
      assert.equal((await eventsOf(otherWorld.institutionId)).length, 0, `${route.name}: no event in the other institution`);
      assert.equal((await noticesOf(foreignId)).length, 0);
      assert.equal((await noticesOf(deletedId)).length, 0);
    }
  });

  await t.test('d — a withdrawn enrollment answers 409', async () => {
    for (const route of ROUTES) {
      const w = await newWorld();
      const caller = await w.user();
      const enr = await w.enrollment('A');
      const id = await readyCitation(w, enr, route.name);
      await w.withdraw(enr.enrollmentId);
      const before = await citationRow(id);

      const res = await request(route.method, route.url(id), { token: caller.token, institutionId: w.institutionId, body: route.body });
      assert.equal(res.status, 409, `${route.name}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.error, WITHDRAWN);
      assert.deepEqual(await citationRow(id), before, `${route.name}: the citation is unchanged`);
      assert.equal((await eventsOf(w.institutionId)).length, 0, `${route.name}: no event was recorded`);
      assert.equal((await noticesOf(id)).length, 0, `${route.name}: no notice was stored`);
    }
  });

  await t.test('e — a non-numeric id answers 400', async () => {
    for (const route of ROUTES) {
      const w = await newWorld();
      const caller = await w.user();
      const enr = await w.enrollment('A');
      const id = await readyCitation(w, enr, route.name);
      const before = await citationRow(id);

      const res = await request(route.method, route.url('abc'), { token: caller.token, institutionId: w.institutionId, body: route.body });
      assert.equal(res.status, 400, `${route.name}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.error, ID_INVALID);
      assert.deepEqual(await citationRow(id), before, `${route.name}: the citation is unchanged`);
      assert.equal((await eventsOf(w.institutionId)).length, 0, `${route.name}: no event was recorded`);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R7 d — a failing event insert rolls the change back
// ─────────────────────────────────────────────────────────────────────
async function installFailingEventTrigger(institutionId: number): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_citout_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_citout_fail_event()`);
  await AppDataSource.query(
    `CREATE OR REPLACE FUNCTION test_citout_fail_event() RETURNS trigger AS $$
     BEGIN
       IF NEW.institution_id = ${institutionId} THEN
         RAISE EXCEPTION 'domain event insert failed';
       END IF;
       RETURN NEW;
     END;
     $$ LANGUAGE plpgsql`,
  );
  await AppDataSource.query(
    `CREATE TRIGGER trg_test_citout_fail_event
       BEFORE INSERT ON domain_events
       FOR EACH ROW EXECUTE FUNCTION test_citout_fail_event()`,
  );
}

async function removeFailingEventTrigger(): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_citout_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_citout_fail_event()`);
}

test('R7 d — a failing event insert rolls the correction and the notice back', async (t) => {
  await t.test('the correction of the outcome', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', outcome: 'attended', closedBy: caller.id,
    });
    await installFailingEventTrigger(w.institutionId);
    try {
      const res = await request('PUT', `/api/citations/${id}/outcome`, {
        token: caller.token, institutionId: w.institutionId, body: { outcome: 'no_show' },
      });
      assert.equal(res.status, 500, 'the failing insert surfaces as a server error');
      assert.equal((await citationRow(id)).outcome, 'attended', 'the outcome is unchanged');
      assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was stored');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the recording of a notice', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });
    await installFailingEventTrigger(w.institutionId);
    try {
      const res = await request('POST', `/api/citations/${id}/notices`, {
        token: caller.token, institutionId: w.institutionId,
      });
      assert.equal(res.status, 500, 'the failing insert surfaces as a server error');
      assert.equal((await noticesOf(id)).length, 0, 'no notice was stored');
      assert.equal((await eventsOf(w.institutionId)).length, 0, 'no event was stored');
    } finally {
      await removeFailingEventTrigger();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R6 — outcome and notices in the two lists and the agenda
// ─────────────────────────────────────────────────────────────────────
async function citationInThreeAnswers(
  token: string,
  w: World,
  enr: { enrollmentId: number; courseId: number },
  id: number,
): Promise<Array<{ name: string; citation: any }>> {
  const byCourse = await request('GET', `/api/citations?course_id=${enr.courseId}&academic_year_id=${w.year('active')}`, {
    token, institutionId: w.institutionId,
  });
  assert.equal(byCourse.status, 200, JSON.stringify(byCourse.body));
  const rosterRow = byCourse.body.find((r: any) => Number(r.enrollmentId) === enr.enrollmentId);
  assert.ok(rosterRow, 'the enrollment is in the list by course');

  const byEnrollment = await request('GET', `/api/citations?enrollment_id=${enr.enrollmentId}`, {
    token, institutionId: w.institutionId,
  });
  assert.equal(byEnrollment.status, 200, JSON.stringify(byEnrollment.body));

  const agenda = await request('GET', `/api/citations/agenda?date_from=${PAST_DATE}&date_to=${PAST_DATE}`, {
    token, institutionId: w.institutionId,
  });
  assert.equal(agenda.status, 200, JSON.stringify(agenda.body));

  const found = [
    { name: 'by course', citation: rosterRow.citations.find((c: any) => Number(c.id) === id) },
    { name: 'by enrollment', citation: byEnrollment.body.find((c: any) => Number(c.id) === id) },
    { name: 'agenda', citation: agenda.body.citations.find((c: any) => Number(c.id) === id) },
  ];
  for (const entry of found) assert.ok(entry.citation, `${entry.name}: the citation is in the answer`);
  return found;
}

test('R6 — outcome and notices in the two lists and the agenda', async (t) => {
  await t.test('a — five notices by different users, then closed as attended, newest first', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const middle = await w.user({ courses: ['A'] });
    const newest = await w.user({ courses: ['A'] });
    const oldest = await w.user({ courses: ['A'] });
    const tiedLow = await w.user({ courses: ['A'] });
    const tiedHigh = await w.user({ courses: ['A'] });
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: PAST_DATE });

    const oldestAt = new Date('2026-03-09T09:00:00Z');
    const middleAt = new Date('2026-03-09T10:00:00Z');
    const tiedAt = new Date('2026-03-09T10:30:00Z');
    const newestAt = new Date('2026-03-09T11:00:00Z');

    // Inserted middle, newest, oldest, then two sharing one instant, so the expected
    // answer matches neither the ascending nor the descending id order, and the two
    // that share an instant are told apart by the descending id only.
    const middleId = await w.notice(id, middle.id, middleAt);
    const newestId = await w.notice(id, newest.id, newestAt);
    const oldestId = await w.notice(id, oldest.id, oldestAt);
    const tiedLowId = await w.notice(id, tiedLow.id, tiedAt);
    const tiedHighId = await w.notice(id, tiedHigh.id, tiedAt);

    const expected = [
      { id: newestId, by: newest, at: newestAt },
      { id: tiedHighId, by: tiedHigh, at: tiedAt },
      { id: tiedLowId, by: tiedLow, at: tiedAt },
      { id: middleId, by: middle, at: middleAt },
      { id: oldestId, by: oldest, at: oldestAt },
    ];
    const expectedIds = expected.map((e) => e.id);
    assert.notDeepEqual(expectedIds, [...expectedIds].sort((a, b) => a - b), 'not the ascending id order');
    assert.notDeepEqual(expectedIds, [...expectedIds].sort((a, b) => b - a), 'not the descending id order');

    const closed = await request('PUT', `/api/citations/${id}/close`, {
      token: caller.token, institutionId: w.institutionId, body: { outcome: 'attended' },
    });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));

    for (const { name, citation } of await citationInThreeAnswers(caller.token, w, enr, id)) {
      assert.equal(citation.outcome, 'attended', name);
      assert.equal(citation.notices.length, expected.length, name);
      assert.deepEqual(
        citation.notices.map((n: any) => Number(n.id)),
        expectedIds,
        `${name}: newest first, and the tied pair by descending id`,
      );

      for (const [index, entry] of expected.entries()) {
        const notice = citation.notices[index];
        const label = `${name}: notice ${index}`;
        assert.deepEqual(Object.keys(notice).sort(), ['id', 'notifiedAt', 'notifiedByName', 'notifiedByUserId'], label);
        assert.equal(notice.notifiedByUserId, entry.by.id, label);
        assert.equal(notice.notifiedByName, `Test ${entry.by.username}`, label);
        assert.equal(new Date(notice.notifiedAt).getTime(), entry.at.getTime(), label);
      }
    }
  });

  await t.test('b — a pending citation never notified answers outcome null and notices []', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: PAST_DATE });

    for (const { name, citation } of await citationInThreeAnswers(caller.token, w, enr, id)) {
      assert.equal(citation.outcome, null, name);
      assert.deepEqual(citation.notices, [], name);
    }
  });

  await t.test('c — a notice by a user deleted afterwards keeps the id and the name', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const notifier = await w.user({ courses: ['A'] });
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: PAST_DATE });

    const posted = await request('POST', `/api/citations/${id}/notices`, {
      token: notifier.token, institutionId: w.institutionId,
    });
    assert.equal(posted.status, 201, JSON.stringify(posted.body));
    await AppDataSource.query(`UPDATE users SET deleted_at = NOW() WHERE id = $1`, [notifier.id]);

    for (const { name, citation } of await citationInThreeAnswers(caller.token, w, enr, id)) {
      assert.equal(citation.notices.length, 1, name);
      assert.equal(citation.notices[0].notifiedByUserId, notifier.id, name);
      assert.equal(citation.notices[0].notifiedByName, `Test ${notifier.username}`, name);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// P1 — editing and deleting stay as they are
// ─────────────────────────────────────────────────────────────────────
test('P1 — an accepted edit keeps the outcome and the notices, and deleting with notices answers 204', async () => {
  const w = await newWorld();
  const caller = await w.user({ courses: ['A'] });
  const notifier = await w.user({ courses: ['A'] });
  const enr = await w.enrollment('A');
  const reason = await w.reason();
  const id = await w.citation({
    enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: PAST_DATE,
    status: 'closed', outcome: 'attended', closedBy: caller.id,
  });
  const noticeA = await w.notice(id, notifier.id);
  const noticeB = await w.notice(id, caller.id);

  const edit = await request('PUT', `/api/citations/${id}`, {
    token: caller.token,
    institutionId: w.institutionId,
    body: { observations: 'Otro', reasonIds: [reason] },
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));

  const row = await citationRow(id);
  assert.equal(row.outcome, 'attended', 'the outcome is kept');
  assert.equal(row.observations, 'Otro', 'the edit was stored');
  assert.deepEqual(await reasonIdsOf(id), [reason]);
  assert.deepEqual((await noticesOf(id)).map((r: any) => Number(r.id)), [noticeA, noticeB], 'the notices are kept');

  const del = await request('DELETE', `/api/citations/${id}`, {
    token: caller.token, institutionId: w.institutionId,
  });
  assert.equal(del.status, 204, JSON.stringify(del.body));
  assert.notEqual((await citationRow(id)).deletedAt, null, 'the citation is deleted');
});

// ─────────────────────────────────────────────────────────────────────
// R9 — outcome in the student history
// ─────────────────────────────────────────────────────────────────────
test('R9 — the student history carries the outcome and not the notices', async (t) => {
  const setup = async () => {
    const w = await newWorld();
    const caller = await w.user();
    const notifier = await w.user();
    const enr = await w.enrollment('A');
    const attendedId = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: '2026-03-08',
      status: 'closed', outcome: 'attended', closedBy: caller.id,
    });
    const noOutcomeId = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: '2026-03-09',
      status: 'closed', closedBy: caller.id,
    });
    const pendingId = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: '2026-03-10' });
    await w.notice(attendedId, notifier.id);
    return { w, caller, enr, attendedId, noOutcomeId, pendingId };
  };

  await t.test('a — the summary carries the outcome and no notices', async () => {
    const { w, caller, enr, attendedId, noOutcomeId, pendingId } = await setup();
    const res = await request('GET', `/api/student-history/${enr.enrollmentId}/summary`, {
      token: caller.token, institutionId: w.institutionId,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.citations.total, 3);

    const byId = new Map<number, any>(res.body.citations.items.map((item: any) => [Number(item.id), item]));
    assert.equal(byId.get(attendedId).outcome, 'attended');
    assert.equal(byId.get(noOutcomeId).outcome, null);
    assert.equal(byId.get(pendingId).outcome, null);
    for (const item of res.body.citations.items) {
      assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'date', 'id', 'outcome', 'reasons', 'status', 'time']);
      assert.equal('notices' in item, false, 'the summary has no notices');
    }
  });

  await t.test('b — the timeline carries the outcome only in the citation events, with the description unchanged', async () => {
    const { w, caller, enr } = await setup();
    const res = await request('GET', `/api/student-history/${enr.enrollmentId}/timeline`, {
      token: caller.token, institutionId: w.institutionId,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const citationEvents = res.body.filter((event: any) => event.type === 'citation');
    assert.equal(citationEvents.length, 3);
    const byDate = new Map<string, any>(citationEvents.map((event: any) => [event.occurredAt, event]));
    assert.equal(byDate.get('2026-03-08').outcome, 'attended');
    assert.equal(byDate.get('2026-03-09').outcome, null);
    assert.equal(byDate.get('2026-03-10').outcome, null);

    const monthLabel = (dateStr: string) =>
      new Date(dateStr + 'T00:00:00').toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric' });
    for (const date of ['2026-03-08', '2026-03-09', '2026-03-10']) {
      assert.equal(
        byDate.get(date).description,
        `Citación al representante el ${monthLabel(date)} a las ${TIME}`,
        'the description stays as it was',
      );
    }

    const others = res.body.filter((event: any) => event.type !== 'citation');
    assert.ok(others.length > 0, 'the other events are present');
    for (const event of others) {
      assert.equal('outcome' in event, false, `${event.type} has no outcome`);
    }
  });
});

// ── end ──
