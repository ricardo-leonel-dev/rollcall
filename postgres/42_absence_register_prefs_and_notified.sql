-- ================================================================
-- Migración 42 — Modo de registro por usuario y estado "Avisado" de la falta
-- Feature: absence_register_prefs_and_notified (#78)
-- Añade a absences las columnas del aviso al representante (notified_at,
-- notified_by_user_id), crea user_preferences (una fila por usuario, una
-- columna tipada por preferencia) y suma el placeholder {{motivo}} al
-- catálogo de la acción 'absences'. Solo ADD COLUMN sobre absences: ninguna
-- columna usada por v_absences_detail / v_enrollments_detail se altera, así
-- que las vistas no se tocan.
-- ================================================================

SET search_path TO attendance, public;
BEGIN;

-- "Avisado": cuándo se avisó y quién avisó. notified_at IS NOT NULL significa
-- avisado; desmarcar limpia ambas columnas.
ALTER TABLE absences ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ;
ALTER TABLE absences ADD COLUMN IF NOT EXISTS notified_by_user_id INTEGER
    REFERENCES users(id) ON DELETE SET NULL;

-- Preferencias de interfaz del usuario: una fila por usuario.
CREATE TABLE IF NOT EXISTS user_preferences (
    user_id                     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    absence_register_mode       VARCHAR(10) NOT NULL DEFAULT 'search'
        CONSTRAINT chk_user_preferences_absence_register_mode
        CHECK (absence_register_mode IN ('search', 'roster')),
    absence_register_course_id  INTEGER REFERENCES courses(id) ON DELETE SET NULL,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Placeholder {{motivo}} para la plantilla de faltas. No toca default_template
-- ni user_message_templates; la condición evita duplicarlo al re-aplicar.
UPDATE message_template_actions
   SET placeholders = placeholders || '[{"key":"motivo","label":"Motivo"}]'::jsonb
 WHERE action_key = 'absences'
   AND NOT placeholders @> '[{"key":"motivo"}]'::jsonb;

COMMIT;
