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
import enrollmentRouter from '../src/controllers/enrollment.controller';
import citationRouter from '../src/controllers/citation.controller';
import reportsRouter from '../src/controllers/reports.controller';
import dashboardRouter from '../src/controllers/dashboard.controller';
import absenceRouter from '../src/controllers/absence.controller';
import studentHistoryRouter from '../src/controllers/student-history.controller';
import studentWithdrawalRouter from '../src/controllers/student-withdrawal.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { AcademicYear } from '../src/entities/AcademicYear';
import { Course } from '../src/entities/Course';
import { Enrollment } from '../src/entities/Enrollment';
import { Institution } from '../src/entities/Institution';
import { Quarter } from '../src/entities/Quarter';
import { Student } from '../src/entities/Student';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_WITHDRAWALS = '29_student_withdrawals.sql';
const MIGRATION_VISIBILITY = '30_student_withdrawals_stats_visibility.sql';
const MIGRATION_COLLATION = '34_students_name_es_ec_collation.sql';

const TEST_INST_PREFIX = '__test_arn_inst_';
const TEST_USER_PREFIX = 'testuser_arn_';

const Y1_START = '2026-01-01';
const Y1_END = '2026-12-31';
const Q1_START = '2026-01-01';
const Q1_END = '2026-03-31';
const Q2_START = '2026-04-01';
const Q2_END = '2026-06-30';
const Q3_START = '2026-07-01';
const Q3_END = '2026-09-30';

const WITHDRAWAL_DATE = '2026-07-15';

// The names of the class, in the order the es-EC collation puts them in: the
// Ñ is a letter of its own between the N and the O, and an accent does not
// separate a word from its unaccented twin. The stored numbers of these
// students are scrambled on purpose: the number of a class comes from the
// name, not from the column.
const CLASS_NAMES = ['ALVAREZ JUAN', 'CÁRDENAS BRUNO', 'PEÑA LUIS', 'PEREZ MARIA'];
const CLASS_ORDER = ['ALVAREZ JUAN', 'CÁRDENAS BRUNO', 'PEÑA LUIS', 'PEREZ MARIA'];

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;

let counter = 0;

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

async function runMigration(filename: string): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(filename), 'utf8'));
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
    `DELETE FROM citation_citation_reasons WHERE citation_id IN (
        SELECT c.id FROM citations c JOIN institutions i ON i.id = c.institution_id WHERE i.name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM citations WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM absences WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM student_withdrawals WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM withdrawal_reasons WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM quarters WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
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
    `DELETE FROM user_courses WHERE academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`,
    inst,
  );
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
    name: uniqueName('__test_arn_course_'),
    fullName: null,
    section: null,
    institutionId,
    shift: 'MATUTINA',
    isActive: true,
    deletedAt: null,
  }));
}

// An institution has a single active academic year, so a second year is
// created inactive.
async function createAcademicYear(
  institutionId: number,
  startDate: string = Y1_START,
  endDate: string = Y1_END,
  isActive: boolean = true,
): Promise<AcademicYear> {
  const repo = AppDataSource.getRepository(AcademicYear);
  return repo.save(repo.create({
    name: uniqueName('y'),
    institutionId,
    startDate,
    endDate,
    isActive,
    deletedAt: null,
  }));
}

async function createQuarter(
  institutionId: number,
  academicYearId: number,
  name: string,
  sequenceNumber: number,
  startDate: string,
  endDate: string,
): Promise<Quarter> {
  const repo = AppDataSource.getRepository(Quarter);
  return repo.save(repo.create({
    academicYearId,
    institutionId,
    name,
    sequenceNumber,
    startDate,
    endDate,
    description: null,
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
  rosterNumber: number | null,
): Promise<Enrollment> {
  const repo = AppDataSource.getRepository(Enrollment);
  return repo.save(repo.create({
    studentId,
    courseId,
    academicYearId,
    institutionId,
    guardianId: null,
    rosterNumber,
    studentPhone: null,
    studentEmail: null,
    createdByUserId: null,
    isActive: true,
    deletedAt: null,
  }));
}

async function insertAbsence(
  institutionId: number,
  enrollmentId: number,
  date: string,
  type: 'F' | 'AT' = 'F',
): Promise<number> {
  const [row] = await AppDataSource.query(
    `INSERT INTO absences (institution_id, enrollment_id, date, type) VALUES ($1, $2, $3, $4) RETURNING id`,
    [institutionId, enrollmentId, date, type],
  );
  return Number(row.id);
}

async function insertWithdrawal(
  institutionId: number,
  enrollmentId: number,
  reasonId: number,
  withdrawalDate: string,
  statsVisibility: string,
): Promise<number> {
  const [row] = await AppDataSource.query(
    `INSERT INTO student_withdrawals (institution_id, enrollment_id, reason_id, withdrawal_date, stats_visibility)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [institutionId, enrollmentId, reasonId, withdrawalDate, statsVisibility],
  );
  return Number(row.id);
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

interface Fixture {
  institution: Institution;
  year: AcademicYear;
  course: Course;
  reasonId: number;
  token: string;
  enrollments: Enrollment[];
  students: Student[];
}

// A class of four students whose stored numbers are scrambled, so a listing
// that reads the stored column would not answer with 1, 2, 3 and 4.
async function createFixture(): Promise<Fixture> {
  const institution = await createTestInstitution();
  const year = await createAcademicYear(institution.id);
  await createQuarter(institution.id, year.id, 'Primer Trimestre', 1, Q1_START, Q1_END);
  await createQuarter(institution.id, year.id, 'Segundo Trimestre', 2, Q2_START, Q2_END);
  await createQuarter(institution.id, year.id, 'Tercer Trimestre', 3, Q3_START, Q3_END);
  const course = await createCourse(institution.id);

  const [reason] = await AppDataSource.query(
    `INSERT INTO withdrawal_reasons (institution_id, name) VALUES ($1, $2) RETURNING id`,
    [institution.id, 'Motivo de prueba'],
  );

  const storedNumbers = [40, 10, 30, 20];
  const students: Student[] = [];
  const enrollments: Enrollment[] = [];
  for (const [index, name] of CLASS_NAMES.entries()) {
    const student = await createStudent(institution.id, name);
    students.push(student);
    enrollments.push(await createEnrollment(
      institution.id, student.id, course.id, year.id, storedNumbers[index],
    ));
  }

  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });

  return {
    institution,
    year,
    course,
    reasonId: Number(reason.id),
    token,
    enrollments,
    students,
  };
}

async function rosterOf(fx: Fixture) {
  const listed = await request(
    'GET',
    `/api/enrollments?course_id=${fx.course.id}&academic_year_id=${fx.year.id}`,
    { token: fx.token, institutionId: fx.institution.id },
  );
  assert.equal(listed.status, 200);
  return listed.body;
}

// Two classes of the same institution and a second academic year, so the
// number of a class can be compared with the number of the class next to it:
// the number belongs to the course and the academic year, not to the
// institution.
interface ClassesFixture {
  institution: Institution;
  year: AcademicYear;
  secondYear: AcademicYear;
  courseA: Course;
  courseB: Course;
  token: string;
}

async function createClassesFixture(): Promise<ClassesFixture> {
  const institution = await createTestInstitution();
  const year = await createAcademicYear(institution.id);
  const secondYear = await createAcademicYear(institution.id, '2027-01-01', '2027-12-31', false);
  const courseA = await createCourse(institution.id);
  const courseB = await createCourse(institution.id);

  // The stored numbers are scrambled on purpose: the number of a class comes
  // from the name of its students, not from the column.
  const classes: Array<{ course: Course; year: AcademicYear; names: string[]; stored: number[] }> = [
    { course: courseA, year, names: CLASS_NAMES, stored: [40, 10, 30, 20] },
    { course: courseB, year, names: ['QUISPE ANA', 'ROSALES LUIS'], stored: [90, 80] },
    { course: courseA, year: secondYear, names: ['MENDOZA SOFIA', 'NÚÑEZ DIEGO', 'ORTIZ ANA'], stored: [50, 60, 70] },
  ];

  for (const c of classes) {
    for (const [index, name] of c.names.entries()) {
      const student = await createStudent(institution.id, name);
      await createEnrollment(institution.id, student.id, c.course.id, c.year.id, c.stored[index]);
    }
  }

  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });

  return { institution, year, secondYear, courseA, courseB, token };
}

before(async () => {
  await AppDataSource.initialize();
  await runMigration(MIGRATION_WITHDRAWALS);
  await runMigration(MIGRATION_VISIBILITY);
  // The name of the students is ordered with the es-EC collation, so the
  // order of the class follows it.
  await runMigration(MIGRATION_COLLATION);

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/auth', authRouter);
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/enrollments', enrollmentRouter);
  app.use('/api/citations', citationRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/absences', absenceRouter);
  app.use('/api/student-history', studentHistoryRouter);
  app.use('/api/student-withdrawals', studentWithdrawalRouter);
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
// The number of a class comes from the name of its students
// ─────────────────────────────────────────────────────────────────────
test('the class list numbers its students by name', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the students are listed by name and numbered from one',
      run: async () => {
        const fx = await createFixture();
        const listed = await rosterOf(fx);
        assert.equal(listed.length, 4);
        assert.deepEqual(listed.map((e: any) => e.fullName), CLASS_ORDER);
        assert.deepEqual(listed.map((e: any) => e.rosterNumber), [1, 2, 3, 4]);
      },
    },
    {
      name: 'the Ñ sorts as a letter of its own, between the N and the O',
      run: async () => {
        const fx = await createFixture();
        const listed = await rosterOf(fx);
        const names = listed.map((e: any) => e.fullName);
        const pena = names.indexOf('PEÑA LUIS');
        const perez = names.indexOf('PEREZ MARIA');
        assert.ok(pena >= 0 && perez >= 0, 'both names are in the class');
        assert.ok(pena < perez, `the Ñ comes before the R: ${names.join(', ')}`);
        const numbers = listed.map((e: any) => e.rosterNumber);
        assert.ok(
          numbers[pena] < numbers[perez],
          `the numbers follow the order: ${names.map((n: string, i: number) => `${n}=${numbers[i]}`).join(', ')}`,
        );
      },
    },
    {
      name: 'the stored numbers of the column are not the numbers of the class',
      run: async () => {
        const fx = await createFixture();
        const stored = await AppDataSource.query(
          `SELECT student_id, roster_number FROM enrollments WHERE institution_id = $1 ORDER BY id`,
          [fx.institution.id],
        );
        assert.deepEqual(stored.map((r: any) => Number(r.roster_number)), [40, 10, 30, 20]);

        const listed = await rosterOf(fx);
        assert.deepEqual(listed.map((e: any) => e.rosterNumber), [1, 2, 3, 4]);
      },
    },
    {
      name: 'a listing narrowed to one student keeps the number of its class',
      run: async () => {
        const fx = await createFixture();
        const third = fx.students[2];
        const listed = await request('GET', `/api/enrollments?student_id=${third.id}`, {
          token: fx.token, institutionId: fx.institution.id,
        });
        assert.equal(listed.status, 200);
        assert.equal(listed.body.length, 1);
        assert.equal(listed.body[0].fullName, 'PEÑA LUIS');
        assert.equal(listed.body[0].rosterNumber, 3, 'the number of the class, not the first one');
      },
    },
    {
      name: 'each class of the institution numbers its own students from one',
      run: async () => {
        const fx = await createClassesFixture();
        const listed = await request('GET', '/api/enrollments', {
          token: fx.token, institutionId: fx.institution.id,
        });
        assert.equal(listed.status, 200);
        assert.equal(listed.body.length, 9, 'the three classes are in the listing');

        const expected = [
          {
            courseId: fx.courseA.id,
            academicYearId: fx.year.id,
            names: CLASS_ORDER,
            numbers: [1, 2, 3, 4],
          },
          {
            courseId: fx.courseB.id,
            academicYearId: fx.year.id,
            names: ['QUISPE ANA', 'ROSALES LUIS'],
            numbers: [1, 2],
          },
          {
            courseId: fx.courseA.id,
            academicYearId: fx.secondYear.id,
            names: ['MENDOZA SOFIA', 'NÚÑEZ DIEGO', 'ORTIZ ANA'],
            numbers: [1, 2, 3],
          },
        ];

        for (const c of expected) {
          const rows = listed.body.filter(
            (e: any) => e.courseId === c.courseId && e.academicYearId === c.academicYearId,
          );
          assert.equal(rows.length, c.names.length, 'the class is in the listing');
          assert.deepEqual(
            rows.map((e: any) => e.fullName), c.names,
            'the students of the class keep their alphabetical order',
          );
          assert.deepEqual(
            rows.map((e: any) => e.rosterNumber), c.numbers,
            'the class numbers its own students from one',
          );
        }
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// The withdrawn students and the number of the class
// ─────────────────────────────────────────────────────────────────────
test('a withdrawn student and the number of the class', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a withdrawn student leaves the class list and the others move up',
      run: async () => {
        const fx = await createFixture();
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[2].id, fx.reasonId, WITHDRAWAL_DATE, 'until_withdrawal',
        );

        const listed = await rosterOf(fx);
        assert.deepEqual(listed.map((e: any) => e.fullName), ['ALVAREZ JUAN', 'CÁRDENAS BRUNO', 'PEREZ MARIA']);
        assert.deepEqual(listed.map((e: any) => e.rosterNumber), [1, 2, 3], 'the numbers are continuous');
      },
    },
    {
      name: 'a withdrawn student that still counts keeps its place in the class',
      run: async () => {
        const fx = await createFixture();
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[2].id, fx.reasonId, WITHDRAWAL_DATE, 'until_withdrawal',
        );

        const report = await request(
          'GET',
          `/api/reports/student-summary?course_ids=${fx.course.id}&academic_year_id=${fx.year.id}` +
            `&date_from=${Q1_START}&date_to=${Q2_END}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.equal(report.status, 200);
        const course = report.body.find((c: any) => c.course.id === fx.course.id);
        assert.ok(course, 'the course is in the report');
        assert.deepEqual(course.students.map((s: any) => s.studentName), CLASS_ORDER);
        assert.deepEqual(
          course.students.map((s: any) => s.rosterNumber),
          [1, 2, 3, 4],
          'the withdrawn student keeps its place and the numbers are continuous',
        );
      },
    },
    {
      name: 'a withdrawn student that no longer counts leaves the numbers of the report continuous',
      run: async () => {
        const fx = await createFixture();
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[2].id, fx.reasonId, WITHDRAWAL_DATE, 'until_withdrawal',
        );

        const report = await request(
          'GET',
          `/api/reports/student-summary?course_ids=${fx.course.id}&academic_year_id=${fx.year.id}` +
            `&date_from=2026-08-01&date_to=${Y1_END}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.equal(report.status, 200);
        const course = report.body.find((c: any) => c.course.id === fx.course.id);
        assert.ok(course, 'the course is in the report');
        assert.deepEqual(course.students.map((s: any) => s.studentName), ['ALVAREZ JUAN', 'CÁRDENAS BRUNO', 'PEREZ MARIA']);
        assert.deepEqual(course.students.map((s: any) => s.rosterNumber), [1, 2, 3]);
      },
    },
    {
      name: 'the visibility of the withdrawal decides the place of the student in the class',
      run: async () => {
        const fx = await createFixture();
        // The withdrawal falls in the third quarter, so the records of the
        // student stop counting the day before it starts.
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[2].id, fx.reasonId, WITHDRAWAL_DATE, 'until_quarter_start',
        );

        const before = await request(
          'GET',
          `/api/reports/student-summary?course_ids=${fx.course.id}&academic_year_id=${fx.year.id}` +
            `&date_from=${Q1_START}&date_to=${Q2_END}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        const beforeCourse = before.body.find((c: any) => c.course.id === fx.course.id);
        assert.ok(beforeCourse, 'the course is in the report');
        assert.deepEqual(
          beforeCourse.students.map((s: any) => s.rosterNumber),
          [1, 2, 3, 4],
          'the student keeps its place in the class',
        );

        const after = await request(
          'GET',
          `/api/reports/student-summary?course_ids=${fx.course.id}&academic_year_id=${fx.year.id}` +
            `&date_from=${Q3_START}&date_to=${Y1_END}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        const afterCourse = after.body.find((c: any) => c.course.id === fx.course.id);
        assert.ok(afterCourse, 'the course is in the report');
        assert.ok(
          !afterCourse.students.some((s: any) => s.studentName === 'PEÑA LUIS'),
          'the student is not there',
        );
        assert.deepEqual(afterCourse.students.map((s: any) => s.rosterNumber), [1, 2, 3]);
      },
    },
    {
      name: 'a withdrawal for the whole year leaves the student out of the report',
      run: async () => {
        const fx = await createFixture();
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[2].id, fx.reasonId, WITHDRAWAL_DATE, 'whole_year',
        );

        const report = await request(
          'GET',
          `/api/reports/student-summary?course_ids=${fx.course.id}&academic_year_id=${fx.year.id}` +
            `&date_from=${Q1_START}&date_to=${Q2_END}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.equal(report.status, 200);
        const course = report.body.find((c: any) => c.course.id === fx.course.id);
        assert.ok(course, 'the course is in the report');
        assert.ok(!course.students.some((s: any) => s.studentName === 'PEÑA LUIS'), 'the student is not there');
        assert.deepEqual(course.students.map((s: any) => s.rosterNumber), [1, 2, 3]);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// Every listing carries the number of the class
// ─────────────────────────────────────────────────────────────────────
test('every listing carries the number of the class', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the list of the enrollments, the roster of the citations and the absences',
      run: async () => {
        const fx = await createFixture();
        await insertAbsence(fx.institution.id, fx.enrollments[2].id, '2026-05-04');

        const listed = await rosterOf(fx);
        assert.deepEqual(listed.map((e: any) => e.rosterNumber), [1, 2, 3, 4]);

        const citations = await request(
          'GET',
          `/api/citations?course_id=${fx.course.id}&academic_year_id=${fx.year.id}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.equal(citations.status, 200);
        assert.deepEqual(citations.body.map((e: any) => e.rosterNumber), [1, 2, 3, 4]);

        const absences = await request('GET', '/api/absences', {
          token: fx.token, institutionId: fx.institution.id,
        });
        assert.equal(absences.status, 200);
        assert.equal(absences.body.length, 1);
        assert.equal(absences.body[0].studentName, 'PEÑA LUIS');
        assert.equal(absences.body[0].rosterNumber, 3);
      },
    },
    {
      name: 'the report and the dashboard',
      run: async () => {
        const fx = await createFixture();
        await insertAbsence(fx.institution.id, fx.enrollments[2].id, '2026-05-04');

        const report = await request(
          'GET',
          `/api/reports/student-summary?course_ids=${fx.course.id}&academic_year_id=${fx.year.id}` +
            `&date_from=${Q1_START}&date_to=${Q2_END}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.equal(report.status, 200);
        const course = report.body.find((c: any) => c.course.id === fx.course.id);
        assert.deepEqual(course.students.map((s: any) => s.rosterNumber), [1, 2, 3, 4]);

        const summary = await request('GET', '/api/dashboard/summary', {
          token: fx.token, institutionId: fx.institution.id,
        });
        assert.equal(summary.status, 200);
        const top = summary.body.topStudents.find((s: any) => s.studentName === 'PEÑA LUIS');
        assert.ok(top, 'the student is in the ranking');
        assert.equal(top.rosterNumber, 3);
      },
    },
    {
      name: 'the dashboard and the absences of a withdrawn student that still counts',
      run: async () => {
        const fx = await createFixture();
        await insertAbsence(fx.institution.id, fx.enrollments[2].id, '2026-05-04');
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[2].id, fx.reasonId, WITHDRAWAL_DATE, 'until_withdrawal',
        );

        const absences = await request('GET', '/api/absences', {
          token: fx.token, institutionId: fx.institution.id,
        });
        assert.equal(absences.status, 200);
        assert.equal(absences.body.length, 1, 'the absence before the withdrawal still counts');
        assert.equal(absences.body[0].studentName, 'PEÑA LUIS');
        assert.equal(absences.body[0].rosterNumber, 3, 'the student keeps its place in the class');

        const summary = await request('GET', '/api/dashboard/summary', {
          token: fx.token, institutionId: fx.institution.id,
        });
        assert.equal(summary.status, 200);
        const top = summary.body.topStudents.find((s: any) => s.studentName === 'PEÑA LUIS');
        assert.ok(top, 'the student is in the ranking');
        assert.equal(top.rosterNumber, 3, 'the student keeps its place in the class');
      },
    },
    {
      name: 'the file of a student',
      run: async () => {
        const fx = await createFixture();
        const summary = await request(
          'GET',
          `/api/student-history/${fx.enrollments[2].id}/summary`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.equal(summary.status, 200);
        assert.equal(summary.body.enrollment.studentName, 'PEÑA LUIS');
        assert.equal(summary.body.enrollment.rosterNumber, 3);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});
