import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  RefreshCw,
  ScanFace,
  Search,
  ShieldCheck,
  Sparkles,
  SwitchCamera,
  UserCheck,
  VideoOff,
} from 'lucide-react';
import type { PerizinanRecord, SantriRecord, UserAccount } from '../../shared/types';
import { enrollMySantriFace, enrollSantriFaceByStaff } from '../../lib/api';
import {
  compareCaptureAgainstSantriSamples,
  ensureNeuralFaceModelsLoaded,
  extractFaceCaptureFromVideo,
  getNormalizedSamplesForSantri,
  isValidFaceDescriptorStrict,
  NEURAL_FACE_MODEL_VERSION,
  stopMediaStream,
} from '../../lib/faceBiometric';

type FaceGatewayTab = 'verifikasi' | 'daftar';

interface FaceGatewayPanelProps {
  user: UserAccount;
  santriList: SantriRecord[];
  perizinanList?: PerizinanRecord[];
  /** Jika dibuka dari modal verifikasi izin tertentu */
  lockedIzin?: PerizinanRecord | null;
  verifyPhase?: 'checkout' | 'checkin';
  /** Jika dibuka khusus untuk pendaftaran wajah mandiri santri */
  selfEnrollOnly?: boolean;
  initialTab?: FaceGatewayTab;
  initialSantriId?: string;
  /** Callback setelah foto & deskriptor wajah berhasil disimpan */
  onSantriEnrolled: (updated: SantriRecord) => Promise<void> | void;
  /** Callback verifikasi wajah berhasil pada mode modal atau Pos Gerbang */
  onVerifySuccess?: (payload: {
    izin: PerizinanRecord;
    phase: 'checkout' | 'checkin';
    confidence: number;
  }) => Promise<void> | void;
  onFallbackQr?: () => void;
  onFallbackManual?: () => void;
}

export function FaceGatewayPanel({
  user,
  santriList,
  perizinanList = [],
  lockedIzin = null,
  verifyPhase,
  selfEnrollOnly = false,
  initialTab = 'verifikasi',
  initialSantriId,
  onSantriEnrolled,
  onVerifySuccess,
  onFallbackQr,
  onFallbackManual,
}: FaceGatewayPanelProps) {
  const [activeTab, setActiveTab] = useState<FaceGatewayTab>(
    selfEnrollOnly ? 'daftar' : initialTab
  );

  // Selected Izin in Pos Gerbang mode (when lockedIzin is null)
  const gatePendingIzin = useMemo(
    () =>
      perizinanList.filter(
        (p) => p.status === 'disetujui' || p.status === 'sedang_keluar'
      ),
    [perizinanList]
  );

  const [selectedIzinId, setSelectedIzinId] = useState<string>(
    lockedIzin?.id ?? gatePendingIzin[0]?.id ?? ''
  );

  const activeIzin = useMemo(() => {
    if (lockedIzin) return lockedIzin;
    return gatePendingIzin.find((p) => p.id === selectedIzinId) ?? gatePendingIzin[0] ?? null;
  }, [lockedIzin, gatePendingIzin, selectedIzinId]);

  const effectivePhase: 'checkout' | 'checkin' =
    verifyPhase ?? (activeIzin?.status === 'sedang_keluar' ? 'checkin' : 'checkout');

  // Selected Santri for Tab 2 (Daftar Wajah)
  const [enrollSearch, setEnrollSearch] = useState('');
  const [selectedEnrollSantriId, setSelectedEnrollSantriId] = useState<string>(
    initialSantriId ?? lockedIzin?.santriId ?? santriList[0]?.id ?? ''
  );

  const filteredEnrollSantri = useMemo(() => {
    const q = enrollSearch.trim().toLowerCase();
    if (!q) return santriList;
    return santriList.filter(
      (s) =>
        s.nama.toLowerCase().includes(q) ||
        s.nis.toLowerCase().includes(q) ||
        s.asrama.toLowerCase().includes(q)
    );
  }, [santriList, enrollSearch]);

  const verifyTargetSantri = useMemo(() => {
    if (!activeIzin) return null;
    return santriList.find((s) => s.id === activeIzin.santriId) ?? null;
  }, [activeIzin, santriList]);

  const enrollTargetSantri = useMemo(() => {
    if (selfEnrollOnly) return santriList[0] ?? null;
    return (
      santriList.find((s) => s.id === selectedEnrollSantriId) ??
      filteredEnrollSantri[0] ??
      santriList[0] ??
      null
    );
  }, [selfEnrollOnly, santriList, selectedEnrollSantriId, filteredEnrollSantri]);

  // Camera & Recognition States
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [processing, setProcessing] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const stopCamera = useCallback(() => {
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraLoading(false);
  }, []);

  // Pastikan seluruh stream kamera berhenti saat unmount / tutup modal / ganti tab
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  // Sambungkan stream ke element <video> ketika videoRef tersedia
  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {
        // Auto-play dapat membutuhkan interaksi tambahan di browser tertentu
      });
    }
  }, [cameraActive]);

  const startCamera = useCallback(
    async (modeOverride?: 'user' | 'environment') => {
      const targetFacing = modeOverride ?? facingMode;
      setCameraError(null);
      setStatusNotice(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Browser atau perangkat ini tidak mendukung akses kamera langsung. Gunakan metode QR Code atau Verifikasi Manual.'
        );
        return;
      }

      stopCamera();
      setCameraLoading(true);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });
        streamRef.current = stream;
        setCameraActive(true);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Izin akses kamera ditolak oleh pengguna/browser. Aktifkan izin kamera pada bilah alamat atau gunakan QR Code / Manual.'
            : 'Kamera tidak ditemukan atau sedang dipakai aplikasi lain. Gunakan QR Code atau Verifikasi Manual.';
        setCameraError(msg);
        stopCamera();
      } finally {
        setCameraLoading(false);
      }
    },
    [facingMode, stopCamera]
  );

  const handleSwitchTab = (nextTab: FaceGatewayTab) => {
    if (nextTab === activeTab) return;
    stopCamera();
    setCameraError(null);
    setStatusNotice(null);
    setActiveTab(nextTab);
  };

  const handleToggleCameraFacing = async () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextFacing);
    if (cameraActive) {
      await startCamera(nextFacing);
    }
  };

  const handleVerifyFaceNow = async () => {
    if (!activeIzin || !verifyTargetSantri) {
      setStatusNotice({ tone: 'error', text: 'Pilih data izin santri terlebih dahulu.' });
      return;
    }
    if (
      !verifyTargetSantri.faceEnrolled ||
      getNormalizedSamplesForSantri(verifyTargetSantri).length === 0
    ) {
      setStatusNotice({
        tone: 'error',
        text: 'Profil wajah neural santri belum terdaftar atau masih format lama — daftar ulang wajah atau gunakan QR/NIS.',
      });
      return;
    }
    if (!videoRef.current || !cameraActive) {
      await startCamera();
      void ensureNeuralFaceModelsLoaded().catch(() => undefined);
      return;
    }

    setProcessing(true);
    setStatusNotice(null);
    try {
      const capture = await extractFaceCaptureFromVideo(videoRef.current);
      if (!capture.quality.ok) {
        setStatusNotice({
          tone: 'error',
          text: `Tidak Dikenali — Scan QR/NIS atau ulangi (${capture.quality.reason || 'kualitas gambar kurang memadai'}).`,
        });
        return;
      }

      const match = compareCaptureAgainstSantriSamples(
        {
          descriptor: capture.descriptor,
        },
        verifyTargetSantri
      );

      if (!match.matched) {
        setStatusNotice({
          tone: 'error',
          text: `Tidak Dikenali — Scan QR/NIS atau ulangi (skor ${match.score}%, jarak ${match.distance.toFixed(2)}).`,
        });
        return;
      }

      stopCamera();
      setStatusNotice({
        tone: 'success',
        text: `Wajah cocok dengan profil ${verifyTargetSantri.nama} (${match.score}%). Mencatat verifikasi Face Recognition...`,
      });
      if (onVerifySuccess) {
        await onVerifySuccess({
          izin: activeIzin,
          phase: effectivePhase,
          confidence: match.score,
        });
      }
    } catch (err) {
      setStatusNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Gagal mencocokkan wajah.',
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleEnrollFaceAction = async () => {
    if (!enrollTargetSantri) {
      setStatusNotice({ tone: 'error', text: 'Pilih santri terlebih dahulu.' });
      return;
    }

    if (!cameraActive) {
      await startCamera();
      void ensureNeuralFaceModelsLoaded().catch(() => undefined);
      return;
    }

    if (!videoRef.current) return;

    setProcessing(true);
    setStatusNotice(null);
    try {
      const capture = await extractFaceCaptureFromVideo(videoRef.current);
      if (!capture.quality.ok) {
        setStatusNotice({
          tone: 'error',
          text: `Kualitas foto wajah belum memadai (${capture.quality.reason || 'ulangi'}). Posisikan wajah utuh menghadap lurus ke kamera.`,
        });
        return;
      }

      const useSelfRoute = selfEnrollOnly && user.role === 'santri';
      const res = useSelfRoute
        ? await enrollMySantriFace({
            faceDescriptor: capture.descriptor,
            faceThumbnail: capture.thumbnail,
            faceModelVersion: NEURAL_FACE_MODEL_VERSION,
          })
        : await enrollSantriFaceByStaff(enrollTargetSantri.id, {
            faceDescriptor: capture.descriptor,
            faceThumbnail: capture.thumbnail,
            faceModelVersion: NEURAL_FACE_MODEL_VERSION,
          });

      if (
        !res?.data?.id ||
        res.data.faceEnrolled !== true ||
        res.data.faceModelVersion !== NEURAL_FACE_MODEL_VERSION ||
        !isValidFaceDescriptorStrict(res.data.faceDescriptor)
      ) {
        throw new Error('Server belum mengonfirmasi penyimpanan embedding neural 128-D yang valid. Ulangi perekaman.');
      }

      stopCamera();
      await onSantriEnrolled(res.data);
      setStatusNotice({
        tone: 'success',
        text: `Profil wajah neural ${res.data.nama} berhasil direkam & terverifikasi tersimpan.`,
      });
    } catch (err) {
      setStatusNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan data wajah santri.',
      });
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="p-4 rounded-xl border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914] space-y-4">
      {/* Header & 2 Tab Gateway Pemindai Wajah */}
      {!selfEnrollOnly && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pb-3 border-b border-[#E3EAE6] dark:border-[#1E3B31]">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-[#E3BA54] flex items-center justify-center shrink-0">
              <ScanFace className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200">
                Gateway Pemindai Wajah (Face Recognition)
              </div>
              <div className="text-[11px] text-[#597067] dark:text-slate-300">
                Verifikasi biometrik gerbang &amp; pendaftaran wajah santri
              </div>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Tab Gateway Pemindai Wajah"
            className="inline-flex p-1 rounded-lg bg-[#EAF1ED] dark:bg-[#10261F] border border-[#DCE5E0] dark:border-[#1E3B31] self-start"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'verifikasi'}
              onClick={() => handleSwitchTab('verifikasi')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                activeTab === 'verifikasi'
                  ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                  : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
              }`}
            >
              Verifikasi Gerbang
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'daftar'}
              onClick={() => handleSwitchTab('daftar')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                activeTab === 'daftar'
                  ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                  : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
              }`}
            >
              Daftar Wajah
            </button>
          </div>
        </div>
      )}

      {/* TAB 1 — VERIFIKASI GERBANG */}
      {activeTab === 'verifikasi' && !selfEnrollOnly && (
        <div className="space-y-3.5">
          {/* Pemilih Izin jika dibuka dari Pos Gerbang */}
          {!lockedIzin && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100">
                Pilih Santri / Izin Gerbang Aktif
              </label>
              {gatePendingIzin.length === 0 ? (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200">
                  Belum ada perizinan berstatus Siap Keluar atau Sedang Keluar untuk diverifikasi di gerbang.
                </div>
              ) : (
                <select
                  value={activeIzin?.id ?? ''}
                  onChange={(e) => {
                    stopCamera();
                    setStatusNotice(null);
                    setSelectedIzinId(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
                >
                  {gatePendingIzin.map((iz) => (
                    <option key={iz.id} value={iz.id}>
                      {iz.namaSantri} ({iz.kodeIzin}) —{' '}
                      {iz.status === 'sedang_keluar'
                        ? 'Check-In Kembali'
                        : 'Check-Out Keluar'}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {activeIzin && verifyTargetSantri && (
            <>
              {/* Kartu Status Pendaftaran Wajah Santri */}
              <div className="p-3 rounded-lg bg-white dark:bg-[#0D201A] border border-[#DCE5E0] dark:border-[#1E3B31] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {verifyTargetSantri.faceEnrolled && verifyTargetSantri.faceThumbnail ? (
                    <img
                      src={verifyTargetSantri.faceThumbnail}
                      alt={`Referensi wajah ${verifyTargetSantri.nama}`}
                      className="w-12 h-12 rounded-xl object-cover border-2 border-[#D4AF37] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-[#132B23] border border-slate-200 dark:border-[#1E3B31] flex items-center justify-center text-slate-400 shrink-0">
                      <ScanFace className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200 truncate">
                      {verifyTargetSantri.nama}
                    </div>
                    <div className="text-[11px] font-mono text-[#597067] dark:text-slate-300">
                      NIS {verifyTargetSantri.nis} · {activeIzin.kodeIzin}
                    </div>
                    <div className="mt-1">
                      {verifyTargetSantri.faceEnrolled ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/70 text-[#157347] dark:text-emerald-300">
                          <ShieldCheck className="w-3 h-3" />
                          Wajah Terdaftar · Siap Cocokkan
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950/70 text-[#9A6700] dark:text-amber-300">
                          <AlertCircle className="w-3 h-3" />
                          Belum Daftar Wajah
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-[#E5F3EC] dark:bg-[#132B23] text-[#0C3B2E] dark:text-emerald-200 shrink-0">
                  {effectivePhase === 'checkout' ? 'Verifikasi Keluar' : 'Verifikasi Kembali'}
                </div>
              </div>

              {/* Cek sebelum kamera mencocokkan: apakah santri sudah terdaftar wajahnya */}
              {!verifyTargetSantri.faceEnrolled ? (
                <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/40 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-[#9A6700] dark:text-amber-300 shrink-0 mt-0.5" />
                    <p className="text-xs font-medium text-[#5A4312] dark:text-amber-200 leading-relaxed">
                      Wajah santri belum terdaftar — pindah ke tab Daftar Wajah terlebih dahulu
                      atau gunakan QR Code.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedEnrollSantriId(verifyTargetSantri.id);
                        handleSwitchTab('daftar');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold hover:bg-[#134E3D] cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#E3BA54]" />
                      <span>Pindah ke Tab Daftar Wajah</span>
                    </button>
                    {onFallbackQr && (
                      <button
                        type="button"
                        onClick={() => {
                          stopCamera();
                          onFallbackQr();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 cursor-pointer"
                      >
                        <span>Gunakan QR Code</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Kotak Pemindai Kamera */}
                  <div className="relative rounded-xl overflow-hidden bg-[#061510] border border-[#1E3B31] aspect-[4/3] sm:aspect-video max-h-[290px] w-full flex items-center justify-center">
                    {cameraActive ? (
                      <>
                        <video
                          ref={videoRef}
                          playsInline
                          muted
                          autoPlay
                          className={`w-full h-full object-cover ${
                            facingMode === 'user' ? 'scale-x-[-1]' : ''
                          }`}
                        />
                        {/* Panduan Bingkai Wajah */}
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                          <div className="w-40 h-44 sm:w-44 sm:h-52 rounded-3xl border-2 border-dashed border-[#E3BA54]/85 shadow-[0_0_0_9999px_rgba(4,16,12,0.32)]" />
                        </div>
                        {/* Badge Petugas & Switch Kamera */}
                        <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                          <span className="px-2.5 py-1 rounded-full bg-black/60 text-emerald-200 text-[10px] font-semibold backdrop-blur-xs">
                            Kamera Aktif · {facingMode === 'user' ? 'Depan' : 'Belakang'}
                          </span>
                          <button
                            type="button"
                            onClick={handleToggleCameraFacing}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/65 hover:bg-black/80 text-white text-[10px] font-semibold cursor-pointer backdrop-blur-xs"
                          >
                            <SwitchCamera className="w-3.5 h-3.5 text-[#E3BA54]" />
                            <span>Ganti Kamera</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="p-5 text-center space-y-3 max-w-sm">
                        <div className="w-12 h-12 mx-auto rounded-2xl bg-[#102A21] border border-[#1E4739] flex items-center justify-center text-[#E3BA54]">
                          <Camera className="w-6 h-6" />
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs font-bold text-white">
                            Pemindai Wajah Pos Gerbang Siap
                          </div>
                          <p className="text-[11px] text-emerald-100/75 leading-relaxed">
                            Tekan tombol di bawah untuk mengaktifkan kamera dan mencocokkan wajah{' '}
                            <span className="font-semibold text-white">
                              {verifyTargetSantri.nama}
                            </span>
                            .
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            disabled={cameraLoading}
                            onClick={() => void startCamera()}
                            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#0B3D2E] to-[#16634B] hover:brightness-110 border border-[#D4AF37]/60 text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-60"
                          >
                            <Camera className="w-4 h-4 text-[#E3BA54]" />
                            <span>
                              {cameraLoading ? 'MEMBUKA KAMERA...' : 'NYALAKAN KAMERA'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={handleToggleCameraFacing}
                            title="Pilih kamera depan atau belakang"
                            className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-emerald-100 text-[11px] font-semibold cursor-pointer"
                          >
                            <SwitchCamera className="w-3.5 h-3.5" />
                            <span>{facingMode === 'user' ? 'Depan' : 'Belakang'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Tombol Aksi Saat Kamera Aktif */}
                  {cameraActive && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={processing}
                        onClick={() => void handleVerifyFaceNow()}
                        className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-60"
                      >
                        <UserCheck className="w-4 h-4 text-[#E3BA54]" />
                        <span>
                          {processing
                            ? 'Mencocokkan Wajah...'
                            : effectivePhase === 'checkout'
                            ? 'Cocokkan & Catat Keluar (Face Recognition)'
                            : 'Cocokkan & Catat Kembali (Face Recognition)'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={stopCamera}
                        className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-xs font-semibold text-[#526B61] dark:text-slate-300 cursor-pointer"
                      >
                        <VideoOff className="w-3.5 h-3.5" />
                        <span>Matikan</span>
                      </button>
                    </div>
                  )}

                  {/* Kotak Info Kecil Di Bawah Kamera */}
                  <div className="p-3 rounded-lg bg-[#EEF6F2] dark:bg-[#10261F] border border-[#CFE4D8] dark:border-emerald-800/70 text-[11px] text-[#1F352D] dark:text-slate-200 flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 leading-relaxed">
                      <Sparkles className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-[#E8C55A] shrink-0 mt-0.5" />
                      <span>
                        Mode Pemindaian Aktif. Wajah akan dicocokkan dengan profil santri. Jika AI
                        gagal atau pencahayaan kurang, gunakan QR Code atau Manual.
                      </span>
                    </div>
                    {(onFallbackQr || onFallbackManual) && (
                      <div className="flex items-center gap-2 shrink-0">
                        {onFallbackQr && (
                          <button
                            type="button"
                            onClick={() => {
                              stopCamera();
                              onFallbackQr();
                            }}
                            className="font-semibold text-[#0C3B2E] dark:text-emerald-300 hover:underline cursor-pointer"
                          >
                            QR
                          </button>
                        )}
                        {onFallbackManual && (
                          <button
                            type="button"
                            onClick={() => {
                              stopCamera();
                              onFallbackManual();
                            }}
                            className="font-semibold text-[#9A721A] dark:text-[#E8C55A] hover:underline cursor-pointer"
                          >
                            Manual
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2 — DAFTAR WAJAH (FACE ENROLLMENT) */}
      {activeTab === 'daftar' && (
        <div className="space-y-3.5">
          {/* Pemilih Santri (jika bukan self-enroll) */}
          {!selfEnrollOnly && (
            <div className="p-3 rounded-lg bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] space-y-2.5">
              <label className="block text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                Pilih Santri untuk Pendaftaran / Pembaruan Wajah
              </label>
              {santriList.length > 5 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={enrollSearch}
                    onChange={(e) => setEnrollSearch(e.target.value)}
                    placeholder="Cari nama, NIS, atau asrama santri..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-[#F9FBFA] dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100"
                  />
                </div>
              )}
              <select
                value={enrollTargetSantri?.id ?? ''}
                onChange={(e) => {
                  stopCamera();
                  setStatusNotice(null);
                  setSelectedEnrollSantriId(e.target.value);
                }}
                className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100"
              >
                {filteredEnrollSantri.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nama} — NIS {s.nis} ({s.asrama}) {s.faceEnrolled ? '· Terdaftar' : '· Belum Daftar'}
                  </option>
                ))}
              </select>
            </div>
          )}

          {enrollTargetSantri && (
            <>
              {/* Status Pendaftaran Wajah Saat Ini */}
              <div className="p-3 rounded-lg bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {enrollTargetSantri.faceEnrolled && enrollTargetSantri.faceThumbnail ? (
                    <img
                      src={enrollTargetSantri.faceThumbnail}
                      alt={`Foto wajah ${enrollTargetSantri.nama}`}
                      className="w-12 h-12 rounded-xl object-cover border-2 border-[#D4AF37] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-[#132B23] border border-slate-200 dark:border-[#1E3B31] flex items-center justify-center text-slate-400 shrink-0">
                      <ScanFace className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200 truncate">
                      {enrollTargetSantri.nama}
                    </div>
                    <div className="text-[11px] font-mono text-[#597067] dark:text-slate-300">
                      NIS {enrollTargetSantri.nis} · {enrollTargetSantri.asrama}
                    </div>
                  </div>
                </div>

                {enrollTargetSantri.faceEnrolled ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/70 text-[#157347] dark:text-emerald-300 shrink-0 whitespace-nowrap">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Wajah Terdaftar
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 dark:bg-amber-950/70 text-[#9A6700] dark:text-amber-300 shrink-0 whitespace-nowrap">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Belum Daftar Wajah
                  </span>
                )}
              </div>

              {/* Kotak Kamera Daftar Wajah */}
              <div className="relative rounded-xl overflow-hidden bg-[#061510] border border-[#1E3B31] aspect-[4/3] sm:aspect-video max-h-[290px] w-full flex items-center justify-center">
                {cameraActive ? (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className={`w-full h-full object-cover ${
                        facingMode === 'user' ? 'scale-x-[-1]' : ''
                      }`}
                    />
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="w-40 h-44 sm:w-44 sm:h-52 rounded-3xl border-2 border-dashed border-[#E3BA54]/85 shadow-[0_0_0_9999px_rgba(4,16,12,0.32)]" />
                    </div>
                    <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                      <span className="px-2.5 py-1 rounded-full bg-black/60 text-emerald-200 text-[10px] font-semibold backdrop-blur-xs">
                        Posisikan wajah di tengah bingkai
                      </span>
                      <button
                        type="button"
                        onClick={handleToggleCameraFacing}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/65 hover:bg-black/80 text-white text-[10px] font-semibold cursor-pointer backdrop-blur-xs"
                      >
                        <SwitchCamera className="w-3.5 h-3.5 text-[#E3BA54]" />
                        <span>Ganti Kamera</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="p-5 text-center space-y-3 max-w-sm">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[#102A21] border border-[#1E4739] flex items-center justify-center text-[#E3BA54]">
                      <ScanFace className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-white">
                        {enrollTargetSantri.faceEnrolled
                          ? 'Perbarui Profil Wajah Santri'
                          : 'Daftarkan Wajah Santri'}
                      </div>
                      <p className="text-[11px] text-emerald-100/75 leading-relaxed">
                        Kamera akan mengambil foto wajah, mengekstrak deskriptor ringan, dan
                        menyimpan thumbnail terkompresi ke profil santri.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={cameraLoading}
                        onClick={() => void startCamera()}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#0B3D2E] to-[#16634B] hover:brightness-110 border border-[#D4AF37]/60 text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-60"
                      >
                        <Camera className="w-4 h-4 text-[#E3BA54]" />
                        <span>
                          {cameraLoading
                            ? 'MEMBUKA KAMERA...'
                            : 'NYALAKAN KAMERA & REKAM WAJAH'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleCameraFacing}
                        className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-emerald-100 text-[11px] font-semibold cursor-pointer"
                      >
                        <SwitchCamera className="w-3.5 h-3.5" />
                        <span>{facingMode === 'user' ? 'Depan' : 'Belakang'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {cameraActive && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => void handleEnrollFaceAction()}
                    className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C99A2E] hover:bg-[#B08320] text-[#06211A] text-xs font-bold shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    <Camera className="w-4 h-4" />
                    <span>
                      {processing
                        ? 'Menyimpan Profil Wajah...'
                        : 'REKAM & SIMPAN PROFIL WAJAH'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-xs font-semibold text-[#526B61] dark:text-slate-300 cursor-pointer"
                  >
                    <VideoOff className="w-3.5 h-3.5" />
                    <span>Matikan</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Pesan Error Kamera & Status Pemindaian */}
      {cameraError && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs text-[#991B1B] dark:text-rose-300 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{cameraError}</span>
        </div>
      )}

      {statusNotice && (
        <div
          className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
            statusNotice.tone === 'success'
              ? 'bg-[#E5F3EC] dark:bg-[#132B23] border-[#BBDCC9] dark:border-emerald-800/70 text-[#0C3B2E] dark:text-emerald-200'
              : statusNotice.tone === 'error'
              ? 'bg-[#FEF2F2] dark:bg-rose-950/50 border-[#FECACA] dark:border-rose-800/60 text-[#991B1B] dark:text-rose-300'
              : 'bg-[#EEF6F2] dark:bg-[#10261F] border-[#CFE4D8] dark:border-emerald-800/70 text-[#1F352D] dark:text-slate-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {statusNotice.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#157347] dark:text-emerald-300" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{statusNotice.text}</span>
          </div>

          {!selfEnrollOnly &&
            activeTab === 'daftar' &&
            statusNotice.tone === 'success' &&
            activeIzin && (
              <button
                type="button"
                onClick={() => handleSwitchTab('verifikasi')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] text-white text-[11px] font-semibold cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Lanjut ke Verifikasi Gerbang →</span>
              </button>
            )}
        </div>
      )}
    </div>
  );
}
