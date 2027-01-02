/* Red Global Restauración · Ruta de Discipulado — interfaz */
/* =========================================================
   ESTADO Y API
   api() llama a las acciones de datos.js (Supabase).
   ========================================================= */
const S = { u:null, cfg:null, vista:'', charts:[], filtros:{estado:'Activo'}, ficha:null, fichaTab:'ruta' };
const ROL_TXT = { ADMIN:'Administrador', SUPERVISOR:'Supervisor de zona', PASTOR:'Pastor', LIDER:'Líder', MIEMBRO:'Miembro' };
const TIPOS_ASIS = ['Clase de discipulado','Célula','Culto','Reunión de líderes','Otro'];
const $ = s => document.querySelector(s);

// Lo que se acaba de ver abre al instante: se recuerda un minuto. Cualquier cambio, propio o que llegue en un aviso, lo borra
const RECUERDA = ['estadisticas','listarVisitantes','listarNuevos','grupos','estructura','red','listarUsuarios','devocionales','eventos','miFicha','perfilPastor','iglesiasPublicas','infoRed','lideresRed'];
const SOLO_LEE = ['listarPersonas','opcionesPersonas','fichasIglesia','obtenerPersona','grupoDetalle','equipo','asistenciaDelDia','bitacora','versionBase','hayUsuarios','funcionAlDia'];
// Escriben, pero no cambian la ficha de nadie: la lista de personas sigue sirviendo
const SIN_FICHAS = ['guardarSeguimiento','guardarReunion','registrarAsistencia','guardarHitoPersona','eliminarHitoPersona','guardarEvento','eliminarEvento','guardarDevocional','eliminarDevocional','guardarInfo','guardarPrograma'];
let MEMORIA = {};
function olvidar(soloPantallas){ MEMORIA = {}; if (soloPantallas !== true){ _equipo = {}; invalidar(); } }

// Cada pantalla que se abre es un turno nuevo
const turnoNuevo = () => { S.turno = (S.turno || 0) + 1; };
// Sin internet no hace falta esperar los reintentos: se dice de una vez
const corte = () => new Promise((_, mal) => setTimeout(() => navigator.onLine === false && mal(new Error(SIN_RED)), 1500));
// Cuando vuelve la señal, lo que no se pudo cargar se carga solo
window.addEventListener('online', () => { if (S.u && $('#vista .falla')) ir(S.vista, S.arg); else if (!S.u && $('#login .falla')) location.reload(); });

async function api(accion, datos){
  const k = RECUERDA.includes(accion) ? accion + JSON.stringify(datos || {}) : '', lee = k || SOLO_LEE.includes(accion), turno = S.turno;
  // Si mientras cargaba se abrió otra pantalla, esta respuesta ya no hace falta: ni se pinta encima ni da error
  const llega = r => !lee || S.turno === turno ? r : new Promise(() => {});
  const m = k && MEMORIA[k], entra = accion === 'login' || accion === 'sesion';
  if (m && Date.now() - m.t < 60000 && m.r) return JSON.parse(m.r);
  if (entra) olvidar();
  $('#barra').classList.add('ver');
  try {
    const fn = ACC[accion];
    if (!fn) throw new Error('Acción no válida: ' + accion);
    const e = k ? MEMORIA[k] = { t: Date.now() } : null, r = await (lee || entra ? Promise.race([fn(datos || {}), corte()]) : fn(datos || {}));
    if (e) e.r = JSON.stringify(r === undefined ? null : r);
    return llega(r);
  } catch(e){
    if (e && e.message === 'SESION' && accion !== 'sesion'){
      const x = new Error('Tu sesión expiró, vuelve a entrar');
      if (S.u && lee) err(x); // quien guardaba algo ya recibe este mismo mensaje
      salir(true); throw x;
    }
    if (S.turno !== turno && lee) return llega();
    throw e;
  } finally { $('#barra').classList.remove('ver'); if (!lee && !entra) olvidar(SIN_FICHAS.includes(accion)); }
}

/* ---------- utilidades ---------- */
function esc(s){ return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function toast(msg, tipo){ const d=document.createElement('div'); d.className='t '+(tipo||''); d.textContent=msg; $('#toast').appendChild(d); setTimeout(()=>d.remove(), 3500); }
function err(e){ toast(e && e.message ? e.message : String(e), 'err'); }
function hoyISO(){ const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function fFecha(iso){ if(!iso) return '—'; const p=String(iso).slice(0,10).split('-'); return p.length===3 ? p[2]+'/'+p[1]+'/'+p[0] : iso; }
const MESES=['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
function fMes(m){ const [y,mm]=m.split('-'); return MESES[Number(mm)-1]+' '+y.slice(2); }
function act(x){ return x && x.activo === true; }
function porOrden(a,b){ return Number(a.orden||0) - Number(b.orden||0); }
function pilaresAct(){ return S.cfg.pilares.filter(act).sort(porOrden); }
function etapasDe(pid){ return S.cfg.etapas.filter(e => act(e) && e.pilarId === pid).sort(porOrden); }
function etapa(id){ return S.cfg.etapas.find(e => e.id === id); }
function pilar(id){ return S.cfg.pilares.find(p => p.id === id); }
function iglesia(id){ return S.cfg.iglesias.find(i => i.id === id); }
function zona(id){ return S.cfg.zonas.find(z => z.id === id); }
function iglesiasAct(){ return S.cfg.iglesias.filter(act).sort((a,b)=>String(a.nombre).localeCompare(b.nombre,'es')); }
function esRol(...r){ return r.includes(S.u.rol); }
// Rol o cargo: ADMIN, PASTOR, OBRERO_RED (pilar de red), OBRERO_LOCAL (pilar de la iglesia), CONSOLIDADOR, LIDER_GRUPO…
function puede(...c){ return c.some(x => S.u.caps.includes(x)); }
// Lo que es cada quien, de mayor a menor. Quien no sirve en nada es miembro, o visitante mientras su iglesia no lo acepta
function misTitulos(){
  const t = [...textoCargos((S.u.cargos || []).filter(c => ['OBISPO','COORDINADOR','OBRERO_RED'].includes(c.cargo))), ...(esRol('ADMIN','SUPERVISOR','PASTOR') ? [esRol('PASTOR') && S.u.ella ? 'Pastora' : ROL_TXT[S.u.rol]] : []),
    ...textoCargos((S.u.cargos || []).filter(c => ['OBRERO_LOCAL','COLABORADOR','CONSOLIDADOR'].includes(c.cargo))), ...(S.u.grupos ? ['Líder de grupo'] : []), ...(S.u.colabora ? ['Colaborador de grupo'] : [])];
  return t.length ? t : [(S.u.miembro ?? S.u.iglesiaId) ? 'Miembro' : 'Visitante'];
}
const soloMiembro = () => !S.u.caps.some(c => c !== 'MIEMBRO' && c !== 'DEVOCIONAL');
function iniciales(n){ return String(n||'?').split(' ').filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase(); }
function opts(lista, sel, vacio, lab){ lab = lab || 'nombre'; return (vacio!==undefined ? `<option value="">${esc(vacio)}</option>` : '') + lista.map(x => `<option value="${esc(x.id)}" ${x.id===sel?'selected':''}>${esc(x[lab])}</option>`).join(''); }
function optsEtapas(sel, vacio){
  let h = vacio!==undefined ? `<option value="">${esc(vacio)}</option>` : '';
  pilaresAct().forEach(p => { const es = etapasDe(p.id); if(!es.length) return;
    h += `<optgroup label="${esc(p.nombre)}">` + es.map(e => `<option value="${e.id}" ${e.id===sel?'selected':''}>${esc(e.nombre)}</option>`).join('') + '</optgroup>'; });
  return h;
}
function badgeEtapa(p){ return p.etapaNombre ? `<span class="badge"><span class="punto" style="background:${esc(p.pilarColor)}"></span>${esc(p.pilarNombre)} · ${esc(p.etapaNombre)}</span>` : '<span class="badge">Sin iniciar</span>'; }
function badgePerfil(p){ return p.perfilNombre ? `<span class="badge tono" style="--c:${esc(p.perfilColor)}">${esc(p.perfilNombre)}</span>` : '<span class="mu">—</span>'; }
function leerForm(id){ const o={}; document.getElementById(id).querySelectorAll('[name]').forEach(el => { o[el.name] = el.type==='checkbox' ? el.checked : el.value; }); return o; }
async function conBoton(btn, fn){ const t=btn.textContent; btn.disabled=true; btn.textContent='Guardando…'; try{ await fn(); } catch(e){ err(e); } finally { btn.disabled=false; btn.textContent=t; } }
function campo(label, html, ancho){ return `<div class="campo" ${ancho?`style="grid-column:1/-1"`:''}><label>${label}</label>${html}</div>`; }

/* ---------- modal ---------- */
function abrirModal(titulo, html){ $('#modalTitulo').textContent = titulo; $('#modalCuerpo').innerHTML = html; $('#modal').classList.remove('oculto'); const f=$('#modalCuerpo input, #modalCuerpo select'); if(f && !matchMedia('(pointer: coarse)').matches) setTimeout(()=>f.focus(),50); } // en el celular no: el teclado taparía la mitad del formulario
function cerrarModal(){ $('#modal').classList.add('oculto'); $('#modalCuerpo').innerHTML=''; }

/* =========================================================
   SESIÓN
   ========================================================= */
async function iniciar(){
  try { entrar(await api('sesion')); }
  catch(e){ mostrarLogin(); }
}
async function mostrarLogin(){
  $('#app').classList.add('oculto'); $('#login').classList.remove('oculto'); $('.lg-conoce').classList.remove('oculto');
  try {
    const hay = await api('hayUsuarios');
    $('#fLogin').classList.toggle('oculto', !hay); ['fReg','fOlvido','fNueva'].forEach(f => $('#'+f).classList.add('oculto'));
    $('#fBoot').classList.toggle('oculto', hay);
    $('#lgCargando').classList.add('oculto');
    api('versionBase').then(v => $('#rEquipo').classList.toggle('oculto', v < 8)).catch(() => {});
  } catch(e){
    $('#lgCargando').classList.add('quieto', 'falla');
    $('#lgCargando').innerHTML = (/^Sin conexión/.test(e.message) ? '' : 'No se pudo conectar con la base de datos: ') + esc(e.message) + '<button class="btn" style="width:100%;margin-top:14px" onclick="location.reload()">Intentar de nuevo</button>';
  }
}
async function entrarLogin(ev){
  ev.preventDefault();
  const b = $('#lgBtn'); b.disabled = true; b.textContent = 'Entrando…';
  try {
    const d = await api('login', { usuario: $('#lgUsuario').value, clave: $('#lgClave').value });
    $('#lgClave').value = ''; entrar(d);
  } catch(e){ err(e); } finally { b.disabled = false; b.textContent = 'Entrar'; }
}
async function crearPrimerAdmin(ev){
  ev.preventDefault();
  if ($('#bClave').value !== $('#bClave2').value) return toast('Las claves no coinciden', 'err');
  const b = $('#bBtn'); b.disabled = true; b.textContent = 'Creando…';
  try {
    const d = await api('crearAdmin', { nombre: $('#bNombre').value, usuario: $('#bUsuario').value, clave: $('#bClave').value });
    toast('Administrador creado', 'ok'); entrar(d);
  } catch(e){ err(e); } finally { b.disabled = false; b.textContent = 'Crear administrador'; }
}
function entrar(d, vista){
  // El cierre por inactividad protege a quienes ven datos de otros; un miembro solo ve los suyos
  S.u = d.usuario; S.cfg = d.config;
  if (S.de !== S.u.id) estrenar();
  try { soloMiembro() ? localStorage.removeItem('rgr_actividad') : localStorage.setItem('rgr_actividad', Date.now()); } catch(e){}
  $('#login').classList.add('oculto'); $('#app').classList.remove('oculto');
  pintarYo(); iniciarAvisos();
  ir(S.u.debeCambiar ? 'cuenta' : vista || inicioDe());
}
// Si en este teléfono entra otra cuenta, no hereda los filtros de la anterior
function estrenar(){
  Object.assign(S, { de:S.u.id, filtros:{ estado:'Activo' }, ficha:null, fichaTab:'ruta' });
  F_DASH = {}; F_BIT = { tabla:'', operacion:'' }; F_USU = ''; EV_PASADOS = false;
  ASIS = { fecha:'', tipo:TIPOS_ASIS[0], iglesiaId:'', etapaId:'', datos:null };
}
function pintarYo(){
  $('#yoNombre').textContent = S.u.nombre;
  const ig = iglesia(S.u.iglesiaId), z = zona(S.u.zonaId);
  $('#yoRol').textContent = misTitulos().join(', ') + (ig ? ' · '+ig.nombre : z ? ' · '+z.nombre : '');
  $('#marcaSub').textContent = ig ? ig.nombre : z ? 'Zona '+z.nombre : 'Ruta de Discipulado';
  armarMenu(); armarNavMovil();
}
// Quien todavía no tiene iglesia entra directo a la pregunta
const sinIglesia = () => soloMiembro() && !S.u.iglesiaId && !S.u.pideEquipo;
const inicioDe = () => sinIglesia() ? 'cuenta' : ['dashboard','personas','grupos'].find(v => puede(...MENU.find(m => m.id === v).roles)) || 'eventos';
async function salir(silencioso){
  S.u = null; turnoNuevo();
  // Al cerrar sesión a propósito este equipo deja de recibir avisos; si se cerró sola, los sigue recibiendo
  if (!silencioso) await soltarPush();
  api('logout').catch(()=>{});
  destruirGraficos(); cerrarModal(); $('#vista').innerHTML = ''; mostrarLogin();
}

/* =========================================================
   NAVEGACIÓN
   ========================================================= */
/* Íconos de línea del menú */
const trazo = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  grafica: trazo('<path d="M4 20h16M7.5 16v-4M12 16V6M16.5 16V9.5"/>'),
  llega: trazo('<circle cx="10" cy="8" r="3.5"/><path d="M3.5 19.5c.6-3.4 3.2-5.2 6.5-5.2s5.9 1.8 6.5 5.2M18.5 6.5v5M16 9h5"/>'),
  personas: trazo('<circle cx="9" cy="8.5" r="3.3"/><path d="M2.8 19c.5-3.3 3-5 6.2-5s5.7 1.7 6.2 5M15.6 5.4a3.3 3.3 0 0 1 0 6.2M17.7 14.3c2 .7 3.2 2.3 3.5 4.7"/>'),
  bandeja: trazo('<path d="M4 13.3 6.4 6.6A2 2 0 0 1 8.3 5.3h7.4a2 2 0 0 1 1.9 1.3L20 13.3v3.9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.2z"/><path d="M4 13.3h4.4l1.3 2.4h4.6l1.3-2.4H20"/>'),
  casa: trazo('<path d="M3.8 11.3 12 4.5l8.2 6.8M6 9.7V19.5h12V9.7M10 19.5v-5h4v5"/>'),
  lista: trazo('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.3 12.3 2.6 2.6 4.9-5.4"/>'),
  equipo: trazo('<rect x="9" y="3.5" width="6" height="5" rx="1.7"/><rect x="3" y="15.5" width="6" height="5" rx="1.7"/><rect x="15" y="15.5" width="6" height="5" rx="1.7"/><path d="M12 8.5V12M6 15.5V12h12v3.5"/>'),
  iglesia: trazo('<path d="M12 2.7v4.5M10.2 4.5h3.6M7.5 20v-8.3L12 7.2l4.5 4.5V20M7.5 13.6 3.8 16v4h16.4v-4l-3.7-2.4M10.6 20v-3a1.4 1.4 0 0 1 2.8 0v3"/>'),
  llave: trazo('<rect x="5" y="10.5" width="14" height="9.7" rx="3"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5M12 14.3v2.2"/>'),
  ajustar: trazo('<path d="M4 7.5h8.5M17.5 7.5H20M4 16.5h2.5M11.5 16.5H20"/><circle cx="15" cy="7.5" r="2.5"/><circle cx="9" cy="16.5" r="2.5"/>'),
  escudo: trazo('<path d="M12 3.3 19 6v5.6c0 4.3-2.9 7.4-7 9.1-4.1-1.7-7-4.8-7-9.1V6zM9 12l2.2 2.2 4-4.2"/>'),
  libro: trazo('<path d="M12 6.9c-1.7-1.5-4.2-2.2-8-2v13c3.8-.2 6.3.5 8 2 1.7-1.5 4.2-2.2 8-2v-13c-3.8-.2-6.3.5-8 2zM12 6.9v13"/>'),
  calendario: trazo('<rect x="4" y="5.5" width="16" height="14.7" rx="3.5"/><path d="M8 3.3v4M16 3.3v4M4 10.5h16"/>'),
  ruta: trazo('<circle cx="5.8" cy="18.5" r="2.2"/><circle cx="18.2" cy="5.5" r="2.2"/><path d="M8 18.5h7.2a3.25 3.25 0 0 0 0-6.5H8.8a3.25 3.25 0 0 1 0-6.5H16"/>'),
  paloma: trazo('<path d="M3.5 12.3c2.9.4 5-.6 6.4-3L13.7 3c.9 2.3 1 4.4.4 6.4l1.7-.9c1.4-.7 3-.3 4.7 1l-2.6.9c-.4 5-3.8 8.3-9 8.3H5l3-2.7c-2.2-.2-3.7-1.4-4.5-3.7z"/>'),
  carnet: trazo('<rect x="3" y="5" width="18" height="14" rx="3.5"/><circle cx="8.7" cy="10.6" r="2"/><path d="M5.9 15.7c.4-1.5 1.4-2.2 2.8-2.2s2.4.7 2.8 2.2M14.7 10h3.3M14.7 14h3.3"/>'),
  yo: trazo('<circle cx="12" cy="8.2" r="3.8"/><path d="M4.7 20c.7-3.9 3.6-5.9 7.3-5.9s6.6 2 7.3 5.9"/>'),
  menu: trazo('<path d="M5 7.5h14M5 12h14M5 16.5h14"/>')
};
const TODOS = ['ADMIN','SUPERVISOR','PASTOR','LIDER','MIEMBRO'];
const MENU = [
  { id:'dashboard', ico:ICO.grafica, txt:'Estadísticas', gr:'Discipulado', roles:['ADMIN','DIRECCION','OBRERO_RED','SUPERVISOR','PASTOR','OBRERO_LOCAL','COLABORADOR'] },
  { id:'visitantes', ico:ICO.llega, txt:'Visitantes', gr:'Discipulado', roles:['RECIBE'] },
  { id:'personas', ico:ICO.personas, txt:'Discípulos', gr:'Discipulado', roles:['ADMIN','SUPERVISOR','PASTOR','LIDER','OBRERO_LOCAL','COLABORADOR','CONSOLIDADOR'] },
  { id:'nuevos', ico:ICO.bandeja, txt:'Por atender', gr:'Discipulado', roles:['ADMIN','PASTOR','OBRERO_LOCAL'] },
  { id:'grupos', ico:ICO.casa, txt:'Grupos', gr:'Discipulado', roles:['ADMIN','SUPERVISOR','PASTOR','OBRERO_LOCAL','COLABORADOR','LIDER_GRUPO','COLAB_GRUPO'] },
  { id:'asistencia', ico:ICO.lista, txt:'Asistencia', gr:'Discipulado', roles:['ADMIN','PASTOR','OBRERO_LOCAL','COLABORADOR'] },
  { id:'equipo', ico:ICO.equipo, txt:'Equipo', gr:'Organización', roles:['ADMIN','PASTOR'] },
  { id:'red', ico:ICO.iglesia, txt:'Iglesias', gr:'Organización', roles:['DIRECCION','OBRERO_RED'] },
  { id:'iglesias', ico:ICO.iglesia, txt:'Iglesias y zonas', gr:'Organización', roles:['ADMIN'] },
  { id:'usuarios', ico:ICO.llave, txt:'Cuentas y accesos', gr:'Organización', roles:['ADMIN','PASTOR','DIRECCION'] },
  { id:'config', ico:ICO.ajustar, txt:'Acomodar la ruta', gr:'Organización', roles:['GESTIONA'] },
  { id:'seguridad', ico:ICO.escudo, txt:'Seguridad', gr:'Organización', roles:['ADMIN'] },
  { id:'devocional', ico:ICO.libro, txt:'Devocional', gr:'Comunidad', roles:TODOS },
  { id:'eventos', ico:ICO.calendario, txt:'Eventos', gr:'Comunidad', roles:TODOS },
  { id:'ruta', ico:ICO.ruta, txt:'La ruta', gr:'Comunidad', roles:TODOS },
  { id:'conocenos', ico:ICO.paloma, txt:'Conócenos', gr:'Comunidad', roles:TODOS },
  { id:'carnet', ico:ICO.carnet, txt:'Mi carnet', gr:'Yo', roles:TODOS },
  { id:'cuenta', ico:ICO.yo, txt:'Mi perfil', gr:'Yo', roles:TODOS }
];
function armarMenu(){
  let g = '';
  $('#nav').innerHTML = MENU.filter(m => puede(...m.roles))
    .map(m => `${!soloMiembro() && m.gr !== g ? `<p>${g = m.gr}</p>` : ''}<a data-v="${m.id}" onclick="ir('${m.id}')"><span>${m.ico}</span>${m.txt}</a>`).join('');
}
function armarNavMovil(){
  const corto = { dashboard:'Inicio', carnet:'Mi carnet' };
  const items = soloMiembro() ? [['devocional',ICO.libro,'Devocional'],['eventos',ICO.calendario,'Eventos'],['carnet',ICO.carnet,'Mi carnet'],['cuenta',ICO.yo,'Mi perfil']] : ['dashboard','visitantes','personas','grupos','red','eventos','carnet','cuenta'].map(v => MENU.find(m => m.id === v)).filter(m => puede(...m.roles)).slice(0, 4).map(m => [m.id, m.ico, corto[m.id] || m.txt]);
  $('#navMovil').innerHTML = items.map(i => `<a data-v="${i[0]}" onclick="ir('${i[0]}')"><span>${i[1]}</span>${i[2]}</a>`).join('') +
    `<a onclick="menuMovil(true)"><span>${ICO.menu}</span>Más</a>`;
}
function menuMovil(abrir){ $('#menu').classList.toggle('abierto', abrir); $('#velo').classList.toggle('ver', abrir); }
function ir(v, arg){
  if (S.u.debeCambiar && v !== 'cuenta'){ toast('Primero cambia tu clave'); v = 'cuenta'; }
  if (v === S.vista && arg === undefined) olvidar(); // tocar otra vez la misma opción trae lo más nuevo
  S.vista = v; S.arg = arg; menuMovil(false); destruirGraficos();
  document.querySelectorAll('#nav a, #navMovil a[data-v]').forEach(a => a.classList.toggle('activo', a.dataset.v === v || (v==='ficha' && a.dataset.v==='personas')));
  $('#topAcc').innerHTML = ''; $('#vista').classList.add('entra');
  const r = { dashboard:vDashboard, personas:vPersonas, ficha:vFicha, asistencia:vAsistencia, iglesias:vIglesias, usuarios:vUsuarios, config:vConfig, seguridad:vSeguridad, cuenta:vCuenta, eventos:vEventos, visitantes:vVisitantes, nuevos:vNuevos, carnet:vCarnet, devocional:vDevocional, conocenos:vConocenos, grupos:vGrupos, equipo:vEquipo, red:vRed, ruta:vRuta }[v];
  r(arg);
  window.scrollTo(0,0);
}
function titulo(t){ turnoNuevo(); $('#titulo').textContent = t; }
function cargando(){ $('#vista').innerHTML = '<div class="vacio carga" role="status">Cargando…</div>'; }

/* =========================================================
   ESTADÍSTICAS
   ========================================================= */
function destruirGraficos(){ S.charts.forEach(c => c.destroy()); S.charts = []; }
// Los gráficos pesan: solo se bajan cuando alguien abre Estadísticas
let _graf = null;
const traerGraficos = () => _graf = _graf || new Promise((ok, mal) => { const s = document.createElement('script'); s.src = 'lib/chart-4.4.1.js'; s.onload = ok; s.onerror = () => { _graf = null; mal(new Error('No se pudo cargar la librería de gráficos')); }; document.head.append(s); });
function grafico(id, cfg){ const el=document.getElementById(id); if(!el || !window.Chart) return; S.charts.push(new Chart(el, cfg)); }

function filtrosRed(prefijo, f, onchange, red){
  let h = '';
  if (red || esRol('SUPERVISOR')){
    const igs = iglesiasAct().filter(i => !f.zonaId || i.zonaId === f.zonaId);
    h += campo('Iglesia', `<select id="${prefijo}Iglesia" onchange="${onchange}">${opts(igs, f.iglesiaId, 'Todas las iglesias')}</select>`);
  }
  if (red && S.cfg.zonas.some(act)) h += campo('Zona', `<select id="${prefijo}Zona" onchange="${onchange}">${opts(S.cfg.zonas.filter(act), f.zonaId, 'Todas las zonas')}</select>`);
  return h;
}
function leerFiltrosRed(prefijo){
  const z = $('#'+prefijo+'Zona'), i = $('#'+prefijo+'Iglesia');
  const f = { zonaId: z ? z.value : '', iglesiaId: i ? i.value : '' };
  if (f.iglesiaId && f.zonaId){ const ig = iglesia(f.iglesiaId); if (ig && ig.zonaId !== f.zonaId) f.iglesiaId=''; }
  return f;
}

let F_DASH = {};
async function vDashboard(){
  titulo('Estadísticas');
  const filt = filtrosRed('ds', F_DASH, 'cambiarDash()', puede('ADMIN','DIRECCION','OBRERO_RED'));
  $('#vista').innerHTML = (esRol('ADMIN') && S.u.base < BASE ? `<div class="aviso card-cab"><span>Falta un paso para activar lo nuevo de la app: actualizar la base de datos.</span><button class="btn sm" onclick="ir('equipo')">Ver cómo</button></div>` : '') + (filt ? `<div class="filtros plegable">${filt}</div>` : '') + '<div id="dashCont"><div class="vacio carga" role="status">Cargando…</div></div>';
  traerGraficos().catch(() => {});
  try { pintarDash(await api('estadisticas', F_DASH)); } catch(e){ fallaVista(e, '#dashCont'); }
}
function cambiarDash(){ F_DASH = leerFiltrosRed('ds'); vDashboard(); }

function pintarDash(d){
  destruirGraficos();
  const k = d.kpi;
  const sinRuta = !S.cfg.etapas.some(act);
  let h = sinRuta && esRol('ADMIN') ? `<div class="aviso">Aún no hay etapas en la ruta. Ve a <a onclick="ir('config')">Acomodar la ruta</a> para crear las etapas de cada pilar.</div>` : '';
  h += `<div class="kpis">
    <div class="kpi"><span>Discípulos activos</span><b>${k.activos}</b><small>${k.total} registrados</small></div>
    <div class="kpi"><span>Nuevos este mes</span><b>${k.nuevosMes}</b></div>
    <div class="kpi"><span>Etapas completadas (90 días)</span><b>${k.completadas90}</b></div>
    <div class="kpi"><span>Asistencia (30 días)</span><b>${k.asistencia30===null?'—':k.asistencia30+'%'}</b></div>
    <div class="kpi"><span>Discipuladores activos</span><b>${k.discipuladores}</b><small>${k.ratio} discípulos c/u</small></div>
    <div class="kpi"><span>Sin iniciar la ruta</span><b>${k.sinIniciar}</b></div>
    <div class="kpi"><span>En riesgo</span><b style="color:${k.riesgo?'var(--err)':'inherit'}">${k.riesgo}</b><small>sin asistir ni avanzar</small></div>
  </div>
  <div class="graficos">
    <div class="card"><h3>Crecimiento (12 meses)</h3><div class="graf"><canvas id="gCrec"></canvas></div></div>
    <div class="card"><h3>Avance por pilar</h3><div class="graf"><canvas id="gPilar"></canvas></div></div>
    <div class="card"><h3>¿En qué etapa están hoy?</h3><div class="graf" style="height:${Math.max(260, (d.porEtapa.length + 1) * 26)}px"><canvas id="gEtapa"></canvas></div></div>
    <div class="card"><h3>Estatus</h3><div class="graf"><canvas id="gPerfil"></canvas></div></div>
    <div class="card"><h3>Asistencia semanal</h3><div class="graf"><canvas id="gAsis"></canvas></div></div>
    <div class="card"><h3>Hitos espirituales</h3><div class="graf"><canvas id="gHitos"></canvas></div></div>
  </div>`;
  if (d.porIglesia.length > 1){
    h += `<div class="card"><h3>Comparativo por iglesia</h3><div class="tabla"><table><thead><tr><th>Iglesia</th><th>Activos</th><th>Total</th><th>Nuevos mes</th><th>Completadas 90d</th><th>Asistencia 30d</th><th>En riesgo</th></tr></thead><tbody>` +
      d.porIglesia.map(i => `<tr class="clic" onclick="verIglesiaDash('${i.id}')"><td><b>${esc(i.nombre)}</b></td><td>${i.activos}</td><td>${i.total}</td><td>${i.nuevosMes}</td><td>${i.completadas90}</td><td>${i.asistencia===null?'—':i.asistencia+'%'}</td><td>${i.riesgo||'—'}</td></tr>`).join('') +
      `</tbody></table></div></div>`;
  }
  if (!d.anonimo) h += `<div class="card"><div class="card-cab"><h3>Personas en riesgo</h3><span class="mu">Sin asistencia en 30 días y sin avance en 60 días</span></div>` +
    (d.riesgo.length ? `<div class="tabla"><table><thead><tr><th>Nombre</th><th>Iglesia</th><th>Etapa</th><th>La acompaña</th><th>Última asistencia</th><th>Último avance</th></tr></thead><tbody>` +
      d.riesgo.map(r => `<tr class="clic" onclick="ir('ficha','${r.id}')"><td><b>${esc(r.nombre)}</b></td><td>${esc(r.iglesia)}</td><td>${esc(r.etapa)}</td><td>${esc(r.discipulador)||'—'}</td><td>${fFecha(r.ultimaAsistencia)}</td><td>${fFecha(r.ultimoAvance)}</td></tr>`).join('') + '</tbody></table></div>'
      : '<div class="vacio">Nadie en riesgo 🙌</div>') + '</div>';
  $('#dashCont').innerHTML = h;

  const turno = S.dash = {};
  traerGraficos().then(() => { if (S.dash === turno && $('#gCrec')) dibujarDash(d); }).catch(err);
}
function dibujarDash(d){
  const cd = Chart.defaults;
  cd.font.family = 'Manrope,system-ui,sans-serif'; cd.font.size = 13; cd.color = '#475569'; cd.borderColor = 'rgba(15,23,42,.07)';
  cd.elements.bar.borderRadius = 7; cd.datasets.bar.maxBarThickness = 30; cd.elements.line.borderWidth = 3; cd.elements.arc.borderWidth = 3; cd.elements.arc.borderRadius = 7; cd.datasets.doughnut.cutout = '66%';
  Object.assign(cd.plugins.legend.labels, { usePointStyle:true, pointStyle:'circle', boxWidth:9, boxHeight:9, padding:14 });
  Object.assign(cd.plugins.tooltip, { backgroundColor:'rgba(10,10,10,.92)', cornerRadius:14, padding:12, boxPadding:5, usePointStyle:true });
  const base = { responsive:true, maintainAspectRatio:false };

  grafico('gCrec', { data:{ labels:d.crecimiento.map(x=>fMes(x.mes)), datasets:[
    { type:'line', label:'Total acumulado', data:d.crecimiento.map(x=>x.acumulado), borderColor:'#ea580c', backgroundColor:'#ea580c', tension:.3, yAxisID:'y1' },
    { type:'bar', label:'Nuevos', data:d.crecimiento.map(x=>x.nuevos), backgroundColor:'#0ea5e9' },
    { type:'bar', label:'Etapas completadas', data:d.crecimiento.map(x=>x.completadas), backgroundColor:'#22c55e' } ]},
    options:{ ...base, scales:{ y:{beginAtZero:true, ticks:{precision:0}}, y1:{position:'right', beginAtZero:true, grid:{display:false}, ticks:{precision:0}} } } });

  grafico('gPilar', { type:'bar', data:{ labels:d.porPilar.map(p=>p.nombre), datasets:[
    { label:'Han llegado al pilar', data:d.porPilar.map(p=>p.alcanzaron), backgroundColor:d.porPilar.map(p=>p.color+'99') },
    { label:'Están en el pilar hoy', data:d.porPilar.map(p=>p.actual), backgroundColor:d.porPilar.map(p=>p.color) } ]},
    options:{ ...base, indexAxis:'y', scales:{ x:{beginAtZero:true, ticks:{precision:0}} } } });

  const et = d.porEtapa.concat(d.sinIniciar ? [{nombre:'Sin iniciar', pilar:'', color:'#94a3b8', total:d.sinIniciar}] : []);
  grafico('gEtapa', { type:'bar', data:{ labels:et.map(e=> e.pilar ? e.pilar+' · '+e.nombre : e.nombre), datasets:[{ label:'Personas', data:et.map(e=>e.total), backgroundColor:et.map(e=>e.color||'#94a3b8') }]},
    options:{ ...base, indexAxis:'y', plugins:{legend:{display:false}}, scales:{ x:{beginAtZero:true, ticks:{precision:0}}, y:{ticks:{autoSkip:false, callback(v){ const l=this.getLabelForValue(v); return movil() && l.length>26 ? l.slice(0,25)+'…' : l; }}} } } });

  grafico('gPerfil', { type:'doughnut', data:{ labels:d.porPerfil.map(p=>p.nombre), datasets:[{ data:d.porPerfil.map(p=>p.total), backgroundColor:d.porPerfil.map(p=>p.color||'#94a3b8') }]},
    options:{ ...base, plugins:{legend:{position: movil() ? 'bottom' : 'right'}} } });

  grafico('gAsis', { type:'line', data:{ labels:d.semanas.map(s=>fFecha(s.desde).slice(0,5)+'–'+fFecha(s.hasta).slice(0,5)), datasets:[
    { label:'% asistencia', data:d.semanas.map(s=>s.pct), borderColor:'#16a34a', backgroundColor:'#16a34a33', fill:true, tension:.3, spanGaps:true } ]},
    options:{ ...base, scales:{ y:{min:0, max:100, ticks:{callback:v=>v+'%'}} } } });

  grafico('gHitos', { type:'bar', data:{ labels:d.hitos.map(h=>h.nombre), datasets:[
    { label:'Total', data:d.hitos.map(h=>h.total), backgroundColor:'#a855f7' },
    { label:'Este año', data:d.hitos.map(h=>h.anio), backgroundColor:'#f59e0b' } ]},
    options:{ ...base, scales:{ y:{beginAtZero:true, ticks:{precision:0}} } } });
}
function verIglesiaDash(id){ const ig = iglesia(id); F_DASH = { zonaId: ig ? ig.zonaId : '', iglesiaId:id }; vDashboard(); }

/* =========================================================
   DISCÍPULOS (lista)
   ========================================================= */
let tBusca = null;
async function vPersonas(){
  titulo('Discípulos');
  if (puede('ADMIN','PASTOR','OBRERO_LOCAL')) $('#topAcc').innerHTML = `<button class="btn pri" onclick="formPersona()">+ Nuevo discípulo</button>`;
  const f = S.filtros;
  $('#vista').innerHTML = `
    <div class="filtros plegable">
      ${campo('Buscar', `<input id="fpTexto" placeholder="Nombre, cédula o teléfono" value="${esc(f.texto||'')}" oninput="clearTimeout(tBusca);tBusca=setTimeout(aplicarFiltros,250)">`)}
      ${filtrosRed('fp', f, 'aplicarFiltros()', esRol('ADMIN'))}
      ${campo('Pilar', `<select id="fpPilar" onchange="aplicarFiltros()">${opts(pilaresAct(), f.pilarId, 'Todos')}</select>`)}
      ${campo('Etapa actual', `<select id="fpEtapa" onchange="aplicarFiltros()"><option value="">Todas</option><option value="__sin" ${f.sinIniciar?'selected':''}>Sin iniciar</option>${optsEtapas(f.etapaId)}</select>`)}
      ${campo('Estatus', `<select id="fpPerfil" onchange="aplicarFiltros()">${opts(S.cfg.perfiles.filter(p => act(p) && (p.etapaRequeridaId || p.criterio === 'iglesia')), f.perfilId, 'Todos')}</select>`)}
      ${campo('Estado', `<select id="fpEstado" onchange="aplicarFiltros()"><option value="">Todos</option>${['Activo','Inactivo'].map(x=>`<option ${f.estado===x?'selected':''}>${x}</option>`).join('')}</select>`)}
    </div>
    <div class="card" style="padding:0"><div id="listaP"><div class="vacio carga" role="status">Cargando…</div></div></div>`;
  cargarPersonas();
}
function aplicarFiltros(){
  const red = leerFiltrosRed('fp'), e = $('#fpEtapa').value;
  S.filtros = { texto:$('#fpTexto').value, zonaId:red.zonaId, iglesiaId:red.iglesiaId, pilarId:$('#fpPilar').value,
    etapaId: e==='__sin' ? '' : e, sinIniciar: e==='__sin', perfilId:$('#fpPerfil').value, estado:$('#fpEstado').value };
  const igSel = $('#fpIglesia');
  if (igSel && esRol('ADMIN')){ const igs = iglesiasAct().filter(i => !red.zonaId || i.zonaId === red.zonaId); igSel.innerHTML = opts(igs, red.iglesiaId, 'Todas las iglesias'); }
  cargarPersonas();
}
async function cargarPersonas(){
  try {
    const ps = await api('listarPersonas', S.filtros);
    const multi = S.cfg.iglesias.length > 1;
    $('#listaP').innerHTML = ps.length ? `<div class="mu" style="padding:12px 14px">${ps.length} persona(s)</div><div class="tabla" style="border:0;border-top:1px solid var(--bd);border-radius:0"><table><thead><tr><th>Nombre</th>${multi?'<th>Iglesia</th>':''}<th>Etapa actual</th><th>Estatus</th><th>La acompaña</th><th>Teléfono</th><th>Estado</th></tr></thead><tbody>` +
      ps.map(p => `<tr class="clic" onclick="ir('ficha','${p.id}')"><td><b>${esc(p.nombreCompleto)}</b>${p.cedula?`<div class="mu" style="font-size:12px">${esc(p.cedula)}</div>`:''}</td>${multi?`<td>${esc(p.iglesiaNombre)}</td>`:''}<td>${badgeEtapa(p)}</td><td>${badgePerfil(p)}</td><td>${esc(p.discipuladorNombre)||'<span class="mu">—</span>'}</td><td>${esc(p.telefono)||'—'}</td><td>${p.estado==='Inactivo'?'<span class="badge">Inactivo</span>':'<span class="badge" style="background:#dcfce7;color:#166534">Activo</span>'}</td></tr>`).join('') +
      '</tbody></table></div>' : '<div class="vacio">No hay discípulos con estos filtros</div>';
  } catch(e){ fallaVista(e, '#listaP'); }
}

/* ---------- formulario persona ---------- */
async function formPersona(p){
  p = p || { estado:'Activo', fechaIngreso:hoyISO(), iglesiaId: S.u.iglesiaId || (S.filtros.iglesiaId||'') };
  const puedeIglesia = esRol('ADMIN'), puedePerfil = esRol('ADMIN','PASTOR'), puedeAsignar = puede('ADMIN','PASTOR','OBRERO_LOCAL');
  abrirModal(p.id ? 'Editar discípulo' : 'Nuevo discípulo', `
    <form id="fPer" onsubmit="return false"><div class="rejilla">
      ${campo('Nombres *', `<input name="nombres" value="${esc(p.nombres)}" required>`)}
      ${campo('Apellidos', `<input name="apellidos" value="${esc(p.apellidos)}">`)}
      ${campo('Cédula', `<input name="cedula" value="${esc(p.cedula)}">`)}
      ${campo('Sexo', `<select name="sexo"><option value="">—</option>${['Masculino','Femenino'].map(x=>`<option ${p.sexo===x?'selected':''}>${x}</option>`).join('')}</select>`)}
      ${campo('Fecha de nacimiento', `<input type="date" name="fechaNacimiento" value="${esc(p.fechaNacimiento)}">`)}
      ${campo('Teléfono', `<input name="telefono" value="${esc(p.telefono)}">`)}
      ${campo('Correo', `<input type="email" name="email" value="${esc(p.email)}">`)}
      ${campo('Fecha de ingreso', `<input type="date" name="fechaIngreso" value="${esc(p.fechaIngreso)}">`)}
      ${campo('Dirección', `<input name="direccion" value="${esc(p.direccion)}">`, true)}
      ${puedeIglesia ? campo('Iglesia *', `<select name="iglesiaId" id="perIglesia" onchange="cargarDiscipuladores()">${opts(iglesiasAct(), p.iglesiaId, 'Selecciona…')}</select>`) : `<input type="hidden" name="iglesiaId" id="perIglesia" value="${esc(p.iglesiaId||S.u.iglesiaId)}">`}
      ${puedeAsignar ? campo('Quién la acompaña', `<select name="discipuladorId" id="perDisc"><option value="">Cargando…</option></select>`) : ''}
      ${campo('Estado', `<select name="estado">${['Activo','Inactivo'].map(x=>`<option ${p.estado===x?'selected':''}>${x}</option>`).join('')}</select>`)}
      ${puedePerfil ? `<div class="campo"><label>Estatus</label><label class="check"><input type="checkbox" name="perfilManual" ${p.perfilManual===true?'checked':''} onchange="$('#perPerfil').disabled=!this.checked"> Asignar manualmente</label><select name="perfilId" id="perPerfil" ${p.perfilManual===true?'':'disabled'}>${opts(S.cfg.perfiles.filter(act), p.perfilId, 'Sin estatus')}</select></div>` : ''}
      ${campo('Notas', `<textarea name="notas" rows="3">${esc(p.notas)}</textarea>`, true)}
    </div>
    ${puedePerfil ? '<p class="mu" style="margin-top:0;font-size:12px">Si no marcas “asignar manualmente”, el estatus se calcula solo según el avance en la ruta.</p>' : ''}
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarPersona(this,'${p.id||''}')">Guardar</button></div></form>`);
  S._discSel = p.discipuladorId || ''; S._discNom = p.discipuladorNombre || 'Quien la acompaña hoy';
  S._perId = p.id || '';
  cargarDiscipuladores();
}
async function cargarDiscipuladores(){
  const ig = $('#perIglesia').value, sel = $('#perDisc');
  if (!sel) return;
  if (!ig){ sel.innerHTML = '<option value="">Primero elige la iglesia</option>'; return; }
  try {
    let ops = [];
    try { ops = (await api('equipo', { iglesiaId: ig })).filter(x => x.id !== S._perId); } catch(e){}
    if (S._discSel && !ops.some(x => x.id === S._discSel)) ops = [{ id:S._discSel, nombre:S._discNom }, ...ops];
    sel.innerHTML = opts(ops, S._discSel, 'Nadie todavía');
  } catch(e){ err(e); }
}
async function guardarPersona(btn, id){
  const d = leerForm('fPer'); d.id = id || '';
  if (!d.nombres.trim()) return toast('El nombre es obligatorio','err');
  await conBoton(btn, async () => {
    const r = await api('guardarPersona', d);
    cerrarModal(); toast('Guardado','ok');
    if (S.vista === 'ficha') vFicha(r.id); else ir('ficha', r.id);
  });
}

/* =========================================================
   FICHA DEL DISCÍPULO
   ========================================================= */
async function vFicha(id){
  if (S.vista !== 'ficha') return;
  titulo('Ficha del discípulo');
  $('#topAcc').innerHTML = `<button class="btn" onclick="ir('personas')">← Volver</button>`;
  if (!S.ficha || S.ficha.persona.id !== id){ cargando(); S.fichaTab = 'ruta'; }
  try { S.ficha = await api('obtenerPersona', { id }); pintarFicha(); } catch(e){ fallaVista(e); }
}
function pintarFicha(){
  const F = S.ficha, p = F.persona;
  const a90 = F.asistencia90;
  const tabs = [['ruta','Ruta de discipulado'],['segui','Seguimiento'],['datos','Datos'],['hitos','Hitos'],['asis','Asistencia'],['red','Red']];
  $('#vista').innerHTML = `
    <div class="card">
      <div class="ficha-cab">
        <div class="avatar" data-foto="${p.fotoEn ? esc(p.id) : ''}" data-ver="${esc(p.fotoEn||'')}">${esc(iniciales(p.nombreCompleto))}</div>
        <div style="flex:1;min-width:200px">
          <h2>${esc(p.nombreCompleto)} ${p.estado==='Inactivo'?'<span class="badge">Inactivo</span>':''}</h2>
          <div class="mu">${p.codigo ? esc(p.codigo)+' · ' : ''}${esc(p.iglesiaNombre) || 'Sin iglesia'}${p.atendida===false ? ' · <a onclick="ir(\'nuevos\')">Por atender</a>' : ''}${p.discipuladorNombre ? ' · La acompaña <b>'+esc(p.discipuladorNombre)+'</b>' : ''}</div>
          <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">${badgeEtapa(p)} ${badgePerfil(p)} ${p.perfilManual===true?'<span class="badge">estatus manual</span>':''}</div>
        </div>
        <div class="kpis ficha-kpis">
          <div class="kpi"><span>Completadas</span><b>${F.avances.filter(a=>a.estado==='Completado').length}</b></div>
          <div class="kpi"><span>Asist. 90d</span><b>${a90.total?Math.round(a90.presentes*100/a90.total)+'%':'—'}</b></div>
          <div class="kpi"><span>Su red</span><b>${F.tamRed}</b></div>
        </div>
      </div>
      <div class="tabs">${tabs.map(t=>`<a class="${S.fichaTab===t[0]?'activo':''}" onclick="S.fichaTab='${t[0]}';pintarFicha()">${t[1]}</a>`).join('')}</div>
      <div id="fichaCont"></div>
    </div>`;
  ({ ruta:tabRuta, segui:tabSeguimiento, datos:tabDatos, hitos:tabHitos, asis:tabAsis, red:tabRed })[S.fichaTab]();
}

function tabRuta(){
  const F = S.ficha, av = {}; F.avances.forEach(a => av[a.etapaId] = a);
  const pils = pilaresAct();
  if (!S.cfg.etapas.some(act)){ $('#fichaCont').innerHTML = `<div class="vacio">La ruta aún no tiene etapas.${puede('GESTIONA')?' Créalas en <a onclick="ir(\'config\')">Acomodar la ruta</a>.':''}</div>`; return; }
  const pr = pilar(F.persona.pilarRutaId), tope = pr ? Number(pr.orden) : -1, manda = puede('ADMIN','PASTOR');
  $('#fichaCont').innerHTML = (F.pase ? htmlPase(F.pase) : '') + pils.map(pl => {
    // Se cierra el pilar que necesita la aprobación del pastor, y lo que viene después
    const es = etapasDe(pl.id), cerrado = !manda && pr && pils.some(x => Number(x.orden) > tope && Number(x.orden) <= Number(pl.orden) && etapasDe(x.id).length && !etapasDe(x.id)[0].responsable);
    const hechas = es.filter(e => av[e.id] && av[e.id].estado==='Completado').length;
    return `<div class="pilar"><div class="pilar-tit"><span class="punto" style="background:${esc(pl.color)};width:12px;height:12px"></span>${esc(pl.nombre)} <span class="mu" style="font-weight:400">${es.length ? hechas+' de '+es.length : 'sin etapas aún'}${cerrado && es.length ? ' · se abre cuando el pastor apruebe el paso' : ''}</span></div>
      ${es.length ? `<div class="etapas">${es.map(e => {
        const a = av[e.id], st = a ? a.estado : 'Pendiente';
        const lec = Number(e.lecciones)||0;
        return `<div class="etapa ${st==='Completado'?'Completado':st==='En curso'?'curso':''}">
          <b>${esc(e.nombre)}</b>
          <div class="mu" style="font-size:12px">${st==='Completado' ? '✓ Completada el '+fFecha(a.fechaFin)+(a.horaFin ? ', '+fHora(a.horaFin) : '') : st==='En curso' ? '● En curso desde '+fFecha(a.fechaInicio) : 'Pendiente'}${lec && a ? ' · Lecciones '+(a.leccionesHechas||0)+'/'+lec : ''}</div>
          ${a && a.observacion ? `<div style="font-size:12px;margin-top:6px">${esc(a.observacion)}</div>` : ''}
          ${st !== 'Completado' && e.responsable && !puedeMarcar(e) ? `<div class="mu" style="font-size:12px">La marca el ${e.responsable === 'LIDER' ? 'líder de grupo' : 'consolidador'}</div>` : ''}
          <div class="acc ${puedeMarcar(e) && !cerrado ? '' : 'oculto'}">
            ${!a ? `${e.responsable === 'LIDER' ? '' : `<button class="btn sm" onclick="avance('${e.id}','En curso')">Iniciar</button>`}<button class="btn sm ok" onclick="avance('${e.id}','Completado')">Completar</button>` : ''}
            ${a && st==='En curso' ? `<button class="btn sm ok" onclick="avance('${e.id}','Completado')">Completar</button>` : ''}
            ${a ? `<button class="btn sm" onclick="formAvance('${e.id}')">Editar</button><button class="btn sm peligro" onclick="quitarAvance('${a.id}')">Quitar</button>` : ''}
          </div></div>`; }).join('')}</div>` : ''}
    </div>`;
  }).join('');
}
async function avance(etapaId, estado){
  try { const f = await api('guardarAvance', { personaId:S.ficha.persona.id, etapaId, estado }); if (!f) return terminoAcompanar(); S.ficha = f; toast(estado==='Completado'?'Etapa completada':'Etapa iniciada','ok'); pintarFicha(); } catch(e){ err(e); }
}
// El consolidador solo marca las etapas que le tocan
const puedeMarcar = e => S.ficha.edita || (S.ficha.consolida && e.responsable === 'CONSOLIDADOR');
function terminoAcompanar(){ S.ficha = null; toast('¡Buen trabajo! Avisamos a los pilares para que le asignen su líder de grupo', 'ok'); ir('personas'); }
function formAvance(etapaId){
  const e = etapa(etapaId), a = S.ficha.avances.find(x => x.etapaId === etapaId) || { estado:'En curso', fechaInicio:hoyISO() };
  const lec = Number(e.lecciones)||0;
  abrirModal(e.nombre, `<form id="fAv" onsubmit="return false"><div class="rejilla">
    ${campo('Estado', `<select name="estado">${['En curso','Completado'].map(x=>`<option ${a.estado===x?'selected':''}>${x}</option>`).join('')}</select>`)}
    ${campo('Fecha de inicio', `<input type="date" name="fechaInicio" value="${esc(a.fechaInicio)}">`)}
    ${campo('Fecha de culminación', `<input type="date" name="fechaFin" value="${esc(a.fechaFin)}">`)}
    ${e.responsable === 'LIDER' ? campo('Hora', `<input type="time" name="horaFin" value="${esc((a.horaFin||'').slice(0,5))}">`) : ''}
    ${lec ? campo('Lecciones hechas (de '+lec+')', `<input type="number" min="0" max="${lec}" name="leccionesHechas" value="${esc(a.leccionesHechas)}">`) : ''}
    ${campo('Observación', `<textarea name="observacion" rows="3">${esc(a.observacion)}</textarea>`, true)}
  </div><div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarAvanceForm(this,'${etapaId}')">Guardar</button></div></form>`);
}
async function guardarAvanceForm(btn, etapaId){
  const d = leerForm('fAv'); d.personaId = S.ficha.persona.id; d.etapaId = etapaId;
  await conBoton(btn, async () => { const f = await api('guardarAvance', d); cerrarModal(); if (!f) return terminoAcompanar(); S.ficha = f; toast('Guardado','ok'); pintarFicha(); });
}
async function quitarAvance(id){
  if (!confirm('¿Quitar este registro de avance?')) return;
  try { S.ficha = await api('eliminarAvance', { id }); pintarFicha(); } catch(e){ err(e); }
}

function tabDatos(){
  const p = S.ficha.persona;
  const fila = (l, v) => `<div class="lista-item"><span class="mu">${l}</span><b style="text-align:right">${v || '—'}</b></div>`;
  $('#fichaCont').innerHTML = `<div style="max-width:640px">
    ${fila('Cédula', esc(p.cedula))}${fila('Sexo', esc(p.sexo))}${fila('Nacimiento', fFecha(p.fechaNacimiento))}
    ${fila('Teléfono', esc(p.telefono))}${fila('Correo', esc(p.email))}${fila('Dirección', esc(p.direccion))}
    ${fila('Iglesia', esc(p.iglesiaNombre))}${fila('Fecha de ingreso', fFecha(p.fechaIngreso))}${fila('Quién la acompaña', esc(p.discipuladorNombre))}
    ${fila('Notas', esc(p.notas))}
    ${S.ficha.edita ? `<div style="margin-top:14px"><button class="btn pri" onclick='formPersona(S.ficha.persona)'>Editar datos</button></div>` : ''}</div>`;
}

function tabHitos(){
  const F = S.ficha, mapa = {}; F.hitos.forEach(h => mapa[h.hitoId] = h);
  const hs = S.cfg.hitos.filter(act).sort(porOrden);
  $('#fichaCont').innerHTML = hs.length ? hs.map(h => { const r = mapa[h.id];
    return `<div class="lista-item"><div><b>${esc(h.nombre)}</b><div class="mu" style="font-size:12px">${r ? '✓ '+fFecha(r.fecha)+(r.nota?' · '+esc(r.nota):'') : 'Sin registrar'}</div></div>
      <div style="display:flex;gap:6px" class="${F.edita ? '' : 'oculto'}">${r ? `<button class="btn sm" onclick="formHitoP('${h.id}')">Editar</button><button class="btn sm peligro" onclick="quitarHitoP('${r.id}')">Quitar</button>` : `<button class="btn sm ok" onclick="formHitoP('${h.id}')">Registrar</button>`}</div></div>`; }).join('')
    : '<div class="vacio">No hay hitos configurados</div>';
}
function formHitoP(hitoId){
  const h = S.cfg.hitos.find(x=>x.id===hitoId), r = S.ficha.hitos.find(x=>x.hitoId===hitoId) || { fecha:hoyISO() };
  abrirModal(h.nombre, `<form id="fHp" onsubmit="return false">
    ${campo('Fecha', `<input type="date" name="fecha" value="${esc(r.fecha)}">`)}
    ${campo('Nota', `<input name="nota" value="${esc(r.nota)}">`)}
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarHitoP(this,'${hitoId}')">Guardar</button></div></form>`);
}
async function guardarHitoP(btn, hitoId){
  const d = leerForm('fHp'); d.personaId = S.ficha.persona.id; d.hitoId = hitoId;
  await conBoton(btn, async () => { S.ficha = await api('guardarHitoPersona', d); cerrarModal(); toast('Guardado','ok'); pintarFicha(); });
}
async function quitarHitoP(id){ if(!confirm('¿Quitar este hito?')) return; try { S.ficha = await api('eliminarHitoPersona', { id }); pintarFicha(); } catch(e){ err(e); } }

function tabAsis(){
  const as = S.ficha.asistencias;
  $('#fichaCont').innerHTML = as.length ? `<div class="tabla"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Etapa</th><th>Asistió</th></tr></thead><tbody>` +
    as.map(a => `<tr><td>${fFecha(a.fecha)}</td><td>${esc(a.tipo)}</td><td>${esc((etapa(a.etapaId)||{}).nombre||'—')}</td><td>${a.presente===true?'<span class="badge" style="background:#dcfce7;color:#166534">Sí</span>':'<span class="badge" style="background:#fee2e2;color:#991b1b">No</span>'}</td></tr>`).join('') +
    '</tbody></table></div>' : '<div class="vacio">Sin registros de asistencia. Se cargan desde el módulo Asistencia.</div>';
}

function tabRed(){
  const F = S.ficha, p = F.persona;
  $('#fichaCont').innerHTML = `
    <div class="lista-item"><span class="mu">La acompaña</span>${p.discipuladorId ? `<a onclick="ir('ficha','${p.discipuladorId}')"><b>${esc(p.discipuladorNombre)}</b></a>` : '<b>—</b>'}</div>
    <div class="lista-item"><span class="mu">Personas en toda su red (incluye discípulos de sus discípulos)</span><b>${F.tamRed}</b></div>
    <h3 style="margin:18px 0 8px;font-size:14px">Discípulos directos (${F.directos.length})</h3>
    ${F.directos.length ? `<div class="tabla"><table><thead><tr><th>Nombre</th><th>Etapa</th><th>Perfil</th><th>Estado</th></tr></thead><tbody>` +
      F.directos.map(d => `<tr class="clic" onclick="ir('ficha','${d.id}')"><td><b>${esc(d.nombreCompleto)}</b></td><td>${badgeEtapa(d)}</td><td>${badgePerfil(d)}</td><td>${esc(d.estado)}</td></tr>`).join('') + '</tbody></table></div>'
      : '<div class="vacio">Aún no discipula a nadie</div>'}`;
}

/* =========================================================
   ASISTENCIA
   ========================================================= */
let ASIS = { fecha:'', tipo:TIPOS_ASIS[0], iglesiaId:'', etapaId:'', datos:null };
function vAsistencia(){
  titulo('Asistencia');
  if (!ASIS.fecha) ASIS.fecha = hoyISO();
  if (!ASIS.iglesiaId) ASIS.iglesiaId = S.u.iglesiaId || '';
  const multi = esRol('ADMIN');
  $('#vista').innerHTML = `<div class="card"><div class="filtros">
      ${multi ? campo('Iglesia', `<select id="asIg">${opts(iglesiasAct(), ASIS.iglesiaId, 'Selecciona…')}</select>`) : ''}
      ${campo('Fecha', `<input type="date" id="asFecha" value="${ASIS.fecha}">`)}
      ${campo('Tipo de reunión', `<select id="asTipo">${TIPOS_ASIS.map(t=>`<option ${t===ASIS.tipo?'selected':''}>${t}</option>`).join('')}</select>`)}
      ${campo('Solo de la etapa', `<select id="asEtapa">${optsEtapas(ASIS.etapaId, 'Todas')}</select>`)}
      <button class="btn pri" onclick="cargarAsis()">Cargar lista</button>
    </div></div><div id="asLista"></div>`;
  if (ASIS.iglesiaId || !multi) cargarAsis();
}
async function cargarAsis(){
  const ig = $('#asIg');
  ASIS.iglesiaId = ig ? ig.value : (S.u.iglesiaId||''); ASIS.fecha = $('#asFecha').value; ASIS.tipo = $('#asTipo').value; ASIS.etapaId = $('#asEtapa').value;
  if (ig && !ASIS.iglesiaId) return toast('Selecciona la iglesia','err');
  turnoNuevo(); $('#asLista').innerHTML = '<div class="vacio carga" role="status">Cargando…</div>';
  try {
    const d = await api('asistenciaDelDia', { iglesiaId:ASIS.iglesiaId, fecha:ASIS.fecha, tipo:ASIS.tipo, etapaId:ASIS.etapaId });
    ASIS.datos = d;
    const ya = Object.keys(d.marcas).length;
    $('#asLista').innerHTML = d.personas.length ? `<div class="card" style="padding:0">
      <div class="card-cab barra-asis" style="padding:14px 16px;margin:0;border-bottom:1px solid var(--bd)">
        <div><b>${ASIS.tipo}</b> · ${fFecha(ASIS.fecha)} <span class="mu">· ${d.personas.length} personas${ya?' · ya registrada antes':''}</span></div>
        <div style="display:flex;gap:8px;align-items:center"><span id="asCont" class="mu"></span><button class="btn sm" onclick="marcarTodos(true)">Todos</button><button class="btn sm" onclick="marcarTodos(false)">Ninguno</button><button class="btn pri" onclick="guardarAsis(this)">Guardar asistencia</button></div>
      </div>
      ${d.personas.map(p => `<label class="asis-fila"><input type="checkbox" data-id="${p.id}" ${d.marcas[p.id]===true?'checked':''} onchange="contarAsis()"><div style="flex:1"><b>${esc(p.nombreCompleto)}</b><div class="mu" style="font-size:12px">${esc(p.discipuladorNombre ? 'La acompaña '+p.discipuladorNombre : '')}</div></div>${badgeEtapa(p)}</label>`).join('')}
    </div>` : '<div class="card vacio">No hay discípulos activos para esta selección</div>';
    contarAsis();
  } catch(e){ fallaVista(e, '#asLista'); }
}
function marcarTodos(v){ document.querySelectorAll('#asLista input[type=checkbox]').forEach(c => c.checked = v); contarAsis(); }
function contarAsis(){ const c=document.querySelectorAll('#asLista input[type=checkbox]'), m=[...c].filter(x=>x.checked).length; const el=$('#asCont'); if(el) el.textContent = m+' de '+c.length+' presentes'; }
async function guardarAsis(btn){
  const registros = [...document.querySelectorAll('#asLista input[type=checkbox]')].map(c => ({ personaId:c.dataset.id, presente:c.checked }));
  await conBoton(btn, async () => { const r = await api('registrarAsistencia', { fecha:ASIS.fecha, tipo:ASIS.tipo, registros }); toast('Asistencia guardada ('+r.guardados+')','ok'); });
}

/* =========================================================
   ZONAS E IGLESIAS (admin)
   ========================================================= */
function vIglesias(){
  if (S.vista !== 'iglesias') return;
  titulo('Iglesias y zonas');
  const zonas = S.cfg.zonas.slice().sort((a,b)=>String(a.nombre).localeCompare(b.nombre,'es'));
  const igs = S.cfg.iglesias.slice().sort((a,b)=>String(a.nombre).localeCompare(b.nombre,'es'));
  $('#vista').innerHTML = `
    <div class="card"><div class="card-cab"><h3>Zonas</h3><button class="btn pri sm" onclick="formZona()">+ Zona</button></div>
      ${zonas.length ? `<div class="tabla"><table><thead><tr><th>Zona</th><th>Iglesias</th><th>Estado</th><th></th></tr></thead><tbody>${zonas.map(z=>`<tr><td><b>${esc(z.nombre)}</b><div class="mu" style="font-size:12px">${esc(z.descripcion)}</div></td><td>${igs.filter(i=>i.zonaId===z.id).length}</td><td>${act(z)?'Activa':'Inactiva'}</td><td style="text-align:right"><button class="btn sm" onclick="formZona('${z.id}')">Editar</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="vacio">Las zonas son opcionales: sirven para agrupar iglesias en las estadísticas</div>'}
    </div>
    <div class="card"><div class="card-cab"><h3>Iglesias</h3><button class="btn pri sm" onclick="formIglesia()">+ Iglesia</button></div>
      ${igs.length ? `<div class="tabla"><table><thead><tr><th>Iglesia</th><th>Zona</th><th>Ciudad</th><th>Teléfono</th><th>Estado</th><th></th></tr></thead><tbody>${igs.map(i=>`<tr><td><b>${esc(i.nombre)}</b></td><td>${esc((zona(i.zonaId)||{}).nombre||'—')}</td><td>${esc(i.ciudad)||'—'}</td><td>${esc(i.telefono)||'—'}</td><td>${act(i)?'Activa':'Inactiva'}</td><td style="text-align:right"><button class="btn sm" onclick="formIglesia('${i.id}')">Editar</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="vacio">Registra la primera iglesia de la red</div>'}
    </div>`;
}
function formZona(id){
  const z = S.cfg.zonas.find(x=>x.id===id) || { activo:true };
  abrirModal(id?'Editar zona':'Nueva zona', `<form id="fZ" onsubmit="return false">
    ${campo('Nombre *', `<input name="nombre" value="${esc(z.nombre)}">`)}${campo('Descripción', `<input name="descripcion" value="${esc(z.descripcion)}">`)}
    <label class="check"><input type="checkbox" name="activo" ${act(z)?'checked':''}> Activa</label>
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarCfg(this,'guardarZona','fZ','${id||''}',vIglesias)">Guardar</button></div></form>`);
}
function formIglesia(id){
  const i = S.cfg.iglesias.find(x=>x.id===id) || { activo:true };
  abrirModal(id?'Editar iglesia':'Nueva iglesia', `<form id="fI" onsubmit="return false"><div class="rejilla">
    ${campo('Nombre *', `<input name="nombre" value="${esc(i.nombre)}">`)}
    ${campo('Zona', `<select name="zonaId">${opts(S.cfg.zonas.filter(act), i.zonaId, 'Sin zona')}</select>`)}
    ${campo('Ciudad', `<input name="ciudad" value="${esc(i.ciudad)}">`)}${campo('Teléfono', `<input name="telefono" value="${esc(i.telefono)}">`)}
    ${campo('Dirección', `<input name="direccion" value="${esc(i.direccion)}">`, true)}</div>
    <label class="check"><input type="checkbox" name="activo" ${act(i)?'checked':''}> Activa</label>
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarCfg(this,'guardarIglesia','fI','${id||''}',vIglesias)">Guardar</button></div></form>`);
}
// Guarda cualquier catálogo que devuelva la configuración completa
async function guardarCfg(btn, accion, formId, id, repintar){
  const d = leerForm(formId); d.id = id || '';
  if (!String(d.nombre||'').trim()) return toast('El nombre es obligatorio','err');
  await conBoton(btn, async () => { S.cfg = await api(accion, d); cerrarModal(); toast('Guardado','ok'); repintar(); });
}

/* =========================================================
   CUENTAS Y ACCESOS
   ========================================================= */
let USUARIOS = [], F_USU = '';
async function vUsuarios(){
  if (S.vista !== 'usuarios') return;
  titulo('Cuentas y accesos');
  if (esRol('ADMIN','PASTOR')) $('#topAcc').innerHTML = `<button class="btn pri" onclick="formUsuario()">+ Nueva cuenta</button>`;
  cargando();
  try {
    USUARIOS = await api('listarUsuarios');
    if (S.vista !== 'usuarios') return;
    $('#vista').innerHTML = `<p class="mu" style="margin-top:0">${esRol('ADMIN','PASTOR') ? 'Toca Editar para darle a alguien su perfil y su iglesia, cambiarle la clave o corregir sus datos.' : 'Quien pierde el acceso no puede entrar a la app. Sus datos se conservan y puedes devolvérselo.'}</p>
      ${campo('Buscar', `<input id="usBus" placeholder="Nombre, usuario, iglesia o perfil" autocomplete="off" value="${esc(F_USU)}" oninput="pintarUsuarios()">`)}<div class="card" style="padding:0" id="usLista"></div>`;
    pintarUsuarios();
  } catch(e){ fallaVista(e); }
}
const perfilDe = u => [...(u.rol === 'MIEMBRO' ? [] : [u.rol === 'PASTOR' && u.sexo === 'Femenino' ? 'Pastora' : ROL_TXT[u.rol] || u.rol]), ...textoCargos(u.cargos), ...(u.lidera ? ['Líder de grupo'] : []), ...(u.colabora ? ['Colaborador de grupo'] : [])].join(', ') || (u.visitante ? 'Visitante' : 'Miembro');
// Igual que en la base: nadie le quita el acceso a quien está a su altura o más arriba
const alturaDe = u => u.rol === 'ADMIN' ? (u.principal ? 1 : 2) : (u.cargos || []).some(c => c.cargo === 'OBISPO') ? 3 : (u.cargos || []).some(c => c.cargo === 'COORDINADOR') ? 4 : 5;
function pintarUsuarios(){
  F_USU = $('#usBus').value;
  const b = sinAcentos(F_USU), l = USUARIOS.filter(x => sinAcentos([x.nombre, x.usuario, x.iglesiaNombre, perfilDe(x)].join(' ')).includes(b)), edita = esRol('ADMIN','PASTOR'), quita = puede('GESTIONA') && S.u.base >= 8;
  $('#usLista').innerHTML = l.length ? `<div class="mu" style="padding:12px 14px">${l.length} ${l.length === 1 ? 'cuenta' : 'cuentas'}${l.length > 200 ? '. Se muestran las primeras 200: usa el buscador' : ''}</div><div class="tabla" style="border:0;border-top:1px solid var(--bd);border-radius:0"><table><thead><tr><th>Nombre</th><th>Perfil</th><th>Iglesia</th><th>Último acceso</th><th>Acceso</th><th></th></tr></thead><tbody>` +
    l.slice(0, 200).map(x => `<tr><td><b>${esc(x.nombre)}</b><div class="mu" style="font-size:12px">${esc(x.usuario)}</div></td><td><div>${esc(perfilDe(x))}${x.principal?' <span class="badge">Principal</span>':''}</div></td><td>${esc(x.iglesiaNombre || x.zonaNombre) || '—'}</td><td>${x.ultimoAcceso?fFecha(x.ultimoAcceso):'Nunca'}</td><td>${x.activo?'Activo':'<span class="badge" style="background:#fee2e2;color:#991b1b">Sin acceso</span>'}</td><td style="text-align:right"><div class="ev-acc" style="margin:0;justify-content:flex-end;flex-wrap:nowrap">${edita ? `<button class="btn sm" onclick="formUsuario('${x.id}')">Editar</button>` : ''}${quita && x.id !== S.u.id && alturaDe(S.u) < alturaDe(x) ? `<button class="btn sm ${x.activo?'peligro':'ok'}" onclick="cambiarAcceso(this,'${x.id}',${!x.activo})">${x.activo?'Quitar acceso':'Devolver acceso'}</button>` : ''}</div></td></tr>`).join('') +
    '</tbody></table></div>' : '<div class="vacio">Nadie con esos datos</div>';
}
async function cambiarAcceso(btn, id, activo){
  const x = USUARIOS.find(u => u.id === id);
  if (!activo && !confirm(`¿Quitarle el acceso a ${x.nombre}? No podrá entrar a la app hasta que se lo devuelvas.`)) return;
  await conBoton(btn, async () => { await api('cambiarAcceso', { id, activo }); x.activo = activo; toast(activo ? 'Acceso devuelto' : 'Acceso quitado', 'ok'); pintarUsuarios(); });
}
/* ---------- el perfil y la iglesia de una cuenta ---------- */
// Cada perfil es un texto: el cargo y, si hace falta, su pilar o si es pastor o pastora
const textoPerfil = v => { const [c, x] = v.split(':'); return c === 'PASTOR' ? (x === 'Femenino' ? 'Pastora' : 'Pastor') : c === 'ADMIN' ? 'Administrador' : c === 'DEVOCIONAL' ? 'Escribe los devocionales' : textoCargos([{ cargo:c, pilarId:x }])[0]; };
const perfilesDe = u => [...(u.rol === 'PASTOR' ? ['PASTOR:' + (u.sexo || '')] : u.rol === 'ADMIN' ? ['ADMIN'] : []), ...(u.cargos || []).map(c => c.cargo + (c.pilarId ? ':' + c.pilarId : ''))];
const nivelDe = v => /^(ADMIN|OBISPO|COORDINADOR)/.test(v) ? 'red' : /^PASTOR/.test(v) ? 'pastor' : /^(OBRERO_LOCAL|COLABORADOR|CONSOLIDADOR)/.test(v) ? 'local' : '';
function comoPerfil(l){
  const p = l.find(v => /^PASTOR/.test(v)) || '';
  return { rol: l.includes('ADMIN') ? 'ADMIN' : p ? 'PASTOR' : 'MIEMBRO', sexo: p.split(':')[1] || '', cargos: l.filter(v => v && !/^(ADMIN|PASTOR|MIEMBRO)/.test(v)).map(v => ({ cargo:v.split(':')[0], pilarId:v.split(':')[1] || '' })) };
}
// Solo los que puede dar quien está conectado. "otros" son los elegidos en las demás casillas
function opcionesPerfil(sel, otros, soloIglesia){
  const admin = esRol('ADMIN'), op = v => (otros || []).includes(v) && v !== sel ? '' : `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(textoPerfil(v))}</option>`,
    por = c => conEtapas().map(p => op(c + ':' + p.id)).join(''), gr = (t, h) => h ? `<optgroup label="${t}">${h}</optgroup>` : '';
  const igl = (admin ? op('PASTOR:Masculino') + op('PASTOR:Femenino') : '') + op('CONSOLIDADOR') + por('OBRERO_LOCAL') + por('COLABORADOR');
  const red = admin && !soloIglesia ? op('OBISPO') + op('COORDINADOR') + por('OBRERO_RED') + op('DEVOCIONAL') + op('ADMIN') : '';
  // Uno que ya tiene y que aquí no se puede dar, para no quitárselo sin querer
  return (sel && sel !== 'MIEMBRO' && !(igl + red).includes(`value="${esc(sel)}"`) ? op(sel) : '') + gr('En su iglesia', igl) + gr('En toda la red', red);
}
let PF = null; // { l: perfiles elegidos, ig: su iglesia, de: la que tenía, visita: todavía es visitante }
function pintarPerfil(){
  const red = PF.l.some(v => nivelDe(v) === 'red'), admin = esRol('ADMIN'), igs = iglesiasAct(), mia = iglesia(PF.ig);
  const casilla = (v, i) => campo(i ? 'También es' : 'Perfil', `<select onchange="cambiarPerfil(${i}, this.value)">${i ? '<option value="">Nada más</option>' : PF.visita ? `${!PF.ig || PF.ig === PF.de ? '<option value="">Visitante</option>' : ''}<option value="MIEMBRO" ${v === 'MIEMBRO' ? 'selected' : ''}>Miembro</option>` : '<option value="">Miembro</option>'}${opcionesPerfil(v, PF.l)}</select>`);
  const nota = red ? 'Es de toda la red: no depende de una iglesia.' : PF.visita && !PF.l[0] ? (PF.ig ? `Pidió ser parte de ${esc((mia || {}).nombre || 'una iglesia')}. Elige su perfil para aceptarlo.` : 'Todavía no ha elegido iglesia. Puedes elegirla tú.')
    : !PF.ig && !PF.l[0] ? 'Sin iglesia queda como visitante.' : '';
  $('#uPerfil').innerHTML = `<div class="rejilla">${red ? '' : campo('Iglesia', admin ? `<select id="uIg" onchange="cambiarIglesiaU(this.value)">${opts(mia && !igs.includes(mia) ? [mia, ...igs] : igs, PF.ig, 'Sin iglesia')}</select>` : `<input value="${esc((mia || {}).nombre || '')}" disabled>`)}${PF.l.map(casilla).join('')}</div>
    ${nota ? `<p class="mu" style="margin:-4px 0 10px">${nota}</p>` : ''}${PF.l[PF.l.length - 1] && PF.l[0] !== 'MIEMBRO' ? '<button type="button" class="enlace" onclick="PF.l.push(\'\');pintarPerfil()">+ Darle otro perfil más</button>' : ''}`;
}
function cambiarPerfil(i, v){
  const n = nivelDe(v);
  PF.l[i] = v;
  // El pastor ya hace todo lo de su iglesia, y quien dirige la red no es de una sola
  PF.l = PF.l.filter((x, j) => x && PF.l.indexOf(x) === j && (x === v || !n || (x !== 'MIEMBRO' && (!nivelDe(x) || (nivelDe(x) === n && n !== 'pastor')))));
  if (!PF.l.length) PF.l = [''];
  pintarPerfil();
}
function cambiarIglesiaU(ig){
  PF.ig = ig;
  // Ponerle iglesia a un visitante es aceptarlo, y quitársela es dejarlo como visitante
  if (PF.visita && ig && !PF.l[0]) PF.l[0] = 'MIEMBRO'; else if (!ig && PF.l[0] === 'MIEMBRO') PF.l[0] = '';
  pintarPerfil(); if ($('#uPer')) cargarPersonasU();
}
// Lo que hay que confirmar antes de guardar
function avisoPerfil(x){
  const era = perfilesDe(x), nuevos = PF.l.filter(v => v && !era.includes(v)), de = iglesia(x.iglesiaId), a = iglesia(PF.ig);
  return nuevos.includes('ADMIN') ? `${x.nombre} podrá ver y cambiar todo en la red.` : nuevos.some(v => nivelDe(v) === 'red') ? `${x.nombre} podrá quitar accesos y cambiar la ruta de toda la red.`
    : era.includes('ADMIN') && !PF.l.includes('ADMIN') ? `${x.nombre} dejará de ser administrador.`
    : de && !x.visitante && !PF.l.some(v => nivelDe(v) === 'red') && PF.ig !== x.iglesiaId ? (a ? `${x.nombre} pasará de ${de.nombre} a ${a.nombre}.` : `${x.nombre} saldrá de ${de.nombre} y quedará como visitante.`) : '';
}

function formUsuario(id){
  const igs = iglesiasAct(), yo = id === S.u.id, x = USUARIOS.find(u => u.id === id) || { rol:'MIEMBRO', activo:true, cargos:[], iglesiaId:S.u.iglesiaId || (igs.length === 1 ? igs[0].id : '') };
  const l = perfilesDe(x); PF = { l: l.length ? l : [''], ig: x.iglesiaId || '', de: x.iglesiaId || '', visita: !!x.visitante }; PF.antes = JSON.stringify([PF.l, PF.ig]);
  abrirModal(id ? 'Editar cuenta' : 'Nueva cuenta', `<form id="fU" onsubmit="return false">
  ${id ? '' : '<p class="mu" style="margin-top:0">Lo más fácil es que cada persona cree su propia cuenta desde la app. Usa esto si no puede hacerlo.</p>'}
  ${yo ? `<p class="mu" style="margin-top:0">Perfil: ${esc(perfilDe(x))}. El tuyo ${S.u.rol === 'ADMIN' ? 'lo cambia otro administrador' : 'lo cambia el administrador'}.</p>` : '<div id="uPerfil" class="u-perfil"></div>'}
  <div class="rejilla">
    ${id ? campo('Nombre completo *', `<input name="nombre" value="${esc(x.nombre)}">`) : campo('Nombres *', '<input name="nombres" maxlength="80">') + campo('Apellidos', '<input name="apellidos" maxlength="80">')}
    ${campo('Usuario *', `<input name="usuario" value="${esc(x.usuario)}" autocapitalize="off" autocomplete="off" placeholder="ej: maria.perez">`)}
    ${campo(id ? 'Nueva clave (déjala vacía para no cambiarla)' : 'Clave inicial *', `<input name="clave" type="text" autocomplete="off" placeholder="mínimo 8, con letras y números">`)}
    ${!id || (!x.personaId && !yo) ? campo(id ? 'Su ficha de persona' : '¿Ya está en Discípulos?', `<select name="personaId" id="uPer"><option value="">Cargando…</option></select>`) : ''}
  </div>
  ${yo ? '' : `<label class="check"><input type="checkbox" name="activo" ${x.activo ? 'checked' : ''}> Puede entrar a la app</label>`}
  <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarUsuario(this,'${id || ''}')">Guardar</button></div></form>`);
  if (!yo) pintarPerfil();
  if ($('#uPer')) cargarPersonasU();
}
// Las personas de esa iglesia que todavía no tienen cuenta
async function cargarPersonasU(){
  const sel = $('#uPer'), ig = PF.ig, nadie = $('#fU [name=nombres]') ? 'No, es alguien nuevo' : 'Sin vincular';
  if (!ig) return void (sel.innerHTML = `<option value="">${nadie}</option>`);
  try { const con = new Set(USUARIOS.map(u => u.personaId)), ops = await api('opcionesPersonas', { iglesiaId:ig }); if (PF.ig === ig) sel.innerHTML = opts(ops.filter(p => !con.has(p.id)), '', nadie); } catch(e){ err(e); }
}
async function guardarUsuario(btn, id){
  const d = leerForm('fU'), x = USUARIOS.find(u => u.id === id), toca = id !== S.u.id && JSON.stringify([PF.l, PF.ig]) !== PF.antes;
  if (!PF.ig && PF.l.some(v => v === 'MIEMBRO' || ['pastor','local'].includes(nivelDe(v)))) return toast('Elige su iglesia', 'err');
  const aviso = toca && x ? avisoPerfil(x) : '';
  if (aviso && !confirm(aviso + ' ¿Continuar?')) return;
  await conBoton(btn, async () => {
    if (!x) await crearCuenta(d);
    else {
      // La clave y los datos van por su lado: si no cambiaron, no hay que esperarlos
      if (d.clave || d.personaId || d.nombre.trim() !== x.nombre || d.usuario.trim().toLowerCase() !== x.usuario || (d.activo !== undefined && d.activo !== x.activo))
        await api('guardarUsuario', { id, nombre:d.nombre, usuario:d.usuario, clave:d.clave, activo: d.activo === undefined ? x.activo : d.activo, rol:x.rol, iglesiaId:x.iglesiaId, zonaId:x.zonaId, personaId:d.personaId || x.personaId });
      if (toca) await api('darPerfil', Object.assign({ id, iglesiaId:PF.ig }, comoPerfil(PF.l)));
    }
    cerrarModal(); toast('Cuenta guardada', 'ok'); refrescarAvisos(); vUsuarios();
  });
}
async function crearCuenta(d){
  if (!d.nombres.trim()) throw new Error('El nombre es obligatorio');
  if (!d.clave) throw new Error('Asigna una clave inicial');
  // Si el intento anterior falló por el usuario o la clave, se sigue con la misma ficha
  const personaId = d.personaId || PF.ficha || (PF.ficha = await api('fichaParaCuenta', { nombres:d.nombres, apellidos:d.apellidos, iglesiaId:PF.ig }));
  const l = await api('guardarUsuario', { nombre:(d.nombres + ' ' + d.apellidos).trim(), usuario:d.usuario, clave:d.clave, activo:d.activo, rol:'MIEMBRO', personaId });
  const u = l.find(y => y.usuario === d.usuario.trim().toLowerCase());
  if (u && (PF.l[0] || (u.iglesiaId || '') !== PF.ig)) await api('darPerfil', Object.assign({ id:u.id, iglesiaId:PF.ig }, comoPerfil(PF.l)));
}

/* =========================================================
   CONFIGURACIÓN DE LA RUTA (administrador, obispo y coordinadores)
   ========================================================= */
function vConfig(){
  if (S.vista !== 'config') return;
  titulo('Acomodar la ruta');
  const pils = S.cfg.pilares.slice().sort(porOrden);
  const perfiles = S.cfg.perfiles.slice().sort(porOrden);
  const reglaTxt = pf => { if (pf.criterio === 'iglesia') return 'Cuando su iglesia lo acepta'; if (!pf.etapaRequeridaId) return 'Al crear su cuenta'; const e = etapa(pf.etapaRequeridaId), p = e ? pilar(e.pilarId) : null; return (pf.criterio==='inicia'?'Al iniciar ':'Al completar ') + (e ? (p?p.nombre+' · ':'')+e.nombre : '(etapa eliminada)'); };
  $('#vista').innerHTML = `
    <div class="card"><div class="card-cab"><h3>Pilares y etapas de la ruta</h3><button class="btn pri sm" onclick="formPilar()">+ Pilar</button></div>
      <p class="mu" style="margin-top:0">El orden de los pilares y de sus etapas define la ruta. La etapa actual de cada discípulo se calcula sola con lo que va completando.</p>
      ${pils.map(p => { const es = S.cfg.etapas.filter(e=>e.pilarId===p.id).sort(porOrden);
        return `<div class="pilar" style="border:1px solid var(--bd);border-radius:10px;padding:14px;${act(p)?'':'opacity:.55'}">
          <div class="card-cab" style="margin-bottom:8px"><div class="pilar-tit" style="margin:0"><span class="punto" style="background:${esc(p.color)};width:12px;height:12px"></span>${p.orden}. ${esc(p.nombre)} ${act(p)?'':'<span class="badge">inactivo</span>'}</div>
          <div style="display:flex;gap:6px"><button class="btn sm" onclick="formEtapa('','${p.id}')">+ Etapa</button><button class="btn sm" onclick="formPilar('${p.id}')">Editar pilar</button></div></div>
          ${es.filter(act).length ? '' : '<div class="mu">Sin etapas todavía</div>'}${[es.filter(act), es.filter(e => !act(e))].map((l, i) => (i && l.length ? `<details class="et-inac"><summary>${l.length} ${l.length === 1 ? 'etapa que ya no se usa' : 'etapas que ya no se usan'}</summary>` : '') + l.map(e => `<div class="lista-item" style="${act(e)?'':'opacity:.55'}"><div><b>${e.orden}. ${esc(e.nombre)}</b> ${act(e)?'':'<span class="badge">inactiva</span>'}<div class="mu" style="font-size:12px">${[e.descripcion, Number(e.lecciones) ? e.lecciones+' lecciones' : '', e.responsable === 'LIDER' ? 'La marca el líder de grupo' : e.responsable === 'CONSOLIDADOR' ? 'La marca el consolidador' : ''].filter(Boolean).map(esc).join(' · ')}</div></div><button class="btn sm" onclick="formEtapa('${e.id}','${p.id}')">Editar</button></div>`).join('') + (i && l.length ? '</details>' : '')).join('')}
        </div>`; }).join('')}
    </div>
    <div class="card"><div class="card-cab"><h3>Estatus del carnet</h3><div class="ev-acc" style="margin:0"><button class="btn sm" onclick="recalcular(this)">Recalcular</button><button class="btn pri sm" onclick="formPerfil()">+ Estatus</button></div></div>
      <p class="mu" style="margin-top:0">Es lo que dice el carnet. Cada persona recibe solo el estatus de <b>mayor orden</b> que haya alcanzado.</p>
      ${perfiles.length ? `<div class="tabla"><table><thead><tr><th>Orden</th><th>Estatus</th><th>Se obtiene</th><th>Estado</th><th></th></tr></thead><tbody>${perfiles.map(pf=>`<tr style="${act(pf)?'':'opacity:.55'}"><td>${pf.orden}</td><td><span class="badge" style="--c:${esc(pf.color)}">${esc(pf.nombre)}</span><div class="mu" style="font-size:12px">${esc(pf.descripcion)}</div></td><td>${esc(reglaTxt(pf))}</td><td>${act(pf)?'Activo':'Inactivo'}</td><td style="text-align:right"><button class="btn sm" onclick="formPerfil('${pf.id}')">Editar</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="vacio">Aún no hay estatus. Ejemplo: “Visitante” al crear su cuenta y “Miembro” cuando su iglesia lo acepta.</div>'}
    </div>
    <div class="card"><div class="card-cab"><h3>Hitos espirituales</h3><button class="btn pri sm" onclick="formHito()">+ Hito</button></div>
      ${S.cfg.hitos.slice().sort(porOrden).map(h=>`<div class="lista-item" style="${act(h)?'':'opacity:.55'}"><b>${h.orden}. ${esc(h.nombre)}</b><button class="btn sm" onclick="formHito('${h.id}')">Editar</button></div>`).join('')}
    </div>`;
}
function pieCfg(accion, form, id){ return `<div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarCfg(this,'${accion}','${form}','${id||''}',vConfig)">Guardar</button></div>`; }
function formPilar(id){
  const p = S.cfg.pilares.find(x=>x.id===id) || { color:'#ea580c', orden:S.cfg.pilares.length+1, activo:true };
  abrirModal(id?'Editar pilar':'Nuevo pilar', `<form id="fPl" onsubmit="return false"><div class="rejilla">
    ${campo('Nombre *', `<input name="nombre" value="${esc(p.nombre)}">`)}${campo('Orden', `<input type="number" name="orden" value="${esc(p.orden)}">`)}
    ${campo('Color', `<input type="color" name="color" value="${esc(p.color)}">`)}${campo('Descripción', `<input name="descripcion" value="${esc(p.descripcion)}">`)}</div>
    <label class="check"><input type="checkbox" name="activo" ${act(p)?'checked':''}> Activo</label>${pieCfg('guardarPilar','fPl',id)}</form>`);
}
function formEtapa(id, pilarId){
  const e = S.cfg.etapas.find(x=>x.id===id) || { pilarId, orden:S.cfg.etapas.filter(x=>x.pilarId===pilarId).length+1, activo:true };
  abrirModal(id?'Editar etapa':'Nueva etapa', `<form id="fEt" onsubmit="return false"><div class="rejilla">
    ${campo('Nombre *', `<input name="nombre" value="${esc(e.nombre)}">`)}
    ${campo('Pilar', `<select name="pilarId">${opts(S.cfg.pilares.slice().sort(porOrden), e.pilarId)}</select>`)}
    ${campo('Orden dentro del pilar', `<input type="number" name="orden" value="${esc(e.orden)}">`)}
    ${campo('Número de lecciones (opcional)', `<input type="number" min="0" name="lecciones" value="${esc(e.lecciones)}">`)}
    ${S.u.base >= 8 ? campo('Quién la marca', `<select name="responsable">${[['','El pastor y los pilares de la iglesia'],['CONSOLIDADOR','El consolidador'],['LIDER','El líder de grupo, con fecha y hora']].map(x=>`<option value="${x[0]}" ${(e.responsable||'')===x[0]?'selected':''}>${x[1]}</option>`).join('')}</select>`) : ''}
    ${campo('Descripción (todos la ven en La ruta)', `<input name="descripcion" maxlength="300" value="${esc(e.descripcion)}">`, true)}</div>
    <label class="check"><input type="checkbox" name="activo" ${act(e)?'checked':''}> Activa</label>${pieCfg('guardarEtapa','fEt',id)}</form>`);
}
function formPerfil(id){
  const p = S.cfg.perfiles.find(x=>x.id===id) || { color:'#0ea5e9', orden:S.cfg.perfiles.length+1, criterio:'completa', activo:true };
  abrirModal(id?'Editar estatus':'Nuevo estatus', `<form id="fPf" onsubmit="return false"><div class="rejilla">
    ${campo('Nombre *', `<input name="nombre" value="${esc(p.nombre)}">`)}${campo('Orden (mayor = más avanzado)', `<input type="number" name="orden" value="${esc(p.orden)}">`)}
    ${campo('Etapa que lo otorga', `<select name="etapaRequeridaId">${optsEtapas(p.etapaRequeridaId, 'Ninguna')}</select>`)}
    ${campo('Se obtiene al', `<select name="criterio"><option value="completa" ${p.criterio!=='inicia'?'selected':''}>Completar la etapa</option><option value="inicia" ${p.criterio==='inicia'?'selected':''}>Iniciar la etapa</option>${S.u.base >= 8 ? `<option value="iglesia" ${p.criterio==='iglesia'?'selected':''}>Ser aceptado en su iglesia</option>` : ''}</select>`)}
    ${campo('Color', `<input type="color" name="color" value="${esc(p.color)}">`)}${campo('Descripción', `<input name="descripcion" value="${esc(p.descripcion)}">`)}</div>
    <label class="check"><input type="checkbox" name="activo" ${act(p)?'checked':''}> Activo</label>${pieCfg('guardarPerfil','fPf',id)}</form>`);
}
function formHito(id){
  const h = S.cfg.hitos.find(x=>x.id===id) || { orden:S.cfg.hitos.length+1, activo:true };
  abrirModal(id?'Editar hito':'Nuevo hito', `<form id="fHi" onsubmit="return false"><div class="rejilla">
    ${campo('Nombre *', `<input name="nombre" value="${esc(h.nombre)}">`)}${campo('Orden', `<input type="number" name="orden" value="${esc(h.orden)}">`)}</div>
    <label class="check"><input type="checkbox" name="activo" ${act(h)?'checked':''}> Activo</label>${pieCfg('guardarHito','fHi',id)}</form>`);
}
async function recalcular(btn){
  await conBoton(btn, async () => { const r = await api('recalcularTodo'); toast('Recalculados '+r.personas+' registros','ok'); });
}

/* =========================================================
   MI CUENTA
   ========================================================= */
async function cambiarClave(btn){
  const d = leerForm('fCl');
  if (d.nueva.length < 8) return toast('La nueva clave debe tener al menos 8 caracteres','err');
  if (d.nueva !== d.repite) return toast('Las claves no coinciden','err');
  await conBoton(btn, async () => { await api('cambiarClave', { actual:d.actual, nueva:d.nueva }); S.u.debeCambiar = false; toast('Clave actualizada','ok'); ir(inicioDe()); });
}

function movil(){ return window.innerWidth <= 900; }
// Copia el encabezado de cada columna a sus celdas (para verlas como tarjetas en el celular)
// y agrega el botón "Más filtros" donde haga falta
function adaptarVista(){
  document.querySelectorAll('.tabla table:not([data-ok])').forEach(t => {
    const cab = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
    t.querySelectorAll('tbody tr').forEach(tr => [...tr.children].forEach((td, i) => td.setAttribute('data-label', cab[i] || '')));
    t.setAttribute('data-ok', '1');
  });
  document.querySelectorAll('.filtros.plegable:not([data-ok])').forEach(f => {
    f.setAttribute('data-ok', '1');
    if (f.querySelectorAll('.campo').length < 2) return;
    const b = document.createElement('button');
    b.className = 'btn btn-filtros'; b.type = 'button'; b.textContent = 'Más filtros ▾';
    b.onclick = () => { f.classList.toggle('abiertos'); b.textContent = f.classList.contains('abiertos') ? 'Menos filtros ▴' : 'Más filtros ▾'; };
    const primero = f.querySelector('.campo');
    primero.after(b);
  });
}
let _adaptar = null;
new MutationObserver(() => { cancelAnimationFrame(_adaptar); _adaptar = requestAnimationFrame(adaptarVista); })
  .observe(document.body, { childList:true, subtree:true });

/* =========================================================
   SEGURIDAD (admin): bitácora y respaldo
   ========================================================= */
const TABLA_TXT = { personas:'Discípulo', usuarios:'Usuario', iglesias:'Iglesia', zonas:'Zona', pilares:'Pilar', etapas:'Etapa', perfiles:'Perfil', hitos:'Hito', avances:'Avance', hitos_persona:'Hito de discípulo', asistencias:'Asistencia', eventos:'Evento', devocionales:'Devocional', programas:'Programa', red_info:'Conócenos', cargos:'Cargo', grupos:'Grupo', grupo_miembros:'Persona en un grupo', pases:'Paso de pilar', historiales:'Historial' };
let F_BIT = { tabla:'', operacion:'' };
async function vSeguridad(){
  if (S.vista !== 'seguridad') return;
  titulo('Seguridad');
  $('#vista').innerHTML = `
    <div class="card"><div class="card-cab"><h3>Respaldo de los datos</h3><button class="btn pri" onclick="descargarRespaldo(this)">Descargar respaldo</button></div>
      <p class="mu" style="margin:0">Guarda un archivo con todos los datos de la red, sin claves. Contiene información personal: guárdalo en un lugar privado.</p></div>
    <div class="card solo-correo"><div class="card-cab"><h3>Envío de correos</h3><button class="btn" onclick="probarCorreo(this)">Enviar correo de prueba</button></div>
      <p class="mu" style="margin:0">Se usa para confirmar correos y recuperar claves. La prueba llega al mismo Gmail de la red.</p></div>
    <div class="card"><h3>Bitácora</h3><p class="mu" style="margin-top:0">Los últimos 200 cambios. Nadie puede editarla ni borrarla desde la app.</p>
      <div class="filtros">
        ${campo('Qué', `<select id="bTabla" onchange="cargarBitacora()"><option value="">Todo</option>${Object.keys(TABLA_TXT).map(t=>`<option value="${t}" ${F_BIT.tabla===t?'selected':''}>${TABLA_TXT[t]}</option>`).join('')}</select>`)}
        ${campo('Acción', `<select id="bOper" onchange="cargarBitacora()"><option value="">Todas</option>${['Creó','Modificó','Eliminó'].map(o=>`<option ${F_BIT.operacion===o?'selected':''}>${o}</option>`).join('')}</select>`)}
      </div><div id="bLista"><div class="vacio carga" role="status">Cargando…</div></div></div>`;
  cargarBitacora();
}
async function cargarBitacora(){
  F_BIT = { tabla:$('#bTabla').value, operacion:$('#bOper').value };
  try {
    const b = await api('bitacora', F_BIT);
    if (S.vista !== 'seguridad') return;
    $('#bLista').innerHTML = b.length ? `<div class="tabla"><table><thead><tr><th>Usuario</th><th>Fecha</th><th>Acción</th><th>Qué</th><th>Campos</th></tr></thead><tbody>` +
      b.map(x => `<tr><td><b>${esc(x.usuario)}</b></td><td>${esc(new Date(x.fecha).toLocaleString('es-VE',{dateStyle:'short',timeStyle:'short'}))}</td><td>${esc(x.operacion)}</td><td>${esc(TABLA_TXT[x.tabla]||x.tabla)}${x.detalle?': '+esc(x.detalle):''}</td><td>${x.operacion==='Modificó' ? esc(Object.keys(x.cambios||{}).map(c=>c.replace(/_id$/,'').replace(/_/g,' ')).join(', ')) : '—'}</td></tr>`).join('') +
      '</tbody></table></div>' : '<div class="vacio">Sin movimientos</div>';
  } catch(e){ if ($('#bLista')) $('#bLista').innerHTML = `<div class="vacio">${esc(e.message)}</div>`; }
}
async function descargarRespaldo(btn){
  btn.disabled = true; btn.textContent = 'Preparando…';
  try {
    const r = await api('respaldo');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 1)], { type:'application/json' }));
    a.download = 'respaldo-discipulado-' + hoyISO() + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Respaldo descargado', 'ok');
  } catch(e){ err(e); } finally { btn.disabled = false; btn.textContent = 'Descargar respaldo'; }
}

/* ---------- cierre por inactividad (60 minutos) ---------- */
const INACTIVO_MS = 60 * 60 * 1000;
const leerActividad = () => { try { return Number(localStorage.getItem('rgr_actividad')) || 0; } catch(e){ return 0; } };
let _ultMarca = 0;
function marcarActividad(){
  if (!S.u || soloMiembro() || Date.now() - _ultMarca < 15000 || revisarInactividad()) return;
  _ultMarca = Date.now();
  try { localStorage.setItem('rgr_actividad', _ultMarca); } catch(e){}
}
function revisarInactividad(){
  const u = leerActividad();
  if (!S.u || !u || Date.now() - u < INACTIVO_MS) return false;
  S.u = null; cerrarModal(); $('#vista').innerHTML = ''; salir(true);
  toast('Cerramos tu sesión por inactividad');
  return true;
}
['pointerdown','keydown','scroll'].forEach(ev => addEventListener(ev, marcarActividad, { passive:true, capture:true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden) revisarInactividad(); });
setInterval(revisarInactividad, 60000);
