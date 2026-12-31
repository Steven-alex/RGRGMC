# Red Global Restauración · Ruta de Discipulado

Sistema para llevar el discipulado de toda la red: iglesias, zonas, discípulos, su avance por la ruta
(Conecto → Discípulo → Evangelizo → Adoro → Sirvo), asistencia, grupos, devocionales, eventos, carnet
y estadísticas de crecimiento.

- **Base de datos y usuarios:** Supabase (PostgreSQL + Auth)
- **Página web:** archivos estáticos en `web/`, publicados con GitHub Pages
- **Seguridad:** reglas por fila (RLS) en la base: cada rol solo recibe lo que le corresponde

| Perfil | Qué ve y qué hace |
|---|---|
| Administrador | Todo. Recibe el aviso de quien dice ser del equipo principal y da los perfiles de obispo, coordinador, pilar de red y pastor |
| Obispo y coordinadores | Estadísticas de toda la red y de cada iglesia (números, sin fichas de personas), devocionales, eventos, la ruta y Conócenos; quitan y devuelven accesos |
| Pilar de red | Estadísticas e información de las iglesias, sin cambiar nada |
| Pastor y pastora | Todo lo de su iglesia; nombran a su equipo. Uno y una por iglesia |
| Pilar de la iglesia | Todas las personas de su iglesia y sus estadísticas; asigna consolidador y líder de grupo |
| Colaborador de pilar | Lo mismo que su pilar, pero solo pasa asistencia |
| Consolidador | Solo a quienes le asignan; marca Ganar y Mi primer paso |
| Líder de grupo | Solo su grupo; marca Bautizo y Encuentro con fecha y hora |
| Colaborador de grupo | Lo mismo que su líder, pero solo pasa asistencia |
| Miembro | Ya eligió su iglesia: ve a su pastor, su avance, el devocional, los eventos y su carnet |
| Visitante | Acaba de crear su cuenta: devocional, eventos, la ruta, Conócenos y su carnet |

## El camino de una persona

1. Crea su cuenta y entra como **Visitante**. Si responde que es del equipo principal, al administrador le llega un aviso; hasta que confirme no tiene ningún acceso especial.
2. En su perfil dice que quiere ser parte de la red y elige su iglesia: pasa a **Miembro**. Les avisa al pastor y a los pilares de esa iglesia.
3. Un pilar de la iglesia le asigna consolidador, que marca **Ganar** y **Mi primer paso**.
4. Un pilar de la iglesia le asigna líder de grupo: entra a su **Grupo de alcance**.
5. El líder marca **Bautizo** y **Encuentro**. Se guarda la fecha y la hora del momento, y se pueden corregir.

## Estructura

```
web/                          → la app (lo que se publica)
  index.html  styles.css  app.js  datos.js  config.js  logo.png
supabase/schema.sql           → tablas, seguridad, cálculo de etapa/estatus y ruta oficial
supabase/02-seguridad.sql     → permisos estrictos y bitácora
supabase/03 … 08              → lo que se fue agregando, cada archivo sobre el anterior
supabase/actualizar.sql       → los archivos 03 al 08 en uno solo (lo genera unir.sh)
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
Si cambias alguno de los archivos 03 al 08, corre `sh supabase/unir.sh` para rehacer `actualizar.sql`.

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

## La ruta y los estatus
La ruta oficial ya viene cargada y se cambia en **Acomodar la ruta**, donde también se elige quién marca cada etapa:

- **Conecto:** Ganar · Mi primer paso · Grupo de alcance
- **Discípulo:** Bautizo · Grupo de conexión · Encuentro
- **Evangelizo:** FORMEC · Grupos Elitte · Entrenamientos Elitte y seminario · Elitte
- **Adoro / Sirvo:** por definir

La etapa actual y el estatus del carnet los calcula la base de datos sola cada vez que se registra un avance.
Quien dirige la red (administrador, obispo y coordinadores) no recorre la ruta: su carnet muestra su cargo.
