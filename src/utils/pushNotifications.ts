import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import type { MessagePayload } from 'firebase/messaging';
import {
  requestFcmToken,
  subscribeFcmForegroundMessages,
} from '../lib/firebase';
import {
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  getSupabaseClient,
} from '../lib/supabaseClient';

const SUPABASE_REST_URL = `${SUPABASE_URL}/rest/v1/portal_collections`;
const DEVICE_TOKENS_KEY = 'deviceTokens';
const FCM_TOKEN_CACHE_STORAGE_KEY = 'alhikam_fcm_device_token';
export const FCM_TOKEN_UPDATED_EVENT = 'alhikam:fcm-token-updated';

export interface DeviceTokenRecord {
  token: string;
  fcm_token?: string;
  userId: string;
  userName?: string;
  nama?: string;
  name?: string;
  role: string;
  roles?: string[];
  linkedSantriIds?: string[];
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
  roles?: string[];
  linkedSantriIds?: string[];
  manualUserAction?: boolean;
}

let activePushContext: PushInitContext | null = null;
let nativeListenersRegistered = false;

export function isRealFcmToken(token: string | null | undefined): boolean {
  const clean = (token || '').trim();
  return Boolean(clean && !clean.startsWith('web-pwa:') && !clean.startsWith('ios-pwa:'));
}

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
    window.dispatchEvent(
      new CustomEvent(FCM_TOKEN_UPDATED_EVENT, { detail: record })
    );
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
    if (
      !isRealFcmToken(tokenVal) ||
      typeof parsed?.userId !== 'string' ||
      typeof parsed?.role !== 'string'
    ) {
      return null;
    }
    return {
      token: tokenVal,
      fcm_token: tokenVal,
      userId: parsed.userId,
      userName: parsed.userName ?? parsed.nama ?? parsed.name,
      nama: parsed.nama ?? parsed.userName,
      name: parsed.name ?? parsed.userName ?? parsed.nama,
      role: parsed.role,
      roles: Array.isArray(parsed.roles) ? parsed.roles : undefined,
      linkedSantriIds: Array.isArray(parsed.linkedSantriIds)
        ? parsed.linkedSantriIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : undefined,
      platform: parsed.platform ?? 'web-fcm',
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function extractRecordToken(item: unknown): string {
  if (!item) return '';
  if (typeof item === 'string') {
    return item.trim();
  }
  if (typeof item !== 'object') return '';
  const obj = item as { token?: unknown; fcm_token?: unknown };
  if (typeof obj.token === 'string' && obj.token.trim()) return obj.token.trim();
  if (typeof obj.fcm_token === 'string' && obj.fcm_token.trim()) return obj.fcm_token.trim();
  return '';
}

function formatErrorMessage(err: unknown): string {
  if (!err) return 'Kesalahan tidak diketahui';
  if (typeof err === 'string') return err.trim() || 'Kesalahan tidak diketahui';
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === 'object') {
    const obj = err as {
      message?: unknown;
      details?: unknown;
      hint?: unknown;
      code?: unknown;
    };
    const parts = [obj.message, obj.details, obj.hint, obj.code ? `code: ${String(obj.code)}` : '']
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());
    if (parts.length > 0) return parts.join(' | ');
  }
  return String(err);
}

function buildRestHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: SUPABASE_ANON_KEY,
    Accept: 'application/json',
    ...extra,
  };
  if (SUPABASE_ANON_KEY.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  }
  return headers;
}

async function fetchExistingDeviceTokens(options?: {
  throwOnError?: boolean;
}): Promise<Array<DeviceTokenRecord | string>> {
  const throwOnError = Boolean(options?.throwOnError);
  try {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data: row, error } = await supabase
        .from('portal_collections')
        .select('key, data')
        .eq('key', DEVICE_TOKENS_KEY)
        .maybeSingle();

      if (error) {
        console.error('[FCM CLIENT REGISTER ERROR]: Gagal membaca deviceTokens:', error);
        if (throwOnError) {
          throw new Error(`Supabase select deviceTokens gagal: ${formatErrorMessage(error)}`);
        }
        return [];
      }
      const rawData = row?.data;
      const parsed =
        typeof rawData === 'string'
          ? (JSON.parse(rawData) as unknown)
          : rawData;
      return Array.isArray(parsed) ? (parsed as Array<DeviceTokenRecord | string>) : [];
    }

    const res = await fetch(
      `${SUPABASE_REST_URL}?select=key,data&key=eq.${encodeURIComponent(DEVICE_TOKENS_KEY)}`,
      {
        headers: buildRestHeaders(),
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      if (throwOnError) {
        throw new Error(`Supabase GET deviceTokens (${res.status}): ${errText || res.statusText}`);
      }
      return [];
    }
    const rows = (await res.json()) as Array<{ key?: unknown; data?: unknown }>;
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const rawData = rows[0]?.data;
    const parsed =
      typeof rawData === 'string'
        ? (JSON.parse(rawData) as unknown)
        : rawData;
    return Array.isArray(parsed) ? (parsed as Array<DeviceTokenRecord | string>) : [];
  } catch (err) {
    console.error('[FCM CLIENT REGISTER ERROR]: Gagal membaca deviceTokens:', err);
    if (throwOnError) {
      throw err instanceof Error ? err : new Error(formatErrorMessage(err));
    }
    return [];
  }
}

async function upsertDeviceTokensCollection(
  updatedTokens: Array<DeviceTokenRecord | string>
): Promise<boolean> {
  const updatedAt = new Date().toISOString();
  const supabase = getSupabaseClient();
  if (supabase) {
    const { error } = await supabase.from('portal_collections').upsert(
      {
        key: DEVICE_TOKENS_KEY,
        data: updatedTokens,
        updated_at: updatedAt,
      },
      { onConflict: 'key' }
    );
    if (error) {
      console.error(
        '[FCM CLIENT REGISTER ERROR]: Gagal upsert deviceTokens ke portal_collections:',
        error
      );
      throw new Error(`Supabase upsert deviceTokens gagal: ${formatErrorMessage(error)}`);
    }
    return true;
  }

  const res = await fetch(`${SUPABASE_REST_URL}?on_conflict=key`, {
    method: 'POST',
    headers: buildRestHeaders({
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
    }),
    body: JSON.stringify({
      key: DEVICE_TOKENS_KEY,
      data: updatedTokens,
      updated_at: updatedAt,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    console.error(
      '[FCM CLIENT REGISTER ERROR]: Respons REST upsert portal_collections gagal:',
      res.status,
      errText
    );
    throw new Error(
      `Supabase REST upsert deviceTokens (${res.status}): ${errText || res.statusText}`
    );
  }
  return true;
}

async function upsertBackupFcmTokensTable(record: DeviceTokenRecord): Promise<void> {
  try {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { error } = await supabase.from('fcm_tokens').upsert(
      {
        user_id: record.userId,
        role: record.role,
        token: record.token,
        updated_at: record.updatedAt,
      },
      { onConflict: 'token' }
    );
    if (error) {
      console.warn('[FCM] Backup upsert fcm_tokens dilewati:', error.message);
    }
  } catch (err) {
    console.warn('[FCM] Backup upsert fcm_tokens gagal:', err);
  }
}

async function saveDeviceTokenToSupabase(record: DeviceTokenRecord): Promise<boolean> {
  const normalizedToken = (record.token || record.fcm_token || '').trim();
  if (!isRealFcmToken(normalizedToken)) {
    throw new Error('Token FCM yang diterima kosong atau tidak valid.');
  }

  const nowIso = record.updatedAt || new Date().toISOString();
  const displayName = (record.userName ?? record.nama ?? record.name ?? '').trim();
  const normalizedLinkedSantriIds = Array.isArray(record.linkedSantriIds)
    ? Array.from(
        new Set(
          record.linkedSantriIds
            .filter((v): v is string => typeof v === 'string')
            .map((v) => v.trim())
            .filter(Boolean)
        )
      )
    : [];

  const normalizedRecord: DeviceTokenRecord = {
    token: normalizedToken,
    fcm_token: normalizedToken,
    userId: record.userId,
    userName: displayName,
    nama: displayName,
    name: displayName,
    role: record.role,
    ...(Array.isArray(record.roles) && record.roles.length > 0 ? { roles: record.roles } : {}),
    linkedSantriIds: normalizedLinkedSantriIds,
    platform: record.platform,
    updatedAt: nowIso,
  };

  const existing = await fetchExistingDeviceTokens({ throwOnError: true });
  const filtered = existing.filter((item) => {
    const existingToken = extractRecordToken(item);
    if (!isRealFcmToken(existingToken)) return false;
    if (existingToken === normalizedRecord.token) return false;
    return true;
  });
  const updatedTokens = [normalizedRecord, ...filtered].slice(0, 500);
  await upsertDeviceTokensCollection(updatedTokens);
  cacheDeviceTokenLocally(normalizedRecord);
  await upsertBackupFcmTokensTable(normalizedRecord);
  return true;
}

export async function fetchMatchedDeviceTokensForRoles(
  targetRoles?: string[] | 'semua' | 'ALL',
  privateTarget?: {
    targetSantriId?: string;
    targetSantriIds?: string[];
    targetUserIds?: string[];
  }
): Promise<string[]> {
  try {
    const targetSantriSet = new Set<string>();
    if (typeof privateTarget?.targetSantriId === 'string' && privateTarget.targetSantriId.trim()) {
      targetSantriSet.add(privateTarget.targetSantriId.trim());
    }
    if (Array.isArray(privateTarget?.targetSantriIds)) {
      for (const sid of privateTarget.targetSantriIds) {
        if (typeof sid === 'string' && sid.trim()) {
          targetSantriSet.add(sid.trim());
        }
      }
    }
    const targetUserSet = new Set<string>();
    if (Array.isArray(privateTarget?.targetUserIds)) {
      for (const uid of privateTarget.targetUserIds) {
        if (typeof uid === 'string' && uid.trim()) {
          targetUserSet.add(uid.trim());
        }
      }
    }
    const hasPrivateTarget = targetSantriSet.size > 0 || targetUserSet.size > 0;

    const rawRoles = Array.isArray(targetRoles)
      ? targetRoles
      : typeof targetRoles === 'string'
      ? [targetRoles]
      : [];
    const includesAll = rawRoles.some(
      (r) => typeof r === 'string' && (r.trim().toLowerCase() === 'semua' || r.trim().toUpperCase() === 'ALL')
    );
    const normalizedTargets = includesAll
      ? []
      : rawRoles
          .filter((r): r is string => typeof r === 'string')
          .map((r) => r.trim().toLowerCase())
          .filter((r) => r && r !== 'semua' && r !== 'all');

    const matchesEntry = (item: DeviceTokenRecord | string): boolean => {
      if (hasPrivateTarget) {
        if (typeof item === 'string') return false;
        const itemUserId = typeof item.userId === 'string' ? item.userId.trim() : '';
        if (itemUserId && targetUserSet.has(itemUserId)) return true;
        const itemLinked = Array.isArray(item.linkedSantriIds)
          ? item.linkedSantriIds
              .filter((v): v is string => typeof v === 'string')
              .map((v) => v.trim())
          : [];
        return itemLinked.some((sid) => targetSantriSet.has(sid));
      }

      if (normalizedTargets.length === 0) return true;
      if (typeof item === 'string') return false;

      const itemRole = typeof item.role === 'string' ? item.role.trim().toLowerCase() : '';
      const itemRoles = Array.isArray(item.roles)
        ? item.roles
            .filter((r): r is string => typeof r === 'string')
            .map((r) => r.trim().toLowerCase())
        : [];
      return (
        (Boolean(itemRole) && normalizedTargets.includes(itemRole)) ||
        itemRoles.some((r) => normalizedTargets.includes(r))
      );
    };

    const existing = await fetchExistingDeviceTokens();
    const matchedTokens: string[] = [];

    for (const item of existing) {
      const tok = extractRecordToken(item);
      if (!isRealFcmToken(tok)) continue;
      if (matchesEntry(item)) {
        matchedTokens.push(tok);
      }
    }

    const cached = getCachedLocalFcmToken();
    if (cached && isRealFcmToken(cached.token) && matchesEntry(cached)) {
      matchedTokens.push(cached.token);
    }

    return Array.from(new Set(matchedTokens));
  } catch (err) {
    console.error('[FCM CLIENT REGISTER ERROR]: Gagal membaca daftar token target:', err);
    return [];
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
          userName: ctx.nama,
          nama: ctx.nama,
          name: ctx.nama,
          role: ctx.role,
          roles: ctx.roles,
          linkedSantriIds: ctx.linkedSantriIds,
          platform: 'android-apk',
          updatedAt: new Date().toISOString(),
        }).catch((err) => {
          console.error('[FCM CLIENT REGISTER ERROR]:', err);
        });
      } catch (err) {
        console.error('[FCM CLIENT REGISTER ERROR]:', err);
      }
    });

    await PushNotifications.addListener('registrationError', (err) => {
      console.error('[FCM CLIENT REGISTER ERROR]:', err);
    });

    await PushNotifications.addListener('pushNotificationReceived', () => {
      // Notifikasi diterima saat aplikasi terbuka
    });

    await PushNotifications.addListener('pushNotificationActionPerformed', () => {
      // Pengguna mengetuk notifikasi push
    });
  } catch (err) {
    console.error('[FCM CLIENT REGISTER ERROR]:', err);
  }
}

export async function syncGrantedWebFcmToken(context: {
  userId: string;
  nama?: string;
  role: string;
  roles?: string[];
  linkedSantriIds?: string[];
}): Promise<PushRegistrationResult> {
  if (
    typeof window === 'undefined' ||
    isNativeCapacitorRuntime() ||
    !('Notification' in window)
  ) {
    return {
      ok: false,
      permission: 'unsupported',
      token: null,
      error: 'Browser/perangkat ini tidak mendukung Web Notification API.',
    };
  }

  if (Notification.permission !== 'granted') {
    return {
      ok: false,
      permission: Notification.permission,
      token: null,
      error: `Izin notifikasi belum berstatus granted (status saat ini: ${Notification.permission}).`,
    };
  }

  let tokenValue: string | null = null;
  try {
    tokenValue = await requestFcmToken();
  } catch (err) {
    console.error('[FCM CLIENT REGISTER ERROR]:', err);
    return {
      ok: false,
      permission: 'granted',
      token: null,
      error: formatErrorMessage(err),
    };
  }

  if (!isRealFcmToken(tokenValue)) {
    console.error('[FCM CLIENT REGISTER ERROR]: getToken() tidak mengembalikan token FCM yang valid.');
    return {
      ok: false,
      permission: 'granted',
      token: null,
      error: 'Browser belum mengembalikan token FCM yang valid.',
    };
  }

  try {
    await saveDeviceTokenToSupabase({
      token: tokenValue!,
      fcm_token: tokenValue!,
      userId: context.userId,
      userName: context.nama,
      nama: context.nama,
      name: context.nama,
      role: context.role,
      roles: context.roles,
      linkedSantriIds: context.linkedSantriIds,
      platform: 'web-fcm',
      updatedAt: new Date().toISOString(),
    });
    return {
      ok: true,
      permission: 'granted',
      token: tokenValue,
    };
  } catch (err) {
    console.error('[FCM CLIENT REGISTER ERROR]:', err);
    return {
      ok: false,
      permission: 'granted',
      token: tokenValue,
      error: formatErrorMessage(err),
    };
  }
}

export async function initAndRegisterPushNotifications(
  context: PushInitContext
): Promise<PushRegistrationResult> {
  try {
    if (typeof window === 'undefined') {
      return { ok: false, permission: 'unsupported', token: null };
    }
    // Hanya jalankan registrasi native atau requestPermission saat dipicu manual oleh tombol pengguna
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
      return { ok: true, permission: 'granted', token: getCachedLocalFcmToken()?.token ?? null };
    }

    // Mode Web / PWA (Android Chrome, Desktop, & iPhone Safari PWA)
    if (!('Notification' in window)) {
      return {
        ok: false,
        permission: 'unsupported',
        token: null,
        error: 'Browser/perangkat ini tidak mendukung Web Notification.',
      };
    }

    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }
    if (permission !== 'granted') {
      return {
        ok: false,
        permission,
        token: null,
        error:
          permission === 'denied'
            ? 'Izin notifikasi ditolak di pengaturan browser.'
            : `Izin notifikasi belum disetujui (status: ${permission}).`,
      };
    }

    return await syncGrantedWebFcmToken({
      userId: context.userId,
      nama: context.nama,
      role: context.role,
      roles: context.roles,
      linkedSantriIds: context.linkedSantriIds,
    });
  } catch (err) {
    console.error('[FCM CLIENT REGISTER ERROR]:', err);
    return {
      ok: false,
      permission:
        typeof window !== 'undefined' && 'Notification' in window
          ? Notification.permission
          : 'unsupported',
      token: null,
      error: formatErrorMessage(err),
    };
  }
}

export async function removeDeviceFcmTokenOnLogout(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const cached = getCachedLocalFcmToken();
    const token = (cached?.token || cached?.fcm_token || '').trim();
    window.localStorage.removeItem(FCM_TOKEN_CACHE_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(FCM_TOKEN_UPDATED_EVENT, { detail: null }));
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

const recentDeviceNotificationTags = new Map<string, number>();
const DEVICE_NOTIF_DEDUPE_TTL_MS = 120_000;

export function claimDeviceNotificationTag(tag: string): boolean {
  const cleanTag = (tag || '').trim();
  if (!cleanTag) return true;
  const now = Date.now();
  for (const [k, ts] of recentDeviceNotificationTags.entries()) {
    if (now - ts > DEVICE_NOTIF_DEDUPE_TTL_MS) {
      recentDeviceNotificationTags.delete(k);
    }
  }
  const existing = recentDeviceNotificationTags.get(cleanTag);
  if (existing && now - existing < DEVICE_NOTIF_DEDUPE_TTL_MS) {
    return false;
  }
  recentDeviceNotificationTags.set(cleanTag, now);
  return true;
}

export async function showPortalDeviceNotification(options: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    isNativeCapacitorRuntime() ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return false;
  }

  const title = (options.title || 'Portal Al-Hikam Kemayoran').trim();
  const body = (options.body || '').trim();
  const tag = (options.tag || `alhikam-notif-${Date.now()}`).trim();
  const url = (options.url || '/').trim();

  if (!claimDeviceNotificationTag(tag)) {
    return false;
  }

  const swNotificationOptions: NotificationOptions & {
    vibrate?: number[];
    renotify?: boolean;
  } = {
    body,
    icon: '/logo-alhikam.png',
    badge: '/logo-alhikam.png',
    tag,
    renotify: true,
    vibrate: [200, 100, 200],
    data: { url },
  };

  if ('serviceWorker' in navigator) {
    try {
      const existingReg = await navigator.serviceWorker.getRegistration('/');
      const reg =
        existingReg ||
        (await Promise.race<ServiceWorkerRegistration | undefined>([
          navigator.serviceWorker.ready,
          new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 1500)),
        ]));
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, swNotificationOptions);
        return true;
      }
    } catch {
      // Lanjut ke fallback Web Notification API
    }
  }

  try {
    new Notification(title, {
      body,
      icon: '/logo-alhikam.png',
      badge: '/logo-alhikam.png',
      tag,
    });
    return true;
  } catch {
    return false;
  }
}

