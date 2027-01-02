#!/bin/sh
# Vuelve a crear actualizar.sql: todos los códigos, en su orden, en un solo archivo
cd "$(dirname "$0")" || exit 1
{
  echo "-- ============================================================"
  echo "--  RED GLOBAL RESTAURACIÓN · ACTUALIZACIÓN COMPLETA"
  echo "--  Un solo código: pégalo entero en Supabase > SQL Editor > Run."
  echo "--  No borra tus datos. Se puede repetir las veces que haga falta."
  echo "--  (Se genera con unir.sh a partir de los archivos 03 al 09.)"
  echo "-- ============================================================"
  for f in 03-miembros.sql 04-avisos-push.sql 05-correo.sql 06-contenido.sql 07-cargos.sql 08-orden.sql 09-visitantes.sql; do printf '\n\n-- >>>>>> %s\n' "$f"; cat "$f"; done
} > actualizar.sql
