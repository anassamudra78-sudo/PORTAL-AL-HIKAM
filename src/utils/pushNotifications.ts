import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';

const SUPABASE_REST_URL =
  'https://wlklwierujftnbqseviv.supabase.co/rest/v1/portal_collections';
const SUPABASE_API_KEY = 'sb_publishable_lCgWxulpD0JLVR10YUIlCA_qwuH0SgV';
const DEVICE_TOKENS_KEY = 'deviceTokens';
const WEB_DEVICE_ID_STORAGE_KEY = 'alhikam_web_push_device_id';

export interface DeviceTokenRecord {
  fcm_token: string;
  userId: string;
  role: string;
  platform: 'android-apk' | 'web-ios';
  updatedAt: string;
}

interface PushInitContext {
  userId: string;
  role: string;
  manualUserAction?: boolean;
}

let activePushContext: PushInitContext | null = null;
let nativeListenersRegistered = false;

function getOrCreateWebDeviceToken(): string {
  try {
    const existing = window.localStorage.getItem(WEB_DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim()) {
      return existing.trim();
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const uaTag = /iphone|ipad|ipod/i.test(navigator.userAgent) ? 'ios-pwa' : 'web-pwa';
    const generated = `${uaTag}:${randomPart}`;
    window.localStorage.setItem(WEB_DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch (err) {
    console.warn(err);
    return `web-pwa:${Date.now().toString(36)}`;
  }
}

async function fetchExistingDeviceTokens(): Promise<DeviceTokenRecord[]> {
  try {
    const res = await fetch(
      `${SUPABASE_REST_URL}?select=key,data&key=eq.${encodeURIComponent(DEVICE_TOKENS_KEY)}`,
      {
        headers: {
          apikey: SUPABASE_API_KEY,
          Accept: 'application/json',
        },
      }
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{ key?: unknown; data?: unknown }>;
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const rawData = rows[0]?.data;
    const parsed =
      typeof rawData === 'string'
        ? (JSON.parse(rawData) as unknown)
        : rawData;
    return Array.isArray(parsed) ? (parsed as DeviceTokenRecord[]) : [];
  } catch (err) {
    console.warn(err);
    return [];
  }
}

async function saveDeviceTokenToSupabase(record: DeviceTokenRecord): Promise<void> {
  try {
    const existing = await fetchExistingDeviceTokens();
    const filtered = existing.filter(
      (item) =>
        item &&
        item.fcm_token !== record.fcm_token &&
        !(item.userId === record.userId && item.platform === record.platform)
    );
    const updatedTokens = [record, ...filtered].slice(0, 500);

    await fetch(`${SUPABASE_REST_URL}?on_conflict=key`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_API_KEY,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: JSON.stringify({
        key: DEVICE_TOKENS_KEY,
        data: updatedTokens,
        updated_at: new Date().toISOString(),
      }),
    });
  } catch (err) {
    console.warn(err);
  }
}

async function ensureNativeListeners(): Promise<void> {
  try {
    if (nativeListenersRegistered) return;
    if (!Capacitor.isPluginAvailable('PushNotifications')) return;
    nativeListenersRegistered = true;

    await PushNotifications.addListener('registration', (token) => {
      try {
        const ctx = activePushContext;
        if (!ctx || !token?.value) return;
        void saveDeviceTokenToSupabase({
          fcm_token: token.value,
          userId: ctx.userId,
          role: ctx.role,
          platform: 'android-apk',
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.warn(err);
      }
    });

    await PushNotifications.addListener('registrationError', (err) => {
      console.warn(err);
    });

    await PushNotifications.addListener('pushNotificationReceived', () => {
      // Notifikasi diterima saat aplikasi terbuka
    });

    await PushNotifications.addListener('pushNotificationActionPerformed', () => {
      // Pengguna mengetuk notifikasi push
    });
  } catch (err) {
    console.warn(err);
  }
}

export async function initAndRegisterPushNotifications(
  context: PushInitContext
): Promise<void> {
  try {
    if (typeof window === 'undefined') return;
    // Hanya jalankan registrasi push notification saat dipicu manual oleh tombol pengguna
    if (context.manualUserAction !== true) {
      return;
    }

    activePushContext = context;

    if (Capacitor.isNativePlatform()) {
      if (!Capacitor.isPluginAvailable('PushNotifications')) {
        return;
      }

      await ensureNativeListeners();

      try {
        await PushNotifications.createChannel({
          id: 'alhikam_default',
          name: 'Notifikasi Portal Al-Hikam',
          description: 'Pengumuman, perizinan, dan informasi santri',
          importance: 4,
          visibility: 1,
          vibration: true,
        });
      } catch (err) {
        console.warn(err);
      }

      const permStatus = await PushNotifications.requestPermissions();
      if (permStatus.receive !== 'granted') {
        return;
      }

      await PushNotifications.register();
      return;
    }

    // Mode Web / PWA (Android Chrome & iPhone Safari PWA)
    if (typeof Notification === 'undefined') {
      return;
    }

    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }
    if (permission !== 'granted') {
      return;
    }

    let tokenValue = getOrCreateWebDeviceToken();
    if ('serviceWorker' in navigator) {
      try {
        const registration = await navigator.serviceWorker.ready;
        if (registration && 'pushManager' in registration) {
          const subscription = await registration.pushManager.getSubscription();
          if (subscription) {
            tokenValue = JSON.stringify(subscription.toJSON());
          }
        }
      } catch (err) {
        console.warn(err);
      }
    }

    await saveDeviceTokenToSupabase({
      fcm_token: tokenValue,
      userId: context.userId,
      role: context.role,
      platform: 'web-ios',
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.warn(err);
  }
}
