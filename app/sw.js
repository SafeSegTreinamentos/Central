// App SafeSeg — Service Worker
// Guarda o app no aparelho para abrir sem internet.
// Os DADOS ficam no cache do Firestore (IndexedDB), não aqui.
// Ao publicar uma versão nova, troque o número abaixo.
const VERSAO = 'safeseg-app-v1.1.0';
const ARQUIVOS = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './firebase-sdk.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-64.png',
  '../assets/img/logo-safeseg.webp',
  '../assets/fonts/bebas-neue-latin-400-normal.woff2',
  '../assets/fonts/inter-latin-400-normal.woff2',
  '../assets/fonts/inter-latin-500-normal.woff2',
  '../assets/fonts/inter-latin-600-normal.woff2',
  '../assets/fonts/inter-latin-700-normal.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSAO)
      .then((cache) => cache.addAll(ARQUIVOS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n.startsWith('safeseg-app-') && n !== VERSAO).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Firebase (login e dados) passa direto: o próprio Firestore cuida do offline
  if (url.origin !== self.location.origin) return;

  // Abrir o app (qualquer endereço dentro de /app/) → sempre a tela guardada
  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html', { ignoreSearch: true }).then((c) => c || fetch(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((c) => c || fetch(req))
  );
});
