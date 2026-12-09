import type { IncomingMessage, ServerResponse } from 'node:http';
import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { createClient } from '@supabase/supabase-js';

interface NotificationApiRequest extends IncomingMessage {
  body?: unknown;
}

interface NotificationApiResponse extends ServerResponse {
  status: (code: number) => NotificationApiResponse;
  json: (payload: unknown) => void;
}

const DEFAULT_PORTAL_URL = 'https://portal-al-hikam.vercel.app/';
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
      process.env.VITE_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      ''
    ).trim();
    const supabaseKey = (
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      ''
    ).trim();

    if (!supabaseUrl || !supabaseKey) {
      res.status(200).json({
        ok: false,
        skipped: true,
        message: 'Konfigurasi Supabase belum tersedia pada server.',
      });
      return;
    }

    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let query = supabase.from('fcm_tokens').select('token, role, user_id');
    if (targetRoles.length > 0) {
      query = query.in('role', targetRoles);
    }

    const { data: rows, error: dbError } = await query;
    if (dbError) {
      res.status(500).json({ error: `Gagal membaca token FCM: ${dbError.message}` });
      return;
    }

    const tokens = Array.from(
      new Set(
        (rows || [])
          .map((r) => (typeof r?.token === 'string' ? r.token.trim() : ''))
          .filter(Boolean)
      )
    );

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
            sound: 'default',
            clickAction: targetUrl,
          },
        },
        webpush: {
          fcmOptions: {
            link: targetUrl,
          },
          notification: {
            title,
            body: messageBody,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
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
      await supabase.from('fcm_tokens').delete().in('token', staleTokens);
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
