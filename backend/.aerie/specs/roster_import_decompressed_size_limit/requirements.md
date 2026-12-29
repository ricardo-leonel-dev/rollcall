# Requirements — roster_import_decompressed_size_limit

## Request (verbatim)
Si, Y explica esto de la prueba de R5 y puedes tambien crear la card en notion?

(The recorded request is the user's reply that asked for this card; the scope comes from the feature
description, labelled below.)

Description (from the feature card): POST /api/import/roster acepta hasta 20 MB comprimidos (multer),
pero exceljs descomprime el libro .xlsx completo en memoria antes de leerlo: un archivo chico con
contenido muy comprimible puede ocupar cientos de MB o GB y tumbar el proceso del backend. Antes de
llamar a exceljs, inspeccionar el directorio del zip (tamaños descomprimidos declarados y cantidad de
entradas) y rechazar el archivo si supera un límite, sin escribir nada. Follow-up de la feature 75
(replace_xlsx_dependency).

## Assumptions
- S1: limits are fixed constants in code, not env vars: 100 MB total uncompressed, 1000 entries (the description says "supera un límite" and names no value or configuration).
- S2: no per-entry compression-ratio limit; the total-size cap already bounds memory, and a ratio rule rejects legitimate, highly repetitive sheet XML (the description only names "tamaños descomprimidos declarados y cantidad de entradas").
- S3: declared sizes can lie (JSZip, which exceljs uses, only notices a size mismatch after inflating the whole entry), so the guard also inflates every entry itself with an output cap and rejects when the real bytes pass the limit (the description says "inspeccionar el directorio" — this goes one step further on purpose).
- S4: the rejection answers 400, like the other unreadable-file answers of this endpoint and the multer size limit, with `{ error }` only (the description says "4xx y mensaje propio").
- S5: one message for "too large once decompressed" and another for "too many entries" (the acceptance says "mensaje propio" for each case).
- S6: there is no temp file to clean up: multer uses `memoryStorage`, so the upload only lives in the request's buffer (the context asks about "cleanup of the uploaded temp file").
- S7: a rejected file records no event at all, neither `RosterImported` nor an access event, the same as today's other rejected uploads; the 4xx is still logged by `errorMiddleware` (the acceptance says "no escribe ... eventos (RosterImported incluido)").
- S8: a zip whose directory cannot be read by the guard (no end record, offsets out of the buffer, a compression method other than stored/deflate, Zip64 markers) is refused with the existing "Archivo inválido" message, except Zip64 size/count markers, which are refused as too large (the description is silent on malformed directories).
- S9: the multer 20 MB compressed limit and its (pre-existing, inaccurate "8 MB") message are not changed here.

## R1 — Declared uncompressed size limit
WHEN an uploaded workbook's central directory declares a total uncompressed size above 100 MB
(104 857 600 bytes), the system SHALL refuse it with 400 and the message
`El archivo es demasiado grande una vez descomprimido (máximo 100 MB)` before inflating any entry or
loading it with exceljs.

| Case | Input | Expected |
|---|---|---|
| a | one entry declaring 100 MB + 1 byte, real data tiny | refused, size message, status 400 |
| b | three entries each declaring 40 MB (sum 120 MB), real data tiny | refused, size message |
| c | an entry whose declared size is the Zip64 marker `0xFFFFFFFF` | refused, size message |

## R2 — Entry count limit
WHEN an uploaded workbook's central directory lists more than 1000 entries, the system SHALL refuse it
with 400 and the message `El archivo tiene demasiadas partes internas para ser un libro de nómina
(máximo 1000)`.

| Case | Input | Expected |
|---|---|---|
| a | zip with 1001 empty entries | refused, entry message, status 400 |
| b | end record declaring the Zip64 count marker `0xFFFF` | refused, entry message |

## R3 — Real inflated size limit
IF the entries of an uploaded workbook inflate to more than 100 MB in total while their declared sizes
stay under the limit THEN the system SHALL stop inflating at the limit and refuse the file with 400 and
the R1 size message.

| Case | Input | Expected |
|---|---|---|
| a | one deflated entry declaring 1 KB that inflates to 101 MB of zeros | refused, size message |
| b | two deflated entries each declaring 1 KB that inflate to 60 MB each | refused, size message |

## R4 — A refused file writes nothing
WHEN an import is refused by R1, R2 or R3, the system SHALL write no student, guardian, enrollment,
course or domain event (including `RosterImported`), and `POST /api/import/roster` SHALL answer
`{ error: <message> }` with status 400.

| Case | Input | Expected |
|---|---|---|
| a | `importRoster` with an R1 bomb | throws status 400 + size message; counts of students, enrollments, courses and events of the institution unchanged |
| b | `POST /api/import/roster` with an R3 bomb | 400, body `{ error: <size message> }`, no new event for the institution |

## R5 — Unreadable zip directory
IF the guard cannot read the zip directory of a file that starts with the zip signature THEN the system
SHALL refuse it with 400 and the existing message
`Archivo inválido: se espera un libro de Excel .xlsx`.

| Case | Input | Expected |
|---|---|---|
| a | zip signature followed by bytes with no end-of-central-directory record | invalid-workbook message |
| b | central directory offset pointing past the end of the buffer | invalid-workbook message |
| c | an entry with compression method 12 (bzip2) | invalid-workbook message |

## P1 — Normal workbooks import as before
Every workbook built by the existing tests (`tests/roster-workbook-reader.test.ts`,
`tests/roster-import-transaction.test.ts`, the import cases of `tests/access-events.test.ts`) is read
and imported with the same result (existing tests pass unchanged).

## P2 — Existing refusals keep their messages
A file that is not a zip, an empty file, a csv, a corrupt zip, a zip that is not a workbook and an .xls
file are still refused with the messages they get today (existing cases in
`tests/roster-workbook-reader.test.ts` pass unchanged).
