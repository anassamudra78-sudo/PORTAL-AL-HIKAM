import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  DoorOpen,
  Edit3,
  GraduationCap,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  DaerahAsramaRecord,
  KamarAsramaRecord,
  KelasRecord,
  SantriRecord,
} from '../../shared/types';

interface KelasAsramaManagerProps {
  initialTab?: 'kelas' | 'asrama';
  kelasList: KelasRecord[];
  daerahList: DaerahAsramaRecord[];
  kamarList: KamarAsramaRecord[];
  santriList: SantriRecord[];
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
}

export const KelasAsramaManager: React.FC<KelasAsramaManagerProps> = ({
  initialTab = 'kelas',
  kelasList,
  daerahList,
  kamarList,
  santriList,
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
}) => {
  const [activeTab, setActiveTab] = useState<'kelas' | 'asrama'>(initialTab);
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

  return (
    <div className="space-y-6">
      {/* Header & Switcher Tab */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Master Kelas / Halaqah & Daerah / Asrama Pesantren
          </h2>
          <p className="text-xs text-slate-500">
            Kelola daftar kelas, halaqah tahfidz, pembagian daerah asrama, serta nama kamar santri
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('kelas')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition ${
              activeTab === 'kelas'
                ? 'bg-[#0B3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GraduationCap className="h-4 w-4 text-[#D4AF37]" />
            Kelas & Halaqah ({kelasList.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('asrama')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition ${
              activeTab === 'asrama'
                ? 'bg-[#0B3D2E] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="h-4 w-4 text-[#D4AF37]" />
            Daerah / Asrama & Kamar ({daerahList.length} / {kamarList.length})
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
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
              className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-[#0B3D2E]">
                <Plus className="h-4 w-4" />
                Tambah Kelas / Halaqah Baru
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Nama Kelas / Halaqah *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaKelas}
                    onChange={(e) => setNamaKelas(e.target.value)}
                    placeholder="Contoh: Halaqah Tahfidz Al-Jazari / Kelas VII-A"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Program
                  </label>
                  <select
                    value={program}
                    onChange={(e) => setProgram(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                  >
                    <option value="Madrasah Diniyah">Madrasah Diniyah</option>
                    <option value="Tahfidz Al-Qur'an">Tahfidz Al-Qur'an</option>
                    <option value="Kajian Kitab Kuning">Kajian Kitab Kuning</option>
                    <option value="Pendidikan Formal">Pendidikan Formal</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Wali Kelas / Pengampu
                  </label>
                  <input
                    type="text"
                    value={ustadzNama}
                    onChange={(e) => setUstadzNama(e.target.value)}
                    placeholder="Nama Ustadz / Ustadzah"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Ruang / Lokasi
                  </label>
                  <input
                    type="text"
                    value={ruang}
                    onChange={(e) => setRuang(e.target.value)}
                    placeholder="Gedung Utama Lt. 2"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Kapasitas
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={kapasitasKelas}
                    onChange={(e) => setKapasitasKelas(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                  />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  value={jadwal}
                  onChange={(e) => setJadwal(e.target.value)}
                  placeholder="Jadwal belajar (contoh: Senin–Sabtu · 07.30–12.00)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none sm:w-96"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Kelas / Halaqah
                </button>
              </div>
            </form>
          )}

          {/* Daftar Kelas */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            {kelasList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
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
                      className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/60 p-4"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={editKelasData.namaKelas}
                            onChange={(e) =>
                              setEditKelasData({ ...editKelasData, namaKelas: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={editKelasData.program}
                            onChange={(e) =>
                              setEditKelasData({ ...editKelasData, program: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            value={editKelasData.ustadzNama}
                            onChange={(e) =>
                              setEditKelasData({ ...editKelasData, ustadzNama: e.target.value })
                            }
                            placeholder="Pengampu"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={editKelasData.ruang}
                              onChange={(e) =>
                                setEditKelasData({ ...editKelasData, ruang: e.target.value })
                              }
                              placeholder="Ruang"
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => setEditingKelasId(null)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600"
                            >
                              <X className="h-3 w-3" /> Batal
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditKelas(kls.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              <Check className="h-3 w-3" /> Simpan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <span className="rounded-md bg-[#0B3D2E]/10 px-2 py-0.5 text-[10px] font-bold text-[#0B3D2E]">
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
                                    className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-[#0B3D2E]"
                                    title="Edit Kelas"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveKelas(kls.id, kls.namaKelas)}
                                    className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-rose-600"
                                    title="Hapus Kelas"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                            <h4 className="mt-2 text-sm font-bold text-slate-900">
                              {kls.namaKelas}
                            </h4>
                            <p className="mt-1 text-xs text-slate-600">
                              Pengampu: <strong>{kls.ustadzNama}</strong>
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {kls.ruang} · {kls.jadwal}
                            </p>
                          </div>

                          <div className="mt-4 flex items-center justify-between border-t border-slate-200/80 pt-2.5 text-[11px]">
                            <span className="inline-flex items-center gap-1 font-semibold text-[#0B3D2E]">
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
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Building2 className="h-4 w-4 text-[#0B3D2E]" />
              <h3 className="text-sm font-bold text-slate-900">
                1. Daftar Daerah / Asrama ({daerahList.length})
              </h3>
            </div>

            {canManage && (
              <form onSubmit={handleAddDaerah} className="space-y-2.5 rounded-xl bg-slate-50 p-3.5">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Nama Daerah / Asrama *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaDaerah}
                    onChange={(e) => setNamaDaerah(e.target.value)}
                    placeholder="Contoh: Daerah A / Asrama Al-Ghazali"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Komplek
                    </label>
                    <select
                      value={komplek}
                      onChange={(e) => setKomplek(e.target.value as 'Putra' | 'Putri')}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                    >
                      <option value="Putra">Komplek Putra</option>
                      <option value="Putri">Komplek Putri</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Ketua / Pembina Daerah
                    </label>
                    <input
                      type="text"
                      value={pembinaDaerah}
                      onChange={(e) => setPembinaDaerah(e.target.value)}
                      placeholder="Nama Musyrif/ah"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0B3D2E] px-3 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5 text-[#D4AF37]" />
                  Tambah Daerah / Asrama
                </button>
              </form>
            )}

            {daerahList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500">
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
                          ? 'border-[#0B3D2E] bg-[#0B3D2E]/5'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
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
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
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
                              className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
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
                              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingDaerahId(null)}
                              className="rounded-lg border border-slate-300 px-2 py-1 text-[11px]"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditDaerah(d.id)}
                              className="rounded-lg bg-[#0B3D2E] px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              Simpan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-900">
                                {d.namaDaerah}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  d.komplek === 'Putri'
                                    ? 'bg-pink-50 text-pink-700'
                                    : 'bg-sky-50 text-sky-700'
                                }`}
                              >
                                {d.komplek}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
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
                                className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-[#0B3D2E]"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveDaerah(d.id, d.namaDaerah)}
                                className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-rose-600"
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
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <DoorOpen className="h-4 w-4 text-[#0B3D2E]" />
                <h3 className="text-sm font-bold text-slate-900">
                  2. Daftar Nama Kamar{' '}
                  {selectedDaerahId
                    ? `— ${
                        daerahList.find((d) => d.id === selectedDaerahId)?.namaDaerah || ''
                      }`
                    : ''}
                </h3>
              </div>
              <span className="text-xs font-semibold text-slate-500">
                {kamarForSelectedDaerah.length} Kamar
              </span>
            </div>

            {!selectedDaerahId ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-12 text-center text-xs text-slate-500">
                Buat dan pilih salah satu <strong>Daerah / Asrama</strong> di panel kiri untuk
                mengelola nama-nama kamarnya.
              </div>
            ) : (
              <>
                {canManage && (
                  <form
                    onSubmit={handleAddKamar}
                    className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-3.5 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-6">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                        Nama / Nomor Kamar *
                      </label>
                      <input
                        type="text"
                        required
                        value={namaKamar}
                        onChange={(e) => setNamaKamar(e.target.value)}
                        placeholder="Contoh: Kamar 01 / Kamar Abu Bakar"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                        Kapasitas Santri
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={kapasitasKamar}
                        onChange={(e) => setKapasitasKamar(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0B3D2E] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-end sm:col-span-3">
                      <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0B3D2E] px-3 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                      >
                        <Plus className="h-3.5 w-3.5 text-[#D4AF37]" />
                        Tambah Kamar
                      </button>
                    </div>
                  </form>
                )}

                {kamarForSelectedDaerah.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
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
                          className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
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
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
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
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              />
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingKamarId(null)}
                                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px]"
                                >
                                  Batal
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveEditKamar(km.id)}
                                  className="rounded-lg bg-[#0B3D2E] px-2.5 py-1 text-[11px] font-semibold text-white"
                                >
                                  Simpan
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-bold text-slate-900">
                                  {km.namaKamar}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500">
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
                                    className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-[#0B3D2E]"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveKamar(km.id, km.namaKamar)}
                                    className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-rose-600"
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
    </div>
  );
};

export default KelasAsramaManager;