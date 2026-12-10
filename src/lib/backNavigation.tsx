import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

const HISTORY_MARKER_KEY = '__alhikamBack';
const EXIT_WINDOW_MS = 2000;

type HistoryMarker = 'base' | 'guard';

interface OverlayEntry {
  id: string;
  onCloseRef: React.MutableRefObject<() => void>;
}

interface BackHandlerEntry {
  key: string;
  handleBackRef: React.MutableRefObject<() => boolean>;
}

interface BackNavigationContextValue {
  registerOverlay: (id: string, onCloseRef: React.MutableRefObject<() => void>) => () => void;
  registerSectionHandler: (
    key: string,
    handleBackRef: React.MutableRefObject<() => boolean>
  ) => () => void;
  registerRealmHandler: (
    key: string,
    handleBackRef: React.MutableRefObject<() => boolean>
  ) => () => void;
  notifyForwardNavigation: () => void;
  dismissExitToast: () => void;
}

const BackNavigationContext = createContext<BackNavigationContextValue | null>(null);

function getCurrentUrl(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function getHistoryMarker(): HistoryMarker | null {
  if (typeof window === 'undefined') return null;
  const st = window.history.state as Record<string, unknown> | null;
  if (!st || typeof st !== 'object') return null;
  const marker = st[HISTORY_MARKER_KEY];
  return marker === 'base' || marker === 'guard' ? marker : null;
}

function pushGuardState(forceFromNull = false): void {
  if (typeof window === 'undefined') return;
  const marker = getHistoryMarker();
  if (marker === 'guard') return;

  const url = getCurrentUrl();
  if (marker === null && forceFromNull) {
    const existing =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};
    window.history.replaceState({ ...existing, [HISTORY_MARKER_KEY]: 'base' }, '', url);
  }
  window.history.pushState({ [HISTORY_MARKER_KEY]: 'guard' }, '', url);
}

export function BackNavigationProvider({ children }: { children: React.ReactNode }) {
  const overlayStackRef = useRef<OverlayEntry[]>([]);
  const sectionHandlerRef = useRef<BackHandlerEntry | null>(null);
  const realmHandlerRef = useRef<BackHandlerEntry | null>(null);

  const inExitWindowRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);
  const [showExitToast, setShowExitToast] = useState(false);

  const clearExitWindow = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    inExitWindowRef.current = false;
    setShowExitToast(false);
  }, []);

  const notifyForwardNavigation = useCallback(() => {
    clearExitWindow();
    pushGuardState(true);
  }, [clearExitWindow]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    pushGuardState(true);

    const handleUserActivation = () => {
      if (!inExitWindowRef.current && getHistoryMarker() !== 'guard') {
        pushGuardState(true);
      }
    };

    const handlePopState = () => {
      const marker = getHistoryMarker();
      if (marker === 'guard') {
        return;
      }

      // Prioritas 1: Tutup modal / popup / drawer paling atas terlebih dahulu
      if (overlayStackRef.current.length > 0) {
        clearExitWindow();
        const top = overlayStackRef.current.pop();
        pushGuardState(false);
        if (top) {
          top.onCloseRef.current();
        }
        return;
      }

      // Prioritas 2: Mundur ke menu sebelumnya atau kembali ke Beranda portal aktif
      if (sectionHandlerRef.current && sectionHandlerRef.current.handleBackRef.current()) {
        clearExitWindow();
        pushGuardState(false);
        return;
      }

      // Prioritas 2b: Kembalikan Superadmin dari tinjauan sub-portal ke Pusat Kendali Superadmin
      if (realmHandlerRef.current && realmHandlerRef.current.handleBackRef.current()) {
        clearExitWindow();
        pushGuardState(false);
        return;
      }

      // Prioritas 3: Halaman Beranda awal tanpa modal -> tahan keluar 2 detik dengan toast
      if (inExitWindowRef.current) {
        clearExitWindow();
        return;
      }

      inExitWindowRef.current = true;
      setShowExitToast(true);
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null;
        inExitWindowRef.current = false;
        setShowExitToast(false);
        pushGuardState(false);
      }, EXIT_WINDOW_MS);
    };

    window.addEventListener('popstate', handlePopState);
    document.addEventListener('pointerdown', handleUserActivation, { capture: true, passive: true });
    document.addEventListener('keydown', handleUserActivation, { capture: true, passive: true });

    return () => {
      window.removeEventListener('popstate', handlePopState);
      document.removeEventListener('pointerdown', handleUserActivation, true);
      document.removeEventListener('keydown', handleUserActivation, true);
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, [clearExitWindow]);

  const registerOverlay = useCallback(
    (id: string, onCloseRef: React.MutableRefObject<() => void>) => {
      const existingIdx = overlayStackRef.current.findIndex((item) => item.id === id);
      if (existingIdx !== -1) {
        overlayStackRef.current.splice(existingIdx, 1);
      }
      overlayStackRef.current.push({ id, onCloseRef });
      clearExitWindow();
      pushGuardState(true);

      return () => {
        const idx = overlayStackRef.current.findIndex((item) => item.id === id);
        if (idx !== -1) {
          overlayStackRef.current.splice(idx, 1);
        }
      };
    },
    [clearExitWindow]
  );

  const registerSectionHandler = useCallback(
    (key: string, handleBackRef: React.MutableRefObject<() => boolean>) => {
      sectionHandlerRef.current = { key, handleBackRef };
      return () => {
        if (sectionHandlerRef.current?.key === key) {
          sectionHandlerRef.current = null;
        }
      };
    },
    []
  );

  const registerRealmHandler = useCallback(
    (key: string, handleBackRef: React.MutableRefObject<() => boolean>) => {
      realmHandlerRef.current = { key, handleBackRef };
      return () => {
        if (realmHandlerRef.current?.key === key) {
          realmHandlerRef.current = null;
        }
      };
    },
    []
  );

  const value = useMemo<BackNavigationContextValue>(
    () => ({
      registerOverlay,
      registerSectionHandler,
      registerRealmHandler,
      notifyForwardNavigation,
      dismissExitToast: clearExitWindow,
    }),
    [
      registerOverlay,
      registerSectionHandler,
      registerRealmHandler,
      notifyForwardNavigation,
      clearExitWindow,
    ]
  );

  return (
    <BackNavigationContext.Provider value={value}>
      {children}
      {showExitToast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-[70] w-max max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-full bg-[#0B3D2E]/95 text-white border border-[#D4AF37]/75 shadow-2xl text-xs sm:text-sm font-medium tracking-wide text-center backdrop-blur-sm"
        >
          Tekan sekali lagi untuk keluar dari aplikasi
        </div>
      )}
    </BackNavigationContext.Provider>
  );
}

let overlayCounter = 0;

/**
 * Registers an open modal/popup/drawer into the central LIFO back stack so
 * hardware/swipe Back closes the topmost overlay before navigating menus.
 */
export function useBackLayer(open: boolean, onClose: () => void, prefix = 'overlay'): void {
  const ctx = useContext(BackNavigationContext);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const idRef = useRef<string>('');
  if (!idRef.current) {
    overlayCounter += 1;
    idRef.current = `${prefix}-${overlayCounter}`;
  }

  useEffect(() => {
    if (!ctx || !open) return;
    return ctx.registerOverlay(idRef.current, onCloseRef);
  }, [ctx, open]);
}

/**
 * Synchronizes active portal sections/tabs with the central back navigation stack.
 * Handles direct jumps (bottom nav, sidebar, BackToBerandaButton, quick shortcuts)
 * cleanly without double-back or history desync.
 */
export function useBackSectionSync({
  portalKey,
  activeSection,
  homeSection,
  onSelectSection,
}: {
  portalKey: string;
  activeSection: string;
  homeSection: string;
  onSelectSection: (sectionId: string) => void;
}): void {
  const ctx = useContext(BackNavigationContext);
  const stackRef = useRef<string[]>([homeSection]);
  const popTargetRef = useRef<string | null>(null);
  const activeSectionRef = useRef(activeSection);
  const homeSectionRef = useRef(homeSection);
  const onSelectRef = useRef(onSelectSection);

  activeSectionRef.current = activeSection;
  homeSectionRef.current = homeSection;
  onSelectRef.current = onSelectSection;

  useEffect(() => {
    stackRef.current =
      activeSection && activeSection !== homeSection ? [homeSection, activeSection] : [homeSection];
    popTargetRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalKey, homeSection]);

  useEffect(() => {
    if (!activeSection) return;

    if (popTargetRef.current === activeSection) {
      popTargetRef.current = null;
      return;
    }

    const home = homeSectionRef.current;
    if (activeSection === home) {
      stackRef.current = [home];
      return;
    }

    const currentTop = stackRef.current[stackRef.current.length - 1];
    if (currentTop !== activeSection) {
      const existingIdx = stackRef.current.indexOf(activeSection);
      if (existingIdx !== -1) {
        stackRef.current = stackRef.current.slice(0, existingIdx + 1);
      } else {
        stackRef.current = [...stackRef.current, activeSection];
      }
      ctx?.notifyForwardNavigation();
    }
  }, [activeSection, ctx]);

  const handleBackRef = useRef<() => boolean>(() => false);
  handleBackRef.current = () => {
    const home = homeSectionRef.current;
    const current = activeSectionRef.current;

    if (stackRef.current.length > 1) {
      stackRef.current.pop();
      const target = stackRef.current[stackRef.current.length - 1] || home;
      popTargetRef.current = target;
      onSelectRef.current(target);
      return true;
    }

    if (current !== home) {
      stackRef.current = [home];
      popTargetRef.current = home;
      onSelectRef.current(home);
      return true;
    }

    return false;
  };

  useEffect(() => {
    if (!ctx) return;
    return ctx.registerSectionHandler(portalKey, handleBackRef);
  }, [ctx, portalKey]);
}

/**
 * Allows Superadmin auditing a sub-portal to return to Pusat Kendali Superadmin
 * when pressing Back at the sub-portal's home screen.
 */
export function useBackRealmHandler(
  enabled: boolean,
  onReturnToRoot: () => void,
  key = 'superadmin-realm'
): void {
  const ctx = useContext(BackNavigationContext);
  const enabledRef = useRef(enabled);
  const onReturnRef = useRef(onReturnToRoot);
  enabledRef.current = enabled;
  onReturnRef.current = onReturnToRoot;

  useEffect(() => {
    if (enabled) {
      ctx?.notifyForwardNavigation();
    }
  }, [enabled, ctx]);

  const handleBackRef = useRef<() => boolean>(() => false);
  handleBackRef.current = () => {
    if (!enabledRef.current) return false;
    onReturnRef.current();
    return true;
  };

  useEffect(() => {
    if (!ctx || !enabled) return;
    return ctx.registerRealmHandler(key, handleBackRef);
  }, [ctx, enabled, key]);
}

export function useBackNavigationActions() {
  return useContext(BackNavigationContext);
}
