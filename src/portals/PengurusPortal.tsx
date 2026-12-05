import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CalendarRange,
  DoorOpen,
  FileSpreadsheet,
  Home,
  KeyRound,
  LayoutDashboard,
  Plus,
  Search,
  Shield,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  AbsensiRecord,
  AdminAccountView,
  AuditLogRecord,
  DaerahAsramaRecord,
  JadwalHarianItem,
  JadwalPelajaranItem,
  JenjangRecord,
  KamarAsramaRecord,
  KasRecord,
  KedisiplinanRecord,
  KelasRecord,
  MataPelajaranRecord,
  MonitoringLiburanResponse,
  NilaiRecord,
  PemantauanPulangSummary,
  PengumumanRecord,
  PerizinanRecord,
  SantriRecord,
  StaffRecord,
  TagihanRecord,
  UserAccount,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { formatDateId, formatDateTimeId, formatRupiah } from '../lib/format';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { PerizinanSecurityModule } from '../components/security/PerizinanSecurityModule';
import { PemantauanSantriPulangModule } from '../components/pemantauan/PemantauanSantriPulangModule';
import { MonitoringLiburanModule } from '../components/liburan/MonitoringLiburanModule';
import { ManajemenAkunModule } from '../components/admin/ManajemenAkunModule';
import { LaporanJadwalTerpaduModule } from '../components/reports/LaporanJadwalTerpaduModule';
import { PsbRegistrationModule } from '../components/psb/PsbRegistrationModule';
import {
  KelasAsramaManager,
  type MasterManagerTab,
} from '../components/master/KelasAsramaManager';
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

export function PengurusPortal({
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
  const [selectedKomplek, setSelectedKomplek] = useState<'Putra' | 'Putri' | 'Semua'>(() =>
    resolveUserKomplek(user)
  );
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const [santri, setSantri] = useState<SantriRecord[]>([]);
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [kelas, setKelas] = useState<KelasRecord[]>([]);
  const [daerahAsrama, setDaerahAsrama] = useState<DaerahAsramaRecord[]>([]);
  const [kamarAsrama, setKamarAsrama] = useState<KamarAsramaRecord[]>([]);
  const [jenjangList, setJenjangList] = useState<JenjangRecord[]>([]);
  const [mataPelajaranList, setMataPelajaranList] = useState<MataPelajaranRecord[]>([]);
  const [jadwalPelajaranList, setJadwalPelajaranList] = useState<JadwalPelajaranItem[]>([]);
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>([]);
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>([]);
  const [tagihan, setTagihan] = useState<TagihanRecord[]>([]);
  const [kas, setKas] = useState<KasRecord[]>([]);
  const [jadwalHarian, setJadwalHarian] = useState<JadwalHarianItem[]>([]);
  const [absensi, setAbsensi] = useState<AbsensiRecord[]>([]);
  const [nilai, setNilai] = useState<NilaiRecord[]>([]);
  const [pengumuman, setPengumuman] = useState<PengumumanRecord[]>([]);
  const [pemantauanPulang, setPemantauanPulang] = useState<PemantauanPulangSummary | null>(null);
  const [liburanData, setLiburanData] = useState<MonitoringLiburanResponse | null>(null);
  const [selectedLiburanDate, setSelectedLiburanDate] = useState('');
  const [accounts, setAccounts] = useState<AdminAccountView[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [overviewStats, setOverviewStats] = useState<{
    persentaseHadir: number;
    rataNilai: number;
  }>({ persentaseHadir: 0, rataNilai: 0 });

  // Search & filters
  const [santriSearch, setSantriSearch] = useState('');
  const [adminTab, setAdminTab] = useState<'santri' | 'staf' | 'wali' | 'kelas_kamar'>('santri');
  const [masterInitialTab, setMasterInitialTab] = useState<MasterManagerTab>('kelas');

  // Kedisiplinan Modal
  const [disiplinModal, setDisiplinModal] = useState(false);
  const [dspSantriId, setDspSantriId] = useState('');
  const [dspJenis, setDspJenis] = useState<'apresiasi' | 'pelanggaran'>('apresiasi');
  const [dspKategori, setDspKategori] = useState('');
  const [dspPoin, setDspPoin] = useState(5);
  const [dspKet, setDspKet] = useState('');

  // Keuangan Modal (Tagihan & Kas)
  const [tagihanModal, setTagihanModal] = useState(false);
  const [tghSantriId, setTghSantriId] = useState('');
  const [tghPeriode, setTghPeriode] = useState('Januari 2027');
  const [tghNominal, setTghNominal] = useState(1650000);

  const [kasModal, setKasModal] = useState(false);
  const [kasJenis, setKasJenis] = useState<'pemasukan' | 'pengeluaran'>('pemasukan');
  const [kasKategori, setKasKategori] = useState('');
  const [kasNominal, setKasNominal] = useState(500000);
  const [kasKet, setKasKet] = useState('');

  // Pengumuman Modal
  const [pgmModal, setPgmModal] = useState(false);
  const [pgmJudul, setPgmJudul] = useState('');
  const [pgmKategori, setPgmKategori] =
    useState<PengumumanRecord['kategori']>('Keamanan');
  const [pgmPrioritas, setPgmPrioritas] = useState<'normal' | 'penting'>('normal');
  const [pgmIsi, setPgmIsi] = useState('');

  const [saving, setSaving] = useState(false);

  const reloadLiburan = useCallback(async (tgl?: string) => {
    const query = tgl ? `?tanggal=${encodeURIComponent(tgl)}` : '';
    const [lib, pem] = await Promise.all([
      apiRequest<MonitoringLiburanResponse>(`/api/liburan/monitoring${query}`),
      apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang'),
    ]);
    setLiburanData(lib);
    setSelectedLiburanDate(lib.tanggalTerpilih);
    setPemantauanPulang(pem);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [
        snt,
        stf,
        kls,
        asramaRes,
        izn,
        dsp,
        keu,
        pgm,
        pem,
        lib,
        acc,
        aud,
        ov,
        jhr,
        abs,
        nil,
        jnj,
        mpl,
        jpl,
      ] = await Promise.all([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: StaffRecord[] }>('/api/staff'),
        apiRequest<{ data: KelasRecord[] }>('/api/kelas'),
        apiRequest<{ daerah: DaerahAsramaRecord[]; kamar: KamarAsramaRecord[] }>(
          '/api/asrama-kamar'
        ),
        apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
        apiRequest<{ tagihan: TagihanRecord[]; kas: KasRecord[] }>('/api/keuangan'),
        apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman'),
        apiRequest<PemantauanPulangSummary>('/api/pemantauan-pulang'),
        apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring'),
        apiRequest<{ data: AdminAccountView[] }>('/api/admin/accounts'),
        apiRequest<{ data: AuditLogRecord[] }>('/api/admin/audit-logs'),
        apiRequest<{ metrics: { persentaseHadir: number; rataNilai: number } }>('/api/overview'),
        apiRequest<{ data: JadwalHarianItem[] }>('/api/jadwal-harian'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ data: JenjangRecord[] }>('/api/jenjang'),
        apiRequest<{ data: MataPelajaranRecord[] }>('/api/mata-pelajaran'),
        apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran'),
      ]);
      setSantri(snt.data);
      setStaff(stf.data);
      setKelas(kls.data);
      setDaerahAsrama(asramaRes.daerah ?? []);
      setKamarAsrama(asramaRes.kamar ?? []);
      setJenjangList(jnj.data ?? []);
      setMataPelajaranList(mpl.data ?? []);
      setJadwalPelajaranList(jpl.data ?? []);
      setPerizinan(izn.data);
      setKedisiplinan(dsp.data);
      setTagihan(keu.tagihan);
      setKas(keu.kas);
      setPengumuman(pgm.data);
      setPemantauanPulang(pem);
      setLiburanData(lib);
      setSelectedLiburanDate(lib.tanggalTerpilih);
      setAccounts(acc.data);
      setAuditLogs(aud.data);
      setOverviewStats({
        persentaseHadir: ov.metrics.persentaseHadir,
        rataNilai: ov.metrics.rataNilai,
      });
      setJadwalHarian(jhr.data);
      setAbsensi(abs.data);
      setNilai(nil.data);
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

  const scopedTagihan = useMemo(() => {
    if (selectedKomplek === 'Semua') return tagihan;
    return tagihan.filter((t) => scopedSantriIds.has(t.santriId));
  }, [tagihan, scopedSantriIds, selectedKomplek]);

  const waitingIzinCount = scopedPerizinan.filter(
    (p) => p.status === 'menunggu_persetujuan' || p.status === 'sedang_keluar'
  ).length;
  const waitingPayCount = scopedTagihan.filter((t) => t.status === 'menunggu_verifikasi').length;
  const pendingActivationCount = accounts.filter((a) => !a.isActivated).length;

  const navItems: NavItem[] = [
    { id: 'ringkasan', label: 'Ringkasan Operasional', icon: LayoutDashboard },
    {
      id: 'pemantauan_pulang',
      label: 'Pemantauan Santri Pulang',
      icon: Home,
      badgeCount: pemantauanPulang?.belumKembaliSesuaiJadwal ?? 0,
    },
    {
      id: 'mode_liburan',
      label: 'Mode Liburan & Kegiatan',
      icon: CalendarRange,
      badgeCount:
        liburanData?.config.statusEfektif === 'aktif'
          ? liburanData.ringkasan.santriBelumMengisi
          : 0,
    },
    {
      id: 'perizinan',
      label: 'Perizinan & Gerbang',
      icon: DoorOpen,
      badgeCount: waitingIzinCount,
    },
    { id: 'santri', label: 'Administrasi Data', icon: Users },
    { id: 'psb', label: 'Pendaftaran Santri Baru', icon: UserPlus },
    { id: 'keamanan', label: 'Keamanan & Disiplin', icon: Shield },
    {
      id: 'keuangan',
      label: 'Pengelolaan Keuangan',
      icon: Wallet,
      badgeCount: waitingPayCount,
    },
    {
      id: 'manajemen_akun',
      label: 'Manajemen Akun & Audit',
      icon: KeyRound,
      badgeCount: pendingActivationCount,
    },
    { id: 'laporan_jadwal', label: 'Laporan & Jadwal Harian', icon: FileSpreadsheet },
    { id: 'pengumuman', label: 'Pengumuman Pesantren', icon: Bell },
  ];

  const filteredSantri = useMemo(() => {
    const q = santriSearch.trim().toLowerCase();
    if (!q) return scopedSantri;
    return scopedSantri.filter(
      (s) =>
        s.nama.toLowerCase().includes(q) ||
        s.nis.includes(q) ||
        s.asrama.toLowerCase().includes(q) ||
        s.qrCodeToken.toLowerCase().includes(q)
    );
  }, [scopedSantri, santriSearch]);

  const handleActivateSantri = async (id: string, status: SantriRecord['status']) => {
    await apiRequest(`/api/santri/${id}`, {
      method: 'PATCH',
      body: { status },
    });
    await loadData();
    setNotice('Status administrasi santri berhasil diperbarui.');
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
    ustadzNama: string;
    jadwal: string;
    ruang: string;
    kapasitas: number;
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
      ustadzNama: string;
      jadwal: string;
      ruang: string;
      kapasitas: number;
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
    namaPelajaran: string;
    kitab: string;
    kategori: MataPelajaranRecord['kategori'];
    jenjangNama?: string;
    aktif: boolean;
  }) => {
    await apiRequest('/api/mata-pelajaran', { method: 'POST', body: payload });
    await loadData();
    setNotice(`Kitab & Materi "${payload.namaPelajaran}" berhasil ditambahkan.`);
  };

  const handleUpdateMapel = async (
    id: string,
    payload: {
      namaPelajaran: string;
      kitab: string;
      kategori: MataPelajaranRecord['kategori'];
      jenjangNama?: string;
      aktif: boolean;
    }
  ) => {
    await apiRequest(`/api/mata-pelajaran/${id}`, { method: 'PUT', body: payload });
    await loadData();
    setNotice('Data Kitab & Materi berhasil diperbarui.');
  };

  const handleDeleteMapel = async (id: string) => {
    await apiRequest(`/api/mata-pelajaran/${id}`, { method: 'DELETE' });
    await loadData();
    setNotice('Data Kitab & Materi berhasil dihapus.');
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
          poin: Number(dspPoin),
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
    await apiRequest(`/api/keuangan/tagihan/${tagihanId}/pay`, {
      method: 'POST',
      body: { catatan: `Diverifikasi lunas oleh ${user.nama}.` },
    });
    await loadData();
    setNotice('Tagihan disahkan lunas dan otomatis tercatat pada pemasukan kas pesantren.');
  };

  const handleCreateTagihan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/keuangan/tagihan', {
        method: 'POST',
        body: {
          santriId: tghSantriId || santri[0]?.id,
          periode: tghPeriode,
          nominal: Number(tghNominal),
        },
      });
      setTagihanModal(false);
      await loadData();
      setNotice('Tagihan syahriah baru berhasil diterbitkan.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateKas = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/keuangan/kas', {
        method: 'POST',
        body: {
          jenis: kasJenis,
          kategori: kasKategori,
          nominal: Number(kasNominal),
          keterangan: kasKet,
        },
      });
      setKasModal(false);
      setKasKategori('');
      setKasKet('');
      await loadData();
      setNotice('Transaksi arus kas berhasil dicatat.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreatePengumuman = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/pengumuman', {
        method: 'POST',
        body: {
          judul: pgmJudul,
          kategori: pgmKategori,
          prioritas: pgmPrioritas,
          isi: pgmIsi,
          targetPeran: 'semua',
        },
      });
      setPgmModal(false);
      setPgmJudul('');
      setPgmIsi('');
      await loadData();
      setNotice('Pengumuman resmi telah dipublikasikan ke seluruh portal warga pesantren.');
    } finally {
      setSaving(false);
    }
  };

  const totalMasuk = kas
    .filter((k) => k.jenis === 'pemasukan')
    .reduce((a, b) => a + b.nominal, 0);
  const totalKeluar = kas
    .filter((k) => k.jenis === 'pengeluaran')
    .reduce((a, b) => a + b.nominal, 0);

  return (
    <PortalShell
      user={user}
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
        <div className="mb-6 p-3.5 rounded-lg bg-[#E5F3EC] border border-[#BBDCC9] text-xs font-medium text-[#0C3B2E]">
          {notice}
        </div>
      )}
      {errorNotice && (
        <div
          role="alert"
          className="mb-6 p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#991B1B]"
        >
          {errorNotice}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <>
          {/* RINGKASAN OPERASIONAL */}
          {section === 'ringkasan' && (
            <div className="space-y-6">
              <PageHeader
                title="Ringkasan Operasional Pengurus"
                subtitle="Pusat kendali administrasi santri, keamanan gerbang, keuangan syahriah, dan publikasi informasi."
                action={
                  <button
                    type="button"
                    onClick={() => setSection('perizinan')}
                    className="px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Buka Pos Verifikasi Perizinan
                  </button>
                }
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <SantriCountDrilldownCard
                  user={user}
                  santriList={santri}
                  activeKomplek={selectedKomplek}
                  onChangeKomplek={setSelectedKomplek}
                />
                <MetricTile
                  label="Izin Aktif & Antrean"
                  value={waitingIzinCount}
                  detail={`${scopedPerizinan.filter((p) => p.status === 'sedang_keluar').length} sedang di luar pesantren`}
                  accent="gold"
                />
                <MetricTile
                  label="Kehadiran & Pendidikan"
                  value={`${overviewStats.persentaseHadir}%`}
                  detail={`Rata-rata nilai ${overviewStats.rataNilai} · ${kedisiplinan.length} log disiplin`}
                  accent="emerald"
                />
                <MetricTile
                  label="Saldo Kas Operasional"
                  value={formatRupiah(totalMasuk - totalKeluar)}
                  detail={`${waitingPayCount} bayar menunggu cek · ${scopedTagihan.filter((t) => t.status === 'belum_bayar').length} tunggakan`}
                  accent="emerald"
                />
              </div>

              {pemantauanPulang && (
                <DataPanel
                  title="Pemantauan Keberadaan Santri & Mode Liburan"
                  subtitle={
                    liburanData?.config.statusEfektif === 'aktif'
                      ? `${liburanData.config.namaPeriode} aktif (${liburanData.ringkasan.santriSudahMengisi}/${liburanData.ringkasan.totalSantriLiburan} santri telah mengisi laporan hari ini)`
                      : 'Ringkasan langsung keberadaan santri di Pondok Pesantren Al-Hikam Kemayoran dan status izin keluar.'
                  }
                  action={
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSection('pemantauan_pulang')}
                        className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer whitespace-nowrap"
                      >
                        Tabel Santri Pulang →
                      </button>
                      <button
                        type="button"
                        onClick={() => setSection('mode_liburan')}
                        className="px-3 py-1.5 rounded-md bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Kelola Mode Liburan
                      </button>
                    </div>
                  }
                >
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {[
                      { label: 'Total Santri', value: pemantauanPulang.totalSantri, tone: 'text-[#0C3B2E]' },
                      { label: 'Di Pondok', value: pemantauanPulang.diPesantren, tone: 'text-[#157347]' },
                      { label: 'Sedang Pulang', value: pemantauanPulang.sedangPulang, tone: 'text-[#0C3B2E]' },
                      { label: 'Izin Keluar', value: pemantauanPulang.izinKeluar, tone: 'text-[#9A721A]' },
                      {
                        label: 'Terlambat Kembali',
                        value: pemantauanPulang.belumKembaliSesuaiJadwal,
                        tone:
                          pemantauanPulang.belumKembaliSesuaiJadwal > 0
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

                  {pemantauanPulang.daftar.length > 0 && (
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
                          {pemantauanPulang.daftar.slice(0, 4).map((row) => (
                            <tr key={`dash-${row.santriId}-${row.kodeIzin ?? 'lib'}`}>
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

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <DataPanel
                  title="Tindakan Cepat Pengurus"
                  subtitle="Akses langsung ke modul operasional prioritas harian."
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      {
                        label: 'Pemantauan Santri Pulang',
                        desc: `${pemantauanPulang?.sedangPulang ?? 0} pulang · ${pemantauanPulang?.belumKembaliSesuaiJadwal ?? 0} lewat jadwal`,
                        target: 'pemantauan_pulang',
                      },
                      {
                        label: 'Laporan & Jadwal Harian',
                        desc: 'Ekspor Excel/PDF & kelola jadwal kegiatan',
                        target: 'laporan_jadwal',
                      },
                      {
                        label: 'Pos Verifikasi 3 Metode',
                        desc: 'Check-out & check-in gerbang',
                        target: 'perizinan',
                      },
                      {
                        label: 'Verifikasi Pembayaran SPP',
                        desc: `${waitingPayCount} transfer menunggu cek`,
                        target: 'keuangan',
                      },
                    ].map((btn) => (
                      <button
                        key={btn.target}
                        type="button"
                        onClick={() => setSection(btn.target)}
                        className="p-4 text-left rounded-lg border border-[#DCE5E0] hover:border-[#0C3B2E] hover:bg-[#F3FAF6] transition-colors cursor-pointer"
                      >
                        <div className="font-display text-sm font-bold text-[#0C3B2E]">
                          {btn.label}
                        </div>
                        <div className="text-xs text-[#597067] mt-0.5">{btn.desc}</div>
                      </button>
                    ))}
                  </div>
                </DataPanel>

                <DataPanel title="Catatan Kedisiplinan Terbaru" noPadding>
                  <div className="divide-y divide-[#EBF1EE] text-xs">
                    {kedisiplinan.slice(0, 4).map((d) => (
                      <div
                        key={d.id}
                        className="px-5 py-3.5 flex items-center justify-between gap-4"
                      >
                        <div>
                          <div className="font-semibold text-[#0C3B2E]">
                            {d.namaSantri} · {d.kategori}
                          </div>
                          <div className="text-[#4C635A] mt-0.5">{d.keterangan}</div>
                        </div>
                        <span
                          className={`font-mono font-bold tabular-nums shrink-0 ${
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
            </div>
          )}

          {/* PEMANTAUAN SANTRI PULANG */}
          {section === 'pemantauan_pulang' && pemantauanPulang && (
            <div className="space-y-6">
              <PageHeader
                title="Dashboard Pemantauan Santri Pulang"
                subtitle="Pantau keberadaan santri di Pondok Pesantren Al-Hikam Kemayoran, santri sedang pulang, izin keluar, dan keterlambatan kembali."
                action={
                  <button
                    type="button"
                    onClick={() => setSection('perizinan')}
                    className="px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Kelola Verifikasi Gerbang
                  </button>
                }
              />
              <PemantauanSantriPulangModule data={pemantauanPulang} />
            </div>
          )}

          {/* MODE LIBURAN & MONITORING KEGIATAN SANTRI DI RUMAH */}
          {section === 'mode_liburan' && liburanData && (
            <div className="space-y-6">
              <PageHeader
                title="Mode Liburan & Kegiatan Santri di Rumah"
                subtitle="Aktifkan masa liburan resmi, tetapkan kelompok santri, atur daftar kegiatan harian, dan pantau laporan seluruh santri."
              />
              <MonitoringLiburanModule
                data={liburanData}
                santriAll={santri}
                canManage={true}
                selectedDate={selectedLiburanDate || liburanData.tanggalTerpilih}
                onChangeDate={(tgl) => {
                  setSelectedLiburanDate(tgl);
                  void reloadLiburan(tgl);
                }}
                onReload={reloadLiburan}
              />
            </div>
          )}

          {/* PERIZINAN KELUAR & KEMBALI (3 METODE VERIFIKASI) */}
          {section === 'perizinan' && (
            <div className="space-y-6">
              <PageHeader
                title="Perizinan Keluar & Kembali (3 Metode Verifikasi)"
                subtitle="Verifikasi gerbang melalui QR Code, simulasi Face Recognition non-biometrik, atau Verifikasi Manual Petugas dengan alasan dan pencatatan keterlambatan."
              />
              <PerizinanSecurityModule
                user={user}
                perizinanList={scopedPerizinan}
                santriList={scopedSantri}
                canVerify={true}
                onReload={loadData}
              />
            </div>
          )}

          {/* ADMINISTRASI DATA TERPADU (SANTRI, STAF, WALI, KELAS & KAMAR) */}
          {section === 'santri' && (
            <div className="space-y-6">
              <PageHeader
                title="Administrasi Data Pesantren"
                subtitle="Data induk santri, asatidz & pengurus, wali santri, serta kelas & kamar terhubung dalam satu sumber data."
                action={
                  <button
                    type="button"
                    onClick={() => setSection('psb')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <UserPlus className="w-3.5 h-3.5 text-[#E3BA54]" />
                    <span>Daftarkan Santri Baru</span>
                  </button>
                }
              />

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] rounded-lg gap-1 self-start">
                  {(
                    [
                      { id: 'santri', label: `Data Santri (${scopedSantri.length})` },
                      { id: 'staf', label: `Asatidz & Pengurus (${staff.length})` },
                      {
                        id: 'wali',
                        label: `Data Wali (${accounts.filter((a) => a.role === 'wali_santri').length})`,
                      },
                      {
                        id: 'kelas_kamar',
                        label: `Master Akademik & Asrama (${kelas.length} / ${daerahAsrama.length})`,
                      },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setAdminTab(t.id)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                        adminTab === t.id
                          ? 'bg-white text-[#0C3B2E] shadow-xs'
                          : 'text-[#526B61] hover:text-[#0C3B2E]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {adminTab === 'santri' && (
                  <div className="relative w-full sm:w-72">
                    <Search className="w-4 h-4 text-[#647D73] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={santriSearch}
                      onChange={(e) => setSantriSearch(e.target.value)}
                      placeholder="Cari nama, NIS, asrama, atau token QR..."
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBD7D1] bg-white"
                    />
                  </div>
                )}
              </div>

              {adminTab === 'santri' && (
                <DataPanel noPadding>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Santri &amp; NIS</th>
                          <th className="py-3 px-4">Asrama &amp; Jenjang</th>
                          <th className="py-3 px-4">Token QR Kartu</th>
                          <th className="py-3 px-4">Wali Santri</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] text-xs">
                        {filteredSantri.map((s) => (
                          <tr key={s.id} className="hover:bg-[#FAFDFB]">
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-[#0C3B2E]">{s.nama}</div>
                              <div className="font-mono text-[11px] text-[#647D73]">
                                NIS {s.nis} · {s.jenisKelamin}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div>
                                {s.asrama} · Kamar {s.kamar}
                              </div>
                              <div className="text-[11px] text-[#597067]">
                                {s.jenjang} · {s.namaKelas}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-[11px] text-[#0C3B2E]">
                              {s.qrCodeToken}
                            </td>
                            <td className="py-3.5 px-4">
                              <div>{s.namaWali}</div>
                              <div className="text-[11px] text-[#647D73]">{s.kontakWali}</div>
                            </td>
                            <td className="py-3.5 px-4">
                              <StatusIndicator
                                label={
                                  s.status === 'aktif'
                                    ? 'Aktif'
                                    : s.status === 'pendaftar_baru'
                                    ? 'Pendaftar PSB'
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
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              {s.status === 'pendaftar_baru' ? (
                                <button
                                  type="button"
                                  onClick={() => handleActivateSantri(s.id, 'aktif')}
                                  className="px-2.5 py-1.5 rounded-md bg-[#0C3B2E] text-white text-[11px] font-semibold hover:bg-[#134E3D] cursor-pointer"
                                >
                                  Sahkan Aktif
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleActivateSantri(
                                      s.id,
                                      s.status === 'aktif' ? 'cuti' : 'aktif'
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-md border border-[#CBD7D1] text-[#4C635A] text-[11px] font-medium hover:bg-[#F3FAF6] cursor-pointer"
                                >
                                  {s.status === 'aktif' ? 'Tandai Cuti' : 'Aktifkan'}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              )}

              {adminTab === 'staf' && (
                <DataPanel title="Data Asatidz, Pengurus & Dewan Pengasuh" noPadding>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Nama &amp; NIP</th>
                          <th className="py-3 px-4">Kategori &amp; Jabatan</th>
                          <th className="py-3 px-4">Bidang / Kelas Diampu</th>
                          <th className="py-3 px-4">Status Kehadiran</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE]">
                        {staff.map((st) => (
                          <tr key={st.id}>
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-[#0C3B2E]">{st.nama}</div>
                              <div className="font-mono text-[11px] text-[#647D73]">{st.nip}</div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="font-medium text-[#14241E]">{st.jabatan}</div>
                              <div className="text-[11px] uppercase text-[#647D73]">
                                {st.kategori}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-[#4C635A]">
                              <div>{st.bidang}</div>
                              {st.kelasDiampu && (
                                <div className="text-[11px] text-[#647D73]">{st.kelasDiampu}</div>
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
                                tone={st.statusKehadiran === 'hadir' ? 'success' : 'info'}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </DataPanel>
              )}

              {adminTab === 'wali' && (
                <DataPanel
                  title="Data Wali Santri Terhubung Resmi"
                  subtitle="Kelola tautan Ayah/Ibu dan kode aktivasi pada menu Manajemen Akun & Audit."
                  action={
                    <button
                      type="button"
                      onClick={() => setSection('manajemen_akun')}
                      className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
                    >
                      Kelola Tautan &amp; Akun →
                    </button>
                  }
                  noPadding
                >
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Nama Wali &amp; ID</th>
                          <th className="py-3 px-4">Hubungan</th>
                          <th className="py-3 px-4">Santri Terhubung</th>
                          <th className="py-3 px-4">Status Akun</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE]">
                        {accounts
                          .filter((a) => a.role === 'wali_santri')
                          .map((w) => (
                            <tr key={w.id}>
                              <td className="py-3.5 px-4">
                                <div className="font-semibold text-[#0C3B2E]">{w.nama}</div>
                                <div className="font-mono text-[11px] text-[#647D73]">
                                  {w.kodeIdentitas}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 text-[#14241E]">
                                {w.hubunganWali ?? 'Wali'}
                              </td>
                              <td className="py-3.5 px-4 text-[#4C635A]">
                                {(w.anakIds ?? [])
                                  .map((cid) => santri.find((s) => s.id === cid)?.nama ?? cid)
                                  .join(', ')}
                              </td>
                              <td className="py-3.5 px-4">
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
                <KelasAsramaManager
                  initialTab={masterInitialTab}
                  kelasList={kelas}
                  daerahList={daerahAsrama}
                  kamarList={kamarAsrama}
                  santriList={santri}
                  jenjangList={jenjangList}
                  mataPelajaranList={mataPelajaranList}
                  jadwalPelajaranList={jadwalPelajaranList}
                  canManage={true}
                  onCreateKelas={handleCreateKelas}
                  onUpdateKelas={handleUpdateKelas}
                  onDeleteKelas={handleDeleteKelas}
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
                  onCreateJadwal={handleCreateJadwal}
                  onUpdateJadwal={handleUpdateJadwal}
                  onDeleteJadwal={handleDeleteJadwal}
                />
              )}
            </div>
          )}

          {/* PENDAFTARAN SANTRI BARU (PSB 2 KOLOM LENGKAP) */}
          {section === 'psb' && (
            <div className="space-y-6">
              <PageHeader
                title="Pendaftaran Santri Baru (PSB)"
                subtitle="Formulir penerimaan santri baru lengkap (penempatan kelas/halaqah, daerah/asrama, kamar, wilayah administrasi berjenjang, serta biodata orang tua/wali)."
              />

              <PsbRegistrationModule
                santriList={scopedSantri}
                kelasList={kelas}
                daerahList={daerahAsrama}
                kamarList={kamarAsrama}
                jenjangList={jenjangList}
                canManage={true}
                onCreateSantri={handleCreateSantriPsb}
                onUpdateSantriStatus={handleActivateSantri}
                onOpenMasterSetup={(tab) => {
                  setMasterInitialTab(tab);
                  setAdminTab('kelas_kamar');
                  setSection('santri');
                }}
              />
            </div>
          )}

          {/* KEAMANAN & KEDISIPLINAN */}
          {section === 'keamanan' && (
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
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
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
                  <div className="divide-y divide-[#EBF1EE] text-xs">
                    {kedisiplinan.map((d) => (
                      <div
                        key={d.id}
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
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
            </div>
          )}

          {/* PENGELOLAAN KEUANGAN */}
          {section === 'keuangan' && (
            <div className="space-y-6">
              <PageHeader
                title={`Pengelolaan Keuangan Pesantren (${selectedKomplek})`}
                subtitle="Verifikasi pembayaran syahriah santri, penerbitan tagihan baru, dan pencatatan kas operasional."
                action={
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setTghSantriId(scopedSantri[0]?.id ?? santri[0]?.id ?? '');
                        setTagihanModal(true);
                      }}
                      className="px-3.5 py-2 rounded-lg border border-[#0C3B2E] text-[#0C3B2E] hover:bg-[#F3FAF6] text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      + Tagihan SPP
                    </button>
                    <button
                      type="button"
                      onClick={() => setKasModal(true)}
                      className="px-3.5 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      + Catat Kas
                    </button>
                  </div>
                }
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <MetricTile
                  label="Pemasukan Tercatat"
                  value={formatRupiah(totalMasuk)}
                  accent="emerald"
                />
                <MetricTile
                  label="Pengeluaran Tercatat"
                  value={formatRupiah(totalKeluar)}
                />
                <MetricTile
                  label="Saldo Kas Saat Ini"
                  value={formatRupiah(totalMasuk - totalKeluar)}
                  accent="gold"
                />
                <MetricTile
                  label={`Tunggakan SPP (${selectedKomplek})`}
                  value={formatRupiah(
                    scopedTagihan
                      .filter((t) => t.status === 'belum_bayar')
                      .reduce((a, b) => a + b.nominal, 0)
                  )}
                  detail={`${scopedTagihan.filter((t) => t.status === 'belum_bayar').length} tagihan belum lunas`}
                  accent={
                    scopedTagihan.some((t) => t.status === 'belum_bayar') ? 'danger' : 'emerald'
                  }
                />
              </div>

              <DataPanel title="Tagihan Syahriah, Tunggakan & Verifikasi Pembayaran" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Santri &amp; Kode</th>
                        <th className="py-3 px-4">Periode</th>
                        <th className="py-3 px-4 text-right">Nominal</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Verifikasi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {scopedTagihan.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#0C3B2E]">{t.namaSantri}</div>
                            <div className="font-mono text-[11px] text-[#647D73]">
                              {t.kodeTagihan}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div>{t.periode}</div>
                            <div className="text-[11px] text-[#597067]">
                              Jatuh tempo {formatDateId(t.jatuhTempo)}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums">
                            {formatRupiah(t.nominal)}
                          </td>
                          <td className="py-3.5 px-4">
                            <StatusIndicator
                              label={
                                t.status === 'lunas'
                                  ? 'Lunas'
                                  : t.status === 'menunggu_verifikasi'
                                  ? 'Menunggu Verifikasi'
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
                            {t.catatan && (
                              <div className="text-[11px] text-[#597067] mt-0.5">{t.catatan}</div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {t.status !== 'lunas' ? (
                              <button
                                type="button"
                                onClick={() => handleVerifyPayment(t.id)}
                                className="px-3 py-1.5 rounded-md bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Sahkan Lunas
                              </button>
                            ) : (
                              <span className="text-[11px] text-[#647D73]">
                                {formatDateId(t.tanggalBayar)}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>

              <DataPanel title="Riwayat Mutasi Kas Operasional" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Tanggal</th>
                        <th className="py-3 px-4">Kategori &amp; Keterangan</th>
                        <th className="py-3 px-4">Dicatat Oleh</th>
                        <th className="py-3 px-4 text-right">Nominal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE]">
                      {kas.map((k) => (
                        <tr key={k.id}>
                          <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(k.tanggal)}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-[#14241E]">{k.kategori}</div>
                            <div className="text-[#597067]">{k.keterangan}</div>
                          </td>
                          <td className="py-3 px-4 text-[#4C635A]">{k.dicatatOleh}</td>
                          <td
                            className={`py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                              k.jenis === 'pemasukan' ? 'text-[#157347]' : 'text-[#B91C1C]'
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

          {/* MANAJEMEN AKUN & AUDIT LOG KEAMANAN */}
          {section === 'manajemen_akun' && (
            <div className="space-y-6">
              <PageHeader
                title="Manajemen Akun Pengguna & Audit Log Keamanan"
                subtitle="Kelola pembuatan akun, kode aktivasi santri dan wali, tautan resmi wali–anak, reset password, serta audit keamanan sistem."
              />
              <ManajemenAkunModule
                currentUser={user}
                accounts={accounts}
                auditLogs={auditLogs}
                santriList={santri}
                onReload={loadData}
              />
            </div>
          )}

          {/* LAPORAN TERPADU, EKSPOR EXCEL/PDF & JADWAL HARIAN */}
          {section === 'laporan_jadwal' && (
            <div className="space-y-6">
              <PageHeader
                title="Laporan Terpadu & Manajemen Jadwal Harian"
                subtitle={`Rekap keuangan, santri, perizinan (${selectedKomplek}), ekspor Excel/PDF, dan jadwal harian pesantren.`}
              />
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
                canEditJadwal={true}
                onReload={loadData}
              />
            </div>
          )}

          {/* PENGUMUMAN PESANTREN */}
          {section === 'pengumuman' && (
            <div className="space-y-6">
              <PageHeader
                title="Pengumuman Pesantren"
                subtitle="Publikasikan edaran resmi kepada Wali Santri, Santri, Asatidz, dan Pengasuh."
                action={
                  <button
                    type="button"
                    onClick={() => setPgmModal(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                    <span>Buat Pengumuman</span>
                  </button>
                }
              />

              <div className="space-y-4">
                {pengumuman.map((p) => (
                  <DataPanel key={p.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#597067] mb-1.5">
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
        </>
      )}

      {/* Modal Kedisiplinan */}
      <Modal
        open={disiplinModal}
        onClose={() => setDisiplinModal(false)}
        title="Catat Kedisiplinan / Apresiasi Santri"
      >
        <form onSubmit={handleCreateDisiplin} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">Santri</label>
            <select
              value={dspSantriId}
              onChange={(e) => setDspSantriId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
            >
              {scopedSantri.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nama} (Poin: {s.poinKedisiplinan})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Jenis</label>
              <select
                value={dspJenis}
                onChange={(e) => setDspJenis(e.target.value as 'apresiasi' | 'pelanggaran')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="apresiasi">Apresiasi (+ Poin)</option>
                <option value="pelanggaran">Pelanggaran (- Poin)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Bobot Poin
              </label>
              <input
                type="number"
                min={1}
                max={30}
                required
                value={dspPoin}
                onChange={(e) => setDspPoin(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">Kategori</label>
            <input
              type="text"
              required
              value={dspKategori}
              onChange={(e) => setDspKategori(e.target.value)}
              placeholder="Contoh: Ketertiban Asrama / Keteladanan Ibadah"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">Keterangan</label>
            <textarea
              rows={2}
              required
              value={dspKet}
              onChange={(e) => setDspKet(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDisiplinModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold cursor-pointer"
            >
              Simpan
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Tagihan SPP */}
      <Modal
        open={tagihanModal}
        onClose={() => setTagihanModal(false)}
        title="Terbitkan Tagihan Syahriah Baru"
      >
        <form onSubmit={handleCreateTagihan} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">Santri</label>
            <select
              value={tghSantriId}
              onChange={(e) => setTghSantriId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
            >
              {scopedSantri.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nama} — NIS {s.nis}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Periode</label>
              <input
                type="text"
                required
                value={tghPeriode}
                onChange={(e) => setTghPeriode(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Nominal (IDR)
              </label>
              <input
                type="number"
                min={50000}
                step={50000}
                required
                value={tghNominal}
                onChange={(e) => setTghNominal(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setTagihanModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold cursor-pointer"
            >
              Terbitkan
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Catat Kas */}
      <Modal
        open={kasModal}
        onClose={() => setKasModal(false)}
        title="Catat Transaksi Kas Pesantren"
      >
        <form onSubmit={handleCreateKas} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Jenis</label>
              <select
                value={kasJenis}
                onChange={(e) => setKasJenis(e.target.value as 'pemasukan' | 'pengeluaran')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="pemasukan">Pemasukan</option>
                <option value="pengeluaran">Pengeluaran</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Nominal (IDR)
              </label>
              <input
                type="number"
                min={1000}
                required
                value={kasNominal}
                onChange={(e) => setKasNominal(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">Kategori</label>
            <input
              type="text"
              required
              value={kasKategori}
              onChange={(e) => setKasKategori(e.target.value)}
              placeholder="Contoh: Operasional Dapur / Infaq Wakaf"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">Keterangan</label>
            <textarea
              rows={2}
              required
              value={kasKet}
              onChange={(e) => setKasKet(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setKasModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold cursor-pointer"
            >
              Simpan Transaksi
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Pengumuman */}
      <Modal
        open={pgmModal}
        onClose={() => setPgmModal(false)}
        title="Publikasikan Pengumuman Pesantren"
      >
        <form onSubmit={handleCreatePengumuman} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Judul Pengumuman
            </label>
            <input
              type="text"
              required
              value={pgmJudul}
              onChange={(e) => setPgmJudul(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Kategori</label>
              <select
                value={pgmKategori}
                onChange={(e) =>
                  setPgmKategori(e.target.value as PengumumanRecord['kategori'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="Keamanan">Keamanan</option>
                <option value="Akademik">Akademik</option>
                <option value="Keuangan">Keuangan</option>
                <option value="Kegiatan">Kegiatan</option>
                <option value="Kebijakan">Kebijakan</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">Prioritas</label>
              <select
                value={pgmPrioritas}
                onChange={(e) => setPgmPrioritas(e.target.value as 'normal' | 'penting')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="normal">Normal</option>
                <option value="penting">Penting</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Isi Pengumuman
            </label>
            <textarea
              rows={4}
              required
              value={pgmIsi}
              onChange={(e) => setPgmIsi(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPgmModal(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold cursor-pointer"
            >
              Publikasikan
            </button>
          </div>
        </form>
      </Modal>
    </PortalShell>
  );
}