import { hashPasswordBrowser, verifyPasswordBrowser } from './clientCrypto';
import { fetchMatchedDeviceTokensForRoles } from '../utils/pushNotifications';
import {
  COLLECTION_KEYS,
  createDefaultRaporConfig,
  createDefaultSeedData,
  createDefaultTickerConfig,
  getJakartaNowIso,
  getJakartaTodayDate,
  type CollectionKey,
  type PasswordResetRequestRecord,
  type PortalStoreState,
  type StoredUserRecord,
} from './defaultSeedData';
import {
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  getSupabaseClient,
  isSupabaseConfigured as isClientSupabaseConfigured,
} from './supabaseClient';

import {
  computeLiburanPercentage,
  evaluateLiburanItemTimeWindow,
  formatTidakDilaksanakanCatatan,
  formatUzurDayCatatan,
  getJakartaTimePartsFromEpoch,
  isIbadahKhususForUzur,
  parseLiburanItemCatatan,
  parseServerWibIsoToEpochMs,
  parseUzurDayCatatan,
  TIDAK_DILAKSANAKAN_REASONS,
  UZUR_SENTINEL_KEGIATAN_ID,
  type JakartaTimeParts,
  type TidakDilaksanakanReason,
} from '../components/liburan/liburanTimeValidation';

const SUPABASE_REST_URL = `${SUPABASE_URL}/rest/v1/portal_collections`;
const SUPABASE_API_KEY = SUPABASE_ANON_KEY;

export const REALTIME_SYNC_EVENT = 'alhikam:realtime-sync';

function isSupabaseConfigured(): boolean {
  return isClientSupabaseConfigured() && Boolean(SUPABASE_REST_URL && SUPABASE_API_KEY);
}

async function fetchWithShortTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 3000
): Promise<Response | null> {
  if (typeof fetch !== 'function') return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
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

function extractHttpDateEpochMs(res: Response | null): number | null {
  if (!res) return null;
  const dateHeader = res.headers.get('date');
  if (!dateHeader) return null;
  const parsed = Date.parse(dateHeader);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Fetches verified server time (converted strictly to WIB / UTC+7).
 * Never trusts the local device clock for checklist save validation.
 */
async function fetchVerifiedServerWibTime(): Promise<JakartaTimeParts | null> {
  const isBrowser = typeof window !== 'undefined';

  // 1. Primary: Express /api/liburan/server-time (same-origin)
  if (isBrowser) {
    const apiRes = await fetchWithShortTimeout('/api/liburan/server-time', { method: 'GET' });
    if (apiRes) {
      const contentType = apiRes.headers.get('content-type') || '';
      if (apiRes.ok && contentType.includes('application/json')) {
        try {
          const data = (await apiRes.json()) as { nowIso?: string };
          const isoEpoch = parseServerWibIsoToEpochMs(data?.nowIso);
          if (isoEpoch !== null) {
            return getJakartaTimePartsFromEpoch(isoEpoch);
          }
        } catch {
          // fall through to HTTP Date header
        }
      }
      const apiHeaderEpoch = extractHttpDateEpochMs(apiRes);
      if (apiHeaderEpoch !== null) {
        return getJakartaTimePartsFromEpoch(apiHeaderEpoch);
      }
    }

    // 2. Fallback: Same-origin HTTP Date header (works on Vercel/CDN edge even without Express)
    const headRes = await fetchWithShortTimeout('/', { method: 'HEAD' });
    const headEpoch = extractHttpDateEpochMs(headRes);
    if (headEpoch !== null) {
      return getJakartaTimePartsFromEpoch(headEpoch);
    }
  }

  // 3. Fallback: Supabase REST HTTP Date header
  if (isSupabaseConfigured()) {
    const sbHeaders: Record<string, string> = { apikey: SUPABASE_API_KEY };
    if (SUPABASE_API_KEY.startsWith('eyJ')) {
      sbHeaders['Authorization'] = `Bearer ${SUPABASE_API_KEY}`;
    }
    const sbRes = await fetchWithShortTimeout(
      `${SUPABASE_REST_URL}?select=key&limit=1`,
      { method: 'HEAD', headers: sbHeaders }
    );
    const sbEpoch = extractHttpDateEpochMs(sbRes);
    if (sbEpoch !== null) {
      return getJakartaTimePartsFromEpoch(sbEpoch);
    }
  }

  return null;
}
import {
  jadwalBelongsToKelas,
  kamarBelongsToDaerah,
  kelasBelongsToJenjang,
  normalizeRefId,
  normalizeTextKey,
  santriBelongsToDaerah,
  santriBelongsToKamar,
  santriBelongsToKelas,
} from '../shared/relations';
import {
  PENGURUS_BIDANG_OPTIONS,
  extractValidPengurusTasks,
  extractValidStaffRanahList,
  getStaffRanahList,
  getUserRoles,
  hasBendaharaKasSantriAuthority,
  hasBendaharaUtamaAuthority,
  hasProtectedLeadershipRole,
  isAdminPembantuActor,
  isStaffRanah,
  isTrueSuperadminAccount,
  normalizeTahfidzStatus,
  normalizeTargetJuzValue,
  resolveStaffGolongan,
  userHasRole,
  type TahfidzStatus,
  type AbsensiRecord,
  type AdminAccountView,
  type AuditLogRecord,
  type HafalanRecord,
  type JadwalPelajaranItem,
  type JenjangRecord,
  type KasRecord,
  type KasSantriRecord,
  type KebijakanRecord,
  type KedisiplinanRecord,
  type KegiatanRumahItem,
  type KelasRecord,
  type KelompokLiburanTipe,
  type LaporanPembelajaranRecord,
  type MataPelajaranRecord,
  type ModeLiburanConfig,
  type MonitoringLiburanResponse,
  type NilaiRecord,
  type PemantauanPulangSummary,
  type PemantauanSantriPulangRow,
  type PengumumanRecord,
  type PengumumanTargetRole,
  type PerizinanRecord,
  type RaporConfig,
  type RaporSantriRecord,
  type SantriKegiatanMonitorRow,
  type SantriRecord,
  type SikapRapor,
  type StaffRanah,
  type StaffRecord,
  type TagihanRecord,
  type TickerConfig,
  type TickerCustomItem,
  type TickerFontStyle,
  type TickerSpeed,
  type TickerTextColor,
  type UserAccount,
  type UserRole,
  type VerificationMethod,
} from '../shared/types';

function normalizeRaporConfig(raw: unknown): RaporConfig {
  const base = createDefaultRaporConfig();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<RaporConfig>;
  return {
    namaMadrasah:
      typeof r.namaMadrasah === 'string' && r.namaMadrasah.trim()
        ? r.namaMadrasah.trim()
        : base.namaMadrasah,
    subjudulKop:
      typeof r.subjudulKop === 'string' && r.subjudulKop.trim()
        ? r.subjudulKop.trim()
        : base.subjudulKop,
    alamatKop:
      typeof r.alamatKop === 'string' ? r.alamatKop.trim() : base.alamatKop,
    tahunPelajaran:
      typeof r.tahunPelajaran === 'string' && r.tahunPelajaran.trim()
        ? r.tahunPelajaran.trim()
        : base.tahunPelajaran,
    semester:
      typeof r.semester === 'string' && r.semester.trim()
        ? r.semester.trim()
        : base.semester,
    kotaTanggalTtd:
      typeof r.kotaTanggalTtd === 'string' && r.kotaTanggalTtd.trim()
        ? r.kotaTanggalTtd.trim()
        : base.kotaTanggalTtd,
    kepalaMadrasahNama:
      typeof r.kepalaMadrasahNama === 'string' && r.kepalaMadrasahNama.trim()
        ? r.kepalaMadrasahNama.trim()
        : base.kepalaMadrasahNama,
    kepalaMadrasahNip:
      typeof r.kepalaMadrasahNip === 'string' ? r.kepalaMadrasahNip.trim() : '',
    diperbaruiOleh:
      typeof r.diperbaruiOleh === 'string' && r.diperbaruiOleh.trim()
        ? r.diperbaruiOleh.trim()
        : base.diperbaruiOleh,
    diperbaruiPada:
      typeof r.diperbaruiPada === 'string' && r.diperbaruiPada.trim()
        ? r.diperbaruiPada.trim()
        : base.diperbaruiPada,
  };
}

const VALID_TICKER_COLORS: TickerTextColor[] = [
  '#A7F3D0',
  '#FFFFFF',
  '#FFD700',
  '#00FF88',
  '#00F5FF',
  '#38BDF8',
  'random',
];
const LEGACY_TICKER_COLOR_MAP: Record<string, TickerTextColor> = {
  '#D1FAE5': '#A7F3D0',
  '#D4AF37': '#FFD700',
  '#6EE7B7': '#00FF88',
  '#7DD3FC': '#00F5FF',
};
const VALID_TICKER_FONTS: TickerFontStyle[] = ['modern', 'serif', 'bold', 'italic'];
const VALID_TICKER_SPEEDS: TickerSpeed[] = ['tenang', 'normal', 'cepat'];

function resolveTickerColor(rawColor: unknown, fallbackColor: TickerTextColor): TickerTextColor {
  if (typeof rawColor !== 'string') return fallbackColor;
  const trimmed = rawColor.trim();
  if (trimmed.toLowerCase() === 'random') return 'random';
  const upper = trimmed.toUpperCase();
  if (upper in LEGACY_TICKER_COLOR_MAP) return LEGACY_TICKER_COLOR_MAP[upper];
  if (VALID_TICKER_COLORS.includes(upper as TickerTextColor)) return upper as TickerTextColor;
  return fallbackColor;
}

function normalizeTickerConfig(raw: unknown): TickerConfig {
  const fallback = createDefaultTickerConfig();
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Partial<TickerConfig>;
  const textColor = resolveTickerColor(obj.textColor, fallback.textColor);
  const fontStyle = VALID_TICKER_FONTS.includes(obj.fontStyle as TickerFontStyle)
    ? (obj.fontStyle as TickerFontStyle)
    : fallback.fontStyle;
  const speed = VALID_TICKER_SPEEDS.includes(obj.speed as TickerSpeed)
    ? (obj.speed as TickerSpeed)
    : fallback.speed;
  const rawItems = Array.isArray(obj.customItems) ? obj.customItems : fallback.customItems;
  const customItems: TickerCustomItem[] = rawItems
    .filter((item): item is TickerCustomItem => Boolean(item && typeof item.text === 'string'))
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `tck-${idx + 1}`,
      text: item.text.trim().slice(0, 260),
      active: item.active !== false,
      createdAt:
        typeof item.createdAt === 'string' && item.createdAt.trim()
          ? item.createdAt
          : getJakartaNowIso(),
      updatedBy:
        typeof item.updatedBy === 'string' && item.updatedBy.trim()
          ? item.updatedBy
          : 'Dewan Pengasuh',
    }))
    .filter((item) => item.text.length > 0);

  return {
    customItems,
    textColor,
    fontStyle,
    speed,
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? obj.updatedAt
        : fallback.updatedAt,
    updatedBy:
      typeof obj.updatedBy === 'string' && obj.updatedBy.trim()
        ? obj.updatedBy
        : fallback.updatedBy,
  };
}

export class BackendHttpError extends Error {
  public status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function fireAndForgetPushNotification(payload: {
  title: string;
  body: string;
  targetRoles?: string[] | 'semua' | 'ALL';
  targetSantriId?: string;
  targetSantriIds?: string[];
  targetUserIds?: string[];
  url?: string;
}): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return;
  }
  try {
    void (async () => {
      const tokens = await fetchMatchedDeviceTokensForRoles(payload.targetRoles, {
        targetSantriId: payload.targetSantriId,
        targetSantriIds: payload.targetSantriIds,
        targetUserIds: payload.targetUserIds,
      });
      const res = await fetch('/api/send-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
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

const LOCAL_STORAGE_STORE_KEY = 'alhikam_portal_store_v1';
export const PORTAL_LOCAL_STORAGE_KEY = LOCAL_STORAGE_STORE_KEY;

// =========================================================================
// VOLATILE IN-MEMORY SESSION & RATE-LIMIT STATE (NEVER PERSISTED IN STORAGE)
// =========================================================================

const TOKEN_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours
const IDLE_TIMEOUT_MS = 1000 * 60 * 60 * 2; // 2 hours idle timeout
const RATE_LIMIT_WINDOW_MS = 1000 * 60 * 10; // 10 minutes
const MAX_LOGIN_ATTEMPTS = 5;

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

interface AttemptBucket {
  count: number;
  firstAttemptAt: number;
  blockedUntil: number;
}
const loginAttempts = new Map<string, AttemptBucket>();
const publicReadRateMap = new Map<string, { count: number; resetAt: number }>();

function randomHex(byteCount: number): string {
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

function genId(prefix: string): string {
  return `${prefix}-${randomHex(4)}`;
}

function cleanStr(val: unknown, maxLen = 400): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function checkLoginRateLimit(key: string): {
  allowed: boolean;
  retryAfterSeconds: number;
  remainingAttempts: number;
} {
  const now = Date.now();
  const bucket = loginAttempts.get(key);
  if (!bucket) {
    return { allowed: true, retryAfterSeconds: 0, remainingAttempts: MAX_LOGIN_ATTEMPTS };
  }
  if (bucket.blockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((bucket.blockedUntil - now) / 1000),
      remainingAttempts: 0,
    };
  }
  if (now - bucket.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
    loginAttempts.delete(key);
    return { allowed: true, retryAfterSeconds: 0, remainingAttempts: MAX_LOGIN_ATTEMPTS };
  }
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remainingAttempts: Math.max(0, MAX_LOGIN_ATTEMPTS - bucket.count),
  };
}

function recordFailedLogin(key: string): {
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const existing = loginAttempts.get(key);
  let bucket: AttemptBucket;
  if (!existing || now - existing.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
    bucket = { count: 1, firstAttemptAt: now, blockedUntil: 0 };
  } else {
    bucket = { ...existing, count: existing.count + 1 };
  }

  if (bucket.count >= MAX_LOGIN_ATTEMPTS) {
    bucket.blockedUntil = now + RATE_LIMIT_WINDOW_MS;
    loginAttempts.set(key, bucket);
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil(RATE_LIMIT_WINDOW_MS / 1000),
    };
  }

  loginAttempts.set(key, bucket);
  return {
    locked: false,
    remainingAttempts: MAX_LOGIN_ATTEMPTS - bucket.count,
    retryAfterSeconds: 0,
  };
}

function clearFailedLogins(key: string): void {
  loginAttempts.delete(key);
}

const FORGOT_PASSWORD_COOLDOWN_MS = 5 * 60 * 1000; // 5 menit anti-spam per NIS
const FORGOT_PASSWORD_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam
const forgotPasswordCooldownMap = new Map<string, number>();

function generateSixDigitApprovalCode(): string {
  const buf = new Uint32Array(1);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    throw new BackendHttpError('Generator keamanan perangkat tidak tersedia.', 500);
  }
  return String(buf[0] % 1_000_000).padStart(6, '0');
}

function clearFailedLoginsForUser(state: PortalStoreState, target: StoredUserRecord): void {
  const identifiers = new Set<string>();
  if (target.username?.trim()) identifiers.add(target.username.trim().toLowerCase());
  if (target.kodeIdentitas?.trim()) identifiers.add(target.kodeIdentitas.trim().toLowerCase());
  const relatedSantriIds = new Set<string>();
  if (target.santriId) relatedSantriIds.add(target.santriId);
  if (Array.isArray(target.anakIds)) {
    for (const id of target.anakIds) {
      if (id) relatedSantriIds.add(id);
    }
  }
  if (Array.isArray(target.santriIds)) {
    for (const id of target.santriIds) {
      if (id) relatedSantriIds.add(id);
    }
  }
  for (const s of state.santri) {
    if (relatedSantriIds.has(s.id) && s.nis?.trim()) {
      identifiers.add(s.nis.trim().toLowerCase());
    }
  }
  for (const id of identifiers) {
    clearFailedLogins(`santri:client:${id}`);
    clearFailedLogins(`wali:client:${id}`);
    clearFailedLogins(`staf:client:${id}`);
    clearFailedLogins(`forgot-complete:santri:${id}`);
    clearFailedLogins(`forgot-complete:wali_santri:${id}`);
  }
}

function checkPublicReadRateLimit(key: string, maxRequests = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = publicReadRateMap.get(key);
  if (!entry || now > entry.resetAt) {
    publicReadRateMap.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) {
    return false;
  }
  entry.count += 1;
  return true;
}

function createSessionToken(user: UserAccount): string {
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

function verifySessionToken(token: string | null | undefined): {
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

function revokeSessionToken(token: string | null | undefined): void {
  if (!token) return;
  revokedTokens.add(token);
  activeSessions.delete(token);
}

function revokeAllUserSessions(userId: string): void {
  for (const [tok, session] of activeSessions.entries()) {
    if (session.userId === userId) {
      revokedTokens.add(tok);
      activeSessions.delete(tok);
    }
  }
}

// =========================================================================
// STORE HYDRATION & PERSISTENCE (SUPABASE + LOCALSTORAGE FALLBACK)
// =========================================================================

const LOCAL_STORAGE_STORE_OWNER_KEY = 'alhikam_portal_store_owner_v1';

let storeState: PortalStoreState | null = null;
let initPromise: Promise<PortalStoreState> | null = null;
let supabaseReadError: string | null = null;
let lastFullSyncAt = 0;
let lastFullSyncFailureAt = 0;
let activeFullSyncPromise: Promise<{ ok: boolean; error?: string }> | null = null;
const inFlightWriteKeys = new Set<string>();
const lastKeySyncAt = new Map<string, number>();
let storeSessionEpoch = 0;
let activeStoreOwnerId: string | null = null;
let laporanConfirmedCommitSeq = 0;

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
  storeSessionEpoch += 1;
  storeState = null;
  initPromise = null;
  supabaseReadError = null;
  lastFullSyncAt = 0;
  lastFullSyncFailureAt = 0;
  lastKeySyncAt.clear();
  activeFullSyncPromise = null;
  activeFullSyncResultPromise = null;
  inFlightWriteKeys.clear();
  activeStoreOwnerId = null;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(LOCAL_STORAGE_STORE_OWNER_KEY);
    if (isSupabaseConfigured()) {
      window.localStorage.removeItem(LOCAL_STORAGE_STORE_KEY);
    }
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

function readStateFromLocalStorage(): PortalStoreState | null {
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
    normalizeLegacyUsers(merged);
    sanitizeLegacyDefaultTargetJuz(merged);
    return merged;
  } catch {
    return null;
  }
}

function writeStateToLocalStorage(state: PortalStoreState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_STORE_KEY, JSON.stringify(state));
  } catch {
    // Abaikan jika kuota localStorage penuh
  }
}

function formatSupabaseError(err: unknown): string {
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

async function parseSupabaseRestError(res: Response): Promise<string> {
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

function buildSupabaseRestHeaders(extra?: Record<string, string>): Record<string, string> {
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

function isRetryableNetworkFailure(err: unknown): boolean {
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

async function delayMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

const SUPABASE_READ_TIMEOUT_MS = 8_000;

function isAbortOrTimeoutError(err: unknown): boolean {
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

async function fetchSupabaseCollectionRowsResilient(): Promise<{
  ok: boolean;
  rows: Array<{ key?: unknown; data?: unknown }>;
  error?: string;
}> {
  const retryDelays = [250, 650];
  let lastError = 'Koneksi Supabase tidak tersedia.';

  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    const timer = controller
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, SUPABASE_READ_TIMEOUT_MS)
      : null;

    try {
      const response = await fetch(`${SUPABASE_REST_URL}?select=key,data`, {
        method: 'GET',
        cache: 'no-store',
        headers: buildSupabaseRestHeaders(),
        ...(controller ? { signal: controller.signal } : {}),
      });

      if (response.ok) {
        const rows = (await response.json()) as unknown;
        const rowList = Array.isArray(rows)
          ? (rows as Array<{ key?: unknown; data?: unknown }>)
          : [];
        return { ok: true, rows: rowList };
      }

      lastError = await parseSupabaseRestError(response);
      // Hentikan retry berulang & lewati fallback SDK pada timeout/504/5xx
      if (response.status === 408 || response.status >= 500 || response.status !== 429) {
        return { ok: false, rows: [], error: lastError };
      }
    } catch (err) {
      if (timedOut || isAbortOrTimeoutError(err)) {
        lastError = timedOut
          ? 'Batas waktu koneksi Supabase habis (timeout 8 detik).'
          : formatSupabaseError(err);
        return { ok: false, rows: [], error: lastError };
      }
      lastError = formatSupabaseError(err);
      if (!isRetryableNetworkFailure(err) && attempt >= retryDelays.length) {
        break;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (attempt < retryDelays.length) {
      await delayMs(retryDelays[attempt]);
    }
  }

  // Fallback melalui @supabase/supabase-js client resmi jika fetch REST langsung terkendala non-timeout/non-5xx
  try {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('portal_collections')
        .select('key, data');
      if (!error && Array.isArray(data)) {
        return {
          ok: true,
          rows: data as Array<{ key?: unknown; data?: unknown }>,
        };
      }
      if (error) {
        lastError = formatSupabaseError(error);
      }
    }
  } catch (err) {
    lastError = formatSupabaseError(err);
  }

  return { ok: false, rows: [], error: lastError };
}

async function fetchSupabaseCollectionRowsByKeys(
  keys: string[]
): Promise<{
  ok: boolean;
  rows: Array<{ key?: unknown; data?: unknown; updated_at?: unknown }>;
  error?: string;
}> {
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  if (uniqueKeys.length === 0) return { ok: true, rows: [] };

  const filterValue = `(${uniqueKeys.map((k) => encodeURIComponent(k)).join(',')})`;
  const url = `${SUPABASE_REST_URL}?select=key,data,updated_at&key=in.${filterValue}`;
  const retryDelays = [200, 500];
  let lastError = 'Koneksi Supabase tidak tersedia.';

  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    const timer = controller
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, SUPABASE_READ_TIMEOUT_MS)
      : null;

    try {
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        headers: buildSupabaseRestHeaders(),
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (response.ok) {
        const rows = (await response.json()) as unknown;
        return {
          ok: true,
          rows: Array.isArray(rows)
            ? (rows as Array<{ key?: unknown; data?: unknown; updated_at?: unknown }>)
            : [],
        };
      }
      lastError = await parseSupabaseRestError(response);
      // Hentikan retry berulang & lewati fallback SDK pada timeout/504/5xx
      if (response.status === 408 || response.status >= 500 || response.status !== 429) {
        return { ok: false, rows: [], error: lastError };
      }
    } catch (err) {
      if (timedOut || isAbortOrTimeoutError(err)) {
        lastError = timedOut
          ? 'Batas waktu koneksi Supabase habis (timeout 8 detik).'
          : formatSupabaseError(err);
        return { ok: false, rows: [], error: lastError };
      }
      lastError = formatSupabaseError(err);
      if (!isRetryableNetworkFailure(err) && attempt >= retryDelays.length) {
        break;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (attempt < retryDelays.length) {
      await delayMs(retryDelays[attempt]);
    }
  }

  try {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('portal_collections')
        .select('key, data, updated_at')
        .in('key', uniqueKeys);
      if (!error && Array.isArray(data)) {
        return {
          ok: true,
          rows: data as Array<{ key?: unknown; data?: unknown; updated_at?: unknown }>,
        };
      }
      if (error) lastError = formatSupabaseError(error);
    }
  } catch (err) {
    lastError = formatSupabaseError(err);
  }

  return { ok: false, rows: [], error: lastError };
}

type LaporanKegiatanRow = PortalStoreState['laporanKegiatanRumah'][number];

function getLaporanNaturalKey(r: Pick<LaporanKegiatanRow, 'santriId' | 'tanggal' | 'kegiatanId'>): string {
  return `${r.santriId}::${r.tanggal}::${r.kegiatanId}`;
}

function parseTimestampEpochSafe(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const parsed = parseServerWibIsoToEpochMs(iso);
  if (parsed !== null) return parsed;
  const fallback = Date.parse(iso);
  return Number.isFinite(fallback) ? fallback : 0;
}

function pickPreferredLaporanRow(
  existing: LaporanKegiatanRow,
  candidate: LaporanKegiatanRow
): LaporanKegiatanRow {
  if (existing.status === 'sudah' && candidate.status !== 'sudah') return existing;
  if (candidate.status === 'sudah' && existing.status !== 'sudah') return candidate;
  const existingTs = parseTimestampEpochSafe(existing.waktuPengisian);
  const candidateTs = parseTimestampEpochSafe(candidate.waktuPengisian);
  if (candidateTs > existingTs) return candidate;
  if (existingTs > candidateTs) return existing;
  if (!existing.catatan && candidate.catatan) return candidate;
  return existing;
}

function normalizeAuditText(val?: string | null): string {
  return (val ?? '').trim().toLowerCase();
}

function isOfficialCancelledByAudit(
  santriNama: string,
  tanggal: string,
  kegiatanNama: string,
  latestSudahIso: string | null,
  auditLogs: AuditLogRecord[]
): boolean {
  if (!Array.isArray(auditLogs) || auditLogs.length === 0) return false;
  const targetExpected = `${santriNama} (${tanggal})`.trim().toLowerCase();
  const markerPrefix = `koreksi manual ${kegiatanNama}:`.toLowerCase();
  let latestEntry: { waktuEpoch: number; isCancel: boolean } | null = null;

  for (const log of auditLogs) {
    if (!log) continue;
    if (
      log.aksi !== 'KOREKSI_CHECKLIST_LIBURAN' &&
      log.aksi !== 'OVERRIDE_CHECKLIST_LIBURAN'
    ) {
      continue;
    }
    if (normalizeAuditText(log.target) !== targetExpected) continue;
    const detailLower = normalizeAuditText(log.detail);
    if (!detailLower.includes(markerPrefix)) continue;

    const isCancel = detailLower.includes('-> tidak dilaksanakan');
    const isRestore = detailLower.includes('-> sudah dilaksanakan');
    if (!isCancel && !isRestore) continue;

    const waktuEpoch = parseTimestampEpochSafe(log.waktu);
    if (!latestEntry || waktuEpoch >= latestEntry.waktuEpoch) {
      latestEntry = { waktuEpoch, isCancel };
    }
  }

  if (!latestEntry || !latestEntry.isCancel) return false;
  const sudahEpoch = parseTimestampEpochSafe(latestSudahIso);
  // Batalkan hanya bila tidak ada centang 'sudah' yang lebih baru dari koreksi pembatalan resmi
  return sudahEpoch <= latestEntry.waktuEpoch;
}

function buildLiburanLogMap(
  logsForDate: LaporanKegiatanRow[],
  santriNama: string,
  tanggal: string,
  kegiatanNameById: Map<string, string>,
  auditLogs: AuditLogRecord[]
): Map<string, LaporanKegiatanRow> {
  const grouped = new Map<string, LaporanKegiatanRow[]>();
  for (const l of logsForDate) {
    const list = grouped.get(l.kegiatanId);
    if (list) list.push(l);
    else grouped.set(l.kegiatanId, [l]);
  }

  const logMap = new Map<string, LaporanKegiatanRow>();
  grouped.forEach((items, kegId) => {
    if (items.length === 1) {
      logMap.set(kegId, items[0]);
      return;
    }

    const sudahItems = items.filter((i) => i.status === 'sudah');
    const belumItems = items.filter((i) => i.status !== 'sudah');
    if (sudahItems.length > 0 && belumItems.length > 0 && kegId !== UZUR_SENTINEL_KEGIATAN_ID) {
      const bestSudah = sudahItems.reduce((acc, cur) => pickPreferredLaporanRow(acc, cur));
      const kegNama = kegiatanNameById.get(kegId) ?? bestSudah.namaKegiatan ?? '';
      if (
        kegNama &&
        isOfficialCancelledByAudit(santriNama, tanggal, kegNama, bestSudah.waktuPengisian, auditLogs)
      ) {
        const bestBelum = belumItems.reduce((acc, cur) => pickPreferredLaporanRow(acc, cur));
        logMap.set(kegId, bestBelum);
        return;
      }
      logMap.set(kegId, bestSudah);
      return;
    }

    const winner = items.reduce((acc, cur) => pickPreferredLaporanRow(acc, cur));
    logMap.set(kegId, winner);
  });

  return logMap;
}

function mergeLaporanDeltaIntoArray(
  serverRowsRaw: unknown,
  delta: LaporanKegiatanRow,
  options: { isAuthorizedCorrection: boolean; isUzurToggle: boolean }
): { mergedRows: LaporanKegiatanRow[]; canonical: LaporanKegiatanRow } {
  const serverRows = Array.isArray(serverRowsRaw)
    ? (serverRowsRaw as LaporanKegiatanRow[])
    : [];
  const targetKey = getLaporanNaturalKey(delta);
  const existingMatches: LaporanKegiatanRow[] = [];
  const otherRows: LaporanKegiatanRow[] = [];

  for (const row of serverRows) {
    if (!row || typeof row !== 'object') continue;
    if (getLaporanNaturalKey(row) === targetKey) {
      existingMatches.push(row);
    } else {
      otherRows.push(row);
    }
  }

  let canonical: LaporanKegiatanRow = { ...delta };
  if (existingMatches.length > 0) {
    const existingBest = existingMatches.reduce((acc, cur) => pickPreferredLaporanRow(acc, cur));
    if (options.isAuthorizedCorrection || options.isUzurToggle) {
      canonical = {
        ...delta,
        id: existingBest.id || delta.id,
        waktuPengisian:
          delta.status === 'sudah'
            ? existingBest.status === 'sudah' && existingBest.waktuPengisian
              ? existingBest.waktuPengisian
              : delta.waktuPengisian
            : delta.waktuPengisian,
      };
    } else if (existingBest.status === 'sudah' && delta.status !== 'sudah') {
      // Cegah status 'belum' menimpa status 'sudah' pada kiriman biasa
      canonical = existingBest;
    } else if (existingBest.status === 'sudah' && delta.status === 'sudah') {
      canonical = {
        ...existingBest,
        waktuPengisian: existingBest.waktuPengisian || delta.waktuPengisian,
      };
    } else {
      canonical = {
        ...delta,
        id: existingBest.id || delta.id,
      };
    }
  }

  const cutoffLiburan = getJakartaTimePartsFromEpoch(Date.now() - 90 * 86_400_000).date;
  const prunedOthers = otherRows.filter((r) => !r.tanggal || r.tanggal >= cutoffLiburan);
  return {
    mergedRows: [canonical, ...prunedOthers],
    canonical,
  };
}

async function persistLaporanKegiatanRumahCas(
  state: PortalStoreState,
  delta: LaporanKegiatanRow,
  options: { isAuthorizedCorrection: boolean; isUzurToggle: boolean }
): Promise<LaporanKegiatanRow> {
  if (!isSupabaseConfigured()) {
    const { mergedRows, canonical } = mergeLaporanDeltaIntoArray(
      state.laporanKegiatanRumah,
      delta,
      options
    );
    state.laporanKegiatanRumah = mergedRows;
    writeStateToLocalStorage(state);
    return canonical;
  }

  const epochAtStart = storeSessionEpoch;
  inFlightWriteKeys.add('laporanKegiatanRumah');
  const maxAttempts = 5;
  let lastError = 'Gagal menyinkronkan laporan kegiatan ke server.';

  try {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const fetchRes = await fetchSupabaseCollectionRowsByKeys(['laporanKegiatanRumah']);
      if (!fetchRes.ok) {
        lastError = fetchRes.error || lastError;
        if (attempt < maxAttempts - 1) {
          await delayMs(120 + Math.floor(Math.random() * 140) + attempt * 120);
          continue;
        }
        break;
      }

      const row = fetchRes.rows.find((r) => r.key === 'laporanKegiatanRumah');
      const serverData = row ? parseRowDataValue(row.data) : [];
      const rowUpdatedAt =
        row && typeof row.updated_at === 'string' && row.updated_at.trim()
          ? row.updated_at.trim()
          : null;

      const { mergedRows, canonical } = mergeLaporanDeltaIntoArray(serverData, delta, options);
      const nextUpdatedAt = new Date().toISOString();

      try {
        if (row && rowUpdatedAt) {
          const patchUrl = `${SUPABASE_REST_URL}?key=eq.laporanKegiatanRumah&updated_at=eq.${encodeURIComponent(
            rowUpdatedAt
          )}`;
          const patchRes = await fetch(patchUrl, {
            method: 'PATCH',
            cache: 'no-store',
            headers: buildSupabaseRestHeaders({
              'Content-Type': 'application/json',
              Prefer: 'return=representation',
            }),
            body: JSON.stringify({
              data: mergedRows,
              updated_at: nextUpdatedAt,
            }),
          });

          if (patchRes.ok) {
            const updatedRows = (await patchRes.json().catch(() => [])) as unknown;
            if (Array.isArray(updatedRows) && updatedRows.length > 0) {
              if (epochAtStart === storeSessionEpoch) {
                laporanConfirmedCommitSeq += 1;
                state.laporanKegiatanRumah = mergedRows;
                lastKeySyncAt.set('laporanKegiatanRumah', Date.now());
                writeStateToLocalStorage(state);
              }
              return canonical;
            }
            // 0 baris ter-update = konflik versi/updated_at -> ambil ulang & gabungkan lagi
            lastError = 'Terjadi simpan bersamaan, mencoba penggabungan ulang...';
          } else {
            lastError = await parseSupabaseRestError(patchRes);
            const retryable =
              patchRes.status === 408 || patchRes.status === 409 || patchRes.status === 429 || patchRes.status >= 500;
            if (!retryable) {
              throw new BackendHttpError(
                `Menyimpan laporan harian liburan gagal disinkronkan ke Supabase: ${lastError}`,
                502
              );
            }
          }
        } else if (row && !rowUpdatedAt) {
          // Row sudah ada tapi tanpa updated_at -> CAS updated_at=is.null tanpa blind overwrite
          const patchNullRes = await fetch(
            `${SUPABASE_REST_URL}?key=eq.laporanKegiatanRumah&updated_at=is.null`,
            {
              method: 'PATCH',
              cache: 'no-store',
              headers: buildSupabaseRestHeaders({
                'Content-Type': 'application/json',
                Prefer: 'return=representation',
              }),
              body: JSON.stringify({
                data: mergedRows,
                updated_at: nextUpdatedAt,
              }),
            }
          );
          if (patchNullRes.ok) {
            const updatedRows = (await patchNullRes.json().catch(() => [])) as unknown;
            if (Array.isArray(updatedRows) && updatedRows.length > 0) {
              if (epochAtStart === storeSessionEpoch) {
                laporanConfirmedCommitSeq += 1;
                state.laporanKegiatanRumah = mergedRows;
                lastKeySyncAt.set('laporanKegiatanRumah', Date.now());
                writeStateToLocalStorage(state);
              }
              return canonical;
            }
            lastError = 'Konflik versi data laporan (updated_at berubah), mencoba ulang...';
          } else {
            lastError = await parseSupabaseRestError(patchNullRes);
            const retryable =
              patchNullRes.status === 408 ||
              patchNullRes.status === 409 ||
              patchNullRes.status === 429 ||
              patchNullRes.status >= 500;
            if (!retryable) {
              throw new BackendHttpError(
                `Menyimpan laporan harian liburan gagal disinkronkan ke Supabase: ${lastError}`,
                502
              );
            }
          }
        } else {
          // Row belum ada -> insert aman dengan on_conflict=key & ignore-duplicates
          const insertRes = await fetch(`${SUPABASE_REST_URL}?on_conflict=key`, {
            method: 'POST',
            cache: 'no-store',
            headers: buildSupabaseRestHeaders({
              'Content-Type': 'application/json',
              Prefer: 'resolution=ignore-duplicates,return=representation',
            }),
            body: JSON.stringify({
              key: 'laporanKegiatanRumah',
              data: mergedRows,
              updated_at: nextUpdatedAt,
            }),
          });
          if (insertRes.ok) {
            const inserted = (await insertRes.json().catch(() => [])) as unknown;
            if (Array.isArray(inserted) && inserted.length > 0) {
              if (epochAtStart === storeSessionEpoch) {
                laporanConfirmedCommitSeq += 1;
                state.laporanKegiatanRumah = mergedRows;
                lastKeySyncAt.set('laporanKegiatanRumah', Date.now());
                writeStateToLocalStorage(state);
              }
              return canonical;
            }
            lastError = 'Konflik inisialisasi data laporan, mencoba ulang...';
          } else {
            lastError = await parseSupabaseRestError(insertRes);
            const retryable =
              insertRes.status === 408 || insertRes.status === 409 || insertRes.status === 429 || insertRes.status >= 500;
            if (!retryable) {
              throw new BackendHttpError(
                `Menyimpan laporan harian liburan gagal disinkronkan ke Supabase: ${lastError}`,
                502
              );
            }
          }
        }
      } catch (err) {
        if (err instanceof BackendHttpError) throw err;
        lastError = formatSupabaseError(err);
      }

      if (attempt < maxAttempts - 1) {
        await delayMs(90 + Math.floor(Math.random() * 160) + attempt * 140);
      }
    }

    throw new BackendHttpError(
      `Menyimpan laporan harian liburan gagal setelah ${maxAttempts} percobaan penggabungan aman: ${lastError}`,
      409
    );
  } finally {
    inFlightWriteKeys.delete('laporanKegiatanRumah');
  }
}

async function persistUsersPatchCas(
  state: PortalStoreState,
  patches: Array<{ id: string } & Partial<StoredUserRecord>>,
  options: { maxAttempts?: number; actionLabel?: string } = {}
): Promise<StoredUserRecord[]> {
  const maxAttempts = options.maxAttempts ?? 5;
  const actionLabel = options.actionLabel ?? 'Menyimpan perubahan akun';

  if (!isSupabaseConfigured()) {
    const updatedList: StoredUserRecord[] = [];
    for (const patch of patches) {
      const idx = state.users.findIndex((u) => u.id === patch.id);
      if (idx < 0) {
        throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
      }
      const nextRec: StoredUserRecord = {
        ...state.users[idx],
        ...cloneCollectionValue(patch),
      };
      state.users[idx] = nextRec;
      updatedList.push(nextRec);
    }
    writeStateToLocalStorage(state);
    return updatedList;
  }

  const epochAtStart = storeSessionEpoch;
  inFlightWriteKeys.add('users');
  let lastError = 'Gagal menyinkronkan perubahan akun ke server.';

  try {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const fetchRes = await fetchSupabaseCollectionRowsByKeys(['users']);
      if (!fetchRes.ok) {
        lastError = fetchRes.error || lastError;
        if (attempt < maxAttempts - 1) {
          await delayMs(120 + Math.floor(Math.random() * 140) + attempt * 120);
          continue;
        }
        break;
      }

      const row = fetchRes.rows.find((r) => r.key === 'users');
      const serverData = row ? parseRowDataValue(row.data) : [];
      const serverUsers = Array.isArray(serverData) ? (serverData as StoredUserRecord[]) : [];
      const rowUpdatedAt =
        row && typeof row.updated_at === 'string' && row.updated_at.trim()
          ? row.updated_at.trim()
          : null;

      const mergedUsers = serverUsers.map((u) => cloneCollectionValue(u));
      const updatedTargets: StoredUserRecord[] = [];
      for (const patch of patches) {
        const idx = mergedUsers.findIndex((u) => u && u.id === patch.id);
        if (idx < 0) {
          throw new BackendHttpError('Akun pengguna tidak ditemukan di server.', 404);
        }
        const mergedRecord: StoredUserRecord = {
          ...mergedUsers[idx],
          ...cloneCollectionValue(patch),
        };
        mergedUsers[idx] = mergedRecord;
        updatedTargets.push(mergedRecord);
      }

      const nextUpdatedAt = new Date().toISOString();
      try {
        if (row) {
          const casFilter = rowUpdatedAt
            ? `updated_at=eq.${encodeURIComponent(rowUpdatedAt)}`
            : 'updated_at=is.null';
          const patchRes = await fetch(`${SUPABASE_REST_URL}?key=eq.users&${casFilter}`, {
            method: 'PATCH',
            cache: 'no-store',
            headers: buildSupabaseRestHeaders({
              'Content-Type': 'application/json',
              Prefer: 'return=representation',
            }),
            body: JSON.stringify({ data: mergedUsers, updated_at: nextUpdatedAt }),
          });
          if (patchRes.ok) {
            const updatedRows = (await patchRes.json().catch(() => [])) as unknown;
            if (Array.isArray(updatedRows) && updatedRows.length > 0) {
              if (epochAtStart === storeSessionEpoch) {
                state.users = mergedUsers;
                lastKeySyncAt.set('users', Date.now());
                writeStateToLocalStorage(state);
              }
              return updatedTargets;
            }
            lastError = 'Terjadi pembaruan akun bersamaan, mencoba penggabungan ulang...';
          } else {
            lastError = await parseSupabaseRestError(patchRes);
            const retryable =
              patchRes.status === 408 ||
              patchRes.status === 409 ||
              patchRes.status === 429 ||
              patchRes.status >= 500;
            if (!retryable) {
              throw new BackendHttpError(
                `${actionLabel} gagal disinkronkan ke Supabase: ${lastError}`,
                502
              );
            }
          }
        } else {
          const postRes = await fetch(SUPABASE_REST_URL, {
            method: 'POST',
            cache: 'no-store',
            headers: buildSupabaseRestHeaders({
              'Content-Type': 'application/json',
              Prefer: 'resolution=ignore-duplicates,return=representation',
            }),
            body: JSON.stringify({ key: 'users', data: mergedUsers, updated_at: nextUpdatedAt }),
          });
          if (postRes.ok) {
            const inserted = (await postRes.json().catch(() => [])) as unknown;
            if (Array.isArray(inserted) && inserted.length > 0) {
              if (epochAtStart === storeSessionEpoch) {
                state.users = mergedUsers;
                lastKeySyncAt.set('users', Date.now());
                writeStateToLocalStorage(state);
              }
              return updatedTargets;
            }
            lastError = 'Konflik inisialisasi koleksi akun, mencoba ulang...';
          } else {
            lastError = await parseSupabaseRestError(postRes);
            const retryable =
              postRes.status === 408 ||
              postRes.status === 409 ||
              postRes.status === 429 ||
              postRes.status >= 500;
            if (!retryable) {
              throw new BackendHttpError(
                `${actionLabel} gagal disinkronkan ke Supabase: ${lastError}`,
                502
              );
            }
          }
        }
      } catch (err) {
        if (err instanceof BackendHttpError) throw err;
        lastError = formatSupabaseError(err);
      }

      if (attempt < maxAttempts - 1) {
        await delayMs(90 + Math.floor(Math.random() * 160) + attempt * 140);
      }
    }

    throw new BackendHttpError(
      `${actionLabel} gagal setelah ${maxAttempts} percobaan penggabungan aman: ${lastError}`,
      409
    );
  } finally {
    inFlightWriteKeys.delete('users');
  }
}

async function persistAuditLogEntryCas(
  state: PortalStoreState,
  entry: AuditLogRecord,
  options: { throwOnError?: boolean } = {}
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured()) {
    state.auditLogs.unshift(entry);
    if (state.auditLogs.length > 200) state.auditLogs.length = 200;
    writeStateToLocalStorage(state);
    return { ok: true };
  }

  const epochAtStart = storeSessionEpoch;
  const maxAttempts = 5;
  let lastError = 'Gagal menyimpan audit log ke Supabase.';
  inFlightWriteKeys.add('auditLogs');
  try {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const fetchRes = await fetchSupabaseCollectionRowsByKeys(['auditLogs']);
      if (!fetchRes.ok) {
        lastError = fetchRes.error || lastError;
        if (attempt < maxAttempts - 1) {
          await delayMs(100 + Math.floor(Math.random() * 120) + attempt * 120);
          continue;
        }
        break;
      }
      const row = fetchRes.rows.find((r) => r.key === 'auditLogs');
      const existing = row ? parseRowDataValue(row.data) : [];
      const currentList = Array.isArray(existing) ? (existing as AuditLogRecord[]) : [];
      const merged = currentList.some((l) => l && l.id === entry.id)
        ? currentList
        : [entry, ...currentList].slice(0, 200);
      const rowUpdatedAt =
        row && typeof row.updated_at === 'string' && row.updated_at.trim()
          ? row.updated_at.trim()
          : null;
      const nextUpdatedAt = new Date().toISOString();

      try {
        if (row) {
          const casFilter = rowUpdatedAt
            ? `updated_at=eq.${encodeURIComponent(rowUpdatedAt)}`
            : 'updated_at=is.null';
          const patchRes = await fetch(`${SUPABASE_REST_URL}?key=eq.auditLogs&${casFilter}`, {
            method: 'PATCH',
            cache: 'no-store',
            headers: buildSupabaseRestHeaders({
              'Content-Type': 'application/json',
              Prefer: 'return=representation',
            }),
            body: JSON.stringify({ data: merged, updated_at: nextUpdatedAt }),
          });
          if (patchRes.ok) {
            const updatedRows = (await patchRes.json().catch(() => [])) as unknown;
            if (Array.isArray(updatedRows) && updatedRows.length > 0) {
              if (epochAtStart === storeSessionEpoch) {
                state.auditLogs = merged;
                lastKeySyncAt.set('auditLogs', Date.now());
                writeStateToLocalStorage(state);
              }
              return { ok: true };
            }
            lastError = 'Konflik versi audit log (updated_at berubah).';
          } else {
            lastError = await parseSupabaseRestError(patchRes);
            const retryable =
              patchRes.status === 408 ||
              patchRes.status === 409 ||
              patchRes.status === 429 ||
              patchRes.status >= 500;
            if (!retryable) {
              console.error('[AuditLog] Gagal menulis auditLogs secara CAS:', {
                aksi: entry.aksi,
                status: patchRes.status,
                error: lastError,
              });
              if (options.throwOnError) {
                throw new BackendHttpError(`Gagal menyimpan audit log ke Supabase: ${lastError}`, 502);
              }
              return { ok: false, error: lastError };
            }
          }
        } else {
          const postRes = await fetch(SUPABASE_REST_URL, {
            method: 'POST',
            cache: 'no-store',
            headers: buildSupabaseRestHeaders({
              'Content-Type': 'application/json',
              Prefer: 'resolution=ignore-duplicates,return=representation',
            }),
            body: JSON.stringify({ key: 'auditLogs', data: merged, updated_at: nextUpdatedAt }),
          });
          if (postRes.ok) {
            const inserted = (await postRes.json().catch(() => [])) as unknown;
            if (Array.isArray(inserted) && inserted.length > 0) {
              if (epochAtStart === storeSessionEpoch) {
                state.auditLogs = merged;
                lastKeySyncAt.set('auditLogs', Date.now());
                writeStateToLocalStorage(state);
              }
              return { ok: true };
            }
            lastError = 'Konflik inisialisasi audit log.';
          } else {
            lastError = await parseSupabaseRestError(postRes);
            const retryable =
              postRes.status === 408 ||
              postRes.status === 409 ||
              postRes.status === 429 ||
              postRes.status >= 500;
            if (!retryable) {
              console.error('[AuditLog] Gagal menginisialisasi auditLogs secara CAS:', {
                aksi: entry.aksi,
                status: postRes.status,
                error: lastError,
              });
              if (options.throwOnError) {
                throw new BackendHttpError(`Gagal menyimpan audit log ke Supabase: ${lastError}`, 502);
              }
              return { ok: false, error: lastError };
            }
          }
        }
      } catch (err) {
        if (err instanceof BackendHttpError) throw err;
        lastError = formatSupabaseError(err);
      }
      if (attempt < maxAttempts - 1) {
        await delayMs(90 + Math.floor(Math.random() * 140) + attempt * 120);
      }
    }

    console.error('[AuditLog] Gagal menyimpan auditLogs setelah retry CAS:', {
      aksi: entry.aksi,
      target: entry.target,
      attempts: maxAttempts,
      error: lastError,
    });
    if (options.throwOnError) {
      throw new BackendHttpError(
        `Gagal menyimpan audit log setelah ${maxAttempts} percobaan penggabungan aman: ${lastError}`,
        409
      );
    }
    return { ok: false, error: lastError };
  } finally {
    inFlightWriteKeys.delete('auditLogs');
  }
}

async function syncKeysToSupabase(
  state: PortalStoreState,
  keys: Iterable<string>
): Promise<{ ok: boolean; error?: string }> {
  const uniqueKeys = Array.from(new Set(keys));
  if (uniqueKeys.length === 0) return { ok: true };

  for (const k of uniqueKeys) inFlightWriteKeys.add(k);
  const nowIso = new Date().toISOString();
  const payload = uniqueKeys.map((key) => ({
    key,
    data:
      key === 'system_meta'
        ? { claimedPasscodeHash: state.claimedPasscodeHash }
        : (state as unknown as Record<string, unknown>)[key],
    updated_at: nowIso,
  }));

  const retryDelays = [250, 600];
  let lastError = 'Koneksi Supabase tidak tersedia.';

  try {
    for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
      try {
        const response = await fetch(`${SUPABASE_REST_URL}?on_conflict=key`, {
          method: 'POST',
          cache: 'no-store',
          headers: buildSupabaseRestHeaders({
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=representation',
          }),
          body: JSON.stringify(payload.length === 1 ? payload[0] : payload),
        });
        if (response.ok) {
          return { ok: true };
        }
        lastError = await parseSupabaseRestError(response);
        const retryableStatus = response.status === 408 || response.status === 429 || response.status >= 500;
        if (!retryableStatus) {
          console.warn('[Supabase] Menyimpan ke cache lokal (upsert gagal):', lastError);
          return { ok: false, error: lastError };
        }
      } catch (err) {
        lastError = formatSupabaseError(err);
      }

      if (attempt < retryDelays.length) {
        await delayMs(retryDelays[attempt]);
      }
    }

    try {
      const supabase = getSupabaseClient();
      if (supabase) {
        const { error } = await supabase
          .from('portal_collections')
          .upsert(payload, { onConflict: 'key' });
        if (!error) {
          return { ok: true };
        }
        lastError = formatSupabaseError(error);
      }
    } catch (err) {
      lastError = formatSupabaseError(err);
    }

    console.warn('[Supabase] Koneksi tidak tersedia, perubahan tersimpan di localStorage:', lastError);
    return { ok: false, error: lastError };
  } finally {
    for (const k of uniqueKeys) inFlightWriteKeys.delete(k);
  }
}

function pruneCollectionsForStorageQuota(
  state: PortalStoreState,
  dirtyKeys: Set<string>
): void {
  const nowMs = Date.now();
  const daysToMs = (d: number) => d * 86_400_000;

  if (Array.isArray(state.auditLogs) && state.auditLogs.length > 200) {
    state.auditLogs.length = 200;
    dirtyKeys.add('auditLogs');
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

function ensureSuperadminExists(state: PortalStoreState): boolean {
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

function parseRowDataValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function normalizeLegacyUsers(state: PortalStoreState): boolean {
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

function sanitizeLegacyDefaultTargetJuz(state: PortalStoreState): boolean {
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

function applyRowsToStoreState(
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
    } else if ((COLLECTION_KEYS as readonly string[]).includes(key) && parsedData != null) {
      (state as unknown as Record<string, unknown>)[key] = parsedData;
    } else if (key === 'spp' && !seenKeys.has('tagihan') && Array.isArray(parsedData)) {
      if (!(skipInFlight && inFlightWriteKeys.has('tagihan'))) {
        state.tagihan = parsedData as TagihanRecord[];
      }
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

async function refreshCollectionsFromSupabase(
  state: PortalStoreState,
  keys: string[],
  throwOnError = false
): Promise<{ ok: boolean; rowCount: number; error?: string }> {
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  if (uniqueKeys.length === 0) return { ok: true, rowCount: 0 };

  const epochAtStart = storeSessionEpoch;
  const laporanSeqAtStart = laporanConfirmedCommitSeq;
  const res = await fetchSupabaseCollectionRowsByKeys(uniqueKeys);
  if (!res.ok) {
    supabaseReadError = res.error || 'Koneksi Supabase tidak tersedia.';
    if (throwOnError) {
      throw new BackendHttpError(`Gagal membaca data dari Supabase: ${supabaseReadError}`, 502);
    }
    return { ok: false, rowCount: 0, error: supabaseReadError };
  }

  if (epochAtStart !== storeSessionEpoch) {
    return { ok: true, rowCount: 0 };
  }

  const rowsToApply =
    laporanConfirmedCommitSeq !== laporanSeqAtStart
      ? res.rows.filter((r) => r.key !== 'laporanKegiatanRumah')
      : res.rows;

  supabaseReadError = null;
  if (rowsToApply.length > 0) {
    applyRowsToStoreState(state, rowsToApply, uniqueKeys.includes('users'), true);
    const now = Date.now();
    for (const r of rowsToApply) {
      if (typeof r.key === 'string' && r.key && !inFlightWriteKeys.has(r.key)) {
        lastKeySyncAt.set(r.key, now);
      }
    }
  }
  return { ok: true, rowCount: rowsToApply.length };
}

async function fetchAllCollectionsFromSupabase(
  state: PortalStoreState,
  throwOnError = false
): Promise<{ ok: boolean; rowCount: number; error?: string }> {
  const epochAtStart = storeSessionEpoch;
  const laporanSeqAtStart = laporanConfirmedCommitSeq;
  const res = await fetchSupabaseCollectionRowsResilient();
  if (!res.ok) {
    lastFullSyncFailureAt = Date.now();
    supabaseReadError = res.error || 'Koneksi Supabase tidak tersedia.';
    if (throwOnError) {
      throw new BackendHttpError(`Gagal membaca data dari Supabase: ${supabaseReadError}`, 502);
    }
    return { ok: false, rowCount: 0, error: supabaseReadError };
  }

  lastFullSyncFailureAt = 0;
  supabaseReadError = null;
  if (res.rows.length > 0 && epochAtStart === storeSessionEpoch) {
    const rowsToApply =
      laporanConfirmedCommitSeq !== laporanSeqAtStart
        ? res.rows.filter((r) => r.key !== 'laporanKegiatanRumah')
        : res.rows;
    if (rowsToApply.length > 0) {
      applyRowsToStoreState(state, rowsToApply, true, true);
    }
    lastFullSyncAt = Date.now();
  }
  return { ok: true, rowCount: res.rows.length };
}

const SUPABASE_SWR_TTL_MS = 180_000;
const SUPABASE_BACKGROUND_REVALIDATE_MIN_AGE_MS = 120_000;
const SUPABASE_FULL_SYNC_FAILURE_COOLDOWN_MS = 45_000;
const SUPABASE_FORCE_SYNC_FAILURE_COOLDOWN_MS = 10_000;

let activeFullSyncResultPromise: Promise<{ ok: boolean; rowCount: number; error?: string }> | null =
  null;

function triggerBackgroundSupabaseRefresh(state: PortalStoreState): void {
  if (!isSupabaseConfigured()) return;
  if (activeFullSyncResultPromise || activeFullSyncPromise) return;
  if (
    lastFullSyncFailureAt > 0 &&
    Date.now() - lastFullSyncFailureAt < SUPABASE_FULL_SYNC_FAILURE_COOLDOWN_MS
  ) {
    return;
  }
  const syncPromise = fetchAllCollectionsFromSupabase(state, false)
    .catch(() => ({ ok: false, rowCount: 0, error: 'Background refresh gagal.' }))
    .finally(() => {
      if (activeFullSyncResultPromise === syncPromise) {
        activeFullSyncResultPromise = null;
      }
      activeFullSyncPromise = null;
    });
  activeFullSyncResultPromise = syncPromise;
  activeFullSyncPromise = syncPromise;
}

async function refreshAllFromSupabaseIfStale(
  state: PortalStoreState,
  force = false,
  throwOnError = false
): Promise<{ ok: boolean; rowCount: number; error?: string }> {
  if (!isSupabaseConfigured()) return { ok: true, rowCount: 0 };

  const now = Date.now();
  const failureCooldownMs = force
    ? SUPABASE_FORCE_SYNC_FAILURE_COOLDOWN_MS
    : SUPABASE_FULL_SYNC_FAILURE_COOLDOWN_MS;
  // Tahan full hydrate (2,19 MB) bertubi-tubi setelah timeout/error (termasuk saat lastFullSyncAt === 0)
  if (lastFullSyncFailureAt > 0 && now - lastFullSyncFailureAt < failureCooldownMs) {
    return {
      ok: false,
      rowCount: 0,
      error: supabaseReadError || 'Sinkronisasi penuh ditunda sementara setelah kegagalan koneksi.',
    };
  }

  if (!force && lastFullSyncAt > 0) {
    const ageMs = now - lastFullSyncAt;
    if (ageMs < SUPABASE_SWR_TTL_MS) {
      if (ageMs >= SUPABASE_BACKGROUND_REVALIDATE_MIN_AGE_MS) {
        triggerBackgroundSupabaseRefresh(state);
      }
      return { ok: true, rowCount: 0 };
    }
    triggerBackgroundSupabaseRefresh(state);
    return { ok: true, rowCount: 0 };
  }

  // Deduplikasi single-flight bahkan saat force=true agar tidak menarik full hydrate paralel ganda
  if (activeFullSyncResultPromise) {
    return activeFullSyncResultPromise;
  }
  if (activeFullSyncPromise) {
    const res = await activeFullSyncPromise;
    return { ok: res.ok, rowCount: 0, error: res.error };
  }
  const syncPromise = fetchAllCollectionsFromSupabase(state, throwOnError).finally(() => {
    if (activeFullSyncResultPromise === syncPromise) {
      activeFullSyncResultPromise = null;
    }
    activeFullSyncPromise = null;
  });
  activeFullSyncResultPromise = syncPromise;
  activeFullSyncPromise = syncPromise;
  return syncPromise;
}

export async function syncPortalCollectionsFromSupabase(
  force = true
): Promise<{ ok: boolean; rowCount: number; error?: string }> {
  const state = await getStore();
  return refreshAllFromSupabaseIfStale(state, force, false);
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

function cloneCollectionValue<V>(val: V): V {
  try {
    if (typeof structuredClone === 'function') {
      return structuredClone(val);
    }
  } catch {
    // Fallback ke JSON clone
  }
  return JSON.parse(JSON.stringify(val)) as V;
}

function captureCollectionSnapshot(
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

function restoreCollectionSnapshot(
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

async function persistChanges(
  state: PortalStoreState,
  keys: Iterable<string>
): Promise<{ ok: boolean; error?: string }> {
  const dirty = new Set(keys);
  pruneCollectionsForStorageQuota(state, dirty);
  writeStateToLocalStorage(state);
  const res = await syncKeysToSupabase(state, dirty);
  if (res.ok) {
    lastFullSyncAt = Date.now();
  }
  return res;
}

async function persistOrThrow(
  state: PortalStoreState,
  keys: Iterable<string>,
  snapshot: Record<string, unknown>,
  actionLabel = 'Menyimpan perubahan'
): Promise<void> {
  const syncRes = await persistChanges(state, keys);
  if (isSupabaseConfigured() && !syncRes.ok) {
    restoreCollectionSnapshot(state, snapshot);
    throw new BackendHttpError(
      `${actionLabel} gagal disinkronkan ke Supabase: ${syncRes.error || 'Upsert ditolak.'}`,
      502
    );
  }
}

function buildAuditEntry(
  entry: Omit<AuditLogRecord, 'id' | 'waktu'>
): AuditLogRecord {
  return {
    id: `aud-${randomHex(4)}`,
    waktu: getJakartaNowIso(),
    ...entry,
  };
}

function mergeArrayIds(a?: string[], b?: string[]): string[] | undefined {
  if (!Array.isArray(a) && !Array.isArray(b)) return undefined;
  return Array.from(new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]));
}

async function commitAuthUserMutation(
  state: PortalStoreState,
  options: {
    mutatedUsers?: StoredUserRecord[];
    userPatches?: Array<{ id: string } & Partial<StoredUserRecord>>;
    mutatedStaff?: StaffRecord[];
    newAuditEntries?: AuditLogRecord[];
    snapshot: Record<string, unknown>;
    tokenToRevokeOnError?: string;
    actionLabel: string;
  }
): Promise<void> {
  const keys: string[] = ['users', 'auditLogs'];
  if (options.mutatedStaff && options.mutatedStaff.length > 0) {
    keys.push('staff');
  }

  try {
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(state, keys, true);
    }

    if (options.mutatedUsers) {
      for (const rawUser of options.mutatedUsers) {
        const cloned = cloneCollectionValue(rawUser);
        const idx = state.users.findIndex((u) => u.id === cloned.id);
        if (idx >= 0) {
          const existing = state.users[idx];
          const mergedAnakIds = mergeArrayIds(existing.anakIds, cloned.anakIds);
          const mergedSantriIds = mergeArrayIds(existing.santriIds, cloned.santriIds);
          state.users[idx] = {
            ...existing,
            ...cloned,
            ...(mergedAnakIds ? { anakIds: mergedAnakIds } : {}),
            ...(mergedSantriIds ? { santriIds: mergedSantriIds } : {}),
          };
        } else {
          state.users.unshift(cloned);
        }
      }
    }

    if (options.userPatches) {
      for (const patch of options.userPatches) {
        const idx = state.users.findIndex((u) => u.id === patch.id);
        if (idx >= 0) {
          state.users[idx] = {
            ...state.users[idx],
            ...cloneCollectionValue(patch),
          };
        }
      }
    }

    if (options.mutatedStaff) {
      for (const rawStaff of options.mutatedStaff) {
        const cloned = cloneCollectionValue(rawStaff);
        const idx = state.staff.findIndex((s) => s.id === cloned.id);
        if (idx >= 0) {
          state.staff[idx] = { ...state.staff[idx], ...cloned };
        } else {
          state.staff.unshift(cloned);
        }
      }
    }

    if (options.newAuditEntries && options.newAuditEntries.length > 0) {
      const existingIds = new Set(state.auditLogs.map((l) => l.id));
      const toPrepend = options.newAuditEntries
        .filter((l) => !existingIds.has(l.id))
        .map((l) => cloneCollectionValue(l));
      if (toPrepend.length > 0) {
        state.auditLogs = [...toPrepend, ...state.auditLogs];
        if (state.auditLogs.length > 200) {
          state.auditLogs.length = 200;
        }
      }
    }

    await persistOrThrow(state, keys, options.snapshot, options.actionLabel);
  } catch (err) {
    if (options.tokenToRevokeOnError) {
      revokeSessionToken(options.tokenToRevokeOnError);
    }
    restoreCollectionSnapshot(state, options.snapshot);
    throw err;
  }
}

function nextSequentialCode(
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

async function initializeStore(): Promise<PortalStoreState> {
  const localCached = readStateFromLocalStorage();
  const base = createDefaultSeedData();
  supabaseReadError = null;

  const res = await fetchSupabaseCollectionRowsResilient();
  if (!res.ok) {
    lastFullSyncFailureAt = Date.now();
    supabaseReadError = res.error || 'Koneksi Supabase tidak tersedia.';
    const fallback = localCached ?? base;
    ensureSuperadminExists(fallback);
    storeState = fallback;
    writeStateToLocalStorage(fallback);
    return fallback;
  }

  lastFullSyncFailureAt = 0;
  supabaseReadError = null;
  if (res.rows.length > 0) {
    const hydrated: PortalStoreState = { ...base };
    const modifiedSa = applyRowsToStoreState(hydrated, res.rows, true);
    storeState = hydrated;
    lastFullSyncAt = Date.now();
    if (modifiedSa) {
      await syncKeysToSupabase(hydrated, ['users']);
    }
    return hydrated;
  }

  // Tabel Supabase kosong -> mulai bersih dari base (hanya akun SA-001 & koleksi kosong) tanpa auto-seed dummy
  ensureSuperadminExists(base);
  storeState = base;
  lastFullSyncAt = Date.now();
  writeStateToLocalStorage(base);
  return base;
}

async function getStore(): Promise<PortalStoreState> {
  if (storeState) return storeState;
  if (!initPromise) {
    initPromise = initializeStore().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

// =========================================================================
// STORE DOMAIN HELPERS
// =========================================================================

function toPublicUser(u: StoredUserRecord, state?: PortalStoreState): UserAccount {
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

function toAdminAccountView(state: PortalStoreState, u: StoredUserRecord): AdminAccountView {
  const santriRef = u.santriId ? state.santri.find((s) => s.id === u.santriId) : undefined;
  const anakNames = (u.anakIds ?? [])
    .map((id) => state.santri.find((s) => s.id === id))
    .filter((s): s is SantriRecord => Boolean(s))
    .map((s) => `${s.nama} (${s.nis})`);
  const santriLogs =
    u.role === 'santri' && u.santriId
      ? state.laporanKegiatanRumah.filter((l) => l.santriId === u.santriId)
      : [];
  const jumlahLaporanLiburan = santriLogs.filter(
    (l) => l.kegiatanId !== '__uzur_hari__'
  ).length;
  const adaUzurLiburan = santriLogs.some(
    (l) => l.kegiatanId === '__uzur_hari__' && String(l.catatan || '').includes('Aktif')
  );
  const jumlahAuditMandiri = state.auditLogs.filter(
    (l) => l.aktorId === u.id && l.status === 'berhasil'
  ).length;

  const safeResetReq = u.passwordResetRequest
    ? {
        status: u.passwordResetRequest.status,
        requestedAt: u.passwordResetRequest.requestedAt,
        requestedByNis: u.passwordResetRequest.requestedByNis,
        roleTarget: u.passwordResetRequest.roleTarget,
        approvedAt: u.passwordResetRequest.approvedAt ?? null,
        approvedBy: u.passwordResetRequest.approvedBy ?? null,
        approvedExpiresAt: u.passwordResetRequest.approvedExpiresAt ?? null,
        completedAt: u.passwordResetRequest.completedAt ?? null,
      }
    : null;

  return {
    ...toPublicUser(u, state),
    nisTerkait: santriRef?.nis ?? null,
    namaAnakTerkait: anakNames,
    activationCode: u.activationCode,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt,
    passwordResetRequest: safeResetReq,
    jumlahLaporanLiburan,
    adaUzurLiburan,
    jumlahAuditMandiri,
  };
}

function generateActivationCode(prefix: 'SNT' | 'WLI' | 'STF'): string {
  return `AKT-${prefix}-${randomHex(3).toUpperCase()}`;
}

function generateOpaqueQrToken(): string {
  return `AHK-TOK-${randomHex(4).toUpperCase()}`;
}

function addAuditLog(
  state: PortalStoreState,
  entry: Omit<AuditLogRecord, 'id' | 'waktu'>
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
  return log;
}

function findUserById(state: PortalStoreState, id: string): UserAccount | undefined {
  const found = state.users.find((u) => u.id === id);
  return found ? toPublicUser(found, state) : undefined;
}

function findStoredStaffUser(
  state: PortalStoreState,
  kodeIdentitas: string,
  username: string
): StoredUserRecord | undefined {
  const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
  const cleanId = normalizeId(kodeIdentitas);
  const cleanUser = username.trim().toLowerCase();
  const staffRoles: UserAccount['role'][] = [
    'superadmin',
    'dewan_pengasuh',
    'pengurus',
    'asatidz',
  ];
  return state.users.find(
    (u) =>
      getUserRoles(u).some((r) => staffRoles.includes(r)) &&
      normalizeId(u.kodeIdentitas) === cleanId &&
      u.username.toLowerCase() === cleanUser
  );
}

function findStoredStaffByIdentifier(
  state: PortalStoreState,
  identifier: string
): StoredUserRecord | undefined {
  const cleanRaw = identifier.trim().toLowerCase();
  const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
  const cleanNormalized = normalizeId(identifier);
  if (!cleanRaw) return undefined;
  const staffRoles: UserAccount['role'][] = [
    'superadmin',
    'dewan_pengasuh',
    'pengurus',
    'asatidz',
  ];
  return state.users.find(
    (u) =>
      getUserRoles(u).some((r) => staffRoles.includes(r)) &&
      (u.username.trim().toLowerCase() === cleanRaw ||
        u.id.trim().toLowerCase() === cleanRaw ||
        normalizeId(u.kodeIdentitas) === cleanNormalized)
  );
}

function findStoredSantriUser(
  state: PortalStoreState,
  namaLengkap: string,
  nis: string
): StoredUserRecord | undefined {
  const cleanNama = namaLengkap.trim().replace(/\s+/g, ' ').toLowerCase();
  const cleanNis = nis.trim();
  const santri = state.santri.find(
    (s) => s.nis === cleanNis && s.nama.trim().replace(/\s+/g, ' ').toLowerCase() === cleanNama
  );
  if (!santri) return undefined;
  return state.users.find((u) => u.role === 'santri' && u.santriId === santri.id);
}

function findStoredWaliUser(
  state: PortalStoreState,
  namaWali: string,
  namaAnak: string,
  nisAnak: string
): { user: StoredUserRecord; matchedChild: SantriRecord } | undefined {
  const cleanWali = namaWali.trim().toLowerCase();
  const cleanAnak = namaAnak.trim().toLowerCase();
  const cleanNis = nisAnak.trim();

  const child = state.santri.find(
    (s) => s.nis === cleanNis && s.nama.trim().toLowerCase() === cleanAnak
  );
  if (!child) return undefined;

  const user = state.users.find(
    (u) =>
      u.role === 'wali_santri' &&
      u.nama.trim().toLowerCase() === cleanWali &&
      Array.isArray(u.anakIds) &&
      u.anakIds.includes(child.id)
  );
  if (!user) return undefined;
  return { user, matchedChild: child };
}

function isPasscodeConfigured(state: PortalStoreState): boolean {
  const sa = state.users.find(
    (u) => u.role === 'superadmin' || u.kodeIdentitas === 'SA-001'
  );
  if (sa && sa.isActivated && Boolean(sa.passwordHash)) {
    return true;
  }
  return (
    Boolean(state.claimedPasscodeHash) ||
    state.users.some((u) => u.isActivated && Boolean(u.passwordHash))
  );
}

function getEffectivePasscodeHash(state: PortalStoreState, u: StoredUserRecord): string {
  if (!u.isActivated) return '';
  if (u.passwordHash) return u.passwordHash;
  return state.claimedPasscodeHash || '';
}

function getEnrichedStaffList(state: PortalStoreState): StaffRecord[] {
  const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
  return state.staff.map((st) => {
    const matchedUser =
      (st.linkedUserId ? state.users.find((u) => u.id === st.linkedUserId) : undefined) ??
      state.users.find(
        (u) =>
          getUserRoles(u).some(
            (r) => r === 'dewan_pengasuh' || r === 'pengurus' || r === 'asatidz'
          ) && normalizeId(u.kodeIdentitas) === normalizeId(st.nip)
      );
    const stWithLegacy = st as StaffRecord & { roles?: unknown; role?: unknown; status?: unknown };
    const hasExplicitRanah =
      (Array.isArray(stWithLegacy.ranahList) && stWithLegacy.ranahList.length > 0) ||
      (Array.isArray(stWithLegacy.roles) && stWithLegacy.roles.length > 0) ||
      Boolean(stWithLegacy.ranah) ||
      Boolean(stWithLegacy.role);
    const ranahList = hasExplicitRanah
      ? getStaffRanahList(stWithLegacy)
      : matchedUser
      ? getStaffRanahList({
          ranah: st.ranah,
          ranahList: st.ranahList,
          kategori: st.kategori,
          roles: matchedUser.roles,
          role: matchedUser.role,
        })
      : getStaffRanahList(stWithLegacy);
    const ranah: StaffRanah = ranahList[0];
    const matchedTasks = matchedUser
      ? extractValidPengurusTasks(matchedUser.pengurusTasks)
      : [];
    const staffTasks = extractValidPengurusTasks(st.pengurusTasks);
    const resolvedTasks = matchedTasks.length > 0 ? matchedTasks : staffTasks;
    const hasPassword = Boolean(matchedUser?.passwordHash && matchedUser.passwordHash.trim() !== '');
    const rawStatus =
      typeof stWithLegacy.status === 'string'
        ? stWithLegacy.status.trim().toLowerCase()
        : '';
    const isExplicitPending =
      rawStatus === 'menunggu' || rawStatus === 'pending' || rawStatus === 'belum_aktif';
    const isActivated = Boolean(
      matchedUser && matchedUser.isActivated && hasPassword && !isExplicitPending
    );
    return {
      ...st,
      ranah,
      ranahList,
      bidangPengurus: matchedUser?.bidangPengurus ?? st.bidangPengurus,
      ...(resolvedTasks.length > 0 ? { pengurusTasks: resolvedTasks } : { pengurusTasks: undefined }),
      linkedUserId: matchedUser?.id ?? st.linkedUserId ?? null,
      isActivated,
      username: matchedUser?.username ?? st.username ?? null,
      isAdminPembantu: Boolean(matchedUser?.isAdminPembantu),
    };
  });
}

function getEvaluatedModeLiburan(
  state: PortalStoreState,
  todayOverride?: string
): { config: ModeLiburanConfig; autoDisabled: boolean } {
  const today =
    todayOverride && /^\d{4}-\d{2}-\d{2}$/.test(todayOverride)
      ? todayOverride
      : getJakartaTodayDate();
  let autoDisabled = false;

  if (state.modeLiburan.aktif && today > state.modeLiburan.tanggalBerakhir) {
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
  if (autoDisabled || today > state.modeLiburan.tanggalBerakhir) {
    statusEfektif = 'berakhir';
  } else if (state.modeLiburan.aktif) {
    statusEfektif = today < state.modeLiburan.tanggalMulai ? 'terjadwal' : 'aktif';
  }

  return {
    autoDisabled,
    config: {
      ...state.modeLiburan,
      statusEfektif,
      autoNonaktifKarenaBerakhir: autoDisabled || today > state.modeLiburan.tanggalBerakhir,
      pesertaSantriIds: peserta.map((s) => s.id),
    },
  };
}

// =========================================================================
// AUTHORIZATION, SCOPING & VALIDATION HELPERS
// =========================================================================

function getScopedSantriIds(user: UserAccount): string[] | null {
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

function computePredikatNilai(nilaiAkhir: number): NilaiRecord['predikat'] {
  if (nilaiAkhir >= 88) return 'A';
  if (nilaiAkhir >= 80) return 'B+';
  if (nilaiAkhir >= 72) return 'B';
  if (nilaiAkhir >= 65) return 'C+';
  return 'C';
}

function computeLatenessMinutes(batasKembaliIso: string, actualReturnIso: string): number {
  const deadline = new Date(batasKembaliIso).getTime();
  const actual = new Date(actualReturnIso).getTime();
  if (Number.isNaN(deadline) || Number.isNaN(actual)) return 0;
  const diffMin = Math.round((actual - deadline) / 60000);
  return diffMin > 0 ? diffMin : 0;
}

function generateSantriUsername(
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

function generateStaffUsername(
  state: PortalStoreState,
  fullName: string,
  nip: string,
  excludeUserId?: string
): string {
  const honorifics = new Set([
    'kh', 'ust', 'ustadz', 'ustadzah', 'nyai', 'hj', 'h', 'sdr', 'sdri',
    'dr', 'drs', 'dra', 'ir', 'bpk', 'ibu', 'lc', 'mag', 'mpd', 'mpdi',
    'spdi', 'spd', 'se', 'sh', 'sag', 'ssi', 'ma', 'msi',
  ]);
  const rawTokens = fullName
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
    .filter((t) => Boolean(t) && !honorifics.has(t));

  const cleanNip = nip.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'stf';
  let base: string;
  if (rawTokens.length >= 2) {
    base = `${rawTokens[0]}.${rawTokens[1]}`;
  } else if (rawTokens.length === 1) {
    base = `${rawTokens[0]}.${cleanNip}`;
  } else {
    base = `staf.${cleanNip}`;
  }

  const isTaken = (candidate: string) =>
    state.users.some(
      (u) => u.id !== excludeUserId && u.username.toLowerCase() === candidate.toLowerCase()
    );

  if (!isTaken(base)) return base;

  const nipTail = cleanNip.slice(-3) || cleanNip;
  const withNip = `${base}.${nipTail}`;
  if (!isTaken(withNip)) return withNip;

  let suffix = 2;
  while (isTaken(`${withNip}.${suffix}`)) {
    suffix += 1;
  }
  return `${withNip}.${suffix}`;
}

function generateWaliUsername(
  state: PortalStoreState,
  fullName: string,
  nisAnak: string,
  excludeUserId?: string
): string {
  const honorifics = new Set([
    'kh', 'ust', 'ustadz', 'ustadzah', 'nyai', 'hj', 'h', 'sdr', 'sdri',
    'dr', 'drs', 'dra', 'ir', 'bpk', 'bapak', 'ibu', 'lc', 'mag', 'mpd',
    'mpdi', 'spdi', 'spd', 'se', 'sh', 'sag', 'ssi', 'ma', 'msi', 'mm',
    'mt', 'st', 'skom',
  ]);
  const rawTokens = fullName
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
    .filter((t) => Boolean(t) && !honorifics.has(t));

  const cleanNis = nisAnak.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || '001';
  const nisTail3 = cleanNis.slice(-3) || cleanNis;

  let base: string;
  if (rawTokens.length >= 2) {
    base = `${rawTokens[0]}.${rawTokens[1]}`;
  } else if (rawTokens.length === 1) {
    base = `${rawTokens[0]}.${nisTail3}`;
  } else {
    base = `wali.${nisTail3}`;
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

type PengurusCapability =
  | 'keamanan_izin'
  | 'rekomendasi_izin'
  | 'poin_disiplin'
  | 'mode_liburan'
  | 'kas_utama'
  | 'kas_santri'
  | 'psb_admin'
  | 'manajemen_akun'
  | 'umum';

function resolvePengurusCapabilities(user: UserAccount): Set<PengurusCapability> | null {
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

function hasPengurusCapability(user: UserAccount, cap: PengurusCapability): boolean {
  const caps = resolvePengurusCapabilities(user);
  if (caps === null) return true;
  return caps.has(cap);
}

function canApproveOrVerifyIzin(user: UserAccount): boolean {
  if (userHasRole(user, 'superadmin') || userHasRole(user, 'dewan_pengasuh')) {
    return true;
  }
  return userHasRole(user, 'pengurus') && hasPengurusCapability(user, 'keamanan_izin');
}

function formatApproverIdentity(user: UserAccount): string {
  return user.jabatan
    ? `${user.nama} — ${user.jabatan} (${user.kodeIdentitas})`
    : `${user.nama} (${user.kodeIdentitas})`;
}

function isAllowedFotoUrl(value: string): boolean {
  if (!value || value.length > 350_000) return false;
  if (/^https?:\/\/\S+$/i.test(value)) return true;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)) return true;
  return false;
}

function isValidFaceThumbnail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 150_000) return false;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
}

const MAX_FACE_SAMPLES = 4;

function isValidFaceDescriptor(value: unknown): value is number[] {
  if (!Array.isArray(value) || (value.length !== 128 && value.length !== 64)) return false;
  let sumSq = 0;
  for (let i = 0; i < value.length; i++) {
    const n = value[i];
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 2) return false;
    sumSq += n * n;
  }
  return Math.sqrt(sumSq) >= 0.2;
}

function l2NormalizeFaceDescriptor(value: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < value.length; i++) sumSq += value[i] * value[i];
  const norm = Math.sqrt(sumSq) || 1;
  return value.map((n) => Number((n / norm).toFixed(4)));
}

function appendSantriFaceSample(
  existingSamples: unknown,
  existingPrimary: unknown,
  nextNormalized: number[]
): number[][] {
  const pool: number[][] = [];
  const rawPool: unknown[] = [];
  if (Array.isArray(existingSamples)) rawPool.push(...existingSamples);
  if (existingPrimary) rawPool.push(existingPrimary);

  for (const item of rawPool) {
    if (!isValidFaceDescriptor(item) || item.length !== nextNormalized.length) continue;
    const normItem = l2NormalizeFaceDescriptor(item);
    const isDup = pool.some((p) => {
      let dot = 0;
      for (let i = 0; i < p.length; i++) dot += p[i] * normItem[i];
      return dot >= 0.998;
    });
    if (!isDup) pool.push(normItem);
  }

  const isNextDup = pool.some((p) => {
    let dot = 0;
    for (let i = 0; i < p.length; i++) dot += p[i] * nextNormalized[i];
    return dot >= 0.998;
  });
  if (!isNextDup) pool.push(nextNormalized);
  return pool.slice(-MAX_FACE_SAMPLES);
}

function formatVerificationMetaDetail(rawMeta: unknown): string {
  if (!rawMeta || typeof rawMeta !== 'object') return '';
  const meta = rawMeta as Record<string, unknown>;
  const methodRaw = cleanStr(meta.method, 20);
  const allowedMethod = ['qr', 'nis', 'face', 'manual'];
  const parts: string[] = [];
  if (methodRaw && allowedMethod.includes(methodRaw)) {
    parts.push(`MetaMetode: ${methodRaw}`);
  }
  if (typeof meta.score === 'number' && Number.isFinite(meta.score)) {
    parts.push(`Skor: ${Math.round(Math.max(0, Math.min(100, meta.score)))}%`);
  }
  if (typeof meta.distance === 'number' && Number.isFinite(meta.distance)) {
    parts.push(`Jarak: ${meta.distance.toFixed(4)}`);
  }
  if (typeof meta.margin === 'number' && Number.isFinite(meta.margin)) {
    parts.push(`Margin: ${Math.round(meta.margin)}`);
  }
  const verifiedAt = cleanStr(meta.verifiedAt, 40);
  if (verifiedAt) {
    parts.push(`VerifTs: ${verifiedAt}`);
  }
  return parts.length > 0 ? ` | ${parts.join(' | ')}` : '';
}

function requireAuth(state: PortalStoreState, token: string | null): UserAccount {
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

function requireRole(user: UserAccount, allowedRoles: UserRole[]): void {
  if (isTrueSuperadminAccount(user)) return;
  const roles = getUserRoles(user);
  if (!roles.some((r) => allowedRoles.includes(r))) {
    throw new BackendHttpError(
      'Akses ditolak. Peran akun Anda tidak memiliki kewenangan pada sumber daya ini.',
      403
    );
  }
}

// =========================================================================
// UNIFIED CLIENT-SIDE ROUTE DISPATCHER (0 NETWORK FETCH TO /api/*)
// =========================================================================

export async function dispatchPortalRequest<T>(
  rawPath: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: Record<string, unknown>;
    token?: string | null;
  } = {}
): Promise<T> {
  const store = await getStore();
  const method = (options.method ?? 'GET').toUpperCase() as
    | 'GET'
    | 'POST'
    | 'PUT'
    | 'PATCH'
    | 'DELETE';
  const body = options.body ?? {};
  const token = options.token ?? null;

  // Normalize path & parse query params
  const urlObj = new URL(rawPath, 'https://portal.alhikam.local');
  const route = urlObj.pathname.replace(/^\/api/, '') || '/';
  const query = urlObj.searchParams;

  if (
    method === 'GET' &&
    route !== '/auth/config' &&
    route !== '/auth/me' &&
    route !== '/liburan/monitoring'
  ) {
    await refreshAllFromSupabaseIfStale(store, query.get('refresh') === '1', false);
  }

  // -------------------------------------------------------------------------
  // AUTHENTICATION, ONBOARDING & SESSION ROUTES
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/auth/config') {
    let activeStore = store;
    if (supabaseReadError !== null && isSupabaseConfigured()) {
      storeState = null;
      initPromise = null;
      activeStore = await getStore();
    }
    const dbVerified = supabaseReadError === null;
    const configured = dbVerified ? isPasscodeConfigured(activeStore) : true;
    return {
      passcodeConfigured: configured,
      superadminConfigured: configured,
      dbVerified,
      dbError: supabaseReadError,
      supabaseConfigured: isSupabaseConfigured(),
      simulationMode: false,
    } as T;
  }

  if (method === 'POST' && route === '/auth/setup-passcode') {
    if (supabaseReadError !== null && isSupabaseConfigured()) {
      throw new BackendHttpError(
        `Gagal membaca database Supabase: ${supabaseReadError}`,
        503
      );
    }
    if (isPasscodeConfigured(store)) {
      throw new BackendHttpError(
        'Kata sandi awal portal telah dikonfigurasi sebelumnya.',
        409
      );
    }
    const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 72) {
      throw new BackendHttpError('Kata sandi minimal 8 karakter dan maksimal 72 karakter.', 400);
    }
    const hashed = await hashPasswordBrowser(passcode);
    const prevClaimed = store.claimedPasscodeHash;
    const prevUsersSnapshot = store.users.map((u) => ({ ...u }));

    store.claimedPasscodeHash = hashed;
    ensureSuperadminExists(store);
    for (const u of store.users) {
      if (u.role === 'superadmin' || u.kodeIdentitas === 'SA-001' || (u.isActivated && !u.passwordHash)) {
        u.passwordHash = hashed;
        u.isActivated = true;
        u.isActive = true;
      }
    }
    addAuditLog(store, {
      aksi: 'SETUP_PASSWORD_AWAL',
      kategori: 'Autentikasi',
      aktorId: 'sistem',
      aktorNama: 'Inisialisasi Administrator',
      aktorRole: 'sistem',
      target: 'Akun Superadmin (SA-001)',
      detail: 'Kata sandi awal sistem di-hash menggunakan PBKDF2-SHA256.',
      status: 'berhasil',
    });
    const syncRes = await persistChanges(store, ['users', 'system_meta', 'auditLogs']);
    if (isSupabaseConfigured() && !syncRes.ok) {
      store.claimedPasscodeHash = prevClaimed;
      store.users = prevUsersSnapshot;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal menyimpan kata sandi SA-001 ke database Supabase: ${syncRes.error || 'Upsert ditolak.'}`,
        502
      );
    }
    return { ok: true } as T;
  }

  const handleStafLogin = async () => {
    const identifier = cleanStr(
      body.identifier || body.usernameOrId || body.username || body.kodeIdentitas,
      80
    );
    const kodeIdentitas = cleanStr(body.kodeIdentitas, 40);
    const username = cleanStr(body.username, 80);
    const password = typeof body.password === 'string' ? body.password.trim() : '';

    if (!identifier || !password) {
      throw new BackendHttpError('Username atau ID Staf dan Kata Sandi wajib diisi.', 400);
    }

    const rateKey = `staf:client:${identifier.toLowerCase()}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      addAuditLog(store, {
        aksi: 'LOGIN_DIBATASI',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: identifier,
        aktorRole: 'anonim',
        target: `Staf (${identifier})`,
        detail: `Percobaan login melebihi batas. Diblokir sementara ${mins} menit.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    const hasLegacyPair =
      Boolean(kodeIdentitas) &&
      Boolean(username) &&
      kodeIdentitas.toLowerCase() !== username.toLowerCase() &&
      !body.identifier;

    const found = hasLegacyPair
      ? findStoredStaffUser(store, kodeIdentitas, username)
      : findStoredStaffByIdentifier(store, identifier);

    if (!found) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: identifier,
        aktorRole: 'anonim',
        target: `Staf ${identifier}`,
        detail: 'Username atau ID Staf tidak ditemukan.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Akses dibatasi selama 10 menit.'
          : `Username/ID Staf atau Kata Sandi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    if (!found.isActive) {
      throw new BackendHttpError(
        'Akun ini sedang dinonaktifkan oleh administrator pesantren.',
        403
      );
    }

    const effectiveHash = getEffectivePasscodeHash(store, found);
    if (!effectiveHash) {
      if (supabaseReadError !== null && isSupabaseConfigured()) {
        throw new BackendHttpError(
          `Koneksi ke database Supabase gagal: ${supabaseReadError}`,
          503
        );
      }
      throw new BackendHttpError(
        'Kata sandi akun ini belum diatur di database. Silakan hubungi administrator.',
        400
      );
    }

    const matched = await verifyPasswordBrowser(password, effectiveHash);
    if (!matched) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: found.id,
        aktorNama: found.nama,
        aktorRole: found.role,
        target: found.kodeIdentitas,
        detail: `Password tidak cocok. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Akses dibatasi selama 10 menit.'
          : `Username/ID Staf atau Kata Sandi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    clearFailedLogins(rateKey);
    found.lastLoginAt = getJakartaNowIso();
    const publicUser = toPublicUser(found, store);
    const nextToken = createSessionToken(publicUser);
    addAuditLog(store, {
      aksi: 'LOGIN_BERHASIL',
      kategori: 'Autentikasi',
      aktorId: found.id,
      aktorNama: found.nama,
      aktorRole: found.role,
      target: `Portal ${found.role}`,
      detail: `Login staf terverifikasi melalui ${found.kodeIdentitas} (${found.username}).`,
      status: 'berhasil',
    });
    await persistChanges(store, ['users', 'auditLogs']);
    return { token: nextToken, user: publicUser } as T;
  };

  const handleWaliLogin = async () => {
    const identifier = cleanStr(
      body.identifier || body.username || body.nisAnak || body.nis,
      120
    );
    const password =
      typeof body.password === 'string'
        ? body.password.trim()
        : typeof body.kataSandi === 'string'
        ? body.kataSandi.trim()
        : '';

    if (!identifier || !password) {
      throw new BackendHttpError(
        'Username Wali atau NIS Anak dan Kata Sandi wajib diisi.',
        400
      );
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const rateKey = `wali:client:${cleanIdentifier}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    const matchedChildByNis = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === cleanIdentifier
    );

    if (matchedChildByNis) {
      const linkedWalis = store.users.filter(
        (u) =>
          u.role === 'wali_santri' &&
          Array.isArray(u.anakIds) &&
          u.anakIds.includes(matchedChildByNis.id)
      );
      const activatedWalis = linkedWalis.filter((u) => u.isActivated);

      if (activatedWalis.length === 0) {
        throw new BackendHttpError(
          "Akun wali untuk NIS ini belum diaktivasi. Silakan tekan 'Buat Akun Wali' di bawah.",
          403
        );
      }

      const activeWalis = activatedWalis.filter((u) => u.isActive);
      if (activeWalis.length === 0) {
        throw new BackendHttpError('Akun wali ini sedang dinonaktifkan administrator.', 403);
      }

      let matchedByPassword: StoredUserRecord | undefined;
      for (const w of activeWalis) {
        const effHash = getEffectivePasscodeHash(store, w);
        if (effHash && (await verifyPasswordBrowser(password, effHash))) {
          matchedByPassword = w;
          break;
        }
      }

      if (!matchedByPassword) {
        const anyHasHash = activeWalis.some((w) => Boolean(getEffectivePasscodeHash(store, w)));
        if (!anyHasHash) {
          throw new BackendHttpError('Kata sandi awal portal belum dikonfigurasi.', 400);
        }
        const fail = recordFailedLogin(rateKey);
        addAuditLog(store, {
          aksi: 'LOGIN_GAGAL',
          kategori: 'Autentikasi',
          aktorId: activeWalis[0].id,
          aktorNama: activeWalis[0].nama,
          aktorRole: 'wali_santri',
          target: `NIS Anak ${matchedChildByNis.nis}`,
          detail: `Kata sandi wali salah saat login dengan NIS anak. Sisa percobaan: ${fail.remainingAttempts}.`,
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']);
        throw new BackendHttpError(
          fail.locked
            ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
            : `Kata sandi wali tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
          fail.locked ? 429 : 401
        );
      }

      clearFailedLogins(rateKey);
      matchedByPassword.lastLoginAt = getJakartaNowIso();
      const publicUser = toPublicUser(matchedByPassword);
      const nextToken = createSessionToken(publicUser);
      addAuditLog(store, {
        aksi: 'LOGIN_BERHASIL',
        kategori: 'Autentikasi',
        aktorId: matchedByPassword.id,
        aktorNama: matchedByPassword.nama,
        aktorRole: 'wali_santri',
        target: `NIS Anak ${matchedChildByNis.nis}`,
        detail: `Login wali (${matchedByPassword.username}) berhasil via NIS anak.`,
        status: 'berhasil',
      });
      await persistChanges(store, ['users', 'auditLogs']);
      return { token: nextToken, user: publicUser } as T;
    }

    const found = store.users.find(
      (u) =>
        u.role === 'wali_santri' &&
        (u.username.trim().toLowerCase() === cleanIdentifier ||
          u.kodeIdentitas.trim().toLowerCase() === cleanIdentifier)
    );

    if (!found) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: identifier,
        aktorRole: 'anonim',
        target: `Wali ${identifier}`,
        detail: 'Username wali atau NIS anak tidak ditemukan.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan login dibatasi sementara selama 10 menit.'
          : 'Username wali / NIS anak atau kata sandi tidak sesuai.',
        fail.locked ? 429 : 401
      );
    }

    if (!found.isActive) {
      throw new BackendHttpError('Akun wali ini sedang dinonaktifkan administrator.', 403);
    }

    if (!found.isActivated) {
      throw new BackendHttpError(
        "Akun wali untuk NIS ini belum diaktivasi. Silakan tekan 'Buat Akun Wali' di bawah.",
        403
      );
    }

    const effectiveHash = getEffectivePasscodeHash(store, found);
    if (!effectiveHash) {
      throw new BackendHttpError('Kata sandi awal portal belum dikonfigurasi.', 400);
    }

    const okPass = await verifyPasswordBrowser(password, effectiveHash);
    if (!okPass) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: found.id,
        aktorNama: found.nama,
        aktorRole: 'wali_santri',
        target: `Wali ${found.username}`,
        detail: `Password wali salah. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
          : `Kata sandi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    clearFailedLogins(rateKey);
    found.lastLoginAt = getJakartaNowIso();
    const publicUser = toPublicUser(found);
    const nextToken = createSessionToken(publicUser);
    addAuditLog(store, {
      aksi: 'LOGIN_BERHASIL',
      kategori: 'Autentikasi',
      aktorId: found.id,
      aktorNama: found.nama,
      aktorRole: 'wali_santri',
      target: `Wali ${found.username}`,
      detail: `Login wali (${found.hubunganWali ?? 'Wali'}) berhasil diverifikasi.`,
      status: 'berhasil',
    });
    await persistChanges(store, ['users', 'auditLogs']);
    return { token: nextToken, user: publicUser } as T;
  };

  if (method === 'POST' && route === '/auth/login/staf') {
    return handleStafLogin();
  }

  if (method === 'POST' && route === '/auth/login/wali') {
    return handleWaliLogin();
  }

  if (method === 'POST' && route === '/auth/login') {
    const ranah = cleanStr(body.ranah || body.role, 30).toLowerCase();
    if (ranah === 'staf') {
      return handleStafLogin();
    }
    if (!ranah || ranah === 'wali' || ranah === 'wali_santri') {
      return handleWaliLogin();
    }
    throw new BackendHttpError(
      'Gunakan endpoint login sesuai ranah (staf, santri, atau wali).',
      400
    );
  }

  if (method === 'POST' && route === '/auth/login/santri') {
    const namaLengkap = cleanStr(body.namaLengkap, 120);
    const identifier = cleanStr(body.identifier || body.username || body.nis, 80);
    const password = typeof body.password === 'string' ? body.password.trim() : '';

    if (!identifier || !password) {
      throw new BackendHttpError('Username/NIS dan kata sandi pribadi wajib diisi.', 400);
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const rateKey = `santri:client:${cleanIdentifier}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri', 'auditLogs'], true);
    }

    const matchedSantri = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === cleanIdentifier
    );
    const found = store.users.find(
      (u) =>
        u.role === 'santri' &&
        (u.username.trim().toLowerCase() === cleanIdentifier ||
          u.kodeIdentitas.trim().toLowerCase() === cleanIdentifier ||
          (matchedSantri ? u.santriId === matchedSantri.id : false))
    );

    if (!found) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: namaLengkap || identifier,
        aktorRole: 'anonim',
        target: `Santri ${identifier}`,
        detail: 'Username/NIS tidak cocok dengan akun santri terdaftar.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan login dibatasi sementara selama 10 menit.'
          : 'Username/NIS atau kata sandi pribadi tidak sesuai.',
        fail.locked ? 429 : 401
      );
    }

    if (!found.isActive) {
      throw new BackendHttpError('Akun santri ini sedang dinonaktifkan administrator.', 403);
    }

    if (!found.isActivated) {
      throw new BackendHttpError(
        'Akun santri belum diaktivasi. Silakan pilih tab Buat Akun Santri atau Aktivasi Akun untuk mengaktifkan akun terlebih dahulu.',
        403
      );
    }

    const effectiveHash = getEffectivePasscodeHash(store, found);
    if (!effectiveHash) {
      throw new BackendHttpError('Kata sandi awal portal belum dikonfigurasi.', 400);
    }

    const okPass = await verifyPasswordBrowser(password, effectiveHash);
    if (!okPass) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: found.id,
        aktorNama: found.nama,
        aktorRole: 'santri',
        target: `Santri ${found.kodeIdentitas}`,
        detail: `Password santri salah. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
          : `Password pribadi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    clearFailedLogins(rateKey);
    const snapshotLogin = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const loginNowIso = getJakartaNowIso();
    const updatedUserClone: StoredUserRecord = {
      ...cloneCollectionValue(found),
      lastLoginAt: loginNowIso,
    };
    const publicUser = toPublicUser(updatedUserClone);
    const nextToken = createSessionToken(publicUser);
    const loginAudit = buildAuditEntry({
      aksi: 'LOGIN_BERHASIL',
      kategori: 'Autentikasi',
      aktorId: found.id,
      aktorNama: found.nama,
      aktorRole: 'santri',
      target: `Santri ${found.username}`,
      detail: 'Login portal santri berhasil diverifikasi.',
      status: 'berhasil',
    });
    await commitAuthUserMutation(store, {
      userPatches: [{ id: found.id, lastLoginAt: loginNowIso }],
      newAuditEntries: [loginAudit],
      snapshot: snapshotLogin,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan login santri',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  if (method === 'GET' && route === '/auth/santri-onboarding/options') {
    if (!checkPublicReadRateLimit('onboarding-opt:client', 60, 60_000)) {
      throw new BackendHttpError('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['daerahAsrama', 'kamarAsrama', 'santri', 'users'],
        false
      );
    }

    const eligibleSantri = store.santri
      .filter((s) => {
        if (s.status !== 'aktif') return false;
        const existingUser = store.users.find(
          (u) => u.role === 'santri' && u.santriId === s.id
        );
        return !existingUser || !existingUser.isActivated;
      })
      .map((s) => {
        const daerahMatch = store.daerahAsrama.find((d) =>
          santriBelongsToDaerah(s, d, store.daerahAsrama)
        );

        const kamarMatch = store.kamarAsrama.find((k) =>
          santriBelongsToKamar(s, k, store.kamarAsrama)
        );

        return {
          id: s.id,
          nama: s.nama,
          asrama: daerahMatch?.namaDaerah || s.asrama,
          kamar: kamarMatch?.namaKamar || s.kamar,
          daerahId: daerahMatch?.id || normalizeRefId(s.daerahId),
          kamarId: kamarMatch?.id || normalizeRefId(s.kamarId),
          jenjang: s.jenjang,
        };
      });

    return {
      daerah: store.daerahAsrama.map((d) => ({
        id: d.id,
        namaDaerah: d.namaDaerah,
        komplek: d.komplek,
      })),
      kamar: store.kamarAsrama.map((k) => ({
        id: k.id,
        daerahId: normalizeRefId(k.daerahId),
        namaDaerah: k.namaDaerah,
        namaKamar: k.namaKamar,
      })),
      santri: eligibleSantri,
    } as T;
  }

  if (method === 'POST' && route === '/auth/santri-onboarding/verify') {
    const santriId = cleanStr(body.santriId, 60);
    const nis = cleanStr(body.nis, 40);

    if (!santriId || !nis) {
      throw new BackendHttpError('Pilih nama santri dan masukkan NIS untuk verifikasi.', 400);
    }

    const rateKey = `onboarding-verify:client:${santriId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan verifikasi NIS gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    const santri = store.santri.find((s) => s.id === santriId && s.status === 'aktif');
    if (!santri) {
      recordFailedLogin(rateKey);
      throw new BackendHttpError('Data santri aktif tidak ditemukan.', 400);
    }

    const existingUser = store.users.find(
      (u) => u.role === 'santri' && u.santriId === santri.id
    );
    if (existingUser?.isActivated) {
      throw new BackendHttpError(
        'Akun santri ini sudah aktif. Silakan masuk melalui tab Masuk Akun.',
        403
      );
    }

    if (santri.nis.trim().toLowerCase() !== nis.trim().toLowerCase()) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'ONBOARDING_VERIFY_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: santri.nama,
        aktorRole: 'anonim',
        target: santri.id,
        detail: `Verifikasi NIS santri gagal pada onboarding mandiri. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan verifikasi dibatasi sementara selama 10 menit.'
          : `NIS tidak sesuai dengan catatan resmi santri. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 400
      );
    }

    clearFailedLogins(rateKey);
    const suggestedUsername = generateSantriUsername(
      store,
      santri.nama,
      santri.nis,
      existingUser?.id
    );

    return {
      ok: true,
      santri: {
        id: santri.id,
        nama: santri.nama,
        asrama: santri.asrama,
        kamar: santri.kamar,
        jenjang: santri.jenjang,
        namaKelas: santri.namaKelas || santri.jenjang,
      },
      suggestedUsername,
    } as T;
  }

  if (method === 'POST' && route === '/auth/santri-onboarding/complete') {
    const santriId = cleanStr(body.santriId, 60);
    const nis = cleanStr(body.nis, 40);
    const passwordBaru = typeof body.passwordBaru === 'string' ? body.passwordBaru.trim() : '';

    if (!santriId || !nis || !passwordBaru) {
      throw new BackendHttpError('Data santri, NIS, dan kata sandi baru wajib diisi.', 400);
    }

    if (passwordBaru.length < 8 || passwordBaru.length > 72) {
      throw new BackendHttpError(
        'Kata sandi baru wajib minimal 8 karakter dan maksimal 72 karakter.',
        400
      );
    }

    const rateKey = `onboarding-complete:client:${santriId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan pembuatan akun gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri', 'auditLogs'], true);
    }

    const santri = store.santri.find((s) => s.id === santriId && s.status === 'aktif');
    if (!santri) {
      recordFailedLogin(rateKey);
      throw new BackendHttpError('Data santri aktif tidak ditemukan.', 400);
    }

    const existingUser = store.users.find(
      (u) => u.role === 'santri' && u.santriId === santri.id
    );
    if (existingUser?.isActivated) {
      throw new BackendHttpError(
        'Akun santri ini sudah diaktivasi sebelumnya. Silakan masuk melalui Masuk Akun.',
        403
      );
    }

    if (santri.nis.trim().toLowerCase() !== nis.trim().toLowerCase()) {
      const fail = recordFailedLogin(rateKey);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan dibatasi sementara selama 10 menit.'
          : 'Verifikasi NIS tidak cocok dengan data santri.',
        fail.locked ? 429 : 403
      );
    }

    clearFailedLogins(rateKey);
    const generatedUsername = generateSantriUsername(
      store,
      santri.nama,
      santri.nis,
      existingUser?.id
    );
    const nowIso = getJakartaNowIso();
    const hashed = await hashPasswordBrowser(passwordBaru);

    const snapshotSantriOnb = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    let targetUser: StoredUserRecord;
    if (existingUser) {
      targetUser = {
        ...cloneCollectionValue(existingUser),
        username: generatedUsername,
        nama: santri.nama,
        kodeIdentitas: santri.nis,
        unit: `${santri.asrama} · Kamar ${santri.kamar}`,
        jabatan: `Santri ${santri.jenjang}`,
        passwordHash: hashed,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };
    } else {
      targetUser = {
        id: genId('usr-snt'),
        username: generatedUsername,
        nama: santri.nama,
        role: 'santri',
        jabatan: `Santri ${santri.jenjang}`,
        unit: `${santri.asrama} · Kamar ${santri.kamar}`,
        kodeIdentitas: santri.nis,
        santriId: santri.id,
        passwordHash: hashed,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };
    }

    const publicUser = toPublicUser(targetUser);
    const nextToken = createSessionToken(publicUser);

    const onboardingAudit = buildAuditEntry({
      aksi: 'ONBOARDING_AKUN_SANTRI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: 'santri',
      target: `${targetUser.username} (NIS ${santri.nis})`,
      detail: `Santri membuat akun mandiri dengan verifikasi NIS dan memperoleh username otomatis ${targetUser.username}.`,
      status: 'berhasil',
    });

    await commitAuthUserMutation(store, {
      mutatedUsers: [targetUser],
      newAuditEntries: [onboardingAudit],
      snapshot: snapshotSantriOnb,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan onboarding akun santri',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  if (method === 'GET' && route === '/auth/staff-onboarding/options') {
    if (!checkPublicReadRateLimit('staff-onboarding-opt:client', 60, 60_000)) {
      throw new BackendHttpError('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
    }

    const forceRefresh = query.get('refresh') === '1';
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users'], forceRefresh);
    }

    const enriched = getEnrichedStaffList(store);
    const eligible = enriched
      .filter((st) => !st.isActivated)
      .map((st) => {
        const ranahList = getStaffRanahList(st);
        return {
          id: st.id,
          nip: st.nip,
          nama: st.nama,
          ranah: ranahList[0],
          ranahList,
          role: ranahList[0],
          roles: ranahList,
          jabatan: st.jabatan,
          bidang: st.bidang,
          bidangPengurus: st.bidangPengurus ?? '',
          ...(st.pengurusTasks?.length ? { pengurusTasks: st.pengurusTasks } : {}),
        };
      });

    return {
      staf: eligible,
      bidangOptions: PENGURUS_BIDANG_OPTIONS,
    } as T;
  }

  if (method === 'POST' && route === '/auth/staff-onboarding/preview') {
    if (!checkPublicReadRateLimit('staff-onboarding-prev:client', 60, 60_000)) {
      throw new BackendHttpError('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users'], false);
    }

    const staffId = cleanStr(body.staffId, 60);
    const ranah = cleanStr(body.ranah, 30);
    if (!staffId || !isStaffRanah(ranah)) {
      throw new BackendHttpError(
        'Pilih ranah dan nama staf yang terdaftar terlebih dahulu.',
        400
      );
    }

    const found = getEnrichedStaffList(store).find(
      (s) => s.id === staffId && getStaffRanahList(s).includes(ranah)
    );
    if (!found) {
      throw new BackendHttpError('Data SDM staf pada ranah tersebut tidak ditemukan.', 404);
    }
    if (found.isActivated) {
      throw new BackendHttpError(
        'Akun staf ini sudah diaktivasi sebelumnya. Silakan masuk melalui tab Staf.',
        403
      );
    }

    const suggestedUsername = generateStaffUsername(
      store,
      found.nama,
      found.nip,
      found.linkedUserId ?? undefined
    );
    const foundRanahList = getStaffRanahList(found);

    return {
      ok: true,
      staff: {
        id: found.id,
        nip: found.nip,
        nama: found.nama,
        ranah,
        ranahList: foundRanahList,
        jabatan: found.jabatan,
        bidang: found.bidang,
        bidangPengurus: found.bidangPengurus ?? '',
        ...(found.pengurusTasks?.length ? { pengurusTasks: found.pengurusTasks } : {}),
      },
      suggestedUsername,
    } as T;
  }

  if (method === 'POST' && route === '/auth/staff-onboarding/complete') {
    const staffId = cleanStr(body.staffId, 60);
    const ranah = cleanStr(body.ranah, 30) as StaffRanah;
    const bidangPengurusRaw = cleanStr(body.bidangPengurus, 100);
    const passwordBaru = typeof body.passwordBaru === 'string' ? body.passwordBaru.trim() : '';

    if (!staffId || !isStaffRanah(ranah)) {
      throw new BackendHttpError('Ranah dan data SDM staf wajib dipilih dengan valid.', 400);
    }
    if (ranah === 'pengurus' && bidangPengurusRaw.length < 2) {
      throw new BackendHttpError(
        'Staf Pengurus wajib memilih atau mengisi Bidang Kepengurusan terlebih dahulu.',
        400
      );
    }
    if (passwordBaru.length < 8 || passwordBaru.length > 72) {
      throw new BackendHttpError(
        'Kata sandi baru wajib minimal 8 karakter dan maksimal 72 karakter.',
        400
      );
    }

    const rateKey = `staff-onboarding-complete:client:${staffId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan aktivasi gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users', 'auditLogs'], true);
    }

    const snapshotStaffOnb = captureCollectionSnapshot(store, ['users', 'staff', 'auditLogs']);

    const enrichedMatch = getEnrichedStaffList(store).find(
      (s) => s.id === staffId && getStaffRanahList(s).includes(ranah)
    );
    const rawStaff = store.staff.find((s) => s.id === staffId);
    if (!enrichedMatch || !rawStaff) {
      recordFailedLogin(rateKey);
      throw new BackendHttpError(
        'Data SDM tidak ditemukan dalam Master SDM Superadmin.',
        404
      );
    }
    if (enrichedMatch.isActivated) {
      throw new BackendHttpError(
        'Akun staf ini sudah aktif sebelumnya. Silakan login melalui formulir Staf.',
        403
      );
    }

    clearFailedLogins(rateKey);
    const assignedRanahList = getStaffRanahList(rawStaff);
    const primaryRole: StaffRanah = assignedRanahList[0];

    const generatedUsername = generateStaffUsername(
      store,
      rawStaff.nama,
      rawStaff.nip,
      enrichedMatch.linkedUserId ?? undefined
    );
    const nowIso = getJakartaNowIso();
    const hashed = await hashPasswordBrowser(passwordBaru);
    const finalBidangPengurus = assignedRanahList.includes('pengurus')
      ? bidangPengurusRaw || rawStaff.bidangPengurus || (ranah === 'pengurus' ? rawStaff.bidang : undefined)
      : undefined;

    const existingLinked = enrichedMatch.linkedUserId
      ? store.users.find((u) => u.id === enrichedMatch.linkedUserId)
      : undefined;

    const defaultUnit =
      primaryRole === 'dewan_pengasuh'
        ? 'Dewan Pengasuh'
        : primaryRole === 'asatidz'
        ? 'Bidang Pendidikan & Diniyah'
        : finalBidangPengurus || 'Kesekretariatan & Pengurus';

    const assignedPengurusTasks = assignedRanahList.includes('pengurus')
      ? extractValidPengurusTasks(rawStaff.pengurusTasks)
      : [];

    let targetUser: StoredUserRecord;
    if (existingLinked) {
      targetUser = {
        ...cloneCollectionValue(existingLinked),
        username: generatedUsername,
        nama: rawStaff.nama,
        role: primaryRole,
        roles: assignedRanahList,
        jabatan: rawStaff.jabatan,
        unit: defaultUnit,
        ...(finalBidangPengurus ? { bidangPengurus: finalBidangPengurus } : {}),
        pengurusTasks: assignedPengurusTasks.length > 0 ? assignedPengurusTasks : undefined,
        komplek: rawStaff.komplek ?? 'Semua',
        kodeIdentitas: rawStaff.nip,
        passwordHash: hashed,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };
    } else {
      targetUser = {
        id: genId(`usr-${primaryRole}`),
        username: generatedUsername,
        nama: rawStaff.nama,
        role: primaryRole,
        roles: assignedRanahList,
        jabatan: rawStaff.jabatan,
        unit: defaultUnit,
        bidangPengurus: finalBidangPengurus,
        ...(assignedPengurusTasks.length > 0 ? { pengurusTasks: assignedPengurusTasks } : {}),
        komplek: rawStaff.komplek ?? 'Semua',
        kodeIdentitas: rawStaff.nip,
        passwordHash: hashed,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };
    }

    const updatedStaff: StaffRecord = {
      ...cloneCollectionValue(rawStaff),
      ranah: primaryRole,
      ranahList: assignedRanahList,
      kategori:
        primaryRole === 'dewan_pengasuh'
          ? 'pengasuh'
          : primaryRole === 'asatidz'
          ? 'asatidz'
          : 'pengurus',
      ...(finalBidangPengurus ? { bidangPengurus: finalBidangPengurus } : {}),
      linkedUserId: targetUser.id,
      isActivated: true,
      username: targetUser.username,
    };

    const publicUser = toPublicUser(targetUser, store);
    const nextToken = createSessionToken(publicUser);

    const staffAudit = buildAuditEntry({
      aksi: 'AKTIVASI_AKUN_STAF_MANDIRI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: targetUser.role,
      target: `${targetUser.username} (ID ${rawStaff.nip})`,
      detail: `Aktivasi akun mandiri staf ranah ${assignedRanahList.join(', ')}${
        finalBidangPengurus ? ` · Bidang: ${finalBidangPengurus}` : ''
      } dengan username ${targetUser.username}.`,
      status: 'berhasil',
    });

    await commitAuthUserMutation(store, {
      mutatedUsers: [targetUser],
      mutatedStaff: [updatedStaff],
      newAuditEntries: [staffAudit],
      snapshot: snapshotStaffOnb,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan aktivasi akun staf',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  if (method === 'GET' && route === '/auth/wali-onboarding/lookup-nis') {
    if (!checkPublicReadRateLimit('wali-nis-lookup:client', 60, 60_000)) {
      throw new BackendHttpError('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
    }

    const nis = cleanStr(query.get('nis'), 40);
    if (!nis) {
      return { found: false } as T;
    }

    const cleanNis = nis.trim().toLowerCase();
    const santriList = Array.isArray(store.santri) ? store.santri : [];
    const child = santriList.find(
      (s) => String(s?.nis ?? '').trim().toLowerCase() === cleanNis
    );

    if (!child) {
      return { found: false } as T;
    }

    if (child.status === 'pendaftar_baru') {
      return { found: false, reason: 'pendaftar_baru' } as T;
    }

    const nama = String(child.nama ?? '').trim();
    if (!nama) {
      return { found: false } as T;
    }

    const kelasLabel = String(child.namaKelas || child.jenjang || '').trim();
    const asramaLabel = [child.asrama, child.kamar]
      .filter((part) => Boolean(part && String(part).trim()))
      .map((part) => String(part).trim())
      .join(' ');
    const kelasAsrama = [kelasLabel, asramaLabel].filter(Boolean).join(' • ');

    return {
      found: true,
      santri: {
        nis: String(child.nis ?? '').trim(),
        nama,
        namaKelas: kelasLabel,
        asrama: String(child.asrama ?? '').trim(),
        kamar: String(child.kamar ?? '').trim(),
        kelasAsrama,
      },
    } as T;
  }

  if (method === 'POST' && route === '/auth/register-wali') {
    const namaWali = cleanStr(body.namaWali, 120);
    const noWaWali = cleanStr(body.noWaWali ?? body.noWa ?? body.kontakWali, 35);
    const hubunganRaw = cleanStr(body.hubunganWali, 20);
    const hubunganWali: 'Ayah' | 'Ibu' | 'Wali' =
      hubunganRaw === 'Ayah' || hubunganRaw === 'Ibu' ? hubunganRaw : 'Wali';
    const password =
      typeof body.password === 'string'
        ? body.password.trim()
        : typeof body.passwordBaru === 'string'
        ? body.passwordBaru.trim()
        : '';

    const requestedPairs: Array<{ nis: string; namaSantri: string }> = [];
    const seenRequestedNis = new Set<string>();
    const pushPair = (rawNis: unknown, rawNama: unknown) => {
      const pNis = cleanStr(rawNis, 40);
      const pNama = cleanStr(rawNama, 120);
      if (!pNis || !pNama) return;
      const key = pNis.trim().toLowerCase();
      if (seenRequestedNis.has(key)) return;
      seenRequestedNis.add(key);
      requestedPairs.push({ nis: pNis, namaSantri: pNama });
    };

    if (Array.isArray(body.children)) {
      for (const item of body.children) {
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          pushPair(rec.nis ?? rec.nisAnak, rec.namaSantri ?? rec.namaAnak ?? rec.nama);
        }
      }
    }
    if (requestedPairs.length === 0) {
      pushPair(body.nis ?? body.nisAnak, body.namaSantri ?? body.namaAnak);
    }

    if (requestedPairs.length === 0 || !namaWali || !password) {
      throw new BackendHttpError(
        'NIS anak, nama lengkap anak, nama lengkap wali, dan kata sandi wajib diisi.',
        400
      );
    }

    if (password.length < 8 || password.length > 72) {
      throw new BackendHttpError(
        'Kata sandi baru wajib minimal 8 karakter dan maksimal 72 karakter.',
        400
      );
    }

    const normText = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const rateKey = `register-wali:client:${requestedPairs[0].nis.trim().toLowerCase()}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan aktivasi wali gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri', 'auditLogs'], true);
    }

    const matchedChildren: SantriRecord[] = [];
    for (const pair of requestedPairs) {
      const cleanNis = pair.nis.trim().toLowerCase();
      const matched = store.santri.find(
        (s) => s.nis.trim().toLowerCase() === cleanNis && normText(s.nama) === normText(pair.namaSantri)
      );
      if (!matched) {
        const fail = recordFailedLogin(rateKey);
        addAuditLog(store, {
          aksi: 'REGISTER_WALI_GAGAL',
          kategori: 'Autentikasi',
          aktorId: 'anonim',
          aktorNama: namaWali,
          aktorRole: 'anonim',
          target: `NIS ${pair.nis}`,
          detail: `Kecocokan NIS dan nama lengkap santri tidak ditemukan di Data Master. Sisa percobaan: ${fail.remainingAttempts}.`,
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']);
        throw new BackendHttpError(
          fail.locked
            ? 'Percobaan verifikasi dibatasi sementara selama 10 menit.'
            : `NIS (${pair.nis}) dan Nama Lengkap Anak tidak cocok dengan Data Master pesantren. Sisa percobaan: ${fail.remainingAttempts}.`,
          fail.locked ? 429 : 400
        );
      }
      if (matched.status === 'pendaftar_baru') {
        throw new BackendHttpError(
          `Data santri ${matched.nama} masih berstatus pendaftar baru. Aktivasi akun wali tersedia setelah santri resmi aktif.`,
          403
        );
      }
      if (!matchedChildren.some((c) => c.id === matched.id)) {
        matchedChildren.push(matched);
      }
    }

    const child = matchedChildren[0];
    const matchedChildIds = matchedChildren.map((c) => c.id);

    clearFailedLogins(rateKey);
    const nowIso = getJakartaNowIso();

    const existingSameWali = store.users.find(
      (u) => u.role === 'wali_santri' && normText(u.nama) === normText(namaWali)
    );

    if (existingSameWali) {
      const existingAnakIds = Array.from(
        new Set([
          ...(Array.isArray(existingSameWali.anakIds) ? existingSameWali.anakIds : []),
          ...(Array.isArray(existingSameWali.santriIds) ? existingSameWali.santriIds : []),
          ...(existingSameWali.santriId ? [existingSameWali.santriId] : []),
        ])
      );
      const mergedAnakIds = Array.from(new Set([...existingAnakIds, ...matchedChildIds]));

      if (existingSameWali.isActivated) {
        const hasNewChild = matchedChildIds.some((cid) => !existingAnakIds.includes(cid));
        if (!hasNewChild) {
          throw new BackendHttpError(
            'Akun wali untuk pasangan wali dan santri ini sudah diaktivasi. Silakan masuk melalui form Masuk Wali.',
            409
          );
        }

        const existingHash = getEffectivePasscodeHash(store, existingSameWali);
        if (!existingHash || !(await verifyPasswordBrowser(password, existingHash))) {
          throw new BackendHttpError(
            'Akun wali atas nama ini sudah aktif untuk anak sebelumnya. Untuk menautkan saudara kandung, masukkan kata sandi akun wali Anda yang sudah aktif.',
            401
          );
        }

        if (!existingSameWali.isActive) {
          throw new BackendHttpError('Akun wali ini sedang dinonaktifkan administrator.', 403);
        }

        const snapshotWaliLink = captureCollectionSnapshot(store, ['users', 'auditLogs']);
        const updatedWali: StoredUserRecord = {
          ...cloneCollectionValue(existingSameWali),
          anakIds: mergedAnakIds,
          santriIds: mergedAnakIds,
          ...(noWaWali ? { noWaWali } : {}),
          lastLoginAt: nowIso,
        };

        const publicUser = toPublicUser(updatedWali);
        const nextToken = createSessionToken(publicUser);
        const linkAudit = buildAuditEntry({
          aksi: 'TAUTKAN_SANTRI_WALI',
          kategori: 'Autentikasi',
          aktorId: updatedWali.id,
          aktorNama: updatedWali.nama,
          aktorRole: 'wali_santri',
          target: `${updatedWali.username} -> ${matchedChildren.map((c) => `${c.nama} (${c.nis})`).join(', ')}`,
          detail: `Akun wali aktif menautkan saudara kandung (${matchedChildren.map((c) => c.nama).join(', ')}) dengan verifikasi kata sandi.`,
          status: 'berhasil',
        });
        await commitAuthUserMutation(store, {
          mutatedUsers: [updatedWali],
          newAuditEntries: [linkAudit],
          snapshot: snapshotWaliLink,
          tokenToRevokeOnError: nextToken,
          actionLabel: 'Menautkan santri ke akun wali',
        });
        return { token: nextToken, user: publicUser } as T;
      }

      const generatedUsername = generateWaliUsername(
        store,
        namaWali,
        child.nis,
        existingSameWali.id
      );
      const waliPasswordHash = await hashPasswordBrowser(password);
      const snapshotWaliAct = captureCollectionSnapshot(store, ['users', 'auditLogs']);
      const activatedWali: StoredUserRecord = {
        ...cloneCollectionValue(existingSameWali),
        username: generatedUsername,
        nama: namaWali,
        anakIds: mergedAnakIds,
        santriIds: mergedAnakIds,
        ...(noWaWali
          ? { noWaWali, unit: `Keluarga Santri · WA ${noWaWali}` }
          : {}),
        passwordHash: waliPasswordHash,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };

      const publicUser = toPublicUser(activatedWali);
      const nextToken = createSessionToken(publicUser);
      const actWaliAudit = buildAuditEntry({
        aksi: 'AKTIVASI_AKUN_WALI_MANDIRI',
        kategori: 'Autentikasi',
        aktorId: activatedWali.id,
        aktorNama: activatedWali.nama,
        aktorRole: 'wali_santri',
        target: `${activatedWali.username} (Anak ${matchedChildren.map((c) => c.nis).join(', ')})`,
        detail: `Wali santri mengaktifkan akun mandiri untuk ${matchedChildren.map((c) => c.nama).join(', ')} dan memperoleh username ${activatedWali.username}.`,
        status: 'berhasil',
      });
      await commitAuthUserMutation(store, {
        mutatedUsers: [activatedWali],
        newAuditEntries: [actWaliAudit],
        snapshot: snapshotWaliAct,
        tokenToRevokeOnError: nextToken,
        actionLabel: 'Mengaktifkan akun wali',
      });
      return { token: nextToken, user: publicUser } as T;
    }

    const generatedUsername = generateWaliUsername(store, namaWali, child.nis);
    let kodeIdentitas = `WS-${child.nis}`;
    let kodeCounter = 2;
    while (store.users.some((u) => u.kodeIdentitas.toLowerCase() === kodeIdentitas.toLowerCase())) {
      kodeIdentitas = `WS-${child.nis}-${kodeCounter}`;
      kodeCounter += 1;
    }

    const newWaliHash = await hashPasswordBrowser(password);
    const snapshotWaliNew = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const targetUser: StoredUserRecord = {
      id: genId('usr-wli'),
      username: generatedUsername,
      nama: namaWali,
      role: 'wali_santri',
      jabatan: `Wali Santri (${hubunganWali})`,
      unit: noWaWali
        ? `Keluarga Santri · WA ${noWaWali}`
        : `Keluarga Santri · ${child.kotaAsal || 'Al-Hikam'}`,
      kodeIdentitas,
      anakIds: matchedChildIds,
      santriIds: matchedChildIds,
      hubunganWali,
      noWaWali: noWaWali || undefined,
      passwordHash: newWaliHash,
      activationCode: null,
      isActivated: true,
      isActive: true,
      mustChangePassword: false,
      lastLoginAt: nowIso,
    };

    const publicUser = toPublicUser(targetUser);
    const nextToken = createSessionToken(publicUser);

    const newWaliAudit = buildAuditEntry({
      aksi: 'AKTIVASI_AKUN_WALI_MANDIRI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: 'wali_santri',
      target: `${targetUser.username} (Anak ${matchedChildren.map((c) => `${c.nama} · ${c.nis}`).join(', ')})`,
      detail: `Wali santri membuat akun mandiri dengan verifikasi data anak dan memperoleh username 2 kata ${targetUser.username}.`,
      status: 'berhasil',
    });

    await commitAuthUserMutation(store, {
      mutatedUsers: [targetUser],
      newAuditEntries: [newWaliAudit],
      snapshot: snapshotWaliNew,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan akun wali baru',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  if (method === 'POST' && route === '/auth/activate') {
    const jenis = cleanStr(body.jenis, 20);
    const kodeAktivasi = cleanStr(body.kodeAktivasi, 40).toUpperCase();
    const passwordBaru = typeof body.passwordBaru === 'string' ? body.passwordBaru.trim() : '';

    if (!kodeAktivasi) {
      throw new BackendHttpError(
        'Kode Aktivasi resmi dari pengurus wajib diisi. Akun tidak dapat dibuat hanya dengan nama atau NIS.',
        400
      );
    }
    if (passwordBaru.length < 8 || passwordBaru.length > 72) {
      throw new BackendHttpError(
        'Password pribadi harus minimal 8 karakter dan maksimal 72 karakter.',
        400
      );
    }

    const rateKey = `activate:client:${kodeAktivasi}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      throw new BackendHttpError(
        'Terlalu banyak percobaan aktivasi gagal. Hubungi pengurus pesantren.',
        429
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri', 'auditLogs'], true);
    }

    let targetUser: StoredUserRecord | undefined;

    if (jenis === 'santri') {
      const namaLengkap = cleanStr(body.namaLengkap, 120);
      const nis = cleanStr(body.nis, 40);
      if (!namaLengkap || !nis) {
        throw new BackendHttpError('Nama lengkap santri dan NIS wajib diisi.', 400);
      }
      targetUser = findStoredSantriUser(store, namaLengkap, nis);
    } else if (jenis === 'wali_santri') {
      const namaWali = cleanStr(body.namaWali, 120);
      const namaAnak = cleanStr(body.namaAnak, 120);
      const nisAnak = cleanStr(body.nisAnak, 40);
      if (!namaWali || !namaAnak || !nisAnak) {
        throw new BackendHttpError(
          'Nama lengkap wali, nama lengkap anak, dan NIS anak wajib diisi.',
          400
        );
      }
      const matched = findStoredWaliUser(store, namaWali, namaAnak, nisAnak);
      targetUser = matched?.user;
    } else {
      throw new BackendHttpError('Jenis aktivasi akun tidak valid.', 400);
    }

    if (
      !targetUser ||
      !targetUser.activationCode ||
      targetUser.activationCode.toUpperCase() !== kodeAktivasi
    ) {
      recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'AKTIVASI_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: cleanStr(body.namaLengkap || body.namaWali, 120) || 'Anonim',
        aktorRole: 'anonim',
        target: kodeAktivasi,
        detail: 'Kode aktivasi atau identitas pendaftar tidak cocok dengan data pengurus.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        'Kode Aktivasi atau data identitas tidak cocok dengan persetujuan pengurus. Hubungi administrasi pesantren.',
        403
      );
    }

    clearFailedLogins(rateKey);
    const activateHash = await hashPasswordBrowser(passwordBaru);
    const snapshotActivate = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const activatedUser: StoredUserRecord = {
      ...cloneCollectionValue(targetUser),
      passwordHash: activateHash,
      isActivated: true,
      mustChangePassword: false,
      activationCode: null,
      lastLoginAt: getJakartaNowIso(),
    };

    const publicUser = toPublicUser(activatedUser);
    const nextToken = createSessionToken(publicUser);

    const activateAudit = buildAuditEntry({
      aksi: 'AKTIVASI_AKUN',
      kategori: 'Autentikasi',
      aktorId: activatedUser.id,
      aktorNama: activatedUser.nama,
      aktorRole: activatedUser.role,
      target: activatedUser.kodeIdentitas,
      detail:
        'Aktivasi akun pertama kali berhasil menggunakan kode aktivasi pengurus dan password pribadi di-hash.',
      status: 'berhasil',
    });

    await commitAuthUserMutation(store, {
      mutatedUsers: [activatedUser],
      newAuditEntries: [activateAudit],
      snapshot: snapshotActivate,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan aktivasi akun',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  // -------------------------------------------------------------------------
  // LUPA SANDI -> MINTA AKTIVASI PENGURUS -> BUAT SANDI BARU (TANPA UBAH SKEMA)
  // -------------------------------------------------------------------------

  const findForgotPasswordCandidates = (
    targetRole: 'santri' | 'wali_santri',
    nisClean: string,
    identifierClean: string
  ): { santri: SantriRecord | undefined; users: StoredUserRecord[] } => {
    const matchedSantri = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === nisClean
    );
    if (targetRole === 'santri') {
      const matched = store.users.filter(
        (u) =>
          u.role === 'santri' &&
          u.isActive &&
          ((matchedSantri && u.santriId === matchedSantri.id) ||
            u.kodeIdentitas.trim().toLowerCase() === nisClean ||
            u.username.trim().toLowerCase() === nisClean)
      );
      return { santri: matchedSantri, users: matched };
    }
    const matchedWali = store.users.filter((u) => {
      if (u.role !== 'wali_santri' || !u.isActive) return false;
      const linked =
        (matchedSantri && Array.isArray(u.anakIds) && u.anakIds.includes(matchedSantri.id)) ||
        (matchedSantri && Array.isArray(u.santriIds) && u.santriIds.includes(matchedSantri.id));
      if (!linked) return false;
      if (!identifierClean) return true;
      return (
        u.username.trim().toLowerCase() === identifierClean ||
        u.kodeIdentitas.trim().toLowerCase() === identifierClean
      );
    });
    return { santri: matchedSantri, users: matchedWali };
  };

  if (method === 'POST' && route === '/auth/forgot-password/request') {
    const roleRaw = cleanStr(body.role, 30).toLowerCase();
    const targetRole: 'santri' | 'wali_santri' =
      roleRaw === 'wali_santri' || roleRaw === 'wali' ? 'wali_santri' : 'santri';
    const nis = cleanStr(body.nis, 40);
    const identifier = cleanStr(body.identifier, 80);

    if (!nis) {
      throw new BackendHttpError('NIS santri wajib diisi untuk meminta bantuan lupa sandi.', 400);
    }

    const nisClean = nis.trim().toLowerCase();
    const identifierClean = identifier.trim().toLowerCase();
    const cooldownKey = `${targetRole}:${nisClean}`;
    const nowMs = Date.now();
    const memLast = forgotPasswordCooldownMap.get(cooldownKey) ?? 0;
    if (nowMs - memLast < FORGOT_PASSWORD_COOLDOWN_MS) {
      const remainSec = Math.max(1, Math.ceil((FORGOT_PASSWORD_COOLDOWN_MS - (nowMs - memLast)) / 1000));
      const mins = Math.ceil(remainSec / 60);
      throw new BackendHttpError(
        `Permintaan untuk NIS ini baru saja dikirim. Mohon tunggu ${mins} menit sebelum mengirim ulang.`,
        429
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }

    const { santri: matchedSantri, users: candidates } = findForgotPasswordCandidates(
      targetRole,
      nisClean,
      identifierClean
    );

    if (candidates.length === 0) {
      forgotPasswordCooldownMap.set(cooldownKey, nowMs);
      await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'MINTA_RESET_SANDI',
          kategori: 'Autentikasi',
          aktorId: 'anonim',
          aktorNama: identifier || `NIS ${nis}`,
          aktorRole: 'anonim',
          target: `${targetRole} NIS ${nis}`,
          detail: 'Permintaan lupa sandi masuk tetapi tidak cocok dengan akun aktif terdaftar.',
          status: 'ditolak',
        })
      );
      return {
        ok: true,
        status: 'submitted',
        cooldownSeconds: Math.ceil(FORGOT_PASSWORD_COOLDOWN_MS / 1000),
        message:
          'Permintaan bantuan lupa sandi telah dicatat. Jika NIS terdaftar aktif, pengurus akan meninjau di Manajemen Akun.',
      } as T;
    }

    // Anti-spam cooldown berbasis timestamp DB (tahan refresh halaman)
    const latestReqEpoch = candidates.reduce((max, u) => {
      const ts = parseTimestampEpochSafe(u.passwordResetRequest?.requestedAt);
      return ts > max ? ts : max;
    }, 0);
    if (latestReqEpoch > 0 && nowMs - latestReqEpoch < FORGOT_PASSWORD_COOLDOWN_MS) {
      const remainSec = Math.max(
        1,
        Math.ceil((FORGOT_PASSWORD_COOLDOWN_MS - (nowMs - latestReqEpoch)) / 1000)
      );
      forgotPasswordCooldownMap.set(cooldownKey, latestReqEpoch);
      const mins = Math.ceil(remainSec / 60);
      throw new BackendHttpError(
        `Permintaan untuk NIS ini sedang dalam masa tunggu anti-spam. Coba kirim ulang dalam ${mins} menit.`,
        429
      );
    }

    const nowIso = getJakartaNowIso();
    const patches = candidates.map((u) => {
      const nextReq: PasswordResetRequestRecord = {
        status: 'pending',
        requestedAt: nowIso,
        requestedByNis: matchedSantri?.nis ?? nis,
        roleTarget: targetRole,
        approvedAt: null,
        approvedBy: null,
        approvedExpiresAt: null,
        completedAt: null,
        resetCodeHash: null,
      };
      return {
        id: u.id,
        passwordResetRequest: nextReq,
      };
    });

    await persistUsersPatchCas(store, patches, {
      actionLabel: 'Mengirim permintaan lupa sandi',
    });
    forgotPasswordCooldownMap.set(cooldownKey, nowMs);

    const auditRes = await persistAuditLogEntryCas(
      store,
      buildAuditEntry({
        aksi: 'MINTA_RESET_SANDI',
        kategori: 'Autentikasi',
        aktorId: candidates[0].id,
        aktorNama: candidates[0].nama,
        aktorRole: targetRole,
        target: `${targetRole === 'santri' ? 'Santri' : 'Wali'} NIS ${matchedSantri?.nis ?? nis} (${candidates.length} akun)`,
        detail: 'Permintaan lupa sandi dikirim ke antrean persetujuan pengurus di Manajemen Akun.',
        status: 'peringatan',
      })
    );

    return {
      ok: true,
      status: 'pending',
      cooldownSeconds: Math.ceil(FORGOT_PASSWORD_COOLDOWN_MS / 1000),
      message:
        'Permintaan aktivasi reset sandi sudah masuk ke antrean pengurus. Setelah disetujui pengurus, Anda dapat membuat sandi baru dari sini.',
      ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
    } as T;
  }

  if (method === 'POST' && route === '/auth/forgot-password/status') {
    const roleRaw = cleanStr(body.role, 30).toLowerCase();
    const targetRole: 'santri' | 'wali_santri' =
      roleRaw === 'wali_santri' || roleRaw === 'wali' ? 'wali_santri' : 'santri';
    const nis = cleanStr(body.nis, 40);
    const identifier = cleanStr(body.identifier, 80);

    if (!nis) {
      throw new BackendHttpError('NIS santri wajib diisi.', 400);
    }

    const rateKey = `forgot-status:${targetRole}:${nis.toLowerCase()}`;
    if (!checkPublicReadRateLimit(rateKey, 30, 60_000)) {
      throw new BackendHttpError('Terlalu banyak pengecekan status. Tunggu sebentar.', 429);
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }

    const { users: candidates } = findForgotPasswordCandidates(
      targetRole,
      nis.trim().toLowerCase(),
      identifier.trim().toLowerCase()
    );

    if (candidates.length === 0) {
      return {
        status: 'none',
        requiresApprovalCode: true,
        message: 'Belum ada permintaan aktif yang disetujui untuk NIS tersebut.',
      } as T;
    }

    const nowMs = Date.now();
    const approved = candidates.find((u) => u.passwordResetRequest?.status === 'approved');
    if (approved?.passwordResetRequest) {
      const expMs = parseTimestampEpochSafe(approved.passwordResetRequest.approvedExpiresAt);
      if (expMs > 0 && nowMs > expMs) {
        return {
          status: 'expired',
          approvedExpiresAt: approved.passwordResetRequest.approvedExpiresAt ?? null,
          requiresApprovalCode: true,
          message: 'Masa persetujuan reset sandi sudah berakhir. Silakan kirim permintaan baru.',
        } as T;
      }
      return {
        status: 'approved',
        approvedExpiresAt: approved.passwordResetRequest.approvedExpiresAt ?? null,
        requiresApprovalCode: true,
        message:
          'Permintaan telah disetujui pengurus. Masukkan Kode Persetujuan 6 digit dari pengurus lalu buat sandi baru Anda.',
      } as T;
    }

    const pending = candidates.find((u) => u.passwordResetRequest?.status === 'pending');
    if (pending) {
      return {
        status: 'pending',
        requiresApprovalCode: true,
        message: 'Permintaan masih menunggu persetujuan pengurus di Manajemen Akun.',
      } as T;
    }

    const rejected = candidates.find((u) => u.passwordResetRequest?.status === 'rejected');
    if (rejected) {
      return {
        status: 'rejected',
        requiresApprovalCode: true,
        message: 'Permintaan sebelumnya ditolak pengurus. Silakan hubungi pengurus atau kirim ulang.',
      } as T;
    }

    return {
      status: 'none',
      requiresApprovalCode: true,
      message: 'Belum ada permintaan reset sandi yang sedang berjalan.',
    } as T;
  }

  if (method === 'POST' && route === '/auth/forgot-password/complete') {
    const roleRaw = cleanStr(body.role, 30).toLowerCase();
    const targetRole: 'santri' | 'wali_santri' =
      roleRaw === 'wali_santri' || roleRaw === 'wali' ? 'wali_santri' : 'santri';
    const nis = cleanStr(body.nis, 40);
    const identifier = cleanStr(body.identifier, 80);
    const kodePersetujuan = cleanStr(body.kodePersetujuan, 16).replace(/\s+/g, '');
    const passwordBaru = typeof body.passwordBaru === 'string' ? body.passwordBaru.trim() : '';

    if (!nis || !kodePersetujuan || !passwordBaru) {
      throw new BackendHttpError(
        'NIS, Kode Persetujuan pengurus, dan kata sandi baru wajib diisi.',
        400
      );
    }
    if (passwordBaru.length < 8) {
      throw new BackendHttpError('Kata sandi baru minimal 8 karakter.', 400);
    }

    const nisClean = nis.trim().toLowerCase();
    const rateKey = `forgot-complete:${targetRole}:${nisClean}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan kode persetujuan gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }

    const { users: candidates } = findForgotPasswordCandidates(
      targetRole,
      nisClean,
      identifier.trim().toLowerCase()
    );
    const nowMs = Date.now();
    const approvedCandidates = candidates.filter((u) => {
      const req = u.passwordResetRequest;
      if (!req || req.status !== 'approved' || !req.resetCodeHash) return false;
      const expMs = parseTimestampEpochSafe(req.approvedExpiresAt);
      return !(expMs > 0 && nowMs > expMs);
    });

    if (approvedCandidates.length === 0) {
      throw new BackendHttpError(
        'Akses Buat Sandi Baru belum disetujui pengurus atau sudah kedaluwarsa.',
        403
      );
    }

    let verifiedUser: StoredUserRecord | undefined;
    for (const cand of approvedCandidates) {
      const codeHash = cand.passwordResetRequest?.resetCodeHash ?? '';
      if (codeHash && (await verifyPasswordBrowser(kodePersetujuan, codeHash))) {
        verifiedUser = cand;
        break;
      }
    }

    if (!verifiedUser) {
      const fail = recordFailedLogin(rateKey);
      await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'RESET_SANDI_MANDIRI_GAGAL',
          kategori: 'Autentikasi',
          aktorId: approvedCandidates[0].id,
          aktorNama: approvedCandidates[0].nama,
          aktorRole: targetRole,
          target: `${targetRole} NIS ${nis}`,
          detail: `Kode persetujuan reset sandi salah. Sisa percobaan: ${fail.remainingAttempts}.`,
          status: 'ditolak',
        })
      );
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
          : `Kode persetujuan pengurus tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    const nowIso = getJakartaNowIso();
    const nextHash = await hashPasswordBrowser(passwordBaru);
    const completedReq: PasswordResetRequestRecord = {
      status: 'completed',
      requestedAt: verifiedUser.passwordResetRequest?.requestedAt ?? nowIso,
      requestedByNis: verifiedUser.passwordResetRequest?.requestedByNis ?? nis,
      roleTarget: targetRole,
      approvedAt: verifiedUser.passwordResetRequest?.approvedAt ?? null,
      approvedBy: verifiedUser.passwordResetRequest?.approvedBy ?? null,
      approvedExpiresAt: verifiedUser.passwordResetRequest?.approvedExpiresAt ?? null,
      completedAt: nowIso,
      resetCodeHash: null,
    };

    // Simpan HANYA passwordHash & status permintaan; pertahankan isActivated, isActive, santriId, relasi wali.
    const [updatedUser] = await persistUsersPatchCas(
      store,
      [
        {
          id: verifiedUser.id,
          passwordHash: nextHash,
          passwordResetRequest: completedReq,
        },
      ],
      { actionLabel: 'Menyimpan sandi baru' }
    );

    clearFailedLoginsForUser(store, updatedUser ?? verifiedUser);
    revokeAllUserSessions(verifiedUser.id);
    const publicUser = toPublicUser(updatedUser ?? verifiedUser, store);
    const nextToken = createSessionToken(publicUser);

    const auditRes = await persistAuditLogEntryCas(
      store,
      buildAuditEntry({
        aksi: 'RESET_SANDI_MANDIRI_BERHASIL',
        kategori: 'Autentikasi',
        aktorId: verifiedUser.id,
        aktorNama: verifiedUser.nama,
        aktorRole: verifiedUser.role,
        target: `${verifiedUser.nama} (${verifiedUser.kodeIdentitas})`,
        detail:
          'Sandi baru berhasil ditetapkan setelah persetujuan pengurus. Status aktivasi, keaktifan, santriId, dan relasi wali dipertahankan.',
        status: 'berhasil',
      })
    );

    return {
      token: nextToken,
      user: publicUser,
      ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
    } as T;
  }

  // -------------------------------------------------------------------------
  // AUTHENTICATED ROUTES BELOW
  // -------------------------------------------------------------------------

  const user = requireAuth(store, token);

  if (method === 'POST' && route === '/auth/logout') {
    if (token) {
      revokeSessionToken(token);
    }
    addAuditLog(store, {
      aksi: 'LOGOUT',
      kategori: 'Autentikasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: user.kodeIdentitas,
      detail: 'Pengguna keluar dan token sesi dicabut.',
      status: 'berhasil',
    });
    await persistChanges(store, ['auditLogs']);
    return { ok: true } as T;
  }

  if (method === 'GET' && route === '/auth/me') {
    return { user } as T;
  }

  if (method === 'POST' && route === '/wali/children') {
    requireRole(user, ['wali_santri']);
    const nis = cleanStr(body.nis ?? body.nisAnak, 40);
    const namaSantri = cleanStr(body.namaSantri ?? body.namaAnak, 120);

    if (!nis || !namaSantri) {
      throw new BackendHttpError('NIS anak dan nama lengkap anak wajib diisi.', 400);
    }

    const rateKey = `wali-add-child:${user.id}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan tambah anak gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    const normText = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const cleanNis = nis.trim().toLowerCase();
    const child = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === cleanNis && normText(s.nama) === normText(namaSantri)
    );

    if (!child) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'TAMBAH_ANAK_WALI_GAGAL',
        kategori: 'Autentikasi',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `NIS ${nis}`,
        detail: `Kecocokan NIS dan nama lengkap santri tidak ditemukan di Data Master. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan verifikasi dibatasi sementara selama 10 menit.'
          : `NIS dan Nama Lengkap Anak tidak cocok dengan Data Master pesantren. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 400
      );
    }

    if (child.status === 'pendaftar_baru') {
      throw new BackendHttpError(
        'Data santri masih berstatus pendaftar baru. Penautan anak tersedia setelah santri resmi aktif.',
        403
      );
    }

    const targetUser = store.users.find((u) => u.id === user.id);
    if (!targetUser) {
      throw new BackendHttpError('Akun wali tidak ditemukan.', 404);
    }

    clearFailedLogins(rateKey);
    const existingRawIds = [
      ...(Array.isArray(targetUser.anakIds) ? targetUser.anakIds : []),
      ...(Array.isArray(targetUser.santriIds) ? targetUser.santriIds : []),
      ...(targetUser.santriId ? [targetUser.santriId] : []),
    ].filter((v): v is string => typeof v === 'string' && v.trim() !== '');

    const existingCanonicalIds = Array.from(
      new Set(
        existingRawIds.map((ref) => {
          const matched = store.santri.find((s) => s.id === ref || s.nis === ref);
          return matched ? matched.id : ref;
        })
      )
    );

    if (existingCanonicalIds.includes(child.id)) {
      throw new BackendHttpError('Ananda tersebut sudah tertaut ke akun Wali Anda.', 409);
    }

    const mergedIds = Array.from(new Set([...existingCanonicalIds, child.id]));
    targetUser.anakIds = mergedIds;
    targetUser.santriIds = mergedIds;
    const publicUser = toPublicUser(targetUser);

    addAuditLog(store, {
      aksi: 'TAMBAH_ANAK_WALI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: 'wali_santri',
      target: `${targetUser.username} -> ${child.nama} (${child.nis})`,
      detail: `Wali santri menambahkan tautan anak (${child.nama} · NIS ${child.nis}). Total anak tertaut: ${mergedIds.length}.`,
      status: 'berhasil',
    });

    await persistChanges(store, ['users', 'auditLogs']);
    return {
      user: publicUser,
      santri: {
        id: child.id,
        nis: child.nis,
        nama: child.nama,
        namaKelas: child.namaKelas,
        asrama: child.asrama,
        kamar: child.kamar,
      },
    } as T;
  }

  if (method === 'PATCH' && route === '/account/profile/photo') {
    const userRecord = store.users.find((u) => u.id === user.id);
    if (!userRecord) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    const rawFotoUrl = typeof body.fotoUrl === 'string' ? body.fotoUrl.trim() : '';
    if (rawFotoUrl !== '' && !isAllowedFotoUrl(rawFotoUrl)) {
      throw new BackendHttpError(
        'Format foto profil tidak valid atau ukuran melebihi batas (maksimal 350 KB terkompresi).',
        400
      );
    }

    const dirtyKeys =
      userRecord.role === 'santri' && userRecord.santriId
        ? ['users', 'santri', 'auditLogs']
        : ['users', 'auditLogs'];
    const snapshot = captureCollectionSnapshot(store, dirtyKeys);

    userRecord.fotoUrl = rawFotoUrl || undefined;
    let touchedSantri = false;
    if (userRecord.role === 'santri' && userRecord.santriId) {
      const santriTarget = store.santri.find((s) => s.id === userRecord.santriId);
      if (santriTarget) {
        santriTarget.fotoUrl = rawFotoUrl;
        touchedSantri = true;
      }
    }

    addAuditLog(store, {
      aksi: rawFotoUrl ? 'PERBARUI_FOTO_PROFIL' : 'HAPUS_FOTO_PROFIL',
      kategori: 'Autentikasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: user.kodeIdentitas,
      detail: rawFotoUrl
        ? 'Pengguna memperbarui foto profil akun secara mandiri.'
        : 'Pengguna menghapus foto profil akun dan kembali ke avatar inisial.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      touchedSantri ? ['users', 'santri', 'auditLogs'] : ['users', 'auditLogs'],
      snapshot,
      'Menyimpan foto profil'
    );
    return { user: toPublicUser(userRecord, store) } as T;
  }

  if (method === 'PATCH' && route === '/account/profile/kitab') {
    requireRole(user, ['asatidz', 'pengurus', 'dewan_pengasuh']);
    const userRecord = store.users.find((u) => u.id === user.id);
    if (!userRecord) {
      throw new BackendHttpError('Akun staf tidak ditemukan.', 404);
    }
    const rawList = Array.isArray(body.kitabDiampuIds) ? body.kitabDiampuIds : [];
    if (rawList.length > 100) {
      throw new BackendHttpError('Maksimal 100 kitab dapat ditandai.', 400);
    }
    const validMapelIds = new Set(store.mataPelajaran.map((m) => m.id));
    const deduped: string[] = [];
    for (const item of rawList) {
      if (typeof item === 'string' && validMapelIds.has(item) && !deduped.includes(item)) {
        deduped.push(item);
      }
    }

    const snapshot = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    userRecord.kitabDiampuIds = deduped;
    addAuditLog(store, {
      aksi: 'PERBARUI_KITAB_DIAMPU',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${deduped.length} Kitab / Mapel`,
      detail: `Memperbarui daftar kitab/mata pelajaran yang diampu oleh ${user.nama}.`,
      status: 'berhasil',
    });

    await persistOrThrow(store, ['users', 'auditLogs'], snapshot, 'Menyimpan daftar kitab');
    return { user: toPublicUser(userRecord, store) } as T;
  }

  // -------------------------------------------------------------------------
  // OVERVIEW SUMMARY
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/overview') {
    await refreshAllFromSupabaseIfStale(store, query.get('refresh') === '1', false);
    const scopedIds = getScopedSantriIds(user);

    const visibleSantri = scopedIds
      ? store.santri.filter((s) => scopedIds.includes(s.id))
      : store.santri;

    const visibleIzin = scopedIds
      ? store.perizinan.filter((p) => scopedIds.includes(p.santriId))
      : store.perizinan;

    const visibleTagihan = scopedIds
      ? store.tagihan.filter((t) => scopedIds.includes(t.santriId))
      : store.tagihan;

    const visibleHafalan = scopedIds
      ? store.hafalan.filter((h) => scopedIds.includes(h.santriId))
      : store.hafalan;

    const visibleNilai = scopedIds
      ? store.nilai.filter((n) => scopedIds.includes(n.santriId))
      : store.nilai;

    const visibleAbsensi = scopedIds
      ? store.absensi.filter((a) => scopedIds.includes(a.santriId))
      : store.absensi;

    const totalPemasukan = store.kas
      .filter((k) => k.jenis === 'pemasukan')
      .reduce((acc, k) => acc + k.nominal, 0);
    const totalPengeluaran = store.kas
      .filter((k) => k.jenis === 'pengeluaran')
      .reduce((acc, k) => acc + k.nominal, 0);

    const rataNilai =
      visibleNilai.length > 0
        ? Math.round(
            (visibleNilai.reduce((acc, n) => acc + n.nilaiAkhir, 0) / visibleNilai.length) * 10
          ) / 10
        : 0;

    const hadirCount = visibleAbsensi.filter((a) => a.status === 'hadir').length;
    const persentaseHadir =
      visibleAbsensi.length > 0 ? Math.round((hadirCount / visibleAbsensi.length) * 100) : 100;

    const canSeeKasUtama =
      userHasRole(user, 'superadmin') ||
      (userHasRole(user, 'dewan_pengasuh') && store.keuanganConfig.tampilkanKasUtamaKePengasuh) ||
      (userHasRole(user, 'pengurus') && hasPengurusCapability(user, 'kas_utama'));

    const canSeeKasSantri =
      userHasRole(user, 'superadmin') ||
      userHasRole(user, 'dewan_pengasuh') ||
      userHasRole(user, 'pengurus');

    const currentPeriode = getJakartaTodayDate().slice(0, 7);
    const activeSantriList = store.santri.filter((s) => s.status === 'aktif');
    const kasSantriPeriodeIni = store.kasSantri.filter((k) => k.periode === currentPeriode);
    const kasSantriLunasPeriode = activeSantriList.filter((s) =>
      kasSantriPeriodeIni.some((k) => k.santriId === s.id && k.status === 'lunas')
    ).length;
    const totalKasSantriTerkumpul = store.kasSantri
      .filter((k) => k.status === 'lunas')
      .reduce((acc, k) => acc + k.nominal, 0);

    const visibleStaff = store.staff;

    return {
      role: user.role,
      metrics: {
        totalSantriAktif: visibleSantri.filter((s) => s.status === 'aktif').length,
        totalPendaftarBaru: visibleSantri.filter((s) => s.status === 'pendaftar_baru').length,
        totalAsatidz: visibleStaff.filter((s) => getStaffRanahList(s).includes('asatidz')).length,
        totalPengurus: visibleStaff.filter((s) => getStaffRanahList(s).includes('pengurus')).length,
        izinSedangKeluar: visibleIzin.filter((i) => i.status === 'sedang_keluar').length,
        izinMenunggu: visibleIzin.filter((i) => i.status === 'menunggu_persetujuan').length,
        izinTerlambat: visibleIzin.filter((i) => i.status === 'kembali_terlambat').length,
        verifikasiManualCount: visibleIzin.filter(
          (i) => i.metodeVerifikasiKeluar === 'manual' || i.metodeVerifikasiKembali === 'manual'
        ).length,
        persentaseHadir,
        rataNilai,
        hafalanMenungguUji: visibleHafalan.filter((h) => h.statusVerifikasi === 'menunggu').length,
        tagihanBelumBayar:
          canSeeKasUtama || user.role === 'wali_santri' || user.role === 'santri'
            ? visibleTagihan.filter((t) => t.status === 'belum_bayar').length
            : 0,
        tagihanMenungguVerifikasi:
          canSeeKasUtama || user.role === 'wali_santri' || user.role === 'santri'
            ? visibleTagihan.filter((t) => t.status === 'menunggu_verifikasi').length
            : 0,
        kasUtamaVisible: canSeeKasUtama,
        tampilkanKasUtamaKePengasuh: store.keuanganConfig.tampilkanKasUtamaKePengasuh,
        saldoKas: canSeeKasUtama ? totalPemasukan - totalPengeluaran : null,
        totalPemasukan: canSeeKasUtama ? totalPemasukan : null,
        totalPengeluaran: canSeeKasUtama ? totalPengeluaran : null,
        kasSantriSummary: canSeeKasSantri
          ? {
              periode: currentPeriode,
              nominalIuran: 10000,
              totalTerkumpul: totalKasSantriTerkumpul,
              jumlahLunasPeriode: kasSantriLunasPeriode,
              totalSantriAktif: activeSantriList.length,
            }
          : null,
      },
    } as T;
  }

  // -------------------------------------------------------------------------
  // SANTRI & PSB ROUTES
  // -------------------------------------------------------------------------

  const computeNextSequentialNis = (
    santriList: SantriRecord[],
    reservedNis?: Set<string>
  ): string => {
    let maxNumericNis = 0;
    const usedSet = new Set<string>();
    for (const s of santriList) {
      const raw = (s.nis || '').trim();
      if (!raw) continue;
      usedSet.add(raw.toLowerCase());
      if (/^\d{1,5}$/.test(raw)) {
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed > maxNumericNis) {
          maxNumericNis = parsed;
        }
      }
    }
    if (reservedNis) {
      for (const item of reservedNis) {
        const clean = item.trim();
        if (!clean) continue;
        usedSet.add(clean.toLowerCase());
        if (/^\d{1,5}$/.test(clean)) {
          const parsed = Number.parseInt(clean, 10);
          if (Number.isFinite(parsed) && parsed > maxNumericNis) {
            maxNumericNis = parsed;
          }
        }
      }
    }
    let candidateNum = maxNumericNis > 0 ? maxNumericNis + 1 : 1;
    let candidate = String(candidateNum).padStart(4, '0');
    while (usedSet.has(candidate.toLowerCase())) {
      candidateNum += 1;
      candidate = String(candidateNum).padStart(4, '0');
    }
    return candidate;
  };

  if (method === 'GET' && route === '/santri') {
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.santri.filter((s) => scopedIds.includes(s.id))
      : store.santri;
    return { data: list } as T;
  }

  if (method === 'GET' && route === '/santri/next-nis') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['santri'], true);
    }
    return { nextNis: computeNextSequentialNis(store.santri) } as T;
  }

  if (method === 'POST' && route === '/santri') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      !isTrueSuperadminAccount(user) &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      !hasPengurusCapability(user, 'psb_admin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Pendaftaran Santri Baru (PSB) hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB.',
        403
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['santri', 'users', 'daerahAsrama', 'kamarAsrama', 'kelas'],
        true
      );
    }

    const nama = cleanStr(body.nama, 120);
    const jenisKelamin: 'Putra' | 'Putri' = body.jenisKelamin === 'Putri' ? 'Putri' : 'Putra';
    const daerahId = normalizeRefId(cleanStr(body.daerahId, 60));
    const kamarId = normalizeRefId(cleanStr(body.kamarId, 60));

    const kamarObj = kamarId
      ? store.kamarAsrama.find((k) => normalizeRefId(k.id) === kamarId)
      : undefined;
    const daerahObj =
      (daerahId
        ? store.daerahAsrama.find((d) => normalizeRefId(d.id) === daerahId)
        : undefined) ??
      (kamarObj
        ? store.daerahAsrama.find((d) =>
            kamarBelongsToDaerah(kamarObj, d, store.daerahAsrama)
          )
        : undefined);

    if (daerahObj && kamarObj && !kamarBelongsToDaerah(kamarObj, daerahObj, store.daerahAsrama)) {
      throw new BackendHttpError(
        'Kamar yang dipilih tidak berada di dalam Daerah / Asrama tujuan.',
        400
      );
    }

    const asrama =
      daerahObj?.namaDaerah ||
      kamarObj?.namaDaerah ||
      cleanStr(body.asrama, 80) ||
      (jenisKelamin === 'Putri' ? 'Asrama Khadijah' : 'Asrama Al-Farabi');
    const kamar = kamarObj?.namaKamar || cleanStr(body.kamar, 40) || '101';

    const jenjang = cleanStr(body.jenjang, 60) || 'Tsanawiyah / VII';
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 40));
    const namaWali = cleanStr(body.namaWali, 120);
    const kontakWali = cleanStr(body.kontakWali, 50) || '-';
    const angkatan = cleanStr(body.angkatan, 30) || '2026/2027';
    const statusMasuk = body.statusMasuk === 'PINDAHAN' ? 'PINDAHAN' : 'BARU';
    const tempatLahir = cleanStr(body.tempatLahir, 80);
    const tanggalLahir = cleanStr(body.tanggalLahir, 20);
    const nik = cleanStr(body.nik, 30);
    const noKk = cleanStr(body.noKk, 30);
    const provinsi = cleanStr(body.provinsi, 80);
    const kabupaten = cleanStr(body.kabupaten, 80);
    const kecamatan = cleanStr(body.kecamatan, 80);
    const desa = cleanStr(body.desa, 80);
    const jalan = cleanStr(body.jalan, 160);
    const namaAyah = cleanStr(body.namaAyah, 120);
    const namaIbu = cleanStr(body.namaIbu, 120);
    const fotoUrl =
      typeof body.fotoUrl === 'string' && body.fotoUrl.length <= 350_000
        ? body.fotoUrl
        : undefined;

    const kotaAsal =
      cleanStr(body.kotaAsal, 80) || kabupaten || provinsi || 'Indonesia';

    const status =
      body.status === 'aktif' || body.status === 'pendaftar_baru' ? body.status : 'aktif';

    if (!nama || !namaWali) {
      throw new BackendHttpError('Nama lengkap santri dan nama wali wajib diisi.', 400);
    }

    const kelasObj = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelasObj) {
      throw new BackendHttpError('Silakan pilih Kelas / Halaqah tujuan terlebih dahulu.', 400);
    }

    const isAdminActor = userHasRole(user, 'superadmin');
    const manualNisOverride = isAdminActor && body.manualNisOverride === true;
    const requestedNis = cleanStr(body.nis, 30);

    let nis: string;
    if (manualNisOverride && requestedNis) {
      if (store.santri.some((s) => normalizeTextKey(s.nis) === normalizeTextKey(requestedNis))) {
        throw new BackendHttpError(
          `NIS ${requestedNis} sudah terdaftar di sistem. Gunakan NIS lain yang belum dipakai.`,
          409
        );
      }
      nis = requestedNis;
    } else {
      // Hitung ulang dari data Supabase terbaru agar aman terhadap pendaftaran bersamaan
      nis = computeNextSequentialNis(store.santri);
    }

    const tahunParsed = Number.parseInt(angkatan.slice(0, 4), 10);
    const tahunMasuk = Number.isFinite(tahunParsed) && tahunParsed > 1400 ? tahunParsed : 2026;
    const snapshot = captureCollectionSnapshot(store, ['santri', 'users', 'auditLogs']);

    const newSantri: SantriRecord = {
      id: genId('snt'),
      nis,
      nama,
      jenisKelamin,
      asrama,
      kamar,
      daerahId: daerahObj?.id,
      kamarId: kamarObj?.id,
      jenjang,
      kelasId: kelasObj.id,
      namaKelas: kelasObj.namaKelas,
      waliId: genId('wali'),
      namaWali,
      kontakWali,
      status,
      tahunMasuk,
      angkatan,
      statusMasuk,
      tempatLahir,
      tanggalLahir,
      nik,
      noKk,
      provinsi,
      kabupaten,
      kecamatan,
      desa,
      jalan,
      namaAyah,
      namaIbu,
      fotoUrl,
      qrCodeToken: generateOpaqueQrToken(),
      poinKedisiplinan: 100,
      targetJuz: normalizeTargetJuzValue(body.targetJuz),
      targetJuzExplicit: normalizeTargetJuzValue(body.targetJuz) !== null,
      tahfidzStatus:
        normalizeTahfidzStatus(body.tahfidzStatus) ??
        (normalizeTargetJuzValue(body.targetJuz) !== null ? 'aktif' : 'belum_diatur'),
      capaianJuz: 0,
      kotaAsal,
    };

    store.santri.unshift(newSantri);

    const activationCode = generateActivationCode('SNT');
    store.users.push({
      id: genId('usr-santri'),
      username: `santri.${nis}`,
      nama,
      role: 'santri',
      jabatan: `Santri ${jenjang}`,
      unit: `${asrama} · Kamar ${kamar}`,
      kodeIdentitas: nis,
      santriId: newSantri.id,
      passwordHash: '',
      activationCode,
      isActivated: false,
      isActive: true,
      mustChangePassword: true,
      lastLoginAt: null,
    });

    addAuditLog(store, {
      aksi: 'PENDAFTARAN_SANTRI_BARU',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${nama} (NIS ${nis})`,
      detail: `Santri baru didaftarkan (${asrama} · Kamar ${kamar} · ${kelasObj.namaKelas}) dengan kode aktivasi ${activationCode}.`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'users', 'auditLogs'],
      snapshot,
      'Menyimpan pendaftaran santri'
    );
    return { data: newSantri, activationCode } as T;
  }

  if (method === 'POST' && route === '/santri/bulk-import') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      !userHasRole(user, 'superadmin') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      !hasPengurusCapability(user, 'psb_admin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Impor data santri hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB atau Superadmin.',
        403
      );
    }

    const rawRows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
    if (rawRows.length === 0) {
      throw new BackendHttpError('Tidak ada baris data santri untuk diimpor.', 400);
    }
    if (rawRows.length > 500) {
      throw new BackendHttpError('Maksimal 500 baris data santri per sekali impor.', 400);
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['santri', 'users', 'kelas', 'daerahAsrama', 'kamarAsrama'],
        true
      );
    }

    const snapshot = captureCollectionSnapshot(store, ['santri', 'users', 'kelas', 'auditLogs']);
    const insertedList: SantriRecord[] = [];
    const errors: string[] = [];
    let skipped = 0;
    let touchedKelas = false;

    for (let i = 0; i < rawRows.length; i += 1) {
      const row = rawRows[i] || {};
      const rowNum = i + 2;
      const nama = cleanStr(row.nama, 120);
      if (!nama) {
        skipped += 1;
        errors.push(`Baris ${rowNum}: Nama santri kosong.`);
        continue;
      }

      const jkRaw = cleanStr(row.jenisKelamin, 20).toLowerCase();
      const jenisKelamin: 'Putra' | 'Putri' =
        jkRaw === 'putri' || jkRaw === 'p' || jkRaw === 'perempuan'
          ? 'Putri'
          : 'Putra';

      const requestedNis = cleanStr(row.nis, 30);
      let nis = requestedNis;
      if (!nis) {
        const reserved = new Set(insertedList.map((item) => item.nis));
        nis = computeNextSequentialNis(store.santri, reserved);
      } else if (store.santri.some((s) => normalizeTextKey(s.nis) === normalizeTextKey(nis))) {
        skipped += 1;
        errors.push(`Baris ${rowNum}: NIS ${nis} (${nama}) sudah terdaftar.`);
        continue;
      }

      const kelasInput = cleanStr(row.kelas ?? row.namaKelas ?? row.kelasId, 100);
      let kelasObj = kelasInput
        ? store.kelas.find(
            (k) =>
              normalizeRefId(k.id) === normalizeRefId(kelasInput) ||
              normalizeTextKey(k.namaKelas) === normalizeTextKey(kelasInput)
          )
        : store.kelas[0];

      if (!kelasObj && kelasInput) {
        kelasObj = {
          id: genId('kls'),
          namaKelas: kelasInput,
          program: cleanStr(row.jenjang, 60) || '',
        };
        store.kelas.push(kelasObj);
        touchedKelas = true;
      }

      const asramaInput = cleanStr(row.asrama, 80);
      const daerahObj = asramaInput
        ? store.daerahAsrama.find(
            (d) =>
              normalizeRefId(d.id) === normalizeRefId(asramaInput) ||
              normalizeTextKey(d.namaDaerah) === normalizeTextKey(asramaInput)
          )
        : undefined;
      const kamarInput = cleanStr(row.kamar, 40) || '101';
      const kamarObj = store.kamarAsrama.find(
        (k) =>
          (!daerahObj || kamarBelongsToDaerah(k, daerahObj, store.daerahAsrama)) &&
          normalizeTextKey(k.namaKamar) === normalizeTextKey(kamarInput)
      );
      const asrama =
        daerahObj?.namaDaerah ||
        kamarObj?.namaDaerah ||
        asramaInput ||
        (jenisKelamin === 'Putri' ? 'Asrama Khadijah' : 'Asrama Al-Farabi');
      const kamar = kamarObj?.namaKamar || kamarInput;
      const jenjang = cleanStr(row.jenjang, 60) || 'Tsanawiyah / VII';
      const namaWali = cleanStr(row.namaWali, 120) || `Wali ${nama}`;
      const kontakWali = cleanStr(row.kontakWali, 50) || '-';
      const kotaAsal = cleanStr(row.kotaAsal, 80) || 'Indonesia';
      const statusRaw = cleanStr(row.status, 30).toLowerCase();
      const status: SantriRecord['status'] =
        statusRaw === 'cuti'
          ? 'cuti'
          : statusRaw === 'pendaftar_baru' || statusRaw === 'psb'
          ? 'pendaftar_baru'
          : 'aktif';

      const newSantri: SantriRecord = {
        id: genId('snt'),
        nis,
        nama,
        jenisKelamin,
        asrama,
        kamar,
        daerahId: daerahObj?.id,
        kamarId: kamarObj?.id,
        jenjang,
        kelasId: kelasObj?.id ?? '',
        namaKelas: kelasObj?.namaKelas ?? kelasInput,
        waliId: genId('wali'),
        namaWali,
        kontakWali,
        status,
        tahunMasuk: new Date().getFullYear(),
        qrCodeToken: generateOpaqueQrToken(),
        poinKedisiplinan: 100,
        targetJuz: normalizeTargetJuzValue(row.targetJuz),
        targetJuzExplicit: normalizeTargetJuzValue(row.targetJuz) !== null,
        tahfidzStatus:
          normalizeTahfidzStatus(row.tahfidzStatus) ??
          (normalizeTargetJuzValue(row.targetJuz) !== null ? 'aktif' : 'belum_diatur'),
        capaianJuz: 0,
        kotaAsal,
      };

      store.santri.unshift(newSantri);
      insertedList.push(newSantri);

      const activationCode = generateActivationCode('SNT');
      store.users.push({
        id: genId('usr-santri'),
        username: `santri.${nis}`,
        nama,
        role: 'santri',
        jabatan: `Santri ${jenjang}`,
        unit: `${asrama} · Kamar ${kamar}`,
        kodeIdentitas: nis,
        santriId: newSantri.id,
        passwordHash: '',
        activationCode,
        isActivated: false,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: null,
      });
    }

    addAuditLog(store, {
      aksi: 'IMPOR_SANTRI_MASSAL',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${insertedList.length} Santri`,
      detail: `Impor massal data santri: ${insertedList.length} berhasil ditambahkan, ${skipped} dilewati.`,
      status: insertedList.length > 0 ? 'berhasil' : 'peringatan',
    });

    await persistOrThrow(
      store,
      touchedKelas
        ? ['santri', 'users', 'kelas', 'auditLogs']
        : ['santri', 'users', 'auditLogs'],
      snapshot,
      'Menyimpan impor data santri'
    );

    return {
      inserted: insertedList.length,
      skipped,
      errors: errors.slice(0, 20),
      data: insertedList,
    } as T;
  }

  if (method === 'PATCH' && route === '/santri/me/photo') {
    requireRole(user, ['santri']);
    const santriId = user.santriId;
    if (!santriId) {
      throw new BackendHttpError('Profil santri tidak tertaut pada akun ini.', 404);
    }

    const rawFotoUrl = typeof body.fotoUrl === 'string' ? body.fotoUrl.trim() : '';
    if (rawFotoUrl !== '' && !isAllowedFotoUrl(rawFotoUrl)) {
      throw new BackendHttpError(
        'Format foto profil tidak valid atau ukuran melebihi batas (maksimal 350 KB terkompresi).',
        400
      );
    }

    const target = store.santri.find((s) => s.id === santriId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    const snapshotMePhoto = captureCollectionSnapshot(store, ['santri', 'users', 'auditLogs']);
    target.fotoUrl = rawFotoUrl;
    const userRecord = store.users.find((u) => u.id === user.id);
    if (userRecord) {
      userRecord.fotoUrl = rawFotoUrl || undefined;
    }

    addAuditLog(store, {
      aksi: rawFotoUrl ? 'PERBARUI_FOTO_PROFIL_SANTRI' : 'HAPUS_FOTO_PROFIL_SANTRI',
      kategori: 'Autentikasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: rawFotoUrl
        ? 'Santri memperbarui foto profil secara mandiri.'
        : 'Santri menghapus foto profil secara mandiri.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'users', 'auditLogs'],
      snapshotMePhoto,
      'Menyimpan foto profil santri'
    );
    return { data: target } as T;
  }

  if (method === 'PATCH' && route === '/santri/me/face') {
    requireRole(user, ['santri']);
    const santriId = user.santriId;
    if (!santriId) {
      throw new BackendHttpError('Profil santri tidak tertaut pada akun ini.', 404);
    }

    const target = store.santri.find((s) => s.id === santriId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    const rawDesc = body.faceDescriptor;
    const rawThumb = body.faceThumbnail;
    if (!isValidFaceDescriptor(rawDesc) || !isValidFaceThumbnail(rawThumb)) {
      throw new BackendHttpError(
        'Data pemindaian wajah atau thumbnail tidak valid. Ulangi perekaman wajah.',
        400
      );
    }

    const snapshotMeFace = captureCollectionSnapshot(store, ['santri', 'auditLogs']);
    const normalizedDesc = l2NormalizeFaceDescriptor(rawDesc);
    target.faceEnrolled = true;
    target.faceSamples = appendSantriFaceSample(
      target.faceSamples,
      target.faceDescriptor,
      normalizedDesc
    );
    target.faceDescriptor = normalizedDesc;
    target.faceThumbnail = rawThumb.trim();
    target.faceEnrolledAt = new Date().toISOString();

    addAuditLog(store, {
      aksi: 'DAFTAR_WAJAH_SANTRI_MANDIRI',
      kategori: 'Autentikasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: 'Santri mendaftarkan/memperbarui profil pemindaian wajah secara mandiri.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'auditLogs'],
      snapshotMeFace,
      'Menyimpan data wajah santri'
    );
    return { ok: true, data: target } as T;
  }

  if (method === 'PATCH' && route === '/santri/me/biodata') {
    requireRole(user, ['santri']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['santri', 'users'], true);
    }
    const requestedSantriId =
      userHasRole(user, 'superadmin') && typeof body.santriId === 'string' && body.santriId.trim()
        ? cleanStr(body.santriId, 60)
        : undefined;
    const santriId = requestedSantriId || user.santriId;
    if (!santriId) {
      throw new BackendHttpError('Profil santri tidak tertaut pada akun ini.', 404);
    }

    const target = store.santri.find((s) => s.id === santriId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    const namaWali = cleanStr(body.namaWali, 120);
    if (!namaWali) {
      throw new BackendHttpError('Nama Wali Penanggung Jawab wajib diisi.', 400);
    }

    const snapshotBiodata = captureCollectionSnapshot(store, ['santri', 'auditLogs']);
    if (body.jenisKelamin === 'Putra' || body.jenisKelamin === 'Putri') {
      target.jenisKelamin = body.jenisKelamin;
    }
    if (typeof body.tempatLahir === 'string') {
      target.tempatLahir = cleanStr(body.tempatLahir, 80);
    }
    if (typeof body.tanggalLahir === 'string') {
      target.tanggalLahir = cleanStr(body.tanggalLahir, 20);
    }
    if (typeof body.nik === 'string') {
      target.nik = cleanStr(body.nik, 30);
    }
    if (typeof body.noKk === 'string') {
      target.noKk = cleanStr(body.noKk, 30);
    }
    if (typeof body.provinsi === 'string') {
      target.provinsi = cleanStr(body.provinsi, 80);
    }
    if (typeof body.kabupaten === 'string') {
      target.kabupaten = cleanStr(body.kabupaten, 80);
    }
    if (typeof body.kecamatan === 'string') {
      target.kecamatan = cleanStr(body.kecamatan, 80);
    }
    if (typeof body.desa === 'string') {
      target.desa = cleanStr(body.desa, 80);
    }
    if (typeof body.jalan === 'string') {
      target.jalan = cleanStr(body.jalan, 160);
    }
    if (typeof body.kotaAsal === 'string' && body.kotaAsal.trim()) {
      target.kotaAsal = cleanStr(body.kotaAsal, 80);
    } else if (typeof body.kabupaten === 'string' || typeof body.provinsi === 'string') {
      target.kotaAsal = target.kabupaten || target.provinsi || target.kotaAsal || 'Indonesia';
    }
    if (typeof body.namaAyah === 'string') {
      target.namaAyah = cleanStr(body.namaAyah, 120);
    }
    if (typeof body.namaIbu === 'string') {
      target.namaIbu = cleanStr(body.namaIbu, 120);
    }
    target.namaWali = namaWali;
    if (typeof body.kontakWali === 'string') {
      target.kontakWali = cleanStr(body.kontakWali, 50) || '-';
    }

    addAuditLog(store, {
      aksi: 'PERBARUI_BIODATA_SANTRI_MANDIRI',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail:
        'Santri melengkapi atau memperbarui biodata kependudukan, alamat, dan keluarga/wali secara mandiri.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'auditLogs'],
      snapshotBiodata,
      'Menyimpan biodata diri santri'
    );
    return { data: target } as T;
  }

  const santriFaceMatch = route.match(/^\/santri\/([^/]+)\/face$/);
  if (method === 'PATCH' && santriFaceMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const targetId = decodeURIComponent(santriFaceMatch[1]);
    const target = store.santri.find((s) => s.id === targetId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    if (
      !isTrueSuperadminAccount(user) &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      (user.komplek === 'Putra' || user.komplek === 'Putri') &&
      target.jenisKelamin !== user.komplek
    ) {
      throw new BackendHttpError(
        `Akses ditolak. Akun pengurus hanya berwenang pada komplek santri ${user.komplek}.`,
        403
      );
    }

    const rawDesc = body.faceDescriptor;
    const rawThumb = body.faceThumbnail;
    if (!isValidFaceDescriptor(rawDesc) || !isValidFaceThumbnail(rawThumb)) {
      throw new BackendHttpError(
        'Data deskriptor wajah atau thumbnail tidak valid. Ulangi perekaman kamera.',
        400
      );
    }

    const snapshotFace = captureCollectionSnapshot(store, ['santri', 'auditLogs']);
    const normalizedDesc = l2NormalizeFaceDescriptor(rawDesc);
    target.faceEnrolled = true;
    target.faceSamples = appendSantriFaceSample(
      target.faceSamples,
      target.faceDescriptor,
      normalizedDesc
    );
    target.faceDescriptor = normalizedDesc;
    target.faceThumbnail = rawThumb.trim();
    target.faceEnrolledAt = new Date().toISOString();

    addAuditLog(store, {
      aksi: 'DAFTAR_WAJAH_SANTRI_GERBANG',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: 'Petugas gerbang mendaftarkan/memperbarui profil wajah santri.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'auditLogs'],
      snapshotFace,
      'Menyimpan data wajah gerbang'
    );
    return { ok: true, data: target } as T;
  }

  if (method === 'DELETE' && santriFaceMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const targetId = decodeURIComponent(santriFaceMatch[1]);
    const target = store.santri.find((s) => s.id === targetId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    if (
      !isTrueSuperadminAccount(user) &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      (user.komplek === 'Putra' || user.komplek === 'Putri') &&
      target.jenisKelamin !== user.komplek
    ) {
      throw new BackendHttpError(
        `Akses ditolak. Akun pengurus hanya berwenang pada komplek santri ${user.komplek}.`,
        403
      );
    }

    const snapshotFaceDel = captureCollectionSnapshot(store, ['santri', 'auditLogs']);
    target.faceEnrolled = false;
    delete target.faceDescriptor;
    delete target.faceSamples;
    delete target.faceThumbnail;
    delete target.faceEnrolledAt;

    addAuditLog(store, {
      aksi: 'HAPUS_WAJAH_SANTRI_GERBANG',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: 'Petugas gerbang menghapus profil wajah santri.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'auditLogs'],
      snapshotFaceDel,
      'Menghapus data wajah gerbang'
    );
    return { ok: true, data: target } as T;
  }

  const santriPatchMatch = route.match(/^\/santri\/([^/]+)$/);
  if (method === 'PATCH' && santriPatchMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const isSuperAdmin = isTrueSuperadminAccount(user);
    if (
      !isSuperAdmin &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      !hasPengurusCapability(user, 'psb_admin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Perubahan data induk santri hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['santri', 'users', 'daerahAsrama', 'kamarAsrama', 'kelas'],
        true
      );
    }
    const targetId = decodeURIComponent(santriPatchMatch[1]);
    const target = store.santri.find((s) => s.id === targetId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    if (
      !isSuperAdmin &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      (user.komplek === 'Putra' || user.komplek === 'Putri')
    ) {
      if (target.jenisKelamin !== user.komplek) {
        throw new BackendHttpError(
          `Akses ditolak. Akun pengurus hanya berwenang mengubah data santri komplek ${user.komplek}.`,
          403
        );
      }
      if (
        (body.jenisKelamin === 'Putra' || body.jenisKelamin === 'Putri') &&
        body.jenisKelamin !== user.komplek
      ) {
        throw new BackendHttpError(
          `Akses ditolak. Akun pengurus komplek ${user.komplek} tidak dapat mengubah jenis kelamin santri ke ${body.jenisKelamin}.`,
          403
        );
      }
    }

    const snapshotPatch = captureCollectionSnapshot(store, ['santri', 'users', 'auditLogs']);
    const prevNis = target.nis;

    if (typeof body.nis === 'string') {
      const nextNis = cleanStr(body.nis, 30);
      if (!nextNis) {
        throw new BackendHttpError('NIS santri tidak boleh kosong.', 400);
      }
      if (normalizeTextKey(nextNis) !== normalizeTextKey(target.nis)) {
        if (!isSuperAdmin) {
          throw new BackendHttpError(
            'Akses ditolak: Perubahan NIS hanya dapat dilakukan oleh Superadmin / Admin.',
            403
          );
        }
        const duplicateNis = store.santri.some(
          (s) => s.id !== target.id && normalizeTextKey(s.nis) === normalizeTextKey(nextNis)
        );
        if (duplicateNis) {
          throw new BackendHttpError(
            `NIS ${nextNis} sudah digunakan santri lain. Gunakan NIS yang unik.`,
            409
          );
        }
        target.nis = nextNis;
      }
    }

    if (typeof body.nama === 'string' && body.nama.trim()) {
      target.nama = cleanStr(body.nama, 120);
    }
    if (body.jenisKelamin === 'Putra' || body.jenisKelamin === 'Putri') {
      target.jenisKelamin = body.jenisKelamin;
    }
    if (
      body.status &&
      (body.status === 'aktif' ||
        body.status === 'cuti' ||
        body.status === 'alumni' ||
        body.status === 'pendaftar_baru')
    ) {
      target.status = body.status;
    }
    if (typeof body.jenjang === 'string' && body.jenjang.trim()) {
      target.jenjang = cleanStr(body.jenjang, 60);
    }
    if (typeof body.angkatan === 'string') {
      const nextAngkatan = cleanStr(body.angkatan, 30);
      target.angkatan = nextAngkatan || undefined;
      if (nextAngkatan) {
        const tahunParsed = Number.parseInt(nextAngkatan.slice(0, 4), 10);
        if (Number.isFinite(tahunParsed) && tahunParsed > 1400) {
          target.tahunMasuk = tahunParsed;
        }
      }
    }
    if (body.statusMasuk === 'BARU' || body.statusMasuk === 'PINDAHAN') {
      target.statusMasuk = body.statusMasuk;
    }
    if (typeof body.tempatLahir === 'string') {
      target.tempatLahir = cleanStr(body.tempatLahir, 80);
    }
    if (typeof body.tanggalLahir === 'string') {
      target.tanggalLahir = cleanStr(body.tanggalLahir, 20);
    }
    if (typeof body.nik === 'string') {
      target.nik = cleanStr(body.nik, 30);
    }
    if (typeof body.noKk === 'string') {
      target.noKk = cleanStr(body.noKk, 30);
    }
    if (typeof body.provinsi === 'string') {
      target.provinsi = cleanStr(body.provinsi, 80);
    }
    if (typeof body.kabupaten === 'string') {
      target.kabupaten = cleanStr(body.kabupaten, 80);
    }
    if (typeof body.kecamatan === 'string') {
      target.kecamatan = cleanStr(body.kecamatan, 80);
    }
    if (typeof body.desa === 'string') {
      target.desa = cleanStr(body.desa, 80);
    }
    if (typeof body.jalan === 'string') {
      target.jalan = cleanStr(body.jalan, 160);
    }
    if (typeof body.namaAyah === 'string') {
      target.namaAyah = cleanStr(body.namaAyah, 120);
    }
    if (typeof body.namaIbu === 'string') {
      target.namaIbu = cleanStr(body.namaIbu, 120);
    }
    if (typeof body.namaWali === 'string' && body.namaWali.trim()) {
      target.namaWali = cleanStr(body.namaWali, 120);
    }
    if (typeof body.kontakWali === 'string') {
      target.kontakWali = cleanStr(body.kontakWali, 50) || '-';
    }
    if (typeof body.kotaAsal === 'string' && body.kotaAsal.trim()) {
      target.kotaAsal = cleanStr(body.kotaAsal, 80);
    } else if (typeof body.kabupaten === 'string' || typeof body.provinsi === 'string') {
      target.kotaAsal = target.kabupaten || target.provinsi || target.kotaAsal || 'Indonesia';
    }
    if (body.fotoUrl === '' || body.fotoUrl === null) {
      target.fotoUrl = undefined;
    } else if (typeof body.fotoUrl === 'string' && body.fotoUrl.trim()) {
      const candidateFoto = body.fotoUrl.trim();
      if (!isAllowedFotoUrl(candidateFoto)) {
        throw new BackendHttpError('Format URL atau gambar pas foto santri tidak valid.', 400);
      }
      target.fotoUrl = candidateFoto;
    }
    if (typeof body.qrCodeToken === 'string' && body.qrCodeToken.trim()) {
      const nextQr = cleanStr(body.qrCodeToken, 80);
      const duplicateQr = store.santri.some(
        (s) => s.id !== target.id && normalizeTextKey(s.qrCodeToken) === normalizeTextKey(nextQr)
      );
      if (duplicateQr) {
        throw new BackendHttpError('Token QR Kartu tersebut sudah dipakai santri lain.', 409);
      }
      target.qrCodeToken = nextQr;
    }

    if (typeof body.kelasId === 'string' && body.kelasId.trim()) {
      const kelasObj = store.kelas.find(
        (k) => normalizeRefId(k.id) === normalizeRefId(body.kelasId)
      );
      if (!kelasObj) {
        throw new BackendHttpError('Kelas / Halaqah tujuan tidak ditemukan.', 404);
      }
      target.kelasId = kelasObj.id;
      target.namaKelas = kelasObj.namaKelas;
    }

    if (typeof body.kamarId === 'string' && body.kamarId.trim()) {
      const kamarObj = store.kamarAsrama.find(
        (k) => normalizeRefId(k.id) === normalizeRefId(body.kamarId)
      );
      if (!kamarObj) {
        throw new BackendHttpError('Kamar asrama tujuan tidak ditemukan.', 404);
      }
      const daerahObj = store.daerahAsrama.find((d) =>
        kamarBelongsToDaerah(kamarObj, d, store.daerahAsrama)
      );
      target.kamarId = kamarObj.id;
      target.kamar = kamarObj.namaKamar;
      target.daerahId = daerahObj?.id ?? normalizeRefId(kamarObj.daerahId);
      target.asrama = daerahObj?.namaDaerah ?? kamarObj.namaDaerah;
    } else if (typeof body.daerahId === 'string' && body.daerahId.trim()) {
      const daerahObj = store.daerahAsrama.find(
        (d) => normalizeRefId(d.id) === normalizeRefId(body.daerahId)
      );
      if (!daerahObj) {
        throw new BackendHttpError('Daerah / Asrama tujuan tidak ditemukan.', 404);
      }
      target.daerahId = daerahObj.id;
      target.asrama = daerahObj.namaDaerah;
      if (typeof body.kamar === 'string' && body.kamar.trim()) {
        target.kamar = cleanStr(body.kamar, 40);
      }
    } else {
      if (typeof body.asrama === 'string' && body.asrama.trim()) {
        target.asrama = cleanStr(body.asrama, 80);
      }
      if (typeof body.kamar === 'string' && body.kamar.trim()) {
        target.kamar = cleanStr(body.kamar, 40);
      }
    }

    const dirtyKeys = ['santri'];
    const linkedUser = store.users.find(
      (u) =>
        u.role === 'santri' &&
        (u.santriId === target.id ||
          normalizeTextKey(u.kodeIdentitas) === normalizeTextKey(prevNis))
    );
    if (linkedUser) {
      linkedUser.nama = target.nama;
      linkedUser.kodeIdentitas = target.nis;
      if (linkedUser.username === `santri.${prevNis}`) {
        linkedUser.username = `santri.${target.nis}`;
      }
      linkedUser.jabatan = `Santri ${target.jenjang}`;
      linkedUser.unit = `${target.asrama} · Kamar ${target.kamar}`;
      dirtyKeys.push('users');
    }

    addAuditLog(store, {
      aksi: 'UBAH_DATA_SANTRI',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: `Memperbarui profil santri (${target.asrama} · Kamar ${target.kamar} · ${target.namaKelas || target.jenjang} · Status ${target.status}).`,
      status: 'berhasil',
    });
    dirtyKeys.push('auditLogs');

    await persistOrThrow(store, dirtyKeys, snapshotPatch, 'Memperbarui data santri');
    return { data: target } as T;
  }

  const executeDeleteSantriIds = async (
    rawIds: string[],
    mode: 'single' | 'bulk'
  ): Promise<{ ok: true; deletedCount: number; deletedIds: string[] }> => {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      !isTrueSuperadminAccount(user) &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      !hasPengurusCapability(user, 'psb_admin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Penghapusan data santri hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB.',
        403
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['santri', 'users'], true);
    }

    const uniqueIds = Array.from(
      new Set(
        rawIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter(Boolean)
      )
    ).slice(0, 500);

    if (uniqueIds.length === 0) {
      throw new BackendHttpError('Pilih minimal 1 data santri untuk dihapus.', 400);
    }

    const idSet = new Set(uniqueIds);
    const matchedSantri = store.santri.filter((s) => idSet.has(s.id));
    if (matchedSantri.length === 0) {
      throw new BackendHttpError('Data santri yang dipilih tidak ditemukan.', 404);
    }

    const matchedIds = new Set(matchedSantri.map((s) => s.id));
    const matchedNisKeys = new Set(matchedSantri.map((s) => normalizeTextKey(s.nis)));
    const snapshotDel = captureCollectionSnapshot(store, ['santri', 'users', 'auditLogs']);

    store.santri = store.santri.filter((s) => !matchedIds.has(s.id));

    const dirtyKeys = ['santri', 'auditLogs'];
    const removedUserIds: string[] = [];
    let usersModified = false;

    store.users = store.users.filter((u) => {
      if (
        u.role === 'santri' &&
        ((u.santriId && matchedIds.has(u.santriId)) ||
          matchedNisKeys.has(normalizeTextKey(u.kodeIdentitas)))
      ) {
        removedUserIds.push(u.id);
        usersModified = true;
        return false;
      }
      return true;
    });

    for (const u of store.users) {
      if (Array.isArray(u.anakIds) && u.anakIds.some((id) => matchedIds.has(id))) {
        u.anakIds = u.anakIds.filter((id) => !matchedIds.has(id));
        usersModified = true;
      }
      if (Array.isArray(u.linkedSantriIds) && u.linkedSantriIds.some((id) => matchedIds.has(id))) {
        u.linkedSantriIds = u.linkedSantriIds.filter((id) => !matchedIds.has(id));
        usersModified = true;
      }
      if (u.santriId && matchedIds.has(u.santriId)) {
        u.santriId = undefined;
        usersModified = true;
      }
    }

    if (usersModified) {
      dirtyKeys.push('users');
    }

    const previewNames = matchedSantri
      .slice(0, 5)
      .map((s) => `${s.nama} (NIS ${s.nis})`)
      .join(', ');
    const moreSuffix =
      matchedSantri.length > 5 ? ` dan ${matchedSantri.length - 5} santri lainnya` : '';

    addAuditLog(store, {
      aksi: mode === 'bulk' ? 'HAPUS_MASSAL_SANTRI' : 'HAPUS_SANTRI',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target:
        mode === 'single'
          ? `${matchedSantri[0].nama} (NIS ${matchedSantri[0].nis})`
          : `${matchedSantri.length} Santri Terpilih`,
      detail: `Menghapus permanen ${matchedSantri.length} data santri: ${previewNames}${moreSuffix}.`,
      status: 'peringatan',
    });

    await persistOrThrow(
      store,
      dirtyKeys,
      snapshotDel,
      mode === 'bulk' ? 'Menghapus massal data santri' : 'Menghapus data santri'
    );

    removedUserIds.forEach((uid) => revokeAllUserSessions(uid));

    return {
      ok: true,
      deletedCount: matchedSantri.length,
      deletedIds: matchedSantri.map((s) => s.id),
    };
  };

  if (method === 'POST' && route === '/santri/bulk-delete') {
    const rawIds = Array.isArray(body.ids) ? (body.ids as string[]) : [];
    const result = await executeDeleteSantriIds(rawIds, 'bulk');
    return result as T;
  }

  const santriDeleteMatch = route.match(/^\/santri\/([^/]+)$/);
  if (method === 'DELETE' && santriDeleteMatch) {
    const targetId = decodeURIComponent(santriDeleteMatch[1]);
    const result = await executeDeleteSantriIds([targetId], 'single');
    return result as T;
  }

  // -------------------------------------------------------------------------
  // STAFF MONITORING
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/staff') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'superadmin']);
    const enriched = getEnrichedStaffList(store);
    return { data: enriched } as T;
  }

  // -------------------------------------------------------------------------
  // PERIZINAN & VERIFICATION ROUTES
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/perizinan') {
    if (isSupabaseConfigured()) {
      await refreshAllFromSupabaseIfStale(store, query.get('refresh') === '1', false);
    } else {
      syncStoreFromLocalStorage();
    }
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.perizinan.filter((p) => scopedIds.includes(p.santriId))
      : store.perizinan;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/perizinan') {
    requireRole(user, ['wali_santri', 'pengurus', 'dewan_pengasuh']);
    const requestedSumber = cleanStr(body.sumberPengajuan, 30);
    const isStaffActor =
      userHasRole(user, 'superadmin') ||
      userHasRole(user, 'dewan_pengasuh') ||
      userHasRole(user, 'pengurus');
    const isWaliSubmission =
      !isStaffActor ||
      user.authenticatedRole === 'wali_santri' ||
      requestedSumber === 'wali_santri';

    if (
      !isWaliSubmission &&
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !userHasRole(user, 'superadmin') &&
      !hasPengurusCapability(user, 'keamanan_izin') &&
      !hasPengurusCapability(user, 'rekomendasi_izin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Anda tidak memiliki wewenang pengajuan atau rekomendasi izin.',
        403
      );
    }

    const santriId = cleanStr(body.santriId, 60);
    const jenisIzinRaw = cleanStr(body.jenisIzin, 50);
    const tujuan = cleanStr(body.tujuan, 160) || 'Kediaman Orang Tua / Wali';
    const alasan = cleanStr(body.alasan, 300);
    const penjemput = cleanStr(body.penjemput, 120);
    const waktuKeluarRencana = cleanStr(body.waktuKeluarRencana, 40);
    const batasKembali = cleanStr(body.batasKembali, 40);

    const allowedJenis: PerizinanRecord['jenisIzin'][] = [
      'Izin Pulang',
      'Izin Berobat',
      'Izin Urusan Keluarga',
      'Izin Kegiatan Luar',
    ];
    const jenisIzin = allowedJenis.includes(jenisIzinRaw as PerizinanRecord['jenisIzin'])
      ? (jenisIzinRaw as PerizinanRecord['jenisIzin'])
      : 'Izin Pulang';

    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }

    if (user.role === 'wali_santri') {
      const scopedChildIds = getScopedSantriIds(user) ?? [];
      if (!scopedChildIds.includes(santri.id) && !scopedChildIds.includes(santri.nis)) {
        throw new BackendHttpError('Anda hanya dapat mengajukan izin untuk ananda sendiri.', 403);
      }
    }

    if (!alasan || !penjemput || !waktuKeluarRencana || !batasKembali) {
      throw new BackendHttpError(
        'Alasan, penjemput, jadwal keluar, dan batas kembali wajib diisi.',
        400
      );
    }

    const tOut = new Date(waktuKeluarRencana).getTime();
    const tDue = new Date(batasKembali).getTime();
    if (Number.isNaN(tOut) || Number.isNaN(tDue) || tDue < tOut) {
      throw new BackendHttpError(
        'Batas waktu kembali harus sama atau setelah rencana waktu keluar.',
        400
      );
    }

    const kodeIzin = nextSequentialCode(
      store.perizinan.map((p) => p.kodeIzin),
      'IZN-2026-',
      845,
      4
    );
    const autoApproved = isWaliSubmission ? false : canApproveOrVerifyIzin(user);
    const sumberPengajuan: NonNullable<PerizinanRecord['sumberPengajuan']> = isWaliSubmission
      ? 'wali_santri'
      : userHasRole(user, 'dewan_pengasuh') && !userHasRole(user, 'pengurus')
      ? 'dewan_pengasuh'
      : 'pengurus';
    const approverIdentity = formatApproverIdentity(user);
    const izinDirty = ['perizinan', 'auditLogs'];
    const izinSnapshot = captureCollectionSnapshot(store, izinDirty);

    const diajukanOlehLabel = isWaliSubmission
      ? user.hubunganWali
        ? `${user.nama} (${user.hubunganWali})`
        : `${user.nama} (Wali Santri)`
      : user.jabatan
      ? `${user.nama} (${user.jabatan})`
      : user.nama;

    const record: PerizinanRecord = {
      id: genId('izn'),
      kodeIzin,
      santriId: santri.id,
      namaSantri: santri.nama,
      nisSantri: santri.nis,
      asrama: santri.asrama,
      jenisIzin,
      tujuan,
      alasan,
      penjemput,
      diajukanOleh: diajukanOlehLabel,
      sumberPengajuan,
      disetujuiOleh: autoApproved ? approverIdentity : null,
      tanggalPengajuan: getJakartaNowIso(),
      waktuKeluarRencana,
      batasKembali,
      waktuKeluarAktual: null,
      waktuKembaliAktual: null,
      metodeVerifikasiKeluar: null,
      petugasKeluar: null,
      alasanManualKeluar: null,
      metodeVerifikasiKembali: null,
      petugasKembali: null,
      alasanManualKembali: null,
      keterlambatanMenit: 0,
      status: autoApproved ? 'disetujui' : 'menunggu_persetujuan',
      catatanPetugas: null,
    };

    store.perizinan.unshift(record);
    if (autoApproved) {
      addAuditLog(store, {
        aksi: 'PENGAJUAN_DAN_PERSETUJUAN_IZIN',
        kategori: 'Perizinan',
        aktorId: user.id,
        aktorNama: user.jabatan ? `${user.nama} (${user.jabatan})` : user.nama,
        aktorRole: user.role,
        target: `${record.kodeIzin} · ${record.namaSantri}`,
        detail: `Izin dibuat dan langsung disetujui oleh ${user.nama} (Jabatan: ${user.jabatan || '-'} · ID ${user.kodeIdentitas}).`,
        status: 'berhasil',
      });
    } else if (isWaliSubmission) {
      addAuditLog(store, {
        aksi: 'PENGAJUAN_IZIN_WALI',
        kategori: 'Perizinan',
        aktorId: user.id,
        aktorNama: diajukanOlehLabel,
        aktorRole: 'wali_santri',
        target: `${record.kodeIzin} · ${record.namaSantri}`,
        detail: `Wali santri mengajukan ${record.jenisIzin} ke ${record.tujuan} (penjemput: ${record.penjemput}) dan menunggu persetujuan pengurus.`,
        status: 'berhasil',
      });
    }
    await persistOrThrow(store, izinDirty, izinSnapshot, 'Menyimpan pengajuan izin');
    fireAndForgetPushNotification({
      title: autoApproved
        ? `Izin Santri Dicatat: ${record.namaSantri}`
        : `Pengajuan Izin Wali Santri: ${record.namaSantri}`,
      body: autoApproved
        ? `${record.jenisIzin} (${record.kodeIzin}) ke ${record.tujuan} telah dicatat dengan status disetujui.`
        : `${record.jenisIzin} (${record.kodeIzin}) ke ${record.tujuan} · Penjemput: ${record.penjemput} menunggu persetujuan pengurus.`,
      targetRoles: autoApproved
        ? ['wali_santri', 'santri', 'dewan_pengasuh']
        : ['pengurus', 'dewan_pengasuh'],
      targetSantriId: autoApproved ? record.santriId : undefined,
    });
    return { data: record } as T;
  }

  const izinDecisionMatch = route.match(/^\/perizinan\/([^/]+)\/decision$/);
  if (method === 'PATCH' && izinDecisionMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const id = decodeURIComponent(izinDecisionMatch[1]);
    const izin = store.perizinan.find((p) => p.id === id);
    if (!izin) {
      throw new BackendHttpError('Data perizinan tidak ditemukan.', 404);
    }

    if (!canApproveOrVerifyIzin(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_PERSETUJUAN_IZIN',
        kategori: 'Perizinan',
        aktorId: user.id,
        aktorNama: user.jabatan ? `${user.nama} (${user.jabatan})` : user.nama,
        aktorRole: user.role,
        target: `${izin.kodeIzin} · ${izin.namaSantri}`,
        detail: `Percobaan persetujuan/penolakan izin ditolak (Akses Khusus Divisi Keamanan).`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Persetujuan atau penolakan izin hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }

    if (izin.status !== 'menunggu_persetujuan') {
      throw new BackendHttpError(
        'Hanya pengajuan berstatus menunggu persetujuan yang dapat diputuskan.',
        400
      );
    }

    const decision = cleanStr(body.decision, 20);
    const catatan = cleanStr(body.catatan, 240);
    if (decision !== 'disetujui' && decision !== 'ditolak') {
      throw new BackendHttpError('Keputusan harus disetujui atau ditolak.', 400);
    }

    const snapshotDecision = captureCollectionSnapshot(store, ['perizinan', 'auditLogs']);
    const approverIdentity = formatApproverIdentity(user);
    izin.status = decision;
    izin.disetujuiOleh = approverIdentity;
    if (catatan) {
      izin.catatanPetugas = catatan;
    }
    addAuditLog(store, {
      aksi: decision === 'disetujui' ? 'PERSETUJUAN_IZIN' : 'PENOLAKAN_IZIN',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: user.jabatan ? `${user.nama} (${user.jabatan})` : user.nama,
      aktorRole: user.role,
      target: `${izin.kodeIzin} · ${izin.namaSantri}`,
      detail: `Status permohonan izin diubah menjadi ${decision} oleh ${user.nama} (Jabatan: ${user.jabatan || '-'} · ID ${user.kodeIdentitas}).`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['perizinan', 'auditLogs'],
      snapshotDecision,
      'Menyimpan keputusan izin'
    );
    fireAndForgetPushNotification({
      title:
        decision === 'disetujui'
          ? `Izin Disetujui: ${izin.namaSantri}`
          : `Izin Ditolak: ${izin.namaSantri}`,
      body:
        decision === 'disetujui'
          ? `${izin.jenisIzin} (${izin.kodeIzin}) telah disetujui oleh ${approverIdentity}. Ananda siap dijemput.`
          : `${izin.jenisIzin} (${izin.kodeIzin}) ditolak oleh ${approverIdentity}.${catatan ? ` Catatan: ${catatan}` : ''}`,
      targetRoles: ['wali_santri', 'santri', 'pengurus'],
      targetSantriId: izin.santriId,
    });
    return { data: izin } as T;
  }

  if (method === 'POST' && route === '/perizinan/gate-checkout') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (!canApproveOrVerifyIzin(user)) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pencatatan keluar gerbang hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }

    const santriId = cleanStr(body.santriId, 60);
    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan dalam Data Master.', 404);
    }
    const jenisIzinRaw = cleanStr(body.jenisIzin, 50);

    const isLiburanMode = jenisIzinRaw === 'Liburan Resmi';
    const existingActive = store.perizinan.find(
      (p) => p.santriId === santri.id && p.status === 'sedang_keluar'
    );
    if (existingActive) {
      throw new BackendHttpError(
        existingActive.jenisIzin === 'Liburan Resmi'
          ? `Santri sudah tercatat berstatus LIBURAN (${existingActive.kodeIzin}). Tidak dibuat catatan ganda.`
          : isLiburanMode
          ? `Santri masih memiliki izin insidental aktif (${existingActive.kodeIzin} · ${existingActive.jenisIzin}). Selesaikan di Mode Kembali terlebih dahulu.`
          : `Santri masih memiliki izin keluar aktif (${existingActive.kodeIzin}). Tidak dibuat izin ganda.`,
        409
      );
    }

    const metode = cleanStr(body.metode, 30) as VerificationMethod;
    const qrTokenInput = cleanStr(body.qrToken, 100);
    const petugasNama = cleanStr(body.petugasIdentitas, 120) || formatApproverIdentity(user);
    const alasanManual = cleanStr(body.alasanManual, 250);
    const waktuAktual = cleanStr(body.waktuAktual, 40) || getJakartaNowIso();
    const rawBatasKembali = cleanStr(body.batasKembali, 40);
    const batasKembali =
      rawBatasKembali ||
      (isLiburanMode && store.modeLiburan?.tanggalBerakhir
        ? `${store.modeLiburan.tanggalBerakhir}T23:59:00`
        : '');
    const defaultLiburanLabel = store.modeLiburan?.namaPeriode || 'Liburan Resmi Pondok Pesantren';
    const alasan = cleanStr(body.alasan, 300) || (isLiburanMode ? defaultLiburanLabel : '');
    const tujuan =
      cleanStr(body.tujuan, 160) ||
      (isLiburanMode ? 'Kepulangan Liburan Resmi Pondok' : alasan || 'Izin Keluar Pos Gerbang');

    if (!['qr_code', 'face_recognition', 'manual'].includes(metode)) {
      throw new BackendHttpError('Metode verifikasi tidak valid.', 400);
    }

    if (metode === 'qr_code' && qrTokenInput !== santri.qrCodeToken) {
      throw new BackendHttpError(
        'Kode QR tidak cocok dengan kartu santri terdaftar.',
        400
      );
    }

    if (metode === 'face_recognition' && !santri.faceEnrolled) {
      throw new BackendHttpError(
        'Wajah santri belum terdaftar — gunakan QR Code atau daftarkan wajah terlebih dahulu.',
        400
      );
    }

    if (metode === 'manual' && !alasanManual) {
      throw new BackendHttpError(
        'Verifikasi manual wajib mencantumkan alasan tertulis.',
        400
      );
    }

    if (!alasan || !batasKembali) {
      throw new BackendHttpError(
        isLiburanMode
          ? 'Batas tanggal kembali liburan wajib ditentukan.'
          : 'Alasan/tujuan keluar dan batas jam kembali wajib diisi.',
        400
      );
    }

    const tOut = new Date(waktuAktual).getTime();
    const tDue = new Date(batasKembali).getTime();
    if (Number.isNaN(tOut) || Number.isNaN(tDue) || tDue < tOut) {
      throw new BackendHttpError(
        'Batas waktu kembali harus sama atau setelah jam keluar.',
        400
      );
    }

    const allowedJenis: PerizinanRecord['jenisIzin'][] = [
      'Izin Pulang',
      'Izin Berobat',
      'Izin Urusan Keluarga',
      'Izin Kegiatan Luar',
      'Liburan Resmi',
    ];
    const jenisIzin = allowedJenis.includes(jenisIzinRaw as PerizinanRecord['jenisIzin'])
      ? (jenisIzinRaw as PerizinanRecord['jenisIzin'])
      : 'Izin Kegiatan Luar';

    const kodeIzin = nextSequentialCode(
      store.perizinan.map((p) => p.kodeIzin),
      'IZN-2026-',
      845,
      4
    );
    const snapshotGateOut = captureCollectionSnapshot(store, ['perizinan', 'auditLogs']);
    const record: PerizinanRecord = {
      id: genId('izn'),
      kodeIzin,
      santriId: santri.id,
      namaSantri: santri.nama,
      nisSantri: santri.nis,
      asrama: santri.asrama,
      jenisIzin,
      tujuan,
      alasan,
      penjemput: cleanStr(body.penjemput, 120) || 'Mandiri / Pos Gerbang',
      diajukanOleh: petugasNama,
      sumberPengajuan: 'pengurus',
      disetujuiOleh: petugasNama,
      tanggalPengajuan: waktuAktual,
      waktuKeluarRencana: waktuAktual,
      batasKembali,
      waktuKeluarAktual: waktuAktual,
      waktuKembaliAktual: null,
      metodeVerifikasiKeluar: metode,
      petugasKeluar: petugasNama,
      alasanManualKeluar: metode === 'manual' ? alasanManual : null,
      metodeVerifikasiKembali: null,
      petugasKembali: null,
      alasanManualKembali: null,
      keterlambatanMenit: 0,
      status: 'sedang_keluar',
      catatanPetugas: null,
    };

    store.perizinan.unshift(record);
    const methodLabel =
      metode === 'face_recognition'
        ? 'Face Recognition'
        : metode === 'qr_code'
        ? 'QR Code'
        : 'Manual';

    addAuditLog(store, {
      aksi: isLiburanMode
        ? metode === 'manual'
          ? 'VERIFIKASI_MANUAL_LIBURAN_KELUAR'
          : 'VERIFIKASI_LIBURAN_KELUAR'
        : metode === 'manual'
        ? 'VERIFIKASI_MANUAL_KELUAR'
        : 'VERIFIKASI_KELUAR',
      kategori: isLiburanMode ? 'Mode Liburan' : 'Perizinan',
      aktorId: user.id,
      aktorNama: petugasNama,
      aktorRole: user.role,
      target: `${record.kodeIzin} · ${record.namaSantri} (NIS ${record.nisSantri})`,
      detail: `${
        isLiburanMode
          ? `Transaksi: Check-Out Liburan Resmi | Status: LIBURAN | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Batas Kembali: ${batasKembali} | Periode: ${alasan}`
          : `Transaksi: Check-Out Keluar Pos Gerbang | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Batas Kembali: ${batasKembali} | Alasan: ${alasan}`
      }${formatVerificationMetaDetail(body.verificationMeta)}`,
      status: metode === 'manual' ? 'peringatan' : 'berhasil',
    });

    await persistOrThrow(
      store,
      ['perizinan', 'auditLogs'],
      snapshotGateOut,
      'Menyimpan izin keluar gerbang'
    );
    fireAndForgetPushNotification({
      title: `Santri Keluar Pondok: ${record.namaSantri}`,
      body: `${record.alasan} (${record.kodeIzin}) — tercatat keluar pada ${waktuAktual}. Batas kembali ${batasKembali}.`,
      targetRoles: ['wali_santri', 'santri', 'dewan_pengasuh'],
      targetSantriId: record.santriId,
    });
    return { data: record } as T;
  }

  const izinCheckoutMatch = route.match(/^\/perizinan\/([^/]+)\/verify-checkout$/);
  if (method === 'POST' && izinCheckoutMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const id = decodeURIComponent(izinCheckoutMatch[1]);
    const izin = store.perizinan.find((p) => p.id === id);
    if (!izin) {
      throw new BackendHttpError('Data perizinan tidak ditemukan.', 404);
    }
    if (!canApproveOrVerifyIzin(user)) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Verifikasi keluar gerbang hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }
    const existingActive = store.perizinan.find(
      (p) => p.santriId === izin.santriId && p.status === 'sedang_keluar' && p.id !== izin.id
    );
    if (existingActive) {
      throw new BackendHttpError(
        `Santri masih memiliki izin keluar aktif (${existingActive.kodeIzin}). Tidak dibuat izin ganda.`,
        409
      );
    }
    if (izin.status !== 'disetujui' && izin.status !== 'menunggu_persetujuan') {
      throw new BackendHttpError('Status izin ini tidak dapat diverifikasi keluar.', 400);
    }

    const metode = cleanStr(body.metode, 30) as VerificationMethod;
    const qrTokenInput = cleanStr(body.qrToken, 100);
    const petugasNama = cleanStr(body.petugasIdentitas, 120) || formatApproverIdentity(user);
    const alasanManual = cleanStr(body.alasanManual, 250);
    const waktuAktual = cleanStr(body.waktuAktual, 40) || new Date().toISOString().slice(0, 19);

    if (!['qr_code', 'face_recognition', 'face_recognition_sim', 'manual'].includes(metode)) {
      throw new BackendHttpError('Metode verifikasi tidak valid.', 400);
    }

    const santri = store.santri.find((s) => s.id === izin.santriId);
    if (metode === 'qr_code') {
      if (!santri || qrTokenInput !== santri.qrCodeToken) {
        throw new BackendHttpError(
          'Kode QR tidak cocok dengan kartu santri. Gunakan Verifikasi Manual jika kartu hilang atau rusak.',
          400
        );
      }
    }

    if (metode === 'face_recognition') {
      if (!santri || !santri.faceEnrolled) {
        throw new BackendHttpError(
          'Wajah santri belum terdaftar — pindah ke tab Daftar Wajah terlebih dahulu atau gunakan QR Code.',
          400
        );
      }
    }

    if (metode === 'manual' && (!alasanManual || !petugasNama)) {
      throw new BackendHttpError(
        'Verifikasi manual wajib mencantumkan identitas petugas dan alasan tertulis.',
        400
      );
    }

    const snapshotCheckout = captureCollectionSnapshot(store, ['perizinan', 'auditLogs']);
    izin.waktuKeluarAktual = waktuAktual;
    izin.metodeVerifikasiKeluar = metode;
    izin.petugasKeluar = petugasNama;
    if (!izin.disetujuiOleh) {
      izin.disetujuiOleh = petugasNama;
    }
    izin.alasanManualKeluar = metode === 'manual' ? alasanManual : null;
    izin.status = 'sedang_keluar';

    const methodLabel =
      metode === 'face_recognition' || metode === 'face_recognition_sim'
        ? 'Face Recognition'
        : metode === 'qr_code'
        ? 'QR Code'
        : 'Manual';

    addAuditLog(store, {
      aksi: metode === 'manual' ? 'VERIFIKASI_MANUAL_KELUAR' : 'VERIFIKASI_KELUAR',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: petugasNama,
      aktorRole: user.role,
      target: `${izin.kodeIzin} · ${izin.namaSantri} (NIS ${izin.nisSantri})`,
      detail: `${
        metode === 'manual'
          ? `Transaksi: Check-Out Keluar | Waktu: ${waktuAktual} | Alasan manual: ${alasanManual}`
          : `Transaksi: Check-Out Keluar | Metode: ${methodLabel} | Waktu: ${waktuAktual}`
      }${formatVerificationMetaDetail(body.verificationMeta)}`,
      status: metode === 'manual' ? 'peringatan' : 'berhasil',
    });

    await persistOrThrow(
      store,
      ['perizinan', 'auditLogs'],
      snapshotCheckout,
      'Menyimpan verifikasi keluar'
    );
    fireAndForgetPushNotification({
      title: `Santri Keluar Pondok: ${izin.namaSantri}`,
      body: `${izin.jenisIzin} (${izin.kodeIzin}) telah diverifikasi keluar gerbang pada ${waktuAktual}.`,
      targetRoles: ['wali_santri', 'santri', 'dewan_pengasuh'],
    });
    return { data: izin } as T;
  }

  const izinCheckinMatch = route.match(/^\/perizinan\/([^/]+)\/verify-checkin$/);
  if (method === 'POST' && izinCheckinMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const id = decodeURIComponent(izinCheckinMatch[1]);
    const izin = store.perizinan.find((p) => p.id === id);
    if (!izin) {
      throw new BackendHttpError('Data perizinan tidak ditemukan.', 404);
    }
    if (!canApproveOrVerifyIzin(user)) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Verifikasi kembali gerbang hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }
    if (
      izin.status === 'kembali_tepat_waktu' ||
      izin.status === 'kembali_terlambat' ||
      izin.waktuKembaliAktual
    ) {
      throw new BackendHttpError(
        'Izin ini sudah selesai dicatat kembali. Waktu kembali pertama terkunci.',
        409
      );
    }
    if (izin.status !== 'sedang_keluar') {
      throw new BackendHttpError(
        'Hanya santri dengan status sedang keluar yang dapat diverifikasi kembali.',
        400
      );
    }

    const metode = cleanStr(body.metode, 30) as VerificationMethod;
    const qrTokenInput = cleanStr(body.qrToken, 100);
    const petugasNama = cleanStr(body.petugasIdentitas, 120) || formatApproverIdentity(user);
    const alasanManual = cleanStr(body.alasanManual, 250);
    const catatanPetugas = cleanStr(body.catatanPetugas, 250);
    const waktuAktual = cleanStr(body.waktuAktual, 40) || new Date().toISOString().slice(0, 19);

    if (!['qr_code', 'face_recognition', 'face_recognition_sim', 'manual'].includes(metode)) {
      throw new BackendHttpError('Metode verifikasi tidak valid.', 400);
    }

    const santri = store.santri.find((s) => s.id === izin.santriId);
    if (metode === 'qr_code') {
      if (!santri || qrTokenInput !== santri.qrCodeToken) {
        throw new BackendHttpError(
          'Kode QR tidak cocok. Alihkan ke Verifikasi Manual dengan mengisi alasan dan identitas petugas.',
          400
        );
      }
    }

    if (metode === 'face_recognition') {
      if (!santri || !santri.faceEnrolled) {
        throw new BackendHttpError(
          'Wajah santri belum terdaftar — pindah ke tab Daftar Wajah terlebih dahulu atau gunakan QR Code.',
          400
        );
      }
    }

    if (metode === 'manual' && (!alasanManual || !petugasNama)) {
      throw new BackendHttpError(
        'Verifikasi manual wajib mencantumkan identitas petugas dan alasan.',
        400
      );
    }

    const lateMinutes = computeLatenessMinutes(izin.batasKembali, waktuAktual);
    const dirtyKeys =
      lateMinutes > 0 && santri
        ? ['perizinan', 'auditLogs', 'santri', 'kedisiplinan']
        : ['perizinan', 'auditLogs'];
    const snapshotCheckin = captureCollectionSnapshot(store, dirtyKeys);

    izin.waktuKembaliAktual = waktuAktual;
    izin.metodeVerifikasiKembali = metode;
    izin.petugasKembali = petugasNama;
    izin.alasanManualKembali = metode === 'manual' ? alasanManual : null;
    izin.keterlambatanMenit = lateMinutes;
    izin.status = lateMinutes > 0 ? 'kembali_terlambat' : 'kembali_tepat_waktu';
    if (catatanPetugas) {
      izin.catatanPetugas = catatanPetugas;
    }

    if (lateMinutes > 0 && santri) {
      santri.poinKedisiplinan = Math.max(0, santri.poinKedisiplinan - 5);
      store.kedisiplinan.unshift({
        id: genId('dsp'),
        santriId: santri.id,
        namaSantri: santri.nama,
        tanggal: waktuAktual.slice(0, 10),
        jenis: 'pelanggaran',
        kategori: 'Keterlambatan Izin',
        poin: -5,
        keterangan: `Kembali terlambat ${lateMinutes} menit pada izin ${izin.kodeIzin}.`,
        petugas: petugasNama,
      });
    }

    const methodLabel =
      metode === 'face_recognition' || metode === 'face_recognition_sim'
        ? 'Face Recognition'
        : metode === 'qr_code'
        ? 'QR Code'
        : 'Manual';

    const isLiburanReturn = izin.jenisIzin === 'Liburan Resmi';
    addAuditLog(store, {
      aksi: isLiburanReturn
        ? metode === 'manual'
          ? 'VERIFIKASI_MANUAL_LIBURAN_KEMBALI'
          : 'VERIFIKASI_LIBURAN_KEMBALI'
        : metode === 'manual'
        ? 'VERIFIKASI_MANUAL_KEMBALI'
        : 'VERIFIKASI_KEMBALI',
      kategori: isLiburanReturn ? 'Mode Liburan' : 'Perizinan',
      aktorId: user.id,
      aktorNama: petugasNama,
      aktorRole: user.role,
      target: `${izin.kodeIzin} · ${izin.namaSantri} (NIS ${izin.nisSantri})`,
      detail: `${
        isLiburanReturn
          ? `Transaksi: Check-In Kembali Liburan | Status: KEMBALI | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit${
              metode === 'manual' ? ` | Alasan manual: ${alasanManual}` : ''
            }`
          : metode === 'manual'
          ? `Transaksi: Check-In Kembali | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit | Alasan manual: ${alasanManual}`
          : `Transaksi: Check-In Kembali | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit`
      }${formatVerificationMetaDetail(body.verificationMeta)}`,
      status: lateMinutes > 0 || metode === 'manual' ? 'peringatan' : 'berhasil',
    });

    await persistOrThrow(
      store,
      dirtyKeys,
      snapshotCheckin,
      'Menyimpan verifikasi kembali'
    );
    fireAndForgetPushNotification({
      title: `Santri Kembali ke Pondok: ${izin.namaSantri}`,
      body:
        lateMinutes > 0
          ? `${izin.namaSantri} (${izin.kodeIzin}) tercatat kembali dengan keterlambatan ${lateMinutes} menit.`
          : `${izin.namaSantri} (${izin.kodeIzin}) telah kembali ke pondok tepat waktu.`,
      targetRoles: ['wali_santri', 'santri', 'dewan_pengasuh'],
    });
    return { data: izin } as T;
  }

  if (method === 'POST' && route === '/gate/scan-log') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (!canApproveOrVerifyIzin(user)) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pencatatan aktivitas Pos Gerbang hanya untuk Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }
    const santriId = normalizeRefId(cleanStr(body.santriId, 60));
    const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
    if (!santri) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    const metode = cleanStr(body.metode, 30) as VerificationMethod;
    if (!['qr_code', 'face_recognition'].includes(metode)) {
      throw new BackendHttpError('Metode verifikasi gerbang tidak valid.', 400);
    }

    const statusIzinLabel = cleanStr(body.statusIzinLabel, 120) || 'Di Dalam Pondok';
    const petugasNama = cleanStr(body.petugasIdentitas, 120) || formatApproverIdentity(user);
    const confidence =
      typeof body.confidence === 'number' && !Number.isNaN(body.confidence)
        ? Math.round(body.confidence)
        : null;
    const waktuAktual = cleanStr(body.waktuAktual, 40) || new Date().toISOString().slice(0, 19);
    const methodLabel = metode === 'face_recognition' ? 'Verifikasi Wajah' : 'Verifikasi QR';

    const snapshotGateLog = captureCollectionSnapshot(store, ['auditLogs']);
    const logEntry = addAuditLog(store, {
      aksi: 'VERIFIKASI_GERBANG',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: petugasNama,
      aktorRole: user.role,
      target: `${santri.nama} (NIS ${santri.nis})`,
      detail: `Pos Gerbang · Metode: ${methodLabel}${confidence !== null ? ` (${confidence}%)` : ''} | Status Izin: ${statusIzinLabel} | Waktu: ${waktuAktual}`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['auditLogs'], snapshotGateLog, 'Menyimpan log Pos Gerbang');
    return { data: logEntry } as T;
  }

  // -------------------------------------------------------------------------
  // HAFALAN ROUTES
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/hafalan') {
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.hafalan.filter((h) => scopedIds.includes(h.santriId))
      : store.hafalan;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/hafalan') {
    requireRole(user, ['santri', 'asatidz']);
    const santriId =
      user.role === 'santri' ? user.santriId || '' : cleanStr(body.santriId, 60);
    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }

    const juz = Number(body.juz);
    const surah = cleanStr(body.surah, 80);
    const ayatMulai = Number(body.ayatMulai);
    const ayatSelesai = Number(body.ayatSelesai);
    const jenisSetoran = body.jenisSetoran === 'Murajaah' ? 'Murajaah' : 'Ziyadah';
    const catatan = cleanStr(body.catatan, 240);

    if (
      !Number.isInteger(juz) ||
      juz < 1 ||
      juz > 30 ||
      !surah ||
      !Number.isInteger(ayatMulai) ||
      !Number.isInteger(ayatSelesai) ||
      ayatMulai < 1 ||
      ayatSelesai < ayatMulai
    ) {
      throw new BackendHttpError(
        'Data juz (1–30), nama surah, dan rentang ayat tidak valid.',
        400
      );
    }

    const isAsatidz = userHasRole(user, 'asatidz');
    const allowedPredikat: HafalanRecord['predikat'][] = [
      'Mumtaz',
      'Jayyid Jiddan',
      'Jayyid',
      'Perlu Murajaah',
    ];
    const predikatInput = cleanStr(body.predikat, 30) as HafalanRecord['predikat'];

    const dirtyHafalan = isAsatidz && juz > santri.capaianJuz ? ['hafalan', 'santri'] : ['hafalan'];
    const snapshotHafalan = captureCollectionSnapshot(store, dirtyHafalan);

    const record: HafalanRecord = {
      id: genId('hfl'),
      santriId: santri.id,
      namaSantri: santri.nama,
      juz,
      surah,
      ayatMulai,
      ayatSelesai,
      tanggal: new Date().toISOString().slice(0, 10),
      jenisSetoran,
      ustadzPenguji: isAsatidz ? user.nama : 'Menunggu Verifikasi Asatidz',
      predikat:
        isAsatidz && allowedPredikat.includes(predikatInput) ? predikatInput : 'Menunggu Uji',
      statusVerifikasi: isAsatidz ? 'terverifikasi' : 'menunggu',
      catatan:
        catatan ||
        (isAsatidz ? 'Diverifikasi langsung saat halaqah.' : 'Dicatat mandiri oleh santri.'),
    };

    store.hafalan.unshift(record);
    if (isAsatidz && juz > santri.capaianJuz) {
      santri.capaianJuz = juz;
    }
    await persistOrThrow(store, dirtyHafalan, snapshotHafalan, 'Menyimpan setoran hafalan');
    return { data: record } as T;
  }

  const hafalanPatchMatch = route.match(/^\/hafalan\/([^/]+)$/);
  if (method === 'PATCH' && hafalanPatchMatch) {
    requireRole(user, ['asatidz']);
    const id = decodeURIComponent(hafalanPatchMatch[1]);
    const target = store.hafalan.find((h) => h.id === id);
    if (!target) {
      throw new BackendHttpError('Catatan hafalan tidak ditemukan.', 404);
    }

    const allowedPredikat: HafalanRecord['predikat'][] = [
      'Mumtaz',
      'Jayyid Jiddan',
      'Jayyid',
      'Perlu Murajaah',
    ];
    const predikat = cleanStr(body.predikat, 30) as HafalanRecord['predikat'];
    if (!allowedPredikat.includes(predikat)) {
      throw new BackendHttpError('Predikat penilaian hafalan tidak valid.', 400);
    }

    const santri = store.santri.find((s) => s.id === target.santriId);
    const dirtyHafalanPatch =
      santri && predikat !== 'Perlu Murajaah' && target.juz > santri.capaianJuz
        ? ['hafalan', 'santri']
        : ['hafalan'];
    const snapshotHafalanPatch = captureCollectionSnapshot(store, dirtyHafalanPatch);

    target.predikat = predikat;
    target.statusVerifikasi = 'terverifikasi';
    target.ustadzPenguji = user.nama;
    if (typeof body.catatan === 'string' && body.catatan.trim()) {
      target.catatan = cleanStr(body.catatan, 240);
    }

    if (santri && predikat !== 'Perlu Murajaah' && target.juz > santri.capaianJuz) {
      santri.capaianJuz = target.juz;
    }

    await persistOrThrow(
      store,
      dirtyHafalanPatch,
      snapshotHafalanPatch,
      'Menyimpan verifikasi hafalan'
    );
    return { data: target } as T;
  }

  const hafalanTargetSantriMatch = route.match(/^\/hafalan\/target\/santri\/([^/]+)$/);
  if (method === 'PATCH' && hafalanTargetSantriMatch) {
    requireRole(user, ['asatidz', 'pengurus', 'superadmin']);
    const id = decodeURIComponent(hafalanTargetSantriMatch[1]);
    const santri = store.santri.find((s) => s.id === id);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }

    const requestedStatus = normalizeTahfidzStatus(body.tahfidzStatus);
    const rawTarget = body.targetJuz;
    const trimmedRaw = typeof rawTarget === 'string' ? rawTarget.trim().replace(',', '.') : rawTarget;
    const isClearing =
      requestedStatus === 'non_tahfidz' ||
      requestedStatus === 'belum_diatur' ||
      trimmedRaw === null ||
      trimmedRaw === undefined ||
      trimmedRaw === '' ||
      trimmedRaw === 0 ||
      trimmedRaw === '0';
    const parsedTarget = isClearing ? null : normalizeTargetJuzValue(trimmedRaw);
    if (!isClearing && parsedTarget === null) {
      throw new BackendHttpError(
        'Target juz harus antara 0,5 hingga 30, atau kosongkan untuk menghapus target.',
        400
      );
    }

    const finalStatus: TahfidzStatus =
      requestedStatus === 'non_tahfidz'
        ? 'non_tahfidz'
        : parsedTarget !== null
        ? 'aktif'
        : 'belum_diatur';

    const snapshotSantri = captureCollectionSnapshot(store, ['santri']);
    santri.targetJuz = parsedTarget;
    santri.targetJuzExplicit = parsedTarget !== null;
    santri.tahfidzStatus = finalStatus;
    await persistOrThrow(store, ['santri'], snapshotSantri, 'Menyimpan target hafalan santri');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'santri' } }));
    }
    return { data: santri } as T;
  }

  if (method === 'PUT' && route === '/hafalan/target/bulk') {
    requireRole(user, ['asatidz', 'pengurus', 'superadmin']);
    const scope = cleanStr(body.scope, 20);
    const requestedStatus = normalizeTahfidzStatus(body.tahfidzStatus);
    const rawTarget = body.targetJuz;
    const trimmedRaw = typeof rawTarget === 'string' ? rawTarget.trim().replace(',', '.') : rawTarget;
    const isClearing =
      requestedStatus === 'non_tahfidz' ||
      requestedStatus === 'belum_diatur' ||
      trimmedRaw === null ||
      trimmedRaw === undefined ||
      trimmedRaw === '' ||
      trimmedRaw === 0 ||
      trimmedRaw === '0';
    const parsedTarget = isClearing ? null : normalizeTargetJuzValue(trimmedRaw);
    if (!isClearing && parsedTarget === null) {
      throw new BackendHttpError(
        'Target juz harus antara 0,5 hingga 30, atau kosongkan untuk menghapus target.',
        400
      );
    }
    const finalStatus: TahfidzStatus =
      requestedStatus === 'non_tahfidz'
        ? 'non_tahfidz'
        : parsedTarget !== null
        ? 'aktif'
        : 'belum_diatur';
    const applyToSantri = body.applyToSantri === true;

    if (scope === 'kelas') {
      const kelasId = cleanStr(body.kelasId, 80);
      const targetKelas = store.kelas.find((k) => k.id === kelasId);
      if (!targetKelas) {
        throw new BackendHttpError('Kelas/halaqah tidak ditemukan.', 404);
      }
      const dirtyKeys = applyToSantri ? ['kelas', 'santri'] : ['kelas'];
      const snapshot = captureCollectionSnapshot(store, dirtyKeys);
      targetKelas.targetJuz = parsedTarget;
      targetKelas.targetJuzExplicit = parsedTarget !== null;
      targetKelas.tahfidzStatus = finalStatus;
      let updatedSantriCount = 0;
      if (applyToSantri) {
        const kelasNamaKey = (targetKelas.namaKelas ?? '').trim().toLowerCase();
        for (const s of store.santri) {
          if (
            s.kelasId === targetKelas.id ||
            (kelasNamaKey && (s.namaKelas ?? '').trim().toLowerCase() === kelasNamaKey)
          ) {
            s.targetJuz = parsedTarget;
            s.targetJuzExplicit = parsedTarget !== null;
            s.tahfidzStatus = finalStatus;
            updatedSantriCount += 1;
          }
        }
      }
      await persistOrThrow(store, dirtyKeys, snapshot, 'Menyimpan target hafalan kelas');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'kelas' } }));
      }
      return {
        data: targetKelas,
        updatedSantriCount,
        message:
          finalStatus === 'non_tahfidz'
            ? applyToSantri
              ? `Kelas ${targetKelas.namaKelas} diatur Non-Tahfidz (${updatedSantriCount} santri ikut diperbarui).`
              : `Kelas ${targetKelas.namaKelas} diatur Non-Tahfidz.`
            : parsedTarget === null
            ? applyToSantri
              ? `Target hafalan kelas ${targetKelas.namaKelas} dikosongkan (${updatedSantriCount} santri ikut dikosongkan).`
              : `Target hafalan kelas ${targetKelas.namaKelas} berhasil dikosongkan.`
            : applyToSantri
            ? `Target hafalan kelas ${targetKelas.namaKelas} diatur ${parsedTarget} Juz (${updatedSantriCount} santri ikut diperbarui).`
            : `Target hafalan kelas ${targetKelas.namaKelas} diatur ${parsedTarget} Juz.`,
      } as T;
    }

    if (scope === 'jenjang') {
      const jenjangId = cleanStr(body.jenjangId, 80);
      const targetJenjang = store.jenjang.find((j) => j.id === jenjangId);
      if (!targetJenjang) {
        throw new BackendHttpError('Jenjang tidak ditemukan.', 404);
      }
      const dirtyKeys = applyToSantri ? ['jenjang', 'santri'] : ['jenjang'];
      const snapshot = captureCollectionSnapshot(store, dirtyKeys);
      targetJenjang.targetJuz = parsedTarget;
      targetJenjang.targetJuzExplicit = parsedTarget !== null;
      targetJenjang.tahfidzStatus = finalStatus;
      let updatedSantriCount = 0;
      if (applyToSantri) {
        const namaKey = (targetJenjang.namaJenjang ?? '').trim().toLowerCase();
        const kodeKey = (targetJenjang.kode ?? '').trim().toLowerCase();
        for (const s of store.santri) {
          const sj = (s.jenjang ?? '').trim().toLowerCase();
          if (sj && (sj === namaKey || sj === kodeKey)) {
            s.targetJuz = parsedTarget;
            s.targetJuzExplicit = parsedTarget !== null;
            s.tahfidzStatus = finalStatus;
            updatedSantriCount += 1;
          }
        }
      }
      await persistOrThrow(store, dirtyKeys, snapshot, 'Menyimpan target hafalan jenjang');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'jenjang' } }));
      }
      return {
        data: targetJenjang,
        updatedSantriCount,
        message:
          finalStatus === 'non_tahfidz'
            ? applyToSantri
              ? `Jenjang ${targetJenjang.namaJenjang} diatur Non-Tahfidz (${updatedSantriCount} santri ikut diperbarui).`
              : `Jenjang ${targetJenjang.namaJenjang} diatur Non-Tahfidz.`
            : parsedTarget === null
            ? applyToSantri
              ? `Target hafalan jenjang ${targetJenjang.namaJenjang} dikosongkan (${updatedSantriCount} santri ikut dikosongkan).`
              : `Target hafalan jenjang ${targetJenjang.namaJenjang} berhasil dikosongkan.`
            : applyToSantri
            ? `Target hafalan jenjang ${targetJenjang.namaJenjang} diatur ${parsedTarget} Juz (${updatedSantriCount} santri ikut diperbarui).`
            : `Target hafalan jenjang ${targetJenjang.namaJenjang} diatur ${parsedTarget} Juz.`,
      } as T;
    }

    throw new BackendHttpError('Cakupan pengaturan target massal tidak valid.', 400);
  }

  // -------------------------------------------------------------------------
  // NILAI & ABSENSI ROUTES
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/nilai') {
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.nilai.filter((n) => scopedIds.includes(n.santriId))
      : store.nilai;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/nilai') {
    requireRole(user, ['asatidz']);
    const santriId = cleanStr(body.santriId, 60);
    const mataPelajaran = cleanStr(body.mataPelajaran, 100);
    const kategoriRaw = cleanStr(body.kategori, 20);
    const nilaiTugas = Number(body.nilaiTugas);
    const nilaiUjian = Number(body.nilaiUjian);
    const catatan = cleanStr(body.catatan, 240);

    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }
    if (
      !mataPelajaran ||
      Number.isNaN(nilaiTugas) ||
      Number.isNaN(nilaiUjian) ||
      nilaiTugas < 0 ||
      nilaiTugas > 100 ||
      nilaiUjian < 0 ||
      nilaiUjian > 100
    ) {
      throw new BackendHttpError('Mata pelajaran dan nilai (0–100) wajib valid.', 400);
    }

    const kategori: NilaiRecord['kategori'] =
      kategoriRaw === 'Tahfidz' || kategoriRaw === 'Umum' || kategoriRaw === 'Kitab Kuning'
        ? kategoriRaw
        : 'Diniyah';
    const nilaiAkhir = Math.round(nilaiTugas * 0.4 + nilaiUjian * 0.6);
    const snapshotNilai = captureCollectionSnapshot(store, ['nilai']);

    const record: NilaiRecord = {
      id: genId('nil'),
      santriId: santri.id,
      namaSantri: santri.nama,
      kelasId: santri.kelasId,
      mataPelajaran,
      kategori,
      nilaiTugas,
      nilaiUjian,
      nilaiAkhir,
      predikat: computePredikatNilai(nilaiAkhir),
      semester: 'Ganjil 2026/2027',
      ustadzNama: user.nama,
      catatan: catatan || 'Penilaian semester berjalan.',
    };

    store.nilai.unshift(record);
    await persistOrThrow(store, ['nilai'], snapshotNilai, 'Menyimpan nilai santri');
    return { data: record } as T;
  }

  if (method === 'POST' && route === '/nilai/batch') {
    requireRole(user, ['asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['nilai', 'kelas', 'santri', 'mataPelajaran'],
        true
      );
    }
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 60));
    const mataPelajaran = cleanStr(body.mataPelajaran, 100);
    const kategoriRaw = cleanStr(body.kategori, 20);
    const kelas = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelas) {
      throw new BackendHttpError('Kelas / Halaqah tidak ditemukan.', 404);
    }
    if (!mataPelajaran) {
      throw new BackendHttpError('Mata pelajaran / kitab wajib dipilih.', 400);
    }
    const kategori: NilaiRecord['kategori'] =
      kategoriRaw === 'Tahfidz' || kategoriRaw === 'Umum'
        ? kategoriRaw
        : 'Diniyah';

    const rawEntries = Array.isArray(body.entries)
      ? (body.entries as Record<string, unknown>[])
      : [];
    if (rawEntries.length === 0) {
      throw new BackendHttpError(
        'Minimal 1 nilai santri (0–100) harus diisi sebelum menyimpan.',
        400
      );
    }
    if (rawEntries.length > 300) {
      throw new BackendHttpError('Maksimal 300 santri per penyimpanan nilai kelas.', 400);
    }

    const snapshotBatchNilai = captureCollectionSnapshot(store, ['nilai', 'auditLogs']);
    const savedRecords: NilaiRecord[] = [];
    for (const entry of rawEntries) {
      const santriId = normalizeRefId(cleanStr(entry?.santriId, 60));
      const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
      if (!santri) continue;

      const rawNilai =
        entry?.nilai !== undefined && entry?.nilai !== null && String(entry.nilai).trim() !== ''
          ? Number(entry.nilai)
          : NaN;
      const rawTugas =
        entry?.nilaiTugas !== undefined &&
        entry?.nilaiTugas !== null &&
        String(entry.nilaiTugas).trim() !== ''
          ? Number(entry.nilaiTugas)
          : rawNilai;
      const rawUjian =
        entry?.nilaiUjian !== undefined &&
        entry?.nilaiUjian !== null &&
        String(entry.nilaiUjian).trim() !== ''
          ? Number(entry.nilaiUjian)
          : rawNilai;

      if (
        Number.isNaN(rawTugas) ||
        Number.isNaN(rawUjian) ||
        rawTugas < 0 ||
        rawTugas > 100 ||
        rawUjian < 0 ||
        rawUjian > 100
      ) {
        throw new BackendHttpError(`Nilai untuk ${santri.nama} harus antara 0 hingga 100.`, 400);
      }

      const nilaiTugas = Math.round(rawTugas);
      const nilaiUjian = Math.round(rawUjian);
      const nilaiAkhir = !Number.isNaN(rawNilai)
        ? Math.round(rawNilai)
        : Math.round(nilaiTugas * 0.4 + nilaiUjian * 0.6);
      const catatan = cleanStr(entry?.catatan, 240);

      const existingIdx = store.nilai.findIndex(
        (n) =>
          normalizeRefId(n.santriId) === normalizeRefId(santri.id) &&
          normalizeTextKey(n.mataPelajaran) === normalizeTextKey(mataPelajaran)
      );

      const record: NilaiRecord = {
        id: existingIdx >= 0 ? store.nilai[existingIdx].id : genId('nil'),
        santriId: santri.id,
        namaSantri: santri.nama,
        kelasId: kelas.id || santri.kelasId,
        mataPelajaran,
        kategori,
        nilaiTugas,
        nilaiUjian,
        nilaiAkhir,
        predikat: computePredikatNilai(nilaiAkhir),
        semester: existingIdx >= 0 ? store.nilai[existingIdx].semester : 'Ganjil 2026/2027',
        ustadzNama: user.nama,
        catatan: catatan || 'Penilaian semester berjalan.',
      };

      if (existingIdx >= 0) {
        store.nilai.splice(existingIdx, 1);
      }
      store.nilai.unshift(record);
      savedRecords.push(record);
    }

    if (savedRecords.length === 0) {
      throw new BackendHttpError('Tidak ada santri valid untuk disimpan.', 400);
    }

    addAuditLog(store, {
      aksi: 'SIMPAN_NILAI_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${kelas.namaKelas} · ${mataPelajaran} (${kategori})`,
      detail: `Menyimpan nilai ${savedRecords.length} santri kelas ${kelas.namaKelas} oleh ${user.nama}.`,
      status: 'berhasil',
    });

    await persistOrThrow(store, ['nilai', 'auditLogs'], snapshotBatchNilai, 'Menyimpan nilai kelas');
    return { data: savedRecords } as T;
  }

  if (method === 'GET' && route === '/rapor') {
    if (!Array.isArray(store.raporSantri)) {
      store.raporSantri = [];
    }
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.raporSantri.filter((r) => scopedIds.includes(r.santriId))
      : store.raporSantri;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/rapor') {
    requireRole(user, ['asatidz', 'pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['raporSantri', 'santri', 'kelas', 'raporConfig'], true);
    }
    if (!Array.isArray(store.raporSantri)) {
      store.raporSantri = [];
    }
    const santriId = normalizeRefId(cleanStr(body.santriId, 60));
    const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
    if (!santri) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }
    const cfg = normalizeRaporConfig(store.raporConfig);
    const tahunPelajaran = cleanStr(body.tahunPelajaran, 40) || cfg.tahunPelajaran;
    const semester = cleanStr(body.semester, 30) || cfg.semester;
    const validSikap: SikapRapor[] = ['Sangat Baik (A)', 'Baik (B)', 'Kurang (C)'];
    const rawSikap = cleanStr(body.sikap, 30);
    const sikap: SikapRapor = validSikap.includes(rawSikap as SikapRapor)
      ? (rawSikap as SikapRapor)
      : 'Baik (B)';
    const catatanWaliKelas = cleanStr(body.catatanWaliKelas, 800);
    const waliKelasNama = cleanStr(body.waliKelasNama, 100);
    const kelasId = cleanStr(body.kelasId, 60) || santri.kelasId;

    const snapshotRapor = captureCollectionSnapshot(store, ['raporSantri', 'auditLogs']);
    const existingIdx = store.raporSantri.findIndex(
      (r) =>
        normalizeRefId(r.santriId) === normalizeRefId(santri.id) &&
        normalizeTextKey(r.tahunPelajaran) === normalizeTextKey(tahunPelajaran) &&
        normalizeTextKey(r.semester) === normalizeTextKey(semester)
    );
    const record: RaporSantriRecord = {
      id: existingIdx >= 0 ? store.raporSantri[existingIdx].id : genId('rpr'),
      santriId: santri.id,
      kelasId,
      tahunPelajaran,
      semester,
      sikap,
      catatanWaliKelas,
      waliKelasNama: waliKelasNama || undefined,
      diperbaruiOleh: user.nama,
      diperbaruiPada: getJakartaNowIso(),
    };
    if (existingIdx >= 0) {
      store.raporSantri[existingIdx] = record;
    } else {
      store.raporSantri.unshift(record);
    }
    addAuditLog(store, {
      aksi: 'SIMPAN_RAPOR_SANTRI',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${santri.nama} (${tahunPelajaran} · ${semester})`,
      detail: `Menyimpan sikap "${sikap}" dan catatan wali kelas untuk rapor santri.`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['raporSantri', 'auditLogs'], snapshotRapor, 'Menyimpan data rapor santri');
    return { data: record } as T;
  }

  if (method === 'GET' && route === '/rapor-config') {
    const normalized = normalizeRaporConfig(store.raporConfig);
    store.raporConfig = normalized;
    return { data: normalized } as T;
  }

  if (method === 'PUT' && route === '/rapor-config') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['raporConfig'], true);
    }
    const snapshotCfg = captureCollectionSnapshot(store, ['raporConfig', 'auditLogs']);
    const current = normalizeRaporConfig(store.raporConfig);
    const nextCfg: RaporConfig = {
      namaMadrasah: cleanStr(body.namaMadrasah, 120) || current.namaMadrasah,
      subjudulKop:
        body.subjudulKop !== undefined ? cleanStr(body.subjudulKop, 160) : current.subjudulKop,
      alamatKop:
        body.alamatKop !== undefined ? cleanStr(body.alamatKop, 200) : current.alamatKop,
      tahunPelajaran: cleanStr(body.tahunPelajaran, 40) || current.tahunPelajaran,
      semester: cleanStr(body.semester, 30) || current.semester,
      kotaTanggalTtd:
        body.kotaTanggalTtd !== undefined
          ? cleanStr(body.kotaTanggalTtd, 80)
          : current.kotaTanggalTtd,
      kepalaMadrasahNama:
        cleanStr(body.kepalaMadrasahNama, 120) || current.kepalaMadrasahNama,
      kepalaMadrasahNip:
        body.kepalaMadrasahNip !== undefined
          ? cleanStr(body.kepalaMadrasahNip, 60)
          : current.kepalaMadrasahNip,
      diperbaruiOleh: user.nama,
      diperbaruiPada: getJakartaNowIso(),
    };
    store.raporConfig = nextCfg;
    addAuditLog(store, {
      aksi: 'UBAH_KONFIGURASI_RAPOR',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${nextCfg.namaMadrasah} (${nextCfg.tahunPelajaran})`,
      detail: `Memperbarui kop madrasah, tahun pelajaran, dan kepala madrasah rapor (${nextCfg.kepalaMadrasahNama}).`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['raporConfig', 'auditLogs'],
      snapshotCfg,
      'Menyimpan pengaturan rapor madrasah'
    );
    return { data: nextCfg } as T;
  }

  if (method === 'GET' && route === '/absensi') {
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.absensi.filter((a) => scopedIds.includes(a.santriId))
      : store.absensi;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/absensi') {
    requireRole(user, ['asatidz', 'pengurus']);
    const santriId = cleanStr(body.santriId, 60);
    const kelasId = cleanStr(body.kelasId, 60);
    const tanggal = cleanStr(body.tanggal, 20) || new Date().toISOString().slice(0, 10);
    const sesi = cleanStr(body.sesi, 60) || 'Halaqah Subuh';
    const status = cleanStr(body.status, 20) as AbsensiRecord['status'];
    const keterangan = cleanStr(body.keterangan, 200);

    const santri = store.santri.find((s) => s.id === santriId);
    const kelas = store.kelas.find((k) => k.id === kelasId) ?? store.kelas[0];
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }
    if (!['hadir', 'izin', 'sakit', 'alpa'].includes(status)) {
      throw new BackendHttpError('Status kehadiran tidak valid.', 400);
    }

    const snapshotAbsensi = captureCollectionSnapshot(store, ['absensi']);
    const record: AbsensiRecord = {
      id: genId('abs'),
      santriId: santri.id,
      namaSantri: santri.nama,
      kelasId: kelas?.id || santri.kelasId || 'kls-01',
      namaKelas: kelas?.namaKelas || santri.namaKelas || 'Kelas Umum',
      tanggal,
      sesi,
      status,
      keterangan: keterangan || '-',
      dicatatOleh: user.nama,
    };

    store.absensi.unshift(record);
    await persistOrThrow(store, ['absensi'], snapshotAbsensi, 'Menyimpan absensi');
    return { data: record } as T;
  }

  if (method === 'POST' && route === '/absensi/batch') {
    requireRole(user, ['asatidz', 'pengurus']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['absensi', 'kelas', 'santri', 'mataPelajaran'],
        true
      );
    }
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 60));
    const tanggal = cleanStr(body.tanggal, 20) || new Date().toISOString().slice(0, 10);
    const kitabId = normalizeRefId(cleanStr(body.kitabId, 60));
    const namaKitabInput = cleanStr(body.namaKitab, 120);
    const kitabObj = kitabId
      ? store.mataPelajaran.find((m) => normalizeRefId(m.id) === kitabId)
      : undefined;
    const namaKitab = namaKitabInput || kitabObj?.namaPelajaran || 'Pembelajaran Kelas';
    const kelas = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelas) {
      throw new BackendHttpError('Kelas / Halaqah tidak ditemukan.', 404);
    }

    const rawEntries = Array.isArray(body.entries)
      ? (body.entries as Record<string, unknown>[])
      : [];
    if (rawEntries.length === 0) {
      throw new BackendHttpError('Daftar kehadiran santri tidak boleh kosong.', 400);
    }
    if (rawEntries.length > 300) {
      throw new BackendHttpError('Maksimal 300 santri per penyimpanan absensi kelas.', 400);
    }

    const waktuCatat =
      cleanStr(body.waktuCatat, 20) ||
      `${new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date())} WIB`;

    const snapshotBatch = captureCollectionSnapshot(store, ['absensi', 'auditLogs']);
    const savedRecords: AbsensiRecord[] = [];
    for (const entry of rawEntries) {
      const santriId = normalizeRefId(cleanStr(entry?.santriId, 60));
      const status = cleanStr(entry?.status, 20) as AbsensiRecord['status'];
      const keteranganRaw = cleanStr(entry?.keterangan, 200);
      const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
      if (!santri) continue;
      if (!['hadir', 'izin', 'sakit', 'alpa'].includes(status)) {
        throw new BackendHttpError(`Status kehadiran untuk ${santri.nama} tidak valid.`, 400);
      }

      const existingIdx = store.absensi.findIndex(
        (a) =>
          normalizeRefId(a.santriId) === normalizeRefId(santri.id) &&
          normalizeRefId(a.kelasId) === normalizeRefId(kelas.id) &&
          a.tanggal === tanggal &&
          normalizeTextKey(a.namaKitab || a.sesi) === normalizeTextKey(namaKitab)
      );

      const record: AbsensiRecord = {
        id: existingIdx >= 0 ? store.absensi[existingIdx].id : genId('abs'),
        santriId: santri.id,
        namaSantri: santri.nama,
        kelasId: kelas.id,
        namaKelas: kelas.namaKelas,
        tanggal,
        sesi: namaKitab,
        kitabId: kitabObj?.id || (kitabId || undefined),
        namaKitab,
        waktuCatat,
        status,
        keterangan: status === 'hadir' ? '-' : keteranganRaw || '-',
        dicatatOleh: user.nama,
      };

      if (existingIdx >= 0) {
        store.absensi.splice(existingIdx, 1);
      }
      store.absensi.unshift(record);
      savedRecords.push(record);
    }

    if (savedRecords.length === 0) {
      throw new BackendHttpError('Tidak ada santri valid untuk disimpan.', 400);
    }

    const hadirCount = savedRecords.filter((r) => r.status === 'hadir').length;
    const izinCount = savedRecords.filter((r) => r.status === 'izin').length;
    const sakitCount = savedRecords.filter((r) => r.status === 'sakit').length;
    const alpaCount = savedRecords.filter((r) => r.status === 'alpa').length;

    addAuditLog(store, {
      aksi: 'SIMPAN_ABSENSI_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${kelas.namaKelas} · ${namaKitab}`,
      detail: `Absensi ${tanggal} (${waktuCatat}) oleh ${user.nama}: ${hadirCount} Hadir, ${izinCount} Izin, ${sakitCount} Sakit, ${alpaCount} Alpa.`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['absensi', 'auditLogs'],
      snapshotBatch,
      'Menyimpan absensi kelas'
    );
    return { data: savedRecords, waktuCatat } as T;
  }

  // -------------------------------------------------------------------------
  // KEUANGAN & KAS SANTRI ROUTES
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/keuangan') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'wali_santri', 'santri']);
    if (user.role === 'santri') {
      const tagihan = user.santriId
        ? store.tagihan.filter((t) => t.santriId === user.santriId)
        : [];
      return { tagihan, kas: [], kasUtamaVisible: false } as T;
    }
    if (user.role === 'wali_santri') {
      const scopedIds = getScopedSantriIds(user) ?? [];
      const tagihan = store.tagihan.filter((t) => scopedIds.includes(t.santriId));
      return { tagihan, kas: [], kasUtamaVisible: false } as T;
    }

    const canSeeKasUtama =
      hasBendaharaUtamaAuthority(user) ||
      (userHasRole(user, 'dewan_pengasuh') && store.keuanganConfig.tampilkanKasUtamaKePengasuh);

    if (!canSeeKasUtama) {
      const waliTagihan = userHasRole(user, 'wali_santri')
        ? store.tagihan.filter((t) =>
            new Set([
              ...(user.anakIds ?? []),
              ...(user.linkedSantriIds ?? []),
              ...(user.santriId ? [user.santriId] : []),
            ]).has(t.santriId)
          )
        : [];
      return {
        tagihan: waliTagihan,
        kas: [],
        kasUtamaVisible: false,
        keuanganConfig: store.keuanganConfig,
      } as T;
    }

    return {
      tagihan: store.tagihan,
      kas: store.kas,
      kasUtamaVisible: true,
      keuanganConfig: store.keuanganConfig,
    } as T;
  }

  if (method === 'PATCH' && route === '/keuangan/privacy') {
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_PRIVASI_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: 'Privasi Kas Utama',
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengubah privasi Kas Utama.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Hanya Bendahara Utama (Syahriah & Kas Pondok) atau Superadmin yang dapat mengatur privasi Kas Utama.',
        403
      );
    }

    const snapshotPrivacy = captureCollectionSnapshot(store, ['keuanganConfig', 'auditLogs']);
    const nextVisible = Boolean(body.tampilkanKasUtamaKePengasuh);
    store.keuanganConfig = {
      tampilkanKasUtamaKePengasuh: nextVisible,
      diperbaruiOleh: user.nama,
      diperbaruiPada: getJakartaNowIso(),
    };

    addAuditLog(store, {
      aksi: 'UBAH_PRIVASI_KAS_UTAMA',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: 'Akses Dewan Pengasuh ke Kas Utama',
      detail: nextVisible
        ? 'Bendahara Utama mengizinkan Dewan Pengasuh melihat rincian Kas Utama & Syahriah.'
        : 'Bendahara Utama menyembunyikan rincian Kas Utama & Syahriah dari Dewan Pengasuh.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['keuanganConfig', 'auditLogs'],
      snapshotPrivacy,
      'Menyimpan privasi kas'
    );
    return { keuanganConfig: store.keuanganConfig } as T;
  }

  if (method === 'POST' && route === '/keuangan/tagihan') {
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_TAMBAH_TAGIHAN',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: cleanStr(body.periode, 50) || 'Tagihan Syahriah',
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menerbitkan tagihan Syahriah.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Bendahara Utama atau Superadmin yang dapat menerbitkan tagihan Syahriah.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tagihan', 'santri'], true);
    }
    const santriId = normalizeRefId(cleanStr(body.santriId, 60));
    const periode = cleanStr(body.periode, 50);
    const jenisTagihan = cleanStr(body.jenisTagihan, 100) || 'Syahriah & Konsumsi Asrama';
    const nominal = Number(body.nominal);
    const jatuhTempo = cleanStr(body.jatuhTempo, 20) || '2026-12-10';

    const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
    if (!santri || !periode || Number.isNaN(nominal) || nominal <= 0) {
      throw new BackendHttpError('Santri, periode, dan nominal tagihan wajib valid.', 400);
    }

    if (
      store.tagihan.some(
        (t) =>
          normalizeRefId(t.santriId) === normalizeRefId(santri.id) &&
          normalizeTextKey(t.periode) === normalizeTextKey(periode) &&
          normalizeTextKey(t.jenisTagihan) === normalizeTextKey(jenisTagihan)
      )
    ) {
      throw new BackendHttpError(
        `Tagihan "${jenisTagihan}" periode "${periode}" untuk ${santri.nama} sudah diterbitkan sebelumnya.`,
        409
      );
    }

    const snapshotTagihan = captureCollectionSnapshot(store, ['tagihan', 'auditLogs']);
    const kodeTagihan = nextSequentialCode(
      store.tagihan.map((t) => t.kodeTagihan),
      'SPP-2026-',
      101,
      3
    );

    const record: TagihanRecord = {
      id: genId('tgh'),
      kodeTagihan,
      santriId: santri.id,
      namaSantri: santri.nama,
      nisSantri: santri.nis,
      periode,
      jenisTagihan,
      nominal,
      jatuhTempo,
      status: 'belum_bayar',
      tanggalBayar: null,
      metodeBayar: null,
      catatan: null,
    };

    store.tagihan.unshift(record);
    addAuditLog(store, {
      aksi: 'TAMBAH_TAGIHAN_SPP',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${record.kodeTagihan} · ${santri.nama}`,
      detail: `Menerbitkan tagihan "${jenisTagihan}" periode ${periode} sebesar Rp${nominal.toLocaleString('id-ID')}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['tagihan', 'auditLogs'],
      snapshotTagihan,
      'Menerbitkan tagihan SPP'
    );
    return { data: record } as T;
  }

  const tagihanPayMatch = route.match(/^\/keuangan\/tagihan\/([^/]+)\/pay$/);
  if (method === 'POST' && tagihanPayMatch) {
    requireRole(user, ['wali_santri', 'pengurus', 'superadmin']);
    const requestedAction = cleanStr(body.action, 40);
    const requestedSumber = cleanStr(body.sumberPengajuan, 30);
    const canVerifyPayment = hasBendaharaUtamaAuthority(user);

    if (!canVerifyPayment && !userHasRole(user, 'wali_santri')) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_VERIFIKASI_SPP',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: decodeURIComponent(tagihanPayMatch[1]),
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba memverifikasi pembayaran Syahriah.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Verifikasi pembayaran Syahriah khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }
    if (requestedAction === 'verifikasi_bendahara' && !canVerifyPayment) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_VERIFIKASI_SPP',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: decodeURIComponent(tagihanPayMatch[1]),
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengesahkan status lunas.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Verifikasi pembayaran Syahriah khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }

    const isWaliConfirmation =
      requestedAction === 'konfirmasi_wali' ||
      requestedSumber === 'wali_santri' ||
      user.authenticatedRole === 'wali_santri' ||
      !canVerifyPayment;

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tagihan', 'kas'], true);
    }
    const id = decodeURIComponent(tagihanPayMatch[1]);
    const tagihan = store.tagihan.find((t) => t.id === id);
    if (!tagihan) {
      throw new BackendHttpError('Tagihan tidak ditemukan.', 404);
    }

    if (isWaliConfirmation && !userHasRole(user, 'superadmin') && !canVerifyPayment) {
      const waliSantriIds = new Set<string>([
        ...(user.anakIds ?? []),
        ...(user.linkedSantriIds ?? []),
        ...(user.santriId ? [user.santriId] : []),
      ]);
      if (!waliSantriIds.has(tagihan.santriId)) {
        throw new BackendHttpError('Anda tidak memiliki akses pada tagihan ini.', 403);
      }
    }
    if (tagihan.status === 'lunas') {
      throw new BackendHttpError('Tagihan ini sudah berstatus lunas.', 409);
    }
    if (isWaliConfirmation && tagihan.status === 'menunggu_verifikasi') {
      throw new BackendHttpError(
        'Konfirmasi pembayaran sudah dikirim dan sedang menunggu verifikasi Bendahara.',
        409
      );
    }

    const metodeBayar = cleanStr(body.metodeBayar, 80) || 'Transfer Bank Syariah';
    const catatan = cleanStr(body.catatan, 200);
    const dirty = isWaliConfirmation ? ['tagihan', 'auditLogs'] : ['tagihan', 'kas', 'auditLogs'];
    const snapshotPay = captureCollectionSnapshot(store, dirty);

    if (isWaliConfirmation) {
      tagihan.status = 'menunggu_verifikasi';
      tagihan.tanggalBayar = new Date().toISOString().slice(0, 10);
      tagihan.metodeBayar = metodeBayar;
      tagihan.catatan =
        catatan || 'Konfirmasi pembayaran dikirim oleh wali santri (Menunggu Verifikasi Bendahara).';

      addAuditLog(store, {
        aksi: 'KONFIRMASI_PEMBAYARAN_WALI',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: 'wali_santri',
        target: `${tagihan.kodeTagihan} · ${tagihan.namaSantri}`,
        detail: `Wali santri mengirim konfirmasi pembayaran ${tagihan.periode} sebesar Rp${tagihan.nominal.toLocaleString('id-ID')} (${metodeBayar}) dan menunggu verifikasi Bendahara.`,
        status: 'berhasil',
      });
    } else {
      tagihan.status = 'lunas';
      tagihan.tanggalBayar = tagihan.tanggalBayar || new Date().toISOString().slice(0, 10);
      tagihan.metodeBayar = tagihan.metodeBayar || metodeBayar;
      tagihan.catatan = catatan || `Diverifikasi lunas oleh ${user.nama}.`;

      store.kas.unshift({
        id: genId('kas'),
        tanggal: new Date().toISOString().slice(0, 10),
        kategori: 'Penerimaan Syahriah',
        jenis: 'pemasukan',
        nominal: tagihan.nominal,
        keterangan: `Pelunasan ${tagihan.kodeTagihan} — ${tagihan.namaSantri} (${tagihan.periode})`,
        dicatatOleh: user.nama,
      });
      addAuditLog(store, {
        aksi: 'VERIFIKASI_PEMBAYARAN_SPP',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${tagihan.kodeTagihan} · ${tagihan.namaSantri}`,
        detail: `Tagihan ${tagihan.periode} sebesar Rp${tagihan.nominal.toLocaleString('id-ID')} disahkan lunas.`,
        status: 'berhasil',
      });
    }

    await persistOrThrow(store, dirty, snapshotPay, 'Menyimpan pembayaran tagihan');
    return { data: tagihan } as T;
  }

  const tagihanStatusMatch = route.match(/^\/keuangan\/tagihan\/([^/]+)\/status$/);
  if (method === 'PATCH' && tagihanStatusMatch) {
    const id = decodeURIComponent(tagihanStatusMatch[1]);
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_UBAH_STATUS_TAGIHAN',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: id,
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengubah status lunas tagihan.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Perubahan status tagihan khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }

    const nextStatus = cleanStr(body.status, 30) as TagihanRecord['status'];
    if (!['belum_bayar', 'menunggu_verifikasi', 'lunas'].includes(nextStatus)) {
      throw new BackendHttpError('Status tagihan tidak valid.', 400);
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tagihan', 'kas'], true);
    }
    const tagihan = store.tagihan.find((t) => t.id === id);
    if (!tagihan) {
      throw new BackendHttpError('Tagihan tidak ditemukan.', 404);
    }

    const prevStatus = tagihan.status;
    if (prevStatus === nextStatus) {
      return { data: tagihan } as T;
    }

    const catatan = cleanStr(body.catatan, 200);
    const snapshotStatus = captureCollectionSnapshot(store, ['tagihan', 'kas', 'auditLogs']);
    let kasAdjusted = false;

    if (prevStatus === 'lunas' && nextStatus !== 'lunas') {
      const kasPrefix = `Pelunasan ${tagihan.kodeTagihan} —`;
      const idxKas = store.kas.findIndex(
        (k) =>
          k.kategori === 'Penerimaan Syahriah' &&
          k.jenis === 'pemasukan' &&
          k.nominal === tagihan.nominal &&
          k.keterangan.startsWith(kasPrefix)
      );
      if (idxKas >= 0) {
        store.kas.splice(idxKas, 1);
        kasAdjusted = true;
      }
      tagihan.status = nextStatus;
      if (nextStatus === 'belum_bayar') {
        tagihan.tanggalBayar = null;
        tagihan.metodeBayar = null;
        tagihan.catatan = catatan || `Status lunas dibatalkan oleh ${user.nama}.`;
      } else {
        tagihan.catatan =
          catatan || `Dikembalikan ke antrean verifikasi oleh ${user.nama}.`;
      }
    } else if (nextStatus === 'lunas') {
      tagihan.status = 'lunas';
      tagihan.tanggalBayar = tagihan.tanggalBayar || getJakartaTodayDate();
      tagihan.metodeBayar = tagihan.metodeBayar || 'Tunai / Verifikasi Bendahara';
      tagihan.catatan = catatan || `Disahkan lunas oleh ${user.nama}.`;
      store.kas.unshift({
        id: genId('kas'),
        tanggal: getJakartaTodayDate(),
        kategori: 'Penerimaan Syahriah',
        jenis: 'pemasukan',
        nominal: tagihan.nominal,
        keterangan: `Pelunasan ${tagihan.kodeTagihan} — ${tagihan.namaSantri} (${tagihan.periode})`,
        dicatatOleh: user.nama,
      });
      kasAdjusted = true;
    } else {
      tagihan.status = nextStatus;
      if (nextStatus === 'belum_bayar') {
        tagihan.tanggalBayar = null;
        tagihan.metodeBayar = null;
      }
      if (catatan) {
        tagihan.catatan = catatan;
      }
    }

    addAuditLog(store, {
      aksi: 'UBAH_STATUS_TAGIHAN_SPP',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${tagihan.kodeTagihan} · ${tagihan.namaSantri}`,
      detail: `Mengubah status tagihan ${tagihan.periode} (Rp${tagihan.nominal.toLocaleString('id-ID')}) dari "${prevStatus}" menjadi "${nextStatus}"${kasAdjusted ? ' dan menyelaraskan mutasi kas terkait' : ''}.`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['tagihan', 'kas', 'auditLogs'],
      snapshotStatus,
      'Memperbarui status tagihan SPP'
    );
    return { data: tagihan } as T;
  }

  const tagihanItemMatch = route.match(/^\/keuangan\/tagihan\/([^/]+)$/);
  if (method === 'DELETE' && tagihanItemMatch) {
    const id = decodeURIComponent(tagihanItemMatch[1]);
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_HAPUS_TAGIHAN',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: id,
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menghapus tagihan Syahriah.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Bendahara Utama atau Superadmin yang dapat menghapus tagihan Syahriah.',
        403
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tagihan', 'kas'], true);
    }
    const idx = store.tagihan.findIndex((t) => t.id === id);
    if (idx < 0) {
      throw new BackendHttpError('Tagihan tidak ditemukan.', 404);
    }

    const removed = store.tagihan[idx];
    const snapshotDelTagihan = captureCollectionSnapshot(store, ['tagihan', 'kas', 'auditLogs']);
    store.tagihan.splice(idx, 1);

    let kasRemoved = false;
    if (removed.status === 'lunas') {
      const kasPrefix = `Pelunasan ${removed.kodeTagihan} —`;
      const idxKas = store.kas.findIndex(
        (k) =>
          k.kategori === 'Penerimaan Syahriah' &&
          k.jenis === 'pemasukan' &&
          k.nominal === removed.nominal &&
          k.keterangan.startsWith(kasPrefix)
      );
      if (idxKas >= 0) {
        store.kas.splice(idxKas, 1);
        kasRemoved = true;
      }
    }

    addAuditLog(store, {
      aksi: 'HAPUS_TAGIHAN_SPP',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.kodeTagihan} · ${removed.namaSantri}`,
      detail: `Menghapus tagihan ${removed.periode} sebesar Rp${removed.nominal.toLocaleString('id-ID')} (status sebelumnya: ${removed.status})${kasRemoved ? ' beserta mutasi pelunasan terkait' : ''}.`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      kasRemoved ? ['tagihan', 'kas', 'auditLogs'] : ['tagihan', 'auditLogs'],
      snapshotDelTagihan,
      'Menghapus tagihan SPP'
    );
    return { deletedId: removed.id } as T;
  }

  if (method === 'POST' && route === '/keuangan/kas') {
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_TAMBAH_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: cleanStr(body.kategori, 80) || 'Mutasi Kas',
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menambah transaksi kas.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Pencatatan Kas Utama khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }
    const kategori = cleanStr(body.kategori, 80);
    const jenis = body.jenis === 'pengeluaran' ? 'pengeluaran' : 'pemasukan';
    const nominal = Number(body.nominal);
    const keterangan = cleanStr(body.keterangan, 240);

    if (!kategori || !keterangan || Number.isNaN(nominal) || nominal <= 0) {
      throw new BackendHttpError(
        'Kategori, keterangan, dan nominal wajib diisi dengan benar.',
        400
      );
    }

    const snapshotKas = captureCollectionSnapshot(store, ['kas', 'auditLogs']);
    const record: KasRecord = {
      id: genId('kas'),
      tanggal: getJakartaTodayDate(),
      kategori,
      jenis,
      nominal,
      keterangan,
      dicatatOleh: user.nama,
    };
    store.kas.unshift(record);
    addAuditLog(store, {
      aksi: 'TAMBAH_MUTASI_KAS',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} · ${kategori}`,
      detail: `Mencatat mutasi kas ${jenis} sebesar Rp${nominal.toLocaleString('id-ID')}: ${keterangan}`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['kas', 'auditLogs'], snapshotKas, 'Menyimpan transaksi kas');
    return { data: record } as T;
  }

  const kasItemMatch = route.match(/^\/keuangan\/kas\/([^/]+)$/);
  if (method === 'PATCH' && kasItemMatch) {
    const id = decodeURIComponent(kasItemMatch[1]);
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_UBAH_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: id,
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengubah mutasi kas.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Perubahan data kas khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kas'], true);
    }
    const existing = store.kas.find((k) => k.id === id);
    if (!existing) {
      throw new BackendHttpError('Data mutasi kas tidak ditemukan.', 404);
    }

    const kategori = cleanStr(body.kategori, 80);
    const jenis = body.jenis === 'pengeluaran' ? 'pengeluaran' : 'pemasukan';
    const nominal = Number(body.nominal);
    const keterangan = cleanStr(body.keterangan, 240);
    const tanggalInput = cleanStr(body.tanggal, 20);
    const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(tanggalInput) ? tanggalInput : existing.tanggal;

    if (!kategori || !keterangan || Number.isNaN(nominal) || nominal <= 0) {
      throw new BackendHttpError(
        'Kategori, keterangan, dan nominal wajib diisi dengan benar.',
        400
      );
    }

    const snapshotPatchKas = captureCollectionSnapshot(store, ['kas', 'auditLogs']);
    const prevSummary = `${existing.jenis} ${existing.kategori} Rp${existing.nominal.toLocaleString('id-ID')}`;
    existing.kategori = kategori;
    existing.jenis = jenis;
    existing.nominal = nominal;
    existing.keterangan = keterangan;
    existing.tanggal = tanggal;

    addAuditLog(store, {
      aksi: 'UBAH_MUTASI_KAS',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} · ${kategori}`,
      detail: `Mengubah mutasi kas (${prevSummary}) menjadi ${jenis} ${kategori} Rp${nominal.toLocaleString('id-ID')}: ${keterangan}`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['kas', 'auditLogs'],
      snapshotPatchKas,
      'Memperbarui transaksi kas'
    );
    return { data: existing } as T;
  }

  if (method === 'DELETE' && kasItemMatch) {
    const id = decodeURIComponent(kasItemMatch[1]);
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_HAPUS_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: id,
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menghapus mutasi kas.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Penghapusan mutasi kas khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kas'], true);
    }
    const idx = store.kas.findIndex((k) => k.id === id);
    if (idx < 0) {
      throw new BackendHttpError('Data mutasi kas tidak ditemukan.', 404);
    }

    const removed = store.kas[idx];
    const snapshotDelKas = captureCollectionSnapshot(store, ['kas', 'auditLogs']);
    store.kas.splice(idx, 1);

    addAuditLog(store, {
      aksi: 'HAPUS_MUTASI_KAS',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} · ${removed.kategori}`,
      detail: `Menghapus mutasi kas ${removed.jenis} tanggal ${removed.tanggal} sebesar Rp${removed.nominal.toLocaleString('id-ID')}: ${removed.keterangan}`,
      status: 'berhasil',
    });

    await persistOrThrow(store, ['kas', 'auditLogs'], snapshotDelKas, 'Menghapus transaksi kas');
    return { deletedId: removed.id } as T;
  }

  if (method === 'GET' && route === '/kas-santri') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'superadmin']);
    const requestedPeriode = cleanStr(query.get('periode'), 10);
    const periode = /^\d{4}-\d{2}$/.test(requestedPeriode)
      ? requestedPeriode
      : getJakartaTodayDate().slice(0, 7);

    const activeSantri = store.santri.filter((s) => s.status === 'aktif');
    const records: KasSantriRecord[] = activeSantri.map((s) => {
      const existing = store.kasSantri.find(
        (k) => k.santriId === s.id && k.periode === periode
      );
      if (existing) return existing;
      return {
        id: `ksn-virtual-${s.id}-${periode}`,
        santriId: s.id,
        namaSantri: s.nama,
        nisSantri: s.nis,
        asrama: s.asrama,
        periode,
        nominal: 10000,
        status: 'belum_bayar',
        tanggalSetor: null,
        dicatatOleh: null,
        catatan: null,
      };
    });

    const lunasCount = records.filter((r) => r.status === 'lunas').length;
    const belumBayarCount = records.length - lunasCount;
    const saldoPeriodeIni = records
      .filter((r) => r.status === 'lunas')
      .reduce((acc, r) => acc + r.nominal, 0);
    const totalTerkumpulSemuaPeriode = store.kasSantri
      .filter((r) => r.status === 'lunas')
      .reduce((acc, r) => acc + r.nominal, 0);

    return {
      periode,
      nominalIuran: 10000,
      summary: {
        totalSantriAktif: records.length,
        lunasCount,
        belumBayarCount,
        saldoPeriodeIni,
        totalTerkumpul: totalTerkumpulSemuaPeriode,
      },
      records,
    } as T;
  }

  if (method === 'POST' && route === '/kas-santri/toggle') {
    if (!hasBendaharaKasSantriAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_KAS_SANTRI',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: cleanStr(body.santriId, 60) || 'Kas Santri',
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Kas Santri, Bendahara Utama, atau Superadmin mencoba mengubah status Kas Santri.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Pencatatan Kas Santri hanya untuk Bendahara Kas Santri, Bendahara Utama, atau Superadmin.',
        403
      );
    }

    const santriId = cleanStr(body.santriId, 60);
    const periodeRaw = cleanStr(body.periode, 10);
    const periode = /^\d{4}-\d{2}$/.test(periodeRaw)
      ? periodeRaw
      : getJakartaTodayDate().slice(0, 7);
    const nextStatus: 'lunas' | 'belum_bayar' =
      body.status === 'belum_bayar' ? 'belum_bayar' : 'lunas';
    const catatan = cleanStr(body.catatan, 200);

    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }

    const snapshotKasSantri = captureCollectionSnapshot(store, ['kasSantri', 'auditLogs']);
    const today = getJakartaTodayDate();
    let record = store.kasSantri.find(
      (k) => normalizeRefId(k.santriId) === normalizeRefId(santri.id) && k.periode === periode
    );

    if (record) {
      record.status = nextStatus;
      record.nominal = 10000;
      record.tanggalSetor = nextStatus === 'lunas' ? today : null;
      record.dicatatOleh = nextStatus === 'lunas' ? user.nama : null;
      record.catatan =
        catatan || (nextStatus === 'lunas' ? 'Setor iuran kas santri Rp 10.000' : null);
    } else {
      record = {
        id: genId('ksn'),
        santriId: santri.id,
        namaSantri: santri.nama,
        nisSantri: santri.nis,
        asrama: santri.asrama,
        periode,
        nominal: 10000,
        status: nextStatus,
        tanggalSetor: nextStatus === 'lunas' ? today : null,
        dicatatOleh: nextStatus === 'lunas' ? user.nama : null,
        catatan: catatan || (nextStatus === 'lunas' ? 'Setor iuran kas santri Rp 10.000' : null),
      };
      store.kasSantri.unshift(record);
    }

    addAuditLog(store, {
      aksi: nextStatus === 'lunas' ? 'CATAT_KAS_SANTRI_LUNAS' : 'BATALKAN_KAS_SANTRI',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${santri.nama} (${periode})`,
      detail:
        nextStatus === 'lunas'
          ? `Kas santri periode ${periode} (Rp 10.000) ditandai lunas.`
          : `Status kas santri periode ${periode} dikembalikan ke belum bayar.`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['kasSantri', 'auditLogs'],
      snapshotKasSantri,
      'Menyimpan kas santri'
    );
    return { data: record } as T;
  }

  // -------------------------------------------------------------------------
  // PENGUMUMAN & KEBIJAKAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/pengumuman') {
    const nowMs = Date.now();
    const expiredRemoved = store.pengumuman.filter((p) => {
      if (!p?.expiresAt || typeof p.expiresAt !== 'string') return false;
      const expMs = new Date(p.expiresAt).getTime();
      return !Number.isNaN(expMs) && expMs <= nowMs;
    });
    if (expiredRemoved.length > 0) {
      store.pengumuman = store.pengumuman.filter((p) => {
        if (!p?.expiresAt || typeof p.expiresAt !== 'string') return true;
        const expMs = new Date(p.expiresAt).getTime();
        return Number.isNaN(expMs) || expMs > nowMs;
      });
      await persistChanges(store, ['pengumuman']);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'pengumuman' } })
        );
      }
    }

    const userRoles = getUserRoles(user);
    const validPortalRoles: UserRole[] = [
      'superadmin',
      'dewan_pengasuh',
      'pengurus',
      'asatidz',
      'santri',
      'wali_santri',
    ];
    const requestedPortalRoleRaw = cleanStr(query.get('portalRole'), 30) as UserRole;
    const isRealSuperadmin =
      user.role === 'superadmin' ||
      user.authenticatedRole === 'superadmin' ||
      userRoles.includes('superadmin');
    const effectiveRole: UserRole = validPortalRoles.includes(requestedPortalRoleRaw)
      ? isRealSuperadmin || userRoles.includes(requestedPortalRoleRaw)
        ? requestedPortalRoleRaw
        : user.role
      : user.role;
    const isOversightMode =
      effectiveRole === 'superadmin' || effectiveRole === 'dewan_pengasuh';
    const isSuperadminPreviewing = isRealSuperadmin && effectiveRole !== 'superadmin';
    const legacyActiveWindowMs = 30 * 24 * 60 * 60 * 1000;

    // Optional server-side filters (only narrow results inside effectiveRole scope)
    const audienceFilter = cleanStr(query.get('audience'), 30);
    const ttlFilter = cleanStr(query.get('ttl'), 10);
    const statusFilter = cleanStr(query.get('status'), 24);

    // Optional user creation timestamp cutoff (if present on user record)
    const storedUser = store.users.find((u) => u.id === user.id) as
      | (StoredUserRecord & { createdAt?: string })
      | undefined;
    const accountCreatedMs =
      !isOversightMode &&
      !isSuperadminPreviewing &&
      typeof storedUser?.createdAt === 'string' &&
      storedUser.createdAt.trim()
        ? new Date(storedUser.createdAt).getTime()
        : NaN;

    const list = store.pengumuman.filter((p) => {
      if (!p) return false;

      // Resolve targetRoles once for both isolation and audience query filter
      let targetsAll = false;
      let resolvedTargetList: UserRole[] = [];
      if (Array.isArray(p.targetRoles) && p.targetRoles.length > 0) {
        if (
          p.targetRoles.some(
            (r) => typeof r === 'string' && (r.toUpperCase() === 'ALL' || r.toLowerCase() === 'semua')
          )
        ) {
          targetsAll = true;
        } else {
          resolvedTargetList = p.targetRoles.filter((r): r is UserRole =>
            validPortalRoles.includes(r as UserRole)
          );
        }
      } else if (
        p.targetPeran === 'semua' ||
        (Array.isArray(p.targetPeran) && p.targetPeran.length === 0)
      ) {
        targetsAll = true;
      } else if (Array.isArray(p.targetPeran)) {
        resolvedTargetList = p.targetPeran.filter((r): r is UserRole =>
          validPortalRoles.includes(r as UserRole)
        );
      }

      if (!isOversightMode) {
        const allowedByAudience = targetsAll || resolvedTargetList.includes(effectiveRole);
        if (!allowedByAudience) return false;

        const isPinnedForGeneral = p.pinned === true && targetsAll;
        if (!isPinnedForGeneral) {
          const pubRaw = p.createdAt || p.tanggalPublikasi;
          const pubNormalized =
            typeof pubRaw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pubRaw.trim())
              ? `${pubRaw.trim()}T00:00:00`
              : pubRaw;
          const pubMs = pubNormalized ? new Date(pubNormalized).getTime() : NaN;
          if (!p.expiresAt && !Number.isNaN(pubMs) && nowMs - pubMs > legacyActiveWindowMs) {
            return false;
          }
          if (Number.isFinite(accountCreatedMs) && !Number.isNaN(pubMs) && pubMs < accountCreatedMs) {
            return false;
          }
        }
      }

      if (audienceFilter && audienceFilter !== 'all') {
        if (audienceFilter === 'umum') {
          if (!targetsAll) return false;
        } else if (validPortalRoles.includes(audienceFilter as UserRole)) {
          if (!targetsAll && !resolvedTargetList.includes(audienceFilter as UserRole)) {
            return false;
          }
        }
      }

      if (ttlFilter && ttlFilter !== 'all' && ['24h', '3d', '7d'].includes(ttlFilter)) {
        if ((p.ttlOption ?? '7d') !== ttlFilter) return false;
      }

      if (statusFilter && statusFilter !== 'all' && statusFilter !== 'aktif') {
        if (statusFilter === 'penting' && p.prioritas !== 'penting') return false;
        if (statusFilter === 'tersemat' && p.pinned !== true) return false;
        if (statusFilter === 'ticker' && p.showInTicker !== true) return false;
        if (statusFilter === 'segera_berakhir') {
          if (!p.expiresAt) return false;
          const expMs = new Date(p.expiresAt).getTime();
          if (Number.isNaN(expMs) || expMs <= nowMs || expMs - nowMs > 24 * 60 * 60 * 1000) {
            return false;
          }
        }
      }

      return true;
    });
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/pengumuman') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const judul = cleanStr(body.judul, 140);
    const isi = cleanStr(body.isi, 800);
    const kategoriRaw = cleanStr(body.kategori, 30);
    const prioritas = body.prioritas === 'penting' ? 'penting' : 'normal';
    const targetRaw = body.targetRoles ?? body.targetPeran;

    if (!judul || !isi) {
      throw new BackendHttpError('Judul dan isi pengumuman wajib diisi.', 400);
    }

    const ttlDurationMap: Record<'24h' | '3d' | '7d', number> = {
      '24h': 24 * 60 * 60 * 1000,
      '3d': 3 * 24 * 60 * 60 * 1000,
      '7d': 7 * 24 * 60 * 60 * 1000,
    };
    const requestedTtl = cleanStr(body.ttlOption, 10);
    const ttlOption: '24h' | '3d' | '7d' =
      requestedTtl === '24h' || requestedTtl === '3d' || requestedTtl === '7d'
        ? requestedTtl
        : '7d';
    const createdAtMs = Date.now();
    const nowIso = new Date(createdAtMs).toISOString();
    const expiresAt = new Date(createdAtMs + ttlDurationMap[ttlOption]).toISOString();

    const validKat: PengumumanRecord['kategori'][] = [
      'Akademik',
      'Keamanan',
      'Keuangan',
      'Kegiatan',
      'Kebijakan',
    ];
    const kategori = validKat.includes(kategoriRaw as PengumumanRecord['kategori'])
      ? (kategoriRaw as PengumumanRecord['kategori'])
      : 'Kegiatan';

    const validRoles: UserRole[] = [
      'dewan_pengasuh',
      'wali_santri',
      'santri',
      'pengurus',
      'asatidz',
    ];
    const targetRawArr = Array.isArray(targetRaw)
      ? targetRaw
      : typeof targetRaw === 'string' && targetRaw.trim()
      ? [targetRaw.trim()]
      : [];
    const requestsAll =
      targetRawArr.length === 0 ||
      targetRawArr.some(
        (r) =>
          typeof r === 'string' &&
          (r.trim().toUpperCase() === 'ALL' || r.trim().toLowerCase() === 'semua')
      );
    const filteredTargets = requestsAll
      ? []
      : Array.from(
          new Set(
            targetRawArr.filter((r): r is UserRole => validRoles.includes(r as UserRole))
          )
        );
    const targetPeran: PengumumanRecord['targetPeran'] =
      filteredTargets.length > 0 ? filteredTargets : 'semua';
    const targetRoles: PengumumanTargetRole[] =
      filteredTargets.length > 0 ? filteredTargets : ['ALL'];

    const snapshotPengumuman = captureCollectionSnapshot(store, ['pengumuman']);
    const record: PengumumanRecord = {
      id: genId('pgm'),
      judul,
      isi,
      kategori,
      targetPeran,
      targetRoles,
      penulisId: user.id,
      penulis: user.nama,
      jabatanPenulis: user.jabatan,
      tanggalPublikasi: nowIso.slice(0, 10),
      createdAt: nowIso,
      ttlOption,
      expiresAt,
      pinned: body.pinned === true,
      prioritas,
      showInTicker: body.showInTicker === true,
    };

    store.pengumuman.unshift(record);
    await persistOrThrow(store, ['pengumuman'], snapshotPengumuman, 'Menyimpan pengumuman');
    fireAndForgetPushNotification({
      title: `Pengumuman Pondok: ${record.judul}`,
      body: record.isi,
      targetRoles,
    });
    return { data: record } as T;
  }

  const pengumumanIdMatch = route.match(/^\/pengumuman\/([^/]+)$/);
  if (method === 'PATCH' && pengumumanIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const id = decodeURIComponent(pengumumanIdMatch[1]);
    const target = store.pengumuman.find((p) => p.id === id);
    if (!target) {
      throw new BackendHttpError('Data pengumuman tidak ditemukan.', 404);
    }

    const snapshotPengumuman = captureCollectionSnapshot(store, ['pengumuman']);
    if (typeof body.judul === 'string' && body.judul.trim()) {
      target.judul = cleanStr(body.judul, 140);
    }
    if (typeof body.isi === 'string' && body.isi.trim()) {
      target.isi = cleanStr(body.isi, 800);
    }
    if (typeof body.kategori === 'string') {
      const validKat: PengumumanRecord['kategori'][] = [
        'Akademik',
        'Keamanan',
        'Keuangan',
        'Kegiatan',
        'Kebijakan',
      ];
      if (validKat.includes(body.kategori as PengumumanRecord['kategori'])) {
        target.kategori = body.kategori as PengumumanRecord['kategori'];
      }
    }
    if (body.prioritas === 'penting' || body.prioritas === 'normal') {
      target.prioritas = body.prioritas;
    }
    if (typeof body.showInTicker === 'boolean') {
      target.showInTicker = body.showInTicker;
    }
    if (typeof body.pinned === 'boolean') {
      target.pinned = body.pinned;
    }
    if (body.ttlOption !== undefined) {
      const ttlDurationMap: Record<'24h' | '3d' | '7d', number> = {
        '24h': 24 * 60 * 60 * 1000,
        '3d': 3 * 24 * 60 * 60 * 1000,
        '7d': 7 * 24 * 60 * 60 * 1000,
      };
      const nextTtl = cleanStr(body.ttlOption, 10);
      if (nextTtl !== '24h' && nextTtl !== '3d' && nextTtl !== '7d') {
        throw new BackendHttpError('Pilihan durasi kedaluwarsa harus 24 Jam, 3 Hari, atau 1 Minggu.', 400);
      }
      target.ttlOption = nextTtl;
      target.expiresAt = new Date(Date.now() + ttlDurationMap[nextTtl]).toISOString();
    } else if (body.expiresAt !== undefined && body.expiresAt !== null && body.expiresAt !== '') {
      const expStr = cleanStr(body.expiresAt, 50);
      const expMs = new Date(expStr).getTime();
      if (Number.isNaN(expMs)) {
        throw new BackendHttpError('Tanggal/waktu kedaluwarsa tidak valid.', 400);
      }
      target.expiresAt = new Date(expMs).toISOString();
    }
    if (body.targetRoles !== undefined || body.targetPeran !== undefined) {
      const validRoles: UserRole[] = [
        'dewan_pengasuh',
        'wali_santri',
        'santri',
        'pengurus',
        'asatidz',
      ];
      const targetRaw = body.targetRoles ?? body.targetPeran;
      const targetRawArr = Array.isArray(targetRaw)
        ? targetRaw
        : typeof targetRaw === 'string' && targetRaw.trim()
        ? [targetRaw.trim()]
        : [];
      const requestsAll =
        targetRawArr.length === 0 ||
        targetRawArr.some(
          (r) =>
            typeof r === 'string' &&
            (r.trim().toUpperCase() === 'ALL' || r.trim().toLowerCase() === 'semua')
        );
      const filteredTargets = requestsAll
        ? []
        : Array.from(
            new Set(
              targetRawArr.filter((r): r is UserRole => validRoles.includes(r as UserRole))
            )
          );
      target.targetPeran = filteredTargets.length > 0 ? filteredTargets : 'semua';
      target.targetRoles = filteredTargets.length > 0 ? filteredTargets : ['ALL'];
    }

    await persistOrThrow(store, ['pengumuman'], snapshotPengumuman, 'Memperbarui pengumuman');
    return { data: target } as T;
  }

  if (method === 'DELETE' && pengumumanIdMatch) {
    requireRole(user, ['superadmin']);
    if (!isTrueSuperadminAccount(user)) {
      throw new BackendHttpError(
        'Hanya Superadmin yang dapat menghapus pengumuman secara permanen.',
        403
      );
    }
    const id = decodeURIComponent(pengumumanIdMatch[1]);
    const idx = store.pengumuman.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data pengumuman tidak ditemukan.', 404);
    }

    const snapshotPengumuman = captureCollectionSnapshot(store, ['pengumuman']);
    store.pengumuman.splice(idx, 1);
    await persistOrThrow(store, ['pengumuman'], snapshotPengumuman, 'Menghapus pengumuman');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'pengumuman' } })
      );
    }
    return { deletedId: id } as T;
  }

  if (method === 'GET' && route === '/ticker-config') {
    const normalized = normalizeTickerConfig(store.tickerConfig);
    store.tickerConfig = normalized;
    return { data: normalized } as T;
  }

  if (method === 'PUT' && route === '/ticker-config') {
    requireRole(user, ['dewan_pengasuh', 'superadmin']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tickerConfig'], true);
    }
    const snapshotTicker = captureCollectionSnapshot(store, ['tickerConfig', 'auditLogs']);
    const current = normalizeTickerConfig(store.tickerConfig);

    const textColor = resolveTickerColor(body.textColor, current.textColor);
    const fontStyle = VALID_TICKER_FONTS.includes(body.fontStyle as TickerFontStyle)
      ? (body.fontStyle as TickerFontStyle)
      : current.fontStyle;
    const speed = VALID_TICKER_SPEEDS.includes(body.speed as TickerSpeed)
      ? (body.speed as TickerSpeed)
      : current.speed;

    const nowIso = getJakartaNowIso();
    const rawItems = Array.isArray(body.customItems) ? body.customItems : current.customItems;
    const customItems: TickerCustomItem[] = rawItems
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx) => {
        const text = cleanStr(item.text, 260);
        return {
          id: cleanStr(item.id, 60) || genId(`tck${idx}`),
          text,
          active: item.active !== false,
          createdAt: cleanStr(item.createdAt, 40) || nowIso,
          updatedBy: user.nama,
        };
      })
      .filter((item) => item.text.length > 0)
      .slice(0, 40);

    const nextConfig: TickerConfig = {
      customItems,
      textColor,
      fontStyle,
      speed,
      updatedAt: nowIso,
      updatedBy: user.nama,
    };

    store.tickerConfig = nextConfig;
    addAuditLog(store, {
      aksi: 'UBAH_TICKER_CONFIG',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: 'Teks Berjalan & Mutiara Hikmah',
      detail: `Memperbarui ${customItems.filter((i) => i.active).length} teks aktif, warna ${textColor}, gaya ${fontStyle}, kecepatan ${speed}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['tickerConfig', 'auditLogs'],
      snapshotTicker,
      'Menyimpan konfigurasi teks berjalan'
    );
    return { data: nextConfig } as T;
  }

  if (method === 'GET' && route === '/kebijakan') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'asatidz']);
    return { data: store.kebijakan } as T;
  }

  if (method === 'POST' && route === '/kebijakan') {
    requireRole(user, ['dewan_pengasuh']);
    const judul = cleanStr(body.judul, 160);
    const bidangRaw = cleanStr(body.bidang, 50);
    const ringkasan = cleanStr(body.ringkasan, 600);
    const statusRaw = cleanStr(body.status, 30);

    if (!judul || !ringkasan) {
      throw new BackendHttpError('Judul dan ringkasan kebijakan wajib diisi.', 400);
    }

    const validBidang: KebijakanRecord['bidang'][] = [
      'Pendidikan',
      'Keamanan & Perizinan',
      'Keuangan',
      'Kesantrian',
    ];
    const bidang = validBidang.includes(bidangRaw as KebijakanRecord['bidang'])
      ? (bidangRaw as KebijakanRecord['bidang'])
      : 'Kesantrian';

    const status: KebijakanRecord['status'] =
      statusRaw === 'dalam_tinjauan' || statusRaw === 'arsip' ? statusRaw : 'berlaku';

    const snapshotKebijakan = captureCollectionSnapshot(store, ['kebijakan']);
    const record: KebijakanRecord = {
      id: genId('kbj'),
      nomorSurat: `SK-DP/AHK/${String(store.kebijakan.length + 20).padStart(3, '0')}/2026`,
      judul,
      bidang,
      ringkasan,
      status,
      tanggalEfektif: new Date().toISOString().slice(0, 10),
      disahkanOleh: user.nama,
    };

    store.kebijakan.unshift(record);
    await persistOrThrow(store, ['kebijakan'], snapshotKebijakan, 'Menyimpan kebijakan');
    return { data: record } as T;
  }

  const kebijakanPatchMatch = route.match(/^\/kebijakan\/([^/]+)$/);
  if (method === 'PATCH' && kebijakanPatchMatch) {
    requireRole(user, ['dewan_pengasuh']);
    const id = decodeURIComponent(kebijakanPatchMatch[1]);
    const target = store.kebijakan.find((k) => k.id === id);
    if (!target) {
      throw new BackendHttpError('Kebijakan tidak ditemukan.', 404);
    }
    const status = cleanStr(body.status, 30);
    if (!['berlaku', 'dalam_tinjauan', 'arsip'].includes(status)) {
      throw new BackendHttpError('Status kebijakan tidak valid.', 400);
    }
    const snapshotKebijakanPatch = captureCollectionSnapshot(store, ['kebijakan']);
    target.status = status as KebijakanRecord['status'];
    await persistOrThrow(
      store,
      ['kebijakan'],
      snapshotKebijakanPatch,
      'Memperbarui status kebijakan'
    );
    return { data: target } as T;
  }

  // -------------------------------------------------------------------------
  // MASTER KELAS, ASRAMA, KAMAR & LAPORAN PEMBELAJARAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/kelas') {
    return { data: store.kelas } as T;
  }

  if (method === 'POST' && route === '/kelas') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kelas'], true);
    }
    const namaKelas = cleanStr(body.namaKelas, 100);
    const program = cleanStr(body.program, 80);
    const ustadzNama = cleanStr(body.ustadzNama, 100);
    const waliKelas = cleanStr(body.waliKelas, 100);
    const mapelIds = Array.isArray(body.mapelIds)
      ? body.mapelIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
      : undefined;
    const jadwal = cleanStr(body.jadwal, 100);
    const ruang = cleanStr(body.ruang, 80);
    const kapasitasNum = Number(body.kapasitas);
    const kapasitas =
      body.kapasitas !== undefined &&
      body.kapasitas !== null &&
      body.kapasitas !== '' &&
      Number.isFinite(kapasitasNum) &&
      kapasitasNum > 0
        ? Math.max(1, Math.min(500, Math.round(kapasitasNum)))
        : undefined;

    if (!namaKelas) {
      throw new BackendHttpError('Nama Kelas / Halaqah wajib diisi.', 400);
    }

    if (
      store.kelas.some(
        (k) =>
          normalizeTextKey(k.namaKelas) === normalizeTextKey(namaKelas) &&
          normalizeTextKey(k.program || '') === normalizeTextKey(program || '')
      )
    ) {
      throw new BackendHttpError(
        `Kelas / Halaqah "${namaKelas}"${program ? ` (${program})` : ''} sudah ada di data master.`,
        409
      );
    }

    const snapshotKelas = captureCollectionSnapshot(store, ['kelas', 'auditLogs']);
    const created: KelasRecord = {
      id: genId('kls'),
      namaKelas,
      program,
      ...(kapasitas !== undefined ? { kapasitas } : {}),
      ...(ustadzNama ? { ustadzId: user.id, ustadzNama } : {}),
      ...(waliKelas ? { waliKelas } : {}),
      ...(mapelIds && mapelIds.length > 0 ? { mapelIds } : {}),
      ...(jadwal ? { jadwal } : {}),
      ...(ruang ? { ruang } : {}),
    };
    store.kelas.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: created.program ? `${created.namaKelas} (${created.program})` : created.namaKelas,
      detail: `Menambahkan master kelas/halaqah${created.kapasitas ? ` kapasitas ${created.kapasitas} santri` : ''}.`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['kelas', 'auditLogs'], snapshotKelas, 'Menambah kelas');
    return { data: created } as T;
  }

  if (method === 'POST' && route === '/kelas/bulk-import') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const rawRows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
    if (rawRows.length === 0) {
      throw new BackendHttpError('Tidak ada baris data kelas untuk diimpor.', 400);
    }
    if (rawRows.length > 500) {
      throw new BackendHttpError('Maksimal 500 baris data kelas per sekali impor.', 400);
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kelas'], true);
    }

    const snapshotKelasBulk = captureCollectionSnapshot(store, ['kelas', 'auditLogs']);
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];
    const affected: KelasRecord[] = [];

    for (let i = 0; i < rawRows.length; i += 1) {
      const row = rawRows[i] || {};
      const rowNum = i + 2;
      const namaKelas = cleanStr(row.namaKelas, 100);
      if (!namaKelas) {
        skipped += 1;
        errors.push(`Baris ${rowNum}: Nama Kelas / Halaqah kosong.`);
        continue;
      }
      const program = cleanStr(row.program, 80);
      const capNum = Number(row.kapasitas);
      const kapasitas =
        row.kapasitas !== undefined &&
        row.kapasitas !== null &&
        row.kapasitas !== '' &&
        Number.isFinite(capNum) &&
        capNum > 0
          ? Math.max(1, Math.min(500, Math.round(capNum)))
          : undefined;

      const existing = store.kelas.find(
        (k) => normalizeTextKey(k.namaKelas) === normalizeTextKey(namaKelas)
      );
      if (existing) {
        if (program) existing.program = program;
        if (kapasitas !== undefined) existing.kapasitas = kapasitas;
        updated += 1;
        affected.push(existing);
      } else {
        const created: KelasRecord = {
          id: genId('kls'),
          namaKelas,
          program,
          ...(kapasitas !== undefined ? { kapasitas } : {}),
        };
        store.kelas.push(created);
        inserted += 1;
        affected.push(created);
      }
    }

    addAuditLog(store, {
      aksi: 'IMPOR_KELAS_MASSAL',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${inserted + updated} Kelas`,
      detail: `Impor massal kelas: ${inserted} ditambah, ${updated} diperbarui, ${skipped} dilewati.`,
      status: inserted + updated > 0 ? 'berhasil' : 'peringatan',
    });
    await persistOrThrow(
      store,
      ['kelas', 'auditLogs'],
      snapshotKelasBulk,
      'Menyimpan impor data kelas'
    );
    return {
      inserted,
      updated,
      skipped,
      errors: errors.slice(0, 20),
      data: affected,
    } as T;
  }

  const kelasIdMatch = route.match(/^\/kelas\/([^/]+)$/);
  if (method === 'PATCH' && kelasIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['kelas', 'santri', 'jadwalPelajaran', 'absensi', 'laporanPembelajaran'],
        true
      );
    }
    const id = decodeURIComponent(kelasIdMatch[1]);
    const target = store.kelas.find((k) => normalizeRefId(k.id) === normalizeRefId(id));
    if (!target) {
      throw new BackendHttpError('Data kelas/halaqah tidak ditemukan.', 404);
    }

    const nextNamaKelas =
      typeof body.namaKelas === 'string' && body.namaKelas.trim()
        ? cleanStr(body.namaKelas, 100)
        : target.namaKelas;
    const nextProgram =
      body.program !== undefined ? cleanStr(body.program, 80) : target.program;

    if (
      store.kelas.some(
        (k) =>
          k.id !== target.id &&
          normalizeTextKey(k.namaKelas) === normalizeTextKey(nextNamaKelas) &&
          normalizeTextKey(k.program || '') === normalizeTextKey(nextProgram || '')
      )
    ) {
      throw new BackendHttpError(
        `Kelas / Halaqah "${nextNamaKelas}"${nextProgram ? ` (${nextProgram})` : ''} sudah digunakan.`,
        409
      );
    }

    const snapshotKelasPatch = captureCollectionSnapshot(store, [
      'kelas',
      'santri',
      'jadwalPelajaran',
      'absensi',
      'laporanPembelajaran',
      'auditLogs',
    ]);
    const prevKelasRef = { id: target.id, namaKelas: target.namaKelas };

    target.namaKelas = nextNamaKelas;
    target.program = nextProgram;
    if (body.ustadzNama !== undefined) {
      const u = cleanStr(body.ustadzNama, 100);
      target.ustadzNama = u || undefined;
    }
    if (body.waliKelas !== undefined) {
      const w = cleanStr(body.waliKelas, 100);
      target.waliKelas = w || undefined;
    }
    if (body.mapelIds !== undefined) {
      if (Array.isArray(body.mapelIds)) {
        const cleaned = body.mapelIds.filter(
          (mid): mid is string => typeof mid === 'string' && mid.trim() !== ''
        );
        target.mapelIds = cleaned.length > 0 ? cleaned : undefined;
      } else {
        target.mapelIds = undefined;
      }
    }
    if (body.jadwal !== undefined) {
      const j = cleanStr(body.jadwal, 100);
      target.jadwal = j || undefined;
    }
    if (body.ruang !== undefined) {
      const r = cleanStr(body.ruang, 80);
      target.ruang = r || undefined;
    }
    if (body.kapasitas !== undefined) {
      if (body.kapasitas === null || body.kapasitas === '') {
        target.kapasitas = undefined;
      } else {
        const cap = Number(body.kapasitas);
        if (!Number.isNaN(cap) && cap > 0) {
          target.kapasitas = Math.max(1, Math.min(500, Math.round(cap)));
        } else {
          target.kapasitas = undefined;
        }
      }
    }

    for (const s of store.santri) {
      if (santriBelongsToKelas(s, prevKelasRef, store.kelas)) {
        s.kelasId = target.id;
        s.namaKelas = target.namaKelas;
      }
    }
    for (const j of store.jadwalPelajaran) {
      if (jadwalBelongsToKelas(j, prevKelasRef, store.kelas)) {
        j.kelasId = target.id;
        j.namaKelas = target.namaKelas;
      }
    }
    for (const a of store.absensi) {
      if (
        normalizeRefId(a.kelasId) === normalizeRefId(target.id) ||
        (!normalizeRefId(a.kelasId) &&
          normalizeTextKey(a.namaKelas) === normalizeTextKey(prevKelasRef.namaKelas))
      ) {
        a.kelasId = target.id;
        a.namaKelas = target.namaKelas;
      }
    }
    for (const l of store.laporanPembelajaran) {
      if (
        normalizeRefId(l.kelasId) === normalizeRefId(target.id) ||
        (!normalizeRefId(l.kelasId) &&
          normalizeTextKey(l.namaKelas) === normalizeTextKey(prevKelasRef.namaKelas))
      ) {
        l.kelasId = target.id;
        l.namaKelas = target.namaKelas;
      }
    }

    addAuditLog(store, {
      aksi: 'UBAH_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: target.program ? `${target.namaKelas} (${target.program})` : target.namaKelas,
      detail: 'Memperbarui data master kelas/halaqah dan menyinkronkan kelas terkait.',
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['kelas', 'santri', 'jadwalPelajaran', 'absensi', 'laporanPembelajaran', 'auditLogs'],
      snapshotKelasPatch,
      'Memperbarui kelas'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && kelasIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kelas', 'santri'], true);
    }
    const id = decodeURIComponent(kelasIdMatch[1]);
    const idx = store.kelas.findIndex((k) => normalizeRefId(k.id) === normalizeRefId(id));
    if (idx === -1) {
      throw new BackendHttpError('Data kelas/halaqah tidak ditemukan.', 404);
    }
    const snapshotKelasDel = captureCollectionSnapshot(store, ['kelas', 'santri', 'auditLogs']);
    const [removed] = store.kelas.splice(idx, 1);
    let touchedSantri = false;
    for (const s of store.santri) {
      if (normalizeRefId(s.kelasId) === normalizeRefId(removed.id)) {
        s.kelasId = '';
        touchedSantri = true;
      }
    }
    addAuditLog(store, {
      aksi: 'HAPUS_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: removed.program ? `${removed.namaKelas} (${removed.program})` : removed.namaKelas,
      detail: 'Menghapus data master kelas/halaqah.',
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      touchedSantri ? ['kelas', 'santri', 'auditLogs'] : ['kelas', 'auditLogs'],
      snapshotKelasDel,
      'Menghapus kelas'
    );
    return { deleted: removed } as T;
  }

  if (method === 'GET' && route === '/asrama-kamar') {
    return {
      daerah: store.daerahAsrama,
      kamar: store.kamarAsrama,
    } as T;
  }

  if (method === 'POST' && route === '/daerah-asrama') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['daerahAsrama'], true);
    }
    const namaDaerah = cleanStr(body.namaDaerah, 80);
    const komplek: 'Putra' | 'Putri' = body.komplek === 'Putri' ? 'Putri' : 'Putra';
    const pembinaDaerah = cleanStr(body.pembinaDaerah, 100) || user.nama;

    if (!namaDaerah) {
      throw new BackendHttpError('Nama Daerah / Asrama wajib diisi.', 400);
    }
    if (
      store.daerahAsrama.some(
        (d) => normalizeTextKey(d.namaDaerah) === normalizeTextKey(namaDaerah)
      )
    ) {
      throw new BackendHttpError(
        `Daerah / Asrama "${namaDaerah}" sudah terdaftar di data master.`,
        409
      );
    }

    const snapshotDaerah = captureCollectionSnapshot(store, ['daerahAsrama', 'auditLogs']);
    const created = {
      id: genId('drh'),
      namaDaerah,
      komplek,
      pembinaDaerah,
    };
    store.daerahAsrama.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_DAERAH_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.namaDaerah} (${created.komplek})`,
      detail: `Menambahkan master daerah/asrama dengan pembina ${created.pembinaDaerah}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['daerahAsrama', 'auditLogs'],
      snapshotDaerah,
      'Menambah daerah asrama'
    );
    return { data: created } as T;
  }

  const daerahIdMatch = route.match(/^\/daerah-asrama\/([^/]+)$/);
  if (method === 'PATCH' && daerahIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['daerahAsrama', 'kamarAsrama', 'santri'],
        true
      );
    }
    const id = decodeURIComponent(daerahIdMatch[1]);
    const target = store.daerahAsrama.find((d) => normalizeRefId(d.id) === normalizeRefId(id));
    if (!target) {
      throw new BackendHttpError('Daerah / Asrama tidak ditemukan.', 404);
    }
    const nextName =
      typeof body.namaDaerah === 'string' && body.namaDaerah.trim()
        ? cleanStr(body.namaDaerah, 80)
        : target.namaDaerah;

    if (
      store.daerahAsrama.some(
        (d) =>
          d.id !== target.id && normalizeTextKey(d.namaDaerah) === normalizeTextKey(nextName)
      )
    ) {
      throw new BackendHttpError(
        `Nama Daerah / Asrama "${nextName}" sudah digunakan asrama lain.`,
        409
      );
    }

    const snapshotDaerahPatch = captureCollectionSnapshot(store, [
      'daerahAsrama',
      'kamarAsrama',
      'santri',
      'auditLogs',
    ]);
    const prevDaerahSnapshot = { id: target.id, namaDaerah: target.namaDaerah };

    target.namaDaerah = nextName;
    if (body.komplek === 'Putra' || body.komplek === 'Putri') {
      target.komplek = body.komplek;
    }
    if (typeof body.pembinaDaerah === 'string' && body.pembinaDaerah.trim()) {
      target.pembinaDaerah = cleanStr(body.pembinaDaerah, 100);
    }
    for (const k of store.kamarAsrama) {
      if (kamarBelongsToDaerah(k, prevDaerahSnapshot, store.daerahAsrama)) {
        k.daerahId = target.id;
        k.namaDaerah = target.namaDaerah;
      }
    }
    for (const s of store.santri) {
      if (santriBelongsToDaerah(s, prevDaerahSnapshot, store.daerahAsrama)) {
        s.daerahId = target.id;
        s.asrama = target.namaDaerah;
      }
    }
    addAuditLog(store, {
      aksi: 'UBAH_DAERAH_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.namaDaerah} (${target.komplek})`,
      detail: 'Memperbarui master daerah/asrama dan menyinkronkan kamar serta santri terkait.',
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['daerahAsrama', 'kamarAsrama', 'santri', 'auditLogs'],
      snapshotDaerahPatch,
      'Memperbarui daerah asrama'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && daerahIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['daerahAsrama', 'kamarAsrama', 'santri'],
        true
      );
    }
    const id = decodeURIComponent(daerahIdMatch[1]);
    const idx = store.daerahAsrama.findIndex((d) => normalizeRefId(d.id) === normalizeRefId(id));
    if (idx === -1) {
      throw new BackendHttpError('Daerah / Asrama tidak ditemukan.', 404);
    }
    const snapshotDaerahDel = captureCollectionSnapshot(store, [
      'daerahAsrama',
      'kamarAsrama',
      'santri',
      'auditLogs',
    ]);
    const allDaerahBefore = [...store.daerahAsrama];
    const [removed] = store.daerahAsrama.splice(idx, 1);
    const removedKamarIds = new Set<string>();
    store.kamarAsrama = store.kamarAsrama.filter((k) => {
      const belongs = kamarBelongsToDaerah(k, removed, allDaerahBefore);
      if (belongs) removedKamarIds.add(normalizeRefId(k.id));
      return !belongs;
    });
    let touchedSantri = false;
    for (const s of store.santri) {
      if (
        santriBelongsToDaerah(s, removed, allDaerahBefore) ||
        (s.kamarId && removedKamarIds.has(normalizeRefId(s.kamarId)))
      ) {
        s.daerahId = undefined;
        s.kamarId = undefined;
        touchedSantri = true;
      }
    }
    addAuditLog(store, {
      aksi: 'HAPUS_DAERAH_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.namaDaerah} (${removed.komplek})`,
      detail: 'Menghapus master daerah/asrama beserta daftar kamarnya.',
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      touchedSantri
        ? ['daerahAsrama', 'kamarAsrama', 'santri', 'auditLogs']
        : ['daerahAsrama', 'kamarAsrama', 'auditLogs'],
      snapshotDaerahDel,
      'Menghapus daerah asrama'
    );
    return { deleted: removed } as T;
  }

  if (method === 'POST' && route === '/kamar-asrama') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['daerahAsrama', 'kamarAsrama'], true);
    }
    const daerahId = normalizeRefId(cleanStr(body.daerahId, 60));
    const namaKamar = cleanStr(body.namaKamar, 80);
    const kapasitas = Math.max(1, Math.min(100, Number(body.kapasitas) || 12));

    const daerah = store.daerahAsrama.find((d) => normalizeRefId(d.id) === daerahId);
    if (!daerah || !namaKamar) {
      throw new BackendHttpError('Daerah / Asrama dan Nama Kamar wajib diisi.', 400);
    }
    if (
      store.kamarAsrama.some(
        (k) =>
          kamarBelongsToDaerah(k, daerah, store.daerahAsrama) &&
          normalizeTextKey(k.namaKamar) === normalizeTextKey(namaKamar)
      )
    ) {
      throw new BackendHttpError(
        `Kamar "${namaKamar}" sudah terdaftar pada asrama ${daerah.namaDaerah}.`,
        409
      );
    }

    const snapshotKamar = captureCollectionSnapshot(store, ['kamarAsrama', 'auditLogs']);
    const created = {
      id: genId('kmr'),
      daerahId: daerah.id,
      namaDaerah: daerah.namaDaerah,
      namaKamar,
      kapasitas,
    };
    store.kamarAsrama.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_KAMAR_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.namaDaerah} · Kamar ${created.namaKamar}`,
      detail: `Menambahkan master kamar asrama kapasitas ${created.kapasitas} santri.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['kamarAsrama', 'auditLogs'],
      snapshotKamar,
      'Menambah kamar asrama'
    );
    return { data: created } as T;
  }

  const kamarIdMatch = route.match(/^\/kamar-asrama\/([^/]+)$/);
  if (method === 'PATCH' && kamarIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['daerahAsrama', 'kamarAsrama', 'santri'],
        true
      );
    }
    const id = decodeURIComponent(kamarIdMatch[1]);
    const target = store.kamarAsrama.find((k) => normalizeRefId(k.id) === normalizeRefId(id));
    if (!target) {
      throw new BackendHttpError('Nama kamar tidak ditemukan.', 404);
    }
    const nextKamarName =
      typeof body.namaKamar === 'string' && body.namaKamar.trim()
        ? cleanStr(body.namaKamar, 80)
        : target.namaKamar;

    const parentDaerah = store.daerahAsrama.find((d) =>
      kamarBelongsToDaerah(target, d, store.daerahAsrama)
    );
    if (
      store.kamarAsrama.some(
        (k) =>
          k.id !== target.id &&
          (parentDaerah
            ? kamarBelongsToDaerah(k, parentDaerah, store.daerahAsrama)
            : normalizeRefId(k.daerahId) === normalizeRefId(target.daerahId)) &&
          normalizeTextKey(k.namaKamar) === normalizeTextKey(nextKamarName)
      )
    ) {
      throw new BackendHttpError(
        `Kamar "${nextKamarName}" sudah ada di asrama ${parentDaerah?.namaDaerah || target.namaDaerah}.`,
        409
      );
    }

    const snapshotKamarPatch = captureCollectionSnapshot(store, [
      'kamarAsrama',
      'santri',
      'auditLogs',
    ]);
    const prevKamarSnapshot = {
      id: target.id,
      daerahId: target.daerahId,
      namaDaerah: target.namaDaerah,
      namaKamar: target.namaKamar,
    };

    target.namaKamar = nextKamarName;
    if (parentDaerah) {
      target.daerahId = parentDaerah.id;
      target.namaDaerah = parentDaerah.namaDaerah;
    }
    if (body.kapasitas !== undefined) {
      const cap = Number(body.kapasitas);
      if (!Number.isNaN(cap) && cap > 0) target.kapasitas = Math.max(1, Math.min(100, Math.round(cap)));
    }
    for (const s of store.santri) {
      if (santriBelongsToKamar(s, prevKamarSnapshot, store.kamarAsrama)) {
        s.kamarId = target.id;
        s.daerahId = target.daerahId;
        s.asrama = target.namaDaerah;
        s.kamar = target.namaKamar;
      }
    }
    addAuditLog(store, {
      aksi: 'UBAH_KAMAR_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.namaDaerah} · Kamar ${target.namaKamar}`,
      detail: 'Memperbarui master nama/kapasitas kamar asrama dan menyinkronkan data santri.',
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['kamarAsrama', 'santri', 'auditLogs'],
      snapshotKamarPatch,
      'Memperbarui kamar asrama'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && kamarIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kamarAsrama', 'daerahAsrama', 'santri'], true);
    }
    const id = decodeURIComponent(kamarIdMatch[1]);
    const idx = store.kamarAsrama.findIndex((k) => normalizeRefId(k.id) === normalizeRefId(id));
    if (idx === -1) {
      throw new BackendHttpError('Nama kamar tidak ditemukan.', 404);
    }
    const snapshotKamarDel = captureCollectionSnapshot(store, [
      'kamarAsrama',
      'santri',
      'auditLogs',
    ]);
    const allKamarBefore = [...store.kamarAsrama];
    const [removed] = store.kamarAsrama.splice(idx, 1);
    let touchedSantri = false;
    for (const s of store.santri) {
      if (santriBelongsToKamar(s, removed, allKamarBefore)) {
        s.kamarId = undefined;
        touchedSantri = true;
      }
    }
    addAuditLog(store, {
      aksi: 'HAPUS_KAMAR_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.namaDaerah} · Kamar ${removed.namaKamar}`,
      detail: 'Menghapus kamar dari master asrama.',
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      touchedSantri ? ['kamarAsrama', 'santri', 'auditLogs'] : ['kamarAsrama', 'auditLogs'],
      snapshotKamarDel,
      'Menghapus kamar asrama'
    );
    return { deleted: removed } as T;
  }

  if (method === 'GET' && route === '/laporan-pembelajaran') {
    requireRole(user, ['asatidz', 'dewan_pengasuh', 'pengurus']);
    return { data: store.laporanPembelajaran } as T;
  }

  if (method === 'POST' && route === '/laporan-pembelajaran') {
    requireRole(user, ['asatidz']);
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 60));
    const materi = cleanStr(body.materi, 200);
    const jumlahHadir = Number(body.jumlahHadir);
    const totalSantri = Number(body.totalSantri);
    const kendala = cleanStr(body.kendala, 300) || 'Tidak ada kendala berarti.';
    const rekomendasi = cleanStr(body.rekomendasi, 300) || 'Lanjutkan sesuai silabus.';

    const kelas = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelas || !materi || Number.isNaN(jumlahHadir) || Number.isNaN(totalSantri) || totalSantri < 1) {
      throw new BackendHttpError('Kelas, materi, dan data kehadiran wajib diisi.', 400);
    }

    const snapshotLaporan = captureCollectionSnapshot(store, ['laporanPembelajaran']);
    const record: LaporanPembelajaranRecord = {
      id: genId('lpr'),
      kelasId: kelas.id,
      namaKelas: kelas.namaKelas,
      tanggal: new Date().toISOString().slice(0, 10),
      materi,
      jumlahHadir: Math.min(jumlahHadir, totalSantri),
      totalSantri,
      kendala,
      rekomendasi,
      ustadzNama: user.nama,
    };

    store.laporanPembelajaran.unshift(record);
    await persistOrThrow(
      store,
      ['laporanPembelajaran'],
      snapshotLaporan,
      'Menyimpan laporan pembelajaran'
    );
    return { data: record } as T;
  }

  // -------------------------------------------------------------------------
  // KEDISIPLINAN & JADWAL HARIAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/kedisiplinan') {
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.kedisiplinan.filter((d) => scopedIds.includes(d.santriId))
      : store.kedisiplinan;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/kedisiplinan') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !userHasRole(user, 'asatidz') &&
      !hasPengurusCapability(user, 'poin_disiplin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Pencatatan poin kedisiplinan hanya untuk divisi Keamanan & Gerbang atau Kesantrian & Asrama.',
        403
      );
    }
    const santriId = normalizeRefId(cleanStr(body.santriId, 60));
    const jenis = body.jenis === 'apresiasi' ? 'apresiasi' : 'pelanggaran';
    const kategori = cleanStr(body.kategori, 80);
    const poinRaw = Math.abs(Number(body.poin) || 5);
    const keterangan = cleanStr(body.keterangan, 240);

    const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
    if (!santri || !kategori || !keterangan) {
      throw new BackendHttpError(
        'Santri, kategori, dan keterangan kedisiplinan wajib diisi.',
        400
      );
    }

    const snapshotDisiplin = captureCollectionSnapshot(store, ['kedisiplinan', 'santri']);
    const poin = jenis === 'apresiasi' ? poinRaw : -poinRaw;
    santri.poinKedisiplinan = Math.max(0, Math.min(100, santri.poinKedisiplinan + poin));

    const record: KedisiplinanRecord = {
      id: genId('dsp'),
      santriId: santri.id,
      namaSantri: santri.nama,
      tanggal: new Date().toISOString().slice(0, 10),
      jenis,
      kategori,
      poin,
      keterangan,
      petugas: user.nama,
    };

    store.kedisiplinan.unshift(record);
    await persistOrThrow(
      store,
      ['kedisiplinan', 'santri'],
      snapshotDisiplin,
      'Menyimpan catatan kedisiplinan'
    );

    const targetUserIds = store.users
      .filter(
        (u) =>
          normalizeRefId(u.santriId || '') === santri.id ||
          (u.anakIds ?? []).some((aid) => normalizeRefId(aid) === santri.id) ||
          (u.role === 'santri' &&
            Boolean(santri.nis) &&
            normalizeTextKey(u.kodeIdentitas) === normalizeTextKey(santri.nis))
      )
      .map((u) => u.id);

    fireAndForgetPushNotification({
      title:
        jenis === 'pelanggaran'
          ? `Catatan Pelanggaran Santri: ${santri.nama}`
          : `Apresiasi Kedisiplinan: ${santri.nama}`,
      body:
        jenis === 'pelanggaran'
          ? `${kategori} (${poin} poin): ${keterangan}. Poin ketertiban saat ini: ${santri.poinKedisiplinan}/100.`
          : `${kategori} (+${poin} poin): ${keterangan}. Poin ketertiban saat ini: ${santri.poinKedisiplinan}/100.`,
      targetRoles: ['wali_santri', 'santri'],
      targetSantriId: santri.id,
      targetSantriIds: [santri.id, santri.nis].filter(Boolean),
      targetUserIds,
    });

    return { data: record } as T;
  }

  if (method === 'GET' && route === '/jadwal-harian') {
    return { data: store.jadwalHarian } as T;
  }

  if (method === 'POST' && route === '/jadwal-harian') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const waktuMulai = cleanStr(body.waktuMulai, 10);
    const waktuSelesai = cleanStr(body.waktuSelesai, 10);
    const kegiatan = cleanStr(body.kegiatan, 160);
    const bagianRaw = cleanStr(body.bagian, 20);
    const lokasi = cleanStr(body.lokasi, 100) || 'Lingkungan Pondok';
    const penanggungJawab = cleanStr(body.penanggungJawab, 100) || user.nama;

    if (!waktuMulai || !waktuSelesai || !kegiatan) {
      throw new BackendHttpError(
        'Jam mulai, jam selesai, dan nama kegiatan wajib diisi.',
        400
      );
    }

    const validBagian = ['Pagi', 'Siang', 'Sore', 'Malam'] as const;
    const bagian = validBagian.includes(bagianRaw as (typeof validBagian)[number])
      ? (bagianRaw as (typeof validBagian)[number])
      : 'Pagi';

    const snapshotJadwalHarian = captureCollectionSnapshot(store, ['jadwalHarian']);
    const created = {
      id: genId('jh'),
      waktuMulai,
      waktuSelesai,
      kegiatan,
      bagian,
      lokasi,
      penanggungJawab,
    };
    store.jadwalHarian.push(created);
    store.jadwalHarian.sort((a, b) => a.waktuMulai.localeCompare(b.waktuMulai));
    await persistOrThrow(store, ['jadwalHarian'], snapshotJadwalHarian, 'Menyimpan jadwal harian');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'jadwalHarian' } }));
    }
    return { data: created } as T;
  }

  const jadwalHarianMatch = route.match(/^\/jadwal-harian\/([^/]+)$/);
  if ((method === 'PATCH' || method === 'PUT') && jadwalHarianMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const id = decodeURIComponent(jadwalHarianMatch[1]);
    const idx = store.jadwalHarian.findIndex((j) => j.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Jadwal tidak ditemukan.', 404);
    }
    const existing = store.jadwalHarian[idx];
    const hasField = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
    const waktuMulai = hasField('waktuMulai') ? cleanStr(body.waktuMulai, 10) : existing.waktuMulai;
    const waktuSelesai = hasField('waktuSelesai')
      ? cleanStr(body.waktuSelesai, 10)
      : existing.waktuSelesai;
    const kegiatan = hasField('kegiatan') ? cleanStr(body.kegiatan, 160) : existing.kegiatan;
    const bagianRaw = hasField('bagian') ? cleanStr(body.bagian, 20) : existing.bagian;
    const lokasi = hasField('lokasi')
      ? cleanStr(body.lokasi, 100) || 'Lingkungan Pondok'
      : existing.lokasi;
    const penanggungJawab = hasField('penanggungJawab')
      ? cleanStr(body.penanggungJawab, 100) || user.nama
      : existing.penanggungJawab;

    if (!waktuMulai || !waktuSelesai || !kegiatan) {
      throw new BackendHttpError(
        'Jam mulai, jam selesai, dan nama kegiatan wajib diisi.',
        400
      );
    }

    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!timePattern.test(waktuMulai) || !timePattern.test(waktuSelesai)) {
      throw new BackendHttpError('Format jam mulai dan jam selesai harus HH:MM (24 jam).', 400);
    }

    const validBagian = ['Pagi', 'Siang', 'Sore', 'Malam'] as const;
    const bagian = validBagian.includes(bagianRaw as (typeof validBagian)[number])
      ? (bagianRaw as (typeof validBagian)[number])
      : existing.bagian;

    const snapshotJadwalHarianEdit = captureCollectionSnapshot(store, ['jadwalHarian']);
    const updated = {
      id: existing.id,
      waktuMulai,
      waktuSelesai,
      kegiatan,
      bagian,
      lokasi,
      penanggungJawab,
    };
    store.jadwalHarian[idx] = updated;
    store.jadwalHarian.sort((a, b) => a.waktuMulai.localeCompare(b.waktuMulai));
    await persistOrThrow(
      store,
      ['jadwalHarian'],
      snapshotJadwalHarianEdit,
      'Memperbarui jadwal harian'
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'jadwalHarian' } }));
    }
    return { data: updated } as T;
  }

  if (method === 'DELETE' && jadwalHarianMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const id = decodeURIComponent(jadwalHarianMatch[1]);
    const idx = store.jadwalHarian.findIndex((j) => j.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Jadwal tidak ditemukan.', 404);
    }
    const snapshotJadwalHarianDel = captureCollectionSnapshot(store, ['jadwalHarian']);
    const [removed] = store.jadwalHarian.splice(idx, 1);
    await persistOrThrow(
      store,
      ['jadwalHarian'],
      snapshotJadwalHarianDel,
      'Menghapus jadwal harian'
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'jadwalHarian' } }));
    }
    return { deleted: removed } as T;
  }

  // -------------------------------------------------------------------------
  // MASTER JENJANG, MATA PELAJARAN & JADWAL PELAJARAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/jenjang') {
    const sorted = [...store.jenjang].sort((a, b) => a.urutan - b.urutan);
    return { data: sorted } as T;
  }

  if (method === 'POST' && route === '/jenjang') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jenjang'], true);
    }
    const namaJenjang = cleanStr(body.namaJenjang, 100);
    if (!namaJenjang) {
      throw new BackendHttpError('Nama jenjang pendidikan wajib diisi.', 400);
    }
    const rawKode = cleanStr(body.kode, 30);
    const kode =
      (rawKode ||
        namaJenjang
          .replace(/[^A-Za-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .toUpperCase()
          .slice(0, 12)) || `JNJ-${store.jenjang.length + 1}`;
    if (
      store.jenjang.some(
        (j) =>
          normalizeTextKey(j.namaJenjang) === normalizeTextKey(namaJenjang) ||
          normalizeTextKey(j.kode) === normalizeTextKey(kode)
      )
    ) {
      throw new BackendHttpError(
        `Jenjang "${namaJenjang}" (${kode}) sudah terdaftar di data master.`,
        409
      );
    }
    const parsedUrutan = Number(body.urutan);
    const urutan =
      !Number.isNaN(parsedUrutan) && parsedUrutan > 0
        ? Math.round(parsedUrutan)
        : store.jenjang.length + 1;
    const aktif = body.aktif === false ? false : true;

    const snapshotJenjang = captureCollectionSnapshot(store, ['jenjang', 'auditLogs']);
    const created: JenjangRecord = {
      id: genId('jnj'),
      namaJenjang,
      kode,
      urutan,
      aktif,
    };
    store.jenjang.push(created);
    store.jenjang.sort((a, b) => a.urutan - b.urutan);
    addAuditLog(store, {
      aksi: 'TAMBAH_JENJANG',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.namaJenjang} (${created.kode})`,
      detail: `Menambahkan master jenjang pendidikan urutan #${created.urutan}.`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['jenjang', 'auditLogs'], snapshotJenjang, 'Menambah jenjang');
    return { data: created } as T;
  }

  const jenjangIdMatch = route.match(/^\/jenjang\/([^/]+)$/);
  if (method === 'PUT' && jenjangIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['jenjang', 'kelas', 'santri', 'mataPelajaran'],
        true
      );
    }
    const id = decodeURIComponent(jenjangIdMatch[1]);
    const target = store.jenjang.find((j) => j.id === id);
    if (!target) {
      throw new BackendHttpError('Data jenjang pendidikan tidak ditemukan.', 404);
    }
    const nextNamaJenjang = cleanStr(body.namaJenjang, 100) || target.namaJenjang;
    const nextKode =
      typeof body.kode === 'string' && body.kode.trim()
        ? cleanStr(body.kode, 30).toUpperCase()
        : target.kode;
    if (
      store.jenjang.some(
        (j) =>
          j.id !== target.id &&
          (normalizeTextKey(j.namaJenjang) === normalizeTextKey(nextNamaJenjang) ||
            normalizeTextKey(j.kode) === normalizeTextKey(nextKode))
      )
    ) {
      throw new BackendHttpError(
        `Jenjang "${nextNamaJenjang}" atau kode "${nextKode}" sudah digunakan.`,
        409
      );
    }

    const snapshotJenjangPut = captureCollectionSnapshot(store, [
      'jenjang',
      'kelas',
      'santri',
      'mataPelajaran',
      'auditLogs',
    ]);
    const prevJenjangRef = { namaJenjang: target.namaJenjang, kode: target.kode };
    target.namaJenjang = nextNamaJenjang;
    target.kode = nextKode;
    if (body.urutan !== undefined) {
      const urutan = Number(body.urutan);
      if (!Number.isNaN(urutan) && urutan > 0) {
        target.urutan = Math.round(urutan);
      }
    }
    if (typeof body.aktif === 'boolean') {
      target.aktif = body.aktif;
    }
    store.jenjang.sort((a, b) => a.urutan - b.urutan);

    const dirtyKeys = ['jenjang', 'auditLogs'];
    let touchedKelas = false;
    let touchedSantri = false;
    let touchedMapel = false;
    if (normalizeTextKey(prevJenjangRef.namaJenjang) !== normalizeTextKey(target.namaJenjang)) {
      for (const k of store.kelas) {
        if (kelasBelongsToJenjang(k, prevJenjangRef)) {
          k.program = target.namaJenjang;
          touchedKelas = true;
        }
      }
      for (const s of store.santri) {
        if (
          normalizeTextKey(s.jenjang) === normalizeTextKey(prevJenjangRef.namaJenjang) ||
          normalizeTextKey(s.jenjang) === normalizeTextKey(prevJenjangRef.kode)
        ) {
          s.jenjang = target.namaJenjang;
          touchedSantri = true;
        }
      }
      for (const m of store.mataPelajaran) {
        if (
          m.jenjangNama &&
          (normalizeTextKey(m.jenjangNama) === normalizeTextKey(prevJenjangRef.namaJenjang) ||
            normalizeTextKey(m.jenjangNama) === normalizeTextKey(prevJenjangRef.kode))
        ) {
          m.jenjangNama = target.namaJenjang;
          touchedMapel = true;
        }
      }
    }
    if (touchedKelas) dirtyKeys.push('kelas');
    if (touchedSantri) dirtyKeys.push('santri');
    if (touchedMapel) dirtyKeys.push('mataPelajaran');

    addAuditLog(store, {
      aksi: 'UBAH_JENJANG',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.namaJenjang} (${target.kode})`,
      detail: `Memperbarui master jenjang pendidikan (urutan #${target.urutan}, aktif: ${target.aktif}).`,
      status: 'berhasil',
    });
    await persistOrThrow(store, dirtyKeys, snapshotJenjangPut, 'Memperbarui jenjang');
    return { data: target } as T;
  }

  if (method === 'DELETE' && jenjangIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jenjang'], true);
    }
    const id = decodeURIComponent(jenjangIdMatch[1]);
    const idx = store.jenjang.findIndex((j) => j.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data jenjang pendidikan tidak ditemukan.', 404);
    }
    const snapshotJenjangDel = captureCollectionSnapshot(store, ['jenjang', 'auditLogs']);
    const [removed] = store.jenjang.splice(idx, 1);
    addAuditLog(store, {
      aksi: 'HAPUS_JENJANG',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.namaJenjang} (${removed.kode})`,
      detail: 'Menghapus data jenjang pendidikan dari master akademik.',
      status: 'peringatan',
    });
    await persistOrThrow(store, ['jenjang', 'auditLogs'], snapshotJenjangDel, 'Menghapus jenjang');
    return { deleted: removed } as T;
  }

  if (method === 'GET' && route === '/mata-pelajaran') {
    return { data: store.mataPelajaran } as T;
  }

  if (method === 'POST' && route === '/mata-pelajaran') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['mataPelajaran'], true);
    }
    const kode = cleanStr(body.kode, 30).toUpperCase();
    const namaPelajaran = cleanStr(body.namaPelajaran, 120);
    const kitab = cleanStr(body.kitab, 140) || namaPelajaran;
    const kkmNum = Number(body.kkm);
    const kkm =
      body.kkm !== undefined && body.kkm !== null && body.kkm !== '' && Number.isFinite(kkmNum)
        ? Math.max(0, Math.min(100, Math.round(kkmNum)))
        : 75;
    const kategoriRaw = cleanStr(body.kategori, 30);
    const jenjangNama = cleanStr(body.jenjangNama, 100);
    const rawKelasIds = Array.isArray(body.kelasIds)
      ? (body.kelasIds as unknown[]).map((v) => cleanStr(v, 60)).filter(Boolean)
      : [];
    const singleKelasId = cleanStr(body.kelasId, 60);
    const kelasIds = Array.from(
      new Set(rawKelasIds.length > 0 ? rawKelasIds : singleKelasId ? [singleKelasId] : [])
    ).slice(0, 50);

    const rawKelasNamas = Array.isArray(body.kelasNamas)
      ? (body.kelasNamas as unknown[]).map((v) => cleanStr(v, 100)).filter(Boolean)
      : [];
    const resolvedNamesFromIds = kelasIds
      .map((kid) => store.kelas.find((k) => normalizeRefId(k.id) === normalizeRefId(kid))?.namaKelas || '')
      .filter(Boolean);
    const singleKelasNama = cleanStr(body.kelasNama, 100);
    const kelasNamasMap = new Map<string, string>();
    for (const nm of [...rawKelasNamas, ...resolvedNamesFromIds, ...(singleKelasNama ? [singleKelasNama] : [])]) {
      const key = normalizeTextKey(nm);
      if (nm && key && !kelasNamasMap.has(key)) kelasNamasMap.set(key, nm);
    }
    const kelasNamas = Array.from(kelasNamasMap.values()).slice(0, 50);

    const kelasId = kelasIds[0] || '';
    const kelasNama = kelasNamas[0] || '';
    const aktif = body.aktif === false ? false : true;

    if (!namaPelajaran) {
      throw new BackendHttpError('Nama Kitab / Mata Pelajaran wajib diisi.', 400);
    }
    const incomingScopeKey = [...kelasIds.map(normalizeRefId), ...kelasNamas.map(normalizeTextKey)]
      .filter(Boolean)
      .sort()
      .join('|');
    if (
      store.mataPelajaran.some((m) => {
        if (kode && m.kode && normalizeTextKey(m.kode) === normalizeTextKey(kode)) {
          return true;
        }
        const existingIds = Array.isArray(m.kelasIds) ? m.kelasIds : m.kelasId ? [m.kelasId] : [];
        const existingNames = Array.isArray(m.kelasNamas)
          ? m.kelasNamas
          : m.kelasNama
            ? [m.kelasNama]
            : [];
        const existingScopeKey = [...existingIds.map(normalizeRefId), ...existingNames.map(normalizeTextKey)]
          .filter(Boolean)
          .sort()
          .join('|');
        return (
          normalizeTextKey(m.namaPelajaran) === normalizeTextKey(namaPelajaran) &&
          normalizeTextKey(m.jenjangNama || '') === normalizeTextKey(jenjangNama || '') &&
          existingScopeKey === incomingScopeKey
        );
      })
    ) {
      throw new BackendHttpError(
        `Kitab / Mata Pelajaran "${namaPelajaran}"${kode ? ` (Kode ${kode})` : ''} sudah terdaftar untuk kelas ini.`,
        409
      );
    }

    const validKategori: MataPelajaranRecord['kategori'][] = [
      'Diniyah',
      'Tahfidz',
      'Kitab Kuning',
      'Umum',
    ];
    const kategori = validKategori.includes(kategoriRaw as MataPelajaranRecord['kategori'])
      ? (kategoriRaw as MataPelajaranRecord['kategori'])
      : 'Diniyah';

    const snapshotMapel = captureCollectionSnapshot(store, ['mataPelajaran', 'auditLogs']);
    const created: MataPelajaranRecord = {
      id: genId('mpl'),
      ...(kode ? { kode } : {}),
      namaPelajaran,
      kitab,
      kkm,
      kategori,
      jenjangNama: jenjangNama || undefined,
      ...(kelasId ? { kelasId } : {}),
      ...(kelasNama ? { kelasNama } : {}),
      ...(kelasIds.length > 0 ? { kelasIds } : {}),
      ...(kelasNamas.length > 0 ? { kelasNamas } : {}),
      aktif,
    };
    store.mataPelajaran.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_MATA_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: created.kode ? `[${created.kode}] ${created.namaPelajaran}` : created.namaPelajaran,
      detail: `Menambahkan master kitab/mata pelajaran dengan KKM ${created.kkm ?? 75}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['mataPelajaran', 'auditLogs'],
      snapshotMapel,
      'Menambah kitab/mata pelajaran'
    );
    return { data: created } as T;
  }

  if (method === 'POST' && route === '/mata-pelajaran/bulk-import') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const rawRows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
    if (rawRows.length === 0) {
      throw new BackendHttpError('Tidak ada baris data kitab/mata pelajaran untuk diimpor.', 400);
    }
    if (rawRows.length > 500) {
      throw new BackendHttpError('Maksimal 500 baris data kitab/mapel per sekali impor.', 400);
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['mataPelajaran'], true);
    }

    const snapshotMapelBulk = captureCollectionSnapshot(store, ['mataPelajaran', 'auditLogs']);
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];
    const affected: MataPelajaranRecord[] = [];

    for (let i = 0; i < rawRows.length; i += 1) {
      const row = rawRows[i] || {};
      const rowNum = i + 2;
      const namaPelajaran = cleanStr(row.namaPelajaran, 120);
      if (!namaPelajaran) {
        skipped += 1;
        errors.push(`Baris ${rowNum}: Nama Kitab / Pelajaran kosong.`);
        continue;
      }
      const kode = cleanStr(row.kode, 30).toUpperCase();
      const kkmNum = Number(row.kkm);
      const kkm =
        row.kkm !== undefined && row.kkm !== null && row.kkm !== '' && Number.isFinite(kkmNum)
          ? Math.max(0, Math.min(100, Math.round(kkmNum)))
          : 75;

      const existing = store.mataPelajaran.find(
        (m) =>
          (kode && m.kode && normalizeTextKey(m.kode) === normalizeTextKey(kode)) ||
          normalizeTextKey(m.namaPelajaran) === normalizeTextKey(namaPelajaran)
      );
      if (existing) {
        if (kode) existing.kode = kode;
        existing.namaPelajaran = namaPelajaran;
        existing.kkm = kkm;
        updated += 1;
        affected.push(existing);
      } else {
        const created: MataPelajaranRecord = {
          id: genId('mpl'),
          ...(kode ? { kode } : {}),
          namaPelajaran,
          kitab: namaPelajaran,
          kkm,
          kategori: 'Diniyah',
          aktif: true,
        };
        store.mataPelajaran.push(created);
        inserted += 1;
        affected.push(created);
      }
    }

    addAuditLog(store, {
      aksi: 'IMPOR_MATA_PELAJARAN_MASSAL',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${inserted + updated} Kitab / Mapel`,
      detail: `Impor massal kitab/mapel: ${inserted} ditambah, ${updated} diperbarui, ${skipped} dilewati.`,
      status: inserted + updated > 0 ? 'berhasil' : 'peringatan',
    });
    await persistOrThrow(
      store,
      ['mataPelajaran', 'auditLogs'],
      snapshotMapelBulk,
      'Menyimpan impor data kitab/mapel'
    );
    return {
      inserted,
      updated,
      skipped,
      errors: errors.slice(0, 20),
      data: affected,
    } as T;
  }

  const mapelIdMatch = route.match(/^\/mata-pelajaran\/([^/]+)$/);
  if (method === 'PUT' && mapelIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['mataPelajaran', 'jadwalPelajaran'],
        true
      );
    }
    const id = decodeURIComponent(mapelIdMatch[1]);
    const target = store.mataPelajaran.find((m) => m.id === id);
    if (!target) {
      throw new BackendHttpError('Data mata pelajaran / kitab tidak ditemukan.', 404);
    }
    const nextKode =
      body.kode !== undefined ? cleanStr(body.kode, 30).toUpperCase() || undefined : target.kode;
    const nextNama = cleanStr(body.namaPelajaran, 120) || target.namaPelajaran;
    const nextJenjang =
      body.jenjangNama !== undefined ? cleanStr(body.jenjangNama, 100) : target.jenjangNama || '';
    const hasKelasPayload =
      body.kelasIds !== undefined || body.kelasNamas !== undefined || body.kelasId !== undefined;
    const rawPutKelasIds = Array.isArray(body.kelasIds)
      ? (body.kelasIds as unknown[]).map((v) => cleanStr(v, 60)).filter(Boolean)
      : [];
    const singlePutKelasId = cleanStr(body.kelasId, 60);
    const nextKelasIds = hasKelasPayload
      ? Array.from(
          new Set(
            rawPutKelasIds.length > 0
              ? rawPutKelasIds
              : singlePutKelasId
                ? [singlePutKelasId]
                : []
          )
        ).slice(0, 50)
      : Array.isArray(target.kelasIds)
        ? target.kelasIds
        : target.kelasId
          ? [target.kelasId]
          : [];
    const rawPutKelasNamas = Array.isArray(body.kelasNamas)
      ? (body.kelasNamas as unknown[]).map((v) => cleanStr(v, 100)).filter(Boolean)
      : [];
    const resolvedPutNames = nextKelasIds
      .map((kid) => store.kelas.find((k) => normalizeRefId(k.id) === normalizeRefId(kid))?.namaKelas || '')
      .filter(Boolean);
    const singlePutKelasNama = cleanStr(body.kelasNama, 100);
    const nextKelasNamasMap = new Map<string, string>();
    if (hasKelasPayload) {
      for (const nm of [...rawPutKelasNamas, ...resolvedPutNames, ...(singlePutKelasNama ? [singlePutKelasNama] : [])]) {
        const key = normalizeTextKey(nm);
        if (nm && key && !nextKelasNamasMap.has(key)) nextKelasNamasMap.set(key, nm);
      }
    }
    const nextKelasNamas = hasKelasPayload
      ? Array.from(nextKelasNamasMap.values()).slice(0, 50)
      : Array.isArray(target.kelasNamas)
        ? target.kelasNamas
        : target.kelasNama
          ? [target.kelasNama]
          : [];
    const nextScopeKey = [...nextKelasIds.map(normalizeRefId), ...nextKelasNamas.map(normalizeTextKey)]
      .filter(Boolean)
      .sort()
      .join('|');
    if (
      store.mataPelajaran.some((m) => {
        if (m.id === target.id) return false;
        if (nextKode && m.kode && normalizeTextKey(m.kode) === normalizeTextKey(nextKode)) {
          return true;
        }
        const existingIds = Array.isArray(m.kelasIds) ? m.kelasIds : m.kelasId ? [m.kelasId] : [];
        const existingNames = Array.isArray(m.kelasNamas)
          ? m.kelasNamas
          : m.kelasNama
            ? [m.kelasNama]
            : [];
        const existingScopeKey = [...existingIds.map(normalizeRefId), ...existingNames.map(normalizeTextKey)]
          .filter(Boolean)
          .sort()
          .join('|');
        return (
          normalizeTextKey(m.namaPelajaran) === normalizeTextKey(nextNama) &&
          normalizeTextKey(m.jenjangNama || '') === normalizeTextKey(nextJenjang) &&
          existingScopeKey === nextScopeKey
        );
      })
    ) {
      throw new BackendHttpError(
        `Kitab / Mata Pelajaran "${nextNama}"${nextKode ? ` (${nextKode})` : ''} sudah digunakan untuk kelas ini.`,
        409
      );
    }

    const snapshotMapelPut = captureCollectionSnapshot(store, [
      'mataPelajaran',
      'jadwalPelajaran',
      'auditLogs',
    ]);
    const oldNamaPelajaran = target.namaPelajaran;
    target.kode = nextKode;
    target.namaPelajaran = nextNama;
    if (typeof body.kitab === 'string' && body.kitab.trim()) {
      target.kitab = cleanStr(body.kitab, 140);
    } else if (!target.kitab) {
      target.kitab = nextNama;
    }
    if (body.kkm !== undefined) {
      const kkmNum = Number(body.kkm);
      if (Number.isFinite(kkmNum)) {
        target.kkm = Math.max(0, Math.min(100, Math.round(kkmNum)));
      }
    }
    const kategoriRaw = cleanStr(body.kategori, 30);
    const validKategori: MataPelajaranRecord['kategori'][] = [
      'Diniyah',
      'Tahfidz',
      'Kitab Kuning',
      'Umum',
    ];
    if (validKategori.includes(kategoriRaw as MataPelajaranRecord['kategori'])) {
      target.kategori = kategoriRaw as MataPelajaranRecord['kategori'];
    }
    if (body.jenjangNama !== undefined) {
      const jn = cleanStr(body.jenjangNama, 100);
      target.jenjangNama = jn || undefined;
    }
    if (hasKelasPayload) {
      target.kelasIds = nextKelasIds.length > 0 ? nextKelasIds : undefined;
      target.kelasNamas = nextKelasNamas.length > 0 ? nextKelasNamas : undefined;
      target.kelasId = nextKelasIds[0] || undefined;
      target.kelasNama = nextKelasNamas[0] || undefined;
    } else if (body.kelasNama !== undefined) {
      const kn = cleanStr(body.kelasNama, 100);
      target.kelasNama = kn || undefined;
      target.kelasNamas = kn ? [kn] : undefined;
    }
    if (typeof body.aktif === 'boolean') {
      target.aktif = body.aktif;
    }

    let touchedJadwal = false;
    if (normalizeTextKey(oldNamaPelajaran) !== normalizeTextKey(target.namaPelajaran)) {
      for (const j of store.jadwalPelajaran) {
        if (normalizeTextKey(j.mataPelajaran) === normalizeTextKey(oldNamaPelajaran)) {
          j.mataPelajaran = target.namaPelajaran;
          touchedJadwal = true;
        }
      }
    }

    addAuditLog(store, {
      aksi: 'UBAH_MATA_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: target.kode ? `[${target.kode}] ${target.namaPelajaran}` : target.namaPelajaran,
      detail: `Memperbarui master kitab/mata pelajaran (KKM ${target.kkm ?? 75}).`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      touchedJadwal
        ? ['mataPelajaran', 'jadwalPelajaran', 'auditLogs']
        : ['mataPelajaran', 'auditLogs'],
      snapshotMapelPut,
      'Memperbarui kitab/mata pelajaran'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && mapelIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['mataPelajaran'], true);
    }
    const id = decodeURIComponent(mapelIdMatch[1]);
    const idx = store.mataPelajaran.findIndex((m) => m.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data mata pelajaran / kitab tidak ditemukan.', 404);
    }
    const snapshotMapelDel = captureCollectionSnapshot(store, ['mataPelajaran', 'auditLogs']);
    const [removed] = store.mataPelajaran.splice(idx, 1);
    addAuditLog(store, {
      aksi: 'HAPUS_MATA_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: removed.kode ? `[${removed.kode}] ${removed.namaPelajaran}` : removed.namaPelajaran,
      detail: 'Menghapus mata pelajaran / kitab dari master akademik.',
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      ['mataPelajaran', 'auditLogs'],
      snapshotMapelDel,
      'Menghapus kitab/mata pelajaran'
    );
    return { deleted: removed } as T;
  }

  if (method === 'GET' && route === '/jadwal-pelajaran') {
    return { data: store.jadwalPelajaran } as T;
  }

  if (method === 'POST' && route === '/jadwal-pelajaran') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jadwalPelajaran', 'kelas'], true);
    }
    const validHari: JadwalPelajaranItem['hari'][] = [
      'Senin',
      'Selasa',
      'Rabu',
      'Kamis',
      'Jumat',
      'Sabtu',
    ];
    const hariRaw = cleanStr(body.hari, 20);
    const hari = validHari.includes(hariRaw as JadwalPelajaranItem['hari'])
      ? (hariRaw as JadwalPelajaranItem['hari'])
      : 'Senin';
    const waktu = cleanStr(body.waktu, 60);
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 60));
    const mataPelajaran = cleanStr(body.mataPelajaran, 120);
    const kitab = cleanStr(body.kitab, 140) || '-';
    const ustadzNama = cleanStr(body.ustadzNama, 100) || user.nama;
    const ruang = cleanStr(body.ruang, 100) || 'Ruang Kelas Pondok';
    const kategoriRaw = cleanStr(body.kategori, 30);
    const validKategori: JadwalPelajaranItem['kategori'][] = [
      'Diniyah',
      'Tahfidz',
      'Kitab Kuning',
      'Umum',
    ];
    const kategori = validKategori.includes(kategoriRaw as JadwalPelajaranItem['kategori'])
      ? (kategoriRaw as JadwalPelajaranItem['kategori'])
      : 'Diniyah';

    const kelasRef = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelasRef || !waktu || !mataPelajaran) {
      throw new BackendHttpError(
        'Hari, waktu, kelas/halaqah, dan mata pelajaran wajib diisi.',
        400
      );
    }

    const snapshotJadwalPel = captureCollectionSnapshot(store, ['jadwalPelajaran', 'auditLogs']);
    const created: JadwalPelajaranItem = {
      id: genId('jpl'),
      hari,
      waktu,
      mataPelajaran,
      kitab,
      kelasId: kelasRef.id,
      namaKelas: kelasRef.namaKelas,
      ustadzNama,
      ruang,
      kategori,
    };
    store.jadwalPelajaran.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_JADWAL_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.hari} ${created.waktu} · ${created.mataPelajaran}`,
      detail: `Menambahkan jadwal pelajaran untuk ${created.namaKelas} (${created.ustadzNama}).`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['jadwalPelajaran', 'auditLogs'],
      snapshotJadwalPel,
      'Menambah jadwal pelajaran'
    );
    return { data: created } as T;
  }

  const jadwalPelajaranIdMatch = route.match(/^\/jadwal-pelajaran\/([^/]+)$/);
  if (method === 'PUT' && jadwalPelajaranIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jadwalPelajaran', 'kelas'], true);
    }
    const id = decodeURIComponent(jadwalPelajaranIdMatch[1]);
    const target = store.jadwalPelajaran.find((j) => j.id === id);
    if (!target) {
      throw new BackendHttpError('Data jadwal pelajaran tidak ditemukan.', 404);
    }
    const snapshotJadwalPelPut = captureCollectionSnapshot(store, ['jadwalPelajaran', 'auditLogs']);
    const validHari: JadwalPelajaranItem['hari'][] = [
      'Senin',
      'Selasa',
      'Rabu',
      'Kamis',
      'Jumat',
      'Sabtu',
    ];
    const hariRaw = cleanStr(body.hari, 20);
    if (validHari.includes(hariRaw as JadwalPelajaranItem['hari'])) {
      target.hari = hariRaw as JadwalPelajaranItem['hari'];
    }
    if (typeof body.waktu === 'string' && body.waktu.trim()) {
      target.waktu = cleanStr(body.waktu, 60);
    }
    if (typeof body.kelasId === 'string' && body.kelasId.trim()) {
      const kelasRef = store.kelas.find(
        (k) => normalizeRefId(k.id) === normalizeRefId(body.kelasId)
      );
      if (!kelasRef) {
        throw new BackendHttpError('Kelas / Halaqah yang dipilih tidak valid.', 400);
      }
      target.kelasId = kelasRef.id;
      target.namaKelas = kelasRef.namaKelas;
    }
    if (typeof body.mataPelajaran === 'string' && body.mataPelajaran.trim()) {
      target.mataPelajaran = cleanStr(body.mataPelajaran, 120);
    }
    if (typeof body.kitab === 'string' && body.kitab.trim()) {
      target.kitab = cleanStr(body.kitab, 140);
    }
    if (typeof body.ustadzNama === 'string' && body.ustadzNama.trim()) {
      target.ustadzNama = cleanStr(body.ustadzNama, 100);
    }
    if (typeof body.ruang === 'string' && body.ruang.trim()) {
      target.ruang = cleanStr(body.ruang, 100);
    }
    const kategoriRaw = cleanStr(body.kategori, 30);
    const validKategori: JadwalPelajaranItem['kategori'][] = [
      'Diniyah',
      'Tahfidz',
      'Kitab Kuning',
      'Umum',
    ];
    if (validKategori.includes(kategoriRaw as JadwalPelajaranItem['kategori'])) {
      target.kategori = kategoriRaw as JadwalPelajaranItem['kategori'];
    }

    addAuditLog(store, {
      aksi: 'UBAH_JADWAL_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.hari} ${target.waktu} · ${target.mataPelajaran}`,
      detail: `Memperbarui jadwal pelajaran untuk ${target.namaKelas}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['jadwalPelajaran', 'auditLogs'],
      snapshotJadwalPelPut,
      'Memperbarui jadwal pelajaran'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && jadwalPelajaranIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jadwalPelajaran'], true);
    }
    const id = decodeURIComponent(jadwalPelajaranIdMatch[1]);
    const idx = store.jadwalPelajaran.findIndex((j) => j.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data jadwal pelajaran tidak ditemukan.', 404);
    }
    const snapshotJadwalPelDel = captureCollectionSnapshot(store, ['jadwalPelajaran', 'auditLogs']);
    const [removed] = store.jadwalPelajaran.splice(idx, 1);
    addAuditLog(store, {
      aksi: 'HAPUS_JADWAL_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.hari} ${removed.waktu} · ${removed.mataPelajaran}`,
      detail: `Menghapus jadwal pelajaran kelas ${removed.namaKelas}.`,
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      ['jadwalPelajaran', 'auditLogs'],
      snapshotJadwalPelDel,
      'Menghapus jadwal pelajaran'
    );
    return { deleted: removed } as T;
  }

  // -------------------------------------------------------------------------
  // PEMANTAUAN PULANG & MODE LIBURAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/pemantauan-pulang') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'asatidz', 'wali_santri']);
    const nowMs = new Date(`${getJakartaNowIso()}+07:00`).getTime();
    const { config: modeConfig, autoDisabled } = getEvaluatedModeLiburan(store);
    if (autoDisabled) {
      await persistChanges(store, ['modeLiburan']);
    }
    const pesertaLiburanSet = new Set(modeConfig.pesertaSantriIds ?? []);
    const aktifSantri = store.santri.filter((s) => s.status === 'aktif');

    const sedangPulangSantriIds = new Set<string>();
    const izinKeluarBiasaIds = new Set<string>();
    const belumKembaliJadwalIds = new Set<string>();

    const daftar: PemantauanSantriPulangRow[] = [];

    for (const izin of store.perizinan) {
      const snt = store.santri.find((s) => s.id === izin.santriId);
      if (!snt) continue;

      const batasMs = new Date(
        izin.batasKembali.includes('+') || izin.batasKembali.endsWith('Z')
          ? izin.batasKembali
          : `${izin.batasKembali}+07:00`
      ).getTime();
      const isOverdueActive =
        izin.status === 'sedang_keluar' && !Number.isNaN(batasMs) && nowMs > batasMs;
      const overdueMinutes = isOverdueActive
        ? Math.max(1, Math.round((nowMs - batasMs) / 60000))
        : izin.keterlambatanMenit;

      let statusKepulangan: PemantauanSantriPulangRow['statusKepulangan'] = 'sudah_kembali';
      if (izin.status === 'sedang_keluar') {
        if (isOverdueActive) {
          statusKepulangan = 'belum_kembali_terlambat';
          belumKembaliJadwalIds.add(snt.id);
        }
        if (izin.jenisIzin === 'Izin Pulang' || izin.jenisIzin === 'Liburan Resmi') {
          if (!isOverdueActive) statusKepulangan = 'sedang_pulang';
          sedangPulangSantriIds.add(snt.id);
        } else {
          if (!isOverdueActive) statusKepulangan = 'izin_keluar_biasa';
          izinKeluarBiasaIds.add(snt.id);
        }
      } else if (izin.status === 'menunggu_persetujuan' || izin.status === 'disetujui') {
        statusKepulangan = 'menunggu_keberangkatan';
      } else {
        statusKepulangan = 'sudah_kembali';
      }

      daftar.push({
        santriId: snt.id,
        nis: snt.nis,
        namaSantri: snt.nama,
        jenjang: snt.jenjang,
        namaKelas: snt.namaKelas,
        asrama: snt.asrama,
        kodeIzin: izin.kodeIzin,
        jenisIzin: izin.jenisIzin,
        waktuKeluar: izin.waktuKeluarAktual ?? izin.waktuKeluarRencana,
        batasKembali: izin.batasKembali,
        waktuKembaliAktual: izin.waktuKembaliAktual,
        alasanPulang: izin.alasan,
        tujuan: izin.tujuan,
        disetujuiOleh: izin.disetujuiOleh,
        statusPerizinan: izin.status,
        statusKepulangan,
        keterlambatanMenit: overdueMinutes,
        ikutModeLiburan:
          modeConfig.statusEfektif === 'aktif' && pesertaLiburanSet.has(snt.id),
      });
    }

    const scopedIds = getScopedSantriIds(user);
    const visibleDaftar = scopedIds
      ? daftar.filter((row) => scopedIds.includes(row.santriId))
      : daftar;
    const outsideUnion = new Set([...sedangPulangSantriIds, ...izinKeluarBiasaIds]);
    const summary: PemantauanPulangSummary = {
      totalSantri: aktifSantri.length,
      diPesantren: Math.max(0, aktifSantri.length - outsideUnion.size),
      sedangPulang: sedangPulangSantriIds.size,
      izinKeluar: izinKeluarBiasaIds.size,
      belumKembaliSesuaiJadwal: belumKembaliJadwalIds.size,
      daftar: visibleDaftar,
    };

    return summary as T;
  }

  if (method === 'GET' && route === '/liburan/monitoring') {
    if (isSupabaseConfigured()) {
      const readRes = await refreshCollectionsFromSupabase(
        store,
        ['laporanKegiatanRumah', 'kegiatanRumahMaster', 'modeLiburan', 'users', 'auditLogs', 'santri'],
        false
      );
      if (!readRes.ok) {
        throw new BackendHttpError(
          `Gagal memuat data laporan liburan terbaru dari server: ${
            readRes.error || 'periksa koneksi internet Anda.'
          }`,
          502
        );
      }
    }
    const verifiedServerNow = await fetchVerifiedServerWibTime();
    const fallbackNow = getJakartaTimePartsFromEpoch(Date.now());
    const activeWibNow = verifiedServerNow ?? fallbackNow;
    const today = activeWibNow.date;
    const { config, autoDisabled } = getEvaluatedModeLiburan(store, today);
    if (autoDisabled && verifiedServerNow) {
      await persistChanges(store, ['modeLiburan']);
    }
    const rawTanggal = cleanStr(query.get('tanggal'), 10);
    const defaultTanggal =
      today > config.tanggalBerakhir
        ? config.tanggalBerakhir
        : today < config.tanggalMulai
        ? config.tanggalMulai
        : today;
    const tanggalTerpilih = /^\d{4}-\d{2}-\d{2}$/.test(rawTanggal)
      ? rawTanggal
      : defaultTanggal;

    const pesertaIds = config.pesertaSantriIds ?? [];
    const scopedIds = getScopedSantriIds(user);

    const targetSantriList = store.santri.filter((s) => {
      if (scopedIds) {
        return scopedIds.includes(s.id);
      }
      return pesertaIds.includes(s.id);
    });

    const masterSorted = [...store.kegiatanRumahMaster].sort((a, b) => a.urutan - b.urutan);
    const totalMaster = masterSorted.length;
    const kegiatanNameById = new Map<string, string>(
      masterSorted.map((item) => [item.id, item.nama])
    );

    const santriReports: SantriKegiatanMonitorRow[] = targetSantriList.map((snt) => {
      const logsForDate = store.laporanKegiatanRumah.filter(
        (l) => l.santriId === snt.id && l.tanggal === tanggalTerpilih
      );
      const logMap = buildLiburanLogMap(
        logsForDate,
        snt.nama,
        tanggalTerpilih,
        kegiatanNameById,
        store.auditLogs
      );

      const uzurRecord = logMap.get(UZUR_SENTINEL_KEGIATAN_ID);
      const uzurParsed = parseUzurDayCatatan(uzurRecord?.catatan);
      const uzurHariIni = uzurParsed.active;
      const uzurCatatan = uzurParsed.note;

      const detailHarian = masterSorted.map((item) => {
        const found = logMap.get(item.id);
        const status: 'sudah' | 'belum' = found?.status === 'sudah' ? 'sudah' : 'belum';
        const parsedCatatan = parseLiburanItemCatatan(found?.catatan);
        const tidakDilaksanakan = status === 'belum' && parsedCatatan.isTidakDilaksanakan;
        const uzurExempt =
          uzurHariIni && status === 'belum' && isIbadahKhususForUzur(item.kategori);
        return {
          kegiatanId: item.id,
          nama: item.nama,
          jadwalWaktu: item.jadwalWaktu,
          target: item.target,
          kategori: item.kategori,
          status,
          waktuPengisian: found?.waktuPengisian ?? null,
          catatan: parsedCatatan.displayText,
          tidakDilaksanakan,
          alasanSingkat: tidakDilaksanakan ? parsedCatatan.reason : null,
          uzurExempt,
        };
      });

      const sudahSelesai = detailHarian.filter((d) => d.status === 'sudah').length;
      const belumSelesai = Math.max(0, totalMaster - sudahSelesai);
      const persentase = computeLiburanPercentage(sudahSelesai, totalMaster);
      const jumlahUzur = detailHarian.filter((d) => d.uzurExempt).length;
      const jumlahTidakDilaksanakan = detailHarian.filter((d) => d.tidakDilaksanakan).length;

      const filledTimes = detailHarian
        .filter((d) => d.status === 'sudah')
        .map((d) => d.waktuPengisian)
        .filter((t): t is string => Boolean(t))
        .sort();
      const waktuPengisianTerakhir =
        filledTimes.length > 0 ? filledTimes[filledTimes.length - 1] : null;

      const allSantriLogs = store.laporanKegiatanRumah.filter(
        (l) => l.santriId === snt.id && l.kegiatanId !== UZUR_SENTINEL_KEGIATAN_ID
      );
      const datesSet = new Set<string>(allSantriLogs.map((l) => l.tanggal));
      const riwayatPerTanggal = Array.from(datesSet)
        .sort((a, b) => b.localeCompare(a))
        .map((tgl) => {
          const dayLogs = allSantriLogs.filter((l) => l.tanggal === tgl && l.status === 'sudah');
          const daySudah = new Set(dayLogs.map((l) => l.kegiatanId)).size;
          const denom = Math.max(totalMaster, daySudah);
          const dayTimes = dayLogs
            .map((l) => l.waktuPengisian)
            .filter((t): t is string => Boolean(t))
            .sort();
          return {
            tanggal: tgl,
            sudah: daySudah,
            belum: Math.max(0, denom - daySudah),
            total: denom,
            persentase: computeLiburanPercentage(daySudah, denom),
            waktuTerakhir: dayTimes.length > 0 ? dayTimes[dayTimes.length - 1] : null,
          };
        });

      const linkedUser = store.users.find(
        (u) => u.role === 'santri' && u.santriId === snt.id
      );

      return {
        santriId: snt.id,
        nis: snt.nis,
        namaSantri: snt.nama,
        jenjang: snt.jenjang,
        namaKelas: snt.namaKelas,
        asrama: snt.asrama,
        sudahSelesai,
        belumSelesai,
        totalKegiatan: totalMaster,
        persentase,
        sudahMengisiTanggalIni: sudahSelesai > 0,
        waktuPengisianTerakhir,
        uzurHariIni,
        uzurCatatan,
        jumlahUzur,
        jumlahTidakDilaksanakan,
        akunDitemukan: Boolean(linkedUser),
        akunTeraktivasi: Boolean(linkedUser?.isActivated),
        akunPernahLogin: Boolean(linkedUser?.lastLoginAt),
        detailHarian,
        riwayatPerTanggal,
      };
    });

    const totalSantriLiburan = pesertaIds.length;
    const santriSudahMengisi = santriReports.filter((r) => r.sudahMengisiTanggalIni).length;
    const santriBelumMengisi = Math.max(0, santriReports.length - santriSudahMengisi);
    const totalCheckedItems = santriReports.reduce((acc, r) => acc + r.sudahSelesai, 0);
    const totalScheduledItems = santriReports.reduce((acc, r) => acc + r.totalKegiatan, 0);
    const persentasePelaksanaan = computeLiburanPercentage(
      totalCheckedItems,
      totalScheduledItems
    );

    const payload: MonitoringLiburanResponse = {
      config,
      kegiatanMaster: masterSorted,
      tanggalTerpilih,
      hariIni: today,
      serverNowIso: verifiedServerNow?.iso,
      serverTimeVerified: Boolean(verifiedServerNow),
      ringkasan: {
        totalSantriLiburan,
        santriSudahMengisi,
        santriBelumMengisi,
        persentasePelaksanaan,
      },
      santriReports,
    };

    return payload as T;
  }

  if (method === 'PATCH' && route === '/liburan/config') {
    requireRole(user, ['pengurus']);
    if (!hasPengurusCapability(user, 'mode_liburan')) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pengelolaan Mode Liburan hanya untuk wewenang Keamanan & Gerbang.',
        403
      );
    }
    const namaPeriode = cleanStr(body.namaPeriode, 160);
    const tanggalMulai = cleanStr(body.tanggalMulai, 10);
    const tanggalBerakhir = cleanStr(body.tanggalBerakhir, 10);
    const jamBerangkatRaw = cleanStr(body.jamBerangkat, 5);
    const jamKembaliRaw = cleanStr(body.jamKembali, 5);
    const kelompokRaw = cleanStr(body.kelompokTipe, 30) as KelompokLiburanTipe;
    const asramaTarget = cleanStr(body.asramaTarget, 80) || null;
    const targetHarianPersen = Number(body.targetHarianPersen);
    const catatanKebijakan = cleanStr(body.catatanKebijakan, 400);
    const aktif = Boolean(body.aktif);

    if (tanggalMulai && !/^\d{4}-\d{2}-\d{2}$/.test(tanggalMulai)) {
      throw new BackendHttpError('Format tanggal mulai tidak valid (YYYY-MM-DD).', 400);
    }
    if (tanggalBerakhir && !/^\d{4}-\d{2}-\d{2}$/.test(tanggalBerakhir)) {
      throw new BackendHttpError('Format tanggal berakhir tidak valid (YYYY-MM-DD).', 400);
    }
    if (jamBerangkatRaw && !/^\d{2}:\d{2}$/.test(jamBerangkatRaw)) {
      throw new BackendHttpError('Format jam berangkat tidak valid (JJ:MM).', 400);
    }
    if (jamKembaliRaw && !/^\d{2}:\d{2}$/.test(jamKembaliRaw)) {
      throw new BackendHttpError('Format jam kembali tidak valid (JJ:MM).', 400);
    }

    const nextStart = tanggalMulai || store.modeLiburan.tanggalMulai;
    const nextEnd = tanggalBerakhir || store.modeLiburan.tanggalBerakhir;
    if (nextEnd < nextStart) {
      throw new BackendHttpError(
        'Tanggal berakhir liburan harus sama atau setelah tanggal mulai.',
        400
      );
    }
    const nextJamBerangkat = jamBerangkatRaw || store.modeLiburan.jamBerangkat;
    const nextJamKembali = jamKembaliRaw || store.modeLiburan.jamKembali;
    if (
      nextEnd === nextStart &&
      nextJamBerangkat &&
      nextJamKembali &&
      nextJamKembali < nextJamBerangkat
    ) {
      throw new BackendHttpError(
        'Batas jam kembali harus sama atau setelah jam berangkat.',
        400
      );
    }

    const validKelompok: KelompokLiburanTipe[] = [
      'semua_aktif',
      'putra',
      'putri',
      'asrama',
      'pilihan',
    ];
    const nextKelompok = validKelompok.includes(kelompokRaw)
      ? kelompokRaw
      : store.modeLiburan.kelompokTipe;

    const validSantriIds = new Set(store.santri.map((s) => s.id));
    const nextPilihan = Array.isArray(body.santriIdsPilihan)
      ? body.santriIdsPilihan.filter(
          (id: unknown): id is string => typeof id === 'string' && validSantriIds.has(id)
        )
      : store.modeLiburan.santriIdsPilihan;

    const snapshotLibConfig = captureCollectionSnapshot(store, ['modeLiburan', 'auditLogs']);
    store.modeLiburan = {
      ...store.modeLiburan,
      aktif,
      namaPeriode: namaPeriode || store.modeLiburan.namaPeriode,
      tanggalMulai: nextStart,
      tanggalBerakhir: nextEnd,
      ...(nextJamBerangkat ? { jamBerangkat: nextJamBerangkat } : {}),
      ...(nextJamKembali ? { jamKembali: nextJamKembali } : {}),
      kelompokTipe: nextKelompok,
      asramaTarget: nextKelompok === 'asrama' ? asramaTarget : null,
      santriIdsPilihan:
        nextKelompok === 'pilihan' ? nextPilihan : store.modeLiburan.santriIdsPilihan,
      targetHarianPersen:
        !Number.isNaN(targetHarianPersen) &&
        targetHarianPersen >= 10 &&
        targetHarianPersen <= 100
          ? Math.round(targetHarianPersen)
          : store.modeLiburan.targetHarianPersen,
      catatanKebijakan: catatanKebijakan || store.modeLiburan.catatanKebijakan,
      diperbaruiOleh: user.nama,
      diperbaruiPada: getJakartaNowIso(),
    };

    const { config: evaluated } = getEvaluatedModeLiburan(store);
    const jamInfo =
      evaluated.jamBerangkat || evaluated.jamKembali
        ? ` (${evaluated.jamBerangkat || '--:--'} s.d. ${evaluated.jamKembali || '--:--'})`
        : '';
    addAuditLog(store, {
      aksi: 'UBAH_MODE_LIBURAN',
      kategori: 'Mode Liburan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: evaluated.namaPeriode,
      detail: `Status: ${evaluated.statusEfektif}, Periode: ${evaluated.tanggalMulai} s.d. ${evaluated.tanggalBerakhir}${jamInfo}, Kelompok: ${evaluated.kelompokTipe}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['modeLiburan', 'auditLogs'],
      snapshotLibConfig,
      'Menyimpan konfigurasi mode liburan'
    );
    return { data: evaluated } as T;
  }

  if (method === 'POST' && route === '/liburan/kegiatan') {
    requireRole(user, ['pengurus']);
    if (!hasPengurusCapability(user, 'mode_liburan')) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pengelolaan checklist liburan hanya untuk wewenang Keamanan & Gerbang.',
        403
      );
    }
    const nama = cleanStr(body.nama, 120);
    const jadwalWaktu = cleanStr(body.jadwalWaktu, 60) || 'Fleksibel Harian';
    const target = cleanStr(body.target, 160) || 'Dilaksanakan rutin setiap hari';
    const kategoriRaw = cleanStr(body.kategori, 40);
    const wajib = body.wajib !== false;

    if (!nama) {
      throw new BackendHttpError('Nama kegiatan wajib diisi.', 400);
    }

    const validKat: KegiatanRumahItem['kategori'][] = [
      'Ibadah Wajib',
      'Ibadah Sunnah',
      'Al-Quran',
      'Belajar',
    ];
    const kategori = validKat.includes(kategoriRaw as KegiatanRumahItem['kategori'])
      ? (kategoriRaw as KegiatanRumahItem['kategori'])
      : 'Ibadah Wajib';

    const maxOrder = store.kegiatanRumahMaster.reduce(
      (max, item) => Math.max(max, item.urutan),
      0
    );

    const snapshotLibKeg = captureCollectionSnapshot(store, ['kegiatanRumahMaster']);
    const newItem: KegiatanRumahItem = {
      id: genId('kgr'),
      nama,
      jadwalWaktu,
      target,
      kategori,
      wajib,
      urutan: maxOrder + 1,
    };
    store.kegiatanRumahMaster.push(newItem);
    await persistOrThrow(
      store,
      ['kegiatanRumahMaster'],
      snapshotLibKeg,
      'Menambah kegiatan liburan'
    );
    return { data: newItem } as T;
  }

  const liburanKegiatanMatch = route.match(/^\/liburan\/kegiatan\/([^/]+)$/);
  if (method === 'PATCH' && liburanKegiatanMatch) {
    requireRole(user, ['pengurus']);
    if (!hasPengurusCapability(user, 'mode_liburan')) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pengelolaan checklist liburan hanya untuk wewenang Keamanan & Gerbang.',
        403
      );
    }
    const id = decodeURIComponent(liburanKegiatanMatch[1]);
    const item = store.kegiatanRumahMaster.find((k) => k.id === id);
    if (!item) {
      throw new BackendHttpError('Kegiatan tidak ditemukan.', 404);
    }

    const snapshotLibKegPatch = captureCollectionSnapshot(store, ['kegiatanRumahMaster']);
    const nama = cleanStr(body.nama, 120);
    const jadwalWaktu = cleanStr(body.jadwalWaktu, 60);
    const target = cleanStr(body.target, 160);
    const kategoriRaw = cleanStr(body.kategori, 40);

    if (nama) item.nama = nama;
    if (jadwalWaktu) item.jadwalWaktu = jadwalWaktu;
    if (target) item.target = target;
    if (typeof body.wajib === 'boolean') item.wajib = body.wajib;
    if (['Ibadah Wajib', 'Ibadah Sunnah', 'Al-Quran', 'Belajar'].includes(kategoriRaw)) {
      item.kategori = kategoriRaw as KegiatanRumahItem['kategori'];
    }

    await persistOrThrow(
      store,
      ['kegiatanRumahMaster'],
      snapshotLibKegPatch,
      'Memperbarui kegiatan liburan'
    );
    return { data: item } as T;
  }

  if (method === 'DELETE' && liburanKegiatanMatch) {
    requireRole(user, ['pengurus']);
    if (!hasPengurusCapability(user, 'mode_liburan')) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pengelolaan checklist liburan hanya untuk wewenang Keamanan & Gerbang.',
        403
      );
    }
    const id = decodeURIComponent(liburanKegiatanMatch[1]);
    const idx = store.kegiatanRumahMaster.findIndex((k) => k.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Kegiatan tidak ditemukan.', 404);
    }
    const snapshotLibKegDel = captureCollectionSnapshot(store, ['kegiatanRumahMaster']);
    const [removed] = store.kegiatanRumahMaster.splice(idx, 1);
    await persistOrThrow(
      store,
      ['kegiatanRumahMaster'],
      snapshotLibKegDel,
      'Menghapus kegiatan liburan'
    );
    return { deleted: removed } as T;
  }

  if (method === 'POST' && route === '/liburan/laporan') {
    requireRole(user, ['santri', 'pengurus']);
    const isSuperadmin = isTrueSuperadminAccount(user) || userHasRole(user, 'superadmin');
    const isPengurusKeamanan =
      userHasRole(user, 'pengurus') && hasPengurusCapability(user, 'mode_liburan');
    const requestedManualCorrection =
      body.koreksiManual === true || body.superadminOverride === true;

    if (requestedManualCorrection && !isSuperadmin && !isPengurusKeamanan) {
      throw new BackendHttpError(
        'Akses ditolak: Mode Koreksi Data hanya diizinkan untuk Superadmin atau Pengurus Keamanan.',
        403
      );
    }

    const isAuthorizedCorrection =
      (isSuperadmin || isPengurusKeamanan) && requestedManualCorrection;

    if (!userHasRole(user, 'santri') && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        'Gunakan mode Koreksi Data dengan catatan alasan wajib untuk mengubah laporan santri.',
        403
      );
    }

    // Wajib verifikasi waktu server/WIB (jangan percaya jam lokal HP mentah saat simpan).
    const verifiedServerNow = await fetchVerifiedServerWibTime();
    if (!verifiedServerNow) {
      throw new BackendHttpError(
        'Gagal memverifikasi waktu server WIB. Periksa koneksi internet Anda lalu coba kembali.',
        503
      );
    }

    // Tarik hanya koleksi relevan (bukan seluruh koleksi besar) sebelum validasi & merge CAS.
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['laporanKegiatanRumah', 'kegiatanRumahMaster', 'modeLiburan', 'users', 'santri'],
        true
      );
    }

    if (!isAuthorizedCorrection) {
      const actorUserRecord = store.users.find((u) => u.id === user.id);
      if (!actorUserRecord || !actorUserRecord.isActivated) {
        throw new BackendHttpError(
          'Status aktivasi akun santri belum terverifikasi di server. Silakan lakukan aktivasi ulang atau hubungi pengurus pesantren sebelum mengisi laporan.',
          403
        );
      }
    }

    const targetSantriId = isAuthorizedCorrection
      ? cleanStr(body.santriId, 60)
      : user.santriId || '';
    const santri = store.santri.find((s) => s.id === targetSantriId);
    if (!santri) {
      throw new BackendHttpError('Profil santri tidak ditemukan.', 404);
    }

    const today = verifiedServerNow.date;
    const { config } = getEvaluatedModeLiburan(store, today);

    if ((config.statusEfektif === 'berakhir' || today > config.tanggalBerakhir) && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        'Masa liburan resmi telah berakhir. Pengisian laporan kegiatan otomatis ditutup; riwayat Anda tetap tersimpan.',
        403
      );
    }

    if ((!config.aktif || config.statusEfektif !== 'aktif') && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        'Mode Liburan / Pulangan Pesantren saat ini tidak aktif. Fitur ini hanya berlaku pada masa liburan resmi ponpes.',
        403
      );
    }

    if (!(config.pesertaSantriIds ?? []).includes(santri.id) && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        'Anda tidak termasuk dalam kelompok santri masa liburan resmi saat ini. Fitur ini tidak berlaku untuk izin keluar biasa, izin berobat, atau izin singkat.',
        403
      );
    }

    const kegiatanId = cleanStr(body.kegiatanId, 60);
    const tanggal = cleanStr(body.tanggal, 10) || today;
    const status = body.status === 'sudah' ? 'sudah' : 'belum';
    const catatan = cleanStr(body.catatan, 200) || null;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
      throw new BackendHttpError('Format tanggal tidak valid.', 400);
    }

    if (tanggal > today) {
      throw new BackendHttpError(
        'Laporan tidak dapat diisi untuk tanggal yang belum berlangsung.',
        403
      );
    }

    if ((tanggal < config.tanggalMulai || tanggal > config.tanggalBerakhir) && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        `Laporan hanya dapat diisi untuk rentang masa liburan (${config.tanggalMulai} s.d. ${config.tanggalBerakhir}).`,
        403
      );
    }

    if (tanggal < today && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        'Pengisian untuk tanggal lampau sudah terkunci otomatis setelah pukul 00:00 WIB.',
        403
      );
    }

    if (isAuthorizedCorrection && !catatan) {
      throw new BackendHttpError(
        'Catatan alasan wajib diisi saat menyimpan koreksi data.',
        400
      );
    }

    const nowIso = verifiedServerNow.iso;

    // Toggle status hari Berhalangan (Uzur) menggunakan catatan metadata laporan yang ada
    if (body.uzurToggle === true || kegiatanId === UZUR_SENTINEL_KEGIATAN_ID) {
      const uzurAktif = Boolean(body.uzurAktif);
      const uzurNoteRaw = cleanStr(body.catatanTambahan ?? body.catatan, 160) || null;
      const existingUzur = store.laporanKegiatanRumah.find(
        (l) =>
          l.santriId === santri.id &&
          l.tanggal === tanggal &&
          l.kegiatanId === UZUR_SENTINEL_KEGIATAN_ID
      );
      const prevUzur = parseUzurDayCatatan(existingUzur?.catatan).active;
      const nextCatatan = formatUzurDayCatatan(uzurAktif, uzurNoteRaw);

      const uzurDelta: LaporanKegiatanRow = {
        id: existingUzur?.id || genId('lkr'),
        periodeLiburanId: existingUzur?.periodeLiburanId || config.id,
        santriId: santri.id,
        namaSantri: santri.nama,
        tanggal,
        kegiatanId: UZUR_SENTINEL_KEGIATAN_ID,
        namaKegiatan: 'Status Berhalangan (Uzur)',
        status: 'belum' as const,
        waktuPengisian: uzurAktif ? nowIso : null,
        catatan: nextCatatan,
      };

      const savedUzur = await persistLaporanKegiatanRumahCas(store, uzurDelta, {
        isAuthorizedCorrection,
        isUzurToggle: true,
      });

      if (isAuthorizedCorrection) {
        const auditEntry = buildAuditEntry({
          aksi:
            isSuperadmin && body.superadminOverride === true
              ? 'OVERRIDE_CHECKLIST_LIBURAN'
              : 'KOREKSI_CHECKLIST_LIBURAN',
          kategori: 'Mode Liburan',
          aktorId: user.id,
          aktorNama: user.nama,
          aktorRole: user.role,
          target: `${santri.nama} (${tanggal})`,
          detail: `Koreksi manual status hari Berhalangan (Uzur): ${
            prevUzur ? 'Aktif' : 'Nonaktif'
          } -> ${uzurAktif ? 'Aktif' : 'Nonaktif'}. Catatan: ${catatan}`,
          status: 'berhasil',
        });
        await persistAuditLogEntryCas(store, auditEntry);
      }

      return { data: savedUzur } as T;
    }

    const kegiatan = store.kegiatanRumahMaster.find((k) => k.id === kegiatanId);
    if (!kegiatan) {
      throw new BackendHttpError('Kegiatan harian tidak ditemukan.', 404);
    }

    const alasanRaw = cleanStr(body.alasanTidakDilaksanakan, 40);
    const alasanValid = TIDAK_DILAKSANAKAN_REASONS.includes(
      alasanRaw as TidakDilaksanakanReason
    )
      ? (alasanRaw as TidakDilaksanakanReason)
      : null;
    const catatanTambahan = cleanStr(body.catatanTambahan, 140) || null;

    if (!isAuthorizedCorrection && status === 'belum' && !alasanValid) {
      throw new BackendHttpError(
        `Pilih alasan singkat (${TIDAK_DILAKSANAKAN_REASONS.join(', ')}) untuk status Tidak dilaksanakan.`,
        400
      );
    }

    const uzurRecordForDay = store.laporanKegiatanRumah.find(
      (l) =>
        l.santriId === santri.id &&
        l.tanggal === tanggal &&
        l.kegiatanId === UZUR_SENTINEL_KEGIATAN_ID
    );
    const isUzurDay = parseUzurDayCatatan(uzurRecordForDay?.catatan).active;

    const existing = store.laporanKegiatanRumah.find(
      (l) => l.santriId === santri.id && l.tanggal === tanggal && l.kegiatanId === kegiatan.id
    );

    // Item yang sudah selesai tetap terkunci (tidak bisa di-toggle kembali ke belum).
    if (existing?.status === 'sudah' && status !== 'sudah' && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        'Kegiatan yang sudah diselesaikan terkunci dan tidak dapat diubah kembali.',
        403
      );
    }

    if (tanggal === today && !isAuthorizedCorrection) {
      const windowEval = evaluateLiburanItemTimeWindow({
        jadwalWaktu: kegiatan.jadwalWaktu,
        status: existing?.status === 'sudah' ? 'sudah' : 'belum',
        selectedDate: tanggal,
        serverTodayDate: today,
        serverMinutesOfDay: verifiedServerNow.minutesOfDay,
        isUzurDay,
        kategori: kegiatan.kategori,
      });
      if (windowEval.state === 'uzur_exempt') {
        throw new BackendHttpError(
          'Hari ini ditandai Berhalangan (Uzur). Item ibadah khusus dikecualikan dari status mangkir/takzir.',
          403
        );
      }
      if (windowEval.state === 'before_start') {
        throw new BackendHttpError(
          `${windowEval.label}. Centang hanya dibuka sesuai rentang jadwal WIB.`,
          403
        );
      }
      if (windowEval.state === 'expired') {
        throw new BackendHttpError(
          `Waktu pelaksanaan "${kegiatan.nama}" sudah terlewat (batas ${windowEval.endTime} WIB). Status terkunci sebagai Terlewat.`,
          403
        );
      }
      if (windowEval.state === 'completed_locked') {
        throw new BackendHttpError(
          'Kegiatan yang sudah diselesaikan terkunci dan tidak dapat diubah kembali.',
          403
        );
      }
    }

    const prevStatus: 'sudah' | 'belum' = existing?.status === 'sudah' ? 'sudah' : 'belum';
    const finalCatatan =
      status === 'sudah'
        ? isAuthorizedCorrection
          ? catatan
          : null
        : alasanValid
        ? formatTidakDilaksanakanCatatan(
            alasanValid,
            catatanTambahan || (isAuthorizedCorrection ? catatan : null)
          )
        : catatan;

    const itemDelta: LaporanKegiatanRow = {
      id: existing?.id || genId('lkr'),
      periodeLiburanId: existing?.periodeLiburanId || config.id,
      santriId: santri.id,
      namaSantri: santri.nama,
      tanggal,
      kegiatanId: kegiatan.id,
      namaKegiatan: kegiatan.nama,
      status: status as 'sudah' | 'belum',
      waktuPengisian:
        status === 'sudah'
          ? prevStatus === 'sudah' && existing?.waktuPengisian
            ? existing.waktuPengisian
            : nowIso
          : null,
      catatan: finalCatatan,
    };

    const savedItem = await persistLaporanKegiatanRumahCas(store, itemDelta, {
      isAuthorizedCorrection,
      isUzurToggle: false,
    });

    if (isAuthorizedCorrection) {
      const prevLabel = prevStatus === 'sudah' ? 'Sudah dilaksanakan' : 'Tidak dilaksanakan';
      const nextLabel = status === 'sudah' ? 'Sudah dilaksanakan' : 'Tidak dilaksanakan';
      const reasonDetail = alasanValid ? ` (Alasan: ${alasanValid})` : '';
      const auditEntry = buildAuditEntry({
        aksi:
          isSuperadmin && body.superadminOverride === true
            ? 'OVERRIDE_CHECKLIST_LIBURAN'
            : 'KOREKSI_CHECKLIST_LIBURAN',
        kategori: 'Mode Liburan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${santri.nama} (${tanggal})`,
        detail: `Koreksi manual ${kegiatan.nama}: ${prevLabel} -> ${nextLabel}${reasonDetail}. Catatan: ${catatan}`,
        status: 'berhasil',
      });
      await persistAuditLogEntryCas(store, auditEntry);
    }

    return { data: savedItem } as T;
  }

  // -------------------------------------------------------------------------
  // ADMIN USER MANAGEMENT, PASSWORD RESET, SIMULATION RESET & MASTER SDM
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/admin/accounts') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['users', 'santri', 'laporanKegiatanRumah', 'auditLogs'],
        false
      );
    }
    return { data: store.users.map((u) => toAdminAccountView(store, u)) } as T;
  }

  if (method === 'POST' && route === '/admin/accounts') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Pembuatan akun dan kode aktivasi hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }
    const role = cleanStr(body.role, 30) as UserRole;
    const validRoles: UserRole[] = [
      'superadmin',
      'dewan_pengasuh',
      'pengurus',
      'asatidz',
      'santri',
      'wali_santri',
    ];
    if (!validRoles.includes(role)) {
      throw new BackendHttpError('Peran pengguna tidak valid.', 400);
    }
    if (
      !isTrueSuperadminAccount(user) &&
      (role === 'superadmin' || role === 'dewan_pengasuh' || role === 'pengurus')
    ) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_BUAT_AKUN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${cleanStr(body.nama, 120) || '-'} (${role})`,
        detail:
          'Penolakan RBAC: Hanya Superadmin (ID SA-001) yang berhak membuat akun Pengurus, Dewan Pengasuh, atau Superadmin.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak membuat akun Pengurus, Dewan Pengasuh, atau Superadmin.',
        403
      );
    }

    const nama = cleanStr(body.nama, 120);
    const jabatan = cleanStr(body.jabatan, 100);
    const unit = cleanStr(body.unit, 100);
    const snapshotAccounts = captureCollectionSnapshot(store, ['users', 'auditLogs']);

    if (role === 'santri') {
      const santriId = cleanStr(body.santriId, 60);
      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri) {
        throw new BackendHttpError('Data santri tidak ditemukan.', 404);
      }
      if (
        store.users.some(
          (u) =>
            u.role === 'santri' &&
            (u.santriId === santri.id || normalizeTextKey(u.kodeIdentitas) === normalizeTextKey(santri.nis))
        )
      ) {
        throw new BackendHttpError(
          `Akun santri untuk NIS ${santri.nis} sudah terdaftar. Akun ganda berdasarkan NIS tidak diperbolehkan.`,
          409
        );
      }

      const activationCode = generateActivationCode('SNT');
      const created: StoredUserRecord = {
        id: genId('usr-santri'),
        username: `santri.${santri.nis}`,
        nama: santri.nama,
        role: 'santri',
        jabatan: `Santri ${santri.jenjang}`,
        unit: `${santri.asrama} · Kamar ${santri.kamar}`,
        kodeIdentitas: santri.nis,
        santriId: santri.id,
        passwordHash: '',
        activationCode,
        isActivated: false,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: null,
      };
      store.users.unshift(created);
      addAuditLog(store, {
        aksi: 'BUAT_AKUN_SANTRI',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${santri.nama} (NIS ${santri.nis})`,
        detail: `Akun santri dibuat dengan kode aktivasi ${activationCode}.`,
        status: 'berhasil',
      });
      await persistOrThrow(store, ['users', 'auditLogs'], snapshotAccounts, 'Membuat akun santri');
      return { data: toAdminAccountView(store, created) } as T;
    }

    if (role === 'wali_santri') {
      const hubunganRaw = cleanStr(body.hubunganWali, 20);
      const hubunganWali: 'Ayah' | 'Ibu' | 'Wali' =
        hubunganRaw === 'Ibu' || hubunganRaw === 'Wali' ? hubunganRaw : 'Ayah';
      const anakIdsRaw: unknown[] = Array.isArray(body.anakIds) ? body.anakIds : [];
      const validAnakIds = anakIdsRaw.filter(
        (id): id is string => typeof id === 'string' && store.santri.some((s) => s.id === id)
      );

      if (!nama || validAnakIds.length === 0) {
        throw new BackendHttpError(
          'Nama lengkap wali dan minimal satu santri yang dihubungkan secara resmi wajib dipilih.',
          400
        );
      }

      const kodeIdentitas = nextSequentialCode(
        store.users.map((u) => u.kodeIdentitas),
        'WS-2026-',
        20,
        3
      );
      const activationCode = generateActivationCode('WLI');
      const slug = nama.toLowerCase().replace(/[^a-z0-9]+/g, '.').slice(0, 24);

      const created: StoredUserRecord = {
        id: genId('usr-wali'),
        username: `wali.${slug}.${randomHex(2)}`,
        nama,
        role: 'wali_santri',
        jabatan: `Wali Santri (${hubunganWali})`,
        unit: unit || 'Keluarga Santri Pondok Pesantren Al-Hikam Kemayoran',
        kodeIdentitas,
        anakIds: validAnakIds,
        hubunganWali,
        passwordHash: '',
        activationCode,
        isActivated: false,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: null,
      };
      store.users.unshift(created);
      addAuditLog(store, {
        aksi: 'BUAT_AKUN_WALI',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${nama} (${hubunganWali})`,
        detail: `Akun wali dihubungkan resmi ke ${validAnakIds.length} santri. Kode aktivasi: ${activationCode}.`,
        status: 'berhasil',
      });
      await persistOrThrow(store, ['users', 'auditLogs'], snapshotAccounts, 'Membuat akun wali');
      return { data: toAdminAccountView(store, created) } as T;
    }

    const kodeIdentitas = cleanStr(body.kodeIdentitas, 30).toUpperCase();
    const username = cleanStr(body.username, 60).toLowerCase();
    const initialPassword =
      typeof body.initialPassword === 'string' ? body.initialPassword.trim() : '';

    if (!nama || !kodeIdentitas || !username || initialPassword.length < 8) {
      throw new BackendHttpError(
        'Nama, ID Pengguna, Username, dan Password awal (minimal 8 karakter) wajib diisi untuk akun staf.',
        400
      );
    }

    if (
      store.users.some(
        (u) =>
          u.username.toLowerCase() === username ||
          u.kodeIdentitas.toLowerCase() === kodeIdentitas.toLowerCase()
      )
    ) {
      throw new BackendHttpError(
        'ID Pengguna atau Username sudah digunakan oleh akun lain.',
        409
      );
    }

    const komplekRaw = cleanStr(body.komplek, 20);
    const komplek: UserAccount['komplek'] =
      komplekRaw === 'Putra' || komplekRaw === 'Putri' || komplekRaw === 'Semua'
        ? komplekRaw
        : undefined;

    const created: StoredUserRecord = {
      id: genId(`usr-${role}`),
      username,
      nama,
      role,
      jabatan:
        jabatan ||
        (role === 'dewan_pengasuh'
          ? 'Anggota Dewan Pengasuh'
          : role === 'pengurus'
          ? 'Staf Pengurus Pesantren'
          : 'Tenaga Pengajar / Asatidz'),
      unit:
        unit ||
        (role === 'dewan_pengasuh'
          ? 'Dewan Pengasuh'
          : role === 'pengurus'
          ? 'Kesekretariatan & Pengurus'
          : 'Bidang Pendidikan & Diniyah'),
      ...(komplek ? { komplek } : {}),
      kodeIdentitas,
      passwordHash: await hashPasswordBrowser(initialPassword),
      activationCode: null,
      isActivated: true,
      isActive: true,
      mustChangePassword: false,
      lastLoginAt: null,
    };
    store.users.unshift(created);
    addAuditLog(store, {
      aksi: 'BUAT_AKUN_STAF',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${nama} (${kodeIdentitas} · ${role})`,
      detail: `Akun staf baru dibuat administrator dengan role tetap ${role}.`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['users', 'auditLogs'], snapshotAccounts, 'Membuat akun staf');
    return { data: toAdminAccountView(store, created) } as T;
  }

  const resetPassMatch = route.match(/^\/admin\/accounts\/([^/]+)\/reset-password$/);
  if (method === 'POST' && resetPassMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Pengaturan ulang kata sandi akun hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }
    const id = decodeURIComponent(resetPassMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }

    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'AKSES_DITOLAK_RESET_PASSWORD',
          kategori: 'Manajemen Akun',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail:
            'Penolakan RBAC: Akun non-Superadmin dilarang mereset sandi akun Superadmin, Dewan Pengasuh, atau Pengurus.',
          status: 'ditolak',
        })
      );
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mereset sandi akun Superadmin, Dewan Pengasuh, atau Pengurus.',
        403
      );
    }

    const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';
    let userPatch: { id: string } & Partial<StoredUserRecord>;
    let issuedActivationCode: string | null = null;

    if (target.role === 'santri' || target.role === 'wali_santri') {
      if (newPassword && newPassword.length >= 8) {
        userPatch = {
          id: target.id,
          passwordHash: await hashPasswordBrowser(newPassword),
        };
      } else {
        const prefix = target.role === 'santri' ? 'SNT' : 'WLI';
        issuedActivationCode = generateActivationCode(prefix);
        userPatch = {
          id: target.id,
          passwordHash: '',
          isActivated: false,
          mustChangePassword: true,
          activationCode: issuedActivationCode,
        };
      }
    } else {
      if (newPassword.length < 8) {
        throw new BackendHttpError(
          'Reset password akun staf wajib menyertakan password baru minimal 8 karakter.',
          400
        );
      }
      userPatch = {
        id: target.id,
        passwordHash: await hashPasswordBrowser(newPassword),
        isActivated: true,
        mustChangePassword: false,
      };
    }

    const [updatedTarget] = await persistUsersPatchCas(store, [userPatch], {
      actionLabel: 'Mereset password akun',
    });
    clearFailedLoginsForUser(store, updatedTarget ?? target);
    revokeAllUserSessions(target.id);

    const auditRes = await persistAuditLogEntryCas(
      store,
      buildAuditEntry({
        aksi: 'RESET_PASSWORD_ADMIN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: issuedActivationCode
          ? `Password direset oleh ${user.nama} (${user.kodeIdentitas}) dan seluruh sesi dicabut. Kode aktivasi ulang: ${issuedActivationCode}.`
          : `Password baru ditetapkan oleh ${user.nama} (${user.kodeIdentitas}), sisa lockout dibersihkan, dan seluruh sesi lama dicabut.`,
        status: 'peringatan',
      })
    );

    return {
      data: toAdminAccountView(store, updatedTarget ?? target),
      ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
    } as T;
  }

  const approveResetMatch = route.match(/^\/admin\/accounts\/([^/]+)\/approve-password-reset$/);
  if (method === 'POST' && approveResetMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Persetujuan lupa sandi hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }
    const id = decodeURIComponent(approveResetMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'AKSES_DITOLAK_SETUJUI_RESET_SANDI',
          kategori: 'Manajemen Akun',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail:
            'Penolakan RBAC: Hanya Superadmin (ID SA-001) yang berhak menyetujui reset sandi akun pimpinan.',
          status: 'ditolak',
        })
      );
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menyetujui reset sandi akun pimpinan.',
        403
      );
    }

    const decision = cleanStr(body.decision, 20).toLowerCase() === 'reject' ? 'reject' : 'approve';
    const nowIso = getJakartaNowIso();
    const prevReq = target.passwordResetRequest;
    const roleTarget: 'santri' | 'wali_santri' =
      prevReq?.roleTarget === 'wali_santri' || target.role === 'wali_santri'
        ? 'wali_santri'
        : 'santri';

    if (decision === 'reject') {
      const rejectedReq: PasswordResetRequestRecord = {
        status: 'rejected',
        requestedAt: prevReq?.requestedAt ?? nowIso,
        requestedByNis: prevReq?.requestedByNis ?? target.kodeIdentitas,
        roleTarget,
        approvedAt: null,
        approvedBy: user.nama,
        approvedExpiresAt: null,
        completedAt: null,
        resetCodeHash: null,
      };
      const [updatedTarget] = await persistUsersPatchCas(
        store,
        [{ id: target.id, passwordResetRequest: rejectedReq }],
        { actionLabel: 'Menolak permintaan lupa sandi' }
      );
      const auditRes = await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'TOLAK_RESET_SANDI',
          kategori: 'Manajemen Akun',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail: `Permintaan lupa sandi ditolak oleh ${user.nama}.`,
          status: 'peringatan',
        })
      );
      return {
        data: toAdminAccountView(store, updatedTarget ?? target),
        ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
      } as T;
    }

    const kodePersetujuan = generateSixDigitApprovalCode();
    const resetCodeHash = await hashPasswordBrowser(kodePersetujuan);
    const expiresAtIso = new Date(Date.now() + FORGOT_PASSWORD_APPROVAL_TTL_MS).toISOString();
    const approvedReq: PasswordResetRequestRecord = {
      status: 'approved',
      requestedAt: prevReq?.requestedAt ?? nowIso,
      requestedByNis: prevReq?.requestedByNis ?? target.kodeIdentitas,
      roleTarget,
      approvedAt: nowIso,
      approvedBy: `${user.nama} (${user.kodeIdentitas})`,
      approvedExpiresAt: expiresAtIso,
      completedAt: null,
      resetCodeHash,
    };

    // Pertahankan isActivated, isActive, santriId, relasi wali, dan passwordHash lama sampai pengguna selesai membuat sandi baru.
    const [updatedTarget] = await persistUsersPatchCas(
      store,
      [{ id: target.id, passwordResetRequest: approvedReq }],
      { actionLabel: 'Menyetujui permintaan lupa sandi' }
    );
    clearFailedLoginsForUser(store, updatedTarget ?? target);
    revokeAllUserSessions(target.id);

    const auditRes = await persistAuditLogEntryCas(
      store,
      buildAuditEntry({
        aksi: 'SETUJUI_RESET_SANDI',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: `Permintaan lupa sandi disetujui oleh ${user.nama}. Status aktivasi, keaktifan, santriId, dan relasi wali dipertahankan; sesi lama dicabut & lockout dibersihkan.`,
        status: 'berhasil',
      })
    );

    return {
      data: toAdminAccountView(store, updatedTarget ?? target),
      kodePersetujuan,
      approvedExpiresAt: expiresAtIso,
      ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
    } as T;
  }

  const activateAccountMatch = route.match(/^\/admin\/accounts\/([^/]+)\/activate$/);
  if (method === 'POST' && activateAccountMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Aktivasi akun hanya untuk wewenang Superadmin / Sekretaris & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['users', 'santri', 'auditLogs', 'laporanKegiatanRumah'],
        true
      );
    }
    const id = decodeURIComponent(activateAccountMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_AKTIVASI_AKUN_ADMIN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail:
          'Penolakan RBAC: Akun non-Superadmin dilarang mengaktifkan akun Superadmin, Dewan Pengasuh, atau Pengurus.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mengaktifkan akun Superadmin, Dewan Pengasuh, atau Pengurus.',
        403
      );
    }

    const snapshotActivateAdmin = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const activateAudit = buildAuditEntry({
      aksi: 'AKTIVASI_AKUN_ADMIN',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
      detail: `Aktivasi langsung oleh ${user.nama} (${user.kodeIdentitas}) tanpa mengubah passwordHash, username, maupun riwayat laporan.`,
      status: 'berhasil',
    });

    await commitAuthUserMutation(store, {
      userPatches: [{ id: target.id, isActivated: true }],
      newAuditEntries: [activateAudit],
      snapshot: snapshotActivateAdmin,
      actionLabel: 'Mengaktifkan akun melalui admin',
    });

    const refreshedTarget = store.users.find((u) => u.id === target.id) ?? target;
    return { data: toAdminAccountView(store, refreshedTarget) } as T;
  }

  if (method === 'POST' && route === '/admin/accounts/recover-missing-santri') {
    requireRole(user, ['superadmin']);
    if (!isTrueSuperadminAccount(user)) {
      throw new BackendHttpError(
        'Akses ditolak: Pemulihan akun santri hilang hanya diizinkan untuk Superadmin (ID SA-001).',
        403
      );
    }
    const nis = cleanStr(body.nis, 40);
    if (!nis) {
      throw new BackendHttpError('NIS santri wajib diisi.', 400);
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['santri', 'users', 'auditLogs'], true);
    }
    const santri = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === nis.trim().toLowerCase()
    );
    if (!santri) {
      throw new BackendHttpError(`Data master santri dengan NIS ${nis} tidak ditemukan.`, 404);
    }
    const existing = store.users.find(
      (u) => u.role === 'santri' && u.santriId === santri.id
    );
    if (existing) {
      throw new BackendHttpError(
        `Akun santri untuk NIS ${santri.nis} (${santri.nama}) sudah tersedia dengan username ${existing.username}.`,
        409
      );
    }

    const snapshotRecover = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const activationCode = generateActivationCode('SNT');
    const recoveredUser: StoredUserRecord = {
      id: genId('usr-santri'),
      username: `santri.${santri.nis}`,
      nama: santri.nama,
      role: 'santri',
      jabatan: `Santri ${santri.jenjang}`,
      unit: `${santri.asrama} · Kamar ${santri.kamar}`,
      kodeIdentitas: santri.nis,
      santriId: santri.id,
      passwordHash: '',
      activationCode,
      isActivated: false,
      isActive: true,
      mustChangePassword: true,
      lastLoginAt: null,
    };

    const recoverAudit = buildAuditEntry({
      aksi: 'PULIHKAN_AKUN_SANTRI_HILANG',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${santri.nama} (NIS ${santri.nis})`,
      detail: `Record akun santri yang hilang dipulihkan oleh ${user.nama} dengan username ${recoveredUser.username} dan kode aktivasi ${activationCode} (riwayat laporan tetap aman).`,
      status: 'peringatan',
    });

    await commitAuthUserMutation(store, {
      mutatedUsers: [recoveredUser],
      newAuditEntries: [recoverAudit],
      snapshot: snapshotRecover,
      actionLabel: 'Memulihkan akun santri yang hilang',
    });

    const saved = store.users.find((u) => u.id === recoveredUser.id) ?? recoveredUser;
    return { data: toAdminAccountView(store, saved) } as T;
  }

  const linkWaliMatch = route.match(/^\/admin\/accounts\/([^/]+)\/link-wali$/);
  if (method === 'PATCH' && linkWaliMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Penautan akun wali hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    const id = decodeURIComponent(linkWaliMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target || target.role !== 'wali_santri') {
      throw new BackendHttpError('Akun wali santri tidak ditemukan.', 404);
    }

    const anakIdsRaw: unknown[] = Array.isArray(body.anakIds) ? body.anakIds : [];
    const validAnakIds = anakIdsRaw.filter(
      (sid): sid is string => typeof sid === 'string' && store.santri.some((s) => s.id === sid)
    );
    if (validAnakIds.length === 0) {
      throw new BackendHttpError('Minimal satu santri harus dihubungkan ke akun wali.', 400);
    }

    const snapshotLink = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const hubunganRaw = cleanStr(body.hubunganWali, 20);
    if (hubunganRaw === 'Ayah' || hubunganRaw === 'Ibu' || hubunganRaw === 'Wali') {
      target.hubunganWali = hubunganRaw;
      target.jabatan = `Wali Santri (${hubunganRaw})`;
    }
    target.anakIds = Array.from(new Set(validAnakIds));

    addAuditLog(store, {
      aksi: 'TAUTKAN_WALI_ANAK',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: target.nama,
      detail: `Tautan resmi anak diperbarui (${target.anakIds.length} santri terhubung).`,
      status: 'berhasil',
    });

    await persistOrThrow(store, ['users', 'auditLogs'], snapshotLink, 'Menautkan wali & santri');
    return { data: toAdminAccountView(store, target) } as T;
  }

  const statusAccountMatch = route.match(/^\/admin\/accounts\/([^/]+)\/status$/);
  if (method === 'PATCH' && statusAccountMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Perubahan status akun hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    const id = decodeURIComponent(statusAccountMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (userHasRole(target, 'superadmin') || target.kodeIdentitas.trim().toUpperCase() === 'SA-001') {
      throw new BackendHttpError('Akun induk Superadmin tidak dapat dinonaktifkan.', 403);
    }
    if (target.id === user.id) {
      throw new BackendHttpError('Anda tidak dapat menonaktifkan akun Anda sendiri.', 400);
    }
    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_STATUS_AKUN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail:
          'Penolakan RBAC: Akun non-Superadmin dilarang mengubah status aktif akun Dewan Pengasuh atau Pengurus.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menonaktifkan atau mengaktifkan akun Pengurus dan Dewan Pengasuh.',
        403
      );
    }

    const snapshotStatusAcc = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const isActive = Boolean(body.isActive);
    target.isActive = isActive;

    addAuditLog(store, {
      aksi: isActive ? 'AKTIFKAN_AKUN' : 'NONAKTIFKAN_AKUN',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
      detail: isActive
        ? `Status akun diaktifkan kembali oleh ${user.nama} (${user.kodeIdentitas}).`
        : `Akun dinonaktifkan oleh ${user.nama} (${user.kodeIdentitas}) dan seluruh sesi aktif dicabut.`,
      status: isActive ? 'berhasil' : 'peringatan',
    });

    await persistOrThrow(
      store,
      ['users', 'auditLogs'],
      snapshotStatusAcc,
      'Memperbarui status akun'
    );
    if (!isActive) {
      revokeAllUserSessions(target.id);
    }
    return { data: toAdminAccountView(store, target) } as T;
  }

  const adminPembantuMatch = route.match(/^\/admin\/accounts\/([^/]+)\/admin-pembantu$/);
  if (method === 'PATCH' && adminPembantuMatch) {
    requireRole(user, ['superadmin']);
    if (!isTrueSuperadminAccount(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_ADMIN_PEMBANTU',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: decodeURIComponent(adminPembantuMatch[1]),
        detail:
          'Penolakan RBAC: Hanya Superadmin (ID SA-001) yang berhak menunjuk atau mencabut Admin Pembantu.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menunjuk atau mencabut Admin Pembantu.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users'], true);
    }
    const id = decodeURIComponent(adminPembantuMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengurus tidak ditemukan.', 404);
    }
    if (userHasRole(target, 'superadmin') || target.kodeIdentitas.trim().toUpperCase() === 'SA-001') {
      throw new BackendHttpError('Akun induk Superadmin tidak dapat dijadikan Admin Pembantu.', 400);
    }
    if (!userHasRole(target, 'pengurus')) {
      throw new BackendHttpError(
        'Hanya akun Pengurus yang sudah terdaftar yang dapat ditunjuk sebagai Admin Pembantu.',
        400
      );
    }
    if (typeof body.isAdminPembantu !== 'boolean') {
      throw new BackendHttpError('Status isAdminPembantu (boolean) wajib disertakan.', 400);
    }

    const snapshotPembantu = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const nextStatus = body.isAdminPembantu;
    target.isAdminPembantu = nextStatus;
    if (nextStatus) {
      target.adminPembantuAssignedAt = getJakartaNowIso();
      target.adminPembantuAssignedBy = user.nama;
    } else {
      delete target.adminPembantuAssignedAt;
      delete target.adminPembantuAssignedBy;
    }

    addAuditLog(store, {
      aksi: nextStatus ? 'ANGKAT_ADMIN_PEMBANTU' : 'CABUT_ADMIN_PEMBANTU',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas})`,
      detail: nextStatus
        ? `Superadmin menunjuk pengurus ${target.nama} sebagai Admin Pembantu (wewenang kelola data Ustadz & Ustadzah).`
        : `Superadmin mencabut wewenang Admin Pembantu dari ${target.nama} dan memperbarui sesi aktif.`,
      status: nextStatus ? 'berhasil' : 'peringatan',
    });

    await persistOrThrow(
      store,
      ['users', 'auditLogs'],
      snapshotPembantu,
      nextStatus ? 'Menunjuk Admin Pembantu' : 'Mencabut Admin Pembantu'
    );
    if (!nextStatus) {
      revokeAllUserSessions(target.id);
    }
    return { data: toAdminAccountView(store, target) } as T;
  }

  if (method === 'GET' && route === '/admin/audit-logs') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    return { data: store.auditLogs } as T;
  }

  const accountIdMatch = route.match(/^\/admin\/accounts\/([^/]+)$/);
  if (method === 'PATCH' && accountIdMatch) {
    requireRole(user, ['superadmin']);
    if (!isTrueSuperadminAccount(user)) {
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mengedit detail akun pengguna.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users'], true);
    }
    const id = decodeURIComponent(accountIdMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (
      (userHasRole(target, 'superadmin') || target.kodeIdentitas.trim().toUpperCase() === 'SA-001') &&
      target.id !== user.id
    ) {
      throw new BackendHttpError('Akun induk Superadmin lain tidak dapat diubah.', 403);
    }

    const snapshotPatchAcc = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    if (typeof body.nama === 'string' && body.nama.trim()) {
      target.nama = cleanStr(body.nama, 120);
    }
    if (typeof body.kodeIdentitas === 'string' && body.kodeIdentitas.trim()) {
      const nextKode = cleanStr(body.kodeIdentitas, 30).toUpperCase();
      if (
        store.users.some(
          (u) => u.id !== target.id && u.kodeIdentitas.toLowerCase() === nextKode.toLowerCase()
        )
      ) {
        throw new BackendHttpError('ID Pengguna sudah digunakan oleh akun lain.', 409);
      }
      if (target.kodeIdentitas.trim().toUpperCase() !== 'SA-001') {
        target.kodeIdentitas = nextKode;
      }
    }
    if (typeof body.username === 'string' && body.username.trim()) {
      const nextUsername = cleanStr(body.username, 60).toLowerCase();
      if (
        store.users.some(
          (u) => u.id !== target.id && u.username.toLowerCase() === nextUsername
        )
      ) {
        throw new BackendHttpError('Username sudah digunakan oleh akun lain.', 409);
      }
      target.username = nextUsername;
    }
    if (typeof body.jabatan === 'string') {
      target.jabatan = cleanStr(body.jabatan, 100) || target.jabatan;
    }
    if (typeof body.unit === 'string') {
      target.unit = cleanStr(body.unit, 100) || target.unit;
    }
    const komplekRaw = cleanStr(body.komplek, 20);
    if (komplekRaw === 'Putra' || komplekRaw === 'Putri' || komplekRaw === 'Semua') {
      target.komplek = komplekRaw;
    }
    if (typeof body.isActive === 'boolean' && target.id !== user.id && !userHasRole(target, 'superadmin')) {
      target.isActive = body.isActive;
    }
    let passwordChanged = false;
    const rawNewPass = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';
    if (rawNewPass) {
      if (rawNewPass.length < 8 || rawNewPass.length > 72) {
        throw new BackendHttpError('Password baru minimal 8 karakter.', 400);
      }
      target.passwordHash = await hashPasswordBrowser(rawNewPass);
      target.isActivated = true;
      target.mustChangePassword = false;
      passwordChanged = true;
    }

    addAuditLog(store, {
      aksi: 'UBAH_AKUN_PENGGUNA',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
      detail: `Superadmin memperbarui detail akun ${target.role}${passwordChanged ? ' termasuk kata sandi baru' : ''}.`,
      status: 'berhasil',
    });

    await persistOrThrow(store, ['users', 'auditLogs'], snapshotPatchAcc, 'Memperbarui akun pengguna');
    if (target.isActive === false || passwordChanged) {
      revokeAllUserSessions(target.id);
    }
    return { data: toAdminAccountView(store, target) } as T;
  }

  const deleteAccountMatch = accountIdMatch;
  if (method === 'DELETE' && deleteAccountMatch) {
    requireRole(user, ['superadmin', 'pengurus', 'dewan_pengasuh']);
    const id = decodeURIComponent(deleteAccountMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (userHasRole(target, 'superadmin') || target.kodeIdentitas.trim().toUpperCase() === 'SA-001') {
      throw new BackendHttpError('Akun induk Superadmin tidak dapat dihapus.', 403);
    }
    if (target.id === user.id) {
      throw new BackendHttpError('Anda tidak dapat menghapus akun yang sedang digunakan.', 400);
    }
    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_HAPUS_AKUN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail:
          'Penolakan RBAC: Akun non-Superadmin dilarang menghapus akun Dewan Pengasuh atau Pengurus.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menghapus akun Pengurus atau Dewan Pengasuh.',
        403
      );
    }

    const snapshotDelAcc = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    store.users = store.users.filter((u) => u.id !== target.id);

    addAuditLog(store, {
      aksi: 'HAPUS_AKUN_PENGGUNA',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
      detail: `Akun pengguna dihapus oleh ${user.nama} (${user.kodeIdentitas}).`,
      status: 'peringatan',
    });

    await persistOrThrow(store, ['users', 'auditLogs'], snapshotDelAcc, 'Menghapus akun pengguna');
    revokeAllUserSessions(target.id);
    return { ok: true } as T;
  }

  if (method === 'POST' && route === '/admin/change-own-password') {
    const userRecord = store.users.find((u) => u.id === user.id);
    if (!userRecord) {
      throw new BackendHttpError('Akun tidak ditemukan.', 404);
    }
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';

    const effectiveHash = getEffectivePasscodeHash(store, userRecord);
    if (!effectiveHash || !(await verifyPasswordBrowser(currentPassword, effectiveHash))) {
      throw new BackendHttpError('Password saat ini tidak sesuai.', 401);
    }
    if (newPassword.length < 8 || newPassword.length > 72) {
      throw new BackendHttpError('Password baru minimal 8 karakter.', 400);
    }

    const prevHash = userRecord.passwordHash;
    const prevMustChange = userRecord.mustChangePassword;
    const prevClaimed = store.claimedPasscodeHash;

    userRecord.passwordHash = await hashPasswordBrowser(newPassword);
    userRecord.mustChangePassword = false;
    if (userRecord.role === 'superadmin' || userRecord.kodeIdentitas === 'SA-001') {
      store.claimedPasscodeHash = userRecord.passwordHash;
    }

    addAuditLog(store, {
      aksi: 'UBAH_PASSWORD_PRIBADI',
      kategori: 'Autentikasi',
      aktorId: userRecord.id,
      aktorNama: userRecord.nama,
      aktorRole: userRecord.role,
      target: userRecord.kodeIdentitas,
      detail: 'Pengguna memperbarui kata sandi pribadinya.',
      status: 'berhasil',
    });

    const syncRes = await persistChanges(store, ['users', 'system_meta', 'auditLogs']);
    if (isSupabaseConfigured() && !syncRes.ok) {
      userRecord.passwordHash = prevHash;
      userRecord.mustChangePassword = prevMustChange;
      store.claimedPasscodeHash = prevClaimed;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal menyinkronkan kata sandi baru ke database Supabase: ${syncRes.error || 'Upsert ditolak.'}`,
        502
      );
    }
    return { ok: true } as T;
  }

  // -------------------------------------------------------------------------
  // MASTER SDM PESANTREN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/admin/sdm') {
    requireRole(user, ['superadmin', 'dewan_pengasuh', 'pengurus']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users'], false);
    }
    const list = getEnrichedStaffList(store);
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/admin/sdm') {
    requireRole(user, ['superadmin', 'pengurus']);
    const isSuperadmin = isTrueSuperadminAccount(user);
    const isPembantu = !isSuperadmin && isAdminPembantuActor(user);
    if (!isSuperadmin && !isPembantu) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_TAMBAH_SDM',
        kategori: 'Administrasi',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: cleanStr(body.nama, 120) || '-',
        detail:
          'Penolakan RBAC: Hanya Superadmin atau Admin Pembantu yang berwenang menambah data SDM.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin atau Admin Pembantu yang ditunjuk yang berhak menambahkan data SDM.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users', 'daerahAsrama'], true);
    }
    const nama = cleanStr(body.nama, 120);
    const nipRaw = cleanStr(body.nip, 40).toUpperCase();
    const ranahList = extractValidStaffRanahList(body.ranahList ?? body.roles ?? body.ranah ?? body.role);
    const jabatan = cleanStr(body.jabatan, 100);
    const bidang = cleanStr(body.bidang, 100);
    const bidangPengurus = cleanStr(body.bidangPengurus, 100);
    const pengurusTasks = ranahList.includes('pengurus')
      ? extractValidPengurusTasks(body.pengurusTasks)
      : [];
    const kelasDiampu = cleanStr(body.kelasDiampu, 140);
    const komplekRaw = cleanStr(body.komplek, 60);
    const komplekBinaanRaw = cleanStr(body.komplekBinaan, 100);
    const jkRaw = cleanStr(body.jenisKelamin, 20);

    if (isPembantu) {
      if (ranahList.includes('dewan_pengasuh')) {
        addAuditLog(store, {
          aksi: 'AKSES_DITOLAK_TAMBAH_SDM',
          kategori: 'Administrasi',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${nama || '-'} (${ranahList.join(', ')})`,
          detail:
            'Penolakan RBAC: Admin Pembantu tidak berwenang menambahkan Dewan Pengasuh (hanya Pengurus Putri & Asatidz Putri).',
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']).catch(() => undefined);
        throw new BackendHttpError(
          'Akses ditolak: Admin Pembantu tidak berwenang menambahkan ranah Dewan Pengasuh.',
          403
        );
      }

      const putriDaerahList = store.daerahAsrama.filter((d) => d.komplek === 'Putri');
      const matchedPutriDaerah = komplekBinaanRaw
        ? putriDaerahList.find(
            (d) =>
              d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
              d.id === komplekBinaanRaw
          )
        : undefined;
      const matchedNonPutriDaerah = komplekBinaanRaw
        ? store.daerahAsrama.find(
            (d) =>
              d.komplek !== 'Putri' &&
              (d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                d.id === komplekBinaanRaw)
          )
        : undefined;

      const isPutriKomplekInput =
        !komplekRaw ||
        komplekRaw.toLowerCase() === 'putri' ||
        putriDaerahList.some(
          (d) => d.namaDaerah.toLowerCase() === komplekRaw.toLowerCase() || d.id === komplekRaw
        );
      const isPutriGenderInput = !jkRaw || jkRaw.toLowerCase() === 'putri';
      const isInvalidKomplekBinaan =
        Boolean(komplekBinaanRaw) &&
        komplekBinaanRaw.toLowerCase() !== 'putri' &&
        (Boolean(matchedNonPutriDaerah) ||
          komplekBinaanRaw.toLowerCase().includes('putra') ||
          (putriDaerahList.length > 0 && !matchedPutriDaerah));

      if (!isPutriKomplekInput || !isPutriGenderInput || isInvalidKomplekBinaan) {
        addAuditLog(store, {
          aksi: 'AKSES_DITOLAK_TAMBAH_SDM',
          kategori: 'Administrasi',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${nama || '-'} (${komplekBinaanRaw || komplekRaw || jkRaw || 'Putra'})`,
          detail:
            'Penolakan RBAC: Admin Pembantu hanya berwenang menambahkan SDM Putri (dilarang menambahkan Pengurus Putra maupun Ustadz Putra).',
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']).catch(() => undefined);
        throw new BackendHttpError(
          'Akses ditolak: Admin Pembantu hanya berwenang menambahkan SDM Putri (Pengurus Putri & Ustadzah). Penambahan SDM Putra dilarang.',
          403
        );
      }
    }

    const komplek: StaffRecord['komplek'] = isPembantu
      ? 'Putri'
      : komplekRaw === 'Putra' || komplekRaw === 'Putri'
      ? komplekRaw
      : 'Semua';
    const jenisKelamin: StaffRecord['jenisKelamin'] = isPembantu
      ? 'Putri'
      : jkRaw === 'Putra' || jkRaw === 'Putri'
      ? jkRaw
      : komplek === 'Putri'
      ? 'Putri'
      : komplek === 'Putra'
      ? 'Putra'
      : undefined;
    const komplekBinaan: string | undefined = isPembantu
      ? (() => {
          if (!komplekBinaanRaw || komplekBinaanRaw.toLowerCase() === 'putri') {
            return undefined;
          }
          const matched = store.daerahAsrama.find(
            (d) =>
              d.komplek === 'Putri' &&
              (d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                d.id === komplekBinaanRaw)
          );
          return matched ? matched.namaDaerah : komplekBinaanRaw;
        })()
      : komplekBinaanRaw &&
        komplekBinaanRaw.toLowerCase() !== 'semua' &&
        komplekBinaanRaw.toLowerCase() !== 'putri' &&
        komplekBinaanRaw.toLowerCase() !== 'putra'
      ? komplekBinaanRaw
      : undefined;

    if (!nama || ranahList.length === 0) {
      throw new BackendHttpError('Nama lengkap dan minimal 1 ranah SDM wajib diisi.', 400);
    }

    const primaryRanah = ranahList[0];
    const prefix =
      primaryRanah === 'dewan_pengasuh' ? 'DP' : primaryRanah === 'asatidz' ? 'AS' : 'PG';
    const nip = nipRaw || `${prefix}-${String(store.staff.length + 101).padStart(3, '0')}`;

    if (store.staff.some((s) => s.nip.toLowerCase() === nip.toLowerCase())) {
      throw new BackendHttpError(
        `Kode / NIP ${nip} sudah terdaftar di Master SDM Pesantren.`,
        409
      );
    }

    const kategori: StaffRecord['kategori'] =
      primaryRanah === 'dewan_pengasuh'
        ? 'pengasuh'
        : primaryRanah === 'asatidz'
        ? 'asatidz'
        : 'pengurus';

    const prevStaffSnapshot = store.staff.map((s) => ({ ...s }));
    const prevAuditSnapshot = [...store.auditLogs];

    const created: StaffRecord = {
      id: genId('stf'),
      nip,
      nama,
      kategori,
      ranah: primaryRanah,
      ranahList,
      jabatan:
        jabatan ||
        (primaryRanah === 'dewan_pengasuh'
          ? 'Anggota Dewan Pengasuh'
          : primaryRanah === 'asatidz'
          ? komplek === 'Putri'
            ? 'Ustadzah / Pengajar Putri'
            : komplek === 'Putra'
            ? 'Ustadz / Pengajar Putra'
            : 'Asatidz / Pengajar'
          : komplek === 'Putri'
          ? 'Pengurus Putri'
          : 'Pengurus Pesantren'),
      bidang:
        bidang ||
        bidangPengurus ||
        (primaryRanah === 'dewan_pengasuh'
          ? 'Pimpinan & Pengawasan'
          : primaryRanah === 'asatidz'
          ? 'Pendidikan & Tahfidz'
          : 'Kesekretariatan & Operasional'),
      bidangPengurus: ranahList.includes('pengurus') ? bidangPengurus || undefined : undefined,
      ...(pengurusTasks.length > 0 ? { pengurusTasks } : {}),
      statusKehadiran: 'hadir',
      kelasDiampu: ranahList.includes('asatidz') ? kelasDiampu || undefined : undefined,
      komplek,
      ...(komplekBinaan ? { komplekBinaan } : {}),
      ...(jenisKelamin ? { jenisKelamin } : {}),
      linkedUserId: null,
      isActivated: false,
      username: null,
    };

    store.staff.unshift(created);
    const actorLabel = isPembantu ? `Admin Pembantu (${user.nama})` : 'Superadmin';
    addAuditLog(store, {
      aksi: 'TAMBAH_MASTER_SDM',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.nama} (${created.nip} · ${ranahList.join(', ')})`,
      detail: `${actorLabel} mendaftarkan data induk SDM baru pada ranah ${ranahList.join(', ')} (${
        komplekBinaan ? `${komplek} · ${komplekBinaan}` : komplek
      }).`,
      status: 'berhasil',
    });

    const syncRes = await persistChanges(store, ['staff', 'auditLogs']);
    if (isSupabaseConfigured() && !syncRes.ok) {
      store.staff = prevStaffSnapshot;
      store.auditLogs = prevAuditSnapshot;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal menyimpan SDM "${created.nama}" ke database Supabase${
          syncRes.error ? ` (${syncRes.error})` : ''
        }. Silakan periksa koneksi atau izin tabel Supabase.`,
        502
      );
    }
    const enriched = getEnrichedStaffList(store).find((s) => s.id === created.id) ?? created;
    return { data: enriched } as T;
  }

  const sdmIdMatch = route.match(/^\/admin\/sdm\/([^/]+)$/);
  if (method === 'PATCH' && sdmIdMatch) {
    requireRole(user, ['superadmin', 'pengurus']);
    const isSuperadmin = isTrueSuperadminAccount(user);
    const isPembantu = !isSuperadmin && isAdminPembantuActor(user);
    if (!isSuperadmin && !isPembantu) {
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin atau Admin Pembantu yang ditunjuk yang berhak mengubah data SDM.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users', 'daerahAsrama'], true);
    }
    const id = decodeURIComponent(sdmIdMatch[1]);
    const target = store.staff.find((s) => s.id === id);
    if (!target) {
      throw new BackendHttpError('Data SDM tidak ditemukan.', 404);
    }
    const targetRanahList = getStaffRanahList(target);
    const targetIsPutri =
      resolveStaffGolongan(target) === 'Putri' ||
      target.komplek === 'Putri' ||
      target.jenisKelamin === 'Putri';
    if (isPembantu && (targetRanahList.includes('dewan_pengasuh') || !targetIsPutri)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_UBAH_SDM',
        kategori: 'Administrasi',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.nip})`,
        detail:
          'Penolakan RBAC: Admin Pembantu hanya berwenang mengelola data SDM Putri (Pengurus Putri & Ustadzah) dan tidak dapat mengakses data Putra maupun Dewan Pengasuh.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Admin Pembantu hanya berwenang mengelola data SDM Putri (Pengurus Putri & Ustadzah).',
        403
      );
    }

    const komplekRaw = cleanStr(body.komplek, 60);
    const komplekBinaanRaw = cleanStr(body.komplekBinaan, 100);
    const jkRaw = cleanStr(body.jenisKelamin, 20);

    if (isPembantu) {
      const targetIsOwnAccount =
        target.linkedUserId === user.id ||
        target.nip.trim().toLowerCase() === user.kodeIdentitas.trim().toLowerCase();

      if (
        body.ranahList !== undefined ||
        body.roles !== undefined ||
        body.ranah !== undefined ||
        body.role !== undefined
      ) {
        const checkRanahList = extractValidStaffRanahList(
          body.ranahList ?? body.roles ?? body.ranah ?? body.role
        );
        if (checkRanahList.includes('dewan_pengasuh')) {
          addAuditLog(store, {
            aksi: 'AKSES_DITOLAK_UBAH_SDM',
            kategori: 'Administrasi',
            aktorId: user.id,
            aktorNama: `${user.nama} (${user.kodeIdentitas})`,
            aktorRole: user.role,
            target: `${target.nama} (${target.nip})`,
            detail:
              'Penolakan RBAC: Admin Pembantu tidak berwenang mengubah ranah SDM menjadi Dewan Pengasuh.',
            status: 'ditolak',
          });
          await persistChanges(store, ['auditLogs']).catch(() => undefined);
          throw new BackendHttpError(
            'Akses ditolak: Admin Pembantu tidak berwenang mengubah ranah menjadi Dewan Pengasuh.',
            403
          );
        }
        if (
          targetIsOwnAccount &&
          (checkRanahList.length !== targetRanahList.length ||
            checkRanahList.some((r, idx) => r !== targetRanahList[idx]))
        ) {
          addAuditLog(store, {
            aksi: 'AKSES_DITOLAK_UBAH_SDM',
            kategori: 'Administrasi',
            aktorId: user.id,
            aktorNama: `${user.nama} (${user.kodeIdentitas})`,
            aktorRole: user.role,
            target: `${target.nama} (${target.nip})`,
            detail:
              'Penolakan RBAC: Admin Pembantu tidak berwenang mengubah ranah portal akunnya sendiri.',
            status: 'ditolak',
          });
          await persistChanges(store, ['auditLogs']).catch(() => undefined);
          throw new BackendHttpError(
            'Akses ditolak: Admin Pembantu tidak dapat mengubah ranah portal akunnya sendiri.',
            403
          );
        }
      }

      if (targetIsOwnAccount && body.pengurusTasks !== undefined) {
        const existingTasks = extractValidPengurusTasks(target.pengurusTasks);
        const requestedTasks = extractValidPengurusTasks(body.pengurusTasks);
        if (
          requestedTasks.length !== existingTasks.length ||
          requestedTasks.some((t, idx) => t !== existingTasks[idx])
        ) {
          addAuditLog(store, {
            aksi: 'AKSES_DITOLAK_UBAH_SDM',
            kategori: 'Administrasi',
            aktorId: user.id,
            aktorNama: `${user.nama} (${user.kodeIdentitas})`,
            aktorRole: user.role,
            target: `${target.nama} (${target.nip})`,
            detail:
              'Penolakan RBAC: Admin Pembantu tidak berwenang mengubah wewenang tugas Pengurus pada akunnya sendiri.',
            status: 'ditolak',
          });
          await persistChanges(store, ['auditLogs']).catch(() => undefined);
          throw new BackendHttpError(
            'Akses ditolak: Admin Pembantu tidak dapat mengubah wewenang tugas pada akunnya sendiri.',
            403
          );
        }
      }

      const putriDaerahList = store.daerahAsrama.filter((d) => d.komplek === 'Putri');
      const matchedPutriDaerah = komplekBinaanRaw
        ? putriDaerahList.find(
            (d) =>
              d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
              d.id === komplekBinaanRaw
          )
        : undefined;
      const matchedNonPutriDaerah = komplekBinaanRaw
        ? store.daerahAsrama.find(
            (d) =>
              d.komplek !== 'Putri' &&
              (d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                d.id === komplekBinaanRaw)
          )
        : undefined;
      const isPutriKomplekInput =
        !komplekRaw ||
        komplekRaw.toLowerCase() === 'putri' ||
        putriDaerahList.some(
          (d) => d.namaDaerah.toLowerCase() === komplekRaw.toLowerCase() || d.id === komplekRaw
        );
      const isPutriGenderInput = !jkRaw || jkRaw.toLowerCase() === 'putri';
      const isInvalidKomplekBinaan =
        Boolean(komplekBinaanRaw) &&
        komplekBinaanRaw.toLowerCase() !== 'putri' &&
        (Boolean(matchedNonPutriDaerah) ||
          komplekBinaanRaw.toLowerCase().includes('putra') ||
          (putriDaerahList.length > 0 && !matchedPutriDaerah));

      if (!isPutriKomplekInput || !isPutriGenderInput || isInvalidKomplekBinaan) {
        addAuditLog(store, {
          aksi: 'AKSES_DITOLAK_UBAH_SDM',
          kategori: 'Administrasi',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${target.nama} (${komplekBinaanRaw || komplekRaw || jkRaw || 'Putra'})`,
          detail:
            'Penolakan RBAC: Admin Pembantu dilarang mengubah golongan atau komplek SDM menjadi Putra / non-Putri.',
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']).catch(() => undefined);
        throw new BackendHttpError(
          'Akses ditolak: Admin Pembantu hanya berwenang mengelola SDM Putri (Komplek Putra dilarang).',
          403
        );
      }
    }

    const prevStaffSnapshot = store.staff.map((s) => ({ ...s }));
    const prevUsersSnapshot = store.users.map((u) => ({ ...u }));
    const prevAuditSnapshot = [...store.auditLogs];

    if (typeof body.nama === 'string' && body.nama.trim()) {
      target.nama = cleanStr(body.nama, 120);
    }
    if (typeof body.nip === 'string' && body.nip.trim()) {
      const nextNip = cleanStr(body.nip, 40).toUpperCase();
      if (
        store.staff.some((s) => s.id !== target.id && s.nip.toLowerCase() === nextNip.toLowerCase())
      ) {
        throw new BackendHttpError(`Kode / NIP ${nextNip} sudah digunakan SDM lain.`, 409);
      }
      target.nip = nextNip;
    }
    if (
      body.ranahList !== undefined ||
      body.roles !== undefined ||
      body.ranah !== undefined ||
      body.role !== undefined
    ) {
      const nextRanahList = extractValidStaffRanahList(
        body.ranahList ?? body.roles ?? body.ranah ?? body.role
      );
      if (nextRanahList.length === 0) {
        throw new BackendHttpError('Minimal 1 ranah portal wajib dipilih.', 400);
      }
      if (isPembantu && nextRanahList.includes('dewan_pengasuh')) {
        throw new BackendHttpError(
          'Akses ditolak: Admin Pembantu tidak berwenang mengubah ranah menjadi Dewan Pengasuh.',
          403
        );
      }
      target.ranahList = nextRanahList;
      target.ranah = nextRanahList[0];
      const legacyTarget = target as StaffRecord & { roles?: StaffRanah[]; role?: StaffRanah };
      if (legacyTarget.roles !== undefined) legacyTarget.roles = nextRanahList;
      if (legacyTarget.role !== undefined) legacyTarget.role = nextRanahList[0];
      target.kategori =
        nextRanahList[0] === 'dewan_pengasuh'
          ? 'pengasuh'
          : nextRanahList[0] === 'asatidz'
          ? 'asatidz'
          : 'pengurus';
      if (!nextRanahList.includes('pengurus')) {
        target.bidangPengurus = undefined;
        target.pengurusTasks = undefined;
      }
      if (!nextRanahList.includes('asatidz')) {
        target.kelasDiampu = undefined;
      }
    }
    if (typeof body.jabatan === 'string' && body.jabatan.trim()) {
      target.jabatan = cleanStr(body.jabatan, 100);
    }
    if (typeof body.bidang === 'string' && body.bidang.trim()) {
      target.bidang = cleanStr(body.bidang, 100);
    }
    if (typeof body.bidangPengurus === 'string') {
      target.bidangPengurus = getStaffRanahList(target).includes('pengurus')
        ? cleanStr(body.bidangPengurus, 100) || undefined
        : undefined;
    }
    if (body.pengurusTasks !== undefined) {
      const nextTasks = getStaffRanahList(target).includes('pengurus')
        ? extractValidPengurusTasks(body.pengurusTasks)
        : [];
      target.pengurusTasks = nextTasks.length > 0 ? nextTasks : undefined;
    }
    if (typeof body.kelasDiampu === 'string') {
      target.kelasDiampu = getStaffRanahList(target).includes('asatidz')
        ? cleanStr(body.kelasDiampu, 140) || undefined
        : undefined;
    }
    const statusHad = cleanStr(body.statusKehadiran, 20);
    if (statusHad === 'hadir' || statusHad === 'tugas_luar' || statusHad === 'izin') {
      target.statusKehadiran = statusHad;
    }
    if (isPembantu) {
      target.komplek = 'Putri';
      target.jenisKelamin = 'Putri';
      if (body.komplekBinaan !== undefined) {
        if (!komplekBinaanRaw || komplekBinaanRaw.toLowerCase() === 'putri') {
          target.komplekBinaan = undefined;
        } else {
          const matched = store.daerahAsrama.find(
            (d) =>
              d.komplek === 'Putri' &&
              (d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                d.id === komplekBinaanRaw)
          );
          target.komplekBinaan = matched ? matched.namaDaerah : komplekBinaanRaw;
        }
      }
    } else {
      if (komplekRaw === 'Putra' || komplekRaw === 'Putri' || komplekRaw === 'Semua') {
        target.komplek = komplekRaw;
      }
      if (jkRaw === 'Putra' || jkRaw === 'Putri') {
        target.jenisKelamin = jkRaw;
      } else if (komplekRaw === 'Putri') {
        target.jenisKelamin = 'Putri';
      } else if (komplekRaw === 'Putra') {
        target.jenisKelamin = 'Putra';
      }
      if (body.komplekBinaan !== undefined) {
        target.komplekBinaan =
          komplekBinaanRaw &&
          komplekBinaanRaw.toLowerCase() !== 'semua' &&
          komplekBinaanRaw.toLowerCase() !== 'putri' &&
          komplekBinaanRaw.toLowerCase() !== 'putra'
            ? komplekBinaanRaw
            : undefined;
      }
    }

    const dirty = ['staff', 'auditLogs'];
    const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
    const linked =
      (target.linkedUserId ? store.users.find((u) => u.id === target.linkedUserId) : undefined) ??
      store.users.find(
        (u) =>
          getUserRoles(u).some(
            (r) => r === 'dewan_pengasuh' || r === 'pengurus' || r === 'asatidz'
          ) && normalizeId(u.kodeIdentitas) === normalizeId(target.nip)
      );
    if (linked) {
      if (
        !isPembantu ||
        (!userHasRole(linked, 'superadmin') && !userHasRole(linked, 'dewan_pengasuh'))
      ) {
        const finalRanahList = getStaffRanahList(target);
        linked.nama = target.nama;
        linked.kodeIdentitas = target.nip;
        linked.jabatan = target.jabatan;
        linked.role = finalRanahList[0];
        linked.roles = finalRanahList;
        linked.bidangPengurus = finalRanahList.includes('pengurus')
          ? target.bidangPengurus
          : undefined;
        linked.pengurusTasks =
          finalRanahList.includes('pengurus') && target.pengurusTasks?.length
            ? extractValidPengurusTasks(target.pengurusTasks)
            : undefined;
        if (target.komplek) linked.komplek = target.komplek;
        target.linkedUserId = linked.id;
        dirty.push('users');
      }
    }

    addAuditLog(store, {
      aksi: 'UBAH_MASTER_SDM',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (${target.nip})`,
      detail: `${
        isPembantu ? `Admin Pembantu (${user.nama})` : 'Superadmin'
      } memperbarui data Master SDM Pesantren (ranah: ${getStaffRanahList(target).join(', ')} · komplek: ${
        target.komplekBinaan ? `${target.komplek || 'Putri'} · ${target.komplekBinaan}` : target.komplek || 'Semua'
      }).`,
      status: 'berhasil',
    });

    const syncRes = await persistChanges(store, dirty);
    if (isSupabaseConfigured() && !syncRes.ok) {
      store.staff = prevStaffSnapshot;
      store.users = prevUsersSnapshot;
      store.auditLogs = prevAuditSnapshot;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal memperbarui data SDM di database Supabase${
          syncRes.error ? ` (${syncRes.error})` : ''
        }. Silakan coba lagi.`,
        502
      );
    }
    const enriched = getEnrichedStaffList(store).find((s) => s.id === target.id) ?? target;
    return { data: enriched } as T;
  }

  if (method === 'DELETE' && sdmIdMatch) {
    requireRole(user, ['superadmin', 'pengurus']);
    const isSuperadmin = isTrueSuperadminAccount(user);
    const isPembantu = !isSuperadmin && isAdminPembantuActor(user);
    if (!isSuperadmin && !isPembantu) {
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin atau Admin Pembantu yang ditunjuk yang berhak menghapus data SDM.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users'], true);
    }
    const id = decodeURIComponent(sdmIdMatch[1]);
    const idx = store.staff.findIndex((s) => s.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data SDM tidak ditemukan.', 404);
    }
    const targetItem = store.staff[idx];
    const targetRanahList = getStaffRanahList(targetItem);
    const targetIsPutri =
      resolveStaffGolongan(targetItem) === 'Putri' ||
      targetItem.komplek === 'Putri' ||
      targetItem.jenisKelamin === 'Putri';
    const targetIsOwnAccount =
      targetItem.linkedUserId === user.id ||
      targetItem.nip.trim().toLowerCase() === user.kodeIdentitas.trim().toLowerCase();
    if (
      isPembantu &&
      (targetRanahList.includes('dewan_pengasuh') || !targetIsPutri || targetIsOwnAccount)
    ) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_HAPUS_SDM',
        kategori: 'Administrasi',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${targetItem.nama} (${targetItem.nip})`,
        detail: targetIsOwnAccount
          ? 'Penolakan RBAC: Admin Pembantu tidak dapat menghapus data SDM miliknya sendiri.'
          : 'Penolakan RBAC: Admin Pembantu hanya berwenang menghapus data SDM Putri (Pengurus Putri & Ustadzah) dan dilarang menghapus data Putra atau Dewan Pengasuh.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        targetIsOwnAccount
          ? 'Akses ditolak: Anda tidak dapat menghapus data SDM akun aktif Anda sendiri.'
          : 'Akses ditolak: Admin Pembantu hanya berwenang menghapus data SDM Putri (Pengurus Putri & Ustadzah).',
        403
      );
    }
    const prevStaffSnapshot = store.staff.map((s) => ({ ...s }));
    const prevAuditSnapshot = [...store.auditLogs];
    const [removed] = store.staff.splice(idx, 1);
    addAuditLog(store, {
      aksi: 'HAPUS_MASTER_SDM',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.nama} (${removed.nip})`,
      detail: `${
        isPembantu ? `Admin Pembantu (${user.nama})` : 'Superadmin'
      } menghapus entri dari Master SDM Pesantren.`,
      status: 'peringatan',
    });
    const syncRes = await persistChanges(store, ['staff', 'auditLogs']);
    if (isSupabaseConfigured() && !syncRes.ok) {
      store.staff = prevStaffSnapshot;
      store.auditLogs = prevAuditSnapshot;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal menghapus data SDM di database Supabase${
          syncRes.error ? ` (${syncRes.error})` : ''
        }. Silakan coba lagi.`,
        502
      );
    }
    return { deleted: removed } as T;
  }

  throw new BackendHttpError(`Layanan tidak ditemukan: ${method} ${route}`, 404);
}
