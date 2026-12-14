import zlib from 'node:zlib';

export const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 1000;
export const TOO_LARGE_UNCOMPRESSED = 'El archivo es demasiado grande una vez descomprimido (máximo 100 MB)';
export const TOO_MANY_ENTRIES = 'El archivo tiene demasiadas partes internas para ser un libro de nómina (máximo 1000)';

const END_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_MARKER_32 = 0xffffffff;
const ZIP64_MARKER_16 = 0xffff;
const CENTRAL_FIXED = 46;
const LOCAL_FIXED = 30;
const STORED = 0;
const DEFLATE = 8;
// A Zip64 trailer (its end record and then its 20-byte locator) stands right
// before the end record: the window is a little wider than those two records.
const ZIP64_TRAILER_WINDOW = 256;

function refusal(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

// JSZip looks for the end record from the very end of the file, over the whole
// buffer, and keeps the last one it finds; the guard looks the same way, so
// both of them read the same record.
function findEndRecord(buffer: Buffer): number {
  for (let offset = buffer.length - 4; offset >= 0; offset -= 1) {
    if (buffer.readUInt32LE(offset) === END_SIGNATURE) return offset;
  }
  return -1;
}

function hasSignature(buffer: Buffer, signature: number, from: number, to: number): boolean {
  for (let offset = Math.max(0, from); offset + 4 <= to; offset += 1) {
    if (buffer.readUInt32LE(offset) === signature) return true;
  }
  return false;
}

function u16(buffer: Buffer, offset: number, invalid: () => Error): number {
  if (offset < 0 || offset + 2 > buffer.length) throw invalid();
  return buffer.readUInt16LE(offset);
}

function u32(buffer: Buffer, offset: number, invalid: () => Error): number {
  if (offset < 0 || offset + 4 > buffer.length) throw invalid();
  return buffer.readUInt32LE(offset);
}

// A workbook is a zip, and a zip can say anything about itself: the sizes its
// directory declares are read first, and every entry is then inflated under
// the cap that is left, because JSZip only notices that an entry is bigger
// than it declared once it has inflated the whole of it.
//
// The guard reads the file exactly the way JSZip (the parser exceljs loads
// the workbook with) does, and refuses everything the two could read
// differently: the directory has to end where the end record begins, the
// records it holds have to be the ones the end record declares, and no field
// may send JSZip to a Zip64 record the guard does not read.
export function assertWorkbookWithinLimits(buffer: Buffer, invalidMessage: string): void {
  const invalid = () => refusal(invalidMessage);
  const tooLarge = () => refusal(TOO_LARGE_UNCOMPRESSED);
  const tooManyEntries = () => refusal(TOO_MANY_ENTRIES);

  const end = findEndRecord(buffer);
  if (end < 0) throw invalid();

  // Any of these fields with its marker makes JSZip read the Zip64 end record
  // instead of this one, with the directory offset and size of that record.
  const diskNumber = u16(buffer, end + 4, invalid);
  const diskWithCentralDirStart = u16(buffer, end + 6, invalid);
  const recordsOnThisDisk = u16(buffer, end + 8, invalid);
  const declaredEntries = u16(buffer, end + 10, invalid);
  const directorySize = u32(buffer, end + 12, invalid);
  const directoryOffset = u32(buffer, end + 16, invalid);

  if (diskNumber === ZIP64_MARKER_16 || diskWithCentralDirStart === ZIP64_MARKER_16) throw invalid();
  if (recordsOnThisDisk === ZIP64_MARKER_16 || declaredEntries === ZIP64_MARKER_16) throw tooManyEntries();
  if (directorySize === ZIP64_MARKER_32 || directoryOffset === ZIP64_MARKER_32) throw tooLarge();

  // A Zip64 locator in front of the end record is the other way into that
  // record; the fields above are enough to refuse it, this is the belt.
  if (hasSignature(buffer, ZIP64_LOCATOR_SIGNATURE, end - ZIP64_TRAILER_WINDOW, end)) throw invalid();

  if (declaredEntries > MAX_ZIP_ENTRIES) throw tooManyEntries();

  // JSZip shifts every offset of the file by the bytes that stand in front of
  // the directory (reader.zero), so a file whose directory does not end
  // exactly where the end record begins is read shifted by JSZip and unshifted
  // here: the guard refuses it instead of inspecting other bytes.
  const directoryEnd = directoryOffset + directorySize;
  if (directoryEnd !== end) throw invalid();

  const records: Array<{ method: number; compressedSize: number; localOffset: number }> = [];
  let declaredBytes = 0;
  let cursor = directoryOffset;

  while (cursor < directoryEnd) {
    if (cursor + CENTRAL_FIXED > directoryEnd) throw invalid();
    if (u32(buffer, cursor, invalid) !== CENTRAL_SIGNATURE) throw invalid();

    const method = u16(buffer, cursor + 10, invalid);
    const compressedSize = u32(buffer, cursor + 20, invalid);
    const uncompressedSize = u32(buffer, cursor + 24, invalid);
    const nameLength = u16(buffer, cursor + 28, invalid);
    const extraLength = u16(buffer, cursor + 30, invalid);
    const commentLength = u16(buffer, cursor + 32, invalid);
    const localOffset = u32(buffer, cursor + 42, invalid);

    if (compressedSize === ZIP64_MARKER_32 || uncompressedSize === ZIP64_MARKER_32
      || localOffset === ZIP64_MARKER_32) throw tooLarge();
    if (method !== STORED && method !== DEFLATE) throw invalid();

    // A record that reaches past the directory would be read further by
    // JSZip than by the guard.
    const recordEnd = cursor + CENTRAL_FIXED + nameLength + extraLength + commentLength;
    if (recordEnd > directoryEnd) throw invalid();

    declaredBytes += uncompressedSize;
    if (declaredBytes > MAX_UNCOMPRESSED_BYTES) throw tooLarge();

    records.push({ method, compressedSize, localOffset });
    if (records.length > MAX_ZIP_ENTRIES) throw tooManyEntries();

    cursor = recordEnd;
  }

  // JSZip keeps reading records while the signature matches, whatever the end
  // record says: the records walked here have to be exactly the ones the end
  // record declares, and they have to end exactly where it begins.
  if (cursor !== directoryEnd || records.length !== declaredEntries) throw invalid();

  let inflatedBytes = 0;

  for (const record of records) {
    if (u32(buffer, record.localOffset, invalid) !== LOCAL_SIGNATURE) throw invalid();

    // The lengths of the local header are the ones that say where the data
    // of the entry starts; they can differ from the ones of the directory.
    const nameLength = u16(buffer, record.localOffset + 26, invalid);
    const extraLength = u16(buffer, record.localOffset + 28, invalid);
    const dataStart = record.localOffset + LOCAL_FIXED + nameLength + extraLength;
    const dataEnd = dataStart + record.compressedSize;
    if (dataStart > buffer.length || dataEnd > buffer.length) throw invalid();

    if (record.method === STORED) {
      inflatedBytes += record.compressedSize;
      if (inflatedBytes > MAX_UNCOMPRESSED_BYTES) throw tooLarge();
      continue;
    }

    let entry: Buffer;
    try {
      entry = zlib.inflateRawSync(buffer.subarray(dataStart, dataEnd), {
        maxOutputLength: Math.max(1, MAX_UNCOMPRESSED_BYTES - inflatedBytes),
      });
    } catch (err: any) {
      if (err?.code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
      throw invalid();
    }

    inflatedBytes += entry.length;
    if (inflatedBytes > MAX_UNCOMPRESSED_BYTES) throw tooLarge();
  }
}
