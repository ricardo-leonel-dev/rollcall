-- ================================================================
-- Migración 38 — Snapshot del actor en los eventos de dominio
-- ================================================================
-- Cada evento de auditoría guarda el nombre y el usuario del actor tal como
-- estaban al momento del evento. Sin este snapshot, el nombre del actor solo
-- se podía leer en el momento de la consulta (un JOIN con users), así que un
-- cambio de nombre o una baja de usuario reescribía la historia.
--
-- El backfill copia los valores actuales de users: para los eventos anteriores
-- a esta migración el nombre "de ese momento" no es recuperable, así que el
-- actual es el mejor disponible.
SET search_path TO attendance, public;

BEGIN;

ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_username VARCHAR(100) NULL;
ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_name     VARCHAR(200) NULL;

-- El backfill es la única escritura que esta tabla acepta fuera de un INSERT.
-- El trigger se deshabilita y se rehabilita dentro de la misma transacción: si
-- alguna sentencia falla, el rollback lo deja habilitado.
--
-- La guardia actor_username IS NULL hace que una segunda ejecución nunca
-- sobrescriba un snapshot ya guardado (y que rellene las filas que el código
-- viejo insertó entre la aplicación de la migración y el despliegue del
-- código nuevo).
ALTER TABLE domain_events DISABLE TRIGGER trg_domain_events_append_only;

UPDATE domain_events e
   SET actor_username = u.username,
       actor_name     = u.full_name
  FROM users u
 WHERE u.id = e.actor_user_id
   AND e.actor_user_id IS NOT NULL
   AND e.actor_username IS NULL;

ALTER TABLE domain_events ENABLE TRIGGER trg_domain_events_append_only;

COMMIT;
