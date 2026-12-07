import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  LogOut,
  Menu,
  Moon,
  Sun,
  User,
} from 'lucide-react';
import type { UserAccount } from '../../shared/types';
import { getRoleDisplayLabel } from '../../lib/format';
import { useTheme } from '../../lib/theme';
import { AlHikamEmblem } from '../ornaments/IslamicPattern';
import { resetBodyScrollLock, useBodyScrollLock } from '../ui/Primitives';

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
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [theme, setTheme] = useTheme();
  const isDark = theme === 'dark';

  const effectiveAvatarUrl = (avatarUrl ?? user.fotoUrl ?? '').trim();

  useEffect(() => {
    setAvatarFailed(false);
  }, [effectiveAvatarUrl]);

  const activeNav =
    activeSection === 'akun'
      ? { id: 'akun', label: 'Akun Saya', shortLabel: 'Akun' }
      : navItems.find((item) => item.id === activeSection) ?? navItems[0];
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
              className={`relative w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left rounded-xl text-sm transition-colors cursor-pointer min-h-[44px] ${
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

        <div className="pt-2 mt-2 border-t border-[#185643]">
          <button
            type="button"
            onClick={() => handleNavClick('akun')}
            className={`relative w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left rounded-xl text-sm transition-colors cursor-pointer min-h-[44px] ${
              activeSection === 'akun'
                ? 'bg-[#14533E] text-white font-semibold ring-1 ring-[#D4AF37]/60 shadow-xs'
                : 'text-[#D8ECE2] hover:bg-[#114A38] hover:text-white font-normal'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              {renderAccountAvatarIcon(activeSection === 'akun', 'sidebar')}
              <span className="leading-snug text-left">Akun Saya</span>
            </span>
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
    <div className="h-full min-h-0 flex-1 overflow-hidden flex flex-col md:flex-row bg-[#F3F6F4] dark:bg-[#071410] text-[#14241E] dark:text-slate-100 transition-colors duration-200">
      {/* Tablet & Desktop Fixed Emerald Sidebar (w-64) */}
      <aside className="hidden md:block w-64 shrink-0 h-full overflow-y-auto overscroll-contain border-r border-transparent dark:border-[#19332A]">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer (< 768px) for Full Menu Access */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex overscroll-contain touch-pan-y"
          role="dialog"
          aria-modal="true"
          aria-label="Menu Navigasi Portal"
        >
          <div
            className="fixed inset-0 bg-[#06211A]/60 dark:bg-black/70 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-[280px] max-w-[85vw] h-full max-h-dvh overflow-hidden shadow-2xl">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Workspace Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
        {/* Mobile Top App Bar (< 768px) terpisah di luar area <main> agar selalu menempel di atas */}
        <header className="md:hidden shrink-0 h-14 bg-white dark:bg-[#0D201A] border-b border-slate-200/80 dark:border-[#1E3B31] px-3 flex items-center justify-between gap-2 z-30">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="min-w-[36px] min-h-[36px] -ml-1 rounded-xl text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#EDF4F0] dark:hover:bg-[#143027] cursor-pointer flex items-center justify-center shrink-0"
              aria-label="Buka semua menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="shrink-0">
              <AlHikamEmblem size={26} variant="gold-on-dark" />
            </div>
            <div className="min-w-0">
              <div className="font-display text-[13px] font-bold text-[#0B3D2E] dark:text-emerald-100 truncate leading-tight">
                Portal {getRoleDisplayLabel(user.role)}
              </div>
              <div className="text-[11px] text-[#526B61] dark:text-slate-300 truncate leading-tight">
                {activeNav?.label ?? 'Beranda'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              aria-label={isDark ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Gelap'}
              title={isDark ? 'Mode Terang' : 'Mode Gelap'}
              className="min-w-[36px] min-h-[36px] p-1.5 rounded-xl bg-slate-100 dark:bg-[#132B23] text-[#0B3D2E] dark:text-[#E8C55A] hover:bg-slate-200 dark:hover:bg-[#1B3D32] border border-transparent dark:border-[#214237] transition-colors cursor-pointer flex items-center justify-center shrink-0"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                void onLogout();
              }}
              className="inline-flex items-center justify-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-xl text-xs font-semibold text-[#0B3D2E] dark:text-emerald-100 bg-[#E5F3EC] dark:bg-[#132B23] hover:bg-[#D5ECDF] dark:hover:bg-[#1B3D32] border border-transparent dark:border-[#214237] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>Keluar</span>
            </button>
          </div>
        </header>

        {/* Tablet & Desktop Title Header (h-16) */}
        <header className="hidden md:flex shrink-0 z-20 h-16 bg-white dark:bg-[#0D201A] border-b border-slate-200/80 dark:border-[#1E3B31] px-6 lg:px-8 items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="font-display text-lg font-bold text-[#0B3D2E] dark:text-emerald-100 truncate">
              {activeNav?.label ?? getRoleDisplayLabel(user.role)}
            </h2>
            <span className="text-xs font-medium px-2.5 py-1 rounded-xl bg-[#EFF5F2] dark:bg-[#132B23] text-[#4F685E] dark:text-emerald-200 whitespace-nowrap">
              {getRoleDisplayLabel(user.role)}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden lg:inline text-xs text-[#597067] dark:text-slate-300 whitespace-nowrap">
              {user.unit}
            </span>
            <button
              type="button"
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              aria-label={isDark ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Gelap'}
              title={isDark ? 'Mode Terang' : 'Mode Gelap'}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-[#132B23] text-[#0B3D2E] dark:text-[#E8C55A] hover:bg-slate-200 dark:hover:bg-[#1B3D32] border border-transparent dark:border-[#214237] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {isDark ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
              <span className="hidden xl:inline">{isDark ? 'Mode Terang' : 'Mode Gelap'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void onLogout();
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold text-[#0B3D2E] dark:text-emerald-100 bg-[#E5F3EC] dark:bg-[#132B23] hover:bg-[#D5ECDF] dark:hover:bg-[#1B3D32] border border-transparent dark:border-[#214237] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Keluar</span>
            </button>
          </div>
        </header>

        {/* Content Viewport (hanya area tengah yang bergulir mulus antara Top App Bar dan Bottom Navigation Bar) */}
        <main
          className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y pb-24 md:pb-8 w-full"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <div className="w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 md:pt-5 min-w-0">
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
            {children}
          </div>
        </main>
      </div>

      {/* Anchored Clean Mobile Bottom Navigation Bar (< 768px, 4 primary tabs + Akun di pojok kanan) */}
      <nav
        aria-label="Menu Utama Ponsel"
        className="md:hidden fixed bottom-0 inset-x-0 bg-white dark:bg-[#0D201A] border-t border-slate-200/80 dark:border-[#1E3B31] h-16 z-40"
      >
        <div
          className="grid h-full px-1 items-center"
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
                className={`relative h-full min-h-[44px] px-1 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer min-w-0 ${
                  isActive
                    ? 'text-[#0B3D2E] dark:text-[#E8C55A]'
                    : 'text-[#597067] dark:text-slate-400 hover:text-[#0B3D2E] dark:hover:text-emerald-200'
                }`}
              >
                {isActive && (
                  <span
                    className="absolute top-0 w-8 h-0.5 rounded-full bg-[#D4AF37]"
                    aria-hidden="true"
                  />
                )}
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
            className={`relative h-full min-h-[44px] px-1 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer min-w-0 ${
              activeSection === 'akun'
                ? 'text-[#0B3D2E] dark:text-[#E8C55A]'
                : 'text-[#597067] dark:text-slate-400 hover:text-[#0B3D2E] dark:hover:text-emerald-200'
            }`}
          >
            {activeSection === 'akun' && (
              <span
                className="absolute top-0 w-8 h-0.5 rounded-full bg-[#D4AF37]"
                aria-hidden="true"
              />
            )}
            <div className="relative flex items-center justify-center">
              {renderAccountAvatarIcon(activeSection === 'akun', 'bottom')}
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