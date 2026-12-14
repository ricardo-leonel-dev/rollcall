import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { AppDataSource } from '../src/data-source';
import { AcademicYear } from '../src/entities/AcademicYear';
import { Institution } from '../src/entities/Institution';
import { importRoster, readWorkbookRows } from '../src/services/import.service';
import { buildRosterWorkbook } from './helpers/roster-workbook';
import express from 'express';
import importRouter from '../src/controllers/import.controller';
import { authMiddleware } from '../src/middleware/auth.middleware';
import { institutionMiddleware } from '../src/middleware/institution.middleware';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';

const TEST_INST_PREFIX = '__test_risl_inst_';
const TEST_USER_PREFIX = 'testuser_risl_';

let baseUrl = '';
let server: ReturnType<express.Express['listen']> | null = null;

const INVALID_WORKBOOK = 'Archivo inválido: se espera un libro de Excel .xlsx';
const TOO_LARGE_UNCOMPRESSED = 'El archivo es demasiado grande una vez descomprimido (máximo 100 MB)';
const TOO_MANY_ENTRIES = 'El archivo tiene demasiadas partes internas para ser un libro de nómina (máximo 1000)';

const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const ZIP64_MARKER_32 = 0xffffffff;
const ZIP64_MARKER_16 = 0xffff;

let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
}

// ─────────────────────────────────────────────────────────────────────
// The zip writer of the fixtures
// ─────────────────────────────────────────────────────────────────────

type ZipEntry = {
  name: string;
  data: Buffer;
  // 0 stored, 8 deflate; anything else is written as it comes, so a case
  // can declare a method the guard has to refuse.
  method?: number;
  // What the central directory says the entry weighs once inflated; the real
  // bytes are the ones of `data`, so a case can make the directory lie.
  declaredUncompressedSize?: number;
};

type ZipShape = {
  endEntryCount?: number;
  directoryOffset?: number;
  directorySize?: number;
};

function buildZip(entries: ZipEntry[], shape: ZipShape = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const method = entry.method ?? 8;
    const compressed = method === 8 ? zlib.deflateRawSync(entry.data) : entry.data;
    const crc = zlib.crc32(entry.data);
    const declaredUncompressed = entry.declaredUncompressedSize ?? entry.data.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(declaredUncompressed, 22);
    local.writeUInt16LE(nameBytes.length, 26);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(declaredUncompressed, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);

    locals.push(local, nameBytes, compressed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
  }

  const directory = Buffer.concat(centrals);
  const count = shape.endEntryCount ?? entries.length;

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(shape.directorySize ?? directory.length, 12);
  end.writeUInt32LE(shape.directoryOffset ?? offset, 16);

  return Buffer.concat([...locals, directory, end]);
}

function entry(name: string, data: Buffer, extra: Partial<ZipEntry> = {}): ZipEntry {
  return { name, data, ...extra };
}

function zeros(bytes: number): Buffer {
  return Buffer.alloc(bytes);
}

function smallEntry(name: string): ZipEntry {
  return entry(name, Buffer.from('<worksheet/>', 'utf8'));
}

// ─────────────────────────────────────────────────────────────────────
// R1 — the declared uncompressed size
// ─────────────────────────────────────────────────────────────────────

const declaredSizeCases: Array<{ name: string; zip: Buffer }> = [
  {
    name: 'a: one entry declaring one byte over the limit',
    zip: buildZip([entry('xl/worksheets/sheet1.xml', Buffer.from('<worksheet/>', 'utf8'), {
      declaredUncompressedSize: MAX_UNCOMPRESSED_BYTES + 1,
    })]),
  },
  {
    name: 'b: three entries that add up over the limit',
    zip: buildZip([
      entry('xl/worksheets/sheet1.xml', Buffer.from('a', 'utf8'), { declaredUncompressedSize: 40 * 1024 * 1024 }),
      entry('xl/worksheets/sheet2.xml', Buffer.from('b', 'utf8'), { declaredUncompressedSize: 40 * 1024 * 1024 }),
      entry('xl/worksheets/sheet3.xml', Buffer.from('c', 'utf8'), { declaredUncompressedSize: 40 * 1024 * 1024 }),
    ]),
  },
  {
    name: 'c: an entry whose declared size is the Zip64 marker',
    zip: buildZip([entry('xl/worksheets/sheet1.xml', Buffer.from('<worksheet/>', 'utf8'), {
      declaredUncompressedSize: ZIP64_MARKER_32,
    })]),
  },
];

for (const c of declaredSizeCases) {
  test(`R1 ${c.name} is refused before anything is inflated`, async () => {
    await assert.rejects(
      () => readWorkbookRows(c.zip),
      { status: 400, message: TOO_LARGE_UNCOMPRESSED },
    );
  });
}

// ─────────────────────────────────────────────────────────────────────
// R2 — the number of entries
// ─────────────────────────────────────────────────────────────────────

const entryCountCases: Array<{ name: string; zip: Buffer }> = [
  {
    name: 'a: a zip with 1001 empty entries',
    zip: buildZip(Array.from({ length: 1001 }, (_, i) => entry(`e${i}`, Buffer.alloc(0), { method: 0 }))),
  },
  {
    name: 'b: an end record declaring the Zip64 count marker',
    zip: buildZip([smallEntry('xl/worksheets/sheet1.xml')], { endEntryCount: ZIP64_MARKER_16 }),
  },
];

for (const c of entryCountCases) {
  test(`R2 ${c.name} is refused`, async () => {
    await assert.rejects(
      () => readWorkbookRows(c.zip),
      { status: 400, message: TOO_MANY_ENTRIES },
    );
  });
}

// ─────────────────────────────────────────────────────────────────────
// R3 — the real inflated size
// ─────────────────────────────────────────────────────────────────────

const inflatedSizeCases: Array<{ name: string; zip: Buffer }> = [
  {
    name: 'a: one entry declaring 1 KB that inflates to 101 MB',
    zip: buildZip([entry('xl/worksheets/sheet1.xml', zeros(101 * 1024 * 1024), {
      declaredUncompressedSize: 1024,
    })]),
  },
  {
    name: 'b: two entries declaring 1 KB that inflate to 60 MB each',
    zip: buildZip([
      entry('xl/worksheets/sheet1.xml', zeros(60 * 1024 * 1024), { declaredUncompressedSize: 1024 }),
      entry('xl/worksheets/sheet2.xml', zeros(60 * 1024 * 1024), { declaredUncompressedSize: 1024 }),
    ]),
  },
];

for (const c of inflatedSizeCases) {
  test(`R3 ${c.name} is refused while it is inflated`, async () => {
    await assert.rejects(
      () => readWorkbookRows(c.zip),
      { status: 400, message: TOO_LARGE_UNCOMPRESSED },
    );
  });
}

// ─────────────────────────────────────────────────────────────────────
// R5 — a directory the guard cannot read
// ─────────────────────────────────────────────────────────────────────

const unreadableCases: Array<{ name: string; zip: Buffer }> = [
  {
    name: 'a: a zip signature with no end-of-central-directory record',
    zip: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(512, 0x41)]),
  },
  {
    name: 'b: a directory offset that points past the end of the buffer',
    zip: buildZip([smallEntry('xl/worksheets/sheet1.xml')], { directoryOffset: 1024 * 1024 }),
  },
  {
    name: 'c: an entry compressed with a method the guard does not read',
    zip: buildZip([entry('xl/worksheets/sheet1.xml', Buffer.from('<worksheet/>', 'utf8'), { method: 12 })]),
  },
];

for (const c of unreadableCases) {
  test(`R5 ${c.name} is refused as an invalid workbook`, async () => {
    await assert.rejects(
      () => readWorkbookRows(c.zip),
      { status: 400, message: INVALID_WORKBOOK },
    );
  });
}

// ─────────────────────────────────────────────────────────────────────
// R4a — a refused file writes nothing
// ─────────────────────────────────────────────────────────────────────

async function createInstitutionWithYear(): Promise<number> {
  const instRepo = AppDataSource.getRepository(Institution);
  const institution = await instRepo.save(instRepo.create({
    name: uniqueName(TEST_INST_PREFIX),
    isActive: true,
    logoUrl: null,
    primaryColor: null,
    secondaryColor: null,
  }));

  const yearRepo = AppDataSource.getRepository(AcademicYear);
  await yearRepo.save(yearRepo.create({
    name: uniqueName('y'),
    institutionId: institution.id,
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    isActive: true,
    deletedAt: null,
  }));

  return institution.id;
}

async function countsOf(institutionId: number): Promise<Record<string, number>> {
  const rows = await AppDataSource.query(
    `SELECT
       (SELECT count(*)::int FROM students WHERE institution_id = $1) AS students,
       (SELECT count(*)::int FROM enrollments WHERE institution_id = $1) AS enrollments,
       (SELECT count(*)::int FROM courses WHERE institution_id = $1) AS courses,
       (SELECT count(*)::int FROM domain_events WHERE institution_id = $1) AS events`,
    [institutionId],
  );
  return rows[0];
}

async function cleanup(): Promise<void> {
  const inst = [`${TEST_INST_PREFIX}%`];
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`,
      inst,
    );
  });
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
  await AppDataSource.query(`DELETE FROM enrollments WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM students WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM guardians WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM courses WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM academic_years WHERE institution_id IN (SELECT id FROM institutions WHERE name LIKE $1)`, inst);
  await AppDataSource.query(`DELETE FROM institutions WHERE name LIKE $1`, inst);
}

const HEADERS = [
  'CEDULA', 'APELLIDOS NOMBRES', 'SEXO', 'NACIMIENTO',
  'REPRESENTANTE LEGAL', 'TELEFONO ESTUDIANTE', 'CORREO ESTUDIANTE',
  'TELEFONO REPRESENTANTE', 'CORREO REPRESENTANTE',
];

// The endpoint the feature is about, with the middlewares the app gives it.
async function startApp(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(authMiddleware);
  app.use(institutionMiddleware);
  app.use('/api/import', importRouter);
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

async function postRoster(buffer: Buffer, fileName: string, token: string): Promise<{ status: number; body: any }> {
  const form = new FormData();
  // The bytes are copied into a plain ArrayBuffer: a Node buffer is backed by
  // a shared one, which the Blob type does not accept.
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  form.append('file', new Blob([bytes.buffer]), fileName);

  const res = await fetch(`${baseUrl}/api/import/roster`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}

before(async () => {
  await AppDataSource.initialize();
  await startApp();
});

after(async () => {
  await cleanup();
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

test('R4a: an import refused by the size limit leaves the institution as it was', async () => {
  const institutionId = await createInstitutionWithYear();
  const before = await countsOf(institutionId);

  const bomb = buildZip([entry('xl/worksheets/sheet1.xml', Buffer.from('<worksheet/>', 'utf8'), {
    declaredUncompressedSize: MAX_UNCOMPRESSED_BYTES + 1,
  })]);

  await assert.rejects(
    () => importRoster(institutionId, bomb),
    { status: 400, message: TOO_LARGE_UNCOMPRESSED },
  );

  assert.deepEqual(await countsOf(institutionId), before, 'the refused file left no row and no event behind');
});

// ─────────────────────────────────────────────────────────────────────
// The archives JSZip reads differently from what the directory says
// ─────────────────────────────────────────────────────────────────────

function localRecord(name: Buffer, method: number, data: Buffer, compressed: Buffer, crc: number, declared: number): Buffer {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(declared, 22);
  local.writeUInt16LE(name.length, 26);
  return Buffer.concat([local, name, compressed]);
}

function centralRecord(name: Buffer, method: number, compressedLength: number, crc: number, declared: number, localOffset: number): Buffer {
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(compressedLength, 20);
  central.writeUInt32LE(declared, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(localOffset, 42);
  return Buffer.concat([central, name]);
}

function endRecord(count: number, directorySize: number, directoryOffset: number): Buffer {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(directoryOffset, 16);
  return end;
}

// A benign archive whose directory is where the end record of an appended
// bomb says the directory is, so a guard that reads the end record's offsets
// as absolute positions inspects the benign entries; the parser the reader
// loads the workbook with shifts every offset by the bytes in front of that
// directory and inflates the bomb (one entry declaring 1 KB that holds
// 300 MB of zeros).
function prefixedBombArchive(): Buffer {
  const bombData = zeros(300 * 1024 * 1024);
  const bombCompressed = zlib.deflateRawSync(bombData);
  const bombCrc = zlib.crc32(bombData);
  const bombName = Buffer.from('xl/worksheets/sheet1.xml', 'utf8');

  const bombLocals = localRecord(bombName, 8, bombData, bombCompressed, bombCrc, 1024);
  const bombDirectory = centralRecord(bombName, 8, bombCompressed.length, bombCrc, 1024, 0);
  const bomb = Buffer.concat([bombLocals, bombDirectory, endRecord(1, bombDirectory.length, bombLocals.length)]);

  const benignData = Buffer.from('hi', 'utf8');
  const benignName = Buffer.from('xl/worksheets/sheet2.xml', 'utf8');
  const benignCrc = zlib.crc32(benignData);
  const benignLocals = localRecord(benignName, 0, benignData, benignData, benignCrc, benignData.length);
  const benignDirectory = centralRecord(benignName, 0, benignData.length, benignCrc, benignData.length, 0);

  const padding = Buffer.alloc(bombLocals.length - benignLocals.length);
  return Buffer.concat([benignLocals, padding, benignDirectory, bomb]);
}

// A real Zip64 redirect, the one a reader follows and a guard that only reads
// the end record does not: the end record carries the Zip64 marker in a disk
// field, so the parser looks for a Zip64 locator and reads the directory of
// the Zip64 end record instead of the one the end record points at.
//
// The end record is honest about the directory it names: one stored entry
// (pad.bin) whose central record ends exactly where the end record begins.
// The Zip64 locator and the Zip64 end record hide in that entry's stored
// data, and they send the parser to a directory the pad.bin record carries in
// its comment: one entry declaring 1 KB that holds 300 MB of zeros. Without
// the guard's Zip64 check nothing refuses the file and the whole bomb is
// inflated; with it, the file is refused before anything is read.
function zip64RedirectArchive(markerField: 'diskNumber' | 'diskWithCentralDirStart'): Buffer {
  const bombData = zeros(300 * 1024 * 1024);
  const bombCompressed = zlib.deflateRawSync(bombData);
  const bombCrc = zlib.crc32(bombData);
  const bombName = Buffer.from('xl/worksheets/sheet1.xml', 'utf8');

  const bombLocals = localRecord(bombName, 8, bombData, bombCompressed, bombCrc, 1024);
  const bombDirectory = centralRecord(bombName, 8, bombCompressed.length, bombCrc, 1024, 0);

  const padName = Buffer.from('pad.bin', 'utf8');
  const padLocalOffset = bombLocals.length;
  const zip64RecordOffset = padLocalOffset + 30 + padName.length;

  // The Zip64 end record: one entry, whose directory is the bomb one. Its
  // size and offset are written once the position of that directory is known.
  const zip64 = Buffer.alloc(56);
  zip64.writeUInt32LE(0x06064b50, 0);
  zip64.writeBigUInt64LE(44n, 4);
  zip64.writeBigUInt64LE(1n, 24);
  zip64.writeBigUInt64LE(1n, 32);

  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(zip64RecordOffset), 8);
  locator.writeUInt32LE(1, 16);

  // pad.bin is stored, so the lengths of its local record are its payload's.
  const payloadLength = 56 + 20 + 1000;
  const padLocals = localRecord(padName, 0, Buffer.alloc(payloadLength), Buffer.alloc(payloadLength), 0, payloadLength);
  const padCentralOffset = padLocalOffset + padLocals.length;
  const bombDirectoryPosition = padCentralOffset + 46 + padName.length;

  zip64.writeBigUInt64LE(BigInt(bombDirectory.length), 40);
  zip64.writeBigUInt64LE(BigInt(bombDirectoryPosition), 48);

  const payload = Buffer.concat([zip64, locator, Buffer.alloc(1000, 0x20)]);
  const padCrc = zlib.crc32(payload);
  const padLocal = localRecord(padName, 0, payload, payload, padCrc, payload.length);

  // The pad.bin record, carrying the bomb directory in its comment. The
  // filler of the comment is what makes the Zip64 record and its locator add
  // up to the end record, so the parser reads no extra byte.
  const comment = Buffer.concat([bombDirectory, Buffer.alloc(76, 0x20)]);
  const padCentral = Buffer.alloc(46);
  padCentral.writeUInt32LE(0x02014b50, 0);
  padCentral.writeUInt16LE(20, 4);
  padCentral.writeUInt16LE(20, 6);
  padCentral.writeUInt16LE(0, 10);
  padCentral.writeUInt32LE(padCrc, 16);
  padCentral.writeUInt32LE(payload.length, 20);
  padCentral.writeUInt32LE(payload.length, 24);
  padCentral.writeUInt16LE(padName.length, 28);
  padCentral.writeUInt16LE(comment.length, 32);
  padCentral.writeUInt32LE(padLocalOffset, 42);
  const padDirectory = Buffer.concat([padCentral, padName, comment]);

  const end = endRecord(1, padDirectory.length, padCentralOffset);
  end.writeUInt16LE(markerField === 'diskNumber' ? ZIP64_MARKER_16 : 0, 4);
  end.writeUInt16LE(markerField === 'diskNumber' ? 1 : ZIP64_MARKER_16, 6);

  return Buffer.concat([bombLocals, padLocal, padDirectory, end]);
}

test('R5 d: an archive with a directory that does not end where the end record begins is refused as an invalid workbook', async () => {
  const zip = prefixedBombArchive();

  const memoryBefore = process.memoryUsage().rss;
  const started = Date.now();
  await assert.rejects(
    () => readWorkbookRows(zip),
    { status: 400, message: INVALID_WORKBOOK },
  );
  const elapsed = Date.now() - started;
  const grown = process.memoryUsage().rss - memoryBefore;

  // The refusal is the one of the guard, not the one the reader answers
  // after inflating the whole entry: the bomb never reaches memory.
  assert.ok(grown < 64 * 1024 * 1024, `the file was refused without inflating it (memory grew ${Math.round(grown / 1048576)} MB)`);
  assert.ok(elapsed < 500, `the file was refused without inflating it (${elapsed} ms)`);
});

test('R5 e: an end record whose disk number is the Zip64 marker is refused as an invalid workbook', async () => {
  const zip = zip64RedirectArchive('diskNumber');

  const memoryBefore = process.memoryUsage().rss;
  const started = Date.now();
  await assert.rejects(
    () => readWorkbookRows(zip),
    { status: 400, message: INVALID_WORKBOOK },
  );
  const elapsed = Date.now() - started;
  const grown = process.memoryUsage().rss - memoryBefore;

  // Without the guard's Zip64 check the parser reads the directory of the
  // Zip64 record and inflates the bomb: the refusal has to be the guard's.
  assert.ok(grown < 64 * 1024 * 1024, `the file was refused without inflating it (memory grew ${Math.round(grown / 1048576)} MB)`);
  assert.ok(elapsed < 500, `the file was refused without inflating it (${elapsed} ms)`);
});

test('R5 d: the endpoint refuses the prefixed archive with the guard and writes nothing', async () => {
  const institutionId = await createInstitutionWithYear();
  const admin = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: 'admin', institutionId });
  const before = await countsOf(institutionId);

  const memoryBefore = process.memoryUsage().rss;
  const started = Date.now();
  const res = await postRoster(prefixedBombArchive(), 'prefijo.xlsx', admin.token);
  const elapsed = Date.now() - started;
  const grown = process.memoryUsage().rss - memoryBefore;

  assert.equal(res.status, 400);
  assert.equal(res.body.error, INVALID_WORKBOOK);
  assert.ok(grown < 64 * 1024 * 1024, `the file was refused without inflating it (memory grew ${Math.round(grown / 1048576)} MB)`);
  assert.ok(elapsed < 1000, `the file was refused without inflating it (${elapsed} ms)`);
  assert.deepEqual(await countsOf(institutionId), before, 'the refused file left no row and no event behind');
});

test('R5 e: the endpoint refuses an end record whose disk number is the Zip64 marker and writes nothing', async () => {
  const institutionId = await createInstitutionWithYear();
  const admin = await createTestUser({ username: uniqueName(TEST_USER_PREFIX), roleName: 'admin', institutionId });
  const before = await countsOf(institutionId);

  const zip = zip64RedirectArchive('diskWithCentralDirStart');

  const memoryBefore = process.memoryUsage().rss;
  const started = Date.now();
  const res = await postRoster(zip, 'zip64.xlsx', admin.token);
  const elapsed = Date.now() - started;
  const grown = process.memoryUsage().rss - memoryBefore;

  assert.equal(res.status, 400);
  assert.equal(res.body.error, INVALID_WORKBOOK);
  assert.ok(grown < 64 * 1024 * 1024, `the file was refused without inflating it (memory grew ${Math.round(grown / 1048576)} MB)`);
  assert.ok(elapsed < 500, `the file was refused without inflating it (${elapsed} ms)`);
  assert.deepEqual(await countsOf(institutionId), before, 'the refused file left no row and no event behind');
});

test('P1: a normal workbook is still read and imported', async () => {
  const institutionId = await createInstitutionWithYear();

  const buffer = await buildRosterWorkbook([{ name: '5TOA', rows: [
    ['COLEGIO'], [], [], [], [], HEADERS,
    ['0912345678', 'PEREZ ANA', 'F', '01/02/2010', '', '', '', '', ''],
    ['0912345679', 'LOPEZ CARLOS', 'M', '03/04/2011', '', '', '', '', ''],
  ] }]);

  const sheets = await readWorkbookRows(buffer);
  assert.deepEqual(sheets.map(s => s.name), ['5TOA'], 'the sheet of the workbook is read');

  const result = await importRoster(institutionId, buffer);
  assert.deepEqual(result.errors, []);
  assert.equal(result.coursesProcessed, 1);
  assert.equal(result.studentsCreated, 2);
  assert.equal(result.enrollmentsCreated, 2);

  const after = await countsOf(institutionId);
  assert.equal(after.students, 2, 'the students of the workbook were written');
  assert.equal(after.enrollments, 2);
  assert.equal(after.courses, 1);
});
