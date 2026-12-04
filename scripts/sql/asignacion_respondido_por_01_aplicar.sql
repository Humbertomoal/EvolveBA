-- AsignacionMaterial.respondidoPorUsuarioId · rama seguridad-acciones
-- Estado: APLICADO en Supabase (confirmado 2026-12-04: correrlo de nuevo aborta con "ya existe").
-- Se corre a mano en el editor SQL de Supabase (aquí no se usa prisma migrate).
--
-- ORDEN DE DESPLIEGUE: correr esto ANTES de levantar el código de la rama.
-- Prisma lee todas las columnas de AsignacionMaterial en varias pantallas; si
-- el cliente generado conoce la columna y la base no, esas pantallas fallan.
--
-- Por qué: confirmar o rechazar una asignación no dejaba constancia de QUIÉN
-- respondió, solo de cuándo. Un admin puede responder por el proveedor (lo
-- confirma por teléfono), así que el proveedor no basta como respuesta.
--
-- Aditivo y nullable: no toca datos. Sin relleno: las respuestas anteriores
-- quedan en null (no se sabe quién fue).
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'AsignacionMaterial'
               AND column_name = 'respondidoPorUsuarioId') THEN
    RAISE EXCEPTION 'AsignacionMaterial.respondidoPorUsuarioId ya existe: este script ya se aplicó.';
  END IF;
END $$;

ALTER TABLE "AsignacionMaterial" ADD COLUMN "respondidoPorUsuarioId" TEXT;

COMMIT;

-- Verificación (debe dar 1 fila: respondidoPorUsuarioId | text | YES):
-- SELECT column_name, data_type, is_nullable FROM information_schema.columns
--  WHERE table_schema = 'public' AND table_name = 'AsignacionMaterial'
--    AND column_name = 'respondidoPorUsuarioId';
--
-- Rollback:
-- ALTER TABLE "AsignacionMaterial" DROP COLUMN "respondidoPorUsuarioId";
