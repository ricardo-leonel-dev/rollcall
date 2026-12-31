# Architecture

## Parts

- The service is one flat Go package, `package main`, at the project root; there are no subpackages.
- `main.go` — process wiring: the DB pool, the output directory and template checks, the two routes (`GET /health`, `GET /export/excel`), the listener.
- `db.go` — `newPool`, the only pool constructor; the schema is a connection startup parameter (`search_path`), not a per-query `SET`.
- `export.go` — the export itself: query-parameter parsing, the Postgres queries, the template filling, the workbook merge, the signers and the HTTP handler.
- `export_modes.go` — the export modes: mode parsing and validation, the sheet ranges of each mode, the multi-sheet course writer and the zip writer.
- A file that outgrows its concern is split into a new file of the same package.

## Dependencies

- stdlib `net/http` with Go 1.22+ method patterns (`"GET /export/excel"`), `github.com/jackc/pgx/v5/pgxpool` with raw SQL, `github.com/xuri/excelize/v2` for the `.xlsx`.
- A new dependency is a deliberate choice, not a default.

## Data flow

```
GET /export/excel?institution_id=&course_ids=&academic_year_id=&mode=
    [&quarter_sequence=|&quarter_name=]   (mode=quarter)
    [&date_from=&date_to=]                (mode=custom)
    [&enrollment_ids=][&signers=]
  -> exportExcelHandler: parse and validate the query; mode is required
     (quarter | full_year | custom) and each mode rejects the other modes' params
  -> enrollment_ids (optional): deduplicated, then checked against the institution,
     the academic year and the requested courses
  -> the configured quarters of the year -> the sheet ranges of the mode
  -> per course: the course row, the roster and the absences of the window;
     per sheet: the absences of that sheet, the visible roster, the enrollment filter
  -> mode=quarter: processCourse fills the trimester sheet into a temp .xlsx;
     several courses -> mergeWorkbooks into one workbook
  -> mode=full_year | custom: processCourseSheets fills one sheet per trimester
     (full_year: the three, empty when not configured; custom: only the trimesters
     the range crosses, clipped to it); one course -> the .xlsx,
     several -> writeZip with one entry per course, in course_ids order
  -> stripExternalLinks
  -> http.ServeFile with Content-Disposition: attachment
  -> defer: remove every temp .xlsx and the zip
```

- The service only reads Postgres; it has no write path.
- The service has no authentication and trusts its caller: only the backend calls it, and its port is never published beyond localhost.

## Failures

- Every failure surfaces as an HTTP response from `exportExcelHandler`, never as a panic.

| Status | When |
|---|---|
| 400 | a missing or malformed query parameter, a parameter the mode does not allow, a malformed date, a reversed range |
| 404 | a course or an enrollment of the request does not exist in the institution |
| 422 | a well-formed request that cannot be exported: trimester not configured, range outside every trimester, course without students |
| 500 | database, template, merge or zip failure |

- `GET /health` answers 503 with `{"status":"degraded"}` when the pool does not answer.
- A 500 body carries the technical error; the backend logs it and never relays it. Only 4xx bodies are Spanish and reach the user.
- Answer 400 with a Spanish message when `signers` is not valid JSON, like any other malformed query parameter.
- A course whose visible roster exceeds the 30 rows of the template answers 422 naming the course; students are never dropped silently.

## State and invariants

- Handlers are stateless per request; `main` resolves the pool, the template path and the output directory once and the handler closures capture them.
- Package-level variables are immutable: constants, lookup tables, compiled regexes, sentinel errors.
- Every export writes one temp file per course in `OUTPUT_DIR`, serves it and removes it; several courses in `full_year` or `custom` add a temp zip, and `quarter` merges them into one workbook; a failed request removes the temp files of its other courses too.
- The roster number is the position of the student among the visible students, counted from 1; a student who is not shown takes no number.
- The template layout is fixed and mirrored by constants: roster rows 11–40, grade `C9`, shift `B9`, signer names row 44, signer labels row 45, `A7`, signature columns D/Z/AS/BL, three sheets in trimester order. A change to the template comes with the matching constant change.
- Attendance days are Monday to Friday; holidays are not excluded.

## Course grade display

- Some courses have `full_name` and `section` NULL; an admin fills them in.
- `gradeDisplay` has two paths and both stay: `fullName` set → `insertSection` puts the section after the first word (`DÉCIMO "A" BS`); `fullName` empty → `gradeFromAbbreviation` infers the grade word from the abbreviated name (`10MO` → `DÉCIMO`) and the section is not inserted again.
- Never delete `gradeFromAbbreviation` or `reGradeOrdinal`: they fill the grade cell `C9` for every course without `full_name`.

## Running the app

- Development: `docker compose up --build` from the repository root, beside Postgres, Redis, `backend` and `frontend`; there is no override for this service, it always runs the compiled binary in its Alpine container.
- Production: the same `Dockerfile`, a static binary (`CGO_ENABLED=0`) in an Alpine container, not behind nginx. The backend reaches it on the internal compose network at `http://excel-service:8002`.
- Environment: `DATABASE_URL`, `DB_SCHEMA` (default `attendance`), `OUTPUT_DIR` (default `/app/output`), `PLANTILLA` (default `/app/plantilla_asistencia.xlsx`), `PORT` (default `8002`).

## What not to do

- No web framework: stdlib `net/http` only.
- No ORM: raw SQL through `pgxpool`.
- Never hold the template or a generated workbook in a package-level variable; never write to the template path.
- Never skip `stripExternalLinks` on an export path that reuses the template.
- Never locate a student's row by name: the roster and the absences carry the enrollment id, and two students of a course can share a name.
