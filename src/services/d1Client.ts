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

import { normalizeRoleAlias, normalizeRoleAliasList } from '../shared/types';

export const DEFAULT_D1_PROXY_URL = 'https://alhikam-d1-proxy.anassamudra78.workers.dev';
export const D1_PROXY_DEFAULT_LIMIT = 50;
export const D1_PROXY_MAX_LIMIT = 100;
export const D1_PROXY_TIMEOUT_MS = 10_000;
export const D1_PHOTO_SAVE_TIMEOUT_MS = 20_000;
export const D1_CACHE_TTL_MS = 60_000; // 1 menit TTL singkat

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
        const isPageHttps =
          typeof window !== 'undefined' && window.location?.protocol === 'https:';
        const isWorkersHost = parsed.hostname.toLowerCase().endsWith('.workers.dev');
        if (parsed.protocol === 'http:' && (isPageHttps || isWorkersHost)) {
          parsed.protocol = 'https:';
        }
        return parsed.origin.replace(/\/+$/, '');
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
  const headers: Record<string, string> = {};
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

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = D1_PROXY_TIMEOUT_MS
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const originStack = new Error('d1Client.fetchWithTimeout origin').stack;
  const timer = controller
    ? setTimeout(() => {
        console.warn('[d1Client ABORT]', {
          method: (init.method ?? 'GET').toUpperCase(),
          url,
          timeoutMs,
          originStack,
          abortStack: new Error('d1Client.controller.abort').stack,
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

// =========================================================================
// PUBLIC API — COLLECTIONS (/api/collections)
// =========================================================================

export interface D1CollectionRow {
  key: string;
  data: unknown;
  updated_at?: string;
}

export interface D1CollectionsReadResult {
  ok: boolean;
  rows: D1CollectionRow[];
  status?: number;
  error?: string;
}

export interface D1CollectionSingleResult {
  ok: boolean;
  exists: boolean;
  row: D1CollectionRow | null;
  status?: number;
  error?: string;
}

export interface D1CollectionWriteResult {
  ok: boolean;
  status?: number;
  error?: string;
}

function parseMaybeJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function normalizeCollectionRowsPayload(payload: unknown): D1CollectionRow[] {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    return payload
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        key: typeof item.key === 'string' ? item.key.trim() : '',
        data: parseMaybeJson(item.data),
        ...(typeof item.updated_at === 'string' ? { updated_at: item.updated_at } : {}),
      }))
      .filter((r) => Boolean(r.key));
  }
  if (typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const field of ['rows', 'data', 'items', 'results']) {
      if (Array.isArray(obj[field])) {
        return normalizeCollectionRowsPayload(obj[field]);
      }
    }
    if (obj.collections && typeof obj.collections === 'object' && !Array.isArray(obj.collections)) {
      return Object.entries(obj.collections as Record<string, unknown>).map(([k, v]) => ({
        key: k,
        data: parseMaybeJson(v),
      }));
    }
    // Plain map { [collectionKey]: data } (ignore metadata-only keys)
    const metaKeys = new Set(['ok', 'success', 'status', 'error', 'message', 'count', 'total']);
    const entries = Object.entries(obj).filter(([k]) => !metaKeys.has(k));
    if (entries.length > 0 && entries.every(([k]) => typeof k === 'string' && k.length > 0)) {
      return entries.map(([k, v]) => {
        if (v && typeof v === 'object' && !Array.isArray(v) && 'data' in (v as Record<string, unknown>)) {
          const inner = v as { data?: unknown; updated_at?: unknown };
          return {
            key: k,
            data: parseMaybeJson(inner.data),
            ...(typeof inner.updated_at === 'string' ? { updated_at: inner.updated_at } : {}),
          };
        }
        return { key: k, data: parseMaybeJson(v) };
      });
    }
  }
  return [];
}

/**
 * GET /api/collections (semua koleksi atau terfilter ?keys=a,b,c)
 */
export async function fetchD1Collections(keys?: string[]): Promise<D1CollectionsReadResult> {
  const uniqueKeys = Array.isArray(keys)
    ? Array.from(new Set(keys.map((k) => k.trim()).filter(Boolean)))
    : [];
  const qs = uniqueKeys.length > 0 ? `?keys=${encodeURIComponent(uniqueKeys.join(','))}` : '';
  const diagEndpoint = `/api/collections${qs}`;
  if (!isD1ProxyConfigured()) {
    console.warn(
      `[D1 GET] ${diagEndpoint} | status=SKIP | rows=0 | proxyKey=no | err=VITE_PROXY_KEY belum dikonfigurasi`
    );
    return {
      ok: false,
      rows: [],
      error: 'VITE_PROXY_KEY belum dikonfigurasi.',
    };
  }

  const url = `${getD1ProxyBaseUrl()}${diagEndpoint}`;
  const reqHeaders = buildHeaders(false);
  const hasProxyKey = Boolean(reqHeaders['x-proxy-key']);

  try {
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: reqHeaders,
    });
    if (!isSuccessHttpStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      const shortErr = (errText || res.statusText || 'HTTP error').replace(/\s+/g, ' ').slice(0, 120);
      console.warn(
        `[D1 GET] ${diagEndpoint} | status=${res.status} | rows=0 | proxyKey=${hasProxyKey ? 'yes' : 'no'} | err=${shortErr}`
      );
      return {
        ok: false,
        rows: [],
        status: res.status,
        error: `D1 proxy HTTP ${res.status}: ${shortErr}`,
      };
    }
    const json = (await res.json().catch(() => null)) as unknown;
    const rows = normalizeCollectionRowsPayload(json);
    console.info(
      `[D1 GET] ${diagEndpoint} | status=${res.status} | rows=${rows.length} | proxyKey=${hasProxyKey ? 'yes' : 'no'}`
    );
    return { ok: true, rows, status: res.status };
  } catch (err) {
    const isAbort =
      (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') ||
      (err instanceof Error && /abort|timeout|timed out/i.test(err.message));
    const msg = isAbort
      ? `Timeout (>${Math.round(D1_PROXY_TIMEOUT_MS / 1000)} detik) saat GET ${diagEndpoint}`
      : err instanceof Error
      ? err.message
      : 'Koneksi D1 collections gagal.';
    const shortErr = msg.replace(/\s+/g, ' ').slice(0, 140);
    console.warn(
      `[D1 GET] ${diagEndpoint} | status=ERR | rows=0 | proxyKey=${hasProxyKey ? 'yes' : 'no'} | err=${shortErr}`
    );
    return { ok: false, rows: [], error: shortErr };
  }
}

/**
 * GET /api/collections/:key
 */
export async function fetchD1CollectionByKey(key: string): Promise<D1CollectionSingleResult> {
  const cleanKey = (key || '').trim();
  if (!cleanKey) {
    return { ok: false, exists: false, row: null, error: 'Key koleksi kosong.' };
  }
  const diagEndpoint = `/api/collections/${encodeURIComponent(cleanKey)}`;
  if (!isD1ProxyConfigured()) {
    console.warn(
      `[D1 GET] ${diagEndpoint} | status=SKIP | rows=0 | proxyKey=no | err=VITE_PROXY_KEY belum dikonfigurasi`
    );
    return {
      ok: false,
      exists: false,
      row: null,
      error: 'VITE_PROXY_KEY belum dikonfigurasi.',
    };
  }

  const url = `${getD1ProxyBaseUrl()}${diagEndpoint}`;
  const reqHeaders = buildHeaders(false);
  const hasProxyKey = Boolean(reqHeaders['x-proxy-key']);
  try {
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: reqHeaders,
    });
    if (res.status === 404) {
      console.info(
        `[D1 GET] ${diagEndpoint} | status=404 | rows=0 | proxyKey=${hasProxyKey ? 'yes' : 'no'}`
      );
      return { ok: true, exists: false, row: null, status: 404 };
    }
    if (!isSuccessHttpStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      const shortErr = (errText || res.statusText || 'HTTP error').replace(/\s+/g, ' ').slice(0, 120);
      console.warn(
        `[D1 GET] ${diagEndpoint} | status=${res.status} | rows=0 | proxyKey=${hasProxyKey ? 'yes' : 'no'} | err=${shortErr}`
      );
      return {
        ok: false,
        exists: false,
        row: null,
        status: res.status,
        error: `D1 proxy HTTP ${res.status}: ${shortErr}`,
      };
    }
    const json = (await res.json().catch(() => null)) as unknown;
    if (json === null || json === undefined) {
      console.info(
        `[D1 GET] ${diagEndpoint} | status=${res.status} | rows=0 | proxyKey=${hasProxyKey ? 'yes' : 'no'}`
      );
      return { ok: true, exists: false, row: null, status: res.status };
    }
    if (typeof json === 'object' && !Array.isArray(json)) {
      const obj = json as { key?: unknown; data?: unknown; updated_at?: unknown };
      if ('data' in obj) {
        const exists = obj.data !== null && obj.data !== undefined;
        console.info(
          `[D1 GET] ${diagEndpoint} | status=${res.status} | rows=${exists ? 1 : 0} | proxyKey=${hasProxyKey ? 'yes' : 'no'}`
        );
        return {
          ok: true,
          exists,
          row: {
            key: typeof obj.key === 'string' && obj.key.trim() ? obj.key.trim() : cleanKey,
            data: parseMaybeJson(obj.data),
            ...(typeof obj.updated_at === 'string' ? { updated_at: obj.updated_at } : {}),
          },
          status: res.status,
        };
      }
    }
    console.info(
      `[D1 GET] ${diagEndpoint} | status=${res.status} | rows=1 | proxyKey=${hasProxyKey ? 'yes' : 'no'}`
    );
    return {
      ok: true,
      exists: true,
      row: { key: cleanKey, data: parseMaybeJson(json) },
      status: res.status,
    };
  } catch (err) {
    const isAbort =
      (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') ||
      (err instanceof Error && /abort|timeout|timed out/i.test(err.message));
    const msg = isAbort
      ? `Timeout (>${Math.round(D1_PROXY_TIMEOUT_MS / 1000)} detik) saat GET ${diagEndpoint}`
      : err instanceof Error
      ? err.message
      : 'Koneksi D1 collection gagal.';
    const shortErr = msg.replace(/\s+/g, ' ').slice(0, 140);
    console.warn(
      `[D1 GET] ${diagEndpoint} | status=ERR | rows=0 | proxyKey=${hasProxyKey ? 'yes' : 'no'} | err=${shortErr}`
    );
    return { ok: false, exists: false, row: null, error: shortErr };
  }
}

/**
 * PUT /api/collections/:key (body: { data }), fallback ke POST bila Worker mengembalikan 405.
 */
export async function saveD1Collection(
  key: string,
  data: unknown,
  options?: { timeoutMs?: number }
): Promise<D1CollectionWriteResult> {
  const cleanKey = (key || '').trim();
  if (!cleanKey) {
    return { ok: false, error: 'Key koleksi kosong.' };
  }
  if (!isD1ProxyConfigured()) {
    return { ok: false, error: 'VITE_PROXY_KEY belum dikonfigurasi.' };
  }

  const timeoutMs =
    typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : D1_PROXY_TIMEOUT_MS;
  const url = `${getD1ProxyBaseUrl()}/api/collections/${encodeURIComponent(cleanKey)}`;
  const body = JSON.stringify({ data });

  for (const method of ['PUT', 'POST'] as const) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          method,
          headers: buildHeaders(true),
          body,
        },
        timeoutMs
      );
      if (isSuccessHttpStatus(res.status)) {
        return { ok: true, status: res.status };
      }
      if (method === 'PUT' && res.status === 405) {
        continue;
      }
      const errText = await res.text().catch(() => res.statusText);
      console.error(
        `[D1 Collections] ${method} gagal (${res.status}) ${url}:`,
        errText || res.statusText
      );
      return {
        ok: false,
        status: res.status,
        error: `D1 proxy HTTP ${res.status}: ${errText || res.statusText}`,
      };
    } catch (err) {
      const isAbort =
        (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') ||
        (err instanceof Error && /abort|timeout|timed out/i.test(err.message));
      const msg = isAbort
        ? 'Koneksi ke server sedang lambat atau waktu tunggu habis.'
        : err instanceof Error && err.message
        ? err.message
        : 'Gagal menyimpan ke D1 collections.';
      console.error(`[D1 Collections] ${method} error ${url}:`, msg);
      return { ok: false, error: msg };
    }
  }
  return { ok: false, error: `D1 proxy menolak PUT/POST untuk koleksi ${cleanKey}.` };
}

// =========================================================================
// PUBLIC API — FCM TOKENS (/api/fcm-tokens)
// =========================================================================

export interface D1FcmTokenRecord {
  token: string;
  fcm_token?: string;
  userId?: string;
  user_id?: string;
  userName?: string;
  nama?: string;
  name?: string;
  role?: string;
  roles?: string[];
  linkedSantriIds?: string[];
  platform?: string;
  updatedAt?: string;
  updated_at?: string;
}

export async function fetchD1FcmTokens(): Promise<{
  ok: boolean;
  tokens: D1FcmTokenRecord[];
  status?: number;
  error?: string;
}> {
  if (!isD1ProxyConfigured()) {
    return { ok: false, tokens: [], error: 'VITE_PROXY_KEY belum dikonfigurasi.' };
  }
  const url = `${getD1ProxyBaseUrl()}/api/fcm-tokens`;
  try {
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: buildHeaders(false),
    });
    if (!isSuccessHttpStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      console.error(
        `[D1 FCM] GET gagal (${res.status}) ${url}:`,
        errText || res.statusText
      );
      return {
        ok: false,
        tokens: [],
        status: res.status,
        error: `D1 proxy HTTP ${res.status}: ${errText || res.statusText}`,
      };
    }
    const json = (await res.json().catch(() => null)) as unknown;
    const rawList = Array.isArray(json)
      ? json
      : json && typeof json === 'object'
      ? Array.isArray((json as { tokens?: unknown }).tokens)
        ? (json as { tokens: unknown[] }).tokens
        : Array.isArray((json as { data?: unknown }).data)
        ? (json as { data: unknown[] }).data
        : Array.isArray((json as { rows?: unknown }).rows)
        ? (json as { rows: unknown[] }).rows
        : []
      : [];
    const tokens = rawList
      .map((item): D1FcmTokenRecord | null => {
        if (typeof item === 'string' && item.trim()) {
          return { token: item.trim(), fcm_token: item.trim() };
        }
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const tok =
          typeof r.token === 'string' && r.token.trim()
            ? r.token.trim()
            : typeof r.fcm_token === 'string' && r.fcm_token.trim()
            ? r.fcm_token.trim()
            : '';
        if (!tok) return null;
        const userId =
          typeof r.userId === 'string' && r.userId.trim()
            ? r.userId.trim()
            : typeof r.user_id === 'string' && r.user_id.trim()
            ? r.user_id.trim()
            : undefined;
        const updatedAt =
          typeof r.updatedAt === 'string' && r.updatedAt.trim()
            ? r.updatedAt.trim()
            : typeof r.updated_at === 'string' && r.updated_at.trim()
            ? r.updated_at.trim()
            : undefined;
        const linkedRaw =
          r.linkedSantriIds ?? r.linked_santri_ids ?? r.linked_santri_ids_json;
        const linked = Array.isArray(linkedRaw)
          ? linkedRaw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          : typeof linkedRaw === 'string' && linkedRaw.trim()
          ? (() => {
              try {
                const parsed = JSON.parse(linkedRaw) as unknown;
                return Array.isArray(parsed)
                  ? parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
                  : [];
              } catch {
                return linkedRaw.split(',').map((s) => s.trim()).filter(Boolean);
              }
            })()
          : undefined;
        const rolesRaw = r.roles ?? r.roles_json;
        const parsedRoles = Array.isArray(rolesRaw)
          ? rolesRaw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          : typeof rolesRaw === 'string' && rolesRaw.trim()
          ? (() => {
              try {
                const parsed = JSON.parse(rolesRaw) as unknown;
                return Array.isArray(parsed)
                  ? parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
                  : [];
              } catch {
                return rolesRaw.split(',').map((s) => s.trim()).filter(Boolean);
              }
            })()
          : [];
        const normalizedPrimaryRole =
          normalizeRoleAlias(r.role) ??
          normalizeRoleAliasList(parsedRoles)[0] ??
          (typeof r.role === 'string' ? r.role.trim().toLowerCase() : '');
        const normalizedRoles = normalizeRoleAliasList([
          ...(normalizedPrimaryRole ? [normalizedPrimaryRole] : []),
          ...parsedRoles,
        ]);
        return {
          ...(r as unknown as D1FcmTokenRecord),
          token: tok,
          fcm_token: tok,
          ...(normalizedPrimaryRole ? { role: normalizedPrimaryRole } : {}),
          ...(userId ? { userId, user_id: userId } : {}),
          ...(updatedAt ? { updatedAt, updated_at: updatedAt } : {}),
          ...(linked ? { linkedSantriIds: linked } : {}),
          ...(normalizedRoles.length > 0 ? { roles: normalizedRoles } : {}),
        };
      })
      .filter((t): t is D1FcmTokenRecord => t !== null);
    return { ok: true, tokens, status: res.status };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Koneksi D1 fcm-tokens gagal.';
    console.error(`[D1 FCM] GET error ${url}:`, msg);
    return { ok: false, tokens: [], error: msg };
  }
}

export async function upsertD1FcmToken(
  record: D1FcmTokenRecord
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const cleanToken = (record.token || record.fcm_token || '').trim();
  if (!cleanToken) {
    return { ok: false, error: 'Token FCM kosong.' };
  }
  if (!isD1ProxyConfigured()) {
    return { ok: false, error: 'VITE_PROXY_KEY belum dikonfigurasi.' };
  }
  const url = `${getD1ProxyBaseUrl()}/api/fcm-tokens`;
  const userId = (record.userId || record.user_id || '').trim();
  const updatedAt = (record.updatedAt || record.updated_at || new Date().toISOString()).trim();
  const normalizedRolesList = normalizeRoleAliasList([
    ...(record.role ? [record.role] : []),
    ...(Array.isArray(record.roles) ? record.roles : []),
  ]);
  const normalizedRole =
    normalizeRoleAlias(record.role) ??
    normalizedRolesList[0] ??
    (record.role ?? '').trim().toLowerCase();
  const finalRoles =
    normalizedRolesList.length > 0
      ? normalizedRolesList
      : normalizedRole
      ? [normalizedRole]
      : [];
  const payload = {
    token: cleanToken,
    fcm_token: cleanToken,
    userId,
    user_id: userId,
    userName: record.userName ?? record.nama ?? record.name ?? '',
    nama: record.nama ?? record.userName ?? record.name ?? '',
    name: record.name ?? record.userName ?? record.nama ?? '',
    role: normalizedRole,
    roles: finalRoles,
    linkedSantriIds: Array.isArray(record.linkedSantriIds) ? record.linkedSantriIds : [],
    platform: record.platform ?? 'web-fcm',
    updatedAt,
    updated_at: updatedAt,
  };
  try {
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: buildHeaders(true),
      body: JSON.stringify(payload),
    });
    if (!isSuccessHttpStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      console.error(
        `[D1 FCM] POST gagal (${res.status}) ${url}:`,
        errText || res.statusText
      );
      return {
        ok: false,
        status: res.status,
        error: `D1 proxy HTTP ${res.status}: ${errText || res.statusText}`,
      };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menyimpan token FCM ke D1.';
    console.error(`[D1 FCM] POST error ${url}:`, msg);
    return { ok: false, error: msg };
  }
}

export async function deleteD1FcmToken(
  token: string
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const cleanToken = (token || '').trim();
  if (!cleanToken) {
    return { ok: false, error: 'Token FCM kosong.' };
  }
  if (!isD1ProxyConfigured()) {
    return { ok: false, error: 'VITE_PROXY_KEY belum dikonfigurasi.' };
  }
  const url = `${getD1ProxyBaseUrl()}/api/fcm-tokens?token=${encodeURIComponent(cleanToken)}`;
  try {
    const res = await fetchWithTimeout(url, {
      method: 'DELETE',
      headers: buildHeaders(true),
      body: JSON.stringify({ token: cleanToken }),
    });
    if (!isSuccessHttpStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      console.error(
        `[D1 FCM] DELETE gagal (${res.status}) ${url}:`,
        errText || res.statusText
      );
      return {
        ok: false,
        status: res.status,
        error: `D1 proxy HTTP ${res.status}: ${errText || res.statusText}`,
      };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menghapus token FCM di D1.';
    console.error(`[D1 FCM] DELETE error ${url}:`, msg);
    return { ok: false, error: msg };
  }
}

// =========================================================================
// PUBLIC API — SYNC VERSIONS & LIVE RETURN VERIFICATION
// =========================================================================

export interface D1SyncVersionEntry {
  version: number;
  updated_at: string;
}

export interface D1SyncVersionsResult {
  ok: boolean;
  supported: boolean;
  versions: Record<string, D1SyncVersionEntry>;
  serverTime?: string;
  status?: number;
  error?: string;
}

/**
 * GET /api/sync/versions
 * Mengecek versi modul secara ringan agar perangkat lain hanya menarik ulang modul yang berubah.
 * Fail-safe: bila Worker eksternal belum memasang route ini (HTTP 404/405), mengembalikan `supported: false` tanpa error.
 */
export async function fetchD1SyncVersions(): Promise<D1SyncVersionsResult> {
  if (!isD1ProxyConfigured()) {
    return { ok: false, supported: false, versions: {}, error: 'VITE_PROXY_KEY belum dikonfigurasi.' };
  }
  const url = `${getD1ProxyBaseUrl()}/api/sync/versions`;
  try {
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: buildHeaders(false),
    });
    if (res.status === 404 || res.status === 405) {
      return { ok: false, supported: false, versions: {}, status: res.status };
    }
    if (!isSuccessHttpStatus(res.status)) {
      return {
        ok: false,
        supported: true,
        versions: {},
        status: res.status,
        error: `HTTP ${res.status}`,
      };
    }
    const json = (await res.json().catch(() => null)) as
      | { ok?: boolean; server_time?: string; versions?: Record<string, unknown> }
      | null;
    const rawVersions = json && typeof json === 'object' && json.versions && typeof json.versions === 'object'
      ? json.versions
      : {};
    const versions: Record<string, D1SyncVersionEntry> = {};
    for (const [mod, entry] of Object.entries(rawVersions)) {
      if (entry && typeof entry === 'object') {
        const rec = entry as { version?: unknown; updated_at?: unknown };
        versions[mod] = {
          version: Number(rec.version) || 0,
          updated_at: typeof rec.updated_at === 'string' ? rec.updated_at : '',
        };
      } else if (typeof entry === 'number' || typeof entry === 'string') {
        versions[mod] = {
          version: Number(entry) || 0,
          updated_at: typeof entry === 'string' ? entry : '',
        };
      }
    }
    return {
      ok: true,
      supported: true,
      versions,
      serverTime: typeof json?.server_time === 'string' ? json.server_time : undefined,
      status: res.status,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal memeriksa versi sinkronisasi D1.';
    return { ok: false, supported: true, versions: {}, error: msg };
  }
}

export interface D1PulanganReturnCheckResult {
  checked: boolean;
  found: boolean;
  returned: boolean;
  status?: string;
  waktuKembaliAktual?: string | null;
  row?: Record<string, unknown>;
  error?: string;
}

/**
 * Memverifikasi langsung ke Cloudflare D1 (`GET /api/pulangan` dengan forceRefresh=true)
 * apakah tiket izin benar-benar sudah berstatus kembali sebelum mengunci HTTP 409 / UI.
 */
export async function verifyPulanganReturnedInD1(
  permitId: string
): Promise<D1PulanganReturnCheckResult> {
  const cleanId = (permitId || '').trim();
  if (!cleanId || !isD1ProxyConfigured()) {
    return { checked: false, found: false, returned: false, error: 'D1 tidak aktif atau ID kosong.' };
  }
  try {
    const res = await fetchAllPulanganD1Pages<Record<string, unknown>>({
      forceRefresh: true,
    });
    if (!res.ok) {
      return {
        checked: false,
        found: false,
        returned: false,
        error: res.error || 'Gagal membaca data pulangan dari D1.',
      };
    }
    const row = res.data.find((item) => {
      const id = String(item.id ?? '').trim();
      const kode = String(item.kodeIzin ?? item.kode_izin ?? '').trim();
      return id === cleanId || (kode && kode === cleanId);
    });
    if (!row) {
      return { checked: true, found: false, returned: false };
    }
    const status = String(row.status ?? '').trim().toLowerCase();
    const waktuKembaliRaw = row.waktuKembaliAktual ?? row.waktu_kembali_aktual ?? null;
    const waktuKembaliAktual =
      typeof waktuKembaliRaw === 'string' && waktuKembaliRaw.trim()
        ? waktuKembaliRaw.trim()
        : null;
    const returned =
      status === 'kembali_tepat_waktu' ||
      status === 'kembali_terlambat' ||
      status === 'kembali' ||
      Boolean(waktuKembaliAktual);
    return {
      checked: true,
      found: true,
      returned,
      status,
      waktuKembaliAktual,
      row,
    };
  } catch (err) {
    return {
      checked: false,
      found: false,
      returned: false,
      error: err instanceof Error ? err.message : 'Gagal memverifikasi status kembali di D1.',
    };
  }
}
