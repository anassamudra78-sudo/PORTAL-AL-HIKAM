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
const DEFAULT_D1_PROXY_URL = 'https://alhikam-d1-proxy.anassamudra78.workers.dev';
const D1_FETCH_TIMEOUT_MS = 5_000;
const ANDROID_NOTIFICATION_CHANNEL_ID = 'alhikam_default';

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
const STAFF_BROADCAST_ROLES = new Set([
  'superadmin',
  'dewan_pengasuh',
  'pengurus',
  'asatidz',
]);
const PRIVATE_SCOPED_ROLES = new Set(['santri', 'wali_santri']);

const DEDUP_TTL_MS = 60_000;
const recentNotificationDedupKeys = new Map<string, number>();

function claimServerDedupKey(key: string): boolean {
  const cleanKey = key.trim();
  if (!cleanKey) return true;
  const now = Date.now();
  for (const [k, ts] of recentNotificationDedupKeys.entries()) {
    if (now - ts > DEDUP_TTL_MS) {
      recentNotificationDedupKeys.delete(k);
    }
  }
  const existing = recentNotificationDedupKeys.get(cleanKey);
  if (existing && now - existing < DEDUP_TTL_MS) {
    return false;
  }
  recentNotificationDedupKeys.set(cleanKey, now);
  return true;
}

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

function resolveSafeD1ProxyUrl(): string {
  const candidates = [
    process.env.D1_PROXY_URL,
    process.env.VITE_D1_PROXY_URL,
    DEFAULT_D1_PROXY_URL,
  ];
  for (const candidate of candidates) {
    const trimmed = cleanEnvValue(candidate).replace(/\/+$/, '');
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      }
    } catch {
      console.warn('[FCM] URL D1 proxy pada environment tidak valid dan dilewati.');
    }
  }
  return DEFAULT_D1_PROXY_URL;
}

async function fetchD1WithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), D1_FETCH_TIMEOUT_MS) : null;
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

function isAllAudienceToken(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return (
    slug === 'all' ||
    slug === 'semua' ||
    slug === 'umum' ||
    slug === 'semua_lini' ||
    slug === 'all_roles'
  );
}

function normalizeRoleAlias(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!slug) return null;
  if (slug === 'superadmin' || slug === 'super_admin' || slug === 'admin_utama') {
    return 'superadmin';
  }
  if (slug === 'dewan_pengasuh' || slug === 'pengasuh' || slug === 'kyai' || slug === 'bu_nyai') {
    return 'dewan_pengasuh';
  }
  if (
    slug === 'pengurus' ||
    slug === 'admin_putri' ||
    slug === 'admin_putra' ||
    slug === 'admin_pembantu' ||
    slug === 'staf' ||
    slug === 'staff' ||
    slug === 'bendahara' ||
    slug === 'keamanan'
  ) {
    return 'pengurus';
  }
  if (
    slug === 'asatidz' ||
    slug === 'ustaz' ||
    slug === 'ustadz' ||
    slug === 'ustadzah' ||
    slug === 'guru' ||
    slug === 'pengajar'
  ) {
    return 'asatidz';
  }
  if (slug === 'santri' || slug === 'siswa' || slug === 'murid') {
    return 'santri';
  }
  if (slug === 'wali_santri' || slug === 'wali' || slug === 'orang_tua' || slug === 'ortu') {
    return 'wali_santri';
  }
  return null;
}

function normalizeTargetRoles(raw: unknown): { broadcastAll: boolean; roles: string[] } {
  if (!raw || isAllAudienceToken(raw)) {
    return { broadcastAll: true, roles: [] };
  }
  const items = Array.isArray(raw) ? raw : [raw];
  if (items.length === 0 || items.some((item) => isAllAudienceToken(item))) {
    return { broadcastAll: true, roles: [] };
  }
  const valid: string[] = [];
  for (const item of items) {
    const normalized = normalizeRoleAlias(item);
    if (normalized && VALID_ROLES.has(normalized) && !valid.includes(normalized)) {
      valid.push(normalized);
    }
  }
  return { broadcastAll: false, roles: valid };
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

function buildD1Headers(proxyKey: string, hasJsonBody = false): Record<string, string> {
  const safeKey = sanitizeHeaderValue(proxyKey);
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (safeKey) {
    headers['x-proxy-key'] = safeKey;
  }
  if (hasJsonBody) {
    headers['Content-Type'] = 'application/json';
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
    const { broadcastAll: targetBroadcastAll, roles: targetRoles } = normalizeTargetRoles(
      bodyObj.targetRoles ?? bodyObj.targetPeran
    );
    const includeSuperadmin = bodyObj.includeSuperadmin !== false;
    const targetSantriIds = normalizeTargetIds(bodyObj.targetSantriId, bodyObj.targetSantriIds);
    const targetUserIds = normalizeTargetIds(bodyObj.targetUserId, bodyObj.targetUserIds);
    const hasPrivateTarget = targetSantriIds.length > 0 || targetUserIds.length > 0;
    const targetUrl = sanitizePortalUrl(bodyObj.url);
    const kodeIzin = cleanText(bodyObj.kodeIzin, 64);
    const eventName = cleanText(bodyObj.event, 48);
    const rawTag = cleanText(bodyObj.tag, 120);
    const effectiveTag =
      rawTag ||
      (kodeIzin ? `alhikam-izin-${kodeIzin}-${eventName || 'update'}` : 'alhikam-fcm-notification');
    const dedupKey = cleanText(bodyObj.dedupKey, 160) || rawTag || (kodeIzin ? effectiveTag : '');
    const isIzinScoped = Boolean(kodeIzin) || effectiveTag.startsWith('alhikam-izin-');
    const fallbackBodyTokens = extractTokensFromBody(bodyObj.tokens);

    if (!title || !messageBody) {
      res.status(400).json({ success: false, error: 'Judul dan isi notifikasi wajib diisi.' });
      return;
    }

    if (dedupKey && !claimServerDedupKey(dedupKey)) {
      console.log('[FCM] Permintaan notifikasi duplikat dilewati (dedupKey TTL):', {
        dedupKey,
        tag: effectiveTag,
      });
      res.status(200).json({
        success: true,
        ok: true,
        skipped: true,
        deduplicated: true,
        reason: 'duplicate_dedup_key',
        tag: effectiveTag,
        tokenCount: 0,
        successCount: 0,
        sentCount: 0,
        failureCount: 0,
      });
      return;
    }

    const d1ProxyUrl = resolveSafeD1ProxyUrl();
    const d1ProxyKey = sanitizeHeaderValue(
      cleanEnvValue(process.env.D1_PROXY_KEY) ||
        cleanEnvValue(process.env.PROXY_KEY) ||
        cleanEnvValue(process.env.VITE_PROXY_KEY)
    );

    let entries: Array<DeviceTokenEntry | string> = [];
    let dbTokens: string[] = [];
    let dbReadFailed = false;
    let privateTargetNoMatch = false;
    const privateTargetFallbackToRoles = false;
    const fcmTokensUrl = `${d1ProxyUrl}/api/fcm-tokens`;

    const extractNormalizedEntryRoles = (entry: DeviceTokenEntry | string): string[] => {
      if (!entry || typeof entry === 'string' || typeof entry !== 'object') {
        return [];
      }
      const rawEntryRoles: unknown[] = [];
      if (typeof entry.role === 'string' && entry.role.trim()) {
        rawEntryRoles.push(entry.role);
      }
      if (Array.isArray(entry.roles)) {
        rawEntryRoles.push(...entry.roles);
      }
      const normalized = new Set<string>();
      for (const item of rawEntryRoles) {
        const alias = normalizeRoleAlias(item);
        if (alias && VALID_ROLES.has(alias)) {
          normalized.add(alias);
        }
      }
      return Array.from(normalized);
    };

    const matchEntriesByRoles = (
      list: Array<DeviceTokenEntry | string>,
      allowedRoles: string[]
    ) =>
      list.filter((entry) => {
        const roles = extractNormalizedEntryRoles(entry);
        // Tolak token tanpa role / role kosong atau null.
        if (roles.length === 0) return false;
        if (allowedRoles.length === 0) {
          return isIzinScoped ? roles.some((r) => STAFF_BROADCAST_ROLES.has(r)) : true;
        }
        return roles.some((r) => allowedRoles.includes(r));
      });

    if (d1ProxyUrl && d1ProxyKey) {
      let fetchRes: Response | null = null;
      try {
        fetchRes = await fetchD1WithTimeout(fcmTokensUrl, {
          method: 'GET',
          headers: buildD1Headers(d1ProxyKey, false),
        });
      } catch (fetchErr) {
        dbReadFailed = true;
        console.warn('[FCM] Gagal mengakses D1 /api/fcm-tokens:', fetchErr);
      }

      if (fetchRes && fetchRes.status !== 200 && fetchRes.status !== 201) {
        dbReadFailed = true;
        const errText = await fetchRes.text().catch(() => fetchRes.statusText);
        console.error('[FCM] Membaca token dari D1 /api/fcm-tokens gagal:', fetchRes.status, errText);
      } else if (fetchRes) {
        const json = (await fetchRes.json().catch(() => null)) as unknown;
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

        entries = rawList.map((raw) => {
          if (typeof raw === 'string') return raw;
          if (!raw || typeof raw !== 'object') return {};
          const r = raw as Record<string, unknown>;
          let linkedSantriIds: unknown =
            r.linkedSantriIds ?? r.linked_santri_ids ?? r.linked_santri_ids_json;
          if (!Array.isArray(linkedSantriIds) && typeof linkedSantriIds === 'string') {
            const rawLinked = linkedSantriIds;
            try {
              linkedSantriIds = JSON.parse(rawLinked) as unknown;
            } catch {
              linkedSantriIds = rawLinked.split(',').map((s) => s.trim()).filter(Boolean);
            }
          }
          let roles: unknown = r.roles ?? r.roles_json;
          if (!Array.isArray(roles) && typeof roles === 'string') {
            const rawRoles = roles;
            try {
              roles = JSON.parse(rawRoles) as unknown;
            } catch {
              roles = rawRoles.split(',').map((s) => s.trim()).filter(Boolean);
            }
          }
          return {
            ...r,
            userId: r.userId ?? r.user_id,
            linkedSantriIds,
            roles,
          } as DeviceTokenEntry;
        });

        let matchedEntries: Array<DeviceTokenEntry | string> = [];
        if (hasPrivateTarget) {
          const staffRolesRequested = targetRoles.filter((r) => STAFF_BROADCAST_ROLES.has(r));
          const privateRolesRequested = targetBroadcastAll
            ? isIzinScoped
              ? []
              : Array.from(PRIVATE_SCOPED_ROLES)
            : targetRoles.filter((r) => PRIVATE_SCOPED_ROLES.has(r));

          const staffMatched =
            staffRolesRequested.length > 0
              ? matchEntriesByRoles(entries, staffRolesRequested)
              : [];

          const privateMatched = entries.filter((entry) => {
            const roles = extractNormalizedEntryRoles(entry);
            // Tolak token tanpa role / role kosong atau null.
            if (roles.length === 0) return false;
            if (
              privateRolesRequested.length > 0 &&
              !roles.some((r) => privateRolesRequested.includes(r))
            ) {
              return false;
            }
            if (privateRolesRequested.length === 0 && !targetBroadcastAll) {
              return false;
            }
            if (typeof entry !== 'object' || !entry) return false;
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

          if (privateMatched.length === 0) {
            privateTargetNoMatch = true;
            console.warn('[FCM] Target privat menghasilkan 0 token (fallback broadcast dinonaktifkan):', {
              targetUserIds,
              targetSantriIds,
              targetRoles,
              dbEntryCount: entries.length,
            });
          }

          matchedEntries = [...staffMatched, ...privateMatched];
        } else if (!targetBroadcastAll) {
          const safeRoles = isIzinScoped
            ? targetRoles.filter((r) => STAFF_BROADCAST_ROLES.has(r))
            : targetRoles.length > 0 && includeSuperadmin
            ? Array.from(new Set([...targetRoles, 'superadmin']))
            : targetRoles;
          matchedEntries =
            safeRoles.length > 0 ? matchEntriesByRoles(entries, safeRoles) : [];
        } else {
          matchedEntries = matchEntriesByRoles(entries, []);
        }

        dbTokens = Array.from(new Set(matchedEntries.map(extractEntryToken).filter(Boolean)));
      }
    }

    const dbReadOk = Boolean(d1ProxyUrl && d1ProxyKey && !dbReadFailed);
    // Jangan fallback ke body.tokens bila pembacaan D1 berhasil pada event privat atau IZN-*
    const allowBodyFallback =
      fallbackBodyTokens.length > 0 && (!dbReadOk || (!hasPrivateTarget && !isIzinScoped));

    let tokens: string[] = [];
    let tokenSource: 'db' | 'fcm_tokens' | 'request_body' | 'none' = 'none';

    if (dbTokens.length > 0) {
      tokens = dbTokens;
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
        : dbReadFailed
        ? 'd1_read_failed'
        : hasPrivateTarget && privateTargetNoMatch
        ? 'private_target_no_match'
        : !targetBroadcastAll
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
          : emptyReason === 'd1_read_failed'
          ? 'Gagal membaca daftar token FCM dari D1 dan tidak ada token cadangan yang valid.'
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
        data: {
          title,
          body: messageBody,
          url: targetUrl,
          channelId: ANDROID_NOTIFICATION_CHANNEL_ID,
          tag: effectiveTag,
          ...(kodeIzin ? { kodeIzin } : {}),
          ...(eventName ? { event: eventName } : {}),
        },
        android: {
          priority: 'high',
          notification: {
            title,
            body: messageBody,
            tag: effectiveTag,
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

    if (uniqueStaleTokens.length > 0 && d1ProxyUrl && d1ProxyKey) {
      const cleanupResults = await Promise.allSettled(
        uniqueStaleTokens.map(async (staleToken) => {
          const delRes = await fetchD1WithTimeout(
            `${fcmTokensUrl}?token=${encodeURIComponent(staleToken)}`,
            {
              method: 'DELETE',
              headers: buildD1Headers(d1ProxyKey, true),
              body: JSON.stringify({ token: staleToken }),
            }
          );
          if (delRes.status !== 200 && delRes.status !== 201) {
            return 0;
          }
          return 1;
        })
      );

      for (const result of cleanupResults) {
        if (result.status === 'fulfilled') {
          cleanedDeviceTokensCount += result.value;
          cleanedBackupTokensCount += result.value;
        }
      }

      if (cleanedDeviceTokensCount > 0) {
        console.log('[FCM] Pembersihan token mati di D1 /api/fcm-tokens berhasil:', {
          removedCount: cleanedDeviceTokensCount,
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
