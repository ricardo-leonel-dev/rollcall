# Code Conventions

> Extreme homogeneity. Agents predict better when the codebase looks like
> itself throughout.

## Language/Style

- **Language & version:** Go 1.25 (`go.mod`: `go 1.25.0`). `CGO_ENABLED=0`
  for the production build (see `Dockerfile`) — don't introduce a
  cgo-dependent import.
- **Formatter/linter:** no `golangci-lint` config or CI check exists yet —
  `gofmt` is the de facto standard (the tree is currently `gofmt`-clean).
  Run `gofmt -l .` (should print nothing) and `go vet ./...` (should print
  nothing) before calling a change done; treat either producing output as a
  build-blocking issue.
- **Line length / formatting rules:** whatever `gofmt` produces — no
  additional manual rule.

## Names

| Construct | Convention | Example |
|---|---|---|
| Generic/infra function | English, `camelCase` (unexported — nothing in this package is exported, there's no importable API) | `parseCourseIDs`, `mergeWorkbooks`, `sanitizeFilename`, `stripExternalLinks` |
| Domain/template function | English, `camelCase` — same rule as every other identifier, even when it fills a Spanish-language part of the `.xlsx` template | `writeRoster`, `writeSigners`, `writeGradeAndShift`, `gradeFromAbbreviation`, `businessDays` |
| Internal struct | Unexported `camelCase` | `courseData`, `absenceRecord`, `rosterStudent` |
| Exported struct (JSON payload) | `PascalCase` — only used where a type crosses the HTTP JSON boundary | `Signer` (decoded from the `signers` query param) |
| HTTP error strings | Spanish (end-user facing; the backend relays them), sent verbatim via `http.Error` | `"Formato de fecha inválido. Use AAAA-MM-DD"` |
| Package-level constant/regex | grouped in a `const (...)`/`var (...)` block near first use, not all hoisted to the top of the file | `rosterFirstRow`/`rosterLastRow` above `courseData`; `reGradeOrdinal` above `gradeFromAbbreviation` |

Identifiers (functions, types, struct fields, constants, variables, test
names) are **always English**, including domain/template logic. Comments may
be in English or Spanish — match whichever the surrounding code already uses
rather than translating one to match the other. Text written into the
`.xlsx` (e.g. `RETIRADO`, month names), SQL column names/aliases and HTTP
query parameters keep their existing spelling.

## File Structure

Single flat package (`package main`, no subpackages — see
`docs/architecture.md`). No license header or file-level docstring
convention. Import blocks are grouped stdlib-then-third-party, `gofmt`-
ordered within each group.

## Tests

- **Test file location/naming:** `export_test.go` at the repo root — same flat
  `package main` as the code under test (no `_test` package suffix). Test
  names are English and describe the behavior under test:
  `TestProcessCourse_<Behavior>`.
- **Test framework:** Go's built-in `testing` package (`go test ./...`), no
  third-party assertion library — assert with plain `if` plus
  `t.Fatalf`/`t.Errorf`. Use `go test -count=1 ./...` to bypass the test
  cache when the suite must actually re-run.
- **Fixture/isolation convention:** fixtures are built in memory (e.g.
  `buildSyntheticTrimesterWorkbook`) or reuse the real
  `plantilla_asistencia.xlsx` from the repo root; generated output always
  goes to `t.TempDir()`, never to a fixed path. Tests assert on the produced
  `.xlsx` (cell values and styles via `excelize`, comments via the
  `xl/comments*.xml` part), not on internal bookkeeping.

## Error Handling

- Standard Go `if err != nil { return err }` / `if err != nil { ...;
  return }` at every call site — no panics used as control flow.
- The HTTP handler (`exportExcelHandler`) is the only place that converts an
  `error` into a response: `http.Error(w, msg, status)`, with 400 for
  malformed input or params not allowed by the `mode`, 404 for a missing
  course or enrollment, 422 for a request that is well-formed but can't be
  exported (trimester not configured, range outside every trimester, course
  without students), 500 for template/merge/zip/DB failures.
- On a failure mid-export, previously-created temp files for other courses
  in the same request are explicitly cleaned up (`os.Remove` in a loop)
  before returning the error — don't leave partial temp output behind on an
  error path.

## Comments

By default, comments are **not** written. They are only allowed when they
explain a non-obvious *why* (a documented workaround, a subtle invariant).
Well-named identifiers should do the rest. This codebase already follows
that — see the `search_path` rationale in `db.go` (why it's a connection
startup parameter and not a per-query `SET`) as the bar for when a comment
earns its place.
