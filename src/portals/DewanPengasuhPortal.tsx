import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  CalendarClock,
  CalendarRange,
  CheckCircle2,
  ClipboardList,
  Download,
  EyeOff,
  FileCheck2,
  Home,
  KeyRound,
  LayoutDashboard,
  Plus,
  Printer,
  Search,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  AbsensiRecord,
  AdminAccountView,
  AuditLogRecord,
  HafalanRecord,
  JadwalHarianItem,
  JadwalPelajaranItem,
  JenjangRecord,
  KasRecord,
  KasSantriRecord,
  KebijakanRecord,
  KedisiplinanRecord,
  KelasRecord,
  KomplekSantri,
  LaporanPembelajaranRecord,
  MataPelajaranRecord,
  MonitoringLiburanResponse,
  NilaiRecord,
  PemantauanPulangSummary,
  PengumumanRecord,
  PerizinanRecord,
  RaporConfig,
  RaporSantriRecord,
  SantriRecord,
  StaffRecord,
  TagihanRecord,
  TickerConfig,
  UserAccount,
} from '../shared/types';
import {
  formatCapaianHafalanText,
  getStaffRanahList,
  resolveSantriTargetJuz,
} from '../shared/types';
import { computeActiveOutsidePermitStats } from '../shared/relations';
import { apiRequest } from '../lib/api';
import {
  mergeLiburanMonitoringResponses,
  readLiburanSnapshot,
  reconcileIncomingLiburanData,
} from '../lib/liburanSnapshotStorage';
import { formatDateId, formatRupiah } from '../lib/format';
import { useNotificationInbox } from '../lib/notificationsRead';
import { REALTIME_SYNC_EVENT } from '../lib/portalBackend';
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
import { MonitoringLiburanModule } from '../components/liburan/MonitoringLiburanModule';
import { getJakartaTimePartsFromEpoch } from '../components/liburan/liburanTimeValidation';
import { ManajemenAkunModule } from '../components/admin/ManajemenAkunModule';
import { SantriComprehensiveReport } from '../components/reports/SantriComprehensiveReport';
import { RaporSantriModule } from '../components/reports/RaporSantriModule';
import { JadwalHariIniTickerCard } from '../components/shared/JadwalHariIniTickerCard';
import { canUserManageTicker, TickerManagerModal } from '../components/shared/TickerManagerModal';
import { NotificationBellModal } from '../components/shared/NotificationBellModal';
import {
  SantriCountDrilldownCard,
  resolveUserKomplek,
} from '../components/shared/SantriCountDrilldownCard';
import {
  BackToBerandaButton,
  DataPanel,
  EmptyState,
  HorizontalBarStat,
  LoadingSkeleton,
  MetricTile,
  Modal,
  PageHeader,
  StatusIndicator,
} from '../components/ui/Primitives';

interface KasSantriApiResponse {
  periode: string;
  nominalIuran: number;
  summary: {
    totalSantriAktif: number;
    lunasCount: number;
    belumBayarCount: number;
    saldoPeriodeIni: number;
    totalTerkumpul: number;
  };
  records: KasSantriRecord[];
}

function getJakartaPeriodeNow(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date());
}


function downloadCsvFile(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent =
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

interface OverviewMetrics {
  totalSantriAktif: number;
  totalPendaftarBaru: number;
  totalAsatidz: number;
  totalPengurus: number;
  izinSedangKeluar: number;
  izinMenunggu: number;
  izinTerlambat: number;
  verifikasiManualCount: number;
  persentaseHadir: number;
  rataNilai: number;
  kasUtamaVisible?: boolean;
  tampilkanKasUtamaKePengasuh?: boolean;
  saldoKas: number | null;
  totalPemasukan: number | null;
  totalPengeluaran: number | null;
  kasSantriSummary?: {
    periode: string;
    nominalIuran: number;
    totalTerkumpul: number;
    jumlahLunasPeriode: number;
    totalSantriAktif: number;
  } | null;
}

type StaffWithLegacyFields = StaffRecord & {
  role?: unknown;
  roles?: unknown;
};

function isAsatidzStaff(st: StaffWithLegacyFields): boolean {
  const ranahList = getStaffRanahList(st);
  if (ranahList.includes('asatidz')) return true;

  const rawValues = [
    ...(Array.isArray(st.roles) ? st.roles : []),
    ...(Array.isArray(st.ranahList) ? st.ranahList : []),
    st.role,
    st.ranah,
    st.kategori,
  ]
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().toLowerCase());

  return rawValues.some(
    (r) =>
      r === 'asatidz' ||
      r === 'ustadz' ||
      r === 'ustadzah' ||
      r.includes('asatidz') ||
      r.includes('ustadz')
  );
}

function isPengurusPengasuhStaff(st: StaffWithLegacyFields): boolean {
  const ranahList = getStaffRanahList(st);
  if (ranahList.includes('pengurus') || ranahList.includes('dewan_pengasuh')) {
    return true;
  }

  const rawValues = [
    ...(Array.isArray(st.roles) ? st.roles : []),
    ...(Array.isArray(st.ranahList) ? st.ranahList : []),
    st.role,
    st.ranah,
    st.kategori,
  ]
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().toLowerCase());

  return rawValues.some(
    (r) => r === 'pengurus' || r === 'pengasuh' || r === 'dewan_pengasuh'
  );
}

interface DewanPengasuhCacheSnapshot {
  metrics: OverviewMetrics | null;
  kasUtamaVisible: boolean;
  santri: SantriRecord[];
  staff: StaffRecord[];
  kelas: KelasRecord[];
  jenjangList: JenjangRecord[];
  jadwalPelajaran: JadwalPelajaranItem[];
  mataPelajaranList: MataPelajaranRecord[];
  absensi: AbsensiRecord[];
  perizinan: PerizinanRecord[];
  nilai: NilaiRecord[];
  hafalan: HafalanRecord[];
  tagihan: TagihanRecord[];
  kas: KasRecord[];
  kasSantriData: KasSantriApiResponse | null;
  kebijakan: KebijakanRecord[];
  laporanBelajar: LaporanPembelajaranRecord[];
  kedisiplinan: KedisiplinanRecord[];
  jadwalHarian: JadwalHarianItem[];
  pemantauanPulang: PemantauanPulangSummary | null;
  liburanData: MonitoringLiburanResponse | null;
  selectedLiburanDate: string;
  accounts: AdminAccountView[];
  auditLogs: AuditLogRecord[];
  pengumuman: PengumumanRecord[];
  tickerConfig: TickerConfig | null;
  raporList: RaporSantriRecord[];
  raporConfig: RaporConfig | null;
}

export function DewanPengasuhPortal({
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
  const [section, setSection] = useState('ringkasan');
  const [selectedKomplek, setSelectedKomplek] = useState<KomplekSantri | 'Semua'>(() =>
    resolveUserKomplek(user)
  );
  const [kasSantriPeriode, setKasSantriPeriode] = useState<string>(() => getJakartaPeriodeNow());
  const cacheKey = `dewan_pengasuh:${user.id}:${kasSantriPeriode}`;
  const { swrEntry, initialCache } = useMemo(() => {
    const entry = swrCache.getSnapshot<DewanPengasuhCacheSnapshot>(cacheKey);
    return {
      swrEntry: entry,
      initialCache: entry ?? readPortalLocalCache<DewanPengasuhCacheSnapshot>(cacheKey),
    };
  }, [cacheKey, swrCache]);

  const [loading, setLoading] = useState(!initialCache);
  useSkeletonCap(loading, setLoading);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [avatarImgFailed, setAvatarImgFailed] = useState(false);

  const [metrics, setMetrics] = useState<OverviewMetrics | null>(
    () => initialCache?.data?.metrics ?? null
  );
  const [kasUtamaVisible, setKasUtamaVisible] = useState(
    () => initialCache?.data?.kasUtamaVisible ?? false
  );
  const [santri, setSantri] = useState<SantriRecord[]>(() =>
    Array.isArray(initialCache?.data?.santri) ? initialCache.data.santri : []
  );
  const [staff, setStaff] = useState<StaffRecord[]>(() =>
    Array.isArray(initialCache?.data?.staff) ? initialCache.data.staff : []
  );
  const [kelas, setKelas] = useState<KelasRecord[]>(() =>
    Array.isArray(initialCache?.data?.kelas) ? initialCache.data.kelas : []
  );
  const [jenjangList, setJenjangList] = useState<JenjangRecord[]>(() =>
    Array.isArray(initialCache?.data?.jenjangList) ? initialCache.data.jenjangList : []
  );
  const [jadwalPelajaran, setJadwalPelajaran] = useState<JadwalPelajaranItem[]>(() =>
    Array.isArray(initialCache?.data?.jadwalPelajaran) ? initialCache.data.jadwalPelajaran : []
  );
  const [mataPelajaranList, setMataPelajaranList] = useState<MataPelajaranRecord[]>(() =>
    Array.isArray(initialCache?.data?.mataPelajaranList) ? initialCache.data.mataPelajaranList : []
  );
  const [absensi, setAbsensi] = useState<AbsensiRecord[]>(() =>
    Array.isArray(initialCache?.data?.absensi) ? initialCache.data.absensi : []
  );
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>(() =>
    Array.isArray(initialCache?.data?.perizinan) ? initialCache.data.perizinan : []
  );
  const [nilai, setNilai] = useState<NilaiRecord[]>(() =>
    Array.isArray(initialCache?.data?.nilai) ? initialCache.data.nilai : []
  );
  const [hafalan, setHafalan] = useState<HafalanRecord[]>(() =>
    Array.isArray(initialCache?.data?.hafalan) ? initialCache.data.hafalan : []
  );
  const [tagihan, setTagihan] = useState<TagihanRecord[]>(() =>
    Array.isArray(initialCache?.data?.tagihan) ? initialCache.data.tagihan : []
  );
  const [kas, setKas] = useState<KasRecord[]>(() =>
    Array.isArray(initialCache?.data?.kas) ? initialCache.data.kas : []
  );
  const [kasSantriData, setKasSantriData] = useState<KasSantriApiResponse | null>(
    () => initialCache?.data?.kasSantriData ?? null
  );
  const [kasSantriSearch, setKasSantriSearch] = useState('');
  const [kasSantriFilter, setKasSantriFilter] = useState<'semua' | 'lunas' | 'belum_bayar'>('semua');

  const [kebijakan, setKebijakan] = useState<KebijakanRecord[]>(() =>
    Array.isArray(initialCache?.data?.kebijakan) ? initialCache.data.kebijakan : []
  );
  const [laporanBelajar, setLaporanBelajar] = useState<LaporanPembelajaranRecord[]>(() =>
    Array.isArray(initialCache?.data?.laporanBelajar) ? initialCache.data.laporanBelajar : []
  );
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>(() =>
    Array.isArray(initialCache?.data?.kedisiplinan) ? initialCache.data.kedisiplinan : []
  );
  const [jadwalHarian, setJadwalHarian] = useState<JadwalHarianItem[]>(() =>
    Array.isArray(initialCache?.data?.jadwalHarian) ? initialCache.data.jadwalHarian : []
  );
  const [pemantauanPulang, setPemantauanPulang] = useState<PemantauanPulangSummary | null>(
    () => initialCache?.data?.pemantauanPulang ?? null
  );
  const [initialLiburanBoot] = useState(() => {
    const todayWib = getJakartaTimePartsFromEpoch(Date.now()).date;
    const todaySnap = readLiburanSnapshot(todayWib);
    const cachedLib = initialCache?.data?.liburanData ?? null;
    const cachedDate = (cachedLib?.tanggalTerpilih ?? '').trim().slice(0, 10);
    if (todaySnap && cachedLib && cachedDate === todayWib) {
      const merged = mergeLiburanMonitoringResponses(todaySnap.data, cachedLib).merged;
      return { data: merged, date: todayWib };
    }
    if (todaySnap) {
      return { data: todaySnap.data, date: todayWib };
    }
    if (cachedLib && cachedDate === todayWib) {
      return { data: cachedLib, date: todayWib };
    }
    const fallbackSnap =
      readLiburanSnapshot(cachedDate || undefined) ?? readLiburanSnapshot();
    return { data: fallbackSnap?.data ?? cachedLib, date: '' };
  });
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(
    () => initialLiburanBoot.data
  );
  const [selectedLiburanDate, setSelectedLiburanDate] = useState(
    () => initialLiburanBoot.date
  );
  const [isManualLiburanDate, setIsManualLiburanDate] = useState(false);
  const hasManualLiburanDateRef = useRef(false);
  const latestLiburanDataRef = useRef<MonitoringLiburanResponse | null>(initialLiburanBoot.data);
  useEffect(() => {
    latestLiburanDataRef.current = liburanData;
  }, [liburanData]);
  const [accounts, setAccounts] = useState<AdminAccountView[]>(() =>
    Array.isArray(initialCache?.data?.accounts) ? initialCache.data.accounts : []
  );
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>(() =>
    Array.isArray(initialCache?.data?.auditLogs) ? initialCache.data.auditLogs : []
  );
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
  const [tickerManagerOpen, setTickerManagerOpen] = useState(false);
  const [notifModalOpen, setNotifModalOpen] = useState(false);

  // Monitoring filter state
  const [monitorTab, setMonitorTab] = useState<'santri' | 'asatidz' | 'pengurus'>('santri');
  const [searchQuery, setSearchQuery] = useState('');

  // Report sub-tab
  const [reportTab, setReportTab] = useState<'pendidikan' | 'keamanan' | 'keuangan'>('pendidikan');
  const [keuanganKasFilter, setKeuanganKasFilter] = useState<'semua' | 'pemasukan' | 'pengeluaran'>(
    'semua'
  );
  const pendidikanIndikatorRef = useRef<HTMLDivElement | null>(null);
  const laporanAsatidzRef = useRef<HTMLDivElement | null>(null);
  const logDisiplinRef = useRef<HTMLDivElement | null>(null);
  const mutasiKasRef = useRef<HTMLDivElement | null>(null);

  // Policy create modal
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [policyJudul, setPolicyJudul] = useState('');
  const [policyBidang, setPolicyBidang] =
    useState<KebijakanRecord['bidang']>('Keamanan & Perizinan');
  const [policyRingkasan, setPolicyRingkasan] = useState('');
  const [policyStatus, setPolicyStatus] = useState<KebijakanRecord['status']>('berlaku');
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Jadwal Harian form state
  const [waktuMulai, setWaktuMulai] = useState('15:30');
  const [waktuSelesai, setWaktuSelesai] = useState('16:30');
  const [kegiatan, setKegiatan] = useState('');
  const [bagian, setBagian] = useState<JadwalHarianItem['bagian']>('Sore');
  const [lokasi, setLokasi] = useState('Masjid & Aula Pondok');
  const [pj, setPj] = useState('Asatidz Pembina');
  const [savingJadwal, setSavingJadwal] = useState(false);

  const reloadLiburan = useCallback(
    async (tgl?: string, options?: { sheetReconcile?: boolean }) => {
      const sheetReconcile = options?.sheetReconcile !== false;
      const params = new URLSearchParams({
        refresh: '1',
        sheet: sheetReconcile ? '1' : '0',
      });
      if (tgl) params.set('tanggal', tgl);
      const lib = await apiRequest<MonitoringLiburanResponse>(
        `/api/liburan/monitoring?${params.toString()}`
      );
      const reconciled = reconcileIncomingLiburanData(lib, latestLiburanDataRef.current);
      if (!reconciled.data) return;
      latestLiburanDataRef.current = reconciled.data;
      setLiburanData(reconciled.data);
      setSelectedLiburanDate(reconciled.data.tanggalTerpilih);
      const prevEntry =
        swrCache.getSnapshot<DewanPengasuhCacheSnapshot>(cacheKey) ??
        readPortalLocalCache<DewanPengasuhCacheSnapshot>(cacheKey);
      if (prevEntry) {
        const nextSnap: DewanPengasuhCacheSnapshot = {
          ...prevEntry.data,
          liburanData: reconciled.data,
          selectedLiburanDate: reconciled.data.tanggalTerpilih,
        };
        swrCache.setSnapshot<DewanPengasuhCacheSnapshot>(cacheKey, nextSnap);
        writePortalLocalCache(cacheKey, nextSnap);
      }
    },
    [cacheKey, swrCache]
  );

  const hasLoadedRef = useRef(Boolean(initialCache));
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
      // Pertahankan snapshot lokal jika D1 sementara lambat
    });
  }, [section, reloadLiburan]);

  const loadData = useCallback(async () => {
    if (isLoadingDataRef.current) return;
    isLoadingDataRef.current = true;
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    setError(null);
    try {
      const [ov, snt, stf, kls, jnj, jpl, mpl, abs, izn, nil, hfl, keu, ksn, kbj, lpr, dsp, pem, lib, acc, aud, jhr, pgm, tck, rpr, rpc] =
        await Promise.all([
          apiRequest<{ metrics: OverviewMetrics }>('/api/overview'),
          apiRequest<{ data: SantriRecord[] }>('/api/santri'),
          apiRequest<{ data: StaffRecord[] }>('/api/staff'),
          apiRequest<{ data: KelasRecord[] }>('/api/kelas'),
          apiRequest<{ data: JenjangRecord[] }>('/api/jenjang').catch(() => ({
            data: [] as JenjangRecord[],
          })),
          apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran').catch(() => ({
            data: [] as JadwalPelajaranItem[],
          })),
          apiRequest<{ data: MataPelajaranRecord[] }>('/api/mata-pelajaran').catch(() => ({
            data: [] as MataPelajaranRecord[],
          })),
          apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
          apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
          apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
          apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
          apiRequest<{
            tagihan: TagihanRecord[];
            kas: KasRecord[];
            kasUtamaVisible?: boolean;
          }>('/api/keuangan'),
          apiRequest<KasSantriApiResponse>(
            `/api/kas-santri?periode=${encodeURIComponent(kasSantriPeriode)}`
          ),
          apiRequest<{ data: KebijakanRecord[] }>('/api/kebijakan'),
          apiRequest<{ data: LaporanPembelajaranRecord[] }>('/api/laporan-pembelajaran'),
          apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
          apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang'),
          apiRequest<MonitoringLiburanResponse>(
            `/api/liburan/monitoring?${new URLSearchParams({
              refresh: '1',
              sheet: '0',
              ...(hasManualLiburanDateRef.current && selectedLiburanDateRef.current
                ? { tanggal: selectedLiburanDateRef.current }
                : {}),
            }).toString()}`
          ),
          apiRequest<{ data: AdminAccountView[] }>('/api/admin/accounts'),
          apiRequest<{ data: AuditLogRecord[] }>('/api/admin/audit-logs'),
          apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian'),
          apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman?portalRole=dewan_pengasuh').catch(() => ({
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
      setMetrics(ov.metrics);
      const isSuperadminPreview =
        user.kodeIdentitas === 'SA-001' || user.id === 'usr-superadmin-01';
      const canSeeKasUtama = isSuperadminPreview
        ? Boolean(ov.metrics.tampilkanKasUtamaKePengasuh)
        : Boolean(keu.kasUtamaVisible ?? ov.metrics.kasUtamaVisible);
      const nextSantri = Array.isArray(snt?.data) ? snt.data : [];
      const nextStaff = Array.isArray(stf?.data) ? stf.data : [];
      const nextKelas = Array.isArray(kls?.data) ? kls.data : [];
      const nextJenjang = Array.isArray(jnj?.data) ? jnj.data : [];
      const nextJadwalPelajaran = Array.isArray(jpl?.data) ? jpl.data : [];
      const nextMapel = Array.isArray(mpl?.data) ? mpl.data : [];
      const nextAbsensi = Array.isArray(abs?.data) ? abs.data : [];
      const nextPerizinan = Array.isArray(izn?.data) ? izn.data : [];
      const nextNilai = Array.isArray(nil?.data) ? nil.data : [];
      const nextHafalan = Array.isArray(hfl?.data) ? hfl.data : [];
      const nextTagihan = canSeeKasUtama && Array.isArray(keu?.tagihan) ? keu.tagihan : [];
      const nextKas = canSeeKasUtama && Array.isArray(keu?.kas) ? keu.kas : [];
      const nextKebijakan = Array.isArray(kbj?.data) ? kbj.data : [];
      const nextLaporanBelajar = Array.isArray(lpr?.data) ? lpr.data : [];
      const nextKedisiplinan = Array.isArray(dsp?.data) ? dsp.data : [];
      const nextAccounts = Array.isArray(acc?.data) ? acc.data : [];
      const nextAuditLogs = Array.isArray(aud?.data) ? aud.data : [];
      const nextJadwalHarian = Array.isArray(jhr?.data) ? jhr.data : [];
      const nextPengumuman = Array.isArray(pgm?.data) ? pgm.data : [];
      const nextRaporList = Array.isArray(rpr?.data) ? rpr.data : [];
      const nextRaporConfig = rpc?.data ?? null;
      const reconciledLib = lib
        ? reconcileIncomingLiburanData(lib, latestLiburanDataRef.current)
        : null;
      const nextLiburanData =
        reconciledLib?.data ??
        latestLiburanDataRef.current ??
        readLiburanSnapshot(selectedLiburanDateRef.current || undefined)?.data ??
        null;
      const nextSelectedLiburanDate = nextLiburanData?.tanggalTerpilih ?? '';

      setKasUtamaVisible(canSeeKasUtama);
      setSantri(nextSantri);
      setStaff(nextStaff);
      setKelas(nextKelas);
      setJenjangList(nextJenjang);
      setJadwalPelajaran(nextJadwalPelajaran);
      setMataPelajaranList(nextMapel);
      setAbsensi(nextAbsensi);
      setPerizinan(nextPerizinan);
      setNilai(nextNilai);
      setHafalan(nextHafalan);
      setTagihan(nextTagihan);
      setKas(nextKas);
      setKasSantriData(ksn ?? null);
      setKebijakan(nextKebijakan);
      setLaporanBelajar(nextLaporanBelajar);
      setKedisiplinan(nextKedisiplinan);
      setPemantauanPulang(pem ?? null);
      if (nextLiburanData) {
        latestLiburanDataRef.current = nextLiburanData;
        setLiburanData(nextLiburanData);
        setSelectedLiburanDate(nextSelectedLiburanDate);
      }
      setAccounts(nextAccounts);
      setAuditLogs(nextAuditLogs);
      setJadwalHarian(nextJadwalHarian);
      setPengumuman(nextPengumuman);
      const nextTickerConfig = tck?.data ?? null;
      setTickerConfig(nextTickerConfig);
      setRaporList(nextRaporList);
      setRaporConfig(nextRaporConfig);
      hasLoadedRef.current = true;

      const nextSnapshot: DewanPengasuhCacheSnapshot = {
        metrics: ov.metrics,
        kasUtamaVisible: canSeeKasUtama,
        santri: nextSantri,
        staff: nextStaff,
        kelas: nextKelas,
        jenjangList: nextJenjang,
        jadwalPelajaran: nextJadwalPelajaran,
        mataPelajaranList: nextMapel,
        absensi: nextAbsensi,
        perizinan: nextPerizinan,
        nilai: nextNilai,
        hafalan: nextHafalan,
        tagihan: nextTagihan,
        kas: nextKas,
        kasSantriData: ksn ?? null,
        kebijakan: nextKebijakan,
        laporanBelajar: nextLaporanBelajar,
        kedisiplinan: nextKedisiplinan,
        jadwalHarian: nextJadwalHarian,
        pemantauanPulang: pem ?? null,
        liburanData: nextLiburanData,
        selectedLiburanDate: nextSelectedLiburanDate,
        accounts: nextAccounts,
        auditLogs: nextAuditLogs,
        pengumuman: nextPengumuman,
        tickerConfig: nextTickerConfig,
        raporList: nextRaporList,
        raporConfig: nextRaporConfig,
      };
      swrCache.setSnapshot<DewanPengasuhCacheSnapshot>(cacheKey, nextSnapshot);
      writePortalLocalCache(cacheKey, nextSnapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data Dewan Pengasuh.');
    } finally {
      isLoadingDataRef.current = false;
      lastLoadDataDoneAtRef.current = Date.now();
      setLoading(false);
      if (pendingRemoteRefreshRef.current) {
        pendingRemoteRefreshRef.current = false;
        void loadData();
      }
    }
  }, [kasSantriPeriode, user.id, user.kodeIdentitas, cacheKey, swrCache]);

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
              : undefined,
            {
              sheetReconcile: false,
            }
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

  const userKomplekKey = `${user.id}:${user.role}:${user.authenticatedRole ?? ''}:${user.komplek ?? ''}:${user.unit ?? ''}:${user.jabatan ?? ''}`;
  useEffect(() => {
    setSelectedKomplek(resolveUserKomplek(user));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKomplekKey]);

  useEffect(() => {
    setAvatarImgFailed(false);
  }, [user.fotoUrl]);

  const scopedSantri = useMemo(() => {
    if (selectedKomplek === 'Semua') return santri;
    return santri.filter((s) => s.jenisKelamin === selectedKomplek);
  }, [santri, selectedKomplek]);

  const scopedSantriIds = useMemo(
    () => new Set(scopedSantri.map((s) => s.id)),
    [scopedSantri]
  );

  const scopedPerizinan = useMemo(() => {
    if (selectedKomplek === 'Semua') return perizinan;
    return perizinan.filter((p) => scopedSantriIds.has(p.santriId));
  }, [perizinan, scopedSantriIds, selectedKomplek]);

  const scopedNilai = useMemo(() => {
    if (selectedKomplek === 'Semua') return nilai;
    return nilai.filter((n) => scopedSantriIds.has(n.santriId));
  }, [nilai, scopedSantriIds, selectedKomplek]);

  const scopedHafalan = useMemo(() => {
    if (selectedKomplek === 'Semua') return hafalan;
    return hafalan.filter((h) => scopedSantriIds.has(h.santriId));
  }, [hafalan, scopedSantriIds, selectedKomplek]);

  const scopedTagihan = useMemo(() => {
    if (selectedKomplek === 'Semua') return tagihan;
    return tagihan.filter((t) => scopedSantriIds.has(t.santriId));
  }, [tagihan, scopedSantriIds, selectedKomplek]);

  const scopedKedisiplinan = useMemo(() => {
    if (selectedKomplek === 'Semua') return kedisiplinan;
    return kedisiplinan.filter((d) => scopedSantriIds.has(d.santriId));
  }, [kedisiplinan, scopedSantriIds, selectedKomplek]);

  const scopedPemantauanPulang = useMemo<PemantauanPulangSummary | null>(() => {
    if (!pemantauanPulang) return null;
    if (selectedKomplek === 'Semua') return pemantauanPulang;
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
  }, [pemantauanPulang, selectedKomplek, scopedSantriIds, scopedSantri]);

  const {
    notifications: visiblePengumuman,
    unreadCount,
    isRead,
    markAsRead,
    markAllAsRead,
  } = useNotificationInbox(user, pengumuman);

  const navItems: NavItem[] = [
    { id: 'ringkasan', label: 'Beranda Pengasuh', shortLabel: 'Beranda', icon: LayoutDashboard },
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
    { id: 'monitoring', label: 'Monitoring Santri & SDM', shortLabel: 'SDM', icon: Users },
    { id: 'rekap_santri', label: 'Rekap Per Santri', shortLabel: 'Rekap', icon: ClipboardList },
    { id: 'laporan', label: 'Laporan Terpadu', shortLabel: 'Laporan', icon: BarChart3 },
    { id: 'jadwal_harian', label: 'Jadwal Harian Pesantren', shortLabel: 'Jadwal', icon: CalendarClock },
    {
      id: 'kebijakan',
      label: 'Pengawasan Kebijakan',
      shortLabel: 'Kebijakan',
      icon: FileCheck2,
      badgeCount: kebijakan.filter((k) => k.status === 'dalam_tinjauan').length,
    },
    {
      id: 'manajemen_akun',
      label: 'Akun & Audit Keamanan',
      shortLabel: 'Akun',
      icon: KeyRound,
      badgeCount: accounts.filter((a) => !a.isActivated).length,
    },
  ];

  const filteredSantri = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return scopedSantri;
    return scopedSantri.filter(
      (s) =>
        (s.nama ?? '').toLowerCase().includes(q) ||
        (s.nis ?? '').includes(q) ||
        (s.asrama ?? '').toLowerCase().includes(q)
    );
  }, [scopedSantri, searchQuery]);

  const asatidzStaffList = useMemo(
    () => staff.filter((st) => isAsatidzStaff(st)),
    [staff]
  );

  const pengurusPengasuhStaffList = useMemo(
    () => staff.filter((st) => isPengurusPengasuhStaff(st)),
    [staff]
  );

  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const baseList =
      monitorTab === 'asatidz' ? asatidzStaffList : pengurusPengasuhStaffList;
    if (!q) return baseList;
    return baseList.filter((st) => {
      const nama = (st.nama ?? '').toLowerCase();
      const nip = (st.nip ?? '').toLowerCase();
      const jabatan = (st.jabatan ?? '').toLowerCase();
      const bidang = (st.bidang ?? '').toLowerCase();
      const bidangPengurus = (st.bidangPengurus ?? '').toLowerCase();
      const kelasDiampu = (st.kelasDiampu ?? '').toLowerCase();
      return (
        nama.includes(q) ||
        nip.includes(q) ||
        jabatan.includes(q) ||
        bidang.includes(q) ||
        bidangPengurus.includes(q) ||
        kelasDiampu.includes(q)
      );
    });
  }, [monitorTab, asatidzStaffList, pengurusPengasuhStaffList, searchQuery]);

  const handleCreatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      await apiRequest('/api/kebijakan', {
        method: 'POST',
        body: {
          judul: policyJudul,
          bidang: policyBidang,
          ringkasan: policyRingkasan,
          status: policyStatus,
        },
      });
      setPolicyModalOpen(false);
      setPolicyJudul('');
      setPolicyRingkasan('');
      await loadData();
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleTogglePolicyStatus = async (
    id: string,
    nextStatus: KebijakanRecord['status']
  ) => {
    await apiRequest(`/api/kebijakan/${id}`, {
      method: 'PATCH',
      body: { status: nextStatus },
    });
    await loadData();
  };

  const handleAddJadwal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kegiatan.trim()) return;
    setSavingJadwal(true);
    setNotice(null);
    try {
      await apiRequest('/api/jadwal-harian', {
        method: 'POST',
        body: {
          waktuMulai,
          waktuSelesai,
          kegiatan: kegiatan.trim(),
          bagian,
          lokasi: lokasi.trim() || 'Lingkungan Pondok',
          penanggungJawab: pj.trim() || user.nama,
        },
      });
      setKegiatan('');
      await loadData();
      setNotice('Jadwal harian pesantren berhasil ditambahkan.');
    } finally {
      setSavingJadwal(false);
    }
  };

  const handleDeleteJadwal = async (id: string) => {
    await apiRequest(`/api/jadwal-harian/${id}`, { method: 'DELETE' });
    await loadData();
    setNotice('Jadwal harian telah dihapus.');
  };

  const handleExportReportCsv = () => {
    if (reportTab === 'keuangan') {
      if (kasUtamaVisible) {
        downloadCsvFile(
          `Laporan-Keuangan-DewanPengasuh-${new Date().toISOString().slice(0, 10)}.csv`,
          ['Tanggal', 'Jenis', 'Kategori', 'Keterangan', 'Nominal (Rp)', 'Pencatat'],
          kas.map((k) => [
            k.tanggal,
            k.jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran',
            k.kategori,
            k.keterangan,
            k.nominal,
            k.dicatatOleh,
          ])
        );
      } else {
        downloadCsvFile(
          `Laporan-KasSantri-${kasSantriPeriode}.csv`,
          ['Santri', 'NIS', 'Asrama', 'Periode', 'Nominal', 'Status', 'Tanggal Setor', 'Pencatat'],
          (kasSantriData?.records ?? []).map((r) => [
            r.namaSantri,
            r.nisSantri,
            r.asrama,
            r.periode,
            r.nominal,
            r.status,
            r.tanggalSetor ?? '-',
            r.dicatatOleh ?? '-',
          ])
        );
      }
    } else if (reportTab === 'keamanan') {
      downloadCsvFile(
        `Laporan-Kedisiplinan-${selectedKomplek}-${new Date().toISOString().slice(0, 10)}.csv`,
        ['Tanggal', 'Santri', 'Jenis', 'Kategori', 'Poin', 'Keterangan', 'Petugas'],
        scopedKedisiplinan.map((d) => [
          d.tanggal,
          d.namaSantri,
          d.jenis,
          d.kategori,
          d.poin,
          d.keterangan,
          d.petugas,
        ])
      );
    } else {
      downloadCsvFile(
        `Laporan-Pendidikan-${selectedKomplek}-${new Date().toISOString().slice(0, 10)}.csv`,
        ['Tanggal', 'Kelas', 'Materi', 'Hadir', 'Total Santri', 'Kendala', 'Rekomendasi', 'Ustadz'],
        laporanBelajar.map((lp) => [
          lp.tanggal,
          lp.namaKelas,
          lp.materi,
          lp.jumlahHadir,
          lp.totalSantri,
          lp.kendala,
          lp.rekomendasi,
          lp.ustadzNama,
        ])
      );
    }
    setNotice('File Excel/CSV Laporan Terpadu berhasil diunduh.');
  };

  const lunasCount = scopedTagihan.filter((t) => t.status === 'lunas').length;
  const kepatuhanSpp =
    scopedTagihan.length > 0 ? Math.round((lunasCount / scopedTagihan.length) * 100) : 100;
  const scopedIzinTerlambat = scopedPerizinan.filter(
    (p) => p.status === 'kembali_terlambat'
  ).length;
  const scopedRataNilai =
    scopedNilai.length > 0
      ? Math.round(
          (scopedNilai.reduce((acc, n) => acc + n.nilaiAkhir, 0) / scopedNilai.length) * 10
        ) / 10
      : (metrics?.rataNilai ?? 0);

  const pengasuhActivityStats = useMemo<StaffActivityStat[]>(() => {
    const ym = getJakartaPeriodeNow();
    const laporanBulanIni = laporanBelajar.filter((lp) => (lp.tanggal ?? '').startsWith(ym)).length;
    const kebijakanAktif = kebijakan.filter((kb) => kb.status === 'berlaku').length;
    return [
      {
        label: 'Laporan Belajar Masuk',
        value: laporanBulanIni,
        detail: `${laporanBelajar.length} total laporan asatidz`,
      },
      {
        label: 'Kebijakan Aktif',
        value: kebijakanAktif,
        detail: `${kebijakan.filter((kb) => kb.status === 'dalam_tinjauan').length} dalam tinjauan`,
      },
      {
        label: 'Kepatuhan SPP',
        value: `${kepatuhanSpp}%`,
        detail: `${lunasCount}/${scopedTagihan.length} tagihan lunas`,
      },
      {
        label: 'Santri Terpantau',
        value: scopedSantri.filter((s) => s.status === 'aktif').length,
        detail: `${staff.length} staf aktif`,
      },
    ];
  }, [laporanBelajar, kebijakan, kepatuhanSpp, lunasCount, scopedTagihan.length, scopedSantri, staff.length]);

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
      {error && (
        <div className="mb-6 p-4 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-sm text-[#991B1B] dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <div className="space-y-5">
          {section !== 'ringkasan' && (
            <BackToBerandaButton
              onClick={() => {
                setNotice(null);
                setSection('ringkasan');
              }}
            />
          )}

          {/* SECTION 1: BERANDA DEWAN PENGASUH */}
          {section === 'ringkasan' && metrics && (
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
                            {(user.nama || 'DP')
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
                            ? 'Dewan Pengasuh'
                            : user.jabatan || 'Dewan Pengasuh'}
                        </div>
                        <h1 className="font-display text-lg sm:text-xl font-bold text-white leading-snug mt-0.5 truncate">
                          {user.nama}
                        </h1>
                        <p className="text-xs text-[#D6ECE2] mt-0.5 leading-snug">
                          {user.unit} · ID{' '}
                          <span className="font-mono font-semibold text-white">
                            {user.kodeIdentitas}
                          </span>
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

                {/* Floating Summary Card (2 Baris Ringkas) */}
                <div className="-mt-5 relative z-10 mx-2 sm:mx-4 rounded-2xl bg-[#FAFDFB] dark:bg-[#0D201A] shadow-md light-card-shadow border border-[#D3E2DA] dark:border-[#1E3B31] p-2.5 sm:p-3.5 space-y-2">
                  {/* Baris 1: Info Santri & Kas */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300 truncate">
                        Santri di Pondok
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold leading-tight text-[#0B3D2E] dark:text-emerald-200 tabular-nums mt-0.5">
                        {scopedPemantauanPulang?.diPesantren ??
                          scopedSantri.filter((s) => s.status === 'aktif').length}{' '}
                        Santri
                      </div>
                    </div>
                    <div className="min-w-0 border-l border-slate-200/80 dark:border-white/10 pl-2.5 sm:pl-4">
                      <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300 truncate">
                        {kasUtamaVisible
                          ? 'Kepatuhan Syahriah'
                          : `Kas Santri (${kasSantriPeriode})`}
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold leading-tight text-[#9A721A] dark:text-[#E8C55A] tabular-nums mt-0.5">
                        {kasUtamaVisible
                          ? `${kepatuhanSpp}% (${lunasCount}/${scopedTagihan.length})`
                          : `${kasSantriData?.summary.lunasCount ?? 0}/${kasSantriData?.summary.totalSantriAktif ?? 0} Lunas`}
                      </div>
                    </div>
                  </div>

                  {/* Baris 2: Filter Komplek & Tombol Rekap Sejajar */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-white/10">
                    <div className="inline-flex items-center gap-0.5 rounded-full bg-[#EDF3F0] dark:bg-[#10261F] p-0.5 shrink-0">
                      {(['Semua', 'Putra', 'Putri'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setSelectedKomplek(mode)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            selectedKomplek === mode
                              ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                              : 'text-[#526B61] dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]'
                          }`}
                        >
                          {mode === 'Semua' ? 'Semua' : mode}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setSection('rekap_santri')}
                      className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-[11px] font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap shadow-xs"
                    >
                      <ClipboardList className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
                      <span>Rekap Per Santri</span>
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
                portalRole="dewan_pengasuh"
                onManageTicker={
                  canUserManageTicker(user) ? () => setTickerManagerOpen(true) : undefined
                }
              />

              {/* Grid Ikon Aplikasi Pastel (Semua Perangkat: HP, Tablet, Desktop) */}
              <div
                className="light-quick-panel grid grid-cols-3 sm:grid-cols-6 gap-2.5 sm:gap-3"
                aria-label="Pintasan Cepat Dewan Pengasuh"
              >
                {[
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
                  {
                    label: 'Rekap Santri',
                    icon: ClipboardList,
                    tint: 'bg-emerald-50 dark:bg-emerald-950/50 text-[#0B3D2E] dark:text-emerald-200 ring-1 ring-emerald-200/70',
                    target: 'rekap_santri',
                  },
                  {
                    label: 'Santri & SDM',
                    icon: Users,
                    tint: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 ring-1 ring-indigo-200/70',
                    target: 'monitoring',
                  },
                  {
                    label: 'Laporan',
                    icon: BarChart3,
                    tint: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 ring-1 ring-sky-200/70',
                    target: 'laporan',
                  },
                  {
                    label: 'Kebijakan',
                    icon: FileCheck2,
                    tint: 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 ring-1 ring-purple-200/70',
                    target: 'kebijakan',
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

              {/* Primary KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <SantriCountDrilldownCard
                  user={user}
                  santriList={santri}
                  activeKomplek={selectedKomplek}
                  onChangeKomplek={setSelectedKomplek}
                />
                <MetricTile
                  label="Asatidz & Pengurus"
                  value={metrics.totalAsatidz + metrics.totalPengurus}
                  detail={`${metrics.totalAsatidz} Asatidz · ${metrics.totalPengurus} Pengurus`}
                  accent="blue"
                  icon={Users}
                  onClick={() => {
                    setMonitorTab('asatidz');
                    setSection('monitoring');
                  }}
                />
                <MetricTile
                  label="Hadir & Nilai"
                  value={`${metrics.persentaseHadir}%`}
                  detail={`Rata nilai ${scopedRataNilai}`}
                  accent="teal"
                  icon={BarChart3}
                  onClick={() => {
                    setReportTab('pendidikan');
                    setSection('laporan');
                  }}
                />
                {kasUtamaVisible ? (
                  <MetricTile
                    label="Saldo Kas Utama"
                    value={formatRupiah(metrics.saldoKas ?? 0)}
                    detail={`SPP ${kepatuhanSpp}% · Kas Santri ${formatRupiah(kasSantriData?.summary.totalTerkumpul ?? 0)}`}
                    accent="amber"
                    icon={Wallet}
                    onClick={() => {
                      setReportTab('keuangan');
                      setSection('laporan');
                    }}
                  />
                ) : (
                  <MetricTile
                    label="Kas Santri (Rp 10rb)"
                    value={formatRupiah(kasSantriData?.summary.totalTerkumpul ?? 0)}
                    detail={`${kasSantriData?.summary.lunasCount ?? 0}/${kasSantriData?.summary.totalSantriAktif ?? 0} lunas bln ini`}
                    accent="amber"
                    icon={Wallet}
                    onClick={() => {
                      setReportTab('keuangan');
                      setSection('laporan');
                    }}
                  />
                )}
              </div>

              {(liburanData?.config.statusEfektif === 'aktif' ||
                (scopedPemantauanPulang?.belumKembaliSesuaiJadwal ?? 0) > 0 ||
                kebijakan.some((k) => k.status === 'dalam_tinjauan')) && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-gradient-to-r from-amber-50/90 dark:from-amber-950/40 to-emerald-50/60 dark:to-emerald-950/40 px-4 py-3">
                  <div className="text-xs font-medium text-[#14241E] dark:text-slate-100">
                    {scopedPemantauanPulang &&
                    scopedPemantauanPulang.belumKembaliSesuaiJadwal > 0
                      ? `${scopedPemantauanPulang.belumKembaliSesuaiJadwal} santri belum kembali sesuai jadwal izin.`
                      : kebijakan.some((k) => k.status === 'dalam_tinjauan')
                      ? `${kebijakan.filter((k) => k.status === 'dalam_tinjauan').length} kebijakan menunggu tinjauan & pengesahan Dewan.`
                      : `${liburanData?.config.namaPeriode ?? 'Mode Liburan'} aktif · ${liburanData?.ringkasan.persentasePelaksanaan ?? 0}% pelaksanaan kegiatan.`}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSection(
                        scopedPemantauanPulang &&
                          scopedPemantauanPulang.belumKembaliSesuaiJadwal > 0
                          ? 'pemantauan_pulang'
                          : kebijakan.some((k) => k.status === 'dalam_tinjauan')
                          ? 'kebijakan'
                          : 'mode_liburan'
                      )
                    }
                    className="text-xs font-bold text-[#0B3D2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer whitespace-nowrap"
                  >
                    Tindak Lanjut →
                  </button>
                </div>
              )}
            </div>
          )}

          {/* PEMANTAUAN SANTRI PULANG */}
          {section === 'pemantauan_pulang' && scopedPemantauanPulang && (
            <div className="space-y-6">
              <PageHeader
                title="Pemantauan Santri Pulang & Izin Keluar"
                subtitle="Ikhtisar keberadaan seluruh santri di pondok, sedang pulang, izin keluar, serta pengawasan santri belum kembali sesuai jadwal."
              />
              <PemantauanSantriPulangModule data={scopedPemantauanPulang} />
            </div>
          )}

          {/* MONITORING KEGIATAN LIBURAN SANTRI */}
          {section === 'mode_liburan' && liburanData && (
            <div className="space-y-6">
              <PageHeader
                title="Monitoring Kegiatan Santri Selama Liburan"
                subtitle="Pengawasan kepatuhan ibadah dan belajar santri di rumah selama masa liburan resmi Pondok Pesantren Al-Hikam Kemayoran."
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
                  const dateSnap = tgl ? readLiburanSnapshot(tgl) : null;
                  if (dateSnap) {
                    latestLiburanDataRef.current = dateSnap.data;
                    setLiburanData(dateSnap.data);
                  }
                  void reloadLiburan(tgl || undefined);
                }}
                onReload={reloadLiburan}
              />
            </div>
          )}

          {/* SECTION 2: MONITORING SANTRI, PENGURUS, ASATIDZ */}
          {section === 'monitoring' && (
            <div className="space-y-6">
              <PageHeader
                title="Monitoring Santri, Pengurus & Asatidz"
                subtitle="Pemantauan data aktif warga pesantren beserta capaian tahfidz, kedisiplinan, dan status tugas SDM."
                action={
                  monitorTab === 'santri' ? (
                    <div className="inline-flex rounded-lg bg-[#EDF3F0] dark:bg-[#10261F] p-1">
                      {(['Semua', 'Putra', 'Putri'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setSelectedKomplek(mode)}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                            selectedKomplek === mode
                              ? 'bg-[#0C3B2E] dark:bg-[#14533E] text-white'
                              : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                          }`}
                        >
                          {mode === 'Semua' ? 'Semua' : `Santri ${mode}`}
                        </button>
                      ))}
                    </div>
                  ) : undefined
                }
              />

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="inline-flex max-w-full overflow-x-auto md:overflow-visible p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg self-start">
                  {[
                    { id: 'santri' as const, label: `Santri (${scopedSantri.length})` },
                    {
                      id: 'asatidz' as const,
                      label: `Asatidz (${asatidzStaffList.length})`,
                    },
                    {
                      id: 'pengurus' as const,
                      label: `Pengurus & Pengasuh (${pengurusPengasuhStaffList.length})`,
                    },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setMonitorTab(tab.id)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        monitorTab === tab.id
                          ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                          : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama, NIS, atau bidang..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
                  />
                </div>
              </div>

              {monitorTab === 'santri' ? (
                <DataPanel noPadding>
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Santri & NIS</th>
                          <th className="py-3 px-4 whitespace-nowrap">Asrama & Kelas</th>
                          <th className="py-3 px-4 whitespace-nowrap">Wali Santri</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Capaian Tahfidz</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Poin Disiplin</th>
                          <th className="py-3 px-4 whitespace-nowrap">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {filteredSantri.map((s) => (
                          <tr key={s.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{s.nama}</div>
                              <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400 tabular-nums">
                                NIS {s.nis} · {s.jenisKelamin} · {s.kotaAsal}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="text-[#14241E] dark:text-slate-100">
                                {s.asrama} · Kamar {s.kamar}
                              </div>
                              <div className="text-[11px] text-[#597067] dark:text-slate-300">
                                {s.jenjang} · {s.namaKelas}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="text-[#14241E] dark:text-slate-100">{s.namaWali}</div>
                              <div className="text-[11px] text-[#647D73] dark:text-slate-400">{s.kontakWali}</div>
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#0C3B2E] dark:text-emerald-200 font-semibold whitespace-nowrap">
                              {(() => {
                                const targetInfo = resolveSantriTargetJuz(s, kelas, jenjangList);
                                return formatCapaianHafalanText(
                                  s.capaianJuz,
                                  targetInfo.targetJuz,
                                  targetInfo.status
                                );
                              })()}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                              {s.poinKedisiplinan}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <StatusIndicator
                                label={
                                  s.status === 'aktif'
                                    ? 'Santri Aktif'
                                    : s.status === 'pendaftar_baru'
                                    ? 'Pendaftar Baru'
                                    : 'Cuti'
                                }
                                tone={
                                  s.status === 'aktif'
                                    ? 'success'
                                    : s.status === 'pendaftar_baru'
                                    ? 'info'
                                    : 'warning'
                                }
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              ) : (
                <DataPanel noPadding>
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Nama & NIP</th>
                          <th className="py-3 px-4 whitespace-nowrap">Jabatan</th>
                          <th className="py-3 px-4 whitespace-nowrap">Bidang / Kelas Diampu</th>
                          <th className="py-3 px-4 whitespace-nowrap">Status Hari Ini</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {filteredStaff.map((st) => (
                          <tr key={st.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{st.nama}</div>
                              <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400">{st.nip}</div>
                            </td>
                            <td className="py-3.5 px-4 text-[#14241E] dark:text-slate-100 font-medium whitespace-nowrap">
                              {st.jabatan}
                            </td>
                            <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">
                              <div>{st.bidang || st.bidangPengurus || '-'}</div>
                              {st.kelasDiampu && (
                                <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                                  {st.kelasDiampu}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <StatusIndicator
                                label={
                                  st.statusKehadiran === 'hadir'
                                    ? 'Hadir Bertugas'
                                    : st.statusKehadiran === 'tugas_luar'
                                    ? 'Tugas Luar'
                                    : 'Izin'
                                }
                                tone={
                                  st.statusKehadiran === 'hadir'
                                    ? 'success'
                                    : st.statusKehadiran === 'tugas_luar'
                                    ? 'info'
                                    : 'warning'
                                }
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              )}
            </div>
          )}

          {/* SECTION 3: LAPORAN PENDIDIKAN, KEAMANAN & KEUANGAN */}
          {section === 'laporan' && metrics && (
            <div className="space-y-6">
              <PageHeader
                title="Laporan Pendidikan, Keamanan & Keuangan"
                subtitle="Rekap eksekutif terverifikasi dari seluruh unit operasional pesantren dengan dukungan ekspor Excel & cetak PDF."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportReportCsv}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-white dark:bg-[#0D201A] hover:bg-[#E5F3EC] dark:hover:bg-[#1B3D32] text-[#0C3B2E] dark:text-emerald-200 text-xs font-semibold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Unduh Excel (.csv)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>Cetak / Simpan PDF</span>
                    </button>
                  </div>
                }
              />

              <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg">
                {[
                  { id: 'pendidikan' as const, label: 'Laporan Pendidikan' },
                  { id: 'keamanan' as const, label: 'Laporan Keamanan' },
                  { id: 'keuangan' as const, label: 'Laporan Keuangan' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setReportTab(tab.id)}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      reportTab === tab.id
                        ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                        : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {reportTab === 'pendidikan' && (
                <div className="space-y-6">
                  <div className={threeCardGridClass}>
                    <MetricTile
                      label="Rata-Rata Nilai Semester"
                      value={scopedRataNilai}
                      detail={`Lihat indikator (${scopedNilai.length} nilai)`}
                      accent="emerald"
                      icon={BarChart3}
                      onClick={() =>
                        pendidikanIndikatorRef.current?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'start',
                        })
                      }
                    />
                    <MetricTile
                      label="Hafalan Terverifikasi"
                      value={scopedHafalan.filter((h) => h.statusVerifikasi === 'terverifikasi').length}
                      detail="Buka monitoring tahfidz santri"
                      accent="blue"
                      onClick={() => {
                        setMonitorTab('santri');
                        setSection('monitoring');
                      }}
                    />
                    <MetricTile
                      label="Laporan Asatidz"
                      value={laporanBelajar.length}
                      detail="Lihat jurnal pembelajaran"
                      accent="amber"
                      onClick={() =>
                        laporanAsatidzRef.current?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'start',
                        })
                      }
                    />
                  </div>

                  <div ref={pendidikanIndikatorRef} className="scroll-mt-4">
                    <DataPanel
                      title="Distribusi Indikator Kunci Pesantren"
                      subtitle="Perbandingan capaian akademik, kedisiplinan izin, dan kepatuhan keuangan."
                    >
                      <div className="space-y-4">
                        <HorizontalBarStat
                          label="Kehadiran Halaqah & Madrasah Diniyah"
                          valueLabel={`${metrics.persentaseHadir}%`}
                          percentage={metrics.persentaseHadir}
                          tone="emerald"
                        />
                        <HorizontalBarStat
                          label="Rata-Rata Nilai Akademik & Tahfidz"
                          valueLabel={`${scopedRataNilai} / 100`}
                          percentage={scopedRataNilai}
                          tone="emerald"
                        />
                        <HorizontalBarStat
                          label="Ketepatan Waktu Kembali Perizinan"
                          valueLabel={`${scopedPerizinan.length - scopedIzinTerlambat} / ${scopedPerizinan.length} izin`}
                          percentage={
                            scopedPerizinan.length > 0
                              ? ((scopedPerizinan.length - scopedIzinTerlambat) /
                                  scopedPerizinan.length) *
                                100
                              : 100
                          }
                          tone="gold"
                        />
                        {kasUtamaVisible && (
                          <HorizontalBarStat
                            label="Kepatuhan Pembayaran Syahriah"
                            valueLabel={`${kepatuhanSpp}%`}
                            percentage={kepatuhanSpp}
                            tone="muted"
                          />
                        )}
                      </div>
                    </DataPanel>
                  </div>

                  <div ref={laporanAsatidzRef} className="scroll-mt-4">
                    <DataPanel
                      title="Laporan Pembelajaran Terbaru dari Asatidz"
                      subtitle="Materi ajar, kehadiran kelas, kendala, dan rekomendasi tindak lanjut."
                      noPadding
                    >
                    <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                      {laporanBelajar.map((lp) => (
                        <div key={lp.id} className="p-5 space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                            <div className="font-display text-sm font-bold text-[#0C3B2E] dark:text-emerald-200">
                              {lp.namaKelas} — {lp.materi}
                            </div>
                            <div className="text-xs text-[#597067] dark:text-slate-300 font-mono tabular-nums">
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
                            Pengajar: {lp.ustadzNama}
                          </div>
                        </div>
                      ))}
                    </div>
                    </DataPanel>
                  </div>
                </div>
              )}

              {reportTab === 'keamanan' && (
                <div className="space-y-6">
                  <div className={threeCardGridClass}>
                    <MetricTile
                      label="Santri Sedang Di Luar"
                      value={computeActiveOutsidePermitStats(scopedPerizinan).aktifCount}
                      detail="Buka pemantauan pulang"
                      accent="amber"
                      onClick={() => setSection('pemantauan_pulang')}
                    />
                    <MetricTile
                      label="Keterlambatan Izin"
                      value={scopedIzinTerlambat}
                      detail="Buka pemantauan terlambat"
                      accent={scopedIzinTerlambat > 0 ? 'danger' : 'emerald'}
                      onClick={() => setSection('pemantauan_pulang')}
                    />
                    <MetricTile
                      label="Verifikasi Manual"
                      value={metrics.verifikasiManualCount}
                      detail="Lihat log kedisiplinan"
                      accent="blue"
                      onClick={() =>
                        logDisiplinRef.current?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'start',
                        })
                      }
                    />
                  </div>

                  <div ref={logDisiplinRef} className="scroll-mt-4">
                    <DataPanel
                      title="Log Kedisiplinan & Apresiasi Santri"
                      noPadding
                    >
                      <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {scopedKedisiplinan.map((d) => (
                          <div
                            key={d.id}
                            className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                          >
                            <div>
                              <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">
                                {d.namaSantri} · {d.kategori}
                              </div>
                              <div className="text-[#4C635A] dark:text-slate-300 mt-0.5">{d.keterangan}</div>
                              <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                                {formatDateId(d.tanggal)} · Petugas: {d.petugas}
                              </div>
                            </div>
                            <div
                              className={`font-mono font-bold tabular-nums shrink-0 ${
                                d.poin >= 0 ? 'text-[#157347] dark:text-emerald-300' : 'text-[#B91C1C] dark:text-rose-300'
                              }`}
                            >
                              {d.poin > 0 ? `+${d.poin}` : d.poin} poin
                            </div>
                          </div>
                        ))}
                      </div>
                    </DataPanel>
                  </div>
                </div>
              )}

              {reportTab === 'keuangan' && (
                <div className="space-y-6">
                  {/* Kas Khusus Santri (Rp 10.000 / bulan) — Selalu Terbuka untuk Dewan Pengasuh */}
                  <div className="space-y-4">
                    <div className={threeCardGridClass}>
                      <MetricTile
                        label="Total Kas Santri Terkumpul"
                        value={formatRupiah(kasSantriData?.summary.totalTerkumpul ?? 0)}
                        detail="Akumulasi seluruh bulan"
                        accent="emerald"
                        icon={Wallet}
                      />
                      <MetricTile
                        label={`Periode ${kasSantriPeriode}`}
                        value={formatRupiah(kasSantriData?.summary.saldoPeriodeIni ?? 0)}
                        detail="Iuran wajib Rp 10.000 / bulan"
                        accent="amber"
                        icon={CheckCircle2}
                      />
                      <MetricTile
                        label="Santri Lunas Bulan Ini"
                        value={`${kasSantriData?.summary.lunasCount ?? 0} / ${kasSantriData?.summary.totalSantriAktif ?? 0}`}
                        detail={`${kasSantriData?.summary.belumBayarCount ?? 0} belum menyetor`}
                        accent="teal"
                        icon={Users}
                      />
                    </div>

                    <DataPanel
                      title={`Pemantauan Kas Khusus Santri · Periode ${kasSantriPeriode}`}
                      subtitle="Rekap iuran Kas Santri Rp 10.000 / bulan (Read-Only untuk pengawasan Dewan Pengasuh)."
                      action={
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="month"
                            value={kasSantriPeriode}
                            onChange={(e) => {
                              const next = e.target.value;
                              if (/^\d{4}-\d{2}$/.test(next)) setKasSantriPeriode(next);
                            }}
                            className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                          />
                          <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                            {(
                              [
                                { id: 'semua', label: 'Semua' },
                                { id: 'lunas', label: 'Lunas' },
                                { id: 'belum_bayar', label: 'Belum' },
                              ] as const
                            ).map((f) => (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => setKasSantriFilter(f.id)}
                                className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                                  kasSantriFilter === f.id
                                    ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                                    : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                                }`}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      }
                      noPadding
                    >
                      <div className="p-3 border-b border-slate-100 dark:border-[#19332A]">
                        <div className="relative max-w-sm">
                          <Search className="w-4 h-4 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="search"
                            value={kasSantriSearch}
                            onChange={(e) => setKasSantriSearch(e.target.value)}
                            placeholder="Cari nama, NIS, atau asrama santri..."
                            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                          />
                        </div>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                              <th className="py-3 px-4">Santri &amp; NIS</th>
                              <th className="py-3 px-4">Asrama</th>
                              <th className="py-3 px-4 text-right">Nominal</th>
                              <th className="py-3 px-4">Status</th>
                              <th className="py-3 px-4">Tanggal &amp; Pencatat</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                            {(kasSantriData?.records ?? [])
                              .filter((rec) => {
                                if (selectedKomplek !== 'Semua' && !scopedSantriIds.has(rec.santriId)) {
                                  return false;
                                }
                                if (kasSantriFilter !== 'semua' && rec.status !== kasSantriFilter) {
                                  return false;
                                }
                                const q = kasSantriSearch.trim().toLowerCase();
                                if (!q) return true;
                                return (
                                  (rec.namaSantri ?? '').toLowerCase().includes(q) ||
                                  (rec.nisSantri ?? '').includes(q) ||
                                  (rec.asrama ?? '').toLowerCase().includes(q)
                                );
                              })
                              .map((rec) => (
                                <tr key={rec.santriId} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                                  <td className="py-3 px-4">
                                    <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{rec.namaSantri}</div>
                                    <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                                      NIS {rec.nisSantri}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300">{rec.asrama}</td>
                                  <td className="py-3 px-4 text-right font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200">
                                    {formatRupiah(rec.nominal)}
                                  </td>
                                  <td className="py-3 px-4">
                                    <StatusIndicator
                                      label={rec.status === 'lunas' ? 'Lunas' : 'Belum Bayar'}
                                      tone={rec.status === 'lunas' ? 'success' : 'warning'}
                                    />
                                  </td>
                                  <td className="py-3 px-4 text-[#597067] dark:text-slate-300">
                                    {rec.tanggalSetor
                                      ? `${formatDateId(rec.tanggalSetor)} · ${rec.dicatatOleh ?? '-'}`
                                      : '—'}
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    </DataPanel>
                  </div>

                  {/* Kas Utama & Syahriah — Dibatasi Privasi Bendahara Utama */}
                  {kasUtamaVisible ? (
                    <>
                      <div className={threeCardGridClass}>
                        <MetricTile
                          label="Total Pemasukan Kas Utama"
                          value={formatRupiah(metrics.totalPemasukan ?? 0)}
                          detail="Filter pemasukan kas"
                          accent="emerald"
                          icon={Wallet}
                          onClick={() => {
                            setKeuanganKasFilter('pemasukan');
                            mutasiKasRef.current?.scrollIntoView({
                              behavior: 'smooth',
                              block: 'start',
                            });
                          }}
                        />
                        <MetricTile
                          label="Total Pengeluaran Kas Utama"
                          value={formatRupiah(metrics.totalPengeluaran ?? 0)}
                          detail="Filter pengeluaran kas"
                          accent="blue"
                          icon={Wallet}
                          onClick={() => {
                            setKeuanganKasFilter('pengeluaran');
                            mutasiKasRef.current?.scrollIntoView({
                              behavior: 'smooth',
                              block: 'start',
                            });
                          }}
                        />
                        <MetricTile
                          label="Saldo Bersih Kas Utama"
                          value={formatRupiah(metrics.saldoKas ?? 0)}
                          detail="Lihat seluruh mutasi kas"
                          accent="amber"
                          icon={Wallet}
                          onClick={() => {
                            setKeuanganKasFilter('semua');
                            mutasiKasRef.current?.scrollIntoView({
                              behavior: 'smooth',
                              block: 'start',
                            });
                          }}
                        />
                      </div>

                      <div ref={mutasiKasRef} className="scroll-mt-4">
                        <DataPanel
                          title="Mutasi Arus Kas Utama Pesantren"
                          action={
                            <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                              {(
                                [
                                  { id: 'semua', label: 'Semua' },
                                  { id: 'pemasukan', label: 'Pemasukan' },
                                  { id: 'pengeluaran', label: 'Pengeluaran' },
                                ] as const
                              ).map((f) => (
                                <button
                                  key={f.id}
                                  type="button"
                                  onClick={() => setKeuanganKasFilter(f.id)}
                                  className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                                    keuanganKasFilter === f.id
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
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                                  <th className="py-3 px-4">Tanggal</th>
                                  <th className="py-3 px-4">Kategori & Keterangan</th>
                                  <th className="py-3 px-4">Dicatat Oleh</th>
                                  <th className="py-3 px-4 text-right">Nominal</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                                {kas
                                  .filter((k) =>
                                    keuanganKasFilter === 'semua'
                                      ? true
                                      : k.jenis === keuanganKasFilter
                                  )
                                  .map((k) => (
                                    <tr key={k.id}>
                                      <td className="py-3 px-4 font-mono text-[11px] text-[#597067] dark:text-slate-300 whitespace-nowrap">
                                        {formatDateId(k.tanggal)}
                                      </td>
                                      <td className="py-3 px-4">
                                        <div className="font-semibold text-[#14241E] dark:text-slate-100">{k.kategori}</div>
                                        <div className="text-[#597067] dark:text-slate-300">{k.keterangan}</div>
                                      </td>
                                      <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300">{k.dicatatOleh}</td>
                                      <td
                                        className={`py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                                          k.jenis === 'pemasukan'
                                            ? 'text-[#157347] dark:text-emerald-300'
                                            : 'text-[#B91C1C] dark:text-rose-300'
                                        }`}
                                      >
                                        {k.jenis === 'pemasukan' ? '+' : '-'} {formatRupiah(k.nominal)}
                                      </td>
                                    </tr>
                                  ))}
                              </tbody>
                            </table>
                          </div>
                        </DataPanel>
                      </div>
                    </>
                  ) : (
                    <DataPanel title="Rincian Kas Utama & Syahriah Diprivasi">
                      <div className="flex items-start gap-3 text-xs text-[#4C635A] dark:text-slate-300">
                        <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-[#9A721A] dark:text-[#E8C55A] flex items-center justify-center shrink-0">
                          <EyeOff className="w-5 h-5" />
                        </div>
                        <div className="space-y-1">
                          <div className="font-bold text-[#0B3D2E] dark:text-emerald-200 text-sm">
                            Laporan Kas Utama Pesantren saat ini diprivasi oleh Bendahara Utama.
                          </div>
                          <p className="leading-relaxed">
                            Sesuai pengaturan privasi Bendahara Utama, rincian saldo Kas Pondok dan Syahriah disembunyikan dari Portal Dewan Pengasuh. Pemantauan iuran Kas Khusus Santri (Rp 10.000/bulan) tetap tampil lengkap di atas.
                          </p>
                        </div>
                      </div>
                    </DataPanel>
                  )}
                </div>
              )}
            </div>
          )}

          {/* RAPOR & REKAP LAPORAN TERPADU PER SANTRI */}
          {section === 'rekap_santri' && (
            <div className="space-y-6">
              <PageHeader
                title="Rapor & Rekap Laporan Per Santri"
                subtitle="Rekap nilai otomatis per kelas & mapel, sikap, rekap kehadiran & perizinan, review rapor, serta evaluasi terpadu 4 pilar."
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
                  absensi={absensi}
                  perizinan={scopedPerizinan}
                  raporList={raporList}
                  raporConfig={raporConfig}
                  staffList={staff}
                  canEdit={true}
                  onReload={loadData}
                />
              ) : (
                <SantriComprehensiveReport
                  santriList={scopedSantri}
                  kelasList={kelas}
                  absensi={absensi}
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

          {/* JADWAL HARIAN PESANTREN */}
          {section === 'jadwal_harian' && (
            <div className="space-y-6">
              <PageHeader
                title="Manajemen Jadwal Harian Pesantren"
                subtitle="Susunan jadwal harian santri yang menjadi acuan otomatis pada Portal Santri dan Kartu Aktivitas Real-Time Wali."
              />

              <DataPanel
                title="Tambah Agenda Jadwal Harian"
                subtitle="Perubahan langsung tersinkron ke seluruh portal warga pesantren."
              >
                <form onSubmit={handleAddJadwal} className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                      Jam Mulai
                    </label>
                    <input
                      type="time"
                      required
                      value={waktuMulai}
                      onChange={(e) => setWaktuMulai(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                      Jam Selesai
                    </label>
                    <input
                      type="time"
                      required
                      value={waktuSelesai}
                      onChange={(e) => setWaktuSelesai(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                      Nama Kegiatan
                    </label>
                    <input
                      type="text"
                      required
                      value={kegiatan}
                      onChange={(e) => setKegiatan(e.target.value)}
                      placeholder="Contoh: Kajian Kitab Kuning & Sorogan"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                      Sesi Waktu
                    </label>
                    <select
                      value={bagian}
                      onChange={(e) => setBagian(e.target.value as JadwalHarianItem['bagian'])}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                    >
                      <option value="Pagi">Pagi</option>
                      <option value="Siang">Siang</option>
                      <option value="Sore">Sore</option>
                      <option value="Malam">Malam</option>
                    </select>
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={savingJadwal}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>{savingJadwal ? 'Menyimpan...' : 'Simpan'}</span>
                    </button>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                      Lokasi Kegiatan
                    </label>
                    <input
                      type="text"
                      value={lokasi}
                      onChange={(e) => setLokasi(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                      Penanggung Jawab
                    </label>
                    <input
                      type="text"
                      value={pj}
                      onChange={(e) => setPj(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                    />
                  </div>
                </form>
              </DataPanel>

              <DataPanel title="Daftar Jadwal Harian Santri" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4">Waktu (WIB)</th>
                        <th className="py-3 px-4">Sesi</th>
                        <th className="py-3 px-4">Agenda Kegiatan</th>
                        <th className="py-3 px-4">Lokasi &amp; Penanggung Jawab</th>
                        <th className="py-3 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                      {jadwalHarian.map((j) => (
                        <tr key={j.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                          <td className="py-3 px-4 font-mono font-bold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                            {j.waktuMulai} – {j.waktuSelesai}
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded-full bg-[#EDF3F0] dark:bg-[#10261F] text-[#0C3B2E] dark:text-emerald-200 font-semibold text-[11px]">
                              {j.bagian}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#14241E] dark:text-slate-100">{j.kegiatan}</td>
                          <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300">
                            {j.lokasi} · <span className="text-[#647D73] dark:text-slate-400">{j.penanggungJawab}</span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteJadwal(j.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5C5C5] dark:border-rose-800/60 text-[#B91C1C] dark:text-rose-300 hover:bg-[#FEF2F2] dark:hover:bg-rose-950/60 text-[11px] font-medium cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Hapus
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>
            </div>
          )}

          {/* SECTION 4: PENGAWASAN KEBIJAKAN PESANTREN */}
          {section === 'kebijakan' && (
            <div className="space-y-6">
              <PageHeader
                title="Pengawasan Kebijakan Pesantren"
                subtitle="Penetapan, peninjauan, dan pengesahan pedoman resmi Pondok Pesantren Al-Hikam Kemayoran."
                action={
                  <button
                    type="button"
                    onClick={() => setPolicyModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                    <span>Terbitkan Kebijakan</span>
                  </button>
                }
              />

              <DataPanel noPadding>
                {kebijakan.length === 0 ? (
                  <EmptyState
                    title="Belum ada dokumen kebijakan"
                    description="Terbitkan pedoman kebijakan pesantren baru untuk mengawasi pelaksanaan operasional."
                  />
                ) : (
                  <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                    {kebijakan.map((kb) => (
                      <div
                        key={kb.id}
                        className="p-5 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4"
                      >
                        <div className="space-y-1.5 max-w-3xl">
                          <div className="text-xs text-[#597067] dark:text-slate-300 font-mono">
                            {kb.nomorSurat} · {kb.bidang} · Efektif {formatDateId(kb.tanggalEfektif)}
                          </div>
                          <h3 className="font-display text-base font-bold text-[#0C3B2E] dark:text-emerald-200">
                            {kb.judul}
                          </h3>
                          <p className="text-xs sm:text-sm text-[#4C635A] dark:text-slate-300 leading-relaxed">
                            {kb.ringkasan}
                          </p>
                          <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                            Disahkan oleh: {kb.disahkanOleh}
                          </div>
                        </div>

                        <div className="flex flex-row lg:flex-col items-center lg:items-end justify-between gap-2 shrink-0">
                          <StatusIndicator
                            label={
                              kb.status === 'berlaku'
                                ? 'Berlaku Aktif'
                                : kb.status === 'dalam_tinjauan'
                                ? 'Dalam Tinjauan'
                                : 'Arsip'
                            }
                            tone={
                              kb.status === 'berlaku'
                                ? 'success'
                                : kb.status === 'dalam_tinjauan'
                                ? 'warning'
                                : 'neutral'
                            }
                          />
                          <div className="flex items-center gap-2">
                            {kb.status !== 'berlaku' && (
                              <button
                                type="button"
                                onClick={() => handleTogglePolicyStatus(kb.id, 'berlaku')}
                                className="px-3 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] text-white text-[11px] font-semibold hover:bg-[#134E3D] cursor-pointer"
                              >
                                Sahkan Berlaku
                              </button>
                            )}
                            {kb.status === 'berlaku' && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleTogglePolicyStatus(kb.id, 'dalam_tinjauan')
                                }
                                className="px-3 py-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[#4C635A] dark:text-slate-300 text-[11px] font-medium hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
                              >
                                Tinjau Ulang
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </DataPanel>
            </div>
          )}

          {/* SECTION 5: MANAJEMEN AKUN & AUDIT KEAMANAN */}
          {section === 'manajemen_akun' && (
            <ManajemenAkunModule
              currentUser={user}
              accounts={accounts}
              auditLogs={auditLogs}
              santriList={santri}
              onReload={loadData}
            />
          )}

          {/* SECTION 6: AKUN SAYA */}
          {section === 'akun' && (
            <AkunModule
              user={user}
              onUserUpdated={onUserUpdated}
              mataPelajaranList={mataPelajaranList}
              staffActivityStats={pengasuhActivityStats}
              onLogout={onLogout}
            />
          )}
        </div>
      )}

      {/* Modal Tambah Kebijakan */}
      <Modal
        open={policyModalOpen}
        onClose={() => setPolicyModalOpen(false)}
        title="Terbitkan Kebijakan Pesantren"
        subtitle="Surat keputusan kebijakan tercatat langsung di bawah kewenangan Dewan Pengasuh."
      >
        <form onSubmit={handleCreatePolicy} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Judul Kebijakan
            </label>
            <input
              type="text"
              required
              value={policyJudul}
              onChange={(e) => setPolicyJudul(e.target.value)}
              placeholder="Contoh: Pedoman Penjemputan Santri Libur Semester"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Bidang Kebijakan
              </label>
              <select
                value={policyBidang}
                onChange={(e) =>
                  setPolicyBidang(e.target.value as KebijakanRecord['bidang'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="Pendidikan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Pendidikan</option>
                <option value="Keamanan & Perizinan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Keamanan &amp; Perizinan</option>
                <option value="Keuangan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Keuangan</option>
                <option value="Kesantrian" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Kesantrian</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Status Awal
              </label>
              <select
                value={policyStatus}
                onChange={(e) =>
                  setPolicyStatus(e.target.value as KebijakanRecord['status'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="berlaku" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Langsung Berlaku</option>
                <option value="dalam_tinjauan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Dalam Tinjauan</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Ringkasan & Ketentuan Pokok
            </label>
            <textarea
              rows={3}
              required
              value={policyRingkasan}
              onChange={(e) => setPolicyRingkasan(e.target.value)}
              placeholder="Tuliskan inti kebijakan dan ruang lingkup pengawasannya..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPolicyModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#4C635A] dark:text-slate-300 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingPolicy}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer disabled:opacity-60"
            >
              {savingPolicy ? 'Menyimpan...' : 'Simpan Kebijakan'}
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
          onSaved={(next) => {
            setTickerConfig(next);
            setNotice('Teks Berjalan & Mutiara Hikmah berhasil diperbarui untuk seluruh portal.');
          }}
        />
      )}
    </PortalShell>
  );
}