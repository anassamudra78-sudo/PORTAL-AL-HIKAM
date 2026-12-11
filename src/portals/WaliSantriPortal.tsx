import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpenCheck,
  CalendarCheck2,
  Clock,
  DoorOpen,
  GraduationCap,
  Lock,
  ShieldAlert,
  Wallet,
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
import { apiRequest } from '../lib/api';
import { formatDateId, formatDateTimeId, formatRupiah } from '../lib/format';
import { usePortalSwrCache } from '../lib/portalSwrCache';
import {
  formatAnnouncementTargetLabel,
  useNotificationInbox,
} from '../lib/notificationsRead';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { AkunModule } from '../components/account/AkunModule';
import { PerizinanSecurityModule } from '../components/security/PerizinanSecurityModule';
import { JadwalHariIniTickerCard } from '../components/shared/JadwalHariIniTickerCard';
import { NotificationBellModal } from '../components/shared/NotificationBellModal';
import { TickerManagerModal } from '../components/shared/TickerManagerModal';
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

const DEFAULT_JADWAL_HARIAN: JadwalHarianItem[] = [
  {
    id: 'jh-1',
    waktuMulai: '04:00',
    waktuSelesai: '05:30',
    kegiatan: 'Shalat Subuh Berjamaah & Halaqah Tahfidz Pagi',
    bagian: 'Pagi',
    lokasi: 'Masjid Al-Hikam',
    penanggungJawab: 'Musyrif Tahfidz',
  },
  {
    id: 'jh-2',
    waktuMulai: '05:30',
    waktuSelesai: '06:55',
    kegiatan: 'Jam Makan Pagi & Persiapan Sekolah',
    bagian: 'Pagi',
    lokasi: 'Ruang Makan & Asrama',
    penanggungJawab: 'Pengurus Asrama',
  },
  {
    id: 'jh-3',
    waktuMulai: '07:00',
    waktuSelesai: '12:00',
    kegiatan: 'Sedang Bersekolah Formal',
    bagian: 'Pagi',
    lokasi: 'Gedung Sekolah / Madrasah',
    penanggungJawab: 'Dewan Guru',
  },
  {
    id: 'jh-4',
    waktuMulai: '12:00',
    waktuSelesai: '13:30',
    kegiatan: 'Shalat Dzuhur, Jam Makan Siang & Istirahat',
    bagian: 'Siang',
    lokasi: 'Masjid & Ruang Makan',
    penanggungJawab: 'Pengurus Harian',
  },
  {
    id: 'jh-5',
    waktuMulai: '13:30',
    waktuSelesai: '15:00',
    kegiatan: 'KBM Madrasah Diniyah & Kajian Kitab',
    bagian: 'Siang',
    lokasi: 'Ruang Kelas Diniyah',
    penanggungJawab: 'Asatidz Diniyah',
  },
  {
    id: 'jh-6',
    waktuMulai: '15:00',
    waktuSelesai: '16:00',
    kegiatan: 'Shalat Ashar Berjamaah & Istirahat Sore',
    bagian: 'Sore',
    lokasi: 'Masjid & Komplek Pondok',
    penanggungJawab: 'Pengurus Keamanan',
  },
  {
    id: 'jh-7',
    waktuMulai: '16:00',
    waktuSelesai: '17:15',
    kegiatan: 'Muhadatsah Bahasa & Murajaah Sore',
    bagian: 'Sore',
    lokasi: 'Aula & Halaqah',
    penanggungJawab: 'Asatidz Pembina',
  },
  {
    id: 'jh-8',
    waktuMulai: '17:15',
    waktuSelesai: '18:30',
    kegiatan: 'Jam Makan Sore & Persiapan Shalat Maghrib',
    bagian: 'Sore',
    lokasi: 'Ruang Makan & Masjid',
    penanggungJawab: 'Pengurus Dapur & Ibadah',
  },
  {
    id: 'jh-9',
    waktuMulai: '18:30',
    waktuSelesai: '20:00',
    kegiatan: 'Shalat Maghrib, Tadarus Al-Qur’an & Ngaji Kitab',
    bagian: 'Malam',
    lokasi: 'Masjid Al-Hikam',
    penanggungJawab: 'Dewan Asatidz',
  },
  {
    id: 'jh-10',
    waktuMulai: '20:00',
    waktuSelesai: '21:30',
    kegiatan: 'Shalat Isya & Belajar Mandiri / Takrar Malam',
    bagian: 'Malam',
    lokasi: 'Ruang Belajar',
    penanggungJawab: 'Musyrif Kamar',
  },
  {
    id: 'jh-11',
    waktuMulai: '21:30',
    waktuSelesai: '23:59',
    kegiatan: 'Jam Istirahat Malam di Kamar Asrama',
    bagian: 'Malam',
    lokasi: 'Asrama Santri',
    penanggungJawab: 'Pengurus Keamanan',
  },
];

const HARI_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;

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
  const cacheKey = `wali_santri:${user.id}:${(user.anakIds ?? []).join(',')}:${user.santriId ?? ''}`;
  const initialCache = swrCache.getSnapshot<WaliSantriCacheSnapshot>(cacheKey);
  const hasLoadedRef = useRef(Boolean(initialCache));

  const [section, setSection] = useState('perkembangan');
  const [loading, setLoading] = useState(!initialCache);
  const [selectedChildId, setSelectedChildId] = useState<string>('');
  const [payNotice, setPayNotice] = useState<string | null>(null);
  const [childImgFailed, setChildImgFailed] = useState(false);
  const [userImgFailed, setUserImgFailed] = useState(false);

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
  const [jadwalHarian, setJadwalHarian] = useState<JadwalHarianItem[]>(
    () => initialCache?.data.jadwalHarian ?? DEFAULT_JADWAL_HARIAN
  );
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

  const loadData = useCallback(async () => {
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const [snt, abs, hfl, nil, keu, izn, pgm, dsp, kls, jnj, jpl, jhr, pem, lib, tck] = await Promise.all([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ tagihan: TagihanRecord[] }>('/api/keuangan'),
        apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
        apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman'),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
        apiRequest<{ data: KelasRecord[] }>('/api/kelas').catch(() => ({
          data: [] as KelasRecord[],
        })),
        apiRequest<{ data: JenjangRecord[] }>('/api/jenjang').catch(() => ({
          data: [] as JenjangRecord[],
        })),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran').catch(() => ({
          data: [] as JadwalPelajaranItem[],
        })),
        apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian').catch(() => ({
          data: [] as JadwalHarianItem[],
        })),
        apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang').catch(() => null),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring').catch(() => null),
        apiRequest<{ data: TickerConfig }>('/api/ticker-config').catch(() => ({
          data: null as TickerConfig | null,
        })),
      ]);
      const nextKelas = kls.data ?? [];
      const nextJenjang = jnj.data ?? [];
      const nextJadwalHarian =
        jhr.data && jhr.data.length > 0 ? jhr.data : DEFAULT_JADWAL_HARIAN;
      const nextTickerConfig = tck.data ?? null;

      setAnakList(snt.data);
      setAbsensi(abs.data);
      setHafalan(hfl.data);
      setNilai(nil.data);
      setTagihan(keu.tagihan);
      setPerizinan(izn.data);
      setPengumuman(pgm.data);
      setKedisiplinan(dsp.data);
      setKelasList(nextKelas);
      setJenjangList(nextJenjang);
      setJadwalPelajaran(jpl.data);
      if (jhr.data && jhr.data.length > 0) {
        setJadwalHarian(jhr.data);
      }
      setPemantauanPulang(pem);
      setLiburanData(lib);
      setTickerConfig(nextTickerConfig);
      hasLoadedRef.current = true;

      swrCache.setSnapshot<WaliSantriCacheSnapshot>(cacheKey, {
        anakList: snt.data,
        absensi: abs.data,
        hafalan: hfl.data,
        nilai: nil.data,
        tagihan: keu.tagihan,
        perizinan: izn.data,
        pengumuman: pgm.data,
        kedisiplinan: dsp.data,
        kelasList: nextKelas,
        jenjangList: nextJenjang,
        jadwalPelajaran: jpl.data,
        jadwalHarian: nextJadwalHarian,
        pemantauanPulang: pem,
        liburanData: lib,
        tickerConfig: nextTickerConfig,
      });
    } finally {
      setLoading(false);
    }
  }, [cacheKey, swrCache]);

  useEffect(() => {
    void loadData();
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
    if (user.role === 'wali_santri' && user.anakIds && user.anakIds.length > 0) {
      const allowedSet = new Set(user.anakIds);
      const matched = anakList.filter((a) => allowedSet.has(a.id));
      if (matched.length > 0) return matched;
    }
    return anakList;
  }, [anakList, user]);

  useEffect(() => {
    setChildImgFailed(false);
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
    () => perizinan.filter((p) => allowedChildIds.has(p.santriId)),
    [perizinan, allowedChildIds]
  );

  const childTagihan = useMemo(
    () => tagihan.filter((t) => allowedChildIds.has(t.santriId)),
    [tagihan, allowedChildIds]
  );

  const unpaidBills = childTagihan.filter((t) => t.status === 'belum_bayar');

  // Hitung aktivitas aktual anak saat ini berdasarkan jam & status keberadaan
  const liveActivity = useMemo(() => {
    const hariIni = HARI_ID[now.getDay()];
    const currentMinutes =
      simTime === 'LIVE'
        ? now.getHours() * 60 + now.getMinutes()
        : (toMinutes(simTime) ?? now.getHours() * 60 + now.getMinutes());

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
      return currentMinutes >= range[0] && currentMinutes < range[1];
    });

    // Cari jadwal rutin pesantren yang cocok dengan jam saat ini
    const rutinSorted = [...jadwalHarian]
      .map((item) => ({
        item,
        start: toMinutes(item.waktuMulai) ?? 0,
        end: toMinutes(item.waktuSelesai) ?? 0,
      }))
      .sort((a, b) => a.start - b.start);

    const sedangRutin =
      rutinSorted.find((r) => currentMinutes >= r.start && currentMinutes < r.end) ??
      rutinSorted[0];

    const berikutnyaRutin = rutinSorted.find((r) => r.start > currentMinutes);

    // Cek apakah mendekati jam makan (dalam 30 menit sebelum jadwal makan)
    const jadwalMakanBerikutnya = rutinSorted.find(
      (r) =>
        r.start > currentMinutes &&
        r.start - currentMinutes <= 30 &&
        r.item.kegiatan.toLowerCase().includes('makan')
    );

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

    return {
      mode: 'rutin' as const,
      badge: isSedangMakanAtauIstirahat
        ? 'Jam Makan / Istirahat Pondok'
        : `Kegiatan ${sedangRutin?.item.bagian ?? 'Harian'}`,
      tone: isSedangMakanAtauIstirahat ? ('gold' as const) : ('success' as const),
      title: sedangRutin
        ? `${sedangRutin.item.kegiatan}`
        : 'Berada di Pondok Pesantren Al-Hikam Kemayoran',
      detail: sedangRutin
        ? `Lokasi: ${sedangRutin.item.lokasi} · Penanggung jawab: ${sedangRutin.item.penanggungJawab}`
        : 'Mengikuti agenda rutin pesantren.',
      timeRange: sedangRutin
        ? `Dari pukul ${sedangRutin.item.waktuMulai} s.d. ${sedangRutin.item.waktuSelesai} WIB (${hariIni})`
        : hariIni,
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
    await apiRequest(`/api/keuangan/tagihan/${tagihanId}/pay`, {
      method: 'POST',
      body: {
        metodeBayar: 'Transfer Virtual Account BSI',
        catatan: 'Konfirmasi pembayaran dari Portal Wali Santri.',
      },
    });
    await loadData();
    setPayNotice(
      'Konfirmasi pembayaran telah dikirim dan menunggu verifikasi Bendahara Pengurus.'
    );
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

          {/* Pilihan Anak jika Wali memiliki lebih dari satu anak */}
          {allowedAnakList.length > 1 && section !== 'pengumuman' && section !== 'perizinan' && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#0D201A] border border-[#DCE5E0] dark:border-[#1E3B31] rounded-2xl px-4 py-3 shadow-xs">
              <div className="text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200">
                Menampilkan data ananda ({allowedAnakList.length} santri tertaut):
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {allowedAnakList.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => setSelectedChildId(child.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                      activeChild?.id === child.id
                        ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                        : 'bg-[#EFF5F2] dark:bg-[#10261F] text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#DFECE6] dark:hover:bg-[#1B3D32]'
                    }`}
                  >
                    {child.nama} ({child.jenjang})
                  </button>
                ))}
              </div>
            </div>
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
                <div className="-mt-5 relative z-10 mx-2 sm:mx-4 rounded-2xl bg-white dark:bg-[#0D201A] shadow-md border border-emerald-900/5 dark:border-[#1E3B31] p-3 sm:px-5 sm:py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="grid grid-cols-2 sm:flex sm:items-center gap-4 sm:gap-8">
                    <div>
                      <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300">
                        Capaian Hafalan Ananda
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums mt-0.5">
                        {activeChild.capaianJuz} / {activeChild.targetJuz} Juz
                      </div>
                    </div>
                    <div className="sm:border-l sm:border-slate-200 sm:pl-6">
                      <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300">
                        Akademik &amp; Tagihan
                      </div>
                      <div className="font-display text-base sm:text-lg font-bold text-[#9A721A] dark:text-[#E8C55A] tabular-nums mt-0.5">
                        {rataNilaiAnak ? `Nilai ${rataNilaiAnak}` : 'Nilai —'} · {unpaidBills.length} Tagihan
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
                  user.authenticatedRole === 'superadmin'
                    ? () => setTickerManagerOpen(true)
                    : undefined
                }
              />

              {/* Grid Ikon Aplikasi Pastel (Semua Perangkat: HP, Tablet, Desktop) */}
              <div
                className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 sm:gap-3"
                aria-label="Pintasan Cepat Wali Santri"
              >
                {[
                  {
                    label: 'Absensi',
                    icon: CalendarCheck2,
                    tint: 'bg-teal-100/80 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300',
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
                    tint: 'bg-orange-100/80 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300',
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
                    tint: 'bg-emerald-100/80 dark:bg-emerald-950/70 text-[#0B3D2E] dark:text-emerald-200',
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
                  label="Capaian Hafalan"
                  value={`${activeChild.capaianJuz}/${activeChild.targetJuz} Juz`}
                  detail={`Target ${activeChild.targetJuz} Juz`}
                  accent="emerald"
                  icon={BookOpenCheck}
                  onClick={() => setSection('hafalan_nilai')}
                />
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
                      : 'Seluruh syahriah lunas'
                  }
                  accent={unpaidBills.length > 0 ? 'danger' : 'purple'}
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
                <div className="bg-white dark:bg-[#0D201A] border-2 border-[#0C3B2E]/20 dark:border-[#D4AF37]/40 rounded-2xl p-5 shadow-xs space-y-3">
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
                      <HorizontalBarStat
                        label={`Progres Hafalan (${activeChild.capaianJuz} dari ${activeChild.targetJuz} Juz)`}
                        valueLabel={`${Math.round((activeChild.capaianJuz / activeChild.targetJuz) * 100)}%`}
                        percentage={(activeChild.capaianJuz / activeChild.targetJuz) * 100}
                        tone="emerald"
                      />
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
                  <>
                    {/* Tampilan Mobile: Card List Absensi */}
                    <div className="md:hidden divide-y divide-slate-100 dark:divide-[#19332A]">
                      {childAbsensi.map((a) => (
                        <div key={`m-${a.id}`} className="p-4 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-2xl bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                              <CalendarCheck2 className="w-5 h-5" />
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
                                  : a.status === 'izin' || a.status === 'sakit'
                                  ? 'warning'
                                  : 'danger'
                              }
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Tampilan Tablet & Desktop: Tabel */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                            <th className="py-3 px-4">Tanggal</th>
                            <th className="py-3 px-4">Kelas & Sesi</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4">Keterangan & Pencatat</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                          {childAbsensi.map((a) => (
                            <tr key={a.id}>
                              <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                                {formatDateId(a.tanggal)}
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{a.namaKelas}</div>
                                <div className="text-[#597067] dark:text-slate-300">{a.sesi}</div>
                              </td>
                              <td className="py-3 px-4">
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
                              <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300">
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
                  </>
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
                {/* Tampilan Mobile: Card List Hafalan */}
                <div className="md:hidden divide-y divide-slate-100 dark:divide-[#19332A]">
                  {childHafalan.map((h) => (
                    <div key={`m-${h.id}`} className="p-4 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-[#0B3D2E] dark:text-emerald-200 flex items-center justify-center shrink-0">
                          <BookOpenCheck className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                            Juz {h.juz} · {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                          </div>
                          <div className="text-xs text-[#597067] dark:text-slate-300 mt-0.5">
                            {formatDateId(h.tanggal)} · {h.jenisSetoran} · {h.ustadzPenguji}
                          </div>
                          {h.catatan && (
                            <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">{h.catatan}</div>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0">
                        <StatusIndicator
                          label={h.predikat}
                          tone={h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Tampilan Tablet & Desktop: Tabel */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4">Tanggal</th>
                        <th className="py-3 px-4">Juz & Surah</th>
                        <th className="py-3 px-4">Jenis</th>
                        <th className="py-3 px-4">Penguji</th>
                        <th className="py-3 px-4">Predikat</th>
                        <th className="py-3 px-4">Catatan Ustadz</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                      {childHafalan.map((h) => (
                        <tr key={h.id}>
                          <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(h.tanggal)}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200">
                            Juz {h.juz} · {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                          </td>
                          <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300">{h.jenisSetoran}</td>
                          <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300">{h.ustadzPenguji}</td>
                          <td className="py-3 px-4">
                            <StatusIndicator
                              label={h.predikat}
                              tone={
                                h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'
                              }
                            />
                          </td>
                          <td className="py-3 px-4 text-[#597067] dark:text-slate-300">{h.catatan}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>

              <DataPanel title="Daftar Nilai Akademik & Diniyah" noPadding>
                {/* Tampilan Mobile: Card List Nilai */}
                <div className="md:hidden divide-y divide-slate-100 dark:divide-[#19332A]">
                  {childNilai.map((n) => (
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
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4">Mata Pelajaran</th>
                        <th className="py-3 px-4">Kategori</th>
                        <th className="py-3 px-4 text-right">Tugas</th>
                        <th className="py-3 px-4 text-right">Ujian</th>
                        <th className="py-3 px-4 text-right">Akhir</th>
                        <th className="py-3 px-4">Predikat</th>
                        <th className="py-3 px-4">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                      {childNilai.map((n) => (
                        <tr key={n.id}>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E] dark:text-emerald-200">
                            {n.mataPelajaran}
                          </td>
                          <td className="py-3 px-4 text-[#597067] dark:text-slate-300">{n.kategori}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {n.nilaiTugas}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {n.nilaiUjian}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[#0C3B2E] dark:text-emerald-200">
                            {n.nilaiAkhir}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#9A721A] dark:text-[#E8C55A]">
                            {n.predikat}
                          </td>
                          <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300">{n.catatan}</td>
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

              <DataPanel title="Daftar Tagihan Ananda" noPadding>
                {/* Tampilan Mobile: Card List Tagihan */}
                <div className="md:hidden divide-y divide-slate-100 dark:divide-[#19332A]">
                  {childTagihan.map((t) => (
                    <div key={`m-${t.id}`} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-[#9A721A] dark:text-[#E8C55A] flex items-center justify-center shrink-0">
                            <Wallet className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200 truncate">
                              {t.periode} · {t.jenisTagihan}
                            </div>
                            <div className="text-xs text-[#597067] dark:text-slate-300 mt-0.5 truncate">
                              {t.namaSantri} · {t.kodeTagihan}
                            </div>
                            <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                              Jatuh tempo {formatDateId(t.jatuhTempo)}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-display text-sm font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums">
                            {formatRupiah(t.nominal)}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <StatusIndicator
                          label={
                            t.status === 'lunas'
                              ? 'Lunas Terverifikasi'
                              : t.status === 'menunggu_verifikasi'
                              ? 'Menunggu Verifikasi'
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
                        {t.status === 'belum_bayar' ? (
                          <button
                            type="button"
                            onClick={() => handleConfirmPayment(t.id)}
                            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Konfirmasi Bayar
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#647D73] dark:text-slate-400">
                            {t.tanggalBayar ? formatDateId(t.tanggalBayar) : '—'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Tampilan Tablet & Desktop: Tabel */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4">Kode & Santri</th>
                        <th className="py-3 px-4">Periode & Jenis</th>
                        <th className="py-3 px-4">Jatuh Tempo</th>
                        <th className="py-3 px-4 text-right">Nominal</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                      {childTagihan.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{t.namaSantri}</div>
                            <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                              {t.kodeTagihan}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-medium text-[#14241E] dark:text-slate-100">{t.periode}</div>
                            <div className="text-[#597067] dark:text-slate-300">{t.jenisTagihan}</div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(t.jatuhTempo)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-[#14241E] dark:text-slate-100">
                            {formatRupiah(t.nominal)}
                          </td>
                          <td className="py-3.5 px-4">
                            <StatusIndicator
                              label={
                                t.status === 'lunas'
                                  ? 'Lunas Terverifikasi'
                                  : t.status === 'menunggu_verifikasi'
                                  ? 'Menunggu Verifikasi'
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
                          <td className="py-3.5 px-4 text-right">
                            {t.status === 'belum_bayar' ? (
                              <button
                                type="button"
                                onClick={() => handleConfirmPayment(t.id)}
                                className="px-3 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Konfirmasi Bayar
                              </button>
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
                  <>
                    {/* Tampilan Mobile: Card List Pembayaran Lunas */}
                    <div className="md:hidden divide-y divide-slate-100 dark:divide-[#19332A]">
                      {childTagihan
                        .filter((t) => t.status === 'lunas')
                        .map((t) => (
                          <div key={`m-paid-${t.id}`} className="p-4 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200 truncate">
                                {t.periode} · {t.namaSantri}
                              </div>
                              <div className="text-xs text-[#597067] dark:text-slate-300 mt-0.5">
                                {formatDateId(t.tanggalBayar)} · {t.metodeBayar ?? 'Transfer Bank'}
                              </div>
                            </div>
                            <div className="font-mono text-sm font-bold text-[#157347] dark:text-emerald-300 tabular-nums shrink-0">
                              {formatRupiah(t.nominal)}
                            </div>
                          </div>
                        ))}
                    </div>

                    {/* Tampilan Tablet & Desktop: Tabel */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                            <th className="py-3 px-4">Tanggal Bayar</th>
                            <th className="py-3 px-4">Santri &amp; Periode</th>
                            <th className="py-3 px-4">Metode &amp; Catatan</th>
                            <th className="py-3 px-4 text-right">Nominal Lunas</th>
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
                                <td className="py-3 px-4">
                                  <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{t.namaSantri}</div>
                                  <div className="text-[11px] text-[#597067] dark:text-slate-300">
                                    {t.periode} · {t.kodeTagihan}
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300">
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
                  </>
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
                user={user}
                perizinanList={childPerizinan}
                santriList={allowedAnakList}
                canVerify={false}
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
      {user.authenticatedRole === 'superadmin' && (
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