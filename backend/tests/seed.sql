-- Fictitious data of the throwaway databases of tests/fast-suite.js. The schema,
-- the roles, their permissions and the catalogs come from postgres/schema.sql
-- and the numbered migrations.

SET search_path TO attendance, public;

-- institutions-stats.test.ts ties a user to the institution id=2.
INSERT INTO institutions (id, name) VALUES (2, 'Institución de pruebas');
SELECT setval(pg_get_serial_sequence('institutions', 'id'), (SELECT max(id) FROM institutions));

-- Every institution the app creates gets the default withdrawal reasons
-- (seedDefaults in src/services/withdrawal-reason.service.ts).
INSERT INTO withdrawal_reasons (institution_id, name)
SELECT 2, name FROM withdrawal_reasons WHERE institution_id = 1;

-- The platform user every fresh install creates on its first start (src/seed.ts).
-- Fictitious password: 'fast-suite-ficticio-2026'
-- Its bcrypt hash (10 rounds) was generated for this file; it belongs to no
-- real account.
INSERT INTO users (username, password_hash, full_name, role_id, institution_id, is_active)
SELECT 'superadmin', '$2b$10$tnqnX0tZMvFyA0vOmvc6FOp3Hx/iPkwQcE9giQEIJpz4RJXJCy1/O',
       'Administrador de la Plataforma', id, NULL, TRUE
FROM roles WHERE name = 'superadmin';
