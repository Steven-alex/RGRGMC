/* =============================================================
   CAPA DE DATOS · Supabase
   La interfaz (app.js) llama a api(accion, datos) igual que en la
   versión de Apps Script; aquí cada acción se resuelve contra
   Supabase. La seguridad real está en la base (RLS): cada usuario
   solo recibe las filas que su rol le permite ver.
   ============================================================= */
if (!window.CONFIG || !CONFIG.SUPABASE_URL || /TU-PROYECTO/.test(CONFIG.SUPABASE_URL)) {
  document.addEventListener('DOMContentLoaded', () => {
    document.body.innerHTML = '<div style="font-family:system-ui;max-width:520px;margin:60px auto;padding:20px;line-height:1.5">' +
      '<h2>Falta configurar Supabase</h2><p>Abre <b>config.js</b> y coloca la URL y la llave pública (anon) de tu proyecto de Supabase.</p></div>';
  });
  throw new Error('config.js sin configurar');
}

const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
const DOMINIO = CONFIG.DOMINIO_USUARIOS || 'rgr.local';
let YO = null;   // fila de usuarios del que inició sesión
let CFG = null;  // catálogos: pilares, etapas, perfiles, hitos, zonas, iglesias

/* ---------- utilidades ---------- */
const aCamel = s => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
function camel(o){
  if (Array.isArray(o)) return o.map(camel);
  if (!o || typeof o !== 'object') return o;
  const r = {}; for (const k in o) r[aCamel(k)] = o[k]; return r;
}
const txt = v => String(v ?? '').trim();
function fmt(d){ return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }
const hoy = () => fmt(new Date());
const hace = n => fmt(new Date(Date.now() - n * 864e5));
const nombreDe = p => p ? (txt(p.nombres) + ' ' + txt(p.apellidos)).trim() : '';
const porOrdenD = (a, b) => Number(a.orden || 0) - Number(b.orden || 0);
const porNombreD = (a, b) => a.nombreCompleto.localeCompare(b.nombreCompleto, 'es');
const mapaDe = arr => Object.fromEntries(arr.map(x => [x.id, x]));

const COLS = {
  zonas:    ['nombre','descripcion','activo'],
  iglesias: ['nombre','zona_id','ciudad','direccion','telefono','activo'],
  pilares:  ['nombre','descripcion','color','orden','activo'],
  etapas:   ['pilar_id','nombre','descripcion','orden','lecciones','activo'],
  perfiles: ['nombre','descripcion','color','orden','etapa_requerida_id','criterio','activo'],
  hitos:    ['nombre','orden','activo'],
  eventos:  ['titulo','descripcion','fecha','hora','hora_fin','lugar','iglesia_id','publicado'],
  devocionales: ['fecha','titulo','cita','versiculo','contenido','oracion','autor','publicado'],
  programas: ['nombre','descripcion','direccion','telefono','enlace','orden','activo'],
  personas: ['iglesia_id','nombres','apellidos','cedula','sexo','fecha_nacimiento','telefono','email','direccion','fecha_ingreso','discipulador_id','perfil_id','perfil_manual','estado','notas']
};
// Convierte el objeto del formulario (camelCase) a una fila de la tabla (snake_case)
function fila(o, columnas){
  const r = {};
  columnas.forEach(c => {
    let v = o[aCamel(c)];
    if (v === undefined) return;
    if (typeof v === 'string') v = v.trim();
    if (c === 'orden') v = Number(v) || 0;
    else if (c === 'lecciones') v = (v === '' || v === null) ? null : Number(v);
    else if (v === '' && (/_id$/.test(c) || /^fecha/.test(c) || /^hora/.test(c))) v = null;
    r[c] = v;
  });
  return r;
}

function fallo(e){
  const m = (e && e.message) || String(e);
  if (/row-level security/i.test(m)) return new Error('No tienes permiso para esta acción');
  if (/personas_cedula_uk/.test(m)) return new Error('Esa cédula ya está registrada en la red');
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return new Error('Sin conexión. Revisa tu internet e intenta de nuevo');
  if (/JWT expired|invalid JWT|refresh_token/i.test(m)) return new Error('SESION');
  return new Error(m);
}
async function q(promesa){ const { data, error } = await promesa; if (error) throw fallo(error); return data; }

// Trae todas las filas visibles (Supabase entrega máximo 1000 por consulta)
async function todos(tabla, cols, filtrar){
  let out = [], i = 0;
  for (;;) {
    let x = sb.from(tabla).select(cols || '*').order('id').range(i, i + 999);
    if (filtrar) x = filtrar(x);
    const d = await q(x);
    out = out.concat(d);
    if (d.length < 1000) break;
    i += 1000;
  }
  return camel(out);
}

const faltaSQL = e => /Could not find the|does not exist|schema cache/i.test(e.message || '') ? new Error('Falta ejecutar los códigos SQL pendientes en Supabase (03-miembros, 04-avisos-push y 06-contenido)') : fallo(e);
// Pide enviar a los teléfonos los avisos pendientes, sin hacer esperar a la persona
const despachar = () => { funcionUsuarios('despachar', {}).catch(() => {}); };
async function rpc(fn, args){ const { data, error } = await sb.rpc(fn, args); if (error) throw faltaSQL(error); return data; }

async function funcionUsuarios(accion, d){
  const { data, error } = await sb.functions.invoke('admin-usuarios', { body: { accion, ...d } });
  if (error) throw new Error('No se pudo contactar el servicio de usuarios. Revisa que la Edge Function "admin-usuarios" esté publicada.');
  if (data && data.error) throw new Error(data.error);
  return data;
}

/* ---------- sesión y configuración ---------- */
async function cargarYo(){
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const r = await q(sb.from('usuarios').select('*').eq('id', session.user.id).maybeSingle());
  if (!r || !r.activo) { await sb.auth.signOut(); return null; }
  YO = camel(r);
  return YO;
}
async function cargarConfig(){
  const [pilares, etapas, perfiles, hitos, zonas, iglesias] =
    await Promise.all(['pilares','etapas','perfiles','hitos','zonas','iglesias'].map(t => todos(t)));
  CFG = { pilares: pilares.sort(porOrdenD), etapas: etapas.sort(porOrdenD), perfiles: perfiles.sort(porOrdenD), hitos: hitos.sort(porOrdenD), zonas, iglesias };
  return CFG;
}
function publico(u){
  return { id:u.id, usuario:u.usuario, nombre:u.nombre, rol:u.rol, iglesiaId:u.iglesiaId, zonaId:u.zonaId, personaId:u.personaId, debeCambiar:u.debeCambiar === true, correo:u.correo };
}
function exigir(...roles){ if (!YO || !roles.includes(YO.rol)) throw new Error('No tienes permiso para esta acción'); }

/* ---------- personas visibles (con caché corta) ---------- */
let _cachePer = null;
async function personasVisibles(){
  if (_cachePer && Date.now() - _cachePer.t < 20000) return _cachePer.d;
  const d = await todos('personas');
  _cachePer = { t: Date.now(), d };
  return d;
}
function invalidar(){ _cachePer = null; }
// En listas y estadísticas el líder no se ve a sí mismo, solo a su red
function sinMiPersona(ps){ return YO.rol === 'LIDER' ? ps.filter(p => p.id !== YO.personaId) : ps; }

function mapas(personas){
  return { igl: mapaDe(CFG.iglesias), zon: mapaDe(CFG.zonas), et: mapaDe(CFG.etapas), pil: mapaDe(CFG.pilares), pf: mapaDe(CFG.perfiles), per: mapaDe(personas || []) };
}
function enriquecer(p, m){
  const e = m.et[p.etapaActualId], pl = e ? m.pil[e.pilarId] : null, pf = m.pf[p.perfilId];
  return Object.assign({}, p, {
    nombreCompleto: nombreDe(p),
    iglesiaNombre: (m.igl[p.iglesiaId] || {}).nombre || '',
    etapaNombre: e ? e.nombre : '', pilarId: pl ? pl.id : '', pilarNombre: pl ? pl.nombre : '', pilarColor: pl ? pl.color : '#94a3b8',
    perfilNombre: pf ? pf.nombre : '', perfilColor: pf ? pf.color : '#94a3b8',
    discipuladorNombre: nombreDe(m.per[p.discipuladorId])
  });
}
function descendientes(raiz, personas){
  const hijos = {};
  personas.forEach(p => { if (p.discipuladorId) (hijos[p.discipuladorId] = hijos[p.discipuladorId] || []).push(p.id); });
  const set = new Set(), pila = (hijos[raiz] || []).slice();
  while (pila.length) { const id = pila.pop(); if (set.has(id) || id === raiz) continue; set.add(id); (hijos[id] || []).forEach(h => pila.push(h)); }
  return set;
}
function ruta(){
  const r = [];
  CFG.pilares.filter(p => p.activo).sort(porOrdenD).forEach(p =>
    CFG.etapas.filter(e => e.activo && e.pilarId === p.id).sort(porOrdenD).forEach(e => r.push(e)));
  return r;
}

/* =============================================================
   ACCIONES
   ============================================================= */
const ACC = {
  /* ----- sesión ----- */
  async sesion(){
    const u = await cargarYo();
    if (!u) throw new Error('SESION');
    return { usuario: publico(u), config: await cargarConfig() };
  },
  async login(d){
    const usuario = txt(d.usuario).toLowerCase();
    const { error } = await sb.auth.signInWithPassword({ email: usuario + '@' + DOMINIO, password: d.clave || '' });
    if (error) throw new Error(/Failed to fetch/i.test(error.message) ? 'Sin conexión' : 'Usuario o clave incorrectos');
    const u = await cargarYo();
    if (!u) throw new Error('Tu usuario está desactivado');
    sb.rpc('registrar_acceso').then(() => {});
    return { usuario: publico(u), config: await cargarConfig() };
  },
  async logout(){ await sb.auth.signOut({ scope: 'local' }); YO = null; invalidar(); return true; },
  async hayUsuarios(){ return await q(sb.rpc('hay_usuarios')); },
  async crearAdmin(d){ await funcionUsuarios('bootstrap', d); return ACC.login({ usuario: d.usuario, clave: d.clave }); },
  async registrar(d){
    if (d.clave !== d.repite) throw new Error('Las claves no coinciden');
    await funcionUsuarios('registrar', d);
    return ACC.login({ usuario: d.usuario, clave: d.clave });
  },
  async pedirCodigoClave(d){ await funcionUsuarios('clave-pedir', { dato: d.dato }); return true; },
  async recuperarClave(d){
    if (d.clave !== d.repite) throw new Error('Las claves no coinciden');
    const r = await funcionUsuarios('clave-cambiar', { dato: d.dato, codigo: d.codigo, clave: d.clave });
    const s = await ACC.login({ usuario: r.usuario, clave: d.clave });
    await sb.auth.signOut({ scope: 'others' }); // cierra la sesión de quien estuviera usando la clave vieja
    return s;
  },
  async enviarCodigoCorreo(d){ await funcionUsuarios('correo-enviar', { correo: d.correo, clave: d.clave }); return true; },
  async confirmarCorreo(d){ const r = await funcionUsuarios('correo-confirmar', { codigo: d.codigo }); await cargarYo(); return r.correo; },
  async probarCorreo(){ exigir('ADMIN'); return (await funcionUsuarios('correo-prueba', {})).para; },
  async cambiarClave(d){
    const { error } = await sb.auth.signInWithPassword({ email: YO.usuario + '@' + DOMINIO, password: d.actual || '' });
    if (error) throw new Error('La clave actual no es correcta');
    const nueva = String(d.nueva || '');
    if (nueva.length < 8) throw new Error('La nueva clave debe tener al menos 8 caracteres');
    if (!/[a-z]/i.test(nueva) || !/[0-9]/.test(nueva)) throw new Error('La clave debe combinar letras y números');
    if (nueva.toLowerCase().includes(YO.usuario)) throw new Error('La clave no puede contener tu usuario');
    if (nueva === d.actual) throw new Error('La nueva clave debe ser distinta de la actual');
    const r = await sb.auth.updateUser({ password: d.nueva });
    if (r.error) throw fallo(r.error);
    await q(sb.rpc('marcar_clave_cambiada'));
    await sb.auth.signOut({ scope: 'others' }); // cierra la sesión en los demás dispositivos
    YO.debeCambiar = false;
    return true;
  },

  /* ----- configuración (solo admin) ----- */
  guardarPilar:   d => guardarCatalogo('pilares', d),
  guardarEtapa:   d => guardarCatalogo('etapas', d),
  guardarPerfil:  d => guardarCatalogo('perfiles', d),
  guardarHito:    d => guardarCatalogo('hitos', d),
  guardarZona:    d => guardarCatalogo('zonas', d),
  guardarIglesia: d => guardarCatalogo('iglesias', d),
  async recalcularTodo(){ exigir('ADMIN'); invalidar(); return { personas: await q(sb.rpc('recalcular_todo')) }; },

  /* ----- usuarios ----- */
  async listarUsuarios(){
    exigir('ADMIN', 'PASTOR');
    let us = await todos('usuarios');
    if (YO.rol === 'PASTOR') us = us.filter(x => x.iglesiaId === YO.iglesiaId && (x.rol === 'LIDER' || x.rol === 'MIEMBRO' || x.id === YO.id));
    const m = mapas(await personasVisibles());
    return us.map(x => Object.assign(publico(x), {
      activo: x.activo === true, ultimoAcceso: x.ultimoAcceso,
      iglesiaNombre: (m.igl[x.iglesiaId] || {}).nombre || '', zonaNombre: (m.zon[x.zonaId] || {}).nombre || '',
      personaNombre: nombreDe(m.per[x.personaId])
    })).sort((a, b) => String(a.nombre).localeCompare(b.nombre, 'es'));
  },
  async guardarUsuario(d){ exigir('ADMIN', 'PASTOR'); await funcionUsuarios('guardar', d); return ACC.listarUsuarios(); },

  /* ----- mi perfil y carnet ----- */
  async miFicha(){ return rpc('mi_ficha'); },
  async guardarMiPerfil(d){ const f = await rpc('guardar_mi_perfil', { d }); await cargarYo(); invalidar(); return f; },
  async crearMiFicha(){ const f = await rpc('crear_mi_ficha'); await cargarYo(); invalidar(); return f; },
  async iglesiasPublicas(){ return rpc('iglesias_publicas'); },
  async elegirIglesia(d){ const f = await rpc('elegir_iglesia', { ig: d.id }); despachar(); await cargarYo(); return f; },
  async subirFoto(d){
    const nombre = d.personaId + '.jpg';
    const { error } = await sb.storage.from('fotos').upload(nombre, d.blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '0' });
    if (error) throw /bucket/i.test(error.message) ? new Error('Falta ejecutar 03-miembros.sql en Supabase') : fallo(error);
    await rpc('marcar_foto', { pid: d.personaId });
    invalidar();
    return true;
  },
  async foto(d){
    const { data, error } = await sb.storage.from('fotos').download(d.personaId + '.jpg');
    if (error) throw fallo(error);
    return data;
  },

  /* ----- avisos ----- */
  async notificaciones(){ return camel(await q(sb.from('notificaciones').select('*').order('id', { ascending: false }).limit(40))); },
  async leerNotificaciones(d){ await q(sb.from('notificaciones').update({ leida: true }).in('id', d.ids)); return true; },

  async clavePush(){ return (await funcionUsuarios('clave-push', {})).clave; },
  async guardarPush(d){ await rpc('guardar_push', { p_endpoint: d.endpoint, p_p256dh: d.keys.p256dh, p_auth: d.keys.auth }); return true; },
  async quitarPush(d){ await rpc('quitar_push', { p_endpoint: d.endpoint }); return true; },

  /* ----- personas nuevas por atender ----- */
  async listarNuevos(){
    exigir('ADMIN', 'SUPERVISOR', 'PASTOR');
    invalidar();
    const todas = await personasVisibles(), m = mapas(todas);
    if (todas.length && todas[0].atendida === undefined) throw new Error('Falta ejecutar 03-miembros.sql en Supabase');
    const us = YO.rol === 'SUPERVISOR' ? [] : await todos('usuarios', 'id,persona_id,rol,activo');
    const lideres = new Set(us.filter(u => u.activo && u.personaId && (u.rol === 'LIDER' || u.rol === 'PASTOR')).map(u => u.personaId));
    const nuevos = todas.filter(p => p.atendida === false).map(p => enriquecer(p, m)).sort((a, b) => a.creado < b.creado ? 1 : -1);
    const igs = new Set(nuevos.map(p => p.iglesiaId));
    const equipo = todas.filter(p => igs.has(p.iglesiaId) && p.atendida !== false && p.estado !== 'Inactivo')
      .map(p => ({ id: p.id, nombre: nombreDe(p), iglesiaId: p.iglesiaId, lider: lideres.has(p.id), origen: p.origen }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return { nuevos, equipo };
  },
  async asignarNuevo(d){ await rpc('asignar_nuevo', { pid: d.id, lider: d.liderId, etapa: d.etapaId || null }); despachar(); invalidar(); return true; },
  async rechazarNuevo(d){ await rpc('rechazar_nuevo', { pid: d.id }); despachar(); invalidar(); return true; },
  async vincularFicha(d){ await rpc('vincular_ficha', { nueva: d.id, existente: d.existenteId }); despachar(); invalidar(); return true; },

  /* ----- eventos ----- */
  async eventos(d){
    let x = sb.from('eventos').select('*').limit(100);
    x = d.pasados ? x.lt('fecha', hoy()).order('fecha', { ascending: false }) : x.gte('fecha', hoy()).order('fecha').order('hora', { nullsFirst: true });
    const { data, error } = await x;
    if (error) throw faltaSQL(error);
    const igs = mapaDe(await rpc('iglesias_publicas'));
    return camel(data).map(e => Object.assign(e, {
      iglesiaNombre: e.iglesiaId ? (igs[e.iglesiaId] || {}).nombre || '' : 'Toda la red',
      editable: YO.rol === 'ADMIN' || (YO.rol === 'PASTOR' && e.iglesiaId === YO.iglesiaId)
    }));
  },
  async guardarEvento(d){
    exigir('ADMIN', 'PASTOR');
    const f = fila(d, COLS.eventos);
    if (!f.titulo) throw new Error('El título es obligatorio');
    if (!f.fecha) throw new Error('La fecha es obligatoria');
    if (YO.rol === 'PASTOR') f.iglesia_id = YO.iglesiaId;
    const { data, error } = await (d.id ? sb.from('eventos').update(f).eq('id', d.id) : sb.from('eventos').insert(f)).select('id').single();
    if (error) throw faltaSQL(error);
    if (!d.avisar || !f.publicado) return { avisados: null };
    const avisados = await rpc('avisar_evento', { eid: data.id });
    despachar();
    return { avisados };
  },
  async eliminarEvento(d){ await q(sb.from('eventos').delete().eq('id', d.id)); return true; },

  /* ----- devocional diario ----- */
  async devocionales(){
    const { data, error } = await sb.from('devocionales').select('*').order('fecha', { ascending: false }).limit(60);
    if (error) throw faltaSQL(error);
    return camel(data);
  },
  async guardarDevocional(d){
    exigir('ADMIN');
    const f = fila(d, COLS.devocionales);
    if (!f.fecha) throw new Error('La fecha es obligatoria');
    if (!f.titulo) throw new Error('El título es obligatorio');
    if (!f.contenido) throw new Error('Escribe la reflexión');
    const { error } = await (d.id ? sb.from('devocionales').update(f).eq('id', d.id) : sb.from('devocionales').insert(f));
    if (error) throw /devocionales_fecha_key/.test(error.message) ? new Error('Ya hay un devocional para esa fecha. Elige otro día') : faltaSQL(error);
    const n = await rpc('publicar_devocional');
    if (n) despachar();
    return n;
  },
  async eliminarDevocional(d){ exigir('ADMIN'); await q(sb.from('devocionales').delete().eq('id', d.id)); return true; },

  /* ----- Conócenos (funciona sin sesión) ----- */
  async infoRed(){
    const [t, p] = await Promise.all([sb.from('red_info').select('*'), sb.from('programas').select('*').order('orden').order('nombre')]);
    if (t.error || p.error) throw faltaSQL(t.error || p.error);
    return { textos: Object.fromEntries(t.data.map(x => [x.clave, x.texto])), programas: p.data };
  },
  async guardarInfo(d){ exigir('ADMIN'); await q(sb.from('red_info').upsert({ clave: d.clave, texto: txt(d.texto) })); return true; },
  async guardarPrograma(d){
    exigir('ADMIN');
    const f = fila(d, COLS.programas);
    if (!f.nombre) throw new Error('El nombre es obligatorio');
    if (f.enlace && !/^https?:\/\//i.test(f.enlace)) f.enlace = 'https://' + f.enlace.replace(/^@/, 'instagram.com/');
    if (d.id) await q(sb.from('programas').update(f).eq('id', d.id)); else await q(sb.from('programas').insert(f));
    return true;
  },

  /* ----- seguridad (solo admin) ----- */
  async bitacora(d){
    exigir('ADMIN');
    let x = sb.from('bitacora').select('*').order('id', { ascending: false }).limit(200);
    if (d.tabla) x = x.eq('tabla', d.tabla);
    if (d.operacion) x = x.eq('operacion', d.operacion);
    const { data, error } = await x;
    if (error) throw /bitacora/.test(error.message) ? new Error('Falta ejecutar 02-seguridad.sql en Supabase') : fallo(error);
    return camel(data);
  },
  async respaldo(){
    exigir('ADMIN');
    const tablas = ['zonas','iglesias','pilares','etapas','perfiles','hitos','personas','usuarios','avances','asistencias','hitos_persona','eventos','devocionales','programas'];
    const r = { generado: new Date().toISOString(), tablas: {} };
    for (const t of tablas) r.tablas[t] = await todos(t);
    return r;
  },

  /* ----- discípulos ----- */
  async listarPersonas(d){
    const todas = await personasVisibles(), m = mapas(todas);
    let ps = sinMiPersona(todas);
    if (d.zonaId) ps = ps.filter(p => (m.igl[p.iglesiaId] || {}).zonaId === d.zonaId);
    if (d.iglesiaId) ps = ps.filter(p => p.iglesiaId === d.iglesiaId);
    if (d.etapaId) ps = ps.filter(p => p.etapaActualId === d.etapaId);
    if (d.pilarId) ps = ps.filter(p => (m.et[p.etapaActualId] || {}).pilarId === d.pilarId);
    if (d.sinIniciar) ps = ps.filter(p => !p.etapaActualId);
    if (d.perfilId) ps = ps.filter(p => p.perfilId === d.perfilId);
    if (d.estado) ps = ps.filter(p => (p.estado || 'Activo') === d.estado);
    if (d.discipuladorId) ps = ps.filter(p => p.discipuladorId === d.discipuladorId);
    const t = txt(d.texto).toLowerCase();
    if (t) ps = ps.filter(p => [p.nombres, p.apellidos, p.cedula, p.telefono, p.email, p.codigo].join(' ').toLowerCase().includes(t));
    return ps.map(p => enriquecer(p, m)).sort(porNombreD);
  },
  async opcionesPersonas(d){
    let ps = await personasVisibles();
    if (d.iglesiaId) ps = ps.filter(p => p.iglesiaId === d.iglesiaId);
    ps = ps.filter(p => p.estado !== 'Inactivo' && p.id !== d.excluirId);
    return ps.map(p => ({ id: p.id, nombre: nombreDe(p) })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  },
  async obtenerPersona(d){
    const todas = await personasVisibles(), m = mapas(todas), p = m.per[d.id];
    if (!p) throw new Error('No tienes acceso a esta persona');
    const [avances, asistencias, hitos] = await Promise.all([
      todos('avances', '*', x => x.eq('persona_id', d.id)),
      q(sb.from('asistencias').select('*').eq('persona_id', d.id).order('fecha', { ascending: false }).limit(200)).then(camel),
      todos('hitos_persona', '*', x => x.eq('persona_id', d.id))
    ]);
    const d90 = hace(90), a90 = asistencias.filter(a => a.fecha >= d90);
    return {
      persona: enriquecer(p, m), avances, asistencias: asistencias.slice(0, 80), hitos,
      directos: todas.filter(x => x.discipuladorId === p.id).map(x => enriquecer(x, m)).sort(porNombreD),
      tamRed: descendientes(p.id, todas).size,
      asistencia90: { total: a90.length, presentes: a90.filter(a => a.presente === true).length }
    };
  },
  async guardarPersona(d){
    if (!txt(d.nombres)) throw new Error('El nombre es obligatorio');
    const todas = await personasVisibles();
    const ex = d.id ? todas.find(p => p.id === d.id) : null;
    if (d.id && !ex) throw new Error('No tienes acceso a esta persona');
    const datos = Object.assign({}, d);
    if (YO.rol === 'PASTOR' || YO.rol === 'LIDER') datos.iglesiaId = ex ? ex.iglesiaId : YO.iglesiaId;
    if (!datos.iglesiaId) throw new Error('Selecciona la iglesia');
    if (YO.rol === 'LIDER' && !datos.discipuladorId) datos.discipuladorId = YO.personaId;
    const ced = txt(datos.cedula);
    if (ced) {
      const dup = await q(sb.rpc('cedula_registrada', { ced, excluir: d.id || null }));
      if (dup) throw new Error('La cédula ' + ced + ' ya está registrada: ' + dup);
    }
    const f = fila(datos, COLS.personas);
    if (!f.fecha_ingreso) f.fecha_ingreso = ex ? ex.fechaIngreso : hoy();
    if (!f.estado) f.estado = 'Activo';
    if (YO.rol === 'LIDER') { delete f.perfil_manual; delete f.perfil_id; }
    else { f.perfil_manual = !!d.perfilManual; if (!f.perfil_manual) delete f.perfil_id; }
    invalidar();
    if (ex) { await q(sb.from('personas').update(f).eq('id', ex.id)); if (f.discipulador_id && f.discipulador_id !== ex.discipuladorId) despachar(); return { id: ex.id }; }
    const r = await q(sb.from('personas').insert(f).select('id').single());
    return { id: r.id };
  },

  /* ----- avance en la ruta ----- */
  async guardarAvance(d){
    const ex = camel(await q(sb.from('avances').select('*').eq('persona_id', d.personaId).eq('etapa_id', d.etapaId).maybeSingle()));
    const estado = d.estado === 'Completado' ? 'Completado' : 'En curso';
    const lec = d.leccionesHechas !== undefined ? d.leccionesHechas : (ex ? ex.leccionesHechas : null);
    await q(sb.from('avances').upsert({
      persona_id: d.personaId, etapa_id: d.etapaId, estado,
      fecha_inicio: d.fechaInicio || (ex && ex.fechaInicio) || hoy(),
      fecha_fin: estado === 'Completado' ? (d.fechaFin || (ex && ex.fechaFin) || hoy()) : null,
      lecciones_hechas: (lec === '' || lec === null || lec === undefined) ? null : Number(lec),
      observacion: d.observacion !== undefined ? txt(d.observacion) : (ex ? ex.observacion : '')
    }, { onConflict: 'persona_id,etapa_id' }));
    invalidar();
    return ACC.obtenerPersona({ id: d.personaId });
  },
  async eliminarAvance(d){
    const a = await q(sb.from('avances').select('persona_id').eq('id', d.id).maybeSingle());
    if (!a) throw new Error('Registro no encontrado');
    await q(sb.from('avances').delete().eq('id', d.id));
    invalidar();
    return ACC.obtenerPersona({ id: a.persona_id });
  },

  /* ----- hitos ----- */
  async guardarHitoPersona(d){
    await q(sb.from('hitos_persona').upsert({ persona_id: d.personaId, hito_id: d.hitoId, fecha: d.fecha || hoy(), nota: txt(d.nota) }, { onConflict: 'persona_id,hito_id' }));
    return ACC.obtenerPersona({ id: d.personaId });
  },
  async eliminarHitoPersona(d){
    const h = await q(sb.from('hitos_persona').select('persona_id').eq('id', d.id).maybeSingle());
    if (!h) throw new Error('Registro no encontrado');
    await q(sb.from('hitos_persona').delete().eq('id', d.id));
    return ACC.obtenerPersona({ id: h.persona_id });
  },

  /* ----- asistencia ----- */
  async asistenciaDelDia(d){
    if (!d.fecha || !d.tipo) throw new Error('Indica fecha y tipo');
    const todas = await personasVisibles(), m = mapas(todas);
    let ps = sinMiPersona(todas).filter(p => p.estado !== 'Inactivo');
    if (d.iglesiaId) ps = ps.filter(p => p.iglesiaId === d.iglesiaId);
    if (d.etapaId) ps = ps.filter(p => p.etapaActualId === d.etapaId);
    if (d.discipuladorId) ps = ps.filter(p => p.discipuladorId === d.discipuladorId);
    const ids = new Set(ps.map(p => p.id)), marcas = {};
    (await todos('asistencias', 'id,persona_id,presente', x => x.eq('fecha', d.fecha).eq('tipo', d.tipo)))
      .forEach(a => { if (ids.has(a.personaId)) marcas[a.personaId] = a.presente === true; });
    return { personas: ps.map(p => enriquecer(p, m)).sort(porNombreD), marcas };
  },
  async registrarAsistencia(d){
    if (!d.fecha || !d.tipo) throw new Error('Indica fecha y tipo');
    const vis = mapaDe(await personasVisibles());
    const filas = (d.registros || []).filter(r => vis[r.personaId]).map(r => ({
      persona_id: r.personaId, iglesia_id: vis[r.personaId].iglesiaId, fecha: d.fecha, tipo: d.tipo,
      etapa_id: vis[r.personaId].etapaActualId || null, presente: !!r.presente
    }));
    for (let i = 0; i < filas.length; i += 500)
      await q(sb.from('asistencias').upsert(filas.slice(i, i + 500), { onConflict: 'persona_id,fecha,tipo' }));
    return { guardados: filas.length };
  },

  /* ----- estadísticas ----- */
  async estadisticas(d){
    const todas = await personasVisibles();
    // Quienes se registraron y nadie ha atendido aún no cuentan en las estadísticas
    let ps = sinMiPersona(todas).filter(p => p.atendida !== false && p.iglesiaId);
    const iglMap = mapaDe(CFG.iglesias);
    if (d.zonaId) ps = ps.filter(p => (iglMap[p.iglesiaId] || {}).zonaId === d.zonaId);
    if (d.iglesiaId) ps = ps.filter(p => p.iglesiaId === d.iglesiaId);
    const ids = new Set(ps.map(p => p.id));
    const d30 = hace(30), d60 = hace(60), d90 = hace(90), mesAct = hoy().slice(0, 7);
    const [avAll, asAll, hpAll] = await Promise.all([
      todos('avances', 'id,persona_id,etapa_id,estado,fecha_inicio,fecha_fin'),
      todos('asistencias', 'id,persona_id,fecha,presente', x => x.gte('fecha', d60)),
      todos('hitos_persona', 'id,persona_id,hito_id,fecha')
    ]);
    const avs = avAll.filter(a => ids.has(a.personaId)), asis = asAll.filter(a => ids.has(a.personaId)), hp = hpAll.filter(h => ids.has(h.personaId));
    const activos = ps.filter(p => p.estado !== 'Inactivo');
    const R = ruta(), idx = {}; R.forEach((e, i) => idx[e.id] = i);
    const pilMap = mapaDe(CFG.pilares), etMap = mapaDe(CFG.etapas), perMap = mapaDe(todas);
    const pilares = CFG.pilares.filter(p => p.activo).sort(porOrdenD);
    const mes = f => String(f || '').slice(0, 7);

    const asis30 = asis.filter(a => a.fecha >= d30), pres30 = asis30.filter(a => a.presente).length;
    const discipuladores = new Set(activos.map(p => p.discipuladorId).filter(Boolean));

    const porEtapa = R.map(e => { const pl = pilMap[e.pilarId] || {}; return { id: e.id, nombre: e.nombre, pilarId: e.pilarId, pilar: pl.nombre, color: pl.color, total: 0 }; });
    const pe = mapaDe(porEtapa); let sinIniciar = 0;
    activos.forEach(p => { if (pe[p.etapaActualId]) pe[p.etapaActualId].total++; else sinIniciar++; });

    const maxIdx = {};
    const subir = (pid, i) => { if (i !== undefined && (maxIdx[pid] === undefined || i > maxIdx[pid])) maxIdx[pid] = i; };
    avs.forEach(a => subir(a.personaId, idx[a.etapaId]));
    activos.forEach(p => subir(p.id, idx[p.etapaActualId]));
    const porPilar = pilares.map(pl => {
      const primero = R.findIndex(e => e.pilarId === pl.id);
      return { id: pl.id, nombre: pl.nombre, color: pl.color,
        actual: porEtapa.filter(e => e.pilarId === pl.id).reduce((s, e) => s + e.total, 0),
        alcanzaron: primero < 0 ? 0 : activos.filter(p => maxIdx[p.id] !== undefined && maxIdx[p.id] >= primero).length,
        etapas: R.filter(e => e.pilarId === pl.id).length };
    });

    const perfiles = CFG.perfiles.filter(x => x.activo).sort(porOrdenD);
    const porPerfil = perfiles.map(pf => ({ id: pf.id, nombre: pf.nombre, color: pf.color, total: activos.filter(p => p.perfilId === pf.id).length }));
    const sinPerfil = activos.filter(p => !perfiles.some(pf => pf.id === p.perfilId)).length;
    if (sinPerfil) porPerfil.push({ id: '', nombre: 'Sin perfil', color: '#94a3b8', total: sinPerfil });

    const ahora = new Date(), meses = [];
    for (let i = 11; i >= 0; i--) meses.push(fmt(new Date(ahora.getFullYear(), ahora.getMonth() - i, 1)).slice(0, 7));
    const crecimiento = meses.map(m => ({
      mes: m,
      nuevos: ps.filter(p => mes(p.fechaIngreso) === m).length,
      completadas: avs.filter(a => a.estado === 'Completado' && mes(a.fechaFin) === m).length,
      acumulado: ps.filter(p => mes(p.fechaIngreso) && mes(p.fechaIngreso) <= m).length
    }));

    const semanas = [];
    for (let i = 7; i >= 0; i--) {
      const fin = new Date(ahora.getTime() - i * 7 * 864e5), ini = new Date(fin.getTime() - 6 * 864e5), a = fmt(ini), b = fmt(fin);
      const reg = asis.filter(x => x.fecha >= a && x.fecha <= b), pr = reg.filter(x => x.presente).length;
      semanas.push({ desde: a, hasta: b, registros: reg.length, presentes: pr, pct: reg.length ? Math.round(pr * 100 / reg.length) : null });
    }

    const anio = String(ahora.getFullYear());
    const hitos = CFG.hitos.filter(h => h.activo).sort(porOrdenD).map(h => {
      const r = hp.filter(x => x.hitoId === h.id);
      return { nombre: h.nombre, total: r.length, anio: r.filter(x => String(x.fecha).slice(0, 4) === anio).length };
    });

    const ultAsis = {}, ultAv = {};
    asis.forEach(a => { if (a.presente && (!ultAsis[a.personaId] || a.fecha > ultAsis[a.personaId])) ultAsis[a.personaId] = a.fecha; });
    avs.forEach(a => { const f = a.fechaFin || a.fechaInicio; if (f && (!ultAv[a.personaId] || f > ultAv[a.personaId])) ultAv[a.personaId] = f; });
    const riesgoTodos = activos.filter(p => (!ultAsis[p.id] || ultAsis[p.id] < d30) && (!ultAv[p.id] || ultAv[p.id] < d60) && String(p.fechaIngreso || '') < d30);
    const riesgoIds = new Set(riesgoTodos.map(p => p.id));
    const riesgo = riesgoTodos.map(p => ({
      id: p.id, nombre: nombreDe(p), iglesia: (iglMap[p.iglesiaId] || {}).nombre || '',
      etapa: (etMap[p.etapaActualId] || {}).nombre || 'Sin iniciar', discipulador: nombreDe(perMap[p.discipuladorId]),
      ultimaAsistencia: ultAsis[p.id] || '', ultimoAvance: ultAv[p.id] || ''
    })).sort((a, b) => (a.ultimaAsistencia || '') < (b.ultimaAsistencia || '') ? -1 : 1).slice(0, 50);

    let iglesiasV = CFG.iglesias.slice();
    if (d.zonaId) iglesiasV = iglesiasV.filter(i => i.zonaId === d.zonaId);
    if (d.iglesiaId) iglesiasV = iglesiasV.filter(i => i.id === d.iglesiaId);
    const porIglesia = YO.rol === 'LIDER' ? [] : iglesiasV.map(i => {
      const pi = ps.filter(p => p.iglesiaId === i.id), s = new Set(pi.map(p => p.id));
      const as = asis30.filter(a => s.has(a.personaId)), pr = as.filter(a => a.presente).length;
      return { id: i.id, nombre: i.nombre, total: pi.length, activos: pi.filter(p => p.estado !== 'Inactivo').length,
        nuevosMes: pi.filter(p => mes(p.fechaIngreso) === mesAct).length,
        completadas90: avs.filter(a => s.has(a.personaId) && a.estado === 'Completado' && a.fechaFin >= d90).length,
        asistencia: as.length ? Math.round(pr * 100 / as.length) : null,
        riesgo: pi.filter(p => riesgoIds.has(p.id)).length };
    }).sort((a, b) => b.activos - a.activos);

    return {
      kpi: {
        total: ps.length, activos: activos.length,
        nuevosMes: ps.filter(p => mes(p.fechaIngreso) === mesAct).length,
        completadas90: avs.filter(a => a.estado === 'Completado' && a.fechaFin >= d90).length,
        asistencia30: asis30.length ? Math.round(pres30 * 100 / asis30.length) : null,
        discipuladores: discipuladores.size,
        ratio: discipuladores.size ? Math.round(activos.length / discipuladores.size * 10) / 10 : 0,
        riesgo: riesgoTodos.length, sinIniciar
      },
      porEtapa, sinIniciar, porPilar, porPerfil, crecimiento, semanas, hitos, riesgo, porIglesia
    };
  }
};

async function guardarCatalogo(t, d){
  exigir('ADMIN');
  const f = fila(d, COLS[t]);
  if (!f.nombre) throw new Error('El nombre es obligatorio');
  if (t === 'etapas' && !f.pilar_id) throw new Error('Selecciona el pilar');
  if (t === 'perfiles' && !f.criterio) f.criterio = 'completa';
  if (d.id) await q(sb.from(t).update(f).eq('id', d.id));
  else await q(sb.from(t).insert(f));
  invalidar();
  return cargarConfig();
}
