import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  KedisiplinanRecord,
  MonitoringLiburanResponse,
  NilaiRecord,
  PemantauanPulangSummary,
  PengumumanRecord,
  PerizinanRecord,
  SantriRecord,
  TagihanRecord,
  UserAccount,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { formatDateId, formatDateTimeId, formatRupiah } from '../lib/format';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { PerizinanSecurityModule } from '../components/security/PerizinanSecurityModule';
import {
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

export function WaliSantriPortal({
  user,
  onLogout,
  accessWarning,
  onDismissWarning,
}: {
  user: UserAccount;
  onLogout: () => Promise<void>;
  accessWarning?: string | null;
  onDismissWarning?: () => void;
}) {
  const [section, setSection] = useState('perkembangan');
  const [loading, setLoading] = useState(true);
  const [selectedChildId, setSelectedChildId] = useState<string>('');
  const [payNotice, setPayNotice] = useState<string | null>(null);

  const [now, setNow] = useState<Date>(() => new Date());
  const [simTime, setSimTime] = useState<string>('LIVE');

  const [anakList, setAnakList] = useState<SantriRecord[]>([]);
  const [absensi, setAbsensi] = useState<AbsensiRecord[]>([]);
  const [hafalan, setHafalan] = useState<HafalanRecord[]>([]);
  const [nilai, setNilai] = useState<NilaiRecord[]>([]);
  const [tagihan, setTagihan] = useState<TagihanRecord[]>([]);
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>([]);
  const [pengumuman, setPengumuman] = useState<PengumumanRecord[]>([]);
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>([]);
  const [jadwalPelajaran, setJadwalPelajaran] = useState<JadwalPelajaranItem[]>([]);
  const [jadwalHarian, setJadwalHarian] = useState<JadwalHarianItem[]>(DEFAULT_JADWAL_HARIAN);
  const [pemantauanPulang, setPemantauanPulang] = useState<PemantauanPulangSummary | null>(null);
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [snt, abs, hfl, nil, keu, izn, pgm, dsp, jpl, jhr, pem, lib] = await Promise.all([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ tagihan: TagihanRecord[] }>('/api/keuangan'),
        apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
        apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman'),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran').catch(() => ({
          data: [] as JadwalPelajaranItem[],
        })),
        apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian').catch(() => ({
          data: [] as JadwalHarianItem[],
        })),
        apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang').catch(() => null),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring').catch(() => null),
      ]);
      setAnakList(snt.data);
      setAbsensi(abs.data);
      setHafalan(hfl.data);
      setNilai(nil.data);
      setTagihan(keu.tagihan);
      setPerizinan(izn.data);
      setPengumuman(pgm.data);
      setKedisiplinan(dsp.data);
      setJadwalPelajaran(jpl.data);
      if (jhr.data && jhr.data.length > 0) {
        setJadwalHarian(jhr.data);
      }
      setPemantauanPulang(pem);
      setLiburanData(lib);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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
    { id: 'perkembangan', label: 'Perkembangan Ananda', icon: GraduationCap },
    {
      id: 'absensi',
      label: 'Absensi & Catatan Privat',
      icon: CalendarCheck2,
      badgeCount: childPelanggaran.length,
    },
    { id: 'hafalan_nilai', label: 'Hafalan & Nilai', icon: BookOpenCheck },
    {
      id: 'keuangan',
      label: 'Tagihan & Pembayaran',
      icon: Wallet,
      badgeCount: unpaidBills.length,
    },
    { id: 'perizinan', label: 'Pengajuan Izin Pulang', icon: DoorOpen },
    { id: 'pengumuman', label: 'Pengumuman Pesantren', icon: Bell },
  ];

  const handleConfirmPayment = async (tagihanId: string) => {
    setPayNotice(null);
    await apiRequest(`/api/keuangan/tagihan/${tagihanId}/pay`, {
      method: 'POST',
      body: {
        metodeBayar: 'Transfer Virtual Account BSI (Simulasi)',
        catatan: 'Konfirmasi pembayaran simulasi dari Portal Wali Santri.',
      },
    });
    await loadData();
    setPayNotice(
      'Konfirmasi pembayaran simulasi telah dikirim dan menunggu verifikasi Bendahara Pengurus.'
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
        <div className="space-y-6">
          {/* Pilihan Anak jika Wali memiliki lebih dari satu anak */}
          {allowedAnakList.length > 1 && section !== 'pengumuman' && section !== 'perizinan' && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#DCE5E0] rounded-lg px-4 py-3">
              <div className="text-xs font-medium text-[#526B61]">
                Menampilkan data ananda:
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {allowedAnakList.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => setSelectedChildId(child.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      activeChild?.id === child.id
                        ? 'bg-[#0C3B2E] text-white'
                        : 'bg-[#EFF5F2] text-[#0C3B2E] hover:bg-[#DFECE6]'
                    }`}
                  >
                    {child.nama} ({child.jenjang})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 1. PERKEMBANGAN ANANDA */}
          {section === 'perkembangan' && activeChild && (
            <div className="space-y-6">
              <PageHeader
                title={`Perkembangan ${activeChild.nama}`}
                subtitle={`NIS ${activeChild.nis} · ${activeChild.asrama} Kamar ${activeChild.kamar} · ${activeChild.namaKelas}`}
                action={
                  <button
                    type="button"
                    onClick={() => setSection('perizinan')}
                    className="px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Ajukan Izin Pulang
                  </button>
                }
              />

              {/* KARTU AKTIVITAS ANANDA SAAT INI (REAL-TIME BERBASIS JAM) */}
              {liveActivity && (
                <div className="bg-white border-2 border-[#0C3B2E]/20 rounded-xl p-5 shadow-xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E5F3EC] text-[#0C3B2E] text-xs font-bold">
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
                      <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#0C3B2E] bg-[#F4F8F6] px-2.5 py-1 rounded-md">
                        <Clock className="w-3.5 h-3.5 text-[#9A721A]" />
                        {liveActivity.hariIni}, {liveActivity.clockLabel}
                      </span>
                      <select
                        aria-label="Simulasi Jam Aktivitas"
                        value={simTime}
                        onChange={(e) => setSimTime(e.target.value)}
                        className="px-2 py-1 rounded-md border border-[#CBD7D1] bg-white text-[11px] font-medium text-[#4C635A]"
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
                    <h2 className="font-display text-base sm:text-lg font-bold text-[#0C3B2E]">
                      {liveActivity.title}
                    </h2>
                    <p className="text-xs sm:text-sm text-[#384E45] mt-1">
                      {liveActivity.detail}
                    </p>
                    <p className="text-xs font-mono font-semibold text-[#9A721A] mt-1">
                      {liveActivity.timeRange}
                    </p>
                  </div>

                  <div className="pt-2.5 border-t border-[#EDF3F0] flex flex-wrap items-center justify-between gap-2 text-xs text-[#526B61]">
                    <span>{liveActivity.nextInfo}</span>
                    <span className="font-medium text-[#0C3B2E]">
                      Kondisi: {activeChild.status === 'aktif' ? 'Santri Aktif Sehat' : activeChild.status}
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <MetricTile
                  label="Capaian Hafalan Al-Qur'an"
                  value={`${activeChild.capaianJuz} Juz`}
                  detail={`Target program ${activeChild.targetJuz} Juz`}
                  accent="emerald"
                />
                <MetricTile
                  label="Rata-Rata Nilai Semester"
                  value={rataNilaiAnak || '—'}
                  detail={`${childNilai.length} mata pelajaran dinilai`}
                />
                <MetricTile
                  label="Poin Kedisiplinan"
                  value={`${activeChild.poinKedisiplinan} / 100`}
                  detail={
                    childPelanggaran.length > 0
                      ? `${childPelanggaran.length} catatan pembinaan privat`
                      : 'Akhlak & ketertiban asrama baik'
                  }
                  accent={childPelanggaran.length > 0 ? 'gold' : 'emerald'}
                />
                <MetricTile
                  label="Tagihan Belum Lunas"
                  value={unpaidBills.length}
                  detail={
                    unpaidBills.length > 0
                      ? formatRupiah(unpaidBills.reduce((a, b) => a + b.nominal, 0))
                      : 'Seluruh syahriah lunas'
                  }
                  accent={unpaidBills.length > 0 ? 'gold' : 'emerald'}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-6">
                  {/* Catatan Pelanggaran & Pembinaan Privat (Hanya Wali Anak Terkait) */}
                  <DataPanel
                    title="Catatan Kedisiplinan & Pembinaan Privat Ananda"
                    subtitle="Bersifat rahasia: hanya dikirim dan tampil khusus pada akun Wali Santri ananda."
                    action={
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0C3B2E] bg-[#E5F3EC] px-2.5 py-1 rounded-full">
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
                      <div className="divide-y divide-[#EBF1EE] text-xs">
                        {childKedisiplinan.slice(0, 4).map((d) => (
                          <div
                            key={d.id}
                            className="px-5 py-3.5 flex items-start justify-between gap-4"
                          >
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                {d.jenis === 'pelanggaran' && (
                                  <ShieldAlert className="w-3.5 h-3.5 text-[#B91C1C] shrink-0" />
                                )}
                                <span className="font-semibold text-[#0C3B2E]">
                                  {d.jenis === 'pelanggaran' ? 'Catatan Pelanggaran' : 'Apresiasi'}:{' '}
                                  {d.kategori}
                                </span>
                              </div>
                              <div className="text-[#4C635A]">{d.keterangan}</div>
                              <div className="text-[11px] text-[#647D73]">
                                {formatDateId(d.tanggal)} · Dicatat oleh {d.petugas}
                              </div>
                            </div>
                            <span
                              className={`font-mono font-bold tabular-nums shrink-0 ${
                                d.poin >= 0 ? 'text-[#157347]' : 'text-[#B91C1C]'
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
                        className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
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
                      <div className="divide-y divide-[#EBF1EE] text-xs">
                        {childNilai.slice(0, 4).map((n) => (
                          <div
                            key={n.id}
                            className="px-5 py-3.5 flex items-center justify-between gap-3"
                          >
                            <div>
                              <div className="font-semibold text-[#0C3B2E]">{n.mataPelajaran}</div>
                              <div className="text-[11px] text-[#597067]">
                                {n.kategori} · {n.ustadzNama}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-mono font-bold text-sm text-[#0C3B2E]">
                                {n.nilaiAkhir}
                              </span>
                              <span className="ml-1.5 px-2 py-0.5 rounded-full bg-amber-50 text-[#9A721A] font-bold text-[11px]">
                                {n.predikat}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </DataPanel>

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
                </div>

                <div className="lg:col-span-5 space-y-6">
                  <DataPanel title="Profil & Kondisi Resmi Ananda">
                    <div className="grid grid-cols-2 gap-y-2.5 gap-x-3 text-xs">
                      <div>
                        <div className="text-[11px] text-[#647D73]">Nomor Induk Santri</div>
                        <div className="font-mono font-semibold text-[#0C3B2E]">{activeChild.nis}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Jenjang / Kelas</div>
                        <div className="font-semibold text-[#14241E]">{activeChild.jenjang}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Asrama &amp; Kamar</div>
                        <div className="font-medium text-[#14241E]">
                          {activeChild.asrama} · Km. {activeChild.kamar}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Halaqah / Diniyah</div>
                        <div className="font-medium text-[#14241E]">{activeChild.namaKelas}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Kota Asal / Masuk</div>
                        <div className="font-medium text-[#14241E]">
                          {activeChild.kotaAsal} ({activeChild.tahunMasuk})
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Status Tautan Wali</div>
                        <div className="font-medium text-[#0C3B2E]">
                          Terverifikasi ({user.hubunganWali ?? 'Wali'})
                        </div>
                      </div>
                    </div>
                  </DataPanel>

                  <DataPanel
                    title="Pengumuman Pesantren Terbaru"
                    action={
                      <button
                        type="button"
                        onClick={() => setSection('pengumuman')}
                        className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
                      >
                        Semua →
                      </button>
                    }
                    noPadding
                  >
                    <div className="divide-y divide-[#EBF1EE]">
                      {pengumuman.slice(0, 3).map((p) => (
                        <div key={p.id} className="p-5 space-y-1.5">
                          <div className="text-[11px] text-[#597067]">
                            {p.kategori} · {formatDateId(p.tanggalPublikasi)}
                          </div>
                          <div className="font-display text-sm font-bold text-[#0C3B2E]">
                            {p.judul}
                          </div>
                          <p className="text-xs text-[#4C635A] leading-relaxed line-clamp-3">
                            {p.isi}
                          </p>
                        </div>
                      ))}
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
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Tanggal</th>
                          <th className="py-3 px-4">Kelas & Sesi</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4">Keterangan & Pencatat</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] text-xs">
                        {childAbsensi.map((a) => (
                          <tr key={a.id}>
                            <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                              {formatDateId(a.tanggal)}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-[#0C3B2E]">{a.namaKelas}</div>
                              <div className="text-[#597067]">{a.sesi}</div>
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
                            <td className="py-3 px-4 text-[#4C635A]">
                              <div>{a.keterangan}</div>
                              <div className="text-[11px] text-[#647D73]">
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
                  <div className="divide-y divide-[#EBF1EE] text-xs">
                    {childKedisiplinan.map((d) => (
                      <div
                        key={d.id}
                        className="px-5 py-3.5 flex items-center justify-between gap-4"
                      >
                        <div>
                          <div className="font-semibold text-[#0C3B2E]">
                            {d.jenis === 'pelanggaran' ? '[Pelanggaran]' : '[Apresiasi]'} {d.kategori}
                          </div>
                          <div className="text-[#4C635A]">{d.keterangan}</div>
                          <div className="text-[11px] text-[#647D73]">
                            {formatDateId(d.tanggal)} · {d.petugas}
                          </div>
                        </div>
                        <div
                          className={`font-mono font-bold tabular-nums ${
                            d.poin >= 0 ? 'text-[#157347]' : 'text-[#B91C1C]'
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
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Tanggal</th>
                        <th className="py-3 px-4">Juz & Surah</th>
                        <th className="py-3 px-4">Jenis</th>
                        <th className="py-3 px-4">Penguji</th>
                        <th className="py-3 px-4">Predikat</th>
                        <th className="py-3 px-4">Catatan Ustadz</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {childHafalan.map((h) => (
                        <tr key={h.id}>
                          <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(h.tanggal)}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E]">
                            Juz {h.juz} · {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                          </td>
                          <td className="py-3 px-4 text-[#4C635A]">{h.jenisSetoran}</td>
                          <td className="py-3 px-4 text-[#4C635A]">{h.ustadzPenguji}</td>
                          <td className="py-3 px-4">
                            <StatusIndicator
                              label={h.predikat}
                              tone={
                                h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'
                              }
                            />
                          </td>
                          <td className="py-3 px-4 text-[#597067]">{h.catatan}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>

              <DataPanel title="Daftar Nilai Akademik & Diniyah" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Mata Pelajaran</th>
                        <th className="py-3 px-4">Kategori</th>
                        <th className="py-3 px-4 text-right">Tugas</th>
                        <th className="py-3 px-4 text-right">Ujian</th>
                        <th className="py-3 px-4 text-right">Akhir</th>
                        <th className="py-3 px-4">Predikat</th>
                        <th className="py-3 px-4">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {childNilai.map((n) => (
                        <tr key={n.id}>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E]">
                            {n.mataPelajaran}
                          </td>
                          <td className="py-3 px-4 text-[#597067]">{n.kategori}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {n.nilaiTugas}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {n.nilaiUjian}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[#0C3B2E]">
                            {n.nilaiAkhir}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#9A721A]">
                            {n.predikat}
                          </td>
                          <td className="py-3 px-4 text-[#4C635A]">{n.catatan}</td>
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
                <div className="p-3.5 rounded-lg bg-[#E5F3EC] border border-[#BBDCC9] text-xs font-medium text-[#0C3B2E]">
                  {payNotice}
                </div>
              )}

              <DataPanel title="Daftar Tagihan Ananda" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Kode & Santri</th>
                        <th className="py-3 px-4">Periode & Jenis</th>
                        <th className="py-3 px-4">Jatuh Tempo</th>
                        <th className="py-3 px-4 text-right">Nominal</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {childTagihan.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#0C3B2E]">{t.namaSantri}</div>
                            <div className="font-mono text-[11px] text-[#647D73]">
                              {t.kodeTagihan}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-medium text-[#14241E]">{t.periode}</div>
                            <div className="text-[#597067]">{t.jenisTagihan}</div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(t.jatuhTempo)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-[#14241E]">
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
                                className="px-3 py-1.5 rounded-md bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Konfirmasi Bayar (Simulasi)
                              </button>
                            ) : (
                              <span className="text-[11px] text-[#647D73]">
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
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Tanggal Bayar</th>
                          <th className="py-3 px-4">Santri &amp; Periode</th>
                          <th className="py-3 px-4">Metode &amp; Catatan</th>
                          <th className="py-3 px-4 text-right">Nominal Lunas</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] text-xs">
                        {childTagihan
                          .filter((t) => t.status === 'lunas')
                          .map((t) => (
                            <tr key={`paid-${t.id}`}>
                              <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                                {formatDateId(t.tanggalBayar)}
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#0C3B2E]">{t.namaSantri}</div>
                                <div className="text-[11px] text-[#597067]">
                                  {t.periode} · {t.kodeTagihan}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-[#4C635A]">
                                <div>{t.metodeBayar ?? 'Transfer Bank'}</div>
                                {t.catatan && (
                                  <div className="text-[11px] text-[#647D73]">{t.catatan}</div>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right font-mono font-bold text-[#157347] tabular-nums whitespace-nowrap">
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
                {pengumuman.map((p) => (
                  <DataPanel key={p.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#597067] mb-2">
                      <span>
                        {p.kategori} · {formatDateId(p.tanggalPublikasi)}
                      </span>
                      {p.prioritas === 'penting' && (
                        <StatusIndicator label="Prioritas Penting" tone="warning" />
                      )}
                    </div>
                    <h3 className="font-display text-base font-bold text-[#0C3B2E]">{p.judul}</h3>
                    <p className="mt-2 text-sm text-[#384E45] leading-relaxed">{p.isi}</p>
                    <div className="mt-3 pt-3 border-t border-[#EDF3F0] text-xs text-[#647D73]">
                      {p.penulis} · {p.jabatanPenulis}
                    </div>
                  </DataPanel>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </PortalShell>
  );
}