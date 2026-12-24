-- ================================================================
-- Migración 43 — Agenda de citaciones y control de horas ocupadas
-- Feature: citation_agenda_and_slot_check (#108)
-- Añade a institutions la duración del espacio de citación
-- (citation_slot_minutes, 30 minutos por defecto, solo los valores
-- 10, 15, 20, 30, 45 y 60) y un índice parcial por institución y fecha
-- que sirve a la agenda y al control de choques. Solo ADD COLUMN y
-- CREATE INDEX: ninguna columna ni vista existente cambia, así que las
-- citaciones ya creadas no se tocan.
-- ================================================================

SET search_path TO attendance, public;
BEGIN;

-- Duración del espacio de citación de la institución. El valor por defecto
-- cubre las instituciones que ya existen y las que se creen sin nombrarlo.
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS citation_slot_minutes SMALLINT NOT NULL DEFAULT 30
    CONSTRAINT chk_institutions_citation_slot_minutes
    CHECK (citation_slot_minutes IN (10, 15, 20, 30, 45, 60));

-- La agenda y el control de choques comparan citaciones vivas de una
-- institución y una fecha.
CREATE INDEX IF NOT EXISTS idx_citations_institution_date
    ON citations(institution_id, date) WHERE deleted_at IS NULL;

COMMIT;
