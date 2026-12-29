// ============================================================
//  Edge Function: admin-usuarios
//  Crea y edita los usuarios de la app (requiere la llave privada
//  de Supabase, por eso no puede ir en la página web).
//  Acciones:
//    bootstrap -> crea el primer administrador (solo si no hay usuarios)
//    registrar -> una persona crea su propia cuenta de MIEMBRO (sin cargo ni acceso a datos)
//    correo-enviar / correo-confirmar -> confirma el correo de una persona con un código
//    clave-pedir / clave-cambiar      -> recupera la clave con un código enviado a ese correo
//    correo-prueba -> el admin comprueba que los correos salen
//    clave-push -> llave pública para activar los avisos en un teléfono
//    despachar  -> envía a los teléfonos los avisos pendientes
//    guardar   -> crea o edita un usuario (admin: todos; pastor: miembros de su iglesia)
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const DOMINIO = Deno.env.get("DOMINIO_USUARIOS") ?? "rgr.local";
const ROLES = ["ADMIN", "SUPERVISOR", "PASTOR", "MIEMBRO"];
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
   Correos (desde el Gmail de la red, con sus datos en los Secrets)
     CORREO_USUARIO  la dirección de Gmail
     CORREO_CLAVE    su contraseña de aplicación de 16 letras
   ============================================================ */
const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const hayCorreo = () => !!env("CORREO_USUARIO") && !!env("CORREO_CLAVE");
const SIN_CORREO = "El envío de correos todavía no está activado. Pide una clave nueva a tu pastor o al administrador";
const htm = (t: string) => t.replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const validarCorreo = (c: string) => {
  if (c.length > 120 || !/^[^\s@<>",;:()\\]+@[^\s@<>",;:()\\]+\.[a-z]{2,}$/.test(c)) throw new Error("Ese correo no parece válido. Revísalo");
};

async function enviarCorreo(para: string, asunto: string, parrafos: string[], codigo = "") {
  const { default: nodemailer } = await import("npm:nodemailer@7.0.11");
  const puerto = Number(env("CORREO_PUERTO") || 465);
  const t = nodemailer.createTransport({
    host: env("CORREO_SERVIDOR") || "smtp.gmail.com", port: puerto, secure: puerto === 465,
    auth: { user: env("CORREO_USUARIO"), pass: env("CORREO_CLAVE").replace(/\s/g, "") },
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 20_000,
  });
  const fin = "Si no lo pediste tú, ignora este correo y no compartas el código con nadie.";
  try {
    await t.sendMail({
      from: { name: "Red Global Restauración", address: env("CORREO_USUARIO") }, to: para, subject: asunto,
      text: [parrafos[0], codigo, ...parrafos.slice(1), codigo ? fin : ""].filter(Boolean).join("\n\n"),
      html: `<div style="font-family:Arial,sans-serif;max-width:460px;margin:auto;color:#0f172a;font-size:16px;line-height:1.5">
        <div style="background:#0a0a0a;color:#ffffff;padding:18px 22px;border-bottom:4px solid #f97316;font-weight:bold">Red Global Restauración</div>
        <div style="padding:22px;border:1px solid #e2e8f0;border-top:0"><p style="margin-top:0">${htm(parrafos[0])}</p>
        ${codigo ? `<p style="font-size:32px;font-weight:bold;letter-spacing:6px;text-align:center;background:#fff7ed;padding:14px;margin:18px 0">${codigo}</p>` : ""}
        ${parrafos.slice(1).map((x) => `<p>${htm(x)}</p>`).join("")}
        ${codigo ? `<p style="color:#64748b;font-size:14px;margin-bottom:0">${fin}</p>` : ""}</div></div>`,
    });
  } finally { t.close(); }
}

function codigoNuevo() {
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= 4_294_000_000); // evita favorecer algunos números
  return String(n[0] % 1_000_000).padStart(6, "0");
}
// Huella con la llave privada: sin ella no se puede adivinar el código aunque alguien vea la tabla
async function huellaCodigo(usuario: string, tipo: string, codigo: string) {
  const k = await crypto.subtle.importKey("raw", utf8(env("SUPABASE_SERVICE_ROLE_KEY")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return a64(new Uint8Array(await crypto.subtle.sign("HMAC", k, utf8(`${usuario}|${tipo}|${codigo}`))));
}
async function mandarCodigo(sb: any, u: { id: string; usuario: string }, tipo: "correo" | "clave", para: string) {
  const codigo = codigoNuevo();
  const { data, error } = await sb.rpc("crear_codigo", { p_usuario: u.id, p_tipo: tipo, p_correo: para, p_huella: await huellaCodigo(u.id, tipo, codigo) });
  if (error) throw new Error("Falta ejecutar 05-correo.sql en Supabase");
  if (!data) throw new Error("Ya se enviaron varios códigos. Espera una hora e intenta de nuevo");
  await enviarCorreo(para, `${codigo} es tu código de la Red Global Restauración`, [
    tipo === "clave" ? "Usa este código para crear una clave nueva:" : "Usa este código para confirmar tu correo:",
    `Tu usuario es: ${u.usuario}. El código vence en 15 minutos.`,
  ], codigo);
}
function explicarCorreo(e: any): Error {
  const m = String(e?.message ?? e);
  if (e?.code === "EAUTH" || /Invalid login|BadCredentials|Application-specific/i.test(m)) return new Error("Gmail rechazó la contraseña de aplicación. Revisa CORREO_USUARIO y CORREO_CLAVE");
  if (["ETIMEDOUT", "ECONNECTION", "ESOCKET", "EDNS"].includes(e?.code)) return new Error("No se pudo conectar con el servidor de correo. Intenta de nuevo en unos minutos");
  if (e?.code === "EENVELOPE") return new Error("Ese correo no existe o no acepta mensajes");
  return e instanceof Error ? e : new Error(m);
}
// Sigue trabajando después de responder, para que el tiempo de respuesta no revele si un usuario existe
function enSegundoPlano(p: Promise<unknown>) {
  const s = p.catch((e) => console.error("Correo no enviado:", (e as Error).message));
  const r = (globalThis as any).EdgeRuntime;
  return r?.waitUntil ? void r.waitUntil(s) : s;
}
// Se puede recuperar con el usuario o con el correo confirmado
async function buscarPorDato(sb: any, dato: string) {
  const { data, error } = await sb.from("usuarios").select("id, usuario, correo").eq("activo", true).neq("correo", "")
    .eq(dato.includes("@") ? "correo" : "usuario", dato).order("usuario").limit(20);
  if (error) throw new Error("Falta ejecutar 05-correo.sql en Supabase");
  return data as { id: string; usuario: string; correo: string }[];
}
async function huellaConexion(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "desconocida";
  const h = await crypto.subtle.digest("SHA-256", utf8("rgr|" + ip));
  return Array.from(new Uint8Array(h)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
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

      const origen = await huellaConexion(req);
      const desde = new Date(Date.now() - 3600_000).toISOString();
      await sb.from("registros_intentos").delete().lt("fecha", desde);
      const total = await sb.from("registros_intentos").select("id", { count: "exact", head: true }).not("origen", "like", "c:%");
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

    /* ---------- El reloj de la base pide enviar los avisos pendientes ---------- */
    if (d.accion === "despachar" && d.llave) {
      const { data } = await sb.from("config_privada").select("valor").eq("clave", "llave_reloj").maybeSingle();
      const huella = async (t: string) => a64(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(t))));
      if (!data?.valor || await huella(String(d.llave)) !== await huella(data.valor)) throw new Error("No tienes permiso para esta acción");
      return responder({ ok: true, enviados: await despachar(sb) });
    }

    /* ---------- Recuperar la clave (sin sesión) ---------- */
    if (d.accion === "clave-pedir" || d.accion === "clave-cambiar") {
      const dato = txt(d.dato).toLowerCase().slice(0, 120);
      if (!dato) throw new Error("Escribe tu usuario o tu correo");
      if (!hayCorreo()) throw new Error(SIN_CORREO);
      const origen = "c:" + await huellaConexion(req);
      await sb.from("registros_intentos").delete().lt("fecha", new Date(Date.now() - 3600_000).toISOString());
      const mios = await sb.from("registros_intentos").select("id", { count: "exact", head: true }).eq("origen", origen);
      if (mios.error || (mios.count ?? 0) >= 60) throw new Error("Hay demasiados intentos en este momento. Prueba dentro de una hora");
      await sb.from("registros_intentos").insert({ origen });

      if (d.accion === "clave-pedir") {
        await enSegundoPlano((async () => {
          const us = await buscarPorDato(sb, dato);
          if (us.length === 1) await mandarCodigo(sb, us[0], "clave", us[0].correo);
          else if (us.length > 1) {
            // Una familia puede compartir correo: se le recuerda qué usuarios tiene
            const ok = await sb.rpc("crear_codigo", { p_usuario: us[0].id, p_tipo: "clave", p_correo: dato, p_huella: "-" });
            if (ok.data) await enviarCorreo(dato, "Tus usuarios de la Red Global Restauración", [
              "Con este correo hay varios usuarios: " + us.map((x) => x.usuario).join(", ") + ".",
              "Vuelve a la app, toca “¿Olvidaste tu clave?” y escribe el usuario que quieres recuperar."]);
          }
        })());
        return responder({ ok: true });
      }

      const clave = String(d.clave ?? ""), us = await buscarPorDato(sb, dato);
      validarClave(clave, us.length === 1 ? us[0].usuario : dato);
      const malo = new Error("El código no es correcto o ya venció");
      if (us.length !== 1) throw malo;
      const { data: correoOk, error: e1 } = await sb.rpc("usar_codigo", { p_usuario: us[0].id, p_tipo: "clave", p_huella: await huellaCodigo(us[0].id, "clave", txt(d.codigo).replace(/\D/g, "")) });
      if (e1) throw e1;
      if (!correoOk) throw malo;
      const { error: e2 } = await sb.auth.admin.updateUserById(us[0].id, { password: clave });
      if (e2) throw e2;
      await sb.from("usuarios").update({ debe_cambiar: false, modificado_por: us[0].id }).eq("id", us[0].id);
      await enSegundoPlano(enviarCorreo(us[0].correo, "Tu clave fue cambiada", [
        `La clave del usuario ${us[0].usuario} se acaba de cambiar.`, "Si no fuiste tú, avisa de inmediato a tu pastor o al administrador."]));
      return responder({ ok: true, usuario: us[0].usuario });
    }

    /* ---------- Quién llama ---------- */
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: quien } = await sb.auth.getUser(token);
    if (!quien?.user) throw new Error("Tu sesión expiró, vuelve a entrar");
    const { data: yo } = await sb.from("usuarios").select("*").eq("id", quien.user.id).maybeSingle();
    if (!yo || !yo.activo) throw new Error("No tienes permiso para esta acción");

    if (d.accion === "clave-push") return responder({ ok: true, clave: (await llavesPush(sb)).publica });
    if (d.accion === "despachar") return responder({ ok: true, enviados: await despachar(sb) });

    /* ---------- Confirmar mi correo ---------- */
    if (d.accion === "correo-enviar") {
      const para = txt(d.correo).toLowerCase();
      validarCorreo(para);
      if (!hayCorreo()) throw new Error("El envío de correos todavía no está activado");
      // Se pide la clave: quien encuentre un teléfono abierto no puede poner su propio correo
      const prueba = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
      const { error: e1 } = await prueba.auth.signInWithPassword({ email: correo(yo.usuario), password: String(d.clave ?? "") });
      if (e1) throw new Error("Tu clave no es correcta");
      await prueba.auth.signOut({ scope: "local" }).catch(() => {});
      try { await mandarCodigo(sb, yo, "correo", para); } catch (e) { throw explicarCorreo(e); }
      return responder({ ok: true });
    }
    if (d.accion === "correo-confirmar") {
      const { data, error } = await sb.rpc("usar_codigo", { p_usuario: yo.id, p_tipo: "correo", p_huella: await huellaCodigo(yo.id, "correo", txt(d.codigo).replace(/\D/g, "")) });
      if (error) throw error;
      if (!data) throw new Error("El código no es correcto o ya venció");
      return responder({ ok: true, correo: data });
    }
    if (d.accion === "correo-prueba") {
      if (yo.rol !== "ADMIN") throw new Error("No tienes permiso para esta acción");
      if (!hayCorreo()) throw new Error("Faltan CORREO_USUARIO y CORREO_CLAVE en los Secrets de Supabase");
      try { await enviarCorreo(env("CORREO_USUARIO"), "Prueba de la Red Global Restauración", ["El envío de correos de la app funciona."]); } catch (e) { throw explicarCorreo(e); }
      return responder({ ok: true, para: env("CORREO_USUARIO") });
    }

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
      rol = ex && ex.id === yo.id ? "PASTOR" : "MIEMBRO";
      iglesia_id = yo.iglesia_id;
      zona_id = null;
    }
    if (!ROLES.includes(rol)) throw new Error("Rol inválido");
    if (ex?.principal && ex.id !== yo.id && !yo.principal) throw new Error("Es un administrador principal: solo otro principal puede cambiarlo");
    if (ex?.principal && rol !== "ADMIN") throw new Error("Quítale primero el cargo de administrador principal");
    if (ex && ex.id === yo.id && rol !== yo.rol) throw new Error("No puedes cambiar tu propio rol");
    if (rol === "ADMIN") { iglesia_id = null; zona_id = null; }
    if (rol === "SUPERVISOR") { iglesia_id = null; if (!zona_id) throw new Error("El supervisor necesita una zona"); }
    if (rol === "PASTOR") { zona_id = null; if (!iglesia_id) throw new Error("Selecciona la iglesia"); }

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
