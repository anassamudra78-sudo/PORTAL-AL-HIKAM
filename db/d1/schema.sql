-- PORTAL AL-HIKAM — Skema Fondasi Cloudflare D1 (SQLite / kompatibel Turso)
-- Tahap 1: fondasi relasional terindeks untuk menekan egress full-table hydrate.
-- File ini tidak mengubah runtime aplikasi yang aktif saat ini.

-- 1. Tahap 1: laporan_liburan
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

CREATE INDEX IF NOT EXISTS idx_laporan_liburan_tanggal
  ON laporan_liburan (tanggal);

CREATE INDEX IF NOT EXISTS idx_laporan_liburan_santri_id
  ON laporan_liburan (santri_id);

-- 2. Tahap 2: users_ringkas
CREATE TABLE IF NOT EXISTS users_ringkas (
  id TEXT PRIMARY KEY,
  kode_akun TEXT NOT NULL,
  nama TEXT NOT NULL,
  role TEXT NOT NULL,
  status_aktif INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_ringkas_kode_akun
  ON users_ringkas (kode_akun);

CREATE INDEX IF NOT EXISTS idx_users_ringkas_role
  ON users_ringkas (role);

-- 3. Tahap 3: audit_logs_index (detail lengkap tetap dibackup ke Google Sheets PORTAL-AL-HIKAM-LOGS)
CREATE TABLE IF NOT EXISTS audit_logs_index (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  aksi TEXT NOT NULL,
  target_id TEXT,
  sheet_ref TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_index_created_at
  ON audit_logs_index (created_at);

CREATE INDEX IF NOT EXISTS idx_audit_logs_index_actor_id
  ON audit_logs_index (actor_id);
