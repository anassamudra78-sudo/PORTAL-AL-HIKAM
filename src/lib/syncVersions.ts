/**
 * Lightweight per-module sync version watcher for cross-device updates.
 *
 * Reads `GET /api/sync/versions` (single tiny D1 query) instead of refetching full collections.
 * Only invalidates caches and fetches modules whose version/updated_at changed.
 *
 * Fail-safe:
 * - Quietly disables itself if external Worker hasn't deployed `/api/sync/versions` (HTTP 404/405).
 * - Automatically pauses polling when tab is hidden (`document.visibilityState !== 'visible'`).
 * - Skips any module currently undergoing a local write (`isModuleWriteInFlight`).
 */

import {
  fetchD1SyncVersions,
  invalidateD1Cache,
  isD1ProxyConfigured,
  type D1SyncVersionEntry,
} from '../services/d1Client';
import {
  REALTIME_SYNC_EVENT,
  isModuleWriteInFlight,
  refreshPortalModulesFromD1,
  syncPortalCollectionsFromSupabase,
} from './portalBackend';
import { notifyPortalDataMutated } from './portalSwrCache';

const SYNC_VERSIONS_STORAGE_KEY = 'alhikam_sync_versions_v1';
const MIN_CHECK_DEBOUNCE_MS = 5_000;
const ACTIVE_TAB_POLL_INTERVAL_MS = 30_000;

let lastKnownVersions: Record<string, string> | null = null;
let lastCheckAt = 0;
let inFlightCheckPromise: Promise<SyncCheckResult> | null = null;
let endpointUnsupported = false;
let pollIntervalId: number | null = null;

export interface SyncCheckResult {
  checked: boolean;
  supported: boolean;
  changedModules: string[];
}

function readStoredVersions(): Record<string, string> {
  if (lastKnownVersions) return lastKnownVersions;
  if (typeof window === 'undefined' || !window.localStorage) {
    lastKnownVersions = {};
    return lastKnownVersions;
  }
  try {
    const raw = window.localStorage.getItem(SYNC_VERSIONS_STORAGE_KEY);
    if (!raw) {
      lastKnownVersions = {};
      return lastKnownVersions;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string') clean[k] = v;
      }
      lastKnownVersions = clean;
      return lastKnownVersions;
    }
  } catch {
    // Abaikan cache korup
  }
  lastKnownVersions = {};
  return lastKnownVersions;
}

function writeStoredVersions(map: Record<string, string>): void {
  lastKnownVersions = map;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SYNC_VERSIONS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Abaikan bila localStorage penuh
  }
}

export function resetSyncVersionsBaseline(): void {
  lastKnownVersions = {};
  lastCheckAt = 0;
  endpointUnsupported = false;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(SYNC_VERSIONS_STORAGE_KEY);
  } catch {
    // Abaikan bila penyimpanan lokal dibatasi
  }
}

function makeVersionToken(entry: D1SyncVersionEntry): string {
  return `${Number(entry.version) || 0}|${entry.updated_at || ''}`;
}

function emitSyncEvent(key: string): void {
  notifyPortalDataMutated();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(REALTIME_SYNC_EVENT, {
        detail: { key, freshFromRemote: true },
      })
    );
  }
}

async function applyChangedModules(changedModules: string[]): Promise<void> {
  const collectionKeysToRefresh: string[] = [];
  let shouldInvalidatePulangan = false;
  let shouldInvalidateSantri = false;
  let shouldFullSync = false;

  for (const mod of changedModules) {
    if (isModuleWriteInFlight(mod)) continue;
    switch (mod) {
      case 'pulangan':
      case 'perizinan':
        shouldInvalidatePulangan = true;
        break;
      case 'santri':
        shouldInvalidateSantri = true;
        collectionKeysToRefresh.push('santri');
        break;
      case 'users':
        collectionKeysToRefresh.push('users');
        break;
      case 'keuangan':
        collectionKeysToRefresh.push('tagihan', 'kas', 'kasSantri');
        break;
      case 'laporan_liburan':
        collectionKeysToRefresh.push('laporanKegiatanRumah');
        break;
      case 'mode_liburan':
        collectionKeysToRefresh.push('modeLiburan');
        break;
      case 'portal_collections':
        shouldFullSync = true;
        break;
      default:
        break;
    }
  }

  if (shouldInvalidatePulangan) {
    invalidateD1Cache('pulangan');
    emitSyncEvent('perizinan');
  }
  if (shouldInvalidateSantri) {
    invalidateD1Cache('santri');
  }

  if (shouldFullSync) {
    await syncPortalCollectionsFromSupabase(true);
    emitSyncEvent('all');
    return;
  }

  if (collectionKeysToRefresh.length > 0) {
    const uniqueKeys = Array.from(new Set(collectionKeysToRefresh));
    await refreshPortalModulesFromD1(uniqueKeys, true);
    for (const key of uniqueKeys) {
      emitSyncEvent(key);
    }
  }
}

/**
 * Mengecek versi modul di Cloudflare D1 (`GET /api/sync/versions`) dan menyegarkan
 * hanya modul yang versinya berubah.
 */
export async function triggerBackgroundSync(
  _reason = 'manual',
  options?: { forceCheck?: boolean }
): Promise<SyncCheckResult> {
  if (typeof window === 'undefined' || !isD1ProxyConfigured()) {
    return { checked: false, supported: !endpointUnsupported, changedModules: [] };
  }
  if (endpointUnsupported) {
    return { checked: false, supported: false, changedModules: [] };
  }
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible' && !options?.forceCheck) {
    return { checked: false, supported: true, changedModules: [] };
  }
  if (inFlightCheckPromise) {
    return inFlightCheckPromise;
  }

  const now = Date.now();
  if (!options?.forceCheck && now - lastCheckAt < MIN_CHECK_DEBOUNCE_MS) {
    return { checked: false, supported: true, changedModules: [] };
  }
  lastCheckAt = now;

  inFlightCheckPromise = (async (): Promise<SyncCheckResult> => {
    const res = await fetchD1SyncVersions();
    if (!res.supported) {
      endpointUnsupported = true;
      stopSyncVersionsPolling();
      return { checked: false, supported: false, changedModules: [] };
    }
    if (!res.ok) {
      return { checked: false, supported: true, changedModules: [] };
    }

    const prevMap = readStoredVersions();
    const hadBaseline = Object.keys(prevMap).length > 0;
    const nextMap: Record<string, string> = { ...prevMap };
    const changedModules: string[] = [];

    for (const [mod, entry] of Object.entries(res.versions)) {
      const token = makeVersionToken(entry);
      if (hadBaseline && prevMap[mod] !== undefined && prevMap[mod] !== token) {
        if (!isModuleWriteInFlight(mod)) {
          changedModules.push(mod);
        }
      } else if (hadBaseline && prevMap[mod] === undefined) {
        if (!isModuleWriteInFlight(mod)) {
          changedModules.push(mod);
        }
      }
      if (!isModuleWriteInFlight(mod)) {
        nextMap[mod] = token;
      }
    }

    writeStoredVersions(nextMap);

    if (changedModules.length > 0) {
      await applyChangedModules(changedModules);
    }

    return {
      checked: true,
      supported: true,
      changedModules,
    };
  })()
    .catch(() => ({
      checked: false,
      supported: !endpointUnsupported,
      changedModules: [],
    }))
    .finally(() => {
      inFlightCheckPromise = null;
    });

  return inFlightCheckPromise;
}

export function isSyncVersionsSupported(): boolean {
  return !endpointUnsupported;
}

export function stopSyncVersionsPolling(): void {
  if (pollIntervalId !== null && typeof window !== 'undefined') {
    window.clearInterval(pollIntervalId);
    pollIntervalId = null;
  }
}

/**
 * Mengaktifkan polling lambat saat tab aktif (otomatis berhenti ketika tab hidden).
 */
export function startSyncVersionsPolling(intervalMs = ACTIVE_TAB_POLL_INTERVAL_MS): () => void {
  if (typeof window === 'undefined' || endpointUnsupported || !isD1ProxyConfigured()) {
    return () => {};
  }

  const startTimer = () => {
    if (pollIntervalId !== null || endpointUnsupported) return;
    if (document.visibilityState !== 'visible') return;
    pollIntervalId = window.setInterval(() => {
      if (document.visibilityState !== 'visible') {
        stopSyncVersionsPolling();
        return;
      }
      void triggerBackgroundSync('interval');
    }, Math.max(15_000, intervalMs));
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void triggerBackgroundSync('visibility');
      startTimer();
    } else {
      stopSyncVersionsPolling();
    }
  };

  const handleOnline = () => {
    if (document.visibilityState === 'visible') {
      void triggerBackgroundSync('online', { forceCheck: true });
      startTimer();
    }
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('online', handleOnline);

  if (document.visibilityState === 'visible') {
    void triggerBackgroundSync('mount');
    startTimer();
  }

  return () => {
    stopSyncVersionsPolling();
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('online', handleOnline);
  };
}
