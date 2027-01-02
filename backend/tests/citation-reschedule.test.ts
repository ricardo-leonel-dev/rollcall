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
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import { localDay } from '../src/services/domain-event.service';

const MIGRATION_FILE = '45_citation_reschedule.sql';

const TEST_INST_PREFIX = '__test_citresc_inst_';
const TEST_ROLE_PREFIX = '__test_citresc_role_';
const TEST_USER_PREFIX = 'testuser_citresc_';

const DATE = '2026-03-10';
const EARLIER_DATE = '2026-03-05';
const LATER_DATE = '2026-03-11';
const TIME = '07:00';
const RANGE = 'date_from=2026-03-01&date_to=2026-03-31';
const ATTACHMENTS_DIR = path.join(process.cwd(), 'uploads', 'citaciones');

const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
const DATE_REQUIRED = 'El campo date es obligatorio';
const TIME_REQUIRED = 'El campo time es obligatorio';
const DATE_FORMAT = 'El campo date debe tener formato YYYY-MM-DD';
const TIME_FORMAT = 'El campo time debe tener formato HH:MM';
const ID_INVALID = 'El id debe ser un entero positivo';
const CITATION_NOT_FOUND = 'Citación no encontrada';
const ENROLLMENT_NOT_FOUND = 'Matrícula no encontrada';
const WITHDRAWN = 'La matrícula está retirada';
const ALREADY_CLOSED = 'La citación ya está cerrada';
const SAME_MOMENT = 'La nueva fecha y hora son las mismas que ya tiene la citación';
const NO_GUARDIAN = 'Esta citación no tiene representante asignado y no puede reprogramarse';
const REPLACEMENT_STANDS = 'La citación se reprogramó: elimine la nueva citación para corregir su resultado';
const TOO_EARLY = 'No se puede registrar el resultado antes de la fecha de la citación';
const GUARDIAN_BUSY = 'Ya existe una citación pendiente para este representante en un horario cercano';
const AGENDA_BUSY = 'Tu agenda ya tiene una citación pendiente en un horario cercano';
const INSPECTOR_BUSY = 'Otro inspector de este curso ya tiene una citación pendiente en un horario cercano';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniq(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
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
  const inst = [`${TEST_INST_PREFIX}%`];

  // The files this file uploaded through the API: both citations of a
  // reschedule point at the same one, so the name is enough.
  const files = await AppDataSource.query(
    `SELECT att.file_name AS "fileName"
       FROM citation_attachments att
       JOIN citations c ON c.id = att.citation_id
      WHERE c.institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  for (const { fileName } of files) {
    fs.rmSync(path.join(ATTACHMENTS_DIR, fileName), { force: true });
  }

  // The audit table is append-only, so its rows only go away with the purge
  // flag set inside the very transaction that deletes them.
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events
        WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)
           OR actor_username LIKE $2`,
      [inst[0], `${TEST_USER_PREFIX}%`],
    );
  });

  const byInstitution = (table: string) =>
    AppDataSource.query(`DELETE FROM ${table} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  const byCitation = (table: string) =>
    AppDataSource.query(
      `DELETE FROM ${table} WHERE citation_id IN (SELECT id FROM citations WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`,
      inst,
    );

  await AppDataSource.query(
    `DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
  );
  await byCitation('citation_citation_reasons');
  await byCitation('citation_attachments');
  await byCitation('citation_notices');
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
        [`${uniq('__test_citresc_course_')}${key}`, this.institutionId],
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
    opts: { year?: 'active' | 'other'; guardianId?: number | null; studentName?: string; guardianName?: string } = {},
  ): Promise<{ enrollmentId: number; guardianId: number | null; courseId: number }> {
    const courseId = await this.course(courseKey);
    const studentId = await insertRow(
      `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
      [opts.studentName ?? uniq('ALUMNO '), this.institutionId],
    );
    const guardianId = opts.guardianId === undefined ? await this.guardian(opts.guardianName) : opts.guardianId;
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
    rescheduledFrom?: number | null;
    deleted?: boolean;
  }): Promise<number> {
    const status = opts.status ?? 'pending';
    const closedAt = opts.closedAt !== undefined ? opts.closedAt : (status === 'closed' ? new Date() : null);
    const id = await insertRow(
      `INSERT INTO citations (institution_id, enrollment_id, guardian_id, date, time, status, observations,
                              outcome, closed_at, closed_by_user_id, created_by_user_id, rescheduled_from_id,
                              is_active, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, $13) RETURNING id`,
      [
        this.institutionId,
        opts.enrollmentId,
        opts.guardianId ?? null,
        opts.date ?? DATE,
        opts.time ?? TIME,
        status,
        opts.observations ?? null,
        opts.outcome ?? null,
        closedAt,
        opts.closedBy ?? null,
        opts.createdBy ?? null,
        opts.rescheduledFrom ?? null,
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

  async attachment(citationId: number, fileName: string, originalName: string, mimeType: string): Promise<number> {
    return insertRow(
      `INSERT INTO citation_attachments (citation_id, file_name, original_name, mime_type)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [citationId, fileName, originalName, mimeType],
    );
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
    fullName?: string;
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
    if (opts.fullName !== undefined) await AppDataSource.query(`UPDATE users SET full_name = $2 WHERE id = $1`, [id, opts.fullName]);
    if (opts.active === false) await AppDataSource.query(`UPDATE users SET is_active = false WHERE id = $1`, [id]);
    if (opts.deleted) await AppDataSource.query(`UPDATE users SET deleted_at = NOW() WHERE id = $1`, [id]);
    return { id, token, username };
  }

  async withdraw(enrollmentId: number, date: string, visibility: 'until_withdrawal' | 'whole_year' = 'whole_year'): Promise<void> {
    const reasonId = await insertRow(
      `INSERT INTO withdrawal_reasons (institution_id, name) VALUES ($1, $2) RETURNING id`,
      [this.institutionId, uniq('Motivo retiro ')],
    );
    await AppDataSource.query(
      `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date, stats_visibility)
       VALUES ($1, $2, $3, $4, $5)`,
      [this.institutionId, enrollmentId, reasonId, date, visibility],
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

function reschedule(
  token: string,
  institutionId: number,
  id: number | string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  return request('POST', `/api/citations/${id}/reschedule`, { token, institutionId, body });
}

async function upload(
  token: string,
  institutionId: number,
  id: number,
  name: string,
): Promise<{ status: number; body: any }> {
  const form = new FormData();
  form.append('files', new Blob([Buffer.from('contenido')], { type: 'application/pdf' }), name);
  const res = await fetch(`${baseUrl}/api/citations/${id}/attachments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Institution-Id': String(institutionId) },
    body: form,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function citationRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, date::text AS date, time::text AS time, status, observations, outcome,
            closed_at::text AS "closedAt", closed_by_user_id AS "closedByUserId",
            created_by_user_id AS "createdByUserId", rescheduled_from_id AS "rescheduledFromId",
            deleted_at::text AS "deletedAt"
       FROM citations WHERE id = $1`,
    [id],
  );
  return row;
}

async function attachmentsOf(citationId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, file_name AS "fileName", original_name AS "originalName", mime_type AS "mimeType",
            created_at::text AS "createdAt"
       FROM citation_attachments WHERE citation_id = $1 ORDER BY id`,
    [citationId],
  );
}

async function reasonIdsOf(citationId: number): Promise<number[]> {
  const rows = await AppDataSource.query(
    `SELECT citation_reason_id FROM citation_citation_reasons WHERE citation_id = $1 ORDER BY citation_reason_id`,
    [citationId],
  );
  return rows.map((r: any) => Number(r.citation_reason_id));
}

async function noticesOf(citationId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, notified_by_user_id AS "notifiedByUserId", notified_at::text AS "notifiedAt"
       FROM citation_notices WHERE citation_id = $1 ORDER BY id`,
    [citationId],
  );
}

async function courseNameOf(courseId: number): Promise<string> {
  const [{ name }] = await AppDataSource.query(`SELECT name FROM courses WHERE id = $1`, [courseId]);
  return name;
}

function agenda(token: string, institutionId: number): Promise<{ status: number; body: any }> {
  return request('GET', `/api/citations/agenda?${RANGE}`, { token, institutionId });
}

function entryOf(res: { body: any }, id: number): any {
  return res.body.citations.find((c: any) => Number(c.id) === id);
}

async function eventsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT event_type, entity_type, entity_id, actor_user_id, payload
       FROM domain_events WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function countCitations(institutionId: number): Promise<number> {
  const [{ n }] = await AppDataSource.query(`SELECT count(*)::int AS n FROM citations WHERE institution_id = $1`, [institutionId]);
  return Number(n);
}

// What a refused request must leave as it was: the citation, the citations
// of the institution and the audit events.
async function stateOf(institutionId: number, id: number): Promise<{ row: any; citations: number; events: number }> {
  return {
    row: await citationRow(id),
    citations: await countCitations(institutionId),
    events: (await eventsOf(institutionId)).length,
  };
}

before(async () => {
  await AppDataSource.initialize();
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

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
// R1 — migration 45
// ─────────────────────────────────────────────────────────────────────
test('R1 — migration 45 links a citation to the one it replaced', async (t) => {
  await t.test('a — applying the file again keeps the rows and refuses a second replacement', async () => {
    const w = await newWorld();
    const enr = await w.enrollment('A');
    const unlinked = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });
    const original = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: EARLIER_DATE });
    const replacement = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date: LATER_DATE, rescheduledFrom: original,
    });

    const before = [];
    for (const id of [unlinked, original, replacement]) before.push(await citationRow(id));

    await runMigration();

    const after = [];
    for (const id of [unlinked, original, replacement]) after.push(await citationRow(id));
    assert.deepEqual(after, before, 'the stored rows are unchanged');
    assert.equal(after[0].rescheduledFromId, null, 'a citation without a link stays unlinked');
    assert.equal(Number(after[2].rescheduledFromId), original, 'the replacement points at its original');

    await assert.rejects(
      () => AppDataSource.query(
        `INSERT INTO citations (institution_id, enrollment_id, guardian_id, date, time, status, rescheduled_from_id)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6)`,
        [w.institutionId, enr.enrollmentId, enr.guardianId, '2026-03-20', TIME, original],
      ),
      /uq_citations_rescheduled_from/,
      'a second replacement of the same original is rejected',
    );
    assert.equal(await countCitations(w.institutionId), 3, 'nothing was inserted');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R2 — reschedule in one step
// ─────────────────────────────────────────────────────────────────────
test('R2 — rescheduling closes the original and creates its linked replacement', async (t) => {
  await t.test('a — the replacement copies guardian, observations, reasons and attachments; the original keeps its date, notice and attachments', async () => {
    const w = await newWorld();
    const creator = await w.user({ fullName: 'Ana Creadora' });
    const caller = await w.user();
    const enr = await w.enrollment('A', { guardianName: 'TUTOR ORIGINAL' });
    const otherGuardian = await w.guardian('TUTOR NUEVO');
    const kept = await w.reason('low', 'Asistencia');
    const removed = await w.reason('high', 'Retirado del catálogo');
    const original = await w.citation({
      enrollmentId: enr.enrollmentId,
      guardianId: enr.guardianId,
      createdBy: creator.id,
      observations: 'Traer al representante',
      reasonIds: [kept, removed],
    });
    await AppDataSource.query(`UPDATE citation_reasons SET deleted_at = NOW() WHERE id = $1`, [removed]);
    const firstAttachment = await w.attachment(original, 'uno.pdf', 'Informe uno.pdf', 'application/pdf');
    const secondAttachment = await w.attachment(original, 'dos.png', 'Foto dos.png', 'image/png');
    await w.notice(original, creator.id);
    // The enrollment has another guardian since the citation was created.
    await AppDataSource.query(`UPDATE enrollments SET guardian_id = $2 WHERE id = $1`, [enr.enrollmentId, otherGuardian]);

    const originalAttachments = await attachmentsOf(original);
    const originalNotices = await noticesOf(original);

    const res = await reschedule(caller.token, w.institutionId, original, { date: EARLIER_DATE, time: '09:30' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const replacement = Number(res.body.id);
    assert.notEqual(replacement, original);
    assert.equal(res.body.status, 'pending');
    assert.equal(res.body.outcome, null);
    assert.equal(res.body.date, EARLIER_DATE, 'a past date, earlier than the original, is accepted');
    assert.equal(res.body.time, '09:30');
    assert.equal(Number(res.body.rescheduledFromId), original);
    assert.equal(Number(res.body.enrollmentId), enr.enrollmentId);
    assert.equal(Number(res.body.guardianId), enr.guardianId, 'the guardian of the original, not the one of the enrollment now');
    assert.equal(Number(res.body.createdByUserId), creator.id, 'the creator of the original creates the replacement');

    const originalRow = await citationRow(original);
    assert.equal(originalRow.status, 'closed');
    assert.equal(originalRow.outcome, 'rescheduled');
    assert.ok(originalRow.closedAt, 'the closing time is stored');
    assert.equal(Number(originalRow.closedByUserId), caller.id, 'whoever rescheduled closed the original');
    assert.equal(originalRow.date, DATE, 'the original keeps its date');
    assert.equal(originalRow.time, '07:00:00');
    assert.equal(Number(originalRow.createdByUserId), creator.id);
    assert.equal(originalRow.observations, 'Traer al representante');

    const replacementRow = await citationRow(replacement);
    assert.equal(replacementRow.status, 'pending');
    assert.equal(replacementRow.outcome, null);
    assert.equal(replacementRow.closedAt, null);
    assert.equal(replacementRow.closedByUserId, null);
    assert.equal(replacementRow.observations, 'Traer al representante');
    assert.equal(Number(replacementRow.rescheduledFromId), original);

    assert.deepEqual(await reasonIdsOf(replacement), [kept, removed].sort((a, b) => a - b), 'the reasons are copied, the removed one included');
    assert.deepEqual(await noticesOf(replacement), [], 'the notices are not copied');
    assert.deepEqual(await attachmentsOf(original), originalAttachments, 'the attachments of the original are unchanged');
    assert.deepEqual(await noticesOf(original), originalNotices);

    const copied = await attachmentsOf(replacement);
    const withoutId = (a: any) => ({ fileName: a.fileName, originalName: a.originalName, mimeType: a.mimeType, createdAt: a.createdAt });
    assert.deepEqual(copied.map(withoutId), originalAttachments.map(withoutId), 'same file, name, type and upload date');
    assert.ok(!copied.some((a: any) => [firstAttachment, secondAttachment].includes(Number(a.id))), 'the copies are rows of their own');
  });

  await t.test('b — a citation two days ahead moves ten minutes later with only the update permission', async () => {
    const w = await newWorld();
    const role = await createRole([{ resource: 'citaciones', canRead: true, canUpdate: true }]);
    const caller = await w.user({ role: role.name });
    const enr = await w.enrollment('A');
    const date = addDays(localDay(), 2);
    const original = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date });

    const creation = await request('POST', '/api/citations', {
      token: caller.token,
      institutionId: w.institutionId,
      body: { enrollmentId: enr.enrollmentId, reasonIds: [await w.reason()], date, time: '10:00' },
    });
    assert.equal(creation.status, 403, 'the role cannot create citations');

    const res = await reschedule(caller.token, w.institutionId, original, { date, time: addMinutes(TIME, 10) });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = await citationRow(Number(res.body.id));
    assert.equal(row.date, date);
    assert.equal(row.time, '07:10:00');
    assert.equal(row.status, 'pending');
    assert.equal(Number(row.createdByUserId), caller.id, 'without a creator, whoever reschedules creates the replacement');
    assert.equal((await citationRow(original)).outcome, 'rescheduled');
  });

  await t.test('c — an attachment copied by the reschedule is deleted from the replacement, which is then edited and gets a new attachment', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const first = await w.reason('low', 'Primero');
    const second = await w.reason('high', 'Segundo');
    const original = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, createdBy: caller.id, observations: 'Original', reasonIds: [first],
    });

    const uploaded = await upload(caller.token, w.institutionId, original, 'Informe.pdf');
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    const [attachment] = uploaded.body;
    const file = path.join(ATTACHMENTS_DIR, attachment.fileName);
    assert.ok(fs.existsSync(file), 'the upload is on disk');

    const res = await reschedule(caller.token, w.institutionId, original, { date: LATER_DATE, time: '09:00' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const replacement = Number(res.body.id);
    const [copy] = await attachmentsOf(replacement);
    assert.equal(copy.fileName, attachment.fileName, 'the replacement points at the same file');

    const originalBefore = {
      row: await citationRow(original),
      attachments: await attachmentsOf(original),
      reasons: await reasonIdsOf(original),
    };

    const removed = await request('DELETE', `/api/citations/${replacement}/attachments/${copy.id}`, {
      token: caller.token, institutionId: w.institutionId,
    });
    assert.equal(removed.status, 204, JSON.stringify(removed.body));
    assert.deepEqual(await attachmentsOf(replacement), [], 'the replacement no longer lists it');
    assert.ok(fs.existsSync(file), 'the file is still on disk');

    const edited = await request('PUT', `/api/citations/${replacement}`, {
      token: caller.token,
      institutionId: w.institutionId,
      body: { observations: 'Reemplazo', date: '2026-03-12', reasonIds: [second] },
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    const added = await upload(caller.token, w.institutionId, replacement, 'Nuevo.pdf');
    assert.equal(added.status, 201, JSON.stringify(added.body));

    const replacementRow = await citationRow(replacement);
    assert.equal(replacementRow.observations, 'Reemplazo');
    assert.equal(replacementRow.date, '2026-03-12');
    assert.deepEqual(await reasonIdsOf(replacement), [second]);
    const replacementAttachments = await attachmentsOf(replacement);
    assert.equal(replacementAttachments.length, 1);
    assert.equal(replacementAttachments[0].originalName, 'Nuevo.pdf');

    assert.deepEqual({
      row: await citationRow(original),
      attachments: await attachmentsOf(original),
      reasons: await reasonIdsOf(original),
    }, originalBefore, 'the original keeps its observations, date, reasons and attachments');
    assert.equal(originalBefore.attachments[0].fileName, attachment.fileName);
    assert.ok(fs.existsSync(file), 'the file of the original is still on disk');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R3 — when it cannot be rescheduled
// ─────────────────────────────────────────────────────────────────────
test('R3 — an invalid request or a citation that cannot be rescheduled is refused', async (t) => {
  await t.test('a — an invalid body or id answers 400 with its message and issues', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });
    const before = await stateOf(w.institutionId, id);

    const noBody = await reschedule(caller.token, w.institutionId, id);
    assert.equal(noBody.status, 400);
    assert.equal(noBody.body.error, BODY_NOT_OBJECT);

    const empty = await reschedule(caller.token, w.institutionId, id, {});
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error, DATE_REQUIRED);
    assert.deepEqual(empty.body.issues, [
      { location: 'body', path: 'date', message: DATE_REQUIRED },
      { location: 'body', path: 'time', message: TIME_REQUIRED },
    ]);

    const invalid = await reschedule(caller.token, w.institutionId, id, { date: '2026-02-30', time: '25:00' });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error, DATE_FORMAT);
    assert.deepEqual(invalid.body.issues, [
      { location: 'body', path: 'date', message: DATE_FORMAT },
      { location: 'body', path: 'time', message: TIME_FORMAT },
    ]);

    const badId = await reschedule(caller.token, w.institutionId, 'abc', { date: EARLIER_DATE, time: '09:30' });
    assert.equal(badId.status, 400);
    assert.equal(badId.body.error, ID_INVALID);

    assert.deepEqual(await stateOf(w.institutionId, id), before, 'nothing changed');
  });

  await t.test('b — the date and time it already has answer 409', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, time: '07:00:00' });
    const before = await stateOf(w.institutionId, id);

    const res = await reschedule(caller.token, w.institutionId, id, { date: DATE, time: TIME });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, SAME_MOMENT);
    assert.deepEqual(await stateOf(w.institutionId, id), before, 'nothing changed');
  });

  await t.test('c — a citation closed as attended answers 409', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, status: 'closed', outcome: 'attended', closedBy: caller.id,
    });
    const before = await stateOf(w.institutionId, id);

    const res = await reschedule(caller.token, w.institutionId, id, { date: EARLIER_DATE, time: '09:30' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, ALREADY_CLOSED);
    assert.deepEqual(await stateOf(w.institutionId, id), before, 'nothing changed');
  });

  await t.test('d — a citation without a guardian answers 400', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A', { guardianId: null });
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: null });
    const before = await stateOf(w.institutionId, id);

    const res = await reschedule(caller.token, w.institutionId, id, { date: EARLIER_DATE, time: '09:30' });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error, NO_GUARDIAN);
    assert.deepEqual(await stateOf(w.institutionId, id), before, 'nothing changed');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R4 — busy slot
// ─────────────────────────────────────────────────────────────────────
test('R4 — a busy slot answers 409 with the agenda that holds it and changes nothing', async (t) => {
  const NEW_MOMENT = { date: LATER_DATE, time: '09:00' };

  await t.test('a — the guardian of the original is busy', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const other = await w.user();
    const cited = await w.enrollment('A', { guardianName: 'TUTOR CITADO' });
    const sibling = await w.enrollment('B', { guardianId: cited.guardianId, studentName: 'ALUMNO B' });
    const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId, createdBy: caller.id });
    const inTheWay = await w.citation({
      enrollmentId: sibling.enrollmentId, guardianId: cited.guardianId, ...NEW_MOMENT, createdBy: other.id,
    });
    const before = await stateOf(w.institutionId, original);

    const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, GUARDIAN_BUSY);
    assert.deepEqual(res.body.conflict, {
      type: 'guardian',
      id: inTheWay,
      date: LATER_DATE,
      time: '09:00:00',
      studentName: 'ALUMNO B',
      guardianName: 'TUTOR CITADO',
      guardianPhone: null,
      courseName: await courseNameOf(sibling.courseId),
    });
    assert.deepEqual(await stateOf(w.institutionId, original), before, 'nothing changed');
  });

  await t.test('a — the agenda of whoever reschedules is busy', async () => {
    const w = await newWorld();
    const caller = await w.user({ courses: ['A'] });
    const cited = await w.enrollment('A', { studentName: 'ALUMNO CITADO' });
    const other = await w.enrollment('A', { studentName: 'ALUMNO B', guardianName: 'TUTOR B' });
    const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId, createdBy: caller.id });
    const inTheWay = await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, ...NEW_MOMENT });
    const before = await stateOf(w.institutionId, original);

    const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, AGENDA_BUSY);
    assert.deepEqual(res.body.conflict, {
      type: 'agenda',
      id: inTheWay,
      date: LATER_DATE,
      time: '09:00:00',
      studentName: 'ALUMNO B',
      guardianName: 'TUTOR B',
      guardianPhone: null,
      courseName: await courseNameOf(other.courseId),
    });
    assert.deepEqual(await stateOf(w.institutionId, original), before, 'nothing changed');
  });

  // The caller is limited to course A and the citation in the way is of
  // course B: the conflict names the creator and carries nothing else.
  for (const fullName of ['Ana Creadora', '']) {
    await t.test(`a — the creator is busy and the citation in the way is of a course the caller cannot access (name: ${fullName || 'username'})`, async () => {
      const w = await newWorld();
      const creator = await w.user({ fullName });
      const caller = await w.user({ courses: ['A'] });
      const cited = await w.enrollment('A');
      const hidden = await w.enrollment('B', { studentName: 'ALUMNO B', guardianName: 'TUTOR B' });
      const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId, createdBy: creator.id });
      const inTheWay = await w.citation({
        enrollmentId: hidden.enrollmentId, guardianId: hidden.guardianId, ...NEW_MOMENT, createdBy: creator.id,
      });
      const before = await stateOf(w.institutionId, original);

      const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.error, `${fullName || creator.username}, que creó esta citación, ya tiene otra pendiente en un horario cercano`);
      assert.deepEqual(res.body.conflict, { type: 'creator', id: inTheWay, date: LATER_DATE, time: '09:00:00' });
      assert.deepEqual(await stateOf(w.institutionId, original), before, 'nothing changed');
    });
  }

  await t.test('a — the creator is busy and the caller can access the course of the citation in the way', async () => {
    const w = await newWorld();
    const creator = await w.user({ fullName: 'Ana Creadora' });
    const caller = await w.user();
    const cited = await w.enrollment('A');
    const other = await w.enrollment('B', { studentName: 'ALUMNO B', guardianName: 'TUTOR B' });
    const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId, createdBy: creator.id });
    const inTheWay = await w.citation({
      enrollmentId: other.enrollmentId, guardianId: other.guardianId, ...NEW_MOMENT, createdBy: creator.id,
    });
    const before = await stateOf(w.institutionId, original);

    const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, 'Ana Creadora, que creó esta citación, ya tiene otra pendiente en un horario cercano');
    assert.deepEqual(res.body.conflict, {
      type: 'creator',
      id: inTheWay,
      date: LATER_DATE,
      time: '09:00:00',
      studentName: 'ALUMNO B',
      guardianName: 'TUTOR B',
      guardianPhone: null,
      courseName: await courseNameOf(other.courseId),
    });
    assert.deepEqual(await stateOf(w.institutionId, original), before, 'nothing changed');
  });

  await t.test('a — another inspector of the course is busy', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const inspector = await w.user({ courses: ['A', 'B'] });
    const cited = await w.enrollment('A');
    const other = await w.enrollment('B', { studentName: 'ALUMNO B', guardianName: 'TUTOR B' });
    const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId, createdBy: caller.id });
    const inTheWay = await w.citation({
      enrollmentId: other.enrollmentId, guardianId: other.guardianId, ...NEW_MOMENT, createdBy: inspector.id,
    });
    const before = await stateOf(w.institutionId, original);

    const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, INSPECTOR_BUSY);
    assert.deepEqual(res.body.conflict, {
      type: 'inspector',
      id: inTheWay,
      date: LATER_DATE,
      time: '09:00:00',
      studentName: 'ALUMNO B',
      guardianName: 'TUTOR B',
      guardianPhone: null,
      courseName: await courseNameOf(other.courseId),
    });
    assert.deepEqual(await stateOf(w.institutionId, original), before, 'nothing changed');
  });

  await t.test('b — someone who sees every course moves the citation of another person without taking a slot in their own agenda', async () => {
    const w = await newWorld();
    const creator = await w.user();
    const caller = await w.user();
    const cited = await w.enrollment('A');
    const other = await w.enrollment('B');
    const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId, createdBy: creator.id });
    const own = await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, ...NEW_MOMENT, createdBy: caller.id });

    const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const replacement = Number(res.body.id);

    const forCreator = await agenda(creator.token, w.institutionId);
    const forCaller = await agenda(caller.token, w.institutionId);
    assert.equal(forCreator.status, 200, JSON.stringify(forCreator.body));
    assert.equal(entryOf(forCreator, replacement).blocks, true, 'the replacement takes a slot in the agenda of the creator');
    assert.equal(entryOf(forCaller, replacement).blocks, false, 'not in the agenda of whoever rescheduled');
    assert.equal(entryOf(forCaller, own).blocks, true);
    assert.equal(entryOf(forCreator, own).blocks, false);
  });

  await t.test('c — without an active creator whoever reschedules creates the replacement; an active creator limited to other courses keeps it', async () => {
    {
      const w = await newWorld();
      const caller = await w.user();
      const cited = await w.enrollment('A');
      const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId });

      const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const replacement = Number(res.body.id);
      assert.equal(Number((await citationRow(replacement)).createdByUserId), caller.id, 'no creator: whoever reschedules creates it');
      assert.equal((await citationRow(original)).createdByUserId, null, 'the original keeps having none');
      assert.equal(entryOf(await agenda(caller.token, w.institutionId), replacement).blocks, true);
    }

    for (const gone of [{ deleted: true }, { active: false }]) {
      const w = await newWorld();
      const caller = await w.user();
      const creator = await w.user(gone);
      const cited = await w.enrollment('A');
      const other = await w.enrollment('B');
      const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId, createdBy: creator.id });
      await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, ...NEW_MOMENT, createdBy: creator.id });

      const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const replacement = Number(res.body.id);
      assert.equal(Number((await citationRow(replacement)).createdByUserId), caller.id, `${JSON.stringify(gone)}: whoever reschedules creates it`);
      assert.equal(Number((await citationRow(original)).createdByUserId), creator.id, 'the original keeps its own creator');
      assert.equal(entryOf(await agenda(caller.token, w.institutionId), replacement).blocks, true);
    }

    {
      const w = await newWorld();
      const caller = await w.user();
      const creator = await w.user({ courses: ['B'] });
      const cited = await w.enrollment('A');
      const other = await w.enrollment('B');
      const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId, createdBy: creator.id });
      const inTheWay = await w.citation({
        enrollmentId: other.enrollmentId, guardianId: other.guardianId, ...NEW_MOMENT, createdBy: creator.id,
      });

      const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const replacement = Number(res.body.id);
      assert.equal(Number((await citationRow(replacement)).createdByUserId), creator.id, 'an active creator keeps the replacement');
      assert.equal(Number((await citationRow(original)).createdByUserId), creator.id);

      // A creator limited to some courses is checked only as an inspector of
      // the course cited, and this one is not assigned to it: the replacement
      // of course A is not even listed in their agenda of course B.
      const forCreator = await agenda(creator.token, w.institutionId);
      assert.equal(entryOf(forCreator, replacement), undefined);
      assert.equal(entryOf(forCreator, inTheWay).blocks, true);
    }
  });

  await t.test('d — with an inactive creator, a citation of whoever reschedules is in the way', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const creator = await w.user({ active: false });
    const cited = await w.enrollment('A');
    const other = await w.enrollment('B');
    const original = await w.citation({ enrollmentId: cited.enrollmentId, guardianId: cited.guardianId, createdBy: creator.id });
    const inTheWay = await w.citation({ enrollmentId: other.enrollmentId, guardianId: other.guardianId, ...NEW_MOMENT, createdBy: caller.id });
    const before = await stateOf(w.institutionId, original);

    const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, AGENDA_BUSY);
    assert.equal(res.body.conflict.type, 'agenda');
    assert.equal(res.body.conflict.id, inTheWay);
    assert.deepEqual(await stateOf(w.institutionId, original), before, 'nothing changed');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R5 — access
// ─────────────────────────────────────────────────────────────────────
test('R5 — a caller who may not change the citation cannot reschedule it', async (t) => {
  const NEW_MOMENT = { date: LATER_DATE, time: '09:00' };

  await t.test('a — a role with read and create but without update gets 403', async () => {
    const w = await newWorld();
    const role = await createRole([{ resource: 'citaciones', canRead: true, canCreate: true }]);
    const caller = await w.user({ role: role.name });
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });
    const before = await stateOf(w.institutionId, id);

    const res = await reschedule(caller.token, w.institutionId, id, NEW_MOMENT);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.deepEqual(await stateOf(w.institutionId, id), before, 'nothing changed');
  });

  await t.test('b — a citation of another course, of another institution or deleted answers 404', async () => {
    const w = await newWorld();
    const elsewhere = await newWorld();
    const caller = await w.user({ courses: ['B'] });
    const outside = await w.enrollment('A');
    const outsideId = await w.citation({ enrollmentId: outside.enrollmentId, guardianId: outside.guardianId });
    const foreign = await elsewhere.enrollment('A');
    const foreignId = await elsewhere.citation({ enrollmentId: foreign.enrollmentId, guardianId: foreign.guardianId });
    const inside = await w.enrollment('B');
    const deletedId = await w.citation({ enrollmentId: inside.enrollmentId, guardianId: inside.guardianId, deleted: true });

    const outsideBefore = await stateOf(w.institutionId, outsideId);
    const foreignBefore = await stateOf(elsewhere.institutionId, foreignId);
    const deletedBefore = await stateOf(w.institutionId, deletedId);

    const outsideRes = await reschedule(caller.token, w.institutionId, outsideId, NEW_MOMENT);
    assert.equal(outsideRes.status, 404, JSON.stringify(outsideRes.body));
    assert.equal(outsideRes.body.error, ENROLLMENT_NOT_FOUND);
    assert.deepEqual(await stateOf(w.institutionId, outsideId), outsideBefore, 'nothing changed');

    const foreignRes = await reschedule(caller.token, w.institutionId, foreignId, NEW_MOMENT);
    assert.equal(foreignRes.status, 404, JSON.stringify(foreignRes.body));
    assert.equal(foreignRes.body.error, CITATION_NOT_FOUND);
    assert.deepEqual(await stateOf(elsewhere.institutionId, foreignId), foreignBefore, 'nothing changed');

    const deletedRes = await reschedule(caller.token, w.institutionId, deletedId, NEW_MOMENT);
    assert.equal(deletedRes.status, 404, JSON.stringify(deletedRes.body));
    assert.equal(deletedRes.body.error, CITATION_NOT_FOUND);
    assert.deepEqual(await stateOf(w.institutionId, deletedId), deletedBefore, 'nothing changed');
  });

  await t.test('c — a withdrawn enrollment answers 409', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const id = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId });
    await w.withdraw(enr.enrollmentId, '2026-01-15');
    const before = await stateOf(w.institutionId, id);

    const res = await reschedule(caller.token, w.institutionId, id, NEW_MOMENT);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, WITHDRAWN);
    assert.deepEqual(await stateOf(w.institutionId, id), before, 'nothing changed');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R9 — all or nothing, with its audit trail
// ─────────────────────────────────────────────────────────────────────
// A trigger that rejects the CitationCreated event of one institution: the
// whole reschedule has to roll back with it.
async function installFailingEventTrigger(institutionId: number): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_citresc_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_citresc_fail_event()`);
  await AppDataSource.query(
    `CREATE OR REPLACE FUNCTION test_citresc_fail_event() RETURNS trigger AS $$
     BEGIN
       IF NEW.institution_id = ${institutionId} AND NEW.event_type = 'CitationCreated' THEN
         RAISE EXCEPTION 'domain event insert failed';
       END IF;
       RETURN NEW;
     END;
     $$ LANGUAGE plpgsql`,
  );
  await AppDataSource.query(
    `CREATE TRIGGER trg_test_citresc_fail_event
       BEFORE INSERT ON domain_events
       FOR EACH ROW EXECUTE FUNCTION test_citresc_fail_event()`,
  );
}

async function removeFailingEventTrigger(): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_citresc_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_citresc_fail_event()`);
}

// Another session holds the audit table, so a request stops at its own event
// and keeps its transaction open.
async function holdEventLock(): Promise<QueryRunner> {
  const runner = AppDataSource.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  await runner.query(`LOCK TABLE domain_events IN SHARE MODE`);
  return runner;
}

// Waits until `count` requests are blocked on a lock: at their event, on the
// lock of the institution and date, or on the row of the enrollment.
async function waitForBlockedRequests(count: number): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const [{ n }] = await AppDataSource.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND (query ILIKE '%pg_advisory_xact_lock%'
            OR query ILIKE '%insert into%domain_events%'
            OR query ILIKE '%FOR UPDATE%')`,
    );
    if (Number(n) >= count) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`fewer than ${count} requests waited on a lock`);
}

type Answer = { status: number; body: any };

// Sends both requests while they are held inside their transactions, then
// releases the holder and answers both results.
async function simultaneous(first: () => Promise<Answer>, second: () => Promise<Answer>): Promise<[Answer, Answer]> {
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

test('R9 — both citations and both events are written together, and only once', async (t) => {
  const NEW_MOMENT = { date: LATER_DATE, time: '09:00' };

  await t.test('a — an accepted reschedule records CitationClosed of the original and CitationCreated of the replacement', async () => {
    const w = await newWorld();
    const creator = await w.user();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const reason = await w.reason();
    const original = await w.citation({
      enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, createdBy: creator.id, observations: 'Obs', reasonIds: [reason],
    });

    const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const replacement = Number(res.body.id);

    const events = await eventsOf(w.institutionId);
    assert.equal(events.length, 2, 'exactly two events');
    const [closed, created] = events;
    assert.equal(closed.event_type, 'CitationClosed');
    assert.equal(closed.entity_type, 'citation');
    assert.equal(Number(closed.entity_id), original);
    assert.equal(Number(closed.actor_user_id), caller.id);
    assert.equal(closed.payload.before.status, 'pending');
    assert.equal(closed.payload.before.outcome, null);
    assert.equal(closed.payload.after.status, 'closed');
    assert.equal(closed.payload.after.outcome, 'rescheduled');
    assert.deepEqual(closed.payload.after.reasonIds, [reason]);

    assert.equal(created.event_type, 'CitationCreated');
    assert.equal(created.entity_type, 'citation');
    assert.equal(Number(created.entity_id), replacement);
    assert.equal(Number(created.actor_user_id), caller.id);
    assert.equal(created.payload.before, null);
    assert.deepEqual(created.payload.after, {
      id: replacement,
      enrollmentId: enr.enrollmentId,
      guardianId: enr.guardianId,
      date: LATER_DATE,
      time: '09:00:00',
      status: 'pending',
      outcome: null,
      observations: 'Obs',
      reasonIds: [reason],
      rescheduledFromId: original,
    });
  });

  await t.test('b — a failing CitationCreated event rolls the reschedule back', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const original = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, createdBy: caller.id });
    const before = await stateOf(w.institutionId, original);

    await installFailingEventTrigger(w.institutionId);
    try {
      const res = await reschedule(caller.token, w.institutionId, original, NEW_MOMENT);
      assert.equal(res.status, 500, JSON.stringify(res.body));
      assert.equal(res.body.error, 'domain event insert failed');
    } finally {
      await removeFailingEventTrigger();
    }

    const row = await citationRow(original);
    assert.equal(row.status, 'pending');
    assert.equal(row.outcome, null);
    assert.deepEqual(await stateOf(w.institutionId, original), before, 'no replacement and no event');
  });

  await t.test('c — two simultaneous reschedules of one citation: one is accepted and the other is refused', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const original = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, createdBy: caller.id });

    const answers = await simultaneous(
      () => reschedule(caller.token, w.institutionId, original, NEW_MOMENT),
      () => reschedule(caller.token, w.institutionId, original, { date: '2026-03-12', time: '09:00' }),
    );
    assert.deepEqual(answers.map((a) => a.status).sort(), [201, 409], JSON.stringify(answers.map((a) => a.body)));
    const refused = answers.find((a) => a.status === 409)!;
    assert.equal(refused.body.error, ALREADY_CLOSED);

    assert.equal(await countCitations(w.institutionId), 2, 'one replacement');
    const [{ n }] = await AppDataSource.query(
      `SELECT count(*)::int AS n FROM citations WHERE rescheduled_from_id = $1`, [original],
    );
    assert.equal(Number(n), 1);
    assert.deepEqual((await eventsOf(w.institutionId)).map((e: any) => e.event_type), ['CitationClosed', 'CitationCreated']);
  });
});

// ─────────────────────────────────────────────────────────────────────
// R6 — the link in the lists and the agenda
// ─────────────────────────────────────────────────────────────────────
const link = (id: number, date: string, time: string) => ({ id, date, time });

// The citations of the enrollment as the listing by course, the listing by
// enrollment and the agenda answer them, one map per answer.
async function listings(
  token: string,
  w: World,
  enrollmentId: number,
  which: Array<'course' | 'enrollment' | 'agenda'> = ['course', 'enrollment', 'agenda'],
): Promise<Array<Map<number, any>>> {
  const answers = [];
  if (which.includes('course')) {
    answers.push(await request(
      'GET',
      `/api/citations?course_id=${await w.course('A')}&academic_year_id=${w.year('active')}`,
      { token, institutionId: w.institutionId },
    ));
  }
  if (which.includes('enrollment')) {
    answers.push(await request('GET', `/api/citations?enrollment_id=${enrollmentId}`, { token, institutionId: w.institutionId }));
  }
  if (which.includes('agenda')) answers.push(await agenda(token, w.institutionId));

  return answers.map((res) => {
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const citations = res.body.citations ?? res.body[0]?.citations ?? res.body;
    return new Map<number, any>(citations.map((c: any) => [Number(c.id), c]));
  });
}

test('R6 — the lists and the agenda carry both ends of the link', async (t) => {
  await t.test('a — A rescheduled to B, B rescheduled to C, and D edited with PUT', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const a = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, createdBy: caller.id });
    const d = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, createdBy: caller.id });

    const toB = await reschedule(caller.token, w.institutionId, a, { date: LATER_DATE, time: '09:00' });
    assert.equal(toB.status, 201, JSON.stringify(toB.body));
    const b = Number(toB.body.id);
    const toC = await reschedule(caller.token, w.institutionId, b, { date: '2026-03-12', time: '10:00' });
    assert.equal(toC.status, 201, JSON.stringify(toC.body));
    const c = Number(toC.body.id);
    const edited = await request('PUT', `/api/citations/${d}`, {
      token: caller.token, institutionId: w.institutionId, body: { date: '2026-03-20', time: '11:00' },
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));

    for (const entries of await listings(caller.token, w, enr.enrollmentId)) {
      assert.equal(entries.size, 4, 'the four citations are listed');
      assert.deepEqual(entries.get(a).rescheduledFrom, null);
      assert.deepEqual(entries.get(a).rescheduledTo, link(b, LATER_DATE, '09:00:00'));
      assert.deepEqual(entries.get(b).rescheduledFrom, link(a, DATE, '07:00:00'));
      assert.deepEqual(entries.get(b).rescheduledTo, link(c, '2026-03-12', '10:00:00'));
      assert.deepEqual(entries.get(c).rescheduledFrom, link(b, LATER_DATE, '09:00:00'));
      assert.deepEqual(entries.get(c).rescheduledTo, null);
      assert.deepEqual(entries.get(d).rescheduledFrom, null, 'editing the date is not a reschedule');
      assert.deepEqual(entries.get(d).rescheduledTo, null);
      assert.equal(entries.get(d).status, 'pending');
      assert.equal(entries.get(d).date, '2026-03-20');
    }
  });

  await t.test('b — the other citation of the pair was deleted', async () => {
    for (const deleted of ['replacement', 'original'] as const) {
      const w = await newWorld();
      const caller = await w.user();
      const enr = await w.enrollment('A');
      const original = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, createdBy: caller.id });
      const res = await reschedule(caller.token, w.institutionId, original, { date: LATER_DATE, time: '09:00' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const replacement = Number(res.body.id);

      const gone = deleted === 'replacement' ? replacement : original;
      const shown = deleted === 'replacement' ? original : replacement;
      const removed = await request('DELETE', `/api/citations/${gone}`, { token: caller.token, institutionId: w.institutionId });
      assert.equal(removed.status, 204, JSON.stringify(removed.body));

      for (const entries of await listings(caller.token, w, enr.enrollmentId)) {
        assert.equal(entries.size, 1, `${deleted} deleted: only the other one is listed`);
        assert.deepEqual(entries.get(shown).rescheduledFrom, null);
        assert.deepEqual(entries.get(shown).rescheduledTo, null);
      }
    }
  });

  await t.test('b — the other citation of the pair is dated after the withdrawal that hides it', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const original = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, createdBy: caller.id });
    const res = await reschedule(caller.token, w.institutionId, original, { date: LATER_DATE, time: '09:00' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const replacement = Number(res.body.id);
    // The original is dated on the day of the withdrawal and stays visible;
    // the replacement is dated after it and is hidden.
    await w.withdraw(enr.enrollmentId, DATE, 'until_withdrawal');

    for (const entries of await listings(caller.token, w, enr.enrollmentId, ['enrollment', 'agenda'])) {
      assert.equal(entries.size, 1, 'only the original is listed');
      assert.deepEqual(entries.get(original).rescheduledFrom, null);
      assert.deepEqual(entries.get(original).rescheduledTo, null);
      assert.equal(entries.get(replacement), undefined);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R7 — outcome of a rescheduled original
// ─────────────────────────────────────────────────────────────────────
test('R7 — the outcome of a rescheduled original is corrected only after its replacement is deleted', async (t) => {
  const setOutcome = (token: string, institutionId: number, id: number, outcome: string) =>
    request('PUT', `/api/citations/${id}/outcome`, { token, institutionId, body: { outcome } });

  await t.test('a — while the replacement exists, correcting the outcome answers 409', async () => {
    const w = await newWorld();
    const caller = await w.user();
    const enr = await w.enrollment('A');
    const original = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, createdBy: caller.id });
    const res = await reschedule(caller.token, w.institutionId, original, { date: LATER_DATE, time: '09:00' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const before = await stateOf(w.institutionId, original);

    const corrected = await setOutcome(caller.token, w.institutionId, original, 'attended');
    assert.equal(corrected.status, 409, JSON.stringify(corrected.body));
    assert.equal(corrected.body.error, REPLACEMENT_STANDS);
    assert.deepEqual(await stateOf(w.institutionId, original), before, 'still rescheduled, no event');
    assert.equal((await citationRow(original)).outcome, 'rescheduled');
  });

  await t.test('b — after the replacement is deleted, the original cannot be rescheduled again and its outcome follows the day rule', async () => {
    for (const date of [DATE, addDays(localDay(), 2)]) {
      const past = date === DATE;
      const w = await newWorld();
      const caller = await w.user();
      const enr = await w.enrollment('A');
      const original = await w.citation({ enrollmentId: enr.enrollmentId, guardianId: enr.guardianId, date, createdBy: caller.id });
      const res = await reschedule(caller.token, w.institutionId, original, { date: past ? LATER_DATE : date, time: '09:00' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const replacement = Number(res.body.id);

      const removed = await request('DELETE', `/api/citations/${replacement}`, { token: caller.token, institutionId: w.institutionId });
      assert.equal(removed.status, 204, JSON.stringify(removed.body));
      const afterDelete = await citationRow(original);
      assert.equal(afterDelete.status, 'closed', `${date}: still closed`);
      assert.equal(afterDelete.outcome, 'rescheduled', `${date}: still rescheduled`);

      const again = await reschedule(caller.token, w.institutionId, original, { date: '2026-03-12', time: '09:00' });
      assert.equal(again.status, 409, JSON.stringify(again.body));
      assert.equal(again.body.error, ALREADY_CLOSED);
      assert.equal(await countCitations(w.institutionId), 2, `${date}: nothing was created`);

      const eventsBefore = (await eventsOf(w.institutionId)).length;
      const corrected = await setOutcome(caller.token, w.institutionId, original, 'attended');
      const events = await eventsOf(w.institutionId);
      if (past) {
        assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
        assert.equal(corrected.body.outcome, 'attended');
        assert.equal((await citationRow(original)).outcome, 'attended');
        assert.equal(events.length, eventsBefore + 1);
        assert.equal(events[events.length - 1].event_type, 'CitationOutcomeChanged');
      } else {
        assert.equal(corrected.status, 409, JSON.stringify(corrected.body));
        assert.equal(corrected.body.error, TOO_EARLY);
        assert.equal((await citationRow(original)).outcome, 'rescheduled');
        assert.equal(events.length, eventsBefore, 'no event');
      }
    }
  });
});
