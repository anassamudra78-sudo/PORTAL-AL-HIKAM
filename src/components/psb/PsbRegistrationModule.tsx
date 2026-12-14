import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Camera,
  CheckCircle2,
  DoorOpen,
  GraduationCap,
  KeyRound,
  Layers,
  Lock,
  MapPin,
  Plus,
  Search,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  DaerahAsramaRecord,
  JenjangRecord,
  KamarAsramaRecord,
  KelasRecord,
  SantriRecord,
} from '../../shared/types';
import { fetchNextSantriNis } from '../../lib/api';
import { uploadSantriPhoto } from '../../lib/storage';

interface WilayahItem {
  id: string;
  name: string;
}

interface PsbRegistrationModuleProps {
  santriList: SantriRecord[];
  kelasList: KelasRecord[];
  daerahList: DaerahAsramaRecord[];
  kamarList: KamarAsramaRecord[];
  jenjangList?: JenjangRecord[];
  canManage: boolean;
  isAdmin?: boolean;
  lockedKomplek?: 'Putri';
  onCreateSantri: (payload: Record<string, unknown>) => Promise<{
    data: SantriRecord;
    activationCode: string;
  }>;
  onUpdateSantriStatus: (id: string, status: SantriRecord['status']) => Promise<void>;
  onOpenMasterSetup?: (tab: 'kelas' | 'asrama' | 'jenjang' | 'mapel' | 'jadwal') => void;
}

function computeLocalNextSequentialNis(santriList: SantriRecord[]): string {
  let maxNumericNis = 0;
  const usedSet = new Set<string>();
  for (const s of santriList) {
    const raw = (s.nis || '').trim();
    if (!raw) continue;
    usedSet.add(raw.toLowerCase());
    if (/^\d{1,5}$/.test(raw)) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed > maxNumericNis) {
        maxNumericNis = parsed;
      }
    }
  }
  let candidateNum = maxNumericNis > 0 ? maxNumericNis + 1 : 1;
  let candidate = String(candidateNum).padStart(4, '0');
  while (usedSet.has(candidate.toLowerCase())) {
    candidateNum += 1;
    candidate = String(candidateNum).padStart(4, '0');
  }
  return candidate;
}

const FALLBACK_JENJANG: JenjangRecord[] = [
  { id: 'fb-1', namaJenjang: 'Ula / Ibtidaiyah', kode: 'ULA', urutan: 1, aktif: true },
  { id: 'fb-2', namaJenjang: 'Tsanawiyah / VII', kode: 'MTS-7', urutan: 2, aktif: true },
  { id: 'fb-3', namaJenjang: 'Tsanawiyah / VIII', kode: 'MTS-8', urutan: 3, aktif: true },
  { id: 'fb-4', namaJenjang: 'Tsanawiyah / IX', kode: 'MTS-9', urutan: 4, aktif: true },
  { id: 'fb-5', namaJenjang: 'Aliyah / X', kode: 'MA-10', urutan: 5, aktif: true },
  { id: 'fb-6', namaJenjang: 'Aliyah / XI', kode: 'MA-11', urutan: 6, aktif: true },
  { id: 'fb-7', namaJenjang: 'Aliyah / XII', kode: 'MA-12', urutan: 7, aktif: true },
  { id: 'fb-8', namaJenjang: 'Takhasus Kitab & Tahfidz', kode: 'TKH', urutan: 8, aktif: true },
];

const FALLBACK_PROVINSI: WilayahItem[] = [
  { id: '35', name: 'JAWA TIMUR' },
  { id: '33', name: 'JAWA TENGAH' },
  { id: '32', name: 'JAWA BARAT' },
  { id: '31', name: 'DKI JAKARTA' },
  { id: '36', name: 'BANTEN' },
  { id: '34', name: 'DI YOGYAKARTA' },
];

export const PsbRegistrationModule: React.FC<PsbRegistrationModuleProps> = ({
  santriList,
  kelasList,
  daerahList,
  kamarList,
  jenjangList = [],
  canManage,
  isAdmin = false,
  lockedKomplek,
  onCreateSantri,
  onUpdateSantriStatus,
  onOpenMasterSetup,
}) => {
  // Kolom Kiri: Akademik & Domisili
  const [kelasId, setKelasId] = useState('');
  const [jenjang, setJenjang] = useState('Tsanawiyah / VII');
  const [angkatan, setAngkatan] = useState('2026/2027');
  const [statusMasuk, setStatusMasuk] = useState<'BARU' | 'PINDAHAN'>('BARU');
  const [daerahId, setDaerahId] = useState('');
  const [kamarId, setKamarId] = useState('');

  // Kolom Kanan: Biodata Santri & Wali
  const [nis, setNis] = useState(() => computeLocalNextSequentialNis(santriList));
  const [nisUnlocked, setNisUnlocked] = useState(false);
  const [loadingNextNis, setLoadingNextNis] = useState(false);
  const [nama, setNama] = useState('');
  const [jenisKelamin, setJenisKelamin] = useState<'Putra' | 'Putri'>(() =>
    lockedKomplek === 'Putri' ? 'Putri' : 'Putra'
  );
  const [tempatLahir, setTempatLahir] = useState('');
  const [tanggalLahir, setTanggalLahir] = useState('');
  const [nik, setNik] = useState('');
  const [noKk, setNoKk] = useState('');

  // Wilayah Berjenjang
  const [provinsiList, setProvinsiList] = useState<WilayahItem[]>(FALLBACK_PROVINSI);
  const [kabupatenList, setKabupatenList] = useState<WilayahItem[]>([]);
  const [kecamatanList, setKecamatanList] = useState<WilayahItem[]>([]);
  const [desaList, setDesaList] = useState<WilayahItem[]>([]);

  const [provinsiId, setProvinsiId] = useState('');
  const [provinsiNama, setProvinsiNama] = useState('');
  const [kabupatenId, setKabupatenId] = useState('');
  const [kabupatenNama, setKabupatenNama] = useState('');
  const [kecamatanId, setKecamatanId] = useState('');
  const [kecamatanNama, setKecamatanNama] = useState('');
  const [desaNama, setDesaNama] = useState('');
  const [jalan, setJalan] = useState('');

  // Orang Tua / Wali & Foto
  const [namaAyah, setNamaAyah] = useState('');
  const [namaIbu, setNamaIbu] = useState('');
  const [namaWali, setNamaWali] = useState('');
  const [kontakWali, setKontakWali] = useState('');
  const [fotoUrl, setFotoUrl] = useState<string>('');
  const [fotoInfo, setFotoInfo] = useState<string | null>(null);

  // State UI
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastCreated, setLastCreated] = useState<{
    santri: SantriRecord;
    activationCode: string;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Opsi Jenjang Pendidikan dinamis dari master (dengan fallback aman jika master kosong/belum dimuat)
  const activeJenjangOptions = useMemo(() => {
    const active = [...jenjangList]
      .filter((j) => j.aktif)
      .sort((a, b) => a.urutan - b.urutan);
    return active.length > 0 ? active : FALLBACK_JENJANG;
  }, [jenjangList]);

  useEffect(() => {
    if (
      activeJenjangOptions.length > 0 &&
      !activeJenjangOptions.some((j) => j.namaJenjang === jenjang)
    ) {
      setJenjang(activeJenjangOptions[0].namaJenjang);
    }
  }, [activeJenjangOptions, jenjang]);

  useEffect(() => {
    if (lockedKomplek === 'Putri') {
      setJenisKelamin('Putri');
    }
  }, [lockedKomplek]);

  const scopedDaerahList = useMemo(
    () =>
      lockedKomplek === 'Putri'
        ? daerahList.filter((d) => d.komplek === 'Putri')
        : daerahList,
    [daerahList, lockedKomplek]
  );

  // Filter kamar berdasarkan Daerah/Asrama terpilih
  const filteredKamar = useMemo(
    () => kamarList.filter((k) => k.daerahId === daerahId),
    [kamarList, daerahId]
  );

  // Sinkronisasi default saat master kelas/daerah berubah
  useEffect(() => {
    if (kelasId && !kelasList.some((k) => k.id === kelasId)) {
      setKelasId('');
    }
  }, [kelasList, kelasId]);

  useEffect(() => {
    if (daerahId && !scopedDaerahList.some((d) => d.id === daerahId)) {
      setDaerahId('');
      setKamarId('');
    }
  }, [scopedDaerahList, daerahId]);

  useEffect(() => {
    if (kamarId && !filteredKamar.some((k) => k.id === kamarId)) {
      setKamarId('');
    }
  }, [filteredKamar, kamarId]);

  const refreshNextSequentialNis = useCallback(async () => {
    if (!canManage) return;
    setLoadingNextNis(true);
    try {
      const res = await fetchNextSantriNis();
      if (res?.nextNis) {
        setNis(res.nextNis);
        return;
      }
    } catch {
      // Fallback ke perhitungan lokal bila offline
    } finally {
      setLoadingNextNis(false);
    }
    setNis(computeLocalNextSequentialNis(santriList));
  }, [canManage, santriList]);

  useEffect(() => {
    if (!canManage || nisUnlocked) return;
    setNis(computeLocalNextSequentialNis(santriList));
  }, [canManage, nisUnlocked, santriList]);

  useEffect(() => {
    if (!canManage || nisUnlocked) return;
    void refreshNextSequentialNis();
  }, [canManage, nisUnlocked, refreshNextSequentialNis]);

  // Load Provinsi Indonesia
  useEffect(() => {
    let active = true;
    fetch('https://www.emsifa.com/api-wilayah-indonesia/api/provinces.json')
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data: WilayahItem[]) => {
        if (active && Array.isArray(data) && data.length > 0) {
          setProvinsiList(data);
        }
      })
      .catch(() => {
        // Gunakan FALLBACK_PROVINSI jika jaringan offline
      });
    return () => {
      active = false;
    };
  }, []);

  // Load Kabupaten saat Provinsi dipilih
  useEffect(() => {
    setKabupatenList([]);
    setKabupatenId('');
    setKabupatenNama('');
    setKecamatanList([]);
    setKecamatanId('');
    setKecamatanNama('');
    setDesaList([]);
    setDesaNama('');
    if (!provinsiId) return;

    let active = true;
    fetch(`https://www.emsifa.com/api-wilayah-indonesia/api/regencies/${provinsiId}.json`)
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data: WilayahItem[]) => {
        if (active && Array.isArray(data)) setKabupatenList(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [provinsiId]);

  // Load Kecamatan saat Kabupaten dipilih
  useEffect(() => {
    setKecamatanList([]);
    setKecamatanId('');
    setKecamatanNama('');
    setDesaList([]);
    setDesaNama('');
    if (!kabupatenId) return;

    let active = true;
    fetch(`https://www.emsifa.com/api-wilayah-indonesia/api/districts/${kabupatenId}.json`)
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data: WilayahItem[]) => {
        if (active && Array.isArray(data)) setKecamatanList(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [kabupatenId]);

  // Load Desa/Kelurahan saat Kecamatan dipilih
  useEffect(() => {
    setDesaList([]);
    setDesaNama('');
    if (!kecamatanId) return;

    let active = true;
    fetch(`https://www.emsifa.com/api-wilayah-indonesia/api/villages/${kecamatanId}.json`)
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data: WilayahItem[]) => {
        if (active && Array.isArray(data)) setDesaList(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [kecamatanId]);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('File foto harus berupa gambar (JPG, PNG, atau WebP).');
      return;
    }

    setErrorMsg(null);
    try {
      const result = await uploadSantriPhoto(file, nis || nama || 'santri');
      setFotoUrl(result.url);
      setFotoInfo(
        result.storageMode === 'supabase'
          ? `Tersimpan di Supabase Storage (${result.sizeKb} KB)`
          : `Terkompresi ringan (${result.sizeKb} KB)`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memproses pas foto.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!kelasId) {
      setErrorMsg('Silakan pilih Kelas / Halaqah terlebih dahulu.');
      return;
    }
    if (!nama.trim() || !namaWali.trim()) {
      setErrorMsg('Nama Lengkap Santri dan Nama Wali Santri wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await onCreateSantri({
        nis: nis.trim(),
        manualNisOverride: Boolean(isAdmin && nisUnlocked),
        nama: nama.trim(),
        jenisKelamin: lockedKomplek === 'Putri' ? 'Putri' : jenisKelamin,
        kelasId,
        jenjang,
        angkatan,
        statusMasuk,
        daerahId: daerahId || undefined,
        kamarId: kamarId || undefined,
        tempatLahir: tempatLahir.trim(),
        tanggalLahir,
        nik: nik.trim(),
        noKk: noKk.trim(),
        provinsi: provinsiNama,
        kabupaten: kabupatenNama,
        kecamatan: kecamatanNama,
        desa: desaNama,
        jalan: jalan.trim(),
        namaAyah: namaAyah.trim(),
        namaIbu: namaIbu.trim(),
        namaWali: namaWali.trim(),
        kontakWali: kontakWali.trim(),
        fotoUrl: fotoUrl || undefined,
        status: 'aktif',
      });

      setLastCreated({
        santri: res.data,
        activationCode: res.activationCode,
      });

      // Reset form biodata & siapkan NIS berurutan berikutnya
      setNisUnlocked(false);
      setNama('');
      setTempatLahir('');
      setTanggalLahir('');
      setNik('');
      setNoKk('');
      setJalan('');
      setNamaAyah('');
      setNamaIbu('');
      setNamaWali('');
      setKontakWali('');
      setFotoUrl('');
      setFotoInfo(null);
      void refreshNextSequentialNis();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data santri baru.');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredSantri = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return santriList;
    return santriList.filter(
      (s) =>
        s.nama.toLowerCase().includes(q) ||
        s.nis.toLowerCase().includes(q) ||
        s.asrama.toLowerCase().includes(q) ||
        s.namaKelas.toLowerCase().includes(q)
    );
  }, [santriList, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Banner Informasi Master Data Kosong */}
      {canManage &&
        (kelasList.length === 0 || daerahList.length === 0 || jenjangList.length === 0) && (
          <div className="rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-200">
            <p className="font-semibold">
              Lengkapi Master Kelas / Halaqah, Jenjang Pendidikan & Daerah / Asrama
            </p>
            <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
              Sebagian data master akademik atau asrama masih kosong. Lengkapi di menu Manajemen
              Master agar pilihan pada formulir pendaftaran santri sesuai struktur pesantren.
            </p>
            {onOpenMasterSetup && (
              <div className="mt-3 flex flex-wrap gap-2">
                {kelasList.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenMasterSetup('kelas')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#082c21]"
                  >
                    <GraduationCap className="h-3.5 w-3.5" />
                    Buat Kelas / Halaqah
                  </button>
                )}
                {jenjangList.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenMasterSetup('jenjang')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#082c21]"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Atur Jenjang Pendidikan
                  </button>
                )}
                {daerahList.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenMasterSetup('asrama')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#082c21]"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    Buat Daerah / Asrama & Kamar
                  </button>
                )}
              </div>
            )}
          </div>
        )}

      {/* Notifikasi Berhasil & Kode Aktivasi Akun Santri */}
      {lastCreated && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] text-white">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                  Santri Baru Berhasil Terdaftar & Akun Portal Disiapkan
                </h3>
                <p className="mt-0.5 text-xs text-emerald-900 dark:text-emerald-200">
                  <strong>{lastCreated.santri.nama}</strong> · NIS:{' '}
                  <span className="font-mono font-semibold">{lastCreated.santri.nis}</span> ·{' '}
                  {lastCreated.santri.namaKelas} · {lastCreated.santri.asrama} (Kamar{' '}
                  {lastCreated.santri.kamar})
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-[#D4AF37] bg-[#FAFDFB] dark:bg-[#0D201A] px-3.5 py-2">
              <KeyRound className="h-4 w-4 text-[#9a7b16] dark:text-[#E8C55A]" />
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Kode Aktivasi Santri
                </div>
                <div className="font-mono text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                  {lastCreated.activationCode}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FORMULIR PENDAFTARAN SANTRI BARU (2 KOLOM) */}
      {canManage && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A] p-4 sm:p-6 shadow-xs light-card-shadow"
        >
          <div className="mb-6 flex flex-wrap items-start sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-[#19332A] pb-4">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="flex w-11 h-11 shrink-0 items-center justify-center rounded-2xl bg-[#0B3D2E] dark:bg-[#14533E] text-[#D4AF37]">
                <UserPlus className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-[#0B3D2E] dark:text-emerald-200 leading-snug">
                  Formulir Penerimaan Santri Baru (PSB)
                </h2>
                <p className="text-xs text-[#597067] dark:text-slate-300 mt-0.5 leading-relaxed">
                  Lengkapi penempatan akademik, asrama/kamar, serta biodata kependudukan santri
                </p>
              </div>
            </div>
            <span className="rounded-xl bg-[#EFF5F2] dark:bg-[#10261F] px-3 py-1.5 text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200">
              Auto-Generate Akun & QR Santri
            </span>
          </div>

          {errorMsg && (
            <div className="mb-5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* ==================== KOLOM KIRI: AKADEMIK & DOMISILI ==================== */}
            <div className="space-y-4 rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#F2F7F4] dark:bg-[#0A1914] p-4 sm:p-5 xl:col-span-5">
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-[#1E3B31] pb-2.5">
                <Building2 className="h-4 w-4 text-[#0B3D2E] dark:text-emerald-200" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#0B3D2E] dark:text-emerald-200">
                  1. Penempatan Kelas & Asrama
                </h3>
              </div>

              {/* Kelas / Halaqah */}
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Kelas / Halaqah <span className="text-rose-600 dark:text-rose-400">*</span>
                </label>
                <select
                  value={kelasId}
                  onChange={(e) => setKelasId(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                >
                  <option value="">
                    {kelasList.length === 0
                      ? '-- Belum ada kelas (buat di menu Kelas) --'
                      : '-- Pilih Kelas / Halaqah --'}
                  </option>
                  {kelasList.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.namaKelas} ({k.program})
                    </option>
                  ))}
                </select>
              </div>

              {/* Jenjang Pendidikan */}
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Jenjang Pendidikan
                  </label>
                  {canManage && onOpenMasterSetup && (
                    <button
                      type="button"
                      onClick={() => onOpenMasterSetup('jenjang')}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-200 hover:underline"
                    >
                      <Layers className="h-3 w-3" />
                      Kelola Jenjang
                    </button>
                  )}
                </div>
                <select
                  value={jenjang}
                  onChange={(e) => setJenjang(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                >
                  {activeJenjangOptions.map((j) => (
                    <option key={j.id} value={j.namaJenjang}>
                      {j.namaJenjang}
                      {j.kode ? ` (${j.kode})` : ''}
                    </option>
                  ))}
                </select>
                {jenjangList.length === 0 && (
                  <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                    Menggunakan daftar bawaan. Klik <strong>Kelola Jenjang</strong> untuk
                    menyesuaikan jenjang pondok.
                  </p>
                )}
              </div>

              {/* Angkatan & Status Masuk */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Angkatan
                  </label>
                  <input
                    type="text"
                    value={angkatan}
                    onChange={(e) => setAngkatan(e.target.value)}
                    placeholder="2026/2027"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Status Masuk
                  </label>
                  <select
                    value={statusMasuk}
                    onChange={(e) => setStatusMasuk(e.target.value as 'BARU' | 'PINDAHAN')}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="BARU">SANTRI BARU</option>
                    <option value="PINDAHAN">PINDAHAN / MUTASI</option>
                  </select>
                </div>
              </div>

              {/* Daerah / Asrama */}
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Daerah / Asrama
                </label>
                <select
                  value={daerahId}
                  onChange={(e) => {
                    setDaerahId(e.target.value);
                    setKamarId('');
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                >
                  <option value="">
                    {scopedDaerahList.length === 0
                      ? '-- Belum ada Daerah / Asrama --'
                      : '-- Pilih Daerah / Asrama --'}
                  </option>
                  {scopedDaerahList.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.namaDaerah} ({d.komplek})
                    </option>
                  ))}
                </select>
              </div>

              {/* Nama Kamar */}
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Nama Kamar
                </label>
                <div className="relative">
                  <select
                    value={kamarId}
                    onChange={(e) => setKamarId(e.target.value)}
                    disabled={!daerahId}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    <option value="">
                      {!daerahId
                        ? '-- Pilih Daerah / Asrama dulu --'
                        : filteredKamar.length === 0
                        ? '-- Belum ada kamar di daerah ini --'
                        : '-- Pilih Nama Kamar --'}
                    </option>
                    {filteredKamar.map((km) => (
                      <option key={km.id} value={km.id}>
                        {km.namaKamar} (Kapasitas {km.kapasitas})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Upload Foto Santri */}
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] p-3.5">
                <div className="flex items-center gap-3">
                  {fotoUrl ? (
                    <img
                      src={fotoUrl}
                      alt="Pratinjau Foto Santri"
                      className="h-14 w-14 rounded-xl object-cover ring-1 ring-slate-200"
                    />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-[#132B23] text-slate-400 dark:text-slate-400">
                      <Camera className="h-5 w-5" />
                    </div>
                  )}
                  <div className="flex-1">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Pas Foto Santri (Opsional)
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      JPG/PNG untuk kartu identitas & QR santri
                    </p>
                    {fotoInfo && (
                      <p className="mt-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        {fotoInfo}
                      </p>
                    )}
                    <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-100 dark:bg-[#132B23] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1B3D32]">
                      <Plus className="h-3 w-3" />
                      {fotoUrl ? 'Ganti Foto' : 'Pilih Foto'}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {/* ==================== KOLOM KANAN: BIODATA & WILAYAH ==================== */}
            <div className="space-y-4 xl:col-span-7">
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-[#1E3B31] pb-2.5">
                <Users className="h-4 w-4 text-[#0B3D2E] dark:text-emerald-200" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#0B3D2E] dark:text-emerald-200">
                  2. Biodata Kependudukan, Alamat & Wali Santri
                </h3>
              </div>

              {/* NIS, Nama Lengkap, Jenis Kelamin */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-4">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      NIS {isAdmin && nisUnlocked ? '(Manual Admin)' : '(Otomatis)'}
                    </label>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setNisUnlocked((prev) => {
                            const next = !prev;
                            if (!next) {
                              void refreshNextSequentialNis();
                            }
                            return next;
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[#D4AF37]/60 bg-[#FDF8EA] dark:bg-amber-950/40 px-1.5 py-0.5 text-[10px] font-semibold text-[#8B6514] dark:text-[#E8C55A] hover:bg-[#F9EFC9] dark:hover:bg-amber-900/50 cursor-pointer"
                      >
                        {nisUnlocked ? (
                          <Unlock className="h-2.5 w-2.5" />
                        ) : (
                          <Lock className="h-2.5 w-2.5" />
                        )}
                        <span>{nisUnlocked ? 'Kunci Otomatis' : 'Ubah NIS (Khusus Admin)'}</span>
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    readOnly={!isAdmin || !nisUnlocked}
                    disabled={!isAdmin || !nisUnlocked}
                    value={nis}
                    onChange={(e) => {
                      if (isAdmin && nisUnlocked) setNis(e.target.value);
                    }}
                    placeholder={loadingNextNis ? 'Memuat...' : '0140'}
                    className={`w-full min-h-[40px] rounded-xl border px-3 py-2 font-mono text-xs focus:outline-none ${
                      !isAdmin || !nisUnlocked
                        ? 'border-slate-200 dark:border-[#1E3B31] bg-slate-100 dark:bg-[#08130F] text-slate-600 dark:text-slate-300 cursor-not-allowed'
                        : 'border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37]'
                    }`}
                  />
                  {(!isAdmin || !nisUnlocked) && (
                    <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                      {loadingNextNis ? 'Menyiapkan nomor NIS terbaru...' : 'Otomatis berurutan'}
                    </p>
                  )}
                </div>
                <div className="sm:col-span-5">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Lengkap Santri <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={nama}
                    onChange={(e) => setNama(e.target.value)}
                    placeholder="Nama sesuai akta/ijazah"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Jenis Kelamin
                  </label>
                  <select
                    value={lockedKomplek === 'Putri' ? 'Putri' : jenisKelamin}
                    disabled={lockedKomplek === 'Putri'}
                    onChange={(e) => {
                      if (lockedKomplek !== 'Putri') {
                        setJenisKelamin(e.target.value as 'Putra' | 'Putri');
                      }
                    }}
                    className={`w-full min-h-[40px] rounded-xl border px-3 py-2 text-xs focus:outline-none ${
                      lockedKomplek === 'Putri'
                        ? 'border-pink-200 dark:border-pink-800/60 bg-pink-50/70 dark:bg-pink-950/30 font-semibold text-pink-800 dark:text-pink-200 cursor-not-allowed'
                        : 'border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37]'
                    }`}
                  >
                    {lockedKomplek !== 'Putri' && <option value="Putra">Putra (L)</option>}
                    <option value="Putri">Putri (P)</option>
                  </select>
                  {lockedKomplek === 'Putri' && (
                    <p className="mt-1 text-[10px] font-medium text-pink-700 dark:text-pink-300">
                      Otomatis terkunci ke Putri (Wilayah Admin Putri)
                    </p>
                  )}
                </div>
              </div>

              {/* Tempat Lahir, Tanggal Lahir, NIK, No KK */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Tempat Lahir
                  </label>
                  <input
                    type="text"
                    value={tempatLahir}
                    onChange={(e) => setTempatLahir(e.target.value)}
                    placeholder="Kota/Kab. lahir"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Tanggal Lahir
                  </label>
                  <input
                    type="date"
                    value={tanggalLahir}
                    onChange={(e) => setTanggalLahir(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    NIK Santri
                  </label>
                  <input
                    type="text"
                    value={nik}
                    onChange={(e) => setNik(e.target.value)}
                    placeholder="16 digit NIK"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nomor KK
                  </label>
                  <input
                    type="text"
                    value={noKk}
                    onChange={(e) => setNoKk(e.target.value)}
                    placeholder="16 digit No. KK"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>

              {/* Wilayah Administrasi Berjenjang */}
              <div className="rounded-xl border border-slate-200 dark:border-[#1E3B31] bg-slate-50/70 dark:bg-[#0A1914] p-3.5">
                <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <MapPin className="h-3.5 w-3.5 text-[#0B3D2E] dark:text-emerald-200" />
                  Alamat Asal (Wilayah Administrasi Berjenjang)
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {/* Provinsi */}
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Provinsi
                    </label>
                    <select
                      value={provinsiId}
                      onChange={(e) => {
                        const id = e.target.value;
                        const found = provinsiList.find((p) => p.id === id);
                        setProvinsiId(id);
                        setProvinsiNama(found?.name || '');
                      }}
                      className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                    >
                      <option value="">-- Pilih Provinsi --</option>
                      {provinsiList.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Kabupaten / Kota */}
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Kabupaten / Kota
                    </label>
                    {kabupatenList.length > 0 ? (
                      <select
                        value={kabupatenId}
                        onChange={(e) => {
                          const id = e.target.value;
                          const found = kabupatenList.find((k) => k.id === id);
                          setKabupatenId(id);
                          setKabupatenNama(found?.name || '');
                        }}
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      >
                        <option value="">-- Pilih Kabupaten / Kota --</option>
                        {kabupatenList.map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={kabupatenNama}
                        onChange={(e) => setKabupatenNama(e.target.value)}
                        placeholder={
                          provinsiId ? 'Ketik Kabupaten / Kota' : 'Pilih Provinsi terlebih dahulu'
                        }
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    )}
                  </div>

                  {/* Kecamatan */}
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Kecamatan
                    </label>
                    {kecamatanList.length > 0 ? (
                      <select
                        value={kecamatanId}
                        onChange={(e) => {
                          const id = e.target.value;
                          const found = kecamatanList.find((kc) => kc.id === id);
                          setKecamatanId(id);
                          setKecamatanNama(found?.name || '');
                        }}
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      >
                        <option value="">-- Pilih Kecamatan --</option>
                        {kecamatanList.map((kc) => (
                          <option key={kc.id} value={kc.id}>
                            {kc.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={kecamatanNama}
                        onChange={(e) => setKecamatanNama(e.target.value)}
                        placeholder="Ketik Kecamatan"
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    )}
                  </div>

                  {/* Desa / Kelurahan */}
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Desa / Kelurahan
                    </label>
                    {desaList.length > 0 ? (
                      <select
                        value={desaNama}
                        onChange={(e) => setDesaNama(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      >
                        <option value="">-- Pilih Desa / Kelurahan --</option>
                        {desaList.map((ds) => (
                          <option key={ds.id} value={ds.name}>
                            {ds.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={desaNama}
                        onChange={(e) => setDesaNama(e.target.value)}
                        placeholder="Ketik Desa / Kelurahan"
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    )}
                  </div>
                </div>

                <div className="mt-3">
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    Nama Jalan / Dusun / RT-RW
                  </label>
                  <input
                    type="text"
                    value={jalan}
                    onChange={(e) => setJalan(e.target.value)}
                    placeholder="Contoh: Jl. KH. Hasyim Asy'ari No. 12, RT 02 / RW 04"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>

              {/* Orang Tua & Wali */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Ayah Kandung
                  </label>
                  <input
                    type="text"
                    value={namaAyah}
                    onChange={(e) => setNamaAyah(e.target.value)}
                    placeholder="Nama lengkap ayah"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Ibu Kandung
                  </label>
                  <input
                    type="text"
                    value={namaIbu}
                    onChange={(e) => setNamaIbu(e.target.value)}
                    placeholder="Nama lengkap ibu"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Wali Penanggung Jawab <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={namaWali}
                    onChange={(e) => setNamaWali(e.target.value)}
                    placeholder="Nama wali santri"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    No. HP / WhatsApp Wali
                  </label>
                  <input
                    type="text"
                    value={kontakWali}
                    onChange={(e) => setKontakWali(e.target.value)}
                    placeholder="08xx-xxxx-xxxx"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 dark:border-[#19332A] pt-4">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#082c21] disabled:opacity-60"
            >
              <UserCheck className="h-4 w-4 text-[#D4AF37]" />
              {submitting ? 'Menyimpan Data Santri...' : 'Simpan & Daftarkan Santri Baru'}
            </button>
          </div>
        </form>
      )}

      {/* DAFTAR SANTRI TERDAFTAR */}
      <div className="rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A] p-6 shadow-sm light-card-shadow">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Direktori Santri Terdaftar ({filteredSantri.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Data penempatan kelas, daerah asrama, kamar, dan status keaktifan santri
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama, NIS, kelas, asrama..."
              className="w-full rounded-xl border border-slate-300 dark:border-[#214237] py-2 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
            />
          </div>
        </div>

        {filteredSantri.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D3E2DA] dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Belum ada data santri yang sesuai.
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#D3E2DA] dark:border-[#1E3B31] bg-[#F2F7F4] dark:bg-[#0A1914] text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  <th className="px-3.5 py-3 whitespace-nowrap">Santri & NIS</th>
                  <th className="px-3.5 py-3 whitespace-nowrap">Kelas / Halaqah</th>
                  <th className="px-3.5 py-3 whitespace-nowrap">Daerah / Asrama & Kamar</th>
                  <th className="px-3.5 py-3 whitespace-nowrap">Wali & Daerah Asal</th>
                  <th className="px-3.5 py-3 whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                {filteredSantri.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/80 dark:hover:bg-[#132B23]">
                    <td className="px-3.5 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        {s.fotoUrl ? (
                          <img
                            src={s.fotoUrl}
                            alt={s.nama}
                            className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
                          />
                        ) : (
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0B3D2E]/10 dark:bg-emerald-950/60 text-xs font-bold text-[#0B3D2E] dark:text-emerald-200">
                            {s.nama.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{s.nama}</div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            NIS: {s.nis} · {s.jenisKelamin}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap">
                      <div className="font-medium text-slate-800 dark:text-slate-100">{s.namaKelas}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {s.jenjang} {s.angkatan ? `· ${s.angkatan}` : ''}
                      </div>
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-100">
                        <DoorOpen className="h-3.5 w-3.5 text-[#0B3D2E] dark:text-emerald-200" />
                        {s.asrama}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Kamar: {s.kamar}</div>
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap">
                      <div className="font-medium text-slate-800 dark:text-slate-100">{s.namaWali}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {s.kabupaten || s.kotaAsal}
                      </div>
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap">
                      {canManage ? (
                        <select
                          value={s.status}
                          onChange={(e) =>
                            onUpdateSantriStatus(s.id, e.target.value as SantriRecord['status'])
                          }
                          className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                            s.status === 'aktif'
                              ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                              : s.status === 'pendaftar_baru'
                              ? 'border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                              : 'border-slate-200 dark:border-[#1E3B31] bg-slate-100 dark:bg-[#132B23] text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <option value="aktif">Aktif</option>
                          <option value="pendaftar_baru">Pendaftar Baru</option>
                          <option value="cuti">Cuti</option>
                        </select>
                      ) : (
                        <span className="rounded-full bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          {s.status}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default PsbRegistrationModule;