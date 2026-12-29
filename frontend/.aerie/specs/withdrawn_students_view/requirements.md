# Requirements — withdrawn_students_view

> Feature 51, part 3 of 4 of the superseded feature 46 `student_withdrawal_ui`. The approved split and decisions
> live in `progress/explore_student_withdrawal_ui_context.md`, section "51 — withdrawn_students_view", D1 and D2.
> Backend surface (shipped, backend features 22/23): `GET /api/student-withdrawals`,
> `GET /api/student-withdrawals/students/:studentId/history`, `POST /api/student-withdrawals/:id/revert`,
> `PATCH /api/student-withdrawals/:id`, permission resource `student-withdrawals` (flags split by backend #35 R4:
> `update` = PATCH, `delete` = revert; revert is limited to the active academic year by backend #35 R3);
> `GET /api/student-history/:enrollmentId/{summary,timeline}` stays readable for withdrawn enrollments (backend #23 P2);
> backend #35 (commits cd8d3d1, 307ec76) adds `citations` to the summary and `citation` events to the timeline, and
> defaults new withdrawals to `stats_visibility = 'whole_year'` (migration 33).
> Out of scope: the stats panel (52), Excel export changes, a citations section in the history dialog. The withdraw
> action itself (50, done) only gets its default visibility changed here (R11), at the user's request.

## Request (verbatim)

Quiero agregar una forma de eliminar un estudiante y quiero que tenga la forma de retirarlo de la institucion. La idea es que creo que debe de existir un campo extra en el estudiante que me permita marcarlo como retirado. Cuando eso pase toda la informacion relacionada al estudiante debe quedar oculta en los procesos normales (es decir: faltas, justificaciones, citaciones, etc) y esta info se podra consultar dentro de una nueva opcion de estudiantes retirados en donde podre ver toda esta informacion.

Approved split item for this part (from the split, not the user's words): "Route plus subnav entry 'Retirados' under
Estudiantes, guarded by `moduleGuard` (D1). List `GET /api/student-withdrawals?status=active|reverted|all&academic_year_id&course_id&reason_id&date_from&date_to`
(default `status=active`, year from `AcademicYearContextService`). History: the existing `StudentHistoryDialogComponent`
by `enrollmentId`, plus `GET /api/student-withdrawals/students/:studentId/history`. Reinstate with confirmation
(update permission; 409 'El retiro ya fue revertido'). Change visibility: `PATCH` (update permission; disabled on
reverted rows). Empty and error states."

## Assumptions

- S1: The route is `/students/withdrawn`, guarded by `moduleGuard` with module `students` (D1). The subnav entry
  "Retirados" (icon `person_off`) goes after "Historial". Users with the `students` module but without
  `student-withdrawals` read see the page and get the backend 403 as the error state (R5c); the entry is not hidden
  per permission, like every other subnav entry.
- S2: "Cambiar visibilidad" is gated by `canUpdate` and "Reincorporar" by `canDelete` on `student-withdrawals`,
  independently, matching backend #35 R4 (PATCH = update, revert = delete). This supersedes the split item's
  "update permission" for reinstate. Both flags are resolved exactly as feature 50 does
  (`GET /api/roles/permissions/:roleId` + `resolveResourcePermissions`; superadmin without request; a
  failed request hides the actions). "Ver historial" and "Ver retiros" need only the read the list already proved.
- S3: The year filter is the global `AcademicYearContextService.selected()`, with no year control on the page; when it
  changes the list reloads. With no selected year the request omits `academic_year_id` (all years).
- S4: Filters apply on change (no "Aplicar" button), like the students screen. Course options come from
  `GET /api/courses`; reason options from `GET /api/withdrawal-reasons`, **including inactive reasons** (an old
  withdrawal can use a reason deactivated later). If the reasons request fails, the reason filter is hidden and the
  list still loads. An inverted date range (`Desde` after `Hasta`) is sent as is; the backend returns no rows.
- S5: A name / cédula search box filters the loaded rows client side, like the other student screens.
- S6: The academic history reuses `StudentHistoryDialogComponent`. Its only content changes are the ones R10 forces:
  the "Histórica" tab (`app-timeline`) renders `citation` events. The dialog does **not** get a citations summary
  section or tab for `summary.citations` (out of scope; the model type is corrected so it matches the backend, but
  nothing reads it yet). Because the normal absences and justifications screens hide a withdrawn enrollment's
  records, the dialog gets a `readOnly` flag that turns off the summary items' navigation when opened from this view.
  The Historial page keeps navigating (P1).
- S7: "Ver retiros" opens a new dialog with every withdrawal of the student (all years, active and reverted, newest
  first) from `GET /api/student-withdrawals/students/:studentId/history`; this is where `notes` are shown.
- S8: Backend 404/409 messages on revert/PATCH are Spanish ("Retiro no encontrado", "El retiro ya fue revertido", and
  on revert also "Solo se puede reincorporar en el año lectivo actual", backend #35 R3), so they are shown as is; every
  404/409 reloads the list (harmless for the year-limit 409, where the row stays). "Reincorporar" is not hidden on rows
  of a non-active year: the frontend does not pre-check the year and relies on the backend 409. 400/403 show the backend text and keep the
  dialog open. Anything else shows a generic Spanish message.
- S9: Changing visibility reuses `STATS_VISIBILITY_OPTIONS` (labels and help lines) from feature 50.
- S10: UI copy is Spanish, sentence case; dates shown `dd/mm/aaaa` with `formatWithdrawalDate`.
- S11: The citation timeline node uses icon `campaign` (the icon the Citaciones nav entries already use) and the sky
  family (`bg-sky-50 text-sky-700 border-sky-200`), a hue none of the four existing entries uses, with rotate
  `1.5deg`. The request says only "citaciones" must be consultable; it does not name a style. Title and description
  come from the backend as is (the frontend adds no copy). Unknown future event types are not handled with a
  fallback (design.md, discarded alternative 5).
- S12: The withdraw dialog of feature 50 preselects "Ocultar todo el año" (`whole_year`) to match the backend default
  (backend #35, migration 33). The order of `STATS_VISIBILITY_OPTIONS` and their labels/help stay as they are, so the
  preselected option is the third one. The user asked to cover this in this feature, not in a new one.

---

## R1 — "Retirados" route and subnav entry

The system SHALL serve the withdrawn-students view at `/students/withdrawn` and list it in the Estudiantes subnav.

| Case | Input | Expected |
|---|---|---|
| a | route table | `students/withdrawn` lazy-loads `WithdrawnStudentsComponent` with `canActivate: [moduleGuard]`, `data: { module: 'students' }` |
| b | Estudiantes section of `SECTIONS` | third entry `{ route: '/students/withdrawn', icon: 'person_off', label: 'Retirados', moduleKey: 'students' }`, after "Historial" |
| c | page header | `app-chapter-header` with `icon="person_off"`, `eyebrowPrefix="Estudiantes"`, `eyebrowSuffix="Registro de retiros"`, and a separate `<h1 class="page-title">Estudiantes retirados</h1>` |

## R2 — Action flags from the `student-withdrawals` update and delete permissions

The system SHALL show "Cambiar visibilidad" only when the current user has `canUpdate`, and "Reincorporar" only when
the user has `canDelete`, on resource `student-withdrawals`, each independently of the other, and both only on active
rows (`revertedAt === null`).

| Case | Input | Expected |
|---|---|---|
| a | non-superadmin, `canUpdate: true` and `canDelete: true`, active row | both items in the row menu (desktop and mobile) |
| b | `canUpdate: true`, `canDelete: false`, active row | only "Cambiar visibilidad" |
| c | `canUpdate: false`, `canDelete: true`, active row | only "Reincorporar" |
| d | `canUpdate: false` and `canDelete: false`, or no `student-withdrawals` row | neither item, on any row |
| e | permissions request fails | neither item; the list still loads |
| f | superadmin | both items on active rows; no permissions request |
| g | reverted row, any flags | neither item; "Ver historial" and "Ver retiros" stay |

## R3 — List query built from the filters

WHEN the view loads or any filter changes, the system SHALL request `GET /api/student-withdrawals` with the query
built from the current filters, omitting every empty one.

| Case | Input | Expected query |
|---|---|---|
| a | first load, selected year 7, no other filter | `status=active&academic_year_id=7` |
| b | status "Reincorporados" / "Todos" | `status=reverted` / `status=all` |
| c | course 3, reason 5 | adds `course_id=3&reason_id=5` |
| d | Desde 2026-03-01, Hasta 2026-06-30 | adds `date_from=2026-03-01&date_to=2026-06-30` |
| e | no selected year | no `academic_year_id` |
| f | selected year changes in the topbar | list reloads with the new `academic_year_id` |
| g | a response arrives after a newer request was sent | the older response is discarded |

## R4 — Row content

The system SHALL show, for each withdrawal, the fields below in the desktop table and in the mobile card.

| Case | Field | Expected |
|---|---|---|
| a | student | `studentName`, with `idNumber` under it when not null |
| b | course / year | `courseName` and `academicYear` |
| c | withdrawal date | `withdrawalDate` as `dd/mm/aaaa` |
| d | reason | `reason.name` |
| e | visibility | label from `STATS_VISIBILITY_OPTIONS` for `statsVisibility` |
| f | withdrawn by | `withdrawnBy.fullName`, or "—" when `withdrawnBy` or its `fullName` is null |
| g | status, active row | badge "Retirado" |
| h | status, reverted row | badge "Reincorporado" and "el dd/mm/aaaa" from `revertedAt` (local date) plus `revertedBy.fullName` when present |

## R5 — Loading, empty, search and error states

The system SHALL show exactly one state for the list area.

| Case | Input | Expected |
|---|---|---|
| a | request in flight | spinner with "Cargando retiros..." |
| b | 200 with `[]` | empty state "Sin retiros" / "No hay estudiantes retirados con estos filtros" |
| c | request fails | error state with the backend `error` text for 400/403, otherwise "No se pudieron cargar los retiros."; a "Reintentar" button repeats the same request |
| d | search text matches no loaded row | "Sin resultados" / `Ningún estudiante coincide con "<texto>"` |
| e | search text | rows whose `studentName` or `idNumber` contains it, case-insensitive |
| f | rows shown | counter chip "1 retiro" / "N retiros" from the filtered rows |

## R6 — Academic history of the withdrawn enrollment

WHEN the user picks "Ver historial" (or clicks the row), the system SHALL open `StudentHistoryDialogComponent` for the
row's `enrollmentId` in read-only mode.

| Case | Input | Expected |
|---|---|---|
| a | open | dialog data `enrollment` carries `enrollmentId`, `fullName` = `studentName`, `course` = `courseName`, `academicYear`, `idNumber`, `courseId`; `dateFrom`/`dateTo` null; `readOnly: true` |
| b | read-only dialog, click an absence/tardy/justification summary item | no navigation |
| c | dialog requests | `/api/student-history/<enrollmentId>/summary` and `/timeline` (unchanged URLs) |

## R7 — Withdrawal record of the student

WHEN the user picks "Ver retiros", the system SHALL open a dialog that requests
`GET /api/student-withdrawals/students/<studentId>/history` and lists every returned withdrawal in the returned order.

| Case | Input | Expected |
|---|---|---|
| a | items returned | per item: withdrawal date, course · year, reason, visibility label, notes (when not null), withdrawn by, and status as in R4 g/h |
| b | request in flight | spinner |
| c | request fails (any status; the backend 404 text is English) | "No se pudo cargar el registro de retiros." and no list |
| d | close | the view does not reload |
| e | 200 with `[]` | "Sin retiros registrados" |

## R8 — Reinstate

WHEN the user confirms "Reincorporar" on an active row, the system SHALL `POST /api/student-withdrawals/<id>/revert`
and reload the list.

| Case | Input | Expected |
|---|---|---|
| a | menu pick | confirm dialog: title "Reincorporar estudiante", message names the student and course, confirm "Reincorporar", icon `person_add`, severity `primary` |
| b | cancel | no request |
| c | 200 | toast "Estudiante reincorporado"; list reloads (with the default status filter the row leaves the list) |
| d | 409 / 404 | error toast with the backend text ("El retiro ya fue revertido" / "Solo se puede reincorporar en el año lectivo actual" / "Retiro no encontrado"); list reloads |
| e | 403 | error toast with the backend text; no reload |
| f | other failure | "No se pudo reincorporar al estudiante. Intenta nuevamente."; no reload |
| g | while the request is in flight | the row's actions are disabled (no second request) |

## R9 — Change visibility

WHEN the user picks "Cambiar visibilidad" on an active row, the system SHALL open a dialog with the three
`STATS_VISIBILITY_OPTIONS`, preselected to the row's `statsVisibility`, and on "Guardar" `PATCH
/api/student-withdrawals/<id>` with `{ statsVisibility }`.

| Case | Input | Expected |
|---|---|---|
| a | open | radio group with the three options (label + help), current value selected; dialog shows student and course |
| b | selection equals the current value | "Guardar" disabled |
| c | 200 | toast "Visibilidad actualizada"; dialog closes; list reloads |
| d | 409 / 404 | error toast with the backend text; dialog closes; list reloads |
| e | 400 / 403 | error toast with the backend text; dialog stays open with the selection |
| f | other failure | "No se pudo actualizar la visibilidad. Intenta nuevamente."; dialog stays open |
| g | while saving | "Guardar" disabled and the dialog cannot be closed by backdrop/Escape |

## R10 — Citation events in the academic history timeline

The system SHALL render timeline events of `type: 'citation'` in the "Histórica" tab of `StudentHistoryDialogComponent`
(from both Retirados and Historial) without errors, and type the history payload as the backend returns it.

| Case | Input | Expected |
|---|---|---|
| a | `TYPE_META` in `timeline.component.ts` | has a `citation` entry `{ icon: 'campaign', classes: 'bg-sky-50 text-sky-700 border-sky-200', rotate: '1.5deg' }` |
| b | `TimelineEvent['type']` in `core/models/index.ts` | `'enrollment' \| 'absence' \| 'tardy' \| 'justification' \| 'citation'` |
| c | `StudentHistorySummary.citations` | `{ total: number; items: StudentCitationSummaryItem[] }`, with `StudentCitationSummaryItem = { id: number; date: string; time: string; status: 'pending' \| 'closed'; reasons: string[]; createdAt: string }`; no `'not_implemented'` left in the models |
| d | timeline response with a `citation` event (title "Citación", description "Citación al representante el ... a las 10:30. Motivos: ..."), dialog opened from Retirados | "Histórica" tab shows the event's date, title, description and audit line; the other events still render; no console error |
| e | same response, dialog opened from `/students/history` | same as d |

## R11 — Withdraw dialog preselects "Ocultar todo el año"

WHEN the withdraw dialog of feature 50 (`StudentWithdrawDialogComponent`) opens, the system SHALL preselect
`statsVisibility = 'whole_year'`.

| Case | Input | Expected |
|---|---|---|
| a | dialog opens | the "Ocultar todo el año" row is the selected radio |
| b | user confirms without touching the visibility | the `POST /api/student-withdrawals` body has `statsVisibility: 'whole_year'` |
| c | user picks another option | that value is sent (unchanged behavior) |

## P1 — Historial page keeps its navigation

Opening the history dialog from `/students/history` still passes the full `Enrollment` and the applied date range,
and clicking a summary item still navigates to `/absences` / `/justifications` with the same query params (existing
behavior, test only).

## P2 — Existing Estudiantes subnav entries

"Administración de estudiantes" (`/students/manage`) and "Historial" (`/students/history`) keep their route, icon,
label, module key and order (existing behavior, test only).

## P3 — Existing timeline event styles

The `enrollment`, `absence`, `tardy` and `justification` entries of `TYPE_META` keep their icon, classes and rotate
exactly as they are (existing behavior, test only).
