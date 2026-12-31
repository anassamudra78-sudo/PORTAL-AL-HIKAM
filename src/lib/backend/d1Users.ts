/**
 * Adapter Cloudflare D1 khusus tabel `users` penuh (`alhikam-portal-db`).
 *
 * Tahap 2 Cutover:
 * - Seluruh operasi baca/tulis/lookup/hapus akun diarahkan ke tabel D1 `users`
 *   melalui Worker `alhikam-d1-proxy` (`/api/users`) atau binding native D1 (`env.DB`).
 * - TIDAK ada fallback ke Supabase (402) dan TIDAK membaca/menulis blob JSON
 *   `portal_collections.users` sebagai sumber autentikasi.
 * - `nis` dan `kode_akun` selalu dipertahankan sebagai string (menjaga leading zero seperti '0104').
 * - `system_meta` (`claimedPasscodeHash`) tidak pernah diubah atau dihapus oleh modul ini.
 * - Tidak pernah mencetak `password_hash`, `activation_code`, atau `resetCodeHash`.
 */

import {
  getD1ProxyBaseUrl,
  getD1ProxyKey,
  isD1ProxyConfigured,
} from '../../services/d1Client';
import type {
  KomplekSantri,
  PengurusTask,
  UserRole,
} from '../../shared/types';
import type {
  PasswordResetRequestRecord,
  PortalStoreState,
  StoredUserRecord,
} from '../defaultSeedData';
import {
  mapStoredUserToD1Row,
  SQL_UPSERT_USER_FULL,
  toUsersUpsertBindValues,
  type UsersFullD1Row,
} from './usersMigration';

export interface D1UsersPreparedStatementLike {
  bind(...values: unknown[]): D1UsersPreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; success?: boolean }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface D1UsersDatabaseLike {
  prepare(query: string): D1UsersPreparedStatementLike;
}

export interface D1UsersListResult {
  ok: boolean;
  available: boolean;
  users: StoredUserRecord[];
  fromCache: boolean;
  status?: number;
  error?: string;
}

export interface D1UserWriteResult {
  ok: boolean;
  available: boolean;
  user?: StoredUserRecord;
  status?: number;
  error?: string;
}

export interface D1UsersHealthResult {
  ok: boolean;
  available: boolean;
  hasUsers: boolean;
  status?: number;
  error?: string;
}

export interface D1UsersQuery {
  id?: string;
  username?: string;
  kode_akun?: string;
  nis?: string;
  santri_id?: string;
  role?: string;
  q?: string;
}

const D1_USERS_TIMEOUT_MS = 10_000;
const D1_USERS_PAGE_LIMIT = 200;
const D1_USERS_MAX_PAGES = 20;
const D1_USERS_CACHE_TTL_MS = 60_000;
const LEGACY_ADMIN_PUTRI_ROLE = 'admin_putri';

const SQL_SELECT_ALL_USERS = 'SELECT * FROM users';
const SQL_SELECT_USER_BY_ID = 'SELECT * FROM users WHERE id = ? LIMIT 1';
const SQL_DELETE_USER_BY_ID = 'DELETE FROM users WHERE id = ?';

let injectedUsersD1Binding: D1UsersDatabaseLike | null = null;
let cachedUsersList: { ts: number; users: StoredUserRecord[] } | null = null;
let inFlightListUsersPromise: Promise<D1UsersListResult> | null = null;

export function setD1UsersDatabaseBinding(db: D1UsersDatabaseLike | null): void {
  injectedUsersD1Binding = db;
}

function resolveNativeD1Binding(): D1UsersDatabaseLike | null {
  if (injectedUsersD1Binding && typeof injectedUsersD1Binding.prepare === 'function') {
    return injectedUsersD1Binding;
  }
  const g = globalThis as { __ALHIKAM_D1__?: unknown; DB?: unknown };
  for (const candidate of [g.__ALHIKAM_D1__, g.DB]) {
    if (
      candidate &&
      typeof candidate === 'object' &&
      typeof (candidate as D1UsersDatabaseLike).prepare === 'function'
    ) {
      return candidate as D1UsersDatabaseLike;
    }
  }
  return null;
}

function isSuccessStatus(status: number): boolean {
  return status === 200 || status === 201 || status === 204;
}

function buildD1UsersUrl(endpoint: string): string {
  const base = getD1ProxyBaseUrl().replace(/\/+$/, '');
  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  return `${base}${normalizedPath}`;
}

function formatD1UsersFetchError(
  method: string,
  url: string,
  err: unknown,
  hasProxyKey: boolean
): string {
  const errName =
    err && typeof err === 'object' && 'name' in err && typeof (err as { name?: unknown }).name === 'string'
      ? (err as { name: string }).name
      : 'Error';
  const rawMsg =
    err instanceof Error && err.message
      ? err.message
      : String(err || 'Koneksi gagal');
  const isAbort = errName === 'AbortError' || /abort|timeout|timed out/i.test(rawMsg);
  const isMixedContent =
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:' &&
    /^http:\/\//i.test(url);
  const keyState = hasProxyKey ? 'terisi' : 'kosong';
  if (isAbort) {
    return `${method} ${url} — Timeout (>${Math.round(D1_USERS_TIMEOUT_MS / 1000)} detik) saat menghubungi Worker D1 (x-proxy-key=${keyState}).`;
  }
  if (isMixedContent) {
    return `${method} ${url} — ${rawMsg} (diblokir mixed-content HTTP di halaman HTTPS; wajib HTTPS; x-proxy-key=${keyState}).`;
  }
  if (/failed to fetch|networkerror|load failed/i.test(rawMsg)) {
    return `${method} ${url} — ${rawMsg} (kemungkinan preflight CORS/header ditolak Worker, offline/DNS, atau diblokir browser/ekstensi; x-proxy-key=${keyState}).`;
  }
  return `${method} ${url} — ${errName}: ${rawMsg} (x-proxy-key=${keyState}).`;
}

function buildHeaders(hasJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {};
  const proxyKey = getD1ProxyKey();
  if (proxyKey) {
    headers['x-proxy-key'] = proxyKey;
  }
  if (hasJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  if (typeof window === 'undefined' && typeof process !== 'undefined' && process.env?.D1_WORKER_TOKEN) {
    headers.Authorization = `Bearer ${process.env.D1_WORKER_TOKEN.trim()}`;
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = D1_USERS_TIMEOUT_MS,
  options?: { disableAbortSignal?: boolean; caller?: string }
): Promise<Response> {
  const caller = options?.caller ?? 'd1Users';
  const method = (init.method ?? 'GET').toUpperCase();
  if (options?.disableAbortSignal) {
    console.info('[D1 USERS FETCH] signal dinonaktifkan sementara untuk diagnostik', {
      method,
      url,
      caller,
    });
    return await fetch(url, init);
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const originStack = new Error(`d1Users.fetchWithTimeout origin (${caller})`).stack;
  const timer = controller
    ? setTimeout(() => {
        console.warn('[D1 USERS ABORT]', {
          method,
          url,
          timeoutMs,
          caller,
          originStack,
          abortStack: new Error('d1Users.controller.abort').stack,
        });
        controller.abort();
      }, timeoutMs)
    : null;
  try {
    return await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function isD1UsersAvailable(): boolean {
  return Boolean(resolveNativeD1Binding() || isD1ProxyConfigured());
}

export function invalidateD1UsersCache(): void {
  cachedUsersList = null;
}

function asStringKeepLeadingZeros(raw: unknown): string {
  if (typeof raw === 'string') return raw.replace(/\0/g, '').trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw).trim();
  return '';
}

function asBool(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === '1' || lower === 'true' || lower === 'ya' || lower === 'yes') return true;
    if (lower === '0' || lower === 'false' || lower === 'tidak' || lower === 'no') return false;
  }
  return fallback;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return fallback;
  }
}

function normalizeStringList(raw: unknown): string[] {
  const arr = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const s = asStringKeepLeadingZeros(item);
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

function normalizeRoleValue(raw: string): { role: UserRole; migratedAdminPutri: boolean } {
  const lower = raw.trim().toLowerCase();
  if (lower === LEGACY_ADMIN_PUTRI_ROLE) {
    return { role: 'pengurus', migratedAdminPutri: true };
  }
  const allowed: UserRole[] = [
    'superadmin',
    'dewan_pengasuh',
    'pengurus',
    'asatidz',
    'santri',
    'wali_santri',
  ];
  return {
    role: allowed.includes(lower as UserRole) ? (lower as UserRole) : 'santri',
    migratedAdminPutri: false,
  };
}

/**
 * Konversi 1 baris tabel D1 `users` menjadi `StoredUserRecord` secara lossless.
 * Selalu menjaga leading zero `nis` dan `kode_akun` sebagai string.
 */
export function fromD1UserRow(raw: unknown): StoredUserRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = asStringKeepLeadingZeros(r.id);
  if (!id) return null;

  const metaObj = parseJsonSafe<Record<string, unknown>>(r.meta_json ?? r.meta, {});
  const safeMeta = metaObj && typeof metaObj === 'object' && !Array.isArray(metaObj) ? metaObj : {};

  const primaryParsed = normalizeRoleValue(asStringKeepLeadingZeros(r.role) || 'santri');
  let migratedAdminPutri = primaryParsed.migratedAdminPutri;

  const rawRoles = Array.isArray(r.roles)
    ? r.roles
    : parseJsonSafe<unknown[]>(r.roles_json, []);
  const normalizedRoles: UserRole[] = [];
  const seenRoles = new Set<UserRole>();
  const addRole = (val: unknown) => {
    if (typeof val !== 'string' || !val.trim()) return;
    const p = normalizeRoleValue(val);
    if (p.migratedAdminPutri) migratedAdminPutri = true;
    if (!seenRoles.has(p.role)) {
      seenRoles.add(p.role);
      normalizedRoles.push(p.role);
    }
  };
  addRole(primaryParsed.role);
  if (Array.isArray(rawRoles)) {
    for (const item of rawRoles) addRole(item);
  }

  const rawKomplek = asStringKeepLeadingZeros(r.komplek);
  const komplek = (migratedAdminPutri && !rawKomplek ? 'Putri' : rawKomplek || undefined) as
    | KomplekSantri
    | 'Semua'
    | undefined;

  const kodeIdentitas = asStringKeepLeadingZeros(r.kode_akun ?? r.kodeIdentitas);
  const nis = asStringKeepLeadingZeros(r.nis) || undefined;
  const santriId = asStringKeepLeadingZeros(r.santri_id ?? r.santriId) || undefined;
  const linkedSantriIds = normalizeStringList(
    Array.isArray(r.linkedSantriIds)
      ? r.linkedSantriIds
      : parseJsonSafe<unknown[]>(r.linked_santri_ids_json, [])
  );

  const metaAnakIds = normalizeStringList(safeMeta.anakIds);
  const metaSantriIds = normalizeStringList(safeMeta.santriIds);
  const resolvedAnakIds =
    metaAnakIds.length > 0
      ? metaAnakIds
      : primaryParsed.role === 'wali_santri' && linkedSantriIds.length > 0
        ? linkedSantriIds
        : undefined;
  const resolvedSantriIds =
    metaSantriIds.length > 0
      ? metaSantriIds
      : primaryParsed.role === 'wali_santri' && linkedSantriIds.length > 0
        ? linkedSantriIds
        : undefined;

  const rawReset =
    r.passwordResetRequest !== undefined
      ? r.passwordResetRequest
      : parseJsonSafe<PasswordResetRequestRecord | null>(r.password_reset_json, null);
  const passwordResetRequest =
    rawReset && typeof rawReset === 'object' ? (rawReset as PasswordResetRequestRecord) : null;

  const passwordHash = asStringKeepLeadingZeros(r.password_hash ?? r.passwordHash);
  const activationCodeRaw = asStringKeepLeadingZeros(r.activation_code ?? r.activationCode);
  const lastLoginRaw = asStringKeepLeadingZeros(r.last_login_at ?? r.lastLoginAt);

  return {
    id,
    username: asStringKeepLeadingZeros(r.username),
    nama: asStringKeepLeadingZeros(r.nama),
    role: primaryParsed.role,
    ...(normalizedRoles.length > 0 ? { roles: normalizedRoles } : {}),
    jabatan: asStringKeepLeadingZeros(safeMeta.jabatan ?? r.jabatan),
    unit: asStringKeepLeadingZeros(safeMeta.unit ?? r.unit),
    ...(asStringKeepLeadingZeros(safeMeta.bidangPengurus ?? r.bidangPengurus)
      ? { bidangPengurus: asStringKeepLeadingZeros(safeMeta.bidangPengurus ?? r.bidangPengurus) }
      : {}),
    ...(Array.isArray(safeMeta.pengurusTasks)
      ? { pengurusTasks: safeMeta.pengurusTasks as PengurusTask[] }
      : {}),
    ...(komplek ? { komplek } : {}),
    kodeIdentitas,
    ...(nis ? { nis } : {}),
    ...(santriId ? { santriId } : {}),
    ...(linkedSantriIds.length > 0 ? { linkedSantriIds } : {}),
    ...(resolvedAnakIds ? { anakIds: resolvedAnakIds } : {}),
    ...(resolvedSantriIds ? { santriIds: resolvedSantriIds } : {}),
    ...(typeof safeMeta.hubunganWali === 'string' && safeMeta.hubunganWali
      ? { hubunganWali: safeMeta.hubunganWali as 'Ayah' | 'Ibu' | 'Wali' }
      : {}),
    ...(asStringKeepLeadingZeros(safeMeta.noWaWali)
      ? { noWaWali: asStringKeepLeadingZeros(safeMeta.noWaWali) }
      : {}),
    ...(typeof safeMeta.fotoUrl === 'string' && safeMeta.fotoUrl
      ? { fotoUrl: safeMeta.fotoUrl }
      : {}),
    ...(Array.isArray(safeMeta.kitabDiampuIds)
      ? { kitabDiampuIds: normalizeStringList(safeMeta.kitabDiampuIds) }
      : {}),
    ...(typeof safeMeta.isAdminPembantu === 'boolean'
      ? { isAdminPembantu: safeMeta.isAdminPembantu }
      : {}),
    ...(typeof safeMeta.adminPembantuAssignedAt === 'string' && safeMeta.adminPembantuAssignedAt
      ? { adminPembantuAssignedAt: safeMeta.adminPembantuAssignedAt }
      : {}),
    ...(typeof safeMeta.adminPembantuAssignedBy === 'string' && safeMeta.adminPembantuAssignedBy
      ? { adminPembantuAssignedBy: safeMeta.adminPembantuAssignedBy }
      : {}),
    passwordHash,
    activationCode: activationCodeRaw || null,
    isActivated: asBool(r.is_activated ?? r.isActivated, Boolean(passwordHash)),
    isActive: asBool(r.is_active ?? r.isActive, true),
    mustChangePassword: asBool(r.must_change_password ?? r.mustChangePassword, false),
    lastLoginAt: lastLoginRaw || null,
    passwordResetRequest,
  };
}

export function buildSantriNisMap(state: Pick<PortalStoreState, 'santri'>): Map<string, string> {
  const map = new Map<string, string>();
  if (Array.isArray(state.santri)) {
    for (const s of state.santri) {
      const sid = asStringKeepLeadingZeros(s?.id);
      const snis = asStringKeepLeadingZeros(s?.nis);
      if (sid && snis) map.set(sid, snis);
    }
  }
  return map;
}

export function toD1UserRow(
  user: StoredUserRecord,
  santriNisById?: Map<string, string>
): UsersFullD1Row | null {
  const mapped = mapStoredUserToD1Row(user, santriNisById, new Date().toISOString());
  return mapped.row;
}

function extractRowsArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  for (const field of ['rows', 'results', 'data', 'users', 'items']) {
    const candidate = obj[field];
    if (Array.isArray(candidate)) return candidate;
  }
  if (obj.user && typeof obj.user === 'object') return [obj.user];
  if (obj.id && typeof obj.id === 'string') return [obj];
  return [];
}

function matchesQueryClientSide(user: StoredUserRecord, query: D1UsersQuery): boolean {
  const idQ = asStringKeepLeadingZeros(query.id).toLowerCase();
  const usernameQ = asStringKeepLeadingZeros(query.username).toLowerCase();
  const kodeQ = asStringKeepLeadingZeros(query.kode_akun).toLowerCase();
  const nisQ = asStringKeepLeadingZeros(query.nis).toLowerCase();
  const santriIdQ = asStringKeepLeadingZeros(query.santri_id).toLowerCase();
  const roleQ = asStringKeepLeadingZeros(query.role).toLowerCase();
  const genericQ = asStringKeepLeadingZeros(query.q).toLowerCase();
  const compact = (s: string) => s.replace(/[\s-]+/g, '');

  if (idQ && user.id.toLowerCase() !== idQ) return false;
  if (usernameQ && user.username.toLowerCase() !== usernameQ) return false;
  if (kodeQ && compact(user.kodeIdentitas.toLowerCase()) !== compact(kodeQ)) return false;
  if (nisQ && (user.nis || '').toLowerCase() !== nisQ && user.kodeIdentitas.toLowerCase() !== nisQ) {
    return false;
  }
  if (santriIdQ) {
    const linked = Array.isArray(user.linkedSantriIds) ? user.linkedSantriIds : [];
    const anak = Array.isArray(user.anakIds) ? user.anakIds : [];
    const allIds = new Set(
      [user.santriId, ...linked, ...anak].filter((v): v is string => Boolean(v)).map((v) => v.toLowerCase())
    );
    if (!allIds.has(santriIdQ)) return false;
  }
  if (roleQ) {
    const roles = Array.isArray(user.roles) && user.roles.length > 0 ? user.roles : [user.role];
    if (!roles.some((r) => r.toLowerCase() === roleQ)) return false;
  }
  if (genericQ) {
    const gCompact = compact(genericQ);
    const hit =
      user.id.toLowerCase() === genericQ ||
      user.username.toLowerCase() === genericQ ||
      (user.nis || '').toLowerCase() === genericQ ||
      user.kodeIdentitas.toLowerCase() === genericQ ||
      compact(user.kodeIdentitas.toLowerCase()) === gCompact;
    if (!hit) return false;
  }
  return true;
}

/**
 * Cek ringan ketersediaan tabel D1 `users` (tanpa mengunduh seluruh akun dan tanpa menyentuh `system_meta`).
 */
export async function checkD1UsersHealth(): Promise<D1UsersHealthResult> {
  const nativeDb = resolveNativeD1Binding();
  if (nativeDb) {
    try {
      const row = await nativeDb.prepare('SELECT id FROM users LIMIT 1').first<{ id?: string }>();
      return { ok: true, available: true, hasUsers: Boolean(row?.id), status: 200 };
    } catch (err) {
      return {
        ok: false,
        available: true,
        hasUsers: false,
        error: err instanceof Error ? err.message : 'Gagal membaca tabel users D1.',
      };
    }
  }

  if (!isD1ProxyConfigured()) {
    return {
      ok: false,
      available: false,
      hasUsers: false,
      error: 'Konfigurasi VITE_PROXY_KEY / D1 proxy belum tersedia.',
    };
  }

  const url = buildD1UsersUrl('/api/users?limit=1&offset=0');
  const reqHeaders = buildHeaders(false);
  const hasProxyKey = Boolean(reqHeaders['x-proxy-key']);
  try {
    const res = await fetchWithTimeout(url, { method: 'GET', headers: reqHeaders });
    if (!isSuccessStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      return {
        ok: false,
        available: true,
        hasUsers: false,
        status: res.status,
        error: `GET ${url} HTTP ${res.status}: ${(errText || res.statusText).slice(0, 140)}`,
      };
    }
    const json = await res.json().catch(() => null);
    const list = extractRowsArray(json);
    return { ok: true, available: true, hasUsers: list.length > 0, status: res.status };
  } catch (err) {
    const detail = formatD1UsersFetchError('GET', url, err, hasProxyKey);
    console.error(`[D1 USERS HEALTH] ${detail}`);
    return {
      ok: false,
      available: true,
      hasUsers: false,
      error: detail,
    };
  }
}

/**
 * Mengambil seluruh baris dari tabel D1 `users` (terpaginasi, cache TTL 60 detik, dedup in-flight).
 * Tidak pernah fallback ke Supabase maupun blob `portal_collections.users`.
 */
export async function listD1Users(
  options: { forceRefresh?: boolean; disableAbortSignal?: boolean; caller?: string } = {}
): Promise<D1UsersListResult> {
  const forceRefresh = Boolean(options.forceRefresh);
  if (
    !forceRefresh &&
    cachedUsersList &&
    Date.now() - cachedUsersList.ts < D1_USERS_CACHE_TTL_MS
  ) {
    return {
      ok: true,
      available: isD1UsersAvailable(),
      users: cachedUsersList.users,
      fromCache: true,
      status: 200,
    };
  }

  const nativeDb = resolveNativeD1Binding();
  if (nativeDb) {
    try {
      const res = await nativeDb.prepare(SQL_SELECT_ALL_USERS).all<Record<string, unknown>>();
      const users = Array.isArray(res?.results)
        ? res.results.map(fromD1UserRow).filter((u): u is StoredUserRecord => u !== null)
        : [];
      cachedUsersList = { ts: Date.now(), users };
      return { ok: true, available: true, users, fromCache: false, status: 200 };
    } catch (err) {
      return {
        ok: false,
        available: true,
        users: cachedUsersList?.users ?? [],
        fromCache: Boolean(cachedUsersList),
        error: err instanceof Error ? err.message : 'Gagal membaca tabel users D1.',
      };
    }
  }

  if (!isD1ProxyConfigured()) {
    return {
      ok: false,
      available: false,
      users: cachedUsersList?.users ?? [],
      fromCache: Boolean(cachedUsersList),
      error: 'Konfigurasi VITE_PROXY_KEY / D1 proxy belum tersedia.',
    };
  }

  if (inFlightListUsersPromise && !forceRefresh) {
    return inFlightListUsersPromise;
  }

  const promise = (async (): Promise<D1UsersListResult> => {
    const deduped = new Map<string, StoredUserRecord>();
    let offset = 0;
    let lastStatus = 200;
    let usePagination = true;

    let lastRequestUrl = buildD1UsersUrl('/api/users');
    const reqHeaders = buildHeaders(false);
    const hasProxyKey = Boolean(reqHeaders['x-proxy-key']);
    try {
      for (let page = 0; page < D1_USERS_MAX_PAGES; page += 1) {
        const qs = usePagination
          ? `?limit=${D1_USERS_PAGE_LIMIT}&offset=${offset}`
          : '';
        const endpoint = `/api/users${qs}`;
        const url = buildD1UsersUrl(endpoint);
        lastRequestUrl = url;
        const res = await fetchWithTimeout(
          url,
          { method: 'GET', headers: reqHeaders },
          D1_USERS_TIMEOUT_MS,
          {
            disableAbortSignal: options.disableAbortSignal,
            caller: options.caller ?? 'listD1Users',
          }
        );
        lastStatus = res.status;

        if (page === 0 && res.status === 400 && usePagination) {
          usePagination = false;
          page -= 1;
          continue;
        }

        if (!isSuccessStatus(res.status)) {
          const errText = await res.text().catch(() => res.statusText);
          const shortErr = (errText || res.statusText || 'HTTP error').replace(/\s+/g, ' ').slice(0, 140);
          console.warn(`[D1 USERS GET] ${url} | status=${res.status} | err=${shortErr}`);
          if (deduped.size > 0) break;
          return {
            ok: false,
            available: true,
            users: cachedUsersList?.users ?? [],
            fromCache: Boolean(cachedUsersList),
            status: res.status,
            error: `GET ${url} HTTP ${res.status}: ${shortErr}`,
          };
        }

        const json = await res.json().catch(() => null);
        const rawList = extractRowsArray(json);
        let added = 0;
        for (const item of rawList) {
          const parsed = fromD1UserRow(item);
          if (parsed && !deduped.has(parsed.id)) {
            deduped.set(parsed.id, parsed);
            added += 1;
          }
        }

        const obj =
          json && typeof json === 'object' && !Array.isArray(json)
            ? (json as { hasMore?: unknown; has_more?: unknown; total?: unknown })
            : null;
        const hasMore = obj?.hasMore === true || obj?.has_more === true;
        const total = typeof obj?.total === 'number' && Number.isFinite(obj.total) ? obj.total : null;

        console.info(`[D1 USERS GET] ${endpoint} | status=${res.status} | rows=${rawList.length} | total=${deduped.size}`);

        if (!usePagination || rawList.length === 0) break;
        if (!hasMore && (total === null ? rawList.length < D1_USERS_PAGE_LIMIT : deduped.size >= total)) {
          break;
        }
        if (added === 0) break; // Worker mengabaikan offset -> hentikan agar tidak loop.
        offset += rawList.length;
      }

      const users = Array.from(deduped.values());
      cachedUsersList = { ts: Date.now(), users };
      return { ok: true, available: true, users, fromCache: false, status: lastStatus };
    } catch (err) {
      const msg = formatD1UsersFetchError('GET', lastRequestUrl, err, hasProxyKey);
      console.error(`[D1 USERS GET] ${msg}`);
      return {
        ok: false,
        available: true,
        users: cachedUsersList?.users ?? [],
        fromCache: Boolean(cachedUsersList),
        error: msg,
      };
    }
  })().finally(() => {
    if (inFlightListUsersPromise === promise) {
      inFlightListUsersPromise = null;
    }
  });

  inFlightListUsersPromise = promise;
  return promise;
}

/**
 * Lookup terindeks langsung ke tabel D1 `users` (username / kode_akun / nis / santri_id / id).
 * Leading zero pada `nis` dan `kode_akun` selalu dikirim dan dibandingkan sebagai string.
 */
export async function findD1UsersByQuery(
  query: D1UsersQuery,
  options?: { disableAbortSignal?: boolean; caller?: string }
): Promise<D1UsersListResult> {
  const nativeDb = resolveNativeD1Binding();
  if (nativeDb) {
    try {
      const clauses: string[] = [];
      const binds: unknown[] = [];
      if (query.id) {
        clauses.push('id = ?');
        binds.push(asStringKeepLeadingZeros(query.id));
      }
      if (query.username) {
        clauses.push('LOWER(username) = LOWER(?)');
        binds.push(asStringKeepLeadingZeros(query.username));
      }
      if (query.kode_akun) {
        const kodeStr = asStringKeepLeadingZeros(query.kode_akun);
        const compactKode = kodeStr.toLowerCase().replace(/[\s-]+/g, '');
        clauses.push(
          "(LOWER(kode_akun) = LOWER(?) OR LOWER(REPLACE(REPLACE(COALESCE(kode_akun, ''), ' ', ''), '-', '')) = ?)"
        );
        binds.push(kodeStr, compactKode);
      }
      if (query.nis) {
        const nisStr = asStringKeepLeadingZeros(query.nis);
        clauses.push('(LOWER(nis) = LOWER(?) OR LOWER(kode_akun) = LOWER(?))');
        binds.push(nisStr, nisStr);
      }
      if (query.santri_id) {
        clauses.push('santri_id = ?');
        binds.push(asStringKeepLeadingZeros(query.santri_id));
      }
      if (query.role) {
        clauses.push('LOWER(role) = LOWER(?)');
        binds.push(asStringKeepLeadingZeros(query.role));
      }
      if (query.q) {
        const qStr = asStringKeepLeadingZeros(query.q);
        const compactQ = qStr.toLowerCase().replace(/[\s-]+/g, '');
        clauses.push(
          "(LOWER(username) = LOWER(?) OR LOWER(kode_akun) = LOWER(?) OR LOWER(REPLACE(REPLACE(COALESCE(kode_akun, ''), ' ', ''), '-', '')) = ? OR LOWER(nis) = LOWER(?) OR id = ?)"
        );
        binds.push(qStr, qStr, compactQ, qStr, qStr);
      }
      const sql = clauses.length > 0 ? `SELECT * FROM users WHERE ${clauses.join(' AND ')}` : SQL_SELECT_ALL_USERS;
      const stmt = nativeDb.prepare(sql);
      const res = await (binds.length > 0 ? stmt.bind(...binds) : stmt).all<Record<string, unknown>>();
      const users = Array.isArray(res?.results)
        ? res.results.map(fromD1UserRow).filter((u): u is StoredUserRecord => u !== null)
        : [];
      return { ok: true, available: true, users, fromCache: false, status: 200 };
    } catch (err) {
      return {
        ok: false,
        available: true,
        users: [],
        fromCache: false,
        error: err instanceof Error ? err.message : 'Gagal lookup tabel users D1.',
      };
    }
  }

  if (!isD1ProxyConfigured()) {
    return {
      ok: false,
      available: false,
      users: [],
      fromCache: false,
      error: 'Konfigurasi VITE_PROXY_KEY / D1 proxy belum tersedia.',
    };
  }

  const params = new URLSearchParams();
  if (query.username) params.set('username', asStringKeepLeadingZeros(query.username));
  if (query.kode_akun) params.set('kode_akun', asStringKeepLeadingZeros(query.kode_akun));
  if (query.nis) params.set('nis', asStringKeepLeadingZeros(query.nis));
  if (query.santri_id) params.set('santri_id', asStringKeepLeadingZeros(query.santri_id));
  if (query.role) params.set('role', asStringKeepLeadingZeros(query.role));
  if (query.q) params.set('q', asStringKeepLeadingZeros(query.q));

  const endpoint =
    query.id && params.size === 0
      ? `/api/users/${encodeURIComponent(asStringKeepLeadingZeros(query.id))}`
      : `/api/users${params.size > 0 ? `?${params.toString()}` : ''}`;
  const url = buildD1UsersUrl(endpoint);
  const reqHeaders = buildHeaders(false);
  const hasProxyKey = Boolean(reqHeaders['x-proxy-key']);

  try {
    const res = await fetchWithTimeout(
      url,
      { method: 'GET', headers: reqHeaders },
      D1_USERS_TIMEOUT_MS,
      {
        disableAbortSignal: options?.disableAbortSignal,
        caller: options?.caller ?? 'findD1UsersByQuery',
      }
    );
    if (res.status === 404) {
      return { ok: true, available: true, users: [], fromCache: false, status: 404 };
    }
    if (!isSuccessStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      const shortErr = (errText || res.statusText || 'HTTP error').replace(/\s+/g, ' ').slice(0, 140);
      console.warn(`[D1 USERS LOOKUP] ${url} | status=${res.status} | err=${shortErr}`);
      return {
        ok: false,
        available: true,
        users: [],
        fromCache: false,
        status: res.status,
        error: `GET ${url} HTTP ${res.status}: ${shortErr}`,
      };
    }
    const json = await res.json().catch(() => null);
    const parsed = extractRowsArray(json)
      .map(fromD1UserRow)
      .filter((u): u is StoredUserRecord => u !== null);
    const filtered = parsed.filter((u) => matchesQueryClientSide(u, query));
    return { ok: true, available: true, users: filtered, fromCache: false, status: res.status };
  } catch (err) {
    const detail = formatD1UsersFetchError('GET', url, err, hasProxyKey);
    console.error(`[D1 USERS LOOKUP] ${detail}`);
    return {
      ok: false,
      available: true,
      users: [],
      fromCache: false,
      error: detail,
    };
  }
}

/**
 * Upsert 1 baris akun ke tabel D1 `users` (`ON CONFLICT(id) DO UPDATE`).
 */
export async function upsertD1User(
  user: StoredUserRecord,
  santriNisById?: Map<string, string>,
  options?: { timeoutMs?: number }
): Promise<D1UserWriteResult> {
  const row = toD1UserRow(user, santriNisById);
  if (!row) {
    return { ok: false, available: isD1UsersAvailable(), error: 'Data akun user tidak valid.' };
  }

  const nativeDb = resolveNativeD1Binding();
  if (nativeDb) {
    try {
      await nativeDb
        .prepare(SQL_UPSERT_USER_FULL)
        .bind(...toUsersUpsertBindValues(row))
        .run();
      invalidateD1UsersCache();
      return { ok: true, available: true, user: fromD1UserRow(row) ?? user, status: 200 };
    } catch (err) {
      return {
        ok: false,
        available: true,
        error: err instanceof Error ? err.message : 'Gagal menyimpan akun ke tabel users D1.',
      };
    }
  }

  if (!isD1ProxyConfigured()) {
    return {
      ok: false,
      available: false,
      error: 'Konfigurasi VITE_PROXY_KEY / D1 proxy belum tersedia.',
    };
  }

  const url = buildD1UsersUrl('/api/users');
  const reqHeaders = buildHeaders(true);
  const hasProxyKey = Boolean(reqHeaders['x-proxy-key']);
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify(row),
      },
      options?.timeoutMs ?? D1_USERS_TIMEOUT_MS
    );
    if (!isSuccessStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      const shortErr = (errText || res.statusText || 'HTTP error').replace(/\s+/g, ' ').slice(0, 140);
      return {
        ok: false,
        available: true,
        status: res.status,
        error: `POST ${url} HTTP ${res.status}: ${shortErr}`,
      };
    }
    invalidateD1UsersCache();
    const json = await res.json().catch(() => null);
    const returned = extractRowsArray(json).map(fromD1UserRow).find(Boolean) ?? fromD1UserRow(row) ?? user;
    return { ok: true, available: true, user: returned, status: res.status };
  } catch (err) {
    const detail = formatD1UsersFetchError('POST', url, err, hasProxyKey);
    console.error(`[D1 USERS POST] ${detail}`);
    return {
      ok: false,
      available: true,
      error: detail,
    };
  }
}

/**
 * Patch sebagian kolom 1 akun di tabel D1 `users` (`PATCH /api/users/:id`).
 * Bila Worker mengembalikan 405 Method Not Allowed dan `fullFallbackUser` tersedia, otomatis fallback ke POST upsert.
 */
export async function patchD1User(
  userId: string,
  patch: Partial<StoredUserRecord>,
  fullFallbackUser?: StoredUserRecord,
  santriNisById?: Map<string, string>,
  options?: { timeoutMs?: number }
): Promise<D1UserWriteResult> {
  const cleanId = asStringKeepLeadingZeros(userId);
  if (!cleanId) {
    return { ok: false, available: isD1UsersAvailable(), error: 'ID akun kosong.' };
  }

  const mergedSource: StoredUserRecord | null = fullFallbackUser
    ? { ...fullFallbackUser, ...patch, id: cleanId }
    : null;
  const fullRow = mergedSource ? toD1UserRow(mergedSource, santriNisById) : null;

  const nativeDb = resolveNativeD1Binding();
  if (nativeDb) {
    if (fullRow) {
      return upsertD1User(mergedSource!, santriNisById, options);
    }
    const existing = await nativeDb
      .prepare(SQL_SELECT_USER_BY_ID)
      .bind(cleanId)
      .first<Record<string, unknown>>();
    const existingUser = fromD1UserRow(existing);
    if (!existingUser) {
      return { ok: false, available: true, status: 404, error: 'Akun tidak ditemukan di tabel users D1.' };
    }
    return upsertD1User({ ...existingUser, ...patch, id: cleanId }, santriNisById, options);
  }

  if (!isD1ProxyConfigured()) {
    return {
      ok: false,
      available: false,
      error: 'Konfigurasi VITE_PROXY_KEY / D1 proxy belum tersedia.',
    };
  }

  // Bangun payload kolom D1 hanya untuk field yang diubah (atau full row bila tersedia).
  const explicitNextHash =
    typeof patch.passwordHash === 'string' ? patch.passwordHash.trim() : '';
  const patchPayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (fullRow) {
    Object.assign(patchPayload, fullRow);
    // Guard: jangan pernah menimpa password_hash D1 menjadi NULL/kosong atau saat field sandi tidak diubah.
    if (!explicitNextHash || !patchPayload.password_hash) {
      delete patchPayload.password_hash;
    } else {
      patchPayload.password_hash = explicitNextHash;
    }
  } else {
    if (patch.username !== undefined) patchPayload.username = asStringKeepLeadingZeros(patch.username) || null;
    if (patch.kodeIdentitas !== undefined) patchPayload.kode_akun = asStringKeepLeadingZeros(patch.kodeIdentitas) || null;
    if (patch.nis !== undefined) patchPayload.nis = asStringKeepLeadingZeros(patch.nis) || null;
    if (patch.nama !== undefined) patchPayload.nama = asStringKeepLeadingZeros(patch.nama) || null;
    if (patch.role !== undefined) patchPayload.role = patch.role;
    if (patch.roles !== undefined) patchPayload.roles_json = JSON.stringify(patch.roles);
    if (explicitNextHash) patchPayload.password_hash = explicitNextHash;
    if (patch.activationCode !== undefined) patchPayload.activation_code = patch.activationCode || null;
    if (patch.isActivated !== undefined) patchPayload.is_activated = patch.isActivated ? 1 : 0;
    if (patch.isActive !== undefined) patchPayload.is_active = patch.isActive ? 1 : 0;
    if (patch.mustChangePassword !== undefined) {
      patchPayload.must_change_password = patch.mustChangePassword ? 1 : 0;
    }
    if (patch.santriId !== undefined) patchPayload.santri_id = asStringKeepLeadingZeros(patch.santriId) || null;
    if (patch.linkedSantriIds !== undefined) {
      patchPayload.linked_santri_ids_json = JSON.stringify(patch.linkedSantriIds);
    }
    if (patch.komplek !== undefined) patchPayload.komplek = patch.komplek || null;
    if (patch.passwordResetRequest !== undefined) {
      patchPayload.password_reset_json = patch.passwordResetRequest
        ? JSON.stringify(patch.passwordResetRequest)
        : null;
    }
    if (patch.lastLoginAt !== undefined) patchPayload.last_login_at = patch.lastLoginAt || null;
  }

  const url = buildD1UsersUrl(`/api/users/${encodeURIComponent(cleanId)}`);
  const reqHeaders = buildHeaders(true);
  const hasProxyKey = Boolean(reqHeaders['x-proxy-key']);
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'PATCH',
        headers: reqHeaders,
        body: JSON.stringify(patchPayload),
      },
      options?.timeoutMs ?? D1_USERS_TIMEOUT_MS
    );
    if (res.status === 405 && mergedSource) {
      return upsertD1User(mergedSource, santriNisById, options);
    }
    if (!isSuccessStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      const shortErr = (errText || res.statusText || 'HTTP error').replace(/\s+/g, ' ').slice(0, 140);
      return {
        ok: false,
        available: true,
        status: res.status,
        error: `PATCH ${url} HTTP ${res.status}: ${shortErr}`,
      };
    }
    invalidateD1UsersCache();
    const json = await res.json().catch(() => null);
    const returned = extractRowsArray(json).map(fromD1UserRow).find(Boolean) ?? mergedSource ?? undefined;
    return { ok: true, available: true, user: returned, status: res.status };
  } catch (err) {
    const detail = formatD1UsersFetchError('PATCH', url, err, hasProxyKey);
    console.error(`[D1 USERS PATCH] ${detail}`);
    return {
      ok: false,
      available: true,
      error: detail,
    };
  }
}

/**
 * Menghapus 1 akun dari tabel D1 `users` (`DELETE /api/users/:id`).
 */
export async function deleteD1User(userId: string): Promise<D1UserWriteResult> {
  const cleanId = asStringKeepLeadingZeros(userId);
  if (!cleanId) {
    return { ok: false, available: isD1UsersAvailable(), error: 'ID akun kosong.' };
  }

  const nativeDb = resolveNativeD1Binding();
  if (nativeDb) {
    try {
      await nativeDb.prepare(SQL_DELETE_USER_BY_ID).bind(cleanId).run();
      invalidateD1UsersCache();
      return { ok: true, available: true, status: 200 };
    } catch (err) {
      return {
        ok: false,
        available: true,
        error: err instanceof Error ? err.message : 'Gagal menghapus akun di tabel users D1.',
      };
    }
  }

  if (!isD1ProxyConfigured()) {
    return {
      ok: false,
      available: false,
      error: 'Konfigurasi VITE_PROXY_KEY / D1 proxy belum tersedia.',
    };
  }

  const url = buildD1UsersUrl(`/api/users/${encodeURIComponent(cleanId)}`);
  const reqHeaders = buildHeaders(false);
  const hasProxyKey = Boolean(reqHeaders['x-proxy-key']);
  try {
    const res = await fetchWithTimeout(url, {
      method: 'DELETE',
      headers: reqHeaders,
    });
    if (!isSuccessStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      const shortErr = (errText || res.statusText || 'HTTP error').replace(/\s+/g, ' ').slice(0, 140);
      return {
        ok: false,
        available: true,
        status: res.status,
        error: `DELETE ${url} HTTP ${res.status}: ${shortErr}`,
      };
    }
    invalidateD1UsersCache();
    return { ok: true, available: true, status: res.status };
  } catch (err) {
    const detail = formatD1UsersFetchError('DELETE', url, err, hasProxyKey);
    console.error(`[D1 USERS DELETE] ${detail}`);
    return {
      ok: false,
      available: true,
      error: detail,
    };
  }
}

/**
 * Menggabungkan baris user dari tabel D1 `users` ke `state.users` tanpa menghapus data
 * lokal bila hasil server kosong dan cache sudah memiliki akun.
 */
export function mergeD1UsersIntoState(
  state: PortalStoreState,
  incomingUsers: StoredUserRecord[],
  replaceAll = false
): void {
  if (!Array.isArray(incomingUsers) || incomingUsers.length === 0) {
    return;
  }
  const prevHashById = new Map<string, string>();
  for (const existing of state.users) {
    if (existing?.id && typeof existing.passwordHash === 'string' && existing.passwordHash.trim()) {
      prevHashById.set(existing.id, existing.passwordHash.trim());
    }
  }
  const preserveNonEmptyHash = (next: StoredUserRecord): StoredUserRecord => {
    const incomingHash = typeof next.passwordHash === 'string' ? next.passwordHash.trim() : '';
    if (!incomingHash) {
      const prevHash = prevHashById.get(next.id);
      if (prevHash) {
        return { ...next, passwordHash: prevHash };
      }
    }
    return { ...next };
  };

  if (replaceAll) {
    state.users = incomingUsers.map(preserveNonEmptyHash);
  } else {
    const byId = new Map<string, StoredUserRecord>();
    for (const existing of state.users) {
      if (existing?.id) byId.set(existing.id, existing);
    }
    for (const next of incomingUsers) {
      if (next?.id) byId.set(next.id, preserveNonEmptyHash(next));
    }
    state.users = Array.from(byId.values());
  }
  // Jaga sinkronisasi baca claimedPasscodeHash untuk SA-001 tanpa pernah menimpa system_meta.
  const saRecord = state.users.find(
    (u) => u.role === 'superadmin' || u.kodeIdentitas === 'SA-001'
  );
  if (saRecord) {
    if (!saRecord.passwordHash && state.claimedPasscodeHash) {
      saRecord.passwordHash = state.claimedPasscodeHash;
      saRecord.isActivated = true;
      saRecord.isActive = true;
    } else if (saRecord.passwordHash && !state.claimedPasscodeHash) {
      state.claimedPasscodeHash = saRecord.passwordHash;
    }
  }
}
