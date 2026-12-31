/* Permite instalar la app y abrirla con mala señal. Siempre intenta primero la versión nueva.
   Solo guarda los archivos de la app: nunca datos de personas. */
const CACHE = 'rgr-2';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  // Solo lo que pide la página al abrirse; lo que la app consulta después (datos, códigos) no pasa por aquí
  if (e.request.method !== 'GET' || u.origin !== location.origin || !e.request.destination) return;
  const clave = u.origin + u.pathname; // sin lo que va después de ?, que solo dice la versión o el aviso que se tocó
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok){ const c = r.clone(); e.waitUntil(caches.open(CACHE).then(x => x.put(clave, c))); }
    return r;
  }).catch(async () => (await caches.match(clave)) || Response.error()));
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
