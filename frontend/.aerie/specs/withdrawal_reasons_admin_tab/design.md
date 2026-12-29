# Design — withdrawal_reasons_admin_tab

Conventions: `docs/architecture.md`, `docs/conventions.md` (standalone components, signals, `firstValueFrom`,
dialogs colocated in the feature folder). This feature copies the shape of the "Motivos de citación" tab
(`admin.component.ts` ~L563-616, `openCitationReasonDialog` / `deleteCitationReason` ~L1195-1220) and
`citation-reason-dialog.component.ts`. Only the differences are explained here.

## Backend contract (confirmed in code)

`../backend/src/controllers/withdrawal-reason.controller.ts`, `../backend/src/services/withdrawal-reason.service.ts`:

| Call | Permission | Body | Response |
|---|---|---|---|
| `GET /api/withdrawal-reasons` | `withdrawal-reasons` read, or `student-withdrawals` read/create | — | `WithdrawalReason[]`, non-deleted, ordered by `name` |
| `POST /api/withdrawal-reasons` | `withdrawal-reasons` create | `{ name, description }` | 201 `WithdrawalReason` (`isActive: true`) |
| `PUT /api/withdrawal-reasons/:id` | `withdrawal-reasons` update | `{ name?, description? }` | 200 `WithdrawalReason` |
| `DELETE /api/withdrawal-reasons/:id` | `withdrawal-reasons` delete | — | 204 (sets `deletedAt` and `isActive=false`) |

Errors are `{ error: string }` (read as `err.error.error`): 400 "El nombre del motivo no puede estar vacío",
400 "El nombre no puede superar 150 caracteres", 404 "Motivo de retiro no encontrado", 403 from the permission
middleware. `isActive` is not accepted by POST/PUT. Seeded grant: admin, rector, superadmin get all four flags.

## Files

| File | Change |
|---|---|
| `src/app/core/models/index.ts` | add `WithdrawalReason { id; institutionId; name; description: string \| null; isActive; createdAt; updatedAt; deletedAt: string \| null }` |
| `src/app/shared/utils/permission.util.ts` (new) | `ResourceFlags` + `resolveResourcePermissions(...)` (R4). No Angular imports and a type-only import of `RolePermission`, so `node --test` can import the `.ts` file directly (Node 22.23 strips types by default) |
| `src/app/core/nav-items.ts` | subnav entry after "Motivos de citación" with `moduleKey: 'admin'` (R1d); `MODULE_TREE` admin child and `MODULE_KEYS` entry after `admin:citation-reasons` (R2d) |
| `src/app/features/admin/withdrawal-reason-dialog.component.ts` (new) | dialog (R6) |
| `src/app/features/admin/admin.component.ts` | numeral map renumbered in sidebar order + new eyebrow/title entries (R1a-c), signals, load, tab template, open/delete handlers (R2-R7) |
| `tests/withdrawal_reasons_admin_tab.test.mjs` (new) | static and behavioral checks (all R/P) |
| `scripts/visual-smoke.mjs` | `VISUAL_FEATURE=withdrawal_reasons_admin_tab` capture (T10); refresh the stale numeral comments for Instituciones ("Capítulo VII", ~L483) and the feature-34 tab list ("II/IV/V/VI", ~L542 and ~L579), which only capture the rendered numeral and assert nothing |

Estimated production diff: ~230 lines (dialog ~80, admin template ~70, admin logic ~45, util ~20, nav/models ~15).

## Signatures

```ts
// shared/utils/permission.util.ts
import type { RolePermission } from '../../core/models/index';
export interface ResourceFlags { canCreate: boolean; canUpdate: boolean; canDelete: boolean; }
export const NO_FLAGS: ResourceFlags; // all false
export function resolveResourcePermissions(
  rows: readonly RolePermission[] | null, resource: string, isSuperAdmin: boolean,
): ResourceFlags;

// features/admin/withdrawal-reason-dialog.component.ts
export interface WithdrawalReasonDialogData { mode: 'create' | 'edit'; reason?: WithdrawalReason; }
export class WithdrawalReasonDialogComponent { save(): Promise<void>; }  // closes with boolean

// features/admin/admin.component.ts (new members)
readonly withdrawalReasons = signal<WithdrawalReason[]>([]);
readonly withdrawalReasonFlags = signal<ResourceFlags>(NO_FLAGS);
openWithdrawalReasonDialog(reason?: WithdrawalReason): void;
deleteWithdrawalReason(id: number): void;
```

## Load path

In `loadAll()`, add two entries to the existing `Promise.all`, each with its own `.catch` so neither can reject
the batch (P2):

- `noInstitutionYet ? [] : GET /api/withdrawal-reasons` `.catch(() => [])` (R3f, R3g).
- permissions: superadmin → `null` without a request; otherwise
  `GET /api/roles/permissions/${auth.currentUser()?.roleId}` `.catch(() => null)`; a missing `roleId` → `null`.
  Then `withdrawalReasonFlags.set(resolveResourcePermissions(rows, 'withdrawal-reasons', auth.isSuperAdmin()))`.

Both load for every admin tab, like citation reasons today; no lazy per-tab loading (keeps one load path).

## Template

`@if (activeTab() === 'withdrawal-reasons')` — the same guard as Cursos, Años lectivos, Motivos de citación, etc.
(R2c). Inside, the citation-reasons markup with: no severity column; no Estado column or status badge (R3a);
`@if` around each action per flag (R5); an `@else` empty state when the list is empty (R3e). Reuse the folio
CSS by adding `.withdrawal-reasons-folio` / `.withdrawal-reasons-folio-text` to the existing comma-grouped
selectors (`.courses-folio, .citation-reasons-folio`), not new rule blocks.

## Error paths

- Dialog save: `catch (err) → notify.error(err?.error?.error ?? 'Error al guardar')`, dialog stays open,
  `saving` reset in `finally` (R6g-h).
- Delete: same with `'Error al eliminar'` (R7d).
- A 403 on any write (flags stale after a role change) surfaces through the same `err.error.error` message.
- A 401 is already handled globally by `errorInterceptor` (logout).

## Discarded alternatives

1. **Subnav `moduleKey: 'admin:withdrawal-reasons'` plus a `canAccessModule` body guard (the split's wording).**
   Rejected by the user (S1): it would make this the only admin tab hidden from users who have `admin` but not
   the sub-key, and the API is already protected by the `withdrawal-reasons` role permission.
2. **A new backend endpoint `GET /api/auth/me/permissions`.** Rejected: out of this repo's scope and not
   needed — `GET /api/roles/permissions/:roleId` is readable by every seeded role (`roles` read is TRUE for all
   five roles in `postgres/02_auth_schema.sql`), and superadmin bypasses the middleware anyway.
3. **A shared `PermissionService` in `core/services`.** Rejected for now: no other screen gates on CRUD flags
   yet; features 50/51 can promote the pure util into a service when they need it. Keeping the logic in a pure
   function is also what makes it testable without an Angular test runner.
4. **Appending the new tab as `VIII` and keeping roster VI / institutions VII.** Rejected by the user (S7):
   numerals out of sidebar order read as a mistake; renumbering touches only the map in `admin.component.ts`
   (no test pins the old values).
5. **An Estado column with an Activo/Inactivo badge.** Rejected by the user (S5): every listed row is active
   (the backend hides deleted rows and cannot toggle `isActive`), so the column carries no information.

## Verification

- `pnpm run build` (Level 1).
- `node --test tests/withdrawal_reasons_admin_tab.test.mjs`: imports `permission.util.ts` for R4a-d
  (behavioral, `it.each`-style rows) and asserts source structure for R1, R2c-d, R3-R7 static parts, P1, P2.
- Level 3 functional smoke against the running stack (`docker ps` first), as a one-off Playwright script in
  `progress/withdrawal_reasons_admin_tab/smoke.mjs`: admin creates, edits (including a 151-char name rejected
  client side and a backend 400 forced via a whitespace-only PUT through the API), and deletes a disposable
  reason named `ZZ smoke <timestamp>`; a role without `withdrawal-reasons` create/update/delete (inspector)
  sees no action buttons; a user with the `admin` module but without `admin:withdrawal-reasons` still sees the
  entry and the body; the roster and Instituciones eyebrows read "Capítulo VII" / "Capítulo VIII". Tear down
  any created row.
- Level 4: `VISUAL_FEATURE=withdrawal_reasons_admin_tab node scripts/visual-smoke.mjs` for desktop and mobile
  widths (mocked list with one row with description and one without, plus the empty state).

## Visual direction

Written by hand from the existing Cuaderno admin system (the `frontend-design` skill was loaded, but this tab
must be indistinguishable from its sibling "Motivos de citación", so no new visual language is introduced).

- **Palette:** existing tokens only. Text `var(--ink)` for names, `var(--muted-strong)` for descriptions and the
  edit icon, `#b91c1c` for the delete icon, folio fileteado `var(--ink)` at `.55` + `var(--border)`. No status
  badges. No new colors.
- **Type:** inherited. Name cell `font-weight:500` (table) / `600` (mobile row); description 12px `var(--muted)`
  on mobile; folio text as `.citation-reasons-folio-text` (Nunito 11px/600, count in `<b>` 13px/800).
  Dialog title `font-family:'Nunito',sans-serif`.
- **Layout:**
  - Header row: `display:flex; justify-content:space-between; align-items:flex-end; gap:12px; flex-wrap:wrap;
    margin-bottom:8px` — "Agregar motivo" (`mat-flat-button color="primary"`, icon `add`) left, folio right.
    When `canCreate` is false the folio stays right-aligned (add `margin-left:auto` to the folio wrapper).
  - `md` and up: `.data-table-wrap hidden md:block` table, columns Nombre | Descripción | actions.
  - Below `md`: `.md:hidden` list of `.admin-row` with name, description, and
    `.admin-row-actions` on the right.
  - Empty state: one paragraph, `padding:24px 0; text-align:center; color:var(--muted-strong); font-size:14px`,
    shown at all breakpoints instead of the table and the mobile list.
  - Dialog: `width: '420px'`, fields `appearance="outline"` full width; Descripción `textarea rows="3"`.
- **States:** icon buttons use Material's default hover/focus ripple and focus ring (no overrides); disabled
  primary button in the dialog uses Material's disabled style; no selected state.
- **Motion:** none beyond Material's dialog open/close.
- **Copy (Spanish, sentence case):**
  - Sidebar / chapter title / eyebrow suffix: "Motivos de retiro"; eyebrow prefix "Capítulo VI"
  - Button: "Agregar motivo"
  - Folio: "Registros: N motivo" / "Registros: N motivos"
  - Table headers: "Nombre", "Descripción"
  - Empty state: "No hay motivos de retiro registrados."
  - Dialog titles: "Nuevo motivo de retiro", "Editar motivo de retiro"
  - Fields: "Nombre" (placeholder "Ej: Cambio de domicilio"), "Descripción" (placeholder "Opcional")
  - Dialog buttons: "Cancelar", "Crear" / "Guardar"
  - Toasts: "Motivo de retiro creado", "Motivo de retiro actualizado", "Motivo de retiro eliminado",
    fallbacks "Error al guardar", "Error al eliminar"
  - Confirm: title "Eliminar motivo de retiro", message "¿Eliminar este motivo de retiro? Ya no aparecerá al
    retirar estudiantes.", confirm label default ("Eliminar")
  - Icon: sidebar `person_remove`; aria-labels on icon buttons "Editar motivo" / "Eliminar motivo".
