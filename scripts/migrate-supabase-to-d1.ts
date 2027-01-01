/**
 * Skrip Audit & Sinkronisasi Ulang Aman: Supabase Lama -> Cloudflare D1 (`alhikam-portal-db`)
 *
 * Fitur keamanan (No Data Loss):
 * - Mode default adalah DRY-RUN (read-only, tidak menulis ke D1 maupun Supabase).
 * - Seluruh kredensial hanya dibaca dari environment variable (tidak pernah di-hardcode / dicetak).
 * - Normalisasi `id`, `nis` (TEXT leading zero), `kode_akun` (TEXT leading zero), `santri_id`,
 *   dan migrasi role lama `admin_putri` -> `pengurus` (`komplek: 'Putri'`).
 * - Merge berbasis PK/Unique Key + `updated_at` terbaru agar data lama dari Supabase
 *   TIDAK PERNAH menimpa aktivitas POS Gerbang / laporan liburan yang lebih baru di D1.
 * - `users.password_hash` valid di D1 TIDAK PERNAH ditimpa NULL/kosong.
 * - `laporan_liburan.status = 'sudah'` TIDAK PERNAH diturunkan ke `'belum'`.
 * - `fcm_tokens` dengan `role` kosong/null otomatis dilewati (mencegah salah sasaran notifikasi).
 * - `portal_collections`: `system_meta` dilindungi penuh, `users` dikelola di tabel `users`,
 *   dan `modeLiburan` aktif di D1 tidak ditimpa oleh versi Supabase yang lebih lama/tidak aktif.
 *
 * Contoh penggunaan:
 *   # 1. Dry-run audit perbandingan dari file export JSON lokal:
 *   npx tsx scripts/migrate-supabase-to-d1.ts --input=supabase-export.json
 *
 *   # 2. Dry-run audit live (read-only ke Supabase & D1):
 *   SUPABASE_URL="https://..." SUPABASE_SERVICE_ROLE_KEY="..." \
 *   D1_PROXY_URL="https://alhikam-d1-proxy.anassamudra78.workers.dev" D1_PROXY_KEY="..." \
 *   npx tsx scripts/migrate-supabase-to-d1.ts --backup-out=backup-d1.local.json
 *
 *   # 3. Hasilkan SQL upsert aman (untuk dieksekusi via wrangler d1 execute):
 *   npx tsx scripts/migrate-supabase-to-d1.ts --input=supabase-export.json \
 *     --sql-out=db/d1/migrations/002_resync_data.local.sql
 *   npx wrangler d1 execute alhikam-portal-db --remote \
 *     --file=db/d1/migrations/002_resync_data.local.sql
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildUsersBackfillPlan,
  type SantriNisLookupItem,
  type UsersFullD1Row,
} from '../src/lib/backend/usersMigration.ts';

interface CollectionEntry {
  key: string;
  data: unknown;
  updated_at: string;
}

interface ExportPayload {
  portal_collections?: CollectionEntry[] | Record<string, unknown>;
  users?: unknown[];
  santri?: unknown[];
  pulangan?: unknown[];
  perizinan?: unknown[];
  laporan_liburan?: unknown[];
  fcm_tokens?: unknown[];
}

function parseArg(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : null;
}

function cleanText(raw: unknown): string {
  if (typeof raw === 'string') return raw.replace(/\0/g, '').trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw).trim();
  return '';
}

function normalizeNisOrKode(raw: unknown): string {
  const str = cleanText(raw);
  if (!str) return '';
  return str.endsWith('.0') ? str.slice(0, -2) : str;
}

function normalizeDateYmd(raw: unknown): string {
  const str = cleanText(raw);
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function parseEpochMs(raw: unknown): number {
  const str = cleanText(raw);
  if (!str) return 0;
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeIsoTimestamp(raw: unknown, fallbackIso: string): string {
  const ms = parseEpochMs(raw);
  return ms > 0 ? new Date(ms).toISOString() : fallbackIso;
}

function sqlLiteral(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  return `'${val.replace(/\0/g, '').replace(/'/g, "''")}'`;
}

function parseMaybeJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return raw;
  }
}

function normalizeRoleValue(raw: unknown): { role: string; migrasiPutri: boolean } {
  const lower = cleanText(raw).toLowerCase();
  if (lower === 'admin_putri') {
    return { role: 'pengurus', migrasiPutri: true };
  }
  return { role: lower, migrasiPutri: false };
}

function isNewerOrEqual(incomingIso: string, existingIso: string): boolean {
  const inMs = parseEpochMs(incomingIso);
  const exMs = parseEpochMs(existingIso);
  if (exMs <= 0) return true;
  if (inMs <= 0) return false;
  return inMs >= exMs;
}

async function fetchJson(
  url: string,
  headers: Record<string, string>,
  label: string
): Promise<unknown> {
  const res = await fetch(url, { method: 'GET', headers });
  if (!res.ok) {
    throw new Error(`GET ${label} gagal (HTTP ${res.status}).`);
  }
  return res.json();
}

function extractArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const k of ['rows', 'data', 'results', 'items', 'tokens', 'users']) {
      if (Array.isArray(obj[k])) return obj[k] as unknown[];
    }
  }
  return [];
}

function normalizeCollectionsMap(raw: unknown, fallbackIso: string): Map<string, CollectionEntry> {
  const map = new Map<string, CollectionEntry>();
  if (!raw) return map;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const key = cleanText(r.key);
      if (!key) continue;
      map.set(key, {
        key,
        data: parseMaybeJson(r.data),
        updated_at: normalizeIsoTimestamp(r.updated_at ?? r.updatedAt, fallbackIso),
      });
    }
    return map;
  }
  if (typeof raw === 'object') {
    for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
      if (!key) continue;
      if (val && typeof val === 'object' && !Array.isArray(val) && 'data' in (val as Record<string, unknown>)) {
        const inner = val as Record<string, unknown>;
        map.set(key, {
          key,
          data: parseMaybeJson(inner.data),
          updated_at: normalizeIsoTimestamp(inner.updated_at ?? inner.updatedAt, fallbackIso),
        });
      } else {
        map.set(key, {
          key,
          data: parseMaybeJson(val),
          updated_at: fallbackIso,
        });
      }
    }
  }
  return map;
}

function renderUsersConditionalUpsertSql(row: UsersFullD1Row): string {
  return [
    `INSERT INTO users (`,
    `  id, username, kode_akun, nis, nama, role, roles_json, password_hash,`,
    `  activation_code, is_activated, is_active, must_change_password, santri_id,`,
    `  linked_santri_ids_json, komplek, password_reset_json, meta_json, last_login_at, updated_at`,
    `) VALUES (`,
    `  ${sqlLiteral(row.id)}, ${sqlLiteral(row.username)}, ${sqlLiteral(row.kode_akun)},`,
    `  ${sqlLiteral(row.nis)}, ${sqlLiteral(row.nama)}, ${sqlLiteral(row.role)},`,
    `  ${sqlLiteral(row.roles_json)}, ${sqlLiteral(row.password_hash)},`,
    `  ${sqlLiteral(row.activation_code)}, ${sqlLiteral(row.is_activated)},`,
    `  ${sqlLiteral(row.is_active)}, ${sqlLiteral(row.must_change_password)},`,
    `  ${sqlLiteral(row.santri_id)}, ${sqlLiteral(row.linked_santri_ids_json)},`,
    `  ${sqlLiteral(row.komplek)}, ${sqlLiteral(row.password_reset_json)},`,
    `  ${sqlLiteral(row.meta_json)}, ${sqlLiteral(row.last_login_at)}, ${sqlLiteral(row.updated_at)}`,
    `) ON CONFLICT(id) DO UPDATE SET`,
    `  username = excluded.username,`,
    `  kode_akun = excluded.kode_akun,`,
    `  nis = excluded.nis,`,
    `  nama = excluded.nama,`,
    `  role = excluded.role,`,
    `  roles_json = excluded.roles_json,`,
    `  password_hash = COALESCE(NULLIF(excluded.password_hash, ''), users.password_hash),`,
    `  activation_code = COALESCE(NULLIF(excluded.activation_code, ''), users.activation_code),`,
    `  is_activated = excluded.is_activated,`,
    `  is_active = excluded.is_active,`,
    `  must_change_password = excluded.must_change_password,`,
    `  santri_id = excluded.santri_id,`,
    `  linked_santri_ids_json = excluded.linked_santri_ids_json,`,
    `  komplek = excluded.komplek,`,
    `  password_reset_json = excluded.password_reset_json,`,
    `  meta_json = excluded.meta_json,`,
    `  last_login_at = COALESCE(excluded.last_login_at, users.last_login_at),`,
    `  updated_at = excluded.updated_at`,
    `WHERE excluded.updated_at >= COALESCE(users.updated_at, '');`,
  ].join('\n');
}

function renderModeLiburanSummary(entry?: CollectionEntry): {
  id: string;
  aktif: boolean;
  tanggalMulai: string;
  tanggalBerakhir: string;
  updatedAt: string;
} | null {
  if (!entry || !entry.data || typeof entry.data !== 'object') return null;
  const obj = entry.data as Record<string, unknown>;
  const tanggalMulai = normalizeDateYmd(obj.tanggalMulai ?? obj.tanggal_mulai);
  const tanggalBerakhir = normalizeDateYmd(obj.tanggalBerakhir ?? obj.tanggal_berakhir);
  return {
    id: cleanText(obj.id) || (tanggalMulai ? `lib-${tanggalMulai}` : 'lib-default'),
    aktif: Boolean(obj.aktif),
    tanggalMulai,
    tanggalBerakhir,
    updatedAt: normalizeIsoTimestamp(obj.diperbaruiPada ?? entry.updated_at, entry.updated_at),
  };
}

async function main(): Promise<void> {
  const inputPath = parseArg('input');
  const sqlOutPath = parseArg('sql-out');
  const backupOutPath = parseArg('backup-out');
  const nowIso = new Date().toISOString();

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const d1ProxyUrl = (process.env.D1_PROXY_URL || process.env.VITE_D1_PROXY_URL || '').trim().replace(/\/+$/, '');
  const d1ProxyKey = (process.env.D1_PROXY_KEY || process.env.VITE_PROXY_KEY || '').trim();

  // 1. Baca sumber Supabase (dari JSON lokal atau live read-only)
  let sourceCollections = new Map<string, CollectionEntry>();
  let sourceUsers: unknown[] = [];
  let sourceSantri: unknown[] = [];
  let sourcePulangan: unknown[] = [];
  let sourceLaporanLiburan: unknown[] = [];
  let sourceFcmTokens: unknown[] = [];

  if (inputPath) {
    const rawText = await fs.readFile(path.resolve(process.cwd(), inputPath), 'utf8');
    const parsed = JSON.parse(rawText) as ExportPayload;
    sourceCollections = normalizeCollectionsMap(parsed.portal_collections, nowIso);
    sourceUsers = Array.isArray(parsed.users)
      ? parsed.users
      : extractArray(sourceCollections.get('users')?.data);
    sourceSantri = Array.isArray(parsed.santri)
      ? parsed.santri
      : extractArray(sourceCollections.get('santri')?.data);
    sourcePulangan = Array.isArray(parsed.pulangan)
      ? parsed.pulangan
      : Array.isArray(parsed.perizinan)
      ? parsed.perizinan
      : extractArray(sourceCollections.get('perizinan')?.data);
    sourceLaporanLiburan = Array.isArray(parsed.laporan_liburan)
      ? parsed.laporan_liburan
      : extractArray(sourceCollections.get('laporanKegiatanRumah')?.data);
    sourceFcmTokens = Array.isArray(parsed.fcm_tokens) ? parsed.fcm_tokens : [];
  } else {
    if (!supabaseUrl || !supabaseKey) {
      throw new Error(
        'Set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (atau SUPABASE_ANON_KEY), atau pakai --input=<supabase-export.json>.'
      );
    }
    const supaHeaders: Record<string, string> = {
      apikey: supabaseKey,
      ...(supabaseKey.startsWith('eyJ') ? { Authorization: `Bearer ${supabaseKey}` } : {}),
    };
    const collectionsRaw = await fetchJson(
      `${supabaseUrl}/rest/v1/portal_collections?select=key,data,updated_at`,
      supaHeaders,
      'supabase:portal_collections'
    );
    sourceCollections = normalizeCollectionsMap(collectionsRaw, nowIso);
    sourceUsers = extractArray(sourceCollections.get('users')?.data);
    sourceSantri = extractArray(sourceCollections.get('santri')?.data);
    sourcePulangan = extractArray(sourceCollections.get('perizinan')?.data);
    sourceLaporanLiburan = extractArray(sourceCollections.get('laporanKegiatanRumah')?.data);

    for (const [table, assign] of [
      ['laporan_liburan', (rows: unknown[]) => { if (rows.length > 0) sourceLaporanLiburan = rows; }],
      ['fcm_tokens', (rows: unknown[]) => { sourceFcmTokens = rows; }],
    ] as const) {
      try {
        const tableRaw = await fetchJson(
          `${supabaseUrl}/rest/v1/${table}?select=*`,
          supaHeaders,
          `supabase:${table}`
        );
        assign(extractArray(tableRaw));
      } catch {
        // Tabel opsional mungkin tidak ada di proyek Supabase lama.
      }
    }
  }

  // 2. Baca snapshot D1 saat ini (read-only) untuk backup & perbandingan `updated_at`
  let d1Collections = new Map<string, CollectionEntry>();
  let d1Users: unknown[] = [];
  let d1Santri: unknown[] = [];
  let d1Pulangan: unknown[] = [];
  let d1FcmTokens: unknown[] = [];

  if (d1ProxyUrl && d1ProxyKey) {
    const d1Headers = { 'x-proxy-key': d1ProxyKey };
    const safeD1Get = async (endpoint: string) => {
      try {
        return await fetchJson(`${d1ProxyUrl}${endpoint}`, d1Headers, `d1:${endpoint}`);
      } catch {
        return null;
      }
    };
    const [colRaw, usersRaw, santriRaw, pulanganRaw, fcmRaw] = await Promise.all([
      safeD1Get('/api/collections'),
      safeD1Get('/api/users?limit=500&offset=0'),
      safeD1Get('/api/santri?limit=100&offset=0'),
      safeD1Get('/api/pulangan?limit=100&offset=0'),
      safeD1Get('/api/fcm-tokens'),
    ]);
    if (colRaw) d1Collections = normalizeCollectionsMap(colRaw, '');
    if (usersRaw) d1Users = extractArray(usersRaw);
    if (santriRaw) d1Santri = extractArray(santriRaw);
    if (pulanganRaw) d1Pulangan = extractArray(pulanganRaw);
    if (fcmRaw) d1FcmTokens = extractArray(fcmRaw);

    if (backupOutPath) {
      const resolvedBackup = path.resolve(process.cwd(), backupOutPath);
      await fs.mkdir(path.dirname(resolvedBackup), { recursive: true });
      await fs.writeFile(
        resolvedBackup,
        JSON.stringify(
          {
            capturedAt: nowIso,
            portal_collections_keys: Array.from(d1Collections.keys()),
            portal_collections: Array.from(d1Collections.values()),
            users_count: d1Users.length,
            santri_sample_count: d1Santri.length,
            pulangan_sample_count: d1Pulangan.length,
            fcm_tokens_count: d1FcmTokens.length,
          },
          null,
          2
        ),
        'utf8'
      );
      console.warn(
        `[PERINGATAN KEAMANAN] Backup snapshot disimpan ke ${backupOutPath}. Jangan commit file backup ke Git.`
      );
    }
  }

  // 3. Normalisasi & rencanakan upsert aman per tabel
  const santriLookup: SantriNisLookupItem[] = sourceSantri
    .map((raw): SantriNisLookupItem | null => {
      if (!raw || typeof raw !== 'object') return null;
      const r = raw as Record<string, unknown>;
      const id = cleanText(r.id);
      if (!id) return null;
      return {
        id,
        nis: normalizeNisOrKode(r.nis),
      };
    })
    .filter((item): item is SantriNisLookupItem => item !== null && Boolean(item.id));

  const santriIdByNis = new Map<string, string>();
  for (const s of santriLookup) {
    if (s.nis && s.id) santriIdByNis.set(s.nis.toLowerCase(), s.id);
  }

  const usersPlan = buildUsersBackfillPlan(sourceUsers, { santriList: santriLookup, nowIso });

  const sqlStatements: string[] = [
    `-- PORTAL AL-HIKAM — Safe Re-Sync Supabase -> Cloudflare D1 (${nowIso})`,
    `-- Jalankan HANYA setelah backup D1 dan migrasi 002_safe_resync_schema.sql selesai.`,
    `-- Semua pernyataan bersifat idempoten & mempertahankan record D1 yang lebih baru.`,
    ``,
  ];

  // A. users
  for (const row of usersPlan.rows) {
    sqlStatements.push(renderUsersConditionalUpsertSql(row));
  }

  // B. santri
  let santriPrepared = 0;
  for (const raw of sourceSantri) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const id = cleanText(r.id);
    if (!id) continue;
    const nis = normalizeNisOrKode(r.nis);
    const updatedAt = normalizeIsoTimestamp(r.updated_at ?? r.updatedAt ?? r.diperbaruiPada, nowIso);
    const normalizedObj = { ...r, id, ...(nis ? { nis } : {}) };
    sqlStatements.push(
      `INSERT INTO santri (id, nis, nama, gender, asrama, kamar, kelas_id, status, data_json, updated_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(nis || null)}, ${sqlLiteral(cleanText(r.nama) || null)}, ${sqlLiteral(cleanText(r.gender ?? r.jenisKelamin) || null)}, ${sqlLiteral(cleanText(r.asrama) || null)}, ${sqlLiteral(cleanText(r.kamar) || null)}, ${sqlLiteral(cleanText(r.kelasId ?? r.kelas_id) || null)}, ${sqlLiteral(cleanText(r.status) || 'aktif')}, ${sqlLiteral(JSON.stringify(normalizedObj))}, ${sqlLiteral(updatedAt)}) ON CONFLICT(id) DO UPDATE SET nis = COALESCE(NULLIF(excluded.nis, ''), santri.nis), nama = excluded.nama, gender = excluded.gender, asrama = excluded.asrama, kamar = excluded.kamar, kelas_id = excluded.kelas_id, status = excluded.status, data_json = excluded.data_json, updated_at = excluded.updated_at WHERE excluded.updated_at >= COALESCE(santri.updated_at, '');`
    );
    santriPrepared += 1;
  }

  // C. pulangan (menjaga catatan POS Gerbang yang lebih baru di D1)
  let pulanganPrepared = 0;
  let pulanganSkippedNewerInD1 = 0;
  const d1PulanganById = new Map<string, string>();
  for (const raw of d1Pulangan) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const id = cleanText(r.id);
    if (id) d1PulanganById.set(id, cleanText(r.updated_at ?? r.updatedAt ?? r.diperbaruiPada));
  }
  for (const raw of sourcePulangan) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const id = cleanText(r.id);
    if (!id) continue;
    const rawNis = normalizeNisOrKode(r.nis);
    const santriId = cleanText(r.santriId ?? r.santri_id) || santriIdByNis.get(rawNis.toLowerCase()) || '';
    if (!santriId) continue;
    const updatedAt = normalizeIsoTimestamp(
      r.updated_at ?? r.updatedAt ?? r.waktuKembaliAktual ?? r.waktuKeluarAktual ?? r.createdAt,
      nowIso
    );
    const existingD1Updated = d1PulanganById.get(id);
    if (existingD1Updated && !isNewerOrEqual(updatedAt, existingD1Updated)) {
      pulanganSkippedNewerInD1 += 1;
      continue;
    }
    const periodeId = cleanText(r.periodeId ?? r.periode_id ?? r.periodeLiburanId);
    sqlStatements.push(
      `INSERT INTO pulangan (id, kode_izin, santri_id, status, jenis_izin, periode_id, waktu_keluar, waktu_kembali, data_json, updated_at) VALUES (${sqlLiteral(id)}, ${sqlLiteral(cleanText(r.kodeIzin ?? r.kode_izin) || null)}, ${sqlLiteral(santriId)}, ${sqlLiteral(cleanText(r.status) || null)}, ${sqlLiteral(cleanText(r.jenisIzin ?? r.jenis_izin) || null)}, ${sqlLiteral(periodeId || null)}, ${sqlLiteral(cleanText(r.waktuKeluarAktual ?? r.waktu_keluar ?? r.tanggalMulai) || null)}, ${sqlLiteral(cleanText(r.waktuKembaliAktual ?? r.waktu_kembali ?? r.tanggalSelesai) || null)}, ${sqlLiteral(JSON.stringify({ ...r, id, santriId }))}, ${sqlLiteral(updatedAt)}) ON CONFLICT(id) DO UPDATE SET kode_izin = COALESCE(excluded.kode_izin, pulangan.kode_izin), santri_id = excluded.santri_id, status = excluded.status, jenis_izin = excluded.jenis_izin, periode_id = COALESCE(excluded.periode_id, pulangan.periode_id), waktu_keluar = excluded.waktu_keluar, waktu_kembali = excluded.waktu_kembali, data_json = excluded.data_json, updated_at = excluded.updated_at WHERE excluded.updated_at >= COALESCE(pulangan.updated_at, '');`
    );
    pulanganPrepared += 1;
  }

  // D. laporan_liburan (status 'sudah' tidak pernah diturunkan ke 'belum')
  let laporanPrepared = 0;
  for (const raw of sourceLaporanLiburan) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const santriId = cleanText(r.santri_id ?? r.santriId);
    const tanggal = normalizeDateYmd(r.tanggal);
    const itemKey = cleanText(r.item_key ?? r.kegiatanId);
    if (!santriId || !tanggal || !itemKey) continue;
    const statusRaw = cleanText(r.status).toLowerCase();
    const status: 'sudah' | 'belum' =
      statusRaw === 'sudah' || statusRaw === 'selesai' || statusRaw === 'done' || statusRaw === '1'
        ? 'sudah'
        : 'belum';
    const updatedAt = normalizeIsoTimestamp(r.updated_at ?? r.waktuPengisian, nowIso);
    const id = cleanText(r.id) || `lap-${santriId}-${tanggal}-${itemKey}`;
    sqlStatements.push(
      `INSERT INTO laporan_liburan (id, santri_id, tanggal, item_key, status, updated_at, source) VALUES (${sqlLiteral(id)}, ${sqlLiteral(santriId)}, ${sqlLiteral(tanggal)}, ${sqlLiteral(itemKey)}, ${sqlLiteral(status)}, ${sqlLiteral(updatedAt)}, 'supabase-resync') ON CONFLICT(santri_id, tanggal, item_key) DO UPDATE SET status = CASE WHEN laporan_liburan.status = 'sudah' THEN 'sudah' ELSE excluded.status END, updated_at = CASE WHEN laporan_liburan.status = 'sudah' AND excluded.status <> 'sudah' THEN laporan_liburan.updated_at WHEN excluded.updated_at >= COALESCE(laporan_liburan.updated_at, '') THEN excluded.updated_at ELSE laporan_liburan.updated_at END, source = CASE WHEN laporan_liburan.status = 'sudah' AND excluded.status <> 'sudah' THEN laporan_liburan.source ELSE excluded.source END;`
    );
    laporanPrepared += 1;
  }

  // E. fcm_tokens (lewati token dengan role kosong/null)
  let fcmPrepared = 0;
  let fcmSkippedNoRole = 0;
  for (const raw of sourceFcmTokens) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const token = cleanText(r.token ?? r.fcm_token);
    const { role } = normalizeRoleValue(r.role);
    if (!token) continue;
    if (!role) {
      fcmSkippedNoRole += 1;
      continue;
    }
    const rawRoles = Array.isArray(r.roles) ? r.roles : [role];
    const roles = Array.from(new Set(rawRoles.map((item) => normalizeRoleValue(item).role).filter(Boolean)));
    const linked = Array.isArray(r.linkedSantriIds ?? r.linked_santri_ids)
      ? ((r.linkedSantriIds ?? r.linked_santri_ids) as unknown[]).map(cleanText).filter(Boolean)
      : [];
    const updatedAt = normalizeIsoTimestamp(r.updated_at ?? r.updatedAt, nowIso);
    sqlStatements.push(
      `INSERT INTO fcm_tokens (token, user_id, user_name, role, roles_json, linked_santri_ids_json, platform, updated_at) VALUES (${sqlLiteral(token)}, ${sqlLiteral(cleanText(r.user_id ?? r.userId) || null)}, ${sqlLiteral(cleanText(r.user_name ?? r.userName ?? r.nama) || null)}, ${sqlLiteral(role)}, ${sqlLiteral(JSON.stringify(roles))}, ${sqlLiteral(JSON.stringify(linked))}, ${sqlLiteral(cleanText(r.platform) || 'web-fcm')}, ${sqlLiteral(updatedAt)}) ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, user_name = excluded.user_name, role = excluded.role, roles_json = excluded.roles_json, linked_santri_ids_json = excluded.linked_santri_ids_json, platform = excluded.platform, updated_at = excluded.updated_at WHERE excluded.updated_at >= COALESCE(fcm_tokens.updated_at, '');`
    );
    fcmPrepared += 1;
  }

  // F. portal_collections (lewati users, system_meta, dan modeLiburan aktif di D1)
  const PROTECTED_COLLECTION_KEYS = new Set(['users', 'system_meta', 'laporanKegiatanRumah']);
  const collectionsPrepared: string[] = [];
  const collectionsSkipped: Array<{ key: string; reason: string }> = [];
  const d1ModeLiburan = renderModeLiburanSummary(d1Collections.get('modeLiburan'));
  const supaModeLiburan = renderModeLiburanSummary(sourceCollections.get('modeLiburan'));

  for (const [key, entry] of sourceCollections.entries()) {
    if (PROTECTED_COLLECTION_KEYS.has(key)) {
      collectionsSkipped.push({ key, reason: 'Dilindungi / dikelola tabel relasional D1' });
      continue;
    }
    const existingD1 = d1Collections.get(key);
    if (key === 'modeLiburan' && d1ModeLiburan?.aktif) {
      collectionsSkipped.push({
        key,
        reason: `modeLiburan aktif di D1 (${d1ModeLiburan.tanggalMulai} s.d. ${d1ModeLiburan.tanggalBerakhir}) tidak boleh ditimpa`,
      });
      continue;
    }
    if (existingD1 && !isNewerOrEqual(entry.updated_at, existingD1.updated_at)) {
      collectionsSkipped.push({ key, reason: 'Versi D1 lebih baru' });
      continue;
    }
    sqlStatements.push(
      `INSERT INTO portal_collections (key, data, updated_at) VALUES (${sqlLiteral(key)}, ${sqlLiteral(JSON.stringify(entry.data))}, ${sqlLiteral(entry.updated_at)}) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at WHERE excluded.updated_at >= COALESCE(portal_collections.updated_at, '');`
    );
    collectionsPrepared.push(key);
  }

  if (sqlOutPath) {
    const resolvedSql = path.resolve(process.cwd(), sqlOutPath);
    await fs.mkdir(path.dirname(resolvedSql), { recursive: true });
    await fs.writeFile(resolvedSql, sqlStatements.join('\n') + '\n', 'utf8');
    console.warn(
      `[PERINGATAN KEAMANAN] SQL migrasi berisi password_hash/token telah ditulis ke ${sqlOutPath}. JANGAN commit ke Git dan hapus setelah dijalankan.`
    );
  }

  // Ringkasan audit aman (tanpa mencetak secret, hash, atau token apa pun)
  console.log(
    JSON.stringify(
      {
        mode: sqlOutPath ? 'sql-out' : 'dry-run',
        d1Connected: Boolean(d1ProxyUrl && d1ProxyKey),
        users: {
          source: usersPlan.sourceCount,
          prepared: usersPlan.preparedCount,
          skipped: usersPlan.skippedCount,
          migratedAdminPutri: usersPlan.migratedAdminPutriCount,
          duplicateUsernames: usersPlan.duplicateUsernames,
        },
        santri: { source: sourceSantri.length, prepared: santriPrepared },
        pulangan: {
          source: sourcePulangan.length,
          prepared: pulanganPrepared,
          skippedNewerInD1: pulanganSkippedNewerInD1,
        },
        laporan_liburan: { source: sourceLaporanLiburan.length, prepared: laporanPrepared },
        fcm_tokens: {
          source: sourceFcmTokens.length,
          prepared: fcmPrepared,
          skippedEmptyRole: fcmSkippedNoRole,
        },
        portal_collections: {
          sourceKeys: Array.from(sourceCollections.keys()),
          d1ExistingKeys: Array.from(d1Collections.keys()),
          preparedKeys: collectionsPrepared,
          skipped: collectionsSkipped,
        },
        modeLiburanComparison: {
          d1: d1ModeLiburan,
          supabase: supaModeLiburan,
        },
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('[migrate-supabase-to-d1] Gagal:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
