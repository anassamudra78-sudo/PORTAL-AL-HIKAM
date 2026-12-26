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
  isPaymentRequiredError,
  isSupabasePaymentBlocked,
  tripSupabasePaymentBlock,
} from '../lib/supabaseClient';

const SUPABASE_REST_URL = `${SUPABASE_URL}/rest/v1/portal_collections`;
const SUPABASE_FCM_TOKENS_REST_URL = `${SUPABASE_URL}/rest/v1/fcm_tokens`;
const DEVICE_TOKENS_KEY = 'deviceTokens';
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
  if (isSupabasePaymentBlocked()) return [];
  const throwOnError = Boolean(options?.throwOnError);
  try {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data: row, error, status } = await supabase
        .from('portal_collections')
        .select('key, data')
        .eq('key', DEVICE_TOKENS_KEY)
        .maybeSingle();

      if (error) {
        if (isPaymentRequiredError(status, error)) {
          tripSupabasePaymentBlock(formatErrorMessage(error));
          return [];
        }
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
      if (res.status === 402 || isPaymentRequiredError(res.status, errText)) {
        tripSupabasePaymentBlock(errText || res.statusText);
        return [];
      }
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
    if (isPaymentRequiredError(undefined, err)) {
      tripSupabasePaymentBlock(formatErrorMessage(err));
      return [];
    }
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
  if (isSupabasePaymentBlocked()) return false;
  const updatedAt = new Date().toISOString();
  const supabase = getSupabaseClient();
  if (supabase) {
    const { error, status } = await supabase.from('portal_collections').upsert(
      {
        key: DEVICE_TOKENS_KEY,
        data: updatedTokens,
        updated_at: updatedAt,
      },
      { onConflict: 'key' }
    );
    if (error) {
      if (isPaymentRequiredError(status, error)) {
        tripSupabasePaymentBlock(formatErrorMessage(error));
        return false;
      }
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
    if (res.status === 402 || isPaymentRequiredError(res.status, errText)) {
      tripSupabasePaymentBlock(errText || res.statusText);
      return false;
    }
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

interface BackupFcmTokenRow {
  user_id?: unknown;
  role?: unknown;
  token?: unknown;
}

const FCM_TOKENS_AUTH_BLOCK_STORAGE_KEY = 'alhikam_fcm_tokens_auth_blocked_until';
const FCM_TOKENS_AUTH_BLOCK_TTL_MS = 30 * 60 * 1000; // 30 menit
let fcmTokensAuthBlockedUntil = 0;
let fcmTokensAuthWarned = false;
let lastSyncedBackupFcmSignature = '';

function getFcmTokensBlockKey(): string {
  const keyTail = (SUPABASE_ANON_KEY || '').trim().slice(-8) || 'anon';
  return `${FCM_TOKENS_AUTH_BLOCK_STORAGE_KEY}:${keyTail}`;
}

function hasValidFcmBackupAuthConfig(): boolean {
  const url = (SUPABASE_URL || '').trim();
  const key = (SUPABASE_ANON_KEY || '').trim();
  if (!url || !key) return false;
  if (key === 'undefined' || key === 'null' || key.toLowerCase().includes('placeholder')) {
    return false;
  }
  return true;
}

function isFcmTokensBackupBlocked(): boolean {
  if (isSupabasePaymentBlocked()) return true;
  if (!hasValidFcmBackupAuthConfig()) return true;
  const now = Date.now();
  if (fcmTokensAuthBlockedUntil > now) return true;
  if (typeof window !== 'undefined') {
    try {
      const stored = window.sessionStorage.getItem(getFcmTokensBlockKey());
      if (stored) {
        const until = Number(stored);
        if (Number.isFinite(until) && until > now) {
          fcmTokensAuthBlockedUntil = until;
          return true;
        }
        window.sessionStorage.removeItem(getFcmTokensBlockKey());
      }
    } catch {
      // Abaikan error sessionStorage
    }
  }
  return false;
}

function isFcmAuthDeniedError(status: number | undefined, error: unknown): boolean {
  if (status === 401 || status === 402 || status === 403) return true;
  if (isPaymentRequiredError(status, error)) return true;
  if (error && typeof error === 'object') {
    const e = error as { code?: unknown; message?: unknown };
    const code = typeof e.code === 'string' ? e.code.trim().toUpperCase() : '';
    if (code === '42501' || code === 'PGRST301') return true;
    const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
    if (
      msg.includes('permission denied') ||
      msg.includes('unauthorized') ||
      msg.includes('row-level security') ||
      msg.includes('jwt') ||
      msg.includes('401') ||
      msg.includes('402')
    ) {
      return true;
    }
  }
  return false;
}

function tripFcmTokensAuthBlock(status: number | undefined, error: unknown): void {
  const isPaymentError = status === 402 || isPaymentRequiredError(status, error);
  if (isPaymentError) {
    tripSupabasePaymentBlock(formatErrorMessage(error));
  }
  const until = Date.now() + FCM_TOKENS_AUTH_BLOCK_TTL_MS;
  fcmTokensAuthBlockedUntil = until;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(getFcmTokensBlockKey(), String(until));
    } catch {
      // Abaikan error sessionStorage
    }
  }
  if (!fcmTokensAuthWarned) {
    fcmTokensAuthWarned = true;
    const detail = formatErrorMessage(error);
    console.warn(
      `[FCM] Akses tabel backup fcm_tokens ditolak (${status ?? '401/402/403'}: ${detail}). Retry dihentikan sementara.`
    );
  }
}

async function fetchBackupFcmTokens(): Promise<BackupFcmTokenRow[]> {
  if (isFcmTokensBackupBlocked()) return [];
  try {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error, status } = await supabase
        .from('fcm_tokens')
        .select('user_id, role, token')
        .limit(500);
      if (error) {
        if (isFcmAuthDeniedError(status, error)) {
          tripFcmTokensAuthBlock(status, error);
          return [];
        }
        console.warn('[FCM] Fallback select fcm_tokens dilewati:', error.message);
        return [];
      }
      return Array.isArray(data) ? (data as BackupFcmTokenRow[]) : [];
    }

    const res = await fetch(
      `${SUPABASE_FCM_TOKENS_REST_URL}?select=user_id,role,token&limit=500`,
      { headers: buildRestHeaders() }
    );
    if (!res.ok) {
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        tripFcmTokensAuthBlock(
          res.status,
          res.statusText || (res.status === 402 ? 'Payment Required' : 'Unauthorized')
        );
      }
      return [];
    }
    const rows = (await res.json()) as BackupFcmTokenRow[];
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    if (isPaymentRequiredError(undefined, err)) {
      tripFcmTokensAuthBlock(402, err);
      return [];
    }
    console.warn('[FCM] Fallback select fcm_tokens gagal:', err);
    return [];
  }
}

async function deleteBackupFcmToken(token: string): Promise<void> {
  const cleanToken = token.trim();
  if (!cleanToken) return;
  lastSyncedBackupFcmSignature = '';
  if (isFcmTokensBackupBlocked()) return;
  try {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { error, status } = await supabase.from('fcm_tokens').delete().eq('token', cleanToken);
      if (error) {
        if (isFcmAuthDeniedError(status, error)) {
          tripFcmTokensAuthBlock(status, error);
          return;
        }
        console.warn('[FCM] Backup delete fcm_tokens dilewati:', error.message);
      }
      return;
    }

    const res = await fetch(
      `${SUPABASE_FCM_TOKENS_REST_URL}?token=eq.${encodeURIComponent(cleanToken)}`,
      {
        method: 'DELETE',
        headers: buildRestHeaders(),
      }
    );
    if (!res.ok) {
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        tripFcmTokensAuthBlock(
          res.status,
          res.statusText || (res.status === 402 ? 'Payment Required' : 'Unauthorized')
        );
        return;
      }
      console.warn('[FCM] Backup REST delete fcm_tokens gagal:', res.status);
    }
  } catch (err) {
    if (isPaymentRequiredError(undefined, err)) {
      tripFcmTokensAuthBlock(402, err);
      return;
    }
    console.warn('[FCM] Backup delete fcm_tokens gagal:', err);
  }
}

async function upsertBackupFcmTokensTable(record: DeviceTokenRecord): Promise<void> {
  if (!isRealFcmToken(record.token) || !record.userId?.trim()) return;
  if (isFcmTokensBackupBlocked()) return;
  const signature = `${record.userId}::${record.role}::${record.token}`;
  if (lastSyncedBackupFcmSignature === signature) return;

  try {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { error, status } = await supabase.from('fcm_tokens').upsert(
      {
        user_id: record.userId,
        role: record.role,
        token: record.token,
        updated_at: record.updatedAt,
      },
      { onConflict: 'token' }
    );
    if (error) {
      if (isFcmAuthDeniedError(status, error)) {
        tripFcmTokensAuthBlock(status, error);
        return;
      }
      console.warn('[FCM] Backup upsert fcm_tokens dilewati:', error.message);
      return;
    }
    lastSyncedBackupFcmSignature = signature;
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

    if (matchedTokens.length === 0) {
      const backupRows = await fetchBackupFcmTokens();
      if (hasPrivateTarget) {
        for (const row of backupRows) {
          const tok = extractRecordToken(row);
          if (!isRealFcmToken(tok)) continue;
          const rowUserId = typeof row.user_id === 'string' ? row.user_id.trim() : '';
          if (rowUserId && targetUserSet.has(rowUserId)) {
            matchedTokens.push(tok);
          }
        }
        if (matchedTokens.length === 0 && normalizedTargets.length > 0) {
          for (const row of backupRows) {
            const tok = extractRecordToken(row);
            if (!isRealFcmToken(tok)) continue;
            const rowRole = typeof row.role === 'string' ? row.role.trim().toLowerCase() : '';
            if (rowRole && normalizedTargets.includes(rowRole)) {
              matchedTokens.push(tok);
            }
          }
        }
      } else {
        for (const row of backupRows) {
          const tok = extractRecordToken(row);
          if (!isRealFcmToken(tok)) continue;
          const rowRole = typeof row.role === 'string' ? row.role.trim().toLowerCase() : '';
          if (normalizedTargets.length === 0 || (rowRole && normalizedTargets.includes(rowRole))) {
            matchedTokens.push(tok);
          }
        }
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
    if (!token) return;

    const existing = await fetchExistingDeviceTokens();
    const remaining = existing.filter((item) => {
      const existingToken = extractRecordToken(item);
      return Boolean(existingToken && existingToken !== token);
    });
    if (remaining.length !== existing.length) {
      await upsertDeviceTokensCollection(remaining);
    }
    await deleteBackupFcmToken(token);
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

