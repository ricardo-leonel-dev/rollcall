# Tasks — Request validation with zod (foundation)

Test files: `tests/request-validation.test.ts` (R1, R2; no DB) and `tests/reason-body-validation.test.ts`
(R3, R4, P2; real app + DB). Register both in **both** lists of `tests/run.sh`. Run one file by compiling
it with the same `tsc` flags `tests/run.sh` uses (plus `src/app.ts` and the helpers it imports) and running
the compiled `.js` with `node --test`; full suite `timeout 580 bash tests/run.sh`; build `pnpm build`.
Write each task's failing test before its code. Do not add any test that reads the text of
`package.json`, `pnpm-lock.yaml` or `src/` files.

- [x] T1 (D2) Update `docs/architecture.md` first: replace the class-validator/class-transformer note under
      Dependencies with `zod` (request validation through `middleware/validate.middleware.ts`), and add
      `schemas/*.schema.ts` to the layer list (zod schemas + inferred input types, imported by controllers
      and services).
- [x] T2 (D1) `pnpm add zod@^4` and `pnpm remove class-validator class-transformer`; confirm `pnpm build`
      still passes before any other code change.
- [x] T3 (R1, R2) Create `tests/request-validation.test.ts` (throwaway Express app per design.md
      "Testing") with one table test for R1 (cases a–g) and one for R2 (cases a–f); add it to
      `tests/run.sh`; see it fail.
- [x] T4 (R1, R2) Add `src/middleware/validate.middleware.ts` (`validate`, `RequestValidationError`,
      `ValidationIssue`) and the `RequestValidationError` branch at the top of
      `src/middleware/error.middleware.ts`; T3 passes.
- [x] T5 (R3, R4, P2) Create `tests/reason-body-validation.test.ts` with the fixtures from design.md
      "Testing": a table test for R3 (cases a–g), one for R4 (cases a–h), and one for P2 (valid create
      trims and stores, blank/null/missing description → `null`, PUT changes only sent fields,
      `description: null` clears, duplicate → 409, unknown id with valid body → 404
      `'Motivo de citación no encontrado'`); add it to `tests/run.sh`. P2 cases pass already; the R3/R4
      cases fail before T6–T7 (no `issues` in the body yet).
- [x] T6 (R3) Add `src/schemas/common.schema.ts` and `src/schemas/withdrawal-reason.schema.ts`; put
      `validate({ body: ... })` on POST and PUT in `src/controllers/withdrawal-reason.controller.ts`
      (keep the column-aligned route table); make `src/services/withdrawal-reason.service.ts` take the
      parsed types and drop `assertValidName`/`normalizeDescription`. R3 cases pass.
- [x] T7 (R4) Same for citation reasons: `src/schemas/citation-reason.schema.ts`,
      `src/controllers/citation-reason.controller.ts`, `src/services/citation-reason.service.ts` (drop
      `assertValidName`/`assertValidSeverity`). R4 and P2 cases pass.
- [x] T8 (P1) Run `tests/withdrawal-reasons.test.ts` unedited; every existing case passes (messages,
      404s, 409s, partial updates).
- [x] T9 (D2) Add the "Request validation" section to `docs/conventions.md`: how to declare
      `validate({ body, query, params })`, schemas in `src/schemas/<resource>.schema.ts` with
      `z.infer` types the service takes, every new endpoint validates with zod, every field sets its own
      Spanish message, the 400 format with the JSON example from design.md, that `error` is what the
      frontend shows, and that other 400s still answer `{ error }` until their controller migrates. Add
      a `Schema file` row to the Names table.
- [x] T10 (D1, all) `pnpm install --frozen-lockfile`, `pnpm build` and `timeout 580 bash tests/run.sh`
      pass; record the results in `progress/request_validation_zod_foundation/impl.md` with the
      traceability map.
