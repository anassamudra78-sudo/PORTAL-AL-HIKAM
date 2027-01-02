/**
 * PORTAL AL-HIKAM — Route Handler `/api/santri` & `/api/pulangan`
 * untuk Cloudflare Worker `alhikam-d1-proxy`
 *
 * Fitur utama:
 * 1. Jika tabel `santri` tidak ada di D1 (`D1_ERROR: no such table: santri`),
 *    TIDAK melempar HTTP 500 — otomatis fallback membaca dari `portal_collections` (`key = 'santri'`).
 * 2. Endpoint `/api/pulangan` tetap berjalan normal (GET/POST/PATCH) dengan
 *    memperkaya relasi santri dari `portal_collections` (`key = 'santri'`) ketika tabel `santri` tidak ada.
 * 3. Bila tabel `pulangan` juga belum ada (`no such table: pulangan`), otomatis
 *    fallback membaca/menulis ke `portal_collections` (`key = 'perizinan'`).
 * 4. Format respons JSON identik dengan kontrak `src/services/d1Client.ts`:
 *    `{ data, limit, offset, total, hasMore }`.
 *
 * Cara pasang di `src/index.ts` Worker eksternal:
 *   import { handleSantriPulanganRoute } from './santriPulanganRoutes';
 *   // Di dalam fetch(request, env):
 *   const spRes = await handleSantriPulanganRoute(request, env, url);
 *   if (spRes) return spRes;
 */

import { bumpSyncVersion } from './syncVersionsRoutes';

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; success?: boolean }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface SantriPulanganEnv {
  DB: D1DatabaseLike;
  PROXY_KEY?: string;
  D1_PROXY_KEY?: string;
  ALLOWED_ORIGINS?: string;
}

type JsonObject = Record<string, unknown>;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

function buildCorsHeaders(request: Request, env: SantriPulanganEnv): HeadersInit {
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
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, OPTIONS',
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

function isAuthorized(request: Request, env: SantriPulanganEnv): boolean {
  const expected = String(env.PROXY_KEY || env.D1_PROXY_KEY || '').trim();
  if (!expected) return false;
  const provided = String(request.headers.get('x-proxy-key') || '').trim();
  if (!provided) return false;
  return timingSafeEqual(provided, expected);
}

function clampLimit(raw: string | null): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(num)));
}

function clampOffset(raw: string | null): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

function isNoSuchTableError(err: unknown, tableName?: string): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (!/no such table:/i.test(msg)) return false;
  if (!tableName) return true;
  return new RegExp(`no such table:\\s*${tableName}\\b`, 'i').test(msg);
}

function safeParseJson<T = unknown>(raw: unknown): T | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return raw as T;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

function normalizeRowObject(row: JsonObject): JsonObject {
  const parsedData = safeParseJson<JsonObject>(row.data_json);
  if (parsedData && typeof parsedData === 'object' && !Array.isArray(parsedData)) {
    const merged: JsonObject = { ...parsedData };
    for (const [k, v] of Object.entries(row)) {
      if (k === 'data_json') continue;
      if (merged[k] === undefined && v !== null && v !== undefined) {
        merged[k] = v;
      }
    }
    return merged;
  }
  return row;
}

async function readCollectionArray(
  db: D1DatabaseLike,
  key: 'santri' | 'perizinan',
): Promise<JsonObject[]> {
  const row = await db
    .prepare('SELECT data FROM portal_collections WHERE key = ?1 LIMIT 1')
    .bind(key)
    .first<{ data?: unknown }>();
  if (!row || row.data === undefined || row.data === null) return [];
  const parsed = safeParseJson<unknown>(row.data);
  if (Array.isArray(parsed)) {
    return parsed.filter((item): item is JsonObject => Boolean(item && typeof item === 'object'));
  }
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { data?: unknown }).data)) {
    return ((parsed as { data: unknown[] }).data).filter(
      (item): item is JsonObject => Boolean(item && typeof item === 'object'),
    );
  }
  return [];
}

async function writeCollectionArray(
  db: D1DatabaseLike,
  key: 'santri' | 'perizinan',
  items: JsonObject[],
): Promise<void> {
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO portal_collections (key, data, updated_at)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET
         data = excluded.data,
         updated_at = excluded.updated_at`,
    )
    .bind(key, JSON.stringify(items), nowIso)
    .run();
}

async function safeBumpSyncVersion(
  db: D1DatabaseLike,
  moduleName: 'santri' | 'pulangan',
): Promise<void> {
  try {
    await bumpSyncVersion(db, moduleName);
  } catch {
    // Jangan gagalkan mutasi bila tabel sync_versions belum dimigrasi
  }
}

function buildSantriLookup(santriRows: JsonObject[]): Map<string, JsonObject> {
  const map = new Map<string, JsonObject>();
  for (const s of santriRows) {
    const id = String(s.id ?? '').trim();
    const nis = String(s.nis ?? '').trim();
    if (id) map.set(id, s);
    if (nis) map.set(nis, s);
  }
  return map;
}

function matchesSantriQuery(row: JsonObject, qLower: string): boolean {
  if (!qLower) return true;
  const hay = [
    row.id,
    row.nis,
    row.nama,
    row.asrama,
    row.kamar,
    row.namaKelas,
    row.nama_kelas,
    row.jenjang,
  ]
    .map((v) => String(v ?? '').toLowerCase())
    .join(' ');
  return hay.includes(qLower);
}

function enrichPulanganRow(row: JsonObject, santriMap: Map<string, JsonObject>): JsonObject {
  const normalized = normalizeRowObject(row);
  const santriKey = String(
    normalized.santriId ?? normalized.santri_id ?? normalized.nisSantri ?? normalized.nis_santri ?? '',
  ).trim();
  const s = santriKey ? santriMap.get(santriKey) : undefined;
  if (!s) return normalized;

  return {
    ...normalized,
    santriId: normalized.santriId ?? normalized.santri_id ?? s.id,
    namaSantri: normalized.namaSantri ?? normalized.nama_santri ?? s.nama,
    nisSantri: normalized.nisSantri ?? normalized.nis_santri ?? s.nis,
    asrama: normalized.asrama ?? s.asrama,
    kamar: normalized.kamar ?? s.kamar,
    namaKelas: normalized.namaKelas ?? normalized.nama_kelas ?? s.namaKelas ?? s.nama_kelas,
  };
}

async function handleLoadSantriMap(db: D1DatabaseLike): Promise<Map<string, JsonObject>> {
  try {
    const res = await db.prepare('SELECT * FROM santri').all<JsonObject>();
    const rows = (res.results || []).map(normalizeRowObject);
    return buildSantriLookup(rows);
  } catch (err) {
    if (isNoSuchTableError(err, 'santri')) {
      const fallbackRows = await readCollectionArray(db, 'santri');
      return buildSantriLookup(fallbackRows);
    }
    return new Map<string, JsonObject>();
  }
}

async function handleGetSantri(
  env: SantriPulanganEnv,
  url: URL,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const limit = clampLimit(url.searchParams.get('limit'));
  const offset = clampOffset(url.searchParams.get('offset'));
  const q = (url.searchParams.get('q') || '').trim();
  const qLower = q.toLowerCase();

  try {
    if (q) {
      const likePattern = `%${qLower}%`;
      const countRes = await env.DB.prepare(
        `SELECT COUNT(*) AS total FROM santri
         WHERE LOWER(COALESCE(id, '')) LIKE ?1
            OR LOWER(COALESCE(nis, '')) LIKE ?1
            OR LOWER(COALESCE(nama, '')) LIKE ?1
            OR LOWER(COALESCE(asrama, '')) LIKE ?1`,
      )
        .bind(likePattern)
        .first<{ total?: number }>();
      const rowsRes = await env.DB.prepare(
        `SELECT * FROM santri
         WHERE LOWER(COALESCE(id, '')) LIKE ?1
            OR LOWER(COALESCE(nis, '')) LIKE ?1
            OR LOWER(COALESCE(nama, '')) LIKE ?1
            OR LOWER(COALESCE(asrama, '')) LIKE ?1
         ORDER BY nama ASC
         LIMIT ?2 OFFSET ?3`,
      )
        .bind(likePattern, limit, offset)
        .all<JsonObject>();
      const data = (rowsRes.results || []).map(normalizeRowObject);
      const total = Number(countRes?.total ?? data.length);
      return jsonResponse(
        {
          data,
          limit,
          offset,
          total,
          hasMore: offset + data.length < total,
        },
        200,
        corsHeaders,
      );
    }

    const countRes = await env.DB.prepare('SELECT COUNT(*) AS total FROM santri').first<{
      total?: number;
    }>();
    const rowsRes = await env.DB.prepare(
      'SELECT * FROM santri ORDER BY nama ASC LIMIT ?1 OFFSET ?2',
    )
      .bind(limit, offset)
      .all<JsonObject>();
    const data = (rowsRes.results || []).map(normalizeRowObject);
    const total = Number(countRes?.total ?? data.length);
    return jsonResponse(
      {
        data,
        limit,
        offset,
        total,
        hasMore: offset + data.length < total,
      },
      200,
      corsHeaders,
    );
  } catch (err) {
    if (!isNoSuchTableError(err, 'santri')) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca tabel santri.';
      return jsonResponse({ error: msg }, 500, corsHeaders);
    }

    // Fallback aman: baca dari portal_collections (key = 'santri')
    try {
      const allSantri = await readCollectionArray(env.DB, 'santri');
      const filtered = qLower
        ? allSantri.filter((row) => matchesSantriQuery(row, qLower))
        : allSantri;
      const total = filtered.length;
      const data = filtered.slice(offset, offset + limit);
      return jsonResponse(
        {
          data,
          limit,
          offset,
          total,
          hasMore: offset + data.length < total,
          source: 'portal_collections',
        },
        200,
        corsHeaders,
      );
    } catch (fallbackErr) {
      const msg =
        fallbackErr instanceof Error
          ? fallbackErr.message
          : 'Gagal membaca santri dari portal_collections.';
      return jsonResponse({ error: msg }, 500, corsHeaders);
    }
  }
}

async function handlePostSantri(
  request: Request,
  env: SantriPulanganEnv,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as JsonObject | null;
  if (!body || typeof body !== 'object') {
    return jsonResponse({ error: 'Payload JSON tidak valid.' }, 400, corsHeaders);
  }
  const id = String(body.id ?? '').trim();
  if (!id) {
    return jsonResponse({ error: 'Field id wajib diisi.' }, 400, corsHeaders);
  }
  const nowIso = new Date().toISOString();

  try {
    await env.DB.prepare(
      `INSERT INTO santri (id, nis, nama, gender, asrama, kamar, kelas_id, status, data_json, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
       ON CONFLICT(id) DO UPDATE SET
         nis = excluded.nis,
         nama = excluded.nama,
         gender = excluded.gender,
         asrama = excluded.asrama,
         kamar = excluded.kamar,
         kelas_id = excluded.kelas_id,
         status = excluded.status,
         data_json = excluded.data_json,
         updated_at = excluded.updated_at`,
    )
      .bind(
        id,
        body.nis != null ? String(body.nis) : null,
        body.nama != null ? String(body.nama) : null,
        body.gender != null ? String(body.gender) : body.jenisKelamin != null ? String(body.jenisKelamin) : null,
        body.asrama != null ? String(body.asrama) : null,
        body.kamar != null ? String(body.kamar) : null,
        body.kelas_id != null ? String(body.kelas_id) : body.kelasId != null ? String(body.kelasId) : null,
        body.status != null ? String(body.status) : 'aktif',
        JSON.stringify(body),
        nowIso,
      )
      .run();

    await safeBumpSyncVersion(env.DB, 'santri');
    return jsonResponse({ ok: true, data: body }, 200, corsHeaders);
  } catch (err) {
    if (!isNoSuchTableError(err, 'santri')) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan santri.';
      return jsonResponse({ error: msg }, 500, corsHeaders);
    }

    // Fallback aman: upsert ke portal_collections (key = 'santri')
    try {
      const existing = await readCollectionArray(env.DB, 'santri');
      const idx = existing.findIndex((item) => String(item.id ?? '').trim() === id);
      const nextList = [...existing];
      if (idx >= 0) {
        nextList[idx] = { ...existing[idx], ...body };
      } else {
        nextList.unshift(body);
      }
      await writeCollectionArray(env.DB, 'santri', nextList);
      await safeBumpSyncVersion(env.DB, 'santri');
      return jsonResponse(
        { ok: true, data: idx >= 0 ? nextList[idx] : body, source: 'portal_collections' },
        200,
        corsHeaders,
      );
    } catch (fallbackErr) {
      const msg =
        fallbackErr instanceof Error
          ? fallbackErr.message
          : 'Gagal menyimpan santri ke portal_collections.';
      return jsonResponse({ error: msg }, 500, corsHeaders);
    }
  }
}

async function handleGetPulangan(
  env: SantriPulanganEnv,
  url: URL,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const limit = clampLimit(url.searchParams.get('limit'));
  const offset = clampOffset(url.searchParams.get('offset'));
  const statusFilter = (url.searchParams.get('status') || '').trim();

  // Selalu siapkan santriMap (otomatis fallback ke portal_collections bila tabel santri tidak ada)
  const santriMap = await handleLoadSantriMap(env.DB);

  try {
    // Query langsung tabel pulangan tanpa JOIN keras ke tabel santri agar aman saat tabel santri belum ada
    let total = 0;
    let rawRows: JsonObject[] = [];
    if (statusFilter) {
      const countRes = await env.DB.prepare(
        'SELECT COUNT(*) AS total FROM pulangan WHERE status = ?1',
      )
        .bind(statusFilter)
        .first<{ total?: number }>();
      const rowsRes = await env.DB.prepare(
        'SELECT * FROM pulangan WHERE status = ?1 ORDER BY updated_at DESC LIMIT ?2 OFFSET ?3',
      )
        .bind(statusFilter, limit, offset)
        .all<JsonObject>();
      total = Number(countRes?.total ?? 0);
      rawRows = rowsRes.results || [];
    } else {
      const countRes = await env.DB.prepare('SELECT COUNT(*) AS total FROM pulangan').first<{
        total?: number;
      }>();
      const rowsRes = await env.DB.prepare(
        'SELECT * FROM pulangan ORDER BY updated_at DESC LIMIT ?1 OFFSET ?2',
      )
        .bind(limit, offset)
        .all<JsonObject>();
      total = Number(countRes?.total ?? 0);
      rawRows = rowsRes.results || [];
    }

    const data = rawRows.map((row) => enrichPulanganRow(row, santriMap));
    return jsonResponse(
      {
        data,
        limit,
        offset,
        total,
        hasMore: offset + data.length < total,
      },
      200,
      corsHeaders,
    );
  } catch (err) {
    if (!isNoSuchTableError(err, 'pulangan') && !isNoSuchTableError(err, 'santri')) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca tabel pulangan.';
      return jsonResponse({ error: msg }, 500, corsHeaders);
    }

    // Fallback aman: baca dari portal_collections (key = 'perizinan') & perkaya dari santriMap
    try {
      const allPerizinan = await readCollectionArray(env.DB, 'perizinan');
      const filtered = statusFilter
        ? allPerizinan.filter((item) => String(item.status ?? '').trim() === statusFilter)
        : allPerizinan;
      const total = filtered.length;
      const data = filtered
        .slice(offset, offset + limit)
        .map((row) => enrichPulanganRow(row, santriMap));
      return jsonResponse(
        {
          data,
          limit,
          offset,
          total,
          hasMore: offset + data.length < total,
          source: 'portal_collections',
        },
        200,
        corsHeaders,
      );
    } catch (fallbackErr) {
      const msg =
        fallbackErr instanceof Error
          ? fallbackErr.message
          : 'Gagal membaca pulangan dari portal_collections.';
      return jsonResponse({ error: msg }, 500, corsHeaders);
    }
  }
}

async function handleUpsertPulangan(
  request: Request,
  env: SantriPulanganEnv,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as JsonObject | null;
  if (!body || typeof body !== 'object') {
    return jsonResponse({ error: 'Payload JSON tidak valid.' }, 400, corsHeaders);
  }
  const id = String(body.id ?? '').trim();
  if (!id) {
    return jsonResponse({ error: 'Field id wajib diisi.' }, 400, corsHeaders);
  }

  const santriMap = await handleLoadSantriMap(env.DB);
  const enriched = enrichPulanganRow(body, santriMap);
  const nowIso = new Date().toISOString();
  const santriId = String(enriched.santriId ?? enriched.santri_id ?? '').trim();
  const kodeIzin = enriched.kodeIzin ?? enriched.kode_izin ?? null;
  const status = enriched.status ?? null;
  const jenisIzin = enriched.jenisIzin ?? enriched.jenis_izin ?? null;
  const periodeId = enriched.periodeId ?? enriched.periode_id ?? null;
  const waktuKeluar =
    enriched.waktuKeluarAktual ?? enriched.waktuKeluarRencana ?? enriched.waktu_keluar ?? null;
  const waktuKembali = enriched.waktuKembaliAktual ?? enriched.waktu_kembali ?? null;

  try {
    await env.DB.prepare(
      `INSERT INTO pulangan (id, kode_izin, santri_id, status, jenis_izin, periode_id, waktu_keluar, waktu_kembali, data_json, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
       ON CONFLICT(id) DO UPDATE SET
         kode_izin = COALESCE(excluded.kode_izin, pulangan.kode_izin),
         santri_id = COALESCE(NULLIF(excluded.santri_id, ''), pulangan.santri_id),
         status = COALESCE(excluded.status, pulangan.status),
         jenis_izin = COALESCE(excluded.jenis_izin, pulangan.jenis_izin),
         periode_id = COALESCE(excluded.periode_id, pulangan.periode_id),
         waktu_keluar = COALESCE(excluded.waktu_keluar, pulangan.waktu_keluar),
         waktu_kembali = COALESCE(excluded.waktu_kembali, pulangan.waktu_kembali),
         data_json = excluded.data_json,
         updated_at = excluded.updated_at`,
    )
      .bind(
        id,
        kodeIzin != null ? String(kodeIzin) : null,
        santriId,
        status != null ? String(status) : null,
        jenisIzin != null ? String(jenisIzin) : null,
        periodeId != null ? String(periodeId) : null,
        waktuKeluar != null ? String(waktuKeluar) : null,
        waktuKembali != null ? String(waktuKembali) : null,
        JSON.stringify(enriched),
        nowIso,
      )
      .run();

    await safeBumpSyncVersion(env.DB, 'pulangan');
    return jsonResponse({ ok: true, data: enriched }, 200, corsHeaders);
  } catch (err) {
    if (!isNoSuchTableError(err, 'pulangan') && !isNoSuchTableError(err, 'santri')) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan data pulangan.';
      return jsonResponse({ error: msg }, 500, corsHeaders);
    }

    // Fallback aman: upsert/merge ke portal_collections (key = 'perizinan')
    try {
      const existing = await readCollectionArray(env.DB, 'perizinan');
      const idx = existing.findIndex((item) => String(item.id ?? '').trim() === id);
      const nextList = [...existing];
      if (idx >= 0) {
        nextList[idx] = { ...existing[idx], ...enriched };
      } else {
        nextList.unshift(enriched);
      }
      await writeCollectionArray(env.DB, 'perizinan', nextList);
      await safeBumpSyncVersion(env.DB, 'pulangan');
      return jsonResponse(
        { ok: true, data: idx >= 0 ? nextList[idx] : enriched, source: 'portal_collections' },
        200,
        corsHeaders,
      );
    } catch (fallbackErr) {
      const msg =
        fallbackErr instanceof Error
          ? fallbackErr.message
          : 'Gagal menyimpan pulangan ke portal_collections.';
      return jsonResponse({ error: msg }, 500, corsHeaders);
    }
  }
}

/**
 * Router utama untuk `/api/santri` dan `/api/pulangan`.
 * Mengembalikan `null` bila pathname tidak cocok.
 */
export async function handleSantriPulanganRoute(
  request: Request,
  env: SantriPulanganEnv,
  url: URL,
): Promise<Response | null> {
  const pathname = url.pathname.replace(/\/+$/, '');
  const isSantri = pathname === '/api/santri';
  const isPulangan = pathname === '/api/pulangan';
  if (!isSantri && !isPulangan) return null;

  const corsHeaders = buildCorsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (!isAuthorized(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401, corsHeaders);
  }

  if (isSantri) {
    if (request.method === 'GET') return handleGetSantri(env, url, corsHeaders);
    if (request.method === 'POST') return handlePostSantri(request, env, corsHeaders);
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  if (request.method === 'GET') return handleGetPulangan(env, url, corsHeaders);
  if (request.method === 'POST' || request.method === 'PATCH' || request.method === 'PUT') {
    return handleUpsertPulangan(request, env, corsHeaders);
  }
  return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
}
