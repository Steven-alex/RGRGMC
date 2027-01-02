/* Red Global Restauración — el equipo de la red, de arriba hacia abajo: quién ocupa cada puesto y cómo se le da su perfil */

const APP_URL = location.origin + location.pathname;
const CODIGO = 'https://raw.githubusercontent.com/Steven-alex/RGRGMC/main/supabase/';
let EQ = null; // { usuarios, grupos, estado }
const conEtapas = () => pilaresAct().filter(p => etapasDe(p.id).length);
const usuariosDe = f => EQ.usuarios.filter(u => u.activo && f(u));
const conCargo = (c, pil, ig) => usuariosDe(u => u.cargos.some(x => x.cargo === c && (!pil || x.pilarId === pil)) && (!ig || u.iglesiaId === ig));
const esDireccion = u => u.cargos.some(c => c.cargo === 'OBISPO' || c.cargo === 'COORDINADOR');
// Cómo se nombra cada puesto dentro de una frase
const PUESTO_TXT = { ADMIN:'administrador', OBISPO:'obispo', COORDINADOR:'coordinador', PASTOR:'pastor', OBRERO_RED:'pilar de red', OBRERO_LOCAL:'pilar de la iglesia', COLABORADOR:'colaborador de pilar', CONSOLIDADOR:'consolidador' };
const pastorDe = (ig, sexo) => usuariosDe(u => u.rol === 'PASTOR' && u.iglesiaId === ig && (!sexo || (u.sexo === 'Femenino') === (sexo === 'Femenino')));

// Los puestos de una iglesia, en el orden en que conviene llenarlos
function puestosIglesia(ig){
  return [
    { nombre:'pastor', listo: pastorDe(ig).length > 0 },
    ...conEtapas().map(p => ({ nombre:'pilar de ' + p.nombre, listo: conCargo('OBRERO_LOCAL', p.id, ig).length > 0 })),
    { nombre:'consolidador', listo: conCargo('CONSOLIDADOR', '', ig).length > 0 },
    { nombre:'líder de grupo de alcance', listo: EQ.grupos.some(g => g.iglesiaId === ig && g.activo && g.tipo === 'ALCANCE' && g.liderId) }
  ];
}

async function vEquipo(ig){
  if (S.vista !== 'equipo') return; // terminó de guardar, pero ya se abrió otra pantalla
  titulo('Equipo'); cargando();
  try {
    EQ = await api('estructura'); EQ.estado.funcion = FUNCION !== false;
    if (S.vista !== 'equipo') return;
    // Acaba de actualizar la base: se entra otra vez para usar lo nuevo
    if (S.u.base < BASE && EQ.estado.base) return entrar(await api('sesion'), 'equipo');
    // Sin el orden nuevo no se puede asignar nada: primero se muestra solo ese paso
    if (S.u.base < 8) { if (FUNCION === null && esRol('ADMIN')) revisarFuncion(ig); return void ($('#vista').innerHTML = `<div class="angosto">${esRol('ADMIN') ? htmlEstado() : '<div class="card vacio">El administrador está actualizando la app. Vuelve en un rato.</div>'}</div>`); }
    const mia = esRol('ADMIN') ? ig : S.u.iglesiaId;
    if (mia){ if (esRol('ADMIN')) $('#topAcc').innerHTML = `<button class="btn" onclick="ir('equipo', '')">← Toda la red</button>`; pintarIglesia(mia); }
    else pintarRed();
    if (FUNCION === null && esRol('ADMIN')) revisarFuncion(ig);
  } catch(e){ fallaVista(e); }
}
// Despertar la función puede tardar: se revisa aparte, una vez por visita, y nadie tiene que esperarla
async function revisarFuncion(ig){
  const bien = await api('funcionAlDia').catch(() => true);
  if (!bien) vEquipo(ig);
}

/* ---------- piezas ---------- */
const boton = (texto, fn, pri) => `<button class="btn sm ${pri ? 'pri' : ''}" onclick="${fn}">${texto}</button>`;
function puesto(nombre, hace, quienes, quitar, asignar, varios, extra, opcional){
  return `<div class="pu"><div class="pu-que"><b>${nombre}</b>${hace ? `<span>${hace}</span>` : ''}</div><div class="pu-quien">
    ${quienes.map(u => `<div class="pu-per"><span>${esc(u.nombre)}</span>${extra ? extra(u) : ''}${quitar ? boton('Quitar', quitar(u)) : ''}</div>`).join('') || (opcional ? '' : '<span class="pu-vacio">Vacante</span>')}
    ${asignar && (!quienes.length || varios) ? boton(quienes.length || opcional ? '+ Agregar' : 'Asignar', asignar, !quienes.length && !opcional) : ''}
    ${asignar && quienes.length && !varios ? boton('Cambiar', asignar) : ''}</div></div>`;
}
const bloque = (n, tit, nota, html, acc) => `<section class="card eq-bl"><div class="card-cab"><h3><i>${n}</i>${tit}</h3>${acc || ''}</div>${nota ? `<p class="mu">${nota}</p>` : ''}${html}</section>`;

/* ---------- qué falta para que la app funcione completa ---------- */
function htmlEstado(){
  const e = EQ.estado; if (!e || !esRol('ADMIN') || (e.base && e.funcion)) return '';
  const abrir = donde => `<a class="btn" href="https://supabase.com/dashboard/project/${esc(new URL(CONFIG.SUPABASE_URL).hostname.split('.')[0])}/${donde}" target="_blank" rel="noopener">Abrir Supabase</a>`;
  // Se bajan ya: el navegador solo deja copiar en el instante en que se toca el botón
  if (!e.base) bajarCodigo('actualizar.sql').catch(() => {});
  if (!e.funcion) bajarCodigo('functions/admin-usuarios/index.ts').catch(() => {});
  return `<section class="card eq-falta"><h3>Falta actualizar Supabase</h3><p>Se hace una sola vez y no borra tus datos. Hasta que lo hagas, lo más nuevo de la app no funciona.</p>
    ${e.base ? '' : `<ol class="pasos act"><li><span>Copia el código.</span><button class="btn pri" onclick="copiarCodigo('actualizar.sql')">Copiar código</button></li>
      <li><span>Abre el editor de Supabase. Llegas directo a una consulta nueva.</span>${abrir('sql/new')}</li>
      <li><span>Pega el código ahí y toca <b>Run</b>. Si aparece una advertencia, confirma: el código reemplaza reglas de permisos, no borra datos.</span></li>
      <li><span>Cuando abajo diga <b>Listo</b>, vuelve a esta pantalla.</span>${e.funcion ? `<button class="btn" onclick="yaLoHice()">Ya lo hice</button>` : ''}</li></ol>`}
    ${e.funcion ? '' : `<div class="eq-fun"><b>${e.base ? 'Falta' : 'Y después'} la función admin-usuarios</b><ol class="pasos act"><li><span>Copia este otro código.</span><button class="btn ${e.base ? 'pri' : ''}" onclick="copiarCodigo('functions/admin-usuarios/index.ts')">Copiar código de la función</button></li>
      <li><span>Abre las funciones y entra en <b>admin-usuarios → Code</b>.</span>${abrir('functions')}</li>
      <li><span>Borra lo que hay, pega el código y toca <b>Deploy</b>. Luego vuelve a esta pantalla.</span><button class="btn" onclick="yaLoHice()">Ya lo hice</button></li></ol></div>`}</section>`;
}
const COD = {};
function yaLoHice(){ FUNCION = null; olvidar(); ir('equipo'); }
async function bajarCodigo(archivo){
  if (COD[archivo]) return COD[archivo];
  const r = await fetch('codigos/' + archivo.split('/').pop() + '.txt', { cache:'no-store' });
  if (!r.ok) throw new Error('No se pudo bajar el código');
  return COD[archivo] = await r.text();
}
async function copiarCodigo(archivo){
  try {
    await navigator.clipboard.writeText(COD[archivo] || await bajarCodigo(archivo)); toast('Código copiado. Pégalo en Supabase', 'ok');
  } catch(e){ open(CODIGO + archivo, '_blank', 'noopener'); toast('Selecciona todo (Ctrl + A) y copia (Ctrl + C)'); }
}

/* ---------- quienes dijeron ser del equipo principal ---------- */
function htmlSolicitudes(){
  const l = usuariosDe(u => u.pideEquipo);
  if (!l.length) return '';
  return `<section class="card eq-pide"><h3>${l.length === 1 ? 'Alguien dice' : l.length + ' personas dicen'} ser del equipo principal</h3><p class="mu">${l.length === 1 ? 'Todavía no tiene ningún acceso. Confírmalo por WhatsApp' : 'Todavía no tienen ningún acceso. Confirma con cada una'} antes de darle su perfil.</p>
    ${l.map(u => { const wa = enlaceWhatsApp(u.telefono, `Hola ${u.nombre.split(' ')[0]}, te escribo de la Red Global Restauración para confirmar tu perfil en la app.`);
      return `<div class="lista-item"><div><b>${esc(u.nombre)}</b><div class="mu">Dice ser ${PUESTO_TXT[u.pideEquipo] || ''}${u.pideEquipoEn ? ' · ' + fFecha(new Date(u.pideEquipoEn).toLocaleDateString('sv')) : ''}</div></div>
        <div class="ev-acc" style="margin:0">${wa ? `<a class="btn sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${boton('No es del equipo', `descartarEquipo('${u.id}')`)}${boton('Dar perfil', `formPerfilRed('${u.id}')`, true)}</div></div>`; }).join('')}</section>`;
}
function formPerfilRed(id){
  const u = EQ.usuarios.find(x => x.id === id), sel = u.pideEquipo;
  const op = (v, t, nota, marca) => `<label class="asis-fila"><input type="radio" name="prf" value="${v}" ${marca ? 'checked' : ''}><span><b>${t}</b>${nota ? `<br><span class="mu">${nota}</span>` : ''}</span></label>`;
  const libre = conEtapas().find(p => !conCargo('OBRERO_RED', p.id).length);
  abrirModal('Perfil de ' + u.nombre, `<div class="gr-asis">${op('OBISPO', 'Obispo', '', sel === 'OBISPO')}${op('COORDINADOR', 'Coordinador', 'Acompaña al obispo y puede hacer lo mismo que él', sel === 'COORDINADOR')}
    ${conEtapas().map(p => { const y = conCargo('OBRERO_RED', p.id)[0]; return op('OBRERO_RED:' + p.id, 'Pilar de red · ' + esc(p.nombre), y ? 'Hoy es ' + esc(y.nombre) + '. Lo reemplazaría' : 'Vacante', sel === 'OBRERO_RED' && p === libre); }).join('')}</div>
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="darPerfilRed(this,'${id}')">Dar perfil</button></div>`);
}
async function darPerfilRed(btn, id){
  const m = document.querySelector('[name=prf]:checked'); if (!m) return toast('Elige un perfil', 'err');
  const [cargo, pilarId] = m.value.split(':'), u = EQ.usuarios.find(x => x.id === id), antes = cargo === 'OBRERO_RED' ? conCargo(cargo, pilarId)[0] : null;
  await conBoton(btn, async () => { await api('ponerCargo', { usuario:u, antes, cargo, pilarId:pilarId || '' }); cerrarModal(); toast(`${u.nombre} ya es ${PUESTO_TXT[cargo]}`, 'ok'); refrescarAvisos(); vEquipo(); });
}
async function descartarEquipo(id){
  const u = EQ.usuarios.find(x => x.id === id);
  if (!confirm(`¿${u.nombre} no es del equipo principal? Conserva su cuenta como cualquier persona.`)) return;
  try { await api('descartarEquipo', { id }); vEquipo(); } catch(e){ err(e); }
}

/* ---------- toda la red ---------- */
function siguientePaso(){
  const igs = iglesiasAct(), v = conEtapas().find(p => !conCargo('OBRERO_RED', p.id).length);
  if (!conCargo('OBISPO').length) return ['Falta el obispo', 'Empieza por arriba y ve bajando.', 'Asignar', "asignar('OBISPO')"];
  if (v) return ['Falta el pilar de red de ' + esc(v.nombre), 'Mira cómo va ese pilar en todas las iglesias.', 'Asignar', `asignar('OBRERO_RED','${v.id}')`];
  if (!igs.length) return ['Crea la primera iglesia', 'Las personas no pueden ser miembros hasta que exista su iglesia.', 'Crear iglesia', "ir('iglesias')"];
  for (const i of igs){ const p = puestosIglesia(i.id).find(x => !x.listo); if (p) return [`${esc(i.nombre)}: falta ${esc(p.nombre)}`, 'Completa el equipo de una iglesia antes de seguir con otra.', 'Abrir ' + esc(i.nombre), `ir('equipo','${i.id}')`]; }
  return null;
}
function pintarRed(){
  const igs = iglesiasAct(), admins = usuariosDe(u => u.rol === 'ADMIN'), pide = htmlSolicitudes(), sig = pide ? null : siguientePaso();
  const quita = (c, p) => u => `quitarCargo('${u.id}','${c}','${p || ''}')`;
  $('#vista').innerHTML = `<div class="angosto">${htmlEstado()}${pide}
    ${sig ? `<section class="card eq-sig"><div><span>Siguiente paso</span><b>${sig[0]}</b><p>${sig[1]}</p></div><button class="btn pri" onclick="${sig[3]}">${sig[2]}</button></section>` : ''}
    ${bloque(1, admins.length > 1 ? 'Administradores' : 'Administrador', 'Ve todo y puede cambiar todo.', admins.map(u => `<div class="lista-item"><div><b>${esc(u.nombre)}</b>${u.principal ? ' <span class="badge">Principal</span>' : ''}</div><div class="ev-acc" style="margin:0">
        ${S.u.principal && (admins.length > 1) ? boton(u.principal ? 'Quitar principal' : 'Hacer principal', `cambiarPrincipal(this,'${u.id}',${!u.principal})`) : ''}${u.id !== S.u.id && !u.principal ? boton('Quitar', `quitarRol('${u.id}')`) : ''}</div></div>`).join(''), boton('+ Otro administrador', "asignar('ADMIN')"))}
    ${bloque(2, 'Obispo y coordinadores', 'Ven las estadísticas de toda la red, ponen devocionales y eventos, acomodan la ruta y Conócenos, y pueden quitar accesos.',
        puesto('Obispo', '', conCargo('OBISPO'), quita('OBISPO'), "asignar('OBISPO')", true) + puesto('Coordinadores', 'Acompañan al obispo', conCargo('COORDINADOR'), quita('COORDINADOR'), "asignar('COORDINADOR')", true, null, true))}
    ${bloque(3, 'Pilares de red', 'Uno por pilar. Ven las estadísticas y las iglesias, sin cambiar nada.', pilaresAct().filter(p => etapasDe(p.id).length || conCargo('OBRERO_RED', p.id).length)
        .map(p => puesto(esc(p.nombre), etapasDe(p.id).map(e => esc(e.nombre)).join(' → '), conCargo('OBRERO_RED', p.id), quita('OBRERO_RED', p.id), `asignar('OBRERO_RED','${p.id}')`)).join(''))}
    ${bloque(4, 'Iglesias', 'Abre una para nombrar a sus pastores, pilares, consolidadores y líderes de grupo.', igs.length ? igs.map(i => { const p = puestosIglesia(i.id), f = p.filter(x => !x.listo);
        return `<button class="devo-fila eq-ig" onclick="ir('equipo','${i.id}')"><b>${esc(i.nombre)}</b><span>${f.length ? `${p.length - f.length} de ${p.length} puestos. Falta: ${f.map(x => esc(x.nombre)).join(', ')}` : 'Equipo completo'}</span></button>`; }).join('') : '<div class="vacio">Todavía no hay iglesias.</div>', boton('+ Iglesia', "ir('iglesias')"))}</div>`;
}

/* ---------- una iglesia ---------- */
function pintarIglesia(ig){
  const i = iglesia(ig) || { nombre:'mi iglesia' }, p = puestosIglesia(ig), listos = p.filter(x => x.listo).length, gs = EQ.grupos.filter(g => g.iglesiaId === ig && g.activo), admin = esRol('ADMIN');
  const quita = (c, pil) => u => `quitarCargo('${u.id}','${c}','${pil || ''}')`, ficha = u => admin && u.personaId ? boton('Perfil', `verPastor('${u.personaId}','${u.id}')`) : '';
  const pastor = (t, sexo) => puesto(t, '', pastorDe(ig, sexo), admin ? u => `quitarRol('${u.id}')` : null, admin && pastorDe(ig).length < 2 && !pastorDe(ig, sexo).length ? `asignar('PASTOR','${sexo}','${ig}')` : null, true, ficha);
  titulo('Equipo de ' + i.nombre);
  $('#vista').innerHTML = `<div class="angosto">${htmlEstado()}
    <section class="card eq-sig"><div><span>${listos} de ${p.length} puestos llenos</span><b>${listos === p.length ? 'El equipo está completo' : 'Sigue: ' + esc(p.find(x => !x.listo).nombre)}</b><p>Llénalos de arriba hacia abajo. Cada persona necesita su cuenta y haber elegido esta iglesia.</p></div><button class="btn sm" onclick="invitar('${ig}')">Invitar por WhatsApp</button></section>
    ${bloque(1, 'Pastor y pastora', 'Ven todo lo de su iglesia y nombran a su equipo.' + (admin ? '' : ' Los asigna el administrador.'), pastor('Pastor', 'Masculino') + pastor('Pastora', 'Femenino'))}
    ${bloque(2, 'Pilares de la iglesia', 'Uno por pilar. Cuidan a todas las personas de la iglesia: aceptan a los visitantes, les asignan consolidador y después su líder de grupo.', pilaresAct().filter(x => etapasDe(x.id).length || conCargo('OBRERO_LOCAL', x.id, ig).length)
        .map(x => puesto(esc(x.nombre), etapasDe(x.id).map(e => esc(e.nombre)).join(' → '), conCargo('OBRERO_LOCAL', x.id, ig), quita('OBRERO_LOCAL', x.id), `asignar('OBRERO_LOCAL','${x.id}','${ig}')`)
          + `<div class="pu-sub">${puesto('Colaborador', 'Ve lo mismo y pasa asistencia', conCargo('COLABORADOR', x.id, ig), quita('COLABORADOR', x.id), `asignar('COLABORADOR','${x.id}','${ig}')`, true, null, true)}</div>`).join(''))}
    ${bloque(3, 'Consolidadores', '', puesto('Consolidador', 'Acepta visitantes, ve solo a quienes acompaña y marca ' + marcaTxt('CONSOLIDADOR'), conCargo('CONSOLIDADOR', '', ig), quita('CONSOLIDADOR'), `asignar('CONSOLIDADOR','','${ig}')`, true))}
    ${bloque(4, 'Líderes de grupo', 'Ven solo su grupo y marcan ' + marcaTxt('LIDER') + '. El colaborador pasa la asistencia.', gs.length ? gs.map(g => `<button class="devo-fila" onclick="ir('grupos','${g.id}')"><b>${esc(g.nombre)}</b><span>${GRUPO_TXT[g.tipo]} · ${g.liderNombre ? 'Líder: ' + esc(g.liderNombre) : 'Sin líder'}${g.colaboradorNombre ? ' · Colaborador: ' + esc(g.colaboradorNombre) : ''}</span></button>`).join('') : '<div class="vacio">Crea un grupo y elige ahí a su líder.</div>', boton(gs.length ? 'Ir a Grupos' : 'Crear grupo', "ir('grupos')"))}</div>`;
}
// "Ganar y Mi primer paso", según lo que esté configurado en la ruta
const marcaTxt = r => pilaresAct().flatMap(p => etapasDe(p.id)).filter(e => e.responsable === r).map(e => esc(e.nombre)).join(', ').replace(/, ([^,]*)$/, ' y $1') || 'sus etapas';
function invitar(ig){
  const i = iglesia(ig) || {};
  open('https://wa.me/?text=' + encodeURIComponent(`Entra a la app de la Red Global Restauración: ${APP_URL}\n\nToca "Crea tu cuenta" y después, en Mi perfil, elige la iglesia ${i.nombre || ''}. Cuando termines, avísame.`), '_blank', 'noopener');
}

/* ---------- asignar y quitar ---------- */
let _as = null;
function asignar(que, pieza, ig){
  const local = ['OBRERO_LOCAL','COLABORADOR','CONSOLIDADOR'].includes(que), rol = que === 'ADMIN' || que === 'PASTOR';
  const ya = u => rol ? u.rol === que : u.cargos.some(c => c.cargo === que && (!pieza || c.pilarId === pieza));
  _as = { que, pieza, ig, lista: usuariosDe(u => !ya(u) && u.id !== (que === 'ADMIN' ? S.u.id : '') && (
      local ? u.rol === 'MIEMBRO' && u.iglesiaId === ig && u.personaId && !esDireccion(u)
      : que === 'PASTOR' ? u.rol === 'MIEMBRO' && u.personaId
      : u.personaId || u.rol !== 'MIEMBRO')) };
  // Para pastor se ofrecen primero los de esa iglesia
  if (que === 'PASTOR') _as.lista.sort((a, b) => (b.iglesiaId === ig) - (a.iglesiaId === ig));
  const nombre = que === 'PASTOR' && pieza === 'Femenino' ? 'pastora' : PUESTO_TXT[que], de = pieza && que !== 'PASTOR' ? ' de ' + esc(nomPilar(pieza)) : '', donde = ig ? esc((iglesia(ig) || {}).nombre || 'tu iglesia') : 'la red';
  _as.nombre = nombre;
  abrirModal('Asignar ' + nombre, `<p style="margin-top:0">Elige quién será <b>${nombre}${de}</b> en ${donde}.</p>
    ${_as.lista.length ? campo('Buscar', '<input id="asBus" placeholder="Nombre" autocomplete="off" oninput="pintarCandidatos()">') + '<div id="asLista" class="as-lista"></div>' : `<div class="vacio">Todavía no hay nadie más con cuenta${local ? ' en ' + donde : ''}.</div>`}
    <p class="mu">¿No aparece? Primero debe crear su cuenta en la app${local ? ' y elegir esta iglesia en Mi perfil' : ''}. ${ig ? `<a onclick="invitar('${ig}')">Enviarle la invitación</a>` : ''}</p>`);
  if (_as.lista.length) pintarCandidatos();
}
const sinAcentos = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function pintarCandidatos(){
  const b = sinAcentos($('#asBus').value), l = _as.lista.filter(u => sinAcentos(u.nombre + ' ' + u.usuario).includes(b));
  $('#asLista').innerHTML = l.slice(0, 40).map(u => `<button class="devo-fila" onclick="confirmarAsignar(this,'${u.id}')"><b>${esc(u.nombre)}</b><span>${[u.rol === 'MIEMBRO' ? '' : ROL_TXT[u.rol], ...textoCargos(u.cargos), u.iglesiaNombre, u.visitante ? 'Visitante' : ''].filter(Boolean).map(esc).join(' · ')}</span></button>`).join('') || '<div class="vacio">Nadie con ese nombre</div>';
}
async function confirmarAsignar(btn, id){
  const u = EQ.usuarios.find(x => x.id === id), { que, pieza, ig, nombre } = _as;
  const antes = ['OBRERO_RED','OBRERO_LOCAL'].includes(que) ? conCargo(que, pieza, que === 'OBRERO_LOCAL' ? ig : '')[0] : null;
  const aviso = que === 'ADMIN' ? `${u.nombre} podrá ver y cambiar todo en la red.` : que === 'OBISPO' || que === 'COORDINADOR' ? `${u.nombre} podrá quitar accesos y cambiar la ruta de toda la red.`
    : que === 'PASTOR' && u.iglesiaId && u.iglesiaId !== ig ? `${u.nombre} pasará de ${u.iglesiaNombre} a ${(iglesia(ig) || {}).nombre}.` : antes ? `${u.nombre} reemplazará a ${antes.nombre}.` : '';
  if (aviso && !confirm(aviso + ' ¿Continuar?')) return;
  btn.disabled = true;
  try {
    if (que === 'ADMIN' || que === 'PASTOR') await api('cambiarRol', { id, rol:que, iglesiaId:ig, sexo: que === 'PASTOR' ? pieza : '' });
    else await api('ponerCargo', { usuario:u, antes, cargo:que, pilarId:pieza || '' });
    cerrarModal(); toast(`${u.nombre} ya es ${nombre}`, 'ok'); vEquipo(ig);
  } catch(e){ err(e); btn.disabled = false; }
}
async function quitarCargo(id, cargo, pilarId){
  const u = EQ.usuarios.find(x => x.id === id), ig = ['OBISPO','COORDINADOR','OBRERO_RED'].includes(cargo) ? undefined : u.iglesiaId;
  if (!confirm(`¿${u.nombre} deja de ser ${PUESTO_TXT[cargo]}? Conserva su cuenta.`)) return;
  try { await api('sacarCargo', { usuario:u, cargo, pilarId }); toast('Perfil quitado'); vEquipo(ig); } catch(e){ err(e); }
}
async function quitarRol(id){
  const u = EQ.usuarios.find(x => x.id === id), ig = u.rol === 'PASTOR' ? u.iglesiaId : undefined;
  if (!u.personaId) return toast('Esta cuenta no tiene ficha. Cámbiala desde Cuentas y accesos', 'err');
  if (!confirm(`¿${u.nombre} deja de ser ${PUESTO_TXT[u.rol]}? Quedará como miembro.`)) return;
  try { await api('cambiarRol', { id, rol:'MIEMBRO' }); toast('Quedó como miembro'); vEquipo(ig); } catch(e){ err(e); }
}

/* =========================================================
   IGLESIAS (obispo, coordinadores y pilares de red: solo mirar)
   ========================================================= */
let RED = null;
const SERVICIO_TXT = { PASTOR:'Pastor', PASTORA:'Pastora', OBRERO_LOCAL:'Pilar', COLABORADOR:'Colaborador', CONSOLIDADOR:'Consolidador', LIDER_GRUPO:'Líder de grupo', COLAB_GRUPO:'Colaborador de grupo' };
async function vRed(id){
  if (S.vista !== 'red') return;
  titulo('Iglesias');
  if (id) $('#topAcc').innerHTML = `<button class="btn" onclick="ir('red', '')">← Todas</button>`;
  if (!RED || !id) cargando();
  try {
    if (!RED || !id) RED = await api('red');
    if (S.vista !== 'red') return;
    id ? pintarRedIglesia(id) : $('#vista').innerHTML = `<div class="angosto">${iglesiasAct().map(i => { const n = RED.numeros[i.id] || {}, p = RED.equipo.filter(x => x.iglesiaId === i.id && /^PASTOR/.test(x.cargo));
      return `<button class="card gr-fila" onclick="ir('red','${i.id}')"><b>${esc(i.nombre)}</b><span>${[i.ciudad, p.length ? p.map(x => SERVICIO_TXT[x.cargo] + ' ' + x.nombre).join(' y ') : 'Sin pastor'].filter(Boolean).map(esc).join(' · ')}</span><span>${n.activos || 0} ${n.activos === 1 ? 'persona activa' : 'personas activas'}${n.nuevosMes ? ' · ' + n.nuevosMes + (n.nuevosMes === 1 ? ' nueva' : ' nuevas') + ' este mes' : ''}</span></button>`; }).join('') || '<div class="card vacio">Todavía no hay iglesias.</div>'}</div>`;
  } catch(e){ fallaVista(e); }
}
function pintarRedIglesia(id){
  const i = iglesia(id), n = RED.numeros[id] || {}, eq = RED.equipo.filter(x => x.iglesiaId === id), wa = enlaceWhatsApp(i.telefono, 'Hola, te escribo de la Red Global Restauración.');
  titulo(i.nombre);
  $('#vista').innerHTML = `<div class="angosto">
    <div class="kpis red-kpis"><div class="kpi"><span>Personas activas</span><b>${n.activos || 0}</b></div><div class="kpi"><span>Nuevas este mes</span><b>${n.nuevosMes || 0}</b></div><div class="kpi"><span>Asistencia (30 días)</span><b>${n.asistencia === null || n.asistencia === undefined ? '—' : n.asistencia + '%'}</b></div></div>
    <div class="card card-cab"><div>${[i.ciudad, i.direccion].filter(Boolean).map(esc).join(' · ') || '<span class="mu">Sin dirección registrada</span>'}</div><div class="ev-acc" style="margin:0">${wa ? `<a class="btn sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}<button class="btn sm" onclick="F_DASH={zonaId:'${esc(i.zonaId || '')}',iglesiaId:'${id}'};ir('dashboard')">Ver estadísticas</button></div></div>
    <div class="card"><h3>Su equipo</h3>${eq.length ? eq.map(x => `<div class="lista-item"><div class="per-fila"><div class="avatar ch" data-foto="${x.fotoEn && /^PASTOR/.test(x.cargo) ? esc(x.personaId) : ''}" data-ver="${esc(x.fotoEn || '')}">${esc(iniciales(x.nombre))}</div><div><b>${esc(x.nombre)}</b><div class="mu">${SERVICIO_TXT[x.cargo]}${x.pilar ? ' · ' + esc(x.pilar) : ''}</div></div></div>${puede('DIRECCION') && /^PASTOR/.test(x.cargo) ? boton('Perfil', `verPastor('${x.personaId}')`) : ''}</div>`).join('') : '<div class="vacio">Todavía no tiene equipo.</div>'}</div></div>`;
}

/* ---------- perfil del pastor: solo administrador, obispo y coordinadores ---------- */
const PASTOR_TXT = { profesion:'Profesión', conyuge:'Cónyuge', hijos:'Hijos', enfermedad:'Enfermedad o condición de salud' };
async function verPastor(personaId, usuarioId){
  const nombre = (usuarioId ? EQ.usuarios.find(u => u.id === usuarioId) : RED.equipo.find(x => x.personaId === personaId)).nombre;
  try {
    const d = await api('perfilPastor', { personaId });
    abrirModal(nombre, d ? Object.keys(PASTOR_TXT).map(k => `<div class="lista-item"><span class="mu">${PASTOR_TXT[k]}</span><b style="text-align:right;white-space:pre-line;overflow-wrap:anywhere">${esc(d[k]) || '—'}</b></div>`).join('') + '<p class="mu">Es información delicada. No la compartas.</p>'
      : '<div class="vacio">Todavía no ha llenado su perfil de pastor. Lo encuentra en Mi perfil.</div>');
  } catch(e){ err(e); }
}
