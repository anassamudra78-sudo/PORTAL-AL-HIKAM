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
  PerizinanRecord,
  SantriRecord,
  StaffRecord,
  TagihanRecord,
  UserAccount,
} from '../shared/types';

export interface StoredUserRecord extends UserAccount {
  passwordHash: string;
  activationCode: string | null;
  isActivated: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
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
    auditLogs: [],
  };
}
