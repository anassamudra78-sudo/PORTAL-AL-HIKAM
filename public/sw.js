const SW_CACHE_VERSION = '2026-12-09-v4';
const SW_BUILD_VERSION = '__SW_BUILD_VERSION__';
const CACHE_NAME = `alhikam-shell-${SW_CACHE_VERSION}-${SW_BUILD_VERSION}`;
const APP_SHELL_URLS = [
  './',
  './index.html',
  './manifest.json',
  './logo-alhikam.png',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './pwa-maskable-192x192.png',
  './pwa-maskable-512x512.png',
  './apple-touch-icon.png',
];

function isBypassRequest(url) {
  // Jangan pernah cache panggilan API backend, Supabase, atau skema non-HTTP(S)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return true;
  }
  if (url.pathname.startsWith('/api/')) {
    return true;
  }
  if (url.hostname.includes('supabase.co') || url.hostname.includes('supabase.in')) {
    return true;
  }
  // Jangan ganggu modul dev server Vite
  if (
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/node_modules/') ||
    (url.pathname.startsWith('/src/') && url.pathname.endsWith('.css')) ||
    /\.(?:ts|tsx|jsx)(?:$|\?)/i.test(url.pathname)
  ) {
    return true;
  }
  return false;
}

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        APP_SHELL_URLS.map((asset) =>
          cache.add(new Request(asset, { cache: 'no-store' }))
        )
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (isBypassRequest(url) || url.origin !== self.location.origin) {
    return;
  }

  // Jangan pernah cache file Service Worker itu sendiri maupun Service Worker FCM
  if (
    url.pathname === '/sw.js' ||
    url.pathname.endsWith('/sw.js') ||
    url.pathname === '/firebase-messaging-sw.js' ||
    url.pathname.endsWith('/firebase-messaging-sw.js')
  ) {
    return;
  }

  // Navigasi halaman & dokumen HTML: Network-First murni (anti-cache HTTP) dengan fallback offline
  const acceptHeader = request.headers.get('accept') || '';
  const isHtmlRequest =
    request.mode === 'navigate' ||
    acceptHeader.includes('text/html') ||
    url.pathname === '/' ||
    url.pathname.endsWith('.html');

  if (isHtmlRequest) {
    event.respondWith(
      fetch(url.href, { cache: 'no-store', credentials: 'same-origin' })
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return response;
        })
        .catch(() =>
          caches.match('./index.html').then((cached) => cached || caches.match('./'))
        )
    );
    return;
  }

  // Bundel aplikasi (JS, CSS, JSON) & aset statis lokal: Network-First dengan fallback cache
  const isStaticAsset =
    url.pathname.startsWith('/assets/') ||
    /\.(?:js|mjs|css|png|jpg|jpeg|svg|webp|ico|woff2?|json)$/i.test(url.pathname);

  if (!isStaticAsset) {
    return;
  }

  event.respondWith(
    fetch(request, { cache: 'no-store' })
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});
