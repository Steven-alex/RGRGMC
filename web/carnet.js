/* Red Global Restauración — movimiento 3D del carnet: gira al entrar, sigue el dedo o el teléfono y se voltea al tocarlo */

// Reverso: los pilares de la ruta, con el de la persona encendido
function reversoCarnet(f){
  const ps = pilaresAct(), va = ps.findIndex(p => p.nombre === f.pilar);
  return `<article class="carnet cn-rev"><img class="cn-sello" src="logo.png" alt="">
    <h3>Ruta de Discipulado</h3>
    <ol>${ps.map((p, i) => `<li class="${i < va ? 'ya' : i === va ? 'va' : ''}">${esc(p.nombre)}${i === va && f.etapa ? `<small>${esc(f.etapa)}</small>` : ''}</li>`).join('')}</ol>
    <p>${esc(f.codigo)}</p></article>`;
}
const carnet3D = f => `<div class="c3" id="c3"><div class="c3-cuerpo">${[0,1,2,3,4,5].map(i => `<i class="c3-canto" style="transform:translateZ(${i - 2.5}px)"></i>`).join('')}
    <div class="c3-cara c3-frente">${htmlCarnet(f)}<i class="c3-luz"></i></div><div class="c3-cara c3-atras">${reversoCarnet(f)}<i class="c3-luz"></i></div></div><i class="c3-piso"></i></div>
  <button class="btn" id="c3Voltear">Voltear carnet</button>`;

function animarCarnet(){
  const caja = $('#c3'), cuerpo = caja.firstElementChild, [frente, atras] = cuerpo.querySelectorAll('.c3-cara');
  const quieto = matchMedia('(prefers-reduced-motion:reduce)').matches;
  let meta = 0, giro = quieto ? 0 : -330, vel = 0, inc = 0, lado = 0, incM = 0, ladoM = 0, arrastre = null, cuadro = 0, antes = 0, base = null;

  function pintar(){
    const y = giro + lado, deFrente = Math.cos(y * Math.PI / 180) >= 0;
    cuerpo.style.transform = `rotateX(${inc.toFixed(2)}deg) rotateY(${y.toFixed(2)}deg)`;
    frente.style.visibility = deFrente ? '' : 'hidden'; atras.style.visibility = deFrente ? 'hidden' : '';
    const s = Math.sin(y * Math.PI / 180) * (deFrente ? 1 : -1);
    caja.style.setProperty('--lx', (50 + s * 90).toFixed(1) + '%');
    caja.style.setProperty('--ly', (50 - inc * 2.5).toFixed(1) + '%');
    caja.style.setProperty('--lf', Math.min(1, .25 + Math.abs(s) * 1.6 + Math.abs(inc) / 25).toFixed(2));
    caja.style.setProperty('--an', Math.max(.12, Math.abs(Math.cos(y * Math.PI / 180))).toFixed(2));
  }
  // Resorte: se mueve mientras haga falta y luego descansa, para no gastar batería
  function paso(t){
    cuadro = 0; if (!caja.isConnected) return soltarSensor();
    const dt = Math.min(.032, (t - antes) / 1000 || .016); antes = t;
    if (!arrastre){ vel += ((meta - giro) * 42 - vel * 8.5) * dt; giro += vel * dt; }
    const k = 1 - Math.exp(-dt * 10); inc += (incM - inc) * k; lado += (ladoM - lado) * k;
    const fin = !arrastre && Math.abs(meta - giro) < .05 && Math.abs(vel) < .1 && Math.abs(incM - inc) < .05 && Math.abs(ladoM - lado) < .05;
    if (fin){ giro = meta; vel = 0; }
    pintar(); caja.classList.toggle('c3-quieto', fin); if (!fin) mover();
  }
  function mover(){ if (quieto){ giro = meta; return pintar(); } if (!cuadro){ cuadro = requestAnimationFrame(paso); } }
  const voltear = () => { meta += 180; mover(); };
  $('#c3Voltear').onclick = voltear;

  caja.onpointerdown = e => { if (e.button) return; arrastre = { x:e.clientX, y:e.clientY, giro, ux:e.clientX, t:e.timeStamp, movio:false }; };
  caja.onpointermove = e => {
    if (quieto) return;
    if (arrastre){
      const dx = e.clientX - arrastre.x;
      if (!arrastre.movio && Math.abs(dx) > 6){ arrastre.movio = true; caja.setPointerCapture(e.pointerId); }
      if (arrastre.movio){ const n = arrastre.giro + dx * .7, dt = Math.max(1, e.timeStamp - arrastre.t); vel = Math.max(-900, Math.min(900, (n - giro) / dt * 1000)); giro = n; arrastre.t = e.timeStamp; incM = Math.max(-14, Math.min(14, (arrastre.y - e.clientY) * .15)); }
    } else if (e.pointerType === 'mouse'){
      const r = caja.getBoundingClientRect(); ladoM = ((e.clientX - r.left) / r.width - .5) * 26; incM = (.5 - (e.clientY - r.top) / r.height) * 18;
    }
    mover();
  };
  const soltar = e => {
    if (!arrastre) return; const a = arrastre; arrastre = null; incM = 0;
    if (a.movio) meta = Math.round((giro + vel * .15) / 180) * 180; else if (e.type === 'pointerup') return voltear();
    mover();
  };
  caja.onpointerup = soltar; caja.onpointercancel = soltar;
  caja.onpointerleave = e => { if (e.pointerType === 'mouse' && !arrastre){ ladoM = incM = 0; mover(); } };

  // Teléfonos con sensor de movimiento: el carnet se inclina junto con la mano
  function sensor(e){
    if (!caja.isConnected) return soltarSensor();
    if (e.beta === null || e.gamma === null || arrastre) return;
    if (!base) base = { b:e.beta, g:e.gamma };
    base.b += (e.beta - base.b) * .01; base.g += (e.gamma - base.g) * .01;
    const l = Math.max(-16, Math.min(16, (e.gamma - base.g) * .7)), i = Math.max(-12, Math.min(12, (base.b - e.beta) * .5));
    if (Math.abs(l - ladoM) + Math.abs(i - incM) > .3){ ladoM = l; incM = i; mover(); }
  }
  function soltarSensor(){ removeEventListener('deviceorientation', sensor); }
  if (!quieto && matchMedia('(pointer:coarse)').matches) addEventListener('deviceorientation', sensor);
  pintar(); mover();
}
