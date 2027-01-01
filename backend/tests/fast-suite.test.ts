import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcrypt';
import dotenv from 'dotenv';
dotenv.config();

// pg ships no types and @types/pg is not a dependency of this project.
const { Client } = require('pg');

const SCRIPT = path.join(process.cwd(), 'tests', 'fast-suite.js');
const FAILING_FILE = path.join('tests', 'fixtures', 'failing.test.ts');
const SLOW_FILE = path.join('tests', 'fixtures', 'slow.test.ts');
const NO_TESTS_FILE = path.join('tests', 'fixtures', 'no-tests.test.ts');
const EXITS_EARLY_FILE = path.join('tests', 'fixtures', 'exits-early.test.ts');

// The script administers from the postgres database, like its own admin
// connection: the database of DATABASE_URL may be one of its throwaway copies.
function adminUrl(database = 'postgres'): string {
  const configured = process.env.DATABASE_URL;
  if (!configured) throw new Error('DATABASE_URL is not set');
  const url = new URL(configured);
  url.pathname = `/${database}`;
  return url.toString();
}

async function withAdmin<T>(run: (client: any) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: adminUrl() });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function temporaryDatabases(): Promise<string[]> {
  return withAdmin(async (client) => {
    const { rows } = await client.query(`SELECT datname FROM pg_database WHERE datname LIKE 'fastsuite_%' ORDER BY datname`);
    return rows.map((row: { datname: string }) => row.datname);
  });
}

async function existing(names: string[]): Promise<string[]> {
  if (!names.length) return [];
  return withAdmin(async (client) => {
    const { rows } = await client.query('SELECT datname FROM pg_database WHERE datname = ANY($1)', [names]);
    return rows.map((row: { datname: string }) => row.datname);
  });
}

async function removeDatabases(names: string[]): Promise<void> {
  await withAdmin(async (client) => {
    for (const name of names) await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  });
}

interface Run {
  child: ReturnType<typeof spawn>;
  stdout: () => string;
  stderr: () => string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

function startScript(files: string[], env: Record<string, string> = {}): Run {
  const child = spawn(process.execPath, [SCRIPT, ...files], { cwd: process.cwd(), env: { ...process.env, ...env } });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
  return { child, stdout: () => stdout, stderr: () => stderr, exited };
}

// The names the run prints before it builds anything: its template and copies.
function databasesOf(output: string): string[] {
  const match = output.match(/^fast suite: \d+ files on \d+ databases \(([^)]*)\)/m);
  return match ? match[1].split(', ') : [];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what: string, condition: () => Promise<boolean>, run: Run): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}\n${run.stdout()}${run.stderr()}`);
}

function releaseFile(): string {
  return path.join(os.tmpdir(), `fast-suite-release-${crypto.randomBytes(6).toString('hex')}`);
}

// Waits for the run to have built its template and its copies, and returns
// their names.
async function waitForDatabases(run: Run): Promise<string[]> {
  let names: string[] = [];
  await waitFor('the databases of the run', async () => {
    names = databasesOf(run.stdout());
    return names.length > 0 && (await existing(names)).length === names.length;
  }, run);
  return names;
}

test('the fast suite refuses a server that is not local', () => {
  const run = spawnSync(process.execPath, [SCRIPT], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: 'postgresql://user:pass@postgres.example.com:5432/attendance' },
  });

  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stderr, /is not local/);
});

test('the fast suite leaves no database behind when a file fails', async () => {
  const before = await temporaryDatabases();

  const run = spawnSync(process.execPath, [SCRIPT, FAILING_FILE], { cwd: process.cwd(), encoding: 'utf8' });

  assert.equal(run.status, 1, `the fast suite must fail on the failing file:\n${run.stdout}${run.stderr}`);
  assert.match(run.stdout, /FAIL tests[\\/]fixtures[\\/]failing\.test\.ts/);
  const created = [...new Set(run.stdout.match(/fastsuite_[a-z0-9_]+/g) ?? [])];
  assert.ok(created.length >= 5, `the run must report its template and its 4 copies:\n${run.stdout}`);

  const after = await temporaryDatabases();
  assert.deepEqual(after, before, 'the databases of the failed run are gone');
  for (const database of created) {
    assert.ok(!after.includes(database), `${database} is still there`);
  }
});

// The host the script must look at is the one pg dials, which the URL alone
// does not tell: a query parameter or PGHOST can name another server.
const NOT_LOCAL = [
  ['a host in the query string', 'postgresql://user:pass@localhost:1/attendance?host=remote.example.com'],
  ['a name that only starts like a loopback address', 'postgresql://user:pass@127.evil.example:1/attendance'],
  ['a short loopback form', 'postgresql://user:pass@127.1:1/attendance'],
  ['a numeric loopback form', 'postgresql://user:pass@2130706433:1/attendance'],
];

for (const [what, databaseUrl] of NOT_LOCAL) {
  test(`the fast suite refuses ${what}`, () => {
    const run = spawnSync(process.execPath, [SCRIPT], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });

    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /is not local/);
    // It refused before it tried to connect.
    assert.doesNotMatch(run.stderr, /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNRESET/, run.stderr);
  });
}

test('the fast suite refuses the host of PGHOST when the URL names none', () => {
  const run = spawnSync(process.execPath, [SCRIPT], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: 'postgresql:///attendance', PGHOST: 'pghost.example.com' },
  });

  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stderr, /is not local/);
  assert.doesNotMatch(run.stderr, /ENOTFOUND|EAI_AGAIN/, run.stderr);
});

// Nothing listens on port 1 or on this socket: the run has to get past the
// local check and fail on the connection instead.
const LOCAL = [
  ['localhost', 'postgresql://user:pass@localhost:1/attendance'],
  ['127.0.0.1', 'postgresql://user:pass@127.0.0.1:1/attendance'],
  ['another address of 127.0.0.0/8', 'postgresql://user:pass@127.0.0.2:1/attendance'],
  ['[::1]', 'postgresql://user:pass@[::1]:1/attendance'],
  ['a socket directory', 'postgresql://user:pass@localhost:1/attendance?host=/nonexistent-fast-suite-socket'],
];

for (const [what, databaseUrl] of LOCAL) {
  test(`the fast suite accepts ${what} as local`, () => {
    const run = spawnSync(process.execPath, [SCRIPT], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });

    assert.notEqual(run.status, 0, `nothing listens there, so the run cannot succeed:\n${run.stdout}${run.stderr}`);
    assert.doesNotMatch(run.stderr, /is not local/, run.stderr);
  });
}

test('the fast suite leaves no build directory when it cannot connect', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fast-suite-empty-'));
  try {
    const run = spawnSync(process.execPath, [SCRIPT], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: 'postgresql://user:pass@127.0.0.1:1/attendance', TMPDIR: tmp },
    });

    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.doesNotMatch(run.stderr, /is not local/, run.stderr);
    assert.deepEqual(fs.readdirSync(tmp), [], 'the run must not leave its build directory behind');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the seed names the fictitious password of its superadmin and the hash matches it', () => {
  const seed = fs.readFileSync(path.join(process.cwd(), 'tests', 'seed.sql'), 'utf8');
  const password = seed.match(/^-- Fictitious password: '(.+)'$/m)?.[1];
  const hash = seed.match(/'(\$2[aby]\$\d\d\$[^']+)'/)?.[1];

  assert.ok(password, 'the seed must name the password its hash was made for');
  assert.ok(hash, 'the seed must hold a bcrypt hash');
  assert.ok(bcrypt.compareSync(password, hash), 'the hash must match the password the seed names');
});

// Each of these starts a run of its own, which builds a template and four
// copies: side by side they cost the suite a fifth of the time.
describe('a run of the fast suite', { concurrency: true }, () => {
  test('the fast suite fails a file that reports no test of its own', async () => {
    const run = startScript([NO_TESTS_FILE, EXITS_EARLY_FILE]);
    const { code } = await run.exited;

    assert.equal(code, 1, `both files make node --test exit 0 without a test of their own:\n${run.stdout()}${run.stderr()}`);
    assert.match(run.stdout(), /FAIL tests[\\/]fixtures[\\/]no-tests\.test\.ts/);
    assert.match(run.stdout(), /FAIL tests[\\/]fixtures[\\/]exits-early\.test\.ts/);
  });

  test('the fast suite drops its databases when the run is interrupted', async () => {
    const release = releaseFile();
    const run = startScript([SLOW_FILE], { FAST_SUITE_RELEASE_FILE: release });
    let names: string[] = [];
    try {
      names = await waitForDatabases(run);
      run.child.kill('SIGTERM');
      // The children are killed too; the release only keeps the run from
      // waiting on one that takes a moment to die.
      fs.writeFileSync(release, '');
      const { code } = await run.exited;

      assert.equal(code, 143, `the run must end as interrupted:\n${run.stdout()}${run.stderr()}`);
      assert.deepEqual(await existing(names), [], 'the databases of the interrupted run are gone');
    } finally {
      run.child.kill('SIGKILL');
      await run.exited;
      await removeDatabases(names);
      fs.rmSync(release, { force: true });
    }
  });

  test('the fast suite drops its databases when the database of DATABASE_URL is dropped under it', async () => {
    const host = `fastsuitehost_${crypto.randomBytes(4).toString('hex')}`;
    await withAdmin((client) => client.query(`CREATE DATABASE "${host}"`));
    const release = releaseFile();
    const run = startScript([SLOW_FILE], { DATABASE_URL: adminUrl(host), FAST_SUITE_RELEASE_FILE: release });
    let names: string[] = [];
    try {
      names = await waitForDatabases(run);
      await withAdmin((client) => client.query(`DROP DATABASE "${host}" WITH (FORCE)`));
      fs.writeFileSync(release, '');
      const { code } = await run.exited;

      assert.equal(code, 0, `the run administers from another database, so it can still drop what it created:\n${run.stdout()}${run.stderr()}`);
      assert.deepEqual(await existing(names), [], 'the databases of the run are gone');
    } finally {
      run.child.kill('SIGKILL');
      await run.exited;
      await removeDatabases(names);
      await removeDatabases([host]);
      fs.rmSync(release, { force: true });
    }
  });

  test('the fast suite names the databases it could not drop when the run fails', async () => {
    const applicationName = `fast_suite_drop_${crypto.randomBytes(4).toString('hex')}`;
    const release = releaseFile();
    const run = startScript([SLOW_FILE], { PGAPPNAME: applicationName, FAST_SUITE_RELEASE_FILE: release });
    let names: string[] = [];
    try {
      // As soon as the template exists: the run still has to create its copies
      // with the admin connection, which the next statement takes away.
      await waitFor('the template of the run', async () => {
        names = databasesOf(run.stdout());
        return names.length > 0 && (await existing([names[0]])).length === 1;
      }, run);
      await withAdmin((client) => client.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1 AND datname = 'postgres'`,
        [applicationName],
      ));
      const { code } = await run.exited;

      assert.equal(code, 1, run.stdout() + run.stderr());
      assert.match(run.stderr(), /could not drop fastsuite_/, run.stderr());
      assert.ok((await existing(names)).length > 0, 'the databases it could not drop are still there');
    } finally {
      run.child.kill('SIGKILL');
      await run.exited;
      await removeDatabases(names);
      fs.rmSync(release, { force: true });
    }
  });
});
