-- PORTAL AL-HIKAM — Migrasi Aman Tahap 1: Tabel `users` Penuh (Cloudflare D1: alhikam-portal-db)
--
-- PENTING:
-- - Migrasi ini BERSIFAT ADDITIVE / NON-DESTRUCTIVE.
-- - TIDAK mengubah, menghapus, atau mematikan alur login `portal_collections` key `users`.
-- - TIDAK menyentuh `system_meta` (`claimedPasscodeHash`), `users_ringkas`, `laporan_liburan`, atau `audit_logs_index`.
-- - Kolom `nis` dan `kode_akun` WAJIB bertipe TEXT agar leading zero (contoh: '0270') tetap utuh.
-- - Jalankan dengan:
--   npx wrangler d1 execute alhikam-portal-db --remote --file=db/d1/migrations/001_create_users_full.sql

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

CREATE INDEX IF NOT EXISTS idx_users_kode_akun
  ON users (kode_akun);

CREATE INDEX IF NOT EXISTS idx_users_nis
  ON users (nis);

CREATE INDEX IF NOT EXISTS idx_users_role
  ON users (role);

CREATE INDEX IF NOT EXISTS idx_users_santri_id
  ON users (santri_id);

CREATE INDEX IF NOT EXISTS idx_users_is_active
  ON users (is_active);
