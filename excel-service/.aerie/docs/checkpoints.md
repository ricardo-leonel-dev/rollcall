# Checkpoints

## C1 — The request is met

- [ ] The request is met: every acceptance criterion has a concrete test that passes.

## C2 — The code respects the architecture

- [ ] The code respects the architecture: the layers and the dependency policy of architecture.md; no loose debug prints, temporary files or TODOs without context.
- [ ] No web framework, ORM or subpackage: stdlib `net/http`, raw SQL through `pgxpool`, `package main`.
- [ ] No write to Postgres: every query is a `SELECT`.
- [ ] Every export path removes its temp files on success and on error, and calls `stripExternalLinks`.
- [ ] A student's row is matched by enrollment id, never by name.
- [ ] The template file is never written; a change to the template layout comes with the matching constant change.
- [ ] 4xx messages keep their Spanish text and status unless the request changes them.

## C3 — The verification is real

- [ ] The verification is real: tests exist for the code that changed; they exercise real behavior, not mocks of the thing under test; the automated check runs the new tests.
- [ ] Tests touch no database, network or credential, and write only to `t.TempDir()`.

## C4 — The change stays in scope

- [ ] The change stays in scope: nothing outside the request or that the request excludes; every new file belongs to the change.
