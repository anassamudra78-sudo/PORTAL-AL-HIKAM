import type { PengumumanRecord, PerizinanRecord } from '../shared/types';
import {
  SUPABASE_PAYMENT_BLOCK_EVENT,
  getSupabaseClient,
  isSupabasePaymentBlocked,
} from './supabaseClient';
import {
  PORTAL_LOCAL_STORAGE_KEY,
  REALTIME_SYNC_EVENT,
  applyRealtimeCollectionRow,
  getRealtimeCollectionSnapshot,
  syncPortalCollectionsFromSupabase,
  syncStoreFromLocalStorage,
} from './portalBackend';
import { notifyPortalDataMutated } from './portalSwrCache';

export interface PortalRealtimeCallbacks {
  onNewPengumuman?: (items: PengumumanRecord[]) => void;
  onPerizinanUpdates?: (items: PerizinanRecord[]) => void;
}

function parseRealtimeData(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

export function startPortalRealtimeSubscription(
  callbacks: PortalRealtimeCallbacks = {}
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  let disposed = false;
  let snapshotReady = false;
  let realtimeSubscribed = false;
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

  const handleCollectionPayload = (key: string, rawData: unknown, emitNotifications: boolean) => {
    if (disposed || !key) return;
    const parsed = parseRealtimeData(rawData);
    applyRealtimeCollectionRow(key, parsed);
    notifyPortalDataMutated();

    if (key === 'pengumuman' && Array.isArray(parsed)) {
      evaluatePengumumanDiff(parsed as PengumumanRecord[], emitNotifications);
    } else if (key === 'perizinan' && Array.isArray(parsed)) {
      evaluatePerizinanDiff(parsed as PerizinanRecord[], emitNotifications);
    }

    window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key } }));
  };

  void getRealtimeCollectionSnapshot()
    .then((snap) => {
      if (disposed) return;
      seedSnapshot(snap.pengumuman, snap.perizinan);
    })
    .catch(() => {
      // Abaikan jika snapshot awal gagal, akan di-seed pada sync berikutnya
    });

  const supabase = getSupabaseClient();
  const channelName = `portal-alhikam-realtime-${Math.random().toString(36).slice(2, 8)}`;
  let activeChannel =
    supabase && !isSupabasePaymentBlocked()
      ? supabase
          .channel(channelName)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'portal_collections' },
            (payload) => {
              if (disposed || isSupabasePaymentBlocked()) return;
              const row = (payload.new || payload.old) as
                | { key?: unknown; data?: unknown }
                | undefined;
              const key = typeof row?.key === 'string' ? row.key : '';
              if (!key || !payload.new) return;
              handleCollectionPayload(key, row?.data, true);
            }
          )
          .subscribe((status) => {
            if (disposed) return;
            realtimeSubscribed = status === 'SUBSCRIBED';
          })
      : null;

  const RESYNC_MIN_COOLDOWN_MS = 180_000; // 3 menit
  const FALLBACK_POLL_INTERVAL_MS = 300_000; // 5 menit
  let resyncInFlight = false;
  let lastResyncAttemptAt = 0;
  let fallbackPollId: number | null = null;

  const stopRealtimeForPaymentBlock = () => {
    realtimeSubscribed = false;
    if (fallbackPollId !== null) {
      window.clearInterval(fallbackPollId);
      fallbackPollId = null;
    }
    if (supabase && activeChannel) {
      const ch = activeChannel;
      activeChannel = null;
      void supabase.removeChannel(ch).catch(() => {});
    }
  };

  const runResync = async (reason: 'visibility' | 'online' | 'poll') => {
    if (disposed || resyncInFlight) return;
    if (isSupabasePaymentBlocked()) {
      stopRealtimeForPaymentBlock();
      return;
    }
    if (document.visibilityState !== 'visible') return;
    if (reason === 'visibility' && realtimeSubscribed) return;

    const now = Date.now();
    if (now - lastResyncAttemptAt < RESYNC_MIN_COOLDOWN_MS) return;

    resyncInFlight = true;
    lastResyncAttemptAt = now;
    try {
      const res = await syncPortalCollectionsFromSupabase(false);
      if (isSupabasePaymentBlocked()) {
        stopRealtimeForPaymentBlock();
        return;
      }
      if (disposed || !res.ok || res.rowCount <= 0) return;
      const snap = await getRealtimeCollectionSnapshot();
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
    } finally {
      resyncInFlight = false;
    }
  };

  const onVisibilityOrFocus = () => {
    if (document.visibilityState === 'visible') {
      void runResync('visibility');
    }
  };
  const onOnline = () => {
    void runResync('online');
  };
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
  const onPaymentBlocked = () => {
    stopRealtimeForPaymentBlock();
  };

  document.addEventListener('visibilitychange', onVisibilityOrFocus);
  window.addEventListener('online', onOnline);
  window.addEventListener('storage', onStorageSync);
  window.addEventListener(SUPABASE_PAYMENT_BLOCK_EVENT, onPaymentBlocked);

  if (!isSupabasePaymentBlocked()) {
    fallbackPollId = window.setInterval(() => {
      if (isSupabasePaymentBlocked()) {
        stopRealtimeForPaymentBlock();
        return;
      }
      if (!realtimeSubscribed && document.visibilityState === 'visible') {
        void runResync('poll');
      }
    }, FALLBACK_POLL_INTERVAL_MS);
  }

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('storage', onStorageSync);
    window.removeEventListener(SUPABASE_PAYMENT_BLOCK_EVENT, onPaymentBlocked);
    stopRealtimeForPaymentBlock();
  };
}
