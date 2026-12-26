import type { AuditLogRecord } from '../shared/types';

export type SheetsLogCollection =
  | 'audit_logs'
  | 'holiday_logs'
  | 'attendance_logs'
  | 'permissions_logs';

interface SheetsConfig {
  url: string;
  token: string;
}

const SHEETS_REQUEST_TIMEOUT_MS = 6_000;
const MAX_STRING_LENGTH = 1_000;
const MAX_SENT_AUDIT_IDS = 500;

const sentAuditLogIds = new Set<string>();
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
  const token = readEnvValue('VITE_SHEETS_TOKEN');
  if (!url || !token || !isValidHttpUrl(url)) {
    return null;
  }
  return { url, token };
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

function sanitizePayloadValue(value: unknown, depth = 0): unknown {
  if (depth > 3) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return sanitizeStringField(value);
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizePayloadValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lowerKey = k.toLowerCase();
      if (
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
      ) {
        continue;
      }
      out[k] = sanitizePayloadValue(v, depth + 1);
    }
    return out;
  }
  return '';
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

function recordSentAuditId(id: string): boolean {
  if (!id) return false;
  if (sentAuditLogIds.has(id)) return false;
  sentAuditLogIds.add(id);
  if (sentAuditLogIds.size > MAX_SENT_AUDIT_IDS) {
    const oldest = sentAuditLogIds.values().next().value;
    if (oldest !== undefined) {
      sentAuditLogIds.delete(oldest);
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
  const body = JSON.stringify({
    token: config.token,
    action: 'append',
    collection,
    payload: sanitizedPayload,
  });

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

export function appendAuditLogToSheets(entry: AuditLogRecord): void {
  if (!isSheetsLoggingEnabled() || !entry || typeof entry.id !== 'string') {
    return;
  }
  if (!recordSentAuditId(entry.id)) {
    return;
  }
  const cleanEntry = sanitizeAuditLogForSheets(entry);
  appendSheetLog('audit_logs', cleanEntry as unknown as Record<string, unknown>);
}
