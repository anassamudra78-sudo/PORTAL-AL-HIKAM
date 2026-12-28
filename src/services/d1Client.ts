/**
 * Centralized Cloudflare D1 Proxy client for Santri & Pulangan (Perizinan).
 *
 * Env config:
 * - Base URL: import.meta.env.VITE_D1_PROXY_URL (fallback: https://alhikam-d1-proxy.anassamudra78.workers.dev)
 * - Auth header: x-proxy-key = import.meta.env.VITE_PROXY_KEY
 *
 * Strictly REST-based (zero raw SQL sent from frontend).
 * Includes pagination clamping (max 100), short-TTL localStorage caching to prevent
 * repeated tab-switch fetches/freezes, request deduplication, and offline queue fallback.
 */

export const DEFAULT_D1_PROXY_URL = 'https://alhikam-d1-proxy.anassamudra78.workers.dev';
export const D1_PROXY_DEFAULT_LIMIT = 50;
export const D1_PROXY_MAX_LIMIT = 100;
export const D1_PROXY_TIMEOUT_MS = 5_000;
export const D1_CACHE_TTL_MS = 120_000; // 2 menit TTL singkat

const SANTRI_CACHE_PREFIX = 'alhikam_d1_cache_santri_v1:';
const PULANGAN_CACHE_PREFIX = 'alhikam_d1_cache_pulangan_v1:';
const PENDING_QUEUE_STORAGE_KEY = 'alhikam_d1_pending_queue_v1';
const MAX_PENDING_QUEUE_ITEMS = 250;

export interface D1PaginationParams {
  limit?: number;
  offset?: number;
  forceRefresh?: boolean;
}

export interface D1SantriQueryParams extends D1PaginationParams {
  q?: string;
}

export interface D1PulanganQueryParams extends D1PaginationParams {
  status?: string;
}

export interface D1ListResult<T = Record<string, unknown>> {
  ok: boolean;
  data: T[];
  limit: number;
  offset: number;
  total?: number;
  hasMore: boolean;
  fromCache: boolean;
  stale: boolean;
  error?: string;
}

export interface D1MutationResult<T = Record<string, unknown>> {
  ok: boolean;
  data?: T;
  queued: boolean;
  quotaExceeded?: boolean;
  error?: string;
}

export type D1PendingOpType = 'santri_post' | 'pulangan_post' | 'pulangan_patch';

export interface D1PendingOp {
  queueId: string;
  type: D1PendingOpType;
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
}

interface D1CacheEnvelope<T> {
  ts: number;
  data: T[];
  total?: number;
  hasMore: boolean;
}

const inFlightGetRequests = new Map<string, Promise<D1ListResult<Record<string, unknown>>>>();
let flushInFlightPromise: Promise<{ flushed: number; remaining: number }> | null = null;

function readEnvValue(key: 'VITE_D1_PROXY_URL' | 'VITE_PROXY_KEY'): string {
  // Harus akses statis agar Vite dapat mengganti nilai saat production build.
  const fromVite =
    typeof import.meta !== 'undefined' && import.meta.env
      ? key === 'VITE_D1_PROXY_URL'
        ? (import.meta.env.VITE_D1_PROXY_URL as string | undefined)
        : (import.meta.env.VITE_PROXY_KEY as string | undefined)
      : undefined;
  const fromProcess =
    typeof process !== 'undefined' && process.env
      ? key === 'VITE_D1_PROXY_URL'
        ? process.env.VITE_D1_PROXY_URL
        : process.env.VITE_PROXY_KEY
      : undefined;
  const raw = (fromVite || fromProcess || '').trim();
  if (!raw || raw === 'undefined' || raw === 'null') return '';
  return raw;
}

function isSuccessHttpStatus(status: number): boolean {
  return status === 200 || status === 201;
}

export function getD1ProxyBaseUrl(): string {
  const raw = readEnvValue('VITE_D1_PROXY_URL').replace(/\/+$/, '');
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return raw;
      }
    } catch {
      // Fall back to default worker URL
    }
  }
  return DEFAULT_D1_PROXY_URL;
}

export function getD1ProxyKey(): string {
  return readEnvValue('VITE_PROXY_KEY');
}

let missingProxyKeyWarned = false;

export function isD1ProxyConfigured(): boolean {
  const configured = Boolean(getD1ProxyBaseUrl() && getD1ProxyKey());
  if (!configured && !missingProxyKeyWarned && typeof console !== 'undefined') {
    missingProxyKeyWarned = true;
    console.warn(
      '[D1 Proxy] VITE_PROXY_KEY belum terisi di environment build — permintaan D1 memakai fallback lokal/antrean.'
    );
  }
  return configured;
}

export function clampD1Limit(rawLimit?: number): number {
  const num = Number(rawLimit);
  if (!Number.isFinite(num) || num <= 0) return D1_PROXY_DEFAULT_LIMIT;
  return Math.min(D1_PROXY_MAX_LIMIT, Math.max(1, Math.floor(num)));
}

export function clampD1Offset(rawOffset?: number): number {
  const num = Number(rawOffset);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

function buildHeaders(hasJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const proxyKey = getD1ProxyKey();
  if (proxyKey) {
    headers['x-proxy-key'] = proxyKey;
  }
  if (hasJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown; message?: unknown };
  const name = typeof e.name === 'string' ? e.name : '';
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014 ||
    msg.includes('quota')
  );
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage blocked
  }
  return null;
}

function readCache<T>(storageKey: string): { entry: D1CacheEnvelope<T>; expired: boolean } | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<D1CacheEnvelope<T>>;
    if (!parsed || typeof parsed.ts !== 'number' || !Array.isArray(parsed.data)) {
      return null;
    }
    const expired = Date.now() - parsed.ts >= D1_CACHE_TTL_MS;
    return {
      entry: {
        ts: parsed.ts,
        data: parsed.data,
        total: typeof parsed.total === 'number' ? parsed.total : undefined,
        hasMore: Boolean(parsed.hasMore),
      },
      expired,
    };
  } catch {
    return null;
  }
}

function writeCache<T>(
  storageKey: string,
  data: T[],
  meta: { total?: number; hasMore: boolean }
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const envelope: D1CacheEnvelope<T> = {
      ts: Date.now(),
      data,
      total: meta.total,
      hasMore: meta.hasMore,
    };
    storage.setItem(storageKey, JSON.stringify(envelope));
  } catch {
    // Abaikan jika penyimpanan lokal penuh untuk cache (prioritaskan antrean offline)
  }
}

export function invalidateD1Cache(scope: 'santri' | 'pulangan' | 'all' = 'all'): void {
  const storage = getStorage();
  if (!storage) return;
  const prefixes =
    scope === 'santri'
      ? [SANTRI_CACHE_PREFIX]
      : scope === 'pulangan'
      ? [PULANGAN_CACHE_PREFIX]
      : [SANTRI_CACHE_PREFIX, PULANGAN_CACHE_PREFIX];
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && prefixes.some((p) => k.startsWith(p))) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      storage.removeItem(k);
    }
  } catch {
    // Ignore storage iteration error
  }
}

function readPendingQueue(): D1PendingOp[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(PENDING_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as D1PendingOp[]) : [];
  } catch {
    return [];
  }
}

function writePendingQueue(items: D1PendingOp[]): { ok: boolean; quotaExceeded: boolean } {
  const storage = getStorage();
  if (!storage) return { ok: false, quotaExceeded: false };
  try {
    const trimmed = items.slice(-MAX_PENDING_QUEUE_ITEMS);
    storage.setItem(PENDING_QUEUE_STORAGE_KEY, JSON.stringify(trimmed));
    return { ok: true, quotaExceeded: false };
  } catch (err) {
    return { ok: false, quotaExceeded: isQuotaExceededError(err) };
  }
}

function enqueuePendingOp(
  type: D1PendingOpType,
  payload: Record<string, unknown>
): { queued: boolean; quotaExceeded: boolean } {
  const existing = readPendingQueue();
  const op: D1PendingOp = {
    queueId: `d1q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };
  existing.push(op);
  const res = writePendingQueue(existing);
  return { queued: res.ok, quotaExceeded: res.quotaExceeded };
}

export function getD1PendingQueueCount(): number {
  return readPendingQueue().length;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), D1_PROXY_TIMEOUT_MS) : null;
  try {
    return await fetch(url, {
      ...init,
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function parseListResponsePayload<T>(
  raw: unknown,
  limit: number,
  offset: number
): { data: T[]; total?: number; hasMore: boolean } {
  if (Array.isArray(raw)) {
    return {
      data: raw as T[],
      hasMore: raw.length >= limit,
    };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as {
      data?: unknown;
      rows?: unknown;
      results?: unknown;
      items?: unknown;
      total?: unknown;
      hasMore?: unknown;
    };
    const arr = Array.isArray(obj.data)
      ? obj.data
      : Array.isArray(obj.rows)
      ? obj.rows
      : Array.isArray(obj.results)
      ? obj.results
      : Array.isArray(obj.items)
      ? obj.items
      : [];
    const total = typeof obj.total === 'number' && Number.isFinite(obj.total) ? obj.total : undefined;
    const hasMore =
      typeof obj.hasMore === 'boolean'
        ? obj.hasMore
        : total !== undefined
        ? offset + arr.length < total
        : arr.length >= limit;
    return { data: arr as T[], total, hasMore };
  }
  return { data: [], hasMore: false };
}

async function executeCachedGet<T = Record<string, unknown>>(
  cacheKey: string,
  url: string,
  limit: number,
  offset: number,
  forceRefresh = false
): Promise<D1ListResult<T>> {
  const cached = readCache<T>(cacheKey);
  if (cached && !cached.expired && !forceRefresh) {
    return {
      ok: true,
      data: cached.entry.data,
      limit,
      offset,
      total: cached.entry.total,
      hasMore: cached.entry.hasMore,
      fromCache: true,
      stale: false,
    };
  }

  if (!isD1ProxyConfigured()) {
    if (cached) {
      return {
        ok: true,
        data: cached.entry.data,
        limit,
        offset,
        total: cached.entry.total,
        hasMore: cached.entry.hasMore,
        fromCache: true,
        stale: cached.expired,
        error: 'VITE_PROXY_KEY belum dikonfigurasi.',
      };
    }
    return {
      ok: false,
      data: [],
      limit,
      offset,
      hasMore: false,
      fromCache: false,
      stale: false,
      error: 'VITE_PROXY_KEY belum dikonfigurasi.',
    };
  }

  const existingInFlight = inFlightGetRequests.get(cacheKey);
  if (existingInFlight) {
    return (await existingInFlight) as D1ListResult<T>;
  }

  const requestPromise = (async (): Promise<D1ListResult<Record<string, unknown>>> => {
    try {
      const res = await fetchWithTimeout(url, {
        method: 'GET',
        headers: buildHeaders(false),
      });
      if (!isSuccessHttpStatus(res.status)) {
        const errText = await res.text().catch(() => res.statusText);
        console.error(
          `[D1 Proxy] GET gagal (${res.status}) ${url}:`,
          errText || res.statusText
        );
        if (cached) {
          return {
            ok: true,
            data: cached.entry.data as Record<string, unknown>[],
            limit,
            offset,
            total: cached.entry.total,
            hasMore: cached.entry.hasMore,
            fromCache: true,
            stale: true,
            error: `D1 proxy HTTP ${res.status}: ${errText || res.statusText}`,
          };
        }
        return {
          ok: false,
          data: [],
          limit,
          offset,
          hasMore: false,
          fromCache: false,
          stale: false,
          error: `D1 proxy HTTP ${res.status}: ${errText || res.statusText}`,
        };
      }
      const json = (await res.json().catch(() => null)) as unknown;
      const parsed = parseListResponsePayload<Record<string, unknown>>(json, limit, offset);
      writeCache(cacheKey, parsed.data, { total: parsed.total, hasMore: parsed.hasMore });
      return {
        ok: true,
        data: parsed.data,
        limit,
        offset,
        total: parsed.total,
        hasMore: parsed.hasMore,
        fromCache: false,
        stale: false,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Koneksi D1 proxy gagal.';
      console.error(`[D1 Proxy] GET error ${url}:`, msg);
      if (cached) {
        return {
          ok: true,
          data: cached.entry.data as Record<string, unknown>[],
          limit,
          offset,
          total: cached.entry.total,
          hasMore: cached.entry.hasMore,
          fromCache: true,
          stale: true,
          error: msg,
        };
      }
      return {
        ok: false,
        data: [],
        limit,
        offset,
        hasMore: false,
        fromCache: false,
        stale: false,
        error: msg,
      };
    } finally {
      inFlightGetRequests.delete(cacheKey);
    }
  })();

  inFlightGetRequests.set(cacheKey, requestPromise);
  return (await requestPromise) as D1ListResult<T>;
}

async function executeMutation<T = Record<string, unknown>>(
  type: D1PendingOpType,
  method: 'POST' | 'PATCH',
  path: '/api/santri' | '/api/pulangan',
  payload: Record<string, unknown>,
  cacheScope: 'santri' | 'pulangan'
): Promise<D1MutationResult<T>> {
  if (!isD1ProxyConfigured()) {
    const q = enqueuePendingOp(type, payload);
    return {
      ok: false,
      queued: q.queued,
      quotaExceeded: q.quotaExceeded,
      error: 'Konfigurasi VITE_PROXY_KEY belum tersedia; perubahan disimpan di antrean lokal.',
    };
  }

  try {
    const url = `${getD1ProxyBaseUrl()}${path}`;
    const res = await fetchWithTimeout(url, {
      method,
      headers: buildHeaders(true),
      body: JSON.stringify(payload),
    });
    if (!isSuccessHttpStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      console.error(
        `[D1 Proxy] ${method} gagal (${res.status}) ${url}:`,
        errText || res.statusText
      );
      const q = enqueuePendingOp(type, payload);
      return {
        ok: false,
        queued: q.queued,
        quotaExceeded: q.quotaExceeded,
        error: `D1 proxy HTTP ${res.status}: ${errText || res.statusText}`,
      };
    }
    const json = (await res.json().catch(() => null)) as
      | { data?: unknown }
      | Record<string, unknown>
      | null;
    invalidateD1Cache(cacheScope);
    const data =
      json && typeof json === 'object' && 'data' in json && (json as { data?: unknown }).data
        ? ((json as { data: T }).data)
        : ((json ?? payload) as T);
    return { ok: true, data, queued: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal terhubung ke D1 proxy.';
    console.error(`[D1 Proxy] ${method} error ${path}:`, msg);
    const q = enqueuePendingOp(type, payload);
    return {
      ok: false,
      queued: q.queued,
      quotaExceeded: q.quotaExceeded,
      error: msg,
    };
  }
}

// =========================================================================
// PUBLIC API — SANTRI
// =========================================================================

/**
 * GET /api/santri?limit=50&offset=0&q=
 */
export async function listSantriD1<T = Record<string, unknown>>(
  params: D1SantriQueryParams = {}
): Promise<D1ListResult<T>> {
  const limit = clampD1Limit(params.limit);
  const offset = clampD1Offset(params.offset);
  const q = (params.q || '').trim();
  const qs = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
    q,
  });
  const cacheKey = `${SANTRI_CACHE_PREFIX}${qs.toString()}`;
  const url = `${getD1ProxyBaseUrl()}/api/santri?${qs.toString()}`;
  return executeCachedGet<T>(cacheKey, url, limit, offset, Boolean(params.forceRefresh));
}

/**
 * Helper paginasi bertahap (maks 100 baris/request) untuk tampilan yang memerlukan daftar lengkap.
 */
export async function fetchAllSantriD1Pages<T = Record<string, unknown>>(options?: {
  q?: string;
  maxPages?: number;
  forceRefresh?: boolean;
}): Promise<D1ListResult<T>> {
  const maxPages = Math.min(20, Math.max(1, options?.maxPages ?? 10));
  const collected: T[] = [];
  let fromCache = true;
  let stale = false;
  let lastError: string | undefined;
  let total: number | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    const offset = page * D1_PROXY_MAX_LIMIT;
    const res = await listSantriD1<T>({
      limit: D1_PROXY_MAX_LIMIT,
      offset,
      q: options?.q,
      forceRefresh: options?.forceRefresh,
    });
    if (!res.ok) {
      if (collected.length > 0) {
        return {
          ok: true,
          data: collected,
          limit: D1_PROXY_MAX_LIMIT,
          offset: 0,
          total,
          hasMore: true,
          fromCache,
          stale: true,
          error: res.error,
        };
      }
      return res;
    }
    if (!res.fromCache) fromCache = false;
    if (res.stale) stale = true;
    if (res.error) lastError = res.error;
    if (res.total !== undefined) total = res.total;
    collected.push(...res.data);
    if (!res.hasMore || res.data.length < D1_PROXY_MAX_LIMIT) {
      return {
        ok: true,
        data: collected,
        limit: D1_PROXY_MAX_LIMIT,
        offset: 0,
        total,
        hasMore: false,
        fromCache,
        stale,
        error: lastError,
      };
    }
  }

  return {
    ok: true,
    data: collected,
    limit: D1_PROXY_MAX_LIMIT,
    offset: 0,
    total,
    hasMore: true,
    fromCache,
    stale,
    error: lastError,
  };
}

/**
 * POST /api/santri
 */
export async function createSantriD1<T = Record<string, unknown>>(
  payload: Record<string, unknown>
): Promise<D1MutationResult<T>> {
  return executeMutation<T>('santri_post', 'POST', '/api/santri', payload, 'santri');
}

// =========================================================================
// PUBLIC API — PULANGAN / PERIZINAN
// =========================================================================

/**
 * GET /api/pulangan?status=...&limit=50&offset=0
 */
export async function listPulanganD1<T = Record<string, unknown>>(
  params: D1PulanganQueryParams = {}
): Promise<D1ListResult<T>> {
  const limit = clampD1Limit(params.limit);
  const offset = clampD1Offset(params.offset);
  const status = (params.status || '').trim();
  const qs = new URLSearchParams();
  if (status) {
    qs.set('status', status);
  }
  qs.set('limit', String(limit));
  qs.set('offset', String(offset));
  const cacheKey = `${PULANGAN_CACHE_PREFIX}${qs.toString()}`;
  const url = `${getD1ProxyBaseUrl()}/api/pulangan?${qs.toString()}`;
  return executeCachedGet<T>(cacheKey, url, limit, offset, Boolean(params.forceRefresh));
}

/**
 * Helper paginasi bertahap (maks 100 baris/request) untuk monitoring pulangan/perizinan.
 */
export async function fetchAllPulanganD1Pages<T = Record<string, unknown>>(options?: {
  status?: string;
  maxPages?: number;
  forceRefresh?: boolean;
}): Promise<D1ListResult<T>> {
  const maxPages = Math.min(20, Math.max(1, options?.maxPages ?? 10));
  const collected: T[] = [];
  let fromCache = true;
  let stale = false;
  let lastError: string | undefined;
  let total: number | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    const offset = page * D1_PROXY_MAX_LIMIT;
    const res = await listPulanganD1<T>({
      status: options?.status,
      limit: D1_PROXY_MAX_LIMIT,
      offset,
      forceRefresh: options?.forceRefresh,
    });
    if (!res.ok) {
      if (collected.length > 0) {
        return {
          ok: true,
          data: collected,
          limit: D1_PROXY_MAX_LIMIT,
          offset: 0,
          total,
          hasMore: true,
          fromCache,
          stale: true,
          error: res.error,
        };
      }
      return res;
    }
    if (!res.fromCache) fromCache = false;
    if (res.stale) stale = true;
    if (res.error) lastError = res.error;
    if (res.total !== undefined) total = res.total;
    collected.push(...res.data);
    if (!res.hasMore || res.data.length < D1_PROXY_MAX_LIMIT) {
      return {
        ok: true,
        data: collected,
        limit: D1_PROXY_MAX_LIMIT,
        offset: 0,
        total,
        hasMore: false,
        fromCache,
        stale,
        error: lastError,
      };
    }
  }

  return {
    ok: true,
    data: collected,
    limit: D1_PROXY_MAX_LIMIT,
    offset: 0,
    total,
    hasMore: true,
    fromCache,
    stale,
    error: lastError,
  };
}

/**
 * POST /api/pulangan
 */
export async function createPulanganD1<T = Record<string, unknown>>(
  payload: Record<string, unknown>
): Promise<D1MutationResult<T>> {
  return executeMutation<T>('pulangan_post', 'POST', '/api/pulangan', payload, 'pulangan');
}

/**
 * PATCH /api/pulangan
 */
export async function updatePulanganD1<T = Record<string, unknown>>(
  payload: Record<string, unknown>
): Promise<D1MutationResult<T>> {
  return executeMutation<T>('pulangan_patch', 'PATCH', '/api/pulangan', payload, 'pulangan');
}

// =========================================================================
// OFFLINE QUEUE FLUSH
// =========================================================================

/**
 * Mengirim ulang antrean lokal (`alhikam_d1_pending_queue_v1`) saat koneksi pulih.
 */
export async function flushD1PendingQueue(): Promise<{ flushed: number; remaining: number }> {
  if (!isD1ProxyConfigured()) {
    return { flushed: 0, remaining: readPendingQueue().length };
  }
  if (flushInFlightPromise) {
    return flushInFlightPromise;
  }

  flushInFlightPromise = (async () => {
    const queue = readPendingQueue();
    if (queue.length === 0) {
      return { flushed: 0, remaining: 0 };
    }

    const remaining: D1PendingOp[] = [];
    let flushed = 0;
    let invalidateSantri = false;
    let invalidatePulangan = false;

    for (const op of queue) {
      const path = op.type === 'santri_post' ? '/api/santri' : '/api/pulangan';
      const method = op.type === 'pulangan_patch' ? 'PATCH' : 'POST';
      const url = `${getD1ProxyBaseUrl()}${path}`;
      try {
        const res = await fetchWithTimeout(url, {
          method,
          headers: buildHeaders(true),
          body: JSON.stringify(op.payload),
        });
        if (isSuccessHttpStatus(res.status)) {
          flushed += 1;
          if (op.type === 'santri_post') invalidateSantri = true;
          else invalidatePulangan = true;
          continue;
        }
        const errText = await res.text().catch(() => res.statusText);
        console.error(
          `[D1 Proxy Queue] ${method} gagal (${res.status}) ${url}:`,
          errText || res.statusText
        );
        // Berhenti lebih awal pada error auth / rate limit agar tidak memboroskan request
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          remaining.push({ ...op, attempts: op.attempts + 1 });
          remaining.push(...queue.slice(queue.indexOf(op) + 1));
          break;
        }
        remaining.push({ ...op, attempts: op.attempts + 1 });
      } catch (err) {
        console.error(
          `[D1 Proxy Queue] ${method} error ${url}:`,
          err instanceof Error ? err.message : String(err)
        );
        remaining.push({ ...op, attempts: op.attempts + 1 });
        remaining.push(...queue.slice(queue.indexOf(op) + 1));
        break;
      }
    }

    writePendingQueue(remaining);
    if (invalidateSantri && invalidatePulangan) {
      invalidateD1Cache('all');
    } else if (invalidateSantri) {
      invalidateD1Cache('santri');
    } else if (invalidatePulangan) {
      invalidateD1Cache('pulangan');
    }
    return { flushed, remaining: remaining.length };
  })().finally(() => {
    flushInFlightPromise = null;
  });

  return flushInFlightPromise;
}
