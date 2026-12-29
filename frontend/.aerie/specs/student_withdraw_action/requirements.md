# Requirements — student_withdraw_action

> Feature 50, part 2 of 4 of the superseded feature 46 `student_withdrawal_ui`. The approved split lives in
> `progress/explore_student_withdrawal_ui_context.md`, section "50 — student_withdraw_action".
> Backend surface (shipped, backend features 22/23): `POST /api/student-withdrawals`, permission resource
> `student-withdrawals`; `GET /api/withdrawal-reasons` (readable with `student-withdrawals` create).
> Out of scope: the reasons catalog admin tab (49, done), the withdrawn-students view, reinstate and changing
> `statsVisibility` afterwards (51), the stats panel (52), the `isEnrolled` model cleanup (47).

## Request (verbatim)

Quiero agregar una forma de eliminar un estudiante y quiero que tenga la forma de retirarlo de la institucion. La idea es que creo que debe de existir un campo extra en el estudiante que me permita marcarlo como retirado. Cuando eso pase toda la informacion relacionada al estudiante debe quedar oculta en los procesos normales (es decir: faltas, justificaciones, citaciones, etc) y esta info se podra consultar dentro de una nueva opcion de estudiantes retirados en donde podre ver toda esta informacion.

Approved split item for this part (from the split, not the user's words): "Per-enrollment 'Retirar' row action
(`student-withdrawals` create permission), dialog with date (default today, not in the future, inside the academic
year), reason (active catalog entries, required), notes (optional, max 1000) and `statsVisibility` selector (default
`until_withdrawal`, in the dialog — D2), confirmation, then `POST /api/student-withdrawals`, error mapping (400 / 404 /
409), on success toast + roster reload, other rows keep their stored `rosterNumber` (gaps, no renumbering)."

## Assumptions

- S1: The withdrawal is per enrollment (the backend withdraws an `enrollmentId`, not a student), so "Retirar" is a
  row action on each roster row, next to Ver / Editar / Eliminar. The existing "Eliminar" action stays as it is
  (the request says "eliminar un estudiante ... la forma de retirarlo"; removing hard delete is not in this part).
- S2: The current user's flags come from `GET /api/roles/permissions/:roleId` resolved with the existing
  `resolveResourcePermissions(rows, 'student-withdrawals', isSuperAdmin)` from feature 49; superadmin gets the action
  without a request; a failed request or a missing row hides it. Loaded inline in `StudentManagementComponent`,
  like `admin.component.ts` does (no new shared service in this part; see design.md, discarded alternative 2).
- S3: "Today" is the browser's local date (`dateToDateString(new Date())`). The backend checks against its own local
  time zone; a mismatch near midnight surfaces as its 400 "La fecha de retiro no puede ser futura" (R9).
- S4: The academic-year bounds come from the `AcademicYear` in `AcademicYearContextService.years()` whose `id` is the
  row's `academicYearId`. A missing year or a `null` start/end date means no bound on that side (the backend applies
  the same rule).
- S5: The default date is today, clamped to the year's end date when the year has already ended (today is outside
  the year, so the literal "default today" would be invalid). If the year has not started yet, no date is valid: the
  dialog says so and "Retirar" stays disabled.
- S6: Reasons are loaded when the dialog opens (not on page load), and only `isActive` rows are offered, in the order
  the backend returns them (by name).
- S7: The confirmation is a `ConfirmDialogComponent` opened on top of the withdraw dialog when the user presses
  "Retirar"; cancelling it returns to the filled dialog. The confirmation copy does not promise that the withdrawal
  can be reverted, because the reinstate action ships in feature 51.
- S8: The `statsVisibility` selector is a radio group with three options, each with one help line (D2 says "one line
  of help per option"); the labels and help lines in design.md "Visual direction" describe the backend rule
  (`visibleRecordSql` in `../backend/src/services/enrollment-withdrawal.ts`).
- S9: The backend's 404 message is English ("Enrollment not found"), so the frontend shows its own Spanish text for
  404. 400, 403 and 409 show the backend's `error` text (already Spanish). 404 and 409 mean the row is stale: the
  dialog closes and the roster reloads. Every other error keeps the dialog open with the user's input.
- S10: The request always sends all five fields; blank notes are sent as `null` (the backend stores blank as
  `null` either way).
- S11: UI copy is Spanish, matching the students screen. The toast on success reads "Estudiante retirado".

---

## R1 — "Retirar" action gated by the `student-withdrawals` create permission

The system SHALL show a "Retirar" item in each roster row's options menu (desktop table and mobile card) only when
the current user has `canCreate` on resource `student-withdrawals`.

| Case | Input | Expected |
|---|---|---|
| a | non-superadmin, rows include `student-withdrawals` with `canCreate: true` | "Retirar" item in both the desktop and the mobile menu of every row |
| b | non-superadmin, row has `canCreate: false`, or no `student-withdrawals` row | no "Retirar" item in either menu |
| c | `GET /api/roles/permissions/:roleId` fails (any status) | no "Retirar" item; the roster still loads |
| d | superadmin | "Retirar" item shown; no permissions request is made |
| e | non-superadmin load | flags requested from `GET /api/roles/permissions/<currentUser.roleId>` once, in `ngOnInit` |

## R2 — Reason options from the withdrawal-reasons catalog

WHEN the withdraw dialog opens, the system SHALL request `GET /api/withdrawal-reasons` and offer the active reasons
as the options of a required "Motivo" select.

| Case | Input | Expected |
|---|---|---|
| a | rows returned, some with `isActive: false` | only `isActive: true` rows are options, in the returned order, showing `name` |
| b | no active rows | the select is replaced by the message "No hay motivos de retiro activos. Un administrador puede registrarlos en Administración > Motivos de retiro."; "Retirar" disabled |
| c | the request fails (any status) | the message "No se pudieron cargar los motivos de retiro."; "Retirar" disabled; no toast |
| d | while the request is in flight | "Retirar" disabled |

## R3 — Withdrawal date default and picker bounds

WHEN the withdraw dialog opens, the system SHALL preset the date and limit the date picker with
`withdrawalDateBounds(today, year)`, a pure function returning `{ min: string | null; max: string; defaultDate: string | null }`.

| Case | today | year `startDate` / `endDate` | Expected `{ min, max, defaultDate }` |
|---|---|---|---|
| a | `2026-11-18` | `2026-09-01` / `2027-07-15` | `{ min: '2026-09-01', max: '2026-11-18', defaultDate: '2026-11-18' }` |
| b | `2027-08-01` | `2026-09-01` / `2027-07-15` | `{ min: '2026-09-01', max: '2027-07-15', defaultDate: '2027-07-15' }` |
| c | `2026-08-01` | `2026-09-01` / `2027-07-15` | `{ min: '2026-09-01', max: '2026-08-01', defaultDate: null }` (no valid date; R4 case a) |
| d | `2026-11-18` | year not found, or both `null` | `{ min: null, max: '2026-11-18', defaultDate: '2026-11-18' }` |
| e | `2026-11-18` | `null` / `2026-10-31` | `{ min: null, max: '2026-10-31', defaultDate: '2026-10-31' }` |
| f | any | — | the picker input binds `[min]` and `[max]` to these bounds |

## R4 — Form validation

The system SHALL validate the form with `validateWithdrawalForm(form, bounds, today)`, a pure function that returns
the first error code (checked in the table's order) or `null`, and SHALL keep "Retirar" disabled while it returns a code or a request is in flight.

| Case | Input | Expected code | Message under the field |
|---|---|---|---|
| a | `bounds.min` later than `bounds.max` (year not started; R3c) | `year_not_started` | "El año lectivo aún no ha comenzado." shown at the top of the dialog, instead of the date field error |
| b | no date | `date_required` | "La fecha de retiro es obligatoria." |
| c | date after `max` and after today | `date_future` | "La fecha de retiro no puede ser futura." |
| d | date after `max`, not after today (year ended) | `date_after_year` | "La fecha debe estar dentro del año lectivo." |
| e | date before `min` | `date_before_year` | "La fecha debe estar dentro del año lectivo." |
| f | no reason selected | `reason_required` | — (the button stays disabled) |
| g | `notes.trim()` longer than 1000 | `notes_too_long` | "Las observaciones no pueden superar 1000 caracteres." |
| h | valid date, reason, notes ≤ 1000 after trim | `null` | — ; "Retirar" enabled |
| i | notes textarea | — | `maxlength="1000"` and a live `N/1000` counter under the field |

## R5 — Stats visibility selector

The dialog SHALL show a "Visibilidad en reportes" radio group with the three backend values, preselected to
`until_withdrawal`, each option with its label and one help line (`STATS_VISIBILITY_OPTIONS`).

| Case | Input | Expected |
|---|---|---|
| a | `STATS_VISIBILITY_OPTIONS` | exactly `until_withdrawal`, `until_quarter_start`, `whole_year`, in that order, each with the label and help copy of design.md "Visual direction" |
| b | dialog opens | `until_withdrawal` selected |
| c | user picks another option | that value is sent in the request (R7) |

## R6 — Confirmation before withdrawing

WHEN the user presses "Retirar" on a valid form, the system SHALL ask for confirmation before any request.

| Case | Input | Expected |
|---|---|---|
| a | press "Retirar" | `ConfirmDialogComponent` with title "Retirar estudiante", message "¿Retirar a <fullName> de <course> con fecha <dd/mm/aaaa>? Dejará de aparecer en la nómina y sus registros se mostrarán según la visibilidad elegida.", `confirmLabel: 'Retirar'`, `icon: 'person_remove'` |
| b | cancel the confirmation | no request; the withdraw dialog stays open with every field as it was |
| c | confirm | the request of R7 is sent |

## R7 — Withdraw request

WHEN the user confirms, the system SHALL send `POST /api/student-withdrawals` with the body built by
`buildWithdrawalPayload(enrollmentId, form)`.

| Case | Form | Expected body |
|---|---|---|
| a | date `2026-11-10`, reason `3`, notes `'  Se mudó  '`, `whole_year` | `{ enrollmentId, withdrawalDate: '2026-11-10', reasonId: 3, notes: 'Se mudó', statsVisibility: 'whole_year' }` |
| b | notes blank or whitespace only | same shape with `notes: null` |
| c | `enrollmentId` and `reasonId` | sent as numbers, not strings |
| d | while the request is in flight | "Retirar" and "Cancelar" disabled; a second click sends nothing |

## R8 — Success

WHEN the backend answers 201, the system SHALL toast "Estudiante retirado", close the dialog with a truthy result
and reload the roster with the current course/year filters.

| Case | Input | Expected |
|---|---|---|
| a | 201 | `NotificationService.success('Estudiante retirado')`; dialog closes; `load()` runs once |
| b | after the reload | the withdrawn row is gone (the backend hides it); no client-side removal or renumbering |

## R9 — Error mapping

IF the request fails THEN the system SHALL show the outcome of `withdrawalErrorOutcome(err)`, a pure function
returning `{ message: string; closeAndReload: boolean }`.

| Case | Response | Expected message | `closeAndReload` |
|---|---|---|---|
| a | 400 with `error` (e.g. "La fecha de retiro debe estar dentro del año lectivo", "Motivo de retiro inválido", "Las observaciones no pueden superar 1000 caracteres") | that exact text | `false` (dialog stays open, input kept) |
| b | 403 with `error` | that exact text | `false` |
| c | 404 (any body) | "La matrícula ya no existe o no pertenece a tus cursos." | `true` |
| d | 409 with `error` | that exact text ("La matrícula ya está retirada") | `true` |
| e | 409 without `error` | "La matrícula ya está retirada" | `true` |
| f | any other status (0, 500, ...) | "No se pudo retirar al estudiante. Intenta nuevamente." | `false` |
| g | 400/403 without `error` | same fallback as f | `false` |
| h | any case | shown through `NotificationService.error`; when `closeAndReload` is true the dialog closes and the roster reloads, with no success toast |

## P1 — Roster numbers stay as stored

`StudentManagementComponent`, `StudentHistoryComponent` and `AbsencesComponent` keep rendering `rosterNumber` exactly
as the backend returns it: numeric values with gaps are shown as is (e.g. 1, 2, 4), `null` renders empty without an
error, and no screen computes a number from the row index (test only).

## P2 — Existing row actions unchanged

The Ver, Editar and Eliminar menu items (desktop and mobile), the row click that opens the detail dialog, and
`deleteStudent` (confirm copy, `DELETE /api/students/:studentId`, toast "Eliminado", reload) keep their current
behavior (test only).
