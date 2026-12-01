import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  History,
  Info,
  LayoutDashboard,
  Lock,
  Plus,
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
  UserAccount,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import {
  formatDateId,
  formatDateTimeId,
  getPerizinanStatusLabel,
} from '../lib/format';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import {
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

export function SantriPortal({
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
  const [section, setSection] = useState('beranda');
  const [loading, setLoading] = useState(true);
  const [jadwalTab, setJadwalTab] = useState<'harian' | 'pelajaran'>('harian');
  const [bagianFilter, setBagianFilter] = useState<'Semua' | 'Pagi' | 'Siang' | 'Sore' | 'Malam'>('Semua');
  const [riwayatTab, setRiwayatTab] = useState<
    'kegiatan_rumah' | 'absensi' | 'raport' | 'hafalan' | 'izin_qr'
  >('kegiatan_rumah');

  const [profil, setProfil] = useState<SantriRecord | null>(null);
  const [jadwal, setJadwal] = useState<JadwalHarianItem[]>([]);
  const [jadwalPelajaran, setJadwalPelajaran] = useState<JadwalPelajaranItem[]>([]);
  const [absensi, setAbsensi] = useState<AbsensiRecord[]>([]);
  const [nilai, setNilai] = useState<NilaiRecord[]>([]);
  const [hafalan, setHafalan] = useState<HafalanRecord[]>([]);
  const [pengumuman, setPengumuman] = useState<PengumumanRecord[]>([]);
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>([]);
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>([]);
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [liburanError, setLiburanError] = useState<string | null>(null);

  // Modal setoran hafalan mandiri
  const [hafalanModal, setHafalanModal] = useState(false);
  const [juz, setJuz] = useState(11);
  const [surah, setSurah] = useState('');
  const [ayatMulai, setAyatMulai] = useState(1);
  const [ayatSelesai, setAyatSelesai] = useState(15);
  const [jenisSetoran, setJenisSetoran] = useState<'Ziyadah' | 'Murajaah'>('Ziyadah');
  const [catatan, setCatatan] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadLiburan = useCallback(async (tgl?: string) => {
    const q = tgl ? `?tanggal=${encodeURIComponent(tgl)}` : '';
    const res = await apiRequest<MonitoringLiburanResponse>(`/api/liburan/monitoring${q}`);
    setLiburanData(res);
    setSelectedDate(res.tanggalTerpilih);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [snt, jdw, jpl, abs, nil, hfl, pgm, dsp, izn, lib] = await Promise.all([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian'),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman'),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
        apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring'),
      ]);
      setProfil(snt.data[0] ?? null);
      setJadwal(jdw.data);
      setJadwalPelajaran(jpl.data);
      setAbsensi(abs.data);
      setNilai(nil.data);
      setHafalan(hfl.data);
      setPengumuman(pgm.data);
      setKedisiplinan(dsp.data);
      setPerizinan(izn.data);
      setLiburanData(lib);
      setSelectedDate(lib.tanggalTerpilih);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const myLiburanReport = liburanData?.santriReports[0] ?? null;
  const config = liburanData?.config ?? null;
  const isPesertaLiburan = Boolean(
    profil && config?.pesertaSantriIds?.includes(profil.id)
  );
  const isModeLiburanAktif = Boolean(
    config && config.aktif && config.statusEfektif === 'aktif' && isPesertaLiburan
  );
  const canFillSelectedDate = Boolean(
    isModeLiburanAktif &&
      config &&
      liburanData &&
      selectedDate >= config.tanggalMulai &&
      selectedDate <= config.tanggalBerakhir &&
      selectedDate <= liburanData.hariIni
  );

  // Clean 5-menu structure dedicated strictly to Santri (zero admin/finance/other-santri menus)
  const navItems: NavItem[] = [
    { id: 'beranda', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'jadwal', label: 'Jadwal Kegiatan', icon: CalendarClock },
    {
      id: 'kegiatan_rumah',
      label: isModeLiburanAktif
        ? 'Kegiatan Selama Liburan'
        : 'Laporan Kegiatan Rumah',
      icon: ClipboardCheck,
      badgeCount:
        isModeLiburanAktif && myLiburanReport ? myLiburanReport.belumSelesai : undefined,
    },
    { id: 'riwayat', label: 'Riwayat Kegiatan', icon: History },
    { id: 'pengumuman', label: 'Pengumuman', icon: Bell },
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
    setLiburanError(null);
    setTogglingId(kegiatanId);
    try {
      const nextStatus = currentStatus === 'sudah' ? 'belum' : 'sudah';
      await apiRequest('/api/liburan/laporan', {
        method: 'POST',
        body: {
          kegiatanId,
          tanggal: selectedDate,
          status: nextStatus,
        },
      });
      await loadLiburan(selectedDate);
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
          juz: Number(juz),
          surah,
          ayatMulai: Number(ayatMulai),
          ayatSelesai: Number(ayatSelesai),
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
      navItems={navItems}
      activeSection={section}
      onSelectSection={(id) => {
        setLiburanError(null);
        setNotice(null);
        setSection(id);
      }}
      onLogout={onLogout}
      accessWarning={accessWarning}
      onDismissWarning={onDismissWarning}
    >
      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <div className="space-y-6">
          {/* 1. DASHBOARD SANTRI */}
          {section === 'beranda' && profil && (
            <div className="space-y-6">
              <PageHeader
                title={`Assalamu'alaikum, ${profil.nama}`}
                subtitle={`NIS ${profil.nis} · ${profil.asrama} Kamar ${profil.kamar} · ${profil.namaKelas}`}
                action={
                  isModeLiburanAktif ? (
                    <button
                      type="button"
                      onClick={() => setSection('kegiatan_rumah')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>Isi Kegiatan Selama Liburan</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setHafalanModal(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>Catat Setoran Hafalan</span>
                    </button>
                  )
                }
              />

              {/* Active Holiday Alert Strip */}
              {isModeLiburanAktif && config && myLiburanReport && (
                <div className="bg-[#F3FAF6] border border-[#CFE4D8] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusIndicator label="Mode Liburan Aktif" tone="success" />
                      <span className="text-xs font-mono text-[#526B61]">
                        {formatDateId(config.tanggalMulai)} – {formatDateId(config.tanggalBerakhir)}
                      </span>
                    </div>
                    <div className="font-display text-sm font-bold text-[#0C3B2E]">
                      {config.namaPeriode}
                    </div>
                    <div className="text-xs text-[#4C635A]">
                      Hari ini Anda telah menyelesaikan{' '}
                      <span className="font-semibold text-[#0C3B2E] font-mono tabular-nums">
                        {myLiburanReport.sudahSelesai} dari {myLiburanReport.totalKegiatan}
                      </span>{' '}
                      kegiatan harian ({myLiburanReport.persentase}%).
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('kegiatan_rumah')}
                    className="px-4 py-2 rounded-lg bg-[#C99A2E] hover:bg-[#B28620] text-[#06211A] text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                  >
                    Buka Checklist Harian →
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <MetricTile
                  label="Kegiatan Rumah Hari Ini"
                  value={
                    myLiburanReport
                      ? `${myLiburanReport.sudahSelesai}/${myLiburanReport.totalKegiatan}`
                      : '—'
                  }
                  detail={
                    myLiburanReport
                      ? `Capaian ${myLiburanReport.persentase}%`
                      : 'Belum ada periode liburan'
                  }
                  accent="emerald"
                />
                <MetricTile
                  label="Capaian Hafalan"
                  value={`${profil.capaianJuz} / ${profil.targetJuz} Juz`}
                  detail={`${hafalan.filter((h) => h.statusVerifikasi === 'menunggu').length} setoran menunggu uji`}
                  accent="emerald"
                />
                <MetricTile
                  label="Rata-Rata Raport"
                  value={rataNilai || '—'}
                  detail="Semester Ganjil 2026/2027"
                />
                <MetricTile
                  label="Poin Kedisiplinan"
                  value={profil.poinKedisiplinan}
                  detail="Skala kedisiplinan 0–100"
                  accent="gold"
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-6">
                  {myLiburanReport && (
                    <DataPanel
                      title="Progres Kegiatan Harian di Rumah"
                      subtitle={`Tanggal ${formatDateId(selectedDate)} · Target harian ${config?.targetHarianPersen ?? 80}%`}
                      action={
                        <button
                          type="button"
                          onClick={() => setSection('kegiatan_rumah')}
                          className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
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

                  <DataPanel
                    title="Jadwal Kegiatan Harian"
                    action={
                      <button
                        type="button"
                        onClick={() => setSection('jadwal')}
                        className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
                      >
                        Lihat Jadwal Lengkap →
                      </button>
                    }
                    noPadding
                  >
                    <div className="divide-y divide-[#EBF1EE] text-xs">
                      {jadwal.slice(0, 4).map((j) => (
                        <div
                          key={j.id}
                          className="px-5 py-3.5 flex items-start justify-between gap-4"
                        >
                          <div>
                            <div className="font-semibold text-[#0C3B2E]">{j.kegiatan}</div>
                            <div className="text-[#597067] mt-0.5">
                              {j.lokasi} · {j.penanggungJawab}
                            </div>
                          </div>
                          <div className="font-mono text-[11px] font-semibold text-[#9A721A] tabular-nums whitespace-nowrap">
                            {j.waktuMulai}–{j.waktuSelesai}
                          </div>
                        </div>
                      ))}
                    </div>
                  </DataPanel>
                </div>

                <div className="lg:col-span-5 space-y-6">
                  <DataPanel title="Profil Pribadi Santri">
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                      <div>
                        <dt className="text-[#647D73]">Nomor Induk Santri</dt>
                        <dd className="font-mono font-semibold text-[#0C3B2E] mt-0.5">{profil.nis}</dd>
                      </div>
                      <div>
                        <dt className="text-[#647D73]">Tahun Masuk</dt>
                        <dd className="font-mono font-semibold text-[#14241E] mt-0.5">{profil.tahunMasuk}</dd>
                      </div>
                      <div>
                        <dt className="text-[#647D73]">Asrama &amp; Kamar</dt>
                        <dd className="font-medium text-[#14241E] mt-0.5">
                          {profil.asrama} · Kmr {profil.kamar}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[#647D73]">Jenjang / Kelas</dt>
                        <dd className="font-medium text-[#14241E] mt-0.5">{profil.jenjang}</dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-[#647D73]">Wali Santri Terdaftar</dt>
                        <dd className="font-medium text-[#14241E] mt-0.5">
                          {profil.namaWali} · {profil.kotaAsal}
                        </dd>
                      </div>
                    </dl>
                  </DataPanel>

                  <DataPanel title="Kartu Identitas QR Santri">
                    <div className="flex flex-col items-center text-center gap-3 py-2">
                      <DeterministicQR value={profil.qrCodeToken} size={132} />
                      <div>
                        <div className="font-display text-sm font-bold text-[#0C3B2E]">
                          {profil.nama}
                        </div>
                        <div className="font-mono text-xs text-[#9A721A] mt-0.5">
                          {profil.qrCodeToken}
                        </div>
                        <p className="text-xs text-[#597067] mt-1.5 max-w-xs leading-relaxed">
                          Token referensi acak tanpa data pribadi sensitif. Tunjukkan kepada
                          petugas gerbang saat verifikasi keluar dan kembali ke pondok.
                        </p>
                      </div>
                    </div>
                  </DataPanel>

                  <DataPanel
                    title="Pengumuman Terbaru"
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
                    <div className="divide-y divide-[#EBF1EE] text-xs">
                      {pengumuman.slice(0, 2).map((p) => (
                        <div key={p.id} className="p-4 space-y-1">
                          <div className="text-[11px] text-[#597067]">
                            {p.kategori} · {formatDateId(p.tanggalPublikasi)}
                          </div>
                          <div className="font-semibold text-[#0C3B2E]">{p.judul}</div>
                        </div>
                      ))}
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
                <div className="inline-flex p-1 bg-[#EDF3F0] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setJadwalTab('harian')}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                      jadwalTab === 'harian'
                        ? 'bg-white text-[#0C3B2E] shadow-xs'
                        : 'text-[#526B61] hover:text-[#0C3B2E]'
                    }`}
                  >
                    Jadwal Kegiatan Harian
                  </button>
                  <button
                    type="button"
                    onClick={() => setJadwalTab('pelajaran')}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                      jadwalTab === 'pelajaran'
                        ? 'bg-white text-[#0C3B2E] shadow-xs'
                        : 'text-[#526B61] hover:text-[#0C3B2E]'
                    }`}
                  >
                    Jadwal Pelajaran ({jadwalPelajaran.length})
                  </button>
                </div>

                {jadwalTab === 'harian' && (
                  <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] rounded-lg gap-1">
                    {(['Semua', 'Pagi', 'Siang', 'Sore', 'Malam'] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setBagianFilter(b)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          bagianFilter === b
                            ? 'bg-white text-[#0C3B2E] shadow-xs'
                            : 'text-[#526B61] hover:text-[#0C3B2E]'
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
                  <div className="divide-y divide-[#EBF1EE]">
                    {filteredJadwal.map((j) => (
                      <div
                        key={j.id}
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6"
                      >
                        <div className="font-mono text-xs font-semibold text-[#0C3B2E] tabular-nums sm:w-32 shrink-0">
                          {j.waktuMulai} – {j.waktuSelesai} WIB
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-display text-sm font-bold text-[#14241E]">
                            {j.kegiatan}
                          </div>
                          <div className="text-xs text-[#597067] mt-0.5">
                            {j.bagian} · {j.lokasi} · {j.penanggungJawab}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </DataPanel>
              ) : (
                <DataPanel title="Jadwal Pelajaran Diniyah, Kitab Kuning & Tahfidz" noPadding>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Hari &amp; Waktu</th>
                          <th className="py-3 px-4">Mata Pelajaran / Kitab</th>
                          <th className="py-3 px-4">Bidang</th>
                          <th className="py-3 px-4">Pengampu</th>
                          <th className="py-3 px-4">Ruang</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE]">
                        {jadwalPelajaran.map((jp) => (
                          <tr key={jp.id} className="hover:bg-[#FAFDFB]">
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="font-semibold text-[#0C3B2E]">{jp.hari}</div>
                              <div className="font-mono text-[11px] text-[#597067]">
                                {jp.waktuMulai}–{jp.waktuSelesai} WIB
                              </div>
                            </td>
                            <td className="py-3.5 px-4 font-semibold text-[#14241E]">
                              {jp.mataPelajaran}
                            </td>
                            <td className="py-3.5 px-4 text-[#597067]">{jp.kategori}</td>
                            <td className="py-3.5 px-4 text-[#4C635A]">{jp.ustadzNama}</td>
                            <td className="py-3.5 px-4 text-[#597067]">{jp.ruang}</td>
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
                subtitle="Centang kegiatan ibadah dan belajar yang sudah dilaksanakan selama masa liburan/pulangan resmi ponpes. Tanggal dan waktu tercatat otomatis."
                action={
                  <div className="relative flex items-center">
                    <Calendar className="w-3.5 h-3.5 text-[#647D73] absolute left-3 pointer-events-none" />
                    <input
                      type="date"
                      aria-label="Pilih tanggal laporan kegiatan"
                      value={selectedDate}
                      min={config.tanggalMulai}
                      max={config.tanggalBerakhir}
                      onChange={(e) => void handleChangeTanggal(e.target.value)}
                      className="pl-8 pr-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] bg-white"
                    />
                  </div>
                }
              />

              {/* Mode Liburan Status Banner */}
              {!isModeLiburanAktif ? (
                <div className="p-4 rounded-lg bg-[#FDF9EE] border border-[#E7D8B0] flex items-start gap-3 text-xs text-[#5A4312] leading-relaxed">
                  <Lock className="w-4 h-4 text-[#9A6700] shrink-0 mt-0.5" />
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
                    sebelumnya tetap tersimpan di bawah ini.
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-lg bg-[#F3FAF6] border border-[#CFE4D8] space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs text-[#1F352D]">
                      <Info className="w-4 h-4 text-[#0C3B2E] shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold text-[#0C3B2E]">{config.namaPeriode}</span>{' '}
                        · Periode {formatDateId(config.tanggalMulai)} s.d.{' '}
                        {formatDateId(config.tanggalBerakhir)}. Target pelaksanaan minimal{' '}
                        <span className="font-mono font-semibold">{config.targetHarianPersen}%</span>.
                      </div>
                    </div>
                    <StatusIndicator
                      label={canFillSelectedDate ? 'Dapat Diisi' : 'Terkunci'}
                      tone={canFillSelectedDate ? 'success' : 'warning'}
                    />
                  </div>
                  <div className="text-[11px] text-[#785914] bg-[#FFFBEB] border border-[#F59E0B]/30 rounded px-3 py-1.5">
                    Keterangan: Pengisian daftar kegiatan ini bersifat{' '}
                    <span className="font-semibold">laporan mandiri santri</span> sebagai sarana
                    pembinaan ibadah selama liburan resmi, bukan bukti verifikasi lapangan.
                  </div>
                </div>
              )}

              {liburanError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]"
                >
                  {liburanError}
                </div>
              )}

              {myLiburanReport && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <MetricTile
                      label="Sudah Dilaksanakan"
                      value={myLiburanReport.sudahSelesai}
                      detail={`Tanggal ${formatDateId(selectedDate)}`}
                      accent="emerald"
                    />
                    <MetricTile
                      label="Belum Dilaksanakan"
                      value={myLiburanReport.belumSelesai}
                      detail={`Dari ${myLiburanReport.totalKegiatan} kegiatan harian`}
                      accent={myLiburanReport.belumSelesai > 0 ? 'gold' : 'emerald'}
                    />
                    <MetricTile
                      label="Persentase Harian"
                      value={`${myLiburanReport.persentase}%`}
                      detail={
                        myLiburanReport.waktuPengisianTerakhir
                          ? `Update ${formatDateTimeId(myLiburanReport.waktuPengisianTerakhir)}`
                          : 'Belum ada centang hari ini'
                      }
                      accent="emerald"
                    />
                  </div>

                  {/* Interactive Checklist */}
                  <DataPanel
                    title={`Daftar Kegiatan Harian — ${formatDateId(selectedDate)}`}
                    subtitle="Ketuk setiap kegiatan untuk menandai Sudah dilaksanakan atau Belum dilaksanakan."
                    noPadding
                  >
                    <div className="divide-y divide-[#EBF1EE]">
                      {myLiburanReport.detailHarian.map((item) => {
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
                                ? 'hover:bg-[#F5FBF8] cursor-pointer'
                                : 'opacity-80 cursor-not-allowed'
                            } ${isDone ? 'bg-[#FAFDFA]' : 'bg-white'}`}
                          >
                            <div className="flex items-start gap-3.5 min-w-0">
                              <span className="mt-0.5 shrink-0">
                                {isDone ? (
                                  <CheckCircle2 className="w-5 h-5 text-[#157347]" />
                                ) : (
                                  <Circle className="w-5 h-5 text-[#9BB0A7]" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <div
                                  className={`font-display text-sm font-bold ${
                                    isDone ? 'text-[#0C3B2E]' : 'text-[#14241E]'
                                  }`}
                                >
                                  {item.nama}
                                </div>
                                <div className="text-xs text-[#597067] mt-0.5">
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
                                <div className="text-[11px] font-mono text-[#647D73] tabular-nums">
                                  {formatDateTimeId(item.waktuPengisian)}
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </DataPanel>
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
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>Catat Setoran Hafalan</span>
                    </button>
                  ) : undefined
                }
              />

              {notice && (
                <div className="p-3.5 rounded-lg bg-[#E5F3EC] border border-[#BBDCC9] text-xs font-medium text-[#0C3B2E]">
                  {notice}
                </div>
              )}

              <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] rounded-lg gap-1">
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
                        ? 'bg-white text-[#0C3B2E] shadow-xs'
                        : 'text-[#526B61] hover:text-[#0C3B2E]'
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
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                            <th className="py-3 px-4">Tanggal</th>
                            <th className="py-3 px-4">Kelas &amp; Sesi</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4">Keterangan &amp; Pengampu</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF1EE]">
                          {absensi.map((a) => (
                            <tr key={a.id}>
                              <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                                {formatDateId(a.tanggal)}
                              </td>
                              <td className="py-3.5 px-4">
                                <div className="font-semibold text-[#0C3B2E]">{a.namaKelas}</div>
                                <div className="text-[#597067]">{a.sesi}</div>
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
                              <td className="py-3.5 px-4 text-[#4C635A]">
                                <div>{a.keterangan}</div>
                                <div className="text-[11px] text-[#647D73]">Oleh {a.dicatatOleh}</div>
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
                          <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                            <th className="py-3 px-4">Tanggal</th>
                            <th className="py-3 px-4 text-right">Sudah Dilaksanakan</th>
                            <th className="py-3 px-4 text-right">Belum Dilaksanakan</th>
                            <th className="py-3 px-4 text-right">Persentase</th>
                            <th className="py-3 px-4">Waktu Pengisian Terakhir</th>
                            <th className="py-3 px-4 text-right">Lihat</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF1EE]">
                          {myLiburanReport.riwayatPerTanggal.map((rw) => (
                            <tr key={rw.tanggal} className="hover:bg-[#FAFDFB]">
                              <td className="py-3.5 px-4 font-mono text-[11px] font-semibold text-[#0C3B2E]">
                                {formatDateId(rw.tanggal)}
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono font-bold text-[#157347] tabular-nums">
                                {rw.sudah}
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono text-[#9A6700] tabular-nums">
                                {rw.belum}
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono font-bold text-[#0C3B2E] tabular-nums">
                                {rw.persentase}%
                              </td>
                              <td className="py-3.5 px-4 font-mono text-[11px] text-[#597067]">
                                {formatDateTimeId(rw.waktuTerakhir)}
                              </td>
                              <td className="py-3.5 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await handleChangeTanggal(rw.tanggal);
                                    setSection('kegiatan_rumah');
                                  }}
                                  className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
                                >
                                  Buka Rincian →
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

              {riwayatTab === 'absensi' && (
                <DataPanel
                  title="Riwayat Kehadiran / Absensi Pribadi"
                  subtitle="Rekap kehadiran halaqah dan kelas diniyah yang dicatat oleh Asatidz."
                  noPadding
                >
                  {absensi.length === 0 ? (
                    <EmptyState
                      title="Belum ada catatan absensi"
                      description="Kehadiran harian Anda akan tampil setelah dicatat oleh pengajar."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                            <th className="py-3 px-4">Tanggal</th>
                            <th className="py-3 px-4">Kelas &amp; Sesi</th>
                            <th className="py-3 px-4">Status</th>
                            <th className="py-3 px-4">Keterangan &amp; Pengajar</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF1EE]">
                          {absensi.map((a) => (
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
                                      : a.status === 'alpa'
                                      ? 'danger'
                                      : 'warning'
                                  }
                                />
                              </td>
                              <td className="py-3 px-4 text-[#4C635A]">
                                <div>{a.keterangan}</div>
                                <div className="text-[11px] text-[#647D73]">Oleh {a.dicatatOleh}</div>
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
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Mata Pelajaran</th>
                          <th className="py-3 px-4">Bidang</th>
                          <th className="py-3 px-4 text-right">Tugas</th>
                          <th className="py-3 px-4 text-right">Ujian</th>
                          <th className="py-3 px-4 text-right">Akhir</th>
                          <th className="py-3 px-4">Predikat</th>
                          <th className="py-3 px-4">Catatan Ustadz</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE]">
                        {nilai.map((n) => (
                          <tr key={n.id}>
                            <td className="py-3.5 px-4 font-semibold text-[#0C3B2E]">
                              {n.mataPelajaran}
                            </td>
                            <td className="py-3.5 px-4 text-[#597067]">{n.kategori}</td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                              {n.nilaiTugas}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                              {n.nilaiUjian}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-[#0C3B2E]">
                              {n.nilaiAkhir}
                            </td>
                            <td className="py-3.5 px-4 font-bold text-[#9A721A]">{n.predikat}</td>
                            <td className="py-3.5 px-4 text-[#4C635A]">{n.catatan}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              )}

              {riwayatTab === 'hafalan' && (
                <DataPanel title="Riwayat Setoran Hafalan Al-Qur'an Saya" noPadding>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Tanggal</th>
                          <th className="py-3 px-4">Juz & Surah</th>
                          <th className="py-3 px-4">Jenis</th>
                          <th className="py-3 px-4">Status & Predikat</th>
                          <th className="py-3 px-4">Catatan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE]">
                        {hafalan.map((h) => (
                          <tr key={h.id}>
                            <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                              {formatDateId(h.tanggal)}
                            </td>
                            <td className="py-3.5 px-4 font-semibold text-[#0C3B2E]">
                              Juz {h.juz} · QS. {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                            </td>
                            <td className="py-3.5 px-4 text-[#4C635A]">{h.jenisSetoran}</td>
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
                            <td className="py-3.5 px-4 text-[#597067]">{h.catatan}</td>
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
                      <div className="divide-y divide-[#EBF1EE] text-xs">
                        {perizinan.map((iz) => {
                          const st = getPerizinanStatusLabel(iz.status);
                          return (
                            <div key={iz.id} className="p-5 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[#0C3B2E]">
                                  {iz.jenisIzin} · {iz.kodeIzin}
                                </span>
                                <StatusIndicator label={st.label} tone={st.tone} />
                              </div>
                              <div className="text-[#4C635A]">{iz.alasan}</div>
                              <div className="text-[11px] font-mono text-[#647D73]">
                                Keluar: {formatDateTimeId(iz.waktuKeluarAktual ?? iz.waktuKeluarRencana)} ·
                                Batas: {formatDateTimeId(iz.batasKembali)}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </DataPanel>

                    <DataPanel title="Catatan Kedisiplinan & Apresiasi" noPadding>
                      <div className="divide-y divide-[#EBF1EE] text-xs">
                        {kedisiplinan.map((d) => (
                          <div
                            key={d.id}
                            className="px-5 py-3.5 flex items-center justify-between gap-4"
                          >
                            <div>
                              <div className="font-semibold text-[#0C3B2E]">{d.kategori}</div>
                              <div className="text-[#4C635A]">{d.keterangan}</div>
                              <div className="text-[11px] text-[#647D73]">
                                {formatDateId(d.tanggal)} · {d.petugas}
                              </div>
                            </div>
                            <span
                              className={`font-mono font-bold ${
                                d.poin >= 0 ? 'text-[#157347]' : 'text-[#B91C1C]'
                              }`}
                            >
                              {d.poin > 0 ? `+${d.poin}` : d.poin}
                            </span>
                          </div>
                        ))}
                      </div>
                    </DataPanel>
                  </div>

                  <div className="lg:col-span-5">
                    <DataPanel title="Kartu Digital QR Santri">
                      <div className="flex flex-col items-center text-center gap-3 py-3">
                        <DeterministicQR value={profil.qrCodeToken} size={150} />
                        <div className="font-display text-base font-bold text-[#0C3B2E]">
                          {profil.nama}
                        </div>
                        <div className="font-mono text-xs text-[#9A721A]">
                          {profil.qrCodeToken}
                        </div>
                        <div className="text-xs text-[#597067]">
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
                {pengumuman.map((p) => (
                  <DataPanel key={p.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#597067] mb-1.5">
                      <span>
                        {p.kategori} · {formatDateId(p.tanggalPublikasi)}
                      </span>
                      {p.prioritas === 'penting' && (
                        <StatusIndicator label="Penting" tone="warning" />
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
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Juz</label>
              <input
                type="number"
                min={1}
                max={30}
                required
                value={juz}
                onChange={(e) => setJuz(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Jenis Setoran
              </label>
              <select
                value={jenisSetoran}
                onChange={(e) =>
                  setJenisSetoran(e.target.value as 'Ziyadah' | 'Murajaah')
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="Ziyadah">Ziyadah (Hafalan Baru)</option>
                <option value="Murajaah">Murajaah (Pengulangan)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Nama Surah
            </label>
            <input
              type="text"
              required
              value={surah}
              onChange={(e) => setSurah(e.target.value)}
              placeholder="Contoh: Yunus / At-Taubah"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Ayat Mulai
              </label>
              <input
                type="number"
                min={1}
                required
                value={ayatMulai}
                onChange={(e) => setAyatMulai(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Ayat Selesai
              </label>
              <input
                type="number"
                min={1}
                required
                value={ayatSelesai}
                onChange={(e) => setAyatSelesai(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Catatan Persiapan (Opsional)
            </label>
            <textarea
              rows={2}
              value={catatan}
              onChange={(e) => setCatatan(e.target.value)}
              placeholder="Contoh: Siap disimak pada halaqah bakda Subuh."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setHafalanModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold text-[#4C635A] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Mengirim...' : 'Simpan Setoran'}
            </button>
          </div>
        </form>
      </Modal>
    </PortalShell>
  );
}
