// Service worker: la app se abre desde la copia guardada en el teléfono (sin internet y sin gastar visitas a Vercel).
// No hay revisiones periódicas: la versión llega con los datos del torneo (Ajustes → "Actualizar la app en todos los
// teléfonos") y la app registra sw.js?v=<versión>. Con una versión nueva, el teléfono descarga la app una sola vez.
const CACHE = 'torneo-app-' + (new URL(self.location.href).searchParams.get('v') || '0');
const ASSETS = [
  'index.html', 'styles.css', 'brand.js', 'crest.js', 'rules.js', 'app.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/logo-escudo.png', 'icons/logo-escudo-512.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' evita copiar una versión vieja guardada por el navegador
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Primero la copia guardada; si no está, la red (y se guarda). Los datos del torneo (/api/) siempre van a la red.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Cualquier página de la app (/, /admin, /capitan?i=…) es index.html
  const key = e.request.mode === 'navigate' ? 'index.html' : e.request;
  e.respondWith(
    caches.match(key, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok && e.request.mode !== 'navigate') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match('index.html')))
  );
});
