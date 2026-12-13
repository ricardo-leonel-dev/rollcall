import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { z } from 'zod';
import { validate } from '../src/middleware/validate.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';

const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
const NAME_REQUIRED = 'El nombre es obligatorio';
const KIND_REQUIRED = 'El tipo es obligatorio';
const ID_NUMBER = 'El id debe ser numérico';

const bodySchema = z.object(
  {
    name: z.string({ error: NAME_REQUIRED }).trim().min(1, { error: NAME_REQUIRED }),
    kind: z.string({ error: KIND_REQUIRED }),
    items: z.array(z.object({ id: z.number({ error: ID_NUMBER }) })).optional(),
  },
  { error: BODY_NOT_OBJECT },
);
const querySchema = z.object({ page: z.coerce.number() });
const paramsSchema = z.object({ id: z.coerce.number().int() });

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let calls = 0;

function echo(req: express.Request, res: express.Response): void {
  calls += 1;
  res.json({ body: req.body, query: req.query, params: req.params });
}

async function call(
  method: string,
  urlPath: string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  const app = express();
  app.use(express.json());
  app.post('/body', validate({ body: bodySchema }), echo);
  app.get('/query', validate({ query: querySchema }), echo);
  app.get('/params/:id', validate({ params: paramsSchema }), echo);
  app.post('/all/:id', validate({ params: paramsSchema, query: querySchema, body: bodySchema }), echo);
  app.post('/body-only/:id', validate({ body: bodySchema }), echo);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

beforeEach(() => {
  calls = 0;
});

test('a declared part is parsed before the handler, and an invalid one never reaches it', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'a valid body reaches the handler parsed, with its transforms applied',
      run: async () => {
        const res = await call('POST', '/body', { name: '  Motivo  ', kind: 'alta' });
        assert.equal(res.status, 200);
        assert.equal(calls, 1);
        assert.equal(res.body.body.name, 'Motivo');
      },
    },
    {
      name: 'the keys the schema does not declare are absent from the body the handler reads',
      run: async () => {
        const res = await call('POST', '/body', { name: 'Motivo', kind: 'alta', extra: 'sobra', institutionId: 99 });
        assert.equal(res.status, 200);
        assert.equal(calls, 1);
        assert.deepEqual(res.body.body, { name: 'Motivo', kind: 'alta' });
      },
    },
    {
      name: 'an invalid body answers 400 and the handler does not run',
      run: async () => {
        const res = await call('POST', '/body', { name: '', kind: 'alta' });
        assert.equal(res.status, 400);
        assert.equal(calls, 0);
      },
    },
    {
      name: 'a declared query reaches the handler parsed',
      run: async () => {
        const res = await call('GET', '/query?page=2');
        assert.equal(res.status, 200);
        assert.equal(calls, 1);
        assert.equal(res.body.query.page, 2);
      },
    },
    {
      name: 'declared params reach the handler parsed',
      run: async () => {
        const res = await call('GET', '/params/7');
        assert.equal(res.status, 200);
        assert.equal(calls, 1);
        assert.equal(res.body.params.id, 7);
      },
    },
    {
      name: 'invalid params and an invalid body are both reported, params first',
      run: async () => {
        const res = await call('POST', '/all/no-es-un-id?page=2', { name: '', kind: 'alta' });
        assert.equal(res.status, 400);
        assert.equal(calls, 0);
        assert.deepEqual(res.body.issues.map((i: any) => i.location), ['params', 'body']);
      },
    },
    {
      name: 'a part that validate() does not declare is left untouched and never validated',
      run: async () => {
        const res = await call('POST', '/body-only/no-es-un-id?page=dos', { name: 'Motivo', kind: 'alta' });
        assert.equal(res.status, 200);
        assert.equal(calls, 1);
        assert.equal(res.body.params.id, 'no-es-un-id');
        assert.equal(res.body.query.page, 'dos');
      },
    },
  ];

  for (const c of cases) await t.test(c.name, c.run);
});

test('a request that fails validation answers 400 with { error, issues }', async (t) => {
  const cases: Array<{ name: string; run: () => Promise<void> }> = [
    {
      name: 'one invalid field yields one issue, and error is that message',
      run: async () => {
        const res = await call('POST', '/body', { name: '', kind: 'alta' });
        assert.equal(res.status, 400);
        assert.deepEqual(res.body.issues, [{ location: 'body', path: 'name', message: NAME_REQUIRED }]);
        assert.equal(res.body.error, NAME_REQUIRED);
      },
    },
    {
      name: 'several invalid fields yield one issue each, in schema order, and error is the first',
      run: async () => {
        const res = await call('POST', '/body', { name: '', kind: 42 });
        assert.equal(res.status, 400);
        assert.deepEqual(res.body.issues.map((i: any) => i.path), ['name', 'kind']);
        assert.equal(res.body.error, NAME_REQUIRED);
      },
    },
    {
      name: 'a nested field reports the path joined with dots',
      run: async () => {
        const res = await call('POST', '/body', { name: 'Motivo', kind: 'alta', items: [{ id: 'x' }] });
        assert.equal(res.status, 400);
        assert.equal(res.body.issues[0].path, 'items.0.id');
        assert.equal(res.body.issues[0].message, ID_NUMBER);
      },
    },
    {
      name: 'a body that is not an object yields a single issue with an empty path',
      run: async () => {
        const res = await call('POST', '/body');
        assert.equal(res.status, 400);
        assert.deepEqual(res.body.issues, [{ location: 'body', path: '', message: BODY_NOT_OBJECT }]);
        assert.equal(res.body.error, BODY_NOT_OBJECT);
      },
    },
    {
      name: 'every issue names its location as params, query or body',
      run: async () => {
        const res = await call('POST', '/all/no-es-un-id?page=2', { name: '', kind: 'alta' });
        assert.equal(res.status, 400);
        assert.ok(res.body.issues.length > 0);
        for (const issue of res.body.issues) {
          assert.ok(['params', 'query', 'body'].includes(issue.location), `location ${issue.location}`);
        }
      },
    },
    {
      name: 'error is a non-empty string the client can show',
      run: async () => {
        const res = await call('POST', '/body', { name: '', kind: 'alta' });
        assert.equal(res.status, 400);
        assert.equal(typeof res.body.error, 'string');
        assert.ok(res.body.error.length > 0);
      },
    },
  ];

  for (const c of cases) await t.test(c.name, c.run);
});
