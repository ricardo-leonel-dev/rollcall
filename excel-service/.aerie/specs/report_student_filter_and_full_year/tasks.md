# Tasks — Student filter and export modes for the attendance export

All production code in `export.go` (or a new `export_modes.go`, design.md "Files to touch"); all
tests in `export_test.go`; golden fixture in `testdata/`. Run a single test with
`go test -run '<TestName>' ./...`; before ready: `go build ./... && gofmt -l . && go vet ./... && go test ./...`.

- [x] T1 (P1) Before touching production code: add the `dumpWorkbook(t, path) string` helper (design.md
      "Testing approach": value, resolved fill/border/alignment and comment text per cell, sorted) and
      `TestProcessCourse_SingleTrimesterGolden` (fixture: 3 students via `probeTemplate` dates, a noted
      `F`, an `AT`, a `J` with reason, one withdrawn student). It compares against
      `testdata/single_trimester_golden.txt` and rewrites it when run with `-update` (a `flag.Bool`).
      Generate the golden from the unchanged code and keep it.
- [x] T2 (P1) Extract `fillSheet` from `processCourse` (pure move, design.md signatures). T1's golden
      and every existing `TestProcessCourse_*` must pass unchanged.
- [x] T3 (R2a/b/g/h, R4a/b) Add `TestParseIntList` (absent → present=false; `1,2` → [1 2]; `3,1,3` →
      [3 1] (deduplicated, first-occurrence order, R2h); ``, `abc`, `1,x`, `0`, `-3`, `5,0` → error with
      the exact R2a Spanish message) and `TestParseExportMode` (`quarter`/`full_year`/`custom` → their
      modes; ``, `bogus`, `trimester` → error with the R4a message), then `parseIntList` and
      `parseExportMode`. Make `parseCourseIDs` reuse `parseIntList` only if its behavior stays identical
      (it accepts `0`/negatives today).
- [x] T4 (R2a/b/g, R4) Add `TestCheckModeParams` (R4 c/d/f/g/h, plus each mode with only its valid params
      → nil) and `TestExportHandler_RejectsBadParams` (httptest, nil pool, valid base params): every R4
      row a–l and R2 a/b/g → 400 with the exact Spanish message of design.md "Error paths" (final
      message list). Then `checkModeParams`, the validation order of design.md "HTTP contract" (steps
      1–6) in `exportExcelHandler`, and the Spanish translation of the pre-existing messages: the
      integer check, the three `resolveTrimesterSheetIndex` errors, `Invalid date format` and
      `Course <id> not found` (S13).
- [x] T5 (R1, R3) Add `TestFilterEnrollments` (table-driven, input already through
      `visibleCourseData`): R1 a/b/e and R3 a/b/c — asserts kept roster names, kept `rosterNumber`
      values, kept records, and that the input slices are not mutated. Then `filterEnrollments`.
- [x] T6 (R1a, R3a) Add `TestProcessCourse_StudentFilter`: course ANA/BETO/CARLA each with an `F`,
      filtered to BETO through `visibleCourseData` + `filterEnrollments`; assert A11 = 2, B11 = BETO,
      BETO's `F` cell and style, and that no other roster name appears in B11:B40 and no `F` of
      ANA/CARLA is written.
- [x] T7 (R5, R6, R7) Add `TestQuarterModeRange`, `TestFullYearRanges`, `TestCustomRanges`
      (table-driven, fixture Q1/Q2/Q3 of requirements R5): R5 a/b/c (c → exact 422 text); R6 a (3 full
      ranges, `visibleFrom` = quarter starts, year range 2026-09-01..2027-06-30), b (Q2 missing → empty,
      `visibleFrom` = year start), c (Q3 missing → year end 2027-02-28), d (none → 422 text); R7 a–e
      (d → 422 text; c with the shifted Q1 end, gap days in no range). Then `quarterRange`,
      `sheetRange`, `quarterModeRange`, `fullYearRanges`, `customRanges`.
- [x] T8 (R9) Add `TestEmptyCoursesError` (all have rows → nil; one empty → singular text; two empty →
      plural text with both names in input order; a course with rows in only one sheet counts as
      non-empty). Then `emptyCoursesError`.
- [x] T9 (R6a/b/e/f, R7a/b, R1c/d) Add `TestProcessCourseSheets`: from one course fixture using
      `probeTemplate`-style dates per sheet. Assert: 3 sheets kept in template order with template
      names, each sheet's `dumpWorkbook` equal to `processCourse` with that `sheetIndex` and the same
      days/cd, ignoring the sheet name (R6a); a `days == nil` sheet has roster, header and signers but no
      `F`/`AT`/`J` and no comments (R6b, S5); a withdrawn student in sheets 1–2 and not in sheet 3,
      sheet 3 renumbered (R6e); a 2-sheet call (indices 0,1) leaves exactly `1ER TRIMESTRE`,
      `2DO TRIMESTRE` (R7a) and a 1-sheet call only `1ER TRIMESTRE` (R7b); no `xl/externalLinks` part
      and unique `_x0000_s` ids in every `vmlDrawing` (R6f); a filtered cd writes only the filtered
      student (R1c), and filtered to a student withdrawn before Q3 lists them in sheets 1–2 only (R1d). Then `courseSheet` and `processCourseSheets`.
- [x] T10 (R8c/d/e) Add `TestUniqueEntryNames` (no repeats unchanged; `X.xlsx` ×3 → `X.xlsx`,
      `X_2.xlsx`, `X_3.xlsx`) and `TestWriteZip` (2 files → zip with exactly those entry names, in
      order, contents byte-equal to the sources). Then `uniqueEntryNames` and `writeZip`.
- [x] T11 (R2c–e, R5, R6, R7, R8, R9, P1) Wire the DB part of `exportExcelHandler` (design.md "Handler
      flow"): enrollment validation query (404), quarters query + range resolution (422), per-course
      absences over the overall window, per-sheet split + `visibleCourseData` + `filterEnrollments`,
      `emptyCoursesError` (422), then quarter → `processCourse` + `mergeWorkbooks` as today with the
      quarter's dates in the file name; full_year/custom → `processCourseSheets`, single xlsx or zip
      with the S11 file names; a `defer` removing every temp xlsx and the zip on every path; nothing
      written to `OUTPUT_DIR` before the 404/422 checks. DB-dependent: covered by T13.
- [x] T12 (P1) Re-run `TestProcessCourse_SingleTrimesterGolden` and the full suite; the golden must be
      unchanged since T1 (never regenerated with `-update` after T1).
- [x] T13 (R2c–e/h, R5, R6b–d, R7, R8, R9, P1) Level 2 (`docs/verification.md`) with `docker compose up
      --build`, real ids, `curl -D -`: (1) P1: pre-change binary with `quarter_sequence=n&date_from=
      start_n&date_to=end_n` vs new binary with `mode=quarter&quarter_sequence=n`, one and two courses
      — same headers and equal `dumpWorkbook`-style dumps; (2) no `mode` → 400; (3) `enrollment_ids` of
      a course not in `course_ids` → 404 `Matrícula <id> no encontrada`; a duplicated valid id → 200,
      same dump as the single id (R2h); a nonexistent `course_ids` id → 404 `Curso <id> no encontrado`;
      (4) `mode=full_year` one course → xlsx, 3 sheets, full
      trimesters; two courses → `application/zip`, 2 entries in `course_ids` order; (5) `mode=custom`
      across Q1–Q2 → 2 sheets; a range after every quarter → 422 text; (6) a course with no visible
      students (or a filter of another course's enrollment plus that course) → 422 naming it;
      (7) `ls OUTPUT_DIR` shows no `temp_*` after success, after a 404 and after a 422. Record
      commands and results in `progress/<name>/impl.md`.
