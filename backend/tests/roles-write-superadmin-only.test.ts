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
import roleRouter from '../src/controllers/role.controller';
import userRouter from '../src/controllers/user.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_PREFIX = 'testroleswrite_';
const MIGRATION = path.resolve(process.cwd(), '../postgres/37_roles_write_superadmin_only.sql');
const FORBIDDEN = 'Solo un superadmin puede modificar roles y permisos';
const PROTECTED = 'El rol superadmin no se puede modificar ni eliminar';
const RESERVED = 'El nombre superadmin está reservado';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let institutionId = 0;
let counter = 0;

async function cleanup() {
  // The audit table is append-only, so its rows only go away with the purge
  // flag set inside the very transaction that deletes them. The creation and
  // the edit of a user are recorded as user events.
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events
        WHERE entity_type = 'user'
          AND (entity_id IN (SELECT id FROM users WHERE username LIKE $1) OR actor_username LIKE $1)`,
      [`${TEST_PREFIX}%`],
    );
  });
  await deleteTestUsersByPrefix(TEST_PREFIX);
  await AppDataSource.query(
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE lower(trim(name)) LIKE $1)`,
    [`${TEST_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM roles WHERE lower(trim(name)) LIKE $1`, [`${TEST_PREFIX}%`]);
}

function uniqueName(suffix: string) {
  counter += 1;
  return `${TEST_PREFIX}${suffix}_${process.pid}_${counter}`;
}

function newUser(opts: { roleName?: string; institutionId?: number | null }) {
  return createTestUser({ ...opts, username: uniqueName('user') });
}

async function createTestRole(name: string) {
  const rows = await AppDataSource.query(
    `INSERT INTO roles (name, description) VALUES ($1, $2) RETURNING id, name`,
    [name, 'test role'],
  );
  return rows[0] as { id: number; name: string };
}

async function runMigration() {
  await AppDataSource.query(fs.readFileSync(MIGRATION, 'utf8'));
}

async function roleSnapshot(id: number) {
  const rows = await AppDataSource.query(
    `SELECT name, description, is_active, deleted_at FROM roles WHERE id = $1`,
    [id],
  );
  return rows[0];
}

async function permSnapshot(roleId: number) {
  return AppDataSource.query(
    `SELECT resource, can_read, can_create, can_update, can_delete
       FROM role_permissions WHERE role_id = $1 ORDER BY resource`,
    [roleId],
  );
}

async function permRow(roleName: string, resource: string) {
  const rows = await AppDataSource.query(
    `SELECT rp.resource, rp.can_read, rp.can_create, rp.can_update, rp.can_delete
       FROM role_permissions rp JOIN roles r ON r.id = rp.role_id
      WHERE r.name = $1 AND rp.resource = $2`,
    [roleName, resource],
  );
  return rows[0];
}

async function countTestRoles() {
  const rows = await AppDataSource.query(
    `SELECT count(*)::int AS n FROM roles WHERE lower(trim(name)) LIKE $1`,
    [`${TEST_PREFIX}%`],
  );
  return rows[0].n as number;
}

async function request(
  method: string,
  url: string,
  opts: { token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  if (institutionId) headers['X-Institution-Id'] = String(institutionId);

  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  await AppDataSource.initialize();
  const [inst] = await AppDataSource.query(`SELECT id FROM institutions ORDER BY id LIMIT 1`);
  assert.ok(inst, 'needs at least one institution in the DB');
  institutionId = inst.id;

  await runMigration();

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/roles', roleRouter);
  app.use('/api/users', userRouter);
  app.use(errorMiddleware);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await cleanup();
  await new Promise<void>((r) => server.close(() => r()));
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(cleanup);

const WRITE_CALLS: Array<{ label: string; method: string; path: string }> = [
  { label: 'create', method: 'POST', path: '/api/roles' },
  { label: 'update', method: 'PUT', path: '/api/roles/:id' },
  { label: 'delete', method: 'DELETE', path: '/api/roles/:id' },
  { label: 'permissions', method: 'PUT', path: '/api/roles/permissions/:roleId' },
];

function writeCallBody(label: string) {
  if (label === 'create') return { name: uniqueName('created'), description: 'created' };
  if (label === 'update') return { name: uniqueName('renamed'), description: 'renamed' };
  if (label === 'permissions') {
    return [{ resource: 'roles', canRead: true, canCreate: true, canUpdate: true, canDelete: true }];
  }
  return undefined;
}

function writeCallUrl(pathTemplate: string, roleId: number) {
  return pathTemplate.replace(':id', String(roleId)).replace(':roleId', String(roleId));
}

test('the migration leaves write access on roles only to superadmin', async () => {
  await AppDataSource.query(
    `UPDATE role_permissions rp
        SET can_read = TRUE, can_create = TRUE, can_update = TRUE, can_delete = TRUE
       FROM roles r
      WHERE rp.role_id = r.id AND rp.resource = 'roles' AND r.name IN ('admin', 'rector')`,
  );

  const custom = await createTestRole(uniqueName('migrated'));
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'roles', FALSE, TRUE, TRUE, TRUE)`,
    [custom.id],
  );

  const superadminBefore = await permRow('superadmin', 'roles');
  const adminUsersBefore = await permRow('admin', 'users');

  await runMigration();
  const afterFirst = await AppDataSource.query(
    `SELECT role_id, resource, can_read, can_create, can_update, can_delete
       FROM role_permissions WHERE resource = 'roles' ORDER BY role_id`,
  );

  await runMigration();
  const afterSecond = await AppDataSource.query(
    `SELECT role_id, resource, can_read, can_create, can_update, can_delete
       FROM role_permissions WHERE resource = 'roles' ORDER BY role_id`,
  );

  assert.deepEqual(afterSecond, afterFirst, 'la segunda ejecución no debe cambiar nada');
  assert.equal((await permRow('admin', 'roles')).can_read, true);
  assert.equal((await permRow('admin', 'roles')).can_create, false);
  assert.equal((await permRow('admin', 'roles')).can_update, false);
  assert.equal((await permRow('admin', 'roles')).can_delete, false);
  assert.equal((await permRow('rector', 'roles')).can_read, true);
  assert.equal((await permRow('rector', 'roles')).can_create, false);
  assert.equal((await permRow('rector', 'roles')).can_update, false);
  assert.equal((await permRow('rector', 'roles')).can_delete, false);

  const customPerms = await permSnapshot(custom.id);
  assert.equal(customPerms[0].can_read, false, 'can_read no se toca');
  assert.equal(customPerms[0].can_create, false);
  assert.equal(customPerms[0].can_update, false);
  assert.equal(customPerms[0].can_delete, false);

  assert.deepEqual(await permRow('superadmin', 'roles'), superadminBefore, 'superadmin queda intacto');
  assert.deepEqual(await permRow('admin', 'users'), adminUsersBefore, 'otros recursos no se tocan');
});

test('writing roles or permissions responds 403 to non-superadmin actors', async () => {
  const target = await createTestRole(uniqueName('target'));
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'roles', TRUE, FALSE, FALSE, FALSE)`,
    [target.id],
  );

  const granted = await createTestRole(uniqueName('granted'));
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'roles', TRUE, TRUE, TRUE, TRUE)`,
    [granted.id],
  );

  const actors = [
    { label: 'admin', user: await newUser({ roleName: 'admin', institutionId }) },
    { label: 'rector', user: await newUser({ roleName: 'rector', institutionId }) },
    { label: 'rol con escritura concedida sobre roles', user: await newUser({ roleName: granted.name, institutionId }) },
  ];

  for (const actor of actors) {
    for (const call of WRITE_CALLS) {
      const roleBefore = await roleSnapshot(target.id);
      const permsBefore = await permSnapshot(target.id);
      const countBefore = await countTestRoles();

      const res = await request(call.method, writeCallUrl(call.path, target.id), {
        token: actor.user.token,
        body: writeCallBody(call.label),
      });

      assert.equal(res.status, 403, `${actor.label} ${call.method} ${call.path}`);
      assert.equal(res.body?.error, FORBIDDEN);
      assert.deepEqual(await roleSnapshot(target.id), roleBefore, `${actor.label} ${call.label} no cambia el rol`);
      assert.deepEqual(await permSnapshot(target.id), permsBefore, `${actor.label} ${call.label} no cambia permisos`);
      assert.equal(await countTestRoles(), countBefore, `${actor.label} ${call.label} no crea roles`);
    }
  }
});

test('a non-existent role id responds 403 instead of 404 for a non-superadmin actor', async () => {
  const admin = await newUser({ roleName: 'admin', institutionId });
  const res = await request('PUT', '/api/roles/999999', {
    token: admin.token,
    body: { name: uniqueName('renamed') },
  });

  assert.equal(res.status, 403);
  assert.equal(res.body?.error, FORBIDDEN);
});

test('role write endpoints respond 401 without a token', async () => {
  const res = await request('POST', '/api/roles', { body: { name: uniqueName('created') } });
  assert.equal(res.status, 401);
});

test('the superadmin role cannot be renamed, deactivated or deleted', async () => {
  const superadmin = await newUser({ roleName: 'superadmin', institutionId: null });
  const [sa] = await AppDataSource.query(
    `SELECT id, name, description, is_active, deleted_at FROM roles WHERE name = 'superadmin' AND deleted_at IS NULL`,
  );
  const originalDescription = sa.description;

  try {
    const refused = [
      { label: 'rename', body: { name: 'superadministrador' } },
      { label: 'deactivate', body: { isActive: false } },
      { label: 'rename with different case', body: { name: 'SuperAdministrador' } },
    ];

    for (const call of refused) {
      const before = await roleSnapshot(sa.id);
      const res = await request('PUT', `/api/roles/${sa.id}`, { token: superadmin.token, body: call.body });
      assert.equal(res.status, 409, call.label);
      assert.equal(res.body?.error, PROTECTED, call.label);
      assert.deepEqual(await roleSnapshot(sa.id), before, call.label);
    }

    for (const name of ['Superadmin', ' superadmin ']) {
      const res = await request('PUT', `/api/roles/${sa.id}`, { token: superadmin.token, body: { name, description: 'x' } });
      assert.equal(res.status, 200, `${JSON.stringify(name)} normalizes to superadmin: not a rename`);
      assert.equal((await roleSnapshot(sa.id)).name, 'superadmin', JSON.stringify(name));
    }

    const beforeDelete = await roleSnapshot(sa.id);
    const del = await request('DELETE', `/api/roles/${sa.id}`, { token: superadmin.token });
    assert.equal(del.status, 409);
    assert.equal(del.body?.error, PROTECTED);
    assert.deepEqual(await roleSnapshot(sa.id), beforeDelete);
  } finally {
    await AppDataSource.query(`UPDATE roles SET description = $1 WHERE id = $2`, [originalDescription, sa.id]);
  }
});

test('a non-superadmin actor gets 403 instead of 409 on the superadmin role', async () => {
  const admin = await newUser({ roleName: 'admin', institutionId });
  const [sa] = await AppDataSource.query(
    `SELECT id FROM roles WHERE name = 'superadmin' AND deleted_at IS NULL`,
  );
  assert.ok(sa, 'the seeded superadmin role must exist');
  assert.equal(typeof sa.id, 'number');

  const calls = [
    { label: 'update', method: 'PUT', body: { name: 'superadministrador' } },
    { label: 'deactivate', method: 'PUT', body: { isActive: false } },
    { label: 'delete', method: 'DELETE', body: undefined },
  ];

  for (const call of calls) {
    const before = await roleSnapshot(sa.id);
    assert.equal(before.name, 'superadmin', call.label);
    const res = await request(call.method, `/api/roles/${sa.id}`, {
      token: admin.token,
      body: call.body,
    });

    assert.equal(res.status, 403, call.label);
    assert.deepEqual(res.body, { error: FORBIDDEN }, call.label);
    assert.deepEqual(await roleSnapshot(sa.id), before, call.label);
  }
});

test('superadmin can update the superadmin role description without touching name or is_active', async () => {
  const superadmin = await newUser({ roleName: 'superadmin', institutionId: null });
  const [sa] = await AppDataSource.query(
    `SELECT id, name, description, is_active, deleted_at FROM roles WHERE name = 'superadmin' AND deleted_at IS NULL`,
  );
  const originalDescription = sa.description;

  try {
    const res = await request('PUT', `/api/roles/${sa.id}`, {
      token: superadmin.token,
      body: { description: 'descripción actualizada por el test' },
    });
    assert.equal(res.status, 200);
    const after = await roleSnapshot(sa.id);
    assert.equal(after.description, 'descripción actualizada por el test');
    assert.equal(after.name, 'superadmin');
    assert.equal(after.is_active, true);

    const same = await request('PUT', `/api/roles/${sa.id}`, {
      token: superadmin.token,
      body: { name: 'superadmin', description: 'otra descripción', isActive: true },
    });
    assert.equal(same.status, 200);
    const afterSame = await roleSnapshot(sa.id);
    assert.equal(afterSame.name, 'superadmin');
    assert.equal(afterSame.is_active, true);
    assert.equal(afterSame.description, 'otra descripción');
  } finally {
    await AppDataSource.query(`UPDATE roles SET description = $1 WHERE id = $2`, [originalDescription, sa.id]);
  }
});

test('superadmin can rewrite the permissions of the superadmin role', async () => {
  const superadmin = await newUser({ roleName: 'superadmin', institutionId: null });
  const [sa] = await AppDataSource.query(
    `SELECT id FROM roles WHERE name = 'superadmin' AND deleted_at IS NULL`,
  );

  const current = await request('GET', `/api/roles/permissions/${sa.id}`, { token: superadmin.token });
  assert.equal(current.status, 200);
  const payload = (current.body as Array<Record<string, unknown>>).map((p) => ({
    resource: p.resource,
    canRead: p.canRead,
    canCreate: p.canCreate,
    canUpdate: p.canUpdate,
    canDelete: p.canDelete,
  }));
  const before = await permSnapshot(sa.id);

  const res = await request('PUT', `/api/roles/permissions/${sa.id}`, { token: superadmin.token, body: payload });
  assert.equal(res.status, 200);
  assert.deepEqual(await permSnapshot(sa.id), before);
});

test('the name superadmin is reserved for no other role', async () => {
  const superadmin = await newUser({ roleName: 'superadmin', institutionId: null });

  const reserved = [
    { label: 'create exact', body: { name: 'superadmin' } },
    { label: 'create uppercase', body: { name: 'SUPERADMIN' } },
    { label: 'create padded', body: { name: ' superadmin ' } },
  ];

  for (const call of reserved) {
    const countBefore = await countTestRoles();
    const res = await request('POST', '/api/roles', { token: superadmin.token, body: call.body });
    assert.equal(res.status, 409, call.label);
    assert.equal(res.body?.error, RESERVED, call.label);
    assert.equal(await countTestRoles(), countBefore, call.label);
  }

  const target = await createTestRole(uniqueName('rename_target'));
  for (const name of ['superadmin', 'SuperAdmin']) {
    const before = await roleSnapshot(target.id);
    const res = await request('PUT', `/api/roles/${target.id}`, { token: superadmin.token, body: { name } });
    assert.equal(res.status, 409, name);
    assert.equal(res.body?.error, RESERVED, name);
    assert.deepEqual(await roleSnapshot(target.id), before, name);
  }
});

test('a name that only contains superadmin is accepted', async () => {
  const superadmin = await newUser({ roleName: 'superadmin', institutionId: null });

  const created = await request('POST', '/api/roles', {
    token: superadmin.token,
    body: { name: uniqueName('superadmin') },
  });
  assert.equal(created.status, 201);

  const target = await createTestRole(uniqueName('supervisor_target'));
  const renamed = await request('PUT', `/api/roles/${target.id}`, {
    token: superadmin.token,
    body: { name: uniqueName('supervisor') },
  });
  assert.equal(renamed.status, 200);
});

test('superadmin keeps full role management', async () => {
  const superadmin = await newUser({ roleName: 'superadmin', institutionId: null });

  const created = await request('POST', '/api/roles', {
    token: superadmin.token,
    body: { name: uniqueName('managed'), description: 'managed' },
  });
  assert.equal(created.status, 201);
  const roleId = (created.body as { id: number }).id;

  const updated = await request('PUT', `/api/roles/${roleId}`, {
    token: superadmin.token,
    body: { description: 'managed again' },
  });
  assert.equal(updated.status, 200);

  const perms = await request('PUT', `/api/roles/permissions/${roleId}`, {
    token: superadmin.token,
    body: [{ resource: 'students', canRead: true, canCreate: false, canUpdate: false, canDelete: false }],
  });
  assert.equal(perms.status, 200);
  const upserted = perms.body as Array<{ resource: string; canRead: boolean }>;
  assert.equal(upserted.find((p) => p.resource === 'students')?.canRead, true);

  const deleted = await request('DELETE', `/api/roles/${roleId}`, { token: superadmin.token });
  assert.equal(deleted.status, 204);
  const [row] = await AppDataSource.query(`SELECT deleted_at, is_active FROM roles WHERE id = $1`, [roleId]);
  assert.notEqual(row.deleted_at, null);
  assert.equal(row.is_active, false);
});

test('reading roles and permissions stays open after the migration', async () => {
  const actors = ['admin', 'rector', 'teacher', 'readonly'];
  for (const roleName of actors) {
    const user = await newUser({ roleName, institutionId });
    const roles = await request('GET', '/api/roles', { token: user.token });
    assert.equal(roles.status, 200, roleName);

    const perms = await request('GET', '/api/roles/permissions/1', { token: user.token });
    assert.equal(perms.status, 200, roleName);
  }

  const noPerms = await createTestRole(uniqueName('noperms'));
  const user = await newUser({ roleName: noPerms.name, institutionId });
  const res = await request('GET', '/api/roles', { token: user.token });
  assert.equal(res.status, 403);
});

test('admin still assigns existing roles to users', async () => {
  const admin = await newUser({ roleName: 'admin', institutionId });
  const [teacherRole] = await AppDataSource.query(`SELECT id FROM roles WHERE name = 'teacher'`);
  const [readonlyRole] = await AppDataSource.query(`SELECT id FROM roles WHERE name = 'readonly'`);
  const [superadminRole] = await AppDataSource.query(`SELECT id FROM roles WHERE name = 'superadmin'`);

  const username = uniqueName('assigned');
  const created = await request('POST', '/api/users', {
    token: admin.token,
    body: { username, password: 'TestPass123!', fullName: 'Assigned User', email: 'ana@correo.test', roleId: teacherRole.id },
  });
  assert.equal(created.status, 201);

  const changed = await request('PUT', `/api/users/${(created.body as { id: number }).id}`, {
    token: admin.token,
    body: { roleId: readonlyRole.id, email: 'ana@correo.test' },
  });
  assert.equal(changed.status, 200);

  const refused = await request('PUT', `/api/users/${(created.body as { id: number }).id}`, {
    token: admin.token,
    body: { roleId: superadminRole.id, email: 'ana@correo.test' },
  });
  assert.equal(refused.status, 403);
});

test('role names are stored trimmed and lowercase', async () => {
  const superadmin = await newUser({ roleName: 'superadmin', institutionId: null });
  const base = uniqueName('coordinador');

  const created = await request('POST', '/api/roles', {
    token: superadmin.token,
    body: { name: `  ${base.replace(TEST_PREFIX, 'TestRolesWrite_').replace('coordinador', 'Coordinador')}  ` },
  });
  assert.equal(created.status, 201);
  const createdId = (created.body as { id: number }).id;
  assert.equal((await roleSnapshot(createdId)).name, base);

  const target = await createTestRole(uniqueName('docente_target'));
  const renamedTo = uniqueName('docente_x');
  const renamed = await request('PUT', `/api/roles/${target.id}`, {
    token: superadmin.token,
    body: { name: renamedTo.toUpperCase() },
  });
  assert.equal(renamed.status, 200);
  assert.equal((await roleSnapshot(target.id)).name, renamedTo);

  for (const name of ['', '   ']) {
    const countBefore = await countTestRoles();
    const res = await request('POST', '/api/roles', { token: superadmin.token, body: { name } });
    assert.equal(res.status, 400, JSON.stringify(name));
    assert.equal(await countTestRoles(), countBefore, JSON.stringify(name));

    const before = await roleSnapshot(target.id);
    const upd = await request('PUT', `/api/roles/${target.id}`, { token: superadmin.token, body: { name } });
    assert.equal(upd.status, 400, JSON.stringify(name));
    assert.deepEqual(await roleSnapshot(target.id), before, JSON.stringify(name));
  }
});

test('a name that collides with an existing role after normalization is refused', async () => {
  const superadmin = await newUser({ roleName: 'superadmin', institutionId: null });
  const existing = await createTestRole(uniqueName('collide'));

  const countBefore = await countTestRoles();
  const res = await request('POST', '/api/roles', {
    token: superadmin.token,
    body: { name: `  ${existing.name.toUpperCase()} ` },
  });
  assert.equal(res.status, 409);
  assert.equal(await countTestRoles(), countBefore, 'no duplicate row is created');

  const other = await createTestRole(uniqueName('collide_other'));
  const before = await roleSnapshot(other.id);
  const upd = await request('PUT', `/api/roles/${other.id}`, {
    token: superadmin.token,
    body: { name: existing.name.toUpperCase() },
  });
  assert.equal(upd.status, 409);
  assert.deepEqual(await roleSnapshot(other.id), before);
});

test('the migration normalizes existing role names and skips collisions', async () => {
  const clean = uniqueName('legacy');
  const legacy = await createTestRole(`  ${clean.toUpperCase()} `);

  const taken = await createTestRole(uniqueName('taken'));
  const colliding = await createTestRole(` ${taken.name.toUpperCase()}`);

  // Two rows, neither normalized, that would both normalize to the same new name.
  const twinBase = uniqueName('twin');
  const twinUpper = await createTestRole(twinBase.toUpperCase());
  const twinPadded = await createTestRole(` ${twinBase}`);

  await runMigration();
  assert.equal((await roleSnapshot(legacy.id)).name, clean, 'normalized');
  assert.equal((await roleSnapshot(colliding.id)).name, ` ${taken.name.toUpperCase()}`, 'collision left intact');
  assert.equal((await roleSnapshot(taken.id)).name, taken.name);
  assert.equal((await roleSnapshot(twinUpper.id)).name, twinBase.toUpperCase(), 'pending twin left intact');
  assert.equal((await roleSnapshot(twinPadded.id)).name, ` ${twinBase}`, 'pending twin left intact');
  const twinNormalized = await AppDataSource.query(`SELECT count(*)::int AS n FROM roles WHERE name = $1`, [twinBase]);
  assert.equal(twinNormalized[0].n, 0, 'no row takes the twin name');

  const snapshot = await AppDataSource.query(`SELECT id, name FROM roles ORDER BY id`);
  await runMigration();
  assert.deepEqual(await AppDataSource.query(`SELECT id, name FROM roles ORDER BY id`), snapshot, 'idempotent');
});
