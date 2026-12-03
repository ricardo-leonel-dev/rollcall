-- ================================================================
-- Migración 35 — Eliminar la columna enrollments.roster_number
-- ================================================================
-- El número de la lista ya no se guarda: se calcula con el orden alfabético
-- de los estudiantes de la clase, así que la columna quedó sin uso y se
-- descarta. Las vistas que la proyectaban se recrean sin ella para no dejar
-- referencias.
--
-- El archivo es idempotente: aplicarlo dos veces deja el mismo resultado.
SET search_path TO attendance, public;

BEGIN;

DROP VIEW IF EXISTS v_enrollments_detail;
CREATE VIEW v_enrollments_detail AS
SELECT
  m.id                AS enrollment_id,
  al.id               AS academic_year_id,
  al.name             AS academic_year,
  c.id                AS course_id,
  c.name              AS course,
  ca.teacher,
  e.id                AS student_id,
  e.id_number,
  e.name              AS full_name,
  e.gender,
  e.birth_date,
  DATE_PART('year', AGE(CURRENT_DATE, e.birth_date))::INTEGER AS age,
  m.student_phone,
  m.student_email,
  r.id                AS guardian_id,
  r.name              AS guardian_name,
  r.phone             AS guardian_phone,
  r.whatsapp_link,
  r.email             AS guardian_email,
  m.is_active,
  m.deleted_at,
  m.created_at,
  r.id_number         AS guardian_id_number,
  m.institution_id
FROM enrollments m
JOIN students e        ON e.id = m.student_id
JOIN courses c         ON c.id = m.course_id
JOIN academic_years al ON al.id = m.academic_year_id
LEFT JOIN guardians r  ON r.id = m.guardian_id
LEFT JOIN course_academic_years ca ON ca.course_id = m.course_id
                                  AND ca.academic_year_id = m.academic_year_id
WHERE m.deleted_at IS NULL
  AND e.deleted_at IS NULL
  AND c.deleted_at IS NULL;

DROP VIEW IF EXISTS v_absences_detail;
CREATE VIEW v_absences_detail AS
SELECT
  a.id          AS absence_id,
  al.name       AS academic_year,
  c.name        AS course,
  e.name        AS student_name,
  a.date,
  a.type,
  a.notes,
  a.photo_source,
  a.is_active,
  a.deleted_at,
  a.created_at,
  a.institution_id,
  EXISTS (
    SELECT 1 FROM justification_absences ja WHERE ja.absence_id = a.id
  ) AS is_justified
FROM absences a
JOIN enrollments m    ON m.id = a.enrollment_id
JOIN students e       ON e.id = m.student_id
JOIN courses c        ON c.id = m.course_id
JOIN academic_years al ON al.id = m.academic_year_id
WHERE a.deleted_at IS NULL
  AND m.deleted_at IS NULL;

-- La columna se descarta: su valor era el número guardado de la lista, que
-- la numeración alfabética reemplaza.
ALTER TABLE enrollments DROP COLUMN IF EXISTS roster_number;

COMMIT;
