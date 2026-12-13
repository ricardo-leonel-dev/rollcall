import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { Server } from 'node:http';
import { Writable } from 'node:stream';
import express from 'express';
import { createLogger } from '../src/logger';
import { requestLogger } from '../src/middleware/request-logger.middleware';

interface LogRecord {
  level: number;
  msg?: string;
  requestId?: string;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
  req?: { headers?: Record<string, string> };
  [key: string]: unknown;
}

const records: LogRecord[] = [];
const destination = new Writable({
  write(chunk, _encoding, callback) {
    for (const line of chunk.toString().split('\n')) {
      if (line.trim() !== '') records.push(JSON.parse(line) as LogRecord);
    }
    callback();
  },
});

let server: Server;
let baseUrl = '';

before(async () => {
  const app = express();
  app.use(requestLogger(createLogger(destination)));
  app.get('/ok', (_req, res) => {
    res.status(200).json({ ok: true });
  });
  app.get('/boom', (_req, res) => {
    res.status(500).json({ error: 'falló' });
  });
  const router = express.Router();
  router.get('/:id', (_req, res) => {
    res.status(200).json({ ok: true });
  });
  app.use('/api/absences', router);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function recordAfter(index: number): Promise<LogRecord> {
  const deadline = Date.now() + 3000;
  while (records.length <= index && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(records.length > index, `no log record was written for the request (got ${records.length})`);
  return records[index];
}

test('logs the id, method, path, status and duration of a request', async () => {
  const index = records.length;
  const response = await fetch(`${baseUrl}/ok?page=2`);
  await response.arrayBuffer();
  const record = await recordAfter(index);

  assert.equal(record.method, 'GET');
  assert.equal(record.path, '/ok');
  assert.equal(record.status, 200);
  assert.equal(typeof record.durationMs, 'number');
  assert.ok((record.durationMs as number) >= 0);
  assert.equal(typeof record.requestId, 'string');
  assert.ok((record.requestId as string).length > 0);
  assert.equal(response.headers.get('x-request-id'), record.requestId);
});

test('answers with the request id the client sent', async () => {
  const index = records.length;
  const response = await fetch(`${baseUrl}/ok`, { headers: { 'X-Request-Id': 'client-generated-id' } });
  await response.arrayBuffer();
  const record = await recordAfter(index);

  assert.equal(record.requestId, 'client-generated-id');
  assert.equal(response.headers.get('x-request-id'), 'client-generated-id');
});

test('logs a failed request with its status', async () => {
  const index = records.length;
  const response = await fetch(`${baseUrl}/boom`);
  await response.arrayBuffer();
  const record = await recordAfter(index);

  assert.equal(record.status, 500);
  assert.equal(record.path, '/boom');
  assert.equal(record.method, 'GET');
  assert.equal(typeof record.durationMs, 'number');
  assert.equal(record.level, 50);
});

test('logs the full route of a request answered inside a mounted router', async () => {
  const index = records.length;
  const response = await fetch(`${baseUrl}/api/absences/5?page=2`);
  await response.arrayBuffer();
  const record = await recordAfter(index);

  assert.equal(record.path, '/api/absences/5');
  assert.equal(record.status, 200);
});

test('redacts the Authorization header of the logged request', async () => {
  const index = records.length;
  const response = await fetch(`${baseUrl}/ok`, {
    headers: { Authorization: 'Bearer super-secret-token', Cookie: 'session=super-secret-cookie' },
  });
  await response.arrayBuffer();
  const record = await recordAfter(index);

  assert.equal(record.req?.headers?.authorization, '[REDACTED]');
  assert.equal(record.req?.headers?.cookie, '[REDACTED]');
  assert.ok(!JSON.stringify(record).includes('super-secret'));
});
