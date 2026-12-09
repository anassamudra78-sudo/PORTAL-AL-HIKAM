import { useEffect, useState } from 'react';

export type AdaptiveDeviceMode =
  | 'mobile'
  | 'tablet_portrait'
  | 'tablet_landscape'
  | 'desktop';

export interface AdaptiveLayoutState {
  width: number;
  height: number;
  isLandscape: boolean;
  isFinePointer: boolean;
  deviceMode: AdaptiveDeviceMode;
  showSidebar: boolean;
  showBottomNav: boolean;
  /** Effective horizontal width available to main content (subtracts 256px sidebar when visible) */
  contentWidth: number;
  /** Responsive 4-column KPI strip class based on available content width */
  kpiGridClass: string;
  /** Responsive 3-column summary strip class based on available content width */
  threeCardGridClass: string;
  /** Responsive 6-icon shortcut strip class based on available content width */
  shortcutGridClass: string;
}

const SIDEBAR_WIDTH_PX = 256;

interface ViewportSnapshot {
  width: number;
  height: number;
  isFinePointer: boolean;
}

function readViewportSnapshot(): ViewportSnapshot {
  if (typeof window === 'undefined') {
    return {
      width: 1280,
      height: 800,
      isFinePointer: true,
    };
  }

  const width = window.innerWidth || document.documentElement.clientWidth || 1280;
  const height = window.innerHeight || document.documentElement.clientHeight || 800;
  const isFinePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: fine)').matches
      : width >= 1024;

  return { width, height, isFinePointer };
}

export function computeAdaptiveLayout(
  width: number,
  height: number,
  isFinePointer: boolean,
  hasSidebarShell = true,
): AdaptiveLayoutState {
  const isLandscape = width > height;

  const isLandscapeTabletOrDesktop =
    (width > height && width >= 600) || width >= 1024 || isFinePointer;

  const showSidebar = isLandscapeTabletOrDesktop;
  const showBottomNav = !showSidebar;

  let deviceMode: AdaptiveDeviceMode = 'mobile';
  if (width >= 1024 || isFinePointer) {
    deviceMode = 'desktop';
  } else if (width > height && width >= 600) {
    deviceMode = 'tablet_landscape';
  } else if (width >= 768) {
    deviceMode = 'tablet_portrait';
  }

  const contentWidth = Math.max(
    280,
    width - (hasSidebarShell && showSidebar ? SIDEBAR_WIDTH_PX : 0),
  );

  // Full static Tailwind class strings so JIT scanning always emits all variants cleanly.
  const kpiGridClass =
    contentWidth < 540
      ? 'grid grid-cols-2 gap-3 sm:gap-4 min-w-0'
      : contentWidth < 740
        ? 'grid grid-cols-3 gap-3 sm:gap-4 min-w-0'
        : 'grid grid-cols-4 gap-3 sm:gap-4 min-w-0';

  const threeCardGridClass =
    contentWidth < 540
      ? 'grid grid-cols-2 gap-3 sm:gap-4 min-w-0'
      : 'grid grid-cols-3 gap-3 sm:gap-4 min-w-0';

  const shortcutGridClass =
    contentWidth < 560
      ? 'grid grid-cols-3 gap-2.5 sm:gap-3 min-w-0'
      : 'grid grid-cols-6 gap-2.5 sm:gap-3 min-w-0';

  return {
    width,
    height,
    isLandscape,
    isFinePointer,
    deviceMode,
    showSidebar,
    showBottomNav,
    contentWidth,
    kpiGridClass,
    threeCardGridClass,
    shortcutGridClass,
  };
}

export function useAdaptiveLayout(hasSidebarShell = true): AdaptiveLayoutState {
  const [snapshot, setSnapshot] = useState<ViewportSnapshot>(() => readViewportSnapshot());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let orientationTimer: number | null = null;

    const sync = () => {
      const next = readViewportSnapshot();
      setSnapshot((prev) => {
        if (
          prev.width === next.width &&
          prev.height === next.height &&
          prev.isFinePointer === next.isFinePointer
        ) {
          return prev;
        }
        return next;
      });
    };

    const handleOrientation = () => {
      sync();
      if (orientationTimer !== null) {
        window.clearTimeout(orientationTimer);
      }
      // Mobile/tablet browsers sometimes finalize innerWidth/innerHeight slightly after orientation events
      orientationTimer = window.setTimeout(sync, 80);
    };

    window.addEventListener('resize', sync, { passive: true });
    window.addEventListener('orientationchange', handleOrientation, { passive: true });

    const screenOrientation =
      typeof screen !== 'undefined' && screen.orientation ? screen.orientation : null;
    if (screenOrientation && typeof screenOrientation.addEventListener === 'function') {
      screenOrientation.addEventListener('change', handleOrientation);
    }

    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', sync, { passive: true });
    }

    const pointerMql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: fine)')
        : null;

    if (pointerMql) {
      if (typeof pointerMql.addEventListener === 'function') {
        pointerMql.addEventListener('change', sync);
      } else if (typeof pointerMql.addListener === 'function') {
        pointerMql.addListener(sync);
      }
    }

    sync();

    return () => {
      if (orientationTimer !== null) {
        window.clearTimeout(orientationTimer);
      }
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', handleOrientation);
      if (screenOrientation && typeof screenOrientation.removeEventListener === 'function') {
        screenOrientation.removeEventListener('change', handleOrientation);
      }
      if (vv) {
        vv.removeEventListener('resize', sync);
      }
      if (pointerMql) {
        if (typeof pointerMql.removeEventListener === 'function') {
          pointerMql.removeEventListener('change', sync);
        } else if (typeof pointerMql.removeListener === 'function') {
          pointerMql.removeListener(sync);
        }
      }
    };
  }, []);

  return computeAdaptiveLayout(
    snapshot.width,
    snapshot.height,
    snapshot.isFinePointer,
    hasSidebarShell,
  );
}
