# Design — Multi-course quarter export keeps every course's sheet

Conventions: `docs/architecture.md` (single flat `package main`), `docs/conventions.md` (English
identifiers, `gofmt`/`go vet` clean, tests in `export_test.go` asserting on the produced `.xlsx`),
`docs/verification.md` (Levels 1–3).

## Files to touch

| File | Change |
|---|---|
| `export.go` | `mergeWorkbooks` locates each extra's worksheet instead of assuming `sheet1.xml`; new helpers `extraWorksheetPart` and `nextFreePartNumber` next to it |
| `export_test.go` | `TestMergeWorkbooks_QuarterSheets` (R1), `TestMergeWorkbooks_ExtraWithoutWorksheet` (R2), `TestProcessCourse_SingleTrimesterGoldenPerQuarter` (P1) |
| `testdata/single_trimester_golden_q2.txt`, `testdata/single_trimester_golden_q3.txt` | new goldens for P1, generated from the unchanged code **before** the fix |

`processCourse`, `selectAndKeepSheet`, `processCourseSheets`, `exportExcelHandler` and
`stripExternalLinks` are not changed. Estimated production diff: ~60–90 lines.

## New / changed signatures

```go
// mergeWorkbooks (signature unchanged)
func mergeWorkbooks(basePath string, extraPaths []string, extraSheetNames []string) error

// extraWorksheetPart returns the zip path of the first worksheet listed in
// the extra's xl/workbook.xml (resolved via xl/_rels/workbook.xml.rels), e.g.
// "xl/worksheets/sheet2.xml", and the path of its rels part
// ("xl/worksheets/_rels/sheet2.xml.rels"). ok=false when no worksheet
// relationship exists or its target part is missing/empty.
func extraWorksheetPart(extra map[string][]byte) (sheetPart, relsPart string, ok bool)

// nextFreePartNumber returns the smallest n >= 1 such that
// fmt.Sprintf(pattern, n) is not a key of the base entry index. Used for
// "xl/worksheets/sheet%d.xml", "xl/comments%d.xml" and
// "xl/drawings/vmlDrawing%d.vml" independently.
func nextFreePartNumber(exists func(string) bool, pattern string) int
```

## Algorithm (inside the existing per-extra loop)

1. Read the extra (unchanged). Call `extraWorksheetPart`; if `!ok`, return
   `fmt.Errorf("mergeWorkbooks: extra %s has no worksheet", extraPath)` **before** any `set` on the
   base entries for that extra and before `writeZipEntries` (R2: the base file on disk is only
   rewritten at the very end, so an early return leaves it untouched). To make R2b hold for a failure
   on the 2nd+ extra too, validate all extras in a first pass before mutating anything.
2. Pick `sheetNum := nextFreePartNumber(exists, "xl/worksheets/sheet%d.xml")` instead of `i + 2`. For
   quarter 2 the base owns `sheet2.xml`, so the first extra gets `sheet1.xml`, the next `sheet3.xml`;
   names never collide with a part the base already has.
3. Shared strings: unchanged (merge + remap the extra's sheet XML read from `sheetPart`).
4. Sheet rels: read from `relsPart`. Find the extra's comments and VML targets by their relationship
   `Type` (`.../relationships/comments`, `.../relationships/vmlDrawing`) rather than the literal
   `comments1.xml`/`vmlDrawing1.vml`; give them `nextFreePartNumber` names in the base
   (`xl/comments%d.xml`, `xl/drawings/vmlDrawing%d.vml`), rewrite those two targets in the rels, copy
   the two parts, and add the comments `Override` to `[Content_Types].xml` as today. Drawing and
   printer-settings targets stay as they are (requirements S4).
5. `[Content_Types].xml` worksheet `Override`, `xl/_rels/workbook.xml.rels` relationship and
   `xl/workbook.xml` `<sheet>` entry: unchanged logic, using the new `sheetNum`.

Relationship parsing can use `encoding/xml` on the small rels/workbook parts (a `Relationships` struct
with `Id`, `Type`, `Target`); the large sheet XML stays byte-level as today.

## Error paths

| Situation | Behavior |
|---|---|
| Extra has no worksheet relationship, or its target part is absent/0 bytes | `mergeWorkbooks: extra <path> has no worksheet`; base file untouched; the handler already maps it to 500 |
| Extra has no sheet rels / no comments | no rels/comments copied (same as an extra without notes today) |
| Existing errors (read base/extra, write) | unchanged |

## Testing approach

- **R1** `TestMergeWorkbooks_QuarterSheets`, table-driven over the R1 rows (quarter × 2 or 3 courses).
  Each course gets its own roster and absences (distinct student names, e.g. course A ANA/BETO, course
  B CARLA/DIEGO, course C ELENA/FIDEL, each with a noted `F` and an `AT`), dates from
  `probeSheetMonth` for that quarter's sheet (MAYO / AGOSTO / NOVIEMBRE, as `TestProcessCourseSheets`
  does). For each course call `processCourse(..., sheetIndex=q, ...)` into `t.TempDir()`, dump the
  single-course sheet with `dumpSheetCells` **before** merging, then `mergeWorkbooks(paths[0],
  paths[1:], names[1:])` followed by `stripExternalLinks` (mirrors the handler). Open the merged file
  with excelize and assert: `GetSheetList()` equals the names in order; for each sheet,
  `dumpSheetCells` equals that course's pre-merge dump (values, resolved styles, comment texts);
  `GetRows` is non-empty and column B rows 11–40 contain only that course's names (row g).
- **R2** `TestMergeWorkbooks_ExtraWithoutWorksheet`: build two courses with `processCourse` (quarter 2),
  rewrite the second file with `readZipEntries`/`writeZipEntries` dropping its worksheet part, record
  the base file's dump, call `mergeWorkbooks`; assert the error is non-nil and contains the extra's
  path, and the base file still opens with one sheet whose dump equals the recorded one.
- **P1** `TestProcessCourse_SingleTrimesterGoldenPerQuarter`: same fixture shape as
  `TestProcessCourse_SingleTrimesterGolden`, for `sheetIndex` 1 and 2, compared through `dumpWorkbook`
  with `testdata/single_trimester_golden_q2.txt`/`_q3.txt` (`-update` regenerates). Generated from the
  unchanged code first; the existing quarter-1 golden covers quarter 1. The single-course handler path
  never calls `mergeWorkbooks`, so these goldens plus Level 2 cover P1.
- **P2** Existing `TestProcessCourseSheets`, `TestWriteZip`, `TestWriteZip_RemovesDstOnError` must pass
  unchanged (no edits to them).
- No test reads raw text of source, package or lock files, nor asserts on raw XML strings.

## Level 2 verification plan (`docs/verification.md`)

Against the rebuilt container (`docker compose up --build excel-service`) with seeded data, pick two
or more courses of the same institution/academic year with students and with `quarters` rows 1–3
configured. Record every command and result in `progress/multi_course_quarter_merge_sheet/impl.md`.

| Check | Request | Expected |
|---|---|---|
| L2-a | `mode=quarter&course_ids=A,B&quarter_sequence=1` | 200 xlsx; 2 sheets; each lists its course's students |
| L2-b | same, `quarter_sequence=2` | same as L2-a (today: both sheets empty) |
| L2-c | same, `quarter_sequence=3` | same as L2-a (today: second sheet empty) |
| L2-d | `course_ids=A,B,C` for `quarter_sequence=2` and `3` (if 3 courses exist) | 3 sheets, each with its students |
| L2-e | `mode=quarter&course_ids=A` for quarters 1, 2, 3 | sheet dump equal to the same request against the pre-change image |
| L2-f | `mode=full_year&course_ids=A,B` and `mode=custom&course_ids=A,B&date_from=..&date_to=..` | 200 zip; each entry opens with its expected sheets and data, as before |
| L2-g | every file above | opens in LibreOffice (`soffice --headless --convert-to csv` or GUI) without repair prompt; no `temp_*` left in `OUTPUT_DIR` |

"Lists its course's students" is checked by opening the file (excelize via a small `go run` in a
scratch dir, or `python3 -I` with `openpyxl`/`zipfile`) and reading B11:B40 per sheet, compared with
the course's enrollment names from Postgres — never just the HTTP status.

## Discarded alternatives

- **Renumber the kept sheet to `sheet1.xml` inside `processCourse`** (e.g. copy the selected sheet into
  a fresh workbook). Rejected: excelize has no API to rename a worksheet part, so it means rebuilding
  the workbook (styles, drawings, comments) or post-processing the zip, which touches the
  single-course and full_year/custom paths that work today (P1/P2) and the golden-covered output.
  Fixing the merge keeps the blast radius to the multi-course quarter path that is broken.
- **Hard-code `sheet<sheetIndex+1>.xml` as the extra's part.** Rejected: it couples `mergeWorkbooks` to
  the template's current part numbering and to excelize's naming; reading the extra's own
  relationships is what the OOXML package defines and survives a re-saved template.
- **Merge with excelize (`NewSheet` + copy cells) instead of zip parts.** Rejected: excelize cannot copy
  a sheet between files with styles, comments and drawings; the zip-level merge exists for that reason.
