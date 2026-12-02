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
import reportsRouter from '../src/controllers/reports.controller';
import studentHistoryRouter from '../src/controllers/student-history.controller';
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

const TEST_INST_PREFIX = '__test_hrn_inst_';
const TEST_USER_PREFIX = 'testuser_hrn_';

const Y1_START = '2026-01-01';
const Y1_END = '2026-12-31';
const Q1_START = '2026-01-01';
const Q1_END = '2026-03-31';
const Q2_START = '2026-04-01';
const Q2_END = '2026-06-30';
const Q3_START = '2026-07-01';
const Q3_END = '2026-09-30';

// A period of the first half of the year and one of the second half, both
// inside the academic year of the fixture.
const FIRST_PERIOD_FROM = '2026-01-01';
const FIRST_PERIOD_TO = '2026-06-30';
const SECOND_PERIOD_FROM = '2026-08-01';
const SECOND_PERIOD_TO = '2026-12-31';

const WITHDRAWAL_DATE = '2026-07-15';

// The class of the fixture, in the order the es-EC collation puts it in.
const CLASS_NAMES = ['ALVAREZ JUAN', 'CÁRDENAS BRUNO', 'PEÑA LUIS', 'PEREZ MARIA'];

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
    name: uniqueName('__test_hrn_course_'),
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

interface ClassFixture {
  institution: Institution;
  year: AcademicYear;
  course: Course;
  reasonId: number;
  token: string;
  students: Student[];
  enrollments: Enrollment[];
}

// A class of four students whose stored numbers are scrambled, so a listing
// that reads the stored column would not answer with 1, 2, 3 and 4.
async function createClassFixture(): Promise<ClassFixture> {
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
    students,
    enrollments,
  };
}

// Two classes of the same institution and a second academic year, so the
// cohort of a listing can be seen narrowing to the class it shows.
interface ClassesFixture {
  institution: Institution;
  year: AcademicYear;
  secondYear: AcademicYear;
  courseA: Course;
  courseB: Course;
  token: string;
  classA: Student[];
  classB: Student[];
  secondYearClass: Student[];
}

async function createClassesFixture(): Promise<ClassesFixture> {
  const institution = await createTestInstitution();
  const year = await createAcademicYear(institution.id);
  const secondYear = await createAcademicYear(institution.id, '2027-01-01', '2027-12-31', false);
  const courseA = await createCourse(institution.id);
  const courseB = await createCourse(institution.id);

  const classes: Array<{ course: Course; year: AcademicYear; names: string[] }> = [
    { course: courseA, year, names: CLASS_NAMES },
    { course: courseB, year, names: ['QUISPE ANA', 'ROSALES LUIS'] },
    { course: courseA, year: secondYear, names: ['MENDOZA SOFIA', 'NÚÑEZ DIEGO', 'ORTIZ ANA'] },
  ];

  const created: Student[][] = [];
  for (const c of classes) {
    const students: Student[] = [];
    for (const name of c.names) {
      students.push(await createStudent(institution.id, name));
    }
    for (const student of students) {
      await createEnrollment(institution.id, student.id, c.course.id, c.year.id, null);
    }
    created.push(students);
  }

  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });

  return {
    institution,
    year,
    secondYear,
    courseA,
    courseB,
    token,
    classA: created[0],
    classB: created[1],
    secondYearClass: created[2],
  };
}

// The students of the class, in the order the report of a period shows them.
async function reportOf(fx: ClassFixture, dateFrom: string, dateTo: string) {
  const res = await request(
    'GET',
    `/api/reports/student-summary?course_ids=${fx.course.id}&academic_year_id=${fx.year.id}` +
      `&date_from=${dateFrom}&date_to=${dateTo}`,
    { token: fx.token, institutionId: fx.institution.id },
  );
  assert.equal(res.status, 200);
  const course = res.body.find((c: any) => c.course.id === fx.course.id);
  assert.ok(course, 'the course is in the report');
  return course.students;
}

// The enrollment of the history, with the number of the class it carries.
async function historyOf(fx: ClassFixture, index: number, dateFrom?: string, dateTo?: string) {
  const query = dateFrom ? `?date_from=${dateFrom}&date_to=${dateTo}` : '';
  const res = await request(
    'GET',
    `/api/student-history/${fx.enrollments[index].id}/summary${query}`,
    { token: fx.token, institutionId: fx.institution.id },
  );
  assert.equal(res.status, 200);
  return res.body.enrollment;
}

// The conditions the cohort of the listing adds to its own WHERE, read from
// the statement the listing runs. The cohort is the set of students the
// numbering is counted over: the numbers do not change when the cohort is
// narrowed — the numbering is counted per class — so the statement is the
// only place where the narrowing shows.
function cohortConditions(sql: string): string[] {
  const marker = 'AND m.institution_id = $1';
  const at = sql.indexOf(marker);
  if (at < 0) return [];
  return sql
    .slice(at + marker.length)
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('AND m.'))
    .map(line => line.replace(/^AND /, ''));
}

// Runs the listing and returns the conditions of its cohort.
async function cohortOfListing(
  urlPath: string,
  opts: { token?: string | null; institutionId?: number | null },
): Promise<string[]> {
  const original = AppDataSource.query;
  const captured: string[] = [];
  (AppDataSource as any).query = (query: string, ...rest: any[]) => {
    if (typeof query === 'string' && query.includes('roster_numbered')) captured.push(query);
    return (original as any).call(AppDataSource, query, ...rest);
  };
  try {
    const res = await request('GET', urlPath, opts);
    assert.equal(res.status, 200);
    assert.equal(captured.length, 1, 'the listing runs one statement with the cohort');
    return cohortConditions(captured[0]);
  } finally {
    delete (AppDataSource as any).query;
  }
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
  app.use('/api/reports', reportsRouter);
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
// The history of a period numbers the class of that period
// ─────────────────────────────────────────────────────────────────────
test('the history of a period numbers the class of that period', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the number of the history is the number of the report of the same period',
      run: async () => {
        const fx = await createClassFixture();
        // The student leaves in the third quarter, so the first half of the
        // year still counts it.
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[3].id, fx.reasonId, WITHDRAWAL_DATE, 'until_withdrawal',
        );

        const report = await reportOf(fx, FIRST_PERIOD_FROM, FIRST_PERIOD_TO);
        assert.deepEqual(report.map((s: any) => s.studentName), CLASS_NAMES);
        assert.deepEqual(report.map((s: any) => s.rosterNumber), [1, 2, 3, 4]);

        const withdrawn = await historyOf(fx, 3, FIRST_PERIOD_FROM, FIRST_PERIOD_TO);
        assert.equal(withdrawn.rosterNumber, 4, 'the history numbers the student like the report does');

        const first = await historyOf(fx, 0, FIRST_PERIOD_FROM, FIRST_PERIOD_TO);
        assert.equal(first.rosterNumber, 1);
      },
    },
    {
      name: 'a period after the withdrawal numbers the class of that period',
      run: async () => {
        const fx = await createClassFixture();
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[3].id, fx.reasonId, WITHDRAWAL_DATE, 'until_withdrawal',
        );

        const report = await reportOf(fx, SECOND_PERIOD_FROM, SECOND_PERIOD_TO);
        assert.deepEqual(report.map((s: any) => s.studentName), CLASS_NAMES.slice(0, 3));
        assert.deepEqual(report.map((s: any) => s.rosterNumber), [1, 2, 3]);

        const third = await historyOf(fx, 2, SECOND_PERIOD_FROM, SECOND_PERIOD_TO);
        assert.equal(third.rosterNumber, 3, 'the history numbers the student like the report does');
      },
    },
    {
      // The student withdrawn is in the middle of the class, so the class of
      // the period is renumbered without them: the students that sort after
      // them move one place up. With the last student of the class withdrawn
      // the numbers of the others would be the same with and without the
      // period, and the case would prove nothing.
      name: 'a student withdrawn before the period leaves the numbers of the class of the period',
      run: async () => {
        const fx = await createClassFixture();
        // The second student of the class leaves in the third quarter, before
        // the period of the second half starts.
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[1].id, fx.reasonId, WITHDRAWAL_DATE, 'until_withdrawal',
        );

        const report = await reportOf(fx, SECOND_PERIOD_FROM, SECOND_PERIOD_TO);
        assert.deepEqual(
          report.map((s: any) => s.studentName),
          ['ALVAREZ JUAN', 'PEÑA LUIS', 'PEREZ MARIA'],
          'the report of the period leaves the withdrawn student out',
        );
        assert.deepEqual(report.map((s: any) => s.rosterNumber), [1, 2, 3]);

        const second = await historyOf(fx, 2, SECOND_PERIOD_FROM, SECOND_PERIOD_TO);
        assert.equal(second.rosterNumber, 2, 'the history numbers the student like the report does');

        const third = await historyOf(fx, 3, SECOND_PERIOD_FROM, SECOND_PERIOD_TO);
        assert.equal(third.rosterNumber, 3, 'the history numbers the student like the report does');

        // The withdrawn student keeps a number: the position it would have
        // among the members of the class of the period.
        const withdrawn = await historyOf(fx, 1, SECOND_PERIOD_FROM, SECOND_PERIOD_TO);
        assert.notEqual(withdrawn.rosterNumber, null, 'the number is not null');
        assert.equal(
          withdrawn.rosterNumber, 2,
          'the position it would have among the members of the class of the period',
        );

        // Without a period the class is the one of the whole year, where the
        // withdrawn student still counts and nobody moves.
        const wholeYear = await historyOf(fx, 2);
        assert.equal(
          wholeYear.rosterNumber, 3,
          'the class of the whole year numbers its students from one',
        );
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// The history without a period keeps the class of the whole year
// ─────────────────────────────────────────────────────────────────────
test('the history without a period keeps the class of the whole year', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the class of the whole year numbers its students from one',
      run: async () => {
        const fx = await createClassFixture();
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[3].id, fx.reasonId, WITHDRAWAL_DATE, 'until_withdrawal',
        );

        for (const [index, expected] of [1, 2, 3, 4].entries()) {
          const enrollment = await historyOf(fx, index);
          assert.equal(enrollment.rosterNumber, expected, `${CLASS_NAMES[index]} keeps its place`);
        }
      },
    },
    {
      name: 'a student withdrawn for the whole year leaves the numbers of the others alone',
      run: async () => {
        const fx = await createClassFixture();
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[3].id, fx.reasonId, WITHDRAWAL_DATE, 'whole_year',
        );

        for (const [index, expected] of [1, 2, 3].entries()) {
          const enrollment = await historyOf(fx, index);
          assert.equal(enrollment.rosterNumber, expected, `${CLASS_NAMES[index]} keeps its place`);
        }
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// A student the cohort does not cover keeps a number
// ─────────────────────────────────────────────────────────────────────
test('a student the cohort does not cover keeps a number', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a student withdrawn for the whole year has the position it would have in the class',
      run: async () => {
        const fx = await createClassFixture();
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[3].id, fx.reasonId, WITHDRAWAL_DATE, 'whole_year',
        );

        // The cohort of the class without the student: three members sort
        // before it, so the position it would have is the fourth.
        const withoutRange = await historyOf(fx, 3);
        assert.equal(withoutRange.rosterNumber, 4, 'the number is not null');

        const withRange = await historyOf(fx, 3, FIRST_PERIOD_FROM, FIRST_PERIOD_TO);
        assert.equal(withRange.rosterNumber, 4, 'the number is not null');

        const report = await reportOf(fx, FIRST_PERIOD_FROM, FIRST_PERIOD_TO);
        assert.ok(
          !report.some((s: any) => s.studentName === 'PEREZ MARIA'),
          'the student is not in the report of the period',
        );
      },
    },
    {
      name: 'a student withdrawn before the period has the position it would have in the class',
      run: async () => {
        const fx = await createClassFixture();
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[3].id, fx.reasonId, WITHDRAWAL_DATE, 'until_withdrawal',
        );

        const enrollment = await historyOf(fx, 3, SECOND_PERIOD_FROM, SECOND_PERIOD_TO);
        assert.equal(enrollment.rosterNumber, 4, 'the number is not null');
      },
    },
    {
      name: 'the position is the one the student has among the members of the cohort',
      run: async () => {
        const fx = await createClassFixture();
        // The cohort of the class without the student: only the first member
        // sorts before it, so the position it has among them is the second.
        await insertWithdrawal(
          fx.institution.id, fx.enrollments[1].id, fx.reasonId, WITHDRAWAL_DATE, 'whole_year',
        );

        const enrollment = await historyOf(fx, 1);
        assert.equal(enrollment.rosterNumber, 2, 'the number is not null');

        const report = await reportOf(fx, FIRST_PERIOD_FROM, FIRST_PERIOD_TO);
        assert.deepEqual(report.map((s: any) => s.studentName), ['ALVAREZ JUAN', 'PEÑA LUIS', 'PEREZ MARIA']);
        assert.deepEqual(report.map((s: any) => s.rosterNumber), [1, 2, 3]);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// The listing of the enrollments narrows the cohort to its classes
// ─────────────────────────────────────────────────────────────────────
test('the listing of the enrollments narrows the cohort to its classes', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a listing narrowed to a course and a year keeps the numbers of the class',
      run: async () => {
        const fx = await createClassesFixture();

        const listed = await request(
          'GET',
          `/api/enrollments?course_id=${fx.courseA.id}&academic_year_id=${fx.year.id}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.equal(listed.status, 200);
        assert.equal(listed.body.length, 4);
        assert.deepEqual(listed.body.map((e: any) => e.fullName), CLASS_NAMES);
        assert.deepEqual(listed.body.map((e: any) => e.rosterNumber), [1, 2, 3, 4]);

        const scope = await cohortOfListing(
          `/api/enrollments?course_id=${fx.courseA.id}&academic_year_id=${fx.year.id}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.ok(
          scope.some(c => c.startsWith('m.course_id')),
          `the cohort is narrowed by course: ${scope.join(' | ')}`,
        );
        assert.ok(
          scope.some(c => c.startsWith('m.academic_year_id')),
          `the cohort is narrowed by year: ${scope.join(' | ')}`,
        );
      },
    },
    {
      name: 'a listing narrowed to a list of courses keeps the numbers of every class',
      run: async () => {
        const fx = await createClassesFixture();

        const listed = await request(
          'GET',
          `/api/enrollments?course_ids=${fx.courseA.id},${fx.courseB.id}&academic_year_id=${fx.year.id}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.equal(listed.status, 200);
        assert.equal(listed.body.length, 6);

        const numbersOf = (courseId: number) =>
          listed.body.filter((e: any) => e.courseId === courseId).map((e: any) => e.rosterNumber);
        assert.deepEqual(numbersOf(fx.courseA.id), [1, 2, 3, 4]);
        assert.deepEqual(numbersOf(fx.courseB.id), [1, 2]);

        const scope = await cohortOfListing(
          `/api/enrollments?course_ids=${fx.courseA.id},${fx.courseB.id}&academic_year_id=${fx.year.id}`,
          { token: fx.token, institutionId: fx.institution.id },
        );
        assert.ok(
          scope.some(c => c.startsWith('m.course_id')),
          `the cohort is narrowed by course: ${scope.join(' | ')}`,
        );
      },
    },
    {
      name: 'a listing narrowed to a student keeps the number of its class',
      run: async () => {
        const fx = await createClassesFixture();
        const third = fx.classA[2];

        const listed = await request('GET', `/api/enrollments?student_id=${third.id}`, {
          token: fx.token, institutionId: fx.institution.id,
        });
        assert.equal(listed.status, 200);
        assert.equal(listed.body.length, 1);
        assert.equal(listed.body[0].fullName, 'PEÑA LUIS');
        assert.equal(listed.body[0].rosterNumber, 3, 'the number of the class, not the first one');

        const scope = await cohortOfListing(`/api/enrollments?student_id=${third.id}`, {
          token: fx.token, institutionId: fx.institution.id,
        });
        assert.ok(
          !scope.some(c => c.includes('student_id')),
          `the cohort is not narrowed by student: ${scope.join(' | ')}`,
        );
      },
    },
    {
      name: 'the course scope of the caller narrows the cohort too',
      run: async () => {
        const fx = await createClassesFixture();
        const { token, id: userId } = await createTestUser({
          username: uniqueName(TEST_USER_PREFIX),
          roleName: 'admin',
          institutionId: fx.institution.id,
        });
        await AppDataSource.query(
          `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
          [userId, fx.courseA.id, fx.year.id],
        );

        const listed = await request('GET', '/api/enrollments', { token });
        assert.equal(listed.status, 200);
        assert.equal(listed.body.length, 7, 'the listing shows the courses of the caller');
        const numbersOf = (yearId: number) =>
          listed.body.filter((e: any) => e.academicYearId === yearId).map((e: any) => e.rosterNumber);
        assert.deepEqual(numbersOf(fx.year.id), [1, 2, 3, 4]);
        assert.deepEqual(numbersOf(fx.secondYear.id), [1, 2, 3]);

        const scope = await cohortOfListing('/api/enrollments', { token });
        assert.ok(
          scope.some(c => c.startsWith('m.course_id')),
          `the cohort is narrowed by the courses of the caller: ${scope.join(' | ')}`,
        );
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});
