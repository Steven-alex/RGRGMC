/* Red Global Restauración — carnet en 3D: gira solo, se detiene de frente al tocarlo y se puede girar con el dedo */

// Reverso: los pilares de la ruta, con el de la persona encendido
function reversoCarnet(f){
  // Administrador, obispo y coordinadores ya completaron la ruta
  const ps = pilaresAct(), toda = puede('ADMIN','DIRECCION'), va = toda ? ps.length : ps.findIndex(p => p.nombre === f.pilar);
  return `<article class="carnet cn-rev"><img class="cn-sello" src="logo.png" alt="">
    <h3>Ruta de Discipulado</h3>
    <ol>${ps.map((p, i) => `<li class="${i < va ? 'ya' : i === va ? 'va' : ''}">${esc(p.nombre)}${i === va && f.etapa ? `<small>${esc(f.etapa)}</small>` : ''}</li>`).join('')}</ol>
    <p>${esc(f.codigo)}</p></article>`;
}
const carnet3D = f => `<div class="c3" id="c3" tabindex="0" role="button" aria-label="Carnet en 3D" aria-describedby="c3Ayuda"><div class="c3-cuerpo">${[0,1,2,3,4,5].map(i => `<i class="c3-canto" style="transform:translateZ(${i - 2.5}px)"></i>`).join('')}
    <div class="c3-cara c3-frente">${htmlCarnet(f)}<i class="c3-luz"></i></div><div class="c3-cara c3-atras">${reversoCarnet(f)}<i class="c3-luz"></i></div></div><i class="c3-piso"></i></div>
  <button class="btn pri" id="c3Voltear">Dar vuelta</button><p class="mu" id="c3Ayuda"></p>`;

function animarCarnet(){
  const INCLINACION = -8, VELOCIDAD = 40, FLOTE = 8, FLOTE_SEG = 4, VUELTA_SEG = .9;
  const caja = $('#c3'), cuerpo = caja.firstElementChild, piso = $('#c3 .c3-piso');
  let enMarcha = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let giro = 0, vel = 0, inc = enMarcha ? INCLINACION : 0, fase = 0, vuelta = null, agarre = null, cuadro = 0, antes = 0;

  function pintar(){
    const alto = Math.sin(fase) * FLOTE, rad = giro * Math.PI / 180, s = Math.sin(rad) * (Math.cos(rad) >= 0 ? 1 : -1);
    cuerpo.style.transform = `translateY(${alto.toFixed(2)}px) rotateX(${inc.toFixed(2)}deg) rotateY(${giro.toFixed(2)}deg)`;
    caja.style.setProperty('--lx', (50 + s * 90).toFixed(1) + '%');
    caja.style.setProperty('--ly', (50 - inc * 2.5).toFixed(1) + '%');
    caja.style.setProperty('--lf', Math.min(1, .25 + Math.abs(s) * 1.6).toFixed(2));
    piso.style.transform = `scaleX(${(Math.max(.12, Math.abs(Math.cos(rad))) * (1 + alto / 80)).toFixed(3)})`;
  }
  function paso(t){
    cuadro = 0; if (!caja.isConnected) return;   // salió de la pantalla: no gasta batería
    const dt = Math.min(.04, Math.max(0, (t - antes) / 1000)); antes = t;
    if (vuelta){                                 // media vuelta exacta, o llegada de frente
      vuelta.t = Math.min(1, vuelta.t + dt / VUELTA_SEG);
      const k = vuelta.t, e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      giro = vuelta.de + (vuelta.a - vuelta.de) * e;
      if (vuelta.frente) inc = vuelta.inc * (1 - e);
      if (k === 1){ giro = vuelta.a; vuelta = null; vel = 0; }
    } else if (!agarre || !agarre.movio){        // la inercia se frena hasta el giro automático
      vel += ((enMarcha ? VELOCIDAD : 0) - vel) * (1 - Math.exp(-dt * 1.6));
      if (!enMarcha && Math.abs(vel) < .5) vel = 0;
      giro += vel * dt;
    }
    if (enMarcha){
      fase = (fase + dt * 2 * Math.PI / FLOTE_SEG) % (2 * Math.PI);
      if (!agarre && !vuelta) inc += (INCLINACION - inc) * (1 - Math.exp(-dt * 1.6));
    }
    pintar();
    const sigue = enMarcha || vuelta || (!agarre && vel);
    caja.classList.toggle('c3-quieto', !sigue);  // quieto se dibuja nítido para el lector
    if (sigue) mover();
  }
  function mover(){ if (!cuadro) cuadro = requestAnimationFrame(t => { if (t - antes > 100) antes = t - 16; paso(t); }); }

  function marcha(si){ enMarcha = si; $('#c3Ayuda').textContent = si ? 'Toca el carnet para detenerlo de frente.' : 'Toca el carnet para que gire.'; mover(); }
  function alternar(){
    vuelta = enMarcha ? { de:giro, a:Math.ceil((giro - 1) / 360) * 360, t:0, frente:true, inc } : null;
    vel = 0; marcha(!enMarcha);
  }
  $('#c3Voltear').onclick = () => { vuelta = { de:giro, a:(vuelta ? vuelta.a : giro) + 180, t:0, frente:!!vuelta && vuelta.frente, inc }; mover(); };
  caja.onkeydown = e => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); alternar(); } };

  caja.onpointerdown = e => { if (agarre || e.button) return; agarre = { id:e.pointerId, x:e.clientX, y:e.clientY, x0:e.clientX, y0:e.clientY, movio:false, huella:[] }; };
  caja.onpointermove = e => {
    if (!agarre || e.pointerId !== agarre.id) return;
    if (!agarre.movio){                          // un toque no cuenta como arrastre
      const dx = Math.abs(e.clientX - agarre.x0), dy = Math.abs(e.clientY - agarre.y0);
      if (Math.hypot(dx, dy) < 6) return;
      if (e.pointerType !== 'mouse' && dy > dx) return void (agarre = null);  // está bajando la página
      agarre.movio = true; vuelta = null; vel = 0; caja.setPointerCapture(e.pointerId);
    }
    giro += (e.clientX - agarre.x) * .6; inc = Math.max(-60, Math.min(60, inc - (e.clientY - agarre.y) * .35));
    agarre.x = e.clientX; agarre.y = e.clientY; agarre.huella.push({ t:e.timeStamp, giro }); mover();
  };
  const soltar = e => {
    if (!agarre || e.pointerId !== agarre.id) return;
    const a = agarre, h = a.huella.filter(p => e.timeStamp - p.t < 100); agarre = null;
    if (!a.movio && e.type === 'pointerup') return alternar();
    if (h.length > 1) vel = Math.max(-1080, Math.min(1080, (h[h.length - 1].giro - h[0].giro) / Math.max(16, e.timeStamp - h[0].t) * 1000));
    mover();
  };
  caja.onpointerup = soltar; caja.onpointercancel = soltar;
  caja.onpointerleave = e => { if (agarre && !agarre.movio && e.pointerId === agarre.id) agarre = null; };
  pintar(); marcha(enMarcha);
}
