import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { AppDataSource } from '../src/data-source';
import { Institution } from '../src/entities/Institution';
import authRouter from '../src/controllers/auth.controller';
import institutionRouter from '../src/controllers/institution.controller';
import citationRouter from '../src/controllers/citation.controller';
import justificationRouter from '../src/controllers/justification.controller';
import importRouter from '../src/controllers/import.controller';
import aiRouter from '../src/controllers/ai.controller';
import { voiceAbsenceQueue } from '../src/queues/voice-absence.queue';
import { photoAbsenceQueue } from '../src/queues/photo-absence.queue';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_ule_inst_';
const TEST_USER_PREFIX = 'testuser_ule_';

const MB = 1024 * 1024;
const SIZE_MESSAGE = (mb: number) => `El archivo excede el tamaño máximo permitido (${mb} MB)`;
const COUNT_MESSAGE = (max: number) => `Se excedió el número máximo de archivos permitidos (${max})`;

let baseUrl = '';
let server: ReturnType<express.Express['listen']> | null = null;
let institutionId = 0;
let token = '';

// A plain multer instance: nothing attaches limits to its errors.
const plainUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024, files: 1 } });

const UPLOAD_DIRS = ['avatars', 'logos', 'citaciones', 'justifications'].map(d => path.join(process.cwd(), 'uploads', d));
let filesBefore = new Set<string>();

function listUploads(): Set<string> {
  const found = new Set<string>();
  for (const dir of UPLOAD_DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) found.add(path.join(dir, name));
  }
  return found;
}

let counter = 0;
function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
}

function fileOf(bytes: number, type: string, name: string): File {
  const buffer = new Uint8Array(bytes);
  return new File([buffer], name, { type });
}

async function upload(
  url: string,
  parts: Array<{ field: string; file: File }>,
  withToken = true,
): Promise<{ status: number; body: any }> {
  const form = new FormData();
  for (const part of parts) form.append(part.field, part.file);

  const res = await fetch(`${baseUrl}${url}`, {
    method: 'POST',
    headers: withToken
      ? { Authorization: `Bearer ${token}`, 'X-Institution-Id': String(institutionId) }
      : {},
    body: form,
  });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}

async function startApp(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.post('/api/plain/upload', plainUpload.single('file'), (_req, res) => { res.json({ ok: true }); });

  app.use('/api/auth', authRouter);
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/institutions', institutionRouter);
  app.use('/api/citations', citationRouter);
  app.use('/api/justifications', justificationRouter);
  app.use('/api/import', importRouter);
  app.use('/api/ai', aiRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server!.address();
      if (addr === null || typeof addr === 'string') throw new Error('Could not bind ephemeral port');
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
}

before(async () => {
  await AppDataSource.initialize();
  filesBefore = listUploads();

  const instRepo = AppDataSource.getRepository(Institution);
  const institution = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX),
    isActive: true,
    logoUrl: null,
    primaryColor: null,
    secondaryColor: null,
  }));
  institutionId = institution.id;

  const superadmin = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: 'superadmin', institutionId: null });
  token = superadmin.token;

  await startApp();
});

after(async () => {
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, [`${TEST_INST_PREFIX}%`]);

  for (const file of listUploads()) {
    if (!filesBefore.has(file)) fs.rmSync(file, { force: true });
  }

  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  await voiceAbsenceQueue.close();
  await photoAbsenceQueue.close();
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

// ─────────────────────────────────────────────────────────────────────
// The size limit of every upload endpoint
// ─────────────────────────────────────────────────────────────────────

const sizeCases: Array<{ name: string; url: string; field: string; limitMb: number; type: string }> = [
  { name: 'the avatar', url: '/api/auth/me/avatar/upload', field: 'photo', limitMb: 2, type: 'image/png' },
  { name: 'the institution logo', url: '/api/institutions/:id/logo/upload', field: 'logo', limitMb: 2, type: 'image/png' },
  { name: 'a citation attachment', url: '/api/citations/1/attachments', field: 'files', limitMb: 8, type: 'application/pdf' },
  { name: 'a justification attachment', url: '/api/justifications/1/attachments', field: 'files', limitMb: 8, type: 'application/pdf' },
  { name: 'the roster workbook', url: '/api/import/roster', field: 'file', limitMb: 20, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  { name: 'the voice-absence audio', url: '/api/ai/voice-absence', field: 'audio', limitMb: 25, type: 'audio/mpeg' },
];

for (const c of sizeCases) {
  test(`a file one byte over the limit of ${c.name} is refused with its own maximum`, async () => {
    const url = c.url.replace(':id', String(institutionId));
    const res = await upload(url, [{ field: c.field, file: fileOf(c.limitMb * MB + 1, c.type, 'payload.bin') }]);

    assert.equal(res.status, 400);
    assert.equal(res.body.error, SIZE_MESSAGE(c.limitMb));
    assert.equal(typeof res.body.detail, 'string');
  });
}

// ─────────────────────────────────────────────────────────────────────
// The number of files
// ─────────────────────────────────────────────────────────────────────

test('a second file on a single-file endpoint is refused with the maximum of 1', async () => {
  const res = await upload(`/api/institutions/${institutionId}/logo/upload`, [
    { field: 'logo', file: fileOf(1024, 'image/png', 'one.png') },
    { field: 'logo', file: fileOf(1024, 'image/png', 'two.png') },
  ]);

  assert.equal(res.status, 400);
  assert.equal(res.body.error, COUNT_MESSAGE(1));
});

test('a sixth file on a five-file endpoint is refused with the maximum of 5', async () => {
  const parts = Array.from({ length: 6 }, (_, i) => ({
    field: 'files',
    file: fileOf(1024, 'application/pdf', `doc${i}.pdf`),
  }));
  const res = await upload('/api/citations/1/attachments', parts);

  assert.equal(res.status, 400);
  assert.equal(res.body.error, COUNT_MESSAGE(5));
});

// ─────────────────────────────────────────────────────────────────────
// An error that carries no limit
// ─────────────────────────────────────────────────────────────────────

test('a multer error without an attached limit answers without a number', async () => {
  const tooBig = await upload('/api/plain/upload', [{ field: 'file', file: fileOf(1025, 'application/octet-stream', 'plain.bin') }], false);
  assert.equal(tooBig.status, 400);
  assert.equal(tooBig.body.error, 'El archivo excede el tamaño máximo permitido');
  assert.equal(/\d/.test(tooBig.body.error), false, 'the size message carries no number');

  const tooMany = await upload('/api/plain/upload', [
    { field: 'file', file: fileOf(10, 'application/octet-stream', 'a.bin') },
    { field: 'file', file: fileOf(10, 'application/octet-stream', 'b.bin') },
  ], false);
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.error, 'Se excedió el número máximo de archivos permitidos');
  assert.equal(/\d/.test(tooMany.body.error), false, 'the count message carries no number');
});

// ─────────────────────────────────────────────────────────────────────
// A file within the limit
// ─────────────────────────────────────────────────────────────────────

test('a file under the limit is still accepted', async () => {
  const res = await upload(`/api/institutions/${institutionId}/logo/upload`, [
    { field: 'logo', file: fileOf(64 * 1024, 'image/png', 'logo.png') },
  ]);

  assert.equal(res.status, 200);
  assert.ok(String(res.body.logoUrl).startsWith('/api/uploads/logos/'));
});
