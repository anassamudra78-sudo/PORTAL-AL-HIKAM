import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  QrCode,
  ScanFace,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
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

export function PerizinanSecurityModule({
  user,
  perizinanList,
  santriList,
  canVerify,
  onReload,
}: {
  user: UserAccount;
  perizinanList: PerizinanRecord[];
  santriList: SantriRecord[];
  canVerify: boolean;
  onReload: () => Promise<void>;
}) {
  const [statusFilter, setStatusFilter] = useState<string>('semua');
  const [createOpen, setCreateOpen] = useState(false);
  const [verifyModal, setVerifyModal] = useState<{
    izin: PerizinanRecord;
    phase: 'checkout' | 'checkin';
  } | null>(null);

  // Create form state
  const [selectedSantriId, setSelectedSantriId] = useState(santriList[0]?.id ?? '');
  const [jenisIzin, setJenisIzin] = useState<PerizinanRecord['jenisIzin']>('Izin Pulang');
  const [tujuan, setTujuan] = useState('');
  const [alasan, setAlasan] = useState('');
  const [penjemput, setPenjemput] = useState('');
  const [waktuKeluarRencana, setWaktuKeluarRencana] = useState('2026-12-01T08:00');
  const [batasKembali, setBatasKembali] = useState('2026-12-01T17:00');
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
  const [faceSimAck, setFaceSimAck] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const filteredList = useMemo(() => {
    if (statusFilter === 'semua') return perizinanList;
    if (statusFilter === 'terlambat') {
      return perizinanList.filter((i) => i.keterlambatanMenit > 0);
    }
    return perizinanList.filter((i) => i.status === statusFilter);
  }, [perizinanList, statusFilter]);

  const openVerification = (izin: PerizinanRecord, phase: 'checkout' | 'checkin') => {
    setMethod('qr_code');
    setQrInput('');
    setPetugasIdentitas(`${user.nama} (${user.kodeIdentitas})`);
    setAlasanManual('');
    setCatatanPetugas('');
    setFaceSimAck(false);
    setVerifyError(null);
    // Default timestamp: near planned time or slightly past deadline if user wants to test lateness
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
          santriId: selectedSantriId || santriList[0]?.id,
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
      setFeedback('Data perizinan baru berhasil dicatat dalam sistem.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal mengajukan izin.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyModal) return;
    setVerifyError(null);

    if (method === 'face_recognition_sim' && !faceSimAck) {
      setVerifyError(
        'Centang konfirmasi mode simulasi terlebih dahulu atau gunakan Verifikasi Manual Petugas.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const endpoint =
        verifyModal.phase === 'checkout'
          ? `/api/perizinan/${verifyModal.izin.id}/verify-checkout`
          : `/api/perizinan/${verifyModal.izin.id}/verify-checkin`;

      await apiRequest(endpoint, {
        method: 'POST',
        body: {
          metode: method,
          qrToken: qrInput,
          petugasIdentitas,
          alasanManual,
          waktuAktual: waktuAktual.length === 16 ? `${waktuAktual}:00` : waktuAktual,
          catatanPetugas,
        },
      });
      setVerifyModal(null);
      await onReload();
      setFeedback(
        verifyModal.phase === 'checkout'
          ? `Verifikasi keluar ${verifyModal.izin.namaSantri} berhasil dicatat.`
          : `Verifikasi kembali ${verifyModal.izin.namaSantri} berhasil dicatat beserta status ketepatan waktu.`
      );
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Verifikasi gagal diproses.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeModalSantri = verifyModal
    ? santriList.find((s) => s.id === verifyModal.izin.santriId)
    : null;

  return (
    <div className="space-y-6">
      {/* Biometric Compliance & 3-Method Architecture Notice */}
      <div className="bg-[#F3FAF6] border border-[#CFE4D8] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-[#0C3B2E] shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm text-[#1F352D] leading-relaxed">
            <span className="font-semibold text-[#0C3B2E]">
              Sistem Keamanan Perizinan 3 Metode Verifikasi:
            </span>{' '}
            Mendukung pemindaian <span className="font-medium">QR Code</span>,{' '}
            <span className="font-medium">Face Recognition (Mode Simulasi Terkunci)</span>, dan{' '}
            <span className="font-medium">Verifikasi Manual Petugas</span> dengan pencatatan
            waktu keluar, batas kembali, waktu kembali aktual, petugas, dan keterlambatan otomatis.
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setSelectedSantriId(santriList[0]?.id ?? '');
            setCreateOpen(true);
          }}
          className="px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
        >
          + Ajukan Izin Baru
        </button>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-lg bg-[#E5F3EC] border border-[#BBDCC9] text-xs font-medium text-[#0C3B2E]">
          {feedback}
        </div>
      )}

      {/* Filter Segmented Bar */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#EDF3F0] rounded-lg w-fit">
        {[
          { id: 'semua', label: 'Semua Izin' },
          { id: 'menunggu_persetujuan', label: 'Menunggu' },
          { id: 'disetujui', label: 'Siap Keluar' },
          { id: 'sedang_keluar', label: 'Sedang Keluar' },
          { id: 'terlambat', label: 'Terlambat' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === tab.id
                ? 'bg-white text-[#0C3B2E] font-semibold shadow-xs'
                : 'text-[#526B61] hover:text-[#0C3B2E]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main Perizinan Table */}
      <DataPanel
        title="Daftar & Log Verifikasi Perizinan Santri"
        subtitle="Audit lengkap jadwal, metode verifikasi gerbang, identitas petugas, serta perhitungan keterlambatan."
        noPadding
      >
        {filteredList.length === 0 ? (
          <EmptyState
            title="Belum ada catatan perizinan pada filter ini"
            description="Ubah filter status atau buat pengajuan perizinan baru untuk memulai pencatatan."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                  <th className="py-3 px-4">Santri & Kode Izin</th>
                  <th className="py-3 px-4">Keperluan & Penjemput</th>
                  <th className="py-3 px-4">Keluar / Batas / Kembali</th>
                  <th className="py-3 px-4">Verifikasi & Petugas</th>
                  <th className="py-3 px-4">Status & Keterlambatan</th>
                  {canVerify && <th className="py-3 px-4 text-right">Aksi Gerbang</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EBF1EE] text-xs">
                {filteredList.map((izin) => {
                  const st = getPerizinanStatusLabel(
                    izin.status,
                    izin.jenisIzin === 'Izin Pulang' ? 'izin_pulang' : 'izin_keluar'
                  );
                  return (
                    <tr key={izin.id} className="hover:bg-[#FAFDFB] align-top">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#0C3B2E]">{izin.namaSantri}</div>
                        <div className="text-[11px] text-[#597067] mt-0.5 font-mono tabular-nums">
                          {izin.kodeIzin} · NIS {izin.nisSantri}
                        </div>
                        <div className="text-[11px] text-[#647D73]">{izin.asrama}</div>
                      </td>

                      <td className="py-3.5 px-4 max-w-[240px]">
                        <div className="font-medium text-[#14241E]">{izin.jenisIzin}</div>
                        {izin.tujuan && (
                          <div className="text-[11px] font-medium text-[#0C3B2E] mt-0.5">
                            Tujuan: {izin.tujuan}
                          </div>
                        )}
                        <div className="text-[#4C635A] mt-0.5 leading-snug">{izin.alasan}</div>
                        <div className="text-[11px] text-[#647D73] mt-1">
                          Penjemput: {izin.penjemput}
                        </div>
                        {izin.disetujuiOleh && (
                          <div className="text-[11px] text-[#526B61]">
                            Disetujui: {izin.disetujuiOleh}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 font-mono text-[11px] tabular-nums space-y-1 whitespace-nowrap">
                        <div>
                          <span className="text-[#647D73]">Keluar: </span>
                          <span className="text-[#14241E]">
                            {izin.waktuKeluarAktual
                              ? formatDateTimeId(izin.waktuKeluarAktual)
                              : `Rencana ${formatDateTimeId(izin.waktuKeluarRencana)}`}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#647D73]">Batas: </span>
                          <span className="font-semibold text-[#9A721A]">
                            {formatDateTimeId(izin.batasKembali)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#647D73]">Kembali: </span>
                          <span className="text-[#14241E]">
                            {formatDateTimeId(izin.waktuKembaliAktual)}
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 max-w-[240px] space-y-1.5">
                        {izin.metodeVerifikasiKeluar ? (
                          <div>
                            <div className="font-medium text-[#0C3B2E]">
                              Keluar · {formatVerificationMethod(izin.metodeVerifikasiKeluar)}
                            </div>
                            <div className="text-[11px] text-[#526B61]">
                              Petugas: {izin.petugasKeluar}
                            </div>
                            {izin.alasanManualKeluar && (
                              <div className="text-[11px] text-[#9A6700] mt-0.5">
                                Catatan: {izin.alasanManualKeluar}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[#647D73]">Belum check-out</div>
                        )}

                        {izin.metodeVerifikasiKembali && (
                          <div className="pt-1.5 border-t border-[#EDF3F0]">
                            <div className="font-medium text-[#0C3B2E]">
                              Kembali · {formatVerificationMethod(izin.metodeVerifikasiKembali)}
                            </div>
                            <div className="text-[11px] text-[#526B61]">
                              Petugas: {izin.petugasKembali}
                            </div>
                            {izin.alasanManualKembali && (
                              <div className="text-[11px] text-[#9A6700] mt-0.5">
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
                                ? 'text-[#B91C1C]'
                                : 'text-[#157347]'
                            }`}
                          >
                            {formatLateness(izin.keterlambatanMenit)}
                          </div>
                        )}
                      </td>

                      {canVerify && (
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex flex-col sm:flex-row items-end sm:items-center gap-1.5">
                            {izin.status === 'menunggu_persetujuan' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDecision(izin.id, 'disetujui')}
                                  className="px-2.5 py-1.5 rounded-md bg-[#0C3B2E] text-white text-[11px] font-semibold hover:bg-[#134E3D] cursor-pointer"
                                >
                                  Setujui
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDecision(izin.id, 'ditolak')}
                                  className="px-2.5 py-1.5 rounded-md border border-[#E5C5C5] text-[#B91C1C] text-[11px] font-medium hover:bg-[#FEF2F2] cursor-pointer"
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
                                className="px-3 py-1.5 rounded-md bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Verifikasi Kembali
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </DataPanel>

      {/* Modal Ajukan Izin Baru */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Pengajuan Izin Keluar / Pulang Santri"
        subtitle="Tercatat langsung dalam antrean keamanan gerbang Pondok Pesantren Al-Hikam Kemayoran."
      >
        <form onSubmit={handleCreateIzin} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Nama Santri
            </label>
            <select
              value={selectedSantriId}
              onChange={(e) => setSelectedSantriId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              required
            >
              {santriList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nama} — NIS {s.nis} ({s.asrama})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Jenis Perizinan
              </label>
              <select
                value={jenisIzin}
                onChange={(e) =>
                  setJenisIzin(e.target.value as PerizinanRecord['jenisIzin'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
              >
                <option value="Izin Pulang">Izin Pulang</option>
                <option value="Izin Berobat">Izin Berobat</option>
                <option value="Izin Urusan Keluarga">Izin Urusan Keluarga</option>
                <option value="Izin Kegiatan Luar">Izin Kegiatan Luar</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Nama & Hubungan Penjemput
              </label>
              <input
                type="text"
                required
                value={penjemput}
                onChange={(e) => setPenjemput(e.target.value)}
                placeholder="Contoh: Bapak H. Bambang (Ayah)"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Rencana Waktu Keluar
              </label>
              <input
                type="datetime-local"
                required
                value={waktuKeluarRencana}
                onChange={(e) => setWaktuKeluarRencana(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                Batas Waktu Kembali
              </label>
              <input
                type="datetime-local"
                required
                value={batasKembali}
                onChange={(e) => setBatasKembali(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Alamat / Tujuan Kepergian
            </label>
            <input
              type="text"
              required
              value={tujuan}
              onChange={(e) => setTujuan(e.target.value)}
              placeholder="Contoh: Rumah Orang Tua · Bekasi / RS Mitra Keluarga Kemayoran"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] mb-1">
              Alasan Perizinan
            </label>
            <textarea
              rows={3}
              required
              value={alasan}
              onChange={(e) => setAlasan(e.target.value)}
              placeholder="Tuliskan keperluan izin secara jelas..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold text-[#4C635A] hover:bg-[#F3FAF6] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Menyimpan...' : 'Kirim Pengajuan'}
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
              <div className="text-xs font-semibold text-[#1F352D] mb-2">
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
                    id: 'face_recognition_sim' as VerificationMethod,
                    label: 'Face Recognition',
                    desc: 'Simulasi (Biometrik Off)',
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
                          ? 'border-[#0C3B2E] bg-[#F3FAF6] ring-1 ring-[#0C3B2E]/20'
                          : 'border-[#DCE5E0] bg-white hover:bg-[#FAFDFB]'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 mb-1.5 ${
                          active ? 'text-[#0C3B2E]' : 'text-[#647D73]'
                        }`}
                      />
                      <div className="text-xs font-bold text-[#0C3B2E]">{label}</div>
                      <div className="text-[11px] text-[#597067]">{desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Method-Specific Verification Panel */}
            {method === 'qr_code' && activeModalSantri && (
              <div className="p-4 rounded-lg border border-[#DCE5E0] bg-[#FAFDFB] flex flex-col sm:flex-row gap-4 items-center">
                <DeterministicQR value={activeModalSantri.qrCodeToken} size={104} />
                <div className="flex-1 w-full space-y-2.5">
                  <div className="text-xs text-[#4C635A]">
                    Token Referensi QR Unik (Non-PII):{' '}
                    <span className="font-mono font-semibold text-[#0C3B2E]">
                      {activeModalSantri.qrCodeToken}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#597067] leading-relaxed">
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
                      className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setQrInput(activeModalSantri.qrCodeToken)}
                      className="px-3 py-2 rounded-lg bg-[#E5F3EC] hover:bg-[#D4ECDF] text-[#0C3B2E] text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Simulasi Pindai QR
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMethod('manual');
                      setAlasanManual(MANUAL_REASONS[0]);
                    }}
                    className="text-[11px] font-medium text-[#9A721A] hover:underline cursor-pointer"
                  >
                    Kartu QR hilang atau tidak terbaca? Alihkan ke Verifikasi Manual →
                  </button>
                </div>
              </div>
            )}

            {method === 'face_recognition_sim' && (
              <div className="p-4 rounded-lg border border-[#E7D8B0] bg-[#FDF9EE] space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-[#9A6700] shrink-0 mt-0.5" />
                  <div className="text-xs text-[#5A4312] leading-relaxed">
                    <span className="font-bold">Biometrik Sungguhan Dinonaktifkan:</span> Sesuai
                    kebijakan keamanan Pondok Pesantren Al-Hikam Kemayoran (SK-DP/AHK/012/2026),
                    pemindaian wajah nyata tidak diaktifkan sampai seluruh prasyarat tata kelola
                    privasi berikut terpenuhi:
                  </div>
                </div>
                <ul className="text-[11px] text-[#5A4312] space-y-1 pl-6 list-disc">
                  <li>Persetujuan tertulis (informed consent) dari santri dan wali santri.</li>
                  <li>Enkripsi template biometrik end-to-end dengan kunci terpisah di server aman.</li>
                  <li>Pembatasan akses ketat khusus petugas gerbang berwenang & tercatat di Audit Log.</li>
                  <li>Kebijakan retensi dan penghapusan otomatis data biometrik saat santri lulus/keluar.</li>
                </ul>
                <label className="flex items-start gap-2 text-xs text-[#1F352D] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={faceSimAck}
                    onChange={(e) => setFaceSimAck(e.target.checked)}
                    className="mt-0.5 accent-[#0C3B2E]"
                  />
                  <span>
                    Saya memahami ini hanya alur uji simulasi tanpa pemindaian kamera/biometrik
                    asli.
                  </span>
                </label>
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setMethod('manual');
                      setAlasanManual(MANUAL_REASONS[2]);
                    }}
                    className="text-xs font-semibold text-[#0C3B2E] underline cursor-pointer"
                  >
                    Gunakan Verifikasi Manual oleh Petugas (Disarankan) →
                  </button>
                </div>
              </div>
            )}

            {method === 'manual' && (
              <div className="p-4 rounded-lg border border-[#DCE5E0] bg-[#FAFDFB] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#0C3B2E]">
                    Formulir Verifikasi Manual Petugas Piket
                  </div>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#E5F3EC] text-[#0C3B2E]">
                    Transaksi: {verifyModal.phase === 'checkout' ? 'Check-Out Keluar' : 'Check-In Kembali'}
                  </span>
                </div>
                <div className="text-[11px] text-[#526B61]">
                  Santri: <span className="font-semibold text-[#14241E]">{verifyModal.izin.namaSantri}</span>{' '}
                  (NIS {verifyModal.izin.nisSantri}) · Tercatat otomatis ke Audit Log Keamanan.
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] mb-1">
                    Alasan Verifikasi Manual (Wajib)
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {MANUAL_REASONS.map((preset, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setAlasanManual(preset)}
                        className="text-[11px] px-2.5 py-1 rounded-md border border-[#CBD7D1] bg-white hover:border-[#0C3B2E] text-[#1F352D] cursor-pointer text-left"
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
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] bg-white"
                  />
                </div>
              </div>
            )}

            {/* Officer Identity, Actual Time & Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                  Identitas Petugas Verifikasi
                </label>
                <input
                  type="text"
                  required
                  value={petugasIdentitas}
                  onChange={(e) => setPetugasIdentitas(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                  {verifyModal.phase === 'checkout'
                    ? 'Waktu Keluar Aktual'
                    : 'Waktu Kembali Aktual (Hitung Keterlambatan)'}
                </label>
                <input
                  type="datetime-local"
                  required
                  value={waktuAktual}
                  onChange={(e) => setWaktuAktual(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1]"
                />
              </div>
            </div>

            {verifyModal.phase === 'checkin' && (
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] mb-1">
                  Catatan Petugas Saat Kembali (Opsional)
                </label>
                <input
                  type="text"
                  value={catatanPetugas}
                  onChange={(e) => setCatatanPetugas(e.target.value)}
                  placeholder="Contoh: Santri tiba diantar wali dalam kondisi sehat."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1]"
                />
              </div>
            )}

            {verifyError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]"
              >
                {verifyError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E7EEEA]">
              <button
                type="button"
                onClick={() => setVerifyModal(null)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] text-xs font-semibold text-[#4C635A] hover:bg-[#F3FAF6] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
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
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
