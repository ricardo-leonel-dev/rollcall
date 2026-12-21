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
import userRouter from '../src/controllers/user.controller';
import authRouter from '../src/controllers/auth.controller';
import notificationTemplateRouter from '../src/controllers/notification-template.controller';
import auditEventRouter from '../src/controllers/audit-event.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_userde_inst_';
const TEST_USER_PREFIX = 'testuser_userde_';
const PASSWORD = 'TestPass123!';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

interface Actor {
  id: number;
  username: string;
  token: string;
}

interface Fixture {
  institutionA: number;
  institutionB: number;
  yearA: number;
  courseA1: number;
  courseA2: number;
  roleIds: Record<string, number>;
  admin: Actor;
  plain: Actor;
  other: Actor;
  superadmin: Actor;
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

async function createInstitution(): Promise<number> {
  return insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
}

async function createAcademicYear(institutionId: number, active = true): Promise<number> {
  return insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', $3) RETURNING id`,
    [`Y${++counter}`, institutionId, active],
  );
}

async function createCourse(institutionId: number): Promise<number> {
  return insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active) VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [uniqueName('__test_userde_course_'), institutionId],
  );
}

async function roleIds(): Promise<Record<string, number>> {
  const rows = await AppDataSource.query(
    `SELECT id, name FROM roles WHERE name IN ('admin', 'teacher', 'readonly', 'superadmin')`,
  );
  return Object.fromEntries(rows.map((r: { id: number; name: string }) => [r.name, Number(r.id)]));
}

async function newUser(roleName: string, institutionId: number | null): Promise<Actor> {
  const user = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName,
    institutionId,
  });
  return { id: user.id, username: user.username, token: user.token };
}

async function createFixture(): Promise<Fixture> {
  const institutionA = await createInstitution();
  const institutionB = await createInstitution();
  const yearA = await createAcademicYear(institutionA);
  const courseA1 = await createCourse(institutionA);
  const courseA2 = await createCourse(institutionA);
  return {
    institutionA,
    institutionB,
    yearA,
    courseA1,
    courseA2,
    roleIds: await roleIds(),
    admin: await newUser('admin', institutionA),
    plain: await newUser('teacher', institutionA),
    other: await newUser('teacher', institutionB),
    superadmin: await newUser('superadmin', null),
  };
}

// The audit rows of one user, oldest first.
async function userEvents(entityId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, institution_id, event_type, entity_type, entity_id, actor_user_id,
            actor_username, actor_name, payload
       FROM domain_events
      WHERE entity_type = 'user' AND entity_id = $1
      ORDER BY id`,
    [entityId],
  );
}

async function eventsOf(institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    // The access events of the logins are not events of a user: the
    // assertions of this file are about the changes of the accounts.
    `SELECT id, institution_id, event_type, entity_type, entity_id, actor_user_id, payload
       FROM domain_events
      WHERE institution_id = $1 AND event_type NOT IN ('LoginSucceeded', 'LoginFailed')
      ORDER BY id`,
    [institutionId],
  );
}

// The users the test created, counted by their name.
async function countTestUsers(): Promise<number> {
  const rows = await AppDataSource.query(
    `SELECT count(*)::int AS n FROM users WHERE username LIKE $1`,
    [`${TEST_USER_PREFIX}%`],
  );
  return Number(rows[0].n);
}

async function userRow(id: number): Promise<any> {  const [row] = await AppDataSource.query(
    `SELECT id, username, full_name, email, role_id, institution_id, is_active, title,
            signature_label, avatar_url, deleted_at, password_hash
       FROM users WHERE id = $1`,
    [id],
  );
  return row;
}

async function purge(): Promise<void> {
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
  await AppDataSource.query(
    `DELETE FROM user_message_templates WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [`${TEST_USER_PREFIX}%`],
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
    `DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    inst,
  );
  await AppDataSource.query(
    `DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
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
}

async function request(
  method: string,
  url: string,
  opts: { token?: string; institutionId?: number | null; body?: unknown } = {},
): Promise<{ status: number; body: any; text: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  if (opts.institutionId != null) headers['X-Institution-Id'] = String(opts.institutionId);

  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}

// A trigger that rejects the event insert of one institution: the write that
// records the event has to roll back with it.
async function installFailingEventTrigger(institutionId: number): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_userde_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_userde_fail_event()`);
  await AppDataSource.query(
    `CREATE OR REPLACE FUNCTION test_userde_fail_event() RETURNS trigger AS $$
     BEGIN
       IF NEW.institution_id = ${institutionId} THEN
         RAISE EXCEPTION 'domain event insert failed';
       END IF;
       RETURN NEW;
     END;
     $$ LANGUAGE plpgsql`,
  );
  await AppDataSource.query(
    `CREATE TRIGGER trg_test_userde_fail_event
       BEFORE INSERT ON domain_events
       FOR EACH ROW EXECUTE FUNCTION test_userde_fail_event()`,
  );
}

async function removeFailingEventTrigger(): Promise<void> {
  await AppDataSource.query(`DROP TRIGGER IF EXISTS trg_test_userde_fail_event ON domain_events`);
  await AppDataSource.query(`DROP FUNCTION IF EXISTS test_userde_fail_event()`);
}

// Every key of a payload, at any depth.
function payloadKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) payloadKeys(item, keys);
    return keys;
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      keys.push(key);
      payloadKeys(nested, keys);
    }
  }
  return keys;
}

before(async () => {
  await AppDataSource.initialize();

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/users', userRouter);
  app.use('/api/notification-templates', notificationTemplateRouter);
  app.use('/api/audit-events', auditEventRouter);
  app.use(errorMiddleware);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await purge();
  await new Promise<void>((r) => server.close(() => r()));
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(purge);

// ─────────────────────────────────────────────────────────────────────
// R1 — UserCreated
// ─────────────────────────────────────────────────────────────────────

test('creating a user records one UserCreated event', async (t) => {
  await t.test('an admin creates a user in its own institution', async () => {
    const fx = await createFixture();
    const username = uniqueName(`${TEST_USER_PREFIX}created_`);

    const res = await request('POST', '/api/users', {
      token: fx.admin.token,
      institutionId: fx.institutionA,
      body: { username, password: PASSWORD, fullName: 'Nuevo Usuario', email: 'ana@correo.test', roleId: fx.roleIds.teacher },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));

    const events = await userEvents(res.body.id);
    assert.equal(events.length, 1, 'exactly one event was recorded');
    const [event] = events;
    assert.equal(event.event_type, 'UserCreated');
    assert.equal(event.entity_type, 'user');
    assert.equal(Number(event.entity_id), res.body.id, 'the event names the created user');
    assert.equal(Number(event.institution_id), fx.institutionA);
    assert.equal(Number(event.actor_user_id), fx.admin.id, 'the event names the caller');
    assert.equal(event.actor_username, fx.admin.username);
    assert.equal(event.actor_name, `Test ${fx.admin.username}`);
    assert.equal(event.payload.before, null, 'nothing existed before the creation');
    assert.deepEqual(event.payload.after, {
      id: res.body.id,
      username,
      fullName: 'Nuevo Usuario',
      email: 'ana@correo.test',
      roleId: fx.roleIds.teacher,
      roleName: 'teacher',
      institutionId: fx.institutionA,
      isActive: true,
      title: null,
      signatureLabel: null,
    }, 'the event carries the snapshot of the new user');
  });

  await t.test('a superadmin creates a user in the institution it names', async () => {
    const fx = await createFixture();
    const username = uniqueName(`${TEST_USER_PREFIX}created_`);

    const res = await request('POST', '/api/users', {
      token: fx.superadmin.token,
      institutionId: fx.institutionB,
      body: { username, password: PASSWORD, email: 'ana@correo.test', institutionId: fx.institutionB },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));

    const events = await userEvents(res.body.id);
    assert.equal(events.length, 1);
    assert.equal(Number(events[0].institution_id), fx.institutionB, 'the event belongs to the named institution');
    assert.equal(Number(events[0].actor_user_id), fx.superadmin.id);
  });

  await t.test('a superadmin account records no event', async () => {
    const fx = await createFixture();
    const username = uniqueName(`${TEST_USER_PREFIX}created_`);

    const res = await request('POST', '/api/users', {
      token: fx.superadmin.token,
      body: { username, password: PASSWORD, email: 'ana@correo.test', roleId: fx.roleIds.superadmin },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.institutionId, null);
    assert.equal(
      (await userEvents(res.body.id)).length,
      0,
      'a superadmin has no institution to file the event under',
    );
  });

  await t.test('a rejected creation records no event', async (t2) => {
    const duplicate = uniqueName(`${TEST_USER_PREFIX}dup_`);
    const cases: Array<{
      name: string;
      prepare?: (fx: Fixture) => Promise<void>;
      run: (fx: Fixture) => Promise<{ status: number; body: any }>;
      status: number;
      message: string;
    }> = [
      {
        name: 'the superadmin role assigned by an admin',
        run: (fx) => request('POST', '/api/users', {
          token: fx.admin.token,
          institutionId: fx.institutionA,
          body: { username: uniqueName(`${TEST_USER_PREFIX}created_`), password: PASSWORD, email: 'ana@correo.test', roleId: fx.roleIds.superadmin },
        }),
        status: 403,
        message: 'Solo un superadmin puede asignar el rol superadmin',
      },
      {
        name: 'a user of a role that needs an institution',
        run: (fx) => request('POST', '/api/users', {
          token: fx.superadmin.token,
          body: { username: uniqueName(`${TEST_USER_PREFIX}created_`), password: PASSWORD, email: 'ana@correo.test', roleId: fx.roleIds.teacher },
        }),
        status: 400,
        message: 'institutionId es requerido para este rol',
      },
      {
        name: 'a user of an institution that does not exist',
        run: (fx) => request('POST', '/api/users', {
          token: fx.superadmin.token,
          body: { username: uniqueName(`${TEST_USER_PREFIX}created_`), password: PASSWORD, email: 'ana@correo.test', institutionId: 99999999 },
        }),
        status: 404,
        message: 'Institución no encontrada',
      },
      {
        name: 'a username that already exists',
        prepare: async (fx) => {
          const first = await request('POST', '/api/users', {
            token: fx.admin.token,
            institutionId: fx.institutionA,
            body: { username: duplicate, password: PASSWORD, email: 'ana@correo.test' },
          });
          assert.equal(first.status, 201);
        },
        run: (fx) => request('POST', '/api/users', {
          token: fx.admin.token,
          institutionId: fx.institutionA,
          body: { username: duplicate, password: PASSWORD, email: 'ana@correo.test' },
        }),
        status: 409,
        message: 'Registro duplicado',
      },
    ];

    for (const c of cases) {
      await t2.test(c.name, async () => {
        await purge();
        const fx = await createFixture();
        await c.prepare?.(fx);

        const before = (await eventsOf(fx.institutionA)).length;
        const usersBefore = await countTestUsers();
        const res = await c.run(fx);
        assert.equal(res.status, c.status, JSON.stringify(res.body));
        assert.ok(
          String(res.body?.error).includes(c.message),
          `the error message is the one of today (${res.body?.error})`,
        );

        assert.equal(
          (await eventsOf(fx.institutionA)).length,
          before,
          'the rejected creation recorded no event',
        );
        assert.equal(await countTestUsers(), usersBefore, 'the rejected creation left no user row');
      });
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R2 — UserUpdated
// ─────────────────────────────────────────────────────────────────────

test('updating a user records one UserUpdated event', async (t) => {
  await t.test('a role change records the old and the new role', async () => {
    const fx = await createFixture();

    const res = await request('PUT', `/api/users/${fx.plain.id}`, {
      token: fx.admin.token,
      institutionId: fx.institutionA,
      body: { roleId: fx.roleIds.readonly, email: 'ana@correo.test' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.event_type, 'UserUpdated');
    assert.equal(event.entity_type, 'user');
    assert.equal(Number(event.actor_user_id), fx.admin.id);
    assert.equal(event.payload.before.roleId, fx.roleIds.teacher);
    assert.equal(event.payload.before.roleName, 'teacher');
    assert.equal(event.payload.after.roleId, fx.roleIds.readonly);
    assert.equal(event.payload.after.roleName, 'readonly');
    assert.equal(event.payload.passwordChanged, false);
  });

  await t.test('deactivating and reactivating record one event each', async () => {
    const fx = await createFixture();

    const off = await request('PUT', `/api/users/${fx.plain.id}`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { isActive: false, email: 'ana@correo.test' },
    });
    assert.equal(off.status, 200);
    const on = await request('PUT', `/api/users/${fx.plain.id}`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { isActive: true, email: 'ana@correo.test' },
    });
    assert.equal(on.status, 200);

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 2, 'one event for the deactivation and one for the reactivation');
    assert.equal(events[0].payload.before.isActive, true);
    assert.equal(events[0].payload.after.isActive, false);
    assert.equal(events[1].payload.before.isActive, false);
    assert.equal(events[1].payload.after.isActive, true);
  });

  await t.test('a data change records only the changed fields', async () => {
    const fx = await createFixture();

    const res = await request('PUT', `/api/users/${fx.plain.id}`, {
      token: fx.admin.token,
      institutionId: fx.institutionA,
      body: { fullName: 'Nombre Nuevo', email: 'nuevo@correo.test', title: 'Docente', signatureLabel: 'Firma' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const [event] = await userEvents(fx.plain.id);
    assert.equal(event.event_type, 'UserUpdated');
    assert.equal(event.payload.before.fullName, `Test ${fx.plain.username}`);
    assert.equal(event.payload.after.fullName, 'Nombre Nuevo');
    assert.equal(event.payload.after.email, 'nuevo@correo.test');
    assert.equal(event.payload.after.title, 'Docente');
    assert.equal(event.payload.after.signatureLabel, 'Firma');
    assert.equal(event.payload.after.username, fx.plain.username, 'the untouched fields keep their value');
    assert.equal(event.payload.before.email, null);
    assert.equal(event.payload.passwordChanged, false);
  });

  await t.test('a password change records the event with both sides equal', async () => {
    const fx = await createFixture();
    await AppDataSource.query(`UPDATE users SET email = $1 WHERE id = $2`, ['ana@correo.test', fx.plain.id]);

    const res = await request('PUT', `/api/users/${fx.plain.id}`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { password: 'OtraClave123!', email: 'ana@correo.test' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const [event] = await userEvents(fx.plain.id);
    assert.equal(event.event_type, 'UserUpdated');
    assert.deepEqual(event.payload.before, event.payload.after, 'the snapshot carries no password data');
    assert.equal(event.payload.passwordChanged, true);
  });

  await t.test('a data change with a password records the flag and the change', async () => {
    const fx = await createFixture();

    const res = await request('PUT', `/api/users/${fx.plain.id}`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { fullName: 'Con Clave', password: 'OtraClave123!', email: 'ana@correo.test' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const [event] = await userEvents(fx.plain.id);
    assert.equal(event.payload.before.fullName, `Test ${fx.plain.username}`);
    assert.equal(event.payload.after.fullName, 'Con Clave');
    assert.equal(event.payload.passwordChanged, true);
  });

  await t.test('the same values record no event', async () => {
    const fx = await createFixture();
    await AppDataSource.query(`UPDATE users SET email = $1 WHERE id = $2`, ['ana@correo.test', fx.plain.id]);

    const res = await request('PUT', `/api/users/${fx.plain.id}`, {
      token: fx.admin.token,
      institutionId: fx.institutionA,
      body: { fullName: `Test ${fx.plain.username}`, email: 'ana@correo.test', roleId: fx.roleIds.teacher, isActive: true },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    assert.equal((await userEvents(fx.plain.id)).length, 0, 'nothing changed, so nothing was recorded');
  });

  await t.test('a user of another institution or a deleted one answers 404', async (t2) => {
    await t2.test('a user of another institution', async () => {
      const fx = await createFixture();
      const res = await request('PUT', `/api/users/${fx.other.id}`, {
        token: fx.admin.token, institutionId: fx.institutionA, body: { fullName: 'No Tuyo', email: 'ana@correo.test' },
      });
      assert.equal(res.status, 404);
      assert.ok(String(res.body?.error).includes('Usuario no encontrado'));
      assert.equal((await userEvents(fx.other.id)).length, 0, 'the rejected edit recorded no event');
    });

    await t2.test('a deleted user', async () => {
      const fx = await createFixture();
      const del = await request('DELETE', `/api/users/${fx.plain.id}`, {
        token: fx.admin.token, institutionId: fx.institutionA,
      });
      assert.equal(del.status, 204);

      const res = await request('PUT', `/api/users/${fx.plain.id}`, {
        token: fx.admin.token, institutionId: fx.institutionA, body: { fullName: 'No Tuyo', email: 'ana@correo.test' },
      });
      assert.equal(res.status, 404);
      assert.ok(String(res.body?.error).includes('Usuario no encontrado'));
      assert.equal((await userEvents(fx.plain.id)).length, 1, 'only the deletion was recorded');
    });
  });
});

// ─────────────────────────────────────────────────────────────────────
// R3 — UserDeleted
// ─────────────────────────────────────────────────────────────────────

test('deleting a user records one UserDeleted event', async (t) => {
  await t.test('a live user', async () => {
    const fx = await createFixture();

    const res = await request('DELETE', `/api/users/${fx.plain.id}`, {
      token: fx.admin.token, institutionId: fx.institutionA,
    });
    assert.equal(res.status, 204);
    assert.equal(res.text, '');

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.event_type, 'UserDeleted');
    assert.equal(event.entity_type, 'user');
    assert.equal(Number(event.actor_user_id), fx.admin.id);
    assert.equal(event.payload.after, null, 'nothing is left after the deletion');
    assert.equal(event.payload.before.id, fx.plain.id);
    assert.equal(event.payload.before.isActive, true, 'the snapshot keeps the value of the live user');
    assert.equal(event.payload.before.username, fx.plain.username);
  });

  await t.test('an already deleted or another institution user answers 404', async (t2) => {
    await t2.test('an already deleted user', async () => {
      const fx = await createFixture();
      await request('DELETE', `/api/users/${fx.plain.id}`, { token: fx.admin.token, institutionId: fx.institutionA });

      const res = await request('DELETE', `/api/users/${fx.plain.id}`, {
        token: fx.admin.token, institutionId: fx.institutionA,
      });
      assert.equal(res.status, 404);
      assert.ok(String(res.body?.error).includes('Usuario no encontrado'));
      assert.equal((await userEvents(fx.plain.id)).length, 1, 'only the first deletion was recorded');
    });

    await t2.test('a user of another institution', async () => {
      const fx = await createFixture();
      const res = await request('DELETE', `/api/users/${fx.other.id}`, {
        token: fx.admin.token, institutionId: fx.institutionA,
      });
      assert.equal(res.status, 404);
      assert.ok(String(res.body?.error).includes('Usuario no encontrado'));
      assert.equal((await userEvents(fx.other.id)).length, 0, 'the rejected deletion recorded no event');
    });
  });
});

// ─────────────────────────────────────────────────────────────────────
// R4 — UserCoursesChanged
// ─────────────────────────────────────────────────────────────────────

test('replacing the courses of a user records one UserCoursesChanged event', async (t) => {
  await t.test('the first set of courses', async () => {
    const fx = await createFixture();

    const res = await request('PUT', `/api/users/${fx.plain.id}/courses`, {
      token: fx.admin.token,
      institutionId: fx.institutionA,
      body: { academicYearId: fx.yearA, courseIds: [fx.courseA2, fx.courseA1] },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.event_type, 'UserCoursesChanged');
    assert.equal(event.entity_type, 'user');
    assert.equal(Number(event.actor_user_id), fx.admin.id);
    assert.deepEqual(event.payload.before, { academicYearId: fx.yearA, courseIds: [] });
    assert.deepEqual(event.payload.after, {
      academicYearId: fx.yearA,
      courseIds: [fx.courseA1, fx.courseA2].sort((a, b) => a - b),
    }, 'the courses are sorted ascending');
  });

  await t.test('a smaller set', async () => {
    const fx = await createFixture();
    await request('PUT', `/api/users/${fx.plain.id}/courses`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [fx.courseA1, fx.courseA2] },
    });

    const res = await request('PUT', `/api/users/${fx.plain.id}/courses`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [fx.courseA2] },
    });
    assert.equal(res.status, 200);

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 2, 'the second replacement recorded its own event');
    assert.deepEqual(events[1].payload.before.courseIds, [fx.courseA1, fx.courseA2].sort((a, b) => a - b));
    assert.deepEqual(events[1].payload.after.courseIds, [fx.courseA2]);
  });

  await t.test('the same set in another order or with duplicates records no event', async () => {
    const fx = await createFixture();
    await request('PUT', `/api/users/${fx.plain.id}/courses`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [fx.courseA1, fx.courseA2] },
    });

    const res = await request('PUT', `/api/users/${fx.plain.id}/courses`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [fx.courseA2, fx.courseA1, fx.courseA1] },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await userEvents(fx.plain.id)).length, 1, 'the same set changed nothing');
  });

  await t.test('the assignments of another year stay out of the payload', async () => {
    const fx = await createFixture();
    const otherYear = await createAcademicYear(fx.institutionA, false);
    await request('PUT', `/api/users/${fx.plain.id}/courses`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: otherYear, courseIds: [fx.courseA2] },
    });

    const res = await request('PUT', `/api/users/${fx.plain.id}/courses`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [fx.courseA1] },
    });
    assert.equal(res.status, 200);

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 2);
    assert.equal(events[1].payload.after.academicYearId, fx.yearA);
    assert.deepEqual(events[1].payload.after.courseIds, [fx.courseA1], 'only the courses of that year are in the payload');
    assert.ok(!events[1].payload.after.courseIds.includes(fx.courseA2), 'the courses of the other year are not in the payload');
  });

  await t.test('a rejected replacement records no event', async (t2) => {
    const cases: Array<{ name: string; run: (fx: Fixture) => Promise<{ status: number; body: any }>; status: number }> = [
      {
        name: 'an academic year that does not exist',
        run: (fx) => request('PUT', `/api/users/${fx.plain.id}/courses`, {
          token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: 99999999, courseIds: [] },
        }),
        status: 404,
      },
      {
        name: 'a course that does not exist',
        run: (fx) => request('PUT', `/api/users/${fx.plain.id}/courses`, {
          token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [99999999] },
        }),
        status: 404,
      },
      {
        name: 'a user that does not exist',
        run: (fx) => request('PUT', `/api/users/99999999/courses`, {
          token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [] },
        }),
        status: 404,
      },
    ];

    for (const c of cases) {
      await t2.test(c.name, async () => {
        await purge();
        const fx = await createFixture();
        const res = await c.run(fx);
        assert.equal(res.status, c.status, JSON.stringify(res.body));
        assert.equal((await userEvents(fx.plain.id)).length, 0, 'the rejected replacement recorded no event');
      });
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R5 — UserModulesChanged
// ─────────────────────────────────────────────────────────────────────

test('replacing the modules of a user records one UserModulesChanged event', async (t) => {
  await t.test('the first set of modules', async () => {
    const fx = await createFixture();

    const res = await request('PUT', `/api/users/${fx.plain.id}/modules`, {
      token: fx.admin.token,
      institutionId: fx.institutionA,
      body: { moduleKeys: ['students', 'absences'] },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.event_type, 'UserModulesChanged');
    assert.equal(event.entity_type, 'user');
    assert.equal(Number(event.actor_user_id), fx.admin.id);
    assert.deepEqual(event.payload.before, { moduleKeys: [] });
    assert.deepEqual(event.payload.after, { moduleKeys: ['absences', 'students'] }, 'the keys are sorted ascending');
  });

  await t.test('an empty set', async () => {
    const fx = await createFixture();
    await request('PUT', `/api/users/${fx.plain.id}/modules`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: ['absences'] },
    });

    const res = await request('PUT', `/api/users/${fx.plain.id}/modules`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: [] },
    });
    assert.equal(res.status, 200);

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 2);
    assert.deepEqual(events[1].payload.before, { moduleKeys: ['absences'] });
    assert.deepEqual(events[1].payload.after, { moduleKeys: [] });
  });

  await t.test('the same set in another order or with duplicates records no event', async () => {
    const fx = await createFixture();
    await request('PUT', `/api/users/${fx.plain.id}/modules`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: ['absences', 'students'] },
    });

    const res = await request('PUT', `/api/users/${fx.plain.id}/modules`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: ['students', 'absences', 'absences'] },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await userEvents(fx.plain.id)).length, 1, 'the same set changed nothing');
  });

  await t.test('an invalid key or an unknown user records no event', async (t2) => {
    await t2.test('an invalid key', async () => {
      const fx = await createFixture();
      const res = await request('PUT', `/api/users/${fx.plain.id}/modules`, {
        token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: ['no-existe'] },
      });
      assert.equal(res.status, 400);
      assert.ok(String(res.body?.error).includes('Módulo(s) inválido(s)'));
      assert.equal((await userEvents(fx.plain.id)).length, 0);
    });

    await t2.test('an unknown user', async () => {
      const fx = await createFixture();
      const res = await request('PUT', `/api/users/99999999/modules`, {
        token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: ['absences'] },
      });
      assert.equal(res.status, 404);
      assert.equal((await userEvents(fx.plain.id)).length, 0);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────
// R10 — the self-service profile
// ─────────────────────────────────────────────────────────────────────

test('the self-service profile records a UserUpdated event', async (t) => {
  await t.test('a profile change records the changed fields', async () => {
    const fx = await createFixture();

    const res = await request('PUT', '/api/auth/me', {
      token: fx.plain.token,
      body: { fullName: 'Mi Nombre', email: 'mi@correo.test', title: 'Docente', signatureLabel: 'Firma' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.event_type, 'UserUpdated');
    assert.equal(event.entity_type, 'user');
    assert.equal(Number(event.institution_id), fx.institutionA);
    assert.equal(Number(event.actor_user_id), fx.plain.id, 'the actor is the user themself');
    assert.equal(event.payload.before.fullName, `Test ${fx.plain.username}`);
    assert.equal(event.payload.after.fullName, 'Mi Nombre');
    assert.equal(event.payload.after.email, 'mi@correo.test');
    assert.equal(event.payload.after.title, 'Docente');
    assert.equal(event.payload.after.signatureLabel, 'Firma');
    assert.equal(event.payload.passwordChanged, false);
  });

  await t.test('a password change records the event with both sides equal', async () => {
    const fx = await createFixture();

    const res = await request('PUT', '/api/auth/me/password', {
      token: fx.plain.token,
      body: { currentPassword: PASSWORD, newPassword: 'NuevaClave123!' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.event_type, 'UserUpdated');
    assert.equal(Number(event.actor_user_id), fx.plain.id);
    assert.deepEqual(event.payload.before, event.payload.after);
    assert.equal(event.payload.passwordChanged, true);
  });

  await t.test('the stored values record no event', async () => {
    const fx = await createFixture();

    const same = await request('PUT', '/api/auth/me', {
      token: fx.plain.token,
      body: { fullName: `Test ${fx.plain.username}` },
    });
    assert.equal(same.status, 200);

    const empty = await request('PUT', '/api/auth/me', { token: fx.plain.token, body: {} });
    assert.equal(empty.status, 200);

    assert.equal((await userEvents(fx.plain.id)).length, 0, 'nothing changed, so nothing was recorded');
  });

  await t.test('a wrong current password records no event', async () => {
    const fx = await createFixture();
    // The hash is read before the request: the rejected change has to leave
    // it exactly as it was.
    const hashBefore = (await userRow(fx.plain.id)).password_hash;

    const res = await request('PUT', '/api/auth/me/password', {
      token: fx.plain.token,
      body: { currentPassword: 'NoEsLaClave', newPassword: 'NuevaClave123!' },
    });
    assert.equal(res.status, 400);
    assert.ok(String(res.body?.error).includes('Contraseña actual incorrecta'));
    assert.equal((await userEvents(fx.plain.id)).length, 0, 'the rejected change recorded no event');
    assert.equal(
      (await userRow(fx.plain.id)).password_hash,
      hashBefore,
      'the rejected change did not touch the stored password',
    );
  });
});

// ─────────────────────────────────────────────────────────────────────
// R11 — UserMessageTemplateChanged
// ─────────────────────────────────────────────────────────────────────

test('customizing a message template records a UserMessageTemplateChanged event', async (t) => {
  await t.test('the first customization', async () => {
    const fx = await createFixture();

    const res = await request('PUT', '/api/notification-templates', {
      token: fx.plain.token,
      body: { actionKey: 'absences', template: 'Mi plantilla de faltas' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.event_type, 'UserMessageTemplateChanged');
    assert.equal(event.entity_type, 'user');
    assert.equal(Number(event.institution_id), fx.institutionA);
    assert.equal(Number(event.actor_user_id), fx.plain.id, 'the actor is the owner of the template');
    assert.deepEqual(event.payload.before, { actionKey: 'absences', template: null });
    assert.deepEqual(event.payload.after, { actionKey: 'absences', template: 'Mi plantilla de faltas' });
  });

  await t.test('a customization over another one', async () => {
    const fx = await createFixture();
    await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'Primera' },
    });

    const res = await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'Segunda' },
    });
    assert.equal(res.status, 200);

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 2);
    assert.deepEqual(events[1].payload.before, { actionKey: 'absences', template: 'Primera' });
    assert.deepEqual(events[1].payload.after, { actionKey: 'absences', template: 'Segunda' });
  });

  await t.test('the same text records no event', async () => {
    const fx = await createFixture();
    await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'Igual' },
    });

    const res = await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'Igual' },
    });
    assert.equal(res.status, 200);
    assert.equal((await userEvents(fx.plain.id)).length, 1, 'the same text changed nothing');
  });

  await t.test('the restore of the default', async () => {
    const fx = await createFixture();
    await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'Personalizada' },
    });

    const res = await request('DELETE', '/api/notification-templates/absences', { token: fx.plain.token });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 2);
    assert.equal(events[1].event_type, 'UserMessageTemplateChanged');
    assert.deepEqual(events[1].payload.before, { actionKey: 'absences', template: 'Personalizada' });
    assert.deepEqual(events[1].payload.after, { actionKey: 'absences', template: null });
  });

  await t.test('the restore while already on the default records no event', async () => {
    const fx = await createFixture();

    const res = await request('DELETE', '/api/notification-templates/absences', { token: fx.plain.token });
    assert.equal(res.status, 200);
    assert.equal((await userEvents(fx.plain.id)).length, 0, 'there was nothing to restore');
  });

  await t.test('a rejected customization records no event', async (t2) => {
    const cases: Array<{ name: string; run: (fx: Fixture) => Promise<{ status: number }>; status: number }> = [
      {
        name: 'an action that does not exist',
        run: (fx) => request('PUT', '/api/notification-templates', {
          token: fx.plain.token, body: { actionKey: 'no-existe', template: 'algo' },
        }),
        status: 400,
      },
      {
        name: 'a blank template',
        run: (fx) => request('PUT', '/api/notification-templates', {
          token: fx.plain.token, body: { actionKey: 'absences', template: '   ' },
        }),
        status: 400,
      },
      {
        name: 'an action that does not exist on the restore',
        run: (fx) => request('DELETE', '/api/notification-templates/no-existe', { token: fx.plain.token }),
        status: 404,
      },
    ];

    for (const c of cases) {
      await t2.test(c.name, async () => {
        await purge();
        const fx = await createFixture();
        const res = await c.run(fx);
        assert.equal(res.status, c.status);
        assert.equal((await userEvents(fx.plain.id)).length, 0, 'the rejected change recorded no event');
      });
    }
  });

  await t.test('the event of a user names only its own templates', async () => {
    const fx = await createFixture();
    const other = await newUser('teacher', fx.institutionA);

    await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'De A' },
    });
    await request('PUT', '/api/notification-templates', {
      token: other.token, body: { actionKey: 'citations', template: 'De B' },
    });

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    assert.equal(events[0].payload.after.actionKey, 'absences');
    assert.equal(events[0].payload.after.template, 'De A');
    assert.equal((await userEvents(other.id)).length, 1, 'the other user has its own event');
    assert.equal((await userEvents(other.id))[0].payload.after.actionKey, 'citations');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R6 — no password data in the payloads
// ─────────────────────────────────────────────────────────────────────

test('no user event carries password data', async () => {
  const fx = await createFixture();
  const newPassword = 'NuevaClave123!';
  const adminPassword = 'OtraClave123!';

  const created = await request('POST', '/api/users', {
    token: fx.admin.token,
    institutionId: fx.institutionA,
    body: { username: uniqueName(`${TEST_USER_PREFIX}created_`), password: newPassword, email: 'ana@correo.test', roleId: fx.roleIds.teacher },
  });
  assert.equal(created.status, 201);
  const createdId = created.body.id;
  const createdHash = (await userRow(createdId)).password_hash;

  await request('PUT', `/api/users/${createdId}`, {
    token: fx.admin.token, institutionId: fx.institutionA, body: { fullName: 'Con Clave', password: newPassword, email: 'ana@correo.test' },
  });
  const createdHashAfterFirst = (await userRow(createdId)).password_hash;

  await request('PUT', `/api/users/${createdId}`, {
    token: fx.admin.token, institutionId: fx.institutionA, body: { fullName: 'Otravez', password: adminPassword, email: 'ana@correo.test' },
  });
  const createdHashAfterSecond = (await userRow(createdId)).password_hash;

  await request('PUT', `/api/users/${createdId}/courses`, {
    token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [fx.courseA1] },
  });
  await request('PUT', `/api/users/${createdId}/modules`, {
    token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: ['absences'] },
  });
  await request('PUT', '/api/auth/me', { token: fx.plain.token, body: { fullName: 'Sin Clave' } });
  const plainHashBefore = (await userRow(fx.plain.id)).password_hash;
  await request('PUT', '/api/auth/me/password', {
    token: fx.plain.token, body: { currentPassword: PASSWORD, newPassword },
  });
  const plainHashAfter = (await userRow(fx.plain.id)).password_hash;
  await request('PUT', '/api/notification-templates', {
    token: fx.plain.token, body: { actionKey: 'absences', template: 'Sin Clave' },
  });
  await request('DELETE', `/api/users/${createdId}`, { token: fx.admin.token, institutionId: fx.institutionA });

  const events = await AppDataSource.query(
    `SELECT payload FROM domain_events WHERE entity_type = 'user' AND institution_id = $1`,
    [fx.institutionA],
  );
  assert.ok(events.length >= 8, `every operation was recorded (${events.length})`);

  const forbidden = ['passwordHash', 'password_hash', 'password'];
  // Every plain password used in the sweep and every hash it left behind:
  // the current one and the ones it replaced.
  const secrets: Array<[string, string]> = [
    ['current password', PASSWORD],
    ['plain password', newPassword],
    ['second plain password', adminPassword],
    ['stored hash', plainHashAfter],
    ['previous hash', plainHashBefore],
    ['stored hash of the admin path', createdHashAfterSecond],
    ['previous hash of the admin path', createdHashAfterFirst],
    ['first hash of the admin path', createdHash],
  ];

  for (const event of events) {
    const keys = payloadKeys(event.payload);
    for (const key of forbidden) {
      assert.ok(!keys.includes(key), `the payload carries no ${key} key (${keys.join(', ')})`);
    }
    // The whole payload, nested included, is what gets searched.
    const serialized = JSON.stringify(event.payload);
    for (const [label, value] of secrets) {
      assert.ok(!serialized.includes(value), `the payload carries no ${label}`);
    }
  }
});

// ─────────────────────────────────────────────────────────────────────
// R7 — the event and the change share one transaction
// ─────────────────────────────────────────────────────────────────────

test('a failing event insert rolls the change back', async (t) => {
  await t.test('the creation of a user', async () => {
    const fx = await createFixture();
    await installFailingEventTrigger(fx.institutionA);
    try {
      const username = uniqueName(`${TEST_USER_PREFIX}created_`);
      const res = await request('POST', '/api/users', {
        token: fx.admin.token, institutionId: fx.institutionA, body: { username, password: PASSWORD, email: 'ana@correo.test' },
      });
      assert.equal(res.status, 500, 'the failing insert surfaces as a server error');

      const rows = await AppDataSource.query(`SELECT id FROM users WHERE username = $1`, [username]);
      assert.equal(rows.length, 0, 'the user was rolled back');
      assert.equal((await eventsOf(fx.institutionA)).length, 0, 'no event was stored');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the update of a user', async () => {
    const fx = await createFixture();
    await installFailingEventTrigger(fx.institutionA);
    try {
      const res = await request('PUT', `/api/users/${fx.plain.id}`, {
        token: fx.admin.token, institutionId: fx.institutionA, body: { fullName: 'No Se Guarda', password: 'OtraClave123!', email: 'ana@correo.test' },
      });
      assert.equal(res.status, 500);

      const row = await userRow(fx.plain.id);
      assert.equal(row.full_name, `Test ${fx.plain.username}`, 'the edit was rolled back');
      assert.notEqual(row.password_hash, undefined);
      // The trigger is dropped before the login: a login writes an access
      // event of its own, and what this case checks is the password.
      await removeFailingEventTrigger();
      const login = await request('POST', '/api/auth/login', { body: { username: fx.plain.username, password: PASSWORD } });
      assert.equal(login.status, 200, 'the old password still logs in');
      assert.equal((await eventsOf(fx.institutionA)).length, 0, 'no event was stored');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the deletion of a user', async () => {
    const fx = await createFixture();
    await installFailingEventTrigger(fx.institutionA);
    try {
      const res = await request('DELETE', `/api/users/${fx.plain.id}`, {
        token: fx.admin.token, institutionId: fx.institutionA,
      });
      assert.equal(res.status, 500);

      const row = await userRow(fx.plain.id);
      assert.equal(row.deleted_at, null, 'the user is still live');
      assert.equal(row.is_active, true, 'the user is still active');
      assert.equal((await eventsOf(fx.institutionA)).length, 0, 'no event was stored');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the replacement of the courses', async () => {
    const fx = await createFixture();
    await request('PUT', `/api/users/${fx.plain.id}/courses`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [fx.courseA1] },
    });
    await installFailingEventTrigger(fx.institutionA);
    try {
      const res = await request('PUT', `/api/users/${fx.plain.id}/courses`, {
        token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [fx.courseA2] },
      });
      assert.equal(res.status, 500);

      const rows = await AppDataSource.query(
        `SELECT course_id FROM user_courses WHERE user_id = $1 AND academic_year_id = $2`,
        [fx.plain.id, fx.yearA],
      );
      assert.deepEqual(rows.map((r: { course_id: number }) => Number(r.course_id)), [fx.courseA1], 'the assignments are intact');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the replacement of the modules', async () => {
    const fx = await createFixture();
    await request('PUT', `/api/users/${fx.plain.id}/modules`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: ['absences'] },
    });
    await installFailingEventTrigger(fx.institutionA);
    try {
      const res = await request('PUT', `/api/users/${fx.plain.id}/modules`, {
        token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: ['students'] },
      });
      assert.equal(res.status, 500);

      const rows = await AppDataSource.query(
        `SELECT module_key FROM user_modules WHERE user_id = $1`,
        [fx.plain.id],
      );
      assert.deepEqual(rows.map((r: { module_key: string }) => r.module_key), ['absences'], 'the assignments are intact');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the profile of the user themself', async () => {
    const fx = await createFixture();
    await installFailingEventTrigger(fx.institutionA);
    try {
      const res = await request('PUT', '/api/auth/me', {
        token: fx.plain.token, body: { fullName: 'No Se Guarda' },
      });
      assert.equal(res.status, 500);

      const row = await userRow(fx.plain.id);
      assert.equal(row.full_name, `Test ${fx.plain.username}`, 'the profile keeps its values');
      assert.equal((await eventsOf(fx.institutionA)).length, 0, 'no event was stored');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the password of the user themself', async () => {
    const fx = await createFixture();
    await installFailingEventTrigger(fx.institutionA);
    try {
      const res = await request('PUT', '/api/auth/me/password', {
        token: fx.plain.token, body: { currentPassword: PASSWORD, newPassword: 'NuevaClave123!' },
      });
      assert.equal(res.status, 500);

      // The trigger is dropped before the login: a login writes an access
      // event of its own, and what this case checks is the password.
      await removeFailingEventTrigger();
      const login = await request('POST', '/api/auth/login', { body: { username: fx.plain.username, password: PASSWORD } });
      assert.equal(login.status, 200, 'the old password still logs in');
      assert.equal((await eventsOf(fx.institutionA)).length, 0, 'no event was stored');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the customization of a template', async () => {
    const fx = await createFixture();
    await installFailingEventTrigger(fx.institutionA);
    try {
      const res = await request('PUT', '/api/notification-templates', {
        token: fx.plain.token, body: { actionKey: 'absences', template: 'No Se Guarda' },
      });
      assert.equal(res.status, 500);

      const rows = await AppDataSource.query(
        `SELECT id FROM user_message_templates WHERE user_id = $1`,
        [fx.plain.id],
      );
      assert.equal(rows.length, 0, 'the template row is absent');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the edit of a template that already exists', async () => {
    const fx = await createFixture();
    await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'Primera' },
    });
    await installFailingEventTrigger(fx.institutionA);
    try {
      const res = await request('PUT', '/api/notification-templates', {
        token: fx.plain.token, body: { actionKey: 'absences', template: 'Segunda' },
      });
      assert.equal(res.status, 500);

      const rows = await AppDataSource.query(
        `SELECT template FROM user_message_templates WHERE user_id = $1`,
        [fx.plain.id],
      );
      assert.equal(rows[0].template, 'Primera', 'the text is unchanged');
    } finally {
      await removeFailingEventTrigger();
    }
  });

  await t.test('the restore of a template', async () => {
    const fx = await createFixture();
    await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'Personalizada' },
    });
    await installFailingEventTrigger(fx.institutionA);
    try {
      const res = await request('DELETE', '/api/notification-templates/absences', { token: fx.plain.token });
      assert.equal(res.status, 500);

      const rows = await AppDataSource.query(
        `SELECT template FROM user_message_templates WHERE user_id = $1`,
        [fx.plain.id],
      );
      assert.equal(rows.length, 1, 'the custom row is still there');
      assert.equal(rows[0].template, 'Personalizada');
    } finally {
      await removeFailingEventTrigger();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// R8 — the events belong to the institution of the user
// ─────────────────────────────────────────────────────────────────────

test('the user events belong to the institution of the user', async (t) => {
  await t.test('the listing of the institution returns the events of its users', async () => {
    const fx = await createFixture();
    await request('PUT', '/api/auth/me', { token: fx.plain.token, body: { fullName: 'Con Nombre' } });

    const res = await request('GET', `/api/audit-events?entity_type=user&entity_id=${fx.plain.id}`, {
      token: fx.superadmin.token, institutionId: fx.institutionA,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].eventType, 'UserUpdated');
    assert.equal(res.body.items[0].entityType, 'user');
    assert.equal(res.body.items[0].entityId, fx.plain.id);
  });

  await t.test('the listing of another institution is empty', async () => {
    const fx = await createFixture();
    await request('PUT', '/api/auth/me', { token: fx.plain.token, body: { fullName: 'Con Nombre' } });

    const res = await request('GET', `/api/audit-events?entity_type=user&entity_id=${fx.plain.id}`, {
      token: fx.superadmin.token, institutionId: fx.institutionB,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.items, [], 'the events of another institution are not listed');
  });

  await t.test('a superadmin acting on an institution files the event there', async () => {
    const fx = await createFixture();

    const res = await request('PUT', `/api/users/${fx.plain.id}`, {
      token: fx.superadmin.token, institutionId: fx.institutionA, body: { fullName: 'Por Superadmin', email: 'ana@correo.test' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    assert.equal(Number(events[0].institution_id), fx.institutionA);
  });

  await t.test('the events of a profile and a template are listed with the user', async () => {
    const fx = await createFixture();
    await request('PUT', '/api/auth/me', { token: fx.plain.token, body: { fullName: 'Con Nombre' } });
    await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'Mi plantilla' },
    });

    const res = await request('GET', `/api/audit-events?entity_type=user&entity_id=${fx.plain.id}`, {
      token: fx.superadmin.token, institutionId: fx.institutionA,
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.items.length, 2, 'both events are listed');
    for (const item of res.body.items) {
      assert.equal(item.institutionId ?? fx.institutionA, fx.institutionA);
    }
    const types = res.body.items.map((i: { eventType: string }) => i.eventType);
    assert.ok(types.includes('UserUpdated'));
    assert.ok(types.includes('UserMessageTemplateChanged'));
  });

  await t.test('a superadmin account records no event of its own', async () => {
    const fx = await createFixture();

    const profile = await request('PUT', '/api/auth/me', {
      token: fx.superadmin.token, body: { fullName: 'Superadmin Renombrado' },
    });
    assert.equal(profile.status, 200, JSON.stringify(profile.body));
    assert.equal(profile.body.fullName, 'Superadmin Renombrado', 'the change was applied');

    const password = await request('PUT', '/api/auth/me/password', {
      token: fx.superadmin.token, body: { currentPassword: PASSWORD, newPassword: 'NuevaClave123!' },
    });
    assert.equal(password.status, 200, JSON.stringify(password.body));

    const template = await request('PUT', '/api/notification-templates', {
      token: fx.superadmin.token, body: { actionKey: 'absences', template: 'De Superadmin' },
    });
    assert.equal(template.status, 200, JSON.stringify(template.body));

    const restore = await request('DELETE', '/api/notification-templates/absences', { token: fx.superadmin.token });
    assert.equal(restore.status, 200);

    assert.equal((await userEvents(fx.superadmin.id)).length, 0, 'a superadmin has no institution to file the events under');
  });
});

// ─────────────────────────────────────────────────────────────────────
// R9 — the actor of the event
// ─────────────────────────────────────────────────────────────────────

test('the event names the caller as its actor', async (t) => {
  await t.test('an admin that renames themself keeps the old name', async () => {
    const fx = await createFixture();
    const oldName = `Test ${fx.admin.username}`;

    const res = await request('PUT', `/api/users/${fx.admin.id}`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { fullName: 'Nombre Nuevo', email: 'ana@correo.test' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.admin.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(Number(event.actor_user_id), fx.admin.id, 'the actor is the renamed user');
    assert.equal(event.actor_username, fx.admin.username);
    assert.equal(event.actor_name, oldName, 'the actor keeps the name it had when it made the request');
    assert.equal(event.payload.after.fullName, 'Nombre Nuevo');
  });

  await t.test('a user that renames themself keeps the old name', async () => {
    const fx = await createFixture();
    const oldName = `Test ${fx.plain.username}`;

    const res = await request('PUT', '/api/auth/me', {
      token: fx.plain.token, body: { fullName: 'Otro Nombre' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const events = await userEvents(fx.plain.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(Number(event.actor_user_id), fx.plain.id);
    assert.equal(event.actor_name, oldName, 'the actor keeps the name it had when it made the request');
  });
});

// ─────────────────────────────────────────────────────────────────────
// P1 — the answers of the endpoints did not change
// ─────────────────────────────────────────────────────────────────────

test('the answers of the user endpoints did not change', async (t) => {
  await t.test('the creation and the update of a user', async () => {
    const fx = await createFixture();
    const username = uniqueName(`${TEST_USER_PREFIX}created_`);

    const created = await request('POST', '/api/users', {
      token: fx.admin.token,
      institutionId: fx.institutionA,
      body: { username, password: PASSWORD, fullName: 'Nuevo Usuario', email: 'ana@correo.test', roleId: fx.roleIds.teacher },
    });
    assert.equal(created.status, 201);
    assert.deepEqual(Object.keys(created.body).sort(), [
      'avatarUrl', 'createdAt', 'deletedAt', 'email', 'fullName', 'id', 'institutionId',
      'isActive', 'roleId', 'signatureLabel', 'title', 'updatedAt', 'username',
    ], 'the answer carries the user and nothing else');
    assert.equal(created.body.username, username);
    assert.equal(created.body.fullName, 'Nuevo Usuario');
    assert.equal(created.body.roleId, fx.roleIds.teacher);
    assert.equal(created.body.institutionId, fx.institutionA);
    assert.equal(created.body.isActive, true);
    assert.ok(created.body.createdAt);

    const updated = await request('PUT', `/api/users/${created.body.id}`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { fullName: 'Editado', email: 'ana@correo.test' },
    });
    assert.equal(updated.status, 200);
    assert.deepEqual(Object.keys(updated.body).sort(), [
      'avatarUrl', 'createdAt', 'deletedAt', 'email', 'fullName', 'id', 'institutionId',
      'isActive', 'roleId', 'signatureLabel', 'title', 'updatedAt', 'username',
    ]);
    assert.equal(updated.body.fullName, 'Editado');
  });

  await t.test('the deletion of a user', async () => {
    const fx = await createFixture();
    const res = await request('DELETE', `/api/users/${fx.plain.id}`, {
      token: fx.admin.token, institutionId: fx.institutionA,
    });
    assert.equal(res.status, 204);
    assert.equal(res.text, '', 'the answer carries nothing');
  });

  await t.test('the replacement of the courses and of the modules', async () => {
    const fx = await createFixture();

    const courses = await request('PUT', `/api/users/${fx.plain.id}/courses`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { academicYearId: fx.yearA, courseIds: [fx.courseA1] },
    });
    assert.equal(courses.status, 200);
    assert.deepEqual(courses.body, { message: 'Cursos actualizados' });

    const modules = await request('PUT', `/api/users/${fx.plain.id}/modules`, {
      token: fx.admin.token, institutionId: fx.institutionA, body: { moduleKeys: ['absences'] },
    });
    assert.equal(modules.status, 200);
    assert.deepEqual(modules.body, { message: 'Módulos actualizados' });
  });

  await t.test('the profile and the password of the user themself', async () => {
    const fx = await createFixture();

    const profile = await request('PUT', '/api/auth/me', {
      token: fx.plain.token, body: { fullName: 'Mi Nombre', email: 'mi@correo.test' },
    });
    assert.equal(profile.status, 200);
    assert.equal(profile.body.fullName, 'Mi Nombre');
    assert.equal(profile.body.email, 'mi@correo.test');
    assert.equal(profile.body.id, fx.plain.id);
    assert.equal('passwordHash' in profile.body, false);

    const password = await request('PUT', '/api/auth/me/password', {
      token: fx.plain.token, body: { currentPassword: PASSWORD, newPassword: 'NuevaClave123!' },
    });
    assert.equal(password.status, 200);
    assert.deepEqual(password.body, { message: 'Contraseña actualizada' });
  });

  await t.test('the templates of the user themself', async () => {
    const fx = await createFixture();

    const upsert = await request('PUT', '/api/notification-templates', {
      token: fx.plain.token, body: { actionKey: 'absences', template: 'Mi plantilla' },
    });
    assert.equal(upsert.status, 200);
    assert.deepEqual(Object.keys(upsert.body).sort(), [
      'actionKey', 'defaultTemplate', 'description', 'isCustom', 'label', 'placeholders', 'template',
    ]);
    assert.equal(upsert.body.actionKey, 'absences');
    assert.equal(upsert.body.template, 'Mi plantilla');
    assert.equal(upsert.body.isCustom, true);

    const restore = await request('DELETE', '/api/notification-templates/absences', { token: fx.plain.token });
    assert.equal(restore.status, 200);
    assert.equal(restore.body.actionKey, 'absences');
    assert.equal(restore.body.isCustom, false);
    assert.equal(restore.body.template, restore.body.defaultTemplate);
  });
});

// ─────────────────────────────────────────────────────────────────────
// P2 — the avatar records no event
// ─────────────────────────────────────────────────────────────────────

test('the avatar records no event', async (t) => {
  await t.test('a preset avatar', async () => {
    const fx = await createFixture();

    const res = await request('PUT', '/api/auth/me/avatar', {
      token: fx.plain.token, body: { preset: 'doctor' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.avatarUrl, 'preset:doctor');
    assert.equal((await userEvents(fx.plain.id)).length, 0, 'the avatar records no event');
  });

  await t.test('an uploaded avatar', async () => {
    const fx = await createFixture();
    const file = path.join(process.cwd(), 'uploads', 'avatars', `test-userde-${process.pid}.png`);
    fs.writeFileSync(file, Buffer.from('89504e470d0a1a0a', 'hex'));

    try {
      const form = new FormData();
      form.append('photo', new Blob([fs.readFileSync(file)], { type: 'image/png' }), 'photo.png');
      const res = await fetch(`${baseUrl}/api/auth/me/avatar/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${fx.plain.token}` },
        body: form,
      });
      const body = await res.json().catch(() => null);
      assert.equal(res.status, 200, JSON.stringify(body));
      assert.ok(String(body?.avatarUrl).startsWith('/api/uploads/avatars/'));
      assert.equal((await userEvents(fx.plain.id)).length, 0, 'the avatar records no event');
    } finally {
      fs.rmSync(file, { force: true });
      const uploaded = await AppDataSource.query(`SELECT avatar_url FROM users WHERE id = $1`, [fx.plain.id]);
      if (uploaded[0]?.avatar_url?.startsWith('/api/uploads/avatars/')) {
        fs.rmSync(path.join(process.cwd(), 'uploads', 'avatars', path.basename(uploaded[0].avatar_url)), { force: true });
      }
    }
  });

  await t.test('no snapshot carries the avatar', async () => {
    const fx = await createFixture();
    await request('PUT', '/api/auth/me/avatar', { token: fx.plain.token, body: { preset: 'doctor' } });
    await request('PUT', '/api/auth/me', { token: fx.plain.token, body: { fullName: 'Con Avatar' } });

    const [event] = await userEvents(fx.plain.id);
    assert.ok(event, 'the profile change was recorded');
    assert.ok(!payloadKeys(event.payload).includes('avatarUrl'), 'the snapshot carries no avatar');
  });
});

// ─────────────────────────────────────────────────────────────────────
// P3 — the enrollment filter never reaches a user event
// ─────────────────────────────────────────────────────────────────────

test('the enrollment filter never reaches a user event', async () => {
  const fx = await createFixture();

  // The id of the user has to be the id of an enrollment: the two come
  // from different sequences, so the user is created with an id beyond the
  // last one the enrollment sequence handed out.
  await AppDataSource.query(
    `SELECT setval('users_id_seq', GREATEST((SELECT last_value FROM users_id_seq), (SELECT last_value FROM enrollments_id_seq)) + 10, true)`,
  );
  const user = await newUser('teacher', fx.institutionA);
  const studentId = await insertRow(
    `INSERT INTO students (name, institution_id, is_active) VALUES ($1, $2, true) RETURNING id`,
    [uniqueName('ALUMNO '), fx.institutionA],
  );
  await AppDataSource.query(
    `INSERT INTO enrollments (id, student_id, course_id, academic_year_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4, $5, true)`,
    [user.id, studentId, fx.courseA1, fx.yearA, fx.institutionA],
  );
  // The sequence must not hand out that id again.
  await AppDataSource.query(
    `SELECT setval('enrollments_id_seq', GREATEST((SELECT last_value FROM enrollments_id_seq), $1), true)`,
    [user.id],
  );

  await request('PUT', '/api/auth/me', { token: user.token, body: { fullName: 'Con Nombre' } });

  const events = await userEvents(user.id);
  assert.equal(events.length, 1, 'the profile change was recorded');
  assert.equal(Number(events[0].entity_id), user.id, 'the event names the user');

  const res = await request('GET', `/api/audit-events?enrollment_id=${user.id}`, {
    token: fx.superadmin.token, institutionId: fx.institutionA,
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.items, [], 'the user event is not in the answer');
});
