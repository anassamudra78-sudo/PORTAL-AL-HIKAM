import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  BookOpenCheck,
  CalendarCheck,
  CalendarRange,
  Check,
  ClipboardEdit,
  ClipboardList,
  Clock,
  FileText,
  Home,
  Plus,
} from 'lucide-react';
import {
  formatCapaianHafalanShort,
  resolveSantriTargetJuz,
  type AbsensiRecord,
  type HafalanRecord,
  type JadwalPelajaranItem,
  type JenjangRecord,
  type KedisiplinanRecord,
  type KelasRecord,
  type LaporanPembelajaranRecord,
  type MataPelajaranRecord,
  type MonitoringLiburanResponse,
  type NilaiRecord,
  type PemantauanPulangSummary,
  type PengumumanRecord,
  type PerizinanRecord,
  type RaporConfig,
  type RaporSantriRecord,
  type SantriRecord,
  type TickerConfig,
  type UserAccount,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { formatDateId } from '../lib/format';
import { useNotificationInbox } from '../lib/notificationsRead';
import { REALTIME_SYNC_EVENT } from '../lib/portalBackend';
import { hasMapelKelasScope, mapelBelongsToKelas } from '../shared/relations';
import {
  PORTAL_REALTIME_COOLDOWN_MS,
  readPortalLocalCache,
  usePortalSwrCache,
  useSkeletonCap,
  writePortalLocalCache,
} from '../lib/portalSwrCache';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { useAdaptiveLayout } from '../hooks/useAdaptiveLayout';
import { AkunModule, type StaffActivityStat } from '../components/account/AkunModule';
import { PemantauanSantriPulangModule } from '../components/pemantauan/PemantauanSantriPulangModule';
import { TargetHafalanManager } from '../components/hafalan/TargetHafalanManager';
import { MonitoringLiburanModule } from '../components/liburan/MonitoringLiburanModule';
import { getJakartaTimePartsFromEpoch } from '../components/liburan/liburanTimeValidation';
import { SantriComprehensiveReport } from '../components/reports/SantriComprehensiveReport';
import { RaporSantriModule } from '../components/reports/RaporSantriModule';
import { JadwalHariIniTickerCard } from '../components/shared/JadwalHariIniTickerCard';
import { NotificationBellModal } from '../components/shared/NotificationBellModal';
import { canUserManageTicker, TickerManagerModal } from '../components/shared/TickerManagerModal';
import {
  SantriCountDrilldownCard,
  resolveUserKomplek,
} from '../components/shared/SantriCountDrilldownCard';
import {
  BackToBerandaButton,
  DataPanel,
  EmptyState,
  LoadingSkeleton,
  MetricTile,
  Modal,
  PageHeader,
  StatusIndicator,
} from '../components/ui/Primitives';

type NilaiBidang = 'Diniyah' | 'Tahfidz' | 'Umum';

function normalizeNilaiBidang(kategori?: string | null): NilaiBidang {
  if (kategori === 'Tahfidz') return 'Tahfidz';
  if (kategori === 'Umum') return 'Umum';
  return 'Diniyah';
}

function computePredikatClient(nilaiAkhir: number): NilaiRecord['predikat'] {
  if (nilaiAkhir >= 88) return 'A';
  if (nilaiAkhir >= 80) return 'B+';
  if (nilaiAkhir >= 72) return 'B';
  if (nilaiAkhir >= 65) return 'C+';
  return 'C';
}

function isScoreBelowKkm(value: number | null | undefined, kkm: number): boolean {
  return value !== null && value !== undefined && Number.isFinite(value) && value < kkm;
}

const QUICK_CATATAN_BY_BIDANG: Record<NilaiBidang, string[]> = {
  Tahfidz: [
    'Lancar & mutqin',
    "Perlu muroja'ah",
    'Tajwid / makhraj',
    'Target tercapai',
  ],
  Diniyah: [
    'Paham kaidah & makna',
    'Bacaan kitab lancar',
    'Perlu pendalaman nahwu',
    'Aktif takrar & diskusi',
  ],
  Umum: [
    'Sangat aktif & tuntas',
    'Pemahaman materi baik',
    'Perlu latihan soal',
    'Tugas lengkap & rapi',
  ],
};

interface AsatidzCacheSnapshot {
  kelas: KelasRecord[];
  jenjangList: JenjangRecord[];
  mataPelajaranList: MataPelajaranRecord[];
  jadwalPelajaran: JadwalPelajaranItem[];
  santri: SantriRecord[];
  absensi: AbsensiRecord[];
  nilai: NilaiRecord[];
  hafalan: HafalanRecord[];
  laporan: LaporanPembelajaranRecord[];
  perizinan: PerizinanRecord[];
  kedisiplinan: KedisiplinanRecord[];
  pemantauanPulang: PemantauanPulangSummary | null;
  liburanData: MonitoringLiburanResponse | null;
  selectedLiburanDate: string;
  pengumuman: PengumumanRecord[];
  tickerConfig: TickerConfig | null;
  raporList: RaporSantriRecord[];
  raporConfig: RaporConfig | null;
}

export function AsatidzPortal({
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
  const { kpiGridClass, threeCardGridClass, contentWidth } =
    useAdaptiveLayout(true);
  const swrCache = usePortalSwrCache();
  const cacheKey = `asatidz:${user.id}`;
  const { swrEntry, initialCache } = useMemo(() => {
    const entry = swrCache.getSnapshot<AsatidzCacheSnapshot>(cacheKey);
    return {
      swrEntry: entry,
      initialCache: entry ?? readPortalLocalCache<AsatidzCacheSnapshot>(cacheKey),
    };
  }, [cacheKey, swrCache]);
  const hasLoadedRef = useRef(Boolean(initialCache));

  const [section, setSection] = useState('kelas');
  const [loading, setLoading] = useState(!initialCache);
  useSkeletonCap(loading, setLoading);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarImgFailed, setAvatarImgFailed] = useState(false);

  const [kelas, setKelas] = useState<KelasRecord[]>(() =>
    Array.isArray(initialCache?.data?.kelas) ? initialCache.data.kelas : []
  );
  const [jenjangList, setJenjangList] = useState<JenjangRecord[]>(() =>
    Array.isArray(initialCache?.data?.jenjangList) ? initialCache.data.jenjangList : []
  );
  const [mataPelajaranList, setMataPelajaranList] = useState<MataPelajaranRecord[]>(() =>
    Array.isArray(initialCache?.data?.mataPelajaranList)
      ? initialCache.data.mataPelajaranList
      : []
  );
  const [jadwalPelajaran, setJadwalPelajaran] = useState<JadwalPelajaranItem[]>(() =>
    Array.isArray(initialCache?.data?.jadwalPelajaran) ? initialCache.data.jadwalPelajaran : []
  );
  const [santri, setSantri] = useState<SantriRecord[]>(() =>
    Array.isArray(initialCache?.data?.santri) ? initialCache.data.santri : []
  );
  const [absensi, setAbsensi] = useState<AbsensiRecord[]>(() =>
    Array.isArray(initialCache?.data?.absensi) ? initialCache.data.absensi : []
  );
  const [nilai, setNilai] = useState<NilaiRecord[]>(() =>
    Array.isArray(initialCache?.data?.nilai) ? initialCache.data.nilai : []
  );
  const [hafalan, setHafalan] = useState<HafalanRecord[]>(() =>
    Array.isArray(initialCache?.data?.hafalan) ? initialCache.data.hafalan : []
  );
  const [laporan, setLaporan] = useState<LaporanPembelajaranRecord[]>(() =>
    Array.isArray(initialCache?.data?.laporan) ? initialCache.data.laporan : []
  );
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>(() =>
    Array.isArray(initialCache?.data?.perizinan) ? initialCache.data.perizinan : []
  );
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>(() =>
    Array.isArray(initialCache?.data?.kedisiplinan) ? initialCache.data.kedisiplinan : []
  );
  const [pemantauanPulang, setPemantauanPulang] = useState<PemantauanPulangSummary | null>(
    () => initialCache?.data?.pemantauanPulang ?? null
  );
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(
    () => initialCache?.data?.liburanData ?? null
  );
  const [selectedLiburanDate, setSelectedLiburanDate] = useState(() => {
    const todayWib = getJakartaTimePartsFromEpoch(Date.now()).date;
    const cachedDate = (initialCache?.data?.selectedLiburanDate ?? '').trim().slice(0, 10);
    return cachedDate === todayWib ? todayWib : '';
  });
  const [isManualLiburanDate, setIsManualLiburanDate] = useState(false);
  const hasManualLiburanDateRef = useRef(false);
  const [pengumuman, setPengumuman] = useState<PengumumanRecord[]>(() =>
    Array.isArray(initialCache?.data?.pengumuman) ? initialCache.data.pengumuman : []
  );
  const [tickerConfig, setTickerConfig] = useState<TickerConfig | null>(
    () => initialCache?.data?.tickerConfig ?? null
  );
  const [raporList, setRaporList] = useState<RaporSantriRecord[]>(() =>
    Array.isArray(initialCache?.data?.raporList) ? initialCache.data.raporList : []
  );
  const [raporConfig, setRaporConfig] = useState<RaporConfig | null>(
    () => initialCache?.data?.raporConfig ?? null
  );
  const [rekapSubTab, setRekapSubTab] = useState<'rapor' | 'monitoring'>('rapor');
  const [raporInitialSantriId, setRaporInitialSantriId] = useState<string | undefined>(undefined);
  const [tickerManagerOpen, setTickerManagerOpen] = useState(false);
  const [notifModalOpen, setNotifModalOpen] = useState(false);

  // Sub-page interactive filters & refs
  const [absFilter, setAbsFilter] = useState<'semua' | 'hadir' | 'izin_sakit' | 'alpa'>('semua');
  const [nilaiFilter, setNilaiFilter] = useState<'semua' | NilaiBidang>('semua');
  const [hafalanFilter, setHafalanFilter] = useState<'semua' | 'menunggu' | 'terverifikasi'>(
    'semua'
  );
  const absListRef = useRef<HTMLDivElement | null>(null);
  const nilaiListRef = useRef<HTMLDivElement | null>(null);
  const hafalanListRef = useRef<HTMLDivElement | null>(null);

  // Batch Absensi Kelas form
  const [absTanggal, setAbsTanggal] = useState<string>(() =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
  );
  const [absKelasId, setAbsKelasId] = useState('');
  const [absKitabId, setAbsKitabId] = useState('');
  const [absBatchEntries, setAbsBatchEntries] = useState<
    Record<string, { status: AbsensiRecord['status']; keterangan: string }>
  >({});
  const [absError, setAbsError] = useState<string | null>(null);

  // Batch Input Nilai Per Kelas
  const [nilKelasId, setNilKelasId] = useState('');
  const [nilMapel, setNilMapel] = useState('');
  const [nilCustomMapel, setNilCustomMapel] = useState('');
  const [nilKategori, setNilKategori] = useState<NilaiBidang>('Diniyah');
  const [nilBatchEntries, setNilBatchEntries] = useState<
    Record<string, { nilai: string; catatan: string }>
  >({});
  const [nilBatchDirty, setNilBatchDirty] = useState(false);
  const [nilError, setNilError] = useState<string | null>(null);
  const [nilAvatarErrors, setNilAvatarErrors] = useState<Record<string, boolean>>({});

  // Hafalan input modal
  const [hflModal, setHflModal] = useState(false);
  const [hflSantriId, setHflSantriId] = useState('');
  const [hflJuz, setHflJuz] = useState('11');
  const [hflSurah, setHflSurah] = useState('');
  const [hflMulai, setHflMulai] = useState('1');
  const [hflSelesai, setHflSelesai] = useState('20');
  const [hflJenis, setHflJenis] = useState<'Ziyadah' | 'Murajaah'>('Ziyadah');
  const [hflPredikat, setHflPredikat] =
    useState<HafalanRecord['predikat']>('Mumtaz');
  const [hflCatatan, setHflCatatan] = useState('');
  const [targetModalOpen, setTargetModalOpen] = useState(false);

  // Laporan pembelajaran modal
  const [lprModal, setLprModal] = useState(false);
  const [lprKelasId, setLprKelasId] = useState('kls-01');
  const [lprMateri, setLprMateri] = useState('');
  const [lprHadir, setLprHadir] = useState('17');
  const [lprTotal, setLprTotal] = useState('18');
  const [lprKendala, setLprKendala] = useState('');
  const [lprRekomendasi, setLprRekomendasi] = useState('');

  const reloadLiburan = useCallback(async (tgl?: string) => {
    const params = new URLSearchParams({ refresh: '1' });
    if (tgl) params.set('tanggal', tgl);
    const lib = await apiRequest<MonitoringLiburanResponse>(
      `/api/liburan/monitoring?${params.toString()}`
    );
    setLiburanData(lib);
    setSelectedLiburanDate(lib.tanggalTerpilih);
  }, []);

  const isLoadingDataRef = useRef(false);
  const pendingRemoteRefreshRef = useRef(false);
  const lastLoadDataDoneAtRef = useRef(
    swrEntry && !swrEntry.stale && Date.now() - swrEntry.timestamp < PORTAL_REALTIME_COOLDOWN_MS
      ? swrEntry.timestamp
      : 0
  );
  const selectedLiburanDateRef = useRef(selectedLiburanDate);
  useEffect(() => {
    selectedLiburanDateRef.current = selectedLiburanDate;
  }, [selectedLiburanDate]);

  useEffect(() => {
    if (section !== 'mode_liburan') return;
    void reloadLiburan(
      hasManualLiburanDateRef.current ? selectedLiburanDateRef.current || undefined : undefined
    ).catch(() => {
      // Pertahankan data lokal jika D1 sementara lambat
    });
  }, [section, reloadLiburan]);

  const loadData = useCallback(async () => {
    if (isLoadingDataRef.current) return;
    isLoadingDataRef.current = true;
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const [kls, jnj, mpl, jpl, snt, abs, nil, hfl, lpr, izn, dsp, pem, lib, pgm, tck, rpr, rpc] = await Promise.all([
        apiRequest<{ data: KelasRecord[] }>('/api/kelas'),
        apiRequest<{ data: JenjangRecord[] }>('/api/jenjang').catch(() => ({
          data: [] as JenjangRecord[],
        })),
        apiRequest<{ data: MataPelajaranRecord[] }>('/api/mata-pelajaran'),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran'),
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: LaporanPembelajaranRecord[] }>('/api/laporan-pembelajaran'),
        apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
        apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang'),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring?refresh=1&sheet=0'),
        apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman?portalRole=asatidz').catch(() => ({
          data: [] as PengumumanRecord[],
        })),
        apiRequest<{ data: TickerConfig }>('/api/ticker-config').catch(() => ({
          data: null as TickerConfig | null,
        })),
        apiRequest<{ data: RaporSantriRecord[] }>('/api/rapor').catch(() => ({
          data: [] as RaporSantriRecord[],
        })),
        apiRequest<{ data: RaporConfig | null }>('/api/rapor-config').catch(() => ({
          data: null as RaporConfig | null,
        })),
      ]);
      const nextKelas = Array.isArray(kls?.data) ? kls.data : [];
      const nextJenjang = Array.isArray(jnj?.data) ? jnj.data : [];
      const nextMapel = Array.isArray(mpl?.data) ? mpl.data : [];
      const nextJadwalPelajaran = Array.isArray(jpl?.data) ? jpl.data : [];
      const nextSantri = Array.isArray(snt?.data) ? snt.data : [];
      const nextAbsensi = Array.isArray(abs?.data) ? abs.data : [];
      const nextNilai = Array.isArray(nil?.data) ? nil.data : [];
      const nextHafalan = Array.isArray(hfl?.data) ? hfl.data : [];
      const nextLaporan = Array.isArray(lpr?.data) ? lpr.data : [];
      const nextPerizinan = Array.isArray(izn?.data) ? izn.data : [];
      const nextKedisiplinan = Array.isArray(dsp?.data) ? dsp.data : [];
      const nextPengumuman = Array.isArray(pgm?.data) ? pgm.data : [];
      const nextTickerConfig = tck?.data ?? null;
      const nextRaporList = Array.isArray(rpr?.data) ? rpr.data : [];
      const nextRaporConfig = rpc?.data ?? null;
      const nextSelectedLiburanDate = lib?.tanggalTerpilih ?? '';

      setKelas(nextKelas);
      setJenjangList(nextJenjang);
      setMataPelajaranList(nextMapel);
      setJadwalPelajaran(nextJadwalPelajaran);
      setSantri(nextSantri);
      setAbsensi(nextAbsensi);
      setNilai(nextNilai);
      setHafalan(nextHafalan);
      setLaporan(nextLaporan);
      setPerizinan(nextPerizinan);
      setKedisiplinan(nextKedisiplinan);
      setPemantauanPulang(pem ?? null);
      setLiburanData(lib ?? null);
      setSelectedLiburanDate(nextSelectedLiburanDate);
      setPengumuman(nextPengumuman);
      setTickerConfig(nextTickerConfig);
      setRaporList(nextRaporList);
      setRaporConfig(nextRaporConfig);
      hasLoadedRef.current = true;

      const nextSnapshot: AsatidzCacheSnapshot = {
        kelas: nextKelas,
        jenjangList: nextJenjang,
        mataPelajaranList: nextMapel,
        jadwalPelajaran: nextJadwalPelajaran,
        santri: nextSantri,
        absensi: nextAbsensi,
        nilai: nextNilai,
        hafalan: nextHafalan,
        laporan: nextLaporan,
        perizinan: nextPerizinan,
        kedisiplinan: nextKedisiplinan,
        pemantauanPulang: pem ?? null,
        liburanData: lib ?? null,
        selectedLiburanDate: nextSelectedLiburanDate,
        pengumuman: nextPengumuman,
        tickerConfig: nextTickerConfig,
        raporList: nextRaporList,
        raporConfig: nextRaporConfig,
      };
      swrCache.setSnapshot<AsatidzCacheSnapshot>(cacheKey, nextSnapshot);
      writePortalLocalCache(cacheKey, nextSnapshot);
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : 'Gagal memuat sebagian data portal asatidz.'
      );
    } finally {
      isLoadingDataRef.current = false;
      lastLoadDataDoneAtRef.current = Date.now();
      setLoading(false);
      if (pendingRemoteRefreshRef.current) {
        pendingRemoteRefreshRef.current = false;
        void loadData();
      }
    }
  }, [cacheKey, swrCache]);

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
    let liburanTimer: number | null = null;
    const onRealtimeSync = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; freshFromRemote?: boolean }>).detail;
      const key = detail?.key;
      const freshFromRemote = Boolean(detail?.freshFromRemote);
      if (key === 'deviceTokens') return;
      if (key === 'laporanKegiatanRumah') {
        if (liburanTimer !== null) window.clearTimeout(liburanTimer);
        liburanTimer = window.setTimeout(() => {
          liburanTimer = null;
          void reloadLiburan(
            hasManualLiburanDateRef.current
              ? selectedLiburanDateRef.current || undefined
              : undefined
          ).catch(() => {});
        }, 300);
        return;
      }
      if (isLoadingDataRef.current) {
        if (freshFromRemote) pendingRemoteRefreshRef.current = true;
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
      void loadData();
    };
    const onForegroundResume = () => {
      if (document.visibilityState !== 'visible') return;
      if (isLoadingDataRef.current) return;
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
      if (liburanTimer !== null) window.clearTimeout(liburanTimer);
    };
  }, [loadData, reloadLiburan]);

  const userKomplek = useMemo(() => resolveUserKomplek(user), [user]);

  const scopedSantri = useMemo(() => {
    if (userKomplek === 'Semua') return santri;
    return santri.filter((s) => s.jenisKelamin === userKomplek);
  }, [santri, userKomplek]);

  const scopedSantriIds = useMemo(
    () => new Set(scopedSantri.map((s) => s.id)),
    [scopedSantri]
  );

  useEffect(() => {
    const defaultId = scopedSantri[0]?.id || '';
    if (!defaultId) return;
    setHflSantriId((prev) => (prev && scopedSantriIds.has(prev) ? prev : defaultId));
  }, [scopedSantri, scopedSantriIds]);

  useEffect(() => {
    setAvatarImgFailed(false);
  }, [user.fotoUrl]);

  const diampuKitabSet = useMemo(
    () => new Set(user.kitabDiampuIds ?? []),
    [user.kitabDiampuIds]
  );

  const activeKitabList = useMemo(() => {
    const active = mataPelajaranList.filter((m) => m.aktif !== false);
    if (diampuKitabSet.size === 0) return active;
    return [...active].sort((a, b) => {
      const aIn = diampuKitabSet.has(a.id) ? 0 : 1;
      const bIn = diampuKitabSet.has(b.id) ? 0 : 1;
      return aIn - bIn;
    });
  }, [mataPelajaranList, diampuKitabSet]);

  const kkmByMapelName = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of mataPelajaranList) {
      const key = (m.namaPelajaran ?? '').trim().toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, m.kkm ?? 75);
      }
    }
    return map;
  }, [mataPelajaranList]);

  useEffect(() => {
    if (kelas.length > 0 && (!absKelasId || !kelas.some((k) => k.id === absKelasId))) {
      setAbsKelasId(kelas[0].id);
    }
  }, [kelas, absKelasId]);

  useEffect(() => {
    if (
      activeKitabList.length > 0 &&
      (!absKitabId || !activeKitabList.some((m) => m.id === absKitabId))
    ) {
      setAbsKitabId(activeKitabList[0].id);
    }
  }, [activeKitabList, absKitabId]);

  const santriInSelectedKelas = useMemo(() => {
    if (!absKelasId) return [];
    return scopedSantri.filter((s) => s.kelasId === absKelasId);
  }, [scopedSantri, absKelasId]);

  useEffect(() => {
    const next: Record<string, { status: AbsensiRecord['status']; keterangan: string }> = {};
    for (const s of santriInSelectedKelas) {
      next[s.id] = { status: 'hadir', keterangan: '' };
    }
    setAbsBatchEntries(next);
    setAbsError(null);
  }, [absKelasId, santriInSelectedKelas]);

  const scopedAbsensi = useMemo(() => {
    if (userKomplek === 'Semua') return absensi;
    return absensi.filter((a) => scopedSantriIds.has(a.santriId));
  }, [absensi, scopedSantriIds, userKomplek]);

  const scopedNilai = useMemo(() => {
    if (userKomplek === 'Semua') return nilai;
    return nilai.filter((n) => scopedSantriIds.has(n.santriId));
  }, [nilai, scopedSantriIds, userKomplek]);

  const santriInNilKelas = useMemo(() => {
    if (!nilKelasId) return [];
    return scopedSantri.filter((s) => s.kelasId === nilKelasId);
  }, [scopedSantri, nilKelasId]);

  const nilMapelOptions = useMemo(() => {
    const selectedKelasObj = nilKelasId
      ? kelas.find((k) => k.id === nilKelasId)
      : undefined;
    const selectedKelasMapelIds = new Set(selectedKelasObj?.mapelIds ?? []);
    const selectedProgLower = (selectedKelasObj?.program || '').trim().toLowerCase();
    const santriIdsInKelas = new Set(santriInNilKelas.map((s) => s.id));

    const map = new Map<
      string,
      { value: string; label: string; bidang: NilaiBidang; diampu: boolean }
    >();
    for (const m of activeKitabList) {
      if (selectedKelasObj) {
        const hasKelasScope = hasMapelKelasScope(m);
        const matchesKelas =
          selectedKelasMapelIds.has(m.id) ||
          (hasKelasScope
            ? mapelBelongsToKelas(m, selectedKelasObj)
            : m.jenjangNama?.trim()
              ? m.jenjangNama.trim().toLowerCase() === selectedProgLower
              : true);
        if (!matchesKelas) continue;
      }
      const name = (m.namaPelajaran ?? '').trim();
      const key = name.toLowerCase();
      if (!key || map.has(key)) continue;
      const diampu = diampuKitabSet.has(m.id);
      map.set(key, {
        value: name,
        label: `${diampu ? '★ ' : ''}${m.kode ? `${m.kode} · ` : ''}${name}${
          diampu ? ' (Diampu)' : ''
        }`,
        bidang: normalizeNilaiBidang(m.kategori),
        diampu,
      });
    }
    for (const n of scopedNilai) {
      if (selectedKelasObj && !santriIdsInKelas.has(n.santriId) && n.kelasId !== selectedKelasObj.id) {
        continue;
      }
      const name = (n.mataPelajaran ?? '').trim();
      const key = name.toLowerCase();
      if (!key || map.has(key)) continue;
      map.set(key, {
        value: name,
        label: name,
        bidang: normalizeNilaiBidang(n.kategori),
        diampu: false,
      });
    }
    return Array.from(map.values());
  }, [activeKitabList, diampuKitabSet, scopedNilai, nilKelasId, kelas, santriInNilKelas]);

  useEffect(() => {
    if (kelas.length > 0 && (!nilKelasId || !kelas.some((k) => k.id === nilKelasId))) {
      setNilKelasId(kelas[0].id);
    }
  }, [kelas, nilKelasId]);

  useEffect(() => {
    if (nilMapel === '__custom__') return;
    if (nilMapelOptions.length > 0 && (!nilMapel || !nilMapelOptions.some((o) => o.value === nilMapel))) {
      setNilMapel(nilMapelOptions[0].value);
      setNilKategori(nilMapelOptions[0].bidang);
    } else if (nilMapelOptions.length === 0 && nilMapel) {
      setNilMapel('');
    }
  }, [nilMapelOptions, nilMapel]);

  const resolvedNilMapel =
    nilMapel === '__custom__' ? (nilCustomMapel ?? '').trim() : (nilMapel ?? '').trim();

  const activeNilContextKey = `${nilKelasId}||${resolvedNilMapel.toLowerCase()}`;
  const prevNilContextKeyRef = useRef<string>('');

  useEffect(() => {
    const contextChanged = prevNilContextKeyRef.current !== activeNilContextKey;
    if (!contextChanged && nilBatchDirty) {
      return;
    }
    prevNilContextKeyRef.current = activeNilContextKey;

    const mapelKey = resolvedNilMapel.toLowerCase();
    const next: Record<string, { nilai: string; catatan: string }> = {};
    for (const s of santriInNilKelas) {
      const existing = mapelKey
        ? scopedNilai.find(
            (n) =>
              n.santriId === s.id &&
              (n.mataPelajaran ?? '').trim().toLowerCase() === mapelKey
          )
        : undefined;
      const numericExisting =
        existing &&
        existing.nilaiAkhir !== undefined &&
        existing.nilaiAkhir !== null &&
        !Number.isNaN(Number(existing.nilaiAkhir))
          ? String(existing.nilaiAkhir)
          : '';
      next[s.id] = {
        nilai: numericExisting,
        catatan:
          existing &&
          typeof existing.catatan === 'string' &&
          existing.catatan !== 'Penilaian semester berjalan.'
            ? existing.catatan
            : '',
      };
    }
    setNilBatchEntries(next);
    if (contextChanged) {
      setNilBatchDirty(false);
      setNilError(null);
    }
  }, [activeNilContextKey, resolvedNilMapel, santriInNilKelas, scopedNilai, nilBatchDirty]);

  const scopedHafalan = useMemo(() => {
    if (userKomplek === 'Semua') return hafalan;
    return hafalan.filter((h) => scopedSantriIds.has(h.santriId));
  }, [hafalan, scopedSantriIds, userKomplek]);

  const scopedPemantauanPulang = useMemo<PemantauanPulangSummary | null>(() => {
    if (!pemantauanPulang) return null;
    if (userKomplek === 'Semua') return pemantauanPulang;
    const daftar = pemantauanPulang.daftar.filter((r) => scopedSantriIds.has(r.santriId));
    const sedangPulang = daftar.filter(
      (r) =>
        r.statusKepulangan === 'sedang_pulang' ||
        r.statusKepulangan === 'belum_kembali_terlambat'
    ).length;
    const izinKeluar = daftar.filter((r) => r.statusKepulangan === 'izin_keluar_biasa').length;
    const belumKembaliSesuaiJadwal = daftar.filter(
      (r) => r.statusKepulangan === 'belum_kembali_terlambat'
    ).length;
    const totalSantri = scopedSantri.filter((s) => s.status === 'aktif').length;
    const diPesantren = Math.max(0, totalSantri - sedangPulang - izinKeluar);
    return {
      totalSantri,
      diPesantren,
      sedangPulang,
      izinKeluar,
      belumKembaliSesuaiJadwal,
      daftar,
    };
  }, [pemantauanPulang, userKomplek, scopedSantriIds, scopedSantri]);

  const scopedPerizinan = useMemo(() => {
    if (userKomplek === 'Semua') return perizinan;
    return perizinan.filter((p) => scopedSantriIds.has(p.santriId));
  }, [perizinan, scopedSantriIds, userKomplek]);

  const scopedKedisiplinan = useMemo(() => {
    if (userKomplek === 'Semua') return kedisiplinan;
    return kedisiplinan.filter((d) => scopedSantriIds.has(d.santriId));
  }, [kedisiplinan, scopedSantriIds, userKomplek]);

  const pendingHafalanCount = scopedHafalan.filter(
    (h) => h.statusVerifikasi === 'menunggu'
  ).length;

  const {
    notifications: visiblePengumuman,
    unreadCount,
    isRead,
    markAsRead,
    markAllAsRead,
  } = useNotificationInbox(user, pengumuman);

  const navItems: NavItem[] = [
    { id: 'kelas', label: 'Beranda Asatidz', shortLabel: 'Beranda', icon: Home },
    { id: 'absensi', label: 'Absensi Santri', shortLabel: 'Absensi', icon: CalendarCheck },
    { id: 'nilai', label: 'Input Nilai Santri', shortLabel: 'Nilai', icon: ClipboardEdit },
    {
      id: 'hafalan',
      label: 'Kelola Hafalan',
      shortLabel: 'Hafalan',
      icon: BookOpenCheck,
      badgeCount: pendingHafalanCount,
    },
    { id: 'rekap_santri', label: 'Rekap Per Santri', shortLabel: 'Rekap', icon: ClipboardList },
    { id: 'laporan', label: 'Laporan Pembelajaran', shortLabel: 'Laporan', icon: FileText },
    {
      id: 'pemantauan_pulang',
      label: 'Pemantauan Pulang',
      shortLabel: 'Pulang',
      icon: Home,
      badgeCount: scopedPemantauanPulang?.belumKembaliSesuaiJadwal ?? 0,
    },
    {
      id: 'mode_liburan',
      label: 'Kegiatan Liburan Santri',
      shortLabel: 'Liburan',
      icon: CalendarRange,
      badgeCount:
        liburanData?.config.statusEfektif === 'aktif'
          ? liburanData.ringkasan.santriBelumMengisi
          : 0,
    },
  ];

  const handleBatchStatusChange = (santriId: string, status: AbsensiRecord['status']) => {
    setAbsBatchEntries((prev) => ({
      ...prev,
      [santriId]: {
        status,
        keterangan: status === 'hadir' ? '' : prev[santriId]?.keterangan ?? '',
      },
    }));
  };

  const handleBatchKeteranganChange = (santriId: string, keterangan: string) => {
    setAbsBatchEntries((prev) => ({
      ...prev,
      [santriId]: {
        status: prev[santriId]?.status ?? 'hadir',
        keterangan,
      },
    }));
  };

  const handleSaveBatchAbsensi = async (e: React.FormEvent) => {
    e.preventDefault();
    setAbsError(null);
    setNotice(null);

    if (!absKelasId) {
      setAbsError('Pilih Kelas / Halaqah terlebih dahulu.');
      return;
    }
    const selectedKitab = activeKitabList.find((m) => m.id === absKitabId);
    if (!selectedKitab) {
      setAbsError('Pilih Kitab / Pelajaran terlebih dahulu.');
      return;
    }
    if (santriInSelectedKelas.length === 0) {
      setAbsError('Tidak ada santri terdaftar pada kelas yang dipilih.');
      return;
    }

    setSaving(true);
    try {
      const entries = santriInSelectedKelas.map((s) => {
        const entry = absBatchEntries[s.id] ?? { status: 'hadir' as const, keterangan: '' };
        return {
          santriId: s.id,
          status: entry.status,
          keterangan: entry.status === 'hadir' ? '' : entry.keterangan.trim(),
        };
      });

      const res = await apiRequest<{ data: AbsensiRecord[]; waktuCatat: string }>(
        '/api/absensi/batch',
        {
          method: 'POST',
          body: {
            tanggal: absTanggal,
            kelasId: absKelasId,
            kitabId: selectedKitab.id,
            namaKitab: selectedKitab.namaPelajaran,
            entries,
          },
        }
      );

      const kelasNama = kelas.find((k) => k.id === absKelasId)?.namaKelas ?? 'Kelas';
      await loadData();
      setNotice(
        `Absensi ${kelasNama} (${selectedKitab.namaPelajaran}) tanggal ${formatDateId(
          absTanggal
        )} berhasil disimpan oleh ${user.nama} pukul ${res.waktuCatat}.`
      );
    } catch (err) {
      setAbsError(err instanceof Error ? err.message : 'Gagal menyimpan absensi kelas.');
    } finally {
      setSaving(false);
    }
  };

  const handleBatchNilaiValueChange = (santriId: string, rawInput: string) => {
    const digitsOnly = rawInput.replace(/[^0-9]/g, '');
    let formatted = '';
    if (digitsOnly !== '') {
      const num = Math.min(100, Math.max(0, Number(digitsOnly)));
      formatted = String(num);
    }
    setNilBatchDirty(true);
    setNilError(null);
    setNilBatchEntries((prev) => ({
      ...prev,
      [santriId]: {
        nilai: formatted,
        catatan: prev[santriId]?.catatan ?? '',
      },
    }));
  };

  const handleBatchNilaiCatatanChange = (santriId: string, catatan: string) => {
    setNilBatchDirty(true);
    setNilBatchEntries((prev) => ({
      ...prev,
      [santriId]: {
        nilai: prev[santriId]?.nilai ?? '',
        catatan,
      },
    }));
  };

  const handleSaveBatchNilai = async (e: React.FormEvent) => {
    e.preventDefault();
    setNilError(null);
    setNotice(null);

    if (!nilKelasId) {
      setNilError('Pilih Kelas / Halaqah terlebih dahulu.');
      return;
    }
    if (!resolvedNilMapel) {
      setNilError('Pilih atau tuliskan nama Mata Pelajaran / Kitab terlebih dahulu.');
      return;
    }
    if (santriInNilKelas.length === 0) {
      setNilError('Tidak ada santri terdaftar pada kelas yang dipilih.');
      return;
    }

    const entries: Array<{ santriId: string; nilai: number; catatan: string }> = [];
    for (const s of santriInNilKelas) {
      const row = nilBatchEntries[s.id];
      const rawStr = row?.nilai?.trim() ?? '';
      if (rawStr === '') continue;
      const numeric = Number(rawStr);
      if (Number.isNaN(numeric) || numeric < 0 || numeric > 100) {
        setNilError(`Nilai untuk ${s.nama} harus berupa angka 0–100.`);
        return;
      }
      entries.push({
        santriId: s.id,
        nilai: Math.round(numeric),
        catatan: (row?.catatan ?? '').trim(),
      });
    }

    if (entries.length === 0) {
      setNilError('Isi minimal 1 nilai santri (0–100) sebelum menyimpan.');
      return;
    }

    setSaving(true);
    try {
      await apiRequest<{ data: NilaiRecord[] }>('/api/nilai/batch', {
        method: 'POST',
        body: {
          kelasId: nilKelasId,
          mataPelajaran: resolvedNilMapel,
          kategori: nilKategori,
          entries,
        },
      });
      setNilBatchDirty(false);
      await loadData();
      const kelasNama = kelas.find((k) => k.id === nilKelasId)?.namaKelas ?? 'Kelas';
      setNotice(
        `Nilai ${entries.length} santri kelas ${kelasNama} (${resolvedNilMapel} · ${nilKategori}) berhasil disimpan ke sistem.`
      );
    } catch (err) {
      setNilError(err instanceof Error ? err.message : 'Gagal menyimpan nilai kelas.');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyHafalan = async (
    id: string,
    predikat: HafalanRecord['predikat']
  ) => {
    setNotice(null);
    await apiRequest(`/api/hafalan/${id}`, {
      method: 'PATCH',
      body: {
        predikat,
        catatan: `Diuji dan disahkan dengan predikat ${predikat} oleh ${user.nama}.`,
      },
    });
    await loadData();
    setNotice(`Setoran hafalan berhasil diverifikasi dengan predikat ${predikat}.`);
  };

  const handleCreateHafalan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await apiRequest('/api/hafalan', {
        method: 'POST',
        body: {
          santriId: hflSantriId || scopedSantri[0]?.id,
          juz: Math.max(1, Math.min(30, Number(hflJuz) || 1)),
          surah: hflSurah,
          ayatMulai: Math.max(1, Number(hflMulai) || 1),
          ayatSelesai: Math.max(1, Number(hflSelesai) || 1),
          jenisSetoran: hflJenis,
          predikat: hflPredikat,
          catatan: hflCatatan,
        },
      });
      setHflModal(false);
      setHflSurah('');
      setHflCatatan('');
      await loadData();
      setNotice('Setoran hafalan santri berhasil dicatat dan terverifikasi.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateLaporan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await apiRequest('/api/laporan-pembelajaran', {
        method: 'POST',
        body: {
          kelasId: lprKelasId,
          materi: lprMateri,
          jumlahHadir: Math.max(0, lprHadir.trim() === '' ? 0 : Number(lprHadir)),
          totalSantri: Math.max(1, Number(lprTotal) || 1),
          kendala: lprKendala,
          rekomendasi: lprRekomendasi,
        },
      });
      setLprModal(false);
      setLprMateri('');
      setLprKendala('');
      setLprRekomendasi('');
      await loadData();
      setNotice('Laporan pembelajaran berhasil disimpan dan diteruskan ke Dewan Pengasuh.');
    } finally {
      setSaving(false);
    }
  };

  const asatidzActivityStats = useMemo<StaffActivityStat[]>(() => {
    const ym = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date());
    const absensiBulanIni = scopedAbsensi.filter((a) => a.tanggal.startsWith(ym));
    const sesiUnik = new Set(
      absensiBulanIni.map((a) => `${a.tanggal}|${a.namaKelas}|${a.namaKitab || a.sesi}`)
    ).size;
    const hafalanBulanIni = scopedHafalan.filter((h) => h.tanggal.startsWith(ym)).length;
    const laporanBulanIni = laporan.filter((l) => l.tanggal.startsWith(ym)).length;
    return [
      {
        label: 'Sesi Absensi Kelas',
        value: sesiUnik,
        detail: `${absensiBulanIni.length} catatan kehadiran`,
      },
      {
        label: 'Setoran Hafalan',
        value: hafalanBulanIni,
        detail: `${pendingHafalanCount} menunggu verifikasi`,
      },
      {
        label: 'Laporan KBM',
        value: laporanBulanIni,
        detail: `${laporan.length} total laporan`,
      },
      {
        label: 'Kitab Diampu',
        value: `${diampuKitabSet.size} Kitab`,
        detail: `${kelas.length} kelas aktif`,
      },
    ];
  }, [
    scopedAbsensi,
    scopedHafalan,
    pendingHafalanCount,
    laporan,
    diampuKitabSet.size,
    kelas.length,
  ]);

  return (
    <PortalShell
      user={user}
      avatarUrl={user.fotoUrl}
      navItems={navItems}
      activeSection={section}
      onSelectSection={(id) => {
        setNotice(null);
        setSection(id);
      }}
      onLogout={onLogout}
      accessWarning={accessWarning}
      onDismissWarning={onDismissWarning}
    >
      {notice && (
        <div className="mb-6 p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
          {notice}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <div className="space-y-5">
          {section !== 'kelas' && (
            <BackToBerandaButton
              onClick={() => {
                setNotice(null);
                setSection('kelas');
              }}
            />
          )}

          {/* 1. BERANDA ASATIDZ */}
          {section === 'kelas' && (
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
                        {user.fotoUrl && !avatarImgFailed ? (
                          <img
                            src={user.fotoUrl}
                            alt={`Foto ${user.nama}`}
                            referrerPolicy="no-referrer"
                            onError={() => setAvatarImgFailed(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span>
                            {(user.nama || 'AS')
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
                          Assalamu&apos;alaikum,{' '}
                          {(user.jabatan || '').toLowerCase().includes('administrator')
                            ? 'Asatidz / Ustadz'
                            : user.jabatan || 'Asatidz / Ustadz'}
                        </div>
                        <h1 className="font-display text-lg sm:text-xl font-bold text-white leading-snug mt-0.5 truncate">
                          {user.nama}
                        </h1>
                        <p className="text-xs text-[#D6ECE2] mt-0.5 leading-snug">
                          {user.unit} · ID{' '}
                          <span className="font-mono font-semibold text-white">{user.kodeIdentitas}</span>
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
                        Total Santri Binaan
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums mt-0.5">
                        {scopedSantri.filter((s) => s.status === 'aktif').length} Santri ·{' '}
                        {kelas.length} Kelas
                      </div>
                    </div>
                    <div className="sm:border-l sm:border-slate-200 sm:pl-6">
                      <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300">
                        Antrean Uji Hafalan
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#9A721A] dark:text-[#E8C55A] tabular-nums mt-0.5">
                        {pendingHafalanCount} Menunggu Uji
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSection('rekap_santri')}
                      className="flex-1 sm:flex-initial min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border border-[#0B3D2E] dark:border-[#D4AF37]/70 text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#EDF5F0] dark:hover:bg-[#132B23] text-xs sm:text-sm font-bold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ClipboardList className="w-4 h-4 shrink-0" />
                      <span>Rekap Santri</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSection('absensi')}
                      className="flex-1 sm:flex-initial min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                    >
                      <CalendarCheck className="w-4 h-4 text-[#D4AF37] shrink-0" />
                      <span>Input Absensi</span>
                    </button>
                  </div>
                </div>
              </div>

              <JadwalHariIniTickerCard
                jadwalList={jadwalPelajaran}
                kelasList={kelas}
                jenjangList={jenjangList}
                liburanData={liburanData}
                pengumumanList={pengumuman}
                perizinanList={perizinan}
                tickerConfig={tickerConfig}
                portalRole="asatidz"
                onManageTicker={
                  canUserManageTicker(user)
                    ? () => setTickerManagerOpen(true)
                    : undefined
                }
              />

              {/* Grid Ikon Aplikasi Pastel (Semua Perangkat: HP, Tablet, Desktop) */}
              <div
                className="light-quick-panel grid grid-cols-3 sm:grid-cols-6 gap-2.5 sm:gap-3"
                aria-label="Pintasan Cepat Asatidz"
              >
                {[
                  {
                    label: 'Kelas',
                    icon: BookOpen,
                    tint: 'bg-emerald-50 dark:bg-emerald-950/50 text-[#0B3D2E] dark:text-emerald-200 ring-1 ring-emerald-200/70',
                    target: 'daftar_kelas',
                  },
                  {
                    label: 'Absensi',
                    icon: CalendarCheck,
                    tint: 'bg-indigo-50 dark:bg-teal-950/50 text-indigo-700 dark:text-teal-300 ring-1 ring-indigo-200/70',
                    target: 'absensi',
                  },
                  {
                    label: 'Nilai',
                    icon: ClipboardEdit,
                    tint: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 ring-1 ring-sky-200/70',
                    target: 'nilai',
                  },
                  {
                    label: 'Hafalan',
                    icon: BookOpenCheck,
                    tint: 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 ring-1 ring-purple-200/70',
                    target: 'hafalan',
                  },
                  {
                    label: 'Pulang',
                    icon: Home,
                    tint: 'bg-rose-50 dark:bg-orange-950/60 text-rose-700 dark:text-orange-300 ring-1 ring-rose-200/70 dark:ring-orange-800/50',
                    target: 'pemantauan_pulang',
                  },
                  {
                    label: 'Liburan',
                    icon: CalendarRange,
                    tint: 'bg-amber-50 dark:bg-amber-950/40 text-[#9A721A] dark:text-[#E8C55A] ring-1 ring-amber-200/70',
                    target: 'mode_liburan',
                  },
                ].map((shortcut) => {
                  const Icon = shortcut.icon;
                  return (
                    <button
                      key={shortcut.label}
                      type="button"
                      onClick={() => setSection(shortcut.target)}
                      className="light-quick-item min-h-[76px] sm:min-h-[80px] rounded-2xl bg-white dark:bg-[#0D201A] border border-slate-200/80 dark:border-[#1E3B31] py-3 px-3 flex flex-col items-center justify-center gap-1.5 text-center shadow-xs hover:border-[#0B3D2E]/35 hover:shadow-sm transition-[transform,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer"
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
                <SantriCountDrilldownCard user={user} santriList={santri} />
                <MetricTile
                  label="Kelas & Halaqah"
                  value={kelas.length}
                  detail="Tahfidz & Diniyah"
                  accent="blue"
                  icon={BookOpen}
                  onClick={() => setSection('daftar_kelas')}
                />
                <MetricTile
                  label="Antrean Hafalan"
                  value={pendingHafalanCount}
                  detail="Menunggu uji"
                  accent={pendingHafalanCount > 0 ? 'amber' : 'purple'}
                  icon={BookOpenCheck}
                  onClick={() => setSection('hafalan')}
                />
                <MetricTile
                  label="Laporan Mengajar"
                  value={laporan.length}
                  detail="Jurnal kelas"
                  accent="teal"
                  icon={FileText}
                  onClick={() => setSection('laporan')}
                />
              </div>

              {(liburanData?.config.statusEfektif === 'aktif' ||
                (scopedPemantauanPulang?.belumKembaliSesuaiJadwal ?? 0) > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-gradient-to-r from-amber-50/90 dark:from-amber-950/40 to-emerald-50/60 dark:to-emerald-950/40 px-4 py-3">
                  <div className="text-xs font-medium text-[#14241E] dark:text-slate-100">
                    {scopedPemantauanPulang && scopedPemantauanPulang.belumKembaliSesuaiJadwal > 0
                      ? `${scopedPemantauanPulang.belumKembaliSesuaiJadwal} santri binaan terlambat kembali dari izin.`
                      : `${liburanData?.config.namaPeriode ?? 'Mode Liburan'} aktif · ${liburanData?.ringkasan.persentasePelaksanaan ?? 0}% pelaksanaan kegiatan di rumah.`}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSection(
                        scopedPemantauanPulang &&
                          scopedPemantauanPulang.belumKembaliSesuaiJadwal > 0
                          ? 'pemantauan_pulang'
                          : 'mode_liburan'
                      )
                    }
                    className="text-xs font-bold text-[#0B3D2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer whitespace-nowrap"
                  >
                    Lihat Detail →
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 1B. DAFTAR KELAS, HALAQAH & JADWAL PELAJARAN */}
          {section === 'daftar_kelas' && (
            <div className="space-y-6">
              <PageHeader
                title="Daftar Kelas, Halaqah & Jadwal Pelajaran"
                subtitle="Kelompok binaan tahfidz, kajian kitab, serta jadwal mingguan resmi pesantren."
              />

              {scopedPemantauanPulang && (
                <DataPanel
                  title="Pemantauan Keberadaan Santri & Kegiatan Liburan"
                  subtitle={
                    liburanData?.config.statusEfektif === 'aktif'
                      ? `${liburanData.config.namaPeriode} aktif · ${liburanData.ringkasan.persentasePelaksanaan}% rata-rata pelaksanaan kegiatan santri di rumah.`
                      : 'Ringkasan langsung santri di pondok, sedang pulang, izin keluar, dan keterlambatan kembali.'
                  }
                  action={
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSection('pemantauan_pulang')}
                        className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer whitespace-nowrap"
                      >
                        Detail Santri Pulang →
                      </button>
                      <button
                        type="button"
                        onClick={() => setSection('mode_liburan')}
                        className="text-xs font-semibold text-[#9A721A] dark:text-[#E8C55A] hover:text-[#0C3B2E] dark:hover:text-[#E8C55A] cursor-pointer whitespace-nowrap"
                      >
                        Laporan Liburan →
                      </button>
                    </div>
                  }
                >
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {[
                      { label: 'Total Santri', value: scopedPemantauanPulang.totalSantri, tone: 'text-[#0C3B2E] dark:text-emerald-200' },
                      { label: 'Di Pesantren', value: scopedPemantauanPulang.diPesantren, tone: 'text-[#157347] dark:text-emerald-300' },
                      { label: 'Sedang Pulang', value: scopedPemantauanPulang.sedangPulang, tone: 'text-[#0C3B2E] dark:text-emerald-200' },
                      { label: 'Izin Keluar', value: scopedPemantauanPulang.izinKeluar, tone: 'text-[#9A721A] dark:text-[#E8C55A]' },
                      {
                        label: 'Belum Kembali',
                        value: scopedPemantauanPulang.belumKembaliSesuaiJadwal,
                        tone:
                          scopedPemantauanPulang.belumKembaliSesuaiJadwal > 0
                            ? 'text-[#B91C1C] dark:text-rose-300'
                            : 'text-[#157347] dark:text-emerald-300',
                      },
                    ].map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => setSection('pemantauan_pulang')}
                        className="p-3 rounded-xl bg-[#F9FBFA] dark:bg-[#0A1914] hover:bg-[#EDF5F0] dark:hover:bg-[#132B23] border border-[#E5ECE8] dark:border-[#1E3B31] hover:border-[#0B3D2E]/35 text-left transition-colors cursor-pointer"
                      >
                        <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300">{item.label}</div>
                        <div className={`font-display text-xl font-bold tabular-nums mt-1 ${item.tone}`}>
                          {item.value}
                        </div>
                      </button>
                    ))}
                  </div>
                </DataPanel>
              )}

              <div
                className={
                  contentWidth < 640
                    ? 'grid grid-cols-1 gap-4 min-w-0'
                    : 'grid grid-cols-2 gap-4 min-w-0'
                }
              >
                {kelas.map((k) => {
                  const anggota = scopedSantri.filter((s) => s.kelasId === k.id);
                  const subtitleParts = [
                    k.program || 'Kelas / Halaqah',
                    k.kapasitas ? `Kapasitas ${k.kapasitas} santri` : null,
                  ].filter(Boolean);
                  return (
                    <DataPanel key={k.id}>
                      <div className="text-[11px] font-medium text-[#9A721A] dark:text-[#E8C55A]">
                        {subtitleParts.join(' · ')}
                      </div>
                      <h3 className="font-display text-base font-bold text-[#0C3B2E] dark:text-emerald-200 mt-1">
                        {k.namaKelas}
                      </h3>
                      {(k.ustadzNama || k.jadwal || k.ruang) && (
                        <div className="mt-2 space-y-1 text-xs text-[#4C635A] dark:text-slate-300">
                          {k.ustadzNama && <div>Pengampu: {k.ustadzNama}</div>}
                          {k.jadwal && <div>Jadwal: {k.jadwal}</div>}
                          {k.ruang && <div>Lokasi: {k.ruang}</div>}
                        </div>
                      )}
                      <div className="mt-4 pt-3 border-t border-[#EDF3F0] dark:border-[#19332A] flex items-center justify-between text-xs">
                        <span className="text-[#597067] dark:text-slate-300 font-mono tabular-nums">
                          {anggota.length} santri terdaftar
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setAbsKelasId(k.id);
                            setSection('absensi');
                          }}
                          className="font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer"
                        >
                          Isi Absensi →
                        </button>
                      </div>
                    </DataPanel>
                  );
                })}
              </div>

              <DataPanel
                title="Jadwal Pelajaran Mingguan Pesantren"
                subtitle="Tersinkron ke Portal Santri untuk mata pelajaran Diniyah, Kitab Kuning, Tahfidz, dan Umum."
                noPadding
              >
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4 whitespace-nowrap">Hari &amp; Jam</th>
                        <th className="py-3 px-4 whitespace-nowrap">Mata Pelajaran / Kitab</th>
                        <th className="py-3 px-4 whitespace-nowrap">Bidang</th>
                        <th className="py-3 px-4 whitespace-nowrap">Pengampu</th>
                        <th className="py-3 px-4 whitespace-nowrap">Ruang</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                      {jadwalPelajaran.map((jp) => (
                        <tr key={jp.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{jp.hari}</div>
                            <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                              {jp.waktu}
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-semibold text-[#14241E] dark:text-slate-100">{jp.mataPelajaran}</div>
                            <div className="text-[11px] text-[#597067] dark:text-slate-300">{jp.kitab}</div>
                          </td>
                          <td className="py-3 px-4 text-[#597067] dark:text-slate-300 whitespace-nowrap">{jp.kategori}</td>
                          <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{jp.ustadzNama}</td>
                          <td className="py-3 px-4 text-[#597067] dark:text-slate-300 whitespace-nowrap">{jp.ruang}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>
            </div>
          )}

          {/* 2. ABSENSI SANTRI (INPUT MASSAL PER KELAS) */}
          {section === 'absensi' && (
            <div className="space-y-6">
              <PageHeader
                title="Absensi Santri Per Kelas"
                subtitle="Pilih tanggal, kelas/halaqah, dan kitab/pelajaran untuk mencatat kehadiran seluruh santri sekaligus."
              />

              <DataPanel
                title="Daftar Hadir Kelas (Input Massal)"
                subtitle={`Pencatat: ${user.nama} · Seluruh santri otomatis ditandai Hadir; ubah status bila Izin, Sakit, atau Alpa.`}
              >
                <form onSubmit={handleSaveBatchAbsensi} className="space-y-4">
                  <div
                    className={
                      contentWidth < 600
                        ? 'grid grid-cols-1 gap-3 min-w-0'
                        : 'grid grid-cols-3 gap-3 min-w-0'
                    }
                  >
                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                        Tanggal
                      </label>
                      <input
                        type="date"
                        value={absTanggal}
                        onChange={(e) => setAbsTanggal(e.target.value)}
                        required
                        className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                        Pilih Kelas / Halaqah
                      </label>
                      <select
                        value={absKelasId}
                        onChange={(e) => setAbsKelasId(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                      >
                        <option value="">-- Pilih Kelas / Halaqah --</option>
                        {kelas.map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.namaKelas}
                            {k.program ? ` (${k.program})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                        Pilih Kitab / Pelajaran
                      </label>
                      <select
                        value={absKitabId}
                        onChange={(e) => setAbsKitabId(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                      >
                        {activeKitabList.length === 0 ? (
                          <option value="">Belum ada data kitab / mapel</option>
                        ) : (
                          activeKitabList.map((m) => (
                            <option key={m.id} value={m.id}>
                              {diampuKitabSet.has(m.id) ? '★ ' : ''}
                              {m.kode ? `${m.kode} · ` : ''}
                              {m.namaPelajaran}
                              {diampuKitabSet.has(m.id) ? ' (Diampu)' : ''}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                  </div>

                  {absError && (
                    <div className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-200">
                      {absError}
                    </div>
                  )}

                  {!absKelasId ? (
                    <EmptyState
                      title="Pilih Kelas Terlebih Dahulu"
                      description="Daftar nama santri akan langsung muncul setelah Anda memilih Kelas / Halaqah di atas."
                    />
                  ) : santriInSelectedKelas.length === 0 ? (
                    <EmptyState
                      title="Belum Ada Santri di Kelas Ini"
                      description="Belum ada santri yang terdaftar pada kelas / halaqah yang dipilih."
                    />
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F4F8F6] dark:bg-[#0A1914] border border-[#E3ECE8] dark:border-[#1E3B31]">
                        <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                          {santriInSelectedKelas.length} Santri dalam Daftar Hadir
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                          <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-200">
                            Hadir:{' '}
                            {
                              santriInSelectedKelas.filter(
                                (s) => (absBatchEntries[s.id]?.status ?? 'hadir') === 'hadir'
                              ).length
                            }
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-200">
                            Izin:{' '}
                            {
                              santriInSelectedKelas.filter(
                                (s) => absBatchEntries[s.id]?.status === 'izin'
                              ).length
                            }
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-200">
                            Sakit:{' '}
                            {
                              santriInSelectedKelas.filter(
                                (s) => absBatchEntries[s.id]?.status === 'sakit'
                              ).length
                            }
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-200">
                            Alpa:{' '}
                            {
                              santriInSelectedKelas.filter(
                                (s) => absBatchEntries[s.id]?.status === 'alpa'
                              ).length
                            }
                          </span>
                        </div>
                      </div>

                      <div className="rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] divide-y divide-[#E3EDE7] dark:divide-[#19332A] bg-[#FAFDFB] dark:bg-[#0D201A]">
                        {santriInSelectedKelas.map((s, idx) => {
                          const entry = absBatchEntries[s.id] ?? {
                            status: 'hadir' as const,
                            keterangan: '',
                          };
                          const needsKeterangan = entry.status !== 'hadir';
                          const statusOptions: Array<{
                            value: AbsensiRecord['status'];
                            label: string;
                            activeClass: string;
                          }> = [
                            {
                              value: 'hadir',
                              label: 'Hadir',
                              activeClass:
                                'bg-[#0B3D2E] dark:bg-emerald-700 text-white border-[#0B3D2E] dark:border-emerald-600 shadow-xs',
                            },
                            {
                              value: 'izin',
                              label: 'Izin',
                              activeClass:
                                'bg-amber-500 text-white border-amber-500 shadow-xs',
                            },
                            {
                              value: 'sakit',
                              label: 'Sakit',
                              activeClass:
                                'bg-sky-600 text-white border-sky-600 shadow-xs',
                            },
                            {
                              value: 'alpa',
                              label: 'Alpa',
                              activeClass:
                                'bg-rose-600 text-white border-rose-600 shadow-xs',
                            },
                          ];

                          return (
                            <div key={s.id} className="p-3.5 sm:px-4 space-y-2.5">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <span className="w-6 h-6 rounded-md bg-[#EDF3F0] dark:bg-[#142F25] text-[#0C3B2E] dark:text-emerald-200 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                                    {idx + 1}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="text-sm font-semibold text-[#0C3B2E] dark:text-emerald-200 truncate">
                                      {s.nama}
                                    </div>
                                    <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400">
                                      NIS {s.nis} · {s.asrama} Kmr {s.kamar}
                                    </div>
                                  </div>
                                </div>

                                <div
                                  className="grid grid-cols-4 sm:inline-flex gap-1.5 shrink-0"
                                  role="radiogroup"
                                  aria-label={`Status kehadiran ${s.nama}`}
                                >
                                  {statusOptions.map((opt) => {
                                    const active = entry.status === opt.value;
                                    return (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        onClick={() => handleBatchStatusChange(s.id, opt.value)}
                                        className={`px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
                                          active
                                            ? opt.activeClass
                                            : 'border-[#D4E0DA] dark:border-[#214237] bg-[#F8FBF9] dark:bg-[#0A1914] text-[#4C635A] dark:text-slate-300 hover:bg-[#EDF5F0] dark:hover:bg-[#132B23]'
                                        }`}
                                      >
                                        {opt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {needsKeterangan && (
                                <div className="pl-0 sm:pl-8.5">
                                  <input
                                    type="text"
                                    value={entry.keterangan}
                                    onChange={(e) =>
                                      handleBatchKeteranganChange(s.id, e.target.value)
                                    }
                                    placeholder={`Keterangan singkat (${entry.status}) untuk ${s.nama}...`}
                                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-amber-300/80 dark:border-amber-700/70 bg-amber-50/40 dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100"
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                        <div className="inline-flex items-center gap-1.5 text-[11px] text-[#597067] dark:text-slate-300">
                          <Clock className="w-3.5 h-3.5 text-[#9A721A] dark:text-[#E8C55A]" />
                          <span>
                            Waktu simpan tercatat otomatis · Pengabsen: <strong>{user.nama}</strong>
                          </span>
                        </div>
                        <button
                          type="submit"
                          disabled={saving}
                          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-60 shadow-xs"
                        >
                          <Check className="w-4 h-4 text-[#E3BA54]" />
                          <span>{saving ? 'Menyimpan Absensi...' : 'Simpan Absensi Kelas'}</span>
                        </button>
                      </div>
                    </>
                  )}
                </form>
              </DataPanel>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <MetricTile
                  label="Total Presensi"
                  value={scopedAbsensi.length}
                  detail="Tampilkan semua status"
                  accent="emerald"
                  icon={CalendarCheck}
                  sizeVariant="stat4"
                  onClick={() => {
                    setAbsFilter('semua');
                    absListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Hadir"
                  value={scopedAbsensi.filter((a) => a.status === 'hadir').length}
                  detail="Filter santri hadir"
                  accent="teal"
                  sizeVariant="stat4"
                  onClick={() => {
                    setAbsFilter('hadir');
                    absListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Izin & Sakit"
                  value={
                    scopedAbsensi.filter((a) => a.status === 'izin' || a.status === 'sakit').length
                  }
                  detail="Filter izin / sakit"
                  accent="amber"
                  sizeVariant="stat4"
                  onClick={() => {
                    setAbsFilter('izin_sakit');
                    absListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Alpa / Tanpa Ket."
                  value={scopedAbsensi.filter((a) => a.status === 'alpa').length}
                  detail="Filter santri alpa"
                  accent={scopedAbsensi.some((a) => a.status === 'alpa') ? 'danger' : 'blue'}
                  sizeVariant="stat4"
                  onClick={() => {
                    setAbsFilter('alpa');
                    absListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
              </div>

              <div ref={absListRef} className="scroll-mt-4">
                <DataPanel
                  title="Rekap Presensi Terbaru"
                  action={
                    <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                      {(
                        [
                          { id: 'semua', label: 'Semua' },
                          { id: 'hadir', label: 'Hadir' },
                          { id: 'izin_sakit', label: 'Izin/Sakit' },
                          { id: 'alpa', label: 'Alpa' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setAbsFilter(f.id)}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                            absFilter === f.id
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
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4 whitespace-nowrap">Tanggal &amp; Waktu</th>
                        <th className="py-3 px-4 whitespace-nowrap">Santri</th>
                        <th className="py-3 px-4 whitespace-nowrap">Kelas &amp; Kitab / Sesi</th>
                        <th className="py-3 px-4 whitespace-nowrap">Status</th>
                        <th className="py-3 px-4 whitespace-nowrap">Keterangan &amp; Pencatat</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                      {scopedAbsensi
                        .filter((a) => {
                          if (absFilter === 'hadir') return a.status === 'hadir';
                          if (absFilter === 'izin_sakit')
                            return a.status === 'izin' || a.status === 'sakit';
                          if (absFilter === 'alpa') return a.status === 'alpa';
                          return true;
                        })
                        .map((a) => (
                        <tr key={a.id}>
                          <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                            <div>{formatDateId(a.tanggal)}</div>
                            {a.waktuCatat && (
                              <div className="text-[10px] text-[#647D73] dark:text-slate-400">
                                {a.waktuCatat}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                            {a.namaSantri}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div>{a.namaKelas}</div>
                            <div className="text-[11px] text-[#597067] dark:text-slate-300">
                              {a.namaKitab || a.sesi}
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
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
                          <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">
                            <div>{a.keterangan}</div>
                            {a.dicatatOleh && (
                              <div className="text-[10px] text-[#647D73] dark:text-slate-400">
                                Oleh: {a.dicatatOleh}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </DataPanel>
              </div>
            </div>
          )}

          {/* 3. INPUT NILAI SANTRI */}
          {section === 'nilai' && (
            <div className="space-y-6">
              <PageHeader
                title="Input Nilai Santri Per Kelas"
                subtitle="Pilih kelas, mata pelajaran/kitab, dan bidang; ketik nilai langsung dan simpan sekaligus untuk seluruh santri."
              />

              {/* FORM INPUT NILAI MASSAL PER KELAS */}
              <DataPanel
                title="Penilaian Kelas (Input & Simpan Sekaligus)"
                subtitle="Nilai yang tersimpan otomatis dimuat saat kelas dan mata pelajaran dipilih. Santri yang dikosongkan tidak ikut tersimpan."
              >
                <form onSubmit={handleSaveBatchNilai} className="space-y-4">
                  <div
                    className={
                      contentWidth < 640
                        ? 'grid grid-cols-1 gap-3 min-w-0'
                        : 'grid grid-cols-3 gap-3 min-w-0'
                    }
                  >
                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                        Pilih Kelas / Halaqah
                      </label>
                      <select
                        value={nilKelasId}
                        onChange={(e) => {
                          setNilKelasId(e.target.value);
                          setNilBatchDirty(false);
                          setNilError(null);
                        }}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                      >
                        <option value="">-- Pilih Kelas / Halaqah --</option>
                        {kelas.map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.namaKelas}
                            {k.program ? ` (${k.program})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                        Mata Pelajaran / Kitab
                      </label>
                      <select
                        value={nilMapel}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNilMapel(val);
                          setNilBatchDirty(false);
                          setNilError(null);
                          if (val !== '__custom__') {
                            const matched = nilMapelOptions.find((o) => o.value === val);
                            if (matched) {
                              setNilKategori(matched.bidang);
                            }
                          }
                        }}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                      >
                        {nilMapelOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                        <option value="__custom__">+ Tulis Mata Pelajaran Lain...</option>
                      </select>
                      {nilMapel === '__custom__' && (
                        <input
                          type="text"
                          value={nilCustomMapel}
                          onChange={(e) => {
                            setNilCustomMapel(e.target.value);
                            setNilBatchDirty(false);
                          }}
                          placeholder="Ketik nama kitab / mata pelajaran..."
                          required
                          className="mt-2 w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                        />
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                        Bidang
                      </label>
                      <select
                        value={nilKategori}
                        onChange={(e) => setNilKategori(e.target.value as NilaiBidang)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                      >
                        <option value="Diniyah">Diniyah</option>
                        <option value="Tahfidz">Tahfidz</option>
                        <option value="Umum">Umum</option>
                      </select>
                    </div>
                  </div>

                  {nilError && (
                    <div className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-200">
                      {nilError}
                    </div>
                  )}

                  {!nilKelasId ? (
                    <EmptyState
                      title="Pilih Kelas Terlebih Dahulu"
                      description="Daftar santri untuk pengisian nilai akan tampil setelah Anda memilih Kelas / Halaqah di atas."
                    />
                  ) : santriInNilKelas.length === 0 ? (
                    <EmptyState
                      title="Belum Ada Santri di Kelas Ini"
                      description="Belum ada santri yang terdaftar pada kelas / halaqah yang dipilih."
                    />
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F4F8F6] dark:bg-[#0A1914] border border-[#E3ECE8] dark:border-[#1E3B31]">
                        <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                          {santriInNilKelas.length} Santri di Kelas ·{' '}
                          <span className="font-mono tabular-nums">
                            {
                              santriInNilKelas.filter(
                                (s) => (nilBatchEntries[s.id]?.nilai ?? '').trim() !== ''
                              ).length
                            }
                          </span>{' '}
                          terisi nilai
                        </div>
                        <div className="text-[11px] text-[#597067] dark:text-slate-300">
                          Geser tabel ke kiri/kanan di HP · Nilai kosong tidak dipaksa 0
                        </div>
                      </div>

                      <div className="w-full overflow-x-auto rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A]">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F4F8F6] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                              <th className="py-3 px-3.5 min-w-[215px] whitespace-nowrap">Santri</th>
                              <th className="py-3 px-3 min-w-[110px] whitespace-nowrap">Nilai (0–100)</th>
                              <th className="py-3 px-3 min-w-[90px] whitespace-nowrap">Predikat</th>
                              <th className="py-3 px-3 min-w-[205px] whitespace-nowrap">
                                Catatan Cepat ({nilKategori})
                              </th>
                              <th className="py-3 px-3.5 min-w-[230px] whitespace-nowrap">
                                Catatan Manual
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E3EDE7] dark:divide-[#19332A]">
                            {santriInNilKelas.map((s) => {
                              const entry = nilBatchEntries[s.id] ?? { nilai: '', catatan: '' };
                              const entryNilai =
                                typeof entry.nilai === 'string'
                                  ? entry.nilai
                                  : String(entry.nilai ?? '');
                              const entryCatatan =
                                typeof entry.catatan === 'string' ? entry.catatan : '';
                              const hasScore = entryNilai.trim() !== '';
                              const numericScore = hasScore ? Number(entryNilai) : null;
                              const activeNilKkm =
                                kkmByMapelName.get(resolvedNilMapel.toLowerCase()) ?? 75;
                              const isInputBelowKkm =
                                hasScore && isScoreBelowKkm(numericScore, activeNilKkm);
                              const predikat =
                                numericScore !== null && !Number.isNaN(numericScore)
                                  ? computePredikatClient(numericScore)
                                  : null;
                              const quickChips =
                                QUICK_CATATAN_BY_BIDANG[nilKategori] ??
                                QUICK_CATATAN_BY_BIDANG.Diniyah;
                              const selectedQuickCatatan =
                                quickChips.find(
                                  (chip) =>
                                    chip.toLowerCase() === entryCatatan.trim().toLowerCase()
                                ) ?? '';
                              const avatarBroken = Boolean(nilAvatarErrors[s.id]);
                              const studentName = s.nama || 'Santri';
                              const studentNis = s.nis || '-';
                              const studentInitials =
                                studentName
                                  .trim()
                                  .split(/\s+/)
                                  .filter(Boolean)
                                  .slice(0, 2)
                                  .map((part) => part[0]?.toUpperCase() ?? '')
                                  .join('') || 'S';

                              return (
                                <tr
                                  key={s.id}
                                  className="hover:bg-[#F2F7F4]/70 dark:hover:bg-[#132B23]/70 align-middle"
                                >
                                  <td className="py-3 px-3.5 whitespace-nowrap">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="w-9 h-9 rounded-full bg-[#E5F3EC] dark:bg-[#132B23] border border-[#CBE0D5] dark:border-[#214237] text-[#0B3D2E] dark:text-[#E8C55A] overflow-hidden flex items-center justify-center font-display text-xs font-bold shrink-0">
                                        {s.fotoUrl && !avatarBroken ? (
                                          <img
                                            src={s.fotoUrl}
                                            alt={studentName}
                                            referrerPolicy="no-referrer"
                                            onError={() =>
                                              setNilAvatarErrors((prev) => ({
                                                ...prev,
                                                [s.id]: true,
                                              }))
                                            }
                                            className="w-full h-full object-cover"
                                          />
                                        ) : (
                                          <span>{studentInitials}</span>
                                        )}
                                      </div>
                                      <div className="min-w-0">
                                        <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200 leading-snug">
                                          {studentName}
                                        </div>
                                        <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400">
                                          NIS {studentNis}
                                        </div>
                                      </div>
                                    </div>
                                  </td>

                                  <td className="py-3 px-3 whitespace-nowrap">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      pattern="[0-9]*"
                                      maxLength={3}
                                      aria-label={`Nilai ${studentName}`}
                                      placeholder="—"
                                      value={entryNilai}
                                      onChange={(e) =>
                                        handleBatchNilaiValueChange(s.id, e.target.value)
                                      }
                                      className={`w-20 px-3 py-2 text-center text-sm font-mono font-bold rounded-lg border border-[#C6D8CE] dark:border-[#214237] bg-[#F2F7F4] dark:bg-[#0A1914] ${
                                        isInputBelowKkm
                                          ? 'text-red-500 dark:text-red-400'
                                          : 'text-[#0C3B2E] dark:text-white'
                                      } placeholder:text-slate-400 dark:placeholder:text-emerald-200/40 focus:outline-none focus:ring-2 focus:ring-[#0B3D2E]/30 dark:focus:ring-[#D4AF37]/40 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37]`}
                                    />
                                  </td>

                                  <td className="py-3 px-3 whitespace-nowrap">
                                    {predikat ? (
                                      <StatusIndicator
                                        label={predikat}
                                        tone={
                                          predikat === 'A' || predikat === 'B+'
                                            ? 'success'
                                            : predikat === 'B'
                                            ? 'info'
                                            : 'warning'
                                        }
                                      />
                                    ) : (
                                      <span className="font-mono text-[#647D73] dark:text-slate-400">
                                        —
                                      </span>
                                    )}
                                  </td>

                                  <td className="py-3 px-3 whitespace-nowrap">
                                    <select
                                      aria-label={`Catatan Cepat ${studentName}`}
                                      value={selectedQuickCatatan}
                                      onChange={(e) => {
                                        const picked = e.target.value;
                                        if (picked) {
                                          handleBatchNilaiCatatanChange(s.id, picked);
                                        } else if (selectedQuickCatatan) {
                                          handleBatchNilaiCatatanChange(s.id, '');
                                        }
                                      }}
                                      className="w-full min-w-[190px] max-w-[230px] px-3 py-1.5 text-xs rounded-lg border border-[#C6D8CE] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100 focus:outline-none focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] cursor-pointer"
                                    >
                                      <option value="">-- Pilih Catatan Cepat --</option>
                                      {quickChips.map((chip) => (
                                        <option key={chip} value={chip}>
                                          {chip}
                                        </option>
                                      ))}
                                    </select>
                                  </td>

                                  <td className="py-3 px-3.5">
                                    <input
                                      type="text"
                                      maxLength={240}
                                      aria-label={`Catatan ${studentName}`}
                                      value={entryCatatan}
                                      onChange={(e) =>
                                        handleBatchNilaiCatatanChange(s.id, e.target.value)
                                      }
                                      placeholder="Ketik catatan perkembangan..."
                                      className="w-full min-w-[210px] px-3 py-1.5 text-xs rounded-lg border border-[#C6D8CE] dark:border-[#214237] bg-[#F2F7F4] dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-emerald-200/40 focus:outline-none focus:border-[#0B3D2E] dark:focus:border-[#D4AF37]"
                                    />
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                        <div className="text-[11px] text-[#597067] dark:text-slate-300">
                          Penilai: <strong>{user.nama}</strong> · Predikat dihitung otomatis
                          berdasarkan skor 0–100.
                        </div>
                        <button
                          type="submit"
                          disabled={saving}
                          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-60 shadow-xs"
                        >
                          <Check className="w-4 h-4 text-[#E3BA54]" />
                          <span>
                            {saving
                              ? 'Menyimpan Nilai...'
                              : `Simpan Nilai Kelas (${
                                  santriInNilKelas.filter(
                                    (s) => (nilBatchEntries[s.id]?.nilai ?? '').trim() !== ''
                                  ).length
                                } Santri)`}
                          </span>
                        </button>
                      </div>
                    </>
                  )}
                </form>
              </DataPanel>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <MetricTile
                  label="Total Penilaian"
                  value={scopedNilai.length}
                  detail="Tampilkan semua mapel"
                  accent="emerald"
                  icon={ClipboardEdit}
                  sizeVariant="stat4"
                  onClick={() => {
                    setNilaiFilter('semua');
                    nilaiListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Bidang Diniyah"
                  value={
                    scopedNilai.filter((n) => normalizeNilaiBidang(n.kategori) === 'Diniyah')
                      .length
                  }
                  detail="Filter nilai Diniyah"
                  accent="blue"
                  sizeVariant="stat4"
                  onClick={() => {
                    setNilaiFilter('Diniyah');
                    nilaiListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Bidang Tahfidz"
                  value={
                    scopedNilai.filter((n) => normalizeNilaiBidang(n.kategori) === 'Tahfidz')
                      .length
                  }
                  detail="Filter nilai Tahfidz"
                  accent="amber"
                  sizeVariant="stat4"
                  onClick={() => {
                    setNilaiFilter('Tahfidz');
                    nilaiListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Bidang Umum"
                  value={
                    scopedNilai.filter((n) => normalizeNilaiBidang(n.kategori) === 'Umum').length
                  }
                  detail="Filter nilai Umum"
                  accent="teal"
                  sizeVariant="stat4"
                  onClick={() => {
                    setNilaiFilter('Umum');
                    nilaiListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
              </div>

              <div ref={nilaiListRef} className="scroll-mt-4">
                <DataPanel
                  title="Daftar Nilai Semester Ganjil 2026/2027"
                  action={
                    <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                      {(
                        [
                          { id: 'semua', label: 'Semua' },
                          { id: 'Diniyah', label: 'Diniyah' },
                          { id: 'Tahfidz', label: 'Tahfidz' },
                          { id: 'Umum', label: 'Umum' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setNilaiFilter(f.id)}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                            nilaiFilter === f.id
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
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Santri</th>
                          <th className="py-3 px-4 whitespace-nowrap">Mata Pelajaran</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Tugas</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Ujian</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Akhir</th>
                          <th className="py-3 px-4 whitespace-nowrap">Predikat</th>
                          <th className="py-3 px-4 whitespace-nowrap">Catatan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {scopedNilai
                          .filter((n) =>
                            nilaiFilter === 'semua'
                              ? true
                              : normalizeNilaiBidang(n.kategori) === nilaiFilter
                          )
                          .map((n) => {
                            const rowKkm =
                              kkmByMapelName.get((n.mataPelajaran ?? '').trim().toLowerCase()) ?? 75;
                            return (
                            <tr key={n.id}>
                              <td className="py-3.5 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                                {n.namaSantri}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <div>{n.mataPelajaran}</div>
                                <div className="text-[11px] text-[#597067] dark:text-slate-300">
                                  {normalizeNilaiBidang(n.kategori)}
                                </div>
                              </td>
                              <td
                                className={`py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                                  isScoreBelowKkm(n.nilaiTugas, rowKkm)
                                    ? 'text-red-500 dark:text-red-400 font-semibold'
                                    : ''
                                }`}
                              >
                                {n.nilaiTugas}
                              </td>
                              <td
                                className={`py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                                  isScoreBelowKkm(n.nilaiUjian, rowKkm)
                                    ? 'text-red-500 dark:text-red-400 font-semibold'
                                    : ''
                                }`}
                              >
                                {n.nilaiUjian}
                              </td>
                              <td
                                className={`py-3.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                  isScoreBelowKkm(n.nilaiAkhir, rowKkm)
                                    ? 'text-red-500 dark:text-red-400'
                                    : 'text-[#0C3B2E] dark:text-emerald-200'
                                }`}
                              >
                                {n.nilaiAkhir}
                              </td>
                              <td className="py-3.5 px-4 font-bold text-[#9A721A] dark:text-[#E8C55A] whitespace-nowrap">
                                {n.predikat}
                              </td>
                              <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">
                                {n.catatan}
                              </td>
                            </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              </div>

              <DataPanel
                title="Rekap Rapor Pesantren Per Santri"
                subtitle="Ringkasan rata-rata nilai Diniyah, Tahfidz, Umum, dan capaian hafalan santri."
                noPadding
              >
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4 whitespace-nowrap">Santri &amp; Jenjang</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Mapel Dinilai</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Rata-Rata Rapor</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Capaian Tahfidz</th>
                        <th className="py-3 px-4 whitespace-nowrap">Status Kelulusan Semester</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Rapor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                      {scopedSantri
                        .filter((s) => s.status === 'aktif')
                        .map((s) => {
                          const list = scopedNilai.filter((n) => n.santriId === s.id);
                          const avg =
                            list.length > 0
                              ? Math.round(
                                  (list.reduce((a, b) => a + b.nilaiAkhir, 0) / list.length) * 10
                                ) / 10
                              : null;
                          return (
                            <tr key={`rapor-${s.id}`}>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{s.nama}</div>
                                <div className="text-[11px] text-[#597067] dark:text-slate-300">
                                  NIS {s.nis} · {s.jenjang}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                {list.length}
                              </td>
                              <td className="py-3 px-4 text-right font-mono font-bold text-[#0C3B2E] dark:text-emerald-200 tabular-nums whitespace-nowrap">
                                {avg ?? '—'}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                                {(() => {
                                  const targetInfo = resolveSantriTargetJuz(s, kelas, jenjangList);
                                  return formatCapaianHafalanShort(
                                    s.capaianJuz,
                                    targetInfo.targetJuz,
                                    targetInfo.status
                                  );
                                })()}
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <StatusIndicator
                                  label={
                                    avg === null
                                      ? 'Menunggu Input'
                                      : avg >= 75
                                      ? 'Tuntas / Mumtaz'
                                      : 'Perlu Pembinaan'
                                  }
                                  tone={
                                    avg === null ? 'neutral' : avg >= 75 ? 'success' : 'warning'
                                  }
                                />
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRaporInitialSantriId(s.id);
                                    setRekapSubTab('rapor');
                                    setSection('rekap_santri');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#E5F3EC] dark:hover:bg-[#132B23] cursor-pointer"
                                >
                                  Review Rapor
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </DataPanel>
            </div>
          )}

          {/* 4. KELOLA & VERIFIKASI HAFALAN */}
          {section === 'hafalan' && (
            <div className="space-y-6">
              <PageHeader
                title="Pengelolaan & Verifikasi Hafalan Al-Qur'an"
                subtitle="Berikan predikat pada setoran hafalan santri atau catat setoran langsung dari sesi halaqah."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTargetModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] text-[#0C3B2E] dark:text-[#E8C55A] text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <BookOpenCheck className="w-3.5 h-3.5" />
                      <span>Atur Target Juz</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setHflModal(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>Catat Setoran Halaqah</span>
                    </button>
                  </div>
                }
              />

              <div className={threeCardGridClass}>
                <MetricTile
                  label="Total Setoran"
                  value={scopedHafalan.length}
                  detail="Tampilkan semua setoran"
                  accent="emerald"
                  icon={BookOpenCheck}
                  onClick={() => {
                    setHafalanFilter('semua');
                    hafalanListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Menunggu Uji"
                  value={scopedHafalan.filter((h) => h.statusVerifikasi === 'menunggu').length}
                  detail="Filter antrean penilaian"
                  accent={pendingHafalanCount > 0 ? 'amber' : 'teal'}
                  onClick={() => {
                    setHafalanFilter('menunggu');
                    hafalanListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Sudah Terverifikasi"
                  value={scopedHafalan.filter((h) => h.statusVerifikasi === 'terverifikasi').length}
                  detail="Filter selesai dinilai"
                  accent="blue"
                  onClick={() => {
                    setHafalanFilter('terverifikasi');
                    hafalanListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
              </div>

              <div ref={hafalanListRef} className="scroll-mt-4">
                <DataPanel
                  title="Daftar Setoran Hafalan Santri"
                  action={
                    <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                      {(
                        [
                          { id: 'semua', label: 'Semua' },
                          { id: 'menunggu', label: 'Menunggu Uji' },
                          { id: 'terverifikasi', label: 'Terverifikasi' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setHafalanFilter(f.id)}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                            hafalanFilter === f.id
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
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Tanggal & Santri</th>
                          <th className="py-3 px-4 whitespace-nowrap">Juz & Surah</th>
                          <th className="py-3 px-4 whitespace-nowrap">Jenis</th>
                          <th className="py-3 px-4 whitespace-nowrap">Status / Predikat</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Penilaian Uji</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {scopedHafalan
                          .filter((h) =>
                            hafalanFilter === 'semua' ? true : h.statusVerifikasi === hafalanFilter
                          )
                          .map((h) => (
                        <tr key={h.id}>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{h.namaSantri}</div>
                            <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                              {formatDateId(h.tanggal)}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-medium text-[#14241E] dark:text-slate-100">
                              Juz {h.juz} · QS. {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                            </div>
                            <div className="text-[11px] text-[#597067] dark:text-slate-300">{h.catatan}</div>
                          </td>
                          <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{h.jenisSetoran}</td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <StatusIndicator
                              label={h.predikat}
                              tone={
                                h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'
                              }
                            />
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {h.statusVerifikasi === 'menunggu' ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleVerifyHafalan(h.id, 'Mumtaz')}
                                  className="px-2.5 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] text-white text-[11px] font-semibold hover:bg-[#134E3D] cursor-pointer"
                                >
                                  Mumtaz
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleVerifyHafalan(h.id, 'Jayyid Jiddan')}
                                  className="px-2.5 py-1.5 rounded-md bg-[#E5F3EC] dark:bg-[#132B23] text-[#0C3B2E] dark:text-emerald-200 text-[11px] font-semibold hover:bg-[#D4EBDE] dark:hover:bg-[#1B3D32] cursor-pointer"
                                >
                                  Jayyid Jiddan
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleVerifyHafalan(h.id, 'Perlu Murajaah')}
                                  className="px-2.5 py-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[#526B61] dark:text-slate-300 text-[11px] hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
                                >
                                  Ulangi
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#647D73] dark:text-slate-400">
                                Oleh {h.ustadzPenguji}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </DataPanel>
              </div>
            </div>
          )}

          {/* 5. LAPORAN PEMBELAJARAN */}
          {section === 'laporan' && (
            <div className="space-y-6">
              <PageHeader
                title="Laporan Pembelajaran Asatidz"
                subtitle="Susun berita acara materi ajar, kendala kelas, dan rekomendasi pembinaan untuk Dewan Pengasuh."
                action={
                  <button
                    type="button"
                    onClick={() => setLprModal(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                    <span>Buat Laporan Pembelajaran</span>
                  </button>
                }
              />

              <DataPanel noPadding>
                {laporan.length === 0 ? (
                  <EmptyState
                    title="Belum ada laporan pembelajaran"
                    description="Buat laporan pertemuan kelas pertama untuk mendokumentasikan capaian belajar."
                  />
                ) : (
                  <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                    {laporan.map((lp) => (
                      <div key={lp.id} className="p-5 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                          <div className="font-display text-sm font-bold text-[#0C3B2E] dark:text-emerald-200">
                            {lp.namaKelas} — {lp.materi}
                          </div>
                          <div className="font-mono text-xs text-[#597067] dark:text-slate-300 tabular-nums">
                            {formatDateId(lp.tanggal)} · Hadir {lp.jumlahHadir}/{lp.totalSantri}
                          </div>
                        </div>
                        <div className="text-xs text-[#4C635A] dark:text-slate-300">
                          <span className="font-semibold text-[#14241E] dark:text-slate-100">Kendala:</span>{' '}
                          {lp.kendala}
                        </div>
                        <div className="text-xs text-[#4C635A] dark:text-slate-300">
                          <span className="font-semibold text-[#0C3B2E] dark:text-emerald-200">Rekomendasi:</span>{' '}
                          {lp.rekomendasi}
                        </div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                          Disusun oleh {lp.ustadzNama}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </DataPanel>
            </div>
          )}

          {/* 6. PEMANTAUAN SANTRI PULANG */}
          {section === 'pemantauan_pulang' && scopedPemantauanPulang && (
            <div className="space-y-6">
              <PageHeader
                title="Pemantauan Santri Pulang & Izin Keluar"
                subtitle="Monitoring keberadaan santri di pondok, santri sedang pulang, serta keterlambatan kembali guna penyesuaian absensi halaqah."
              />
              <PemantauanSantriPulangModule data={scopedPemantauanPulang} />
            </div>
          )}

          {/* 7. MONITORING KEGIATAN LIBURAN SANTRI */}
          {section === 'mode_liburan' && liburanData && (
            <div className="space-y-6">
              <PageHeader
                title="Monitoring Kegiatan Santri Selama Liburan"
                subtitle="Pantau pelaksanaan ibadah, tadarus Al-Qur'an, dan belajar santri di rumah selama masa liburan resmi Pondok Pesantren Al-Hikam Kemayoran."
              />
              <MonitoringLiburanModule
                data={liburanData}
                santriAll={scopedSantri}
                canManage={false}
                selectedDate={selectedLiburanDate || liburanData.tanggalTerpilih}
                isManualDate={isManualLiburanDate}
                onChangeDate={(tgl) => {
                  const todayWib = getJakartaTimePartsFromEpoch(Date.now()).date;
                  const isManual = Boolean(tgl && tgl !== todayWib);
                  hasManualLiburanDateRef.current = isManual;
                  setIsManualLiburanDate(isManual);
                  setSelectedLiburanDate(tgl);
                  void reloadLiburan(tgl || undefined);
                }}
                onReload={reloadLiburan}
              />
            </div>
          )}

          {/* 8. RAPOR & REKAP LAPORAN TERPADU PER SANTRI */}
          {section === 'rekap_santri' && (
            <div className="space-y-6">
              <PageHeader
                title="Rapor & Rekap Laporan Per Santri"
                subtitle="Rekap nilai otomatis per kelas & mapel, pengisian sikap & catatan wali kelas, penarikan absensi/perizinan otomatis, serta review & cetak rapor."
                action={
                  <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                    <button
                      type="button"
                      onClick={() => setRekapSubTab('rapor')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                        rekapSubTab === 'rapor'
                          ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                          : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                      }`}
                    >
                      Rapor &amp; Cetak Rapor
                    </button>
                    <button
                      type="button"
                      onClick={() => setRekapSubTab('monitoring')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                        rekapSubTab === 'monitoring'
                          ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                          : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                      }`}
                    >
                      Monitoring Terpadu 4 Pilar
                    </button>
                  </div>
                }
              />
              {rekapSubTab === 'rapor' ? (
                <RaporSantriModule
                  santriList={scopedSantri}
                  kelasList={kelas}
                  mataPelajaranList={mataPelajaranList}
                  nilai={scopedNilai}
                  absensi={scopedAbsensi}
                  perizinan={scopedPerizinan}
                  raporList={raporList}
                  raporConfig={raporConfig}
                  canEdit={true}
                  initialSantriId={raporInitialSantriId}
                  onReload={loadData}
                />
              ) : (
                <SantriComprehensiveReport
                  santriList={scopedSantri}
                  kelasList={kelas}
                  absensi={scopedAbsensi}
                  nilai={scopedNilai}
                  hafalan={scopedHafalan}
                  perizinan={scopedPerizinan}
                  kedisiplinan={scopedKedisiplinan}
                  liburanData={liburanData}
                  canRecordDisiplin={true}
                  onReload={loadData}
                />
              )}
            </div>
          )}

          {/* 9. AKUN SAYA */}
          {section === 'akun' && (
            <AkunModule
              user={user}
              onUserUpdated={onUserUpdated}
              mataPelajaranList={mataPelajaranList}
              staffActivityStats={asatidzActivityStats}
              onLogout={onLogout}
            />
          )}
        </div>
      )}

      {/* Modal Catat Hafalan Halaqah */}
      <Modal
        open={hflModal}
        onClose={() => setHflModal(false)}
        title="Catat Setoran Hafalan Halaqah"
      >
        <form onSubmit={handleCreateHafalan} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Santri</label>
            <select
              value={hflSantriId}
              onChange={(e) => setHflSantriId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            >
              {scopedSantri.map((s) => (
                <option key={s.id} value={s.id} className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">
                  {s.nama} (Capaian {s.capaianJuz} Juz)
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Juz</label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="1–30"
                value={hflJuz}
                onChange={(e) => setHflJuz(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Jenis</label>
              <select
                value={hflJenis}
                onChange={(e) => setHflJenis(e.target.value as 'Ziyadah' | 'Murajaah')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="Ziyadah" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Ziyadah</option>
                <option value="Murajaah" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Murajaah</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Predikat</label>
              <select
                value={hflPredikat}
                onChange={(e) =>
                  setHflPredikat(e.target.value as HafalanRecord['predikat'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="Mumtaz" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Mumtaz</option>
                <option value="Jayyid Jiddan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Jayyid Jiddan</option>
                <option value="Jayyid" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Jayyid</option>
                <option value="Perlu Murajaah" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Perlu Murajaah</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-1">
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Surah</label>
              <input
                type="text"
                required
                value={hflSurah}
                onChange={(e) => setHflSurah(e.target.value)}
                placeholder="Yunus"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Ayat Mulai</label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="1"
                value={hflMulai}
                onChange={(e) => setHflMulai(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Ayat Selesai
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="20"
                value={hflSelesai}
                onChange={(e) => setHflSelesai(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Catatan Tajwid & Kelancaran
            </label>
            <textarea
              rows={2}
              value={hflCatatan}
              onChange={(e) => setHflCatatan(e.target.value)}
              placeholder="Catatan makhraj, tajwid, atau kelancaran..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setHflModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer"
            >
              Simpan & Verifikasi
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Laporan Pembelajaran */}
      <Modal
        open={lprModal}
        onClose={() => setLprModal(false)}
        title="Buat Laporan Pembelajaran"
      >
        <form onSubmit={handleCreateLaporan} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Kelas / Halaqah
            </label>
            <select
              value={lprKelasId}
              onChange={(e) => setLprKelasId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            >
              {kelas.map((k) => (
                <option key={k.id} value={k.id} className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">
                  {k.namaKelas}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Materi Pembelajaran
            </label>
            <input
              type="text"
              required
              value={lprMateri}
              onChange={(e) => setLprMateri(e.target.value)}
              placeholder="Contoh: Kajian Bab Puasa Ramadhan & Murajaah Juz 11"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Jumlah Santri Hadir
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="0"
                value={lprHadir}
                onChange={(e) => setLprHadir(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Total Santri Kelas
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="1"
                value={lprTotal}
                onChange={(e) => setLprTotal(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Kendala di Kelas
            </label>
            <textarea
              rows={2}
              value={lprKendala}
              onChange={(e) => setLprKendala(e.target.value)}
              placeholder="Tuliskan kendala pembelajaran (jika ada)..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Rekomendasi Tindak Lanjut
            </label>
            <textarea
              rows={2}
              value={lprRekomendasi}
              onChange={(e) => setLprRekomendasi(e.target.value)}
              placeholder="Tuliskan usulan atau tindak lanjut..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setLprModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer"
            >
              Kirim Laporan
            </button>
          </div>
        </form>
      </Modal>

      <NotificationBellModal
        open={notifModalOpen}
        onClose={() => setNotifModalOpen(false)}
        user={user}
        notifications={visiblePengumuman}
        unreadCount={unreadCount}
        isRead={isRead}
        onMarkAsRead={markAsRead}
        onMarkAllAsRead={markAllAsRead}
      />
      {canUserManageTicker(user) && (
        <TickerManagerModal
          open={tickerManagerOpen}
          onClose={() => setTickerManagerOpen(false)}
          config={tickerConfig}
          onSaved={(next) => setTickerConfig(next)}
        />
      )}
      <TargetHafalanManager
        open={targetModalOpen}
        onClose={() => setTargetModalOpen(false)}
        santriList={scopedSantri}
        kelasList={kelas}
        jenjangList={jenjangList}
        onSaved={loadData}
      />
    </PortalShell>
  );
}