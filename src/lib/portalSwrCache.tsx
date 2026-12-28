import React, { createContext, useCallback, useContext, useMemo, useRef } from 'react';

export const PORTAL_SWR_TTL_MS = 60_000;

export interface PortalCacheEntry<T> {
  data: T;
  timestamp: number;
  stale: boolean;
}

interface PortalSwrCacheContextValue {
  getSnapshot: <T>(key: string) => PortalCacheEntry<T> | null;
  setSnapshot: <T>(key: string, data: T) => void;
  markAllStale: () => void;
  clearAll: () => void;
}

type MutationListener = () => void;
const mutationListeners = new Set<MutationListener>();
const clearListeners = new Set<MutationListener>();

export function notifyPortalDataMutated(): void {
  mutationListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Abaikan listener error
    }
  });
}

export const PENGURUS_CACHE_STORAGE_PREFIX = 'alhikam_pengurus_cache_v1:';
export const PORTAL_LOCAL_CACHE_PREFIX = 'alhikam_portal_cache_v1:';
export const PORTAL_SKELETON_MAX_MS = 1_500;
export const PORTAL_REALTIME_COOLDOWN_MS = 15_000;

export function readPortalLocalCache<T>(cacheKey: string): PortalCacheEntry<T> | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${PORTAL_LOCAL_CACHE_PREFIX}${cacheKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: T; timestamp?: number };
    if (!parsed || parsed.data === null || parsed.data === undefined || typeof parsed.data !== 'object') {
      return null;
    }
    return {
      data: parsed.data,
      timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : 0,
      stale: true,
    };
  } catch {
    return null;
  }
}

export function writePortalLocalCache<T>(cacheKey: string, data: T): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${PORTAL_LOCAL_CACHE_PREFIX}${cacheKey}`,
      JSON.stringify({ data, timestamp: Date.now() })
    );
  } catch {
    // Abaikan jika kuota localStorage penuh atau penyimpanan dibatasi
  }
}

export function useSkeletonCap(
  loading: boolean,
  setLoading: (value: boolean) => void,
  maxMs: number = PORTAL_SKELETON_MAX_MS
): void {
  React.useEffect(() => {
    if (!loading) return;
    const capTimer = window.setTimeout(() => {
      setLoading(false);
    }, maxMs);
    return () => window.clearTimeout(capTimer);
  }, [loading, setLoading, maxMs]);
}

export function clearPortalSwrCache(): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (
          key &&
          (key.startsWith(PENGURUS_CACHE_STORAGE_PREFIX) ||
            key.startsWith(PORTAL_LOCAL_CACHE_PREFIX))
        ) {
          toRemove.push(key);
        }
      }
      for (const key of toRemove) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Abaikan jika penyimpanan lokal dibatasi
    }
  }
  clearListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Abaikan listener error
    }
  });
}

const fallbackStore = new Map<string, PortalCacheEntry<unknown>>();

const PortalSwrCacheContext = createContext<PortalSwrCacheContextValue>({
  getSnapshot: <T,>(key: string) => {
    const entry = fallbackStore.get(key);
    return entry ? (entry as PortalCacheEntry<T>) : null;
  },
  setSnapshot: <T,>(key: string, data: T) => {
    fallbackStore.set(key, { data, timestamp: Date.now(), stale: false });
  },
  markAllStale: () => {
    fallbackStore.forEach((entry, k) => {
      fallbackStore.set(k, { ...entry, stale: true });
    });
  },
  clearAll: () => {
    fallbackStore.clear();
  },
});

export function PortalSwrCacheProvider({ children }: { children: React.ReactNode }) {
  const cacheRef = useRef<Map<string, PortalCacheEntry<unknown>>>(new Map());

  const getSnapshot = useCallback(<T,>(key: string): PortalCacheEntry<T> | null => {
    const entry = cacheRef.current.get(key);
    return entry ? (entry as PortalCacheEntry<T>) : null;
  }, []);

  const setSnapshot = useCallback(<T,>(key: string, data: T): void => {
    cacheRef.current.set(key, {
      data,
      timestamp: Date.now(),
      stale: false,
    });
  }, []);

  const markAllStale = useCallback((): void => {
    cacheRef.current.forEach((entry, k) => {
      cacheRef.current.set(k, { ...entry, stale: true });
    });
  }, []);

  const clearAll = useCallback((): void => {
    cacheRef.current.clear();
  }, []);

  React.useEffect(() => {
    mutationListeners.add(markAllStale);
    clearListeners.add(clearAll);
    return () => {
      mutationListeners.delete(markAllStale);
      clearListeners.delete(clearAll);
    };
  }, [markAllStale, clearAll]);

  const value = useMemo<PortalSwrCacheContextValue>(
    () => ({
      getSnapshot,
      setSnapshot,
      markAllStale,
      clearAll,
    }),
    [getSnapshot, setSnapshot, markAllStale, clearAll]
  );

  return (
    <PortalSwrCacheContext.Provider value={value}>{children}</PortalSwrCacheContext.Provider>
  );
}

export function usePortalSwrCache(): PortalSwrCacheContextValue {
  return useContext(PortalSwrCacheContext);
}

export function PortalSuspenseFallback({ label = 'Memuat portal...' }: { label?: string }) {
  return (
    <div
      className="flex-1 min-h-[240px] w-full flex flex-col items-center justify-center gap-3 p-6 bg-[#F3F6F4] dark:bg-[#071410]"
      role="status"
      aria-live="polite"
    >
      <div className="w-9 h-9 rounded-full border-[3px] border-[#0B3D2E]/20 dark:border-emerald-200/20 border-t-[#0B3D2E] dark:border-t-[#D4AF37] animate-spin" />
      <p className="text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200 tracking-wide">
        {label}
      </p>
    </div>
  );
}

export function ModalSuspenseFallback({ label = 'Menyiapkan tampilan...' }: { label?: string }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#06211A]/45 dark:bg-black/70 backdrop-blur-[2px]"
      role="status"
      aria-live="polite"
    >
      <div className="rounded-2xl bg-white dark:bg-[#0D201A] border border-slate-200/80 dark:border-[#1E3B31] px-6 py-5 shadow-xl flex items-center gap-3">
        <div className="w-5 h-5 rounded-full border-2 border-[#0B3D2E]/20 dark:border-emerald-200/20 border-t-[#0B3D2E] dark:border-t-[#D4AF37] animate-spin shrink-0" />
        <span className="text-xs font-semibold text-[#0B3D2E] dark:text-emerald-100">{label}</span>
      </div>
    </div>
  );
}
