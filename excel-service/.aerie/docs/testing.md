# Testing

## Discovery

- Tests are Go test files of the module's single package: `*_test.go` at the project root, `package main`.
- The automated check runs Go's package pattern (`./...`) and picks up every one of them: a new test file or a new test function runs without a change to the configuration.

## Writing a test

- A test joins `export_test.go` or a new `*_test.go` file of the same package, without the `_test` package suffix.
- A test is named TestFunction or TestFunction_Behavior, in English.
- Table-driven cases run as subtests with `t.Run(tc.name, ...)`; a helper takes `*testing.T` first and calls `t.Helper()`.
- Framework: the standard `testing` package only, no assertion library; assertions are plain `if` with `t.Fatalf` / `t.Errorf`.
- Environment: a test uses no database, no network, no environment variable and no credential; the handler tests pass a nil pool and exercise only the rejections that come before the first query.
- No automated test runs the SQL: a change to a query is checked by a person with a real export. The code that reads the rows is tested with a fake pgx.Rows; a test never needs a database.
- Fixtures: domain data is built in memory (`courseData`, `rosterStudent`, `absenceRecord`); a workbook is built in memory (`buildSyntheticTrimesterWorkbook`) or is the real `plantilla_asistencia.xlsx` of the project root.
- Dates and columns are read from the real template with `probeTemplate` / `probeSheet` / `probeSheetMonth`, never hardcoded.
- Isolation: generated output goes to `t.TempDir()`, never to a fixed path and never to `OUTPUT_DIR`.
- Golden files: `testdata/single_trimester_golden*.txt` hold a canonical text dump of the produced workbook — one line per cell that has a value, a style or a comment: reference, value, resolved style, comment text.
- A golden file is regenerated with -update only when the change to the output is intended, never to make a failing test pass; its diff is read like a code diff, and every kind of change in it is explained by the request.
- Assertions are made on the produced `.xlsx`: cell values and styles through excelize, the comments through the `xl/comments*.xml` part. Not on internal bookkeeping.
- Assertions are also made on the VML shape ids of `xl/drawings/vmlDrawing*.vml`, the sheet list and its order, the zip entry names and their order, and, for the handler, the exact status and body text.
- Never compare workbooks byte for byte; compare the canonical dump or the cell values.
- The real template is the fixture: no mock of excelize or of the template.
- Git: `export_test.go` and `testdata/` are tracked; nothing about testing stays out of git.

## Checks only a person runs

- Open a produced `.xlsx` in Excel or LibreOffice: no repair prompt, no "update links" dialog, the COUNTIF totals recalculate, the comment boxes are readable, a merged workbook shows one sheet per course.
- Run a real export against a database with data — one course and several courses, in `quarter`, `full_year` and `custom` — and check the roster order (Ñ between N and O), the withdrawn students and their marks, the grade cell and the signers.
