import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';
import { readWorkbookRows } from '../src/services/import.service';

type SheetSpec = {
  name: string;
  cells?: Array<[string, ExcelJS.CellValue]>;
  merges?: string[];
  hidden?: boolean;
};

// A workbook written cell by cell, so a case can leave a cell without a
// value, merge a range or hide a sheet.
async function buildBook(sheets: SheetSpec[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const worksheet = workbook.addWorksheet(sheet.name);
    if (sheet.hidden) worksheet.state = 'hidden';
    for (const [address, value] of sheet.cells ?? []) {
      worksheet.getCell(address).value = value;
    }
    for (const range of sheet.merges ?? []) {
      worksheet.mergeCells(range);
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function rowsOf(buffer: Buffer, sheetName: string): Promise<unknown[][]> {
  const sheets = await readWorkbookRows(buffer);
  const sheet = sheets.find(s => s.name === sheetName);
  assert.ok(sheet, `the sheet ${sheetName} was read`);
  return sheet!.rows;
}

test('the sheets of the workbook are read in the order of their tabs', async () => {
  const buffer = await buildBook([
    { name: 'B', cells: [['A1', 'b']] },
    { name: 'A', cells: [['A1', 'a']] },
    { name: 'C', cells: [['A1', 'c']] },
  ]);

  const sheets = await readWorkbookRows(buffer);

  assert.deepEqual(sheets.map(s => s.name), ['B', 'A', 'C']);
});

test('a cell of the used range without a value is read as an empty string', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', 'x'], ['C1', 'y']] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['x', '', 'y']]);
});

test('an empty row between rows with data stays in the matrix', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', 'x'], ['A3', 'y']] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['x'], [''], ['y']]);
});

test('every row of the matrix has the width of the used range', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', 'x'], ['B1', 'y'], ['A2', 'z']] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['x', 'y'], ['z', '']]);
});

test('the matrix starts at the first cell of the used range', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['C3', 'hi'], ['D5', 5]] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['hi', ''], ['', ''], ['', 5]]);
});

test('a sheet without a single cell is read as an empty matrix', async () => {
  const buffer = await buildBook([{ name: 'S1' }]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), []);
});

test('a hidden sheet is read like a visible one', async () => {
  const buffer = await buildBook([
    { name: 'S1', hidden: true, cells: [['A1', 'x'], ['B1', 'y']] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['x', 'y']]);
});

test('a text cell is read as its text', async () => {
  const buffer = await buildBook([{ name: 'S1', cells: [['A1', 'PEREZ ANA']] }]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['PEREZ ANA']]);
});

test('a number cell is read as a number', async () => {
  const buffer = await buildBook([{ name: 'S1', cells: [['A1', 991606679]] }]);

  const rows = await rowsOf(buffer, 'S1');
  assert.equal(typeof rows[0][0], 'number');
  assert.equal(rows[0][0], 991606679);
});

test('a boolean cell is read as a boolean', async () => {
  const buffer = await buildBook([{ name: 'S1', cells: [['A1', true]] }]);

  const rows = await rowsOf(buffer, 'S1');
  assert.equal(typeof rows[0][0], 'boolean');
  assert.equal(rows[0][0], true);
});

test('a date cell is read as the day the calendar shows', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', new Date(Date.UTC(2010, 4, 3))]] },
  ]);

  const rows = await rowsOf(buffer, 'S1');
  assert.ok(rows[0][0] instanceof Date, 'the cell is read as a date');
  assert.equal((rows[0][0] as Date).toISOString().slice(0, 10), '2010-05-03');
});

test('a formula cell is read as the result it has saved', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', { formula: '1+1', result: 2 }]] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [[2]]);
});

test('a formula cell without a saved result is read as an empty string', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', 'x'], ['B1', { formula: '1+1' }]] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['x', '']]);
});

test('a rich text cell is read as its plain text', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', { richText: [{ text: 'PEREZ ' }, { text: 'ANA' }] }]] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['PEREZ ANA']]);
});

test('a hyperlink cell is read as the text it shows', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', { text: 'correo@x.com', hyperlink: 'mailto:correo@x.com' }]] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['correo@x.com']]);
});

test('an error cell is read as an empty string', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', { error: '#N/A' }]] },
  ]);

  assert.deepEqual(await rowsOf(buffer, 'S1'), [['']]);
});

test('a merged range keeps its value only in the cell that leads it', async () => {
  const buffer = await buildBook([
    { name: 'S1', cells: [['A1', 'NOMINA'], ['A5', 'a']], merges: ['A5:B5'] },
  ]);

  const rows = await rowsOf(buffer, 'S1');
  assert.equal(rows[4][0], 'a');
  assert.equal(rows[4][1], '');
});

const INVALID_WORKBOOK = 'Archivo inválido: se espera un libro de Excel .xlsx';
const UNSUPPORTED_XLS = 'El formato .xls no es compatible: guarda el archivo como .xlsx e intenta de nuevo';

// A zip file with one file inside, stored without compression: it is a
// valid zip, but it is not an Excel workbook.
function zipWithText(name: string, content: string): Buffer {
  const data = Buffer.from(content, 'utf8');
  const nameBytes = Buffer.from(name, 'utf8');
  const crc = zlib.crc32(data);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBytes.length, 12);
  end.writeUInt32LE(local.length + nameBytes.length + data.length, 16);

  return Buffer.concat([local, nameBytes, data, central, nameBytes, end]);
}

test('a file that is not a workbook is refused', async () => {
  await assert.rejects(
    () => readWorkbookRows(Buffer.from('hello world', 'utf8')),
    { status: 400, message: INVALID_WORKBOOK },
  );
});

test('a file of random bytes is refused', async () => {
  const bytes = Buffer.alloc(500);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37) % 251;

  await assert.rejects(
    () => readWorkbookRows(bytes),
    { status: 400, message: INVALID_WORKBOOK },
  );
});

test('an empty file is refused', async () => {
  await assert.rejects(
    () => readWorkbookRows(Buffer.alloc(0)),
    { status: 400, message: INVALID_WORKBOOK },
  );
});

test('a csv file is refused', async () => {
  await assert.rejects(
    () => readWorkbookRows(Buffer.from('a,b\n1,2', 'utf8')),
    { status: 400, message: INVALID_WORKBOOK },
  );
});

test('a zip with a corrupt content is refused', async () => {
  const bytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64, 0x41)]);

  await assert.rejects(
    () => readWorkbookRows(bytes),
    { status: 400, message: INVALID_WORKBOOK },
  );
});

test('a zip that is not a workbook is refused', async () => {
  await assert.rejects(
    () => readWorkbookRows(zipWithText('hola.txt', 'esto no es un libro de Excel')),
    { status: 400, message: INVALID_WORKBOOK },
  );
});

test('an xls file is refused with its own message', async () => {
  const bytes = Buffer.concat([
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    Buffer.alloc(64, 0x42),
  ]);

  await assert.rejects(
    () => readWorkbookRows(bytes),
    { status: 400, message: UNSUPPORTED_XLS },
  );
});

// The root of the project: the tests run from it, and the compiled copy
// lives outside of it.
function projectRoot(): string {
  if (fs.existsSync(path.join(process.cwd(), 'package.json'))) return process.cwd();
  let dir = __dirname;
  while (true) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
}

function sourceFilesOf(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFilesOf(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

test('the project reads the workbooks without the xlsx package', () => {
  const root = projectRoot();
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = fs.readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8');

  assert.equal(packageJson.dependencies?.xlsx, undefined, 'xlsx is not a dependency');
  assert.equal(packageJson.devDependencies?.xlsx, undefined, 'xlsx is not a development dependency');
  assert.ok(packageJson.dependencies?.exceljs, 'exceljs is the dependency that reads the workbooks');
  assert.ok(!/(^|\W)xlsx(\W|$)/m.test(lock), 'the lock file does not list xlsx');

  const sources = [...sourceFilesOf(path.join(root, 'src')), ...sourceFilesOf(path.join(root, 'tests'))];
  for (const file of sources) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!/from ['"]xlsx['"]/.test(content), `${path.relative(root, file)} does not import xlsx`);
  }
});
