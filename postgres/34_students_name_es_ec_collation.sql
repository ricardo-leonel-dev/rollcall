-- ================================================================
-- Migración 34 — Collation es-EC en students.name
-- ================================================================
-- Los nombres de los estudiantes se ordenan con las reglas del español de
-- Ecuador: la Ñ se ubica entre la N y la O y los acentos no separan dos
-- palabras que sólo se diferencian en ellos. La collation se aplica a la
-- columna, así que todos los ORDER BY students.name la usan sin tocar cada
-- consulta.
--
-- Verificación previa en Supabase (la migración no debe aplicarse si esta
-- consulta no devuelve una fila):
--
--   SELECT collname FROM pg_collation WHERE collname = 'es-EC-x-icu';
--
-- Collation actual de la columna (debe ser "default" antes de aplicar):
--
--   SELECT a.attname, c.collname
--     FROM pg_attribute a
--     JOIN pg_class t ON t.oid = a.attrelid
--     JOIN pg_namespace n ON n.oid = t.relnamespace
--     LEFT JOIN pg_collation c ON c.oid = a.attcollation
--    WHERE n.nspname = 'attendance'
--      AND t.relname = 'students'
--      AND a.attname = 'name';
--
-- Aplicación en Supabase:
--
--   psql "$DATABASE_URL" -f postgres/34_students_name_es_ec_collation.sql
--
-- El archivo es idempotente: si la columna ya usa la collation es-EC no
-- vuelve a alterar nada.
SET search_path TO attendance, public;

BEGIN;

DO $$
DECLARE
  v_collation TEXT;
BEGIN
  -- Sin ICU disponible la sentencia ALTER fallaría, así que la migración
  -- se detiene con un mensaje que indica cómo verificar la collation.
  IF NOT EXISTS (SELECT 1 FROM pg_collation WHERE collname = 'es-EC-x-icu') THEN
    RAISE EXCEPTION
      'La collation es-EC-x-icu no está disponible en esta base de datos. Verifíquela con: SELECT collname FROM pg_collation WHERE collname = ''es-EC-x-icu'';';
  END IF;

  SELECT c.collname INTO v_collation
    FROM pg_attribute a
    JOIN pg_class t ON t.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    LEFT JOIN pg_collation c ON c.oid = a.attcollation
   WHERE n.nspname = current_schema()
     AND t.relname = 'students'
     AND a.attname = 'name'
     AND a.attnum > 0
     AND NOT a.attisdropped;

  IF v_collation = 'es-EC-x-icu' THEN
    RAISE NOTICE 'students.name ya usa la collation es-EC-x-icu: no hay nada que aplicar.';
    RETURN;
  END IF;

  -- Las vistas del roster y de las ausencias proyectan students.name, así
  -- que PostgreSQL no permite alterar la columna mientras existan. Se
  -- recrean con su definición vigente: la del roster viene de la
  -- migración 31 y la de ausencias de la migración 03.
  DROP VIEW IF EXISTS v_enrollments_detail;
  DROP VIEW IF EXISTS v_absences_detail;

  ALTER TABLE students ALTER COLUMN name TYPE varchar(200) COLLATE "es-EC-x-icu";

  CREATE VIEW v_enrollments_detail AS
  SELECT
    m.id                AS enrollment_id,
    al.id               AS academic_year_id,
    al.name             AS academic_year,
    c.id                AS course_id,
    c.name              AS course,
    ca.teacher,
    e.id                AS student_id,
    m.roster_number,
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

  CREATE VIEW v_absences_detail AS
  SELECT
    a.id          AS absence_id,
    al.name       AS academic_year,
    c.name        AS course,
    e.name        AS student_name,
    m.roster_number,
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

  RAISE NOTICE 'students.name ahora usa la collation es-EC-x-icu.';
END $$;

COMMIT;
