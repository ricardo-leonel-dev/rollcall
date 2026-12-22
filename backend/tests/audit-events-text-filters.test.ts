import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import auditEventRouter from '../src/controllers/audit-event.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { AcademicYear } from '../src/entities/AcademicYear';
import { Course } from '../src/entities/Course';
import { Enrollment } from '../src/entities/Enrollment';
import { Institution } from '../src/entities/Institution';
import { Role } from '../src/entities/Role';
import { RolePermission } from '../src/entities/RolePermission';
import { Student } from '../src/entities/Student';
import { UserCourse } from '../src/entities/UserCourse';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import { recordEvents, buildAuditEventSql } from '../src/services/domain-event.service';
import { auditEventQuery, platformAuditEventQuery, INVALID_QUERY } from '../src/schemas/audit-event.schema';
import type { AuditEventQuery, DomainEventInput } from '../src/services/domain-event.service';

// The audit trail needs the table itself, the snapshot of the actor, the
// access events of the platform and the blocked login.
const MIGRATION_FILES = [
  '28_domain_events.sql',
  '38_domain_events_actor_snapshot.sql',
  '39_domain_events_platform_access.sql',
  '40_domain_events_login_rate_limited.sql',
];

const TEST_INST_PREFIX = '__test_tf_inst_';
const TEST_ROLE_PREFIX = '__test_tf_role_';
const TEST_USER_PREFIX = 'testuser_tf_';
// The attempted usernames of the tenantless events: they name no user, so
// they are purged by their own prefix.
const TEST_ATTEMPT_PREFIX = '__test_tf_attempt_';

// A tag that names the data of this run, so a search term never reaches the
// rows another suite left behind.
const RUN_TAG = randomBytes(4).toString('hex');

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;

let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  // Short enough to fit the narrowest name column (academic_years.name is
  // varchar(20)) while still being unique inside the run.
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

// The rows of the audit table are removed only inside a transaction with the
// purge flag set: the table is append-only.
async function purgeRows(sql: string, params: unknown[] = []): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(sql, params);
  });
}

// The tenantless access rows an aborted run of the suites of the access
// trail can leave behind (a blocked login, a failed attempt of a test user).
// They are purged before the migration of the platform events runs: that
// migration narrows the check of the tenantless rows, and a leftover of a
// later type would make it fail. Only the prefixes of those suites are
// purged, never a row of a real user.
const LEFTOVER_PREFIXES = ['testuser\\_acc\\_%', 'testuser\\_rl\\_%', 'testuser\\_tf\\_%', '\\_\\_test\\_tf\\_attempt\\_%'];

async function purgeTenantlessLeftovers(): Promise<void> {
  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IS NULL AND entity_type = 'access'
        AND (payload->>'username' LIKE ANY($1::text[]) OR actor_username LIKE ANY($1::text[]))`,
    [LEFTOVER_PREFIXES],
  );
}

async function purge(): Promise<void> {
  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)
         OR (institution_id IS NULL
             AND (payload->>'username' LIKE $2 OR actor_username LIKE $3))`,
    [`${TEST_INST_PREFIX}%`, `${TEST_ATTEMPT_PREFIX}%`, `${TEST_USER_PREFIX}%`],
  );

  const inst = [`${TEST_INST_PREFIX}%`];
  const users = [`${TEST_USER_PREFIX}%`];

  await AppDataSource.query(`DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM user_courses WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`, users);
  await AppDataSource.query(`DELETE FROM user_courses WHERE academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`, inst);
  await AppDataSource.query(`DELETE FROM user_modules WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`, users);
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(`DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

async function createTestRole(perms: Array<{ resource: string; canRead?: boolean }>): Promise<Role> {
  const roleRepo = AppDataSource.getRepository(Role);
  const role = await roleRepo.save(roleRepo.create({
    name: uniqueName(TEST_ROLE_PREFIX),
    description: null,
    isActive: true,
    deletedAt: null,
  }));

  const permRepo = AppDataSource.getRepository(RolePermission);
  for (const p of perms) {
    await permRepo.save(permRepo.create({
      roleId: role.id,
      resource: p.resource,
      canRead: p.canRead ?? false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    }));
  }
  return role;
}

interface TestUser {
  id: number;
  username: string;
  token: string;
}

async function newUser(username: string, roleName: string, institutionId: number | null): Promise<TestUser> {
  const user = await createTestUser({ username, roleName, institutionId });
  return { id: user.id, username: user.username, token: user.token };
}

interface Fixture {
  instA: Institution;
  instB: Institution;
  yearA: AcademicYear;
  courseA: Course;
  courseB: Course;
  enrollmentA: Enrollment;
  enrollmentB: Enrollment;
  adminA: TestUser;
  scopedA: TestUser;
  superadmin: TestUser;
  jdoeActor: TestUser;
  teacherActor: TestUser;
}

async function createFixture(): Promise<Fixture> {
  const instRepo = AppDataSource.getRepository(Institution);
  const instA = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX), isActive: true, logoUrl: null, primaryColor: null, secondaryColor: null,
  }));
  const instB = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX), isActive: true, logoUrl: null, primaryColor: null, secondaryColor: null,
  }));

  const yearRepo = AppDataSource.getRepository(AcademicYear);
  const yearA = await yearRepo.save(yearRepo.create({
    name: uniqueName('y'), institutionId: instA.id,
    startDate: '2026-01-01', endDate: '2026-12-31', isActive: true, deletedAt: null,
  }));

  const courseRepo = AppDataSource.getRepository(Course);
  const courseA = await courseRepo.save(courseRepo.create({
    name: uniqueName('__test_tf_course_'), fullName: null, section: null,
    institutionId: instA.id, shift: 'MATUTINA', isActive: true, deletedAt: null,
  }));
  const courseB = await courseRepo.save(courseRepo.create({
    name: uniqueName('__test_tf_course_'), fullName: null, section: null,
    institutionId: instA.id, shift: 'MATUTINA', isActive: true, deletedAt: null,
  }));

  const studentRepo = AppDataSource.getRepository(Student);
  const studentA = await studentRepo.save(studentRepo.create({
    idNumber: null, name: uniqueName('__test_tf_student_'), institutionId: instA.id,
    gender: null, birthDate: null, isActive: true, deletedAt: null,
  }));
  const studentB = await studentRepo.save(studentRepo.create({
    idNumber: null, name: uniqueName('__test_tf_student_'), institutionId: instA.id,
    gender: null, birthDate: null, isActive: true, deletedAt: null,
  }));

  const enrollmentRepo = AppDataSource.getRepository(Enrollment);
  const enrollmentA = await enrollmentRepo.save(enrollmentRepo.create({
    studentId: studentA.id, courseId: courseA.id, academicYearId: yearA.id, institutionId: instA.id,
    guardianId: null, studentPhone: null, studentEmail: null, createdByUserId: null, isActive: true, deletedAt: null,
  }));
  const enrollmentB = await enrollmentRepo.save(enrollmentRepo.create({
    studentId: studentB.id, courseId: courseB.id, academicYearId: yearA.id, institutionId: instA.id,
    guardianId: null, studentPhone: null, studentEmail: null, createdByUserId: null, isActive: true, deletedAt: null,
  }));

  const readerRole = await createTestRole([{ resource: 'audit-events', canRead: true }]);

  // The reader of the whole institution: it has no course of its own, so it
  // sees every course.
  const adminA = await newUser(uniqueName(`${TEST_USER_PREFIX}admin_`), readerRole.name, instA.id);

  // The reader of one course: the listing of the institution is refused to
  // it, unless it asks for one enrollment.
  const scopedA = await newUser(uniqueName(`${TEST_USER_PREFIX}scoped_`), readerRole.name, instA.id);
  await AppDataSource.getRepository(UserCourse).save(
    AppDataSource.getRepository(UserCourse).create({
      userId: scopedA.id, courseId: courseA.id, academicYearId: yearA.id,
    }),
  );

  // The actors of the events: their username is the one the snapshot keeps.
  const jdoeActor = await newUser(`${TEST_USER_PREFIX}jdoe_y${RUN_TAG}`, readerRole.name, null);
  const teacherActor = await newUser(`${TEST_USER_PREFIX}teacher_x${RUN_TAG}`, readerRole.name, instA.id);

  const superadmin = await newUser(uniqueName(`${TEST_USER_PREFIX}super_`), 'superadmin', null);

  return {
    instA, instB, yearA, courseA, courseB, enrollmentA, enrollmentB,
    adminA, scopedA, superadmin, jdoeActor, teacherActor,
  };
}

// The batch of events of one transaction: they share the same instant, so
// the listing orders them by their id.
async function record(events: DomainEventInput[]): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await recordEvents(em, events);
  });
}

// The event of one tenantless attempt: it names no user and no institution.
// The attempted username carries the prefix of the suite, so the rows of a
// run are purged with the rest of it.
function attempt(username: string, extra: Record<string, unknown> = {}): DomainEventInput {
  return {
    institutionId: null,
    eventType: 'LoginFailed',
    entityType: 'access',
    entityId: null,
    actorUserId: null,
    payload: { before: null, after: null, username: `${TEST_ATTEMPT_PREFIX}${username}`, ...extra },
  };
}

async function request(
  method: string,
  urlPath: string,
  opts: { token?: string | null; institutionId?: number | null } = {},
): Promise<{ status: number; body: any; text: string }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  if (opts.institutionId != null) headers['X-Institution-Id'] = String(opts.institutionId);
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body, text };
}

// The ids of the events the listing answers, in the order it answers them.
async function idsOf(query: string, opts: { token?: string | null; institutionId?: number | null }): Promise<number[]> {
  const res = await request('GET', `/api/audit-events?${query}`, opts);
  assert.equal(res.status, 200, `the listing answered: ${res.text}`);
  return res.body.items.map((i: any) => Number(i.id));
}

// The types of the given events, sorted, so a test can tell which kinds of
// event a listing answered.
async function typesOf(ids: number[]): Promise<string[]> {
  const rows = await AppDataSource.query(`SELECT event_type FROM domain_events WHERE id = ANY($1::int[])`, [ids]);
  return rows.map((r: any) => r.event_type).sort();
}

// The ids of the given events, newest first: the order the listing promises.
async function newestFirst(ids: number[]): Promise<number[]> {
  const rows = await AppDataSource.query(
    `SELECT id FROM domain_events WHERE id = ANY($1::int[]) ORDER BY occurred_at DESC, id DESC`,
    [ids],
  );
  return rows.map((r: any) => Number(r.id));
}

before(async () => {
  await AppDataSource.initialize();
  // The course-scoping fixture needs user_courses.academic_year_id.
  await AppDataSource.query(`ALTER TABLE user_courses ADD COLUMN IF NOT EXISTS academic_year_id INTEGER`);
  for (const file of MIGRATION_FILES) {
    if (file === '39_domain_events_platform_access.sql') await purgeTenantlessLeftovers();
    await runMigration(file);
  }

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/audit-events', auditEventRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await purge();
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(purge);

// ─────────────────────────────────────────────────────────────────────
// The search terms of the audit listing
// ─────────────────────────────────────────────────────────────────────

test('the listing finds the events of a username, whatever its case', async () => {
  const fx = await createFixture();

  await record([
    // The attempted username of a failed login: it is in the payload.
    attempt(`JDoe_x${RUN_TAG}`),
    // A login that succeeded carries no attempted username: the actor is
    // the only name the event has.
    {
      institutionId: null, eventType: 'LoginSucceeded', entityType: 'access',
      entityId: fx.jdoeActor.id, actorUserId: fx.jdoeActor.id,
      payload: { before: null, after: null },
    },
    // The attempted username of a blocked login.
    {
      institutionId: null, eventType: 'LoginRateLimited', entityType: 'access',
      entityId: null, actorUserId: null,
      payload: { before: null, after: null, username: `${TEST_ATTEMPT_PREFIX}jdoe_z${RUN_TAG}` },
    },
    // An attempt of a name nobody uses.
    attempt(`nobody${RUN_TAG}`),
    // An event of the institution, recorded by the teacher.
    {
      institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
      entityId: 701, actorUserId: fx.teacherActor.id,
      payload: { before: null, after: { id: 701, enrollmentId: fx.enrollmentA.id } },
    },
  ]);

  // The attempted username is found without regard to the case.
  const attempted = await idsOf(`scope=platform&username=${encodeURIComponent(`doe_x${RUN_TAG}`)}`, { token: fx.superadmin.token });
  assert.equal(attempted.length, 1, 'only the failed attempt of that name comes back');
  const attemptedEvent = await AppDataSource.query(`SELECT event_type FROM domain_events WHERE id = $1`, [attempted[0]]);
  assert.equal(attemptedEvent[0].event_type, 'LoginFailed');

  // The actor of a login that succeeded is found too.
  const actor = await idsOf(`scope=platform&username=${encodeURIComponent(`JDOE_Y${RUN_TAG}`)}`, { token: fx.superadmin.token });
  assert.equal(actor.length, 1, 'the login of that actor comes back');
  const actorEvent = await AppDataSource.query(`SELECT actor_username FROM domain_events WHERE id = $1`, [actor[0]]);
  assert.equal(actorEvent[0].actor_username, fx.jdoeActor.username);

  // The attempted username of a blocked login is found.
  const blocked = await idsOf(`scope=platform&username=${encodeURIComponent(`jdoe_z${RUN_TAG}`)}`, { token: fx.superadmin.token });
  assert.equal(blocked.length, 1, 'the blocked login of that name comes back');
  const blockedEvent = await AppDataSource.query(`SELECT event_type FROM domain_events WHERE id = $1`, [blocked[0]]);
  assert.equal(blockedEvent[0].event_type, 'LoginRateLimited');

  // The actor of an event of the institution is found in the listing of the
  // institution.
  const teacher = await idsOf(`username=${encodeURIComponent(`teacher_x${RUN_TAG}`)}`, { token: fx.adminA.token });
  assert.equal(teacher.length, 1, 'the absence of the teacher comes back');

  // A name nobody uses answers an empty page, in both listings.
  for (const query of [
    `username=${encodeURIComponent(`nomatch_x${RUN_TAG}`)}`,
    `scope=platform&username=${encodeURIComponent(`nomatch_x${RUN_TAG}`)}`,
  ]) {
    const res = await request('GET', `/api/audit-events?${query}`, { token: query.includes('platform') ? fx.superadmin.token : fx.adminA.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items, [], 'the page is empty');
    assert.equal(res.body.nextBeforeId, null, 'there is nothing to page');
  }

  // The term is trimmed: the padded term finds the same events.
  const padded = await idsOf(`scope=platform&username=${encodeURIComponent(`  jdoe_x${RUN_TAG}  `)}`, { token: fx.superadmin.token });
  const unpadded = await idsOf(`scope=platform&username=${encodeURIComponent(`jdoe_x${RUN_TAG}`)}`, { token: fx.superadmin.token });
  assert.deepEqual(padded, unpadded, 'the padded term finds the same events');
  assert.equal(padded.length, 1);

  // The term is trimmed in the listing of the institution too.
  const paddedOfInstitution = await idsOf(`username=${encodeURIComponent(`  teacher_x${RUN_TAG}  `)}`, { token: fx.adminA.token });
  assert.deepEqual(paddedOfInstitution, teacher, 'the padded term finds the same events of the institution');
  assert.equal(paddedOfInstitution.length, 1);
});

test('the listing finds the events of an address', async () => {
  const fx = await createFixture();

  await record([
    attempt(`addr${RUN_TAG}`, { ip: '10.77.30.40' }),
    attempt(`v6${RUN_TAG}`, { ip: '2001:DB8::1' }),
    // An event with no address at all, and one whose address is null.
    {
      institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
      entityId: 801, actorUserId: fx.adminA.id,
      payload: { before: null, after: { id: 801, enrollmentId: fx.enrollmentA.id } },
    },
    {
      institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
      entityId: 802, actorUserId: fx.adminA.id,
      payload: { before: null, after: { id: 802, enrollmentId: fx.enrollmentA.id }, ip: null },
    },
    // An export of the institution, with the address of the client.
    {
      institutionId: fx.instA.id, eventType: 'ExcelExported', entityType: 'academic_year',
      entityId: fx.yearA.id, actorUserId: fx.adminA.id,
      payload: { before: null, after: null, ip: '10.77.30.40' },
    },
  ]);

  // A part of the address is enough.
  const part = await idsOf(`scope=platform&ip=${encodeURIComponent('77.30')}`, { token: fx.superadmin.token });
  assert.equal(part.length, 1, 'only the attempt of that address comes back');

  // The address of an IPv6 client is found too.
  const v6 = await idsOf(`scope=platform&ip=${encodeURIComponent('db8')}`, { token: fx.superadmin.token });
  assert.equal(v6.length, 1, 'only the attempt of that address comes back');

  // The whole address of the export is found in the listing of the
  // institution, and the events without an address are not.
  const exported = await idsOf(`ip=${encodeURIComponent('10.77.30.40')}`, { token: fx.adminA.token });
  assert.equal(exported.length, 1, 'only the export comes back');
  const exportedEvent = await AppDataSource.query(`SELECT event_type FROM domain_events WHERE id = $1`, [exported[0]]);
  assert.equal(exportedEvent[0].event_type, 'ExcelExported');

  const withoutAddress = await idsOf(`ip=${encodeURIComponent('10')}`, { token: fx.adminA.token });
  assert.deepEqual(withoutAddress, exported, 'the events without an address are left out');
});

test('the wildcards of a search term are matched literally', async () => {
  const fx = await createFixture();

  const names = [
    `a%b_x${RUN_TAG}`,
    `aZZb_x${RUN_TAG}`,
    `a_b_x${RUN_TAG}`,
    `aXb_x${RUN_TAG}`,
    `a\\b_x${RUN_TAG}`,
    `ab_x${RUN_TAG}`,
  ];

  await record(names.map((username, index) => ({
    institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
    entityId: 900 + index, actorUserId: fx.adminA.id,
    payload: { before: null, after: { id: 900 + index }, username },
  })));

  const idsOfName = async (term: string): Promise<number[]> =>
    idsOf(`username=${encodeURIComponent(term)}`, { token: fx.adminA.token });

  // The percent is a character of the name, not a wildcard.
  const percent = await idsOfName(`a%b_x${RUN_TAG}`);
  assert.equal(percent.length, 1, 'only the name with the percent comes back');

  // The underscore is a character of the name, not a wildcard.
  const underscore = await idsOfName(`a_b_x${RUN_TAG}`);
  assert.equal(underscore.length, 1, 'only the name with the underscore comes back');

  // The backslash is a character of the name too.
  const backslash = await idsOfName(`a\\b_x${RUN_TAG}`);
  assert.equal(backslash.length, 1, 'only the name with the backslash comes back');

  // A lone backslash is a valid term, never a broken pattern: it finds the
  // names that hold one.
  const lone = await request('GET', `/api/audit-events?username=${encodeURIComponent('\\')}`, { token: fx.adminA.token });
  assert.equal(lone.status, 200, 'the listing answered');
  assert.deepEqual(lone.body.items.map((i: any) => Number(i.id)), backslash, 'the name with the backslash comes back');
});

test('an empty or too long search term is rejected', async () => {
  const fx = await createFixture();

  const views = [
    { token: fx.adminA.token, query: '' },
    { token: fx.superadmin.token, query: '&scope=platform' },
  ];

  const rejected = [
    'username=',
    `username=${encodeURIComponent(' '.repeat(3))}`,
    `ip=${encodeURIComponent(' '.repeat(3))}`,
    `username=${'a'.repeat(256)}`,
    `ip=${'a'.repeat(256)}`,
  ];

  for (const view of views) {
    for (const query of rejected) {
      const res = await request('GET', `/api/audit-events?${query}${view.query}`, { token: view.token });
      assert.equal(res.status, 400, `${query} is rejected`);
      assert.equal(res.body.error, 'Parámetros de consulta inválidos');
    }
  }

  // A term of the longest accepted length answers.
  for (const view of views) {
    const longest = await request('GET', `/api/audit-events?ip=${'a'.repeat(255)}${view.query}`, { token: view.token });
    assert.equal(longest.status, 200, 'the longest term is accepted');

    // The length is counted once the term is trimmed.
    const padded = await request('GET', `/api/audit-events?username=${encodeURIComponent(`  ${'a'.repeat(255)}  `)}${view.query}`, { token: view.token });
    assert.equal(padded.status, 200, 'the padded term of the longest length is accepted');
  }

  // A repeated term is answered with the first one.
  await record([{
    institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
    entityId: 950, actorUserId: fx.adminA.id,
    payload: { before: null, after: { id: 950 }, username: `a${RUN_TAG}` },
  }, {
    institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
    entityId: 951, actorUserId: fx.adminA.id,
    payload: { before: null, after: { id: 951 }, username: `b${RUN_TAG}` },
  }]);

  const repeated = await idsOf(`username=a${RUN_TAG}&username=b${RUN_TAG}`, { token: fx.adminA.token });
  assert.equal(repeated.length, 1, 'only the events of the first term come back');
  const repeatedEvent = await AppDataSource.query(`SELECT payload->>'username' AS username FROM domain_events WHERE id = $1`, [repeated[0]]);
  assert.equal(repeatedEvent[0].username, `a${RUN_TAG}`);
});

// The query parser of the application never builds an object out of a query
// string, so the schema of the listing is handed one directly.
test('a search term that is not a string is rejected', async () => {
  const notStrings: Array<{ name: string; query: unknown }> = [
    { name: 'a username object', query: { username: { a: 'x' } } },
    { name: 'an address object', query: { ip: { a: 'x' } } },
    { name: 'a repeated username whose first value is an object', query: { username: [{ a: 'x' }, 'x'] } },
    { name: 'a numeric address', query: { ip: 10 } },
  ];

  for (const view of [
    { schema: auditEventQuery, label: 'institution' },
    { schema: platformAuditEventQuery, label: 'platform' },
  ]) {
    for (const c of notStrings) {
      const result = view.schema.safeParse(c.query);
      assert.equal(result.success, false, `${c.name} is rejected in the ${view.label} listing`);
      if (result.success) continue;
      assert.ok(result.error.issues.length > 0, `${c.name} names what is wrong`);
      assert.ok(
        result.error.issues.every((issue) => issue.message === INVALID_QUERY),
        `${c.name} is rejected with the message of the listing`,
      );
    }
  }
});

test('a search term combines with the other filters', async () => {
  const fx = await createFixture();

  await record([
    attempt(`jdoe_a${RUN_TAG}`, { ip: '10.77.30.40' }),
    attempt(`jdoe_a${RUN_TAG}`, { ip: '10.99.99.99' }),
    attempt(`other_a${RUN_TAG}`, { ip: '10.77.30.40' }),
    attempt(`jdoe_b${RUN_TAG}`, { ip: '10.155.77.1' }),
    attempt(`other_b${RUN_TAG}`),
    // A blocked login of the same name and the same address: only the type
    // tells it apart from the failed one.
    {
      institutionId: null, eventType: 'LoginRateLimited', entityType: 'access',
      entityId: null, actorUserId: null,
      payload: { before: null, after: null, username: `${TEST_ATTEMPT_PREFIX}jdoe_b${RUN_TAG}`, ip: '10.155.77.2' },
    },
  ]);

  // The same attempt of another day: it does not come back with the range
  // of today.
  await AppDataSource.query(
    `INSERT INTO domain_events (institution_id, event_type, entity_type, entity_id, payload, occurred_at)
     VALUES (NULL, 'LoginFailed', 'access', NULL, $1::jsonb, now() - interval '2 days')`,
    [JSON.stringify({ before: null, after: null, username: `${TEST_ATTEMPT_PREFIX}jdoe_b${RUN_TAG}` })],
  );

  const both = await idsOf(`scope=platform&username=${encodeURIComponent(`jdoe_a${RUN_TAG}`)}&ip=${encodeURIComponent('10.77')}`, { token: fx.superadmin.token });
  assert.equal(both.length, 1, 'only the attempt of that name and that address comes back');

  const otherAddress = await idsOf(`scope=platform&username=${encodeURIComponent(`jdoe_a${RUN_TAG}`)}&ip=${encodeURIComponent('10.99')}`, { token: fx.superadmin.token });
  assert.equal(otherAddress.length, 1, 'the attempt of the other address comes back');
  assert.notEqual(otherAddress[0], both[0]);

  const [todayRow] = await AppDataSource.query(`SELECT (now() AT TIME ZONE 'America/Guayaquil')::date::text AS today`);
  const today = todayRow.today;
  const byName = `scope=platform&username=${encodeURIComponent(`jdoe_b${RUN_TAG}`)}&date_from=${today}&date_to=${today}`;

  // Without the type, both events of today come back: the type is what
  // drops the blocked login below.
  const anyType = await idsOf(byName, { token: fx.superadmin.token });
  assert.deepEqual(await typesOf(anyType), ['LoginFailed', 'LoginRateLimited'], 'both events of today come back');

  const ofToday = await idsOf(`${byName}&event_type=LoginFailed`, { token: fx.superadmin.token });
  assert.equal(ofToday.length, 1, 'only the failed attempt of today comes back');
  assert.deepEqual(await typesOf(ofToday), ['LoginFailed']);

  const blockedToday = await idsOf(`${byName}&event_type=LoginRateLimited`, { token: fx.superadmin.token });
  assert.equal(blockedToday.length, 1, 'only the blocked login of today comes back');
  assert.deepEqual(await typesOf(blockedToday), ['LoginRateLimited']);

  // The address combines with the type the same way.
  const byAddress = `scope=platform&ip=${encodeURIComponent('10.155.77.')}`;
  assert.deepEqual(
    await typesOf(await idsOf(byAddress, { token: fx.superadmin.token })),
    ['LoginFailed', 'LoginRateLimited'],
    'both events of that address come back',
  );
  assert.deepEqual(
    await typesOf(await idsOf(`${byAddress}&event_type=LoginRateLimited`, { token: fx.superadmin.token })),
    ['LoginRateLimited'],
    'only the blocked login of that address comes back',
  );
});

test('a search term pages with the cursor without gaps', async () => {
  const fx = await createFixture();

  await record([
    attempt(`paged_a${RUN_TAG}`),
    attempt(`paged_a${RUN_TAG}`),
    attempt(`other_a${RUN_TAG}`),
  ]);

  // The last row written is the oldest one: newest first is the order of the
  // instant before the order of the id.
  const [older] = await AppDataSource.query(
    `INSERT INTO domain_events (institution_id, event_type, entity_type, entity_id, payload, occurred_at)
     VALUES (NULL, 'LoginFailed', 'access', NULL, $1::jsonb, now() - interval '1 hour')
     RETURNING id`,
    [JSON.stringify({ before: null, after: null, username: `${TEST_ATTEMPT_PREFIX}paged_a${RUN_TAG}` })],
  );

  const page1 = await request('GET', `/api/audit-events?scope=platform&username=${encodeURIComponent(`paged_a${RUN_TAG}`)}&limit=2`, { token: fx.superadmin.token });
  assert.equal(page1.status, 200);
  assert.equal(page1.body.items.length, 2, 'the page holds two events');
  assert.ok(page1.body.nextBeforeId, 'the page names the next one');

  const page2 = await request('GET', `/api/audit-events?scope=platform&username=${encodeURIComponent(`paged_a${RUN_TAG}`)}&limit=2&before_id=${page1.body.nextBeforeId}`, { token: fx.superadmin.token });
  assert.equal(page2.status, 200);
  assert.equal(page2.body.items.length, 1, 'the second page holds the last event');
  assert.equal(page2.body.nextBeforeId, null, 'there is nothing left to page');

  const paged = [...page1.body.items, ...page2.body.items].map((i: any) => Number(i.id));
  assert.equal(new Set(paged).size, 3, 'no event comes back twice');
  assert.deepEqual(paged, await newestFirst(paged), 'the pages come back newest first');
  assert.equal(paged[2], Number(older.id), 'the oldest event comes last, though its id is the highest');

  // The same walk in the listing of the institution.
  await record([1, 2, 3].map(n => ({
    institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
    entityId: 960 + n, actorUserId: fx.teacherActor.id,
    payload: { before: null, after: { id: 960 + n }, ip: '10.77.30.40' },
  })));
  const [olderOfInstitution] = await AppDataSource.query(
    `INSERT INTO domain_events (institution_id, event_type, entity_type, entity_id, actor_user_id, actor_username, payload, occurred_at)
     VALUES ($1, 'AbsenceRecorded', 'absence', 964, $2, $3, $4::jsonb, now() - interval '1 hour')
     RETURNING id`,
    [fx.instA.id, fx.teacherActor.id, fx.teacherActor.username, JSON.stringify({ before: null, after: { id: 964 }, ip: '10.77.30.40' })],
  );

  const walked: number[] = [];
  let before: number | null = null;
  for (let page = 0; page < 5; page += 1) {
    const query = `username=${encodeURIComponent(`teacher_x${RUN_TAG}`)}&ip=${encodeURIComponent('10.77.30.40')}&limit=1${before ? `&before_id=${before}` : ''}`;
    const res = await request('GET', `/api/audit-events?${query}`, { token: fx.adminA.token });
    assert.equal(res.status, 200);
    if (!res.body.items.length) break;
    walked.push(Number(res.body.items[0].id));
    before = res.body.nextBeforeId;
    if (!before) break;
  }

  assert.equal(walked.length, 4, 'every matching event came back exactly once');
  assert.equal(new Set(walked).size, 4, 'no event came back twice');
  assert.deepEqual(walked, await newestFirst(walked), 'the walk comes back newest first');
  assert.equal(walked[3], Number(olderOfInstitution.id), 'the oldest event comes last, though its id is the highest');
});

test('a search term keeps the enrollment and the tenant of the caller', async () => {
  const fx = await createFixture();

  await record([
    // The absence of the enrollment of the course of the caller, recorded by
    // the teacher.
    {
      institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
      entityId: 970, actorUserId: fx.teacherActor.id,
      payload: { before: null, after: { id: 970, enrollmentId: fx.enrollmentA.id } },
    },
    // The absence of the enrollment of another course.
    {
      institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
      entityId: 971, actorUserId: fx.teacherActor.id,
      payload: { before: null, after: { id: 971, enrollmentId: fx.enrollmentB.id } },
    },
    // The absence of the enrollment of the caller, recorded by somebody
    // else.
    {
      institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
      entityId: 972, actorUserId: fx.adminA.id,
      payload: { before: null, after: { id: 972, enrollmentId: fx.enrollmentA.id } },
    },
    // The same name in another institution and on the platform.
    {
      institutionId: fx.instB.id, eventType: 'AbsenceRecorded', entityType: 'absence',
      entityId: 973, actorUserId: fx.teacherActor.id,
      payload: { before: null, after: { id: 973 }, username: `jdoe_f${RUN_TAG}` },
    },
    {
      institutionId: fx.instA.id, eventType: 'AbsenceRecorded', entityType: 'absence',
      entityId: 974, actorUserId: fx.teacherActor.id,
      payload: { before: null, after: { id: 974 }, username: `jdoe_f${RUN_TAG}` },
    },
    attempt(`jdoe_f${RUN_TAG}`),
  ]);

  // The caller of one course reaches the enrollment of its course, and only
  // the events of that enrollment whose actor matches.
  const ofEnrollment = await idsOf(
    `enrollment_id=${fx.enrollmentA.id}&username=${encodeURIComponent(`teacher_x${RUN_TAG}`)}`,
    { token: fx.scopedA.token },
  );
  assert.equal(ofEnrollment.length, 1, 'only the absence of that enrollment comes back');

  // The listing of the institution answers for its own institution only.
  const ofInstitution = await idsOf(`username=${encodeURIComponent(`jdoe_f${RUN_TAG}`)}`, { token: fx.adminA.token });
  assert.equal(ofInstitution.length, 1, 'only the event of the institution comes back');
  const ofInstitutionEvent = await AppDataSource.query(`SELECT institution_id FROM domain_events WHERE id = $1`, [ofInstitution[0]]);
  assert.equal(ofInstitutionEvent[0].institution_id, fx.instA.id);
});

test('the listing with a search term still walks the index of the institution', async () => {
  const fx = await createFixture();

  const cases: Array<{ name: string; query: AuditEventQuery }> = [
    { name: 'the username', query: { username: 'x' } },
    { name: 'the address', query: { ip: '10.' } },
  ];

  for (const c of cases) {
    const { text, params } = await buildAuditEventSql(fx.instA.id, null, c.query);

    // With only a handful of rows the planner rightly prefers a sequential
    // scan, so the plan is taken over a realistic history: 20k events of the
    // institution. The transaction is rolled back, so none of these rows is
    // kept.
    const rollback = new Error('rollback');
    let plan: any[] = [];
    await AppDataSource.transaction(async (em) => {
      await em.query(
        `INSERT INTO domain_events (institution_id, event_type, entity_type, entity_id, payload)
         SELECT $1, 'seeded', 'absence', g,
                jsonb_build_object('username', 'seeded_' || g, 'ip', '10.0.0.' || (g % 255))
           FROM generate_series(1, 20000) AS g`,
        [fx.instA.id],
      );
      await em.query(`ANALYZE domain_events`);
      plan = await em.query(`EXPLAIN ${text}`, params);
      throw rollback;
    }).catch((err) => {
      if (err !== rollback) throw err;
    });

    const planText = plan.map((r: any) => r['QUERY PLAN']).join('\n');
    assert.match(
      planText,
      /idx_domain_events_institution_time/,
      `the plan of ${c.name} walks the index of the institution: ${planText}`,
    );
    assert.doesNotMatch(
      planText,
      /\n\s*(?:Incremental\s+)?Sort\s/,
      `the plan of ${c.name} does not sort the history: ${planText}`,
    );
  }
});

test('the search terms do not open the platform view', async () => {
  const fx = await createFixture();

  // The platform view is still closed to a role without the superadmin one.
  const refused = await request('GET', '/api/audit-events?scope=platform&username=x', { token: fx.adminA.token });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error, 'Solo un superadmin puede ver los eventos de plataforma');

  // The platform view has no enrollment to filter by.
  const withEnrollment = await request('GET', '/api/audit-events?scope=platform&username=x&enrollment_id=1', { token: fx.superadmin.token });
  assert.equal(withEnrollment.status, 400);
  assert.equal(withEnrollment.body.error, 'Parámetros de consulta inválidos');

  // The listing of the institution is still closed to a caller of one
  // course.
  const scoped = await request('GET', '/api/audit-events?username=x', { token: fx.scopedA.token });
  assert.equal(scoped.status, 403);
  assert.equal(scoped.body.error, 'El historial de auditoría requiere acceso a toda la institución');
});

// ─────────────────────────────────────────────────────────────────────
// The summary of the platform events
// ─────────────────────────────────────────────────────────────────────

// The summary counts the events the database really has, so every test names
// its own rows with a term no other row carries.
function summaryTerm(name: string): string {
  return encodeURIComponent(`${TEST_ATTEMPT_PREFIX}${name}${RUN_TAG}`);
}

async function summaryOf(
  query: string,
  opts: { token?: string | null; institutionId?: number | null } = {},
): Promise<{ status: number; body: any; text: string }> {
  return request('GET', `/api/audit-events/summary?${query}`, opts);
}

// A blocked login of the given name: it has no tenant and no entity.
function blocked(name: string, ip: string): DomainEventInput {
  return {
    institutionId: null,
    eventType: 'LoginRateLimited',
    entityType: 'access',
    entityId: null,
    actorUserId: null,
    payload: { before: null, after: null, username: `${TEST_ATTEMPT_PREFIX}${name}${RUN_TAG}`, ip },
  };
}

test('the summary counts the platform events by type', async () => {
  const fx = await createFixture();
  const name = `types${RUN_TAG}`;
  const succeeded = (): DomainEventInput => ({
    institutionId: null, eventType: 'LoginSucceeded', entityType: 'access',
    entityId: fx.jdoeActor.id, actorUserId: fx.jdoeActor.id,
    payload: { before: null, after: null, username: `${TEST_ATTEMPT_PREFIX}${name}` },
  });

  await record([
    attempt(name, { ip: '10.1.0.1' }),
    attempt(name, { ip: '10.1.0.1' }),
    attempt(name, { ip: '10.1.0.2' }),
    blocked(name, '10.1.0.3'),
    blocked(name, '10.1.0.3'),
    succeeded(),
    succeeded(),
  ]);

  const res = await summaryOf(`scope=platform&username=${summaryTerm('types')}`, { token: fx.superadmin.token });
  assert.equal(res.status, 200, res.text);

  // The types come by count, and a tie by the name of the type.
  assert.deepEqual(res.body.byType, [
    { eventType: 'LoginFailed', count: 3 },
    { eventType: 'LoginRateLimited', count: 2 },
    { eventType: 'LoginSucceeded', count: 2 },
  ]);
  assert.equal(res.body.total, 7, 'the total is the sum of the types');

  // The counts are numbers, not the text a database driver can answer.
  assert.equal(typeof res.body.total, 'number');
  for (const type of res.body.byType) assert.equal(typeof type.count, 'number');
  for (const entry of res.body.topFailedIps) assert.equal(typeof entry.count, 'number');

  assert.deepEqual(res.body.topFailedIps, [
    { ip: '10.1.0.1', count: 2 },
    { ip: '10.1.0.2', count: 1 },
  ]);
});

test('the summary lists the five addresses with the most failed logins', async () => {
  const fx = await createFixture();
  const name = `ips${RUN_TAG}`;

  await record([
    attempt(name, { ip: '10.2.0.1' }),
    attempt(name, { ip: '10.2.0.1' }),
    attempt(name, { ip: '10.2.0.2' }),
    attempt(name, { ip: '10.2.0.3' }),
    attempt(name, { ip: '10.2.0.4' }),
    attempt(name, { ip: '10.2.0.5' }),
    attempt(name, { ip: '10.2.0.6' }),
    // A failed attempt that names no address.
    attempt(name, { ip: null }),
    // A blocked login: it is counted by type, and its address never failed.
    blocked(name, '10.2.9.9'),
  ]);

  const res = await summaryOf(`scope=platform&username=${summaryTerm('ips')}`, { token: fx.superadmin.token });
  assert.equal(res.status, 200, res.text);

  assert.deepEqual(res.body.topFailedIps, [
    { ip: '10.2.0.1', count: 2 },
    { ip: '10.2.0.2', count: 1 },
    { ip: '10.2.0.3', count: 1 },
    { ip: '10.2.0.4', count: 1 },
    { ip: '10.2.0.5', count: 1 },
  ]);

  // The address without a failure and the one without an address stay out,
  // and both types are still counted.
  assert.deepEqual(res.body.byType, [
    { eventType: 'LoginFailed', count: 8 },
    { eventType: 'LoginRateLimited', count: 1 },
  ]);
  assert.equal(res.body.total, 9);
});

test('the summary counts only the events of no institution', async () => {
  const fx = await createFixture();
  const name = `inst${RUN_TAG}`;

  await record([
    attempt(name, { ip: '10.3.0.1' }),
    // The same failed attempt, saved inside an institution.
    {
      institutionId: fx.instA.id, eventType: 'LoginFailed', entityType: 'access',
      entityId: fx.adminA.id, actorUserId: null,
      payload: { before: null, after: null, username: `${TEST_ATTEMPT_PREFIX}${name}`, ip: '10.3.0.2' },
    },
  ]);

  const query = `scope=platform&username=${summaryTerm('inst')}`;
  const platform = await summaryOf(query, { token: fx.superadmin.token });
  assert.equal(platform.status, 200, platform.text);
  assert.equal(platform.body.total, 1);
  assert.deepEqual(platform.body.byType, [{ eventType: 'LoginFailed', count: 1 }]);
  assert.deepEqual(platform.body.topFailedIps, [{ ip: '10.3.0.1', count: 1 }]);

  // Choosing an institution does not move the summary to it.
  const withInstitution = await summaryOf(query, { token: fx.superadmin.token, institutionId: fx.instA.id });
  assert.equal(withInstitution.status, 200, withInstitution.text);
  assert.deepEqual(withInstitution.body, platform.body);
});

test('the filters of the listing narrow the summary, and its paging does not', async () => {
  const fx = await createFixture();
  const name = `filt${RUN_TAG}`;
  const token = { token: fx.superadmin.token };

  await record([
    attempt(name, { ip: '10.4.0.1' }),
    attempt(name, { ip: '10.4.0.1' }),
    attempt(name, { ip: '10.4.0.2' }),
    blocked(name, '10.4.0.3'),
    {
      institutionId: null, eventType: 'LoginSucceeded', entityType: 'access',
      entityId: fx.jdoeActor.id, actorUserId: fx.jdoeActor.id,
      payload: { before: null, after: null, username: `${TEST_ATTEMPT_PREFIX}${name}` },
    },
  ]);

  const base = `scope=platform&username=${summaryTerm('filt')}`;
  const all = await summaryOf(base, token);
  assert.equal(all.status, 200, all.text);
  assert.equal(all.body.total, 5);

  const byType = await summaryOf(`${base}&event_type=LoginRateLimited`, token);
  assert.equal(byType.body.total, 1);
  assert.deepEqual(byType.body.byType, [{ eventType: 'LoginRateLimited', count: 1 }]);

  const byIp = await summaryOf(`${base}&ip=${encodeURIComponent('10.4.0.1')}`, token);
  assert.equal(byIp.body.total, 2);
  assert.deepEqual(byIp.body.topFailedIps, [{ ip: '10.4.0.1', count: 2 }]);

  const byActor = await summaryOf(`${base}&actor_user_id=${fx.jdoeActor.id}`, token);
  assert.equal(byActor.body.total, 1);
  assert.deepEqual(byActor.body.byType, [{ eventType: 'LoginSucceeded', count: 1 }]);

  // A day that has already ended leaves nothing to count; a range that
  // starts long ago keeps every event.
  const past = await summaryOf(`${base}&date_to=2000-01-02`, token);
  assert.deepEqual(past.body, { total: 0, byType: [], topFailedIps: [] });
  const wide = await summaryOf(`${base}&date_from=2000-01-01`, token);
  assert.deepEqual(wide.body, all.body);
  // A range that has not started yet leaves nothing to count either.
  const future = await summaryOf(`${base}&date_from=2999-01-01`, token);
  assert.equal(future.status, 200, future.text);
  assert.deepEqual(future.body, { total: 0, byType: [], topFailedIps: [] });

  // The page of the listing does not page the counts.
  const [newest] = await idsOf(base, token);
  const paged = await summaryOf(`${base}&limit=1&before_id=${newest}`, token);
  assert.equal(paged.status, 200, paged.text);
  assert.deepEqual(paged.body, all.body);
});

test('the summary is the platform view, and it has no other scope', async () => {
  const fx = await createFixture();

  // The platform view is still closed to every other role.
  const refused = await summaryOf('scope=platform', { token: fx.adminA.token });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error, 'Solo un superadmin puede ver los eventos de plataforma');
  assert.equal((await summaryOf('scope=platform', { token: fx.scopedA.token })).status, 403);

  // Without the scope there is no other view to summarize, and the platform
  // view has no enrollment to filter by.
  for (const query of ['username=x', 'scope=institution', 'scope=platform&enrollment_id=1']) {
    const res = await summaryOf(query, { token: fx.superadmin.token });
    assert.equal(res.status, 400, `${query}: ${res.text}`);
    assert.equal(res.body.error, INVALID_QUERY);
  }

  const withoutScope = await summaryOf('username=x', { token: fx.superadmin.token });
  assert.deepEqual(withoutScope.body.issues, [{ location: 'query', path: 'scope', message: INVALID_QUERY }]);

  // A repeated scope is refused, as in the listing, even when both agree.
  for (const query of ['scope=platform&scope=other', 'scope=platform&scope=platform']) {
    const res = await summaryOf(query, { token: fx.superadmin.token });
    assert.equal(res.status, 400, `${query}: ${res.text}`);
    assert.equal(res.body.error, INVALID_QUERY);
    assert.deepEqual(res.body.issues, [{ location: 'query', path: 'scope', message: INVALID_QUERY }]);
  }
});

test('the summary of a search that matches nothing is empty', async () => {
  const fx = await createFixture();

  const res = await summaryOf(`scope=platform&username=${summaryTerm('nomatch')}`, { token: fx.superadmin.token });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body, { total: 0, byType: [], topFailedIps: [] });
});
