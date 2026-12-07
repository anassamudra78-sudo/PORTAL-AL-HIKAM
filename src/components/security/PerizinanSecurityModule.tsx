import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  DoorOpen,
  Home,
  Lock,
  QrCode,
  ScanFace,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { FaceGatewayPanel } from './FaceGatewayPanel';
import type {
  PerizinanRecord,
  SantriRecord,
  UserAccount,
  VerificationMethod,
} from '../../shared/types';
import { apiRequest } from '../../lib/api';
import {
  formatDateTimeId,
  formatLateness,
  formatVerificationMethod,
  getPerizinanStatusLabel,
} from '../../lib/format';
import {
  DataPanel,
  DeterministicQR,
  EmptyState,
  Modal,
  StatusIndicator,
} from '../ui/Primitives';

const MANUAL_REASONS = [
  'Kartu QR santri hilang atau tertinggal di asrama/kendaraan wali.',
  'Kode QR pada kartu rusak, pudar, atau tidak terbaca pemindai.',
  'Wajah tidak dapat dipindai / fitur biometrik sedang non-aktif.',
  'Penjemputan darurat oleh wali santri dengan verifikasi KTP fisik.',
];

const QUICK_IZIN_KELUAR_REASONS: Array<{
  label: string;
  jenis: PerizinanRecord['jenisIzin'];
  tujuan: string;
  alasan: string;
}> = [
  {
    label: 'Berobat / Periksa Klinik',
    jenis: 'Izin Berobat',
    tujuan: 'Klinik / Puskesmas Terdekat',
    alasan: 'Berobat dan pemeriksaan kesehatan santri.',
  },
  {
    label: 'Beli Kitab / Perlengkapan',
    jenis: 'Izin Kegiatan Luar',
    tujuan: 'Toko Kitab & Perlengkapan Santri',
    alasan: 'Membeli kebutuhan kitab pelajaran dan perlengkapan harian santri.',
  },
  {
    label: 'Urusan Keluarga Sebentar',
    jenis: 'Izin Urusan Keluarga',
    tujuan: 'Area Sekitar Kemayoran',
    alasan: 'Menemui orang tua / wali untuk keperluan keluarga singkat.',
  },
  {
    label: 'Administrasi / Sekolah',
    jenis: 'Izin Kegiatan Luar',
    tujuan: 'Instansi / Sekolah Terkait',
    alasan: 'Mengurus keperluan administrasi kependidikan santri.',
  },
];

const QUICK_IZIN_PULANG_REASONS: Array<{
  label: string;
  jenis: PerizinanRecord['jenisIzin'];
  tujuan: string;
  alasan: string;
}> = [
  {
    label: 'Pulang ke Rumah (Sambang)',
    jenis: 'Izin Pulang',
    tujuan: 'Kediaman Orang Tua / Wali',
    alasan: 'Izin pulang ke rumah bersama orang tua / wali sesuai jadwal.',
  },
  {
    label: 'Acara Keluarga / Hajatan',
    jenis: 'Izin Pulang',
    tujuan: 'Kediaman Keluarga',
    alasan: 'Menghadiri acara penting keluarga di rumah.',
  },
  {
    label: 'Sakit (Rawat di Rumah)',
    jenis: 'Izin Pulang',
    tujuan: 'Kediaman Orang Tua / Rumah Sakit',
    alasan: 'Istirahat pemulihan kesehatan di rumah atas rekomendasi pengurus kesehatan.',
  },
];

function getDefaultDateTimeInputs(isPulang: boolean): { keluar: string; kembali: string } {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');

  const returnDate = new Date(now);
  if (isPulang) {
    returnDate.setDate(returnDate.getDate() + 2);
  }
  const rYyyy = returnDate.getFullYear();
  const rMm = String(returnDate.getMonth() + 1).padStart(2, '0');
  const rDd = String(returnDate.getDate()).padStart(2, '0');

  return {
    keluar: `${yyyy}-${mm}-${dd}T${hh}:${min}`,
    kembali: `${rYyyy}-${rMm}-${rDd}T17:00`,
  };
}

export function PerizinanSecurityModule({
  user,
  perizinanList,
  santriList,
  canVerify,
  securityRestrictionLabel,
  onReload,
}: {
  user: UserAccount;
  perizinanList: PerizinanRecord[];
  santriList: SantriRecord[];
  canVerify: boolean;
  securityRestrictionLabel?: string;
  onReload: () => Promise<void>;
}) {
  const [categoryFilter, setCategoryFilter] = useState<'semua' | 'izin_keluar' | 'izin_pulang'>(
    'semua'
  );
  const [statusFilter, setStatusFilter] = useState<string>('semua');
  const [createOpen, setCreateOpen] = useState(false);
  const [posGerbangOpen, setPosGerbangOpen] = useState(false);
  const [verifyModal, setVerifyModal] = useState<{
    izin: PerizinanRecord;
    phase: 'checkout' | 'checkin';
  } | null>(null);

  // Create form state (Step 1: Kamar -> Step 2: Santri -> Step 3: Alasan -> Step 4: Jam)
  const [selectedKamarKey, setSelectedKamarKey] = useState<string>('SEMUA');
  const [selectedSantriId, setSelectedSantriId] = useState(santriList[0]?.id ?? '');
  const [kategoriForm, setKategoriForm] = useState<'izin_keluar' | 'izin_pulang'>('izin_keluar');
  const [jenisIzin, setJenisIzin] = useState<PerizinanRecord['jenisIzin']>('Izin Berobat');
  const [tujuan, setTujuan] = useState('');
  const [alasan, setAlasan] = useState('');
  const [penjemput, setPenjemput] = useState('');
  const [waktuKeluarRencana, setWaktuKeluarRencana] = useState(
    () => getDefaultDateTimeInputs(false).keluar
  );
  const [batasKembali, setBatasKembali] = useState(
    () => getDefaultDateTimeInputs(false).kembali
  );
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Verification modal state
  const [method, setMethod] = useState<VerificationMethod>('qr_code');
  const [qrInput, setQrInput] = useState('');
  const [petugasIdentitas, setPetugasIdentitas] = useState(
    `${user.nama} (${user.kodeIdentitas})`
  );
  const [alasanManual, setAlasanManual] = useState('');
  const [waktuAktual, setWaktuAktual] = useState('');
  const [catatanPetugas, setCatatanPetugas] = useState('');
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const kamarOptions = useMemo(() => {
    const map = new Map<string, { key: string; label: string; count: number }>();
    santriList.forEach((s) => {
      const key = `${s.asrama}||${s.kamar}`;
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, {
          key,
          label: `${s.asrama} · Kamar ${s.kamar}`,
          count: 1,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [santriList]);

  const santriInSelectedKamar = useMemo(() => {
    if (!selectedKamarKey || selectedKamarKey === 'SEMUA') return santriList;
    return santriList.filter((s) => `${s.asrama}||${s.kamar}` === selectedKamarKey);
  }, [santriList, selectedKamarKey]);

  const izinKeluarList = useMemo(
    () => perizinanList.filter((i) => i.jenisIzin !== 'Izin Pulang'),
    [perizinanList]
  );

  const izinPulangList = useMemo(
    () => perizinanList.filter((i) => i.jenisIzin === 'Izin Pulang'),
    [perizinanList]
  );

  const filteredList = useMemo(() => {
    let base = perizinanList;
    if (categoryFilter === 'izin_keluar') {
      base = izinKeluarList;
    } else if (categoryFilter === 'izin_pulang') {
      base = izinPulangList;
    }

    if (statusFilter === 'semua') return base;
    if (statusFilter === 'terlambat') {
      return base.filter((i) => i.keterlambatanMenit > 0);
    }
    return base.filter((i) => i.status === statusFilter);
  }, [perizinanList, izinKeluarList, izinPulangList, categoryFilter, statusFilter]);

  const openCreateModal = (defaultCat: 'izin_keluar' | 'izin_pulang' = 'izin_keluar') => {
    const firstKamar = kamarOptions[0]?.key ?? 'SEMUA';
    setSelectedKamarKey(firstKamar);
    const firstSantri =
      firstKamar === 'SEMUA'
        ? santriList[0]
        : santriList.find((s) => `${s.asrama}||${s.kamar}` === firstKamar) ?? santriList[0];
    setSelectedSantriId(firstSantri?.id ?? '');

    const isPulang = defaultCat === 'izin_pulang';
    setKategoriForm(defaultCat);
    setJenisIzin(isPulang ? 'Izin Pulang' : 'Izin Berobat');
    setTujuan('');
    setAlasan('');
    setPenjemput(user.role === 'wali_santri' ? `${user.nama} (${user.hubunganWali ?? 'Wali'})` : '');
    const times = getDefaultDateTimeInputs(isPulang);
    setWaktuKeluarRencana(times.keluar);
    setBatasKembali(times.kembali);
    setCreateOpen(true);
  };

  const openVerification = (izin: PerizinanRecord, phase: 'checkout' | 'checkin') => {
    setMethod('qr_code');
    setQrInput('');
    setPetugasIdentitas(`${user.nama} (${user.kodeIdentitas})`);
    setAlasanManual('');
    setCatatanPetugas('');
    setVerifyError(null);
    const defaultTime =
      phase === 'checkout'
        ? izin.waktuKeluarRencana.slice(0, 16)
        : izin.batasKembali.slice(0, 16);
    setWaktuAktual(defaultTime);
    setVerifyModal({ izin, phase });
  };

  const handleDecision = async (izinId: string, decision: 'disetujui' | 'ditolak') => {
    setFeedback(null);
    try {
      await apiRequest(`/api/perizinan/${izinId}/decision`, {
        method: 'PATCH',
        body: { decision },
      });
      await onReload();
      setFeedback(
        decision === 'disetujui'
          ? 'Permohonan izin telah disetujui dan siap diverifikasi di gerbang.'
          : 'Permohonan izin ditolak.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal memperbarui keputusan izin.');
    }
  };

  const handleCreateIzin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiRequest('/api/perizinan', {
        method: 'POST',
        body: {
          santriId: selectedSantriId || santriInSelectedKamar[0]?.id || santriList[0]?.id,
          jenisIzin,
          tujuan,
          alasan,
          penjemput,
          waktuKeluarRencana: `${waktuKeluarRencana}:00`,
          batasKembali: `${batasKembali}:00`,
        },
      });
      setCreateOpen(false);
      setTujuan('');
      setAlasan('');
      setPenjemput('');
      await onReload();
      setFeedback(
        jenisIzin === 'Izin Pulang'
          ? 'Data Izin Pulang santri berhasil dicatat dalam sistem.'
          : 'Data Izin Keluar Sementara santri berhasil dicatat dalam sistem.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal mengajukan izin.');
    } finally {
      setSubmitting(false);
    }
  };

  const submitGateVerification = async ({
    izin,
    phase,
    metodeOverride,
  }: {
    izin: PerizinanRecord;
    phase: 'checkout' | 'checkin';
    metodeOverride?: VerificationMethod;
  }) => {
    const activeMethod = metodeOverride ?? method;
    const defaultTime =
      phase === 'checkout'
        ? izin.waktuKeluarRencana.slice(0, 16)
        : new Date().toISOString().slice(0, 16);
    const chosenWaktu = waktuAktual || defaultTime;

    const endpoint =
      phase === 'checkout'
        ? `/api/perizinan/${izin.id}/verify-checkout`
        : `/api/perizinan/${izin.id}/verify-checkin`;

    await apiRequest(endpoint, {
      method: 'POST',
      body: {
        metode: activeMethod,
        qrToken: qrInput,
        petugasIdentitas: petugasIdentitas || `${user.nama} (${user.kodeIdentitas})`,
        alasanManual,
        waktuAktual: chosenWaktu.length === 16 ? `${chosenWaktu}:00` : chosenWaktu,
        catatanPetugas,
      },
    });
    setVerifyModal(null);
    setPosGerbangOpen(false);
    await onReload();
    setFeedback(
      phase === 'checkout'
        ? `Verifikasi keluar ${izin.namaSantri} berhasil dicatat (${
            activeMethod === 'face_recognition' ? 'Face Recognition' : activeMethod === 'qr_code' ? 'QR Code' : 'Manual'
          }).`
        : `Verifikasi kembali ${izin.namaSantri} berhasil dicatat beserta status ketepatan waktu.`
    );
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyModal) return;
    setVerifyError(null);

    if (method === 'face_recognition') {
      setVerifyError(
        'Silakan nyalakan kamera dan tekan tombol Cocokkan Wajah pada panel Face Recognition di atas, atau pilih metode QR Code / Manual.'
      );
      return;
    }

    setSubmitting(true);
    try {
      await submitGateVerification({
        izin: verifyModal.izin,
        phase: verifyModal.phase,
      });
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Verifikasi gagal diproses.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeModalSantri = verifyModal
    ? santriList.find((s) => s.id === verifyModal.izin.santriId)
    : null;

  const keluarSedangDiLuar = izinKeluarList.filter((i) => i.status === 'sedang_keluar').length;
  const pulangSedangDiRumah = izinPulangList.filter((i) => i.status === 'sedang_keluar').length;

  return (
    <div className="space-y-6">
      {/* Header Banner & Action Buttons */}
      <div className="bg-[#F3FAF6] dark:bg-[#10261F] border border-[#CFE4D8] dark:border-emerald-800/70 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-[#0C3B2E] dark:text-emerald-200 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm text-[#1F352D] dark:text-slate-100 leading-relaxed">
            <span className="font-semibold text-[#0C3B2E] dark:text-emerald-200">
              Sistem Keamanan Gerbang 3 Metode Verifikasi:
            </span>{' '}
            Mendukung pemindaian <span className="font-medium">QR Code</span>,{' '}
            <span className="font-medium">Face Recognition (Kamera Pos Gerbang)</span>, dan{' '}
            <span className="font-medium">Verifikasi Manual Petugas</span> dengan pemisahan
            pencatatan <span className="font-semibold text-[#0C3B2E] dark:text-emerald-200">Izin Keluar Sementara</span>{' '}
            dan <span className="font-semibold text-[#9A721A] dark:text-[#E8C55A]">Izin Pulang</span>.
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canVerify ? (
            <button
              type="button"
              onClick={() => setPosGerbangOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D4AF37]/70 bg-[#FDF9EE] dark:bg-[#132B23] hover:bg-[#F7EED3] dark:hover:bg-[#1B3D32] text-[#7A5910] dark:text-[#E8C55A] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <ScanFace className="w-3.5 h-3.5" />
              <span>Pos Gerbang Wajah</span>
            </button>
          ) : (
            securityRestrictionLabel && (
              <span
                aria-disabled="true"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300/80 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-xs font-semibold cursor-not-allowed whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>{securityRestrictionLabel}</span>
              </span>
            )
          )}
          <button
            type="button"
            onClick={() => openCreateModal('izin_keluar')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-white dark:bg-[#0D201A] hover:bg-[#E5F3EC] dark:hover:bg-[#1B3D32] text-[#0C3B2E] dark:text-emerald-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <DoorOpen className="w-3.5 h-3.5" />
            <span>+ Catat Izin Keluar</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal('izin_pulang')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Home className="w-3.5 h-3.5 text-[#E3BA54]" />
            <span>+ Ajukan Izin Pulang</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
          {feedback}
        </div>
      )}

      {/* Pemisahan Kategori Utama: Izin Keluar Sementara vs. Izin Pulang */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setCategoryFilter('semua')}
          className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
            categoryFilter === 'semua'
              ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white shadow-xs'
              : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E]/50 text-[#14241E] dark:text-slate-100'
          }`}
        >
          <div className="text-[11px] font-semibold opacity-80">Semua Log Perizinan</div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="font-display text-2xl font-bold tabular-nums">
              {perizinanList.length}
            </span>
            <span className="text-[11px] opacity-85">
              {keluarSedangDiLuar + pulangSedangDiRumah} aktif di luar
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCategoryFilter('izin_keluar')}
          className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
            categoryFilter === 'izin_keluar'
              ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white shadow-xs'
              : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E]/50 text-[#14241E] dark:text-slate-100'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <DoorOpen className="w-3.5 h-3.5" />
              Izin Keluar Sementara
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] ${
                categoryFilter === 'izin_keluar'
                  ? 'bg-white/15 text-white'
                  : 'bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-emerald-200'
              }`}
            >
              {keluarSedangDiLuar} di luar
            </span>
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="font-display text-2xl font-bold tabular-nums">
              {izinKeluarList.length}
            </span>
            <span className="text-[11px] opacity-80">Berobat, beli kitab, urusan singkat</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCategoryFilter('izin_pulang')}
          className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
            categoryFilter === 'izin_pulang'
              ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white shadow-xs'
              : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E]/50 text-[#14241E] dark:text-slate-100'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <Home className="w-3.5 h-3.5" />
              Izin Pulang ke Rumah
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] ${
                categoryFilter === 'izin_pulang'
                  ? 'bg-[#E3BA54] text-[#06211A]'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-[#9A721A] dark:text-[#E8C55A]'
              }`}
            >
              {pulangSedangDiRumah} sedang pulang
            </span>
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="font-display text-2xl font-bold tabular-nums">
              {izinPulangList.length}
            </span>
            <span className="text-[11px] opacity-80">Pulang sambang & keperluan rumah</span>
          </div>
        </button>
      </div>

      {/* Filter Status Segmented Bar */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg w-fit">
        {[
          { id: 'semua', label: 'Semua Status' },
          { id: 'menunggu_persetujuan', label: 'Menunggu' },
          { id: 'disetujui', label: 'Siap Keluar' },
          { id: 'sedang_keluar', label: 'Sedang Keluar / Pulang' },
          { id: 'terlambat', label: 'Terlambat' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === tab.id
                ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 font-semibold shadow-xs'
                : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main Perizinan Table */}
      <DataPanel
        title={
          categoryFilter === 'izin_pulang'
            ? 'Daftar & Log Izin Pulang Santri'
            : categoryFilter === 'izin_keluar'
            ? 'Daftar & Log Izin Keluar Sementara'
            : 'Daftar & Log Verifikasi Perizinan Santri'
        }
        subtitle="Audit lengkap jadwal, metode verifikasi gerbang, identitas petugas, serta perhitungan keterlambatan."
        noPadding
      >
        {filteredList.length === 0 ? (
          <EmptyState
            title="Belum ada catatan perizinan pada filter ini"
            description="Ubah filter kategori/status atau buat pencatatan perizinan baru."
          />
        ) : (
          <>
            {/* Tampilan Kartu Khusus Mobile (< 768px) */}
            <div className="md:hidden space-y-3 p-3.5">
              {filteredList.map((izin) => {
                const isPulang = izin.jenisIzin === 'Izin Pulang';
                const st = getPerizinanStatusLabel(
                  izin.status,
                  isPulang ? 'izin_pulang' : 'izin_keluar'
                );
                const statusPillClass =
                  st.tone === 'success'
                    ? 'bg-emerald-100 dark:bg-emerald-950/70 text-[#157347] dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70'
                    : st.tone === 'danger'
                    ? 'bg-rose-100 dark:bg-rose-950/70 text-[#B91C1C] dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/70'
                    : st.tone === 'warning'
                    ? 'bg-amber-100 dark:bg-amber-950/70 text-[#9A6700] dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70'
                    : 'bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/70';

                const activeMethod = izin.metodeVerifikasiKembali ?? izin.metodeVerifikasiKeluar;
                const activePetugas = izin.metodeVerifikasiKembali
                  ? izin.petugasKembali
                  : izin.petugasKeluar;
                const hasPendingOrGatePhase =
                  izin.status === 'menunggu_persetujuan' ||
                  izin.status === 'disetujui' ||
                  izin.status === 'sedang_keluar';
                const hasGateActions = canVerify && hasPendingOrGatePhase;

                return (
                  <div
                    key={izin.id}
                    className="rounded-2xl bg-white dark:bg-[#0D201A] border border-slate-200/80 dark:border-[#1E3B31] p-3.5 shadow-xs space-y-3"
                  >
                    {/* Baris Atas */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-[#0C3B2E] dark:text-emerald-200 leading-snug">
                          {izin.namaSantri}
                        </div>
                        <div className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5 leading-snug font-mono tabular-nums">
                          {izin.kodeIzin} · NIS {izin.nisSantri} · {izin.asrama}
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0 whitespace-nowrap ${statusPillClass}`}
                      >
                        {st.label}
                      </span>
                    </div>

                    {/* Baris Tengah */}
                    <div className="space-y-2.5">
                      <div className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isPulang
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-[#9A721A] dark:text-[#E8C55A]'
                                : 'bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-emerald-200'
                            }`}
                          >
                            {isPulang ? (
                              <Home className="w-3 h-3" />
                            ) : (
                              <DoorOpen className="w-3 h-3" />
                            )}
                            {isPulang ? 'Izin Pulang' : 'Izin Keluar'}
                          </span>
                          {!isPulang && (
                            <span className="text-[11px] font-medium text-[#526B61] dark:text-slate-300">
                              ({izin.jenisIzin})
                            </span>
                          )}
                        </div>
                        {izin.tujuan && (
                          <div className="text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200">
                            Tujuan: {izin.tujuan}
                          </div>
                        )}
                        <div className="text-xs text-[#4C635A] dark:text-slate-300 leading-snug">
                          {izin.alasan}
                        </div>
                        {izin.penjemput && (
                          <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                            Penjemput: {izin.penjemput}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-[#132B23] p-2.5 text-[11px]">
                        <div className="min-w-0">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#647D73] dark:text-slate-400">
                            Keluar
                          </div>
                          <div className="mt-0.5 font-mono tabular-nums text-[10.5px] leading-tight text-[#14241E] dark:text-slate-100 break-words">
                            {izin.waktuKeluarAktual
                              ? formatDateTimeId(izin.waktuKeluarAktual)
                              : `Rencana ${formatDateTimeId(izin.waktuKeluarRencana)}`}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#647D73] dark:text-slate-400">
                            Batas
                          </div>
                          <div className="mt-0.5 font-mono tabular-nums text-[10.5px] leading-tight font-semibold text-[#9A721A] dark:text-[#E8C55A] break-words">
                            {formatDateTimeId(izin.batasKembali)}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#647D73] dark:text-slate-400">
                            Kembali
                          </div>
                          <div className="mt-0.5 font-mono tabular-nums text-[10.5px] leading-tight text-[#14241E] dark:text-slate-100 break-words">
                            {formatDateTimeId(izin.waktuKembaliAktual)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Baris Bawah */}
                    <div className="pt-2.5 border-t border-slate-100 dark:border-emerald-900/50 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="text-[11px] font-medium text-[#526B61] dark:text-slate-300">
                        {activeMethod ? (
                          <span>
                            {formatVerificationMethod(activeMethod)}
                            {activePetugas ? ` · ${activePetugas}` : ''}
                          </span>
                        ) : (
                          <span className="text-[#647D73] dark:text-slate-400">
                            Belum diverifikasi gerbang
                          </span>
                        )}
                      </div>
                      {izin.waktuKembaliAktual ? (
                        <span
                          className={`text-[11px] font-semibold tabular-nums ${
                            izin.keterlambatanMenit > 0
                              ? 'text-[#B91C1C] dark:text-rose-300'
                              : 'text-[#157347] dark:text-emerald-300'
                          }`}
                        >
                          {formatLateness(izin.keterlambatanMenit)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[#647D73] dark:text-slate-400">
                          {izin.disetujuiOleh ? `Disetujui: ${izin.disetujuiOleh}` : 'Menunggu proses'}
                        </span>
                      )}
                    </div>

                    {hasGateActions && (
                      <div className="pt-2 border-t border-slate-100 dark:border-emerald-900/50 flex flex-wrap items-center justify-end gap-1.5">
                        {izin.status === 'menunggu_persetujuan' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleDecision(izin.id, 'disetujui')}
                              className="px-2.5 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] text-white text-[11px] font-semibold hover:bg-[#134E3D] cursor-pointer"
                            >
                              Setujui
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDecision(izin.id, 'ditolak')}
                              className="px-2.5 py-1.5 rounded-md border border-[#E5C5C5] dark:border-rose-800/60 text-[#B91C1C] dark:text-rose-300 text-[11px] font-medium hover:bg-[#FEF2F2] dark:hover:bg-rose-950/60 cursor-pointer"
                            >
                              Tolak
                            </button>
                          </>
                        )}
                        {izin.status === 'disetujui' && (
                          <button
                            type="button"
                            onClick={() => openVerification(izin, 'checkout')}
                            className="px-3 py-1.5 rounded-md bg-[#C99A2E] hover:bg-[#B08320] text-[#06211A] text-[11px] font-bold cursor-pointer"
                          >
                            Verifikasi Keluar
                          </button>
                        )}
                        {izin.status === 'sedang_keluar' && (
                          <button
                            type="button"
                            onClick={() => openVerification(izin, 'checkin')}
                            className="px-3 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Verifikasi Kembali
                          </button>
                        )}
                      </div>
                    )}
                    {!canVerify && securityRestrictionLabel && hasPendingOrGatePhase && (
                      <div className="pt-2 border-t border-slate-100 dark:border-emerald-900/50 flex items-center justify-end">
                        <span
                          aria-disabled="true"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 text-[11px] font-semibold cursor-not-allowed"
                        >
                          <Lock className="w-3 h-3 shrink-0" />
                          <span>{securityRestrictionLabel}</span>
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Tabel Desktop & Tablet (>= 768px) — Tidak Diubah */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                    <th className="py-3 px-4">Santri & Kode Izin</th>
                    <th className="py-3 px-4">Kategori & Alasan</th>
                    <th className="py-3 px-4">Keluar / Batas / Kembali</th>
                    <th className="py-3 px-4">Verifikasi & Petugas</th>
                    <th className="py-3 px-4">Status & Keterlambatan</th>
                    {(canVerify || Boolean(securityRestrictionLabel)) && (
                      <th className="py-3 px-4 text-right">Aksi Gerbang</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                  {filteredList.map((izin) => {
                    const isPulang = izin.jenisIzin === 'Izin Pulang';
                    const st = getPerizinanStatusLabel(
                      izin.status,
                      isPulang ? 'izin_pulang' : 'izin_keluar'
                    );
                    return (
                      <tr key={izin.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23] align-top">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{izin.namaSantri}</div>
                          <div className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                            {izin.kodeIzin} · NIS {izin.nisSantri}
                          </div>
                          <div className="text-[11px] text-[#647D73] dark:text-slate-400">{izin.asrama}</div>
                        </td>

                        <td className="py-3.5 px-4 max-w-[250px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                isPulang
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-[#9A721A] dark:text-[#E8C55A]'
                                  : 'bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-emerald-200'
                              }`}
                            >
                              {isPulang ? (
                                <Home className="w-3 h-3" />
                              ) : (
                                <DoorOpen className="w-3 h-3" />
                              )}
                              {isPulang ? 'Izin Pulang' : 'Izin Keluar'}
                            </span>
                            {!isPulang && (
                              <span className="text-[11px] font-medium text-[#526B61] dark:text-slate-300">
                                ({izin.jenisIzin})
                              </span>
                            )}
                          </div>
                          {izin.tujuan && (
                            <div className="text-[11px] font-medium text-[#0C3B2E] dark:text-emerald-200 mt-1">
                              Tujuan: {izin.tujuan}
                            </div>
                          )}
                          <div className="text-[#4C635A] dark:text-slate-300 mt-0.5 leading-snug">{izin.alasan}</div>
                          <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-1">
                            Penjemput: {izin.penjemput}
                          </div>
                          {izin.disetujuiOleh && (
                            <div className="text-[11px] text-[#526B61] dark:text-slate-300">
                              Disetujui: {izin.disetujuiOleh}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 font-mono text-[11px] tabular-nums space-y-1 whitespace-nowrap">
                          <div>
                            <span className="text-[#647D73] dark:text-slate-400">Keluar: </span>
                            <span className="text-[#14241E] dark:text-slate-100">
                              {izin.waktuKeluarAktual
                                ? formatDateTimeId(izin.waktuKeluarAktual)
                                : `Rencana ${formatDateTimeId(izin.waktuKeluarRencana)}`}
                            </span>
                          </div>
                          <div>
                            <span className="text-[#647D73] dark:text-slate-400">Batas: </span>
                            <span className="font-semibold text-[#9A721A] dark:text-[#E8C55A]">
                              {formatDateTimeId(izin.batasKembali)}
                            </span>
                          </div>
                          <div>
                            <span className="text-[#647D73] dark:text-slate-400">Kembali: </span>
                            <span className="text-[#14241E] dark:text-slate-100">
                              {formatDateTimeId(izin.waktuKembaliAktual)}
                            </span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 max-w-[240px] space-y-1.5">
                          {izin.metodeVerifikasiKeluar ? (
                            <div>
                              <div className="font-medium text-[#0C3B2E] dark:text-emerald-200">
                                Keluar · {formatVerificationMethod(izin.metodeVerifikasiKeluar)}
                              </div>
                              <div className="text-[11px] text-[#526B61] dark:text-slate-300">
                                Petugas: {izin.petugasKeluar}
                              </div>
                              {izin.alasanManualKeluar && (
                                <div className="text-[11px] text-[#9A6700] dark:text-amber-300 mt-0.5">
                                  Catatan: {izin.alasanManualKeluar}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="text-[#647D73] dark:text-slate-400">Belum check-out</div>
                          )}

                          {izin.metodeVerifikasiKembali && (
                            <div className="pt-1.5 border-t border-[#EDF3F0] dark:border-[#19332A]">
                              <div className="font-medium text-[#0C3B2E] dark:text-emerald-200">
                                Kembali · {formatVerificationMethod(izin.metodeVerifikasiKembali)}
                              </div>
                              <div className="text-[11px] text-[#526B61] dark:text-slate-300">
                                Petugas: {izin.petugasKembali}
                              </div>
                              {izin.alasanManualKembali && (
                                <div className="text-[11px] text-[#9A6700] dark:text-amber-300 mt-0.5">
                                  Catatan: {izin.alasanManualKembali}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <StatusIndicator label={st.label} tone={st.tone} />
                          {izin.waktuKembaliAktual && (
                            <div
                              className={`mt-1 text-[11px] font-medium tabular-nums ${
                                izin.keterlambatanMenit > 0
                                  ? 'text-[#B91C1C] dark:text-rose-300'
                                  : 'text-[#157347] dark:text-emerald-300'
                              }`}
                            >
                              {formatLateness(izin.keterlambatanMenit)}
                            </div>
                          )}
                        </td>

                        {canVerify ? (
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex flex-col sm:flex-row items-end sm:items-center gap-1.5">
                              {izin.status === 'menunggu_persetujuan' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleDecision(izin.id, 'disetujui')}
                                    className="px-2.5 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] text-white text-[11px] font-semibold hover:bg-[#134E3D] cursor-pointer"
                                  >
                                    Setujui
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDecision(izin.id, 'ditolak')}
                                    className="px-2.5 py-1.5 rounded-md border border-[#E5C5C5] dark:border-rose-800/60 text-[#B91C1C] dark:text-rose-300 text-[11px] font-medium hover:bg-[#FEF2F2] dark:hover:bg-rose-950/60 cursor-pointer"
                                  >
                                    Tolak
                                  </button>
                                </>
                              )}
                              {izin.status === 'disetujui' && (
                                <button
                                  type="button"
                                  onClick={() => openVerification(izin, 'checkout')}
                                  className="px-3 py-1.5 rounded-md bg-[#C99A2E] hover:bg-[#B08320] text-[#06211A] text-[11px] font-bold cursor-pointer"
                                >
                                  Verifikasi Keluar
                                </button>
                              )}
                              {izin.status === 'sedang_keluar' && (
                                <button
                                  type="button"
                                  onClick={() => openVerification(izin, 'checkin')}
                                  className="px-3 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  Verifikasi Kembali
                                </button>
                              )}
                            </div>
                          </td>
                        ) : (
                          securityRestrictionLabel && (
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              {izin.status === 'menunggu_persetujuan' ||
                              izin.status === 'disetujui' ||
                              izin.status === 'sedang_keluar' ? (
                                <span
                                  aria-disabled="true"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 text-[11px] font-semibold cursor-not-allowed"
                                >
                                  <Lock className="w-3 h-3 shrink-0" />
                                  <span>{securityRestrictionLabel}</span>
                                </span>
                              ) : (
                                <span className="text-[11px] text-[#647D73] dark:text-slate-400">
                                  Selesai
                                </span>
                              )}
                            </td>
                          )
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </DataPanel>

      {/* Modal Ajukan / Catat Izin Baru (Alur: Kamar -> Santri -> Alasan Cepat/Manual -> Jam) */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Pencatatan Izin Keluar / Pulang Santri"
        subtitle="Pilih kamar terlebih dahulu untuk menyaring daftar santri, lalu tentukan alasan dan jadwal keluar/kembali."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreateIzin} className="space-y-4">
          {/* Langkah 1 & 2: Pilih Kamar -> Pilih Santri */}
          <div className="p-3.5 rounded-xl bg-[#F6FAF8] dark:bg-[#0A1914] border border-[#DCE5E0] dark:border-[#1E3B31] grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 mb-1">
                <Building2 className="w-3.5 h-3.5" />
                1. Pilih Asrama &amp; Kamar
              </label>
              <select
                value={selectedKamarKey}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  setSelectedKamarKey(nextKey);
                  const matching =
                    nextKey === 'SEMUA'
                      ? santriList
                      : santriList.filter((s) => `${s.asrama}||${s.kamar}` === nextKey);
                  setSelectedSantriId(matching[0]?.id ?? '');
                }}
                className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
              >
                {kamarOptions.length > 1 && (
                  <option value="SEMUA">Semua Kamar ({santriList.length} santri)</option>
                )}
                {kamarOptions.map((kmr) => (
                  <option key={kmr.key} value={kmr.key}>
                    {kmr.label} ({kmr.count} santri)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 mb-1">
                2. Pilih Nama Santri
              </label>
              <select
                value={selectedSantriId}
                onChange={(e) => setSelectedSantriId(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                required
              >
                {santriInSelectedKamar.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nama} — NIS {s.nis} ({s.namaKelas})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Langkah 3: Kategori Izin & Alasan Cepat / Manual */}
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1.5">
              3. Kategori Perizinan
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setKategoriForm('izin_keluar');
                  setJenisIzin('Izin Berobat');
                  const times = getDefaultDateTimeInputs(false);
                  setWaktuKeluarRencana(times.keluar);
                  setBatasKembali(times.kembali);
                }}
                className={`p-2.5 rounded-lg border text-left transition cursor-pointer flex items-center gap-2 ${
                  kategoriForm === 'izin_keluar'
                    ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#F3FAF6] dark:bg-[#10261F] text-[#0C3B2E] dark:text-emerald-200 font-bold'
                    : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] text-[#4C635A] dark:text-slate-300'
                }`}
              >
                <DoorOpen className="w-4 h-4 shrink-0" />
                <div>
                  <div className="text-xs">Izin Keluar Sementara</div>
                  <div className="text-[10px] font-normal opacity-80">
                    Kembali pada hari yang sama
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setKategoriForm('izin_pulang');
                  setJenisIzin('Izin Pulang');
                  const times = getDefaultDateTimeInputs(true);
                  setWaktuKeluarRencana(times.keluar);
                  setBatasKembali(times.kembali);
                }}
                className={`p-2.5 rounded-lg border text-left transition cursor-pointer flex items-center gap-2 ${
                  kategoriForm === 'izin_pulang'
                    ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#F3FAF6] dark:bg-[#10261F] text-[#0C3B2E] dark:text-emerald-200 font-bold'
                    : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] text-[#4C635A] dark:text-slate-300'
                }`}
              >
                <Home className="w-4 h-4 shrink-0" />
                <div>
                  <div className="text-xs">Izin Pulang ke Rumah</div>
                  <div className="text-[10px] font-normal opacity-80">
                    Menginap / pulang ke rumah wali
                  </div>
                </div>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Sub-Jenis Perizinan
              </label>
              <select
                value={jenisIzin}
                onChange={(e) => {
                  const val = e.target.value as PerizinanRecord['jenisIzin'];
                  setJenisIzin(val);
                  setKategoriForm(val === 'Izin Pulang' ? 'izin_pulang' : 'izin_keluar');
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
              >
                {kategoriForm === 'izin_keluar' ? (
                  <>
                    <option value="Izin Berobat">Izin Berobat</option>
                    <option value="Izin Urusan Keluarga">Izin Urusan Keluarga</option>
                    <option value="Izin Kegiatan Luar">Izin Kegiatan Luar</option>
                  </>
                ) : (
                  <option value="Izin Pulang">Izin Pulang</option>
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Nama &amp; Hubungan Penjemput / Pendamping
              </label>
              <input
                type="text"
                required
                value={penjemput}
                onChange={(e) => setPenjemput(e.target.value)}
                placeholder="Contoh: Bapak H. Bambang (Ayah) / Pengurus"
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
              />
            </div>
          </div>

          {/* Pilihan Alasan Cepat */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="inline-flex items-center gap-1 text-xs font-semibold text-[#1F352D] dark:text-slate-100">
                <Sparkles className="w-3.5 h-3.5 text-[#9A721A] dark:text-[#E8C55A]" />
                Pilih Alasan Cepat (atau ketik manual di bawah)
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(kategoriForm === 'izin_pulang'
                ? QUICK_IZIN_PULANG_REASONS
                : QUICK_IZIN_KELUAR_REASONS
              ).map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setJenisIzin(preset.jenis);
                    setTujuan(preset.tujuan);
                    setAlasan(preset.alasan);
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition cursor-pointer ${
                    alasan === preset.alasan
                      ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white'
                      : 'border-[#CBD7D1] dark:border-[#214237] bg-[#F9FBFA] dark:bg-[#0A1914] hover:border-[#0C3B2E] text-[#1F352D] dark:text-slate-100'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Alamat / Tujuan Kepergian
            </label>
            <input
              type="text"
              required
              value={tujuan}
              onChange={(e) => setTujuan(e.target.value)}
              placeholder="Contoh: Rumah Orang Tua · Bekasi / RS Mitra Keluarga Kemayoran"
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Keterangan / Alasan Lengkap (Manual)
            </label>
            <textarea
              rows={2}
              required
              value={alasan}
              onChange={(e) => setAlasan(e.target.value)}
              placeholder="Tuliskan keperluan izin secara jelas atau pilih tombol alasan cepat di atas..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
            />
          </div>

          {/* Langkah 4: Jam Keluar & Rencana Kembali */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                4. Waktu Keluar Pondok
              </label>
              <input
                type="datetime-local"
                required
                value={waktuKeluarRencana}
                onChange={(e) => setWaktuKeluarRencana(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Rencana / Batas Waktu Kembali
              </label>
              <input
                type="datetime-local"
                required
                value={batasKembali}
                onChange={(e) => setBatasKembali(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E7EEEA] dark:border-[#1E3B31]">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#4C635A] dark:text-slate-300 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Menyimpan...' : 'Simpan & Catat Perizinan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Verifikasi Keamanan 3 Metode (Check-Out & Check-In) */}
      <Modal
        open={verifyModal !== null}
        onClose={() => setVerifyModal(null)}
        title={
          verifyModal?.phase === 'checkout'
            ? 'Verifikasi Keluar Gerbang Santri'
            : 'Verifikasi Kembali Santri ke Pesantren'
        }
        subtitle={
          verifyModal
            ? `${verifyModal.izin.namaSantri} · ${verifyModal.izin.kodeIzin} · Batas kembali ${formatDateTimeId(verifyModal.izin.batasKembali)}`
            : undefined
        }
        maxWidth="max-w-2xl"
      >
        {verifyModal && (
          <form onSubmit={handleVerifySubmit} className="space-y-5">
            {/* 3 Verification Method Selector Tabs */}
            <div>
              <div className="text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-2">
                Pilih Metode Verifikasi Keamanan
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  {
                    id: 'qr_code' as VerificationMethod,
                    label: 'QR Code Kartu',
                    desc: 'Pindai token QR santri',
                    Icon: QrCode,
                  },
                  {
                    id: 'face_recognition' as VerificationMethod,
                    label: 'Face Recognition',
                    desc: 'Kamera & daftar wajah',
                    Icon: ScanFace,
                  },
                  {
                    id: 'manual' as VerificationMethod,
                    label: 'Verifikasi Manual',
                    desc: 'Identitas & alasan petugas',
                    Icon: UserCheck,
                  },
                ].map(({ id, label, desc, Icon }) => {
                  const active = method === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setMethod(id);
                        setVerifyError(null);
                      }}
                      className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#F3FAF6] dark:bg-[#10261F] ring-1 ring-[#0C3B2E]/20'
                          : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 mb-1.5 ${
                          active ? 'text-[#0C3B2E] dark:text-emerald-200' : 'text-[#647D73] dark:text-slate-400'
                        }`}
                      />
                      <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200">{label}</div>
                      <div className="text-[11px] text-[#597067] dark:text-slate-300">{desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Method-Specific Verification Panel */}
            {method === 'qr_code' && activeModalSantri && (
              <div className="p-4 rounded-lg border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914] flex flex-col sm:flex-row gap-4 items-center">
                <DeterministicQR value={activeModalSantri.qrCodeToken} size={104} />
                <div className="flex-1 w-full space-y-2.5">
                  <div className="text-xs text-[#4C635A] dark:text-slate-300">
                    Token Referensi QR Unik (Non-PII):{' '}
                    <span className="font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200">
                      {activeModalSantri.qrCodeToken}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#597067] dark:text-slate-300 leading-relaxed">
                    Kode QR hanya menyimpan token acak tanpa data pribadi sensitif. Petugas
                    memindai kartu santri menggunakan perangkat pos keamanan.
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      required
                      value={qrInput}
                      onChange={(e) => setQrInput(e.target.value)}
                      placeholder="Masukkan atau pindai token QR..."
                      className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                    />
                    <button
                      type="button"
                      onClick={() => setQrInput(activeModalSantri.qrCodeToken)}
                      className="px-3 py-2 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] hover:bg-[#D4ECDF] dark:hover:bg-[#1B3D32] text-[#0C3B2E] dark:text-emerald-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Isi Token QR Santri
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMethod('manual');
                      setAlasanManual(MANUAL_REASONS[0]);
                    }}
                    className="text-[11px] font-medium text-[#9A721A] dark:text-[#E8C55A] hover:underline cursor-pointer"
                  >
                    Kartu QR hilang atau tidak terbaca? Alihkan ke Verifikasi Manual →
                  </button>
                </div>
              </div>
            )}

            {method === 'face_recognition' && (
              <FaceGatewayPanel
                user={user}
                santriList={santriList}
                perizinanList={perizinanList}
                lockedIzin={verifyModal.izin}
                verifyPhase={verifyModal.phase}
                initialTab="verifikasi"
                initialSantriId={verifyModal.izin.santriId}
                onSantriEnrolled={async () => {
                  await onReload();
                }}
                onVerifySuccess={async ({ izin, phase }) => {
                  await submitGateVerification({
                    izin,
                    phase,
                    metodeOverride: 'face_recognition',
                  });
                }}
                onFallbackQr={() => {
                  setMethod('qr_code');
                  setVerifyError(null);
                }}
                onFallbackManual={() => {
                  setMethod('manual');
                  setAlasanManual(MANUAL_REASONS[2]);
                  setVerifyError(null);
                }}
              />
            )}

            {method === 'manual' && (
              <div className="p-4 rounded-lg border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                    Formulir Verifikasi Manual Petugas Piket
                  </div>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#E5F3EC] dark:bg-[#132B23] text-[#0C3B2E] dark:text-emerald-200">
                    Transaksi: {verifyModal.phase === 'checkout' ? 'Check-Out Keluar' : 'Check-In Kembali'}
                  </span>
                </div>
                <div className="text-[11px] text-[#526B61] dark:text-slate-300">
                  Santri: <span className="font-semibold text-[#14241E] dark:text-slate-100">{verifyModal.izin.namaSantri}</span>{' '}
                  (NIS {verifyModal.izin.nisSantri}) · Tercatat otomatis ke Audit Log Keamanan.
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Alasan Verifikasi Manual (Wajib)
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {MANUAL_REASONS.map((preset, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setAlasanManual(preset)}
                        className="text-[11px] px-2.5 py-1 rounded-md border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E] text-[#1F352D] dark:text-slate-100 cursor-pointer text-left"
                      >
                        {preset.slice(0, 38)}...
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={2}
                    required
                    value={alasanManual}
                    onChange={(e) => setAlasanManual(e.target.value)}
                    placeholder="Jelaskan alasan kartu QR hilang/rusak, wajah gagal dipindai, atau kendala perangkat..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                  />
                </div>
              </div>
            )}

            {/* Officer Identity, Actual Time & Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  Identitas Petugas Verifikasi
                </label>
                <input
                  type="text"
                  required
                  value={petugasIdentitas}
                  onChange={(e) => setPetugasIdentitas(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  {verifyModal.phase === 'checkout'
                    ? 'Waktu Keluar Aktual'
                    : 'Waktu Kembali Aktual (Hitung Keterlambatan)'}
                </label>
                <input
                  type="datetime-local"
                  required
                  value={waktuAktual}
                  onChange={(e) => setWaktuAktual(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                />
              </div>
            </div>

            {verifyModal.phase === 'checkin' && (
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  Catatan Petugas Saat Kembali (Opsional)
                </label>
                <input
                  type="text"
                  value={catatanPetugas}
                  onChange={(e) => setCatatanPetugas(e.target.value)}
                  placeholder="Contoh: Santri tiba diantar wali dalam kondisi sehat."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                />
              </div>
            )}

            {verifyError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs text-[#991B1B] dark:text-rose-300"
              >
                {verifyError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E7EEEA] dark:border-[#1E3B31]">
              <button
                type="button"
                onClick={() => setVerifyModal(null)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#4C635A] dark:text-slate-300 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
              >
                {method === 'face_recognition' ? 'Tutup' : 'Batal'}
              </button>
              {method !== 'face_recognition' && (
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {verifyModal.phase === 'checkout' ? (
                    <ClipboardCheck className="w-3.5 h-3.5 text-[#E3BA54]" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#E3BA54]" />
                  )}
                  <span>
                    {submitting
                      ? 'Mencatat...'
                      : verifyModal.phase === 'checkout'
                      ? 'Sah & Catat Keluar'
                      : 'Sah & Catat Kembali'}
                  </span>
                </button>
              )}
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Pos Gerbang · Universal Station Pemindai & Pendaftaran Wajah */}
      <Modal
        open={posGerbangOpen}
        onClose={() => setPosGerbangOpen(false)}
        title="Pos Gerbang · Gateway Pemindai Wajah"
        subtitle={`Petugas Piket Aktif: ${user.nama} (${user.kodeIdentitas}) · Pilih Verifikasi Gerbang atau Daftar Wajah santri.`}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <FaceGatewayPanel
            user={user}
            santriList={santriList}
            perizinanList={perizinanList}
            initialTab="verifikasi"
            onSantriEnrolled={async () => {
              await onReload();
            }}
            onVerifySuccess={async ({ izin, phase }) => {
              await submitGateVerification({
                izin,
                phase,
                metodeOverride: 'face_recognition',
              });
            }}
          />
          <div className="flex justify-end pt-2 border-t border-[#E7EEEA] dark:border-[#1E3B31]">
            <button
              type="button"
              onClick={() => setPosGerbangOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#4C635A] dark:text-slate-300 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
            >
              Tutup Pos Gerbang
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}