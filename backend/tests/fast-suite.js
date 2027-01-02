'use strict';

const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const dotenv = require('dotenv');
const { Client } = require('pg');

dotenv.config();

const ROOT = path.join(__dirname, '..');
const TESTS_DIR = path.join(ROOT, 'tests');
const POSTGRES_DIR = path.join(ROOT, '..', 'postgres');
const SCHEMA = 'attendance';
const COPIES = 4;
// The script administers from a database of its own, so it can still drop what
// it created when the database of DATABASE_URL is dropped under it.
const ADMIN_DATABASE = 'postgres';

// These eight count and delete the same files under uploads/, so they run one
// after another on a single database instead of side by side.
const UPLOADS_SHARED = [
  'academic-catalog-request-validation.test.ts',
  'attendance-request-validation.test.ts',
  'citation-reschedule.test.ts',
  'mutation-checks-under-lock.test.ts',
  'upload-limit-errors.test.ts',
  'user-domain-events.test.ts',
  'users-access-request-validation.test.ts',
  'withdrawn-enrollment-hiding.test.ts',
];

// It asserts how long the refusals of an oversized workbook take, so it runs
// alone, after every other file.
const LAST_ALONE = 'roster-import-size-limit.test.ts';

let stopped = false;
let stopSignal = 'SIGINT';

// The host is the one pg resolved from DATABASE_URL and the environment, not
// the one the URL seems to name: a socket directory, localhost, ::1 or an
// address of 127.0.0.0/8.
function isLocal(host) {
  if (host.startsWith('/')) return true;
  const name = host.toLowerCase();
  return name === 'localhost' || name === '::1' || name === '[::1]' || (net.isIPv4(name) && name.startsWith('127.'));
}

function databaseUrlFor(database) {
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${database}`;
  return url.toString();
}

function migrationFiles() {
  const names = fs.readdirSync(POSTGRES_DIR).filter((name) => /^\d\d_.*\.sql$/.test(name)).sort();
  return names
    .filter((name) => !name.includes('_supabase'))
    .map((name) => {
      const supabase = name.replace(/\.sql$/, '_supabase.sql');
      return path.join(POSTGRES_DIR, names.includes(supabase) ? supabase : name);
    });
}

async function connectTo(database) {
  const client = new Client({ connectionString: databaseUrlFor(database) });
  client.on('error', () => {});
  await client.connect();
  const { rows } = await client.query('SELECT current_database() AS name');
  if (rows[0].name !== database) {
    await client.end();
    throw new Error(`connected to ${rows[0].name} instead of ${database}`);
  }
  return client;
}

function compile(sources, buildDir) {
  const result = spawnSync(
    path.join(ROOT, 'node_modules', '.bin', 'tsc'),
    [
      '--module', 'commonjs',
      '--target', 'ES2022',
      '--experimentalDecorators',
      '--emitDecoratorMetadata',
      '--esModuleInterop',
      '--strict',
      '--skipLibCheck',
      '--rootDir', ROOT,
      '--outDir', buildDir,
      ...sources,
    ],
    { cwd: ROOT, stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error('the tests did not compile');
}

async function buildTemplate(template) {
  const client = await connectTo(template);
  try {
    const files = [path.join(POSTGRES_DIR, 'schema.sql'), ...migrationFiles(), path.join(TESTS_DIR, 'seed.sql')];
    for (const file of files) {
      try {
        await client.query(fs.readFileSync(file, 'utf8'));
      } catch (err) {
        throw new Error(`${path.basename(file)}: ${err.message}`);
      }
    }
  } finally {
    await client.end();
  }
}

// node --test exits 0 for a file that reports no test of its own (an empty
// file, or one that calls process.exit(0) before the runner sees a test): the
// only entry of the output is then the file itself.
function reportedNoTest(output, compiled) {
  const entries = [...output.matchAll(/^# Subtest: (.*)$/gm)].map(([, name]) => name);
  return entries.every((name) => name === compiled);
}

function countsOf(output) {
  const counts = { tests: 0, pass: 0, skipped: 0, fail: 0 };
  for (const [, key, value] of output.matchAll(/^# (tests|pass|skipped|fail) (\d+)$/gm)) {
    counts[key] = Number(value);
  }
  return counts;
}

function runFile(file, database, buildDir, children) {
  const compiled = path.join(buildDir, path.relative(ROOT, file).replace(/\.ts$/, '.js'));
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrlFor(database),
    DB_SCHEMA: SCHEMA,
    NODE_ENV: 'production',
    NODE_PATH: path.join(ROOT, 'node_modules'),
  };
  delete env.NODE_TEST_CONTEXT;

  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', compiled], { cwd: ROOT, env });
    children.add(child);
    let output = '';
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      children.delete(child);
      const noTest = reportedNoTest(output, compiled);
      const failed = code !== 0 || noTest;
      const result = { file: path.relative(ROOT, file), database, code, failed, output, durationMs: Date.now() - startedAt, ...countsOf(output) };
      const label = failed ? 'FAIL' : 'ok  ';
      const seconds = (result.durationMs / 1000).toFixed(1).padStart(6);
      console.log(
        `${label} ${result.file.padEnd(52)} ${String(result.pass).padStart(4)} pass ${String(result.skipped).padStart(3)} skipped ` +
        `${String(result.fail).padStart(3)} failed ${seconds}s  [${database}]`,
      );
      if (failed) console.log(noTest ? `the file reported no test of its own\n${output}` : output);
      resolve(result);
    };
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', (err) => { output += `${err.message}\n`; finish(1); });
    child.on('close', (code) => finish(code ?? 1));
  });
}

async function runFiles(files, copies, buildDir, children) {
  const byName = new Map(files.map((file) => [path.basename(file), file]));
  const uploads = UPLOADS_SHARED.filter((name) => byName.has(name)).map((name) => byName.get(name));
  const last = byName.has(LAST_ALONE) ? [byName.get(LAST_ALONE)] : [];
  const rest = files.filter((file) => !uploads.includes(file) && !last.includes(file));
  const units = [...rest.map((file) => [file]), ...(uploads.length ? [uploads] : [])];
  const size = (unit) => unit.reduce((sum, file) => sum + fs.statSync(file).size, 0);
  // The heaviest units first: a worker that picked one last would hold the
  // whole run back while the other three sit idle.
  units.sort((a, b) => size(b) - size(a));

  const queue = units.slice();
  const results = [];
  const worker = async (database) => {
    while (queue.length && !stopped) {
      for (const file of queue.shift()) {
        if (stopped) return;
        results.push(await runFile(file, database, buildDir, children));
      }
    }
  };
  await Promise.all(copies.map(worker));
  for (const file of last) {
    if (!stopped) results.push(await runFile(file, copies[0], buildDir, children));
  }
  return results;
}

async function dropDatabases(admin, databases) {
  const failures = [];
  for (const database of databases) {
    try {
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    } catch (err) {
      failures.push(`${database}: ${err.message}`);
    }
  }
  return failures;
}

async function main() {
  const startedAt = Date.now();
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  // The host pg will really dial comes from the client, not from the URL.
  const admin = new Client({ connectionString: databaseUrlFor(ADMIN_DATABASE) });
  if (!isLocal(admin.host)) {
    throw new Error(`refusing to run: the server of DATABASE_URL (${admin.host}) is not local`);
  }
  admin.on('error', () => {});

  const requested = process.argv.slice(2).map((file) => path.resolve(process.cwd(), file));
  const files = requested.length
    ? requested
    : fs.readdirSync(TESTS_DIR).filter((name) => name.endsWith('.test.ts')).sort().map((name) => path.join(TESTS_DIR, name));
  const sources = requested.length ? requested : [path.join(ROOT, 'src', 'app.ts'), ...files];

  const runId = `fastsuite_${process.pid.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const template = `${runId}_template`;
  const copies = Array.from({ length: COPIES }, (_, index) => `${runId}_${index + 1}`);
  const databases = [template, ...copies];

  const children = new Set();
  const killChildren = () => {
    for (const child of children) child.kill('SIGTERM');
  };
  const stop = (signal) => {
    stopped = true;
    stopSignal = signal;
    killChildren();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  let results = [];
  let leftovers = [];
  let buildDir = null;
  let connected = false;
  try {
    await admin.connect();
    connected = true;
    buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fast-suite-build-'));
    console.log(`fast suite: ${files.length} files on ${COPIES} databases (${databases.join(', ')})`);
    compile(sources, buildDir);
    if (stopped) throw new Error('interrupted');
    await admin.query(`CREATE DATABASE "${template}"`);
    await buildTemplate(template);
    for (const copy of copies) {
      await admin.query(`CREATE DATABASE "${copy}" TEMPLATE "${template}"`);
      await admin.query(`ALTER DATABASE "${copy}" SET synchronous_commit = 'off'`);
    }
    results = await runFiles(files, copies, buildDir, children);
  } finally {
    killChildren();
    if (connected) {
      leftovers = await dropDatabases(admin, databases);
      await admin.end().catch(() => {});
    }
    if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
    // Also when the run threw: what could not be dropped has to be named.
    for (const leftover of leftovers) console.error(`could not drop ${leftover}`);
  }

  const total = results.reduce(
    (sum, result) => ({
      tests: sum.tests + result.tests,
      pass: sum.pass + result.pass,
      skipped: sum.skipped + result.skipped,
      fail: sum.fail + result.fail,
    }),
    { tests: 0, pass: 0, skipped: 0, fail: 0 },
  );
  const failedFiles = results.filter((result) => result.failed).map((result) => result.file);
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`\ntests ${total.tests}  pass ${total.pass}  skipped ${total.skipped}  failed ${total.fail}  in ${seconds}s`);
  if (stopped) process.exitCode = stopSignal === 'SIGTERM' ? 143 : 130;
  else if (failedFiles.length || leftovers.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
