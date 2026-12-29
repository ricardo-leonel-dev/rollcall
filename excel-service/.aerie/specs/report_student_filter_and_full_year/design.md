# Design — Student filter and export modes for the attendance export

Conventions, layering and error handling follow `docs/architecture.md` and `docs/conventions.md`
(flat `package main`, stdlib `net/http`, raw SQL through `pgxpool`, temp files in `OUTPUT_DIR` removed
on every path, `stripExternalLinks` on every served workbook). Only the choices made inside those
boundaries are explained here.

## Files to touch

| File | Change |
|---|---|
| `export.go` | required `mode`, `enrollment_ids`, quarters lookup, per-mode ranges, empty-course check, multi-sheet per-course writer, zip delivery; `processCourse` split into a reusable sheet filler. If it grows past ~1,500 lines, the new mode/zip code may go to a new `export_modes.go` in `package main` (architecture.md allows it). |
| `export_test.go` | new table-driven tests listed in tasks.md, plus a canonical workbook dump helper |
| `testdata/single_trimester_golden.txt` | new: canonical dump of the current single-trimester output, generated **before** any production edit (P1) |

No change to `main.go`, `db.go`, the template, or the database.

## HTTP contract (breaking, coordinated with backend feature 85)

`GET /export/excel` keeps `institution_id`, `course_ids`, `academic_year_id`, `signers`. Changes:

| Param | quarter | full_year | custom |
|---|---|---|---|
| `mode` | required | required | required |
| `quarter_sequence` / `quarter_name` | one required (sequence wins) | rejected | rejected |
| `date_from` / `date_to` | rejected | rejected | both required, `from <= to` |
| `enrollment_ids` | optional | optional | optional |

`enrollment_ids`: comma-separated positive integers; `0`/negative → 400 like a malformed list; duplicates
are deduplicated (each enrollment counted once), not an error (R2g/h).

"Rejected"/"sent" = present with a non-empty value (R4).

Validation order in `exportExcelHandler`:

1. existing integer checks for `institution_id`, `course_ids`, `academic_year_id` (message now Spanish, R4l);
2. `parseExportMode(q.Get("mode"))` (400 R4a/b);
3. `checkModeParams(mode, q)` (400 R4c/d/f/g/h);
4. quarter mode: existing `resolveTrimesterSheetIndex`, its messages translated (400 R4e/k) →
   `seq = index + 1`;
5. `enrollment_ids` → `parseIntList` (400 R2a/b/g), then dedupe preserving first occurrence (R2h);
6. custom mode: existing date parsing (400 R4i), then `from <= to` (400 R4j);
7. DB, in this order: enrollment validation (404 R2c–e); quarters load; range resolution (422 R5c,
   R6d, R7d); per-course row (404 as today), absences, roster; empty-course check (422 R9);
8. only then: temp files, workbooks, response.

Steps 1–6 never touch the pool (tests use a nil pool). Steps 7a–7c happen before any temp file, so the
404/422 paths have nothing to clean up.

Responses:

| Mode | Courses | Content-Type | Filename |
|---|---|---|---|
| quarter | 1 / n | xlsx (as today) | `absences_<course>_<start>_<end>.xlsx` / `asistencias_<start>_<end>.xlsx` (today's, with the quarter's dates) |
| full_year | 1 | xlsx | `absences_<course>_full_year_<start>_<end>.xlsx` |
| full_year | n ≥ 2 | `application/zip` | `asistencias_full_year_<start>_<end>.zip` |
| custom | 1 | xlsx | `absences_<course>_<date_from>_<date_to>.xlsx` |
| custom | n ≥ 2 | `application/zip` | `asistencias_<date_from>_<date_to>.zip` |

## New and changed signatures

```go
// parseIntList parses q[key] as a comma-separated list of positive integers, deduplicated in first-
// occurrence order. present=false when the key is absent; an empty or malformed value, or any id <= 0,
// is an error with the R2a message.
func parseIntList(q map[string][]string, key string) (ids []int, present bool, err error)

type exportMode int
const (
	modeQuarter exportMode = iota + 1
	modeFullYear
	modeCustom
)
// parseExportMode maps "quarter", "full_year", "custom"; anything else (including "") is an error
// with the R4a/b message.
func parseExportMode(raw string) (exportMode, error)

// checkModeParams returns the R4 c/d/f/g/h error for params that are not valid for mode, nil otherwise.
func checkModeParams(mode exportMode, q url.Values) error

// filterEnrollments keeps only the roster rows and absence records whose enrollment id is in keep.
// It runs AFTER visibleCourseData, so the kept rows keep their course-roster number (R3).
// Returns a copy; never mutates cd's slices. keep == nil means no filter (returns cd unchanged).
func filterEnrollments(cd courseData, keep map[int]bool) courseData

// quarterRange is one configured row of the quarters table (S3).
type quarterRange struct {
	sequence   int // 1..3
	start, end time.Time
}

// sheetRange is what one template sheet of a course file is filled with.
type sheetRange struct {
	index       int         // 0-based template sheet index (= sequence - 1)
	visibleFrom time.Time   // date for visibleCourseData (roster visibility + numbering)
	from, to    time.Time   // absence window; meaningful only when !empty
	days        []time.Time // businessDays(from, to); nil when empty
	empty       bool        // full_year, trimester not configured (S5, S12)
}

// Range resolution, pure (no DB). Each returns the sheets in template order, or an error whose text
// is the exact 422 body.
func quarterModeRange(quarters []quarterRange, seq int) (sheetRange, error)             // R5, 422 R5c
func fullYearRanges(quarters []quarterRange) (sheets []sheetRange, start, end time.Time, err error) // R6, 422 R6d
func customRanges(quarters []quarterRange, from, to time.Time) ([]sheetRange, error)  // R7, 422 R7d

// emptyCoursesError returns nil when every course has a roster row in at least one of its sheets,
// otherwise an error with the R9 Spanish body naming the failing courses in input order.
func emptyCoursesError(names []string, hasRows []bool) error

// fillSheet holds the body processCourse has today after the sheet is chosen: column map, border
// sampling, styles, roster, grade/shift, signers, absence marks, comments and the "A" fill for
// rangeDays. It does not save, rename or close f.
func fillSheet(f *excelize.File, sheet string, cd courseData, rangeDays []time.Time, signers []Signer) error

// processCourse keeps its signature and output (P1): copy template, selectAndKeepSheet, SetCalcProps,
// fillSheet, SetSheetName, SaveAs, dedupeCommentShapeIDs. Used by mode=quarter only.
func processCourse(templatePath, outputDir, ts string, cd courseData, sheetName string, sheetIndex int, rangeDays []time.Time, signers []Signer) (string, error)

// courseSheet is one sheet of a full_year/custom course file.
type courseSheet struct {
	index int         // template sheet index
	cd    courseData  // already through visibleCourseData + filterEnrollments
	days  []time.Time // nil = write no attendance data (S5)
}

// processCourseSheets writes one course into a fresh template copy, deletes the template sheets not in
// sheets, keeps the rest with their template names and order, calls fillSheet once per sheet, then
// SetCalcProps, SaveAs, dedupeCommentShapeIDs and stripExternalLinks. Returns the temp path
// temp_<courseID>_<mode>_<ts>.xlsx; the caller removes it. Used by full_year (3 sheets) and custom
// (1..3 sheets).
func processCourseSheets(templatePath, outputDir, ts, modeTag string, courseID int, sheets []courseSheet, signers []Signer) (string, error)

// uniqueEntryNames returns base names with "_2", "_3", ... inserted before ".xlsx" on repeats (R8d).
func uniqueEntryNames(names []string) []string

// writeZip writes files (path on disk -> entry name) into dst, in order (R8c/e).
func writeZip(dst string, paths, entryNames []string) error
```

`fillSheet` must be a pure move of today's code: style creation order and arguments unchanged, so the
P1 golden dump is identical. In a multi-sheet file `fillSheet` runs once per kept sheet on one
`*excelize.File`; excelize reuses an identical style, and `dedupeCommentShapeIDs` already renumbers per
`vmlDrawing*.vml` part, i.e. per sheet.

Custom-mode sheet deletion generalises `selectAndKeepSheet` (keep a set of indices instead of one); the
existing function stays as is for quarter mode.

## Range rules

- quarter: `[start_n, end_n]`, `visibleFrom = start_n`.
- full_year: year range `[min start, max end]` over configured quarters. Configured sheet n:
  `[start_n, end_n]`, `visibleFrom = start_n`. Unconfigured sheet n: `empty`, `visibleFrom` = year range
  start. No configured quarter → 422.
- custom: for each configured n with `start_n <= to && end_n >= from`: `[max(start_n, from),
  min(end_n, to)]`, `visibleFrom` = that start. Unconfigured trimesters and gap days get no sheet and
  no data (S6). No sheet → 422.

## Queries

**Enrollment validation (R2)**, once per request when `enrollment_ids` is present:

```sql
SELECT m.id FROM enrollments m
 WHERE m.id = ANY($1) AND m.institution_id = $2 AND m.academic_year_id = $3
   AND m.course_id = ANY($4) AND m.deleted_at IS NULL
```

Runs on the deduplicated ids. The lowest requested id missing from the result →
`404 Matrícula <id> no encontrada` (deterministic).

**Quarters (S3)**, once per request in every mode:

```sql
SELECT sequence_number, start_date, end_date FROM quarters
 WHERE institution_id = $1 AND academic_year_id = $2 AND deleted_at IS NULL
   AND sequence_number BETWEEN 1 AND 3
   AND start_date IS NOT NULL AND end_date IS NOT NULL
```

`UNIQUE (academic_year_id, sequence_number)` (postgres/17) guarantees at most one row per sequence.
18_quarters_relax_constraints dropped the 1..3 check, hence the `BETWEEN`.

**Per-course data.** The course and roster queries are unchanged. The absence query is unchanged and
runs once per course over the overall window (quarter: `[start_n, end_n]`; full_year: year range;
custom: `[date_from, date_to]`). In full_year/custom the records are split per sheet by
`from <= date <= to` of each non-empty `sheetRange` (records in no range are dropped, S6). Each sheet
then gets `visibleCourseData(cd_sheet, visibleFrom)` followed by `filterEnrollments`. The empty-course
check reads the roster length of each resulting sheet.

## Handler flow

```
parse + validate (steps 1-6)
-> validate enrollment_ids (404)
-> load quarters -> quarterModeRange | fullYearRanges | customRanges (422)
-> per course: course row (404), absences over the overall window, roster
   -> per sheet: split records, visibleCourseData(.., visibleFrom), filterEnrollments
-> emptyCoursesError (422)
-> quarter:          processCourse per course -> mergeWorkbooks -> stripExternalLinks -> serve (as today)
-> full_year/custom: processCourseSheets per course
                     -> 1 course: serve the xlsx
                     -> n courses: uniqueEntryNames + writeZip(temp_<mode>_<ts>.zip) -> serve the zip
-> defer: remove every temp xlsx and the zip
```

## Error paths

Every 4xx body is Spanish (S13); parameter names and mode values stay as sent. 500 bodies are
`err.Error()` as today.

| Situation | Status | Body | Cleanup |
|---|---|---|---|
| missing/unknown `mode` | 400 | R4a/b message | nothing created |
| param not valid for the mode | 400 | R4 c/d/f/g/h message | nothing created |
| bad quarter param | 400 | translated `resolveTrimesterSheetIndex` message | nothing created |
| bad `enrollment_ids` (malformed, empty, `<= 0`) | 400 | R2a message | nothing created |
| bad / reversed custom dates | 400 | R4i / R4j message | nothing created |
| enrollment not found | 404 | R2c–e message | nothing created |
| course not found | 404 | `Curso <id> no encontrado` (translated) | nothing created |
| quarter not configured / no quarters / custom range crosses none | 422 | R5c / R6d / R7d Spanish body | nothing created |
| course(s) without students | 422 | R9 Spanish body | nothing created |
| query / template / zip failure | 500 | `err.Error()` (as today) | every temp xlsx already written and the zip removed |

**Final message list** (exact plain-text bodies; backend feature 85 aligns with these; `<...>` is
substituted):

| Status | Body | Source |
|---|---|---|
| 400 | `institution_id, course_ids y academic_year_id deben ser enteros` | existing, translated (R4l) |
| 400 | `mode debe ser quarter, full_year o custom` | R4a/b |
| 400 | `date_from y date_to no se pueden usar con mode=quarter` | R4c |
| 400 | `quarter_sequence o quarter_name es obligatorio con mode=quarter` | R4d |
| 400 | `quarter_sequence inválido: <raw>` | existing `resolveTrimesterSheetIndex`, translated (R4k) |
| 400 | `quarter_sequence debe estar entre 1 y 3` | existing, translated (R4e) |
| 400 | `quarter_name no reconocido: <raw>` | existing, translated (R4e) |
| 400 | `date_from y date_to no se pueden usar con mode=full_year` | R4f |
| 400 | `quarter_sequence y quarter_name no se pueden usar con mode=full_year` | R4g |
| 400 | `quarter_sequence y quarter_name no se pueden usar con mode=custom` | R4h |
| 400 | `Formato de fecha inválido. Use AAAA-MM-DD` | existing, translated (R4i) |
| 400 | `date_from no puede ser posterior a date_to` | R4j |
| 400 | `enrollment_ids debe ser una lista de enteros positivos` | R2a/b/g |
| 404 | `Matrícula <id> no encontrada` | R2c–e |
| 404 | `Curso <id> no encontrado` | existing, translated |
| 422 | `El trimestre <n> no tiene fechas configuradas en el año lectivo` | R5c |
| 422 | `El año lectivo no tiene trimestres configurados` | R6d |
| 422 | `El rango <date_from> a <date_to> no cruza ningún trimestre configurado` | R7d |
| 422 | `El curso <name> no tiene estudiantes para exportar` | R9 (one course) |
| 422 | `Los cursos <name>, <name> no tienen estudiantes para exportar` | R9 (2+ courses) |

`parseCourseIDs`' own error texts never reach the response (the handler replaces them with the first
row), so they need no translation. Every body is plain text (`http.Error`), like every other error
here, so the backend can forward it verbatim.

## Testing approach

- Pure helpers (`parseIntList`, `parseExportMode`, `checkModeParams`, `filterEnrollments`,
  `quarterModeRange`, `fullYearRanges`, `customRanges`, `emptyCoursesError`, `uniqueEntryNames`,
  `writeZip`) are table-driven unit tests.
- The 400 validations (R2a/b, R4) are exercised through `exportExcelHandler` with `httptest` and a nil
  pool: they return before any DB access, so a nil pool proves it.
- Workbook writing (`processCourseSheets`, the filtered `processCourse`) is tested against the real
  template, as the current suite does (`probeTemplate` dates).
- **Canonical dump** (harness recall note from feature 9): workbooks are compared with a test helper
  `dumpWorkbook(t, path) string` that lists, per sheet and cell, the value, the resolved style (fill
  colour, border types/styles, alignment) and the comment text, in sorted order. Never a byte diff:
  `styles.xml` is not deterministic.
- P1 golden: before any production edit, the implementer runs a test that writes `dumpWorkbook` of
  today's `processCourse` output (fixed fixture: 3 students, F/AT/J with notes, one withdrawn) to
  `testdata/single_trimester_golden.txt`, then the test switches to comparing against it. Quarter mode
  calls `processCourse` unchanged, so the golden covers P1 at the unit level; Level 2 covers the
  handler end to end against the pre-change binary.
- DB-only behavior (R2c–e, R5c, R6b–d, R7 end to end, R8, R9) is checked at Level 2
  (`docs/verification.md`) against the seeded stack with `curl`, recorded in `progress/<name>/impl.md`.

## Cross-project note: backend feature 85 `export_modes_and_student_filter`

No backend feature is created by this spec. Backend feature 85 is the counterpart and must be deployed
together with this one (this change makes `mode` required, so an old backend breaks):

- `controllers/export.controller.ts`: accept a required `mode` (`quarter`|`full_year`|`custom`) and
  optional `enrollment_ids` (comma list of integers), validate them, and forward only the params valid
  for the mode (contract table above): quarter → `quarter_sequence`/`quarter_name`, no dates; full_year
  → neither; custom → `date_from`/`date_to`, no quarter params.
- `services/export.service.ts`: build the URL with `mode`, the mode's params and `enrollment_ids`.
- Errors: forward the excel-service status (400/404/422) and body text as is, **without** the
  `Error en excel-service:` prefix, so the Spanish messages (all 4xx, list in "Error paths") reach the
  user verbatim. Any backend-side validation message for the same situation should match that list.
- Responses: accept and pass through `application/zip` (Content-Type and Content-Disposition copied,
  body as a buffer); the fallback filename `asistencia.xlsx` only applies when the header is missing.
- Scope: teachers are already limited to their `course_ids`, and this service rejects an enrollment
  outside `course_ids` (R2c), so no extra enrollment scope check is required, but the backend may add
  one for a clearer 404.
- Audit: the `ExcelExported` event's `filters` should gain `mode` and `enrollmentIds`.

## Discarded alternatives

1. **Optional `mode` defaulting to today's behavior** (the previous draft). Rejected by Ricardo: an
   explicit mode per request makes the date semantics unambiguous; the break is coordinated with
   backend feature 85.
2. **Clipping full-year sheets to `date_from`/`date_to`** (previous draft). Rejected by Ricardo: full
   year means full trimesters; a clipped range is what `mode=custom` is for, and unwritten future days
   keep the template's `A`, which the attended-days formula expects (S5).
3. **Backend sends the trimester ranges as params** (`q1_from`, `q1_to`, ...). Rejected: duplicates a
   lookup this service already does (`withdrawalColumnsSQL` reads `quarters`), two sources of truth.
4. **Zip for every multi-course response**, including quarter mode. Rejected: changes today's merged
   "Excel del trimestre" workbook users know, with no gain the request asks for (S10, decided by
   Ricardo).
5. **`student_id` instead of `enrollment_id`.** Rejected: rows are keyed by enrollment (feature 9); a
   student id needs a second lookup and is ambiguous if the student was ever enrolled twice.
6. **A separate endpoint per mode.** Rejected: would duplicate validation, queries and cleanup; one
   handler with a `mode` param keeps them shared.
7. **Streaming the zip straight to the response** (`zip.NewWriter(w)`). Rejected: an error after the
   first byte can no longer become a 500; a temp file follows the existing temp-file-then-`ServeFile`
   pattern.
8. **An empty course still produces an empty sheet/file** (previous draft). Rejected by Ricardo: a
   silent empty file hides a wrong selection; the whole export fails with 422 instead (R9).
9. **Keep 400 bodies in English** (previous S13). Rejected by Ricardo: backend feature 85 forwards every
   4xx body to the user, so an English 400 would surface untranslated.
10. **Reject duplicated `enrollment_ids` with 400.** Rejected by Ricardo: a repeated id is harmless;
    deduplicating it is friendlier and cannot double-count (R2h).
