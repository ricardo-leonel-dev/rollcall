import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { Writable } from 'node:stream';
import { createLogger } from '../src/logger';

interface LogRecord {
  [key: string]: any;
}

function capturingLogger(): { records: LogRecord[]; log: ReturnType<typeof createLogger> } {
  const records: LogRecord[] = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of chunk.toString().split('\n')) {
        if (line.trim() !== '') records.push(JSON.parse(line) as LogRecord);
      }
      callback();
    },
  });
  return { records, log: createLogger(destination) };
}

test('censors passwords, tokens and the Authorization header', () => {
  const { records, log } = capturingLogger();

  log.info({
    password: 'plain-password',
    token: 'plain-token',
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    user: { passwordHash: 'hash', currentPassword: 'current', newPassword: 'next', name: 'Ana' },
    headers: { authorization: 'Bearer bearer-secret', cookie: 'session=cookie-secret', 'content-type': 'application/json' },
    res: { headers: { 'set-cookie': 'session=cookie-secret' } },
  }, 'credenciales');

  const record = records[0];
  assert.equal(record.password, '[REDACTED]');
  assert.equal(record.token, '[REDACTED]');
  assert.equal(record.accessToken, '[REDACTED]');
  assert.equal(record.refreshToken, '[REDACTED]');
  assert.equal(record.user.passwordHash, '[REDACTED]');
  assert.equal(record.user.currentPassword, '[REDACTED]');
  assert.equal(record.user.newPassword, '[REDACTED]');
  assert.equal(record.headers.authorization, '[REDACTED]');
  assert.equal(record.headers.cookie, '[REDACTED]');
  assert.equal(record.res.headers['set-cookie'], '[REDACTED]');
  assert.ok(!JSON.stringify(record).includes('plain-password'));
  assert.ok(!JSON.stringify(record).includes('bearer-secret'));
  assert.ok(!JSON.stringify(record).includes('cookie-secret'));
});

test('keeps the fields that are not sensitive', () => {
  const { records, log } = capturingLogger();

  log.info({ user: { name: 'Ana', password: 'plain-password' }, headers: { 'content-type': 'application/json' } }, 'credenciales');

  const record = records[0];
  assert.equal(record.user.name, 'Ana');
  assert.equal(record.headers['content-type'], 'application/json');
  assert.equal(record.msg, 'credenciales');
  assert.equal(typeof record.time, 'number');
});

function logOnce(nodeEnv: string): Promise<string> {
  const modulePath = path.join(__dirname, '..', 'src', 'logger.js');
  const script = `require(${JSON.stringify(modulePath)}).logger.info({ marker: 'value' }, 'structured line');`;
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['-e', script],
      { env: { ...process.env, NODE_ENV: nodeEnv, NODE_PATH: process.env.NODE_PATH ?? path.resolve(process.cwd(), 'node_modules') } },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}

test('writes JSON in production and a readable line in development', async () => {
  const production = (await logOnce('production')).trim();
  const parsed = JSON.parse(production) as LogRecord;
  assert.equal(parsed.msg, 'structured line');
  assert.equal(parsed.marker, 'value');

  const development = (await logOnce('development')).trim();
  assert.ok(development.includes('structured line'));
  assert.throws(() => JSON.parse(development));
});
