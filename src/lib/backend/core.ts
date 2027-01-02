import { fetchMatchedDeviceTokensForRoles } from '../../utils/pushNotifications';
import { appendAuditLogToSheets, type SheetsAuditOptions } from '../sheetsAdapter';
import {
  COLLECTION_KEYS,
  createDefaultSeedData,
  getJakartaNowIso,
  getJakartaTodayDate,
  type PortalStoreState,
  type StoredUserRecord,
} from '../defaultSeedData';
import {
  D1_PHOTO_SAVE_TIMEOUT_MS,
  fetchD1Collections,
  isD1ProxyConfigured,
  saveD1Collection,
} from '../../services/d1Client';
import {
  isD1UsersAvailable,
  listD1Users,
  mergeD1UsersIntoState,
} from './d1Users';
import {
  SUPABASE_ANON_KEY,
  SUPABASE_PAYMENT_BLOCK_EVENT,
  SUPABASE_PAYMENT_BLOCK_MESSAGE,
  SUPABASE_URL,
  isPaymentRequiredError,
  isSupabasePaymentBlocked,
  tripSupabasePaymentBlock,
} from '../supabaseClient';

export {
  D1_PHOTO_SAVE_TIMEOUT_MS as PHOTO_SAVE_D1_TIMEOUT_MS,
  SUPABASE_PAYMENT_BLOCK_EVENT,
  SUPABASE_PAYMENT_BLOCK_MESSAGE,
  isD1ProxyConfigured,
  isPaymentRequiredError,
  isSupabasePaymentBlocked,
  tripSupabasePaymentBlock,
};
import {
  getJakartaTimePartsFromEpoch,
  parseServerWibIsoToEpochMs,
  type JakartaTimeParts,
} from '../../components/liburan/liburanTimeValidation';
import {
  extractValidPengurusTasks,
  getStaffRanahList,
  getUserRoles,
  hasBendaharaKasSantriAuthority,
  hasBendaharaUtamaAuthority,
  isTrueSuperadminAccount,
  userHasRole,
  type AuditLogRecord,
  type ModeLiburanConfig,
  type PengumumanRecord,
  type PerizinanRecord,
  type SantriRecord,
  type TagihanRecord,
  type UserAccount,
  type UserRole,
} from '../../shared/types';

// =========================================================================
// CORE CONSTANTS & ERROR TYPE
// =========================================================================

export const SUPABASE_REST_URL = `${SUPABASE_URL}/rest/v1/portal_collections`;
export const SUPABASE_API_KEY = SUPABASE_ANON_KEY;

export const REALTIME_SYNC_EVENT = 'alhikam:realtime-sync';
export const REALTIME_SYNC_COOLDOWN_MS = 15_000;

export const LOCAL_STORAGE_STORE_KEY = 'alhikam_portal_store_v1';
export const PORTAL_LOCAL_STORAGE_KEY = LOCAL_STORAGE_STORE_KEY;
export const LOCAL_STORAGE_STORE_OWNER_KEY = 'alhikam_portal_store_owner_v1';
export const MODE_LIBURAN_CACHE_KEY = 'alhikam_mode_liburan_cache_v1';

export const SUPABASE_READ_TIMEOUT_MS = 4_000; // 4 detik timeout D1 proxy
export const SUPABASE_SWR_TTL_MS = 60_000; // 1 menit SWR TTL
export const SUPABASE_BACKGROUND_REVALIDATE_MIN_AGE_MS = 15_000; // 15 detik background revalidate
export const SUPABASE_FULL_SYNC_FAILURE_COOLDOWN_MS = 15_000; // 15 detik jeda gagal
export const SUPABASE_KEY_SYNC_TTL_MS = 15_000; // 15 detik per-key cache
export const SUPABASE_FORCE_SYNC_FAILURE_COOLDOWN_MS = 5_000;
export const SUPABASE_FORCE_SYNC_SUCCESS_COOLDOWN_MS = 5_000;

const lastRealtimeDispatchAtByKey = new Map<string, number>();

export function dispatchRealtimeSyncEvent(
  key: string,
  options?: { force?: boolean; freshFromRemote?: boolean }
): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  const prev = lastRealtimeDispatchAtByKey.get(key) ?? 0;
  if (!options?.force && prev > 0 && now - prev < REALTIME_SYNC_COOLDOWN_MS) {
    return;
  }
  lastRealtimeDispatchAtByKey.set(key, now);
  window.dispatchEvent(
    new CustomEvent(REALTIME_SYNC_EVENT, {
      detail: { key, freshFromRemote: Boolean(options?.freshFromRemote) },
    })
  );
}

export const TOKEN_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours
export const IDLE_TIMEOUT_MS = 1000 * 60 * 60 * 2; // 2 hours idle timeout

export const ROUTE_NOT_HANDLED = Symbol('ROUTE_NOT_HANDLED');

const SUPABASE_DISABLED_LOG_KEYS = new Set<string>([
  'auditLogs',
  'audit_logs',
  'holiday_logs',
  'attendance_logs',
  'permissions_logs',
]);

export class BackendHttpError extends Error {
  public status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function isSupabaseConfigured(): boolean {
  return isD1ProxyConfigured();
}

// =========================================================================
// TIME VERIFICATION & PUSH NOTIFICATION HELPERS
// =========================================================================

export async function fetchWithShortTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 3000
): Promise<Response | null> {
  if (typeof fetch !== 'function') return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const originStack = new Error('core.fetchWithShortTimeout origin').stack;
  const timer = controller
    ? setTimeout(() => {
        console.warn('[CORE ABORT]', {
          method: (init.method ?? 'GET').toUpperCase(),
          url,
          timeoutMs,
          originStack,
          abortStack: new Error('core.controller.abort').stack,
        });
        controller.abort();
      }, timeoutMs)
    : null;
  try {
    return await fetch(url, {
      ...init,
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function extractHttpDateEpochMs(res: Response | null): number | null {
  if (!res) return null;
  const dateHeader = res.headers.get('date');
  if (!dateHeader) return null;
  const parsed = Date.parse(dateHeader);
  return Number.isFinite(parsed) ? parsed : null;
}

const SERVER_WIB_CACHE_TTL_MS = 45_000; // 45 detik
const SERVER_TIME_FAST_TIMEOUT_MS = 1_500;
let cachedServerWibOffsetMs: number | null = null;
let cachedServerWibAtMs = 0;
let lastServerWibTimeVerified = false;

export function isLastServerWibTimeVerified(): boolean {
  return lastServerWibTimeVerified;
}

function recordServerWibEpoch(serverEpochMs: number): JakartaTimeParts {
  const now = Date.now();
  cachedServerWibOffsetMs = serverEpochMs - now;
  cachedServerWibAtMs = now;
  lastServerWibTimeVerified = true;
  return getJakartaTimePartsFromEpoch(serverEpochMs);
}

/**
 * Fetches verified server time (converted strictly to WIB / UTC+7) with a short offset cache.
 * Falls back immediately to local Date.now() (marked unverified) when HTTP 402 is active or timeout occurs.
 */
export async function fetchVerifiedServerWibTime(): Promise<JakartaTimeParts | null> {
  const now = Date.now();
  if (
    cachedServerWibOffsetMs !== null &&
    now - cachedServerWibAtMs < SERVER_WIB_CACHE_TTL_MS
  ) {
    lastServerWibTimeVerified = true;
    return getJakartaTimePartsFromEpoch(now + cachedServerWibOffsetMs);
  }

  // Saat D1 proxy aktif, lewati pemeriksaan circuit breaker HTTP 402 Supabase.
  if (!isD1ProxyConfigured() && isSupabasePaymentBlocked()) {
    lastServerWibTimeVerified = false;
    return getJakartaTimePartsFromEpoch(now);
  }

  const isBrowser = typeof window !== 'undefined';

  // 1. Primary: Express /api/liburan/server-time (same-origin, timeout pendek 1.5 detik)
  if (isBrowser) {
    const apiRes = await fetchWithShortTimeout(
      '/api/liburan/server-time',
      { method: 'GET' },
      SERVER_TIME_FAST_TIMEOUT_MS
    );
    if (apiRes) {
      const contentType = apiRes.headers.get('content-type') || '';
      if (apiRes.ok && contentType.includes('application/json')) {
        try {
          const data = (await apiRes.json()) as { nowIso?: string };
          const isoEpoch = parseServerWibIsoToEpochMs(data?.nowIso);
          if (isoEpoch !== null) {
            return recordServerWibEpoch(isoEpoch);
          }
        } catch {
          // fall through to HTTP Date header
        }
      }
      const apiHeaderEpoch = extractHttpDateEpochMs(apiRes);
      if (apiHeaderEpoch !== null) {
        return recordServerWibEpoch(apiHeaderEpoch);
      }
    }
    // Endpoint utama timeout/gagal -> langsung fallback Date.now() (belum terverifikasi)
    lastServerWibTimeVerified = false;
    return getJakartaTimePartsFromEpoch(Date.now());
  }

  lastServerWibTimeVerified = false;
  return getJakartaTimePartsFromEpoch(Date.now());
}

const recentClientPushDedupKeys = new Map<string, number>();
const CLIENT_PUSH_DEDUP_TTL_MS = 60_000;

function claimClientPushDedupKey(dedupKey: string): boolean {
  const cleanKey = dedupKey.trim();
  if (!cleanKey) return true;
  const now = Date.now();
  for (const [k, ts] of recentClientPushDedupKeys.entries()) {
    if (now - ts > CLIENT_PUSH_DEDUP_TTL_MS) {
      recentClientPushDedupKeys.delete(k);
    }
  }
  const existing = recentClientPushDedupKeys.get(cleanKey);
  if (existing && now - existing < CLIENT_PUSH_DEDUP_TTL_MS) {
    return false;
  }
  recentClientPushDedupKeys.set(cleanKey, now);
  return true;
}

export function fireAndForgetPushNotification(payload: {
  title: string;
  body: string;
  targetRoles?: string[] | 'semua' | 'ALL';
  targetSantriId?: string;
  targetSantriIds?: string[];
  targetUserIds?: string[];
  url?: string;
  tag?: string;
  dedupKey?: string;
  kodeIzin?: string;
  event?: string;
  includeSuperadmin?: boolean;
}): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return;
  }
  try {
    const dedupKey = (payload.dedupKey || payload.tag || '').trim();
    if (dedupKey && !claimClientPushDedupKey(dedupKey)) {
      return;
    }
    void (async () => {
      const tokens = await fetchMatchedDeviceTokensForRoles(payload.targetRoles, {
        targetSantriId: payload.targetSantriId,
        targetSantriIds: payload.targetSantriIds,
        targetUserIds: payload.targetUserIds,
        tag: payload.tag,
        kodeIzin: payload.kodeIzin,
        includeSuperadmin: payload.includeSuperadmin,
      });
      const res = await fetch('/api/send-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          ...(dedupKey ? { dedupKey } : {}),
          tokens,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        console.warn('[FCM] /api/send-notification mengembalikan status non-OK:', {
          status: res.status,
          body,
        });
      }
    })().catch((err) => {
      console.warn('[FCM] Gagal memanggil /api/send-notification:', err);
    });
  } catch (err) {
    console.warn('[FCM] Inisiasi push notification gagal:', err);
  }
}

// =========================================================================
// PRIMITIVE HELPERS
// =========================================================================

export function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function genId(prefix: string): string {
  return `${prefix}-${randomHex(4)}`;
}

export function cleanStr(val: unknown, maxLen = 400): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

export async function delayMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export function nextSequentialCode(
  items: string[],
  prefix: string,
  minBase: number,
  padLen: number
): string {
  let maxNum = minBase - 1;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}(\\d+)$`, 'i');
  for (const code of items) {
    const m = code.trim().match(re);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let candidate = `${prefix}${String(maxNum + 1).padStart(padLen, '0')}`;
  const existingSet = new Set(items.map((x) => x.trim().toUpperCase()));
  let bump = maxNum + 2;
  while (existingSet.has(candidate.toUpperCase())) {
    candidate = `${prefix}${String(bump).padStart(padLen, '0')}`;
    bump += 1;
  }
  return candidate;
}

export function cloneCollectionValue<V>(val: V): V {
  try {
    if (typeof structuredClone === 'function') {
      return structuredClone(val);
    }
  } catch {
    // Fallback ke JSON clone
  }
  return JSON.parse(JSON.stringify(val)) as V;
}

export function mergeArrayIds(a?: string[], b?: string[]): string[] | undefined {
  if (!Array.isArray(a) && !Array.isArray(b)) return undefined;
  return Array.from(new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]));
}

export function isAllowedFotoUrl(value: string): boolean {
  if (!value || value.length > 350_000) return false;
  if (/^https?:\/\/\S+$/i.test(value)) return true;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)) return true;
  return false;
}

export function generateActivationCode(prefix: 'SNT' | 'WLI' | 'STF'): string {
  return `AKT-${prefix}-${randomHex(3).toUpperCase()}`;
}

export function generateOpaqueQrToken(): string {
  return `AHK-TOK-${randomHex(4).toUpperCase()}`;
}

export function computeLatenessMinutes(batasKembaliIso: string, actualReturnIso: string): number {
  const deadline = new Date(batasKembaliIso).getTime();
  const actual = new Date(actualReturnIso).getTime();
  if (Number.isNaN(deadline) || Number.isNaN(actual)) return 0;
  const diffMin = Math.round((actual - deadline) / 60000);
  return diffMin > 0 ? diffMin : 0;
}

export function generateSantriUsername(
  state: PortalStoreState,
  fullName: string,
  nis: string,
  excludeUserId?: string
): string {
  const rawTokens = fullName
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
    .filter(Boolean);

  const tokens = rawTokens.length > 0 && rawTokens[0].length === 1 ? rawTokens.slice(1) : rawTokens;
  const cleanNis = nis.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || '001';
  const nisTail3 = cleanNis.slice(-3) || cleanNis;

  let base: string;
  if (tokens.length >= 2) {
    base = `${tokens[0]}.${tokens[1]}`;
  } else if (tokens.length === 1) {
    base = `${tokens[0]}.${cleanNis}`;
  } else {
    base = `santri.${cleanNis}`;
  }

  const isTaken = (candidate: string) =>
    state.users.some(
      (u) => u.id !== excludeUserId && u.username.toLowerCase() === candidate.toLowerCase()
    );

  if (!isTaken(base)) return base;

  const withTail = `${base}.${nisTail3}`;
  if (!isTaken(withTail)) return withTail;

  let suffix = 2;
  while (isTaken(`${withTail}.${suffix}`)) {
    suffix += 1;
  }
  return `${withTail}.${suffix}`;
}

// =========================================================================
// VOLATILE IN-MEMORY SESSION REGISTRY (SHARED BY AUTH & CORE)
// =========================================================================

const revokedTokens = new Set<string>();
const activeSessions = new Map<
  string,
  {
    token: string;
    userId: string;
    role: UserRole;
    issuedAt: number;
    lastSeenAt: number;
    exp: number;
  }
>();

export function createSessionToken(user: UserAccount): string {
  const now = Date.now();
  const jti = randomHex(16);
  const token = `ahks.${jti}.${randomHex(16)}`;
  activeSessions.set(token, {
    token,
    userId: user.id,
    role: user.role,
    issuedAt: now,
    lastSeenAt: now,
    exp: now + TOKEN_TTL_MS,
  });
  return token;
}

export function verifySessionToken(token: string | null | undefined): {
  userId: string;
  role: UserRole;
} | null {
  if (!token || revokedTokens.has(token)) return null;
  let session = activeSessions.get(token);
  const now = Date.now();

  if (!session && typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem('alhikam_auth_session_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as {
          token?: string;
          user?: { id?: string; role?: UserRole };
          loginAt?: string;
        };
        if (
          parsed &&
          parsed.token === token &&
          parsed.user &&
          typeof parsed.user.id === 'string' &&
          typeof parsed.user.role === 'string'
        ) {
          const issuedAt = parsed.loginAt ? Date.parse(parsed.loginAt) || now : now;
          session = {
            token,
            userId: parsed.user.id,
            role: parsed.user.role,
            issuedAt,
            lastSeenAt: now,
            exp: now + TOKEN_TTL_MS,
          };
          activeSessions.set(token, session);
        }
      }
    } catch {
      // Abaikan kegagalan parsing localStorage
    }
  }

  if (!session) return null;

  // Perpanjang masa berlaku sesi selama masih aktif tersimpan (hanya berakhir saat logout manual / dicabut admin)
  let isPersisted = false;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem('alhikam_auth_session_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { token?: string };
        isPersisted = parsed?.token === token;
      }
    } catch {
      isPersisted = false;
    }
  }

  if (!isPersisted) {
    if (now > session.exp || now - session.lastSeenAt > IDLE_TIMEOUT_MS) {
      activeSessions.delete(token);
      return null;
    }
  } else {
    session.exp = now + TOKEN_TTL_MS;
  }

  session.lastSeenAt = now;
  return { userId: session.userId, role: session.role };
}

export function revokeSessionToken(token: string | null | undefined): void {
  if (!token) return;
  revokedTokens.add(token);
  activeSessions.delete(token);
}

export function revokeAllUserSessions(userId: string): void {
  for (const [tok, session] of activeSessions.entries()) {
    if (session.userId === userId) {
      revokedTokens.add(tok);
      activeSessions.delete(tok);
    }
  }
}

// =========================================================================
// STORE STATE & SYNC METADATA ACCESSORS
// =========================================================================

let storeState: PortalStoreState | null = null;
let initPromise: Promise<PortalStoreState> | null = null;
let supabaseReadError: string | null = null;
let supabaseReadStatus: number | null = null;
let lastFullSyncAt = 0;
let lastFullSyncFailureAt = 0;
let activeFullSyncPromise: Promise<{ ok: boolean; error?: string; status?: number }> | null = null;
let activeFullSyncResultPromise: Promise<{
  ok: boolean;
  rowCount: number;
  error?: string;
  status?: number;
}> | null = null;
export const inFlightWriteKeys = new Set<string>();
export const lastKeySyncAt = new Map<string, number>();
let storeSessionEpoch = 0;
let activeStoreOwnerId: string | null = null;
let laporanConfirmedCommitSeq = 0;
let modeLiburanHydratedFromD1 = false;

export function isModeLiburanHydratedFromD1(): boolean {
  return modeLiburanHydratedFromD1;
}

export function setModeLiburanHydratedFromD1(value: boolean): void {
  modeLiburanHydratedFromD1 = Boolean(value);
}

export function isDefaultUnsyncedModeLiburan(
  cfg: ModeLiburanConfig | null | undefined
): boolean {
  if (!cfg || typeof cfg !== 'object') return true;
  return (
    cfg.id === 'lib-default' &&
    !cfg.aktif &&
    !String(cfg.namaPeriode ?? '').trim()
  );
}

export function readModeLiburanCache(): ModeLiburanConfig | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(MODE_LIBURAN_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ModeLiburanConfig>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.id !== 'string') {
      return null;
    }
    if (isDefaultUnsyncedModeLiburan(parsed as ModeLiburanConfig)) {
      return null;
    }
    return parsed as ModeLiburanConfig;
  } catch {
    return null;
  }
}

export function writeModeLiburanCache(cfg: ModeLiburanConfig | null | undefined): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (!cfg || typeof cfg !== 'object' || typeof cfg.id !== 'string') return;
  if (isDefaultUnsyncedModeLiburan(cfg)) return;
  try {
    const {
      statusEfektif: _s,
      autoNonaktifKarenaBerakhir: _a,
      configSynced: _c,
      pesertaSantriIds: _p,
      ...persisted
    } = cfg;
    window.localStorage.setItem(MODE_LIBURAN_CACHE_KEY, JSON.stringify(persisted));
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

export function preserveModeLiburanCache(): void {
  const current = storeState?.modeLiburan;
  if (current && !isDefaultUnsyncedModeLiburan(current)) {
    writeModeLiburanCache(current);
  }
}

export function getStoreState(): PortalStoreState | null {
  return storeState;
}

export function resetStoreInitState(): void {
  storeState = null;
  initPromise = null;
}

export function getSupabaseReadError(): string | null {
  return supabaseReadError;
}

export function getSupabaseReadStatus(): number | null {
  return supabaseReadStatus;
}

export function setSupabaseReadError(value: string | null, status: number | null = null): void {
  supabaseReadError = value;
  supabaseReadStatus = status;
}

export function getStoreSessionEpoch(): number {
  return storeSessionEpoch;
}

export function getLaporanConfirmedCommitSeq(): number {
  return laporanConfirmedCommitSeq;
}

export function bumpLaporanConfirmedCommitSeq(): number {
  laporanConfirmedCommitSeq += 1;
  return laporanConfirmedCommitSeq;
}

export function setActivePortalStoreOwner(ownerId: string | null): void {
  const normalized = typeof ownerId === 'string' && ownerId.trim() ? ownerId.trim() : null;
  activeStoreOwnerId = normalized;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (normalized) {
      window.localStorage.setItem(LOCAL_STORAGE_STORE_OWNER_KEY, normalized);
    } else {
      window.localStorage.removeItem(LOCAL_STORAGE_STORE_OWNER_KEY);
    }
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

export function clearLocalPortalStore(): void {
  preserveModeLiburanCache();
  const preserveSnapshot = Boolean(supabaseReadError);
  storeSessionEpoch += 1;
  storeState = null;
  initPromise = null;
  supabaseReadError = null;
  supabaseReadStatus = null;
  lastFullSyncAt = 0;
  lastFullSyncFailureAt = 0;
  lastKeySyncAt.clear();
  activeFullSyncPromise = null;
  activeFullSyncResultPromise = null;
  inFlightWriteKeys.clear();
  activeStoreOwnerId = null;
  modeLiburanHydratedFromD1 = false;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(LOCAL_STORAGE_STORE_OWNER_KEY);
    // Pertahankan snapshot lokal saat logout bila sinkronisasi D1 sedang bermasalah
    if (isD1ProxyConfigured() && !preserveSnapshot) {
      window.localStorage.removeItem(LOCAL_STORAGE_STORE_KEY);
    }
    // MODE_LIBURAN_CACHE_KEY sengaja dipertahankan lintas logout agar login ulang
    // tidak langsung mengunci modeLiburan ke aktif: false sebelum status D1 dicek.
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

/**
 * Membersihkan cache operasional in-memory & localStorage saat rilis baru terdeteksi
 * tanpa menghapus sesi login (`alhikam_auth_session_v1`) ataupun antrean tulis offline.
 */
export function resetOperationalStoreForReleaseSync(): void {
  storeSessionEpoch += 1;
  storeState = null;
  initPromise = null;
  supabaseReadError = null;
  supabaseReadStatus = null;
  lastFullSyncAt = 0;
  lastFullSyncFailureAt = 0;
  lastKeySyncAt.clear();
  activeFullSyncPromise = null;
  activeFullSyncResultPromise = null;
  inFlightWriteKeys.clear();
  modeLiburanHydratedFromD1 = false;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(LOCAL_STORAGE_STORE_KEY);
    window.localStorage.removeItem(MODE_LIBURAN_CACHE_KEY);
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

// =========================================================================
// LOCALSTORAGE & SUPABASE REST HELPERS
// =========================================================================

export function readStateFromLocalStorage(): PortalStoreState | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PortalStoreState>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.users)) {
      return null;
    }
    const base = createDefaultSeedData();
    const merged: PortalStoreState = {
      ...base,
      claimedPasscodeHash:
        typeof parsed.claimedPasscodeHash === 'string'
          ? parsed.claimedPasscodeHash
          : base.claimedPasscodeHash,
    };
    for (const key of COLLECTION_KEYS) {
      if (parsed[key] !== undefined && parsed[key] !== null) {
        (merged as unknown as Record<string, unknown>)[key] = parsed[key];
      }
    }
    if (isDefaultUnsyncedModeLiburan(merged.modeLiburan)) {
      const cachedModeLiburan = readModeLiburanCache();
      if (cachedModeLiburan) {
        merged.modeLiburan = cachedModeLiburan;
      }
    }
    normalizeLegacyUsers(merged);
    sanitizeLegacyDefaultTargetJuz(merged);
    return merged;
  } catch {
    return null;
  }
}

export function writeStateToLocalStorage(state: PortalStoreState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_STORE_KEY, JSON.stringify(state));
  } catch {
    // Abaikan jika kuota localStorage penuh
  }
}

export function formatSupabaseError(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
    const parts: string[] = [];
    if (typeof e.code === 'string' && e.code.trim()) parts.push(`[${e.code.trim()}]`);
    if (typeof e.message === 'string' && e.message.trim()) parts.push(e.message.trim());
    if (typeof e.details === 'string' && e.details.trim()) parts.push(`(${e.details.trim()})`);
    if (typeof e.hint === 'string' && e.hint.trim()) parts.push(`Hint: ${e.hint.trim()}`);
    if (parts.length > 0) return parts.join(' ');
  }
  if (err instanceof Error && err.message) return err.message;
  return 'Koneksi Supabase tidak tersedia.';
}

export async function parseSupabaseRestError(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (text) {
      try {
        const parsed = JSON.parse(text) as { message?: unknown; error?: unknown };
        if (typeof parsed.message === 'string' && parsed.message.trim()) {
          return parsed.message.trim();
        }
        if (typeof parsed.error === 'string' && parsed.error.trim()) {
          return parsed.error.trim();
        }
      } catch {
        return text.slice(0, 300);
      }
    }
  } catch {
    // Abaikan jika gagal membaca body error
  }
  return `HTTP ${res.status} ${res.statusText || 'Error'}`.trim();
}

export function buildSupabaseRestHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: SUPABASE_API_KEY,
    Accept: 'application/json',
    ...extra,
  };
  if (SUPABASE_API_KEY.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${SUPABASE_API_KEY}`;
  }
  return headers;
}

export function isRetryableNetworkFailure(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message.toLowerCase()
      : String(err ?? '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('fetch failed') ||
    msg.includes('network request failed') ||
    msg.includes('timeout') ||
    msg.includes('abort')
  );
}

export function isAbortOrTimeoutError(err: unknown): boolean {
  if (
    err &&
    typeof err === 'object' &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  ) {
    return true;
  }
  const msg =
    err instanceof Error
      ? err.message.toLowerCase()
      : String(err ?? '').toLowerCase();
  return msg.includes('abort') || msg.includes('timeout') || msg.includes('timed out');
}

export async function fetchSupabaseCollectionRowsResilient(): Promise<{
  ok: boolean;
  rows: Array<{ key?: unknown; data?: unknown }>;
  error?: string;
  status?: number;
}> {
  const res = await fetchD1Collections();
  if (!res.ok) {
    return {
      ok: false,
      rows: [],
      status: res.status,
      error: res.error || 'Koneksi Cloudflare D1 proxy tidak tersedia.',
    };
  }
  return {
    ok: true,
    rows: res.rows,
    status: res.status,
  };
}

export async function fetchSupabaseCollectionRowsByKeys(
  keys: string[]
): Promise<{
  ok: boolean;
  rows: Array<{ key?: unknown; data?: unknown; updated_at?: unknown }>;
  error?: string;
  status?: number;
}> {
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  if (uniqueKeys.length === 0) return { ok: true, rows: [] };

  const res = await fetchD1Collections(uniqueKeys);
  if (!res.ok) {
    return {
      ok: false,
      rows: [],
      status: res.status,
      error: res.error || 'Koneksi Cloudflare D1 proxy tidak tersedia.',
    };
  }
  return {
    ok: true,
    rows: res.rows,
    status: res.status,
  };
}

// =========================================================================
// AUDIT LOG, SNAPSHOT & PERSISTENCE TRANSACTIONS
// =========================================================================

export function buildAuditEntry(
  entry: Omit<AuditLogRecord, 'id' | 'waktu'>
): AuditLogRecord {
  return {
    id: `aud-${randomHex(4)}`,
    waktu: getJakartaNowIso(),
    ...entry,
  };
}

export function addAuditLog(
  state: PortalStoreState,
  entry: Omit<AuditLogRecord, 'id' | 'waktu'>,
  sheetsOptions?: SheetsAuditOptions
): AuditLogRecord {
  const log: AuditLogRecord = {
    id: `aud-${randomHex(4)}`,
    waktu: getJakartaNowIso(),
    ...entry,
  };
  state.auditLogs.unshift(log);
  if (state.auditLogs.length > 200) {
    state.auditLogs.length = 200;
  }
  appendAuditLogToSheets(log, sheetsOptions);
  return log;
}

export async function persistAuditLogEntryCas(
  state: PortalStoreState,
  entry: AuditLogRecord,
  options: {
    throwOnError?: boolean;
    sheetsKey?: string;
    sheetsMeta?: Record<string, unknown>;
  } = {}
): Promise<{ ok: boolean; error?: string }> {
  const sheetsOptions: SheetsAuditOptions | undefined =
    options.sheetsKey || options.sheetsMeta
      ? { key: options.sheetsKey, meta: options.sheetsMeta }
      : undefined;
  if (!state.auditLogs.some((l) => l && l.id === entry.id)) {
    state.auditLogs.unshift(entry);
    if (state.auditLogs.length > 200) state.auditLogs.length = 200;
  }
  writeStateToLocalStorage(state);
  appendAuditLogToSheets(entry, sheetsOptions);
  return { ok: true };
}

export async function syncKeysToSupabase(
  state: PortalStoreState,
  keys: Iterable<string>,
  options?: { timeoutMs?: number }
): Promise<{ ok: boolean; error?: string; status?: number }> {
  const uniqueKeys = Array.from(new Set(keys)).filter((key) => {
    if (SUPABASE_DISABLED_LOG_KEYS.has(key)) return false;
    // Tahap 2 cutover: `users` disimpan langsung ke tabel D1 `users` (/api/users),
    // bukan lagi ke blob JSON `portal_collections.users`.
    if (key === 'users' && isD1UsersAvailable()) return false;
    return true;
  });
  if (uniqueKeys.length === 0) return { ok: true };

  if (!isD1ProxyConfigured()) {
    return { ok: false, error: 'VITE_PROXY_KEY belum dikonfigurasi; perubahan disimpan di localStorage.' };
  }

  for (const k of uniqueKeys) inFlightWriteKeys.add(k);
  try {
    const results = await Promise.all(
      uniqueKeys.map(async (key) => {
        const data =
          key === 'system_meta'
            ? { claimedPasscodeHash: state.claimedPasscodeHash }
            : (state as unknown as Record<string, unknown>)[key];
        const res = await saveD1Collection(key, data, options);
        if (res.ok) {
          lastKeySyncAt.set(key, Date.now());
        }
        return { key, ...res };
      })
    );
    const failed = results.find((r) => !r.ok);
    if (failed) {
      console.warn(
        `[D1 Collections] Gagal sinkronisasi key "${failed.key}", perubahan tetap tersimpan di localStorage:`,
        failed.error
      );
      return { ok: false, status: failed.status, error: failed.error };
    }
    return { ok: true, status: 200 };
  } finally {
    for (const k of uniqueKeys) inFlightWriteKeys.delete(k);
  }
}

export function pruneCollectionsForStorageQuota(
  state: PortalStoreState,
  dirtyKeys: Set<string>
): void {
  const nowMs = Date.now();
  const daysToMs = (d: number) => d * 86_400_000;

  if (Array.isArray(state.auditLogs) && state.auditLogs.length > 200) {
    state.auditLogs.length = 200;
  }

  if (Array.isArray(state.laporanKegiatanRumah) && state.laporanKegiatanRumah.length > 0) {
    const cutoffLiburan = getJakartaTimePartsFromEpoch(nowMs - daysToMs(90)).date;
    const prunedLiburan = state.laporanKegiatanRumah.filter((r) => r.tanggal >= cutoffLiburan);
    if (prunedLiburan.length !== state.laporanKegiatanRumah.length) {
      state.laporanKegiatanRumah = prunedLiburan;
      dirtyKeys.add('laporanKegiatanRumah');
    }
  }

  if (Array.isArray(state.absensi) && state.absensi.length > 0) {
    const cutoffAbsensi = new Date(nowMs - daysToMs(365)).toISOString().slice(0, 10);
    const prunedAbsensi = state.absensi.filter((a) => a.tanggal >= cutoffAbsensi);
    if (prunedAbsensi.length !== state.absensi.length) {
      state.absensi = prunedAbsensi;
      dirtyKeys.add('absensi');
    }
  }

  if (Array.isArray(state.perizinan) && state.perizinan.length > 500) {
    const aktif = state.perizinan.filter(
      (p) => p.status === 'menunggu_persetujuan' || p.status === 'sedang_keluar'
    );
    const arsip = state.perizinan
      .filter((p) => p.status !== 'menunggu_persetujuan' && p.status !== 'sedang_keluar')
      .slice(0, Math.max(0, 500 - aktif.length));
    state.perizinan = [...aktif, ...arsip];
    dirtyKeys.add('perizinan');
  }
}

export function ensureSuperadminExists(state: PortalStoreState): boolean {
  if (state.users.some((u) => u.role === 'superadmin')) {
    return false;
  }
  state.users.unshift({
    id: 'usr-superadmin-01',
    username: 'superadmin',
    nama: 'Superadmin Sistem Al-Hikam',
    role: 'superadmin',
    jabatan: 'Administrator Induk Sistem',
    unit: 'Pusat Kendali IT & Manajemen Portal',
    kodeIdentitas: 'SA-001',
    passwordHash: state.claimedPasscodeHash || '',
    activationCode: null,
    isActivated: true,
    isActive: true,
    mustChangePassword: false,
    lastLoginAt: null,
  });
  return true;
}

export function parseRowDataValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

export function normalizeLegacyUsers(state: PortalStoreState): boolean {
  const legacyRoleKey = ['admin', 'putri'].join('_');
  let migratedAny = false;
  for (const u of state.users as Array<StoredUserRecord & { role: string; roles?: string[] }>) {
    let migrated = false;
    if (u.role === legacyRoleKey) {
      u.role = 'pengurus';
      migrated = true;
    }
    if (Array.isArray(u.roles) && u.roles.includes(legacyRoleKey)) {
      u.roles = Array.from(
        new Set(u.roles.map((r) => (r === legacyRoleKey ? 'pengurus' : r)))
      );
      migrated = true;
    }
    if (migrated) {
      if (!u.komplek) u.komplek = 'Putri';
      migratedAny = true;
    }
  }
  return migratedAny;
}

export function sanitizeLegacyDefaultTargetJuz(state: PortalStoreState): boolean {
  let cleaned = false;
  if (Array.isArray(state.santri)) {
    for (const s of state.santri) {
      if (s && s.targetJuz === 10 && s.targetJuzExplicit !== true) {
        s.targetJuz = null;
        if (!s.tahfidzStatus) s.tahfidzStatus = 'belum_diatur';
        cleaned = true;
      }
    }
  }
  if (Array.isArray(state.kelas)) {
    for (const k of state.kelas) {
      if (k && k.targetJuz === 10 && k.targetJuzExplicit !== true) {
        k.targetJuz = null;
        if (!k.tahfidzStatus) k.tahfidzStatus = 'belum_diatur';
        cleaned = true;
      }
    }
  }
  if (Array.isArray(state.jenjang)) {
    for (const j of state.jenjang) {
      if (j && j.targetJuz === 10 && j.targetJuzExplicit !== true) {
        j.targetJuz = null;
        if (!j.tahfidzStatus) j.tahfidzStatus = 'belum_diatur';
        cleaned = true;
      }
    }
  }
  return cleaned;
}

const PENDING_LAPORAN_QUEUE_MAX_ITEMS = 300;
export const PENDING_LAPORAN_QUEUE_STORAGE_KEY = 'alhikam_pending_laporan_queue_v1';

export interface PendingLaporanQueueEntry {
  key: string;
  queuedAt: string;
  delta: PortalStoreState['laporanKegiatanRumah'][number];
  options: { isAuthorizedCorrection: boolean; isUzurToggle: boolean };
}

export function readPendingLaporanQueue(): PendingLaporanQueueEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(PENDING_LAPORAN_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PendingLaporanQueueEntry[]) : [];
  } catch {
    return [];
  }
}

export interface LocalQueueWriteResult {
  ok: boolean;
  quotaExceeded?: boolean;
  error?: string;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown; message?: unknown };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014 ||
    (typeof e.message === 'string' && /quota/i.test(e.message))
  );
}

export function writePendingLaporanQueue(
  entries: PendingLaporanQueueEntry[]
): LocalQueueWriteResult {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ok: true };
  }
  try {
    const trimmed =
      entries.length > PENDING_LAPORAN_QUEUE_MAX_ITEMS
        ? entries.slice(entries.length - PENDING_LAPORAN_QUEUE_MAX_ITEMS)
        : entries;
    if (trimmed.length === 0) {
      window.localStorage.removeItem(PENDING_LAPORAN_QUEUE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(PENDING_LAPORAN_QUEUE_STORAGE_KEY, JSON.stringify(trimmed));
    }
    return { ok: true };
  } catch (err) {
    const quotaExceeded = isQuotaExceededError(err);
    const error =
      err instanceof Error && err.message
        ? err.message
        : quotaExceeded
        ? 'Penyimpanan lokal perangkat penuh.'
        : 'Gagal menyimpan antrean lokal.';
    return { ok: false, quotaExceeded, error };
  }
}

function parseQueueTsSafe(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const parsed = parseServerWibIsoToEpochMs(iso);
  if (parsed !== null) return parsed;
  const fallback = Date.parse(iso);
  return Number.isFinite(fallback) ? fallback : 0;
}

export function mergePendingLaporanQueueIntoRows(
  rowsRaw: unknown
): PortalStoreState['laporanKegiatanRumah'] {
  const baseRows = Array.isArray(rowsRaw)
    ? ([...rowsRaw] as PortalStoreState['laporanKegiatanRumah'])
    : [];
  const queue = readPendingLaporanQueue();
  if (queue.length === 0) {
    return baseRows;
  }

  let merged = baseRows;
  for (const entry of queue) {
    if (!entry || !entry.delta || typeof entry.delta !== 'object') continue;
    const delta = entry.delta;
    const targetKey = `${delta.santriId}::${delta.tanggal}::${delta.kegiatanId}`;
    const existingMatches: PortalStoreState['laporanKegiatanRumah'] = [];
    const otherRows: PortalStoreState['laporanKegiatanRumah'] = [];

    for (const row of merged) {
      if (!row || typeof row !== 'object') continue;
      const rowKey = `${row.santriId}::${row.tanggal}::${row.kegiatanId}`;
      if (rowKey === targetKey) {
        existingMatches.push(row);
      } else {
        otherRows.push(row);
      }
    }

    let winner = { ...delta };
    if (existingMatches.length > 0) {
      const existingBest = existingMatches.reduce((acc, cur) => {
        if (acc.status === 'sudah' && cur.status !== 'sudah') return acc;
        if (cur.status === 'sudah' && acc.status !== 'sudah') return cur;
        return parseQueueTsSafe(cur.waktuPengisian) > parseQueueTsSafe(acc.waktuPengisian)
          ? cur
          : acc;
      });
      const isCorrection = Boolean(entry.options?.isAuthorizedCorrection);
      const isUzurToggle = Boolean(entry.options?.isUzurToggle);
      if (isCorrection || isUzurToggle) {
        winner = {
          ...delta,
          id: existingBest.id || delta.id,
        };
      } else if (existingBest.status === 'sudah' && delta.status !== 'sudah') {
        winner = existingBest;
      } else if (existingBest.status === 'sudah' && delta.status === 'sudah') {
        winner = {
          ...existingBest,
          waktuPengisian: existingBest.waktuPengisian || delta.waktuPengisian,
        };
      } else {
        const existingTs = parseQueueTsSafe(existingBest.waktuPengisian);
        const deltaTs = parseQueueTsSafe(delta.waktuPengisian);
        winner = deltaTs >= existingTs ? { ...delta, id: existingBest.id || delta.id } : existingBest;
      }
    }

    merged = [winner, ...otherRows];
  }

  return merged;
}

export function applyRowsToStoreState(
  state: PortalStoreState,
  rows: Array<{ key?: unknown; data?: unknown }>,
  ensureSuperadmin = true,
  skipInFlight = false
): boolean {
  const seenKeys = new Set(
    rows.map((r) => (typeof r.key === 'string' ? r.key : '')).filter(Boolean)
  );
  for (const row of rows) {
    const key = typeof row.key === 'string' ? row.key : '';
    if (!key) continue;
    if (skipInFlight && inFlightWriteKeys.has(key)) continue;
    const parsedData = parseRowDataValue(row.data);
    if (key === 'system_meta' && parsedData && typeof parsedData === 'object') {
      const meta = parsedData as { claimedPasscodeHash?: string | null };
      if (meta.claimedPasscodeHash) {
        state.claimedPasscodeHash = meta.claimedPasscodeHash;
      }
    } else if (key === 'users') {
      // Tahap 2 cutover: jangan timpa `state.users` dari blob `portal_collections.users`
      // ketika tabel D1 `users` aktif.
      if (!isD1UsersAvailable() && parsedData != null) {
        state.users = parsedData as StoredUserRecord[];
      }
    } else if (key === 'laporanKegiatanRumah' && parsedData != null) {
      state.laporanKegiatanRumah = mergePendingLaporanQueueIntoRows(parsedData);
    } else if (key === 'modeLiburan' && parsedData && typeof parsedData === 'object') {
      state.modeLiburan = parsedData as ModeLiburanConfig;
      modeLiburanHydratedFromD1 = true;
      writeModeLiburanCache(state.modeLiburan);
    } else if (key === 'perizinan') {
      // Cegah dual-source overwrite: saat D1 proxy aktif, sumber utama perizinan adalah tabel `pulangan` D1.
      if (!isD1ProxyConfigured() && parsedData != null) {
        state.perizinan = parsedData as PerizinanRecord[];
      }
    } else if ((COLLECTION_KEYS as readonly string[]).includes(key) && parsedData != null) {
      (state as unknown as Record<string, unknown>)[key] = parsedData;
    } else if (key === 'spp' && !seenKeys.has('tagihan') && Array.isArray(parsedData)) {
      if (!(skipInFlight && inFlightWriteKeys.has('tagihan'))) {
        state.tagihan = parsedData as TagihanRecord[];
      }
    }
  }

  // Bila D1 belum memiliki key modeLiburan, jangan timpa state/cache terakhir dengan default aktif: false
  if (!seenKeys.has('modeLiburan') && isDefaultUnsyncedModeLiburan(state.modeLiburan)) {
    const cachedModeLiburan = readModeLiburanCache();
    if (cachedModeLiburan) {
      state.modeLiburan = cachedModeLiburan;
    }
  }

  let modifiedSa = false;
  if (!(skipInFlight && inFlightWriteKeys.has('users'))) {
    modifiedSa = normalizeLegacyUsers(state);
  }
  sanitizeLegacyDefaultTargetJuz(state);
  if (ensureSuperadmin && !(skipInFlight && inFlightWriteKeys.has('users'))) {
    modifiedSa = ensureSuperadminExists(state);
    const saRecord = state.users.find(
      (u) => u.role === 'superadmin' || u.kodeIdentitas === 'SA-001'
    );
    if (saRecord) {
      if (!saRecord.passwordHash && state.claimedPasscodeHash) {
        saRecord.passwordHash = state.claimedPasscodeHash;
        saRecord.isActivated = true;
        saRecord.isActive = true;
        modifiedSa = true;
      } else if (saRecord.passwordHash && !state.claimedPasscodeHash) {
        state.claimedPasscodeHash = saRecord.passwordHash;
      }
    }
  }

  writeStateToLocalStorage(state);
  return modifiedSa;
}

export async function refreshCollectionsFromSupabase(
  state: PortalStoreState,
  keys: string[],
  throwOnError = false,
  forceRefresh = false,
  options?: { disableAbortSignal?: boolean; caller?: string }
): Promise<{ ok: boolean; rowCount: number; error?: string; status?: number }> {
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  if (uniqueKeys.length === 0) return { ok: true, rowCount: 0 };

  if (!isD1ProxyConfigured()) {
    return { ok: false, rowCount: 0, error: 'VITE_PROXY_KEY belum dikonfigurasi.' };
  }

  const nowCheck = Date.now();
  const keysToFetch = forceRefresh
    ? uniqueKeys
    : uniqueKeys.filter((k) => {
        const lastSynced = lastKeySyncAt.get(k) ?? 0;
        return lastSynced <= 0 || nowCheck - lastSynced >= SUPABASE_KEY_SYNC_TTL_MS;
      });
  if (keysToFetch.length === 0) {
    return { ok: true, rowCount: 0 };
  }

  const wantsUsers = keysToFetch.includes('users') && isD1UsersAvailable();
  const collectionKeysToFetch = wantsUsers
    ? keysToFetch.filter((k) => k !== 'users')
    : keysToFetch;

  const epochAtStart = storeSessionEpoch;
  const laporanSeqAtStart = laporanConfirmedCommitSeq;

  const [usersRes, res] = await Promise.all([
    wantsUsers
      ? listD1Users({
          forceRefresh,
          disableAbortSignal: options?.disableAbortSignal,
          caller: options?.caller ?? 'refreshCollectionsFromSupabase',
        })
      : Promise.resolve(null),
    collectionKeysToFetch.length > 0
      ? fetchSupabaseCollectionRowsByKeys(collectionKeysToFetch)
      : Promise.resolve<{
          ok: boolean;
          rows: Array<{ key?: unknown; data?: unknown; updated_at?: unknown }>;
          error?: string;
          status?: number;
        }>({ ok: true, rows: [], status: 200 }),
  ]);

  if (wantsUsers && usersRes && !usersRes.ok && collectionKeysToFetch.length === 0) {
    const errMsg = usersRes.error || 'Gagal membaca tabel users dari Cloudflare D1.';
    supabaseReadStatus = usersRes.status ?? null;
    supabaseReadError = errMsg;
    if (throwOnError) {
      throw new BackendHttpError(
        `Gagal membaca tabel users dari Cloudflare D1: ${errMsg}`,
        502
      );
    }
    return { ok: false, rowCount: 0, status: usersRes.status, error: errMsg };
  }

  if (!res.ok) {
    const errMsg = res.error || 'Koneksi Cloudflare D1 proxy tidak tersedia.';
    supabaseReadStatus = res.status ?? null;
    supabaseReadError = errMsg;
    if (throwOnError) {
      throw new BackendHttpError(
        `Gagal membaca data dari D1: ${errMsg}`,
        502
      );
    }
    return { ok: false, rowCount: 0, status: res.status, error: errMsg };
  }

  if (epochAtStart !== storeSessionEpoch) {
    return { ok: true, rowCount: 0 };
  }

  const rowsToApply =
    laporanConfirmedCommitSeq !== laporanSeqAtStart
      ? res.rows.filter((r) => r.key !== 'laporanKegiatanRumah')
      : res.rows;

  let appliedCount = 0;
  if (wantsUsers && usersRes?.ok && usersRes.users.length > 0 && !inFlightWriteKeys.has('users')) {
    mergeD1UsersIntoState(state, usersRes.users, true);
    lastKeySyncAt.set('users', Date.now());
    appliedCount += usersRes.users.length;
  }

  if (rowsToApply.length > 0) {
    applyRowsToStoreState(state, rowsToApply, false, true);
    const now = Date.now();
    for (const r of rowsToApply) {
      if (typeof r.key === 'string' && r.key && r.key !== 'users' && !inFlightWriteKeys.has(r.key)) {
        lastKeySyncAt.set(r.key, now);
      }
    }
    appliedCount += rowsToApply.length;
  } else if (wantsUsers && usersRes?.ok && usersRes.users.length > 0) {
    writeStateToLocalStorage(state);
  }

  if (wantsUsers && usersRes && !usersRes.ok) {
    supabaseReadStatus = usersRes.status ?? null;
    supabaseReadError = usersRes.error || 'Gagal membaca tabel users dari Cloudflare D1.';
    return { ok: false, rowCount: appliedCount, status: usersRes.status, error: supabaseReadError };
  }

  supabaseReadError = null;
  supabaseReadStatus = null;
  return { ok: true, rowCount: appliedCount, status: res.status ?? usersRes?.status };
}

export async function fetchAllCollectionsFromSupabase(
  state: PortalStoreState,
  throwOnError = false
): Promise<{ ok: boolean; rowCount: number; error?: string; status?: number }> {
  if (!isD1ProxyConfigured()) {
    return { ok: false, rowCount: 0, error: 'VITE_PROXY_KEY belum dikonfigurasi.' };
  }

  const epochAtStart = storeSessionEpoch;
  const laporanSeqAtStart = laporanConfirmedCommitSeq;
  const [res, usersRes] = await Promise.all([
    fetchSupabaseCollectionRowsResilient(),
    isD1UsersAvailable() ? listD1Users({ forceRefresh: false }) : Promise.resolve(null),
  ]);
  if (!res.ok) {
    lastFullSyncFailureAt = Date.now();
    supabaseReadStatus = res.status ?? null;
    supabaseReadError = res.error || 'Koneksi Cloudflare D1 proxy tidak tersedia.';
    if (throwOnError) {
      throw new BackendHttpError(
        `Gagal membaca data dari D1: ${supabaseReadError}`,
        502
      );
    }
    return { ok: false, rowCount: 0, status: res.status, error: supabaseReadError };
  }

  lastFullSyncFailureAt = 0;
  supabaseReadError = null;
  supabaseReadStatus = null;
  if (epochAtStart === storeSessionEpoch) {
    const now = Date.now();
    const hadFreshUsers = Boolean(usersRes?.ok && usersRes.users.length > 0 && !inFlightWriteKeys.has('users'));
    let hadFreshRows = false;
    if (hadFreshUsers && usersRes) {
      mergeD1UsersIntoState(state, usersRes.users, true);
      lastKeySyncAt.set('users', now);
    }
    if (res.rows.length > 0) {
      const rowsToApply =
        laporanConfirmedCommitSeq !== laporanSeqAtStart
          ? res.rows.filter((r) => r.key !== 'laporanKegiatanRumah')
          : res.rows;
      if (rowsToApply.length > 0) {
        applyRowsToStoreState(state, rowsToApply, !isD1UsersAvailable(), true);
        for (const r of rowsToApply) {
          if (typeof r.key === 'string' && r.key && r.key !== 'users' && !inFlightWriteKeys.has(r.key)) {
            lastKeySyncAt.set(r.key, now);
          }
        }
        hadFreshRows = true;
      }
    } else if (hadFreshUsers) {
      writeStateToLocalStorage(state);
    }
    const prevFullSyncAt = lastFullSyncAt;
    lastFullSyncAt = Date.now();
    if (
      typeof window !== 'undefined' &&
      (hadFreshRows || hadFreshUsers) &&
      (prevFullSyncAt === 0 || lastFullSyncAt - prevFullSyncAt >= REALTIME_SYNC_COOLDOWN_MS)
    ) {
      dispatchRealtimeSyncEvent('all', {
        force: prevFullSyncAt === 0,
        freshFromRemote: true,
      });
    }
  }
  return { ok: true, rowCount: res.rows.length, status: res.status };
}

export function triggerBackgroundSupabaseRefresh(state: PortalStoreState, force = false): void {
  if (!isD1ProxyConfigured()) return;
  if (activeFullSyncResultPromise || activeFullSyncPromise) return;
  const now = Date.now();
  const failureCooldown = force
    ? SUPABASE_FORCE_SYNC_FAILURE_COOLDOWN_MS
    : SUPABASE_FULL_SYNC_FAILURE_COOLDOWN_MS;
  if (lastFullSyncFailureAt > 0 && now - lastFullSyncFailureAt < failureCooldown) {
    return;
  }
  if (!force && lastFullSyncAt > 0 && now - lastFullSyncAt < SUPABASE_BACKGROUND_REVALIDATE_MIN_AGE_MS) {
    return;
  }
  const syncPromise = fetchAllCollectionsFromSupabase(state, false)
    .catch(() => ({ ok: false, rowCount: 0, error: 'Background D1 refresh gagal.' }))
    .finally(() => {
      if (activeFullSyncResultPromise === syncPromise) {
        activeFullSyncResultPromise = null;
      }
      activeFullSyncPromise = null;
    });
  activeFullSyncResultPromise = syncPromise;
  activeFullSyncPromise = syncPromise;
}

export async function refreshAllFromSupabaseIfStale(
  state: PortalStoreState,
  force = false,
  _throwOnError = false
): Promise<{ ok: boolean; rowCount: number; error?: string; status?: number }> {
  if (!isD1ProxyConfigured()) return { ok: true, rowCount: 0 };
  // Non-blocking stale-while-revalidate: render dari cache lokal instan, D1 disinkronkan di latar belakang.
  triggerBackgroundSupabaseRefresh(state, force);
  return { ok: true, rowCount: 0 };
}

export async function initializeStore(): Promise<PortalStoreState> {
  const localCached = readStateFromLocalStorage();
  const base = createDefaultSeedData();
  const cachedModeLiburan = readModeLiburanCache();
  if (cachedModeLiburan) {
    base.modeLiburan = cachedModeLiburan;
  }
  supabaseReadError = null;
  supabaseReadStatus = null;

  // Pola SWR instan: bila cache localStorage sudah tersedia, langsung tampilkan (~0 ms)
  // lalu sinkronkan data terbaru dari Cloudflare D1 di latar belakang (timeout 5 detik).
  if (localCached) {
    if (isDefaultUnsyncedModeLiburan(localCached.modeLiburan) && cachedModeLiburan) {
      localCached.modeLiburan = cachedModeLiburan;
    }
    ensureSuperadminExists(localCached);
    storeState = localCached;
    triggerBackgroundSupabaseRefresh(localCached, true);
    return localCached;
  }

  // Perangkat baru tanpa cache localStorage: lakukan hydrate pertama dari D1 proxy & tabel users D1 (timeout 4 detik).
  const [res, usersRes] = await Promise.all([
    fetchSupabaseCollectionRowsResilient(),
    isD1UsersAvailable() ? listD1Users({ forceRefresh: false }) : Promise.resolve(null),
  ]);
  if (!res.ok) {
    lastFullSyncFailureAt = Date.now();
    supabaseReadStatus = res.status ?? null;
    supabaseReadError = res.error || 'Koneksi Cloudflare D1 proxy tidak tersedia.';
    if (usersRes?.ok && usersRes.users.length > 0) {
      mergeD1UsersIntoState(base, usersRes.users, true);
      lastKeySyncAt.set('users', Date.now());
    }
    ensureSuperadminExists(base);
    storeState = base;
    writeStateToLocalStorage(base);
    return base;
  }

  lastFullSyncFailureAt = 0;
  supabaseReadError = null;
  supabaseReadStatus = null;
  if (res.rows.length > 0 || (usersRes?.ok && usersRes.users.length > 0)) {
    const hydrated: PortalStoreState = { ...base };
    if (usersRes?.ok && usersRes.users.length > 0) {
      mergeD1UsersIntoState(hydrated, usersRes.users, true);
      lastKeySyncAt.set('users', Date.now());
    }
    const modifiedSa = applyRowsToStoreState(hydrated, res.rows, !isD1UsersAvailable());
    storeState = hydrated;
    lastFullSyncAt = Date.now();
    if (modifiedSa && !isD1UsersAvailable()) {
      void syncKeysToSupabase(hydrated, ['users']);
    }
    return hydrated;
  }

  // D1 kosong -> mulai bersih dari base (hanya akun SA-001 & koleksi kosong) tanpa auto-seed dummy
  ensureSuperadminExists(base);
  storeState = base;
  lastFullSyncAt = Date.now();
  writeStateToLocalStorage(base);
  return base;
}

export async function getStore(): Promise<PortalStoreState> {
  if (storeState) return storeState;
  if (!initPromise) {
    initPromise = initializeStore().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export async function syncPortalCollectionsFromSupabase(
  force = true
): Promise<{ ok: boolean; rowCount: number; error?: string }> {
  const state = await getStore();
  if (!force) {
    return refreshAllFromSupabaseIfStale(state, false, false);
  }
  if (!isD1ProxyConfigured()) {
    return { ok: false, rowCount: 0, error: 'VITE_PROXY_KEY belum dikonfigurasi.' };
  }
  if (activeFullSyncResultPromise) {
    return activeFullSyncResultPromise;
  }
  const syncPromise = fetchAllCollectionsFromSupabase(state, false)
    .catch(() => ({ ok: false, rowCount: 0, error: 'Gagal menyegarkan data dari Cloudflare D1.' }))
    .finally(() => {
      if (activeFullSyncResultPromise === syncPromise) {
        activeFullSyncResultPromise = null;
      }
      activeFullSyncPromise = null;
    });
  activeFullSyncResultPromise = syncPromise;
  activeFullSyncPromise = syncPromise;
  return syncPromise;
}

export function isModuleWriteInFlight(moduleName: string): boolean {
  const key = (moduleName || '').trim();
  if (!key) return false;
  if (inFlightWriteKeys.has(key)) return true;
  if (key === 'pulangan') return inFlightWriteKeys.has('perizinan');
  if (key === 'perizinan') return inFlightWriteKeys.has('pulangan');
  if (key === 'keuangan') {
    return (
      inFlightWriteKeys.has('tagihan') ||
      inFlightWriteKeys.has('kas') ||
      inFlightWriteKeys.has('kasSantri')
    );
  }
  if (key === 'laporan_liburan') return inFlightWriteKeys.has('laporanKegiatanRumah');
  if (key === 'mode_liburan') return inFlightWriteKeys.has('modeLiburan');
  return false;
}

export async function refreshPortalModulesFromD1(
  keys: string[],
  forceRefresh = true
): Promise<{ ok: boolean; rowCount: number; error?: string; status?: number }> {
  const state = await getStore();
  return refreshCollectionsFromSupabase(state, keys, false, forceRefresh, {
    caller: 'syncVersions',
  });
}

export async function getRealtimeCollectionSnapshot(): Promise<{
  pengumuman: PengumumanRecord[];
  perizinan: PerizinanRecord[];
}> {
  const state = await getStore();
  return {
    pengumuman: Array.isArray(state.pengumuman) ? [...state.pengumuman] : [],
    perizinan: Array.isArray(state.perizinan) ? [...state.perizinan] : [],
  };
}

export function applyRealtimeCollectionRow(key: string, rawData: unknown): boolean {
  if (!key || rawData === undefined || rawData === null || !storeState) {
    return false;
  }
  if (inFlightWriteKeys.has(key)) {
    return false;
  }
  const modifiedSa = applyRowsToStoreState(storeState, [{ key, data: rawData }], key === 'users', true);
  supabaseReadError = null;
  lastKeySyncAt.set(key, Date.now());
  if (modifiedSa) {
    void syncKeysToSupabase(storeState, ['users']);
  }
  return true;
}

export function syncStoreFromLocalStorage(rawValue?: string | null): boolean {
  if (!storeState) return false;
  try {
    if (typeof window !== 'undefined' && window.localStorage && activeStoreOwnerId) {
      const storedOwner = window.localStorage.getItem(LOCAL_STORAGE_STORE_OWNER_KEY);
      if (storedOwner && storedOwner !== activeStoreOwnerId) {
        return false;
      }
    }
    const raw =
      typeof rawValue === 'string'
        ? rawValue
        : typeof window !== 'undefined' && window.localStorage
        ? window.localStorage.getItem(LOCAL_STORAGE_STORE_KEY)
        : null;
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<PortalStoreState>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.users)) {
      return false;
    }
    for (const key of COLLECTION_KEYS) {
      if (inFlightWriteKeys.has(key)) continue;
      if (parsed[key] !== undefined && parsed[key] !== null) {
        if (
          key === 'modeLiburan' &&
          isDefaultUnsyncedModeLiburan(parsed.modeLiburan as ModeLiburanConfig) &&
          !isDefaultUnsyncedModeLiburan(storeState.modeLiburan)
        ) {
          continue;
        }
        (storeState as unknown as Record<string, unknown>)[key] = parsed[key];
      }
    }
    if (!inFlightWriteKeys.has('users')) {
      normalizeLegacyUsers(storeState);
    }
    return true;
  } catch {
    return false;
  }
}

export function captureCollectionSnapshot(
  state: PortalStoreState,
  keys: Iterable<string>
): Record<string, unknown> {
  const snapshot: Record<string, unknown> = {};
  for (const key of new Set(keys)) {
    if (key === 'system_meta') {
      snapshot.claimedPasscodeHash = state.claimedPasscodeHash;
    } else if ((COLLECTION_KEYS as readonly string[]).includes(key)) {
      snapshot[key] = cloneCollectionValue(
        (state as unknown as Record<string, unknown>)[key]
      );
    }
  }
  return snapshot;
}

export function restoreCollectionSnapshot(
  state: PortalStoreState,
  snapshot: Record<string, unknown>
): void {
  for (const [key, value] of Object.entries(snapshot)) {
    if (key === 'claimedPasscodeHash') {
      state.claimedPasscodeHash = (value as string | null) ?? null;
    } else {
      (state as unknown as Record<string, unknown>)[key] = value;
    }
  }
  writeStateToLocalStorage(state);
}

export async function persistChanges(
  state: PortalStoreState,
  keys: Iterable<string>,
  options?: { timeoutMs?: number }
): Promise<{ ok: boolean; error?: string; status?: number }> {
  const dirty = new Set(keys);
  pruneCollectionsForStorageQuota(state, dirty);
  writeStateToLocalStorage(state);
  const syncableKeys = Array.from(dirty).filter((k) => !SUPABASE_DISABLED_LOG_KEYS.has(k));
  if (syncableKeys.length === 0) {
    return { ok: true };
  }
  const res = await syncKeysToSupabase(state, syncableKeys, options);
  if (res.ok) {
    lastFullSyncAt = Date.now();
  }
  return res;
}

export async function persistOrThrow(
  state: PortalStoreState,
  keys: Iterable<string>,
  snapshot: Record<string, unknown>,
  actionLabel = 'Menyimpan perubahan',
  options?: { timeoutMs?: number }
): Promise<void> {
  const syncRes = await persistChanges(state, keys, options);
  if (isD1ProxyConfigured() && !syncRes.ok) {
    restoreCollectionSnapshot(state, snapshot);
    const errMsg = isAbortOrTimeoutError(syncRes.error)
      ? 'Koneksi ke server Cloudflare D1 sedang lambat atau waktu tunggu habis. Silakan coba lagi.'
      : syncRes.error || 'Simpan ditolak.';
    throw new BackendHttpError(
      `${actionLabel} gagal disinkronkan ke Cloudflare D1: ${errMsg}`,
      502
    );
  }
}

export async function persistOrLocalFallbackOn402(
  state: PortalStoreState,
  keys: Iterable<string>,
  snapshot: Record<string, unknown>,
  actionLabel = 'Menyimpan perubahan'
): Promise<{ ok: boolean; savedLocallyOn402: boolean; error?: string; status?: number }> {
  const dirty = new Set(keys);
  const syncRes = await persistChanges(state, dirty);
  if (isD1ProxyConfigured() && !syncRes.ok) {
    // Tetap simpan ke snapshot lokal agar UI tidak macet saat D1 sedang gangguan sementara.
    pruneCollectionsForStorageQuota(state, dirty);
    writeStateToLocalStorage(state);
    console.warn(`[D1] ${actionLabel} disimpan ke snapshot lokal:`, syncRes.error);
    return { ok: true, savedLocallyOn402: true, status: syncRes.status, error: syncRes.error };
  }
  return { ok: true, savedLocallyOn402: false };
}

// =========================================================================
// SHARED USER, RBAC, SCOPING & LIBURAN EVALUATION HELPERS
// =========================================================================

/**
 * Mengonversi StoredUserRecord menjadi UserAccount publik.
 * Catatan: authenticatedRole dipertahankan opsional sesuai perilaku yang sudah ada.
 */
export function toPublicUser(u: StoredUserRecord, state?: PortalStoreState): UserAccount {
  const {
    passwordHash: _omittedHash,
    activationCode: _omittedCode,
    mustChangePassword: _omittedMust,
    lastLoginAt: _omittedLast,
    passwordResetRequest: _omittedResetReq,
    ...publicUser
  } = u;
  let roles = getUserRoles(publicUser);
  let pengurusTasks = extractValidPengurusTasks(publicUser.pengurusTasks);
  if (
    state &&
    roles.some((r) => r === 'dewan_pengasuh' || r === 'pengurus' || r === 'asatidz') &&
    ((!Array.isArray(publicUser.roles) || publicUser.roles.length === 0) ||
      pengurusTasks.length === 0)
  ) {
    const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
    const matchedStaff = state.staff.find(
      (st) =>
        st.linkedUserId === publicUser.id ||
        normalizeId(st.nip) === normalizeId(publicUser.kodeIdentitas)
    );
    if (matchedStaff) {
      if (!Array.isArray(publicUser.roles) || publicUser.roles.length === 0) {
        roles = getStaffRanahList(matchedStaff);
      }
      if (pengurusTasks.length === 0) {
        pengurusTasks = extractValidPengurusTasks(matchedStaff.pengurusTasks);
      }
    }
  }
  const linkedSantriFoto =
    !publicUser.fotoUrl && publicUser.role === 'santri' && publicUser.santriId && state
      ? state.santri.find((s) => s.id === publicUser.santriId)?.fotoUrl
      : undefined;
  const resolvedFotoUrl = publicUser.fotoUrl || linkedSantriFoto || undefined;
  const kitabDiampuIds = Array.isArray(publicUser.kitabDiampuIds)
    ? publicUser.kitabDiampuIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
    : undefined;
  const linkedSantriSet = new Set<string>();
  if (typeof publicUser.santriId === 'string' && publicUser.santriId.trim()) {
    linkedSantriSet.add(publicUser.santriId.trim());
  }
  if (Array.isArray(publicUser.anakIds)) {
    for (const aid of publicUser.anakIds) {
      if (typeof aid === 'string' && aid.trim()) {
        linkedSantriSet.add(aid.trim());
      }
    }
  }
  if (Array.isArray(publicUser.santriIds)) {
    for (const sid of publicUser.santriIds) {
      if (typeof sid === 'string' && sid.trim()) {
        linkedSantriSet.add(sid.trim());
      }
    }
  }
  if (Array.isArray(publicUser.linkedSantriIds)) {
    for (const lid of publicUser.linkedSantriIds) {
      if (typeof lid === 'string' && lid.trim()) {
        linkedSantriSet.add(lid.trim());
      }
    }
  }
  if (roles.includes('santri') && typeof publicUser.kodeIdentitas === 'string' && publicUser.kodeIdentitas.trim()) {
    linkedSantriSet.add(publicUser.kodeIdentitas.trim());
  }
  if (state && linkedSantriSet.size > 0) {
    for (const sid of Array.from(linkedSantriSet)) {
      const matchedSantri = state.santri.find((s) => s.id === sid || s.nis === sid);
      if (matchedSantri) {
        if (matchedSantri.id) linkedSantriSet.add(matchedSantri.id);
        if (matchedSantri.nis) linkedSantriSet.add(matchedSantri.nis);
      }
    }
  }
  const linkedSantriIds = Array.from(linkedSantriSet);
  const canonicalWaliChildIds = roles.includes('wali_santri')
    ? Array.from(
        new Set(
          [
            ...(Array.isArray(publicUser.anakIds) ? publicUser.anakIds : []),
            ...(Array.isArray(publicUser.santriIds) ? publicUser.santriIds : []),
            ...(publicUser.santriId ? [publicUser.santriId] : []),
          ]
            .filter((id): id is string => typeof id === 'string' && id.trim() !== '')
            .map((id) => id.trim())
        )
      )
    : undefined;
  return {
    ...publicUser,
    roles,
    ...(resolvedFotoUrl ? { fotoUrl: resolvedFotoUrl } : { fotoUrl: undefined }),
    ...(kitabDiampuIds && kitabDiampuIds.length > 0 ? { kitabDiampuIds } : {}),
    ...(pengurusTasks.length > 0 ? { pengurusTasks } : {}),
    ...(canonicalWaliChildIds && canonicalWaliChildIds.length > 0
      ? { anakIds: canonicalWaliChildIds, santriIds: canonicalWaliChildIds }
      : {}),
    ...(linkedSantriIds.length > 0 ? { linkedSantriIds } : {}),
  };
}

export function findUserById(state: PortalStoreState, id: string): UserAccount | undefined {
  const found = state.users.find((u) => u.id === id);
  return found ? toPublicUser(found, state) : undefined;
}

export function getEvaluatedModeLiburan(
  state: PortalStoreState,
  todayOverride?: string
): { config: ModeLiburanConfig; autoDisabled: boolean } {
  const today =
    todayOverride && /^\d{4}-\d{2}-\d{2}$/.test(todayOverride)
      ? todayOverride
      : getJakartaTodayDate();
  const isUnsyncedDefault =
    !modeLiburanHydratedFromD1 && isDefaultUnsyncedModeLiburan(state.modeLiburan);
  let autoDisabled = false;

  if (
    !isUnsyncedDefault &&
    state.modeLiburan.aktif &&
    today > state.modeLiburan.tanggalBerakhir
  ) {
    state.modeLiburan.aktif = false;
    autoDisabled = true;
  }

  const activeSantri = state.santri.filter((s) => s.status === 'aktif');
  let peserta: SantriRecord[] = [];
  switch (state.modeLiburan.kelompokTipe) {
    case 'semua_aktif':
      peserta = activeSantri;
      break;
    case 'putra':
      peserta = activeSantri.filter((s) => s.jenisKelamin === 'Putra');
      break;
    case 'putri':
      peserta = activeSantri.filter((s) => s.jenisKelamin === 'Putri');
      break;
    case 'asrama':
      peserta = activeSantri.filter((s) => s.asrama === state.modeLiburan.asramaTarget);
      break;
    case 'pilihan':
      peserta = activeSantri.filter((s) =>
        state.modeLiburan.santriIdsPilihan.includes(s.id)
      );
      break;
  }

  let statusEfektif: ModeLiburanConfig['statusEfektif'] = 'nonaktif';
  if (isUnsyncedDefault) {
    statusEfektif = 'belum_tersinkron';
  } else if (autoDisabled || today > state.modeLiburan.tanggalBerakhir) {
    statusEfektif = 'berakhir';
  } else if (state.modeLiburan.aktif) {
    statusEfektif = today < state.modeLiburan.tanggalMulai ? 'terjadwal' : 'aktif';
  }

  return {
    autoDisabled,
    config: {
      ...state.modeLiburan,
      statusEfektif,
      autoNonaktifKarenaBerakhir:
        !isUnsyncedDefault && (autoDisabled || today > state.modeLiburan.tanggalBerakhir),
      configSynced: modeLiburanHydratedFromD1,
      pesertaSantriIds: peserta.map((s) => s.id),
    },
  };
}

export function getScopedSantriIds(user: UserAccount): string[] | null {
  if (user.role === 'santri') {
    return user.santriId ? [user.santriId] : [];
  }
  if (user.role === 'wali_santri') {
    const ids = new Set<string>([
      ...(user.anakIds ?? []),
      ...(user.santriIds ?? []),
      ...(user.linkedSantriIds ?? []),
    ]);
    if (user.santriId) ids.add(user.santriId);
    return Array.from(ids);
  }
  return null;
}

export type PengurusCapability =
  | 'keamanan_izin'
  | 'rekomendasi_izin'
  | 'poin_disiplin'
  | 'mode_liburan'
  | 'kas_utama'
  | 'kas_santri'
  | 'psb_admin'
  | 'manajemen_akun'
  | 'umum';

export function resolvePengurusCapabilities(user: UserAccount): Set<PengurusCapability> | null {
  if (!userHasRole(user, 'pengurus')) return null;
  if (
    isTrueSuperadminAccount(user) ||
    userHasRole(user, 'superadmin') ||
    user.kodeIdentitas === 'SA-001' ||
    user.id === 'usr-superadmin-01'
  ) {
    return null;
  }
  const tasks = extractValidPengurusTasks(user.pengurusTasks);
  // Kompatibilitas mundur: akun Pengurus lama tanpa pengurusTasks memperoleh akses operasional umum default,
  // namun wewenang Keuangan/Kas tetap dibatasi khusus untuk Superadmin atau Bendahara.
  if (tasks.length === 0) {
    const legacyCaps = new Set<PengurusCapability>([
      'keamanan_izin',
      'rekomendasi_izin',
      'poin_disiplin',
      'mode_liburan',
      'psb_admin',
      'manajemen_akun',
      'umum',
    ]);
    if (hasBendaharaUtamaAuthority(user)) {
      legacyCaps.add('kas_utama');
    }
    if (hasBendaharaKasSantriAuthority(user)) {
      legacyCaps.add('kas_santri');
    }
    return legacyCaps;
  }
  const caps = new Set<PengurusCapability>(['umum']);
  if (tasks.includes('keamanan_gerbang')) {
    caps.add('keamanan_izin');
    caps.add('rekomendasi_izin');
    caps.add('poin_disiplin');
    caps.add('mode_liburan');
  }
  if (tasks.includes('keuangan_bendahara')) {
    if (hasBendaharaKasSantriAuthority(user)) {
      caps.add('kas_santri');
    }
    if (hasBendaharaUtamaAuthority(user)) {
      caps.add('kas_utama');
    }
  }
  if (tasks.includes('kesantrian_asrama')) {
    caps.add('rekomendasi_izin');
    caps.add('poin_disiplin');
  }
  if (tasks.includes('sekretaris_psb')) {
    caps.add('psb_admin');
    caps.add('manajemen_akun');
  }
  return caps;
}

export function hasPengurusCapability(user: UserAccount, cap: PengurusCapability): boolean {
  const caps = resolvePengurusCapabilities(user);
  if (caps === null) return true;
  return caps.has(cap);
}

/**
 * Memvalidasi sesi aktif dan mengembalikan UserAccount publik.
 * Catatan: authenticatedRole dipertahankan opsional sesuai perilaku RBAC yang sudah ada.
 */
export function requireAuth(state: PortalStoreState, token: string | null): UserAccount {
  if (!token) {
    throw new BackendHttpError('Sesi tidak ditemukan. Silakan masuk terlebih dahulu.', 401);
  }
  const payload = verifySessionToken(token);
  if (!payload) {
    throw new BackendHttpError(
      'Sesi telah berakhir atau tidak valid. Silakan login kembali.',
      401
    );
  }
  const user = findUserById(state, payload.userId);
  if (!user || user.isActive === false) {
    throw new BackendHttpError('Akun pengguna tidak aktif atau tidak ditemukan.', 401);
  }
  if (user.role !== payload.role) {
    revokeSessionToken(token);
    throw new BackendHttpError('Hak akses akun berubah. Silakan login kembali.', 401);
  }
  return user;
}

export function requireRole(user: UserAccount, allowedRoles: UserRole[]): void {
  if (isTrueSuperadminAccount(user)) return;
  const roles = getUserRoles(user);
  if (!roles.some((r) => allowedRoles.includes(r))) {
    throw new BackendHttpError(
      'Akses ditolak. Peran akun Anda tidak memiliki kewenangan pada sumber daya ini.',
      403
    );
  }
}
