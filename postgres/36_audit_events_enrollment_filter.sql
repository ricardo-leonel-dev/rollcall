-- ================================================================
-- Migración 36 — Índice de auditoría por matrícula
-- ================================================================
-- El filtro de auditoría por matrícula busca los eventos de una matrícula:
-- los de la propia matrícula (entity_type = 'enrollment') y los de sus
-- registros —faltas, justificaciones, retiros, citaciones— cuyo payload
-- lleva el enrollmentId antes y después del cambio.
--
-- El primer índice cubre la expresión que une los dos lados del payload:
-- el registro se creó para la matrícula o se actualizó dentro de ella, así
-- que los dos lados la nombran o solo uno lo hace.
--
-- El segundo cubre el lado 'before' por separado: un registro que cambia
-- de matrícula (before = la matrícula, after = otra) es un evento de la
-- matrícula que dejó, y la expresión del primer índice no lo alcanza,
-- porque el lado 'after' manda.
--
-- El archivo es idempotente: aplicarlo dos veces deja el mismo resultado.
SET search_path TO attendance, public;

BEGIN;

CREATE INDEX IF NOT EXISTS idx_domain_events_enrollment
    ON domain_events (institution_id, (COALESCE(payload->'after'->>'enrollmentId', payload->'before'->>'enrollmentId')));

CREATE INDEX IF NOT EXISTS idx_domain_events_enrollment_before
    ON domain_events (institution_id, (payload->'before'->>'enrollmentId'));

COMMIT;
