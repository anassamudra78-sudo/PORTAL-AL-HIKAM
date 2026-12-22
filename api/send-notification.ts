import type { IncomingMessage, ServerResponse } from 'node:http';
import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';

interface NotificationApiRequest extends IncomingMessage {
  body?: unknown;
}

interface NotificationApiResponse extends ServerResponse {
  status: (code: number) => NotificationApiResponse;
  json: (payload: unknown) => void;
}

interface DeviceTokenEntry {
  token?: unknown;
  fcm_token?: unknown;
  role?: unknown;
  roles?: unknown;
  linkedSantriIds?: unknown;
  nama?: unknown;
  name?: unknown;
  userId?: unknown;
  [key: string]: unknown;
}

const appUrl = 'https://portal-al-hikam.vercel.app';
const DEFAULT_PORTAL_URL = `${appUrl}/`;
const DEFAULT_SUPABASE_URL = 'https://wlklwierujftnbqseviv.supabase.co';
const DEFAULT_SUPABASE_API_KEY = 'sb_publishable_lCgWxulpD0JLVR10YUIlCA_qwuH0SgV';
const DEVICE_TOKENS_KEY = 'deviceTokens';
const FCM_TOKENS_TABLE_PATH = '/rest/v1/fcm_tokens';
const ANDROID_NOTIFICATION_CHANNEL_ID = 'alhikam_default';

interface BackupFcmTokenRow {
  user_id?: unknown;
  role?: unknown;
  token?: unknown;
}

interface TokenResponseDetail {
  index: number;
  tokenSuffix: string;
  success: boolean;
  messageId?: string;
  errorCode?: string;
  errorMessage?: string;
}

const VALID_ROLES = new Set([
  'superadmin',
  'dewan_pengasuh',
  'pengurus',
  'asatidz',
  'santri',
  'wali_santri',
]);

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function cleanEnvValue(raw: string | undefined): string {
  return (raw || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\r\n\t]+/g, '')
    .trim();
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[^\x21-\x7E ]/g, '').trim();
}

function resolveSafeSupabaseUrl(): string {
  const candidates = [
    process.env.VITE_SUPABASE_URL,
    process.env.SUPABASE_URL,
    DEFAULT_SUPABASE_URL,
  ];
  for (const candidate of candidates) {
    const trimmed = cleanEnvValue(candidate).replace(/\/+$/, '');
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      console.warn('[FCM] URL Supabase pada environment tidak valid dan dilewati.');
    }
  }
  return DEFAULT_SUPABASE_URL;
}

function sanitizePortalUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    return DEFAULT_PORTAL_URL;
  }
  try {
    const raw = value.trim();
    const parsed = raw.startsWith('/') ? new URL(raw, appUrl) : new URL(raw);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'portal-al-hikam.vercel.app'
    ) {
      return parsed.toString();
    }
  } catch {
    // Abaikan URL tidak valid dan gunakan default HTTPS lengkap
  }
  return DEFAULT_PORTAL_URL;
}

function normalizeTargetRoles(raw: unknown): string[] {
  if (!raw || raw === 'semua' || raw === 'ALL') return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const valid: string[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      const normalized = item.trim().toLowerCase();
      if (normalized === 'semua' || normalized === 'all') return [];
      if (VALID_ROLES.has(normalized) && !valid.includes(normalized)) {
        valid.push(normalized);
      }
    }
  }
  return valid;
}

function normalizeTargetIds(singleVal: unknown, listVal: unknown): string[] {
  const result = new Set<string>();
  const add = (val: unknown) => {
    if (typeof val === 'string' && val.trim()) {
      result.add(val.trim());
    }
  };
  add(singleVal);
  if (Array.isArray(listVal)) {
    for (const item of listVal) {
      add(item);
    }
  }
  return Array.from(result);
}

function extractRawEntryToken(
  entry: DeviceTokenEntry | string | null | undefined
): string {
  if (!entry) return '';
  if (typeof entry === 'string') {
    return entry.trim();
  }
  if (typeof entry !== 'object') return '';
  if (typeof entry.token === 'string' && entry.token.trim()) {
    return entry.token.trim();
  }
  if (typeof entry.fcm_token === 'string' && entry.fcm_token.trim()) {
    return entry.fcm_token.trim();
  }
  return '';
}

function extractEntryToken(entry: DeviceTokenEntry | string | null | undefined): string {
  const raw = extractRawEntryToken(entry);
  if (!raw || raw.startsWith('web-pwa:') || raw.startsWith('ios-pwa:')) {
    return '';
  }
  return raw;
}

function extractTokensFromBody(rawTokens: unknown): string[] {
  if (!Array.isArray(rawTokens)) return [];
  const collected: string[] = [];
  for (const item of rawTokens) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed && !trimmed.startsWith('web-pwa:') && !trimmed.startsWith('ios-pwa:')) {
        collected.push(trimmed);
      }
    } else if (item && typeof item === 'object') {
      const extracted = extractEntryToken(item as DeviceTokenEntry);
      if (extracted) {
        collected.push(extracted);
      }
    }
  }
  return Array.from(new Set(collected));
}

function buildSupabaseHeaders(apiKey: string, extraHeaders?: Record<string, string>): Record<string, string> {
  const safeKey = sanitizeHeaderValue(apiKey);
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (safeKey) {
    headers.apikey = safeKey;
    if (safeKey.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${safeKey}`;
    }
  }
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      const safeVal = sanitizeHeaderValue(v);
      if (safeVal) {
        headers[k] = safeVal;
      }
    }
  }
  return headers;
}

async function readJsonBody(req: NotificationApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export default async function handler(
  req: NotificationApiRequest,
  res: NotificationApiResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method not allowed. Gunakan POST.' });
    return;
  }

  try {
    const projectId = (process.env.FIREBASE_PROJECT_ID || 'portal-al-hikam')
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/[\r\n]+/g, '')
      .trim();
    const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/[\r\n]+/g, '')
      .trim();
    const rawKey = (process.env.FIREBASE_PRIVATE_KEY || '')
      .trim()
      .replace(/^["']|["']$/g, '');
    const privateKey = rawKey.replace(/\\n/g, '\n').replace(/\r/g, '').trim();

    if (!projectId || !clientEmail || !privateKey) {
      console.warn('[FCM] Kredensial Firebase Admin belum lengkap di environment server:', {
        hasProjectId: Boolean(projectId),
        hasClientEmail: Boolean(clientEmail),
        hasPrivateKey: Boolean(privateKey),
      });
      res.status(503).json({
        success: false,
        ok: false,
        skipped: true,
        reason: 'missing_firebase_admin_credentials',
        error: 'Kredensial Firebase Admin belum dikonfigurasi di environment server.',
      });
      return;
    }

    let firebaseApp: App;
    if (getApps().length > 0) {
      firebaseApp = getApp();
    } else {
      firebaseApp = initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
      });
    }

    const bodyObj = await readJsonBody(req);
    const title = cleanText(bodyObj.title, 160);
    const messageBody = cleanText(bodyObj.body, 600);
    const targetRoles = normalizeTargetRoles(bodyObj.targetRoles);
    const targetSantriIds = normalizeTargetIds(bodyObj.targetSantriId, bodyObj.targetSantriIds);
    const targetUserIds = normalizeTargetIds(bodyObj.targetUserId, bodyObj.targetUserIds);
    const hasPrivateTarget = targetSantriIds.length > 0 || targetUserIds.length > 0;
    const targetUrl = sanitizePortalUrl(bodyObj.url);
    const fallbackBodyTokens = extractTokensFromBody(bodyObj.tokens);

    if (!title || !messageBody) {
      res.status(400).json({ success: false, error: 'Judul dan isi notifikasi wajib diisi.' });
      return;
    }

    const supabaseUrl = resolveSafeSupabaseUrl();
    const supabaseKey = sanitizeHeaderValue(
      cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY) ||
        cleanEnvValue(process.env.SUPABASE_ANON_KEY) ||
        cleanEnvValue(process.env.VITE_SUPABASE_ANON_KEY) ||
        DEFAULT_SUPABASE_API_KEY
    );

    let entries: Array<DeviceTokenEntry | string> = [];
    let dbTokens: string[] = [];
    let backupTokens: string[] = [];
    let dbReadFailed = false;
    let privateTargetNoMatch = false;
    let privateTargetFallbackToRoles = false;
    let backupTableUsed = false;
    const collectionsUrl = `${supabaseUrl}/rest/v1/portal_collections`;
    const backupTableUrl = `${supabaseUrl}${FCM_TOKENS_TABLE_PATH}`;

    const matchEntriesByRoles = (list: Array<DeviceTokenEntry | string>) =>
      list.filter((entry) => {
        if (typeof entry === 'string') {
          return false;
        }
        const entryRole =
          typeof entry?.role === 'string' ? entry.role.trim().toLowerCase() : '';
        const entryRoles = Array.isArray(entry?.roles)
          ? entry.roles
              .filter((r): r is string => typeof r === 'string')
              .map((r) => r.trim().toLowerCase())
          : [];
        return (
          (Boolean(entryRole) && targetRoles.includes(entryRole)) ||
          entryRoles.some((r) => targetRoles.includes(r))
        );
      });

    if (supabaseUrl && supabaseKey) {
      let fetchRes: Response | null = null;
      try {
        fetchRes = await fetch(
          `${collectionsUrl}?select=key,data&key=eq.${encodeURIComponent(DEVICE_TOKENS_KEY)}`,
          {
            method: 'GET',
            headers: buildSupabaseHeaders(supabaseKey),
          }
        );
      } catch (fetchErr) {
        dbReadFailed = true;
        console.warn('[FCM] Gagal mengakses Supabase portal_collections:', fetchErr);
      }

      if (fetchRes && !fetchRes.ok) {
        dbReadFailed = true;
        const errText = await fetchRes.text().catch(() => fetchRes.statusText);
        console.warn('[FCM] Membaca deviceTokens dari portal_collections gagal:', fetchRes.status, errText);
      } else if (fetchRes && fetchRes.ok) {
        const rows = (await fetchRes.json()) as Array<{ key?: unknown; data?: unknown }>;
        const rawData = Array.isArray(rows) && rows.length > 0 ? rows[0]?.data : null;
        let parsedEntries: unknown = rawData;
        if (typeof rawData === 'string') {
          try {
            parsedEntries = JSON.parse(rawData) as unknown;
          } catch {
            parsedEntries = [];
          }
        }

        entries = Array.isArray(parsedEntries)
          ? (parsedEntries as Array<DeviceTokenEntry | string>)
          : [];

        let matchedEntries: Array<DeviceTokenEntry | string> = [];
        if (hasPrivateTarget) {
          matchedEntries = entries.filter((entry) => {
            if (!entry || typeof entry !== 'object') return false;
            const entryUserId =
              typeof entry.userId === 'string' ? entry.userId.trim() : '';
            if (entryUserId && targetUserIds.includes(entryUserId)) {
              return true;
            }
            const entryLinked = Array.isArray(entry.linkedSantriIds)
              ? entry.linkedSantriIds
                  .filter((id): id is string => typeof id === 'string')
                  .map((id) => id.trim())
              : [];
            return entryLinked.some((id) => targetSantriIds.includes(id));
          });

          if (matchedEntries.length === 0) {
            privateTargetNoMatch = true;
            console.warn('[FCM] Pencocokan target privat pada portal_collections menghasilkan 0 token:', {
              targetUserIds,
              targetSantriIds,
              targetRoles,
              dbEntryCount: entries.length,
            });
            if (targetRoles.length > 0) {
              const roleFallbackEntries = matchEntriesByRoles(entries);
              if (roleFallbackEntries.length > 0) {
                matchedEntries = roleFallbackEntries;
                privateTargetFallbackToRoles = true;
                console.log('[FCM] Menggunakan fallback terkontrol ke targetRoles:', {
                  targetRoles,
                  matchedCount: matchedEntries.length,
                });
              }
            }
          }
        } else if (targetRoles.length > 0) {
          matchedEntries = matchEntriesByRoles(entries);
        } else {
          matchedEntries = entries;
        }

        dbTokens = Array.from(new Set(matchedEntries.map(extractEntryToken).filter(Boolean)));
      }

      if (dbTokens.length === 0) {
        try {
          const backupRes = await fetch(
            `${backupTableUrl}?select=user_id,role,token&limit=500`,
            {
              method: 'GET',
              headers: buildSupabaseHeaders(supabaseKey),
            }
          );
          if (backupRes.ok) {
            const backupRows = (await backupRes.json()) as BackupFcmTokenRow[];
            if (Array.isArray(backupRows) && backupRows.length > 0) {
              let matchedBackup = backupRows;
              if (hasPrivateTarget && targetUserIds.length > 0) {
                matchedBackup = backupRows.filter((row) => {
                  const uid = typeof row.user_id === 'string' ? row.user_id.trim() : '';
                  return Boolean(uid) && targetUserIds.includes(uid);
                });
                if (matchedBackup.length === 0 && targetRoles.length > 0) {
                  matchedBackup = backupRows.filter((row) => {
                    const role = typeof row.role === 'string' ? row.role.trim().toLowerCase() : '';
                    return Boolean(role) && targetRoles.includes(role);
                  });
                  if (matchedBackup.length > 0) {
                    privateTargetFallbackToRoles = true;
                  }
                }
              } else if (hasPrivateTarget && targetRoles.length > 0) {
                matchedBackup = backupRows.filter((row) => {
                  const role = typeof row.role === 'string' ? row.role.trim().toLowerCase() : '';
                  return Boolean(role) && targetRoles.includes(role);
                });
                if (matchedBackup.length > 0) {
                  privateTargetFallbackToRoles = true;
                }
              } else if (hasPrivateTarget) {
                matchedBackup = [];
              } else if (targetRoles.length > 0) {
                matchedBackup = backupRows.filter((row) => {
                  const role = typeof row.role === 'string' ? row.role.trim().toLowerCase() : '';
                  return Boolean(role) && targetRoles.includes(role);
                });
              }

              backupTokens = Array.from(
                new Set(
                  matchedBackup
                    .map((row) => extractEntryToken({ token: row.token }))
                    .filter(Boolean)
                )
              );
              if (backupTokens.length > 0) {
                backupTableUsed = true;
                console.log('[FCM] Menggunakan fallback pembacaan dari tabel fcm_tokens:', {
                  tokenCount: backupTokens.length,
                  privateTargetFallbackToRoles,
                });
              }
            }
          } else {
            const errText = await backupRes.text().catch(() => backupRes.statusText);
            console.warn('[FCM] Fallback tabel fcm_tokens tidak tersedia/gagal:', backupRes.status, errText);
          }
        } catch (backupErr) {
          console.warn('[FCM] Gagal membaca fallback tabel fcm_tokens:', backupErr);
        }
      }
    }

    const dbReadOk = Boolean(supabaseUrl && supabaseKey && !dbReadFailed);
    const allowBodyFallback =
      fallbackBodyTokens.length > 0 &&
      (!hasPrivateTarget || !dbReadOk || entries.length === 0 || targetRoles.length > 0);

    let tokens: string[] = [];
    let tokenSource: 'db' | 'fcm_tokens' | 'request_body' | 'none' = 'none';

    if (dbTokens.length > 0) {
      tokens = dbTokens;
      tokenSource = 'db';
    } else if (backupTokens.length > 0) {
      tokens = backupTokens;
      tokenSource = 'fcm_tokens';
    } else if (allowBodyFallback) {
      tokens = fallbackBodyTokens;
      tokenSource = 'request_body';
    } else {
      tokens = [];
      tokenSource = 'none';
    }

    const emptyReason =
      tokens.length > 0
        ? null
        : dbReadFailed && !backupTableUsed
        ? 'supabase_read_failed'
        : hasPrivateTarget && privateTargetNoMatch
        ? 'private_target_no_match'
        : targetRoles.length > 0
        ? 'role_target_no_match'
        : 'no_registered_tokens';

    console.log('[FCM] Hasil resolusi token:', {
      tokenCount: tokens.length,
      tokenSource,
      dbEntryCount: entries.length,
      targetRoles,
      privateTargetNoMatch,
      privateTargetFallbackToRoles,
      emptyReason,
    });

    if (tokens.length === 0) {
      const errorMessage =
        emptyReason === 'private_target_no_match'
          ? 'Tidak ada token FCM yang cocok untuk target privat (dan fallback targetRoles kosong/tidak tersedia).'
          : emptyReason === 'role_target_no_match'
          ? 'Tidak ada token FCM terdaftar yang cocok dengan targetRoles.'
          : emptyReason === 'supabase_read_failed'
          ? 'Gagal membaca daftar token FCM dari database dan tidak ada token cadangan yang valid.'
          : 'Tidak ada token FCM terdaftar yang siap menerima notifikasi.';

      res.status(422).json({
        success: false,
        ok: false,
        skipped: true,
        tokenCount: 0,
        tokenSource: 'none',
        successCount: 0,
        sentCount: 0,
        failureCount: 0,
        cleanedCount: 0,
        reason: emptyReason,
        privateTargetNoMatch,
        privateTargetFallbackToRoles,
        error: errorMessage,
      });
      return;
    }

    const messaging = getMessaging(firebaseApp);
    let sentCount = 0;
    let failureCount = 0;
    const staleTokens: string[] = [];
    const errorDetails: Array<{ tokenSuffix: string; code: string; message: string }> = [];
    const tokenResponses: TokenResponseDetail[] = [];

    for (let i = 0; i < tokens.length; i += 500) {
      const chunk = tokens.slice(i, i + 500);
      const batchResult = await messaging.sendEachForMulticast({
        tokens: chunk,
        notification: {
          title,
          body: messageBody,
        },
        data: {
          title,
          body: messageBody,
          url: targetUrl,
          channelId: ANDROID_NOTIFICATION_CHANNEL_ID,
        },
        android: {
          priority: 'high',
          notification: {
            title,
            body: messageBody,
            channelId: ANDROID_NOTIFICATION_CHANNEL_ID,
            sound: 'default',
            defaultSound: true,
            defaultVibrateTimings: true,
            priority: 'high',
            visibility: 'public',
          },
        },
        webpush: {
          headers: {
            Urgency: 'high',
          },
          notification: {
            title,
            body: messageBody,
            icon: `${appUrl}/logo-alhikam.png`,
            badge: `${appUrl}/logo-alhikam.png`,
          },
          fcmOptions: {
            link: targetUrl,
          },
        },
      });

      sentCount += batchResult.successCount;
      failureCount += batchResult.failureCount;

      const batchResponses: TokenResponseDetail[] = [];
      const batchErrors: Array<{ tokenSuffix: string; code: string; message: string }> = [];
      batchResult.responses.forEach((resp, idx) => {
        const rawToken = chunk[idx] || '';
        const tokenSuffix = rawToken.length > 8 ? `...${rawToken.slice(-8)}` : '***';
        const globalIndex = i + idx;

        if (resp.success) {
          const okDetail: TokenResponseDetail = {
            index: globalIndex,
            tokenSuffix,
            success: true,
            ...(resp.messageId ? { messageId: resp.messageId } : {}),
          };
          batchResponses.push(okDetail);
          tokenResponses.push(okDetail);
          return;
        }

        const code = resp.error?.code || 'unknown';
        const message = resp.error?.message || 'Unknown FCM error';
        const failDetail: TokenResponseDetail = {
          index: globalIndex,
          tokenSuffix,
          success: false,
          errorCode: code,
          errorMessage: message,
        };
        batchResponses.push(failDetail);
        tokenResponses.push(failDetail);

        const detail = { tokenSuffix, code, message };
        batchErrors.push(detail);
        errorDetails.push(detail);

        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          staleTokens.push(rawToken);
        }
      });

      console.log('[FCM] Detail respons per-token:', {
        batchStart: i,
        tokenCount: chunk.length,
        channelId: ANDROID_NOTIFICATION_CHANNEL_ID,
        responses: batchResponses,
      });

      console.log('[FCM] Batch multicast selesai:', {
        tokenCount: chunk.length,
        successCount: batchResult.successCount,
        failureCount: batchResult.failureCount,
        errorCodes: batchErrors.map((e) => e.code),
      });
    }

    const uniqueStaleTokens = Array.from(new Set(staleTokens.filter(Boolean)));
    let cleanedDeviceTokensCount = 0;
    let cleanedBackupTokensCount = 0;

    if (uniqueStaleTokens.length > 0 && supabaseUrl && supabaseKey) {
      const staleSet = new Set(uniqueStaleTokens);

      if (entries.length > 0) {
        const cleanedEntries = entries.filter((entry) => {
          const rawToken = extractRawEntryToken(entry);
          return Boolean(rawToken) && !staleSet.has(rawToken);
        });
        const removedCandidateCount = entries.length - cleanedEntries.length;

        if (removedCandidateCount > 0) {
          const cleanupRes = await fetch(`${collectionsUrl}?on_conflict=key`, {
            method: 'POST',
            headers: buildSupabaseHeaders(supabaseKey, {
              'Content-Type': 'application/json',
              Prefer: 'resolution=merge-duplicates',
            }),
            body: JSON.stringify({
              key: DEVICE_TOKENS_KEY,
              data: cleanedEntries,
              updated_at: new Date().toISOString(),
            }),
          }).catch((cleanupErr) => {
            console.warn('[FCM] Gagal membersihkan token kedaluwarsa di Supabase:', cleanupErr);
            return null;
          });

          if (cleanupRes && cleanupRes.ok) {
            cleanedDeviceTokensCount = removedCandidateCount;
            console.log('[FCM] Pembersihan token mati di deviceTokens berhasil:', {
              removedCount: cleanedDeviceTokensCount,
              beforeCount: entries.length,
              afterCount: cleanedEntries.length,
            });
          } else {
            const errText = cleanupRes
              ? await cleanupRes.text().catch(() => cleanupRes.statusText)
              : 'network_error';
            console.warn('[FCM] Respons cleanup deviceTokens tidak OK:', {
              status: cleanupRes?.status ?? null,
              error: errText,
            });
          }
        }
      }

      const backupCleanupResults = await Promise.allSettled(
        uniqueStaleTokens.map(async (staleToken) => {
          const delRes = await fetch(
            `${backupTableUrl}?token=eq.${encodeURIComponent(staleToken)}`,
            {
              method: 'DELETE',
              headers: buildSupabaseHeaders(supabaseKey, {
                Prefer: 'return=representation',
              }),
            }
          );
          if (!delRes.ok) {
            return 0;
          }
          const deletedRows = (await delRes.json().catch(() => [])) as unknown;
          return Array.isArray(deletedRows) ? deletedRows.length : 0;
        })
      );

      for (const result of backupCleanupResults) {
        if (result.status === 'fulfilled') {
          cleanedBackupTokensCount += result.value;
        }
      }

      if (cleanedBackupTokensCount > 0) {
        console.log('[FCM] Pembersihan token mati di tabel fcm_tokens berhasil:', {
          removedCount: cleanedBackupTokensCount,
        });
      }
    }

    console.log('[FCM] Ringkasan kirim notifikasi:', {
      tokenCount: tokens.length,
      tokenSource,
      channelId: ANDROID_NOTIFICATION_CHANNEL_ID,
      successCount: sentCount,
      failureCount,
      staleTokenCount: uniqueStaleTokens.length,
      cleanedCount: cleanedDeviceTokensCount,
      cleanedBackupCount: cleanedBackupTokensCount,
      privateTargetFallbackToRoles,
      errorCodes: errorDetails.map((e) => e.code),
    });

    if (sentCount === 0 && failureCount > 0) {
      res.status(502).json({
        success: false,
        ok: false,
        tokenCount: tokens.length,
        tokenSource,
        channelId: ANDROID_NOTIFICATION_CHANNEL_ID,
        successCount: 0,
        sentCount: 0,
        failureCount,
        staleTokenCount: uniqueStaleTokens.length,
        cleanedCount: cleanedDeviceTokensCount,
        cleanedBackupCount: cleanedBackupTokensCount,
        reason: 'all_tokens_failed',
        privateTargetFallbackToRoles,
        error: 'Seluruh token FCM tujuan gagal menerima notifikasi.',
        tokenResponses,
        errorDetails,
      });
      return;
    }

    res.status(200).json({
      success: true,
      ok: true,
      tokenCount: tokens.length,
      tokenSource,
      channelId: ANDROID_NOTIFICATION_CHANNEL_ID,
      successCount: sentCount,
      sentCount,
      failureCount,
      staleTokenCount: uniqueStaleTokens.length,
      cleanedCount: cleanedDeviceTokensCount,
      cleanedBackupCount: cleanedBackupTokensCount,
      tokenResponses,
      ...(privateTargetFallbackToRoles ? { privateTargetFallbackToRoles } : {}),
      ...(errorDetails.length > 0 ? { errorDetails } : {}),
    });
  } catch (err: unknown) {
    const errorObj = err as { message?: string; stack?: string } | undefined;
    const errorMessage = errorObj?.message || String(err);
    console.error('[FCM FATAL ERROR]:', errorMessage, errorObj?.stack);
    res.status(500).json({
      success: false,
      error: errorMessage,
    });
  }
}

export { handler as handleSendNotificationRequest };
