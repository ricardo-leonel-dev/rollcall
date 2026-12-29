# Requirements — Student filter and export modes for the attendance export

## Request (verbatim)
Rediseño pantalla por pantalla aprobado en el canvas; "Sí, arma la lista de features" / "Si y con su card en Notion por favor"

Feature description (labelled as such, from the harness record):
Para Informe estudiantil (frontend redesign_student_report): filtro por estudiante y modo '3 trimestres' (un archivo por curso con las 3 hojas, aunque estén vacías); varios archivos en un .zip.

Acceptance (verbatim):
- Filtro por estudiante genera solo sus filas
- Modo 3 trimestres genera las 3 hojas por curso
- Varios archivos se entregan en un .zip

Context: the frontend redesign (frontend feature 85 `redesign_student_report`, option C) shows a tree
courses → students and document cards "Excel del trimestre" and "Excel del año". This service is
called only by the backend (`../backend/src/services/export.service.ts`); its counterpart is backend
feature 85 `export_modes_and_student_filter`, deployed together with this one.

## Assumptions
Decisions marked **(Ricardo, 2026-12-12)** were reviewed and decided by Ricardo; the rest are still the
spec author's assumptions.

- S1: **Student identifier = enrollment id.** New optional query param `enrollment_ids` (comma-separated
  positive integers, one or many; duplicates are accepted and deduplicated, **Ricardo, 2026-12-12**), not
  `student_id`: rows and absences are already joined by enrollment id
  (feature 9), and an enrollment pins course + academic year + institution unambiguously. Every id must
  be an enrollment of the requested institution and academic year, not soft-deleted, whose course is in
  `course_ids`; otherwise the request fails with 404 (R2). It works in every mode. (the request says
  "filtro por estudiante")
- S2 **(Ricardo, 2026-12-12: accepted as is)**: **List number under the filter keeps the course-roster
  number.** The student's `Nº` is the position it has in the full visible course roster (feature 8), not
  renumbered to 1, so the filtered file matches the course register. The filtered students are written
  from the first roster row (row 11) down, in roster order.
- S3 **(Ricardo, 2026-12-12: accepted as is)**: **Trimester dates come from the `quarters` table**, not
  from params: for the requested institution and academic year, the non-deleted row with
  `sequence_number` n (1..3) and non-NULL `start_date`/`end_date` is trimester n ("configured"). Any
  other row state means trimester n is not configured. `is_active` is ignored (same filter
  `withdrawalColumnsSQL` already uses).
- S4 **(Ricardo, 2026-12-12: replaces the old optional `mode`/clipping assumptions S4 and S7)**: **`mode`
  is a REQUIRED param with three values**; a missing `mode` is a 400. This intentionally breaks
  backward compatibility; backend feature 85 sends it and both ship together.
  - `mode=quarter`: one sheet, the trimester chosen by `quarter_sequence` and/or `quarter_name` (as
    today; `quarter_sequence` wins when both are sent). Its range is the FULL trimester from
    `quarters`, no cut. `date_from`/`date_to` are rejected (400).
  - `mode=full_year`: one file per course with the 3 trimester sheets; range from the start of the first
    configured quarter to the end of the last configured quarter; each sheet its full trimester, NO cut.
    `date_from`/`date_to` and `quarter_sequence`/`quarter_name` are rejected (400).
  - `mode=custom`: `date_from`/`date_to` required; the file holds ONLY the sheets of the trimesters the
    range crosses (e.g. 15-oct..20-ene → sheets `1ER TRIMESTRE` and `2DO TRIMESTRE` only), each filled
    with its part of the range (clipped). `quarter_sequence`/`quarter_name` are rejected (400).
- S5 **(Ricardo, 2026-12-12: unchanged; the template formula counts total attended days, so unwritten
  future days showing the template's pre-printed `A` is correct and desired)**: **"Empty" sheet = no
  attendance data written by the service, template content kept.** A full-year sheet whose trimester is
  not configured still gets the grade/shift header, the signers and the roster, but no `A`/`F`/`AT`/`J`
  and no comments. Cells the service does not write keep the template's pre-printed content (the `A` in
  every day cell of rows 11–40 and the numbers 1–30 in column A), exactly as today's export does outside
  its range; under the student filter the rows below the student keep their pre-printed content too.
- S6 **(Ricardo, 2026-12-12)**: **Days in gaps between quarters are ignored** in every mode: a business
  day or an absence dated in no configured trimester belongs to no sheet and is not written in any
  sheet.
- S7: **Custom range crossing no configured trimester → 422**, no file, body
  `El rango <date_from> a <date_to> no cruza ningún trimestre configurado`. Also 400
  `date_from no puede ser posterior a date_to` when the range is reversed. (decided by the spec author, as
  Ricardo asked)
- S8 **(Ricardo, 2026-12-12: replaces the old "empty course still produces its sheet"; plural wording
  decided)**: **A course
  with no students to export fails the WHOLE export**: no file, status 422, Spanish message naming every
  failing course, in every mode (including `mode=quarter`, today's export). A course has no students to
  export when, after roster visibility (feature 4) and the `enrollment_ids` filter, none of the sheets
  it would get has a roster row (empty visible roster, or none of the filtered enrollments in it).
  Message: one course `El curso 10MO A no tiene estudiantes para exportar`; several courses
  `Los cursos 10MO A, 10MO B no tienen estudiantes para exportar` (names from `courses.name`, in
  `course_ids` order).
- S9: A filtered enrollment that is not visible in a sheet's period (withdrawn, feature 4 rules) simply
  has no row in that sheet; it is not an error unless it leaves the course empty everywhere (S8).
- S10 **(Ricardo, 2026-12-12)**: **Zip rule.** `mode=quarter` with 2+ courses keeps today's single merged
  `.xlsx` (one sheet per course, named after the course). `mode=full_year` and `mode=custom` with 2+
  courses return a `.zip` with one `.xlsx` per course; with one course, a plain `.xlsx`. Full-year and
  custom files keep the template's sheet names (`1ER TRIMESTRE`, `2DO TRIMESTRE`, `3ER TRIMESTRE`) in
  template order; the course is identified by the file name.
- S11: File names (`<course>` = `sanitizeFilename(courses.name)`):
  - quarter: as today, with the trimester's dates: `absences_<course>_<start>_<end>.xlsx` /
    `asistencias_<start>_<end>.xlsx`;
  - full_year: `absences_<course>_full_year_<start>_<end>.xlsx` / `asistencias_full_year_<start>_<end>.zip`
    (`<start>`/`<end>` = first configured start, last configured end);
  - custom: `absences_<course>_<date_from>_<date_to>.xlsx` / `asistencias_<date_from>_<date_to>.zip`;
  - zip entries are named like the single file, with `_2`, `_3`, ... before `.xlsx` on repeats.
- S12: **Unconfigured trimesters.** `mode=quarter` on a trimester that is not configured → 422
  `El trimestre <n> no tiene fechas configuradas en el año lectivo`; `mode=full_year` with no configured
  trimester at all → 422 `El año lectivo no tiene trimestres configurados`; `mode=full_year` with some
  configured → the unconfigured ones are empty sheets (S5) whose roster is visible as of the year range
  start. `mode=quarter` without `quarter_sequence` and `quarter_name` → 400 (today it silently took
  sheet 1).
- S13 **(Ricardo, 2026-12-12: replaces "400s stay in English")**: **Every error body of this endpoint
  (400, 404, 422) is in Spanish**, because backend feature 85 forwards excel-service 4xx bodies to the
  user verbatim. This includes the pre-existing messages the handler keeps (the
  `institution_id`/`course_ids`/`academic_year_id` integer check, the `resolveTrimesterSheetIndex`
  messages, `Course <id> not found`), so today's English texts change deliberately; the contract already
  breaks with the required `mode` (S4). Parameter names and mode values (`mode`, `quarter`, `date_from`,
  ...) stay untranslated. 500 bodies (`err.Error()`) are unchanged. The full list is in design.md
  "Error paths".
- S14: No backend feature is created here; what the backend must send is a cross-project note in
  design.md (backend feature 85). No migration: this service only reads.

## R1 — Student filter
WHERE `enrollment_ids` is present, the system SHALL write only the filtered enrollments' rows and only
their absences, in every sheet it produces, in every mode.

Fixture: a course whose visible roster is ANA (1), BETO (2), CARLA (3), each with an `F` absence.

| Case | `enrollment_ids` | Mode | Expected |
|---|---|---|---|
| a | BETO | quarter | one roster row (row 11): BETO; only BETO's `F` is written; no other name in column B rows 11–40 |
| b | ANA,CARLA | quarter | rows 11–12: ANA, CARLA in roster order; only their absences |
| c | BETO | full_year / custom | each produced sheet has only BETO's row (when visible) and only BETO's absences of that trimester |
| d | BETO, BETO withdrawn `until_withdrawal` before Q3 | full_year | sheets 1–2 list BETO; sheet 3 has no roster row; response 200 (S9) |
| e | absent | any | every visible student |

## R2 — Filtered enrollments are validated
IF `enrollment_ids` is malformed, holds a non-positive id, or names an enrollment outside the request
THEN the system SHALL reject the request and SHALL NOT produce a file. Duplicated ids SHALL be accepted
and deduplicated.

| Case | Input | Expected |
|---|---|---|
| a | `enrollment_ids=abc` or `enrollment_ids=1,x` | 400 `enrollment_ids debe ser una lista de enteros positivos` |
| b | `enrollment_ids=` (present, empty) | 400 `enrollment_ids debe ser una lista de enteros positivos` |
| c | id of an enrollment in a course not in `course_ids` | 404 `Matrícula <id> no encontrada` |
| d | id of an enrollment of another institution or academic year | 404 `Matrícula <id> no encontrada` |
| e | id of a soft-deleted enrollment, or a nonexistent id | 404 `Matrícula <id> no encontrada` |
| f | any case above | no temp file left in `OUTPUT_DIR` |
| g | `enrollment_ids=0`, `enrollment_ids=-3` or `enrollment_ids=5,0` | 400 `enrollment_ids debe ser una lista de enteros positivos` |
| h | `enrollment_ids=BETO,BETO` (same valid id twice) | 200; same output as `enrollment_ids=BETO`: BETO's row written once, each absence once |

## R3 — List number under the filter
WHERE `enrollment_ids` is present, the system SHALL write each filtered student's `Nº` (column A) as its
position in the full visible course roster of that sheet's period, and SHALL place the filtered rows from
row 11 down in roster order (S2).

| Case | Visible roster | Filter | Expected |
|---|---|---|---|
| a | ANA 1, BETO 2, CARLA 3 | BETO | A11 = 2, B11 = BETO |
| b | ANA 1, BETO 2, CARLA 3 | CARLA,ANA | A11 = 1 / ANA, A12 = 3 / CARLA |
| c | ANA withdrawn and hidden in the period, so BETO 1, CARLA 2 | CARLA | A11 = 2 (numbering counts only visible students, feature 8) |

## R4 — Mode is required and its params are exclusive
The system SHALL reject, with 400 and before any DB access or temp file, a request whose `mode` is
missing or unknown, or that sends a param not valid for its mode (S4, S7, S12), with the Spanish bodies
of S13. A param counts as sent
when its value is non-empty.

| Case | Input | Expected |
|---|---|---|
| a | no `mode`, or `mode=` | 400 `mode debe ser quarter, full_year o custom` |
| b | `mode=bogus`, `mode=trimester` | 400 `mode debe ser quarter, full_year o custom` |
| c | `mode=quarter` with `date_from` or `date_to` | 400 `date_from y date_to no se pueden usar con mode=quarter` |
| d | `mode=quarter` with neither `quarter_sequence` nor `quarter_name` | 400 `quarter_sequence o quarter_name es obligatorio con mode=quarter` |
| e | `mode=quarter&quarter_sequence=4`, `quarter_name=Cuarto` | 400 `quarter_sequence debe estar entre 1 y 3` / `quarter_name no reconocido: Cuarto` (S13) |
| f | `mode=full_year` with `date_from` or `date_to` | 400 `date_from y date_to no se pueden usar con mode=full_year` |
| g | `mode=full_year` with `quarter_sequence` or `quarter_name` | 400 `quarter_sequence y quarter_name no se pueden usar con mode=full_year` |
| h | `mode=custom` with `quarter_sequence` or `quarter_name` | 400 `quarter_sequence y quarter_name no se pueden usar con mode=custom` |
| i | `mode=custom` with `date_from` or `date_to` missing or not `YYYY-MM-DD` | 400 `Formato de fecha inválido. Use AAAA-MM-DD` |
| j | `mode=custom`, `date_from` after `date_to` | 400 `date_from no puede ser posterior a date_to` |
| k | `mode=quarter&quarter_sequence=x` | 400 `quarter_sequence inválido: x` |
| l | `institution_id`, `course_ids` or `academic_year_id` missing or not an integer | 400 `institution_id, course_ids y academic_year_id deben ser enteros` |
| m | every 400 above | body in Spanish exactly as listed (S13) |

## R5 — Quarter mode
WHEN `mode=quarter`, the system SHALL produce the sheet of trimester n (from `quarter_sequence`, else
`quarter_name`) filled with the business days and absences of the full configured trimester n
`[start_n, end_n]` (S3), with roster visibility and numbering from `start_n`.

Fixture for R5–R7: Q1 2026-09-01..2026-11-30, Q2 2026-12-01..2027-02-28, Q3 2027-03-01..2027-06-30.

| Case | Input / quarters | Expected |
|---|---|---|
| a | `quarter_sequence=2` | sheet `2DO TRIMESTRE` (renamed to the course) filled 2026-12-01..2027-02-28; file name `absences_<course>_2026-12-01_2027-02-28.xlsx` |
| b | `quarter_name=Tercer Trimestre` | sheet 3, Q3 range |
| c | `quarter_sequence=2`, Q2 soft-deleted or with a NULL date | 422 `El trimestre 2 no tiene fechas configuradas en el año lectivo`, no file |

## R6 — Full-year mode
WHEN `mode=full_year`, the system SHALL produce, per course, one `.xlsx` holding the template's three
trimester sheets with their template names in template order, sheet n filled with the full configured
trimester n and empty (S5) when trimester n is not configured (S12).

| Case | Quarters | Expected |
|---|---|---|
| a | all 3 | 3 sheets `1ER TRIMESTRE`, `2DO TRIMESTRE`, `3ER TRIMESTRE`; each sheet's cells equal those of `mode=quarter` for that trimester and course, apart from the sheet name (canonical cell+style+comment dump); file name `..._full_year_2026-09-01_2027-06-30.xlsx` |
| b | Q2 soft-deleted | sheet 2 empty (header, roster, signers; no marks, no comments); sheets 1 and 3 filled; response 200 |
| c | Q3 has a NULL `end_date` | sheet 3 empty; file name ends `_2026-09-01_2027-02-28.xlsx` |
| d | none configured | 422 `El año lectivo no tiene trimestres configurados`, no file |
| e | student withdrawn `until_withdrawal` 2026-12-10 | listed in sheets 1 and 2 (with the `RETIRADO` mark), omitted from sheet 3; sheet 3 numbering skips them |
| f | every produced file | external links stripped and comment shape ids unique per sheet (opens in Excel without the "update links" or "repair" prompt) |

## R7 — Custom mode
WHEN `mode=custom`, the system SHALL produce, per course, one `.xlsx` holding only the sheets of the
configured trimesters that `[date_from, date_to]` intersects, in template order with their template
names, sheet n filled with `[max(start_n, date_from), min(end_n, date_to)]`, roster visibility and
numbering from that range's start; days in no configured trimester are not written (S6).

| Case | `date_from`..`date_to` | Expected |
|---|---|---|
| a | 2026-10-15..2027-01-20 | 2 sheets, `1ER TRIMESTRE` filled 2026-10-15..2026-11-30, `2DO TRIMESTRE` filled 2026-12-01..2027-01-20; no `3ER TRIMESTRE` sheet |
| b | 2026-09-10..2026-09-20 | 1 sheet `1ER TRIMESTRE` filled 2026-09-10..2026-09-20 |
| c | Q1 ends 2026-11-20, Q2 starts 2026-12-01; range 2026-11-15..2026-12-05; an absence on 2026-11-25 | sheet 1 filled to 2026-11-20, sheet 2 from 2026-12-01; the 2026-11-25 absence is in no sheet |
| d | 2027-07-05..2027-07-20 (after every quarter) | 422 `El rango 2027-07-05 a 2027-07-20 no cruza ningún trimestre configurado`, no file |
| e | 2026-08-01..2026-09-05 (starts before Q1) | 1 sheet `1ER TRIMESTRE` filled 2026-09-01..2026-09-05 |

## R8 — Delivery: merged file, single file or .zip
The system SHALL deliver `mode=quarter` as today (one `.xlsx`, merged with one sheet per course for
2+ courses), and `mode=full_year`/`mode=custom` as one `.xlsx` for one course and a `.zip` of one `.xlsx`
per course for 2+ courses (S10, S11).

| Case | Mode, `course_ids` | Expected |
|---|---|---|
| a | quarter, 2 courses | one `.xlsx`, one sheet per course named after it, `filename="asistencias_<start>_<end>.xlsx"` |
| b | full_year or custom, one course `10MO A` | `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, filename per S11 |
| c | full_year or custom, two courses | `Content-Type: application/zip`, filename per S11; exactly 2 entries, one per course, each a valid workbook (R6/R7) |
| d | two courses whose names sanitize equal | entries `absences_X_..._.xlsx` and `absences_X_..._2.xlsx` |
| e | entry order | entries follow `course_ids` order |
| f | after the response, success or error | no `temp_*` file (`.xlsx` or `.zip`) left in `OUTPUT_DIR` |

## R9 — Course with no students fails the export
IF any requested course has no students to export (S8) THEN the system SHALL respond 422 with a Spanish
message naming every such course and SHALL NOT produce a file, in every mode.

| Case | Situation | Expected |
|---|---|---|
| a | quarter, one course with an empty visible roster | 422 `El curso 10MO A no tiene estudiantes para exportar` |
| b | full_year, courses 10MO A (has students) and 10MO B; `enrollment_ids` only of 10MO A | 422 `El curso 10MO B no tiene estudiantes para exportar` |
| c | custom, courses 10MO A and 10MO B both empty | 422 `Los cursos 10MO A, 10MO B no tienen estudiantes para exportar` |
| d | full_year, the only filtered student is visible in sheet 1 only | 200 (the course has a roster row in some sheet) |
| e | any case above | no temp file left in `OUTPUT_DIR` |

## P1 — Quarter mode reproduces today's single-trimester output
`mode=quarter` with trimester n and no `enrollment_ids` SHALL produce the same sheet selection, the same
merged workbook for several courses, the same sheet names, file names, Content-Type, cell values, styles
and comments as today's export with `quarter_sequence=n`, `date_from=start_n`, `date_to=end_n` (test
only, compared through a canonical cell+style+comment dump, not a byte diff). The request contract
itself changes (required `mode`, no dates), deliberately (S4).
