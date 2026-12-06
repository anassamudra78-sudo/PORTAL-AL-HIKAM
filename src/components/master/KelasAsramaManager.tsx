import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Building2,
  CalendarClock,
  Check,
  DoorOpen,
  Edit3,
  GraduationCap,
  Layers,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  DaerahAsramaRecord,
  JadwalPelajaranItem,
  JenjangRecord,
  KamarAsramaRecord,
  KelasRecord,
  MataPelajaranRecord,
  SantriRecord,
} from '../../shared/types';

export type MasterManagerTab = 'kelas' | 'asrama' | 'jenjang' | 'mapel' | 'jadwal';

interface KelasAsramaManagerProps {
  initialTab?: MasterManagerTab;
  kelasList: KelasRecord[];
  daerahList: DaerahAsramaRecord[];
  kamarList: KamarAsramaRecord[];
  santriList: SantriRecord[];
  jenjangList?: JenjangRecord[];
  mataPelajaranList?: MataPelajaranRecord[];
  jadwalPelajaranList?: JadwalPelajaranItem[];
  canManage: boolean;
  onCreateKelas: (payload: {
    namaKelas: string;
    program: string;
    ustadzNama: string;
    jadwal: string;
    ruang: string;
    kapasitas: number;
  }) => Promise<void>;
  onUpdateKelas: (
    id: string,
    payload: {
      namaKelas: string;
      program: string;
      ustadzNama: string;
      jadwal: string;
      ruang: string;
      kapasitas: number;
    }
  ) => Promise<void>;
  onDeleteKelas: (id: string) => Promise<void>;
  onCreateDaerah: (payload: {
    namaDaerah: string;
    komplek: 'Putra' | 'Putri';
    pembinaDaerah: string;
  }) => Promise<void>;
  onUpdateDaerah: (
    id: string,
    payload: {
      namaDaerah: string;
      komplek: 'Putra' | 'Putri';
      pembinaDaerah: string;
    }
  ) => Promise<void>;
  onDeleteDaerah: (id: string) => Promise<void>;
  onCreateKamar: (payload: {
    daerahId: string;
    namaKamar: string;
    kapasitas: number;
  }) => Promise<void>;
  onUpdateKamar: (
    id: string,
    payload: {
      namaKamar: string;
      kapasitas: number;
    }
  ) => Promise<void>;
  onDeleteKamar: (id: string) => Promise<void>;
  onCreateJenjang?: (payload: {
    namaJenjang: string;
    kode: string;
    urutan: number;
    aktif: boolean;
  }) => Promise<void>;
  onUpdateJenjang?: (
    id: string,
    payload: {
      namaJenjang: string;
      kode: string;
      urutan: number;
      aktif: boolean;
    }
  ) => Promise<void>;
  onDeleteJenjang?: (id: string) => Promise<void>;
  onCreateMapel?: (payload: {
    namaPelajaran: string;
    kitab: string;
    kategori: MataPelajaranRecord['kategori'];
    jenjangNama?: string;
    aktif: boolean;
  }) => Promise<void>;
  onUpdateMapel?: (
    id: string,
    payload: {
      namaPelajaran: string;
      kitab: string;
      kategori: MataPelajaranRecord['kategori'];
      jenjangNama?: string;
      aktif: boolean;
    }
  ) => Promise<void>;
  onDeleteMapel?: (id: string) => Promise<void>;
  onCreateJadwal?: (payload: {
    hari: JadwalPelajaranItem['hari'];
    waktu: string;
    kelasId: string;
    mataPelajaran: string;
    kitab: string;
    ustadzNama: string;
    ruang: string;
    kategori: JadwalPelajaranItem['kategori'];
  }) => Promise<void>;
  onUpdateJadwal?: (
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
  ) => Promise<void>;
  onDeleteJadwal?: (id: string) => Promise<void>;
}

const HARI_LIST: JadwalPelajaranItem['hari'][] = [
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
];

const KATEGORI_MAPEL: MataPelajaranRecord['kategori'][] = [
  'Diniyah',
  'Tahfidz',
  'Kitab Kuning',
  'Umum',
];

export const KelasAsramaManager: React.FC<KelasAsramaManagerProps> = ({
  initialTab = 'kelas',
  kelasList,
  daerahList,
  kamarList,
  santriList,
  jenjangList = [],
  mataPelajaranList = [],
  jadwalPelajaranList = [],
  canManage,
  onCreateKelas,
  onUpdateKelas,
  onDeleteKelas,
  onCreateDaerah,
  onUpdateDaerah,
  onDeleteDaerah,
  onCreateKamar,
  onUpdateKamar,
  onDeleteKamar,
  onCreateJenjang,
  onUpdateJenjang,
  onDeleteJenjang,
  onCreateMapel,
  onUpdateMapel,
  onDeleteMapel,
  onCreateJadwal,
  onUpdateJadwal,
  onDeleteJadwal,
}) => {
  const [activeTab, setActiveTab] = useState<MasterManagerTab>(initialTab);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // ================= STATE FORM KELAS / HALAQAH =================
  const [namaKelas, setNamaKelas] = useState('');
  const [program, setProgram] = useState('Madrasah Diniyah');
  const [ustadzNama, setUstadzNama] = useState('');
  const [jadwal, setJadwal] = useState('Senin–Sabtu · Ba’da Subuh & Isya');
  const [ruang, setRuang] = useState('');
  const [kapasitasKelas, setKapasitasKelas] = useState(25);

  const [editingKelasId, setEditingKelasId] = useState<string | null>(null);
  const [editKelasData, setEditKelasData] = useState({
    namaKelas: '',
    program: '',
    ustadzNama: '',
    jadwal: '',
    ruang: '',
    kapasitas: 25,
  });

  // ================= STATE FORM DAERAH / ASRAMA =================
  const [namaDaerah, setNamaDaerah] = useState('');
  const [komplek, setKomplek] = useState<'Putra' | 'Putri'>('Putra');
  const [pembinaDaerah, setPembinaDaerah] = useState('');
  const [selectedDaerahId, setSelectedDaerahId] = useState<string>('');

  const [editingDaerahId, setEditingDaerahId] = useState<string | null>(null);
  const [editDaerahData, setEditDaerahData] = useState({
    namaDaerah: '',
    komplek: 'Putra' as 'Putra' | 'Putri',
    pembinaDaerah: '',
  });

  // ================= STATE FORM NAMA KAMAR =================
  const [namaKamar, setNamaKamar] = useState('');
  const [kapasitasKamar, setKapasitasKamar] = useState(12);

  const [editingKamarId, setEditingKamarId] = useState<string | null>(null);
  const [editKamarData, setEditKamarData] = useState({
    namaKamar: '',
    kapasitas: 12,
  });

  useEffect(() => {
    if (daerahList.length > 0 && !daerahList.some((d) => d.id === selectedDaerahId)) {
      setSelectedDaerahId(daerahList[0].id);
    } else if (daerahList.length === 0) {
      setSelectedDaerahId('');
    }
  }, [daerahList, selectedDaerahId]);

  const kamarForSelectedDaerah = useMemo(
    () => kamarList.filter((k) => k.daerahId === selectedDaerahId),
    [kamarList, selectedDaerahId]
  );

  // ================= STATE FORM JENJANG PENDIDIKAN =================
  const [namaJenjang, setNamaJenjang] = useState('');
  const [kodeJenjang, setKodeJenjang] = useState('');
  const [urutanJenjang, setUrutanJenjang] = useState(1);
  const [aktifJenjang, setAktifJenjang] = useState(true);
  const [editingJenjangId, setEditingJenjangId] = useState<string | null>(null);
  const [editJenjangData, setEditJenjangData] = useState({
    namaJenjang: '',
    kode: '',
    urutan: 1,
    aktif: true,
  });
  const [confirmDeleteJenjangId, setConfirmDeleteJenjangId] = useState<string | null>(null);

  useEffect(() => {
    setUrutanJenjang(jenjangList.length + 1);
  }, [jenjangList.length]);

  const sortedJenjang = useMemo(
    () => [...jenjangList].sort((a, b) => a.urutan - b.urutan),
    [jenjangList]
  );

  // ================= STATE FORM KITAB & MATA PELAJARAN =================
  const [namaPelajaran, setNamaPelajaran] = useState('');
  const [kitabRujukan, setKitabRujukan] = useState('');
  const [kategoriMapel, setKategoriMapel] = useState<MataPelajaranRecord['kategori']>('Diniyah');
  const [jenjangMapel, setJenjangMapel] = useState('');
  const [aktifMapel, setAktifMapel] = useState(true);
  const [editingMapelId, setEditingMapelId] = useState<string | null>(null);
  const [editMapelData, setEditMapelData] = useState<{
    namaPelajaran: string;
    kitab: string;
    kategori: MataPelajaranRecord['kategori'];
    jenjangNama: string;
    aktif: boolean;
  }>({
    namaPelajaran: '',
    kitab: '',
    kategori: 'Diniyah',
    jenjangNama: '',
    aktif: true,
  });
  const [confirmDeleteMapelId, setConfirmDeleteMapelId] = useState<string | null>(null);

  // ================= STATE FORM JADWAL PELAJARAN =================
  const [jadwalHari, setJadwalHari] = useState<JadwalPelajaranItem['hari']>('Senin');
  const [jadwalWaktu, setJadwalWaktu] = useState('07.30 – 09.00 WIB');
  const [jadwalKelasId, setJadwalKelasId] = useState('');
  const [jadwalMapelId, setJadwalMapelId] = useState('');
  const [jadwalMapelNama, setJadwalMapelNama] = useState('');
  const [jadwalKitab, setJadwalKitab] = useState('');
  const [jadwalKategori, setJadwalKategori] =
    useState<JadwalPelajaranItem['kategori']>('Diniyah');
  const [jadwalUstadz, setJadwalUstadz] = useState('');
  const [jadwalRuang, setJadwalRuang] = useState('');
  const [filterHariJadwal, setFilterHariJadwal] = useState<string>('Semua');

  const [editingJadwalId, setEditingJadwalId] = useState<string | null>(null);
  const [editJadwalData, setEditJadwalData] = useState<{
    hari: JadwalPelajaranItem['hari'];
    waktu: string;
    kelasId: string;
    mataPelajaran: string;
    kitab: string;
    ustadzNama: string;
    ruang: string;
    kategori: JadwalPelajaranItem['kategori'];
  }>({
    hari: 'Senin',
    waktu: '',
    kelasId: '',
    mataPelajaran: '',
    kitab: '',
    ustadzNama: '',
    ruang: '',
    kategori: 'Diniyah',
  });
  const [confirmDeleteJadwalId, setConfirmDeleteJadwalId] = useState<string | null>(null);

  useEffect(() => {
    if (kelasList.length > 0 && !kelasList.some((k) => k.id === jadwalKelasId)) {
      const first = kelasList[0];
      setJadwalKelasId(first.id);
      if (!jadwalUstadz) setJadwalUstadz(first.ustadzNama);
      if (!jadwalRuang) setJadwalRuang(first.ruang);
    } else if (kelasList.length === 0) {
      setJadwalKelasId('');
    }
  }, [kelasList, jadwalKelasId, jadwalUstadz, jadwalRuang]);

  const filteredJadwalList = useMemo(() => {
    const base =
      filterHariJadwal === 'Semua'
        ? jadwalPelajaranList
        : jadwalPelajaranList.filter((j) => j.hari === filterHariJadwal);
    return [...base].sort((a, b) => {
      const hariDiff = HARI_LIST.indexOf(a.hari) - HARI_LIST.indexOf(b.hari);
      if (hariDiff !== 0) return hariDiff;
      return a.waktu.localeCompare(b.waktu);
    });
  }, [jadwalPelajaranList, filterHariJadwal]);

  // ================= HANDLER KELAS =================
  const handleAddKelas = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!namaKelas.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateKelas({
        namaKelas: namaKelas.trim(),
        program: program.trim() || 'Madrasah Diniyah',
        ustadzNama: ustadzNama.trim(),
        jadwal: jadwal.trim(),
        ruang: ruang.trim() || 'Ruang Kelas Pondok',
        kapasitas: Number(kapasitasKelas) || 25,
      });
      setNamaKelas('');
      setUstadzNama('');
      setRuang('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah kelas.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditKelas = async (id: string) => {
    if (!editKelasData.namaKelas.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateKelas(id, editKelasData);
      setEditingKelasId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui kelas.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveKelas = async (id: string, label: string) => {
    if (!window.confirm(`Hapus kelas / halaqah "${label}"?`)) return;
    setErrorMsg(null);
    try {
      await onDeleteKelas(id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus kelas.');
    }
  };

  // ================= HANDLER DAERAH / ASRAMA =================
  const handleAddDaerah = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!namaDaerah.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateDaerah({
        namaDaerah: namaDaerah.trim(),
        komplek,
        pembinaDaerah: pembinaDaerah.trim(),
      });
      setNamaDaerah('');
      setPembinaDaerah('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah daerah/asrama.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditDaerah = async (id: string) => {
    if (!editDaerahData.namaDaerah.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateDaerah(id, editDaerahData);
      setEditingDaerahId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui daerah/asrama.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDaerah = async (id: string, label: string) => {
    if (!window.confirm(`Hapus Daerah/Asrama "${label}" beserta seluruh kamarnya?`)) return;
    setErrorMsg(null);
    try {
      await onDeleteDaerah(id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus daerah/asrama.');
    }
  };

  // ================= HANDLER NAMA KAMAR =================
  const handleAddKamar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDaerahId || !namaKamar.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateKamar({
        daerahId: selectedDaerahId,
        namaKamar: namaKamar.trim(),
        kapasitas: Number(kapasitasKamar) || 12,
      });
      setNamaKamar('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah kamar.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditKamar = async (id: string) => {
    if (!editKamarData.namaKamar.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateKamar(id, editKamarData);
      setEditingKamarId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui kamar.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveKamar = async (id: string, label: string) => {
    if (!window.confirm(`Hapus kamar "${label}"?`)) return;
    setErrorMsg(null);
    try {
      await onDeleteKamar(id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus kamar.');
    }
  };

  // ================= HANDLER JENJANG PENDIDIKAN =================
  const handleAddJenjang = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateJenjang || !namaJenjang.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateJenjang({
        namaJenjang: namaJenjang.trim(),
        kode: kodeJenjang.trim().toUpperCase(),
        urutan: Number(urutanJenjang) || jenjangList.length + 1,
        aktif: aktifJenjang,
      });
      setNamaJenjang('');
      setKodeJenjang('');
      setAktifJenjang(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah jenjang pendidikan.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditJenjang = async (id: string) => {
    if (!onUpdateJenjang || !editJenjangData.namaJenjang.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateJenjang(id, {
        ...editJenjangData,
        namaJenjang: editJenjangData.namaJenjang.trim(),
        kode: editJenjangData.kode.trim().toUpperCase(),
        urutan: Number(editJenjangData.urutan) || 1,
      });
      setEditingJenjangId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui jenjang pendidikan.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveJenjang = async (id: string) => {
    if (!onDeleteJenjang) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onDeleteJenjang(id);
      setConfirmDeleteJenjangId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus jenjang pendidikan.');
    } finally {
      setBusy(false);
    }
  };

  // ================= HANDLER KITAB & MATA PELAJARAN =================
  const handleAddMapel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateMapel || !namaPelajaran.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateMapel({
        namaPelajaran: namaPelajaran.trim(),
        kitab: kitabRujukan.trim() || 'Kitab Rujukan Pesantren',
        kategori: kategoriMapel,
        jenjangNama: jenjangMapel.trim() || undefined,
        aktif: aktifMapel,
      });
      setNamaPelajaran('');
      setKitabRujukan('');
      setJenjangMapel('');
      setAktifMapel(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah mata pelajaran / kitab.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditMapel = async (id: string) => {
    if (!onUpdateMapel || !editMapelData.namaPelajaran.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateMapel(id, {
        namaPelajaran: editMapelData.namaPelajaran.trim(),
        kitab: editMapelData.kitab.trim() || 'Kitab Rujukan Pesantren',
        kategori: editMapelData.kategori,
        jenjangNama: editMapelData.jenjangNama.trim() || undefined,
        aktif: editMapelData.aktif,
      });
      setEditingMapelId(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memperbarui mata pelajaran / kitab.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMapel = async (id: string) => {
    if (!onDeleteMapel) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onDeleteMapel(id);
      setConfirmDeleteMapelId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus mata pelajaran / kitab.');
    } finally {
      setBusy(false);
    }
  };

  // ================= HANDLER JADWAL PELAJARAN =================
  const handleSelectMasterMapelForJadwal = (mapelId: string) => {
    setJadwalMapelId(mapelId);
    const found = mataPelajaranList.find((m) => m.id === mapelId);
    if (found) {
      setJadwalMapelNama(found.namaPelajaran);
      setJadwalKitab(found.kitab);
      setJadwalKategori(found.kategori);
    }
  };

  const handleAddJadwal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateJadwal || !jadwalKelasId || !jadwalWaktu.trim() || !jadwalMapelNama.trim()) {
      setErrorMsg('Hari, waktu, kelas/halaqah, dan mata pelajaran wajib diisi.');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateJadwal({
        hari: jadwalHari,
        waktu: jadwalWaktu.trim(),
        kelasId: jadwalKelasId,
        mataPelajaran: jadwalMapelNama.trim(),
        kitab: jadwalKitab.trim() || '-',
        ustadzNama: jadwalUstadz.trim(),
        ruang: jadwalRuang.trim(),
        kategori: jadwalKategori,
      });
      setJadwalMapelId('');
      setJadwalMapelNama('');
      setJadwalKitab('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah jadwal pelajaran.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditJadwal = async (id: string) => {
    if (
      !onUpdateJadwal ||
      !editJadwalData.kelasId ||
      !editJadwalData.waktu.trim() ||
      !editJadwalData.mataPelajaran.trim()
    ) {
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateJadwal(id, {
        ...editJadwalData,
        waktu: editJadwalData.waktu.trim(),
        mataPelajaran: editJadwalData.mataPelajaran.trim(),
        kitab: editJadwalData.kitab.trim() || '-',
        ustadzNama: editJadwalData.ustadzNama.trim(),
        ruang: editJadwalData.ruang.trim(),
      });
      setEditingJadwalId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui jadwal pelajaran.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveJadwal = async (id: string) => {
    if (!onDeleteJadwal) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onDeleteJadwal(id);
      setConfirmDeleteJadwalId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus jadwal pelajaran.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Switcher Tab */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-5 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Master Data Akademik, Asrama & Jadwal Pesantren
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Kelola kelas/halaqah, daerah & kamar asrama, jenjang pendidikan, kitab/materi, dan jadwal pelajaran
          </p>
        </div>

        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 dark:bg-[#132B23] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('kelas')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'kelas'
                ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-[#E8C55A]'
            }`}
          >
            <GraduationCap className="h-4 w-4 text-[#D4AF37]" />
            Kelas & Halaqah ({kelasList.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('asrama')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'asrama'
                ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-[#E8C55A]'
            }`}
          >
            <Building2 className="h-4 w-4 text-[#D4AF37]" />
            Daerah & Kamar ({daerahList.length} / {kamarList.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('jenjang')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'jenjang'
                ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-[#E8C55A]'
            }`}
          >
            <Layers className="h-4 w-4 text-[#D4AF37]" />
            Jenjang Pendidikan ({jenjangList.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('mapel')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'mapel'
                ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-[#E8C55A]'
            }`}
          >
            <BookOpen className="h-4 w-4 text-[#D4AF37]" />
            Kitab & Materi ({mataPelajaranList.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('jadwal')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
              activeTab === 'jadwal'
                ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-[#E8C55A]'
            }`}
          >
            <CalendarClock className="h-4 w-4 text-[#D4AF37]" />
            Jadwal Pelajaran ({jadwalPelajaranList.length})
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: KELAS & HALAQAH                                                */}
      {/* ===================================================================== */}
      {activeTab === 'kelas' && (
        <div className="space-y-6">
          {canManage && (
            <form
              onSubmit={handleAddKelas}
              className="rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-sm"
            >
              <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                <Plus className="h-4 w-4" />
                Tambah Kelas / Halaqah Baru
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Kelas / Halaqah *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaKelas}
                    onChange={(e) => setNamaKelas(e.target.value)}
                    placeholder="Contoh: Halaqah Tahfidz Al-Jazari / Kelas VII-A"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Program
                  </label>
                  <select
                    value={program}
                    onChange={(e) => setProgram(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="Madrasah Diniyah">Madrasah Diniyah</option>
                    <option value="Tahfidz Al-Qur'an">Tahfidz Al-Qur'an</option>
                    <option value="Kajian Kitab Kuning">Kajian Kitab Kuning</option>
                    <option value="Pendidikan Formal">Pendidikan Formal</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Wali Kelas / Pengampu
                  </label>
                  <input
                    type="text"
                    value={ustadzNama}
                    onChange={(e) => setUstadzNama(e.target.value)}
                    placeholder="Nama Ustadz / Ustadzah"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Ruang / Lokasi
                  </label>
                  <input
                    type="text"
                    value={ruang}
                    onChange={(e) => setRuang(e.target.value)}
                    placeholder="Gedung Utama Lt. 2"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kapasitas
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={kapasitasKelas}
                    onChange={(e) => setKapasitasKelas(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  value={jadwal}
                  onChange={(e) => setJadwal(e.target.value)}
                  placeholder="Jadwal belajar (contoh: Senin–Sabtu · 07.30–12.00)"
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none sm:w-96"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Kelas / Halaqah
                </button>
              </div>
            </form>
          )}

          {/* Daftar Kelas */}
          <div className="rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-sm">
            {kelasList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada kelas atau halaqah yang dibuat. Gunakan formulir di atas untuk menambahkan.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {kelasList.map((kls) => {
                  const jumlahSantri = santriList.filter((s) => s.kelasId === kls.id).length;
                  const isEditing = editingKelasId === kls.id;

                  return (
                    <div
                      key={kls.id}
                      className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-slate-50/60 dark:bg-[#0A1914] p-4"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={editKelasData.namaKelas}
                            onChange={(e) =>
                              setEditKelasData({ ...editKelasData, namaKelas: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={editKelasData.program}
                            onChange={(e) =>
                              setEditKelasData({ ...editKelasData, program: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            value={editKelasData.ustadzNama}
                            onChange={(e) =>
                              setEditKelasData({ ...editKelasData, ustadzNama: e.target.value })
                            }
                            placeholder="Pengampu"
                            className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={editKelasData.ruang}
                              onChange={(e) =>
                                setEditKelasData({ ...editKelasData, ruang: e.target.value })
                              }
                              placeholder="Ruang"
                              className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="number"
                              value={editKelasData.kapasitas}
                              onChange={(e) =>
                                setEditKelasData({
                                  ...editKelasData,
                                  kapasitas: Number(e.target.value) || 25,
                                })
                              }
                              className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => setEditingKelasId(null)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                            >
                              <X className="h-3 w-3" /> Batal
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditKelas(kls.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              <Check className="h-3 w-3" /> Simpan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <span className="rounded-md bg-[#0B3D2E]/10 dark:bg-emerald-950/60 px-2 py-0.5 text-[10px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                                {kls.program}
                              </span>
                              {canManage && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingKelasId(kls.id);
                                      setEditKelasData({
                                        namaKelas: kls.namaKelas,
                                        program: kls.program,
                                        ustadzNama: kls.ustadzNama,
                                        jadwal: kls.jadwal,
                                        ruang: kls.ruang,
                                        kapasitas: kls.kapasitas,
                                      });
                                    }}
                                    className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                                    title="Edit Kelas"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveKelas(kls.id, kls.namaKelas)}
                                    className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-rose-600 dark:hover:text-rose-400"
                                    title="Hapus Kelas"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                            <h4 className="mt-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                              {kls.namaKelas}
                            </h4>
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                              Pengampu: <strong>{kls.ustadzNama}</strong>
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {kls.ruang} · {kls.jadwal}
                            </p>
                          </div>

                          <div className="mt-4 flex items-center justify-between border-t border-slate-200/80 dark:border-[#1E3B31] pt-2.5 text-[11px]">
                            <span className="inline-flex items-center gap-1 font-semibold text-[#0B3D2E] dark:text-emerald-200">
                              <Users className="h-3.5 w-3.5" />
                              {jumlahSantri} / {kls.kapasitas} Santri
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: DAERAH / ASRAMA & NAMA KAMAR                                   */}
      {/* ===================================================================== */}
      {activeTab === 'asrama' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* KOLOM KIRI: DAERAH / ASRAMA */}
          <div className="space-y-4 rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-5 shadow-sm lg:col-span-5">
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-[#19332A] pb-3">
              <Building2 className="h-4 w-4 text-[#0B3D2E] dark:text-emerald-200" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                1. Daftar Daerah / Asrama ({daerahList.length})
              </h3>
            </div>

            {canManage && (
              <form onSubmit={handleAddDaerah} className="space-y-2.5 rounded-xl bg-slate-50 dark:bg-[#0A1914] p-3.5">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Nama Daerah / Asrama *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaDaerah}
                    onChange={(e) => setNamaDaerah(e.target.value)}
                    placeholder="Contoh: Daerah A / Asrama Al-Ghazali"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      Komplek
                    </label>
                    <select
                      value={komplek}
                      onChange={(e) => setKomplek(e.target.value as 'Putra' | 'Putri')}
                      className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                    >
                      <option value="Putra">Komplek Putra</option>
                      <option value="Putri">Komplek Putri</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      Ketua / Pembina Daerah
                    </label>
                    <input
                      type="text"
                      value={pembinaDaerah}
                      onChange={(e) => setPembinaDaerah(e.target.value)}
                      placeholder="Nama Musyrif/ah"
                      className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5 text-[#D4AF37]" />
                  Tambah Daerah / Asrama
                </button>
              </form>
            )}

            {daerahList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada Daerah / Asrama. Tambahkan di form atas.
              </div>
            ) : (
              <div className="space-y-2">
                {daerahList.map((d) => {
                  const isSelected = d.id === selectedDaerahId;
                  const totalKamar = kamarList.filter((km) => km.daerahId === d.id).length;
                  const isEditing = editingDaerahId === d.id;

                  return (
                    <div
                      key={d.id}
                      onClick={() => !isEditing && setSelectedDaerahId(d.id)}
                      className={`cursor-pointer rounded-xl border p-3 transition ${
                        isSelected
                          ? 'border-[#0B3D2E] dark:border-[#D4AF37]/70 bg-[#0B3D2E]/5 dark:bg-emerald-950/60'
                          : 'border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:bg-slate-50 dark:hover:bg-[#132B23]'
                      }`}
                    >
                      {isEditing ? (
                        <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="text"
                            value={editDaerahData.namaDaerah}
                            onChange={(e) =>
                              setEditDaerahData({
                                ...editDaerahData,
                                namaDaerah: e.target.value,
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-[#214237] px-2.5 py-1.5 text-xs font-semibold"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              value={editDaerahData.komplek}
                              onChange={(e) =>
                                setEditDaerahData({
                                  ...editDaerahData,
                                  komplek: e.target.value as 'Putra' | 'Putri',
                                })
                              }
                              className="rounded-lg border border-slate-300 dark:border-[#214237] px-2 py-1.5 text-xs"
                            >
                              <option value="Putra">Putra</option>
                              <option value="Putri">Putri</option>
                            </select>
                            <input
                              type="text"
                              value={editDaerahData.pembinaDaerah}
                              onChange={(e) =>
                                setEditDaerahData({
                                  ...editDaerahData,
                                  pembinaDaerah: e.target.value,
                                })
                              }
                              className="rounded-lg border border-slate-300 dark:border-[#214237] px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingDaerahId(null)}
                              className="rounded-lg border border-slate-300 dark:border-[#214237] px-2 py-1 text-[11px]"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditDaerah(d.id)}
                              className="rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              Simpan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                {d.namaDaerah}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  d.komplek === 'Putri'
                                    ? 'bg-pink-50 dark:bg-pink-950/50 text-pink-700 dark:text-pink-300'
                                    : 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                                }`}
                              >
                                {d.komplek}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              Pembina: {d.pembinaDaerah} · {totalKamar} Kamar
                            </div>
                          </div>

                          {canManage && (
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDaerahId(d.id);
                                  setEditDaerahData({
                                    namaDaerah: d.namaDaerah,
                                    komplek: d.komplek,
                                    pembinaDaerah: d.pembinaDaerah,
                                  });
                                }}
                                className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveDaerah(d.id, d.namaDaerah)}
                                className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-rose-600 dark:hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* KOLOM KANAN: NAMA KAMAR PADA DAERAH TERPILIH */}
          <div className="space-y-4 rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-5 shadow-sm lg:col-span-7">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#19332A] pb-3">
              <div className="flex items-center gap-2">
                <DoorOpen className="h-4 w-4 text-[#0B3D2E] dark:text-emerald-200" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. Daftar Nama Kamar{' '}
                  {selectedDaerahId
                    ? `— ${
                        daerahList.find((d) => d.id === selectedDaerahId)?.namaDaerah || ''
                      }`
                    : ''}
                </h3>
              </div>
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {kamarForSelectedDaerah.length} Kamar
              </span>
            </div>

            {!selectedDaerahId ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                Buat dan pilih salah satu <strong>Daerah / Asrama</strong> di panel kiri untuk
                mengelola nama-nama kamarnya.
              </div>
            ) : (
              <>
                {canManage && (
                  <form
                    onSubmit={handleAddKamar}
                    className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 dark:bg-[#0A1914] p-3.5 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-6">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        Nama / Nomor Kamar *
                      </label>
                      <input
                        type="text"
                        required
                        value={namaKamar}
                        onChange={(e) => setNamaKamar(e.target.value)}
                        placeholder="Contoh: Kamar 01 / Kamar Abu Bakar"
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        Kapasitas Santri
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={kapasitasKamar}
                        onChange={(e) => setKapasitasKamar(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-end sm:col-span-3">
                      <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                      >
                        <Plus className="h-3.5 w-3.5 text-[#D4AF37]" />
                        Tambah Kamar
                      </button>
                    </div>
                  </form>
                )}

                {kamarForSelectedDaerah.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    Belum ada nama kamar di daerah ini. Tambahkan kamar pertama di atas.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {kamarForSelectedDaerah.map((km) => {
                      const penghuni = santriList.filter(
                        (s) =>
                          s.kamarId === km.id ||
                          (s.asrama === km.namaDaerah && s.kamar === km.namaKamar)
                      ).length;
                      const isEditing = editingKamarId === km.id;

                      return (
                        <div
                          key={km.id}
                          className="rounded-xl border border-slate-200 dark:border-[#1E3B31] bg-slate-50/60 dark:bg-[#0A1914] p-3.5"
                        >
                          {isEditing ? (
                            <div className="space-y-2">
                              <input
                                type="text"
                                value={editKamarData.namaKamar}
                                onChange={(e) =>
                                  setEditKamarData({
                                    ...editKamarData,
                                    namaKamar: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs font-semibold"
                              />
                              <input
                                type="number"
                                value={editKamarData.kapasitas}
                                onChange={(e) =>
                                  setEditKamarData({
                                    ...editKamarData,
                                    kapasitas: Number(e.target.value) || 12,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                              />
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingKamarId(null)}
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-[11px]"
                                >
                                  Batal
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveEditKamar(km.id)}
                                  className="rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                                >
                                  Simpan
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                  {km.namaKamar}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  Terisi {penghuni} / {km.kapasitas} santri
                                </div>
                              </div>
                              {canManage && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingKamarId(km.id);
                                      setEditKamarData({
                                        namaKamar: km.namaKamar,
                                        kapasitas: km.kapasitas,
                                      });
                                    }}
                                    className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveKamar(km.id, km.namaKamar)}
                                    className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-rose-600 dark:hover:text-rose-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: JENJANG PENDIDIKAN                                             */}
      {/* ===================================================================== */}
      {activeTab === 'jenjang' && (
        <div className="space-y-6">
          {canManage && onCreateJenjang && (
            <form
              onSubmit={handleAddJenjang}
              className="rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-sm"
            >
              <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                <Plus className="h-4 w-4" />
                Tambah Jenjang Pendidikan
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Jenjang Pendidikan *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaJenjang}
                    onChange={(e) => setNamaJenjang(e.target.value)}
                    placeholder="Contoh: Tsanawiyah / VII atau Ma'had Aly"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kode Singkat
                  </label>
                  <input
                    type="text"
                    value={kodeJenjang}
                    onChange={(e) => setKodeJenjang(e.target.value.toUpperCase())}
                    placeholder="Contoh: MTS-7"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 font-mono text-xs uppercase text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Urutan Tampil
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={urutanJenjang}
                    onChange={(e) => setUrutanJenjang(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Status di PSB
                  </label>
                  <select
                    value={aktifJenjang ? 'aktif' : 'nonaktif'}
                    onChange={(e) => setAktifJenjang(e.target.value === 'aktif')}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="aktif">Aktif</option>
                    <option value="nonaktif">Nonaktif</option>
                  </select>
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Jenjang Pendidikan
                </button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-sm">
            {sortedJenjang.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada master Jenjang Pendidikan. Tambahkan melalui formulir di atas agar tampil di PSB.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1E3B31] bg-slate-50 dark:bg-[#0A1914] text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      <th className="px-3.5 py-3">Urutan</th>
                      <th className="px-3.5 py-3">Kode</th>
                      <th className="px-3.5 py-3">Nama Jenjang Pendidikan</th>
                      <th className="px-3.5 py-3">Status</th>
                      {canManage && <th className="px-3.5 py-3 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                    {sortedJenjang.map((j) => {
                      const isEditing = editingJenjangId === j.id;
                      return (
                        <tr key={j.id} className="hover:bg-slate-50/70 dark:hover:bg-[#132B23]">
                          {isEditing ? (
                            <>
                              <td className="px-3.5 py-2.5">
                                <input
                                  type="number"
                                  min={1}
                                  value={editJenjangData.urutan}
                                  onChange={(e) =>
                                    setEditJenjangData({
                                      ...editJenjangData,
                                      urutan: Number(e.target.value) || 1,
                                    })
                                  }
                                  className="w-16 rounded-lg border border-slate-300 dark:border-[#214237] px-2 py-1 text-xs"
                                />
                              </td>
                              <td className="px-3.5 py-2.5">
                                <input
                                  type="text"
                                  value={editJenjangData.kode}
                                  onChange={(e) =>
                                    setEditJenjangData({
                                      ...editJenjangData,
                                      kode: e.target.value.toUpperCase(),
                                    })
                                  }
                                  className="w-28 rounded-lg border border-slate-300 dark:border-[#214237] px-2 py-1 font-mono text-xs uppercase"
                                />
                              </td>
                              <td className="px-3.5 py-2.5">
                                <input
                                  type="text"
                                  value={editJenjangData.namaJenjang}
                                  onChange={(e) =>
                                    setEditJenjangData({
                                      ...editJenjangData,
                                      namaJenjang: e.target.value,
                                    })
                                  }
                                  className="w-full rounded-lg border border-slate-300 dark:border-[#214237] px-2.5 py-1 text-xs font-semibold"
                                />
                              </td>
                              <td className="px-3.5 py-2.5">
                                <select
                                  value={editJenjangData.aktif ? 'aktif' : 'nonaktif'}
                                  onChange={(e) =>
                                    setEditJenjangData({
                                      ...editJenjangData,
                                      aktif: e.target.value === 'aktif',
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-xs"
                                >
                                  <option value="aktif">Aktif</option>
                                  <option value="nonaktif">Nonaktif</option>
                                </select>
                              </td>
                              <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingJenjangId(null)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                                  >
                                    <X className="h-3 w-3" /> Batal
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveEditJenjang(j.id)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                                  >
                                    <Check className="h-3 w-3" /> Simpan
                                  </button>
                                </div>
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-3.5 py-3 font-mono font-semibold text-slate-600 dark:text-slate-300">
                                #{j.urutan}
                              </td>
                              <td className="px-3.5 py-3">
                                <span className="rounded-md bg-[#0B3D2E]/10 dark:bg-emerald-950/60 px-2 py-0.5 font-mono text-[11px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                                  {j.kode}
                                </span>
                              </td>
                              <td className="px-3.5 py-3 font-semibold text-slate-900 dark:text-slate-100">
                                {j.namaJenjang}
                              </td>
                              <td className="px-3.5 py-3">
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                    j.aktif
                                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-slate-100 dark:bg-[#132B23] text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {j.aktif ? 'Aktif' : 'Nonaktif'}
                                </span>
                              </td>
                              {canManage && (
                                <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                  {confirmDeleteJenjangId === j.id ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveJenjang(j.id)}
                                        className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                                      >
                                        Ya, Hapus
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteJenjangId(null)}
                                        className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300"
                                      >
                                        Batal
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingJenjangId(j.id);
                                          setEditJenjangData({
                                            namaJenjang: j.namaJenjang,
                                            kode: j.kode,
                                            urutan: j.urutan,
                                            aktif: j.aktif,
                                          });
                                        }}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B3D32] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                                        title="Edit Jenjang"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteJenjangId(j.id)}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B3D32] hover:text-rose-600 dark:hover:text-rose-400"
                                        title="Hapus Jenjang"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </td>
                              )}
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: KITAB & MATERI (MATA PELAJARAN)                                */}
      {/* ===================================================================== */}
      {activeTab === 'mapel' && (
        <div className="space-y-6">
          {canManage && onCreateMapel && (
            <form
              onSubmit={handleAddMapel}
              className="rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-sm"
            >
              <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                <Plus className="h-4 w-4" />
                Tambah Kitab & Mata Pelajaran
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                <div className="lg:col-span-4">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Mata Pelajaran / Materi *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaPelajaran}
                    onChange={(e) => setNamaPelajaran(e.target.value)}
                    placeholder="Contoh: Fiqih Ibadah & Muamalah"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kitab Rujukan *
                  </label>
                  <input
                    type="text"
                    required
                    value={kitabRujukan}
                    onChange={(e) => setKitabRujukan(e.target.value)}
                    placeholder="Contoh: Fathul Qarib Al-Mujib"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kategori
                  </label>
                  <select
                    value={kategoriMapel}
                    onChange={(e) =>
                      setKategoriMapel(e.target.value as MataPelajaranRecord['kategori'])
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    {KATEGORI_MAPEL.map((kat) => (
                      <option key={kat} value={kat}>
                        {kat}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Jenjang Sasaran
                  </label>
                  <select
                    value={jenjangMapel}
                    onChange={(e) => setJenjangMapel(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="">Semua Jenjang</option>
                    {sortedJenjang.map((j) => (
                      <option key={j.id} value={j.namaJenjang}>
                        {j.namaJenjang}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-1">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Status
                  </label>
                  <select
                    value={aktifMapel ? 'aktif' : 'nonaktif'}
                    onChange={(e) => setAktifMapel(e.target.value === 'aktif')}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="aktif">Aktif</option>
                    <option value="nonaktif">Nonaktif</option>
                  </select>
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Kitab & Materi
                </button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-sm">
            {mataPelajaranList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada master Kitab & Mata Pelajaran. Tambahkan melalui formulir di atas.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {mataPelajaranList.map((mp) => {
                  const isEditing = editingMapelId === mp.id;
                  return (
                    <div
                      key={mp.id}
                      className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-slate-50/60 dark:bg-[#0A1914] p-4"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={editMapelData.namaPelajaran}
                            onChange={(e) =>
                              setEditMapelData({
                                ...editMapelData,
                                namaPelajaran: e.target.value,
                              })
                            }
                            placeholder="Nama Mata Pelajaran"
                            className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={editMapelData.kitab}
                            onChange={(e) =>
                              setEditMapelData({ ...editMapelData, kitab: e.target.value })
                            }
                            placeholder="Kitab Rujukan"
                            className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              value={editMapelData.kategori}
                              onChange={(e) =>
                                setEditMapelData({
                                  ...editMapelData,
                                  kategori: e.target.value as MataPelajaranRecord['kategori'],
                                })
                              }
                              className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1.5 text-xs"
                            >
                              {KATEGORI_MAPEL.map((kat) => (
                                <option key={kat} value={kat}>
                                  {kat}
                                </option>
                              ))}
                            </select>
                            <select
                              value={editMapelData.aktif ? 'aktif' : 'nonaktif'}
                              onChange={(e) =>
                                setEditMapelData({
                                  ...editMapelData,
                                  aktif: e.target.value === 'aktif',
                                })
                              }
                              className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1.5 text-xs"
                            >
                              <option value="aktif">Aktif</option>
                              <option value="nonaktif">Nonaktif</option>
                            </select>
                          </div>
                          <select
                            value={editMapelData.jenjangNama}
                            onChange={(e) =>
                              setEditMapelData({
                                ...editMapelData,
                                jenjangNama: e.target.value,
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1.5 text-xs"
                          >
                            <option value="">Semua Jenjang</option>
                            {sortedJenjang.map((j) => (
                              <option key={j.id} value={j.namaJenjang}>
                                {j.namaJenjang}
                              </option>
                            ))}
                          </select>
                          <div className="flex justify-end gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => setEditingMapelId(null)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                            >
                              <X className="h-3 w-3" /> Batal
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditMapel(mp.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              <Check className="h-3 w-3" /> Simpan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-md bg-[#0B3D2E]/10 dark:bg-emerald-950/60 px-2 py-0.5 text-[10px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                                  {mp.kategori}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                    mp.aktif
                                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-slate-200 dark:bg-[#1B3D32] text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {mp.aktif ? 'Aktif' : 'Nonaktif'}
                                </span>
                              </div>
                              {canManage && (
                                <div className="flex items-center gap-1">
                                  {confirmDeleteMapelId === mp.id ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveMapel(mp.id)}
                                        className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                                      >
                                        Hapus
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteMapelId(null)}
                                        className="rounded-md border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300"
                                      >
                                        Batal
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingMapelId(mp.id);
                                          setEditMapelData({
                                            namaPelajaran: mp.namaPelajaran,
                                            kitab: mp.kitab,
                                            kategori: mp.kategori,
                                            jenjangNama: mp.jenjangNama || '',
                                            aktif: mp.aktif,
                                          });
                                        }}
                                        className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                                        title="Edit Materi"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteMapelId(mp.id)}
                                        className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-rose-600 dark:hover:text-rose-400"
                                        title="Hapus Materi"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                            <h4 className="mt-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                              {mp.namaPelajaran}
                            </h4>
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                              Kitab: <strong>{mp.kitab}</strong>
                            </p>
                          </div>
                          <div className="mt-3 border-t border-slate-200/80 dark:border-[#1E3B31] pt-2 text-[11px] text-slate-500 dark:text-slate-400">
                            Sasaran: {mp.jenjangNama || 'Semua Jenjang'}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: JADWAL PELAJARAN                                               */}
      {/* ===================================================================== */}
      {activeTab === 'jadwal' && (
        <div className="space-y-6">
          {canManage && onCreateJadwal && (
            <form
              onSubmit={handleAddJadwal}
              className="rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-sm"
            >
              <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                <Plus className="h-4 w-4" />
                Tambah Jadwal Pelajaran / KBM
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Hari *
                  </label>
                  <select
                    value={jadwalHari}
                    onChange={(e) =>
                      setJadwalHari(e.target.value as JadwalPelajaranItem['hari'])
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    {HARI_LIST.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Waktu *
                  </label>
                  <input
                    type="text"
                    required
                    value={jadwalWaktu}
                    onChange={(e) => setJadwalWaktu(e.target.value)}
                    placeholder="07.30 – 09.00 WIB"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-4">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kelas / Halaqah *
                  </label>
                  <select
                    required
                    value={jadwalKelasId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setJadwalKelasId(id);
                      const kRef = kelasList.find((k) => k.id === id);
                      if (kRef) {
                        setJadwalUstadz(kRef.ustadzNama);
                        setJadwalRuang(kRef.ruang);
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="">-- Pilih Kelas / Halaqah --</option>
                    {kelasList.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.namaKelas} ({k.program})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-4">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Pilih dari Master Kitab & Materi
                  </label>
                  <select
                    value={jadwalMapelId}
                    onChange={(e) => handleSelectMasterMapelForJadwal(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="">-- Pilih Master Kitab / Ketik Manual --</option>
                    {mataPelajaranList
                      .filter((m) => m.aktif)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.namaPelajaran} · {m.kitab}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Mata Pelajaran *
                  </label>
                  <input
                    type="text"
                    required
                    value={jadwalMapelNama}
                    onChange={(e) => setJadwalMapelNama(e.target.value)}
                    placeholder="Nama pelajaran"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kitab Rujukan
                  </label>
                  <input
                    type="text"
                    value={jadwalKitab}
                    onChange={(e) => setJadwalKitab(e.target.value)}
                    placeholder="Nama kitab"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kategori
                  </label>
                  <select
                    value={jadwalKategori}
                    onChange={(e) =>
                      setJadwalKategori(e.target.value as JadwalPelajaranItem['kategori'])
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    {KATEGORI_MAPEL.map((kat) => (
                      <option key={kat} value={kat}>
                        {kat}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Ustadz Pengampu
                  </label>
                  <input
                    type="text"
                    value={jadwalUstadz}
                    onChange={(e) => setJadwalUstadz(e.target.value)}
                    placeholder="Nama Pengampu"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Ruang Belajar
                  </label>
                  <input
                    type="text"
                    value={jadwalRuang}
                    onChange={(e) => setJadwalRuang(e.target.value)}
                    placeholder="Lokasi / Ruang"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy || kelasList.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Jadwal Pelajaran
                </button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] p-6 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Daftar Jadwal Pelajaran Terintegrasi ({filteredJadwalList.length})
              </h3>
              <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 dark:bg-[#132B23] p-1">
                {['Semua', ...HARI_LIST].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setFilterHariJadwal(h)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      filterHariJadwal === h
                        ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-[#E8C55A]'
                    }`}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>

            {filteredJadwalList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada jadwal pelajaran untuk filter hari ini.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1E3B31] bg-slate-50 dark:bg-[#0A1914] text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      <th className="px-3.5 py-3">Hari & Waktu</th>
                      <th className="px-3.5 py-3">Mata Pelajaran & Kitab</th>
                      <th className="px-3.5 py-3">Kelas / Halaqah</th>
                      <th className="px-3.5 py-3">Pengampu & Ruang</th>
                      {canManage && <th className="px-3.5 py-3 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                    {filteredJadwalList.map((jp) => {
                      const isEditing = editingJadwalId === jp.id;
                      return (
                        <tr key={jp.id} className="hover:bg-slate-50/70 dark:hover:bg-[#132B23]">
                          {isEditing ? (
                            <td colSpan={canManage ? 5 : 4} className="bg-slate-50 dark:bg-[#0A1914] p-3.5">
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                                <select
                                  value={editJadwalData.hari}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      hari: e.target.value as JadwalPelajaranItem['hari'],
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                >
                                  {HARI_LIST.map((h) => (
                                    <option key={h} value={h}>
                                      {h}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  value={editJadwalData.waktu}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      waktu: e.target.value,
                                    })
                                  }
                                  placeholder="Waktu"
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                />
                                <select
                                  value={editJadwalData.kelasId}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      kelasId: e.target.value,
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                >
                                  {kelasList.map((k) => (
                                    <option key={k.id} value={k.id}>
                                      {k.namaKelas}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  value={editJadwalData.kategori}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      kategori: e.target.value as JadwalPelajaranItem['kategori'],
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                >
                                  {KATEGORI_MAPEL.map((kat) => (
                                    <option key={kat} value={kat}>
                                      {kat}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  value={editJadwalData.mataPelajaran}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      mataPelajaran: e.target.value,
                                    })
                                  }
                                  placeholder="Mata Pelajaran"
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs font-semibold"
                                />
                                <input
                                  type="text"
                                  value={editJadwalData.kitab}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      kitab: e.target.value,
                                    })
                                  }
                                  placeholder="Kitab"
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                />
                                <input
                                  type="text"
                                  value={editJadwalData.ustadzNama}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      ustadzNama: e.target.value,
                                    })
                                  }
                                  placeholder="Ustadz Pengampu"
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                />
                                <input
                                  type="text"
                                  value={editJadwalData.ruang}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      ruang: e.target.value,
                                    })
                                  }
                                  placeholder="Ruang"
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                />
                              </div>
                              <div className="mt-2.5 flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingJadwalId(null)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                                >
                                  <X className="h-3 w-3" /> Batal
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveEditJadwal(jp.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                                >
                                  <Check className="h-3 w-3" /> Simpan Perubahan
                                </button>
                              </div>
                            </td>
                          ) : (
                            <>
                              <td className="px-3.5 py-3 whitespace-nowrap">
                                <div className="font-bold text-[#0B3D2E] dark:text-emerald-200">{jp.hari}</div>
                                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {jp.waktu}
                                </div>
                              </td>
                              <td className="px-3.5 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {jp.mataPelajaran}
                                  </span>
                                  <span className="rounded-md bg-[#0B3D2E]/10 dark:bg-emerald-950/60 px-1.5 py-0.5 text-[10px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                                    {jp.kategori}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">Kitab: {jp.kitab}</div>
                              </td>
                              <td className="px-3.5 py-3 font-medium text-slate-800 dark:text-slate-100">
                                {jp.namaKelas}
                              </td>
                              <td className="px-3.5 py-3">
                                <div className="font-medium text-slate-800 dark:text-slate-100">{jp.ustadzNama}</div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">{jp.ruang}</div>
                              </td>
                              {canManage && (
                                <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                  {confirmDeleteJadwalId === jp.id ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveJadwal(jp.id)}
                                        className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                                      >
                                        Ya, Hapus
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteJadwalId(null)}
                                        className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300"
                                      >
                                        Batal
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingJadwalId(jp.id);
                                          setEditJadwalData({
                                            hari: jp.hari,
                                            waktu: jp.waktu,
                                            kelasId: jp.kelasId,
                                            mataPelajaran: jp.mataPelajaran,
                                            kitab: jp.kitab,
                                            ustadzNama: jp.ustadzNama,
                                            ruang: jp.ruang,
                                            kategori: jp.kategori,
                                          });
                                        }}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B3D32] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                                        title="Edit Jadwal"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteJadwalId(jp.id)}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B3D32] hover:text-rose-600 dark:hover:text-rose-400"
                                        title="Hapus Jadwal"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </td>
                              )}
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default KelasAsramaManager;