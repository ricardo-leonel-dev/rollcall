-- ================================================================
-- Migración 39 — Eventos de acceso y vista de plataforma
-- ================================================================
-- Los eventos de acceso (ingresos, intentos fallidos, exportaciones e
-- importaciones) no siempre tienen institución: un superadmin no pertenece a
-- ninguna, y un intento de ingreso con un usuario desconocido no pertenece a
-- nadie. Esos dos casos se guardan con institution_id NULL, y el resto de los
-- eventos la siguen exigiendo.
--
-- La regla queda en el esquema, no en el código: dos CHECK obligan a que
-- institution_id sea NULL sólo en un evento de ingreso, y a que entity_id sea
-- NULL sólo en un LoginFailed sin institución (el usuario intentado no
-- existe). Cualquier otro evento con institution_id NULL es un error de
-- escritura, no un dato.
--
-- La migración es idempotente: se puede volver a aplicar y no cambia nada.
SET search_path TO attendance, public;

BEGIN;

ALTER TABLE domain_events ALTER COLUMN institution_id DROP NOT NULL;
ALTER TABLE domain_events ALTER COLUMN entity_id      DROP NOT NULL;

-- Sólo un evento de ingreso puede quedarse sin institución.
ALTER TABLE domain_events DROP CONSTRAINT IF EXISTS chk_domain_events_institution;
ALTER TABLE domain_events ADD  CONSTRAINT chk_domain_events_institution
    CHECK (institution_id IS NOT NULL OR event_type IN ('LoginSucceeded', 'LoginFailed'));

-- Sólo un intento fallido de usuario desconocido se queda sin entidad: sin
-- usuario no hay a quién apuntar el evento.
ALTER TABLE domain_events DROP CONSTRAINT IF EXISTS chk_domain_events_entity;
ALTER TABLE domain_events ADD  CONSTRAINT chk_domain_events_entity
    CHECK (entity_id IS NOT NULL OR (event_type = 'LoginFailed' AND institution_id IS NULL));

COMMIT;
