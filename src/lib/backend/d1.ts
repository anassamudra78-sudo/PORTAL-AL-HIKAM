/**
 * Adapter ringan Cloudflare D1 (kompatibel SQLite / Turso) khusus tabel `laporan_liburan`.
 * Mengacu pada skema `db/d1/schema.sql`:
 *   laporan_liburan (id, santri_id, tanggal, item_key, status, updated_at, source)
 *   UNIQUE (santri_id, tanggal, item_key)
 *
 * Fail-safe: jika binding D1 atau URL proxy belum tersedia, seluruh fungsi langsung
 * mengembalikan status non-aktif tanpa melempar error dan tanpa memblokir UI.
 */

import {
  getD1ProxyBaseUrl,
  getD1ProxyKey,
  isD1ProxyConfigured,
} from '../../services/d1Client';

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; success?: boolean }>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface D1LaporanLiburanRow {
  id: string;
  santri_id: string;
  tanggal: string; // YYYY-MM-DD
  item_key: string;
  status: 'sudah' | 'belum';
  updated_at: string;
  source: string;
  catatan?: string | null;
}

export interface D1ReadResult<T> {
  ok: boolean;
  available: boolean;
  rows: T[];
  possiblyTruncated?: boolean;
  error?: string;
}

export interface D1WriteResult {
  ok: boolean;
  available: boolean;
  error?: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const D1_TIMEOUT_MS = 10_000;
const D1_LAPORAN_PAGE_LIMIT = 1_000;
const D1_LAPORAN_MAX_PAGES = 20;
const D1_SUSPECTED_DEFAULT_LIMITS = new Set([50, 100, 200, 250, 500, D1_LAPORAN_PAGE_LIMIT]);

function isSuccessHttpStatus(status: number): boolean {
  return status === 200 || status === 201;
}

const SQL_SELECT_BY_TANGGAL =
  'SELECT id, santri_id, tanggal, item_key, status, updated_at, source FROM laporan_liburan WHERE tanggal = ?';
const SQL_SELECT_BY_TANGGAL_AND_SANTRI =
  'SELECT id, santri_id, tanggal, item_key, status, updated_at, source FROM laporan_liburan WHERE tanggal = ? AND santri_id = ?';
const SQL_UPSERT_LAPORAN_ITEM =
  'INSERT INTO laporan_liburan (id, santri_id, tanggal, item_key, status, updated_at, source) ' +
  'VALUES (?, ?, ?, ?, ?, ?, ?) ' +
  'ON CONFLICT(santri_id, tanggal, item_key) DO UPDATE SET ' +
  'status = excluded.status, updated_at = excluded.updated_at, source = excluded.source';

let injectedD1Binding: D1DatabaseLike | null = null;

/**
 * Mendaftarkan binding native Cloudflare D1 (mis. `env.DB` di Workers / Pages Functions).
 */
export function setD1DatabaseBinding(db: D1DatabaseLike | null): void {
  injectedD1Binding = db;
}

function resolveNativeD1Binding(): D1DatabaseLike | null {
  if (injectedD1Binding && typeof injectedD1Binding.prepare === 'function') {
    return injectedD1Binding;
  }
  const g = globalThis as { __ALHIKAM_D1__?: unknown; DB?: unknown };
  for (const candidate of [g.__ALHIKAM_D1__, g.DB]) {
    if (
      candidate &&
      typeof candidate === 'object' &&
      typeof (candidate as D1DatabaseLike).prepare === 'function'
    ) {
      return candidate as D1DatabaseLike;
    }
  }
  return null;
}

function resolveD1WorkerUrl(): string {
  const fromVite =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_D1_WORKER_URL as string | undefined)
      : undefined;
  const fromProcess =
    typeof process !== 'undefined' && process.env ? process.env.D1_WORKER_URL : undefined;
  const raw = (fromProcess || fromVite || '').trim().replace(/\/+$/, '');
  if (raw && raw !== 'undefined' && raw !== 'null') {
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
      // Fall back to unified D1 proxy
    }
  }
  if (isD1ProxyConfigured()) {
    return getD1ProxyBaseUrl();
  }
  return '';
}

function buildD1ProxyHeaders(hasJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {};
  const proxyKey = getD1ProxyKey();
  if (proxyKey) {
    headers['x-proxy-key'] = proxyKey;
  }
  if (hasJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  // Token privat tambahan hanya dibaca di sisi server (process.env), tidak pernah dari bundle browser.
  if (typeof window === 'undefined' && typeof process !== 'undefined' && process.env?.D1_WORKER_TOKEN) {
    headers.Authorization = `Bearer ${process.env.D1_WORKER_TOKEN.trim()}`;
  }
  return headers;
}

async function fetchD1WithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const originStack = new Error('d1.fetchD1WithTimeout origin').stack;
  const timer = controller
    ? setTimeout(() => {
        console.warn('[D1 ABORT]', {
          method: (init.method ?? 'GET').toUpperCase(),
          url,
          timeoutMs: D1_TIMEOUT_MS,
          originStack,
          abortStack: new Error('d1.controller.abort').stack,
        });
        controller.abort();
      }, D1_TIMEOUT_MS)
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

function normalizeD1Date(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function normalizeD1Status(raw: unknown): 'sudah' | 'belum' {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === 'sudah' || lower === 'selesai' || lower === 'done' || lower === '1' || lower === 'true') {
      return 'sudah';
    }
  }
  if (raw === 1 || raw === true) return 'sudah';
  return 'belum';
}

function stringifyPreservingLeadingZeros(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return '';
}

function extractRawD1Rows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  for (const field of ['rows', 'results', 'data', 'items', 'records']) {
    const candidate = obj[field];
    if (Array.isArray(candidate)) return candidate;
    if (candidate && typeof candidate === 'object') {
      const nested = extractRawD1Rows(candidate);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

function normalizeD1Row(raw: unknown): D1LaporanLiburanRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const santri_id = stringifyPreservingLeadingZeros(r.santri_id ?? r.santriId ?? r.nis);
  const tanggal = normalizeD1Date(r.tanggal ?? r.date ?? r.tgl);
  const item_key = stringifyPreservingLeadingZeros(
    r.item_key ?? r.itemKey ?? r.kegiatan_id ?? r.kegiatanId
  );
  const status = normalizeD1Status(r.status);
  const rawUpdatedAt = r.updated_at ?? r.updatedAt ?? r.waktu_pengisian ?? r.waktuPengisian ?? r.ts;
  const updated_at =
    typeof rawUpdatedAt === 'string' && rawUpdatedAt.trim()
      ? rawUpdatedAt.trim()
      : new Date().toISOString();
  const rawSource = r.source ?? r.sumber;
  const source = typeof rawSource === 'string' && rawSource.trim() ? rawSource.trim() : 'portal';
  if (!santri_id || !DATE_RE.test(tanggal) || !item_key) {
    return null;
  }
  const rawId = stringifyPreservingLeadingZeros(r.id);
  const id = rawId || `${santri_id}::${tanggal}::${item_key}`;
  const rawCatatan = r.catatan ?? r.note ?? r.keterangan;
  const catatan =
    typeof rawCatatan === 'string' && rawCatatan.trim()
      ? rawCatatan.trim()
      : null;
  return {
    id,
    santri_id,
    tanggal,
    item_key,
    status,
    updated_at,
    source,
    ...(catatan ? { catatan } : {}),
  };
}

export function isD1Available(): boolean {
  return Boolean(resolveNativeD1Binding() || resolveD1WorkerUrl());
}

/**
 * Membaca baris `laporan_liburan` terfilter menurut `tanggal` (YYYY-MM-DD) dan opsional `santriId`.
 * Fail-safe: tidak pernah melempar error.
 */
export async function getByTanggalAndSantri(
  tanggal: string,
  santriId?: string
): Promise<D1ReadResult<D1LaporanLiburanRow>> {
  const cleanTanggal = normalizeD1Date(tanggal);
  const cleanSantriId = (santriId || '').trim();

  if (!DATE_RE.test(cleanTanggal)) {
    return { ok: false, available: isD1Available(), rows: [], error: 'Format tanggal tidak valid.' };
  }

  const nativeDb = resolveNativeD1Binding();
  if (nativeDb) {
    try {
      const stmt = cleanSantriId
        ? nativeDb.prepare(SQL_SELECT_BY_TANGGAL_AND_SANTRI).bind(cleanTanggal, cleanSantriId)
        : nativeDb.prepare(SQL_SELECT_BY_TANGGAL).bind(cleanTanggal);
      const res = await stmt.all<Record<string, unknown>>();
      const rows = Array.isArray(res?.results)
        ? res.results.map(normalizeD1Row).filter((r): r is D1LaporanLiburanRow => r !== null)
        : [];
      return { ok: true, available: true, rows };
    } catch (err) {
      return {
        ok: false,
        available: true,
        rows: [],
        error: err instanceof Error ? err.message : 'Gagal membaca laporan_liburan dari D1.',
      };
    }
  }

  const workerUrl = resolveD1WorkerUrl();
  const baseParams = new URLSearchParams({ tanggal: cleanTanggal });
  if (cleanSantriId) {
    baseParams.set('santri_id', cleanSantriId);
  }
  const diagEndpoint = `/api/laporan-liburan?${baseParams.toString()}`;
  if (!workerUrl) {
    console.warn(
      `[D1 GET] ${diagEndpoint} | status=SKIP | rows=0 | proxyKey=${Boolean(getD1ProxyKey()) ? 'yes' : 'no'} | err=D1_WORKER_URL/VITE_PROXY_KEY belum terkonfigurasi`
    );
    return {
      ok: false,
      available: false,
      rows: [],
      possiblyTruncated: true,
      error: 'D1 proxy belum terkonfigurasi.',
    };
  }

  const reqHeaders = buildD1ProxyHeaders(false);
  const hasProxyKey = Boolean(reqHeaders['x-proxy-key']);

  const deduped = new Map<string, D1LaporanLiburanRow>();
  const mergeRow = (row: D1LaporanLiburanRow): boolean => {
    const key = `${row.santri_id}::${row.tanggal}::${row.item_key}`;
    const prev = deduped.get(key);
    if (!prev) {
      deduped.set(key, row);
      return true;
    }
    // Aturan mutlak: status 'sudah' tidak boleh ditimpa menjadi 'belum'
    if (prev.status === 'sudah' && row.status !== 'sudah') {
      return false;
    }
    if (row.status === 'sudah' && prev.status !== 'sudah') {
      deduped.set(key, row);
      return false;
    }
    const prevMs = Date.parse(prev.updated_at);
    const nextMs = Date.parse(row.updated_at);
    if (Number.isFinite(nextMs) && (!Number.isFinite(prevMs) || nextMs >= prevMs)) {
      deduped.set(key, row);
    }
    return false;
  };

  let offset = 0;
  let pagesFetched = 0;
  let lastStatus = 0;
  let possiblyTruncated = false;
  let usePaginationParams = true;

  try {
    for (let page = 0; page < D1_LAPORAN_MAX_PAGES; page++) {
      const pageParams = new URLSearchParams(baseParams);
      if (usePaginationParams) {
        pageParams.set('limit', String(D1_LAPORAN_PAGE_LIMIT));
        pageParams.set('offset', String(offset));
      }
      const pageEndpoint = `/api/laporan-liburan?${pageParams.toString()}`;
      const url = `${workerUrl}${pageEndpoint}`;

      const res = await fetchD1WithTimeout(url, {
        method: 'GET',
        headers: reqHeaders,
      });
      lastStatus = res.status;

      // Fallback aman bila worker menolak query limit/offset dengan HTTP 400
      if (page === 0 && res.status === 400 && usePaginationParams) {
        usePaginationParams = false;
        page -= 1;
        continue;
      }

      if (!isSuccessHttpStatus(res.status)) {
        const errText = await res.text().catch(() => res.statusText);
        const shortErr = (errText || res.statusText || 'HTTP error')
          .replace(/\s+/g, ' ')
          .slice(0, 120);
        console.warn(
          `[D1 GET] ${pageEndpoint} | status=${res.status} | rows=${deduped.size} | pages=${pagesFetched} | proxyKey=${hasProxyKey ? 'yes' : 'no'} | err=${shortErr}`
        );
        if (deduped.size > 0) {
          possiblyTruncated = true;
          break;
        }
        return {
          ok: false,
          available: true,
          rows: [],
          possiblyTruncated: true,
          error: `D1 HTTP ${res.status}: ${shortErr}`,
        };
      }

      pagesFetched += 1;
      const payload = await res.json().catch(() => null);
      const rawList = extractRawD1Rows(payload);
      let addedNew = 0;
      for (const item of rawList) {
        const normalized = normalizeD1Row(item);
        if (normalized && mergeRow(normalized)) {
          addedNew += 1;
        }
      }

      const payloadObj =
        payload && typeof payload === 'object' && !Array.isArray(payload)
          ? (payload as {
              hasMore?: unknown;
              has_more?: unknown;
              total?: unknown;
              limit?: unknown;
            })
          : null;
      const hasMoreFlag = payloadObj?.hasMore === true || payloadObj?.has_more === true;
      const reportedTotal =
        typeof payloadObj?.total === 'number' && Number.isFinite(payloadObj.total)
          ? payloadObj.total
          : null;
      const reportedLimit =
        typeof payloadObj?.limit === 'number' && Number.isFinite(payloadObj.limit) && payloadObj.limit > 0
          ? payloadObj.limit
          : null;
      const hitReportedLimit =
        reportedLimit !== null && rawList.length >= reportedLimit;
      const shortOfReportedTotal =
        reportedTotal !== null && deduped.size < reportedTotal;

      if (rawList.length === 0) {
        if (shortOfReportedTotal) {
          possiblyTruncated = true;
        }
        break;
      }

      if (!usePaginationParams) {
        if (
          hasMoreFlag ||
          hitReportedLimit ||
          shortOfReportedTotal ||
          D1_SUSPECTED_DEFAULT_LIMITS.has(rawList.length)
        ) {
          possiblyTruncated = true;
        }
        break;
      }

      const shouldProbeNext =
        hasMoreFlag ||
        hitReportedLimit ||
        shortOfReportedTotal ||
        D1_SUSPECTED_DEFAULT_LIMITS.has(rawList.length);
      if (!shouldProbeNext) {
        break;
      }

      if (addedNew === 0) {
        // Worker mengembalikan baris yang sama (offset diabaikan), hentikan agar tidak loop.
        possiblyTruncated = true;
        break;
      }

      if (page === D1_LAPORAN_MAX_PAGES - 1) {
        possiblyTruncated = true;
        break;
      }

      offset += rawList.length;
    }

    const rows = Array.from(deduped.values());
    const truncHint = possiblyTruncated ? ' | hint=possibly_truncated' : '';
    console.info(
      `[D1 GET] ${diagEndpoint} | status=${lastStatus} | rows=${rows.length} | pages=${pagesFetched} | proxyKey=${hasProxyKey ? 'yes' : 'no'}${truncHint}`
    );
    return { ok: true, available: true, rows, possiblyTruncated };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Koneksi D1 gagal.';
    const shortErr = msg.replace(/\s+/g, ' ').slice(0, 120);
    const partialRows = Array.from(deduped.values());
    console.warn(
      `[D1 GET] ${diagEndpoint} | status=ERR | rows=${partialRows.length} | pages=${pagesFetched} | proxyKey=${hasProxyKey ? 'yes' : 'no'} | err=${shortErr}`
    );
    if (partialRows.length > 0) {
      return {
        ok: true,
        available: true,
        rows: partialRows,
        possiblyTruncated: true,
        error: shortErr,
      };
    }
    return {
      ok: false,
      available: true,
      rows: [],
      possiblyTruncated: true,
      error: shortErr,
    };
  }
}

/**
 * Menyimpan atau memperbarui 1 item pada tabel `laporan_liburan` secara idempoten
 * berdasarkan constraint UNIQUE(santri_id, tanggal, item_key).
 * Fail-safe: tidak pernah melempar error.
 */
export async function upsertLaporanItem(row: D1LaporanLiburanRow): Promise<D1WriteResult> {
  const normalized = normalizeD1Row(row);
  if (!normalized) {
    return { ok: false, available: isD1Available(), error: 'Payload laporan_liburan D1 tidak valid.' };
  }

  const nativeDb = resolveNativeD1Binding();
  if (nativeDb) {
    try {
      await nativeDb
        .prepare(SQL_UPSERT_LAPORAN_ITEM)
        .bind(
          normalized.id,
          normalized.santri_id,
          normalized.tanggal,
          normalized.item_key,
          normalized.status,
          normalized.updated_at,
          normalized.source
        )
        .run();
      return { ok: true, available: true };
    } catch (err) {
      return {
        ok: false,
        available: true,
        error: err instanceof Error ? err.message : 'Gagal upsert laporan_liburan ke D1.',
      };
    }
  }

  const workerUrl = resolveD1WorkerUrl();
  if (!workerUrl) {
    return { ok: false, available: false };
  }

  const url = `${workerUrl}/api/laporan-liburan`;
  try {
    const res = await fetchD1WithTimeout(url, {
      method: 'POST',
      headers: buildD1ProxyHeaders(true),
      body: JSON.stringify(normalized),
    });
    if (!isSuccessHttpStatus(res.status)) {
      const errText = await res.text().catch(() => res.statusText);
      console.error(
        `[D1 laporan_liburan] POST gagal (${res.status}) ${url}:`,
        errText || res.statusText
      );
      return {
        ok: false,
        available: true,
        error: `D1 HTTP ${res.status}: ${errText || res.statusText}`,
      };
    }
    return { ok: true, available: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal mengirim upsert ke D1.';
    console.error(`[D1 laporan_liburan] POST error ${url}:`, msg);
    return {
      ok: false,
      available: true,
      error: msg,
    };
  }
}
