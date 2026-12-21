// Service worker do app Músicas (escopo /musica/). O build.mjs preenche a versão e a lista de arquivos e grava em public/musica/sw.js.
// Guarda só o app (html/js/css/ícones) pra ele abrir offline. As músicas ficam no IndexedDB (src/musica.js), não aqui,
// e a API (/musica/api/...) passa direto pela rede.
const V = "mxxq87at";
const FILES = ["/musica/","/musica/app.js?v=mxxq87at","/musica/app.css?v=mxxq87at","/musica/manifest.webmanifest","/musica/icon-180.png?v=mxxq87at","/musica/icon-192.png?v=mxxq87at","/musica/icon-192.png?v=2","/musica/icon-512.png?v=2"];
const CACHE = 'rzm-' + V;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('rzm-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/musica/') || u.pathname.startsWith('/musica/api/')) return;
  // a página: rede primeiro (pra pegar versão nova), com 4 s de limite; sem rede, a do cache
  if (e.request.mode === 'navigate') {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const net = fetch(e.request).then((r) => { if (r.ok) c.put('/musica/', r.clone()); return r; });
      const late = new Promise((ok) => setTimeout(ok, 4000));
      try { const r = await Promise.race([net, late]); if (r) return r; } catch {}
      return (await c.match('/musica/')) || net;
    })());
    return;
  }
  // o resto (com ?v=): cache primeiro
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});
