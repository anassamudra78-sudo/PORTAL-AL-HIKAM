/**
 * PORTAL AL-HIKAM — Route Handler Tabel `users` untuk Cloudflare Worker `alhikam-d1-proxy`
 * Binding D1: `env.DB` (`alhikam-portal-db`)
 * Secret env: `env.PROXY_KEY` (atau `env.D1_PROXY_KEY`)
 *
 * Endpoint yang disediakan:
 *   - OPTIONS /api/users, /api/users/*      -> CORS preflight
 *   - GET     /api/users                    -> query terikat (?limit, ?offset, ?id, ?username, ?kode_akun, ?nis, ?santri_id, ?role, ?q)
 *   - GET     /api/users/:id                -> lookup 1 akun berdasarkan id
 *   - POST    /api/users                    -> insert/upsert 1 akun (atau batch `{ rows: [...] }`)
 *   - POST    /api/users/backfill           -> alias batch upsert non-destructive
 *   - PATCH   /api/users/:id                -> update sebagian kolom terizinkan (allowlist + bound params)
 *   - DELETE  /api/users/:id                -> hapus 1 akun (melindungi SA-001 / superadmin)
 *
 * Jaminan keamanan & kompatibilitas:
 *   - Seluruh query SQL memakai placeholder `?` (parameterized / bound).
 *   - `nis` dan `kode_akun` selalu dipertahankan sebagai TEXT string (menjaga leading zero, contoh: '0104').
 *   - Role lama `admin_putri` dinormalisasi menjadi `pengurus` dengan `komplek: 'Putri'`.
 *   - Validasi header `x-proxy-key` secara timing-safe terhadap secret environment Worker.
 *   - TIDAK pernah membaca, menulis, atau menghapus `portal_collections` maupun `system_meta`.
 */

export interface WorkerD1PreparedStatement {
  bind(...values: unknown[]): WorkerD1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; success?: boolean }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface WorkerD1Database {
  prepare(query: string): WorkerD1PreparedStatement;
  batch?(statements: WorkerD1PreparedStatement[]): Promise<unknown[]>;
}

export interface UsersWorkerEnv {
  DB: WorkerD1Database;
  PROXY_KEY?: string;
  D1_PROXY_KEY?: string;
  ALLOWED_ORIGINS?: string;
}

export interface UserD1Row {
  id: string;
  username: string | null;
  kode_akun: string | null;
  nis: string | null;
  nama: string | null;
  role: string;
  roles_json: string;
  password_hash: string | null;
  activation_code: string | null;
  is_activated: 0 | 1;
  is_active: 0 | 1;
  must_change_password: 0 | 1;
  santri_id: string | null;
  linked_santri_ids_json: string;
  komplek: string | null;
  password_reset_json: string | null;
  meta_json: string;
  last_login_at: string | null;
  updated_at: string;
}

const LEGACY_ADMIN_PUTRI = 'admin_putri';
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;
const MAX_BATCH_SIZE = 100;

const SQL_UPSERT_USER = `INSERT INTO users (
  id,
  username,
  kode_akun,
  nis,
  nama,
  role,
  roles_json,
  password_hash,
  activation_code,
  is_activated,
  is_active,
  must_change_password,
  santri_id,
  linked_santri_ids_json,
  komplek,
  password_reset_json,
  meta_json,
  last_login_at,
  updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  username = excluded.username,
  kode_akun = excluded.kode_akun,
  nis = excluded.nis,
  nama = excluded.nama,
  role = excluded.role,
  roles_json = excluded.roles_json,
  password_hash = COALESCE(NULLIF(excluded.password_hash, ''), users.password_hash),
  activation_code = COALESCE(NULLIF(excluded.activation_code, ''), users.activation_code),
  is_activated = excluded.is_activated,
  is_active = excluded.is_active,
  must_change_password = excluded.must_change_password,
  santri_id = excluded.santri_id,
  linked_santri_ids_json = excluded.linked_santri_ids_json,
  komplek = excluded.komplek,
  password_reset_json = excluded.password_reset_json,
  meta_json = excluded.meta_json,
  last_login_at = COALESCE(excluded.last_login_at, users.last_login_at),
  updated_at = excluded.updated_at`;

const PATCHABLE_COLUMNS = new Set<keyof UserD1Row>([
  'username',
  'kode_akun',
  'nis',
  'nama',
  'role',
  'roles_json',
  'password_hash',
  'activation_code',
  'is_activated',
  'is_active',
  'must_change_password',
  'santri_id',
  'linked_santri_ids_json',
  'komplek',
  'password_reset_json',
  'meta_json',
  'last_login_at',
  'updated_at',
]);

function buildCorsHeaders(request: Request, env: UsersWorkerEnv): Headers {
  const origin = request.headers.get('Origin') || '';
  const headers = new Headers();
  const allowedList = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (allowedList.length > 0) {
    if (origin && allowedList.includes(origin)) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Vary', 'Origin');
    } else {
      headers.set('Access-Control-Allow-Origin', allowedList[0]);
    }
  } else if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  } else {
    headers.set('Access-Control-Allow-Origin', '*');
  }

  headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, x-proxy-key, Authorization, Cache-Control, Pragma'
  );
  headers.set('Access-Control-Max-Age', '86400');
  headers.set('Cache-Control', 'no-store');
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return headers;
}

function jsonResponse(
  request: Request,
  env: UsersWorkerEnv,
  body: unknown,
  status = 200
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildCorsHeaders(request, env),
  });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const byteA = i < bufA.length ? bufA[i] : 0;
    const byteB = i < bufB.length ? bufB[i] : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

function validateProxyKey(request: Request, env: UsersWorkerEnv): Response | null {
  const expected = (env.PROXY_KEY || env.D1_PROXY_KEY || '').trim();
  if (!expected) {
    return jsonResponse(
      request,
      env,
      { ok: false, error: 'Secret PROXY_KEY belum dikonfigurasi pada Worker.' },
      500
    );
  }
  const provided = (request.headers.get('x-proxy-key') || '').trim();
  if (!provided || !timingSafeEqualStr(provided, expected)) {
    return jsonResponse(request, env, { ok: false, error: 'Header x-proxy-key tidak valid.' }, 401);
  }
  return null;
}

function toTextOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const cleaned = value.replace(/\0/g, '').trim();
    return cleaned.length > 0 ? cleaned : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const s = String(value).trim();
    return s.length > 0 ? s : null;
  }
  return null;
}

function toBoolInt(value: unknown, fallback: 0 | 1): 0 | 1 {
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value !== 0 ? 1 : 0;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === '1' || lower === 'true' || lower === 'ya' || lower === 'yes') return 1;
    if (lower === '0' || lower === 'false' || lower === 'tidak' || lower === 'no') return 0;
  }
  return fallback;
}

function toJsonString(value: unknown, fallback: string): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    try {
      JSON.parse(trimmed);
      return trimmed;
    } catch {
      return fallback;
    }
  }
  if (value !== null && value !== undefined && typeof value === 'object') {
    return JSON.stringify(value);
  }
  return fallback;
}

function toJsonStringOrNull(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      JSON.parse(trimmed);
      return trimmed;
    } catch {
      return null;
    }
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return null;
}

function normalizeRolesAndKomplek(
  rawRole: unknown,
  rawRolesJson: unknown,
  rawKomplek: unknown
): { role: string; roles_json: string; komplek: string | null } {
  const roleStr = (toTextOrNull(rawRole) || 'santri').toLowerCase();
  let migrated = roleStr === LEGACY_ADMIN_PUTRI;
  const primaryRole = migrated ? 'pengurus' : roleStr;

  let parsedRoles: unknown[] = [];
  if (Array.isArray(rawRolesJson)) {
    parsedRoles = rawRolesJson;
  } else if (typeof rawRolesJson === 'string' && rawRolesJson.trim()) {
    try {
      const parsed = JSON.parse(rawRolesJson);
      if (Array.isArray(parsed)) parsedRoles = parsed;
    } catch {
      parsedRoles = [];
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();
  const addRole = (val: unknown) => {
    const s = toTextOrNull(val)?.toLowerCase();
    if (!s) return;
    if (s === LEGACY_ADMIN_PUTRI) {
      migrated = true;
      if (!seen.has('pengurus')) {
        seen.add('pengurus');
        out.push('pengurus');
      }
      return;
    }
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  };

  addRole(primaryRole);
  for (const r of parsedRoles) addRole(r);

  const komplekClean = toTextOrNull(rawKomplek);
  const komplek = migrated && !komplekClean ? 'Putri' : komplekClean;

  return {
    role: primaryRole,
    roles_json: JSON.stringify(out),
    komplek,
  };
}

/**
 * Normalisasi baris output SELECT agar `nis`/`kode_akun` selalu TEXT string
 * dan role lama `admin_putri` selalu terpetakan ke `pengurus` + `komplek: 'Putri'`.
 */
export function normalizeUserRowForOutput(raw: Record<string, unknown>): UserD1Row {
  const { role, roles_json, komplek } = normalizeRolesAndKomplek(
    raw.role,
    raw.roles_json,
    raw.komplek
  );
  const passwordHash = toTextOrNull(raw.password_hash);
  return {
    id: toTextOrNull(raw.id) || '',
    username: toTextOrNull(raw.username),
    kode_akun: toTextOrNull(raw.kode_akun),
    nis: toTextOrNull(raw.nis),
    nama: toTextOrNull(raw.nama),
    role,
    roles_json,
    password_hash: passwordHash,
    activation_code: toTextOrNull(raw.activation_code),
    is_activated: toBoolInt(raw.is_activated, passwordHash ? 1 : 0),
    is_active: toBoolInt(raw.is_active, 1),
    must_change_password: toBoolInt(raw.must_change_password, 0),
    santri_id: toTextOrNull(raw.santri_id),
    linked_santri_ids_json: toJsonString(raw.linked_santri_ids_json, '[]'),
    komplek,
    password_reset_json: toJsonStringOrNull(raw.password_reset_json),
    meta_json: toJsonString(raw.meta_json, '{}'),
    last_login_at: toTextOrNull(raw.last_login_at),
    updated_at: toTextOrNull(raw.updated_at) || new Date().toISOString(),
  };
}

function normalizeUserInputForUpsert(rawInput: unknown, nowIso: string): UserD1Row | null {
  if (!rawInput || typeof rawInput !== 'object') return null;
  const r = rawInput as Record<string, unknown>;
  const id = toTextOrNull(r.id);
  if (!id) return null;

  const { role, roles_json, komplek } = normalizeRolesAndKomplek(
    r.role,
    r.roles_json ?? r.roles,
    r.komplek
  );
  const passwordHash = toTextOrNull(r.password_hash ?? r.passwordHash);
  const linkedSource = r.linked_santri_ids_json ?? r.linkedSantriIds ?? '[]';
  const resetSource =
    r.password_reset_json !== undefined ? r.password_reset_json : r.passwordResetRequest;

  return {
    id,
    username: toTextOrNull(r.username),
    kode_akun: toTextOrNull(r.kode_akun ?? r.kodeIdentitas),
    nis: toTextOrNull(r.nis),
    nama: toTextOrNull(r.nama),
    role,
    roles_json,
    password_hash: passwordHash,
    activation_code: toTextOrNull(r.activation_code ?? r.activationCode),
    is_activated: toBoolInt(r.is_activated ?? r.isActivated, passwordHash ? 1 : 0),
    is_active: toBoolInt(r.is_active ?? r.isActive, 1),
    must_change_password: toBoolInt(r.must_change_password ?? r.mustChangePassword, 0),
    santri_id: toTextOrNull(r.santri_id ?? r.santriId),
    linked_santri_ids_json: toJsonString(linkedSource, '[]'),
    komplek,
    password_reset_json: toJsonStringOrNull(resetSource),
    meta_json: toJsonString(r.meta_json ?? r.meta, '{}'),
    last_login_at: toTextOrNull(r.last_login_at ?? r.lastLoginAt),
    updated_at: toTextOrNull(r.updated_at ?? r.updatedAt) || nowIso,
  };
}

function bindValuesForUpsert(row: UserD1Row): unknown[] {
  return [
    row.id,
    row.username,
    row.kode_akun,
    row.nis,
    row.nama,
    row.role,
    row.roles_json,
    row.password_hash,
    row.activation_code,
    row.is_activated,
    row.is_active,
    row.must_change_password,
    row.santri_id,
    row.linked_santri_ids_json,
    row.komplek,
    row.password_reset_json,
    row.meta_json,
    row.last_login_at,
    row.updated_at,
  ];
}

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

/**
 * Handler utama untuk semua request `/api/users` dan `/api/users/*`.
 * Mengembalikan `null` bila pathname bukan rute `/api/users` agar router Worker lain tetap berjalan.
 */
export async function handleUsersRoute(
  request: Request,
  env: UsersWorkerEnv,
  url: URL
): Promise<Response | null> {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const isCollectionPath = path === '/api/users';
  const isBackfillPath = path === '/api/users/backfill';
  const itemMatch =
    !isBackfillPath && path.startsWith('/api/users/')
      ? decodeURIComponent(path.slice('/api/users/'.length))
      : null;

  if (!isCollectionPath && !isBackfillPath && !itemMatch) {
    return null;
  }

  // CORS Preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: buildCorsHeaders(request, env),
    });
  }

  // Validasi header proxy key dari environment Worker
  const authError = validateProxyKey(request, env);
  if (authError) return authError;

  const nowIso = new Date().toISOString();

  // -----------------------------------------------------------------------
  // GET /api/users/:id
  // -----------------------------------------------------------------------
  if (request.method === 'GET' && itemMatch) {
    const row = await env.DB.prepare('SELECT * FROM users WHERE id = ? LIMIT 1')
      .bind(itemMatch)
      .first<Record<string, unknown>>();
    if (!row) {
      return jsonResponse(request, env, { ok: false, error: 'User tidak ditemukan.' }, 404);
    }
    const normalized = normalizeUserRowForOutput(row);
    return jsonResponse(request, env, {
      ok: true,
      data: normalized,
      user: normalized,
      rows: [normalized],
    });
  }

  // -----------------------------------------------------------------------
  // GET /api/users
  // -----------------------------------------------------------------------
  if (request.method === 'GET' && isCollectionPath) {
    const limit = clampInt(url.searchParams.get('limit'), DEFAULT_LIMIT, 1, MAX_LIMIT);
    const offset = clampInt(url.searchParams.get('offset'), 0, 0, 1_000_000);

    const clauses: string[] = [];
    const binds: unknown[] = [];

    const idParam = toTextOrNull(url.searchParams.get('id'));
    const usernameParam = toTextOrNull(url.searchParams.get('username'));
    const kodeAkunParam = toTextOrNull(url.searchParams.get('kode_akun'));
    const nisParam = toTextOrNull(url.searchParams.get('nis'));
    const santriIdParam = toTextOrNull(url.searchParams.get('santri_id'));
    const roleParam = toTextOrNull(url.searchParams.get('role'));
    const qParam = toTextOrNull(url.searchParams.get('q'));

    if (idParam) {
      clauses.push('id = ?');
      binds.push(idParam);
    }
    if (usernameParam) {
      clauses.push('LOWER(username) = LOWER(?)');
      binds.push(usernameParam);
    }
    if (kodeAkunParam) {
      const compactKode = kodeAkunParam.toLowerCase().replace(/[\s-]+/g, '');
      clauses.push(
        "(LOWER(kode_akun) = LOWER(?) OR LOWER(REPLACE(REPLACE(COALESCE(kode_akun, ''), ' ', ''), '-', '')) = ?)"
      );
      binds.push(kodeAkunParam, compactKode);
    }
    if (nisParam) {
      // Pertahankan leading zero dengan membandingkan sebagai TEXT string.
      clauses.push('(LOWER(nis) = LOWER(?) OR LOWER(kode_akun) = LOWER(?))');
      binds.push(nisParam, nisParam);
    }
    if (santriIdParam) {
      clauses.push('(santri_id = ? OR linked_santri_ids_json LIKE ?)');
      binds.push(santriIdParam, `%"${santriIdParam}"%`);
    }
    if (roleParam) {
      const normalizedRole =
        roleParam.toLowerCase() === LEGACY_ADMIN_PUTRI ? 'pengurus' : roleParam.toLowerCase();
      clauses.push('(LOWER(role) = LOWER(?) OR LOWER(roles_json) LIKE ?)');
      binds.push(normalizedRole, `%"${normalizedRole}"%`);
    }
    if (qParam) {
      const compactQ = qParam.toLowerCase().replace(/[\s-]+/g, '');
      clauses.push(
        "(id = ? OR LOWER(username) = LOWER(?) OR LOWER(kode_akun) = LOWER(?) OR LOWER(REPLACE(REPLACE(COALESCE(kode_akun, ''), ' ', ''), '-', '')) = ? OR LOWER(nis) = LOWER(?))"
      );
      binds.push(qParam, qParam, qParam, compactQ, qParam);
    }

    const whereSql = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
    const countStmt = env.DB.prepare(`SELECT COUNT(*) AS total FROM users${whereSql}`);
    const countRow = await (binds.length > 0 ? countStmt.bind(...binds) : countStmt).first<{
      total?: number;
    }>();
    const total = typeof countRow?.total === 'number' ? countRow.total : 0;

    const listSql = `SELECT * FROM users${whereSql} ORDER BY id ASC LIMIT ? OFFSET ?`;
    const listRes = await env.DB.prepare(listSql)
      .bind(...binds, limit, offset)
      .all<Record<string, unknown>>();
    const rows = Array.isArray(listRes?.results)
      ? listRes.results.map(normalizeUserRowForOutput)
      : [];

    return jsonResponse(request, env, {
      ok: true,
      rows,
      results: rows,
      data: rows,
      total,
      limit,
      offset,
      hasMore: offset + rows.length < total,
    });
  }

  // -----------------------------------------------------------------------
  // POST /api/users & POST /api/users/backfill
  // -----------------------------------------------------------------------
  if (request.method === 'POST' && (isCollectionPath || isBackfillPath)) {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return jsonResponse(request, env, { ok: false, error: 'Payload JSON tidak valid.' }, 400);
    }

    const isBatch = isBackfillPath || Array.isArray(body.rows);
    if (isBatch) {
      const rawRows = Array.isArray(body.rows) ? body.rows : [];
      const prepared = rawRows
        .map((item) => normalizeUserInputForUpsert(item, nowIso))
        .filter((r): r is UserD1Row => r !== null);

      let upsertedCount = 0;
      let failedCount = 0;
      for (let i = 0; i < prepared.length; i += MAX_BATCH_SIZE) {
        const chunk = prepared.slice(i, i + MAX_BATCH_SIZE);
        if (typeof env.DB.batch === 'function') {
          try {
            const stmts = chunk.map((row) =>
              env.DB.prepare(SQL_UPSERT_USER).bind(...bindValuesForUpsert(row))
            );
            await env.DB.batch(stmts);
            upsertedCount += chunk.length;
            continue;
          } catch {
            // Fallback per baris agar kegagalan 1 baris tidak menggagalkan seluruh batch.
          }
        }
        for (const row of chunk) {
          try {
            await env.DB.prepare(SQL_UPSERT_USER).bind(...bindValuesForUpsert(row)).run();
            upsertedCount += 1;
          } catch {
            failedCount += 1;
          }
        }
      }

      return jsonResponse(request, env, {
        ok: true,
        sourceCount: rawRows.length,
        upsertedCount,
        failedCount,
        skippedCount: rawRows.length - prepared.length,
        systemMetaPreserved: true,
      });
    }

    const row = normalizeUserInputForUpsert(body, nowIso);
    if (!row) {
      return jsonResponse(request, env, { ok: false, error: 'Kolom id wajib diisi.' }, 400);
    }
    await env.DB.prepare(SQL_UPSERT_USER).bind(...bindValuesForUpsert(row)).run();
    return jsonResponse(
      request,
      env,
      {
        ok: true,
        data: row,
        user: row,
        rows: [row],
      },
      201
    );
  }

  // -----------------------------------------------------------------------
  // PATCH /api/users/:id
  // -----------------------------------------------------------------------
  if (request.method === 'PATCH' && itemMatch) {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return jsonResponse(request, env, { ok: false, error: 'Payload JSON tidak valid.' }, 400);
    }

    const existing = await env.DB.prepare('SELECT * FROM users WHERE id = ? LIMIT 1')
      .bind(itemMatch)
      .first<Record<string, unknown>>();
    if (!existing) {
      return jsonResponse(request, env, { ok: false, error: 'User tidak ditemukan.' }, 404);
    }

    // Normalisasi `admin_putri` -> `pengurus` + `komplek: 'Putri'` bila field role disentuh.
    const updates = new Map<keyof UserD1Row, unknown>();
    const hasRoleField = 'role' in body || 'roles_json' in body || 'roles' in body;
    if (hasRoleField) {
      const normalized = normalizeRolesAndKomplek(
        'role' in body ? body.role : existing.role,
        'roles_json' in body
          ? body.roles_json
          : 'roles' in body
            ? body.roles
            : existing.roles_json,
        'komplek' in body ? body.komplek : existing.komplek
      );
      updates.set('role', normalized.role);
      updates.set('roles_json', normalized.roles_json);
      if (normalized.komplek !== null || 'komplek' in body) {
        updates.set('komplek', normalized.komplek);
      }
    }

    const copyAllowed = (key: keyof UserD1Row, value: unknown) => {
      if (PATCHABLE_COLUMNS.has(key)) {
        updates.set(key, value);
      }
    };

    if ('username' in body) copyAllowed('username', toTextOrNull(body.username));
    if ('kode_akun' in body || 'kodeIdentitas' in body) {
      copyAllowed('kode_akun', toTextOrNull(body.kode_akun ?? body.kodeIdentitas));
    }
    if ('nis' in body) copyAllowed('nis', toTextOrNull(body.nis));
    if ('nama' in body) copyAllowed('nama', toTextOrNull(body.nama));
    if ('password_hash' in body || 'passwordHash' in body) {
      const nextHash = toTextOrNull(body.password_hash ?? body.passwordHash);
      // Guard: jangan pernah menimpa password_hash valid di D1 menjadi NULL atau string kosong.
      if (nextHash) {
        copyAllowed('password_hash', nextHash);
      }
    }
    if ('activation_code' in body || 'activationCode' in body) {
      copyAllowed('activation_code', toTextOrNull(body.activation_code ?? body.activationCode));
    }
    if ('is_activated' in body || 'isActivated' in body) {
      copyAllowed('is_activated', toBoolInt(body.is_activated ?? body.isActivated, 0));
    }
    if ('is_active' in body || 'isActive' in body) {
      copyAllowed('is_active', toBoolInt(body.is_active ?? body.isActive, 1));
    }
    if ('must_change_password' in body || 'mustChangePassword' in body) {
      copyAllowed(
        'must_change_password',
        toBoolInt(body.must_change_password ?? body.mustChangePassword, 0)
      );
    }
    if ('santri_id' in body || 'santriId' in body) {
      copyAllowed('santri_id', toTextOrNull(body.santri_id ?? body.santriId));
    }
    if ('linked_santri_ids_json' in body || 'linkedSantriIds' in body) {
      copyAllowed(
        'linked_santri_ids_json',
        toJsonString(body.linked_santri_ids_json ?? body.linkedSantriIds, '[]')
      );
    }
    if ('komplek' in body && !hasRoleField) {
      copyAllowed('komplek', toTextOrNull(body.komplek));
    }
    if ('password_reset_json' in body || 'passwordResetRequest' in body) {
      const resetVal =
        'password_reset_json' in body ? body.password_reset_json : body.passwordResetRequest;
      copyAllowed('password_reset_json', toJsonStringOrNull(resetVal));
    }
    if ('meta_json' in body || 'meta' in body) {
      copyAllowed('meta_json', toJsonString(body.meta_json ?? body.meta, '{}'));
    }
    if ('last_login_at' in body || 'lastLoginAt' in body) {
      copyAllowed('last_login_at', toTextOrNull(body.last_login_at ?? body.lastLoginAt));
    }

    updates.set('updated_at', toTextOrNull(body.updated_at ?? body.updatedAt) || nowIso);

    const entries = Array.from(updates.entries());
    const setSql = entries.map(([col]) => `${col} = ?`).join(', ');
    const values = entries.map(([, val]) => val);

    await env.DB.prepare(`UPDATE users SET ${setSql} WHERE id = ?`)
      .bind(...values, itemMatch)
      .run();

    const refreshed = await env.DB.prepare('SELECT * FROM users WHERE id = ? LIMIT 1')
      .bind(itemMatch)
      .first<Record<string, unknown>>();
    const normalized = refreshed ? normalizeUserRowForOutput(refreshed) : null;

    return jsonResponse(request, env, {
      ok: true,
      data: normalized,
      user: normalized,
      rows: normalized ? [normalized] : [],
    });
  }

  // -----------------------------------------------------------------------
  // DELETE /api/users/:id
  // -----------------------------------------------------------------------
  if (request.method === 'DELETE' && itemMatch) {
    const existing = await env.DB.prepare('SELECT id, role, kode_akun FROM users WHERE id = ? LIMIT 1')
      .bind(itemMatch)
      .first<{ id?: string; role?: string; kode_akun?: string }>();
    if (!existing) {
      return jsonResponse(request, env, { ok: false, error: 'User tidak ditemukan.' }, 404);
    }
    if (
      String(existing.role || '').toLowerCase() === 'superadmin' ||
      String(existing.kode_akun || '').toUpperCase() === 'SA-001'
    ) {
      return jsonResponse(
        request,
        env,
        { ok: false, error: 'Akun induk Superadmin (SA-001) tidak dapat dihapus.' },
        403
      );
    }

    await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(itemMatch).run();
    return jsonResponse(request, env, { ok: true, deletedId: itemMatch });
  }

  return jsonResponse(request, env, { ok: false, error: 'Method tidak didukung.' }, 405);
}
