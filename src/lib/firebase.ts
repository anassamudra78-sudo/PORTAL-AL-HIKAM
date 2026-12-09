import type { FirebaseApp } from 'firebase/app';
import type { MessagePayload, Messaging } from 'firebase/messaging';

export const firebaseConfig = {
  apiKey: 'AIzaSyCEF8AN0mCbyL5mMWhvtuxAX3Axz-IjzB0',
  authDomain: 'portal-al-hikam.firebaseapp.com',
  projectId: 'portal-al-hikam',
  storageBucket: 'portal-al-hikam.firebasestorage.app',
  messagingSenderId: '736239612107',
  appId: '1:736239612107:web:43d9c14b06e12f14c92b4e',
};

export const FCM_VAPID_KEY =
  'BJ_RHXy6bo55v7TTEAb4kj2Dmb7XaXri_q9jUYL8U9Ngb8duSFzc6Fp5dYvUsH5GtAtUXqPh53if86METU4oXbs';

let appInstancePromise: Promise<FirebaseApp> | null = null;
let messagingInstancePromise: Promise<Messaging | null> | null = null;

async function getFirebaseAppLazy(): Promise<FirebaseApp> {
  if (!appInstancePromise) {
    appInstancePromise = (async () => {
      const { getApp, getApps, initializeApp } = await import('firebase/app');
      return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    })();
  }
  return appInstancePromise;
}

let lastMessagingUnsupportedReason: string | null = null;

export async function getFirebaseMessaging(): Promise<Messaging | null> {
  if (typeof window === 'undefined') {
    lastMessagingUnsupportedReason = 'Lingkungan window tidak tersedia.';
    return null;
  }
  if (!messagingInstancePromise) {
    messagingInstancePromise = (async () => {
      try {
        const [{ getMessaging, isSupported }, app] = await Promise.all([
          import('firebase/messaging'),
          getFirebaseAppLazy(),
        ]);
        const supported = await isSupported();
        if (!supported) {
          lastMessagingUnsupportedReason =
            'Firebase Messaging tidak didukung pada browser/konteks ini (pastikan HTTPS atau jalankan melalui browser/PWA yang mendukung Push API).';
          return null;
        }
        lastMessagingUnsupportedReason = null;
        return getMessaging(app);
      } catch (err) {
        lastMessagingUnsupportedReason =
          err instanceof Error ? err.message : String(err);
        console.warn('FCM messaging is not supported in this browser:', err);
        return null;
      }
    })();
  }
  return messagingInstancePromise;
}

async function waitForServiceWorkerActive(
  registration: ServiceWorkerRegistration
): Promise<ServiceWorkerRegistration> {
  if (registration.active) {
    return registration;
  }
  const worker = registration.installing || registration.waiting;
  if (!worker) {
    return registration;
  }
  if (worker.state === 'activated') {
    return registration;
  }
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 6000);
    const onStateChange = () => {
      if (worker.state === 'activated' || worker.state === 'redundant') {
        worker.removeEventListener('statechange', onStateChange);
        window.clearTimeout(timer);
        resolve();
      }
    };
    worker.addEventListener('statechange', onStateChange);
  });
  return registration;
}

export async function registerFirebaseMessagingServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('Browser tidak mendukung Service Worker untuk push notification.');
  }
  // Daftarkan Service Worker FCM dengan scope khusus agar tidak menimpa sw.js utama dan memicu reload halaman
  const reg = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
    scope: '/firebase-cloud-messaging-push-scope',
    updateViaCache: 'none',
  });
  await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((resolve) => window.setTimeout(resolve, 4000)),
  ]);
  const activeReg = await waitForServiceWorkerActive(reg);
  if (!activeReg) {
    throw new Error('Registrasi /firebase-messaging-sw.js gagal.');
  }
  return activeReg;
}

export async function requestFcmToken(): Promise<string | null> {
  try {
    const messaging = await getFirebaseMessaging();
    if (!messaging) {
      throw new Error(
        lastMessagingUnsupportedReason ||
          'Firebase Messaging tidak didukung oleh browser atau WebView ini.'
      );
    }
    const [{ getToken }, registration] = await Promise.all([
      import('firebase/messaging'),
      registerFirebaseMessagingServiceWorker(),
    ]);
    if (!registration) {
      throw new Error('Service Worker /firebase-messaging-sw.js belum siap.');
    }
    const envVapidKey = (
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env
        ?.VITE_FIREBASE_VAPID_KEY || ''
    ).trim();
    const VAPID_KEY =
      envVapidKey && !envVapidKey.includes('<') && !envVapidKey.includes('>')
        ? envVapidKey
        : FCM_VAPID_KEY;
    if (!VAPID_KEY || VAPID_KEY.includes('<') || VAPID_KEY.includes('>')) {
      throw new Error('VAPID Key Firebase belum terkonfigurasi dengan benar.');
    }
    const token = await getToken(messaging, {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: registration,
    });
    const cleanToken = token ? token.trim() : '';
    if (!cleanToken) {
      throw new Error('Firebase getToken() tidak mengembalikan token perangkat.');
    }
    return cleanToken;
  } catch (err) {
    console.error('[FCM CLIENT REGISTER ERROR]:', err);
    throw err;
  }
}

export async function subscribeFcmForegroundMessages(
  handler: (payload: MessagePayload) => void
): Promise<() => void> {
  const messaging = await getFirebaseMessaging();
  if (!messaging) {
    return () => {};
  }
  const { onMessage } = await import('firebase/messaging');
  return onMessage(messaging, handler);
}
