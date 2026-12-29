# Design — Export modes, student filter and clean excel-service errors

Layering, error throwing (`Object.assign(new Error(msg), { status })`) and the JSON error shape follow
`docs/architecture.md` (principles 1 and 3) and `docs/conventions.md`. Only choices made inside those
boundaries are explained here. No migration, no new dependency, no frontend or excel-service change.

## Files to touch

| File | Change |
|---|---|
| `src/services/export.service.ts` | new `ExportMode`, `ExportRequest`, pure `parseExportQuery`; `exportExcel` takes an `ExportRequest`; URL built with `URLSearchParams` per mode; new error mapping; event filters extended |
| `src/controllers/export.controller.ts` | becomes thin: `parseExportQuery(req.query)`, scope check, `getSigners`, `exportExcel`, pipe headers + buffer (pipe code unchanged) |
| `tests/export-modes.test.ts` | new: R1–R6, against a stub excel-service that records every query it receives and answers a configurable status/headers/body |
| `tests/run.sh` | add the new test file to both lists |
| `tests/access-events.test.ts` | minimal edit to the export test's request URLs only (P1): `quarter_id` requests add `mode=quarter` and drop `date_from`/`date_to`; the rest add `mode=custom`. No assertion, fixture or expected value changes |

## Public API — `GET /api/export/excel`

| Param | quarter | full_year | custom |
|---|---|---|---|
| `course_ids`, `academic_year_id` | required | required | required |
| `mode` (required, S2) | `quarter` | `full_year` | `custom` |
| `quarter_id` | required | rejected | rejected |
| `date_from` / `date_to` | rejected | rejected | both required |
| `enrollment_ids` | optional | optional | optional |

Missing, empty, unknown or repeated `mode` → 400 `mode debe ser quarter, full_year o custom`
(requirements S9/S10).

Validation order (first failure wins, all 400 except where noted):

1. `course_ids` / `academic_year_id` missing → `course_ids y academic_year_id son requeridos`
2. `course_ids` not integers → today's `course_ids debe ser una lista de enteros separados por coma`
3. `mode` missing, empty, not a single string (repeated param) or not one of the three →
   `mode debe ser quarter, full_year o custom`
4. per-mode param checks (R1 b–f)
5. `quarter_id` (quarter only) → today's `quarter_id debe ser un entero positivo`
6. `enrollment_ids` → `enrollment_ids debe ser una lista de enteros positivos` (F10's text)
   (each item must match `/^[1-9]\d*$/` after trim; empty string or empty items fail)
7. course scope (`req.courseIds`) → 404 `Course not found` (today, in the controller)
8. quarter lookup (`findByIdForActiveYear` + same-year check) → 404 `Trimestre no encontrado` (today)
9. excel-service call

Steps 1–6 are the pure `parseExportQuery`, so they never touch the DB or excel-service.

## Forwarded to excel-service

| Mode | Query |
|---|---|
| all | `institution_id`, `course_ids` (as today, joined by `,`), `academic_year_id`, `signers` (JSON, only when non-empty), `mode` |
| quarter | `quarter_sequence`, `quarter_name` (from the quarter row) |
| custom | `date_from`, `date_to` |
| full_year | nothing else |
| any, with filter | `enrollment_ids` (joined by `,`, in request order) |

Built with `URLSearchParams` (proper encoding of `signers` and `quarter_name`; `,` is encoded as `%2C`,
which Go's `url.Query()` decodes before `strings.Split`, so excel-service reads the same list). This
matches F10's contract table exactly: F10 rejects dates in quarter/full_year and quarter params in
full_year/custom, so sending only these keeps every valid backend request valid there.

## New and changed signatures

```ts
export type ExportMode = 'quarter' | 'full_year' | 'custom';

export interface ExportRequest {
  courseIds: number[];
  academicYearId: number;
  mode: ExportMode;
  dateFrom: string | null;       // custom only
  dateTo: string | null;         // custom only
  quarterId: number | null;      // quarter only
  enrollmentIds: number[] | null;
}

// Pure: validation steps 1–6. Throws { status: 400 } with the exact messages above.
export function parseExportQuery(query: Record<string, unknown>): ExportRequest;

export async function exportExcel(
  institutionId: number,
  request: ExportRequest,
  signers: Signer[] = [],
  actorUserId: number | null = null,
  client: ClientInfo = NO_CLIENT,
): Promise<Response>;
```

`parseExportQuery` reads only string values (`typeof v === 'string'`); an array value (repeated param)
counts as not a valid string and fails the step it belongs to (a repeated `mode` fails step 3, 400,
R1j).

The controller keeps its `!req.institutionId` 400, then:

```ts
const request = svc.parseExportQuery(req.query);   // throws 400 → errorMiddleware
// scope check on request.courseIds (unchanged 404)
const signers = await getSigners(req.institutionId);
const resp = await svc.exportExcel(req.institutionId, request, signers, req.user!.id, clientInfo(req));
// unchanged: copy content-type / content-disposition with fallbacks, send Buffer
```

Express 5 forwards the rejected promise of the async handler to `errorMiddleware`, so throwing from the
handler produces the usual `{ error }` JSON (already relied on today: `exportExcel`'s throws reach it).

## Error mapping (R4)

```ts
if (!resp.ok) {
  const text = (await resp.text()).trim();
  if (resp.status >= 500 || !text) {
    console.error('[export] excel-service', resp.status, text);
    throw Object.assign(new Error('No se pudo generar el Excel'), { status: resp.status });
  }
  throw Object.assign(new Error(text), { status: resp.status });
}
```

Known edge: `errorMiddleware` rewrites any message containing `duplicate key`/`unique` to 409. None of
excel-service's 4xx bodies (F10's "Final message list") contain those words; a 5xx never reaches
the sniffing with its raw text. Not worth a special case. A `fetch` that throws (excel-service down)
stays as today: a 500 with the fetch error message (out of scope).

## Event filters (R6)

```ts
filters: {
  courseIds: [...new Set(courseIds)].sort((a, b) => a - b),
  academicYearId,
  mode,
  dateFrom,          // null unless custom
  dateTo,            // null unless custom
  quarterId,         // null unless quarter
  enrollmentIds: enrollmentIds ? [...new Set(enrollmentIds)].sort((a, b) => a - b) : null,
}
```

Still written only after a 2xx (unchanged ordering), so R4h and P1 hold.

## Testing approach

`tests/export-modes.test.ts` follows `tests/access-events.test.ts`'s shape: real app routers
(`exportRouter` behind `authMiddleware` + `institutionMiddleware` + `errorMiddleware`), real DB, a local
`http.createServer` stub as `EXCEL_SERVICE_URL`. The stub pushes `new URL(req.url, base).searchParams`
into an array and answers `{ status, headers, body }` from a mutable variable. Assertions read the
recorded `searchParams` (`get`/`has`), the HTTP status and JSON body, response headers and bytes, and
`domain_events` rows — behavior only, never source text. Fixture: one institution, one active academic
year with one quarter (sequence 2, name `Segundo Trimestre`), one course, an admin user with
`export:read`, one teacher scoped to the course (for P1 coverage the existing test already exists).
Cleanup by name prefix as in the existing suites. Each rule is one `test(...)` with its case rows as
assertions or a loop over a table.

## Cross-project notes

- **excel-service F10**: this spec mirrors its "HTTP contract" table, "Final message list" and
  "Cross-project note". The four gaps found while aligning were resolved in F10's 2026-12-12 revision:
  every 4xx body is Spanish (S13, forwarded verbatim by R4); `enrollment_ids` duplicates are accepted and
  deduplicated, `0`/negatives rejected (R2g/h); dates are rejected in quarter mode (R4c, so R2a never
  sends them); the zip rule (S10) and the plural 422 (S8) are decided. R5 here stays a pure
  pass-through; the backend's own 400 texts follow F10's list where the situation is the same (S9).
- **frontend F85 `redesign_student_report`** is the consumer of this API. It must: send `mode` on every
  export (S2: missing → 400); declare `depends_on` on backend F85 as well as excel-service F10; honour
  the `Content-Disposition` filename instead of hard-coding `a.download = ...xlsx` (a `.zip` must keep
  its name, R5a); and update `excel-export-dialog.component.ts` to send `mode` if that dialog remains in
  use after the redesign.
- **Staging gap (accepted by Ricardo, 2026-12-12)**: between the backend merge and the frontend merge,
  staging's current export dialog sends no `mode` and gets 400 `mode debe ser quarter, full_year o custom`.
- **Deploy**: ship together with excel-service F10 and frontend F85, in the one coordinated deploy. The current backend breaks against F10 (no `mode`
  → 400), and this backend against the current excel-service would export quarter mode without dates
  and ignore `mode`/`enrollment_ids`. Neither half works alone.

## Discarded alternatives

1. **Infer `mode` when absent** (`quarter_id` → quarter, else custom) to keep today's export dialog
   working. Rejected (Ricardo, 2026-12-12): the redesign ships everything in one coordinated deploy, so
   backwards compatibility with today's dialog buys nothing; inference adds a second, looser contract
   (dates silently ignored under inferred quarter) that diverges from excel-service F10, where `mode` is
   required.
2. **Forward excel-service's 5xx body verbatim.** Rejected: it is a raw Go/SQL error string
   (`http.Error(w, err.Error(), 500)`), an information leak and unreadable to users.
3. **Let excel-service validate mode/params and just forward everything.** Rejected: the backend must
   decide which params to send per mode anyway, and its users get Spanish messages like the rest of
   this controller; it also avoids a network round trip for an obviously bad request.
4. **Validate enrollment membership in the backend** (query `enrollments` before calling). Rejected:
   excel-service already does exactly that query with a precise 404 (F10 R2), and course scope already
   confines teachers (S4). Two sources of truth for one rule.
5. **Stream the excel-service body to the client** (`Readable.fromWeb(resp.body).pipe(res)`). Rejected:
   files are small, the buffer path already works for any Content-Type, and changing it widens the
   diff without a requirement asking for it.
