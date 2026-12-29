# Tasks — Export modes, student filter and clean excel-service errors

Production code: `src/services/export.service.ts`, `src/controllers/export.controller.ts`.
New tests: `tests/export-modes.test.ts` (add it to both lists in `tests/run.sh`). Edited test:
`tests/access-events.test.ts` (request URLs of the export test only, P1). The suite has no per-file
flag; run it with `timeout 580 bash tests/run.sh`. Tests assert HTTP behavior, the query excel-service
received, and `domain_events` rows — never the text of source or config files.

- [x] T1 (P1) Run `tests/access-events.test.ts` on the unchanged code and record it passes (baseline).
      Then edit only the request URLs of its export test ("R5: an export records the filters it used,
      and a rejected one records nothing"): every URL with `quarter_id` (the quarter export, `quarter_id=0`,
      the other-year quarter) gets `mode=quarter` and loses `date_from`/`date_to`; every other export URL
      gets `mode=custom`. Change no assertion, fixture or expected value.
- [x] T2 (R1–R6) Create `tests/export-modes.test.ts` with the fixture and the recording excel-service stub
      (design.md "Testing approach"); add it to `tests/run.sh`.
- [x] T3 (R1, R3c/d) Add `test('mode and the params each mode accepts')`: table over R1 rows a–j (row i:
      no `mode` and `mode=`, each with otherwise valid params, → 400 `mode debe ser quarter, full_year o
      custom`; row j: `mode=quarter&mode=custom` with otherwise valid params, same 400), R3c (each listed
      value, → `enrollment_ids debe ser una lista de enteros positivos`) and R3d — exact status and `error`
      text; after the table, assert the stub recorded zero requests and the institution has zero
      `ExcelExported` events (R1k). Then add `ExportMode`, `ExportRequest`, `parseExportQuery` (validation
      steps 1–6) and make the controller call it.
- [x] T4 (R2, R3a/b/e) Add `test('only the params of the mode are forwarded')`: R2 a–d, R3 a/b/e
      (`enrollment_ids` present with the right values in every mode), R2e (404, no stub request). Then
      rewrite `exportExcel` to take `ExportRequest` and build the query with `URLSearchParams` per mode.
- [x] T5 (R4) Add `test('excel-service errors reach the client without prefix')`: stub answers each R4
      row a–f; assert status, exact JSON `error`, R4d original text absent from body and headers, R4g no
      `Error en excel-service` anywhere in the body, R4h event count unchanged. Then the error mapping of
      design.md.
- [x] T6 (R5) Add `test('the file is passed through with its headers')`: stub answers a fixed binary buffer
      (including non-UTF-8 bytes, e.g. `0x50 0x4b 0x03 0x04 0xff 0x00`) with `application/zip` +
      zip filename (R5a), an xlsx with full-year filename (R5b), and one with no headers (R5c); assert
      headers and `Buffer.compare(body, sent) === 0`. Implement only if it fails (controller pipe is
      expected to already satisfy it, S7).
- [x] T7 (R6) Add `test('the export event records mode and student filter')`: R6 a–d, `assert.deepEqual`
      on the whole `payload.filters` object for each row. Then extend the event filters in
      `exportExcel`.
- [x] T8 (P1) Re-run `tests/access-events.test.ts` (with T1's URL edit only), then the full suite
      (`timeout 580 bash tests/run.sh`) and `pnpm build`; all green. Record the R/P → test mapping in
      `progress/export_modes_and_student_filter/impl.md`.
