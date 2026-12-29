# Design — roster_import_decompressed_size_limit

Conventions: `docs/conventions.md` "Error Handling" (thrown `Object.assign(new Error(msg), { status })`,
`errorMiddleware` is the only place that writes the response). No new dependency.

## Where the guard runs

`importRoster` calls `readWorkbookRows(buffer)` before it looks up the active year or opens any
transaction, so a throw there writes nothing (R4 holds by construction; the test proves it).
`readWorkbookRows` already checks the `.xls` and zip signatures; the guard runs right after those
checks and before `new ExcelJS.Workbook()` / `workbook.xlsx.load`.

The upload is held by multer `memoryStorage` (`src/controllers/import.controller.ts`): there is no temp
file, so there is nothing to clean up. The controller and its 20 MB multer limit do not change.

## Files

| File | Change |
|---|---|
| `src/services/workbook-zip-guard.ts` (new) | the guard: directory parsing + capped inflation, ~120 lines |
| `src/services/import.service.ts` | call `assertWorkbookWithinLimits(buffer)` in `readWorkbookRows`; reuse `invalidWorkbook()` |
| `tests/roster-import-size-limit.test.ts` (new) | R1, R2, R3, R4a, R5; owns a small hand-made zip writer |
| `tests/access-events.test.ts` | R4b: one more rejected case in the import test |
| `tests/run.sh` | compile and run the new test file |

## New module `src/services/workbook-zip-guard.ts`

```ts
export const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 1000;
export const TOO_LARGE_UNCOMPRESSED = 'El archivo es demasiado grande una vez descomprimido (máximo 100 MB)';
export const TOO_MANY_ENTRIES = 'El archivo tiene demasiadas partes internas para ser un libro de nómina (máximo 1000)';

// Throws Object.assign(new Error(msg), { status: 400 }) on any refusal.
export function assertWorkbookWithinLimits(buffer: Buffer, invalidMessage: string): void;
```

The invalid-workbook message is passed in (or the constant moved and exported) so R5 reuses the exact
string `readWorkbookRows` already uses; pick whichever keeps a single definition of it.

Algorithm (all reads bounds-checked; any out-of-range read → invalid-workbook error, R5):

1. **End record.** Scan backwards from the end for signature `0x06054b50`, at most
   22 + 65 535 bytes (max comment). Not found → invalid (R5a).
2. **Counts and offsets.** Read total entries (u16 @10), directory size (u32 @12), directory offset
   (u32 @16). Entries `0xFFFF` or size/offset `0xFFFFFFFF` (Zip64 markers): entries marker → too many
   entries (R2b); size/offset marker → too large (R1c). Entries > 1000 → too many entries (R2a).
   Directory offset + size past the buffer → invalid (R5b).
3. **Declared pass.** Walk the central directory (signature `0x02014b50`, 46-byte fixed header + name +
   extra + comment). For each entry read method (u16 @10), compressed size (u32 @20), uncompressed size
   (u32 @24), local header offset (u32 @42). Any size `0xFFFFFFFF` → too large (R1c). Method not 0
   (stored) or 8 (deflate) → invalid (R5c). Sum uncompressed sizes; sum > limit → too large (R1a/b).
   No inflation happens in this pass, so R1 refuses before any inflate.
4. **Real pass.** For each entry: local header at its offset (signature `0x04034b50`); data starts at
   `offset + 30 + localNameLen + localExtraLen` (local lengths, which may differ from the central
   ones); data length is the **central** compressed size (the local header's sizes are zero when the
   data-descriptor flag, bit 3, is set — same source JSZip uses). Stored: real size = compressed size.
   Deflate: `zlib.inflateRawSync(slice, { maxOutputLength: remaining })` where
   `remaining = MAX_UNCOMPRESSED_BYTES - inflatedSoFar` (minimum 1). A `RangeError` with code
   `ERR_BUFFER_TOO_LARGE` → too large (R3). Any other zlib error → invalid (R5). Add the real length
   to `inflatedSoFar` and drop the buffer before the next entry.

Why step 4 exists: exceljs 4.4.0 loads through `JSZip.loadAsync`; JSZip compares the inflated length
with the declared one only after it has inflated the whole entry ("uncompressed data size mismatch"),
so an entry that declares 1 KB and holds 1 GB of zeros reaches memory before anything notices. Peak
memory of the guard is one entry, at most 100 MB, bounded by `maxOutputLength`.

Overlapping entries (several directory records pointing at the same data) are counted once per record,
so they also hit the cap in step 4.

## Status and message

400, like `invalidWorkbook()`, the `.xls` refusal and multer's `LIMIT_FILE_SIZE` on this endpoint. The
frontend import screen (`frontend/src/app/features/admin/admin.component.ts` `onRosterFile`) shows
`err.error.error` for any error status, falling back to `Error al importar`; it needs no change.

## Audit and logging

Nothing is recorded: `RosterImported` is written at the end of `importRoster`, and no access event
exists for a refused upload (same as a missing file or a non-workbook today). `errorMiddleware` already
logs every thrown error with the request logger, so the refusal is visible in the logs without new code.

## Discarded alternatives

- **Trust only the declared sizes** (what the description literally asks): rejected, since a crafted
  zip declares small sizes and JSZip still inflates the full entry before its mismatch check (above).
- **413 Payload Too Large**: more precise HTTP, rejected for consistency with every other file refusal
  of this endpoint (400) and because the frontend reads only the message.
- **Per-entry compression-ratio limit**: rejected; shared strings and styles XML of a real workbook
  compress far beyond 100:1 at times, so a ratio rule refuses valid files while the total cap already
  bounds memory.
- **Env-configurable limits**: rejected for now; no deployment needs different values, and constants
  keep the tests independent of the environment. Easy to add later in the same module.
- **A zip library (yauzl, fflate) for the guard**: rejected; it adds a dependency right after feature 75
  removed one, for ~120 lines of directory reading.
- **Stream the upload with a byte counter inside exceljs**: rejected; `workbook.xlsx.load` takes a
  buffer and gives no hook into JSZip's inflation.

## Test fixtures

Tests build zips in memory with a ~60-line writer in the test file: local header + data + central
record per entry + end record, using `zlib.deflateRawSync` and `zlib.crc32` (Node 22). It must let a
case set the declared uncompressed size independently of the real data (R1, R3), the method (R5c),
the entry count (R2) and the end record's counts/offset (R2b, R5b). Inflating 101 MB of zeros takes
well under a second. Tests assert behavior (status, message, rows and events written), never the text
of `src/`, `package.json` or the lockfile.
