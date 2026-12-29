# Requirements — justification_deleted_event_on_absence_cascade

## Request (verbatim)
Corregir el hueco de la cascada: el JustificationDeleted que hoy no se registra (aceptado en la revisión de auditoría 2026-12-04)

Description recorded with the feature (context, not the request): cascadeSoftDeleteAbsence (absence.service.ts) da de baja la justificación cuando se borra su última falta vinculada y hoy no registra ningún evento. Debe registrar JustificationDeleted (y decidir en la spec si quitar el vínculo de una falta de una justificación que sigue viva registra JustificationUpdated) en la misma transacción que el borrado.

## Assumptions
- S1: Unlinking an absence from a justification that stays alive DOES record `JustificationUpdated` (the description says "decidir en la spec si quitar el vínculo ... registra JustificationUpdated"). Reason: `absenceIds` is part of the justification snapshot and `justification.service.update` already records `JustificationUpdated` when only the links change, so the justification's history is only reconstructible from its own events if the cascade unlink is evented too.
- S2: This reverses assumption S6 of `specs/domain_events_audit` ("Cascades are not evented separately") for the absence-delete cascade only. The existing test case "deleting an absence whose only justification it was records no justification event" in `tests/domain-events.test.ts` asserts the old behavior and is rewritten to the new one (the request says "el JustificationDeleted que hoy no se registra").
- S3: The cascaded events carry the same actor as the `AbsenceDeleted` of the same request (`actorUserId` = the user deleting the absence) and, through the existing `recordEvents`, the same `actor_username`/`actor_name` snapshot as feature 62.
- S4: `before` of both events is the justification snapshot as it was before the absence was deleted: `{ id, enrollmentId, reason, notifiedBy, absenceIds }`, `absenceIds` sorted ascending and including the absence being deleted (same shape `justification.service` uses). `after` of `JustificationDeleted` is `null`; `after` of `JustificationUpdated` is the same snapshot without the deleted absence id.
- S5: The `AbsenceDeleted` event and the cascaded justification events are written with one `recordEvents` call (one INSERT), keeping the one-extra-statement-per-action budget of `domain_events_audit` S1. Row order inside the batch: `AbsenceDeleted` first, then the justification events.
- S6: Only `DELETE /api/absences/:id` reaches the cascade today (`cascadeSoftDeleteAbsence` has a single caller, `absence.service.remove`); no other path is in scope.
- S7: An absence can be linked to at most one live justification (`assertAbsencesLinkable` rejects a second link with 409), so the tests cover one justification per absence; the code still produces one event per affected justification.
- S8: The recall notes (local-day timestamptz filtering, per-row SAVEPOINT counters) do not apply: this feature adds no date filter and no import path.
- S9: No migration, no new event type, no API response change: `JustificationDeleted`/`JustificationUpdated` already exist in `DomainEventType`.

## R1 — Deleting the last absence of a justification records JustificationDeleted
WHEN an absence is deleted through `DELETE /api/absences/:id` and it was the last absence linked to a live justification, the system SHALL record one `JustificationDeleted` event for that justification in the same transaction as the deletion.

| Case | Field of the `domain_events` row | Expected |
|---|---|---|
| a | `event_type` / `entity_type` / `entity_id` | `JustificationDeleted` / `justification` / the justification id |
| b | `institution_id` | the institution of the absence |
| c | `actor_user_id`, `actor_username`, `actor_name` | the deleting user's id, `users.username`, `users.full_name` |
| d | `payload.before` | `{ id, enrollmentId, reason, notifiedBy, absenceIds: [<deleted absence id>] }` |
| e | `payload.after` | `null` |
| f | events of the institution after the request | exactly one `AbsenceDeleted` (the absence) and one `JustificationDeleted` (the justification); no `JustificationUpdated` |

## R2 — Deleting one of several absences records JustificationUpdated
WHEN an absence is deleted through `DELETE /api/absences/:id` and its justification keeps at least one other linked absence, the system SHALL record one `JustificationUpdated` event for that justification in the same transaction as the deletion.

| Case | Field of the `domain_events` row | Expected |
|---|---|---|
| a | `event_type` / `entity_type` / `entity_id` | `JustificationUpdated` / `justification` / the justification id |
| b | `actor_user_id`, `actor_username`, `actor_name` | the deleting user's id, `users.username`, `users.full_name` |
| c | `payload.before.absenceIds` | all linked absence ids before the delete, sorted ascending, including the deleted one |
| d | `payload.after.absenceIds` | the same list without the deleted absence id |
| e | `payload.before` / `payload.after` other fields | `id`, `enrollmentId`, `reason`, `notifiedBy` equal on both sides and equal to the justification row |
| f | events of the institution after the request | exactly one `AbsenceDeleted` and one `JustificationUpdated`; no `JustificationDeleted`; the justification row is still live (`deleted_at IS NULL`) |

## R3 — A failing event insert rolls the whole deletion back
IF the `domain_events` insert fails while deleting an absence linked to a justification, THEN the system SHALL roll back the absence deletion, the unlinking and the justification soft-delete, and SHALL answer with an error status (>= 500).

| Case | Situation | Expected after the failed request |
|---|---|---|
| a | last linked absence (R1 situation) | absence live, its `justification_absences` link present, justification live (`deleted_at IS NULL`, `is_active = true`), zero events for the institution |
| b | one of several linked absences (R2 situation) | absence live, all links present, justification live, zero events for the institution |

## P1 — Deleting an absence without a justification is unchanged
Deleting an absence that has no justification link still answers 204, soft-deletes the absence and records exactly one `AbsenceDeleted` event and no justification event (existing behavior, test only).

## P2 — The cascade still changes the same rows
Deleting the last linked absence still answers 204, soft-deletes the absence, removes its link and soft-deletes the justification (`deleted_at` set, `is_active = false`); deleting one of several leaves the justification live with the remaining links (existing behavior, test only; asserted inside the R1/R2 tests).
