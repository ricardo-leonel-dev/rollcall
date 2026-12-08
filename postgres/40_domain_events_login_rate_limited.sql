-- ================================================================
-- Migración 40 — Evento de login bloqueado por límite de intentos
-- ================================================================
-- El límite de intentos de login escribe un evento LoginRateLimited cuando
-- bloquea un intento. Ese evento no tiene institución (no se resuelve el
-- usuario al que apunta el intento, y el contador por IP no tiene usuario
-- alguno) ni entidad (no hay fila a la que apuntar), así que los dos CHECK
-- de la migración 39 se amplían para admitirlo.
--
-- Se aplica después de la 39, que es la que creó los CHECK originales.
--
-- La migración es idempotente: se puede volver a aplicar y no cambia nada.
SET search_path TO attendance, public;

BEGIN;

-- Sólo un evento de ingreso puede quedarse sin institución.
ALTER TABLE domain_events DROP CONSTRAINT IF EXISTS chk_domain_events_institution;
ALTER TABLE domain_events ADD  CONSTRAINT chk_domain_events_institution
    CHECK (institution_id IS NOT NULL OR event_type IN ('LoginSucceeded', 'LoginFailed', 'LoginRateLimited'));

-- Sólo un intento fallido de usuario desconocido o un bloqueo por límite se
-- quedan sin entidad: sin usuario no hay a quién apuntar el evento.
ALTER TABLE domain_events DROP CONSTRAINT IF EXISTS chk_domain_events_entity;
ALTER TABLE domain_events ADD  CONSTRAINT chk_domain_events_entity
    CHECK (entity_id IS NOT NULL OR (event_type IN ('LoginFailed', 'LoginRateLimited') AND institution_id IS NULL));

COMMIT;
