import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clock,
  QrCode,
  RefreshCw,
  ScanFace,
  Search,
  ShieldCheck,
  SwitchCamera,
  VideoOff,
  X,
} from 'lucide-react';
import type {
  AuditLogRecord,
  PerizinanRecord,
  SantriRecord,
  UserAccount,
} from '../../shared/types';
import { apiRequest, enrollSantriFaceByStaff } from '../../lib/api';
import { extractFaceCaptureFromVideo, stopMediaStream } from '../../lib/faceBiometric';
import {
  decodeQrFromVideo,
  findBestFaceMatch,
  matchQrToSantri,
  playGateTone,
} from '../../lib/gateScanner';
import { getPerizinanStatusLabel } from '../../lib/format';
import { AlHikamEmblem } from '../ornaments/IslamicPattern';
import { useBodyScrollLock } from '../ui/Primitives';
import { useBackLayer } from '../../lib/backNavigation';

type TerminalTab = 'verifikasi' | 'daftar';
type GateVerifyMethodLabel = 'Verifikasi Wajah' | 'Verifikasi QR';

interface GateScanResult {
  santri: SantriRecord;
  methodLabel: GateVerifyMethodLabel;
  confidence?: number;
  statusIzin: string;
  phaseLabel: string;
  tone: 'success' | 'info' | 'warning';
  scannedAt: string;
}

interface GateActivityEntry {
  id: string;
  santriName: string;
  methodLabel: string;
  outcomeLabel: string;
  timeLabel: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'S';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatNowLocalIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(
    now.getHours()
  )}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function formatTimeOnly(isoOrTimestamp: string): string {
  const d = new Date(isoOrTimestamp);
  if (Number.isNaN(d.getTime())) {
    const match = isoOrTimestamp.match(/\d{2}:\d{2}(?::\d{2})?/);
    return match ? match[0] : isoOrTimestamp.slice(0, 16);
  }
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function mapAuditLogToActivity(log: AuditLogRecord): GateActivityEntry {
  const detail = log.detail || '';
  let methodLabel = 'Verifikasi Gerbang';
  if (detail.includes('Face Recognition') || detail.includes('Verifikasi Wajah')) {
    methodLabel = 'Verifikasi Wajah';
  } else if (detail.includes('QR Code') || detail.includes('Verifikasi QR')) {
    methodLabel = 'Verifikasi QR';
  } else if (detail.includes('Manual')) {
    methodLabel = 'Verifikasi Manual';
  }

  let outcomeLabel = 'Tercatat di Gerbang';
  if (log.aksi.includes('KELUAR')) {
    outcomeLabel = 'Check-Out Keluar';
  } else if (log.aksi.includes('KEMBALI')) {
    outcomeLabel = 'Check-In Kembali';
  } else {
    const statusMatch = detail.match(/Status Izin:\s*([^|]+)/i);
    if (statusMatch?.[1]) {
      outcomeLabel = statusMatch[1].trim();
    }
  }

  return {
    id: log.id,
    santriName: log.target,
    methodLabel,
    outcomeLabel,
    timeLabel: formatTimeOnly(log.waktu),
  };
}

export function PosGerbangTerminal({
  open,
  onClose,
  user,
  santriList,
  perizinanList,
  onReload,
}: {
  open: boolean;
  onClose: () => void;
  user: UserAccount;
  santriList: SantriRecord[];
  perizinanList: PerizinanRecord[];
  onReload: () => Promise<void>;
}) {
  useBodyScrollLock(open);

  const [activeTab, setActiveTab] = useState<TerminalTab>('verifikasi');
  const [logoFailed, setLogoFailed] = useState(false);

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Verifikasi Gerbang state
  const [processing, setProcessing] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [lastResult, setLastResult] = useState<GateScanResult | null>(null);
  const [scanBanner, setScanBanner] = useState<{
    tone: 'error' | 'info' | 'success';
    text: string;
  } | null>(null);
  const [recentLogs, setRecentLogs] = useState<GateActivityEntry[]>([]);

  // Daftar Wajah state
  const [lockedEnrollSantriId, setLockedEnrollSantriId] = useState<string>('');
  const [manualSearch, setManualSearch] = useState('');
  const [enrolling, setEnrolling] = useState(false);
  const [enrollBanner, setEnrollBanner] = useState<{
    tone: 'error' | 'info' | 'success';
    text: string;
  } | null>(null);

  // Mutable refs to keep the continuous scanner interval stable and race-free
  const santriListRef = useRef(santriList);
  const perizinanListRef = useRef(perizinanList);
  const activeTabRef = useRef(activeTab);
  const processingRef = useRef(processing);
  const cooldownUntilRef = useRef(0);
  const faceStreakRef = useRef<{ santriId: string; count: number } | null>(null);
  const lastQrNoticeRef = useRef<{ raw: string; at: number } | null>(null);
  const lastEnrollLockQrRef = useRef<{ santriId: string; at: number } | null>(null);

  santriListRef.current = santriList;
  perizinanListRef.current = perizinanList;
  activeTabRef.current = activeTab;
  processingRef.current = processing;

  const lockedEnrollSantri = useMemo(() => {
    if (!lockedEnrollSantriId) return null;
    return santriList.find((s) => s.id === lockedEnrollSantriId) ?? null;
  }, [santriList, lockedEnrollSantriId]);

  const manualSearchResults = useMemo(() => {
    const q = manualSearch.trim().toLowerCase();
    if (!q) return [];
    return santriList
      .filter(
        (s) =>
          s.nama.toLowerCase().includes(q) ||
          s.nis.toLowerCase().includes(q) ||
          s.asrama.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [santriList, manualSearch]);

  const enrolledCount = useMemo(
    () => santriList.filter((s) => s.faceEnrolled).length,
    [santriList]
  );

  const stopCamera = useCallback(() => {
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraLoading(false);
  }, []);

  const startCamera = useCallback(
    async (modeOverride?: 'user' | 'environment') => {
      const targetFacing = modeOverride ?? facingMode;
      setCameraError(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Peramban atau perangkat ini tidak mendukung akses kamera langsung.'
        );
        return;
      }

      stopCamera();
      setCameraLoading(true);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 960 },
            height: { ideal: 720 },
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
            ? 'Izin kamera ditolak. Aktifkan izin kamera pada peramban lalu tekan Nyalakan Kamera.'
            : 'Kamera tidak ditemukan atau sedang dipakai aplikasi lain.';
        setCameraError(msg);
        stopCamera();
      } finally {
        setCameraLoading(false);
      }
    },
    [facingMode, stopCamera]
  );

  // Sync video element when stream mounts
  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => undefined);
    }
  }, [cameraActive]);

  // Auto-load recent gate logs and start camera when opened
  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    let cancelled = false;
    void startCamera();

    void apiRequest<{ data: AuditLogRecord[] }>('/api/admin/audit-logs')
      .then((res) => {
        if (cancelled) return;
        const gateEntries = (res.data ?? [])
          .filter((l) => l.aksi.startsWith('VERIFIKASI_'))
          .slice(0, 5)
          .map(mapAuditLogToActivity);
        setRecentLogs(gateEntries);
      })
      .catch(() => undefined);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopCamera();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKey);
      stopCamera();
    };
  }, [open, onClose, startCamera, stopCamera]);

  // Cooldown 1-second display ticker
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      const remainingMs = cooldownUntilRef.current - Date.now();
      if (remainingMs <= 0) {
        setCooldownSeconds(0);
      } else {
        setCooldownSeconds(Math.ceil(remainingMs / 1000));
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [open]);

  const handleToggleFacing = async () => {
    const next = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(next);
    if (cameraActive) {
      await startCamera(next);
    }
  };

  const processGateVerification = useCallback(
    async (
      santri: SantriRecord,
      methodLabel: GateVerifyMethodLabel,
      confidence?: number
    ) => {
      if (processingRef.current) return;
      processingRef.current = true;
      setProcessing(true);
      setScanBanner(null);

      // Aktifkan cooldown 3 detik seketika agar tidak terjadi pencatatan ganda
      cooldownUntilRef.current = Date.now() + 3000;
      setCooldownSeconds(3);

      const metodeApi = methodLabel === 'Verifikasi Wajah' ? 'face_recognition' : 'qr_code';
      const nowLocal = formatNowLocalIso();
      const petugasIdentitas = `${user.nama} (${user.kodeIdentitas})`;

      // Cari perizinan yang siap check-out atau sedang check-in
      const santriPermits = perizinanListRef.current.filter((p) => p.santriId === santri.id);
      const readyCheckout = santriPermits.find((p) => p.status === 'disetujui');
      const activeCheckin = santriPermits.find((p) => p.status === 'sedang_keluar');
      const pendingApprove = santriPermits.find((p) => p.status === 'menunggu_persetujuan');

      try {
        let statusIzin = 'Di Dalam Pondok (Tanpa Izin Keluar Aktif)';
        let phaseLabel = 'Identitas Terkonfirmasi';
        let tone: GateScanResult['tone'] = 'info';

        if (readyCheckout) {
          const res = await apiRequest<{ data: PerizinanRecord }>(
            `/api/perizinan/${readyCheckout.id}/verify-checkout`,
            {
              method: 'POST',
              body: {
                metode: metodeApi,
                qrToken: santri.qrCodeToken,
                petugasIdentitas,
                waktuAktual: nowLocal,
              },
            }
          );
          statusIzin = `${res.data.jenisIzin} (${res.data.kodeIzin}) — Sedang Keluar`;
          phaseLabel = 'Verifikasi Keluar Disahkan';
          tone = 'success';
        } else if (activeCheckin) {
          const res = await apiRequest<{ data: PerizinanRecord }>(
            `/api/perizinan/${activeCheckin.id}/verify-checkin`,
            {
              method: 'POST',
              body: {
                metode: metodeApi,
                qrToken: santri.qrCodeToken,
                petugasIdentitas,
                waktuAktual: nowLocal,
              },
            }
          );
          const late = res.data.keterlambatanMenit ?? 0;
          statusIzin =
            late > 0
              ? `Kembali Terlambat ${late} menit (${res.data.kodeIzin})`
              : `Kembali Tepat Waktu (${res.data.kodeIzin})`;
          phaseLabel = late > 0 ? 'Verifikasi Kembali (Terlambat)' : 'Verifikasi Kembali Disahkan';
          tone = late > 0 ? 'warning' : 'success';
        } else {
          const fallbackLabel = pendingApprove
            ? `Menunggu Persetujuan (${pendingApprove.kodeIzin})`
            : 'Di Dalam Pondok · Tidak Ada Izin Keluar';
          const latest = santriPermits[0];
          if (latest && !pendingApprove) {
            const st = getPerizinanStatusLabel(
              latest.status,
              latest.jenisIzin === 'Izin Pulang' ? 'izin_pulang' : 'izin_keluar'
            );
            statusIzin = `${st.label} (${latest.kodeIzin})`;
          } else {
            statusIzin = fallbackLabel;
          }
          phaseLabel = pendingApprove ? 'Izin Belum Disetujui' : 'Pemindaian Gerbang Tercatat';
          tone = pendingApprove ? 'warning' : 'info';

          await apiRequest('/api/gate/scan-log', {
            method: 'POST',
            body: {
              santriId: santri.id,
              metode: metodeApi,
              statusIzinLabel: statusIzin,
              petugasIdentitas,
              confidence,
              waktuAktual: nowLocal,
            },
          });
        }

        playGateTone('success');

        const timeLabel = formatTimeOnly(nowLocal);
        setLastResult({
          santri,
          methodLabel,
          confidence,
          statusIzin,
          phaseLabel,
          tone,
          scannedAt: timeLabel,
        });

        setRecentLogs((prev) => {
          const nextEntry: GateActivityEntry = {
            id: `live-${Date.now()}-${santri.id}`,
            santriName: `${santri.nama} (${santri.nis})`,
            methodLabel:
              confidence !== undefined ? `${methodLabel} · ${confidence}%` : methodLabel,
            outcomeLabel: phaseLabel,
            timeLabel,
          };
          return [nextEntry, ...prev].slice(0, 5);
        });

        // Segarkan data portal di latar belakang tanpa menutup terminal
        void onReload().catch(() => undefined);
      } catch (err) {
        playGateTone('error');
        setScanBanner({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Gagal memproses verifikasi gerbang.',
        });
      } finally {
        processingRef.current = false;
        setProcessing(false);
      }
    },
    [onReload, user.kodeIdentitas, user.nama]
  );

  // Hybrid simultaneous scanning loop (Wajah + QR Code bersamaan)
  useEffect(() => {
    if (!open || !cameraActive) return;

    const intervalId = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return;
      }

      const tab = activeTabRef.current;

      if (tab === 'verifikasi') {
        if (processingRef.current || Date.now() < cooldownUntilRef.current) {
          return;
        }

        // 1. Cek QR Code terlebih dahulu pada frame yang sama
        const decodedQr = decodeQrFromVideo(video, qrCanvasRef.current);
        if (decodedQr) {
          const qrMatchedSantri = matchQrToSantri(decodedQr, santriListRef.current);
          if (qrMatchedSantri) {
            faceStreakRef.current = null;
            void processGateVerification(qrMatchedSantri, 'Verifikasi QR');
            return;
          }
          const now = Date.now();
          if (
            !lastQrNoticeRef.current ||
            lastQrNoticeRef.current.raw !== decodedQr ||
            now - lastQrNoticeRef.current.at > 2500
          ) {
            lastQrNoticeRef.current = { raw: decodedQr, at: now };
            cooldownUntilRef.current = now + 2000;
            playGateTone('error');
            setScanBanner({
              tone: 'error',
              text: 'QR Code terbaca, tetapi tidak cocok dengan data santri terdaftar.',
            });
          }
          return;
        }

        // 2. Cek Pengenalan Wajah secara simultan pada frame yang sama
        try {
          const capture = extractFaceCaptureFromVideo(video);
          if (capture.averageLuminance < 24 || capture.contrastSpread < 20) {
            faceStreakRef.current = null;
            return;
          }
          const match = findBestFaceMatch(capture.descriptor, santriListRef.current);
          if (!match) {
            faceStreakRef.current = null;
            return;
          }

          if (
            match.score >= 83 ||
            (faceStreakRef.current?.santriId === match.santri.id &&
              faceStreakRef.current.count >= 1)
          ) {
            faceStreakRef.current = null;
            void processGateVerification(match.santri, 'Verifikasi Wajah', match.score);
          } else {
            faceStreakRef.current = { santriId: match.santri.id, count: 1 };
          }
        } catch {
          // Abaikan frame yang belum siap
        }
      } else if (tab === 'daftar') {
        // Tab Daftar Wajah: pindai QR Code untuk mengunci data santri secara otomatis
        const decodedQr = decodeQrFromVideo(video, qrCanvasRef.current);
        if (!decodedQr) return;

        const qrMatchedSantri = matchQrToSantri(decodedQr, santriListRef.current);
        const now = Date.now();
        if (qrMatchedSantri) {
          const recentlyLockedSame =
            lastEnrollLockQrRef.current?.santriId === qrMatchedSantri.id &&
            now - lastEnrollLockQrRef.current.at < 2500;
          if (!recentlyLockedSame) {
            lastEnrollLockQrRef.current = { santriId: qrMatchedSantri.id, at: now };
            setLockedEnrollSantriId(qrMatchedSantri.id);
            setManualSearch('');
            playGateTone('lock');
            setEnrollBanner({
              tone: 'info',
              text: `QR terbaca! Data ${qrMatchedSantri.nama} dikunci. Arahkan wajah lalu tekan REKAM & SIMPAN WAJAH.`,
            });
          }
        } else if (
          !lastQrNoticeRef.current ||
          lastQrNoticeRef.current.raw !== decodedQr ||
          now - lastQrNoticeRef.current.at > 2500
        ) {
          lastQrNoticeRef.current = { raw: decodedQr, at: now };
          playGateTone('error');
          setEnrollBanner({
            tone: 'error',
            text: 'QR Code tidak dikenali. Gunakan kartu QR santri resmi atau cari manual.',
          });
        }
      }
    }, 320);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [cameraActive, open, processGateVerification]);

  const handleEnrollLockedSantri = async () => {
    if (!lockedEnrollSantri) {
      setEnrollBanner({
        tone: 'error',
        text: 'Pindai QR santri atau pilih santri secara manual terlebih dahulu.',
      });
      return;
    }
    if (!cameraActive || !videoRef.current) {
      await startCamera();
      return;
    }

    setEnrolling(true);
    setEnrollBanner(null);
    try {
      const capture = extractFaceCaptureFromVideo(videoRef.current);
      if (capture.averageLuminance < 22 || capture.contrastSpread < 16) {
        playGateTone('error');
        setEnrollBanner({
          tone: 'error',
          text: 'Gambar terlalu gelap atau datar. Pastikan wajah terlihat jelas di tengah bingkai.',
        });
        return;
      }

      const res = await enrollSantriFaceByStaff(lockedEnrollSantri.id, {
        faceDescriptor: capture.descriptor,
        faceThumbnail: capture.thumbnail,
      });

      playGateTone('success');
      setEnrollBanner({
        tone: 'success',
        text: `Wajah ${res.data.nama} berhasil direkam & disimpan ke sistem Pos Gerbang.`,
      });
      void onReload().catch(() => undefined);
    } catch (err) {
      playGateTone('error');
      setEnrollBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan profil wajah santri.',
      });
    } finally {
      setEnrolling(false);
    }
  };

  useBackLayer(
    open,
    () => {
      stopCamera();
      onClose();
    },
    'pos-gerbang'
  );

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-[#071F18] text-white flex flex-col overflow-hidden animate-modal-responsive"
      role="dialog"
      aria-modal="true"
      aria-label="Pos Gerbang Gateway Terpadu"
    >
      {/* Hidden scratch canvas for fast jsQR frame decoding */}
      <canvas ref={qrCanvasRef} className="hidden" aria-hidden="true" />

      {/* Header Ringkas Smart GTW */}
      <header className="shrink-0 bg-[#0B3D2E] border-b border-[#1E5643] px-3 sm:px-5 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          {!logoFailed ? (
            <img
              src="/logo-alhikam.png"
              alt="Logo Pondok Pesantren Al-Hikam"
              onError={() => setLogoFailed(true)}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg object-contain bg-white/95 p-0.5 border border-[#D4AF37]/60 shrink-0"
            />
          ) : (
            <AlHikamEmblem size={34} variant="gold-on-dark" />
          )}
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold tracking-tight text-white truncate">
              POS GERBANG · GATEWAY TERPADU
            </h1>
            <p className="text-[11px] text-emerald-100/85 truncate">
              Petugas Piket: <span className="font-semibold text-[#F4D87A]">{user.nama}</span>
              <span className="hidden sm:inline"> · {enrolledCount} wajah terdaftar</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            stopCamera();
            onClose();
          }}
          className="min-h-[40px] px-3 sm:px-4 py-2 rounded-lg border border-[#D4AF37]/70 bg-[#071F18]/80 hover:bg-[#114232] text-[#F4D87A] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <X className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Tutup / Kembali ke Portal</span>
          <span className="sm:hidden">Tutup</span>
        </button>
      </header>

      {/* Body Terminal Adaptif: HP flex-col | Tablet & Laptop 2-kolom */}
      <main className="flex-1 min-h-0 flex flex-col md:grid md:grid-cols-12 overflow-hidden">
        {/* KOLOM KIRI: AREA KAMERA PEMINDAI BESAR (HP h-[44vh], Tablet/Laptop 7/12 full height) */}
        <section
          aria-label="Kamera Pemindai Pos Gerbang"
          className="h-[44vh] md:h-full md:col-span-7 shrink-0 min-h-0 relative bg-[#03100C] border-b md:border-b-0 md:border-r border-[#184838] flex items-center justify-center overflow-hidden"
        >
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

              {/* Scrim halus agar overlay tetap terbaca */}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/55" />

              {/* Bingkai Pemindai Simetris Di Tengah Layar */}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-4">
                <div className="relative w-44 h-44 sm:w-60 sm:h-60 lg:w-72 lg:h-72 rounded-3xl border border-[#D4AF37]/30">
                  {/* Sudut Emas */}
                  <span className="absolute -top-0.5 -left-0.5 w-7 h-7 border-t-[3px] border-l-[3px] border-[#D4AF37] rounded-tl-2xl" />
                  <span className="absolute -top-0.5 -right-0.5 w-7 h-7 border-t-[3px] border-r-[3px] border-[#D4AF37] rounded-tr-2xl" />
                  <span className="absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-[3px] border-l-[3px] border-[#D4AF37] rounded-bl-2xl" />
                  <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-[3px] border-r-[3px] border-[#D4AF37] rounded-br-2xl" />
                </div>
                <p className="mt-3 px-3 py-1 rounded-md bg-black/65 text-[11px] sm:text-xs font-medium text-emerald-50 text-center max-w-xs">
                  {activeTab === 'verifikasi'
                    ? 'Arahkan Wajah atau Kartu QR ke dalam bingkai'
                    : 'Arahkan Kartu QR Santri untuk mengunci profil'}
                </p>
              </div>
            </>
          ) : (
            <div className="p-5 text-center space-y-3 max-w-sm">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0B3D2E] border border-[#D4AF37]/50 flex items-center justify-center text-[#D4AF37]">
                <Camera className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-bold text-white">
                  {cameraLoading ? 'Mengaktifkan Kamera Pos Gerbang...' : 'Kamera Pos Gerbang Siap'}
                </div>
                <p className="text-xs text-emerald-100/80 leading-relaxed">
                  {cameraError ||
                    'Nyalakan kamera untuk memindai wajah dan kartu QR santri secara bersamaan.'}
                </p>
              </div>
              <button
                type="button"
                disabled={cameraLoading}
                onClick={() => void startCamera()}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0B3D2E] hover:bg-[#12523E] border border-[#D4AF37]/80 text-[#F4D87A] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <Camera className="w-4 h-4" />
                <span>{cameraLoading ? 'MEMBUKA KAMERA...' : 'NYALAKAN KAMERA'}</span>
              </button>
            </div>
          )}

          {/* Kontrol Atas Kamera (Status + Sakelar Kamera Depan/Belakang) */}
          <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10">
            <div className="px-2.5 py-1.5 rounded-lg bg-black/65 border border-white/10 text-[11px] font-medium text-emerald-100 flex items-center gap-2 tabular-nums">
              <span>
                {cameraActive
                  ? activeTab === 'verifikasi'
                    ? 'Pindai Hybrid: Wajah + QR'
                    : 'Pindai QR + Rekam Wajah'
                  : 'Kamera Nonaktif'}
              </span>
              {cooldownSeconds > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#F4D87A] font-mono font-semibold">
                    Jeda {cooldownSeconds}d
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleToggleFacing()}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/70 hover:bg-black/85 border border-[#D4AF37]/50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <SwitchCamera className="w-4 h-4 text-[#D4AF37]" />
                <span>{facingMode === 'user' ? 'Depan' : 'Belakang'}</span>
              </button>
              {cameraActive && (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/70 hover:bg-black/85 border border-white/15 text-emerald-100 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  aria-label="Matikan kamera"
                >
                  <VideoOff className="w-4 h-4" />
                  <span className="hidden sm:inline">Matikan</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* KOLOM KANAN: PANEL TAB, DETAIL SANTRI & RIWAYAT (HP flex-1, Tablet/Laptop 5/12) */}
        <section
          aria-label="Panel Kontrol dan Hasil Pemindaian"
          className="flex-1 min-h-0 md:col-span-5 md:h-full bg-[#09281F] overflow-y-auto overscroll-contain p-3.5 sm:p-5 flex flex-col gap-4"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {/* Tab Mode Terminal */}
          <div
            role="tablist"
            aria-label="Mode Pos Gerbang"
            className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#051812] border border-[#1B4A3B] shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'verifikasi'}
              onClick={() => {
                setActiveTab('verifikasi');
                setEnrollBanner(null);
              }}
              className={`min-h-[42px] px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'verifikasi'
                  ? 'bg-[#0B3D2E] text-[#F4D87A] border border-[#D4AF37]/70'
                  : 'text-emerald-100/75 hover:text-white border border-transparent'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Verifikasi Gerbang</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'daftar'}
              onClick={() => {
                setActiveTab('daftar');
                setScanBanner(null);
              }}
              className={`min-h-[42px] px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'daftar'
                  ? 'bg-[#0B3D2E] text-[#F4D87A] border border-[#D4AF37]/70'
                  : 'text-emerald-100/75 hover:text-white border border-transparent'
              }`}
            >
              <ScanFace className="w-4 h-4 shrink-0" />
              <span>Daftar Wajah</span>
            </button>
          </div>

          {/* MODE 1: VERIFIKASI GERBANG HYBRID (WAJAH + QR SIMULTAN) */}
          {activeTab === 'verifikasi' && (
            <div className="flex flex-col gap-4">
              {scanBanner && (
                <div
                  role="alert"
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                    scanBanner.tone === 'error'
                      ? 'bg-rose-950/70 border-rose-700/70 text-rose-200'
                      : scanBanner.tone === 'success'
                      ? 'bg-[#0E4A36] border-emerald-600/60 text-emerald-100'
                      : 'bg-[#0B3D2E] border-[#1E5643] text-emerald-100'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{scanBanner.text}</span>
                </div>
              )}

              {/* Kartu Hasil Pindai Santri */}
              {lastResult ? (
                <div
                  className={`p-4 rounded-xl border space-y-3 ${
                    lastResult.tone === 'success'
                      ? 'bg-[#0B3D2E] border-[#D4AF37]/80'
                      : lastResult.tone === 'warning'
                      ? 'bg-[#2C240E] border-[#D4AF37]/80'
                      : 'bg-[#0B3D2E] border-[#2C6B54]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/10">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#F4D87A]">
                      {lastResult.methodLabel === 'Verifikasi Wajah' ? (
                        <ScanFace className="w-4 h-4 shrink-0" />
                      ) : (
                        <QrCode className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        {lastResult.methodLabel}
                        {lastResult.confidence !== undefined
                          ? ` (${lastResult.confidence}%)`
                          : ''}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-emerald-100/80">
                      {lastResult.scannedAt}
                    </span>
                  </div>

                  <div className="flex items-center gap-3.5">
                    {lastResult.santri.faceThumbnail || lastResult.santri.fotoUrl ? (
                      <img
                        src={lastResult.santri.faceThumbnail || lastResult.santri.fotoUrl}
                        alt={lastResult.santri.nama}
                        referrerPolicy="no-referrer"
                        className="w-16 h-16 rounded-xl object-cover border-2 border-[#D4AF37] shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-[#071F18] border border-[#D4AF37]/60 flex items-center justify-center text-lg font-bold text-[#F4D87A] shrink-0">
                        {getInitials(lastResult.santri.nama)}
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-base font-bold text-white leading-snug">
                        {lastResult.santri.nama}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-emerald-100/85">
                        NIS {lastResult.santri.nis} · {lastResult.santri.asrama} (Kamar{' '}
                        {lastResult.santri.kamar})
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#061A14] border border-[#1E5643] flex items-start gap-2.5">
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        lastResult.tone === 'warning' ? 'text-[#F4D87A]' : 'text-emerald-400'
                      }`}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-bold text-white">{lastResult.phaseLabel}</div>
                      <div className="text-xs text-emerald-100/85 leading-relaxed">
                        Status Izin: {lastResult.statusIzin}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#0B3D2E]/80 border border-[#1E5643] space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#F4D87A]">
                    <ScanFace className="w-4 h-4 shrink-0" />
                    <span>Siap Memindai Wajah &amp; QR Bersamaan</span>
                  </div>
                  <p className="text-xs text-emerald-100/80 leading-relaxed">
                    Kamera aktif memindai pengenalan wajah santri terdaftar dan kartu QR secara
                    simultan. Arahkan wajah atau QR Code ke kamera untuk verifikasi otomatis.
                  </p>
                  <div className="pt-1 flex items-center gap-3 text-[11px] text-emerald-100/70 tabular-nums">
                    <span>{enrolledCount} profil wajah siap</span>
                    <span aria-hidden="true">·</span>
                    <span>Cooldown anti-ganda 3 detik</span>
                  </div>
                </div>
              )}

              {/* Daftar Riwayat 5 Aktivitas Gerbang Terakhir */}
              <div className="rounded-xl bg-[#061A14] border border-[#1B4A3B] overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-[#184436] flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>5 Aktivitas Gerbang Terakhir</span>
                  </h2>
                  <span className="text-[11px] text-emerald-100/70 tabular-nums">
                    {recentLogs.length} catatan
                  </span>
                </div>

                {recentLogs.length === 0 ? (
                  <div className="px-3.5 py-4 text-xs text-emerald-100/70">
                    Belum ada riwayat verifikasi gerbang tercatat.
                  </div>
                ) : (
                  <ul className="divide-y divide-[#13382C]">
                    {recentLogs.slice(0, 5).map((item) => (
                      <li
                        key={item.id}
                        className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-semibold text-white truncate">
                            {item.santriName}
                          </div>
                          <div className="text-[11px] text-emerald-100/75 truncate">
                            {item.outcomeLabel} · {item.methodLabel}
                          </div>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-[#F4D87A] shrink-0">
                          {item.timeLabel}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* MODE 2: DAFTAR WAJAH INSTAN VIA SCAN QR SANTRI (+ CADANGAN CARI MANUAL) */}
          {activeTab === 'daftar' && (
            <div className="flex flex-col gap-3.5">
              {/* Pencarian Manual Ringkas sebagai Cadangan */}
              <div className="space-y-2">
                <label
                  htmlFor="pos-gerbang-cari-santri"
                  className="block text-xs font-semibold text-emerald-100"
                >
                  Scan QR Santri di Kamera atau Cari Manual (Cadangan)
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-emerald-200/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="pos-gerbang-cari-santri"
                    type="search"
                    value={manualSearch}
                    onChange={(e) => setManualSearch(e.target.value)}
                    placeholder="Ketik Nama atau NIS santri jika tidak bawa kartu QR..."
                    className="w-full min-h-[42px] pl-9 pr-3 py-2 text-xs rounded-xl border border-[#245C4A] bg-[#061A14] text-white placeholder:text-emerald-100/50 focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                {manualSearchResults.length > 0 && (
                  <div className="rounded-xl border border-[#245C4A] bg-[#061A14] divide-y divide-[#143B2E] max-h-44 overflow-y-auto">
                    {manualSearchResults.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setLockedEnrollSantriId(s.id);
                          setManualSearch('');
                          playGateTone('lock');
                          setEnrollBanner({
                            tone: 'info',
                            text: `Data ${s.nama} dipilih. Posisikan wajah lalu tekan REKAM & SIMPAN WAJAH.`,
                          });
                        }}
                        className="w-full px-3 py-2.5 text-left hover:bg-[#0B3D2E] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">{s.nama}</div>
                          <div className="text-[11px] font-mono tabular-nums text-emerald-100/75">
                            NIS {s.nis} • {s.asrama}
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-semibold shrink-0 whitespace-nowrap ${
                            s.faceEnrolled ? 'text-emerald-300' : 'text-[#F4D87A]'
                          }`}
                        >
                          {s.faceEnrolled ? 'Terdaftar' : 'Belum Daftar'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Kartu Horizontal Data Santri Terkunci */}
              {lockedEnrollSantri ? (
                <div className="p-3.5 rounded-xl bg-[#0B3D2E] border border-[#D4AF37]/60 flex items-center gap-3.5">
                  {lockedEnrollSantri.faceEnrolled && lockedEnrollSantri.faceThumbnail ? (
                    <img
                      src={lockedEnrollSantri.faceThumbnail}
                      alt={`Wajah ${lockedEnrollSantri.nama}`}
                      referrerPolicy="no-referrer"
                      className="w-14 h-14 rounded-xl object-cover border-2 border-[#D4AF37] shrink-0"
                    />
                  ) : lockedEnrollSantri.fotoUrl ? (
                    <img
                      src={lockedEnrollSantri.fotoUrl}
                      alt={lockedEnrollSantri.nama}
                      referrerPolicy="no-referrer"
                      className="w-14 h-14 rounded-xl object-cover border border-[#2C6B54] shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-[#071F18] border border-[#2C6B54] flex items-center justify-center text-base font-bold text-[#F4D87A] shrink-0">
                      {getInitials(lockedEnrollSantri.nama)}
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-sm sm:text-base font-bold text-white leading-snug">
                      {lockedEnrollSantri.nama}
                    </div>
                    <div className="text-xs font-mono tabular-nums text-emerald-100/85">
                      NIS {lockedEnrollSantri.nis} • {lockedEnrollSantri.asrama}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      {lockedEnrollSantri.faceEnrolled ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Wajah Terdaftar</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F4D87A] whitespace-nowrap">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Belum Daftar Wajah</span>
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setLockedEnrollSantriId('');
                          setEnrollBanner(null);
                        }}
                        className="text-[11px] font-semibold text-emerald-200 hover:text-[#F4D87A] underline cursor-pointer whitespace-nowrap"
                      >
                        Ganti Santri
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#061A14] border border-dashed border-[#245C4A] flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-[#0B3D2E] border border-[#1E5643] flex items-center justify-center text-[#D4AF37] shrink-0">
                    <QrCode className="w-6 h-6" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-bold text-white">
                      Menunggu Scan QR Kartu Santri
                    </div>
                    <p className="text-[11px] text-emerald-100/75 leading-relaxed">
                      Arahkan kartu QR santri ke kamera untuk mengunci data otomatis, atau gunakan
                      kotak pencarian manual di atas.
                    </p>
                  </div>
                </div>
              )}

              {enrollBanner && (
                <div
                  role={enrollBanner.tone === 'error' ? 'alert' : 'status'}
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                    enrollBanner.tone === 'success'
                      ? 'bg-[#0E4A36] border-emerald-500/60 text-emerald-100'
                      : enrollBanner.tone === 'error'
                      ? 'bg-rose-950/70 border-rose-700/70 text-rose-200'
                      : 'bg-[#0B3D2E] border-[#D4AF37]/50 text-emerald-50'
                  }`}
                >
                  {enrollBanner.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F4D87A]" />
                  )}
                  <span className="leading-relaxed">{enrollBanner.text}</span>
                </div>
              )}

              {/* Tombol Rekam & Simpan Wajah */}
              <button
                type="button"
                disabled={!lockedEnrollSantri || enrolling}
                onClick={() => void handleEnrollLockedSantri()}
                className="min-h-[48px] w-full px-4 py-3 rounded-xl bg-[#D4AF37] hover:bg-[#E3BA54] disabled:bg-[#194235] disabled:text-emerald-100/40 text-[#071F18] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>
                  {enrolling ? 'MEREKAM & MENYIMPAN...' : 'REKAM & SIMPAN WAJAH'}
                </span>
              </button>

              {enrollBanner?.tone === 'success' && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('verifikasi');
                    setEnrollBanner(null);
                  }}
                  className="min-h-[40px] w-full px-3 py-2 rounded-xl border border-[#2C6B54] bg-[#0B3D2E] hover:bg-[#114D3A] text-emerald-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>Kembali ke Verifikasi Gerbang</span>
                </button>
              )}

              <p className="text-[11px] text-emerald-100/70 leading-relaxed">
                Tip: Pastikan pencahayaan cukup dan wajah santri menghadap lurus ke tengah bingkai
                kamera sebelum menekan tombol Rekam &amp; Simpan Wajah.
              </p>
            </div>
          )}

          {/* Ringkasan Cepat Terbawah di HP/Desktop (tanpa metadata telemetry palsu) */}
          <div className="mt-auto pt-3 border-t border-[#164234] flex items-center justify-between gap-2 text-[11px] text-emerald-100/65 tabular-nums">
            <span>
              Izin siap gerbang:{' '}
              {
                perizinanList.filter(
                  (p) => p.status === 'disetujui' || p.status === 'sedang_keluar'
                ).length
              }
            </span>
            <span>Total santri: {santriList.length}</span>
          </div>
        </section>
      </main>
    </div>,
    document.body
  );
}
