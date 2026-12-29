# Design — Withdrawal reasons catalog

Conventions: layers, thrown-error shape and soft-delete rules from `docs/architecture.md`; naming and
file shape from `docs/conventions.md`. This document only records the choices made inside them.
Closest precedent: `specs/citation_reasons_management/` (CRUD) and
`specs/citation_reasons_read_access_follows_citation_permission/` (OR-permission on `GET`). The old
`specs/student_withdrawal/` spec had no reasons catalog (it stored a free-text reason on `students`),
so nothing from it is reused except the migration header style.

## Files to touch

### New
- `../postgres/26_withdrawal_reasons.sql` — table, partial unique index, default seed, permission seed (R1, R2, R8d–f).
- `src/entities/WithdrawalReason.ts` — entity (R1).
- `src/services/withdrawal-reason.service.ts` — `DEFAULT_WITHDRAWAL_REASONS`, `seedDefaults`, `findAll`, `create`, `update`, `remove` (R3–R7).
- `src/controllers/withdrawal-reason.controller.ts` — router (R4–R9).
- `tests/withdrawal-reasons.test.ts` — integration tests for R1–R10.

### Edited
- `src/data-source.ts` — import and register `WithdrawalReason` in `entities` (next to `CitationReason`).
- `src/routes/index.ts` — `import withdrawalReasonRouter from '../controllers/withdrawal-reason.controller';` and `router.use('/withdrawal-reasons', withdrawalReasonRouter);` after `/citations`.
- `src/services/institution.service.ts` — `create` saves the institution and calls `seedDefaults` inside one transaction (R3).
- `src/services/user.service.ts` — add `'admin:withdrawal-reasons'` to `MODULE_KEYS`, right after the `admin:*` entries (after `'admin:roster'`) (R10). The permission resource name stays `withdrawal-reasons`.
- `tests/run.sh` — add the new test file to both the `tsc` list and the `node --test` list.

No other service, controller or migration changes. Nothing references `withdrawal_reasons` yet; #22
adds `student_withdrawals.withdrawal_reason_id`.

## Migration — `postgres/26_withdrawal_reasons.sql`

Latest file on disk is `25_citation_template_hora.sql`. **At implementation time re-check
`ls ../postgres/`; if `26_*` was taken in the meantime, use the next free number and update every
reference in this spec and in the test.** Single file, starts with `SET search_path TO attendance,
public;` like 21–25, unqualified names, so no `_supabase` variant is needed.

```sql
-- ================================================================
-- Migración 26 — Catálogo de motivos de retiro por institución
-- ================================================================
SET search_path TO attendance, public;

CREATE TABLE IF NOT EXISTS withdrawal_reasons (
    id              SERIAL PRIMARY KEY,
    institution_id  INTEGER NOT NULL REFERENCES institutions(id),
    name            VARCHAR(150) NOT NULL,
    description     TEXT,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    deleted_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_withdrawal_reasons_institution
    ON withdrawal_reasons(institution_id);

-- Unique per institution, case-insensitive, only among non-deleted rows:
-- a deleted name can be created again, and "Otro"/"otro" cannot coexist.
CREATE UNIQUE INDEX IF NOT EXISTS uq_withdrawal_reasons_institution_name
    ON withdrawal_reasons(institution_id, lower(name))
    WHERE deleted_at IS NULL;

-- Keep this list identical to DEFAULT_WITHDRAWAL_REASONS in
-- src/services/withdrawal-reason.service.ts (a test compares them).
INSERT INTO withdrawal_reasons (institution_id, name)
SELECT i.id, d.name
FROM institutions i
CROSS JOIN (VALUES
    ('Cambio de domicilio'),
    ('Cambio de institución educativa'),
    ('Situación económica'),
    ('Problemas de salud'),
    ('Viaje o migración'),
    ('Bajo rendimiento académico'),
    ('Motivos disciplinarios'),
    ('Otro')
) AS d(name)
WHERE NOT EXISTS (
    SELECT 1 FROM withdrawal_reasons w
    WHERE w.institution_id = i.id
      AND lower(w.name) = lower(d.name)
);

INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
SELECT id, 'withdrawal-reasons', TRUE, TRUE, TRUE, TRUE
FROM roles
WHERE name IN ('admin', 'rector', 'superadmin')
ON CONFLICT (role_id, resource) DO NOTHING;
```

The seed's `NOT EXISTS` deliberately ignores `deleted_at`: a default an institution deleted is not
recreated on a re-run (R2c), and a custom spelling of a default is not duplicated (R2d). Every row of
`institutions` is seeded, including inactive ones (the table has no `deleted_at`).

## Entity — `src/entities/WithdrawalReason.ts`

Same shape as `CitationReason.ts` without `severity`, and **without** an `@Unique` decorator (the
partial expression index cannot be expressed there; `synchronize` is false, so the DB index is the
source of truth):

```ts
@Entity('withdrawal_reasons')
export class WithdrawalReason {
  @PrimaryGeneratedColumn() id!: number;
  @Column({ name: 'institution_id', type: 'integer' }) institutionId!: number;
  @Column({ type: 'varchar' }) name!: string;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ name: 'is_active', default: true }) isActive!: boolean;
  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true }) deletedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt!: Date;
}
```

(One decorator per line in the real file, matching `CitationReason.ts`.)

## Service — `src/services/withdrawal-reason.service.ts`

Copy of `citation-reason.service.ts` minus severity, plus the seed helper:

```ts
import { EntityManager, IsNull } from 'typeorm';

export const DEFAULT_WITHDRAWAL_REASONS = [
  'Cambio de domicilio',
  'Cambio de institución educativa',
  'Situación económica',
  'Problemas de salud',
  'Viaje o migración',
  'Bajo rendimiento académico',
  'Motivos disciplinarios',
  'Otro',
] as const;

const MAX_NAME_LENGTH = 150;

function assertValidName(name: unknown): string;            // 400 'El nombre del motivo no puede estar vacío' / 'El nombre no puede superar 150 caracteres'
function normalizeDescription(d: unknown): string | null;   // typeof d === 'string' && d.trim() ? d.trim() : null
async function findOwned(institutionId: number, id: number): Promise<WithdrawalReason>; // 404 'Motivo de retiro no encontrado'

export async function seedDefaults(manager: EntityManager, institutionId: number): Promise<void>;
export async function findAll(institutionId: number, _courseIds: number[] | null): Promise<WithdrawalReason[]>;
export async function create(institutionId: number, _courseIds: number[] | null, data: { name?: unknown; description?: unknown }): Promise<WithdrawalReason>;
export async function update(institutionId: number, _courseIds: number[] | null, id: number, data: { name?: unknown; description?: unknown }): Promise<WithdrawalReason>;
export async function remove(institutionId: number, _courseIds: number[] | null, id: number): Promise<void>;
```

- `seedDefaults` inserts one row per `DEFAULT_WITHDRAWAL_REASONS` entry with
  `manager.getRepository(WithdrawalReason).save([...])`. It is only called for a brand-new
  institution, so it does not need the migration's `NOT EXISTS` guard.
- `findAll`: `where { institutionId, deletedAt: IsNull() }`, `order { name: 'ASC' }`.
- `create` / `update`: validate, then `save`. Duplicates are **not** pre-checked: the partial unique
  index raises `duplicate key value violates unique constraint "uq_withdrawal_reasons_institution_name"`,
  which `errorMiddleware` already maps to 409 `Registro duplicado` (R5e, R6d). In `update`, only keys
  that are `!== undefined` in the body are applied.
- `remove`: `findOwned`, then `update({ id }, { deletedAt: new Date(), isActive: false })`.
- `PUT`/`DELETE` with a non-numeric `:id` → `+req.params.id` is `NaN`, `findOne` matches nothing → 404
  (same as citation reasons).

## Institution create — `src/services/institution.service.ts`

```ts
export async function create(data: {...}) {
  assertValidColors(data);                       // unchanged, still before any write (R3c)
  return AppDataSource.transaction(async (manager) => {
    const inst = manager.getRepository(Institution).create({ ...same fields as today... });
    const saved = await manager.getRepository(Institution).save(inst);
    await seedDefaults(manager, saved.id);
    return saved;                                // same response shape as before (R3a)
  });
}
```

`withdrawal-reason.service.ts` imports nothing from `institution.service.ts`, so there is no cycle.

## Controller — `src/controllers/withdrawal-reason.controller.ts`

Mirror of `citation-reason.controller.ts`:

```ts
const router = Router();
const R = 'withdrawal-reasons';

router.use(requireInstitution);

router.get('/',       requireAnyPermission([{ resource: R, action: 'read' }, { resource: 'student-withdrawals', action: 'read' }, { resource: 'student-withdrawals', action: 'create' }]), async (req, res) => res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null)));
router.post('/',      requirePermission(R,'create'), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.courseIds ?? null, req.body)));
router.put('/:id',    requirePermission(R,'update'), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, +req.params.id, req.body)));
router.delete('/:id', requirePermission(R,'delete'), async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, +req.params.id); res.status(204).send(); });

export default router;
```

Ordering note: `requireInstitution` runs before the permission check, so a superadmin without
`X-Institution-Id` gets 400 (R4d), and a request without a token is stopped earlier by
`authMiddleware` with 401 (R8a).

## API contract (for the frontend and #22)

All bodies are JSON; errors use the existing `{ "error": "<message>" }`.

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/api/withdrawal-reasons` | — | 200 `WithdrawalReason[]` |
| POST | `/api/withdrawal-reasons` | `{ "name": string, "description"?: string \| null }` | 201 `WithdrawalReason` |
| PUT | `/api/withdrawal-reasons/:id` | `{ "name"?: string, "description"?: string \| null }` | 200 `WithdrawalReason` |
| DELETE | `/api/withdrawal-reasons/:id` | — | 204 |

```json
{ "id": 12, "institutionId": 3, "name": "Cambio de domicilio", "description": null,
  "isActive": true, "deletedAt": null,
  "createdAt": "2026-11-15T20:00:00.000Z", "updatedAt": "2026-11-15T20:00:00.000Z" }
```

Errors: 400 `El nombre del motivo no puede estar vacío`, 400 `El nombre no puede superar 150
caracteres`, 404 `Motivo de retiro no encontrado`, 409 `Registro duplicado`, 403 `Sin permisos para
este recurso`, 400 `Selecciona una institución`.

## Testing — `tests/withdrawal-reasons.test.ts`

`node:test` integration suite against the real Postgres from `.env`, like
`tests/message-template-catalog.test.ts`. The file builds its own Express app (same shape as
`tests/institutions-stats.test.ts`): `authRouter`, `authMiddleware`, `institutionMiddleware`, then
`/api/withdrawal-reasons`, `/api/institutions`, `/api/users`, then `errorMiddleware`.

- `before`: initialize, then apply `../postgres/26_withdrawal_reasons.sql` once (the test DB may not
  have it yet; the file is idempotent). Locate it with the same `migrationPath()` helper used in
  `message-template-catalog.test.ts`.
- Fixtures: institutions named `__test_wr_<pid>_<tag>` inserted through the `Institution` repo
  directly (not through the service, so they start with no reasons); temporary roles
  `__test_wr_role_<pid>_<tag>` with exactly the `role_permissions` rows each case needs; users via
  `createTestUser` (username prefix `testuser_`). The superadmin token is a `createTestUser({ roleName:
  'superadmin' })` plus `X-Institution-Id`.
- `after`: delete (hard, test cleanup only) the test institutions' `withdrawal_reasons`, the
  `user_modules` / users created, the temporary roles' `role_permissions` and roles, then the test
  institutions.
- One `test()` per requirement, table-driven over its case rows (`for (const c of cases)` +
  `t.test(c.name, ...)`). R2 re-applies the migration SQL inside the test after preparing the
  precondition (fresh institution, soft-deleted `Otro`, custom lowercase name). R3b compares the
  sorted names of a service-created institution with those of a migration-seeded one and with
  `DEFAULT_WITHDRAWAL_REASONS`.

Run only this file: `tsc` it the way `tests/run.sh` does and `node --test` the compiled `.js`; full
suite `bash tests/run.sh`; build check `pnpm run build`.

## Discarded alternatives

- **Plain `UNIQUE (institution_id, name)` like `citation_reasons`.** Rejected: it blocks re-creating
  a name after a soft delete (the user would get 409 for a reason they cannot see), and it allows
  `Otro` and `otro` side by side, which splits the reason statistics #22 is meant to produce.
- **Seed only in the migration (no seed on institution create).** Rejected: an institution created
  after migration 26 would start with an empty catalog and #22's withdraw dialog would have nothing
  to pick; the title asks for a "default seed", which a new institution should get too.
- **A Postgres function `seed_withdrawal_reasons(inst_id)` called by the migration and by the
  service.** Rejected: no migration in this project defines functions, and calling one from a service
  through raw SQL is a new pattern. Two lists plus a test that compares them (R3b) is simpler.
- **A global catalog (no `institution_id`) like `message_template_actions`.** Rejected: the feature
  is explicitly "per-institution"; each school edits its own reasons.
- **`GET` gated only by `withdrawal-reasons:read`.** Rejected: it repeats the bug fixed by feature
  #16 (citation dialog dropdown 403 for roles that can create citations but not manage reasons).
- **Block deleting a reason that is in use.** Rejected for now: nothing references the table yet;
  with soft delete, #22's records keep their reason id and can still show the name.

## Follow-ups for the leader

- #22 must use the permission resource name `student-withdrawals` (or this controller's `GET` line
  must be changed to match) and reference `withdrawal_reasons(id)`.
- The frontend admin permissions screen may hard-code resource names; `withdrawal-reasons` has to be
  added there to be editable.
- `docs/verification.md` and `docs/conventions.md` still say there is no test suite; `tests/run.sh`
  exists. Not changed by this feature.
