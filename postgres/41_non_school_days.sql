-- ================================================================
-- Migración 41 — Días sin clases por institución
-- ================================================================
-- Registra los días sin clases de cada institución (feriados decretados,
-- suspensiones, vacaciones cortas) para que el dashboard compare períodos por
-- días hábiles reales y para la pantalla de administración "Días sin clases".
-- Alcance: toda la institución (no por jornada ni por curso).
SET search_path TO attendance, public;

BEGIN;

CREATE TABLE IF NOT EXISTS non_school_days (
    id              SERIAL PRIMARY KEY,
    institution_id  INTEGER NOT NULL REFERENCES institutions(id),
    date            DATE NOT NULL,
    reason          VARCHAR(150) NOT NULL,
    created_by      INTEGER REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    deleted_at      TIMESTAMPTZ,
    deleted_by      INTEGER REFERENCES users(id)
);

-- Una sola fila viva por institución y fecha; una fecha borrada se puede
-- volver a registrar. El índice parcial sirve además al listado por rango.
CREATE UNIQUE INDEX IF NOT EXISTS uq_non_school_days_institution_date
    ON non_school_days(institution_id, date) WHERE deleted_at IS NULL;

-- Permisos iniciales del recurso: rector, administrador, inspector general y
-- superadmin pueden leer, crear y borrar; no hay edición (se borra y se vuelve
-- a crear). Una fila que ya exista no se toca.
INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
SELECT id, 'non-school-days', TRUE, TRUE, FALSE, TRUE
FROM roles
WHERE name IN ('rector', 'admin', 'inspector general', 'superadmin')
ON CONFLICT (role_id, resource) DO NOTHING;

COMMIT;
