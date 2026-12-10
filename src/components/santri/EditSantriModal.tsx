import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Camera, CheckCircle2, MapPin, Plus, QrCode, Trash2, Users } from 'lucide-react';
import type {
  DaerahAsramaRecord,
  JenjangRecord,
  KamarAsramaRecord,
  KelasRecord,
  SantriRecord,
} from '../../shared/types';
import { uploadSantriPhoto } from '../../lib/storage';
import { Modal } from '../ui/Primitives';

interface WilayahItem {
  id: string;
  name: string;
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

export interface EditSantriModalProps {
  open: boolean;
  santri: SantriRecord | null;
  kelasList: KelasRecord[];
  daerahList: DaerahAsramaRecord[];
  kamarList: KamarAsramaRecord[];
  jenjangList: JenjangRecord[];
  onClose: () => void;
  onSave: (id: string, payload: Record<string, unknown>) => Promise<void>;
}

export const EditSantriModal: React.FC<EditSantriModalProps> = ({
  open,
  santri,
  kelasList,
  daerahList,
  kamarList,
  jenjangList,
  onClose,
  onSave,
}) => {
  // 1. Akademik & Domisili
  const [kelasId, setKelasId] = useState('');
  const [jenjang, setJenjang] = useState('Tsanawiyah / VII');
  const [angkatan, setAngkatan] = useState('2026/2027');
  const [statusMasuk, setStatusMasuk] = useState<'BARU' | 'PINDAHAN'>('BARU');
  const [daerahId, setDaerahId] = useState('');
  const [kamarId, setKamarId] = useState('');
  const [status, setStatus] = useState<SantriRecord['status']>('aktif');
  const [qrCodeToken, setQrCodeToken] = useState('');

  // 2. Biodata Kependudukan
  const [nis, setNis] = useState('');
  const [nama, setNama] = useState('');
  const [jenisKelamin, setJenisKelamin] = useState<'Putra' | 'Putri'>('Putra');
  const [tempatLahir, setTempatLahir] = useState('');
  const [tanggalLahir, setTanggalLahir] = useState('');
  const [nik, setNik] = useState('');
  const [noKk, setNoKk] = useState('');

  // Wilayah Administrasi Berjenjang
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
  const [fotoUrl, setFotoUrl] = useState('');
  const [fotoInfo, setFotoInfo] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeJenjangOptions = useMemo(() => {
    const active = [...jenjangList]
      .filter((j) => j.aktif)
      .sort((a, b) => a.urutan - b.urutan);
    const base = active.length > 0 ? active : FALLBACK_JENJANG;
    if (jenjang && !base.some((j) => j.namaJenjang === jenjang)) {
      return [
        ...base,
        { id: 'custom-current', namaJenjang: jenjang, kode: '', urutan: 99, aktif: true },
      ];
    }
    return base;
  }, [jenjangList, jenjang]);

  const filteredKamar = useMemo(
    () => kamarList.filter((k) => k.daerahId === daerahId),
    [kamarList, daerahId]
  );

  // Muat daftar Provinsi Indonesia sekali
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
        // Gunakan FALLBACK_PROVINSI jika offline
      });
    return () => {
      active = false;
    };
  }, []);

  // Isi form saat modal dibuka untuk santri terpilih
  useEffect(() => {
    if (!open || !santri) return;
    setErrorMsg(null);
    setFotoInfo(null);

    const matchedKelas =
      kelasList.find((k) => k.id === santri.kelasId) ||
      kelasList.find((k) => k.namaKelas.toLowerCase() === santri.namaKelas.toLowerCase());
    setKelasId(matchedKelas?.id ?? santri.kelasId ?? '');

    setJenjang(santri.jenjang || 'Tsanawiyah / VII');
    setAngkatan(santri.angkatan || (santri.tahunMasuk ? `${santri.tahunMasuk}/${santri.tahunMasuk + 1}` : '2026/2027'));
    setStatusMasuk(santri.statusMasuk === 'PINDAHAN' ? 'PINDAHAN' : 'BARU');

    const matchedDaerah =
      daerahList.find((d) => d.id === santri.daerahId) ||
      daerahList.find((d) => d.namaDaerah.toLowerCase() === santri.asrama.toLowerCase());
    const resolvedDaerahId = matchedDaerah?.id ?? santri.daerahId ?? '';
    setDaerahId(resolvedDaerahId);

    const matchedKamar =
      kamarList.find((k) => k.id === santri.kamarId) ||
      kamarList.find(
        (k) =>
          (!resolvedDaerahId || k.daerahId === resolvedDaerahId) &&
          k.namaKamar.toLowerCase() === santri.kamar.toLowerCase()
      );
    setKamarId(matchedKamar?.id ?? santri.kamarId ?? '');

    setStatus(santri.status);
    setQrCodeToken(santri.qrCodeToken || '');

    setNis(santri.nis || '');
    setNama(santri.nama || '');
    setJenisKelamin(santri.jenisKelamin === 'Putri' ? 'Putri' : 'Putra');
    setTempatLahir(santri.tempatLahir || '');
    setTanggalLahir(santri.tanggalLahir || '');
    setNik(santri.nik || '');
    setNoKk(santri.noKk || '');

    const provName = santri.provinsi || '';
    const matchedProv = provName
      ? provinsiList.find((p) => p.name.toLowerCase() === provName.trim().toLowerCase())
      : undefined;
    setProvinsiId(matchedProv?.id ?? '');
    setProvinsiNama(provName);
    setKabupatenId('');
    setKabupatenNama(santri.kabupaten || santri.kotaAsal || '');
    setKecamatanId('');
    setKecamatanNama(santri.kecamatan || '');
    setDesaNama(santri.desa || '');
    setJalan(santri.jalan || '');

    setNamaAyah(santri.namaAyah || '');
    setNamaIbu(santri.namaIbu || '');
    setNamaWali(santri.namaWali || '');
    setKontakWali(santri.kontakWali || '');
    setFotoUrl(santri.fotoUrl || '');
  }, [open, santri, kelasList, daerahList, kamarList, provinsiList]);

  // Muat Kabupaten jika provinsiId tersedia tanpa menghapus teks lama
  useEffect(() => {
    setKabupatenList([]);
    if (!provinsiId) return;
    let active = true;
    fetch(`https://www.emsifa.com/api-wilayah-indonesia/api/regencies/${provinsiId}.json`)
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data: WilayahItem[]) => {
        if (!active || !Array.isArray(data)) return;
        setKabupatenList(data);
        if (kabupatenNama) {
          const found = data.find(
            (k) => k.name.toLowerCase() === kabupatenNama.trim().toLowerCase()
          );
          if (found) setKabupatenId(found.id);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [provinsiId, kabupatenNama]);

  // Muat Kecamatan jika kabupatenId tersedia
  useEffect(() => {
    setKecamatanList([]);
    if (!kabupatenId) return;
    let active = true;
    fetch(`https://www.emsifa.com/api-wilayah-indonesia/api/districts/${kabupatenId}.json`)
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data: WilayahItem[]) => {
        if (!active || !Array.isArray(data)) return;
        setKecamatanList(data);
        if (kecamatanNama) {
          const found = data.find(
            (kc) => kc.name.toLowerCase() === kecamatanNama.trim().toLowerCase()
          );
          if (found) setKecamatanId(found.id);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [kabupatenId, kecamatanNama]);

  // Muat Desa jika kecamatanId tersedia
  useEffect(() => {
    setDesaList([]);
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
    if (!santri) return;
    setErrorMsg(null);

    const trimmedNis = nis.trim();
    if (!trimmedNis) {
      setErrorMsg('NIS santri wajib diisi.');
      return;
    }
    if (!nama.trim() || !namaWali.trim()) {
      setErrorMsg('Nama Lengkap Santri dan Nama Wali Santri wajib diisi.');
      return;
    }

    setSaving(true);
    try {
      await onSave(santri.id, {
        nis: trimmedNis,
        nama: nama.trim(),
        jenisKelamin,
        kelasId: kelasId || undefined,
        jenjang,
        angkatan: angkatan.trim(),
        statusMasuk,
        daerahId: daerahId || undefined,
        kamarId: kamarId || undefined,
        tempatLahir: tempatLahir.trim(),
        tanggalLahir,
        nik: nik.trim(),
        noKk: noKk.trim(),
        provinsi: provinsiNama.trim(),
        kabupaten: kabupatenNama.trim(),
        kecamatan: kecamatanNama.trim(),
        desa: desaNama.trim(),
        jalan: jalan.trim(),
        kotaAsal: kabupatenNama.trim() || provinsiNama.trim() || santri.kotaAsal || 'Indonesia',
        namaAyah: namaAyah.trim(),
        namaIbu: namaIbu.trim(),
        namaWali: namaWali.trim(),
        kontakWali: kontakWali.trim(),
        fotoUrl: fotoUrl || '',
        status,
        qrCodeToken: qrCodeToken.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan perubahan data santri.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit Data Santri"
      subtitle={
        santri
          ? `Perbarui data induk ${santri.nama} (NIS ${santri.nis}) secara lengkap.`
          : undefined
      }
      maxWidth="max-w-4xl"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {errorMsg && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* KOLOM KIRI: AKADEMIK, DOMISILI, STATUS & FOTO */}
          <div className="space-y-4 rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-slate-50/70 dark:bg-[#0A1914] p-4 xl:col-span-5">
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-[#1E3B31] pb-2">
              <Building2 className="h-4 w-4 text-[#0B3D2E] dark:text-emerald-200" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#0B3D2E] dark:text-emerald-200">
                1. Penempatan, Status &amp; Kartu
              </h4>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Kelas / Halaqah
              </label>
              <select
                value={kelasId}
                onChange={(e) => setKelasId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
              >
                <option value="">
                  {kelasList.length === 0
                    ? '-- Belum ada kelas --'
                    : '-- Pilih Kelas / Halaqah --'}
                </option>
                {kelasList.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.namaKelas} ({k.program})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Jenjang Pendidikan
              </label>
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
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Angkatan
                </label>
                <input
                  type="text"
                  value={angkatan}
                  onChange={(e) => setAngkatan(e.target.value)}
                  placeholder="2026/2027"
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Status Masuk
                </label>
                <select
                  value={statusMasuk}
                  onChange={(e) => setStatusMasuk(e.target.value as 'BARU' | 'PINDAHAN')}
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                >
                  <option value="BARU">SANTRI BARU</option>
                  <option value="PINDAHAN">PINDAHAN / MUTASI</option>
                </select>
              </div>
            </div>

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
                <option value="">-- Pilih Daerah / Asrama --</option>
                {daerahList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.namaDaerah} ({d.komplek})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Nama Kamar
              </label>
              <select
                value={kamarId}
                onChange={(e) => setKamarId(e.target.value)}
                disabled={!daerahId}
                className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none disabled:bg-slate-100 dark:disabled:bg-[#08130F] disabled:text-slate-400"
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Status Santri
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as SantriRecord['status'])}
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                >
                  <option value="aktif">Aktif</option>
                  <option value="cuti">Cuti</option>
                  <option value="alumni">Alumni</option>
                  <option value="pendaftar_baru">Pendaftar PSB</option>
                </select>
              </div>
              <div>
                <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <QrCode className="h-3 w-3 text-[#0B3D2E] dark:text-[#D4AF37]" />
                  Token QR Kartu
                </label>
                <input
                  type="text"
                  value={qrCodeToken}
                  onChange={(e) => setQrCodeToken(e.target.value)}
                  placeholder="QR-ALHIKAM-..."
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                />
              </div>
            </div>

            {/* Pas Foto Santri */}
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] p-3.5">
              <div className="flex items-center gap-3">
                {fotoUrl ? (
                  <img
                    src={fotoUrl}
                    alt="Pas Foto Santri"
                    className="h-14 w-14 rounded-full object-cover border border-[#D4AF37]/60 shrink-0"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#0B3D2E]/10 border border-[#D4AF37]/50 text-[#0B3D2E] dark:bg-emerald-950/60 dark:text-emerald-200">
                    <Camera className="h-5 w-5" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Pas Foto Santri
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    JPG/PNG untuk profil tabel &amp; kartu identitas
                  </p>
                  {fotoInfo && (
                    <p className="mt-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      {fotoInfo}
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-100 dark:bg-[#132B23] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1B3D32]">
                      <Plus className="h-3 w-3" />
                      {fotoUrl ? 'Ganti Foto' : 'Unggah Foto'}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                    </label>
                    {fotoUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setFotoUrl('');
                          setFotoInfo(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-800/60 px-2 py-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        Hapus Foto
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* KOLOM KANAN: BIODATA, WILAYAH & WALI */}
          <div className="space-y-4 xl:col-span-7">
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-[#1E3B31] pb-2">
              <Users className="h-4 w-4 text-[#0B3D2E] dark:text-emerald-200" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#0B3D2E] dark:text-emerald-200">
                2. Biodata Kependudukan, Alamat &amp; Wali Santri
              </h4>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  NIS <span className="text-rose-600 dark:text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={nis}
                  onChange={(e) => setNis(e.target.value)}
                  placeholder="Contoh: 0110"
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                />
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
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Jenis Kelamin
                </label>
                <select
                  value={jenisKelamin}
                  onChange={(e) => setJenisKelamin(e.target.value as 'Putra' | 'Putri')}
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                >
                  <option value="Putra">Putra (L)</option>
                  <option value="Putri">Putri (P)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Tempat Lahir
                </label>
                <input
                  type="text"
                  value={tempatLahir}
                  onChange={(e) => setTempatLahir(e.target.value)}
                  placeholder="Kota/Kab. lahir"
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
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
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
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
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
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
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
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
                      setKabupatenId('');
                      setKabupatenNama('');
                      setKecamatanId('');
                      setKecamatanNama('');
                      setDesaNama('');
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="">
                      {provinsiNama ? `${provinsiNama} (pilih untuk ubah)` : '-- Pilih Provinsi --'}
                    </option>
                    {provinsiList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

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
                        setKecamatanId('');
                        setKecamatanNama('');
                        setDesaNama('');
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
                      placeholder="Ketik Kabupaten / Kota"
                      className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                    />
                  )}
                </div>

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
                        setDesaNama('');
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
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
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
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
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
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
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
                  className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 dark:border-[#19332A] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-xs font-semibold text-[#4C635A] dark:text-slate-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer disabled:opacity-60"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#082c21] px-5 py-2 text-xs font-bold text-white shadow-sm transition cursor-pointer disabled:opacity-60"
          >
            <CheckCircle2 className="h-4 w-4 text-[#D4AF37]" />
            {saving ? 'Menyimpan Perubahan...' : 'Simpan Perubahan'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
