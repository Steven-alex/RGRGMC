# Red Global Restauración · Ruta de Discipulado

Sistema para llevar el discipulado de toda la red: iglesias, zonas, discípulos, su avance por la ruta
(Conecto → Discípulo → Evangelizo → Adoro → Sirvo), asistencia, hitos espirituales, perfiles automáticos
y estadísticas de crecimiento.

- **Base de datos y usuarios:** Supabase (PostgreSQL + Auth)
- **Página web:** archivos estáticos en `web/`, publicados con GitHub Pages
- **Seguridad:** reglas por fila (RLS) en la base: cada rol solo recibe lo que le corresponde

| Rol | Ve y gestiona |
|---|---|
| Administrador de red | Todo: iglesias, zonas, ruta, perfiles, usuarios y estadísticas globales |
| Obrero principal de red | Su pilar en todas las iglesias; corrige datos |
| Supervisor de zona | Ve las iglesias de su zona, sin modificar |
| Pastor | Su iglesia; aprueba pasos, nombra a su equipo y crea eventos |
| Obrero principal local | Su pilar en su iglesia; asigna consolidadores y grupos |
| Consolidador | Las personas que le asignan, hasta completar Mi primer paso |
| Líder de grupo | Su grupo: personas y asistencia |
| Miembro | Se registra solo: eventos, devocional, su perfil y su carnet |

## Estructura

```
web/                          → la app (lo que se publica)
  index.html  styles.css  app.js  datos.js  config.js  logo.png
supabase/schema.sql           → tablas, seguridad, cálculo de etapa/perfil y ruta oficial
supabase/02-seguridad.sql     → permisos estrictos y bitácora
supabase/functions/admin-usuarios/index.ts → crea y edita usuarios
.github/workflows/pages.yml   → publica web/ en GitHub Pages en cada cambio
```

## Puesta en marcha (una sola vez)

### 1. Base de datos
1. En Supabase abre tu proyecto → **SQL Editor** → *New query*.
2. Pega todo `supabase/schema.sql` y pulsa **Run**. (Se puede volver a ejecutar sin perder datos.)
3. Haz lo mismo con `supabase/02-seguridad.sql`. Ejecútalo siempre después de `schema.sql`.
4. Por último, `supabase/03-miembros.sql` (registro, eventos, carnet, fotos y avisos). 
5. Y `supabase/04-avisos-push.sql` (avisos al teléfono y calendario). El orden siempre es schema, 02, 03, 04, 05.
6. `supabase/05-correo.sql` (confirmar correo y recuperar clave). En **Edge Functions → Secrets** agrega `CORREO_USUARIO` (el Gmail de la red) y `CORREO_CLAVE` (su contraseña de aplicación). Nunca los escribas en GitHub.
7. `supabase/06-contenido.sql` (devocional diario y Conócenos). Usa las extensiones pg_cron y pg_net para avisar cada mañana.
8. `supabase/07-cargos.sql` (cargos, grupos, pasos de pilar y alertas). Va al final; si vuelves a ejecutar uno anterior, ejecuta también este.

### 2. Función de usuarios
1. Supabase → **Edge Functions** → *Deploy a new function* → *Via Editor*.
2. Nómbrala exactamente **`admin-usuarios`**, pega `supabase/functions/admin-usuarios/index.ts` y despliégala. En sus ajustes desactiva **Verify JWT** (la función valida la sesión por su cuenta).
3. Con la CLI también sirve: `supabase functions deploy admin-usuarios`.

### 3. Inicio de sesión
Supabase → **Authentication → Sign In / Providers → Email**: deja *Email* activado y
**desactiva "Confirm email"**. (Los usuarios entran con *usuario* y clave; internamente se usa
`usuario@rgr.local`, no se envían correos.) Desactiva también *Allow new users to sign up*:
las cuentas solo se crean desde la app.

### 4. Conectar la página
En `web/config.js` coloca la **Project URL** y la **anon / publishable key**
(Supabase → Project Settings → API). Esa llave es pública; la *service_role* nunca va aquí.

### 5. Publicar
GitHub → repositorio → **Settings → Pages → Source: GitHub Actions**. Cada `push` a `main`
publica la app en `https://TU-USUARIO.github.io/NOMBRE-DEL-REPO/`.

### 6. Primer ingreso
Abre la página: como no hay usuarios, te pedirá crear el **administrador de la red**.
Luego, desde la app: crea zonas e iglesias → usuarios de pastores → ellos crean a sus líderes.

## Ruta y perfiles
La ruta oficial ya viene cargada y se puede editar en **Ruta y perfiles**:

- **Conecto:** Ganar · Grupos de interés · Mi primer paso · Grupo de alcance
- **Discípulo:** Bautizo · Grupo de conexión · Una nueva historia (Pre-retiro, Retiro, Una vida victoriosa)
- **Evangelizo:** FORMEC · Grupos Elitte · Entrenamientos Elitte y seminario · Elitte
- **Adoro / Sirvo:** por definir

La etapa actual y el perfil de cada discípulo los calcula la base de datos sola cada vez que se registra
un avance. Un pastor puede fijar un perfil manual desde la ficha.
