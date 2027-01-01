import type { PengumumanRecord, PerizinanRecord } from '../shared/types';
import { isD1ProxyConfigured } from '../services/d1Client';
import {
  PORTAL_LOCAL_STORAGE_KEY,
  REALTIME_SYNC_EVENT,
  getRealtimeCollectionSnapshot,
  syncPortalCollectionsFromSupabase,
  syncStoreFromLocalStorage,
} from './portalBackend';
import { notifyPortalDataMutated } from './portalSwrCache';
import {
  isSyncVersionsSupported,
  startSyncVersionsPolling,
  triggerBackgroundSync,
} from './syncVersions';

export interface PortalRealtimeCallbacks {
  onNewPengumuman?: (items: PengumumanRecord[]) => void;
  onPerizinanUpdates?: (items: PerizinanRecord[]) => void;
}

/**
 * Langganan Supabase Realtime dinonaktifkan (seluruh koleksi telah dimigrasikan ke Cloudflare D1).
 * Hanya menjaga sinkronisasi lokal antar-tab (event `storage`) dan pemicu background SWR ringan ke D1.
 */
export function startPortalRealtimeSubscription(
  callbacks: PortalRealtimeCallbacks = {}
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  let disposed = false;
  let snapshotReady = false;
  const knownPengumumanIds = new Set<string>();
  const knownPerizinanStatus = new Map<string, string>();

  const seedSnapshot = (
    pengumumanList: PengumumanRecord[],
    perizinanList: PerizinanRecord[]
  ) => {
    knownPengumumanIds.clear();
    for (const item of pengumumanList) {
      if (item && typeof item.id === 'string' && item.id) {
        knownPengumumanIds.add(item.id);
      }
    }
    knownPerizinanStatus.clear();
    for (const item of perizinanList) {
      if (item && typeof item.id === 'string' && item.id) {
        knownPerizinanStatus.set(item.id, item.status);
      }
    }
    snapshotReady = true;
  };

  const evaluatePengumumanDiff = (list: PengumumanRecord[], emitNotifications: boolean) => {
    const nowMs = Date.now();
    const activeList = list.filter((item) => {
      if (!item || typeof item.id !== 'string' || !item.id) return false;
      if (!item.expiresAt || typeof item.expiresAt !== 'string') return true;
      const expMs = new Date(item.expiresAt).getTime();
      return Number.isNaN(expMs) || expMs > nowMs;
    });
    if (!snapshotReady) {
      for (const item of activeList) {
        knownPengumumanIds.add(item.id);
      }
      return;
    }
    const added: PengumumanRecord[] = [];
    for (const item of activeList) {
      if (!knownPengumumanIds.has(item.id)) {
        knownPengumumanIds.add(item.id);
        added.push(item);
      }
    }
    if (emitNotifications && added.length > 0) {
      callbacks.onNewPengumuman?.(added);
    }
  };

  const evaluatePerizinanDiff = (list: PerizinanRecord[], emitNotifications: boolean) => {
    if (!snapshotReady) {
      for (const item of list) {
        if (item?.id) knownPerizinanStatus.set(item.id, item.status);
      }
      return;
    }
    const changed: PerizinanRecord[] = [];
    for (const item of list) {
      if (!item || typeof item.id !== 'string' || !item.id) continue;
      const prevStatus = knownPerizinanStatus.get(item.id);
      if (prevStatus !== item.status) {
        knownPerizinanStatus.set(item.id, item.status);
        changed.push(item);
      }
    }
    if (emitNotifications && changed.length > 0) {
      callbacks.onPerizinanUpdates?.(changed);
    }
  };

  void getRealtimeCollectionSnapshot()
    .then((snap) => {
      if (disposed) return;
      seedSnapshot(snap.pengumuman, snap.perizinan);
    })
    .catch(() => {
      // Abaikan kegagalan snapshot awal
    });

  const onStorageSync = (event: StorageEvent) => {
    if (disposed || event.key !== PORTAL_LOCAL_STORAGE_KEY) return;
    if (!syncStoreFromLocalStorage(event.newValue)) return;
    void getRealtimeCollectionSnapshot()
      .then((snap) => {
        if (disposed) return;
        if (!snapshotReady) {
          seedSnapshot(snap.pengumuman, snap.perizinan);
        } else {
          evaluatePengumumanDiff(snap.pengumuman, true);
          evaluatePerizinanDiff(snap.perizinan, true);
        }
        notifyPortalDataMutated();
        window.dispatchEvent(
          new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'all' } })
        );
      })
      .catch(() => {
        notifyPortalDataMutated();
      });
  };

  const BACKGROUND_D1_SYNC_COOLDOWN_MS = 15_000; // 15 detik cooldown anti-loop
  let lastBgSyncAt = 0;
  const triggerBackgroundD1Sync = () => {
    if (disposed || !isD1ProxyConfigured()) return;
    if (document.visibilityState !== 'visible') return;
    if (isSyncVersionsSupported()) {
      void triggerBackgroundSync('realtime-event');
      return;
    }
    const now = Date.now();
    if (now - lastBgSyncAt < BACKGROUND_D1_SYNC_COOLDOWN_MS) return;
    lastBgSyncAt = now;
    void syncPortalCollectionsFromSupabase(false);
  };

  const stopSyncPolling = startSyncVersionsPolling();

  window.addEventListener('storage', onStorageSync);
  window.addEventListener('online', triggerBackgroundD1Sync);
  document.addEventListener('visibilitychange', triggerBackgroundD1Sync);

  return () => {
    disposed = true;
    stopSyncPolling();
    window.removeEventListener('storage', onStorageSync);
    window.removeEventListener('online', triggerBackgroundD1Sync);
    document.removeEventListener('visibilitychange', triggerBackgroundD1Sync);
  };
}
