import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  DoorOpen,
  Eye,
  Home,
  Lock,
  QrCode,
  ScanFace,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ModalSuspenseFallback,
  PortalSuspenseFallback,
} from '../../lib/portalSwrCache';

const FaceGatewayPanel = lazy(() =>
  import('./FaceGatewayPanel').then((m) => ({ default: m.FaceGatewayPanel }))
);
const PosGerbangTerminal = lazy(() =>
  import('./PosGerbangTerminal').then((m) => ({ default: m.PosGerbangTerminal }))
);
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

function isFromWaliSubmission(izin: PerizinanRecord): boolean {
  if (izin.sumberPengajuan === 'wali_santri') return true;
  if (izin.sumberPengajuan === 'pengurus' || izin.sumberPengajuan === 'dewan_pengasuh') {
    return false;
  }
  const pengaju = (izin.diajukanOleh || '').toLowerCase();
  return pengaju.includes('wali');
}

export function PerizinanSecurityModule({
  user,
  perizinanList,
  santriList,
  canVerify,
  securityRestrictionLabel,
  compactLayout = false,
  flowMode,
  onReload,
}: {
  user: UserAccount;
  perizinanList: PerizinanRecord[];
  santriList: SantriRecord[];
  canVerify: boolean;
  securityRestrictionLabel?: string;
  compactLayout?: boolean;
  flowMode?: 'wali_santri' | 'pengurus';
  onReload: () => Promise<void>;
}) {
  const effectiveFlowMode = flowMode ?? (user.role === 'wali_santri' ? 'wali_santri' : 'pengurus');
  const isWaliFlow = effectiveFlowMode === 'wali_santri';

  const [categoryFilter, setCategoryFilter] = useState<
    'semua' | 'izin_keluar' | 'izin_pulang' | 'liburan'
  >('semua');
  const [statusFilter, setStatusFilter] = useState<string>('semua');
  const [compactTab, setCompactTab] = useState<
    'semua' | 'antrean' | 'disetujui' | 'keluar_sementara' | 'pulang' | 'liburan' | 'terlambat'
  >('semua');
  const [createOpen, setCreateOpen] = useState(false);
  const [posGerbangOpen, setPosGerbangOpen] = useState(false);
  const [detailIzin, setDetailIzin] = useState<PerizinanRecord | null>(null);
  const [verifyModal, setVerifyModal] = useState<{
    izin: PerizinanRecord;
    phase: 'checkout' | 'checkin';
  } | null>(null);
  const [decisionBusyId, setDecisionBusyId] = useState<string | null>(null);
  const [rejectModalIzin, setRejectModalIzin] = useState<PerizinanRecord | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  // Create form state (Pengurus: Kamar -> Santri -> Alasan -> Jam; Wali: Anak tersinkron -> Alasan -> Jam)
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
    () =>
      perizinanList.filter(
        (i) => i.jenisIzin !== 'Izin Pulang' && i.jenisIzin !== 'Liburan Resmi'
      ),
    [perizinanList]
  );

  const izinPulangList = useMemo(
    () => perizinanList.filter((i) => i.jenisIzin === 'Izin Pulang'),
    [perizinanList]
  );

  const liburanList = useMemo(
    () => perizinanList.filter((i) => i.jenisIzin === 'Liburan Resmi'),
    [perizinanList]
  );

  const liburanCounters = useMemo(() => {
    const aktifSet = new Set<string>();
    const kembaliSet = new Set<string>();
    for (const item of liburanList) {
      if (item.status === 'sedang_keluar') {
        aktifSet.add(item.santriId);
      } else if (
        item.status === 'kembali_tepat_waktu' ||
        item.status === 'kembali_terlambat' ||
        Boolean(item.waktuKembaliAktual)
      ) {
        kembaliSet.add(item.santriId);
      }
    }
    for (const id of aktifSet) {
      kembaliSet.delete(id);
    }
    return {
      liburan: aktifSet.size + kembaliSet.size,
      sudahKembali: kembaliSet.size,
      belumKembali: aktifSet.size,
    };
  }, [liburanList]);

  const terlambatList = useMemo(
    () => perizinanList.filter((i) => i.keterlambatanMenit > 0),
    [perizinanList]
  );

  const pendingApprovalList = useMemo(() => {
    return perizinanList
      .filter((i) => i.status === 'menunggu_persetujuan')
      .sort((a, b) => {
        const aWali = isFromWaliSubmission(a) ? 0 : 1;
        const bWali = isFromWaliSubmission(b) ? 0 : 1;
        if (aWali !== bWali) return aWali - bWali;
        return b.tanggalPengajuan.localeCompare(a.tanggalPengajuan);
      });
  }, [perizinanList]);

  const approvedReadyList = useMemo(
    () => perizinanList.filter((i) => i.status === 'disetujui'),
    [perizinanList]
  );

  const filteredList = useMemo(() => {
    if (!isWaliFlow && compactLayout) {
      if (compactTab === 'antrean') return pendingApprovalList;
      if (compactTab === 'disetujui') return approvedReadyList;
      if (compactTab === 'keluar_sementara') return izinKeluarList;
      if (compactTab === 'pulang') return izinPulangList;
      if (compactTab === 'liburan') return liburanList;
      if (compactTab === 'terlambat') return terlambatList;
      return perizinanList;
    }

    let base = perizinanList;
    if (categoryFilter === 'izin_keluar') {
      base = izinKeluarList;
    } else if (categoryFilter === 'izin_pulang') {
      base = izinPulangList;
    } else if (categoryFilter === 'liburan') {
      base = liburanList;
    }

    if (statusFilter === 'semua') return base;
    if (statusFilter === 'terlambat') {
      return base.filter((i) => i.keterlambatanMenit > 0);
    }
    if (statusFilter === 'selesai') {
      return base.filter(
        (i) => i.status === 'kembali_tepat_waktu' || i.status === 'kembali_terlambat'
      );
    }
    return base.filter((i) => i.status === statusFilter);
  }, [
    isWaliFlow,
    compactLayout,
    compactTab,
    perizinanList,
    pendingApprovalList,
    approvedReadyList,
    izinKeluarList,
    izinPulangList,
    liburanList,
    terlambatList,
    categoryFilter,
    statusFilter,
  ]);

  const openCreateModal = (defaultCat: 'izin_keluar' | 'izin_pulang' = 'izin_keluar') => {
    if (isWaliFlow) {
      setSelectedKamarKey('SEMUA');
      setSelectedSantriId(santriList[0]?.id ?? '');
    } else {
      const firstKamar = kamarOptions[0]?.key ?? 'SEMUA';
      setSelectedKamarKey(firstKamar);
      const firstSantri =
        firstKamar === 'SEMUA'
          ? santriList[0]
          : santriList.find((s) => `${s.asrama}||${s.kamar}` === firstKamar) ?? santriList[0];
      setSelectedSantriId(firstSantri?.id ?? '');
    }

    const isPulang = defaultCat === 'izin_pulang';
    setKategoriForm(defaultCat);
    setJenisIzin(isPulang ? 'Izin Pulang' : 'Izin Berobat');
    setTujuan('');
    setAlasan('');
    setPenjemput(isWaliFlow ? `${user.nama} (${user.hubunganWali ?? 'Wali'})` : '');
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

  const handleDecision = async (
    izinId: string,
    decision: 'disetujui' | 'ditolak',
    catatan?: string
  ) => {
    setFeedback(null);
    setDecisionBusyId(izinId);
    try {
      await apiRequest(`/api/perizinan/${izinId}/decision`, {
        method: 'PATCH',
        body: { decision, catatan },
      });
      await onReload();
      setRejectModalIzin(null);
      setRejectNote('');
      setFeedback(
        decision === 'disetujui'
          ? 'Pengajuan izin telah dikonfirmasi dan disetujui. Status di portal Wali Santri otomatis berubah menjadi Disetujui.'
          : 'Pengajuan izin ditolak dan status diperbarui ke Wali Santri.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal memperbarui keputusan izin.');
    } finally {
      setDecisionBusyId(null);
    }
  };

  const handleCreateIzin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const targetSantriId = isWaliFlow
        ? selectedSantriId || santriList[0]?.id
        : selectedSantriId || santriInSelectedKamar[0]?.id || santriList[0]?.id;

      await apiRequest('/api/perizinan', {
        method: 'POST',
        body: {
          santriId: targetSantriId,
          jenisIzin,
          tujuan,
          alasan,
          penjemput,
          sumberPengajuan: isWaliFlow ? 'wali_santri' : 'pengurus',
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
        isWaliFlow
          ? 'Pengajuan izin berhasil dikirim ke antrean Pengurus dan saat ini berstatus Menunggu Persetujuan.'
          : jenisIzin === 'Izin Pulang'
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
    <div className={compactLayout ? 'space-y-4' : 'space-y-6'}>
      {isWaliFlow ? (
        <>
          {/* Header Banner & Action Buttons Khusus Pengajuan Wali Santri */}
          <div className="bg-[#F3FAF6] dark:bg-[#10261F] border border-[#CFE4D8] dark:border-emerald-800/70 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex items-start gap-3">
              <Send className="w-5 h-5 text-[#0C3B2E] dark:text-emerald-200 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-[#1F352D] dark:text-slate-100 leading-relaxed">
                <span className="font-semibold text-[#0C3B2E] dark:text-emerald-200">
                  Alur Pengajuan Izin Wali Santri:
                </span>{' '}
                Data ananda sudah tersinkron dengan akun Anda tanpa perlu memilih kamar. Pengajuan
                dikirim ke antrean <span className="font-semibold">Pengurus Pondok</span> untuk
                ditinjau; setelah berstatus{' '}
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Disetujui
                </span>
                , Anda dapat menjemput ananda di Pos Gerbang.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openCreateModal('izin_keluar')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-white dark:bg-[#0D201A] hover:bg-[#E5F3EC] dark:hover:bg-[#1B3D32] text-[#0C3B2E] dark:text-emerald-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <DoorOpen className="w-3.5 h-3.5" />
                <span>Ajukan Izin Keluar</span>
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('izin_pulang')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Home className="w-3.5 h-3.5 text-[#E3BA54]" />
                <span>Ajukan Izin Pulang</span>
              </button>
            </div>
          </div>

          {feedback && (
            <div className="p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
              {feedback}
            </div>
          )}

          {approvedReadyList.length > 0 && (
            <div className="rounded-xl border border-emerald-300 dark:border-emerald-700/70 bg-emerald-50/90 dark:bg-emerald-950/50 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Izin Disetujui Pengurus · Ananda Siap Dijemput</span>
              </div>
              <div className="space-y-1.5">
                {approvedReadyList.map((item) => (
                  <div
                    key={item.id}
                    className="text-xs text-emerald-900/90 dark:text-emerald-100/90 flex flex-wrap items-center justify-between gap-2 bg-white/75 dark:bg-[#0D201A]/80 px-3 py-2 rounded-lg border border-emerald-200/80 dark:border-emerald-800/60"
                  >
                    <span>
                      <strong className="font-semibold">{item.namaSantri}</strong> ({item.kodeIzin} ·{' '}
                      {item.jenisIzin}) telah <strong className="text-emerald-700 dark:text-emerald-300">DISETUJUI</strong>{' '}
                      oleh {item.disetujuiOleh || 'Pengurus Pondok'}. Anda dapat menjemput ananda sesuai jadwal ({formatDateTimeId(item.waktuKeluarRencana)}).
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {pendingApprovalList.length > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-950/35 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                Terdapat <strong>{pendingApprovalList.length} pengajuan izin</strong> yang sedang
                menunggu peninjauan dan konfirmasi dari Pengurus Pondok.
              </span>
            </div>
          )}

          {/* Ringkasan Status Pengajuan Wali Santri */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => {
                setCategoryFilter('semua');
                setStatusFilter('semua');
              }}
              className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                statusFilter === 'semua'
                  ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white shadow-xs'
                  : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E]/50 text-[#14241E] dark:text-slate-100'
              }`}
            >
              <div className="text-[11px] font-semibold opacity-80">Semua Pengajuan Saya</div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-display text-2xl font-bold tabular-nums">
                  {perizinanList.length}
                </span>
                <span className="text-[11px] opacity-85">
                  {keluarSedangDiLuar + pulangSedangDiRumah} sedang di luar
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setCategoryFilter('semua');
                setStatusFilter('menunggu_persetujuan');
              }}
              className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                statusFilter === 'menunggu_persetujuan'
                  ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white shadow-xs'
                  : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E]/50 text-[#14241E] dark:text-slate-100'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  Menunggu Persetujuan
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] ${
                    statusFilter === 'menunggu_persetujuan'
                      ? 'bg-white/15 text-white'
                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  Antrean Pengurus
                </span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-display text-2xl font-bold tabular-nums">
                  {pendingApprovalList.length}
                </span>
                <span className="text-[11px] opacity-80">Belum dikonfirmasi</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setCategoryFilter('semua');
                setStatusFilter('disetujui');
              }}
              className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                statusFilter === 'disetujui'
                  ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white shadow-xs'
                  : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E]/50 text-[#14241E] dark:text-slate-100'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Disetujui · Siap Dijemput
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] ${
                    statusFilter === 'disetujui'
                      ? 'bg-[#E3BA54] text-[#06211A]'
                      : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  Siap Penjemputan
                </span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-display text-2xl font-bold tabular-nums">
                  {approvedReadyList.length}
                </span>
                <span className="text-[11px] opacity-80">Disetujui pengurus</span>
              </div>
            </button>
          </div>

          {/* Filter Status Wali Santri */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg w-fit">
            {[
              { id: 'semua', label: 'Semua' },
              { id: 'menunggu_persetujuan', label: 'Menunggu Persetujuan' },
              { id: 'disetujui', label: 'Disetujui' },
              { id: 'sedang_keluar', label: 'Sedang Keluar / Pulang' },
              { id: 'selesai', label: 'Selesai' },
              { id: 'ditolak', label: 'Ditolak' },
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
        </>
      ) : compactLayout ? (
        <>
          {/* Grid 3 Kartu Aksi Cepat Sejajar (Pencatatan Langsung Pengurus) */}
          <div className="grid grid-cols-3 gap-2.5 sm:gap-3" aria-label="Aksi Cepat Perizinan & Gerbang">
            {canVerify ? (
              <button
                type="button"
                onClick={() => setPosGerbangOpen(true)}
                className="group rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A] hover:border-[#0B3D2E]/40 dark:hover:border-emerald-700/70 text-[#0B3D2E] dark:text-emerald-50 p-3 sm:px-4 sm:py-3.5 flex flex-col sm:flex-row items-center sm:items-center justify-center sm:justify-start gap-2 sm:gap-3 text-center sm:text-left shadow-[0_4px_16px_-4px_rgba(11,61,46,0.08)] active:scale-[0.98] transition-all cursor-pointer"
              >
                <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <ScanFace className="w-5 h-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs sm:text-sm font-bold leading-tight text-[#0B3D2E] dark:text-emerald-50">
                    Pos Gerbang
                  </span>
                  <span className="hidden sm:block text-[11px] text-[#597067] dark:text-slate-400 mt-0.5 truncate">
                    Scan wajah &amp; QR
                  </span>
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled
                aria-disabled="true"
                title={securityRestrictionLabel || 'Akses Khusus Divisi Keamanan'}
                className="rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A] text-[#0B3D2E] dark:text-emerald-50 p-3 sm:px-4 sm:py-3.5 flex flex-col sm:flex-row items-center sm:items-center justify-center sm:justify-start gap-2 sm:gap-3 text-center sm:text-left shadow-[0_4px_16px_-4px_rgba(11,61,46,0.08)] opacity-60 cursor-not-allowed"
              >
                <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs sm:text-sm font-bold leading-tight text-[#0B3D2E] dark:text-emerald-50">
                    Pos Gerbang
                  </span>
                  <span className="hidden sm:block text-[11px] text-[#597067] dark:text-slate-400 mt-0.5 truncate">
                    {securityRestrictionLabel || 'Khusus Keamanan'}
                  </span>
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => openCreateModal('izin_keluar')}
              className="group rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A] hover:border-[#0B3D2E]/40 dark:hover:border-emerald-700/70 text-[#0B3D2E] dark:text-emerald-50 p-3 sm:px-4 sm:py-3.5 flex flex-col sm:flex-row items-center sm:items-center justify-center sm:justify-start gap-2 sm:gap-3 text-center sm:text-left shadow-[0_4px_16px_-4px_rgba(11,61,46,0.08)] active:scale-[0.98] transition-all cursor-pointer"
            >
              <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <DoorOpen className="w-5 h-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs sm:text-sm font-bold leading-tight text-[#0B3D2E] dark:text-emerald-50">
                  Catat Izin Keluar
                </span>
                <span className="hidden sm:block text-[11px] text-[#597067] dark:text-slate-400 mt-0.5 truncate">
                  {canVerify ? 'Pencatatan langsung' : 'Rekomendasi keluar'}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => openCreateModal('izin_pulang')}
              className="group rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A] hover:border-[#0B3D2E]/40 dark:hover:border-emerald-700/70 text-[#0B3D2E] dark:text-emerald-50 p-3 sm:px-4 sm:py-3.5 flex flex-col sm:flex-row items-center sm:items-center justify-center sm:justify-start gap-2 sm:gap-3 text-center sm:text-left shadow-[0_4px_16px_-4px_rgba(11,61,46,0.08)] active:scale-[0.98] transition-all cursor-pointer"
            >
              <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                <Home className="w-5 h-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs sm:text-sm font-bold leading-tight text-[#0B3D2E] dark:text-emerald-50">
                  Catat Izin Pulang
                </span>
                <span className="hidden sm:block text-[11px] text-[#597067] dark:text-slate-400 mt-0.5 truncate">
                  {canVerify ? 'Pencatatan langsung' : 'Rekomendasi pulang'}
                </span>
              </span>
            </button>
          </div>

          {feedback && (
            <div className="p-3 rounded-xl bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
              {feedback}
            </div>
          )}

          {/* Bilah Filter/Tab Status Ringkas dengan Angka Jumlah */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden p-1 rounded-xl bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] w-full sm:w-fit">
            {[
              { id: 'semua' as const, label: 'Semua', count: perizinanList.length },
              {
                id: 'antrean' as const,
                label: 'Antrean Pengajuan',
                count: pendingApprovalList.length,
              },
              {
                id: 'disetujui' as const,
                label: 'Disetujui',
                count: approvedReadyList.length,
              },
              {
                id: 'keluar_sementara' as const,
                label: 'Keluar Sementara',
                count: izinKeluarList.length,
              },
              { id: 'pulang' as const, label: 'Pulang', count: izinPulangList.length },
              { id: 'liburan' as const, label: 'Liburan', count: liburanCounters.liburan },
              { id: 'terlambat' as const, label: 'Terlambat', count: terlambatList.length },
            ].map((tab) => {
              const active = compactTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCompactTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                      : 'text-[#526B61] dark:text-slate-300 hover:bg-[#E7EFEA]/70 dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-emerald-200'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] tabular-nums ${
                      active
                        ? 'bg-white/15 text-[#FCEBA8]'
                        : tab.id === 'antrean' && tab.count > 0
                        ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                        : tab.id === 'terlambat' && tab.count > 0
                        ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                        : 'bg-[#E7EFEA] dark:bg-[#132B23] text-[#0B3D2E] dark:text-emerald-200'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          {/* Header Banner & Action Buttons (Pengurus Non-Compact) */}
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
                <span>+ Catat Izin Pulang</span>
              </button>
            </div>
          </div>

          {feedback && (
            <div className="p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
              {feedback}
            </div>
          )}

          {/* Pemisahan Kategori Utama: Izin Keluar Sementara, Izin Pulang, & Liburan Resmi */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                  {keluarSedangDiLuar + pulangSedangDiRumah + liburanCounters.belumKembali} aktif di luar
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

            <button
              type="button"
              onClick={() => setCategoryFilter('liburan')}
              className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                categoryFilter === 'liburan'
                  ? 'border-sky-700 dark:border-sky-400/70 bg-sky-900 dark:bg-sky-900 text-white shadow-xs'
                  : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-sky-500/50 text-[#14241E] dark:text-slate-100'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  Liburan Resmi
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] ${
                    categoryFilter === 'liburan'
                      ? 'bg-sky-200 text-sky-950'
                      : 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                  }`}
                >
                  {liburanCounters.belumKembali} belum kembali
                </span>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-display text-2xl font-bold tabular-nums">
                  {liburanCounters.liburan}
                </span>
                <span className="text-[11px] opacity-80 tabular-nums truncate">
                  {liburanCounters.sudahKembali} sudah kembali
                </span>
              </div>
            </button>
          </div>

          {/* Filter Status Segmented Bar */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg w-fit">
            {[
              { id: 'semua', label: 'Semua Status' },
              { id: 'menunggu_persetujuan', label: `Antrean (${pendingApprovalList.length})` },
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
        </>
      )}

      {/* Antrean Pengajuan Izin Menunggu Persetujuan (Khusus Sisi Pengurus) */}
      {!isWaliFlow &&
        (pendingApprovalList.length > 0 ||
          (compactLayout && compactTab === 'antrean') ||
          (!compactLayout && statusFilter === 'menunggu_persetujuan')) && (
          <DataPanel
            title={`Antrean Pengajuan Izin · Menunggu Persetujuan (${pendingApprovalList.length})`}
            subtitle="Tinjau rincian alasan, tujuan, penjemput, dan jadwal dari pengajuan Wali Santri atau rekomendasi staf sebelum menyetujui."
          >
            {pendingApprovalList.length === 0 ? (
              <EmptyState
                title="Tidak ada pengajuan izin yang menunggu persetujuan"
                description="Semua pengajuan izin dari Wali Santri maupun rekomendasi staf telah dikonfirmasi."
              />
            ) : (
              <div className="space-y-3">
                {pendingApprovalList.map((izin) => {
                  const isWaliReq = isFromWaliSubmission(izin);
                  const isPulang = izin.jenisIzin === 'Izin Pulang';
                  const isBusy = decisionBusyId === izin.id;
                  return (
                    <div
                      key={izin.id}
                      className="rounded-xl border border-amber-200/90 dark:border-amber-800/60 bg-[#FFFCF5] dark:bg-[#10241D] p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-sm text-[#0C3B2E] dark:text-emerald-100">
                              {izin.namaSantri}
                            </span>
                            <span className="text-[11px] font-mono text-[#597067] dark:text-slate-300">
                              {izin.kodeIzin} · NIS {izin.nisSantri}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                isWaliReq
                                  ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 border border-amber-300/70 dark:border-amber-700/60'
                                  : 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60'
                              }`}
                            >
                              {isWaliReq ? 'Pengajuan Wali Santri' : 'Rekomendasi Staf'}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                isPulang
                                  ? 'bg-amber-50 dark:bg-amber-950/50 text-[#9A721A] dark:text-[#E8C55A]'
                                  : 'bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-emerald-200'
                              }`}
                            >
                              {izin.jenisIzin}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#597067] dark:text-slate-400 mt-0.5">
                            {izin.asrama} · Diajukan oleh <strong className="text-[#14241E] dark:text-slate-200">{izin.diajukanOleh}</strong>
                          </div>
                        </div>

                        {canVerify ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDecision(izin.id, 'disetujui')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 text-[#E3BA54]" />
                              <span>{isBusy ? 'Memproses...' : 'Konfirmasi & Setujui'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setRejectModalIzin(izin);
                                setRejectNote('');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E5C5C5] dark:border-rose-800/60 bg-white dark:bg-[#0D201A] hover:bg-[#FEF2F2] dark:hover:bg-rose-950/50 text-[#B91C1C] dark:text-rose-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Tolak</span>
                            </button>
                          </div>
                        ) : (
                          <span
                            aria-disabled="true"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 text-[11px] font-semibold cursor-not-allowed"
                          >
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            <span>{securityRestrictionLabel || 'Akses Khusus Divisi Keamanan'}</span>
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs bg-white dark:bg-[#0D201A] border border-[#E3EAE6] dark:border-[#1E3B31] rounded-lg p-3">
                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#647D73] dark:text-slate-400">
                            Tujuan Kepergian
                          </div>
                          <div className="font-medium text-[#14241E] dark:text-slate-100 mt-0.5">
                            {izin.tujuan || '-'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#647D73] dark:text-slate-400">
                            Penjemput / Pendamping
                          </div>
                          <div className="font-medium text-[#14241E] dark:text-slate-100 mt-0.5">
                            {izin.penjemput || '-'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[#647D73] dark:text-slate-400">
                            Jadwal Keluar → Batas Kembali
                          </div>
                          <div className="font-mono text-[11px] text-[#0C3B2E] dark:text-emerald-200 mt-0.5">
                            {formatDateTimeId(izin.waktuKeluarRencana)} →{' '}
                            <span className="font-bold text-[#9A721A] dark:text-[#E8C55A]">
                              {formatDateTimeId(izin.batasKembali)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-xs text-[#384E45] dark:text-slate-200 bg-[#F7FAF8] dark:bg-[#0B1C16] border border-[#E3EAE6] dark:border-[#1E3B31] rounded-lg px-3 py-2">
                        <span className="font-semibold text-[#0C3B2E] dark:text-emerald-200">
                          Alasan Permohonan:{' '}
                        </span>
                        {izin.alasan}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </DataPanel>
        )}

      {/* Main Perizinan Table */}
      <DataPanel
        title={
          isWaliFlow
            ? 'Riwayat & Status Pengajuan Izin Ananda'
            : compactLayout
            ? compactTab === 'antrean'
              ? 'Daftar Pengajuan Menunggu Persetujuan'
              : compactTab === 'disetujui'
              ? 'Daftar Izin Disetujui (Siap Verifikasi Keluar)'
              : compactTab === 'pulang'
              ? 'Daftar Izin Pulang'
              : compactTab === 'liburan'
              ? 'Daftar Liburan Resmi'
              : compactTab === 'keluar_sementara'
              ? 'Daftar Izin Keluar Sementara'
              : compactTab === 'terlambat'
              ? 'Daftar Santri Terlambat'
              : 'Daftar Riwayat Perizinan Santri'
            : categoryFilter === 'liburan'
            ? 'Daftar & Log Liburan Resmi Santri'
            : categoryFilter === 'izin_pulang'
            ? 'Daftar & Log Izin Pulang Santri'
            : categoryFilter === 'izin_keluar'
            ? 'Daftar & Log Izin Keluar Sementara'
            : 'Daftar & Log Verifikasi Perizinan Santri'
        }
        subtitle={
          isWaliFlow
            ? 'Pantau perkembangan persetujuan pengurus hingga verifikasi keluar dan kembali ananda di gerbang.'
            : compactLayout
            ? undefined
            : 'Audit lengkap jadwal, metode verifikasi gerbang, identitas petugas, serta perhitungan keterlambatan.'
        }
        noPadding
      >
        {filteredList.length === 0 ? (
          <EmptyState
            title={
              isWaliFlow
                ? 'Belum ada pengajuan izin pada filter ini'
                : 'Belum ada catatan perizinan pada filter ini'
            }
            description={
              isWaliFlow
                ? 'Klik Ajukan Izin Keluar atau Ajukan Izin Pulang untuk mengirim permohonan ke pengurus.'
                : 'Ubah filter kategori/status atau buat pencatatan perizinan baru.'
            }
          />
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                  <th className="py-3 px-4 whitespace-nowrap">Santri &amp; Kode Izin</th>
                  <th className="py-3 px-4 whitespace-nowrap">Kategori &amp; Alasan</th>
                  <th className="py-3 px-4 whitespace-nowrap">Keluar / Batas / Kembali</th>
                  <th className="py-3 px-4 whitespace-nowrap">Verifikasi &amp; Petugas</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status &amp; Keterlambatan</th>
                  {!isWaliFlow && (canVerify || Boolean(securityRestrictionLabel)) && (
                    <th className="py-3 px-4 text-right whitespace-nowrap">Aksi Gerbang</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                {filteredList.map((izin) => {
                  const isPulang = izin.jenisIzin === 'Izin Pulang';
                  const isLiburan = izin.jenisIzin === 'Liburan Resmi';
                  const isWaliReq = isFromWaliSubmission(izin);
                  const st = isLiburan
                    ? izin.status === 'sedang_keluar'
                      ? { label: 'LIBURAN', tone: 'info' as const }
                      : izin.status === 'kembali_terlambat'
                      ? { label: 'KEMBALI (Terlambat)', tone: 'danger' as const }
                      : izin.status === 'kembali_tepat_waktu'
                      ? { label: 'KEMBALI', tone: 'success' as const }
                      : getPerizinanStatusLabel(izin.status, 'izin_pulang')
                    : isWaliFlow
                    ? izin.status === 'menunggu_persetujuan'
                      ? { label: 'Menunggu Persetujuan Pengurus', tone: 'warning' as const }
                      : izin.status === 'disetujui'
                      ? { label: 'Disetujui · Siap Dijemput', tone: 'success' as const }
                      : izin.status === 'ditolak'
                      ? { label: 'Ditolak Pengurus', tone: 'danger' as const }
                      : getPerizinanStatusLabel(
                          izin.status,
                          isPulang ? 'izin_pulang' : 'izin_keluar'
                        )
                    : getPerizinanStatusLabel(
                        izin.status,
                        isPulang ? 'izin_pulang' : 'izin_keluar'
                      );
                  const shortSummary = izin.tujuan?.trim() || izin.alasan?.trim() || '-';
                  return (
                    <tr key={izin.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23] align-middle">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{izin.namaSantri}</div>
                        <div className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                          {izin.kodeIzin} · NIS {izin.nisSantri}
                        </div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400">{izin.asrama}</div>
                      </td>

                      <td className="py-2.5 px-4 min-w-[210px] max-w-[250px]">
                          <div className="flex items-center gap-1.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                                isLiburan
                                  ? 'bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300'
                                  : isPulang
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-[#9A721A] dark:text-[#E8C55A]'
                                  : 'bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-emerald-200'
                              }`}
                            >
                              {isLiburan ? (
                                <Calendar className="w-3 h-3" />
                              ) : isPulang ? (
                                <Home className="w-3 h-3" />
                              ) : (
                                <DoorOpen className="w-3 h-3" />
                              )}
                              {isLiburan ? 'Liburan Resmi' : isPulang ? 'Izin Pulang' : 'Izin Keluar'}
                            </span>
                            {!isWaliFlow && !isLiburan && (
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                                  isWaliReq
                                    ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/50'
                                    : 'bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {isWaliReq ? 'Pengajuan Wali' : 'Catat Pengurus'}
                              </span>
                            )}
                          </div>
                          <div
                            title={shortSummary}
                            className="text-[11px] font-medium text-[#1F352D] dark:text-slate-200 mt-1 truncate max-w-[230px]"
                          >
                            {shortSummary}
                          </div>
                          <button
                            type="button"
                            onClick={() => setDetailIzin(izin)}
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0C3B2E] dark:text-[#E8C55A] hover:underline cursor-pointer"
                          >
                            <Eye className="w-3 h-3 shrink-0" />
                            <span>Lihat selengkapnya</span>
                          </button>
                        </td>

                        <td className="py-2.5 px-4 font-mono text-[11px] tabular-nums space-y-0.5 whitespace-nowrap">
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

                        <td className="py-2.5 px-4 max-w-[220px] space-y-0.5 whitespace-nowrap">
                          {izin.metodeVerifikasiKeluar ? (
                            <div className="truncate">
                              <span className="font-medium text-[#0C3B2E] dark:text-emerald-200">
                                Keluar: {formatVerificationMethod(izin.metodeVerifikasiKeluar)}
                              </span>
                            </div>
                          ) : (
                            <div className="text-[#647D73] dark:text-slate-400">Belum check-out</div>
                          )}

                          {izin.metodeVerifikasiKembali ? (
                            <div className="truncate">
                              <span className="font-medium text-[#0C3B2E] dark:text-emerald-200">
                                Kembali: {formatVerificationMethod(izin.metodeVerifikasiKembali)}
                              </span>
                            </div>
                          ) : (
                            izin.metodeVerifikasiKeluar && (
                              <div className="text-[11px] text-[#647D73] dark:text-slate-400 truncate">
                                Petugas: {izin.petugasKeluar}
                              </div>
                            )
                          )}
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <StatusIndicator label={st.label} tone={st.tone} />
                          {isWaliFlow && izin.status === 'menunggu_persetujuan' && (
                            <div className="mt-1 text-[11px] text-amber-700 dark:text-amber-300 whitespace-normal max-w-[200px]">
                              Menunggu konfirmasi pengurus pondok.
                            </div>
                          )}
                          {isWaliFlow && izin.status === 'disetujui' && (
                            <div className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-300 whitespace-normal max-w-[210px]">
                              Siap dijemput di pos gerbang ({izin.disetujuiOleh || 'Pengurus'}).
                            </div>
                          )}
                          {izin.status === 'ditolak' && izin.catatanPetugas && (
                            <div className="mt-1 text-[11px] text-[#B91C1C] dark:text-rose-300 whitespace-normal max-w-[210px]">
                              Catatan: {izin.catatanPetugas}
                            </div>
                          )}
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

                        {!isWaliFlow &&
                          (canVerify ? (
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex flex-col sm:flex-row items-end sm:items-center gap-1.5">
                                {izin.status === 'menunggu_persetujuan' && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={decisionBusyId === izin.id}
                                      onClick={() => handleDecision(izin.id, 'disetujui')}
                                      className="px-2.5 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] text-white text-[11px] font-semibold hover:bg-[#134E3D] cursor-pointer disabled:opacity-60"
                                    >
                                      {decisionBusyId === izin.id ? 'Memproses...' : 'Setujui'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={decisionBusyId === izin.id}
                                      onClick={() => {
                                        setRejectModalIzin(izin);
                                        setRejectNote('');
                                      }}
                                      className="px-2.5 py-1.5 rounded-md border border-[#E5C5C5] dark:border-rose-800/60 text-[#B91C1C] dark:text-rose-300 text-[11px] font-medium hover:bg-[#FEF2F2] dark:hover:bg-rose-950/60 cursor-pointer disabled:opacity-60"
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
                          ))}
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        )}
      </DataPanel>

      {/* Modal Ajukan Izin (Wali Santri) vs Catat Izin Langsung (Pengurus) */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={
          isWaliFlow
            ? 'Ajukan Permohonan Izin Ananda'
            : canVerify
            ? 'Pencatatan Langsung Izin Santri (Pengurus)'
            : 'Rekomendasi Perizinan Santri'
        }
        subtitle={
          isWaliFlow
            ? 'Permohonan izin akan dikirim ke antrean Pengurus untuk ditinjau dan disetujui terlebih dahulu.'
            : 'Pilih kamar terlebih dahulu untuk menyaring daftar santri, lalu tentukan alasan dan jadwal keluar/kembali.'
        }
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreateIzin} className="space-y-4">
          {isWaliFlow ? (
            /* Wali Santri: Tersinkron otomatis, TANPA pilih kamar; pemilih anak muncul HANYA jika > 1 anak */
            santriList.length === 0 ? (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200">
                Belum ada data santri yang tertaut dengan akun Wali Santri ini. Silakan hubungi pengurus pondok untuk sinkronisasi NIS ananda.
              </div>
            ) : santriList.length === 1 ? (
              <div className="p-3.5 rounded-xl bg-[#F6FAF8] dark:bg-[#0A1914] border border-[#DCE5E0] dark:border-[#1E3B31] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold text-[#597067] dark:text-slate-400 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-emerald-300" />
                    <span>Ananda Tersinkron Otomatis</span>
                  </div>
                  <div className="mt-1 text-sm font-bold text-[#0C3B2E] dark:text-emerald-100">
                    {santriList[0].nama}
                  </div>
                  <div className="text-[11px] text-[#526B61] dark:text-slate-300 mt-0.5">
                    NIS {santriList[0].nis} · {santriList[0].asrama} · Kamar {santriList[0].kamar} · {santriList[0].namaKelas}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                  Tersinkron Akun Wali
                </span>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-[#F6FAF8] dark:bg-[#0A1914] border border-[#DCE5E0] dark:border-[#1E3B31]">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 mb-1">
                  <Users className="w-3.5 h-3.5" />
                  1. Pilih Ananda ({santriList.length} anak terdaftar)
                </label>
                <select
                  value={selectedSantriId}
                  onChange={(e) => setSelectedSantriId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                  required
                >
                  {santriList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nama} — NIS {s.nis} ({s.asrama} · Kamar {s.kamar})
                    </option>
                  ))}
                </select>
              </div>
            )
          ) : (
            /* Pengurus: Langkah 1 & 2: Pilih Kamar -> Pilih Santri */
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
          )}

          {/* Kategori Izin & Alasan Cepat / Manual */}
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1.5">
              {isWaliFlow
                ? `${santriList.length > 1 ? '2' : '1'}. Kategori Permohonan Izin`
                : '3. Kategori Perizinan'}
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

          {/* Jam Keluar & Rencana Kembali */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                {isWaliFlow
                  ? `${santriList.length > 1 ? '3' : '2'}. Jadwal Keluar / Penjemputan`
                  : '4. Waktu Keluar Pondok'}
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

          {isWaliFlow && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-950/35 px-3.5 py-2.5 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
              Setelah dikirim, pengajuan berstatus <strong>Menunggu Persetujuan Pengurus</strong>. Setelah dikonfirmasi pengurus, status otomatis berubah menjadi <strong>Disetujui</strong> sehingga ananda siap dijemput.
            </div>
          )}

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
              disabled={submitting || (isWaliFlow && santriList.length === 0)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer disabled:opacity-60"
            >
              {isWaliFlow && <Send className="w-3.5 h-3.5 text-[#E3BA54]" />}
              <span>
                {isWaliFlow
                  ? submitting
                    ? 'Mengirim Pengajuan...'
                    : 'Ajukan Izin & Minta Persetujuan'
                  : submitting
                  ? 'Menyimpan...'
                  : canVerify
                  ? 'Simpan & Catat Perizinan'
                  : 'Kirim Rekomendasi Izin'}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Catatan Penolakan Pengajuan Izin (Pengurus) */}
      <Modal
        open={rejectModalIzin !== null}
        onClose={() => {
          setRejectModalIzin(null);
          setRejectNote('');
        }}
        title="Tolak Pengajuan Izin"
        subtitle={
          rejectModalIzin
            ? `${rejectModalIzin.namaSantri} (${rejectModalIzin.kodeIzin}) · ${rejectModalIzin.jenisIzin}`
            : undefined
        }
        maxWidth="max-w-md"
      >
        {rejectModalIzin && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleDecision(rejectModalIzin.id, 'ditolak', rejectNote.trim() || undefined);
            }}
            className="space-y-4"
          >
            <div className="text-xs text-[#4C635A] dark:text-slate-300 leading-relaxed">
              Anda dapat menuliskan alasan penolakan agar Wali Santri mengetahui pertimbangan pengurus.
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Alasan / Catatan Penolakan (Opsional)
              </label>
              <textarea
                rows={3}
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="Contoh: Jadwal berbenturan dengan ujian kitab / mohon dijadwalkan ulang."
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E7EEEA] dark:border-[#1E3B31]">
              <button
                type="button"
                onClick={() => {
                  setRejectModalIzin(null);
                  setRejectNote('');
                }}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#4C635A] dark:text-slate-300 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={decisionBusyId === rejectModalIzin.id}
                className="px-4 py-2 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {decisionBusyId === rejectModalIzin.id ? 'Memproses...' : 'Konfirmasi Tolak'}
              </button>
            </div>
          </form>
        )}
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
              <Suspense fallback={<PortalSuspenseFallback label="Memuat kamera biometrik..." />}>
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
              </Suspense>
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

      {/* Modal Detail Lengkap Perizinan ("Lihat selengkapnya") */}
      <Modal
        open={Boolean(detailIzin)}
        onClose={() => setDetailIzin(null)}
        title="Detail Lengkap Perizinan & Gerbang"
        subtitle="Rincian alasan, tujuan, penjemput, penyetuju, jadwal, dan log verifikasi."
        maxWidth="max-w-lg"
      >
        {detailIzin && (() => {
          const d = detailIzin;
          const isLiburanD = d.jenisIzin === 'Liburan Resmi';
          const isPulangD = d.jenisIzin === 'Izin Pulang';
          const stD = isLiburanD
            ? d.status === 'sedang_keluar'
              ? { label: 'LIBURAN', tone: 'info' as const }
              : d.status === 'kembali_terlambat'
              ? { label: 'KEMBALI (Terlambat)', tone: 'danger' as const }
              : d.status === 'kembali_tepat_waktu'
              ? { label: 'KEMBALI', tone: 'success' as const }
              : getPerizinanStatusLabel(d.status, 'izin_pulang')
            : getPerizinanStatusLabel(d.status, isPulangD ? 'izin_pulang' : 'izin_keluar');
          return (
            <div className="space-y-3.5 text-xs">
              <div className="p-3 rounded-xl bg-[#F4F8F6] dark:bg-[#0A1914] border border-[#DCE6E0] dark:border-[#1E3B31] flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#0C3B2E] dark:text-emerald-200">
                    {d.namaSantri}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#597067] dark:text-slate-300 mt-0.5">
                    {d.kodeIzin} · NIS {d.nisSantri} · {d.asrama}
                  </div>
                </div>
                <StatusIndicator label={stD.label} tone={stD.tone} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A]">
                  <div className="text-[11px] text-[#647D73] dark:text-slate-400">Kategori &amp; Jenis</div>
                  <div className="font-semibold text-[#14241E] dark:text-slate-100 mt-0.5">
                    {d.jenisIzin}
                  </div>
                  <div className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5">
                    Sumber: {isFromWaliSubmission(d) ? 'Pengajuan Wali Santri' : 'Catat Pengurus / Gerbang'}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A]">
                  <div className="text-[11px] text-[#647D73] dark:text-slate-400">Penjemput / Pendamping</div>
                  <div className="font-semibold text-[#14241E] dark:text-slate-100 mt-0.5">
                    {d.penjemput || '-'}
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914] space-y-2">
                <div>
                  <div className="text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200">
                    Tujuan Lengkap
                  </div>
                  <div className="text-[#14241E] dark:text-slate-100 mt-0.5">
                    {d.tujuan || '-'}
                  </div>
                </div>
                <div className="pt-2 border-t border-[#E3EAE6] dark:border-[#19332A]">
                  <div className="text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200">
                    Alasan / Keterangan Lengkap
                  </div>
                  <p className="text-[#384E45] dark:text-slate-200 leading-relaxed mt-0.5 whitespace-pre-line">
                    {d.alasan || '-'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A]">
                  <div className="text-[11px] text-[#647D73] dark:text-slate-400">Diajukan Oleh</div>
                  <div className="font-semibold text-[#14241E] dark:text-slate-100 mt-0.5">
                    {d.diajukanOleh || '-'}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A]">
                  <div className="text-[11px] text-[#647D73] dark:text-slate-400">Disetujui Oleh</div>
                  <div className="font-semibold text-[#14241E] dark:text-slate-100 mt-0.5">
                    {d.disetujuiOleh || 'Belum disetujui'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono text-[11px] tabular-nums">
                <div className="p-2.5 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A]">
                  <div className="font-sans text-[#647D73] dark:text-slate-400">Keluar</div>
                  <div className="font-semibold text-[#14241E] dark:text-slate-100 mt-0.5">
                    {d.waktuKeluarAktual
                      ? formatDateTimeId(d.waktuKeluarAktual)
                      : `Rencana ${formatDateTimeId(d.waktuKeluarRencana)}`}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A]">
                  <div className="font-sans text-[#647D73] dark:text-slate-400">Batas Kembali</div>
                  <div className="font-semibold text-[#9A721A] dark:text-[#E8C55A] mt-0.5">
                    {formatDateTimeId(d.batasKembali)}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A]">
                  <div className="font-sans text-[#647D73] dark:text-slate-400">Kembali</div>
                  <div className="font-semibold text-[#14241E] dark:text-slate-100 mt-0.5">
                    {d.waktuKembaliAktual ? formatDateTimeId(d.waktuKembaliAktual) : '-'}
                  </div>
                  {d.waktuKembaliAktual && (
                    <div
                      className={`font-sans mt-0.5 font-semibold ${
                        d.keterlambatanMenit > 0
                          ? 'text-[#B91C1C] dark:text-rose-300'
                          : 'text-[#157347] dark:text-emerald-300'
                      }`}
                    >
                      {formatLateness(d.keterlambatanMenit)}
                    </div>
                  )}
                </div>
              </div>

              {(d.metodeVerifikasiKeluar || d.metodeVerifikasiKembali) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {d.metodeVerifikasiKeluar && (
                    <div className="p-3 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A]">
                      <div className="text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200">
                        Verifikasi Keluar
                      </div>
                      <div className="mt-0.5 text-[#14241E] dark:text-slate-100">
                        {formatVerificationMethod(d.metodeVerifikasiKeluar)}
                      </div>
                      <div className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5">
                        Petugas: {d.petugasKeluar || '-'}
                      </div>
                      {d.alasanManualKeluar && (
                        <div className="text-[11px] text-[#9A6700] dark:text-amber-300 mt-0.5">
                          Catatan manual: {d.alasanManualKeluar}
                        </div>
                      )}
                    </div>
                  )}
                  {d.metodeVerifikasiKembali && (
                    <div className="p-3 rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A]">
                      <div className="text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200">
                        Verifikasi Kembali
                      </div>
                      <div className="mt-0.5 text-[#14241E] dark:text-slate-100">
                        {formatVerificationMethod(d.metodeVerifikasiKembali)}
                      </div>
                      <div className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5">
                        Petugas: {d.petugasKembali || '-'}
                      </div>
                      {d.alasanManualKembali && (
                        <div className="text-[11px] text-[#9A6700] dark:text-amber-300 mt-0.5">
                          Catatan manual: {d.alasanManualKembali}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {d.catatanPetugas && (
                <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/40 text-[#7A5400] dark:text-amber-200">
                  <div className="text-[11px] font-semibold">Catatan Petugas</div>
                  <div className="mt-0.5">{d.catatanPetugas}</div>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setDetailIzin(null)}
                  className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Terminal Layar Penuh Pos Gerbang · Gateway Terpadu (Wajah + QR Simultan) */}
      {posGerbangOpen && (
        <Suspense fallback={<ModalSuspenseFallback label="Membuka Pos Gerbang..." />}>
          <PosGerbangTerminal
            open={posGerbangOpen}
            onClose={() => setPosGerbangOpen(false)}
            user={user}
            santriList={santriList}
            perizinanList={perizinanList}
            onReload={onReload}
          />
        </Suspense>
      )}
    </div>
  );
}