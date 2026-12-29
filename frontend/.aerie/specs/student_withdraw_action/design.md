# Design — student_withdraw_action

Conventions: `docs/architecture.md`, `docs/conventions.md` (standalone + OnPush, inline template/styles, signals,
`inject()`, `await firstValueFrom(...)`, dialogs colocated in the feature folder, `afterClosed().subscribe` is the
sanctioned exception). The dialog follows `features/admin/withdrawal-reason-dialog.component.ts` (feature 49) for its
save/error shape and `features/citations/citation-dialog.component.ts` for the reason select and the date picker.
Only the differences are explained here.

## Backend contract (confirmed in code, not in the spec)

`../backend/src/controllers/student-withdrawal.controller.ts`, `../backend/src/services/student-withdrawal.service.ts`
(`withdraw`, L212), `../backend/src/middleware/error.middleware.ts`, `../postgres/29_student_withdrawals.sql`:

| Call | Permission | Body | Response |
|---|---|---|---|
| `POST /api/student-withdrawals` | `student-withdrawals` create | `{ enrollmentId: number, withdrawalDate?: 'YYYY-MM-DD', reasonId: number, notes?: string \| null, statsVisibility?: 'until_withdrawal' \| 'until_quarter_start' \| 'whole_year' }` | 201 `WithdrawalItem` |
| `GET /api/withdrawal-reasons` | `withdrawal-reasons` read, or `student-withdrawals` read/create | — | `WithdrawalReason[]` (non-deleted, by name) |

Validation order in `withdraw()` and the resulting errors (all `{ error: string }`, read as `err.error.error`):

| Status | `error` text | Cause |
|---|---|---|
| 404 | `Enrollment not found` (English) | `enrollmentId` not a positive int, missing, deleted, other institution, or outside `req.courseIds` |
| 400 | `Las observaciones no pueden superar 1000 caracteres` | notes not a string or > 1000 after trim |
| 400 | `statsVisibility inválido` | unknown value |
| 400 | `withdrawalDate debe tener formato YYYY-MM-DD` / `La fecha de retiro no puede ser futura` / `La fecha de retiro debe estar dentro del año lectivo` | date checks (today = backend local time zone; omitted date = today) |
| 400 | `El motivo del retiro es obligatorio` / `Motivo de retiro inválido` | `reasonId` not a positive int / not active in the institution |
| 409 | `La matrícula ya está retirada` | an active withdrawal exists (also on the concurrent unique-index race) |
| 403 | `Sin permisos para este recurso` / `Sin permiso de create en student-withdrawals` | role middleware |

Seeded grant: `student-withdrawals` create/update follow `students` delete; read follows `students` read; nobody has
delete. After a 201, `GET /api/enrollments` no longer returns the withdrawn enrollment, and other rows keep their
stored `roster_number` (backend feature 23), so the roster has gaps.

## Files

| File | Change |
|---|---|
| `src/app/core/models/index.ts` | add `export type StatsVisibility = 'until_withdrawal' \| 'until_quarter_start' \| 'whole_year'`, `CreateStudentWithdrawalPayload`, `WithdrawalItem` (mirrors the backend interface; 51 reuses it) |
| `src/app/shared/utils/withdrawal.util.ts` (new) | pure functions and the options table (R3, R4, R5, R7, R9). Type-only imports, no Angular, so `node --test` imports the `.ts` directly (same approach as `permission.util.ts`) |
| `src/app/features/students/student-withdraw-dialog.component.ts` (new) | the dialog (R2-R9) |
| `src/app/features/students/student-management.component.ts` | permission load, `withdrawalFlags` signal, "Retirar" menu items (desktop + mobile), `openWithdraw(e)` (R1, R8, R9h) |
| `tests/student_withdraw_action.test.mjs` (new) | behavioral tests on the util + source assertions on the components (all R/P) |
| `scripts/visual-smoke.mjs` | `VISUAL_FEATURE=student_withdraw_action` capture (T9) |

Estimated production diff: ~290 lines (dialog ~170, util ~70, management ~30, models ~25). Under the 400 budget.

## Signatures

```ts
// core/models/index.ts
export type StatsVisibility = 'until_withdrawal' | 'until_quarter_start' | 'whole_year';
export interface CreateStudentWithdrawalPayload {
  enrollmentId: number; withdrawalDate: string; reasonId: number;
  notes: string | null; statsVisibility: StatsVisibility;
}
export interface WithdrawalActor { id: number; fullName: string | null; }
export interface WithdrawalItem {
  id: number; enrollmentId: number; studentId: number; studentName: string; idNumber: string | null;
  courseId: number; courseName: string; academicYearId: number; academicYear: string;
  withdrawalDate: string; reason: { id: number; name: string }; notes: string | null;
  statsVisibility: StatsVisibility; withdrawnAt: string; withdrawnBy: WithdrawalActor | null;
  revertedAt: string | null; revertedBy: WithdrawalActor | null;
}

// shared/utils/withdrawal.util.ts
import type { AcademicYear, CreateStudentWithdrawalPayload, StatsVisibility } from '../../core/models/index';
export const NOTES_MAX_LENGTH = 1000;
export interface StatsVisibilityOption { value: StatsVisibility; label: string; help: string; }
export const STATS_VISIBILITY_OPTIONS: readonly StatsVisibilityOption[];
export interface WithdrawalDateBounds { min: string | null; max: string; defaultDate: string | null; }
export function withdrawalDateBounds(today: string, year: Pick<AcademicYear, 'startDate' | 'endDate'> | null): WithdrawalDateBounds;
export interface WithdrawalForm { date: string | null; reasonId: number | null; notes: string; statsVisibility: StatsVisibility; }
export type WithdrawalFormError =
  'year_not_started' | 'date_required' | 'date_future' | 'date_after_year' | 'date_before_year' |
  'reason_required' | 'notes_too_long';
export const WITHDRAWAL_FORM_ERROR_MESSAGES: Record<Exclude<WithdrawalFormError, 'reason_required'>, string>;
export function validateWithdrawalForm(form: WithdrawalForm, bounds: WithdrawalDateBounds, today: string): WithdrawalFormError | null;
export function buildWithdrawalPayload(enrollmentId: number, form: WithdrawalForm): CreateStudentWithdrawalPayload; // assumes valid form
export function formatWithdrawalDate(date: string): string; // 'YYYY-MM-DD' -> 'dd/mm/yyyy'
export interface WithdrawalErrorOutcome { message: string; closeAndReload: boolean; }
export function withdrawalErrorOutcome(err: unknown): WithdrawalErrorOutcome; // reads err.status, err.error.error

// features/students/student-withdraw-dialog.component.ts
export interface StudentWithdrawDialogData { enrollment: Enrollment; year: AcademicYear | null; }
export type StudentWithdrawDialogResult = 'withdrawn' | 'stale' | false;
export class StudentWithdrawDialogComponent { submit(): Promise<void>; }

// features/students/student-management.component.ts (new members)
private readonly auth = inject(AuthService);
readonly withdrawalFlags = signal<ResourceFlags>(NO_FLAGS);
openWithdraw(e: Enrollment): void;
```

Dates are `'YYYY-MM-DD'` strings everywhere, compared lexicographically (as the backend does). The dialog holds the
picker value as a `Date` and converts with `dateStringToDate` / `dateToDateString` from `date.util.ts`; `today` is
`dateToDateString(new Date())`, computed once when the dialog opens.

## Flow

1. `ngOnInit` of the management component: after courses load, resolve flags. Superadmin →
   `resolveResourcePermissions(null, 'student-withdrawals', true)` with no request; else, if
   `auth.currentUser()?.roleId` exists, `GET /api/roles/permissions/:roleId` `.catch(() => null)`; set
   `withdrawalFlags`. A failure never blocks the roster (R1c). The two calls run in `Promise.all` with the courses
   request, each failure isolated.
2. Menu item `@if (withdrawalFlags().canCreate)` placed between "Editar" and "Eliminar", in both menus.
3. `openWithdraw(e)`: `year = academicYearContext.years().find(y => y.id === e.academicYearId) ?? null`; open the
   dialog (`width: '480px'`, Material defaults otherwise). `afterClosed()`:
   `'withdrawn'` or `'stale'` → `await this.load()`.
4. Dialog constructor: compute `today`, `bounds`, preset date to `bounds.defaultDate`, set `statsVisibility` to
   `'until_withdrawal'`, then `loadReasons()` (signals `reasons`, `reasonsState: 'loading' | 'ready' | 'error'`).
5. `formError = computed(() => validateWithdrawalForm(...))` from signals `date`, `reasonId`, `notes`,
   `statsVisibility`. Because the template uses `[(ngModel)]`, bind them as `[ngModel]="x()" (ngModelChange)="x.set($event)"`
   (the pattern `student-management.component.ts` uses for `searchTerm`) so `computed` reacts.
6. `submit()`: return if `formError()` or `saving()`. Open `ConfirmDialogComponent` (R6a); on `false` return. Then
   `saving.set(true)`; `POST`; success → toast, `dialogRef.close('withdrawn')`; catch → `outcome =
   withdrawalErrorOutcome(err)`, `notify.error(outcome.message)`, `if (outcome.closeAndReload) dialogRef.close('stale')`;
   `finally saving.set(false)`. `disableClose` is set on the dialog ref while `saving()` so Esc/backdrop cannot close
   mid-request (R7d).

The confirmation `afterClosed()` is awaited with `firstValueFrom(ref.afterClosed())` inside the async `submit()` to
keep one linear flow (a single-emission stream, so `firstValueFrom` is safe).

## Error paths

All mapping lives in `withdrawalErrorOutcome` (R9) so it is testable without Angular:

```
status 404                 -> { 'La matrícula ya no existe o no pertenece a tus cursos.', true }
status 409                 -> { err.error.error ?? 'La matrícula ya está retirada', true }
status 400 | 403 + error   -> { err.error.error, false }
anything else              -> { 'No se pudo retirar al estudiante. Intenta nuevamente.', false }
```

A 401 is handled globally by `errorInterceptor` (logout). Reasons load failure is shown inline (R2c), not as a toast,
because the user can still cancel and nothing was attempted.

## Discarded alternatives

1. **Select for `statsVisibility` with a single `mat-hint` describing the selected option.** Rejected: D2 asks for one
   help line per option, and a select hides the alternatives until opened; for a choice that changes what reports
   show, the three options side by side read better. `MatRadioModule` is part of `@angular/material`, already a
   dependency.
2. **Promote the permission loading into a `PermissionService` in `core/services` now.** Rejected for this part: it
   would also mean refactoring `admin.component.ts` (feature 49) to keep one code path, which is outside this
   feature's surface. The duplicated piece is ~6 lines around the shared pure `resolveResourcePermissions`. Feature 51
   is the third consumer and the natural point to promote it.
3. **Confirmation as a second step inside the withdraw dialog (swap the form for a summary).** Rejected: the app
   already confirms destructive actions with `ConfirmDialogComponent` (Eliminar, delete reason); a second visual
   pattern for the same intent would be inconsistent.
4. **Remove the row locally instead of reloading.** Rejected: the backend is the source of truth for which
   enrollments are hidden and for the stored `rosterNumber`; a reload is one request and guarantees no client-side
   renumbering (P1).
5. **Show the backend's 404 text.** Rejected: it is English ("Enrollment not found") and would be the only English
   message in the UI.
6. **Omit `withdrawalDate` and let the backend default to its today.** Rejected: the user picks the date in the
   dialog; always sending it makes the confirmation text and the stored date match.

## Verification

- `pnpm run build` (Level 1).
- `node --test tests/student_withdraw_action.test.mjs`: imports `withdrawal.util.ts` and `permission.util.ts` for
  R3, R4, R5a, R7a-c, R9a-g as table-driven rows (behavioral); static source assertions for R1 (menu items under
  `withdrawalFlags().canCreate` in both menus, permissions URL, superadmin short-circuit, isolated catch), R2 (URL,
  `isActive` filter, empty/error copy), R4i, R5b, R6 (confirm data), R7d, R8, R9h, P1 (each of the three screens
  binds `rosterNumber` directly, no `$index`-derived number) and P2 (menu items, `deleteStudent` body unchanged).
- Level 3 functional smoke against the running stack (`docker ps` first), one-off Playwright script in
  `progress/student_withdraw_action/smoke.mjs`: as admin, create a disposable student + enrollment in a disposable or
  test course, withdraw it with a non-default `statsVisibility` and notes; confirm the toast, that the row is gone,
  that other rows keep their numbers, and that a second POST via the API returns 409 and maps to the toast; trigger a
  400 (future date via the API is blocked client side, so use a deactivated reason id through a direct POST) and a
  404 path (enrollment id from another course for a teacher); a role without `student-withdrawals` create
  (teacher/inspector by default) sees no "Retirar". Tear down: revert the withdrawal through
  `POST /api/student-withdrawals/:id/revert` and delete the disposable student.
- Level 4: `VISUAL_FEATURE=student_withdraw_action node scripts/visual-smoke.mjs` at 1280 and 375 widths: row menu
  open with "Retirar", the dialog in its default state, the dialog with the notes counter near the limit, the
  no-active-reasons state, and the confirmation.

## Visual direction

The `frontend-design` skill was loaded. This dialog lives inside the existing Cuaderno system of the students screen,
so it introduces no new visual language: it must read as a sibling of the citation and reason dialogs. The one
deliberate choice is the visibility selector as three bordered option rows, because it is the decision with the
widest consequence in the dialog.

- **Palette (existing tokens only):** text `var(--ink)` for the student name and option labels, `var(--ink-soft)` for
  the course line, `var(--muted-strong)` for section labels and help lines, `var(--muted)` for the counter,
  `var(--border)` for option row borders, selected row border `var(--accent)` with background `var(--accent-soft)`.
  Inline error/notice text `#b91c1c`. The "year not started" and "no reasons" notices use the existing
  `.pending-banner` amber treatment from `citation-dialog.component.ts` (`background:#fef9c3; color:#92400e;
  border:1px solid #fde68a; border-radius:10px; padding:10px 14px; font-size:13px`). Menu item icon `person_remove`
  inherits the menu's color (no red: it is not a delete).
- **Type:** inherited Inter body. Dialog title `font-family:'Nunito',sans-serif` (as every dialog). Student name line
  `font-weight:600; font-size:15px`; course + year line `font-size:13px; color:var(--ink-soft)`. Section label
  ("Visibilidad en reportes") uses `.section-label` (`font-size:12px; font-weight:700; color:var(--muted-strong);
  margin-bottom:6px`), sentence case, not uppercase. Option label `font-size:14px; font-weight:600`; help line
  `font-size:12px; line-height:1.4; color:var(--muted-strong)`. Counter `font-size:11px`, right aligned.
- **Layout (all breakpoints; dialog `width: '480px'`, Material caps it to the viewport on mobile):**
  1. Title "Retirar estudiante".
  2. Who: student name, then "<course> · <academicYear>" on the line below. No avatar.
  3. Notice banner (only when R4a or R2b/R2c applies).
  4. Fecha de retiro: `mat-form-field appearance="outline"` full width, datepicker with `[min]`/`[max]`,
     `mat-error` with the R4 message.
  5. Motivo: `mat-select` full width, required, options by name.
  6. Observaciones: `textarea rows="3"`, `maxlength="1000"`, placeholder "Opcional", `mat-hint align="end"` with the
     `N/1000` counter.
  7. Visibilidad en reportes: `mat-radio-group` as a vertical stack, `gap:8px`; each option is a
     `mat-radio-button` inside a row `border:1px solid var(--border); border-radius:10px; padding:10px 12px`, label on
     the first line, help line below, aligned with the label text (not under the radio circle).
  8. Actions `align="end"`: "Cancelar" (`mat-button`), "Retirar" (`mat-flat-button color="warn"`).
- **States:** option row hover `border-color:var(--muted)`; selected row `border-color:var(--accent);
  background:var(--accent-soft)`; keyboard focus keeps Material's radio focus ring (no override). Disabled "Retirar"
  uses Material's disabled style. While saving, the "Retirar" label stays and the button is disabled (no spinner).
- **Motion:** none beyond Material's dialog open/close.
- **Copy (Spanish, sentence case):**
  - Menu item: "Retirar" (icon `person_remove`)
  - Dialog title: "Retirar estudiante"
  - Fields: "Fecha de retiro", "Motivo", "Observaciones" (placeholder "Opcional")
  - Section label: "Visibilidad en reportes"
  - Options:
    - `until_withdrawal` — "Hasta la fecha de retiro" / "Sus faltas y registros hasta la fecha de retiro siguen
      contando en reportes y estadísticas."
    - `until_quarter_start` — "Hasta el inicio del trimestre" / "Solo cuentan sus registros anteriores al
      trimestre en que se retira."
    - `whole_year` — "Ocultar todo el año" / "Ningún registro suyo de este año lectivo aparece en reportes ni
      estadísticas."
  - Notices: "El año lectivo aún no ha comenzado." / "No hay motivos de retiro activos. Un administrador puede
    registrarlos en Administración > Motivos de retiro." / "No se pudieron cargar los motivos de retiro."
  - Field errors: "La fecha de retiro es obligatoria.", "La fecha de retiro no puede ser futura.", "La fecha debe
    estar dentro del año lectivo.", "Las observaciones no pueden superar 1000 caracteres."
  - Buttons: "Cancelar", "Retirar"
  - Confirm: title "Retirar estudiante", message "¿Retirar a <fullName> de <course> con fecha <dd/mm/aaaa>? Dejará
    de aparecer en la nómina y sus registros se mostrarán según la visibilidad elegida.", confirm "Retirar", icon `person_remove`
  - Toasts: "Estudiante retirado"; errors per R9.
