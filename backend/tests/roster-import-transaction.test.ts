import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import * as XLSX from 'xlsx';
import { AppDataSource } from '../src/data-source';
import importRouter from '../src/controllers/import.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { AcademicYear } from '../src/entities/AcademicYear';
import { Course } from '../src/entities/Course';
import { Institution } from '../src/entities/Institution';
import { importRoster } from '../src/services/import.service';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_rit_inst_';
const TEST_USER_PREFIX = 'testuser_rit_';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;

let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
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
    `DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM guardians WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
}

async function createInstitutionWithYear(): Promise<{ institutionId: number; academicYearId: number }> {
  const instRepo = AppDataSource.getRepository(Institution);
  const institution = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX),
    isActive: true,
    logoUrl: null,
    primaryColor: null,
    secondaryColor: null,
  }));

  const yearRepo = AppDataSource.getRepository(AcademicYear);
  const year = await yearRepo.save(yearRepo.create({
    name: uniqueName('y'),
    institutionId: institution.id,
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    isActive: true,
    deletedAt: null,
  }));

  return { institutionId: institution.id, academicYearId: year.id };
}

// The course of a sheet: the import looks it up by the uppercased name of
// the tab, so the fixture has to create it with that same name.
async function createCourse(institutionId: number, name: string): Promise<Course> {
  const repo = AppDataSource.getRepository(Course);
  return repo.save(repo.create({
    name: name.toUpperCase(),
    fullName: null,
    section: null,
    institutionId,
    shift: 'MATUTINA',
    isActive: true,
    deletedAt: null,
  }));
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

// A workbook in the shape the import reads: the headers sit on the sixth
// row and the students on the rows below it.
function buildWorkbook(sheets: Array<{ name: string; rows: RosterRow[] }>): Buffer {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const aoa: any[][] = [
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
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheet.name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

// A trigger that rejects the event insert of one course: the sheet that
// writes that course has to roll back with its events.
async function installFailingEventTrigger(courseId: number): Promise<void> {
  await removeFailingEventTrigger();
  await AppDataSource.query(
    `CREATE OR REPLACE FUNCTION test_rit_fail_event() RETURNS trigger AS $$
     BEGIN
       IF (NEW.payload->'after'->>'courseId')::int = ${courseId} THEN
         RAISE EXCEPTION 'domain event insert failed';
       END IF;
       RETURN NEW;
     END;
     $$ LANGUAGE plpgsql`,
  );
  await AppDataSource.query(
    `CREATE TRIGGER trg_test_rit_fail_event
       BEFORE INSERT ON domain_events
       FOR EACH ROW EXECUTE FUNCTION test_rit_fail_event()`,
  );
}

async function removeFailingEventTrigger(): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_rit_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_rit_fail_event()`);
}

// A trigger that rejects the insert of one student: the row that writes it
// has to undo itself alone.
async function installFailingStudentTrigger(studentName: string): Promise<void> {
  await removeFailingStudentTrigger();
  const literal = studentName.replace(/'/g, `''`);
  await AppDataSource.query(
    `CREATE OR REPLACE FUNCTION test_rit_fail_student() RETURNS trigger AS $$
     BEGIN
       IF NEW.name = '${literal}' THEN
         RAISE EXCEPTION 'student insert failed';
       END IF;
       RETURN NEW;
     END;
     $$ LANGUAGE plpgsql`,
  );
  await AppDataSource.query(
    `CREATE TRIGGER trg_test_rit_fail_student
       BEFORE INSERT ON students
       FOR EACH ROW EXECUTE FUNCTION test_rit_fail_student()`,
  );
}

async function removeFailingStudentTrigger(): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_rit_fail_student ON students`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_rit_fail_student()`);
}

async function studentsOf(institutionId: number): Promise<Array<{ id: number; name: string }>> {
  return AppDataSource.query(
    `SELECT id, name FROM students WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function enrollmentsOf(institutionId: number): Promise<Array<{ id: number; course_id: number; student_id: number }>> {
  return AppDataSource.query(
    `SELECT id, course_id, student_id FROM enrollments WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function eventsOf(institutionId: number): Promise<Array<{ event_type: string; entity_type: string; entity_id: number; payload: any }>> {
  return AppDataSource.query(
    // The summary of the import is not one of the events of the rows: the
    // assertions of this file are about the rows.
    `SELECT event_type, entity_type, entity_id, payload FROM domain_events
      WHERE institution_id = $1 AND event_type <> 'RosterImported' ORDER BY id`,
    [institutionId],
  );
}

before(async () => {
  await AppDataSource.initialize();

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/import', importRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await removeFailingEventTrigger();
  await removeFailingStudentTrigger();
  await new Promise<void>((r) => server.close(() => r()));
  await cleanup();
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(cleanup);

test('every sheet of the workbook is committed on a transaction of its own', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = uniqueName('5TOA');
  const sheetB = uniqueName('6TOB');

  const buffer = buildWorkbook([
    { name: sheetA, rows: [
      { cedula: '0912345678', nombre: 'ALVAREZ JUAN', sexo: 'M', nacimiento: '01/02/2010' },
      { cedula: '0912345679', nombre: 'PEREZ MARIA', sexo: 'F', nacimiento: '03/04/2011' },
    ] },
    { name: sheetB, rows: [
      { cedula: '0912345680', nombre: 'GOMEZ LUIS', sexo: 'M', nacimiento: '05/06/2012' },
    ] },
  ]);

  const result = await importRoster(fx.institutionId, buffer);

  assert.deepEqual(result.errors, [], 'no sheet failed');
  assert.equal(result.coursesProcessed, 2, 'both sheets were processed');
  assert.equal(result.studentsCreated, 3);
  assert.equal(result.enrollmentsCreated, 3);

  const students = await studentsOf(fx.institutionId);
  assert.equal(students.length, 3, 'the rows of both sheets are in the database');

  const enrollments = await enrollmentsOf(fx.institutionId);
  assert.equal(enrollments.length, 3);
  const courseIds = new Set(enrollments.map(e => Number(e.course_id)));
  assert.equal(courseIds.size, 2, 'the enrollments of both sheets were written');

  const events = await eventsOf(fx.institutionId);
  assert.equal(events.length, 3, 'both sheets recorded their events');
  assert.ok(events.every(e => e.event_type === 'EnrollmentCreated'));
  const eventCourseIds = new Set(events.map(e => Number(e.payload?.after?.courseId)));
  assert.equal(eventCourseIds.size, 2, 'the events of both sheets were written');
});

test('a sheet whose events fail to be written is rolled back and the other sheet stays', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = uniqueName('5TOA');
  const sheetB = uniqueName('6TOB');
  const courseA = await createCourse(fx.institutionId, sheetA);
  const courseB = await createCourse(fx.institutionId, sheetB);

  const buffer = buildWorkbook([
    { name: sheetA, rows: [
      { cedula: '0923456789', nombre: 'ALVAREZ ANA', sexo: 'F' },
      { cedula: '0923456790', nombre: 'PEREZ CARLOS', sexo: 'M' },
    ] },
    { name: sheetB, rows: [
      { cedula: '0923456791', nombre: 'GOMEZ SOFIA', sexo: 'F' },
    ] },
  ]);

  await installFailingEventTrigger(courseA.id);
  let result: Awaited<ReturnType<typeof importRoster>>;
  try {
    result = await importRoster(fx.institutionId, buffer);
  } finally {
    await removeFailingEventTrigger();
  }

  assert.equal(result.errors.length, 1, 'the failed sheet is reported');
  assert.ok(
    result.errors[0].startsWith(`Hoja ${sheetA}: `),
    `the error names the tab of the file: ${result.errors[0]}`,
  );

  const students = await studentsOf(fx.institutionId);
  assert.equal(students.length, 1, 'only the rows of the sheet that committed are in the database');
  assert.equal(students[0].name, 'GOMEZ SOFIA');

  const enrollments = await enrollmentsOf(fx.institutionId);
  assert.equal(enrollments.length, 1);
  assert.equal(Number(enrollments[0].course_id), courseB.id, 'the enrollment of the failed sheet is gone');

  const events = await eventsOf(fx.institutionId);
  assert.equal(events.length, 1, 'the events of the failed sheet are gone');
  assert.equal(Number(events[0].payload?.after?.courseId), courseB.id);
});

test('the report counts only the work that was committed', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = uniqueName('5TOA');
  const sheetB = uniqueName('6TOB');
  const courseA = await createCourse(fx.institutionId, sheetA);

  const buffer = buildWorkbook([
    { name: sheetA, rows: [
      { cedula: '0934567890', nombre: 'ALVAREZ ANA', sexo: 'F' },
      { cedula: '0934567891', nombre: 'PEREZ CARLOS', sexo: 'M' },
    ] },
    { name: sheetB, rows: [
      { cedula: '0934567892', nombre: 'GOMEZ SOFIA', sexo: 'F' },
    ] },
  ]);

  await installFailingEventTrigger(courseA.id);
  let result: Awaited<ReturnType<typeof importRoster>>;
  try {
    result = await importRoster(fx.institutionId, buffer);
  } finally {
    await removeFailingEventTrigger();
  }

  assert.equal(result.coursesProcessed, 1, 'the rolled back sheet is not counted as processed');
  assert.equal(result.studentsCreated, 1, 'the students of the rolled back sheet are not counted');
  assert.equal(result.enrollmentsCreated, 1);
  assert.equal(result.studentsUpdated, 0);
  assert.equal(result.enrollmentsUpdated, 0);
  assert.equal(result.guardiansUpdated, 0);
  assert.equal(result.errors.length, 1);
});

test('a row that fails undoes only itself and its sheet still commits', async () => {
  const fx = await createInstitutionWithYear();
  const sheet = uniqueName('7TOC');
  const failingName = 'FALLA PEREZ';

  const buffer = buildWorkbook([
    { name: sheet, rows: [
      { cedula: '0945678901', nombre: 'PRIMERO UNO', sexo: 'M' },
      { cedula: '0945678902', nombre: failingName, sexo: 'F' },
      { cedula: '0945678903', nombre: 'TERCERO TRES', sexo: 'M' },
    ] },
  ]);

  await installFailingStudentTrigger(failingName);
  let result: Awaited<ReturnType<typeof importRoster>>;
  try {
    result = await importRoster(fx.institutionId, buffer);
  } finally {
    await removeFailingStudentTrigger();
  }

  assert.equal(result.coursesProcessed, 1, 'the sheet committed despite the failed row');
  assert.equal(result.studentsCreated, 2, 'the counters skip the failed row');
  assert.equal(result.enrollmentsCreated, 2);
  assert.equal(result.errors.length, 1);
  assert.ok(result.errors[0].startsWith(`Hoja ${sheet}, fila 8: `), `the failed row is reported: ${result.errors[0]}`);

  const students = await studentsOf(fx.institutionId);
  assert.equal(students.length, 2, 'the other rows of the sheet were committed');
  assert.ok(!students.some(s => s.name === failingName), 'the failed row left no student behind');

  const enrollments = await enrollmentsOf(fx.institutionId);
  assert.equal(enrollments.length, 2, 'the other rows of the sheet were enrolled');

  const events = await eventsOf(fx.institutionId);
  assert.equal(events.length, 2, 'the sheet recorded the events of the rows that worked');
});

test('a row that fails names the sheet it belongs to, not the first one', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = uniqueName('5TOA');
  const sheetB = uniqueName('6TOB');
  const failingName = 'FALLA SEGUNDA';

  const buffer = buildWorkbook([
    { name: sheetA, rows: [
      { cedula: '0956789010', nombre: 'PRIMERA HOJA', sexo: 'M' },
    ] },
    { name: sheetB, rows: [
      { cedula: '0956789011', nombre: 'SEGUNDA OK', sexo: 'F' },
      { cedula: '0956789012', nombre: failingName, sexo: 'M' },
    ] },
  ]);

  await installFailingStudentTrigger(failingName);
  let result: Awaited<ReturnType<typeof importRoster>>;
  try {
    result = await importRoster(fx.institutionId, buffer);
  } finally {
    await removeFailingStudentTrigger();
  }

  assert.equal(result.coursesProcessed, 2, 'both sheets committed');
  assert.equal(result.errors.length, 1, 'only the failed row is reported');
  assert.ok(
    result.errors[0].startsWith(`Hoja ${sheetB}, fila 8: `),
    `the error names the second sheet and its row: ${result.errors[0]}`,
  );
  assert.ok(!result.errors[0].includes(sheetA), 'the error does not name the first sheet');
});

test('a sheet with more than sixty-four rows imports every row of it', async () => {
  const fx = await createInstitutionWithYear();
  const sheet = uniqueName('9TOA');

  const rows: RosterRow[] = [];
  for (let i = 0; i < 70; i++) {
    rows.push({
      cedula: `0960${String(i).padStart(6, '0')}`,
      nombre: `ESTUDIANTE ${String(i).padStart(3, '0')}`,
      sexo: 'M',
    });
  }

  const buffer = buildWorkbook([{ name: sheet, rows }]);

  const result = await importRoster(fx.institutionId, buffer);

  assert.deepEqual(result.errors, []);
  assert.equal(result.coursesProcessed, 1);
  assert.equal(result.studentsCreated, 70);
  assert.equal(result.enrollmentsCreated, 70);

  const students = await studentsOf(fx.institutionId);
  assert.equal(students.length, 70, 'every row of the sheet was written');
});

test('the import endpoint answers with the same report shape', async () => {
  const fx = await createInstitutionWithYear();
  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });

  const sheet = uniqueName('8TOA');
  const buffer = buildWorkbook([
    { name: sheet, rows: [{ cedula: '0956789012', nombre: 'FORMA UNO', sexo: 'M' }] },
  ]);

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)]), 'roster.xlsx');

  const res = await fetch(`${baseUrl}/api/import/roster`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Institution-Id': String(fx.institutionId),
    },
    body: form,
  });
  const body = await res.json();

  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(body).sort(), [
    'coursesProcessed',
    'enrollmentsCreated',
    'enrollmentsUpdated',
    'errors',
    'guardiansUpdated',
    'studentsCreated',
    'studentsUpdated',
  ]);
  assert.equal(body.coursesProcessed, 1);
  assert.equal(body.studentsCreated, 1);
  assert.equal(body.studentsUpdated, 0);
  assert.equal(body.enrollmentsCreated, 1);
  assert.equal(body.enrollmentsUpdated, 0);
  assert.equal(body.guardiansUpdated, 0);
  assert.deepEqual(body.errors, []);
});
