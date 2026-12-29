/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.6.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.6.0/firebase-messaging-compat.js');

const firebaseConfig = {
  apiKey: 'AIzaSyCEF8AN0mCbyL5mMwHvtuxAX3Axz-IjzB0',
  authDomain: 'portal-al-hikam.firebaseapp.com',
  projectId: 'portal-al-hikam',
  storageBucket: 'portal-al-hikam.firebasestorage.app',
  messagingSenderId: '736239612107',
  appId: '1:736239612107:web:43d9c14b06e12f14c92b4e',
};

firebase.initializeApp(firebaseConfig);

const messaging = firebase.messaging();
const PORTAL_TARGET_URL = 'https://portal-al-hikam.vercel.app/';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

messaging.onBackgroundMessage((payload) => {
  // Hindari double-render bila browser/FCM sudah menampilkan field notification secara otomatis.
  if (payload && payload.notification) {
    return undefined;
  }

  const data = (payload && payload.data) || {};

  const title = data.title || 'Portal Al-Hikam Kemayoran';
  const body =
    data.body ||
    'Ada pemberitahuan terbaru dari Pondok Pesantren Al-Hikam Kemayoran.';
  const targetUrl =
    (payload && payload.fcmOptions && payload.fcmOptions.link) ||
    data.url ||
    PORTAL_TARGET_URL;
  const deterministicTag =
    data.tag ||
    (data.kodeIzin
      ? `alhikam-izin-${data.kodeIzin}-${data.event || 'update'}`
      : 'alhikam-fcm-notification');

  const options = {
    body,
    icon: '/logo.png',
    badge: '/logo.png',
    vibrate: [200, 100, 200],
    tag: deterministicTag,
    renotify: false,
    data: Object.assign({}, data, {
      url: targetUrl,
      tag: deterministicTag,
    }),
  };

  return self.registration.showNotification(title, options);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl =
    (event.notification &&
      event.notification.data &&
      event.notification.data.url) ||
    PORTAL_TARGET_URL;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (
            client.url &&
            (client.url.startsWith(self.location.origin) ||
              client.url.startsWith(PORTAL_TARGET_URL))
          ) {
            if ('focus' in client) {
              return client.focus();
            }
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
