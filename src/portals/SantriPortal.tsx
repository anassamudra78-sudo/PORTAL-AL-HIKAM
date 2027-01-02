import React, { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import {
  Bell,
  BookOpenCheck,
  Calendar,
  CalendarClock,
  Camera,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  GraduationCap,
  History,
  Info,
  LayoutDashboard,
  Lock,
  ScanFace,
  User,
} from 'lucide-react';
import {
  formatCapaianHafalanShort,
  formatCapaianHafalanText,
  resolveSantriTargetJuz,
  type AbsensiRecord,
  type HafalanRecord,
  type JadwalHarianItem,
  type JadwalPelajaranItem,
  type JenjangRecord,
  type KedisiplinanRecord,
  type KelasRecord,
  type LaporanKegiatanRumahRecord,
  type MonitoringLiburanResponse,
  type NilaiRecord,
  type PengumumanRecord,
  type PerizinanRecord,
  type SantriRecord,
  type TagihanRecord,
  type TickerConfig,
  type UserAccount,
} from '../shared/types';
import { ApiError, apiRequest, updateMySantriBiodata, updateMySantriPhoto } from '../lib/api';
import { uploadSantriPhoto } from '../lib/storage';
import { REALTIME_SYNC_EVENT } from '../lib/portalBackend';
import {
  mergeLiburanMonitoringResponses,
  readLiburanSnapshot,
  writeLiburanSnapshot,
} from '../lib/liburanSnapshotStorage';
import {
  LIBURAN_SYNC_QUEUE_EVENT,
  enqueueD1LaporanRetry,
  flushLiburanWriteRetryQueues,
  getUnsyncedLiburanKeysForDate,
  hasPendingLiburanWrites,
} from '../lib/liburanWriteRetryQueue';
import { isD1Available, upsertLaporanItem } from '../lib/backend/d1';
import {
  isSheetsLoggingEnabled,
  sendHolidaySheetRetryPayload,
} from '../lib/sheetsAdapter';
import {
  PORTAL_REALTIME_COOLDOWN_MS,
  PortalSuspenseFallback,
  readPortalLocalCache,
  usePortalSwrCache,
  useSkeletonCap,
  writePortalLocalCache,
} from '../lib/portalSwrCache';
import {
  FriendlyNoticeBanner,
  FriendlyNoticeModal,
} from '../components/shared/FriendlyNoticeCard';
import {
  formatDateId,
  formatDateTimeId,
  getPerizinanStatusLabel,
} from '../lib/format';
import {
  formatAnnouncementTargetLabel,
  useNotificationInbox,
} from '../lib/notificationsRead';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { useAdaptiveLayout } from '../hooks/useAdaptiveLayout';
import { AkunModule } from '../components/account/AkunModule';
import {
  computeLiburanPercentage,
  evaluateLiburanItemTimeWindow,
  getJakartaTimePartsFromEpoch,
  parseLiburanItemCatatan,
  parseServerWibIsoToEpochMs,
  parseUzurDayCatatan,
  TIDAK_DILAKSANAKAN_REASONS,
  UZUR_SENTINEL_KEGIATAN_ID,
  type TidakDilaksanakanReason,
} from '../components/liburan/liburanTimeValidation';
import { JadwalHariIniTickerCard } from '../components/shared/JadwalHariIniTickerCard';
import { NotificationBellModal } from '../components/shared/NotificationBellModal';
import { canUserManageTicker, TickerManagerModal } from '../components/shared/TickerManagerModal';
import {
  BackToBerandaButton,
  DataPanel,
  DeterministicQR,
  EmptyState,
  HorizontalBarStat,
  LoadingSkeleton,
  MetricTile,
  Modal,
  PageHeader,
  StatusIndicator,
} from '../components/ui/Primitives';

const FaceGatewayPanel = lazy(() =>
  import('../components/security/FaceGatewayPanel').then((m) => ({
    default: m.FaceGatewayPanel,
  }))
);
const EditSantriModal = lazy(() =>
  import('../components/santri/EditSantriModal').then((m) => ({
    default: m.EditSantriModal,
  }))
);

interface SantriCacheSnapshot {
  santriList: SantriRecord[];
  jadwal: JadwalHarianItem[];
  jadwalPelajaran: JadwalPelajaranItem[];
  absensi: AbsensiRecord[];
  nilai: NilaiRecord[];
  hafalan: HafalanRecord[];
  pengumuman: PengumumanRecord[];
  kedisiplinan: KedisiplinanRecord[];
  perizinan: PerizinanRecord[];
  tagihan: TagihanRecord[];
  liburanData: MonitoringLiburanResponse | null;
  tickerConfig: TickerConfig | null;
  kelasList?: KelasRecord[];
  jenjangList?: JenjangRecord[];
  selectedDate: string;
}

class SantriSectionErrorBoundary extends Component<
  { resetKey: string; onGoHome: () => void; children: ReactNode },
  { hasError: boolean; errorMessage: string }
> {
  state = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'Terjadi gangguan tampilan sementara.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[SantriPortal] Section error caught:', error, info);
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    const isHookMismatch = /invalid hook call|reading 'usestate'|reading 'useeffect'/i.test(
      this.state.errorMessage
    );
    return (
      <div className="rounded-2xl border border-[#DCE5E0] dark:border-[#234A3C] bg-white dark:bg-[#0D201A] p-6 text-center space-y-3 shadow-sm">
        <h3 className="font-display text-base font-bold text-[#0B3D2E] dark:text-[#F5E6B3]">
          Tampilan Sedang Disegarkan
        </h3>
        <p className="text-xs text-[#4A5E56] dark:text-slate-300 leading-relaxed max-w-md mx-auto">
          Halaman ini mengalami gangguan sementara. Silakan kembali ke Beranda atau muat ulang halaman.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              if (isHookMismatch && typeof window !== 'undefined') {
                window.location.reload();
                return;
              }
              this.setState({ hasError: false, errorMessage: '' });
              this.props.onGoHome();
            }}
            className="px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer hover:brightness-110"
          >
            {isHookMismatch ? 'Muat Ulang Halaman' : 'Kembali ke Beranda'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined') window.location.reload();
            }}
            className="px-4 py-2 rounded-xl border border-[#CBD7D1] dark:border-[#214237] text-[#0B3D2E] dark:text-emerald-200 text-xs font-semibold cursor-pointer"
          >
            Muat Ulang
          </button>
        </div>
      </div>
    );
  }
}

export function SantriPortal({
  user,
  onLogout,
  onUserUpdated,
  accessWarning,
  onDismissWarning,
}: {
  user: UserAccount;
  onLogout: () => Promise<void>;
  onUserUpdated?: (user: UserAccount) => void;
  accessWarning?: string | null;
  onDismissWarning?: () => void;
}) {
  const { threeCardGridClass } = useAdaptiveLayout(true);
  const swrCache = usePortalSwrCache();
  const cacheKey = `santri:${user.id}:${user.santriId ?? ''}`;
  const [cacheBoot] = useState(() => {
    const swrEntry = swrCache.getSnapshot<SantriCacheSnapshot>(cacheKey);
    const resolved =
      swrEntry ?? readPortalLocalCache<SantriCacheSnapshot>(cacheKey);
    const freshDoneAt =
      swrEntry &&
      !swrEntry.stale &&
      Date.now() - swrEntry.timestamp < PORTAL_REALTIME_COOLDOWN_MS
        ? swrEntry.timestamp
        : 0;
    return { resolved, freshDoneAt };
  });
  const initialCache = cacheBoot.resolved;
  const hasLoadedRef = useRef(Boolean(initialCache));
  const isLoadingDataRef = useRef(false);
  const pendingRemoteRefreshRef = useRef(false);
  const lastLoadDataDoneAtRef = useRef(cacheBoot.freshDoneAt);
  const lastLiburanRefreshAtRef = useRef(0);
  const isLoadingLiburanRef = useRef(false);

  const [section, setSection] = useState('beranda');
  const [loading, setLoading] = useState(!initialCache);
  useSkeletonCap(loading, setLoading);
  const [jadwalTab, setJadwalTab] = useState<'harian' | 'pelajaran'>('harian');
  const [bagianFilter, setBagianFilter] = useState<'Semua' | 'Pagi' | 'Siang' | 'Sore' | 'Malam'>('Semua');
  const [riwayatTab, setRiwayatTab] = useState<
    'kegiatan_rumah' | 'absensi' | 'raport' | 'hafalan' | 'izin_qr'
  >('kegiatan_rumah');

  const [santriList, setSantriList] = useState<SantriRecord[]>(
    () => initialCache?.data.santriList ?? []
  );
  const currentSantri = useMemo(
    () =>
      santriList.find((s) => Boolean(user.santriId) && s.id === user.santriId) ??
      santriList.find(
        (s) =>
          (Boolean(user.nis) && s.nis === user.nis) ||
          (Boolean(user.kodeIdentitas) && s.nis === user.kodeIdentitas)
      ) ??
      null,
    [santriList, user.santriId, user.nis, user.kodeIdentitas]
  );
  const profil = currentSantri;

  const updateSantriInList = useCallback((updated: SantriRecord) => {
    setSantriList((prev) => {
      if (prev.length === 0) return [updated];
      let replaced = false;
      const next = prev.map((s) => {
        if (s.id === updated.id) {
          replaced = true;
          return updated;
        }
        return s;
      });
      return replaced ? next : [updated, ...prev];
    });
  }, []);

  const [jadwal, setJadwal] = useState<JadwalHarianItem[]>(() => initialCache?.data.jadwal ?? []);
  const [jadwalPelajaran, setJadwalPelajaran] = useState<JadwalPelajaranItem[]>(
    () => initialCache?.data.jadwalPelajaran ?? []
  );
  const [rawAbsensi, setRawAbsensi] = useState<AbsensiRecord[]>(
    () => initialCache?.data.absensi ?? []
  );
  const [rawNilai, setRawNilai] = useState<NilaiRecord[]>(() => initialCache?.data.nilai ?? []);
  const [rawHafalan, setRawHafalan] = useState<HafalanRecord[]>(
    () => initialCache?.data.hafalan ?? []
  );
  const [pengumuman, setPengumuman] = useState<PengumumanRecord[]>(
    () => initialCache?.data.pengumuman ?? []
  );
  const [notifModalOpen, setNotifModalOpen] = useState(false);
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>(
    () => initialCache?.data.kedisiplinan ?? []
  );
  const [rawPerizinan, setRawPerizinan] = useState<PerizinanRecord[]>(
    () => initialCache?.data.perizinan ?? []
  );
  const [tagihan, setTagihan] = useState<TagihanRecord[]>(() => initialCache?.data.tagihan ?? []);
  const [kelasList, setKelasList] = useState<KelasRecord[]>(
    () => initialCache?.data.kelasList ?? []
  );
  const [jenjangList, setJenjangList] = useState<JenjangRecord[]>(
    () => initialCache?.data.jenjangList ?? []
  );

  const absensi = useMemo(
    () => (currentSantri ? rawAbsensi.filter((a) => a.santriId === currentSantri.id) : rawAbsensi),
    [rawAbsensi, currentSantri]
  );
  const nilai = useMemo(
    () => (currentSantri ? rawNilai.filter((n) => n.santriId === currentSantri.id) : rawNilai),
    [rawNilai, currentSantri]
  );
  const hafalan = useMemo(
    () => (currentSantri ? rawHafalan.filter((h) => h.santriId === currentSantri.id) : rawHafalan),
    [rawHafalan, currentSantri]
  );
  const perizinan = useMemo(
    () =>
      currentSantri ? rawPerizinan.filter((p) => p.santriId === currentSantri.id) : rawPerizinan,
    [rawPerizinan, currentSantri]
  );
  const [initialLiburanSantriBoot] = useState(() => {
    const cachedLib = initialCache?.data.liburanData ?? null;
    const cachedDate = initialCache?.data.selectedDate ?? cachedLib?.tanggalTerpilih ?? '';
    const sharedSnap = readLiburanSnapshot(cachedDate || undefined) ?? readLiburanSnapshot();
    if (sharedSnap && cachedLib) {
      const sameDate =
        sharedSnap.tanggal === (cachedLib.tanggalTerpilih ?? '').trim().slice(0, 10);
      if (sameDate) {
        const merged = mergeLiburanMonitoringResponses(sharedSnap.data, cachedLib).merged;
        return { data: merged, date: merged.tanggalTerpilih };
      }
    }
    if (cachedLib) {
      return { data: cachedLib, date: cachedDate || cachedLib.tanggalTerpilih };
    }
    if (sharedSnap) {
      return { data: sharedSnap.data, date: sharedSnap.tanggal };
    }
    return { data: null, date: cachedDate };
  });
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(
    () => initialLiburanSantriBoot.data
  );
  const [tickerConfig, setTickerConfig] = useState<TickerConfig | null>(
    () => initialCache?.data.tickerConfig ?? null
  );
  const [tickerManagerOpen, setTickerManagerOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(() => initialLiburanSantriBoot.date);
  const [unsyncedKeys, setUnsyncedKeys] = useState<Set<string>>(() =>
    getUnsyncedLiburanKeysForDate(initialLiburanSantriBoot.date)
  );
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [uzurSaving, setUzurSaving] = useState(false);
  const [tidakDilaksanakanItemId, setTidakDilaksanakanItemId] = useState<string | null>(null);
  const [selectedReason, setSelectedReason] = useState<TidakDilaksanakanReason>('Sakit');
  const [optionalNote, setOptionalNote] = useState('');
  const [liburanError, setLiburanError] = useState<string | null>(null);
  const [liburanNotice, setLiburanNotice] = useState<string | null>(null);
  const [criticalNotice, setCriticalNotice] = useState<{
    variant: 'storage_full' | 'offline_load';
    title: string;
    message: string;
    hint?: string;
    onRetry?: () => void;
  } | null>(null);
  const [itemFeedback, setItemFeedback] = useState<{
    kegiatanId: string;
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const liburanMutatingRef = useRef(false);
  const pendingRealtimeRefreshRef = useRef(false);
  const liburanReqSeqRef = useRef(0);
  const liburanAutoRetryUsedRef = useRef(false);
  const dataAutoRetryUsedRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const dataRetryTimerRef = useRef<number | null>(null);
  const lastRolloverDateRef = useRef<string | null>(null);
  const confirmedMutationsRef = useRef<Map<string, LaporanKegiatanRumahRecord>>(new Map());
  const latestLiburanDataRef = useRef<MonitoringLiburanResponse | null>(
    initialLiburanSantriBoot.data
  );
  useEffect(() => {
    latestLiburanDataRef.current = liburanData;
  }, [liburanData]);
  useEffect(() => {
    confirmedMutationsRef.current.clear();
    liburanAutoRetryUsedRef.current = false;
    dataAutoRetryUsedRef.current = false;
    setItemFeedback(null);
    setLiburanNotice(null);
    setCriticalNotice(null);
  }, [user.id, user.santriId]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      if (dataRetryTimerRef.current !== null) {
        window.clearTimeout(dataRetryTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const syncUnsynced = () => {
      setUnsyncedKeys(getUnsyncedLiburanKeysForDate(selectedDate));
    };
    const tryFlush = () => {
      if (!hasPendingLiburanWrites()) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void flushLiburanWriteRetryQueues({
        sendD1: isD1Available() ? upsertLaporanItem : undefined,
        sendSheet: isSheetsLoggingEnabled() ? sendHolidaySheetRetryPayload : undefined,
      }).finally(syncUnsynced);
    };
    syncUnsynced();
    // Hanya flush sekali saat mount atau saat koneksi kembali online (tanpa auto-polling interval)
    tryFlush();
    window.addEventListener(LIBURAN_SYNC_QUEUE_EVENT, syncUnsynced);
    window.addEventListener('online', tryFlush);
    return () => {
      window.removeEventListener(LIBURAN_SYNC_QUEUE_EVENT, syncUnsynced);
      window.removeEventListener('online', tryFlush);
    };
  }, [selectedDate]);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoImgFailed, setPhotoImgFailed] = useState(false);
  const [photoStatus, setPhotoStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [faceEnrollOpen, setFaceEnrollOpen] = useState(false);
  const [editBiodataOpen, setEditBiodataOpen] = useState(false);
  const [biodataNotice, setBiodataNotice] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [kegiatanFilter, setKegiatanFilter] = useState<'semua' | 'sudah' | 'belum'>('semua');
  const checklistRef = useRef<HTMLDivElement | null>(null);
  const serverClockAnchorRef = useRef<{ serverEpochMs: number; capturedAtMs: number } | null>(null);
  const [serverClockTick, setServerClockTick] = useState(0);

  useEffect(() => {
    const parsedEpoch = parseServerWibIsoToEpochMs(liburanData?.serverNowIso);
    const nowMono = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (liburanData?.serverTimeVerified && parsedEpoch !== null) {
      serverClockAnchorRef.current = {
        serverEpochMs: parsedEpoch,
        capturedAtMs: nowMono,
      };
      setServerClockTick((t) => t + 1);
    } else if (liburanData && !liburanData.serverTimeVerified) {
      serverClockAnchorRef.current = {
        serverEpochMs: parsedEpoch ?? Date.now(),
        capturedAtMs: nowMono,
      };
      setServerClockTick((t) => t + 1);
    }
  }, [liburanData?.serverNowIso, liburanData?.serverTimeVerified]);

  useEffect(() => {
    if (section !== 'kegiatan_rumah') return;
    const timer = window.setInterval(() => {
      setServerClockTick((t) => t + 1);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [section]);

  const currentServerWib = useMemo(() => {
    void serverClockTick;
    const anchor = serverClockAnchorRef.current;
    if (!anchor) return null;
    const nowMono = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsedMs = Math.max(0, nowMono - anchor.capturedAtMs);
    return getJakartaTimePartsFromEpoch(anchor.serverEpochMs + elapsedMs);
  }, [serverClockTick]);

  const handleChangeProfilePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !profil) return;

    if (!file.type.startsWith('image/')) {
      setPhotoStatus({ type: 'err', text: 'File harus berupa gambar (JPG, PNG, atau WebP).' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setPhotoStatus({ type: 'err', text: 'Ukuran file gambar maksimal 5 MB.' });
      return;
    }

    setPhotoUploading(true);
    setPhotoStatus(null);
    try {
      const uploaded = await uploadSantriPhoto(file, profil.nis || profil.nama);
      const updated = await updateMySantriPhoto(uploaded.url);
      updateSantriInList(updated.data);
      onUserUpdated?.({ ...user, fotoUrl: updated.data.fotoUrl ?? uploaded.url });
      setPhotoImgFailed(false);
      setPhotoStatus({
        type: 'ok',
        text: updated.queued
          ? updated.message ||
            `Foto profil (${uploaded.sizeKb} KB) tersimpan di perangkat dan menunggu koneksi untuk sinkronisasi ke Cloudflare D1.`
          : `Foto profil berhasil diperbarui (${uploaded.sizeKb} KB).`,
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      const friendly =
        !raw || /abort|timeout|timed out|failed to fetch|network|load failed/i.test(raw)
          ? 'Koneksi sedang lambat atau offline. Foto profil belum sempat terkirim — silakan coba lagi saat jaringan stabil.'
          : raw;
      setPhotoStatus({
        type: 'err',
        text: friendly,
      });
    } finally {
      setPhotoUploading(false);
    }
  };

  const mergeConfirmedIntoLiburanData = useCallback(
    (incoming: MonitoringLiburanResponse): MonitoringLiburanResponse => {
      const pendingMap = confirmedMutationsRef.current;
      if (pendingMap.size === 0 || !incoming?.santriReports?.length) return incoming;

      const updatedReports = incoming.santriReports.map((report) => {
        let changed = false;
        let nextUzurHariIni = report.uzurHariIni;
        let nextUzurCatatan = report.uzurCatatan ?? null;

        const uzurKey = `${report.santriId}::${incoming.tanggalTerpilih}::${UZUR_SENTINEL_KEGIATAN_ID}`;
        const pendingUzur = pendingMap.get(uzurKey);
        if (pendingUzur) {
          const parsedUzur = parseUzurDayCatatan(pendingUzur.catatan);
          if (report.uzurHariIni === parsedUzur.active && (report.uzurCatatan ?? null) === parsedUzur.note) {
            pendingMap.delete(uzurKey);
          } else {
            nextUzurHariIni = parsedUzur.active;
            nextUzurCatatan = parsedUzur.note;
            changed = true;
          }
        }

        const nextDetails = report.detailHarian.map((item) => {
          const key = `${report.santriId}::${incoming.tanggalTerpilih}::${item.kegiatanId}`;
          const saved = pendingMap.get(key);
          if (!saved) return item;
          const parsedCatatan = parseLiburanItemCatatan(saved.catatan);
          if (
            item.status === saved.status &&
            (saved.status !== 'sudah' || Boolean(item.waktuPengisian)) &&
            (item.catatan ?? null) === (parsedCatatan.displayText ?? null)
          ) {
            pendingMap.delete(key);
            return item;
          }
          if (item.status === 'sudah' && saved.status !== 'sudah') {
            pendingMap.delete(key);
            return item;
          }
          changed = true;
          return {
            ...item,
            status: saved.status,
            waktuPengisian: saved.waktuPengisian ?? item.waktuPengisian ?? null,
            catatan: parsedCatatan.displayText,
            tidakDilaksanakan: saved.status === 'belum' && parsedCatatan.isTidakDilaksanakan,
            alasanSingkat:
              saved.status === 'belum' && parsedCatatan.isTidakDilaksanakan
                ? parsedCatatan.reason
                : null,
          };
        });

        if (!changed) return report;

        const sudahSelesai = nextDetails.filter((d) => d.status === 'sudah').length;
        const totalKegiatan = report.totalKegiatan || nextDetails.length;
        const belumSelesai = Math.max(0, totalKegiatan - sudahSelesai);
        const persentase = computeLiburanPercentage(sudahSelesai, totalKegiatan);
        const filledTimes = nextDetails
          .filter((d) => d.status === 'sudah' && d.waktuPengisian)
          .map((d) => d.waktuPengisian as string)
          .sort();
        return {
          ...report,
          uzurHariIni: nextUzurHariIni,
          uzurCatatan: nextUzurCatatan,
          detailHarian: nextDetails,
          sudahSelesai,
          belumSelesai,
          persentase,
          sudahMengisiTanggalIni: sudahSelesai > 0,
          waktuPengisianTerakhir:
            filledTimes.length > 0 ? filledTimes[filledTimes.length - 1] : report.waktuPengisianTerakhir,
        };
      });

      return { ...incoming, santriReports: updatedReports };
    },
    []
  );

  const patchSwrLiburanSnapshot = useCallback(
    (nextLiburan: MonitoringLiburanResponse, nextSelectedDate: string) => {
      // Tulis balik max-wins ke kunci snapshot bersama agar Superadmin/Pengurus langsung melihat update terbaru
      if (nextLiburan?.tanggalTerpilih) {
        writeLiburanSnapshot(nextLiburan);
      }
      const existing =
        swrCache.getSnapshot<SantriCacheSnapshot>(cacheKey) ??
        readPortalLocalCache<SantriCacheSnapshot>(cacheKey);
      if (!existing) return;
      const nextSnapshot: SantriCacheSnapshot = {
        ...existing.data,
        liburanData: nextLiburan,
        selectedDate: nextSelectedDate,
      };
      swrCache.setSnapshot<SantriCacheSnapshot>(cacheKey, nextSnapshot);
      writePortalLocalCache(cacheKey, nextSnapshot);
    },
    [cacheKey, swrCache]
  );

  const loadLiburan = useCallback(
    async (tgl?: string) => {
      const seq = ++liburanReqSeqRef.current;
      isLoadingLiburanRef.current = true;
      try {
        const params = new URLSearchParams({ refresh: '1' });
        if (tgl) params.set('tanggal', tgl);
        const rawRes = await apiRequest<MonitoringLiburanResponse>(
          `/api/liburan/monitoring?${params.toString()}`
        );
        if (seq !== liburanReqSeqRef.current) return;
        const mergedRes = mergeConfirmedIntoLiburanData(rawRes);
        const sharedExisting = readLiburanSnapshot(mergedRes.tanggalTerpilih)?.data ?? null;
        const maxWinsRes = sharedExisting
          ? mergeLiburanMonitoringResponses(sharedExisting, mergedRes).merged
          : mergedRes;
        setLiburanData(maxWinsRes);
        setSelectedDate(maxWinsRes.tanggalTerpilih);
        patchSwrLiburanSnapshot(maxWinsRes, maxWinsRes.tanggalTerpilih);
        liburanAutoRetryUsedRef.current = false;
      } finally {
        if (seq === liburanReqSeqRef.current) {
          isLoadingLiburanRef.current = false;
        }
      }
    },
    [mergeConfirmedIntoLiburanData, patchSwrLiburanSnapshot]
  );

  const refreshLiburanSafe = useCallback(
    (tgl?: string, force = false) => {
      const now = Date.now();
      if (force) {
        liburanAutoRetryUsedRef.current = false;
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
      } else if (!tgl) {
        if (isLoadingLiburanRef.current) return;
        if (now - lastLiburanRefreshAtRef.current < 2_000) return;
      }
      lastLiburanRefreshAtRef.current = now;
      void loadLiburan(tgl).catch((err) => {
        setLiburanError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat data laporan liburan terbaru dari server.'
        );
        // Maksimal 1x retry otomatis bila gagal (tidak melakukan fetch ulang berantai)
        if (
          !force &&
          !liburanAutoRetryUsedRef.current &&
          (typeof navigator === 'undefined' || navigator.onLine !== false)
        ) {
          liburanAutoRetryUsedRef.current = true;
          if (retryTimerRef.current !== null) {
            window.clearTimeout(retryTimerRef.current);
          }
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            if (isLoadingLiburanRef.current) return;
            void loadLiburan(tgl).catch(() => {
              // Hentikan retry otomatis; tampilkan banner inline agar user dapat menekan Coba Lagi
            });
          }, 1_500);
        }
      });
    },
    [loadLiburan]
  );

  const loadData = useCallback(async () => {
    if (isLoadingDataRef.current) return;
    isLoadingDataRef.current = true;
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    const seq = ++liburanReqSeqRef.current;
    try {
      let liburanLoadErr: string | null = null;
      const settled = await Promise.allSettled([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian'),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman?portalRole=santri'),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
        apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
        apiRequest<{ tagihan: TagihanRecord[] }>('/api/keuangan'),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring?refresh=1&sheet=0'),
        apiRequest<{ data: TickerConfig }>('/api/ticker-config'),
        apiRequest<{ data: KelasRecord[] }>('/api/kelas'),
        apiRequest<{ data: JenjangRecord[] }>('/api/jenjang'),
      ]);
      const pickVal = <T,>(idx: number, fallback: T): T => {
        const entry = settled[idx];
        return entry && entry.status === 'fulfilled' ? (entry.value as T) : fallback;
      };
      const libEntry = settled[10];
      if (libEntry && libEntry.status === 'rejected') {
        liburanLoadErr =
          libEntry.reason instanceof Error
            ? libEntry.reason.message
            : 'Gagal memuat data laporan liburan terbaru dari server.';
      }
      const snt = pickVal<{ data: SantriRecord[] }>(0, { data: [] });
      const jdw = pickVal<{ data: JadwalHarianItem[] }>(1, { data: [] });
      const jpl = pickVal<{ data: JadwalPelajaranItem[] }>(2, { data: [] });
      const abs = pickVal<{ data: AbsensiRecord[] }>(3, { data: [] });
      const nil = pickVal<{ data: NilaiRecord[] }>(4, { data: [] });
      const hfl = pickVal<{ data: HafalanRecord[] }>(5, { data: [] });
      const pgm = pickVal<{ data: PengumumanRecord[] }>(6, { data: [] });
      const dsp = pickVal<{ data: KedisiplinanRecord[] }>(7, { data: [] });
      const izn = pickVal<{ data: PerizinanRecord[] }>(8, { data: [] });
      const keu = pickVal<{ tagihan: TagihanRecord[] }>(9, { tagihan: [] });
      const lib = pickVal<MonitoringLiburanResponse | null>(10, null);
      const tck = pickVal<{ data: TickerConfig | null }>(11, { data: null });
      const kls = pickVal<{ data: KelasRecord[] }>(12, { data: [] });
      const jnj = pickVal<{ data: JenjangRecord[] }>(13, { data: [] });
      const nextSantriList = Array.isArray(snt?.data) ? snt.data : [];
      const nextJadwal = Array.isArray(jdw?.data) ? jdw.data : [];
      const nextJadwalPelajaran = Array.isArray(jpl?.data) ? jpl.data : [];
      const nextAbsensi = Array.isArray(abs?.data) ? abs.data : [];
      const nextNilai = Array.isArray(nil?.data) ? nil.data : [];
      const nextHafalan = Array.isArray(hfl?.data) ? hfl.data : [];
      const nextPengumuman = Array.isArray(pgm?.data) ? pgm.data : [];
      const nextKedisiplinan = Array.isArray(dsp?.data) ? dsp.data : [];
      const nextPerizinan = Array.isArray(izn?.data) ? izn.data : [];
      const nextTagihan = Array.isArray(keu?.tagihan) ? keu.tagihan : [];
      const nextTickerConfig = tck?.data ?? null;
      const nextKelasList = Array.isArray(kls?.data) ? kls.data : [];
      const nextJenjangList = Array.isArray(jnj?.data) ? jnj.data : [];
      const isLatestLiburanResp =
        Boolean(lib) && seq === liburanReqSeqRef.current && !liburanMutatingRef.current;
      let nextLiburanData: MonitoringLiburanResponse | null = latestLiburanDataRef.current ?? null;
      if (isLatestLiburanResp && lib) {
        const withConfirmed = mergeConfirmedIntoLiburanData(lib);
        const sharedSnap = readLiburanSnapshot(withConfirmed.tanggalTerpilih)?.data ?? null;
        const baseSnap =
          sharedSnap ??
          (latestLiburanDataRef.current &&
          latestLiburanDataRef.current.tanggalTerpilih === withConfirmed.tanggalTerpilih
            ? latestLiburanDataRef.current
            : null);
        nextLiburanData = baseSnap
          ? mergeLiburanMonitoringResponses(baseSnap, withConfirmed).merged
          : withConfirmed;
      }
      const nextSelectedDate = isLatestLiburanResp
        ? nextLiburanData?.tanggalTerpilih ?? ''
        : latestLiburanDataRef.current?.tanggalTerpilih ?? '';
      if (liburanLoadErr && !liburanMutatingRef.current) {
        setLiburanError(liburanLoadErr);
      }

      setSantriList(nextSantriList);
      setJadwal(nextJadwal);
      setJadwalPelajaran(nextJadwalPelajaran);
      setRawAbsensi(nextAbsensi);
      setRawNilai(nextNilai);
      setRawHafalan(nextHafalan);
      setPengumuman(nextPengumuman);
      setKedisiplinan(nextKedisiplinan);
      setRawPerizinan(nextPerizinan);
      setTagihan(nextTagihan);
      if (isLatestLiburanResp) {
        setLiburanData(nextLiburanData);
        setSelectedDate(nextSelectedDate);
      }
      setTickerConfig(nextTickerConfig);
      setKelasList(nextKelasList);
      setJenjangList(nextJenjangList);
      hasLoadedRef.current = true;
      dataAutoRetryUsedRef.current = false;
      setCriticalNotice(null);
      const nextSnapshot: SantriCacheSnapshot = {
        santriList: nextSantriList,
        jadwal: nextJadwal,
        jadwalPelajaran: nextJadwalPelajaran,
        absensi: nextAbsensi,
        nilai: nextNilai,
        hafalan: nextHafalan,
        pengumuman: nextPengumuman,
        kedisiplinan: nextKedisiplinan,
        perizinan: nextPerizinan,
        tagihan: nextTagihan,
        liburanData: nextLiburanData,
        tickerConfig: nextTickerConfig,
        kelasList: nextKelasList,
        jenjangList: nextJenjangList,
        selectedDate: nextSelectedDate,
      };
      swrCache.setSnapshot<SantriCacheSnapshot>(cacheKey, nextSnapshot);
      writePortalLocalCache(cacheKey, nextSnapshot);
      if (isLatestLiburanResp && nextLiburanData?.tanggalTerpilih) {
        writeLiburanSnapshot(nextLiburanData);
      }
    } catch {
      const friendlyMsg =
        'Sebagian data kegiatan belum berhasil dimuat saat ini. Periksa sambungan internet lalu coba lagi.';
      setLiburanError(friendlyMsg);
      setCriticalNotice(null);
      // Maksimal 1x retry otomatis bila gagal saat awal muat
      if (
        !dataAutoRetryUsedRef.current &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        dataAutoRetryUsedRef.current = true;
        if (dataRetryTimerRef.current !== null) {
          window.clearTimeout(dataRetryTimerRef.current);
        }
        dataRetryTimerRef.current = window.setTimeout(() => {
          dataRetryTimerRef.current = null;
          if (!isLoadingDataRef.current && !liburanMutatingRef.current) {
            void loadData();
          }
        }, 1_500);
      }
    } finally {
      isLoadingDataRef.current = false;
      lastLoadDataDoneAtRef.current = Date.now();
      setLoading(false);
      if (pendingRemoteRefreshRef.current && !liburanMutatingRef.current) {
        pendingRemoteRefreshRef.current = false;
        void loadData();
      }
    }
  }, [cacheKey, mergeConfirmedIntoLiburanData, swrCache]);

  const handleSaveMyBiodata = async (_id: string, payload: Record<string, unknown>) => {
    const res = await updateMySantriBiodata(payload);
    updateSantriInList(res.data);
    setBiodataNotice('Data diri, alamat asal, dan data keluarga/wali berhasil disimpan ke sistem.');
    await loadData();
  };

  useEffect(() => {
    if (
      hasLoadedRef.current &&
      lastLoadDataDoneAtRef.current > 0 &&
      Date.now() - lastLoadDataDoneAtRef.current < PORTAL_REALTIME_COOLDOWN_MS
    ) {
      return;
    }
    void loadData();
  }, [loadData]);

  useEffect(() => {
    liburanMutatingRef.current = Boolean(togglingId || uzurSaving);
  }, [togglingId, uzurSaving]);

  useEffect(() => {
    let debounceTimer: number | null = null;
    const onRealtimeSync = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; freshFromRemote?: boolean }>).detail;
      const key = detail?.key;
      const freshFromRemote = Boolean(detail?.freshFromRemote);
      if (key === 'deviceTokens') return;
      if (liburanMutatingRef.current || isLoadingDataRef.current) {
        if (freshFromRemote) {
          pendingRemoteRefreshRef.current = true;
        } else {
          pendingRealtimeRefreshRef.current = true;
        }
        return;
      }
      if (freshFromRemote) {
        void loadData();
        return;
      }
      if (
        lastLoadDataDoneAtRef.current > 0 &&
        Date.now() - lastLoadDataDoneAtRef.current < PORTAL_REALTIME_COOLDOWN_MS
      ) {
        return;
      }
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (liburanMutatingRef.current || isLoadingDataRef.current) {
          pendingRealtimeRefreshRef.current = true;
          return;
        }
        void loadData();
      }, 800);
    };
    const onForegroundResume = () => {
      if (document.visibilityState !== 'visible') return;
      if (liburanMutatingRef.current || isLoadingDataRef.current) return;
      if (
        lastLoadDataDoneAtRef.current > 0 &&
        Date.now() - lastLoadDataDoneAtRef.current < PORTAL_REALTIME_COOLDOWN_MS
      ) {
        return;
      }
      void loadData();
    };
    window.addEventListener(REALTIME_SYNC_EVENT, onRealtimeSync);
    window.addEventListener('focus', onForegroundResume);
    window.addEventListener('online', onForegroundResume);
    document.addEventListener('visibilitychange', onForegroundResume);
    return () => {
      window.removeEventListener(REALTIME_SYNC_EVENT, onRealtimeSync);
      window.removeEventListener('focus', onForegroundResume);
      window.removeEventListener('online', onForegroundResume);
      document.removeEventListener('visibilitychange', onForegroundResume);
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
    };
  }, [loadData]);

  const activePhotoUrl = profil?.fotoUrl || user.fotoUrl || '';

  useEffect(() => {
    setPhotoImgFailed(false);
  }, [activePhotoUrl]);

  // Auto-reset otomatis tepat saat pergantian tanggal WIB pukul 00:00 atau saat layar HP/tab kembali dibuka
  useEffect(() => {
    if (!liburanData?.hariIni) return;

    const checkDayRollover = () => {
      const anchor = serverClockAnchorRef.current;
      const nowWibDate = anchor
        ? getJakartaTimePartsFromEpoch(
            anchor.serverEpochMs +
              Math.max(
                0,
                (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
                  anchor.capturedAtMs
              )
          ).date
        : getJakartaTimePartsFromEpoch(Date.now()).date;

      if (nowWibDate !== liburanData.hariIni && lastRolloverDateRef.current !== nowWibDate) {
        lastRolloverDateRef.current = nowWibDate;
        confirmedMutationsRef.current.clear();
        setLiburanError(null);
        setLiburanNotice(null);
        setItemFeedback(null);
        refreshLiburanSafe();
      }
    };

    const intervalId = window.setInterval(checkDayRollover, 30_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkDayRollover();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [liburanData?.hariIni, refreshLiburanSafe]);

  const myLiburanReport = useMemo(
    () =>
      currentSantri
        ? liburanData?.santriReports.find((r) => r.santriId === currentSantri.id) ?? null
        : null,
    [liburanData, currentSantri]
  );
  const config = liburanData?.config ?? null;
  const isPesertaLiburan = Boolean(
    profil && config?.pesertaSantriIds?.includes(profil.id)
  );
  const isModeLiburanUnsynced = Boolean(
    config &&
      (config.statusEfektif === 'belum_tersinkron' ||
        (config.configSynced !== true &&
          config.id === 'lib-default' &&
          !config.aktif &&
          !String(config.namaPeriode ?? '').trim()))
  );
  const isModeLiburanAktif = Boolean(
    config && config.aktif && config.statusEfektif === 'aktif' && isPesertaLiburan
  );
  const effectiveTodayWib = currentServerWib?.date ?? liburanData?.hariIni ?? '';
  const effectiveMinutesWib = currentServerWib?.minutesOfDay ?? null;
  const isTodaySelected = Boolean(
    liburanData && selectedDate && effectiveTodayWib && selectedDate === effectiveTodayWib
  );
  // Hanya tanggal hari ini (WIB server) yang boleh dicentang; tanggal lampau/depan otomatis terkunci.
  // Saat konfigurasi modeLiburan belum tersinkron dari D1, jangan kunci entri sah hari ini.
  const canFillSelectedDate = Boolean(
    config &&
      liburanData &&
      isTodaySelected &&
      ((isModeLiburanAktif &&
        selectedDate >= config.tanggalMulai &&
        selectedDate <= config.tanggalBerakhir) ||
        isModeLiburanUnsynced)
  );

  const {
    notifications: visiblePengumuman,
    unreadCount,
    isRead,
    markAsRead,
    markAllAsRead,
  } = useNotificationInbox(user, pengumuman);

  // Clean 5-menu structure dedicated strictly to Santri (zero admin/finance/other-santri menus)
  const navItems: NavItem[] = [
    { id: 'beranda', label: 'Dashboard', shortLabel: 'Beranda', icon: LayoutDashboard },
    { id: 'jadwal', label: 'Jadwal Kegiatan', shortLabel: 'Jadwal', icon: CalendarClock },
    {
      id: 'kegiatan_rumah',
      label: isModeLiburanAktif
        ? 'Kegiatan Selama Liburan'
        : 'Laporan Kegiatan Rumah',
      shortLabel: 'Liburan',
      icon: ClipboardCheck,
      badgeCount:
        isModeLiburanAktif && myLiburanReport ? myLiburanReport.belumSelesai : undefined,
    },
    { id: 'riwayat', label: 'Riwayat Kegiatan', shortLabel: 'Riwayat', icon: History },
    { id: 'pengumuman', label: 'Pengumuman', shortLabel: 'Info', icon: Bell },
  ];

  const filteredJadwal = useMemo(() => {
    if (bagianFilter === 'Semua') return jadwal;
    return jadwal.filter((j) => j.bagian === bagianFilter);
  }, [jadwal, bagianFilter]);

  const rataNilai =
    nilai.length > 0
      ? Math.round((nilai.reduce((a, b) => a + b.nilaiAkhir, 0) / nilai.length) * 10) / 10
      : 0;

  const applyConfirmedRecordLocally = useCallback(
    (saved: LaporanKegiatanRumahRecord) => {
      const naturalKey = `${saved.santriId}::${saved.tanggal}::${saved.kegiatanId}`;
      confirmedMutationsRef.current.set(naturalKey, saved);
      liburanReqSeqRef.current += 1;
      setLiburanData((prev) => {
        if (!prev) return prev;
        const merged = mergeConfirmedIntoLiburanData(prev);
        patchSwrLiburanSnapshot(merged, merged.tanggalTerpilih);
        return merged;
      });
    },
    [mergeConfirmedIntoLiburanData, patchSwrLiburanSnapshot]
  );

  const isStorageFullFailure = (err: unknown): boolean => {
    if (err instanceof ApiError && err.status === 507) return true;
    const msg = err instanceof Error ? err.message : '';
    return /penyimpanan.*penuh|quota/i.test(msg);
  };

  const isRetryableChecklistError = (err: unknown): boolean => {
    if (isStorageFullFailure(err)) return false;
    if (
      err instanceof ApiError &&
      [400, 401, 403, 404, 409, 422].includes(err.status)
    ) {
      return false;
    }
    return true;
  };

  const toFriendlySantriError = (err: unknown, fallback: string): string => {
    if (isStorageFullFailure(err)) {
      return 'Ruang penyimpanan perangkat penuh sehingga catatan belum tersimpan. Kosongkan sedikit ruang lalu coba lagi.';
    }
    const raw = err instanceof Error ? err.message : '';
    if (!raw || /402|502|503|507|supabase|payment required|quota|timeout|failed to fetch|cors|network/i.test(raw)) {
      return fallback;
    }
    return raw.replace(/\bserver\b/gi, 'layanan');
  };

  const handleToggleKegiatan = async (
    kegiatanId: string,
    currentStatus: 'sudah' | 'belum',
    jadwalWaktu?: string,
    kategori?: string | null
  ) => {
    if (!canFillSelectedDate) {
      const msg =
        'Pengisian hanya berlaku untuk tanggal hari ini (WIB). Tanggal lampau atau depan terkunci otomatis.';
      setLiburanError(msg);
      setItemFeedback({ kegiatanId, type: 'err', text: msg });
      return;
    }
    if (currentStatus === 'sudah') {
      const msg = 'Kegiatan yang sudah diselesaikan terkunci dan tidak dapat diubah kembali.';
      setLiburanError(msg);
      setItemFeedback({ kegiatanId, type: 'err', text: msg });
      return;
    }
    if (currentServerWib === null) {
      const msg =
        'Waktu pelaksanaan belum dapat dipastikan. Pastikan internet aktif lalu muat ulang halaman.';
      setLiburanError(msg);
      setItemFeedback({ kegiatanId, type: 'err', text: msg });
      return;
    }
    const windowEval = evaluateLiburanItemTimeWindow({
      jadwalWaktu,
      status: currentStatus,
      selectedDate,
      serverTodayDate: effectiveTodayWib,
      serverMinutesOfDay: effectiveMinutesWib,
      isUzurDay: Boolean(myLiburanReport?.uzurHariIni),
      kategori,
    });
    if (!windowEval.canToggle) {
      const msg =
        windowEval.state === 'uzur_exempt'
          ? 'Hari ini ditandai Berhalangan (Uzur). Item ibadah khusus dikecualikan dari status mangkir/takzir.'
          : windowEval.state === 'before_start'
          ? `${windowEval.label}. Centang hanya dibuka sesuai rentang jadwal WIB.`
          : windowEval.state === 'expired'
          ? `Waktu pelaksanaan kegiatan sudah terlewat (batas ${windowEval.endTime} WIB). Hubungi Wali/Pengurus bila perlu koreksi data.`
          : windowEval.label;
      setLiburanError(msg);
      setItemFeedback({ kegiatanId, type: 'err', text: msg });
      return;
    }
    setLiburanError(null);
    setLiburanNotice(null);
    setItemFeedback(null);
    setCriticalNotice(null);
    setTogglingId(kegiatanId);
    liburanMutatingRef.current = true;
    const targetTanggal = effectiveTodayWib || selectedDate;
    try {
      const res = await apiRequest<{ data: LaporanKegiatanRumahRecord }>('/api/liburan/laporan', {
        method: 'POST',
        body: {
          kegiatanId,
          tanggal: targetTanggal,
          status: 'sudah',
        },
      });
      if (res?.data) {
        applyConfirmedRecordLocally(res.data);
      }
      if (tidakDilaksanakanItemId === kegiatanId) {
        setTidakDilaksanakanItemId(null);
        setOptionalNote('');
      }
      const okMsg = 'Catatan kegiatan berhasil disimpan.';
      setLiburanNotice(okMsg);
      setItemFeedback({ kegiatanId, type: 'ok', text: okMsg });
      setUnsyncedKeys(getUnsyncedLiburanKeysForDate(targetTanggal));
    } catch (err) {
      // Lepas semua state pengunci klik dashboard dan tampilkan pesan inline saja (tanpa modal overlay)
      pendingRealtimeRefreshRef.current = false;
      setCriticalNotice(null);
      setLoading(false);
      if (isRetryableChecklistError(err) && currentSantri && targetTanggal) {
        const nowIso = new Date().toISOString();
        const rawErr = err instanceof Error ? err.message : 'offline';
        const kegiatanMeta = myLiburanReport?.detailHarian.find(
          (d) => d.kegiatanId === kegiatanId
        );
        enqueueD1LaporanRetry(
          {
            id: `${currentSantri.id}__${targetTanggal}__${kegiatanId}`,
            santri_id: currentSantri.id,
            tanggal: targetTanggal,
            item_key: kegiatanId,
            status: 'sudah',
            updated_at: nowIso,
            source: 'portal',
          },
          rawErr
        );
        applyConfirmedRecordLocally({
          id: `${currentSantri.id}__${targetTanggal}__${kegiatanId}`,
          periodeLiburanId: config?.id ?? '',
          santriId: currentSantri.id,
          namaSantri: currentSantri.nama,
          tanggal: targetTanggal,
          kegiatanId,
          namaKegiatan: kegiatanMeta?.nama ?? kegiatanId,
          status: 'sudah',
          waktuPengisian: nowIso,
          catatan: null,
        });
        if (tidakDilaksanakanItemId === kegiatanId) {
          setTidakDilaksanakanItemId(null);
          setOptionalNote('');
        }
        setUnsyncedKeys(getUnsyncedLiburanKeysForDate(targetTanggal));
        const queuedMsg = 'Tersimpan di perangkat (menunggu sinkronisasi saat koneksi stabil).';
        setLiburanNotice(queuedMsg);
        setItemFeedback({ kegiatanId, type: 'ok', text: queuedMsg });
      } else {
        const errMsg = toFriendlySantriError(
          err,
          'Catatan belum berhasil disimpan. Silakan coba lagi sebentar.'
        );
        setLiburanError(errMsg);
        setItemFeedback({ kegiatanId, type: 'err', text: errMsg });
      }
    } finally {
      setTogglingId(null);
      liburanMutatingRef.current = false;
      pendingRealtimeRefreshRef.current = false;
    }
  };

  const handleSaveTidakDilaksanakan = async (
    kegiatanId: string,
    currentStatus: 'sudah' | 'belum',
    jadwalWaktu?: string,
    kategori?: string | null
  ) => {
    if (!canFillSelectedDate) {
      const msg =
        'Pengisian hanya berlaku untuk tanggal hari ini (WIB). Tanggal lampau atau depan terkunci otomatis.';
      setLiburanError(msg);
      setItemFeedback({ kegiatanId, type: 'err', text: msg });
      return;
    }
    if (currentStatus === 'sudah') {
      const msg = 'Kegiatan yang sudah diselesaikan terkunci dan tidak dapat diubah kembali.';
      setLiburanError(msg);
      setItemFeedback({ kegiatanId, type: 'err', text: msg });
      return;
    }
    if (currentServerWib === null) {
      const msg =
        'Waktu pelaksanaan belum dapat dipastikan. Pastikan internet aktif lalu muat ulang halaman.';
      setLiburanError(msg);
      setItemFeedback({ kegiatanId, type: 'err', text: msg });
      return;
    }
    const windowEval = evaluateLiburanItemTimeWindow({
      jadwalWaktu,
      status: currentStatus,
      selectedDate,
      serverTodayDate: effectiveTodayWib,
      serverMinutesOfDay: effectiveMinutesWib,
      isUzurDay: Boolean(myLiburanReport?.uzurHariIni),
      kategori,
    });
    if (!windowEval.canToggle) {
      setLiburanError(windowEval.label);
      setItemFeedback({ kegiatanId, type: 'err', text: windowEval.label });
      return;
    }
    setLiburanError(null);
    setLiburanNotice(null);
    setItemFeedback(null);
    setCriticalNotice(null);
    setTogglingId(kegiatanId);
    liburanMutatingRef.current = true;
    try {
      const res = await apiRequest<{ data: LaporanKegiatanRumahRecord }>('/api/liburan/laporan', {
        method: 'POST',
        body: {
          kegiatanId,
          tanggal: effectiveTodayWib || selectedDate,
          status: 'belum',
          alasanTidakDilaksanakan: selectedReason,
          catatanTambahan: optionalNote.trim() || undefined,
        },
      });
      if (res?.data) {
        applyConfirmedRecordLocally(res.data);
      }
      setTidakDilaksanakanItemId(null);
      setOptionalNote('');
      const okMsg = 'Alasan tidak dilaksanakan berhasil disimpan.';
      setLiburanNotice(okMsg);
      setItemFeedback({ kegiatanId, type: 'ok', text: okMsg });
    } catch (err) {
      pendingRealtimeRefreshRef.current = false;
      setCriticalNotice(null);
      setLoading(false);
      const errMsg = toFriendlySantriError(
        err,
        'Alasan belum berhasil disimpan. Silakan coba lagi sebentar.'
      );
      setLiburanError(errMsg);
      setItemFeedback({ kegiatanId, type: 'err', text: errMsg });
    } finally {
      setTogglingId(null);
      liburanMutatingRef.current = false;
      pendingRealtimeRefreshRef.current = false;
    }
  };

  const handleToggleUzurHari = async (nextActive: boolean) => {
    if (!canFillSelectedDate) {
      setLiburanError(
        'Status Berhalangan (Uzur) hanya dapat diubah pada tanggal hari ini (WIB).'
      );
      return;
    }
    if (currentServerWib === null) {
      setLiburanError(
        'Waktu pelaksanaan belum dapat dipastikan. Pastikan internet aktif lalu muat ulang halaman.'
      );
      return;
    }
    setLiburanError(null);
    setLiburanNotice(null);
    setCriticalNotice(null);
    setUzurSaving(true);
    liburanMutatingRef.current = true;
    try {
      const res = await apiRequest<{ data: LaporanKegiatanRumahRecord }>('/api/liburan/laporan', {
        method: 'POST',
        body: {
          kegiatanId: UZUR_SENTINEL_KEGIATAN_ID,
          tanggal: effectiveTodayWib || selectedDate,
          uzurToggle: true,
          uzurAktif: nextActive,
        },
      });
      if (res?.data) {
        applyConfirmedRecordLocally(res.data);
      }
      setTidakDilaksanakanItemId(null);
      setLiburanNotice(
        nextActive
          ? 'Status Berhalangan (Uzur) berhasil disimpan.'
          : 'Status Berhalangan (Uzur) dinonaktifkan dan berhasil disimpan.'
      );
    } catch (err) {
      pendingRealtimeRefreshRef.current = false;
      setCriticalNotice(null);
      setLoading(false);
      const errMsg = toFriendlySantriError(
        err,
        'Status Berhalangan (Uzur) belum berhasil diperbarui. Silakan coba lagi sebentar.'
      );
      setLiburanError(errMsg);
    } finally {
      setUzurSaving(false);
      liburanMutatingRef.current = false;
      pendingRealtimeRefreshRef.current = false;
    }
  };

  const handleChangeTanggal = async (tgl: string) => {
    setLiburanError(null);
    setLiburanNotice(null);
    setItemFeedback(null);
    setSelectedDate(tgl);
    try {
      await loadLiburan(tgl);
    } catch (err) {
      setLiburanError(
        err instanceof Error ? err.message : 'Gagal memuat laporan untuk tanggal yang dipilih.'
      );
    }
  };

  return (
    <PortalShell
      user={user}
      avatarUrl={activePhotoUrl}
      navItems={navItems}
      activeSection={section}
      onSelectSection={(id) => {
        setLiburanError(null);
        setCriticalNotice(null);
        setSection(id);
      }}
      onLogout={onLogout}
      accessWarning={accessWarning}
      onDismissWarning={onDismissWarning}
    >
      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <SantriSectionErrorBoundary
          resetKey={section}
          onGoHome={() => {
            setLiburanError(null);
            setSection('beranda');
          }}
        >
        <div className="space-y-5">
          {section !== 'beranda' && (
            <BackToBerandaButton
              onClick={() => {
                setLiburanError(null);
                setSection('beranda');
              }}
            />
          )}
          {/* Fallback aman saat data profil santri belum tersedia atau salah satu modul D1 kosong */}
          {!profil && (section === 'beranda' || section === 'profil' || section === 'riwayat') && (
            <DataPanel title="Data Santri Sedang Disinkronkan">
              <div className="space-y-3 text-xs text-[#4C635A] dark:text-slate-300">
                <p>
                  Profil santri{' '}
                  <strong className="text-[#0B3D2E] dark:text-emerald-200">
                    {user.nama}
                    {user.nis || user.kodeIdentitas ? ` (${user.nis || user.kodeIdentitas})` : ''}
                  </strong>{' '}
                  belum ditemukan pada respons data saat ini atau sebagian modul D1 masih dimuat.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadData()}
                    className="px-3.5 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer hover:brightness-110"
                  >
                    Muat Ulang Data
                  </button>
                </div>
              </div>
            </DataPanel>
          )}
          {/* 1. DASHBOARD SANTRI */}
          {section === 'beranda' && profil && (
            <div className="space-y-3.5 sm:space-y-4">
              {/* Curved Emerald Hero Banner + Overlapping Floating Summary Card */}
              <div>
                <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0B3D2E] to-[#155742] text-white px-4 pt-4 pb-8 sm:px-6 sm:pt-5 sm:pb-9 shadow-md">
                  <div className="islamic-geo-dark absolute inset-0 opacity-60" aria-hidden="true" />
                  <div
                    className="absolute inset-x-0 bottom-0 h-1.5 bg-gradient-to-r from-[#D4AF37]/40 via-[#D4AF37] to-[#D4AF37]/40"
                    aria-hidden="true"
                  />
                  <div className="relative z-10 flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-[#082C21] border-2 border-[#D4AF37] overflow-hidden flex items-center justify-center font-display text-lg sm:text-xl font-bold text-[#D4AF37] shrink-0 shadow-sm">
                        {activePhotoUrl && !photoImgFailed ? (
                          <img
                            src={activePhotoUrl}
                            alt={`Foto ${profil.nama}`}
                            referrerPolicy="no-referrer"
                            onError={() => setPhotoImgFailed(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span>
                            {profil.nama
                              .split(/\s+/)
                              .filter(Boolean)
                              .slice(0, 2)
                              .map((part) => part[0]?.toUpperCase() ?? '')
                              .join('')}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#D4AF37]">
                          Assalamu&apos;alaikum
                        </div>
                        <h1 className="font-display text-lg sm:text-xl font-bold text-white leading-snug mt-0.5 truncate">
                          {profil.nama}
                        </h1>
                        <p className="text-xs text-[#D6ECE2] mt-0.5 leading-snug">
                          NIS <span className="font-mono font-semibold text-white">{profil.nis}</span> ·{' '}
                          {profil.asrama} Kamar {profil.kamar} · {profil.namaKelas}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setNotifModalOpen(true)}
                      aria-label="Buka Pemberitahuan & Pengumuman Pesantren"
                      className="relative min-w-[44px] min-h-[44px] rounded-2xl bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <Bell className="w-5 h-5 text-[#D4AF37]" />
                      {unreadCount > 0 && (
                        <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#D4AF37] text-[#06211A] font-mono text-[10px] font-bold flex items-center justify-center tabular-nums">
                          {unreadCount}
                        </span>
                      )}
                    </button>
                  </div>
                </section>

                {/* Floating White Summary Card */}
                <div className="-mt-5 relative z-10 mx-2 sm:mx-4 rounded-2xl bg-[#FAFDFB] dark:bg-[#0D201A] shadow-md light-card-shadow border border-[#D3E2DA] dark:border-[#1E3B31] p-3 sm:px-5 sm:py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="grid grid-cols-2 sm:flex sm:items-center gap-4 sm:gap-8">
                    <div>
                      <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300">
                        {isModeLiburanAktif && myLiburanReport
                          ? 'Kegiatan Liburan Hari Ini'
                          : 'Capaian Hafalan'}
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums mt-0.5">
                        {isModeLiburanAktif && myLiburanReport
                          ? `${myLiburanReport.sudahSelesai}/${myLiburanReport.totalKegiatan} Selesai (${myLiburanReport.persentase}%)`
                          : (() => {
                              const targetInfo = resolveSantriTargetJuz(profil, kelasList, jenjangList);
                              return formatCapaianHafalanText(
                                profil.capaianJuz,
                                targetInfo.targetJuz,
                                targetInfo.status
                              );
                            })()}
                      </div>
                    </div>
                    <div className="sm:border-l sm:border-slate-200 sm:pl-6">
                      <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300">
                        Poin &amp; Rata-Rata Raport
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#9A721A] dark:text-[#E8C55A] tabular-nums mt-0.5">
                        Poin {profil.poinKedisiplinan} · {rataNilai || '—'}
                      </div>
                    </div>
                  </div>

                  {isModeLiburanAktif && (
                    <button
                      type="button"
                      onClick={() => {
                        setSection('kegiatan_rumah');
                      }}
                      className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                    >
                      <ClipboardCheck className="w-4 h-4 text-[#D4AF37] shrink-0" />
                      <span>Isi Kegiatan Liburan</span>
                    </button>
                  )}
                </div>
              </div>

              <JadwalHariIniTickerCard
                jadwalList={jadwalPelajaran}
                kelasList={[]}
                liburanData={liburanData}
                highlightKelasId={profil.kelasId}
                pengumumanList={pengumuman}
                tickerConfig={tickerConfig}
                portalRole="santri"
                onManageTicker={
                  canUserManageTicker(user)
                    ? () => setTickerManagerOpen(true)
                    : undefined
                }
              />

              {/* Grid Ikon Aplikasi Pastel (Semua Perangkat: HP, Tablet, Desktop) */}
              <div
                className="light-quick-panel grid grid-cols-3 sm:grid-cols-6 gap-2.5 sm:gap-3"
                aria-label="Pintasan Cepat Santri"
              >
                {[
                  {
                    label: 'Jadwal',
                    icon: CalendarClock,
                    tint: 'bg-emerald-100/80 dark:bg-emerald-950/70 text-[#0B3D2E] dark:text-emerald-200',
                    onClick: () => setSection('jadwal'),
                  },
                  {
                    label: 'Liburan',
                    icon: ClipboardCheck,
                    tint: 'bg-amber-100/80 dark:bg-amber-950/60 text-[#9A6700] dark:text-amber-300',
                    onClick: () => {
                      setSection('kegiatan_rumah');
                    },
                  },
                  {
                    label: 'Hafalan',
                    icon: BookOpenCheck,
                    tint: 'bg-sky-100/80 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300',
                    onClick: () => {
                      setRiwayatTab('hafalan');
                      setSection('riwayat');
                    },
                  },
                  {
                    label: 'Nilai',
                    icon: GraduationCap,
                    tint: 'bg-purple-100/80 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300',
                    onClick: () => {
                      setRiwayatTab('raport');
                      setSection('riwayat');
                    },
                  },
                  {
                    label: 'Izin & QR',
                    icon: History,
                    tint: 'bg-rose-100/80 dark:bg-orange-950/60 text-rose-700 dark:text-orange-300',
                    onClick: () => {
                      setRiwayatTab('izin_qr');
                      setSection('riwayat');
                    },
                  },
                  {
                    label: 'Profil',
                    icon: User,
                    tint: 'bg-indigo-100/80 dark:bg-teal-950/60 text-indigo-700 dark:text-teal-300',
                    onClick: () => setSection('profil'),
                  },
                ].map((shortcut) => {
                  const Icon = shortcut.icon;
                  return (
                    <button
                      key={shortcut.label}
                      type="button"
                      onClick={shortcut.onClick}
                      className="light-quick-item min-h-[76px] sm:min-h-[80px] rounded-2xl bg-white dark:bg-[#0D201A] border border-slate-200/80 dark:border-[#1E3B31] py-3 px-3 flex flex-col items-center justify-center gap-1.5 text-center shadow-xs hover:border-[#0B3D2E]/30 hover:shadow-sm transition-[transform,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer"
                    >
                      <div
                        className={`light-quick-icon w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${shortcut.tint}`}
                      >
                        <Icon className="w-[18px] h-[18px]" />
                      </div>
                      <span className="text-[11px] sm:text-xs font-semibold text-[#14241E] dark:text-slate-100 leading-tight">
                        {shortcut.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <MetricTile
                  label="Kegiatan Hari Ini"
                  value={
                    myLiburanReport
                      ? `${myLiburanReport.sudahSelesai}/${myLiburanReport.totalKegiatan}`
                      : '—'
                  }
                  detail={
                    myLiburanReport
                      ? `Capaian ${myLiburanReport.persentase}%`
                      : 'Belum ada periode'
                  }
                  accent="emerald"
                  icon={ClipboardCheck}
                  onClick={() => {
                    setSection('kegiatan_rumah');
                  }}
                />
                {(() => {
                  const targetInfo = resolveSantriTargetJuz(profil, kelasList, jenjangList);
                  const pendingUji = hafalan.filter((h) => h.statusVerifikasi === 'menunggu').length;
                  return (
                    <MetricTile
                      label="Capaian Hafalan"
                      value={formatCapaianHafalanShort(
                        profil.capaianJuz,
                        targetInfo.targetJuz,
                        targetInfo.status
                      )}
                      detail={
                        targetInfo.status === 'non_tahfidz'
                          ? 'Tidak mengikuti program Tahfidz'
                          : targetInfo.targetJuz !== null
                          ? `Target ${targetInfo.targetJuz} Juz · ${pendingUji} menunggu uji`
                          : `Target belum diatur · ${pendingUji} menunggu uji`
                      }
                      accent="blue"
                      icon={BookOpenCheck}
                      onClick={() => {
                        setRiwayatTab('hafalan');
                        setSection('riwayat');
                      }}
                    />
                  );
                })()}
                <MetricTile
                  label="Rata-Rata Raport"
                  value={rataNilai || '—'}
                  detail="Semester Ganjil"
                  accent="teal"
                  icon={GraduationCap}
                  onClick={() => {
                    setRiwayatTab('raport');
                    setSection('riwayat');
                  }}
                />
                <MetricTile
                  label="Poin Disiplin"
                  value={profil.poinKedisiplinan}
                  detail="Skala 0–100"
                  accent="amber"
                  onClick={() => {
                    setRiwayatTab('izin_qr');
                    setSection('riwayat');
                  }}
                />
              </div>

              {isModeLiburanAktif && config && myLiburanReport && (
                <button
                  type="button"
                  onClick={() => {
                    setSection('kegiatan_rumah');
                  }}
                  className="w-full text-left bg-gradient-to-r from-emerald-50 dark:from-emerald-950/50 to-amber-50/70 dark:to-amber-950/30 border border-emerald-200/80 dark:border-emerald-800/70 rounded-2xl p-3.5 flex items-center justify-between gap-3 hover:shadow-sm transition-all cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusIndicator label="Mode Liburan Aktif" tone="success" />
                      <span className="text-[11px] font-mono text-[#526B61] dark:text-slate-300">
                        {config.namaPeriode}
                      </span>
                    </div>
                    <div className="text-xs text-[#14241E] dark:text-slate-100 font-semibold mt-0.5 truncate">
                      {myLiburanReport.sudahSelesai}/{myLiburanReport.totalKegiatan} kegiatan hari ini selesai ({myLiburanReport.persentase}%)
                    </div>
                  </div>
                  <span className="px-3 py-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] text-white text-xs font-semibold whitespace-nowrap shrink-0">
                    Isi Checklist →
                  </span>
                </button>
              )}
            </div>
          )}

          {/* PROFIL PRIBADI & KARTU QR SANTRI */}
          {section === 'profil' && profil && (
            <div className="space-y-6">
              <PageHeader
                title="Profil & Kartu Identitas Santri"
                subtitle="Biodata resmi santri, pembaruan foto profil, dan kartu QR gerbang pesantren."
              />

              {myLiburanReport && (
                <DataPanel
                  title="Progres Kegiatan Harian di Rumah"
                  subtitle={`Tanggal ${formatDateId(selectedDate)} · Target harian ${config?.targetHarianPersen ?? 80}%`}
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        setSection('kegiatan_rumah');
                      }}
                      className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer"
                    >
                      Lanjutkan Mengisi →
                    </button>
                  }
                >
                  <HorizontalBarStat
                    label={`${myLiburanReport.sudahSelesai} selesai · ${myLiburanReport.belumSelesai} belum dilaksanakan`}
                    valueLabel={`${myLiburanReport.persentase}%`}
                    percentage={myLiburanReport.persentase}
                    tone="emerald"
                  />
                </DataPanel>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7">
                  <DataPanel title="Profil Pribadi Santri">
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center gap-3.5 pb-3.5 border-b border-[#E6EEEA] dark:border-[#1E3B31]">
                        <div className="w-16 h-16 rounded-full bg-[#0C3B2E] dark:bg-[#14533E] text-white flex items-center justify-center font-display text-lg font-bold overflow-hidden border-2 border-[#E3BA54] shrink-0">
                          {profil.fotoUrl && !photoImgFailed ? (
                            <img
                              src={profil.fotoUrl}
                              alt={`Foto profil ${profil.nama}`}
                              onError={() => setPhotoImgFailed(true)}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span>
                              {profil.nama
                                .split(/\s+/)
                                .filter(Boolean)
                                .slice(0, 2)
                                .map((part) => part[0]?.toUpperCase() ?? '')
                                .join('')}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="font-display text-sm font-bold text-[#0C3B2E] dark:text-emerald-200 truncate">
                            {profil.nama}
                          </div>
                          <div className="text-xs text-[#597067] dark:text-slate-300 font-mono mt-0.5 truncate">
                            @{user.username}
                          </div>
                          <input
                            ref={photoInputRef}
                            type="file"
                            accept="image/*"
                            onChange={handleChangeProfilePhoto}
                            className="hidden"
                          />
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={photoUploading}
                              onClick={() => photoInputRef.current?.click()}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#CBD7D1] dark:border-[#214237] bg-[#F7FAF8] dark:bg-[#0A1914] hover:bg-[#EFF5F2] dark:hover:bg-[#132B23] text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200 cursor-pointer disabled:opacity-60"
                            >
                              <Camera className="w-3.5 h-3.5 text-[#9A721A] dark:text-[#E8C55A]" />
                              <span>{photoUploading ? 'Mengunggah Foto...' : 'Ubah Foto Profil'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setFaceEnrollOpen(true)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#D4AF37]/70 bg-[#FDF9EE] dark:bg-[#132B23] hover:bg-[#F7EED3] dark:hover:bg-[#1B3D32] text-[11px] font-semibold text-[#7A5910] dark:text-[#E8C55A] cursor-pointer"
                            >
                              <ScanFace className="w-3.5 h-3.5" />
                              <span>{profil.faceEnrolled ? 'Perbarui Wajah' : 'Daftarkan Wajah'}</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Status Pendaftaran Wajah (Face Recognition Gerbang) */}
                      <div className="p-3 rounded-xl border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914] flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {profil.faceEnrolled && profil.faceThumbnail ? (
                            <img
                              src={profil.faceThumbnail}
                              alt={`Wajah terdaftar ${profil.nama}`}
                              className="w-10 h-10 rounded-lg object-cover border border-[#D4AF37] shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-[#132B23] border border-slate-200 dark:border-[#1E3B31] flex items-center justify-center text-slate-400 shrink-0">
                              <ScanFace className="w-5 h-5" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                                Face Recognition Gerbang:
                              </span>
                              {profil.faceEnrolled ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/70 text-[#157347] dark:text-emerald-300">
                                  Wajah Terdaftar
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950/70 text-[#9A6700] dark:text-amber-300">
                                  Belum Daftar Wajah
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5">
                              {profil.faceEnrolled
                                ? 'Profil wajah aktif untuk verifikasi keluar/kembali di pos gerbang.'
                                : 'Daftarkan wajah dari kamera HP untuk mempercepat verifikasi izin di gerbang.'}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setFaceEnrollOpen(true)}
                          className="px-3 py-1.5 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer shrink-0"
                        >
                          {profil.faceEnrolled ? 'Perbarui Wajah' : 'Daftarkan Sekarang'}
                        </button>
                      </div>

                      {photoStatus && (
                        <div
                          className={`px-3 py-2 rounded-lg text-xs border ${
                            photoStatus.type === 'ok'
                              ? 'bg-[#E5F3EC] dark:bg-[#132B23] border-[#BBDCC9] dark:border-emerald-800/70 text-[#0C3B2E] dark:text-emerald-200'
                              : 'bg-[#FEF2F2] dark:bg-rose-950/50 border-[#FECACA] dark:border-rose-800/60 text-[#991B1B] dark:text-rose-300'
                          }`}
                        >
                          {photoStatus.text}
                        </div>
                      )}

                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                        <div className="col-span-2">
                          <dt className="text-[#647D73] dark:text-slate-400">Nama Lengkap</dt>
                          <dd className="font-semibold text-[#14241E] dark:text-slate-100 mt-0.5">{profil.nama}</dd>
                        </div>
                        <div>
                          <dt className="text-[#647D73] dark:text-slate-400">Username Portal</dt>
                          <dd className="font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200 mt-0.5">
                            {user.username}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#647D73] dark:text-slate-400">Nomor Induk Santri (NIS)</dt>
                          <dd className="font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200 mt-0.5">
                            {profil.nis}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#647D73] dark:text-slate-400">Asrama &amp; Kamar</dt>
                          <dd className="font-medium text-[#14241E] dark:text-slate-100 mt-0.5">
                            {profil.asrama} · Kamar {profil.kamar}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#647D73] dark:text-slate-400">Jenjang</dt>
                          <dd className="font-medium text-[#14241E] dark:text-slate-100 mt-0.5">{profil.jenjang}</dd>
                        </div>
                        <div>
                          <dt className="text-[#647D73] dark:text-slate-400">Kelas / Halaqah</dt>
                          <dd className="font-medium text-[#14241E] dark:text-slate-100 mt-0.5">
                            {profil.namaKelas || profil.jenjang}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#647D73] dark:text-slate-400">Tahun Masuk</dt>
                          <dd className="font-mono font-semibold text-[#14241E] dark:text-slate-100 mt-0.5">
                            {profil.tahunMasuk}
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-[#647D73] dark:text-slate-400">Wali Santri Terdaftar</dt>
                          <dd className="font-medium text-[#14241E] dark:text-slate-100 mt-0.5">
                            {profil.namaWali} · {profil.kotaAsal}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </DataPanel>
                </div>

                <div className="lg:col-span-5">
                  <DataPanel title="Kartu Identitas QR Santri">
                    <div className="flex flex-col items-center text-center gap-3 py-2">
                      <DeterministicQR value={profil.qrCodeToken} size={140} />
                      <div>
                        <div className="font-display text-sm font-bold text-[#0C3B2E] dark:text-emerald-200">
                          {profil.nama}
                        </div>
                        <div className="font-mono text-xs text-[#9A721A] dark:text-[#E8C55A] mt-0.5">
                          {profil.qrCodeToken}
                        </div>
                        <p className="text-xs text-[#597067] dark:text-slate-300 mt-1.5 max-w-xs leading-relaxed">
                          Token referensi acak tanpa data pribadi sensitif. Tunjukkan kepada
                          petugas gerbang saat verifikasi keluar dan kembali ke pondok.
                        </p>
                      </div>
                    </div>
                  </DataPanel>
                </div>
              </div>
            </div>
          )}

          {/* 2. JADWAL KEGIATAN & JADWAL PELAJARAN */}
          {section === 'jadwal' && (
            <div className="space-y-6">
              <PageHeader
                title="Jadwal Kegiatan & Pelajaran Santri"
                subtitle="Jadwal rutinitas harian dan jadwal pelajaran diniyah/kitab di Pondok Pesantren Al-Hikam Kemayoran."
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setJadwalTab('harian')}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                      jadwalTab === 'harian'
                        ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                        : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                    }`}
                  >
                    Jadwal Kegiatan Harian
                  </button>
                  <button
                    type="button"
                    onClick={() => setJadwalTab('pelajaran')}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                      jadwalTab === 'pelajaran'
                        ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                        : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                    }`}
                  >
                    Jadwal Pelajaran ({jadwalPelajaran.length})
                  </button>
                </div>

                {jadwalTab === 'harian' && (
                  <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                    {(['Semua', 'Pagi', 'Siang', 'Sore', 'Malam'] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setBagianFilter(b)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          bagianFilter === b
                            ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                            : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                        }`}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {jadwalTab === 'harian' ? (
                <DataPanel title="Jadwal Harian di Pesantren" noPadding>
                  <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                    {filteredJadwal.map((j) => (
                      <div
                        key={j.id}
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6"
                      >
                        <div className="font-mono text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 tabular-nums sm:w-32 shrink-0">
                          {j.waktuMulai} – {j.waktuSelesai} WIB
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-display text-sm font-bold text-[#14241E] dark:text-slate-100">
                            {j.kegiatan}
                          </div>
                          <div className="text-xs text-[#597067] dark:text-slate-300 mt-0.5">
                            {j.bagian} · {j.lokasi} · {j.penanggungJawab}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </DataPanel>
              ) : (
                <DataPanel title="Jadwal Pelajaran Diniyah, Kitab Kuning & Tahfidz" noPadding>
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Hari &amp; Waktu</th>
                          <th className="py-3 px-4 whitespace-nowrap">Mata Pelajaran / Kitab</th>
                          <th className="py-3 px-4 whitespace-nowrap">Bidang</th>
                          <th className="py-3 px-4 whitespace-nowrap">Pengampu</th>
                          <th className="py-3 px-4 whitespace-nowrap">Ruang</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        {jadwalPelajaran.map((jp) => (
                          <tr key={jp.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{jp.hari}</div>
                              <div className="font-mono text-[11px] text-[#597067] dark:text-slate-300">
                                {jp.waktu}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="font-semibold text-[#14241E] dark:text-slate-100">{jp.mataPelajaran}</div>
                              <div className="text-[11px] text-[#597067] dark:text-slate-300">{jp.kitab}</div>
                            </td>
                            <td className="py-3.5 px-4 text-[#597067] dark:text-slate-300 whitespace-nowrap">{jp.kategori}</td>
                            <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{jp.ustadzNama}</td>
                            <td className="py-3.5 px-4 text-[#597067] dark:text-slate-300 whitespace-nowrap">{jp.ruang}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              )}
            </div>
          )}

          {/* 3. KEGIATAN SELAMA LIBURAN / LAPORAN KEGIATAN RUMAH */}
          {section === 'kegiatan_rumah' && (!liburanData || !config) && (
            <div className="space-y-4">
              <PageHeader
                title="Kegiatan Selama Liburan"
                subtitle="Sedang menyiapkan daftar kegiatan liburan hari ini."
              />
              <FriendlyNoticeBanner
                variant="sync_pending"
                title="Data Kegiatan Sedang Dimuat"
                message={
                  liburanError ||
                  'Mohon tunggu sebentar atau tekan Coba Lagi bila koneksi sempat terputus.'
                }
                onRetry={() => refreshLiburanSafe(undefined, true)}
              />
            </div>
          )}
          {section === 'kegiatan_rumah' && liburanData && config && (
            <div className="space-y-6">
              <PageHeader
                title={
                  isModeLiburanAktif
                    ? 'Kegiatan Selama Liburan'
                    : 'Laporan Kegiatan Rumah'
                }
                subtitle="Centang kegiatan ibadah dan belajar hari ini sebelum pukul 00:00 WIB. Saat tanggal berganti, daftar otomatis ter-reset dan hari sebelumnya terkunci permanen."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-[#F7FAF8] dark:bg-[#0A1914] text-xs font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200">
                      <Calendar className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-emerald-200" />
                      <span>
                        {isTodaySelected ? 'Hari Ini · ' : 'Arsip · '}
                        {formatDateId(selectedDate)}
                      </span>
                    </div>
                    {!isTodaySelected && (
                      <button
                        type="button"
                        onClick={() => refreshLiburanSafe()}
                        className="px-3 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer"
                      >
                        Kembali ke Hari Ini
                      </button>
                    )}
                  </div>
                }
              />

              {/* Mode Liburan Status Banner */}
              {!isModeLiburanAktif && isModeLiburanUnsynced ? (
                <div className="p-4 rounded-lg bg-[#F3FAF6] dark:bg-[#10261F] border border-[#CFE4D8] dark:border-emerald-800/70 flex items-start gap-3 text-xs text-[#1F352D] dark:text-slate-100 leading-relaxed">
                  <Info className="w-4 h-4 text-[#0C3B2E] dark:text-emerald-200 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold text-[#0C3B2E] dark:text-emerald-200">
                      Status Mode Liburan Sedang Disinkronkan:
                    </span>{' '}
                    Konfigurasi periode liburan belum terkonfirmasi dari server. Anda tetap dapat
                    melihat dan mencatat kegiatan hari ini ({formatDateId(effectiveTodayWib || selectedDate)})
                    sementara sinkronisasi berjalan.
                  </div>
                </div>
              ) : !isModeLiburanAktif ? (
                <div className="p-4 rounded-lg bg-[#FDF9EE] dark:bg-amber-950/40 border border-[#E7D8B0] dark:border-amber-800/60 flex items-start gap-3 text-xs text-[#5A4312] dark:text-amber-200 leading-relaxed">
                  <Lock className="w-4 h-4 text-[#9A6700] dark:text-amber-300 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">
                      {config.statusEfektif === 'berakhir'
                        ? 'Masa Liburan Resmi Telah Berakhir (Otomatis Nonaktif):'
                        : !config.aktif
                        ? 'Mode Liburan / Pulangan Pesantren Tidak Aktif:'
                        : 'Anda Tidak Termasuk Kelompok Liburan Aktif:'}
                    </span>{' '}
                    Pengisian laporan kegiatan di rumah hanya terbuka selama masa liburan atau
                    pulangan resmi pesantren yang sedang berlangsung (tidak berlaku untuk izin
                    keluar biasa, izin berobat, atau izin pulang singkat). Riwayat laporan Anda
                    sebelumnya tetap tersimpan di menu Riwayat Kegiatan.
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-lg bg-[#F3FAF6] dark:bg-[#10261F] border border-[#CFE4D8] dark:border-emerald-800/70 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs text-[#1F352D] dark:text-slate-100">
                      <Info className="w-4 h-4 text-[#0C3B2E] dark:text-emerald-200 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{config.namaPeriode}</span>{' '}
                        · Periode {formatDateId(config.tanggalMulai)} s.d.{' '}
                        {formatDateId(config.tanggalBerakhir)}. Target pelaksanaan minimal{' '}
                        <span className="font-mono font-semibold">{config.targetHarianPersen}%</span>.
                      </div>
                    </div>
                    <StatusIndicator
                      label={
                        canFillSelectedDate
                          ? 'Aktif Hari Ini (Reset 00:00)'
                          : 'Terkunci Permanen (Read-Only)'
                      }
                      tone={canFillSelectedDate ? 'success' : 'warning'}
                    />
                  </div>
                  <div className="text-[11px] text-[#785914] dark:text-amber-300 bg-[#FFFBEB] dark:bg-amber-950/40 border border-[#F59E0B]/30 dark:border-amber-700/50 rounded px-3 py-1.5">
                    Ketentuan Kedisiplinan: Daftar centang hanya aktif untuk tanggal{' '}
                    <span className="font-semibold">hari ini ({formatDateId(liburanData.hariIni)})</span>.
                    Setelah pukul 00:00 WIB, daftar otomatis ter-reset untuk hari baru dan catatan
                    kemarin tidak dapat diubah maupun diisi susulan.
                  </div>
                </div>
              )}

              {liburanNotice && (
                <div
                  role="status"
                  className="p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200"
                >
                  {liburanNotice}
                </div>
              )}

              {liburanError && (
                <FriendlyNoticeBanner
                  variant="sync_pending"
                  title="Pemberitahuan Kegiatan Liburan"
                  message={liburanError}
                  onRetry={() => refreshLiburanSafe()}
                  onDismiss={() => setLiburanError(null)}
                />
              )}

              {myLiburanReport && (
                <>
                  {/* Header Status Berhalangan (Uzur) */}
                  {(canFillSelectedDate || myLiburanReport.uzurHariIni) && (
                    <div
                      className={`p-3.5 rounded-lg border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs ${
                        myLiburanReport.uzurHariIni
                          ? 'bg-[#EEF6F3] dark:bg-[#102820] border-[#8FB9A8] dark:border-emerald-700/70 text-[#0C3B2E] dark:text-emerald-200'
                          : 'bg-white dark:bg-[#0D201A] border-[#DCE5E0] dark:border-[#1E3B31] text-[#354E45] dark:text-slate-200'
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="font-semibold flex items-center gap-2">
                          <span>Status Hari Ini:</span>
                          <StatusIndicator
                            label={
                              myLiburanReport.uzurHariIni
                                ? 'Berhalangan (Uzur)'
                                : 'Normal'
                            }
                            tone={myLiburanReport.uzurHariIni ? 'info' : 'neutral'}
                          />
                        </div>
                        <div className="text-[11px] text-[#597067] dark:text-slate-300">
                          {myLiburanReport.uzurHariIni
                            ? `Item ibadah khusus dikecualikan dari status mangkir/takzir (${
                                myLiburanReport.jumlahUzur ?? 0
                              } item). Kegiatan umum tetap mengikuti jadwal.`
                            : 'Tandai jika sedang berhalangan (uzur) agar item ibadah khusus tidak tercatat mangkir/takzir. Kegiatan umum tetap terbuka sesuai jadwal.'}
                        </div>
                      </div>
                      {canFillSelectedDate && (
                        <button
                          type="button"
                          disabled={uzurSaving || currentServerWib === null}
                          onClick={() =>
                            void handleToggleUzurHari(!myLiburanReport.uzurHariIni)
                          }
                          className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                            myLiburanReport.uzurHariIni
                              ? 'bg-[#0C3B2E] dark:bg-[#14533E] border-[#0C3B2E] text-white hover:bg-[#134E3D]'
                              : 'bg-[#F7FAF8] dark:bg-[#0A1914] border-[#CBD7D1] dark:border-[#214237] text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#EAF4EF] dark:hover:bg-[#132B23]'
                          }`}
                        >
                          {uzurSaving
                            ? 'Menyimpan...'
                            : myLiburanReport.uzurHariIni
                            ? 'Nonaktifkan Berhalangan (Uzur)'
                            : 'Tandai Berhalangan (Uzur)'}
                        </button>
                      )}
                    </div>
                  )}

                  <div className={threeCardGridClass}>
                    <MetricTile
                      label="Sudah Dilaksanakan"
                      value={myLiburanReport.sudahSelesai}
                      detail={`Filter selesai · ${formatDateId(selectedDate)}`}
                      accent="emerald"
                      onClick={() => {
                        setKegiatanFilter('sudah');
                        checklistRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                    />
                    <MetricTile
                      label="Belum Dilaksanakan"
                      value={myLiburanReport.belumSelesai}
                      detail={`Filter belum dari ${myLiburanReport.totalKegiatan} kegiatan`}
                      accent={myLiburanReport.belumSelesai > 0 ? 'amber' : 'teal'}
                      onClick={() => {
                        setKegiatanFilter('belum');
                        checklistRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                    />
                    <MetricTile
                      label="Persentase Harian"
                      value={`${computeLiburanPercentage(
                        myLiburanReport.sudahSelesai,
                        myLiburanReport.totalKegiatan
                      )}%`}
                      detail={
                        myLiburanReport.waktuPengisianTerakhir
                          ? `Tampilkan semua · ${formatDateTimeId(myLiburanReport.waktuPengisianTerakhir)}`
                          : 'Tampilkan semua kegiatan'
                      }
                      accent="blue"
                      onClick={() => {
                        setKegiatanFilter('semua');
                        checklistRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                    />
                  </div>

                  {/* Interactive Checklist */}
                  <div ref={checklistRef} className="scroll-mt-4">
                    <DataPanel
                      title={`Daftar Kegiatan Harian — ${formatDateId(selectedDate)}`}
                      subtitle={
                        canFillSelectedDate
                          ? 'Centang hanya dibuka di dalam rentang jadwal WIB. Item selesai atau melewati batas waktu otomatis terkunci.'
                          : 'Arsip tampilan baca saja (read-only). Tanggal di luar hari ini WIB tidak dapat diubah.'
                      }
                      action={
                        <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                          {(
                            [
                              { id: 'semua', label: 'Semua' },
                              { id: 'sudah', label: 'Sudah' },
                              { id: 'belum', label: 'Belum' },
                            ] as const
                          ).map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setKegiatanFilter(f.id)}
                              className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                                kegiatanFilter === f.id
                                  ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                                  : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                      }
                      noPadding
                    >
                      {liburanData && !liburanData.serverTimeVerified && isModeLiburanAktif && (
                        <div className="px-5 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200/70 dark:border-amber-800/60 text-[11px] text-amber-800 dark:text-amber-200">
                          Waktu server WIB sedang menyesuaikan. Anda tetap dapat mengisi checklist menggunakan perkiraan waktu lokal (WIB).
                        </div>
                      )}
                      <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        {myLiburanReport.detailHarian
                          .filter((item) =>
                            kegiatanFilter === 'semua' ? true : item.status === kegiatanFilter
                          )
                          .map((item) => {
                        const isDone = item.status === 'sudah';
                        const isBusy = togglingId === item.kegiatanId;
                        const windowEval = evaluateLiburanItemTimeWindow({
                          jadwalWaktu: item.jadwalWaktu,
                          status: item.status,
                          selectedDate,
                          serverTodayDate: effectiveTodayWib,
                          serverMinutesOfDay: effectiveMinutesWib,
                          isUzurDay: Boolean(myLiburanReport.uzurHariIni),
                          kategori: item.kategori,
                        });
                        const isUzurExempt = windowEval.state === 'uzur_exempt';
                        const isDisabled = !canFillSelectedDate || !windowEval.canToggle || isBusy;
                        const isReasonFormOpen =
                          !isDisabled && !isDone && tidakDilaksanakanItemId === item.kegiatanId;
                        const statusLabel = isBusy
                          ? 'Menyimpan...'
                          : isDone
                          ? 'Sudah dilaksanakan'
                          : isUzurExempt
                          ? 'Berhalangan (Uzur)'
                          : item.tidakDilaksanakan
                          ? 'Tidak dilaksanakan'
                          : windowEval.label;
                        const statusTone = isDone
                          ? 'success'
                          : isUzurExempt
                          ? 'info'
                          : item.tidakDilaksanakan
                          ? 'warning'
                          : windowEval.state === 'before_start'
                          ? 'warning'
                          : windowEval.state === 'expired' || windowEval.state === 'past_locked'
                          ? 'danger'
                          : 'neutral';
                        return (
                          <div
                            key={item.kegiatanId}
                            className={`px-5 py-4 space-y-3 transition-colors ${
                              isDone
                                ? 'bg-[#FAFDFA] dark:bg-[#0A1914]'
                                : isUzurExempt
                                ? 'bg-[#F5FAF8] dark:bg-[#0E221B]'
                                : 'bg-white dark:bg-[#0D201A]'
                            } ${isDisabled && !isDone && !isUzurExempt ? 'opacity-85' : ''}`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                              <div className="flex items-start gap-3.5 min-w-0">
                                <span className="mt-0.5 shrink-0">
                                  {isDone ? (
                                    <CheckCircle2 className="w-5 h-5 text-[#157347] dark:text-emerald-300" />
                                  ) : isUzurExempt ? (
                                    <Info className="w-5 h-5 text-[#0B3D2E] dark:text-emerald-300" />
                                  ) : windowEval.state === 'expired' ||
                                    windowEval.state === 'past_locked' ||
                                    windowEval.state === 'before_start' ? (
                                    <Lock className="w-5 h-5 text-[#9BB0A7] dark:text-slate-400" />
                                  ) : (
                                    <Circle className="w-5 h-5 text-[#9BB0A7] dark:text-slate-400" />
                                  )}
                                </span>
                                <div className="min-w-0 space-y-0.5">
                                  <div
                                    className={`font-display text-sm font-bold ${
                                      isDone
                                        ? 'text-[#0C3B2E] dark:text-emerald-200'
                                        : 'text-[#14241E] dark:text-slate-100'
                                    }`}
                                  >
                                    {item.nama}
                                  </div>
                                  <div className="text-xs text-[#597067] dark:text-slate-300">
                                    {item.jadwalWaktu} · {item.target}
                                  </div>
                                  {isUzurExempt && (
                                    <div className="text-[11px] text-[#0B3D2E] dark:text-emerald-300">
                                      Uzur · dikecualikan dari status mangkir/takzir
                                    </div>
                                  )}
                                  {!isDone && item.tidakDilaksanakan && item.catatan && (
                                    <div className="text-[11px] font-medium text-[#9A6700] dark:text-amber-300">
                                      Alasan: {item.catatan}
                                    </div>
                                  )}
                                  {!isDone && !item.tidakDilaksanakan && item.catatan && (
                                    <div className="text-[11px] text-[#597067] dark:text-slate-400">
                                      Catatan: {item.catatan}
                                    </div>
                                  )}
                                  {isDone && item.catatan && (
                                    <div className="text-[11px] text-[#597067] dark:text-slate-400">
                                      Catatan: {item.catatan}
                                    </div>
                                  )}
                                  {!isDone && !isUzurExempt && isDisabled && (
                                    <div className="text-[11px] text-[#647D73] dark:text-slate-400 flex items-start gap-1 pt-0.5">
                                      <Lock className="w-3 h-3 shrink-0 mt-0.5" />
                                      <span>
                                        {windowEval.state === 'expired'
                                          ? `Terkunci otomatis setelah batas ${windowEval.endTime} WIB. Bila sudah melaksanakan, hubungi Wali/Pengurus untuk koreksi data.`
                                          : windowEval.state === 'past_locked'
                                          ? 'Terkunci karena tanggal sudah lewat (reset 00:00 WIB). Hubungi Pengurus untuk koreksi data.'
                                          : windowEval.state === 'before_start'
                                          ? `Belum dibuka. Centang aktif mulai pukul ${windowEval.startTime} WIB.`
                                          : windowEval.state === 'future_date'
                                          ? 'Terkunci karena tanggal belum berlangsung.'
                                          : currentServerWib === null
                                          ? 'Terkunci sementara menunggu verifikasi waktu server WIB.'
                                          : !canFillSelectedDate
                                          ? 'Terkunci karena periode liburan tidak aktif atau di luar tanggal pengisian hari ini.'
                                          : 'Terkunci sementara.'}
                                      </span>
                                    </div>
                                  )}
                                  {itemFeedback?.kegiatanId === item.kegiatanId && (
                                    <div
                                      role={itemFeedback.type === 'err' ? 'alert' : 'status'}
                                      className={`text-[11px] font-medium pt-0.5 ${
                                        itemFeedback.type === 'ok'
                                          ? 'text-[#0C3B2E] dark:text-emerald-300'
                                          : 'text-[#991B1B] dark:text-rose-300'
                                      }`}
                                    >
                                      {itemFeedback.text}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="sm:text-right shrink-0 space-y-1.5">
                                <div className="flex sm:justify-end items-center gap-2">
                                  <StatusIndicator label={statusLabel} tone={statusTone} />
                                </div>
                                {item.waktuPengisian && (
                                  <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400 tabular-nums">
                                    {formatDateTimeId(item.waktuPengisian)}
                                  </div>
                                )}
                                {isDone &&
                                  currentSantri &&
                                  unsyncedKeys.has(
                                    `${currentSantri.id}::${selectedDate}::${item.kegiatanId}`
                                  ) && (
                                    <div className="text-[11px] font-medium text-[#9A6700] dark:text-amber-300">
                                      Menunggu sinkronisasi server...
                                    </div>
                                  )}
                                {!isDisabled && !isDone && !isReasonFormOpen && (
                                  <div className="flex flex-wrap sm:justify-end gap-1.5 pt-0.5">
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        void handleToggleKegiatan(
                                          item.kegiatanId,
                                          item.status,
                                          item.jadwalWaktu,
                                          item.kategori
                                        )
                                      }
                                      className="px-3 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      Sudah dilaksanakan
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setTidakDilaksanakanItemId(item.kegiatanId);
                                        setSelectedReason(
                                          (TIDAK_DILAKSANAKAN_REASONS.includes(
                                            (item.alasanSingkat || '') as TidakDilaksanakanReason
                                          )
                                            ? item.alasanSingkat
                                            : 'Sakit') as TidakDilaksanakanReason
                                        );
                                        setOptionalNote('');
                                        setLiburanError(null);
                                      }}
                                      className="px-3 py-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] hover:bg-[#FDF9EE] dark:hover:bg-amber-950/40 text-[#9A6700] dark:text-amber-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      Tidak dilaksanakan
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>

                            {isReasonFormOpen && (
                              <div className="p-3 rounded-lg border border-[#E7D8B0] dark:border-amber-800/60 bg-[#FFFDF7] dark:bg-amber-950/30 space-y-2.5 sm:ml-8">
                                <div className="text-[11px] font-semibold text-[#5A4312] dark:text-amber-200">
                                  Pilih alasan singkat (Tidak dilaksanakan)
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {TIDAK_DILAKSANAKAN_REASONS.map((reason) => (
                                    <button
                                      key={reason}
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => setSelectedReason(reason)}
                                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                                        selectedReason === reason
                                          ? 'bg-[#9A6700] dark:bg-amber-800 border-[#9A6700] text-white'
                                          : 'bg-white dark:bg-[#0D201A] border-[#CBD7D1] dark:border-[#214237] text-[#354E45] dark:text-slate-200'
                                      }`}
                                    >
                                      {reason}
                                    </button>
                                  ))}
                                </div>
                                <input
                                  type="text"
                                  value={optionalNote}
                                  maxLength={140}
                                  disabled={isBusy}
                                  onChange={(e) => setOptionalNote(e.target.value)}
                                  placeholder="Catatan tambahan (opsional)"
                                  className="w-full px-3 py-1.5 text-xs rounded-md border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                                />
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setTidakDilaksanakanItemId(null);
                                      setOptionalNote('');
                                    }}
                                    className="px-3 py-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 cursor-pointer"
                                  >
                                    Batal
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleSaveTidakDilaksanakan(
                                        item.kegiatanId,
                                        item.status,
                                        item.jadwalWaktu,
                                        item.kategori
                                      )
                                    }
                                    className="px-3 py-1.5 rounded-md bg-[#9A6700] dark:bg-amber-800 hover:bg-[#825700] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    {isBusy ? 'Menyimpan...' : 'Simpan Alasan'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      </div>
                    </DataPanel>
                  </div>
                </>
              )}
            </div>
          )}

          {/* 4. RIWAYAT KEGIATAN (PERSONAL HISTORY, RAPORT, HAFALAN, IZIN & QR) */}
          {section === 'riwayat' && profil && (
            <div className="space-y-6">
              <PageHeader
                title="Riwayat Kegiatan Santri"
                subtitle="Arsip pribadi laporan kegiatan selama liburan, nilai raport, setoran hafalan, dan kartu QR Anda."
              />

              <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                {[
                  { id: 'kegiatan_rumah' as const, label: 'Kegiatan Liburan' },
                  { id: 'absensi' as const, label: `Absensi Saya (${absensi.length})` },
                  { id: 'raport' as const, label: 'Nilai & Hasil Belajar' },
                  { id: 'hafalan' as const, label: 'Perkembangan Hafalan' },
                  { id: 'izin_qr' as const, label: 'Perizinan & Kartu QR' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRiwayatTab(tab.id)}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      riwayatTab === tab.id
                        ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                        : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {riwayatTab === 'absensi' && (
                <DataPanel
                  title="Rekap Absensi Halaqah & Kelas Saya"
                  subtitle="Menampilkan catatan presensi milik Anda sendiri dari Asatidz pengampu."
                  noPadding
                >
                  {absensi.length === 0 ? (
                    <EmptyState
                      title="Belum ada data absensi"
                      description="Presensi halaqah dan kelas diniyah Anda akan tampil di sini."
                    />
                  ) : (
                      <div className="w-full overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                              <th className="py-3 px-4 whitespace-nowrap">Tanggal</th>
                              <th className="py-3 px-4 whitespace-nowrap">Kelas &amp; Sesi</th>
                              <th className="py-3 px-4 whitespace-nowrap">Status</th>
                              <th className="py-3 px-4 whitespace-nowrap">Keterangan &amp; Pengampu</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                            {absensi.map((a) => (
                              <tr key={a.id}>
                                <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                                  {formatDateId(a.tanggal)}
                                </td>
                                <td className="py-3.5 px-4 whitespace-nowrap">
                                  <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{a.namaKelas}</div>
                                  <div className="text-[#597067] dark:text-slate-300">{a.sesi}</div>
                                </td>
                                <td className="py-3.5 px-4 whitespace-nowrap">
                                  <StatusIndicator
                                    label={a.status.toUpperCase()}
                                    tone={
                                      a.status === 'hadir'
                                        ? 'success'
                                        : a.status === 'alpa'
                                        ? 'danger'
                                        : 'warning'
                                    }
                                  />
                                </td>
                                <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">
                                  <div>{a.keterangan}</div>
                                  <div className="text-[11px] text-[#647D73] dark:text-slate-400">Oleh {a.dicatatOleh}</div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                  )}
                </DataPanel>
              )}

              {riwayatTab === 'kegiatan_rumah' && (
                <DataPanel
                  title="Riwayat Pengisian Kegiatan Selama Liburan (Milik Sendiri)"
                  subtitle="Seluruh catatan pengisian tetap tersimpan meskipun masa liburan telah selesai."
                  noPadding
                >
                  {!myLiburanReport || myLiburanReport.riwayatPerTanggal.length === 0 ? (
                    <EmptyState
                      title="Belum ada riwayat laporan kegiatan rumah"
                      description="Mulai centang kegiatan harian Anda pada menu Kegiatan Selama Liburan."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                            <th className="py-3 px-4">Tanggal</th>
                            <th className="py-3 px-4 text-right">Sudah Dilaksanakan</th>
                            <th className="py-3 px-4 text-right">Belum Dilaksanakan</th>
                            <th className="py-3 px-4 text-right">Persentase</th>
                            <th className="py-3 px-4">Waktu Pengisian Terakhir</th>
                            <th className="py-3 px-4 text-right">Lihat</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                          {myLiburanReport.riwayatPerTanggal.map((rw) => (
                            <tr key={rw.tanggal} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                              <td className="py-3.5 px-4 font-mono text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200">
                                {formatDateId(rw.tanggal)}
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono font-bold text-[#157347] dark:text-emerald-300 tabular-nums">
                                {rw.sudah}
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono text-[#9A6700] dark:text-amber-300 tabular-nums">
                                {rw.belum}
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono font-bold text-[#0C3B2E] dark:text-emerald-200 tabular-nums">
                                {rw.persentase}%
                              </td>
                              <td className="py-3.5 px-4 font-mono text-[11px] text-[#597067] dark:text-slate-300">
                                {formatDateTimeId(rw.waktuTerakhir)}
                              </td>
                              <td className="py-3.5 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await handleChangeTanggal(rw.tanggal);
                                    setSection('kegiatan_rumah');
                                  }}
                                  className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer"
                                >
                                  Buka Rincian (Read-Only) →
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </DataPanel>
              )}

              {riwayatTab === 'raport' && (
                <DataPanel title={`Nilai & Raport Semester · Rata-Rata ${rataNilai}`} noPadding>
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Mata Pelajaran</th>
                          <th className="py-3 px-4 whitespace-nowrap">Bidang</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Tugas</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Ujian</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Akhir</th>
                          <th className="py-3 px-4 whitespace-nowrap">Predikat</th>
                          <th className="py-3 px-4 whitespace-nowrap">Catatan Ustadz</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        {nilai.map((n) => (
                          <tr key={n.id}>
                            <td className="py-3.5 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                              {n.mataPelajaran}
                            </td>
                            <td className="py-3.5 px-4 text-[#597067] dark:text-slate-300 whitespace-nowrap">{n.kategori}</td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                              {n.nilaiTugas}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                              {n.nilaiUjian}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                              {n.nilaiAkhir}
                            </td>
                            <td className="py-3.5 px-4 font-bold text-[#9A721A] dark:text-[#E8C55A] whitespace-nowrap">{n.predikat}</td>
                            <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{n.catatan}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              )}

              {riwayatTab === 'hafalan' && (
                <DataPanel
                  title="Riwayat Setoran Hafalan Al-Qur'an Saya"
                  subtitle="Catatan dan pengesahan hafalan oleh Ustadz Musyrif (hanya baca)."
                  noPadding
                >
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Tanggal</th>
                          <th className="py-3 px-4 whitespace-nowrap">Juz & Surah</th>
                          <th className="py-3 px-4 whitespace-nowrap">Jenis</th>
                          <th className="py-3 px-4 whitespace-nowrap">Status & Predikat</th>
                          <th className="py-3 px-4 whitespace-nowrap">Catatan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        {hafalan.map((h) => (
                          <tr key={h.id}>
                            <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                              {formatDateId(h.tanggal)}
                            </td>
                            <td className="py-3.5 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                              Juz {h.juz} · QS. {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                            </td>
                            <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{h.jenisSetoran}</td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <StatusIndicator
                                label={
                                  h.statusVerifikasi === 'terverifikasi'
                                    ? `Terverifikasi · ${h.predikat}`
                                    : 'Menunggu Uji Ustadz'
                                }
                                tone={
                                  h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'
                                }
                              />
                            </td>
                            <td className="py-3.5 px-4 text-[#597067] dark:text-slate-300 whitespace-nowrap">{h.catatan}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              )}

              {riwayatTab === 'izin_qr' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-7 space-y-6">
                    <DataPanel title="Riwayat Perizinan Keluar & Kembali" noPadding>
                      <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {perizinan.map((iz) => {
                          const st = getPerizinanStatusLabel(iz.status);
                          return (
                            <div key={iz.id} className="p-5 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[#0C3B2E] dark:text-emerald-200">
                                  {iz.jenisIzin} · {iz.kodeIzin}
                                </span>
                                <StatusIndicator label={st.label} tone={st.tone} />
                              </div>
                              <div className="text-[#4C635A] dark:text-slate-300">{iz.alasan}</div>
                              <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400">
                                Keluar: {formatDateTimeId(iz.waktuKeluarAktual ?? iz.waktuKeluarRencana)} ·
                                Batas: {formatDateTimeId(iz.batasKembali)}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </DataPanel>

                    <DataPanel title="Catatan Kedisiplinan & Apresiasi" noPadding>
                      <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {kedisiplinan.filter((d) => !profil || d.santriId === profil.id).length === 0 ? (
                          <div className="px-5 py-4 text-[#597067] dark:text-slate-300">
                            Belum ada catatan kedisiplinan atau apresiasi.
                          </div>
                        ) : (
                          kedisiplinan
                            .filter((d) => !profil || d.santriId === profil.id)
                            .map((d) => (
                              <div
                                key={d.id}
                                className="px-5 py-3.5 flex items-center justify-between gap-4"
                              >
                                <div>
                                  <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{d.kategori}</div>
                                  <div className="text-[#4C635A] dark:text-slate-300">{d.keterangan}</div>
                                  <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                                    {formatDateId(d.tanggal)} · {d.petugas}
                                  </div>
                                </div>
                                <span
                                  className={`font-mono font-bold ${
                                    d.poin >= 0 ? 'text-[#157347] dark:text-emerald-300' : 'text-[#B91C1C] dark:text-rose-300'
                                  }`}
                                >
                                  {d.poin > 0 ? `+${d.poin}` : d.poin}
                                </span>
                              </div>
                            ))
                        )}
                      </div>
                    </DataPanel>
                  </div>

                  <div className="lg:col-span-5">
                    <DataPanel title="Kartu Digital QR Santri">
                      <div className="flex flex-col items-center text-center gap-3 py-3">
                        <DeterministicQR value={profil.qrCodeToken} size={150} />
                        <div className="font-display text-base font-bold text-[#0C3B2E] dark:text-emerald-200">
                          {profil.nama}
                        </div>
                        <div className="font-mono text-xs text-[#9A721A] dark:text-[#E8C55A]">
                          {profil.qrCodeToken}
                        </div>
                        <div className="text-xs text-[#597067] dark:text-slate-300">
                          {profil.asrama} · Kamar {profil.kamar} · {profil.jenjang}
                        </div>
                      </div>
                    </DataPanel>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. PENGUMUMAN */}
          {section === 'pengumuman' && (
            <div className="space-y-6">
              <PageHeader
                title="Pengumuman Pondok Pesantren Al-Hikam Kemayoran"
                subtitle="Informasi akademik, jadwal ujian, masa liburan, dan ketentuan kesantrian terbaru."
              />
              <div className="space-y-4">
                {visiblePengumuman.length === 0 ? (
                  <DataPanel>
                    <p className="text-sm text-[#597067] dark:text-slate-300">
                      Belum ada pengumuman untuk Santri saat ini.
                    </p>
                  </DataPanel>
                ) : (
                  visiblePengumuman.map((p) => (
                    <DataPanel key={p.id}>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#597067] dark:text-slate-300 mb-1.5">
                        <span>
                          {p.kategori} · {formatDateId(p.tanggalPublikasi)}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#0C3B2E]/10 dark:bg-[#14533E]/60 text-[#0C3B2E] dark:text-[#E3BA54] border border-[#0C3B2E]/20 dark:border-[#D4AF37]/30 text-[11px] font-semibold">
                            Sasaran: {formatAnnouncementTargetLabel(p)}
                          </span>
                          {p.prioritas === 'penting' && (
                            <StatusIndicator label="Penting" tone="warning" />
                          )}
                        </div>
                      </div>
                      <h3 className="font-display text-base font-bold text-[#0C3B2E] dark:text-emerald-200">{p.judul}</h3>
                      <p className="mt-2 text-sm text-[#384E45] dark:text-slate-200 leading-relaxed">{p.isi}</p>
                      <div className="mt-3 pt-3 border-t border-[#EDF3F0] dark:border-[#19332A] text-xs text-[#647D73] dark:text-slate-400">
                        {p.penulis} · {p.jabatanPenulis}
                      </div>
                    </DataPanel>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 6. AKUN SAYA */}
          {section === 'akun' && (
            <AkunModule
              user={user}
              onUserUpdated={onUserUpdated}
              onLogout={onLogout}
              santriProfile={profil}
              nilaiList={nilai}
              absensiList={absensi}
              hafalanList={hafalan}
              tagihanList={tagihan.filter((t) => !profil || t.santriId === profil.id)}
              onSantriPhotoSynced={(url) => {
                if (profil) {
                  updateSantriInList({ ...profil, fotoUrl: url });
                }
              }}
              onOpenEditBiodata={() => {
                setBiodataNotice(null);
                setEditBiodataOpen(true);
              }}
              biodataSavedNotice={biodataNotice}
            />
          )}
        </div>
        </SantriSectionErrorBoundary>
      )}

      {/* Modal Daftar / Perbarui Wajah Mandiri Santri */}
      {profil && (
        <Modal
          open={faceEnrollOpen}
          onClose={() => setFaceEnrollOpen(false)}
          title={profil.faceEnrolled ? 'Perbarui Profil Wajah Santri' : 'Pendaftaran Wajah Santri'}
          subtitle="Nyalakan kamera untuk merekam wajah Anda sebagai profil verifikasi gerbang."
          maxWidth="max-w-xl"
        >
          <div className="space-y-4">
            {faceEnrollOpen && (
              <Suspense fallback={<PortalSuspenseFallback label="Memuat kamera biometrik..." />}>
                <FaceGatewayPanel
                  user={user}
                  santriList={[profil]}
                  selfEnrollOnly={true}
                  initialTab="daftar"
                  initialSantriId={profil.id}
                  onSantriEnrolled={async (updated) => {
                    updateSantriInList(updated);
                    setPhotoStatus({
                      type: 'ok',
                      text: 'Profil wajah Face Recognition berhasil didaftarkan dan tersinkron ke Pos Gerbang.',
                    });
                    await loadData();
                  }}
                />
              </Suspense>
            )}
            <div className="flex justify-end pt-2 border-t border-[#E7EEEA] dark:border-[#1E3B31]">
              <button
                type="button"
                onClick={() => setFaceEnrollOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#4C635A] dark:text-slate-300 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </Modal>
      )}

      <NotificationBellModal
        open={notifModalOpen}
        onClose={() => setNotifModalOpen(false)}
        user={user}
        notifications={visiblePengumuman}
        unreadCount={unreadCount}
        isRead={isRead}
        onMarkAsRead={markAsRead}
        onMarkAllAsRead={markAllAsRead}
        onOpenPengumumanPage={() => {
          setNotifModalOpen(false);
          setSection('pengumuman');
        }}
      />
      {canUserManageTicker(user) && (
        <TickerManagerModal
          open={tickerManagerOpen}
          onClose={() => setTickerManagerOpen(false)}
          config={tickerConfig}
          onSaved={(next) => setTickerConfig(next)}
        />
      )}

      {profil && editBiodataOpen && (
        <Suspense fallback={<PortalSuspenseFallback label="Membuka formulir data diri..." />}>
          <EditSantriModal
            open={editBiodataOpen}
            santri={profil}
            isSantriSelfEdit
            username={user.username}
            onClose={() => setEditBiodataOpen(false)}
            onSave={handleSaveMyBiodata}
          />
        </Suspense>
      )}
      <FriendlyNoticeModal
        open={Boolean(criticalNotice)}
        variant={criticalNotice?.variant ?? 'offline_load'}
        title={criticalNotice?.title ?? ''}
        message={criticalNotice?.message ?? ''}
        hint={criticalNotice?.hint}
        onRetry={criticalNotice?.onRetry}
        onClose={() => setCriticalNotice(null)}
      />
    </PortalShell>
  );
}