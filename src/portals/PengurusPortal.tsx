import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookOpenCheck,
  CalendarRange,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  DoorOpen,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Home,
  KeyRound,
  LayoutDashboard,
  Lock,
  Pencil,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { computeActiveOutsidePermitStats } from '../shared/relations';
import {
  PENGURUS_BIDANG_OPTIONS,
  PENGURUS_TASK_DESCRIPTIONS,
  PENGURUS_TASK_LABELS,
  PENGURUS_TASK_OPTIONS,
  STAFF_RANAH_LABELS,
  STAFF_RANAH_OPTIONS,
  extractValidPengurusTasks,
  getStaffRanahList,
  hasBendaharaKasSantriAuthority,
  hasBendaharaUtamaAuthority,
  isAdminPembantuActor,
  isTrueSuperadminAccount,
  resolveStaffGolongan,
  userHasRole,
  type AbsensiRecord,
  type AdminAccountView,
  type AuditLogRecord,
  type DaerahAsramaRecord,
  type HafalanRecord,
  type JadwalHarianItem,
  type JadwalPelajaranItem,
  type JenjangRecord,
  type KamarAsramaRecord,
  type KasRecord,
  type KasSantriRecord,
  type KedisiplinanRecord,
  type KelasRecord,
  type KeuanganPrivacyConfig,
  type MataPelajaranRecord,
  type MonitoringLiburanResponse,
  type NilaiRecord,
  type PemantauanPulangSummary,
  type PengumumanRecord,
  type PengumumanTargetRole,
  type PengumumanTtlOption,
  type PengurusTask,
  type PerizinanRecord,
  type RaporConfig,
  type RaporSantriRecord,
  type SantriRecord,
  type StaffRanah,
  type StaffRecord,
  type TagihanRecord,
  type TickerConfig,
  type UserAccount,
} from '../shared/types';
import { JadwalHariIniTickerCard } from '../components/shared/JadwalHariIniTickerCard';
import { NotificationBellModal } from '../components/shared/NotificationBellModal';
import { canUserManageTicker, TickerManagerModal } from '../components/shared/TickerManagerModal';
import { apiRequest } from '../lib/api';
import {
  mergeLiburanMonitoringResponses,
  readLiburanSnapshot,
  reconcileIncomingLiburanData,
} from '../lib/liburanSnapshotStorage';
import { REALTIME_SYNC_EVENT } from '../lib/portalBackend';
import { formatDateId, formatRupiah } from '../lib/format';
import {
  ModalSuspenseFallback,
  PortalSuspenseFallback,
  usePortalSwrCache,
} from '../lib/portalSwrCache';
import {
  ANNOUNCEMENT_TARGET_LINE_OPTIONS,
  ANNOUNCEMENT_TTL_OPTIONS,
  formatAnnouncementTargetLabel,
  formatAnnouncementTtlLabel,
  isAnnouncementExpired,
  isAnnouncementExpiringSoon,
  pruneExpiredAnnouncements,
  resolveAnnouncementTargetRoles,
  useNotificationInbox,
} from '../lib/notificationsRead';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { useAdaptiveLayout } from '../hooks/useAdaptiveLayout';
import { AkunModule, type StaffActivityStat } from '../components/account/AkunModule';
import { PerizinanSecurityModule } from '../components/security/PerizinanSecurityModule';
import { PemantauanSantriPulangModule } from '../components/pemantauan/PemantauanSantriPulangModule';
import { TargetHafalanManager } from '../components/hafalan/TargetHafalanManager';
import { getJakartaTimePartsFromEpoch } from '../components/liburan/liburanTimeValidation';
import type { BulkImportSummary, MasterManagerTab } from '../components/master/KelasAsramaManager';

const MonitoringLiburanModule = lazy(() =>
  import('../components/liburan/MonitoringLiburanModule').then((m) => ({
    default: m.MonitoringLiburanModule,
  }))
);
const ManajemenAkunModule = lazy(() =>
  import('../components/admin/ManajemenAkunModule').then((m) => ({
    default: m.ManajemenAkunModule,
  }))
);
const LaporanJadwalTerpaduModule = lazy(() =>
  import('../components/reports/LaporanJadwalTerpaduModule').then((m) => ({
    default: m.LaporanJadwalTerpaduModule,
  }))
);
const SantriComprehensiveReport = lazy(() =>
  import('../components/reports/SantriComprehensiveReport').then((m) => ({
    default: m.SantriComprehensiveReport,
  }))
);
const RaporSantriModule = lazy(() =>
  import('../components/reports/RaporSantriModule').then((m) => ({
    default: m.RaporSantriModule,
  }))
);
const PsbRegistrationModule = lazy(() =>
  import('../components/psb/PsbRegistrationModule').then((m) => ({
    default: m.PsbRegistrationModule,
  }))
);
const EditSantriModal = lazy(() =>
  import('../components/santri/EditSantriModal').then((m) => ({
    default: m.EditSantriModal,
  }))
);
const KelasAsramaManager = lazy(() =>
  import('../components/master/KelasAsramaManager').then((m) => ({
    default: m.KelasAsramaManager,
  }))
);
import {
  downloadSantriTemplate,
  exportSantriSpreadsheet,
  parseSantriImportFile,
} from '../lib/spreadsheet';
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

function getSantriInitials(nama?: string | null): string {
  const parts = (nama ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  const single = parts[0] ?? '';
  return single.slice(0, 2).toUpperCase() || 'SN';
}

function SantriTableAvatar({ santri }: { santri: SantriRecord }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [santri.fotoUrl]);

  if (santri.fotoUrl && !imgFailed) {
    return (
      <img
        src={santri.fotoUrl}
        alt={santri.nama}
        onError={() => setImgFailed(true)}
        className="w-9 h-9 rounded-full object-cover border border-[#D4AF37]/60 shrink-0"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="w-9 h-9 rounded-full shrink-0 bg-[#0B3D2E]/10 dark:bg-emerald-950/60 border border-[#D4AF37]/60 text-[#0B3D2E] dark:text-emerald-200 font-bold text-xs flex items-center justify-center"
    >
      {getSantriInitials(santri.nama)}
    </div>
  );
}

function resolvePengurusRbac(user: UserAccount) {
  const isSuperadminPreview =
    isTrueSuperadminAccount(user) ||
    userHasRole(user, 'superadmin') ||
    user.kodeIdentitas === 'SA-001' ||
    user.id === 'usr-superadmin-01';
  const isAdminPembantu = isAdminPembantuActor(user);
  const canManageAsatidz = isSuperadminPreview || isAdminPembantu;
  const explicitTasks = extractValidPengurusTasks(user.pengurusTasks);

  // Kompatibilitas mundur: akun Pengurus lama tanpa pengurusTasks mendapat akses operasional umum default,
  // namun wewenang Keuangan/Kas tetap dibatasi khusus untuk Superadmin atau Bendahara.
  if (isSuperadminPreview || explicitTasks.length === 0) {
    const legacyCanKasUtama = isSuperadminPreview || hasBendaharaUtamaAuthority(user);
    const legacyCanKasSantri = isSuperadminPreview || hasBendaharaKasSantriAuthority(user);
    const legacyAllowedSections = new Set([
      'ringkasan',
      'pemantauan_pulang',
      'mode_liburan',
      'perizinan',
      'santri',
      'psb',
      'keamanan',
      'manajemen_akun',
      'rekap_santri',
      'laporan_jadwal',
      'pengumuman',
    ]);
    if (legacyCanKasUtama || legacyCanKasSantri) {
      legacyAllowedSections.add('keuangan');
    }
    return {
      isSuperadminPreview,
      isAdminPembantu,
      canManageAsatidz,
      isDefaultFullAccess: !isSuperadminPreview,
      activeTasks: [...PENGURUS_TASK_OPTIONS] as PengurusTask[],
      bidangLabel:
        user.bidangPengurus ||
        (isSuperadminPreview
          ? 'Akses Penuh Superadmin'
          : isAdminPembantu
          ? 'Pengurus · Admin Pembantu (SDM Putri)'
          : 'Pengurus Umum (Akses Operasional Default)'),
      canKeamanan: true,
      canKesantrian: true,
      canKasUtama: legacyCanKasUtama,
      canKasSantri: legacyCanKasSantri,
      canPsbAdmin: true,
      canUmum: true,
      allowedSections: legacyAllowedSections,
    };
  }

  const canKeamanan = explicitTasks.includes('keamanan_gerbang');
  const canKesantrian = explicitTasks.includes('kesantrian_asrama');
  const canKasSantri = hasBendaharaKasSantriAuthority(user);
  const canKasUtama = hasBendaharaUtamaAuthority(user);
  const hasKeuangan = canKasUtama || canKasSantri;
  const canPsbAdmin = explicitTasks.includes('sekretaris_psb');

  const allowedSections = new Set<string>([
    'ringkasan',
    'rekap_santri',
    'laporan_jadwal',
    'pengumuman',
  ]);
  if (canKeamanan) {
    allowedSections.add('pemantauan_pulang');
    allowedSections.add('mode_liburan');
    allowedSections.add('perizinan');
    allowedSections.add('keamanan');
  }
  if (canKesantrian) {
    allowedSections.add('pemantauan_pulang');
    allowedSections.add('perizinan');
    allowedSections.add('keamanan');
  }
  if (hasKeuangan) {
    allowedSections.add('keuangan');
  }
  if (canPsbAdmin) {
    allowedSections.add('santri');
    allowedSections.add('psb');
    allowedSections.add('manajemen_akun');
  }
  if (isAdminPembantu) {
    allowedSections.add('santri');
  }

  const baseBidangLabel =
    user.bidangPengurus ||
    explicitTasks.map((t) => PENGURUS_TASK_LABELS[t]).join(' · ');

  return {
    isSuperadminPreview: false,
    isAdminPembantu,
    canManageAsatidz,
    isDefaultFullAccess: false,
    activeTasks: explicitTasks,
    bidangLabel: isAdminPembantu
      ? `${baseBidangLabel} · Admin Pembantu`
      : baseBidangLabel,
    canKeamanan,
    canKesantrian,
    canKasUtama,
    canKasSantri,
    canPsbAdmin,
    canUmum: true,
    allowedSections,
  };
}

interface PengurusCacheSnapshot {
  santri: SantriRecord[];
  staff: StaffRecord[];
  kelas: KelasRecord[];
  daerahAsrama: DaerahAsramaRecord[];
  kamarAsrama: KamarAsramaRecord[];
  jenjangList: JenjangRecord[];
  mataPelajaranList: MataPelajaranRecord[];
  jadwalPelajaranList: JadwalPelajaranItem[];
  perizinan: PerizinanRecord[];
  kedisiplinan: KedisiplinanRecord[];
  tagihan: TagihanRecord[];
  kas: KasRecord[];
  keuanganConfig: KeuanganPrivacyConfig | null;
  kasSantriData: KasSantriApiResponse | null;
  jadwalHarian: JadwalHarianItem[];
  absensi: AbsensiRecord[];
  nilai: NilaiRecord[];
  hafalan: HafalanRecord[];
  pengumuman: PengumumanRecord[];
  tickerConfig: TickerConfig | null;
  pemantauanPulang: PemantauanPulangSummary | null;
  liburanData: MonitoringLiburanResponse | null;
  selectedLiburanDate: string;
  accounts: AdminAccountView[];
  auditLogs: AuditLogRecord[];
  raporList: RaporSantriRecord[];
  raporConfig: RaporConfig | null;
  overviewStats: {
    persentaseHadir: number;
    rataNilai: number;
  };
}

const PENGURUS_LOCAL_CACHE_PREFIX = 'alhikam_pengurus_cache_v1:';
const PENGURUS_SKELETON_MAX_MS = 1_500;
const PENGURUS_REALTIME_COOLDOWN_MS = 15_000;

function readPengurusLocalCache(cacheKey: string): { data: PengurusCacheSnapshot; timestamp: number; stale: boolean } | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${PENGURUS_LOCAL_CACHE_PREFIX}${cacheKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: PengurusCacheSnapshot; timestamp?: number };
    if (!parsed || !parsed.data || typeof parsed.data !== 'object') return null;
    return {
      data: parsed.data,
      timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : 0,
      stale: true,
    };
  } catch {
    return null;
  }
}

function writePengurusLocalCache(cacheKey: string, data: PengurusCacheSnapshot): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${PENGURUS_LOCAL_CACHE_PREFIX}${cacheKey}`,
      JSON.stringify({ data, timestamp: Date.now() })
    );
  } catch {
    // Abaikan jika kuota localStorage penuh
  }
}

export function PengurusPortal({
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
  const { kpiGridClass, threeCardGridClass } = useAdaptiveLayout(true);
  const swrCache = usePortalSwrCache();
  const [section, setSection] = useState('ringkasan');
  const [selectedKomplek, setSelectedKomplek] = useState<'Putra' | 'Putri' | 'Semua'>(() =>
    resolveUserKomplek(user)
  );
  const [kasSantriPeriode, setKasSantriPeriode] = useState<string>(() => getJakartaPeriodeNow());
  const cacheKey = `pengurus:${user.id}:${kasSantriPeriode}`;
  const initialCache =
    swrCache.getSnapshot<PengurusCacheSnapshot>(cacheKey) ??
    readPengurusLocalCache(cacheKey);

  const [loading, setLoading] = useState(!initialCache);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [avatarImgFailed, setAvatarImgFailed] = useState(false);

  const rbac = useMemo(() => resolvePengurusRbac(user), [user]);

  const primaryHeroBadge = useMemo(() => {
    if (rbac.isSuperadminPreview) {
      return 'Akses Penuh Superadmin';
    }
    const rawJabatan = (user.jabatan || '').trim();
    const normalizedJabatan = rawJabatan.toLowerCase();
    const isGenericOrEmptyJabatan =
      !rawJabatan ||
      rawJabatan === '-' ||
      rawJabatan === '—' ||
      normalizedJabatan === 'pengurus' ||
      normalizedJabatan === 'pengurus pesantren' ||
      normalizedJabatan === 'pengurus pondok' ||
      normalizedJabatan === 'anggota pengurus' ||
      normalizedJabatan.includes('administrator');

    if (!isGenericOrEmptyJabatan) {
      return rawJabatan;
    }

    const rawBidang = (user.bidangPengurus || '').trim();
    if (rawBidang) {
      return rawBidang;
    }

    if (!rbac.isDefaultFullAccess && rbac.activeTasks.length > 0) {
      return PENGURUS_TASK_LABELS[rbac.activeTasks[0]];
    }

    return 'Pengurus Pesantren';
  }, [
    rbac.isSuperadminPreview,
    rbac.isDefaultFullAccess,
    rbac.activeTasks,
    user.jabatan,
    user.bidangPengurus,
  ]);

  const [santri, setSantri] = useState<SantriRecord[]>(() =>
    Array.isArray(initialCache?.data?.santri) ? initialCache.data.santri : []
  );
  const [staff, setStaff] = useState<StaffRecord[]>(() =>
    Array.isArray(initialCache?.data?.staff) ? initialCache.data.staff : []
  );
  const [kelas, setKelas] = useState<KelasRecord[]>(() =>
    Array.isArray(initialCache?.data?.kelas) ? initialCache.data.kelas : []
  );
  const [daerahAsrama, setDaerahAsrama] = useState<DaerahAsramaRecord[]>(() =>
    Array.isArray(initialCache?.data?.daerahAsrama) ? initialCache.data.daerahAsrama : []
  );
  const [kamarAsrama, setKamarAsrama] = useState<KamarAsramaRecord[]>(() =>
    Array.isArray(initialCache?.data?.kamarAsrama) ? initialCache.data.kamarAsrama : []
  );
  const [jenjangList, setJenjangList] = useState<JenjangRecord[]>(() =>
    Array.isArray(initialCache?.data?.jenjangList) ? initialCache.data.jenjangList : []
  );
  const [mataPelajaranList, setMataPelajaranList] = useState<MataPelajaranRecord[]>(() =>
    Array.isArray(initialCache?.data?.mataPelajaranList)
      ? initialCache.data.mataPelajaranList
      : []
  );
  const [jadwalPelajaranList, setJadwalPelajaranList] = useState<JadwalPelajaranItem[]>(() =>
    Array.isArray(initialCache?.data?.jadwalPelajaranList)
      ? initialCache.data.jadwalPelajaranList
      : []
  );
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>(() =>
    Array.isArray(initialCache?.data?.perizinan) ? initialCache.data.perizinan : []
  );
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>(() =>
    Array.isArray(initialCache?.data?.kedisiplinan) ? initialCache.data.kedisiplinan : []
  );
  const [tagihan, setTagihan] = useState<TagihanRecord[]>(() =>
    Array.isArray(initialCache?.data?.tagihan) ? initialCache.data.tagihan : []
  );
  const [kas, setKas] = useState<KasRecord[]>(() =>
    Array.isArray(initialCache?.data?.kas) ? initialCache.data.kas : []
  );
  const [keuanganConfig, setKeuanganConfig] = useState<KeuanganPrivacyConfig | null>(
    () => initialCache?.data?.keuanganConfig ?? null
  );
  const [kasSantriData, setKasSantriData] = useState<KasSantriApiResponse | null>(
    () => initialCache?.data?.kasSantriData ?? null
  );
  const [kasSantriSearch, setKasSantriSearch] = useState('');
  const [kasSantriFilter, setKasSantriFilter] = useState<'semua' | 'lunas' | 'belum_bayar'>('semua');
  const [togglingKasSantriId, setTogglingKasSantriId] = useState<string | null>(null);
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  const [jadwalHarian, setJadwalHarian] = useState<JadwalHarianItem[]>(() =>
    Array.isArray(initialCache?.data?.jadwalHarian) ? initialCache.data.jadwalHarian : []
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
  const [pengumuman, setPengumuman] = useState<PengumumanRecord[]>(() =>
    Array.isArray(initialCache?.data?.pengumuman) ? initialCache.data.pengumuman : []
  );
  const [tickerConfig, setTickerConfig] = useState<TickerConfig | null>(
    () => initialCache?.data?.tickerConfig ?? null
  );
  const [tickerManagerOpen, setTickerManagerOpen] = useState(false);
  const [notifModalOpen, setNotifModalOpen] = useState(false);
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
  const [raporList, setRaporList] = useState<RaporSantriRecord[]>(() =>
    Array.isArray(initialCache?.data?.raporList) ? initialCache.data.raporList : []
  );
  const [raporConfig, setRaporConfig] = useState<RaporConfig | null>(
    () => initialCache?.data?.raporConfig ?? null
  );
  const [rekapSubTab, setRekapSubTab] = useState<'rapor' | 'monitoring'>('rapor');
  const [overviewStats, setOverviewStats] = useState<{
    persentaseHadir: number;
    rataNilai: number;
  }>(() => initialCache?.data?.overviewStats ?? { persentaseHadir: 0, rataNilai: 0 });

  // Search & filters
  const [santriSearch, setSantriSearch] = useState('');
  const [importingSantri, setImportingSantri] = useState(false);
  const santriFileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedSantriIds, setSelectedSantriIds] = useState<string[]>([]);
  const [editSantriTarget, setEditSantriTarget] = useState<SantriRecord | null>(null);
  const [confirmDeleteSantri, setConfirmDeleteSantri] = useState<SantriRecord | null>(null);
  const [confirmBulkDeleteOpen, setConfirmBulkDeleteOpen] = useState(false);
  const [deletingSantri, setDeletingSantri] = useState(false);
  const [targetHafalanModalOpen, setTargetHafalanModalOpen] = useState(false);
  const canViewGeneralAdminTabs =
    rbac.canPsbAdmin || rbac.isDefaultFullAccess || rbac.isSuperadminPreview;
  const [adminTab, setAdminTab] = useState<'santri' | 'staf' | 'wali' | 'kelas_kamar'>(() =>
    !canViewGeneralAdminTabs && rbac.canManageAsatidz ? 'staf' : 'santri'
  );
  const isPembantuRestricted = rbac.isAdminPembantu && !rbac.isSuperadminPreview;
  const putriDaerahOptions = useMemo(
    () => daerahAsrama.filter((d) => d.komplek === 'Putri'),
    [daerahAsrama]
  );
  const [stafGolonganFilter, setStafGolonganFilter] = useState<
    'semua' | 'Putri' | 'Putra' | 'pengurus_putri' | 'pengurus_pengasuh'
  >('semua');
  const [stafSearch, setStafSearch] = useState('');
  const [sdmModalOpen, setSdmModalOpen] = useState(false);
  const [editingSdm, setEditingSdm] = useState<StaffRecord | null>(null);
  const [sdmRanahList, setSdmRanahList] = useState<StaffRanah[]>(['asatidz']);
  const [sdmRanahError, setSdmRanahError] = useState<string | null>(null);
  const [sdmNama, setSdmNama] = useState('');
  const [sdmNip, setSdmNip] = useState('');
  const [sdmJabatan, setSdmJabatan] = useState('');
  const [sdmBidang, setSdmBidang] = useState('');
  const [sdmBidangPengurus, setSdmBidangPengurus] = useState('');
  const [sdmBidangPengurusManual, setSdmBidangPengurusManual] = useState('');
  const [sdmPengurusTasks, setSdmPengurusTasks] = useState<PengurusTask[]>([]);
  const [sdmKomplek, setSdmKomplek] = useState<'Semua' | 'Putra' | 'Putri'>('Putri');
  const [sdmKomplekBinaan, setSdmKomplekBinaan] = useState('');
  const [sdmKelasDiampu, setSdmKelasDiampu] = useState('');
  const [sdmFormError, setSdmFormError] = useState<string | null>(null);
  const [savingSdm, setSavingSdm] = useState(false);
  const [confirmDeleteSdm, setConfirmDeleteSdm] = useState<StaffRecord | null>(null);
  const [deletingSdm, setDeletingSdm] = useState(false);
  const [activeMasterSubTab, setActiveMasterSubTab] = useState<MasterManagerTab>('kelas');
  const [selectedAsramaId, setSelectedAsramaId] = useState<string>('');
  const [keuanganTab, setKeuanganTab] = useState<'kas_utama' | 'kas_santri'>(() =>
    resolvePengurusRbac(user).canKasUtama ? 'kas_utama' : 'kas_santri'
  );
  const [keuanganTagihanFilter, setKeuanganTagihanFilter] = useState<
    'semua' | 'belum_bayar' | 'menunggu_verifikasi' | 'lunas'
  >('semua');
  const [keuanganKasFilter, setKeuanganKasFilter] = useState<'semua' | 'pemasukan' | 'pengeluaran'>(
    'semua'
  );
  const tagihanPanelRef = useRef<HTMLDivElement | null>(null);
  const kasPanelRef = useRef<HTMLDivElement | null>(null);
  const [verifyingTagihanId, setVerifyingTagihanId] = useState<string | null>(null);

  // Kedisiplinan Modal
  const [disiplinModal, setDisiplinModal] = useState(false);
  const [dspSantriId, setDspSantriId] = useState('');
  const [dspJenis, setDspJenis] = useState<'apresiasi' | 'pelanggaran'>('apresiasi');
  const [dspKategori, setDspKategori] = useState('');
  const [dspPoin, setDspPoin] = useState('5');
  const [dspKet, setDspKet] = useState('');

  // Keuangan Modal (Tagihan & Kas)
  const [tagihanModal, setTagihanModal] = useState(false);
  const [tghSantriId, setTghSantriId] = useState('');
  const [tghPeriode, setTghPeriode] = useState('Januari 2027');
  const [tghNominal, setTghNominal] = useState('1650000');
  const [tghFormError, setTghFormError] = useState<string | null>(null);

  const canManageKasUtama = rbac.isSuperadminPreview || hasBendaharaUtamaAuthority(user);
  const canManageKasSantri = rbac.isSuperadminPreview || hasBendaharaKasSantriAuthority(user);

  const [kasModal, setKasModal] = useState(false);
  const [editingKasId, setEditingKasId] = useState<string | null>(null);
  const [kasTanggal, setKasTanggal] = useState('');
  const [kasJenis, setKasJenis] = useState<'pemasukan' | 'pengeluaran'>('pemasukan');
  const [kasKategori, setKasKategori] = useState('');
  const [kasNominal, setKasNominal] = useState('500000');
  const [kasKet, setKasKet] = useState('');
  const [kasFormError, setKasFormError] = useState<string | null>(null);

  const [confirmDeleteTagihan, setConfirmDeleteTagihan] = useState<TagihanRecord | null>(null);
  const [confirmRevertTagihan, setConfirmRevertTagihan] = useState<TagihanRecord | null>(null);
  const [confirmDeleteKas, setConfirmDeleteKas] = useState<KasRecord | null>(null);
  const [processingKeuanganId, setProcessingKeuanganId] = useState<string | null>(null);

  // Pengumuman Modal
  const [pgmModal, setPgmModal] = useState(false);
  const [editingPgmId, setEditingPgmId] = useState<string | null>(null);
  const [pgmJudul, setPgmJudul] = useState('');
  const [pgmKategori, setPgmKategori] =
    useState<PengumumanRecord['kategori']>('Keamanan');
  const [pgmPrioritas, setPgmPrioritas] = useState<'normal' | 'penting'>('normal');
  const [pgmTargetRoles, setPgmTargetRoles] = useState<PengumumanTargetRole[]>(['ALL']);
  const [pgmIsi, setPgmIsi] = useState('');
  const [pgmShowInTicker, setPgmShowInTicker] = useState(false);
  const [pgmPinned, setPgmPinned] = useState(false);
  const [pgmExpiryPreset, setPgmExpiryPreset] = useState<PengumumanTtlOption>('7d');
  const [confirmDeletePgmId, setConfirmDeletePgmId] = useState<string | null>(null);
  const [deletingPgmId, setDeletingPgmId] = useState<string | null>(null);
  const [pgmAudienceFilter, setPgmAudienceFilter] = useState<
    'all' | 'umum' | 'dewan_pengasuh' | 'pengurus' | 'asatidz' | 'santri' | 'wali_santri'
  >('all');
  const [pgmTtlFilter, setPgmTtlFilter] = useState<'all' | PengumumanTtlOption>('all');
  const [pgmStatusFilter, setPgmStatusFilter] = useState<
    'all' | 'aktif' | 'penting' | 'tersemat' | 'segera_berakhir' | 'ticker'
  >('all');
  const [pgmQueryItems, setPgmQueryItems] = useState<PengumumanRecord[] | null>(null);
  const [pgmQueryLoading, setPgmQueryLoading] = useState(false);

  const [saving, setSaving] = useState(false);

  const liburanReloadSeqRef = useRef(0);
  const reloadLiburan = useCallback(
    async (tgl?: string, options?: { sheetReconcile?: boolean }) => {
      const seq = ++liburanReloadSeqRef.current;
      const sheetReconcile = options?.sheetReconcile !== false;
      const params = new URLSearchParams({
        refresh: '1',
        sheet: sheetReconcile ? '1' : '0',
      });
      if (tgl) params.set('tanggal', tgl);
      const endpoint = `/api/liburan/monitoring?${params.toString()}`;
      try {
        const lib = await apiRequest<MonitoringLiburanResponse>(endpoint);
        if (seq !== liburanReloadSeqRef.current) return;
        const incomingReports = Array.isArray(lib?.santriReports) ? lib.santriReports : [];
        const incomingMaster = Array.isArray(lib?.kegiatanMaster) ? lib.kegiatanMaster : [];
        const reconciled = reconcileIncomingLiburanData(lib, latestLiburanDataRef.current);
        const winningLib = reconciled.data;
        if (!winningLib) {
          console.warn(
            `[PENGURUS GET] ${endpoint} | status=200 | rows=0 | guard=kept_snapshot | err=empty_payload`
          );
          return;
        }
        const prevEntry =
          swrCache.getSnapshot<PengurusCacheSnapshot>(cacheKey) ??
          readPengurusLocalCache(cacheKey);
        if (reconciled.keptSnapshot) {
          console.warn(
            `[PENGURUS GET] ${endpoint} | status=200 | santriReports=${incomingReports.length} | guard=kept_max_wins(${winningLib.santriReports.length})`
          );
        } else {
          console.info(
            `[PENGURUS GET] ${endpoint} | status=200 | santriReports=${winningLib.santriReports.length} | sudahMengisi=${winningLib.ringkasan?.santriSudahMengisi ?? 0} | master=${winningLib.kegiatanMaster.length} | err=none`
          );
        }
        latestLiburanDataRef.current = winningLib;
        setLiburanData(winningLib);
        setSelectedLiburanDate(winningLib.tanggalTerpilih);
        if (prevEntry) {
          const nextSnap: PengurusCacheSnapshot = {
            ...prevEntry.data,
            liburanData: winningLib,
            selectedLiburanDate: winningLib.tanggalTerpilih,
          };
          swrCache.setSnapshot<PengurusCacheSnapshot>(cacheKey, nextSnap);
          writePengurusLocalCache(cacheKey, nextSnap);
        }
        void apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang')
          .then((pem) => {
            if (seq === liburanReloadSeqRef.current) setPemantauanPulang(pem);
          })
          .catch(() => {
            // Jangan gagalkan reload monitoring Liburan jika pemantauan pulang sedang lambat
          });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat monitoring liburan.';
        console.warn(`[PENGURUS GET] ${endpoint} | status=ERR | rows=0 | err=${msg}`);
        throw err;
      }
    },
    [cacheKey, swrCache]
  );

  const loadKasSantri = useCallback(async (periode: string) => {
    const res = await apiRequest<KasSantriApiResponse>(
      `/api/kas-santri?periode=${encodeURIComponent(periode)}`
    );
    setKasSantriData(res);
  }, []);

  const hasLoadedRef = useRef(Boolean(initialCache));
  const isLoadingDataRef = useRef(false);
  const pendingRemoteRefreshRef = useRef(false);
  const lastLoadDataDoneAtRef = useRef(0);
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

  useEffect(() => {
    if (!loading) return;
    const capTimer = window.setTimeout(() => {
      setLoading(false);
    }, PENGURUS_SKELETON_MAX_MS);
    return () => window.clearTimeout(capTimer);
  }, [loading]);

  const loadData = useCallback(async (options?: { forceRefresh?: boolean }) => {
    const forceRefreshGate = Boolean(options?.forceRefresh);
    if (isLoadingDataRef.current) return;
    isLoadingDataRef.current = true;
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const results = await Promise.allSettled([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: StaffRecord[] }>('/api/staff'),
        apiRequest<{ data: KelasRecord[] }>('/api/kelas'),
        apiRequest<{ daerah: DaerahAsramaRecord[]; kamar: KamarAsramaRecord[] }>(
          '/api/asrama-kamar'
        ),
        apiRequest<{ data: PerizinanRecord[] }>(
          forceRefreshGate ? '/api/perizinan?refresh=1' : '/api/perizinan'
        ),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
        apiRequest<{
          tagihan: TagihanRecord[];
          kas: KasRecord[];
          keuanganConfig?: KeuanganPrivacyConfig;
        }>('/api/keuangan'),
        apiRequest<KasSantriApiResponse>(
          `/api/kas-santri?periode=${encodeURIComponent(kasSantriPeriode)}`
        ),
        apiRequest<{ data: PengumumanRecord[] }>(
          `/api/pengumuman?portalRole=${isTrueSuperadminAccount(user) ? 'superadmin' : 'pengurus'}`
        ),
        apiRequest<PemantauanPulangSummary>(
          forceRefreshGate ? '/api/pemantauan-pulang?refresh=1' : '/api/pemantauan-pulang'
        ),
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
        apiRequest<{ metrics: { persentaseHadir: number; rataNilai: number } }>('/api/overview'),
        apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: JenjangRecord[] }>('/api/jenjang'),
        apiRequest<{ data: MataPelajaranRecord[] }>('/api/mata-pelajaran'),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran'),
        apiRequest<{ data: TickerConfig }>('/api/ticker-config'),
        apiRequest<{ data: RaporSantriRecord[] }>('/api/rapor'),
        apiRequest<{ data: RaporConfig | null }>('/api/rapor-config'),
      ]);

      const [
        sntRes,
        stfRes,
        klsRes,
        asramaRes,
        iznRes,
        dspRes,
        keuRes,
        ksnRes,
        pgmRes,
        pemRes,
        libRes,
        accRes,
        audRes,
        ovRes,
        jhrRes,
        absRes,
        nilRes,
        hflRes,
        jnjRes,
        mplRes,
        jplRes,
        tckRes,
        rprRes,
        rpcRes,
      ] = results;

      const prevCache = swrCache.getSnapshot<PengurusCacheSnapshot>(cacheKey)?.data;
      const failures: string[] = [];
      let fulfilledCount = 0;
      const unwrap = <T,>(res: PromiseSettledResult<T>, label: string): T | null => {
        if (res.status === 'fulfilled') {
          fulfilledCount += 1;
          return res.value;
        }
        const msg = res.reason instanceof Error ? res.reason.message : 'gagal dimuat';
        failures.push(`${label}: ${msg}`);
        return null;
      };

      const snt = unwrap(sntRes, 'santri');
      const stf = unwrap(stfRes, 'staff');
      const kls = unwrap(klsRes, 'kelas');
      const asrama = unwrap(asramaRes, 'asrama-kamar');
      const izn = unwrap(iznRes, 'perizinan');
      const dsp = unwrap(dspRes, 'kedisiplinan');
      const keu = unwrap(keuRes, 'keuangan');
      const ksn = unwrap(ksnRes, 'kas-santri');
      const pgm = unwrap(pgmRes, 'pengumuman');
      const pem = unwrap(pemRes, 'pemantauan-pulang');
      const lib = unwrap(libRes, 'liburan-monitoring');
      const acc = unwrap(accRes, 'admin-accounts');
      const aud = unwrap(audRes, 'audit-logs');
      const ov = unwrap(ovRes, 'overview');
      const jhr = unwrap(jhrRes, 'jadwal-harian');
      const abs = unwrap(absRes, 'absensi');
      const nil = unwrap(nilRes, 'nilai');
      const hfl = unwrap(hflRes, 'hafalan');
      const jnj = unwrap(jnjRes, 'jenjang');
      const mpl = unwrap(mplRes, 'mata-pelajaran');
      const jpl = unwrap(jplRes, 'jadwal-pelajaran');
      const tck = unwrap(tckRes, 'ticker-config');
      const rpr = unwrap(rprRes, 'rapor');
      const rpc = unwrap(rpcRes, 'rapor-config');

      const nextSantri = snt
        ? Array.isArray(snt.data)
          ? snt.data
          : []
        : prevCache?.santri ?? [];
      const nextStaff = stf
        ? Array.isArray(stf.data)
          ? stf.data
          : []
        : prevCache?.staff ?? [];
      const nextKelas = kls
        ? Array.isArray(kls.data)
          ? kls.data
          : []
        : prevCache?.kelas ?? [];
      const nextDaerah = asrama
        ? Array.isArray(asrama.daerah)
          ? asrama.daerah
          : []
        : prevCache?.daerahAsrama ?? [];
      const nextKamar = asrama
        ? Array.isArray(asrama.kamar)
          ? asrama.kamar
          : []
        : prevCache?.kamarAsrama ?? [];
      const nextJenjang = jnj
        ? Array.isArray(jnj.data)
          ? jnj.data
          : []
        : prevCache?.jenjangList ?? [];
      const nextMapel = mpl
        ? Array.isArray(mpl.data)
          ? mpl.data
          : []
        : prevCache?.mataPelajaranList ?? [];
      const nextJadwalPelajaran = jpl
        ? Array.isArray(jpl.data)
          ? jpl.data
          : []
        : prevCache?.jadwalPelajaranList ?? [];
      const nextPerizinan = izn
        ? Array.isArray(izn.data)
          ? izn.data
          : []
        : prevCache?.perizinan ?? [];
      const nextKedisiplinan = dsp
        ? Array.isArray(dsp.data)
          ? dsp.data
          : []
        : prevCache?.kedisiplinan ?? [];
      const nextTagihan = keu
        ? Array.isArray(keu.tagihan)
          ? keu.tagihan
          : []
        : prevCache?.tagihan ?? [];
      const nextKas = keu
        ? Array.isArray(keu.kas)
          ? keu.kas
          : []
        : prevCache?.kas ?? [];
      const nextKeuanganConfig = keu
        ? keu.keuanganConfig ?? null
        : prevCache?.keuanganConfig ?? null;
      const nextKasSantri = ksn ? ksn ?? null : prevCache?.kasSantriData ?? null;
      const nextPengumuman = pgm
        ? Array.isArray(pgm.data)
          ? pgm.data
          : []
        : prevCache?.pengumuman ?? [];
      const nextTickerConfig = tck
        ? tck.data ?? null
        : prevCache?.tickerConfig ?? null;
      const nextPemantauanPulang = pem ? pem ?? null : prevCache?.pemantauanPulang ?? null;
      const reconciledLib = lib
        ? reconcileIncomingLiburanData(lib, latestLiburanDataRef.current ?? prevCache?.liburanData ?? null)
        : null;
      const nextLiburanData =
        reconciledLib?.data ??
        readLiburanSnapshot(prevCache?.selectedLiburanDate || undefined)?.data ??
        prevCache?.liburanData ??
        null;
      const nextSelectedLiburanDate = nextLiburanData
        ? nextLiburanData.tanggalTerpilih ?? ''
        : prevCache?.selectedLiburanDate ?? '';
      const nextAccounts = acc
        ? Array.isArray(acc.data)
          ? acc.data
          : []
        : prevCache?.accounts ?? [];
      const nextAuditLogs = aud
        ? Array.isArray(aud.data)
          ? aud.data
          : []
        : prevCache?.auditLogs ?? [];
      const nextJadwalHarian = jhr
        ? Array.isArray(jhr.data)
          ? jhr.data
          : []
        : prevCache?.jadwalHarian ?? [];
      const nextAbsensi = abs
        ? Array.isArray(abs.data)
          ? abs.data
          : []
        : prevCache?.absensi ?? [];
      const nextNilai = nil
        ? Array.isArray(nil.data)
          ? nil.data
          : []
        : prevCache?.nilai ?? [];
      const nextHafalan = hfl
        ? Array.isArray(hfl.data)
          ? hfl.data
          : []
        : prevCache?.hafalan ?? [];
      const nextRaporList = rpr
        ? Array.isArray(rpr.data)
          ? rpr.data
          : []
        : prevCache?.raporList ?? [];
      const nextRaporConfig = rpc ? rpc.data ?? null : prevCache?.raporConfig ?? null;
      const nextOverviewStats = ov
        ? {
            persentaseHadir: ov.metrics?.persentaseHadir ?? 0,
            rataNilai: ov.metrics?.rataNilai ?? 0,
          }
        : prevCache?.overviewStats ?? { persentaseHadir: 0, rataNilai: 0 };

      if (snt) setSantri(nextSantri);
      if (stf) setStaff(nextStaff);
      if (kls) setKelas(nextKelas);
      if (asrama) {
        setDaerahAsrama(nextDaerah);
        setKamarAsrama(nextKamar);
      }
      if (jnj) setJenjangList(nextJenjang);
      if (mpl) setMataPelajaranList(nextMapel);
      if (jpl) setJadwalPelajaranList(nextJadwalPelajaran);
      if (izn) setPerizinan(nextPerizinan);
      if (dsp) setKedisiplinan(nextKedisiplinan);
      if (keu) {
        setTagihan(nextTagihan);
        setKas(nextKas);
        if (nextKeuanganConfig) setKeuanganConfig(nextKeuanganConfig);
      }
      if (ksn) setKasSantriData(nextKasSantri);
      if (pgm) setPengumuman(nextPengumuman);
      if (tck) setTickerConfig(nextTickerConfig);
      if (pem) setPemantauanPulang(nextPemantauanPulang);
      if (lib) {
        setLiburanData(nextLiburanData);
        setSelectedLiburanDate(nextSelectedLiburanDate);
      }
      if (acc) setAccounts(nextAccounts);
      if (aud) setAuditLogs(nextAuditLogs);
      if (rpr) setRaporList(nextRaporList);
      if (rpc) setRaporConfig(nextRaporConfig);
      if (ov) setOverviewStats(nextOverviewStats);
      if (jhr) setJadwalHarian(nextJadwalHarian);
      if (abs) setAbsensi(nextAbsensi);
      if (nil) setNilai(nextNilai);
      if (hfl) setHafalan(nextHafalan);

      if (fulfilledCount > 0) {
        hasLoadedRef.current = true;
        const nextSnapshot: PengurusCacheSnapshot = {
          santri: nextSantri,
          staff: nextStaff,
          kelas: nextKelas,
          daerahAsrama: nextDaerah,
          kamarAsrama: nextKamar,
          jenjangList: nextJenjang,
          mataPelajaranList: nextMapel,
          jadwalPelajaranList: nextJadwalPelajaran,
          perizinan: nextPerizinan,
          kedisiplinan: nextKedisiplinan,
          tagihan: nextTagihan,
          kas: nextKas,
          keuanganConfig: nextKeuanganConfig,
          kasSantriData: nextKasSantri,
          jadwalHarian: nextJadwalHarian,
          absensi: nextAbsensi,
          nilai: nextNilai,
          hafalan: nextHafalan,
          pengumuman: nextPengumuman,
          tickerConfig: nextTickerConfig,
          pemantauanPulang: nextPemantauanPulang,
          liburanData: nextLiburanData,
          selectedLiburanDate: nextSelectedLiburanDate,
          accounts: nextAccounts,
          auditLogs: nextAuditLogs,
          raporList: nextRaporList,
          raporConfig: nextRaporConfig,
          overviewStats: nextOverviewStats,
        };
        swrCache.setSnapshot<PengurusCacheSnapshot>(cacheKey, nextSnapshot);
        writePengurusLocalCache(cacheKey, nextSnapshot);
      }

      if (failures.length > 0) {
        console.warn('[PengurusPortal] Sebagian data gagal dimuat, memakai cache lokal:', failures);
        if (fulfilledCount === 0) {
          setErrorNotice('Gagal memuat data portal pengurus. Menampilkan cache lokal.');
        }
      }
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal memuat data portal pengurus.'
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
  }, [kasSantriPeriode, cacheKey, swrCache]);

  const handleReloadAfterGate = useCallback(() => loadData({ forceRefresh: true }), [loadData]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    let debounceTimer: number | null = null;
    let liburanDebounceTimer: number | null = null;
    const onRealtimeSync = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; freshFromRemote?: boolean }>).detail;
      const key = detail?.key;
      const freshFromRemote = Boolean(detail?.freshFromRemote);
      if (key === 'deviceTokens') return;
      if (key === 'laporanKegiatanRumah') {
        if (liburanDebounceTimer !== null) {
          window.clearTimeout(liburanDebounceTimer);
        }
        liburanDebounceTimer = window.setTimeout(() => {
          liburanDebounceTimer = null;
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
        Date.now() - lastLoadDataDoneAtRef.current < PENGURUS_REALTIME_COOLDOWN_MS
      ) {
        return;
      }
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (isLoadingDataRef.current) return;
        if (
          lastLoadDataDoneAtRef.current > 0 &&
          Date.now() - lastLoadDataDoneAtRef.current < PENGURUS_REALTIME_COOLDOWN_MS
        ) {
          return;
        }
        void loadData();
      }, 500);
    };
    const onForegroundResume = () => {
      if (document.visibilityState !== 'visible') return;
      if (isLoadingDataRef.current) return;
      if (
        lastLoadDataDoneAtRef.current > 0 &&
        Date.now() - lastLoadDataDoneAtRef.current < PENGURUS_REALTIME_COOLDOWN_MS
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
      if (liburanDebounceTimer !== null) {
        window.clearTimeout(liburanDebounceTimer);
      }
    };
  }, [loadData, reloadLiburan]);

  useEffect(() => {
    setSelectedKomplek(resolveUserKomplek(user));
  }, [user]);

  useEffect(() => {
    setAvatarImgFailed(false);
  }, [user.fotoUrl]);

  useEffect(() => {
    if (!rbac.canKasUtama && keuanganTab === 'kas_utama') {
      setKeuanganTab('kas_santri');
    }
  }, [rbac.canKasUtama, keuanganTab]);

  useEffect(() => {
    if (!canViewGeneralAdminTabs && rbac.canManageAsatidz && adminTab !== 'staf') {
      setAdminTab('staf');
    }
  }, [canViewGeneralAdminTabs, rbac.canManageAsatidz, adminTab]);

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

  const scopedTagihan = useMemo(() => {
    if (selectedKomplek === 'Semua') return tagihan;
    return tagihan.filter((t) => scopedSantriIds.has(t.santriId));
  }, [tagihan, scopedSantriIds, selectedKomplek]);

  const permitStats = useMemo(
    () => computeActiveOutsidePermitStats(scopedPerizinan),
    [scopedPerizinan]
  );
  const waitingIzinCount = permitStats.waitingOrActiveCount;
  const waitingPayCount = scopedTagihan.filter((t) => t.status === 'menunggu_verifikasi').length;
  const pendingActivationCount = accounts.filter((a) => !a.isActivated).length;

  const {
    notifications: visiblePengumuman,
    unreadCount,
    isRead,
    markAsRead,
    markAllAsRead,
  } = useNotificationInbox(user, pengumuman);

  // Hubungkan filter audiens, durasi (TTL), dan status langsung ke query API Pengumuman
  useEffect(() => {
    if (section !== 'pengumuman') return;
    let active = true;
    const params = new URLSearchParams();
    params.set('portalRole', isTrueSuperadminAccount(user) ? 'superadmin' : 'pengurus');
    if (pgmAudienceFilter !== 'all') params.set('audience', pgmAudienceFilter);
    if (pgmTtlFilter !== 'all') params.set('ttl', pgmTtlFilter);
    if (pgmStatusFilter !== 'all') params.set('status', pgmStatusFilter);
    setPgmQueryLoading(true);
    apiRequest<{ data: PengumumanRecord[] }>(`/api/pengumuman?${params.toString()}`)
      .then((res) => {
        if (!active) return;
        const raw = Array.isArray(res?.data) ? res.data : [];
        setPgmQueryItems(pruneExpiredAnnouncements(raw));
      })
      .catch(() => {
        if (!active) return;
        setPgmQueryItems(null);
      })
      .finally(() => {
        if (active) setPgmQueryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [section, pgmAudienceFilter, pgmTtlFilter, pgmStatusFilter, pengumuman]);

  const filteredPengumuman = useMemo(() => {
    const nowMs = Date.now();
    const visibleIdSet = new Set(visiblePengumuman.map((item) => item.id));
    const source = pgmQueryItems
      ? pruneExpiredAnnouncements(pgmQueryItems, nowMs).filter((item) =>
          visibleIdSet.has(item.id)
        )
      : visiblePengumuman;
    return source.filter((p) => {
      if (isAnnouncementExpired(p, nowMs)) return false;

      if (pgmAudienceFilter !== 'all') {
        const resolved = resolveAnnouncementTargetRoles(p);
        if (pgmAudienceFilter === 'umum') {
          if (resolved !== 'ALL') return false;
        } else {
          if (resolved !== 'ALL' && !resolved.includes(pgmAudienceFilter)) {
            return false;
          }
        }
      }

      if (pgmTtlFilter !== 'all') {
        const itemTtl: PengumumanTtlOption =
          p.ttlOption === '24h' || p.ttlOption === '3d' || p.ttlOption === '7d'
            ? p.ttlOption
            : '7d';
        if (itemTtl !== pgmTtlFilter) return false;
      }

      if (pgmStatusFilter === 'penting' && p.prioritas !== 'penting') return false;
      if (pgmStatusFilter === 'tersemat' && p.pinned !== true) return false;
      if (pgmStatusFilter === 'segera_berakhir' && !isAnnouncementExpiringSoon(p, nowMs)) {
        return false;
      }
      if (pgmStatusFilter === 'ticker' && p.showInTicker !== true) return false;

      return true;
    });
  }, [visiblePengumuman, pgmQueryItems, pgmAudienceFilter, pgmTtlFilter, pgmStatusFilter]);

  const allNavItems: NavItem[] = [
    { id: 'ringkasan', label: 'Ringkasan Operasional', shortLabel: 'Beranda', icon: LayoutDashboard },
    {
      id: 'pemantauan_pulang',
      label: 'Pemantauan Santri Pulang',
      shortLabel: 'Pulang',
      icon: Home,
      badgeCount: pemantauanPulang?.belumKembaliSesuaiJadwal ?? 0,
    },
    {
      id: 'mode_liburan',
      label: 'Mode Liburan & Kegiatan',
      shortLabel: 'Liburan',
      icon: CalendarRange,
      badgeCount:
        liburanData?.config.statusEfektif === 'aktif'
          ? liburanData.ringkasan.santriBelumMengisi
          : 0,
    },
    {
      id: 'perizinan',
      label: 'Perizinan & Gerbang',
      shortLabel: 'Izin',
      icon: DoorOpen,
      badgeCount: waitingIzinCount,
    },
    {
      id: 'santri',
      label:
        !canViewGeneralAdminTabs && rbac.canManageAsatidz
          ? 'Data Ustadz & Ustadzah'
          : 'Administrasi Data',
      shortLabel: !canViewGeneralAdminTabs && rbac.canManageAsatidz ? 'Asatidz' : 'Data',
      icon: Users,
    },
    { id: 'psb', label: 'Pendaftaran Santri Baru', shortLabel: 'PSB', icon: UserPlus },
    { id: 'keamanan', label: 'Keamanan & Disiplin', shortLabel: 'Disiplin', icon: Shield },
    {
      id: 'keuangan',
      label: rbac.canKasUtama ? 'Keuangan & Kas Santri' : 'Kas Khusus Santri',
      shortLabel: 'Keuangan',
      icon: Wallet,
      badgeCount: rbac.canKasUtama ? waitingPayCount : kasSantriData?.summary.belumBayarCount ?? 0,
    },
    {
      id: 'manajemen_akun',
      label: 'Manajemen Akun & Audit',
      shortLabel: 'Akun',
      icon: KeyRound,
      badgeCount: pendingActivationCount,
    },
    { id: 'rekap_santri', label: 'Rekap Per Santri', shortLabel: 'Rekap', icon: ClipboardList },
    { id: 'laporan_jadwal', label: 'Laporan & Jadwal Harian', shortLabel: 'Jadwal', icon: FileSpreadsheet },
    { id: 'pengumuman', label: 'Pengumuman Pesantren', shortLabel: 'Info', icon: Bell },
  ];

  const navItems = allNavItems.filter((item) => rbac.allowedSections.has(item.id));

  const filteredSantri = useMemo(() => {
    const q = santriSearch.trim().toLowerCase();
    if (!q) return scopedSantri;
    return scopedSantri.filter(
      (s) =>
        (s.nama || '').toLowerCase().includes(q) ||
        (s.nis || '').includes(q) ||
        (s.asrama || '').toLowerCase().includes(q) ||
        (s.qrCodeToken || '').toLowerCase().includes(q)
    );
  }, [scopedSantri, santriSearch]);

  useEffect(() => {
    const validIds = new Set(santri.map((s) => s.id));
    setSelectedSantriIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [santri]);

  const selectedSantriIdSet = useMemo(() => new Set(selectedSantriIds), [selectedSantriIds]);

  const selectedVisibleSantriIds = useMemo(
    () => filteredSantri.filter((s) => selectedSantriIdSet.has(s.id)).map((s) => s.id),
    [filteredSantri, selectedSantriIdSet]
  );

  const allVisibleSantriSelected =
    filteredSantri.length > 0 && selectedVisibleSantriIds.length === filteredSantri.length;

  const someVisibleSantriSelected =
    selectedVisibleSantriIds.length > 0 && !allVisibleSantriSelected;

  const toggleSelectAllVisibleSantri = () => {
    const visibleIds = filteredSantri.map((s) => s.id);
    if (visibleIds.length === 0) return;
    if (allVisibleSantriSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedSantriIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedSantriIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleSelectSingleSantri = (id: string) => {
    setSelectedSantriIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSaveEditSantri = async (id: string, payload: Record<string, unknown>) => {
    setErrorNotice(null);
    try {
      await apiRequest(`/api/santri/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: payload,
      });
      await loadData();
      setNotice('Data santri berhasil diperbarui.');
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menyimpan perubahan data santri.';
      setErrorNotice(msg);
      throw err instanceof Error ? err : new Error(msg);
    }
  };

  const handleConfirmDeleteSingleSantri = async () => {
    if (!confirmDeleteSantri) return;
    setDeletingSantri(true);
    setErrorNotice(null);
    try {
      await apiRequest(`/api/santri/${encodeURIComponent(confirmDeleteSantri.id)}`, {
        method: 'DELETE',
      });
      setSelectedSantriIds((prev) => prev.filter((id) => id !== confirmDeleteSantri.id));
      const deletedName = confirmDeleteSantri.nama;
      setConfirmDeleteSantri(null);
      await loadData();
      setNotice(`Data santri "${deletedName}" berhasil dihapus permanen.`);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal menghapus data santri.');
    } finally {
      setDeletingSantri(false);
    }
  };

  const handleConfirmBulkDeleteSantri = async () => {
    const idsToDelete = [...selectedVisibleSantriIds];
    if (idsToDelete.length === 0) return;
    setDeletingSantri(true);
    setErrorNotice(null);
    try {
      const res = await apiRequest<{ deletedCount: number }>('/api/santri/bulk-delete', {
        method: 'POST',
        body: { ids: idsToDelete },
      });
      const deletedSet = new Set(idsToDelete);
      setSelectedSantriIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      setConfirmBulkDeleteOpen(false);
      await loadData();
      setNotice(`${res.deletedCount} data santri terpilih berhasil dihapus permanen.`);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal menghapus data santri terpilih.');
    } finally {
      setDeletingSantri(false);
    }
  };

  const handleActivateSantri = async (id: string, status: SantriRecord['status']) => {
    await apiRequest(`/api/santri/${id}`, {
      method: 'PATCH',
      body: { status },
    });
    await loadData();
    setNotice('Status administrasi santri berhasil diperbarui.');
  };

  const openCreateSdmModal = () => {
    setEditingSdm(null);
    setSdmNama('');
    setSdmNip('');
    setSdmRanahList(isPembantuRestricted ? ['asatidz'] : ['pengurus']);
    setSdmRanahError(null);
    setSdmFormError(null);
    setSdmJabatan('');
    setSdmBidang('');
    setSdmBidangPengurus('');
    setSdmBidangPengurusManual('');
    setSdmPengurusTasks([]);
    setSdmKomplek(isPembantuRestricted ? 'Putri' : 'Semua');
    setSdmKomplekBinaan('');
    setSdmKelasDiampu('');
    setSdmModalOpen(true);
  };

  const openEditSdmModal = (st: StaffRecord) => {
    const bp = st.bidangPengurus ?? '';
    const isPreset = (PENGURUS_BIDANG_OPTIONS as readonly string[]).includes(bp);
    const rawRanah = getStaffRanahList(st);
    const allowedRanah = isPembantuRestricted
      ? rawRanah.filter((r): r is StaffRanah => r !== 'dewan_pengasuh')
      : rawRanah;
    setEditingSdm(st);
    setSdmNama(st.nama);
    setSdmNip(st.nip);
    setSdmRanahList(allowedRanah.length > 0 ? allowedRanah : ['asatidz']);
    setSdmRanahError(null);
    setSdmFormError(null);
    setSdmJabatan(st.jabatan);
    setSdmBidang(st.bidang);
    setSdmBidangPengurus(!bp ? '' : isPreset ? bp : 'LAINNYA');
    setSdmBidangPengurusManual(!bp || isPreset ? '' : bp);
    setSdmPengurusTasks(extractValidPengurusTasks(st.pengurusTasks));
    setSdmKomplek(isPembantuRestricted ? 'Putri' : st.komplek ?? 'Semua');
    setSdmKomplekBinaan(st.komplekBinaan ?? '');
    setSdmKelasDiampu(st.kelasDiampu ?? '');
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
    if (isPembantuRestricted && target === 'dewan_pengasuh') {
      return;
    }
    setSdmRanahError(null);
    const allowedOrder = isPembantuRestricted
      ? STAFF_RANAH_OPTIONS.filter((r) => r !== 'dewan_pengasuh')
      : STAFF_RANAH_OPTIONS;
    setSdmRanahList((prev) => {
      if (prev.includes(target)) {
        if (prev.length <= 1) {
          setSdmRanahError('Minimal 1 ranah portal wajib dipilih.');
          return prev;
        }
        return prev.filter((r) => r !== target);
      }
      const combined = [...prev, target];
      return allowedOrder.filter((r) => combined.includes(r));
    });
  };

  const handleSaveSdm = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorNotice(null);
    setNotice(null);
    setSdmRanahError(null);
    setSdmFormError(null);

    const effectiveRanahList = isPembantuRestricted
      ? sdmRanahList.filter((r) => r !== 'dewan_pengasuh')
      : sdmRanahList;

    if (effectiveRanahList.length === 0) {
      setSdmRanahError('Minimal 1 ranah portal wajib dipilih.');
      return;
    }

    if (!sdmNama.trim()) {
      setSdmFormError('Nama lengkap & gelar wajib diisi.');
      return;
    }

    const hasPengurus = effectiveRanahList.includes('pengurus');
    const hasAsatidz = effectiveRanahList.includes('asatidz');

    const resolvedBidangPengurus = hasPengurus
      ? sdmBidangPengurus === 'LAINNYA'
        ? sdmBidangPengurusManual.trim()
        : sdmBidangPengurus.trim()
      : '';

    if (hasPengurus && sdmBidangPengurus === 'LAINNYA' && !resolvedBidangPengurus) {
      setSdmFormError('Isi nama bidang kepengurusan manual terlebih dahulu.');
      return;
    }

    const editingOwnRestrictedSdm = Boolean(
      isPembantuRestricted &&
        editingSdm &&
        (editingSdm.linkedUserId === user.id ||
          editingSdm.nip.trim().toLowerCase() === user.kodeIdentitas.trim().toLowerCase())
    );

    setSavingSdm(true);
    try {
      const targetKomplek = isPembantuRestricted ? 'Putri' : sdmKomplek;
      const payload: Record<string, unknown> = {
        nama: sdmNama.trim(),
        nip: sdmNip.trim(),
        ...(editingOwnRestrictedSdm
          ? {}
          : {
              ranah: effectiveRanahList[0],
              ranahList: effectiveRanahList,
              pengurusTasks: hasPengurus ? sdmPengurusTasks : [],
            }),
        jabatan: sdmJabatan.trim(),
        bidang: sdmBidang.trim(),
        bidangPengurus: resolvedBidangPengurus,
        komplek: targetKomplek,
        komplekBinaan: sdmKomplekBinaan.trim(),
        jenisKelamin: isPembantuRestricted
          ? 'Putri'
          : targetKomplek === 'Putri'
          ? 'Putri'
          : targetKomplek === 'Putra'
          ? 'Putra'
          : undefined,
        kelasDiampu: hasAsatidz ? sdmKelasDiampu.trim() : '',
      };

      if (editingSdm) {
        await apiRequest(`/api/admin/sdm/${encodeURIComponent(editingSdm.id)}`, {
          method: 'PATCH',
          body: payload,
        });
        setNotice(`Data SDM Putri "${sdmNama.trim()}" berhasil diperbarui.`);
      } else {
        await apiRequest('/api/admin/sdm', {
          method: 'POST',
          body: payload,
        });
        setNotice(
          `Data SDM "${sdmNama.trim()}" berhasil ditambahkan ke Master SDM dan siap diaktivasi mandiri di halaman login.`
        );
      }
      setSdmModalOpen(false);
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan data Master SDM.';
      setSdmFormError(msg);
      setErrorNotice(msg);
    } finally {
      setSavingSdm(false);
    }
  };

  const handleConfirmDeleteSdm = async () => {
    if (!confirmDeleteSdm) return;
    setDeletingSdm(true);
    setErrorNotice(null);
    setNotice(null);
    try {
      await apiRequest(`/api/admin/sdm/${encodeURIComponent(confirmDeleteSdm.id)}`, {
        method: 'DELETE',
      });
      const deletedName = confirmDeleteSdm.nama;
      setConfirmDeleteSdm(null);
      await loadData();
      setNotice(`Data SDM "${deletedName}" berhasil dihapus dari Master SDM Pesantren.`);
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal menghapus data SDM.'
      );
    } finally {
      setDeletingSdm(false);
    }
  };

  // ================= HANDLER PSB & MASTER KELAS/ASRAMA/KAMAR =================
  const handleCreateSantriPsb = async (payload: Record<string, unknown>) => {
    const res = await apiRequest<{ data: SantriRecord; activationCode: string }>('/api/santri', {
      method: 'POST',
      body: payload,
    });
    await loadData();
    setNotice(
      `Santri baru ${res.data.nama} (NIS ${res.data.nis}) terdaftar · Kode Aktivasi Akun: ${res.activationCode}.`
    );
    return res;
  };

  const handleCreateKelas = async (payload: {
    namaKelas: string;
    program: string;
    kapasitas?: number;
    waliKelas?: string;
    mapelIds?: string[];
  }) => {
    await apiRequest('/api/kelas', { method: 'POST', body: payload });
    await loadData();
    setNotice(`Kelas / Halaqah "${payload.namaKelas}" berhasil ditambahkan.`);
  };

  const handleUpdateKelas = async (
    id: string,
    payload: {
      namaKelas: string;
      program: string;
      kapasitas?: number;
      waliKelas?: string;
      mapelIds?: string[];
    }
  ) => {
    await apiRequest(`/api/kelas/${id}`, { method: 'PATCH', body: payload });
    await loadData();
    setNotice('Data Kelas / Halaqah berhasil diperbarui.');
  };

  const handleDeleteKelas = async (id: string) => {
    await apiRequest(`/api/kelas/${id}`, { method: 'DELETE' });
    await loadData();
    setNotice('Data Kelas / Halaqah berhasil dihapus.');
  };

  const handleImportKelas = async (
    rows: Array<{ namaKelas: string; program?: string; kapasitas?: number | string }>
  ): Promise<BulkImportSummary> => {
    const res = await apiRequest<BulkImportSummary>('/api/kelas/bulk-import', {
      method: 'POST',
      body: { rows },
    });
    await loadData();
    setNotice(
      `Impor Kelas selesai: ${res.inserted} ditambahkan, ${res.updated ?? 0} diperbarui${
        res.skipped ? `, ${res.skipped} dilewati` : ''
      }.`
    );
    return res;
  };

  const handleCreateDaerah = async (payload: {
    namaDaerah: string;
    komplek: 'Putra' | 'Putri';
    pembinaDaerah: string;
  }) => {
    await apiRequest('/api/daerah-asrama', { method: 'POST', body: payload });
    await loadData();
    setNotice(`Daerah / Asrama "${payload.namaDaerah}" berhasil ditambahkan.`);
  };

  const handleUpdateDaerah = async (
    id: string,
    payload: {
      namaDaerah: string;
      komplek: 'Putra' | 'Putri';
      pembinaDaerah: string;
    }
  ) => {
    await apiRequest(`/api/daerah-asrama/${id}`, { method: 'PATCH', body: payload });
    await loadData();
    setNotice('Data Daerah / Asrama berhasil diperbarui.');
  };

  const handleDeleteDaerah = async (id: string) => {
    await apiRequest(`/api/daerah-asrama/${id}`, { method: 'DELETE' });
    await loadData();
    setNotice('Data Daerah / Asrama berhasil dihapus.');
  };

  const handleCreateKamar = async (payload: {
    daerahId: string;
    namaKamar: string;
    kapasitas: number;
  }) => {
    await apiRequest('/api/kamar-asrama', { method: 'POST', body: payload });
    await loadData();
    setNotice(`Kamar "${payload.namaKamar}" berhasil ditambahkan.`);
  };

  const handleUpdateKamar = async (
    id: string,
    payload: {
      namaKamar: string;
      kapasitas: number;
    }
  ) => {
    await apiRequest(`/api/kamar-asrama/${id}`, { method: 'PATCH', body: payload });
    await loadData();
    setNotice('Data Nama Kamar berhasil diperbarui.');
  };

  const handleDeleteKamar = async (id: string) => {
    await apiRequest(`/api/kamar-asrama/${id}`, { method: 'DELETE' });
    await loadData();
    setNotice('Data Nama Kamar berhasil dihapus.');
  };

  const handleCreateJenjang = async (payload: {
    namaJenjang: string;
    kode: string;
    urutan: number;
    aktif: boolean;
  }) => {
    await apiRequest('/api/jenjang', { method: 'POST', body: payload });
    await loadData();
    setNotice(`Jenjang Pendidikan "${payload.namaJenjang}" berhasil ditambahkan.`);
  };

  const handleUpdateJenjang = async (
    id: string,
    payload: {
      namaJenjang: string;
      kode: string;
      urutan: number;
      aktif: boolean;
    }
  ) => {
    await apiRequest(`/api/jenjang/${id}`, { method: 'PUT', body: payload });
    await loadData();
    setNotice('Data Jenjang Pendidikan berhasil diperbarui.');
  };

  const handleDeleteJenjang = async (id: string) => {
    await apiRequest(`/api/jenjang/${id}`, { method: 'DELETE' });
    await loadData();
    setNotice('Data Jenjang Pendidikan berhasil dihapus.');
  };

  const handleCreateMapel = async (payload: {
    kode?: string;
    namaPelajaran: string;
    kkm?: number;
    kategori?: MataPelajaranRecord['kategori'];
    jenjangNama?: string;
    kelasId?: string;
    kelasNama?: string;
    kelasIds?: string[];
    kelasNamas?: string[];
  }) => {
    await apiRequest('/api/mata-pelajaran', { method: 'POST', body: payload });
    await loadData();
    setNotice(`Kitab / Pelajaran "${payload.namaPelajaran}" berhasil ditambahkan.`);
  };

  const handleUpdateMapel = async (
    id: string,
    payload: {
      kode?: string;
      namaPelajaran: string;
      kkm?: number;
      kategori?: MataPelajaranRecord['kategori'];
      jenjangNama?: string;
      kelasId?: string;
      kelasNama?: string;
      kelasIds?: string[];
      kelasNamas?: string[];
    }
  ) => {
    await apiRequest(`/api/mata-pelajaran/${id}`, { method: 'PUT', body: payload });
    await loadData();
    setNotice('Data Kitab / Mata Pelajaran berhasil diperbarui.');
  };

  const handleUpdateRaporConfig = async (payload: Partial<RaporConfig>) => {
    await apiRequest('/api/rapor-config', { method: 'PUT', body: payload });
    await loadData();
    setNotice('Pengaturan Kop Madrasah, Tahun Pelajaran & Kepala Madrasah Rapor berhasil disimpan.');
  };

  const handleDeleteMapel = async (id: string) => {
    await apiRequest(`/api/mata-pelajaran/${id}`, { method: 'DELETE' });
    await loadData();
    setNotice('Data Kitab / Mata Pelajaran berhasil dihapus.');
  };

  const handleImportMapel = async (
    rows: Array<{ kode?: string; namaPelajaran: string; kkm?: number | string }>
  ): Promise<BulkImportSummary> => {
    const res = await apiRequest<BulkImportSummary>('/api/mata-pelajaran/bulk-import', {
      method: 'POST',
      body: { rows },
    });
    await loadData();
    setNotice(
      `Impor Kitab / Mapel selesai: ${res.inserted} ditambahkan, ${res.updated ?? 0} diperbarui${
        res.skipped ? `, ${res.skipped} dilewati` : ''
      }.`
    );
    return res;
  };

  const handleImportSantriFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingSantri(true);
    setErrorNotice(null);
    setNotice(null);
    try {
      const rows = await parseSantriImportFile(file);
      const res = await apiRequest<BulkImportSummary>('/api/santri/bulk-import', {
        method: 'POST',
        body: { rows },
      });
      await loadData();
      const firstErr = res.errors && res.errors.length > 0 ? ` (${res.errors[0]})` : '';
      setNotice(
        `Impor Data Santri selesai: ${res.inserted} santri ditambahkan${
          res.skipped ? `, ${res.skipped} dilewati${firstErr}` : ''
        }.`
      );
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal mengimpor berkas Data Santri.');
    } finally {
      setImportingSantri(false);
    }
  };

  const handleCreateJadwal = async (payload: {
    hari: JadwalPelajaranItem['hari'];
    waktu: string;
    kelasId: string;
    mataPelajaran: string;
    kitab: string;
    ustadzNama: string;
    ruang: string;
    kategori: JadwalPelajaranItem['kategori'];
  }) => {
    await apiRequest('/api/jadwal-pelajaran', { method: 'POST', body: payload });
    await loadData();
    setNotice(`Jadwal Pelajaran "${payload.mataPelajaran}" berhasil ditambahkan.`);
  };

  const handleUpdateJadwal = async (
    id: string,
    payload: {
      hari: JadwalPelajaranItem['hari'];
      waktu: string;
      kelasId: string;
      mataPelajaran: string;
      kitab: string;
      ustadzNama: string;
      ruang: string;
      kategori: JadwalPelajaranItem['kategori'];
    }
  ) => {
    await apiRequest(`/api/jadwal-pelajaran/${id}`, { method: 'PUT', body: payload });
    await loadData();
    setNotice('Data Jadwal Pelajaran berhasil diperbarui.');
  };

  const handleDeleteJadwal = async (id: string) => {
    await apiRequest(`/api/jadwal-pelajaran/${id}`, { method: 'DELETE' });
    await loadData();
    setNotice('Data Jadwal Pelajaran berhasil dihapus.');
  };

  const handleCreateDisiplin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/kedisiplinan', {
        method: 'POST',
        body: {
          santriId: dspSantriId || santri[0]?.id,
          jenis: dspJenis,
          kategori: dspKategori,
          poin: Math.max(1, Math.min(30, Number(dspPoin) || 5)),
          keterangan: dspKet,
        },
      });
      setDisiplinModal(false);
      setDspKategori('');
      setDspKet('');
      await loadData();
      setNotice('Catatan kedisiplinan santri telah diperbarui.');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyPayment = async (tagihanId: string) => {
    setErrorNotice(null);
    setNotice(null);
    setVerifyingTagihanId(tagihanId);
    try {
      await apiRequest(`/api/keuangan/tagihan/${tagihanId}/pay`, {
        method: 'POST',
        body: {
          action: 'verifikasi_bendahara',
          catatan: `Diverifikasi lunas oleh ${user.nama}.`,
        },
      });
      await loadData();
      setNotice(
        'Tagihan disahkan Lunas Terverifikasi dan otomatis tercatat pada mutasi pemasukan kas pesantren.'
      );
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal memverifikasi pembayaran tagihan.'
      );
    } finally {
      setVerifyingTagihanId(null);
    }
  };

  const handleCreateTagihan = async (e: React.FormEvent) => {
    e.preventDefault();
    setTghFormError(null);
    setErrorNotice(null);
    setSaving(true);
    try {
      await apiRequest('/api/keuangan/tagihan', {
        method: 'POST',
        body: {
          santriId: tghSantriId || santri[0]?.id,
          periode: tghPeriode,
          nominal: Math.max(1000, Number(tghNominal) || 50000),
        },
      });
      setTagihanModal(false);
      await loadData();
      setNotice('Tagihan syahriah baru berhasil diterbitkan.');
    } catch (err) {
      setTghFormError(
        err instanceof Error ? err.message : 'Gagal menerbitkan tagihan syahriah.'
      );
    } finally {
      setSaving(false);
    }
  };

  const openCreateKasModal = () => {
    setEditingKasId(null);
    setKasTanggal('');
    setKasJenis('pemasukan');
    setKasKategori('');
    setKasNominal('500000');
    setKasKet('');
    setKasFormError(null);
    setKasModal(true);
  };

  const openEditKasModal = (record: KasRecord) => {
    setEditingKasId(record.id);
    setKasTanggal(record.tanggal || '');
    setKasJenis(record.jenis);
    setKasKategori(record.kategori);
    setKasNominal(String(record.nominal));
    setKasKet(record.keterangan);
    setKasFormError(null);
    setKasModal(true);
  };

  const handleSaveKas = async (e: React.FormEvent) => {
    e.preventDefault();
    setKasFormError(null);
    setErrorNotice(null);
    setNotice(null);
    setSaving(true);
    try {
      const payload = {
        jenis: kasJenis,
        kategori: kasKategori,
        nominal: Math.max(1000, Number(kasNominal) || 1000),
        keterangan: kasKet,
        ...(editingKasId && kasTanggal ? { tanggal: kasTanggal } : {}),
      };
      if (editingKasId) {
        await apiRequest(`/api/keuangan/kas/${encodeURIComponent(editingKasId)}`, {
          method: 'PATCH',
          body: payload,
        });
      } else {
        await apiRequest('/api/keuangan/kas', {
          method: 'POST',
          body: payload,
        });
      }
      setKasModal(false);
      setEditingKasId(null);
      setKasTanggal('');
      setKasKategori('');
      setKasKet('');
      await loadData();
      setNotice(
        editingKasId
          ? 'Data mutasi kas berhasil diperbarui.'
          : 'Transaksi arus kas berhasil dicatat.'
      );
    } catch (err) {
      setKasFormError(
        err instanceof Error
          ? err.message
          : editingKasId
          ? 'Gagal memperbarui transaksi arus kas.'
          : 'Gagal mencatat transaksi arus kas.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmRevertTagihan = async () => {
    if (!confirmRevertTagihan) return;
    setProcessingKeuanganId(confirmRevertTagihan.id);
    setErrorNotice(null);
    setNotice(null);
    try {
      await apiRequest(
        `/api/keuangan/tagihan/${encodeURIComponent(confirmRevertTagihan.id)}/status`,
        {
          method: 'PATCH',
          body: {
            status: 'belum_bayar',
            catatan: `Status lunas dibatalkan oleh ${user.nama}.`,
          },
        }
      );
      const targetKode = confirmRevertTagihan.kodeTagihan;
      const targetNama = confirmRevertTagihan.namaSantri;
      setConfirmRevertTagihan(null);
      await loadData();
      setNotice(
        `Status lunas tagihan ${targetKode} (${targetNama}) berhasil dibatalkan dan mutasi kas terkait telah disesuaikan.`
      );
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal membatalkan status lunas tagihan.'
      );
    } finally {
      setProcessingKeuanganId(null);
    }
  };

  const handleConfirmDeleteTagihan = async () => {
    if (!confirmDeleteTagihan) return;
    setProcessingKeuanganId(confirmDeleteTagihan.id);
    setErrorNotice(null);
    setNotice(null);
    try {
      await apiRequest(
        `/api/keuangan/tagihan/${encodeURIComponent(confirmDeleteTagihan.id)}`,
        { method: 'DELETE' }
      );
      const targetKode = confirmDeleteTagihan.kodeTagihan;
      const targetNama = confirmDeleteTagihan.namaSantri;
      setConfirmDeleteTagihan(null);
      await loadData();
      setNotice(`Tagihan ${targetKode} (${targetNama}) berhasil dihapus dan dicatat ke audit log.`);
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal menghapus tagihan Syahriah.'
      );
    } finally {
      setProcessingKeuanganId(null);
    }
  };

  const handleConfirmDeleteKas = async () => {
    if (!confirmDeleteKas) return;
    setProcessingKeuanganId(confirmDeleteKas.id);
    setErrorNotice(null);
    setNotice(null);
    try {
      await apiRequest(`/api/keuangan/kas/${encodeURIComponent(confirmDeleteKas.id)}`, {
        method: 'DELETE',
      });
      const targetKategori = confirmDeleteKas.kategori;
      setConfirmDeleteKas(null);
      await loadData();
      setNotice(
        `Mutasi kas "${targetKategori}" berhasil dihapus dan dicatat ke audit log.`
      );
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal menghapus mutasi kas.'
      );
    } finally {
      setProcessingKeuanganId(null);
    }
  };

  const togglePgmTargetRole = (role: UserAccount['role']) => {
    setPgmTargetRoles((prev) => {
      if (prev.includes('ALL')) {
        return [role];
      }
      if (prev.includes(role)) {
        const next = prev.filter((r) => r !== role);
        return next.length > 0 ? next : ['ALL'];
      }
      return [...prev, role];
    });
  };

  const openCreatePengumumanModal = () => {
    setEditingPgmId(null);
    setPgmJudul('');
    setPgmKategori('Keamanan');
    setPgmPrioritas('normal');
    setPgmTargetRoles(['ALL']);
    setPgmIsi('');
    setPgmShowInTicker(false);
    setPgmPinned(false);
    setPgmExpiryPreset('7d');
    setPgmModal(true);
  };

  const openEditPengumumanModal = (p: PengumumanRecord) => {
    setEditingPgmId(p.id);
    setPgmJudul(p.judul);
    setPgmKategori(p.kategori);
    setPgmPrioritas(p.prioritas);
    const resolvedTargets = resolveAnnouncementTargetRoles(p);
    setPgmTargetRoles(
      resolvedTargets === 'ALL' || resolvedTargets.length === 0
        ? ['ALL']
        : resolvedTargets
    );
    setPgmIsi(p.isi);
    setPgmShowInTicker(p.showInTicker === true);
    setPgmPinned(p.pinned === true);
    const validTtl: PengumumanTtlOption =
      p.ttlOption === '24h' || p.ttlOption === '3d' || p.ttlOption === '7d'
        ? p.ttlOption
        : '7d';
    setPgmExpiryPreset(validTtl);
    setPgmModal(true);
  };

  const handleCreatePengumuman = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const targetPayload = pgmTargetRoles.length > 0 ? pgmTargetRoles : (['ALL'] as PengumumanTargetRole[]);
    const targetLabel = formatAnnouncementTargetLabel({
      targetRoles: targetPayload,
      targetPeran: targetPayload.includes('ALL') ? 'semua' : (targetPayload as UserAccount['role'][]),
    });
    const sentOutsidePengurus =
      !isTrueSuperadminAccount(user) &&
      !targetPayload.includes('ALL') &&
      !targetPayload.includes(user.role);
    try {
      const bodyPayload = {
        judul: pgmJudul,
        kategori: pgmKategori,
        prioritas: pgmPrioritas,
        isi: pgmIsi,
        targetRoles: targetPayload,
        targetPeran: targetPayload.includes('ALL') ? 'semua' : targetPayload,
        showInTicker: pgmShowInTicker,
        pinned: pgmPinned,
        ttlOption: pgmExpiryPreset,
      };
      if (editingPgmId) {
        await apiRequest(`/api/pengumuman/${editingPgmId}`, {
          method: 'PATCH',
          body: bodyPayload,
        });
      } else {
        await apiRequest('/api/pengumuman', {
          method: 'POST',
          body: bodyPayload,
        });
      }
      setPgmModal(false);
      setEditingPgmId(null);
      setPgmJudul('');
      setPgmIsi('');
      setPgmTargetRoles(['ALL']);
      setPgmShowInTicker(false);
      setPgmPinned(false);
      setPgmExpiryPreset('7d');
      await loadData();
      setNotice(
        editingPgmId
          ? `Pengumuman resmi telah diperbarui (Sasaran: ${targetLabel}).`
          : sentOutsidePengurus
          ? `Pengumuman resmi telah dikirim khusus ke portal: ${targetLabel}.`
          : `Pengumuman resmi telah dipublikasikan (Sasaran: ${targetLabel}).`
      );
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : 'Gagal menyimpan pengumuman.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePengumuman = async (id: string) => {
    if (!isTrueSuperadminAccount(user)) {
      setNotice('Hanya Superadmin yang dapat menghapus pengumuman secara permanen.');
      return;
    }
    setDeletingPgmId(id);
    try {
      await apiRequest(`/api/pengumuman/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setConfirmDeletePgmId(null);
      setPengumuman((prev) => prev.filter((item) => item.id !== id));
      setPgmQueryItems((prev) => (prev ? prev.filter((item) => item.id !== id) : prev));
      await loadData();
      setNotice('Pengumuman berhasil dihapus permanen.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Gagal menghapus pengumuman.');
    } finally {
      setDeletingPgmId(null);
    }
  };

  const handleToggleKasUtamaPrivacy = async () => {
    const nextVal = !(keuanganConfig?.tampilkanKasUtamaKePengasuh ?? false);
    setSavingPrivacy(true);
    setNotice(null);
    setErrorNotice(null);
    try {
      const res = await apiRequest<{ keuanganConfig: KeuanganPrivacyConfig }>(
        '/api/keuangan/privacy',
        {
          method: 'PATCH',
          body: { tampilkanKasUtamaKePengasuh: nextVal },
        }
      );
      setKeuanganConfig(res.keuanganConfig);
      setNotice(
        nextVal
          ? 'Rincian Kas Utama & Syahriah kini DITAMPILKAN ke Portal Dewan Pengasuh.'
          : 'Rincian Kas Utama & Syahriah kini DIPRIVASI (disembunyikan dari Dewan Pengasuh).'
      );
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal memperbarui pengaturan privasi Kas Utama.'
      );
    } finally {
      setSavingPrivacy(false);
    }
  };

  const handleToggleKasSantri = async (rec: KasSantriRecord) => {
    const nextStatus = rec.status === 'lunas' ? 'belum_bayar' : 'lunas';
    setTogglingKasSantriId(rec.santriId);
    setNotice(null);
    setErrorNotice(null);
    try {
      await apiRequest('/api/kas-santri/toggle', {
        method: 'POST',
        body: {
          santriId: rec.santriId,
          periode: kasSantriPeriode,
          status: nextStatus,
        },
      });
      await loadKasSantri(kasSantriPeriode);
      setNotice(
        nextStatus === 'lunas'
          ? `Kas Santri periode ${kasSantriPeriode} atas nama ${rec.namaSantri} (Rp 10.000) ditandai LUNAS.`
          : `Status Kas Santri ${rec.namaSantri} periode ${kasSantriPeriode} dikembalikan ke Belum Bayar.`
      );
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal memperbarui status Kas Santri.'
      );
    } finally {
      setTogglingKasSantriId(null);
    }
  };

  const totalMasuk = kas
    .filter((k) => k.jenis === 'pemasukan')
    .reduce((a, b) => a + b.nominal, 0);
  const totalKeluar = kas
    .filter((k) => k.jenis === 'pengeluaran')
    .reduce((a, b) => a + b.nominal, 0);

  const pengurusActivityStats = useMemo<StaffActivityStat[]>(() => {
    const ym = getJakartaPeriodeNow();
    const izinBulanIni = scopedPerizinan.filter((p) =>
      (p.tanggalPengajuan || p.waktuKeluarAktual || '').startsWith(ym)
    ).length;
    const disiplinBulanIni = kedisiplinan.filter((d) =>
      (d.tanggal || '').startsWith(ym)
    ).length;
    return [
      {
        label: 'Izin Bulan Ini',
        value: izinBulanIni,
        detail: `${waitingIzinCount} aktif / menunggu`,
      },
      {
        label: 'Catatan Disiplin',
        value: disiplinBulanIni,
        detail: `${kedisiplinan.length} total catatan`,
      },
      {
        label: `Kas Santri (${kasSantriPeriode})`,
        value: `${kasSantriData?.summary.lunasCount ?? 0}/${
          kasSantriData?.summary.totalSantriAktif ?? 0
        }`,
        detail: 'Santri berstatus lunas',
      },
      {
        label: 'Santri Aktif',
        value: scopedSantri.filter((s) => s.status === 'aktif').length,
        detail: `${kelas.length} kelas · ${pengumuman.length} info`,
      },
    ];
  }, [
    scopedPerizinan,
    waitingIzinCount,
    kedisiplinan,
    kasSantriPeriode,
    kasSantriData,
    scopedSantri,
    kelas.length,
    pengumuman.length,
  ]);

  return (
    <PortalShell
      user={user}
      avatarUrl={user.fotoUrl}
      navItems={navItems}
      activeSection={section}
      onSelectSection={(id) => {
        setNotice(null);
        setErrorNotice(null);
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
      {errorNotice && (
        <div
          role="alert"
          className="mb-6 p-3.5 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs font-medium text-[#991B1B] dark:text-rose-300"
        >
          {errorNotice}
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
                setErrorNotice(null);
                setSection('ringkasan');
              }}
            />
          )}

          {/* RINGKASAN OPERASIONAL */}
          {section === 'ringkasan' && (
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
                            {(user.nama || '')
                              .trim()
                              .split(/\s+/)
                              .filter(Boolean)
                              .slice(0, 2)
                              .map((part) => part[0]?.toUpperCase() ?? '')
                              .join('') || 'PN'}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#D4AF37]">
                          Assalamu&apos;alaikum,
                        </div>
                        <h1 className="font-display text-lg sm:text-xl font-bold text-white leading-snug mt-0.5 truncate">
                          {user.nama}
                        </h1>
                        <p className="text-xs text-[#D6ECE2] mt-0.5 leading-snug truncate">
                          {primaryHeroBadge}
                          {rbac.isAdminPembantu ? ' · Admin Pembantu' : ''} · ID{' '}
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
                        Santri di Pondok
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums mt-0.5">
                        {pemantauanPulang?.diPesantren ??
                          scopedSantri.filter((s) => s.status === 'aktif').length}{' '}
                        Santri
                      </div>
                    </div>
                    <div className="sm:border-l sm:border-slate-200 sm:pl-6">
                      <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300">
                        {rbac.canKeamanan
                          ? 'Antrean Izin & Gerbang'
                          : rbac.canKasSantri
                          ? `Kas Santri (${kasSantriPeriode})`
                          : rbac.isAdminPembantu
                          ? 'Wewenang Admin Pembantu'
                          : 'Bidang Tugas Aktif'}
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#9A721A] dark:text-[#E8C55A] tabular-nums mt-0.5">
                        {rbac.canKeamanan
                          ? `${waitingIzinCount} Izin Aktif`
                          : rbac.canKasSantri
                          ? `${kasSantriData?.summary.lunasCount ?? 0}/${kasSantriData?.summary.totalSantriAktif ?? 0} Lunas`
                          : rbac.isAdminPembantu
                          ? `${
                              staff.filter(
                                (st) =>
                                  !getStaffRanahList(st).includes('dewan_pengasuh') &&
                                  (resolveStaffGolongan(st) === 'Putri' ||
                                    st.komplek === 'Putri' ||
                                    st.jenisKelamin === 'Putri')
                              ).length
                            } SDM Putri`
                          : rbac.bidangLabel}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (rbac.canKeamanan || rbac.canKesantrian) {
                        setSection('perizinan');
                      } else if (rbac.canKasUtama || rbac.canKasSantri) {
                        setSection('keuangan');
                      } else if (rbac.canPsbAdmin) {
                        setSection('psb');
                      } else if (rbac.canManageAsatidz) {
                        setAdminTab('staf');
                        setSection('santri');
                      } else {
                        setSection('rekap_santri');
                      }
                    }}
                    className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <DoorOpen className="w-4 h-4 text-[#D4AF37] shrink-0" />
                    <span>
                      {rbac.canKeamanan
                        ? 'Pos Perizinan'
                        : rbac.canKesantrian
                        ? 'Rekomendasi Izin'
                        : rbac.canKasUtama || rbac.canKasSantri
                        ? 'Kelola Keuangan'
                        : rbac.canPsbAdmin
                        ? 'Pendaftaran PSB'
                        : rbac.canManageAsatidz
                        ? 'Kelola SDM Putri'
                        : 'Rekap Per Santri'}
                    </span>
                  </button>
                </div>
              </div>

              <JadwalHariIniTickerCard
                jadwalList={jadwalPelajaranList}
                kelasList={kelas}
                jenjangList={jenjangList}
                liburanData={liburanData}
                pengumumanList={pengumuman}
                perizinanList={perizinan}
                tickerConfig={tickerConfig}
                portalRole={isTrueSuperadminAccount(user) ? 'superadmin' : 'pengurus'}
                onManageTicker={
                  canUserManageTicker(user)
                    ? () => setTickerManagerOpen(true)
                    : undefined
                }
              />

              {/* Grid Ikon Aplikasi Pastel (Difilter Sesuai RBAC Bidang) */}
              <div
                className="light-quick-panel grid grid-cols-3 sm:grid-cols-6 gap-2.5 sm:gap-3"
                aria-label="Pintasan Cepat Pengurus"
              >
                {[
                  {
                    label: 'Rekap Santri',
                    icon: ClipboardList,
                    tint: 'bg-emerald-50 dark:bg-emerald-950/50 text-[#0B3D2E] dark:text-emerald-200 ring-1 ring-emerald-200/70',
                    target: 'rekap_santri',
                  },
                  {
                    label: 'Liburan',
                    icon: ClipboardCheck,
                    tint: 'bg-amber-50 dark:bg-amber-950/40 text-[#9A721A] dark:text-[#E8C55A] ring-1 ring-amber-200/70',
                    target: 'mode_liburan',
                  },
                  {
                    label: 'Perizinan',
                    icon: DoorOpen,
                    tint: 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 ring-1 ring-teal-200/70',
                    target: 'perizinan',
                  },
                  {
                    label:
                      !canViewGeneralAdminTabs && rbac.canManageAsatidz
                        ? 'SDM Putri'
                        : 'Data Santri',
                    icon: Users,
                    tint: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 ring-1 ring-indigo-200/70',
                    target: 'santri',
                  },
                  {
                    label: rbac.canKasUtama ? 'Keuangan' : 'Kas Santri',
                    icon: Wallet,
                    tint: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 ring-1 ring-sky-200/70',
                    target: 'keuangan',
                  },
                  {
                    label: 'PSB Baru',
                    icon: UserPlus,
                    tint: 'bg-rose-50 dark:bg-orange-950/60 text-rose-700 dark:text-orange-300 ring-1 ring-rose-200/70 dark:ring-orange-800/50',
                    target: 'psb',
                  },
                  {
                    label: 'Jadwal',
                    icon: CalendarRange,
                    tint: 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 ring-1 ring-purple-200/70',
                    target: 'laporan_jadwal',
                  },
                  {
                    label: 'Info',
                    icon: Bell,
                    tint: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 ring-1 ring-rose-200/70',
                    target: 'pengumuman',
                  },
                ]
                  .filter((shortcut) => rbac.allowedSections.has(shortcut.target))
                  .slice(0, 6)
                  .map((shortcut) => {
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
                <SantriCountDrilldownCard
                  user={user}
                  santriList={santri}
                  activeKomplek={selectedKomplek}
                  onChangeKomplek={setSelectedKomplek}
                />
                {rbac.canKeamanan ? (
                  <MetricTile
                    label="Izin Aktif & Antrean"
                    value={waitingIzinCount}
                    detail={`${permitStats.aktifCount} di luar`}
                    accent="amber"
                    icon={DoorOpen}
                    onClick={() => setSection('perizinan')}
                  />
                ) : (
                  <MetricTile
                    label="Rekap Per Santri"
                    value={scopedSantri.length}
                    detail="Harian, mingguan & bulanan"
                    accent="amber"
                    icon={ClipboardList}
                    onClick={() => setSection('rekap_santri')}
                  />
                )}
                <MetricTile
                  label="Kehadiran & Nilai"
                  value={`${overviewStats.persentaseHadir}%`}
                  detail={`Rata nilai ${overviewStats.rataNilai}`}
                  accent="blue"
                  icon={ClipboardCheck}
                  onClick={() =>
                    setSection(
                      rbac.allowedSections.has('laporan_jadwal') ? 'laporan_jadwal' : 'rekap_santri'
                    )
                  }
                />
                {rbac.canKasUtama ? (
                  <MetricTile
                    label="Saldo Kas Utama"
                    value={formatRupiah(totalMasuk - totalKeluar)}
                    detail={`${waitingPayCount} cek bayar`}
                    accent="teal"
                    icon={Wallet}
                    onClick={() => setSection('keuangan')}
                  />
                ) : rbac.canKasSantri ? (
                  <MetricTile
                    label="Kas Santri (Rp 10rb)"
                    value={formatRupiah(kasSantriData?.summary.totalTerkumpul ?? 0)}
                    detail={`${kasSantriData?.summary.lunasCount ?? 0}/${kasSantriData?.summary.totalSantriAktif ?? 0} lunas bln ini`}
                    accent="teal"
                    icon={Wallet}
                    onClick={() => setSection('keuangan')}
                  />
                ) : rbac.canPsbAdmin ? (
                  <MetricTile
                    label="Pendaftar PSB"
                    value={scopedSantri.filter((s) => s.status === 'pendaftar_baru').length}
                    detail="Calon santri baru"
                    accent="teal"
                    icon={UserPlus}
                    onClick={() => setSection('psb')}
                  />
                ) : (
                  <MetricTile
                    label="Pengumuman Pondok"
                    value={pengumuman.length}
                    detail="Edaran & informasi"
                    accent="teal"
                    icon={Bell}
                    onClick={() => setSection('pengumuman')}
                  />
                )}
              </div>

              {((rbac.canKeamanan && (pemantauanPulang?.belumKembaliSesuaiJadwal ?? 0) > 0) ||
                (rbac.allowedSections.has('mode_liburan') &&
                  liburanData?.config.statusEfektif === 'aktif')) && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-gradient-to-r from-amber-50/90 dark:from-amber-950/40 to-emerald-50/60 dark:to-emerald-950/40 px-4 py-3">
                  <div className="text-xs font-medium text-[#14241E] dark:text-slate-100">
                    {pemantauanPulang && pemantauanPulang.belumKembaliSesuaiJadwal > 0
                      ? `${pemantauanPulang.belumKembaliSesuaiJadwal} santri terlambat kembali dari jadwal izin.`
                      : `${liburanData?.config.namaPeriode ?? 'Mode Liburan'} aktif · ${liburanData?.ringkasan.santriSudahMengisi ?? 0}/${liburanData?.ringkasan.totalSantriLiburan ?? 0} melapor hari ini.`}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSection(
                        pemantauanPulang && pemantauanPulang.belumKembaliSesuaiJadwal > 0
                          ? 'pemantauan_pulang'
                          : 'mode_liburan'
                      )
                    }
                    className="text-xs font-bold text-[#0B3D2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer whitespace-nowrap"
                  >
                    Buka Pemantauan →
                  </button>
                </div>
              )}
              {rbac.canKeamanan &&
                scopedPerizinan.some((p) => p.status === 'menunggu_persetujuan') && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/45 px-4 py-3">
                    <div className="text-xs font-medium text-amber-950 dark:text-amber-100">
                      Terdapat{' '}
                      <strong>
                        {
                          scopedPerizinan.filter((p) => p.status === 'menunggu_persetujuan')
                            .length
                        }{' '}
                        pengajuan izin
                      </strong>{' '}
                      menunggu persetujuan pengurus di antrean perizinan.
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('perizinan')}
                      className="text-xs font-bold text-[#0B3D2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer whitespace-nowrap"
                    >
                      Tinjau &amp; Setujui →
                    </button>
                  </div>
                )}
            </div>
          )}

          {/* PEMANTAUAN SANTRI PULANG */}
          {section === 'pemantauan_pulang' &&
            rbac.allowedSections.has('pemantauan_pulang') &&
            pemantauanPulang && (
              <div className="space-y-6">
                <PageHeader
                  title="Dashboard Pemantauan Santri Pulang"
                  subtitle="Pantau keberadaan santri di Pondok Pesantren Al-Hikam Kemayoran, santri sedang pulang, izin keluar, dan keterlambatan kembali."
                  action={
                    rbac.canKeamanan ? (
                      <button
                        type="button"
                        onClick={() => setSection('perizinan')}
                        className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Kelola Verifikasi Gerbang
                      </button>
                    ) : (
                      <span
                        aria-disabled="true"
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300/80 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-xs font-semibold cursor-not-allowed whitespace-nowrap"
                      >
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>Akses Khusus Divisi Keamanan</span>
                      </span>
                    )
                  }
                />
                <PemantauanSantriPulangModule data={pemantauanPulang} />
              </div>
            )}

          {/* MODE LIBURAN & MONITORING KEGIATAN SANTRI DI RUMAH */}
          {section === 'mode_liburan' &&
            rbac.allowedSections.has('mode_liburan') &&
            liburanData && (
              <div className="space-y-6">
                <PageHeader
                  title="Mode Liburan & Kegiatan Santri di Rumah"
                  subtitle="Aktifkan masa liburan resmi, tetapkan kelompok santri, atur daftar kegiatan harian, dan pantau laporan seluruh santri."
                />
                <Suspense fallback={<PortalSuspenseFallback label="Memuat modul liburan..." />}>
                  <MonitoringLiburanModule
                    data={liburanData}
                    santriAll={santri}
                    canManage={rbac.canKeamanan}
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
                </Suspense>
              </div>
            )}

          {/* PERIZINAN & GERBANG */}
          {section === 'perizinan' && rbac.allowedSections.has('perizinan') && (
            <div className="space-y-4">
              <PageHeader
                title={
                  rbac.canKeamanan
                    ? 'Perizinan & Gerbang'
                    : 'Rekomendasi Izin & Pemantauan Santri'
                }
                subtitle={
                  rbac.canKeamanan
                    ? 'Verifikasi gerbang dan catatan izin keluar atau pulang santri.'
                    : 'Ajukan rekomendasi izin santri untuk ditindaklanjuti oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.'
                }
              />
              <PerizinanSecurityModule
                user={user}
                perizinanList={scopedPerizinan}
                santriList={scopedSantri}
                canVerify={rbac.canKeamanan}
                securityRestrictionLabel={
                  !rbac.canKeamanan ? 'Akses Khusus Divisi Keamanan' : undefined
                }
                compactLayout
                flowMode="pengurus"
                onReload={handleReloadAfterGate}
              />
            </div>
          )}

          {/* ADMINISTRASI DATA TERPADU (SANTRI, STAF, WALI, KELAS & KAMAR) */}
          {section === 'santri' && rbac.allowedSections.has('santri') && (
            <div className="space-y-4">
              <PageHeader
                title={
                  !canViewGeneralAdminTabs && rbac.canManageAsatidz
                    ? 'Manajemen Master SDM Putri (Admin Pembantu)'
                    : 'Administrasi Data Pesantren'
                }
                subtitle={
                  !canViewGeneralAdminTabs && rbac.canManageAsatidz
                    ? 'Kelola Pengurus Putri & Ustadzah Putri dengan rincian form setara Superadmin (khusus Putri).'
                    : 'Data induk santri, asatidz & pengurus, wali santri, serta kelas & kamar terhubung dalam satu sumber data.'
                }
                action={
                  rbac.canPsbAdmin ? (
                    <button
                      type="button"
                      onClick={() => setSection('psb')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#0C3B2E] to-[#134E3D] dark:from-[#14533E] dark:to-[#1B684E] border border-[#D4AF37]/30 hover:brightness-110 text-white text-xs font-semibold shadow-xs cursor-pointer whitespace-nowrap transition-all"
                    >
                      <UserPlus className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>Daftarkan Santri Baru</span>
                    </button>
                  ) : rbac.canManageAsatidz ? (
                    <button
                      type="button"
                      onClick={openCreateSdmModal}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#0C3B2E] to-[#134E3D] dark:from-[#14533E] dark:to-[#1B684E] border border-[#D4AF37]/30 hover:brightness-110 text-white text-xs font-semibold shadow-xs cursor-pointer whitespace-nowrap transition-all"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>
                        {isPembantuRestricted ? 'Tambah SDM Putri' : 'Tambah SDM Pesantren'}
                      </span>
                    </button>
                  ) : undefined
                }
              />

              <div className="space-y-4">
                <div className="rounded-2xl border border-[#DCE6E0]/90 dark:border-[#1E3B31] bg-white/80 dark:bg-[#0D201A]/80 backdrop-blur-md p-1.5 shadow-xs">
                  <div className="flex items-center gap-2 overflow-x-auto whitespace-nowrap">
                    {(
                      [
                        ...(canViewGeneralAdminTabs
                          ? [{ id: 'santri' as const, label: 'Data Santri', count: `${scopedSantri.length}` }]
                          : []),
                        {
                          id: 'staf' as const,
                          label: canViewGeneralAdminTabs
                            ? 'Asatidz & Pengurus'
                            : 'Master SDM Putri',
                          count: `${
                            canViewGeneralAdminTabs
                              ? staff.length
                              : staff.filter(
                                  (st) =>
                                    !getStaffRanahList(st).includes('dewan_pengasuh') &&
                                    (resolveStaffGolongan(st) === 'Putri' ||
                                      st.komplek === 'Putri' ||
                                      st.jenisKelamin === 'Putri')
                                ).length
                          }`,
                        },
                        ...(canViewGeneralAdminTabs
                          ? [
                              {
                                id: 'wali' as const,
                                label: 'Data Wali',
                                count: `${accounts.filter((a) => a.role === 'wali_santri').length}`,
                              },
                              {
                                id: 'kelas_kamar' as const,
                                label: 'Master Akademik & Asrama',
                                count: `${kelas.length}/${daerahAsrama.length}`,
                              },
                            ]
                          : []),
                      ]
                    ).map((t) => {
                      const isActive = adminTab === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setAdminTab(t.id)}
                          className={`inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border px-3.5 text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                            isActive
                              ? 'border-[#C59B27]/50 dark:border-[#D4AF37]/50 bg-gradient-to-r from-[#EBF5F0] via-[#F4F8F2] to-[#FBF5E3] dark:from-[#123A2C] dark:via-[#143E2F] dark:to-[#242819] text-[#0B3D2E] dark:text-[#F4D97C] shadow-xs'
                              : 'border-transparent text-[#526B61] dark:text-slate-300 hover:bg-[#F3F8F5] dark:hover:bg-[#132B23] hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full transition-colors ${
                              isActive
                                ? 'bg-[#C59B27] dark:bg-[#E8C55A]'
                                : 'bg-[#CBD7D1] dark:bg-[#2A4C40]'
                            }`}
                          />
                          <span>{t.label}</span>
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                              isActive
                                ? 'bg-[#0B3D2E]/10 dark:bg-[#D4AF37]/20 text-[#0B3D2E] dark:text-[#F6DF90]'
                                : 'bg-[#E9F0EC] dark:bg-[#132B23] text-[#526B61] dark:text-slate-400'
                            }`}
                          >
                            {t.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {adminTab === 'santri' && (
                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#DCE6E0]/90 dark:border-[#1E3B31] bg-white/85 dark:bg-[#0D201A]/85 backdrop-blur-md p-3 shadow-xs">
                    <div className="relative w-full sm:w-72">
                      <Search className="w-4 h-4 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={santriSearch}
                        onChange={(e) => setSantriSearch(e.target.value)}
                        placeholder="Cari nama, NIS, asrama, atau token QR..."
                        className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void exportSantriSpreadsheet(filteredSantri, 'xlsx')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-[#14533E] dark:text-emerald-300" />
                        <span>Ekspor Excel</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void exportSantriSpreadsheet(filteredSantri, 'csv')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-xs font-semibold text-[#4C635A] dark:text-slate-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>CSV</span>
                      </button>
                      {(canViewGeneralAdminTabs || rbac.canKesantrian || rbac.isSuperadminPreview) && (
                        <button
                          type="button"
                          onClick={() => setTargetHafalanModalOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D4AF37]/60 bg-[#FBF6E6] dark:bg-[#232010] text-xs font-semibold text-[#7A5908] dark:text-[#F5DC87] hover:bg-[#F5EBD0] dark:hover:bg-[#2E2914] cursor-pointer"
                        >
                          <BookOpenCheck className="w-3.5 h-3.5" />
                          <span>Target Hafalan Juz</span>
                        </button>
                      )}
                      {rbac.canPsbAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => void downloadSantriTemplate('xlsx')}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-xs font-medium text-[#526B61] dark:text-slate-300 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Template Excel</span>
                          </button>
                          <button
                            type="button"
                            disabled={importingSantri}
                            onClick={() => santriFileInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                          >
                            <Upload className="w-3.5 h-3.5 text-[#E3BA54]" />
                            <span>{importingSantri ? 'Mengimpor...' : 'Impor Excel / CSV'}</span>
                          </button>
                          <input
                            ref={santriFileInputRef}
                            type="file"
                            accept=".xlsx,.csv"
                            onChange={(e) => void handleImportSantriFile(e)}
                            className="hidden"
                          />
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {adminTab === 'santri' && (
                <DataPanel noPadding>
                  {selectedVisibleSantriIds.length > 0 && (
                    <div className="px-4 py-3 bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-800/70 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-rose-800 dark:text-rose-200">
                        <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                        <span>Hapus Terpilih ({selectedVisibleSantriIds.length} Santri)</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedSantriIds([])}
                          className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-[#0D201A] text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/60 cursor-pointer"
                        >
                          Batal Pilih
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBulkDeleteOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Hapus Terpilih ({selectedVisibleSantriIds.length} Santri)</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {filteredSantri.length === 0 ? (
                    <EmptyState
                      title="Data Santri Tidak Ditemukan"
                      description="Belum ada data santri yang sesuai dengan kata kunci pencarian atau komplek aktif."
                    />
                  ) : (
                    <div className="w-full overflow-x-auto overscroll-x-contain">
                      <table className="w-full min-w-[780px] text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                            <th className="py-3 pl-4 pr-2 w-10">
                              <input
                                type="checkbox"
                                checked={allVisibleSantriSelected}
                                ref={(el) => {
                                  if (el) el.indeterminate = someVisibleSantriSelected;
                                }}
                                onChange={toggleSelectAllVisibleSantri}
                                aria-label="Pilih Semua Santri"
                                title="Pilih Semua"
                                className="w-4 h-4 rounded border-[#CBD7D1] accent-[#0B3D2E] cursor-pointer align-middle"
                              />
                            </th>
                            <th className="py-3 px-4 whitespace-nowrap">Santri &amp; NIS</th>
                            <th className="py-3 px-4 whitespace-nowrap">Asrama &amp; Jenjang</th>
                            <th className="py-3 px-4 whitespace-nowrap">Token QR Kartu</th>
                            <th className="py-3 px-4 whitespace-nowrap">Wali Santri</th>
                            <th className="py-3 px-4 whitespace-nowrap">Status</th>
                            <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                          {filteredSantri.map((s) => {
                            const isChecked = selectedSantriIdSet.has(s.id);
                            return (
                              <tr
                                key={s.id}
                                className={
                                  isChecked
                                    ? 'bg-emerald-50/50 dark:bg-emerald-950/30'
                                    : 'hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]'
                                }
                              >
                                <td className="py-3.5 pl-4 pr-2 w-10 align-middle">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleSelectSingleSantri(s.id)}
                                    aria-label={`Pilih ${s.nama}`}
                                    className="w-4 h-4 rounded border-[#CBD7D1] accent-[#0B3D2E] cursor-pointer align-middle"
                                  />
                                </td>
                                <td className="py-3.5 px-4">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <SantriTableAvatar santri={s} />
                                    <div className="min-w-0">
                                      <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200 truncate">
                                        {s.nama}
                                      </div>
                                      <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400 whitespace-nowrap">
                                        NIS {s.nis} · {s.jenisKelamin}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 whitespace-nowrap">
                                  <div>
                                    {s.asrama} · Kamar {s.kamar}
                                  </div>
                                  <div className="text-[11px] text-[#597067] dark:text-slate-300">
                                    {s.jenjang} · {s.namaKelas}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 font-mono text-[11px] text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                                  {s.qrCodeToken}
                                </td>
                                <td className="py-3.5 px-4">
                                  <div className="whitespace-nowrap">{s.namaWali}</div>
                                  <div className="text-[11px] text-[#647D73] dark:text-slate-400 whitespace-nowrap">
                                    {s.kontakWali}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 whitespace-nowrap">
                                  <StatusIndicator
                                    label={
                                      s.status === 'aktif'
                                        ? 'Aktif'
                                        : s.status === 'pendaftar_baru'
                                        ? 'Pendaftar PSB'
                                        : s.status === 'alumni'
                                        ? 'Alumni'
                                        : 'Cuti'
                                    }
                                    tone={
                                      s.status === 'aktif'
                                        ? 'success'
                                        : s.status === 'pendaftar_baru'
                                        ? 'info'
                                        : s.status === 'alumni'
                                        ? 'neutral'
                                        : 'warning'
                                    }
                                  />
                                </td>
                                <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setEditSantriTarget(s)}
                                      title={`Edit data ${s.nama}`}
                                      aria-label={`Edit data ${s.nama}`}
                                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] transition-colors cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteSantri(s)}
                                      title={`Hapus ${s.nama}`}
                                      aria-label={`Hapus ${s.nama}`}
                                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </DataPanel>
              )}

              {adminTab === 'staf' && (
                <div className="space-y-4">
                  {isPembantuRestricted && (
                    <div className="rounded-2xl border border-[#D4AF37]/45 bg-gradient-to-r from-[#F9FBF9] via-white to-[#FFFBEB] dark:from-[#0D201A] dark:via-[#0F261F] dark:to-[#1C2115] p-3.5 shadow-xs">
                      <div className="flex items-start gap-2.5">
                        <ShieldCheck className="w-4 h-4 text-[#9A721A] dark:text-[#E8C55A] shrink-0 mt-0.5" />
                        <div className="space-y-1 text-xs">
                          <div className="font-bold text-[#0C3B2E] dark:text-emerald-200">
                            Alur Aktif Admin Pembantu · Master SDM Khusus Putri
                          </div>
                          <p className="text-[11px] text-[#526B61] dark:text-slate-300 leading-relaxed">
                            Anda masuk menggunakan akun Pengurus terdaftar dan memperoleh form lengkap setara Superadmin untuk mengelola{' '}
                            <strong className="text-[#0C3B2E] dark:text-emerald-200">
                              Pengurus Putri &amp; Ustadzah (Asatidz Putri)
                            </strong>{' '}
                            dengan <strong className="text-rose-700 dark:text-rose-300">kategori &amp; gender terkunci Putri</strong>. Ranah Dewan Pengasuh, seluruh data SDM Putra, dan pengaturan inti Superadmin tetap di luar akses/kendali Anda serta tercatat di Audit Log.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 rounded-2xl border border-[#DCE6E0]/90 dark:border-[#1E3B31] bg-white/85 dark:bg-[#0D201A]/85 backdrop-blur-md p-3 shadow-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex flex-wrap gap-1 p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-xl">
                        {(isPembantuRestricted
                          ? [
                              { id: 'semua' as const, label: 'Semua SDM Putri' },
                              { id: 'Putri' as const, label: 'Ustadzah (Asatidz Putri)' },
                              { id: 'pengurus_putri' as const, label: 'Pengurus Putri' },
                            ]
                          : [
                              { id: 'semua' as const, label: 'Semua (Prioritas Putri)' },
                              { id: 'Putri' as const, label: 'Golongan Putri (Ustadzah)' },
                              { id: 'Putra' as const, label: 'Golongan Putra (Ustadz)' },
                              ...(canViewGeneralAdminTabs
                                ? [{ id: 'pengurus_pengasuh' as const, label: 'Pengurus & Pengasuh' }]
                                : []),
                            ]
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setStafGolonganFilter(f.id)}
                            className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg transition cursor-pointer ${
                              stafGolonganFilter === f.id
                                ? f.id === 'Putri' || f.id === 'pengurus_putri'
                                  ? 'bg-rose-700 dark:bg-rose-800 text-white shadow-xs'
                                  : 'bg-[#0C3B2E] dark:bg-[#14533E] text-white shadow-xs'
                                : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative w-full sm:w-64">
                        <Search className="w-4 h-4 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="search"
                          value={stafSearch}
                          onChange={(e) => setStafSearch(e.target.value)}
                          placeholder="Cari nama, NIP, jabatan, bidang..."
                          className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                        />
                      </div>
                      {rbac.canManageAsatidz && (
                        <button
                          type="button"
                          onClick={openCreateSdmModal}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                          <span>
                            {isPembantuRestricted ? 'Tambah SDM Putri' : 'Tambah SDM Pesantren'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  <DataPanel
                    title={
                      isPembantuRestricted
                        ? 'Data Master SDM Putri (Pengurus Putri & Ustadzah)'
                        : rbac.canManageAsatidz
                        ? 'Data Ustadzah, Ustadz & SDM Pesantren'
                        : 'Data Asatidz, Pengurus & Dewan Pengasuh'
                    }
                    subtitle={
                      isPembantuRestricted
                        ? 'Menampilkan Pengurus Putri & Ustadzah Putri. Penambahan SDM Putra & Dewan Pengasuh dikunci oleh sistem.'
                        : 'Urutan Golongan Putri (Ustadzah) diprioritaskan agar mudah terfilter dan rapi.'
                    }
                    noPadding
                  >
                    <div className="w-full overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                            <th className="py-3 px-4 whitespace-nowrap">Nama &amp; NIP</th>
                            <th className="py-3 px-4 whitespace-nowrap">Ranah &amp; Jabatan</th>
                            <th className="py-3 px-4 whitespace-nowrap">Bidang, Divisi RBAC &amp; Komplek</th>
                            <th className="py-3 px-4 whitespace-nowrap">Aktivasi &amp; Kehadiran</th>
                            {rbac.canManageAsatidz && (
                              <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                          {(() => {
                            const q = stafSearch.trim().toLowerCase();
                            const filteredStaff = staff
                              .filter((st) => {
                                const ranahList = getStaffRanahList(st);
                                const isAsatidz = ranahList.includes('asatidz');
                                const isPengurus = ranahList.includes('pengurus');
                                const isDewanPengasuh = ranahList.includes('dewan_pengasuh');
                                const golongan = resolveStaffGolongan(st);
                                const isPutri =
                                  golongan === 'Putri' ||
                                  st.komplek === 'Putri' ||
                                  st.jenisKelamin === 'Putri';

                                if (isPembantuRestricted) {
                                  if (isDewanPengasuh || !isPutri) {
                                    return false;
                                  }
                                }

                                if (stafGolonganFilter === 'Putri') {
                                  if (!isAsatidz || !isPutri) return false;
                                } else if (stafGolonganFilter === 'pengurus_putri') {
                                  if (!isPengurus || !isPutri) return false;
                                } else if (stafGolonganFilter === 'Putra') {
                                  if (isPembantuRestricted || !isAsatidz || golongan !== 'Putra') {
                                    return false;
                                  }
                                } else if (stafGolonganFilter === 'pengurus_pengasuh') {
                                  if (!isPengurus && !isDewanPengasuh) {
                                    return false;
                                  }
                                }
                                if (!q) return true;
                                return (
                                  st.nama.toLowerCase().includes(q) ||
                                  st.nip.toLowerCase().includes(q) ||
                                  st.jabatan.toLowerCase().includes(q) ||
                                  st.bidang.toLowerCase().includes(q) ||
                                  (st.bidangPengurus ?? '').toLowerCase().includes(q) ||
                                  (st.komplekBinaan ?? '').toLowerCase().includes(q) ||
                                  (st.kelasDiampu ?? '').toLowerCase().includes(q)
                                );
                              })
                              .slice()
                              .sort((a, b) => {
                                const aPutri =
                                  resolveStaffGolongan(a) === 'Putri'
                                    ? 0
                                    : getStaffRanahList(a).includes('asatidz')
                                    ? 1
                                    : 2;
                                const bPutri =
                                  resolveStaffGolongan(b) === 'Putri'
                                    ? 0
                                    : getStaffRanahList(b).includes('asatidz')
                                    ? 1
                                    : 2;
                                return aPutri - bPutri;
                              });

                            if (filteredStaff.length === 0) {
                              return (
                                <tr>
                                  <td colSpan={rbac.canManageAsatidz ? 5 : 4} className="p-6">
                                    <EmptyState
                                      title={
                                        isPembantuRestricted
                                          ? 'Data SDM Putri Tidak Ditemukan'
                                          : 'Data SDM Tidak Ditemukan'
                                      }
                                      description="Ubah filter atau kata kunci pencarian, atau tambahkan data baru melalui tombol di atas."
                                    />
                                  </td>
                                </tr>
                              );
                            }

                            return filteredStaff.map((st) => {
                              const ranahList = getStaffRanahList(st);
                              const golongan = resolveStaffGolongan(st);
                              const isPutri =
                                golongan === 'Putri' ||
                                st.komplek === 'Putri' ||
                                st.jenisKelamin === 'Putri';
                              const isOwnRecord =
                                st.linkedUserId === user.id ||
                                st.nip.trim().toLowerCase() ===
                                  user.kodeIdentitas.trim().toLowerCase();
                              const canMutateRow =
                                rbac.isSuperadminPreview ||
                                (isPembantuRestricted &&
                                  isPutri &&
                                  !ranahList.includes('dewan_pengasuh'));
                              const validTasks = extractValidPengurusTasks(st.pengurusTasks);

                              return (
                                <tr key={st.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                                  <td className="py-3.5 px-4 whitespace-nowrap">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-semibold text-[#0C3B2E] dark:text-emerald-200">
                                        {st.nama}
                                      </span>
                                      {st.isAdminPembantu && (
                                        <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 border border-amber-300/70 dark:border-amber-700/60 text-[10px] font-bold text-[#855200] dark:text-amber-200">
                                          Admin Pembantu
                                        </span>
                                      )}
                                    </div>
                                    <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                                      {st.nip}
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-4 whitespace-nowrap">
                                    <div className="flex flex-wrap items-center gap-1 mb-1">
                                      {ranahList.map((r) => (
                                        <span
                                          key={r}
                                          className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/70 text-[#0B3D2E] dark:text-emerald-300 font-semibold text-[10px]"
                                        >
                                          {STAFF_RANAH_LABELS[r]}
                                        </span>
                                      ))}
                                      <span
                                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                          isPutri
                                            ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
                                            : golongan === 'Putra'
                                            ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                                            : 'bg-slate-100 dark:bg-[#132B23] border-slate-200 dark:border-[#214237] text-slate-700 dark:text-slate-200'
                                        }`}
                                      >
                                        {isPutri ? 'Putri' : golongan}
                                      </span>
                                    </div>
                                    <div className="font-medium text-[#14241E] dark:text-slate-100">
                                      {st.jabatan}
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">
                                    <div className="font-medium text-[#14241E] dark:text-slate-100">
                                      {st.bidang}
                                    </div>
                                    {st.komplekBinaan && (
                                      <div className="text-[11px] text-rose-700 dark:text-rose-300 font-medium mt-0.5">
                                        Komplek: {st.komplekBinaan} (Putri)
                                      </div>
                                    )}
                                    {ranahList.includes('pengurus') && (
                                      <div className="mt-1 space-y-1">
                                        <div className="text-[11px] font-semibold text-[#9A721A] dark:text-[#E8C55A]">
                                          Divisi: {st.bidangPengurus || 'Pilih saat aktivasi'}
                                        </div>
                                        <div className="flex flex-wrap gap-1">
                                          {validTasks.length > 0 ? (
                                            validTasks.map((task) => (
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
                                      <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                                        {st.kelasDiampu}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-3.5 px-4 whitespace-nowrap">
                                    <div className="flex flex-col gap-1">
                                      <StatusIndicator
                                        label={
                                          st.statusKehadiran === 'hadir'
                                            ? 'Hadir Bertugas'
                                            : st.statusKehadiran === 'tugas_luar'
                                            ? 'Tugas Luar'
                                            : 'Izin'
                                        }
                                        tone={st.statusKehadiran === 'hadir' ? 'success' : 'info'}
                                      />
                                      <span className="text-[11px] text-[#597067] dark:text-slate-400">
                                        {st.isActivated
                                          ? `Akun Aktif${st.username ? ` (@${st.username})` : ''}`
                                          : 'Siap Aktivasi Mandiri'}
                                      </span>
                                    </div>
                                  </td>
                                  {rbac.canManageAsatidz && (
                                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                      {canMutateRow ? (
                                        <div className="inline-flex items-center justify-end gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => openEditSdmModal(st)}
                                            title={`Edit ${st.nama}`}
                                            aria-label={`Edit ${st.nama}`}
                                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] text-[11px] font-semibold cursor-pointer"
                                          >
                                            <Pencil className="w-3 h-3" />
                                            <span>Edit</span>
                                          </button>
                                          {(!isOwnRecord || rbac.isSuperadminPreview) && (
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeleteSdm(st)}
                                              title={`Hapus ${st.nama}`}
                                              aria-label={`Hapus ${st.nama}`}
                                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-[11px] font-semibold cursor-pointer"
                                            >
                                              <Trash2 className="w-3 h-3" />
                                              <span>Hapus</span>
                                            </button>
                                          )}
                                        </div>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 text-[11px] text-[#647D73] dark:text-slate-400">
                                          <Lock className="w-3 h-3" />
                                          <span>Terkunci (Superadmin)</span>
                                        </span>
                                      )}
                                    </td>
                                  )}
                                </tr>
                              );
                            });
                          })()}
                        </tbody>
                      </table>
                    </div>
                  </DataPanel>
                </div>
              )}

              {adminTab === 'wali' && (
                <DataPanel
                  title="Data Wali Santri Terhubung Resmi"
                  subtitle="Kelola tautan Ayah/Ibu dan kode aktivasi pada menu Manajemen Akun & Audit."
                  action={
                    <button
                      type="button"
                      onClick={() => setSection('manajemen_akun')}
                      className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer"
                    >
                      Kelola Tautan &amp; Akun →
                    </button>
                  }
                  noPadding
                >
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Nama Wali &amp; ID</th>
                          <th className="py-3 px-4 whitespace-nowrap">Hubungan</th>
                          <th className="py-3 px-4 whitespace-nowrap">Santri Terhubung</th>
                          <th className="py-3 px-4 whitespace-nowrap">Status Akun</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        {accounts
                          .filter((a) => a.role === 'wali_santri')
                          .map((w) => (
                            <tr key={w.id}>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{w.nama}</div>
                                <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                                  {w.kodeIdentitas}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 text-[#14241E] dark:text-slate-100 whitespace-nowrap">
                                {w.hubunganWali ?? 'Wali'}
                              </td>
                              <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">
                                {(w.anakIds ?? [])
                                  .map((cid) => santri.find((s) => s.id === cid)?.nama ?? cid)
                                  .join(', ')}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <StatusIndicator
                                  label={w.isActivated ? 'Aktif' : 'Menunggu Aktivasi'}
                                  tone={w.isActivated ? 'success' : 'warning'}
                                />
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              )}

              {adminTab === 'kelas_kamar' && (
                <Suspense fallback={<PortalSuspenseFallback label="Memuat master akademik..." />}>
                  <KelasAsramaManager
                    initialTab={activeMasterSubTab}
                    activeTab={activeMasterSubTab}
                    onTabChange={setActiveMasterSubTab}
                    selectedAsramaId={selectedAsramaId}
                    onSelectAsramaId={setSelectedAsramaId}
                    kelasList={kelas}
                    daerahList={daerahAsrama}
                    kamarList={kamarAsrama}
                    santriList={santri}
                    staffList={staff}
                    jenjangList={jenjangList}
                    mataPelajaranList={mataPelajaranList}
                    jadwalPelajaranList={jadwalPelajaranList}
                    raporConfig={raporConfig}
                    canManage={true}
                    lockedKomplek={
                      !rbac.isSuperadminPreview && user.komplek === 'Putri' ? 'Putri' : undefined
                    }
                    onCreateKelas={handleCreateKelas}
                    onUpdateKelas={handleUpdateKelas}
                    onDeleteKelas={handleDeleteKelas}
                    onImportKelas={handleImportKelas}
                    onCreateDaerah={handleCreateDaerah}
                    onUpdateDaerah={handleUpdateDaerah}
                    onDeleteDaerah={handleDeleteDaerah}
                    onCreateKamar={handleCreateKamar}
                    onUpdateKamar={handleUpdateKamar}
                    onDeleteKamar={handleDeleteKamar}
                    onCreateJenjang={handleCreateJenjang}
                    onUpdateJenjang={handleUpdateJenjang}
                    onDeleteJenjang={handleDeleteJenjang}
                    onCreateMapel={handleCreateMapel}
                    onUpdateMapel={handleUpdateMapel}
                    onDeleteMapel={handleDeleteMapel}
                    onImportMapel={handleImportMapel}
                    onUpdateRaporConfig={handleUpdateRaporConfig}
                    onCreateJadwal={handleCreateJadwal}
                    onUpdateJadwal={handleUpdateJadwal}
                    onDeleteJadwal={handleDeleteJadwal}
                  />
                </Suspense>
              )}
            </div>
          )}

          {/* PENDAFTARAN SANTRI BARU (PSB 2 KOLOM LENGKAP) */}
          {section === 'psb' && rbac.allowedSections.has('psb') && (
            <div className="space-y-6">
              <PageHeader
                title="Pendaftaran Santri Baru (PSB)"
                subtitle="Formulir penerimaan santri baru lengkap (penempatan kelas/halaqah, daerah/asrama, kamar, wilayah administrasi berjenjang, serta biodata orang tua/wali)."
              />

              <Suspense fallback={<PortalSuspenseFallback label="Memuat formulir PSB..." />}>
                <PsbRegistrationModule
                  santriList={scopedSantri}
                  kelasList={kelas}
                  daerahList={daerahAsrama}
                  kamarList={kamarAsrama}
                  jenjangList={jenjangList}
                  canManage={rbac.canPsbAdmin}
                  lockedKomplek={
                    !rbac.isSuperadminPreview && user.komplek === 'Putri' ? 'Putri' : undefined
                  }
                  isAdmin={user.role === 'superadmin' || user.authenticatedRole === 'superadmin'}
                  onCreateSantri={handleCreateSantriPsb}
                  onUpdateSantriStatus={handleActivateSantri}
                  onOpenMasterSetup={(tab) => {
                    setActiveMasterSubTab(tab);
                    setAdminTab('kelas_kamar');
                    setSection('santri');
                  }}
                />
              </Suspense>
            </div>
          )}

          {/* KEAMANAN & KEDISIPLINAN */}
          {section === 'keamanan' && rbac.allowedSections.has('keamanan') && (
            <div className="space-y-6">
              <PageHeader
                title="Keamanan & Kedisiplinan Santri"
                subtitle="Catat apresiasi keteladanan maupun pelanggaran tata tertib untuk memperbarui poin kedisiplinan santri."
                action={
                  <button
                    type="button"
                    onClick={() => {
                      setDspSantriId(scopedSantri[0]?.id ?? santri[0]?.id ?? '');
                      setDisiplinModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                    <span>Catat Kedisiplinan</span>
                  </button>
                }
              />

              <DataPanel title="Buku Log Keamanan & Kedisiplinan" noPadding>
                {kedisiplinan.length === 0 ? (
                  <EmptyState
                    title="Belum ada catatan kedisiplinan"
                    description="Catat apresiasi atau pembinaan ketertiban asrama di sini."
                  />
                ) : (
                  <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                    {kedisiplinan.map((d) => (
                      <div
                        key={d.id}
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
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
                        <span
                          className={`font-mono font-bold tabular-nums shrink-0 ${
                            d.poin >= 0 ? 'text-[#157347] dark:text-emerald-300' : 'text-[#B91C1C] dark:text-rose-300'
                          }`}
                        >
                          {d.poin > 0 ? `+${d.poin}` : d.poin} poin
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </DataPanel>
            </div>
          )}

          {/* PENGELOLAAN KEUANGAN (KAS UTAMA + PRIVASI & KAS KHUSUS SANTRI) */}
          {section === 'keuangan' && (rbac.canKasUtama || rbac.canKasSantri) && (
            <div className="space-y-6">
              <PageHeader
                title={
                  rbac.canKasUtama
                    ? `Pengelolaan Keuangan Pesantren (${selectedKomplek})`
                    : `Kas Khusus Santri Rp 10.000/Bulan (${selectedKomplek})`
                }
                subtitle={
                  rbac.canKasUtama
                    ? 'Verifikasi syahriah, kontrol privasi Kas Utama terhadap Dewan Pengasuh, dan pengelolaan iuran Kas Santri.'
                    : 'Pencatatan dan pelaporan iuran Kas Santri sebesar Rp 10.000 per bulan.'
                }
                action={
                  keuanganTab === 'kas_utama' && canManageKasUtama ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setTghSantriId(scopedSantri[0]?.id ?? santri[0]?.id ?? '');
                          setTghFormError(null);
                          setTagihanModal(true);
                        }}
                        className="px-3.5 py-2 rounded-lg border border-[#0C3B2E] dark:border-[#D4AF37]/70 text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        + Tagihan SPP
                      </button>
                      <button
                        type="button"
                        onClick={openCreateKasModal}
                        className="px-3.5 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        + Catat Kas
                      </button>
                    </div>
                  ) : undefined
                }
              />

              {/* Sub-tabs Keuangan: Kas Utama vs Kas Khusus Santri */}
              <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-xl gap-1">
                {rbac.canKasUtama && (
                  <button
                    type="button"
                    onClick={() => setKeuanganTab('kas_utama')}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                      keuanganTab === 'kas_utama'
                        ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                        : 'text-[#526B61] dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]'
                    }`}
                  >
                    Kas Utama (Syahriah &amp; Kas Pondok)
                  </button>
                )}
                {rbac.canKasSantri && (
                  <button
                    type="button"
                    onClick={() => setKeuanganTab('kas_santri')}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                      keuanganTab === 'kas_santri'
                        ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                        : 'text-[#526B61] dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]'
                    }`}
                  >
                    Kas Khusus Santri (Rp 10.000 / Bulan)
                  </button>
                )}
              </div>

              {keuanganTab === 'kas_utama' && rbac.canKasUtama && (
                <>
                  {/* Kontrol Privasi Kas Utama oleh Bendahara Utama */}
                  <div className="rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-gradient-to-r from-amber-50/90 dark:from-amber-950/40 via-white dark:via-[#0D201A] to-emerald-50/70 dark:to-emerald-950/40 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[#0B3D2E]/10 dark:bg-emerald-950/60 text-[#0B3D2E] dark:text-emerald-200 flex items-center justify-center shrink-0">
                        {keuanganConfig?.tampilkanKasUtamaKePengasuh ? (
                          <Eye className="w-5 h-5" />
                        ) : (
                          <EyeOff className="w-5 h-5 text-[#9A721A] dark:text-[#E8C55A]" />
                        )}
                      </div>
                      <div>
                        <div className="text-xs font-bold text-[#0B3D2E] dark:text-emerald-200 flex items-center gap-2">
                          <span>Privasi Kas Utama &amp; Syahriah terhadap Dewan Pengasuh</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              keuanganConfig?.tampilkanKasUtamaKePengasuh
                                ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {keuanganConfig?.tampilkanKasUtamaKePengasuh
                              ? 'Ditampilkan'
                              : 'Diprivasi (Tersembunyi)'}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5 leading-relaxed">
                          {keuanganConfig?.tampilkanKasUtamaKePengasuh
                            ? 'Dewan Pengasuh saat ini dapat melihat ringkasan saldo, tagihan Syahriah, dan mutasi Kas Utama.'
                            : 'Default privasi aktif: Dewan Pengasuh hanya melihat Kas Santri (Rp 10.000/bln). Rincian Kas Utama & Syahriah disembunyikan sampai Anda membukanya.'}
                        </p>
                      </div>
                    </div>
                    {canManageKasUtama && (
                      <button
                        type="button"
                        disabled={savingPrivacy}
                        onClick={() => void handleToggleKasUtamaPrivacy()}
                        className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
                          keuanganConfig?.tampilkanKasUtamaKePengasuh
                            ? 'border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-900 dark:text-amber-200'
                            : 'bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white'
                        }`}
                      >
                        {savingPrivacy
                          ? 'Menyimpan...'
                          : keuanganConfig?.tampilkanKasUtamaKePengasuh
                          ? 'Sembunyikan dari Pengasuh'
                          : 'Tampilkan ke Pengasuh'}
                      </button>
                    )}
                  </div>

              <div className={kpiGridClass}>
                <MetricTile
                  label="Pemasukan Tercatat"
                  value={formatRupiah(totalMasuk)}
                  detail="Filter mutasi pemasukan"
                  accent="emerald"
                  icon={Wallet}
                  onClick={() => {
                    setKeuanganKasFilter('pemasukan');
                    kasPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Pengeluaran Tercatat"
                  value={formatRupiah(totalKeluar)}
                  detail="Filter mutasi pengeluaran"
                  accent="blue"
                  icon={FileSpreadsheet}
                  onClick={() => {
                    setKeuanganKasFilter('pengeluaran');
                    kasPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label="Saldo Kas Saat Ini"
                  value={formatRupiah(totalMasuk - totalKeluar)}
                  detail="Lihat semua mutasi kas"
                  accent="amber"
                  icon={Wallet}
                  onClick={() => {
                    setKeuanganKasFilter('semua');
                    kasPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
                <MetricTile
                  label={`Tunggakan SPP (${selectedKomplek})`}
                  value={formatRupiah(
                    scopedTagihan
                      .filter((t) => t.status === 'belum_bayar')
                      .reduce((a, b) => a + b.nominal, 0)
                  )}
                  detail={`${scopedTagihan.filter((t) => t.status === 'belum_bayar').length} belum lunas`}
                  accent={
                    scopedTagihan.some((t) => t.status === 'belum_bayar') ? 'danger' : 'teal'
                  }
                  icon={Shield}
                  onClick={() => {
                    setKeuanganTagihanFilter('belum_bayar');
                    tagihanPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                />
              </div>

              <div ref={tagihanPanelRef} className="scroll-mt-4 space-y-3">
                {waitingPayCount > 0 && keuanganTagihanFilter !== 'menunggu_verifikasi' && (
                  <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/40 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-amber-950 dark:text-amber-200">
                      Ada <strong>{waitingPayCount}</strong> konfirmasi pembayaran dari Wali Santri yang menunggu verifikasi Bendahara.
                    </span>
                    <button
                      type="button"
                      onClick={() => setKeuanganTagihanFilter('menunggu_verifikasi')}
                      className="px-3 py-1.5 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Buka Antrean Cek Bayar
                    </button>
                  </div>
                )}

                <DataPanel
                  title="Tagihan Syahriah, Tunggakan & Verifikasi Pembayaran"
                  action={
                    <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                      {(
                        [
                          { id: 'semua', label: 'Semua' },
                          { id: 'belum_bayar', label: 'Tunggakan' },
                          {
                            id: 'menunggu_verifikasi',
                            label: waitingPayCount > 0 ? `Cek Bayar (${waitingPayCount})` : 'Cek Bayar',
                          },
                          { id: 'lunas', label: 'Lunas' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setKeuanganTagihanFilter(f.id)}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                            keuanganTagihanFilter === f.id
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
                        <th className="py-3 px-4 whitespace-nowrap">Santri &amp; Kode</th>
                        <th className="py-3 px-4 whitespace-nowrap">Periode</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Nominal</th>
                        <th className="py-3 px-4 whitespace-nowrap">Status</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Verifikasi &amp; Aksi</th>
                      </tr>
                    </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {(() => {
                          const filteredRows = scopedTagihan.filter((t) =>
                            keuanganTagihanFilter === 'semua'
                              ? true
                              : t.status === keuanganTagihanFilter
                          );
                          if (filteredRows.length === 0) {
                            return (
                              <tr>
                                <td
                                  colSpan={5}
                                  className="py-8 px-4 text-center text-xs text-[#647D73] dark:text-slate-400"
                                >
                                  {keuanganTagihanFilter === 'menunggu_verifikasi'
                                    ? 'Belum ada konfirmasi pembayaran dari Wali Santri pada antrean Cek Bayar.'
                                    : 'Tidak ada data tagihan pada filter ini.'}
                                </td>
                              </tr>
                            );
                          }
                          return filteredRows.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{t.namaSantri}</div>
                            <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                              {t.kodeTagihan}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div>{t.periode}</div>
                            <div className="text-[11px] text-[#597067] dark:text-slate-300">
                              Jatuh tempo {formatDateId(t.jatuhTempo)}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                            {formatRupiah(t.nominal)}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <StatusIndicator
                              label={
                                t.status === 'lunas'
                                  ? 'Lunas Terverifikasi'
                                  : t.status === 'menunggu_verifikasi'
                                  ? 'Menunggu Verifikasi Bendahara'
                                  : 'Tunggakan'
                              }
                              tone={
                                t.status === 'lunas'
                                  ? 'success'
                                  : t.status === 'menunggu_verifikasi'
                                  ? 'warning'
                                  : 'danger'
                              }
                            />
                            {t.status === 'menunggu_verifikasi' && (t.metodeBayar || t.tanggalBayar) && (
                              <div className="text-[11px] text-[#9A6700] dark:text-amber-300 mt-1">
                                {[t.metodeBayar, t.tanggalBayar ? formatDateId(t.tanggalBayar) : null]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                            {t.catatan && (
                              <div className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5">{t.catatan}</div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {canManageKasUtama ? (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {t.status !== 'lunas' ? (
                                  <button
                                    type="button"
                                    disabled={verifyingTagihanId === t.id || processingKeuanganId === t.id}
                                    onClick={() => void handleVerifyPayment(t.id)}
                                    className="px-3 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                                  >
                                    {verifyingTagihanId === t.id
                                      ? 'Memverifikasi...'
                                      : t.status === 'menunggu_verifikasi'
                                      ? 'Konfirmasi & Sahkan Lunas'
                                      : 'Sahkan Lunas'}
                                  </button>
                                ) : (
                                  <>
                                    <span className="text-[11px] text-[#647D73] dark:text-slate-400 mr-1">
                                      {formatDateId(t.tanggalBayar)}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={processingKeuanganId === t.id}
                                      onClick={() => setConfirmRevertTagihan(t)}
                                      className="px-2.5 py-1.5 rounded-md border border-amber-300 dark:border-amber-700/70 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/50 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                                    >
                                      Batalkan Lunas
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  title="Hapus Tagihan Syahriah"
                                  aria-label={`Hapus tagihan ${t.kodeTagihan}`}
                                  disabled={verifyingTagihanId === t.id || processingKeuanganId === t.id}
                                  onClick={() => setConfirmDeleteTagihan(t)}
                                  className="inline-flex items-center justify-center p-1.5 rounded-md border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer disabled:opacity-60"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#647D73] dark:text-slate-400">
                                {t.status === 'lunas'
                                  ? formatDateId(t.tanggalBayar)
                                  : 'Khusus Bendahara Utama'}
                              </span>
                            )}
                          </td>
                        </tr>
                          ));
                        })()}
                    </tbody>
                  </table>
                </div>
                </DataPanel>
              </div>

              <div ref={kasPanelRef} className="scroll-mt-4">
                <DataPanel
                  title="Riwayat Mutasi Kas Operasional"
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
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Tanggal</th>
                          <th className="py-3 px-4 whitespace-nowrap">Kategori &amp; Keterangan</th>
                          <th className="py-3 px-4 whitespace-nowrap">Dicatat Oleh</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Nominal</th>
                          {canManageKasUtama && (
                            <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        {kas
                          .filter((k) =>
                            keuanganKasFilter === 'semua' ? true : k.jenis === keuanganKasFilter
                          )
                          .map((k) => (
                          <tr key={k.id}>
                            <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                              {formatDateId(k.tanggal)}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-semibold text-[#14241E] dark:text-slate-100">{k.kategori}</div>
                              <div className="text-[#597067] dark:text-slate-300">{k.keterangan}</div>
                            </td>
                            <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{k.dicatatOleh}</td>
                            <td
                              className={`py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                                k.jenis === 'pemasukan' ? 'text-[#157347] dark:text-emerald-300' : 'text-[#B91C1C] dark:text-rose-300'
                              }`}
                            >
                              {k.jenis === 'pemasukan' ? '+' : '-'} {formatRupiah(k.nominal)}
                            </td>
                            {canManageKasUtama && (
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    title="Ubah Mutasi Kas"
                                    aria-label={`Ubah mutasi kas ${k.kategori}`}
                                    disabled={processingKeuanganId === k.id}
                                    onClick={() => openEditKasModal(k)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    <span>Ubah</span>
                                  </button>
                                  <button
                                    type="button"
                                    title="Hapus Mutasi Kas"
                                    aria-label={`Hapus mutasi kas ${k.kategori}`}
                                    disabled={processingKeuanganId === k.id}
                                    onClick={() => setConfirmDeleteKas(k)}
                                    className="inline-flex items-center justify-center p-1.5 rounded-md border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer disabled:opacity-60"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              </div>
                </>
              )}

              {/* TAB KAS KHUSUS SANTRI (RP 10.000 / BULAN) */}
              {keuanganTab === 'kas_santri' && rbac.canKasSantri && (
                <div className="space-y-5">
                  <div className={threeCardGridClass}>
                    <MetricTile
                      label="Total Terkumpul (Semua Bulan)"
                      value={formatRupiah(kasSantriData?.summary.totalTerkumpul ?? 0)}
                      detail="Akumulasi kas santri lunas"
                      accent="emerald"
                      icon={Wallet}
                    />
                    <MetricTile
                      label={`Pemasukan Periode ${kasSantriPeriode}`}
                      value={formatRupiah(kasSantriData?.summary.saldoPeriodeIni ?? 0)}
                      detail="Iuran wajib Rp 10.000 / bulan"
                      accent="amber"
                      icon={CheckCircle2}
                    />
                    <MetricTile
                      label="Kepatuhan Bulan Ini"
                      value={`${kasSantriData?.summary.lunasCount ?? 0} / ${kasSantriData?.summary.totalSantriAktif ?? 0}`}
                      detail={`${kasSantriData?.summary.belumBayarCount ?? 0} santri belum bayar`}
                      accent="teal"
                      icon={Users}
                    />
                  </div>

                  <DataPanel
                    title={`Buku Setoran Kas Santri · Periode ${kasSantriPeriode}`}
                    subtitle="Iuran Kas Santri sebesar Rp 10.000 / bulan. Klik tombol untuk mencatat pelunasan atau membatalkan."
                    action={
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="month"
                          value={kasSantriPeriode}
                          onChange={(e) => {
                            const next = e.target.value;
                            if (/^\d{4}-\d{2}$/.test(next)) {
                              setKasSantriPeriode(next);
                            }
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

                    {(() => {
                      const rows = (kasSantriData?.records ?? []).filter((rec) => {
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
                      });

                      if (rows.length === 0) {
                        return (
                          <div className="p-5">
                            <EmptyState
                              title="Tidak ada data kas santri"
                              description="Ubah filter status atau kata kunci pencarian."
                            />
                          </div>
                        );
                      }

                      return (
                        <div className="w-full overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                                <th className="py-3 px-4 whitespace-nowrap">Santri &amp; NIS</th>
                                <th className="py-3 px-4 whitespace-nowrap">Asrama</th>
                                <th className="py-3 px-4 text-right whitespace-nowrap">Iuran</th>
                                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                                <th className="py-3 px-4 whitespace-nowrap">Tanggal &amp; Pencatat</th>
                                <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                              {rows.map((rec) => (
                                <tr key={rec.santriId} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                                  <td className="py-3 px-4 whitespace-nowrap">
                                    <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{rec.namaSantri}</div>
                                    <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                                      NIS {rec.nisSantri}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{rec.asrama}</td>
                                  <td className="py-3 px-4 text-right font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                                    {formatRupiah(rec.nominal)}
                                  </td>
                                  <td className="py-3 px-4 whitespace-nowrap">
                                    <StatusIndicator
                                      label={rec.status === 'lunas' ? 'Lunas' : 'Belum Bayar'}
                                      tone={rec.status === 'lunas' ? 'success' : 'warning'}
                                    />
                                  </td>
                                  <td className="py-3 px-4 text-[#597067] dark:text-slate-300 whitespace-nowrap">
                                    {rec.tanggalSetor
                                      ? `${formatDateId(rec.tanggalSetor)} · ${rec.dicatatOleh ?? '-'}`
                                      : '—'}
                                  </td>
                                  <td className="py-3 px-4 text-right whitespace-nowrap">
                                    {canManageKasSantri ? (
                                      <button
                                        type="button"
                                        disabled={togglingKasSantriId === rec.santriId}
                                        onClick={() => void handleToggleKasSantri(rec)}
                                        className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                                          rec.status === 'lunas'
                                            ? 'border border-slate-300 dark:border-[#214237] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B3D32]'
                                            : 'bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white'
                                        }`}
                                      >
                                        {togglingKasSantriId === rec.santriId
                                          ? 'Memproses...'
                                          : rec.status === 'lunas'
                                          ? 'Batalkan Lunas'
                                          : 'Tandai Lunas'}
                                      </button>
                                    ) : (
                                      <span className="text-[11px] text-[#647D73] dark:text-slate-400">
                                        Khusus Bendahara
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}
                  </DataPanel>
                </div>
              )}
            </div>
          )}

          {/* REKAP LAPORAN TERPADU & RAPOR SANTRI */}
          {section === 'rekap_santri' && rbac.allowedSections.has('rekap_santri') && (
            <div className="space-y-6">
              <PageHeader
                title="Rapor & Rekap Laporan Per Santri"
                subtitle="Rekap nilai otomatis per kelas/mapel, sikap, rekap kehadiran & perizinan, review rapor, serta evaluasi terpadu 4 pilar."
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
                <Suspense fallback={<PortalSuspenseFallback label="Memuat modul rapor santri..." />}>
                  <RaporSantriModule
                    santriList={scopedSantri}
                    kelasList={kelas}
                    mataPelajaranList={mataPelajaranList}
                    nilai={nilai}
                    absensi={absensi}
                    perizinan={scopedPerizinan}
                    raporList={raporList}
                    raporConfig={raporConfig}
                    staffList={staff}
                    canEdit={
                      rbac.canKesantrian ||
                      rbac.canPsbAdmin ||
                      rbac.isSuperadminPreview ||
                      rbac.isDefaultFullAccess
                    }
                    onReload={loadData}
                  />
                </Suspense>
              ) : (
                <Suspense fallback={<PortalSuspenseFallback label="Memuat rekap santri..." />}>
                  <SantriComprehensiveReport
                    santriList={scopedSantri}
                    kelasList={kelas}
                    absensi={absensi}
                    nilai={nilai}
                    hafalan={hafalan}
                    perizinan={scopedPerizinan}
                    kedisiplinan={kedisiplinan}
                    liburanData={liburanData}
                    canRecordDisiplin={
                      rbac.canKeamanan || rbac.canKesantrian || rbac.isSuperadminPreview
                    }
                    securityRestrictionLabel={
                      !rbac.canKeamanan && !rbac.isSuperadminPreview
                        ? 'Akses Khusus Divisi Keamanan'
                        : undefined
                    }
                    onReload={loadData}
                  />
                </Suspense>
              )}
            </div>
          )}

          {section !== 'ringkasan' && !rbac.allowedSections.has(section) && (
            <DataPanel title="Akses Dibatasi Sesuai Bidang Tugas">
              <div className="flex items-start gap-3 text-xs text-[#4C635A] dark:text-slate-300">
                <Lock className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-2">
                  <p>
                    Menu ini tidak termasuk dalam lingkup wewenang tugas{' '}
                    <strong>{rbac.bidangLabel}</strong>.
                    {(section === 'perizinan' ||
                      section === 'mode_liburan' ||
                      section === 'pemantauan_pulang' ||
                      section === 'keamanan') &&
                      !rbac.canKeamanan && (
                        <span className="block mt-1 font-semibold text-amber-800 dark:text-amber-300">
                          Akses Khusus Divisi Keamanan
                        </span>
                      )}
                  </p>
                  <button
                    type="button"
                    onClick={() => setSection('ringkasan')}
                    className="px-3.5 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer"
                  >
                    Kembali ke Beranda Pengurus
                  </button>
                </div>
              </div>
            </DataPanel>
          )}

          {/* MANAJEMEN AKUN & AUDIT LOG KEAMANAN */}
          {section === 'manajemen_akun' && rbac.allowedSections.has('manajemen_akun') && (
            <div className="space-y-6">
              <PageHeader
                title="Manajemen Akun Pengguna & Audit Log Keamanan"
                subtitle="Kelola pembuatan akun, kode aktivasi santri dan wali, tautan resmi wali–anak, reset password, serta audit keamanan sistem."
              />
              <Suspense fallback={<PortalSuspenseFallback label="Memuat manajemen akun..." />}>
                <ManajemenAkunModule
                  currentUser={user}
                  accounts={accounts}
                  auditLogs={auditLogs}
                  santriList={santri}
                  onReload={loadData}
                />
              </Suspense>
            </div>
          )}

          {/* LAPORAN TERPADU, EKSPOR EXCEL/PDF & JADWAL HARIAN */}
          {section === 'laporan_jadwal' && rbac.allowedSections.has('laporan_jadwal') && (
            <div className="space-y-6">
              <PageHeader
                title="Laporan Terpadu & Manajemen Jadwal Harian"
                subtitle={`Rekap keuangan, santri, perizinan (${selectedKomplek}), ekspor Excel/PDF, dan jadwal harian pesantren.`}
              />
              <Suspense fallback={<PortalSuspenseFallback label="Memuat laporan & jadwal..." />}>
                <LaporanJadwalTerpaduModule
                  user={user}
                  komplek={selectedKomplek}
                  santri={scopedSantri}
                  absensi={absensi}
                  nilai={nilai}
                  kedisiplinan={kedisiplinan}
                  perizinan={scopedPerizinan}
                  tagihan={scopedTagihan}
                  kas={kas}
                  jadwalHarian={jadwalHarian}
                  canEditJadwal={
                    rbac.canKeamanan ||
                    rbac.canKesantrian ||
                    rbac.canPsbAdmin ||
                    rbac.isSuperadminPreview
                  }
                  canViewKeuangan={
                    rbac.canKasUtama || rbac.canKasSantri || rbac.isSuperadminPreview
                  }
                  onReload={loadData}
                />
              </Suspense>
            </div>
          )}

          {/* PENGUMUMAN PESANTREN */}
          {section === 'pengumuman' && rbac.allowedSections.has('pengumuman') && (
            <div className="space-y-6">
              <PageHeader
                title="Pengumuman Pesantren"
                subtitle="Publikasikan edaran resmi kepada Wali Santri, Santri, Asatidz, dan Pengasuh."
                action={
                  <button
                    type="button"
                    onClick={openCreatePengumumanModal}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                    <span>Buat Pengumuman</span>
                  </button>
                }
              />

              {/* Bar Filter Audiens & Status (terhubung langsung ke daftar yang dirender) */}
              <DataPanel>
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#4C635A] dark:text-slate-300">
                      Filter Audiens
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'all', label: 'Semua' },
                          { id: 'umum', label: 'Umum' },
                          { id: 'dewan_pengasuh', label: 'Dewan Pengasuh' },
                          { id: 'pengurus', label: 'Pengurus' },
                          { id: 'asatidz', label: 'Asatidz' },
                          { id: 'santri', label: 'Santri' },
                          { id: 'wali_santri', label: 'Wali Santri' },
                        ] as const
                      ).map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setPgmAudienceFilter(chip.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                            pgmAudienceFilter === chip.id
                              ? 'bg-[#0C3B2E] dark:bg-[#14533E] text-[#F5DC87] border-[#D4AF37]/70'
                              : 'bg-white dark:bg-[#0D201A] text-[#384E45] dark:text-slate-300 border-[#CBD7D1] dark:border-[#214237] hover:border-[#0C3B2E]/50'
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-[#EDF3F0] dark:border-[#19332A]">
                    <div className="text-[11px] font-semibold text-[#4C635A] dark:text-slate-300">
                      Filter Durasi Hapus Otomatis
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPgmTtlFilter('all')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                          pgmTtlFilter === 'all'
                            ? 'bg-[#0C3B2E] dark:bg-[#14533E] text-[#F5DC87] border-[#D4AF37]/70'
                            : 'bg-white dark:bg-[#0D201A] text-[#384E45] dark:text-slate-300 border-[#CBD7D1] dark:border-[#214237] hover:border-[#0C3B2E]/50'
                        }`}
                      >
                        Semua Durasi
                      </button>
                      {ANNOUNCEMENT_TTL_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPgmTtlFilter(opt.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                            pgmTtlFilter === opt.id
                              ? 'bg-[#0C3B2E] dark:bg-[#14533E] text-[#F5DC87] border-[#D4AF37]/70'
                              : 'bg-white dark:bg-[#0D201A] text-[#384E45] dark:text-slate-300 border-[#CBD7D1] dark:border-[#214237] hover:border-[#0C3B2E]/50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-[#EDF3F0] dark:border-[#19332A]">
                    <div className="text-[11px] font-semibold text-[#4C635A] dark:text-slate-300">
                      Filter Status
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { id: 'all', label: 'Semua Status' },
                            { id: 'aktif', label: 'Aktif' },
                            { id: 'penting', label: 'Penting' },
                            { id: 'tersemat', label: 'Tersemat' },
                            { id: 'segera_berakhir', label: 'Segera Berakhir' },
                            { id: 'ticker', label: 'Ticker' },
                          ] as const
                        ).map((chip) => (
                          <button
                            key={chip.id}
                            type="button"
                            onClick={() => setPgmStatusFilter(chip.id)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                              pgmStatusFilter === chip.id
                                ? 'bg-[#D4AF37] text-[#071F18] border-[#D4AF37]'
                                : 'bg-white dark:bg-[#0D201A] text-[#384E45] dark:text-slate-300 border-[#CBD7D1] dark:border-[#214237] hover:border-[#0C3B2E]/50'
                            }`}
                          >
                            {chip.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2 text-[11px] text-[#597067] dark:text-slate-300 tabular-nums">
                        <span>
                          {pgmQueryLoading
                            ? 'Memuat filter...'
                            : `Menampilkan ${filteredPengumuman.length} dari ${visiblePengumuman.length}`}
                        </span>
                        {(pgmAudienceFilter !== 'all' ||
                          pgmTtlFilter !== 'all' ||
                          pgmStatusFilter !== 'all') && (
                          <button
                            type="button"
                            onClick={() => {
                              setPgmAudienceFilter('all');
                              setPgmTtlFilter('all');
                              setPgmStatusFilter('all');
                            }}
                            className="font-semibold text-[#0C3B2E] dark:text-[#E3BA54] underline cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </DataPanel>

              <div className="space-y-4">
                {filteredPengumuman.length === 0 ? (
                  <DataPanel>
                    <p className="text-sm text-[#597067] dark:text-slate-300">
                      {visiblePengumuman.length === 0
                        ? 'Belum ada pengumuman aktif untuk peran akun Anda saat ini.'
                        : 'Tidak ada pengumuman yang cocok dengan filter audiens, durasi, atau status yang dipilih.'}
                    </p>
                  </DataPanel>
                ) : (
                  filteredPengumuman.map((p) => {
                    const expiringSoon = isAnnouncementExpiringSoon(p);
                    const isConfirmingDelete = confirmDeletePgmId === p.id;
                    const isDeleting = deletingPgmId === p.id;
                    return (
                      <DataPanel key={p.id}>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#597067] dark:text-slate-300 mb-1.5">
                          <span>
                            {p.kategori} · {formatDateId(p.tanggalPublikasi)}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {p.pinned === true && (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-[#0C3B2E] dark:text-emerald-200 border border-[#1C6B54]/30 text-[11px] font-semibold">
                                Tersemat
                              </span>
                            )}
                            {p.showInTicker === true && (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-[#9A721A] dark:text-[#E8C55A] border border-[#D4AF37]/50 text-[11px] font-semibold">
                                Tayang di Ticker
                              </span>
                            )}
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#0C3B2E]/10 dark:bg-[#14533E]/60 text-[#0C3B2E] dark:text-[#E3BA54] border border-[#0C3B2E]/20 dark:border-[#D4AF37]/30 text-[11px] font-semibold">
                              Sasaran: {formatAnnouncementTargetLabel(p)}
                            </span>
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-50 dark:bg-[#0D201A] text-[#526B61] dark:text-slate-300 border border-[#CBD7D1] dark:border-[#214237] text-[11px] font-semibold">
                              Durasi: {formatAnnouncementTtlLabel(p.ttlOption)}
                            </span>
                            {p.expiresAt && (
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                                  expiringSoon
                                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-200 border-rose-300 dark:border-rose-700/60'
                                    : 'bg-slate-50 dark:bg-[#0D201A] text-[#526B61] dark:text-slate-300 border-[#CBD7D1] dark:border-[#214237]'
                                }`}
                              >
                                {expiringSoon
                                  ? `Segera berakhir (${formatDateId(p.expiresAt.slice(0, 10))})`
                                  : `Berakhir ${formatDateId(p.expiresAt.slice(0, 10))}`}
                              </span>
                            )}
                            {p.prioritas === 'penting' && (
                              <StatusIndicator label="Prioritas Penting" tone="warning" />
                            )}
                          </div>
                        </div>
                        <h3 className="font-display text-base font-bold text-[#0C3B2E] dark:text-emerald-200">
                          {p.judul}
                        </h3>
                        <p className="mt-2 text-sm text-[#384E45] dark:text-slate-200 leading-relaxed">
                          {p.isi}
                        </p>
                        <div className="mt-3 pt-3 border-t border-[#EDF3F0] dark:border-[#19332A] flex flex-wrap items-center justify-between gap-2 text-xs text-[#647D73] dark:text-slate-400">
                          <span>
                            {p.penulis} · {p.jabatanPenulis}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditPengumumanModal(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#CBD7D1] dark:border-[#214237] hover:bg-[#EDF5F0] dark:hover:bg-[#132B23] text-[#0C3B2E] dark:text-emerald-200 text-[11px] font-semibold cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit / Atur</span>
                            </button>

                            {isTrueSuperadminAccount(user) &&
                              (isConfirmingDelete ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => setConfirmDeletePgmId(null)}
                                    className="px-2.5 py-1 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-[#597067] dark:text-slate-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    Batal
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => void handleDeletePengumuman(p.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>{isDeleting ? 'Menghapus...' : 'Ya, Hapus'}</span>
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeletePgmId(p.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-800/70 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[11px] font-semibold cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Hapus</span>
                                </button>
                              ))}
                          </div>
                        </div>
                      </DataPanel>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* AKUN SAYA */}
          {section === 'akun' && (
            <AkunModule
              user={user}
              onUserUpdated={onUserUpdated}
              mataPelajaranList={mataPelajaranList}
              staffActivityStats={pengurusActivityStats}
              onLogout={onLogout}
            />
          )}
        </div>
      )}

      {/* Modal Kedisiplinan */}
      <Modal
        open={disiplinModal}
        onClose={() => setDisiplinModal(false)}
        title="Catat Kedisiplinan / Apresiasi Santri"
      >
        <form onSubmit={handleCreateDisiplin} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Santri</label>
            <select
              value={dspSantriId}
              onChange={(e) => setDspSantriId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            >
              {scopedSantri.map((s) => (
                <option key={s.id} value={s.id} className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">
                  {s.nama} (Poin: {s.poinKedisiplinan})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Jenis</label>
              <select
                value={dspJenis}
                onChange={(e) => setDspJenis(e.target.value as 'apresiasi' | 'pelanggaran')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="apresiasi" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Apresiasi (+ Poin)</option>
                <option value="pelanggaran" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Pelanggaran (- Poin)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Bobot Poin
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="1–30"
                value={dspPoin}
                onChange={(e) => setDspPoin(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Kategori</label>
            <input
              type="text"
              required
              value={dspKategori}
              onChange={(e) => setDspKategori(e.target.value)}
              placeholder="Contoh: Ketertiban Asrama / Keteladanan Ibadah"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Keterangan</label>
            <textarea
              rows={2}
              required
              value={dspKet}
              onChange={(e) => setDspKet(e.target.value)}
              placeholder="Tuliskan keterangan singkat..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDisiplinModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer"
            >
              Simpan
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Tagihan SPP */}
      <Modal
        open={tagihanModal}
        onClose={() => {
          setTghFormError(null);
          setTagihanModal(false);
        }}
        title="Terbitkan Tagihan Syahriah Baru"
      >
        <form onSubmit={handleCreateTagihan} className="space-y-4">
          {tghFormError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs font-medium text-[#991B1B] dark:text-rose-300"
            >
              {tghFormError}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Santri</label>
            <select
              value={tghSantriId}
              onChange={(e) => {
                setTghFormError(null);
                setTghSantriId(e.target.value);
              }}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            >
              {scopedSantri.map((s) => (
                <option key={s.id} value={s.id} className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">
                  {s.nama} — NIS {s.nis}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Periode</label>
              <input
                type="text"
                required
                value={tghPeriode}
                onChange={(e) => {
                  setTghFormError(null);
                  setTghPeriode(e.target.value);
                }}
                placeholder="Contoh: Desember 2026"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Nominal (IDR)
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="1650000"
                value={tghNominal}
                onChange={(e) => {
                  setTghFormError(null);
                  setTghNominal(e.target.value.replace(/[^0-9]/g, ''));
                }}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setTghFormError(null);
                setTagihanModal(false);
              }}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : 'Terbitkan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Catat / Edit Kas */}
      <Modal
        open={kasModal}
        onClose={() => {
          setKasFormError(null);
          setEditingKasId(null);
          setKasModal(false);
        }}
        title={editingKasId ? 'Ubah Transaksi Kas Pesantren' : 'Catat Transaksi Kas Pesantren'}
      >
        <form onSubmit={handleSaveKas} className="space-y-4">
          {kasFormError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs font-medium text-[#991B1B] dark:text-rose-300"
            >
              {kasFormError}
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Jenis</label>
              <select
                value={kasJenis}
                onChange={(e) => {
                  setKasFormError(null);
                  setKasJenis(e.target.value as 'pemasukan' | 'pengeluaran');
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="pemasukan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Pemasukan</option>
                <option value="pengeluaran" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Pengeluaran</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Nominal (IDR)
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="500000"
                value={kasNominal}
                onChange={(e) => {
                  setKasFormError(null);
                  setKasNominal(e.target.value.replace(/[^0-9]/g, ''));
                }}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
          </div>
          {editingKasId && (
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Tanggal Mutasi
              </label>
              <input
                type="date"
                required
                value={kasTanggal}
                onChange={(e) => {
                  setKasFormError(null);
                  setKasTanggal(e.target.value);
                }}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Kategori</label>
            <input
              type="text"
              required
              value={kasKategori}
              onChange={(e) => {
                setKasFormError(null);
                setKasKategori(e.target.value);
              }}
              placeholder="Contoh: Operasional Dapur / Infaq Wakaf"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Keterangan</label>
            <textarea
              rows={2}
              required
              value={kasKet}
              onChange={(e) => {
                setKasFormError(null);
                setKasKet(e.target.value);
              }}
              placeholder="Tuliskan keterangan transaksi kas..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setKasFormError(null);
                setEditingKasId(null);
                setKasModal(false);
              }}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : editingKasId ? 'Simpan Perubahan' : 'Simpan Transaksi'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Konfirmasi Batalkan Status Lunas Tagihan */}
      <Modal
        open={Boolean(confirmRevertTagihan)}
        onClose={() => {
          if (!processingKeuanganId) setConfirmRevertTagihan(null);
        }}
        title="Batalkan Status Lunas Tagihan"
        subtitle="Status tagihan akan dikembalikan ke Tunggakan (Belum Bayar) dan mutasi pelunasan terkait akan disesuaikan."
        maxWidth="max-w-md"
      >
        {confirmRevertTagihan && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 p-3.5 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  Batalkan status lunas untuk &ldquo;{confirmRevertTagihan.namaSantri}&rdquo;?
                </p>
                <p className="mt-1 font-mono text-[11px]">
                  {confirmRevertTagihan.kodeTagihan} · {confirmRevertTagihan.periode} ·{' '}
                  {formatRupiah(confirmRevertTagihan.nominal)}
                </p>
                <p className="mt-1.5 text-[11px] opacity-90">
                  Aksi ini dicatat secara otomatis ke dalam Audit Log Superadmin.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(processingKeuanganId)}
                onClick={() => setConfirmRevertTagihan(null)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(processingKeuanganId)}
                onClick={() => void handleConfirmRevertTagihan()}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {processingKeuanganId ? 'Memproses...' : 'Ya, Batalkan Lunas'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Konfirmasi Hapus Tagihan Syahriah */}
      <Modal
        open={Boolean(confirmDeleteTagihan)}
        onClose={() => {
          if (!processingKeuanganId) setConfirmDeleteTagihan(null);
        }}
        title="Hapus Tagihan Syahriah"
        subtitle="Tindakan ini akan menghapus data tagihan secara permanen dan dicatat di Audit Log."
        maxWidth="max-w-md"
      >
        {confirmDeleteTagihan && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/50 p-3.5 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  Yakin ingin menghapus tagihan {confirmDeleteTagihan.kodeTagihan}?
                </p>
                <p className="mt-1 font-mono text-[11px]">
                  {confirmDeleteTagihan.namaSantri} · {confirmDeleteTagihan.periode} ·{' '}
                  {formatRupiah(confirmDeleteTagihan.nominal)}
                </p>
                {confirmDeleteTagihan.status === 'lunas' && (
                  <p className="mt-1.5 text-[11px] opacity-90">
                    Mutasi penerimaan kas dari pelunasan tagihan ini juga akan ikut dihapus agar saldo kas tetap akurat.
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(processingKeuanganId)}
                onClick={() => setConfirmDeleteTagihan(null)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(processingKeuanganId)}
                onClick={() => void handleConfirmDeleteTagihan()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{processingKeuanganId ? 'Menghapus...' : 'Ya, Hapus Tagihan'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Konfirmasi Hapus Mutasi Kas */}
      <Modal
        open={Boolean(confirmDeleteKas)}
        onClose={() => {
          if (!processingKeuanganId) setConfirmDeleteKas(null);
        }}
        title="Hapus Mutasi Kas Operasional"
        subtitle="Tindakan ini akan menghapus catatan mutasi kas secara permanen dan dicatat di Audit Log."
        maxWidth="max-w-md"
      >
        {confirmDeleteKas && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/50 p-3.5 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  Yakin ingin menghapus mutasi kas &ldquo;{confirmDeleteKas.kategori}&rdquo;?
                </p>
                <p className="mt-1 font-mono text-[11px]">
                  {formatDateId(confirmDeleteKas.tanggal)} ·{' '}
                  {confirmDeleteKas.jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} ·{' '}
                  {formatRupiah(confirmDeleteKas.nominal)}
                </p>
                <p className="mt-1 text-[11px] opacity-90">{confirmDeleteKas.keterangan}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(processingKeuanganId)}
                onClick={() => setConfirmDeleteKas(null)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(processingKeuanganId)}
                onClick={() => void handleConfirmDeleteKas()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{processingKeuanganId ? 'Menghapus...' : 'Ya, Hapus Mutasi'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Pengumuman */}
      <Modal
        open={pgmModal}
        onClose={() => {
          setPgmModal(false);
          setEditingPgmId(null);
        }}
        title={editingPgmId ? 'Edit Pengumuman Pesantren' : 'Publikasikan Pengumuman Pesantren'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreatePengumuman} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Judul Pengumuman
            </label>
            <input
              type="text"
              required
              value={pgmJudul}
              onChange={(e) => setPgmJudul(e.target.value)}
              placeholder="Contoh: Pemberitahuan Libur Semester & Penjemputan Santri"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Kategori</label>
              <select
                value={pgmKategori}
                onChange={(e) =>
                  setPgmKategori(e.target.value as PengumumanRecord['kategori'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="Keamanan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Keamanan</option>
                <option value="Akademik" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Akademik</option>
                <option value="Keuangan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Keuangan</option>
                <option value="Kegiatan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Kegiatan</option>
                <option value="Kebijakan" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Kebijakan</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Prioritas</label>
              <select
                value={pgmPrioritas}
                onChange={(e) => setPgmPrioritas(e.target.value as 'normal' | 'penting')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="normal" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Normal</option>
                <option value="penting" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Penting</option>
              </select>
            </div>
          </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1.5">
                Target Penerima Pengumuman
              </label>
              <div className="p-3 rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-[#F7FAF8] dark:bg-[#0B1C16] space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    {
                      label: 'Semua Lini (Umum)',
                      roles: ['ALL'] as PengumumanTargetRole[],
                      active: pgmTargetRoles.includes('ALL'),
                    },
                    {
                      label: 'Internal (Pengasuh, Pengurus & Asatidz)',
                      roles: ['dewan_pengasuh', 'pengurus', 'asatidz'] as PengumumanTargetRole[],
                      active:
                        !pgmTargetRoles.includes('ALL') &&
                        pgmTargetRoles.length === 3 &&
                        pgmTargetRoles.includes('dewan_pengasuh') &&
                        pgmTargetRoles.includes('pengurus') &&
                        pgmTargetRoles.includes('asatidz'),
                    },
                    {
                      label: 'Santri & Wali Santri',
                      roles: ['santri', 'wali_santri'] as PengumumanTargetRole[],
                      active:
                        !pgmTargetRoles.includes('ALL') &&
                        pgmTargetRoles.length === 2 &&
                        pgmTargetRoles.includes('santri') &&
                        pgmTargetRoles.includes('wali_santri'),
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setPgmTargetRoles(preset.roles)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer border ${
                        preset.active
                          ? 'bg-[#0C3B2E] dark:bg-[#14533E] text-[#F5DC87] border-[#D4AF37]/70'
                          : 'bg-white dark:bg-[#0D201A] text-[#1F352D] dark:text-slate-200 border-[#CBD7D1] dark:border-[#214237] hover:border-[#0C3B2E]/50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 border-t border-[#E2ECE7] dark:border-[#19332A]">
                  {ANNOUNCEMENT_TARGET_LINE_OPTIONS.map((opt) => {
                    const checked =
                      !pgmTargetRoles.includes('ALL') && pgmTargetRoles.includes(opt.role);
                    return (
                      <label
                        key={opt.role}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#E6F2EC] dark:bg-[#12382B] border-[#0C3B2E]/40 dark:border-[#D4AF37]/50 text-[#0C3B2E] dark:text-emerald-200'
                            : 'bg-white dark:bg-[#0D201A] border-[#D7E2DC] dark:border-[#1F3F34] text-[#384E45] dark:text-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePgmTargetRole(opt.role)}
                          className="accent-[#0C3B2E] w-3.5 h-3.5 rounded cursor-pointer"
                        />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
                </div>

                <p className="text-[11px] text-[#597067] dark:text-slate-300">
                  Sasaran terpilih:{' '}
                  <span className="font-semibold text-[#0C3B2E] dark:text-[#E3BA54]">
                    {formatAnnouncementTargetLabel({
                      targetRoles: pgmTargetRoles,
                      targetPeran: pgmTargetRoles.includes('ALL')
                        ? 'semua'
                        : (pgmTargetRoles as UserAccount['role'][]),
                    })}
                  </span>
                </p>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Isi Pengumuman
              </label>
              <textarea
                rows={4}
                required
                value={pgmIsi}
                onChange={(e) => setPgmIsi(e.target.value)}
                placeholder="Tuliskan isi pengumuman atau edaran secara lengkap..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>

            <div className="space-y-2 p-3 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-[#F7FAF8] dark:bg-[#0B1C16]">
              <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                Hapus Otomatis (Kedaluwarsa)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ANNOUNCEMENT_TTL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPgmExpiryPreset(opt.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                      pgmExpiryPreset === opt.id
                        ? 'bg-[#0C3B2E] dark:bg-[#14533E] text-[#F5DC87] border-[#D4AF37]/70'
                        : 'bg-white dark:bg-[#0D201A] text-[#1F352D] dark:text-slate-200 border-[#CBD7D1] dark:border-[#214237]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-[#597067] dark:text-slate-300 leading-snug">
                Pilih 1 dari 3 durasi. Pengumuman akan disembunyikan dan dihapus otomatis setelah melewati batas waktu.
              </p>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-[#F7FAF8] dark:bg-[#0B1C16]">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                  Sematkan untuk Semua (Termasuk Akun Baru)
                </div>
                <p className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5 leading-snug">
                  Akun yang baru terdaftar tetap melihat pengumuman aktif ini sesuai sasaran perannya.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={pgmPinned}
                onClick={() => setPgmPinned((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  pgmPinned
                    ? 'bg-[#0C3B2E] dark:bg-[#D4AF37]'
                    : 'bg-slate-300 dark:bg-[#214237]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    pgmPinned ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-[#F7FAF8] dark:bg-[#0B1C16]">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                  Tayangkan di Teks Berjalan (Ticker)
                </div>
                <p className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5 leading-snug">
                  Default nonaktif. Aktifkan hanya jika pengumuman ini perlu muncul di pita berjalan sesuai target perannya.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={pgmShowInTicker}
                onClick={() => setPgmShowInTicker((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  pgmShowInTicker
                    ? 'bg-[#0C3B2E] dark:bg-[#D4AF37]'
                    : 'bg-slate-300 dark:bg-[#214237]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    pgmShowInTicker ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setPgmModal(false);
                setEditingPgmId(null);
              }}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer"
            >
              {editingPgmId ? 'Simpan Perubahan' : 'Publikasikan'}
            </button>
          </div>
        </form>
      </Modal>

      {editSantriTarget && (
        <Suspense fallback={<ModalSuspenseFallback label="Membuka formulir edit santri..." />}>
          <EditSantriModal
            open={Boolean(editSantriTarget)}
            santri={editSantriTarget}
            kelasList={kelas}
            daerahList={daerahAsrama}
            kamarList={kamarAsrama}
            jenjangList={jenjangList}
            lockedKomplek={
              !rbac.isSuperadminPreview && user.komplek === 'Putri' ? 'Putri' : undefined
            }
            isAdmin={isTrueSuperadminAccount(user)}
            onClose={() => setEditSantriTarget(null)}
            onSave={handleSaveEditSantri}
          />
        </Suspense>
      )}

      <Modal
        open={Boolean(confirmDeleteSantri)}
        onClose={() => {
          if (!deletingSantri) setConfirmDeleteSantri(null);
        }}
        title="Hapus Data Santri"
        subtitle="Tindakan ini akan menghapus data santri secara permanen dari sistem."
        maxWidth="max-w-md"
      >
        {confirmDeleteSantri && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/50 p-3.5 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  Yakin ingin menghapus santri &ldquo;{confirmDeleteSantri.nama}&rdquo;?
                </p>
                <p className="mt-1 font-mono text-[11px]">
                  NIS {confirmDeleteSantri.nis} · {confirmDeleteSantri.asrama} (Kamar{' '}
                  {confirmDeleteSantri.kamar})
                </p>
                <p className="mt-1.5 text-[11px] opacity-90">
                  Akun login santri yang terhubung juga akan dicabut secara otomatis.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingSantri}
                onClick={() => setConfirmDeleteSantri(null)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingSantri}
                onClick={() => void handleConfirmDeleteSingleSantri()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingSantri ? 'Menghapus...' : 'Ya, Hapus Santri'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={confirmBulkDeleteOpen}
        onClose={() => {
          if (!deletingSantri) setConfirmBulkDeleteOpen(false);
        }}
        title={`Hapus Terpilih (${selectedVisibleSantriIds.length} Santri)`}
        subtitle="Penghapusan massal akan menghapus seluruh santri yang dicentang secara permanen."
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/50 p-3.5 text-xs text-rose-800 dark:text-rose-200">
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                Anda akan menghapus {selectedVisibleSantriIds.length} data santri sekaligus.
              </p>
              <p className="mt-1 text-[11px] opacity-90">
                Data yang dihapus tidak dapat dipulihkan dan akun login santri terkait akan dicabut.
              </p>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={deletingSantri}
              onClick={() => setConfirmBulkDeleteOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={deletingSantri}
              onClick={() => void handleConfirmBulkDeleteSantri()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {deletingSantri
                  ? 'Menghapus...'
                  : `Hapus ${selectedVisibleSantriIds.length} Santri`}
              </span>
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={sdmModalOpen}
        onClose={() => {
          if (!savingSdm) setSdmModalOpen(false);
        }}
        title={
          editingSdm
            ? isPembantuRestricted
              ? 'Edit Master Data SDM Putri'
              : 'Edit Master Data SDM Pesantren'
            : isPembantuRestricted
            ? 'Tambah Master Data SDM Putri'
            : 'Tambah Master Data SDM Pesantren'
        }
        subtitle="Nama yang terdaftar otomatis muncul pada alur Aktivasi Akun Mandiri di layar login dan tercatat di Audit Log Superadmin."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveSdm} className="space-y-4">
          {isPembantuRestricted && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/80 dark:bg-rose-950/40 px-3 py-2 text-[11px] font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Kategori &amp; Gender Terkunci: Putri / Perempuan (Khusus Pengurus Putri &amp; Ustadzah).
              </span>
            </div>
          )}

          {sdmFormError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
            >
              {sdmFormError}
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Ranah Portal (Multi-Pilih · Minimal 1)
              </label>
              {(() => {
                const isOwnLocked = Boolean(
                  isPembantuRestricted &&
                    editingSdm &&
                    (editingSdm.linkedUserId === user.id ||
                      editingSdm.nip.trim().toLowerCase() ===
                        user.kodeIdentitas.trim().toLowerCase())
                );
                return (
                  <div className="flex flex-wrap gap-2">
                    {(isPembantuRestricted
                      ? STAFF_RANAH_OPTIONS.filter((option) => option !== 'dewan_pengasuh')
                      : STAFF_RANAH_OPTIONS
                    ).map((option) => {
                      const selected = sdmRanahList.includes(option);
                      return (
                        <button
                          key={option}
                          type="button"
                          role="checkbox"
                          aria-checked={selected}
                          disabled={isOwnLocked}
                          onClick={() => toggleSdmRanah(option)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                            isOwnLocked ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
                          } ${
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
                );
              })()}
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
              Nama Lengkap &amp; Gelar
            </label>
            <input
              type="text"
              required
              value={sdmNama}
              onChange={(e) => setSdmNama(e.target.value)}
              placeholder={
                isPembantuRestricted
                  ? "Contoh: Ustdz. Hj. Siti Fatimah, S.Pd.I"
                  : "Contoh: Ust. Muhammad Syafi'i, S.Pd.I"
              }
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
                placeholder={
                  isPembantuRestricted
                    ? 'Contoh: Bendahara Putri / Ustadzah'
                    : 'Contoh: Bendahara Utama'
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Komplek Binaan
              </label>
              {isPembantuRestricted ? (
                <select
                  value={sdmKomplekBinaan}
                  onChange={(e) => setSdmKomplekBinaan(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] text-sm bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100"
                >
                  <option value="">Putri (Semua Asrama Putri)</option>
                  {putriDaerahOptions.map((d) => (
                    <option key={d.id} value={d.namaDaerah}>
                      {d.namaDaerah} (Putri)
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={sdmKomplek}
                  onChange={(e) =>
                    setSdmKomplek(e.target.value as 'Semua' | 'Putra' | 'Putri')
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] text-sm bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100"
                >
                  <option value="Semua">Semua Komplek</option>
                  <option value="Putra">Putra</option>
                  <option value="Putri">Putri</option>
                </select>
              )}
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
              placeholder={
                isPembantuRestricted
                  ? "Contoh: Keuangan Pondok Putri / Tahfidz Al-Qur'an"
                  : "Contoh: Keuangan Pondok / Tahfidz Al-Qur'an"
              }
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

              {(() => {
                const isOwnLocked = Boolean(
                  isPembantuRestricted &&
                    editingSdm &&
                    (editingSdm.linkedUserId === user.id ||
                      editingSdm.nip.trim().toLowerCase() ===
                        user.kodeIdentitas.trim().toLowerCase())
                );
                return (
                  <div className="pt-2 border-t border-amber-200/80 dark:border-amber-800/50 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-slate-800 dark:text-amber-200">
                        Wewenang Tugas Pengurus (Pilih Satu atau Lebih)
                      </label>
                      {sdmPengurusTasks.length > 0 && !isOwnLocked && (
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
                            className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition ${
                              isOwnLocked ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
                            } ${
                              checked
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-[#0B3D2E] dark:border-emerald-600'
                                : 'bg-white dark:bg-[#0A1914] border-amber-200/90 dark:border-[#214237] hover:border-amber-400'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={isOwnLocked}
                              onChange={() => toggleSdmPengurusTask(task)}
                              className="mt-0.5 w-4 h-4 rounded accent-[#0B3D2E] shrink-0 cursor-pointer disabled:cursor-not-allowed"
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
                      {isOwnLocked
                        ? 'Ranah & wewenang tugas pada akun Anda sendiri dikunci oleh Superadmin untuk menjaga integritas hak akses.'
                        : 'Jika belum ada tugas yang dicentang, akun Pengurus tetap mendapat akses penuh default (kompatibilitas mundur). Centang satu atau lebih tugas untuk membatasi menu & aksi sesuai divisi.'}
                    </p>
                  </div>
                );
              })()}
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
                placeholder="Contoh: Halaqah Tahfidz Putri Juz 1–10"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={savingSdm}
              onClick={() => setSdmModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-[#214237] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132B23] cursor-pointer disabled:opacity-60"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingSdm}
              className="px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {savingSdm
                ? 'Menyimpan...'
                : editingSdm
                ? 'Simpan Perubahan'
                : 'Tambah ke Master SDM'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(confirmDeleteSdm)}
        onClose={() => {
          if (!deletingSdm) setConfirmDeleteSdm(null);
        }}
        title={isPembantuRestricted ? 'Hapus Data SDM Putri' : 'Hapus Data SDM Pesantren'}
        subtitle="Data yang dihapus akan dicatat dalam Audit Log sistem."
        maxWidth="max-w-md"
      >
        {confirmDeleteSdm && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/50 p-3.5 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  Yakin ingin menghapus data &ldquo;{confirmDeleteSdm.nama}&rdquo;?
                </p>
                <p className="mt-1 font-mono text-[11px]">
                  {confirmDeleteSdm.nip} · {confirmDeleteSdm.jabatan}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingSdm}
                onClick={() => setConfirmDeleteSdm(null)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingSdm}
                onClick={() => void handleConfirmDeleteSdm()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingSdm ? 'Menghapus...' : 'Ya, Hapus Data'}</span>
              </button>
            </div>
          </div>
        )}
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
        onOpenPengumumanPage={
          rbac.allowedSections.has('pengumuman')
            ? () => {
                setNotifModalOpen(false);
                setSection('pengumuman');
              }
            : undefined
        }
      />
      {canUserManageTicker(user) && (
        <TickerManagerModal
          open={tickerManagerOpen}
          onClose={() => setTickerManagerOpen(false)}
          config={tickerConfig}
          onSaved={(next) => setTickerConfig(next)}
        />
      )}
      {(canViewGeneralAdminTabs || rbac.canKesantrian || rbac.isSuperadminPreview) && (
        <TargetHafalanManager
          open={targetHafalanModalOpen}
          onClose={() => setTargetHafalanModalOpen(false)}
          santriList={scopedSantri}
          kelasList={kelas}
          jenjangList={jenjangList}
          onSaved={loadData}
        />
      )}
    </PortalShell>
  );
}