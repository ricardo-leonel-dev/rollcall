# Design — academic_year_course_delete_superadmin_ui

Backend counterpart: backend commit `6b29bb4` (backend feature 60). Relevant contract:

- `DELETE /api/academic-years/:id` and `DELETE /api/courses/:id` run `requireSuperadmin` first:
  non-superadmin gets `403 { error: "Solo un superadmin puede borrar años lectivos" }` /
  `403 { error: "Solo un superadmin puede borrar cursos" }`.
- With related data they answer `409 { error: "<El año lectivo|El curso> tiene datos relacionados (<kinds>): no se puede borrar" }`,
  where `<kinds>` is a comma-joined subset, in this order, of `matrículas`, `trimestres` (year only;
  a quarter with dates or a description), `asignaciones curso-año`, `asignaciones de usuarios`.
- Success: `204`, and untouched quarters of a year go with it.

Conventions: `docs/architecture.md` / `docs/conventions.md` (standalone components, signals,
`AuthService.isSuperAdmin()` as the role check already used for the Instituciones tab in the same component).

## Files to touch

| File | Change |
|---|---|
| `src/app/features/admin/admin.component.ts` | Wrap the 3 delete buttons (year row ~L516, course table ~L557, course mobile card ~L574) in `@if (auth.isSuperAdmin()) { ... }`; add `aria-label`s; `deleteYear`/`deleteCourse` use the new failure helper. |
| `src/app/shared/utils/delete-conflict.util.ts` | Add `SUPERADMIN_DELETE_REFUSAL_STATUSES` and `superadminDeleteFailureMessage`; rewrite `COURSE_DELETE_CONFIRM_MESSAGE` and `ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE`. |
| `tests/academic_year_course_delete_superadmin_ui.test.mjs` | New test file (node --test, same style as `tests/delete_blocked_when_records.test.mjs`). |
| `tests/delete_blocked_when_records.test.mjs` | Adjust the assertions that pinned the old year/course confirm texts and the `deleteFailureMessage(err)` call in `deleteYear`/`deleteCourse` (they now assert the student only, or move to the new file). |

## New signatures (`delete-conflict.util.ts`)

```ts
/** Statuses whose body message is shown as-is for a superadmin-only delete. */
export const SUPERADMIN_DELETE_REFUSAL_STATUSES: readonly number[] = [403, 409];

/**
 * Message for a failed delete of an academic year or a course: the backend's
 * `error` on 403 or 409, otherwise `fallback`.
 */
export function superadminDeleteFailureMessage(error: unknown, fallback: string = GENERIC_DELETE_ERROR): string;
```

Implementation reuses the private `httpStatusOf` and `backendMessageOf`. `deleteFailureMessage`
is left untouched (P2).

In `admin.component.ts`:

```ts
onDeleteFailure: (err) => this.notify.error(superadminDeleteFailureMessage(err)),
```

for both `deleteYear` and `deleteCourse`; `remove`/`reload`/`notify` stay as today (P1).

## Error paths

| Situation | Result |
|---|---|
| 409 with message | backend message toast, no reload |
| 403 with message (role revoked mid-session, or stale UI) | backend message toast, no reload |
| 409/403 without message, 5xx, network | `Error al eliminar`, no reload |
| 401 | `errorInterceptor` logs out (unchanged); toast `Error al eliminar` |
| delete ok, reload fails | `El borrado se hizo, pero no se pudo recargar la lista` (unchanged) |

## Verification

- `node --test tests/academic_year_course_delete_superadmin_ui.test.mjs` and `tests/delete_blocked_when_records.test.mjs` (R2, R3, P1, P2 by behavior through the util; R1 as a structural guard).
- R1 acceptance: browser smoke T6 against the real backend, users per requirements S8, evidence in
  `progress/academic_year_course_delete_superadmin_ui/smoke.json`. Buttons are located the way a user finds them:
  delete by `aria-label` (`Eliminar año lectivo`, `Eliminar curso`), edit by its `edit` icon, activate and quarters by
  their `title`, and only visible ones count (`hidden md:block` table vs `md:hidden` cards).
- `pnpm run build` (Level 1).

## Discarded alternatives

1. **Hide/disable the button per row when the year/course has related data.** Rejected: the API
   exposes no "has related data" flag, computing it client-side would need enrollments, quarters,
   links and user assignments for every row (several extra requests) and would still race with the
   backend's locked check. The backend 409 is the source of truth (same reasoning as feature 60).
2. **Gate the buttons with `role_permissions` (`courses.canDelete`/`academic_years.canDelete`).**
   Rejected: the backend no longer reads `role_permissions` for these deletes; a role with
   `canDelete` would see a button that always answers 403.
3. **Extend `deleteFailureMessage` to treat 403 like 409 for everyone.** Rejected: it would change
   the toast of the student/enrollment deletes, whose 403 comes from `requirePermission` with a
   different message, outside this request (P2).
4. **Run the R1 smoke against a mocked API (`scripts/visual-smoke.mjs` style, `VISUAL_ROLE=rector`).** Rejected:
   the role would come from a fixture, so the smoke would not prove that a real rector login hides the
   buttons; the backend is available on this host and the seed superadmin can create a disposable rector.

## Visual direction

Written by hand (no new visual element; the change removes existing buttons for some roles and
rewrites copy). No new component, color, layout or motion.

- Palette: unchanged. Delete button keeps `mat-icon-button` with `style="color:#b91c1c"` and icon
  `delete_outline`; edit keeps `color:var(--muted-strong)`.
- Layout: when the delete button is absent, the remaining buttons keep their order and right
  alignment in `.admin-row-actions` and the last table cell; no placeholder/empty slot is reserved.
  Desktop (`md:` and up) table and mobile (`md:hidden`) cards behave the same.
- States: no disabled state; the button is either rendered (superadmin) or absent.
- Accessibility: add `aria-label="Eliminar año lectivo"` to the year delete button and
  `aria-label="Eliminar curso"` to both course delete buttons.
- Motion: none.

### UI copy

- `ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE`:
  `¿Eliminar este año lectivo? Solo se elimina si no tiene matrículas, trimestres con fechas o descripción, cursos asignados ni usuarios asignados. Si tiene alguno, no se podrá eliminar. Esta acción no se puede deshacer.`
- `COURSE_DELETE_CONFIRM_MESSAGE`:
  `¿Eliminar este curso? Solo se elimina si no tiene matrículas, años lectivos asignados ni usuarios asignados. Si tiene alguno, no se podrá eliminar. Esta acción no se puede deshacer.`
- Dialog titles unchanged: `Eliminar año lectivo`, `Eliminar curso`.
- Toasts: the backend message as received (R2), `Error al eliminar`, and
  `El borrado se hizo, pero no se pudo recargar la lista` (all existing constants).
