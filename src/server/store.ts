import crypto from 'node:crypto';
import {
  extractValidPengurusTasks,
  getStaffRanahList,
  getUserRoles,
  type AbsensiRecord,
  type AdminAccountView,
  type AuditLogRecord,
  type DaerahAsramaRecord,
  type HafalanRecord,
  type JadwalHarianItem,
  type JadwalPelajaranItem,
  type JenjangRecord,
  type KamarAsramaRecord,
  type KasRecord,
  type KasSantriRecord,
  type KebijakanRecord,
  type KedisiplinanRecord,
  type KegiatanRumahItem,
  type KelasRecord,
  type KeuanganPrivacyConfig,
  type LaporanKegiatanRumahRecord,
  type LaporanPembelajaranRecord,
  type MataPelajaranRecord,
  type ModeLiburanConfig,
  type NilaiRecord,
  type PengumumanRecord,
  type PerizinanRecord,
  type SantriRecord,
  type StaffRanah,
  type StaffRecord,
  type UserAccount,
  type TagihanRecord,
} from '../shared/types.ts';
import { hashPassword } from './auth.ts';

export interface StoredUserRecord extends UserAccount {
  passwordHash: string;
  activationCode: string | null;
  isActivated: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

const COLLECTION_KEYS = [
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

type CollectionKey = (typeof COLLECTION_KEYS)[number];

const proxiedObjects = new WeakSet<object>();

function createDeepProxy<T>(target: T, onMutate: () => void): T {
  if (target === null || typeof target !== 'object') {
    return target;
  }
  if (proxiedObjects.has(target)) {
    return target;
  }

  const proxy = new Proxy(target as object, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver);
      if (value !== null && typeof value === 'object') {
        return createDeepProxy(value, onMutate);
      }
      return value;
    },
    set(obj, prop, value, receiver) {
      const oldVal = Reflect.get(obj, prop, receiver);
      const result = Reflect.set(obj, prop, value, receiver);
      if (result && oldVal !== value) {
        onMutate();
      }
      return result;
    },
    deleteProperty(obj, prop) {
      const result = Reflect.deleteProperty(obj, prop);
      if (result) {
        onMutate();
      }
      return result;
    },
  });

  proxiedObjects.add(proxy);
  return proxy as T;
}

/**
 * Modular Database Repository Abstraction with Supabase JSONB Persistence.
 * Automatically syncs all 22 collections to public.portal_collections on Supabase
 * whenever SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are configured.
 */
export class PesantrenStore {
  public users: StoredUserRecord[];
  public santri: SantriRecord[];
  public staff: StaffRecord[];
  public perizinan: PerizinanRecord[];
  public hafalan: HafalanRecord[];
  public nilai: NilaiRecord[];
  public absensi: AbsensiRecord[];
  public tagihan: TagihanRecord[];
  public kas: KasRecord[];
  public keuanganConfig: KeuanganPrivacyConfig;
  public kasSantri: KasSantriRecord[];
  public pengumuman: PengumumanRecord[];
  public kebijakan: KebijakanRecord[];
  public kelas: KelasRecord[];
  public daerahAsrama: DaerahAsramaRecord[];
  public kamarAsrama: KamarAsramaRecord[];
  public jenjang: JenjangRecord[];
  public mataPelajaran: MataPelajaranRecord[];
  public laporanPembelajaran: LaporanPembelajaranRecord[];
  public kedisiplinan: KedisiplinanRecord[];
  public jadwalHarian: JadwalHarianItem[];
  public jadwalPelajaran: JadwalPelajaranItem[];
  public modeLiburan: ModeLiburanConfig;
  public kegiatanRumahMaster: KegiatanRumahItem[];
  public laporanKegiatanRumah: LaporanKegiatanRumahRecord[];
  public auditLogs: AuditLogRecord[];
  private claimedPasscodeHash: string | null = null;

  private supabaseUrl: string;
  private supabaseKey: string;
  private dirtyKeys = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private isHydrating = false;

  constructor() {
    this.supabaseUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    this.supabaseKey = (
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SECRET_KEY ||
      ''
    ).trim();

    const envPasscode = (process.env.PORTAL_DEMO_PASSCODE || '').trim();
    const initialHash = envPasscode ? hashPassword(envPasscode) : '';
    if (initialHash) {
      this.claimedPasscodeHash = initialHash;
    }

    this.users = [
      {
        id: 'usr-superadmin-01',
        username: 'superadmin',
        nama: 'Superadmin Sistem Al-Hikam',
        role: 'superadmin',
        jabatan: 'Administrator Induk Sistem',
        unit: 'Pusat Kendali IT & Manajemen Portal',
        kodeIdentitas: 'SA-001',
        passwordHash: initialHash,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: null,
      },
      {
        id: 'usr-pengasuh-01',
        username: 'pengasuh.utama',
        nama: 'KH. Ahmad Fauzan, M.Ag.',
        role: 'dewan_pengasuh',
        jabatan: 'Pengasuh Utama Pesantren',
        unit: 'Dewan Pengasuh',
        kodeIdentitas: 'DP-001',
        passwordHash: initialHash,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: null,
      },
      {
        id: 'usr-pengurus-01',
        username: 'pengurus.keamanan',
        nama: 'Ust. Fajar Ramadhan',
        role: 'pengurus',
        jabatan: 'Koordinator Kesantrian & Keamanan',
        unit: 'Kesekretariatan & Pengurus',
        bidangPengurus: 'Keamanan & Ketertiban',
        pengurusTasks: ['keamanan_gerbang', 'kesantrian_asrama'],
        kodeIdentitas: 'PG-014',
        passwordHash: initialHash,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: null,
      },
      {
        id: 'usr-asatidz-01',
        username: 'ustadz.haris',
        nama: 'Ust. Haris Munandar, Lc.',
        role: 'asatidz',
        jabatan: 'Musyrif Tahfidz & Pengajar Fiqih',
        unit: 'Bidang Pendidikan & Diniyah',
        kodeIdentitas: 'AS-022',
        passwordHash: initialHash,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: null,
      },
      {
        id: 'usr-santri-01',
        username: 'santri.202401018',
        nama: 'Muhammad Farhan Al-Ayyubi',
        role: 'santri',
        jabatan: 'Santri Kelas XI Tahfidz',
        unit: 'Asrama Al-Farabi · Kamar 204',
        kodeIdentitas: '202401018',
        santriId: 'snt-01',
        passwordHash: initialHash,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: null,
      },
      {
        id: 'usr-santri-02',
        username: 'santri.202401024',
        nama: 'Ahmad Zaki Pratama',
        role: 'santri',
        jabatan: 'Santri Kelas XI Tahfidz',
        unit: 'Asrama Al-Farabi · Kamar 205',
        kodeIdentitas: '202401024',
        santriId: 'snt-02',
        passwordHash: '',
        activationCode: 'AKT-SNT-7421',
        isActivated: false,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: null,
      },
      {
        id: 'usr-wali-01',
        username: 'wali.bambang',
        nama: 'Bapak Ir. H. Bambang Hidayat',
        role: 'wali_santri',
        jabatan: 'Wali Santri (Ayah)',
        unit: 'Keluarga Santri · Jakarta Pusat',
        kodeIdentitas: 'WS-2024-018',
        anakIds: ['snt-01', 'snt-05'],
        hubunganWali: 'Ayah',
        passwordHash: initialHash,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: null,
      },
      {
        id: 'usr-wali-01b',
        username: 'wali.rahmawati',
        nama: 'Ibu Dra. Hj. Rahmawati Hidayat',
        role: 'wali_santri',
        jabatan: 'Wali Santri (Ibu)',
        unit: 'Keluarga Santri · Jakarta Pusat',
        kodeIdentitas: 'WS-2024-019',
        anakIds: ['snt-01', 'snt-05'],
        hubunganWali: 'Ibu',
        passwordHash: '',
        activationCode: 'AKT-WLI-8932',
        isActivated: false,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: null,
      },
    ];

    this.kelas = [
      {
        id: 'kls-01',
        namaKelas: 'Halaqah Tahfidz XI-A',
        program: 'Tahfidz Al-Quran',
        ustadzId: 'usr-asatidz-01',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        jadwal: 'Senin–Sabtu · 05.00 & 16.00 WIB',
        ruang: 'Serambi Masjid Al-Hikam',
        kapasitas: 18,
      },
      {
        id: 'kls-02',
        namaKelas: 'Madrasah Diniyah Wustha II',
        program: 'Madrasah Diniyah',
        ustadzId: 'usr-asatidz-01',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        jadwal: 'Senin–Kamis · 19.45–21.15 WIB',
        ruang: 'Gedung Ibnu Sina Lt. 2 · R.203',
        kapasitas: 24,
      },
      {
        id: 'kls-03',
        namaKelas: 'Kajian Kitab Fathul Qarib',
        program: 'Kajian Kitab Kuning',
        ustadzId: 'usr-asatidz-01',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        jadwal: 'Selasa & Jumat · 07.30–09.00 WIB',
        ruang: 'Aula Perpustakaan Al-Hikam',
        kapasitas: 30,
      },
      {
        id: 'kls-04',
        namaKelas: 'Halaqah Tahfidz Putri IX-B',
        program: 'Tahfidz Al-Quran',
        ustadzId: 'stf-04',
        ustadzNama: 'Ustadzah Siti Rahmawati, S.Pd.I',
        jadwal: 'Senin–Sabtu · 05.00 & 16.00 WIB',
        ruang: 'Pendopo Asrama Khadijah',
        kapasitas: 20,
      },
    ];

    this.daerahAsrama = [
      {
        id: 'drh-01',
        namaDaerah: 'Asrama Al-Farabi',
        komplek: 'Putra',
        pembinaDaerah: 'Ust. Fajar Ramadhan',
      },
      {
        id: 'drh-02',
        namaDaerah: 'Asrama Al-Ghazali',
        komplek: 'Putra',
        pembinaDaerah: 'Ust. Salman Al-Farisi',
      },
      {
        id: 'drh-03',
        namaDaerah: 'Asrama Khadijah',
        komplek: 'Putri',
        pembinaDaerah: 'Ustadzah Siti Rahmawati, S.Pd.I',
      },
    ];

    this.kamarAsrama = [
      { id: 'kmr-01', daerahId: 'drh-01', namaDaerah: 'Asrama Al-Farabi', namaKamar: '101', kapasitas: 12 },
      { id: 'kmr-02', daerahId: 'drh-01', namaDaerah: 'Asrama Al-Farabi', namaKamar: '204', kapasitas: 12 },
      { id: 'kmr-03', daerahId: 'drh-01', namaDaerah: 'Asrama Al-Farabi', namaKamar: '205', kapasitas: 12 },
      { id: 'kmr-04', daerahId: 'drh-02', namaDaerah: 'Asrama Al-Ghazali', namaKamar: '108', kapasitas: 14 },
      { id: 'kmr-05', daerahId: 'drh-02', namaDaerah: 'Asrama Al-Ghazali', namaKamar: '112', kapasitas: 14 },
      { id: 'kmr-06', daerahId: 'drh-03', namaDaerah: 'Asrama Khadijah', namaKamar: '302', kapasitas: 12 },
      { id: 'kmr-07', daerahId: 'drh-03', namaDaerah: 'Asrama Khadijah', namaKamar: '305', kapasitas: 12 },
    ];

    this.jenjang = [
      { id: 'jnj-01', namaJenjang: 'Ula / Ibtidaiyah', kode: 'ULA', urutan: 1, aktif: true },
      { id: 'jnj-02', namaJenjang: 'Tsanawiyah / VII', kode: 'MTS-7', urutan: 2, aktif: true },
      { id: 'jnj-03', namaJenjang: 'Tsanawiyah / VIII', kode: 'MTS-8', urutan: 3, aktif: true },
      { id: 'jnj-04', namaJenjang: 'Tsanawiyah / IX', kode: 'MTS-9', urutan: 4, aktif: true },
      { id: 'jnj-05', namaJenjang: 'Aliyah / X', kode: 'MA-10', urutan: 5, aktif: true },
      { id: 'jnj-06', namaJenjang: 'Aliyah / XI', kode: 'MA-11', urutan: 6, aktif: true },
      { id: 'jnj-07', namaJenjang: 'Aliyah / XII', kode: 'MA-12', urutan: 7, aktif: true },
      { id: 'jnj-08', namaJenjang: 'Takhasus Kitab & Tahfidz', kode: 'TKH', urutan: 8, aktif: true },
    ];

    this.mataPelajaran = [
      {
        id: 'mpl-01',
        kode: 'THF-01',
        namaPelajaran: 'Tahfidz Al-Qur’an',
        kitab: 'Mushaf Al-Qur’an Utsmani',
        kkm: 75,
        kategori: 'Tahfidz',
        jenjangNama: 'Semua Jenjang',
        aktif: true,
      },
      {
        id: 'mpl-02',
        kode: 'NHW-01',
        namaPelajaran: 'Nahwu - Jurumiyah',
        kitab: 'Al-Ajurumiyyah / Alfiyah Ibnu Malik',
        kkm: 75,
        kategori: 'Diniyah',
        jenjangNama: 'Tsanawiyah / VIII',
        aktif: true,
      },
      {
        id: 'mpl-03',
        kode: 'FQH-01',
        namaPelajaran: 'Fathul Qorib',
        kitab: 'Fathul Qarib Al-Mujib',
        kkm: 75,
        kategori: 'Kitab Kuning',
        jenjangNama: 'Aliyah / XI',
        aktif: true,
      },
      {
        id: 'mpl-04',
        kode: 'TJW-01',
        namaPelajaran: 'Murajaah & Tahsin Tajwid',
        kitab: 'Tuhfatul Athfal & Jazariyah',
        kkm: 75,
        kategori: 'Tahfidz',
        jenjangNama: 'Tsanawiyah / VII',
        aktif: true,
      },
      {
        id: 'mpl-05',
        kode: 'AKL-01',
        namaPelajaran: 'Ta’limul Muta’allim',
        kitab: 'Ta’limul Muta’allim',
        kkm: 75,
        kategori: 'Kitab Kuning',
        jenjangNama: 'Ula / Ibtidaiyah',
        aktif: true,
      },
      {
        id: 'mpl-06',
        kode: 'HDT-01',
        namaPelajaran: 'Hadits Arba’in Nawawi',
        kitab: 'Al-Arba’in An-Nawawiyah',
        kkm: 75,
        kategori: 'Kitab Kuning',
        jenjangNama: 'Takhasus Kitab & Tahfidz',
        aktif: true,
      },
      {
        id: 'mpl-07',
        kode: 'ARB-01',
        namaPelajaran: 'Bahasa Arab & Muhadatsah',
        kitab: 'Al-Arabiyyah Baina Yadaik',
        kkm: 70,
        kategori: 'Umum',
        jenjangNama: 'Tsanawiyah / IX',
        aktif: true,
      },
    ];

    this.santri = [
      {
        id: 'snt-01',
        nis: '202401018',
        nama: 'Muhammad Farhan Al-Ayyubi',
        jenisKelamin: 'Putra',
        asrama: 'Asrama Al-Farabi',
        kamar: '204',
        jenjang: 'Aliyah / XI',
        kelasId: 'kls-01',
        namaKelas: 'Halaqah Tahfidz XI-A',
        waliId: 'usr-wali-01',
        namaWali: 'Bapak Ir. H. Bambang Hidayat',
        kontakWali: '0812-8400-0118 (Simulasi)',
        status: 'aktif',
        tahunMasuk: 2024,
        qrCodeToken: 'AHK-TOK-7C4E91A2',
        poinKedisiplinan: 96,
        targetJuz: 15,
        capaianJuz: 11,
        kotaAsal: 'Jakarta Pusat',
      },
      {
        id: 'snt-02',
        nis: '202401024',
        nama: 'Ahmad Zaki Pratama',
        jenisKelamin: 'Putra',
        asrama: 'Asrama Al-Farabi',
        kamar: '205',
        jenjang: 'Aliyah / XI',
        kelasId: 'kls-01',
        namaKelas: 'Halaqah Tahfidz XI-A',
        waliId: 'usr-wali-02',
        namaWali: 'Bapak Drs. Hendra Wijaya',
        kontakWali: '0813-7700-0124 (Simulasi)',
        status: 'aktif',
        tahunMasuk: 2024,
        qrCodeToken: 'AHK-TOK-3B8D52F1',
        poinKedisiplinan: 88,
        targetJuz: 15,
        capaianJuz: 9,
        kotaAsal: 'Bekasi',
      },
      {
        id: 'snt-03',
        nis: '202301009',
        nama: 'Sulaiman Rifqi Hakim',
        jenisKelamin: 'Putra',
        asrama: 'Asrama Al-Ghazali',
        kamar: '108',
        jenjang: 'Aliyah / XII',
        kelasId: 'kls-02',
        namaKelas: 'Madrasah Diniyah Wustha II',
        waliId: 'usr-wali-03',
        namaWali: 'Ibu Hj. Nurul Aini',
        kontakWali: '0811-9200-0109 (Simulasi)',
        status: 'aktif',
        tahunMasuk: 2023,
        qrCodeToken: 'AHK-TOK-9E1A64C7',
        poinKedisiplinan: 92,
        targetJuz: 20,
        capaianJuz: 16,
        kotaAsal: 'Depok',
      },
      {
        id: 'snt-04',
        nis: '202501041',
        nama: 'Rayhan Naufal Saputra',
        jenisKelamin: 'Putra',
        asrama: 'Asrama Al-Ghazali',
        kamar: '112',
        jenjang: 'Tsanawiyah / VIII',
        kelasId: 'kls-02',
        namaKelas: 'Madrasah Diniyah Wustha II',
        waliId: 'usr-wali-04',
        namaWali: 'Bapak Agus Salim',
        kontakWali: '0856-8100-0141 (Simulasi)',
        status: 'aktif',
        tahunMasuk: 2025,
        qrCodeToken: 'AHK-TOK-5D2F80B4',
        poinKedisiplinan: 84,
        targetJuz: 10,
        capaianJuz: 4,
        kotaAsal: 'Jakarta Utara',
      },
      {
        id: 'snt-05',
        nis: '202502011',
        nama: 'Aisyah Humaira Hidayat',
        jenisKelamin: 'Putri',
        asrama: 'Asrama Khadijah',
        kamar: '302',
        jenjang: 'Tsanawiyah / IX',
        kelasId: 'kls-04',
        namaKelas: 'Halaqah Tahfidz Putri IX-B',
        waliId: 'usr-wali-01',
        namaWali: 'Bapak Ir. H. Bambang Hidayat',
        kontakWali: '0812-8400-0118 (Simulasi)',
        status: 'aktif',
        tahunMasuk: 2025,
        qrCodeToken: 'AHK-TOK-4A9C13E6',
        poinKedisiplinan: 98,
        targetJuz: 10,
        capaianJuz: 7,
        kotaAsal: 'Jakarta Pusat',
      },
      {
        id: 'snt-06',
        nis: '202402033',
        nama: 'Nadia Salma Khairunnisa',
        jenisKelamin: 'Putri',
        asrama: 'Asrama Khadijah',
        kamar: '305',
        jenjang: 'Aliyah / X',
        kelasId: 'kls-04',
        namaKelas: 'Halaqah Tahfidz Putri IX-B',
        waliId: 'usr-wali-06',
        namaWali: 'Ibu dr. Ratna Dewi',
        kontakWali: '0812-5500-0233 (Simulasi)',
        status: 'aktif',
        tahunMasuk: 2024,
        qrCodeToken: 'AHK-TOK-8F6B27D9',
        poinKedisiplinan: 95,
        targetJuz: 15,
        capaianJuz: 10,
        kotaAsal: 'Tangerang Selatan',
      },
      {
        id: 'snt-07',
        nis: '202601002',
        nama: 'Bintang Maulana Ibrahim',
        jenisKelamin: 'Putra',
        asrama: 'Asrama Al-Farabi',
        kamar: '101',
        jenjang: 'Tsanawiyah / VII',
        kelasId: 'kls-01',
        namaKelas: 'Halaqah Tahfidz XI-A',
        waliId: 'usr-wali-07',
        namaWali: 'Bapak Ridwan Kamiluddin',
        kontakWali: '0817-6200-0002 (Simulasi)',
        status: 'pendaftar_baru',
        tahunMasuk: 2026,
        qrCodeToken: 'AHK-TOK-2C7E45A8',
        poinKedisiplinan: 100,
        targetJuz: 10,
        capaianJuz: 2,
        kotaAsal: 'Bogor',
      },
    ];

    this.staff = [
      {
        id: 'stf-01',
        nip: 'DP-001',
        nama: 'KH. Ahmad Fauzan, M.Ag.',
        kategori: 'pengasuh',
        ranah: 'dewan_pengasuh',
        jabatan: 'Pengasuh Utama',
        bidang: 'Pimpinan & Kebijakan Pesantren',
        statusKehadiran: 'hadir',
        komplek: 'Semua',
        linkedUserId: 'usr-pengasuh-01',
        isActivated: true,
        username: 'pengasuh.utama',
      },
      {
        id: 'stf-02',
        nip: 'DP-002',
        nama: 'Nyai Hj. Halimah Sa’diyah',
        kategori: 'pengasuh',
        ranah: 'dewan_pengasuh',
        jabatan: 'Dewan Pengasuh Putri',
        bidang: 'Pembinaan Asrama Putri',
        statusKehadiran: 'hadir',
        komplek: 'Putri',
        linkedUserId: null,
        isActivated: false,
        username: null,
      },
      {
        id: 'stf-03',
        nip: 'AS-022',
        nama: 'Ust. Haris Munandar, Lc.',
        kategori: 'asatidz',
        ranah: 'asatidz',
        jabatan: 'Musyrif Tahfidz & Pengajar Fiqih',
        bidang: 'Pendidikan & Tahfidz',
        statusKehadiran: 'hadir',
        kelasDiampu: 'Halaqah Tahfidz XI-A, Diniyah Wustha II',
        komplek: 'Semua',
        linkedUserId: 'usr-asatidz-01',
        isActivated: true,
        username: 'ustadz.haris',
      },
      {
        id: 'stf-04',
        nip: 'AS-025',
        nama: 'Ustadzah Siti Rahmawati, S.Pd.I',
        kategori: 'asatidz',
        ranah: 'asatidz',
        jabatan: 'Koordinator Tahfidz Putri',
        bidang: 'Tahfidz Al-Quran Putri',
        statusKehadiran: 'hadir',
        kelasDiampu: 'Halaqah Tahfidz Putri IX-B',
        komplek: 'Putri',
        linkedUserId: null,
        isActivated: false,
        username: null,
      },
      {
        id: 'stf-05',
        nip: 'PG-014',
        nama: 'Ust. Fajar Ramadhan',
        kategori: 'pengurus',
        ranah: 'pengurus',
        jabatan: 'Koordinator Kesantrian & Keamanan',
        bidang: 'Keamanan & Perizinan',
        bidangPengurus: 'Keamanan & Ketertiban',
        pengurusTasks: ['keamanan_gerbang', 'kesantrian_asrama'],
        statusKehadiran: 'hadir',
        komplek: 'Semua',
        linkedUserId: 'usr-pengurus-01',
        isActivated: true,
        username: 'pengurus.keamanan',
      },
      {
        id: 'stf-06',
        nip: 'PG-019',
        nama: 'Sdr. Ilham Syahputra, S.E.',
        kategori: 'pengurus',
        ranah: 'pengurus',
        jabatan: 'Bendahara Utama Pondok',
        bidang: 'Keuangan Syahriah & Kas Utama',
        bidangPengurus: 'Bendahara Utama (Syahriah & Kas Pondok)',
        pengurusTasks: ['keuangan_bendahara'],
        statusKehadiran: 'tugas_luar',
        komplek: 'Semua',
        linkedUserId: null,
        isActivated: false,
        username: null,
      },
      {
        id: 'stf-07',
        nip: 'PG-021',
        nama: 'Ust. Salman Al-Farisi',
        kategori: 'pengurus',
        ranah: 'pengurus',
        jabatan: 'Bendahara Kas Santri',
        bidang: 'Iuran Kas Santri Bulanan',
        bidangPengurus: 'Bendahara Kas Santri',
        pengurusTasks: ['keuangan_bendahara'],
        statusKehadiran: 'hadir',
        komplek: 'Semua',
        linkedUserId: null,
        isActivated: false,
        username: null,
      },
      {
        id: 'stf-08',
        nip: 'PG-025',
        nama: 'Ustadzah Nadira Maulida, S.Pd.',
        kategori: 'pengurus',
        ranah: 'pengurus',
        jabatan: 'Sekretariat & Panitia PSB',
        bidang: 'Kesekretariatan & PSB',
        bidangPengurus: 'Kesekretariatan & PSB',
        pengurusTasks: ['sekretaris_psb'],
        statusKehadiran: 'hadir',
        komplek: 'Putri',
        linkedUserId: null,
        isActivated: false,
        username: null,
      },
    ];

    this.perizinan = [
      {
        id: 'izn-01',
        kodeIzin: 'IZN-2026-0841',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        nisSantri: '202401018',
        asrama: 'Asrama Al-Farabi',
        jenisIzin: 'Izin Pulang',
        tujuan: 'Kediaman Keluarga · Kemayoran, Jakarta Pusat',
        alasan: 'Menghadiri walimatul ursy kakak kandung di Kemayoran',
        penjemput: 'Bapak Ir. H. Bambang Hidayat (Ayah)',
        diajukanOleh: 'Bapak Ir. H. Bambang Hidayat',
        disetujuiOleh: 'Ust. Fajar Ramadhan (PG-014)',
        tanggalPengajuan: '2026-11-28T09:15:00',
        waktuKeluarRencana: '2026-11-29T08:00:00',
        batasKembali: '2026-11-29T17:00:00',
        waktuKeluarAktual: '2026-11-29T08:12:00',
        waktuKembaliAktual: '2026-11-29T16:48:00',
        metodeVerifikasiKeluar: 'qr_code',
        petugasKeluar: 'Ust. Fajar Ramadhan (PG-014)',
        alasanManualKeluar: null,
        metodeVerifikasiKembali: 'qr_code',
        petugasKembali: 'Ust. Fajar Ramadhan (PG-014)',
        alasanManualKembali: null,
        keterlambatanMenit: 0,
        status: 'kembali_tepat_waktu',
        catatanPetugas: 'Kartu santri dipindai normal pada gerbang utama.',
      },
      {
        id: 'izn-02',
        kodeIzin: 'IZN-2026-0842',
        santriId: 'snt-02',
        namaSantri: 'Ahmad Zaki Pratama',
        nisSantri: '202401024',
        asrama: 'Asrama Al-Farabi',
        jenisIzin: 'Izin Berobat',
        tujuan: 'RS Islam Cempaka Putih, Jakarta Pusat',
        alasan: 'Kontrol rutin dokter gigi di RS Islam Cempaka Putih',
        penjemput: 'Bapak Drs. Hendra Wijaya (Ayah)',
        diajukanOleh: 'Ust. Fajar Ramadhan',
        disetujuiOleh: 'Ust. Fajar Ramadhan (PG-014)',
        tanggalPengajuan: '2026-11-29T13:00:00',
        waktuKeluarRencana: '2026-11-30T09:00:00',
        batasKembali: '2026-11-30T15:00:00',
        waktuKeluarAktual: '2026-11-30T09:05:00',
        waktuKembaliAktual: '2026-11-30T15:47:00',
        metodeVerifikasiKeluar: 'qr_code',
        petugasKeluar: 'Ust. Fajar Ramadhan (PG-014)',
        alasanManualKeluar: null,
        metodeVerifikasiKembali: 'manual',
        petugasKembali: 'Petugas Piket Salman Al-Farisi (PG-021)',
        alasanManualKembali: 'Kartu QR santri tertinggal di kendaraan wali saat turun di gerbang.',
        keterlambatanMenit: 47,
        status: 'kembali_terlambat',
        catatanPetugas: 'Wali sudah mengonfirmasi antrean klinik padat. Tercatat keterlambatan 47 menit.',
      },
      {
        id: 'izn-03',
        kodeIzin: 'IZN-2026-0843',
        santriId: 'snt-03',
        namaSantri: 'Sulaiman Rifqi Hakim',
        nisSantri: '202301009',
        asrama: 'Asrama Al-Ghazali',
        jenisIzin: 'Izin Urusan Keluarga',
        tujuan: 'Kantor Imigrasi Jakarta Pusat',
        alasan: 'Pengurusan perpanjangan paspor untuk persiapan lomba MTQ',
        penjemput: 'Ibu Hj. Nurul Aini (Ibu)',
        diajukanOleh: 'Ibu Hj. Nurul Aini',
        disetujuiOleh: 'Ust. Fajar Ramadhan (PG-014)',
        tanggalPengajuan: '2026-11-30T07:30:00',
        waktuKeluarRencana: '2026-11-30T10:00:00',
        batasKembali: '2026-11-30T17:30:00',
        waktuKeluarAktual: '2026-11-30T10:15:00',
        waktuKembaliAktual: null,
        metodeVerifikasiKeluar: 'manual',
        petugasKeluar: 'Ust. Fajar Ramadhan (PG-014)',
        alasanManualKeluar: 'Pemindaian QR terhalang laminasi kartu yang buram; identitas diverifikasi fisik bersama wali.',
        metodeVerifikasiKembali: null,
        petugasKembali: null,
        alasanManualKembali: null,
        keterlambatanMenit: 0,
        status: 'sedang_keluar',
        catatanPetugas: 'Diharapkan kembali sebelum Maghrib.',
      },
      {
        id: 'izn-04',
        kodeIzin: 'IZN-2026-0844',
        santriId: 'snt-05',
        namaSantri: 'Aisyah Humaira Hidayat',
        nisSantri: '202502011',
        asrama: 'Asrama Khadijah',
        jenisIzin: 'Izin Pulang',
        tujuan: 'Kediaman Keluarga · Kemayoran, Jakarta Pusat',
        alasan: 'Kepulangan akhir pekan terjadwal bersama orang tua',
        penjemput: 'Bapak Ir. H. Bambang Hidayat (Ayah)',
        diajukanOleh: 'Bapak Ir. H. Bambang Hidayat',
        disetujuiOleh: null,
        tanggalPengajuan: '2026-11-30T11:20:00',
        waktuKeluarRencana: '2026-12-01T08:00:00',
        batasKembali: '2026-12-02T17:00:00',
        waktuKeluarAktual: null,
        waktuKembaliAktual: null,
        metodeVerifikasiKeluar: null,
        petugasKeluar: null,
        alasanManualKeluar: null,
        metodeVerifikasiKembali: null,
        petugasKembali: null,
        alasanManualKembali: null,
        keterlambatanMenit: 0,
        status: 'menunggu_persetujuan',
        catatanPetugas: null,
      },
      {
        id: 'izn-05',
        kodeIzin: 'IZN-2026-0845',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        nisSantri: '202401018',
        asrama: 'Asrama Al-Farabi',
        jenisIzin: 'Izin Pulang',
        tujuan: 'Rumah Orang Tua · Kemayoran, Jakarta Pusat',
        alasan: 'Pulangan resmi masa liburan akhir semester ganjil bersama orang tua',
        penjemput: 'Bapak Ir. H. Bambang Hidayat (Ayah)',
        diajukanOleh: 'Ust. Fajar Ramadhan',
        disetujuiOleh: 'Ust. Fajar Ramadhan (PG-014)',
        tanggalPengajuan: '2026-11-28T07:45:00',
        waktuKeluarRencana: '2026-11-28T08:30:00',
        batasKembali: '2026-12-06T17:00:00',
        waktuKeluarAktual: '2026-11-28T08:35:00',
        waktuKembaliAktual: null,
        metodeVerifikasiKeluar: 'qr_code',
        petugasKeluar: 'Ust. Fajar Ramadhan (PG-014)',
        alasanManualKeluar: null,
        metodeVerifikasiKembali: null,
        petugasKembali: null,
        alasanManualKembali: null,
        keterlambatanMenit: 0,
        status: 'sedang_keluar',
        catatanPetugas: 'Mengikuti masa liburan resmi ponpes.',
      },
      {
        id: 'izn-06',
        kodeIzin: 'IZN-2026-0846',
        santriId: 'snt-04',
        namaSantri: 'Rayhan Naufal Saputra',
        nisSantri: '202501041',
        asrama: 'Asrama Al-Ghazali',
        jenisIzin: 'Izin Pulang',
        tujuan: 'Kediaman Keluarga · Sunter, Jakarta Utara',
        alasan: 'Menjenguk nenek sakit dan mengurus keperluan keluarga',
        penjemput: 'Bapak Agus Salim (Ayah)',
        diajukanOleh: 'Bapak Agus Salim',
        disetujuiOleh: 'Ust. Fajar Ramadhan (PG-014)',
        tanggalPengajuan: '2026-11-27T14:00:00',
        waktuKeluarRencana: '2026-11-28T09:00:00',
        batasKembali: '2026-11-29T17:00:00',
        waktuKeluarAktual: '2026-11-28T09:12:00',
        waktuKembaliAktual: null,
        metodeVerifikasiKeluar: 'qr_code',
        petugasKeluar: 'Ust. Fajar Ramadhan (PG-014)',
        alasanManualKeluar: null,
        metodeVerifikasiKembali: null,
        petugasKembali: null,
        alasanManualKembali: null,
        keterlambatanMenit: 0,
        status: 'sedang_keluar',
        catatanPetugas: 'Melewati batas kembali terjadwal; pengurus telah menghubungi wali.',
      },
    ];

    this.hafalan = [
      {
        id: 'hfl-01',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        juz: 11,
        surah: 'At-Taubah',
        ayatMulai: 94,
        ayatSelesai: 112,
        tanggal: '2026-11-29',
        jenisSetoran: 'Ziyadah',
        ustadzPenguji: 'Ust. Haris Munandar, Lc.',
        predikat: 'Mumtaz',
        statusVerifikasi: 'terverifikasi',
        catatan: 'Tajwid dan kelancaran sangat baik, makhraj jelas.',
      },
      {
        id: 'hfl-02',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        juz: 10,
        surah: 'Al-Anfal',
        ayatMulai: 41,
        ayatSelesai: 75,
        tanggal: '2026-11-30',
        jenisSetoran: 'Murajaah',
        ustadzPenguji: 'Ust. Haris Munandar, Lc.',
        predikat: 'Menunggu Uji',
        statusVerifikasi: 'menunggu',
        catatan: 'Setoran murajaah persiapan tasmi pekan depan.',
      },
      {
        id: 'hfl-03',
        santriId: 'snt-02',
        namaSantri: 'Ahmad Zaki Pratama',
        juz: 9,
        surah: 'Al-A’raf',
        ayatMulai: 142,
        ayatSelesai: 160,
        tanggal: '2026-11-29',
        jenisSetoran: 'Ziyadah',
        ustadzPenguji: 'Ust. Haris Munandar, Lc.',
        predikat: 'Jayyid Jiddan',
        statusVerifikasi: 'terverifikasi',
        catatan: 'Perlu memperhatikan panjang mad wajib muttasil pada ayat 154.',
      },
      {
        id: 'hfl-04',
        santriId: 'snt-05',
        namaSantri: 'Aisyah Humaira Hidayat',
        juz: 7,
        surah: 'Al-Ma’idah',
        ayatMulai: 83,
        ayatSelesai: 105,
        tanggal: '2026-11-30',
        jenisSetoran: 'Ziyadah',
        ustadzPenguji: 'Ustadzah Siti Rahmawati, S.Pd.I',
        predikat: 'Mumtaz',
        statusVerifikasi: 'terverifikasi',
        catatan: 'Hafalan mutqin, bacaan tenang dan tartil.',
      },
    ];

    this.nilai = [
      {
        id: 'nil-01',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        kelasId: 'kls-01',
        mataPelajaran: 'Tahfidz & Tajwid Al-Qur’an',
        kategori: 'Tahfidz',
        nilaiTugas: 94,
        nilaiUjian: 92,
        nilaiAkhir: 93,
        predikat: 'A',
        semester: 'Ganjil 2026/2027',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        catatan: 'Konsisten menjaga target setoran harian.',
      },
      {
        id: 'nil-02',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        kelasId: 'kls-02',
        mataPelajaran: 'Fiqih Ibadah (Fathul Qarib)',
        kategori: 'Kitab Kuning',
        nilaiTugas: 88,
        nilaiUjian: 90,
        nilaiAkhir: 89,
        predikat: 'A',
        semester: 'Ganjil 2026/2027',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        catatan: 'Aktif dalam musyawarah pembahasan bab thaharah dan shalat.',
      },
      {
        id: 'nil-03',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        kelasId: 'kls-02',
        mataPelajaran: 'Bahasa Arab & Nahwu Shorof',
        kategori: 'Diniyah',
        nilaiTugas: 85,
        nilaiUjian: 86,
        nilaiAkhir: 86,
        predikat: 'B+',
        semester: 'Ganjil 2026/2027',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        catatan: 'Pemahaman i’rab meningkat signifikan bulan ini.',
      },
      {
        id: 'nil-04',
        santriId: 'snt-02',
        namaSantri: 'Ahmad Zaki Pratama',
        kelasId: 'kls-01',
        mataPelajaran: 'Tahfidz & Tajwid Al-Qur’an',
        kategori: 'Tahfidz',
        nilaiTugas: 84,
        nilaiUjian: 82,
        nilaiAkhir: 83,
        predikat: 'B+',
        semester: 'Ganjil 2026/2027',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        catatan: 'Perlu menambah waktu murajaah bakda Subuh.',
      },
      {
        id: 'nil-05',
        santriId: 'snt-05',
        namaSantri: 'Aisyah Humaira Hidayat',
        kelasId: 'kls-04',
        mataPelajaran: 'Tahfidz & Tajwid Al-Qur’an',
        kategori: 'Tahfidz',
        nilaiTugas: 95,
        nilaiUjian: 94,
        nilaiAkhir: 95,
        predikat: 'A',
        semester: 'Ganjil 2026/2027',
        ustadzNama: 'Ustadzah Siti Rahmawati, S.Pd.I',
        catatan: 'Sangat teliti dalam hukum bacaan dan ketepatan ayat.',
      },
    ];

    this.absensi = [
      {
        id: 'abs-01',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        kelasId: 'kls-01',
        namaKelas: 'Halaqah Tahfidz XI-A',
        tanggal: '2026-11-30',
        sesi: 'Halaqah Subuh',
        status: 'hadir',
        keterangan: 'Tepat waktu di shaf depan.',
        dicatatOleh: 'Ust. Haris Munandar, Lc.',
      },
      {
        id: 'abs-02',
        santriId: 'snt-02',
        namaSantri: 'Ahmad Zaki Pratama',
        kelasId: 'kls-01',
        namaKelas: 'Halaqah Tahfidz XI-A',
        tanggal: '2026-11-30',
        sesi: 'Halaqah Subuh',
        status: 'izin',
        keterangan: 'Izin berobat dokter gigi (IZN-2026-0842).',
        dicatatOleh: 'Ust. Haris Munandar, Lc.',
      },
      {
        id: 'abs-03',
        santriId: 'snt-03',
        namaSantri: 'Sulaiman Rifqi Hakim',
        kelasId: 'kls-02',
        namaKelas: 'Madrasah Diniyah Wustha II',
        tanggal: '2026-11-29',
        sesi: 'Diniyah Malam',
        status: 'hadir',
        keterangan: 'Mengikuti kelas penuh.',
        dicatatOleh: 'Ust. Haris Munandar, Lc.',
      },
      {
        id: 'abs-04',
        santriId: 'snt-05',
        namaSantri: 'Aisyah Humaira Hidayat',
        kelasId: 'kls-04',
        namaKelas: 'Halaqah Tahfidz Putri IX-B',
        tanggal: '2026-11-30',
        sesi: 'Halaqah Subuh',
        status: 'hadir',
        keterangan: 'Hadir dan menyetorkan ziyadah.',
        dicatatOleh: 'Ustadzah Siti Rahmawati, S.Pd.I',
      },
    ];

    this.tagihan = [
      {
        id: 'tgh-01',
        kodeTagihan: 'SPP-202611-018',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        nisSantri: '202401018',
        periode: 'November 2026',
        jenisTagihan: 'Syahriah & Konsumsi Asrama',
        nominal: 1650000,
        jatuhTempo: '2026-11-10',
        status: 'lunas',
        tanggalBayar: '2026-11-06',
        metodeBayar: 'Virtual Account BSI (Simulasi)',
        catatan: 'Terverifikasi otomatis bendahara.',
      },
      {
        id: 'tgh-02',
        kodeTagihan: 'SPP-202612-018',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        nisSantri: '202401018',
        periode: 'Desember 2026',
        jenisTagihan: 'Syahriah & Konsumsi Asrama',
        nominal: 1650000,
        jatuhTempo: '2026-12-10',
        status: 'belum_bayar',
        tanggalBayar: null,
        metodeBayar: null,
        catatan: null,
      },
      {
        id: 'tgh-03',
        kodeTagihan: 'SPP-202612-011',
        santriId: 'snt-05',
        namaSantri: 'Aisyah Humaira Hidayat',
        nisSantri: '202502011',
        periode: 'Desember 2026',
        jenisTagihan: 'Syahriah & Konsumsi Asrama',
        nominal: 1650000,
        jatuhTempo: '2026-12-10',
        status: 'menunggu_verifikasi',
        tanggalBayar: '2026-11-30',
        metodeBayar: 'Transfer Bank Syariah (Simulasi)',
        catatan: 'Bukti transfer simulasi #TRF-8821 diunggah wali.',
      },
      {
        id: 'tgh-04',
        kodeTagihan: 'SPP-202611-024',
        santriId: 'snt-02',
        namaSantri: 'Ahmad Zaki Pratama',
        nisSantri: '202401024',
        periode: 'November 2026',
        jenisTagihan: 'Syahriah & Konsumsi Asrama',
        nominal: 1650000,
        jatuhTempo: '2026-11-10',
        status: 'belum_bayar',
        tanggalBayar: null,
        metodeBayar: null,
        catatan: 'Pengingat ke-1 dikirimkan ke wali santri.',
      },
    ];

    this.kas = [
      {
        id: 'kas-01',
        tanggal: '2026-11-25',
        kategori: 'Penerimaan Syahriah',
        jenis: 'pemasukan',
        nominal: 42900000,
        keterangan: 'Rekap pelunasan syahriah santri gelombang II November 2026',
        dicatatOleh: 'Sdr. Ilham Syahputra, S.E.',
      },
      {
        id: 'kas-02',
        tanggal: '2026-11-27',
        kategori: 'Konsumsi Dapur Umum',
        jenis: 'pengeluaran',
        nominal: 18450000,
        keterangan: 'Belanja bahan pangan & logistik dapur santri pekan IV',
        dicatatOleh: 'Sdr. Ilham Syahputra, S.E.',
      },
      {
        id: 'kas-03',
        tanggal: '2026-11-28',
        kategori: 'Pemeliharaan Sarana',
        jenis: 'pengeluaran',
        nominal: 4250000,
        keterangan: 'Perawatan pendingin ruang belajar dan penerangan masjid',
        dicatatOleh: 'Ust. Fajar Ramadhan',
      },
      {
        id: 'kas-04',
        tanggal: '2026-11-29',
        kategori: 'Infaq & Wakaf Pendidikan',
        jenis: 'pemasukan',
        nominal: 12500000,
        keterangan: 'Donasi pengembangan perpustakaan kitab kuning Al-Hikam',
        dicatatOleh: 'Sdr. Ilham Syahputra, S.E.',
      },
    ];

    this.keuanganConfig = {
      tampilkanKasUtamaKePengasuh: false,
      diperbaruiOleh: 'Sdr. Ilham Syahputra, S.E.',
      diperbaruiPada: '2026-12-01T08:00:00',
    };

    const currentPeriodeKas = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
    })
      .format(new Date())
      .slice(0, 7);

    this.kasSantri = [
      {
        id: 'ksn-01',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        nisSantri: '202401018',
        asrama: 'Asrama Al-Farabi',
        periode: currentPeriodeKas,
        nominal: 10000,
        status: 'lunas',
        tanggalSetor: `${currentPeriodeKas}-02`,
        dicatatOleh: 'Ust. Salman Al-Farisi',
        catatan: 'Setor iuran kas santri bulanan',
      },
      {
        id: 'ksn-02',
        santriId: 'snt-02',
        namaSantri: 'Ahmad Zaki Pratama',
        nisSantri: '202401024',
        asrama: 'Asrama Al-Farabi',
        periode: currentPeriodeKas,
        nominal: 10000,
        status: 'belum_bayar',
        tanggalSetor: null,
        dicatatOleh: null,
        catatan: null,
      },
      {
        id: 'ksn-03',
        santriId: 'snt-03',
        namaSantri: 'Sulaiman Rifqi Hakim',
        nisSantri: '202301009',
        asrama: 'Asrama Al-Ghazali',
        periode: currentPeriodeKas,
        nominal: 10000,
        status: 'lunas',
        tanggalSetor: `${currentPeriodeKas}-03`,
        dicatatOleh: 'Ust. Salman Al-Farisi',
        catatan: 'Setor tunai via pengurus kamar',
      },
      {
        id: 'ksn-04',
        santriId: 'snt-04',
        namaSantri: 'Rayhan Naufal Saputra',
        nisSantri: '202501041',
        asrama: 'Asrama Al-Ghazali',
        periode: currentPeriodeKas,
        nominal: 10000,
        status: 'belum_bayar',
        tanggalSetor: null,
        dicatatOleh: null,
        catatan: null,
      },
      {
        id: 'ksn-05',
        santriId: 'snt-05',
        namaSantri: 'Aisyah Humaira Hidayat',
        nisSantri: '202502011',
        asrama: 'Asrama Khadijah',
        periode: currentPeriodeKas,
        nominal: 10000,
        status: 'lunas',
        tanggalSetor: `${currentPeriodeKas}-01`,
        dicatatOleh: 'Ust. Salman Al-Farisi',
        catatan: 'Lunas kas santri putri',
      },
    ];

    this.pengumuman = [
      {
        id: 'pgm-01',
        judul: 'Jadwal Ujian Akhir Semester Diniyah & Tasmi’ Al-Qur’an',
        isi: 'Pelaksanaan ujian lisan dan tulis Madrasah Diniyah dimulai 7 Desember 2026. Seluruh santri diimbau menuntaskan target murajaah bersama musyrif masing-masing.',
        kategori: 'Akademik',
        targetPeran: 'semua',
        penulis: 'Ust. Haris Munandar, Lc.',
        jabatanPenulis: 'Bidang Pendidikan',
        tanggalPublikasi: '2026-11-29',
        prioritas: 'penting',
      },
      {
        id: 'pgm-02',
        judul: 'Penerapan Protokol Perizinan 3 Lapis di Gerbang Utama',
        isi: 'Mulai bulan Desember 2026, seluruh izin keluar dan kembali santri wajib tercatat melalui kartu QR santri atau verifikasi manual petugas piket dengan catatan alasan tertulis. Modul biometrik wajah belum diaktifkan hingga audit privasi & persetujuan wali selesai.',
        kategori: 'Keamanan',
        targetPeran: 'semua',
        penulis: 'Ust. Fajar Ramadhan',
        jabatanPenulis: 'Koordinator Keamanan',
        tanggalPublikasi: '2026-11-28',
        prioritas: 'penting',
      },
      {
        id: 'pgm-03',
        judul: 'Informasi Pembayaran Syahriah Bulan Desember 2026',
        isi: 'Batas waktu pembayaran syahriah bulan Desember adalah tanggal 10 Desember 2026. Wali santri dapat melakukan konfirmasi pembayaran melalui menu Tagihan di Portal Wali Santri.',
        kategori: 'Keuangan',
        targetPeran: ['wali_santri', 'pengurus', 'dewan_pengasuh'],
        penulis: 'Sdr. Ilham Syahputra, S.E.',
        jabatanPenulis: 'Bendahara Pesantren',
        tanggalPublikasi: '2026-11-27',
        prioritas: 'normal',
      },
    ];

    this.kebijakan = [
      {
        id: 'kbj-01',
        nomorSurat: 'SK-DP/AHK/012/2026',
        judul: 'Pedoman Keamanan Perizinan Keluar & Privasi Data Santri',
        bidang: 'Keamanan & Perizinan',
        ringkasan: 'Menetapkan verifikasi kartu QR dan verifikasi manual beridentitas petugas sebagai prosedur operasional. Menangguhkan aktivasi biometrik wajah sungguhan hingga audit enkripsi dan lembar persetujuan wali terpenuhi.',
        status: 'berlaku',
        tanggalEfektif: '2026-11-01',
        disahkanOleh: 'KH. Ahmad Fauzan, M.Ag.',
      },
      {
        id: 'kbj-02',
        nomorSurat: 'SK-DP/AHK/015/2026',
        judul: 'Standar Capaian Tahfidz & Evaluasi Diniyah Semester Ganjil',
        bidang: 'Pendidikan',
        ringkasan: 'Target minimal ziyadah 2 juz per semester untuk program Tahfidz dengan wajib verifikasi murajaah berkala oleh musyrif halaqah.',
        status: 'berlaku',
        tanggalEfektif: '2026-09-15',
        disahkanOleh: 'KH. Ahmad Fauzan, M.Ag.',
      },
      {
        id: 'kbj-03',
        nomorSurat: 'SK-DP/AHK/019/2026',
        judul: 'Rancangan Subsidi Silang Syahriah Santri Berprestasi',
        bidang: 'Keuangan',
        ringkasan: 'Skema keringanan biaya syahriah sebesar 50% bagi santri berprestasi tahfidz 15 juz ke atas dari keluarga pra-sejahtera.',
        status: 'dalam_tinjauan',
        tanggalEfektif: '2027-01-01',
        disahkanOleh: 'Dewan Pengasuh Al-Hikam',
      },
    ];

    this.laporanPembelajaran = [
      {
        id: 'lpr-01',
        kelasId: 'kls-01',
        namaKelas: 'Halaqah Tahfidz XI-A',
        tanggal: '2026-11-29',
        materi: 'Tasmi Juz 10 & Perbaikan Makharijul Huruf Surat At-Taubah',
        jumlahHadir: 17,
        totalSantri: 18,
        kendala: 'Satu santri sedang izin kontrol kesehatan gigi.',
        rekomendasi: 'Jadwalkan sesi pengganti murajaah untuk Ahmad Zaki pada Selasa sore.',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
      },
      {
        id: 'lpr-02',
        kelasId: 'kls-02',
        namaKelas: 'Madrasah Diniyah Wustha II',
        tanggal: '2026-11-28',
        materi: 'Kitab Fathul Qarib — Bab Shalat Jama’ dan Qashar',
        jumlahHadir: 23,
        totalSantri: 24,
        kendala: 'Sebagian santri baru memerlukan pendampingan makna gandul.',
        rekomendasi: 'Bentuk kelompok belajar malam bersama santri senior kamar.',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
      },
    ];

    this.kedisiplinan = [
      {
        id: 'dsp-01',
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        tanggal: '2026-11-26',
        jenis: 'apresiasi',
        kategori: 'Ibadah & Keteladanan',
        poin: 5,
        keterangan: 'Menjadi imam rawatib dan koordinator kebersihan serambi masjid.',
        petugas: 'Ust. Fajar Ramadhan',
      },
      {
        id: 'dsp-02',
        santriId: 'snt-02',
        namaSantri: 'Ahmad Zaki Pratama',
        tanggal: '2026-11-30',
        jenis: 'pelanggaran',
        kategori: 'Keterlambatan Izin',
        poin: -5,
        keterangan: 'Kembali dari izin berobat terlambat 47 menit dari batas waktu 15.00 WIB.',
        petugas: 'Petugas Piket Salman Al-Farisi',
      },
      {
        id: 'dsp-03',
        santriId: 'snt-05',
        namaSantri: 'Aisyah Humaira Hidayat',
        tanggal: '2026-11-28',
        jenis: 'apresiasi',
        kategori: 'Prestasi Tahfidz',
        poin: 10,
        keterangan: 'Lulus ujian tasmi 5 juz sekali duduk dengan predikat Mumtaz.',
        petugas: 'Ustadzah Siti Rahmawati, S.Pd.I',
      },
    ];

    this.jadwalHarian = [
      {
        id: 'jdw-01',
        waktuMulai: '03:45',
        waktuSelesai: '04:30',
        kegiatan: 'Qiyamul Lail, Dzikir Pagi & Persiapan Subuh',
        bagian: 'Pagi',
        lokasi: 'Masjid Jami’ Al-Hikam',
        penanggungJawab: 'Bagian Ubudiyah',
      },
      {
        id: 'jdw-02',
        waktuMulai: '04:30',
        waktuSelesai: '06:00',
        kegiatan: 'Shalat Subuh Berjamaah & Halaqah Tahfidz Pagi',
        bagian: 'Pagi',
        lokasi: 'Serambi Masjid & Pendopo',
        penanggungJawab: 'Ust. Haris Munandar, Lc.',
      },
      {
        id: 'jdw-03',
        waktuMulai: '07:30',
        waktuSelesai: '12:00',
        kegiatan: 'Pembelajaran Formal & Kajian Kitab Kuning',
        bagian: 'Pagi',
        lokasi: 'Gedung Ibnu Sina & Perpustakaan',
        penanggungJawab: 'Bidang Pendidikan',
      },
      {
        id: 'jdw-04',
        waktuMulai: '12:00',
        waktuSelesai: '14:30',
        kegiatan: 'Shalat Dzuhur Berjamaah, Makan Siang & Qailulah',
        bagian: 'Siang',
        lokasi: 'Masjid & Asrama Masing-Masing',
        penanggungJawab: 'Pengurus Asrama',
      },
      {
        id: 'jdw-05',
        waktuMulai: '15:30',
        waktuSelesai: '17:15',
        kegiatan: 'Shalat Ashar, Setoran Murajaah & Ekstrakurikuler Bahasa',
        bagian: 'Sore',
        lokasi: 'Serambi Masjid & Lapangan',
        penanggungJawab: 'Musyrif Halaqah',
      },
      {
        id: 'jdw-06',
        waktuMulai: '18:00',
        waktuSelesai: '21:15',
        kegiatan: 'Shalat Maghrib, Tadarus, Isya & Madrasah Diniyah Malam',
        bagian: 'Malam',
        lokasi: 'Masjid & Gedung Ibnu Sina',
        penanggungJawab: 'Asatidz Diniyah',
      },
      {
        id: 'jdw-07',
        waktuMulai: '21:15',
        waktuSelesai: '22:00',
        kegiatan: 'Mutholaah Mandiri, Apel Kamar & Istirahat Malam',
        bagian: 'Malam',
        lokasi: 'Asrama Putra & Putri',
        penanggungJawab: 'Keamanan & Pengurus Kamar',
      },
    ];

    const todayJkt = this.getJakartaTodayDate();
    const yesterdayDate = new Date(Date.now() - 86400000);
    const yesterdayJkt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
    }).format(yesterdayDate);

    const startLiburan = yesterdayJkt < '2026-11-28' ? yesterdayJkt : '2026-11-28';
    const endDateObj = new Date(Date.now() + 6 * 86400000);
    const endLiburan = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
    }).format(endDateObj);

    this.modeLiburan = {
      id: 'lib-2026-ganjil',
      aktif: true,
      namaPeriode: 'Masa Liburan & Pulangan Resmi Akhir Semester Ganjil 2026/2027',
      tanggalMulai: startLiburan,
      tanggalBerakhir: endLiburan,
      kelompokTipe: 'semua_aktif',
      asramaTarget: null,
      santriIdsPilihan: [],
      targetHarianPersen: 80,
      catatanKebijakan:
        'Berlaku khusus pada masa liburan/pulangan resmi ponpes. Tidak berlaku untuk izin keluar biasa, izin berobat, atau izin pulang singkat.',
      diperbaruiOleh: 'Ust. Fajar Ramadhan',
      diperbaruiPada: `${todayJkt}T07:00:00`,
    };

    this.kegiatanRumahMaster = [
      {
        id: 'kgr-01',
        nama: 'Salat Subuh',
        jadwalWaktu: '04:30 – 05:15 WIB',
        target: 'Berjamaah di masjid atau bersama keluarga',
        kategori: 'Ibadah Wajib',
        wajib: true,
        urutan: 1,
      },
      {
        id: 'kgr-02',
        nama: "Membaca Al-Qur'an",
        jadwalWaktu: '05:15 – 06:00 WIB',
        target: 'Minimal 1 juz atau 2 halaman murajaah',
        kategori: 'Al-Quran',
        wajib: true,
        urutan: 2,
      },
      {
        id: 'kgr-03',
        nama: 'Salat Duha',
        jadwalWaktu: '08:00 – 09:30 WIB',
        target: 'Minimal 2–4 rakaat',
        kategori: 'Ibadah Sunnah',
        wajib: false,
        urutan: 3,
      },
      {
        id: 'kgr-04',
        nama: 'Salat Zuhur',
        jadwalWaktu: '12:00 – 13:00 WIB',
        target: 'Tepat waktu dan berjamaah',
        kategori: 'Ibadah Wajib',
        wajib: true,
        urutan: 4,
      },
      {
        id: 'kgr-05',
        nama: 'Salat Asar',
        jadwalWaktu: '15:15 – 16:00 WIB',
        target: 'Tepat waktu dan dzikir petang',
        kategori: 'Ibadah Wajib',
        wajib: true,
        urutan: 5,
      },
      {
        id: 'kgr-06',
        nama: 'Salat Magrib',
        jadwalWaktu: '18:00 – 18:45 WIB',
        target: 'Berjamaah di masjid atau rumah',
        kategori: 'Ibadah Wajib',
        wajib: true,
        urutan: 6,
      },
      {
        id: 'kgr-07',
        nama: 'Membaca Yasin malam Jumat',
        jadwalWaktu: '18:45 – 19:15 WIB',
        target: 'Khusus malam Jumat / wirid bakda Magrib',
        kategori: 'Al-Quran',
        wajib: false,
        urutan: 7,
      },
      {
        id: 'kgr-08',
        nama: 'Salat Isya',
        jadwalWaktu: '19:15 – 20:00 WIB',
        target: 'Tepat waktu dan berjamaah',
        kategori: 'Ibadah Wajib',
        wajib: true,
        urutan: 8,
      },
      {
        id: 'kgr-09',
        nama: 'Mengaji dan belajar',
        jadwalWaktu: '20:00 – 21:15 WIB',
        target: 'Murajaah kitab diniyah & hafalan',
        kategori: 'Belajar',
        wajib: true,
        urutan: 9,
      },
    ];

    this.laporanKegiatanRumah = [
      {
        id: 'lkr-01',
        periodeLiburanId: this.modeLiburan.id,
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        tanggal: todayJkt,
        kegiatanId: 'kgr-01',
        namaKegiatan: 'Salat Subuh',
        status: 'sudah',
        waktuPengisian: `${todayJkt}T05:04:00`,
        catatan: 'Berjamaah di musholla dekat rumah.',
      },
      {
        id: 'lkr-02',
        periodeLiburanId: this.modeLiburan.id,
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        tanggal: todayJkt,
        kegiatanId: 'kgr-02',
        namaKegiatan: "Membaca Al-Qur'an",
        status: 'sudah',
        waktuPengisian: `${todayJkt}T05:45:00`,
        catatan: 'Murajaah Juz 11 bersama ayah.',
      },
      {
        id: 'lkr-03',
        periodeLiburanId: this.modeLiburan.id,
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        tanggal: todayJkt,
        kegiatanId: 'kgr-03',
        namaKegiatan: 'Salat Duha',
        status: 'sudah',
        waktuPengisian: `${todayJkt}T08:30:00`,
        catatan: null,
      },
      {
        id: 'lkr-04',
        periodeLiburanId: this.modeLiburan.id,
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        tanggal: todayJkt,
        kegiatanId: 'kgr-04',
        namaKegiatan: 'Salat Zuhur',
        status: 'sudah',
        waktuPengisian: `${todayJkt}T12:25:00`,
        catatan: null,
      },
      {
        id: 'lkr-05',
        periodeLiburanId: this.modeLiburan.id,
        santriId: 'snt-01',
        namaSantri: 'Muhammad Farhan Al-Ayyubi',
        tanggal: todayJkt,
        kegiatanId: 'kgr-05',
        namaKegiatan: 'Salat Asar',
        status: 'sudah',
        waktuPengisian: `${todayJkt}T15:35:00`,
        catatan: null,
      },
      ...['kgr-01', 'kgr-02', 'kgr-03', 'kgr-04', 'kgr-05', 'kgr-06', 'kgr-08', 'kgr-09'].map(
        (kId, idx) => {
          const item = this.kegiatanRumahMaster.find((k) => k.id === kId)!;
          return {
            id: `lkr-y1-${idx}`,
            periodeLiburanId: this.modeLiburan.id,
            santriId: 'snt-01',
            namaSantri: 'Muhammad Farhan Al-Ayyubi',
            tanggal: yesterdayJkt,
            kegiatanId: kId,
            namaKegiatan: item.nama,
            status: 'sudah' as const,
            waktuPengisian: `${yesterdayJkt}T20:40:00`,
            catatan: null,
          };
        }
      ),
      ...['kgr-01', 'kgr-02', 'kgr-03', 'kgr-04', 'kgr-05', 'kgr-06', 'kgr-08', 'kgr-09'].map(
        (kId, idx) => {
          const item = this.kegiatanRumahMaster.find((k) => k.id === kId)!;
          return {
            id: `lkr-s5-${idx}`,
            periodeLiburanId: this.modeLiburan.id,
            santriId: 'snt-05',
            namaSantri: 'Aisyah Humaira Hidayat',
            tanggal: todayJkt,
            kegiatanId: kId,
            namaKegiatan: item.nama,
            status: 'sudah' as const,
            waktuPengisian: `${todayJkt}T20:15:00`,
            catatan: null,
          };
        }
      ),
      ...['kgr-01', 'kgr-02', 'kgr-04', 'kgr-05', 'kgr-06', 'kgr-08'].map((kId, idx) => {
        const item = this.kegiatanRumahMaster.find((k) => k.id === kId)!;
        return {
          id: `lkr-s3-${idx}`,
          periodeLiburanId: this.modeLiburan.id,
          santriId: 'snt-03',
          namaSantri: 'Sulaiman Rifqi Hakim',
          tanggal: todayJkt,
          kegiatanId: kId,
          namaKegiatan: item.nama,
          status: 'sudah' as const,
          waktuPengisian: `${todayJkt}T19:45:00`,
          catatan: null,
        };
      }),
      ...['kgr-01', 'kgr-04', 'kgr-05', 'kgr-06'].map((kId, idx) => {
        const item = this.kegiatanRumahMaster.find((k) => k.id === kId)!;
        return {
          id: `lkr-s2-${idx}`,
          periodeLiburanId: this.modeLiburan.id,
          santriId: 'snt-02',
          namaSantri: 'Ahmad Zaki Pratama',
          tanggal: todayJkt,
          kegiatanId: kId,
          namaKegiatan: item.nama,
          status: 'sudah' as const,
          waktuPengisian: `${todayJkt}T18:30:00`,
          catatan: null,
        };
      }),
      ...['kgr-01', 'kgr-02', 'kgr-03', 'kgr-04', 'kgr-05', 'kgr-06', 'kgr-09'].map((kId, idx) => {
        const item = this.kegiatanRumahMaster.find((k) => k.id === kId)!;
        return {
          id: `lkr-s6-${idx}`,
          periodeLiburanId: this.modeLiburan.id,
          santriId: 'snt-06',
          namaSantri: 'Nadia Salma Khairunnisa',
          tanggal: todayJkt,
          kegiatanId: kId,
          namaKegiatan: item.nama,
          status: 'sudah' as const,
          waktuPengisian: `${todayJkt}T20:22:00`,
          catatan: null,
        };
      }),
      ...['kgr-01', 'kgr-04', 'kgr-06'].map((kId, idx) => {
        const item = this.kegiatanRumahMaster.find((k) => k.id === kId)!;
        return {
          id: `lkr-s4-${idx}`,
          periodeLiburanId: this.modeLiburan.id,
          santriId: 'snt-04',
          namaSantri: 'Rayhan Naufal Saputra',
          tanggal: yesterdayJkt,
          kegiatanId: kId,
          namaKegiatan: item.nama,
          status: 'sudah' as const,
          waktuPengisian: `${yesterdayJkt}T19:10:00`,
          catatan: null,
        };
      }),
    ];

    this.jadwalPelajaran = [
      {
        id: 'jpl-01',
        hari: 'Senin',
        waktu: '05.00 – 06.15 WIB',
        mataPelajaran: 'Tahfidz & Ziyadah Al-Qur’an',
        kitab: 'Mushaf Al-Qur’an Utsmani',
        kelasId: 'kls-01',
        namaKelas: 'Halaqah Tahfidz XI-A',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        ruang: 'Serambi Masjid Al-Hikam',
        kategori: 'Tahfidz',
      },
      {
        id: 'jpl-02',
        hari: 'Senin',
        waktu: '19.45 – 21.15 WIB',
        mataPelajaran: 'Nahwu & Shorof Lanjutan',
        kitab: 'Alfiyah Ibnu Malik / Jurumiyah',
        kelasId: 'kls-02',
        namaKelas: 'Madrasah Diniyah Wustha II',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        ruang: 'Gedung Ibnu Sina Lt. 2 · R.203',
        kategori: 'Diniyah',
      },
      {
        id: 'jpl-03',
        hari: 'Selasa',
        waktu: '07.30 – 09.00 WIB',
        mataPelajaran: 'Fiqih Ibadah & Muamalah',
        kitab: 'Fathul Qarib Al-Mujib',
        kelasId: 'kls-03',
        namaKelas: 'Kajian Kitab Fathul Qarib',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        ruang: 'Aula Perpustakaan Al-Hikam',
        kategori: 'Kitab Kuning',
      },
      {
        id: 'jpl-04',
        hari: 'Rabu',
        waktu: '16.00 – 17.15 WIB',
        mataPelajaran: 'Murajaah & Tahsin Tajwid',
        kitab: 'Tuhfatul Athfal & Jazariyah',
        kelasId: 'kls-01',
        namaKelas: 'Halaqah Tahfidz XI-A',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        ruang: 'Serambi Masjid Al-Hikam',
        kategori: 'Tahfidz',
      },
      {
        id: 'jpl-05',
        hari: 'Kamis',
        waktu: '19.45 – 21.15 WIB',
        mataPelajaran: 'Akhlak & Adab Penuntut Ilmu',
        kitab: 'Ta’limul Muta’allim',
        kelasId: 'kls-02',
        namaKelas: 'Madrasah Diniyah Wustha II',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        ruang: 'Gedung Ibnu Sina Lt. 2 · R.203',
        kategori: 'Kitab Kuning',
      },
      {
        id: 'jpl-06',
        hari: 'Jumat',
        waktu: '07.30 – 09.00 WIB',
        mataPelajaran: 'Kajian Hadits Arba’in & Fathul Qarib',
        kitab: 'Al-Arba’in An-Nawawiyah',
        kelasId: 'kls-03',
        namaKelas: 'Kajian Kitab Fathul Qarib',
        ustadzNama: 'Ust. Haris Munandar, Lc.',
        ruang: 'Aula Perpustakaan Al-Hikam',
        kategori: 'Kitab Kuning',
      },
      {
        id: 'jpl-07',
        hari: 'Sabtu',
        waktu: '08.00 – 10.00 WIB',
        mataPelajaran: 'Bahasa Arab & Muhadatsah',
        kitab: 'Al-Arabiyyah Baina Yadaik',
        kelasId: 'kls-04',
        namaKelas: 'Halaqah Tahfidz Putri IX-B',
        ustadzNama: 'Ustadzah Siti Rahmawati, S.Pd.I',
        ruang: 'Pendopo Asrama Khadijah',
        kategori: 'Umum',
      },
    ];

    this.auditLogs = [
      {
        id: 'aud-01',
        waktu: this.getJakartaNowIso(),
        aksi: 'INISIALISASI_SISTEM',
        kategori: 'Autentikasi',
        aktorId: 'sistem',
        aktorNama: 'Sistem Keamanan PORTAL AL-HIKAM',
        aktorRole: 'sistem',
        target: '5 Portal Hak Akses',
        detail: 'Proteksi role-based access control, rate limiter login, dan audit log aktif.',
        status: 'berhasil',
      },
      {
        id: 'aud-02',
        waktu: '2026-11-30T10:15:00',
        aksi: 'VERIFIKASI_MANUAL_KELUAR',
        kategori: 'Perizinan',
        aktorId: 'usr-pengurus-01',
        aktorNama: 'Ust. Fajar Ramadhan',
        aktorRole: 'pengurus',
        target: 'IZN-2026-0843 · Sulaiman Rifqi Hakim',
        detail: 'Check-out manual oleh PG-014 karena laminasi kartu QR buram.',
        status: 'peringatan',
      },
    ];

    this.setupReactiveCollections();
  }

  private isSupabaseEnabled(): boolean {
    return Boolean(this.supabaseUrl && this.supabaseKey);
  }

  private getSupabaseHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      apikey: this.supabaseKey,
      'Content-Type': 'application/json',
      ...extra,
    };
    if (this.supabaseKey.startsWith('eyJ')) {
      headers['Authorization'] = `Bearer ${this.supabaseKey}`;
    }
    return headers;
  }

  private setupReactiveCollections(): void {
    for (const key of COLLECTION_KEYS) {
      let current = createDeepProxy(this[key], () => this.markDirty(key));
      Object.defineProperty(this, key, {
        configurable: true,
        enumerable: true,
        get: () => current,
        set: (newVal) => {
          current = createDeepProxy(newVal, () => this.markDirty(key));
          this.markDirty(key);
        },
      });
    }
  }

  private markDirty(key: string): void {
    if (this.isHydrating || !this.isSupabaseEnabled()) {
      return;
    }
    this.dirtyKeys.add(key);
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      void this.flushNow();
    }, 400);
  }

  public async init(): Promise<void> {
    if (!this.isSupabaseEnabled()) {
      console.warn(
        '[Supabase] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diatur — berjalan dalam mode memori lokal.'
      );
      return;
    }

    try {
      const res = await fetch(
        `${this.supabaseUrl}/rest/v1/portal_collections?select=key,data`,
        {
          method: 'GET',
          headers: this.getSupabaseHeaders(),
        }
      );

      if (!res.ok) {
        const errText = await res.text();
        console.error(`[Supabase] Gagal membaca data awal (${res.status}):`, errText);
        return;
      }

      const rows = (await res.json()) as Array<{ key: string; data: unknown }>;
      if (!Array.isArray(rows) || rows.length === 0) {
        console.log('[Supabase] Database kosong — menyimpan struktur awal ke Supabase...');
        for (const key of COLLECTION_KEYS) {
          this.dirtyKeys.add(key);
        }
        this.dirtyKeys.add('system_meta');
        await this.flushNow();
        console.log('[Supabase] Sinkronisasi awal selesai (22 modul aktif).');
        return;
      }

      this.isHydrating = true;
      try {
        for (const row of rows) {
          if (row.key === 'system_meta' && row.data && typeof row.data === 'object') {
            const meta = row.data as { claimedPasscodeHash?: string | null };
            if (meta.claimedPasscodeHash && !this.claimedPasscodeHash) {
              this.claimedPasscodeHash = meta.claimedPasscodeHash;
            }
          } else if ((COLLECTION_KEYS as readonly string[]).includes(row.key)) {
            (this as unknown as Record<string, unknown>)[row.key] = row.data;
          }
        }
      } finally {
        this.isHydrating = false;
      }
      this.ensureSuperadminExists();
      console.log(`[Supabase] Berhasil memuat ${rows.length} koleksi data dari portal-alhikam.`);
    } catch (err) {
      console.error('[Supabase] Terjadi kesalahan koneksi saat init:', err);
    }
  }

  /**
   * Menjaga ukuran dokumen JSONB di Supabase PostgreSQL (batas 500 MB) tetap ringkas
   * dengan memangkas log historis lama tanpa menghapus transaksi/izin yang masih aktif.
   */
  private pruneCollectionsForStorageQuota(): void {
    const nowMs = Date.now();
    const daysToMs = (d: number) => d * 86_400_000;

    // 1. Audit Logs: pertahankan 200 log terbaru
    if (Array.isArray(this.auditLogs) && this.auditLogs.length > 200) {
      this.auditLogs.length = 200;
      this.dirtyKeys.add('auditLogs');
    }

    // 2. Laporan Kegiatan Liburan: pertahankan 90 hari terakhir
    if (Array.isArray(this.laporanKegiatanRumah) && this.laporanKegiatanRumah.length > 0) {
      const cutoffLiburan = new Date(nowMs - daysToMs(90)).toISOString().slice(0, 10);
      const prunedLiburan = this.laporanKegiatanRumah.filter((r) => r.tanggal >= cutoffLiburan);
      if (prunedLiburan.length !== this.laporanKegiatanRumah.length) {
        this.laporanKegiatanRumah = prunedLiburan;
        this.dirtyKeys.add('laporanKegiatanRumah');
      }
    }

    // 3. Absensi Harian: pertahankan 365 hari terakhir (1 tahun ajaran)
    if (Array.isArray(this.absensi) && this.absensi.length > 0) {
      const cutoffAbsensi = new Date(nowMs - daysToMs(365)).toISOString().slice(0, 10);
      const prunedAbsensi = this.absensi.filter((a) => a.tanggal >= cutoffAbsensi);
      if (prunedAbsensi.length !== this.absensi.length) {
        this.absensi = prunedAbsensi;
        this.dirtyKeys.add('absensi');
      }
    }

    // 4. Riwayat Perizinan: pertahankan semua yang masih aktif + maksimal 500 arsip selesai terbaru
    if (Array.isArray(this.perizinan) && this.perizinan.length > 500) {
      const aktif = this.perizinan.filter(
        (p) => p.status === 'menunggu_persetujuan' || p.status === 'sedang_keluar'
      );
      const arsip = this.perizinan
        .filter((p) => p.status !== 'menunggu_persetujuan' && p.status !== 'sedang_keluar')
        .slice(0, Math.max(0, 500 - aktif.length));
      this.perizinan = [...aktif, ...arsip];
      this.dirtyKeys.add('perizinan');
    }
  }

  public async flushNow(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.isSupabaseEnabled() || this.dirtyKeys.size === 0) {
      return;
    }

    this.pruneCollectionsForStorageQuota();
    const keysToFlush = Array.from(this.dirtyKeys);
    this.dirtyKeys.clear();

    const nowIso = new Date().toISOString();
    const payload = keysToFlush.map((key) => ({
      key,
      data:
        key === 'system_meta'
          ? { claimedPasscodeHash: this.claimedPasscodeHash }
          : (this as unknown as Record<string, unknown>)[key],
      updated_at: nowIso,
    }));

    try {
      const res = await fetch(
        `${this.supabaseUrl}/rest/v1/portal_collections?on_conflict=key`,
        {
          method: 'POST',
          headers: this.getSupabaseHeaders({
            Prefer: 'resolution=merge-duplicates,return=minimal',
          }),
          body: JSON.stringify(payload),
        }
      );

      if (!res.ok) {
        const errText = await res.text();
        console.error(`[Supabase] Gagal menyimpan perubahan (${res.status}):`, errText);
        for (const k of keysToFlush) {
          this.dirtyKeys.add(k);
        }
      }
    } catch (err) {
      console.error('[Supabase] Gagal menghubungi server saat simpan:', err);
      for (const k of keysToFlush) {
        this.dirtyKeys.add(k);
      }
    }
  }

  public getJakartaTodayDate(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
    }).format(new Date());
  }

  public getJakartaNowIso(): string {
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

  public getEvaluatedModeLiburan(): ModeLiburanConfig {
    const today = this.getJakartaTodayDate();
    let autoDisabled = false;

    if (this.modeLiburan.aktif && today > this.modeLiburan.tanggalBerakhir) {
      this.modeLiburan.aktif = false;
      autoDisabled = true;
    }

    const activeSantri = this.santri.filter((s) => s.status === 'aktif');
    let peserta: SantriRecord[] = [];
    switch (this.modeLiburan.kelompokTipe) {
      case 'semua_aktif':
        peserta = activeSantri;
        break;
      case 'putra':
        peserta = activeSantri.filter((s) => s.jenisKelamin === 'Putra');
        break;
      case 'putri':
        peserta = activeSantri.filter((s) => s.jenisKelamin === 'Putri');
        break;
      case 'asrama':
        peserta = activeSantri.filter(
          (s) => s.asrama === this.modeLiburan.asramaTarget
        );
        break;
      case 'pilihan':
        peserta = activeSantri.filter((s) =>
          this.modeLiburan.santriIdsPilihan.includes(s.id)
        );
        break;
    }

    let statusEfektif: ModeLiburanConfig['statusEfektif'] = 'nonaktif';
    if (autoDisabled || today > this.modeLiburan.tanggalBerakhir) {
      statusEfektif = 'berakhir';
    } else if (this.modeLiburan.aktif) {
      statusEfektif = today < this.modeLiburan.tanggalMulai ? 'terjadwal' : 'aktif';
    }

    return {
      ...this.modeLiburan,
      statusEfektif,
      autoNonaktifKarenaBerakhir: autoDisabled || today > this.modeLiburan.tanggalBerakhir,
      pesertaSantriIds: peserta.map((s) => s.id),
    };
  }

  public toPublicUser(u: StoredUserRecord): UserAccount {
    const {
      passwordHash: _omittedHash,
      activationCode: _omittedCode,
      mustChangePassword: _omittedMust,
      lastLoginAt: _omittedLast,
      ...publicUser
    } = u;
    let roles = getUserRoles(publicUser);
    let pengurusTasks = extractValidPengurusTasks(publicUser.pengurusTasks);
    if (
      roles.some((r) => r === 'dewan_pengasuh' || r === 'pengurus' || r === 'asatidz') &&
      ((!Array.isArray(publicUser.roles) || publicUser.roles.length === 0) ||
        pengurusTasks.length === 0)
    ) {
      const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
      const matchedStaff = this.staff.find(
        (st) =>
          st.linkedUserId === publicUser.id ||
          normalizeId(st.nip) === normalizeId(publicUser.kodeIdentitas)
      );
      if (matchedStaff) {
        if (!Array.isArray(publicUser.roles) || publicUser.roles.length === 0) {
          roles = getStaffRanahList(matchedStaff);
        }
        if (pengurusTasks.length === 0) {
          pengurusTasks = extractValidPengurusTasks(matchedStaff.pengurusTasks);
        }
      }
    }
    const linkedSantriFoto =
      !publicUser.fotoUrl && publicUser.role === 'santri' && publicUser.santriId
        ? this.santri.find((s) => s.id === publicUser.santriId)?.fotoUrl
        : undefined;
    const resolvedFotoUrl = publicUser.fotoUrl || linkedSantriFoto || undefined;
    const kitabDiampuIds = Array.isArray(publicUser.kitabDiampuIds)
      ? publicUser.kitabDiampuIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
      : undefined;
    return {
      ...publicUser,
      roles,
      ...(resolvedFotoUrl ? { fotoUrl: resolvedFotoUrl } : { fotoUrl: undefined }),
      ...(kitabDiampuIds && kitabDiampuIds.length > 0 ? { kitabDiampuIds } : {}),
      ...(pengurusTasks.length > 0 ? { pengurusTasks } : {}),
    };
  }

  public toAdminAccountView(u: StoredUserRecord): AdminAccountView {
    const santriRef = u.santriId ? this.santri.find((s) => s.id === u.santriId) : undefined;
    const anakNames = (u.anakIds ?? [])
      .map((id) => this.santri.find((s) => s.id === id))
      .filter((s): s is SantriRecord => Boolean(s))
      .map((s) => `${s.nama} (${s.nis})`);

    return {
      ...this.toPublicUser(u),
      nisTerkait: santriRef?.nis ?? null,
      namaAnakTerkait: anakNames,
      activationCode: u.activationCode,
      mustChangePassword: u.mustChangePassword,
      lastLoginAt: u.lastLoginAt,
    };
  }

  public generateActivationCode(prefix: 'SNT' | 'WLI' | 'STF'): string {
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    return `AKT-${prefix}-${rand}`;
  }

  public generateOpaqueQrToken(): string {
    return `AHK-TOK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  }

  public addAuditLog(entry: Omit<AuditLogRecord, 'id' | 'waktu'>): AuditLogRecord {
    const log: AuditLogRecord = {
      id: `aud-${crypto.randomBytes(4).toString('hex')}`,
      waktu: this.getJakartaNowIso(),
      ...entry,
    };
    this.auditLogs.unshift(log);
    if (this.auditLogs.length > 200) {
      this.auditLogs.length = 200;
    }
    return log;
  }

  public findUserById(id: string): UserAccount | undefined {
    const found = this.users.find((u) => u.id === id);
    return found ? this.toPublicUser(found) : undefined;
  }

  public findStoredUserByUsername(username: string): StoredUserRecord | undefined {
    const clean = username.trim().toLowerCase();
    return this.users.find((u) => u.username.toLowerCase() === clean);
  }

  public ensureSuperadminExists(): void {
    if (this.users.some((u) => u.role === 'superadmin')) {
      return;
    }
    const envPasscode = (process.env.PORTAL_DEMO_PASSCODE || '').trim();
    const fallbackHash = envPasscode ? hashPassword(envPasscode) : this.claimedPasscodeHash || '';
    this.users.unshift({
      id: 'usr-superadmin-01',
      username: 'superadmin',
      nama: 'Superadmin Sistem Al-Hikam',
      role: 'superadmin',
      jabatan: 'Administrator Induk Sistem',
      unit: 'Pusat Kendali IT & Manajemen Portal',
      kodeIdentitas: 'SA-001',
      passwordHash: fallbackHash,
      activationCode: null,
      isActivated: true,
      isActive: true,
      mustChangePassword: false,
      lastLoginAt: null,
    });
    this.markDirty('users');
  }

  public findStoredStaffUser(kodeIdentitas: string, username: string): StoredUserRecord | undefined {
    const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
    const cleanId = normalizeId(kodeIdentitas);
    const cleanUser = username.trim().toLowerCase();
    const staffRoles: UserAccount['role'][] = [
      'superadmin',
      'dewan_pengasuh',
      'pengurus',
      'asatidz',
    ];
    return this.users.find(
      (u) =>
        getUserRoles(u).some((r) => staffRoles.includes(r)) &&
        normalizeId(u.kodeIdentitas) === cleanId &&
        u.username.toLowerCase() === cleanUser
    );
  }

  public findStoredStaffByIdentifier(identifier: string): StoredUserRecord | undefined {
    const cleanRaw = identifier.trim().toLowerCase();
    const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
    const cleanNormalized = normalizeId(identifier);
    if (!cleanRaw) return undefined;
    const staffRoles: UserAccount['role'][] = [
      'superadmin',
      'dewan_pengasuh',
      'pengurus',
      'asatidz',
    ];
    return this.users.find(
      (u) =>
        getUserRoles(u).some((r) => staffRoles.includes(r)) &&
        (u.username.trim().toLowerCase() === cleanRaw ||
          u.id.trim().toLowerCase() === cleanRaw ||
          normalizeId(u.kodeIdentitas) === cleanNormalized)
    );
  }

  public async resetSimulationData(actor: UserAccount): Promise<void> {
    this.users = this.users.filter((u) => u.role === 'superadmin');
    this.ensureSuperadminExists();
    this.santri = [];
    this.staff = [];
    this.perizinan = [];
    this.hafalan = [];
    this.nilai = [];
    this.absensi = [];
    this.tagihan = [];
    this.kas = [];
    this.kasSantri = [];
    this.keuanganConfig = {
      tampilkanKasUtamaKePengasuh: false,
      diperbaruiOleh: actor.nama,
      diperbaruiPada: this.getJakartaNowIso(),
    };
    this.pengumuman = [];
    this.kebijakan = [];
    this.kelas = [];
    this.daerahAsrama = [];
    this.kamarAsrama = [];
    this.jenjang = [];
    this.mataPelajaran = [];
    this.laporanPembelajaran = [];
    this.kedisiplinan = [];
    this.laporanKegiatanRumah = [];
    this.modeLiburan = {
      ...this.modeLiburan,
      aktif: false,
      santriIdsPilihan: [],
      diperbaruiOleh: actor.nama,
      diperbaruiPada: this.getJakartaNowIso(),
    };
    this.auditLogs = [];

    this.addAuditLog({
      aksi: 'RESET_DATA_SIMULASI',
      kategori: 'Manajemen Akun',
      aktorId: actor.id,
      aktorNama: actor.nama,
      aktorRole: actor.role,
      target: 'Seluruh Koleksi Database',
      detail: 'Seluruh data simulasi dan akun uji coba dibersihkan. Database siap untuk data asli pesantren.',
      status: 'peringatan',
    });

    for (const key of COLLECTION_KEYS) {
      this.dirtyKeys.add(key);
    }
    await this.flushNow();
  }

  public async reseedSimulationData(actor: UserAccount): Promise<void> {
    const fresh = new PesantrenStore();
    const superadmins = this.users.filter((u) => u.role === 'superadmin');

    this.users = [
      ...superadmins,
      ...fresh.users.filter((u) => u.role !== 'superadmin'),
    ];
    this.ensureSuperadminExists();
    this.santri = fresh.santri;
    this.staff = fresh.staff;
    this.perizinan = fresh.perizinan;
    this.hafalan = fresh.hafalan;
    this.nilai = fresh.nilai;
    this.absensi = fresh.absensi;
    this.tagihan = fresh.tagihan;
    this.kas = fresh.kas;
    this.kasSantri = fresh.kasSantri;
    this.keuanganConfig = fresh.keuanganConfig;
    this.pengumuman = fresh.pengumuman;
    this.kebijakan = fresh.kebijakan;
    this.kelas = fresh.kelas;
    this.daerahAsrama = fresh.daerahAsrama;
    this.kamarAsrama = fresh.kamarAsrama;
    this.jenjang = fresh.jenjang;
    this.mataPelajaran = fresh.mataPelajaran;
    this.laporanPembelajaran = fresh.laporanPembelajaran;
    this.kedisiplinan = fresh.kedisiplinan;
    this.jadwalHarian = fresh.jadwalHarian;
    this.jadwalPelajaran = fresh.jadwalPelajaran;
    this.modeLiburan = fresh.modeLiburan;
    this.kegiatanRumahMaster = fresh.kegiatanRumahMaster;
    this.laporanKegiatanRumah = fresh.laporanKegiatanRumah;
    this.auditLogs = [];

    this.addAuditLog({
      aksi: 'PULIHKAN_DATA_SIMULASI',
      kategori: 'Manajemen Akun',
      aktorId: actor.id,
      aktorNama: actor.nama,
      aktorRole: actor.role,
      target: 'Seluruh Koleksi Database',
      detail: 'Data contoh simulasi dipulihkan kembali untuk keperluan pengujian.',
      status: 'berhasil',
    });

    for (const key of COLLECTION_KEYS) {
      this.dirtyKeys.add(key);
    }
    await this.flushNow();
  }

  public findStoredSantriUser(namaLengkap: string, nis: string): StoredUserRecord | undefined {
    const cleanNama = namaLengkap.trim().replace(/\s+/g, ' ').toLowerCase();
    const cleanNis = nis.trim();
    const santri = this.santri.find(
      (s) => s.nis === cleanNis && s.nama.trim().replace(/\s+/g, ' ').toLowerCase() === cleanNama
    );
    if (!santri) return undefined;
    return this.users.find((u) => u.role === 'santri' && u.santriId === santri.id);
  }

  public findStoredWaliUser(
    namaWali: string,
    namaAnak: string,
    nisAnak: string
  ): { user: StoredUserRecord; matchedChild: SantriRecord } | undefined {
    const cleanWali = namaWali.trim().toLowerCase();
    const cleanAnak = namaAnak.trim().toLowerCase();
    const cleanNis = nisAnak.trim();

    const child = this.santri.find(
      (s) => s.nis === cleanNis && s.nama.trim().toLowerCase() === cleanAnak
    );
    if (!child) return undefined;

    const user = this.users.find(
      (u) =>
        u.role === 'wali_santri' &&
        u.nama.trim().toLowerCase() === cleanWali &&
        Array.isArray(u.anakIds) &&
        u.anakIds.includes(child.id)
    );
    if (!user) return undefined;
    return { user, matchedChild: child };
  }

  public isEnvPasscodeConfigured(): boolean {
    return Boolean((process.env.PORTAL_DEMO_PASSCODE || '').trim());
  }

  public isPasscodeConfigured(): boolean {
    return (
      this.isEnvPasscodeConfigured() ||
      Boolean(this.claimedPasscodeHash) ||
      this.users.some((u) => u.isActivated && Boolean(u.passwordHash))
    );
  }

  public claimInitialPasscode(plainPasscode: string): boolean {
    if (this.isPasscodeConfigured()) {
      return false;
    }
    const hashed = hashPassword(plainPasscode);
    this.claimedPasscodeHash = hashed;
    for (const u of this.users) {
      if (u.isActivated && !u.passwordHash) {
        u.passwordHash = hashed;
      }
    }
    this.markDirty('users');
    this.markDirty('system_meta');
    return true;
  }

  public getEffectivePasscodeHash(u: StoredUserRecord): string {
    if (!u.isActivated) {
      return '';
    }
    if (u.passwordHash) {
      return u.passwordHash;
    }
    return this.claimedPasscodeHash || '';
  }

  public findStoredUserByRole(role: UserAccount['role']): StoredUserRecord | undefined {
    return this.users.find((u) => u.role === role);
  }

  public getEnrichedStaffList(): StaffRecord[] {
    const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
    return this.staff.map((st) => {
      const ranahList = getStaffRanahList(st);
      const ranah: StaffRanah = ranahList[0];
      const matchedUser =
        (st.linkedUserId ? this.users.find((u) => u.id === st.linkedUserId) : undefined) ??
        this.users.find(
          (u) =>
            getUserRoles(u).some(
              (r) => r === 'dewan_pengasuh' || r === 'pengurus' || r === 'asatidz'
            ) && normalizeId(u.kodeIdentitas) === normalizeId(st.nip)
        );
      const matchedTasks = matchedUser
        ? extractValidPengurusTasks(matchedUser.pengurusTasks)
        : [];
      const staffTasks = extractValidPengurusTasks(st.pengurusTasks);
      const resolvedTasks = matchedTasks.length > 0 ? matchedTasks : staffTasks;
      return {
        ...st,
        ranah,
        ranahList,
        bidangPengurus: matchedUser?.bidangPengurus ?? st.bidangPengurus,
        ...(resolvedTasks.length > 0 ? { pengurusTasks: resolvedTasks } : { pengurusTasks: undefined }),
        linkedUserId: matchedUser?.id ?? st.linkedUserId ?? null,
        isActivated: Boolean(matchedUser && matchedUser.isActivated),
        username: matchedUser?.username ?? st.username ?? null,
      };
    });
  }
}

export const store = new PesantrenStore();