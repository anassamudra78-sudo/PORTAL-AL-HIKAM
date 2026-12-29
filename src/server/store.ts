import crypto from 'node:crypto';
import {
  extractUserLinkedSantriIds,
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
  type PasswordResetRequestInfo,
  type PengumumanRecord,
  type PerizinanRecord,
  type RaporConfig,
  type RaporSantriRecord,
  type SantriRecord,
  type StaffRanah,
  type StaffRecord,
  type UserAccount,
  type TagihanRecord,
  type TickerConfig,
} from '../shared/types.ts';
import { hashPassword } from './auth.ts';
import type { UsersFullD1Row } from '../lib/backend/usersMigration.ts';

export interface StoredUserRecord extends UserAccount {
  passwordHash: string;
  activationCode: string | null;
  isActivated: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  passwordResetRequest?: (PasswordResetRequestInfo & { resetCodeHash?: string | null }) | null;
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
  'tickerConfig',
  'raporSantri',
  'raporConfig',
  'auditLogs',
] as const;

type CollectionKey = (typeof COLLECTION_KEYS)[number];

const SUPABASE_DISABLED_LOG_KEYS = new Set<string>([
  'auditLogs',
  'audit_logs',
  'holiday_logs',
  'attendance_logs',
  'permissions_logs',
]);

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
 * Modular Database Repository Abstraction with Cloudflare D1 Proxy Persistence.
 * Automatically syncs portal collections to /api/collections on alhikam-d1-proxy
 * while keeping auditLogs and operational logs exclusively in Google Sheets.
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
  public tickerConfig: TickerConfig;
  public raporSantri: RaporSantriRecord[];
  public raporConfig: RaporConfig;
  public auditLogs: AuditLogRecord[];
  private claimedPasscodeHash: string | null = null;

  private pendingLaporanCorrectionKeys = new Set<string>();

  public markLaporanCorrectionOverride(naturalKey: string): void {
    if (naturalKey) {
      this.pendingLaporanCorrectionKeys.add(naturalKey);
    }
  }
  private d1ProxyUrl: string;
  private d1ProxyKey: string;
  private static readonly D1_TIMEOUT_MS = 5_000;
  private dirtyKeys = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private isHydrating = false;

  constructor() {
    this.d1ProxyUrl = (
      process.env.D1_PROXY_URL ||
      process.env.VITE_D1_PROXY_URL ||
      'https://alhikam-d1-proxy.anassamudra78.workers.dev'
    )
      .trim()
      .replace(/\/+$/, '');
    this.d1ProxyKey = (
      process.env.D1_PROXY_KEY ||
      process.env.PROXY_KEY ||
      process.env.VITE_PROXY_KEY ||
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
    ];

    this.kelas = [];
    this.daerahAsrama = [];
    this.kamarAsrama = [];
    this.jenjang = [];
    this.mataPelajaran = [];
    this.santri = [];

    this.staff = [];
    this.perizinan = [];
    this.hafalan = [];

    this.nilai = [];
    this.absensi = [];
    this.tagihan = [];
    this.kas = [];
    this.keuanganConfig = {
      tampilkanKasUtamaKePengasuh: false,
      diperbaruiOleh: 'Superadmin Sistem Al-Hikam',
      diperbaruiPada: this.getJakartaNowIso(),
    };
    this.kasSantri = [];

    this.pengumuman = [];
    this.kebijakan = [];
    this.laporanPembelajaran = [];
    this.kedisiplinan = [];
    this.jadwalHarian = [];

    const todayJkt = this.getJakartaTodayDate();
    this.modeLiburan = {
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
      diperbaruiPada: this.getJakartaNowIso(),
    };

    this.kegiatanRumahMaster = [];
    this.laporanKegiatanRumah = [];
    this.jadwalPelajaran = [];
    this.tickerConfig = {
      customItems: [
        {
          id: 'tck-alhikam-1',
          text: 'Pondok Pesantren Al-Hikam Kemayoran, Bangkalan — Menjaga Tradisi Ulama, Menguatkan Akhlak & Ilmu.',
          active: true,
          createdAt: this.getJakartaNowIso(),
          updatedBy: 'Dewan Pengasuh',
        },
      ],
      textColor: '#A7F3D0',
      fontStyle: 'modern',
      speed: 'normal',
      updatedAt: this.getJakartaNowIso(),
      updatedBy: 'Dewan Pengasuh',
    };
    this.raporSantri = [];
    this.raporConfig = {
      namaMadrasah: 'MADRASAH DINIYAH AL-HIKAM',
      subjudulKop: 'Pondok Pesantren Al-Hikam Kemayoran Bangkalan',
      alamatKop: 'Jl. Kemayoran, Bangkalan, Madura, Jawa Timur',
      tahunPelajaran: '2026/2027',
      semester: 'Ganjil',
      kotaTanggalTtd: 'Bangkalan',
      kepalaMadrasahNama: 'Kepala Madrasah Diniyah',
      kepalaMadrasahNip: '',
      diperbaruiOleh: 'Pengurus Akademik',
      diperbaruiPada: this.getJakartaNowIso(),
    };
    this.auditLogs = [];

    this.setupReactiveCollections();
  }

  private isSupabaseEnabled(): boolean {
    return Boolean(this.d1ProxyUrl && this.d1ProxyKey);
  }

  private getD1Headers(hasJsonBody = false): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (this.d1ProxyKey) {
      headers['x-proxy-key'] = this.d1ProxyKey;
    }
    if (hasJsonBody) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  private async fetchD1WithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), PesantrenStore.D1_TIMEOUT_MS)
      : null;
    try {
      return await fetch(url, {
        ...init,
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private parseMaybeJson(raw: unknown): unknown {
    if (typeof raw !== 'string') return raw;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  }

  private normalizeD1CollectionRows(payload: unknown): Array<{ key: string; data: unknown }> {
    if (!payload) return [];
    if (Array.isArray(payload)) {
      return payload
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          key: typeof item.key === 'string' ? item.key.trim() : '',
          data: this.parseMaybeJson(item.data),
        }))
        .filter((r) => Boolean(r.key));
    }
    if (typeof payload === 'object') {
      const obj = payload as Record<string, unknown>;
      for (const field of ['rows', 'data', 'items', 'results']) {
        if (Array.isArray(obj[field])) {
          return this.normalizeD1CollectionRows(obj[field]);
        }
      }
      if (obj.collections && typeof obj.collections === 'object' && !Array.isArray(obj.collections)) {
        return Object.entries(obj.collections as Record<string, unknown>).map(([k, v]) => ({
          key: k,
          data: this.parseMaybeJson(v),
        }));
      }
      const metaKeys = new Set(['ok', 'success', 'status', 'error', 'message', 'count', 'total']);
      return Object.entries(obj)
        .filter(([k]) => !metaKeys.has(k))
        .map(([k, v]) => {
          if (v && typeof v === 'object' && !Array.isArray(v) && 'data' in (v as Record<string, unknown>)) {
            return { key: k, data: this.parseMaybeJson((v as { data?: unknown }).data) };
          }
          return { key: k, data: this.parseMaybeJson(v) };
        });
    }
    return [];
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
    if (this.isHydrating || !this.isSupabaseEnabled() || SUPABASE_DISABLED_LOG_KEYS.has(key)) {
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
        '[D1 Proxy] D1_PROXY_KEY / VITE_PROXY_KEY belum diatur — berjalan dalam mode memori lokal.'
      );
      return;
    }

    const url = `${this.d1ProxyUrl}/api/collections`;
    try {
      const res = await this.fetchD1WithTimeout(url, {
        method: 'GET',
        headers: this.getD1Headers(false),
      });

      if (res.status !== 200 && res.status !== 201) {
        const errText = await res.text().catch(() => res.statusText);
        console.error(`[D1 Proxy] Gagal membaca data awal (${res.status}) ${url}:`, errText);
        return;
      }

      const json = (await res.json().catch(() => null)) as unknown;
      const rows = this.normalizeD1CollectionRows(json);
      if (rows.length === 0) {
        console.log('[D1 Proxy] Koleksi kosong — memulai tanpa auto-seed (hanya akun SA-001 aktif di memori).');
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
      const legacyRoleKey = ['admin', 'putri'].join('_');
      for (const u of this.users as Array<StoredUserRecord & { role: string; roles?: string[] }>) {
        let migrated = false;
        if (u.role === legacyRoleKey) {
          u.role = 'pengurus';
          migrated = true;
        }
        if (Array.isArray(u.roles) && u.roles.includes(legacyRoleKey)) {
          u.roles = Array.from(
            new Set(u.roles.map((r) => (r === legacyRoleKey ? 'pengurus' : r)))
          );
          migrated = true;
        }
        if (migrated) {
          if (!u.komplek) u.komplek = 'Putri';
          this.markDirty('users');
        }
      }
      this.ensureSuperadminExists();
      const saRecord = this.users.find(
        (u) => u.role === 'superadmin' || u.kodeIdentitas === 'SA-001'
      );
      if (saRecord) {
        if (!saRecord.passwordHash && this.claimedPasscodeHash) {
          saRecord.passwordHash = this.claimedPasscodeHash;
          saRecord.isActivated = true;
          saRecord.isActive = true;
          this.markDirty('users');
        } else if (saRecord.passwordHash && !this.claimedPasscodeHash) {
          this.claimedPasscodeHash = saRecord.passwordHash;
          this.markDirty('system_meta');
        }
      }
      console.log(`[D1 Proxy] Berhasil memuat ${rows.length} koleksi data dari alhikam-d1-proxy.`);
    } catch (err) {
      console.error('[D1 Proxy] Terjadi kesalahan koneksi saat init:', err);
    }
  }

  /**
   * Menjaga ukuran dokumen JSONB di Supabase PostgreSQL (batas 500 MB) tetap ringkas
   * dengan memangkas log historis lama tanpa menghapus transaksi/izin yang masih aktif.
   */
  private pruneCollectionsForStorageQuota(): void {
    const nowMs = Date.now();
    const daysToMs = (d: number) => d * 86_400_000;

    // 1. Audit Logs: pertahankan 200 log terbaru (hanya di memori lokal, tidak dikirim ke Supabase)
    if (Array.isArray(this.auditLogs) && this.auditLogs.length > 200) {
      this.auditLogs.length = 200;
    }

    // 2. Laporan Kegiatan Liburan: pertahankan 90 hari terakhir (berdasarkan WIB)
    if (Array.isArray(this.laporanKegiatanRumah) && this.laporanKegiatanRumah.length > 0) {
      const cutoffLiburan = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
      }).format(new Date(nowMs - daysToMs(90)));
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
    const keysToFlush = Array.from(this.dirtyKeys).filter(
      (k) => !SUPABASE_DISABLED_LOG_KEYS.has(k)
    );
    this.dirtyKeys.clear();

    const laporanIncluded = keysToFlush.includes('laporanKegiatanRumah');
    const otherKeys = keysToFlush.filter((k) => k !== 'laporanKegiatanRumah');

    for (const key of otherKeys) {
      const data =
        key === 'system_meta'
          ? { claimedPasscodeHash: this.claimedPasscodeHash }
          : (this as unknown as Record<string, unknown>)[key];
      const ok = await this.saveCollectionToD1(key, data);
      if (!ok) {
        this.dirtyKeys.add(key);
      }
    }

    if (laporanIncluded) {
      const ok = await this.flushLaporanKegiatanRumahCas();
      if (!ok) {
        this.dirtyKeys.add('laporanKegiatanRumah');
      }
    }
  }

  private async saveCollectionToD1(key: string, data: unknown): Promise<boolean> {
    const url = `${this.d1ProxyUrl}/api/collections/${encodeURIComponent(key)}`;
    const body = JSON.stringify({ data });
    for (const method of ['PUT', 'POST'] as const) {
      try {
        const res = await this.fetchD1WithTimeout(url, {
          method,
          headers: this.getD1Headers(true),
          body,
        });
        if (res.status === 200 || res.status === 201) {
          return true;
        }
        if (method === 'PUT' && res.status === 405) {
          continue;
        }
        const errText = await res.text().catch(() => res.statusText);
        console.error(`[D1 Proxy] ${method} gagal (${res.status}) ${url}:`, errText);
        return false;
      } catch (err) {
        console.error(`[D1 Proxy] ${method} error ${url}:`, err);
        return false;
      }
    }
    return false;
  }

  private async flushLaporanKegiatanRumahCas(): Promise<boolean> {
    const localSnapshot = Array.isArray(this.laporanKegiatanRumah)
      ? this.laporanKegiatanRumah.map((r) => ({ ...r }))
      : [];
    const cutoffLiburan = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
    }).format(new Date(Date.now() - 90 * 86_400_000));

    const toEpoch = (iso?: string | null) => {
      if (!iso || typeof iso !== 'string') return 0;
      const withTz = /(?:Z|[+-]\d{2}:\d{2})$/i.test(iso) ? iso : `${iso}+07:00`;
      const ms = Date.parse(withTz);
      return Number.isFinite(ms) ? ms : 0;
    };

    const mergeRows = (
      serverRows: LaporanKegiatanRumahRecord[],
      incomingRows: LaporanKegiatanRumahRecord[]
    ): LaporanKegiatanRumahRecord[] => {
      const map = new Map<string, LaporanKegiatanRumahRecord>();
      const put = (row: LaporanKegiatanRumahRecord) => {
        if (!row || typeof row !== 'object') return;
        if (row.tanggal && row.tanggal < cutoffLiburan) return;
        const key = `${row.santriId}::${row.tanggal}::${row.kegiatanId}`;
        const prev = map.get(key);
        if (!prev) {
          map.set(key, row);
          return;
        }
        if (prev.status === 'sudah' && row.status !== 'sudah') {
          if (this.pendingLaporanCorrectionKeys.has(key)) {
            map.set(key, row);
          }
          return;
        }
        if (row.status === 'sudah' && prev.status !== 'sudah') {
          if (this.pendingLaporanCorrectionKeys.has(key)) {
            return;
          }
          map.set(key, row);
          return;
        }
        if (toEpoch(row.waktuPengisian) >= toEpoch(prev.waktuPengisian)) {
          map.set(key, row);
        }
      };
      for (const r of serverRows) put(r);
      for (const r of incomingRows) put(r);
      return Array.from(map.values());
    };

    const overrideSnapshot = Array.from(this.pendingLaporanCorrectionKeys);
    const url = `${this.d1ProxyUrl}/api/collections/laporanKegiatanRumah`;

    try {
      const getRes = await this.fetchD1WithTimeout(url, {
        method: 'GET',
        headers: this.getD1Headers(false),
      });
      let serverData: LaporanKegiatanRumahRecord[] = [];
      if (getRes.status === 200 || getRes.status === 201) {
        const json = (await getRes.json().catch(() => null)) as unknown;
        if (json && typeof json === 'object' && !Array.isArray(json) && 'data' in (json as Record<string, unknown>)) {
          const parsed = this.parseMaybeJson((json as { data?: unknown }).data);
          serverData = Array.isArray(parsed) ? (parsed as LaporanKegiatanRumahRecord[]) : [];
        } else if (Array.isArray(json)) {
          serverData = json as LaporanKegiatanRumahRecord[];
        }
      } else if (getRes.status !== 404) {
        const errText = await getRes.text().catch(() => getRes.statusText);
        console.error(`[D1 Proxy] GET laporanKegiatanRumah gagal (${getRes.status}):`, errText);
        return false;
      }

      const merged = mergeRows(serverData, localSnapshot);
      const saved = await this.saveCollectionToD1('laporanKegiatanRumah', merged);
      if (saved) {
        for (const k of overrideSnapshot) {
          this.pendingLaporanCorrectionKeys.delete(k);
        }
      }
      return saved;
    } catch (err) {
      console.error('[D1 Proxy] Flush laporanKegiatanRumah gagal:', err);
      return false;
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

  public getEvaluatedModeLiburan(todayOverride?: string): ModeLiburanConfig {
    const today =
      todayOverride && /^\d{4}-\d{2}-\d{2}$/.test(todayOverride)
        ? todayOverride
        : this.getJakartaTodayDate();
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
    const baseLinkedIds = extractUserLinkedSantriIds(publicUser);
    const expandedLinkedIds = new Set<string>(baseLinkedIds);
    for (const refId of baseLinkedIds) {
      const sntMatch = this.santri.find((s) => s.id === refId || s.nis === refId);
      if (sntMatch) {
        if (sntMatch.id) expandedLinkedIds.add(sntMatch.id);
        if (sntMatch.nis) expandedLinkedIds.add(sntMatch.nis);
      }
    }
    const linkedSantriIds = Array.from(expandedLinkedIds);
    const canonicalWaliChildIds = roles.includes('wali_santri')
      ? Array.from(
          new Set(
            [
              ...(Array.isArray(publicUser.anakIds) ? publicUser.anakIds : []),
              ...(Array.isArray(publicUser.santriIds) ? publicUser.santriIds : []),
              ...(publicUser.santriId ? [publicUser.santriId] : []),
            ]
              .filter((id): id is string => typeof id === 'string' && id.trim() !== '')
              .map((id) => id.trim())
          )
        )
      : undefined;
    return {
      ...publicUser,
      roles,
      ...(resolvedFotoUrl ? { fotoUrl: resolvedFotoUrl } : { fotoUrl: undefined }),
      ...(kitabDiampuIds && kitabDiampuIds.length > 0 ? { kitabDiampuIds } : {}),
      ...(pengurusTasks.length > 0 ? { pengurusTasks } : {}),
      ...(canonicalWaliChildIds && canonicalWaliChildIds.length > 0
        ? { anakIds: canonicalWaliChildIds, santriIds: canonicalWaliChildIds }
        : {}),
      ...(linkedSantriIds.length > 0 ? { linkedSantriIds } : {}),
    };
  }

  public toAdminAccountView(u: StoredUserRecord): AdminAccountView {
    const santriRef = u.santriId ? this.santri.find((s) => s.id === u.santriId) : undefined;
    const anakNames = (u.anakIds ?? [])
      .map((id) => this.santri.find((s) => s.id === id))
      .filter((s): s is SantriRecord => Boolean(s))
      .map((s) => `${s.nama} (${s.nis})`);
    const santriLogs =
      u.role === 'santri' && u.santriId
        ? this.laporanKegiatanRumah.filter((l) => l.santriId === u.santriId)
        : [];
    const jumlahLaporanLiburan = santriLogs.filter(
      (l) => l.kegiatanId !== '__uzur_hari__'
    ).length;
    const adaUzurLiburan = santriLogs.some(
      (l) => l.kegiatanId === '__uzur_hari__' && String(l.catatan || '').includes('Aktif')
    );
    const jumlahAuditMandiri = this.auditLogs.filter(
      (l) => l.aktorId === u.id && l.status === 'berhasil'
    ).length;

    return {
      ...this.toPublicUser(u),
      nisTerkait: santriRef?.nis ?? null,
      namaAnakTerkait: anakNames,
      activationCode: u.activationCode,
      mustChangePassword: u.mustChangePassword,
      lastLoginAt: u.lastLoginAt,
      jumlahLaporanLiburan,
      adaUzurLiburan,
      jumlahAuditMandiri,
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
    const sa = this.users.find(
      (u) => u.role === 'superadmin' || u.kodeIdentitas === 'SA-001'
    );
    if (sa && sa.isActivated && Boolean(sa.passwordHash)) {
      return true;
    }
    return (
      this.isEnvPasscodeConfigured() ||
      Boolean(this.claimedPasscodeHash) ||
      this.users.some((u) => u.isActivated && Boolean(u.passwordHash))
    );
  }

  public setClaimedPasscodeHash(hash: string): void {
    this.claimedPasscodeHash = hash;
    this.markDirty('system_meta');
  }

  public claimInitialPasscode(plainPasscode: string): boolean {
    if (this.isPasscodeConfigured()) {
      return false;
    }
    const hashed = hashPassword(plainPasscode);
    this.claimedPasscodeHash = hashed;
    this.ensureSuperadminExists();
    for (const u of this.users) {
      if (u.role === 'superadmin' || u.kodeIdentitas === 'SA-001' || (u.isActivated && !u.passwordHash)) {
        u.passwordHash = hashed;
        u.isActivated = true;
        u.isActive = true;
      }
    }
    this.markDirty('users');
    this.markDirty('system_meta');
    return true;
  }

  public hasClaimedPasscodeHash(): boolean {
    return Boolean(this.claimedPasscodeHash && this.claimedPasscodeHash.trim());
  }

  /**
   * Meneruskan batch backfill non-destructive ke endpoint Worker `/api/users/backfill` jika tersedia.
   * Tidak pernah menulis atau menghapus `portal_collections` maupun `system_meta`.
   */
  public async postD1UsersBackfill(rows: UsersFullD1Row[]): Promise<{
    ok: boolean;
    status: number;
    upsertedCount: number;
    failedCount: number;
    error?: string;
  }> {
    if (!this.isSupabaseEnabled()) {
      return {
        ok: false,
        status: 0,
        upsertedCount: 0,
        failedCount: 0,
        error: 'D1_PROXY_URL / D1_PROXY_KEY belum dikonfigurasi pada server.',
      };
    }

    const url = `${this.d1ProxyUrl}/api/users/backfill`;
    try {
      const res = await this.fetchD1WithTimeout(url, {
        method: 'POST',
        headers: this.getD1Headers(true),
        body: JSON.stringify({ rows }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return {
          ok: false,
          status: res.status,
          upsertedCount: 0,
          failedCount: 0,
          error:
            text.slice(0, 200) ||
            `Endpoint Worker /api/users/backfill mengembalikan HTTP ${res.status}.`,
        };
      }
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const upsertedCount =
        typeof data.upsertedCount === 'number'
          ? data.upsertedCount
          : typeof data.count === 'number'
            ? data.count
            : rows.length;
      const failedCount = typeof data.failedCount === 'number' ? data.failedCount : 0;
      return {
        ok: true,
        status: res.status,
        upsertedCount,
        failedCount,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        upsertedCount: 0,
        failedCount: 0,
        error: err instanceof Error ? err.message : 'Gagal menghubungi D1 proxy.',
      };
    }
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
      const matchedUser =
        (st.linkedUserId ? this.users.find((u) => u.id === st.linkedUserId) : undefined) ??
        this.users.find(
          (u) =>
            getUserRoles(u).some(
              (r) => r === 'dewan_pengasuh' || r === 'pengurus' || r === 'asatidz'
            ) && normalizeId(u.kodeIdentitas) === normalizeId(st.nip)
        );
      const stWithLegacy = st as StaffRecord & { roles?: unknown; role?: unknown; status?: unknown };
      const hasExplicitRanah =
        (Array.isArray(stWithLegacy.ranahList) && stWithLegacy.ranahList.length > 0) ||
        (Array.isArray(stWithLegacy.roles) && stWithLegacy.roles.length > 0) ||
        Boolean(stWithLegacy.ranah) ||
        Boolean(stWithLegacy.role);
      const ranahList = hasExplicitRanah
        ? getStaffRanahList(stWithLegacy)
        : matchedUser
        ? getStaffRanahList({
            ranah: st.ranah,
            ranahList: st.ranahList,
            kategori: st.kategori,
            roles: matchedUser.roles,
            role: matchedUser.role,
          })
        : getStaffRanahList(stWithLegacy);
      const ranah: StaffRanah = ranahList[0];
      const matchedTasks = matchedUser
        ? extractValidPengurusTasks(matchedUser.pengurusTasks)
        : [];
      const staffTasks = extractValidPengurusTasks(st.pengurusTasks);
      const resolvedTasks = matchedTasks.length > 0 ? matchedTasks : staffTasks;
      const hasPassword = Boolean(matchedUser?.passwordHash && matchedUser.passwordHash.trim() !== '');
      const rawStatus =
        typeof stWithLegacy.status === 'string'
          ? stWithLegacy.status.trim().toLowerCase()
          : '';
      const isExplicitPending =
        rawStatus === 'menunggu' || rawStatus === 'pending' || rawStatus === 'belum_aktif';
      const isActivated = Boolean(
        matchedUser && matchedUser.isActivated && hasPassword && !isExplicitPending
      );
      return {
        ...st,
        ranah,
        ranahList,
        bidangPengurus: matchedUser?.bidangPengurus ?? st.bidangPengurus,
        ...(resolvedTasks.length > 0 ? { pengurusTasks: resolvedTasks } : { pengurusTasks: undefined }),
        linkedUserId: matchedUser?.id ?? st.linkedUserId ?? null,
        isActivated,
        username: matchedUser?.username ?? st.username ?? null,
        isAdminPembantu: Boolean(matchedUser?.isAdminPembantu),
      };
    });
  }
}

export const store = new PesantrenStore();