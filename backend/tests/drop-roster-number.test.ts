import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { AddressInfo } from 'net';
import * as XLSX from 'xlsx';
import { AppDataSource } from '../src/data-source';
import authRouter from '../src/controllers/auth.controller';
import absenceRouter from '../src/controllers/absence.controller';
import enrollmentRouter from '../src/controllers/enrollment.controller';
import importRouter from '../src/controllers/import.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { AcademicYear } from '../src/entities/AcademicYear';
import { Course } from '../src/entities/Course';
import { Enrollment } from '../src/entities/Enrollment';
import { Institution } from '../src/entities/Institution';
import { Student } from '../src/entities/Student';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_FILE = '35_drop_enrollments_roster_number.sql';

const TEST_INST_PREFIX = '__test_drn_inst_';
const TEST_USER_PREFIX = 'testuser_drn_';

const YEAR_START = '2026-01-01';
const YEAR_END = '2026-12-31';

// The class of the fixture, in the order of the list: the number of a
// student is the position of its name.
const CLASS_NAMES = ['ALVAREZ JUAN', 'CARDENAS BRUNO', 'PEREZ MARIA'];

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;

let counter = 0;

// The columns of the enrollment table before and after the migration runs.
let columnsBeforeMigration: string[] = [];
let columnsAfterMigration: string[] = [];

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

function migrationSql(filename: string): string {
  return fs.readFileSync(migrationPath(filename), 'utf8');
}

async function columnNames(tableName: string): Promise<string[]> {
  const rows = await AppDataSource.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = $1
      ORDER BY ordinal_position`,
    [tableName],
  );
  return rows.map((r: any) => r.column_name);
}

// The shape of the table and of the views, to tell that a second run of the
// migration changes nothing.
async function schemaSnapshot(): Promise<{ columns: string[]; views: Record<string, string> }> {
  const rows = await AppDataSource.query(
    `SELECT viewname, definition FROM pg_views
      WHERE schemaname = current_schema()
        AND viewname IN ('v_enrollments_detail', 'v_absences_detail')
      ORDER BY viewname`,
  );
  return {
    columns: await columnNames('enrollments'),
    views: Object.fromEntries(rows.map((r: any) => [r.viewname, r.definition])),
  };
}

// The number of the list is not stored: while the column is in place the row
// keeps it empty, and once the migration removes it there is nothing left to
// read.
async function storedNumberOf(enrollmentId: number): Promise<unknown> {
  const columns = await columnNames('enrollments');
  if (!columns.includes('roster_number')) return undefined;
  const [row] = await AppDataSource.query(
    `SELECT roster_number FROM enrollments WHERE id = $1`,
    [enrollmentId],
  );
  return row ? row.roster_number : null;
}

async function cleanup(): Promise<void> {
  const inst = [`${TEST_INST_PREFIX}%`];

  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
      inst,
    );
  });

  await AppDataSource.query(
    `DELETE FROM student_withdrawals WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM absences WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM guardians WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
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
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

async function createTestInstitution(): Promise<Institution> {
  const repo = AppDataSource.getRepository(Institution);
  return repo.save(repo.create({
    name: uniqueName(TEST_INST_PREFIX),
    isActive: true,
    logoUrl: null,
    primaryColor: null,
    secondaryColor: null,
  }));
}

async function createCourse(institutionId: number): Promise<Course> {
  const repo = AppDataSource.getRepository(Course);
  return repo.save(repo.create({
    name: uniqueName('__test_drn_course_'),
    fullName: null,
    section: null,
    institutionId,
    shift: 'MATUTINA',
    isActive: true,
    deletedAt: null,
  }));
}

async function createAcademicYear(institutionId: number): Promise<AcademicYear> {
  const repo = AppDataSource.getRepository(AcademicYear);
  return repo.save(repo.create({
    name: uniqueName('y'),
    institutionId,
    startDate: YEAR_START,
    endDate: YEAR_END,
    isActive: true,
    deletedAt: null,
  }));
}

async function createStudent(institutionId: number, name: string): Promise<Student> {
  const repo = AppDataSource.getRepository(Student);
  return repo.save(repo.create({
    idNumber: null,
    name,
    institutionId,
    gender: null,
    birthDate: null,
    isActive: true,
    deletedAt: null,
  }));
}

async function createEnrollment(
  institutionId: number,
  studentId: number,
  courseId: number,
  academicYearId: number,
): Promise<Enrollment> {
  const repo = AppDataSource.getRepository(Enrollment);
  return repo.save(repo.create({
    studentId,
    courseId,
    academicYearId,
    institutionId,
    guardianId: null,
    studentPhone: null,
    studentEmail: null,
    createdByUserId: null,
    isActive: true,
    deletedAt: null,
  }));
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

const ROSTER_HEADERS = [
  'N°', 'CEDULA', 'APELLIDOS', 'SEXO', 'NACIMIENTO',
  'REPRESENTANTE LEGAL', 'TELEFONO ESTUDIANTE', 'CORREO ESTUDIANTE',
  'TELEFONO REPRESENTANTE', 'CORREO REPRESENTANTE',
];

// The roster sheet reads its headers on the sixth row, as the importer expects.
function rosterWorkbook(sheetName: string, headers: string[], rows: any[][]): Buffer {
  const sheet: any[][] = [['NOMINA']];
  while (sheet.length < 5) sheet.push([]);
  sheet.push(headers);
  for (const row of rows) sheet.push(row);
  const ws = XLSX.utils.aoa_to_sheet(sheet);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

async function postRoster(
  buffer: Buffer,
  token: string,
  institutionId: number,
): Promise<{ status: number; body: any }> {
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(buffer)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'nomina.xlsx',
  );
  const res = await fetch(`${baseUrl}/api/import/roster`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Institution-Id': String(institutionId),
    },
    body: form,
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

interface Fixture {
  institution: Institution;
  year: AcademicYear;
  course: Course;
  token: string;
  enrollments: Enrollment[];
  students: Student[];
  // A student of the institution without an enrollment of the class.
  freeStudent: Student;
}

async function createFixture(): Promise<Fixture> {
  const institution = await createTestInstitution();
  const year = await createAcademicYear(institution.id);
  const course = await createCourse(institution.id);

  const students: Student[] = [];
  const enrollments: Enrollment[] = [];
  for (const name of CLASS_NAMES) {
    const student = await createStudent(institution.id, name);
    students.push(student);
    enrollments.push(await createEnrollment(institution.id, student.id, course.id, year.id));
  }

  // Its name comes before the ones of the class, so the enrollment it gets
  // is the first of the list.
  const freeStudent = await createStudent(institution.id, 'ALVAREZ ANA');

  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });

  return { institution, year, course, token, enrollments, students, freeStudent };
}

async function eventsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    // The summary of the import is not one of the events of the rows: the
    // assertions of this file are about the rows.
    `SELECT event_type, entity_id, payload FROM domain_events
      WHERE institution_id = $1 AND event_type <> 'RosterImported' ORDER BY id`,
    [institutionId],
  );
}

before(async () => {
  await AppDataSource.initialize();

  // The migration is applied for real: the database the whole suite shares
  // is left in the migrated shape, which is the state the deployment
  // reaches. The app runs on the pool and not on a transaction, so the only
  // way the endpoints can answer over the migrated views is for the
  // migration to be applied to the database itself.
  columnsBeforeMigration = await columnNames('enrollments');
  await AppDataSource.query(migrationSql(MIGRATION_FILE));
  columnsAfterMigration = await columnNames('enrollments');

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/auth', authRouter);
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/absences', absenceRouter);
  app.use('/api/enrollments', enrollmentRouter);
  app.use('/api/import', importRouter);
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
// The migration that removes the column
// ─────────────────────────────────────────────────────────────────────
test('the migration removes the column of the number of the list', async (t) => {
  await t.test('the table and the views lose the column and keep working', async () => {
    const fx = await createFixture();

    assert.ok(
      !columnsAfterMigration.includes('roster_number'),
      `the column of the number of the list is gone: ${columnsAfterMigration.join(', ')}`,
    );
    assert.deepEqual(
      columnsAfterMigration.filter(c => c !== 'roster_number'),
      columnsBeforeMigration.filter(c => c !== 'roster_number'),
      'the migration takes no other column away',
    );

    const rosterView = await columnNames('v_enrollments_detail');
    assert.ok(!rosterView.includes('roster_number'), 'the roster view does not project the column');
    const absencesView = await columnNames('v_absences_detail');
    assert.ok(!absencesView.includes('roster_number'), 'the view of the absences does not project it');

    const listed = await AppDataSource.query(
      `SELECT enrollment_id FROM v_enrollments_detail WHERE institution_id = $1 ORDER BY enrollment_id`,
      [fx.institution.id],
    );
    assert.equal(listed.length, fx.enrollments.length, 'the roster view still lists the class');
  });

  await t.test('it can be applied twice without changing anything', async () => {
    const before = await schemaSnapshot();
    await AppDataSource.query(migrationSql(MIGRATION_FILE));
    await AppDataSource.query(migrationSql(MIGRATION_FILE));
    assert.deepEqual(await schemaSnapshot(), before, 'the second run changed nothing');
  });
});

// ─────────────────────────────────────────────────────────────────────
// The API on the migrated schema
// ─────────────────────────────────────────────────────────────────────
test('the API answers with the number of the class list on the migrated schema', async (t) => {
  await t.test('the enrollment listing answers with the computed number', async () => {
    const fx = await createFixture();

    const listed = await request('GET', '/api/enrollments', {
      token: fx.token,
      institutionId: fx.institution.id,
    });
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    assert.equal(listed.body.length, fx.enrollments.length, 'the listing has the class');
    assert.deepEqual(
      listed.body.map((r: any) => r.fullName),
      CLASS_NAMES,
      'the class is in the order of the list',
    );
    assert.deepEqual(
      listed.body.map((r: any) => r.rosterNumber),
      [1, 2, 3],
      'the number of the class is computed',
    );
  });

  await t.test('the absence listing answers with the computed number', async () => {
    const fx = await createFixture();
    await AppDataSource.query(
      `INSERT INTO absences (enrollment_id, institution_id, date, type, is_active)
       VALUES ($1, $2, '2026-03-02', 'F', true)`,
      [fx.enrollments[1].id, fx.institution.id],
    );

    const listed = await request('GET', '/api/absences', {
      token: fx.token,
      institutionId: fx.institution.id,
    });
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    assert.equal(listed.body.length, 1, 'the listing has the absence');
    assert.equal(listed.body[0].studentName, CLASS_NAMES[1], 'the absence is the one of the class');
    assert.equal(listed.body[0].rosterNumber, 2, 'the number of the class is computed');
  });
});

// ─────────────────────────────────────────────────────────────────────
// The enrollment API
// ─────────────────────────────────────────────────────────────────────
test('the enrollment API ignores the number of the list', async (t) => {
  await t.test('creating an enrollment ignores a number sent in the body', async () => {
    const fx = await createFixture();

    const created = await request('POST', '/api/enrollments', {
      token: fx.token,
      institutionId: fx.institution.id,
      body: {
        studentId: fx.freeStudent.id,
        courseId: fx.course.id,
        academicYearId: fx.year.id,
        rosterNumber: 9,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.rosterNumber, 1, 'the answer carries the number of the class list');

    const stored = await storedNumberOf(created.body.id);
    assert.ok(stored === null || stored === undefined, 'the number sent in the body was not stored');
  });

  await t.test('updating an enrollment ignores a number sent in the body', async () => {
    const fx = await createFixture();
    const enrollmentId = fx.enrollments[0].id;

    const updated = await request('PUT', `/api/enrollments/${enrollmentId}`, {
      token: fx.token,
      institutionId: fx.institution.id,
      body: { rosterNumber: 9 },
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.rosterNumber, 1, 'the answer carries the number of the class list');

    const stored = await storedNumberOf(enrollmentId);
    assert.ok(stored === null || stored === undefined, 'the number sent in the body was not stored');
    assert.equal((await eventsOf(fx.institution.id)).length, 0, 'the edit changed nothing');
  });

  await t.test('the audit snapshot of an enrollment carries no number', async () => {
    const fx = await createFixture();

    const created = await request('POST', '/api/enrollments', {
      token: fx.token,
      institutionId: fx.institution.id,
      body: {
        studentId: fx.freeStudent.id,
        courseId: fx.course.id,
        academicYearId: fx.year.id,
        rosterNumber: 9,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));

    const events = await eventsOf(fx.institution.id);
    assert.equal(events.length, 1, 'the creation left one event');
    const [event] = events;
    assert.equal(event.event_type, 'EnrollmentCreated');
    assert.ok(!('rosterNumber' in event.payload.after), 'the snapshot carries no number');
  });

  await t.test('the entity does not map the column of the number of the list', async () => {
    const metadata = AppDataSource.getMetadata(Enrollment);
    assert.ok(
      !metadata.columns.some(c => c.databaseName === 'roster_number'),
      'no column of the entity points at the number of the list',
    );
    assert.ok(
      !Object.keys(metadata.propertiesMap).includes('rosterNumber'),
      'no property of the entity carries the number of the list',
    );
  });
});

// ─────────────────────────────────────────────────────────────────────
// The roster import
// ─────────────────────────────────────────────────────────────────────
test('the roster import ignores the number of the sheet', async (t) => {
  await t.test('a sheet with a number column creates the enrollment without a number', async () => {
    const fx = await createFixture();
    const sheetName = uniqueName('__test_drn_course_');
    const workbook = rosterWorkbook(sheetName, ROSTER_HEADERS, [[
      7, '0991111111', 'ESTUDIANTE DE LA PLANILLA', 'M', '2010-05-04',
      'FAMILIAR DE PRUEBA', '0991111112', 'PLANILLA@EXAMPLE.COM', '0991111113', 'FAMILIAR@EXAMPLE.COM',
    ]]);

    const imported = await postRoster(workbook, fx.token, fx.institution.id);
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    assert.equal(imported.body.enrollmentsCreated, 1, 'the enrollment was created');
    assert.deepEqual(imported.body.errors, [], 'nothing failed');

    const rows = await AppDataSource.query(
      `SELECT id FROM enrollments WHERE institution_id = $1 AND student_id IN (
         SELECT id FROM students WHERE name = 'ESTUDIANTE DE LA PLANILLA')`,
      [fx.institution.id],
    );
    assert.equal(rows.length, 1, 'the enrollment is stored');

    const stored = await storedNumberOf(Number(rows[0].id));
    assert.ok(stored === null || stored === undefined, 'the number of the sheet was not stored');
  });

  await t.test('a second import with another number does not change the enrollment', async () => {
    const fx = await createFixture();
    const sheetName = uniqueName('__test_drn_course_');
    const row = [
      7, '0991111111', 'ESTUDIANTE DE LA PLANILLA', 'M', '2010-05-04',
      'FAMILIAR DE PRUEBA', '0991111112', 'PLANILLA@EXAMPLE.COM', '0991111113', 'FAMILIAR@EXAMPLE.COM',
    ];

    const first = await postRoster(
      rosterWorkbook(sheetName, ROSTER_HEADERS, [row]), fx.token, fx.institution.id,
    );
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.enrollmentsCreated, 1);

    const moved = [...row];
    moved[0] = 3;
    const second = await postRoster(
      rosterWorkbook(sheetName, ROSTER_HEADERS, [moved]), fx.token, fx.institution.id,
    );
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.enrollmentsUpdated, 0, 'the enrollment was not counted as updated');
    assert.deepEqual(second.body.errors, []);

    const rows = await AppDataSource.query(
      `SELECT id FROM enrollments WHERE institution_id = $1 AND student_id IN (
         SELECT id FROM students WHERE name = 'ESTUDIANTE DE LA PLANILLA')`,
      [fx.institution.id],
    );
    assert.equal(rows.length, 1, 'the enrollment is still the only one');

    const stored = await storedNumberOf(Number(rows[0].id));
    assert.ok(stored === null || stored === undefined, 'the number of the sheet was not stored');
  });
});
