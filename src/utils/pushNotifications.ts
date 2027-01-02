import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import type { MessagePayload } from 'firebase/messaging';
import {
  requestFcmToken,
  subscribeFcmForegroundMessages,
} from '../lib/firebase';
import {
  deleteD1FcmToken,
  fetchD1FcmTokens,
  isD1ProxyConfigured,
  upsertD1FcmToken,
} from '../services/d1Client';
import {
  isAllAudienceToken,
  normalizeRoleAlias,
  normalizeRoleAliasList,
} from '../shared/types';

const FCM_TOKEN_CACHE_STORAGE_KEY = 'alhikam_fcm_device_token';
export const FCM_TOKEN_UPDATED_EVENT = 'alhikam:fcm-token-updated';
export const FCM_FOREGROUND_MESSAGE_EVENT = 'alhikam:fcm-foreground-message';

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
const NATIVE_REGISTRATION_TIMEOUT_MS = 8000;

interface NativeRegistrationWaiter {
  resolve: (result: { token: string | null; error?: string }) => void;
  timer: number;
}

const nativeRegistrationWaiters: NativeRegistrationWaiter[] = [];

function resolveNativeRegistrationWaiters(result: { token: string | null; error?: string }): void {
  while (nativeRegistrationWaiters.length > 0) {
    const waiter = nativeRegistrationWaiters.shift();
    if (!waiter) continue;
    window.clearTimeout(waiter.timer);
    waiter.resolve(result);
  }
}

function waitForNativeRegistrationToken(
  timeoutMs = NATIVE_REGISTRATION_TIMEOUT_MS
): Promise<{ token: string | null; error?: string }> {
  return new Promise((resolve) => {
    const waiter: NativeRegistrationWaiter = {
      resolve,
      timer: window.setTimeout(() => {
        const idx = nativeRegistrationWaiters.indexOf(waiter);
        if (idx >= 0) {
          nativeRegistrationWaiters.splice(idx, 1);
        }
        resolve({
          token: getCachedLocalFcmToken()?.token ?? null,
          error: 'Waktu tunggu registrasi token FCM native habis.',
        });
      }, timeoutMs),
    };
    nativeRegistrationWaiters.push(waiter);
  });
}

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

async function fetchExistingDeviceTokens(options?: {
  throwOnError?: boolean;
}): Promise<Array<DeviceTokenRecord | string>> {
  if (!isD1ProxyConfigured()) return [];
  const res = await fetchD1FcmTokens();
  if (!res.ok) {
    console.error('[FCM D1]: Gagal membaca /api/fcm-tokens:', res.error || res.status);
    if (options?.throwOnError) {
      throw new Error(res.error || 'Gagal membaca daftar token FCM dari D1.');
    }
    return [];
  }
  return res.tokens.map((t) => ({
    token: t.token,
    fcm_token: t.fcm_token || t.token,
    userId: t.userId || t.user_id || '',
    userName: t.userName ?? t.nama ?? t.name,
    nama: t.nama ?? t.userName ?? t.name,
    name: t.name ?? t.userName ?? t.nama,
    role: t.role || '',
    ...(Array.isArray(t.roles) ? { roles: t.roles } : {}),
    ...(Array.isArray(t.linkedSantriIds) ? { linkedSantriIds: t.linkedSantriIds } : {}),
    platform:
      t.platform === 'android-apk' || t.platform === 'web-ios' || t.platform === 'web-fcm'
        ? t.platform
        : 'web-fcm',
    updatedAt: t.updatedAt || t.updated_at || new Date().toISOString(),
  }));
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

  const normalizedRolesList = normalizeRoleAliasList([
    ...(record.role ? [record.role] : []),
    ...(Array.isArray(record.roles) ? record.roles : []),
  ]);
  const normalizedRole =
    normalizeRoleAlias(record.role) ??
    normalizedRolesList[0] ??
    (record.role || '').trim().toLowerCase();

  const normalizedRecord: DeviceTokenRecord = {
    token: normalizedToken,
    fcm_token: normalizedToken,
    userId: record.userId,
    userName: displayName,
    nama: displayName,
    name: displayName,
    role: normalizedRole,
    roles:
      normalizedRolesList.length > 0
        ? normalizedRolesList
        : normalizedRole
        ? [normalizedRole]
        : [],
    linkedSantriIds: normalizedLinkedSantriIds,
    platform: record.platform,
    updatedAt: nowIso,
  };

  cacheDeviceTokenLocally(normalizedRecord);
  if (!isD1ProxyConfigured()) {
    return true;
  }

  const res = await upsertD1FcmToken(normalizedRecord);
  if (!res.ok) {
    console.error('[FCM D1]: Gagal menyimpan token ke /api/fcm-tokens:', res.error || res.status);
    throw new Error(res.error || 'Gagal menyimpan token FCM ke D1.');
  }
  return true;
}

const STAFF_BROADCAST_ROLES = new Set(['superadmin', 'pengurus', 'dewan_pengasuh', 'asatidz']);
const PRIVATE_SCOPED_ROLES = new Set(['santri', 'wali_santri']);

export async function fetchMatchedDeviceTokensForRoles(
  targetRoles?: string[] | 'semua' | 'ALL',
  privateTarget?: {
    targetSantriId?: string;
    targetSantriIds?: string[];
    targetUserIds?: string[];
    tag?: string;
    kodeIzin?: string;
    includeSuperadmin?: boolean;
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
    const isIzinScoped =
      Boolean(privateTarget?.kodeIzin && privateTarget.kodeIzin.trim()) ||
      Boolean(privateTarget?.tag && privateTarget.tag.trim().startsWith('alhikam-izin-'));
    const includeSuperadmin = privateTarget?.includeSuperadmin !== false;

    const rawRoles = Array.isArray(targetRoles)
      ? targetRoles
      : typeof targetRoles === 'string'
      ? [targetRoles]
      : [];
    const broadcastAll =
      rawRoles.length === 0 || rawRoles.some((r) => isAllAudienceToken(r));
    const normalizedTargets = broadcastAll ? [] : normalizeRoleAliasList(rawRoles);
    if (!broadcastAll && normalizedTargets.length === 0) {
      return [];
    }
    const effectiveBroadcastTargets =
      !broadcastAll && !hasPrivateTarget && !isIzinScoped && includeSuperadmin
        ? Array.from(new Set([...normalizedTargets, 'superadmin']))
        : normalizedTargets;

    const matchesEntry = (item: DeviceTokenRecord | string): boolean => {
      if (typeof item === 'string') return false;

      const effectiveRoles = normalizeRoleAliasList([
        ...(typeof item.role === 'string' && item.role.trim() ? [item.role] : []),
        ...(Array.isArray(item.roles) ? item.roles : []),
      ]);
      // Tolak token tanpa role / role kosong atau null.
      if (effectiveRoles.length === 0) return false;

      const isStaffMatch =
        !broadcastAll &&
        normalizedTargets.length > 0 &&
        effectiveRoles.some((r) => STAFF_BROADCAST_ROLES.has(r) && normalizedTargets.includes(r));
      const isPrivateRoleAllowed = broadcastAll
        ? !isIzinScoped
        : effectiveRoles.some((r) => PRIVATE_SCOPED_ROLES.has(r) && normalizedTargets.includes(r));

      if (hasPrivateTarget) {
        if (isStaffMatch) return true;
        if (!isPrivateRoleAllowed) return false;
        const itemUserId = typeof item.userId === 'string' ? item.userId.trim() : '';
        if (itemUserId && targetUserSet.has(itemUserId)) return true;
        const itemLinked = Array.isArray(item.linkedSantriIds)
          ? item.linkedSantriIds
              .filter((v): v is string => typeof v === 'string')
              .map((v) => v.trim())
          : [];
        return itemLinked.some((sid) => targetSantriSet.has(sid));
      }

      if (broadcastAll) {
        if (isIzinScoped) {
          return effectiveRoles.some((r) => STAFF_BROADCAST_ROLES.has(r));
        }
        return true;
      }

      if (isStaffMatch) return true;
      if (isIzinScoped) return false;
      return effectiveRoles.some((r) => effectiveBroadcastTargets.includes(r));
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
        const tokenValue = (token?.value || '').trim();
        if (!ctx || !isRealFcmToken(tokenValue)) {
          resolveNativeRegistrationWaiters({
            token: null,
            error: 'Token FCM native kosong atau konteks pengguna belum siap.',
          });
          return;
        }
        void saveDeviceTokenToSupabase({
          token: tokenValue,
          fcm_token: tokenValue,
          userId: ctx.userId,
          userName: ctx.nama,
          nama: ctx.nama,
          name: ctx.nama,
          role: ctx.role,
          roles: ctx.roles,
          linkedSantriIds: ctx.linkedSantriIds,
          platform: 'android-apk',
          updatedAt: new Date().toISOString(),
        })
          .then(() => {
            resolveNativeRegistrationWaiters({ token: tokenValue });
          })
          .catch((err) => {
            console.error('[FCM CLIENT REGISTER ERROR]:', err);
            resolveNativeRegistrationWaiters({
              token: tokenValue,
              error: formatErrorMessage(err),
            });
          });
      } catch (err) {
        console.error('[FCM CLIENT REGISTER ERROR]:', err);
        resolveNativeRegistrationWaiters({
          token: null,
          error: formatErrorMessage(err),
        });
      }
    });

    await PushNotifications.addListener('registrationError', (err) => {
      console.error('[FCM CLIENT REGISTER ERROR]:', err);
      resolveNativeRegistrationWaiters({
        token: null,
        error: formatErrorMessage(err),
      });
    });

    await PushNotifications.addListener('pushNotificationReceived', (notification) => {
      try {
        const title =
          notification?.title ||
          (notification?.data as { title?: string } | undefined)?.title ||
          'Portal Al-Hikam Kemayoran';
        const body =
          notification?.body ||
          (notification?.data as { body?: string } | undefined)?.body ||
          'Ada informasi terbaru dari Pondok Pesantren Al-Hikam.';
        window.dispatchEvent(
          new CustomEvent(FCM_FOREGROUND_MESSAGE_EVENT, {
            detail: { title, body, data: notification?.data ?? {} },
          })
        );
      } catch (err) {
        console.warn('[FCM] Gagal meneruskan notifikasi foreground native:', err);
      }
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
    activePushContext = context;
    const isNative = isNativeCapacitorRuntime();

    if (isNative) {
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

      const currentPerm = await PushNotifications.checkPermissions();
      let receivePerm = currentPerm.receive;
      if (receivePerm !== 'granted') {
        if (context.manualUserAction !== true && receivePerm === 'denied') {
          return { ok: false, permission: 'denied', token: null };
        }
        const permStatus = await PushNotifications.requestPermissions();
        receivePerm = permStatus.receive;
      }
      if (receivePerm !== 'granted') {
        return { ok: false, permission: 'denied', token: null };
      }

      const registrationPromise = waitForNativeRegistrationToken();
      try {
        await PushNotifications.register();
      } catch (regErr) {
        resolveNativeRegistrationWaiters({
          token: getCachedLocalFcmToken()?.token ?? null,
          error: formatErrorMessage(regErr),
        });
      }
      const registrationResult = await registrationPromise;
      const finalToken = registrationResult.token ?? getCachedLocalFcmToken()?.token ?? null;

      if (!finalToken) {
        return {
          ok: false,
          permission: 'granted',
          token: null,
          error:
            registrationResult.error ||
            'Registrasi push native belum mengembalikan token FCM.',
        };
      }

      return {
        ok: !registrationResult.error,
        permission: 'granted',
        token: finalToken,
        ...(registrationResult.error ? { error: registrationResult.error } : {}),
      };
    }

    // Mode Web / PWA: bila otomatis pasca-login, sinkronkan hanya jika izin sudah granted
    if (context.manualUserAction !== true) {
      if (!('Notification' in window) || Notification.permission !== 'granted') {
        return {
          ok: false,
          permission: 'Notification' in window ? Notification.permission : 'unsupported',
          token: null,
        };
      }
      return await syncGrantedWebFcmToken({
        userId: context.userId,
        nama: context.nama,
        role: context.role,
        roles: context.roles,
        linkedSantriIds: context.linkedSantriIds,
      });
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
    if (!token || !isD1ProxyConfigured()) return;
    await deleteD1FcmToken(token);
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
  skipDedupeClaim?: boolean;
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

  if (!options.skipDedupeClaim && !claimDeviceNotificationTag(tag)) {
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
    renotify: false,
    vibrate: [200, 100, 200],
    data: { url },
  };

  if ('serviceWorker' in navigator) {
    try {
      const existingRootReg = await navigator.serviceWorker.getRegistration('/');
      const existingFcmReg = existingRootReg
        ? undefined
        : await navigator.serviceWorker.getRegistration('/firebase-cloud-messaging-push-scope');
      const reg =
        existingRootReg ||
        existingFcmReg ||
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

