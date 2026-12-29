// ============================================================
//  Edge Function: admin-usuarios
//  Crea y edita los usuarios de la app (requiere la llave privada
//  de Supabase, por eso no puede ir en la página web).
//  Acciones:
//    bootstrap -> crea el primer administrador (solo si no hay usuarios)
//    registrar -> una persona crea su propia cuenta de MIEMBRO (sin cargo ni acceso a datos)
//    clave-push -> llave pública para activar los avisos en un teléfono
//    despachar  -> envía a los teléfonos los avisos pendientes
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

/* ============================================================
   Avisos al teléfono (Web Push: RFC 8291 y VAPID, RFC 8292)
   ============================================================ */
const SITIO = "https://steven-alex.github.io/RGRGMC/";
const SERVICIOS = /^https:\/\/(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)\//;
const utf8 = (t: string) => new TextEncoder().encode(t);
const unir = (...p: Uint8Array[]) => {
  const r = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of p) { r.set(x, i); i += x.length; }
  return r;
};
const a64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const de64 = (t: string) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const P256 = { name: "ECDH", namedCurve: "P-256" }, FIRMA = { name: "ECDSA", namedCurve: "P-256" };

// La primera vez crea las llaves y las guarda en la base; después siempre usa las mismas
async function llavesPush(sb: any): Promise<{ publica: string; privada: CryptoKey }> {
  const leer = async () => {
    const { data, error } = await sb.from("config_privada").select("valor").eq("clave", "vapid").maybeSingle();
    if (error) throw new Error("Falta ejecutar 04-avisos-push.sql en Supabase");
    return data ? JSON.parse(data.valor) : null;
  };
  let v = await leer();
  if (!v) {
    const par = await crypto.subtle.generateKey(FIRMA, true, ["sign", "verify"]) as CryptoKeyPair;
    const nueva = {
      publica: a64(new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey))),
      privada: await crypto.subtle.exportKey("jwk", par.privateKey),
    };
    await sb.from("config_privada").upsert({ clave: "vapid", valor: JSON.stringify(nueva) }, { onConflict: "clave", ignoreDuplicates: true });
    v = await leer();
  }
  return { publica: v.publica, privada: await crypto.subtle.importKey("jwk", v.privada, FIRMA, false, ["sign"]) };
}

async function hkdf(sal: Uint8Array, clave: Uint8Array, info: Uint8Array, largo: number) {
  const k = await crypto.subtle.importKey("raw", clave, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: sal, info }, k, largo * 8));
}

// Cifra el aviso para que solo ese teléfono pueda leerlo
async function cifrar(texto: string, p256dh: string, auth: string) {
  const suya = de64(p256dh), sal = crypto.getRandomValues(new Uint8Array(16));
  const par = await crypto.subtle.generateKey(P256, true, ["deriveBits"]) as CryptoKeyPair;
  const mia = new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey));
  const publica = await crypto.subtle.importKey("raw", suya, P256, false, []);
  const comun = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: publica }, par.privateKey, 256));
  const ikm = await hkdf(de64(auth), comun, unir(utf8("WebPush: info\0"), suya, mia), 32);
  const llave = await crypto.subtle.importKey("raw", await hkdf(sal, ikm, utf8("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(sal, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, llave, unir(utf8(texto), new Uint8Array([2]))));
  return unir(sal, new Uint8Array([0, 0, 16, 0, mia.length]), mia, cifrado);
}

async function despachar(sb: any) {
  const llaves = await llavesPush(sb);
  const firmas: Record<string, Promise<string>> = {};
  const firma = (origen: string) => firmas[origen] ??= (async () => {
    const t = a64(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" }))) + "." +
      a64(utf8(JSON.stringify({ aud: origen, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SITIO })));
    return t + "." + a64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, llaves.privada, utf8(t))));
  })();
  const limite = Date.now() + 50_000, vencidas: number[] = [];
  let enviados = 0;
  while (Date.now() < limite) {
    const { data, error } = await sb.rpc("tomar_avisos", { cuantos: 300 });
    if (error) throw error;
    const filas = (data ?? []).filter((x: any) => x.endpoint && SERVICIOS.test(x.endpoint));
    for (let i = 0; i < filas.length; i += 40) {
      await Promise.all(filas.slice(i, i + 40).map(async (x: any) => {
        try {
          const cuerpo = await cifrar(JSON.stringify({ id: x.aviso_id, tipo: x.tipo, titulo: x.titulo, texto: x.texto }), x.p256dh, x.auth);
          const r = await fetch(x.endpoint, {
            method: "POST", body: cuerpo, redirect: "error", signal: AbortSignal.timeout(10_000),
            headers: {
              "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm", TTL: "86400", Urgency: "high",
              Authorization: `vapid t=${await firma(new URL(x.endpoint).origin)}, k=${llaves.publica}`,
            },
          });
          await r.body?.cancel();
          if (r.ok) enviados++;
          else if (r.status === 404 || r.status === 410) vencidas.push(x.suscripcion_id);
          else console.error("Aviso no entregado", r.status);
        } catch (e) { console.error("Aviso no entregado", (e as Error).message); }
      }));
    }
    if (!data?.length || (data[0].tomados ?? 0) < 300) break;
  }
  if (vencidas.length) await sb.from("push_suscripciones").delete().in("id", vencidas);
  return enviados;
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
    if (!yo || !yo.activo) throw new Error("No tienes permiso para esta acción");

    if (d.accion === "clave-push") return responder({ ok: true, clave: (await llavesPush(sb)).publica });
    if (d.accion === "despachar") return responder({ ok: true, enviados: await despachar(sb) });

    if (!["ADMIN", "PASTOR"].includes(yo.rol)) throw new Error("No tienes permiso para esta acción");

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
