// ============================================================
//  Edge Function: admin-usuarios
//  Crea y edita los usuarios de la app (requiere la llave privada
//  de Supabase, por eso no puede ir en la página web).
//  Acciones:
//    bootstrap -> crea el primer administrador (solo si no hay usuarios)
//    registrar -> una persona crea su propia cuenta de MIEMBRO (sin cargo ni acceso a datos)
//    guardar   -> crea o edita un usuario (admin: todos; pastor: líderes de su iglesia)
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const DOMINIO = Deno.env.get("DOMINIO_USUARIOS") ?? "rgr.local";
const ROLES = ["ADMIN", "SUPERVISOR", "PASTOR", "LIDER", "MIEMBRO"];
// Registros permitidos por hora: por conexión (alcanza para un evento con el mismo wifi) y en total
const MAX_POR_CONEXION = 60, MAX_TOTAL = 500;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Siempre respondemos 200 con {ok} o {error} para que la app lea el mensaje
const responder = (cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });

const txt = (v: unknown) => String(v ?? "").trim();
const correo = (usuario: string) => `${usuario}@${DOMINIO}`;

function validarUsuario(u: string) {
  if (!/^[a-z0-9._-]{3,}$/.test(u)) throw new Error("Usuario inválido: mínimo 3 caracteres, sin espacios ni acentos");
}
function validarClave(c: string, usuario: string) {
  if (c.length < 8) throw new Error("La clave debe tener al menos 8 caracteres");
  if (!/[a-z]/i.test(c) || !/[0-9]/.test(c)) throw new Error("La clave debe combinar letras y números");
  if (c.toLowerCase().includes(usuario)) throw new Error("La clave no puede contener el nombre de usuario");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const d = await req.json();

    /* ---------- Primer administrador ---------- */
    if (d.accion === "bootstrap") {
      const { count, error: e0 } = await sb.from("usuarios").select("id", { count: "exact", head: true });
      if (e0) throw e0;
      if (count && count > 0) throw new Error("Ya existe un administrador. Inicia sesión.");
      const usuario = txt(d.usuario).toLowerCase();
      const clave = String(d.clave ?? "");
      validarUsuario(usuario);
      validarClave(clave, usuario);
      if (!txt(d.nombre)) throw new Error("El nombre es obligatorio");
      const { data: creado, error: e1 } = await sb.auth.admin.createUser({ email: correo(usuario), password: clave, email_confirm: true });
      if (e1) throw e1;
      const { error: e2 } = await sb.from("usuarios").insert({
        id: creado.user.id, usuario, nombre: txt(d.nombre), rol: "ADMIN", debe_cambiar: false, activo: true,
      });
      if (e2) { await sb.auth.admin.deleteUser(creado.user.id); throw e2; }
      return responder({ ok: true });
    }

    /* ---------- Registro abierto de miembros ---------- */
    if (d.accion === "registrar") {
      const usuario = txt(d.usuario).toLowerCase();
      const clave = String(d.clave ?? "");
      const nombres = txt(d.nombres).slice(0, 80), apellidos = txt(d.apellidos).slice(0, 80);
      if (!nombres || !apellidos) throw new Error("Escribe tu nombre y apellido");
      if (d.acepta !== true) throw new Error("Debes aceptar el uso de tus datos");
      validarUsuario(usuario);
      if (usuario.length > 40) throw new Error("El usuario es demasiado largo");
      validarClave(clave, usuario);

      const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "desconocida";
      const huella = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("rgr|" + ip));
      const origen = Array.from(new Uint8Array(huella)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
      const desde = new Date(Date.now() - 3600_000).toISOString();
      await sb.from("registros_intentos").delete().lt("fecha", desde);
      const total = await sb.from("registros_intentos").select("id", { count: "exact", head: true });
      const mios = await sb.from("registros_intentos").select("id", { count: "exact", head: true }).eq("origen", origen);
      if (total.error || mios.error) throw new Error("El registro no está disponible en este momento");
      if ((mios.count ?? 0) >= MAX_POR_CONEXION || (total.count ?? 0) >= MAX_TOTAL) {
        throw new Error("Hay demasiados registros en este momento. Intenta dentro de una hora");
      }
      await sb.from("registros_intentos").insert({ origen });

      const { data: repetido } = await sb.from("usuarios").select("id").eq("usuario", usuario).maybeSingle();
      if (repetido) throw new Error("Ese usuario ya existe. Prueba con otro");
      const { data: creado, error: e1 } = await sb.auth.admin.createUser({ email: correo(usuario), password: clave, email_confirm: true });
      if (e1) throw e1;
      const { data: per, error: e2 } = await sb.from("personas")
        .insert({ nombres, apellidos, telefono: txt(d.telefono).slice(0, 30), origen: "app" }).select("id").single();
      if (e2) { await sb.auth.admin.deleteUser(creado.user.id); throw e2; }
      const { error: e3 } = await sb.from("usuarios").insert({
        id: creado.user.id, usuario, nombre: `${nombres} ${apellidos}`, rol: "MIEMBRO", persona_id: per.id,
        activo: true, debe_cambiar: false, modificado_por: creado.user.id,
      });
      if (e3) {
        await sb.from("personas").delete().eq("id", per.id);
        await sb.auth.admin.deleteUser(creado.user.id);
        throw e3;
      }
      return responder({ ok: true });
    }

    /* ---------- Quién llama ---------- */
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: quien } = await sb.auth.getUser(token);
    if (!quien?.user) throw new Error("Tu sesión expiró, vuelve a entrar");
    const { data: yo } = await sb.from("usuarios").select("*").eq("id", quien.user.id).maybeSingle();
    if (!yo || !yo.activo || !["ADMIN", "PASTOR"].includes(yo.rol)) throw new Error("No tienes permiso para esta acción");

    if (d.accion !== "guardar") throw new Error("Acción no válida");

    /* ---------- Crear / editar usuario ---------- */
    const usuario = txt(d.usuario).toLowerCase();
    validarUsuario(usuario);
    const nombre = txt(d.nombre);
    if (!nombre) throw new Error("El nombre es obligatorio");

    const { data: repetido } = await sb.from("usuarios").select("id").eq("usuario", usuario).maybeSingle();
    if (repetido && repetido.id !== d.id) throw new Error("Ese usuario ya existe");

    let ex: Record<string, any> | null = null;
    if (d.id) {
      const r = await sb.from("usuarios").select("*").eq("id", d.id).maybeSingle();
      ex = r.data;
      if (!ex) throw new Error("Usuario no encontrado");
    }

    let rol = d.rol, iglesia_id = d.iglesiaId || null, zona_id = d.zonaId || null;
    if (yo.rol === "PASTOR") {
      if (ex && (ex.iglesia_id !== yo.iglesia_id || (!["LIDER", "MIEMBRO"].includes(ex.rol) && ex.id !== yo.id))) throw new Error("No puedes editar este usuario");
      rol = ex && ex.id === yo.id ? "PASTOR" : d.rol === "MIEMBRO" ? "MIEMBRO" : "LIDER";
      iglesia_id = yo.iglesia_id;
      zona_id = null;
    }
    if (!ROLES.includes(rol)) throw new Error("Rol inválido");
    if (ex && ex.id === yo.id && rol !== yo.rol) throw new Error("No puedes cambiar tu propio rol");
    if (rol === "ADMIN") { iglesia_id = null; zona_id = null; }
    if (rol === "SUPERVISOR") { iglesia_id = null; if (!zona_id) throw new Error("El supervisor necesita una zona"); }
    if (rol === "PASTOR" || rol === "LIDER") { zona_id = null; if (!iglesia_id) throw new Error("Selecciona la iglesia"); }

    const activo = d.activo === undefined ? true : !!d.activo;
    if (ex && ex.id === yo.id && !activo) throw new Error("No puedes desactivar tu propio usuario");

    const clave = String(d.clave ?? "");
    if (clave) validarClave(clave, usuario);

    // La ficha vinculada decide qué red ve un líder: debe ser de su misma iglesia
    // Un miembro o un cargo de red conservan la ficha que ya tenían
    const conserva = ex && (ex.rol === "MIEMBRO" || ["ADMIN", "SUPERVISOR"].includes(rol));
    const persona_id = d.personaId || (conserva ? ex!.persona_id : null);
    if (rol === "MIEMBRO") {
      zona_id = null;
      if (!persona_id) throw new Error("Elige la ficha de esta persona");
      const { data: per } = await sb.from("personas").select("iglesia_id").eq("id", persona_id).maybeSingle();
      if (!per || (yo.rol === "PASTOR" && per.iglesia_id !== yo.iglesia_id)) throw new Error("La persona vinculada debe ser de la misma iglesia");
      iglesia_id = per.iglesia_id;
    } else if (persona_id && iglesia_id) {
      const { data: per } = await sb.from("personas").select("iglesia_id").eq("id", persona_id).maybeSingle();
      if (!per || per.iglesia_id !== iglesia_id) throw new Error("La persona vinculada debe ser de la misma iglesia");
    }

    const fila: Record<string, unknown> = { usuario, nombre, rol, iglesia_id, zona_id, persona_id, activo, modificado_por: yo.id };
    if (clave) fila.debe_cambiar = true;

    if (ex) {
      const cambios: Record<string, unknown> = { email: correo(usuario), ban_duration: activo ? "none" : "876000h" };
      if (clave) cambios.password = clave;
      const { error: e1 } = await sb.auth.admin.updateUserById(ex.id, cambios);
      if (e1) throw e1;
      const { error: e2 } = await sb.from("usuarios").update(fila).eq("id", ex.id);
      if (e2) throw e2;
    } else {
      if (!clave) throw new Error("Asigna una clave inicial");
      const { data: creado, error: e1 } = await sb.auth.admin.createUser({ email: correo(usuario), password: clave, email_confirm: true });
      if (e1) throw e1;
      const { error: e2 } = await sb.from("usuarios").insert({ id: creado.user.id, ...fila, debe_cambiar: true });
      if (e2) { await sb.auth.admin.deleteUser(creado.user.id); throw e2; }
    }
    return responder({ ok: true });
  } catch (e) {
    const msg = (e as { message?: string })?.message ?? String(e);
    return responder({ error: msg.includes("already been registered") ? "Ese usuario ya existe" : msg });
  }
});
