import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import citationReasonRouter from '../src/controllers/citation-reason.controller';
import withdrawalReasonRouter from '../src/controllers/withdrawal-reason.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { Institution } from '../src/entities/Institution';
import { Role } from '../src/entities/Role';
import { RolePermission } from '../src/entities/RolePermission';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_rbv_inst_';
const TEST_ROLE_PREFIX = '__test_rbv_role_';
const TEST_USER_PREFIX = 'testuser_rbv_';

const NAME_REQUIRED = 'El nombre del motivo no puede estar vacío';
const NAME_TOO_LONG = 'El nombre no puede superar 150 caracteres';
const DESCRIPTION_TEXT = 'La descripción debe ser texto';
const SEVERITY_INVALID = 'severity debe ser uno de: low, medium, high';
const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid}_${Date.now()}_${counter}`;
}

async function cleanup(): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events
        WHERE entity_type = 'user'
          AND (institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)
               OR actor_username LIKE $2
               OR entity_id IN (SELECT id FROM users WHERE username LIKE $2))`,
      [`${TEST_INST_PREFIX}%`, `${TEST_USER_PREFIX}%`],
    );
  });
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(`DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(
    `DELETE FROM citation_reasons WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
  );
  await AppDataSource.query(
    `DELETE FROM withdrawal_reasons WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [`${TEST_INST_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, [`${TEST_INST_PREFIX}%`]);
}

async function createFixture(): Promise<{ institutionId: number; token: string }> {
  const instRepo = AppDataSource.getRepository(Institution);
  const inst = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX),
    isActive: true,
    primaryColor: null,
    secondaryColor: null,
    logoUrl: null,
  }));

  const roleRepo = AppDataSource.getRepository(Role);
  const role = await roleRepo.save(roleRepo.create({
    name: uniqueName(TEST_ROLE_PREFIX),
    description: null,
    isActive: true,
    deletedAt: null,
  }));

  const permRepo = AppDataSource.getRepository(RolePermission);
  for (const resource of ['withdrawal-reasons', 'citation-reasons']) {
    await permRepo.save(permRepo.create({
      roleId: role.id,
      resource,
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    }));
  }

  const { token } = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: role.name,
    institutionId: inst.id,
  });

  return { institutionId: inst.id, token };
}

async function rowsOf(table: 'withdrawal_reasons' | 'citation_reasons', institutionId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, name, description FROM ${table} WHERE institution_id = $1 ORDER BY id`,
    [institutionId],
  );
}

async function insertReason(
  table: 'withdrawal_reasons' | 'citation_reasons',
  institutionId: number,
  values: { name: string; description?: string | null; severity?: string },
): Promise<any> {
  if (table === 'citation_reasons') {
    const [row] = await AppDataSource.query(
      `INSERT INTO citation_reasons (institution_id, name, severity, description) VALUES ($1, $2, $3, $4) RETURNING id, name`,
      [institutionId, values.name, values.severity ?? 'low', values.description ?? null],
    );
    return row;
  }
  const [row] = await AppDataSource.query(
    `INSERT INTO withdrawal_reasons (institution_id, name, description) VALUES ($1, $2, $3) RETURNING id, name`,
    [institutionId, values.name, values.description ?? null],
  );
  return row;
}

async function request(
  method: string,
  urlPath: string,
  opts: { token: string; institutionId: number; body?: unknown },
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { Authorization: `Bearer ${opts.token}` };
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

before(async () => {
  await AppDataSource.initialize();

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/withdrawal-reasons', withdrawalReasonRouter);
  app.use('/api/citation-reasons', citationReasonRouter);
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

test('a withdrawal reason body that fails validation answers 400 and writes nothing', async (t) => {
  const cases: Array<{
    name: string;
    method: 'POST' | 'PUT';
    body: unknown;
    error: string;
    path: string;
    needsRow: boolean;
  }> = [
    { name: 'an empty object', method: 'POST', body: {}, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'a null name', method: 'POST', body: { name: null }, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'a numeric name', method: 'POST', body: { name: 42 }, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'an empty name', method: 'POST', body: { name: '' }, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'a blank name', method: 'POST', body: { name: '   ' }, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'a name of 151 characters', method: 'POST', body: { name: 'a'.repeat(151) }, error: NAME_TOO_LONG, path: 'name', needsRow: false },
    { name: 'a numeric description', method: 'POST', body: { name: 'X', description: 42 }, error: DESCRIPTION_TEXT, path: 'description', needsRow: false },
    { name: 'no body at all', method: 'POST', body: undefined, error: BODY_NOT_OBJECT, path: '', needsRow: false },
    { name: 'a blank name on update', method: 'PUT', body: { name: '   ' }, error: NAME_REQUIRED, path: 'name', needsRow: true },
    { name: 'a null name on update', method: 'PUT', body: { name: null }, error: NAME_REQUIRED, path: 'name', needsRow: true },
    { name: 'a blank name on update of an unknown id', method: 'PUT', body: { name: '   ' }, error: NAME_REQUIRED, path: 'name', needsRow: false },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const { institutionId, token } = await createFixture();
      const row = c.needsRow ? await insertReason('withdrawal_reasons', institutionId, { name: 'Motivo original', description: 'Original' }) : null;
      const before = await rowsOf('withdrawal_reasons', institutionId);

      const url = c.method === 'POST'
        ? '/api/withdrawal-reasons'
        : `/api/withdrawal-reasons/${c.name.includes('unknown id') ? '999999999' : row.id}`;
      const res = await request(c.method, url, { token, institutionId, body: c.body });

      assert.equal(res.status, 400);
      assert.equal(res.body.error, c.error);
      assert.equal(res.body.issues[0].location, 'body');
      assert.equal(res.body.issues[0].path, c.path);
      assert.deepEqual(await rowsOf('withdrawal_reasons', institutionId), before, 'nothing was written');
    });
  }
});

test('a citation reason body that fails validation answers 400 and writes nothing', async (t) => {
  const cases: Array<{
    name: string;
    method: 'POST' | 'PUT';
    body: unknown;
    error: string;
    path: string;
    issues?: string[];
    needsRow: boolean;
  }> = [
    { name: 'a missing name', method: 'POST', body: { severity: 'low' }, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'a null name', method: 'POST', body: { name: null, severity: 'low' }, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'a numeric name', method: 'POST', body: { name: 42, severity: 'low' }, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'an empty name', method: 'POST', body: { name: '', severity: 'low' }, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'a blank name', method: 'POST', body: { name: '   ', severity: 'low' }, error: NAME_REQUIRED, path: 'name', needsRow: false },
    { name: 'a name of 151 characters', method: 'POST', body: { name: 'a'.repeat(151), severity: 'low' }, error: NAME_TOO_LONG, path: 'name', needsRow: false },
    { name: 'a missing severity', method: 'POST', body: { name: 'X' }, error: SEVERITY_INVALID, path: 'severity', needsRow: false },
    { name: 'an unknown severity', method: 'POST', body: { name: 'X', severity: 'urgent' }, error: SEVERITY_INVALID, path: 'severity', needsRow: false },
    { name: 'a blank name and an unknown severity', method: 'POST', body: { name: '   ', severity: 'urgent' }, error: NAME_REQUIRED, path: 'name', issues: ['name', 'severity'], needsRow: false },
    { name: 'a numeric description', method: 'POST', body: { name: 'X', severity: 'low', description: 42 }, error: DESCRIPTION_TEXT, path: 'description', needsRow: false },
    { name: 'an unknown severity on update', method: 'PUT', body: { severity: 'x' }, error: SEVERITY_INVALID, path: 'severity', needsRow: true },
    { name: 'a null name on update', method: 'PUT', body: { name: null }, error: NAME_REQUIRED, path: 'name', needsRow: true },
  ];

  for (const c of cases) {
    await t.test(c.name, async () => {
      const { institutionId, token } = await createFixture();
      const row = c.needsRow
        ? await insertReason('citation_reasons', institutionId, { name: 'Motivo original', severity: 'low', description: 'Original' })
        : null;
      const before = await rowsOf('citation_reasons', institutionId);

      const url = c.method === 'POST' ? '/api/citation-reasons' : `/api/citation-reasons/${row.id}`;
      const res = await request(c.method, url, { token, institutionId, body: c.body });

      assert.equal(res.status, 400);
      assert.equal(res.body.error, c.error);
      assert.equal(res.body.issues[0].location, 'body');
      assert.equal(res.body.issues[0].path, c.path);
      if (c.issues) assert.deepEqual(res.body.issues.map((i: any) => i.path), c.issues);
      assert.deepEqual(await rowsOf('citation_reasons', institutionId), before, 'nothing was written');
    });
  }
});

test('a valid citation reason body keeps the behavior of the endpoints', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a create trims the name and the description and stores an active row',
      run: async () => {
        const { institutionId, token } = await createFixture();
        const res = await request('POST', '/api/citation-reasons', {
          token,
          institutionId,
          body: { name: '  Llegada tarde  ', severity: 'medium', description: '  x  ' },
        });
        assert.equal(res.status, 201);
        assert.equal(res.body.name, 'Llegada tarde');
        assert.equal(res.body.description, 'x');
        assert.equal(res.body.severity, 'medium');
        assert.equal(res.body.isActive, true);
        assert.equal(res.body.institutionId, institutionId);
      },
    },
    {
      name: 'a missing, null or blank description is stored as null',
      run: async () => {
        const { institutionId, token } = await createFixture();
        for (const body of [
          { name: 'Sin descripción', severity: 'low' },
          { name: 'Descripción nula', severity: 'low', description: null },
          { name: 'Descripción en blanco', severity: 'low', description: '   ' },
        ]) {
          const res = await request('POST', '/api/citation-reasons', { token, institutionId, body });
          assert.equal(res.status, 201, JSON.stringify(body));
          assert.equal(res.body.description, null, JSON.stringify(body));
        }
      },
    },
    {
      name: 'an update changes only the fields sent',
      run: async () => {
        const { institutionId, token } = await createFixture();
        const row = await insertReason('citation_reasons', institutionId, {
          name: 'Motivo original',
          severity: 'low',
          description: 'Descripción original',
        });

        const res = await request('PUT', `/api/citation-reasons/${row.id}`, {
          token,
          institutionId,
          body: { name: '  Motivo nuevo  ' },
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.name, 'Motivo nuevo');
        assert.equal(res.body.severity, 'low');
        assert.equal(res.body.description, 'Descripción original');

        const [stored] = await rowsOf('citation_reasons', institutionId);
        assert.equal(stored.name, 'Motivo nuevo');
        assert.equal(stored.description, 'Descripción original');
      },
    },
    {
      name: 'an update with a null description clears it',
      run: async () => {
        const { institutionId, token } = await createFixture();
        const row = await insertReason('citation_reasons', institutionId, {
          name: 'Motivo original',
          severity: 'low',
          description: 'Descripción original',
        });

        const res = await request('PUT', `/api/citation-reasons/${row.id}`, {
          token,
          institutionId,
          body: { description: null },
        });
        assert.equal(res.status, 200);
        assert.equal(res.body.description, null);
        assert.equal(res.body.name, 'Motivo original');

        const [stored] = await rowsOf('citation_reasons', institutionId);
        assert.equal(stored.description, null);
      },
    },
    {
      name: 'a duplicated name in the institution answers 409',
      run: async () => {
        const { institutionId, token } = await createFixture();
        await insertReason('citation_reasons', institutionId, { name: 'Llegada tarde', severity: 'low' });

        const res = await request('POST', '/api/citation-reasons', {
          token,
          institutionId,
          body: { name: 'Llegada tarde', severity: 'high' },
        });
        assert.equal(res.status, 409);
        assert.equal((await rowsOf('citation_reasons', institutionId)).length, 1);
      },
    },
    {
      name: 'a valid body on an unknown id answers 404',
      run: async () => {
        const { institutionId, token } = await createFixture();

        const res = await request('PUT', '/api/citation-reasons/999999999', {
          token,
          institutionId,
          body: { name: 'Motivo nuevo', severity: 'low' },
        });
        assert.equal(res.status, 404);
        assert.equal(res.body.error, 'Motivo de citación no encontrado');
      },
    },
  ];

  for (const c of cases) await t.test(c.name, c.run);
});
