# Tasks — roster_import_decompressed_size_limit

Run the touched tests with `timeout 580 tests/run.sh` (the new file must be added to it first, T1).

- [x] T1 Create `tests/roster-import-size-limit.test.ts` with the in-memory zip writer (design.md
  "Test fixtures") and add it to the compile and run lists of `tests/run.sh`.
- [x] T2 (R1, R2, R3, R5) In `tests/roster-import-size-limit.test.ts`, add table-driven tests calling
  `readWorkbookRows`: R1 a–c, R2 a–b, R3 a–b, R5 a–c, each asserting `status === 400` and the exact
  message. Run: they fail.
- [x] T3 (R1, R2, R3, R5) Add `src/services/workbook-zip-guard.ts` (`assertWorkbookWithinLimits`,
  limits and messages) and call it in `readWorkbookRows` after the signature checks, before exceljs.
  T2 passes.
- [x] T4 (R4) In `tests/roster-import-size-limit.test.ts`, add R4a: `importRoster` on an institution with
  an active year and an R1 bomb throws 400 + size message and leaves students, enrollments, courses and
  events of that institution unchanged.
- [x] T5 (R4) In `tests/access-events.test.ts`, extend the import test with R4b: `POST /api/import/roster`
  with an R3 bomb answers 400 `{ error: <size message> }` and records no event.
- [x] T6 (P1, P2) Run `tests/roster-workbook-reader.test.ts`, `tests/roster-import-transaction.test.ts`
  and `tests/access-events.test.ts` unchanged apart from T5: all pass.
- [x] T7 (R1–R5, P1, P2) Full `timeout 580 tests/run.sh` and `pnpm build` pass.
