import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import type { MessagePayload } from 'firebase/messaging';
import {
  requestFcmToken,
  subscribeFcmForegroundMessages,
} from '../lib/firebase';

const SUPABASE_REST_URL =
  'https://wlklwierujftnbqseviv.supabase.co/rest/v1/portal_collections';
const SUPABASE_API_KEY = 'sb_publishable_lCgWxulpD0JLVR10YUIlCA_qwuH0SgV';
const DEVICE_TOKENS_KEY = 'deviceTokens';
const WEB_DEVICE_ID_STORAGE_KEY = 'alhikam_web_push_device_id';
const FCM_TOKEN_CACHE_STORAGE_KEY = 'alhikam_fcm_device_token';

export interface DeviceTokenRecord {
  token: string;
  fcm_token?: string;
  userId: string;
  nama?: string;
  name?: string;
  role: string;
  platform: 'android-apk' | 'web-ios' | 'web-fcm';
  updatedAt: string;
}

export interface PushRegistrationResult {
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  token: string | null;
  error?: string;
}

interface PushInitContext {
  userId: string;
  nama?: string;
  role: string;
  manualUserAction?: boolean;
}

let activePushContext: PushInitContext | null = null;
let nativeListenersRegistered = false;

export function isNativeCapacitorRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const winCapacitor = (
      window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }
    ).Capacitor;
    return (
      Capacitor.isNativePlatform() ||
      Boolean(winCapacitor?.isNativePlatform?.()) ||
      window.location.protocol === 'capacitor:' ||
      window.location.protocol === 'file:'
    );
  } catch {
    return false;
  }
}

function cacheDeviceTokenLocally(record: DeviceTokenRecord): void {
  try {
    window.localStorage.setItem(FCM_TOKEN_CACHE_STORAGE_KEY, JSON.stringify(record));
  } catch (err) {
    console.warn(err);
  }
}

export function getCachedLocalFcmToken(): DeviceTokenRecord | null {
  try {
    const raw = window.localStorage.getItem(FCM_TOKEN_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DeviceTokenRecord>;
    const tokenVal =
      typeof parsed?.token === 'string'
        ? parsed.token.trim()
        : typeof parsed?.fcm_token === 'string'
        ? parsed.fcm_token.trim()
        : '';
    if (!tokenVal || typeof parsed?.userId !== 'string' || typeof parsed?.role !== 'string') {
      return null;
    }
    return {
      token: tokenVal,
      fcm_token: tokenVal,
      userId: parsed.userId,
      nama: parsed.nama,
      name: parsed.name ?? parsed.nama,
      role: parsed.role,
      platform: parsed.platform ?? 'web-fcm',
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function getOrCreateWebDeviceFallbackToken(): string {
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

function extractRecordToken(item: unknown): string {
  if (!item || typeof item !== 'object') return '';
  const obj = item as { token?: unknown; fcm_token?: unknown };
  if (typeof obj.token === 'string' && obj.token.trim()) return obj.token.trim();
  if (typeof obj.fcm_token === 'string' && obj.fcm_token.trim()) return obj.fcm_token.trim();
  return '';
}

async function upsertDeviceTokensCollection(updatedTokens: DeviceTokenRecord[]): Promise<boolean> {
  const res = await fetch(`${SUPABASE_REST_URL}?on_conflict=key`, {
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
  return res.ok;
}

async function saveDeviceTokenToSupabase(record: DeviceTokenRecord): Promise<boolean> {
  const normalizedToken = (record.token || record.fcm_token || '').trim();
  if (!normalizedToken) return false;

  const normalizedRecord: DeviceTokenRecord = {
    token: normalizedToken,
    fcm_token: normalizedToken,
    userId: record.userId,
    nama: record.nama,
    name: record.name ?? record.nama ?? '',
    role: record.role,
    platform: record.platform,
    updatedAt: record.updatedAt || new Date().toISOString(),
  };

  cacheDeviceTokenLocally(normalizedRecord);
  try {
    const existing = await fetchExistingDeviceTokens();
    const filtered = existing.filter((item) => {
      if (!item || typeof item !== 'object') return false;
      const existingToken = extractRecordToken(item);
      if (!existingToken) return false;
      if (existingToken === normalizedRecord.token) return false;
      if (item.userId && item.userId === normalizedRecord.userId) return false;
      return true;
    });
    const updatedTokens = [normalizedRecord, ...filtered].slice(0, 500);
    return await upsertDeviceTokensCollection(updatedTokens);
  } catch (err) {
    console.warn('Gagal menyimpan deviceTokens ke portal_collections:', err);
    return false;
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
          token: token.value,
          fcm_token: token.value,
          userId: ctx.userId,
          nama: ctx.nama,
          name: ctx.nama,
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

export async function syncGrantedWebFcmToken(context: {
  userId: string;
  nama?: string;
  role: string;
}): Promise<PushRegistrationResult> {
  if (
    typeof window === 'undefined' ||
    isNativeCapacitorRuntime() ||
    !('Notification' in window)
  ) {
    return { ok: false, permission: 'unsupported', token: null };
  }

  if (Notification.permission !== 'granted') {
    return { ok: false, permission: Notification.permission, token: null };
  }

  let tokenValue: string | null = null;
  try {
    tokenValue = await requestFcmToken();
  } catch (err) {
    console.warn('Gagal mengambil token FCM:', err);
  }

  if (tokenValue) {
    const saved = await saveDeviceTokenToSupabase({
      token: tokenValue,
      fcm_token: tokenValue,
      userId: context.userId,
      nama: context.nama,
      name: context.nama,
      role: context.role,
      platform: 'web-fcm',
      updatedAt: new Date().toISOString(),
    });
    return {
      ok: saved || true,
      permission: 'granted',
      token: tokenValue,
    };
  }

  const fallbackToken = getOrCreateWebDeviceFallbackToken();
  cacheDeviceTokenLocally({
    token: fallbackToken,
    fcm_token: fallbackToken,
    userId: context.userId,
    nama: context.nama,
    name: context.nama,
    role: context.role,
    platform: 'web-ios',
    updatedAt: new Date().toISOString(),
  });

  return {
    ok: false,
    permission: 'granted',
    token: fallbackToken,
  };
}

export async function initAndRegisterPushNotifications(
  context: PushInitContext
): Promise<PushRegistrationResult> {
  try {
    if (typeof window === 'undefined') {
      return { ok: false, permission: 'unsupported', token: null };
    }
    // Hanya jalankan registrasi push notification saat dipicu manual oleh tombol pengguna
    if (context.manualUserAction !== true) {
      return {
        ok: false,
        permission: 'Notification' in window ? Notification.permission : 'unsupported',
        token: null,
      };
    }

    activePushContext = context;

    if (isNativeCapacitorRuntime()) {
      if (!Capacitor.isPluginAvailable('PushNotifications')) {
        return { ok: false, permission: 'unsupported', token: null };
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
        return { ok: false, permission: 'denied', token: null };
      }

      await PushNotifications.register();
      return { ok: true, permission: 'granted', token: null };
    }

    // Mode Web / PWA (Android Chrome, Desktop, & iPhone Safari PWA)
    if (!('Notification' in window)) {
      return { ok: false, permission: 'unsupported', token: null };
    }

    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }
    if (permission !== 'granted') {
      return { ok: false, permission, token: null };
    }

    // Jalankan registrasi SW FCM, getToken, dan upsert Supabase secara non-blocking di latar belakang
    void syncGrantedWebFcmToken({
      userId: context.userId,
      nama: context.nama,
      role: context.role,
    });

    return { ok: true, permission: 'granted', token: null };
  } catch (err) {
    console.warn(err);
    return {
      ok: false,
      permission:
        typeof window !== 'undefined' && 'Notification' in window
          ? Notification.permission
          : 'unsupported',
      token: null,
      error: err instanceof Error ? err.message : 'Gagal mengaktifkan notifikasi',
    };
  }
}

export async function removeDeviceFcmTokenOnLogout(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const cached = getCachedLocalFcmToken();
    const token = (cached?.token || cached?.fcm_token || '').trim();
    window.localStorage.removeItem(FCM_TOKEN_CACHE_STORAGE_KEY);
    if (!token) return;

    const existing = await fetchExistingDeviceTokens();
    const remaining = existing.filter((item) => {
      const existingToken = extractRecordToken(item);
      return Boolean(existingToken && existingToken !== token);
    });
    if (remaining.length !== existing.length) {
      await upsertDeviceTokensCollection(remaining);
    }
  } catch (err) {
    console.warn('Gagal menghapus token FCM saat logout:', err);
  }
}

export async function listenForegroundPushMessages(
  onReceive: (payload: MessagePayload) => void
): Promise<() => void> {
  if (typeof window === 'undefined' || isNativeCapacitorRuntime()) {
    return () => {};
  }
  return subscribeFcmForegroundMessages(onReceive);
}
