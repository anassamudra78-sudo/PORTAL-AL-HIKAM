/**
 * Template route handler untuk Cloudflare Worker `alhikam-d1-proxy`.
 *
 * Pasang di `src/index.ts` Worker eksternal:
 *   import { handleSyncVersionsRoute, bumpSyncVersion } from './syncVersionsRoutes';
 *   // Di dalam fetch(request, env):
 *   const syncRes = await handleSyncVersionsRoute(request, env, url);
 *   if (syncRes) return syncRes;
 *
 * Setelah setiap write D1 sukses (POST/PATCH/PUT/DELETE):
 *   await bumpSyncVersion(env.DB, 'pulangan'); // atau 'perizinan' | 'santri' | 'keuangan' | 'users' | 'laporan_liburan' | 'mode_liburan' | 'portal_collections'
 *
 * Catatan keamanan:
 * - Seluruh request GET /api/sync/versions wajib mengirim header `x-proxy-key` yang cocok dengan env.PROXY_KEY / env.D1_PROXY_KEY.
 * - Menggunakan query SQL terparameterisasi (`prepare().bind()`).
 */

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface SyncVersionsEnv {
  DB: D1DatabaseLike;
  PROXY_KEY?: string;
  D1_PROXY_KEY?: string;
  ALLOWED_ORIGINS?: string;
}

export type SyncModuleName =
  | 'pulangan'
  | 'perizinan'
  | 'santri'
  | 'users'
  | 'laporan_liburan'
  | 'keuangan'
  | 'mode_liburan'
  | 'portal_collections';

interface SyncVersionRow {
  module: string;
  version: number;
  updated_at: string;
}

function buildCorsHeaders(request: Request, env: SyncVersionsEnv): HeadersInit {
  const origin = request.headers.get('Origin') || '';
  const allowedList = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const allowOrigin =
    allowedList.length === 0
      ? origin || '*'
      : allowedList.includes(origin)
        ? origin
        : allowedList[0];

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, x-proxy-key, Authorization, Cache-Control, Pragma',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: HeadersInit,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

function isAuthorized(request: Request, env: SyncVersionsEnv): boolean {
  const expected = String(env.PROXY_KEY || env.D1_PROXY_KEY || '').trim();
  if (!expected) return false;
  const provided = String(request.headers.get('x-proxy-key') || '').trim();
  if (!provided) return false;
  return timingSafeEqual(provided, expected);
}

/**
 * Menaikkan nomor versi modul di tabel `sync_versions` setelah mutasi D1 berhasil.
 * Aman dipanggil berulang kali (upsert idempoten).
 */
export async function bumpSyncVersion(
  db: D1DatabaseLike,
  moduleName: SyncModuleName | string,
): Promise<void> {
  const cleanModule = String(moduleName || '').trim().toLowerCase();
  if (!cleanModule) return;
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO sync_versions (module, version, updated_at)
       VALUES (?1, 1, ?2)
       ON CONFLICT(module) DO UPDATE SET
         version = sync_versions.version + 1,
         updated_at = excluded.updated_at`,
    )
    .bind(cleanModule, nowIso)
    .run();
}

/**
 * Handler route ringan `GET /api/sync/versions`.
 * Mengembalikan null bila URL bukan `/api/sync/versions`.
 */
export async function handleSyncVersionsRoute(
  request: Request,
  env: SyncVersionsEnv,
  url: URL,
): Promise<Response | null> {
  const pathname = url.pathname.replace(/\/+$/, '');
  if (pathname !== '/api/sync/versions') return null;

  const corsHeaders = buildCorsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (request.method !== 'GET') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405, corsHeaders);
  }

  if (!isAuthorized(request, env)) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401, corsHeaders);
  }

  try {
    const result = await env.DB.prepare(
      'SELECT module, version, updated_at FROM sync_versions ORDER BY module ASC',
    ).all<SyncVersionRow>();

    const versions: Record<string, { version: number; updated_at: string }> = {};
    for (const row of result.results || []) {
      const mod = String(row.module || '').trim();
      if (!mod) continue;
      versions[mod] = {
        version: Number(row.version) || 0,
        updated_at: String(row.updated_at || ''),
      };
    }

    return jsonResponse(
      {
        ok: true,
        server_time: new Date().toISOString(),
        versions,
      },
      200,
      corsHeaders,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Database query failed';
    return jsonResponse({ ok: false, error: msg }, 500, corsHeaders);
  }
}
