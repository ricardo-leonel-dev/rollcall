-- ================================================================
-- Migración 44 — Resultado de la citación y registro de avisos
-- Feature: citation_outcome_and_notices (#110)
-- Añade a citations la columna nullable outcome (asistió, no asistió o
-- se reprogramó), válida solo en una citación cerrada, y la tabla
-- citation_notices con quién avisó y cuándo. Solo ADD COLUMN y
-- CREATE TABLE: las citaciones ya creadas quedan sin resultado y las
-- citaciones cerradas antes de la migración lo conservan en NULL.
-- ================================================================

SET search_path TO attendance, public;
BEGIN;

ALTER TABLE citations ADD COLUMN IF NOT EXISTS outcome VARCHAR(20)
    CONSTRAINT chk_citations_outcome CHECK (
        outcome IS NULL
        OR (status = 'closed' AND outcome IN ('attended', 'no_show', 'rescheduled'))
    );

CREATE TABLE IF NOT EXISTS citation_notices (
    id                   SERIAL PRIMARY KEY,
    citation_id          INTEGER NOT NULL REFERENCES citations(id) ON DELETE CASCADE,
    notified_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    notified_by_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_citation_notices_citation ON citation_notices(citation_id);

COMMIT;
