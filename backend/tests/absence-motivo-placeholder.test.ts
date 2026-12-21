import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import notificationTemplateRouter from '../src/controllers/notification-template.controller';
import { UserMessageTemplate } from '../src/entities/UserMessageTemplate';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const MIGRATION_FILE = '42_absence_register_prefs_and_notified.sql';
const TEST_USER_PREFIX = 'testuser_motivo_';

// The catalog row of the absences action as migration 24 seeds it: the four
// placeholders the frontend already knew, in their order.
const ABSENCES_PLACEHOLDERS = [
  { key: 'nombre', label: 'Nombre del estudiante' },
  { key: 'fecha', label: 'Fecha' },
  { key: 'tipo', label: 'Tipo (falta o atraso)' },
  { key: 'curso', label: 'Curso' },
];
const MOTIVO_PLACEHOLDER = { key: 'motivo', label: 'Motivo' };
const ABSENCES_DEFAULT_TEMPLATE =
  'Estimado representante, le informamos que {{nombre}} registró {{tipo}} el día {{fecha}} en el curso {{curso}}. Por favor comuníquese con la institución para más información.';

const SAVED_TEMPLATE = 'Hola, {{nombre}} faltó el {{fecha}}. Motivo: {{motivo}}.';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let token = '';
let userId = 0;
let citationsBefore: any = null;

function migrationPath(filename: string): string {
  const candidates = [
    path.resolve(process.cwd(), '..', 'postgres', filename),
    path.resolve(__dirname, '..', '..', 'postgres', filename),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return found;
}

async function runMigration(): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(MIGRATION_FILE), 'utf8'));
}

async function catalogRow(actionKey: string): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT action_key, placeholders, default_template FROM message_template_actions WHERE action_key = $1`,
    [actionKey],
  );
  return row;
}

async function savedTemplate(): Promise<any> {
  const [row] = await AppDataSource.query(
    `SELECT user_id, action_key, template FROM user_message_templates WHERE user_id = $1 AND action_key = 'absences'`,
    [userId],
  );
  return row ?? null;
}

async function listTemplates(): Promise<any[]> {
  const res = await fetch(`${baseUrl}/api/notification-templates`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  return JSON.parse(text);
}

before(async () => {
  await AppDataSource.initialize();

  // The catalog rows are never edited by this file: the citations row is read
  // before the migration and compared with itself afterwards.
  citationsBefore = await catalogRow('citations');

  const user = await createTestUser({
    username: `${TEST_USER_PREFIX}${process.pid}_${Date.now()}`,
    roleName: 'superadmin',
    institutionId: null,
  });
  token = user.token;
  userId = user.id;

  // A user that already saved its own absences template.
  await AppDataSource.getRepository(UserMessageTemplate).save(
    AppDataSource.getRepository(UserMessageTemplate).create({
      userId,
      actionKey: 'absences',
      template: SAVED_TEMPLATE,
    }),
  );

  await runMigration();

  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/notification-templates', notificationTemplateRouter);
  app.use(errorMiddleware);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  // Only what this file created: its own template and its own user.
  await AppDataSource.query(`DELETE FROM user_message_templates WHERE user_id = $1`, [userId]);
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

// ─────────────────────────────────────────────────────────────────────
// R11 — the {{motivo}} placeholder of the absences template catalog
// ─────────────────────────────────────────────────────────────────────
test('R11 a — the absences action lists motivo after the four existing placeholders', async () => {
  const items = await listTemplates();
  const absences = items.find((item) => item.actionKey === 'absences');
  assert.ok(absences, 'the absences action is listed');

  assert.deepEqual(absences.placeholders, [...ABSENCES_PLACEHOLDERS, MOTIVO_PLACEHOLDER]);
  assert.deepEqual(await catalogRow('absences').then((row) => row.placeholders), [...ABSENCES_PLACEHOLDERS, MOTIVO_PLACEHOLDER]);
});

test('R11 b — the default template of the absences action is unchanged', async () => {
  const items = await listTemplates();
  const absences = items.find((item) => item.actionKey === 'absences');
  assert.ok(absences, 'the absences action is listed');

  assert.equal(absences.defaultTemplate, ABSENCES_DEFAULT_TEMPLATE);
  assert.ok(!absences.defaultTemplate.includes('{{motivo}}'), 'the placeholder is offered, not imposed');
  assert.equal((await catalogRow('absences')).default_template, ABSENCES_DEFAULT_TEMPLATE);
});

test('R11 c — a saved template of a user is untouched', async () => {
  const rowBefore = await savedTemplate();
  assert.ok(rowBefore, 'the test user has a saved template');

  const items = await listTemplates();
  const absences = items.find((item) => item.actionKey === 'absences');
  assert.ok(absences, 'the absences action is listed');

  assert.equal(absences.template, SAVED_TEMPLATE);
  assert.equal(absences.isCustom, true);

  const rowAfter = await savedTemplate();
  assert.equal(rowAfter.template, rowBefore.template, 'the stored text is byte-identical');
  assert.equal(rowAfter.template, SAVED_TEMPLATE);
});

test('R11 d — applying the file a second time leaves motivo once', async () => {
  await runMigration();

  const items = await listTemplates();
  const absences = items.find((item) => item.actionKey === 'absences');
  assert.ok(absences, 'the absences action is listed');

  const motivo = absences.placeholders.filter((p: any) => p.key === 'motivo');
  assert.equal(motivo.length, 1, 'motivo is listed exactly once');
  assert.deepEqual(absences.placeholders, [...ABSENCES_PLACEHOLDERS, MOTIVO_PLACEHOLDER]);
});

test('R11 e — the citations action is unchanged', async () => {
  const items = await listTemplates();
  const citations = items.find((item) => item.actionKey === 'citations');
  assert.ok(citations, 'the citations action is listed');

  const rowAfter = await catalogRow('citations');
  assert.deepEqual(rowAfter, citationsBefore, 'the catalog row is the one read before the migration');

  assert.deepEqual(citations.placeholders, citationsBefore.placeholders);
  assert.equal(citations.defaultTemplate, citationsBefore.default_template);
});
