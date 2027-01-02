/* Red Global Restauración — grupos, seguimiento y pasos de pilar */

/* =========================================================
   GRUPOS DE INTERÉS, ALCANCE Y CONEXIÓN
   ========================================================= */
const GRUPO_TXT = { INTERES:'Grupo de interés', ALCANCE:'Grupo de alcance', CONEXION:'Grupo de conexión' };
const DIAS = ['Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo'];
let GRUPOS = [], G = null;
const cuando = g => [g.dia, g.hora && fHora(g.hora), g.lugar].filter(Boolean).join(' · ');
const puedeCrearGrupos = () => puede('ADMIN','PASTOR','OBRERO_LOCAL');
async function vGrupos(id){
  if (id) return vGrupo(id);
  titulo('Grupos');
  if (puedeCrearGrupos()) $('#topAcc').innerHTML = `<button class="btn pri" onclick="formGrupo()">+ Grupo</button>`;
  cargando();
  try {
    GRUPOS = await api('grupos');
    if (S.vista !== 'grupos') return;
    const multi = new Set(GRUPOS.map(g => g.iglesiaId)).size > 1;
    $('#vista').innerHTML = `<div class="angosto">${GRUPOS.length ? Object.keys(GRUPO_TXT).map(t => {
      const l = GRUPOS.filter(g => g.tipo === t); if (!l.length) return '';
      return `<h2 class="gr-tit">${GRUPO_TXT[t].replace('Grupo','Grupos')}</h2>${t === 'INTERES' ? '<p class="mu gr-nota">Para compartir con no creyentes. No forman parte de la ruta.</p>' : ''}` +
        l.map(g => `<button class="card gr-fila" onclick="ir('grupos','${g.id}')"><b>${esc(g.nombre)}${g.activo ? '' : ' <span class="badge">Cerrado</span>'}</b>
          <span>${[multi && g.iglesiaNombre, g.liderNombre ? 'Líder: ' + g.liderNombre : 'Sin líder', g.colaboradorNombre && 'Colaborador: ' + g.colaboradorNombre, cuando(g)].filter(Boolean).map(esc).join(' · ')}</span><span>${g.miembros} ${g.miembros === 1 ? 'persona' : 'personas'}</span></button>`).join(''); }).join('')
      : `<div class="card vacio">${puedeCrearGrupos() ? 'Todavía no hay grupos. Crea el primero con “+ Grupo”.' : 'Todavía no tienes un grupo a tu cargo.'}</div>`}</div>`;
  } catch(e){ fallaVista(e); }
}
async function vGrupo(id){
  if (S.vista !== 'grupos') return;
  titulo('Grupo'); $('#topAcc').innerHTML = `<button class="btn" onclick="ir('grupos', '')">← Volver</button>`;
  cargando();
  try {
    GRUPOS = await api('grupos');
    const g = GRUPOS.find(x => x.id === id), d = await api('grupoDetalle', { id });
    if (!g || !d) throw new Error('No tienes acceso a este grupo');
    if (S.vista !== 'grupos') return;
    G = Object.assign({}, g, d); const mando = G.administra || G.lidera, abierto = mando && g.activo, pasa = g.activo && (G.pasa === undefined ? mando : G.pasa);
    $('#vista').innerHTML = `<div class="angosto">
      <div class="card"><div class="card-cab" style="margin:0"><div><h2 style="margin:0;font-size:20px">${esc(g.nombre)}</h2><div class="mu">${[GRUPO_TXT[g.tipo], g.iglesiaNombre, g.liderNombre ? 'Líder: ' + g.liderNombre : 'Sin líder', g.colaboradorNombre && 'Colaborador: ' + g.colaboradorNombre].filter(Boolean).map(esc).join(' · ')}</div><div class="mu">${esc(cuando(g))}</div></div>
        ${G.administra ? `<button class="btn sm" onclick="formGrupo('${id}')">Editar</button>` : ''}</div></div>
      <div class="card"><div class="card-cab"><h3>Personas (${G.miembros.length})</h3><div class="ev-acc" style="margin:0">
        ${abierto && g.tipo === 'INTERES' ? '<button class="btn sm" onclick="formInvitado()">+ Invitado</button>' : ''}${G.administra && g.activo ? '<button class="btn sm" onclick="formAgregar()">+ Agregar persona</button>' : ''}
        ${pasa && G.miembros.length ? '<button class="btn pri sm" onclick="formReunion()">Pasar asistencia</button>' : ''}</div></div>
        ${G.miembros.length ? G.miembros.map(p => { const wa = enlaceWhatsApp(p.telefono, `Hola ${p.nombre.split(' ')[0]}, te escribo de ${g.nombre}.`);
          return `<div class="lista-item gr-per"><div><b>${esc(p.nombre)}</b><div class="mu" style="font-size:12px">Desde el ${fFecha(p.desde)}${p.enRuta ? '' : ' · Invitado'}</div></div><div class="ev-acc" style="margin:0">
            ${wa ? `<a class="btn sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${abierto && !p.enRuta ? `<button class="btn sm ok" onclick="aceptoInvitado('${p.id}')">Aceptó</button>` : ''}${abierto ? `<button class="btn sm" onclick="sacarDeGrupo('${p.id}')">Quitar</button>` : ''}</div>${htmlPasos(p)}</div>`; }).join('')
        : `<div class="vacio">${g.tipo === 'INTERES' ? 'Agrega a los invitados para pasarles asistencia.' : 'Agrega a las personas que asistirán a este grupo.'}</div>`}</div>
      <div class="card"><h3>Reuniones</h3>${G.reuniones.length ? G.reuniones.map(r => `<div class="lista-item"><div><b>${esc(fechaLarga(r.fecha))}</b>${r.tema ? `<div>${esc(r.tema)}</div>` : ''}${r.novedades ? `<div class="mu" style="white-space:pre-line">${esc(r.novedades)}</div>` : ''}</div><b>${r.presentes} de ${r.total}</b></div>`).join('') : '<div class="vacio">Aún no se ha pasado asistencia</div>'}</div></div>`;
  } catch(e){ fallaVista(e); }
}
// Bautizo y Encuentro: un toque guarda la fecha y la hora, y se pueden corregir
function htmlPasos(p){
  if (!(p.pasos || []).length || !G.activo) return '';
  return `<div class="gr-pasos">${p.pasos.map(e => e.hecho ? `<span class="paso-ok"><b>✓ ${esc(e.nombre)}</b> ${fFecha(e.fecha)}${e.hora ? ', ' + fHora(e.hora) : ''}${p.marca ? ` <button class="enlace" onclick="formPaso('${p.id}','${e.etapaId}')">Cambiar</button>` : ''}</span>`
    : p.marca ? `<button class="btn sm ok" onclick="marcarPaso(this,'${p.id}','${e.etapaId}')">${esc(e.nombre)}</button>` : `<span class="mu">${esc(e.nombre)}: pendiente</span>`).join('')}</div>`;
}
const pasoDe = (pid, et) => { const p = G.miembros.find(x => x.id === pid); return { p, e: p.pasos.find(x => x.etapaId === et) }; };
async function marcarPaso(btn, pid, et){
  const { p, e } = pasoDe(pid, et);
  await conBoton(btn, async () => { await api('marcarPaso', { personaId:pid, etapaId:et }); toast(`${e.nombre} de ${p.nombre} registrado`, 'ok'); await vGrupo(G.id); });
}
function formPaso(pid, et){
  const { p, e } = pasoDe(pid, et);
  abrirModal(e.nombre + ' de ' + p.nombre, `<form id="fPs" onsubmit="return false"><div class="rejilla">
    ${campo('Fecha', `<input type="date" name="fecha" max="${hoyISO()}" value="${esc(e.fecha)}">`)}${campo('Hora', `<input type="time" name="hora" value="${esc((e.hora || '').slice(0, 5))}">`)}</div>
    <div class="modal-pie"><button class="btn peligro" onclick="quitarPaso(this,'${pid}','${et}')">Quitar</button><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="cambiarPaso(this,'${pid}','${et}')">Guardar</button></div></form>`);
}
async function cambiarPaso(btn, pid, et){
  const d = leerForm('fPs'); if (!d.fecha) return toast('Elige la fecha', 'err');
  await conBoton(btn, async () => { await api('marcarPaso', { personaId:pid, etapaId:et, fecha:d.fecha, hora:d.hora }); cerrarModal(); toast('Fecha cambiada', 'ok'); vGrupo(G.id); });
}
async function quitarPaso(btn, pid, et){
  if (!confirm('¿Quitar este registro? Úsalo si se marcó por error.')) return;
  await conBoton(btn, async () => { await api('quitarPaso', { personaId:pid, etapaId:et }); cerrarModal(); toast('Registro quitado'); vGrupo(G.id); });
}
async function formGrupo(id){
  const g = GRUPOS.find(x => x.id === id) || { tipo:'ALCANCE', activo:true, iglesiaId: S.u.iglesiaId || '' };
  abrirModal(id ? 'Editar grupo' : 'Nuevo grupo', `<form id="fGr" onsubmit="return false"><div class="rejilla">
    ${campo('Nombre *', `<input name="nombre" maxlength="100" value="${esc(g.nombre)}">`, true)}
    ${id ? '' : campo('Tipo', `<select name="tipo">${Object.keys(GRUPO_TXT).map(t => `<option value="${t}" ${g.tipo === t ? 'selected' : ''}>${GRUPO_TXT[t]}</option>`).join('')}</select>`)}
    ${!id && esRol('ADMIN') ? campo('Iglesia *', `<select name="iglesiaId" id="grIg" onchange="cargarLideresGrupo()">${opts(iglesiasAct(), g.iglesiaId, 'Selecciona…')}</select>`) : `<input type="hidden" name="iglesiaId" id="grIg" value="${esc(g.iglesiaId)}">`}
    ${campo('Líder', '<select name="liderId" id="grLider"><option value="">Cargando…</option></select>')}
    ${S.u.base >= 8 ? campo('Colaborador (opcional)', '<select name="colaboradorId" id="grColab"><option value="">Cargando…</option></select>') : ''}
    ${campo('Día', `<select name="dia"><option value="">—</option>${DIAS.map(d => `<option ${g.dia === d ? 'selected' : ''}>${d}</option>`).join('')}</select>`)}
    ${campo('Hora', `<input type="time" name="hora" value="${esc((g.hora || '').slice(0, 5))}">`)}
    ${campo('Lugar', `<input name="lugar" maxlength="160" value="${esc(g.lugar)}">`)}</div>
    <p class="mu" style="margin-top:0">Los dos deben tener su cuenta en la app y haber elegido esta iglesia.</p>
    <label class="check"><input type="checkbox" name="activo" ${g.activo ? 'checked' : ''}> Grupo activo</label>
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarGrupo(this,'${id || ''}')">Guardar</button></div></form>`);
  S._grLider = g.liderId || ''; S._grColab = g.colaboradorId || ''; cargarLideresGrupo();
}
async function cargarLideresGrupo(){
  const ig = $('#grIg').value, s = $('#grLider'), c = $('#grColab');
  if (!ig){ [s, c].forEach(x => { if (x) x.innerHTML = '<option value="">Primero elige la iglesia</option>'; }); return; }
  try { const l = await api('equipo', { iglesiaId:ig }); s.innerHTML = opts(l, S._grLider, 'Por asignar'); if (c) c.innerHTML = opts(l, S._grColab, 'Ninguno'); } catch(e){ err(e); }
}
async function guardarGrupo(btn, id){ const d = leerForm('fGr'); d.id = id; await conBoton(btn, async () => { const nuevo = await api('guardarGrupo', d); cerrarModal(); toast('Grupo guardado', 'ok'); ir('grupos', nuevo); }); }
async function formAgregar(){
  abrirModal('Agregar persona al grupo', `${campo('Persona', '<select id="agPer"><option value="">Cargando…</option></select>')}
    ${G.tipo === 'INTERES' ? '' : `<p class="mu" style="margin-top:0">Al agregarla inicia la etapa ${GRUPO_TXT[G.tipo]} en su ruta.${G.tipo === 'ALCANCE' && S.u.base >= 8 ? ' Debe haber terminado Mi primer paso.' : ''}</p>`}
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="agregarPersona(this)">Agregar</button></div>`);
  try { const ya = new Set(G.miembros.map(m => m.id)); $('#agPer').innerHTML = opts((await api('opcionesPersonas', { iglesiaId:G.iglesiaId })).filter(p => !ya.has(p.id)), '', 'Elige…'); } catch(e){ err(e); }
}
async function agregarPersona(btn){ const p = $('#agPer').value; if (!p) return toast('Elige a la persona', 'err'); await conBoton(btn, async () => { await api('agregarAGrupo', { grupoId:G.id, personaId:p }); cerrarModal(); toast('Agregada al grupo', 'ok'); vGrupo(G.id); }); }
function formInvitado(){
  abrirModal('Nuevo invitado', `<form id="fInv" onsubmit="return false"><p class="mu" style="margin-top:0">Pídele permiso antes de guardar sus datos. No entra a la ruta hasta que acepte.</p><div class="rejilla">
    ${campo('Nombre *', '<input name="nombres" maxlength="80">')}${campo('Apellido', '<input name="apellidos" maxlength="80">')}${campo('Teléfono (WhatsApp)', '<input type="tel" name="telefono" maxlength="30">')}</div>
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarInvitado(this)">Guardar</button></div></form>`);
}
async function guardarInvitado(btn){ const d = leerForm('fInv'); d.grupoId = G.id; await conBoton(btn, async () => { await api('agregarInvitado', d); cerrarModal(); toast('Invitado agregado', 'ok'); vGrupo(G.id); }); }
async function aceptoInvitado(id){
  if (!confirm('¿Aceptó ser parte? Sale de este grupo y pasa a Visitantes, para que lo reciban en la iglesia.')) return;
  try { await api('invitadoAcepta', { id }); toast('¡Entró a la ruta!', 'ok'); vGrupo(G.id); } catch(e){ err(e); }
}
async function sacarDeGrupo(id){ if (!confirm('¿Quitar a esta persona del grupo? Su historial se conserva.')) return; try { await api('quitarDeGrupo', { grupoId:G.id, personaId:id }); vGrupo(G.id); } catch(e){ err(e); } }
function formReunion(){
  abrirModal('Pasar asistencia', `<form id="fRe" onsubmit="return false"><div class="rejilla">
    ${campo('Fecha', `<input type="date" name="fecha" max="${hoyISO()}" value="${hoyISO()}">`)}${campo('Tema', '<input name="tema" maxlength="200">')}</div>
    <div class="gr-asis">${G.miembros.map(p => `<label class="asis-fila"><input type="checkbox" data-id="${p.id}"><b>${esc(p.nombre)}</b></label>`).join('')}</div>
    ${campo('Novedades', '<textarea name="novedades" rows="3" maxlength="2000" placeholder="Peticiones, visitas, algo que deba saberse"></textarea>')}
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarReunion(this)">Guardar</button></div></form>`);
}
async function guardarReunion(btn){
  const d = leerForm('fRe'); d.grupoId = G.id; d.presentes = [...document.querySelectorAll('.gr-asis input:checked')].map(c => c.dataset.id);
  await conBoton(btn, async () => { const n = await api('guardarReunion', d); cerrarModal(); toast(`Reunión guardada: ${n} presentes`, 'ok'); vGrupo(G.id); });
}

/* =========================================================
   SEGUIMIENTO (pestaña de la ficha)
   ========================================================= */
function tabSeguimiento(){
  const F = S.ficha;
  $('#fichaCont').innerHTML = `${F.edita || F.consolida ? '<div style="margin-bottom:12px"><button class="btn pri" onclick="formSeguimiento()">+ Anotar contacto</button></div>' : ''}
    ${F.seguimientos.length ? F.seguimientos.map(s => `<div class="lista-item"><div><b>${esc(s.tipo)}${s.contactada ? '' : ' · No respondió'}</b>${s.nota ? `<div style="white-space:pre-line;overflow-wrap:anywhere">${esc(s.nota)}</div>` : ''}<div class="mu" style="font-size:12px">${fFecha(s.fecha)} · ${esc(s.autor)}</div></div></div>`).join('')
    : '<div class="vacio">Todavía no hay llamadas ni visitas anotadas.</div>'}`;
}
function formSeguimiento(){
  abrirModal('Anotar contacto', `<form id="fSe" onsubmit="return false"><div class="rejilla">
    ${campo('Cómo fue', `<select name="tipo">${['Llamada','Mensaje','Visita','Reunión'].map(t => `<option>${t}</option>`).join('')}</select>`)}
    ${campo('Fecha', `<input type="date" name="fecha" max="${hoyISO()}" value="${hoyISO()}">`)}
    ${campo('Nota', '<textarea name="nota" rows="4" maxlength="2000"></textarea>', true)}</div>
    <label class="check"><input type="checkbox" name="contactada" checked> Pude hablar con la persona</label>
    <p class="mu">La leen sus líderes y pastores, nunca la persona. No escribas confidencias.</p>
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarSeguimiento(this)">Guardar</button></div></form>`);
}
async function guardarSeguimiento(btn){ const d = leerForm('fSe'); d.personaId = S.ficha.persona.id; await conBoton(btn, async () => { S.ficha = await api('guardarSeguimiento', d); cerrarModal(); toast('Contacto anotado', 'ok'); pintarFicha(); }); }

/* =========================================================
   PASO DE UN PILAR A OTRO
   ========================================================= */
const nomPilar = id => (pilar(id) || {}).nombre || '';
function htmlPase(s, conNombre){
  const decide = puede('ADMIN','PASTOR');
  return `<article class="card pase"><div>${conNombre ? `<a onclick="ir('ficha','${s.personaId}')"><b>${esc(s.nombre)}</b></a><div class="mu">${esc(s.iglesiaNombre)}</div>` : ''}
    <div>Terminó <b>${esc(nomPilar(s.dePilarId))}</b> y espera pasar a <b>${esc(nomPilar(s.aPilarId))}</b>.${decide ? '' : ' Falta que el pastor lo apruebe.'}</div></div>
    ${decide ? `<div class="ev-acc" style="margin:0"><button class="btn pri" onclick="aprobarPase(this,'${s.id}')">Aprobar</button><button class="btn" onclick="formDevolver('${s.id}')">Todavía no</button></div>` : ''}</article>`;
}
function trasPase(){ refrescarAvisos(); S.vista === 'ficha' ? vFicha(S.ficha.persona.id) : vNuevos(); }
async function aprobarPase(btn, id){ await conBoton(btn, async () => { await api('resolverPase', { id, aprobar:true }); toast('Paso aprobado', 'ok'); trasPase(); }); }
function formDevolver(id){
  abrirModal('Todavía no', `<p style="margin-top:0">La última etapa volverá a quedar en curso y avisaremos al pilar de la iglesia.</p>${campo('Qué le falta (opcional)', '<textarea id="dvNota" rows="3" maxlength="500"></textarea>')}
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="devolverPase(this,'${id}')">Devolver</button></div>`);
}
async function devolverPase(btn, id){ await conBoton(btn, async () => { await api('resolverPase', { id, aprobar:false, nota:$('#dvNota').value }); cerrarModal(); toast('Avisamos al pilar de la iglesia'); trasPase(); }); }

/* =========================================================
   PERFILES
   ========================================================= */
const CARGO_TXT = { OBISPO:'Obispo', COORDINADOR:'Coordinador', OBRERO_RED:'Pilar de red', OBRERO_LOCAL:'Pilar de la iglesia', COLABORADOR:'Colaborador de pilar', CONSOLIDADOR:'Consolidador', DEVOCIONAL:'Devocionales' };
const textoCargos = l => (l || []).map(c => { const p = c.pilar || nomPilar(c.pilarId); return CARGO_TXT[c.cargo] + (p ? ` (${p})` : ''); });
async function cambiarPrincipal(btn, id, valor){ await conBoton(btn, async () => { await api('marcarPrincipal', { id, valor }); cerrarModal(); toast('Guardado', 'ok'); ir(S.vista); }); }
