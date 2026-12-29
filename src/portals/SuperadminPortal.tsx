import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ShieldCheck,
  Layers,
  Users,
  Trash2,
  RefreshCw,
  LogOut,
  KeyRound,
  ArrowRight,
  Database,
  AlertTriangle,
  Check,
  CheckCircle2,
  UserCheck,
  Plus,
  Pencil,
  SlidersHorizontal,
  UserCog,
  Moon,
  Sun,
} from 'lucide-react';
import {
  PENGURUS_BIDANG_OPTIONS,
  PENGURUS_TASK_DESCRIPTIONS,
  PENGURUS_TASK_LABELS,
  PENGURUS_TASK_OPTIONS,
  STAFF_RANAH_LABELS,
  STAFF_RANAH_OPTIONS,
  extractValidPengurusTasks,
  getStaffRanahList,
  getUserRoles,
  resolveStaffGolongan,
  type AdminAccountView,
  type MonitoringLiburanResponse,
  type PengurusTask,
  type SantriRecord,
  type StaffRanah,
  type StaffRecord,
  type TickerConfig,
  type UserAccount,
  type UserRole,
} from '../shared/types';
import { apiRequest, syncAllCollections } from '../lib/api';
import {
  readLiburanSnapshot,
  reconcileIncomingLiburanData,
} from '../lib/liburanSnapshotStorage';
import { REALTIME_SYNC_EVENT } from '../lib/portalBackend';
import {
  PORTAL_REALTIME_COOLDOWN_MS,
  readPortalLocalCache,
  usePortalSwrCache,
  useSkeletonCap,
  writePortalLocalCache,
} from '../lib/portalSwrCache';
import { useTheme } from '../lib/theme';
import { Modal } from '../components/ui/Primitives';
import {
  normalizeTickerNeonColor,
  TICKER_COLOR_PRESETS,
  TICKER_FONT_OPTIONS,
  TICKER_SPEED_OPTIONS,
  TickerManagerModal,
} from '../components/shared/TickerManagerModal';

type TargetPortalRole = Exclude<UserRole, 'superadmin'>;

interface SuperadminPortalProps {
  user: UserAccount;
  santriList: SantriRecord[];
  selectedSantriId: string;
  onSelectSantriId: (id: string) => void;
  onEnterRealm: (realm: TargetPortalRole) => void;
  onLogout: () => void;
  onRefreshSantri: () => Promise<void>;
}

const REALM_CARDS: {
  role: TargetPortalRole;
  title: string;
  badge: string;
  description: string;
}[] = [
  {
    role: 'dewan_pengasuh',
    title: 'Portal Dewan Pengasuh',
    badge: 'Pimpinan & Kebijakan',
    description: 'Audit statistik menyeluruh, kehadiran SDM, laporan pembelajaran, dan pengesahan SK kebijakan.',
  },
  {
    role: 'pengurus',
    title: 'Portal Pengurus',
    badge: 'Administrasi, Gerbang & Keuangan',
    description: 'Audit PSB, akun & kode aktivasi, verifikasi izin 3 lapis, Mode Liburan, tagihan SPP, dan kas.',
  },
  {
    role: 'asatidz',
    title: 'Portal Asatidz',
    badge: 'Halaqah, Nilai & Absensi',
    description: 'Audit pengelolaan kelas, input nilai diniyah/tahfidz, verifikasi setoran hafalan, dan absensi.',
  },
  {
    role: 'santri',
    title: 'Portal Santri',
    badge: 'Tinjauan Akun Santri',
    description: 'Lihat tampilan jadwal harian, raport nilai, setoran hafalan, dan ceklis kegiatan liburan santri.',
  },
  {
    role: 'wali_santri',
    title: 'Portal Wali Santri',
    badge: 'Tinjauan Akun Wali',
    description: 'Lihat pemantauan perkembangan anak, pengajuan izin pulang, dan konfirmasi pembayaran SPP.',
  },
];

interface SuperadminCacheSnapshot {
  accounts: AdminAccountView[];
  sdmList: StaffRecord[];
  tickerConfig: TickerConfig | null;
  stats: {
    santri: number;
    perizinan: number;
    tagihan: number;
    hafalan: number;
    absensi: number;
    auditLogs: number;
  };
}

export function SuperadminPortal({
  user,
  santriList,
  selectedSantriId,
  onSelectSantriId,
  onEnterRealm,
  onLogout,
  onRefreshSantri,
}: SuperadminPortalProps) {
  const [theme, setTheme] = useTheme();
  const isDark = theme === 'dark';
  const swrCache = usePortalSwrCache();
  const cacheKey = `superadmin:${user.id}`;
  const [cacheBoot] = useState(() => {
    const swrEntry = swrCache.getSnapshot<SuperadminCacheSnapshot>(cacheKey);
    const resolved =
      swrEntry ?? readPortalLocalCache<SuperadminCacheSnapshot>(cacheKey);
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
  const isLoadingAuditRef = useRef(false);
  const pendingRemoteRefreshRef = useRef(false);
  const lastAuditDoneAtRef = useRef(cacheBoot.freshDoneAt);

  const safeSantriList = Array.isArray(santriList) ? santriList : [];

  const [accounts, setAccounts] = useState<AdminAccountView[]>(() =>
    Array.isArray(initialCache?.data?.accounts) ? initialCache.data.accounts : []
  );
  const [sdmList, setSdmList] = useState<StaffRecord[]>(() =>
    Array.isArray(initialCache?.data?.sdmList) ? initialCache.data.sdmList : []
  );
  const [sdmFilterRanah, setSdmFilterRanah] = useState<
    'semua' | 'dewan_pengasuh' | 'pengurus' | 'asatidz'
  >('semua');
  const [sdmFilterGolongan, setSdmFilterGolongan] = useState<'semua' | 'Putri' | 'Putra'>('semua');
  const [selectedPengurusId, setSelectedPengurusId] = useState('');
  const [savingPembantuId, setSavingPembantuId] = useState<string | null>(null);
  const [sdmModalOpen, setSdmModalOpen] = useState(false);
  const [editingSdm, setEditingSdm] = useState<StaffRecord | null>(null);
  const [sdmNama, setSdmNama] = useState('');
  const [sdmNip, setSdmNip] = useState('');
  const [sdmRanahList, setSdmRanahList] = useState<StaffRanah[]>(['pengurus']);
  const [sdmRanahError, setSdmRanahError] = useState<string | null>(null);
  const [sdmJabatan, setSdmJabatan] = useState('');
  const [sdmBidang, setSdmBidang] = useState('');
  const [sdmBidangPengurus, setSdmBidangPengurus] = useState('');
  const [sdmBidangPengurusManual, setSdmBidangPengurusManual] = useState('');
  const [sdmPengurusTasks, setSdmPengurusTasks] = useState<PengurusTask[]>([]);
  const [sdmKomplek, setSdmKomplek] = useState<'Semua' | 'Putra' | 'Putri'>('Semua');
  const [sdmKelasDiampu, setSdmKelasDiampu] = useState('');
  const [savingSdm, setSavingSdm] = useState(false);

  const [stats, setStats] = useState(
    () =>
      initialCache?.data.stats ?? {
        santri: 0,
        perizinan: 0,
        tagihan: 0,
        hafalan: 0,
        absensi: 0,
        auditLogs: 0,
      }
  );
  const [loading, setLoading] = useState(!initialCache);
  useSkeletonCap(loading, setLoading);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [tickerConfig, setTickerConfig] = useState<TickerConfig | null>(
    () => initialCache?.data.tickerConfig ?? null
  );
  const [tickerManagerOpen, setTickerManagerOpen] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPass, setSavingPass] = useState(false);

  const latestStateRef = useRef({ accounts, sdmList, tickerConfig, stats });
  latestStateRef.current = { accounts, sdmList, tickerConfig, stats };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast(null);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadAuditOverview = useCallback(async (force = false) => {
    if (isLoadingAuditRef.current) return;
    if (
      !force &&
      lastAuditDoneAtRef.current > 0 &&
      Date.now() - lastAuditDoneAtRef.current < PORTAL_REALTIME_COOLDOWN_MS
    ) {
      return;
    }
    isLoadingAuditRef.current = true;
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const labels = [
        'santri',
        'accounts',
        'sdm',
        'perizinan',
        'keuangan',
        'hafalan',
        'absensi',
        'auditLogs',
        'tickerConfig',
      ] as const;
      const results = await Promise.allSettled([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: AdminAccountView[] }>('/api/admin/accounts'),
        apiRequest<{ data: StaffRecord[] }>('/api/admin/sdm'),
        apiRequest<{ data: unknown[] }>('/api/perizinan'),
        apiRequest<{ tagihan: unknown[]; kas: unknown[] }>('/api/keuangan'),
        apiRequest<{ data: unknown[] }>('/api/hafalan'),
        apiRequest<{ data: unknown[] }>('/api/absensi'),
        apiRequest<{ data: unknown[] }>('/api/admin/audit-logs'),
        apiRequest<{ data: TickerConfig }>('/api/ticker-config'),
      ]);
      const getVal = <T,>(idx: number): T | null =>
        results[idx].status === 'fulfilled'
          ? (results[idx] as PromiseFulfilledResult<T>).value
          : null;
      const failedLabels = labels.filter((_, idx) => results[idx].status === 'rejected');
      const okCount = labels.length - failedLabels.length;

      const santriRes = getVal<{ data: SantriRecord[] }>(0);
      const accRes = getVal<{ data: AdminAccountView[] }>(1);
      const sdmRes = getVal<{ data: StaffRecord[] }>(2);
      const izinRes = getVal<{ data: unknown[] }>(3);
      const keuRes = getVal<{ tagihan: unknown[]; kas: unknown[] }>(4);
      const hflRes = getVal<{ data: unknown[] }>(5);
      const absRes = getVal<{ data: unknown[] }>(6);
      const logRes = getVal<{ data: unknown[] }>(7);
      const tckRes = getVal<{ data: TickerConfig }>(8);

      const prevSnap =
        swrCache.getSnapshot<SuperadminCacheSnapshot>(cacheKey)?.data ??
        readPortalLocalCache<SuperadminCacheSnapshot>(cacheKey)?.data ??
        null;

      const curState = latestStateRef.current;
      const nextAccounts =
        accRes && Array.isArray(accRes.data)
          ? accRes.data
          : prevSnap?.accounts ?? curState.accounts;
      const nextSdm =
        sdmRes && Array.isArray(sdmRes.data)
          ? sdmRes.data
          : prevSnap?.sdmList ?? curState.sdmList;
      const nextTickerConfig = tckRes
        ? tckRes.data ?? prevSnap?.tickerConfig ?? curState.tickerConfig
        : prevSnap?.tickerConfig ?? curState.tickerConfig;
      const prevStats = prevSnap?.stats ?? curState.stats;
      const nextStats = {
        santri:
          santriRes && Array.isArray(santriRes.data)
            ? santriRes.data.length
            : prevStats.santri,
        perizinan:
          izinRes && Array.isArray(izinRes.data)
            ? izinRes.data.length
            : prevStats.perizinan,
        tagihan:
          keuRes && Array.isArray(keuRes.tagihan)
            ? keuRes.tagihan.length
            : prevStats.tagihan,
        hafalan:
          hflRes && Array.isArray(hflRes.data)
            ? hflRes.data.length
            : prevStats.hafalan,
        absensi:
          absRes && Array.isArray(absRes.data)
            ? absRes.data.length
            : prevStats.absensi,
        auditLogs:
          logRes && Array.isArray(logRes.data)
            ? logRes.data.length
            : prevStats.auditLogs,
      };

      const logLine = `[SUPERADMIN GET] /api/admin/overview | ok=${okCount}/${labels.length} | santri=${nextStats.santri} | accounts=${nextAccounts.length} | sdm=${nextSdm.length} | auditLogs=${nextStats.auditLogs} | err=${failedLabels.length ? failedLabels.join(',') : 'none'}`;
      if (failedLabels.length > 0) {
        console.warn(logLine);
      } else {
        console.info(logLine);
      }

      if (okCount > 0) {
        if (accRes) setAccounts(nextAccounts);
        if (sdmRes) setSdmList(nextSdm);
        if (tckRes) setTickerConfig(nextTickerConfig);
        setStats(nextStats);
        hasLoadedRef.current = true;
        const nextSnapshot: SuperadminCacheSnapshot = {
          accounts: nextAccounts,
          sdmList: nextSdm,
          tickerConfig: nextTickerConfig,
          stats: nextStats,
        };
        swrCache.setSnapshot<SuperadminCacheSnapshot>(cacheKey, nextSnapshot);
        writePortalLocalCache(cacheKey, nextSnapshot);
      } else {
        setFeedback({
          type: 'err',
          text: 'Gagal memuat ringkasan audit sistem. Menampilkan cache lokal terakhir.',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat ringkasan audit sistem.';
      console.warn(`[SUPERADMIN GET] /api/admin/overview | status=ERR | rows=0 | err=${msg}`);
      setFeedback({
        type: 'err',
        text: msg,
      });
    } finally {
      isLoadingAuditRef.current = false;
      lastAuditDoneAtRef.current = Date.now();
      setLoading(false);
      if (pendingRemoteRefreshRef.current) {
        pendingRemoteRefreshRef.current = false;
        void loadAuditOverview(true);
      }
    }
  }, [cacheKey, swrCache]);

  const handleRefreshAllData = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setFeedback(null);
    try {
      const syncRes = await syncAllCollections(true);
      const prevLibSnap = readLiburanSnapshot();
      const [, , libFresh] = await Promise.all([
        onRefreshSantri(),
        loadAuditOverview(true),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring?refresh=1&sheet=1').catch(
          () => null
        ),
      ]);
      if (libFresh) {
        reconcileIncomingLiburanData(libFresh, prevLibSnap?.data ?? null);
      }
      if (!syncRes.ok) {
        setToast({
          type: 'err',
          text: syncRes.error || 'Gagal menyegarkan data dari Cloudflare D1.',
        });
      } else {
        setToast({
          type: 'ok',
          text: `Data berhasil disegarkan dari Cloudflare D1 (${syncRes.rowCount} koleksi).`,
        });
      }
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyegarkan data dari Cloudflare D1.',
      });
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadAuditOverview(false);
  }, [loadAuditOverview]);

  useEffect(() => {
    const onRealtimeSync = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; freshFromRemote?: boolean }>).detail;
      const key = detail?.key;
      const freshFromRemote = Boolean(detail?.freshFromRemote);
      if (key === 'deviceTokens') return;
      if (isLoadingAuditRef.current) {
        if (freshFromRemote) pendingRemoteRefreshRef.current = true;
        return;
      }
      if (freshFromRemote) {
        void loadAuditOverview(true);
        return;
      }
      if (
        lastAuditDoneAtRef.current > 0 &&
        Date.now() - lastAuditDoneAtRef.current < PORTAL_REALTIME_COOLDOWN_MS
      ) {
        return;
      }
      void loadAuditOverview(false);
    };
    const onForegroundResume = () => {
      if (document.visibilityState !== 'visible') return;
      if (isLoadingAuditRef.current) return;
      if (
        lastAuditDoneAtRef.current > 0 &&
        Date.now() - lastAuditDoneAtRef.current < PORTAL_REALTIME_COOLDOWN_MS
      ) {
        return;
      }
      void loadAuditOverview(false);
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
    };
  }, [loadAuditOverview]);

  const openCreateSdmModal = () => {
    setEditingSdm(null);
    setSdmNama('');
    setSdmNip('');
    setSdmRanahList(['pengurus']);
    setSdmRanahError(null);
    setSdmJabatan('');
    setSdmBidang('');
    setSdmBidangPengurus('');
    setSdmBidangPengurusManual('');
    setSdmPengurusTasks([]);
    setSdmKomplek('Semua');
    setSdmKelasDiampu('');
    setSdmModalOpen(true);
  };

  const openEditSdmModal = (item: StaffRecord) => {
    const resolvedRanahList = getStaffRanahList(item);
    const bp = item.bidangPengurus ?? '';
    const isPreset = (PENGURUS_BIDANG_OPTIONS as readonly string[]).includes(bp);
    setEditingSdm(item);
    setSdmNama(item.nama);
    setSdmNip(item.nip);
    setSdmRanahList(resolvedRanahList);
    setSdmRanahError(null);
    setSdmJabatan(item.jabatan);
    setSdmBidang(item.bidang);
    setSdmBidangPengurus(!bp ? '' : isPreset ? bp : 'LAINNYA');
    setSdmBidangPengurusManual(!bp || isPreset ? '' : bp);
    setSdmPengurusTasks(extractValidPengurusTasks(item.pengurusTasks));
    setSdmKomplek(item.komplek ?? 'Semua');
    setSdmKelasDiampu(item.kelasDiampu ?? '');
    setSdmModalOpen(true);
  };

  const toggleSdmPengurusTask = (task: PengurusTask) => {
    setSdmPengurusTasks((prev) => {
      if (prev.includes(task)) {
        return prev.filter((t) => t !== task);
      }
      const combined = [...prev, task];
      return PENGURUS_TASK_OPTIONS.filter((t) => combined.includes(t));
    });
  };

  const toggleSdmRanah = (target: StaffRanah) => {
    setSdmRanahError(null);
    setSdmRanahList((prev) => {
      if (prev.includes(target)) {
        if (prev.length <= 1) {
          setSdmRanahError('Minimal 1 ranah portal wajib dipilih.');
          return prev;
        }
        return prev.filter((r) => r !== target);
      }
      const combined = [...prev, target];
      return STAFF_RANAH_OPTIONS.filter((r) => combined.includes(r));
    });
  };

  const handleSaveSdm = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSdmRanahError(null);

    if (sdmRanahList.length === 0) {
      setSdmRanahError('Minimal 1 ranah portal wajib dipilih.');
      return;
    }

    const hasPengurus = sdmRanahList.includes('pengurus');
    const hasAsatidz = sdmRanahList.includes('asatidz');

    const resolvedBidangPengurus = hasPengurus
      ? sdmBidangPengurus === 'LAINNYA'
        ? sdmBidangPengurusManual.trim()
        : sdmBidangPengurus.trim()
      : '';

    if (hasPengurus && sdmBidangPengurus === 'LAINNYA' && !resolvedBidangPengurus) {
      setFeedback({ type: 'err', text: 'Isi nama bidang kepengurusan manual terlebih dahulu.' });
      return;
    }

    setSavingSdm(true);
    try {
      const payload = {
        nama: sdmNama.trim(),
        nip: sdmNip.trim(),
        ranah: sdmRanahList[0],
        ranahList: sdmRanahList,
        jabatan: sdmJabatan.trim(),
        bidang: sdmBidang.trim(),
        bidangPengurus: resolvedBidangPengurus,
        pengurusTasks: hasPengurus ? sdmPengurusTasks : [],
        komplek: sdmKomplek,
        kelasDiampu: hasAsatidz ? sdmKelasDiampu.trim() : '',
      };

      if (editingSdm) {
        await apiRequest(`/api/admin/sdm/${editingSdm.id}`, {
          method: 'PATCH',
          body: payload,
        });
        setFeedback({ type: 'ok', text: `Data SDM "${sdmNama.trim()}" berhasil diperbarui.` });
      } else {
        await apiRequest('/api/admin/sdm', {
          method: 'POST',
          body: payload,
        });
        setFeedback({
          type: 'ok',
          text: `SDM "${sdmNama.trim()}" ditambahkan ke Master Data dan siap diaktivasi mandiri di halaman login.`,
        });
      }
      setSdmModalOpen(false);
      await loadAuditOverview(true);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan data Master SDM.',
      });
    } finally {
      setSavingSdm(false);
    }
  };

  const handleDeleteSdm = async (item: StaffRecord) => {
    if (
      !window.confirm(
        `Hapus "${item.nama}" (${item.nip}) dari Master Data SDM Pesantren?`
      )
    ) {
      return;
    }
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/sdm/${item.id}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', text: `Data SDM ${item.nama} berhasil dihapus.` });
      await loadAuditOverview(true);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus data SDM.',
      });
    }
  };

  const handleDeleteAccount = async (acc: AdminAccountView) => {
    if (!window.confirm(`Hapus akun "${acc.nama}" (${acc.kodeIdentitas}) dari sistem?`)) {
      return;
    }
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/accounts/${acc.id}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', text: `Akun ${acc.nama} berhasil dihapus.` });
      await loadAuditOverview(true);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus akun.',
      });
    }
  };

  const registeredPengurusAccounts = accounts.filter(
    (acc) => getUserRoles(acc).includes('pengurus') && !getUserRoles(acc).includes('superadmin')
  );
  const activeAdminPembantuAccounts = registeredPengurusAccounts.filter((acc) =>
    Boolean(acc.isAdminPembantu)
  );
  const effectivePengurusId = registeredPengurusAccounts.some((acc) => acc.id === selectedPengurusId)
    ? selectedPengurusId
    : registeredPengurusAccounts[0]?.id ?? '';
  const selectedPengurusAccount =
    registeredPengurusAccounts.find((acc) => acc.id === effectivePengurusId) ?? null;

  const handleToggleAdminPembantu = async (acc: AdminAccountView, nextValue: boolean) => {
    setSavingPembantuId(acc.id);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/accounts/${encodeURIComponent(acc.id)}/admin-pembantu`, {
        method: 'PATCH',
        body: { isAdminPembantu: nextValue },
      });
      const msg = nextValue
        ? `${acc.nama} resmi ditunjuk sebagai Admin Pembantu (dapat menambah & mengelola data Ustadzah/Ustadz).`
        : `Wewenang Admin Pembantu dari ${acc.nama} berhasil dicabut.`;
      setFeedback({ type: 'ok', text: msg });
      setToast({ type: 'ok', text: msg });
      await loadAuditOverview(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memperbarui status Admin Pembantu.';
      setFeedback({ type: 'err', text: msg });
      setToast({ type: 'err', text: msg });
    } finally {
      setSavingPembantuId(null);
    }
  };

  const handleChangeOwnPassword = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingPass(true);
    try {
      await apiRequest('/api/admin/change-own-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setFeedback({ type: 'ok', text: 'Password Superadmin berhasil diperbarui.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengubah password.',
      });
    } finally {
      setSavingPass(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#E7EFEA] light-sage-canvas dark:bg-[#071410] text-slate-900 dark:text-slate-100 pb-12 transition-colors duration-200">
      {/* Header */}
      <header className="light-emerald-topbar bg-[#0B3D2E] dark:bg-[#051B14] text-white border-b border-[#185643] dark:border-[#D4AF37]/30 px-4 sm:px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#D4AF37]/20 border border-[#D4AF37]/50 flex items-center justify-center text-[#D4AF37]">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight">PUSAT KENDALI SUPERADMIN</h1>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#D4AF37] text-[#0B3D2E] whitespace-nowrap shrink-0">
                  {user.kodeIdentitas}
                </span>
              </div>
              <p className="text-xs text-emerald-200">
                {user.nama} · Akses Penuh Lintas 5 Portal & Audit Database Cloudflare D1
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              aria-label={isDark ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Gelap'}
              title={isDark ? 'Mode Terang' : 'Mode Gelap'}
              className="light-glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-[#E8C55A] text-xs font-medium transition cursor-pointer"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isDark ? 'Terang' : 'Gelap'}</span>
            </button>
            <button
              type="button"
              disabled={refreshing || loading}
              onClick={() => void handleRefreshAllData()}
              className="light-glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-60 text-xs font-medium transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Menyegarkan...' : 'Segarkan Data'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="light-glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600/90 hover:bg-rose-600 text-xs font-medium transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {feedback && (
          <div
            className={`p-4 rounded-xl border flex items-start gap-3 text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-700/60 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800/60 text-rose-900 dark:text-rose-200'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Live Database Metrics */}
        <section className="bg-[#FAFDFB] dark:bg-[#0D201A] rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] p-5 shadow-sm light-card-shadow">
          <div className="flex items-center gap-2 mb-4">
            <Database className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
            <h2 className="font-bold text-slate-900 dark:text-emerald-100">
              Status Koleksi Data Aktif (Tersinkron ke Cloudflare D1)
            </h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'Total Akun Login', val: accounts.length },
              { label: 'Data Santri', val: stats.santri },
              { label: 'Catatan Perizinan', val: stats.perizinan },
              { label: 'Tagihan SPP', val: stats.tagihan },
              { label: 'Setoran Hafalan', val: stats.hafalan },
              { label: 'Jejak Audit Log', val: stats.auditLogs },
            ].map((item) => (
              <div
                key={item.label}
                className="p-3.5 rounded-xl bg-[#F2F7F4] dark:bg-[#0A1914] border border-[#D3E2DA] dark:border-[#1E3B31]"
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">{item.label}</p>
                <p className="text-2xl font-bold text-[#0B3D2E] dark:text-[#E8C55A] mt-1">
                  {item.val}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* 5 Realms Quick Audit Launcher */}
        <section className="bg-[#FAFDFB] dark:bg-[#0D201A] rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] p-5 shadow-sm light-card-shadow space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
              <div>
                <h2 className="font-bold text-slate-900 dark:text-emerald-100">
                  Masuk & Audit Semua Ranah Portal
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-300">
                  Klik salah satu portal di bawah untuk menguji seluruh fitur di dalamnya tanpa perlu keluar akun.
                </p>
              </div>
            </div>

            {safeSantriList.length > 0 && (
              <div className="w-full sm:w-auto max-w-full min-w-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-emerald-50 dark:bg-[#0A1914] border border-emerald-200 dark:border-[#214237] px-3 py-2 rounded-xl">
                <div className="flex items-center gap-2 min-w-0">
                  <UserCheck className="w-4 h-4 text-[#0B3D2E] dark:text-[#E8C55A] shrink-0" />
                  <label className="text-xs font-medium text-[#0B3D2E] dark:text-emerald-200">
                    Profil Tinjauan Santri/Wali:
                  </label>
                </div>
                <select
                  value={selectedSantriId}
                  onChange={(e) => onSelectSantriId(e.target.value)}
                  className="w-full sm:w-auto max-w-full truncate text-xs bg-white dark:bg-[#0D201A] border border-emerald-300 dark:border-[#214237] rounded-lg px-2 py-1.5 text-slate-800 dark:text-slate-100 font-medium"
                >
                  {safeSantriList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nama} ({s.nis})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {REALM_CARDS.map((card) => (
              <div
                key={card.role}
                className="rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] p-4 flex flex-col justify-between hover:border-[#0B3D2E]/50 dark:hover:border-[#D4AF37]/50 transition bg-[#F2F7F4] dark:bg-[#0A1914]"
              >
                <div>
                  <span className="inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-[#0B3D2E] dark:text-emerald-300">
                    {card.badge}
                  </span>
                  <h3 className="font-bold text-base text-slate-900 dark:text-emerald-100 mt-2">
                    {card.title}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                    {card.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onEnterRealm(card.role)}
                  className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#0B3D2E]/90 dark:hover:bg-[#19664C] text-white text-xs font-semibold transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer"
                >
                  Buka {card.title}
                  <ArrowRight className="w-4 h-4 text-[#E8C55A]" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Kelola Teks Berjalan & Mutiara Hikmah Global */}
        <section className="bg-[#FAFDFB] dark:bg-[#0D201A] rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] p-5 shadow-sm light-card-shadow">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => setTickerManagerOpen(true)}
              title="Kelola Teks Berjalan & Mutiara Hikmah"
              aria-label="Kelola Teks Berjalan dan Mutiara Hikmah"
              className="w-10 h-10 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] border border-[#D4AF37]/60 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-5 h-5 text-[#D4AF37]" />
            </button>
            <div>
              <h2 className="font-bold text-slate-900 dark:text-emerald-100">
                Kelola Teks Berjalan &amp; Mutiara Hikmah
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
                Ketuk ikon emas di kiri untuk mengatur dawuh pengasuh, info pesantren, warna teks, gaya huruf, dan kecepatan pita di seluruh portal.
              </p>
              {tickerConfig && (
                <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 font-semibold text-[#0B3D2E] dark:text-emerald-200">
                    {(Array.isArray(tickerConfig.customItems) ? tickerConfig.customItems : []).filter((i) => i.active).length} Teks Aktif
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#0A1914] border border-slate-200 dark:border-[#214237] text-slate-700 dark:text-slate-200">
                    {normalizeTickerNeonColor(tickerConfig.textColor) === 'random' ? (
                      <>
                        <span className="w-2.5 h-2.5 rounded-full border border-black/20 bg-gradient-to-tr from-[#00FF88] via-[#FFD700] to-[#38BDF8]" />
                        <span>Acak Bergantian</span>
                      </>
                    ) : (
                      <>
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/20"
                          style={{
                            backgroundColor: normalizeTickerNeonColor(tickerConfig.textColor),
                          }}
                        />
                        <span>
                          {TICKER_COLOR_PRESETS.find(
                            (c) => c.value === normalizeTickerNeonColor(tickerConfig.textColor)
                          )?.label ?? tickerConfig.textColor}
                        </span>
                      </>
                    )}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#0A1914] border border-slate-200 dark:border-[#214237] text-slate-700 dark:text-slate-200">
                    {TICKER_FONT_OPTIONS.find((f) => f.value === tickerConfig.fontStyle)?.label ??
                      tickerConfig.fontStyle}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#0A1914] border border-slate-200 dark:border-[#214237] text-slate-700 dark:text-slate-200">
                    {TICKER_SPEED_OPTIONS.find((s) => s.value === tickerConfig.speed)?.label ??
                      tickerConfig.speed}
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Master Data SDM Pesantren */}
        <section className="bg-[#FAFDFB] dark:bg-[#0D201A] rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] p-5 shadow-sm light-card-shadow space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <UserCog className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
              <div>
                <h2 className="font-bold text-slate-900 dark:text-emerald-100">
                  Master Data SDM Pesantren (Dewan Pengasuh, Pengurus & Asatidz)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-300">
                  Daftarkan nama resmi staf agar bisa mengaktifkan akun mandiri di halaman login tanpa perlu kode aktivasi manual.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={openCreateSdmModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs font-semibold transition cursor-pointer"
            >
              <Plus className="w-4 h-4 text-[#D4AF37]" />
              Tambah Master SDM
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex flex-wrap p-1 bg-[#E5EFE9] dark:bg-[#081611] rounded-xl gap-1">
                {(
                  [
                    { id: 'semua', label: `Semua (${sdmList.length})` },
                    {
                      id: 'dewan_pengasuh',
                      label: `Dewan Pengasuh (${
                        sdmList.filter((s) => getStaffRanahList(s).includes('dewan_pengasuh')).length
                      })`,
                    },
                    {
                      id: 'pengurus',
                      label: `Pengurus (${
                        sdmList.filter((s) => getStaffRanahList(s).includes('pengurus')).length
                      })`,
                    },
                    {
                      id: 'asatidz',
                      label: `Asatidz (${
                        sdmList.filter((s) => getStaffRanahList(s).includes('asatidz')).length
                      })`,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSdmFilterRanah(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      sdmFilterRanah === tab.id
                        ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] dark:bg-[#081611] rounded-xl gap-1">
                {(
                  [
                    { id: 'semua', label: 'Semua Golongan' },
                    { id: 'Putri', label: 'Prioritas Putri (Ustadzah)' },
                    { id: 'Putra', label: 'Putra (Ustadz)' },
                  ] as const
                ).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSdmFilterGolongan(g.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      sdmFilterGolongan === g.id
                        ? g.id === 'Putri'
                          ? 'bg-rose-700 dark:bg-rose-800 text-white shadow-xs'
                          : 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
                Aktif: {sdmList.filter((s) => s.isActivated).length}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                Menunggu Aktivasi: {sdmList.filter((s) => !s.isActivated).length}
              </span>
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#D3E2DA] dark:border-[#1E3B31] text-slate-500 dark:text-slate-300 bg-[#F2F7F4] dark:bg-[#0A1914]">
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Nama & NIP</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Ranah & Jabatan</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Bidang / Hak Akses</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Komplek / Golongan</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status Aktivasi</th>
                  <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                {sdmList
                  .filter((st) => {
                    if (sdmFilterRanah !== 'semua' && !getStaffRanahList(st).includes(sdmFilterRanah)) {
                      return false;
                    }
                    if (sdmFilterGolongan !== 'semua') {
                      const gol = resolveStaffGolongan(st);
                      if (gol !== sdmFilterGolongan) return false;
                    }
                    return true;
                  })
                  .slice()
                  .sort((a, b) => {
                    const aPutri = resolveStaffGolongan(a) === 'Putri' ? 0 : 1;
                    const bPutri = resolveStaffGolongan(b) === 'Putri' ? 0 : 1;
                    return aPutri - bPutri;
                  })
                  .map((st) => {
                    const ranahList = getStaffRanahList(st);
                    const golongan = resolveStaffGolongan(st);
                    return (
                      <tr key={st.id} className="hover:bg-slate-50/80 dark:hover:bg-[#122921]">
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {st.nama}
                            </span>
                            {st.isAdminPembantu && (
                              <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 border border-amber-300/70 dark:border-amber-700/60 text-[10px] font-bold text-[#855200] dark:text-amber-200">
                                Admin Pembantu
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {st.nip}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex flex-wrap gap-1">
                            {ranahList.map((r) => (
                              <span
                                key={r}
                                className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/70 text-[#0B3D2E] dark:text-emerald-300 font-semibold text-[11px]"
                              >
                                {STAFF_RANAH_LABELS[r]}
                              </span>
                            ))}
                          </div>
                          <div className="text-slate-700 dark:text-slate-300 mt-0.5">{st.jabatan}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="text-slate-800 dark:text-slate-200">{st.bidang}</div>
                          {ranahList.includes('pengurus') && (
                            <div className="mt-0.5 space-y-1">
                              <div className="text-[11px] font-semibold text-[#9A721A] dark:text-[#E8C55A]">
                                RBAC: {st.bidangPengurus || 'Pilih saat aktivasi'}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {extractValidPengurusTasks(st.pengurusTasks).length > 0 ? (
                                  extractValidPengurusTasks(st.pengurusTasks).map((task) => (
                                    <span
                                      key={task}
                                      className="inline-block px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60 text-[10px] font-semibold"
                                    >
                                      {PENGURUS_TASK_LABELS[task]}
                                    </span>
                                  ))
                                ) : (
                                  <span className="inline-block px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-[#132B23] text-slate-600 dark:text-slate-300 text-[10px] font-medium">
                                    Akses Penuh Default
                                  </span>
                                )}
                              </div>
                            </div>
                          )}
                          {st.kelasDiampu && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {st.kelasDiampu}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {ranahList.includes('asatidz') ? (
                            golongan === 'Putri' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/60 text-[11px] font-semibold text-rose-800 dark:text-rose-200">
                                Putri · Ustadzah
                              </span>
                            ) : golongan === 'Putra' ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200">
                                Putra · Ustadz
                              </span>
                            ) : (
                              <span className="text-slate-700 dark:text-slate-300">
                                {st.komplek || 'Semua'}
                              </span>
                            )
                          ) : (
                            <span className="text-slate-700 dark:text-slate-300">
                              {st.komplek || 'Semua'}
                            </span>
                          )}
                          {st.komplekBinaan && (
                            <div className="text-[11px] text-rose-700 dark:text-rose-300 font-medium mt-0.5">
                              {st.komplekBinaan}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {st.isActivated ? (
                            <div>
                              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                Aktif
                              </span>
                              {st.username && (
                                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  @{st.username}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="inline-block px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 font-medium text-[11px]">
                              Menunggu Aktivasi Mandiri
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => openEditSdmModal(st)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#132B23] hover:bg-slate-200 dark:hover:bg-[#1B3D32] text-slate-700 dark:text-slate-200 font-medium transition cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSdm(st)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 font-medium transition cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Hapus
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Accounts Audit & Cleanup */}
        <section className="bg-[#FAFDFB] dark:bg-[#0D201A] rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] p-5 shadow-sm light-card-shadow space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
            <div>
              <h2 className="font-bold text-slate-900 dark:text-emerald-100">
                Daftar Akun Terdaftar, Penunjukan Admin Pembantu & Pembersihan Akun
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-300">
                Tunjuk pengurus terdaftar menjadi Admin Pembantu (kelola SDM Putri: Pengurus Putri &amp; Ustadzah), pantau kode aktivasi, dan bersihkan akun uji coba.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-[#D4AF37]/45 bg-gradient-to-r from-[#F4FAF6] via-white to-[#FFFBEB] dark:from-[#0A1914] dark:via-[#0F261F] dark:to-[#1C2115] p-3.5 space-y-2.5">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0B3D2E] dark:text-emerald-200">
                  <ShieldCheck className="w-4 h-4 text-[#9A721A] dark:text-[#E8C55A]" />
                  <span>Pilih Pengurus Terdaftar Menjadi Admin Pembantu</span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Pengurus terpilih login memakai akunnya yang sudah terdaftar dan otomatis mendapat form Master SDM khusus Putri (Pengurus Putri &amp; Ustadzah, termasuk pembagian Bidang Kepengurusan &amp; Wewenang Tugas). Penambahan SDM Putra, ranah Dewan Pengasuh, dan pengaturan inti Superadmin tetap di luar kendali Admin Pembantu, seluruh aktivitas tercatat di Audit Log, serta statusnya dapat dicabut kapan saja.
                </p>
              </div>
              {registeredPengurusAccounts.length > 0 ? (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                  <select
                    aria-label="Pilih Pengurus Terdaftar Menjadi Admin Pembantu"
                    value={effectivePengurusId}
                    onChange={(e) => setSelectedPengurusId(e.target.value)}
                    className="px-3 py-2 text-xs rounded-xl border border-[#D3E2DA] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 font-medium min-w-[230px]"
                  >
                    {registeredPengurusAccounts.map((pg) => (
                      <option key={pg.id} value={pg.id}>
                        {pg.nama} ({pg.kodeIdentitas})
                        {pg.isAdminPembantu ? ' — Admin Pembantu' : ''}
                      </option>
                    ))}
                  </select>
                  {selectedPengurusAccount && (
                    <button
                      type="button"
                      disabled={savingPembantuId === selectedPengurusAccount.id}
                      onClick={() =>
                        void handleToggleAdminPembantu(
                          selectedPengurusAccount,
                          !selectedPengurusAccount.isAdminPembantu
                        )
                      }
                      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                        selectedPengurusAccount.isAdminPembantu
                          ? 'bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200 hover:bg-amber-100'
                          : 'bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white'
                      }`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
                      <span>
                        {savingPembantuId === selectedPengurusAccount.id
                          ? 'Memproses...'
                          : selectedPengurusAccount.isAdminPembantu
                          ? 'Cabut Admin Pembantu'
                          : 'Jadikan Admin Pembantu'}
                      </span>
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Belum ada akun Pengurus terdaftar.
                </span>
              )}
            </div>

            {activeAdminPembantuAccounts.length > 0 && (
              <div className="pt-2 border-t border-[#D3E2DA] dark:border-[#1E3B31] flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Admin Pembantu Aktif:
                </span>
                {activeAdminPembantuAccounts.map((ap) => (
                  <span
                    key={ap.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-50 dark:bg-[#132B23] border border-emerald-200 dark:border-emerald-700/60 text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-200"
                  >
                    <span>
                      {ap.nama} ({ap.kodeIdentitas})
                    </span>
                    <button
                      type="button"
                      disabled={savingPembantuId === ap.id}
                      onClick={() => void handleToggleAdminPembantu(ap, false)}
                      className="text-[10px] font-bold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer disabled:opacity-50"
                    >
                      Cabut
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#D3E2DA] dark:border-[#1E3B31] text-slate-500 dark:text-slate-300 bg-[#F2F7F4] dark:bg-[#0A1914]">
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Nama Pengguna</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Role</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">ID / NIS</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Username</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status & Kode Aktivasi</th>
                  <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                {accounts.map((acc) => {
                  const isPengurusAccount =
                    getUserRoles(acc).includes('pengurus') &&
                    !getUserRoles(acc).includes('superadmin');
                  return (
                    <tr key={acc.id} className="hover:bg-slate-50/80 dark:hover:bg-[#122921]">
                      <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {acc.nama}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1">
                          {getUserRoles(acc).map((r) => (
                            <span
                              key={r}
                              className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#132B23] font-medium text-slate-700 dark:text-slate-200"
                            >
                              {r}
                            </span>
                          ))}
                          {acc.isAdminPembantu && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 border border-amber-300/70 dark:border-amber-700/60 font-bold text-[#855200] dark:text-amber-200">
                              Admin Pembantu
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {acc.kodeIdentitas}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {acc.username}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {acc.isActivated ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            Aktif
                          </span>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-400 font-mono font-semibold">
                            Belum Aktivasi ({acc.activationCode})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {acc.role !== 'superadmin' ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isPengurusAccount && (
                              <button
                                type="button"
                                disabled={savingPembantuId === acc.id}
                                onClick={() =>
                                  void handleToggleAdminPembantu(acc, !acc.isAdminPembantu)
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer disabled:opacity-50 ${
                                  acc.isAdminPembantu
                                    ? 'bg-amber-50 dark:bg-amber-950/60 border border-amber-300/80 dark:border-amber-700/60 text-amber-900 dark:text-amber-200 hover:bg-amber-100'
                                    : 'bg-emerald-50 dark:bg-[#132B23] border border-emerald-200 dark:border-emerald-800/70 text-[#0B3D2E] dark:text-emerald-200 hover:bg-emerald-100'
                                }`}
                              >
                                <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
                                <span>
                                  {savingPembantuId === acc.id
                                    ? 'Proses...'
                                    : acc.isAdminPembantu
                                    ? 'Cabut Pembantu'
                                    : 'Jadikan Pembantu'}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteAccount(acc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 font-medium transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Hapus
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">
                            Akun Induk
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Security: Update Superadmin Password */}
        <section className="bg-[#FAFDFB] dark:bg-[#0D201A] rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] p-5 shadow-sm light-card-shadow max-w-2xl">
            <div className="flex items-center gap-2 mb-3">
              <KeyRound className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
              <h2 className="font-bold text-slate-900 dark:text-emerald-100">
                Keamanan Akun Superadmin
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mb-4">
              Ganti kata sandi akun induk <strong>{user.kodeIdentitas}</strong> dengan kata sandi pribadi yang kuat.
            </p>
            <form onSubmit={handleChangeOwnPassword} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Password Saat Ini
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm"
                  placeholder="Masukkan password saat ini"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Password Baru (Minimal 8 Karakter)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm"
                  placeholder="Minimal 8 karakter"
                />
              </div>
              <button
                type="submit"
                disabled={savingPass}
                className="px-4 py-2.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#0B3D2E]/90 dark:hover:bg-[#19664C] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {savingPass ? 'Menyimpan...' : 'Simpan Password Baru'}
              </button>
            </form>
          </section>
      </main>

      <Modal
        open={sdmModalOpen}
        onClose={() => setSdmModalOpen(false)}
        title={editingSdm ? 'Edit Master Data SDM Pesantren' : 'Tambah Master Data SDM Pesantren'}
        subtitle="Nama yang terdaftar otomatis muncul pada alur Aktivasi Akun Mandiri di layar login."
      >
        <form onSubmit={handleSaveSdm} className="space-y-4">
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Ranah Portal (Multi-Pilih · Minimal 1)
              </label>
              <div className="flex flex-wrap gap-2">
                {STAFF_RANAH_OPTIONS.map((option) => {
                  const selected = sdmRanahList.includes(option);
                  return (
                    <button
                      key={option}
                      type="button"
                      role="checkbox"
                      aria-checked={selected}
                      onClick={() => toggleSdmRanah(option)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                        selected
                          ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white border-[#0B3D2E] dark:border-[#24785B] shadow-xs'
                          : 'bg-white dark:bg-[#0A1914] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#214237] hover:border-[#0B3D2E]/60 dark:hover:border-emerald-700'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-full flex items-center justify-center border ${
                          selected
                            ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B3D2E]'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {selected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                      </span>
                      <span>{STAFF_RANAH_LABELS[option]}</span>
                    </button>
                  );
                })}
              </div>
              {sdmRanahError && (
                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400 mt-1">
                  {sdmRanahError}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                NIP / Kode Staf (Opsional saat tambah)
              </label>
              <input
                type="text"
                value={sdmNip}
                onChange={(e) => setSdmNip(e.target.value)}
                placeholder="Otomatis jika dikosongkan"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Nama Lengkap & Gelar
            </label>
            <input
              type="text"
              required
              value={sdmNama}
              onChange={(e) => setSdmNama(e.target.value)}
              placeholder="Contoh: Ust. Muhammad Syafi'i, S.Pd.I"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Jabatan
              </label>
              <input
                type="text"
                value={sdmJabatan}
                onChange={(e) => setSdmJabatan(e.target.value)}
                placeholder="Contoh: Bendahara Utama"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Komplek Binaan
              </label>
              <select
                value={sdmKomplek}
                onChange={(e) => setSdmKomplek(e.target.value as 'Semua' | 'Putra' | 'Putri')}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] text-sm bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100"
              >
                <option value="Semua">Semua Komplek</option>
                <option value="Putra">Putra</option>
                <option value="Putri">Putri</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Bidang Tugas
            </label>
            <input
              type="text"
              value={sdmBidang}
              onChange={(e) => setSdmBidang(e.target.value)}
              placeholder="Contoh: Keuangan Pondok / Tahfidz Al-Qur'an"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
            />
          </div>

          {sdmRanahList.includes('pengurus') && (
            <div className="space-y-3 p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-800 dark:text-amber-200">
                  Bidang Kepengurusan (Label Divisi)
                </label>
                <select
                  value={sdmBidangPengurus}
                  onChange={(e) => setSdmBidangPengurus(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700/60 text-sm bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100"
                >
                  <option value="">Biarkan Staf Memilih Saat Aktivasi Mandiri</option>
                  {PENGURUS_BIDANG_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  <option value="LAINNYA">Lainnya (Tulis Bidang Manual)</option>
                </select>
                {sdmBidangPengurus === 'LAINNYA' && (
                  <input
                    type="text"
                    required
                    value={sdmBidangPengurusManual}
                    onChange={(e) => setSdmBidangPengurusManual(e.target.value)}
                    placeholder="Tulis nama bidang kepengurusan..."
                    className="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700/60 text-sm bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100"
                  />
                )}
              </div>

              <div className="pt-2 border-t border-amber-200/80 dark:border-amber-800/50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-slate-800 dark:text-amber-200">
                    Wewenang Tugas Pengurus (Pilih Satu atau Lebih)
                  </label>
                  {sdmPengurusTasks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSdmPengurusTasks([])}
                      className="text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
                    >
                      Reset ke Default Penuh
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PENGURUS_TASK_OPTIONS.map((task) => {
                    const checked = sdmPengurusTasks.includes(task);
                    return (
                      <label
                        key={task}
                        className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          checked
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 border-[#0B3D2E] dark:border-emerald-600'
                            : 'bg-white dark:bg-[#0A1914] border-amber-200/90 dark:border-[#214237] hover:border-amber-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSdmPengurusTask(task)}
                          className="mt-0.5 w-4 h-4 rounded accent-[#0B3D2E] shrink-0 cursor-pointer"
                        />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {PENGURUS_TASK_LABELS[task]}
                          </span>
                          <span className="block text-[11px] text-slate-600 dark:text-slate-300 leading-snug mt-0.5">
                            {PENGURUS_TASK_DESCRIPTIONS[task]}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-amber-200/80 leading-snug">
                  Jika belum ada tugas yang dicentang, akun Pengurus tetap mendapat akses penuh default (kompatibilitas mundur). Centang satu atau lebih tugas untuk membatasi menu &amp; aksi sesuai divisi.
                </p>
              </div>
            </div>
          )}

          {sdmRanahList.includes('asatidz') && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Kelas / Halaqah Diampu (Opsional)
              </label>
              <input
                type="text"
                value={sdmKelasDiampu}
                onChange={(e) => setSdmKelasDiampu(e.target.value)}
                placeholder="Contoh: Halaqah Tahfidz Juz 1–10"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSdmModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-[#214237] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132B23] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingSdm}
              className="px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {savingSdm ? 'Menyimpan...' : editingSdm ? 'Simpan Perubahan' : 'Tambah ke Master SDM'}
            </button>
          </div>
        </form>
      </Modal>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl shadow-xl border flex items-center gap-2.5 text-xs font-semibold ${
            toast.type === 'ok'
              ? 'bg-[#0B3D2E] border-[#D4AF37]/60 text-white'
              : 'bg-rose-700 border-rose-400/60 text-white'
          }`}
        >
          {toast.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-[#D4AF37] shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-200 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}
      <TickerManagerModal
        open={tickerManagerOpen}
        onClose={() => setTickerManagerOpen(false)}
        config={tickerConfig}
        onSaved={(next) => {
          setTickerConfig(next);
          setToast({
            type: 'ok',
            text: 'Pengaturan Teks Berjalan & Mutiara Hikmah berhasil disimpan.',
          });
        }}
      />
    </div>
  );
}