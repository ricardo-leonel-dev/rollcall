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
import dashboardRouter from '../src/controllers/dashboard.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { AcademicYear } from '../src/entities/AcademicYear';
import { Course } from '../src/entities/Course';
import { Enrollment } from '../src/entities/Enrollment';
import { Institution } from '../src/entities/Institution';
import { Student } from '../src/entities/Student';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_WITHDRAWALS = '29_student_withdrawals.sql';
const MIGRATION_VISIBILITY = '30_student_withdrawals_stats_visibility.sql';

const TEST_INST_PREFIX = '__test_dss_inst_';
const TEST_USER_PREFIX = 'testuser_dss_';

const Y1_START = '2026-01-01';
const Y1_END = '2026-12-31';

// The day with two absences and one tardy, the day with a tardy alone and the
// day that only the other class has records on.
const DAY_FULL = '2026-05-04';
const DAY_TARDY_ONLY = '2026-05-05';
const DAY_OTHER_CLASS = '2026-05-06';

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

  await AppDataSource.query(
    `DELETE FROM justification_absences WHERE absence_id IN (
        SELECT a.id FROM absences a JOIN institutions i ON i.id = a.institution_id WHERE i.name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM justifications WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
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
    name: uniqueName('__test_dss_course_'),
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
    startDate: Y1_START,
    endDate: Y1_END,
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

async function insertAbsence(
  institutionId: number,
  enrollmentId: number,
  date: string,
  type: 'F' | 'AT',
): Promise<number> {
  const [row] = await AppDataSource.query(
    `INSERT INTO absences (institution_id, enrollment_id, date, type) VALUES ($1, $2, $3, $4) RETURNING id`,
    [institutionId, enrollmentId, date, type],
  );
  return Number(row.id);
}

async function justifyAbsence(
  institutionId: number,
  enrollmentId: number,
  absenceId: number,
): Promise<void> {
  const [justification] = await AppDataSource.query(
    `INSERT INTO justifications (enrollment_id, institution_id, reason) VALUES ($1, $2, $3) RETURNING id`,
    [enrollmentId, institutionId, 'Justificación de prueba'],
  );
  await AppDataSource.query(
    `INSERT INTO justification_absences (justification_id, absence_id) VALUES ($1, $2)`,
    [justification.id, absenceId],
  );
}

async function request(
  method: string,
  urlPath: string,
  opts: { token?: string | null; institutionId?: number | null } = {},
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  if (opts.institutionId != null) headers['X-Institution-Id'] = String(opts.institutionId);
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers });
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
  otherCourse: Course;
  token: string;
  // The three students of the class the summary is about, and the student of
  // the other class.
  enrollments: Enrollment[];
  otherEnrollment: Enrollment;
}

async function createFixture(): Promise<Fixture> {
  const institution = await createTestInstitution();
  const year = await createAcademicYear(institution.id);
  const course = await createCourse(institution.id);
  const otherCourse = await createCourse(institution.id);

  const enrollments: Enrollment[] = [];
  for (const name of ['ALFA PRUEBA', 'BETA PRUEBA', 'GAMMA PRUEBA']) {
    const student = await createStudent(institution.id, name);
    enrollments.push(await createEnrollment(institution.id, student.id, course.id, year.id));
  }
  const otherStudent = await createStudent(institution.id, 'OMEGA PRUEBA');
  const otherEnrollment = await createEnrollment(
    institution.id, otherStudent.id, otherCourse.id, year.id,
  );

  // One day with two absences and one tardy: the absence of ALFA is
  // justified, the absence of BETA is not and the tardy of GAMMA is.
  const alfaAbsence = await insertAbsence(institution.id, enrollments[0].id, DAY_FULL, 'F');
  await justifyAbsence(institution.id, enrollments[0].id, alfaAbsence);
  await insertAbsence(institution.id, enrollments[1].id, DAY_FULL, 'F');
  const gammaTardy = await insertAbsence(institution.id, enrollments[2].id, DAY_FULL, 'AT');
  await justifyAbsence(institution.id, enrollments[2].id, gammaTardy);

  // A second day of the same class, with a tardy alone.
  await insertAbsence(institution.id, enrollments[1].id, DAY_TARDY_ONLY, 'AT');

  // A day that only the other class has records on.
  const otherAbsence = await insertAbsence(institution.id, otherEnrollment.id, DAY_OTHER_CLASS, 'F');
  await justifyAbsence(institution.id, otherEnrollment.id, otherAbsence);

  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: 'superadmin',
    institutionId: null,
  });

  return { institution, year, course, otherCourse, token, enrollments, otherEnrollment };
}

function summaryOf(fx: Fixture, query = ''): Promise<{ status: number; body: any }> {
  return request('GET', `/api/dashboard/summary${query}`, {
    token: fx.token,
    institutionId: fx.institution.id,
  });
}

function dayOf(body: any, date: string): any {
  const day = body.absencesByDay.find((d: any) => d.date === date);
  assert.ok(day, `the summary has the day ${date}`);
  return day;
}

function courseOf(body: any, name: string): any {
  const course = body.byCourse.find((c: any) => c.course === name);
  assert.ok(course, `the summary has the course ${name}`);
  return course;
}

before(async () => {
  await AppDataSource.initialize();
  await runMigration(MIGRATION_WITHDRAWALS);
  await runMigration(MIGRATION_VISIBILITY);

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/dashboard', dashboardRouter);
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
// The daily chart separates absences from tardies
// ─────────────────────────────────────────────────────────────────────
test('the daily series tells absences and tardies apart', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a day with two absences and one tardy',
      run: async () => {
        const fx = await createFixture();
        const summary = await summaryOf(fx);
        assert.equal(summary.status, 200);

        const day = dayOf(summary.body, DAY_FULL);
        assert.equal(day.absences, 2);
        assert.equal(day.tardies, 1);
        assert.equal(day.count, 3);
        assert.equal(day.count, day.absences + day.tardies);
      },
    },
    {
      name: 'a day with a tardy alone',
      run: async () => {
        const fx = await createFixture();
        const summary = await summaryOf(fx);
        assert.equal(summary.status, 200);

        const day = dayOf(summary.body, DAY_TARDY_ONLY);
        assert.equal(day.absences, 0);
        assert.equal(day.tardies, 1);
        assert.equal(day.count, 1);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// Every class counts its justified records
// ─────────────────────────────────────────────────────────────────────
test('the class breakdown counts the justified absences and tardies', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a justified absence, an unjustified absence and a justified tardy',
      run: async () => {
        const fx = await createFixture();
        const summary = await summaryOf(fx);
        assert.equal(summary.status, 200);

        const course = courseOf(summary.body, fx.course.name);
        assert.equal(course.justifiedAbsences, 1);
        assert.equal(course.justifiedTardies, 1);
        assert.equal(course.totalAbsences, 2);
        assert.equal(course.totalTardies, 2);
      },
    },
    {
      name: 'a class whose only record is justified',
      run: async () => {
        const fx = await createFixture();
        const summary = await summaryOf(fx);
        assert.equal(summary.status, 200);

        const other = courseOf(summary.body, fx.otherCourse.name);
        assert.equal(other.justifiedAbsences, 1);
        assert.equal(other.justifiedTardies, 0);
        assert.equal(other.totalAbsences, 1);
        assert.equal(other.totalTardies, 0);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// The new fields follow the filters of the summary
// ─────────────────────────────────────────────────────────────────────
test('the new fields leave out what the filters leave out', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a period that does not cover the justified records',
      run: async () => {
        const fx = await createFixture();
        const summary = await summaryOf(
          fx, `?date_from=${DAY_TARDY_ONLY}&date_to=${DAY_TARDY_ONLY}`,
        );
        assert.equal(summary.status, 200);

        const days = summary.body.absencesByDay.map((d: any) => d.date);
        assert.deepEqual(days, [DAY_TARDY_ONLY]);
        const day = dayOf(summary.body, DAY_TARDY_ONLY);
        assert.equal(day.absences, 0);
        assert.equal(day.tardies, 1);

        const course = courseOf(summary.body, fx.course.name);
        assert.equal(course.justifiedAbsences, 0);
        assert.equal(course.justifiedTardies, 0);
        assert.equal(course.totalTardies, 1);
      },
    },
    {
      name: 'a class that leaves the records of the other one out',
      run: async () => {
        const fx = await createFixture();
        const summary = await summaryOf(fx, `?course_id=${fx.course.id}`);
        assert.equal(summary.status, 200);

        const names = summary.body.byCourse.map((c: any) => c.course);
        assert.deepEqual(names, [fx.course.name]);
        assert.ok(
          !summary.body.absencesByDay.some((d: any) => d.date === DAY_OTHER_CLASS),
          'the day of the other class is not there',
        );

        const course = courseOf(summary.body, fx.course.name);
        assert.equal(course.justifiedAbsences, 1);
        assert.equal(course.justifiedTardies, 1);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// The ranking carries the enrollment of every student
// ─────────────────────────────────────────────────────────────────────
test('every student of the ranking carries its enrollment', async () => {
  const fx = await createFixture();
  const summary = await summaryOf(fx);
  assert.equal(summary.status, 200);

  const top = summary.body.topStudents.find((s: any) => s.studentName === 'BETA PRUEBA');
  assert.ok(top, 'the student with unjustified records is in the ranking');
  assert.equal(typeof top.enrollmentId, 'number');
  assert.equal(top.enrollmentId, fx.enrollments[1].id);
});
