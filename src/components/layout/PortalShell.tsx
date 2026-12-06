import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import type { UserAccount } from '../../shared/types';
import { getRoleDisplayLabel } from '../../lib/format';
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
  navItems,
  activeSection,
  onSelectSection,
  onLogout,
  accessWarning,
  onDismissWarning,
  children,
}: {
  user: UserAccount;
  navItems: NavItem[];
  activeSection: string;
  onSelectSection: (id: string) => void;
  onLogout: () => Promise<void>;
  accessWarning?: string | null;
  onDismissWarning?: () => void;
  children: React.ReactNode;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeNav = navItems.find((item) => item.id === activeSection) ?? navItems[0];
  const mobileBottomItems = navItems.slice(0, 5);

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

  const renderSidebarContent = (isDrawer = false) => (
    <div className="flex flex-col h-full bg-[#0B3D2E] text-[#F3FAF6] select-none">
      {/* Top Institutional Header */}
      <div className="islamic-geo-dark border-b border-[#185643] px-5 pt-5 pb-4">
        <div className="flex items-start justify-between gap-2.5">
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

          {isDrawer && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-[#CBE4D8] hover:bg-[#14533E] flex items-center justify-center cursor-pointer shrink-0"
              aria-label="Tutup menu navigasi"
            >
              <X className="w-5 h-5" />
            </button>
          )}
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
    <div className="h-full min-h-0 flex-1 overflow-hidden flex flex-col md:flex-row bg-[#F3F6F4] text-[#14241E]">
      {/* Tablet & Desktop Fixed Emerald Sidebar (w-64) */}
      <aside className="hidden md:block w-64 shrink-0 h-full overflow-y-auto overscroll-contain">
        {renderSidebarContent(false)}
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
            className="fixed inset-0 bg-[#06211A]/60 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-[280px] max-w-[85vw] h-full max-h-dvh overflow-hidden shadow-2xl">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Workspace Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
        {/* Mobile Top App Bar (< 768px) terpisah di luar area <main> agar selalu menempel di atas */}
        <header className="md:hidden shrink-0 h-14 bg-white border-b border-slate-200/80 px-3 flex items-center justify-between gap-2 z-30">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="min-w-[36px] min-h-[36px] -ml-1 rounded-xl text-[#0B3D2E] hover:bg-[#EDF4F0] cursor-pointer flex items-center justify-center shrink-0"
              aria-label="Buka semua menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="shrink-0">
              <AlHikamEmblem size={26} variant="gold-on-dark" />
            </div>
            <div className="min-w-0">
              <div className="font-display text-[13px] font-bold text-[#0B3D2E] truncate leading-tight">
                Portal {getRoleDisplayLabel(user.role)}
              </div>
              <div className="text-[11px] text-[#526B61] truncate leading-tight">
                {activeNav?.label ?? 'Beranda'} · PORTAL AL-HIKAM
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void onLogout();
            }}
            className="inline-flex items-center justify-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-xl text-xs font-semibold text-[#0B3D2E] bg-[#E5F3EC] hover:bg-[#D5ECDF] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Keluar</span>
          </button>
        </header>

        {/* Tablet & Desktop Title Header (h-16) */}
        <header className="hidden md:flex shrink-0 z-20 h-16 bg-white border-b border-slate-200/80 px-6 lg:px-8 items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="font-display text-lg font-bold text-[#0B3D2E] truncate">
              {activeNav?.label ?? getRoleDisplayLabel(user.role)}
            </h2>
            <span className="text-xs font-medium px-2.5 py-1 rounded-xl bg-[#EFF5F2] text-[#4F685E] whitespace-nowrap">
              {getRoleDisplayLabel(user.role)}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden lg:inline text-xs text-[#597067] whitespace-nowrap">
              {user.unit}
            </span>
            <button
              type="button"
              onClick={() => {
                void onLogout();
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold text-[#0B3D2E] bg-[#E5F3EC] hover:bg-[#D5ECDF] transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
                className="mb-5 p-4 rounded-2xl bg-[#FEF3C7] border border-[#F59E0B]/40 text-sm text-[#92400E] flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <AlertTriangle className="w-5 h-5 shrink-0 text-[#B45309]" />
                  <span>{accessWarning}</span>
                </div>
                {onDismissWarning && (
                  <button
                    type="button"
                    onClick={onDismissWarning}
                    className="min-h-[44px] px-2 text-xs font-semibold text-[#92400E] hover:underline cursor-pointer shrink-0"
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

      {/* Anchored Clean Mobile Bottom Navigation Bar (< 768px, max 5 primary icons, 1-word labels) */}
      <nav
        aria-label="Menu Utama Ponsel"
        className="md:hidden fixed bottom-0 inset-x-0 bg-white border-t border-slate-200/80 h-16 z-40"
      >
        <div
          className="grid h-full px-1 items-center"
          style={{ gridTemplateColumns: `repeat(${mobileBottomItems.length}, minmax(0, 1fr))` }}
        >
          {mobileBottomItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeSection;
            const shortLabel = getMobileShortLabel(item);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`relative h-full min-h-[44px] px-1 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer min-w-0 ${
                  isActive ? 'text-[#0B3D2E]' : 'text-[#597067] hover:text-[#0B3D2E]'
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
                      isActive ? 'text-[#0B3D2E]' : 'text-[#597067]'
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
                    isActive ? 'font-bold text-[#0B3D2E]' : 'font-medium text-[#526B61]'
                  }`}
                >
                  {shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}