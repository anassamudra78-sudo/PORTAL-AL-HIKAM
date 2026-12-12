/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useEffect, useState } from 'react';
import { getUserRoles, type SantriRecord, type UserAccount, type UserRole } from './shared/types';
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
  PortalSuspenseFallback,
  PortalSwrCacheProvider,
  clearPortalSwrCache,
} from './lib/portalSwrCache';
import {
  BackNavigationProvider,
  useBackNavigationActions,
  useBackRealmHandler,
} from './lib/backNavigation';
import { removeDeviceFcmTokenOnLogout } from './utils/pushNotifications';
import { getRoleDisplayLabel } from './lib/format';
import { PortalLogin } from './components/auth/PortalLogin';
import { WelcomeScreen } from './components/auth/WelcomeScreen';
import { PortalAlarmMonitor } from './components/shared/PortalAlarmMonitor';

const DewanPengasuhPortal = lazy(() =>
  import('./portals/DewanPengasuhPortal').then((m) => ({ default: m.DewanPengasuhPortal }))
);
const WaliSantriPortal = lazy(() =>
  import('./portals/WaliSantriPortal').then((m) => ({ default: m.WaliSantriPortal }))
);
const SantriPortal = lazy(() =>
  import('./portals/SantriPortal').then((m) => ({ default: m.SantriPortal }))
);
const PengurusPortal = lazy(() =>
  import('./portals/PengurusPortal').then((m) => ({ default: m.PengurusPortal }))
);
const AsatidzPortal = lazy(() =>
  import('./portals/AsatidzPortal').then((m) => ({ default: m.AsatidzPortal }))
);
const SuperadminPortal = lazy(() =>
  import('./portals/SuperadminPortal').then((m) => ({ default: m.SuperadminPortal }))
);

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
      const expectedPath = `/portal/${ROLE_SLUGS[r]}`;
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
  const expectedPath = `/portal/${ROLE_SLUGS[targetRole]}`;
  const blocked = isUnauthorizedUrlForRoles(allowedRoles);
  if (window.location.pathname !== expectedPath || window.location.search) {
    window.history.replaceState(window.history.state, '', expectedPath);
  }
  return blocked;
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
  const [initialPersistedSession] = useState(() => getPersistedSession());
  const [hasEnteredPortal, setHasEnteredPortal] = useState<boolean>(
    () => isNativeApp || isStandalonePwa || Boolean(initialPersistedSession)
  );
  const [user, setUser] = useState<UserAccount | null>(
    () => initialPersistedSession?.user ?? null
  );
  const [accessWarning, setAccessWarning] = useState<string | null>(null);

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
  const [santriList, setSantriList] = useState<SantriRecord[]>([]);
  const [selectedSantriId, setSelectedSantriId] = useState<string>('');

  const loadSantriForSuperadmin = async () => {
    try {
      const res = await apiRequest<{ data: SantriRecord[] }>('/api/santri');
      setSantriList(res.data);
      if (res.data.length > 0 && !res.data.some((s) => s.id === selectedSantriId)) {
        setSelectedSantriId(res.data[0].id);
      }
    } catch {
      // abaikan jika data santri masih kosong
    }
  };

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

  useEffect(() => {
    void syncAllCollections(false);
  }, []);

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
    if (user?.role === 'superadmin') {
      void loadSantriForSuperadmin();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, activeRealm]);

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
        if (
          active &&
          (res.user.role !== user.role ||
            nextRolesKey !== currentRolesKey ||
            (res.user.fotoUrl ?? '') !== (user.fotoUrl ?? '') ||
            nextKitabKey !== currentKitabKey)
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
    clearPortalSwrCache();
    setAccessWarning(null);
    const initialRoles = getUserRoles(authenticatedUser);
    const primaryRole = initialRoles[0];
    setActiveRealm(primaryRole);
    const activeToken = getAuthToken();
    if (activeToken) {
      savePersistedSession({
        token: activeToken,
        user: authenticatedUser,
        role: authenticatedUser.role,
        portal: primaryRole,
        loginAt: new Date().toISOString(),
      });
    }
    enforceCanonicalPortalUrl(primaryRole, initialRoles);
    setUser(authenticatedUser);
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

  if (!user) {
    if (!isNativeApp && !isStandalonePwa && !hasEnteredPortal && !accessWarning) {
      return <WelcomeScreen onEnterPortal={() => setHasEnteredPortal(true)} />;
    }
    return (
      <PortalLogin
        onAuthenticated={handleAuthenticated}
        externalNotice={accessWarning}
        onClearNotice={() => setAccessWarning(null)}
      />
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

  const renderActivePortal = () => {
    switch (effectiveRole) {
      case 'superadmin':
        return (
          <SuperadminPortal
            user={user}
            santriList={santriList}
            selectedSantriId={selectedSantriId}
            onSelectSantriId={setSelectedSantriId}
            onEnterRealm={(realm) => handleSelectSuperadminRealm(realm)}
            onLogout={handleLogout}
            onRefreshSantri={loadSantriForSuperadmin}
          />
        );
      case 'dewan_pengasuh':
        return <DewanPengasuhPortal {...portalProps} />;
      case 'wali_santri':
        return <WaliSantriPortal key={selectedSantriId} {...portalProps} />;
      case 'santri':
        return (
          <SantriPortal
            key={effectiveUser.santriId || selectedSantriId}
            {...portalProps}
          />
        );
      case 'pengurus':
        return <PengurusPortal {...portalProps} />;
      case 'asatidz':
        return <AsatidzPortal {...portalProps} />;
    }
  };

  return (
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
        <Suspense fallback={<PortalSuspenseFallback label="Memuat portal..." />}>
          {renderActivePortal()}
        </Suspense>
      </div>
    </div>
    </PortalSwrCacheProvider>
  );
}

export default function App() {
  return (
    <BackNavigationProvider>
      <AppContent />
    </BackNavigationProvider>
  );
}