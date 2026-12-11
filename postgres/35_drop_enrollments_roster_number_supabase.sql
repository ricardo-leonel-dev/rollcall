-- ================================================================
-- Migración 35 (variante Supabase) — Eliminar la columna
-- enrollments.roster_number. Misma lógica que
-- 35_drop_enrollments_roster_number.sql, calificada con el schema
-- "attendance" (el real en Supabase, ver nota de la 08) en vez de
-- "public".
-- ================================================================
-- El número de la lista ya no se guarda: se calcula con el orden alfabético
-- de los estudiantes de la clase, así que la columna quedó sin uso y se
-- descarta. Las vistas que la proyectaban se recrean sin ella para no dejar
-- referencias.
--
-- El archivo es idempotente: aplicarlo dos veces deja el mismo resultado.

-- ─── 1. La vista del roster, sin la columna ────────────────────────────
DROP VIEW IF EXISTS attendance.v_enrollments_detail;
CREATE VIEW attendance.v_enrollments_detail AS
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
FROM attendance.enrollments m
JOIN attendance.students e        ON e.id = m.student_id
JOIN attendance.courses c         ON c.id = m.course_id
JOIN attendance.academic_years al ON al.id = m.academic_year_id
LEFT JOIN attendance.guardians r  ON r.id = m.guardian_id
LEFT JOIN attendance.course_academic_years ca ON ca.course_id = m.course_id
                                                   AND ca.academic_year_id = m.academic_year_id
WHERE m.deleted_at IS NULL
  AND e.deleted_at IS NULL
  AND c.deleted_at IS NULL;

-- ─── 2. La vista de las ausencias, sin la columna ──────────────────────
DROP VIEW IF EXISTS attendance.v_absences_detail;
CREATE VIEW attendance.v_absences_detail AS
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
    SELECT 1 FROM attendance.justification_absences ja WHERE ja.absence_id = a.id
  ) AS is_justified
FROM attendance.absences a
JOIN attendance.enrollments m    ON m.id = a.enrollment_id
JOIN attendance.students e       ON e.id = m.student_id
JOIN attendance.courses c        ON c.id = m.course_id
JOIN attendance.academic_years al ON al.id = m.academic_year_id
WHERE a.deleted_at IS NULL
  AND m.deleted_at IS NULL;

-- ─── 3. La columna se descarta ─────────────────────────────────────────
ALTER TABLE attendance.enrollments DROP COLUMN IF EXISTS roster_number;
