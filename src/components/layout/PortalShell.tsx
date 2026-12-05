import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import type { UserAccount } from '../../shared/types';
import { getRoleDisplayLabel } from '../../lib/format';
import { AlHikamEmblem } from '../ornaments/IslamicPattern';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeCount?: number;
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

  const handleNavClick = (id: string) => {
    onSelectSection(id);
    setMobileMenuOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0C3B2E] text-[#F3FAF6] select-none">
      {/* Top Institutional Header — Strictly Exact Branding Hierarchy */}
      <div className="islamic-geo-dark px-5 pt-5 pb-4 border-b border-[#185443]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="mt-0.5 shrink-0">
              <AlHikamEmblem size={44} variant="gold-on-dark" />
            </div>
            <div className="min-w-0">
              <div className="font-display brand-title text-sm font-bold text-white truncate">
                PORTAL AL-HIKAM
              </div>
              <div className="text-[11px] text-[#E3BA54] font-medium leading-snug">
                Pondok Pesantren Al-Hikam Kemayoran
              </div>
              <div className="text-[10px] text-[#B7D6C8] leading-snug mt-0.5">
                Sistem Informasi dan Manajemen Pesantren Terpadu
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="md:hidden p-2 rounded-lg text-[#CBE4D8] hover:bg-[#134E3D] cursor-pointer"
            aria-label="Tutup menu navigasi"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Navigation Items */}
      <nav
        className="flex-1 overflow-y-auto px-3 py-4 space-y-1"
        aria-label="Navigasi Portal"
      >
        <div className="px-3 pb-2 text-[11px] font-medium text-[#8EB7A5]">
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
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer min-h-[42px] ${
                isActive
                  ? 'bg-[#145140] text-white font-semibold ring-1 ring-[#D1A133]/50'
                  : 'text-[#D3E8DE] hover:bg-[#114637] hover:text-white font-normal'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-[#E3BA54]' : 'text-[#8EB7A5]'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-[#E3BA54] font-semibold">
                  {item.badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Authenticated User Info & Logout (No Role Switcher) */}
      <div className="p-4 border-t border-[#185443] bg-[#092F25] space-y-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-white truncate">{user.nama}</div>
          <div className="text-xs text-[#A8CCBC] truncate">{user.jabatan}</div>
          <div className="text-[11px] font-mono text-[#D8B45B] mt-0.5 tabular-nums">
            {user.role === 'santri' ? `NIS ${user.kodeIdentitas}` : `ID ${user.kodeIdentitas}`}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            void onLogout();
          }}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#145140] text-[#F3FAF6] hover:bg-[#1A634E] border border-[#23715B] transition-colors cursor-pointer whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5 text-[#E3BA54]" />
          <span>Keluar dari Portal</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F7F9F8] text-[#14241E]">
      {/* Desktop & Tablet Fixed Sidebar */}
      <aside className="hidden md:block md:w-[244px] lg:w-[274px] md:shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer (< 768px) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div
            className="fixed inset-0 bg-[#06211A]/55"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-[280px] max-w-[85vw] h-full shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Workspace Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Institutional Top Header */}
        <header className="sticky top-0 z-30 h-14 sm:h-16 bg-white border-b border-[#DCE5E0] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 -ml-2 rounded-lg text-[#0C3B2E] hover:bg-[#EDF4F0] cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-1.5 text-xs sm:text-sm text-[#597067] min-w-0">
              <span className="hidden sm:inline font-display brand-title font-bold text-[#0C3B2E] whitespace-nowrap">
                PORTAL AL-HIKAM
              </span>
              <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-[#9BB0A7] shrink-0" />
              <span className="whitespace-nowrap truncate">
                {getRoleDisplayLabel(user.role)}
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-[#9BB0A7] shrink-0" />
              <span className="font-semibold text-[#14241E] truncate">
                {activeNav?.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden lg:inline text-xs text-[#597067] whitespace-nowrap">
              Pondok Pesantren Al-Hikam Kemayoran · {user.unit}
            </span>
            <button
              type="button"
              onClick={() => {
                void onLogout();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-[#0C3B2E] bg-[#E5F3EC] hover:bg-[#D5ECDF] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        </header>

        {/* Content Viewport */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {accessWarning && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-lg bg-[#FEF3C7] border border-[#F59E0B]/40 text-xs text-[#92400E] flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-[#B45309]" />
                <span>{accessWarning}</span>
              </div>
              {onDismissWarning && (
                <button
                  type="button"
                  onClick={onDismissWarning}
                  className="text-xs font-semibold text-[#92400E] hover:underline cursor-pointer shrink-0"
                >
                  Tutup
                </button>
              )}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}