import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { DataSource } from 'typeorm';
import { AppDataSource } from '../src/data-source';

const MIGRATION_FILE = '34_students_name_es_ec_collation.sql';

const SCHEMA = process.env.DB_SCHEMA || 'attendance';
const SCRATCH_DB = 'collation_migration_check';
const NAME_INDEX = 'idx_students_name';

const TEST_INST_PREFIX = '__test_collation_inst_';
const TEST_COURSE_PREFIX = '__test_collation_course_';
const TEST_YEAR_PREFIX = 'y_collation_';
const TEST_STUDENT_PREFIX = '__test_collation_name_';
const TEST_VIEW_STUDENT_PREFIX = '__test_collation_view_';

// The tables the roster and absence views read from. The scratch database
// mirrors them so the migration can be applied to a database that has
// never seen it.
const VIEW_TABLES = [
  'students',
  'courses',
  'academic_years',
  'guardians',
  'course_academic_years',
  'enrollments',
  'absences',
  'justification_absences',
];

// The names the ordering is checked with.
const FIXTURE_NAMES = [
  'OCAÑA', 'PEREZ', 'NUNEZ', 'CÁRDENAS', 'NUÑEZ',
  'CARDENAS', 'NAVAS', 'PÉREZ', 'ORDOÑEZ', 'PEÑA',
];

// The order the es-EC collation puts them in: the Ñ is a letter of its own
// between the N and the O, and an accent does not separate a word from its
// unaccented twin.
const FIXTURE_ORDER = [
  'CARDENAS', 'CÁRDENAS', 'NAVAS', 'NUNEZ', 'NUÑEZ',
  'OCAÑA', 'ORDOÑEZ', 'PEÑA', 'PEREZ', 'PÉREZ',
];

type SqlRunner = {
  query: (sql: string, params?: any[]) => Promise<any>;
};

let scratch: DataSource | null = null;
let liveInstitutionId: number | null = null;

async function resultRows<T = any>(result: any): Promise<T[]> {
  if (Array.isArray(result)) return result as T[];
  if (result && Array.isArray(result.rows)) return result.rows as T[];
  return [];
}

function migrationSql(filename: string): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'postgres', filename),
    path.resolve(process.cwd(), '..', 'postgres', filename),
  ];
  const p = candidates.find(c => fs.existsSync(c));
  if (!p) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return fs.readFileSync(p, 'utf8');
}

// The migration recreates the roster and the absence views, and its DDL names
// the number of the list. The migration that removes that column comes later,
// so the projection is left out when the column is gone and the migration
// still runs on a database that has already been migrated.
let rosterNumberColumnExists = false;

function migrationSqlForShape(): string {
  const sql = migrationSql(MIGRATION_FILE);
  if (rosterNumberColumnExists) return sql;
  return sql.replace(/^[ \t]*m\.roster_number,[ \t]*\r?\n/gm, '');
}

function scratchUrl(): string {
  const url = new URL(process.env.DATABASE_URL as string);
  url.pathname = `/${SCRATCH_DB}`;
  return url.toString();
}

async function dropScratchDatabase(): Promise<void> {
  await AppDataSource.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [SCRATCH_DB],
  );
  await AppDataSource.query(`DROP DATABASE IF EXISTS ${SCRATCH_DB}`);
}

// The columns of a live table, rendered as a CREATE TABLE body.
async function tableColumns(table: string): Promise<string> {
  const rows = await resultRows<{ cols: string }>(await AppDataSource.query(
    `SELECT string_agg(
              format('%I %s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                     CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END),
              ', ' ORDER BY a.attnum) AS cols
       FROM pg_attribute a
       JOIN pg_class t ON t.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = $1
        AND t.relname = $2
        AND a.attnum > 0
        AND NOT a.attisdropped`,
    [SCHEMA, table],
  ));
  if (!rows[0]?.cols) throw new Error(`table ${SCHEMA}.${table} not found`);
  return rows[0].cols;
}

// The names of the columns of a live table.
async function tableColumnNames(table: string): Promise<string[]> {
  const rows = await resultRows<{ attname: string }>(await AppDataSource.query(
    `SELECT a.attname
       FROM pg_attribute a
       JOIN pg_class t ON t.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = $1
        AND t.relname = $2
        AND a.attnum > 0
        AND NOT a.attisdropped
      ORDER BY a.attnum`,
    [SCHEMA, table],
  ));
  return rows.map(r => r.attname);
}

async function buildScratchSchema(source: DataSource): Promise<void> {
  await source.query(`CREATE SCHEMA ${SCHEMA}`);
  for (const table of VIEW_TABLES) {
    const cols = await tableColumns(table);
    await source.query(`CREATE TABLE ${SCHEMA}.${table} (${cols})`);
  }
  await source.query(`CREATE INDEX ${NAME_INDEX} ON ${SCHEMA}.students(name)`);
}

async function nameCollation(runner: SqlRunner, schema: string): Promise<string> {
  const rows = await resultRows<{ collname: string | null }>(await runner.query(
    `SELECT c.collname
       FROM pg_attribute a
       JOIN pg_class t ON t.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       LEFT JOIN pg_collation c ON c.oid = a.attcollation
      WHERE n.nspname = $1
        AND t.relname = 'students'
        AND a.attname = 'name'
        AND a.attnum > 0
        AND NOT a.attisdropped`,
    [schema],
  ));
  return rows[0]?.collname ?? '';
}

async function insertFixtureStudents(
  runner: SqlRunner,
  schema: string,
  institutionId: number,
): Promise<number[]> {
  const inserted: number[] = [];
  for (const name of FIXTURE_NAMES) {
    const rows = await resultRows<{ id: number }>(await runner.query(
      `INSERT INTO ${schema}.students (name, institution_id, is_active)
       VALUES ($1, $2, true) RETURNING id`,
      [`${TEST_STUDENT_PREFIX}${name}`, institutionId],
    ));
    inserted.push(rows[0].id);
  }
  return inserted;
}

async function insertScratchFixtureStudents(source: DataSource): Promise<number[]> {
  const inserted: number[] = [];
  for (const [index, name] of FIXTURE_NAMES.entries()) {
    const rows = await resultRows<{ id: number }>(await source.query(
      `INSERT INTO ${SCHEMA}.students (id, name, institution_id, is_active)
       VALUES ($1, $2, 1, true) RETURNING id`,
      [index + 1, `${TEST_STUDENT_PREFIX}${name}`],
    ));
    inserted.push(rows[0].id);
  }
  return inserted;
}

async function orderedFixtureNames(runner: SqlRunner, schema: string): Promise<string[]> {
  const rows = await resultRows<{ name: string }>(await runner.query(
    `SELECT name FROM ${schema}.students
      WHERE name LIKE $1
      ORDER BY name`,
    [`${TEST_STUDENT_PREFIX}%`],
  ));
  return rows.map(r => r.name.slice(TEST_STUDENT_PREFIX.length));
}

async function cleanupLiveRows(): Promise<void> {
  if (liveInstitutionId === null) return;
  const institutionId = liveInstitutionId;
  liveInstitutionId = null;
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(`DELETE FROM domain_events WHERE institution_id = $1`, [institutionId]);
  });
  await AppDataSource.query(
    `DELETE FROM justification_absences
      WHERE absence_id IN (SELECT id FROM absences WHERE institution_id = $1)`,
    [institutionId],
  );
  await AppDataSource.query(`DELETE FROM absences WHERE institution_id = $1`, [institutionId]);
  await AppDataSource.query(`DELETE FROM enrollments WHERE institution_id = $1`, [institutionId]);
  await AppDataSource.query(`DELETE FROM students WHERE institution_id = $1`, [institutionId]);
  await AppDataSource.query(`DELETE FROM courses WHERE institution_id = $1`, [institutionId]);
  await AppDataSource.query(`DELETE FROM academic_years WHERE institution_id = $1`, [institutionId]);
  await AppDataSource.query(`DELETE FROM institutions WHERE id = $1`, [institutionId]);
}

before(async () => {
  await AppDataSource.initialize();

  // The live database gets the migration, so the suite does not depend on
  // it having been applied by hand.
  rosterNumberColumnExists = (await tableColumnNames('enrollments')).includes('roster_number');
  await AppDataSource.query(migrationSqlForShape());

  await dropScratchDatabase();
  await AppDataSource.query(`CREATE DATABASE ${SCRATCH_DB}`);
  scratch = new DataSource({
    type: 'postgres',
    url: scratchUrl(),
    schema: SCHEMA,
    extra: { options: `-c search_path=${SCHEMA},public` },
    synchronize: false,
    logging: false,
    entities: [],
    migrations: [],
    subscribers: [],
  });
  await scratch.initialize();
  await buildScratchSchema(scratch);
});

after(async () => {
  await cleanupLiveRows();
  if (scratch) {
    await scratch.destroy();
    scratch = null;
  }
  await dropScratchDatabase();
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

test('the migration gives the students name column the es-EC collation and can run twice', async () => {
  const source = scratch as DataSource;
  assert.equal(await nameCollation(source, SCHEMA), 'default');

  await source.query(migrationSqlForShape());
  assert.equal(await nameCollation(source, SCHEMA), 'es-EC-x-icu');

  await source.query(migrationSqlForShape());
  assert.equal(await nameCollation(source, SCHEMA), 'es-EC-x-icu');

  const views = await resultRows<{ viewname: string }>(await source.query(
    `SELECT viewname FROM pg_views WHERE schemaname = $1 ORDER BY viewname`,
    [SCHEMA],
  ));
  assert.deepEqual(views.map(v => v.viewname), ['v_absences_detail', 'v_enrollments_detail']);
});

test('the es-EC collation sorts the Ñ between the N and the O and ignores the accents', async () => {
  const source = scratch as DataSource;
  await insertScratchFixtureStudents(source);
  const ordered = await orderedFixtureNames(source, SCHEMA);
  assert.deepEqual(ordered, FIXTURE_ORDER);

  const position = (name: string) => ordered.indexOf(name);
  assert.ok(position('NUÑEZ') > position('NUNEZ'), 'the Ñ comes after the plain N');
  assert.ok(position('NUÑEZ') > position('NAVAS'), 'the Ñ comes after the plain N');
  assert.ok(position('NUÑEZ') < position('OCAÑA'), 'the Ñ comes before the O');
  assert.equal(position('PÉREZ') - position('PEREZ'), 1, 'the accent does not separate the pair');
  assert.ok(position('PEÑA') < position('PEREZ'), 'the Ñ is a letter of its own, before the R');
});

test('the students of the institution are listed in the es-EC order', async () => {
  const institutions = await resultRows<{ id: number }>(await AppDataSource.query(
    `INSERT INTO institutions (name) VALUES ($1) RETURNING id`,
    [`${TEST_INST_PREFIX}${Date.now().toString(36)}`],
  ));
  liveInstitutionId = institutions[0].id;

  await insertFixtureStudents(AppDataSource, SCHEMA, liveInstitutionId);

  const ordered = await orderedFixtureNames(AppDataSource, SCHEMA);
  assert.deepEqual(ordered, FIXTURE_ORDER);
});

test('the roster and the absence views keep returning the students', async () => {
  const institutionId = liveInstitutionId as number;

  const years = await resultRows<{ id: number }>(await AppDataSource.query(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
    [`${TEST_YEAR_PREFIX}${Date.now().toString(36)}`, institutionId],
  ));
  const courses = await resultRows<{ id: number }>(await AppDataSource.query(
    `INSERT INTO courses (name, institution_id, shift, is_active)
     VALUES ($1, $2, 'MATUTINA', true) RETURNING id`,
    [`${TEST_COURSE_PREFIX}${Date.now().toString(36)}`, institutionId],
  ));
  const students = await resultRows<{ id: number }>(await AppDataSource.query(
    `INSERT INTO students (name, institution_id, is_active)
     VALUES ($1, $2, true) RETURNING id`,
    [`${TEST_VIEW_STUDENT_PREFIX}ROSTER`, institutionId],
  ));
  const enrollments = await resultRows<{ id: number }>(await AppDataSource.query(
    `INSERT INTO enrollments (student_id, course_id, academic_year_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4, true) RETURNING id`,
    [students[0].id, courses[0].id, years[0].id, institutionId],
  ));
  await AppDataSource.query(
    `INSERT INTO absences (enrollment_id, date, type, institution_id, is_active)
     VALUES ($1, '2026-03-02', 'F', $2, true)`,
    [enrollments[0].id, institutionId],
  );

  const roster = await resultRows<{ full_name: string }>(await AppDataSource.query(
    `SELECT full_name FROM ${SCHEMA}.v_enrollments_detail WHERE institution_id = $1`,
    [institutionId],
  ));
  assert.ok(roster.some(r => r.full_name === `${TEST_VIEW_STUDENT_PREFIX}ROSTER`));

  const absences = await resultRows<{ student_name: string }>(await AppDataSource.query(
    `SELECT student_name FROM ${SCHEMA}.v_absences_detail WHERE institution_id = $1`,
    [institutionId],
  ));
  assert.ok(absences.some(r => r.student_name === `${TEST_VIEW_STUDENT_PREFIX}ROSTER`));
});

test('the name index is valid and serves the ordered scan', async () => {
  const indexes = await resultRows<{ valid: boolean; ready: boolean }>(await AppDataSource.query(
    `SELECT i.indisvalid AS valid, i.indisready AS ready
       FROM pg_index i
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_class ic ON ic.oid = i.indexrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = $1 AND t.relname = 'students' AND ic.relname = $2`,
    [SCHEMA, NAME_INDEX],
  ));
  assert.equal(indexes.length, 1, 'the students name index is there');
  assert.equal(indexes[0].valid, true, 'the students name index is valid');
  assert.equal(indexes[0].ready, true, 'the students name index is ready');

  const plan = await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL enable_seqscan = off`);
    const res = await em.query(
      `EXPLAIN (COSTS OFF) SELECT id FROM ${SCHEMA}.students ORDER BY name`,
    );
    return (await resultRows<Record<string, string>>(res)).map(r => Object.values(r)[0]);
  });
  assert.ok(
    plan.some(line => line.includes(NAME_INDEX)),
    `the ordered scan uses ${NAME_INDEX}: ${plan.join(' | ')}`,
  );
});
