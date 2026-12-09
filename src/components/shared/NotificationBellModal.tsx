import React, { useEffect, useState } from 'react';
import { Bell, Check, CheckCheck, ChevronDown, ChevronUp } from 'lucide-react';
import type { PengumumanRecord } from '../../shared/types';
import { formatDateId, getRoleDisplayLabel } from '../../lib/format';
import { EmptyState, Modal, StatusIndicator } from '../ui/Primitives';

function formatTargetPeran(target: PengumumanRecord['targetPeran']): string {
  if (!target || target === 'semua') {
    return 'Semua Warga Pesantren';
  }
  if (Array.isArray(target)) {
    if (target.length === 0) return 'Semua Warga Pesantren';
    return target.map((r) => getRoleDisplayLabel(r)).join(', ');
  }
  return getRoleDisplayLabel(target);
}

export function NotificationBellModal({
  open,
  onClose,
  notifications,
  unreadCount,
  isRead,
  onMarkAsRead,
  onMarkAllAsRead,
  onOpenPengumumanPage,
}: {
  open: boolean;
  onClose: () => void;
  notifications: PengumumanRecord[];
  unreadCount: number;
  isRead: (id: string) => boolean;
  onMarkAsRead: (id: string) => void;
  onMarkAllAsRead: () => void;
  onOpenPengumumanPage?: () => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setExpandedId(null);
    }
  }, [open]);

  const handleItemClick = (item: PengumumanRecord) => {
    if (!isRead(item.id)) {
      onMarkAsRead(item.id);
    }
    setExpandedId((prev) => (prev === item.id ? null : item.id));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Pemberitahuan & Pengumuman"
      subtitle={
        notifications.length === 0
          ? 'Belum ada pengumuman resmi untuk peran akun Anda.'
          : unreadCount > 0
          ? `${unreadCount} pemberitahuan belum dibaca dari ${notifications.length} pengumuman.`
          : `Semua ${notifications.length} pemberitahuan telah dibaca.`
      }
      maxWidth="max-w-xl"
    >
      <div className="space-y-3.5">
        {/* Bar Kontrol Atas Modal */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-[#19332A]">
          <div className="flex items-center gap-2 text-xs text-[#4C635A] dark:text-slate-300">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                unreadCount > 0
                  ? 'bg-[#D4AF37]'
                  : 'bg-[#1C6B54] dark:bg-emerald-400'
              }`}
              aria-hidden="true"
            />
            <span className="font-semibold text-[#0B3D2E] dark:text-emerald-100">
              {unreadCount > 0
                ? `${unreadCount} Belum Dibaca`
                : 'Semua Sudah Dibaca'}
            </span>
          </div>

          <button
            type="button"
            disabled={unreadCount === 0}
            onClick={onMarkAllAsRead}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer bg-[#EDF5F0] dark:bg-[#132B23] text-[#0B3D2E] dark:text-[#E8C55A] hover:bg-[#DCECE3] dark:hover:bg-[#1B3B30] border border-[#0B3D2E]/15 dark:border-[#D4AF37]/30 disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <CheckCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Tandai Semua Dibaca</span>
          </button>
        </div>

        {/* Daftar Pemberitahuan */}
        {notifications.length === 0 ? (
          <EmptyState
            title="Belum Ada Pengumuman"
            description="Edaran resmi pesantren untuk warga pondok akan tampil di sini dan mengurangi lencana setelah dibuka."
          />
        ) : (
          <div className="space-y-2.5">
            {notifications.map((item) => {
              const read = isRead(item.id);
              const expanded = expandedId === item.id;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleItemClick(item)}
                  aria-expanded={expanded}
                  className={`w-full text-left rounded-2xl border p-3.5 sm:p-4 transition-all cursor-pointer ${
                    read
                      ? 'bg-slate-50/75 dark:bg-[#0A1914] border-slate-200/80 dark:border-[#19332A] hover:bg-slate-100/70 dark:hover:bg-[#0F241D]'
                      : 'bg-[#F1FAF5] dark:bg-[#122D23] border-[#1C6B54]/35 dark:border-[#D4AF37]/50 shadow-xs hover:bg-[#E8F6EE] dark:hover:bg-[#16362B]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <span
                        className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${
                          read
                            ? 'bg-slate-300 dark:bg-slate-600'
                            : 'bg-[#D4AF37] ring-2 ring-[#0B3D2E]/20 dark:ring-[#D4AF37]/30'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#597067] dark:text-slate-300 mb-1">
                          <span className="font-semibold text-[#1C6B54] dark:text-[#E8C55A]">
                            {item.kategori}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDateId(item.tanggalPublikasi)}</span>
                          {!read ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#D4AF37]/20 text-[#8A6208] dark:text-[#FCEBA8] font-semibold text-[10px]">
                              Belum dibaca
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-[#647D73] dark:text-slate-400">
                              <Check className="w-3 h-3" />
                              Dibaca
                            </span>
                          )}
                          {item.prioritas === 'penting' && (
                            <StatusIndicator label="Penting" tone="warning" />
                          )}
                        </div>

                        <h4
                          className={`font-display text-sm leading-snug ${
                            read
                              ? 'font-semibold text-[#334A41] dark:text-slate-200'
                              : 'font-bold text-[#0B3D2E] dark:text-emerald-100'
                          }`}
                        >
                          {item.judul}
                        </h4>

                        <p
                          className={`mt-1.5 text-xs sm:text-[13px] leading-relaxed ${
                            read
                              ? 'text-[#526B61] dark:text-slate-300'
                              : 'text-[#1F352D] dark:text-slate-100'
                          } ${expanded ? 'whitespace-pre-line' : 'line-clamp-2'}`}
                        >
                          {item.isi}
                        </p>

                        {expanded && (
                          <div className="mt-3 pt-2.5 border-t border-[#DCEAE2] dark:border-[#1F3F34] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#597067] dark:text-slate-300">
                            <span>
                              {item.penulis} · {item.jabatanPenulis}
                            </span>
                            <span className="text-[#1C6B54] dark:text-emerald-300 font-medium">
                              Untuk: {formatTargetPeran(item.targetPeran)}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <span
                      className="mt-0.5 p-1 rounded-lg text-[#597067] dark:text-slate-400 shrink-0"
                      aria-hidden="true"
                    >
                      {expanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {onOpenPengumumanPage && (
          <div className="pt-2 border-t border-slate-100 dark:border-[#19332A] flex justify-end">
            <button
              type="button"
              onClick={onOpenPengumumanPage}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200 bg-[#EDF5F0] dark:bg-[#132B23] hover:bg-[#DCECE3] dark:hover:bg-[#1B3B30] transition-colors cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>Buka Halaman Pengumuman</span>
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
