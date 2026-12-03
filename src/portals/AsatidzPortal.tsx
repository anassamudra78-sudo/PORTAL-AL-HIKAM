import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  BookOpenCheck,
  CalendarCheck,
  CalendarRange,
  ClipboardEdit,
  FileText,
  Home,
  Plus,
} from 'lucide-react';
import type {
  AbsensiRecord,
  HafalanRecord,
  JadwalPelajaranItem,
  KelasRecord,
  LaporanPembelajaranRecord,
  MonitoringLiburanResponse,
  NilaiRecord,
  PemantauanPulangSummary,
  SantriRecord,
  UserAccount,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { formatDateId } from '../lib/format';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { PemantauanSantriPulangModule } from '../components/pemantauan/PemantauanSantriPulangModule';
import { MonitoringLiburanModule } from '../components/liburan/MonitoringLiburanModule';
import {
  SantriCountDrilldownCard,
  resolveUserKomplek,
} from '../components/shared/SantriCountDrilldownCard';
import {
  DataPanel,
  EmptyState,
  LoadingSkeleton,
  MetricTile,
  Modal,
  PageHeader,
  StatusIndicator,
} from '../components/ui/Primitives';

export function AsatidzPortal({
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
  const [section, setSection] = useState('kelas');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [kelas, setKelas] = useState<KelasRecord[]>([]);
  const [jadwalPelajaran, setJadwalPelajaran] = useState<JadwalPelajaranItem[]>([]);
  const [santri, setSantri] = useState<SantriRecord[]>([]);
  const [absensi, setAbsensi] = useState<AbsensiRecord[]>([]);
  const [nilai, setNilai] = useState<NilaiRecord[]>([]);
  const [hafalan, setHafalan] = useState<HafalanRecord[]>([]);
  const [laporan, setLaporan] = useState<LaporanPembelajaranRecord[]>([]);
  const [pemantauanPulang, setPemantauanPulang] = useState<PemantauanPulangSummary | null>(null);
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(null);
  const [selectedLiburanDate, setSelectedLiburanDate] = useState('');

  // Absensi form
  const [absSantriId, setAbsSantriId] = useState('');
  const [absKelasId, setAbsKelasId] = useState('kls-01');
  const [absSesi, setAbsSesi] = useState('Halaqah Subuh');
  const [absStatus, setAbsStatus] = useState<AbsensiRecord['status']>('hadir');
  const [absKet, setAbsKet] = useState('');

  // Nilai modal
  const [nilaiModal, setNilaiModal] = useState(false);
  const [nilSantriId, setNilSantriId] = useState('');
  const [nilMapel, setNilMapel] = useState('Fiqih Ibadah (Fathul Qarib)');
  const [nilKategori, setNilKategori] = useState<NilaiRecord['kategori']>('Diniyah');
  const [nilTugas, setNilTugas] = useState(88);
  const [nilUjian, setNilUjian] = useState(90);
  const [nilCatatan, setNilCatatan] = useState('');

  // Hafalan input modal
  const [hflModal, setHflModal] = useState(false);
  const [hflSantriId, setHflSantriId] = useState('');
  const [hflJuz, setHflJuz] = useState(11);
  const [hflSurah, setHflSurah] = useState('');
  const [hflMulai, setHflMulai] = useState(1);
  const [hflSelesai, setHflSelesai] = useState(20);
  const [hflJenis, setHflJenis] = useState<'Ziyadah' | 'Murajaah'>('Ziyadah');
  const [hflPredikat, setHflPredikat] =
    useState<HafalanRecord['predikat']>('Mumtaz');
  const [hflCatatan, setHflCatatan] = useState('');

  // Laporan pembelajaran modal
  const [lprModal, setLprModal] = useState(false);
  const [lprKelasId, setLprKelasId] = useState('kls-01');
  const [lprMateri, setLprMateri] = useState('');
  const [lprHadir, setLprHadir] = useState(17);
  const [lprTotal, setLprTotal] = useState(18);
  const [lprKendala, setLprKendala] = useState('');
  const [lprRekomendasi, setLprRekomendasi] = useState('');

  const reloadLiburan = useCallback(async (tgl?: string) => {
    const query = tgl ? `?tanggal=${encodeURIComponent(tgl)}` : '';
    const lib = await apiRequest<MonitoringLiburanResponse>(`/api/liburan/monitoring${query}`);
    setLiburanData(lib);
    setSelectedLiburanDate(lib.tanggalTerpilih);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [kls, jpl, snt, abs, nil, hfl, lpr, pem, lib] = await Promise.all([
        apiRequest<{ data: KelasRecord[] }>('/api/kelas'),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran'),
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: LaporanPembelajaranRecord[] }>('/api/laporan-pembelajaran'),
        apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang'),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring'),
      ]);
      setKelas(kls.data);
      setJadwalPelajaran(jpl.data);
      setSantri(snt.data);
      setAbsensi(abs.data);
      setNilai(nil.data);
      setHafalan(hfl.data);
      setLaporan(lpr.data);
      setPemantauanPulang(pem);
      setLiburanData(lib);
      setSelectedLiburanDate(lib.tanggalTerpilih);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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
    setAbsSantriId((prev) => (prev && scopedSantriIds.has(prev) ? prev : defaultId));
    setNilSantriId((prev) => (prev && scopedSantriIds.has(prev) ? prev : defaultId));
    setHflSantriId((prev) => (prev && scopedSantriIds.has(prev) ? prev : defaultId));
  }, [scopedSantri, scopedSantriIds]);

  const scopedAbsensi = useMemo(() => {
    if (userKomplek === 'Semua') return absensi;
    return absensi.filter((a) => scopedSantriIds.has(a.santriId));
  }, [absensi, scopedSantriIds, userKomplek]);

  const scopedNilai = useMemo(() => {
    if (userKomplek === 'Semua') return nilai;
    return nilai.filter((n) => scopedSantriIds.has(n.santriId));
  }, [nilai, scopedSantriIds, userKomplek]);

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

  const pendingHafalanCount = scopedHafalan.filter(
    (h) => h.statusVerifikasi === 'menunggu'
  ).length;

  const navItems: NavItem[] = [
    { id: 'kelas', label: 'Kelola Kelas & Halaqah', icon: BookOpen },
    { id: 'absensi', label: 'Absensi Santri', icon: CalendarCheck },
    { id: 'nilai', label: 'Input Nilai Santri', icon: ClipboardEdit },
    {
      id: 'hafalan',
      label: 'Kelola Hafalan',
      icon: BookOpenCheck,
      badgeCount: pendingHafalanCount,
    },
    { id: 'laporan', label: 'Laporan Pembelajaran', icon: FileText },
    {
      id: 'pemantauan_pulang',
      label: 'Pemantauan Pulang',
      icon: Home,
      badgeCount: scopedPemantauanPulang?.belumKembaliSesuaiJadwal ?? 0,
    },
    {
      id: 'mode_liburan',
      label: 'Kegiatan Liburan Santri',
      icon: CalendarRange,
      badgeCount:
        liburanData?.config.statusEfektif === 'aktif'
          ? liburanData.ringkasan.santriBelumMengisi
          : 0,
    },
  ];

  const handleSaveAbsensi = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await apiRequest('/api/absensi', {
        method: 'POST',
        body: {
          santriId: absSantriId || scopedSantri[0]?.id,
          kelasId: absKelasId,
          sesi: absSesi,
          status: absStatus,
          keterangan: absKet,
        },
      });
      setAbsKet('');
      await loadData();
      setNotice('Data presensi santri berhasil disimpan.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNilai = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await apiRequest('/api/nilai', {
        method: 'POST',
        body: {
          santriId: nilSantriId || scopedSantri[0]?.id,
          mataPelajaran: nilMapel,
          kategori: nilKategori,
          nilaiTugas: Number(nilTugas),
          nilaiUjian: Number(nilUjian),
          catatan: nilCatatan,
        },
      });
      setNilaiModal(false);
      setNilCatatan('');
      await loadData();
      setNotice('Nilai santri berhasil diinput dan otomatis tampil di Portal Wali & Santri.');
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
          juz: Number(hflJuz),
          surah: hflSurah,
          ayatMulai: Number(hflMulai),
          ayatSelesai: Number(hflSelesai),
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
          jumlahHadir: Number(lprHadir),
          totalSantri: Number(lprTotal),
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

  return (
    <PortalShell
      user={user}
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
        <div className="mb-6 p-3.5 rounded-lg bg-[#E5F3EC] border border-[#BBDCC9] text-xs font-medium text-[#0C3B2E]">
          {notice}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <>
          {/* 1. KELOLA KELAS & HALAQAH */}
          {section === 'kelas' && (
            <div className="space-y-6">
              <PageHeader
                title="Pengelolaan Kelas & Halaqah"
                subtitle="Daftar kelas diniyah, kajian kitab kuning, jadwal pelajaran, dan halaqah tahfidz Pondok Pesantren Al-Hikam Kemayoran."
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <SantriCountDrilldownCard user={user} santriList={santri} />
                <MetricTile
                  label="Kelas & Halaqah Aktif"
                  value={kelas.length}
                  detail="Tahfidz, Diniyah & Kajian Kitab"
                  accent="emerald"
                />
                <MetricTile
                  label="Antrean Uji Hafalan"
                  value={pendingHafalanCount}
                  detail="Setoran mandiri menunggu penilaian"
                  accent={pendingHafalanCount > 0 ? 'gold' : 'emerald'}
                />
                <MetricTile
                  label="Laporan Mengajar Tercatat"
                  value={laporan.length}
                  detail="Tersinkron ke Dewan Pengasuh"
                />
              </div>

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
                        className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer whitespace-nowrap"
                      >
                        Detail Santri Pulang →
                      </button>
                      <button
                        type="button"
                        onClick={() => setSection('mode_liburan')}
                        className="text-xs font-semibold text-[#9A721A] hover:text-[#0C3B2E] cursor-pointer whitespace-nowrap"
                      >
                        Laporan Liburan →
                      </button>
                    </div>
                  }
                >
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {[
                      { label: 'Total Santri', value: scopedPemantauanPulang.totalSantri, tone: 'text-[#0C3B2E]' },
                      { label: 'Di Pesantren', value: scopedPemantauanPulang.diPesantren, tone: 'text-[#157347]' },
                      { label: 'Sedang Pulang', value: scopedPemantauanPulang.sedangPulang, tone: 'text-[#0C3B2E]' },
                      { label: 'Izin Keluar', value: scopedPemantauanPulang.izinKeluar, tone: 'text-[#9A721A]' },
                      {
                        label: 'Belum Kembali',
                        value: scopedPemantauanPulang.belumKembaliSesuaiJadwal,
                        tone:
                          scopedPemantauanPulang.belumKembaliSesuaiJadwal > 0
                            ? 'text-[#B91C1C]'
                            : 'text-[#157347]',
                      },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="p-3 rounded-lg bg-[#F9FBFA] border border-[#E5ECE8]"
                      >
                        <div className="text-[11px] font-medium text-[#597067]">{item.label}</div>
                        <div className={`font-display text-xl font-bold tabular-nums mt-1 ${item.tone}`}>
                          {item.value}
                        </div>
                      </div>
                    ))}
                  </div>
                </DataPanel>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {kelas.map((k) => {
                  const anggota = scopedSantri.filter((s) => s.kelasId === k.id);
                  return (
                    <DataPanel key={k.id}>
                      <div className="text-[11px] font-medium text-[#9A721A]">
                        {k.program} · Kapasitas {k.kapasitas} santri
                      </div>
                      <h3 className="font-display text-base font-bold text-[#0C3B2E] mt-1">
                        {k.namaKelas}
                      </h3>
                      <div className="mt-2 space-y-1 text-xs text-[#4C635A]">
                        <div>Pengampu: {k.ustadzNama}</div>
                        <div>Jadwal: {k.jadwal}</div>
                        <div>Lokasi: {k.ruang}</div>
                      </div>
                      <div className="mt-4 pt-3 border-t border-[#EDF3F0] flex items-center justify-between text-xs">
                        <span className="text-[#597067] font-mono tabular-nums">
                          {anggota.length} santri terdaftar
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setAbsKelasId(k.id);
                            setSection('absensi');
                          }}
                          className="font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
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
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Hari &amp; Jam</th>
                        <th className="py-3 px-4">Mata Pelajaran / Kitab</th>
                        <th className="py-3 px-4">Bidang</th>
                        <th className="py-3 px-4">Pengampu</th>
                        <th className="py-3 px-4">Ruang</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE]">
                      {jadwalPelajaran.map((jp) => (
                        <tr key={jp.id} className="hover:bg-[#FAFDFB]">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-semibold text-[#0C3B2E]">{jp.hari}</div>
                            <div className="font-mono text-[11px] text-[#647D73]">
                              {jp.waktu}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-[#14241E]">{jp.mataPelajaran}</div>
                            <div className="text-[11px] text-[#597067]">{jp.kitab}</div>
                          </td>
                          <td className="py-3 px-4 text-[#597067]">{jp.kategori}</td>
                          <td className="py-3 px-4 text-[#4C635A]">{jp.ustadzNama}</td>
                          <td className="py-3 px-4 text-[#597067]">{jp.ruang}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>
            </div>
          )}

          {/* 2. ABSENSI SANTRI */}
          {section === 'absensi' && (
            <div className="space-y-6">
              <PageHeader
                title="Absensi Santri"
                subtitle="Catat kehadiran santri pada sesi halaqah maupun pelajaran diniyah."
              />

              <DataPanel title="Input Presensi Santri">
                <form onSubmit={handleSaveAbsensi} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                      Santri
                    </label>
                    <select
                      value={absSantriId}
                      onChange={(e) => setAbsSantriId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] bg-white"
                    >
                      {scopedSantri.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.nama}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                      Kelas / Halaqah
                    </label>
                    <select
                      value={absKelasId}
                      onChange={(e) => setAbsKelasId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] bg-white"
                    >
                      {kelas.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.namaKelas}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                      Sesi & Status
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={absSesi}
                        onChange={(e) => setAbsSesi(e.target.value)}
                        className="w-full px-2.5 py-2 text-xs rounded-lg border border-[#CBD7D1]"
                      />
                      <select
                        value={absStatus}
                        onChange={(e) =>
                          setAbsStatus(e.target.value as AbsensiRecord['status'])
                        }
                        className="w-full px-2.5 py-2 text-xs rounded-lg border border-[#CBD7D1] bg-white"
                      >
                        <option value="hadir">Hadir</option>
                        <option value="izin">Izin</option>
                        <option value="sakit">Sakit</option>
                        <option value="alpa">Alpa</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                      Keterangan
                    </label>
                    <input
                      type="text"
                      value={absKet}
                      onChange={(e) => setAbsKet(e.target.value)}
                      placeholder="Catatan singkat..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap h-[34px]"
                  >
                    {saving ? 'Menyimpan...' : 'Simpan Absensi'}
                  </button>
                </form>
              </DataPanel>

              <DataPanel title="Rekap Presensi Terbaru" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Tanggal</th>
                        <th className="py-3 px-4">Santri</th>
                        <th className="py-3 px-4">Kelas & Sesi</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Keterangan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {scopedAbsensi.map((a) => (
                        <tr key={a.id}>
                          <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(a.tanggal)}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E]">
                            {a.namaSantri}
                          </td>
                          <td className="py-3 px-4">
                            <div>{a.namaKelas}</div>
                            <div className="text-[11px] text-[#597067]">{a.sesi}</div>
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
                          <td className="py-3 px-4 text-[#4C635A]">{a.keterangan}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>
            </div>
          )}

          {/* 3. INPUT NILAI SANTRI */}
          {section === 'nilai' && (
            <div className="space-y-6">
              <PageHeader
                title="Penilaian Akademik & Diniyah"
                subtitle="Input nilai tugas dan ujian santri; sistem menghitung nilai akhir dan predikat secara otomatis."
                action={
                  <button
                    type="button"
                    onClick={() => setNilaiModal(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                    <span>Input Nilai Baru</span>
                  </button>
                }
              />

              <DataPanel title="Daftar Nilai Semester Ganjil 2026/2027" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Santri</th>
                        <th className="py-3 px-4">Mata Pelajaran</th>
                        <th className="py-3 px-4 text-right">Tugas</th>
                        <th className="py-3 px-4 text-right">Ujian</th>
                        <th className="py-3 px-4 text-right">Akhir</th>
                        <th className="py-3 px-4">Predikat</th>
                        <th className="py-3 px-4">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {scopedNilai.map((n) => (
                        <tr key={n.id}>
                          <td className="py-3.5 px-4 font-semibold text-[#0C3B2E]">
                            {n.namaSantri}
                          </td>
                          <td className="py-3.5 px-4">
                            <div>{n.mataPelajaran}</div>
                            <div className="text-[11px] text-[#597067]">{n.kategori}</div>
                          </td>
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

              <DataPanel
                title="Rekap Rapor Pesantren Per Santri"
                subtitle="Ringkasan rata-rata nilai Diniyah, Kitab Kuning, Tahfidz, dan capaian hafalan santri."
                noPadding
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Santri &amp; Jenjang</th>
                        <th className="py-3 px-4 text-right">Mapel Dinilai</th>
                        <th className="py-3 px-4 text-right">Rata-Rata Rapor</th>
                        <th className="py-3 px-4 text-right">Capaian Tahfidz</th>
                        <th className="py-3 px-4">Status Kelulusan Semester</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE]">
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
                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#0C3B2E]">{s.nama}</div>
                                <div className="text-[11px] text-[#597067]">
                                  NIS {s.nis} · {s.jenjang}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                {list.length}
                              </td>
                              <td className="py-3 px-4 text-right font-mono font-bold text-[#0C3B2E] tabular-nums">
                                {avg ?? '—'}
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                {s.capaianJuz}/{s.targetJuz} Juz
                              </td>
                              <td className="py-3 px-4">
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
                  <button
                    type="button"
                    onClick={() => setHflModal(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                    <span>Catat Setoran Halaqah</span>
                  </button>
                }
              />

              <DataPanel title="Daftar Setoran Hafalan Santri" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Tanggal & Santri</th>
                        <th className="py-3 px-4">Juz & Surah</th>
                        <th className="py-3 px-4">Jenis</th>
                        <th className="py-3 px-4">Status / Predikat</th>
                        <th className="py-3 px-4 text-right">Penilaian Uji</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {scopedHafalan.map((h) => (
                        <tr key={h.id}>
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#0C3B2E]">{h.namaSantri}</div>
                            <div className="font-mono text-[11px] text-[#647D73]">
                              {formatDateId(h.tanggal)}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-medium text-[#14241E]">
                              Juz {h.juz} · QS. {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                            </div>
                            <div className="text-[11px] text-[#597067]">{h.catatan}</div>
                          </td>
                          <td className="py-3.5 px-4 text-[#4C635A]">{h.jenisSetoran}</td>
                          <td className="py-3.5 px-4">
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
                                  className="px-2.5 py-1.5 rounded-md bg-[#0C3B2E] text-white text-[11px] font-semibold hover:bg-[#134E3D] cursor-pointer"
                                >
                                  Mumtaz
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleVerifyHafalan(h.id, 'Jayyid Jiddan')}
                                  className="px-2.5 py-1.5 rounded-md bg-[#E5F3EC] text-[#0C3B2E] text-[11px] font-semibold hover:bg-[#D4EBDE] cursor-pointer"
                                >
                                  Jayyid Jiddan
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleVerifyHafalan(h.id, 'Perlu Murajaah')}
                                  className="px-2.5 py-1.5 rounded-md border border-[#CBD7D1] text-[#526B61] text-[11px] hover:bg-[#F3FAF6] cursor-pointer"
                                >
                                  Ulangi
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#647D73]">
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
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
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
                  <div className="divide-y divide-[#EBF1EE]">
                    {laporan.map((lp) => (
                      <div key={lp.id} className="p-5 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                          <div className="font-display text-sm font-bold text-[#0C3B2E]">
                            {lp.namaKelas} — {lp.materi}
                          </div>
                          <div className="font-mono text-xs text-[#597067] tabular-nums">
                            {formatDateId(lp.tanggal)} · Hadir {lp.jumlahHadir}/{lp.totalSantri}
                          </div>
                        </div>
                        <div className="text-xs text-[#4C635A]">
                          <span className="font-semibold text-[#14241E]">Kendala:</span>{' '}
                          {lp.kendala}
                        </div>
                        <div className="text-xs text-[#4C635A]">
                          <span className="font-semibold text-[#0C3B2E]">Rekomendasi:</span>{' '}
                          {lp.rekomendasi}
                        </div>
                        <div className="text-[11px] text-[#647D73]">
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
                onChangeDate={(tgl) => {
                  setSelectedLiburanDate(tgl);
                  void reloadLiburan(tgl);
                }}
                onReload={reloadLiburan}
              />
            </div>
          )}
        </>
      )}

      {/* Modal Input Nilai */}
      <Modal
        open={nilaiModal}
        onClose={() => setNilaiModal(false)}
        title="Input Nilai Mata Pelajaran Santri"
      >
        <form onSubmit={handleSaveNilai} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">Santri</label>
            <select
              value={nilSantriId}
              onChange={(e) => setNilSantriId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
            >
              {scopedSantri.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nama} — NIS {s.nis}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Mata Pelajaran
              </label>
              <input
                type="text"
                required
                value={nilMapel}
                onChange={(e) => setNilMapel(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Bidang</label>
              <select
                value={nilKategori}
                onChange={(e) => setNilKategori(e.target.value as NilaiRecord['kategori'])}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="Diniyah">Diniyah</option>
                <option value="Kitab Kuning">Kitab Kuning</option>
                <option value="Tahfidz">Tahfidz</option>
                <option value="Umum">Umum</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Nilai Tugas (0–100)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                required
                value={nilTugas}
                onChange={(e) => setNilTugas(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Nilai Ujian (0–100)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                required
                value={nilUjian}
                onChange={(e) => setNilUjian(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Catatan Evaluasi Ustadz
            </label>
            <textarea
              rows={2}
              value={nilCatatan}
              onChange={(e) => setNilCatatan(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNilaiModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold cursor-pointer"
            >
              Simpan Nilai
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Catat Hafalan Halaqah */}
      <Modal
        open={hflModal}
        onClose={() => setHflModal(false)}
        title="Catat Setoran Hafalan Halaqah"
      >
        <form onSubmit={handleCreateHafalan} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">Santri</label>
            <select
              value={hflSantriId}
              onChange={(e) => setHflSantriId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
            >
              {scopedSantri.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nama} (Capaian {s.capaianJuz} Juz)
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Juz</label>
              <input
                type="number"
                min={1}
                max={30}
                required
                value={hflJuz}
                onChange={(e) => setHflJuz(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Jenis</label>
              <select
                value={hflJenis}
                onChange={(e) => setHflJenis(e.target.value as 'Ziyadah' | 'Murajaah')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="Ziyadah">Ziyadah</option>
                <option value="Murajaah">Murajaah</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Predikat</label>
              <select
                value={hflPredikat}
                onChange={(e) =>
                  setHflPredikat(e.target.value as HafalanRecord['predikat'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="Mumtaz">Mumtaz</option>
                <option value="Jayyid Jiddan">Jayyid Jiddan</option>
                <option value="Jayyid">Jayyid</option>
                <option value="Perlu Murajaah">Perlu Murajaah</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-1">
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Surah</label>
              <input
                type="text"
                required
                value={hflSurah}
                onChange={(e) => setHflSurah(e.target.value)}
                placeholder="Yunus"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Ayat Mulai</label>
              <input
                type="number"
                min={1}
                required
                value={hflMulai}
                onChange={(e) => setHflMulai(Number(e.target.value))}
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
                value={hflSelesai}
                onChange={(e) => setHflSelesai(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Catatan Tajwid & Kelancaran
            </label>
            <textarea
              rows={2}
              value={hflCatatan}
              onChange={(e) => setHflCatatan(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setHflModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold cursor-pointer"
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
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Kelas / Halaqah
            </label>
            <select
              value={lprKelasId}
              onChange={(e) => setLprKelasId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
            >
              {kelas.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.namaKelas}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Materi Pembelajaran
            </label>
            <input
              type="text"
              required
              value={lprMateri}
              onChange={(e) => setLprMateri(e.target.value)}
              placeholder="Contoh: Kajian Bab Puasa Ramadhan & Murajaah Juz 11"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Jumlah Santri Hadir
              </label>
              <input
                type="number"
                min={0}
                required
                value={lprHadir}
                onChange={(e) => setLprHadir(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Total Santri Kelas
              </label>
              <input
                type="number"
                min={1}
                required
                value={lprTotal}
                onChange={(e) => setLprTotal(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Kendala di Kelas
            </label>
            <textarea
              rows={2}
              value={lprKendala}
              onChange={(e) => setLprKendala(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Rekomendasi Tindak Lanjut
            </label>
            <textarea
              rows={2}
              value={lprRekomendasi}
              onChange={(e) => setLprRekomendasi(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setLprModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold cursor-pointer"
            >
              Kirim Laporan
            </button>
          </div>
        </form>
      </Modal>
    </PortalShell>
  );
}