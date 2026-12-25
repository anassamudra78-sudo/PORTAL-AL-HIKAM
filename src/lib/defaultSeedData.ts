import type {
  AbsensiRecord,
  AuditLogRecord,
  DaerahAsramaRecord,
  HafalanRecord,
  JadwalHarianItem,
  JadwalPelajaranItem,
  JenjangRecord,
  KamarAsramaRecord,
  KasRecord,
  KasSantriRecord,
  KebijakanRecord,
  KedisiplinanRecord,
  KegiatanRumahItem,
  KelasRecord,
  KeuanganPrivacyConfig,
  LaporanKegiatanRumahRecord,
  LaporanPembelajaranRecord,
  MataPelajaranRecord,
  ModeLiburanConfig,
  NilaiRecord,
  PengumumanRecord,
  PasswordResetRequestInfo,
  PerizinanRecord,
  RaporConfig,
  RaporSantriRecord,
  SantriRecord,
  StaffRecord,
  TagihanRecord,
  TickerConfig,
  UserAccount,
} from '../shared/types';

export interface PasswordResetRequestRecord extends PasswordResetRequestInfo {
  resetCodeHash?: string | null;
}

export interface StoredUserRecord extends UserAccount {
  passwordHash: string;
  activationCode: string | null;
  isActivated: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  passwordResetRequest?: PasswordResetRequestRecord | null;
}

export const COLLECTION_KEYS = [
  'users',
  'santri',
  'staff',
  'perizinan',
  'hafalan',
  'nilai',
  'absensi',
  'tagihan',
  'kas',
  'keuanganConfig',
  'kasSantri',
  'pengumuman',
  'kebijakan',
  'kelas',
  'daerahAsrama',
  'kamarAsrama',
  'jenjang',
  'mataPelajaran',
  'laporanPembelajaran',
  'kedisiplinan',
  'jadwalHarian',
  'jadwalPelajaran',
  'modeLiburan',
  'kegiatanRumahMaster',
  'laporanKegiatanRumah',
  'tickerConfig',
  'raporSantri',
  'raporConfig',
  'auditLogs',
] as const;

export type CollectionKey = (typeof COLLECTION_KEYS)[number];

export interface PortalStoreState {
  users: StoredUserRecord[];
  santri: SantriRecord[];
  staff: StaffRecord[];
  perizinan: PerizinanRecord[];
  hafalan: HafalanRecord[];
  nilai: NilaiRecord[];
  absensi: AbsensiRecord[];
  tagihan: TagihanRecord[];
  kas: KasRecord[];
  keuanganConfig: KeuanganPrivacyConfig;
  kasSantri: KasSantriRecord[];
  pengumuman: PengumumanRecord[];
  kebijakan: KebijakanRecord[];
  kelas: KelasRecord[];
  daerahAsrama: DaerahAsramaRecord[];
  kamarAsrama: KamarAsramaRecord[];
  jenjang: JenjangRecord[];
  mataPelajaran: MataPelajaranRecord[];
  laporanPembelajaran: LaporanPembelajaranRecord[];
  kedisiplinan: KedisiplinanRecord[];
  jadwalHarian: JadwalHarianItem[];
  jadwalPelajaran: JadwalPelajaranItem[];
  modeLiburan: ModeLiburanConfig;
  kegiatanRumahMaster: KegiatanRumahItem[];
  laporanKegiatanRumah: LaporanKegiatanRumahRecord[];
  tickerConfig: TickerConfig;
  raporSantri: RaporSantriRecord[];
  raporConfig: RaporConfig;
  auditLogs: AuditLogRecord[];
  claimedPasscodeHash: string | null;
}

export function getJakartaTodayDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
  }).format(new Date());
}

export function getJakartaNowIso(): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
}

export function createDefaultTickerConfig(nowIso = getJakartaNowIso()): TickerConfig {
  return {
    customItems: [
      {
        id: 'tck-alhikam-1',
        text: 'Pondok Pesantren Al-Hikam Kemayoran, Bangkalan — Menjaga Tradisi Ulama, Menguatkan Akhlak & Ilmu.',
        active: true,
        createdAt: nowIso,
        updatedBy: 'Dewan Pengasuh',
      },
    ],
    textColor: '#A7F3D0',
    fontStyle: 'modern',
    speed: 'normal',
    updatedAt: nowIso,
    updatedBy: 'Dewan Pengasuh',
  };
}

export function createDefaultRaporConfig(nowIso = getJakartaNowIso()): RaporConfig {
  return {
    namaMadrasah: 'MADRASAH DINIYAH AL-HIKAM',
    subjudulKop: 'Pondok Pesantren Al-Hikam Kemayoran Bangkalan',
    alamatKop: 'Jl. Kemayoran, Bangkalan, Madura, Jawa Timur',
    tahunPelajaran: '2026/2027',
    semester: 'Ganjil',
    kotaTanggalTtd: 'Bangkalan',
    kepalaMadrasahNama: 'Kepala Madrasah Diniyah',
    kepalaMadrasahNip: '',
    diperbaruiOleh: 'Pengurus Akademik',
    diperbaruiPada: nowIso,
  };
}

export function createDefaultSeedData(initialPasscodeHash = ''): PortalStoreState {
  const todayJkt = getJakartaTodayDate();
  const nowIso = getJakartaNowIso();

  return {
    claimedPasscodeHash: initialPasscodeHash || null,
    users: [
      {
        id: 'usr-superadmin-01',
        username: 'superadmin',
        nama: 'Superadmin Sistem Al-Hikam',
        role: 'superadmin',
        jabatan: 'Administrator Induk Sistem',
        unit: 'Pusat Kendali IT & Manajemen Portal',
        kodeIdentitas: 'SA-001',
        passwordHash: initialPasscodeHash,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: null,
      },
    ],
    kelas: [],
    daerahAsrama: [],
    kamarAsrama: [],
    jenjang: [],
    mataPelajaran: [],
    santri: [],
    staff: [],
    perizinan: [],
    hafalan: [],
    nilai: [],
    absensi: [],
    tagihan: [],
    kas: [],
    keuanganConfig: {
      tampilkanKasUtamaKePengasuh: false,
      diperbaruiOleh: 'Superadmin Sistem Al-Hikam',
      diperbaruiPada: nowIso,
    },
    kasSantri: [],
    pengumuman: [],
    kebijakan: [],
    laporanPembelajaran: [],
    kedisiplinan: [],
    jadwalHarian: [],
    jadwalPelajaran: [],
    modeLiburan: {
      id: 'lib-default',
      aktif: false,
      namaPeriode: '',
      tanggalMulai: todayJkt,
      tanggalBerakhir: todayJkt,
      kelompokTipe: 'semua_aktif',
      asramaTarget: null,
      santriIdsPilihan: [],
      targetHarianPersen: 80,
      catatanKebijakan: '',
      diperbaruiOleh: 'Superadmin Sistem Al-Hikam',
      diperbaruiPada: nowIso,
    },
    kegiatanRumahMaster: [],
    laporanKegiatanRumah: [],
    tickerConfig: createDefaultTickerConfig(nowIso),
    raporSantri: [],
    raporConfig: createDefaultRaporConfig(nowIso),
    auditLogs: [],
  };
}
