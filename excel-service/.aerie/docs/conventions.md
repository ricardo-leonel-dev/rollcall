# Code Conventions

## Language and tooling

- Go 1.25 (`go.mod`: `go 1.25.0`); the production build is `CGO_ENABLED=0`, so no cgo-dependent import.
- Formatter: `gofmt`. Linter: `go vet`. There is no `golangci-lint` configuration and no CI check.
- Formatting is whatever `gofmt` produces; no line-length rule.

## Names

| Construct | Convention | Example |
|---|---|---|
| Function | English, unexported `camelCase` | `parseCourseIDs`, `mergeWorkbooks`, `writeRoster`, `gradeFromAbbreviation`, `businessDays` |
| Internal type | unexported `camelCase` | `courseData`, `absenceRecord`, `rosterStudent`, `sheetRange` |
| Exported type | `PascalCase`, only for a type that crosses the HTTP JSON boundary | `Signer` |
| Constant, package variable, regex | `camelCase`, in a `const (...)` / `var (...)` block next to its first use | `rosterFirstRow`, `reGradeOrdinal`, `trimesterSheetCount` |

- Identifiers are always English, including domain and template logic.
- Comments may be English or Spanish; a new comment matches the language of the comments around it.
- Text written into the `.xlsx` (`RETIRADO`, month names), SQL identifiers and HTTP query parameters keep their existing spelling.
- 4xx messages are Spanish and sent verbatim with http.Error; a 500 sends the technical error.

## File structure

- No license header and no file-level doc comment.
- Imports are grouped stdlib first, then third-party, `gofmt`-ordered inside each group.
- A file with several sections separates them with a `// ── Section name ────` comment line.

## Errors

- A function that can fail returns `error` as its last value.
- No panic as control flow.
- Every call site checks its error at once, if err != nil { return err }; only cleanup may ignore it: os.Remove, and Close on something only read or already failed. Close on a file just written is checked.
- The HTTP handler is the only place an error becomes a response: `http.Error(w, msg, status)`.
- An error whose text is a contract with the backend is a package-level `errors.New` value (`errBadMode`, `errBadEnrollmentIDs`); the other messages are built where they are raised, with `errors.New` or `fmt.Errorf`.
- Logging is `log.Fatalf` for a startup failure and `log.Printf` for the listening line; there is no per-request logging.
- An error is returned bare by default; it is wrapped as fmt.Errorf("<function>: <context>: %w", err) when its own text does not tell which step or file failed. An error whose text a 4xx sends to the user is never wrapped.
- After every rows.Next() loop, call rows.Close() and check rows.Err(); a truncated result set fails with 500, never exports partial data.

## Comments

- Comments are not written by default; one earns its place when it explains a non-obvious why — a workaround, a subtle invariant. Names do the rest.

## SQL

- A multi-line query is a raw string literal in the function that uses it, a one-line query a plain string; keywords uppercase, table aliases of one or two letters (`m` enrollments, `e` students, `a` absences, `w` student_withdrawals, `q` quarters, `ja` justification_absences, `j` justifications).
- The withdrawal columns are one `const` SQL fragment, `withdrawalColumnsSQL`, concatenated into both queries that need them.

## Tests

Tests: see testing.md.
