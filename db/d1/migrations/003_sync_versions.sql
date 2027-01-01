-- Migration 003: Lightweight per-module sync version markers
-- Enables low-read cross-device cache invalidation via GET /api/sync/versions

CREATE TABLE IF NOT EXISTS sync_versions (
  module TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO sync_versions (module, version, updated_at) VALUES
  ('pulangan', 1, '1970-01-01T00:00:00.000Z'),
  ('perizinan', 1, '1970-01-01T00:00:00.000Z'),
  ('santri', 1, '1970-01-01T00:00:00.000Z'),
  ('users', 1, '1970-01-01T00:00:00.000Z'),
  ('laporan_liburan', 1, '1970-01-01T00:00:00.000Z'),
  ('keuangan', 1, '1970-01-01T00:00:00.000Z'),
  ('mode_liburan', 1, '1970-01-01T00:00:00.000Z'),
  ('portal_collections', 1, '1970-01-01T00:00:00.000Z');
