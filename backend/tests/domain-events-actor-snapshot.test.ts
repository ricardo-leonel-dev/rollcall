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
import absenceRouter from '../src/controllers/absence.controller';
import auditEventRouter from '../src/controllers/audit-event.controller';
import userRouter from '../src/controllers/user.controller';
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
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import { recordEvents } from '../src/services/domain-event.service';

const MIGRATION_FILE = '28_domain_events.sql';
const SNAPSHOT_MIGRATION_FILE = '38_domain_events_actor_snapshot.sql';

const TEST_INST_PREFIX = '__test_des_inst_';
const TEST_ROLE_PREFIX = '__test_des_role_';
const TEST_USER_PREFIX = 'testuser_des_';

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

async function runMigration(filename: string = MIGRATION_FILE): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(filename), 'utf8'));
}

function isAppendOnlyError(err: unknown): boolean {
  const e = err as { message?: string; driverError?: { message?: string } } | null;
  return `${e?.message ?? ''} ${e?.driverError?.message ?? ''}`.includes('domain_events is append-only');
}

async function cleanup(): Promise<void> {
  // The audit table is append-only, so the test rows can only go away with
  // the purge flag set inside the very transaction that deletes them.
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
      [`${TEST_INST_PREFIX}%`],
    );
  });

  await AppDataSource.query(
    `DELETE FROM absences WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
  );
  await AppDataSource.query(
    `DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
  );
  await AppDataSource.query(
    `DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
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
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`,
    [`${TEST_ROLE_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(
    `DELETE FROM user_courses WHERE academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1))`,
    [`${TEST_INST_PREFIX}%`],
  );
  await AppDataSource.query(
    `DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
  );
  await AppDataSource.query(
    `DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, [`${TEST_INST_PREFIX}%`]);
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

async function createTestRole(perms: Array<{
  resource: string;
  canRead?: boolean;
  canCreate?: boolean;
  canUpdate?: boolean;
  canDelete?: boolean;
}>): Promise<Role> {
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
      canCreate: p.canCreate ?? false,
      canUpdate: p.canUpdate ?? false,
      canDelete: p.canDelete ?? false,
    }));
  }
  return role;
}

async function createUser(roleName: string, institutionId: number | null, fullName?: string | null) {
  const user = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName,
    institutionId,
  });
  if (fullName !== undefined) {
    await AppDataSource.query(`UPDATE users SET full_name = $2 WHERE id = $1`, [user.id, fullName]);
  }
  return { ...user, fullName: fullName === undefined ? `Test ${user.username}` : fullName };
}

interface Fixture {
  institution: Institution;
  year: AcademicYear;
  course: Course;
  student: Student;
  enrollment: Enrollment;
}

async function createFixture(): Promise<Fixture> {
  const institution = await createTestInstitution();

  const year = await AppDataSource.getRepository(AcademicYear).save(
    AppDataSource.getRepository(AcademicYear).create({
      name: uniqueName('y'),
      institutionId: institution.id,
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isActive: true,
      deletedAt: null,
    }),
  );

  const course = await AppDataSource.getRepository(Course).save(
    AppDataSource.getRepository(Course).create({
      name: uniqueName('__test_des_course_'),
      fullName: null,
      section: null,
      institutionId: institution.id,
      shift: 'MATUTINA',
      isActive: true,
      deletedAt: null,
    }),
  );

  const student = await AppDataSource.getRepository(Student).save(
    AppDataSource.getRepository(Student).create({
      idNumber: null,
      name: uniqueName('__test_des_student_'),
      institutionId: institution.id,
      gender: null,
      birthDate: null,
      isActive: true,
      deletedAt: null,
    }),
  );

  const enrollment = await AppDataSource.getRepository(Enrollment).save(
    AppDataSource.getRepository(Enrollment).create({
      studentId: student.id,
      courseId: course.id,
      academicYearId: year.id,
      institutionId: institution.id,
      guardianId: null,
      studentPhone: null,
      studentEmail: null,
      createdByUserId: null,
      isActive: true,
      deletedAt: null,
    }),
  );

  return { institution, year, course, student, enrollment };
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

// The row the code of the previous version wrote: the snapshot columns are
// not named, so they stay null. It is what a pre-migration event looks like
// once the columns exist.
async function insertLegacyEvent(opts: {
  institutionId: number;
  actorUserId: number | null;
  eventType?: string;
  entityType?: string;
  entityId?: number;
  payload?: Record<string, unknown>;
  occurredAt?: string;
}): Promise<number> {
  const rows = await AppDataSource.query(
    `INSERT INTO domain_events (institution_id, event_type, entity_type, entity_id, actor_user_id, payload, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, COALESCE($7::timestamptz, now()))
     RETURNING id`,
    [
      opts.institutionId,
      opts.eventType ?? 'AbsenceRecorded',
      opts.entityType ?? 'absence',
      opts.entityId ?? 1,
      opts.actorUserId,
      JSON.stringify(opts.payload ?? { before: null, after: { id: 1 } }),
      opts.occurredAt ?? null,
    ],
  );
  return Number(rows[0].id);
}

async function eventRows(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, event_type, entity_type, entity_id, actor_user_id, actor_username, actor_name,
            payload, occurred_at, institution_id
       FROM domain_events
      WHERE institution_id = $1
      ORDER BY id`,
    [institutionId],
  );
}

async function columnDefinitions(): Promise<any[]> {
  return AppDataSource.query(
    `SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
       FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'domain_events'
      ORDER BY column_name`,
  );
}

async function triggerStates(): Promise<any[]> {
  return AppDataSource.query(
    `SELECT tgname, tgenabled
       FROM pg_trigger
      WHERE tgrelid = 'domain_events'::regclass
        AND NOT tgisinternal
        AND tgname IN ('trg_domain_events_append_only', 'trg_domain_events_no_truncate')
      ORDER BY tgname`,
  );
}

before(async () => {
  await AppDataSource.initialize();
  await runMigration();
  await runMigration(SNAPSHOT_MIGRATION_FILE);

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/auth', authRouter);
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/absences', absenceRouter);
  app.use('/api/audit-events', auditEventRouter);
  app.use('/api/users', userRouter);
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
// The migration adds the snapshot columns and fills the existing events
// ─────────────────────────────────────────────────────────────────────
test('the migration adds the snapshot columns and backfills the existing events', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the columns are added as nullable varchar columns',
      run: async () => {
        const columns = await columnDefinitions();
        const byName = new Map<string, any>(columns.map((c: any) => [c.column_name, c]));

        const username = byName.get('actor_username');
        assert.ok(username, 'the actor_username column exists');
        assert.equal(username.data_type, 'character varying');
        assert.equal(username.character_maximum_length, 100);
        assert.equal(username.is_nullable, 'YES');

        const name = byName.get('actor_name');
        assert.ok(name, 'the actor_name column exists');
        assert.equal(name.data_type, 'character varying');
        assert.equal(name.character_maximum_length, 200);
        assert.equal(name.is_nullable, 'YES');
      },
    },
    {
      name: 'an event of an existing actor is filled with the current username and name',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const actor = await createUser(role.name, fx.institution.id, 'Nombre del actor');

        const id = await insertLegacyEvent({ institutionId: fx.institution.id, actorUserId: actor.id });
        await runMigration(SNAPSHOT_MIGRATION_FILE);

        const [row] = await AppDataSource.query(
          `SELECT actor_username, actor_name FROM domain_events WHERE id = $1`,
          [id],
        );
        assert.equal(row.actor_username, actor.username);
        assert.equal(row.actor_name, 'Nombre del actor');
      },
    },
    {
      name: 'an event of a soft-deleted actor is filled the same way',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const actor = await createUser(role.name, fx.institution.id, 'Nombre del actor borrado');
        await AppDataSource.query(
          `UPDATE users SET deleted_at = now(), is_active = false WHERE id = $1`,
          [actor.id],
        );

        const id = await insertLegacyEvent({ institutionId: fx.institution.id, actorUserId: actor.id });
        await runMigration(SNAPSHOT_MIGRATION_FILE);

        const [row] = await AppDataSource.query(
          `SELECT actor_username, actor_name FROM domain_events WHERE id = $1`,
          [id],
        );
        assert.equal(row.actor_username, actor.username);
        assert.equal(row.actor_name, 'Nombre del actor borrado');
      },
    },
    {
      name: 'an event without actor keeps both columns null',
      run: async () => {
        const fx = await createFixture();
        const id = await insertLegacyEvent({ institutionId: fx.institution.id, actorUserId: null });
        await runMigration(SNAPSHOT_MIGRATION_FILE);

        const [row] = await AppDataSource.query(
          `SELECT actor_username, actor_name FROM domain_events WHERE id = $1`,
          [id],
        );
        assert.equal(row.actor_username, null);
        assert.equal(row.actor_name, null);
      },
    },
    {
      name: 'an event of an unknown actor keeps both columns null',
      run: async () => {
        const fx = await createFixture();
        const id = await insertLegacyEvent({ institutionId: fx.institution.id, actorUserId: 987654321 });
        await runMigration(SNAPSHOT_MIGRATION_FILE);

        const [row] = await AppDataSource.query(
          `SELECT actor_username, actor_name FROM domain_events WHERE id = $1`,
          [id],
        );
        assert.equal(row.actor_username, null);
        assert.equal(row.actor_name, null);
      },
    },
    {
      name: 'the rest of the event is left untouched',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const actor = await createUser(role.name, fx.institution.id, 'Nombre intacto');
        const payload = { before: null, after: { id: 42 }, marker: 'sin cambios' };

        const id = await insertLegacyEvent({
          institutionId: fx.institution.id,
          actorUserId: actor.id,
          eventType: 'JustificationCreated',
          entityType: 'justification',
          entityId: 42,
          payload,
          occurredAt: '2026-05-04 10:11:12+00',
        });

        const [before] = await eventRows(fx.institution.id);
        await runMigration(SNAPSHOT_MIGRATION_FILE);
        const [after] = await eventRows(fx.institution.id);

        assert.equal(after.id, before.id);
        assert.equal(after.event_type, 'JustificationCreated');
        assert.equal(after.entity_type, 'justification');
        assert.equal(after.entity_id, 42);
        assert.equal(after.actor_user_id, actor.id);
        assert.deepEqual(after.payload, payload);
        assert.equal(after.occurred_at.toISOString(), before.occurred_at.toISOString());
        assert.equal(after.institution_id, fx.institution.id);
        assert.equal(Number(before.id), id);
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// The migration is idempotent and leaves the table append-only
// ─────────────────────────────────────────────────────────────────────
test('the migration is idempotent and leaves the table append-only', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a second run leaves the columns and the rows untouched',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const actor = await createUser(role.name, fx.institution.id, 'Nombre estable');

        await insertLegacyEvent({ institutionId: fx.institution.id, actorUserId: actor.id });
        await runMigration(SNAPSHOT_MIGRATION_FILE);

        const columnsBefore = await columnDefinitions();
        const rowsBefore = await eventRows(fx.institution.id);

        await runMigration(SNAPSHOT_MIGRATION_FILE);

        assert.deepEqual(await columnDefinitions(), columnsBefore, 'the columns did not change');
        assert.deepEqual(await eventRows(fx.institution.id), rowsBefore, 'the rows did not change');
      },
    },
    {
      name: 'an update and a delete of an event are still rejected',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const actor = await createUser(role.name, fx.institution.id, 'Nombre protegido');
        const id = await insertLegacyEvent({ institutionId: fx.institution.id, actorUserId: actor.id });

        await assert.rejects(
          () => AppDataSource.query(`UPDATE domain_events SET actor_name = 'otro' WHERE id = $1`, [id]),
          (err: unknown) => isAppendOnlyError(err),
          'an update of an event is rejected',
        );
        await assert.rejects(
          () => AppDataSource.query(`DELETE FROM domain_events WHERE id = $1`, [id]),
          (err: unknown) => isAppendOnlyError(err),
          'a delete of an event without the purge flag is rejected',
        );
      },
    },
    {
      name: 'both append-only triggers stay enabled',
      run: async () => {
        const states = await triggerStates();
        const byName = new Map<string, any>(states.map((s: any) => [s.tgname, s]));

        assert.equal(byName.get('trg_domain_events_append_only')?.tgenabled, 'O');
        assert.equal(byName.get('trg_domain_events_no_truncate')?.tgenabled, 'O');
      },
    },
    {
      name: 'a rename between two runs does not rewrite the stored snapshot',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const actor = await createUser(role.name, fx.institution.id, 'Nombre anterior');

        const id = await insertLegacyEvent({ institutionId: fx.institution.id, actorUserId: actor.id });
        await runMigration(SNAPSHOT_MIGRATION_FILE);

        await AppDataSource.query(`UPDATE users SET full_name = $2 WHERE id = $1`, [actor.id, 'Nombre posterior']);
        await runMigration(SNAPSHOT_MIGRATION_FILE);

        const [row] = await AppDataSource.query(
          `SELECT actor_username, actor_name FROM domain_events WHERE id = $1`,
          [id],
        );
        assert.equal(row.actor_username, actor.username);
        assert.equal(row.actor_name, 'Nombre anterior', 'the snapshot keeps the name of the first run');
      },
    },
    {
      name: 'a row written between two runs is filled by the second run',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const actor = await createUser(role.name, fx.institution.id, 'Nombre del actor');

        await runMigration(SNAPSHOT_MIGRATION_FILE);

        const id = await insertLegacyEvent({ institutionId: fx.institution.id, actorUserId: actor.id });
        const [pending] = await AppDataSource.query(
          `SELECT actor_username, actor_name FROM domain_events WHERE id = $1`,
          [id],
        );
        assert.equal(pending.actor_username, null, 'the row starts without a snapshot');

        await runMigration(SNAPSHOT_MIGRATION_FILE);

        const [row] = await AppDataSource.query(
          `SELECT actor_username, actor_name FROM domain_events WHERE id = $1`,
          [id],
        );
        assert.equal(row.actor_username, actor.username);
        assert.equal(row.actor_name, 'Nombre del actor');
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// Every new event stores the name the actor had at that moment
// ─────────────────────────────────────────────────────────────────────
test('every new event stores the name the actor had at that moment', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'an actor with a name stores its username and its name',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const actor = await createUser(role.name, fx.institution.id, 'Nombre completo');

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 1,
            actorUserId: actor.id,
            payload: { before: null, after: { id: 1 } },
          }]);
        });

        const [row] = await eventRows(fx.institution.id);
        assert.equal(row.actor_username, actor.username);
        assert.equal(row.actor_name, 'Nombre completo');
      },
    },
    {
      name: 'an actor without a name stores its username and a null name',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const actor = await createUser(role.name, fx.institution.id, null);

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 1,
            actorUserId: actor.id,
            payload: { before: null, after: { id: 1 } },
          }]);
        });

        const [row] = await eventRows(fx.institution.id);
        assert.equal(row.actor_username, actor.username);
        assert.equal(row.actor_name, null);
      },
    },
    {
      name: 'an event without actor stores no snapshot',
      run: async () => {
        const fx = await createFixture();

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 1,
            actorUserId: null,
            payload: { before: null, after: { id: 1 } },
          }]);
        });

        const [row] = await eventRows(fx.institution.id);
        assert.equal(row.actor_user_id, null);
        assert.equal(row.actor_username, null);
        assert.equal(row.actor_name, null);
      },
    },
    {
      name: 'an event of an unknown actor is stored without a snapshot',
      run: async () => {
        const fx = await createFixture();

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 1,
            actorUserId: 987654321,
            payload: { before: null, after: { id: 1 } },
          }]);
        });

        const [row] = await eventRows(fx.institution.id);
        assert.equal(row.actor_user_id, 987654321);
        assert.equal(row.actor_username, null);
        assert.equal(row.actor_name, null);
      },
    },
    {
      name: 'a batch stores the snapshot of each one of its actors',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([]);
        const first = await createUser(role.name, fx.institution.id, 'Actor uno');
        const second = await createUser(role.name, fx.institution.id, 'Actor dos');

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [
            { institutionId: fx.institution.id, eventType: 'AbsenceRecorded', entityType: 'absence', entityId: 1, actorUserId: first.id, payload: { before: null, after: { id: 1 } } },
            { institutionId: fx.institution.id, eventType: 'AbsenceRecorded', entityType: 'absence', entityId: 2, actorUserId: second.id, payload: { before: null, after: { id: 2 } } },
            { institutionId: fx.institution.id, eventType: 'AbsenceRecorded', entityType: 'absence', entityId: 3, actorUserId: null, payload: { before: null, after: { id: 3 } } },
          ]);
        });

        const rows = await eventRows(fx.institution.id);
        assert.equal(rows.length, 3);
        assert.deepEqual(rows.map((r: any) => r.actor_username), [first.username, second.username, null]);
        assert.deepEqual(rows.map((r: any) => r.actor_name), ['Actor uno', 'Actor dos', null]);
      },
    },
    {
      name: 'an actor without institution stores its snapshot too',
      run: async () => {
        const fx = await createFixture();
        const actor = await createTestUser({
          username: uniqueName(TEST_USER_PREFIX),
          roleName: 'superadmin',
          institutionId: null,
        });
        await AppDataSource.query(`UPDATE users SET full_name = $2 WHERE id = $1`, [actor.id, 'Superadmin nacional']);

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 1,
            actorUserId: actor.id,
            payload: { before: null, after: { id: 1 } },
          }]);
        });

        const [row] = await eventRows(fx.institution.id);
        assert.equal(row.actor_username, actor.username);
        assert.equal(row.actor_name, 'Superadmin nacional');
      },
    },
    {
      name: 'an absence created through the API stores the requester as the actor',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([
          { resource: 'absences', canRead: true, canCreate: true, canUpdate: true, canDelete: true },
        ]);
        const requester = await createUser(role.name, fx.institution.id, 'Docente solicitante');

        const res = await request('POST', '/api/absences', {
          token: requester.token,
          institutionId: fx.institution.id,
          body: { enrollmentId: fx.enrollment.id, type: 'F', dateFrom: '2026-03-02', dateTo: '2026-03-02' },
        });
        assert.equal(res.status, 201);

        const rows = await eventRows(fx.institution.id);
        assert.equal(rows.length, 1, 'the absence was recorded as one event');
        assert.equal(rows[0].event_type, 'AbsenceRecorded');
        assert.equal(rows[0].actor_user_id, requester.id);
        assert.equal(rows[0].actor_username, requester.username);
        assert.equal(rows[0].actor_name, 'Docente solicitante');
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});

// ─────────────────────────────────────────────────────────────────────
// The audit listing answers with the stored name
// ─────────────────────────────────────────────────────────────────────
test('the audit listing answers with the stored name of the actor', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'the listing shows the username and the name of the actor',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([{ resource: 'audit-events', canRead: true }]);
        const { token } = await createUser(role.name, fx.institution.id);
        const actor = await createUser(role.name, fx.institution.id, 'Actor visible');

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 11,
            actorUserId: actor.id,
            payload: { before: null, after: { id: 11 } },
          }]);
        });

        const res = await request('GET', '/api/audit-events', { token, institutionId: fx.institution.id });
        assert.equal(res.status, 200);
        const item = res.body.items.find((i: any) => i.entityId === 11);
        assert.ok(item, 'the event came back in the listing');
        assert.equal(item.actorUserId, actor.id);
        assert.equal(item.actorUsername, actor.username);
        assert.equal(item.actorName, 'Actor visible');
      },
    },
    {
      name: 'a rename of the actor does not change the name of the event',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([
          { resource: 'audit-events', canRead: true },
          { resource: 'users', canRead: true, canUpdate: true, canDelete: true },
        ]);
        const { token } = await createUser(role.name, fx.institution.id);
        const actor = await createUser(role.name, fx.institution.id, 'Nombre anterior');

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 12,
            actorUserId: actor.id,
            payload: { before: null, after: { id: 12 } },
          }]);
        });

        const renamed = await request('PUT', `/api/users/${actor.id}`, {
          token,
          institutionId: fx.institution.id,
          body: { fullName: 'Nombre posterior', email: 'ana@correo.test' },
        });
        assert.equal(renamed.status, 200);

        const res = await request('GET', '/api/audit-events', { token, institutionId: fx.institution.id });
        const item = res.body.items.find((i: any) => i.entityId === 12);
        assert.equal(item.actorName, 'Nombre anterior', 'the event keeps the name of that moment');
      },
    },
    {
      name: 'a change of username does not change the username of the event',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([{ resource: 'audit-events', canRead: true }]);
        const { token } = await createUser(role.name, fx.institution.id);
        const actor = await createUser(role.name, fx.institution.id, 'Actor con username');

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 13,
            actorUserId: actor.id,
            payload: { before: null, after: { id: 13 } },
          }]);
        });

        const newUsername = uniqueName(TEST_USER_PREFIX);
        await AppDataSource.query(`UPDATE users SET username = $2 WHERE id = $1`, [actor.id, newUsername]);

        const res = await request('GET', '/api/audit-events', { token, institutionId: fx.institution.id });
        const item = res.body.items.find((i: any) => i.entityId === 13);
        assert.equal(item.actorUsername, actor.username, 'the event keeps the username of that moment');
      },
    },
    {
      name: 'the removal of the actor does not change the event',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([
          { resource: 'audit-events', canRead: true },
          { resource: 'users', canRead: true, canUpdate: true, canDelete: true },
        ]);
        const { token } = await createUser(role.name, fx.institution.id);
        const actor = await createUser(role.name, fx.institution.id, 'Actor retirado');

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 14,
            actorUserId: actor.id,
            payload: { before: null, after: { id: 14 } },
          }]);
        });

        const removed = await request('DELETE', `/api/users/${actor.id}`, {
          token,
          institutionId: fx.institution.id,
        });
        assert.equal(removed.status, 204);

        // The row of a removed user stays in the table, and its name is no
        // longer the one of the event.
        await AppDataSource.query(`UPDATE users SET full_name = $2 WHERE id = $1`, [actor.id, 'Nombre tras la baja']);

        const res = await request('GET', '/api/audit-events', { token, institutionId: fx.institution.id });
        const item = res.body.items.find((i: any) => i.entityId === 14);
        assert.equal(item.actorUsername, actor.username);
        assert.equal(item.actorName, 'Actor retirado', 'the event keeps the name of that moment');
      },
    },
    {
      name: 'an event without actor or with an unknown actor has no name',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([{ resource: 'audit-events', canRead: true }]);
        const { token } = await createUser(role.name, fx.institution.id);

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [
            { institutionId: fx.institution.id, eventType: 'AbsenceRecorded', entityType: 'absence', entityId: 15, actorUserId: null, payload: { before: null, after: { id: 15 } } },
            { institutionId: fx.institution.id, eventType: 'AbsenceRecorded', entityType: 'absence', entityId: 16, actorUserId: 987654321, payload: { before: null, after: { id: 16 } } },
          ]);
        });

        const res = await request('GET', '/api/audit-events', { token, institutionId: fx.institution.id });
        const withoutActor = res.body.items.find((i: any) => i.entityId === 15);
        const unknownActor = res.body.items.find((i: any) => i.entityId === 16);
        assert.equal(withoutActor.actorUsername, null);
        assert.equal(withoutActor.actorName, null);
        assert.equal(unknownActor.actorUsername, null);
        assert.equal(unknownActor.actorName, null);
      },
    },
    {
      name: 'every item carries the same set of fields',
      run: async () => {
        const fx = await createFixture();
        const role = await createTestRole([{ resource: 'audit-events', canRead: true }]);
        const { token } = await createUser(role.name, fx.institution.id);
        const actor = await createUser(role.name, fx.institution.id, 'Actor de la lista');

        await AppDataSource.transaction(async (em) => {
          await recordEvents(em, [{
            institutionId: fx.institution.id,
            eventType: 'AbsenceRecorded',
            entityType: 'absence',
            entityId: 17,
            actorUserId: actor.id,
            payload: { before: null, after: { id: 17 } },
          }]);
        });

        const res = await request('GET', '/api/audit-events', { token, institutionId: fx.institution.id });
        assert.equal(res.status, 200);
        for (const item of res.body.items) {
          assert.deepEqual(
            Object.keys(item).sort(),
            ['actorName', 'actorUserId', 'actorUsername', 'entityId', 'entityType', 'eventType', 'id', 'occurredAt', 'payload'],
            'the item carries every field of the event',
          );
        }
      },
    },
  ];

  for (const c of cases) {
    await t.test(c.name, c.run);
  }
});
