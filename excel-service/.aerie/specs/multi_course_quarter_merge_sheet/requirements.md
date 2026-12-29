# Requirements — Multi-course quarter export keeps every course's sheet

## Request (verbatim)
sí, registra el bug como feature nueva

Feature description (labelled as such, from the harness record):
Con course_ids de 2+ cursos y quarter_sequence=2 o 3, el libro combinado por mergeWorkbooks deja las dos
hojas apuntando a xl/worksheets/sheet2.xml, que queda en 0 bytes; el trimestre 1 funciona. Pre-existente
(el contenedor actual en :8002 produce lo mismo); detectado en la revisión de la feature 10.
mergeWorkbooks parece asumir que la hoja conservada es sheet1.xml. Verificar en Level 2 los 3
trimestres, no solo el 1.

Acceptance (verbatim):
- Export mode=quarter con 2+ cursos produce un libro válido con una hoja por curso y datos para
  quarter_sequence 1, 2 y 3
- Un curso solo en mode=quarter sigue idéntico al export actual

## Root cause (verified in code, 2026-12-13)
`processCourse` keeps the template's sheet via `selectAndKeepSheet`, and excelize keeps that sheet's
original part name: quarter 1 → `xl/worksheets/sheet1.xml`, quarter 2 → `sheet2.xml`, quarter 3 →
`sheet3.xml`. `mergeWorkbooks` always reads the extra workbook's `xl/worksheets/sheet1.xml` and
`xl/worksheets/_rels/sheet1.xml.rels`, and writes the result to `sheet<i+2>.xml`. Reproduced against
the real template with a scratch copy of the module:

| Quarter | 2 courses, observed result |
|---|---|
| 1 | correct: both sheets have 45 rows |
| 2 | the extra's `sheet1.xml` does not exist (nil), so `sheet2.xml` is written with 0 bytes, which **overwrites the base course's own sheet**; both sheets point to `sheet2.xml`, both read 0 rows |
| 3 | base sheet (`sheet3.xml`) intact; the second sheet is `sheet2.xml` with 0 bytes. With 3 courses the third extra writes `sheet3.xml` = nil and also wipes the base sheet |

In quarters 2 and 3 the extra's sheet rels (`comments1.xml`, `vmlDrawing1.vml`, drawing) are not
copied either, so the extra sheets also lose their absence comments.

## Assumptions
- S1: The fix lives in `mergeWorkbooks` only; `processCourse`, `selectAndKeepSheet` and the handler keep
  their behavior. The extra workbook's worksheet is located through its own `xl/workbook.xml` +
  `xl/_rels/workbook.xml.rels`, not by a fixed part name. (the description says "mergeWorkbooks parece
  asumir que la hoja conservada es sheet1.xml")
- S2: "Datos" means each merged sheet carries exactly what that course's single-course quarter export
  carries for that quarter: cell values, resolved styles and absence comments (the same per-sheet dump
  the existing tests use). (the acceptance says "una hoja por curso y datos")
- S3: "Libro válido" is checked by behavior: excelize opens the merged file without error, lists one
  sheet per course in request order with the sheet names the handler assigns, and every sheet reads
  back its course's data; at Level 2, LibreOffice/Excel opens it without a repair prompt. No test
  inspects raw XML text. (the acceptance says "un libro válido")
- S4: The extra sheet's drawing and printer-settings relationships keep pointing to the base
  workbook's parts of the same name (`drawingN.xml`, `printerSettingsN.bin`): every temp workbook is a
  copy of the same template and keeps all three drawings, so those parts are identical. Only the
  worksheet, its rels, comments and VML drawing get new part names. (the request is silent)
- S5: An extra workbook with no worksheet is a programming error, not a user error: `mergeWorkbooks`
  returns an error (the handler already answers 500 with it) instead of writing an empty sheet. (the
  request is silent)
- S6: `full_year` and `custom` modes never call `mergeWorkbooks` (they build one file per course and a
  zip); they are covered as preservation only. (the request says "single-course/full_year/custom modes
  keep working", from the leader's brief)

## R1 — Merged quarter workbook carries every course's data
WHEN `mergeWorkbooks` merges the single-sheet workbooks that `processCourse` produced for N courses
(N ≥ 2) of the same quarter, the system SHALL produce a workbook that opens without error, lists N
sheets in course order with the given sheet names, and in which each sheet's cells, resolved styles and
absence comments equal that course's single-course `processCourse` output for that quarter.

| Case | Quarter (`sheetIndex`) | Courses | Expected |
|---|---|---|---|
| a | 1 (0) | 2 | 2 sheets, each equal to its course's single export |
| b | 2 (1) | 2 | 2 sheets, each equal to its course's single export (today: both empty) |
| c | 3 (2) | 2 | 2 sheets, each equal to its course's single export (today: second empty) |
| d | 1 (0) | 3 | 3 sheets, each equal to its course's single export |
| e | 2 (1) | 3 | 3 sheets, each equal to its course's single export |
| f | 3 (2) | 3 | 3 sheets, each equal to its course's single export (today: base wiped too) |
| g | any of a–f | — | no sheet reads 0 rows; each sheet's roster column B holds only its own course's student names |

## R2 — Extra without a worksheet is rejected
IF an extra workbook passed to `mergeWorkbooks` has no worksheet reachable from its workbook
relationships THEN the system SHALL return an error that names that extra file's path, and SHALL NOT
modify the base workbook.

| Case | Input | Expected |
|---|---|---|
| a | extra whose worksheet part was removed from the zip | non-nil error containing the extra's path |
| b | same as a | base file bytes unchanged (still opens with its single original sheet and data) |

## P1 — Single-course quarter export unchanged
A single-course `mode=quarter` export (no merge) produces the same workbook as before for quarters 1, 2
and 3 (existing behavior, test only).

## P2 — full_year and custom exports unchanged
`processCourseSheets` (full_year/custom, one file per course, zipped when several) produces the same
sheets as before (existing behavior, test only).
