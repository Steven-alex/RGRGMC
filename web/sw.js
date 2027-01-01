/* Permite instalar la app y abrirla con mala señal. La página se busca siempre en su versión nueva.
   Solo guarda los archivos de la app: nunca datos de personas. */
const CACHE = 'rgr-3';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
// Guarda un archivo y borra sus versiones anteriores
async function guardar(r, url){
  const c = await caches.open(CACHE), base = url.split('?')[0];
  await Promise.all((await c.keys()).filter(k => k.url !== url && k.url.split('?')[0] === base).map(k => c.delete(k)));
  await c.put(url, r);
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  // Solo lo que pide la página al abrirse; lo que la app consulta después (datos, códigos) no pasa por aquí
  if (e.request.method !== 'GET' || u.origin !== location.origin || !e.request.destination) return;
  const pagina = e.request.destination === 'document', url = pagina ? u.origin + u.pathname : u.href;
  const guardado = async op => (await caches.open(CACHE)).match(url, op);
  const red = () => {
    const p = pagina ? fetch(u.href, { cache:'no-cache' }) : fetch(e.request);
    e.waitUntil(p.then(r => r.ok && guardar(r.clone(), url)).catch(() => {}));
    return p;
  };
  if (pagina) {
    // Con muy mala señal se abre lo guardado en lugar de dejar esperando
    const r = red(), tarde = new Promise(ok => setTimeout(ok, 3000)).then(() => guardado()).then(x => x || r);
    return e.respondWith(Promise.race([r, tarde]).catch(async () => (await guardado()) || Response.error()));
  }
  // Lo demás sale de lo guardado, sin esperar, y se pone al día para la próxima vez. Lo de lib/ nunca cambia
  e.respondWith(guardado().then(x => {
    if (!x) return red().catch(async () => (await guardado({ ignoreSearch:true })) || Response.error());
    if (!u.pathname.includes('/lib/')) red().catch(() => {});
    return x;
  }));
});

/* ---------- avisos con la app cerrada ---------- */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch(x){}
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.titulo || 'Red Global Restauración', {
      body: d.texto || 'Tienes un aviso nuevo', icon: 'icono-192.png', badge: 'insignia-96.png', lang: 'es',
      tag: 'rgr-' + (d.id || 'aviso'), renotify: true, silent: false, vibrate: [200, 100, 200], data: { id: d.id }
    }),
    self.clients.matchAll({ type:'window' }).then(v => v.forEach(c => c.postMessage({ nuevo:true })))
  ]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const id = e.notification.data && e.notification.data.id;
  e.waitUntil(self.clients.matchAll({ type:'window' }).then(async v => {
    if (v[0]){ await v[0].focus(); return v[0].postMessage({ abrir:id }); }
    return self.clients.openWindow('./' + (id ? '?aviso=' + id : ''));
  }));
});
