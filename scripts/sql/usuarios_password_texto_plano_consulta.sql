-- SOLO LECTURA. Usuarios cuya contraseña NO es un hash bcrypt (quedó en texto
-- plano por crearUsuarioAction / actualizarUsuarioAction antes del arreglo).
-- Un hash bcrypt empieza con "$2" y mide 60 caracteres. No devuelve la
-- contraseña ni su longitud. Los usuarios sin contraseña (solo Microsoft)
-- no cuentan.

-- 1) Cuántos
SELECT count(*) AS usuarios_texto_plano
  FROM "Usuario"
 WHERE "password" IS NOT NULL
   AND NOT ("password" LIKE '$2%' AND length("password") = 60);

-- 2) Cuáles
SELECT "email", "tipoUsuario", "activo", "createdAt"
  FROM "Usuario"
 WHERE "password" IS NOT NULL
   AND NOT ("password" LIKE '$2%' AND length("password") = 60)
 ORDER BY "createdAt";
