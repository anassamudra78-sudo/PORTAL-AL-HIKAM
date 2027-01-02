import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpenCheck,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  DoorOpen,
  GraduationCap,
  Lock,
  Plus,
  ShieldAlert,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AbsensiRecord,
  HafalanRecord,
  JadwalHarianItem,
  JadwalPelajaranItem,
  JenjangRecord,
  KedisiplinanRecord,
  KelasRecord,
  MonitoringLiburanResponse,
  NilaiRecord,
  PemantauanPulangSummary,
  PengumumanRecord,
  PerizinanRecord,
  SantriRecord,
  TagihanRecord,
  TickerConfig,
  UserAccount,
} from '../shared/types';
import {
  extractUserLinkedSantriIds,
  formatCapaianHafalanShort,
  formatCapaianHafalanText,
  resolveSantriTargetJuz,
} from '../shared/types';
import { apiAddWaliChild, apiRequest, lookupSantriByNisForWali } from '../lib/api';
import { formatDateId, formatDateTimeId, formatRupiah } from '../lib/format';
import { getJakartaNowParts } from '../lib/jadwalUtils';
import { REALTIME_SYNC_EVENT } from '../lib/portalBackend';
import {
  PORTAL_REALTIME_COOLDOWN_MS,
  readPortalLocalCache,
  usePortalSwrCache,
  useSkeletonCap,
  writePortalLocalCache,
} from '../lib/portalSwrCache';
import {
  formatAnnouncementTargetLabel,
  useNotificationInbox,
} from '../lib/notificationsRead';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { AkunModule } from '../components/account/AkunModule';
import { PerizinanSecurityModule } from '../components/security/PerizinanSecurityModule';
import { JadwalHariIniTickerCard } from '../components/shared/JadwalHariIniTickerCard';
import { NotificationBellModal } from '../components/shared/NotificationBellModal';
import { canUserManageTicker, TickerManagerModal } from '../components/shared/TickerManagerModal';
import {
  BackToBerandaButton,
  DataPanel,
  EmptyState,
  HorizontalBarStat,
  LoadingSkeleton,
  MetricTile,
  PageHeader,
  StatusIndicator,
} from '../components/ui/Primitives';

const VALID_BAGIAN_JADWAL = new Set<JadwalHarianItem['bagian']>([
  'Pagi',
  'Siang',
  'Sore',
  'Malam',
]);

function isMinuteInScheduleRange(
  currentMinutes: number,
  startMinutes: number,
  endMinutes: number
): boolean {
  if (startMinutes === endMinutes) return false;
  if (endMinutes > startMinutes) {
    if (endMinutes === 1439) {
      return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
    }
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }
  // Rentang lintas tengah malam (contoh: 22:00 - 03:30)
  return currentMinutes >= startMinutes || currentMinutes < endMinutes;
}

function getWibBagianFallback(currentMinutes: number): JadwalHarianItem['bagian'] {
  if (currentMinutes >= 240 && currentMinutes < 660) return 'Pagi'; // 04:00 - 10:59
  if (currentMinutes >= 660 && currentMinutes < 900) return 'Siang'; // 11:00 - 14:59
  if (currentMinutes >= 900 && currentMinutes < 1080) return 'Sore'; // 15:00 - 17:59
  return 'Malam'; // 18:00 - 03:59
}

function resolveBagianLabel(
  raw: string | undefined,
  currentMinutes: number
): JadwalHarianItem['bagian'] {
  const normalized = (raw ?? '').trim() as JadwalHarianItem['bagian'];
  if (VALID_BAGIAN_JADWAL.has(normalized)) return normalized;
  return getWibBagianFallback(currentMinutes);
}

function toMinutes(hhmm: string): number | null {
  const m = hhmm.trim().match(/^(\d{1,2})[.:](\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function parseRangeMinutes(rangeStr: string): [number, number] | null {
  const m = rangeStr.match(
    /(\d{1,2})[.:](\d{2})\s*(?:-|–|—|s\.?d\.?|sampai)\s*(\d{1,2})[.:](\d{2})/i
  );
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  return [start, end];
}

function formatClock(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60) % 24;
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}.${String(m).padStart(2, '0')} WIB`;
}

interface WaliSantriCacheSnapshot {
  anakList: SantriRecord[];
  absensi: AbsensiRecord[];
  hafalan: HafalanRecord[];
  nilai: NilaiRecord[];
  tagihan: TagihanRecord[];
  perizinan: PerizinanRecord[];
  pengumuman: PengumumanRecord[];
  kedisiplinan: KedisiplinanRecord[];
  kelasList: KelasRecord[];
  jenjangList: JenjangRecord[];
  jadwalPelajaran: JadwalPelajaranItem[];
  jadwalHarian: JadwalHarianItem[];
  pemantauanPulang: PemantauanPulangSummary | null;
  liburanData: MonitoringLiburanResponse | null;
  tickerConfig: TickerConfig | null;
}

export function WaliSantriPortal({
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
  const swrCache = usePortalSwrCache();
  const linkedIdsKey = extractUserLinkedSantriIds(user).join(',');
  const cacheKey = `wali_santri:${user.id}:${linkedIdsKey}`;
  const [cacheBoot] = useState(() => {
    const swrEntry = swrCache.getSnapshot<WaliSantriCacheSnapshot>(cacheKey);
    const resolved =
      swrEntry ?? readPortalLocalCache<WaliSantriCacheSnapshot>(cacheKey);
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

  const [section, setSection] = useState('perkembangan');
  const [loading, setLoading] = useState(!initialCache);
  useSkeletonCap(loading, setLoading);
  const [selectedChildId, setSelectedChildId] = useState<string>('');
  const [payNotice, setPayNotice] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [confirmingTagihanId, setConfirmingTagihanId] = useState<string | null>(null);
  const [childImgFailed, setChildImgFailed] = useState(false);
  const [userImgFailed, setUserImgFailed] = useState(false);
  const [childNotice, setChildNotice] = useState<string | null>(null);

  // Modal "+ Tambah Anak"
  const [addChildOpen, setAddChildOpen] = useState(false);
  const [addChildNis, setAddChildNis] = useState('');
  const [addChildNama, setAddChildNama] = useState('');
  const [addChildLookupStatus, setAddChildLookupStatus] = useState<
    'idle' | 'checking' | 'matched' | 'not_found' | 'pendaftar_baru' | 'error'
  >('idle');
  const [addChildMatched, setAddChildMatched] = useState<{
    nis: string;
    nama: string;
    kelasAsrama: string;
  } | null>(null);
  const [addChildAutoFilled, setAddChildAutoFilled] = useState(false);
  const [addChildLookupError, setAddChildLookupError] = useState<string | null>(null);
  const [addChildSubmitting, setAddChildSubmitting] = useState(false);
  const [addChildError, setAddChildError] = useState<string | null>(null);
  const addChildAutoFilledRef = useRef(false);
  addChildAutoFilledRef.current = addChildAutoFilled;

  const [now, setNow] = useState<Date>(() => new Date());
  const [simTime, setSimTime] = useState<string>('LIVE');

  const [anakList, setAnakList] = useState<SantriRecord[]>(() => initialCache?.data.anakList ?? []);
  const [absensi, setAbsensi] = useState<AbsensiRecord[]>(() => initialCache?.data.absensi ?? []);
  const [hafalan, setHafalan] = useState<HafalanRecord[]>(() => initialCache?.data.hafalan ?? []);
  const [nilai, setNilai] = useState<NilaiRecord[]>(() => initialCache?.data.nilai ?? []);
  const [tagihan, setTagihan] = useState<TagihanRecord[]>(() => initialCache?.data.tagihan ?? []);
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>(
    () => initialCache?.data.perizinan ?? []
  );
  const [pengumuman, setPengumuman] = useState<PengumumanRecord[]>(
    () => initialCache?.data.pengumuman ?? []
  );
  const [notifModalOpen, setNotifModalOpen] = useState(false);
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>(
    () => initialCache?.data.kedisiplinan ?? []
  );
  const [kelasList, setKelasList] = useState<KelasRecord[]>(
    () => initialCache?.data.kelasList ?? []
  );
  const [jenjangList, setJenjangList] = useState<JenjangRecord[]>(
    () => initialCache?.data.jenjangList ?? []
  );
  const [jadwalPelajaran, setJadwalPelajaran] = useState<JadwalPelajaranItem[]>(
    () => initialCache?.data.jadwalPelajaran ?? []
  );
  const [jadwalHarian, setJadwalHarian] = useState<JadwalHarianItem[]>(() =>
    Array.isArray(initialCache?.data.jadwalHarian) ? initialCache.data.jadwalHarian : []
  );
  const jadwalHarianRef = useRef<JadwalHarianItem[]>(jadwalHarian);
  jadwalHarianRef.current = jadwalHarian;
  const [pemantauanPulang, setPemantauanPulang] = useState<PemantauanPulangSummary | null>(
    () => initialCache?.data.pemantauanPulang ?? null
  );
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(
    () => initialCache?.data.liburanData ?? null
  );
  const [tickerConfig, setTickerConfig] = useState<TickerConfig | null>(
    () => initialCache?.data.tickerConfig ?? null
  );
  const [tickerManagerOpen, setTickerManagerOpen] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!addChildOpen) return;
    const trimmedNis = addChildNis.trim();
    if (!trimmedNis) {
      setAddChildMatched(null);
      setAddChildLookupStatus('idle');
      setAddChildLookupError(null);
      if (addChildAutoFilledRef.current) {
        setAddChildNama('');
        setAddChildAutoFilled(false);
      }
      return;
    }

    let cancelled = false;
    setAddChildLookupStatus('checking');
    setAddChildLookupError(null);
    const timer = window.setTimeout(async () => {
      try {
        const res = await lookupSantriByNisForWali(trimmedNis);
        if (cancelled) return;
        const matchedNama =
          res?.santri && typeof res.santri.nama === 'string'
            ? res.santri.nama.trim()
            : '';
        if (res?.found && res.santri && matchedNama) {
          setAddChildMatched({
            nis: String(res.santri.nis ?? trimmedNis).trim(),
            nama: matchedNama,
            kelasAsrama: String(res.santri.kelasAsrama ?? '').trim(),
          });
          setAddChildNama(matchedNama);
          setAddChildAutoFilled(true);
          setAddChildLookupStatus('matched');
          setAddChildLookupError(null);
        } else {
          setAddChildMatched(null);
          if (addChildAutoFilledRef.current) {
            setAddChildNama('');
            setAddChildAutoFilled(false);
          }
          setAddChildLookupStatus(
            res?.reason === 'pendaftar_baru' ? 'pendaftar_baru' : 'not_found'
          );
          setAddChildLookupError(null);
        }
      } catch (err) {
        if (cancelled) return;
        setAddChildMatched(null);
        if (addChildAutoFilledRef.current) {
          setAddChildNama('');
          setAddChildAutoFilled(false);
        }
        setAddChildLookupError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memeriksa NIS ke Data Master.'
        );
        setAddChildLookupStatus('error');
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [addChildOpen, addChildNis]);

  const isLoadingDataRef = useRef(false);
  const pendingRemoteRefreshRef = useRef(false);
  const lastLoadDataDoneAtRef = useRef(cacheBoot.freshDoneAt);

  const loadData = useCallback(async () => {
    if (isLoadingDataRef.current) return;
    isLoadingDataRef.current = true;
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const settled = await Promise.allSettled([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ tagihan: TagihanRecord[] }>('/api/keuangan'),
        apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
        apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman?portalRole=wali_santri'),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
        apiRequest<{ data: KelasRecord[] }>('/api/kelas'),
        apiRequest<{ data: JenjangRecord[] }>('/api/jenjang'),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran'),
        apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian'),
        apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang'),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring?refresh=1&sheet=0'),
        apiRequest<{ data: TickerConfig }>('/api/ticker-config'),
      ]);
      const pickVal = <T,>(idx: number, fallback: T): T => {
        const entry = settled[idx];
        return entry && entry.status === 'fulfilled' ? (entry.value as T) : fallback;
      };
      const snt = pickVal<{ data: SantriRecord[] }>(0, { data: [] });
      const abs = pickVal<{ data: AbsensiRecord[] }>(1, { data: [] });
      const hfl = pickVal<{ data: HafalanRecord[] }>(2, { data: [] });
      const nil = pickVal<{ data: NilaiRecord[] }>(3, { data: [] });
      const keu = pickVal<{ tagihan: TagihanRecord[] }>(4, { tagihan: [] });
      const izn = pickVal<{ data: PerizinanRecord[] }>(5, { data: [] });
      const pgm = pickVal<{ data: PengumumanRecord[] }>(6, { data: [] });
      const dsp = pickVal<{ data: KedisiplinanRecord[] }>(7, { data: [] });
      const kls = pickVal<{ data: KelasRecord[] }>(8, { data: [] });
      const jnj = pickVal<{ data: JenjangRecord[] }>(9, { data: [] });
      const jpl = pickVal<{ data: JadwalPelajaranItem[] }>(10, { data: [] });
      const jhr = pickVal<{ data: JadwalHarianItem[] } | null>(11, null);
      const pem = pickVal<PemantauanPulangSummary | null>(12, null);
      const lib = pickVal<MonitoringLiburanResponse | null>(13, null);
      const tck = pickVal<{ data: TickerConfig | null }>(14, { data: null });
      const nextAnakList = Array.isArray(snt?.data) ? snt.data : [];
      const nextAbsensi = Array.isArray(abs?.data) ? abs.data : [];
      const nextHafalan = Array.isArray(hfl?.data) ? hfl.data : [];
      const nextNilai = Array.isArray(nil?.data) ? nil.data : [];
      const nextTagihan = Array.isArray(keu?.tagihan) ? keu.tagihan : [];
      const nextPerizinan = Array.isArray(izn?.data) ? izn.data : [];
      const nextPengumuman = Array.isArray(pgm?.data) ? pgm.data : [];
      const nextKedisiplinan = Array.isArray(dsp?.data) ? dsp.data : [];
      const nextKelas = Array.isArray(kls?.data) ? kls.data : [];
      const nextJenjang = Array.isArray(jnj?.data) ? jnj.data : [];
      const nextJadwalPelajaran = Array.isArray(jpl?.data) ? jpl.data : [];
      const hasValidJadwalHarian = Array.isArray(jhr?.data);
      const nextJadwalHarian = hasValidJadwalHarian ? jhr.data : jadwalHarianRef.current;
      const nextTickerConfig = tck?.data ?? null;

      setAnakList(nextAnakList);
      setAbsensi(nextAbsensi);
      setHafalan(nextHafalan);
      setNilai(nextNilai);
      setTagihan(nextTagihan);
      setPerizinan(nextPerizinan);
      setPengumuman(nextPengumuman);
      setKedisiplinan(nextKedisiplinan);
      setKelasList(nextKelas);
      setJenjangList(nextJenjang);
      setJadwalPelajaran(nextJadwalPelajaran);
      if (hasValidJadwalHarian) {
        setJadwalHarian(jhr.data);
      }
      setPemantauanPulang(pem ?? null);
      setLiburanData(lib ?? null);
      setTickerConfig(nextTickerConfig);
      hasLoadedRef.current = true;

      const nextSnapshot: WaliSantriCacheSnapshot = {
        anakList: nextAnakList,
        absensi: nextAbsensi,
        hafalan: nextHafalan,
        nilai: nextNilai,
        tagihan: nextTagihan,
        perizinan: nextPerizinan,
        pengumuman: nextPengumuman,
        kedisiplinan: nextKedisiplinan,
        kelasList: nextKelas,
        jenjangList: nextJenjang,
        jadwalPelajaran: nextJadwalPelajaran,
        jadwalHarian: nextJadwalHarian,
        pemantauanPulang: pem ?? null,
        liburanData: lib ?? null,
        tickerConfig: nextTickerConfig,
      };
      swrCache.setSnapshot<WaliSantriCacheSnapshot>(cacheKey, nextSnapshot);
      writePortalLocalCache(cacheKey, nextSnapshot);
    } catch (err) {
      setPayNotice(
        err instanceof Error ? err.message : 'Gagal memuat sebagian data portal wali santri.'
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
    const FOCUS_REFRESH_COOLDOWN_MS = PORTAL_REALTIME_COOLDOWN_MS;
    let lastFocusRefreshAt = 0;
    let focusDebounceTimer: number | null = null;
    const onRealtimeSync = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; freshFromRemote?: boolean }>).detail;
      const key = detail?.key;
      const freshFromRemote = Boolean(detail?.freshFromRemote);
      if (key === 'deviceTokens') return;
      if (isLoadingDataRef.current) {
        if (freshFromRemote) pendingRemoteRefreshRef.current = true;
        return;
      }
      if (freshFromRemote) {
        void loadData();
        return;
      }
      if (
        key !== 'laporanKegiatanRumah' &&
        lastLoadDataDoneAtRef.current > 0 &&
        Date.now() - lastLoadDataDoneAtRef.current < PORTAL_REALTIME_COOLDOWN_MS
      ) {
        return;
      }
      void loadData();
    };
    const onFocusOrVisible = () => {
      if (document.visibilityState !== 'visible') return;
      setNow(new Date());
      const nowMs = Date.now();
      if (nowMs - lastFocusRefreshAt < FOCUS_REFRESH_COOLDOWN_MS) return;
      if (focusDebounceTimer !== null) {
        window.clearTimeout(focusDebounceTimer);
      }
      focusDebounceTimer = window.setTimeout(() => {
        focusDebounceTimer = null;
        if (document.visibilityState !== 'visible') return;
        const firedAt = Date.now();
        if (firedAt - lastFocusRefreshAt < FOCUS_REFRESH_COOLDOWN_MS) return;
        lastFocusRefreshAt = firedAt;
        void loadData();
      }, 400);
    };
    window.addEventListener(REALTIME_SYNC_EVENT, onRealtimeSync);
    window.addEventListener('focus', onFocusOrVisible);
    window.addEventListener('online', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener(REALTIME_SYNC_EVENT, onRealtimeSync);
      window.removeEventListener('focus', onFocusOrVisible);
      window.removeEventListener('online', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      if (focusDebounceTimer !== null) {
        window.clearTimeout(focusDebounceTimer);
      }
    };
  }, [loadData]);

  const {
    notifications: visiblePengumuman,
    unreadCount,
    isRead,
    markAsRead,
    markAllAsRead,
  } = useNotificationInbox(user, pengumuman);

  // Kunci ketat daftar anak milik wali yang bersangkutan
  const allowedAnakList = useMemo(() => {
    if (user.role === 'wali_santri') {
      const allowedSet = new Set(extractUserLinkedSantriIds(user));
      if (allowedSet.size > 0) {
        const matched = anakList.filter(
          (a) => allowedSet.has(a.id) || allowedSet.has(a.nis)
        );
        if (matched.length > 0) return matched;
      }
    }
    return anakList;
  }, [anakList, user]);

  useEffect(() => {
    setChildImgFailed(false);
    setPayNotice(null);
    setPayError(null);
    setNow(new Date());
  }, [selectedChildId]);

  useEffect(() => {
    setUserImgFailed(false);
  }, [user.fotoUrl]);

  useEffect(() => {
    if (allowedAnakList.length === 0) return;
    setSelectedChildId((prev) =>
      prev && allowedAnakList.some((a) => a.id === prev) ? prev : allowedAnakList[0].id
    );
  }, [allowedAnakList]);

  const activeChild = useMemo(
    () => allowedAnakList.find((a) => a.id === selectedChildId) ?? allowedAnakList[0] ?? null,
    [allowedAnakList, selectedChildId]
  );

  const allowedChildIds = useMemo(
    () => new Set(allowedAnakList.map((a) => a.id)),
    [allowedAnakList]
  );

  const childAbsensi = useMemo(
    () => absensi.filter((a) => activeChild && a.santriId === activeChild.id),
    [absensi, activeChild]
  );
  const childHafalan = useMemo(
    () => hafalan.filter((h) => activeChild && h.santriId === activeChild.id),
    [hafalan, activeChild]
  );
  const childNilai = useMemo(
    () => nilai.filter((n) => activeChild && n.santriId === activeChild.id),
    [nilai, activeChild]
  );

  // Privasi ketat: catatan pelanggaran & kedisiplinan HANYA untuk anak dari wali ini
  const childKedisiplinan = useMemo(
    () =>
      kedisiplinan.filter(
        (d) =>
          activeChild &&
          d.santriId === activeChild.id &&
          allowedChildIds.has(d.santriId)
      ),
    [kedisiplinan, activeChild, allowedChildIds]
  );

  const childPelanggaran = useMemo(
    () => childKedisiplinan.filter((d) => d.jenis === 'pelanggaran'),
    [childKedisiplinan]
  );

  const childPerizinan = useMemo(
    () =>
      perizinan.filter(
        (p) =>
          activeChild &&
          p.santriId === activeChild.id &&
          allowedChildIds.has(p.santriId)
      ),
    [perizinan, activeChild, allowedChildIds]
  );

  const childTagihan = useMemo(
    () =>
      tagihan.filter(
        (t) =>
          activeChild &&
          t.santriId === activeChild.id &&
          allowedChildIds.has(t.santriId)
      ),
    [tagihan, activeChild, allowedChildIds]
  );

  const unpaidBills = childTagihan.filter((t) => t.status === 'belum_bayar');
  const pendingVerificationBills = childTagihan.filter(
    (t) => t.status === 'menunggu_verifikasi'
  );

  // Hitung aktivitas aktual anak saat ini berdasarkan jam WIB & status keberadaan
  const liveActivity = useMemo(() => {
    const jakartaNow = getJakartaNowParts(now);
    const hariIni = jakartaNow.hari;
    const currentMinutes =
      simTime === 'LIVE'
        ? jakartaNow.minutesOfDay
        : (toMinutes(simTime) ?? jakartaNow.minutesOfDay);

    if (!activeChild) {
      return null;
    }

    // 1. Cek apakah sedang izin keluar / pulang / terlambat kembali
    const activeIzin = childPerizinan.find(
      (p) => p.santriId === activeChild.id && p.status === 'sedang_keluar'
    );
    const pulangRow = pemantauanPulang?.daftar.find(
      (r) =>
        r.santriId === activeChild.id &&
        (r.statusKepulangan === 'sedang_pulang' ||
          r.statusKepulangan === 'izin_keluar_biasa' ||
          r.statusKepulangan === 'belum_kembali_terlambat')
    );

    if (activeIzin || pulangRow) {
      const isPulang =
        pulangRow?.statusKepulangan === 'sedang_pulang' ||
        pulangRow?.statusKepulangan === 'belum_kembali_terlambat' ||
        activeIzin?.jenisIzin === 'Izin Pulang';
      return {
        mode: 'keluar' as const,
        badge: isPulang ? 'Sedang Pulang ke Rumah' : 'Sedang Izin Keluar Sementara',
        tone:
          pulangRow?.statusKepulangan === 'belum_kembali_terlambat'
            ? ('danger' as const)
            : ('warning' as const),
        title: isPulang
          ? `${activeChild.nama} sedang dalam masa izin pulang`
          : `${activeChild.nama} sedang izin keluar sementara`,
        detail: `Tujuan: ${activeIzin?.tujuan ?? pulangRow?.tujuan ?? 'Keperluan keluarga'} · Alasan: ${
          activeIzin?.alasan ?? pulangRow?.alasanPulang ?? '-'
        }`,
        timeRange: `Keluar ${formatDateTimeId(
          activeIzin?.waktuKeluarAktual ?? pulangRow?.waktuKeluar ?? null
        )} · Batas kembali ${formatDateTimeId(
          activeIzin?.batasKembali ?? pulangRow?.batasKembali ?? null
        )}`,
        nextInfo: 'Status otomatis berubah saat ananda konfirmasi kembali di gerbang pondok.',
        clockLabel: formatClock(currentMinutes),
        hariIni,
      };
    }

    // 2. Cek apakah Mode Liburan resmi aktif untuk ananda
    if (
      liburanData?.config.statusEfektif === 'aktif' &&
      liburanData.config.pesertaSantriIds?.includes(activeChild.id)
    ) {
      const laporanAnak = liburanData.santriReports.find(
        (r) => r.santriId === activeChild.id
      );
      return {
        mode: 'liburan' as const,
        badge: `Mode Liburan · ${liburanData.config.namaPeriode}`,
        tone: 'info' as const,
        title: 'Ananda sedang menjalani kegiatan harian di rumah (Masa Liburan)',
        detail: laporanAnak
          ? `Capaian ceklis hari ini: ${laporanAnak.sudahSelesai} dari ${laporanAnak.totalKegiatan} kegiatan telah dilaksanakan (${laporanAnak.persentase}%).`
          : 'Pantauan ceklis ibadah dan belajar harian di rumah aktif.',
        timeRange: `${liburanData.config.tanggalMulai} s.d. ${liburanData.config.tanggalBerakhir}`,
        nextInfo: 'Ceklis harian diisi mandiri oleh ananda dan dipantau Pengasuh & Pengurus.',
        clockLabel: formatClock(currentMinutes),
        hariIni,
      };
    }

    // 3. Cek Jadwal Pelajaran / KBM Kitab pada hari & jam saat ini
    const pelajaranHariIni = jadwalPelajaran.filter((jp) => jp.hari === hariIni);
    const pelajaranKelas = pelajaranHariIni.filter(
      (jp) => jp.kelasId === activeChild.kelasId || jp.namaKelas === activeChild.namaKelas
    );
    const kandidatPelajaran = pelajaranKelas.length > 0 ? pelajaranKelas : pelajaranHariIni;

    const sedangKbm = kandidatPelajaran.find((jp) => {
      const range = parseRangeMinutes(jp.waktu);
      if (!range) return false;
      return isMinuteInScheduleRange(currentMinutes, range[0], range[1]);
    });

    // Cari jadwal rutin pesantren dari data Pengurus (single source of truth), termasuk lintas tengah malam
    const rutinSorted = jadwalHarian
      .map((item) => {
        const start = toMinutes(item.waktuMulai);
        const end = toMinutes(item.waktuSelesai);
        if (start === null || end === null) return null;
        return { item, start, end };
      })
      .filter((entry): entry is { item: JadwalHarianItem; start: number; end: number } => entry !== null)
      .sort((a, b) => (a.start !== b.start ? a.start - b.start : a.item.id.localeCompare(b.item.id)));

    const sedangRutin =
      rutinSorted.find((r) => isMinuteInScheduleRange(currentMinutes, r.start, r.end)) ?? null;

    const berikutnyaRutin =
      rutinSorted.find((r) => r.start > currentMinutes) ??
      rutinSorted.find((r) => r.item.id !== sedangRutin?.item.id) ??
      null;

    // Cek apakah mendekati jam makan (dalam 30 menit sebelum jadwal makan, mendukung lintas tengah malam)
    const jadwalMakanBerikutnya = rutinSorted.find((r) => {
      if (!r.item.kegiatan.toLowerCase().includes('makan')) return false;
      const delta = (r.start - currentMinutes + 1440) % 1440;
      return delta > 0 && delta <= 30;
    });

    if (sedangKbm) {
      return {
        mode: 'kbm' as const,
        badge: `Sedang KBM ${sedangKbm.kategori}`,
        tone: 'success' as const,
        title: `Sedang Melaksanakan KBM ${sedangKbm.kategori}: ${sedangKbm.mataPelajaran}`,
        detail: `Kitab: ${sedangKbm.kitab} · Pengampu: ${sedangKbm.ustadzNama} · ${sedangKbm.ruang}`,
        timeRange: `Pukul ${sedangKbm.waktu} WIB (${hariIni})`,
        nextInfo: jadwalMakanBerikutnya
          ? `Menjelang ${jadwalMakanBerikutnya.item.kegiatan} pukul ${jadwalMakanBerikutnya.item.waktuMulai} WIB`
          : berikutnyaRutin
          ? `Kegiatan berikutnya: ${berikutnyaRutin.item.kegiatan} (${berikutnyaRutin.item.waktuMulai}–${berikutnyaRutin.item.waktuSelesai} WIB)`
          : 'Berada di lingkungan Pondok Pesantren Al-Hikam Kemayoran',
        clockLabel: formatClock(currentMinutes),
        hariIni,
      };
    }

    const isSedangMakanAtauIstirahat = sedangRutin
      ? /makan|istirahat/i.test(sedangRutin.item.kegiatan)
      : false;
    const activeBagian = resolveBagianLabel(sedangRutin?.item.bagian, currentMinutes);

    return {
      mode: 'rutin' as const,
      badge: isSedangMakanAtauIstirahat
        ? 'Jam Makan / Istirahat Pondok'
        : `Kegiatan ${activeBagian}`,
      tone: isSedangMakanAtauIstirahat ? ('gold' as const) : ('success' as const),
      title: sedangRutin
        ? `${sedangRutin.item.kegiatan}`
        : jadwalHarian.length === 0
        ? loading && !hasLoadedRef.current
          ? 'Memuat jadwal harian pondok...'
          : 'Jadwal harian belum diatur Pengurus'
        : 'Di antara jadwal harian pondok',
      detail: sedangRutin
        ? `Lokasi: ${sedangRutin.item.lokasi} · Penanggung jawab: ${sedangRutin.item.penanggungJawab}`
        : jadwalHarian.length === 0
        ? 'Aktivitas rutin akan tampil otomatis mengikuti Jadwal Harian dari Portal Pengurus.'
        : `Belum ada agenda terjadwal pada pukul ${formatClock(currentMinutes)}.`,
      timeRange: sedangRutin
        ? `Dari pukul ${sedangRutin.item.waktuMulai} s.d. ${sedangRutin.item.waktuSelesai} WIB (${hariIni})`
        : `${hariIni}, ${formatClock(currentMinutes)}`,
      nextInfo: jadwalMakanBerikutnya
        ? `Persiapan menjelang ${jadwalMakanBerikutnya.item.kegiatan} pukul ${jadwalMakanBerikutnya.item.waktuMulai} WIB`
        : berikutnyaRutin
        ? `Selanjutnya (${berikutnyaRutin.item.waktuMulai}–${berikutnyaRutin.item.waktuSelesai} WIB): ${berikutnyaRutin.item.kegiatan}`
        : 'Agenda harian pesantren',
      clockLabel: formatClock(currentMinutes),
      hariIni,
    };
  }, [
    activeChild,
    childPerizinan,
    pemantauanPulang,
    liburanData,
    jadwalPelajaran,
    jadwalHarian,
    loading,
    now,
    simTime,
  ]);

  const navItems: NavItem[] = [
    { id: 'perkembangan', label: 'Perkembangan Ananda', shortLabel: 'Ananda', icon: GraduationCap },
    {
      id: 'absensi',
      label: 'Absensi & Catatan Privat',
      shortLabel: 'Absensi',
      icon: CalendarCheck2,
      badgeCount: childPelanggaran.length,
    },
    { id: 'hafalan_nilai', label: 'Hafalan & Nilai', shortLabel: 'Nilai', icon: BookOpenCheck },
    {
      id: 'keuangan',
      label: 'Tagihan & Pembayaran',
      shortLabel: 'Tagihan',
      icon: Wallet,
      badgeCount: unpaidBills.length,
    },
    { id: 'perizinan', label: 'Pengajuan Izin Pulang', shortLabel: 'Izin', icon: DoorOpen },
    { id: 'pengumuman', label: 'Pengumuman Pesantren', shortLabel: 'Info', icon: Bell },
  ];

  const handleConfirmPayment = async (tagihanId: string) => {
    setPayNotice(null);
    setPayError(null);
    setConfirmingTagihanId(tagihanId);
    try {
      await apiRequest(`/api/keuangan/tagihan/${tagihanId}/pay`, {
        method: 'POST',
        body: {
          sumberPengajuan: 'wali_santri',
          action: 'konfirmasi_wali',
          metodeBayar: 'Transfer Virtual Account BSI',
          catatan:
            'Konfirmasi pembayaran dikirim dari Portal Wali Santri (Menunggu Verifikasi Bendahara).',
        },
      });
      await loadData();
      setPayNotice(
        'Konfirmasi pembayaran telah dikirim dengan status Menunggu Verifikasi Bendahara dan masuk ke antrean Cek Bayar Pengurus.'
      );
    } catch (err) {
      setPayError(
        err instanceof Error ? err.message : 'Gagal mengirim konfirmasi pembayaran.'
      );
    } finally {
      setConfirmingTagihanId(null);
    }
  };

  const openAddChildModal = () => {
    setAddChildNis('');
    setAddChildNama('');
    setAddChildMatched(null);
    setAddChildAutoFilled(false);
    setAddChildLookupStatus('idle');
    setAddChildLookupError(null);
    setAddChildError(null);
    setAddChildOpen(true);
  };

  const closeAddChildModal = () => {
    if (addChildSubmitting) return;
    setAddChildOpen(false);
    setAddChildError(null);
  };

  const handleSubmitAddChild = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddChildError(null);
    const trimmedNis = addChildNis.trim();
    const trimmedNama = addChildNama.trim();
    const normMatch = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

    if (!trimmedNis || !trimmedNama) {
      setAddChildError('NIS anak dan nama lengkap anak wajib diisi.');
      return;
    }
    if (addChildLookupStatus === 'checking') {
      setAddChildError('Sedang memeriksa kecocokan NIS di Data Master. Mohon tunggu sebentar.');
      return;
    }
    if (addChildLookupStatus === 'pendaftar_baru') {
      setAddChildError('Data santri masih berstatus pendaftar baru dan belum dapat ditautkan.');
      return;
    }
    if (addChildLookupStatus === 'not_found') {
      setAddChildError('NIS belum ditemukan di Data Master.');
      return;
    }
    if (
      addChildMatched &&
      (addChildMatched.nis.trim().toLowerCase() !== trimmedNis.toLowerCase() ||
        normMatch(addChildMatched.nama) !== normMatch(trimmedNama))
    ) {
      setAddChildError('NIS dan Nama Lengkap Anak belum cocok dengan Data Master pesantren.');
      return;
    }

    setAddChildSubmitting(true);
    try {
      const res = await apiAddWaliChild({
        nis: addChildMatched ? addChildMatched.nis : trimmedNis,
        namaSantri: addChildMatched ? addChildMatched.nama : trimmedNama,
      });
      onUserUpdated?.(res.user);
      setSelectedChildId(res.santri.id);
      await loadData();
      setAddChildOpen(false);
      setChildNotice(
        `Ananda ${res.santri.nama} (NIS ${res.santri.nis}) berhasil ditautkan dan sekarang menjadi anak aktif.`
      );
    } catch (err) {
      setAddChildError(
        err instanceof Error ? err.message : 'Gagal menautkan data anak.'
      );
    } finally {
      setAddChildSubmitting(false);
    }
  };

  const rataNilaiAnak =
    childNilai.length > 0
      ? Math.round(
          (childNilai.reduce((acc, n) => acc + n.nilaiAkhir, 0) / childNilai.length) * 10
        ) / 10
      : 0;

  return (
    <PortalShell
      user={user}
      avatarUrl={user.fotoUrl}
      navItems={navItems}
      activeSection={section}
      onSelectSection={setSection}
      onLogout={onLogout}
      accessWarning={accessWarning}
      onDismissWarning={onDismissWarning}
    >
      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <div className="space-y-5">
          {section !== 'perkembangan' && (
            <BackToBerandaButton onClick={() => setSection('perkembangan')} />
          )}

          {childNotice && (
            <div className="p-3.5 rounded-xl bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200 flex items-center justify-between gap-2">
              <span>{childNotice}</span>
              <button
                type="button"
                onClick={() => setChildNotice(null)}
                aria-label="Tutup pemberitahuan"
                className="text-[#0C3B2E]/70 dark:text-emerald-200/70 hover:text-[#0C3B2E] dark:hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Switcher Anak Aktif + Tombol "+ Tambah Anak" */}
          {section !== 'pengumuman' && section !== 'akun' && allowedAnakList.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] rounded-2xl px-4 py-3 shadow-xs light-card-shadow">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
                <label
                  htmlFor="wali-active-child-select"
                  className="text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200 whitespace-nowrap"
                >
                  Anak Aktif ({allowedAnakList.length}):
                </label>
                <select
                  id="wali-active-child-select"
                  aria-label="Pilih anak aktif"
                  value={activeChild?.id ?? ''}
                  onChange={(e) => {
                    setSelectedChildId(e.target.value);
                    setChildNotice(null);
                  }}
                  className="min-w-[200px] max-w-full flex-1 sm:flex-none px-3 py-1.5 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-xs font-semibold text-[#0B3D2E] dark:text-emerald-100 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40 cursor-pointer"
                >
                  {allowedAnakList.map((child) => (
                    <option key={child.id} value={child.id}>
                      {child.nama} • {child.jenjang} (NIS {child.nis})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={openAddChildModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-[#E8C55A]" />
                <span>Tambah Anak</span>
              </button>
            </div>
          )}

          {/* Fallback aman saat data anak belum tersedia atau salah satu modul D1 kosong */}
          {!activeChild &&
            (section === 'perkembangan' ||
              section === 'profil_ananda' ||
              section === 'absensi' ||
              section === 'hafalan_nilai') && (
              <DataPanel title="Data Ananda Sedang Disinkronkan">
                <div className="space-y-3 text-xs text-[#4C635A] dark:text-slate-300">
                  <p>
                    Data santri{' '}
                    <strong className="text-[#0B3D2E] dark:text-emerald-200">
                      {user.nama}
                      {user.nis ? ` (${user.nis})` : ''}
                    </strong>{' '}
                    belum muncul pada respons saat ini atau sebagian modul D1 masih dimuat.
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
          {/* 1. PERKEMBANGAN ANANDA (BERANDA RINGKAS) */}
          {section === 'perkembangan' && activeChild && (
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
                        {user.fotoUrl && !userImgFailed ? (
                          <img
                            src={user.fotoUrl}
                            alt={`Foto ${user.nama}`}
                            referrerPolicy="no-referrer"
                            onError={() => setUserImgFailed(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : activeChild.fotoUrl && !childImgFailed ? (
                          <img
                            src={activeChild.fotoUrl}
                            alt={`Foto ${activeChild.nama}`}
                            referrerPolicy="no-referrer"
                            onError={() => setChildImgFailed(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span>
                            {user.nama
                              .split(/\s+/)
                              .filter(Boolean)
                              .slice(0, 2)
                              .map((part) => part[0]?.toUpperCase() ?? '')
                              .join('')}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-[#D4AF37]">
                          <span>Assalamu&apos;alaikum, {user.nama}</span>
                          <span aria-hidden="true" className="text-white/40">
                            ·
                          </span>
                          <span className="font-mono text-[11px] text-[#F6DF8F]">
                            @{user.username}
                          </span>
                          {user.noWaWali && (
                            <>
                              <span aria-hidden="true" className="text-white/40">
                                ·
                              </span>
                              <span className="text-[11px] text-[#D6ECE2]">
                                WA {user.noWaWali}
                              </span>
                            </>
                          )}
                        </div>
                        <h1 className="font-display text-lg sm:text-xl font-bold text-white leading-snug mt-0.5 truncate">
                          Ananda {activeChild.nama}
                        </h1>
                        <p className="text-xs text-[#D6ECE2] mt-0.5 leading-snug">
                          NIS <span className="font-mono font-semibold text-white">{activeChild.nis}</span> ·{' '}
                          {activeChild.asrama} Kamar {activeChild.kamar} · {activeChild.namaKelas}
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
                        Capaian Hafalan Ananda
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums mt-0.5">
                        {(() => {
                          const targetInfo = resolveSantriTargetJuz(activeChild, kelasList, jenjangList);
                          return formatCapaianHafalanText(
                            activeChild.capaianJuz,
                            targetInfo.targetJuz,
                            targetInfo.status
                          );
                        })()}
                      </div>
                    </div>
                    <div className="sm:border-l sm:border-slate-200 sm:pl-6">
                      <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300">
                        Akademik &amp; Tagihan
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#9A721A] dark:text-[#E8C55A] tabular-nums mt-0.5">
                        {rataNilaiAnak ? `Nilai ${rataNilaiAnak}` : 'Nilai —'} ·{' '}
                        {unpaidBills.length > 0
                          ? `${unpaidBills.length} Tagihan`
                          : pendingVerificationBills.length > 0
                          ? `${pendingVerificationBills.length} Menunggu Verifikasi`
                          : '0 Tagihan'}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSection('perizinan')}
                    className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <DoorOpen className="w-4 h-4 text-[#D4AF37] shrink-0" />
                    <span>Ajukan Izin Pulang</span>
                  </button>
                </div>
              </div>

              <JadwalHariIniTickerCard
                jadwalList={jadwalPelajaran}
                kelasList={kelasList}
                jenjangList={jenjangList}
                liburanData={liburanData}
                highlightKelasId={activeChild.kelasId}
                pengumumanList={pengumuman}
                tickerConfig={tickerConfig}
                portalRole="wali_santri"
                onManageTicker={
                  canUserManageTicker(user)
                    ? () => setTickerManagerOpen(true)
                    : undefined
                }
              />

              {/* Grid Ikon Aplikasi Pastel (Semua Perangkat: HP, Tablet, Desktop) */}
              <div
                className="light-quick-panel grid grid-cols-3 sm:grid-cols-6 gap-2.5 sm:gap-3"
                aria-label="Pintasan Cepat Wali Santri"
              >
                {[
                  {
                    label: 'Absensi',
                    icon: CalendarCheck2,
                    tint: 'bg-emerald-100/80 dark:bg-teal-950/60 text-[#0B3D2E] dark:text-teal-300',
                    target: 'absensi',
                  },
                  {
                    label: 'Nilai & Hafalan',
                    icon: BookOpenCheck,
                    tint: 'bg-sky-100/80 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300',
                    target: 'hafalan_nilai',
                  },
                  {
                    label: 'Perizinan',
                    icon: DoorOpen,
                    tint: 'bg-rose-100/80 dark:bg-orange-950/60 text-rose-700 dark:text-orange-300',
                    target: 'perizinan',
                  },
                  {
                    label: 'Tagihan',
                    icon: Wallet,
                    tint: 'bg-amber-100/80 dark:bg-amber-950/60 text-[#9A6700] dark:text-amber-300',
                    target: 'keuangan',
                  },
                  {
                    label: 'Aktivitas',
                    icon: GraduationCap,
                    tint: 'bg-indigo-100/80 dark:bg-emerald-950/70 text-indigo-700 dark:text-emerald-200',
                    target: 'profil_ananda',
                  },
                  {
                    label: 'Pengumuman',
                    icon: Bell,
                    tint: 'bg-purple-100/80 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300',
                    target: 'pengumuman',
                  },
                ].map((shortcut) => {
                  const Icon = shortcut.icon;
                  return (
                    <button
                      key={shortcut.label}
                      type="button"
                      onClick={() => setSection(shortcut.target)}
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
                {(() => {
                  const targetInfo = resolveSantriTargetJuz(activeChild, kelasList, jenjangList);
                  return (
                    <MetricTile
                      label="Capaian Hafalan"
                      value={formatCapaianHafalanShort(
                        activeChild.capaianJuz,
                        targetInfo.targetJuz,
                        targetInfo.status
                      )}
                      detail={
                        targetInfo.status === 'non_tahfidz'
                          ? 'Tidak mengikuti program Tahfidz'
                          : targetInfo.targetJuz !== null
                          ? `Target ${targetInfo.targetJuz} Juz`
                          : 'Target belum diatur'
                      }
                      accent="emerald"
                      icon={BookOpenCheck}
                      onClick={() => setSection('hafalan_nilai')}
                    />
                  );
                })()}
                <MetricTile
                  label="Rata Nilai"
                  value={rataNilaiAnak || '—'}
                  detail={`${childNilai.length} mapel dinilai`}
                  accent="blue"
                  icon={GraduationCap}
                  onClick={() => setSection('hafalan_nilai')}
                />
                <MetricTile
                  label="Poin Disiplin"
                  value={`${activeChild.poinKedisiplinan}/100`}
                  detail={
                    childPelanggaran.length > 0
                      ? `${childPelanggaran.length} catatan privat`
                      : 'Ketertiban baik'
                  }
                  accent={childPelanggaran.length > 0 ? 'amber' : 'teal'}
                  onClick={() => setSection('absensi')}
                />
                <MetricTile
                  label="Tagihan Aktif"
                  value={unpaidBills.length}
                  detail={
                    unpaidBills.length > 0
                      ? formatRupiah(unpaidBills.reduce((a, b) => a + b.nominal, 0))
                      : pendingVerificationBills.length > 0
                      ? `${pendingVerificationBills.length} menunggu verifikasi bendahara`
                      : 'Seluruh syahriah lunas'
                  }
                  accent={
                    unpaidBills.length > 0
                      ? 'danger'
                      : pendingVerificationBills.length > 0
                      ? 'amber'
                      : 'purple'
                  }
                  icon={Wallet}
                  onClick={() => setSection('keuangan')}
                />
              </div>

              {liveActivity && (
                <button
                  type="button"
                  onClick={() => setSection('profil_ananda')}
                  className="w-full text-left bg-gradient-to-r from-emerald-50 dark:from-emerald-950/50 to-sky-50/70 dark:to-sky-950/40 border border-emerald-200/80 dark:border-emerald-800/70 rounded-2xl p-3.5 flex items-center justify-between gap-3 hover:shadow-sm transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-emerald-600/15 text-[#0B3D2E] dark:text-emerald-200 flex items-center justify-center shrink-0">
                      <Activity className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                          Aktivitas Ananda Sekarang
                        </span>
                        <span className="text-[11px] font-mono text-[#9A6700] dark:text-amber-300">
                          {liveActivity.clockLabel}
                        </span>
                      </div>
                      <div className="text-xs sm:text-sm font-semibold text-[#14241E] dark:text-slate-100 truncate mt-0.5">
                        {liveActivity.title}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200 whitespace-nowrap shrink-0">
                    Detail &amp; Profil →
                  </span>
                </button>
              )}
            </div>
          )}

          {/* SUB-HALAMAN: AKTIVITAS REAL-TIME & PROFIL ANANDA */}
          {section === 'profil_ananda' && activeChild && (
            <div className="space-y-6">
              <PageHeader
                title={`Aktivitas & Profil ${activeChild.nama}`}
                subtitle="Pemantauan kegiatan real-time ananda, catatan kedisiplinan privat, progres tahfidz, dan biodata resmi."
              />

              {/* KARTU AKTIVITAS ANANDA SAAT INI (REAL-TIME BERBASIS JAM) */}
              {liveActivity && (
                <div className="bg-[#FAFDFB] dark:bg-[#0D201A] border-2 border-[#0C3B2E]/20 dark:border-[#D4AF37]/40 rounded-2xl p-5 shadow-xs light-card-shadow space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E5F3EC] dark:bg-[#132B23] text-[#0C3B2E] dark:text-emerald-200 text-xs font-bold">
                        <Activity className="w-3.5 h-3.5" />
                        Aktivitas Ananda Sekarang
                      </span>
                      <StatusIndicator
                        label={liveActivity.badge}
                        tone={
                          liveActivity.tone === 'gold' ? 'warning' : liveActivity.tone
                        }
                      />
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200 bg-[#F4F8F6] dark:bg-[#10261F] px-2.5 py-1 rounded-md">
                        <Clock className="w-3.5 h-3.5 text-[#9A721A] dark:text-[#E8C55A]" />
                        {liveActivity.hariIni}, {liveActivity.clockLabel}
                      </span>
                      <select
                        aria-label="Tinjau Jam Aktivitas"
                        value={simTime}
                        onChange={(e) => setSimTime(e.target.value)}
                        className="px-2 py-1 rounded-md border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[11px] font-medium text-[#4C635A] dark:text-slate-300"
                      >
                        <option value="LIVE">Waktu Aktual</option>
                        <option value="07:30">Cek Jam 07.30 (Sekolah)</option>
                        <option value="12:30">Cek Jam 12.30 (Makan/Istirahat)</option>
                        <option value="14:00">Cek Jam 14.00 (KBM Kitab)</option>
                        <option value="19:00">Cek Jam 19.00 (Ngaji Maghrib)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <h2 className="font-display text-base sm:text-lg font-bold text-[#0C3B2E] dark:text-emerald-200">
                      {liveActivity.title}
                    </h2>
                    <p className="text-xs sm:text-sm text-[#384E45] dark:text-slate-200 mt-1">
                      {liveActivity.detail}
                    </p>
                    <p className="text-xs font-mono font-semibold text-[#9A721A] dark:text-[#E8C55A] mt-1">
                      {liveActivity.timeRange}
                    </p>
                  </div>

                  <div className="pt-2.5 border-t border-[#EDF3F0] dark:border-[#19332A] flex flex-wrap items-center justify-between gap-2 text-xs text-[#526B61] dark:text-slate-300">
                    <span>{liveActivity.nextInfo}</span>
                    <span className="font-medium text-[#0C3B2E] dark:text-emerald-200">
                      Kondisi: {activeChild.status === 'aktif' ? 'Santri Aktif Sehat' : activeChild.status}
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-6">
                  {/* Catatan Pelanggaran & Pembinaan Privat (Hanya Wali Anak Terkait) */}
                  <DataPanel
                    title="Catatan Kedisiplinan & Pembinaan Privat Ananda"
                    subtitle="Bersifat rahasia: hanya dikirim dan tampil khusus pada akun Wali Santri ananda."
                    action={
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200 bg-[#E5F3EC] dark:bg-[#132B23] px-2.5 py-1 rounded-full">
                        <Lock className="w-3 h-3" />
                        Privat Wali
                      </span>
                    }
                    noPadding
                  >
                    {childKedisiplinan.length === 0 ? (
                      <EmptyState
                        title="Tidak ada catatan pelanggaran"
                        description="Ananda tidak memiliki catatan pelanggaran tata tertib asrama."
                      />
                    ) : (
                      <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {childKedisiplinan.slice(0, 4).map((d) => (
                          <div
                            key={d.id}
                            className="px-5 py-3.5 flex items-start justify-between gap-4"
                          >
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                {d.jenis === 'pelanggaran' && (
                                  <ShieldAlert className="w-3.5 h-3.5 text-[#B91C1C] dark:text-rose-300 shrink-0" />
                                )}
                                <span className="font-semibold text-[#0C3B2E] dark:text-emerald-200">
                                  {d.jenis === 'pelanggaran' ? 'Catatan Pelanggaran' : 'Apresiasi'}:{' '}
                                  {d.kategori}
                                </span>
                              </div>
                              <div className="text-[#4C635A] dark:text-slate-300">{d.keterangan}</div>
                              <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                                {formatDateId(d.tanggal)} · Dicatat oleh {d.petugas}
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

                  {/* Ringkasan Nilai Terbaru Ananda */}
                  <DataPanel
                    title="Ringkasan Nilai Pelajaran & Kitab Terbaru"
                    action={
                      <button
                        type="button"
                        onClick={() => setSection('hafalan_nilai')}
                        className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:text-[#9A721A] dark:hover:text-[#E8C55A] cursor-pointer"
                      >
                        Rincian Nilai & Hafalan →
                      </button>
                    }
                    noPadding
                  >
                    {childNilai.length === 0 ? (
                      <EmptyState
                        title="Belum ada nilai semester"
                        description="Nilai diniyah, kitab kuning, dan tahfidz akan tampil setelah diinput Asatidz."
                      />
                    ) : (
                      <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {childNilai.slice(0, 4).map((n) => (
                          <div
                            key={n.id}
                            className="px-5 py-3.5 flex items-center justify-between gap-3"
                          >
                            <div>
                              <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{n.mataPelajaran}</div>
                              <div className="text-[11px] text-[#597067] dark:text-slate-300">
                                {n.kategori} · {n.ustadzNama}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-mono font-bold text-sm text-[#0C3B2E] dark:text-emerald-200">
                                {n.nilaiAkhir}
                              </span>
                              <span className="ml-1.5 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-[#9A721A] dark:text-[#E8C55A] font-bold text-[11px]">
                                {n.predikat}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </DataPanel>
                </div>

                <div className="lg:col-span-5 space-y-6">
                  <DataPanel
                    title="Progres Target Tahfidz & Kedisiplinan"
                    subtitle="Ringkasan capaian belajar ananda semester berjalan."
                  >
                    <div className="space-y-4">
                      {(() => {
                        const targetInfo = resolveSantriTargetJuz(
                          activeChild,
                          kelasList,
                          jenjangList
                        );
                        const pct =
                          targetInfo.status !== 'non_tahfidz' &&
                          targetInfo.targetJuz !== null &&
                          targetInfo.targetJuz > 0
                            ? Math.min(
                                100,
                                Math.round((activeChild.capaianJuz / targetInfo.targetJuz) * 100)
                              )
                            : 0;
                        return (
                          <HorizontalBarStat
                            label={
                              targetInfo.status === 'non_tahfidz'
                                ? 'Status Tahfidz: Non-Tahfidz'
                                : targetInfo.targetJuz !== null
                                ? `Progres Hafalan (${activeChild.capaianJuz} dari ${targetInfo.targetJuz} Juz)`
                                : `Progres Hafalan (${activeChild.capaianJuz} Juz · Target belum diatur)`
                            }
                            valueLabel={
                              targetInfo.status !== 'non_tahfidz' && targetInfo.targetJuz !== null
                                ? `${pct}%`
                                : '-'
                            }
                            percentage={pct}
                            tone="emerald"
                          />
                        );
                      })()}
                      <HorizontalBarStat
                        label="Indeks Kedisiplinan & Akhlak Asrama"
                        valueLabel={`${activeChild.poinKedisiplinan} / 100`}
                        percentage={activeChild.poinKedisiplinan}
                        tone="gold"
                      />
                    </div>
                  </DataPanel>

                  <DataPanel title="Profil & Kondisi Resmi Ananda">
                    <div className="grid grid-cols-2 gap-y-2.5 gap-x-3 text-xs">
                      <div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400">Nomor Induk Santri</div>
                        <div className="font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200">{activeChild.nis}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400">Jenjang / Kelas</div>
                        <div className="font-semibold text-[#14241E] dark:text-slate-100">{activeChild.jenjang}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400">Asrama &amp; Kamar</div>
                        <div className="font-medium text-[#14241E] dark:text-slate-100">
                          {activeChild.asrama} · Km. {activeChild.kamar}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400">Halaqah / Diniyah</div>
                        <div className="font-medium text-[#14241E] dark:text-slate-100">{activeChild.namaKelas}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400">Kota Asal / Masuk</div>
                        <div className="font-medium text-[#14241E] dark:text-slate-100">
                          {activeChild.kotaAsal} ({activeChild.tahunMasuk})
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400">Akun Wali Aktif</div>
                        <div className="font-medium text-[#0C3B2E] dark:text-emerald-200">
                          {user.nama} ({user.hubunganWali ?? 'Wali'}) ·{' '}
                          <span className="font-mono">@{user.username}</span>
                        </div>
                      </div>
                    </div>
                  </DataPanel>
                </div>
              </div>
            </div>
          )}

          {/* 2. ABSENSI & CATATAN PRIVAT */}
          {section === 'absensi' && activeChild && (
            <div className="space-y-6">
              <PageHeader
                title={`Absensi & Catatan Privat ${activeChild.nama}`}
                subtitle="Pantauan kehadiran halaqah, madrasah diniyah, dan catatan pembinaan privat khusus wali ananda."
              />

              <DataPanel title="Riwayat Presensi Halaqah & Kelas" noPadding>
                {childAbsensi.length === 0 ? (
                  <EmptyState
                    title="Belum ada data absensi"
                    description="Presensi harian yang diinput Asatidz akan tampil di sini."
                  />
                ) : (
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Tanggal</th>
                          <th className="py-3 px-4 whitespace-nowrap">Kelas & Sesi</th>
                          <th className="py-3 px-4 whitespace-nowrap">Status</th>
                          <th className="py-3 px-4 whitespace-nowrap">Keterangan & Pencatat</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {childAbsensi.map((a) => (
                          <tr key={a.id}>
                            <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                              {formatDateId(a.tanggal)}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{a.namaKelas}</div>
                              <div className="text-[#597067] dark:text-slate-300">{a.sesi}</div>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <StatusIndicator
                                label={a.status.toUpperCase()}
                                tone={
                                  a.status === 'hadir'
                                    ? 'success'
                                    : a.status === 'izin' || a.status === 'sakit'
                                    ? 'warning'
                                    : 'danger'
                                }
                              />
                            </td>
                            <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">
                              <div>{a.keterangan}</div>
                              <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                                Oleh {a.dicatatOleh}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </DataPanel>

              <DataPanel
                title="Catatan Kedisiplinan & Pelanggaran Privat Ananda"
                subtitle="Hanya dapat dilihat oleh Wali Santri dari ananda yang bersangkutan."
                noPadding
              >
                {childKedisiplinan.length === 0 ? (
                  <EmptyState
                    title="Belum ada catatan khusus"
                    description="Apresiasi prestasi maupun catatan pelanggaran ananda akan ditampilkan secara privat di sini."
                  />
                ) : (
                  <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                    {childKedisiplinan.map((d) => (
                      <div
                        key={d.id}
                        className="px-5 py-3.5 flex items-center justify-between gap-4"
                      >
                        <div>
                          <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">
                            {d.jenis === 'pelanggaran' ? '[Pelanggaran]' : '[Apresiasi]'} {d.kategori}
                          </div>
                          <div className="text-[#4C635A] dark:text-slate-300">{d.keterangan}</div>
                          <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                            {formatDateId(d.tanggal)} · {d.petugas}
                          </div>
                        </div>
                        <div
                          className={`font-mono font-bold tabular-nums ${
                            d.poin >= 0 ? 'text-[#157347] dark:text-emerald-300' : 'text-[#B91C1C] dark:text-rose-300'
                          }`}
                        >
                          {d.poin > 0 ? `+${d.poin}` : d.poin} poin
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </DataPanel>
            </div>
          )}

          {/* 3. HAFALAN & NILAI */}
          {section === 'hafalan_nilai' && activeChild && (
            <div className="space-y-6">
              <PageHeader
                title={`Hafalan & Nilai ${activeChild.nama}`}
                subtitle="Rincian setoran Al-Qur'an dan evaluasi nilai mata pelajaran semester berjalan."
              />

              <DataPanel title="Riwayat Setoran Hafalan Al-Qur'an" noPadding>
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4 whitespace-nowrap">Tanggal</th>
                        <th className="py-3 px-4 whitespace-nowrap">Juz & Surah</th>
                        <th className="py-3 px-4 whitespace-nowrap">Jenis</th>
                        <th className="py-3 px-4 whitespace-nowrap">Penguji</th>
                        <th className="py-3 px-4 whitespace-nowrap">Predikat</th>
                        <th className="py-3 px-4 whitespace-nowrap">Catatan Ustadz</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                      {childHafalan.map((h) => (
                        <tr key={h.id}>
                          <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(h.tanggal)}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                            Juz {h.juz} · {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                          </td>
                          <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{h.jenisSetoran}</td>
                          <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{h.ustadzPenguji}</td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <StatusIndicator
                              label={h.predikat}
                              tone={
                                h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'
                              }
                            />
                          </td>
                          <td className="py-3 px-4 text-[#597067] dark:text-slate-300 whitespace-nowrap">{h.catatan}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>

              <DataPanel title="Daftar Nilai Akademik & Diniyah" noPadding>
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4 whitespace-nowrap">Mata Pelajaran</th>
                        <th className="py-3 px-4 whitespace-nowrap">Kategori</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Tugas</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Ujian</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Akhir</th>
                        <th className="py-3 px-4 whitespace-nowrap">Predikat</th>
                        <th className="py-3 px-4 whitespace-nowrap">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                      {childNilai.map((n) => (
                        <tr key={n.id}>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                            {n.mataPelajaran}
                          </td>
                          <td className="py-3 px-4 text-[#597067] dark:text-slate-300 whitespace-nowrap">{n.kategori}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            {n.nilaiTugas}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            {n.nilaiUjian}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                            {n.nilaiAkhir}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#9A721A] dark:text-[#E8C55A] whitespace-nowrap">
                            {n.predikat}
                          </td>
                          <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">{n.catatan}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>
            </div>
          )}

          {/* 4. TAGIHAN & PEMBAYARAN */}
          {section === 'keuangan' && (
            <div className="space-y-6">
              <PageHeader
                title="Tagihan & Pembayaran Syahriah"
                subtitle="Rincian kewajiban biaya pendidikan, konsumsi asrama, dan riwayat verifikasi bendahara."
              />

              {payNotice && (
                <div className="p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
                  {payNotice}
                </div>
              )}

              {payError && (
                <div className="p-3.5 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs font-medium text-[#991B1B] dark:text-rose-300">
                  {payError}
                </div>
              )}

              <DataPanel title="Daftar Tagihan Ananda" noPadding>
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4 whitespace-nowrap">Kode & Santri</th>
                        <th className="py-3 px-4 whitespace-nowrap">Periode & Jenis</th>
                        <th className="py-3 px-4 whitespace-nowrap">Jatuh Tempo</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Nominal</th>
                        <th className="py-3 px-4 whitespace-nowrap">Status</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                      {childTagihan.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{t.namaSantri}</div>
                            <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                              {t.kodeTagihan}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-medium text-[#14241E] dark:text-slate-100">{t.periode}</div>
                            <div className="text-[#597067] dark:text-slate-300">{t.jenisTagihan}</div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(t.jatuhTempo)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-[#14241E] dark:text-slate-100 whitespace-nowrap">
                            {formatRupiah(t.nominal)}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <StatusIndicator
                              label={
                                t.status === 'lunas'
                                  ? 'Lunas Terverifikasi'
                                  : t.status === 'menunggu_verifikasi'
                                  ? 'Menunggu Verifikasi Bendahara'
                                  : 'Belum Dibayar'
                              }
                              tone={
                                t.status === 'lunas'
                                  ? 'success'
                                  : t.status === 'menunggu_verifikasi'
                                  ? 'warning'
                                  : 'danger'
                              }
                            />
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {t.status === 'belum_bayar' ? (
                              <button
                                type="button"
                                disabled={confirmingTagihanId === t.id}
                                onClick={() => void handleConfirmPayment(t.id)}
                                className="px-3 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                              >
                                {confirmingTagihanId === t.id ? 'Mengirim...' : 'Konfirmasi Bayar'}
                              </button>
                            ) : t.status === 'menunggu_verifikasi' ? (
                              <div className="text-[11px] leading-snug">
                                <div className="font-semibold text-[#9A6700] dark:text-amber-300">
                                  Menunggu verifikasi bendahara
                                </div>
                                <div className="text-[#647D73] dark:text-slate-400">
                                  {t.tanggalBayar ? `Dikirim ${formatDateId(t.tanggalBayar)}` : 'Dalam antrean Cek Bayar'}
                                </div>
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#647D73] dark:text-slate-400">
                                {t.tanggalBayar ? formatDateId(t.tanggalBayar) : '—'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>

              <DataPanel
                title="Riwayat Pembayaran Terverifikasi"
                subtitle="Arsip bukti pelunasan syahriah yang telah diverifikasi bendahara pesantren."
                noPadding
              >
                {childTagihan.filter((t) => t.status === 'lunas').length === 0 ? (
                  <EmptyState
                    title="Belum ada riwayat pembayaran lunas"
                    description="Pembayaran yang telah diverifikasi bendahara akan tampil pada tabel ini."
                  />
                ) : (
                  <div className="w-full overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4 whitespace-nowrap">Tanggal Bayar</th>
                          <th className="py-3 px-4 whitespace-nowrap">Santri &amp; Periode</th>
                          <th className="py-3 px-4 whitespace-nowrap">Metode &amp; Catatan</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Nominal Lunas</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                        {childTagihan
                          .filter((t) => t.status === 'lunas')
                          .map((t) => (
                            <tr key={`paid-${t.id}`}>
                              <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                                {formatDateId(t.tanggalBayar)}
                              </td>
                              <td className="py-3 px-4 whitespace-nowrap">
                                <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{t.namaSantri}</div>
                                <div className="text-[11px] text-[#597067] dark:text-slate-300">
                                  {t.periode} · {t.kodeTagihan}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300 whitespace-nowrap">
                                <div>{t.metodeBayar ?? 'Transfer Bank'}</div>
                                {t.catatan && (
                                  <div className="text-[11px] text-[#647D73] dark:text-slate-400">{t.catatan}</div>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right font-mono font-bold text-[#157347] dark:text-emerald-300 tabular-nums whitespace-nowrap">
                                {formatRupiah(t.nominal)}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </DataPanel>
            </div>
          )}

          {/* 5. PENGAJUAN IZIN PULANG */}
          {section === 'perizinan' && (
            <div className="space-y-6">
              <PageHeader
                title="Pengajuan & Pantauan Izin Pulang"
                subtitle="Ajukan izin keluar/pulang untuk ananda dan pantau bukti verifikasi keluar maupun kembali di gerbang."
              />
              <PerizinanSecurityModule
                key={activeChild?.id ?? 'no-child'}
                user={user}
                perizinanList={childPerizinan}
                santriList={activeChild ? [activeChild] : []}
                canVerify={false}
                flowMode="wali_santri"
                onReload={loadData}
              />
            </div>
          )}

          {/* 6. PENGUMUMAN */}
          {section === 'pengumuman' && (
            <div className="space-y-6">
              <PageHeader
                title="Pengumuman Pesantren"
                subtitle="Informasi resmi dari Dewan Pengasuh, Pengurus, dan Bidang Pendidikan."
              />
              <div className="space-y-4">
                {visiblePengumuman.length === 0 ? (
                  <DataPanel>
                    <p className="text-sm text-[#597067] dark:text-slate-300">
                      Belum ada pengumuman untuk Wali Santri saat ini.
                    </p>
                  </DataPanel>
                ) : (
                  visiblePengumuman.map((p) => (
                    <DataPanel key={p.id}>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#597067] dark:text-slate-300 mb-2">
                        <span>
                          {p.kategori} · {formatDateId(p.tanggalPublikasi)}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#0C3B2E]/10 dark:bg-[#14533E]/60 text-[#0C3B2E] dark:text-[#E3BA54] border border-[#0C3B2E]/20 dark:border-[#D4AF37]/30 text-[11px] font-semibold">
                            Sasaran: {formatAnnouncementTargetLabel(p)}
                          </span>
                          {p.prioritas === 'penting' && (
                            <StatusIndicator label="Prioritas Penting" tone="warning" />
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

          {/* 7. AKUN SAYA */}
          {section === 'akun' && (
            <AkunModule
              user={user}
              onUserUpdated={onUserUpdated}
              santriProfile={activeChild}
              nilaiList={childNilai}
              absensiList={childAbsensi}
              hafalanList={childHafalan}
              tagihanList={childTagihan}
              onLogout={onLogout}
            />
          )}
        </div>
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

      {/* Modal "+ Tambah Anak" */}
      {addChildOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tambah-anak-title"
          onClick={closeAddChildModal}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914]">
              <div>
                <h3
                  id="tambah-anak-title"
                  className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200"
                >
                  Tambah Anak ke Akun Wali
                </h3>
                <p className="text-[11px] text-[#526B61] dark:text-slate-400">
                  Masukkan NIS sesuai Data Master pondok untuk menautkan saudara kandung.
                </p>
              </div>
              <button
                type="button"
                onClick={closeAddChildModal}
                disabled={addChildSubmitting}
                aria-label="Tutup form tambah anak"
                className="p-1.5 rounded-lg text-[#526B61] dark:text-slate-300 hover:bg-[#EDF3F0] dark:hover:bg-[#132B23] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitAddChild} className="p-5 space-y-4">
              {addChildError && (
                <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-rose-950/60 border border-[#FECACA] dark:border-rose-800/70 text-xs font-medium text-[#991B1B] dark:text-rose-200">
                  {addChildError}
                </div>
              )}

              <div>
                <label
                  htmlFor="add-child-nis"
                  className="block text-xs font-semibold text-[#384E45] dark:text-slate-200 mb-1.5"
                >
                  NIS Anak
                </label>
                <input
                  id="add-child-nis"
                  type="text"
                  required
                  value={addChildNis}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setAddChildNis(nextVal);
                    if (
                      addChildMatched &&
                      nextVal.trim().toLowerCase() !== addChildMatched.nis.trim().toLowerCase()
                    ) {
                      setAddChildMatched(null);
                      if (addChildAutoFilled) {
                        setAddChildNama('');
                        setAddChildAutoFilled(false);
                      }
                    }
                  }}
                  placeholder="Contoh: 202401024"
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="add-child-nama"
                    className="block text-xs font-semibold text-[#384E45] dark:text-slate-200"
                  >
                    Nama Lengkap Anak
                  </label>
                  {addChildAutoFilled && addChildMatched && (
                    <button
                      type="button"
                      onClick={() => {
                        setAddChildNis('');
                        setAddChildNama('');
                        setAddChildMatched(null);
                        setAddChildAutoFilled(false);
                        setAddChildLookupStatus('idle');
                        setAddChildError(null);
                      }}
                      className="text-[11px] font-semibold text-[#0B3D2E] dark:text-[#E8C55A] hover:underline cursor-pointer"
                    >
                      Ubah / Reset
                    </button>
                  )}
                </div>
                <input
                  id="add-child-nama"
                  type="text"
                  required
                  readOnly={addChildAutoFilled}
                  value={addChildNama}
                  onChange={(e) => setAddChildNama(e.target.value)}
                  placeholder="Otomatis terisi dari NIS"
                  className={`w-full px-3.5 py-2.5 text-xs rounded-xl border ${
                    addChildAutoFilled
                      ? 'bg-emerald-50/80 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700/70 text-[#0B3D2E] dark:text-emerald-100 font-medium cursor-not-allowed'
                      : 'border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100'
                  } focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40`}
                />
              </div>

              {addChildLookupStatus === 'checking' && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Mencari kecocokan NIS di Data Master...
                </p>
              )}
              {addChildLookupStatus === 'matched' && addChildMatched && (
                <div className="flex items-start gap-1.5 px-3 py-2 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-[11px] text-[#0B3D2E] dark:text-emerald-200 leading-snug">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    Cocok dengan Data Master:{' '}
                    <span className="font-semibold">{addChildMatched.nama}</span>
                    {addChildMatched.kelasAsrama ? ` • ${addChildMatched.kelasAsrama}` : ''}
                  </span>
                </div>
              )}
              {addChildLookupStatus === 'pendaftar_baru' && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Data santri masih berstatus pendaftar baru dan belum dapat ditautkan.
                </p>
              )}
              {addChildLookupStatus === 'not_found' && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  NIS belum ditemukan di Data Master
                </p>
              )}
              {addChildLookupStatus === 'error' && (
                <p className="text-[11px] text-rose-700 dark:text-rose-300">
                  Gagal mengambil data santri: {addChildLookupError || 'Silakan coba lagi.'}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E3EAE6] dark:border-[#1E3B31]">
                <button
                  type="button"
                  onClick={closeAddChildModal}
                  disabled={addChildSubmitting}
                  className="px-3.5 py-2 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] hover:bg-[#EDF3F0] dark:hover:bg-[#132B23] text-[#4C635A] dark:text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={addChildSubmitting || addChildLookupStatus === 'checking'}
                  className="px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {addChildSubmitting ? 'Menautkan...' : 'Tautkan Anak'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PortalShell>
  );
}