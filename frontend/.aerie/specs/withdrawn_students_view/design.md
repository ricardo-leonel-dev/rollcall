# Design — withdrawn_students_view

Conventions: `docs/architecture.md` / `docs/conventions.md` (standalone components, signals, `OnPush`, inline
templates, `firstValueFrom` over `HttpClient`, `NotificationService` toasts, `MatDialog` dialogs colocated in the
feature folder). This design only records the choices made inside those boundaries.

## Backend contract (confirmed in code)

Source: `../backend/src/controllers/student-withdrawal.controller.ts`, `../backend/src/services/student-withdrawal.service.ts`,
`../backend/src/controllers/withdrawal-reason.controller.ts`, `../backend/src/services/student-history.service.ts`.

| Call | Permission | Request | Response | Errors (`{ error }` body) |
|---|---|---|---|---|
| `GET /api/student-withdrawals` | `student-withdrawals` read | query `status` (`active` default / `reverted` / `all`), `academic_year_id`, `course_id`, `reason_id`, `student_id`, `date_from`, `date_to` (YYYY-MM-DD) | `WithdrawalItem[]`, ordered `withdrawal_date DESC, id DESC`; course-scoped users only get their courses | 400 "Parámetros de consulta inválidos", 403 |
| `GET /api/student-withdrawals/students/:studentId/history` | read | — | `WithdrawalItem[]` (all years, active and reverted), ordered `created_at DESC` | 404 "Student not found" (English; also out-of-scope students) |
| `POST /api/student-withdrawals/:id/revert` | **delete** (backend #35 R4) | no body | `WithdrawalItem` with `revertedAt`/`revertedBy` set | 404 "Retiro no encontrado", 409 "El retiro ya fue revertido", 409 "Solo se puede reincorporar en el año lectivo actual" (enrollment not in the institution's active year, backend #35 R3; checked after the other two) |
| `PATCH /api/student-withdrawals/:id` | update | `{ statsVisibility }` | `WithdrawalItem` (same value is a no-op 200) | 404 "Retiro no encontrado", 409 "El retiro ya fue revertido", 400 "statsVisibility inválido" |
| `GET /api/withdrawal-reasons` | `withdrawal-reasons` read **or** `student-withdrawals` read/create | — | `WithdrawalReason[]` incl. inactive | 403 |
| `GET /api/student-history/:enrollmentId/summary` | (existing) | unchanged | 200 for withdrawn enrollments (backend #23 P2). Backend #35 replaced `citations: { status: 'not_implemented' }` with `citations: { total, items: { id, date, time: 'HH:MM', status: 'pending' \| 'closed', reasons: string[], createdAt }[] }` (items capped like the other summaries, newest first). Typed in R10c, not rendered (S6) | 404 |
| `GET /api/student-history/:enrollmentId/timeline` | (existing) | unchanged | events now include `type: 'citation'`, `title: 'Citación'`, `occurredAt` = citation date, `description` "Citación al representante el <d de mes> a las HH:MM" + ". Motivos: a, b" when it has reasons, `createdByName`/`origin` like the other events; sorted by `recordedAt` with the rest. Without R10 `TimelineComponent.meta('citation')` is `undefined` and `.classes` throws, breaking the tab on Historial too | 404 |
| `POST /api/student-withdrawals` (feature 50) | create | `statsVisibility` optional; backend default is now `whole_year` (backend #35, migration 33) | unchanged | unchanged — the frontend always sends the field, so R11 changes the preselected value instead of omitting it |

`WithdrawalItem`, `WithdrawalActor` and `StatsVisibility` already exist in `src/app/core/models/index.ts` (feature 50).
Default role grants (`postgres/29_student_withdrawals.sql`): every role with `students` read gets
`student-withdrawals` read; update mirrors `students` delete. Backend #35 migration 33 sets `delete` on every row that
has `update`, so default roles keep both actions; a role edited later can hold one without the other (R2 b/c).

## Files

| File | Change |
|---|---|
| `src/app/features/students/withdrawn-students.component.ts` | **new** — the page (R1c, R2–R6, R8) |
| `src/app/features/students/withdrawal-visibility-dialog.component.ts` | **new** — change visibility (R9) |
| `src/app/features/students/student-withdrawals-dialog.component.ts` | **new** — the student's withdrawal record (R7) |
| `src/app/features/students/student-history-dialog.component.ts` | widen `enrollment` type, add `readOnly` (R6) |
| `src/app/shared/utils/withdrawal.util.ts` | add pure helpers below (R2–R5, R8, R9) |
| `src/app/app.routes.ts` | `withdrawn` child under `students` (R1a) |
| `src/app/core/nav-items.ts` | "Retirados" subnav entry (R1b) |
| `src/app/shared/components/timeline/timeline.component.ts` | `citation` entry in `TYPE_META` (R10a); the four existing entries untouched (P3) |
| `src/app/core/models/index.ts` | `'citation'` in `TimelineEvent['type']` (R10b); new `StudentCitationSummaryItem`, `StudentHistorySummary.citations` retyped (R10c) |
| `src/app/features/students/student-withdraw-dialog.component.ts` | `statsVisibility = signal<StatsVisibility>('whole_year')` (R11) |
| `tests/student_withdraw_action.test.mjs` | the default-visibility assertion (~line 490) now expects `'whole_year'` (R11); no other assertion changes |
| `tests/withdrawn_students_view.test.mjs` | **new** — `node --test` file, same style as `tests/student_withdraw_action.test.mjs` |
| `scripts/visual-smoke.mjs` | add the `withdrawn_students_view` capture and its mocks (Level 4), including a `citation` event in the timeline mock |

Estimated production diff: ~565–665 lines (page ~300, two dialogs ~100 each, util ~70, small edits; R10 ~12 lines
across timeline + models, R11 1 line). Above the advisory 400-line budget, in line with feature 50 (648); the split was
already approved by the user, and the user asked to fold R10/R11 into this feature.

## Signatures

`withdrawal.util.ts` (additions, all pure, importable from the test with type stripping):

```ts
export type WithdrawalStatusFilter = 'active' | 'reverted' | 'all';

export interface WithdrawalListFilters {
  status: WithdrawalStatusFilter;
  academicYearId: number | null;
  courseId: number | null;
  reasonId: number | null;
  dateFrom: string | null; // YYYY-MM-DD
  dateTo: string | null;
}

export const WITHDRAWAL_STATUS_OPTIONS: readonly { value: WithdrawalStatusFilter; label: string }[];
// [{active,'Retirados'}, {reverted,'Reincorporados'}, {all,'Todos'}]

// Query string without '?', fixed key order: status, academic_year_id, course_id, reason_id, date_from, date_to.
// `status` always present; null/empty values omitted.
export function buildWithdrawalListQuery(f: WithdrawalListFilters): string;

export function statsVisibilityLabel(v: StatsVisibility): string;           // from STATS_VISIBILITY_OPTIONS
export function formatRevertedDate(iso: string): string;                     // local date, dd/mm/aaaa
export function withdrawnByName(item: Pick<WithdrawalItem, 'withdrawnBy'>): string; // fullName or '—'

// canChangeVisibility = flags.canUpdate && active; canReinstate = flags.canDelete && active (R2, independent).
export interface WithdrawalRowActions { canReinstate: boolean; canChangeVisibility: boolean }
export function withdrawalRowActions(flags: ResourceFlags, item: Pick<WithdrawalItem, 'revertedAt'>): WithdrawalRowActions;

export function filterWithdrawals<T extends Pick<WithdrawalItem, 'studentName' | 'idNumber'>>(items: readonly T[], term: string): T[];

// List load failure -> message (R5c).
export function withdrawalListErrorMessage(err: unknown): string;

// Revert / PATCH failure (R8d-f, R9d-f). 404/409 -> backend text, closeAndReload: true;
// 400/403 -> backend text, closeAndReload: false; else `fallback`, false.
export function withdrawalMutationErrorOutcome(err: unknown, fallback: string): WithdrawalErrorOutcome;

// Withdrawal record dialog failure (R7c): backend text is English for 404, so always the Spanish fixed copy.
export const WITHDRAWAL_RECORD_ERROR = 'No se pudo cargar el registro de retiros.';
```

`student-history-dialog.component.ts`:

```ts
export type StudentHistoryEnrollmentRef =
  Pick<Enrollment, 'enrollmentId' | 'courseId' | 'fullName' | 'course' | 'academicYear' | 'idNumber'>;

export interface StudentHistoryDialogData {
  enrollment: StudentHistoryEnrollmentRef; // Enrollment still satisfies it (P1)
  dateFrom: string | null;
  dateTo: string | null;
  readOnly?: boolean;                       // true -> goToAbsence/goToJustification return without navigating
}
```

`core/models/index.ts` (R10b/c):

```ts
export interface StudentCitationSummaryItem {
  id: number;
  date: string;      // YYYY-MM-DD
  time: string;      // HH:MM
  status: 'pending' | 'closed';
  reasons: string[];
  createdAt: string;
}
// StudentHistorySummary.citations: { total: number; items: StudentCitationSummaryItem[] };
// TimelineEvent.type: 'enrollment' | 'absence' | 'tardy' | 'justification' | 'citation';
```

`timeline.component.ts` (R10a), one line added to `TYPE_META`, aligned with the others:

```ts
  citation:      { icon: 'campaign',   classes: 'bg-sky-50 text-sky-700 border-sky-200',             rotate: '1.5deg' },
```

`TYPE_META` stays `Record<TimelineEvent['type'], TypeMeta>`, so widening the union without the entry is a compile error.

In read-only mode the summary items also drop the `chevron_right` icon and the pointer cursor (class
`summary-item--static`), so nothing looks clickable.

`withdrawal-visibility-dialog.component.ts`:

```ts
export interface WithdrawalVisibilityDialogData { item: WithdrawalItem }
export type WithdrawalVisibilityDialogResult = 'updated' | 'stale' | false;
```

`student-withdrawals-dialog.component.ts`:

```ts
export interface StudentWithdrawalsDialogData { studentId: number; studentName: string }
```

`WithdrawnStudentsComponent` (selector-less routed page):

- signals: `items`, `loading`, `loadError: string | null`, `searchTerm`, `courses`, `reasons` (`null` = failed →
  filter hidden), `updateFlags: ResourceFlags`, `busyId: number | null` (R8g); filter fields as signals or plain
  fields feeding `filters(): WithdrawalListFilters`.
- `constructor`: `effect(() => { this.academicYearContext.selectedId(); untracked(() => this.load()); })` (R3a, R3f;
  `quarter-context.service.ts` uses the same `effect` pattern).
- `ngOnInit`: `Promise.all` of courses, reasons (`.catch(() => null)`), and `loadUpdateFlags()` (copy of feature 50's
  `loadWithdrawalFlags`, resource `student-withdrawals`).
- `load()`: `const seq = ++this.loadSeq;` request `/api/student-withdrawals?${buildWithdrawalListQuery(...)}`; ignore
  the result when `seq !== this.loadSeq` (R3g); on failure set `loadError = withdrawalListErrorMessage(err)`.
- `openHistory(item)`, `openRecord(item)`, `reinstate(item)`, `changeVisibility(item)`.

## Flow

1. Page opens → effect fires `load()` with the context year; `ngOnInit` loads options and flags in parallel (the list
   never waits for them).
2. Filter change → `load()`. Search → `filteredItems = computed(() => filterWithdrawals(items(), searchTerm()))`.
3. Row click / "Ver historial" → `StudentHistoryDialogComponent` `{ enrollment: ref, dateFrom: null, dateTo: null,
   readOnly: true }`, `width: '960px'`, `maxWidth: '95vw'`, `maxHeight: '90vh'` (same as Historial).
4. "Ver retiros" → `StudentWithdrawalsDialogComponent` `width: '560px'`; no reload on close.
5. "Reincorporar" → `ConfirmDialogComponent` → on `true`: `busyId = id`, POST revert, toast, `load()`; errors through
   `withdrawalMutationErrorOutcome(err, 'No se pudo reincorporar al estudiante. Intenta nuevamente.')`; `busyId = null`
   in `finally`.
6. "Cambiar visibilidad" → `WithdrawalVisibilityDialogComponent` `width: '480px'`; on `'updated' | 'stale'` → `load()`.
   Inside: `selected = signal(item.statsVisibility)`, `saving`, `canSave = computed(() => !saving() && selected() !==
   item.statsVisibility)`; while saving `dialogRef.disableClose = true`.

## Error paths

| Where | Status | Behavior |
|---|---|---|
| list | 400 / 403 | error state with backend `error`; "Reintentar" |
| list | other / network | "No se pudieron cargar los retiros."; "Reintentar" |
| courses | any | `.catch(() => [])`: the course select shows only "Todos"; list unaffected |
| reasons | any | reason filter hidden |
| permissions | any | neither "Reincorporar" nor "Cambiar visibilidad" |
| revert | 404 / 409 (incl. year limit) | backend text toast, reload |
| revert | 403 | backend text toast, no reload |
| revert | other | fallback copy |
| PATCH | 404 / 409 | backend text toast, close `'stale'`, reload |
| PATCH | 400 / 403 | backend text toast, stay open |
| PATCH | other | fallback copy, stay open |
| record dialog | any | `WITHDRAWAL_RECORD_ERROR` inline |
| any 401 | — | existing `errorInterceptor` logs out (unchanged) |

## Discarded alternatives

1. **Add a "Retiros" tab to `StudentHistoryDialogComponent`** instead of a separate record dialog. Rejected: that
   dialog is shared with the Historial page, where the tab would need its own permission gate and an extra request on
   every open; a separate dialog keeps the shared component change to one optional flag.
2. **Build an adapter that fills a full `Enrollment` from a `WithdrawalItem`** (nulls for guardian, phone, age…) to
   reuse the dialog unchanged. Rejected: it fabricates ~15 fields the dialog never reads and would silently drift if
   `Enrollment` grows; narrowing the dialog's input to the six fields it actually reads is type-safe and keeps
   Historial compiling unchanged.
3. **Hide the "Retirados" subnav entry per `student-withdrawals` read.** Rejected: D1 fixes the module key to
   `students`, and no other subnav entry is permission-filtered; the 403 error state covers the rare role that has the
   module without the read grant.
4. **Keep the reverted rows' actions visible but disabled.** Rejected for the menu: a disabled item with no
   explanation adds noise; the status badge already says why nothing can be done.
5. **A fallback `TypeMeta` in `meta()` for unknown event types** instead of (or besides) the `citation` entry.
   Rejected: it hides the next contract change behind a generic icon instead of a deliberate style, and the
   `Record<TimelineEvent['type'], …>` typing already turns a widened union into a build error; the user asked for the
   citation fix, not a general hardening.
6. **Stop sending `statsVisibility` in feature 50's payload so the backend default applies** (R11). Rejected: the
   radio group always holds a value, so the user would see one option selected while the backend stored another;
   preselecting `whole_year` keeps what the user sees equal to what is saved.
7. **Render a citations section from `summary.citations` in the history dialog.** Rejected for this feature: the user
   asked to fix the broken timeline, and the summary section needs its own copy, layout and navigation decisions;
   the model is typed so a later feature can render it.

## Verification

- Level 1: `pnpm run build` (proves `TYPE_META` covers the widened union, R10b).
- `node --test tests/withdrawn_students_view.test.mjs`: imports `withdrawal.util.ts` and `permission.util.ts` for
  table-driven rows of R2 (a–g via `withdrawalRowActions` + `resolveResourcePermissions`), R3 a–e
  (`buildWithdrawalListQuery`), R4 c/e/f/h (`formatWithdrawalDate`, `statsVisibilityLabel`, `withdrawnByName`,
  `formatRevertedDate`), R5 c/e (`withdrawalListErrorMessage`, `filterWithdrawals`), R8 d–f and R9 d–f
  (`withdrawalMutationErrorOutcome`). Static source assertions (read as text, like feature 50) for R1, the R3f effect,
  R3g sequence guard, R5 a/b/d/f copy, R6 dialog data and `readOnly` guard, R7 URL and copy, R8 a/b/g, R9 a/b/g,
  P1 (Historial's `openHistory` data and the dialog's navigate calls), P2 (subnav entries), R10 a–c (the `citation`
  line of `TYPE_META`, the union, `StudentCitationSummaryItem` and the retyped `citations`, no `not_implemented` left in
  `index.ts`) and P3 (the four existing `TYPE_META` lines, matched literally). The timeline component imports Angular
  and can't be imported by `node --test`, so R10/P3 are source assertions.
- `node --test tests/student_withdraw_action.test.mjs`: the R11a assertion (`signal<StatsVisibility>('whole_year')`)
  replaces the old `'until_withdrawal'` one; every other test of feature 50 passes unchanged.
- **Level 3 — functional smoke against a mocked API.** Known env gap: the dockerized backend image is stale and the
  `attendance` DB has no academic years, so the real stack can't serve this flow. One-off Playwright script
  `progress/withdrawn_students_view/smoke.mjs` against the production build, with `context.route('**/api/**', …)`
  serving fixtures (auth/me, academic-years, courses, withdrawal-reasons incl. one inactive, role permissions with
  `canUpdate`/`canDelete` variants (both, update only, delete only, neither), a list with one active and one
  reverted item, history, revert, PATCH). Assertions
  must be **acceptance behavior**, not structural nodes:
  - the captured list request URLs equal the R3 expected queries after each filter change and after switching the
    topbar year;
  - after confirming "Reincorporar", the POST hit `/revert` for the right id, the toast text is
    "Estudiante reincorporado", and a new list request was sent and the row is gone from the rendered list;
  - a mocked 409 on revert shows "El retiro ya fue revertido" and triggers a reload; a mocked 409 "Solo se puede
    reincorporar en el año lectivo actual" shows that text;
  - the PATCH body equals `{"statsVisibility":"whole_year"}`, "Guardar" is disabled before changing the selection,
    and the visibility cell text changes after reload;
  - with `canUpdate` only the row menu shows "Cambiar visibilidad" and no "Reincorporar"; with `canDelete` only it
    shows "Reincorporar" and no "Cambiar visibilidad"; with neither it shows none; the reverted row never shows them;
  - in the history dialog opened from Retirados, clicking a summary item leaves `page.url()` unchanged; from
    `/students/history` it still navigates;
  - list 403 renders the backend text and "Reintentar" re-sends the same URL;
  - with a timeline fixture holding a `citation` event (title "Citación", description "Citación al representante el
    15 de octubre de 2026 a las 10:30. Motivos: Conducta") among enrollment/absence events, the "Histórica" tab
    opened from Retirados **and** from `/students/history` shows the text "Citación al representante" and the other
    events, and the page logged no console error (R10d/e);
  - opening the withdraw dialog from Administración de estudiantes and confirming without touching the visibility
    sends a POST body with `"statsVisibility":"whole_year"` (R11a/b).
  Record the real-backend check as pending until the stack is refreshed (the reviewer must not treat the mocked run
  as Level 2).
- Level 4: `VISUAL_FEATURE=withdrawn_students_view node scripts/visual-smoke.mjs` at 1280 and 375: list with active +
  reverted rows, row menu open, empty state, error state, visibility dialog, withdrawal record dialog, and the history
  dialog's "Histórica" tab with the `citation` event visible (from Retirados), checking the sky `campaign` node sits
  with the other four styles.

## Visual direction

The `frontend-design` skill was loaded. This screen lives inside the existing Cuaderno system, so it introduces no new
tokens. Its one deliberate element is the withdrawal record dialog drawn as a **ledger**: each withdrawal is an entry
on a ruled line with a rubber stamp (`.stamp`) for its status, because that dialog is literally the student's record
of leaving and returning. Everything else stays as quiet as the Historial page.

- **Palette (existing tokens/classes only):** text `var(--ink)` names, `var(--ink-soft)` secondary lines,
  `var(--muted-strong)` labels, `var(--muted)` meta and "—", borders `var(--border)`. Table status pills (dense data
  keeps the flat pills, per the comment in `styles.css`): active `badge-gray` "Retirado", reverted `badge-J`
  "Reincorporado". Ledger stamps in the record dialog: active `class="stamp"` with `color:#475569;
  background:rgba(100,116,139,.08)` (slate, same family as `badge-gray`), reverted `class="stamp stamp-j"`. Reverted
  table rows render their student name in `var(--muted-strong)` instead of `var(--ink)`. Error state icon
  `#b91c1c`. Menu icons inherit the menu color (no red: nothing here deletes).
- **Type:** inherited Inter body; dialog titles `font-family:'Nunito',sans-serif`. Table cells `font-size:14px`;
  idNumber `font-size:11px; color:var(--muted); font-family:monospace` (as Historial). "el dd/mm/aaaa · <name>" under
  the reverted pill `font-size:11px; color:var(--muted)`. Ledger entry date `font-family:'Nunito'; font-weight:700;
  font-size:15px`; entry lines `font-size:13px`.
- **Layout:**
  - Header: `app-chapter-header` (icon `person_off`, "Estudiantes" / "Registro de retiros") then the separate
    `.page-header` with `<h1 class="page-title">Estudiantes retirados</h1>` and no primary button.
  - `.filter-bar` in this order: Estado (`mat-select`, 170px), Curso (`mat-select`, 220px, first option "Todos"),
    Motivo (`mat-select`, 220px, first option "Todos"; inactive reasons suffixed " (inactivo)"), Desde / Hasta
    (datepickers, 170px each, each with a clear `mat-icon-button` suffix when set), search (flex 1, 220–320px, same
    placeholder as the other screens), counter chip (same inline style as student-management).
  - Desktop (`md` and up, `.data-table-wrap hidden md:block`): columns Estudiante · Curso · Fecha de retiro · Motivo
    · Visibilidad · Registrado por · Estado · Opciones (56px). "Curso" cell shows `courseName` with `academicYear`
    under it in 11px muted. Row click opens the history.
  - Mobile (`md:hidden`): one `.card` per item, `padding:14px 16px`: line 1 name + status pill right-aligned;
    line 2 `courseName · dd/mm/aaaa`; line 3 reason in `var(--muted-strong)`; `more_vert` menu at the right.
  - Row menu items, in order: "Ver historial" (`history`), "Ver retiros" (`receipt_long`), then — only per R2 — a
    `mat-divider`, "Cambiar visibilidad" (`visibility`), "Reincorporar" (`person_add`).
  - Visibility dialog (480px): title "Cambiar visibilidad"; who block (name 15px/600, "<course> · <year>" 13px
    ink-soft) exactly as the withdraw dialog; the radio rows copied from `student-withdraw-dialog.component.ts`
    (`.visibility-row`, `.selected`); actions "Cancelar" (`mat-button`), "Guardar" (`mat-flat-button color="primary"`).
  - Record dialog (560px): title "Retiros de <studentName>"; a vertical list of entries separated by
    `border-bottom:1px dashed var(--border)` (the ruled line), `padding:14px 0`. Entry: first row date (Nunito 700)
    and the stamp aligned right; then "<course> · <year>"; "Motivo: <reason>"; "Visibilidad: <label>";
    notes in italic `var(--ink-soft)` when present; last line meta 11px muted "Registrado por <name>" and, when
    reverted, "· Reincorporado el dd/mm/aaaa por <name>". Footer "Cerrar".
- **States:** table row hover as `.data-table` already does; disabled menu items while `busyId === item.id` use
  Material's disabled style; "Guardar" disabled per R9b/g; focus rings are Material's (no override); summary items
  in read-only history have no hover background and no pointer.
- **Timeline citation node (R10a):** `campaign` icon, `bg-sky-50 text-sky-700 border-sky-200`, rotate `1.5deg`, on the
  same dashed circular `.timeline-node` as the others. Sky is the only family not already taken by the four existing
  nodes (indigo, red, amber, emerald) that still reads as a calm "ink" note, and `text-sky-700` keeps contrast on
  `bg-sky-50`. Chosen by hand inside the existing node system; no new CSS. No new copy: title/description come from
  the backend.
- **Motion:** none beyond Material's dialog and menu transitions.
- **Copy (Spanish, sentence case):**
  - Subnav "Retirados"; eyebrow "Estudiantes" / "Registro de retiros"; h1 "Estudiantes retirados"
  - Filters: "Estado" (Retirados / Reincorporados / Todos), "Curso" (Todos), "Motivo" (Todos), "Desde", "Hasta",
    "Buscar por nombre o cédula"
  - Columns: "Estudiante", "Curso", "Fecha de retiro", "Motivo", "Visibilidad", "Registrado por", "Estado", "Opciones"
  - Badges: "Retirado", "Reincorporado"; under it "el dd/mm/aaaa" + " · <name>"
  - Counter: "N retiro" / "N retiros"
  - Loading "Cargando retiros..."; empty "Sin retiros" / "No hay estudiantes retirados con estos filtros";
    no match "Sin resultados" / `Ningún estudiante coincide con "<texto>"`; error title "No se pudieron cargar los
    retiros." (or backend text), button "Reintentar"
  - Menu: "Ver historial", "Ver retiros", "Cambiar visibilidad", "Reincorporar"
  - Reinstate confirm: title "Reincorporar estudiante", message "¿Reincorporar a <studentName> en <courseName>?
    Volverá a aparecer en la nómina y en los procesos normales.", confirm "Reincorporar", icon `person_add`,
    severity `primary`
  - Toasts: "Estudiante reincorporado", "Visibilidad actualizada"; fallbacks "No se pudo reincorporar al estudiante.
    Intenta nuevamente.", "No se pudo actualizar la visibilidad. Intenta nuevamente."
  - Visibility dialog: title "Cambiar visibilidad", section label "Visibilidad en reportes", buttons "Cancelar",
    "Guardar"
  - Record dialog: title "Retiros de <studentName>", error "No se pudo cargar el registro de retiros.", empty
    "Sin retiros registrados", button "Cerrar"
