# Checkpoints

## C1

- [ ] C1 — The request is met: every acceptance criterion has a concrete test that passes.

## C2

- [ ] C2 — The code respects the architecture: the layers and the dependency policy of architecture.md;
  no loose debug prints, temporary files or TODOs without context.
- [ ] `src/` only contains what architecture.md describes.
- [ ] No controller queries the database.
- [ ] Every new endpoint checks who may access it, then validates its request with zod.
- [ ] Every service function that touches tenant data takes and applies `institutionId`, and `courseIds` when the data
  belongs to a course.
- [ ] Every mutation of an enrollment or its records follows the lock order of conventions.md.
- [ ] The domain event of a mutation is written in its transaction.
- [ ] A schema change comes as a SQL file in `postgres/`, and a new entity is in `data-source.ts`.

## C3

- [ ] C3 — The verification is real: tests exist for the code that changed; they exercise real
  behavior, not mocks of the thing under test; the automated check runs the new tests.
- [ ] A change of locking has a test with two concurrent sessions.

## C4

- [ ] C4 — The change stays in scope: nothing outside the request or that the request excludes; every
  new file belongs to the change.
- [ ] No change to the shape of an existing route, request or response, to its status codes, to who may access it, or to
  data already stored, unless the request or its approved spec names it.
