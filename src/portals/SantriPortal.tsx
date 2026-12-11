import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Plus,
  ScanFace,
  User,
} from 'lucide-react';
import type {
  AbsensiRecord,
  HafalanRecord,
  JadwalHarianItem,
  JadwalPelajaranItem,
  KedisiplinanRecord,
  MonitoringLiburanResponse,
  NilaiRecord,
  PengumumanRecord,
  PerizinanRecord,
  SantriRecord,
  TagihanRecord,
  TickerConfig,
  UserAccount,
} from '../shared/types';
import { apiRequest, updateMySantriPhoto } from '../lib/api';
import { uploadSantriPhoto } from '../lib/storage';
import { PortalSuspenseFallback, usePortalSwrCache } from '../lib/portalSwrCache';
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

interface SantriCacheSnapshot {
  profil: SantriRecord | null;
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
  selectedDate: string;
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
  const initialCache = swrCache.getSnapshot<SantriCacheSnapshot>(cacheKey);
  const hasLoadedRef = useRef(Boolean(initialCache));

  const [section, setSection] = useState('beranda');
  const [loading, setLoading] = useState(!initialCache);
  const [jadwalTab, setJadwalTab] = useState<'harian' | 'pelajaran'>('harian');
  const [bagianFilter, setBagianFilter] = useState<'Semua' | 'Pagi' | 'Siang' | 'Sore' | 'Malam'>('Semua');
  const [riwayatTab, setRiwayatTab] = useState<
    'kegiatan_rumah' | 'absensi' | 'raport' | 'hafalan' | 'izin_qr'
  >('kegiatan_rumah');

  const [profil, setProfil] = useState<SantriRecord | null>(() => initialCache?.data.profil ?? null);
  const [jadwal, setJadwal] = useState<JadwalHarianItem[]>(() => initialCache?.data.jadwal ?? []);
  const [jadwalPelajaran, setJadwalPelajaran] = useState<JadwalPelajaranItem[]>(
    () => initialCache?.data.jadwalPelajaran ?? []
  );
  const [absensi, setAbsensi] = useState<AbsensiRecord[]>(() => initialCache?.data.absensi ?? []);
  const [nilai, setNilai] = useState<NilaiRecord[]>(() => initialCache?.data.nilai ?? []);
  const [hafalan, setHafalan] = useState<HafalanRecord[]>(() => initialCache?.data.hafalan ?? []);
  const [pengumuman, setPengumuman] = useState<PengumumanRecord[]>(
    () => initialCache?.data.pengumuman ?? []
  );
  const [notifModalOpen, setNotifModalOpen] = useState(false);
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>(
    () => initialCache?.data.kedisiplinan ?? []
  );
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>(
    () => initialCache?.data.perizinan ?? []
  );
  const [tagihan, setTagihan] = useState<TagihanRecord[]>(() => initialCache?.data.tagihan ?? []);
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(
    () => initialCache?.data.liburanData ?? null
  );
  const [tickerConfig, setTickerConfig] = useState<TickerConfig | null>(
    () => initialCache?.data.tickerConfig ?? null
  );
  const [tickerManagerOpen, setTickerManagerOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(() => initialCache?.data.selectedDate ?? '');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [liburanError, setLiburanError] = useState<string | null>(null);

  // Modal setoran hafalan mandiri
  const [hafalanModal, setHafalanModal] = useState(false);
  const [juz, setJuz] = useState('11');
  const [surah, setSurah] = useState('');
  const [ayatMulai, setAyatMulai] = useState('1');
  const [ayatSelesai, setAyatSelesai] = useState('15');
  const [jenisSetoran, setJenisSetoran] = useState<'Ziyadah' | 'Murajaah'>('Ziyadah');
  const [catatan, setCatatan] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoImgFailed, setPhotoImgFailed] = useState(false);
  const [photoStatus, setPhotoStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [faceEnrollOpen, setFaceEnrollOpen] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [kegiatanFilter, setKegiatanFilter] = useState<'semua' | 'sudah' | 'belum'>('semua');
  const checklistRef = useRef<HTMLDivElement | null>(null);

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
      setProfil(updated.data);
      onUserUpdated?.({ ...user, fotoUrl: updated.data.fotoUrl ?? uploaded.url });
      setPhotoImgFailed(false);
      setPhotoStatus({
        type: 'ok',
        text: `Foto profil berhasil diperbarui (${uploaded.sizeKb} KB).`,
      });
    } catch (err) {
      setPhotoStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memperbarui foto profil.',
      });
    } finally {
      setPhotoUploading(false);
    }
  };

  const loadLiburan = useCallback(async (tgl?: string) => {
    const q = tgl ? `?tanggal=${encodeURIComponent(tgl)}` : '';
    const res = await apiRequest<MonitoringLiburanResponse>(`/api/liburan/monitoring${q}`);
    setLiburanData(res);
    setSelectedDate(res.tanggalTerpilih);
  }, []);

  const loadData = useCallback(async () => {
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const [snt, jdw, jpl, abs, nil, hfl, pgm, dsp, izn, keu, lib, tck] = await Promise.all([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian'),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman'),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
        apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
        apiRequest<{ tagihan: TagihanRecord[] }>('/api/keuangan').catch(() => ({
          tagihan: [] as TagihanRecord[],
        })),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring'),
        apiRequest<{ data: TickerConfig }>('/api/ticker-config').catch(() => ({
          data: null as TickerConfig | null,
        })),
      ]);
      const nextProfil = snt.data[0] ?? null;
      const nextTagihan = keu.tagihan ?? [];
      const nextTickerConfig = tck.data ?? null;
      setProfil(nextProfil);
      setJadwal(jdw.data);
      setJadwalPelajaran(jpl.data);
      setAbsensi(abs.data);
      setNilai(nil.data);
      setHafalan(hfl.data);
      setPengumuman(pgm.data);
      setKedisiplinan(dsp.data);
      setPerizinan(izn.data);
      setTagihan(nextTagihan);
      setLiburanData(lib);
      setTickerConfig(nextTickerConfig);
      setSelectedDate(lib.tanggalTerpilih);
      hasLoadedRef.current = true;
      swrCache.setSnapshot<SantriCacheSnapshot>(cacheKey, {
        profil: nextProfil,
        jadwal: jdw.data,
        jadwalPelajaran: jpl.data,
        absensi: abs.data,
        nilai: nil.data,
        hafalan: hfl.data,
        pengumuman: pgm.data,
        kedisiplinan: dsp.data,
        perizinan: izn.data,
        tagihan: nextTagihan,
        liburanData: lib,
        tickerConfig: nextTickerConfig,
        selectedDate: lib.tanggalTerpilih,
      });
    } finally {
      setLoading(false);
    }
  }, [cacheKey, swrCache]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activePhotoUrl = profil?.fotoUrl || user.fotoUrl || '';

  useEffect(() => {
    setPhotoImgFailed(false);
  }, [activePhotoUrl]);

  // Auto-reset otomatis tepat saat pergantian tanggal pukul 00:00 atau saat layar HP/tab kembali dibuka
  useEffect(() => {
    if (!liburanData?.hariIni) return;

    const checkDayRollover = () => {
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      const localToday = `${yyyy}-${mm}-${dd}`;

      if (localToday !== liburanData.hariIni) {
        setLiburanError(null);
        void loadLiburan();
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
  }, [liburanData?.hariIni, loadLiburan]);

  const myLiburanReport = liburanData?.santriReports[0] ?? null;
  const config = liburanData?.config ?? null;
  const isPesertaLiburan = Boolean(
    profil && config?.pesertaSantriIds?.includes(profil.id)
  );
  const isModeLiburanAktif = Boolean(
    config && config.aktif && config.statusEfektif === 'aktif' && isPesertaLiburan
  );
  const isTodaySelected = Boolean(
    liburanData && selectedDate && selectedDate === liburanData.hariIni
  );
  // Hanya tanggal hari ini (today) yang boleh dicentang; tanggal kemarin atau besok otomatis terkunci
  const canFillSelectedDate = Boolean(
    isModeLiburanAktif &&
      config &&
      liburanData &&
      isTodaySelected &&
      selectedDate >= config.tanggalMulai &&
      selectedDate <= config.tanggalBerakhir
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

  const handleToggleKegiatan = async (
    kegiatanId: string,
    currentStatus: 'sudah' | 'belum'
  ) => {
    if (!canFillSelectedDate) {
      setLiburanError(
        'Pengisian hanya berlaku untuk tanggal hari ini. Catatan hari sebelumnya sudah terkunci otomatis.'
      );
      return;
    }
    setLiburanError(null);
    setTogglingId(kegiatanId);
    try {
      const nextStatus = currentStatus === 'sudah' ? 'belum' : 'sudah';
      await apiRequest('/api/liburan/laporan', {
        method: 'POST',
        body: {
          kegiatanId,
          tanggal: liburanData?.hariIni ?? selectedDate,
          status: nextStatus,
        },
      });
      await loadLiburan();
    } catch (err) {
      setLiburanError(
        err instanceof Error ? err.message : 'Gagal memperbarui status kegiatan.'
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleChangeTanggal = async (tgl: string) => {
    setLiburanError(null);
    setSelectedDate(tgl);
    await loadLiburan(tgl);
  };

  const handleCatatHafalan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await apiRequest('/api/hafalan', {
        method: 'POST',
        body: {
          juz: Math.max(1, Math.min(30, Number(juz) || 1)),
          surah,
          ayatMulai: Math.max(1, Number(ayatMulai) || 1),
          ayatSelesai: Math.max(1, Number(ayatSelesai) || 1),
          jenisSetoran,
          catatan,
        },
      });
      setHafalanModal(false);
      setSurah('');
      setCatatan('');
      await loadData();
      setNotice('Catatan setoran hafalan berhasil dikirim ke antrean uji Ustadz Musyrif.');
    } finally {
      setSaving(false);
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
        setNotice(null);
        if (id === 'kegiatan_rumah') {
          void loadLiburan();
        }
        setSection(id);
      }}
      onLogout={onLogout}
      accessWarning={accessWarning}
      onDismissWarning={onDismissWarning}
    >
      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <div className="space-y-5">
          {section !== 'beranda' && (
            <BackToBerandaButton
              onClick={() => {
                setLiburanError(null);
                setNotice(null);
                setSection('beranda');
              }}
            />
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
                <div className="-mt-5 relative z-10 mx-2 sm:mx-4 rounded-2xl bg-white dark:bg-[#0D201A] shadow-md border border-emerald-900/5 dark:border-[#1E3B31] p-3 sm:px-5 sm:py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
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
                          : `${profil.capaianJuz} / ${profil.targetJuz} Juz`}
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

                  {isModeLiburanAktif ? (
                    <button
                      type="button"
                      onClick={() => {
                        void loadLiburan();
                        setSection('kegiatan_rumah');
                      }}
                      className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                    >
                      <ClipboardCheck className="w-4 h-4 text-[#D4AF37] shrink-0" />
                      <span>Isi Kegiatan Liburan</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setHafalanModal(true)}
                      className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                    >
                      <Plus className="w-4 h-4 text-[#D4AF37] shrink-0" />
                      <span>Setoran Hafalan</span>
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
                className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 sm:gap-3"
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
                      void loadLiburan();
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
                    tint: 'bg-orange-100/80 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300',
                    onClick: () => {
                      setRiwayatTab('izin_qr');
                      setSection('riwayat');
                    },
                  },
                  {
                    label: 'Profil',
                    icon: User,
                    tint: 'bg-teal-100/80 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300',
                    onClick: () => setSection('profil'),
                  },
                ].map((shortcut) => {
                  const Icon = shortcut.icon;
                  return (
                    <button
                      key={shortcut.label}
                      type="button"
                      onClick={shortcut.onClick}
                      className="min-h-[76px] sm:min-h-[80px] rounded-2xl bg-white dark:bg-[#0D201A] border border-slate-200/80 dark:border-[#1E3B31] py-3 px-3 flex flex-col items-center justify-center gap-1.5 text-center shadow-xs hover:border-[#0B3D2E]/30 hover:shadow-sm transition-[transform,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer"
                    >
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${shortcut.tint}`}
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
                    void loadLiburan();
                    setSection('kegiatan_rumah');
                  }}
                />
                <MetricTile
                  label="Capaian Hafalan"
                  value={`${profil.capaianJuz}/${profil.targetJuz} Juz`}
                  detail={`${hafalan.filter((h) => h.statusVerifikasi === 'menunggu').length} menunggu uji`}
                  accent="blue"
                  icon={BookOpenCheck}
                  onClick={() => {
                    setRiwayatTab('hafalan');
                    setSection('riwayat');
                  }}
                />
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
                    void loadLiburan();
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
                        void loadLiburan();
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
                  {/* Tampilan Mobile: Card List */}
                  <div className="md:hidden divide-y divide-slate-100 dark:divide-[#19332A]">
                    {jadwalPelajaran.map((jp) => (
                      <div key={`m-${jp.id}`} className="p-4 flex items-start gap-3">
                        <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-[#0B3D2E] dark:text-emerald-200 flex items-center justify-center shrink-0">
                          <CalendarClock className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200 leading-snug">
                            {jp.mataPelajaran}
                          </div>
                          <div className="text-xs text-[#4C635A] dark:text-slate-300 mt-0.5">
                            {jp.kitab} · {jp.ustadzNama}
                          </div>
                          <div className="text-[11px] text-[#597067] dark:text-slate-300 mt-1">
                            {jp.kategori} · {jp.ruang}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-xs font-bold text-[#0B3D2E] dark:text-emerald-200">{jp.hari}</div>
                          <div className="font-mono text-[11px] text-[#9A721A] dark:text-[#E8C55A] tabular-nums mt-0.5">
                            {jp.waktu}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Tampilan Tablet & Desktop: Tabel */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4">Hari &amp; Waktu</th>
                          <th className="py-3 px-4">Mata Pelajaran / Kitab</th>
                          <th className="py-3 px-4">Bidang</th>
                          <th className="py-3 px-4">Pengampu</th>
                          <th className="py-3 px-4">Ruang</th>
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
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-[#14241E] dark:text-slate-100">{jp.mataPelajaran}</div>
                              <div className="text-[11px] text-[#597067] dark:text-slate-300">{jp.kitab}</div>
                            </td>
                            <td className="py-3.5 px-4 text-[#597067] dark:text-slate-300">{jp.kategori}</td>
                            <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300">{jp.ustadzNama}</td>
                            <td className="py-3.5 px-4 text-[#597067] dark:text-slate-300">{jp.ruang}</td>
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
                        onClick={() => void loadLiburan()}
                        className="px-3 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer"
                      >
                        Kembali ke Hari Ini
                      </button>
                    )}
                  </div>
                }
              />

              {/* Mode Liburan Status Banner */}
              {!isModeLiburanAktif ? (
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

              {liburanError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs text-[#991B1B] dark:text-rose-300"
                >
                  {liburanError}
                </div>
              )}

              {myLiburanReport && (
                <>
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
                      value={`${myLiburanReport.persentase}%`}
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
                          ? 'Ketuk setiap kegiatan hari ini untuk menandai Sudah dilaksanakan atau Belum dilaksanakan.'
                          : 'Arsip tampilan baca saja (read-only). Tanggal sudah lewat dan tidak dapat diubah.'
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
                      <div className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        {myLiburanReport.detailHarian
                          .filter((item) =>
                            kegiatanFilter === 'semua' ? true : item.status === kegiatanFilter
                          )
                          .map((item) => {
                        const isDone = item.status === 'sudah';
                        const isBusy = togglingId === item.kegiatanId;
                        return (
                          <button
                            key={item.kegiatanId}
                            type="button"
                            disabled={!canFillSelectedDate || isBusy}
                            onClick={() => handleToggleKegiatan(item.kegiatanId, item.status)}
                            className={`w-full text-left px-5 py-4 flex items-start justify-between gap-4 transition-colors ${
                              canFillSelectedDate
                                ? 'hover:bg-[#F5FBF8] dark:hover:bg-[#132B23] cursor-pointer'
                                : 'opacity-80 cursor-not-allowed'
                            } ${isDone ? 'bg-[#FAFDFA] dark:bg-[#0A1914]' : 'bg-white dark:bg-[#0D201A]'}`}
                          >
                            <div className="flex items-start gap-3.5 min-w-0">
                              <span className="mt-0.5 shrink-0">
                                {isDone ? (
                                  <CheckCircle2 className="w-5 h-5 text-[#157347] dark:text-emerald-300" />
                                ) : (
                                  <Circle className="w-5 h-5 text-[#9BB0A7] dark:text-slate-400" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <div
                                  className={`font-display text-sm font-bold ${
                                    isDone ? 'text-[#0C3B2E] dark:text-emerald-200' : 'text-[#14241E] dark:text-slate-100'
                                  }`}
                                >
                                  {item.nama}
                                </div>
                                <div className="text-xs text-[#597067] dark:text-slate-300 mt-0.5">
                                  {item.jadwalWaktu} · {item.target}
                                </div>
                              </div>
                            </div>

                            <div className="text-right shrink-0 space-y-0.5">
                              <StatusIndicator
                                label={
                                  isBusy
                                    ? 'Menyimpan...'
                                    : isDone
                                    ? 'Sudah dilaksanakan'
                                    : 'Belum dilaksanakan'
                                }
                                tone={isDone ? 'success' : 'neutral'}
                              />
                              {item.waktuPengisian && (
                                <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400 tabular-nums">
                                  {formatDateTimeId(item.waktuPengisian)}
                                </div>
                              )}
                            </div>
                          </button>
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
                action={
                  riwayatTab === 'hafalan' ? (
                    <button
                      type="button"
                      onClick={() => setHafalanModal(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>Catat Setoran Hafalan</span>
                    </button>
                  ) : undefined
                }
              />

              {notice && (
                <div className="p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
                  {notice}
                </div>
              )}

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
                    <>
                      {/* Tampilan Mobile: Card List */}
                      <div className="md:hidden divide-y divide-slate-100 dark:divide-[#19332A]">
                        {absensi.map((a) => (
                          <div key={`m-${a.id}`} className="p-4 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-[#0B3D2E] dark:text-emerald-200 flex items-center justify-center shrink-0">
                                <ClipboardCheck className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200 truncate">
                                  {a.namaKelas}
                                </div>
                                <div className="text-xs text-[#597067] dark:text-slate-300 mt-0.5">
                                  {formatDateId(a.tanggal)} · {a.sesi}
                                </div>
                                <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5 truncate">
                                  {a.keterangan || `Oleh ${a.dicatatOleh}`}
                                </div>
                              </div>
                            </div>
                            <div className="shrink-0">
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
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Tampilan Tablet & Desktop: Tabel */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                              <th className="py-3 px-4">Tanggal</th>
                              <th className="py-3 px-4">Kelas &amp; Sesi</th>
                              <th className="py-3 px-4">Status</th>
                              <th className="py-3 px-4">Keterangan &amp; Pengampu</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                            {absensi.map((a) => (
                              <tr key={a.id}>
                                <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                                  {formatDateId(a.tanggal)}
                                </td>
                                <td className="py-3.5 px-4">
                                  <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{a.namaKelas}</div>
                                  <div className="text-[#597067] dark:text-slate-300">{a.sesi}</div>
                                </td>
                                <td className="py-3.5 px-4">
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
                                <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300">
                                  <div>{a.keterangan}</div>
                                  <div className="text-[11px] text-[#647D73] dark:text-slate-400">Oleh {a.dicatatOleh}</div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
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
                  {/* Tampilan Mobile: Card List Nilai ala Referensi */}
                  <div className="md:hidden divide-y divide-slate-100 dark:divide-[#19332A]">
                    {nilai.map((n) => (
                      <div key={`m-${n.id}`} className="p-4 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-2xl bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 flex items-center justify-center shrink-0">
                            <GraduationCap className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200 truncate">
                              {n.mataPelajaran}
                            </div>
                            <div className="text-xs text-[#597067] dark:text-slate-300 mt-0.5">
                              {n.kategori} · Tugas {n.nilaiTugas} · Ujian {n.nilaiUjian}
                            </div>
                            {n.catatan && (
                              <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5 truncate">
                                {n.catatan}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-display text-lg font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums">
                            {n.nilaiAkhir}
                          </div>
                          <div className="text-[11px] font-bold text-[#9A721A] dark:text-[#E8C55A]">
                            {n.predikat}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Tampilan Tablet & Desktop: Tabel */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4">Mata Pelajaran</th>
                          <th className="py-3 px-4">Bidang</th>
                          <th className="py-3 px-4 text-right">Tugas</th>
                          <th className="py-3 px-4 text-right">Ujian</th>
                          <th className="py-3 px-4 text-right">Akhir</th>
                          <th className="py-3 px-4">Predikat</th>
                          <th className="py-3 px-4">Catatan Ustadz</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        {nilai.map((n) => (
                          <tr key={n.id}>
                            <td className="py-3.5 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200">
                              {n.mataPelajaran}
                            </td>
                            <td className="py-3.5 px-4 text-[#597067] dark:text-slate-300">{n.kategori}</td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                              {n.nilaiTugas}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                              {n.nilaiUjian}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-[#0C3B2E] dark:text-emerald-200">
                              {n.nilaiAkhir}
                            </td>
                            <td className="py-3.5 px-4 font-bold text-[#9A721A] dark:text-[#E8C55A]">{n.predikat}</td>
                            <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300">{n.catatan}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              )}

              {riwayatTab === 'hafalan' && (
                <DataPanel title="Riwayat Setoran Hafalan Al-Qur'an Saya" noPadding>
                  {/* Tampilan Mobile: Card List */}
                  <div className="md:hidden divide-y divide-slate-100 dark:divide-[#19332A]">
                    {hafalan.map((h) => (
                      <div key={`m-${h.id}`} className="p-4 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-2xl bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                            <BookOpenCheck className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                              Juz {h.juz} · QS. {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                            </div>
                            <div className="text-xs text-[#597067] dark:text-slate-300 mt-0.5">
                              {formatDateId(h.tanggal)} · {h.jenisSetoran}
                            </div>
                            {h.catatan && (
                              <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">{h.catatan}</div>
                            )}
                          </div>
                        </div>
                        <div className="shrink-0">
                          <StatusIndicator
                            label={
                              h.statusVerifikasi === 'terverifikasi' ? h.predikat : 'Menunggu Uji'
                            }
                            tone={h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Tampilan Tablet & Desktop: Tabel */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-3 px-4">Tanggal</th>
                          <th className="py-3 px-4">Juz & Surah</th>
                          <th className="py-3 px-4">Jenis</th>
                          <th className="py-3 px-4">Status & Predikat</th>
                          <th className="py-3 px-4">Catatan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        {hafalan.map((h) => (
                          <tr key={h.id}>
                            <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                              {formatDateId(h.tanggal)}
                            </td>
                            <td className="py-3.5 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200">
                              Juz {h.juz} · QS. {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                            </td>
                            <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300">{h.jenisSetoran}</td>
                            <td className="py-3.5 px-4">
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
                            <td className="py-3.5 px-4 text-[#597067] dark:text-slate-300">{h.catatan}</td>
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
              santriProfile={profil}
              nilaiList={nilai}
              absensiList={absensi}
              hafalanList={hafalan}
              tagihanList={tagihan.filter((t) => !profil || t.santriId === profil.id)}
              onSantriPhotoSynced={(url) =>
                setProfil((prev) => (prev ? { ...prev, fotoUrl: url } : prev))
              }
            />
          )}
        </div>
      )}

      {/* Modal Catat Setoran Hafalan */}
      <Modal
        open={hafalanModal}
        onClose={() => setHafalanModal(false)}
        title="Catat Setoran Hafalan Al-Qur'an"
        subtitle="Setoran akan diteruskan ke portal Ustadz Musyrif untuk verifikasi dan penilaian."
      >
        <form onSubmit={handleCatatHafalan} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">Juz</label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="1–30"
                value={juz}
                onChange={(e) => setJuz(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Jenis Setoran
              </label>
              <select
                value={jenisSetoran}
                onChange={(e) =>
                  setJenisSetoran(e.target.value as 'Ziyadah' | 'Murajaah')
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="Ziyadah" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Ziyadah (Hafalan Baru)</option>
                <option value="Murajaah" className="bg-white text-[#14241E] dark:bg-[#0B2E22] dark:text-white">Murajaah (Pengulangan)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Nama Surah
            </label>
            <input
              type="text"
              required
              value={surah}
              onChange={(e) => setSurah(e.target.value)}
              placeholder="Contoh: Yunus / At-Taubah"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Ayat Mulai
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="1"
                value={ayatMulai}
                onChange={(e) => setAyatMulai(e.target.value.replace(/[^0-9]/g, ''))}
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
                placeholder="15"
                value={ayatSelesai}
                onChange={(e) => setAyatSelesai(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Catatan Persiapan (Opsional)
            </label>
            <textarea
              rows={2}
              value={catatan}
              onChange={(e) => setCatatan(e.target.value)}
              placeholder="Contoh: Siap disimak pada halaqah bakda Subuh."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setHafalanModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#4C635A] dark:text-slate-300 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Mengirim...' : 'Simpan Setoran'}
            </button>
          </div>
        </form>
      </Modal>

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
                    setProfil(updated);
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
    </PortalShell>
  );
}