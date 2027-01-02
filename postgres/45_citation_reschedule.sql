-- ================================================================
-- Migration 45 — Reschedule a citation in a single step
-- Feature: citation_reschedule_shared_files (#130)
-- Adds rescheduled_from_id to citations: the citation that replaced
-- the one it points to. A unique index keeps one replacement per
-- original. Only ADD COLUMN and CREATE INDEX: the citations that
-- already exist stay unlinked and nothing else changes.
-- ================================================================

SET search_path TO attendance, public;
BEGIN;

ALTER TABLE citations ADD COLUMN IF NOT EXISTS rescheduled_from_id INTEGER
    REFERENCES citations(id) ON DELETE SET NULL;

-- One replacement per original. NULLs are distinct in a unique index,
-- so unlinked citations are not limited.
CREATE UNIQUE INDEX IF NOT EXISTS uq_citations_rescheduled_from
    ON citations(rescheduled_from_id);

COMMIT;
