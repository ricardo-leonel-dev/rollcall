import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { AddressInfo } from 'net';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { AppDataSource } from '../src/data-source';
import { getJwtSecret } from '../src/jwt-secret';
import authRouter from '../src/controllers/auth.controller';
import userRouter from '../src/controllers/user.controller';
import roleRouter from '../src/controllers/role.controller';
import notificationTemplateRouter from '../src/controllers/notification-template.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import {
  closeLoginAttemptStore,
  setLoginAttemptStore,
  CounterState,
  LoginAttemptStore,
} from '../src/services/login-rate-limit.service';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import { createTestAction, deleteTestActions } from './helpers/test-template-actions';

const MIGRATION_FILES = [
  '28_domain_events.sql',
  '38_domain_events_actor_snapshot.sql',
  '39_domain_events_platform_access.sql',
  '40_domain_events_login_rate_limited.sql',
];

const TEST_INST_PREFIX = '__test_uav_inst_';
const TEST_ROLE_PREFIX = '__test_uav_role_';
const TEST_USER_PREFIX = 'testuser_uav_';
const TEST_ACTION_SUFFIX = 'uav';

const LIMIT_ENV_KEYS = [
  'LOGIN_RATE_LIMIT_USER_MAX',
  'LOGIN_RATE_LIMIT_IP_MAX',
  'LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS',
  'LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS',
];

const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
const MALFORMED_JSON = 'El cuerpo de la solicitud no es un JSON válido';
const LOGIN_REQUIRED = 'username y password requeridos';
const PASSWORD_CHANGE_REQUIRED = 'currentPassword y newPassword requeridos';
const PRESET_REQUIRED = 'preset requerido';
const PRESET_TOO_LONG = 'preset no puede superar 493 caracteres';
const PHOTO_REQUIRED = 'Foto requerida';
const PHOTO_TYPE_INVALID = 'Solo se permiten imágenes JPG, PNG o WEBP';
const EMAIL_REQUIRED = 'El correo es obligatorio';
const EMAIL_INVALID = 'El correo no tiene un formato válido';
const EMAIL_NOT_TEXT = 'El correo debe ser texto';
const FULL_NAME_NOT_TEXT = 'El nombre completo debe ser texto';
const TITLE_NOT_TEXT = 'El título debe ser texto';
const TITLE_TOO_LONG = 'El título no puede superar 50 caracteres';
const SIGNATURE_NOT_TEXT = 'La firma debe ser texto';
const SIGNATURE_TOO_LONG = 'La firma no puede superar 150 caracteres';
const USERNAME_REQUIRED = 'El nombre de usuario es obligatorio';
const USERNAME_TOO_LONG = 'El nombre de usuario no puede superar 100 caracteres';
const PASSWORD_REQUIRED = 'La contraseña es obligatoria';
const PASSWORD_NOT_TEXT = 'La contraseña debe ser texto';
const ROLE_ID_INVALID = 'roleId debe ser un entero positivo';
const INSTITUTION_ID_INVALID = 'institutionId debe ser un entero positivo';
const IS_ACTIVE_INVALID = 'isActive debe ser true o false';
const ID_INVALID = 'El id debe ser un entero positivo';
const ACADEMIC_YEAR_QUERY_INVALID = 'academic_year_id debe ser un entero positivo';
const ACADEMIC_YEAR_ID_INVALID = 'academicYearId debe ser un entero positivo';
const COURSE_IDS_INVALID = 'courseIds debe ser una lista de enteros positivos';
const MODULE_KEYS_INVALID = 'moduleKeys debe ser una lista de módulos';
const ROLE_NAME_REQUIRED = 'El nombre del rol es obligatorio';
const ROLE_NAME_TOO_LONG = 'El nombre del rol no puede superar 50 caracteres';
const DESCRIPTION_NOT_TEXT = 'La descripción debe ser texto';
const PERMISSIONS_NOT_LIST = 'El cuerpo de la solicitud debe ser una lista de permisos';
const RESOURCE_REQUIRED = 'El recurso es obligatorio';
const RESOURCE_TOO_LONG = 'El recurso no puede superar 100 caracteres';
const TEMPLATE_REQUIRED = 'template es requerido';
const PASSWORD_TOO_SHORT = 'La contraseña debe tener al menos 12 caracteres';
const PASSWORD_TOO_LONG = 'La contraseña no puede superar 128 caracteres';
const PASSWORD_COMMON = 'La contraseña es demasiado común; elige otra';
const PASSWORD_HAS_USERNAME = 'La contraseña no puede contener el nombre de usuario';
const LOGIN_RATE_LIMIT_MESSAGE = 'Demasiados intentos de inicio de sesión. Intenta de nuevo más tarde.';
const SUPERADMIN_ONLY = 'Solo un superadmin puede modificar roles y permisos';

const VALID_PASSWORD = 'ClaveSegura2026';
const VALID_EMAIL = 'ana@correo.test';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let previousClientIpHeader: string | undefined;
const savedLimits: Record<string, string | undefined> = {};
let counter = 0;
let ipCounter = 0;
let store: RecordingLoginAttemptStore;
const attemptedUsernames = new Set<string>();
const extraUserIds: number[] = [];
const createdFiles: string[] = [];

const avatarsDir = path.join(process.cwd(), 'uploads', 'avatars');

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
}

function nextIp(): string {
  ipCounter += 1;
  return `198.51.100.${(ipCounter % 250) + 1}`;
}

function migrationPath(filename: string): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'postgres', filename),
    path.resolve(process.cwd(), '..', 'postgres', filename),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return found;
}

async function runMigration(filename: string): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(filename), 'utf8'));
}

// The audit table is append-only: its rows only go away inside a transaction
// with the purge flag set.
async function purgeRows(sql: string, params: unknown[] = []): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(sql, params);
  });
}

async function insertRow(sql: string, params: unknown[]): Promise<number> {
  const [row] = await AppDataSource.query(sql, params);
  return Number(row.id);
}

// ─────────────────────────────────────────────────────────────────────
// The limiter store, recording every call
// ─────────────────────────────────────────────────────────────────────

interface Entry { count: number; expiresAt: number }

class RecordingLoginAttemptStore implements LoginAttemptStore {
  readonly calls: string[] = [];
  private readonly entries = new Map<string, Entry>();
  private readonly notices = new Map<string, number>();

  async read(keys: string[]): Promise<CounterState[]> {
    this.calls.push('read');
    const now = Date.now();
    return keys.map((key) => {
      const entry = this.entries.get(key);
      if (!entry) return { count: 0, ttlMs: 0 };
      const ttlMs = entry.expiresAt - now;
      if (ttlMs <= 0) {
        this.entries.delete(key);
        return { count: 0, ttlMs: 0 };
      }
      return { count: entry.count, ttlMs };
    });
  }

  async addFailure(entries: { key: string; windowMs: number }[]): Promise<void> {
    this.calls.push('addFailure');
    const now = Date.now();
    for (const entry of entries) {
      const current = this.entries.get(entry.key);
      if (current && current.expiresAt > now) current.count += 1;
      else this.entries.set(entry.key, { count: 1, expiresAt: now + entry.windowMs });
    }
  }

  async clear(key: string): Promise<void> {
    this.calls.push('clear');
    this.entries.delete(key);
  }

  async claimNotice(key: string, ttlMs: number): Promise<boolean> {
    this.calls.push('claimNotice');
    const now = Date.now();
    const expiry = this.notices.get(key);
    if (expiry !== undefined && expiry > now) return false;
    this.notices.set(key, now + ttlMs);
    return true;
  }
}

function freshLimiter(limits: Record<string, string> = {}): void {
  store = new RecordingLoginAttemptStore();
  setLoginAttemptStore(store);
  for (const key of LIMIT_ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(limits)) process.env[key] = value;
}

// ─────────────────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────────────────

interface Answer { status: number; body: any }

interface RequestOptions {
  token?: string;
  institutionId?: number;
  body?: unknown;
  ip?: string;
}

async function read(res: Response): Promise<Answer> {
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}

async function call(method: string, urlPath: string, opts: RequestOptions = {}): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.institutionId !== undefined) headers['X-Institution-Id'] = String(opts.institutionId);
  if (opts.ip) headers['x-test-client-ip'] = opts.ip;
  let payload: string | undefined;
  if (opts.body !== undefined) {
    payload = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  return read(res);
}

// The body is sent as it was written, so the parser is the one that reads it.
async function rawCall(method: string, urlPath: string, rawBody: string, opts: RequestOptions = {}): Promise<Answer> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.institutionId !== undefined) headers['X-Institution-Id'] = String(opts.institutionId);
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: rawBody });
  return read(res);
}

async function upload(
  urlPath: string,
  opts: { token: string; parts?: Array<{ field: string; file: File }>; fields?: Record<string, string> },
): Promise<Answer> {
  const form = new FormData();
  for (const part of opts.parts ?? []) form.append(part.field, part.file);
  for (const [key, value] of Object.entries(opts.fields ?? {})) form.append(key, value);
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.token}` },
    body: form,
  });
  return read(res);
}

async function login(username: string, password: string, ip?: string): Promise<Answer> {
  attemptedUsernames.add(String(username).slice(0, 100));
  return call('POST', '/api/auth/login', { body: { username, password }, ip });
}

function assertIssue(res: Answer, location: string, pathValue: string, error: string): void {
  assert.equal(res.status, 400, `status of ${JSON.stringify(res.body)}`);
  assert.equal(res.body?.error, error);
  assert.ok(Array.isArray(res.body?.issues), 'the answer carries issues');
  assert.equal(res.body.issues[0].location, location);
  assert.equal(res.body.issues[0].path, pathValue);
}

function assertNoIssues(res: Answer): void {
  assert.equal(res.body?.issues, undefined, 'the answer carries no issues');
}

// ─────────────────────────────────────────────────────────────────────
// Database reads
// ─────────────────────────────────────────────────────────────────────

async function userRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(`SELECT * FROM users WHERE id = $1`, [id]);
  return row;
}

async function roleRow(id: number): Promise<any> {
  const [row] = await AppDataSource.query(`SELECT * FROM roles WHERE id = $1`, [id]);
  return row;
}

async function permissionsOf(roleId: number): Promise<any[]> {
  return AppDataSource.query(
    `SELECT resource, can_read, can_create, can_update, can_delete
       FROM role_permissions WHERE role_id = $1 ORDER BY resource`,
    [roleId],
  );
}

async function courseIdsOfUser(userId: number, yearId: number): Promise<number[]> {
  const rows = await AppDataSource.query(
    `SELECT course_id FROM user_courses WHERE user_id = $1 AND academic_year_id = $2 ORDER BY course_id`,
    [userId, yearId],
  );
  return rows.map((r: any) => Number(r.course_id));
}

async function moduleKeysOfUser(userId: number): Promise<string[]> {
  const rows = await AppDataSource.query(
    `SELECT module_key FROM user_modules WHERE user_id = $1 ORDER BY module_key`,
    [userId],
  );
  return rows.map((r: any) => String(r.module_key));
}

async function templateOf(userId: number, actionKey: string): Promise<string | null> {
  const [row] = await AppDataSource.query(
    `SELECT template FROM user_message_templates WHERE user_id = $1 AND action_key = $2`,
    [userId, actionKey],
  );
  return row ? String(row.template) : null;
}

async function userEventCount(eventType: string, entityId: number): Promise<number> {
  const rows = await AppDataSource.query(
    `SELECT count(*)::int AS n FROM domain_events WHERE event_type = $1 AND entity_type = 'user' AND entity_id = $2`,
    [eventType, entityId],
  );
  return Number(rows[0].n);
}

async function institutionEventCount(eventType: string, institutionId: number): Promise<number> {
  const rows = await AppDataSource.query(
    `SELECT count(*)::int AS n FROM domain_events WHERE event_type = $1 AND institution_id = $2`,
    [eventType, institutionId],
  );
  return Number(rows[0].n);
}

async function accessEventsFor(username: string): Promise<any[]> {
  return AppDataSource.query(
    `SELECT event_type FROM domain_events WHERE entity_type = 'access' AND payload->>'username' = $1`,
    [String(username).slice(0, 100)],
  );
}

async function userCountByUsername(username: string): Promise<number> {
  const rows = await AppDataSource.query(`SELECT count(*)::int AS n FROM users WHERE username = $1`, [username]);
  return Number(rows[0].n);
}

async function createUserBySql(opts: {
  username: string;
  password: string;
  institutionId: number | null;
  roleId?: number | null;
  email?: string | null;
}): Promise<number> {
  const hash = await bcrypt.hash(opts.password, 10);
  return insertRow(
    `INSERT INTO users (username, password_hash, full_name, email, role_id, institution_id, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, true) RETURNING id`,
    [opts.username, hash, `Test ${opts.username}`, opts.email ?? null, opts.roleId ?? null, opts.institutionId],
  );
}

async function setPasswordHash(userId: number, plain: string): Promise<void> {
  const hash = await bcrypt.hash(plain, 10);
  await AppDataSource.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [hash, userId]);
}

// The token of a user created outside the helper, signed like the one of a login.
async function tokenFor(userId: number): Promise<string> {
  const row = await userRow(userId);
  const [role] = row.role_id
    ? await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [row.role_id])
    : [null];
  return jwt.sign(
    {
      id: row.id,
      username: row.username,
      roleId: row.role_id ?? 0,
      roleName: role?.name ?? '',
      institutionId: row.institution_id,
    },
    getJwtSecret(),
    { expiresIn: '1h' },
  );
}

async function setEmailBySql(userId: number, email: string | null): Promise<void> {
  await AppDataSource.query(`UPDATE users SET email = $1 WHERE id = $2`, [email, userId]);
}

// ─────────────────────────────────────────────────────────────────────
// Fixture
// ─────────────────────────────────────────────────────────────────────

interface Fixture {
  institutionId: number;
  otherInstitutionId: number;
  academicYearId: number;
  courseId: number;
  secondCourseId: number;
  adminRoleId: number;
  superadminRoleId: number;
  superToken: string;
  superUserId: number;
  adminToken: string;
  adminUserId: number;
  adminUsername: string;
  limitedToken: string;
  plainToken: string;
  plainUserId: number;
  plainUsername: string;
}

let fx!: Fixture;

async function createFixture(): Promise<Fixture> {
  const institutionId = await insertRow(
    `INSERT INTO institutions (name, is_active, primary_color, secondary_color)
     VALUES ($1, true, '#123456', '#654321') RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );
  const otherInstitutionId = await insertRow(
    `INSERT INTO institutions (name, is_active) VALUES ($1, true) RETURNING id`,
    [uniqueName(TEST_INST_PREFIX)],
  );

  const academicYearId = await insertRow(
    `INSERT INTO academic_years (name, institution_id, start_date, end_date, is_active)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
    [uniqueName('y'), institutionId],
  );

  const courseId = await insertRow(
    `INSERT INTO courses (name, full_name, section, institution_id, shift, is_active)
     VALUES ('CURSO A', 'Curso A', 'A', $1, 'MATUTINA', true) RETURNING id`,
    [institutionId],
  );
  const secondCourseId = await insertRow(
    `INSERT INTO courses (name, institution_id, shift, is_active)
     VALUES ('CURSO B', $1, 'VESPERTINA', true) RETURNING id`,
    [institutionId],
  );

  const adminRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'users', true, true, true, true), ($1, 'roles', true, false, false, false)`,
    [adminRoleId],
  );

  const limitedRoleId = await insertRow(
    `INSERT INTO roles (name, description, is_active) VALUES ($1, 'test role', true) RETURNING id`,
    [uniqueName(TEST_ROLE_PREFIX)],
  );
  await AppDataSource.query(
    `INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
     VALUES ($1, 'users', true, false, false, false)`,
    [limitedRoleId],
  );

  const [adminRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [adminRoleId]);
  const [limitedRole] = await AppDataSource.query(`SELECT name FROM roles WHERE id = $1`, [limitedRoleId]);
  const [superadminRole] = await AppDataSource.query(`SELECT id FROM roles WHERE name = 'superadmin'`);

  const superadmin = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: 'superadmin', institutionId: null });
  const admin = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: adminRole.name, institutionId });
  const limited = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: limitedRole.name, institutionId });
  const plain = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), institutionId });

  return {
    institutionId,
    otherInstitutionId,
    academicYearId,
    courseId,
    secondCourseId,
    adminRoleId,
    superadminRoleId: Number(superadminRole.id),
    superToken: superadmin.token,
    superUserId: superadmin.id,
    adminToken: admin.token,
    adminUserId: admin.id,
    adminUsername: admin.username,
    limitedToken: limited.token,
    plainToken: plain.token,
    plainUserId: plain.id,
    plainUsername: plain.username,
  };
}

async function newUser(opts: { roleName?: string; institutionId?: number | null } = {}): Promise<{
  id: number; username: string; token: string; password: string;
}> {
  const user = await createTestUser({
    username: uniqueName(TEST_USER_PREFIX),
    roleName: opts.roleName,
    institutionId: opts.institutionId ?? fx.institutionId,
  });
  return { ...user, password: 'TestPass123!' };
}

async function cleanup(): Promise<void> {
  const inst = `${TEST_INST_PREFIX}%`;
  const users = `${TEST_USER_PREFIX}%`;
  const names = [...attemptedUsernames];

  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)
         OR (institution_id IS NULL AND (payload->>'username' = ANY($2::text[]) OR actor_username = ANY($2::text[])))`,
    [inst, names],
  );
  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IS NULL AND (payload->>'username' LIKE $1 OR actor_username LIKE $1)`,
    [users],
  );
  await AppDataSource.query(
    `DELETE FROM user_message_templates WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [users],
  );
  await AppDataSource.query(
    `DELETE FROM user_modules WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)`,
    [users],
  );
  await AppDataSource.query(
    `DELETE FROM user_courses
      WHERE user_id IN (SELECT id FROM users WHERE username LIKE $1)
         OR course_id IN (SELECT id FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))
         OR academic_year_id IN (SELECT id FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $2))`,
    [users, inst],
  );
  if (extraUserIds.length) {
    await AppDataSource.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [extraUserIds]);
  }
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(
    `DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE name LIKE $1)`,
    [`${TEST_ROLE_PREFIX}%`],
  );
  await AppDataSource.query(`DELETE FROM roles WHERE name LIKE $1`, [`${TEST_ROLE_PREFIX}%`]);
  await AppDataSource.query(
    `DELETE FROM quarters WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(
    `DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
    [inst],
  );
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, [inst]);
}

const LEFTOVER_PREFIXES = [
  'testuser\\_uav\\_%', 'testuser\\_rl\\_%', 'testuser\\_acc\\_%', 'testuser\\_tf\\_%',
  '\\_\\_test\\_tf\\_attempt\\_%',
];

async function purgeTenantlessLeftovers(): Promise<void> {
  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IS NULL AND entity_type = 'access'
        AND (payload->>'username' LIKE ANY($1::text[]) OR actor_username LIKE ANY($1::text[]))`,
    [LEFTOVER_PREFIXES],
  );
}

before(async () => {
  await AppDataSource.initialize();
  for (const file of MIGRATION_FILES) {
    if (file === '39_domain_events_platform_access.sql') await purgeTenantlessLeftovers();
    await runMigration(file);
  }

  previousClientIpHeader = process.env.CLIENT_IP_HEADER;
  process.env.CLIENT_IP_HEADER = 'x-test-client-ip';
  for (const key of LIMIT_ENV_KEYS) savedLimits[key] = process.env[key];

  await cleanup();
  fx = await createFixture();
  await createTestAction({ suffix: TEST_ACTION_SUFFIX });
  fs.mkdirSync(avatarsDir, { recursive: true });

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/auth', authRouter);
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/users', userRouter);
  app.use('/api/roles', roleRouter);
  app.use('/api/notification-templates', notificationTemplateRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeLoginAttemptStore();
  for (const file of createdFiles) {
    try { fs.unlinkSync(path.join(avatarsDir, path.basename(file))); } catch { /* already gone */ }
  }
  await cleanup();
  await deleteTestActions();
  if (previousClientIpHeader === undefined) delete process.env.CLIENT_IP_HEADER;
  else process.env.CLIENT_IP_HEADER = previousClientIpHeader;
  for (const key of LIMIT_ENV_KEYS) {
    if (savedLimits[key] === undefined) delete process.env[key];
    else process.env[key] = savedLimits[key];
  }
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

function avatarFiles(): string[] {
  return fs.existsSync(avatarsDir) ? fs.readdirSync(avatarsDir).sort() : [];
}

// ─────────────────────────────────────────────────────────────────────
// Login body
// ─────────────────────────────────────────────────────────────────────

test('a malformed login body is answered before the limiter and the audit trail', async (t) => {
  const rows: Array<{ name: string; body: unknown; path: string }> = [
    { name: 'username missing', body: { password: 'ClaveErronea1' }, path: 'username' },
    { name: 'username null', body: { username: null, password: 'ClaveErronea1' }, path: 'username' },
    { name: 'username empty', body: { username: '', password: 'ClaveErronea1' }, path: 'username' },
    { name: 'password missing', body: { username: fx.adminUsername }, path: 'password' },
    { name: 'password null', body: { username: fx.adminUsername, password: null }, path: 'password' },
    { name: 'password empty', body: { username: fx.adminUsername, password: '' }, path: 'password' },
    { name: 'username number', body: { username: 123, password: 'ClaveErronea1' }, path: 'username' },
    { name: 'username boolean', body: { username: true, password: 'ClaveErronea1' }, path: 'username' },
    { name: 'username array', body: { username: ['a'], password: 'ClaveErronea1' }, path: 'username' },
    { name: 'username object', body: { username: {}, password: 'ClaveErronea1' }, path: 'username' },
    { name: 'password number', body: { username: fx.adminUsername, password: 123 }, path: 'password' },
    { name: 'password boolean', body: { username: fx.adminUsername, password: true }, path: 'password' },
    { name: 'password array', body: { username: fx.adminUsername, password: ['a'] }, path: 'password' },
    { name: 'password object', body: { username: fx.adminUsername, password: {} }, path: 'password' },
  ];

  for (const row of rows) {
    await t.test(row.name, async () => {
      freshLimiter();
      const before = (await accessEventsFor(fx.adminUsername)).length;
      const res = await call('POST', '/api/auth/login', { body: row.body, ip: nextIp() });
      assertIssue(res, 'body', row.path, LOGIN_REQUIRED);
      assert.deepEqual(store.calls, [], 'the limiter store was not touched');
      assert.equal((await accessEventsFor(fx.adminUsername)).length, before, 'no access event was recorded');
    });
  }

  await t.test('no JSON body', async () => {
    freshLimiter();
    const res = await call('POST', '/api/auth/login', { ip: nextIp() });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
    assert.deepEqual(store.calls, [], 'the limiter store was not touched');
  });

  await t.test('ten malformed requests do not count against the limit', async () => {
    freshLimiter({ LOGIN_RATE_LIMIT_USER_MAX: '3' });
    const ip = nextIp();
    for (const row of rows.slice(0, 10)) {
      const res = await call('POST', '/api/auth/login', { body: row.body, ip });
      assert.equal(res.status, 400);
    }
    for (let i = 0; i < 3; i += 1) {
      const res = await login(fx.adminUsername, `ClaveErronea${i}!`, ip);
      assert.equal(res.status, 401, `attempt ${i + 1} of 3`);
    }
    const blocked = await login(fx.adminUsername, 'ClaveErronea9!', ip);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, LOGIN_RATE_LIMIT_MESSAGE);
  });

  await t.test('string values are still attempts', async () => {
    const cases = [
      { username: '   ', password: 'ClaveErronea1' },
      { username: 'x'.repeat(101), password: 'ClaveErronea1' },
      { username: fx.plainUsername, password: '   ' },
    ];
    for (const body of cases) {
      freshLimiter();
      const ip = nextIp();
      attemptedUsernames.add(String(body.username).slice(0, 100));
      const res = await call('POST', '/api/auth/login', { body, ip });
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Credenciales inválidas');
      assert.ok(store.calls.includes('addFailure'), 'the failure was counted');
      const events = await accessEventsFor(body.username);
      assert.equal(events.filter((e: any) => e.event_type === 'LoginFailed').length, 1, 'one LoginFailed event');
    }
  });

  await t.test('a valid login with an extra field answers the token and the user', async () => {
    freshLimiter();
    const res = await call('POST', '/api/auth/login', {
      body: { username: fx.plainUsername, password: 'TestPass123!', role: 'superadmin' },
      ip: nextIp(),
    });
    assert.equal(res.status, 200);
    assert.equal(typeof res.body.token, 'string');
    assert.equal(res.body.user.username, fx.plainUsername);
    assert.equal(res.body.user.roleName, null);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Own profile
// ─────────────────────────────────────────────────────────────────────

test('the profile edit validates its body', async (t) => {
  const user = await newUser();

  const invalidRows: Array<{ name: string; body: unknown; error: string; path: string }> = [
    { name: 'fullName number', body: { fullName: 5 }, error: FULL_NAME_NOT_TEXT, path: 'fullName' },
    { name: 'fullName boolean', body: { fullName: true }, error: FULL_NAME_NOT_TEXT, path: 'fullName' },
    { name: 'fullName object', body: { fullName: {} }, error: FULL_NAME_NOT_TEXT, path: 'fullName' },
    { name: 'email number', body: { email: 5 }, error: EMAIL_NOT_TEXT, path: 'email' },
    { name: 'title number', body: { title: 5 }, error: TITLE_NOT_TEXT, path: 'title' },
    { name: 'title of 51 characters', body: { title: 'a'.repeat(51) }, error: TITLE_TOO_LONG, path: 'title' },
    { name: 'signatureLabel number', body: { signatureLabel: 5 }, error: SIGNATURE_NOT_TEXT, path: 'signatureLabel' },
    { name: 'signatureLabel of 151 characters', body: { signatureLabel: 'a'.repeat(151) }, error: SIGNATURE_TOO_LONG, path: 'signatureLabel' },
  ];

  for (const row of invalidRows) {
    await t.test(row.name, async () => {
      const before = await userRow(user.id);
      const res = await call('PUT', '/api/auth/me', { token: user.token, body: row.body });
      assertIssue(res, 'body', row.path, row.error);
      const after = await userRow(user.id);
      assert.equal(after.full_name, before.full_name);
      assert.equal(after.email, before.email);
      assert.equal(after.title, before.title);
      assert.equal(after.signature_label, before.signature_label);
      assert.equal(await userEventCount('UserUpdated', user.id), 0, 'no UserUpdated event');
    });
  }

  await t.test('no JSON body', async () => {
    const res = await call('PUT', '/api/auth/me', { token: user.token });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('valid bodies are stored as sent', async () => {
    const withEmail = await call('PUT', '/api/auth/me', { token: user.token, body: { fullName: 'A', email: 'a@correo.test' } });
    assert.equal(withEmail.status, 200);
    let row = await userRow(user.id);
    assert.equal(row.full_name, 'A');
    assert.equal(row.email, 'a@correo.test');

    const signature = await call('PUT', '/api/auth/me', { token: user.token, body: { title: null, signatureLabel: null } });
    assert.equal(signature.status, 200);
    row = await userRow(user.id);
    assert.equal(row.title, null);
    assert.equal(row.signature_label, null);
    assert.equal(row.email, 'a@correo.test', 'the stored email is unchanged when omitted');

    const title50 = await call('PUT', '/api/auth/me', { token: user.token, body: { title: 'a'.repeat(50) } });
    assert.equal(title50.status, 200);
    row = await userRow(user.id);
    assert.equal(row.title, 'a'.repeat(50));
  });

  await t.test('unknown fields are stripped', async () => {
    const res = await call('PUT', '/api/auth/me', {
      token: user.token,
      body: { fullName: 'B', isActive: false, roleId: fx.adminRoleId, username: 'x' },
    });
    assert.equal(res.status, 200);
    const row = await userRow(user.id);
    assert.equal(row.full_name, 'B');
    assert.equal(row.is_active, true);
    assert.equal(row.role_id, null);
    assert.equal(row.username, user.username);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Own password change
// ─────────────────────────────────────────────────────────────────────

test('the password change validates its body', async (t) => {
  const user = await newUser();

  const rows: Array<{ name: string; body: unknown; path: string }> = [
    { name: 'currentPassword missing', body: { newPassword: VALID_PASSWORD }, path: 'currentPassword' },
    { name: 'currentPassword null', body: { currentPassword: null, newPassword: VALID_PASSWORD }, path: 'currentPassword' },
    { name: 'currentPassword empty', body: { currentPassword: '', newPassword: VALID_PASSWORD }, path: 'currentPassword' },
    { name: 'currentPassword number', body: { currentPassword: 123, newPassword: VALID_PASSWORD }, path: 'currentPassword' },
    { name: 'newPassword missing', body: { currentPassword: user.password }, path: 'newPassword' },
    { name: 'newPassword null', body: { currentPassword: user.password, newPassword: null }, path: 'newPassword' },
    { name: 'newPassword empty', body: { currentPassword: user.password, newPassword: '' }, path: 'newPassword' },
    { name: 'newPassword number', body: { currentPassword: user.password, newPassword: 123 }, path: 'newPassword' },
  ];

  for (const row of rows) {
    await t.test(row.name, async () => {
      const before = await userRow(user.id);
      const res = await call('PUT', '/api/auth/me/password', { token: user.token, body: row.body });
      assertIssue(res, 'body', row.path, PASSWORD_CHANGE_REQUIRED);
      const after = await userRow(user.id);
      assert.equal(after.password_hash, before.password_hash, 'the stored hash is unchanged');
      assert.equal(await userEventCount('UserUpdated', user.id), 0, 'no UserUpdated event');
    });
  }

  await t.test('no JSON body', async () => {
    const res = await call('PUT', '/api/auth/me/password', { token: user.token });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('a valid new password is stored and logs in', async () => {
    const res = await call('PUT', '/api/auth/me/password', {
      token: user.token,
      body: { currentPassword: user.password, newPassword: VALID_PASSWORD },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.message, 'Contraseña actualizada');
    freshLimiter();
    const logged = await login(user.username, VALID_PASSWORD, nextIp());
    assert.equal(logged.status, 200);
  });

  await t.test('the current password is never checked by the policy', async () => {
    const short = await newUser();
    await setPasswordHash(short.id, 'Corta');
    const res = await call('PUT', '/api/auth/me/password', {
      token: short.token,
      body: { currentPassword: 'Corta', newPassword: VALID_PASSWORD },
    });
    assert.equal(res.status, 200);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Own avatar
// ─────────────────────────────────────────────────────────────────────

test('the avatar preset and the photo upload are validated', async (t) => {
  const user = await newUser();

  const rows: Array<{ name: string; body: unknown; error: string }> = [
    { name: 'preset missing', body: {}, error: PRESET_REQUIRED },
    { name: 'preset null', body: { preset: null }, error: PRESET_REQUIRED },
    { name: 'preset empty', body: { preset: '' }, error: PRESET_REQUIRED },
    { name: 'preset number', body: { preset: 5 }, error: PRESET_REQUIRED },
    { name: 'preset of 494 characters', body: { preset: 'a'.repeat(494) }, error: PRESET_TOO_LONG },
  ];

  for (const row of rows) {
    await t.test(row.name, async () => {
      const before = await userRow(user.id);
      const res = await call('PUT', '/api/auth/me/avatar', { token: user.token, body: row.body });
      assertIssue(res, 'body', 'preset', row.error);
      const after = await userRow(user.id);
      assert.equal(after.avatar_url, before.avatar_url, 'avatar_url is unchanged');
    });
  }

  await t.test('a valid preset is stored', async () => {
    const res = await call('PUT', '/api/auth/me/avatar', { token: user.token, body: { preset: 'owl' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.avatarUrl, 'preset:owl');
  });

  await t.test('an upload without a photo is refused', async () => {
    const multipart = await upload('/api/auth/me/avatar/upload', { token: user.token, fields: { note: 'sin foto' } });
    assertIssue(multipart, 'body', 'photo', PHOTO_REQUIRED);

    const json = await call('POST', '/api/auth/me/avatar/upload', { token: user.token, body: { photo: 'x' } });
    assertIssue(json, 'body', 'photo', PHOTO_REQUIRED);
  });

  await t.test('a photo of another type is refused without writing a file', async () => {
    const before = avatarFiles();
    const pdf = new File([new Uint8Array(64)], 'doc.pdf', { type: 'application/pdf' });
    const res = await upload('/api/auth/me/avatar/upload', { token: user.token, parts: [{ field: 'photo', file: pdf }] });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, PHOTO_TYPE_INVALID);
    assertNoIssues(res);
    assert.deepEqual(avatarFiles(), before, 'no file was written');
  });

  await t.test('a valid PNG is stored', async () => {
    const png = new File([new Uint8Array(64)], 'photo.png', { type: 'image/png' });
    const res = await upload('/api/auth/me/avatar/upload', { token: user.token, parts: [{ field: 'photo', file: png }] });
    assert.equal(res.status, 200);
    assert.ok(String(res.body.avatarUrl).startsWith('/api/uploads/avatars/'));
    createdFiles.push(String(res.body.avatarUrl));
  });
});

// ─────────────────────────────────────────────────────────────────────
// Ids and the user list filter
// ─────────────────────────────────────────────────────────────────────

test('path ids and the user list filter are validated', async (t) => {
  const target = await newUser();

  await t.test('user routes refuse an id that is not a positive integer', async () => {
    for (const bad of ['abc', '0', '1.5']) {
      const put = await call('PUT', `/api/users/${bad}`, {
        token: fx.adminToken,
        body: { email: VALID_EMAIL, fullName: 'Cambio' },
      });
      assertIssue(put, 'params', 'id', ID_INVALID);

      const del = await call('DELETE', `/api/users/${bad}`, { token: fx.adminToken });
      assertIssue(del, 'params', 'id', ID_INVALID);

      const courses = await call('PUT', `/api/users/${bad}/courses`, {
        token: fx.adminToken,
        body: { academicYearId: fx.academicYearId, courseIds: [fx.courseId] },
      });
      assertIssue(courses, 'params', 'id', ID_INVALID);

      const modules = await call('PUT', `/api/users/${bad}/modules`, {
        token: fx.adminToken,
        body: { moduleKeys: ['students'] },
      });
      assertIssue(modules, 'params', 'id', ID_INVALID);
    }

    const row = await userRow(target.id);
    assert.equal(row.full_name, `Test ${target.username}`);
    assert.deepEqual(await courseIdsOfUser(target.id, fx.academicYearId), []);
    assert.deepEqual(await moduleKeysOfUser(target.id), []);
    assert.equal(await userEventCount('UserUpdated', target.id), 0);
  });

  await t.test('role routes refuse an id that is not a positive integer', async () => {
    const put = await call('PUT', '/api/roles/abc', { token: fx.superToken, body: { name: 'otro' } });
    assertIssue(put, 'params', 'id', ID_INVALID);

    const del = await call('DELETE', '/api/roles/abc', { token: fx.superToken });
    assertIssue(del, 'params', 'id', ID_INVALID);

    const get = await call('GET', '/api/roles/permissions/abc', { token: fx.superToken });
    assertIssue(get, 'params', 'roleId', ID_INVALID);

    const putPerms = await call('PUT', '/api/roles/permissions/abc', { token: fx.superToken, body: [] });
    assertIssue(putPerms, 'params', 'roleId', ID_INVALID);
  });

  await t.test('a non-superadmin is refused before the validation', async () => {
    const res = await call('PUT', '/api/roles/abc', { token: fx.limitedToken, body: { name: 'otro' } });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, SUPERADMIN_ONLY);
  });

  await t.test('a valid id that does not exist keeps its 404', async () => {
    const user = await call('PUT', '/api/users/99999999', { token: fx.adminToken, body: { email: VALID_EMAIL } });
    assert.equal(user.status, 404);
    assert.equal(user.body.error, 'Usuario no encontrado');
    assertNoIssues(user);

    const role = await call('PUT', '/api/roles/99999999', { token: fx.superToken, body: { description: 'x' } });
    assert.equal(role.status, 404);
    assert.equal(role.body.error, 'Rol no encontrado');
    assertNoIssues(role);
  });

  await t.test('an academic_year_id that is not a positive integer is refused', async () => {
    for (const bad of ['abc', '0', '-1', '1.5', '12abc']) {
      const res = await call('GET', `/api/users?academic_year_id=${bad}`, { token: fx.adminToken });
      assertIssue(res, 'query', 'academic_year_id', ACADEMIC_YEAR_QUERY_INVALID);
    }
  });

  await t.test('an empty filter and no filter list every user without courses', async () => {
    const empty = await call('GET', '/api/users?academic_year_id=', { token: fx.adminToken });
    assert.equal(empty.status, 200);
    assert.ok(empty.body.length > 0);
    for (const row of empty.body) assert.deepEqual(row.courseIds, []);

    const none = await call('GET', '/api/users', { token: fx.adminToken });
    assert.equal(none.status, 200);
    for (const row of none.body) assert.deepEqual(row.courseIds, []);
  });

  await t.test('a repeated filter uses its first value', async () => {
    const scoped = await newUser();
    await AppDataSource.query(
      `INSERT INTO user_courses (user_id, course_id, academic_year_id) VALUES ($1, $2, $3)`,
      [scoped.id, fx.courseId, fx.academicYearId],
    );
    const res = await call(
      'GET',
      `/api/users?academic_year_id=${fx.academicYearId}&academic_year_id=abc`,
      { token: fx.adminToken },
    );
    assert.equal(res.status, 200);
    const row = res.body.find((u: any) => u.id === scoped.id);
    assert.deepEqual(row.courseIds, [fx.courseId]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// User creation
// ─────────────────────────────────────────────────────────────────────

test('the user creation body is validated', async (t) => {
  const validBody = () => ({
    username: uniqueName(TEST_USER_PREFIX),
    password: VALID_PASSWORD,
    fullName: 'Ana Perez',
    email: VALID_EMAIL,
    roleId: fx.adminRoleId,
    institutionId: null,
    title: null,
    signatureLabel: null,
  });

  const rows: Array<{ name: string; patch: Record<string, unknown>; error: string; path: string; superadmin?: boolean }> = [
    { name: 'username missing', patch: { username: undefined }, error: USERNAME_REQUIRED, path: 'username' },
    { name: 'username null', patch: { username: null }, error: USERNAME_REQUIRED, path: 'username' },
    { name: 'username number', patch: { username: 5 }, error: USERNAME_REQUIRED, path: 'username' },
    { name: 'username empty', patch: { username: '' }, error: USERNAME_REQUIRED, path: 'username' },
    { name: 'username blank', patch: { username: '   ' }, error: USERNAME_REQUIRED, path: 'username' },
    { name: 'username of 101 characters', patch: { username: 'a'.repeat(101) }, error: USERNAME_TOO_LONG, path: 'username' },
    { name: 'password missing', patch: { password: undefined }, error: PASSWORD_REQUIRED, path: 'password' },
    { name: 'password null', patch: { password: null }, error: PASSWORD_REQUIRED, path: 'password' },
    { name: 'password number', patch: { password: 5 }, error: PASSWORD_REQUIRED, path: 'password' },
    { name: 'password empty', patch: { password: '' }, error: PASSWORD_REQUIRED, path: 'password' },
    { name: 'roleId string', patch: { roleId: '3' }, error: ROLE_ID_INVALID, path: 'roleId' },
    { name: 'roleId zero', patch: { roleId: 0 }, error: ROLE_ID_INVALID, path: 'roleId' },
    { name: 'roleId decimal', patch: { roleId: 1.5 }, error: ROLE_ID_INVALID, path: 'roleId' },
    { name: 'institutionId string', patch: { institutionId: '3' }, error: INSTITUTION_ID_INVALID, path: 'institutionId', superadmin: true },
    { name: 'institutionId zero', patch: { institutionId: 0 }, error: INSTITUTION_ID_INVALID, path: 'institutionId', superadmin: true },
    { name: 'fullName number', patch: { fullName: 5 }, error: FULL_NAME_NOT_TEXT, path: 'fullName' },
    { name: 'email number', patch: { email: 5 }, error: EMAIL_NOT_TEXT, path: 'email' },
    { name: 'title number', patch: { title: 5 }, error: TITLE_NOT_TEXT, path: 'title' },
    { name: 'title of 51 characters', patch: { title: 'a'.repeat(51) }, error: TITLE_TOO_LONG, path: 'title' },
    { name: 'signatureLabel number', patch: { signatureLabel: 5 }, error: SIGNATURE_NOT_TEXT, path: 'signatureLabel' },
    { name: 'signatureLabel of 151 characters', patch: { signatureLabel: 'a'.repeat(151) }, error: SIGNATURE_TOO_LONG, path: 'signatureLabel' },
  ];

  for (const row of rows) {
    await t.test(row.name, async () => {
      const body: any = { ...validBody(), ...row.patch };
      if (row.patch.username === undefined && 'username' in row.patch) delete body.username;
      if (row.patch.password === undefined && 'password' in row.patch) delete body.password;
      if (row.superadmin) body.institutionId = row.patch.institutionId;

      const createdBefore = await institutionEventCount('UserCreated', fx.institutionId);
      const res = await call('POST', '/api/users', {
        token: row.superadmin ? fx.superToken : fx.adminToken,
        institutionId: row.superadmin ? fx.institutionId : undefined,
        body,
      });
      assertIssue(res, 'body', row.path, row.error);
      assert.equal(await userCountByUsername(body.username), 0, 'no user was created');
      assert.equal(await institutionEventCount('UserCreated', fx.institutionId), createdBefore, 'no UserCreated event');
    });
  }

  await t.test('no JSON body', async () => {
    const res = await call('POST', '/api/users', { token: fx.adminToken });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('the dialog body is stored in the institution of the admin', async () => {
    const body = { ...validBody(), fullName: '', institutionId: null };
    const res = await call('POST', '/api/users', { token: fx.adminToken, body });
    assert.equal(res.status, 201);
    const row = await userRow(Number(res.body.id));
    assert.equal(row.institution_id, fx.institutionId);
    assert.equal(row.full_name, '');
    assert.equal(row.email, VALID_EMAIL);
    assert.equal(row.role_id, fx.adminRoleId);
    assert.equal(row.title, null);
    assert.equal(row.signature_label, null);
  });

  await t.test('unknown fields are stripped', async () => {
    const body = { ...validBody(), isActive: false, deletedAt: '2026-01-01', avatarUrl: '/api/uploads/avatars/x.png' };
    const res = await call('POST', '/api/users', { token: fx.adminToken, body });
    assert.equal(res.status, 201);
    const row = await userRow(Number(res.body.id));
    assert.equal(row.is_active, true);
    assert.equal(row.deleted_at, null);
    assert.equal(row.avatar_url, null);
  });
});

// ─────────────────────────────────────────────────────────────────────
// User edit
// ─────────────────────────────────────────────────────────────────────

test('the user edit body is validated', async (t) => {
  const target = await newUser();
  const validBody = () => ({ email: VALID_EMAIL });

  const rows: Array<{ name: string; patch: Record<string, unknown>; error: string; path: string }> = [
    { name: 'password number', patch: { password: 5 }, error: PASSWORD_NOT_TEXT, path: 'password' },
    { name: 'password object', patch: { password: {} }, error: PASSWORD_NOT_TEXT, path: 'password' },
    { name: 'roleId string', patch: { roleId: '3' }, error: ROLE_ID_INVALID, path: 'roleId' },
    { name: 'roleId zero', patch: { roleId: 0 }, error: ROLE_ID_INVALID, path: 'roleId' },
    { name: 'isActive string', patch: { isActive: 'false' }, error: IS_ACTIVE_INVALID, path: 'isActive' },
    { name: 'isActive number', patch: { isActive: 1 }, error: IS_ACTIVE_INVALID, path: 'isActive' },
    { name: 'isActive null', patch: { isActive: null }, error: IS_ACTIVE_INVALID, path: 'isActive' },
    { name: 'fullName number', patch: { fullName: 5 }, error: FULL_NAME_NOT_TEXT, path: 'fullName' },
    { name: 'email number', patch: { email: 5 }, error: EMAIL_NOT_TEXT, path: 'email' },
    { name: 'title number', patch: { title: 5 }, error: TITLE_NOT_TEXT, path: 'title' },
    { name: 'title of 51 characters', patch: { title: 'a'.repeat(51) }, error: TITLE_TOO_LONG, path: 'title' },
    { name: 'signatureLabel number', patch: { signatureLabel: 5 }, error: SIGNATURE_NOT_TEXT, path: 'signatureLabel' },
    { name: 'signatureLabel of 151 characters', patch: { signatureLabel: 'a'.repeat(151) }, error: SIGNATURE_TOO_LONG, path: 'signatureLabel' },
  ];

  for (const row of rows) {
    await t.test(row.name, async () => {
      const before = await userRow(target.id);
      const res = await call('PUT', `/api/users/${target.id}`, {
        token: fx.adminToken,
        body: { ...validBody(), ...row.patch },
      });
      assertIssue(res, 'body', row.path, row.error);
      const after = await userRow(target.id);
      assert.equal(after.password_hash, before.password_hash);
      assert.equal(after.role_id, before.role_id);
      assert.equal(after.is_active, before.is_active);
      assert.equal(after.full_name, before.full_name);
      assert.equal(after.title, before.title);
      assert.equal(after.signature_label, before.signature_label);
      assert.equal(await userEventCount('UserUpdated', target.id), 0, 'no UserUpdated event');
    });
  }

  await t.test('no JSON body', async () => {
    const res = await call('PUT', `/api/users/${target.id}`, { token: fx.adminToken });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('an empty or null password means no change', async () => {
    const before = await userRow(target.id);
    for (const password of ['', null]) {
      const res = await call('PUT', `/api/users/${target.id}`, { token: fx.adminToken, body: { email: VALID_EMAIL, password } });
      assert.equal(res.status, 200);
    }
    const after = await userRow(target.id);
    assert.equal(after.password_hash, before.password_hash, 'the stored hash is unchanged');
  });

  await t.test('the dialog body is stored as sent', async () => {
    const res = await call('PUT', `/api/users/${target.id}`, {
      token: fx.adminToken,
      body: { email: VALID_EMAIL, roleId: null, title: null },
    });
    assert.equal(res.status, 200);
    const row = await userRow(target.id);
    assert.equal(row.email, VALID_EMAIL);
    assert.equal(row.role_id, null);
    assert.equal(row.title, null);
  });

  await t.test('unknown fields are stripped', async () => {
    const before = await userRow(target.id);
    const res = await call('PUT', `/api/users/${target.id}`, {
      token: fx.adminToken,
      body: { email: VALID_EMAIL, username: 'otro', institutionId: fx.otherInstitutionId },
    });
    assert.equal(res.status, 200);
    const after = await userRow(target.id);
    assert.equal(after.username, before.username);
    assert.equal(after.institution_id, before.institution_id);
  });
});

// ─────────────────────────────────────────────────────────────────────
// User course assignment
// ─────────────────────────────────────────────────────────────────────

test('the course assignment body is validated', async (t) => {
  const target = await newUser();
  const validBody = () => ({ academicYearId: fx.academicYearId, courseIds: [fx.courseId] });

  const seeded = await call('PUT', `/api/users/${target.id}/courses`, { token: fx.adminToken, body: validBody() });
  assert.equal(seeded.status, 200);
  assert.deepEqual(await courseIdsOfUser(target.id, fx.academicYearId), [fx.courseId]);

  const rows: Array<{ name: string; patch: Record<string, unknown>; drop?: string; error: string; path: string }> = [
    { name: 'academicYearId missing', patch: {}, drop: 'academicYearId', error: ACADEMIC_YEAR_ID_INVALID, path: 'academicYearId' },
    { name: 'academicYearId string', patch: { academicYearId: '5' }, error: ACADEMIC_YEAR_ID_INVALID, path: 'academicYearId' },
    { name: 'academicYearId zero', patch: { academicYearId: 0 }, error: ACADEMIC_YEAR_ID_INVALID, path: 'academicYearId' },
    { name: 'academicYearId decimal', patch: { academicYearId: 1.5 }, error: ACADEMIC_YEAR_ID_INVALID, path: 'academicYearId' },
    { name: 'courseIds missing', patch: {}, drop: 'courseIds', error: COURSE_IDS_INVALID, path: 'courseIds' },
    { name: 'courseIds null', patch: { courseIds: null }, error: COURSE_IDS_INVALID, path: 'courseIds' },
    { name: 'courseIds string', patch: { courseIds: '1,2' }, error: COURSE_IDS_INVALID, path: 'courseIds' },
    { name: 'courseIds object', patch: { courseIds: {} }, error: COURSE_IDS_INVALID, path: 'courseIds' },
    { name: 'courseIds item string', patch: { courseIds: ['5'] }, error: COURSE_IDS_INVALID, path: 'courseIds.0' },
    { name: 'courseIds item zero', patch: { courseIds: [0] }, error: COURSE_IDS_INVALID, path: 'courseIds.0' },
    { name: 'courseIds item decimal', patch: { courseIds: [1.5] }, error: COURSE_IDS_INVALID, path: 'courseIds.0' },
  ];

  for (const row of rows) {
    await t.test(row.name, async () => {
      const body: any = { ...validBody(), ...row.patch };
      if (row.drop) delete body[row.drop];
      const eventsBefore = await userEventCount('UserCoursesChanged', target.id);
      const res = await call('PUT', `/api/users/${target.id}/courses`, { token: fx.adminToken, body });
      assertIssue(res, 'body', row.path, row.error);
      assert.deepEqual(await courseIdsOfUser(target.id, fx.academicYearId), [fx.courseId], 'the assignments are unchanged');
      assert.equal(await userEventCount('UserCoursesChanged', target.id), eventsBefore, 'no UserCoursesChanged event');
    });
  }

  await t.test('an explicit empty list clears the assignments', async () => {
    const res = await call('PUT', `/api/users/${target.id}/courses`, {
      token: fx.adminToken,
      body: { academicYearId: fx.academicYearId, courseIds: [] },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await courseIdsOfUser(target.id, fx.academicYearId), []);
  });

  await t.test('a repeated id is stored once', async () => {
    const res = await call('PUT', `/api/users/${target.id}/courses`, {
      token: fx.adminToken,
      body: { academicYearId: fx.academicYearId, courseIds: [fx.courseId, fx.courseId] },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await courseIdsOfUser(target.id, fx.academicYearId), [fx.courseId]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// User module assignment
// ─────────────────────────────────────────────────────────────────────

test('the module assignment body is validated', async (t) => {
  const target = await newUser();
  const seeded = await call('PUT', `/api/users/${target.id}/modules`, { token: fx.adminToken, body: { moduleKeys: ['students'] } });
  assert.equal(seeded.status, 200);

  const rows: Array<{ name: string; body: any; error: string; path: string; userId?: number }> = [
    { name: 'moduleKeys missing', body: {}, error: MODULE_KEYS_INVALID, path: 'moduleKeys' },
    { name: 'moduleKeys null', body: { moduleKeys: null }, error: MODULE_KEYS_INVALID, path: 'moduleKeys' },
    { name: 'moduleKeys string', body: { moduleKeys: 'admin' }, error: MODULE_KEYS_INVALID, path: 'moduleKeys' },
    { name: 'an unknown key', body: { moduleKeys: ['no-existe'] }, error: 'Módulo(s) inválido(s): no-existe', path: 'moduleKeys' },
    { name: 'several invalid items', body: { moduleKeys: ['absences', 'x', 5] }, error: 'Módulo(s) inválido(s): x, 5', path: 'moduleKeys' },
    { name: 'a key outside the whitelist', body: { moduleKeys: ['citation-reasons'] }, error: 'Módulo(s) inválido(s): citation-reasons', path: 'moduleKeys' },
    { name: 'the shape is checked before the lookup', body: { moduleKeys: ['no-existe'] }, error: 'Módulo(s) inválido(s): no-existe', path: 'moduleKeys', userId: 99999999 },
  ];

  for (const row of rows) {
    await t.test(row.name, async () => {
      const eventsBefore = await userEventCount('UserModulesChanged', target.id);
      const res = await call('PUT', `/api/users/${row.userId ?? target.id}/modules`, { token: fx.adminToken, body: row.body });
      assertIssue(res, 'body', row.path, row.error);
      assert.deepEqual(await moduleKeysOfUser(target.id), ['students'], 'the modules are unchanged');
      assert.equal(await userEventCount('UserModulesChanged', target.id), eventsBefore, 'no UserModulesChanged event');
    });
  }

  await t.test('an empty list and repeated keys are stored as today', async () => {
    const empty = await call('PUT', `/api/users/${target.id}/modules`, { token: fx.adminToken, body: { moduleKeys: [] } });
    assert.equal(empty.status, 200);
    assert.deepEqual(await moduleKeysOfUser(target.id), []);

    const repeated = await call('PUT', `/api/users/${target.id}/modules`, {
      token: fx.adminToken,
      body: { moduleKeys: ['students', 'absences', 'absences'] },
    });
    assert.equal(repeated.status, 200);
    assert.deepEqual(await moduleKeysOfUser(target.id), ['absences', 'students']);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Role body
// ─────────────────────────────────────────────────────────────────────

test('the role body is validated and normalized', async (t) => {
  const created = await call('POST', '/api/roles', { token: fx.superToken, body: { name: uniqueName(TEST_ROLE_PREFIX) } });
  assert.equal(created.status, 201);
  const roleId = Number(created.body.id);

  const createRows: Array<{ name: string; patch: Record<string, unknown>; drop?: string }> = [
    { name: 'create without a name', patch: {}, drop: 'name' },
    { name: 'create with a null name', patch: { name: null } },
    { name: 'create with a number name', patch: { name: 5 } },
    { name: 'create with an empty name', patch: { name: '' } },
    { name: 'create with a blank name', patch: { name: '   ' } },
  ];

  for (const row of createRows) {
    await t.test(row.name, async () => {
      const body: any = { name: uniqueName(TEST_ROLE_PREFIX), ...row.patch };
      if (row.drop) delete body[row.drop];
      const res = await call('POST', '/api/roles', { token: fx.superToken, body });
      assertIssue(res, 'body', 'name', ROLE_NAME_REQUIRED);
    });
  }

  const updateRows: Array<{ name: string; body: unknown; error: string; path: string }> = [
    { name: 'update with a null name', body: { name: null }, error: ROLE_NAME_REQUIRED, path: 'name' },
    { name: 'update with a number name', body: { name: 5 }, error: ROLE_NAME_REQUIRED, path: 'name' },
    { name: 'update with an empty name', body: { name: '' }, error: ROLE_NAME_REQUIRED, path: 'name' },
    { name: 'update with a blank name', body: { name: '   ' }, error: ROLE_NAME_REQUIRED, path: 'name' },
    { name: 'a name of 51 characters after trim', body: { name: `  ${'a'.repeat(51)}  ` }, error: ROLE_NAME_TOO_LONG, path: 'name' },
    { name: 'a number description', body: { description: 5 }, error: DESCRIPTION_NOT_TEXT, path: 'description' },
    { name: 'a string isActive', body: { isActive: 'false' }, error: IS_ACTIVE_INVALID, path: 'isActive' },
    { name: 'a number isActive', body: { isActive: 0 }, error: IS_ACTIVE_INVALID, path: 'isActive' },
  ];

  for (const row of updateRows) {
    await t.test(row.name, async () => {
      const before = await roleRow(roleId);
      const res = await call('PUT', `/api/roles/${roleId}`, { token: fx.superToken, body: row.body });
      assertIssue(res, 'body', row.path, row.error);
      const after = await roleRow(roleId);
      assert.equal(after.name, before.name);
      assert.equal(after.description, before.description);
      assert.equal(after.is_active, before.is_active);
    });
  }

  await t.test('the superadmin role is validated before its protection', async () => {
    for (const body of [{ isActive: 'false' }, { isActive: 0 }]) {
      const res = await call('PUT', `/api/roles/${fx.superadminRoleId}`, { token: fx.superToken, body });
      assertIssue(res, 'body', 'isActive', IS_ACTIVE_INVALID);
    }
    const row = await roleRow(fx.superadminRoleId);
    assert.equal(row.is_active, true);
  });

  await t.test('a name is trimmed and lowercased', async () => {
    const rawCreate = uniqueName('__TEST_UAV_ROLE_Docente_X_');
    const created2 = await call('POST', '/api/roles', { token: fx.superToken, body: { name: `  ${rawCreate}  ` } });
    assert.equal(created2.status, 201);
    assert.equal(created2.body.name, rawCreate.toLowerCase());

    const rawUpdate = uniqueName('__TEST_UAV_ROLE_Docente_Y_');
    const updated = await call('PUT', `/api/roles/${roleId}`, { token: fx.superToken, body: { name: `  ${rawUpdate}  ` } });
    assert.equal(updated.status, 200);
    assert.equal((await roleRow(roleId)).name, rawUpdate.toLowerCase());
  });

  await t.test('a soft delete cannot be smuggled through the body', async () => {
    const superadminBefore = await roleRow(fx.superadminRoleId);
    const superadmin = await call('PUT', `/api/roles/${fx.superadminRoleId}`, {
      token: fx.superToken,
      body: { deletedAt: '2026-01-01' },
    });
    assert.equal(superadmin.status, 200);
    assert.equal((await roleRow(fx.superadminRoleId)).deleted_at, null);

    const normal = await call('PUT', `/api/roles/${roleId}`, {
      token: fx.superToken,
      body: { deletedAt: '2026-01-01', description: 'x' },
    });
    assert.equal(normal.status, 200);
    const row = await roleRow(roleId);
    assert.equal(row.deleted_at, null);
    assert.equal(row.description, 'x');

    await AppDataSource.query(`UPDATE roles SET description = $1 WHERE id = $2`, [superadminBefore.description, fx.superadminRoleId]);
  });

  await t.test('no JSON body', async () => {
    const res = await call('POST', '/api/roles', { token: fx.superToken });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('the superadmin role accepts a description', async () => {
    const before = await roleRow(fx.superadminRoleId);
    const res = await call('PUT', `/api/roles/${fx.superadminRoleId}`, { token: fx.superToken, body: { description: 'x' } });
    assert.equal(res.status, 200);
    assert.equal((await roleRow(fx.superadminRoleId)).description, 'x');
    await AppDataSource.query(`UPDATE roles SET description = $1 WHERE id = $2`, [before.description, fx.superadminRoleId]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Role permissions
// ─────────────────────────────────────────────────────────────────────

test('the role permissions body is validated', async (t) => {
  const role = await call('POST', '/api/roles', { token: fx.superToken, body: { name: uniqueName(TEST_ROLE_PREFIX) } });
  assert.equal(role.status, 201);
  const roleId = Number(role.body.id);

  const validItem = (resource: string) => ({
    resource,
    canRead: true,
    canCreate: false,
    canUpdate: false,
    canDelete: false,
  });

  await t.test('a body that is not a list is refused', async () => {
    // A bare JSON string never reaches the router: the parser refuses it first.
    for (const body of [undefined, {}]) {
      const res = await call('PUT', `/api/roles/permissions/${roleId}`, { token: fx.superToken, body });
      assertIssue(res, 'body', '', PERMISSIONS_NOT_LIST);
    }
  });

  await t.test('an item without a usable resource is refused', async () => {
    const bads: any[] = [{ resource: undefined }, { resource: '' }, { resource: '   ' }, { resource: 5 }];
    for (const patch of bads) {
      const item: any = { ...validItem('students'), ...patch };
      if (patch.resource === undefined) delete item.resource;
      const res = await call('PUT', `/api/roles/permissions/${roleId}`, { token: fx.superToken, body: [item] });
      assertIssue(res, 'body', '0.resource', RESOURCE_REQUIRED);
    }
  });

  await t.test('a resource of 101 characters is refused', async () => {
    const res = await call('PUT', `/api/roles/permissions/${roleId}`, {
      token: fx.superToken,
      body: [validItem('a'.repeat(101))],
    });
    assertIssue(res, 'body', '0.resource', RESOURCE_TOO_LONG);
  });

  await t.test('a flag that is not a boolean is refused', async () => {
    const flags = ['canRead', 'canCreate', 'canUpdate', 'canDelete'];
    for (const flag of flags) {
      for (const value of [undefined, 'true', 1]) {
        const item: any = { ...validItem('students') };
        if (value === undefined) delete item[flag];
        else item[flag] = value;
        const res = await call('PUT', `/api/roles/permissions/${roleId}`, { token: fx.superToken, body: [item] });
        assertIssue(res, 'body', `0.${flag}`, `${flag} debe ser true o false`);
      }
    }
  });

  await t.test('a second invalid item leaves the first one unwritten', async () => {
    const res = await call('PUT', `/api/roles/permissions/${roleId}`, {
      token: fx.superToken,
      body: [validItem('students'), { ...validItem('absences'), canRead: 'true' }],
    });
    assertIssue(res, 'body', '1.canRead', 'canRead debe ser true o false');
    assert.deepEqual(await permissionsOf(roleId), [], 'no permission was upserted');
  });

  await t.test('an empty list answers the current permissions', async () => {
    const res = await call('PUT', `/api/roles/permissions/${roleId}`, { token: fx.superToken, body: [] });
    assert.equal(res.status, 200);
    assert.deepEqual(await permissionsOf(roleId), []);
  });

  await t.test('the rows of a read sent back are accepted', async () => {
    const written = await call('PUT', `/api/roles/permissions/${roleId}`, {
      token: fx.superToken,
      body: [validItem('students'), validItem('absences')],
    });
    assert.equal(written.status, 200);

    const read = await call('GET', `/api/roles/permissions/${roleId}`, { token: fx.superToken });
    assert.equal(read.status, 200);

    const sentBack = await call('PUT', `/api/roles/permissions/${roleId}`, { token: fx.superToken, body: read.body });
    assert.equal(sentBack.status, 200);
    assert.deepEqual(await permissionsOf(roleId), await permissionsOf(roleId));
    const resources = (await permissionsOf(roleId)).map((p: any) => p.resource);
    assert.deepEqual(resources, ['absences', 'students']);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Message template
// ─────────────────────────────────────────────────────────────────────

test('the message template body is validated', async (t) => {
  const user = await newUser();
  const actionKey = `testaction_${TEST_ACTION_SUFFIX}`;

  const rows: Array<{ name: string; patch: Record<string, unknown>; drop?: string; error: string; path: string }> = [
    { name: 'template missing', patch: {}, drop: 'template', error: TEMPLATE_REQUIRED, path: 'template' },
    { name: 'template null', patch: { template: null }, error: TEMPLATE_REQUIRED, path: 'template' },
    { name: 'template number', patch: { template: 5 }, error: TEMPLATE_REQUIRED, path: 'template' },
    { name: 'template empty', patch: { template: '' }, error: TEMPLATE_REQUIRED, path: 'template' },
    { name: 'template blank', patch: { template: '   ' }, error: TEMPLATE_REQUIRED, path: 'template' },
    { name: 'actionKey missing', patch: {}, drop: 'actionKey', error: 'Acción inválida: undefined', path: 'actionKey' },
    { name: 'actionKey number', patch: { actionKey: 5 }, error: 'Acción inválida: 5', path: 'actionKey' },
  ];

  for (const row of rows) {
    await t.test(row.name, async () => {
      const body: any = { actionKey, template: 'hola', ...row.patch };
      if (row.drop) delete body[row.drop];
      const res = await call('PUT', '/api/notification-templates', { token: user.token, body });
      assertIssue(res, 'body', row.path, row.error);
      assert.equal(await templateOf(user.id, actionKey), null, 'no template was written');
      assert.equal(await userEventCount('UserMessageTemplateChanged', user.id), 0, 'no event was recorded');
    });
  }

  await t.test('no JSON body', async () => {
    const res = await call('PUT', '/api/notification-templates', { token: user.token });
    assertIssue(res, 'body', '', BODY_NOT_OBJECT);
  });

  await t.test('the template is stored as sent', async () => {
    const res = await call('PUT', '/api/notification-templates', {
      token: user.token,
      body: { actionKey, template: '  hola  ' },
    });
    assert.equal(res.status, 200);
    assert.equal(await templateOf(user.id, actionKey), '  hola  ');
  });

  await t.test('a userId in the body writes for the caller only', async () => {
    const other = await newUser();
    const res = await call('PUT', '/api/notification-templates', {
      token: user.token,
      body: { actionKey, template: 'x', userId: other.id },
    });
    assert.equal(res.status, 200);
    assert.equal(await templateOf(user.id, actionKey), 'x');
    assert.equal(await templateOf(other.id, actionKey), null);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Email
// ─────────────────────────────────────────────────────────────────────

test('the email is required and well formed', async (t) => {
  const invalid = ['ana', 'ana@', '@correo.test', 'ana@correo', 'ana @correo.test', ' ana@correo.test', 'ana@@correo.test'];
  const blank: Array<[string, unknown]> = [['null', null], ['empty', ''], ['blank', '   ']];

  for (const email of invalid) {
    await t.test(`an address that is not one: ${JSON.stringify(email)}`, async () => {
      const target = await newUser();
      const createdBefore = await institutionEventCount('UserCreated', fx.institutionId);

      const create = await call('POST', '/api/users', {
        token: fx.adminToken,
        body: { username: uniqueName(TEST_USER_PREFIX), password: VALID_PASSWORD, email, roleId: fx.adminRoleId },
      });
      assertIssue(create, 'body', 'email', EMAIL_INVALID);
      assert.equal(await institutionEventCount('UserCreated', fx.institutionId), createdBefore, 'no UserCreated event');

      const edit = await call('PUT', `/api/users/${target.id}`, { token: fx.adminToken, body: { email } });
      assertIssue(edit, 'body', 'email', EMAIL_INVALID);
      assert.equal(await userEventCount('UserUpdated', target.id), 0, 'no UserUpdated event');

      const profile = await call('PUT', '/api/auth/me', { token: target.token, body: { email } });
      assertIssue(profile, 'body', 'email', EMAIL_INVALID);
      assert.equal(await userEventCount('UserUpdated', target.id), 0, 'no UserUpdated event');
    });
  }

  for (const [label, value] of blank) {
    await t.test(`a ${label} email`, async () => {
      const target = await newUser();
      const create = await call('POST', '/api/users', {
        token: fx.adminToken,
        body: { username: uniqueName(TEST_USER_PREFIX), password: VALID_PASSWORD, email: value, roleId: fx.adminRoleId },
      });
      assertIssue(create, 'body', 'email', EMAIL_REQUIRED);

      const edit = await call('PUT', `/api/users/${target.id}`, { token: fx.adminToken, body: { email: value } });
      assertIssue(edit, 'body', 'email', EMAIL_REQUIRED);

      const profile = await call('PUT', '/api/auth/me', { token: target.token, body: { email: value } });
      assertIssue(profile, 'body', 'email', EMAIL_REQUIRED);
    });
  }

  await t.test('a missing email on the user routes', async () => {
    const target = await newUser();
    const create = await call('POST', '/api/users', {
      token: fx.adminToken,
      body: { username: uniqueName(TEST_USER_PREFIX), password: VALID_PASSWORD, roleId: fx.adminRoleId },
    });
    assertIssue(create, 'body', 'email', EMAIL_REQUIRED);

    const edit = await call('PUT', `/api/users/${target.id}`, { token: fx.adminToken, body: { fullName: 'X' } });
    assertIssue(edit, 'body', 'email', EMAIL_REQUIRED);
  });

  await t.test('a valid address is stored exactly as sent', async () => {
    const email = 'Ana.Perez+lista@colegio.edu.ec';
    const target = await newUser();

    const create = await call('POST', '/api/users', {
      token: fx.adminToken,
      body: { username: uniqueName(TEST_USER_PREFIX), password: VALID_PASSWORD, email, roleId: fx.adminRoleId },
    });
    assert.equal(create.status, 201);
    assert.equal((await userRow(Number(create.body.id))).email, email);

    const edit = await call('PUT', `/api/users/${target.id}`, { token: fx.adminToken, body: { email } });
    assert.equal(edit.status, 200);
    assert.equal((await userRow(target.id)).email, email);

    const profile = await call('PUT', '/api/auth/me', { token: target.token, body: { email } });
    assert.equal(profile.status, 200);
    assert.equal((await userRow(target.id)).email, email);
  });

  await t.test('a stored invalid or missing email has to be fixed on the next edit', async () => {
    const invalidUser = await createUserBySql({
      username: uniqueName(TEST_USER_PREFIX),
      password: VALID_PASSWORD,
      institutionId: fx.institutionId,
      email: 'invalido',
    });
    const nullUser = await createUserBySql({
      username: uniqueName(TEST_USER_PREFIX),
      password: VALID_PASSWORD,
      institutionId: fx.institutionId,
      email: null,
    });
    const invalidRow = await userRow(invalidUser);
    const nullRow = await userRow(nullUser);

    const refusedInvalid = await call('PUT', `/api/users/${invalidUser}`, {
      token: fx.adminToken,
      body: { email: 'invalido', fullName: 'X' },
    });
    assertIssue(refusedInvalid, 'body', 'email', EMAIL_INVALID);

    const refusedNull = await call('PUT', `/api/users/${nullUser}`, {
      token: fx.adminToken,
      body: { email: '', fullName: 'X' },
    });
    assertIssue(refusedNull, 'body', 'email', EMAIL_REQUIRED);

    const fixed = await call('PUT', `/api/users/${invalidUser}`, { token: fx.adminToken, body: { email: VALID_EMAIL } });
    assert.equal(fixed.status, 200);
    assert.equal((await userRow(invalidUser)).email, VALID_EMAIL);

    freshLimiter();
    const loginInvalid = await login(invalidRow.username, VALID_PASSWORD, nextIp());
    assert.equal(loginInvalid.status, 200, 'the stored email is not re-checked at login');
    const loginNull = await login(nullRow.username, VALID_PASSWORD, nextIp());
    assert.equal(loginNull.status, 200);
  });

  await t.test('a signature save keeps working without an email', async () => {
    const user = await createUserBySql({
      username: uniqueName(TEST_USER_PREFIX),
      password: VALID_PASSWORD,
      institutionId: fx.institutionId,
      email: null,
    });
    const token = await tokenFor(user);
    const res = await call('PUT', '/api/auth/me', { token, body: { title: 'Lic.', signatureLabel: null } });
    assert.equal(res.status, 200);
    const row = await userRow(user);
    assert.equal(row.title, 'Lic.');
    assert.equal(row.email, null);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Password policy
// ─────────────────────────────────────────────────────────────────────

test('a password is checked when it is set', async (t) => {
  const tooShort = ['Corta12345!', 'ñandú-feliz', '🔑'.repeat(11)];
  const validOnes = ['🔑'.repeat(12), 'mi clave del colegio', '   doce espacios '];
  const common = ['123456789012', 'contraseña123', 'password1234', 'Password1234', 'QWERTYUIOP12'];

  const routes: Array<{
    name: string;
    send: (password: string, target: { id: number; token: string; password: string; username: string }) => Promise<Answer>;
    target: () => Promise<{ id: number; token: string; password: string; username: string }>;
  }> = [
    {
      name: 'create',
      target: async () => {
        const user = await newUser();
        return { ...user, username: uniqueName(TEST_USER_PREFIX) };
      },
      send: (password, target) => call('POST', '/api/users', {
        token: fx.adminToken,
        body: { username: target.username, password, email: VALID_EMAIL, roleId: fx.adminRoleId },
      }),
    },
    {
      name: 'edit',
      target: async () => {
        const user = await newUser();
        return { ...user, username: user.username };
      },
      send: (password, target) => call('PUT', `/api/users/${target.id}`, {
        token: fx.adminToken,
        body: { email: VALID_EMAIL, password },
      }),
    },
    {
      name: 'own change',
      target: async () => {
        const user = await newUser();
        return { ...user, username: user.username };
      },
      send: (password, target) => call('PUT', '/api/auth/me/password', {
        token: target.token,
        body: { currentPassword: target.password, newPassword: password },
      }),
    },
  ];

  for (const route of routes) {
    await t.test(`${route.name}: too short, too long and common passwords are refused`, async () => {
      for (const password of tooShort) {
        const target = await route.target();
        const before = await userRow(target.id);
        const res = await route.send(password, target);
        const field = route.name === 'own change' ? 'newPassword' : 'password';
        assertIssue(res, 'body', field, PASSWORD_TOO_SHORT);
        if (route.name !== 'create') {
          assert.equal((await userRow(target.id)).password_hash, before.password_hash, 'the hash is unchanged');
          assert.equal(await userEventCount('UserUpdated', target.id), 0, 'no UserUpdated event');
        } else {
          assert.equal(await userCountByUsername(target.username), 0, 'no user was created');
        }
      }

      const tooLong = await route.target();
      const longRes = await route.send('a'.repeat(129), tooLong);
      assertIssue(longRes, 'body', route.name === 'own change' ? 'newPassword' : 'password', PASSWORD_TOO_LONG);

      for (const password of common) {
        const target = await route.target();
        const res = await route.send(password, target);
        assertIssue(res, 'body', route.name === 'own change' ? 'newPassword' : 'password', PASSWORD_COMMON);
      }
    });

    await t.test(`${route.name}: valid passwords are stored exactly and log in`, async () => {
      for (const password of [...validOnes, 'a'.repeat(128)]) {
        const target = await route.target();
        const res = await route.send(password, target);
        assert.equal(res.status, route.name === 'create' ? 201 : 200, `password ${JSON.stringify(password)}`);

        const username = route.name === 'create' ? target.username : (await userRow(target.id)).username;
        freshLimiter();
        const logged = await login(username, password, nextIp());
        assert.equal(logged.status, 200, `the exact password logs in: ${JSON.stringify(password)}`);
      }
    });
  }

  await t.test('a password that contains the username is refused by the service', async () => {
    const created = await call('POST', '/api/users', {
      token: fx.adminToken,
      body: { username: uniqueName(TEST_USER_PREFIX), password: VALID_PASSWORD, email: VALID_EMAIL, roleId: fx.adminRoleId },
    });
    assert.equal(created.status, 201);
    const userId = Number(created.body.id);
    const username = String(created.body.username);

    const newUsername = uniqueName(TEST_USER_PREFIX);
    const create = await call('POST', '/api/users', {
      token: fx.adminToken,
      body: {
        username: newUsername,
        password: `Clave-${newUsername.toUpperCase()}-2026`,
        email: VALID_EMAIL,
        roleId: fx.adminRoleId,
      },
    });
    assert.equal(create.status, 400);
    assert.equal(create.body.error, PASSWORD_HAS_USERNAME);
    assertNoIssues(create);
    assert.equal(await userCountByUsername(newUsername), 0, 'no user was created');

    const before = await userRow(userId);
    const edit = await call('PUT', `/api/users/${userId}`, {
      token: fx.adminToken,
      body: { email: VALID_EMAIL, password: `xx ${username} xx` },
    });
    assert.equal(edit.status, 400);
    assert.equal(edit.body.error, PASSWORD_HAS_USERNAME);
    assertNoIssues(edit);
    assert.equal((await userRow(userId)).password_hash, before.password_hash, 'the hash is unchanged');
    assert.equal(await userEventCount('UserUpdated', userId), 0, 'no UserUpdated event');

    const token = await tokenFor(userId);
    const own = await call('PUT', '/api/auth/me/password', {
      token,
      body: { currentPassword: VALID_PASSWORD, newPassword: `soy-${username}-del-colegio` },
    });
    assert.equal(own.status, 400);
    assert.equal(own.body.error, PASSWORD_HAS_USERNAME);
    assertNoIssues(own);
    assert.equal((await userRow(userId)).password_hash, before.password_hash, 'the hash is unchanged');
  });

  await t.test('a username of two code points does not block its password', async () => {
    const username = `q${uniqueName('z').slice(-1)}`;
    assert.equal(await userCountByUsername(username), 0, 'the username is free');
    const res = await call('POST', '/api/users', {
      token: fx.adminToken,
      body: { username, password: `${username}ClaveSegura2026`, email: VALID_EMAIL, roleId: fx.adminRoleId },
    });
    assert.equal(res.status, 201);
    extraUserIds.push(Number(res.body.id));
  });

  await t.test('the policy never runs at login', async () => {
    const seedUser = await createUserBySql({
      username: uniqueName(TEST_USER_PREFIX),
      password: 'Admin2026!',
      institutionId: fx.institutionId,
    });
    const commonUser = await createUserBySql({
      username: uniqueName(TEST_USER_PREFIX),
      password: 'password1234',
      institutionId: fx.institutionId,
    });

    freshLimiter();
    const seedLogin = await login((await userRow(seedUser)).username, 'Admin2026!', nextIp());
    assert.equal(seedLogin.status, 200);
    assert.equal(typeof seedLogin.body.token, 'string');

    const commonLogin = await login((await userRow(commonUser)).username, 'password1234', nextIp());
    assert.equal(commonLogin.status, 200);
  });

  await t.test('the schema answers before the current password is checked', async () => {
    const user = await newUser();
    const res = await call('PUT', '/api/auth/me/password', {
      token: user.token,
      body: { currentPassword: 'ClaveErronea1', newPassword: 'Corta' },
    });
    assertIssue(res, 'body', 'newPassword', PASSWORD_TOO_SHORT);
  });

  await t.test('the current password is answered before the username rule', async () => {
    const user = await newUser();
    const res = await call('PUT', '/api/auth/me/password', {
      token: user.token,
      body: { currentPassword: 'ClaveErronea1', newPassword: `soy-${user.username}-del-colegio` },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Contraseña actual incorrecta');
    assertNoIssues(res);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Malformed JSON
// ─────────────────────────────────────────────────────────────────────

test('a body the parser cannot read answers the Spanish text', async (t) => {
  await t.test('a truncated login body', async () => {
    freshLimiter();
    const before = (await accessEventsFor(fx.adminUsername)).length;
    const res = await rawCall('POST', '/api/auth/login', '{"username": "a",');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: MALFORMED_JSON });
    assert.deepEqual(store.calls, [], 'no attempt was counted');
    assert.equal((await accessEventsFor(fx.adminUsername)).length, before, 'no access event');
  });

  await t.test('an authenticated and an unauthenticated request', async () => {
    const target = await newUser();
    const authenticated = await rawCall('PUT', `/api/users/${target.id}`, '{bad}', { token: fx.adminToken });
    assert.equal(authenticated.status, 400);
    assert.deepEqual(authenticated.body, { error: MALFORMED_JSON });

    const unauthenticated = await rawCall('PUT', '/api/roles/1', '{bad}');
    assert.equal(unauthenticated.status, 400);
    assert.deepEqual(unauthenticated.body, { error: MALFORMED_JSON });

    const row = await userRow(target.id);
    assert.equal(row.full_name, `Test ${target.username}`, 'nothing changed');
  });

  await t.test('a bare JSON string', async () => {
    const res = await rawCall('POST', '/api/auth/login', '"hola"');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: MALFORMED_JSON });
  });

  await t.test('a body larger than the parser limit keeps its answer', async () => {
    const huge = `{"a":"${'x'.repeat(11 * 1024 * 1024)}"}`;
    const res = await rawCall('POST', '/api/auth/login', huge);
    assert.notEqual(res.status, 400);
    assert.notEqual(res.body?.error, MALFORMED_JSON);
  });

  await t.test('a well formed body is parsed as today', async () => {
    freshLimiter();
    const res = await call('POST', '/api/auth/login', { body: { username: fx.plainUsername, password: 'TestPass123!' }, ip: nextIp() });
    assert.equal(res.status, 200);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Service answers
// ─────────────────────────────────────────────────────────────────────

test('the answers of the services keep their text without issues', async (t) => {
  await t.test('wrong credentials', async () => {
    freshLimiter();
    const res = await login(fx.plainUsername, 'ClaveErronea1', nextIp());
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Credenciales inválidas');
    assertNoIssues(res);
  });

  await t.test('a blocked login', async () => {
    freshLimiter({ LOGIN_RATE_LIMIT_USER_MAX: '1' });
    const ip = nextIp();
    const first = await login(fx.plainUsername, 'ClaveErronea1', ip);
    assert.equal(first.status, 401);
    const blocked = await login(fx.plainUsername, 'ClaveErronea2', ip);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, LOGIN_RATE_LIMIT_MESSAGE);
    assertNoIssues(blocked);
  });

  await t.test('a wrong current password', async () => {
    const user = await newUser();
    const res = await call('PUT', '/api/auth/me/password', {
      token: user.token,
      body: { currentPassword: 'ClaveErronea1', newPassword: VALID_PASSWORD },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Contraseña actual incorrecta');
    assertNoIssues(res);
  });

  await t.test('the superadmin role cannot be assigned by an admin', async () => {
    const res = await call('POST', '/api/users', {
      token: fx.adminToken,
      body: {
        username: uniqueName(TEST_USER_PREFIX),
        password: VALID_PASSWORD,
        email: VALID_EMAIL,
        roleId: fx.superadminRoleId,
      },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'Solo un superadmin puede asignar el rol superadmin');
    assertNoIssues(res);
  });

  await t.test('a role that needs an institution', async () => {
    const res = await call('POST', '/api/users', {
      token: fx.superToken,
      body: {
        username: uniqueName(TEST_USER_PREFIX),
        password: VALID_PASSWORD,
        email: VALID_EMAIL,
        roleId: fx.adminRoleId,
        institutionId: null,
      },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'institutionId es requerido para este rol');
    assertNoIssues(res);
  });

  await t.test('an institution that does not exist', async () => {
    const res = await call('POST', '/api/users', {
      token: fx.superToken,
      institutionId: fx.institutionId,
      body: {
        username: uniqueName(TEST_USER_PREFIX),
        password: VALID_PASSWORD,
        email: VALID_EMAIL,
        roleId: fx.adminRoleId,
        institutionId: 99999999,
      },
    });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'Institución no encontrada');
    assertNoIssues(res);
  });

  await t.test('a duplicated username', async () => {
    const res = await call('POST', '/api/users', {
      token: fx.adminToken,
      body: { username: fx.adminUsername, password: VALID_PASSWORD, email: VALID_EMAIL, roleId: fx.adminRoleId },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'Registro duplicado');
    assertNoIssues(res);
  });

  await t.test('an academic year or a course that does not exist', async () => {
    const target = await newUser();
    const year = await call('PUT', `/api/users/${target.id}/courses`, {
      token: fx.adminToken,
      body: { academicYearId: 99999999, courseIds: [] },
    });
    assert.equal(year.status, 404);
    assert.equal(year.body.error, 'Año lectivo no encontrado');
    assertNoIssues(year);

    const course = await call('PUT', `/api/users/${target.id}/courses`, {
      token: fx.adminToken,
      body: { academicYearId: fx.academicYearId, courseIds: [99999999] },
    });
    assert.equal(course.status, 404);
    assert.equal(course.body.error, 'Uno o más cursos no encontrados');
    assertNoIssues(course);
  });

  await t.test('the reserved and the protected role', async () => {
    const reserved = await call('POST', '/api/roles', { token: fx.superToken, body: { name: 'superadmin' } });
    assert.equal(reserved.status, 409);
    assert.equal(reserved.body.error, 'El nombre superadmin está reservado');
    assertNoIssues(reserved);

    const protectedRole = await call('DELETE', `/api/roles/${fx.superadminRoleId}`, { token: fx.superToken });
    assert.equal(protectedRole.status, 409);
    assert.equal(protectedRole.body.error, 'El rol superadmin no se puede modificar ni eliminar');
    assertNoIssues(protectedRole);
  });

  await t.test('an unknown action', async () => {
    const user = await newUser();
    const upsert = await call('PUT', '/api/notification-templates', {
      token: user.token,
      body: { actionKey: 'nope', template: 'x' },
    });
    assert.equal(upsert.status, 400);
    assert.equal(upsert.body.error, 'Acción inválida: nope');
    assertNoIssues(upsert);

    const restore = await call('DELETE', '/api/notification-templates/nope', { token: user.token });
    assert.equal(restore.status, 404);
    assert.equal(restore.body.error, 'Acción no encontrada: nope');
    assertNoIssues(restore);
  });
});
