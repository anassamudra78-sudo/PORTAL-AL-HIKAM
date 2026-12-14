import type { PerizinanStatus, UserRole, VerificationMethod } from '../shared/types';

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDateId(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso.includes('T') ? iso : `${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatDateTimeId(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatLateness(minutes: number): string {
  if (minutes <= 0) return 'Tepat waktu';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours > 0 && mins > 0) return `Terlambat ${hours} jam ${mins} mnt`;
  if (hours > 0) return `Terlambat ${hours} jam`;
  return `Terlambat ${mins} menit`;
}

export function formatVerificationMethod(method: VerificationMethod | null): string {
  if (!method) return 'Belum diverifikasi';
  switch (method) {
    case 'qr_code':
      return 'QR Code';
    case 'face_recognition':
    case 'face_recognition_sim':
      return 'Face Recognition';
    case 'manual':
      return 'Verifikasi Manual Petugas';
  }
}

export function getRoleDisplayLabel(role: UserRole): string {
  switch (role) {
    case 'superadmin':
      return 'Superadmin';
    case 'dewan_pengasuh':
      return 'Dewan Pengasuh';
    case 'admin_putri':
      return 'Admin Putri';
    case 'wali_santri':
      return 'Wali Santri';
    case 'santri':
      return 'Santri';
    case 'pengurus':
      return 'Pengurus';
    case 'asatidz':
      return 'Asatidz';
  }
}

export function getPerizinanStatusLabel(
  status: PerizinanStatus,
  jenis?: 'izin_keluar' | 'izin_pulang' | 'sakit' | 'kegiatan_luar'
): {
  label: string;
  tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger';
} {
  switch (status) {
    case 'menunggu_persetujuan':
      return { label: 'Menunggu Persetujuan', tone: 'warning' };
    case 'disetujui':
      return { label: 'Masih di Pondok · Siap Keluar', tone: 'info' };
    case 'sedang_keluar':
      return {
        label: jenis === 'izin_pulang' ? 'Sedang Pulang' : 'Sedang Izin Keluar',
        tone: 'warning',
      };
    case 'kembali_tepat_waktu':
      return { label: 'Sudah Kembali', tone: 'success' };
    case 'kembali_terlambat':
      return { label: 'Terlambat Kembali', tone: 'danger' };
    case 'ditolak':
      return { label: 'Ditolak', tone: 'danger' };
  }
}
