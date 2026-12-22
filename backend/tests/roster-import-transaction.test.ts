import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import importRouter from '../src/controllers/import.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { AcademicYear } from '../src/entities/AcademicYear';
import { Course } from '../src/entities/Course';
import { Institution } from '../src/entities/Institution';
import { importRoster } from '../src/services/import.service';
import { buildRosterWorkbook } from './helpers/roster-workbook';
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

async function studentRowsOf(institutionId: number): Promise<Array<{ name: string; id_number: string | null; gender: string | null; birth_date: string | null }>> {
  return AppDataSource.query(
    `SELECT name, id_number, gender, birth_date::text AS birth_date FROM students
      WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function guardianRowsOf(institutionId: number): Promise<Array<{ name: string; phone: string | null; email: string | null; whatsapp_link: string | null }>> {
  return AppDataSource.query(
    `SELECT name, phone, email, whatsapp_link FROM guardians WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function enrollmentRowsOf(institutionId: number): Promise<Array<{ student: string; course: string; student_phone: string | null; student_email: string | null; guardian: string | null }>> {
  return AppDataSource.query(
    `SELECT s.name AS student, c.name AS course, e.student_phone, e.student_email, g.name AS guardian
       FROM enrollments e
       JOIN students s ON s.id = e.student_id
       JOIN courses c ON c.id = e.course_id
       LEFT JOIN guardians g ON g.id = e.guardian_id
      WHERE e.institution_id = $1 ORDER BY e.id`,
    [institutionId],
  );
}

async function courseRowsOf(institutionId: number): Promise<Array<{ name: string }>> {
  return AppDataSource.query(
    `SELECT name FROM courses WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function countRows(table: 'students' | 'enrollments' | 'courses', institutionId: number): Promise<number> {
  const rows = await AppDataSource.query(
    `SELECT count(*)::int AS total FROM ${table} WHERE institution_id = $1`,
    [institutionId],
  );
  return rows[0].total;
}

async function countEvents(institutionId: number): Promise<number> {
  const rows = await AppDataSource.query(
    `SELECT count(*)::int AS total FROM domain_events WHERE institution_id = $1`,
    [institutionId],
  );
  return rows[0].total;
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

  const buffer = await buildWorkbook([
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

  const buffer = await buildWorkbook([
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

  const buffer = await buildWorkbook([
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

  const buffer = await buildWorkbook([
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

  const buffer = await buildWorkbook([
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

  const buffer = await buildWorkbook([{ name: sheet, rows }]);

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
  const buffer = await buildWorkbook([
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
    'sheets',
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

test('the import of a roster workbook writes the students, guardians, enrollments and courses it reads', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = '5TOA';
  const sheetB = '6TOB';

  // A workbook with every column the import reads: the id number and the
  // phones as plain numbers (Excel keeps the leading zero only for the
  // screen), the birth date as a date in one row and as dd/mm/yyyy in
  // another, a representative with a phone and an email, the email of the
  // student, a row without a name and a second sheet.
  const buffer = await buildRosterWorkbook([
    { name: sheetA, rows: [
      ['COLEGIO'], [], [], [], [], HEADERS,
      [991606679, 'PEREZ ANA', 'M', new Date(Date.UTC(2010, 4, 3)), 'GONZALEZ MARIA',
        991234567, 'ana.perez@x.com', 998765432, 'maria.gonzalez@x.com'],
      [991606680, 'LOPEZ CARLOS', 'F', '03/04/2011', '', '', '', '', ''],
      [991606681, '', 'M', '', '', '', '', '', ''],
    ] },
    { name: sheetB, rows: [
      ['COLEGIO'], [], [], [], [], HEADERS,
      [991606682, 'RAMOS LUIS', 'M', new Date(Date.UTC(2011, 5, 15)), 'GONZALEZ MARIA',
        991234568, '', 998765432, 'maria.gonzalez@x.com'],
    ] },
  ]);

  const result = await importRoster(fx.institutionId, buffer);

  assert.deepEqual(result, {
    coursesProcessed: 2,
    studentsCreated: 3,
    studentsUpdated: 0,
    enrollmentsCreated: 3,
    enrollmentsUpdated: 0,
    guardiansUpdated: 0,
    errors: [],
    sheets: [
      {
        name: '5TOA', status: 'imported',
        studentsCreated: 2, studentsUpdated: 0,
        enrollmentsCreated: 2, enrollmentsUpdated: 0, guardiansUpdated: 0,
        errors: [],
      },
      {
        name: '6TOB', status: 'imported',
        studentsCreated: 1, studentsUpdated: 0,
        enrollmentsCreated: 1, enrollmentsUpdated: 0, guardiansUpdated: 0,
        errors: [],
      },
    ],
  });

  assert.deepEqual(await studentRowsOf(fx.institutionId), [
    { name: 'PEREZ ANA', id_number: '0991606679', gender: 'M', birth_date: '2010-05-03' },
    { name: 'LOPEZ CARLOS', id_number: '0991606680', gender: 'F', birth_date: '2011-04-03' },
    { name: 'RAMOS LUIS', id_number: '0991606682', gender: 'M', birth_date: '2011-06-15' },
  ]);

  assert.deepEqual(await guardianRowsOf(fx.institutionId), [
    { name: 'GONZALEZ MARIA', phone: '0998765432', email: 'maria.gonzalez@x.com', whatsapp_link: 'https://wa.me/593998765432' },
  ]);

  assert.deepEqual(await enrollmentRowsOf(fx.institutionId), [
    { student: 'PEREZ ANA', course: '5TOA', student_phone: '0991234567', student_email: 'ana.perez@x.com', guardian: 'GONZALEZ MARIA' },
    { student: 'LOPEZ CARLOS', course: '5TOA', student_phone: null, student_email: null, guardian: null },
    { student: 'RAMOS LUIS', course: '6TOB', student_phone: '0991234568', student_email: null, guardian: 'GONZALEZ MARIA' },
  ]);

  assert.deepEqual(await courseRowsOf(fx.institutionId), [
    { name: '5TOA' },
    { name: '6TOB' },
  ]);
});

test('a birth date written as a date is stored as the day the calendar shows', async () => {
  const fx = await createInstitutionWithYear();
  const sheet = uniqueName('8TOA');

  const buffer = await buildRosterWorkbook([{ name: sheet, rows: [
    ['COLEGIO'], [], [], [], [], HEADERS,
    ['0912345678', 'PEREZ ANA', 'F', new Date(Date.UTC(2010, 4, 3)), '', '', '', '', ''],
  ] }]);

  const result = await importRoster(fx.institutionId, buffer);

  assert.equal(result.studentsCreated, 1);
  const students = await studentRowsOf(fx.institutionId);
  assert.equal(students.length, 1);
  assert.equal(students[0].birth_date, '2010-05-03');
});

test('a name that covers two rows with a merged cell is imported once', async () => {
  const fx = await createInstitutionWithYear();
  const sheet = uniqueName('7TOA');

  // The name of the student covers the two rows of the range, the way it
  // does in a list where a student takes more than one line.
  const buffer = await buildRosterWorkbook([{ name: sheet, rows: [
    ['COLEGIO'], [], [], [], [], HEADERS,
    ['0912345678', 'PEREZ ANA', 'M', '01/02/2010', '', '', '', '', ''],
    ['0912345679', '', 'F', '03/04/2011', '', '', '', '', ''],
  ], merges: ['B7:B8'] }]);

  const result = await importRoster(fx.institutionId, buffer);

  assert.equal(result.studentsCreated, 1, 'the student of the merged name is created once');
  assert.equal(result.studentsUpdated, 0);
  assert.equal(result.enrollmentsCreated, 1);

  const students = await studentRowsOf(fx.institutionId);
  assert.equal(students.length, 1);
  assert.equal(students[0].name, 'PEREZ ANA');
});

test('an invalid file is refused without writing anything', async () => {
  const fx = await createInstitutionWithYear();
  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });

  const before = {
    students: await countRows('students', fx.institutionId),
    enrollments: await countRows('enrollments', fx.institutionId),
    courses: await countRows('courses', fx.institutionId),
    events: await countEvents(fx.institutionId),
  };

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(Buffer.from('hello world', 'utf8'))]), 'roster.xlsx');

  const res = await fetch(`${baseUrl}/api/import/roster`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Institution-Id': String(fx.institutionId),
    },
    body: form,
  });
  const body = await res.json();

  assert.equal(res.status, 400);
  assert.equal(body.error, 'Archivo inválido: se espera un libro de Excel .xlsx');

  assert.deepEqual({
    students: await countRows('students', fx.institutionId),
    enrollments: await countRows('enrollments', fx.institutionId),
    courses: await countRows('courses', fx.institutionId),
    events: await countEvents(fx.institutionId),
  }, before, 'the refused file left no row behind');
});

test('the report breaks the import down per sheet, in the order of the tabs', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = uniqueName('5TOA');
  const sheetB = uniqueName('6TOB');

  const buffer = await buildWorkbook([
    { name: sheetA, rows: [
      { cedula: '0971234561', nombre: 'ALVAREZ JUAN', sexo: 'M' },
      { cedula: '0971234562', nombre: 'PEREZ MARIA', sexo: 'F' },
      { cedula: '0971234563', nombre: 'GOMEZ LUIS', sexo: 'M' },
    ] },
    { name: sheetB, rows: [
      { cedula: '0971234564', nombre: 'RAMOS ANA', sexo: 'F' },
    ] },
  ]);

  const result = await importRoster(fx.institutionId, buffer);

  assert.deepEqual(result.sheets, [
    {
      name: sheetA, status: 'imported',
      studentsCreated: 3, studentsUpdated: 0,
      enrollmentsCreated: 3, enrollmentsUpdated: 0, guardiansUpdated: 0,
      errors: [],
    },
    {
      name: sheetB, status: 'imported',
      studentsCreated: 1, studentsUpdated: 0,
      enrollmentsCreated: 1, enrollmentsUpdated: 0, guardiansUpdated: 0,
      errors: [],
    },
  ], 'one entry per tab, in the order of the tabs');

  const total = (key: 'studentsCreated' | 'studentsUpdated' | 'enrollmentsCreated' | 'enrollmentsUpdated' | 'guardiansUpdated') =>
    result.sheets.reduce((sum, sheet) => sum + sheet[key], 0);
  assert.equal(total('studentsCreated'), result.studentsCreated, 'the students of the sheets add up to the report');
  assert.equal(total('studentsUpdated'), result.studentsUpdated);
  assert.equal(total('enrollmentsCreated'), result.enrollmentsCreated);
  assert.equal(total('enrollmentsUpdated'), result.enrollmentsUpdated);
  assert.equal(total('guardiansUpdated'), result.guardiansUpdated);
  assert.equal(result.coursesProcessed, result.sheets.filter(s => s.status === 'imported').length);
});

test('a sheet with a failed row is reported as imported, with its own error', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = uniqueName('5TOA');
  const sheetB = uniqueName('6TOB');
  const failingName = 'FALLA QUINTA';

  const buffer = await buildWorkbook([
    { name: sheetA, rows: [
      { cedula: '0981234561', nombre: 'PRIMERA OK', sexo: 'M' },
    ] },
    { name: sheetB, rows: [
      { cedula: '0981234562', nombre: 'SEGUNDA OK', sexo: 'F' },
      { cedula: '0981234563', nombre: failingName, sexo: 'M' },
    ] },
  ]);

  await installFailingStudentTrigger(failingName);
  let result: Awaited<ReturnType<typeof importRoster>>;
  try {
    result = await importRoster(fx.institutionId, buffer);
  } finally {
    await removeFailingStudentTrigger();
  }

  assert.deepEqual(result.sheets[0], {
    name: sheetA, status: 'imported',
    studentsCreated: 1, studentsUpdated: 0,
    enrollmentsCreated: 1, enrollmentsUpdated: 0, guardiansUpdated: 0,
    errors: [],
  }, 'the sheet without a failed row carries no error');

  const second = result.sheets[1];
  assert.equal(second.name, sheetB);
  assert.equal(second.status, 'imported', 'the sheet committed despite the failed row');
  assert.equal(second.studentsCreated, 1, 'the failed row is not counted');
  assert.equal(second.enrollmentsCreated, 1);
  assert.equal(second.errors.length, 1);
  assert.ok(
    second.errors[0].startsWith(`Hoja ${sheetB}, fila 8: `),
    `the error of the sheet names its own row: ${second.errors[0]}`,
  );
  assert.deepEqual(result.errors, second.errors, 'the errors of the report are the errors of its sheets');
});

test('a sheet that is rolled back is reported as failed, with its counters at zero', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = uniqueName('5TOA');
  const sheetB = uniqueName('6TOB');
  const failingName = 'FALLA SEXTA';
  const courseA = await createCourse(fx.institutionId, sheetA);

  const buffer = await buildWorkbook([
    { name: sheetA, rows: [
      { cedula: '0991234561', nombre: 'NO SE GUARDA', sexo: 'M' },
      { cedula: '0991234562', nombre: failingName, sexo: 'F' },
    ] },
    { name: sheetB, rows: [
      { cedula: '0991234563', nombre: 'SI SE GUARDA', sexo: 'F' },
    ] },
  ]);

  await installFailingStudentTrigger(failingName);
  await installFailingEventTrigger(courseA.id);
  let result: Awaited<ReturnType<typeof importRoster>>;
  try {
    result = await importRoster(fx.institutionId, buffer);
  } finally {
    await removeFailingEventTrigger();
    await removeFailingStudentTrigger();
  }

  assert.deepEqual(result.sheets[0], {
    name: sheetA, status: 'failed',
    studentsCreated: 0, studentsUpdated: 0,
    enrollmentsCreated: 0, enrollmentsUpdated: 0, guardiansUpdated: 0,
    errors: result.errors,
  }, 'the rolled back sheet keeps only its own error, without the errors of its rows');

  assert.equal(result.errors.length, 1);
  assert.ok(
    result.errors[0].startsWith(`Hoja ${sheetA}: `),
    `the error names the tab that failed: ${result.errors[0]}`,
  );

  assert.deepEqual(result.sheets[1], {
    name: sheetB, status: 'imported',
    studentsCreated: 1, studentsUpdated: 0,
    enrollmentsCreated: 1, enrollmentsUpdated: 0, guardiansUpdated: 0,
    errors: [],
  });
  assert.equal(result.coursesProcessed, 1);
});

test('a sheet too short to be read is reported as skipped, in its place', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = uniqueName('5TOA');
  const shortSheet = uniqueName('CORTA');
  const sheetB = uniqueName('6TOB');

  const buffer = await buildRosterWorkbook([
    { name: sheetA, rows: [
      ['COLEGIO'], [], [], [], [], HEADERS,
      ['0992234561', 'PRIMERA OK', 'M', '', '', '', '', '', ''],
    ] },
    { name: shortSheet, rows: [
      ['COLEGIO'], [], ['SIN ESTUDIANTES'],
    ] },
    { name: sheetB, rows: [
      ['COLEGIO'], [], [], [], [], HEADERS,
      ['0992234562', 'SEGUNDA OK', 'F', '', '', '', '', '', ''],
    ] },
  ]);

  const result = await importRoster(fx.institutionId, buffer);

  assert.deepEqual(result.sheets.map(s => s.name), [sheetA, shortSheet, sheetB], 'the short sheet keeps its place');
  assert.deepEqual(result.sheets[1], {
    name: shortSheet, status: 'skipped',
    studentsCreated: 0, studentsUpdated: 0,
    enrollmentsCreated: 0, enrollmentsUpdated: 0, guardiansUpdated: 0,
    errors: [],
  });
  assert.deepEqual(result.errors, [], 'the skipped sheet adds no error to the report');
  assert.equal(result.coursesProcessed, 2);
  assert.equal(result.studentsCreated, 2);
});

test('importing the same workbook twice reports every sheet as updated', async () => {
  const fx = await createInstitutionWithYear();
  const sheetA = uniqueName('5TOA');
  const sheetB = uniqueName('6TOB');

  const buffer = await buildWorkbook([
    { name: sheetA, rows: [
      { cedula: '0993234561', nombre: 'ALVAREZ JUAN', sexo: 'M' },
      { cedula: '0993234562', nombre: 'PEREZ MARIA', sexo: 'F' },
    ] },
    { name: sheetB, rows: [
      { cedula: '0993234563', nombre: 'GOMEZ LUIS', sexo: 'M' },
    ] },
  ]);

  const first = await importRoster(fx.institutionId, buffer);
  const second = await importRoster(fx.institutionId, buffer);

  assert.equal(first.studentsCreated, 3);
  assert.equal(second.studentsCreated, 0, 'the second import creates no student');
  assert.equal(second.studentsUpdated, 3);

  assert.deepEqual(second.sheets.map(s => ({
    name: s.name, status: s.status,
    studentsCreated: s.studentsCreated, studentsUpdated: s.studentsUpdated,
  })), [
    { name: sheetA, status: 'imported', studentsCreated: 0, studentsUpdated: 2 },
    { name: sheetB, status: 'imported', studentsCreated: 0, studentsUpdated: 1 },
  ]);
});

test('the summary of the import event carries the counters of the import and nothing else', async () => {
  const fx = await createInstitutionWithYear();
  const sheet = uniqueName('8TOA');

  const buffer = await buildWorkbook([
    { name: sheet, rows: [{ cedula: '0994234561', nombre: 'EVENTO UNO', sexo: 'M' }] },
  ]);

  const result = await importRoster(fx.institutionId, buffer);

  const events = await AppDataSource.query(
    `SELECT payload FROM domain_events
      WHERE institution_id = $1 AND event_type = 'RosterImported' ORDER BY id`,
    [fx.institutionId],
  );
  assert.equal(events.length, 1);

  const summary = events[0].payload.summary;
  assert.deepEqual(Object.keys(summary).sort(), [
    'coursesProcessed',
    'enrollmentsCreated',
    'enrollmentsUpdated',
    'errorCount',
    'errors',
    'guardiansUpdated',
    'studentsCreated',
    'studentsUpdated',
  ]);
  assert.equal(summary.studentsCreated, result.studentsCreated);
});
