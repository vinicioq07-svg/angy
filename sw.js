// ============================================================
//  ANGY — SERVICE WORKER
//  Guarda la app en el celular para que abra sin internet.
//  Los datos (Supabase) NUNCA se guardan aquí: de eso se encarga app.js.
//  Al publicar cambios grandes, sube el número de VERSION.
// ============================================================
const VERSION = 'angy-v39';
const ARCHIVOS_APP = [
  '/',
  '/index.html',
  '/app.js',
  '/estilos.css',
  '/logo.png',
  '/logo-angy.png',
  '/logo-cuerpo.png',
  '/logo-cabeza.png',
  '/tema.css',
  '/manifest.json',
  '/icon-192.png',
  '/favicon.ico',
  '/favicon-32.png',
  '/icon-512.png'
];
const LIBRERIAS = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
  'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.js'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(ARCHIVOS_APP);
    // Las librerías externas se guardan una por una (si una falla, no detiene la instalación)
    await Promise.all(LIBRERIAS.map(url =>
      fetch(url, { mode: 'no-cors' }).then(r => cache.put(url, r)).catch(() => {})
    ));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const nombres = await caches.keys();
    await Promise.all(nombres.filter(n => n !== VERSION).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Base de datos y autenticación: siempre en vivo
  if (url.hostname.endsWith('supabase.co') || url.hostname.endsWith('supabase.in')) return;

  // Archivos de la app: primero internet (para recibir actualizaciones), si no hay, la copia guardada
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(VERSION);
      try {
        const resp = await fetch(req);
        if (resp && resp.ok) cache.put(req, resp.clone());
        return resp;
      } catch (e) {
        const guardado = await cache.match(req, { ignoreSearch: true });
        if (guardado) return guardado;
        if (req.mode === 'navigate') return cache.match('/index.html');
        throw e;
      }
    })());
    return;
  }

  // Librerías y fuentes externas: la copia guardada primero (cambian muy poco)
  if (/cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.(googleapis|gstatic)\.com/.test(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const guardado = await cache.match(req);
      const red = fetch(req).then(resp => { cache.put(req, resp.clone()); return resp; }).catch(() => null);
      return guardado || (await red) || Response.error();
    })());
  }
});

// ============================================================
//  NOTIFICACIONES (llegan aunque la app esté cerrada)
// ============================================================
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; }
  catch (e) { d = { titulo: 'Angy', cuerpo: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(d.titulo || 'Angy', {
    body: d.cuerpo || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: d.url || '/' }
  }));
});

// Al tocar la notificación se abre (o se enfoca) la app
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const v of ventanas) {
      if ('focus' in v) return v.focus();
    }
    return self.clients.openWindow(url);
  })());
});
