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
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_FILE = '43_citation_agenda_slot.sql';

const TEST_INST_PREFIX = '__test_citagenda_inst_';
const TEST_ROLE_PREFIX = '__test_citagenda_role_';
const TEST_USER_PREFIX = 'testuser_citagenda_';

const DATE = '2026-03-05';
const OTHER_DATE = '2026-03-06';
const TIME = '07:00';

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

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

async function cleanup(): Promise<void> {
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

async function createRole(perms: Array<{ resource: string; canRead?: boolean; canCreate?: boolean; canUpdate?: boolean; canDelete?: boolean }>): Promise<{ id: number; name: string }> {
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
        [`${uniq('__test_citagenda_course_')}${key}`, this.institutionId],
      );
    }
    return this.courses[key];
  }

  async guardian(name?: string): Promise<number> {
    return insertRow(
      `INSERT INTO guardians (name, institution_id, phone, is_active) VALUES ($1, $2, '0990000000', true) RETURNING id`,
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
    reasonIds?: number[];
  }): Promise<number> {
    const id = await insertRow(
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
    for (const reasonId of opts.reasonIds ?? []) {
      await AppDataSource.query(
        `INSERT INTO citation_citation_reasons (citation_id, citation_reason_id) VALUES ($1, $2)`,
        [id, reasonId],
      );
    }
    return id;
  }

  async user(opts: {
    role?: string;
    courses?: string[];
    year?: 'active' | 'other';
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
    return { id, token, username };
  }

  async withdraw(
    enrollmentId: number,
    opts: { date?: string; visibility?: string } = {},
  ): Promise<void> {
    const reasonId = await insertRow(
      `INSERT INTO withdrawal_reasons (institution_id, name) VALUES ($1, $2) RETURNING id`,
      [this.institutionId, uniq('Motivo retiro ')],
    );
    await AppDataSource.query(
      `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date, stats_visibility)
       VALUES ($1, $2, $3, $4, $5)`,
      [this.institutionId, enrollmentId, reasonId, opts.date ?? '2026-01-15', opts.visibility ?? 'whole_year'],
    );
  }
}

async function newWorld(opts: { activeYear?: boolean } = {}): Promise<World> {
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniq(TEST_INST_PREFIX)],
  );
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

async function agenda(
  token: string,
  institutionId: number | null,
  query: string,
): Promise<{ status: number; body: any }> {
  return request('GET', `/api/citations/agenda?${query}`, { token, institutionId });
}

before(async () => {
  await AppDataSource.initialize();
  await AppDataSource.query(fs.readFileSync(migrationPath(MIGRATION_FILE), 'utf8'));

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/citations', citationRouter);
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
// R12 — a valid agenda request
// ─────────────────────────────────────────────────────────────────────
test('R12 — the agenda request is validated and permitted', async (t) => {
  const range = `date_from=${DATE}&date_to=${OTHER_DATE}`;

  await t.test('a — a missing or empty date is refused', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const cases: Array<[string, string]> = [
      [`date_to=${OTHER_DATE}`, 'date_from es obligatorio'],
      [`date_from=${DATE}`, 'date_to es obligatorio'],
      [`date_from=&date_to=${OTHER_DATE}`, 'date_from es obligatorio'],
      [`date_from=${DATE}&date_to=`, 'date_to es obligatorio'],
    ];
    for (const [query, message] of cases) {
      const res = await agenda(caller.token, w.institutionId, query);
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.equal(res.body.error, message, query);
    }
  });

  await t.test('b — a date that is not a calendar day is refused', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const cases: Array<[string, string]> = [
      [`date_from=2026-02-30&date_to=${OTHER_DATE}`, 'date_from debe tener formato YYYY-MM-DD'],
      [`date_from=02/03/2026&date_to=${OTHER_DATE}`, 'date_from debe tener formato YYYY-MM-DD'],
      [`date_from=${DATE}&date_to=2026-02-30`, 'date_to debe tener formato YYYY-MM-DD'],
      [`date_from=${DATE}&date_to=02/03/2026`, 'date_to debe tener formato YYYY-MM-DD'],
    ];
    for (const [query, message] of cases) {
      const res = await agenda(caller.token, w.institutionId, query);
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.equal(res.body.error, message, query);
    }
  });

  await t.test('c — date_from after date_to is refused', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const res = await agenda(caller.token, w.institutionId, `date_from=${OTHER_DATE}&date_to=${DATE}`);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, 'date_from debe ser anterior o igual a date_to');
  });

  await t.test('d — 32 days is refused', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const res = await agenda(caller.token, w.institutionId, 'date_from=2026-03-01&date_to=2026-04-01');
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, 'El rango de consulta no puede superar 31 días');
  });

  await t.test('e — 31 days and a single day are accepted', async () => {
    const w = await newWorld();
    const caller = await w.user();
    for (const query of ['date_from=2026-03-01&date_to=2026-03-31', `date_from=${DATE}&date_to=${DATE}`]) {
      const res = await agenda(caller.token, w.institutionId, query);
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
  });

  await t.test('f — an enrollment id that is not a positive integer is refused', async () => {
    const w = await newWorld();
    const caller = await w.user();
    for (const value of ['0', 'abc']) {
      const res = await agenda(caller.token, w.institutionId, `${range}&enrollment_id=${value}`);
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.equal(res.body.error, 'enrollment_id debe ser un entero positivo');
    }
  });

  await t.test('g — a role without citaciones read gets 403', async () => {
    const w = await newWorld();
    const role = await createRole([{ resource: 'citaciones', canCreate: true }]);
    const caller = await w.user({ role: role.name });
    const res = await agenda(caller.token, w.institutionId, range);
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  await t.test('h — a superadmin with no institution selected gets 400', async () => {
    const w = await newWorld();
    const caller = await w.user({ role: 'superadmin', institutionId: null });
    const res = await agenda(caller.token, null, range);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Selecciona una institución');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R10 — the agenda of a date range
// ─────────────────────────────────────────────────────────────────────
const RANGE = `date_from=${DATE}&date_to=${OTHER_DATE}`;

async function citeAt(
  token: string,
  institutionId: number,
  enrollmentId: number,
  reasonIds: number[],
  time: string,
): Promise<{ status: number; body: any }> {
  return request('POST', '/api/citations', {
    token,
    institutionId,
    body: { enrollmentId, reasonIds, date: DATE, time },
  });
}

test('R10 — the agenda lists the citations of the courses the caller can access', async (t) => {
  await t.test('a — a caller scoped to A and B sees A and B, whoever created them', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A', 'B'] });
    const other = await w.user();
    const inA = await w.enrollment('A');
    const inB = await w.enrollment('B');
    const inC = await w.enrollment('C');
    const a = await w.citation({ enrollmentId: inA.enrollmentId, guardianId: inA.guardianId, createdBy: caller.id });
    const b = await w.citation({ enrollmentId: inB.enrollmentId, guardianId: inB.guardianId, createdBy: other.id });
    await w.citation({ enrollmentId: inC.enrollmentId, guardianId: inC.guardianId, createdBy: other.id });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.citations.map((c: any) => Number(c.id)), [a, b]);
  });

  await t.test('b — a caller who sees every course sees the institution and nothing else', async () => {
    const w = await newWorld();
    const elsewhere = await newWorld();
    const caller = await w.user();
    const inA = await w.enrollment('A');
    const inB = await w.enrollment('B');
    const a = await w.citation({ enrollmentId: inA.enrollmentId, guardianId: inA.guardianId });
    const b = await w.citation({ enrollmentId: inB.enrollmentId, guardianId: inB.guardianId });
    const foreign = await elsewhere.enrollment('A');
    await elsewhere.citation({ enrollmentId: foreign.enrollmentId, guardianId: foreign.guardianId });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.deepEqual(res.body.citations.map((c: any) => Number(c.id)), [a, b]);
  });

  await t.test('c — every entry carries the fields of the listing', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const enrollment = await w.enrollment('A');
    await w.citation({ enrollmentId: enrollment.enrollmentId, guardianId: enrollment.guardianId, createdBy: caller.id });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.deepEqual(Object.keys(res.body.citations[0]).sort(), [
      'academicYearId', 'academicYearName', 'attachments', 'blocks', 'closedAt', 'closedByUserId', 'courseId',
      'courseName', 'createdAt', 'createdByUserId', 'date', 'enrollmentId', 'guardianId', 'guardianName',
      'guardianPhone', 'id', 'notices', 'observations', 'outcome', 'reasons', 'rescheduledFrom', 'rescheduledTo',
      'severity', 'status', 'studentName', 'time', 'whatsappLink',
    ]);
    assert.equal(res.body.slotMinutes, 30);
  });

  await t.test('d — the reasons are most severe first and then by name, deleted ones included', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const enrollment = await w.enrollment('A');
    const low = await w.reason('low', 'Zeta');
    const high = await w.reason('high', 'Alfa');
    const medium = await w.reason('medium', 'Beta');
    const otherHigh = await w.reason('high', 'Omega');
    await w.citation({ enrollmentId: enrollment.enrollmentId, guardianId: enrollment.guardianId, reasonIds: [low, high, medium, otherHigh] });
    await AppDataSource.query(`UPDATE citation_reasons SET deleted_at = NOW() WHERE id = $1`, [low]);

    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.deepEqual(res.body.citations[0].reasons, [
      { id: high, name: 'Alfa', severity: 'high' },
      { id: otherHigh, name: 'Omega', severity: 'high' },
      { id: medium, name: 'Beta', severity: 'medium' },
      { id: low, name: 'Zeta', severity: 'low' },
    ]);
  });

  await t.test('e — the severity is the highest of its reasons, null without reasons', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const withReasons = await w.enrollment('A');
    const without = await w.enrollment('A');
    const low = await w.reason('low');
    const high = await w.reason('high');
    const withId = await w.citation({ enrollmentId: withReasons.enrollmentId, guardianId: withReasons.guardianId, reasonIds: [low, high] });
    const withoutId = await w.citation({ enrollmentId: without.enrollmentId, guardianId: without.guardianId });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    const byId = new Map<number, any>(res.body.citations.map((c: any) => [Number(c.id), c]));
    assert.equal(byId.get(withId).severity, 'high');
    assert.equal(byId.get(withoutId).severity, null);
    assert.deepEqual(byId.get(withoutId).reasons, []);
  });

  await t.test('f — the attachments carry the fields of the listing and their url', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const enrollment = await w.enrollment('A');
    const citationId = await w.citation({ enrollmentId: enrollment.enrollmentId, guardianId: enrollment.guardianId });
    await AppDataSource.query(
      `INSERT INTO citation_attachments (citation_id, file_name, original_name, mime_type)
       VALUES ($1, 'uno.pdf', 'Informe.pdf', 'application/pdf')`,
      [citationId],
    );

    const res = await agenda(caller.token, w.institutionId, RANGE);
    const [attachment] = res.body.citations[0].attachments;
    assert.deepEqual(Object.keys(attachment).sort(), ['createdAt', 'fileName', 'id', 'mimeType', 'originalName', 'url']);
    assert.equal(attachment.fileName, 'uno.pdf');
    assert.equal(attachment.originalName, 'Informe.pdf');
    assert.equal(attachment.mimeType, 'application/pdf');
    assert.equal(attachment.url, '/api/uploads/citaciones/uno.pdf');
  });

  await t.test('g — pending and closed are listed, deleted ones never', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const one = await w.enrollment('A');
    const two = await w.enrollment('A');
    const three = await w.enrollment('A');
    const pending = await w.citation({ enrollmentId: one.enrollmentId, guardianId: one.guardianId });
    const closed = await w.citation({ enrollmentId: two.enrollmentId, guardianId: two.guardianId, status: 'closed' });
    await w.citation({ enrollmentId: three.enrollmentId, guardianId: three.guardianId, deleted: true });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    const byId = new Map<number, any>(res.body.citations.map((c: any) => [Number(c.id), c]));
    assert.deepEqual([...byId.keys()].sort(), [pending, closed].sort());
    assert.equal(byId.get(pending).status, 'pending');
    assert.equal(byId.get(closed).status, 'closed');
  });

  await t.test('h — a withdrawn student is listed only inside its visibility window, without blocking', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const visible = await w.enrollment('A');
    const hidden = await w.enrollment('A');
    await w.withdraw(visible.enrollmentId, { date: '2026-03-01', visibility: 'until_withdrawal' });
    await w.withdraw(hidden.enrollmentId, { date: '2026-03-01', visibility: 'until_withdrawal' });
    const inside = await w.citation({ enrollmentId: visible.enrollmentId, guardianId: visible.guardianId, date: '2026-02-20' });
    await w.citation({ enrollmentId: hidden.enrollmentId, guardianId: hidden.guardianId, date: DATE });

    const res = await agenda(caller.token, w.institutionId, `date_from=2026-02-20&date_to=${OTHER_DATE}`);
    const listed = res.body.citations.map((c: any) => Number(c.id));
    assert.deepEqual(listed, [inside]);
    assert.equal(res.body.citations[0].blocks, false);
  });

  await t.test('i — blocks matches a real attempt to cite another guardian at that hour', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const other = await w.user();
    const reasonIds = [await w.reason()];
    const own = await w.enrollment('A');
    const someone = await w.enrollment('A');
    const closed = await w.enrollment('A');
    const fresh = await w.enrollment('A');
    const ownId = await w.citation({ enrollmentId: own.enrollmentId, guardianId: own.guardianId, time: '07:00', createdBy: caller.id });
    const someoneId = await w.citation({ enrollmentId: someone.enrollmentId, guardianId: someone.guardianId, time: '09:00', createdBy: other.id });
    const closedId = await w.citation({ enrollmentId: closed.enrollmentId, guardianId: closed.guardianId, time: '11:00', status: 'closed', createdBy: caller.id });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    const byId = new Map<number, any>(res.body.citations.map((c: any) => [Number(c.id), c]));
    assert.equal(byId.get(ownId).blocks, true);
    assert.equal(byId.get(someoneId).blocks, true);
    assert.equal(byId.get(closedId).blocks, false);

    assert.equal((await citeAt(caller.token, w.institutionId, fresh.enrollmentId, reasonIds, '07:00')).status, 409);
    assert.equal((await citeAt(caller.token, w.institutionId, fresh.enrollmentId, reasonIds, '09:00')).status, 409);
    assert.equal((await citeAt(caller.token, w.institutionId, fresh.enrollmentId, reasonIds, '11:00')).status, 201);
  });

  await t.test('i — a caller who sees every course is blocked only by what they created', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const other = await w.user();
    const reasonIds = [await w.reason()];
    const own = await w.enrollment('A');
    const someone = await w.enrollment('A');
    const fresh = await w.enrollment('A');
    const ownId = await w.citation({ enrollmentId: own.enrollmentId, guardianId: own.guardianId, time: '07:00', createdBy: caller.id });
    const someoneId = await w.citation({ enrollmentId: someone.enrollmentId, guardianId: someone.guardianId, time: '09:00', createdBy: other.id });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    const byId = new Map<number, any>(res.body.citations.map((c: any) => [Number(c.id), c]));
    assert.equal(byId.get(ownId).blocks, true);
    assert.equal(byId.get(someoneId).blocks, false);

    assert.equal((await citeAt(caller.token, w.institutionId, fresh.enrollmentId, reasonIds, '07:00')).status, 409);
    assert.equal((await citeAt(caller.token, w.institutionId, fresh.enrollmentId, reasonIds, '09:00')).status, 201);
  });

  await t.test('j — an enrollment of a non-active year is not listed', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const active = await w.enrollment('A');
    const old = await w.enrollment('A', { year: 'other' });
    const listedId = await w.citation({ enrollmentId: active.enrollmentId, guardianId: active.guardianId });
    await w.citation({ enrollmentId: old.enrollmentId, guardianId: old.guardianId });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.deepEqual(res.body.citations.map((c: any) => Number(c.id)), [listedId]);
  });

  await t.test('k — a citation created in a course no longer accessible is not listed', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['B'] });
    const lost = await w.enrollment('A');
    await w.citation({ enrollmentId: lost.enrollmentId, guardianId: lost.guardianId, createdBy: caller.id });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.deepEqual(res.body.citations, []);
  });

  await t.test('l — the guardian recorded on the citation is the one shown', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const enrollment = await w.enrollment('A');
    await w.citation({ enrollmentId: enrollment.enrollmentId, guardianId: enrollment.guardianId });
    const replacement = await w.guardian('NUEVO TUTOR');
    await AppDataSource.query(`UPDATE enrollments SET guardian_id = $2 WHERE id = $1`, [enrollment.enrollmentId, replacement]);

    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.equal(Number(res.body.citations[0].guardianId), Number(enrollment.guardianId));
    assert.notEqual(Number(res.body.citations[0].guardianId), replacement);
  });

  await t.test('m — nothing in the range', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const enrollment = await w.enrollment('A');
    await w.citation({ enrollmentId: enrollment.enrollmentId, guardianId: enrollment.guardianId, date: '2026-05-05' });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.citations, []);
  });

  await t.test('n — an institution without an active year', async () => {
    const w = await newWorld({ activeYear: false });
    const caller = await w.user();
    const enrollment = await w.enrollment('A');
    await w.citation({ enrollmentId: enrollment.enrollmentId, guardianId: enrollment.guardianId });

    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.citations, []);
  });

  await t.test('o — the three lists come out by date and time when the rows were inserted out of order', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const inspector = await w.user({ courses: ['A', 'B'] });
    const chosen = await w.enrollment('A');
    const one = await w.enrollment('A', { guardianId: chosen.guardianId });
    const two = await w.enrollment('A', { guardianId: chosen.guardianId });
    const three = await w.enrollment('A', { guardianId: chosen.guardianId });
    const four = await w.enrollment('A', { guardianId: chosen.guardianId });

    // The last one of the expected order is inserted first.
    const fourth = await w.citation({ enrollmentId: four.enrollmentId, guardianId: chosen.guardianId, date: OTHER_DATE, time: '09:00', createdBy: inspector.id });
    const second = await w.citation({ enrollmentId: two.enrollmentId, guardianId: chosen.guardianId, date: DATE, time: '09:00', createdBy: inspector.id });
    const third = await w.citation({ enrollmentId: three.enrollmentId, guardianId: chosen.guardianId, date: OTHER_DATE, time: '07:00', createdBy: inspector.id });
    const first = await w.citation({ enrollmentId: one.enrollmentId, guardianId: chosen.guardianId, date: DATE, time: '07:00', createdBy: inspector.id });

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.citations.map((c: any) => Number(c.id)), [first, second, third, fourth]);
    const busy = [
      { date: DATE, time: '07:00:00', citationId: first },
      { date: DATE, time: '09:00:00', citationId: second },
      { date: OTHER_DATE, time: '07:00:00', citationId: third },
      { date: OTHER_DATE, time: '09:00:00', citationId: fourth },
    ];
    assert.deepEqual(res.body.guardianBusy, busy);
    assert.deepEqual(res.body.inspectorBusy, busy);
  });

  await t.test('p — a citation on date_to appears in the three lists', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const inspector = await w.user({ courses: ['A', 'B'] });
    const chosen = await w.enrollment('A');
    const own = await w.enrollment('A', { guardianId: chosen.guardianId });
    const onEnd = await w.citation({ enrollmentId: own.enrollmentId, guardianId: chosen.guardianId, date: OTHER_DATE, time: '07:00', createdBy: inspector.id });

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.citations.map((c: any) => Number(c.id)), [onEnd]);
    const busy = [{ date: OTHER_DATE, time: '07:00:00', citationId: onEnd }];
    assert.deepEqual(res.body.guardianBusy, busy);
    assert.deepEqual(res.body.inspectorBusy, busy);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R11 — busy hours of the chosen student's guardian
// ─────────────────────────────────────────────────────────────────────
async function courseName(courseId: number): Promise<string> {
  const [row] = await AppDataSource.query(`SELECT name FROM courses WHERE id = $1`, [courseId]);
  return row.name;
}

test('R11 — the agenda answers the busy hours of the guardian of the chosen enrollment', async (t) => {
  await t.test('a — a citation in an accessible course and one in another course', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const chosen = await w.enrollment('A');
    const inA = await w.enrollment('A', { guardianId: chosen.guardianId });
    const inB = await w.enrollment('B', { guardianId: chosen.guardianId });
    const a = await w.citation({ enrollmentId: inA.enrollmentId, guardianId: chosen.guardianId });
    await w.citation({ enrollmentId: inB.enrollmentId, guardianId: chosen.guardianId, time: '09:00' });

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.guardianBusy, [
      { date: DATE, time: '07:00:00', citationId: a },
      { date: DATE, time: '09:00:00', citationId: null },
    ]);
  });

  await t.test('b — nothing of the other course appears in the answer', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const chosen = await w.enrollment('A');
    const inB = await w.enrollment('B', { guardianId: chosen.guardianId, studentName: 'ESTUDIANTE OCULTO' });
    const hiddenReason = await w.reason('high', 'MOTIVO OCULTO');
    await w.citation({
      enrollmentId: inB.enrollmentId,
      guardianId: chosen.guardianId,
      time: '09:00',
      observations: 'OBSERVACION OCULTA',
      reasonIds: [hiddenReason],
    });
    const hiddenCourse = await courseName(inB.courseId);

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    const serialized = JSON.stringify(res.body);
    for (const secret of ['ESTUDIANTE OCULTO', 'MOTIVO OCULTO', 'OBSERVACION OCULTA', hiddenCourse]) {
      assert.equal(serialized.includes(secret), false, `${secret} must not appear`);
    }
  });

  await t.test('c — a closed, deleted or withdrawn citation is not included', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const chosen = await w.enrollment('A');
    const closed = await w.enrollment('A', { guardianId: chosen.guardianId });
    const deleted = await w.enrollment('A', { guardianId: chosen.guardianId });
    const withdrawn = await w.enrollment('A', { guardianId: chosen.guardianId });
    await w.citation({ enrollmentId: closed.enrollmentId, guardianId: chosen.guardianId, time: '07:00', status: 'closed' });
    await w.citation({ enrollmentId: deleted.enrollmentId, guardianId: chosen.guardianId, time: '08:00', deleted: true });
    await w.citation({ enrollmentId: withdrawn.enrollmentId, guardianId: chosen.guardianId, time: '09:00' });
    await w.withdraw(withdrawn.enrollmentId);

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    assert.deepEqual(res.body.guardianBusy, []);
  });

  await t.test('d — an enrollment without a guardian, or a guardian with nothing pending', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const without = await w.enrollment('A', { guardianId: null });
    const idle = await w.enrollment('A');

    const first = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${without.enrollmentId}`);
    assert.deepEqual(first.body.guardianBusy, []);
    const second = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${idle.enrollmentId}`);
    assert.deepEqual(second.body.guardianBusy, []);
  });

  await t.test('e — without enrollment_id the field is null', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.equal(res.body.guardianBusy, null);
  });

  await t.test('f — an enrollment outside the caller\'s reach is a 404', async () => {
    const w = await newWorld();
    const elsewhere = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const hidden = await w.enrollment('B');
    const foreign = await elsewhere.enrollment('A');

    for (const enrollmentId of [hidden.enrollmentId, foreign.enrollmentId, 99999999]) {
      const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${enrollmentId}`);
      assert.equal(res.status, 404, JSON.stringify(res.body));
      assert.equal(res.body.error, 'Matrícula no encontrada');
    }
  });

  await t.test('g — a citation of a non-active year is included with its id', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const chosen = await w.enrollment('A');
    const old = await w.enrollment('A', { guardianId: chosen.guardianId, year: 'other' });
    const oldId = await w.citation({ enrollmentId: old.enrollmentId, guardianId: chosen.guardianId });

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    assert.deepEqual(res.body.guardianBusy, [{ date: DATE, time: '07:00:00', citationId: oldId }]);
    assert.deepEqual(res.body.citations, [], 'the agenda does not list it');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R14 — busy hours of the other inspectors of the chosen student's course
// ─────────────────────────────────────────────────────────────────────
test('R14 — the agenda answers the busy hours of the other inspectors of the course', async (t) => {
  await t.test('a — a citation in a course of the caller and one in another course', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const inspector = await w.user({ courses: ['A', 'B'] });
    const reasonIds = [await w.reason()];
    const chosen = await w.enrollment('A');
    const fresh = await w.enrollment('A');
    const inA = await w.enrollment('A');
    const inB = await w.enrollment('B');
    const a = await w.citation({ enrollmentId: inA.enrollmentId, guardianId: inA.guardianId, createdBy: inspector.id });
    await w.citation({ enrollmentId: inB.enrollmentId, guardianId: inB.guardianId, time: '09:00', createdBy: inspector.id });

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    assert.deepEqual(res.body.inspectorBusy, [
      { date: DATE, time: '07:00:00', citationId: a },
      { date: DATE, time: '09:00:00', citationId: null },
    ]);

    // The hours the field marks are the ones a real attempt is refused at.
    assert.equal((await citeAt(caller.token, w.institutionId, fresh.enrollmentId, reasonIds, '07:00')).status, 409);
    assert.equal((await citeAt(caller.token, w.institutionId, fresh.enrollmentId, reasonIds, '09:00')).status, 409);
    assert.equal((await citeAt(caller.token, w.institutionId, fresh.enrollmentId, reasonIds, '11:00')).status, 201);
  });

  await t.test('b — nothing of the other course nor the inspector appears in the answer', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const inspector = await w.user({ courses: ['A', 'B'] });
    const chosen = await w.enrollment('A');
    const inB = await w.enrollment('B', { studentName: 'ESTUDIANTE OCULTO' });
    const hiddenGuardian = await w.guardian('TUTOR OCULTO');
    const hiddenReason = await w.reason('high', 'MOTIVO OCULTO');
    await w.citation({
      enrollmentId: inB.enrollmentId,
      guardianId: hiddenGuardian,
      time: '09:00',
      createdBy: inspector.id,
      observations: 'OBSERVACION OCULTA',
      reasonIds: [hiddenReason],
    });
    const hiddenCourse = await courseName(inB.courseId);

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    const serialized = JSON.stringify(res.body);
    const secrets = ['ESTUDIANTE OCULTO', 'TUTOR OCULTO', 'MOTIVO OCULTO', 'OBSERVACION OCULTA', hiddenCourse, inspector.username];
    for (const secret of secrets) {
      assert.equal(serialized.includes(secret), false, `${secret} must not appear`);
    }
  });

  await t.test('c — a citation shared by two other inspectors appears once', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const first = await w.user({ courses: ['A', 'B'] });
    await w.user({ courses: ['A', 'B'] });
    const chosen = await w.enrollment('A');
    const inA = await w.enrollment('A');
    const a = await w.citation({ enrollmentId: inA.enrollmentId, guardianId: inA.guardianId, createdBy: first.id });

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    assert.deepEqual(res.body.inspectorBusy, [{ date: DATE, time: '07:00:00', citationId: a }]);
  });

  await t.test('d — no other inspector in the course, or none busy', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const chosen = await w.enrollment('A');
    const other = await w.enrollment('A');
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, createdBy: caller.id });

    const res = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    assert.deepEqual(res.body.inspectorBusy, []);
  });

  await t.test('e — an enrollment of a non-active year, or an institution without one', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const inspector = await w.user({ courses: ['A', 'B'] });
    const old = await w.enrollment('A', { year: 'other' });
    const inA = await w.enrollment('A');
    await w.citation({ enrollmentId: inA.enrollmentId, guardianId: inA.guardianId, createdBy: inspector.id });

    const first = await agenda(caller.token, w.institutionId, `${RANGE}&enrollment_id=${old.enrollmentId}`);
    assert.deepEqual(first.body.inspectorBusy, []);

    const without = await newWorld({ activeYear: false });
    const otherCaller = await without.user();
    const chosen = await without.enrollment('A');
    const second = await agenda(otherCaller.token, without.institutionId, `${RANGE}&enrollment_id=${chosen.enrollmentId}`);
    assert.deepEqual(second.body.inspectorBusy, []);
  });

  await t.test('f — without enrollment_id the field is null', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const res = await agenda(caller.token, w.institutionId, RANGE);
    assert.equal(res.body.inspectorBusy, null);
  });
});

// ─────────────────────────────────────────────────────────────────────
// P1 — the existing listings stay the same
// ─────────────────────────────────────────────────────────────────────
test('P1 — the listings by course and by enrollment keep their filters, fields and order', async (t) => {
  const LISTING_FIELDS = [
    'attachments', 'closedAt', 'closedByUserId', 'createdAt', 'createdByUserId', 'date', 'guardianId',
    'id', 'notices', 'observations', 'outcome', 'reasonIds', 'rescheduledFrom', 'rescheduledTo', 'status', 'time',
  ];

  await t.test('a — by course and academic year', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A', 'B'] });
    const inA = await w.enrollment('A');
    const other = await w.enrollment('B');
    const old = await w.enrollment('A', { year: 'other' });
    const reasonIds = [await w.reason()];
    const first = await w.citation({ enrollmentId: inA.enrollmentId, guardianId: inA.guardianId, date: '2026-03-01', reasonIds });
    const second = await w.citation({ enrollmentId: inA.enrollmentId, guardianId: inA.guardianId, date: '2026-03-04', reasonIds });
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId });
    await w.citation({ enrollmentId: old.enrollmentId, guardianId: old.guardianId });

    const res = await request('GET', `/api/citations?course_id=${await w.course('A')}&academic_year_id=${w.year('active')}`, {
      token: caller.token,
      institutionId: w.institutionId,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.length, 1, 'only the enrollment of that course and year');
    assert.equal(Number(res.body[0].enrollmentId), inA.enrollmentId);
    assert.deepEqual(res.body[0].citations.map((c: any) => Number(c.id)), [second, first], 'newest date first');
    assert.deepEqual(Object.keys(res.body[0].citations[0]).sort(), LISTING_FIELDS);
    assert.deepEqual(res.body[0].citations[0].reasonIds, reasonIds);
  });

  await t.test('b — by enrollment, with and without the status filter', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const inA = await w.enrollment('A');
    const other = await w.enrollment('A');
    const reasonIds = [await w.reason()];
    const first = await w.citation({ enrollmentId: inA.enrollmentId, guardianId: inA.guardianId, date: '2026-03-01', reasonIds });
    const second = await w.citation({ enrollmentId: inA.enrollmentId, guardianId: inA.guardianId, date: '2026-03-04', reasonIds, status: 'closed' });
    await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId });

    const all = await request('GET', `/api/citations?enrollment_id=${inA.enrollmentId}`, {
      token: caller.token,
      institutionId: w.institutionId,
    });
    assert.equal(all.status, 200, JSON.stringify(all.body));
    assert.deepEqual(all.body.map((c: any) => Number(c.id)), [second, first], 'newest date first');
    assert.deepEqual(Object.keys(all.body[0]).sort(), LISTING_FIELDS);

    const pending = await request('GET', `/api/citations?enrollment_id=${inA.enrollmentId}&status=pending`, {
      token: caller.token,
      institutionId: w.institutionId,
    });
    assert.deepEqual(pending.body.map((c: any) => Number(c.id)), [first]);
  });
});

// ── end of file ──



