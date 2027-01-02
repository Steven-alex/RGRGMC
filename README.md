# Red Global Restauración · Ruta de Discipulado

Sistema para llevar el discipulado de toda la red: iglesias, zonas, discípulos, su avance por la ruta
(Conecto → Discípulo → Evangelizo → Adoro → Sirvo), asistencia, grupos, devocionales, eventos, carnet
y estadísticas de crecimiento.

- **Base de datos y usuarios:** Supabase (PostgreSQL + Auth)
- **Página web:** archivos estáticos en `web/`, publicados con GitHub Pages
- **Seguridad:** reglas por fila (RLS) en la base: cada rol solo recibe lo que le corresponde

| Perfil | Qué ve y qué hace |
|---|---|
| Administrador | Todo. En **Cuentas y accesos** da a cada cuenta su iglesia y su perfil. Recibe el aviso de quien dice ser del equipo principal |
| Obispo y coordinadores | Estadísticas de toda la red y de cada iglesia (números, sin fichas de personas), devocionales, eventos, la ruta y Conócenos; quitan y devuelven accesos |
| Pilar de red | Estadísticas e información de las iglesias, sin cambiar nada |
| Pastor y pastora | Todo lo de su iglesia; aceptan a los visitantes y nombran a su equipo. Uno y una por iglesia |
| Pilar de la iglesia | Todas las personas de su iglesia y sus estadísticas; acepta visitantes, asigna consolidador y líder de grupo |
| Colaborador de pilar | Lo mismo que su pilar, pero solo pasa asistencia |
| Consolidador | Acepta a los visitantes de su iglesia y acompaña a quienes acepta o le asignan; marca Ganar y Mi primer paso |
| Líder de grupo | Solo su grupo; marca Bautizo y Encuentro con fecha y hora |
| Colaborador de grupo | Lo mismo que su líder, pero solo pasa asistencia |
| Miembro | Su iglesia ya lo aceptó: ve a su pastor, su avance, el devocional, los eventos y su carnet |
| Visitante | Creó su cuenta y su iglesia todavía no lo acepta: devocional, eventos, la ruta, Conócenos y su carnet |

## El camino de una persona

1. Crea su cuenta y entra como **Visitante**. Si responde que es del equipo principal, al administrador le llega un aviso; hasta que confirme no tiene ningún acceso especial.
2. Lo primero que ve es a qué iglesia quiere pertenecer. Al elegirla les avisa al pastor, a los pilares y a los consolidadores de esa iglesia. Sigue como visitante y aparece solo en **Visitantes**.
3. Uno de ellos lo acepta: pasa a **Miembro** y aparece en **Discípulos**. Si lo acepta un consolidador, él lo acompaña; el pastor, el pilar o el administrador eligen quién. El pastor y el administrador también pueden darle su perfil de una vez.
4. Su consolidador marca **Ganar** y **Mi primer paso**.
5. Un pilar de la iglesia le asigna líder de grupo: entra a su **Grupo de alcance**.
6. El líder marca **Bautizo** y **Encuentro**. Se guarda la fecha y la hora del momento, y se pueden corregir.

## Estructura

```
web/                          → la app (lo que se publica)
  index.html  styles.css  app.js  datos.js  config.js  logo.png
supabase/schema.sql           → tablas, seguridad, cálculo de etapa/estatus y ruta oficial
supabase/02-seguridad.sql     → permisos estrictos y bitácora
supabase/03 … 09              → lo que se fue agregando, cada archivo sobre el anterior
supabase/actualizar.sql       → los archivos 03 al 09 en uno solo (lo genera unir.sh)
supabase/functions/admin-usuarios/index.ts → crea cuentas, cambia claves y envía avisos
.github/workflows/pages.yml   → publica web/ en GitHub Pages en cada cambio
```

## Puesta en marcha (una sola vez)

### 1. Base de datos
1. En Supabase abre tu proyecto → **SQL Editor** → *New query*.
2. Pega todo `supabase/schema.sql` y pulsa **Run**.
3. Haz lo mismo con `supabase/02-seguridad.sql`.
4. Y por último `supabase/actualizar.sql`, que trae todo lo demás. Al terminar dice *Listo: la base de datos está al día*.

Se pueden repetir sin perder datos, siempre en ese orden. Si vuelves a ejecutar uno, ejecuta también los que siguen.

Cuando la app necesita un código nuevo, el administrador lo ve en **Equipo**, con el botón para copiarlo.
Si cambias alguno de los archivos 03 al 09, corre `sh supabase/unir.sh` para rehacer `actualizar.sql`.

**Correo (opcional):** en **Edge Functions → Secrets** agrega `CORREO_USUARIO` (el Gmail de la red) y `CORREO_CLAVE`
(su contraseña de aplicación) y pon `CORREO_ACTIVO: true` en `web/config.js`. La clave nunca se escribe en GitHub.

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
Abre la página: como no hay usuarios, te pedirá crear el **administrador de la red**. Luego, en **Equipo**, ve de arriba
hacia abajo: obispo y coordinadores → pilares de red → iglesias → pastor y pastora. Cada pastor nombra a su equipo.
Todo eso también se puede hacer cuenta por cuenta en **Cuentas y accesos → Editar**.

## La ruta y los estatus
La ruta oficial ya viene cargada y se cambia en **Acomodar la ruta**, donde también se elige quién marca cada etapa:

- **Conecto:** Ganar · Mi primer paso · Grupo de alcance
- **Discípulo:** Bautizo · Grupo de conexión · Encuentro
- **Evangelizo:** FORMEC · Grupos Elitte · Entrenamientos Elitte y seminario · Elitte
- **Adoro / Sirvo:** por definir

La etapa actual y el estatus del carnet los calcula la base de datos sola cada vez que se registra un avance.
Quien dirige la red (administrador, obispo y coordinadores) no recorre la ruta: su carnet muestra su cargo.
