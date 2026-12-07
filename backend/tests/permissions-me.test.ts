import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import permissionRouter from '../src/controllers/permission.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_PREFIX = 'testpermsme_';
const OWN_RESOURCE = 'audit-events';
const OTHER_RESOURCE = 'testpermsme_only_other';

interface Permission {
  resource: string;
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let institutionId = 0;
let counter = 0;

async function cleanup() {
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

async function createTestRole(suffix: string) {
  const rows = await AppDataSource.query(
    `INSERT INTO roles (name, description) VALUES ($1, $2) RETURNING id, name`,
    [uniqueName(suffix), 'test role'],
  );
  return rows[0] as { id: number; name: string };
}

async function grant(
  roleId: number,
  resource: string,
  flags: { canRead?: boolean; canCreate?: boolean; canUpdate?: boolean; canDelete?: boolean } = {},
) {
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      roleId,
      resource,
      flags.canRead ?? false,
      flags.canCreate ?? false,
      flags.canUpdate ?? false,
      flags.canDelete ?? false,
    ],
  );
}

async function newUser(roleName: string, withInstitution = true) {
  return createTestUser({
    roleName,
    username: uniqueName('user'),
    institutionId: withInstitution ? institutionId : null,
  });
}

async function request(method: string, url: string, opts: { token?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  if (institutionId) headers['X-Institution-Id'] = String(institutionId);

  const res = await fetch(`${baseUrl}${url}`, { method, headers });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  await AppDataSource.initialize();
  const [inst] = await AppDataSource.query(`SELECT id FROM institutions ORDER BY id LIMIT 1`);
  assert.ok(inst, 'needs at least one institution in the DB');
  institutionId = inst.id;

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/permissions', permissionRouter);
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

test('a role without roles:read gets its own permissions', async () => {
  const role = await createTestRole('own');
  await grant(role.id, OWN_RESOURCE, { canRead: true });
  await grant(role.id, 'roles', { canRead: false });

  const user = await newUser(role.name);
  const res = await request('GET', '/api/permissions/me', { token: user.token });

  assert.equal(res.status, 200);
  const perms = res.body as Permission[];
  assert.ok(Array.isArray(perms), 'the response is an array');

  const own = perms.find((p) => p.resource === OWN_RESOURCE);
  assert.ok(own, 'the own role permission is returned');
  assert.equal(own.canRead, true);
  assert.equal(own.canCreate, false);
  assert.equal(own.canUpdate, false);
  assert.equal(own.canDelete, false);

  const rolesPerm = perms.find((p) => p.resource === 'roles');
  assert.ok(rolesPerm, 'the roles row of the own role is returned');
  assert.equal(rolesPerm.canRead, false);
});

test('the response carries no id and no roleId', async () => {
  const role = await createTestRole('shape');
  await grant(role.id, OWN_RESOURCE, { canRead: true, canCreate: true, canUpdate: true, canDelete: true });

  const user = await newUser(role.name);
  const res = await request('GET', '/api/permissions/me', { token: user.token });

  assert.equal(res.status, 200);
  const perms = res.body as Permission[];
  assert.ok(perms.length > 0);
  for (const perm of perms) {
    assert.deepEqual(
      Object.keys(perm).sort(),
      ['canCreate', 'canDelete', 'canRead', 'canUpdate', 'resource'],
      `unexpected fields on ${perm.resource}`,
    );
  }
});

test('the permissions come ordered by resource', async () => {
  const role = await createTestRole('ordered');
  await grant(role.id, 'zeta_resource', { canRead: true });
  await grant(role.id, 'alpha_resource', { canRead: true });
  await grant(role.id, 'middle_resource', { canRead: true });

  const user = await newUser(role.name);
  const res = await request('GET', '/api/permissions/me', { token: user.token });

  assert.equal(res.status, 200);
  const resources = (res.body as Permission[]).map((p) => p.resource);
  assert.deepEqual(resources, [...resources].sort());
});

test('the caller only sees the permissions of its own role', async () => {
  const own = await createTestRole('scoped_own');
  const other = await createTestRole('scoped_other');
  await grant(own.id, OWN_RESOURCE, { canRead: true });
  await grant(other.id, OTHER_RESOURCE, { canRead: true });

  const user = await newUser(own.name);
  const res = await request('GET', '/api/permissions/me', { token: user.token });

  assert.equal(res.status, 200);
  const perms = res.body as Permission[];
  assert.ok(perms.some((p) => p.resource === OWN_RESOURCE), 'the own role permission is returned');
  assert.ok(
    !perms.some((p) => p.resource === OTHER_RESOURCE),
    "another role's permission is not exposed",
  );
});

test('a role asked for in the query string does not change the answer', async () => {
  const own = await createTestRole('queried_own');
  const other = await createTestRole('queried_other');
  await grant(own.id, OWN_RESOURCE, { canRead: true });
  await grant(other.id, OTHER_RESOURCE, { canRead: true });

  const user = await newUser(own.name);
  const res = await request('GET', `/api/permissions/me?roleId=${other.id}`, { token: user.token });

  assert.equal(res.status, 200);
  const perms = res.body as Permission[];
  assert.ok(perms.some((p) => p.resource === OWN_RESOURCE), 'the own role permission is returned');
  assert.ok(
    !perms.some((p) => p.resource === OTHER_RESOURCE),
    "the role asked for in the query string is not answered",
  );
});

test('superadmin gets every known resource with all flags on', async () => {
  const other = await createTestRole('bypass_other');
  await grant(other.id, OTHER_RESOURCE, { canRead: false, canCreate: false, canUpdate: false, canDelete: false });

  const superadmin = await newUser('superadmin', false);
  const res = await request('GET', '/api/permissions/me', { token: superadmin.token });

  assert.equal(res.status, 200);
  const perms = res.body as Permission[];
  assert.ok(perms.length > 0, 'the superadmin gets the known resources');

  for (const perm of perms) {
    assert.equal(perm.canRead, true, perm.resource);
    assert.equal(perm.canCreate, true, perm.resource);
    assert.equal(perm.canUpdate, true, perm.resource);
    assert.equal(perm.canDelete, true, perm.resource);
  }

  const otherPerm = perms.find((p) => p.resource === OTHER_RESOURCE);
  assert.ok(otherPerm, 'a resource only another role has is still known');
  assert.equal(otherPerm.canRead, true, 'the flags are not copied from the other role');
});

test('a role with no granted permissions gets an empty list', async () => {
  const role = await createTestRole('empty');

  const user = await newUser(role.name);
  const res = await request('GET', '/api/permissions/me', { token: user.token });

  assert.equal(res.status, 200);
  assert.deepEqual(res.body, []);
});

test('the endpoint requires a valid token', async () => {
  const missing = await request('GET', '/api/permissions/me');
  assert.equal(missing.status, 401);

  const invalid = await request('GET', '/api/permissions/me', { token: 'not-a-valid-token' });
  assert.equal(invalid.status, 401);
});
