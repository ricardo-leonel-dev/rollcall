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
import absenceRouter from '../src/controllers/absence.controller';
import justificationRouter from '../src/controllers/justification.controller';
import citationRouter from '../src/controllers/citation.controller';
import citationReasonRouter from '../src/controllers/citation-reason.controller';
import withdrawalReasonRouter from '../src/controllers/withdrawal-reason.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { Institution } from '../src/entities/Institution';
import { Role } from '../src/entities/Role';
import { RolePermission } from '../src/entities/RolePermission';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_arv_inst_';
const TEST_ROLE_PREFIX = '__test_arv_role_';
const TEST_USER_PREFIX = 'testuser_arv_';

const ID_INVALID = 'El id debe ser un entero positivo';
const ATTACHMENT_ID_INVALID = 'El id del adjunto debe ser un entero positivo';

const UPLOAD_DIRS = ['citaciones', 'justifications'].map(d => path.join(process.cwd(), 'uploads', d));

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;
let filesBefore = new Set<string>();

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

function listUploads(): Set<string> {
  const found = new Set<string>();
  for (const dir of UPLOAD_DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) found.add(path.join(dir, name));
  }
  return found;
}

async function cleanup(): Promise<void> {
  // The audit table is append-only, so its rows only go away with the purge
  // flag set inside the very transaction that deletes them.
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
  const byParent = (table: string, column: string, parent: string) =>
    AppDataSource.query(
      `DELETE FROM ${table} WHERE ${column} IN (
         SELECT id FROM ${parent} WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`,
      inst,
    );

  await byParent('justification_absences', 'justification_id', 'justifications');
  await byParent('justification_attachments', 'justification_id', 'justifications');
  await byParent('citation_citation_reasons', 'citation_id', 'citations');
  await byParent('citation_attachments', 'citation_id', 'citations');
  await byInstitution('citations');
  await byInstitution('justifications');
  await byInstitution('absences');
  await byInstitution('student_withdrawals');
  await byInstitution('withdrawal_reasons');
  await byInstitution('citation_reasons');
  await byInstitution('enrollments');
  await byInstitution('guardians');
  await byInstitution('students');
  await byInstitution('academic_years');
  await byInstitution('courses');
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
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

interface Fixture {
  token: string;
  userId: number;
  institutionId: number;
  courseId: number;
  academicYearId: number;
  enrollmentId: number;
  otherEnrollmentId: number;
  noGuardianEnrollmentId: number;
  absenceId: number;
  justificationId: number;
  citationId: number;
  citationReasonId: number;
  withdrawalReasonId: number;
  deletedWithdrawalReasonId: number;
}

async function createFixture(): Promise<Fixture> {
  const instRepo = AppDataSource.getRepository(Institution);
  const institution = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX),
    isActive: true,
    primaryColor: null,
    secondaryColor: null,
    logoUrl: null,
  }));
  const institutionId = institution.id;

  const roleRepo = AppDataSource.getRepository(Role);
  const role = await roleRepo.save(roleRepo.create({
    name: uniqueName(TEST_ROLE_PREFIX),
    description: null,
    isActive: true,
    deletedAt: null,
  }));
  const permRepo = AppDataSource.getRepository(RolePermission);
  for (const resource of ['absences', 'justifications', 'citaciones', 'citation-reasons', 'withdrawal-reasons']) {
    await permRepo.save(permRepo.create({
      roleId: role.id,
      resource,
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    }));
  }

  const courseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_arv_course_'), institutionId],
  );
  const academicYearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', false) RETURNING id`,
    [`Y${++counter}`, institutionId],
  );
  const guardianId = await insertRow(
    `INSERT INTO guardians (name, institution_id, phone) VALUES ($1, $2, '0999999999') RETURNING id`,
    [uniqueName('REPRESENTANTE '), institutionId],
  );

  const enrollmentOf = async (label: string, withGuardian: boolean): Promise<number> => {
    const studentId = await insertRow(
      `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
      [uniqueName(`ALUMNO ${label} `), institutionId],
    );
    return insertRow(
      `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, guardian_id, is_active)
       VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
      [studentId, courseId, academicYearId, institutionId, withGuardian ? guardianId : null],
    );
  };

  const enrollmentId = await enrollmentOf('UNO', true);
  const otherEnrollmentId = await enrollmentOf('DOS', true);
  const noGuardianEnrollmentId = await enrollmentOf('TRES', false);

  const absenceId = await insertRow(
    `INSERT INTO absences (institution_id, enrollment_id, date, type, notes)
     VALUES ($1, $2, '2026-03-02', 'F', 'Original') RETURNING id`,
    [institutionId, enrollmentId],
  );
  const justificationId = await insertRow(
    `INSERT INTO justifications (institution_id, enrollment_id, reason, notified_by)
     VALUES ($1, $2, 'Motivo original', 'Representante') RETURNING id`,
    [institutionId, enrollmentId],
  );
  await AppDataSource.query(
    `INSERT INTO justification_absences (justification_id, absence_id) VALUES ($1, $2)`,
    [justificationId, absenceId],
  );

  const citationReasonId = await insertRow(
    `INSERT INTO citation_reasons (institution_id, name, severity, description)
     VALUES ($1, 'Llegada tarde', 'low', 'Original') RETURNING id`,
    [institutionId],
  );
  const citationId = await insertRow(
    `INSERT INTO citations (institution_id, enrollment_id, guardian_id, date, time, status, observations)
     VALUES ($1, $2, $3, '2026-03-10', '07:55:00', 'pending', 'Observación original') RETURNING id`,
    [institutionId, enrollmentId, guardianId],
  );
  await AppDataSource.query(
    `INSERT INTO citation_citation_reasons (citation_id, citation_reason_id) VALUES ($1, $2)`,
    [citationId, citationReasonId],
  );

  const withdrawalReasonId = await insertRow(
    `INSERT INTO withdrawal_reasons (institution_id, name, description) VALUES ($1, 'Activo', 'Original') RETURNING id`,
    [institutionId],
  );
  const deletedWithdrawalReasonId = await insertRow(
    `INSERT INTO withdrawal_reasons (institution_id, name, description, is_active, deleted_at)
     VALUES ($1, 'Eliminado', 'Borrado', false, NOW()) RETURNING id`,
    [institutionId],
  );

  const { token, id: userId } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: role.name,
    institutionId,
  });

  return {
    token,
    userId,
    institutionId,
    courseId,
    academicYearId,
    enrollmentId,
    otherEnrollmentId,
    noGuardianEnrollmentId,
    absenceId,
    justificationId,
    citationId,
    citationReasonId,
    withdrawalReasonId,
    deletedWithdrawalReasonId,
  };
}

interface Answer { status: number; body: any }

async function request(
  fx: Fixture,
  method: string,
  urlPath: string,
  opts: { body?: unknown; raw?: string; contentType?: string } = {},
): Promise<Answer> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${fx.token}`,
    'X-Institution-Id': String(fx.institutionId),
  };
  let payload: string | undefined;
  if (opts.raw !== undefined) {
    payload = opts.raw;
    headers['Content-Type'] = opts.contentType ?? 'application/json';
  } else if (opts.body !== undefined) {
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

function pdfFile(name = 'evidencia.pdf'): File {
  return new File([new Uint8Array(1024)], name, { type: 'application/pdf' });
}

async function eventsCount(institutionId: number): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT COUNT(*)::int AS count FROM domain_events WHERE institution_id = $1`,
    [institutionId],
  );
  return Number(row.count);
}

async function absenceCount(institutionId: number): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT COUNT(*)::int AS count FROM absences WHERE institution_id = $1`,
    [institutionId],
  );
  return Number(row.count);
}

async function insertAbsence(fx: Fixture, enrollmentId: number, date: string, type: string): Promise<number> {
  return insertRow(
    `INSERT INTO absences (institution_id, enrollment_id, date, type) VALUES ($1, $2, $3, $4) RETURNING id`,
    [fx.institutionId, enrollmentId, date, type],
  );
}

async function absenceRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT id, enrollment_id, date::text AS date, type, notes, photo_source AS "photoSource"
       FROM absences WHERE id = $1`,
    [id],
  );
  return row;
}

async function justificationRows(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, enrollment_id, reason, notified_by, deleted_at FROM justifications
      WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function justificationLinks(justificationId: number): Promise<number[]> {
  const rows = await AppDataSource.query(
    `SELECT absence_id FROM justification_absences WHERE justification_id = $1 ORDER BY absence_id`,
    [justificationId],
  );
  return rows.map((r: any) => Number(r.absence_id));
}

async function citationRows(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, enrollment_id, date::text AS date, time::text AS time, status, observations, deleted_at
       FROM citations WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function citationLinks(citationId: number): Promise<number[]> {
  const rows = await AppDataSource.query(
    `SELECT citation_reason_id FROM citation_citation_reasons WHERE citation_id = $1 ORDER BY citation_reason_id`,
    [citationId],
  );
  return rows.map((r: any) => Number(r.citation_reason_id));
}

async function reasonRows(table: 'citation_reasons' | 'withdrawal_reasons', institutionId: number): Promise<any[]> {
  const columns = table === 'citation_reasons' ? 'id, name, description, severity' : 'id, name, description';
  return AppDataSource.query(
    `SELECT ${columns} FROM ${table} WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function softDeletedCount(table: 'citation_reasons' | 'withdrawal_reasons', institutionId: number): Promise<number> {
  const [row] = await AppDataSource.query(
    `SELECT COUNT(*)::int AS count FROM ${table} WHERE institution_id = $1 AND deleted_at IS NOT NULL`,
    [institutionId],
  );
  return Number(row.count);
}

function assertValidationIssue(res: Answer, location: string, path: string, error: string): void {
  assert.equal(res.status, 400, `status of ${JSON.stringify(res.body)}`);
  assert.equal(res.body?.error, error);
  assert.ok(Array.isArray(res.body?.issues), 'the answer carries issues');
  assert.equal(res.body.issues[0].location, location);
  assert.equal(res.body.issues[0].path, path);
}

before(async () => {
  await AppDataSource.initialize();
  filesBefore = listUploads();

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/absences', absenceRouter);
  app.use('/api/justifications', justificationRouter);
  app.use('/api/citations', citationRouter);
  app.use('/api/citation-reasons', citationReasonRouter);
  app.use('/api/withdrawal-reasons', withdrawalReasonRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await cleanup();
  for (const file of listUploads()) {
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

  const routesOf = (fx: Fixture): Array<{ name: string; method: string; url: string; body?: unknown }> => [
    { name: 'PUT /api/absences/:id', method: 'PUT', url: '/api/absences/{id}', body: { notes: 'Cambio' } },
    { name: 'DELETE /api/absences/:id', method: 'DELETE', url: '/api/absences/{id}' },
    { name: 'PUT /api/justifications/:id', method: 'PUT', url: '/api/justifications/{id}', body: { reason: 'Cambio' } },
    { name: 'DELETE /api/justifications/:id', method: 'DELETE', url: '/api/justifications/{id}' },
    { name: 'PUT /api/citations/:id', method: 'PUT', url: '/api/citations/{id}', body: { observations: 'Cambio' } },
    { name: 'PUT /api/citations/:id/close', method: 'PUT', url: '/api/citations/{id}/close', body: { outcome: 'attended' } },
    { name: 'DELETE /api/citations/:id', method: 'DELETE', url: '/api/citations/{id}' },
  ];

  for (const id of badIds) {
    await t.test(`the attendance routes with the id ${id}`, async () => {
      const fx = await createFixture();
      const before = {
        absence: await absenceRow(fx.absenceId),
        justifications: await justificationRows(fx.institutionId),
        citations: await citationRows(fx.institutionId),
        events: await eventsCount(fx.institutionId),
      };

      for (const route of routesOf(fx)) {
        const res = await request(fx, route.method, route.url.replace('{id}', id), { body: route.body });
        assertValidationIssue(res, 'params', 'id', ID_INVALID);
      }

      assert.deepEqual(await absenceRow(fx.absenceId), before.absence, 'the absence is unchanged');
      assert.deepEqual(await justificationRows(fx.institutionId), before.justifications, 'the justifications are unchanged');
      assert.deepEqual(await citationRows(fx.institutionId), before.citations, 'the citations are unchanged');
      assert.equal(await eventsCount(fx.institutionId), before.events, 'no event was recorded');
    });
  }

  await t.test('the attachment id of both resources', async () => {
    const fx = await createFixture();
    for (const [url, id] of [
      ['/api/justifications/1/attachments/', 'x'],
      ['/api/citations/1/attachments/', '0'],
    ]) {
      const res = await request(fx, 'DELETE', `${url}${id}`);
      assertValidationIssue(res, 'params', 'attachmentId', ATTACHMENT_ID_INVALID);
    }
  });

  await t.test('an upload on a bad id writes no file', async () => {
    const fx = await createFixture();
    const before = listUploads();

    for (const url of ['/api/citations/abc/attachments', '/api/justifications/abc/attachments']) {
      const res = await upload(fx, url, [{ field: 'files', file: pdfFile() }]);
      assertValidationIssue(res, 'params', 'id', ID_INVALID);
    }

    const added = [...listUploads()].filter((file) => !before.has(file));
    assert.deepEqual(added, [], 'no file was written');
  });

  await t.test('a valid id that does not exist keeps the 404 of today', async () => {
    const fx = await createFixture();

    const cases: Array<{ method: string; url: string; body?: unknown; error: string }> = [
      { method: 'PUT', url: '/api/absences/99999999', body: { notes: 'Cambio' }, error: 'Ausencia no encontrada' },
      { method: 'DELETE', url: '/api/absences/99999999', error: 'Ausencia no encontrada' },
      { method: 'PUT', url: '/api/justifications/99999999', body: { reason: 'Cambio' }, error: 'Justificación no encontrada' },
      { method: 'DELETE', url: '/api/justifications/99999999', error: 'Justificación no encontrada' },
      { method: 'PUT', url: '/api/citations/99999999', body: { observations: 'Cambio' }, error: 'Citación no encontrada' },
      { method: 'PUT', url: '/api/citations/99999999/close', body: { outcome: 'attended' }, error: 'Citación no encontrada' },
      { method: 'DELETE', url: '/api/citations/99999999', error: 'Citación no encontrada' },
    ];
    for (const c of cases) {
      const res = await request(fx, c.method, c.url, { body: c.body });
      assert.equal(res.status, 404, `${c.method} ${c.url}`);
      assert.equal(res.body?.error, c.error);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// The filters of the absence list
// ─────────────────────────────────────────────────────────────────────
test('a filter of the absence list that is not valid is rejected', async (t) => {
  const badIds = ['abc', '0', '1.5'];

  for (const name of ['enrollment_id', 'course_id', 'academic_year_id']) {
    for (const value of badIds) {
      await t.test(`${name}=${value}`, async () => {
        const fx = await createFixture();
        const res = await request(fx, 'GET', `/api/absences?${name}=${value}`);
        assertValidationIssue(res, 'query', name, `${name} debe ser un entero positivo`);
      });
    }
  }

  for (const name of ['date_from', 'date_to']) {
    for (const value of ['2026/03/02', '2026-02-30']) {
      await t.test(`${name}=${value}`, async () => {
        const fx = await createFixture();
        const res = await request(fx, 'GET', `/api/absences?${name}=${encodeURIComponent(value)}`);
        assertValidationIssue(res, 'query', name, `${name} debe tener formato YYYY-MM-DD`);
      });
    }
  }

  await t.test('type=X', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/absences?type=X');
    assertValidationIssue(res, 'query', 'type', "type debe ser 'F' o 'AT'");
  });

  await t.test('is_justified=yes', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/absences?is_justified=yes');
    assertValidationIssue(res, 'query', 'is_justified', "is_justified debe ser 'true' o 'false'");
  });
});

test('a valid filter of the absence list keeps the list of today', async (t) => {
  await t.test('type=f filters by F', async () => {
    const fx = await createFixture();
    await insertAbsence(fx, fx.enrollmentId, '2026-03-03', 'AT');

    const res = await request(fx, 'GET', '/api/absences?type=f');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((r: any) => r.type), ['F']);
  });

  await t.test('an empty parameter is ignored', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/absences?course_id=&date_from=');
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1, 'the list is not filtered');
  });

  await t.test('a repeated parameter uses its first value', async () => {
    const fx = await createFixture();

    const mine = await request(fx, 'GET', `/api/absences?course_id=${fx.courseId}&course_id=99999999`);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.length, 1, 'the first value filters');

    const other = await request(fx, 'GET', `/api/absences?course_id=99999999&course_id=${fx.courseId}`);
    assert.equal(other.status, 200);
    assert.equal(other.body.length, 0, 'the second value is not the one used');
  });
});

// ─────────────────────────────────────────────────────────────────────
// The body of an absence creation
// ─────────────────────────────────────────────────────────────────────
test('an absence creation body that is not valid is rejected and writes nothing', async (t) => {
  const TYPE_INVALID = 'El tipo debe ser F (falta) o AT (atraso)';
  const DATE_FROM_INVALID = 'La fecha de inicio debe ser una fecha válida (YYYY-MM-DD)';
  const DATE_TO_INVALID = 'La fecha de fin debe ser una fecha válida (YYYY-MM-DD)';
  const RANGE_INVALID = 'La fecha de inicio debe ser anterior o igual a la fecha de fin';

  const valid = (fx: Fixture) => ({
    enrollmentId: fx.enrollmentId,
    type: 'F',
    dateFrom: '2026-03-05',
    dateTo: '2026-03-06',
    notes: 'Nota',
  });

  const cases: Array<{ name: string; body?: unknown; error: string; path: string }> = [
    { name: 'no body at all', body: undefined, error: 'El cuerpo de la solicitud debe ser un objeto JSON', path: '' },
    { name: 'a missing enrollmentId', body: { type: 'F', dateFrom: '2026-03-05', dateTo: '2026-03-06' }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a null enrollmentId', body: { enrollmentId: null, type: 'F', dateFrom: '2026-03-05', dateTo: '2026-03-06' }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a numeric string enrollmentId', body: { enrollmentId: '12', type: 'F', dateFrom: '2026-03-05', dateTo: '2026-03-06' }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a zero enrollmentId', body: { enrollmentId: 0, type: 'F', dateFrom: '2026-03-05', dateTo: '2026-03-06' }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a decimal enrollmentId', body: { enrollmentId: 1.5, type: 'F', dateFrom: '2026-03-05', dateTo: '2026-03-06' }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a missing type', body: { enrollmentId: 1, dateFrom: '2026-03-05', dateTo: '2026-03-06' }, error: TYPE_INVALID, path: 'type' },
    { name: 'an unknown type', body: { enrollmentId: 1, type: 'X', dateFrom: '2026-03-05', dateTo: '2026-03-06' }, error: TYPE_INVALID, path: 'type' },
    { name: 'a missing dateFrom', body: { enrollmentId: 1, type: 'F', dateTo: '2026-03-06' }, error: DATE_FROM_INVALID, path: 'dateFrom' },
    { name: 'an empty dateFrom', body: { enrollmentId: 1, type: 'F', dateFrom: '', dateTo: '2026-03-06' }, error: DATE_FROM_INVALID, path: 'dateFrom' },
    { name: 'a dateFrom with slashes', body: { enrollmentId: 1, type: 'F', dateFrom: '2026/03/02', dateTo: '2026-03-06' }, error: DATE_FROM_INVALID, path: 'dateFrom' },
    { name: 'a dateFrom that does not exist', body: { enrollmentId: 1, type: 'F', dateFrom: '2026-02-30', dateTo: '2026-03-06' }, error: DATE_FROM_INVALID, path: 'dateFrom' },
    { name: 'a missing dateTo', body: { enrollmentId: 1, type: 'F', dateFrom: '2026-03-05' }, error: DATE_TO_INVALID, path: 'dateTo' },
    { name: 'an empty dateTo', body: { enrollmentId: 1, type: 'F', dateFrom: '2026-03-05', dateTo: '' }, error: DATE_TO_INVALID, path: 'dateTo' },
    { name: 'a dateTo with slashes', body: { enrollmentId: 1, type: 'F', dateFrom: '2026-03-05', dateTo: '2026/03/02' }, error: DATE_TO_INVALID, path: 'dateTo' },
    { name: 'a dateTo that does not exist', body: { enrollmentId: 1, type: 'F', dateFrom: '2026-03-05', dateTo: '2026-02-30' }, error: DATE_TO_INVALID, path: 'dateTo' },
    { name: 'an inverted range', body: { enrollmentId: 1, type: 'F', dateFrom: '2026-03-05', dateTo: '2026-03-02' }, error: RANGE_INVALID, path: 'dateTo' },
    { name: 'numeric notes', body: { enrollmentId: 1, type: 'F', dateFrom: '2026-03-05', dateTo: '2026-03-06', notes: 42 }, error: 'Las notas deben ser texto', path: 'notes' },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      const before = { absences: await absenceCount(fx.institutionId), events: await eventsCount(fx.institutionId) };

      const res = await request(fx, 'POST', '/api/absences', { body: c.body });
      assertValidationIssue(res, 'body', c.path, c.error);

      assert.equal(await absenceCount(fx.institutionId), before.absences, 'no absence was created');
      assert.equal(await eventsCount(fx.institutionId), before.events, 'no event was recorded');
    });
  }

  await t.test('a valid body creates the absences of the range', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'POST', '/api/absences', { body: valid(fx) });
    assert.equal(res.status, 201);
    assert.equal(res.body.created, 2);
  });
});

// ─────────────────────────────────────────────────────────────────────
// The body of an absence edit
// ─────────────────────────────────────────────────────────────────────
test('an absence edit body that is not valid is rejected and changes nothing', async (t) => {
  const TYPE_INVALID = 'El tipo debe ser F (falta) o AT (atraso)';
  const DATE_INVALID = 'La fecha debe ser una fecha válida (YYYY-MM-DD)';

  const cases: Array<{ name: string; body: unknown; error: string; path: string; id?: (fx: Fixture) => number }> = [
    { name: 'an unknown type', body: { type: 'X' }, error: TYPE_INVALID, path: 'type' },
    { name: 'an empty type', body: { type: '' }, error: TYPE_INVALID, path: 'type' },
    { name: 'a date with slashes', body: { date: '2026/03/03' }, error: DATE_INVALID, path: 'date' },
    { name: 'a date with the day first', body: { date: '03-03-2026' }, error: DATE_INVALID, path: 'date' },
    { name: 'a date without padding', body: { date: '2026-3-3' }, error: DATE_INVALID, path: 'date' },
    { name: 'a date that is not a date', body: { date: 'mañana' }, error: DATE_INVALID, path: 'date' },
    { name: 'an empty date', body: { date: '' }, error: DATE_INVALID, path: 'date' },
    { name: 'a date that does not exist', body: { date: '2026-02-30' }, error: DATE_INVALID, path: 'date' },
    { name: 'a leap day of a common year', body: { date: '2027-02-29' }, error: DATE_INVALID, path: 'date' },
    { name: 'numeric notes', body: { notes: 42 }, error: 'Las notas deben ser texto', path: 'notes' },
    { name: 'a numeric photo source', body: { photoSource: 42 }, error: 'photoSource debe ser texto', path: 'photoSource' },
    { name: 'an unknown type on an unknown id', body: { type: 'X' }, error: TYPE_INVALID, path: 'type', id: () => 99999999 },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      const before = {
        row: await absenceRow(fx.absenceId),
        events: await eventsCount(fx.institutionId),
      };

      const id = c.id ? c.id(fx) : fx.absenceId;
      const res = await request(fx, 'PUT', `/api/absences/${id}`, { body: c.body });
      assertValidationIssue(res, 'body', c.path, c.error);

      assert.deepEqual(await absenceRow(fx.absenceId), before.row, 'the absence is unchanged');
      assert.equal(await eventsCount(fx.institutionId), before.events, 'no event was recorded');
    });
  }
});

// ─────────────────────────────────────────────────────────────────────
// The 400s that need the database
// ─────────────────────────────────────────────────────────────────────
test('a range without business days keeps its 400 without issues', async () => {
  const fx = await createFixture();

  const res = await request(fx, 'POST', '/api/absences', {
    body: { enrollmentId: fx.enrollmentId, type: 'F', dateFrom: '2026-03-07', dateTo: '2026-03-08' },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body?.error, 'El rango no contiene días hábiles');
  assert.equal(res.body?.issues, undefined, 'the answer carries no issues');
});

// ─────────────────────────────────────────────────────────────────────
// The filters of the justification list
// ─────────────────────────────────────────────────────────────────────
test('a filter of the justification list that is not valid is rejected', async (t) => {
  for (const name of ['enrollment_id', 'course_id', 'academic_year_id']) {
    for (const value of ['abc', '0']) {
      await t.test(`${name}=${value}`, async () => {
        const fx = await createFixture();
        const res = await request(fx, 'GET', `/api/justifications?${name}=${value}`);
        assertValidationIssue(res, 'query', name, `${name} debe ser un entero positivo`);
      });
    }
  }

  await t.test('date_from=2026/03/01', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/justifications?date_from=2026/03/01');
    assertValidationIssue(res, 'query', 'date_from', 'date_from debe tener formato YYYY-MM-DD');
  });

  await t.test('date_to=03-31-2026', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/justifications?date_to=03-31-2026');
    assertValidationIssue(res, 'query', 'date_to', 'date_to debe tener formato YYYY-MM-DD');
  });

  await t.test('an inverted range', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/justifications?date_from=2026-04-01&date_to=2026-03-01');
    assertValidationIssue(res, 'query', 'date_from', 'date_from debe ser menor o igual a date_to');
  });
});

test('a valid filter of the justification list keeps the list of today', async (t) => {
  await t.test('an empty parameter is ignored', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/justifications?course_id=&date_from=');
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1, 'the list is not filtered');
  });

  await t.test('a repeated parameter uses its first value', async () => {
    const fx = await createFixture();

    const mine = await request(fx, 'GET', `/api/justifications?course_id=${fx.courseId}&course_id=99999999`);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.length, 1, 'the first value filters');

    const other = await request(fx, 'GET', `/api/justifications?course_id=99999999&course_id=${fx.courseId}`);
    assert.equal(other.status, 200);
    assert.equal(other.body.length, 0, 'the second value is not the one used');
  });
});

// ─────────────────────────────────────────────────────────────────────
// The body of a justification creation
// ─────────────────────────────────────────────────────────────────────
test('a justification creation body that is not valid is rejected and writes nothing', async (t) => {
  const REASON_REQUIRED = 'El motivo de la justificación es obligatorio';
  const ABSENCES_REQUIRED = 'Debe seleccionar al menos una falta';
  const ABSENCE_IDS_INVALID = 'absenceIds debe contener ids enteros positivos';

  const cases: Array<{ name: string; body?: unknown; error: string; path: string }> = [
    { name: 'no body at all', body: undefined, error: 'El cuerpo de la solicitud debe ser un objeto JSON', path: '' },
    { name: 'a missing enrollmentId', body: { reason: 'Motivo', absenceIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a null enrollmentId', body: { enrollmentId: null, reason: 'Motivo', absenceIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a numeric string enrollmentId', body: { enrollmentId: '12', reason: 'Motivo', absenceIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a zero enrollmentId', body: { enrollmentId: 0, reason: 'Motivo', absenceIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a decimal enrollmentId', body: { enrollmentId: 1.5, reason: 'Motivo', absenceIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a missing reason', body: { enrollmentId: 1, absenceIds: [1] }, error: REASON_REQUIRED, path: 'reason' },
    { name: 'a null reason', body: { enrollmentId: 1, reason: null, absenceIds: [1] }, error: REASON_REQUIRED, path: 'reason' },
    { name: 'a numeric reason', body: { enrollmentId: 1, reason: 42, absenceIds: [1] }, error: REASON_REQUIRED, path: 'reason' },
    { name: 'an empty reason', body: { enrollmentId: 1, reason: '', absenceIds: [1] }, error: REASON_REQUIRED, path: 'reason' },
    { name: 'a blank reason', body: { enrollmentId: 1, reason: '   ', absenceIds: [1] }, error: REASON_REQUIRED, path: 'reason' },
    { name: 'a numeric notifiedBy', body: { enrollmentId: 1, reason: 'Motivo', notifiedBy: 42, absenceIds: [1] }, error: 'notifiedBy debe ser texto', path: 'notifiedBy' },
    { name: 'missing absenceIds', body: { enrollmentId: 1, reason: 'Motivo' }, error: ABSENCES_REQUIRED, path: 'absenceIds' },
    { name: 'absenceIds that is not an array', body: { enrollmentId: 1, reason: 'Motivo', absenceIds: 5 }, error: ABSENCES_REQUIRED, path: 'absenceIds' },
    { name: 'an empty absenceIds', body: { enrollmentId: 1, reason: 'Motivo', absenceIds: [] }, error: ABSENCES_REQUIRED, path: 'absenceIds' },
    { name: 'a zero inside absenceIds', body: { enrollmentId: 1, reason: 'Motivo', absenceIds: [0] }, error: ABSENCE_IDS_INVALID, path: 'absenceIds.0' },
    { name: 'a numeric string inside absenceIds', body: { enrollmentId: 1, reason: 'Motivo', absenceIds: ['5'] }, error: ABSENCE_IDS_INVALID, path: 'absenceIds.0' },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      const before = {
        justifications: await justificationRows(fx.institutionId),
        events: await eventsCount(fx.institutionId),
      };

      const res = await request(fx, 'POST', '/api/justifications', { body: c.body });
      assertValidationIssue(res, 'body', c.path, c.error);

      assert.deepEqual(await justificationRows(fx.institutionId), before.justifications, 'no justification was created');
      assert.equal(await eventsCount(fx.institutionId), before.events, 'no event was recorded');
    });
  }

  await t.test('a valid body creates the justification and its link', async () => {
    const fx = await createFixture();
    const absenceId = await insertAbsence(fx, fx.enrollmentId, '2026-03-03', 'F');

    const res = await request(fx, 'POST', '/api/justifications', {
      body: { enrollmentId: fx.enrollmentId, reason: 'Motivo', absenceIds: [absenceId] },
    });
    assert.equal(res.status, 201);
    assert.deepEqual(await justificationLinks(res.body.id), [absenceId]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// The body of a justification edit
// ─────────────────────────────────────────────────────────────────────
test('a justification edit body that is not valid is rejected and changes nothing', async (t) => {
  const ABSENCES_REQUIRED = 'Debe seleccionar al menos una falta';
  const ABSENCE_IDS_INVALID = 'absenceIds debe contener ids enteros positivos';

  const cases: Array<{ name: string; body: unknown; error: string; path: string }> = [
    { name: 'a numeric reason', body: { reason: 42 }, error: 'El motivo debe ser texto', path: 'reason' },
    { name: 'a null reason', body: { reason: null }, error: 'El motivo debe ser texto', path: 'reason' },
    { name: 'a numeric notifiedBy', body: { notifiedBy: 42 }, error: 'notifiedBy debe ser texto', path: 'notifiedBy' },
    { name: 'an empty absenceIds', body: { absenceIds: [] }, error: ABSENCES_REQUIRED, path: 'absenceIds' },
    { name: 'a zero inside absenceIds', body: { absenceIds: [0] }, error: ABSENCE_IDS_INVALID, path: 'absenceIds.0' },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      const before = {
        justifications: await justificationRows(fx.institutionId),
        links: await justificationLinks(fx.justificationId),
        events: await eventsCount(fx.institutionId),
      };

      const res = await request(fx, 'PUT', `/api/justifications/${fx.justificationId}`, { body: c.body });
      assertValidationIssue(res, 'body', c.path, c.error);

      assert.deepEqual(await justificationRows(fx.institutionId), before.justifications, 'the justification is unchanged');
      assert.deepEqual(await justificationLinks(fx.justificationId), before.links, 'the links are unchanged');
      assert.equal(await eventsCount(fx.institutionId), before.events, 'no event was recorded');
    });
  }

  await t.test('an empty reason leaves the reason unchanged', async () => {
    const fx = await createFixture();
    const before = await justificationRows(fx.institutionId);

    const res = await request(fx, 'PUT', `/api/justifications/${fx.justificationId}`, { body: { reason: '' } });
    assert.equal(res.status, 200);

    assert.deepEqual(await justificationRows(fx.institutionId), before, 'the reason is unchanged');
  });
});

test('an absence of another enrollment keeps its 400 without issues', async () => {
  const fx = await createFixture();
  const foreignAbsenceId = await insertAbsence(fx, fx.otherEnrollmentId, '2026-03-03', 'F');

  const res = await request(fx, 'POST', '/api/justifications', {
    body: { enrollmentId: fx.enrollmentId, reason: 'Motivo', absenceIds: [foreignAbsenceId] },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body?.error, `Absence ${foreignAbsenceId} does not belong to this enrollment`);
  assert.equal(res.body?.issues, undefined, 'the answer carries no issues');
});

// ─────────────────────────────────────────────────────────────────────
// The filters of the citation list
// ─────────────────────────────────────────────────────────────────────
test('a filter of the citation list that is not valid is rejected', async (t) => {
  for (const name of ['course_id', 'academic_year_id', 'enrollment_id']) {
    for (const value of ['abc', '0']) {
      await t.test(`${name}=${value}`, async () => {
        const fx = await createFixture();
        const res = await request(fx, 'GET', `/api/citations?${name}=${value}`);
        assertValidationIssue(res, 'query', name, `${name} debe ser un entero positivo`);
      });
    }
  }

  await t.test('course_id without academic_year_id', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', `/api/citations?course_id=${fx.courseId}`);
    assertValidationIssue(res, 'query', 'academic_year_id', 'academic_year_id es requerido junto con course_id');
  });

  await t.test('neither course_id nor enrollment_id', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/citations');
    assertValidationIssue(res, 'query', '', 'Debe especificar course_id y academic_year_id, o enrollment_id');
  });

  await t.test('an unknown status with enrollment_id', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', `/api/citations?enrollment_id=${fx.enrollmentId}&status=open`);
    assertValidationIssue(res, 'query', 'status', "status debe ser 'pending' o 'closed'");
  });

  await t.test('an unknown status with course_id', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', `/api/citations?course_id=${fx.courseId}&academic_year_id=${fx.academicYearId}&status=open`);
    assertValidationIssue(res, 'query', 'status', "status debe ser 'pending' o 'closed'");
  });
});

test('an empty or repeated status of the citation list is read like the other filters', async (t) => {
  await t.test('an empty status lists the same citations as no status at all', async () => {
    const fx = await createFixture();

    const withoutStatus = await request(fx, 'GET', `/api/citations?enrollment_id=${fx.enrollmentId}`);
    const withEmptyStatus = await request(fx, 'GET', `/api/citations?enrollment_id=${fx.enrollmentId}&status=`);

    assert.equal(withoutStatus.status, 200);
    assert.equal(withEmptyStatus.status, 200);
    assert.deepEqual(withEmptyStatus.body, withoutStatus.body);
    assert.deepEqual(withEmptyStatus.body.map((c: any) => c.id), [fx.citationId]);
  });

  await t.test('a repeated status uses its first value', async () => {
    const fx = await createFixture();
    const closedCitationId = await insertRow(
      `INSERT INTO citations (institution_id, enrollment_id, guardian_id, date, time, status, observations, closed_at)
       VALUES ($1, $2, (SELECT guardian_id FROM enrollments WHERE id = $2), '2026-03-11', '08:10:00', 'closed', 'Cerrada', NOW()) RETURNING id`,
      [fx.institutionId, fx.enrollmentId],
    );

    const res = await request(fx, 'GET', `/api/citations?enrollment_id=${fx.enrollmentId}&status=closed&status=xx`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((c: any) => c.id), [closedCitationId]);
    assert.deepEqual(res.body.map((c: any) => c.status), ['closed']);
  });

  await t.test('an unknown status is still rejected', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', `/api/citations?enrollment_id=${fx.enrollmentId}&status=open`);
    assertValidationIssue(res, 'query', 'status', "status debe ser 'pending' o 'closed'");
  });
});

test('a valid filter of the citation list keeps the list of today', async () => {
  const fx = await createFixture();

  const res = await request(
    fx,
    'GET',
    `/api/citations?course_id=${fx.courseId}&academic_year_id=${fx.academicYearId}&enrollment_id=${fx.enrollmentId}`,
  );

  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body), 'the roster of the course comes back');
  const mine = res.body.find((r: any) => Number(r.enrollmentId) === fx.enrollmentId);
  assert.ok(mine, 'the enrollment of the course is in the roster');
  assert.equal(mine.citations.length, 1, 'its citations come with the roster');
});

// ─────────────────────────────────────────────────────────────────────
// The body of a citation creation
// ─────────────────────────────────────────────────────────────────────
test('a citation creation body that is not valid is rejected and writes nothing', async (t) => {
  const TIME_REQUIRED = 'El campo time es obligatorio';
  const TIME_FORMAT = 'El campo time debe tener formato HH:MM';
  const DATE_REQUIRED = 'El campo date es obligatorio';
  const DATE_FORMAT = 'El campo date debe tener formato YYYY-MM-DD';
  const REASONS_REQUIRED = 'Debe seleccionar al menos un motivo';
  const REASON_IDS_INVALID = 'reasonIds debe contener ids enteros positivos';

  const valid = (fx: Fixture) => ({
    time: '10:00',
    date: '2026-04-20',
    enrollmentId: fx.enrollmentId,
    reasonIds: [fx.citationReasonId],
    observations: 'Observación',
  });

  const cases: Array<{ name: string; body?: unknown; error: string; path: string }> = [
    { name: 'no body at all', body: undefined, error: 'El cuerpo de la solicitud debe ser un objeto JSON', path: '' },
    { name: 'a missing time', body: { date: '2026-04-20', enrollmentId: 1, reasonIds: [1] }, error: TIME_REQUIRED, path: 'time' },
    { name: 'a null time', body: { time: null, date: '2026-04-20', enrollmentId: 1, reasonIds: [1] }, error: TIME_REQUIRED, path: 'time' },
    { name: 'an empty time', body: { time: '', date: '2026-04-20', enrollmentId: 1, reasonIds: [1] }, error: TIME_REQUIRED, path: 'time' },
    { name: 'a time of the morning', body: { time: '9am', date: '2026-04-20', enrollmentId: 1, reasonIds: [1] }, error: TIME_FORMAT, path: 'time' },
    { name: 'an hour out of range', body: { time: '25:00', date: '2026-04-20', enrollmentId: 1, reasonIds: [1] }, error: TIME_FORMAT, path: 'time' },
    { name: 'a minute out of range', body: { time: '09:60', date: '2026-04-20', enrollmentId: 1, reasonIds: [1] }, error: TIME_FORMAT, path: 'time' },
    { name: 'a missing date', body: { time: '10:00', enrollmentId: 1, reasonIds: [1] }, error: DATE_REQUIRED, path: 'date' },
    { name: 'a null date', body: { time: '10:00', date: null, enrollmentId: 1, reasonIds: [1] }, error: DATE_REQUIRED, path: 'date' },
    { name: 'an empty date', body: { time: '10:00', date: '', enrollmentId: 1, reasonIds: [1] }, error: DATE_REQUIRED, path: 'date' },
    { name: 'a date with slashes', body: { time: '10:00', date: '2026/03/02', enrollmentId: 1, reasonIds: [1] }, error: DATE_FORMAT, path: 'date' },
    { name: 'a date that does not exist', body: { time: '10:00', date: '2026-02-30', enrollmentId: 1, reasonIds: [1] }, error: DATE_FORMAT, path: 'date' },
    { name: 'a missing enrollmentId', body: { time: '10:00', date: '2026-04-20', reasonIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a null enrollmentId', body: { time: '10:00', date: '2026-04-20', enrollmentId: null, reasonIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a numeric string enrollmentId', body: { time: '10:00', date: '2026-04-20', enrollmentId: '12', reasonIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a zero enrollmentId', body: { time: '10:00', date: '2026-04-20', enrollmentId: 0, reasonIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'a decimal enrollmentId', body: { time: '10:00', date: '2026-04-20', enrollmentId: 1.5, reasonIds: [1] }, error: 'La matrícula es obligatoria', path: 'enrollmentId' },
    { name: 'missing reasonIds', body: { time: '10:00', date: '2026-04-20', enrollmentId: 1 }, error: REASONS_REQUIRED, path: 'reasonIds' },
    { name: 'reasonIds that is not an array', body: { time: '10:00', date: '2026-04-20', enrollmentId: 1, reasonIds: 5 }, error: REASONS_REQUIRED, path: 'reasonIds' },
    { name: 'an empty reasonIds', body: { time: '10:00', date: '2026-04-20', enrollmentId: 1, reasonIds: [] }, error: REASONS_REQUIRED, path: 'reasonIds' },
    { name: 'a zero inside reasonIds', body: { time: '10:00', date: '2026-04-20', enrollmentId: 1, reasonIds: [0] }, error: REASON_IDS_INVALID, path: 'reasonIds.0' },
    { name: 'a numeric string inside reasonIds', body: { time: '10:00', date: '2026-04-20', enrollmentId: 1, reasonIds: ['3'] }, error: REASON_IDS_INVALID, path: 'reasonIds.0' },
    { name: 'numeric observations', body: { time: '10:00', date: '2026-04-20', enrollmentId: 1, reasonIds: [1], observations: 42 }, error: 'Las observaciones deben ser texto', path: 'observations' },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      const before = {
        citations: await citationRows(fx.institutionId),
        events: await eventsCount(fx.institutionId),
      };

      const res = await request(fx, 'POST', '/api/citations', { body: c.body });
      assertValidationIssue(res, 'body', c.path, c.error);

      assert.deepEqual(await citationRows(fx.institutionId), before.citations, 'no citation was created');
      assert.equal(await eventsCount(fx.institutionId), before.events, 'no event was recorded');
    });
  }

  await t.test('a missing time and a missing date report both, the time first', async () => {
    const fx = await createFixture();
    const before = {
      citations: await citationRows(fx.institutionId),
      events: await eventsCount(fx.institutionId),
    };

    const res = await request(fx, 'POST', '/api/citations', {
      body: { enrollmentId: fx.enrollmentId, reasonIds: [fx.citationReasonId] },
    });

    assert.equal(res.status, 400);
    assert.equal(res.body?.error, TIME_REQUIRED);
    assert.deepEqual(res.body.issues.map((i: any) => i.path), ['time', 'date']);

    assert.deepEqual(await citationRows(fx.institutionId), before.citations, 'no citation was created');
    assert.equal(await eventsCount(fx.institutionId), before.events, 'no event was recorded');
  });

  await t.test('a valid body creates the citation and its reason link', async () => {
    const fx = await createFixture();

    const res = await request(fx, 'POST', '/api/citations', { body: valid(fx) });
    assert.equal(res.status, 201);
    assert.deepEqual(await citationLinks(res.body.id), [fx.citationReasonId]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// The body of a citation edit
// ─────────────────────────────────────────────────────────────────────
test('a citation edit body that is not valid is rejected and changes nothing', async (t) => {
  const TIME_EMPTY = 'El campo time no puede estar vacío';
  const TIME_FORMAT = 'El campo time debe tener formato HH:MM';
  const DATE_FORMAT = 'El campo date debe tener formato YYYY-MM-DD';
  const REASONS_REQUIRED = 'Debe seleccionar al menos un motivo';
  const REASON_IDS_INVALID = 'reasonIds debe contener ids enteros positivos';

  const cases: Array<{ name: string; body: unknown; error: string; path: string }> = [
    { name: 'an empty time', body: { time: '' }, error: TIME_EMPTY, path: 'time' },
    { name: 'a null time', body: { time: null }, error: TIME_EMPTY, path: 'time' },
    { name: 'a time of the morning', body: { time: '9am' }, error: TIME_FORMAT, path: 'time' },
    { name: 'an empty date', body: { date: '' }, error: DATE_FORMAT, path: 'date' },
    { name: 'a null date', body: { date: null }, error: DATE_FORMAT, path: 'date' },
    { name: 'a date that does not exist', body: { date: '2026-02-30' }, error: DATE_FORMAT, path: 'date' },
    { name: 'an empty reasonIds', body: { reasonIds: [] }, error: REASONS_REQUIRED, path: 'reasonIds' },
    { name: 'a zero inside reasonIds', body: { reasonIds: [0] }, error: REASON_IDS_INVALID, path: 'reasonIds.0' },
    { name: 'numeric observations', body: { observations: 42 }, error: 'Las observaciones deben ser texto', path: 'observations' },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const fx = await createFixture();
      const before = {
        citations: await citationRows(fx.institutionId),
        links: await citationLinks(fx.citationId),
        events: await eventsCount(fx.institutionId),
      };

      const res = await request(fx, 'PUT', `/api/citations/${fx.citationId}`, { body: c.body });
      assertValidationIssue(res, 'body', c.path, c.error);

      assert.deepEqual(await citationRows(fx.institutionId), before.citations, 'the citation is unchanged');
      assert.deepEqual(await citationLinks(fx.citationId), before.links, 'its reasons are unchanged');
      assert.equal(await eventsCount(fx.institutionId), before.events, 'no event was recorded');
    });
  }

  await t.test('the stored time with seconds is accepted', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'PUT', `/api/citations/${fx.citationId}`, { body: { time: '07:55:00' } });
    assert.equal(res.status, 200);
  });
});

test('an enrollment without a guardian keeps its 400 without issues', async () => {
  const fx = await createFixture();

  const res = await request(fx, 'POST', '/api/citations', {
    body: {
      time: '10:00',
      date: '2026-04-20',
      enrollmentId: fx.noGuardianEnrollmentId,
      reasonIds: [fx.citationReasonId],
    },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body?.error, 'La matrícula no tiene representante asignado');
  assert.equal(res.body?.issues, undefined, 'the answer carries no issues');
});

// ─────────────────────────────────────────────────────────────────────
// The attachment upload
// ─────────────────────────────────────────────────────────────────────
test('an upload without a file is rejected in the validation format and writes nothing', async (t) => {
  for (const [name, url, table, column, id] of [
    ['a justification', '/api/justifications/{id}/attachments', 'justification_attachments', 'justification_id', 'justificationId'],
    ['a citation', '/api/citations/{id}/attachments', 'citation_attachments', 'citation_id', 'citationId'],
  ] as Array<[string, string, string, string, 'justificationId' | 'citationId']>) {
    await t.test(name, async () => {
      const fx = await createFixture();
      const recordId = fx[id];

      const res = await upload(fx, url.replace('{id}', String(recordId)), [], { note: 'sin archivo' });

      assert.equal(res.status, 400);
      assert.equal(res.body?.error, 'Debe adjuntar al menos un archivo');
      assert.equal(res.body.issues[0].location, 'body');
      assert.equal(res.body.issues[0].path, 'files');

      const rows = await AppDataSource.query(
        `SELECT id FROM ${table} WHERE ${column} = $1`,
        [recordId],
      );
      assert.deepEqual(rows, [], 'no attachment row was written');
    });
  }
});

test('an upload with one file keeps the answer of today', async () => {
  const fx = await createFixture();

  for (const url of [
    `/api/justifications/${fx.justificationId}/attachments`,
    `/api/citations/${fx.citationId}/attachments`,
  ]) {
    const res = await upload(fx, url, [{ field: 'files', file: pdfFile() }]);
    assert.equal(res.status, 201, url);
    assert.equal(res.body.length, 1, 'one attachment comes back');
    assert.ok(String(res.body[0].url).startsWith('/api/uploads/'), 'the attachment carries its url');
  }
});

test('an attachment that does not exist answers 404 in Spanish', async () => {
  const fx = await createFixture();

  for (const url of [
    `/api/justifications/${fx.justificationId}/attachments/99999999`,
    `/api/citations/${fx.citationId}/attachments/99999999`,
  ]) {
    const res = await request(fx, 'DELETE', url);
    assert.equal(res.status, 404, url);
    assert.equal(res.body?.error, 'Adjunto no encontrado', url);
  }
});

// ─────────────────────────────────────────────────────────────────────
// The id of the reason catalogs
// ─────────────────────────────────────────────────────────────────────
test('an id of a reason catalog that is not a positive integer is rejected and changes nothing', async (t) => {
  const catalogs: Array<{ table: 'citation_reasons' | 'withdrawal_reasons'; url: string; ids: string[]; body: unknown }> = [
    { table: 'citation_reasons', url: '/api/citation-reasons', ids: ['abc', '0', '1.5'], body: { name: 'Motivo nuevo' } },
    { table: 'withdrawal_reasons', url: '/api/withdrawal-reasons', ids: ['no-es-un-id', '0', '-3'], body: { name: 'Motivo nuevo' } },
  ];

  for (const catalog of catalogs) {
    for (const id of catalog.ids) {
      await t.test(`${catalog.url}/${id}`, async () => {
        const fx = await createFixture();
        const before = await reasonRows(catalog.table, fx.institutionId);
        const deletedBefore = await softDeletedCount(catalog.table, fx.institutionId);

        const put = await request(fx, 'PUT', `${catalog.url}/${id}`, { body: catalog.body });
        assertValidationIssue(put, 'params', 'id', ID_INVALID);

        const del = await request(fx, 'DELETE', `${catalog.url}/${id}`);
        assertValidationIssue(del, 'params', 'id', ID_INVALID);

        const after = await reasonRows(catalog.table, fx.institutionId);
        assert.deepEqual(
          after.map((r: any) => ({ name: r.name, description: r.description })),
          before.map((r: any) => ({ name: r.name, description: r.description })),
          'the reasons are unchanged',
        );
        assert.equal(
          await softDeletedCount(catalog.table, fx.institutionId),
          deletedBefore,
          'no reason was soft-deleted',
        );
      });
    }
  }
});

test('a valid id of a reason catalog that does not exist keeps the 404 of today', async () => {
  const fx = await createFixture();

  for (const [url, error] of [
    ['/api/citation-reasons/99999999', 'Motivo de citación no encontrado'],
    ['/api/withdrawal-reasons/99999999', 'Motivo de retiro no encontrado'],
  ]) {
    const put = await request(fx, 'PUT', url, { body: { name: 'Motivo nuevo' } });
    assert.equal(put.status, 404, `PUT ${url}`);
    assert.equal(put.body?.error, error);

    const del = await request(fx, 'DELETE', url);
    assert.equal(del.status, 404, `DELETE ${url}`);
    assert.equal(del.body?.error, error);
  }
});

// ─────────────────────────────────────────────────────────────────────
// The filter of the withdrawal reason list
// ─────────────────────────────────────────────────────────────────────
test('the include_inactive filter of the withdrawal reasons is validated', async (t) => {
  await t.test('the values that mean yes list the deleted reasons too', async () => {
    const fx = await createFixture();
    for (const value of ['1', 'true', 'TRUE', 'True']) {
      const res = await request(fx, 'GET', `/api/withdrawal-reasons?include_inactive=${value}`);
      assert.equal(res.status, 200, value);
      assert.deepEqual(res.body.map((r: any) => r.name), ['Activo', 'Eliminado'], value);
    }
  });

  await t.test('the values that mean no list the active reasons only', async () => {
    const fx = await createFixture();
    for (const value of ['0', 'false', 'FALSE']) {
      const res = await request(fx, 'GET', `/api/withdrawal-reasons?include_inactive=${value}`);
      assert.equal(res.status, 200, value);
      assert.deepEqual(res.body.map((r: any) => r.name), ['Activo'], value);
    }
  });

  await t.test('no parameter and an empty one list the active reasons only', async () => {
    const fx = await createFixture();
    for (const query of ['', '?include_inactive=']) {
      const res = await request(fx, 'GET', `/api/withdrawal-reasons${query}`);
      assert.equal(res.status, 200, query);
      assert.deepEqual(res.body.map((r: any) => r.name), ['Activo'], query);
    }
  });

  await t.test('any other value is rejected', async () => {
    const fx = await createFixture();
    for (const value of ['yes', 'no', '2']) {
      const res = await request(fx, 'GET', `/api/withdrawal-reasons?include_inactive=${value}`);
      assertValidationIssue(res, 'query', 'include_inactive', "include_inactive debe ser 'true', 'false', '1' o '0'");
    }
  });

  await t.test('a repeated parameter uses its first value', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/withdrawal-reasons?include_inactive=1&include_inactive=0');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((r: any) => r.name), ['Activo', 'Eliminado']);
  });

  await t.test('the citation reason list ignores the parameter', async () => {
    const fx = await createFixture();
    const res = await request(fx, 'GET', '/api/citation-reasons?include_inactive=yes');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((r: any) => r.name), ['Llegada tarde']);
  });
});
