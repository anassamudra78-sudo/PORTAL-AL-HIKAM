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
  nama?: unknown;
  name?: unknown;
  userId?: unknown;
  [key: string]: unknown;
}

const DEFAULT_PORTAL_URL = 'https://portal-al-hikam.vercel.app/';
const DEFAULT_SUPABASE_URL = 'https://wlklwierujftnbqseviv.supabase.co';
const DEFAULT_SUPABASE_API_KEY = 'sb_publishable_lCgWxulpD0JLVR10YUIlCA_qwuH0SgV';
const DEVICE_TOKENS_KEY = 'deviceTokens';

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

function sanitizePortalUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    return DEFAULT_PORTAL_URL;
  }
  try {
    const parsed = new URL(value.trim());
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'portal-al-hikam.vercel.app'
    ) {
      return parsed.toString();
    }
  } catch {
    // Abaikan URL tidak valid dan gunakan default
  }
  return DEFAULT_PORTAL_URL;
}

function normalizeTargetRoles(raw: unknown): string[] {
  if (!raw || raw === 'semua') return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const valid: string[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      const normalized = item.trim().toLowerCase();
      if (normalized === 'semua') return [];
      if (VALID_ROLES.has(normalized) && !valid.includes(normalized)) {
        valid.push(normalized);
      }
    }
  }
  return valid;
}

function extractEntryToken(entry: DeviceTokenEntry | null | undefined): string {
  if (!entry || typeof entry !== 'object') return '';
  const raw =
    typeof entry.token === 'string'
      ? entry.token.trim()
      : typeof entry.fcm_token === 'string'
      ? entry.fcm_token.trim()
      : '';
  if (!raw || raw.startsWith('web-pwa:') || raw.startsWith('ios-pwa:')) {
    return '';
  }
  return raw;
}

function buildSupabaseHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: apiKey,
    Accept: 'application/json',
  };
  if (apiKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function getFirebaseAdminApp(): App | null {
  if (getApps().length > 0) {
    return getApp();
  }
  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY || '';
  const privateKey = privateKeyRaw.replace(/\\n/g, '\n').trim();

  if (!projectId || !clientEmail || !privateKey) {
    return null;
  }

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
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

export async function handleSendNotificationRequest(
  req: NotificationApiRequest,
  res: NotificationApiResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Gunakan POST.' });
    return;
  }

  try {
    const bodyObj = await readJsonBody(req);
    const title = cleanText(bodyObj.title, 160);
    const messageBody = cleanText(bodyObj.body, 600);
    const targetRoles = normalizeTargetRoles(bodyObj.targetRoles);
    const targetUrl = sanitizePortalUrl(bodyObj.url);

    if (!title || !messageBody) {
      res.status(400).json({ error: 'Judul dan isi notifikasi wajib diisi.' });
      return;
    }

    const firebaseApp = getFirebaseAdminApp();
    if (!firebaseApp) {
      res.status(200).json({
        ok: false,
        skipped: true,
        message: 'Kredensial Firebase Admin belum dikonfigurasi di environment server.',
      });
      return;
    }

    const supabaseUrl = (
      process.env.SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      DEFAULT_SUPABASE_URL
    )
      .trim()
      .replace(/\/+$/, '');
    const supabaseKey = (
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      DEFAULT_SUPABASE_API_KEY
    ).trim();

    if (!supabaseUrl || !supabaseKey) {
      res.status(200).json({
        ok: false,
        skipped: true,
        message: 'Konfigurasi Supabase belum tersedia pada server.',
      });
      return;
    }

    const collectionsUrl = `${supabaseUrl}/rest/v1/portal_collections`;
    const fetchRes = await fetch(
      `${collectionsUrl}?select=key,data&key=eq.${encodeURIComponent(DEVICE_TOKENS_KEY)}`,
      {
        method: 'GET',
        headers: buildSupabaseHeaders(supabaseKey),
      }
    );

    if (!fetchRes.ok) {
      const errText = await fetchRes.text().catch(() => fetchRes.statusText);
      res.status(500).json({
        error: `Gagal membaca deviceTokens dari portal_collections: ${errText || fetchRes.status}`,
      });
      return;
    }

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

    const entries: DeviceTokenEntry[] = Array.isArray(parsedEntries)
      ? (parsedEntries as DeviceTokenEntry[])
      : [];

    const matchedEntries =
      targetRoles.length > 0
        ? entries.filter((entry) => {
            const entryRole =
              typeof entry?.role === 'string' ? entry.role.trim().toLowerCase() : '';
            return Boolean(entryRole && targetRoles.includes(entryRole));
          })
        : entries;

    const tokens = Array.from(new Set(matchedEntries.map(extractEntryToken).filter(Boolean)));

    if (tokens.length === 0) {
      res.status(200).json({ ok: true, sentCount: 0, failureCount: 0 });
      return;
    }

    const messaging = getMessaging(firebaseApp);
    let sentCount = 0;
    let failureCount = 0;
    const staleTokens: string[] = [];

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
        },
        android: {
          priority: 'high',
          notification: {
            title,
            body: messageBody,
            sound: 'default',
            clickAction: targetUrl,
          },
        },
        webpush: {
          notification: {
            title,
            body: messageBody,
            icon: '/logo-alhikam.png',
            requireInteraction: true,
          },
          fcmOptions: {
            link: targetUrl,
          },
        },
      });

      sentCount += batchResult.successCount;
      failureCount += batchResult.failureCount;

      batchResult.responses.forEach((resp, idx) => {
        const code = resp.error?.code;
        if (
          !resp.success &&
          (code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token')
        ) {
          staleTokens.push(chunk[idx]);
        }
      });
    }

    if (staleTokens.length > 0) {
      const staleSet = new Set(staleTokens);
      const cleanedEntries = entries.filter((entry) => {
        const t = extractEntryToken(entry);
        return t && !staleSet.has(t);
      });
      await fetch(`${collectionsUrl}?on_conflict=key`, {
        method: 'POST',
        headers: {
          ...buildSupabaseHeaders(supabaseKey),
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify({
          key: DEVICE_TOKENS_KEY,
          data: cleanedEntries,
          updated_at: new Date().toISOString(),
        }),
      }).catch(() => undefined);
    }

    res.status(200).json({
      ok: true,
      sentCount,
      failureCount,
      cleanedCount: staleTokens.length,
    });
  } catch (err) {
    console.error('Error sending FCM multicast:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Gagal mengirim push notification.',
    });
  }
}

export default handleSendNotificationRequest;
