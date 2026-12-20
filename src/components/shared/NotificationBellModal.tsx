import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  extractUserLinkedSantriIds,
  getUserRoles,
  isTrueSuperadminAccount,
  type PengumumanRecord,
  type UserAccount,
} from '../../shared/types';
import { apiRequest } from '../../lib/api';
import { REALTIME_SYNC_EVENT } from '../../lib/portalBackend';
import { formatDateId } from '../../lib/format';
import { formatAnnouncementTargetLabel } from '../../lib/notificationsRead';
import {
  FCM_TOKEN_UPDATED_EVENT,
  getCachedLocalFcmToken,
  initAndRegisterPushNotifications,
  isNativeCapacitorRuntime,
  isRealFcmToken,
} from '../../utils/pushNotifications';
import { EmptyState, Modal, StatusIndicator } from '../ui/Primitives';

export function NotificationBellModal({
  open,
  onClose,
  user,
  notifications,
  unreadCount,
  isRead,
  onMarkAsRead,
  onMarkAllAsRead,
  onOpenPengumumanPage,
}: {
  open: boolean;
  onClose: () => void;
  user: Pick<
    UserAccount,
    | 'id'
    | 'nama'
    | 'role'
    | 'roles'
    | 'authenticatedRole'
    | 'santriId'
    | 'anakIds'
    | 'linkedSantriIds'
    | 'kodeIdentitas'
  >;
  notifications: PengumumanRecord[];
  unreadCount: number;
  isRead: (id: string) => boolean;
  onMarkAsRead: (id: string) => void;
  onMarkAllAsRead: () => void;
  onOpenPengumumanPage?: () => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [isNativeRuntime] = useState(() => isNativeCapacitorRuntime());
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [registeredToken, setRegisteredToken] = useState<string | null>(
    () => getCachedLocalFcmToken()?.token ?? null
  );
  const [pushLoading, setPushLoading] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [hiddenDeletedIds, setHiddenDeletedIds] = useState<string[]>([]);
  const isSuperadmin = isTrueSuperadminAccount(user);

  const handleDeleteNotification = async (id: string) => {
    if (!isSuperadmin) return;
    setDeletingId(id);
    try {
      await apiRequest(`/api/pengumuman/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setHiddenDeletedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setConfirmDeleteId(null);
      if (expandedId === id) setExpandedId(null);
      setPushFeedback({
        type: 'ok',
        text: 'Pengumuman berhasil dihapus permanen dari semua portal.',
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'pengumuman' } })
        );
      }
    } catch (err) {
      setPushFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus pengumuman.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const syncTokenStatus = useCallback(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPermission(Notification.permission);
    }
    const cached = getCachedLocalFcmToken();
    setRegisteredToken(cached && isRealFcmToken(cached.token) ? cached.token : null);
  }, []);

  useEffect(() => {
    if (!open) {
      setExpandedId(null);
      setPushFeedback(null);
      setConfirmDeleteId(null);
      setHiddenDeletedIds([]);
      return;
    }
    syncTokenStatus();
  }, [open, syncTokenStatus]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleTokenUpdated = () => syncTokenStatus();
    const handleStorage = () => syncTokenStatus();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncTokenStatus();
      }
    };

    window.addEventListener(FCM_TOKEN_UPDATED_EVENT, handleTokenUpdated);
    window.addEventListener('storage', handleStorage);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener(FCM_TOKEN_UPDATED_EVENT, handleTokenUpdated);
      window.removeEventListener('storage', handleStorage);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [syncTokenStatus]);

  useEffect(() => {
    if (!pushFeedback) return;
    const duration = pushFeedback.type === 'err' ? 12000 : 7000;
    const timer = window.setTimeout(() => setPushFeedback(null), duration);
    return () => window.clearTimeout(timer);
  }, [pushFeedback]);

  const isTokenActive = Boolean(
    registeredToken &&
      isRealFcmToken(registeredToken) &&
      (isNativeRuntime || notifPermission === 'granted')
  );

  const handleActivateOrRefreshPush = async (_isRefresh: boolean) => {
    if (pushLoading) return;
    setPushLoading(true);
    setPushFeedback(null);
    try {
      if (!isNativeRuntime) {
        if (typeof window === 'undefined' || !('Notification' in window)) {
          throw new Error('Browser/perangkat ini tidak mendukung Web Notification API.');
        }
        if (Notification.permission === 'default') {
          const requested = await Notification.requestPermission();
          setNotifPermission(requested);
        }
        if (Notification.permission !== 'granted') {
          throw new Error(
            Notification.permission === 'denied'
              ? 'Izin notifikasi ditolak di browser (permission: denied).'
              : `Izin notifikasi belum diberikan (status: ${Notification.permission}).`
          );
        }
      }

      const result = await initAndRegisterPushNotifications({
        userId: user.id,
        nama: user.nama,
        role: user.authenticatedRole ?? user.role,
        roles: getUserRoles(user),
        linkedSantriIds: extractUserLinkedSantriIds(user),
        manualUserAction: true,
      });
      syncTokenStatus();

      if (!result.ok) {
        throw new Error(
          result.error ||
            (result.permission === 'denied'
              ? 'Izin notifikasi ditolak di browser.'
              : 'Gagal mendaftarkan atau menyimpan token FCM ke Supabase.')
        );
      }

      const savedToken = result.token || getCachedLocalFcmToken()?.token || '';
      if (savedToken) {
        setRegisteredToken(savedToken);
        const successMsg = `SUKSES TOKEN TERSIMPAN: ${savedToken.slice(0, 20)}...`;
        setPushFeedback({
          type: 'ok',
          text: successMsg,
        });
        try {
          window.alert(successMsg);
        } catch {
          // Abaikan jika dialog alert diblokir
        }
      } else if (isNativeRuntime) {
        const nativeMsg = 'Registrasi notifikasi perangkat Android aktif & tersimpan.';
        setPushFeedback({
          type: 'ok',
          text: nativeMsg,
        });
        try {
          window.alert(`SUKSES TOKEN TERSIMPAN: ${nativeMsg}`);
        } catch {
          // Abaikan jika dialog alert diblokir
        }
      } else {
        throw new Error('Token FCM kosong setelah proses registrasi.');
      }
    } catch (err: unknown) {
      syncTokenStatus();
      const errObj = err as { message?: unknown } | null | undefined;
      let rawMessage =
        typeof errObj?.message === 'string' && errObj.message.trim()
          ? errObj.message.trim()
          : '';
      if (!rawMessage) {
        try {
          const serialized = JSON.stringify(err);
          rawMessage = serialized && serialized !== '{}' ? serialized : String(err);
        } catch {
          rawMessage = String(err);
        }
      }
      const failMsg = `GAGAL DAFTAR TOKEN: ${rawMessage}`;
      setPushFeedback({
        type: 'err',
        text: failMsg,
      });
      try {
        window.alert(failMsg);
      } catch {
        // Abaikan jika dialog alert diblokir
      }
    } finally {
      setPushLoading(false);
    }
  };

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
            {notifications
              .filter((item) => !hiddenDeletedIds.includes(item.id))
              .map((item) => {
              const read = isRead(item.id);
              const expanded = expandedId === item.id;
              const isConfirmingDelete = confirmDeleteId === item.id;
              const isDeleting = deletingId === item.id;

              return (
                <div
                  key={item.id}
                  className={`w-full rounded-2xl border p-3.5 sm:p-4 transition-all ${
                    read
                      ? 'bg-slate-50/75 dark:bg-[#0A1914] border-slate-200/80 dark:border-[#19332A] hover:bg-slate-100/70 dark:hover:bg-[#0F241D]'
                      : 'bg-[#F1FAF5] dark:bg-[#122D23] border-[#1C6B54]/35 dark:border-[#D4AF37]/50 shadow-xs hover:bg-[#E8F6EE] dark:hover:bg-[#16362B]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleItemClick(item)}
                    aria-expanded={expanded}
                    className="w-full text-left cursor-pointer"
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
                          {item.pinned === true && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#0B3D2E]/10 dark:bg-[#14533E]/60 text-[#0B3D2E] dark:text-[#E8C55A] font-semibold text-[10px]">
                              Tersemat
                            </span>
                          )}
                          {item.prioritas === 'penting' && (
                            <StatusIndicator label="Penting" tone="warning" />
                          )}
                          {item.expiresAt && (
                            <span className="text-[10px] text-[#647D73] dark:text-slate-400">
                              Berakhir {formatDateId(item.expiresAt.slice(0, 10))}
                            </span>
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
                              Untuk: {formatAnnouncementTargetLabel(item)}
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

                {isSuperadmin && (
                  <div className="mt-2.5 pt-2 border-t border-[#DCEAE2]/80 dark:border-[#19332A] flex items-center justify-end gap-1.5">
                    {isConfirmingDelete ? (
                      <>
                        <span className="text-[11px] text-rose-700 dark:text-rose-300 font-medium mr-auto">
                          Hapus permanen dari semua portal?
                        </span>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-[#597067] dark:text-slate-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleDeleteNotification(item.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{isDeleting ? 'Menghapus...' : 'Ya, Hapus'}</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-800/70 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[11px] font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Hapus</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}

        {/* Baris Status Push Notification Perangkat */}
        <div className="pt-3 border-t border-slate-100 dark:border-[#19332A] space-y-2">
          {pushFeedback && (
            <div
              role={pushFeedback.type === 'err' ? 'alert' : 'status'}
              className={`px-3 py-2.5 rounded-xl text-xs font-medium flex items-start gap-2 break-words ${
                pushFeedback.type === 'ok'
                  ? 'bg-[#E5F3EC] dark:bg-[#0D2E23] text-[#0B3D2E] dark:text-emerald-200 border border-[#1C6B54]/25 dark:border-[#2E7D60]/50'
                  : 'bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 border border-rose-300/80 dark:border-rose-700/60'
              }`}
            >
              {pushFeedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span className="min-w-0 flex-1 leading-relaxed">{pushFeedback.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {isTokenActive ? (
              <>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E5F3EC] dark:bg-[#103025] border border-[#1C6B54]/25 dark:border-[#2E7D60]/50 text-[#0B3D2E] dark:text-emerald-200 text-xs font-semibold">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                  <span>Notifikasi HP Aktif</span>
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pushLoading}
                    onClick={() => {
                      void handleActivateOrRefreshPush(true);
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-semibold text-[#0B3D2E] dark:text-[#E8C55A] bg-[#EDF5F0] dark:bg-[#132B23] hover:bg-[#DCECE3] dark:hover:bg-[#1B3B30] border border-[#0B3D2E]/15 dark:border-[#D4AF37]/30 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${pushLoading ? 'animate-spin' : ''}`} />
                    <span>{pushLoading ? 'Memperbarui...' : 'Perbarui Token'}</span>
                  </button>

                  {onOpenPengumumanPage && (
                    <button
                      type="button"
                      onClick={onOpenPengumumanPage}
                      className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200 bg-[#EDF5F0] dark:bg-[#132B23] hover:bg-[#DCECE3] dark:hover:bg-[#1B3B30] transition-colors cursor-pointer"
                    >
                      <Bell className="w-3.5 h-3.5 text-[#D4AF37]" />
                      <span>Halaman Pengumuman</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <span className="text-xs text-[#597067] dark:text-slate-300">
                  {notifPermission === 'denied'
                    ? 'Izin notifikasi perangkat diblokir browser'
                    : 'Notifikasi HP belum aktif di perangkat ini'}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pushLoading}
                    onClick={() => {
                      void handleActivateOrRefreshPush(false);
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#0B3D2E] via-[#135440] to-[#0B3D2E] text-white border border-[#D4AF37]/60 text-xs font-bold shadow-xs hover:brightness-110 disabled:opacity-60 transition-all cursor-pointer"
                  >
                    <BellRing className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>{pushLoading ? 'Mendaftarkan...' : 'Daftarkan HP untuk Push Notif'}</span>
                  </button>

                  {onOpenPengumumanPage && (
                    <button
                      type="button"
                      onClick={onOpenPengumumanPage}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200 bg-[#EDF5F0] dark:bg-[#132B23] hover:bg-[#DCECE3] dark:hover:bg-[#1B3B30] transition-colors cursor-pointer"
                    >
                      <Bell className="w-3.5 h-3.5 text-[#D4AF37]" />
                      <span>Halaman Pengumuman</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
