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
  'BJ_RHXy6bo55v7TTEAb4kj2Dmb7XaXri_q9jUYL8U9Ngb8duSFzc6Fp5dYvUsh5GtAtUXqPh53if86METU4oXbs';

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

export async function getFirebaseMessaging(): Promise<Messaging | null> {
  if (typeof window === 'undefined') {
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
          return null;
        }
        return getMessaging(app);
      } catch (err) {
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
    return null;
  }
  // Daftarkan Service Worker FCM dan tunggu hingga aktif siap menerima push subscription
  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
    scope: '/firebase-cloud-messaging-push-scope',
    updateViaCache: 'none',
  });
  await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((resolve) => window.setTimeout(resolve, 4000)),
  ]);
  return waitForServiceWorkerActive(registration);
}

export async function requestFcmToken(): Promise<string | null> {
  try {
    const messaging = await getFirebaseMessaging();
    if (!messaging) {
      return null;
    }
    const [{ getToken }, serviceWorkerRegistration] = await Promise.all([
      import('firebase/messaging'),
      registerFirebaseMessagingServiceWorker(),
    ]);
    if (!serviceWorkerRegistration) {
      return null;
    }
    const envVapidKey = (
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env
        ?.VITE_FIREBASE_VAPID_KEY || ''
    ).trim();
    const vapidKey = envVapidKey || FCM_VAPID_KEY;
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration,
    });
    return token ? token.trim() : null;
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
