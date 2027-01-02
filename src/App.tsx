/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Component, Suspense, useCallback, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { extractUserLinkedSantriIds, getUserRoles, type SantriRecord, type UserAccount, type UserRole } from './shared/types';
import {
  ApiError,
  apiRequest,
  clearPersistedSession,
  getAuthToken,
  getPersistedSession,
  logoutSession,
  savePersistedSession,
  syncAllCollections,
  updatePersistedSessionPortal,
} from './lib/api';
import {
  PORTAL_REALTIME_COOLDOWN_MS,
  PortalSuspenseFallback,
  PortalSwrCacheProvider,
  clearPortalSwrCache,
  readPortalLocalCache,
  writePortalLocalCache,
} from './lib/portalSwrCache';
import { isChunkLoadError, lazyWithRetry } from './lib/lazyWithRetry';
import {
  BackNavigationProvider,
  useBackNavigationActions,
  useBackRealmHandler,
} from './lib/backNavigation';
import {
  initAndRegisterPushNotifications,
  removeDeviceFcmTokenOnLogout,
} from './utils/pushNotifications';
import { getRoleDisplayLabel } from './lib/format';
import { PortalLogin } from './components/auth/PortalLogin';
import { WelcomeScreen } from './components/auth/WelcomeScreen';
import { PortalAlarmMonitor } from './components/shared/PortalAlarmMonitor';
import { PortalEntranceTransition } from './components/shared/PortalEntranceTransition';
import {
  APP_BUILD_VERSION,
  needsReleaseSync,
  performInitialReleaseSyncFromD1,
} from './lib/releaseSync';

const DewanPengasuhPortal = lazyWithRetry(
  () => import('./portals/DewanPengasuhPortal').then((m) => ({ default: m.DewanPengasuhPortal })),
  'dewan-pengasuh'
);
const WaliSantriPortal = lazyWithRetry(
  () => import('./portals/WaliSantriPortal').then((m) => ({ default: m.WaliSantriPortal })),
  'wali-santri'
);
const SantriPortal = lazyWithRetry(
  () => import('./portals/SantriPortal').then((m) => ({ default: m.SantriPortal })),
  'santri'
);
const PengurusPortal = lazyWithRetry(
  () => import('./portals/PengurusPortal').then((m) => ({ default: m.PengurusPortal })),
  'pengurus'
);
const AsatidzPortal = lazyWithRetry(
  () => import('./portals/AsatidzPortal').then((m) => ({ default: m.AsatidzPortal })),
  'asatidz'
);
const SuperadminPortal = lazyWithRetry(
  () => import('./portals/SuperadminPortal').then((m) => ({ default: m.SuperadminPortal })),
  'superadmin'
);

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  onResetSession?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

const ERROR_BOUNDARY_RELOAD_KEY = 'alhikam_boundary_reload_at';
const ERROR_BOUNDARY_RELOAD_COOLDOWN_MS = 15_000;

function isReactHookMismatchError(errorMessage: string): boolean {
  return /invalid hook call|reading '(?:useState|useEffect|useContext|useRef|useMemo|useCallback|useReducer|useLayoutEffect)'/i.test(
    errorMessage
  );
}

class AppErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage:
        error instanceof Error && error.message
          ? error.message
          : 'Terjadi gangguan tampilan sementara.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Portal render error caught by AppErrorBoundary:', error, info);
    const message = error instanceof Error && error.message ? error.message : '';
    if (
      typeof window !== 'undefined' &&
      (isChunkLoadError(message) || isReactHookMismatchError(message))
    ) {
      let lastReloadAt = 0;
      try {
        lastReloadAt = Number(window.sessionStorage.getItem(ERROR_BOUNDARY_RELOAD_KEY) || '0');
      } catch {
        lastReloadAt = 0;
      }
      if (!lastReloadAt || Date.now() - lastReloadAt > ERROR_BOUNDARY_RELOAD_COOLDOWN_MS) {
        try {
          window.sessionStorage.setItem(ERROR_BOUNDARY_RELOAD_KEY, String(Date.now()));
        } catch {
          // Abaikan jika sessionStorage tidak tersedia
        }
        window.location.reload();
      }
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const needsReload =
      isChunkLoadError(this.state.errorMessage) ||
      isReactHookMismatchError(this.state.errorMessage);

    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center p-4 bg-[#E7EFEA] dark:bg-[#071410] text-[#14241E] dark:text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-xl space-y-4 text-center">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-[#0B3D2E] text-[#D4AF37] flex items-center justify-center font-display text-lg font-bold">
            !
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#0B3D2E] dark:text-emerald-100">
              Halaman Memerlukan Pemulihan
            </h2>
            <p className="text-xs text-[#4C635A] dark:text-slate-300 leading-relaxed">
              Terjadi kendala saat merender komponen. Tekan tombol di bawah untuk memulihkan tampilan secara aman.
            </p>
            {this.state.errorMessage && (
              <p className="text-[11px] font-mono text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 rounded-lg px-2.5 py-1.5 break-words">
                {this.state.errorMessage}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                if (needsReload && typeof window !== 'undefined') {
                  window.location.reload();
                  return;
                }
                this.setState({ hasError: false, errorMessage: '' });
              }}
              className="px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer hover:brightness-110"
            >
              {needsReload ? 'Muat Ulang Halaman' : 'Coba Render Ulang'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (this.props.onResetSession) {
                  this.setState({ hasError: false, errorMessage: '' });
                  this.props.onResetSession();
                } else {
                  clearPersistedSession();
                  this.setState({ hasError: false, errorMessage: '' });
                  if (typeof window !== 'undefined') {
                    window.location.href = '/';
                  }
                }
              }}
              className="px-4 py-2 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#0B3D2E] dark:text-emerald-200 text-xs font-semibold cursor-pointer"
            >
              {this.props.onResetSession ? 'Kembali ke Halaman Masuk' : 'Reset Sesi & Muat Ulang'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

const ROLE_SLUGS: Record<UserRole, string> = {
  superadmin: 'superadmin',
  dewan_pengasuh: 'dewan-pengasuh',
  pengurus: 'pengurus',
  asatidz: 'asatidz',
  santri: 'santri',
  wali_santri: 'wali-santri',
};

const REALM_TABS: { role: UserRole; label: string }[] = [
  { role: 'superadmin', label: 'Pusat Superadmin' },
  { role: 'dewan_pengasuh', label: 'Dewan Pengasuh' },
  { role: 'pengurus', label: 'Pengurus' },
  { role: 'asatidz', label: 'Asatidz' },
  { role: 'santri', label: 'Santri' },
  { role: 'wali_santri', label: 'Wali Santri' },
];

function isUnauthorizedUrlForRoles(allowedRoles: UserRole[]): boolean {
  if (allowedRoles.includes('superadmin')) {
    return false;
  }
  const currentPath = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const queryRole = params.get('role') || params.get('portal') || params.get('akses');

  if (queryRole) {
    const qLower = queryRole.toLowerCase();
    const matchesAnyQuery = allowedRoles.some(
      (r) => qLower === r || qLower === ROLE_SLUGS[r]
    );
    if (!matchesAnyQuery) {
      return true;
    }
  }

  if (currentPath !== '/') {
    const matchesAnyPath = allowedRoles.some((r) => {
      const slug = ROLE_SLUGS[r];
      if (!slug) return false;
      const expectedPath = `/portal/${slug}`;
      return currentPath === expectedPath || currentPath.startsWith(`${expectedPath}/`);
    });
    if (!matchesAnyPath) {
      return true;
    }
  }

  return false;
}

function enforceCanonicalPortalUrl(
  targetRole: UserRole,
  allowedRoles: UserRole[] = [targetRole]
): boolean {
  const safeSlug = ROLE_SLUGS[targetRole] ?? 'santri';
  const expectedPath = `/portal/${safeSlug}`;
  const blocked = isUnauthorizedUrlForRoles(allowedRoles);
  if (window.location.pathname !== expectedPath || window.location.search) {
    window.history.replaceState(window.history.state, '', expectedPath);
  }
  return blocked;
}

function sanitizeUserAccount(raw: UserAccount | null | undefined): UserAccount | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || typeof raw.role !== 'string') {
    return null;
  }
  return {
    ...raw,
    username: typeof raw.username === 'string' ? raw.username : '',
    nama: typeof raw.nama === 'string' && raw.nama.trim() ? raw.nama : 'Pengguna Portal',
    jabatan: typeof raw.jabatan === 'string' ? raw.jabatan : '',
    unit: typeof raw.unit === 'string' ? raw.unit : '',
    kodeIdentitas: typeof raw.kodeIdentitas === 'string' ? raw.kodeIdentitas : '',
    roles: Array.isArray(raw.roles) ? raw.roles : undefined,
    anakIds: Array.isArray(raw.anakIds) ? raw.anakIds : undefined,
    santriIds: Array.isArray(raw.santriIds) ? raw.santriIds : undefined,
    linkedSantriIds: Array.isArray(raw.linkedSantriIds) ? raw.linkedSantriIds : undefined,
    kitabDiampuIds: Array.isArray(raw.kitabDiampuIds) ? raw.kitabDiampuIds : undefined,
  };
}

function AppContent() {
  const backActions = useBackNavigationActions();
  const isNativeApp =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
    );
  const [isStandalonePwa, setIsStandalonePwa] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches) ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
  });
  const [initialPersistedSession] = useState(() => {
    const session = getPersistedSession();
    const safeUser = sanitizeUserAccount(session?.user);
    return session && safeUser ? { ...session, user: safeUser } : null;
  });
  const [hasEnteredPortal, setHasEnteredPortal] = useState<boolean>(
    () => isNativeApp || isStandalonePwa || Boolean(initialPersistedSession)
  );
  const [user, setUser] = useState<UserAccount | null>(
    () => initialPersistedSession?.user ?? null
  );
  const [accessWarning, setAccessWarning] = useState<string | null>(null);
  const [releaseSyncState, setReleaseSyncState] = useState<'ready' | 'syncing' | 'error'>(() =>
    needsReleaseSync() ? 'syncing' : 'ready'
  );
  const [releaseSyncError, setReleaseSyncError] = useState<string | null>(null);
  const releaseSyncStartedRef = useRef(false);
  const [showEntrance, setShowEntrance] = useState(true);
  const handleEntranceComplete = useCallback(() => {
    setShowEntrance(false);
  }, []);

  const [activeRealm, setActiveRealm] = useState<UserRole>(() => {
    if (initialPersistedSession) {
      const allowed = getUserRoles(initialPersistedSession.user);
      if (
        initialPersistedSession.user.role === 'superadmin' ||
        allowed.includes(initialPersistedSession.portal)
      ) {
        return initialPersistedSession.portal;
      }
      return allowed[0] ?? initialPersistedSession.user.role;
    }
    return 'superadmin';
  });
  const [santriList, setSantriList] = useState<SantriRecord[]>(() => {
    const cached = readPortalLocalCache<SantriRecord[]>('superadmin_toolbar:santri');
    return Array.isArray(cached?.data) ? cached.data : [];
  });
  const [selectedSantriId, setSelectedSantriId] = useState<string>(() => {
    const cached = readPortalLocalCache<SantriRecord[]>('superadmin_toolbar:santri');
    return Array.isArray(cached?.data) && cached.data[0]?.id ? cached.data[0].id : '';
  });
  const selectedSantriIdRef = useRef(selectedSantriId);
  selectedSantriIdRef.current = selectedSantriId;
  const isLoadingSuperadminSantriRef = useRef(false);
  const lastSuperadminSantriAtRef = useRef(0);

  const loadSantriForSuperadmin = useCallback(async (force = false) => {
    if (isLoadingSuperadminSantriRef.current) return;
    if (
      !force &&
      lastSuperadminSantriAtRef.current > 0 &&
      Date.now() - lastSuperadminSantriAtRef.current < PORTAL_REALTIME_COOLDOWN_MS
    ) {
      return;
    }
    isLoadingSuperadminSantriRef.current = true;
    try {
      const res = await apiRequest<{ data: SantriRecord[] }>('/api/santri');
      const nextList = Array.isArray(res?.data) ? res.data : [];
      setSantriList(nextList);
      writePortalLocalCache('superadmin_toolbar:santri', nextList);
      if (nextList.length > 0 && !nextList.some((s) => s.id === selectedSantriIdRef.current)) {
        setSelectedSantriId(nextList[0].id);
      }
    } catch {
      // abaikan jika data santri masih kosong atau koneksi D1 sementara lambat
    } finally {
      isLoadingSuperadminSantriRef.current = false;
      lastSuperadminSantriAtRef.current = Date.now();
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const syncStandaloneMode = () => {
      const standalone =
        mediaQuery.matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true;
      if (standalone) {
        setIsStandalonePwa(true);
        setHasEnteredPortal(true);
      }
    };
    syncStandaloneMode();
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', syncStandaloneMode);
    }
    window.addEventListener('appinstalled', syncStandaloneMode);
    return () => {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', syncStandaloneMode);
      }
      window.removeEventListener('appinstalled', syncStandaloneMode);
    };
  }, []);

  const runReleaseSync = useCallback(async () => {
    setReleaseSyncState('syncing');
    setReleaseSyncError(null);
    const result = await performInitialReleaseSyncFromD1();
    if (!result.ok) {
      setReleaseSyncError(
        result.error || 'Gagal menyinkronkan data operasional terbaru dari Cloudflare D1.'
      );
      setReleaseSyncState('error');
      return;
    }
    setReleaseSyncState('ready');
    if (user?.role === 'superadmin') {
      void loadSantriForSuperadmin(true);
    }
  }, [user?.role, loadSantriForSuperadmin]);

  useEffect(() => {
    if (releaseSyncState !== 'syncing' || releaseSyncStartedRef.current) return;
    releaseSyncStartedRef.current = true;
    void runReleaseSync();
  }, [releaseSyncState, runReleaseSync]);

  useEffect(() => {
    if (releaseSyncState !== 'ready') return;
    void syncAllCollections(false);
  }, [releaseSyncState]);

  useEffect(() => {
    if (!user) {
      if (window.location.pathname !== '/' || window.location.search) {
        const hadPortalAttempt =
          window.location.pathname.includes('/portal/') ||
          new URLSearchParams(window.location.search).has('role') ||
          new URLSearchParams(window.location.search).has('portal');
        window.history.replaceState(window.history.state, '', '/');
        if (hadPortalAttempt) {
          setAccessWarning(
            'Akses langsung melalui URL portal ditolak. Silakan login menggunakan akun resmi Anda.'
          );
        }
      }
      return;
    }

    const syncAndVerify = () => {
      const allowedRoles = getUserRoles(user);
      const targetRole =
        user.role === 'superadmin'
          ? activeRealm
          : allowedRoles.includes(activeRealm)
          ? activeRealm
          : allowedRoles[0];
      const blocked = enforceCanonicalPortalUrl(targetRole, allowedRoles);
      if (blocked && user.role !== 'superadmin') {
        const allowedLabels = allowedRoles.map((r) => getRoleDisplayLabel(r)).join(' / ');
        setAccessWarning(
          `Akses ke portal lain ditolak. Akun Anda hanya berwenang membuka Portal ${allowedLabels}.`
        );
      }
    };

    syncAndVerify();
    window.addEventListener('popstate', syncAndVerify);
    return () => window.removeEventListener('popstate', syncAndVerify);
  }, [user, activeRealm]);

  useEffect(() => {
    if (releaseSyncState !== 'ready') return;
    if (user?.role === 'superadmin') {
      void loadSantriForSuperadmin(false);
    }
  }, [releaseSyncState, user?.id, user?.role, loadSantriForSuperadmin]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const verifySession = async () => {
      if (!getAuthToken()) {
        if (active) {
          clearPersistedSession();
          setUser(null);
          setAccessWarning(
            'Sesi Anda telah berakhir atau belum terautentikasi. Silakan login kembali.'
          );
        }
        return;
      }
      try {
        const res = await apiRequest<{ user: UserAccount }>('/api/auth/me');
        const currentRolesKey = getUserRoles(user).join(',');
        const nextRolesKey = getUserRoles(res.user).join(',');
        const currentKitabKey = (user.kitabDiampuIds ?? []).join(',');
        const nextKitabKey = (res.user.kitabDiampuIds ?? []).join(',');
        const currentLinkedKey = [
          ...(user.anakIds ?? []),
          ...(user.santriIds ?? []),
          ...(user.linkedSantriIds ?? []),
        ].join(',');
        const nextLinkedKey = [
          ...(res.user.anakIds ?? []),
          ...(res.user.santriIds ?? []),
          ...(res.user.linkedSantriIds ?? []),
        ].join(',');
        if (
          active &&
          (res.user.role !== user.role ||
            nextRolesKey !== currentRolesKey ||
            (res.user.fotoUrl ?? '') !== (user.fotoUrl ?? '') ||
            nextKitabKey !== currentKitabKey ||
            nextLinkedKey !== currentLinkedKey)
        ) {
          setUser(res.user);
          updatePersistedSessionPortal(activeRealm, res.user);
        }
      } catch (err) {
        if (active && err instanceof ApiError && err.status === 401) {
          try {
            await logoutSession();
          } catch {
            // Abaikan kegagalan revoke sesi yang sudah kedaluwarsa
          }
          clearPersistedSession();
          setUser(null);
          setAccessWarning(
            'Sesi Anda telah berakhir atau dicabut oleh administrator. Silakan login kembali.'
          );
        }
      }
    };
    const timer = window.setInterval(() => {
      void verifySession();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [user, activeRealm]);

  const handleAuthenticated = (authenticatedUser: UserAccount) => {
    const safeUser = sanitizeUserAccount(authenticatedUser) ?? authenticatedUser;
    clearPortalSwrCache();
    setAccessWarning(null);
    const initialRoles = getUserRoles(safeUser);
    const primaryRole = initialRoles[0];
    setActiveRealm(primaryRole);
    const activeToken = getAuthToken();
    if (activeToken) {
      savePersistedSession({
        token: activeToken,
        user: safeUser,
        role: safeUser.role,
        portal: primaryRole,
        loginAt: new Date().toISOString(),
      });
    }
    enforceCanonicalPortalUrl(primaryRole, initialRoles);
    setUser(safeUser);
    void initAndRegisterPushNotifications({
      userId: safeUser.id,
      nama: safeUser.nama,
      role: safeUser.authenticatedRole ?? safeUser.role,
      roles: initialRoles,
      linkedSantriIds: extractUserLinkedSantriIds(safeUser),
      manualUserAction: false,
    }).catch((err) => {
      console.warn('[FCM] Auto-sinkronisasi token pasca-login gagal:', err);
    });
  };

  const handleLogout = async () => {
    clearPortalSwrCache();
    try {
      await removeDeviceFcmTokenOnLogout();
    } catch {
      // Tetap lanjutkan proses keluar
    }
    clearPersistedSession();
    try {
      await logoutSession();
    } catch {
      // Tetap lanjutkan keluar di sisi klien
    }
    setUser(null);
    setActiveRealm('superadmin');
    setAccessWarning(null);
    window.history.replaceState(window.history.state, '', '/');
    backActions?.notifyForwardNavigation();
  };

  useBackRealmHandler(
    Boolean(user && user.role === 'superadmin' && activeRealm !== 'superadmin'),
    () => {
      setActiveRealm('superadmin');
      updatePersistedSessionPortal('superadmin');
    },
    'superadmin-realm'
  );

  if (releaseSyncState === 'syncing') {
    return (
      <div
        className="min-h-[100dvh] w-full flex items-center justify-center p-4 bg-[#E7EFEA] dark:bg-[#071410] text-[#14241E] dark:text-slate-100"
        role="status"
        aria-live="polite"
      >
        <div className="w-full max-w-md rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-xl text-center space-y-4">
          <div className="mx-auto w-11 h-11 rounded-full border-[3px] border-[#0B3D2E]/20 dark:border-emerald-200/20 border-t-[#0B3D2E] dark:border-t-[#D4AF37] animate-spin" />
          <div className="space-y-1.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#0B3D2E] dark:text-emerald-100">
              Menyelaraskan Data Rilis Terbaru
            </h2>
            <p className="text-xs text-[#4C635A] dark:text-slate-300 leading-relaxed">
              Mengambil data operasional terbaru dari Cloudflare D1 untuk pertama kali pada versi{' '}
              <span className="font-mono font-semibold text-[#0B3D2E] dark:text-[#E8C55A]">
                {APP_BUILD_VERSION}
              </span>
              . Sesi login Anda tetap aman.
            </p>
          </div>
          <div className="space-y-2 pt-1" aria-hidden="true">
            <div className="h-3 rounded-full bg-[#E5EEE9] dark:bg-[#143027] animate-pulse w-4/5 mx-auto" />
            <div className="h-3 rounded-full bg-[#E5EEE9] dark:bg-[#143027] animate-pulse w-3/5 mx-auto" />
          </div>
        </div>
      </div>
    );
  }

  if (releaseSyncState === 'error') {
    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center p-4 bg-[#E7EFEA] dark:bg-[#071410] text-[#14241E] dark:text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-xl text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 flex items-center justify-center font-display text-lg font-bold">
            !
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#0B3D2E] dark:text-emerald-100">
              Sinkronisasi Awal D1 Belum Berhasil
            </h2>
            <p className="text-xs text-[#4C635A] dark:text-slate-300 leading-relaxed">
              Demi mencegah angka lama tampil setelah pembaruan aplikasi, Portal menunggu data terbaru dari Cloudflare D1.
            </p>
            {releaseSyncError && (
              <p className="text-[11px] font-mono text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 rounded-lg px-2.5 py-1.5 break-words">
                {releaseSyncError}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                releaseSyncStartedRef.current = true;
                void runReleaseSync();
              }}
              className="px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer hover:brightness-110"
            >
              Coba Lagi
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {showEntrance && <PortalEntranceTransition onComplete={handleEntranceComplete} />}
        {!isNativeApp && !isStandalonePwa && !hasEnteredPortal && !accessWarning ? (
          <WelcomeScreen onEnterPortal={() => setHasEnteredPortal(true)} />
        ) : (
          <PortalLogin
            onAuthenticated={handleAuthenticated}
            externalNotice={accessWarning}
            onClearNotice={() => setAccessWarning(null)}
            onBackToWelcome={
              !isNativeApp && !isStandalonePwa
                ? () => {
                    setAccessWarning(null);
                    setHasEnteredPortal(false);
                  }
                : undefined
            }
          />
        )}
      </>
    );
  }

  const isSuperadmin = user.role === 'superadmin';
  const userRoles = getUserRoles(user);
  const hasMultiStaffRoles = !isSuperadmin && userRoles.length > 1;
  const effectiveRole: UserRole = isSuperadmin
    ? activeRealm
    : userRoles.includes(activeRealm)
    ? activeRealm
    : userRoles[0];

  const handleSwitchStaffRealm = (nextRole: UserRole) => {
    if (!userRoles.includes(nextRole)) return;
    setAccessWarning(null);
    enforceCanonicalPortalUrl(nextRole, userRoles);
    setActiveRealm(nextRole);
    updatePersistedSessionPortal(nextRole);
  };

  const handleSelectSuperadminRealm = (nextRole: UserRole) => {
    setActiveRealm(nextRole);
    updatePersistedSessionPortal(nextRole);
  };

  const previewSantri =
    santriList.find((s) => s.id === selectedSantriId) || santriList[0];

  const effectiveUser: UserAccount =
    isSuperadmin && effectiveRole !== 'superadmin'
      ? {
          ...user,
          role: effectiveRole,
          authenticatedRole: user.role,
          santriId: previewSantri?.id ?? (selectedSantriId || undefined),
          anakIds: previewSantri?.id
            ? [previewSantri.id]
            : selectedSantriId
            ? [selectedSantriId]
            : [],
          hubunganWali: 'Wali',
          ...((effectiveRole === 'santri' || effectiveRole === 'wali_santri') &&
          previewSantri
            ? {
                nama: previewSantri.nama,
                nis: previewSantri.nis,
                ...(effectiveRole === 'santri'
                  ? { kodeIdentitas: previewSantri.nis }
                  : {}),
              }
            : {}),
        }
      : hasMultiStaffRoles && effectiveRole !== user.role
      ? {
          ...user,
          role: effectiveRole,
          authenticatedRole: user.role,
        }
      : {
          ...user,
          authenticatedRole: user.role,
        };

  const handleUserUpdated = (updated: UserAccount) => {
    setUser((prev) => {
      const nextUser = prev
        ? {
            ...prev,
            fotoUrl: updated.fotoUrl ?? '',
            kitabDiampuIds: updated.kitabDiampuIds ?? prev.kitabDiampuIds,
          }
        : updated;
      updatePersistedSessionPortal(activeRealm, nextUser);
      return nextUser;
    });
  };

  const portalProps = {
    user: effectiveUser,
    onLogout: handleLogout,
    onUserUpdated: handleUserUpdated,
    accessWarning,
    onDismissWarning: () => setAccessWarning(null),
  };

  const safeSantriList = Array.isArray(santriList) ? santriList : [];

  const renderActivePortal = () => {
    switch (effectiveRole) {
      case 'superadmin':
        return (
          <SuperadminPortal
            user={user}
            santriList={safeSantriList}
            selectedSantriId={selectedSantriId}
            onSelectSantriId={setSelectedSantriId}
            onEnterRealm={(realm) => handleSelectSuperadminRealm(realm)}
            onLogout={handleLogout}
            onRefreshSantri={() => loadSantriForSuperadmin(true)}
          />
        );
      case 'dewan_pengasuh':
        return <DewanPengasuhPortal {...portalProps} />;
      case 'wali_santri':
        return <WaliSantriPortal key={selectedSantriId || 'wali-default'} {...portalProps} />;
      case 'santri':
        return (
          <SantriPortal
            key={effectiveUser.santriId || selectedSantriId || 'santri-default'}
            {...portalProps}
          />
        );
      case 'pengurus':
        return <PengurusPortal {...portalProps} />;
      case 'asatidz':
        return <AsatidzPortal {...portalProps} />;
      default:
        return (
          <PortalLogin
            onAuthenticated={handleAuthenticated}
            externalNotice="Peran portal tidak dikenali. Silakan masuk kembali."
            onClearNotice={() => setAccessWarning(null)}
          />
        );
    }
  };

  return (
    <>
      {showEntrance && <PortalEntranceTransition onComplete={handleEntranceComplete} />}
      <PortalSwrCacheProvider>
        <PortalAlarmMonitor activeRole={effectiveRole} />
        <div className="h-dvh overflow-hidden flex flex-col bg-[#E7EFEA] light-sage-canvas dark:bg-[#071410] dark:text-slate-100 transition-colors duration-200">
        {isSuperadmin && (
          <div className="shrink-0 z-50 bg-[#082B20] dark:bg-[#051B14] text-white border-b border-[#D4AF37]/40 px-3 py-2 shadow-md">
            <div className="max-w-7xl mx-auto w-full min-w-0 flex flex-wrap items-center justify-between gap-2">
              <div className="w-full md:w-auto min-w-0 flex items-center gap-2 py-0.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#D4AF37] whitespace-nowrap shrink-0">
                  Mode Superadmin:
                </span>
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden whitespace-nowrap min-w-0 flex-1 md:flex-initial">
                  {REALM_TABS.map((tab) => {
                    const active = effectiveRole === tab.role;
                    return (
                      <button
                        key={tab.role}
                        type="button"
                        onClick={() => handleSelectSuperadminRealm(tab.role)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                          active
                            ? 'bg-[#D4AF37] text-[#0B3D2E]'
                            : 'bg-white/10 text-emerald-50 hover:bg-white/20'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(effectiveRole === 'santri' || effectiveRole === 'wali_santri') &&
                santriList.length > 0 && (
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="text-emerald-200">Tinjau Santri:</span>
                    <select
                      value={selectedSantriId}
                      onChange={(e) => setSelectedSantriId(e.target.value)}
                      className="bg-[#0B3D2E] border border-[#D4AF37]/50 rounded-lg px-2 py-1 text-xs text-white"
                    >
                      {santriList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.nama} ({s.nis})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
            </div>
          </div>
        )}
        {hasMultiStaffRoles && (
          <div className="shrink-0 z-50 bg-[#082B20] dark:bg-[#051B14] text-white border-b border-[#D4AF37]/40 px-3 py-2 shadow-md">
            <div className="max-w-7xl mx-auto w-full min-w-0 flex flex-wrap items-center justify-between gap-2">
              <div className="w-full md:w-auto min-w-0 flex items-center gap-2 py-0.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#D4AF37] whitespace-nowrap shrink-0">
                  Ranah Portal:
                </span>
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden whitespace-nowrap min-w-0 flex-1 md:flex-initial">
                  {REALM_TABS.filter((tab) => userRoles.includes(tab.role)).map((tab) => {
                    const active = effectiveRole === tab.role;
                    return (
                      <button
                        key={tab.role}
                        type="button"
                        onClick={() => handleSwitchStaffRealm(tab.role)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                          active
                            ? 'bg-[#D4AF37] text-[#0B3D2E]'
                            : 'bg-white/10 text-emerald-50 hover:bg-white/20'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
        <div
          className={
            effectiveRole === 'superadmin'
              ? 'flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y'
              : 'flex-1 min-h-0 flex flex-col overflow-hidden'
          }
        >
          <AppErrorBoundary
            resetKey={`${user.id}:${effectiveRole}:${selectedSantriId}`}
            onResetSession={() => {
              void handleLogout();
            }}
          >
            <Suspense fallback={<PortalSuspenseFallback label="Memuat portal..." />}>
              {renderActivePortal()}
            </Suspense>
          </AppErrorBoundary>
        </div>
      </div>
      </PortalSwrCacheProvider>
    </>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <BackNavigationProvider>
        <AppContent />
      </BackNavigationProvider>
    </AppErrorBoundary>
  );
}