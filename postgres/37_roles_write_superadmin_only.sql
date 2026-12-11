-- ================================================================
-- Migración 37 — Escritura de roles y permisos solo para superadmin
-- ================================================================
SET search_path TO attendance, public;

BEGIN;

-- Convención: los nombres de rol se guardan sin espacios alrededor y en minúsculas
-- (el backend normaliza en create/update). Se normalizan las filas existentes.
-- Guardia: solo se actualiza una fila si ninguna otra fila (incluidas las borradas
-- lógicamente, porque la restricción UNIQUE las cubre) ya tiene el nombre normalizado,
-- ni otra fila pendiente normalizaría al mismo nombre. Las filas en conflicto quedan
-- intactas y el aviso de abajo las informa para resolverlas a mano; la transacción no falla.
-- Idempotente: la segunda ejecución no encuentra filas que corregir.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT id, name FROM roles x
     WHERE x.name <> lower(trim(x.name))
       AND (EXISTS (SELECT 1 FROM roles o
                     WHERE o.id <> x.id AND o.name = lower(trim(x.name)))
         OR EXISTS (SELECT 1 FROM roles o
                     WHERE o.id <> x.id AND o.name <> lower(trim(o.name))
                       AND lower(trim(o.name)) = lower(trim(x.name))))
  LOOP
    RAISE WARNING 'Rol % (%) no se normaliza: otro rol ya usa o normaliza al nombre %',
      r.id, r.name, lower(trim(r.name));
  END LOOP;
END $$;

UPDATE roles x
   SET name = lower(trim(x.name))
 WHERE x.name <> lower(trim(x.name))
   AND NOT EXISTS (SELECT 1 FROM roles o
                    WHERE o.id <> x.id AND o.name = lower(trim(x.name)))
   AND NOT EXISTS (SELECT 1 FROM roles o
                    WHERE o.id <> x.id AND o.name <> lower(trim(o.name))
                      AND lower(trim(o.name)) = lower(trim(x.name)));

-- La escritura sobre el recurso 'roles' queda reservada al superadmin.
-- Solo se retiran las banderas de escritura: la lectura no se toca.
-- Idempotente: la segunda ejecución no encuentra filas que corregir.
UPDATE role_permissions rp
   SET can_create = FALSE,
       can_update = FALSE,
       can_delete = FALSE
  FROM roles r
 WHERE rp.role_id = r.id
   AND rp.resource = 'roles'
   AND r.name <> 'superadmin'
   AND (rp.can_create OR rp.can_update OR rp.can_delete);

COMMIT;
