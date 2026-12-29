# Tasks — Multi-course quarter export keeps every course's sheet

Production code in `export.go` only; tests in `export_test.go`; goldens in `testdata/`. Run one test
with `go test -count=1 -run '<TestName>' ./...`; before ready:
`go build ./... && gofmt -l . && go vet ./... && go test -count=1 ./...`.
Do not use `git stash`/`git restore`/`git checkout`.

- [x] T1 (P1) Before touching production code: add `TestProcessCourse_SingleTrimesterGoldenPerQuarter`
      (sheetIndex 1 and 2, fixture shape of `TestProcessCourse_SingleTrimesterGolden`, dates from
      `probeSheetMonth` for that sheet) comparing `dumpWorkbook` with
      `testdata/single_trimester_golden_q2.txt` / `_q3.txt`; generate both with `-update` from the
      unchanged code and keep them. It must pass before and after the fix.
- [x] T2 (R1) Add `TestMergeWorkbooks_QuarterSheets` (design.md "Testing approach", rows a–g: quarters
      1/2/3 × 2 and 3 courses with distinct rosters and noted absences). Confirm it FAILS on the current
      code for rows b, c, e, f (empty sheets) and passes for a, d.
- [x] T3 (R2) Add `TestMergeWorkbooks_ExtraWithoutWorksheet` (cases a, b). Confirm it fails on the
      current code.
- [x] T4 (R1, R2) Implement `extraWorksheetPart` and `nextFreePartNumber`, then change `mergeWorkbooks`
      per design.md "Algorithm": validate all extras first, pick free sheet/comments/VML part numbers,
      read the extra's sheet and rels from their real part names, rewrite comments/VML targets by
      relationship type. T2 and T3 must pass.
- [x] T5 (P1, P2) Run the whole suite unchanged: T1's goldens, `TestProcessCourse_SingleTrimesterGolden`,
      `TestProcessCourseSheets`, `TestWriteZip`, `TestWriteZip_RemovesDstOnError` and every other
      existing test pass without edits; Level 1 commands clean.
- [x] T6 (R1, P1, P2) Level 2 per design.md "Level 2 verification plan" rows L2-a..L2-g (all 3 quarters
      with 2+ courses, single course per quarter against the pre-change image, full_year and custom),
      reading each sheet's student names from the produced files; record commands and results in
      `progress/multi_course_quarter_merge_sheet/impl.md`.
