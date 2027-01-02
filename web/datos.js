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
  etapas:   ['pilar_id','nombre','descripcion','orden','lecciones','responsable','activo'],
  perfiles: ['nombre','descripcion','color','orden','etapa_requerida_id','criterio','activo'],
  hitos:    ['nombre','orden','activo'],
  eventos:  ['titulo','descripcion','fecha','hora','hora_fin','lugar','iglesia_id','publicado'],
  grupos:   ['iglesia_id','tipo','nombre','lider_id','colaborador_id','dia','hora','lugar','activo'],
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
    else if (v === '' && (c === 'responsable' || /_id$/.test(c) || /^fecha/.test(c) || /^hora/.test(c))) v = null;
    r[c] = v;
  });
  return r;
}

const SIN_RED = 'Sin conexión. Revisa tu internet e intenta de nuevo';
function fallo(e){
  const m = (e && e.message) || String(e);
  if (/row-level security/i.test(m)) return new Error('No tienes permiso para esta acción');
  if (/personas_cedula_uk/.test(m)) return new Error('Esa cédula ya está registrada en la red');
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return new Error(SIN_RED);
  if (/JWT expired|invalid JWT|refresh_token/i.test(m)) return new Error('SESION');
  return new Error(m);
}
async function q(promesa){ const { data, error } = await promesa; if (error) throw fallo(error); return data; }

// Trae todas las filas visibles (Supabase entrega máximo 1000 por consulta)
async function todos(tabla, cols, filtrar, orden){
  let out = [], i = 0;
  for (;;) {
    let x = sb.from(tabla).select(cols || '*').order(orden || 'id').range(i, i + 999);
    if (filtrar) x = filtrar(x);
    const d = await q(x);
    out = out.concat(d);
    if (d.length < 1000) break;
    i += 1000;
  }
  return camel(out);
}

const faltaSQL = e => /Could not find the|does not exist|schema cache/i.test(e.message || '') ? new Error('Falta actualizar la base de datos. El administrador lo ve en Equipo') : fallo(e);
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
let _equipo = {}; // nombres del equipo por iglesia
let FUNCION = null; // si la función admin-usuarios está al día: se revisa aparte, una vez por visita
const puedeYo = (...c) => c.some(x => YO.caps.includes(x));
const publicoYo = u => Object.assign(publico(u), u.perm, { caps: u.caps, base: u.base });
const alDia = () => YO.base >= 8; // la base ya tiene el orden nuevo
const BASE = 9; // la versión de la base que necesita esta app
async function cargarYo(conConfig){
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  // Todo se pide a la vez: cada consulta que espera a otra es un viaje más hasta la base.
  // Al entrar, también las personas: las usa la primera pantalla de casi todos
  if (conConfig) personasVisibles().catch(() => {});
  const [r, { data }, v] = await Promise.all([q(sb.from('usuarios').select('*').eq('id', session.user.id).maybeSingle()), sb.rpc('mis_permisos'), sb.rpc('version_base'), conConfig ? cargarConfig() : null]);
  if (!r || !r.activo) { await sb.auth.signOut(); return null; }
  YO = camel(r);
  // Cargos y grupos de quien entró. Si la base aún no los tiene, funciona con el rol de antes
  YO.base = v.data || 0;
  YO.perm = data || { cargos: YO.rol === 'LIDER' ? [{ cargo:'CONSOLIDADOR' }] : [], grupos: 0, principal: false, recibe: ['ADMIN','PASTOR'].includes(YO.rol) };
  const cs = YO.perm.cargos.map(c => c.cargo), dir = cs.includes('OBISPO') || cs.includes('COORDINADOR');
  // DIRECCION: obispo y coordinadores. GESTIONA: ellos y el administrador (ruta, Conócenos, devocionales y eventos)
  YO.caps = [...new Set([YO.rol, ...cs, YO.perm.grupos && 'LIDER_GRUPO', YO.perm.colabora && 'COLAB_GRUPO', YO.perm.recibe && 'RECIBE', dir && 'DIRECCION', (dir || YO.rol === 'ADMIN') && 'GESTIONA'].filter(Boolean))];
  _equipo = {};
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
function exigir(...roles){ if (!YO || !puedeYo(...roles)) throw new Error('No tienes permiso para esta acción'); }

/* ---------- personas visibles (con caché corta) ---------- */
let _cachePer = null;
async function personasVisibles(){
  if (_cachePer && Date.now() - _cachePer.t < 60000) return _cachePer.d;
  const c = _cachePer = { t: Date.now(), d: todos('personas') };
  c.d.then(v => { c.v = v; }, () => { if (_cachePer === c) _cachePer = null; });
  return c.d;
}
function invalidar(){ _cachePer = null; }
// Para las cuentas basta el nombre, el sexo y el teléfono: la red completa pesa mucho más
const personasBreves = () => _cachePer && Date.now() - _cachePer.t < 60000 ? _cachePer.d : todos('personas', 'id,nombres,apellidos,sexo,telefono' + (alDia() ? ',atendida' : ''));
// Todavía no es miembro: no ha elegido iglesia, o su iglesia no lo ha aceptado
const esVisitante = p => !p.iglesiaId || p.atendida === false;
// En listas y estadísticas el líder no se ve a sí mismo, solo a su red
function sinMiPersona(ps){ return YO.rol === 'LIDER' ? ps.filter(p => p.id !== YO.personaId) : ps; }

// La misma regla que aplica la base: sirve para mostrar u ocultar botones
function editable(p){
  if (YO.rol === 'ADMIN') return true;
  if (YO.rol === 'PASTOR' && p.iglesiaId === YO.iglesiaId) return true;
  if (p.id === YO.personaId) return false;
  if (alDia()) return puedeYo('OBRERO_LOCAL') && p.iglesiaId === YO.iglesiaId;
  return YO.perm.cargos.some(c => (c.cargo === 'OBRERO_RED' && c.pilarId === p.pilarRutaId) || (c.cargo === 'OBRERO_LOCAL' && c.pilarId === p.pilarRutaId && p.iglesiaId === YO.iglesiaId)
    || (c.cargo === 'CONSOLIDADOR' && p.discipuladorId === YO.personaId));
}
// El consolidador solo marca sus etapas a quienes le asignaron
const consolida = p => alDia() && puedeYo('CONSOLIDADOR') && p.id !== YO.personaId && p.discipuladorId === YO.personaId;
async function equipoDe(ig){
  if (!_equipo[ig]) _equipo[ig] = rpc('equipo_iglesia', { ig }).catch(e => { delete _equipo[ig]; throw e; });
  return _equipo[ig];
}

function mapas(personas){
  return { igl: mapaDe(CFG.iglesias), zon: mapaDe(CFG.zonas), et: mapaDe(CFG.etapas), pil: mapaDe(CFG.pilares), pf: mapaDe(CFG.perfiles), per: mapaDe(personas || []) };
}
function enriquecer(p, m){
  const e = m.et[p.etapaActualId], pl = e ? m.pil[e.pilarId] : null, pf = m.pf[p.perfilId];
  return Object.assign({}, p, {
    nombreCompleto: nombreDe(p),
    iglesiaNombre: (m.igl[p.iglesiaId] || {}).nombre || '',
    pilarRutaId: p.pilarId, etapaNombre: e ? e.nombre : '', pilarId: pl ? pl.id : '', pilarNombre: pl ? pl.nombre : '', pilarColor: pl ? pl.color : '#94a3b8',
    perfilNombre: pf ? pf.nombre : '', perfilColor: pf ? pf.color : '#94a3b8',
    discipuladorNombre: nombreDe(m.per[p.discipuladorId]) || (p.discipuladorId && p.discipuladorId === YO.personaId ? YO.nombre : '')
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
    const u = await cargarYo(true);
    if (!u) throw new Error('SESION');
    return { usuario: publicoYo(u), config: CFG };
  },
  async login(d){
    const usuario = txt(d.usuario).toLowerCase();
    const { error } = await sb.auth.signInWithPassword({ email: usuario + '@' + DOMINIO, password: d.clave || '' });
    if (error) throw new Error(/Failed to fetch/i.test(error.message) ? SIN_RED : 'Usuario o clave incorrectos');
    const u = await cargarYo(true);
    if (!u) throw new Error('Tu usuario está desactivado');
    sb.rpc('registrar_acceso').then(() => {});
    return { usuario: publicoYo(u), config: CFG };
  },
  async versionBase(){ const { data } = await sb.rpc('version_base'); return data || 0; },
  // null: a esta cuenta le quitaron el acceso
  async misPermisos(){ const { data, error } = await sb.rpc('mis_permisos'); if (error) throw error; return data; },
  // Primero se olvida todo aquí: si otra persona entra enseguida, lo que falte de esta salida no la toca
  async logout(){ YO = null; invalidar(); await sb.auth.signOut({ scope: 'local' }); return true; },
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

  /* ----- configuración ----- */
  guardarPilar:   d => guardarCatalogo('pilares', d),
  guardarEtapa:   d => guardarCatalogo('etapas', d),
  guardarPerfil:  d => guardarCatalogo('perfiles', d),
  guardarHito:    d => guardarCatalogo('hitos', d),
  guardarZona:    d => guardarCatalogo('zonas', d),
  guardarIglesia: d => guardarCatalogo('iglesias', d),
  async recalcularTodo(){ exigir('GESTIONA'); invalidar(); return { personas: await q(sb.rpc('recalcular_todo')) }; },

  /* ----- usuarios ----- */
  async listarUsuarios(){
    const us = await cuentas();
    return puedeYo('GESTIONA') ? us : us.filter(x => x.iglesiaId === YO.iglesiaId && (x.rol === 'LIDER' || x.rol === 'MIEMBRO' || x.id === YO.id));
  },
  async guardarUsuario(d){ exigir('ADMIN', 'PASTOR'); await funcionUsuarios('guardar', d); return ACC.listarUsuarios(); },

  /* ----- pantalla Equipo ----- */
  async estructura(){
    exigir('ADMIN', 'PASTOR');
    _equipo = {};
    const [usuarios, grupos, base] = await Promise.all([cuentas(), ACC.grupos().catch(() => []), YO.rol === 'ADMIN' && YO.base < BASE ? ACC.versionBase() : YO.base]);
    return { usuarios, grupos, estado: { base: base >= BASE } };
  },
  // La función al día rechaza el rol antiguo; la anterior pide la iglesia. En ningún caso crea nada
  async funcionAlDia(){
    const r = await sb.functions.invoke('admin-usuarios', { body: { accion: 'guardar', usuario: 'revision-version', nombre: 'x', rol: 'LIDER' } });
    return FUNCION = !r.error && !!r.data && r.data.error === 'Rol inválido';
  },
  async ponerCargo(d){
    const sin = (l, c, p) => l.filter(x => !(x.cargo === c && (x.pilarId || '') === (p || '')));
    if (d.antes) await rpc('guardar_cargos', { p_usuario: d.antes.id, p_cargos: sin(d.antes.cargos, d.cargo, d.pilarId) });
    try { await rpc('guardar_cargos', { p_usuario: d.usuario.id, p_cargos: [...d.usuario.cargos, { cargo: d.cargo, pilarId: d.pilarId }] }); }
    catch(e){ if (d.antes) await rpc('guardar_cargos', { p_usuario: d.antes.id, p_cargos: d.antes.cargos }).catch(() => {}); throw e; }
    despachar();
    return true;
  },
  async sacarCargo(d){ await rpc('guardar_cargos', { p_usuario: d.usuario.id, p_cargos: d.usuario.cargos.filter(x => !(x.cargo === d.cargo && (x.pilarId || '') === (d.pilarId || ''))) }); return true; },
  // Deja a la cuenta con ese perfil y en esa iglesia. Si era visitante, queda como miembro
  async darPerfil(d){
    await rpc('definir_perfil', { p_usuario: d.id, p_rol: d.rol, p_cargos: d.cargos, p_iglesia: d.iglesiaId || null, p_sexo: d.sexo || '' });
    despachar(); return true;
  },
  async fichaParaCuenta(d){ return rpc('ficha_para_cuenta', { p_nombres: txt(d.nombres), p_apellidos: txt(d.apellidos), p_iglesia: d.iglesiaId || null }); },
  async cambiarRol(d){ await rpc('cambiar_rol', { p_usuario: d.id, p_rol: d.rol, p_iglesia: d.iglesiaId || null, p_sexo: d.sexo || '' }); despachar(); return true; },
  async cambiarAcceso(d){ await rpc('cambiar_acceso', { p_usuario: d.id, p_activo: d.activo }); return true; },
  async pedirEquipo(d){ await rpc('pedir_equipo', { p_cargo: d.cargo }); despachar(); return true; },
  async descartarEquipo(d){ await rpc('descartar_equipo', { p_usuario: d.id }); return true; },
  async marcarPrincipal(d){ await rpc('marcar_principal', { p_usuario: d.id, valor: d.valor }); return true; },

  /* ----- mi perfil y carnet ----- */
  async miFicha(){ return rpc('mi_ficha'); },
  async guardarMiPerfil(d){ const f = await rpc('guardar_mi_perfil', { d }); await cargarYo(); invalidar(); return f; },
  async crearMiFicha(){ const f = await rpc('crear_mi_ficha'); await cargarYo(); invalidar(); return f; },
  async iglesiasPublicas(){ return rpc('iglesias_publicas'); },
  async elegirIglesia(d){ const f = await rpc('elegir_iglesia', { ig: d.id }); despachar(); return f; },
  async subirFoto(d){
    const nombre = d.personaId + '.jpg';
    const { error } = await sb.storage.from('fotos').upload(nombre, d.blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '0' });
    if (error) throw /bucket/i.test(error.message) ? new Error('Falta actualizar la base de datos. El administrador lo ve en Equipo') : fallo(error);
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

  /* ----- visitantes y por atender ----- */
  // Quienes todavía no son miembros: nadie los ha aceptado o no han elegido iglesia
  async listarVisitantes(){
    exigir('RECIBE');
    const admin = YO.rol === 'ADMIN', nombra = puedeYo('ADMIN', 'PASTOR');
    const [ps, us, cs] = await Promise.all([todos('personas', '*', x => admin ? x.or('atendida.eq.false,iglesia_id.is.null') : x.eq('atendida', false)),
      nombra ? todos('usuarios', 'id,persona_id,rol' + (alDia() ? ',pide_equipo' : '')) : [], nombra ? todos('cargos', 'usuario_id,cargo') : []]);
    const m = mapas(ps), de = Object.fromEntries(us.map(u => [u.personaId, u])), sirve = new Set(cs.filter(c => c.cargo !== 'DEVOCIONAL').map(c => c.usuarioId));
    // Quien ya sirve en la red, o dijo ser del equipo principal, se atiende en Equipo
    return ps.filter(p => { const u = de[p.id]; return p.enRuta !== false && !(u && (u.rol !== 'MIEMBRO' || sirve.has(u.id) || (u.pideEquipo && !p.iglesiaId))); })
      .map(p => Object.assign(enriquecer(p, m), { cuenta: nombra ? !!de[p.id] : p.origen === 'app' })).sort((a, b) => a.creado < b.creado ? 1 : -1);
  },
  async aceptarVisitante(d){
    await rpc('aceptar_visitante', { pid: d.id, p_iglesia: d.iglesiaId || null, p_lider: d.liderId || null, p_etapa: d.etapaId || null, p_rol: d.rol || 'MIEMBRO', p_cargos: d.cargos || [], p_sexo: d.sexo || '' });
    despachar(); return true;
  },
  async borrarVisitante(d){
    // La foto va primero: sin su ficha ya nadie podría quitarla
    if (d.foto) { const { error } = await sb.storage.from('fotos').remove([d.id + '.jpg']); if (error) throw new Error('No se pudo borrar su foto. Inténtalo otra vez'); }
    await rpc('borrar_visitante', { pid: d.id }); return true;
  },
  async fichasIglesia(d){
    // Las que cargó el equipo y todavía no tienen cuenta
    const [ps, con] = await Promise.all([personasVisibles(), puedeYo('ADMIN', 'PASTOR') ? todos('usuarios', 'persona_id').then(l => l.map(u => u.personaId)) : equipoDe(d.iglesiaId).then(l => l.map(x => x.id))]);
    return ps.filter(p => p.iglesiaId === d.iglesiaId && p.atendida !== false && p.origen === 'equipo' && !con.includes(p.id))
      .map(p => ({ id: p.id, nombre: nombreDe(p) })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  },

  // Lo que espera una decisión sobre quienes ya son miembros
  async listarNuevos(){
    exigir('ADMIN', 'PASTOR', 'OBRERO_LOCAL');
    const grupos = alDia() ? ACC.grupos() : Promise.resolve([]); grupos.catch(() => {});
    let [todas, pases, esperan] = await Promise.all([personasVisibles(), puedeYo('ADMIN', 'PASTOR') ? q(sb.from('pases').select('*').eq('estado', 'pendiente').order('creado')) : [], alDia() ? rpc('esperan_grupo').then(camel) : []]);
    if (pases.some(s => !todas.some(p => p.id === s.persona_id))){ invalidar(); todas = await personasVisibles(); }
    const m = mapas(todas), gs = esperan.length ? await grupos : [];
    pases = camel(pases).map(s => Object.assign(s, { nombre: nombreDe(m.per[s.personaId]), iglesiaNombre: (m.igl[(m.per[s.personaId] || {}).iglesiaId] || {}).nombre || '' }));
    // Quienes terminaron Mi primer paso esperan que un pilar les asigne líder de grupo
    esperan = esperan.map(p => Object.assign(p, { iglesiaNombre: (m.igl[p.iglesiaId] || {}).nombre || '', grupos: gs.filter(g => g.activo && g.tipo === 'ALCANCE' && g.liderId && g.iglesiaId === p.iglesiaId) }));
    return { pases, esperan };
  },

  async rechazarNuevo(d){ await rpc('rechazar_nuevo', { pid: d.id }); despachar(); invalidar(); return true; },
  async vincularFicha(d){ await rpc('vincular_ficha', { nueva: d.id, existente: d.existenteId }); despachar(); invalidar(); return true; },

  /* ----- equipo, pasos, seguimiento y grupos ----- */
  async equipo(d){ return equipoDe(d.iglesiaId); },
  async resolverPase(d){ await rpc('resolver_pase', { p_id: d.id, aprobar: d.aprobar, p_nota: txt(d.nota) }); despachar(); invalidar(); return true; },
  async guardarSeguimiento(d){
    await q(sb.from('seguimientos').insert({ persona_id: d.personaId, fecha: d.fecha || hoy(), tipo: d.tipo, contactada: !!d.contactada, nota: txt(d.nota) }));
    return ACC.obtenerPersona({ id: d.personaId });
  },
  async grupos(){
    const nuevo = alDia();
    const [{ data, error }, nom, mi] = await Promise.all([sb.from('grupos').select('*').order('nombre'), nuevo ? rpc('grupos_nombres').then(mapaDe) : null, nuevo ? q(sb.from('grupo_miembros').select('grupo_id').is('hasta', null)) : null]);
    if (error) throw faltaSQL(error);
    if (nuevo) {
      const igs = mapaDe(CFG.iglesias), cuenta = {};
      mi.forEach(x => cuenta[x.grupo_id] = (cuenta[x.grupo_id] || 0) + 1);
      return camel(data).map(g => Object.assign(g, { iglesiaNombre: (igs[g.iglesiaId] || {}).nombre || '', miembros: cuenta[g.id] || 0,
        liderNombre: (nom[g.id] || {}).lider || '', colaboradorNombre: (nom[g.id] || {}).colaborador || '' })).sort((a, b) => b.activo - a.activo);
    }
    const [per, mg] = await Promise.all([personasVisibles().then(mapaDe), q(sb.from('grupo_miembros').select('grupo_id').is('hasta', null))]), igs = mapaDe(CFG.iglesias), cuenta = {}, eq = {};
    mg.forEach(x => cuenta[x.grupo_id] = (cuenta[x.grupo_id] || 0) + 1);
    if (puedeYo('ADMIN', 'PASTOR', 'OBRERO_LOCAL')) await Promise.all([...new Set(data.map(g => g.iglesia_id))].map(async ig => { try { (await equipoDe(ig)).forEach(x => eq[x.id] = x.nombre); } catch(e){} }));
    return camel(data).map(g => Object.assign(g, { iglesiaNombre: (igs[g.iglesiaId] || {}).nombre || '', miembros: cuenta[g.id] || 0,
      liderNombre: g.liderId ? (g.liderId === YO.personaId ? YO.nombre : eq[g.liderId] || nombreDe(per[g.liderId]) || 'asignado') : '' })).sort((a, b) => b.activo - a.activo);
  },
  async grupoDetalle(d){ return rpc('grupo_detalle', { g: d.id }); },
  async guardarGrupo(d){
    const f = fila(d, COLS.grupos);
    if (!f.nombre) throw new Error('El nombre es obligatorio');
    if (!d.id && !f.iglesia_id) throw new Error('Selecciona la iglesia');
    if (d.id) { delete f.iglesia_id; delete f.tipo; }
    const r = await q((d.id ? sb.from('grupos').update(f).eq('id', d.id) : sb.from('grupos').insert(f)).select('id').single());
    despachar();
    return r.id;
  },
  async agregarAGrupo(d){ await rpc('agregar_a_grupo', { g: d.grupoId, pid: d.personaId }); despachar(); invalidar(); return true; },
  async agregarInvitado(d){ await rpc('agregar_invitado', { g: d.grupoId, p_nombres: txt(d.nombres), p_apellidos: txt(d.apellidos), p_telefono: txt(d.telefono) }); invalidar(); return true; },
  async invitadoAcepta(d){ await rpc('invitado_acepta', { pid: d.id }); despachar(); invalidar(); return true; },
  async quitarDeGrupo(d){ await rpc('quitar_de_grupo', { g: d.grupoId, pid: d.personaId }); invalidar(); return true; },
  async marcarPaso(d){ await rpc('marcar_paso', { pid: d.personaId, et: d.etapaId, p_fecha: d.fecha || null, p_hora: d.hora || null }); despachar(); invalidar(); return true; },
  async quitarPaso(d){ await rpc('quitar_paso', { pid: d.personaId, et: d.etapaId }); invalidar(); return true; },
  async guardarReunion(d){ return rpc('guardar_reunion', { g: d.grupoId, p_fecha: d.fecha, p_tema: txt(d.tema), p_novedades: txt(d.novedades), p_presentes: d.presentes }); },

  /* ----- eventos ----- */
  async eventos(d){
    let x = sb.from('eventos').select('*').limit(100);
    x = d.pasados ? x.lt('fecha', hoy()).order('fecha', { ascending: false }) : x.gte('fecha', hoy()).order('fecha').order('hora', { nullsFirst: true });
    const [{ data, error }, ip] = await Promise.all([x, rpc('iglesias_publicas')]);
    if (error) throw faltaSQL(error);
    const igs = mapaDe(ip);
    return camel(data).map(e => Object.assign(e, {
      iglesiaNombre: e.iglesiaId ? (igs[e.iglesiaId] || {}).nombre || '' : 'Toda la red',
      editable: puedeYo('GESTIONA') || (YO.rol === 'PASTOR' && e.iglesiaId === YO.iglesiaId)
    }));
  },
  async guardarEvento(d){
    exigir('GESTIONA', 'PASTOR');
    const f = fila(d, COLS.eventos);
    if (!f.titulo) throw new Error('El título es obligatorio');
    if (!f.fecha) throw new Error('La fecha es obligatoria');
    if (!puedeYo('GESTIONA')) f.iglesia_id = YO.iglesiaId;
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
    exigir('GESTIONA', 'DEVOCIONAL');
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
  async eliminarDevocional(d){ exigir('GESTIONA', 'DEVOCIONAL'); await q(sb.from('devocionales').delete().eq('id', d.id)); return true; },

  /* ----- Conócenos (funciona sin sesión) ----- */
  async infoRed(){
    const [t, p] = await Promise.all([sb.from('red_info').select('*'), sb.from('programas').select('*').order('orden').order('nombre')]);
    if (t.error || p.error) throw faltaSQL(t.error || p.error);
    return { textos: Object.fromEntries(t.data.map(x => [x.clave, x.texto])), programas: p.data };
  },
  // Obispo y coordinadores: su historial, visible para todos los que tienen cuenta
  async lideresRed(){ return YO && alDia() ? camel(await rpc('lideres_red')) : []; },
  async guardarHistorial(d){ exigir('GESTIONA'); await q(sb.from('historiales').upsert({ persona_id: d.personaId || YO.personaId, texto: txt(d.texto), actualizado: new Date().toISOString() })); return true; },
  // Perfil ampliado del pastor
  async perfilPastor(d){ return !(d.personaId || YO.personaId) ? null : camel(await q(sb.from('pastores_datos').select('*').eq('persona_id', d.personaId || YO.personaId).maybeSingle())); },
  async guardarPerfilPastor(d){
    await q(sb.from('pastores_datos').upsert({ persona_id: YO.personaId, profesion: txt(d.profesion), conyuge: txt(d.conyuge), hijos: txt(d.hijos), enfermedad: txt(d.enfermedad), actualizado: new Date().toISOString() }));
    return true;
  },
  // Iglesias, su equipo y sus números, para quien solo mira
  async red(){
    exigir('DIRECCION', 'OBRERO_RED');
    const [equipo, est] = await Promise.all([rpc('equipo_red'), ACC.estadisticas({})]);
    return { equipo: camel(equipo), numeros: mapaDe(est.porIglesia) };
  },
  async guardarInfo(d){ exigir('GESTIONA'); await q(sb.from('red_info').upsert({ clave: d.clave, texto: txt(d.texto) })); return true; },
  async guardarPrograma(d){
    exigir('GESTIONA');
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
    if (error) throw /bitacora/.test(error.message) ? new Error('Falta actualizar la base de datos. El administrador lo ve en Equipo') : fallo(error);
    return camel(data);
  },
  async respaldo(){
    exigir('ADMIN');
    const tablas = ['zonas','iglesias','pilares','etapas','perfiles','hitos','personas','usuarios','avances','asistencias','hitos_persona','eventos','devocionales','programas','cargos','grupos','grupo_reuniones','seguimientos','pases'];
    const sinId = { grupo_miembros:'grupo_id', red_info:'clave', ...(alDia() ? { historiales:'persona_id', pastores_datos:'persona_id' } : {}) };
    const r = { generado: new Date().toISOString(), tablas: {} };
    for (const t of tablas) r.tablas[t] = await todos(t);
    for (const t in sinId) r.tablas[t] = await todos(t, '*', null, sinId[t]);
    return r;
  },

  /* ----- discípulos ----- */
  async listarPersonas(d){
    const todas = await personasVisibles(), m = mapas(todas);
    let ps = sinMiPersona(todas).filter(p => p.enRuta !== false && !esVisitante(p)); // los invitados se ven en su grupo, y los visitantes en Visitantes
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
    ps = ps.filter(p => p.estado !== 'Inactivo' && p.enRuta !== false && !esVisitante(p) && p.id !== d.excluirId);
    return ps.map(p => ({ id: p.id, nombre: nombreDe(p) })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  },
  async obtenerPersona(d){
    // La persona se pide siempre: la lista de la red puede tener un minuto y aquí se decide con lo que se ve
    const [todas, fresca, avances, asistencias, hitos, seguimientos, pase] = await Promise.all([
      personasVisibles(), q(sb.from('personas').select('*').eq('id', d.id).maybeSingle()),
      todos('avances', '*', x => x.eq('persona_id', d.id)),
      q(sb.from('asistencias').select('*').eq('persona_id', d.id).order('fecha', { ascending: false }).limit(200)).then(camel),
      todos('hitos_persona', '*', x => x.eq('persona_id', d.id)),
      sb.from('seguimientos').select('*').eq('persona_id', d.id).order('creado', { ascending: false }).limit(50).then(r => camel(r.data || [])),
      sb.from('pases').select('*').eq('persona_id', d.id).eq('estado', 'pendiente').maybeSingle().then(r => camel(r.data || null))
    ]);
    if (!fresca) throw new Error('No tienes acceso a esta persona');
    const m = mapas(todas), p = camel(fresca);
    const d90 = hace(90), a90 = asistencias.filter(a => a.fecha >= d90);
    return {
      edita: editable(Object.assign({}, p, { pilarRutaId: p.pilarId })), consolida: consolida(p), seguimientos, pase,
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
    if (YO.rol !== 'ADMIN') datos.iglesiaId = ex ? ex.iglesiaId : YO.iglesiaId;
    if (!datos.iglesiaId) throw new Error('Selecciona la iglesia');
    const ced = txt(datos.cedula);
    if (ced) {
      const dup = await q(sb.rpc('cedula_registrada', { ced, excluir: d.id || null }));
      if (dup) throw new Error('La cédula ' + ced + ' ya está registrada: ' + dup);
    }
    const f = fila(datos, COLS.personas);
    if (!f.fecha_ingreso) f.fecha_ingreso = ex ? ex.fechaIngreso : hoy();
    if (!f.estado) f.estado = 'Activo';
    if (!puedeYo('ADMIN', 'PASTOR', 'OBRERO_LOCAL')) delete f.discipulador_id;
    if (!puedeYo('ADMIN', 'PASTOR')) { delete f.perfil_manual; delete f.perfil_id; }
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
    const delLider = alDia() && (CFG.etapas.find(e => e.id === d.etapaId) || {}).responsable === 'LIDER';
    // Bautizo y Encuentro guardan la fecha y la hora en que se tocan
    if (delLider && estado === 'Completado' && !d.fechaFin) { await ACC.marcarPaso(d); return ACC.obtenerPersona({ id: d.personaId }); }
    const lec = d.leccionesHechas !== undefined ? d.leccionesHechas : (ex ? ex.leccionesHechas : null);
    await q(sb.from('avances').upsert({
      persona_id: d.personaId, etapa_id: d.etapaId, estado,
      fecha_inicio: d.fechaInicio || (ex && ex.fechaInicio) || hoy(),
      fecha_fin: estado === 'Completado' ? (d.fechaFin || (ex && ex.fechaFin) || hoy()) : null,
      lecciones_hechas: (lec === '' || lec === null || lec === undefined) ? null : Number(lec),
      observacion: d.observacion !== undefined ? txt(d.observacion) : (ex ? ex.observacion : ''),
      ...(delLider && d.horaFin !== undefined ? { hora_fin: d.horaFin || null } : {})
    }, { onConflict: 'persona_id,etapa_id' }));
    invalidar(); despachar();
    // El consolidador termina su parte al completarse Mi primer paso: ya no ve la ficha
    if (!(await personasVisibles()).some(p => p.id === d.personaId)) return null;
    return ACC.obtenerPersona({ id: d.personaId });
  },
  async eliminarAvance(d){
    const a = await q(sb.from('avances').select('persona_id,etapa_id').eq('id', d.id).maybeSingle());
    if (!a) throw new Error('Registro no encontrado');
    if (alDia()) await rpc('quitar_paso', { pid: a.persona_id, et: a.etapa_id }); else await q(sb.from('avances').delete().eq('id', d.id));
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
    let ps = sinMiPersona(todas).filter(p => p.estado !== 'Inactivo' && !esVisitante(p));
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
    // Obispo, coordinadores y pilares de red reciben los números sin nombres
    const red = alDia() && YO.rol !== 'ADMIN' && puedeYo('DIRECCION', 'OBRERO_RED');
    const d30 = hace(30), d60 = hace(60), d90 = hace(90), mesAct = hoy().slice(0, 7);
    const [todas, avAll, asAll, hpAll] = red ? await rpc('estadisticas_base').then(r => [r.personas, r.avances, r.asistencias.filter(a => a.fecha >= d60), r.hitos]) : await Promise.all([
      personasVisibles(),
      todos('avances', 'id,persona_id,etapa_id,estado,fecha_inicio,fecha_fin'),
      todos('asistencias', 'id,persona_id,fecha,presente', x => x.gte('fecha', d60)),
      todos('hitos_persona', 'id,persona_id,hito_id,fecha')
    ]);
    // Los visitantes no cuentan en las estadísticas
    let ps = red ? todas : sinMiPersona(todas).filter(p => p.enRuta !== false && !esVisitante(p));
    const iglMap = mapaDe(CFG.iglesias);
    if (d.zonaId) ps = ps.filter(p => (iglMap[p.iglesiaId] || {}).zonaId === d.zonaId);
    if (d.iglesiaId) ps = ps.filter(p => p.iglesiaId === d.iglesiaId);
    const ids = new Set(ps.map(p => p.id));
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
      porEtapa, sinIniciar, porPilar, porPerfil, crecimiento, semanas, hitos, riesgo: red ? [] : riesgo, anonimo: !!red, porIglesia
    };
  }
};

// Cuentas que la base deja ver a quien pregunta, con sus cargos
async function cuentas(){
  exigir('ADMIN', 'PASTOR', 'DIRECCION');
  const dir = puedeYo('DIRECCION');
  const [us, per, cs, gs] = await Promise.all([todos('usuarios'), personasBreves(), todos('cargos').catch(() => []),
    !alDia() ? [] : dir ? rpc('equipo_red') : q(sb.from('grupos').select('lider_id,colaborador_id').eq('activo', true))]);
  const m = mapas(per), porU = {};
  cs.forEach(c => (porU[c.usuarioId] = porU[c.usuarioId] || []).push(c));
  // Quién dirige un grupo o colabora en uno
  const lidera = new Set(), colabora = new Set();
  gs.forEach(x => { if (!dir){ lidera.add(x.lider_id); colabora.add(x.colaborador_id); } else if (x.cargo === 'LIDER_GRUPO') lidera.add(x.persona_id); else if (x.cargo === 'COLAB_GRUPO') colabora.add(x.persona_id); });
  return us.map(x => Object.assign(publico(x), { cargos: porU[x.id] || [], principal: x.principal === true,
    activo: x.activo === true, ultimoAcceso: x.ultimoAcceso, pideEquipo: x.pideEquipo || '', pideEquipoEn: x.pideEquipoEn,
    visitante: x.rol === 'MIEMBRO' && !(porU[x.id] || []).some(c => c.cargo !== 'DEVOCIONAL') && (!x.iglesiaId || (m.per[x.personaId] || {}).atendida === false),
    sexo: (m.per[x.personaId] || {}).sexo || '', telefono: (m.per[x.personaId] || {}).telefono || '',
    iglesiaNombre: (m.igl[x.iglesiaId] || {}).nombre || '', zonaNombre: (m.zon[x.zonaId] || {}).nombre || '',
    lidera: !!x.personaId && lidera.has(x.personaId), colabora: !!x.personaId && colabora.has(x.personaId), personaNombre: nombreDe(m.per[x.personaId])
  })).sort((a, b) => String(a.nombre).localeCompare(b.nombre, 'es'));
}

async function guardarCatalogo(t, d){
  exigir(t === 'zonas' || t === 'iglesias' ? 'ADMIN' : 'GESTIONA');
  const f = fila(d, COLS[t]);
  if (!f.nombre) throw new Error('El nombre es obligatorio');
  if (t === 'etapas' && !f.pilar_id) throw new Error('Selecciona el pilar');
  if (t === 'perfiles' && !f.criterio) f.criterio = 'completa';
  if (d.id) await q(sb.from(t).update(f).eq('id', d.id));
  else await q(sb.from(t).insert(f));
  invalidar();
  return cargarConfig();
}
