import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getMessaging,
  getToken,
  isSupported,
  onMessage,
  type MessagePayload,
  type Messaging,
} from 'firebase/messaging';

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

export const firebaseApp: FirebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

let messagingInstancePromise: Promise<Messaging | null> | null = null;

export async function getFirebaseMessaging(): Promise<Messaging | null> {
  if (typeof window === 'undefined') {
    return null;
  }
  if (!messagingInstancePromise) {
    messagingInstancePromise = (async () => {
      try {
        const supported = await isSupported();
        if (!supported) {
          return null;
        }
        return getMessaging(firebaseApp);
      } catch (err) {
        console.warn('FCM messaging is not supported in this browser:', err);
        return null;
      }
    })();
  }
  return messagingInstancePromise;
}

export async function registerFirebaseMessagingServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  // Gunakan scope khusus FCM agar berdampingan aman tanpa menggantikan PWA Service Worker (/sw.js) di scope '/'
  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
    scope: '/firebase-cloud-messaging-push-scope',
    updateViaCache: 'none',
  });
  return registration;
}

export async function requestFcmToken(): Promise<string | null> {
  const messaging = await getFirebaseMessaging();
  if (!messaging) {
    return null;
  }
  const serviceWorkerRegistration = await registerFirebaseMessagingServiceWorker();
  if (!serviceWorkerRegistration) {
    return null;
  }
  const token = await getToken(messaging, {
    vapidKey: FCM_VAPID_KEY,
    serviceWorkerRegistration,
  });
  return token || null;
}

export async function subscribeFcmForegroundMessages(
  handler: (payload: MessagePayload) => void
): Promise<() => void> {
  const messaging = await getFirebaseMessaging();
  if (!messaging) {
    return () => {};
  }
  return onMessage(messaging, handler);
}
