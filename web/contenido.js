/* Red Global Restauración — devocional diario, La ruta y Conócenos */

/* =========================================================
   DEVOCIONAL
   ========================================================= */
let DEVOS = [];
const fechaLarga = f => { const t = new Date(f + 'T12:00').toLocaleDateString('es', { weekday:'long', day:'numeric', month:'long' }); return t[0].toUpperCase() + t.slice(1); };
function htmlDevocional(d){
  return `<article class="card devo"><p class="devo-fecha">${esc(fechaLarga(d.fecha))}</p><h2>${esc(d.titulo)}</h2>
    ${d.versiculo || d.cita ? `<blockquote>${d.versiculo ? `<p>${esc(d.versiculo)}</p>` : ''}${d.cita ? `<cite>${esc(d.cita)}</cite>` : ''}</blockquote>` : ''}
    <div class="devo-texto">${esc(d.contenido)}</div>
    ${d.oracion ? `<h3>Oración</h3><div class="devo-texto">${esc(d.oracion)}</div>` : ''}
    ${d.autor ? `<p class="mu">Por ${esc(d.autor)}</p>` : ''}
    <div class="ev-acc"><button class="btn" onclick="compartirDevocional('${d.id}')">Compartir</button>${puede('GESTIONA','DEVOCIONAL') ? `<button class="btn" onclick="formDevocional('${d.id}')">Editar</button>` : ''}</div></article>`;
}
async function vDevocional(id){
  if (S.vista !== 'devocional') return;
  titulo('Devocional');
  if (puede('GESTIONA','DEVOCIONAL')) $('#topAcc').innerHTML = `<button class="btn pri" onclick="formDevocional()">+ Devocional</button>`;
  cargando();
  try {
    DEVOS = await api('devocionales');
    if (S.vista !== 'devocional') return;
    const hoy = await hoyRed(), ya = DEVOS.filter(d => d.fecha <= hoy && d.publicado), otros = DEVOS.filter(d => d.fecha > hoy || !d.publicado).reverse();
    const act = DEVOS.find(d => d.id === id) || ya[0];
    const fila = d => `<button class="devo-fila" onclick="vDevocional('${d.id}')"><b>${esc(d.titulo)}</b><span>${esc(fechaLarga(d.fecha))}${d.publicado ? '' : ' · Borrador'}</span></button>`;
    const antes = ya.filter(d => d !== act);
    $('#vista').innerHTML = `<div class="angosto">
      ${act ? (act === ya[0] && act.fecha < hoy ? '<p class="mu">Todavía no hay devocional de hoy. Este es el último:</p>' : '') + htmlDevocional(act)
            : `<div class="card vacio">${puede('GESTIONA','DEVOCIONAL') ? 'Escribe el primero con “+ Devocional”. Puedes dejar varios días programados.' : 'Pronto encontrarás aquí el devocional de cada día.'}</div>`}
      ${otros.length ? `<div class="card"><h3>Programados</h3><p class="mu" style="margin-top:-6px">Solo los ven quienes escriben los devocionales.</p>${otros.map(fila).join('')}</div>` : ''}
      ${antes.length ? `<div class="card"><h3>Anteriores</h3>${antes.map(fila).join('')}</div>` : ''}</div>`;
    if (id) scrollTo(0, 0);
  } catch(e){ fallaVista(e); }
}
// "Hoy" es el día de Venezuela para todos, igual que en la base
async function hoyRed(){ return new Date(Date.now() - 4 * 36e5).toISOString().slice(0, 10); }
async function compartirDevocional(id){
  const d = DEVOS.find(x => x.id === id);
  const texto = [`*${d.titulo}*`, d.versiculo && `“${d.versiculo}”`, d.cita, d.contenido, d.oracion && `*Oración:* ${d.oracion}`, 'Red Global Restauración'].filter(Boolean).join('\n\n');
  if (navigator.share) try { return await navigator.share({ title:d.titulo, text:texto }); } catch(e){ if (e.name === 'AbortError') return; }
  open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
}
async function formDevocional(id){
  const hoy = await hoyRed(), d = DEVOS.find(x => x.id === id) || { publicado:true };
  // Propone el primer día libre desde hoy, para ir llenando la semana
  if (!d.id){ const usadas = new Set(DEVOS.map(x => x.fecha)); let f = new Date(hoy + 'T12:00Z'); while (usadas.has(f.toISOString().slice(0, 10))) f = new Date(f.getTime() + 864e5); d.fecha = f.toISOString().slice(0, 10); }
  abrirModal(id ? 'Editar devocional' : 'Nuevo devocional', `<form id="fDv" onsubmit="return false"><div class="rejilla">
    ${campo('Fecha *', `<input type="date" name="fecha" value="${esc(d.fecha)}">`)}
    ${campo('Autor', `<input name="autor" maxlength="80" value="${esc(d.autor)}">`)}
    ${campo('Título *', `<input name="titulo" maxlength="120" value="${esc(d.titulo)}">`, true)}
    ${campo('Cita bíblica', `<input name="cita" maxlength="80" placeholder="ej: Salmos 23:1" value="${esc(d.cita)}">`, true)}
    ${campo('Texto del versículo', `<textarea name="versiculo" rows="2" maxlength="1000">${esc(d.versiculo)}</textarea>`, true)}
    ${campo('Reflexión *', `<textarea name="contenido" rows="9" maxlength="12000">${esc(d.contenido)}</textarea>`, true)}
    ${campo('Oración', `<textarea name="oracion" rows="3" maxlength="2000">${esc(d.oracion)}</textarea>`, true)}</div>
    <label class="check"><input type="checkbox" name="publicado" ${d.publicado ? 'checked' : ''}> Listo para publicar</label>
    <p class="mu" style="margin-top:4px">Aparece en su fecha y avisa a todos a las 6:00 a. m. (hora de Venezuela). Si es el de hoy y ya pasó esa hora, avisa al guardar.</p>
    <div class="modal-pie">${id ? `<button class="btn peligro" onclick="borrarDevocional('${id}')">Eliminar</button>` : ''}<button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarDevocional(this,'${id || ''}')">Guardar</button></div></form>`);
}
async function guardarDevocional(btn, id){
  const d = leerForm('fDv'); d.id = id;
  await conBoton(btn, async () => { const n = await api('guardarDevocional', d); cerrarModal(); toast(n ? `Guardado y avisado a ${n} ${n === 1 ? 'persona' : 'personas'}` : 'Devocional guardado', 'ok'); vDevocional(); });
}
async function borrarDevocional(id){ if (!confirm('¿Eliminar este devocional? No se puede deshacer.')) return; try { await api('eliminarDevocional', { id }); cerrarModal(); toast('Devocional eliminado'); vDevocional(); } catch(e){ err(e); } }

/* =========================================================
   LA RUTA (para todos: informativa, con el avance de cada quien)
   ========================================================= */
async function vRuta(){
  titulo('La ruta');
  if (puede('GESTIONA')) $('#topAcc').innerHTML = `<button class="btn" onclick="ir('config')">Acomodar la ruta</button>`;
  cargando();
  const f = await api('miFicha').catch(() => null);
  if (S.vista !== 'ruta') return;
  const camina = f && f.enRuta !== false && f.iglesiaId && f.atendida !== false, hechos = {};
  if (camina) (f.pasos || []).forEach(p => hechos[p.etapaId] = p);
  const cab = !f || f.enRuta === false || (S.u.pideEquipo && !f.iglesiaId) ? '' : !f.iglesiaId
    ? `<section class="card eq-sig"><div><b>Así crece una persona en la red</b><p>Tu camino empieza cuando eliges tu iglesia.</p></div><button class="btn pri" onclick="ir('cuenta')">Quiero ser parte</button></section>`
    : f.atendida === false ? `<section class="card eq-sig"><div><b>Así crece una persona en la red</b><p>Tu camino empieza cuando te acepten en ${esc(f.iglesia)}. Ya les avisamos.</p></div></section>`
    : `<section class="card eq-sig"><div><span>Tu avance</span><b>${f.etapa ? 'Vas por ' + esc(f.etapa) : 'Ya eres miembro'}</b><p>${f.esperaGrupo ? 'Pronto te asignarán tu líder de grupo.' : f.lider ? 'Te acompaña ' + esc(f.lider) + '.' : (f.grupos || []).length && f.grupos[0].lider ? 'Tu líder de grupo es ' + esc(f.grupos[0].lider) + '.' : f.etapa ? '' : 'Pronto te asignarán quien te acompañe en tus primeros pasos.'}</p></div></section>`;
  $('#vista').innerHTML = `<div class="angosto">${cab}${pilaresAct().map(p => { const es = etapasDe(p.id);
    return `<section class="card rt"><h3><span class="punto" style="background:${esc(p.color)}"></span>${esc(p.nombre)}</h3>${p.descripcion ? `<p class="mu">${esc(p.descripcion)}</p>` : ''}
      ${es.length ? `<ol>${es.map(e => { const h = hechos[e.id], ya = h && h.estado === 'Completado', va = camina && !ya && f.etapa === e.nombre;
        return `<li class="${ya ? 'ya' : va ? 'va' : ''}"><b>${esc(e.nombre)}</b>${e.descripcion ? `<span>${esc(e.descripcion)}</span>` : ''}${ya ? `<small>Completado${h.fecha ? ' el ' + fFecha(h.fecha) : ''}${h.hora ? ', ' + fHora(h.hora) : ''}</small>` : va ? '<small>Aquí vas</small>' : ''}</li>`; }).join('')}</ol>` : '<p class="mu" style="margin:0">Próximamente.</p>'}</section>`; }).join('')}</div>`;
}

/* =========================================================
   CONÓCENOS (también se ve sin iniciar sesión)
   ========================================================= */
const INFO_TXT = { quienes:'Quiénes somos', mision:'Nuestra misión', vision:'Nuestra visión' };
let INFO = null;
function htmlConocenos(edita){
  const { textos, programas } = INFO;
  const bloques = Object.keys(INFO_TXT).filter(k => textos[k] || edita).map(k => `<section class="card"><div class="card-cab"><h3>${INFO_TXT[k]}</h3>${edita ? `<button class="btn sm" onclick="formInfo('${k}')">${textos[k] ? 'Editar' : 'Escribir'}</button>` : ''}</div>
    ${textos[k] ? `<div class="devo-texto">${esc(textos[k])}</div>` : '<p class="mu" style="margin:0">Todavía está vacío. Los demás no verán este bloque hasta que lo escribas.</p>'}</section>`).join('');
  const progs = programas.map(p => { const wa = enlaceWhatsApp(p.telefono, `Hola, quisiera información sobre ${p.nombre}.`);
    return `<article class="card prog"><h3>${esc(p.nombre)}${p.activo ? '' : ' <span class="badge">Oculto</span>'}</h3>
      ${p.descripcion ? `<div class="devo-texto">${esc(p.descripcion)}</div>` : edita ? '<p class="mu" style="margin:0">Falta la descripción y el contacto.</p>' : ''}
      ${p.direccion ? `<p class="mu">${esc(p.direccion)}</p>` : ''}
      <div class="ev-acc">${wa ? `<a class="btn sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${/^https?:\/\//i.test(p.enlace) ? `<a class="btn sm" href="${esc(p.enlace)}" target="_blank" rel="noopener">Ver más</a>` : ''}${edita ? `<button class="btn sm" onclick="formPrograma('${p.id}')">Editar</button>` : ''}</div></article>`; }).join('');
  const lideres = INFO.lideres && INFO.lideres.length ? `<h2 class="prog-tit" style="margin:22px 0 12px">Quiénes nos dirigen</h2>` + INFO.lideres.map(x => `<article class="card lid"><div class="lid-foto" data-foto="${x.fotoEn ? esc(x.id) : ''}" data-ver="${esc(x.fotoEn || '')}">${esc(iniciales(x.nombre))}</div>
    <div class="lid-txt"><h3>${esc(x.nombre)}</h3><p class="lid-cargo">${esc(x.cargo)}</p><div class="devo-texto">${esc(x.historial)}</div>${esRol('ADMIN') ? `<div class="ev-acc"><button class="btn sm" onclick="formHistorial('${x.id}')">Editar</button></div>` : ''}</div></article>`).join('') : '';
  return bloques + lideres + (programas.length || edita ? `<div class="card-cab" style="margin:22px 0 12px"><h2 class="prog-tit">Lo que ofrecemos</h2>${edita ? '<button class="btn pri sm" onclick="formPrograma()">+ Programa</button>' : ''}</div>${progs}` : '');
}
async function vConocenos(){
  if (S.vista !== 'conocenos') return;
  titulo('Conócenos'); cargando();
  try { const [i, lideres] = await Promise.all([api('infoRed'), api('lideresRed').catch(() => [])]); INFO = Object.assign(i, { lideres }); if (S.vista === 'conocenos') $('#vista').innerHTML = `<div class="angosto">${htmlConocenos(puede('GESTIONA')) || '<div class="card vacio">Pronto habrá información aquí.</div>'}</div>`; } catch(e){ fallaVista(e); }
}
async function verConocenos(btn){
  btn.disabled = true;
  try { INFO = await api('infoRed'); abrirModal('Red Global Restauración', `<div class="conoce">${htmlConocenos(false) || '<div class="vacio">Pronto habrá información aquí.</div>'}</div>`); } catch(e){ err(e); } finally { btn.disabled = false; }
}
function formInfo(k){
  abrirModal(INFO_TXT[k], `<form id="fIn" onsubmit="return false">${campo('Texto', `<textarea name="texto" rows="9" maxlength="4000">${esc(INFO.textos[k])}</textarea>`)}
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarInfo(this,'${k}')">Guardar</button></div></form>`);
}
async function guardarInfo(btn, clave){ await conBoton(btn, async () => { await api('guardarInfo', { clave, texto: leerForm('fIn').texto }); cerrarModal(); toast('Guardado', 'ok'); vConocenos(); }); }
function formPrograma(id){
  const p = INFO.programas.find(x => x.id === id) || { activo:true, orden: INFO.programas.length + 1 };
  abrirModal(id ? 'Editar programa' : 'Nuevo programa', `<form id="fPg" onsubmit="return false"><div class="rejilla">
    ${campo('Nombre *', `<input name="nombre" maxlength="120" value="${esc(p.nombre)}">`, true)}
    ${campo('Qué ofrece', `<textarea name="descripcion" rows="5" maxlength="3000">${esc(p.descripcion)}</textarea>`, true)}
    ${campo('WhatsApp', `<input type="tel" name="telefono" maxlength="30" value="${esc(p.telefono)}">`)}
    ${campo('Página web o Instagram', `<input name="enlace" maxlength="300" placeholder="https://…" autocapitalize="off" value="${esc(p.enlace)}">`)}
    ${campo('Dirección', `<input name="direccion" maxlength="250" value="${esc(p.direccion)}">`)}
    ${campo('Orden', `<input type="number" name="orden" value="${esc(p.orden)}">`)}</div>
    <label class="check"><input type="checkbox" name="activo" ${p.activo ? 'checked' : ''}> Visible para todos</label>
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarPrograma(this,'${id || ''}')">Guardar</button></div></form>`);
}
async function guardarPrograma(btn, id){ const d = leerForm('fPg'); d.id = id; await conBoton(btn, async () => { await api('guardarPrograma', d); cerrarModal(); toast('Guardado', 'ok'); vConocenos(); }); }

/* ---------- historial del obispo y los coordinadores ---------- */
function formHistorial(id){
  const x = INFO.lideres.find(l => l.id === id);
  abrirModal('Historial de ' + x.nombre, `<form id="fHs" onsubmit="return false">${campo('Historial', `<textarea name="texto" rows="9" maxlength="4000">${esc(x.historial)}</textarea>`)}
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarHistorial(this,'${id}')">Guardar</button></div></form>`);
}
async function guardarHistorial(btn, id){
  await conBoton(btn, async () => { await api('guardarHistorial', { personaId:id, texto:leerForm(id ? 'fHs' : 'fMh').texto }); if (id) cerrarModal(); toast('Historial guardado', 'ok'); if (id) vConocenos(); });
}
