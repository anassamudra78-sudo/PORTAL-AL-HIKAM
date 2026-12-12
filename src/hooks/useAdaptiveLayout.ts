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
  isWideLayout: boolean;
  showSidebar: boolean;
  showBottomNav: boolean;
  /** Effective horizontal width available to main content (subtracts 250px sidebar when visible) */
  contentWidth: number;
  /** Responsive auto-fit KPI strip class */
  kpiGridClass: string;
  /** Responsive auto-fit 3-card summary strip class */
  threeCardGridClass: string;
  /** Responsive auto-fit shortcut strip class */
  shortcutGridClass: string;
}

const DESKTOP_SIDEBAR_WIDTH_PX = 250;
const TABLET_SIDEBAR_WIDTH_PX = 220;

interface ViewportSnapshot {
  width: number;
  height: number;
}

function readViewportSnapshot(): ViewportSnapshot {
  if (typeof window === 'undefined') {
    return {
      width: 1280,
      height: 800,
    };
  }

  const width = window.innerWidth || document.documentElement.clientWidth || 1280;
  const height = window.innerHeight || document.documentElement.clientHeight || 800;

  return { width, height };
}

export function computeAdaptiveLayout(
  width: number,
  height: number,
  hasSidebarShell = true,
): AdaptiveLayoutState {
  const isLandscape = width > height;
  const isWideLayout = width >= 768;
  const showSidebar = isWideLayout;
  const showBottomNav = !isWideLayout;

  let deviceMode: AdaptiveDeviceMode = 'mobile';
  if (width >= 1024) {
    deviceMode = 'desktop';
  } else if (width >= 768 && isLandscape) {
    deviceMode = 'tablet_landscape';
  } else if (width >= 768) {
    deviceMode = 'tablet_portrait';
  }

  const sidebarWidth =
    width >= 1024 ? DESKTOP_SIDEBAR_WIDTH_PX : TABLET_SIDEBAR_WIDTH_PX;
  const contentWidth = Math.max(
    280,
    width - (hasSidebarShell && isWideLayout ? sidebarWidth : 0),
  );

  return {
    width,
    height,
    isLandscape,
    isFinePointer: false,
    deviceMode,
    isWideLayout,
    showSidebar,
    showBottomNav,
    contentWidth,
    kpiGridClass: 'st-kpi-grid',
    threeCardGridClass: 'st-kpi-grid',
    shortcutGridClass: 'st-shortcut-grid',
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
        if (prev.width === next.width && prev.height === next.height) {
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
    };
  }, []);

  return computeAdaptiveLayout(snapshot.width, snapshot.height, hasSidebarShell);
}
