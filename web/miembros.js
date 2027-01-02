/* Red Global Restauración — registro, eventos, perfil, carnet, visitantes y avisos */

/* =========================================================
   REGISTRO E INSTALACIÓN
   ========================================================= */
function verRegistro(si){
  verForm(si ? 'fReg' : 'fLogin');
}
function verForm(id){
  ['fLogin','fReg','fOlvido','fNueva'].forEach(f => $('#'+f).classList.toggle('oculto', f !== id));
  if (id === 'fOlvido' && !$('#oDato').value) $('#oDato').value = $('#lgUsuario').value;
  $('#'+id+' input').focus();
}
async function conEspera(form, texto, fn){
  const b = form.querySelector('.btn.pri'), t = b.textContent; b.disabled = true; b.textContent = texto;
  try { await fn(); } catch(e){ err(e); } finally { b.disabled = false; b.textContent = t; }
}
function pedirCodigo(ev){
  ev.preventDefault();
  const dato = $('#oDato').value.trim();
  conEspera(ev.target, 'Enviando…', async () => { await api('pedirCodigoClave', { dato }); $('#fNueva').reset(); $('#nDato').textContent = dato; verForm('fNueva'); });
}
function recuperarClave(ev){
  ev.preventDefault();
  const d = leerForm('fNueva'); d.dato = $('#oDato').value.trim();
  conEspera(ev.target, 'Cambiando…', async () => { const r = await api('recuperarClave', d); ['fNueva','fOlvido'].forEach(f => $('#'+f).reset()); entrar(r); toast('Clave cambiada', 'ok'); });
}

/* ---------- confirmar mi correo ---------- */
function formCorreo(){
  abrirModal(S.u.correo ? 'Cambiar mi correo' : 'Confirmar mi correo', `<form id="fCo" onsubmit="enviarCodigoCorreo(event)">
    <p style="margin-top:0">Te enviaremos un código para comprobar que el correo es tuyo.</p>
    ${campo('Correo', `<input type="email" name="correo" autocomplete="email" autocapitalize="off" maxlength="120" required value="${esc(S.u.correo ? '' : (S.mi && S.mi.email) || '')}">`)}
    ${campo('Tu clave actual', `<input type="password" name="clave" autocomplete="current-password" required>`)}
    <div class="modal-pie"><button type="button" class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri">Enviar código</button></div></form>`);
}
function enviarCodigoCorreo(ev){
  ev.preventDefault(); const d = leerForm('fCo');
  conEspera(ev.target, 'Enviando…', async () => { await api('enviarCodigoCorreo', d); formCodigo(d.correo); });
}
function formCodigo(correo){
  abrirModal('Escribe el código', `<form id="fCod" onsubmit="confirmarCorreo(event)">
    <p style="margin-top:0">Lo enviamos a <b>${esc(correo)}</b>. Si no lo ves, revisa la carpeta de spam. Vence en 15 minutos.</p>
    ${campo('Código de 6 números', `<input name="codigo" class="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required>`)}
    <div class="modal-pie"><button type="button" class="btn" onclick="cerrarModal()">Más tarde</button><button class="btn pri">Confirmar</button></div></form>`);
}
function confirmarCorreo(ev){
  ev.preventDefault();
  conEspera(ev.target, 'Confirmando…', async () => { S.u.correo = await api('confirmarCorreo', leerForm('fCod')); cerrarModal(); toast('Correo confirmado', 'ok'); ir(S.vista); });
}
document.body.classList.toggle('sin-correo', !CONFIG.CORREO_ACTIVO);
const faltaCorreo = () => CONFIG.CORREO_ACTIVO && S.u.correo === '' && !S.u.debeCambiar;
async function probarCorreo(btn){ const t = btn.textContent; btn.disabled = true; btn.textContent = 'Enviando…'; try { toast('Enviado a ' + await api('probarCorreo'), 'ok'); } catch(e){ err(e); } finally { btn.disabled = false; btn.textContent = t; } }
async function registrarme(ev){
  ev.preventDefault();
  const d = leerForm('fReg'), b = $('#rBtn');
  const equipo = document.querySelector('[name=esEquipo]:checked').value === 'si';
  if (d.clave !== d.repite) return toast('Las claves no coinciden', 'err');
  if (equipo && !d.funcion) return toast('Elige cuál es tu función en el equipo principal', 'err');
  b.disabled = true; b.textContent = 'Creando tu cuenta…';
  try {
    const r = await api('registrar', d);
    $('#fReg').reset(); verFuncion(); entrar(r); toast('¡Te damos la bienvenida!', 'ok');
    // Solo es una alerta para el administrador: no da ningún acceso
    if (equipo) try { await api('pedirEquipo', { cargo:d.funcion }); S.u.pideEquipo = d.funcion; ir('cuenta'); } catch(e){ err(e); }
    // La cuenta ya existe: si el correo falla, se puede confirmar después desde Mi perfil
    if (d.correo) try { await api('enviarCodigoCorreo', { correo: d.correo, clave: d.clave }); formCodigo(d.correo); } catch(e){ err(e); }
  } catch(e){ err(e); } finally { b.disabled = false; b.textContent = 'Crear mi cuenta'; }
}

const verFuncion = () => $('#rFuncion').classList.toggle('oculto', document.querySelector('[name=esEquipo]:checked').value !== 'si');

let _instalar = null;
const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function mostrarInstalar(){ $('#btnInstalar').classList.toggle('oculto', instalada() || !(_instalar || esIOS())); }
addEventListener('beforeinstallprompt', e => { e.preventDefault(); _instalar = e; mostrarInstalar(); });
addEventListener('appinstalled', () => { _instalar = null; mostrarInstalar(); });
async function instalarApp(){
  if (_instalar){ _instalar.prompt(); await _instalar.userChoice; _instalar = null; return mostrarInstalar(); }
  abrirModal('Instalar la app', esIOS()
    ? '<ol class="pasos"><li>Abre esta página en <b>Safari</b>.</li><li>Toca el botón <b>Compartir</b> (el cuadrito con la flecha hacia arriba).</li><li>Elige <b>Agregar a inicio</b> y confirma.</li></ol>'
    : '<ol class="pasos"><li>Abre esta página en <b>Chrome</b>.</li><li>Toca el menú <b>⋮</b> de arriba a la derecha.</li><li>Elige <b>Instalar app</b> o <b>Agregar a la pantalla principal</b>.</li></ol>');
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

/* =========================================================
   FOTOS (privadas: se descargan con la sesión)
   ========================================================= */
const _fotos = {};
async function urlFoto(id, version){
  const k = id + '|' + version;
  if (!_fotos[k]) _fotos[k] = ACC.foto({ personaId:id }).then(b => URL.createObjectURL(b)).catch(() => { delete _fotos[k]; return ''; });
  return _fotos[k];
}
// Rellena todo elemento con data-foto="id de persona"
function cargarFotos(){
  document.querySelectorAll('[data-foto]:not([data-ok])').forEach(async el => {
    el.setAttribute('data-ok', '1');
    if (!el.dataset.foto) return;
    const u = await urlFoto(el.dataset.foto, el.dataset.ver);
    if (u){ const i = new Image(); i.src = u; i.alt = ''; el.textContent = ''; el.appendChild(i); }
  });
}
new MutationObserver(cargarFotos).observe($('#vista'), { childList:true, subtree:true });

// Recorte tipo carnet (3:4): se arrastra y se acerca; la foto sale liviana y sin datos de ubicación
const FOTO_W = 450, FOTO_H = 600;
let _rec = null;
function elegirFoto(personaId, listo){
  const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*';
  i.onchange = () => {
    if (!i.files[0]) return;
    const img = new Image(), u = URL.createObjectURL(i.files[0]);
    img.onload = () => { URL.revokeObjectURL(u); abrirRecorte(img, personaId, listo); };
    img.onerror = () => { URL.revokeObjectURL(u); toast('No se pudo abrir esa foto. Prueba con otra en JPG o PNG', 'err'); };
    img.src = u;
  };
  i.click();
}
function abrirRecorte(img, personaId, listo){
  abrirModal('Tu foto tipo carnet', `<p class="mu" style="margin-top:0">Mueve la foto con el dedo y acércala hasta que tu cara quede centrada.</p>
    <canvas id="rcCanvas" width="${FOTO_W}" height="${FOTO_H}" aria-label="Vista previa de la foto"></canvas>
    ${campo('Acercar', '<input type="range" id="rcZoom" min="1" max="4" step="0.01" value="1">')}
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" id="rcOk">Usar esta foto</button></div>`);
  const base = Math.max(FOTO_W / img.naturalWidth, FOTO_H / img.naturalHeight);
  _rec = { img, z:1, x:0, y:0 };
  const c = $('#rcCanvas'), g = c.getContext('2d');
  const pintar = () => {
    const e = base * _rec.z, w = img.naturalWidth * e, h = img.naturalHeight * e;
    const mx = (w - FOTO_W) / 2, my = (h - FOTO_H) / 2;
    _rec.x = Math.max(-mx, Math.min(mx, _rec.x)); _rec.y = Math.max(-my, Math.min(my, _rec.y));
    g.fillStyle = '#fff'; g.fillRect(0, 0, FOTO_W, FOTO_H);
    g.drawImage(img, (FOTO_W - w) / 2 + _rec.x, (FOTO_H - h) / 2 + _rec.y, w, h);
  };
  $('#rcZoom').oninput = ev => { const z = Number(ev.target.value); _rec.x *= z / _rec.z; _rec.y *= z / _rec.z; _rec.z = z; pintar(); };
  c.onpointerdown = ev => { c.setPointerCapture(ev.pointerId); _rec.p = [ev.clientX, ev.clientY]; };
  c.onpointermove = ev => {
    if (!_rec.p) return;
    const k = FOTO_W / c.getBoundingClientRect().width;
    _rec.x += (ev.clientX - _rec.p[0]) * k; _rec.y += (ev.clientY - _rec.p[1]) * k; _rec.p = [ev.clientX, ev.clientY]; pintar();
  };
  c.onpointerup = c.onpointercancel = () => { _rec.p = null; };
  $('#rcOk').onclick = ev => conBoton(ev.target, async () => {
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    await api('subirFoto', { personaId, blob });
    cerrarModal(); toast('Foto guardada', 'ok'); listo();
  });
  pintar();
}

/* =========================================================
   CARNET
   ========================================================= */
// Código de barras Code 128 (juego B), dibujado como SVG
const C128 = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
function codigoBarras(t){
  const v = [104, ...[...t].map(c => c.charCodeAt(0) - 32)];
  v.push(v.reduce((s, x, i) => s + x * Math.max(i, 1), 0) % 103, 106);
  let x = 10, r = '';
  v.forEach(n => [...C128[n]].forEach((w, i) => { if (i % 2 === 0) r += `M${x} 0h${w}v40h-${w}z`; x += Number(w); }));
  return `<svg class="barras" viewBox="0 0 ${x + 10} 40" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="Código de barras ${esc(t)}"><path d="${r}" fill="#000"/></svg>`;
}
function htmlCarnet(f){
  // Quien dirige lleva su cargo en el lugar del estatus; quien sirve en su iglesia lleva los dos
  const ella = f.sexo === 'Femenino', titulos = misTitulos(), dirige = puede('ADMIN','DIRECCION','PASTOR','OBRERO_RED','SUPERVISOR');
  const alto = !dirige ? '' : titulos[0].replace(/ \(.*/, '').replace(/^(Coordinador|Pastor|Administrador)$/, ella ? '$1a' : '$1');
  const cargo = (dirige ? [...((titulos[0].match(/\((.*)\)/) || []).slice(1)), ...titulos.slice(1)] : S.u.caps.some(c => !['MIEMBRO','DEVOCIONAL'].includes(c)) ? titulos : []).slice(0, 2).join(' · ');
  return `<article class="carnet">
    <header><img src="logo.png" alt=""><div>Red Global<br>Restauración</div></header>
    <div class="cn-foto" data-foto="${f.fotoEn ? esc(f.id) : ''}" data-ver="${esc(f.fotoEn||'')}">${esc(iniciales(f.nombres+' '+f.apellidos))}</div>
    <h3>${esc((f.nombres+' '+f.apellidos).trim())}</h3>
    ${cargo ? `<p class="cn-cargo">${esc(cargo)}</p>` : ''}
    <p class="cn-iglesia">${esc(puede('ADMIN','DIRECCION') ? 'Toda la red' : f.iglesia || 'Sin iglesia asignada')}</p>
    <div class="cn-estatus"><span class="punto" style="background:${alto ? '#f97316' : esc(f.perfilColor||'#64748b')}"></span>${esc(alto || f.perfil || 'Visitante')}</div>
    <footer>${codigoBarras(f.codigo)}<span>${esc(f.codigo)}</span></footer>
  </article>`;
}
const sinFicha = () => `<div class="card vacio"><p>Tu usuario todavía no tiene ficha.</p>${esRol('LIDER','MIEMBRO') ? '<p>Pide a tu pastor que la vincule desde Cuentas y accesos.</p>' : '<button class="btn pri" onclick="crearFichaPropia(this)">Crear mi ficha y carnet</button>'}</div>`;
async function crearFichaPropia(btn){ const v = S.vista; await conBoton(btn, async () => { await api('crearMiFicha'); ir(v); }); }
async function vCarnet(){
  titulo('Mi carnet'); cargando();
  try {
    const f = await api('miFicha');
    if (S.vista !== 'carnet') return;
    if (!f) return void ($('#vista').innerHTML = sinFicha());
    S.mi = f;
    $('#vista').innerHTML = `<div class="cn-zona">${carnet3D(f)}
      ${f.fotoEn ? '' : `<button class="btn pri" onclick="elegirFoto('${f.id}', vCarnet)">Poner mi foto</button>`}
      <p class="mu">Muestra este código para que te identifiquen.${puede('ADMIN','DIRECCION') ? '' : ' Tu estatus cambia solo a medida que avanzas en la ruta.'}</p></div>`;
    animarCarnet();
  } catch(e){ fallaVista(e); }
}
const htmlFalla = m => `<div class="card vacio falla">${esc(m)}<button class="btn" onclick="ir(S.vista, S.arg)">Intentar de nuevo</button></div>`;
function fallaVista(e, donde){ const x = S.u && $(donde || '#vista'); if (x) x.innerHTML = htmlFalla(e.message); }

/* =========================================================
   MI PERFIL
   ========================================================= */
// Lo primero que ve un visitante: a qué iglesia quiere pertenecer. Después, cómo va su solicitud
function htmlMiIglesia(f, igs){
  // Quien espera que lo confirmen en el equipo principal no tiene que elegir iglesia todavía
  if (puede('ADMIN','DIRECCION') || (S.u.pideEquipo && !f.iglesiaId)) return '';
  const lista = sel => `<select id="miIg" aria-label="Mi iglesia"><option value="">Elige tu iglesia…</option>${igs.map(i=>`<option value="${esc(i.id)}" ${i.id===sel?'selected':''}>${esc(i.nombre)}${i.ciudad?' · '+esc(i.ciudad):''}</option>`).join('')}</select>`;
  if (!f.iglesiaId && f.puedeCambiarIglesia) return `<div class="card pregunta"><h3>¿A qué iglesia quieres pertenecer?</h3>
      <p>Elígela y le avisamos. Cuando te acepten, serás miembro.</p>
      ${igs.length ? `<div class="fila-ig">${lista('')}<button class="btn pri" onclick="guardarMiIglesia(this)">Quiero pertenecer</button></div>` : '<p class="mu" style="margin:0">Todavía no hay iglesias registradas. Vuelve pronto.</p>'}</div>`;
  const pastores = (f.pastores || []).filter(p => p.id !== f.id), espera = f.atendida === false;
  const estado = [espera ? 'Ya le avisamos a tu iglesia. Mientras te aceptan sigues como visitante, y te avisaremos aquí.' : '', f.lider ? 'Te acompaña ' + esc(f.lider) + '.' : '', f.esperaGrupo ? 'Terminaste tus primeros pasos. Pronto te asignarán tu líder de grupo.' : '', f.etapa ? `Vas por ${esc(f.pilar)} · ${esc(f.etapa)}.` : ''].filter(Boolean).join(' ');
  return `<div class="card"><div class="card-cab"><h3>${espera ? 'Tu solicitud' : 'Mi iglesia'}</h3>${f.etapa ? '<button class="btn sm" onclick="ir(\'ruta\')">Ver mi avance</button>' : ''}</div><p class="ig-nom">${esc(f.iglesia || 'Sin iglesia')}</p>
    ${pastores.map(p => `<div class="per-fila"><div class="avatar" data-foto="${p.fotoEn ? esc(p.id) : ''}" data-ver="${esc(p.fotoEn||'')}">${esc(iniciales(p.nombre))}</div><div><b>${esc(p.nombre)}</b><div class="mu">${p.sexo === 'Femenino' ? 'Tu pastora' : 'Tu pastor'}</div></div></div>`).join('')}
    ${estado ? `<p style="margin:12px 0 0">${estado}</p>` : ''}
    ${(f.grupos || []).map(g => `<p style="margin:12px 0 0"><b>${esc(g.nombre)}</b><br><span class="mu">${[g.lider && 'Líder: ' + g.lider, g.dia, g.hora && fHora(g.hora), g.lugar].filter(Boolean).map(esc).join(' · ')}</span></p>`).join('')}
    ${f.puedeCambiarIglesia && igs.length ? `<p class="mu" style="margin:16px 0 8px">¿Elegiste otra por error?</p><div class="fila-ig">${lista(f.iglesiaId)}<button class="btn" onclick="guardarMiIglesia(this)">Cambiar</button></div>` : esRol('MIEMBRO') ? '<p class="mu" style="margin:12px 0 0">Para cambiar de iglesia habla con tu pastor.</p>' : ''}</div>`;
}
async function vCuenta(){
  if (S.vista !== 'cuenta') return;
  titulo('Mi perfil');
  const clave = `<div class="card"><h3>Cambiar mi clave</h3>
    ${S.u.debeCambiar ? '<div class="aviso">Por seguridad, cambia tu clave antes de continuar.</div>' : ''}
    <p class="mu" style="margin-top:-6px">Usuario: <b>${esc(S.u.usuario)}</b> · ${esc(misTitulos()[0])}</p>
    <form id="fCl" onsubmit="return false">
      ${campo('Clave actual', `<input type="password" name="actual" autocomplete="current-password">`)}
      ${campo('Nueva clave', `<input type="password" name="nueva" autocomplete="new-password">`)}
      ${campo('Repite la nueva clave', `<input type="password" name="repite" autocomplete="new-password">`)}
      <button class="btn pri" onclick="cambiarClave(this)">Cambiar clave</button>
    </form></div>`;
  if (S.u.debeCambiar) return void ($('#vista').innerHTML = `<div class="angosto">${clave}</div>`);
  cargando();
  let f = null, igs = [], falla = '', pastor = null;
  try {
    const esPastor = esRol('PASTOR') && S.u.base >= 8;
    [f, igs, pastor] = await Promise.all([api('miFicha'), esRol('MIEMBRO') ? api('iglesiasPublicas').catch(() => []) : [], esPastor ? api('perfilPastor', {}) : null]);
    if (esPastor) pastor = f ? pastor || {} : null;
  } catch(e){ falla = e.message; }
  if (S.vista !== 'cuenta') return;
  const correo = !CONFIG.CORREO_ACTIVO || S.u.correo === undefined ? '' : `<div class="card card-cab"><div style="min-width:0"><h3>Correo para recuperar mi clave</h3><span class="mu" style="overflow-wrap:anywhere">${S.u.correo ? 'Confirmado: '+esc(S.u.correo) : 'Sin un correo confirmado no podrás recuperar tu clave tú mismo.'}</span></div><button class="btn ${S.u.correo?'':'pri'}" onclick="formCorreo()">${S.u.correo?'Cambiar':'Confirmar correo'}</button></div>`;
  const instalar = correo + tarjetaAvisos() + (instalada() ? '' : `<div class="card card-cab"><div><h3>Instala la app</h3><span class="mu">Tenla en la pantalla de inicio de tu teléfono.</span></div><button class="btn" onclick="instalarApp()">Instalar</button></div>`);
  if (!f) return void ($('#vista').innerHTML = `<div class="angosto">${falla ? htmlFalla(falla) : sinFicha()}${clave}${instalar}</div>`);
  S.mi = f;
  const servidor = S.u.caps.some(c => !['MIEMBRO','DEVOCIONAL'].includes(c));
  $('#vista').innerHTML = `<div class="angosto">
    ${S.u.pideEquipo ? `<div class="aviso">Avisamos al administrador que eres ${PUESTO_TXT[S.u.pideEquipo]} de la red. Cuando te confirme, recibirás un aviso y verás tu perfil.</div>` : ''}
    ${f.iglesiaId ? '' : htmlMiIglesia(f, igs)}
    <div class="card"><div class="ficha-cab">
      <div class="pf-foto" data-foto="${f.fotoEn ? esc(f.id) : ''}" data-ver="${esc(f.fotoEn||'')}">${esc(iniciales(f.nombres+' '+f.apellidos))}</div>
      <div style="flex:1;min-width:160px"><h2>${esc((f.nombres+' '+f.apellidos).trim())}</h2>
        <div class="mu">${esc(f.codigo)}</div>
        <div class="ev-acc" style="margin:8px 0">${servidor ? misTitulos().map(t => `<span class="badge">${esc(t)}</span>`).join('') : `<span class="badge"><span class="punto" style="background:${esc(f.perfilColor||'#64748b')}"></span>${esc(f.perfil||'Visitante')}</span>`}</div>
        <button class="btn sm" onclick="elegirFoto('${f.id}', vCuenta)">${f.fotoEn ? 'Cambiar foto' : 'Poner mi foto'}</button></div>
    </div></div>
    ${f.iglesiaId ? htmlMiIglesia(f, igs) : ''}
    ${puede('GESTIONA') && S.u.base >= 8 ? `<div class="card"><h3>Mi historial</h3><p class="mu" style="margin-top:-6px">Cuenta quién eres y tu camino en la red. Todos lo ven en Conócenos con tu nombre, tu foto y tu cargo. No escribas teléfonos ni datos personales.</p>
      <form id="fMh" onsubmit="return false">${campo('Historial', `<textarea name="texto" rows="6" maxlength="4000" placeholder="Si lo dejas vacío, no apareces en Conócenos">${esc(f.historial)}</textarea>`)}<button class="btn pri" onclick="guardarHistorial(this)">Guardar historial</button></form></div>` : ''}
    <div class="card"><h3>Mis datos</h3><form id="fMi" onsubmit="return false"><div class="rejilla">
      ${campo('Nombres *', `<input name="nombres" maxlength="80" value="${esc(f.nombres)}">`)}
      ${campo('Apellidos', `<input name="apellidos" maxlength="80" value="${esc(f.apellidos)}">`)}
      ${campo('Cédula', `<input name="cedula" maxlength="20" value="${esc(f.cedula)}">`)}
      ${campo('Fecha de nacimiento', `<input type="date" name="fechaNacimiento" max="${hoyISO()}" value="${esc(f.fechaNacimiento)}">`)}
      ${campo('Sexo', `<select name="sexo"><option value="">—</option>${['Masculino','Femenino'].map(x=>`<option ${f.sexo===x?'selected':''}>${x}</option>`).join('')}</select>`)}
      ${campo('Teléfono (WhatsApp)', `<input type="tel" name="telefono" maxlength="30" value="${esc(f.telefono)}">`)}
      ${campo('Correo', `<input type="email" name="email" maxlength="120" value="${esc(f.email)}">`)}
      ${campo('Dirección', `<input name="direccion" maxlength="250" value="${esc(f.direccion)}">`, true)}
    </div><button class="btn pri" onclick="guardarMisDatos(this)">Guardar mis datos</button></form></div>
    ${pastor ? `<div class="card"><h3>Mi perfil de pastor</h3><p class="mu" style="margin-top:-6px">Solo lo ven tú, el obispo, los coordinadores y el administrador. Nadie de tu iglesia lo ve.</p>
      <form id="fPa" onsubmit="return false"><div class="rejilla">
        ${campo('Profesión', `<input name="profesion" maxlength="120" value="${esc(pastor.profesion)}">`)}
        ${campo('Cónyuge', `<input name="conyuge" maxlength="160" value="${esc(pastor.conyuge)}">`)}
        ${campo('Hijos', `<input name="hijos" maxlength="300" placeholder="ej: 2, de 8 y 12 años" value="${esc(pastor.hijos)}">`)}
        ${campo('Enfermedad o condición de salud (opcional)', `<textarea name="enfermedad" rows="2" maxlength="500">${esc(pastor.enfermedad)}</textarea>`, true)}
      </div><button class="btn pri" onclick="guardarPerfilPastor(this)">Guardar mi perfil de pastor</button></form></div>` : ''}
    ${clave}${instalar}</div>`;
}
async function guardarPerfilPastor(btn){ await conBoton(btn, async () => { await api('guardarPerfilPastor', leerForm('fPa')); toast('Perfil de pastor guardado','ok'); }); }
async function guardarMisDatos(btn){
  await conBoton(btn, async () => { const f = await api('guardarMiPerfil', leerForm('fMi')); S.u.nombre = (f.nombres+' '+f.apellidos).trim(); $('#yoNombre').textContent = S.u.nombre; toast('Datos guardados','ok'); vCuenta(); });
}
async function guardarMiIglesia(btn){
  const id = $('#miIg').value; if (!id) return toast('Elige tu iglesia','err');
  await conBoton(btn, async () => { await api('elegirIglesia', { id }); await ponerAlDia().catch(() => {}); toast('Listo, ya le avisamos a tu iglesia','ok'); ir('cuenta'); });
}

/* =========================================================
   EVENTOS
   ========================================================= */
let EVENTOS = [], EV_PASADOS = false;
const fHora = h => { if (!h) return ''; const [a,b] = h.split(':').map(Number); return ((a%12)||12)+':'+String(b).padStart(2,'0')+(a<12?' a. m.':' p. m.'); };
async function vEventos(){
  if (S.vista !== 'eventos') return;
  titulo('Eventos');
  const edita = puede('GESTIONA','PASTOR');
  if (edita) $('#topAcc').innerHTML = `<button class="btn pri" onclick="formEvento()">+ Evento</button>`;
  cargando();
  try {
    const [evs, f] = await Promise.all([api('eventos', { pasados: EV_PASADOS }), esRol('MIEMBRO') && !puede('DIRECCION') ? api('miFicha') : null]);
    if (S.vista !== 'eventos') return;
    EVENTOS = evs;
    const falta = f && f.iglesiaId ? [!f.fotoEn && 'pon tu foto', faltaCorreo() && 'confirma tu correo'].filter(Boolean) : [];
    $('#vista').innerHTML = `<div class="angosto">
      ${f && !f.iglesiaId && !S.u.pideEquipo ? `<section class="card eq-sig"><div><b>¿Quieres ser parte de la red?</b><p>Elige tu iglesia. Cuando te acepten, serás miembro.</p></div><button class="btn pri" onclick="ir('cuenta')">Elegir mi iglesia</button></section>` : ''}
      ${falta.length ? `<div class="aviso card-cab"><span>Completa tu perfil: ${falta.join(', ').replace(/, ([^,]*)$/, ' y $1')}.</span><button class="btn sm" onclick="ir('cuenta')">Ir a mi perfil</button></div>` : ''}
      ${pideAvisos() ? `<div class="aviso card-cab"><span>Activa los avisos para recibir los eventos y el devocional de cada día.</span><button class="btn sm" onclick="activarAvisos(this)">Activar avisos</button></div>` : ''}
      ${edita ? `<div class="tabs" style="margin-top:0"><a class="${EV_PASADOS?'':'activo'}" onclick="EV_PASADOS=false;vEventos()">Próximos</a><a class="${EV_PASADOS?'activo':''}" onclick="EV_PASADOS=true;vEventos()">Pasados</a></div>` : ''}
      ${evs.length ? evs.map(e => { const [, m, d] = e.fecha.split('-'); const dia = new Date(e.fecha+'T12:00').toLocaleDateString('es',{weekday:'long'});
        return `<article class="card evento"><div class="ev-fecha"><b>${Number(d)}</b><span>${MESES[Number(m)-1]}</span></div>
          <div class="ev-info"><h3>${esc(e.titulo)}${e.publicado?'':' <span class="badge">Borrador</span>'}</h3>
          <div class="mu">${esc(dia[0].toUpperCase()+dia.slice(1))}${e.hora?', '+fHora(e.hora)+(e.horaFin?' a '+fHora(e.horaFin):''):''}${e.lugar?' · '+esc(e.lugar):''}</div>
          ${e.descripcion?`<p>${esc(e.descripcion)}</p>`:''}<span class="badge">${esc(e.iglesiaNombre)}</span>
          <div class="ev-acc">${EV_PASADOS?'':`<button class="btn sm" onclick="calendario('${e.id}')">Agregar al calendario</button>`}${e.editable?`<button class="btn sm" onclick="formEvento('${e.id}')">Editar</button>`:''}</div></div></article>`; }).join('')
      : `<div class="card vacio">${EV_PASADOS ? 'No hay eventos pasados.' : edita ? 'No hay eventos próximos. Crea el primero con “+ Evento”.' : 'No hay eventos próximos. Vuelve pronto.'}</div>`}</div>`;
  } catch(e){ fallaVista(e); }
}
function formEvento(id){
  const e = EVENTOS.find(x => x.id === id) || { fecha:'', publicado:true };
  abrirModal(id ? 'Editar evento' : 'Nuevo evento', `<form id="fEv" onsubmit="return false"><div class="rejilla">
    ${campo('Título *', `<input name="titulo" maxlength="120" value="${esc(e.titulo)}">`, true)}
    ${campo('Fecha *', `<input type="date" name="fecha" value="${esc(e.fecha)}">`)}
    ${campo('Hora', `<input type="time" name="hora" value="${esc((e.hora||'').slice(0,5))}">`)}
    ${campo('Termina (opcional)', `<input type="time" name="horaFin" value="${esc((e.horaFin||'').slice(0,5))}">`)}
    ${campo('Lugar', `<input name="lugar" maxlength="160" value="${esc(e.lugar)}">`)}
    ${puede('GESTIONA') ? campo('Organiza', `<select name="iglesiaId">${opts(iglesiasAct(), e.iglesiaId, 'Toda la red')}</select>`) : ''}
    ${campo('Descripción', `<textarea name="descripcion" rows="4" maxlength="2000">${esc(e.descripcion)}</textarea>`, true)}</div>
    <label class="check"><input type="checkbox" name="publicado" ${e.publicado?'checked':''}> Publicado: lo ven todas las personas de la red</label>
    ${e.avisadoEn ? '<p class="mu">Ya se envió el aviso de este evento.</p>' : `<label class="check"><input type="checkbox" name="avisar" ${id?'':'checked'}> ${puede('GESTIONA') ? 'Avisar a los teléfonos: toda la red, o solo la iglesia que organiza' : 'Avisar a los teléfonos de mi iglesia'}</label>`}
    <div class="modal-pie">${id?`<button class="btn peligro" onclick="borrarEvento('${id}')">Eliminar</button>`:''}<button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="guardarEvento(this,'${id||''}')">Guardar</button></div></form>`);
}
async function guardarEvento(btn, id){ const d = leerForm('fEv'); d.id = id; await conBoton(btn, async () => { const r = await api('guardarEvento', d); cerrarModal(); toast(r.avisados === null ? 'Evento guardado' : 'Evento guardado y avisado a ' + r.avisados + (r.avisados === 1 ? ' persona' : ' personas'),'ok'); vEventos(); }); }
async function borrarEvento(id){ if (!confirm('¿Eliminar este evento? No se puede deshacer.')) return; try { await api('eliminarEvento', { id }); cerrarModal(); toast('Evento eliminado'); vEventos(); } catch(e){ err(e); } }

/* =========================================================
   VISITANTES: todavía no son miembros, hasta que alguien los acepta
   ========================================================= */
// 0414-1234567 → 584141234567 (si no trae código de país se asume Venezuela)
function enlaceWhatsApp(t, texto){
  let n = String(t||'').replace(/[^\d+]/g, '');
  if (n[0] === '+') n = n.slice(1); else if (n.startsWith('00')) n = n.slice(2); else if (n[0] === '0') n = '58' + n.slice(1); else if (n.length === 10) n = '58' + n;
  return n.length >= 10 ? 'https://wa.me/' + n + '?text=' + encodeURIComponent(texto) : '';
}
let VISITAS = [];
const atiendeTodos = () => puede('ADMIN','PASTOR','OBRERO_LOCAL'); // el consolidador solo acepta para acompañar él
async function vVisitantes(){
  if (S.vista !== 'visitantes') return;
  titulo('Visitantes'); cargando();
  try {
    VISITAS = await api('listarVisitantes');
    if (S.vista !== 'visitantes') return;
    const esperan = VISITAS.filter(p => p.iglesiaId), sin = VISITAS.filter(p => !p.iglesiaId);
    $('#vista').innerHTML = `<div class="angosto">${esperan.length ? `<h2 class="gr-tit">Quieren ser parte</h2><p class="mu gr-nota">Eligieron su iglesia. Cuando los aceptas son miembros y pasan a Discípulos.</p>${esperan.map(htmlVisitante).join('')}` : ''}
      ${sin.length ? `<h2 class="gr-tit">Todavía no eligen iglesia</h2><p class="mu gr-nota">Crearon su cuenta. Escríbeles para que la elijan en Mi perfil, o acéptalos tú.</p>${sin.map(htmlVisitante).join('')}` : ''}
      ${VISITAS.length ? '' : '<div class="card vacio">No hay visitantes por aceptar. Aquí aparece quien crea su cuenta y elige su iglesia.</div>'}</div>`;
  } catch(e){ fallaVista(e); }
}
function htmlVisitante(p){
  const wa = enlaceWhatsApp(p.telefono, p.iglesiaId ? `Hola ${p.nombres}, te damos la bienvenida a ${p.iglesiaNombre}.` : `Hola ${p.nombres}, te damos la bienvenida a la Red Global Restauración. Entra a la app y elige tu iglesia en Mi perfil: ${APP_URL}`);
  return `<article class="card visita"><div class="ficha-cab">
      <div class="avatar" data-foto="${p.fotoEn ? esc(p.id) : ''}" data-ver="${esc(p.fotoEn||'')}">${esc(iniciales(p.nombreCompleto))}</div>
      <div style="flex:1;min-width:150px"><h3 style="margin:0">${esc(p.nombreCompleto)}</h3><div class="mu">${[p.iglesiaNombre && esc(p.iglesiaNombre), p.origen === 'interes' ? 'viene de un grupo de interés' : 'se registró el ' + fFecha(new Date(p.creado).toLocaleDateString('sv')), p.cuenta || p.origen === 'interes' ? '' : 'ya no tiene cuenta'].filter(Boolean).join(' · ')}</div></div>
      ${wa ? `<a class="btn sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : esc(p.telefono)}</div>
    <div class="nv-acc" style="margin-top:14px"><button class="btn pri" onclick="formAceptar('${p.id}')">Aceptar</button>
      ${p.iglesiaId && p.origen === 'app' && atiendeTodos() ? `<button class="btn" onclick="formVincular('${p.id}')">Ya tenía ficha</button>` : ''}
      ${p.iglesiaId ? `<button class="btn" onclick="rechazarNuevo('${p.id}')">No es de esta iglesia</button>` : ''}
      ${esRol('ADMIN') ? `<button class="btn peligro" onclick="borrarVisitante('${p.id}')">Borrar</button>` : ''}</div></article>`;
}
function formAceptar(id){
  const p = VISITAS.find(x => x.id === id), admin = esRol('ADMIN'), pri = pilaresAct().find(x => etapasDe(x.id).length);
  abrirModal('Aceptar a ' + p.nombreCompleto, `<form id="fAc" onsubmit="return false"><p style="margin-top:0">Será miembro${p.iglesiaId && !admin ? ' de ' + esc(p.iglesiaNombre) : ''} y pasará a Discípulos.${atiendeTodos() ? '' : ' Tú la acompañarás en sus primeros pasos.'}</p><div class="rejilla">
      ${admin ? campo('Iglesia *', `<select id="acIg" onchange="acompanantes()">${opts(iglesiasAct(), p.iglesiaId || (iglesiasAct().length === 1 ? iglesiasAct()[0].id : ''), 'Elige…')}</select>`) : `<input type="hidden" id="acIg" value="${esc(p.iglesiaId)}">`}
      ${puede('ADMIN','PASTOR') && p.cuenta ? campo('Perfil', `<select id="acPf" onchange="$('#acPasos').classList.toggle('oculto', !!this.value)"><option value="">Miembro</option>${opcionesPerfil('', [], true)}</select>`) : ''}</div>
    <div class="rejilla" id="acPasos">${atiendeTodos() ? campo('Quién la acompañará', '<select id="acLi"><option value="">Cargando…</option></select>') : ''}
      ${campo('Etapa en la que va', `<select id="acEt"><option value="">Todavía ninguna</option>${pri ? etapasDe(pri.id).map(e => `<option value="${esc(e.id)}">${esc(e.nombre)}</option>`).join('') : ''}</select>`)}</div>
    <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="aceptarVisitante(this,'${id}')">Aceptar</button></div></form>`);
  if ($('#acLi')) acompanantes();
}
// Consolidadores, pastor y pilares de la iglesia elegida
async function acompanantes(){
  const s = $('#acLi'), ig = $('#acIg').value;
  if (!ig) return void (s.innerHTML = '<option value="">Elige primero la iglesia</option>');
  try {
    const l = (await api('equipo', { iglesiaId:ig })).filter(x => x.cargos.some(c => ['CONSOLIDADOR','OBRERO_LOCAL','PASTOR'].includes(c)));
    if (!$('#acIg') || $('#acIg').value !== ig) return;
    const gr = (t, x) => x.length ? `<optgroup label="${t}">${x.map(y => `<option value="${esc(y.id)}">${esc(y.nombre)}</option>`).join('')}</optgroup>` : '';
    s.innerHTML = `<option value="">${l.length ? 'Lo decido después' : 'Esta iglesia todavía no tiene consolidadores'}</option>` + gr('Consolidadores', l.filter(x => x.cargos.includes('CONSOLIDADOR'))) + gr('Pastor y pilares', l.filter(x => !x.cargos.includes('CONSOLIDADOR')));
  } catch(e){ err(e); }
}
async function aceptarVisitante(btn, id){
  const p = VISITAS.find(x => x.id === id), pf = $('#acPf') ? $('#acPf').value : '', ig = $('#acIg').value;
  if (!ig) return toast('Elige su iglesia', 'err');
  const d = Object.assign({ id, iglesiaId:ig }, pf ? comoPerfil([pf]) : { liderId: $('#acLi') ? $('#acLi').value : '', etapaId: $('#acEt').value });
  const t = pf ? textoPerfil(pf) : 'miembro';
  await conBoton(btn, async () => {
    try { await api('aceptarVisitante', d); }
    catch(e){ if (/ya aceptó/.test(e.message)) { cerrarModal(); vVisitantes(); } throw e; } // otro del equipo llegó primero
    cerrarModal(); toast(`${p.nombres} ya es ${t[0].toLowerCase() + t.slice(1)}`, 'ok'); refrescarAvisos(); vVisitantes();
  });
}
async function rechazarNuevo(id){
  if (!confirm('¿Esta persona no asiste a esta iglesia? Le pediremos que elija de nuevo.')) return;
  try { await api('rechazarNuevo', { id }); refrescarAvisos(); vVisitantes(); } catch(e){ err(e); }
}
async function borrarVisitante(id){
  const p = VISITAS.find(x => x.id === id);
  if (!confirm(`¿Borrar el registro de ${p.nombreCompleto}? También se borra su cuenta. No se puede deshacer.`)) return;
  try { await api('borrarVisitante', { id, foto:!!p.fotoEn }); toast('Registro borrado'); refrescarAvisos(); vVisitantes(); } catch(e){ err(e); }
}
async function formVincular(id){
  const p = VISITAS.find(x => x.id === id);
  try {
    const l = await api('fichasIglesia', { iglesiaId:p.iglesiaId });
    abrirModal('Unir con una ficha que ya existe', `<p style="margin-top:0">Si ya habías cargado a <b>${esc(p.nombreCompleto)}</b> en Discípulos, elige su ficha. Conservará su avance y no quedará repetida.</p>
      ${campo('Ficha existente', `<select id="vinc">${opts(l, '', l.length ? 'Elige…' : 'No hay fichas en esta iglesia')}</select>`)}
      <div class="modal-pie"><button class="btn" onclick="cerrarModal()">Cancelar</button><button class="btn pri" onclick="vincular(this,'${id}')">Unir</button></div>`);
  } catch(e){ err(e); }
}
async function vincular(btn, id){
  const existenteId = $('#vinc').value; if (!existenteId) return toast('Elige la ficha','err');
  await conBoton(btn, async () => { await api('vincularFicha', { id, existenteId }); cerrarModal(); toast('Ficha unida','ok'); refrescarAvisos(); vVisitantes(); });
}

/* =========================================================
   POR ATENDER: miembros que esperan una decisión
   ========================================================= */
async function vNuevos(){
  if (S.vista !== 'nuevos') return;
  titulo('Por atender'); cargando();
  try {
    const { pases, esperan } = await api('listarNuevos');
    if (S.vista !== 'nuevos') return;
    $('#vista').innerHTML = `<div class="angosto">${esperan.length ? `<h2 class="gr-tit">Esperan su líder de grupo</h2><p class="mu gr-nota">Ya terminaron Mi primer paso.</p>${esperan.map(htmlEspera).join('')}` : ''}
      ${pases.length ? `<h2 class="gr-tit">Pasos por aprobar</h2>${pases.map(s => htmlPase(s, true)).join('')}` : ''}
      ${esperan.length + pases.length ? '' : `<div class="card vacio">Todo al día. Aquí aparecen quienes esperan su líder de grupo${puede('ADMIN','PASTOR') ? ' y los pasos por aprobar' : ''}. Los visitantes están en <a onclick="ir('visitantes')">Visitantes</a>.</div>`}</div>`;
  } catch(e){ fallaVista(e); }
}
function htmlEspera(p){
  const wa = enlaceWhatsApp(p.telefono, `Hola ${p.nombre.split(' ')[0]}, te escribo de ${p.iglesiaNombre}.`);
  return `<article class="card espera" data-id="${esc(p.id)}"><div class="ficha-cab"><div class="avatar" data-foto="${p.fotoEn ? esc(p.id) : ''}" data-ver="${esc(p.fotoEn||'')}">${esc(iniciales(p.nombre))}</div>
      <div style="flex:1;min-width:150px"><h3 style="margin:0"><a onclick="ir('ficha','${p.id}')">${esc(p.nombre)}</a></h3><div class="mu">${esc(p.iglesiaNombre)}${p.desde ? ' · terminó el ' + fFecha(p.desde) : ''}</div></div>
      ${wa ? `<a class="btn sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div>
    ${p.grupos.length ? `<div class="fila-ig" style="margin-top:14px"><select class="eGrupo" aria-label="Líder de grupo de ${esc(p.nombre)}"><option value="">Elige su líder…</option>${p.grupos.map(g => `<option value="${esc(g.id)}">${esc([g.liderNombre, g.nombre, cuando(g)].filter(Boolean).join(' · '))}</option>`).join('')}</select><button class="btn pri" onclick="asignarGrupo(this)">Asignar</button></div>`
      : '<p class="aviso" style="margin:14px 0 0">Esta iglesia todavía no tiene grupos de alcance con líder. <a onclick="ir(\'grupos\')">Crear uno</a></p>'}</article>`;
}
async function asignarGrupo(btn){
  const c = btn.closest('.espera'), grupoId = c.querySelector('.eGrupo').value;
  if (!grupoId) return toast('Elige a su líder de grupo','err');
  await conBoton(btn, async () => { await api('agregarAGrupo', { grupoId, personaId:c.dataset.id }); toast('Asignada. Les avisamos a los dos','ok'); refrescarAvisos(); vNuevos(); });
}

/* =========================================================
   AVISOS
   ========================================================= */
let AVISOS = [], _tAvisos = null, _ultAviso = null, _permisos = null;
// Si lo aceptan, lo cambian de iglesia o le dan un perfil nuevo, el menú cambia solo; si le quitan el acceso, se cierra su sesión
async function revisarPermisos(){
  try {
    const p = await ACC.misPermisos();
    if (!S.u) return;
    if (p === null){ salir(true); return toast('Ya no tienes acceso a la app. Habla con tu pastor o con el administrador', 'err'); }
    if (_permisos === null) _permisos = JSON.stringify(p); else if (_permisos !== JSON.stringify(p)) await ponerAlDia();
  } catch(e){}
}
// Su perfil, su menú y sus iglesias, sin volver a entrar
async function ponerAlDia(){
  const d = await api('sesion');
  if (!S.u || S.u.id !== d.usuario.id) return;
  S.u = d.usuario; S.cfg = d.config; _permisos = JSON.stringify(YO.perm);
  pintarYo(); document.querySelectorAll('#nav a, #navMovil a[data-v]').forEach(a => a.classList.toggle('activo', a.dataset.v === S.vista));
}
async function refrescarAvisos(){
  if (!S.u) return;
  const antes = _ultAviso;
  try { AVISOS = await ACC.notificaciones(); } catch(e){ return; }
  _ultAviso = AVISOS.length ? AVISOS[0].id : 0;
  if (antes !== null && _ultAviso !== antes) olvidar(); // algo cambió: que se vea al abrir
  // Con los avisos del teléfono activos ya sonó el teléfono
  if (antes !== null && AVISOS.some(a => !a.leida && a.id > antes) && !avisosActivos()) timbre();
  const n = AVISOS.filter(a => !a.leida).length, el = $('#campanaN');
  el.textContent = n > 9 ? '9+' : n; el.classList.toggle('oculto', !n);
  $('#campana').setAttribute('aria-label', n ? 'Avisos: ' + n + ' sin leer' : 'Avisos');
}
function iniciarAvisos(){ clearInterval(_tAvisos); AVISOS = []; _ultAviso = null; _permisos = YO && YO.perm ? JSON.stringify(YO.perm) : null; sincronizarPush(); refrescarAvisos().then(abrirDesdeAviso); _tAvisos = setInterval(() => { if (!document.hidden && S.u){ refrescarAvisos(); revisarPermisos(); } }, 60000); }
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.u){ refrescarAvisos(); revisarPermisos(); } });
async function verAvisos(){
  // Abre con lo que ya se sabe y, si al preguntar llegó algo nuevo, lo agrega
  if (_ultAviso === null) await refrescarAvisos(); else {
    const antes = _ultAviso; pintarAvisos(); await refrescarAvisos();
    if (_ultAviso === antes || !$('#modalCuerpo .avs')) return;
  }
  pintarAvisos();
}
function pintarAvisos(){
  abrirModal('Avisos', '<div class="avs">' + (pideAvisos() ? `<button class="btn pri" style="width:100%;margin-bottom:12px" onclick="activarAvisos(this)">Activar avisos con sonido</button>` : '') + (AVISOS.length ? AVISOS.map(a => `<button class="av ${a.leida?'':'nueva'}" onclick="abrirAviso(${Number(a.id)})"><b>${esc(a.titulo)}</b><span>${esc(a.texto)}</span><small>${esc(new Date(a.creado).toLocaleString('es',{dateStyle:'medium',timeStyle:'short'}))}</small></button>`).join('') : '<div class="vacio">No tienes avisos</div>') + '</div>');
  const ids = AVISOS.filter(a => !a.leida).map(a => a.id);
  if (ids.length) ACC.leerNotificaciones({ ids }).then(refrescarAvisos).catch(() => {});
}
function abrirAviso(id){
  const a = AVISOS.find(x => x.id === id); cerrarModal(); if (!a) return;
  if (a.tipo === 'nuevo') ir('visitantes'); else if (['pase','sinlider'].includes(a.tipo)) ir('nuevos'); else if (a.tipo === 'equipo') ir('equipo'); else if (a.tipo === 'avance') ir('ruta');
  // Un perfil nuevo o una respuesta de su iglesia cambian el menú: se vuelve a entrar para verlo
  else if (['cargo','aceptado','iglesia'].includes(a.tipo)) api('sesion').then(d => entrar(d, a.tipo === 'cargo' ? '' : 'cuenta')).catch(err);
  else if (a.tipo === 'paso') { invalidar(); ir('ficha', a.personaId); } else if (a.tipo === 'alerta') { invalidar(); ir('ficha', a.personaId); } else if (a.tipo === 'grupo') ir('grupos'); else if (a.tipo === 'evento') ir('eventos'); else if (a.tipo === 'devocional') ir('devocional'); else if (a.tipo === 'asignado') { invalidar(); ir('ficha', a.personaId); } else ir('cuenta');
}

/* ---------- avisos al teléfono, con la app cerrada ---------- */
const admitePush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const prefPush = v => { try { return v === undefined ? localStorage.getItem('rgr_push') : localStorage.setItem('rgr_push', v); } catch(e){ return null; } };
const avisosActivos = () => admitePush() && Notification.permission === 'granted' && prefPush() !== 'no';
// En iPhone los avisos solo existen con la app instalada, por eso ahí se ofrece igual y se explica
const pideAvisos = () => !avisosActivos() && prefPush() !== 'no' && (admitePush() ? Notification.permission !== 'denied' : esIOS() && !instalada());
const conTiempo = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('Este navegador no respondió. Intenta de nuevo')), ms))]);

async function suscribir(){
  const reg = await conTiempo(navigator.serviceWorker.ready, 10000);
  const clave = await ACC.clavePush();
  const bytes = Uint8Array.from(atob(clave.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
  let s = await reg.pushManager.getSubscription();
  const suya = s && s.options.applicationServerKey && new Uint8Array(s.options.applicationServerKey);
  if (s && (!suya || suya.length !== bytes.length || suya.some((x, i) => x !== bytes[i]))){ await s.unsubscribe(); s = null; }
  if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey:bytes });
  await ACC.guardarPush(s.toJSON());
}
async function sincronizarPush(){ if (avisosActivos()) try { await suscribir(); } catch(e){ console.warn('Avisos:', e.message); } }
async function soltarPush(){
  if (!admitePush()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration(), s = reg && await reg.pushManager.getSubscription();
    if (s){ await conTiempo(ACC.quitarPush({ endpoint:s.endpoint }), 5000).catch(() => {}); await s.unsubscribe(); }
  } catch(e){}
}
async function activarAvisos(btn){
  if (!admitePush()){
    if (esIOS() && !instalada()) return abrirModal('Primero instala la app', '<p style="margin-top:0">En iPhone los avisos solo funcionan con la app instalada:</p><ol class="pasos"><li>Abre esta página en <b>Safari</b>.</li><li>Toca <b>Compartir</b> y elige <b>Agregar a inicio</b>.</li><li>Abre la app desde el ícono nuevo, entra y toca <b>Activar avisos</b>.</li></ol>');
    return toast('Este navegador no admite avisos. Prueba con Chrome', 'err');
  }
  // El permiso se pide de primero: el navegador lo exige justo después del toque
  const permiso = await Notification.requestPermission();
  if (permiso === 'denied') return abrirModal('Los avisos están bloqueados', '<p style="margin-top:0">Los bloqueaste antes en este equipo. Para permitirlos, abre los ajustes de tu teléfono, busca esta app o tu navegador, entra en <b>Notificaciones</b> y actívalas.</p>');
  if (permiso !== 'granted') return;
  await conBoton(btn, async () => { prefPush('si'); try { await suscribir(); } catch(e){ prefPush(''); throw e; } cerrarModal(); toast('Avisos activados en este equipo', 'ok'); ir(S.vista); });
}
async function desactivarAvisos(btn){ await conBoton(btn, async () => { prefPush('no'); await soltarPush(); toast('Avisos desactivados en este equipo'); ir('cuenta'); }); }
function tarjetaAvisos(){
  const si = avisosActivos();
  return `<div class="card card-cab"><div><h3>Avisos en este equipo</h3><span class="mu">${si ? 'Activados. Suenan aunque la app esté cerrada.' : 'Recibe los avisos con sonido, aunque la app esté cerrada.'}</span></div>
    ${si ? '<button class="btn" onclick="desactivarAvisos(this)">Desactivar</button>' : '<button class="btn pri" onclick="activarAvisos(this)">Activar</button>'}</div>`;
}
// Timbre corto para quien tiene la app abierta sin los avisos del teléfono
let _audio = null;
addEventListener('pointerdown', () => { try { _audio = _audio || new (window.AudioContext || window.webkitAudioContext)(); if (_audio.state === 'suspended') _audio.resume(); } catch(e){} }, { passive:true });
function timbre(){
  if (!_audio || _audio.state !== 'running') return;
  [[880, 0], [1318.5, 0.16]].forEach(([f, t]) => {
    const o = _audio.createOscillator(), g = _audio.createGain(), i = _audio.currentTime + t;
    o.frequency.value = f; g.gain.setValueAtTime(0, i); g.gain.linearRampToValueAtTime(0.25, i + 0.01); g.gain.exponentialRampToValueAtTime(0.001, i + 0.5);
    o.connect(g).connect(_audio.destination); o.start(i); o.stop(i + 0.55);
  });
}
// Al tocar el aviso del teléfono se abre justo lo que anuncia
function abrirDesdeAviso(){
  const id = Number(new URLSearchParams(location.search).get('aviso'));
  if (!id || !S.u) return;
  history.replaceState(null, '', location.pathname);
  tocarAviso(id);
}
async function tocarAviso(id){
  if (!S.u) return;
  if (!AVISOS.some(a => a.id === id)) await refrescarAvisos();
  abrirAviso(id);
  ACC.leerNotificaciones({ ids:[id] }).then(refrescarAvisos).catch(() => {});
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => {
  if (e.data && e.data.abrir) tocarAviso(e.data.abrir); else refrescarAvisos();
});

/* =========================================================
   CALENDARIO
   ========================================================= */
// Las horas de los eventos son de Venezuela (UTC-4 todo el año); se guardan en UTC para que
// quien esté en otro país vea la hora equivalente
function fechasEvento(e){
  const compacta = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  if (!e.hora){
    const f = new Date(e.fecha + 'T00:00:00Z'), g = new Date(f.getTime() + 864e5);
    return { dia:true, ini:compacta(f).slice(0, 8), fin:compacta(g).slice(0, 8) };
  }
  const ini = new Date(`${e.fecha}T${e.hora.slice(0, 5)}:00-04:00`);
  let fin = e.horaFin ? new Date(`${e.fecha}T${e.horaFin.slice(0, 5)}:00-04:00`) : new Date(ini.getTime() + 2 * 36e5);
  if (fin <= ini) fin = new Date(fin.getTime() + 864e5); // termina después de medianoche
  return { dia:false, ini:compacta(ini), fin:compacta(fin) };
}
function archivoICS(e){
  const f = fechasEvento(e), t = v => String(v || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1'), v = f.dia ? ';VALUE=DATE:' : ':';
  const alarma = m => ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + t(e.titulo), 'TRIGGER:-' + m, 'END:VALARM'];
  // La norma pide líneas de máximo 75 bytes
  const doblar = l => { let r = '', n = 0; for (const c of l){ const b = new TextEncoder().encode(c).length; if (n + b > 73){ r += '\r\n '; n = 1; } r += c; n += b; } return r; };
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Red Global Restauracion//Eventos//ES', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    'UID:' + e.id + '@rgr', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''),
    'DTSTART' + v + f.ini, 'DTEND' + v + f.fin, 'SUMMARY:' + t(e.titulo), 'LOCATION:' + t(e.lugar), 'DESCRIPTION:' + t(e.descripcion),
    ...alarma('P1D'), ...(f.dia ? [] : alarma('PT2H')), 'END:VEVENT', 'END:VCALENDAR', ''].map(doblar).join('\r\n');
}
function calendario(id){
  const e = EVENTOS.find(x => x.id === id), f = fechasEvento(e);
  const g = 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action:'TEMPLATE', text:e.titulo, dates:f.ini + '/' + f.fin, details:e.descripcion || '', location:e.lugar || '' });
  const google = `<a class="btn ${esIOS()?'':'pri'}" href="${esc(g)}" target="_blank" rel="noopener">Google Calendar</a>`;
  const otro = `<button class="btn ${esIOS()?'pri':''}" onclick="bajarICS('${id}')">${esIOS() ? 'Calendario del iPhone' : 'Otro calendario (Outlook, Samsung, Apple)'}</button>`;
  abrirModal('Agregar al calendario', `<p style="margin-top:0"><b>${esc(e.titulo)}</b></p><div class="cal-op">${esIOS() ? otro + google : google + otro}</div>`);
}
function bajarICS(id){
  const e = EVENTOS.find(x => x.id === id), a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([archivoICS(e)], { type:'text/calendar;charset=utf-8' }));
  a.download = (e.titulo.normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/ +/g, '-') || 'evento') + '.ics';
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  cerrarModal(); toast('Abre el archivo descargado para guardarlo en tu calendario');
}

/* ---------- arranque ---------- */
mostrarInstalar();
(async () => {
  const u = leerActividad();
  if (u && Date.now() - u >= INACTIVO_MS) await api('logout').catch(() => {});
  iniciar();
})();
