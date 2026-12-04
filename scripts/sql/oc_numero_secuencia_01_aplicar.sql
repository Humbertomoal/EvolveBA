-- Secuencia para el número de OC · rama oc-emision
-- Estado: APLICADO en Supabase (2026-11-26, last_value 41; confirmado de nuevo 2026-12-04).
-- Se corre a mano en el editor SQL de Supabase (aquí no se usa prisma migrate).
--
-- ORDEN DE DESPLIEGUE: correr esto ANTES de levantar el código de la rama.
-- Sin la secuencia, emitir cualquier OC falla (nextval de una secuencia que no
-- existe).
--
-- Por qué: el número salía de count(*) + 1. Con OC borradas (la limpieza del
-- demo) el conteo cae en números que ya existen (hoy hay 7 OC y existen
-- OC-0040 y OC-0041: al llegar a 39 la siguiente sería OC-0040 y la creación
-- falla). Y dos emisiones simultáneas sacaban el mismo número.
--
-- La secuencia arranca DESPUÉS del mayor número "OC-<dígitos>" que exista.
-- Los números con otro formato (las OC del demo, "OC-DMY-...") no cuentan ni
-- chocan: son otro texto. Aditivo: no toca ninguna OC existente.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public."OrdenCompra_numero_seq"') IS NOT NULL THEN
    RAISE EXCEPTION 'OrdenCompra_numero_seq ya existe: este script ya se aplicó.';
  END IF;
END $$;

CREATE SEQUENCE "OrdenCompra_numero_seq" AS BIGINT MINVALUE 1 START WITH 1;

-- Con OC existentes: la próxima nextval da max + 1. Sin ninguna: da 1.
SELECT setval(
  '"OrdenCompra_numero_seq"',
  GREATEST(COALESCE(m.max_num, 0), 1),
  COALESCE(m.max_num, 0) > 0
)
FROM (
  SELECT max((substring("numero" FROM '^OC-([0-9]+)$'))::bigint) AS max_num
    FROM "OrdenCompra"
) m;

COMMIT;

-- Verificación (no consume números):
-- SELECT last_value, is_called FROM "OrdenCompra_numero_seq";
--   Hoy debe dar last_value = 41, is_called = true → la próxima OC será OC-0042.
--
-- Rollback (solo si el código de la rama no está desplegado):
-- DROP SEQUENCE "OrdenCompra_numero_seq";
