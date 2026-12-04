import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  CalendarRange,
  Download,
  FileCheck2,
  Home,
  KeyRound,
  LayoutDashboard,
  Plus,
  Printer,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AdminAccountView,
  AuditLogRecord,
  HafalanRecord,
  JadwalHarianItem,
  KasRecord,
  KebijakanRecord,
  KedisiplinanRecord,
  KomplekSantri,
  LaporanPembelajaranRecord,
  MonitoringLiburanResponse,
  NilaiRecord,
  PemantauanPulangSummary,
  PerizinanRecord,
  SantriRecord,
  StaffRecord,
  TagihanRecord,
  UserAccount,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import {
  formatDateId,
  formatDateTimeId,
  formatLateness,
  formatRupiah,
  formatVerificationMethod,
  getPerizinanStatusLabel,
} from '../lib/format';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { PemantauanSantriPulangModule } from '../components/pemantauan/PemantauanSantriPulangModule';
import { MonitoringLiburanModule } from '../components/liburan/MonitoringLiburanModule';
import { ManajemenAkunModule } from '../components/admin/ManajemenAkunModule';
import {
  SantriCountDrilldownCard,
  resolveUserKomplek,
} from '../components/shared/SantriCountDrilldownCard';
import {
  DataPanel,
  EmptyState,
  HorizontalBarStat,
  LoadingSkeleton,
  MetricTile,
  Modal,
  PageHeader,
  StatusIndicator,
} from '../components/ui/Primitives';

const LEARNING_HALL_IMG = '/src/assets/images/pesantren_learning_hall_1796092531213.jpg';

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
  saldoKas: number | null;
  totalPemasukan: number | null;
  totalPengeluaran: number | null;
}

export function DewanPengasuhPortal({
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
  const [section, setSection] = useState('ringkasan');
  const [selectedKomplek, setSelectedKomplek] = useState<KomplekSantri | 'Semua'>(() =>
    resolveUserKomplek(user)
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [imgErr, setImgErr] = useState(false);

  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [santri, setSantri] = useState<SantriRecord[]>([]);
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>([]);
  const [nilai, setNilai] = useState<NilaiRecord[]>([]);
  const [hafalan, setHafalan] = useState<HafalanRecord[]>([]);
  const [tagihan, setTagihan] = useState<TagihanRecord[]>([]);
  const [kas, setKas] = useState<KasRecord[]>([]);
  const [kebijakan, setKebijakan] = useState<KebijakanRecord[]>([]);
  const [laporanBelajar, setLaporanBelajar] = useState<LaporanPembelajaranRecord[]>([]);
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>([]);
  const [jadwalHarian, setJadwalHarian] = useState<JadwalHarianItem[]>([]);
  const [pemantauanPulang, setPemantauanPulang] = useState<PemantauanPulangSummary | null>(null);
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(null);
  const [selectedLiburanDate, setSelectedLiburanDate] = useState('');
  const [accounts, setAccounts] = useState<AdminAccountView[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  // Monitoring filter state
  const [monitorTab, setMonitorTab] = useState<'santri' | 'asatidz' | 'pengurus'>('santri');
  const [searchQuery, setSearchQuery] = useState('');

  // Report sub-tab
  const [reportTab, setReportTab] = useState<'pendidikan' | 'keamanan' | 'keuangan'>('pendidikan');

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

  const reloadLiburan = useCallback(async (tgl?: string) => {
    const query = tgl ? `?tanggal=${encodeURIComponent(tgl)}` : '';
    const lib = await apiRequest<MonitoringLiburanResponse>(`/api/liburan/monitoring${query}`);
    setLiburanData(lib);
    setSelectedLiburanDate(lib.tanggalTerpilih);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, snt, stf, izn, nil, hfl, keu, kbj, lpr, dsp, pem, lib, acc, aud, jhr] =
        await Promise.all([
          apiRequest<{ metrics: OverviewMetrics }>('/api/overview'),
          apiRequest<{ data: SantriRecord[] }>('/api/santri'),
          apiRequest<{ data: StaffRecord[] }>('/api/staff'),
          apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
          apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
          apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
          apiRequest<{ tagihan: TagihanRecord[]; kas: KasRecord[] }>('/api/keuangan'),
          apiRequest<{ data: KebijakanRecord[] }>('/api/kebijakan'),
          apiRequest<{ data: LaporanPembelajaranRecord[] }>('/api/laporan-pembelajaran'),
          apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
          apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang'),
          apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring'),
          apiRequest<{ data: AdminAccountView[] }>('/api/admin/accounts'),
          apiRequest<{ data: AuditLogRecord[] }>('/api/admin/audit-logs'),
          apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian'),
        ]);
      setMetrics(ov.metrics);
      setSantri(snt.data);
      setStaff(stf.data);
      setPerizinan(izn.data);
      setNilai(nil.data);
      setHafalan(hfl.data);
      setTagihan(keu.tagihan);
      setKas(keu.kas);
      setKebijakan(kbj.data);
      setLaporanBelajar(lpr.data);
      setKedisiplinan(dsp.data);
      setPemantauanPulang(pem);
      setLiburanData(lib);
      setSelectedLiburanDate(lib.tanggalTerpilih);
      setAccounts(acc.data);
      setAuditLogs(aud.data);
      setJadwalHarian(jhr.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data Dewan Pengasuh.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    setSelectedKomplek(resolveUserKomplek(user));
  }, [user]);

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

  const navItems: NavItem[] = [
    { id: 'ringkasan', label: 'Statistik Pesantren', icon: LayoutDashboard },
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
    { id: 'monitoring', label: 'Monitoring Santri & SDM', icon: Users },
    { id: 'laporan', label: 'Laporan Terpadu', icon: BarChart3 },
    { id: 'jadwal_harian', label: 'Jadwal Harian Pesantren', icon: CalendarClock },
    {
      id: 'kebijakan',
      label: 'Pengawasan Kebijakan',
      icon: FileCheck2,
      badgeCount: kebijakan.filter((k) => k.status === 'dalam_tinjauan').length,
    },
    {
      id: 'manajemen_akun',
      label: 'Akun & Audit Keamanan',
      icon: KeyRound,
      badgeCount: accounts.filter((a) => !a.isActivated).length,
    },
  ];

  const filteredSantri = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return scopedSantri;
    return scopedSantri.filter(
      (s) =>
        s.nama.toLowerCase().includes(q) ||
        s.nis.includes(q) ||
        s.asrama.toLowerCase().includes(q)
    );
  }, [scopedSantri, searchQuery]);

  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return staff.filter((st) => {
      const roleMatch =
        monitorTab === 'asatidz'
          ? st.kategori === 'asatidz'
          : st.kategori === 'pengurus' || st.kategori === 'pengasuh';
      if (!roleMatch) return false;
      if (!q) return true;
      return (
        st.nama.toLowerCase().includes(q) ||
        st.jabatan.toLowerCase().includes(q) ||
        st.bidang.toLowerCase().includes(q)
      );
    });
  }, [staff, monitorTab, searchQuery]);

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
      {error && (
        <div className="mb-6 p-4 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#991B1B]">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <>
          {/* SECTION 1: RINGKASAN STATISTIK PESANTREN */}
          {section === 'ringkasan' && metrics && (
            <div className="space-y-6">
              <PageHeader
                title="Dashboard Statistik Pesantren"
                subtitle="Ikhtisar menyeluruh kependidikan, keamanan perizinan, kedisiplinan, dan arus kas Pondok Pesantren Al-Hikam Kemayoran."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg bg-[#EDF3F0] p-1">
                      {(['Semua', 'Putra', 'Putri'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setSelectedKomplek(mode)}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                            selectedKomplek === mode
                              ? 'bg-[#0C3B2E] text-white'
                              : 'text-[#526B61] hover:text-[#0C3B2E]'
                          }`}
                        >
                          {mode === 'Semua' ? 'Semua' : `Santri ${mode}`}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('laporan')}
                      className="px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Buka Laporan Terpadu
                    </button>
                  </div>
                }
              />

              {/* Primary KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <SantriCountDrilldownCard
                  user={user}
                  santriList={santri}
                  activeKomplek={selectedKomplek}
                  onChangeKomplek={setSelectedKomplek}
                />
                <MetricTile
                  label="Asatidz & Pengurus"
                  value={metrics.totalAsatidz + metrics.totalPengurus}
                  detail={`${metrics.totalAsatidz} Asatidz · ${metrics.totalPengurus} Pengurus operasional`}
                />
                <MetricTile
                  label="Kehadiran & Rata Nilai"
                  value={`${metrics.persentaseHadir}%`}
                  detail={`Rata-rata nilai diniyah & tahfidz ${scopedRataNilai}`}
                  accent="emerald"
                />
                <MetricTile
                  label="Saldo Kas Operasional"
                  value={formatRupiah(metrics.saldoKas ?? 0)}
                  detail={`Kepatuhan syahriah ${kepatuhanSpp}% (${lunasCount}/${scopedTagihan.length} lunas)`}
                  accent="gold"
                />
              </div>

              {scopedPemantauanPulang && (
                <DataPanel
                  title="Pemantauan Keberadaan Santri & Mode Liburan"
                  subtitle={
                    liburanData?.config.statusEfektif === 'aktif'
                      ? `${liburanData.config.namaPeriode} sedang berjalan · ${liburanData.ringkasan.santriSudahMengisi}/${liburanData.ringkasan.totalSantriLiburan} santri telah melapor (${liburanData.ringkasan.persentasePelaksanaan}%).`
                      : 'Ringkasan langsung keberadaan santri di pondok, sedang pulang, izin keluar, dan keterlambatan jadwal kembali.'
                  }
                  action={
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSection('pemantauan_pulang')}
                        className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer whitespace-nowrap"
                      >
                        Pemantauan Pulang →
                      </button>
                      <button
                        type="button"
                        onClick={() => setSection('mode_liburan')}
                        className="text-xs font-semibold text-[#9A721A] hover:text-[#0C3B2E] cursor-pointer whitespace-nowrap"
                      >
                        Monitoring Liburan →
                      </button>
                    </div>
                  }
                >
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {[
                      { label: 'Total Santri', value: scopedPemantauanPulang.totalSantri, tone: 'text-[#0C3B2E]' },
                      { label: 'Di Pondok', value: scopedPemantauanPulang.diPesantren, tone: 'text-[#157347]' },
                      { label: 'Sedang Pulang', value: scopedPemantauanPulang.sedangPulang, tone: 'text-[#0C3B2E]' },
                      { label: 'Izin Keluar', value: scopedPemantauanPulang.izinKeluar, tone: 'text-[#9A721A]' },
                      {
                        label: 'Terlambat Kembali',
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

                  {scopedPemantauanPulang.daftar.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-[#EBF1EE] overflow-x-auto">
                      <div className="text-xs font-semibold text-[#0C3B2E] mb-2">
                        Daftar Santri Sedang Pulang / Izin Keluar
                      </div>
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#E3EAE6] text-[11px] text-[#526B61]">
                            <th className="py-2 pr-3">Santri</th>
                            <th className="py-2 px-3">Tanggal Keluar</th>
                            <th className="py-2 px-3">Alasan &amp; Tujuan</th>
                            <th className="py-2 px-3">Rencana Kembali</th>
                            <th className="py-2 pl-3">Status Kepulangan</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF1EE]">
                          {scopedPemantauanPulang.daftar.slice(0, 4).map((row) => (
                            <tr key={`dp-${row.santriId}-${row.kodeIzin ?? 'lib'}`}>
                              <td className="py-2.5 pr-3 font-semibold text-[#0C3B2E]">
                                {row.namaSantri}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                                {formatDateTimeId(row.waktuKeluar)}
                              </td>
                              <td className="py-2.5 px-3 text-[#4C635A] max-w-[220px] truncate">
                                {row.alasanPulang}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-[#9A721A] whitespace-nowrap">
                                {formatDateTimeId(row.batasKembali)}
                              </td>
                              <td className="py-2.5 pl-3 whitespace-nowrap">
                                <StatusIndicator
                                  label={
                                    row.statusKepulangan === 'belum_kembali_terlambat'
                                      ? 'Terlambat Kembali'
                                      : row.statusKepulangan === 'sedang_pulang'
                                      ? 'Sedang Pulang'
                                      : row.statusKepulangan === 'izin_keluar_biasa'
                                      ? 'Sedang Izin Keluar'
                                      : row.statusKepulangan === 'sudah_kembali'
                                      ? 'Sudah Kembali'
                                      : 'Masih di Pondok'
                                  }
                                  tone={
                                    row.statusKepulangan === 'belum_kembali_terlambat'
                                      ? 'danger'
                                      : row.statusKepulangan === 'sudah_kembali'
                                      ? 'success'
                                      : 'warning'
                                  }
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </DataPanel>
              )}

              {/* 2-Column Executive Overview */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                <div className="lg:col-span-7 flex flex-col gap-6">
                  <DataPanel
                    title="Distribusi Indikator Kunci Pesantren"
                    subtitle="Perbandingan capaian akademik, kedisiplinan izin, dan kepatuhan keuangan."
                  >
                    <div className="space-y-5">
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
                      <HorizontalBarStat
                        label="Kepatuhan Pembayaran Syahriah"
                        valueLabel={`${kepatuhanSpp}%`}
                        percentage={kepatuhanSpp}
                        tone="muted"
                      />
                    </div>
                  </DataPanel>

                  <DataPanel
                    title="Ringkasan Keamanan Gerbang & Izin Terbaru"
                    subtitle="Pemantauan langsung izin aktif, keterlambatan, dan penggunaan verifikasi manual."
                    action={
                      <button
                        type="button"
                        onClick={() => {
                          setReportTab('keamanan');
                          setSection('laporan');
                        }}
                        className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
                      >
                        Lihat Audit Keamanan →
                      </button>
                    }
                    noPadding
                  >
                    <div className="divide-y divide-[#EBF1EE]">
                      {scopedPerizinan.slice(0, 3).map((izin) => {
                        const st = getPerizinanStatusLabel(izin.status);
                        return (
                          <div
                            key={izin.id}
                            className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-[#14241E]">
                                {izin.namaSantri}
                              </div>
                              <div className="text-xs text-[#597067]">
                                {izin.jenisIzin} · {izin.asrama} ·{' '}
                                {formatVerificationMethod(
                                  izin.metodeVerifikasiKembali ?? izin.metodeVerifikasiKeluar
                                )}
                              </div>
                            </div>
                            <div className="shrink-0 sm:text-right">
                              <StatusIndicator label={st.label} tone={st.tone} />
                              {izin.keterlambatanMenit > 0 && (
                                <div className="text-[11px] font-mono text-[#B91C1C] mt-0.5">
                                  {formatLateness(izin.keterlambatanMenit)}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </DataPanel>
                </div>

                {/* Right Institutional Focus Card with Architectural Photo */}
                <div className="lg:col-span-5 flex flex-col gap-6">
                  <div className="bg-white border border-[#DCE5E0] rounded-lg overflow-hidden flex flex-col h-full">
                    <div className="relative h-48 bg-[#0C3B2E]">
                      {!imgErr && (
                        <img
                          src={LEARNING_HALL_IMG}
                          alt="Ruang kajian dan perpustakaan kitab Pondok Pesantren Al-Hikam Kemayoran"
                          referrerPolicy="no-referrer"
                          onError={() => setImgErr(true)}
                          className="w-full h-full object-cover"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#06211A]/85 via-[#06211A]/25 to-transparent" />
                      <div className="absolute bottom-4 left-5 right-5 text-white">
                        <div className="text-[11px] font-medium text-[#E3BA54]">
                          Pengawasan Kebijakan Aktif
                        </div>
                        <div className="font-display text-lg font-bold leading-snug mt-0.5">
                          Tata Kelola Al-Hikam Kemayoran
                        </div>
                      </div>
                    </div>

                    <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        {kebijakan.slice(0, 3).map((kb) => (
                          <div
                            key={kb.id}
                            className="pb-3 border-b border-[#EDF3F0] last:border-b-0 last:pb-0"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] text-[#597067] font-mono">
                              <span>{kb.nomorSurat}</span>
                              <span>{kb.bidang}</span>
                            </div>
                            <div className="text-sm font-semibold text-[#0C3B2E] mt-0.5">
                              {kb.judul}
                            </div>
                            <div className="mt-1">
                              <StatusIndicator
                                label={
                                  kb.status === 'berlaku'
                                    ? 'Berlaku Aktif'
                                    : kb.status === 'dalam_tinjauan'
                                    ? 'Dalam Tinjauan Dewan'
                                    : 'Diarsipkan'
                                }
                                tone={
                                  kb.status === 'berlaku'
                                    ? 'success'
                                    : kb.status === 'dalam_tinjauan'
                                    ? 'warning'
                                    : 'neutral'
                                }
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => setSection('kebijakan')}
                        className="w-full py-2 px-4 rounded-lg border border-[#0C3B2E] text-[#0C3B2E] hover:bg-[#F3FAF6] text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Kelola Pengawasan Kebijakan
                      </button>
                    </div>
                  </div>
                </div>
              </div>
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
                onChangeDate={(tgl) => {
                  setSelectedLiburanDate(tgl);
                  void reloadLiburan(tgl);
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
                  <div className="inline-flex rounded-lg bg-[#EDF3F0] p-1">
                    {(['Semua', 'Putra', 'Putri'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setSelectedKomplek(mode)}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          selectedKomplek === mode
                            ? 'bg-[#0C3B2E] text-white'
                            : 'text-[#526B61] hover:text-[#0C3B2E]'
                        }`}
                      >
                        {mode === 'Semua' ? 'Semua' : `Santri ${mode}`}
                      </button>
                    ))}
                  </div>
                }
              />

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="inline-flex p-1 bg-[#EDF3F0] rounded-lg self-start">
                  {[
                    { id: 'santri' as const, label: `Santri (${scopedSantri.length})` },
                    {
                      id: 'asatidz' as const,
                      label: `Asatidz (${staff.filter((s) => s.kategori === 'asatidz').length})`,
                    },
                    {
                      id: 'pengurus' as const,
                      label: `Pengurus & Pengasuh (${staff.filter((s) => s.kategori !== 'asatidz').length})`,
                    },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setMonitorTab(tab.id)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        monitorTab === tab.id
                          ? 'bg-white text-[#0C3B2E] shadow-xs'
                          : 'text-[#526B61] hover:text-[#0C3B2E]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-[#647D73] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama, NIS, atau bidang..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBD7D1] bg-white focus:outline-none focus:border-[#0C3B2E]"
                  />
                </div>
              </div>

              {monitorTab === 'santri' ? (
                <DataPanel noPadding>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Santri & NIS</th>
                          <th className="py-3 px-4">Asrama & Kelas</th>
                          <th className="py-3 px-4">Wali Santri</th>
                          <th className="py-3 px-4 text-right">Capaian Tahfidz</th>
                          <th className="py-3 px-4 text-right">Poin Disiplin</th>
                          <th className="py-3 px-4">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] text-xs">
                        {filteredSantri.map((s) => (
                          <tr key={s.id} className="hover:bg-[#FAFDFB]">
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-[#0C3B2E]">{s.nama}</div>
                              <div className="text-[11px] font-mono text-[#647D73] tabular-nums">
                                NIS {s.nis} · {s.jenisKelamin} · {s.kotaAsal}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="text-[#14241E]">
                                {s.asrama} · Kamar {s.kamar}
                              </div>
                              <div className="text-[11px] text-[#597067]">
                                {s.jenjang} · {s.namaKelas}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="text-[#14241E]">{s.namaWali}</div>
                              <div className="text-[11px] text-[#647D73]">{s.kontakWali}</div>
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#0C3B2E] font-semibold">
                              {s.capaianJuz} / {s.targetJuz} Juz
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold">
                              {s.poinKedisiplinan}
                            </td>
                            <td className="py-3.5 px-4">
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
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Nama & NIP</th>
                          <th className="py-3 px-4">Jabatan</th>
                          <th className="py-3 px-4">Bidang / Kelas Diampu</th>
                          <th className="py-3 px-4">Status Hari Ini</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] text-xs">
                        {filteredStaff.map((st) => (
                          <tr key={st.id} className="hover:bg-[#FAFDFB]">
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-[#0C3B2E]">{st.nama}</div>
                              <div className="text-[11px] font-mono text-[#647D73]">{st.nip}</div>
                            </td>
                            <td className="py-3.5 px-4 text-[#14241E] font-medium">
                              {st.jabatan}
                            </td>
                            <td className="py-3.5 px-4 text-[#4C635A]">
                              <div>{st.bidang}</div>
                              {st.kelasDiampu && (
                                <div className="text-[11px] text-[#647D73] mt-0.5">
                                  {st.kelasDiampu}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4">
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
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0C3B2E] bg-white hover:bg-[#E5F3EC] text-[#0C3B2E] text-xs font-semibold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Unduh Excel (.csv)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>Cetak / Simpan PDF</span>
                    </button>
                  </div>
                }
              />

              <div className="inline-flex p-1 bg-[#EDF3F0] rounded-lg">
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
                        ? 'bg-white text-[#0C3B2E] shadow-xs'
                        : 'text-[#526B61] hover:text-[#0C3B2E]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {reportTab === 'pendidikan' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <MetricTile
                      label="Rata-Rata Nilai Semester"
                      value={scopedRataNilai}
                      detail={`Dari ${scopedNilai.length} komponen penilaian tercatat`}
                      accent="emerald"
                    />
                    <MetricTile
                      label="Setoran Hafalan Terverifikasi"
                      value={scopedHafalan.filter((h) => h.statusVerifikasi === 'terverifikasi').length}
                      detail={`${scopedHafalan.filter((h) => h.statusVerifikasi === 'menunggu').length} menunggu uji musyrif`}
                    />
                    <MetricTile
                      label="Laporan Pembelajaran Asatidz"
                      value={laporanBelajar.length}
                      detail="Jurnal halaqah & diniyah tersimpan"
                    />
                  </div>

                  <DataPanel
                    title="Laporan Pembelajaran Terbaru dari Asatidz"
                    subtitle="Materi ajar, kehadiran kelas, kendala, dan rekomendasi tindak lanjut."
                    noPadding
                  >
                    <div className="divide-y divide-[#EBF1EE]">
                      {laporanBelajar.map((lp) => (
                        <div key={lp.id} className="p-5 space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                            <div className="font-display text-sm font-bold text-[#0C3B2E]">
                              {lp.namaKelas} — {lp.materi}
                            </div>
                            <div className="text-xs text-[#597067] font-mono tabular-nums">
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
                            Pengajar: {lp.ustadzNama}
                          </div>
                        </div>
                      ))}
                    </div>
                  </DataPanel>
                </div>
              )}

              {reportTab === 'keamanan' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <MetricTile
                      label="Santri Sedang Di Luar"
                      value={scopedPerizinan.filter((p) => p.status === 'sedang_keluar').length}
                      detail={`${scopedPerizinan.filter((p) => p.status === 'menunggu_persetujuan').length} permohonan menunggu persetujuan`}
                      accent="gold"
                    />
                    <MetricTile
                      label="Kasus Keterlambatan Izin"
                      value={scopedIzinTerlambat}
                      detail="Tercatat otomatis pada verifikasi kembali"
                      accent={scopedIzinTerlambat > 0 ? 'danger' : 'emerald'}
                    />
                    <MetricTile
                      label="Penggunaan Verifikasi Manual"
                      value={metrics.verifikasiManualCount}
                      detail="Seluruhnya disertai alasan & identitas petugas"
                    />
                  </div>

                  <DataPanel
                    title="Log Kedisiplinan & Apresiasi Santri"
                    noPadding
                  >
                    <div className="divide-y divide-[#EBF1EE] text-xs">
                      {scopedKedisiplinan.map((d) => (
                        <div
                          key={d.id}
                          className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        >
                          <div>
                            <div className="font-semibold text-[#0C3B2E]">
                              {d.namaSantri} · {d.kategori}
                            </div>
                            <div className="text-[#4C635A] mt-0.5">{d.keterangan}</div>
                            <div className="text-[11px] text-[#647D73] mt-0.5">
                              {formatDateId(d.tanggal)} · Petugas: {d.petugas}
                            </div>
                          </div>
                          <div
                            className={`font-mono font-bold tabular-nums shrink-0 ${
                              d.poin >= 0 ? 'text-[#157347]' : 'text-[#B91C1C]'
                            }`}
                          >
                            {d.poin > 0 ? `+${d.poin}` : d.poin} poin
                          </div>
                        </div>
                      ))}
                    </div>
                  </DataPanel>
                </div>
              )}

              {reportTab === 'keuangan' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <MetricTile
                      label="Total Pemasukan Kas"
                      value={formatRupiah(metrics.totalPemasukan ?? 0)}
                      accent="emerald"
                    />
                    <MetricTile
                      label="Total Pengeluaran Kas"
                      value={formatRupiah(metrics.totalPengeluaran ?? 0)}
                    />
                    <MetricTile
                      label="Saldo Bersih"
                      value={formatRupiah(metrics.saldoKas ?? 0)}
                      accent="gold"
                    />
                  </div>

                  <DataPanel title="Mutasi Arus Kas Pesantren" noPadding>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                            <th className="py-3 px-4">Tanggal</th>
                            <th className="py-3 px-4">Kategori & Keterangan</th>
                            <th className="py-3 px-4">Dicatat Oleh</th>
                            <th className="py-3 px-4 text-right">Nominal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EBF1EE] text-xs">
                          {kas.map((k) => (
                            <tr key={k.id}>
                              <td className="py-3 px-4 font-mono text-[11px] text-[#597067] whitespace-nowrap">
                                {formatDateId(k.tanggal)}
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#14241E]">{k.kategori}</div>
                                <div className="text-[#597067]">{k.keterangan}</div>
                              </td>
                              <td className="py-3 px-4 text-[#4C635A]">{k.dicatatOleh}</td>
                              <td
                                className={`py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                                  k.jenis === 'pemasukan'
                                    ? 'text-[#157347]'
                                    : 'text-[#B91C1C]'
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
                    <label className="block text-[11px] font-semibold text-[#4C635A] mb-1">
                      Jam Mulai
                    </label>
                    <input
                      type="time"
                      required
                      value={waktuMulai}
                      onChange={(e) => setWaktuMulai(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4C635A] mb-1">
                      Jam Selesai
                    </label>
                    <input
                      type="time"
                      required
                      value={waktuSelesai}
                      onChange={(e) => setWaktuSelesai(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-[#4C635A] mb-1">
                      Nama Kegiatan
                    </label>
                    <input
                      type="text"
                      required
                      value={kegiatan}
                      onChange={(e) => setKegiatan(e.target.value)}
                      placeholder="Contoh: Kajian Kitab Kuning & Sorogan"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4C635A] mb-1">
                      Sesi Waktu
                    </label>
                    <select
                      value={bagian}
                      onChange={(e) => setBagian(e.target.value as JadwalHarianItem['bagian'])}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] bg-white"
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
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>{savingJadwal ? 'Menyimpan...' : 'Simpan'}</span>
                    </button>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-[#4C635A] mb-1">
                      Lokasi Kegiatan
                    </label>
                    <input
                      type="text"
                      value={lokasi}
                      onChange={(e) => setLokasi(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-[#4C635A] mb-1">
                      Penanggung Jawab
                    </label>
                    <input
                      type="text"
                      value={pj}
                      onChange={(e) => setPj(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1]"
                    />
                  </div>
                </form>
              </DataPanel>

              <DataPanel title="Daftar Jadwal Harian Santri" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Waktu (WIB)</th>
                        <th className="py-3 px-4">Sesi</th>
                        <th className="py-3 px-4">Agenda Kegiatan</th>
                        <th className="py-3 px-4">Lokasi &amp; Penanggung Jawab</th>
                        <th className="py-3 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE]">
                      {jadwalHarian.map((j) => (
                        <tr key={j.id} className="hover:bg-[#FAFDFB]">
                          <td className="py-3 px-4 font-mono font-bold text-[#0C3B2E] whitespace-nowrap">
                            {j.waktuMulai} – {j.waktuSelesai}
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded-full bg-[#EDF3F0] text-[#0C3B2E] font-semibold text-[11px]">
                              {j.bagian}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#14241E]">{j.kegiatan}</td>
                          <td className="py-3 px-4 text-[#4C635A]">
                            {j.lokasi} · <span className="text-[#647D73]">{j.penanggungJawab}</span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteJadwal(j.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5C5C5] text-[#B91C1C] hover:bg-[#FEF2F2] text-[11px] font-medium cursor-pointer"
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
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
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
                  <div className="divide-y divide-[#EBF1EE]">
                    {kebijakan.map((kb) => (
                      <div
                        key={kb.id}
                        className="p-5 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4"
                      >
                        <div className="space-y-1.5 max-w-3xl">
                          <div className="text-xs text-[#597067] font-mono">
                            {kb.nomorSurat} · {kb.bidang} · Efektif {formatDateId(kb.tanggalEfektif)}
                          </div>
                          <h3 className="font-display text-base font-bold text-[#0C3B2E]">
                            {kb.judul}
                          </h3>
                          <p className="text-xs sm:text-sm text-[#4C635A] leading-relaxed">
                            {kb.ringkasan}
                          </p>
                          <div className="text-[11px] text-[#647D73]">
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
                                className="px-3 py-1.5 rounded-md bg-[#0C3B2E] text-white text-[11px] font-semibold hover:bg-[#134E3D] cursor-pointer"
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
                                className="px-3 py-1.5 rounded-md border border-[#CBD7D1] text-[#4C635A] text-[11px] font-medium hover:bg-[#F3FAF6] cursor-pointer"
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
        </>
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
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Judul Kebijakan
            </label>
            <input
              type="text"
              required
              value={policyJudul}
              onChange={(e) => setPolicyJudul(e.target.value)}
              placeholder="Contoh: Pedoman Penjemputan Santri Libur Semester"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Bidang Kebijakan
              </label>
              <select
                value={policyBidang}
                onChange={(e) =>
                  setPolicyBidang(e.target.value as KebijakanRecord['bidang'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="Pendidikan">Pendidikan</option>
                <option value="Keamanan & Perizinan">Keamanan & Perizinan</option>
                <option value="Keuangan">Keuangan</option>
                <option value="Kesantrian">Kesantrian</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Status Awal
              </label>
              <select
                value={policyStatus}
                onChange={(e) =>
                  setPolicyStatus(e.target.value as KebijakanRecord['status'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="berlaku">Langsung Berlaku</option>
                <option value="dalam_tinjauan">Dalam Tinjauan</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Ringkasan & Ketentuan Pokok
            </label>
            <textarea
              rows={3}
              required
              value={policyRingkasan}
              onChange={(e) => setPolicyRingkasan(e.target.value)}
              placeholder="Tuliskan inti kebijakan dan ruang lingkup pengawasannya..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPolicyModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold text-[#4C635A] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingPolicy}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer disabled:opacity-60"
            >
              {savingPolicy ? 'Menyimpan...' : 'Simpan Kebijakan'}
            </button>
          </div>
        </form>
      </Modal>
    </PortalShell>
  );
}