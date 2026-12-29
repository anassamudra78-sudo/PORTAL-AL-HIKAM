import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  LogOut,
  Menu,
  MonitorSmartphone,
  Moon,
  Sun,
  User,
  X,
} from 'lucide-react';
import { extractUserLinkedSantriIds, getUserRoles, type UserAccount } from '../../shared/types';
import { getRoleDisplayLabel } from '../../lib/format';
import { useTheme } from '../../lib/theme';
import { AlHikamEmblem } from '../ornaments/IslamicPattern';
import { resetBodyScrollLock, useBodyScrollLock } from '../ui/Primitives';
import { useAdaptiveLayout } from '../../hooks/useAdaptiveLayout';
import { useBackLayer, useBackSectionSync } from '../../lib/backNavigation';
import { filterPengumumanForUser } from '../../lib/notificationsRead';
import { startPortalRealtimeSubscription } from '../../lib/supabaseRealtime';
import {
  claimDeviceNotificationTag,
  FCM_FOREGROUND_MESSAGE_EVENT,
  FCM_TOKEN_UPDATED_EVENT,
  initAndRegisterPushNotifications,
  isNativeCapacitorRuntime,
  listenForegroundPushMessages,
  showPortalDeviceNotification,
  syncGrantedWebFcmToken,
} from '../../utils/pushNotifications';

function playForegroundNotificationChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(880, now + 0.09);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Abaikan jika browser memblokir autoplay audio sebelum interaksi
  }
}

export interface NavItem {
  id: string;
  label: string;
  shortLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeCount?: number;
}

function getMobileShortLabel(item: NavItem): string {
  if (item.shortLabel) return item.shortLabel;
  const clean = item.label.trim().split(/\s+/)[0] ?? item.label;
  return clean;
}

export function PortalShell({
  user,
  avatarUrl,
  navItems,
  activeSection,
  onSelectSection,
  onLogout,
  accessWarning,
  onDismissWarning,
  children,
}: {
  user: UserAccount;
  avatarUrl?: string | null;
  navItems: NavItem[];
  activeSection: string;
  onSelectSection: (id: string) => void;
  onLogout: () => Promise<void>;
  accessWarning?: string | null;
  onDismissWarning?: () => void;
  children: React.ReactNode;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const [drawerOpenVisual, setDrawerOpenVisual] = useState(false);
  const [slidingSection, setSlidingSection] = useState(true);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [, , { preference: themePreference, cycleTheme }] = useTheme();
  const themeCycleLabel =
    themePreference === 'auto'
      ? 'Tema: Otomatis (Ikuti HP)'
      : themePreference === 'light'
      ? 'Tema: Siang'
      : 'Tema: Malam';
  const { isWideLayout } = useAdaptiveLayout(true);
  const isNativeRuntime = isNativeCapacitorRuntime();
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [activatingPush, setActivatingPush] = useState(false);
  const [pushConnectedNotice, setPushConnectedNotice] = useState<string | null>(null);
  const [foregroundToast, setForegroundToast] = useState<{
    title: string;
    body: string;
  } | null>(null);

  const effectiveAvatarUrl = (avatarUrl ?? user.fotoUrl ?? '').trim();

  useEffect(() => {
    setAvatarFailed(false);
  }, [effectiveAvatarUrl]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifPermission('unsupported');
      return;
    }
    const syncPermission = () => {
      setNotifPermission(Notification.permission);
    };
    syncPermission();
    window.addEventListener(FCM_TOKEN_UPDATED_EVENT, syncPermission);
    document.addEventListener('visibilitychange', syncPermission);
    return () => {
      window.removeEventListener(FCM_TOKEN_UPDATED_EVENT, syncPermission);
      document.removeEventListener('visibilitychange', syncPermission);
    };
  }, []);

  const activePushRole = user.authenticatedRole ?? user.role;
  const serializedPushRoles = getUserRoles(user).join(',');
  const serializedLinkedSantriIds = extractUserLinkedSantriIds(user).join(',');

  useEffect(() => {
    if (typeof window === 'undefined' || !isNativeRuntime) return;
    const handleNativeForeground = (event: Event) => {
      const detail = (event as CustomEvent<{ title?: string; body?: string }>).detail;
      const title = detail?.title || 'Portal Al-Hikam Kemayoran';
      const body =
        detail?.body || 'Ada informasi terbaru dari Pondok Pesantren Al-Hikam.';
      setForegroundToast({ title, body });
      playForegroundNotificationChime();
    };
    window.addEventListener(FCM_FOREGROUND_MESSAGE_EVENT, handleNativeForeground);
    return () => {
      window.removeEventListener(FCM_FOREGROUND_MESSAGE_EVENT, handleNativeForeground);
    };
  }, [isNativeRuntime]);

  useEffect(() => {
    if (isNativeRuntime || notifPermission !== 'granted') return;

    let active = true;
    let unsubscribe: () => void = () => {};
    const userRoles = serializedPushRoles ? serializedPushRoles.split(',') : [];
    const linkedSantriIds = serializedLinkedSantriIds
      ? serializedLinkedSantriIds.split(',')
      : [];

    void syncGrantedWebFcmToken({
      userId: user.id,
      nama: user.nama,
      role: activePushRole,
      roles: userRoles,
      linkedSantriIds,
    });

    void listenForegroundPushMessages((payload) => {
      if (!active) return;
      const title =
        payload.notification?.title ||
        payload.data?.title ||
        'Portal Al-Hikam Kemayoran';
      const body =
        payload.notification?.body ||
        payload.data?.body ||
        'Ada informasi terbaru dari Pondok Pesantren Al-Hikam.';
      const deterministicTag =
        payload.data?.tag ||
        (payload.data?.kodeIzin
          ? `alhikam-izin-${payload.data.kodeIzin}-${payload.data.event || 'update'}`
          : 'alhikam-fcm-foreground');
      if (!claimDeviceNotificationTag(deterministicTag)) {
        return;
      }
      setForegroundToast({ title, body });
      playForegroundNotificationChime();
      // Lewati pemanggilan showPortalDeviceNotification ganda bila pesan sudah menampilkan notification browser
      if (payload.notification) {
        return;
      }
      void showPortalDeviceNotification({
        title,
        body,
        tag: deterministicTag,
        url: payload.data?.url || '/',
        skipDedupeClaim: true,
      });
    }).then((unsub) => {
      if (active) {
        unsubscribe = unsub;
      } else {
        unsub();
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [
    isNativeRuntime,
    notifPermission,
    user.id,
    user.nama,
    activePushRole,
    serializedPushRoles,
    serializedLinkedSantriIds,
  ]);

  useEffect(() => {
    const linkedSantriSet = new Set(extractUserLinkedSantriIds(user));
    const userRoles = getUserRoles(user);
    const activeRole = user.authenticatedRole ?? user.role;
    const isApprover =
      activeRole === 'superadmin' ||
      activeRole === 'dewan_pengasuh' ||
      activeRole === 'pengurus' ||
      userRoles.includes('dewan_pengasuh') ||
      userRoles.includes('pengurus');
    const isSantriOrWali =
      activeRole === 'santri' ||
      activeRole === 'wali_santri' ||
      userRoles.includes('santri') ||
      userRoles.includes('wali_santri');

    const cleanup = startPortalRealtimeSubscription({
      onNewPengumuman: (items) => {
        const relevant = filterPengumumanForUser(items, user).filter(
          (item) => !user.id || item.penulisId !== user.id
        );
        const latest = relevant[0];
        if (!latest) return;
        const title = latest.judul || 'Pengumuman Baru Al-Hikam';
        const body =
          latest.isi?.slice(0, 140) ||
          'Ada pengumuman terbaru dari Pondok Pesantren Al-Hikam Kemayoran.';
        setForegroundToast({ title, body });
        playForegroundNotificationChime();
        void showPortalDeviceNotification({
          title,
          body,
          tag: `alhikam-pengumuman-${latest.id}`,
        });
      },
      onPerizinanUpdates: (items) => {
        for (const izin of items) {
          const belongsToUser =
            linkedSantriSet.has(izin.santriId) || linkedSantriSet.has(izin.nisSantri);

          if (isSantriOrWali && belongsToUser && izin.status !== 'menunggu_persetujuan') {
            const eventSuffix =
              izin.status === 'disetujui'
                ? 'disetujui'
                : izin.status === 'ditolak'
                ? 'ditolak'
                : izin.status === 'sedang_keluar'
                ? 'checkout'
                : izin.status === 'kembali_tepat_waktu' || izin.status === 'kembali_terlambat'
                ? 'checkin'
                : izin.status;
            const izinTag = `alhikam-izin-${izin.kodeIzin || izin.id}-${eventSuffix}`;
            if (!claimDeviceNotificationTag(izinTag)) {
              continue;
            }
            const statusText =
              izin.status === 'disetujui'
                ? 'telah disetujui'
                : izin.status === 'ditolak'
                ? 'ditolak'
                : izin.status === 'sedang_keluar'
                ? 'telah diverifikasi keluar gerbang'
                : izin.status === 'kembali_tepat_waktu'
                ? 'telah kembali tepat waktu'
                : izin.status === 'kembali_terlambat'
                ? 'tercatat kembali terlambat'
                : izin.status;
            const title = `Pembaruan Izin: ${izin.namaSantri}`;
            const body = `${izin.jenisIzin} (${izin.kodeIzin}) ${statusText}.`;
            setForegroundToast({ title, body });
            playForegroundNotificationChime();
            void showPortalDeviceNotification({
              title,
              body,
              tag: izinTag,
              skipDedupeClaim: true,
            });
            break;
          }

          if (isApprover && izin.status === 'menunggu_persetujuan') {
            const izinTag = `alhikam-izin-${izin.kodeIzin || izin.id}-submitted`;
            if (!claimDeviceNotificationTag(izinTag)) {
              continue;
            }
            const title = `Permohonan Izin Baru: ${izin.namaSantri}`;
            const body = `${izin.jenisIzin} (${izin.kodeIzin}) ke ${izin.tujuan} menunggu persetujuan.`;
            setForegroundToast({ title, body });
            playForegroundNotificationChime();
            void showPortalDeviceNotification({
              title,
              body,
              tag: izinTag,
              skipDedupeClaim: true,
            });
            break;
          }
        }
      },
    });

    return cleanup;
  }, [user]);

  useEffect(() => {
    if (!foregroundToast) return;
    const timer = window.setTimeout(() => {
      setForegroundToast(null);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [foregroundToast]);

  useEffect(() => {
    if (!pushConnectedNotice) return;
    const timer = window.setTimeout(() => {
      setPushConnectedNotice(null);
    }, 6500);
    return () => window.clearTimeout(timer);
  }, [pushConnectedNotice]);

  const handleEnableNotifications = async () => {
    if (activatingPush) return;
    setActivatingPush(true);
    try {
      const result = await initAndRegisterPushNotifications({
        userId: user.id,
        nama: user.nama,
        role: user.authenticatedRole ?? user.role,
        roles: getUserRoles(user),
        linkedSantriIds: extractUserLinkedSantriIds(user),
        manualUserAction: true,
      });
      setNotifPermission(result.permission);
      if (result.permission === 'granted' && result.ok) {
        setPushConnectedNotice(
          'Perangkat Anda berhasil terhubung untuk menerima notifikasi penting Pondok Pesantren Al-Hikam.'
        );
      } else if (result.error) {
        setPushConnectedNotice(result.error);
      }
    } finally {
      setActivatingPush(false);
    }
  };

  const activeNav =
    activeSection === 'akun'
      ? { id: 'akun', label: 'Akun Saya', shortLabel: 'Akun' }
      : navItems.find((item) => item.id === activeSection) ?? navItems[0];
  const isHomeSection = activeSection === (navItems[0]?.id ?? activeSection);
  const showPushPromptBanner =
    isHomeSection &&
    !isNativeRuntime &&
    typeof window !== 'undefined' &&
    'Notification' in window &&
    notifPermission === 'default';
  const mobilePrimaryItems = navItems.filter((item) => item.id !== 'akun').slice(0, 4);

  const renderAccountAvatarIcon = (isActive: boolean, placement: 'sidebar' | 'bottom') => {
    if (effectiveAvatarUrl && !avatarFailed) {
      return (
        <img
          src={effectiveAvatarUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setAvatarFailed(true)}
          className={`w-5 h-5 rounded-full object-cover shrink-0 ${
            isActive
              ? 'ring-2 ring-[#D4AF37]'
              : placement === 'sidebar'
              ? 'ring-1 ring-[#9EC3B2]/60'
              : 'ring-1 ring-[#597067]/40 dark:ring-slate-500/60'
          }`}
        />
      );
    }

    return (
      <span
        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
          isActive
            ? placement === 'sidebar'
              ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#D4AF37]'
              : 'border-[#0B3D2E] dark:border-[#E8C55A] bg-[#0B3D2E]/10 dark:bg-[#D4AF37]/20 text-[#0B3D2E] dark:text-[#E8C55A]'
            : placement === 'sidebar'
            ? 'border-[#9EC3B2]/50 bg-[#082C21]/70 text-[#9EC3B2]'
            : 'border-[#597067]/45 dark:border-slate-500/60 bg-slate-100 dark:bg-[#132B23] text-[#597067] dark:text-slate-400'
        }`}
      >
        <User className="w-3 h-3" />
      </span>
    );
  };

  useBodyScrollLock(mobileMenuOpen);
  useBackLayer(!isWideLayout && mobileMenuOpen, () => setMobileMenuOpen(false), 'mobile-drawer');
  useBackSectionSync({
    portalKey: `${user.id}:${user.role}`,
    activeSection,
    homeSection: navItems[0]?.id ?? activeSection,
    onSelectSection,
  });

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (isWideLayout && mobileMenuOpen) {
      setMobileMenuOpen(false);
    }
  }, [isWideLayout, mobileMenuOpen]);

  useEffect(() => {
    setSlidingSection(true);
    const fallback = window.setTimeout(() => setSlidingSection(false), 200);
    return () => window.clearTimeout(fallback);
  }, [activeSection]);

  useEffect(() => {
    if (!isWideLayout && mobileMenuOpen) {
      setDrawerMounted(true);
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setDrawerOpenVisual(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }
    setDrawerOpenVisual(false);
    if (!drawerMounted) return;
    const timer = window.setTimeout(() => {
      setDrawerMounted(false);
    }, 235);
    return () => window.clearTimeout(timer);
  }, [isWideLayout, mobileMenuOpen, drawerMounted]);

  useEffect(() => {
    if (!mobileMenuOpen) {
      resetBodyScrollLock();
    }
  }, [activeSection, mobileMenuOpen]);

  const handleNavClick = (id: string) => {
    onSelectSection(id);
    setMobileMenuOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#0B3D2E] text-[#F3FAF6] select-none">
      {/* Top Institutional Header */}
      <div className="islamic-geo-dark border-b border-[#185643] px-5 pt-5 pb-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="mt-0.5 shrink-0">
            <AlHikamEmblem size={42} variant="gold-on-dark" />
          </div>
          <div className="min-w-0">
            <div className="font-display brand-title text-sm font-bold text-white leading-snug">
              PORTAL AL-HIKAM
            </div>
            <div className="text-xs text-[#D4AF37] font-medium leading-snug">
              Pondok Pesantren Al-Hikam Kemayoran
            </div>
            <div className="text-[11px] text-[#B7D6C8] leading-snug mt-0.5">
              Sistem Informasi Pesantren
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Items */}
      <nav
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y py-4 px-3.5 space-y-1.5"
        style={{ WebkitOverflowScrolling: 'touch' }}
        aria-label="Navigasi Portal"
      >
        <div className="px-3 pb-1.5 text-xs font-medium text-[#9EC3B2]">
          Portal {getRoleDisplayLabel(user.role)}
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === activeSection;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`relative w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left rounded-xl text-sm transition-[transform,background-color,color,border-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer min-h-[44px] ${
                isActive
                  ? 'bg-[#14533E] text-white font-semibold ring-1 ring-[#D4AF37]/60 shadow-xs'
                  : 'text-[#D8ECE2] hover:bg-[#114A38] hover:text-white font-normal'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isActive ? 'text-[#D4AF37]' : 'text-[#9EC3B2]'
                  }`}
                />
                <span className="leading-snug text-left">{item.label}</span>
              </span>

              {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                <span className="font-mono text-xs tabular-nums px-2 py-0.5 rounded-lg bg-[#092F24] text-[#D4AF37] font-semibold shrink-0">
                  {item.badgeCount > 99 ? '99+' : item.badgeCount}
                </span>
              )}
            </button>
          );
        })}

        <div className="pt-2 mt-2 border-t border-[#185643] flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleNavClick('akun')}
            className={`relative flex-1 min-w-0 flex items-center justify-between gap-3 px-3.5 py-2.5 text-left rounded-xl text-sm transition-[transform,background-color,color,border-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer min-h-[44px] ${
              activeSection === 'akun'
                ? 'bg-[#14533E] text-white font-semibold ring-1 ring-[#D4AF37]/60 shadow-xs'
                : 'text-[#D8ECE2] hover:bg-[#114A38] hover:text-white font-normal'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              {renderAccountAvatarIcon(activeSection === 'akun', 'sidebar')}
              <span className="leading-snug text-left truncate">Akun Saya</span>
            </span>
          </button>

          <button
            type="button"
            onClick={cycleTheme}
            aria-label={themeCycleLabel}
            title={themeCycleLabel}
            className="w-9 h-9 shrink-0 rounded-xl bg-[#14533E]/90 hover:bg-[#1B664D] border border-[#25745A] text-[#E8C55A] flex items-center justify-center transition-colors cursor-pointer active:scale-95"
          >
            {themePreference === 'auto' ? (
              <MonitorSmartphone className="w-4 h-4 shrink-0" />
            ) : themePreference === 'light' ? (
              <Sun className="w-4 h-4 shrink-0" />
            ) : (
              <Moon className="w-4 h-4 shrink-0" />
            )}
          </button>
        </div>
      </nav>

      {/* Bottom Authenticated User Info & Logout */}
      <div className="border-t border-[#185643] bg-[#082C21] p-4 space-y-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-white leading-snug">{user.nama}</div>
          <div className="text-xs text-[#B5D6C7] leading-snug mt-0.5">{user.jabatan}</div>
          <div className="text-xs font-mono text-[#D4AF37] mt-0.5 tabular-nums">
            {user.role === 'santri' ? `NIS ${user.kodeIdentitas}` : `ID ${user.kodeIdentitas}`}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            void onLogout();
          }}
          className="w-full min-h-[44px] flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#14533E] text-[#F3FAF6] hover:bg-[#1B664D] border border-[#25745A] transition-colors cursor-pointer whitespace-nowrap"
        >
          <LogOut className="w-4 h-4 text-[#D4AF37] shrink-0" />
          <span>Keluar dari Portal</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-full min-h-0 flex-1 overflow-hidden flex flex-row bg-[#E7EFEA] light-sage-canvas dark:bg-[#071410] text-[#14241E] dark:text-slate-100 transition-colors duration-200">
      {/* Desktop & Tablet Fixed Emerald Sidebar (dikendalikan CSS .st-sidebar >= 640px) */}
      <aside className="st-sidebar h-full overflow-y-auto overscroll-contain border-r border-transparent dark:border-[#19332A]">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Portrait Drawer (< 640px) for Full Menu Access */}
      {!isWideLayout && drawerMounted && (
        <div
          className={`fixed inset-0 z-50 flex overscroll-contain touch-pan-y ${
            drawerOpenVisual ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          role="dialog"
          aria-modal="true"
          aria-label="Menu Navigasi Portal"
        >
          <div
            className={`fixed inset-0 bg-slate-950/45 dark:bg-black/65 drawer-backdrop-transition ${
              drawerOpenVisual ? 'opacity-100' : 'opacity-0'
            }`}
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            className={`relative z-50 w-[280px] max-w-[85vw] h-full max-h-dvh overflow-hidden shadow-2xl drawer-panel-transition ${
              drawerOpenVisual ? 'translate-x-0' : '-translate-x-full'
            }`}
          >
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Workspace Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
        {/* Top App Bar (Tombol Hamburger .st-hamburger tampil < 640px, otomatis tersembunyi >= 640px) */}
        <header className="shrink-0 z-30 h-14 sm:h-16 light-emerald-topbar bg-[#0B3D2E] dark:bg-[#0D201A] border-b border-[#185643] dark:border-[#1E3B31] px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="st-hamburger min-w-[36px] min-h-[36px] -ml-1 rounded-xl text-white dark:text-emerald-200 hover:bg-white/15 dark:hover:bg-[#143027] transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer items-center justify-center shrink-0"
              aria-label="Buka semua menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            {!isWideLayout && (
              <div className="shrink-0">
                <AlHikamEmblem size={26} variant="gold-on-dark" />
              </div>
            )}
            <div className="min-w-0 flex items-center gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-[13px] sm:text-lg font-bold text-white dark:text-emerald-100 truncate leading-tight">
                  {isWideLayout
                    ? activeNav?.label ?? getRoleDisplayLabel(user.role)
                    : `Portal ${getRoleDisplayLabel(user.role)}`}
                </h2>
                {!isWideLayout && (
                  <div className="text-[11px] text-emerald-200 dark:text-slate-300 truncate leading-tight">
                    {activeNav?.label ?? 'Beranda'}
                  </div>
                )}
              </div>
              {isWideLayout && (
                <span className="light-header-chip text-xs font-medium px-2.5 py-1 rounded-xl bg-white/15 dark:bg-[#132B23] text-emerald-100 dark:text-emerald-200 whitespace-nowrap shrink-0">
                  {getRoleDisplayLabel(user.role)}
                </span>
              )}
            </div>
          </div>

          <div className="hidden lg:flex items-center shrink-0">
            <span className="text-xs text-emerald-200 dark:text-slate-300 whitespace-nowrap">
              {user.unit}
            </span>
          </div>
        </header>

        {/* Foreground FCM Toast Banner */}
        {foregroundToast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed top-3 inset-x-3 sm:left-auto sm:right-4 sm:top-4 sm:w-full sm:max-w-md z-50 rounded-2xl bg-[#0B3D2E] text-white border border-[#D4AF37]/60 shadow-2xl px-4 py-3.5 flex items-start gap-3"
          >
            <span className="w-9 h-9 rounded-xl bg-[#D4AF37]/20 border border-[#D4AF37]/40 flex items-center justify-center shrink-0 mt-0.5">
              <BellRing className="w-4 h-4 text-[#D4AF37]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-xs sm:text-sm font-bold text-[#FCEBA8] leading-snug">
                {foregroundToast.title}
              </p>
              <p className="text-xs text-emerald-50/95 mt-0.5 leading-relaxed">
                {foregroundToast.body}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setForegroundToast(null)}
              aria-label="Tutup notifikasi masuk"
              className="p-1 rounded-lg text-emerald-100/75 hover:text-amber-300 hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Content Viewport (hanya area tengah yang bergulir mulus antara Top App Bar dan Bottom Navigation Bar) */}
        <main
          className="flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y w-full pb-24 sm:pb-8"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <div className="w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 sm:pt-5 min-w-0 @container">
            {accessWarning && (
              <div
                role="alert"
                className="mb-5 p-4 rounded-2xl bg-[#FEF3C7] dark:bg-amber-950/60 border border-[#F59E0B]/40 dark:border-amber-700/60 text-sm text-[#92400E] dark:text-amber-200 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <AlertTriangle className="w-5 h-5 shrink-0 text-[#B45309] dark:text-amber-400" />
                  <span>{accessWarning}</span>
                </div>
                {onDismissWarning && (
                  <button
                    type="button"
                    onClick={onDismissWarning}
                    className="min-h-[44px] px-2 text-xs font-semibold text-[#92400E] dark:text-amber-200 hover:underline cursor-pointer shrink-0"
                  >
                    Tutup
                  </button>
                )}
              </div>
            )}

            {showPushPromptBanner && (
              <div className="mb-4 rounded-2xl border border-[#D4AF37]/45 bg-gradient-to-r from-[#0B3D2E] to-[#14533E] text-white px-4 py-3.5 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-[#D4AF37]/20 border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
                    <BellRing className="w-5 h-5 text-[#D4AF37]" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-display text-sm font-bold text-[#FCEBA8] leading-snug">
                      Aktifkan Notifikasi Penting Pondok
                    </div>
                    <p className="text-xs text-emerald-100/90 mt-0.5 leading-relaxed">
                      Terima pemberitahuan perizinan, pengumuman resmi, dan kabar santri langsung di perangkat Anda.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={activatingPush}
                  onClick={() => {
                    void handleEnableNotifications();
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-[#D4AF37] via-[#E5C158] to-[#D4AF37] text-[#051F17] text-xs sm:text-sm font-bold shadow-xs hover:brightness-105 active:scale-[0.99] disabled:opacity-70 transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  {activatingPush ? 'Menghubungkan...' : 'Izinkan Notifikasi'}
                </button>
              </div>
            )}

            {pushConnectedNotice && (
              <div
                role="status"
                className="mb-4 px-4 py-3 rounded-2xl bg-[#E5F3EC] dark:bg-[#0D2E23] border border-[#1C6B54]/30 dark:border-[#2E7D60]/50 text-[#0B3D2E] dark:text-emerald-100 flex items-center justify-between gap-3 text-xs sm:text-sm"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-[#1C6B54] dark:text-[#D4AF37]" />
                  <span>{pushConnectedNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPushConnectedNotice(null)}
                  aria-label="Tutup pemberitahuan"
                  className="p-1 rounded-lg text-[#0B3D2E]/70 dark:text-emerald-200/75 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <div
              key={activeSection}
              onAnimationEnd={() => setSlidingSection(false)}
              className={slidingSection ? 'animate-page-slide-in' : undefined}
            >
              {children}
            </div>
          </div>
        </main>
      </div>

      {/* Anchored Mobile Portrait Bottom Navigation Bar (dikendalikan CSS .st-bottomnav < 640px) */}
      <nav
        aria-label="Menu Utama Ponsel"
        className="st-bottomnav light-bottomnav fixed bottom-0 inset-x-0 bg-[#FAFDFB] dark:bg-[#0D201A] border-t border-[#D3E2DA] dark:border-[#1E3B31] h-16 z-40"
      >
        <div
          className="grid w-full h-full max-w-3xl mx-auto px-1 items-center"
          style={{
            gridTemplateColumns: `repeat(${mobilePrimaryItems.length + 1}, minmax(0, 1fr))`,
          }}
        >
          {mobilePrimaryItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeSection;
            const shortLabel = getMobileShortLabel(item);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`relative h-full min-h-[44px] px-1 flex flex-col items-center justify-center gap-1 transition-[transform,color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer min-w-0 ${
                  isActive
                    ? 'text-[#0B3D2E] dark:text-[#E8C55A]'
                    : 'text-[#597067] dark:text-slate-400 hover:text-[#0B3D2E] dark:hover:text-emerald-200'
                }`}
              >
                {isActive && (
                  <span
                    className="light-bottomnav-topline absolute top-0 w-8 h-0.5 rounded-full bg-[#D4AF37]"
                    aria-hidden="true"
                  />
                )}
                <div
                  className={`flex items-center justify-center ${
                    isActive ? 'light-bottomnav-pill' : ''
                  }`}
                >
                  <div className="relative flex items-center justify-center">
                    <Icon
                      className={`w-5 h-5 shrink-0 ${
                        isActive
                          ? 'text-[#0B3D2E] dark:text-[#E8C55A]'
                          : 'text-[#597067] dark:text-slate-400'
                      }`}
                    />
                    {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#B91C1C] text-white font-mono text-[10px] font-bold leading-none flex items-center justify-center tabular-nums">
                        {item.badgeCount > 99 ? '99+' : item.badgeCount}
                      </span>
                    )}
                  </div>
                </div>
                <span
                  className={`text-[11px] leading-none whitespace-nowrap ${
                    isActive
                      ? 'font-bold text-[#0B3D2E] dark:text-[#E8C55A]'
                      : 'font-medium text-[#526B61] dark:text-slate-400'
                  }`}
                >
                  {shortLabel}
                </span>
              </button>
            );
          })}

          {/* Tab Pojok Kanan Bawah: Akun */}
          <button
            type="button"
            onClick={() => handleNavClick('akun')}
            className={`relative h-full min-h-[44px] px-1 flex flex-col items-center justify-center gap-1 transition-[transform,color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer min-w-0 ${
              activeSection === 'akun'
                ? 'text-[#0B3D2E] dark:text-[#E8C55A]'
                : 'text-[#597067] dark:text-slate-400 hover:text-[#0B3D2E] dark:hover:text-emerald-200'
            }`}
          >
            {activeSection === 'akun' && (
              <span
                className="light-bottomnav-topline absolute top-0 w-8 h-0.5 rounded-full bg-[#D4AF37]"
                aria-hidden="true"
              />
            )}
            <div
              className={`flex items-center justify-center ${
                activeSection === 'akun' ? 'light-bottomnav-pill' : ''
              }`}
            >
              <div className="relative flex items-center justify-center">
                {renderAccountAvatarIcon(activeSection === 'akun', 'bottom')}
              </div>
            </div>
            <span
              className={`text-[11px] leading-none whitespace-nowrap ${
                activeSection === 'akun'
                  ? 'font-bold text-[#0B3D2E] dark:text-[#E8C55A]'
                  : 'font-medium text-[#526B61] dark:text-slate-400'
              }`}
            >
              Akun
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}