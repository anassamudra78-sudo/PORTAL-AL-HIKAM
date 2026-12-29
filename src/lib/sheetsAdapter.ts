import type { AuditLogRecord } from '../shared/types';
import {
  enqueueSheetHolidayRetry,
  markSheetHolidaySynced,
  type SheetRetryPayload,
} from './liburanWriteRetryQueue';

export type SheetsLogCollection =
  | 'audit_logs'
  | 'holiday_logs'
  | 'attendance_logs'
  | 'permissions_logs';

export interface AuditSheetPayload {
  id: string;
  ts: string;
  actor: string;
  role: string;
  action: string;
  key: string;
  meta_json: string;
}

export interface SheetsCanonicalLogInput {
  id: string;
  ts?: string;
  actor?: string;
  role?: string;
  action: string;
  key: string;
  meta?: Record<string, unknown>;
  meta_json?: string;
}

export interface SheetsAuditOptions {
  key?: string;
  meta?: Record<string, unknown>;
}

interface SheetsConfig {
  url: string;
  token?: string;
}

/**
 * Flag transisi jembatan rekonsiliasi Google Sheets `holiday_logs`.
 * Ubah ke `false` (atau set `VITE_ENABLE_SHEET_FALLBACK=false`) setelah masa liburan
 * selesai dan LIMIT di worker `alhikam-d1-proxy` sudah stabil penuh.
 */
export const ENABLE_SHEET_FALLBACK = true;

export function isSheetFallbackEnabled(): boolean {
  if (!ENABLE_SHEET_FALLBACK) return false;
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      const raw = String(import.meta.env.VITE_ENABLE_SHEET_FALLBACK ?? '')
        .trim()
        .toLowerCase();
      if (raw === 'false' || raw === '0' || raw === 'off') {
        return false;
      }
    }
  } catch {
    // Abaikan jika import.meta tidak tersedia
  }
  try {
    if (typeof process !== 'undefined' && process.env) {
      const raw = String(process.env.ENABLE_SHEET_FALLBACK ?? '')
        .trim()
        .toLowerCase();
      if (raw === 'false' || raw === '0' || raw === 'off') {
        return false;
      }
    }
  } catch {
    // Abaikan
  }
  return true;
}

const SHEETS_REQUEST_TIMEOUT_MS = 6_000;
const HOLIDAY_SHEET_CACHE_PREFIX = 'alhikam_holiday_sheet_cache_v1:';
const HOLIDAY_SHEET_CACHE_TTL_MS = 30_000; // Cooldown normal 30 detik agar hemat kuota Apps Script
const HOLIDAY_SHEET_FORCE_COOLDOWN_MS = 5_000; // Anti-spam minimum 5 detik meski tombol Segarkan diklik berulang
const HOLIDAY_SHEET_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_STRING_LENGTH = 1_000;
const MAX_META_JSON_LENGTH = 8_000;
const MAX_SENT_LOG_IDS = 1_000;

const sentSheetLogIds = new Set<string>();
let hasWarnedFailure = false;

function readEnvValue(key: 'VITE_SHEETS_WEBAPP_URL' | 'VITE_SHEETS_TOKEN'): string {
  try {
    if (typeof import.meta === 'undefined' || !import.meta.env) {
      return '';
    }
    const raw = import.meta.env[key];
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function getSheetsConfig(): SheetsConfig | null {
  const url = readEnvValue('VITE_SHEETS_WEBAPP_URL');
  if (!url || !isValidHttpUrl(url)) {
    return null;
  }
  const token = readEnvValue('VITE_SHEETS_TOKEN');
  return token ? { url, token } : { url };
}

export function isSheetsLoggingEnabled(): boolean {
  return getSheetsConfig() !== null;
}

function sanitizeStringField(value: unknown, maxLength = MAX_STRING_LENGTH): string {
  if (typeof value !== 'string') {
    if (value === null || value === undefined) return '';
    return String(value).slice(0, maxLength);
  }

  let sanitized = value
    // Strip embedded base64 images / data URIs
    .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=_-]+/gi, '[redacted-image]')
    .replace(/data:[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=_-]+/gi, '[redacted-base64]')
    // Strip session tokens, bearer tokens, JWTs, and Supabase keys
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\bahks\.[A-Za-z0-9._-]+\b/gi, '[redacted-session]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*\b/g, '[redacted-jwt]')
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9._-]+\b/gi, '[redacted-key]')
    // Redact sensitive key=value or key: value fragments
    .replace(
      /\b(password|passwordHash|passcode|sessionToken|refreshToken|accessToken|token|secret|kodeAktivasi|kodePersetujuan|otp)\b\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;|]+)/gi,
      '$1=[redacted]'
    );

  if (sanitized.length > maxLength) {
    sanitized = `${sanitized.slice(0, maxLength)}...`;
  }
  return sanitized;
}

function isSensitiveKey(key: string): boolean {
  const lowerKey = key.toLowerCase();
  return (
    lowerKey.includes('password') ||
    lowerKey.includes('passcode') ||
    lowerKey.includes('secret') ||
    lowerKey.includes('token') ||
    lowerKey.includes('kodeaktivasi') ||
    lowerKey.includes('kodepersetujuan') ||
    lowerKey.includes('foto') ||
    lowerKey.includes('photo') ||
    lowerKey.includes('avatar') ||
    lowerKey.includes('base64')
  );
}

function sanitizePayloadValue(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet()
): unknown {
  if (depth > 4) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') {
    return Number.isFinite(value) || typeof value === 'boolean' ? value : String(value);
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return sanitizeStringField(value);
  if (value instanceof Error) {
    return sanitizeStringField(value.message || value.name);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  }
  if (typeof value !== 'object') {
    return '';
  }

  if (seen.has(value)) {
    return '[circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizePayloadValue(item, depth + 1, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(k) || v === undefined) {
      continue;
    }
    out[k] = sanitizePayloadValue(v, depth + 1, seen);
  }
  return out;
}

export function safeStringifyMeta(value: unknown, maxLength = MAX_META_JSON_LENGTH): string {
  try {
    const sanitized =
      typeof value === 'string'
        ? (() => {
            const trimmed = value.trim();
            if (!trimmed) return {};
            try {
              return sanitizePayloadValue(JSON.parse(trimmed));
            } catch {
              return { raw: sanitizeStringField(trimmed, MAX_STRING_LENGTH) };
            }
          })()
        : sanitizePayloadValue(value ?? {});

    const json = JSON.stringify(sanitized ?? {});
    if (typeof json !== 'string') return '{}';
    if (json.length <= maxLength) return json;

    return JSON.stringify({
      truncated: true,
      originalLength: json.length,
      preview: json.slice(0, Math.max(0, maxLength - 80)),
    });
  } catch {
    return JSON.stringify({ serializationError: true });
  }
}

export function sanitizeAuditLogForSheets(entry: AuditLogRecord): AuditLogRecord {
  return {
    id: sanitizeStringField(entry.id, 120),
    waktu: sanitizeStringField(entry.waktu, 80),
    aksi: sanitizeStringField(entry.aksi, 160),
    kategori: entry.kategori,
    aktorId: sanitizeStringField(entry.aktorId, 120),
    aktorNama: sanitizeStringField(entry.aktorNama, 180),
    aktorRole: entry.aktorRole,
    target: sanitizeStringField(entry.target, 300),
    detail: sanitizeStringField(entry.detail, MAX_STRING_LENGTH),
    status: entry.status,
  };
}

export function mapAuditLogToSheetPayload(
  entry: AuditLogRecord,
  options?: SheetsAuditOptions
): AuditSheetPayload {
  const clean = sanitizeAuditLogForSheets(entry);
  const explicitKey =
    options?.key && typeof options.key === 'string' ? sanitizeStringField(options.key, 300) : '';
  const fallbackKey = sanitizeStringField(
    clean.target || `${clean.kategori}:${clean.aksi}` || clean.id,
    300
  );

  const metaObject: Record<string, unknown> = {
    kategori: clean.kategori,
    aktorId: clean.aktorId,
    target: clean.target,
    detail: clean.detail,
    status: clean.status,
  };

  if (options?.meta && typeof options.meta === 'object') {
    for (const [k, v] of Object.entries(options.meta)) {
      if (isSensitiveKey(k) || v === undefined) continue;
      metaObject[k] = v;
    }
  }

  return {
    id: clean.id,
    ts: clean.waktu || new Date().toISOString(),
    actor: clean.aktorNama || clean.aktorId || 'sistem',
    role: clean.aktorRole || 'sistem',
    action: clean.aksi || clean.kategori || 'AUDIT',
    key: explicitKey || fallbackKey,
    meta_json: safeStringifyMeta(metaObject),
  };
}

export function mapCanonicalSheetPayload(input: SheetsCanonicalLogInput): AuditSheetPayload {
  const id = sanitizeStringField(input.id, 120);
  const ts = sanitizeStringField(input.ts, 80) || new Date().toISOString();
  const actor = sanitizeStringField(input.actor || 'sistem', 180) || 'sistem';
  const role = sanitizeStringField(input.role || 'sistem', 60) || 'sistem';
  const action = sanitizeStringField(input.action || 'LOG', 160) || 'LOG';
  const key = sanitizeStringField(input.key || id, 300) || id;

  const metaSource =
    input.meta !== undefined
      ? input.meta
      : input.meta_json !== undefined
      ? input.meta_json
      : {};

  return {
    id,
    ts,
    actor,
    role,
    action,
    key,
    meta_json: safeStringifyMeta(metaSource),
  };
}

function recordSentLogId(collection: SheetsLogCollection, id: string): boolean {
  if (!id) return false;
  const dedupeKey = `${collection}:${id}`;
  if (sentSheetLogIds.has(dedupeKey)) return false;
  sentSheetLogIds.add(dedupeKey);
  if (sentSheetLogIds.size > MAX_SENT_LOG_IDS) {
    const oldest = sentSheetLogIds.values().next().value;
    if (oldest !== undefined) {
      sentSheetLogIds.delete(oldest);
    }
  }
  return true;
}

export function appendSheetLog(
  collection: SheetsLogCollection,
  payload: Record<string, unknown>
): void {
  const config = getSheetsConfig();
  if (!config || typeof fetch !== 'function') {
    return;
  }

  const sanitizedPayload = sanitizePayloadValue(payload) as Record<string, unknown>;
  if ('meta_json' in sanitizedPayload) {
    sanitizedPayload.meta_json = safeStringifyMeta(payload.meta_json);
  } else if ('meta' in sanitizedPayload) {
    sanitizedPayload.meta_json = safeStringifyMeta(payload.meta);
    delete sanitizedPayload.meta;
  }

  const bodyObject: Record<string, unknown> = {
    action: 'append',
    collection,
    payload: sanitizedPayload,
  };
  if (config.token) {
    bodyObject.token = config.token;
  }

  let body: string;
  try {
    body = JSON.stringify(bodyObject);
  } catch {
    return;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller !== null
      ? globalThis.setTimeout(() => {
          controller.abort();
        }, SHEETS_REQUEST_TIMEOUT_MS)
      : null;

  // Use text/plain to keep Google Apps Script Web App requests preflight-free (simple CORS request).
  Promise.resolve()
    .then(() =>
      fetch(config.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body,
        cache: 'no-store',
        keepalive: false,
        signal: controller ? controller.signal : undefined,
      })
    )
    .catch((err) => {
      if (!hasWarnedFailure) {
        hasWarnedFailure = true;
        console.warn('[SheetsAdapter] Gagal mengirim log ke Google Sheets (diabaikan):', err);
      }
    })
    .finally(() => {
      if (timeoutId !== null) {
        globalThis.clearTimeout(timeoutId);
      }
    });
}

export async function appendSheetLogWithResult(
  collection: SheetsLogCollection,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; error?: string }> {
  const config = getSheetsConfig();
  if (!config || typeof fetch !== 'function') {
    return { ok: false, error: 'VITE_SHEETS_WEBAPP_URL belum terkonfigurasi.' };
  }

  const sanitizedPayload = sanitizePayloadValue(payload) as Record<string, unknown>;
  if ('meta_json' in sanitizedPayload) {
    sanitizedPayload.meta_json = safeStringifyMeta(payload.meta_json);
  } else if ('meta' in sanitizedPayload) {
    sanitizedPayload.meta_json = safeStringifyMeta(payload.meta);
    delete sanitizedPayload.meta;
  }

  const bodyObject: Record<string, unknown> = {
    action: 'append',
    collection,
    payload: sanitizedPayload,
  };
  if (config.token) {
    bodyObject.token = config.token;
  }

  let body: string;
  try {
    body = JSON.stringify(bodyObject);
  } catch {
    return { ok: false, error: 'Payload log tidak dapat diserialisasi.' };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller !== null
      ? globalThis.setTimeout(() => {
          controller.abort();
        }, SHEETS_REQUEST_TIMEOUT_MS)
      : null;

  try {
    const res = await fetch(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body,
      cache: 'no-store',
      keepalive: false,
      signal: controller ? controller.signal : undefined,
    });
    if (res.ok || res.type === 'opaque') {
      return { ok: true };
    }
    return { ok: false, error: `Sheets HTTP ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Koneksi Google Sheets gagal.',
    };
  } finally {
    if (timeoutId !== null) {
      globalThis.clearTimeout(timeoutId);
    }
  }
}

export async function sendHolidaySheetRetryPayload(
  payload: SheetRetryPayload
): Promise<{ ok: boolean; error?: string }> {
  if (!isSheetsLoggingEnabled()) {
    return { ok: false, error: 'VITE_SHEETS_WEBAPP_URL belum terkonfigurasi.' };
  }
  const canonicalPayload = mapCanonicalSheetPayload(payload);
  const res = await appendSheetLogWithResult(
    'holiday_logs',
    canonicalPayload as unknown as Record<string, unknown>
  );
  if (res.ok) {
    recordSentLogId('holiday_logs', payload.id);
    markSheetHolidaySynced(payload.key || payload.id);
  }
  return res;
}

/**
 * Mengirim log kegiatan liburan ke Google Sheets `holiday_logs`.
 * Bila gagal akibat sinyal lemah / timeout, payload disimpan di antrean retry lokal
 * agar tidak hilang dan dikirim ulang otomatis saat koneksi kembali stabil.
 */
export function appendHolidayLogToSheetsWithRetry(
  payload: SheetsCanonicalLogInput
): Promise<{ ok: boolean; queued: boolean; error?: string }> {
  if (!isSheetsLoggingEnabled() || !payload || typeof payload.id !== 'string') {
    return Promise.resolve({ ok: false, queued: false });
  }
  const canonicalPayload = mapCanonicalSheetPayload(payload);
  return appendSheetLogWithResult(
    'holiday_logs',
    canonicalPayload as unknown as Record<string, unknown>
  ).then((res) => {
    if (res.ok) {
      recordSentLogId('holiday_logs', payload.id);
      markSheetHolidaySynced(payload.key || payload.id);
      return { ok: true, queued: false };
    }
    enqueueSheetHolidayRetry(payload, res.error);
    console.warn(
      `[SHEETS RETRY] holiday_logs ${payload.key} diantrekan (${res.error || 'gagal kirim'})`
    );
    return { ok: false, queued: true, error: res.error };
  });
}

export function appendLogToSheets(
  collection: SheetsLogCollection,
  payload: SheetsCanonicalLogInput
): void {
  if (!isSheetsLoggingEnabled() || !payload || typeof payload.id !== 'string') {
    return;
  }
  if (!recordSentLogId(collection, payload.id)) {
    return;
  }
  const canonicalPayload = mapCanonicalSheetPayload(payload);
  appendSheetLog(collection, canonicalPayload as unknown as Record<string, unknown>);
}

export function appendAuditLogToSheets(
  entry: AuditLogRecord,
  options?: SheetsAuditOptions
): void {
  if (!isSheetsLoggingEnabled() || !entry || typeof entry.id !== 'string') {
    return;
  }
  if (!recordSentLogId('audit_logs', entry.id)) {
    return;
  }
  const sheetPayload = mapAuditLogToSheetPayload(entry, options);
  appendSheetLog('audit_logs', sheetPayload as unknown as Record<string, unknown>);
}

export interface SheetLogRow extends AuditSheetPayload {
  meta?: Record<string, unknown>;
}

export type HolidaySheetLogRow = SheetLogRow;

const SHEETS_READ_TIMEOUT_MS = 5_000;

function parseSheetTsEpoch(ts: string): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  if (Number.isFinite(parsed)) return parsed;
  const withTz = Date.parse(`${ts}+07:00`);
  return Number.isFinite(withTz) ? withTz : 0;
}

function normalizeSheetLogRow(raw: unknown): SheetLogRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = typeof row.id === 'string' ? row.id.trim() : '';
  const ts = typeof row.ts === 'string' ? row.ts.trim() : '';
  const actor = typeof row.actor === 'string' ? row.actor.trim() : '';
  const role = typeof row.role === 'string' ? row.role.trim() : '';
  const action = typeof row.action === 'string' ? row.action.trim() : '';
  const key = typeof row.key === 'string' ? row.key.trim() : '';
  const metaJsonRaw =
    typeof row.meta_json === 'string'
      ? row.meta_json
      : row.meta && typeof row.meta === 'object'
      ? safeStringifyMeta(row.meta)
      : '{}';

  if (!id && !key) return null;

  let meta: Record<string, unknown> | undefined;
  try {
    const parsedMeta = JSON.parse(metaJsonRaw) as unknown;
    if (parsedMeta && typeof parsedMeta === 'object' && !Array.isArray(parsedMeta)) {
      meta = parsedMeta as Record<string, unknown>;
    }
  } catch {
    meta = undefined;
  }

  return {
    id: id || key,
    ts,
    actor,
    role,
    action,
    key: key || id,
    meta_json: metaJsonRaw,
    ...(meta ? { meta } : {}),
  };
}

/**
 * Helper baca-balik generik untuk tab log di Google Sheets Apps Script
 * (`?action=read&collection=<collection>&limit=<limit>`).
 * Aman (timeout pendek 5 detik, gagal diam-diam -> []), mendukung respons
 * `{ ok: true, collection, rows: [...] }`, array langsung, `{ data }`, atau `{ items }`.
 */
export async function readSheetLogs(
  collection: SheetsLogCollection,
  options?: {
    timeoutMs?: number;
    limit?: number;
    tanggal?: string;
  }
): Promise<SheetLogRow[]> {
  const config = getSheetsConfig();
  if (!config || typeof fetch !== 'function') {
    return [];
  }

  const cleanTanggal =
    typeof options?.tanggal === 'string' && HOLIDAY_SHEET_DATE_RE.test(options.tanggal.trim())
      ? options.tanggal.trim()
      : '';

  let requestUrl: string;
  try {
    const urlObj = new URL(config.url);
    urlObj.searchParams.set('action', 'read');
    urlObj.searchParams.set('collection', collection);
    if (cleanTanggal) {
      urlObj.searchParams.set('tanggal', cleanTanggal);
    }
    if (config.token) {
      urlObj.searchParams.set('token', config.token);
    }
    if (typeof options?.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0) {
      urlObj.searchParams.set('limit', String(Math.floor(options.limit)));
    }
    requestUrl = urlObj.toString();
  } catch {
    return [];
  }

  const timeoutMs =
    typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : SHEETS_READ_TIMEOUT_MS;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller !== null
      ? globalThis.setTimeout(() => {
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const res = await fetch(requestUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller ? controller.signal : undefined,
    });
    if (!res.ok) {
      console.warn(
        `[SHEETS GET] ?action=read&collection=${collection} | status=${res.status} | rows=0 | err=${res.statusText || 'HTTP error'}`
      );
      return [];
    }
    const json = (await res.json().catch(() => null)) as unknown;
    if (
      json &&
      typeof json === 'object' &&
      !Array.isArray(json) &&
      'ok' in json &&
      (json as { ok?: unknown }).ok === false
    ) {
      const errMsg = String((json as { error?: unknown }).error ?? 'ok=false')
        .replace(/\s+/g, ' ')
        .slice(0, 120);
      console.warn(
        `[SHEETS GET] ?action=read&collection=${collection} | status=${res.status} | rows=0 | err=${errMsg}`
      );
      return [];
    }

    const rawList: unknown[] = Array.isArray(json)
      ? json
      : json && typeof json === 'object'
      ? Array.isArray((json as { rows?: unknown }).rows)
        ? (json as { rows: unknown[] }).rows
        : Array.isArray((json as { data?: unknown }).data)
        ? (json as { data: unknown[] }).data
        : Array.isArray((json as { items?: unknown }).items)
        ? (json as { items: unknown[] }).items
        : []
      : [];

    const out: SheetLogRow[] = [];
    for (const item of rawList) {
      const normalized = normalizeSheetLogRow(item);
      if (normalized) {
        out.push(normalized);
      }
    }
    console.info(
      `[SHEETS GET] ?action=read&collection=${collection} | status=${res.status} | rows=${out.length} | raw=${rawList.length}`
    );
    return out;
  } catch (err) {
    const shortErr = (err instanceof Error ? err.message : 'fetch error')
      .replace(/\s+/g, ' ')
      .slice(0, 120);
    console.warn(
      `[SHEETS GET] ?action=read&collection=${collection} | status=ERR | rows=0 | err=${shortErr}`
    );
    return [];
  } finally {
    if (timeoutId !== null) {
      globalThis.clearTimeout(timeoutId);
    }
  }
}

/**
 * Membaca baris terbaru dari tab `audit_logs` di Google Sheets Apps Script.
 */
export async function fetchAuditLogsFromSheets(
  limit = 200,
  options?: { timeoutMs?: number }
): Promise<SheetLogRow[]> {
  return readSheetLogs('audit_logs', {
    limit,
    timeoutMs: options?.timeoutMs,
  });
}

/**
 * Helper baca-balik opsional tab `holiday_logs` dari Google Sheets Apps Script.
 * Aman (timeout pendek, gagal diam-diam -> []), tidak memblokir UI, dan melakukan
 * deduplikasi per `key` dengan mempertahankan entri bertimestamp (`ts`) terbaru.
 */
function isHolidaySheetRowSudah(row: SheetLogRow): boolean {
  const meta = row.meta;
  if (!meta) return false;
  const raw = meta.nextStatus ?? meta.status;
  if (raw === true || raw === 1) return true;
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    return (
      lower === 'sudah' ||
      lower === 'sudah dilaksanakan' ||
      lower === 'selesai' ||
      lower === 'done' ||
      lower === '1' ||
      lower === 'true'
    );
  }
  return false;
}

export async function fetchHolidayLogsFromSheets(options?: {
  timeoutMs?: number;
  limit?: number;
}): Promise<HolidaySheetLogRow[]> {
  const rows = await readSheetLogs('holiday_logs', options);
  const dedupedByKey = new Map<string, HolidaySheetLogRow>();
  for (const normalized of rows) {
    const dedupeKey = normalized.key || normalized.id;
    const existing = dedupedByKey.get(dedupeKey);
    if (!existing) {
      dedupedByKey.set(dedupeKey, normalized);
      continue;
    }
    // Aturan mutlak: status "sudah" di Google Sheets tidak boleh ditimpa oleh entri belum/kosong
    const existingSudah = isHolidaySheetRowSudah(existing);
    const nextSudah = isHolidaySheetRowSudah(normalized);
    if (existingSudah && !nextSudah) {
      continue;
    }
    if (nextSudah && !existingSudah) {
      dedupedByKey.set(dedupeKey, normalized);
      continue;
    }
    const nextEpoch = parseSheetTsEpoch(normalized.ts);
    const prevEpoch = parseSheetTsEpoch(existing.ts);
    if (nextEpoch > prevEpoch || (nextEpoch === prevEpoch && normalized.ts >= existing.ts)) {
      dedupedByKey.set(dedupeKey, normalized);
    }
  }
  return Array.from(dedupedByKey.values());
}

export interface NormalizedHolidaySheetRow {
  id: string;
  santri_id: string;
  namaSantri: string;
  tanggal: string;
  item_key: string;
  namaKegiatan: string;
  status: 'sudah' | 'belum';
  updated_at: string;
  catatan: string | null;
  alasan: string | null;
  isUzurToggle: boolean;
  uzurAktif?: boolean;
  source: 'sheets_fallback';
}

export interface HolidaySheetFallbackResult {
  ok: boolean;
  enabled: boolean;
  skipped: boolean;
  fromCache: boolean;
  rows: NormalizedHolidaySheetRow[];
  error?: string;
}

interface HolidaySheetCacheEntry {
  ts: number;
  rows: NormalizedHolidaySheetRow[];
}

const holidaySheetMemoryCache = new Map<string, HolidaySheetCacheEntry>();
const holidaySheetInFlight = new Map<string, Promise<HolidaySheetFallbackResult>>();

function stringifyIdKeepZeros(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return '';
}

function splitCompositeHolidayKey(key: string): { santri?: string; tanggal?: string; item?: string } {
  const clean = (key || '').trim();
  if (!clean) return {};
  const parts = clean.includes('|') ? clean.split('|') : clean.includes('::') ? clean.split('::') : [];
  if (parts.length >= 3) {
    return {
      santri: parts[0]?.trim() || undefined,
      tanggal: parts[1]?.trim() || undefined,
      item: parts.slice(2).join('|').trim() || undefined,
    };
  }
  return {};
}

function extractIsoDateWib(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const prefixMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (prefixMatch && HOLIDAY_SHEET_DATE_RE.test(prefixMatch[1])) {
    return prefixMatch[1];
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return '';
  const wib = new Date(parsed + 7 * 60 * 60 * 1000);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function extractHolidaySheetDate(row: SheetLogRow): string {
  const metaTanggal = extractIsoDateWib(row.meta?.tanggal ?? row.meta?.date ?? row.meta?.tgl);
  if (metaTanggal) return metaTanggal;
  const keyParts = splitCompositeHolidayKey(row.key);
  const keyTanggal = extractIsoDateWib(keyParts.tanggal);
  if (keyTanggal) return keyTanggal;
  return extractIsoDateWib(row.ts);
}

export function parseHolidaySheetLogRow(row: SheetLogRow): NormalizedHolidaySheetRow | null {
  if (!row || typeof row !== 'object') return null;
  const meta = row.meta ?? {};
  const keyParts = splitCompositeHolidayKey(row.key);

  const santri_id = stringifyIdKeepZeros(
    meta.santriId ?? meta.santri_id ?? meta.nis ?? keyParts.santri
  );
  const tanggal = extractHolidaySheetDate(row);
  const item_key = stringifyIdKeepZeros(
    meta.kegiatanId ?? meta.kegiatan_id ?? meta.item_key ?? meta.itemKey ?? keyParts.item
  );
  if (!santri_id || !HOLIDAY_SHEET_DATE_RE.test(tanggal) || !item_key) {
    return null;
  }

  const isUzurToggle =
    item_key === '__uzur_hari__' ||
    String(row.action ?? '').toUpperCase() === 'CHECKLIST_LIBURAN_UZUR';
  let uzurAktif: boolean | undefined;
  if (isUzurToggle) {
    const nextVal = String(meta.nextValue ?? meta.nextStatus ?? meta.status ?? '')
      .trim()
      .toLowerCase();
    if (nextVal === 'aktif' || nextVal === 'true' || nextVal === '1') uzurAktif = true;
    else if (nextVal === 'nonaktif' || nextVal === 'false' || nextVal === '0') uzurAktif = false;
  }

  const status: 'sudah' | 'belum' = !isUzurToggle && isHolidaySheetRowSudah(row) ? 'sudah' : 'belum';
  const updated_at = row.ts || new Date().toISOString();
  const namaSantri = typeof meta.namaSantri === 'string' ? meta.namaSantri.trim() : '';
  const namaKegiatan = typeof meta.namaKegiatan === 'string' ? meta.namaKegiatan.trim() : '';
  const catatan = typeof meta.catatan === 'string' && meta.catatan.trim() ? meta.catatan.trim() : null;
  const alasan = typeof meta.alasan === 'string' && meta.alasan.trim() ? meta.alasan.trim() : null;

  return {
    id: row.id || `${santri_id}::${tanggal}::${item_key}`,
    santri_id,
    namaSantri,
    tanggal,
    item_key,
    namaKegiatan,
    status,
    updated_at,
    catatan,
    alasan,
    isUzurToggle,
    ...(uzurAktif !== undefined ? { uzurAktif } : {}),
    source: 'sheets_fallback',
  };
}

function readHolidaySheetLocalCache(tanggal: string): HolidaySheetCacheEntry | null {
  const mem = holidaySheetMemoryCache.get(tanggal);
  if (mem) return mem;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${HOLIDAY_SHEET_CACHE_PREFIX}${tanggal}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HolidaySheetCacheEntry>;
    if (!parsed || typeof parsed.ts !== 'number' || !Array.isArray(parsed.rows)) {
      return null;
    }
    const entry: HolidaySheetCacheEntry = { ts: parsed.ts, rows: parsed.rows };
    holidaySheetMemoryCache.set(tanggal, entry);
    return entry;
  } catch {
    return null;
  }
}

function writeHolidaySheetLocalCache(tanggal: string, rows: NormalizedHolidaySheetRow[]): void {
  const entry: HolidaySheetCacheEntry = { ts: Date.now(), rows };
  holidaySheetMemoryCache.set(tanggal, entry);
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(`${HOLIDAY_SHEET_CACHE_PREFIX}${tanggal}`, JSON.stringify(entry));
  } catch {
    // Abaikan jika penyimpanan lokal penuh
  }
}

function dedupeNormalizedHolidaySheetRows(
  rows: NormalizedHolidaySheetRow[]
): NormalizedHolidaySheetRow[] {
  const map = new Map<string, NormalizedHolidaySheetRow>();
  for (const row of rows) {
    const key = `${row.santri_id}::${row.tanggal}::${row.item_key}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, row);
      continue;
    }
    if (!row.isUzurToggle) {
      // Aturan mutlak: status "sudah" tidak boleh diturunkan menjadi "belum"
      if (prev.status === 'sudah' && row.status !== 'sudah') continue;
      if (row.status === 'sudah' && prev.status !== 'sudah') {
        map.set(key, row);
        continue;
      }
    }
    const prevEpoch = parseSheetTsEpoch(prev.updated_at);
    const nextEpoch = parseSheetTsEpoch(row.updated_at);
    if (nextEpoch >= prevEpoch) {
      map.set(key, row);
    }
  }
  return Array.from(map.values());
}

/**
 * Fallback/rekonsiliasi transisi: membaca `holiday_logs` dari Google Sheets Apps Script
 * HANYA untuk 1 tanggal aktif (`YYYY-MM-DD`) dengan cache + cooldown + deduplikasi in-flight
 * agar tidak membanjiri kuota Apps Script.
 */
export async function fetchHolidayLogsByDateFromSheets(
  tanggal: string,
  options?: {
    force?: boolean;
    timeoutMs?: number;
    limit?: number;
  }
): Promise<HolidaySheetFallbackResult> {
  const cleanTanggal = (tanggal || '').trim().slice(0, 10);
  if (!isSheetFallbackEnabled()) {
    return { ok: true, enabled: false, skipped: true, fromCache: false, rows: [] };
  }
  if (!isSheetsLoggingEnabled()) {
    return {
      ok: false,
      enabled: true,
      skipped: true,
      fromCache: false,
      rows: [],
      error: 'VITE_SHEETS_WEBAPP_URL belum terkonfigurasi.',
    };
  }
  if (!HOLIDAY_SHEET_DATE_RE.test(cleanTanggal)) {
    return {
      ok: false,
      enabled: true,
      skipped: true,
      fromCache: false,
      rows: [],
      error: 'Format tanggal tidak valid.',
    };
  }

  const cached = readHolidaySheetLocalCache(cleanTanggal);
  const now = Date.now();
  const minInterval = options?.force ? HOLIDAY_SHEET_FORCE_COOLDOWN_MS : HOLIDAY_SHEET_CACHE_TTL_MS;
  if (cached && now - cached.ts < minInterval) {
    console.info(
      `[SHEETS FALLBACK] ?action=read&collection=holiday_logs&tanggal=${cleanTanggal} | status=CACHE | rows=${cached.rows.length} | ageMs=${now - cached.ts}`
    );
    return {
      ok: true,
      enabled: true,
      skipped: false,
      fromCache: true,
      rows: cached.rows,
    };
  }

  const existingInFlight = holidaySheetInFlight.get(cleanTanggal);
  if (existingInFlight) {
    return existingInFlight;
  }

  const promise = (async (): Promise<HolidaySheetFallbackResult> => {
    try {
      const rawRows = await readSheetLogs('holiday_logs', {
        tanggal: cleanTanggal,
        limit: options?.limit ?? 1_500,
        timeoutMs: options?.timeoutMs ?? SHEETS_READ_TIMEOUT_MS,
      });
      const parsedForDate: NormalizedHolidaySheetRow[] = [];
      for (const raw of rawRows) {
        if (extractHolidaySheetDate(raw) !== cleanTanggal) {
          continue;
        }
        const normalized = parseHolidaySheetLogRow(raw);
        if (normalized) {
          parsedForDate.push(normalized);
        }
      }
      const deduped = dedupeNormalizedHolidaySheetRows(parsedForDate);
      if (rawRows.length > 0 || !cached || cached.rows.length === 0) {
        writeHolidaySheetLocalCache(cleanTanggal, deduped);
      }
      console.info(
        `[SHEETS FALLBACK] ?action=read&collection=holiday_logs&tanggal=${cleanTanggal} | status=OK | rows=${deduped.length} | raw=${rawRows.length} | force=${options?.force ? 1 : 0}`
      );
      return {
        ok: true,
        enabled: true,
        skipped: false,
        fromCache: false,
        rows: deduped,
      };
    } catch (err) {
      const shortErr = (err instanceof Error ? err.message : 'fetch error')
        .replace(/\s+/g, ' ')
        .slice(0, 120);
      console.warn(
        `[SHEETS FALLBACK] ?action=read&collection=holiday_logs&tanggal=${cleanTanggal} | status=ERR | rows=${cached?.rows.length ?? 0} | err=${shortErr}`
      );
      return {
        ok: false,
        enabled: true,
        skipped: false,
        fromCache: Boolean(cached),
        rows: cached?.rows ?? [],
        error: shortErr,
      };
    } finally {
      holidaySheetInFlight.delete(cleanTanggal);
    }
  })();

  holidaySheetInFlight.set(cleanTanggal, promise);
  return promise;
}
