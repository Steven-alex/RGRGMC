/* =============================================================
   CONFIGURACIÓN · coloca aquí los datos de tu proyecto Supabase
   Supabase > Project Settings > API (o "Connect"):
     - Project URL
     - anon / publishable key  (es pública, puede ir en GitHub)
   ¡Nunca pongas aquí la service_role / secret key!
   ============================================================= */
window.CONFIG = {
  SUPABASE_URL: 'https://nqcglqzwraykctdqktvo.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_v75r6b67cMYcSaaEmlJaYw_c7HhZjRL',
  // Dominio interno para convertir "usuario" en correo (no se envían correos)
  DOMINIO_USUARIOS: 'rgr.local',
  // Pasar a true cuando esté conectado el Gmail de la red (05-correo.sql + Secrets + función)
  CORREO_ACTIVO: false
};
