import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  CalendarCheck,
  Camera,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FilePenLine,
  ImagePlus,
  KeyRound,
  Lock,
  LogOut,
  QrCode,
  Shield,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  PENGURUS_TASK_DESCRIPTIONS,
  PENGURUS_TASK_LABELS,
  extractValidPengurusTasks,
  formatCapaianHafalanShort,
  getUserRoles,
  resolveSantriTargetJuz,
  type AbsensiRecord,
  type HafalanRecord,
  type MataPelajaranRecord,
  type NilaiRecord,
  type SantriRecord,
  type TagihanRecord,
  type UserAccount,
} from '../../shared/types';
import {
  changeOwnPassword,
  updateMyAccountPhoto,
  updateMyKitabDiampu,
} from '../../lib/api';
import { formatRupiah, getRoleDisplayLabel } from '../../lib/format';
import { uploadCroppedProfileAvatar } from '../../lib/storage';
import { InteractivePhotoCropperModal } from './InteractivePhotoCropperModal';
import {
  DataPanel,
  DeterministicQR,
  Modal,
  PageHeader,
  StatusIndicator,
} from '../ui/Primitives';

export interface StaffActivityStat {
  label: string;
  value: string | number;
  detail: string;
}

interface AkunModuleProps {
  user: UserAccount;
  onUserUpdated?: (updatedUser: UserAccount) => void;
  // Props khusus Santri / Wali Santri
  santriProfile?: SantriRecord | null;
  nilaiList?: NilaiRecord[];
  absensiList?: AbsensiRecord[];
  hafalanList?: HafalanRecord[];
  tagihanList?: TagihanRecord[];
  onSantriPhotoSynced?: (fotoUrl: string) => void;
  onOpenEditBiodata?: () => void;
  biodataSavedNotice?: string | null;
  // Props khusus Asatidz / Pengurus / Dewan Pengasuh
  mataPelajaranList?: MataPelajaranRecord[];
  staffActivityStats?: StaffActivityStat[];
  onLogout?: () => Promise<void> | void;
}

function getSantriBiodataCompleteness(santri: SantriRecord): {
  isComplete: boolean;
  filledCount: number;
  totalCount: number;
} {
  const fields = [
    santri.tempatLahir,
    santri.tanggalLahir,
    santri.nik,
    santri.noKk,
    santri.provinsi,
    santri.kabupaten,
    santri.kecamatan,
    santri.desa,
    santri.jalan,
    santri.namaAyah,
    santri.namaIbu,
    santri.namaWali,
    santri.kontakWali && santri.kontakWali.trim() !== '-' ? santri.kontakWali : '',
  ];
  const filledCount = fields.filter((val) => typeof val === 'string' && val.trim().length > 0).length;
  const totalCount = fields.length;
  return {
    isComplete: filledCount === totalCount,
    filledCount,
    totalCount,
  };
}

function getJakartaCurrentMonthInfo(): { ym: string; monthLabel: string } {
  const now = new Date();
  const ym = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).format(now);
  const monthLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    month: 'long',
    year: 'numeric',
  }).format(now);
  return { ym, monthLabel };
}

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'AH'
  );
}

export function AkunModule({
  user,
  onUserUpdated,
  santriProfile,
  nilaiList = [],
  absensiList = [],
  hafalanList = [],
  tagihanList = [],
  onSantriPhotoSynced,
  onOpenEditBiodata,
  biodataSavedNotice,
  mataPelajaranList = [],
  staffActivityStats = [],
  onLogout,
}: AkunModuleProps) {
  const isSantriOrWali = user.role === 'santri' || user.role === 'wali_santri';
  const isStaff = !isSantriOrWali;

  const activePhotoUrl =
    user.role === 'santri'
      ? user.fotoUrl || santriProfile?.fotoUrl || ''
      : user.fotoUrl || '';

  const [photoImgFailed, setPhotoImgFailed] = useState(false);
  const [photoSheetOpen, setPhotoSheetOpen] = useState(false);
  const [cropPendingFile, setCropPendingFile] = useState<File | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoFeedback, setPhotoFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // QR Modal (Santri / Wali)
  const [qrModalOpen, setQrModalOpen] = useState(false);

  // Kitab diampu (Staf)
  const [selectedKitabIds, setSelectedKitabIds] = useState<string[]>(
    () => user.kitabDiampuIds ?? []
  );
  const [savingKitab, setSavingKitab] = useState(false);
  const [kitabFeedback, setKitabFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Ubah kata sandi (Staf)
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    setPhotoImgFailed(false);
  }, [activePhotoUrl]);

  useEffect(() => {
    setSelectedKitabIds(user.kitabDiampuIds ?? []);
  }, [user.kitabDiampuIds]);

  const { monthLabel } = useMemo(() => getJakartaCurrentMonthInfo(), []);
  const userRoles = useMemo(() => getUserRoles(user), [user]);
  const activePengurusTasks = useMemo(
    () => extractValidPengurusTasks(user.pengurusTasks),
    [user.pengurusTasks]
  );

  // Ringkasan Santri / Wali Santri
  const rataNilai = useMemo(() => {
    if (nilaiList.length === 0) return null;
    const sum = nilaiList.reduce((acc, n) => acc + n.nilaiAkhir, 0);
    return Math.round((sum / nilaiList.length) * 10) / 10;
  }, [nilaiList]);

  const kehadiranPersen = useMemo(() => {
    if (absensiList.length === 0) return null;
    const hadir = absensiList.filter((a) => a.status === 'hadir').length;
    return Math.round((hadir / absensiList.length) * 100);
  }, [absensiList]);

  const sppBulanBerjalan = useMemo(() => {
    if (tagihanList.length === 0) return null;
    const bulanToken = monthLabel.split(/\s+/)[0]?.toLowerCase() ?? '';
    const matchingMonth = tagihanList.find(
      (t) =>
        t.periode.toLowerCase().includes(bulanToken) ||
        t.jenisTagihan.toLowerCase().includes('spp') ||
        t.jenisTagihan.toLowerCase().includes('syahriah')
    );
    return matchingMonth ?? tagihanList[0];
  }, [tagihanList, monthLabel]);

  const activeMapelList = useMemo(
    () => mataPelajaranList.filter((m) => m.aktif !== false),
    [mataPelajaranList]
  );

  const handleFileChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setPhotoFeedback({
        type: 'err',
        text: 'File harus berupa gambar (JPG, PNG, atau WebP).',
      });
      setPhotoSheetOpen(false);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setPhotoFeedback({
        type: 'err',
        text: 'Ukuran file foto terlalu besar (maksimal 10 MB sebelum dikompresi).',
      });
      setPhotoSheetOpen(false);
      return;
    }

    setPhotoFeedback(null);
    setPhotoSheetOpen(false);
    setCropPendingFile(file);
  };

  const formatFriendlyPhotoError = (err: unknown, fallback: string): string => {
    const raw = err instanceof Error ? err.message : '';
    if (!raw || /abort|timeout|timed out|failed to fetch|network|load failed/i.test(raw)) {
      return 'Koneksi sedang lambat atau offline. Foto profil Anda belum sempat terkirim ke server — silakan coba lagi saat jaringan stabil.';
    }
    return raw || fallback;
  };

  const handleConfirmCroppedPhoto = async (cropped: { blob: Blob; dataUrl: string }) => {
    setPhotoBusy(true);
    setPhotoFeedback(null);
    try {
      const uploaded = await uploadCroppedProfileAvatar(
        cropped,
        user.kodeIdentitas || user.username
      );
      const res = await updateMyAccountPhoto(uploaded.url);
      setPhotoImgFailed(false);
      onUserUpdated?.(res.user);
      if (user.role === 'santri') {
        onSantriPhotoSynced?.(uploaded.url);
      }
      setCropPendingFile(null);
      setPhotoFeedback({
        type: 'ok',
        text: res.queued
          ? res.message ||
            `Foto profil (${uploaded.sizeKb} KB) tersimpan di perangkat dan menunggu koneksi untuk sinkronisasi ke Cloudflare D1.`
          : `Foto profil diperbarui (200×200 px · ${uploaded.sizeKb} KB).`,
      });
    } catch (err) {
      setPhotoFeedback({
        type: 'err',
        text: formatFriendlyPhotoError(err, 'Gagal memperbarui foto profil.'),
      });
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleRemovePhoto = async () => {
    setPhotoBusy(true);
    setPhotoFeedback(null);
    setPhotoSheetOpen(false);
    try {
      const res = await updateMyAccountPhoto('');
      setPhotoImgFailed(false);
      onUserUpdated?.(res.user);
      if (user.role === 'santri') {
        onSantriPhotoSynced?.('');
      }
      setPhotoFeedback({
        type: 'ok',
        text: res.queued
          ? res.message ||
            'Foto profil dihapus di perangkat dan menunggu koneksi untuk sinkronisasi ke Cloudflare D1.'
          : 'Foto profil dihapus. Avatar kembali menggunakan inisial nama.',
      });
    } catch (err) {
      setPhotoFeedback({
        type: 'err',
        text: formatFriendlyPhotoError(err, 'Gagal menghapus foto profil.'),
      });
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleToggleKitab = (kitabId: string) => {
    setKitabFeedback(null);
    setSelectedKitabIds((prev) =>
      prev.includes(kitabId) ? prev.filter((id) => id !== kitabId) : [...prev, kitabId]
    );
  };

  const handleSaveKitabDiampu = async () => {
    setSavingKitab(true);
    setKitabFeedback(null);
    try {
      const res = await updateMyKitabDiampu(selectedKitabIds);
      onUserUpdated?.(res.user);
      setKitabFeedback({
        type: 'ok',
        text: `${selectedKitabIds.length} kitab / mata pelajaran diampu berhasil disimpan.`,
      });
    } catch (err) {
      setKitabFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan daftar kitab diampu.',
      });
    } finally {
      setSavingKitab(false);
    }
  };

  const handleSubmitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);
    if (newPassword.length < 8) {
      setPasswordFeedback({
        type: 'err',
        text: 'Kata sandi baru minimal 8 karakter.',
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({
        type: 'err',
        text: 'Konfirmasi kata sandi baru tidak cocok.',
      });
      return;
    }
    setSavingPassword(true);
    try {
      await changeOwnPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordFeedback({
        type: 'ok',
        text: 'Kata sandi akun Anda berhasil diperbarui.',
      });
    } catch (err) {
      setPasswordFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memperbarui kata sandi.',
      });
    } finally {
      setSavingPassword(false);
    }
  };

  const displayIdLabel =
    user.role === 'santri'
      ? `NIS ${santriProfile?.nis || user.kodeIdentitas}`
      : `ID ${user.kodeIdentitas}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Akun Saya"
        subtitle="Kelola foto profil, ringkasan amanah atau kerajinan, serta pengaturan akun pribadi."
      />

      {/* Hidden inputs for Camera & Gallery */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="user"
        onChange={handleFileChosen}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChosen}
        className="hidden"
      />

      {/* KARTU PROFIL UTAMA */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0B3D2E] to-[#155742] text-white p-5 sm:p-6 shadow-md">
        <div className="islamic-geo-dark absolute inset-0 opacity-55" aria-hidden="true" />
        <div
          className="absolute inset-x-0 bottom-0 h-1.5 bg-gradient-to-r from-[#D4AF37]/40 via-[#D4AF37] to-[#D4AF37]/40"
          aria-hidden="true"
        />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center gap-5">
          {/* Foto Profil Bulat Besar + Tombol Kamera di Sudut */}
          <div className="relative self-start sm:self-center shrink-0">
            <div className="w-24 h-24 rounded-full bg-[#082C21] border-2 border-[#D4AF37] overflow-hidden flex items-center justify-center font-display text-2xl font-bold text-[#D4AF37] shadow-md">
              {activePhotoUrl && !photoImgFailed ? (
                <img
                  src={activePhotoUrl}
                  alt={`Foto profil ${user.nama}`}
                  referrerPolicy="no-referrer"
                  onError={() => setPhotoImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{getInitials(user.nama)}</span>
              )}
            </div>
            <button
              type="button"
              disabled={photoBusy}
              onClick={() => setPhotoSheetOpen(true)}
              aria-label="Ubah foto profil"
              title="Ubah atau hapus foto profil"
              className="absolute -bottom-0.5 -right-0.5 w-9 h-9 rounded-full bg-[#D4AF37] hover:bg-[#E5C150] text-[#06211A] border-2 border-[#0B3D2E] flex items-center justify-center shadow-md cursor-pointer transition-transform active:scale-95 disabled:opacity-60"
            >
              <Camera className="w-4 h-4" />
            </button>
          </div>

          {/* Identitas Read-Only */}
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {userRoles.map((r) => (
                <span
                  key={r}
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                    r === user.role
                      ? 'bg-[#D4AF37] text-[#06211A]'
                      : 'bg-white/15 text-[#FCEBA8] border border-white/20'
                  }`}
                >
                  {getRoleDisplayLabel(r)}
                </span>
              ))}
              {user.bidangPengurus && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-white/10 border border-white/15 text-[#E5F3EC] text-[11px] font-medium">
                  {user.bidangPengurus}
                </span>
              )}
            </div>

            <div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white leading-snug truncate">
                {user.nama}
              </h2>
              <p className="text-xs text-[#D6ECE2] mt-0.5">
                {user.jabatan} · {user.unit}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-[#F6DF8F]">
              <span>{displayIdLabel}</span>
              <span className="text-white/40" aria-hidden="true">
                ·
              </span>
              <span>@{user.username}</span>
              {user.role === 'wali_santri' && santriProfile && (
                <>
                  <span className="text-white/40" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-sans text-[#D6ECE2]">
                    Wali dari <strong className="text-white">{santriProfile.nama}</strong>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {photoFeedback && (
        <div
          role={photoFeedback.type === 'err' ? 'alert' : 'status'}
          className={`p-3.5 rounded-xl text-xs font-medium border ${
            photoFeedback.type === 'ok'
              ? 'bg-[#E5F3EC] dark:bg-[#132B23] border-[#BBDCC9] dark:border-emerald-800/70 text-[#0C3B2E] dark:text-emerald-200'
              : 'bg-[#FEF2F2] dark:bg-rose-950/50 border-[#FECACA] dark:border-rose-800/60 text-[#991B1B] dark:text-rose-200'
          }`}
        >
          {photoFeedback.text}
        </div>
      )}

      {/* KONTEN KHUSUS SANTRI / WALI SANTRI */}
      {isSantriOrWali && (
        <div className="space-y-5">
          {biodataSavedNotice && (
            <div
              role="status"
              className="p-3.5 rounded-xl text-xs font-medium border bg-[#E5F3EC] dark:bg-[#132B23] border-[#BBDCC9] dark:border-emerald-800/70 text-[#0C3B2E] dark:text-emerald-200"
            >
              {biodataSavedNotice}
            </div>
          )}

          {santriProfile ? (
            <>
              {/* KARTU DATA DIRI & KELENGKAPAN BIODATA (KHUSUS SANTRI) */}
              {user.role === 'santri' && onOpenEditBiodata && (() => {
                const completeness = getSantriBiodataCompleteness(santriProfile);
                const ttlDisplay =
                  santriProfile.tempatLahir || santriProfile.tanggalLahir
                    ? [santriProfile.tempatLahir, santriProfile.tanggalLahir].filter(Boolean).join(', ')
                    : '';
                const wilayahDisplay = [
                  santriProfile.jalan,
                  santriProfile.desa,
                  santriProfile.kecamatan,
                  santriProfile.kabupaten,
                  santriProfile.provinsi,
                ]
                  .filter(Boolean)
                  .join(', ');

                return (
                  <DataPanel
                    title="Biodata Diri & Keluarga"
                    subtitle="Lengkapi biodata kependudukan, alamat asal, dan data orang tua/wali Anda."
                    action={
                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                            completeness.isComplete
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {completeness.isComplete
                            ? 'Lengkap'
                            : `Belum Lengkap (${completeness.filledCount}/${completeness.totalCount})`}
                        </span>
                        <button
                          type="button"
                          onClick={onOpenEditBiodata}
                          className="w-full sm:w-auto min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer shadow-xs"
                        >
                          <FilePenLine className="w-3.5 h-3.5 text-[#D4AF37]" />
                          <span>Lengkapi / Edit Data Diri</span>
                        </button>
                      </div>
                    }
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                      <div className="p-3 rounded-xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31] min-w-0">
                        <div className="text-[11px] font-semibold text-[#597067] dark:text-slate-400">
                          Tempat &amp; Tanggal Lahir
                        </div>
                        <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200 mt-0.5 break-words">
                          {ttlDisplay || 'Belum diisi'}
                        </div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                          Jenis Kelamin: {santriProfile.jenisKelamin}
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31] min-w-0">
                        <div className="text-[11px] font-semibold text-[#597067] dark:text-slate-400">
                          NIK &amp; Nomor KK
                        </div>
                        <div className="font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200 mt-0.5 break-all">
                          {santriProfile.nik || 'NIK belum diisi'}
                        </div>
                        <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5 break-all">
                          KK: {santriProfile.noKk || 'Belum diisi'}
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31] min-w-0">
                        <div className="text-[11px] font-semibold text-[#597067] dark:text-slate-400">
                          Orang Tua &amp; Wali
                        </div>
                        <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200 mt-0.5 break-words">
                          Wali: {santriProfile.namaWali || 'Belum diisi'}
                        </div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5 break-words">
                          {santriProfile.namaAyah || santriProfile.namaIbu
                            ? `${santriProfile.namaAyah || '-'} / ${santriProfile.namaIbu || '-'}`
                            : 'Nama Ayah & Ibu belum diisi'}
                          {santriProfile.kontakWali && santriProfile.kontakWali !== '-'
                            ? ` · ${santriProfile.kontakWali}`
                            : ''}
                        </div>
                      </div>

                      <div className="sm:col-span-2 lg:col-span-3 p-3 rounded-xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31] min-w-0">
                        <div className="text-[11px] font-semibold text-[#597067] dark:text-slate-400">
                          Alamat Asal
                        </div>
                        <div className="font-medium text-[#0C3B2E] dark:text-emerald-200 mt-0.5 break-words">
                          {wilayahDisplay || santriProfile.kotaAsal || 'Belum diisi'}
                        </div>
                      </div>
                    </div>
                  </DataPanel>
                );
              })()}

              {/* KARTU QR IDENTITAS SANTRI */}
              <DataPanel
                title="QR Identitas Santri"
                subtitle={
                  user.role === 'wali_santri'
                    ? `Kartu pemindaian cepat gerbang untuk ananda ${santriProfile.nama}.`
                    : 'Tunjukkan kode QR ini kepada petugas keamanan saat keluar atau kembali ke pondok.'
                }
                action={
                  <button
                    type="button"
                    onClick={() => setQrModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer shadow-xs"
                  >
                    <QrCode className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>Tampilkan QR Gerbang</span>
                  </button>
                }
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1 text-xs text-[#4C635A] dark:text-slate-300">
                    <div className="font-semibold text-sm text-[#0C3B2E] dark:text-emerald-200">
                      {santriProfile.nama}
                    </div>
                    <div className="font-mono">
                      NIS {santriProfile.nis} · {santriProfile.asrama} Kamar {santriProfile.kamar}
                    </div>
                    <div className="font-mono text-[#9A721A] dark:text-[#E8C55A]">
                      Token Gerbang: {santriProfile.qrCodeToken}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setQrModalOpen(true)}
                    className="self-start sm:self-center p-2 rounded-2xl bg-white border border-slate-200 shadow-xs hover:border-[#D4AF37] transition-colors cursor-pointer"
                    aria-label="Perbesar QR Identitas Santri"
                  >
                    <DeterministicQR value={santriProfile.qrCodeToken} size={76} />
                  </button>
                </div>
              </DataPanel>

              {/* RINGKASAN AKADEMIK & KERAJINAN */}
              <DataPanel
                title="Ringkasan Akademik & Kerajinan"
                subtitle={`Evaluasi terkini ${santriProfile.nama} · ${santriProfile.namaKelas || santriProfile.jenjang}`}
              >
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="p-3.5 rounded-2xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31]">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#597067] dark:text-slate-300">
                      <BookOpen className="w-3.5 h-3.5 text-[#0B3D2E] dark:text-emerald-300" />
                      <span>Rata-Rata Nilai</span>
                    </div>
                    <div className="font-display text-xl font-bold text-[#0C3B2E] dark:text-emerald-200 mt-1.5 tabular-nums">
                      {rataNilai !== null ? rataNilai : '—'}
                    </div>
                    <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                      {nilaiList.length} mata pelajaran
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31]">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#597067] dark:text-slate-300">
                      <CalendarCheck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
                      <span>Kehadiran</span>
                    </div>
                    <div className="font-display text-xl font-bold text-[#0C3B2E] dark:text-emerald-200 mt-1.5 tabular-nums">
                      {kehadiranPersen !== null ? `${kehadiranPersen}%` : '—'}
                    </div>
                    <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                      {absensiList.filter((a) => a.status === 'hadir').length}/{absensiList.length}{' '}
                      sesi hadir
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31]">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#597067] dark:text-slate-300">
                      <Award className="w-3.5 h-3.5 text-[#9A721A] dark:text-[#E8C55A]" />
                      <span>Capaian Hafalan</span>
                    </div>
                    <div className="font-display text-xl font-bold text-[#9A721A] dark:text-[#E8C55A] mt-1.5 tabular-nums">
                      {(() => {
                        const targetInfo = resolveSantriTargetJuz(santriProfile);
                        return formatCapaianHafalanShort(
                          santriProfile.capaianJuz,
                          targetInfo.targetJuz,
                          targetInfo.status
                        );
                      })()}
                    </div>
                    <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                      {hafalanList.filter((h) => h.statusVerifikasi === 'terverifikasi').length}{' '}
                      setoran disahkan
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31]">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#597067] dark:text-slate-300">
                      <Shield className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                      <span>Poin Disiplin</span>
                    </div>
                    <div className="font-display text-xl font-bold text-[#0C3B2E] dark:text-emerald-200 mt-1.5 tabular-nums">
                      {santriProfile.poinKedisiplinan}/100
                    </div>
                    <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                      {santriProfile.poinKedisiplinan >= 90 ? 'Ketertiban sangat baik' : 'Perlu pembinaan'}
                    </div>
                  </div>

                  <div className="col-span-2 lg:col-span-1 p-3.5 rounded-2xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31]">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#597067] dark:text-slate-300">
                      <Wallet className="w-3.5 h-3.5 text-[#9A721A] dark:text-[#E8C55A]" />
                      <span>SPP Bulan Berjalan</span>
                    </div>
                    {sppBulanBerjalan ? (
                      <>
                        <div className="mt-1.5">
                          <StatusIndicator
                            label={
                              sppBulanBerjalan.status === 'lunas'
                                ? 'Lunas'
                                : sppBulanBerjalan.status === 'menunggu_verifikasi'
                                ? 'Menunggu Verifikasi'
                                : 'Belum Bayar'
                            }
                            tone={
                              sppBulanBerjalan.status === 'lunas'
                                ? 'success'
                                : sppBulanBerjalan.status === 'menunggu_verifikasi'
                                ? 'info'
                                : 'warning'
                            }
                          />
                        </div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-1 truncate">
                          {sppBulanBerjalan.periode} · {formatRupiah(sppBulanBerjalan.nominal)}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="mt-1.5">
                          <StatusIndicator label="Belum Ada Tagihan" tone="neutral" />
                        </div>
                        <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-1">
                          Periode {monthLabel}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </DataPanel>
            </>
          ) : (
            <DataPanel title="Informasi Santri">
              <p className="text-xs text-[#597067] dark:text-slate-300">
                Data profil santri belum tertaut pada akun ini.
              </p>
            </DataPanel>
          )}
        </div>
      )}

      {/* KONTEN KHUSUS ASATIDZ / PENGURUS / DEWAN PENGASUH */}
      {isStaff && (
        <div className="space-y-5">
          {/* AMANAH & TUGAS AKTIF */}
          <DataPanel
            title="Amanah & Tugas Aktif"
            subtitle="Divisi wewenang portal serta daftar kitab / mata pelajaran yang Anda ampu."
          >
            <div className="space-y-5">
              {/* Divisi Wewenang Pengurus / Jabatan */}
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200">
                  Ranah Portal &amp; Wewenang Tugas
                </div>
                <div className="flex flex-wrap gap-2">
                  {userRoles.map((r) => (
                    <span
                      key={r}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#EDF5F0] dark:bg-[#132B23] border border-[#CBE0D5] dark:border-[#214237] text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0B3D2E] dark:text-emerald-300" />
                      <span>{getRoleDisplayLabel(r)}</span>
                    </span>
                  ))}
                  {user.bidangPengurus && (
                    <span className="inline-flex items-center px-3 py-1 rounded-xl bg-[#FDF8EA] dark:bg-amber-950/40 border border-[#D4AF37]/50 text-xs font-semibold text-[#8B6514] dark:text-[#E8C55A]">
                      {user.bidangPengurus}
                    </span>
                  )}
                </div>

                {activePengurusTasks.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    {activePengurusTasks.map((task) => (
                      <div
                        key={task}
                        className="p-3 rounded-xl bg-[#F8FBF9] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31]"
                      >
                        <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200">
                          {PENGURUS_TASK_LABELS[task]}
                        </div>
                        <div className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5">
                          {PENGURUS_TASK_DESCRIPTIONS[task]}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Pilihan Kitab / Mata Pelajaran Diampu */}
              <div className="pt-4 border-t border-[#E6EEEA] dark:border-[#1E3B31] space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200">
                      Kitab / Mata Pelajaran yang Diampu
                    </div>
                    <p className="text-[11px] text-[#597067] dark:text-slate-300 mt-0.5">
                      Tandai kitab yang Anda ajar agar otomatis muncul di urutan paling atas saat
                      mengisi Absensi Kelas.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingKitab || activeMapelList.length === 0}
                    onClick={() => void handleSaveKitabDiampu()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60 self-start sm:self-auto"
                  >
                    <Check className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>{savingKitab ? 'Menyimpan...' : 'Simpan Kitab Diampu'}</span>
                  </button>
                </div>

                {kitabFeedback && (
                  <div
                    role={kitabFeedback.type === 'err' ? 'alert' : 'status'}
                    className={`p-3 rounded-xl text-xs font-medium border ${
                      kitabFeedback.type === 'ok'
                        ? 'bg-[#E5F3EC] dark:bg-[#132B23] border-[#BBDCC9] dark:border-emerald-800/70 text-[#0C3B2E] dark:text-emerald-200'
                        : 'bg-[#FEF2F2] dark:bg-rose-950/50 border-[#FECACA] dark:border-rose-800/60 text-[#991B1B] dark:text-rose-200'
                    }`}
                  >
                    {kitabFeedback.text}
                  </div>
                )}

                {activeMapelList.length === 0 ? (
                  <p className="text-xs text-[#647D73] dark:text-slate-400">
                    Belum ada data Kitab / Mata Pelajaran tersedia.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {activeMapelList.map((mp) => {
                      const checked = selectedKitabIds.includes(mp.id);
                      return (
                        <button
                          key={mp.id}
                          type="button"
                          onClick={() => handleToggleKitab(mp.id)}
                          aria-pressed={checked}
                          className={`flex items-center justify-between gap-2.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                            checked
                              ? 'bg-[#EAF5EF] dark:bg-[#132B23] border-[#0B3D2E] dark:border-[#D4AF37]/80 text-[#0B3D2E] dark:text-emerald-100 shadow-xs'
                              : 'bg-white dark:bg-[#0A1914] border-[#DCE5E0] dark:border-[#1E3B31] text-[#3B5249] dark:text-slate-300 hover:bg-[#F7FAF8] dark:hover:bg-[#11241D]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">{mp.namaPelajaran}</div>
                            <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400 mt-0.5">
                              {mp.kode ? `${mp.kode} · ` : ''}KKM {mp.kkm ?? 75}
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'bg-[#0B3D2E] dark:bg-[#D4AF37] border-[#0B3D2E] dark:border-[#D4AF37] text-white dark:text-[#06211A]'
                                : 'border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]'
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </DataPanel>

          {/* RINGKASAN AKTIVITAS MENGAJAR / LAYANAN BULAN BERJALAN */}
          {staffActivityStats.length > 0 && (
            <DataPanel
              title="Aktivitas Mengajar & Layanan Bulan Berjalan"
              subtitle={`Ringkasan kinerja periode ${monthLabel}`}
            >
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {staffActivityStats.map((stat) => (
                  <div
                    key={stat.label}
                    className="p-3.5 rounded-2xl bg-[#F7FAF8] dark:bg-[#0A1914] border border-[#E2ECE7] dark:border-[#1E3B31]"
                  >
                    <div className="text-[11px] font-semibold text-[#597067] dark:text-slate-300">
                      {stat.label}
                    </div>
                    <div className="font-display text-xl font-bold text-[#0C3B2E] dark:text-emerald-200 mt-1 tabular-nums">
                      {stat.value}
                    </div>
                    <div className="text-[11px] text-[#647D73] dark:text-slate-400 mt-0.5">
                      {stat.detail}
                    </div>
                  </div>
                ))}
              </div>
            </DataPanel>
          )}

          {/* PENGATURAN UBAH KATA SANDI */}
          <DataPanel
            title="Keamanan & Ubah Kata Sandi"
            subtitle="Perbarui kata sandi pribadi akun Anda secara berkala (minimal 8 karakter)."
          >
            <form onSubmit={(e) => void handleSubmitPassword(e)} className="space-y-3.5 max-w-xl">
              {passwordFeedback && (
                <div
                  role={passwordFeedback.type === 'err' ? 'alert' : 'status'}
                  className={`p-3 rounded-xl text-xs font-medium border ${
                    passwordFeedback.type === 'ok'
                      ? 'bg-[#E5F3EC] dark:bg-[#132B23] border-[#BBDCC9] dark:border-emerald-800/70 text-[#0C3B2E] dark:text-emerald-200'
                      : 'bg-[#FEF2F2] dark:bg-rose-950/50 border-[#FECACA] dark:border-rose-800/60 text-[#991B1B] dark:text-rose-200'
                  }`}
                >
                  {passwordFeedback.text}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  Kata Sandi Saat Ini
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Masukkan kata sandi saat ini"
                    className="w-full pl-9 pr-10 py-2 text-xs rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords((v) => !v)}
                    aria-label={showPasswords ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#647D73] dark:text-slate-400 hover:text-[#0B3D2E] cursor-pointer"
                  >
                    {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                    Kata Sandi Baru
                  </label>
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                    Konfirmasi Kata Sandi Baru
                  </label>
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi kata sandi baru"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>{savingPassword ? 'Menyimpan...' : 'Perbarui Kata Sandi'}</span>
              </button>
            </form>
          </DataPanel>
        </div>
      )}

      {onLogout && (
        <DataPanel
          title="Sesi Akun"
          subtitle="Keluar dengan aman dari akun portal Anda pada perangkat ini."
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-[#597067] dark:text-slate-300">
              Pastikan perubahan data telah tersimpan sebelum keluar dari portal.
            </p>
            <button
              type="button"
              onClick={() => {
                void onLogout();
              }}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Keluar dari Portal</span>
            </button>
          </div>
        </DataPanel>
      )}

      {/* MODAL PILIH SUMBER FOTO PROFIL (KAMERA / GALERI / HAPUS) */}
      <Modal
        open={photoSheetOpen}
        onClose={() => setPhotoSheetOpen(false)}
        title="Foto Profil Akun"
      >
        <div className="space-y-2.5">
          <p className="text-xs text-[#597067] dark:text-slate-300 mb-3">
            Setelah memilih foto, Anda dapat menggeser posisi dan mengatur zoom dalam bingkai
            lingkaran sebelum disimpan berukuran 200×200 px.
          </p>

          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            className="w-full flex items-center gap-3 p-3.5 rounded-2xl border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#F7FAF8] dark:bg-[#0A1914] hover:bg-[#EAF4EE] dark:hover:bg-[#132B23] text-left cursor-pointer transition-colors"
          >
            <div className="w-10 h-10 rounded-full bg-[#0B3D2E] text-[#D4AF37] flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-[#0C3B2E] dark:text-emerald-200">
                Ambil Foto (Kamera)
              </div>
              <div className="text-xs text-[#597067] dark:text-slate-300">
                Gunakan kamera depan perangkat secara langsung
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            className="w-full flex items-center gap-3 p-3.5 rounded-2xl border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#F7FAF8] dark:bg-[#0A1914] hover:bg-[#EAF4EE] dark:hover:bg-[#132B23] text-left cursor-pointer transition-colors"
          >
            <div className="w-10 h-10 rounded-full bg-[#14533E] text-[#E8C55A] flex items-center justify-center shrink-0">
              <ImagePlus className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-[#0C3B2E] dark:text-emerald-200">
                Pilih dari Galeri / Penyimpanan
              </div>
              <div className="text-xs text-[#597067] dark:text-slate-300">
                Unggah gambar JPG, PNG, atau WebP dari perangkat
              </div>
            </div>
          </button>

          {activePhotoUrl && (
            <button
              type="button"
              onClick={() => void handleRemovePhoto()}
              className="w-full flex items-center gap-3 p-3.5 rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100/70 dark:hover:bg-rose-950/50 text-left cursor-pointer transition-colors"
            >
              <div className="w-10 h-10 rounded-full bg-rose-600 text-white flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-rose-700 dark:text-rose-200">
                  Hapus Foto
                </div>
                <div className="text-xs text-rose-600/90 dark:text-rose-300">
                  Kembalikan avatar menjadi inisial nama pengguna
                </div>
              </div>
            </button>
          )}
        </div>
      </Modal>

      {/* MODAL QR IDENTITAS SANTRI */}
      {santriProfile && (
        <Modal
          open={qrModalOpen}
          onClose={() => setQrModalOpen(false)}
          title="QR Identitas Santri"
        >
          <div className="flex flex-col items-center text-center gap-3 py-2">
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
              <DeterministicQR value={santriProfile.qrCodeToken} size={184} />
            </div>
            <div>
              <div className="font-display text-base font-bold text-[#0C3B2E] dark:text-emerald-200">
                {santriProfile.nama}
              </div>
              <div className="font-mono text-xs text-[#597067] dark:text-slate-300 mt-0.5">
                NIS {santriProfile.nis} · {santriProfile.asrama} Kamar {santriProfile.kamar}
              </div>
              <div className="font-mono text-xs font-bold text-[#9A721A] dark:text-[#E8C55A] mt-1">
                {santriProfile.qrCodeToken}
              </div>
              <p className="text-xs text-[#597067] dark:text-slate-300 mt-2 max-w-xs leading-relaxed">
                Tunjukkan QR Code ini kepada petugas gerbang pesantren untuk pemindaian cepat saat
                keluar atau kembali ke pondok.
              </p>
            </div>
          </div>
        </Modal>
      )}

      {/* MODAL EDITOR GESER & ZOOM FOTO PROFIL */}
      <InteractivePhotoCropperModal
        file={cropPendingFile}
        saving={photoBusy}
        onCancel={() => setCropPendingFile(null)}
        onConfirm={handleConfirmCroppedPhoto}
      />
    </div>
  );
}
