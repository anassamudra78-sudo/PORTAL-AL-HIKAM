/**
 * One-time release-sync gate keyed by `APP_BUILD_VERSION`.
 *
 * When a device opens a new release for the first time:
 * 1. Clears stale operational caches (perizinan, pulangan, santri, keuangan, pengumuman,
 *    laporan_liburan, mode_liburan, SWR caches, sync_versions baseline).
 * 2. Preserves auth/session (`alhikam_auth_session_v1`), theme, push tokens, notification
 *    read states, and offline pending write queues (no mass logout, no lost gate writes).
 * 3. Forces an initial fresh fetch from Cloudflare Worker (`alhikam-d1-proxy` / D1).
 * 4. Stamps `APP_BUILD_VERSION` only after D1 fetch succeeds so future opens use fast SWR
 *    + lightweight `sync_versions` polling.
 */

import {
  fetchAllPulanganD1Pages,
  fetchAllSantriD1Pages,
  invalidateD1Cache,
  isD1ProxyConfigured,
} from '../services/d1Client';
import {
  resetOperationalStoreForReleaseSync,
  syncPortalCollectionsFromSupabase,
} from './portalBackend';
import { clearPortalSwrCache } from './portalSwrCache';
import { resetSyncVersionsBaseline, triggerBackgroundSync } from './syncVersions';

export const APP_BUILD_VERSION: string = (() => {
  try {
    if (typeof __APP_BUILD_VERSION__ === 'string' && __APP_BUILD_VERSION__.trim()) {
      return __APP_BUILD_VERSION__.trim();
    }
  } catch {
    // Fallback if bundler constant isn't defined
  }
  const fromEnv =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_APP_BUILD_VERSION
      ? String(import.meta.env.VITE_APP_BUILD_VERSION).trim()
      : '';
  return fromEnv || 'dev';
})();

export const RELEASE_VERSION_STORAGE_KEY = 'alhikam_app_build_version_v1';

const OPERATIONAL_CACHE_PREFIXES = [
  'alhikam_liburan_snapshot_',
  'alhikam_holiday_sheet_cache_v1:',
  'alhikam_pengurus_cache_v1:',
  'alhikam_portal_cache_v1:',
];

const OPERATIONAL_CACHE_KEYS = [
  'alhikam_liburan_snapshot_latest_date',
  'alhikam_portal_store_v1',
  'alhikam_mode_liburan_cache_v1',
  'alhikam_sync_versions_v1',
];

export function readStoredReleaseVersion(): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return (window.localStorage.getItem(RELEASE_VERSION_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function needsReleaseSync(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  if (!isD1ProxyConfigured()) return false;
  return readStoredReleaseVersion() !== APP_BUILD_VERSION;
}

export function markReleaseSyncCompleted(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(RELEASE_VERSION_STORAGE_KEY, APP_BUILD_VERSION);
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

/**
 * Menghapus seluruh cache data operasional lama sambil mempertahankan:
 * - `alhikam_auth_session_v1` (sesi login)
 * - `alhikam_theme`, token FCM, riwayat notifikasi terbaca
 * - `alhikam_d1_pending_queue_v1` & `alhikam_pending_laporan_queue_v1` (antrean offline)
 */
export function clearOperationalCachesKeepSession(): void {
  invalidateD1Cache('all');
  clearPortalSwrCache();
  resetSyncVersionsBaseline();
  resetOperationalStoreForReleaseSync();

  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      if (
        OPERATIONAL_CACHE_KEYS.includes(key) ||
        OPERATIONAL_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix))
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

export interface ReleaseSyncResult {
  ok: boolean;
  skipped?: boolean;
  warning?: string;
  error?: string;
}

function isMissingD1TableError(message?: string): boolean {
  if (!message) return false;
  return /no such table:/i.test(message);
}

let inFlightReleaseSyncPromise: Promise<ReleaseSyncResult> | null = null;

/**
 * Menjalankan sinkronisasi rilis satu kali dari Cloudflare D1.
 * - `portal_collections` wajib sukses agar data rilis terbaru benar-benar terambil.
 * - Bila tabel relasional `santri`/`pulangan` belum dibuat di D1 (`no such table:`),
 *   rilis tidak mengunci seluruh aplikasi dan mengembalikan `warning` non-blocking.
 */
export async function performInitialReleaseSyncFromD1(): Promise<ReleaseSyncResult> {
  if (typeof window === 'undefined' || !isD1ProxyConfigured()) {
    markReleaseSyncCompleted();
    return { ok: true, skipped: true };
  }
  if (inFlightReleaseSyncPromise) {
    return inFlightReleaseSyncPromise;
  }

  inFlightReleaseSyncPromise = (async (): Promise<ReleaseSyncResult> => {
    clearOperationalCachesKeepSession();

    const runOnce = async () =>
      Promise.all([
        fetchAllSantriD1Pages({ forceRefresh: true }),
        fetchAllPulanganD1Pages({ forceRefresh: true }),
        syncPortalCollectionsFromSupabase(true),
      ]);

    try {
      let [santriRes, pulanganRes, collectionsRes] = await runOnce();

      // 1x retry otomatis hanya bila kegagalan bersifat jaringan/sementara (bukan missing table)
      const hasTransientError =
        (!collectionsRes.ok && !isMissingD1TableError(collectionsRes.error)) ||
        (!santriRes.ok && !isMissingD1TableError(santriRes.error)) ||
        (!pulanganRes.ok && !isMissingD1TableError(pulanganRes.error));

      if (hasTransientError) {
        await new Promise((resolve) => window.setTimeout(resolve, 1_200));
        [santriRes, pulanganRes, collectionsRes] = await runOnce();
      }

      const blockingFailures: string[] = [];
      const schemaWarnings: string[] = [];

      if (!collectionsRes.ok) {
        blockingFailures.push(`koleksi (${collectionsRes.error || 'gagal'})`);
      }

      if (!santriRes.ok) {
        if (isMissingD1TableError(santriRes.error)) {
          schemaWarnings.push(`santri (${santriRes.error})`);
        } else {
          blockingFailures.push(`santri (${santriRes.error || 'gagal'})`);
        }
      }

      if (!pulanganRes.ok) {
        if (isMissingD1TableError(pulanganRes.error)) {
          schemaWarnings.push(`pulangan (${pulanganRes.error})`);
        } else {
          blockingFailures.push(`pulangan (${pulanganRes.error || 'gagal'})`);
        }
      }

      if (blockingFailures.length > 0) {
        return {
          ok: false,
          error: `Gagal menyinkronkan data terbaru dari Cloudflare D1: ${blockingFailures.join(', ')}.`,
        };
      }

      if (schemaWarnings.length > 0) {
        console.warn(
          '[ReleaseSync] Tabel D1 belum tersedia, lanjut memakai portal_collections:',
          schemaWarnings.join('; ')
        );
      }

      markReleaseSyncCompleted();
      // Ambil baseline versi modul terbaru di latar belakang agar sync berikutnya tetap hemat D1
      void triggerBackgroundSync('release-sync-complete', { forceCheck: true });
      return {
        ok: true,
        warning:
          schemaWarnings.length > 0
            ? `Tabel D1 belum dimigrasi (${schemaWarnings.join(', ')}). Jalankan migrasi 002_safe_resync_schema.sql di Cloudflare D1.`
            : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error && err.message
            ? `Gagal menyinkronkan data terbaru dari Cloudflare D1: ${err.message}`
            : 'Koneksi ke Cloudflare D1 gagal atau terlalu lambat.',
      };
    }
  })().finally(() => {
    inFlightReleaseSyncPromise = null;
  });

  return inFlightReleaseSyncPromise;
}
