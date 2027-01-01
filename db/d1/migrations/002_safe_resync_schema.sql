-- PORTAL AL-HIKAM — Skema Additive Sinkronisasi Ulang Cloudflare D1 (`alhikam-portal-db`)
--
-- PENTING:
-- - Seluruh pernyataan bersifat ADDITIVE / NON-DESTRUCTIVE (`CREATE TABLE IF NOT EXISTS`).
-- - TIDAK menghapus tabel atau data yang sudah ada di D1.
-- - Kolom `id`, `nis`, `santri_id`, `kode_akun` wajib TEXT agar leading zero tetap utuh.
-- - Jalankan sebelum mengimpor hasil `scripts/migrate-supabase-to-d1.ts`:
--   npx wrangler d1 execute alhikam-portal-db --remote --file=db/d1/migrations/002_safe_resync_schema.sql

CREATE TABLE IF NOT EXISTS portal_collections (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE,
  kode_akun TEXT,
  nis TEXT,
  nama TEXT,
  role TEXT,
  roles_json TEXT,
  password_hash TEXT,
  activation_code TEXT,
  is_activated INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  santri_id TEXT,
  linked_santri_ids_json TEXT,
  komplek TEXT,
  password_reset_json TEXT,
  meta_json TEXT,
  last_login_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_kode_akun ON users (kode_akun);
CREATE INDEX IF NOT EXISTS idx_users_nis ON users (nis);
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);
CREATE INDEX IF NOT EXISTS idx_users_santri_id ON users (santri_id);

CREATE TABLE IF NOT EXISTS santri (
  id TEXT PRIMARY KEY,
  nis TEXT,
  nama TEXT,
  gender TEXT,
  asrama TEXT,
  kamar TEXT,
  kelas_id TEXT,
  status TEXT,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_santri_nis ON santri (nis);
CREATE INDEX IF NOT EXISTS idx_santri_status ON santri (status);

CREATE TABLE IF NOT EXISTS pulangan (
  id TEXT PRIMARY KEY,
  kode_izin TEXT,
  santri_id TEXT NOT NULL,
  status TEXT,
  jenis_izin TEXT,
  periode_id TEXT,
  waktu_keluar TEXT,
  waktu_kembali TEXT,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pulangan_santri_id ON pulangan (santri_id);
CREATE INDEX IF NOT EXISTS idx_pulangan_status ON pulangan (status);
CREATE INDEX IF NOT EXISTS idx_pulangan_updated_at ON pulangan (updated_at);

CREATE TABLE IF NOT EXISTS laporan_liburan (
  id TEXT PRIMARY KEY,
  santri_id TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  item_key TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'portal',
  UNIQUE (santri_id, tanggal, item_key)
);

CREATE INDEX IF NOT EXISTS idx_laporan_liburan_tanggal ON laporan_liburan (tanggal);
CREATE INDEX IF NOT EXISTS idx_laporan_liburan_santri_id ON laporan_liburan (santri_id);

CREATE TABLE IF NOT EXISTS fcm_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT,
  user_name TEXT,
  role TEXT NOT NULL,
  roles_json TEXT,
  linked_santri_ids_json TEXT,
  platform TEXT DEFAULT 'web-fcm',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fcm_tokens_user_id ON fcm_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_fcm_tokens_role ON fcm_tokens (role);
