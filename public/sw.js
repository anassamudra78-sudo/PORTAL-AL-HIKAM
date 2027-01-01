const CACHE_NAME = 'alhikam-pwa-v15-__SW_BUILD_VERSION__';
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/logo-alhikam.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-192x192.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
];

function isSupabaseOrExternalBypassRaw(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return true;
  }
  return (
    rawUrl.includes('supabase.co') ||
    rawUrl.includes('supabase.in') ||
    rawUrl.includes('/rest/v1/') ||
    rawUrl.includes('/realtime/v1/') ||
    rawUrl.includes('/storage/v1/') ||
    rawUrl.includes('/auth/v1/') ||
    rawUrl.includes('firebase') ||
    rawUrl.includes('googleapis.com') ||
    rawUrl.includes('workers.dev') ||
    rawUrl.includes('alhikam-d1-proxy')
  );
}

function isBypassRequest(url) {
  // Jangan pernah cache panggilan API backend, Supabase, atau skema non-HTTP(S)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return true;
  }
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/rest/v1/') ||
    url.pathname.startsWith('/realtime/v1/') ||
    url.pathname.startsWith('/storage/v1/') ||
    url.pathname.startsWith('/auth/v1/')
  ) {
    return true;
  }
  if (
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('supabase.in') ||
    url.hostname.includes('firebase') ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.endsWith('.workers.dev') ||
    url.hostname.includes('alhikam-d1-proxy')
  ) {
    return true;
  }
  // Jangan ganggu modul dev server Vite
  if (
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.includes('.hot-update') ||
    url.searchParams.has('v') ||
    url.searchParams.has('t') ||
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
  const rawUrl = request && typeof request.url === 'string' ? request.url : '';
  if (isSupabaseOrExternalBypassRaw(rawUrl)) {
    return;
  }
  if (request.method !== 'GET') {
    return;
  }

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return;
  }
  if (isBypassRequest(url) || url.origin !== self.location.origin) {
    return;
  }

  // Jangan pernah cache file Service Worker maupun manifest agar perubahan orientasi/PWA langsung terbaca
  if (
    url.pathname === '/sw.js' ||
    url.pathname.endsWith('/sw.js') ||
    url.pathname === '/firebase-messaging-sw.js' ||
    url.pathname.endsWith('/firebase-messaging-sw.js') ||
    url.pathname === '/manifest.json' ||
    url.pathname.endsWith('/manifest.json')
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
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() =>
          caches
            .match('/index.html')
            .then((cached) => cached || caches.match('/'))
            .then(
              (cached) =>
                cached ||
                new Response(
                  '<!doctype html><html lang="id"><meta charset="utf-8"><body style="font-family:sans-serif;padding:24px;text-align:center;background:#F3F6F4;color:#0B3D2E"><h2>Koneksi sementara terputus</h2><p>Silakan muat ulang halaman untuk mencoba kembali.</p><button onclick="location.reload()" style="padding:10px 16px;border-radius:10px;border:none;background:#0B3D2E;color:#fff;font-weight:600;cursor:pointer">Muat Ulang</button></body></html>',
                  {
                    status: 503,
                    headers: { 'Content-Type': 'text/html; charset=utf-8' },
                  }
                )
            )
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
      .catch(() =>
        caches
          .match(request)
          .then((cached) => cached || new Response('', { status: 503, statusText: 'Offline' }))
      )
  );
});
