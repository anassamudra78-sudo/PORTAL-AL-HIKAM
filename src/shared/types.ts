export type UserRole =
  | 'superadmin'
  | 'dewan_pengasuh'
  | 'wali_santri'
  | 'santri'
  | 'pengurus'
  | 'asatidz';
export type KomplekSantri = 'Putra' | 'Putri';
export const PENGURUS_BIDANG_OPTIONS = [
  'Keamanan & Ketertiban',
  'Bendahara Utama (Syahriah & Kas Pondok)',
  'Bendahara Kas Santri',
  'Kesekretariatan & PSB',
  'Kesehatan & Kerumahtanggaan',
] as const;

export type PengurusTask =
  | 'keamanan_gerbang'
  | 'keuangan_bendahara'
  | 'kesantrian_asrama'
  | 'sekretaris_psb';

export const PENGURUS_TASK_OPTIONS: readonly PengurusTask[] = [
  'keamanan_gerbang',
  'keuangan_bendahara',
  'kesantrian_asrama',
  'sekretaris_psb',
] as const;

export const PENGURUS_TASK_LABELS: Record<PengurusTask, string> = {
  keamanan_gerbang: 'Keamanan & Gerbang',
  keuangan_bendahara: 'Keuangan & Bendahara',
  kesantrian_asrama: 'Kesantrian & Asrama',
  sekretaris_psb: 'Sekretaris & PSB',
};

export const PENGURUS_TASK_DESCRIPTIONS: Record<PengurusTask, string> = {
  keamanan_gerbang: 'Verifikasi Izin 3 Lapis, Gateway Pemindai, Mode Liburan, Poin Disiplin',
  keuangan_bendahara: 'Tagihan SPP & Kas Pesantren',
  kesantrian_asrama: 'Rekomendasi Izin & Pembinaan Santri',
  sekretaris_psb: 'Pendaftaran PSB, Data Santri, & Kode Aktivasi Akun',
};

export function isPengurusTask(value: unknown): value is PengurusTask {
  return (
    value === 'keamanan_gerbang' ||
    value === 'keuangan_bendahara' ||
    value === 'kesantrian_asrama' ||
    value === 'sekretaris_psb'
  );
}

export function extractValidPengurusTasks(input: unknown): PengurusTask[] {
  const rawList: string[] = Array.isArray(input)
    ? input.filter((item): item is string => typeof item === 'string')
    : typeof input === 'string' && input.trim()
    ? input
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const deduped: PengurusTask[] = [];
  for (const item of rawList) {
    const slug = item.trim().toLowerCase().replace(/\s+/g, '_');
    const normalized =
      slug === 'keamanan_gerbang' || slug === 'keamanan'
        ? 'keamanan_gerbang'
        : slug === 'keuangan_bendahara' || slug === 'keuangan' || slug === 'bendahara'
        ? 'keuangan_bendahara'
        : slug === 'kesantrian_asrama' || slug === 'kesantrian'
        ? 'kesantrian_asrama'
        : slug === 'sekretaris_psb' || slug === 'sekretaris' || slug === 'psb'
        ? 'sekretaris_psb'
        : '';
    if (isPengurusTask(normalized) && !deduped.includes(normalized)) {
      deduped.push(normalized);
    }
  }
  return deduped;
}

export type StaffRanah = 'dewan_pengasuh' | 'pengurus' | 'asatidz';
export const STAFF_RANAH_OPTIONS: readonly StaffRanah[] = [
  'dewan_pengasuh',
  'pengurus',
  'asatidz',
] as const;

export const STAFF_RANAH_LABELS: Record<StaffRanah, string> = {
  dewan_pengasuh: 'Dewan Pengasuh',
  pengurus: 'Pengurus',
  asatidz: 'Asatidz',
};

export function isStaffRanah(value: unknown): value is StaffRanah {
  return value === 'dewan_pengasuh' || value === 'pengurus' || value === 'asatidz';
}

export function extractValidStaffRanahList(input: unknown): StaffRanah[] {
  const rawList: string[] = Array.isArray(input)
    ? input.filter((item): item is string => typeof item === 'string')
    : typeof input === 'string' && input.trim()
    ? input
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const deduped: StaffRanah[] = [];
  for (const item of rawList) {
    const slug = item.trim().toLowerCase().replace(/\s+/g, '_');
    const normalized =
      slug === 'pengasuh' || slug === 'dewan_pengasuh'
        ? 'dewan_pengasuh'
        : slug === 'pengurus'
        ? 'pengurus'
        : slug === 'asatidz' || slug === 'ustadz' || slug === 'ustadzah'
        ? 'asatidz'
        : '';
    if (isStaffRanah(normalized) && !deduped.includes(normalized)) {
      deduped.push(normalized);
    }
  }
  return deduped;
}

export function normalizeStaffRanahList(
  ranahInput?: unknown,
  fallbackKategori?: string | null
): StaffRanah[] {
  const extracted = extractValidStaffRanahList(ranahInput);
  if (extracted.length > 0) {
    return extracted;
  }
  const fb = (fallbackKategori || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (fb === 'pengasuh' || fb === 'dewan_pengasuh') {
    return ['dewan_pengasuh'];
  }
  if (fb === 'asatidz') {
    return ['asatidz'];
  }
  return ['pengurus'];
}

export function getStaffRanahList(
  staff: Pick<StaffRecord, 'ranah' | 'ranahList' | 'kategori'> & {
    roles?: unknown;
    role?: unknown;
  }
): StaffRanah[] {
  const fromRanahList = extractValidStaffRanahList(staff.ranahList);
  const fromRoles = extractValidStaffRanahList(staff.roles);
  const fromRanah = extractValidStaffRanahList(staff.ranah);
  const fromRole = extractValidStaffRanahList(staff.role);

  if (fromRanahList.length > 0) {
    return fromRanahList;
  }
  if (fromRoles.length > 0) {
    return fromRoles;
  }
  if (fromRanah.length > 0) {
    return fromRanah;
  }
  if (fromRole.length > 0) {
    return fromRole;
  }
  return normalizeStaffRanahList(undefined, staff.kategori);
}

export const VALID_USER_ROLES: readonly UserRole[] = [
  'superadmin',
  'dewan_pengasuh',
  'pengurus',
  'asatidz',
  'santri',
  'wali_santri',
] as const;

export function isAllAudienceToken(input: unknown): boolean {
  if (typeof input !== 'string') return false;
  const slug = input
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return (
    slug === 'all' ||
    slug === 'semua' ||
    slug === 'umum' ||
    slug === 'semua_lini' ||
    slug === 'all_roles'
  );
}

export function normalizeRoleAlias(input: unknown): UserRole | null {
  if (typeof input !== 'string') return null;
  const slug = input
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!slug) return null;
  if (slug === 'superadmin' || slug === 'super_admin' || slug === 'admin_utama') {
    return 'superadmin';
  }
  if (slug === 'dewan_pengasuh' || slug === 'pengasuh' || slug === 'kyai' || slug === 'bu_nyai') {
    return 'dewan_pengasuh';
  }
  if (
    slug === 'pengurus' ||
    slug === 'admin_putri' ||
    slug === 'admin_putra' ||
    slug === 'admin_pembantu' ||
    slug === 'staf' ||
    slug === 'staff' ||
    slug === 'bendahara' ||
    slug === 'keamanan'
  ) {
    return 'pengurus';
  }
  if (
    slug === 'asatidz' ||
    slug === 'ustaz' ||
    slug === 'ustadz' ||
    slug === 'ustadzah' ||
    slug === 'guru' ||
    slug === 'pengajar'
  ) {
    return 'asatidz';
  }
  if (slug === 'santri' || slug === 'siswa' || slug === 'murid') {
    return 'santri';
  }
  if (slug === 'wali_santri' || slug === 'wali' || slug === 'orang_tua' || slug === 'ortu') {
    return 'wali_santri';
  }
  return null;
}

export function normalizeRoleAliasList(input: unknown): UserRole[] {
  const rawList: string[] = Array.isArray(input)
    ? input.filter((item): item is string => typeof item === 'string')
    : typeof input === 'string' && input.trim()
    ? input
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const deduped: UserRole[] = [];
  for (const item of rawList) {
    const normalized = normalizeRoleAlias(item);
    if (normalized && !deduped.includes(normalized)) {
      deduped.push(normalized);
    }
  }
  return deduped;
}

export function getUserRoles(
  user?: Partial<Pick<UserAccount, 'role' | 'roles'>> | null
): UserRole[] {
  const primaryRole: UserRole = normalizeRoleAlias(user?.role) ?? 'santri';
  if (Array.isArray(user?.roles) && user.roles.length > 0) {
    const deduped: UserRole[] = [];
    for (const r of user.roles) {
      const norm = normalizeRoleAlias(r);
      if (norm && !deduped.includes(norm)) {
        deduped.push(norm);
      }
    }
    if (deduped.length > 0) {
      if (!deduped.includes(primaryRole)) {
        deduped.unshift(primaryRole);
      }
      return deduped;
    }
  }
  return [primaryRole];
}

export function userHasRole(
  user: Partial<Pick<UserAccount, 'role' | 'roles'>> | null | undefined,
  role: UserRole
): boolean {
  if (!user) return false;
  return getUserRoles(user).includes(role);
}

export function isTrueSuperadminAccount(
  user?: Partial<Pick<UserAccount, 'role' | 'roles' | 'kodeIdentitas' | 'authenticatedRole'>> | null
): boolean {
  if (!user) return false;
  const effectiveAuthRole = user.authenticatedRole ?? user.role;
  return (
    effectiveAuthRole === 'superadmin' ||
    userHasRole(user, 'superadmin') ||
    (user.kodeIdentitas ?? '').trim().toUpperCase() === 'SA-001'
  );
}

export function hasProtectedLeadershipRole(
  account: Pick<UserAccount, 'role' | 'roles'>
): boolean {
  const roles = getUserRoles(account);
  return (
    roles.includes('superadmin') ||
    roles.includes('dewan_pengasuh') ||
    roles.includes('pengurus')
  );
}

export function isAdminPembantuActor(
  user?: Partial<
    Pick<UserAccount, 'role' | 'roles' | 'kodeIdentitas' | 'authenticatedRole' | 'isAdminPembantu'>
  > | null
): boolean {
  if (!user || isTrueSuperadminAccount(user)) return false;
  return Boolean(user.isAdminPembantu) && userHasRole(user, 'pengurus');
}

export function hasBendaharaUtamaAuthority(
  user?: Partial<
    Pick<
      UserAccount,
      'role' | 'roles' | 'kodeIdentitas' | 'authenticatedRole' | 'pengurusTasks' | 'bidangPengurus' | 'jabatan'
    >
  > | null
): boolean {
  if (!user) return false;
  if (isTrueSuperadminAccount(user)) return true;
  if (!userHasRole(user, 'pengurus')) return false;

  const tasks = extractValidPengurusTasks(user.pengurusTasks);
  const bp = (user.bidangPengurus ?? '').trim().toLowerCase();
  const jab = (user.jabatan ?? '').trim().toLowerCase();
  const isKasSantriOnlyLabel =
    (bp.includes('kas santri') && !bp.includes('utama')) ||
    (jab.includes('kas santri') && !jab.includes('utama') && !bp.includes('utama'));

  if (tasks.length > 0) {
    return tasks.includes('keuangan_bendahara') && !isKasSantriOnlyLabel;
  }

  const hasBendaharaLabel =
    bp.includes('bendahara') ||
    bp.includes('keuangan') ||
    jab.includes('bendahara') ||
    jab.includes('keuangan');
  return hasBendaharaLabel && !isKasSantriOnlyLabel;
}

export function hasBendaharaKasSantriAuthority(
  user?: Partial<
    Pick<
      UserAccount,
      'role' | 'roles' | 'kodeIdentitas' | 'authenticatedRole' | 'pengurusTasks' | 'bidangPengurus' | 'jabatan'
    >
  > | null
): boolean {
  if (!user) return false;
  if (isTrueSuperadminAccount(user)) return true;
  if (!userHasRole(user, 'pengurus')) return false;

  const tasks = extractValidPengurusTasks(user.pengurusTasks);
  if (tasks.length > 0) {
    return tasks.includes('keuangan_bendahara');
  }

  const bp = (user.bidangPengurus ?? '').trim().toLowerCase();
  const jab = (user.jabatan ?? '').trim().toLowerCase();
  return (
    bp.includes('bendahara') ||
    bp.includes('keuangan') ||
    bp.includes('kas santri') ||
    jab.includes('bendahara') ||
    jab.includes('keuangan') ||
    jab.includes('kas santri')
  );
}

export function resolveStaffGolongan(
  staff: Partial<Pick<StaffRecord, 'komplek' | 'jenisKelamin' | 'jabatan' | 'nama'>>
): 'Putri' | 'Putra' | 'Semua' {
  if (staff.jenisKelamin === 'Putri' || staff.komplek === 'Putri') return 'Putri';
  if (staff.jenisKelamin === 'Putra' || staff.komplek === 'Putra') return 'Putra';
  const hint = `${staff.jabatan ?? ''} ${staff.nama ?? ''}`.toLowerCase();
  if (hint.includes('ustadzah') || hint.includes('putri')) return 'Putri';
  if (hint.includes('ustadz ') || hint.includes('ust.') || hint.includes('putra')) return 'Putra';
  return 'Semua';
}

export interface UserAccount {
  id: string;
  username: string;
  nama: string;
  role: UserRole;
  roles?: UserRole[];
  authenticatedRole?: UserRole;
  jabatan: string;
  unit: string;
  bidangPengurus?: string;
  pengurusTasks?: PengurusTask[];
  komplek?: KomplekSantri | 'Semua';
  kodeIdentitas: string;
  nis?: string;
  santriId?: string;
  anakIds?: string[];
  santriIds?: string[];
  linkedSantriIds?: string[];
  hubunganWali?: 'Ayah' | 'Ibu' | 'Wali';
  noWaWali?: string;
  fotoUrl?: string;
  kitabDiampuIds?: string[];
  isActivated?: boolean;
  isActive?: boolean;
  isAdminPembantu?: boolean;
  adminPembantuAssignedAt?: string;
  adminPembantuAssignedBy?: string;
}

export function extractUserLinkedSantriIds(
  user: Pick<UserAccount, 'role' | 'roles' | 'santriId' | 'anakIds' | 'santriIds' | 'linkedSantriIds' | 'kodeIdentitas'>
): string[] {
  const collected = new Set<string>();
  const addId = (val: unknown) => {
    if (typeof val === 'string' && val.trim()) {
      collected.add(val.trim());
    }
  };
  if (Array.isArray(user.linkedSantriIds)) {
    user.linkedSantriIds.forEach(addId);
  }
  addId(user.santriId);
  if (Array.isArray(user.anakIds)) {
    user.anakIds.forEach(addId);
  }
  if (Array.isArray(user.santriIds)) {
    user.santriIds.forEach(addId);
  }
  const roles = getUserRoles(user);
  if (roles.includes('santri') && typeof user.kodeIdentitas === 'string' && user.kodeIdentitas.trim()) {
    addId(user.kodeIdentitas);
  }
  return Array.from(collected);
}

export interface PasswordResetRequestInfo {
  status: 'pending' | 'approved' | 'rejected' | 'completed';
  requestedAt: string;
  requestedByNis: string;
  roleTarget: 'santri' | 'wali_santri';
  approvedAt?: string | null;
  approvedBy?: string | null;
  approvedExpiresAt?: string | null;
  completedAt?: string | null;
}

export interface AdminAccountView extends UserAccount {
  nisTerkait: string | null;
  namaAnakTerkait: string[];
  activationCode: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  passwordResetRequest?: PasswordResetRequestInfo | null;
  jumlahLaporanLiburan?: number;
  adaUzurLiburan?: boolean;
  jumlahAuditMandiri?: number;
}

export interface AuditLogRecord {
  id: string;
  waktu: string;
  aksi: string;
  kategori: 'Autentikasi' | 'Manajemen Akun' | 'Perizinan' | 'Mode Liburan' | 'Keuangan' | 'Administrasi';
  aktorId: string;
  aktorNama: string;
  aktorRole: UserRole | 'sistem' | 'anonim';
  target: string;
  detail: string;
  status: 'berhasil' | 'ditolak' | 'peringatan';
}

export interface JadwalPelajaranItem {
  id: string;
  hari: 'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat' | 'Sabtu';
  waktu: string;
  mataPelajaran: string;
  kitab: string;
  kelasId: string;
  namaKelas: string;
  ustadzNama: string;
  ruang: string;
  kategori: 'Diniyah' | 'Tahfidz' | 'Kitab Kuning' | 'Umum';
}

export interface SantriRecord {
  id: string;
  nis: string;
  nama: string;
  jenisKelamin: 'Putra' | 'Putri';
  asrama: string;
  kamar: string;
  daerahId?: string;
  kamarId?: string;
  jenjang: string;
  kelasId: string;
  namaKelas: string;
  waliId: string;
  namaWali: string;
  kontakWali: string;
  status: 'aktif' | 'cuti' | 'alumni' | 'pendaftar_baru';
  tahunMasuk: number;
  angkatan?: string;
  statusMasuk?: 'BARU' | 'PINDAHAN';
  tempatLahir?: string;
  tanggalLahir?: string;
  nik?: string;
  noKk?: string;
  provinsi?: string;
  kabupaten?: string;
  kecamatan?: string;
  desa?: string;
  jalan?: string;
  namaAyah?: string;
  namaIbu?: string;
  fotoUrl?: string;
  faceEnrolled?: boolean;
  faceDescriptor?: number[];
  faceSamples?: number[][];
  faceThumbnail?: string;
  faceEnrolledAt?: string;
  qrCodeToken: string;
  poinKedisiplinan: number;
  targetJuz?: number | null;
  targetJuzExplicit?: boolean;
  tahfidzStatus?: TahfidzStatus;
  capaianJuz: number;
  kotaAsal: string;
}

export interface StaffRecord {
  id: string;
  nip: string;
  nama: string;
  kategori: 'pengasuh' | 'asatidz' | 'pengurus';
  ranah?: StaffRanah;
  ranahList?: StaffRanah[];
  jabatan: string;
  bidang: string;
  bidangPengurus?: string;
  pengurusTasks?: PengurusTask[];
  statusKehadiran: 'hadir' | 'tugas_luar' | 'izin';
  kelasDiampu?: string;
  komplek?: KomplekSantri | 'Semua';
  komplekBinaan?: string;
  jenisKelamin?: 'Putra' | 'Putri';
  linkedUserId?: string | null;
  isActivated?: boolean;
  username?: string | null;
  isAdminPembantu?: boolean;
}

export type VerificationMethod = 'qr_code' | 'face_recognition' | 'face_recognition_sim' | 'manual';

export type PerizinanStatus =
  | 'menunggu_persetujuan'
  | 'disetujui'
  | 'sedang_keluar'
  | 'kembali_tepat_waktu'
  | 'kembali_terlambat'
  | 'ditolak';

export interface PerizinanRecord {
  id: string;
  kodeIzin: string;
  santriId: string;
  namaSantri: string;
  nisSantri: string;
  asrama: string;
  jenisIzin:
    | 'Izin Pulang'
    | 'Izin Berobat'
    | 'Izin Urusan Keluarga'
    | 'Izin Kegiatan Luar'
    | 'Liburan Resmi';
  tujuan: string;
  alasan: string;
  penjemput: string;
  diajukanOleh: string;
  sumberPengajuan?: 'wali_santri' | 'pengurus' | 'dewan_pengasuh';
  disetujuiOleh: string | null;
  tanggalPengajuan: string;
  waktuKeluarRencana: string;
  batasKembali: string;
  waktuKeluarAktual: string | null;
  waktuKembaliAktual: string | null;
  metodeVerifikasiKeluar: VerificationMethod | null;
  petugasKeluar: string | null;
  alasanManualKeluar: string | null;
  metodeVerifikasiKembali: VerificationMethod | null;
  petugasKembali: string | null;
  alasanManualKembali: string | null;
  keterlambatanMenit: number;
  status: PerizinanStatus;
  catatanPetugas: string | null;
}

export interface HafalanRecord {
  id: string;
  santriId: string;
  namaSantri: string;
  juz: number;
  surah: string;
  ayatMulai: number;
  ayatSelesai: number;
  tanggal: string;
  jenisSetoran: 'Ziyadah' | 'Murajaah';
  ustadzPenguji: string;
  predikat: 'Mumtaz' | 'Jayyid Jiddan' | 'Jayyid' | 'Perlu Murajaah' | 'Menunggu Uji';
  statusVerifikasi: 'menunggu' | 'terverifikasi';
  catatan: string;
}

export interface NilaiRecord {
  id: string;
  santriId: string;
  namaSantri: string;
  kelasId: string;
  mataPelajaran: string;
  kategori: 'Diniyah' | 'Tahfidz' | 'Kitab Kuning' | 'Umum';
  nilaiTugas: number;
  nilaiUjian: number;
  nilaiAkhir: number;
  predikat: 'A' | 'B+' | 'B' | 'C+' | 'C';
  semester: string;
  ustadzNama: string;
  catatan: string;
}

export interface AbsensiRecord {
  id: string;
  santriId: string;
  namaSantri: string;
  kelasId: string;
  namaKelas: string;
  tanggal: string;
  sesi: string;
  kitabId?: string;
  namaKitab?: string;
  waktuCatat?: string;
  status: 'hadir' | 'izin' | 'sakit' | 'alpa';
  keterangan: string;
  dicatatOleh: string;
}

export interface TagihanRecord {
  id: string;
  kodeTagihan: string;
  santriId: string;
  namaSantri: string;
  nisSantri: string;
  periode: string;
  jenisTagihan: string;
  nominal: number;
  jatuhTempo: string;
  status: 'lunas' | 'belum_bayar' | 'menunggu_verifikasi';
  tanggalBayar: string | null;
  metodeBayar: string | null;
  catatan: string | null;
}

export interface KasRecord {
  id: string;
  tanggal: string;
  kategori: string;
  jenis: 'pemasukan' | 'pengeluaran';
  nominal: number;
  keterangan: string;
  dicatatOleh: string;
}

export interface KeuanganPrivacyConfig {
  tampilkanKasUtamaKePengasuh: boolean;
  diperbaruiOleh: string;
  diperbaruiPada: string;
}

export interface KasSantriRecord {
  id: string;
  santriId: string;
  namaSantri: string;
  nisSantri: string;
  asrama: string;
  periode: string; // Format YYYY-MM
  nominal: number; // Rp 10.000 / bulan
  status: 'lunas' | 'belum_bayar';
  tanggalSetor: string | null;
  dicatatOleh: string | null;
  catatan?: string | null;
}

export type PengumumanTargetRole = UserRole | 'ALL';
export type PengumumanTtlOption = '24h' | '3d' | '7d';

export interface PengumumanRecord {
  id: string;
  judul: string;
  isi: string;
  kategori: 'Akademik' | 'Keamanan' | 'Keuangan' | 'Kegiatan' | 'Kebijakan';
  targetPeran: UserRole[] | 'semua';
  targetRoles?: PengumumanTargetRole[];
  penulisId?: string;
  penulis: string;
  jabatanPenulis: string;
  tanggalPublikasi: string;
  createdAt?: string;
  ttlOption?: PengumumanTtlOption;
  expiresAt?: string | null;
  pinned?: boolean;
  prioritas: 'normal' | 'penting';
  showInTicker?: boolean;
  readBy?: string[];
}

export type TickerTextColor =
  | '#A7F3D0'
  | '#FFFFFF'
  | '#FFD700'
  | '#00FF88'
  | '#00F5FF'
  | '#38BDF8'
  | 'random';

export type TickerFontStyle = 'modern' | 'serif' | 'bold' | 'italic';

export type TickerSpeed = 'tenang' | 'normal' | 'cepat';

export interface TickerCustomItem {
  id: string;
  text: string;
  active: boolean;
  createdAt: string;
  updatedBy: string;
}

export interface TickerConfig {
  customItems: TickerCustomItem[];
  textColor: TickerTextColor;
  fontStyle: TickerFontStyle;
  speed: TickerSpeed;
  updatedAt: string;
  updatedBy: string;
}

export interface KebijakanRecord {
  id: string;
  nomorSurat: string;
  judul: string;
  bidang: 'Pendidikan' | 'Keamanan & Perizinan' | 'Keuangan' | 'Kesantrian';
  ringkasan: string;
  status: 'berlaku' | 'dalam_tinjauan' | 'arsip';
  tanggalEfektif: string;
  disahkanOleh: string;
}

export interface KelasRecord {
  id: string;
  namaKelas: string;
  program: string;
  kapasitas?: number;
  ustadzId?: string;
  ustadzNama?: string;
  waliKelas?: string;
  mapelIds?: string[];
  jadwal?: string;
  ruang?: string;
  targetJuz?: number | null;
  targetJuzExplicit?: boolean;
  tahfidzStatus?: TahfidzStatus;
}
export interface DaerahAsramaRecord {
  id: string;
  namaDaerah: string;
  komplek: 'Putra' | 'Putri';
  pembinaDaerah: string;
}

export interface KamarAsramaRecord {
  id: string;
  daerahId: string;
  namaDaerah: string;
  namaKamar: string;
  kapasitas: number;
}

export interface JenjangRecord {
  id: string;
  namaJenjang: string;
  kode: string;
  urutan: number;
  aktif: boolean;
  targetJuz?: number | null;
  targetJuzExplicit?: boolean;
  tahfidzStatus?: TahfidzStatus;
}

export interface MataPelajaranRecord {
  id: string;
  kode?: string;
  namaPelajaran: string;
  kitab: string;
  kkm?: number;
  kategori: 'Diniyah' | 'Tahfidz' | 'Kitab Kuning' | 'Umum';
  jenjangNama?: string;
  kelasId?: string;
  kelasNama?: string;
  kelasIds?: string[];
  kelasNamas?: string[];
  aktif: boolean;
}

export type SikapRapor = 'Sangat Baik (A)' | 'Baik (B)' | 'Kurang (C)';

export interface RaporSantriRecord {
  id: string;
  santriId: string;
  kelasId: string;
  tahunPelajaran: string;
  semester: string;
  sikap: SikapRapor;
  catatanWaliKelas: string;
  waliKelasNama?: string;
  diperbaruiOleh: string;
  diperbaruiPada: string;
}

export interface RaporConfig {
  namaMadrasah: string;
  subjudulKop: string;
  alamatKop: string;
  tahunPelajaran: string;
  semester: string;
  kotaTanggalTtd: string;
  kepalaMadrasahNama: string;
  kepalaMadrasahNip?: string;
  diperbaruiOleh: string;
  diperbaruiPada: string;
}
export interface LaporanPembelajaranRecord {
  id: string;
  kelasId: string;
  namaKelas: string;
  tanggal: string;
  materi: string;
  jumlahHadir: number;
  totalSantri: number;
  kendala: string;
  rekomendasi: string;
  ustadzNama: string;
}

export interface KedisiplinanRecord {
  id: string;
  santriId: string;
  namaSantri: string;
  tanggal: string;
  jenis: 'apresiasi' | 'pelanggaran';
  kategori: string;
  poin: number;
  keterangan: string;
  petugas: string;
}

export interface JadwalHarianItem {
  id: string;
  waktuMulai: string;
  waktuSelesai: string;
  kegiatan: string;
  bagian: 'Pagi' | 'Siang' | 'Sore' | 'Malam';
  lokasi: string;
  penanggungJawab: string;
}

export type KelompokLiburanTipe =
  | 'semua_aktif'
  | 'putra'
  | 'putri'
  | 'asrama'
  | 'pilihan';

export interface ModeLiburanConfig {
  id: string;
  aktif: boolean;
  namaPeriode: string;
  tanggalMulai: string; // YYYY-MM-DD
  tanggalBerakhir: string; // YYYY-MM-DD
  jamBerangkat?: string; // HH:mm (opsional jadwal Pos Gerbang Mode Liburan)
  jamKembali?: string; // HH:mm (opsional batas jam kembali Pos Gerbang Mode Liburan)
  kelompokTipe: KelompokLiburanTipe;
  asramaTarget: string | null;
  santriIdsPilihan: string[];
  targetHarianPersen: number;
  catatanKebijakan: string;
  diperbaruiOleh: string;
  diperbaruiPada: string;
  // Computed server-side fields:
  statusEfektif?: 'aktif' | 'terjadwal' | 'berakhir' | 'nonaktif' | 'belum_tersinkron';
  autoNonaktifKarenaBerakhir?: boolean;
  configSynced?: boolean;
  pesertaSantriIds?: string[];
}

export interface KegiatanRumahItem {
  id: string;
  nama: string;
  jadwalWaktu: string;
  target: string;
  kategori: 'Ibadah Wajib' | 'Ibadah Sunnah' | 'Al-Quran' | 'Belajar';
  wajib: boolean;
  urutan: number;
}

export interface LaporanKegiatanRumahRecord {
  id: string;
  periodeLiburanId: string;
  santriId: string;
  namaSantri: string;
  tanggal: string; // YYYY-MM-DD
  kegiatanId: string;
  namaKegiatan: string;
  status: 'sudah' | 'belum';
  waktuPengisian: string | null; // ISO timestamp
  catatan: string | null;
}

export interface PemantauanSantriPulangRow {
  santriId: string;
  nis: string;
  namaSantri: string;
  jenjang: string;
  namaKelas: string;
  asrama: string;
  kodeIzin: string | null;
  jenisIzin: PerizinanRecord['jenisIzin'] | 'Liburan Resmi';
  waktuKeluar: string | null;
  batasKembali: string | null;
  waktuKembaliAktual: string | null;
  alasanPulang: string;
  tujuan: string;
  disetujuiOleh: string | null;
  statusPerizinan: PerizinanStatus | 'liburan_resmi';
  statusKepulangan:
    | 'masih_di_pondok'
    | 'sedang_pulang'
    | 'belum_kembali_terlambat'
    | 'izin_keluar_biasa'
    | 'sudah_kembali'
    | 'menunggu_keberangkatan';
  keterlambatanMenit: number;
  ikutModeLiburan: boolean;
}

export interface PemantauanPulangSummary {
  totalSantri: number;
  diPesantren: number;
  sedangPulang: number;
  izinKeluar: number;
  belumKembaliSesuaiJadwal: number;
  daftar: PemantauanSantriPulangRow[];
}

export interface SantriKegiatanMonitorRow {
  santriId: string;
  nis: string;
  namaSantri: string;
  jenjang: string;
  namaKelas: string;
  asrama: string;
  sudahSelesai: number;
  belumSelesai: number;
  totalKegiatan: number;
  persentase: number;
  sudahMengisiTanggalIni: boolean;
  waktuPengisianTerakhir: string | null;
  uzurHariIni?: boolean;
  uzurCatatan?: string | null;
  jumlahUzur?: number;
  jumlahTidakDilaksanakan?: number;
  akunDitemukan?: boolean;
  akunTeraktivasi?: boolean;
  akunPernahLogin?: boolean;
  detailHarian: {
    kegiatanId: string;
    nama: string;
    jadwalWaktu: string;
    target: string;
    kategori: KegiatanRumahItem['kategori'];
    status: 'sudah' | 'belum';
    waktuPengisian: string | null;
    catatan?: string | null;
    tidakDilaksanakan?: boolean;
    alasanSingkat?: string | null;
    uzurExempt?: boolean;
  }[];
  riwayatPerTanggal: {
    tanggal: string;
    sudah: number;
    belum: number;
    total: number;
    persentase: number;
    waktuTerakhir: string | null;
  }[];
}

export interface MonitoringLiburanResponse {
  config: ModeLiburanConfig;
  kegiatanMaster: KegiatanRumahItem[];
  tanggalTerpilih: string;
  hariIni: string;
  serverNowIso?: string;
  serverTimeVerified?: boolean;
  ringkasan: {
    totalSantriLiburan: number;
    santriSudahMengisi: number;
    santriBelumMengisi: number;
    persentasePelaksanaan: number;
  };
  santriReports: SantriKegiatanMonitorRow[];
}

export interface PortalRoleMeta {
  role: UserRole;
  label: string;
  shortLabel: string;
  description: string;
}

export const PORTAL_ROLES: PortalRoleMeta[] = [
  {
    role: 'dewan_pengasuh',
    label: 'Dewan Pengasuh',
    shortLabel: 'Pengasuh',
    description: 'Statistik menyeluruh, monitoring SDM, laporan terpadu, dan pengawasan kebijakan.',
  },
  {
    role: 'wali_santri',
    label: 'Wali Santri',
    shortLabel: 'Wali Santri',
    description: 'Pantau perkembangan ananda, absensi, hafalan, tagihan SPP, dan pengajuan izin.',
  },
  {
    role: 'santri',
    label: 'Santri',
    shortLabel: 'Santri',
    description: 'Jadwal harian pesantren, raport nilai, catatan setoran hafalan, dan riwayat kegiatan.',
  },
  {
    role: 'pengurus',
    label: 'Pengurus',
    shortLabel: 'Pengurus',
    description: 'Administrasi santri, PSB, perizinan 3 metode verifikasi, keamanan, dan keuangan.',
  },
  {
    role: 'asatidz',
    label: 'Asatidz',
    shortLabel: 'Asatidz',
    description: 'Pengelolaan kelas, absensi santri, input nilai, verifikasi hafalan, dan laporan belajar.',
  },
];

export type TahfidzStatus = 'aktif' | 'non_tahfidz' | 'belum_diatur';
export type TargetJuzSource = 'santri' | 'kelas' | 'jenjang' | 'none';

export function normalizeTargetJuzValue(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim().replace(',', '.');
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 30) return null;
    return Math.round(parsed * 2) / 2;
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0 || raw > 30) return null;
    return Math.round(raw * 2) / 2;
  }
  return null;
}

export function normalizeTahfidzStatus(raw: unknown): TahfidzStatus | undefined {
  if (raw === 'aktif' || raw === 'non_tahfidz' || raw === 'belum_diatur') {
    return raw;
  }
  return undefined;
}

export function resolveSantriTargetJuz(
  santri:
    | Pick<SantriRecord, 'targetJuz' | 'targetJuzExplicit' | 'tahfidzStatus' | 'kelasId' | 'namaKelas' | 'jenjang'>
    | null
    | undefined,
  kelasList?: Array<Pick<KelasRecord, 'id' | 'namaKelas' | 'targetJuz' | 'targetJuzExplicit' | 'tahfidzStatus'>>,
  jenjangList?: Array<Pick<JenjangRecord, 'id' | 'namaJenjang' | 'kode' | 'targetJuz' | 'targetJuzExplicit' | 'tahfidzStatus'>>
): { targetJuz: number | null; status: TahfidzStatus; source: TargetJuzSource } {
  if (!santri) return { targetJuz: null, status: 'belum_diatur', source: 'none' };

  if (santri.tahfidzStatus === 'non_tahfidz') {
    return { targetJuz: null, status: 'non_tahfidz', source: 'santri' };
  }

  const directTarget = normalizeTargetJuzValue(santri.targetJuz);
  if (directTarget !== null && !(directTarget === 10 && santri.targetJuzExplicit !== true)) {
    return { targetJuz: directTarget, status: 'aktif', source: 'santri' };
  }

  if (Array.isArray(kelasList) && kelasList.length > 0) {
    const santriKelasId = (santri.kelasId ?? '').trim();
    const santriKelasNama = (santri.namaKelas ?? '').trim().toLowerCase();
    const matchedKelas = kelasList.find(
      (k) =>
        (santriKelasId && k.id === santriKelasId) ||
        (santriKelasNama && (k.namaKelas ?? '').trim().toLowerCase() === santriKelasNama)
    );
    if (matchedKelas?.tahfidzStatus === 'non_tahfidz') {
      return { targetJuz: null, status: 'non_tahfidz', source: 'kelas' };
    }
    const kelasTarget = normalizeTargetJuzValue(matchedKelas?.targetJuz);
    if (kelasTarget !== null && !(kelasTarget === 10 && matchedKelas?.targetJuzExplicit !== true)) {
      return { targetJuz: kelasTarget, status: 'aktif', source: 'kelas' };
    }
  }

  if (Array.isArray(jenjangList) && jenjangList.length > 0) {
    const santriJenjangKey = (santri.jenjang ?? '').trim().toLowerCase();
    const matchedJenjang = jenjangList.find(
      (j) =>
        santriJenjangKey &&
        ((j.namaJenjang ?? '').trim().toLowerCase() === santriJenjangKey ||
          (j.kode ?? '').trim().toLowerCase() === santriJenjangKey)
    );
    if (matchedJenjang?.tahfidzStatus === 'non_tahfidz') {
      return { targetJuz: null, status: 'non_tahfidz', source: 'jenjang' };
    }
    const jenjangTarget = normalizeTargetJuzValue(matchedJenjang?.targetJuz);
    if (jenjangTarget !== null && !(jenjangTarget === 10 && matchedJenjang?.targetJuzExplicit !== true)) {
      return { targetJuz: jenjangTarget, status: 'aktif', source: 'jenjang' };
    }
  }

  return { targetJuz: null, status: 'belum_diatur', source: 'none' };
}

export function formatCapaianHafalanText(
  capaianJuz: number,
  targetJuz: number | null | undefined,
  tahfidzStatus?: TahfidzStatus
): string {
  if (tahfidzStatus === 'non_tahfidz') {
    return 'Non-Tahfidz';
  }
  const capaian = Number.isFinite(capaianJuz) ? capaianJuz : 0;
  const target = normalizeTargetJuzValue(targetJuz);
  if (target === null) {
    return capaian > 0 ? `${capaian} Juz · Belum diatur` : 'Belum diatur';
  }
  return `${capaian} / ${target} Juz`;
}

export function formatCapaianHafalanShort(
  capaianJuz: number,
  targetJuz: number | null | undefined,
  tahfidzStatus?: TahfidzStatus
): string {
  if (tahfidzStatus === 'non_tahfidz') {
    return 'Non-Tahfidz';
  }
  const capaian = Number.isFinite(capaianJuz) ? capaianJuz : 0;
  const target = normalizeTargetJuzValue(targetJuz);
  if (target === null) {
    return capaian > 0 ? `${capaian} Juz` : '-';
  }
  return `${capaian}/${target} Juz`;
}

