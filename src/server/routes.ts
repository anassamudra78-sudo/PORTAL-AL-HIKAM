import crypto from 'node:crypto';
import { Router, type Response as ExpressResponse } from 'express';
import {
  PENGURUS_BIDANG_OPTIONS,
  extractValidPengurusTasks,
  extractValidStaffRanahList,
  getStaffRanahList,
  getUserRoles,
  hasBendaharaKasSantriAuthority,
  hasBendaharaUtamaAuthority,
  hasProtectedLeadershipRole,
  isAdminPembantuActor,
  isStaffRanah,
  isTrueSuperadminAccount,
  normalizeTahfidzStatus,
  normalizeTargetJuzValue,
  resolveStaffGolongan,
  type TahfidzStatus,
  userHasRole,
  type AbsensiRecord,
  type HafalanRecord,
  type JadwalPelajaranItem,
  type JenjangRecord,
  type KasRecord,
  type KasSantriRecord,
  type KebijakanRecord,
  type KedisiplinanRecord,
  type KegiatanRumahItem,
  type KelasRecord,
  type KelompokLiburanTipe,
  type LaporanPembelajaranRecord,
  type MataPelajaranRecord,
  type MonitoringLiburanResponse,
  type NilaiRecord,
  type PemantauanPulangSummary,
  type PemantauanSantriPulangRow,
  type PengumumanRecord,
  type PengumumanTargetRole,
  type PerizinanRecord,
  type RaporConfig,
  type RaporSantriRecord,
  type SantriKegiatanMonitorRow,
  type SantriRecord,
  type SikapRapor,
  type StaffRanah,
  type StaffRecord,
  type TagihanRecord,
  type TickerConfig,
  type TickerCustomItem,
  type TickerFontStyle,
  type TickerSpeed,
  type TickerTextColor,
  type UserAccount,
  type UserRole,
  type VerificationMethod,
} from '../shared/types.ts';
import {
  computeLiburanPercentage,
  evaluateLiburanItemTimeWindow,
  formatTidakDilaksanakanCatatan,
  formatUzurDayCatatan,
  getJakartaTimePartsFromEpoch,
  isIbadahKhususForUzur,
  parseLiburanItemCatatan,
  parseUzurDayCatatan,
  TIDAK_DILAKSANAKAN_REASONS,
  UZUR_SENTINEL_KEGIATAN_ID,
  type TidakDilaksanakanReason,
} from '../components/liburan/liburanTimeValidation.ts';
import { buildUsersBackfillPlan } from '../lib/backend/usersMigration.ts';

function normalizeServerRaporConfig(raw: unknown): RaporConfig {
  const nowIso = store.getJakartaNowIso();
  const base: RaporConfig = {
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
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<RaporConfig>;
  return {
    namaMadrasah:
      typeof r.namaMadrasah === 'string' && r.namaMadrasah.trim()
        ? r.namaMadrasah.trim()
        : base.namaMadrasah,
    subjudulKop:
      typeof r.subjudulKop === 'string' && r.subjudulKop.trim()
        ? r.subjudulKop.trim()
        : base.subjudulKop,
    alamatKop: typeof r.alamatKop === 'string' ? r.alamatKop.trim() : base.alamatKop,
    tahunPelajaran:
      typeof r.tahunPelajaran === 'string' && r.tahunPelajaran.trim()
        ? r.tahunPelajaran.trim()
        : base.tahunPelajaran,
    semester:
      typeof r.semester === 'string' && r.semester.trim()
        ? r.semester.trim()
        : base.semester,
    kotaTanggalTtd:
      typeof r.kotaTanggalTtd === 'string' && r.kotaTanggalTtd.trim()
        ? r.kotaTanggalTtd.trim()
        : base.kotaTanggalTtd,
    kepalaMadrasahNama:
      typeof r.kepalaMadrasahNama === 'string' && r.kepalaMadrasahNama.trim()
        ? r.kepalaMadrasahNama.trim()
        : base.kepalaMadrasahNama,
    kepalaMadrasahNip:
      typeof r.kepalaMadrasahNip === 'string' ? r.kepalaMadrasahNip.trim() : '',
    diperbaruiOleh:
      typeof r.diperbaruiOleh === 'string' && r.diperbaruiOleh.trim()
        ? r.diperbaruiOleh.trim()
        : base.diperbaruiOleh,
    diperbaruiPada:
      typeof r.diperbaruiPada === 'string' && r.diperbaruiPada.trim()
        ? r.diperbaruiPada.trim()
        : base.diperbaruiPada,
  };
}
import {
  type AuthenticatedRequest,
  checkLoginRateLimit,
  clearFailedLogins,
  createAuthMiddleware,
  createSessionToken,
  getClientIp,
  hashPassword,
  recordFailedLogin,
  requireRole,
  revokeAllUserSessions,
  revokeSessionToken,
  verifyPassword,
} from './auth.ts';
import { store, type StoredUserRecord } from './store.ts';

function genId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function cleanStr(val: unknown, maxLen = 400): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function getScopedSantriIds(user: UserAccount): string[] | null {
  if (user.role === 'santri') {
    return user.santriId ? [user.santriId] : [];
  }
  if (user.role === 'wali_santri') {
    const ids = new Set<string>([
      ...(user.anakIds ?? []),
      ...(user.santriIds ?? []),
      ...(user.linkedSantriIds ?? []),
    ]);
    if (user.santriId) ids.add(user.santriId);
    return Array.from(ids);
  }
  return null;
}

function computePredikatNilai(nilaiAkhir: number): NilaiRecord['predikat'] {
  if (nilaiAkhir >= 88) return 'A';
  if (nilaiAkhir >= 80) return 'B+';
  if (nilaiAkhir >= 72) return 'B';
  if (nilaiAkhir >= 65) return 'C+';
  return 'C';
}

function computeLatenessMinutes(batasKembaliIso: string, actualReturnIso: string): number {
  const deadline = new Date(batasKembaliIso).getTime();
  const actual = new Date(actualReturnIso).getTime();
  if (Number.isNaN(deadline) || Number.isNaN(actual)) return 0;
  const diffMin = Math.round((actual - deadline) / 60000);
  return diffMin > 0 ? diffMin : 0;
}

const publicReadRateMap = new Map<string, { count: number; resetAt: number }>();

function checkPublicReadRateLimit(key: string, maxRequests = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = publicReadRateMap.get(key);
  if (!entry || now > entry.resetAt) {
    publicReadRateMap.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) {
    return false;
  }
  entry.count += 1;
  return true;
}

function generateSantriUsername(fullName: string, nis: string, excludeUserId?: string): string {
  const rawTokens = fullName
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
    .filter(Boolean);

  const tokens = rawTokens.length > 0 && rawTokens[0].length === 1 ? rawTokens.slice(1) : rawTokens;
  const cleanNis = nis.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || '001';
  const nisTail3 = cleanNis.slice(-3) || cleanNis;

  let base: string;
  if (tokens.length >= 2) {
    base = `${tokens[0]}.${tokens[1]}`;
  } else if (tokens.length === 1) {
    base = `${tokens[0]}.${cleanNis}`;
  } else {
    base = `santri.${cleanNis}`;
  }

  const isTaken = (candidate: string) =>
    store.users.some(
      (u) => u.id !== excludeUserId && u.username.toLowerCase() === candidate.toLowerCase()
    );

  if (!isTaken(base)) return base;

  const withTail = `${base}.${nisTail3}`;
  if (!isTaken(withTail)) return withTail;

  let suffix = 2;
  while (isTaken(`${withTail}.${suffix}`)) {
    suffix += 1;
  }
  return `${withTail}.${suffix}`;
}

function generateStaffUsername(fullName: string, nip: string, excludeUserId?: string): string {
  const honorifics = new Set([
    'kh',
    'ust',
    'ustadz',
    'ustadzah',
    'nyai',
    'hj',
    'h',
    'sdr',
    'sdri',
    'dr',
    'drs',
    'dra',
    'ir',
    'bpk',
    'ibu',
    'lc',
    'mag',
    'mpd',
    'mpdi',
    'spdi',
    'spd',
    'se',
    'sh',
    'sag',
    'ssi',
    'ma',
    'msi',
  ]);
  const rawTokens = fullName
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
    .filter((t) => Boolean(t) && !honorifics.has(t));

  const cleanNip = nip.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'stf';
  let base: string;
  if (rawTokens.length >= 2) {
    base = `${rawTokens[0]}.${rawTokens[1]}`;
  } else if (rawTokens.length === 1) {
    base = `${rawTokens[0]}.${cleanNip}`;
  } else {
    base = `staf.${cleanNip}`;
  }

  const isTaken = (candidate: string) =>
    store.users.some(
      (u) => u.id !== excludeUserId && u.username.toLowerCase() === candidate.toLowerCase()
    );

  if (!isTaken(base)) return base;

  const nipTail = cleanNip.slice(-3) || cleanNip;
  const withNip = `${base}.${nipTail}`;
  if (!isTaken(withNip)) return withNip;

  let suffix = 2;
  while (isTaken(`${withNip}.${suffix}`)) {
    suffix += 1;
  }
  return `${withNip}.${suffix}`;
}

function generateWaliUsername(fullName: string, nisAnak: string, excludeUserId?: string): string {
  const honorifics = new Set([
    'kh',
    'ust',
    'ustadz',
    'ustadzah',
    'nyai',
    'hj',
    'h',
    'sdr',
    'sdri',
    'dr',
    'drs',
    'dra',
    'ir',
    'bpk',
    'bapak',
    'ibu',
    'lc',
    'mag',
    'mpd',
    'mpdi',
    'spdi',
    'spd',
    'se',
    'sh',
    'sag',
    'ssi',
    'ma',
    'msi',
    'mm',
    'mt',
    'st',
    'skom',
  ]);
  const rawTokens = fullName
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
    .filter((t) => Boolean(t) && !honorifics.has(t));

  const cleanNis = nisAnak.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || '001';
  const nisTail3 = cleanNis.slice(-3) || cleanNis;

  let base: string;
  if (rawTokens.length >= 2) {
    base = `${rawTokens[0]}.${rawTokens[1]}`;
  } else if (rawTokens.length === 1) {
    base = `${rawTokens[0]}.${nisTail3}`;
  } else {
    base = `wali.${nisTail3}`;
  }

  const isTaken = (candidate: string) =>
    store.users.some(
      (u) => u.id !== excludeUserId && u.username.toLowerCase() === candidate.toLowerCase()
    );

  if (!isTaken(base)) return base;

  const withTail = `${base}.${nisTail3}`;
  if (!isTaken(withTail)) return withTail;

  let suffix = 2;
  while (isTaken(`${withTail}.${suffix}`)) {
    suffix += 1;
  }
  return `${withTail}.${suffix}`;
}

type PengurusCapability =
  | 'keamanan_izin'
  | 'rekomendasi_izin'
  | 'poin_disiplin'
  | 'mode_liburan'
  | 'kas_utama'
  | 'kas_santri'
  | 'psb_admin'
  | 'manajemen_akun'
  | 'umum';

function resolvePengurusCapabilities(user: UserAccount): Set<PengurusCapability> | null {
  if (!userHasRole(user, 'pengurus')) return null;
  if (
    isTrueSuperadminAccount(user) ||
    userHasRole(user, 'superadmin') ||
    user.kodeIdentitas === 'SA-001' ||
    user.id === 'usr-superadmin-01'
  ) {
    return null;
  }
  const tasks = extractValidPengurusTasks(user.pengurusTasks);
  if (tasks.length === 0) {
    const legacyCaps = new Set<PengurusCapability>([
      'keamanan_izin',
      'rekomendasi_izin',
      'poin_disiplin',
      'mode_liburan',
      'psb_admin',
      'manajemen_akun',
      'umum',
    ]);
    if (hasBendaharaUtamaAuthority(user)) {
      legacyCaps.add('kas_utama');
    }
    if (hasBendaharaKasSantriAuthority(user)) {
      legacyCaps.add('kas_santri');
    }
    return legacyCaps;
  }
  const caps = new Set<PengurusCapability>(['umum']);
  if (tasks.includes('keamanan_gerbang')) {
    caps.add('keamanan_izin');
    caps.add('rekomendasi_izin');
    caps.add('poin_disiplin');
    caps.add('mode_liburan');
  }
  if (tasks.includes('keuangan_bendahara')) {
    if (hasBendaharaKasSantriAuthority(user)) {
      caps.add('kas_santri');
    }
    if (hasBendaharaUtamaAuthority(user)) {
      caps.add('kas_utama');
    }
  }
  if (tasks.includes('kesantrian_asrama')) {
    caps.add('rekomendasi_izin');
    caps.add('poin_disiplin');
  }
  if (tasks.includes('sekretaris_psb')) {
    caps.add('psb_admin');
    caps.add('manajemen_akun');
  }
  return caps;
}

function hasPengurusCapability(user: UserAccount, cap: PengurusCapability): boolean {
  const caps = resolvePengurusCapabilities(user);
  if (caps === null) return true;
  return caps.has(cap);
}

function canApproveOrVerifyIzin(user: UserAccount): boolean {
  if (userHasRole(user, 'superadmin') || userHasRole(user, 'dewan_pengasuh')) {
    return true;
  }
  return userHasRole(user, 'pengurus') && hasPengurusCapability(user, 'keamanan_izin');
}

function formatApproverIdentity(user: UserAccount): string {
  return user.jabatan
    ? `${user.nama} — ${user.jabatan} (${user.kodeIdentitas})`
    : `${user.nama} (${user.kodeIdentitas})`;
}

function isAllowedFotoUrl(value: string): boolean {
  if (!value || value.length > 350_000) return false;
  if (/^https?:\/\/\S+$/i.test(value)) return true;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)) return true;
  return false;
}

function isValidFaceThumbnail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 150_000) return false;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
}

const MAX_FACE_SAMPLES = 4;

function isValidFaceDescriptor(value: unknown): value is number[] {
  if (!Array.isArray(value) || (value.length !== 128 && value.length !== 64)) return false;
  let sumSq = 0;
  for (let i = 0; i < value.length; i++) {
    const n = value[i];
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 2) return false;
    sumSq += n * n;
  }
  return Math.sqrt(sumSq) >= 0.2;
}

function l2NormalizeFaceDescriptor(value: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < value.length; i++) sumSq += value[i] * value[i];
  const norm = Math.sqrt(sumSq) || 1;
  return value.map((n) => Number((n / norm).toFixed(4)));
}

function appendSantriFaceSample(
  existingSamples: unknown,
  existingPrimary: unknown,
  nextNormalized: number[]
): number[][] {
  const pool: number[][] = [];
  const rawPool: unknown[] = [];
  if (Array.isArray(existingSamples)) rawPool.push(...existingSamples);
  if (existingPrimary) rawPool.push(existingPrimary);

  for (const item of rawPool) {
    if (!isValidFaceDescriptor(item) || item.length !== nextNormalized.length) continue;
    const normItem = l2NormalizeFaceDescriptor(item);
    const isDup = pool.some((p) => {
      let dot = 0;
      for (let i = 0; i < p.length; i++) dot += p[i] * normItem[i];
      return dot >= 0.998;
    });
    if (!isDup) pool.push(normItem);
  }

  const isNextDup = pool.some((p) => {
    let dot = 0;
    for (let i = 0; i < p.length; i++) dot += p[i] * nextNormalized[i];
    return dot >= 0.998;
  });
  if (!isNextDup) pool.push(nextNormalized);
  return pool.slice(-MAX_FACE_SAMPLES);
}

function formatVerificationMetaDetail(rawMeta: unknown): string {
  if (!rawMeta || typeof rawMeta !== 'object') return '';
  const meta = rawMeta as Record<string, unknown>;
  const methodRaw = cleanStr(meta.method, 20);
  const allowedMethod = ['qr', 'nis', 'face', 'manual'];
  const parts: string[] = [];
  if (methodRaw && allowedMethod.includes(methodRaw)) {
    parts.push(`MetaMetode: ${methodRaw}`);
  }
  if (typeof meta.score === 'number' && Number.isFinite(meta.score)) {
    parts.push(`Skor: ${Math.round(Math.max(0, Math.min(100, meta.score)))}%`);
  }
  if (typeof meta.distance === 'number' && Number.isFinite(meta.distance)) {
    parts.push(`Jarak: ${meta.distance.toFixed(4)}`);
  }
  if (typeof meta.margin === 'number' && Number.isFinite(meta.margin)) {
    parts.push(`Margin: ${Math.round(meta.margin)}`);
  }
  const verifiedAt = cleanStr(meta.verifiedAt, 40);
  if (verifiedAt) {
    parts.push(`VerifTs: ${verifiedAt}`);
  }
  return parts.length > 0 ? ` | ${parts.join(' | ')}` : '';
}

export function createApiRouter(): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware((id) => store.findUserById(id));

  // =========================================================================
  // AUTHENTICATION, ACTIVATION & SESSION ROUTES
  // =========================================================================

  router.get('/auth/config', (_req, res) => {
    const configured = store.isPasscodeConfigured();
    res.json({
      passcodeConfigured: configured,
      superadminConfigured: configured,
      dbVerified: true,
      simulationMode: false,
    });
  });

  router.post('/auth/setup-passcode', async (req, res) => {
    if (store.isPasscodeConfigured()) {
      res.status(409).json({
        error: 'Kata sandi awal portal telah dikonfigurasi sebelumnya.',
      });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 72) {
      res.status(400).json({
        error: 'Kata sandi minimal 8 karakter dan maksimal 72 karakter.',
      });
      return;
    }
    store.claimInitialPasscode(passcode);
    store.addAuditLog({
      aksi: 'SETUP_PASSWORD_AWAL',
      kategori: 'Autentikasi',
      aktorId: 'sistem',
      aktorNama: 'Inisialisasi Administrator',
      aktorRole: 'sistem',
      target: 'Akun Superadmin (SA-001)',
      detail: 'Kata sandi awal sistem di-hash menggunakan scrypt.',
      status: 'berhasil',
    });
    await store.flushNow();
    res.status(201).json({ ok: true });
  });

  const handleStafLoginRoute = (req: import('express').Request, res: import('express').Response) => {
    const identifier = cleanStr(
      req.body?.identifier || req.body?.usernameOrId || req.body?.username || req.body?.kodeIdentitas,
      80
    );
    const kodeIdentitas = cleanStr(req.body?.kodeIdentitas, 40);
    const username = cleanStr(req.body?.username, 80);
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

    if (!identifier || !password) {
      res.status(400).json({
        error: 'Username atau ID Staf dan Kata Sandi wajib diisi.',
      });
      return;
    }

    const rateKey = `staf:${getClientIp(req)}:${identifier.toLowerCase()}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      store.addAuditLog({
        aksi: 'LOGIN_DIBATASI',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: identifier,
        aktorRole: 'anonim',
        target: `Staf (${identifier})`,
        detail: `Percobaan login melebihi batas. Diblokir sementara ${mins} menit.`,
        status: 'ditolak',
      });
      res.status(429).json({
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    const hasLegacyPair =
      Boolean(kodeIdentitas) &&
      Boolean(username) &&
      kodeIdentitas.toLowerCase() !== username.toLowerCase() &&
      !req.body?.identifier;

    const found = hasLegacyPair
      ? store.findStoredStaffUser(kodeIdentitas, username)
      : store.findStoredStaffByIdentifier(identifier);

    if (!found) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: identifier,
        aktorRole: 'anonim',
        target: `Staf ${identifier}`,
        detail: 'Username atau ID Staf tidak ditemukan.',
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Terlalu banyak percobaan gagal. Akses dibatasi selama 10 menit.'
          : `Username/ID Staf atau Kata Sandi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
      });
      return;
    }

    if (!found.isActive) {
      res.status(403).json({
        error: 'Akun ini sedang dinonaktifkan oleh administrator pesantren.',
      });
      return;
    }

    const effectiveHash = store.getEffectivePasscodeHash(found);
    if (!effectiveHash) {
      res.status(400).json({
        error:
          'Kata sandi awal sistem belum diatur. Silakan selesaikan pengaturan kata sandi Superadmin (SA-001).',
      });
      return;
    }

    if (!verifyPassword(password, effectiveHash)) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: found.id,
        aktorNama: found.nama,
        aktorRole: found.role,
        target: found.kodeIdentitas,
        detail: `Password tidak cocok. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Terlalu banyak percobaan gagal. Akses dibatasi selama 10 menit.'
          : `Username/ID Staf atau Kata Sandi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
      });
      return;
    }

    clearFailedLogins(rateKey);
    found.lastLoginAt = store.getJakartaNowIso();
    const publicUser = store.toPublicUser(found);
    const token = createSessionToken(publicUser);
    store.addAuditLog({
      aksi: 'LOGIN_BERHASIL',
      kategori: 'Autentikasi',
      aktorId: found.id,
      aktorNama: found.nama,
      aktorRole: found.role,
      target: `Portal ${found.role}`,
      detail: `Login staf terverifikasi melalui ${found.kodeIdentitas} (${found.username}).`,
      status: 'berhasil',
    });
    res.json({ token, user: publicUser });
  };

  router.post('/auth/login/staf', handleStafLoginRoute);

  router.post('/auth/login/santri', (req, res) => {
    const namaLengkap = cleanStr(req.body?.namaLengkap, 120);
    const identifier = cleanStr(
      req.body?.identifier || req.body?.username || req.body?.nis,
      80
    );
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

    if (!identifier || !password) {
      res.status(400).json({
        error: 'Username/NIS dan kata sandi pribadi wajib diisi.',
      });
      return;
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const rateKey = `santri:${getClientIp(req)}:${cleanIdentifier}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      res.status(429).json({
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    const matchedSantri = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === cleanIdentifier
    );
    const found = store.users.find(
      (u) =>
        u.role === 'santri' &&
        (u.username.trim().toLowerCase() === cleanIdentifier ||
          u.kodeIdentitas.trim().toLowerCase() === cleanIdentifier ||
          (matchedSantri ? u.santriId === matchedSantri.id : false))
    );

    if (!found) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: namaLengkap || identifier,
        aktorRole: 'anonim',
        target: `Santri ${identifier}`,
        detail: 'Username/NIS tidak cocok dengan akun santri terdaftar.',
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Percobaan login dibatasi sementara selama 10 menit.'
          : 'Username/NIS atau kata sandi pribadi tidak sesuai.',
      });
      return;
    }

    if (!found.isActive) {
      res.status(403).json({ error: 'Akun santri ini sedang dinonaktifkan administrator.' });
      return;
    }

    if (!found.isActivated) {
      res.status(403).json({
        error:
          'Akun santri belum diaktivasi. Silakan pilih tab Buat Akun Santri atau Aktivasi Akun untuk mengaktifkan akun terlebih dahulu.',
      });
      return;
    }

    const effectiveHash = store.getEffectivePasscodeHash(found);
    if (!effectiveHash) {
      res.status(400).json({
        error: 'Kata sandi awal portal belum dikonfigurasi.',
      });
      return;
    }

    if (!verifyPassword(password, effectiveHash)) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: found.id,
        aktorNama: found.nama,
        aktorRole: 'santri',
        target: `Santri ${found.kodeIdentitas}`,
        detail: `Password santri salah. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
          : `Password pribadi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
      });
      return;
    }

    clearFailedLogins(rateKey);
    found.lastLoginAt = store.getJakartaNowIso();
    const publicUser = store.toPublicUser(found);
    const token = createSessionToken(publicUser);
    store.addAuditLog({
      aksi: 'LOGIN_BERHASIL',
      kategori: 'Autentikasi',
      aktorId: found.id,
      aktorNama: found.nama,
      aktorRole: 'santri',
      target: `Santri ${found.username}`,
      detail: 'Login portal santri berhasil diverifikasi.',
      status: 'berhasil',
    });
    res.json({ token, user: publicUser });
  });

  router.get('/auth/santri-onboarding/options', (req, res) => {
    const ip = getClientIp(req);
    if (!checkPublicReadRateLimit(`onboarding-opt:${ip}`, 60, 60_000)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
      return;
    }

    const eligibleSantri = store.santri
      .filter((s) => {
        if (s.status !== 'aktif') return false;
        const existingUser = store.users.find(
          (u) => u.role === 'santri' && u.santriId === s.id
        );
        return !existingUser || !existingUser.isActivated;
      })
      .map((s) => {
        const daerahMatch =
          (s.daerahId
            ? store.daerahAsrama.find((d) => d.id === s.daerahId)
            : undefined) ||
          store.daerahAsrama.find(
            (d) => d.namaDaerah.trim().toLowerCase() === s.asrama.trim().toLowerCase()
          );

        const kamarMatch =
          (s.kamarId ? store.kamarAsrama.find((k) => k.id === s.kamarId) : undefined) ||
          store.kamarAsrama.find(
            (k) =>
              (!daerahMatch || k.daerahId === daerahMatch.id) &&
              k.namaKamar.trim().toLowerCase() === s.kamar.trim().toLowerCase()
          );

        return {
          id: s.id,
          nama: s.nama,
          asrama: s.asrama,
          kamar: s.kamar,
          daerahId: daerahMatch?.id || s.daerahId || '',
          kamarId: kamarMatch?.id || s.kamarId || '',
          jenjang: s.jenjang,
        };
      });

    res.json({
      daerah: store.daerahAsrama.map((d) => ({
        id: d.id,
        namaDaerah: d.namaDaerah,
        komplek: d.komplek,
      })),
      kamar: store.kamarAsrama.map((k) => ({
        id: k.id,
        daerahId: k.daerahId,
        namaKamar: k.namaKamar,
      })),
      santri: eligibleSantri,
    });
  });

  router.post('/auth/santri-onboarding/verify', (req, res) => {
    const santriId = cleanStr(req.body?.santriId, 60);
    const nis = cleanStr(req.body?.nis, 40);

    if (!santriId || !nis) {
      res.status(400).json({ error: 'Pilih nama santri dan masukkan NIS untuk verifikasi.' });
      return;
    }

    const rateKey = `onboarding-verify:${getClientIp(req)}:${santriId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      res.status(429).json({
        error: `Terlalu banyak percobaan verifikasi NIS gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    const santri = store.santri.find((s) => s.id === santriId && s.status === 'aktif');
    if (!santri) {
      recordFailedLogin(rateKey);
      res.status(400).json({ error: 'Data santri aktif tidak ditemukan.' });
      return;
    }

    const existingUser = store.users.find(
      (u) => u.role === 'santri' && u.santriId === santri.id
    );
    if (existingUser?.isActivated) {
      res.status(403).json({
        error: 'Akun santri ini sudah aktif. Silakan masuk melalui tab Masuk Akun.',
      });
      return;
    }

    if (santri.nis.trim().toLowerCase() !== nis.trim().toLowerCase()) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'ONBOARDING_VERIFY_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: santri.nama,
        aktorRole: 'anonim',
        target: santri.id,
        detail: `Verifikasi NIS santri gagal pada onboarding mandiri. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 400).json({
        error: fail.locked
          ? 'Percobaan verifikasi dibatasi sementara selama 10 menit.'
          : `NIS tidak sesuai dengan catatan resmi santri. Sisa percobaan: ${fail.remainingAttempts}.`,
      });
      return;
    }

    clearFailedLogins(rateKey);
    const suggestedUsername = generateSantriUsername(santri.nama, santri.nis, existingUser?.id);

    res.json({
      ok: true,
      santri: {
        id: santri.id,
        nama: santri.nama,
        asrama: santri.asrama,
        kamar: santri.kamar,
        jenjang: santri.jenjang,
        namaKelas: santri.namaKelas || santri.jenjang,
      },
      suggestedUsername,
    });
  });

  router.post('/auth/santri-onboarding/complete', (req, res) => {
    const santriId = cleanStr(req.body?.santriId, 60);
    const nis = cleanStr(req.body?.nis, 40);
    const passwordBaru = typeof req.body?.passwordBaru === 'string' ? req.body.passwordBaru.trim() : '';

    if (!santriId || !nis || !passwordBaru) {
      res.status(400).json({ error: 'Data santri, NIS, dan kata sandi baru wajib diisi.' });
      return;
    }

    if (passwordBaru.length < 8 || passwordBaru.length > 72) {
      res.status(400).json({
        error: 'Kata sandi baru wajib minimal 8 karakter dan maksimal 72 karakter.',
      });
      return;
    }

    const rateKey = `onboarding-complete:${getClientIp(req)}:${santriId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      res.status(429).json({
        error: `Terlalu banyak percobaan pembuatan akun gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    const santri = store.santri.find((s) => s.id === santriId && s.status === 'aktif');
    if (!santri) {
      recordFailedLogin(rateKey);
      res.status(400).json({ error: 'Data santri aktif tidak ditemukan.' });
      return;
    }

    const existingUser = store.users.find(
      (u) => u.role === 'santri' && u.santriId === santri.id
    );
    if (existingUser?.isActivated) {
      res.status(403).json({
        error: 'Akun santri ini sudah diaktivasi sebelumnya. Silakan masuk melalui Masuk Akun.',
      });
      return;
    }

    if (santri.nis.trim().toLowerCase() !== nis.trim().toLowerCase()) {
      const fail = recordFailedLogin(rateKey);
      res.status(fail.locked ? 429 : 403).json({
        error: fail.locked
          ? 'Percobaan dibatasi sementara selama 10 menit.'
          : 'Verifikasi NIS tidak cocok dengan data santri.',
      });
      return;
    }

    clearFailedLogins(rateKey);
    const generatedUsername = generateSantriUsername(santri.nama, santri.nis, existingUser?.id);
    const nowIso = store.getJakartaNowIso();
    const hashed = hashPassword(passwordBaru);

    let targetUser: StoredUserRecord;
    if (existingUser) {
      existingUser.username = generatedUsername;
      existingUser.nama = santri.nama;
      existingUser.kodeIdentitas = santri.nis;
      existingUser.unit = `${santri.asrama} · Kamar ${santri.kamar}`;
      existingUser.jabatan = `Santri ${santri.jenjang}`;
      existingUser.passwordHash = hashed;
      existingUser.activationCode = null;
      existingUser.isActivated = true;
      existingUser.isActive = true;
      existingUser.mustChangePassword = false;
      existingUser.lastLoginAt = nowIso;
      targetUser = existingUser;
    } else {
      targetUser = {
        id: genId('usr-snt'),
        username: generatedUsername,
        nama: santri.nama,
        role: 'santri',
        jabatan: `Santri ${santri.jenjang}`,
        unit: `${santri.asrama} · Kamar ${santri.kamar}`,
        kodeIdentitas: santri.nis,
        santriId: santri.id,
        passwordHash: hashed,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };
      store.users.push(targetUser);
    }

    const publicUser = store.toPublicUser(targetUser);
    const token = createSessionToken(publicUser);

    store.addAuditLog({
      aksi: 'ONBOARDING_AKUN_SANTRI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: 'santri',
      target: `${targetUser.username} (NIS ${santri.nis})`,
      detail: `Santri membuat akun mandiri dengan verifikasi NIS dan memperoleh username otomatis ${targetUser.username}.`,
      status: 'berhasil',
    });

    res.status(200).json({ token, user: publicUser });
  });

  // =========================================================================
  // STAFF SELF-ACTIVATION / ONBOARDING MANDIRI (DEWAN PENGASUH, PENGURUS, ASATIDZ)
  // =========================================================================

  router.get('/auth/staff-onboarding/options', (req, res) => {
    const ip = getClientIp(req);
    if (!checkPublicReadRateLimit(`staff-onboarding-opt:${ip}`, 60, 60_000)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
      return;
    }

    const enriched = store.getEnrichedStaffList();
    const eligible = enriched
      .filter((st) => !st.isActivated)
      .map((st) => {
        const ranahList = getStaffRanahList(st);
        return {
          id: st.id,
          nip: st.nip,
          nama: st.nama,
          ranah: ranahList[0],
          ranahList,
          role: ranahList[0],
          roles: ranahList,
          jabatan: st.jabatan,
          bidang: st.bidang,
          bidangPengurus: st.bidangPengurus ?? '',
          ...(st.pengurusTasks?.length ? { pengurusTasks: st.pengurusTasks } : {}),
        };
      });

    res.json({
      staf: eligible,
      bidangOptions: PENGURUS_BIDANG_OPTIONS,
    });
  });

  router.post('/auth/staff-onboarding/preview', (req, res) => {
    const ip = getClientIp(req);
    if (!checkPublicReadRateLimit(`staff-onboarding-prev:${ip}`, 60, 60_000)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
      return;
    }

    const staffId = cleanStr(req.body?.staffId, 60);
    const ranah = cleanStr(req.body?.ranah, 30);
    if (!staffId || !isStaffRanah(ranah)) {
      res.status(400).json({ error: 'Pilih ranah dan nama staf yang terdaftar terlebih dahulu.' });
      return;
    }

    const found = store
      .getEnrichedStaffList()
      .find((s) => s.id === staffId && getStaffRanahList(s).includes(ranah));
    if (!found) {
      res.status(404).json({ error: 'Data SDM staf pada ranah tersebut tidak ditemukan.' });
      return;
    }
    if (found.isActivated) {
      res.status(403).json({
        error: 'Akun staf ini sudah diaktivasi sebelumnya. Silakan masuk melalui tab Staf.',
      });
      return;
    }

    const suggestedUsername = generateStaffUsername(
      found.nama,
      found.nip,
      found.linkedUserId ?? undefined
    );
    const foundRanahList = getStaffRanahList(found);

    res.json({
      ok: true,
      staff: {
        id: found.id,
        nip: found.nip,
        nama: found.nama,
        ranah,
        ranahList: foundRanahList,
        jabatan: found.jabatan,
        bidang: found.bidang,
        bidangPengurus: found.bidangPengurus ?? '',
        ...(found.pengurusTasks?.length ? { pengurusTasks: found.pengurusTasks } : {}),
      },
      suggestedUsername,
    });
  });

  router.post('/auth/staff-onboarding/complete', async (req, res) => {
    const staffId = cleanStr(req.body?.staffId, 60);
    const ranah = cleanStr(req.body?.ranah, 30) as StaffRanah;
    const bidangPengurusRaw = cleanStr(req.body?.bidangPengurus, 100);
    const passwordBaru =
      typeof req.body?.passwordBaru === 'string' ? req.body.passwordBaru.trim() : '';

    if (!staffId || !isStaffRanah(ranah)) {
      res.status(400).json({ error: 'Ranah dan data SDM staf wajib dipilih dengan valid.' });
      return;
    }
    if (ranah === 'pengurus' && bidangPengurusRaw.length < 2) {
      res.status(400).json({
        error: 'Staf Pengurus wajib memilih atau mengisi Bidang Kepengurusan terlebih dahulu.',
      });
      return;
    }
    if (passwordBaru.length < 8 || passwordBaru.length > 72) {
      res.status(400).json({
        error: 'Kata sandi baru wajib minimal 8 karakter dan maksimal 72 karakter.',
      });
      return;
    }

    const rateKey = `staff-onboarding-complete:${getClientIp(req)}:${staffId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      res.status(429).json({
        error: `Terlalu banyak percobaan aktivasi gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    const enrichedMatch = store
      .getEnrichedStaffList()
      .find((s) => s.id === staffId && getStaffRanahList(s).includes(ranah));
    const rawStaff = store.staff.find((s) => s.id === staffId);
    if (!enrichedMatch || !rawStaff) {
      recordFailedLogin(rateKey);
      res.status(404).json({ error: 'Data SDM tidak ditemukan dalam Master SDM Superadmin.' });
      return;
    }
    if (enrichedMatch.isActivated) {
      res.status(403).json({
        error: 'Akun staf ini sudah aktif sebelumnya. Silakan login melalui formulir Staf.',
      });
      return;
    }

    clearFailedLogins(rateKey);
    const assignedRanahList = getStaffRanahList(rawStaff);
    const primaryRole: StaffRanah = assignedRanahList[0];

    const generatedUsername = generateStaffUsername(
      rawStaff.nama,
      rawStaff.nip,
      enrichedMatch.linkedUserId ?? undefined
    );
    const nowIso = store.getJakartaNowIso();
    const hashed = hashPassword(passwordBaru);
    const finalBidangPengurus = assignedRanahList.includes('pengurus')
      ? bidangPengurusRaw || rawStaff.bidangPengurus || (ranah === 'pengurus' ? rawStaff.bidang : undefined)
      : undefined;

    const existingLinked = enrichedMatch.linkedUserId
      ? store.users.find((u) => u.id === enrichedMatch.linkedUserId)
      : undefined;

    const defaultUnit =
      primaryRole === 'dewan_pengasuh'
        ? 'Dewan Pengasuh'
        : primaryRole === 'asatidz'
        ? 'Bidang Pendidikan & Diniyah'
        : finalBidangPengurus || 'Kesekretariatan & Pengurus';

    const assignedPengurusTasks = assignedRanahList.includes('pengurus')
      ? extractValidPengurusTasks(rawStaff.pengurusTasks)
      : [];

    let targetUser: StoredUserRecord;
    if (existingLinked) {
      existingLinked.username = generatedUsername;
      existingLinked.nama = rawStaff.nama;
      existingLinked.role = primaryRole;
      existingLinked.roles = assignedRanahList;
      existingLinked.jabatan = rawStaff.jabatan;
      existingLinked.unit = defaultUnit;
      if (finalBidangPengurus) {
        existingLinked.bidangPengurus = finalBidangPengurus;
      }
      existingLinked.pengurusTasks =
        assignedPengurusTasks.length > 0 ? assignedPengurusTasks : undefined;
      existingLinked.komplek = rawStaff.komplek ?? 'Semua';
      existingLinked.kodeIdentitas = rawStaff.nip;
      existingLinked.passwordHash = hashed;
      existingLinked.activationCode = null;
      existingLinked.isActivated = true;
      existingLinked.isActive = true;
      existingLinked.mustChangePassword = false;
      existingLinked.lastLoginAt = nowIso;
      targetUser = existingLinked;
    } else {
      targetUser = {
        id: genId(`usr-${primaryRole}`),
        username: generatedUsername,
        nama: rawStaff.nama,
        role: primaryRole,
        roles: assignedRanahList,
        jabatan: rawStaff.jabatan,
        unit: defaultUnit,
        bidangPengurus: finalBidangPengurus,
        ...(assignedPengurusTasks.length > 0 ? { pengurusTasks: assignedPengurusTasks } : {}),
        komplek: rawStaff.komplek ?? 'Semua',
        kodeIdentitas: rawStaff.nip,
        passwordHash: hashed,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };
      store.users.unshift(targetUser);
    }

    rawStaff.ranah = primaryRole;
    rawStaff.ranahList = assignedRanahList;
    rawStaff.kategori =
      primaryRole === 'dewan_pengasuh'
        ? 'pengasuh'
        : primaryRole === 'asatidz'
        ? 'asatidz'
        : 'pengurus';
    if (finalBidangPengurus) {
      rawStaff.bidangPengurus = finalBidangPengurus;
    }
    rawStaff.linkedUserId = targetUser.id;
    rawStaff.isActivated = true;
    rawStaff.username = targetUser.username;

    const publicUser = store.toPublicUser(targetUser);
    const token = createSessionToken(publicUser);

    store.addAuditLog({
      aksi: 'AKTIVASI_AKUN_STAF_MANDIRI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: targetUser.role,
      target: `${targetUser.username} (ID ${rawStaff.nip})`,
      detail: `Aktivasi akun mandiri staf ranah ${assignedRanahList.join(', ')}${
        finalBidangPengurus ? ` · Bidang: ${finalBidangPengurus}` : ''
      } dengan username ${targetUser.username}.`,
      status: 'berhasil',
    });

    await store.flushNow();
    res.status(200).json({ token, user: publicUser });
  });

  router.get('/auth/wali-onboarding/lookup-nis', (req, res) => {
    const ip = getClientIp(req);
    if (!checkPublicReadRateLimit(`wali-nis-lookup:${ip}`, 40, 60_000)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
      return;
    }

    const nis = cleanStr(req.query?.nis, 40);
    if (!nis) {
      res.json({ found: false });
      return;
    }

    const cleanNis = nis.trim().toLowerCase();
    const child = store.santri.find(
      (s) => String(s?.nis ?? '').trim().toLowerCase() === cleanNis
    );

    if (!child) {
      res.json({ found: false });
      return;
    }

    if (child.status === 'pendaftar_baru') {
      res.json({ found: false, reason: 'pendaftar_baru' });
      return;
    }

    const nama = String(child.nama ?? '').trim();
    if (!nama) {
      res.json({ found: false });
      return;
    }

    const kelasLabel = String(child.namaKelas || child.jenjang || '').trim();
    const asramaLabel = [child.asrama, child.kamar]
      .filter((part) => Boolean(part && String(part).trim()))
      .map((part) => String(part).trim())
      .join(' ');
    const kelasAsrama = [kelasLabel, asramaLabel].filter(Boolean).join(' • ');

    res.json({
      found: true,
      santri: {
        nis: String(child.nis ?? '').trim(),
        nama,
        namaKelas: kelasLabel,
        asrama: String(child.asrama ?? '').trim(),
        kamar: String(child.kamar ?? '').trim(),
        kelasAsrama,
      },
    });
  });

  router.post('/auth/register-wali', (req, res) => {
    const namaWali = cleanStr(req.body?.namaWali, 120);
    const noWaWali = cleanStr(req.body?.noWaWali ?? req.body?.noWa ?? req.body?.kontakWali, 35);
    const hubunganRaw = cleanStr(req.body?.hubunganWali, 20);
    const hubunganWali: 'Ayah' | 'Ibu' | 'Wali' =
      hubunganRaw === 'Ayah' || hubunganRaw === 'Ibu' ? hubunganRaw : 'Wali';
    const password =
      typeof req.body?.password === 'string'
        ? req.body.password.trim()
        : typeof req.body?.passwordBaru === 'string'
        ? req.body.passwordBaru.trim()
        : '';

    const requestedPairs: Array<{ nis: string; namaSantri: string }> = [];
    const seenRequestedNis = new Set<string>();
    const pushPair = (rawNis: unknown, rawNama: unknown) => {
      const pNis = cleanStr(rawNis, 40);
      const pNama = cleanStr(rawNama, 120);
      if (!pNis || !pNama) return;
      const key = pNis.trim().toLowerCase();
      if (seenRequestedNis.has(key)) return;
      seenRequestedNis.add(key);
      requestedPairs.push({ nis: pNis, namaSantri: pNama });
    };

    if (Array.isArray(req.body?.children)) {
      for (const item of req.body.children) {
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          pushPair(rec.nis ?? rec.nisAnak, rec.namaSantri ?? rec.namaAnak ?? rec.nama);
        }
      }
    }
    if (requestedPairs.length === 0) {
      pushPair(req.body?.nis ?? req.body?.nisAnak, req.body?.namaSantri ?? req.body?.namaAnak);
    }

    if (requestedPairs.length === 0 || !namaWali || !password) {
      res.status(400).json({
        error: 'NIS anak, nama lengkap anak, nama lengkap wali, dan kata sandi wajib diisi.',
      });
      return;
    }

    if (password.length < 8 || password.length > 72) {
      res.status(400).json({
        error: 'Kata sandi baru wajib minimal 8 karakter dan maksimal 72 karakter.',
      });
      return;
    }

    const normText = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const rateKey = `register-wali:${getClientIp(req)}:${requestedPairs[0].nis.trim().toLowerCase()}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      res.status(429).json({
        error: `Terlalu banyak percobaan aktivasi wali gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    const matchedChildren: typeof store.santri = [];
    for (const pair of requestedPairs) {
      const cleanNis = pair.nis.trim().toLowerCase();
      const matched = store.santri.find(
        (s) =>
          s.nis.trim().toLowerCase() === cleanNis &&
          normText(s.nama) === normText(pair.namaSantri)
      );

      if (!matched) {
        const fail = recordFailedLogin(rateKey);
        store.addAuditLog({
          aksi: 'REGISTER_WALI_GAGAL',
          kategori: 'Autentikasi',
          aktorId: 'anonim',
          aktorNama: namaWali,
          aktorRole: 'anonim',
          target: `NIS ${pair.nis}`,
          detail: `Kecocokan NIS dan nama lengkap santri tidak ditemukan di Data Master. Sisa percobaan: ${fail.remainingAttempts}.`,
          status: 'ditolak',
        });
        res.status(fail.locked ? 429 : 400).json({
          error: fail.locked
            ? 'Percobaan verifikasi dibatasi sementara selama 10 menit.'
            : `NIS (${pair.nis}) dan Nama Lengkap Anak tidak cocok dengan Data Master pesantren. Sisa percobaan: ${fail.remainingAttempts}.`,
        });
        return;
      }

      if (matched.status === 'pendaftar_baru') {
        res.status(403).json({
          error: `Data santri ${matched.nama} masih berstatus pendaftar baru. Aktivasi akun wali tersedia setelah santri resmi aktif.`,
        });
        return;
      }
      if (!matchedChildren.some((c) => c.id === matched.id)) {
        matchedChildren.push(matched);
      }
    }

    const child = matchedChildren[0];
    const matchedChildIds = matchedChildren.map((c) => c.id);

    clearFailedLogins(rateKey);
    const nowIso = store.getJakartaNowIso();

    // Cek apakah sudah ada akun wali dengan namaWali yang sama
    const existingSameWali = store.users.find(
      (u) => u.role === 'wali_santri' && normText(u.nama) === normText(namaWali)
    );

    if (existingSameWali) {
      const existingAnakIds = Array.from(
        new Set([
          ...(Array.isArray(existingSameWali.anakIds) ? existingSameWali.anakIds : []),
          ...(Array.isArray(existingSameWali.santriIds) ? existingSameWali.santriIds : []),
          ...(existingSameWali.santriId ? [existingSameWali.santriId] : []),
        ])
      );
      const mergedAnakIds = Array.from(new Set([...existingAnakIds, ...matchedChildIds]));

      if (existingSameWali.isActivated) {
        const hasNewChild = matchedChildIds.some((cid) => !existingAnakIds.includes(cid));
        if (!hasNewChild) {
          res.status(409).json({
            error:
              'Akun wali untuk pasangan wali dan santri ini sudah diaktivasi. Silakan masuk melalui form Masuk Wali.',
          });
          return;
        }

        // Menautkan saudara kandung ke akun wali yang sudah aktif: wajib verifikasi sandi akun wali aktif tersebut
        const existingHash = store.getEffectivePasscodeHash(existingSameWali);
        if (!existingHash || !verifyPassword(password, existingHash)) {
          res.status(401).json({
            error:
              'Akun wali atas nama ini sudah aktif untuk anak sebelumnya. Untuk menautkan saudara kandung, masukkan kata sandi akun wali Anda yang sudah aktif.',
          });
          return;
        }

        if (!existingSameWali.isActive) {
          res.status(403).json({ error: 'Akun wali ini sedang dinonaktifkan administrator.' });
          return;
        }

        existingSameWali.anakIds = mergedAnakIds;
        existingSameWali.santriIds = mergedAnakIds;
        if (noWaWali) {
          existingSameWali.noWaWali = noWaWali;
        }
        existingSameWali.lastLoginAt = nowIso;

        const publicUser = store.toPublicUser(existingSameWali);
        const token = createSessionToken(publicUser);
        store.addAuditLog({
          aksi: 'TAUTKAN_SANTRI_WALI',
          kategori: 'Autentikasi',
          aktorId: existingSameWali.id,
          aktorNama: existingSameWali.nama,
          aktorRole: 'wali_santri',
          target: `${existingSameWali.username} -> ${matchedChildren.map((c) => `${c.nama} (${c.nis})`).join(', ')}`,
          detail: `Akun wali aktif menautkan saudara kandung (${matchedChildren.map((c) => c.nama).join(', ')}) dengan verifikasi kata sandi.`,
          status: 'berhasil',
        });
        res.status(200).json({ token, user: publicUser });
        return;
      }

      // Akun wali tersedia namun belum diaktivasi -> aktivasi sekarang
      const generatedUsername = generateWaliUsername(namaWali, child.nis, existingSameWali.id);
      existingSameWali.username = generatedUsername;
      existingSameWali.nama = namaWali;
      existingSameWali.anakIds = mergedAnakIds;
      existingSameWali.santriIds = mergedAnakIds;
      if (noWaWali) {
        existingSameWali.noWaWali = noWaWali;
        existingSameWali.unit = `Keluarga Santri · WA ${noWaWali}`;
      }
      existingSameWali.passwordHash = hashPassword(password);
      existingSameWali.activationCode = null;
      existingSameWali.isActivated = true;
      existingSameWali.isActive = true;
      existingSameWali.mustChangePassword = false;
      existingSameWali.lastLoginAt = nowIso;

      const publicUser = store.toPublicUser(existingSameWali);
      const token = createSessionToken(publicUser);
      store.addAuditLog({
        aksi: 'AKTIVASI_AKUN_WALI_MANDIRI',
        kategori: 'Autentikasi',
        aktorId: existingSameWali.id,
        aktorNama: existingSameWali.nama,
        aktorRole: 'wali_santri',
        target: `${existingSameWali.username} (Anak ${matchedChildren.map((c) => c.nis).join(', ')})`,
        detail: `Wali santri mengaktifkan akun mandiri untuk ${matchedChildren.map((c) => c.nama).join(', ')} dan memperoleh username ${existingSameWali.username}.`,
        status: 'berhasil',
      });
      res.status(200).json({ token, user: publicUser });
      return;
    }

    // Buat akun wali baru
    const generatedUsername = generateWaliUsername(namaWali, child.nis);
    let kodeIdentitas = `WS-${child.nis}`;
    let kodeCounter = 2;
    while (store.users.some((u) => u.kodeIdentitas.toLowerCase() === kodeIdentitas.toLowerCase())) {
      kodeIdentitas = `WS-${child.nis}-${kodeCounter}`;
      kodeCounter += 1;
    }

    const targetUser: StoredUserRecord = {
      id: genId('usr-wli'),
      username: generatedUsername,
      nama: namaWali,
      role: 'wali_santri',
      jabatan: `Wali Santri (${hubunganWali})`,
      unit: noWaWali
        ? `Keluarga Santri · WA ${noWaWali}`
        : `Keluarga Santri · ${child.kotaAsal || 'Al-Hikam'}`,
      kodeIdentitas,
      anakIds: matchedChildIds,
      santriIds: matchedChildIds,
      hubunganWali,
      noWaWali: noWaWali || undefined,
      passwordHash: hashPassword(password),
      activationCode: null,
      isActivated: true,
      isActive: true,
      mustChangePassword: false,
      lastLoginAt: nowIso,
    };

    store.users.unshift(targetUser);
    const publicUser = store.toPublicUser(targetUser);
    const token = createSessionToken(publicUser);

    store.addAuditLog({
      aksi: 'AKTIVASI_AKUN_WALI_MANDIRI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: 'wali_santri',
      target: `${targetUser.username} (Anak ${matchedChildren.map((c) => `${c.nama} · ${c.nis}`).join(', ')})`,
      detail: `Wali santri membuat akun mandiri dengan verifikasi data anak dan memperoleh username 2 kata ${targetUser.username}.`,
      status: 'berhasil',
    });

    res.status(201).json({ token, user: publicUser });
  });

  router.post(
    '/wali/children',
    requireAuth,
    requireRole(['wali_santri']),
    (req: AuthenticatedRequest, res) => {
      const nis = cleanStr(req.body?.nis ?? req.body?.nisAnak, 40);
      const namaSantri = cleanStr(req.body?.namaSantri ?? req.body?.namaAnak, 120);

      if (!nis || !namaSantri) {
        res.status(400).json({ error: 'NIS anak dan nama lengkap anak wajib diisi.' });
        return;
      }

      const rateKey = `wali-add-child:${getClientIp(req)}:${req.user!.id}`;
      const limit = checkLoginRateLimit(rateKey);
      if (!limit.allowed) {
        const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
        res.status(429).json({
          error: `Terlalu banyak percobaan tambah anak gagal. Coba lagi dalam ${mins} menit.`,
        });
        return;
      }

      const normText = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
      const cleanNis = nis.trim().toLowerCase();
      const child = store.santri.find(
        (s) =>
          s.nis.trim().toLowerCase() === cleanNis &&
          normText(s.nama) === normText(namaSantri)
      );

      if (!child) {
        const fail = recordFailedLogin(rateKey);
        store.addAuditLog({
          aksi: 'TAMBAH_ANAK_WALI_GAGAL',
          kategori: 'Autentikasi',
          aktorId: req.user!.id,
          aktorNama: req.user!.nama,
          aktorRole: req.user!.role,
          target: `NIS ${nis}`,
          detail: `Kecocokan NIS dan nama lengkap santri tidak ditemukan di Data Master. Sisa percobaan: ${fail.remainingAttempts}.`,
          status: 'ditolak',
        });
        res.status(fail.locked ? 429 : 400).json({
          error: fail.locked
            ? 'Percobaan verifikasi dibatasi sementara selama 10 menit.'
            : `NIS dan Nama Lengkap Anak tidak cocok dengan Data Master pesantren. Sisa percobaan: ${fail.remainingAttempts}.`,
        });
        return;
      }

      if (child.status === 'pendaftar_baru') {
        res.status(403).json({
          error:
            'Data santri masih berstatus pendaftar baru. Penautan anak tersedia setelah santri resmi aktif.',
        });
        return;
      }

      const targetUser = store.users.find((u) => u.id === req.user!.id);
      if (!targetUser) {
        res.status(404).json({ error: 'Akun wali tidak ditemukan.' });
        return;
      }

      clearFailedLogins(rateKey);
      const existingRawIds = [
        ...(Array.isArray(targetUser.anakIds) ? targetUser.anakIds : []),
        ...(Array.isArray(targetUser.santriIds) ? targetUser.santriIds : []),
        ...(targetUser.santriId ? [targetUser.santriId] : []),
      ].filter((v): v is string => typeof v === 'string' && v.trim() !== '');

      const existingCanonicalIds = Array.from(
        new Set(
          existingRawIds.map((ref) => {
            const matched = store.santri.find((s) => s.id === ref || s.nis === ref);
            return matched ? matched.id : ref;
          })
        )
      );

      if (existingCanonicalIds.includes(child.id)) {
        res.status(409).json({ error: 'Ananda tersebut sudah tertaut ke akun Wali Anda.' });
        return;
      }

      const mergedIds = Array.from(new Set([...existingCanonicalIds, child.id]));
      targetUser.anakIds = mergedIds;
      targetUser.santriIds = mergedIds;
      const publicUser = store.toPublicUser(targetUser);

      store.addAuditLog({
        aksi: 'TAMBAH_ANAK_WALI',
        kategori: 'Autentikasi',
        aktorId: targetUser.id,
        aktorNama: targetUser.nama,
        aktorRole: 'wali_santri',
        target: `${targetUser.username} -> ${child.nama} (${child.nis})`,
        detail: `Wali santri menambahkan tautan anak (${child.nama} · NIS ${child.nis}). Total anak tertaut: ${mergedIds.length}.`,
        status: 'berhasil',
      });

      res.status(200).json({
        user: publicUser,
        santri: {
          id: child.id,
          nis: child.nis,
          nama: child.nama,
          namaKelas: child.namaKelas,
          asrama: child.asrama,
          kamar: child.kamar,
        },
      });
    }
  );

  const handleWaliLoginRoute = (req: import('express').Request, res: import('express').Response) => {
    const identifier = cleanStr(
      req.body?.identifier || req.body?.username || req.body?.nisAnak || req.body?.nis,
      120
    );
    const password =
      typeof req.body?.password === 'string'
        ? req.body.password.trim()
        : typeof req.body?.kataSandi === 'string'
        ? req.body.kataSandi.trim()
        : '';

    if (!identifier || !password) {
      res.status(400).json({
        error: 'Username Wali atau NIS Anak dan Kata Sandi wajib diisi.',
      });
      return;
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const rateKey = `wali:${getClientIp(req)}:${cleanIdentifier}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      res.status(429).json({
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    // 1. Cek apakah identifier berupa NIS Anak di Data Master
    const matchedChildByNis = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === cleanIdentifier
    );

    if (matchedChildByNis) {
      const linkedWalis = store.users.filter(
        (u) =>
          u.role === 'wali_santri' &&
          Array.isArray(u.anakIds) &&
          u.anakIds.includes(matchedChildByNis.id)
      );
      const activatedWalis = linkedWalis.filter((u) => u.isActivated);

      if (activatedWalis.length === 0) {
        res.status(403).json({
          error:
            "Akun wali untuk NIS ini belum diaktivasi. Silakan tekan 'Buat Akun Wali' di bawah.",
        });
        return;
      }

      const activeWalis = activatedWalis.filter((u) => u.isActive);
      if (activeWalis.length === 0) {
        res.status(403).json({ error: 'Akun wali ini sedang dinonaktifkan administrator.' });
        return;
      }

      const matchedByPassword = activeWalis.find((w) => {
        const effHash = store.getEffectivePasscodeHash(w);
        return Boolean(effHash) && verifyPassword(password, effHash);
      });

      if (!matchedByPassword) {
        const anyHasHash = activeWalis.some((w) => Boolean(store.getEffectivePasscodeHash(w)));
        if (!anyHasHash) {
          res.status(400).json({ error: 'Kata sandi awal portal belum dikonfigurasi.' });
          return;
        }
        const fail = recordFailedLogin(rateKey);
        store.addAuditLog({
          aksi: 'LOGIN_GAGAL',
          kategori: 'Autentikasi',
          aktorId: activeWalis[0].id,
          aktorNama: activeWalis[0].nama,
          aktorRole: 'wali_santri',
          target: `NIS Anak ${matchedChildByNis.nis}`,
          detail: `Kata sandi wali salah saat login dengan NIS anak. Sisa percobaan: ${fail.remainingAttempts}.`,
          status: 'ditolak',
        });
        res.status(fail.locked ? 429 : 401).json({
          error: fail.locked
            ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
            : `Kata sandi wali tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        });
        return;
      }

      clearFailedLogins(rateKey);
      matchedByPassword.lastLoginAt = store.getJakartaNowIso();
      const publicUser = store.toPublicUser(matchedByPassword);
      const token = createSessionToken(publicUser);
      store.addAuditLog({
        aksi: 'LOGIN_BERHASIL',
        kategori: 'Autentikasi',
        aktorId: matchedByPassword.id,
        aktorNama: matchedByPassword.nama,
        aktorRole: 'wali_santri',
        target: `NIS Anak ${matchedChildByNis.nis}`,
        detail: `Login wali (${matchedByPassword.username}) berhasil via NIS anak.`,
        status: 'berhasil',
      });
      res.json({ token, user: publicUser });
      return;
    }

    // 2. Cek berdasarkan username wali atau kodeIdentitas
    const found = store.users.find(
      (u) =>
        u.role === 'wali_santri' &&
        (u.username.trim().toLowerCase() === cleanIdentifier ||
          u.kodeIdentitas.trim().toLowerCase() === cleanIdentifier)
    );

    if (!found) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: identifier,
        aktorRole: 'anonim',
        target: `Wali ${identifier}`,
        detail: 'Username wali atau NIS anak tidak ditemukan.',
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Percobaan login dibatasi sementara selama 10 menit.'
          : 'Username wali / NIS anak atau kata sandi tidak sesuai.',
      });
      return;
    }

    if (!found.isActive) {
      res.status(403).json({ error: 'Akun wali ini sedang dinonaktifkan administrator.' });
      return;
    }

    if (!found.isActivated) {
      res.status(403).json({
        error:
          "Akun wali untuk NIS ini belum diaktivasi. Silakan tekan 'Buat Akun Wali' di bawah.",
      });
      return;
    }

    const effectiveHash = store.getEffectivePasscodeHash(found);
    if (!effectiveHash) {
      res.status(400).json({ error: 'Kata sandi awal portal belum dikonfigurasi.' });
      return;
    }

    if (!verifyPassword(password, effectiveHash)) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: found.id,
        aktorNama: found.nama,
        aktorRole: 'wali_santri',
        target: `Wali ${found.username}`,
        detail: `Password wali salah. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
          : `Kata sandi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
      });
      return;
    }

    clearFailedLogins(rateKey);
    found.lastLoginAt = store.getJakartaNowIso();
    const publicUser = store.toPublicUser(found);
    const token = createSessionToken(publicUser);
    store.addAuditLog({
      aksi: 'LOGIN_BERHASIL',
      kategori: 'Autentikasi',
      aktorId: found.id,
      aktorNama: found.nama,
      aktorRole: 'wali_santri',
      target: `Wali ${found.username}`,
      detail: `Login wali (${found.hubunganWali ?? 'Wali'}) berhasil diverifikasi.`,
      status: 'berhasil',
    });
    res.json({ token, user: publicUser });
  };

  router.post('/auth/login/wali', handleWaliLoginRoute);

  router.post('/auth/login', (req, res) => {
    const ranah = cleanStr(req.body?.ranah || req.body?.role, 30).toLowerCase();
    if (ranah === 'staf') {
      handleStafLoginRoute(req, res);
      return;
    }
    if (!ranah || ranah === 'wali' || ranah === 'wali_santri') {
      handleWaliLoginRoute(req, res);
      return;
    }
    res.status(400).json({
      error: 'Gunakan endpoint login sesuai ranah (staf, santri, atau wali).',
    });
  });

  router.post('/auth/activate', (req, res) => {
    const jenis = cleanStr(req.body?.jenis, 20);
    const kodeAktivasi = cleanStr(req.body?.kodeAktivasi, 40).toUpperCase();
    const passwordBaru = typeof req.body?.passwordBaru === 'string' ? req.body.passwordBaru.trim() : '';

    if (!kodeAktivasi) {
      res.status(400).json({
        error:
          'Kode Aktivasi resmi dari pengurus wajib diisi. Akun tidak dapat dibuat hanya dengan nama atau NIS.',
      });
      return;
    }
    if (passwordBaru.length < 8 || passwordBaru.length > 72) {
      res.status(400).json({
        error: 'Password pribadi harus minimal 8 karakter dan maksimal 72 karakter.',
      });
      return;
    }

    const rateKey = `activate:${getClientIp(req)}:${kodeAktivasi}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan aktivasi gagal. Hubungi pengurus pesantren.',
      });
      return;
    }

    let targetUser: StoredUserRecord | undefined;

    if (jenis === 'santri') {
      const namaLengkap = cleanStr(req.body?.namaLengkap, 120);
      const nis = cleanStr(req.body?.nis, 40);
      if (!namaLengkap || !nis) {
        res.status(400).json({ error: 'Nama lengkap santri dan NIS wajib diisi.' });
        return;
      }
      targetUser = store.findStoredSantriUser(namaLengkap, nis);
    } else if (jenis === 'wali_santri') {
      const namaWali = cleanStr(req.body?.namaWali, 120);
      const namaAnak = cleanStr(req.body?.namaAnak, 120);
      const nisAnak = cleanStr(req.body?.nisAnak, 40);
      if (!namaWali || !namaAnak || !nisAnak) {
        res.status(400).json({
          error: 'Nama lengkap wali, nama lengkap anak, dan NIS anak wajib diisi.',
        });
        return;
      }
      const matched = store.findStoredWaliUser(namaWali, namaAnak, nisAnak);
      targetUser = matched?.user;
    } else {
      res.status(400).json({ error: 'Jenis aktivasi akun tidak valid.' });
      return;
    }

    if (
      !targetUser ||
      !targetUser.activationCode ||
      targetUser.activationCode.toUpperCase() !== kodeAktivasi
    ) {
      recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'AKTIVASI_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: cleanStr(req.body?.namaLengkap || req.body?.namaWali, 120) || 'Anonim',
        aktorRole: 'anonim',
        target: kodeAktivasi,
        detail: 'Kode aktivasi atau identitas pendaftar tidak cocok dengan data pengurus.',
        status: 'ditolak',
      });
      res.status(403).json({
        error:
          'Kode Aktivasi atau data identitas tidak cocok dengan persetujuan pengurus. Hubungi administrasi pesantren.',
      });
      return;
    }

    clearFailedLogins(rateKey);
    targetUser.passwordHash = hashPassword(passwordBaru);
    targetUser.isActivated = true;
    targetUser.mustChangePassword = false;
    targetUser.activationCode = null;
    targetUser.lastLoginAt = store.getJakartaNowIso();

    const publicUser = store.toPublicUser(targetUser);
    const token = createSessionToken(publicUser);

    store.addAuditLog({
      aksi: 'AKTIVASI_AKUN',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: targetUser.role,
      target: targetUser.kodeIdentitas,
      detail: 'Aktivasi akun pertama kali berhasil menggunakan kode aktivasi pengurus dan password pribadi di-hash.',
      status: 'berhasil',
    });

    res.status(200).json({ token, user: publicUser });
  });

  router.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.token) {
      revokeSessionToken(req.token);
    }
    if (req.user) {
      store.addAuditLog({
        aksi: 'LOGOUT',
        kategori: 'Autentikasi',
        aktorId: req.user.id,
        aktorNama: req.user.nama,
        aktorRole: req.user.role,
        target: req.user.kodeIdentitas,
        detail: 'Pengguna keluar dan token sesi dicabut di server.',
        status: 'berhasil',
      });
    }
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  router.patch('/account/profile/photo', requireAuth, (req: AuthenticatedRequest, res) => {
    const userRecord = store.users.find((u) => u.id === req.user!.id);
    if (!userRecord) {
      res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
      return;
    }
    const rawFotoUrl = typeof req.body?.fotoUrl === 'string' ? req.body.fotoUrl.trim() : '';
    if (rawFotoUrl !== '' && !isAllowedFotoUrl(rawFotoUrl)) {
      res.status(400).json({
        error:
          'Format foto profil tidak valid atau ukuran melebihi batas (maksimal 350 KB terkompresi).',
      });
      return;
    }

    userRecord.fotoUrl = rawFotoUrl || undefined;
    if (userRecord.role === 'santri' && userRecord.santriId) {
      const santriTarget = store.santri.find((s) => s.id === userRecord.santriId);
      if (santriTarget) {
        santriTarget.fotoUrl = rawFotoUrl;
      }
    }

    store.addAuditLog({
      aksi: rawFotoUrl ? 'PERBARUI_FOTO_PROFIL' : 'HAPUS_FOTO_PROFIL',
      kategori: 'Autentikasi',
      aktorId: req.user!.id,
      aktorNama: req.user!.nama,
      aktorRole: req.user!.role,
      target: req.user!.kodeIdentitas,
      detail: rawFotoUrl
        ? 'Pengguna memperbarui foto profil akun secara mandiri.'
        : 'Pengguna menghapus foto profil akun dan kembali ke avatar inisial.',
      status: 'berhasil',
    });

    res.json({ user: store.toPublicUser(userRecord) });
  });

  router.patch(
    '/account/profile/kitab',
    requireAuth,
    requireRole(['asatidz', 'pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const userRecord = store.users.find((u) => u.id === req.user!.id);
      if (!userRecord) {
        res.status(404).json({ error: 'Akun staf tidak ditemukan.' });
        return;
      }
      const rawList = Array.isArray(req.body?.kitabDiampuIds) ? req.body.kitabDiampuIds : [];
      if (rawList.length > 100) {
        res.status(400).json({ error: 'Maksimal 100 kitab dapat ditandai.' });
        return;
      }
      const validMapelIds = new Set(store.mataPelajaran.map((m) => m.id));
      const deduped: string[] = [];
      for (const item of rawList) {
        if (typeof item === 'string' && validMapelIds.has(item) && !deduped.includes(item)) {
          deduped.push(item);
        }
      }

      userRecord.kitabDiampuIds = deduped;
      store.addAuditLog({
        aksi: 'PERBARUI_KITAB_DIAMPU',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${deduped.length} Kitab / Mapel`,
        detail: `Memperbarui daftar kitab/mata pelajaran yang diampu oleh ${req.user!.nama}.`,
        status: 'berhasil',
      });

      res.json({ user: store.toPublicUser(userRecord) });
    }
  );

  // =========================================================================
  // OVERVIEW SUMMARY (ROLE-SCOPED)
  // =========================================================================

  router.get('/overview', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const scopedIds = getScopedSantriIds(user);

    const visibleSantri = scopedIds
      ? store.santri.filter((s) => scopedIds.includes(s.id))
      : store.santri;

    const visibleIzin = scopedIds
      ? store.perizinan.filter((p) => scopedIds.includes(p.santriId))
      : store.perizinan;

    const visibleTagihan = scopedIds
      ? store.tagihan.filter((t) => scopedIds.includes(t.santriId))
      : store.tagihan;

    const visibleHafalan = scopedIds
      ? store.hafalan.filter((h) => scopedIds.includes(h.santriId))
      : store.hafalan;

    const visibleNilai = scopedIds
      ? store.nilai.filter((n) => scopedIds.includes(n.santriId))
      : store.nilai;

    const visibleAbsensi = scopedIds
      ? store.absensi.filter((a) => scopedIds.includes(a.santriId))
      : store.absensi;

    const totalPemasukan = store.kas
      .filter((k) => k.jenis === 'pemasukan')
      .reduce((acc, k) => acc + k.nominal, 0);
    const totalPengeluaran = store.kas
      .filter((k) => k.jenis === 'pengeluaran')
      .reduce((acc, k) => acc + k.nominal, 0);

    const rataNilai =
      visibleNilai.length > 0
        ? Math.round(
            (visibleNilai.reduce((acc, n) => acc + n.nilaiAkhir, 0) / visibleNilai.length) * 10
          ) / 10
        : 0;

    const hadirCount = visibleAbsensi.filter((a) => a.status === 'hadir').length;
    const persentaseHadir =
      visibleAbsensi.length > 0 ? Math.round((hadirCount / visibleAbsensi.length) * 100) : 100;

    const canSeeKasUtama =
      userHasRole(user, 'superadmin') ||
      (userHasRole(user, 'dewan_pengasuh') && store.keuanganConfig.tampilkanKasUtamaKePengasuh) ||
      (userHasRole(user, 'pengurus') && hasPengurusCapability(user, 'kas_utama'));

    const canSeeKasSantri =
      userHasRole(user, 'superadmin') ||
      userHasRole(user, 'dewan_pengasuh') ||
      userHasRole(user, 'pengurus');

    const currentPeriode = store.getJakartaTodayDate().slice(0, 7);
    const activeSantriList = store.santri.filter((s) => s.status === 'aktif');
    const kasSantriPeriodeIni = store.kasSantri.filter((k) => k.periode === currentPeriode);
    const kasSantriLunasPeriode = activeSantriList.filter((s) =>
      kasSantriPeriodeIni.some((k) => k.santriId === s.id && k.status === 'lunas')
    ).length;
    const totalKasSantriTerkumpul = store.kasSantri
      .filter((k) => k.status === 'lunas')
      .reduce((acc, k) => acc + k.nominal, 0);

    const visibleStaff = store.staff;

    res.json({
      role: user.role,
      metrics: {
        totalSantriAktif: visibleSantri.filter((s) => s.status === 'aktif').length,
        totalPendaftarBaru: visibleSantri.filter((s) => s.status === 'pendaftar_baru').length,
        totalAsatidz: visibleStaff.filter((s) => getStaffRanahList(s).includes('asatidz')).length,
        totalPengurus: visibleStaff.filter((s) => getStaffRanahList(s).includes('pengurus')).length,
        izinSedangKeluar: visibleIzin.filter((i) => i.status === 'sedang_keluar').length,
        izinMenunggu: visibleIzin.filter((i) => i.status === 'menunggu_persetujuan').length,
        izinTerlambat: visibleIzin.filter((i) => i.status === 'kembali_terlambat').length,
        verifikasiManualCount: visibleIzin.filter(
          (i) => i.metodeVerifikasiKeluar === 'manual' || i.metodeVerifikasiKembali === 'manual'
        ).length,
        persentaseHadir,
        rataNilai,
        hafalanMenungguUji: visibleHafalan.filter((h) => h.statusVerifikasi === 'menunggu').length,
        tagihanBelumBayar: canSeeKasUtama || user.role === 'wali_santri' || user.role === 'santri'
          ? visibleTagihan.filter((t) => t.status === 'belum_bayar').length
          : 0,
        tagihanMenungguVerifikasi: canSeeKasUtama || user.role === 'wali_santri' || user.role === 'santri'
          ? visibleTagihan.filter((t) => t.status === 'menunggu_verifikasi').length
          : 0,
        kasUtamaVisible: canSeeKasUtama,
        tampilkanKasUtamaKePengasuh: store.keuanganConfig.tampilkanKasUtamaKePengasuh,
        saldoKas: canSeeKasUtama ? totalPemasukan - totalPengeluaran : null,
        totalPemasukan: canSeeKasUtama ? totalPemasukan : null,
        totalPengeluaran: canSeeKasUtama ? totalPengeluaran : null,
        kasSantriSummary: canSeeKasSantri
          ? {
              periode: currentPeriode,
              nominalIuran: 10000,
              totalTerkumpul: totalKasSantriTerkumpul,
              jumlahLunasPeriode: kasSantriLunasPeriode,
              totalSantriAktif: activeSantriList.length,
            }
          : null,
      },
    });
  });

  // =========================================================================
  // SANTRI & PSB ROUTES
  // =========================================================================

  const computeNextSequentialNis = (santriList: SantriRecord[]): string => {
    let maxNumericNis = 0;
    const usedSet = new Set<string>();
    for (const s of santriList) {
      const raw = (s.nis || '').trim();
      if (!raw) continue;
      usedSet.add(raw.toLowerCase());
      if (/^\d{1,5}$/.test(raw)) {
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed > maxNumericNis) {
          maxNumericNis = parsed;
        }
      }
    }
    let candidateNum = maxNumericNis > 0 ? maxNumericNis + 1 : 1;
    let candidate = String(candidateNum).padStart(4, '0');
    while (usedSet.has(candidate.toLowerCase())) {
      candidateNum += 1;
      candidate = String(candidateNum).padStart(4, '0');
    }
    return candidate;
  };

  router.get('/santri', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.santri.filter((s) => scopedIds.includes(s.id))
      : store.santri;
    res.json({ data: list });
  });

  router.get(
    '/santri/next-nis',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (_req: AuthenticatedRequest, res) => {
      res.json({ nextNis: computeNextSequentialNis(store.santri) });
    }
  );

  router.post(
    '/santri',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      if (
        !userHasRole(req.user!, 'superadmin') &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        userHasRole(req.user!, 'pengurus') &&
        !hasPengurusCapability(req.user!, 'psb_admin')
      ) {
        res.status(403).json({
          error: 'Akses ditolak: Pendaftaran Santri Baru (PSB) hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB.',
        });
        return;
      }
      const nama = cleanStr(req.body?.nama, 120);
      const jenisKelamin: 'Putra' | 'Putri' =
        req.body?.jenisKelamin === 'Putri' ? 'Putri' : 'Putra';
      const daerahId = cleanStr(req.body?.daerahId, 60);
      const kamarId = cleanStr(req.body?.kamarId, 60);

      const kamarObj = store.kamarAsrama.find((k) => k.id === kamarId);
      const daerahObj =
        store.daerahAsrama.find((d) => d.id === daerahId) ??
        (kamarObj
          ? store.daerahAsrama.find(
              (d) => d.id === kamarObj.daerahId || d.namaDaerah === kamarObj.namaDaerah
            )
          : undefined);

      const asrama =
        daerahObj?.namaDaerah ||
        kamarObj?.namaDaerah ||
        cleanStr(req.body?.asrama, 80) ||
        (jenisKelamin === 'Putri' ? 'Asrama Khadijah' : 'Asrama Al-Farabi');
      const kamar = kamarObj?.namaKamar || cleanStr(req.body?.kamar, 40) || '101';

      const jenjang = cleanStr(req.body?.jenjang, 60) || 'Tsanawiyah / VII';
      const kelasId = cleanStr(req.body?.kelasId, 40);
      const namaWali = cleanStr(req.body?.namaWali, 120);
      const kontakWali = cleanStr(req.body?.kontakWali, 50) || '-';
      const angkatan = cleanStr(req.body?.angkatan, 30) || '2026/2027';
      const statusMasuk = req.body?.statusMasuk === 'PINDAHAN' ? 'PINDAHAN' : 'BARU';
      const tempatLahir = cleanStr(req.body?.tempatLahir, 80);
      const tanggalLahir = cleanStr(req.body?.tanggalLahir, 20);
      const nik = cleanStr(req.body?.nik, 30);
      const noKk = cleanStr(req.body?.noKk, 30);
      const provinsi = cleanStr(req.body?.provinsi, 80);
      const kabupaten = cleanStr(req.body?.kabupaten, 80);
      const kecamatan = cleanStr(req.body?.kecamatan, 80);
      const desa = cleanStr(req.body?.desa, 80);
      const jalan = cleanStr(req.body?.jalan, 160);
      const namaAyah = cleanStr(req.body?.namaAyah, 120);
      const namaIbu = cleanStr(req.body?.namaIbu, 120);
      const fotoUrl =
        typeof req.body?.fotoUrl === 'string' && req.body.fotoUrl.length <= 350000
          ? req.body.fotoUrl
          : undefined;

      const kotaAsal =
        cleanStr(req.body?.kotaAsal, 80) ||
        kabupaten ||
        provinsi ||
        'Indonesia';

      const status =
        req.body?.status === 'aktif' || req.body?.status === 'pendaftar_baru'
          ? req.body.status
          : 'aktif';

      if (!nama || !namaWali) {
        res.status(400).json({ error: 'Nama lengkap santri dan nama wali wajib diisi.' });
        return;
      }

      const kelasObj = store.kelas.find((k) => k.id === kelasId);
      if (!kelasObj) {
        res.status(400).json({ error: 'Silakan pilih Kelas / Halaqah tujuan terlebih dahulu.' });
        return;
      }

      const isAdminActor = userHasRole(req.user!, 'superadmin');
      const manualNisOverride = isAdminActor && req.body?.manualNisOverride === true;
      const requestedNis = cleanStr(req.body?.nis, 30);

      let nis: string;
      if (manualNisOverride && requestedNis) {
        if (store.santri.some((s) => s.nis.trim().toLowerCase() === requestedNis.toLowerCase())) {
          res.status(409).json({
            error: `NIS ${requestedNis} sudah terdaftar di sistem. Gunakan NIS lain yang belum dipakai.`,
          });
          return;
        }
        nis = requestedNis;
      } else {
        nis = computeNextSequentialNis(store.santri);
      }

      const tahunParsed = Number.parseInt(angkatan.slice(0, 4), 10);
      const tahunMasuk = Number.isFinite(tahunParsed) && tahunParsed > 1400 ? tahunParsed : 2026;

      const newSantri: SantriRecord = {
        id: genId('snt'),
        nis,
        nama,
        jenisKelamin,
        asrama,
        kamar,
        daerahId: daerahObj?.id,
        kamarId: kamarObj?.id,
        jenjang,
        kelasId: kelasObj.id,
        namaKelas: kelasObj.namaKelas,
        waliId: genId('wali'),
        namaWali,
        kontakWali,
        status,
        tahunMasuk,
        angkatan,
        statusMasuk,
        tempatLahir,
        tanggalLahir,
        nik,
        noKk,
        provinsi,
        kabupaten,
        kecamatan,
        desa,
        jalan,
        namaAyah,
        namaIbu,
        fotoUrl,
        qrCodeToken: store.generateOpaqueQrToken(),
        poinKedisiplinan: 100,
        targetJuz: normalizeTargetJuzValue(req.body?.targetJuz),
        targetJuzExplicit: normalizeTargetJuzValue(req.body?.targetJuz) !== null,
        tahfidzStatus:
          normalizeTahfidzStatus(req.body?.tahfidzStatus) ??
          (normalizeTargetJuzValue(req.body?.targetJuz) !== null ? 'aktif' : 'belum_diatur'),
        capaianJuz: 0,
        kotaAsal,
      };

      store.santri.unshift(newSantri);

      const activationCode = store.generateActivationCode('SNT');
      store.users.push({
        id: genId('usr-santri'),
        username: `santri.${nis}`,
        nama,
        role: 'santri',
        jabatan: `Santri ${jenjang}`,
        unit: `${asrama} · Kamar ${kamar}`,
        kodeIdentitas: nis,
        santriId: newSantri.id,
        passwordHash: '',
        activationCode,
        isActivated: false,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: null,
      });

      store.addAuditLog({
        aksi: 'PENDAFTARAN_SANTRI_BARU',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${nama} (NIS ${nis})`,
        detail: `Santri baru didaftarkan (${asrama} · Kamar ${kamar} · ${kelasObj.namaKelas}) dengan kode aktivasi ${activationCode}.`,
        status: 'berhasil',
      });

      res.status(201).json({ data: newSantri, activationCode });
    }
  );

  router.post(
    '/santri/bulk-import',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      if (
        !userHasRole(req.user!, 'superadmin') &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        userHasRole(req.user!, 'pengurus') &&
        !hasPengurusCapability(req.user!, 'psb_admin')
      ) {
        res.status(403).json({
          error:
            'Akses ditolak: Impor data santri hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB atau Superadmin.',
        });
        return;
      }

      const rawRows = Array.isArray(req.body?.rows)
        ? (req.body.rows as Record<string, unknown>[])
        : [];
      if (rawRows.length === 0) {
        res.status(400).json({ error: 'Tidak ada baris data santri untuk diimpor.' });
        return;
      }
      if (rawRows.length > 500) {
        res.status(400).json({ error: 'Maksimal 500 baris data santri per sekali impor.' });
        return;
      }

      const insertedList: SantriRecord[] = [];
      const errors: string[] = [];
      let skipped = 0;

      for (let i = 0; i < rawRows.length; i += 1) {
        const row = rawRows[i] || {};
        const rowNum = i + 2;
        const nama = cleanStr(row.nama, 120);
        if (!nama) {
          skipped += 1;
          errors.push(`Baris ${rowNum}: Nama santri kosong.`);
          continue;
        }

        const jkRaw = cleanStr(row.jenisKelamin, 20).toLowerCase();
        const jenisKelamin: 'Putra' | 'Putri' =
          jkRaw === 'putri' || jkRaw === 'p' || jkRaw === 'perempuan' ? 'Putri' : 'Putra';

        const requestedNis = cleanStr(row.nis, 30);
        let nis = requestedNis;
        if (!nis) {
          const nextNum = String(store.santri.length + insertedList.length + 101).padStart(3, '0');
          nis = `2026${jenisKelamin === 'Putri' ? '02' : '01'}${nextNum}`;
          while (store.santri.some((s) => s.nis === nis)) {
            nis = `${nis}1`;
          }
        } else if (store.santri.some((s) => s.nis === nis)) {
          skipped += 1;
          errors.push(`Baris ${rowNum}: NIS ${nis} (${nama}) sudah terdaftar.`);
          continue;
        }

        const kelasInput = cleanStr(row.kelas ?? row.namaKelas ?? row.kelasId, 100);
        let kelasObj = kelasInput
          ? store.kelas.find(
              (k) =>
                k.id === kelasInput ||
                k.namaKelas.toLowerCase() === kelasInput.toLowerCase()
            )
          : store.kelas[0];

        if (!kelasObj && kelasInput) {
          kelasObj = {
            id: genId('kls'),
            namaKelas: kelasInput,
            program: cleanStr(row.jenjang, 60) || '',
          };
          store.kelas.push(kelasObj);
        }

        const asramaInput = cleanStr(row.asrama, 80);
        const daerahObj = asramaInput
          ? store.daerahAsrama.find(
              (d) =>
                d.id === asramaInput ||
                d.namaDaerah.toLowerCase() === asramaInput.toLowerCase()
            )
          : undefined;
        const asrama =
          daerahObj?.namaDaerah ||
          asramaInput ||
          (jenisKelamin === 'Putri' ? 'Asrama Khadijah' : 'Asrama Al-Farabi');
        const kamar = cleanStr(row.kamar, 40) || '101';
        const jenjang = cleanStr(row.jenjang, 60) || 'Tsanawiyah / VII';
        const namaWali = cleanStr(row.namaWali, 120) || `Wali ${nama}`;
        const kontakWali = cleanStr(row.kontakWali, 50) || '-';
        const kotaAsal = cleanStr(row.kotaAsal, 80) || 'Indonesia';
        const statusRaw = cleanStr(row.status, 30).toLowerCase();
        const status: SantriRecord['status'] =
          statusRaw === 'cuti'
            ? 'cuti'
            : statusRaw === 'pendaftar_baru' || statusRaw === 'psb'
            ? 'pendaftar_baru'
            : 'aktif';

        const newSantri: SantriRecord = {
          id: genId('snt'),
          nis,
          nama,
          jenisKelamin,
          asrama,
          kamar,
          daerahId: daerahObj?.id,
          jenjang,
          kelasId: kelasObj?.id ?? '',
          namaKelas: kelasObj?.namaKelas ?? kelasInput,
          waliId: genId('wali'),
          namaWali,
          kontakWali,
          status,
          tahunMasuk: new Date().getFullYear(),
          qrCodeToken: store.generateOpaqueQrToken(),
          poinKedisiplinan: 100,
          targetJuz: normalizeTargetJuzValue(row.targetJuz),
          targetJuzExplicit: normalizeTargetJuzValue(row.targetJuz) !== null,
          tahfidzStatus:
            normalizeTahfidzStatus(row.tahfidzStatus) ??
            (normalizeTargetJuzValue(row.targetJuz) !== null ? 'aktif' : 'belum_diatur'),
          capaianJuz: 0,
          kotaAsal,
        };

        store.santri.unshift(newSantri);
        insertedList.push(newSantri);

        const activationCode = store.generateActivationCode('SNT');
        store.users.push({
          id: genId('usr-santri'),
          username: `santri.${nis}`,
          nama,
          role: 'santri',
          jabatan: `Santri ${jenjang}`,
          unit: `${asrama} · Kamar ${kamar}`,
          kodeIdentitas: nis,
          santriId: newSantri.id,
          passwordHash: '',
          activationCode,
          isActivated: false,
          isActive: true,
          mustChangePassword: true,
          lastLoginAt: null,
        });
      }

      store.addAuditLog({
        aksi: 'IMPOR_SANTRI_MASSAL',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${insertedList.length} Santri`,
        detail: `Impor massal data santri: ${insertedList.length} berhasil ditambahkan, ${skipped} dilewati.`,
        status: insertedList.length > 0 ? 'berhasil' : 'peringatan',
      });

      res.status(201).json({
        inserted: insertedList.length,
        skipped,
        errors: errors.slice(0, 20),
        data: insertedList,
      });
    }
  );

  router.patch(
    '/santri/me/photo',
    requireAuth,
    requireRole(['santri']),
    (req: AuthenticatedRequest, res) => {
      const santriId = req.user?.santriId;
      if (!santriId) {
        res.status(404).json({ error: 'Profil santri tidak tertaut pada akun ini.' });
        return;
      }

      const rawFotoUrl = typeof req.body?.fotoUrl === 'string' ? req.body.fotoUrl.trim() : '';
      if (rawFotoUrl !== '' && !isAllowedFotoUrl(rawFotoUrl)) {
        res.status(400).json({
          error:
            'Format foto profil tidak valid atau ukuran melebihi batas (maksimal 350 KB terkompresi).',
        });
        return;
      }

      const target = store.santri.find((s) => s.id === santriId);
      if (!target) {
        res.status(404).json({ error: 'Data santri tidak ditemukan.' });
        return;
      }

      target.fotoUrl = rawFotoUrl;
      const userRecord = store.users.find((u) => u.id === req.user!.id);
      if (userRecord) {
        userRecord.fotoUrl = rawFotoUrl || undefined;
      }
      store.addAuditLog({
        aksi: rawFotoUrl ? 'PERBARUI_FOTO_PROFIL_SANTRI' : 'HAPUS_FOTO_PROFIL_SANTRI',
        kategori: 'Autentikasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.nama} (NIS ${target.nis})`,
        detail: rawFotoUrl
          ? 'Santri memperbarui foto profil secara mandiri.'
          : 'Santri menghapus foto profil secara mandiri.',
        status: 'berhasil',
      });

      res.json({ data: target });
    }
  );

  router.patch(
    '/santri/me/face',
    requireAuth,
    requireRole(['santri']),
    (req: AuthenticatedRequest, res) => {
      const santriId = req.user?.santriId;
      if (!santriId) {
        res.status(404).json({ error: 'Profil santri tidak tertaut pada akun ini.' });
        return;
      }

      const target = store.santri.find((s) => s.id === santriId);
      if (!target) {
        res.status(404).json({ error: 'Data santri tidak ditemukan.' });
        return;
      }

      const rawDesc = req.body?.faceDescriptor;
      const rawThumb = req.body?.faceThumbnail;
      if (!isValidFaceDescriptor(rawDesc) || !isValidFaceThumbnail(rawThumb)) {
        res.status(400).json({
          error: 'Data pemindaian wajah atau thumbnail tidak valid. Ulangi perekaman wajah.',
        });
        return;
      }

      const normalizedDesc = l2NormalizeFaceDescriptor(rawDesc);
      target.faceEnrolled = true;
      target.faceSamples = appendSantriFaceSample(
        target.faceSamples,
        target.faceDescriptor,
        normalizedDesc
      );
      target.faceDescriptor = normalizedDesc;
      target.faceThumbnail = rawThumb.trim();
      target.faceEnrolledAt = new Date().toISOString();

      store.addAuditLog({
        aksi: 'DAFTAR_WAJAH_SANTRI_MANDIRI',
        kategori: 'Autentikasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.nama} (NIS ${target.nis})`,
        detail: 'Santri mendaftarkan/memperbarui profil pemindaian wajah secara mandiri.',
        status: 'berhasil',
      });

      res.json({ ok: true, data: target });
    }
  );

  router.patch(
    '/santri/me/biodata',
    requireAuth,
    requireRole(['santri']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body ?? {};
      const requestedSantriId =
        userHasRole(req.user!, 'superadmin') && typeof body.santriId === 'string' && body.santriId.trim()
          ? cleanStr(body.santriId, 60)
          : undefined;
      const santriId = requestedSantriId || req.user?.santriId;
      if (!santriId) {
        res.status(404).json({ error: 'Profil santri tidak tertaut pada akun ini.' });
        return;
      }
      const target = store.santri.find((s) => s.id === santriId);
      if (!target) {
        res.status(404).json({ error: 'Data santri tidak ditemukan.' });
        return;
      }
      const namaWali = cleanStr(body.namaWali, 120);
      if (!namaWali) {
        res.status(400).json({ error: 'Nama Wali Penanggung Jawab wajib diisi.' });
        return;
      }
      if (body.jenisKelamin === 'Putra' || body.jenisKelamin === 'Putri') {
        target.jenisKelamin = body.jenisKelamin;
      }
      if (typeof body.tempatLahir === 'string') target.tempatLahir = cleanStr(body.tempatLahir, 80);
      if (typeof body.tanggalLahir === 'string') target.tanggalLahir = cleanStr(body.tanggalLahir, 20);
      if (typeof body.nik === 'string') target.nik = cleanStr(body.nik, 30);
      if (typeof body.noKk === 'string') target.noKk = cleanStr(body.noKk, 30);
      if (typeof body.provinsi === 'string') target.provinsi = cleanStr(body.provinsi, 80);
      if (typeof body.kabupaten === 'string') target.kabupaten = cleanStr(body.kabupaten, 80);
      if (typeof body.kecamatan === 'string') target.kecamatan = cleanStr(body.kecamatan, 80);
      if (typeof body.desa === 'string') target.desa = cleanStr(body.desa, 80);
      if (typeof body.jalan === 'string') target.jalan = cleanStr(body.jalan, 160);
      if (typeof body.kotaAsal === 'string' && body.kotaAsal.trim()) {
        target.kotaAsal = cleanStr(body.kotaAsal, 80);
      } else if (typeof body.kabupaten === 'string' || typeof body.provinsi === 'string') {
        target.kotaAsal = target.kabupaten || target.provinsi || target.kotaAsal || 'Indonesia';
      }
      if (typeof body.namaAyah === 'string') target.namaAyah = cleanStr(body.namaAyah, 120);
      if (typeof body.namaIbu === 'string') target.namaIbu = cleanStr(body.namaIbu, 120);
      target.namaWali = namaWali;
      if (typeof body.kontakWali === 'string') target.kontakWali = cleanStr(body.kontakWali, 50) || '-';

      store.addAuditLog({
        aksi: 'PERBARUI_BIODATA_SANTRI_MANDIRI',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.nama} (NIS ${target.nis})`,
        detail: 'Santri memperbarui biodata diri dan wali secara mandiri.',
        status: 'berhasil',
      });
      res.json({ data: target });
    }
  );

  router.patch(
    '/santri/:id/face',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const target = store.santri.find((s) => s.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data santri tidak ditemukan.' });
        return;
      }

      if (
        !isTrueSuperadminAccount(req.user!) &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        userHasRole(req.user!, 'pengurus') &&
        (req.user!.komplek === 'Putra' || req.user!.komplek === 'Putri') &&
        target.jenisKelamin !== req.user!.komplek
      ) {
        res.status(403).json({
          error: `Akses ditolak. Akun pengurus hanya berwenang pada komplek santri ${req.user!.komplek}.`,
        });
        return;
      }

      const rawDesc = req.body?.faceDescriptor;
      const rawThumb = req.body?.faceThumbnail;
      if (!isValidFaceDescriptor(rawDesc) || !isValidFaceThumbnail(rawThumb)) {
        res.status(400).json({
          error: 'Data deskriptor wajah atau thumbnail tidak valid. Ulangi perekaman kamera.',
        });
        return;
      }

      const normalizedDesc = l2NormalizeFaceDescriptor(rawDesc);
      target.faceEnrolled = true;
      target.faceSamples = appendSantriFaceSample(
        target.faceSamples,
        target.faceDescriptor,
        normalizedDesc
      );
      target.faceDescriptor = normalizedDesc;
      target.faceThumbnail = rawThumb.trim();
      target.faceEnrolledAt = new Date().toISOString();

      store.addAuditLog({
        aksi: 'DAFTAR_WAJAH_SANTRI_GERBANG',
        kategori: 'Perizinan',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.nama} (NIS ${target.nis})`,
        detail: 'Petugas gerbang mendaftarkan/memperbarui profil wajah santri.',
        status: 'berhasil',
      });

      res.json({ ok: true, data: target });
    }
  );

  router.delete(
    '/santri/:id/face',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const target = store.santri.find((s) => s.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data santri tidak ditemukan.' });
        return;
      }

      if (
        !isTrueSuperadminAccount(req.user!) &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        userHasRole(req.user!, 'pengurus') &&
        (req.user!.komplek === 'Putra' || req.user!.komplek === 'Putri') &&
        target.jenisKelamin !== req.user!.komplek
      ) {
        res.status(403).json({
          error: `Akses ditolak. Akun pengurus hanya berwenang pada komplek santri ${req.user!.komplek}.`,
        });
        return;
      }

      target.faceEnrolled = false;
      delete target.faceDescriptor;
      delete target.faceSamples;
      delete target.faceThumbnail;
      delete target.faceEnrolledAt;

      store.addAuditLog({
        aksi: 'HAPUS_WAJAH_SANTRI_GERBANG',
        kategori: 'Perizinan',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.nama} (NIS ${target.nis})`,
        detail: 'Petugas gerbang menghapus profil wajah santri.',
        status: 'berhasil',
      });

      res.json({ ok: true, data: target });
    }
  );

  router.patch(
    '/santri/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const isSuperAdmin = isTrueSuperadminAccount(user);
      if (
        !isSuperAdmin &&
        !userHasRole(user, 'dewan_pengasuh') &&
        userHasRole(user, 'pengurus') &&
        !hasPengurusCapability(user, 'psb_admin')
      ) {
        res.status(403).json({
          error:
            'Akses ditolak: Perubahan data induk santri hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB.',
        });
        return;
      }

      const target = store.santri.find((s) => s.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data santri tidak ditemukan.' });
        return;
      }

      const body = req.body ?? {};
      if (
        !isSuperAdmin &&
        !userHasRole(user, 'dewan_pengasuh') &&
        userHasRole(user, 'pengurus') &&
        (user.komplek === 'Putra' || user.komplek === 'Putri')
      ) {
        if (target.jenisKelamin !== user.komplek) {
          res.status(403).json({
            error: `Akses ditolak. Akun pengurus hanya berwenang mengubah data santri komplek ${user.komplek}.`,
          });
          return;
        }
        if (
          (body.jenisKelamin === 'Putra' || body.jenisKelamin === 'Putri') &&
          body.jenisKelamin !== user.komplek
        ) {
          res.status(403).json({
            error: `Akses ditolak. Akun pengurus komplek ${user.komplek} tidak dapat mengubah jenis kelamin santri ke ${body.jenisKelamin}.`,
          });
          return;
        }
      }

      const prevNis = target.nis;

      if (typeof body.nis === 'string') {
        const nextNis = cleanStr(body.nis, 30);
        if (!nextNis) {
          res.status(400).json({ error: 'NIS santri tidak boleh kosong.' });
          return;
        }
        if (nextNis.toLowerCase() !== target.nis.trim().toLowerCase()) {
          if (!isSuperAdmin) {
            res.status(403).json({
              error: 'Akses ditolak: Perubahan NIS hanya dapat dilakukan oleh Superadmin / Admin.',
            });
            return;
          }
          const duplicateNis = store.santri.some(
            (s) => s.id !== target.id && s.nis.trim().toLowerCase() === nextNis.toLowerCase()
          );
          if (duplicateNis) {
            res.status(409).json({
              error: `NIS ${nextNis} sudah digunakan santri lain. Gunakan NIS yang unik.`,
            });
            return;
          }
          target.nis = nextNis;
        }
      }

      if (typeof body.nama === 'string' && body.nama.trim()) {
        target.nama = cleanStr(body.nama, 120);
      }
      if (body.jenisKelamin === 'Putra' || body.jenisKelamin === 'Putri') {
        target.jenisKelamin = body.jenisKelamin;
      }
      if (
        body.status &&
        ['aktif', 'cuti', 'alumni', 'pendaftar_baru'].includes(body.status)
      ) {
        target.status = body.status;
      }
      if (typeof body.jenjang === 'string' && body.jenjang.trim()) {
        target.jenjang = cleanStr(body.jenjang, 60);
      }
      if (typeof body.angkatan === 'string') {
        const nextAngkatan = cleanStr(body.angkatan, 30);
        target.angkatan = nextAngkatan || undefined;
        if (nextAngkatan) {
          const tahunParsed = Number.parseInt(nextAngkatan.slice(0, 4), 10);
          if (Number.isFinite(tahunParsed) && tahunParsed > 1400) {
            target.tahunMasuk = tahunParsed;
          }
        }
      }
      if (body.statusMasuk === 'BARU' || body.statusMasuk === 'PINDAHAN') {
        target.statusMasuk = body.statusMasuk;
      }
      if (typeof body.tempatLahir === 'string') {
        target.tempatLahir = cleanStr(body.tempatLahir, 80);
      }
      if (typeof body.tanggalLahir === 'string') {
        target.tanggalLahir = cleanStr(body.tanggalLahir, 20);
      }
      if (typeof body.nik === 'string') {
        target.nik = cleanStr(body.nik, 30);
      }
      if (typeof body.noKk === 'string') {
        target.noKk = cleanStr(body.noKk, 30);
      }
      if (typeof body.provinsi === 'string') {
        target.provinsi = cleanStr(body.provinsi, 80);
      }
      if (typeof body.kabupaten === 'string') {
        target.kabupaten = cleanStr(body.kabupaten, 80);
      }
      if (typeof body.kecamatan === 'string') {
        target.kecamatan = cleanStr(body.kecamatan, 80);
      }
      if (typeof body.desa === 'string') {
        target.desa = cleanStr(body.desa, 80);
      }
      if (typeof body.jalan === 'string') {
        target.jalan = cleanStr(body.jalan, 160);
      }
      if (typeof body.namaAyah === 'string') {
        target.namaAyah = cleanStr(body.namaAyah, 120);
      }
      if (typeof body.namaIbu === 'string') {
        target.namaIbu = cleanStr(body.namaIbu, 120);
      }
      if (typeof body.namaWali === 'string' && body.namaWali.trim()) {
        target.namaWali = cleanStr(body.namaWali, 120);
      }
      if (typeof body.kontakWali === 'string') {
        target.kontakWali = cleanStr(body.kontakWali, 50) || '-';
      }
      if (typeof body.kotaAsal === 'string' && body.kotaAsal.trim()) {
        target.kotaAsal = cleanStr(body.kotaAsal, 80);
      } else if (typeof body.kabupaten === 'string' || typeof body.provinsi === 'string') {
        target.kotaAsal = target.kabupaten || target.provinsi || target.kotaAsal || 'Indonesia';
      }
      if (body.fotoUrl === '' || body.fotoUrl === null) {
        target.fotoUrl = undefined;
      } else if (typeof body.fotoUrl === 'string' && body.fotoUrl.trim()) {
        const candidateFoto = body.fotoUrl.trim();
        if (!isAllowedFotoUrl(candidateFoto)) {
          res.status(400).json({ error: 'Format URL atau gambar pas foto santri tidak valid.' });
          return;
        }
        target.fotoUrl = candidateFoto;
      }
      if (typeof body.qrCodeToken === 'string' && body.qrCodeToken.trim()) {
        const nextQr = cleanStr(body.qrCodeToken, 80);
        const duplicateQr = store.santri.some(
          (s) => s.id !== target.id && s.qrCodeToken.trim().toLowerCase() === nextQr.toLowerCase()
        );
        if (duplicateQr) {
          res.status(409).json({ error: 'Token QR Kartu tersebut sudah dipakai santri lain.' });
          return;
        }
        target.qrCodeToken = nextQr;
      }

      if (typeof body.kelasId === 'string' && body.kelasId.trim()) {
        const kelasObj = store.kelas.find((k) => k.id === cleanStr(body.kelasId, 60));
        if (!kelasObj) {
          res.status(404).json({ error: 'Kelas / Halaqah tujuan tidak ditemukan.' });
          return;
        }
        target.kelasId = kelasObj.id;
        target.namaKelas = kelasObj.namaKelas;
      }

      if (typeof body.kamarId === 'string' && body.kamarId.trim()) {
        const kamarObj = store.kamarAsrama.find((k) => k.id === cleanStr(body.kamarId, 60));
        if (!kamarObj) {
          res.status(404).json({ error: 'Kamar asrama tujuan tidak ditemukan.' });
          return;
        }
        const daerahObj = store.daerahAsrama.find(
          (d) => d.id === kamarObj.daerahId || d.namaDaerah === kamarObj.namaDaerah
        );
        target.kamarId = kamarObj.id;
        target.kamar = kamarObj.namaKamar;
        target.daerahId = daerahObj?.id ?? kamarObj.daerahId;
        target.asrama = daerahObj?.namaDaerah ?? kamarObj.namaDaerah;
      } else if (typeof body.daerahId === 'string' && body.daerahId.trim()) {
        const daerahObj = store.daerahAsrama.find((d) => d.id === cleanStr(body.daerahId, 60));
        if (!daerahObj) {
          res.status(404).json({ error: 'Daerah / Asrama tujuan tidak ditemukan.' });
          return;
        }
        target.daerahId = daerahObj.id;
        target.asrama = daerahObj.namaDaerah;
        if (typeof body.kamar === 'string' && body.kamar.trim()) {
          target.kamar = cleanStr(body.kamar, 40);
        }
      } else {
        if (typeof body.asrama === 'string' && body.asrama.trim()) {
          target.asrama = cleanStr(body.asrama, 80);
        }
        if (typeof body.kamar === 'string' && body.kamar.trim()) {
          target.kamar = cleanStr(body.kamar, 40);
        }
      }

      const linkedUser = store.users.find(
        (u) =>
          u.role === 'santri' &&
          (u.santriId === target.id ||
            u.kodeIdentitas.trim().toLowerCase() === prevNis.trim().toLowerCase())
      );
      if (linkedUser) {
        linkedUser.nama = target.nama;
        linkedUser.kodeIdentitas = target.nis;
        if (linkedUser.username === `santri.${prevNis}`) {
          linkedUser.username = `santri.${target.nis}`;
        }
        linkedUser.jabatan = `Santri ${target.jenjang}`;
        linkedUser.unit = `${target.asrama} · Kamar ${target.kamar}`;
      }

      store.addAuditLog({
        aksi: 'UBAH_DATA_SANTRI',
        kategori: 'Administrasi',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${target.nama} (NIS ${target.nis})`,
        detail: `Memperbarui profil santri (${target.asrama} · Kamar ${target.kamar} · ${target.namaKelas || target.jenjang} · Status ${target.status}).`,
        status: 'berhasil',
      });

      res.json({ data: target });
    }
  );

  const handleServerDeleteSantriIds = (
    req: AuthenticatedRequest,
    res: import('express').Response,
    rawIds: unknown[],
    mode: 'single' | 'bulk'
  ) => {
    const user = req.user!;
    if (
      !userHasRole(user, 'superadmin') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      !hasPengurusCapability(user, 'psb_admin')
    ) {
      res.status(403).json({
        error:
          'Akses ditolak: Penghapusan data santri hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB.',
      });
      return;
    }

    const uniqueIds = Array.from(
      new Set(
        rawIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter(Boolean)
      )
    ).slice(0, 500);

    if (uniqueIds.length === 0) {
      res.status(400).json({ error: 'Pilih minimal 1 data santri untuk dihapus.' });
      return;
    }

    const idSet = new Set(uniqueIds);
    const matchedSantri = store.santri.filter((s) => idSet.has(s.id));
    if (matchedSantri.length === 0) {
      res.status(404).json({ error: 'Data santri yang dipilih tidak ditemukan.' });
      return;
    }

    const matchedIds = new Set(matchedSantri.map((s) => s.id));
    const matchedNisKeys = new Set(matchedSantri.map((s) => s.nis.trim().toLowerCase()));

    store.santri = store.santri.filter((s) => !matchedIds.has(s.id));

    const removedUserIds: string[] = [];
    store.users = store.users.filter((u) => {
      if (
        u.role === 'santri' &&
        ((u.santriId && matchedIds.has(u.santriId)) ||
          matchedNisKeys.has(u.kodeIdentitas.trim().toLowerCase()))
      ) {
        removedUserIds.push(u.id);
        return false;
      }
      return true;
    });

    for (const u of store.users) {
      if (Array.isArray(u.anakIds)) {
        u.anakIds = u.anakIds.filter((id) => !matchedIds.has(id));
      }
      if (Array.isArray(u.linkedSantriIds)) {
        u.linkedSantriIds = u.linkedSantriIds.filter((id) => !matchedIds.has(id));
      }
      if (u.santriId && matchedIds.has(u.santriId)) {
        u.santriId = undefined;
      }
    }

    removedUserIds.forEach((uid) => revokeAllUserSessions(uid));

    const previewNames = matchedSantri
      .slice(0, 5)
      .map((s) => `${s.nama} (NIS ${s.nis})`)
      .join(', ');
    const moreSuffix =
      matchedSantri.length > 5 ? ` dan ${matchedSantri.length - 5} santri lainnya` : '';

    store.addAuditLog({
      aksi: mode === 'bulk' ? 'HAPUS_MASSAL_SANTRI' : 'HAPUS_SANTRI',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target:
        mode === 'single'
          ? `${matchedSantri[0].nama} (NIS ${matchedSantri[0].nis})`
          : `${matchedSantri.length} Santri Terpilih`,
      detail: `Menghapus permanen ${matchedSantri.length} data santri: ${previewNames}${moreSuffix}.`,
      status: 'peringatan',
    });

    res.json({
      ok: true,
      deletedCount: matchedSantri.length,
      deletedIds: matchedSantri.map((s) => s.id),
    });
  };

  router.post(
    '/santri/bulk-delete',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
      handleServerDeleteSantriIds(req, res, rawIds, 'bulk');
    }
  );

  router.delete(
    '/santri/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      handleServerDeleteSantriIds(req, res, [req.params.id], 'single');
    }
  );

  // =========================================================================
  // STAFF MONITORING (DEWAN PENGASUH & PENGURUS)
  // =========================================================================

  router.get(
    '/staff',
    requireAuth,
    requireRole(['dewan_pengasuh', 'pengurus', 'superadmin']),
    (_req: AuthenticatedRequest, res) => {
      const enriched = store.getEnrichedStaffList();
      res.json({ data: enriched });
    }
  );

  // =========================================================================
  // PERIZINAN & 3-METHOD SECURITY VERIFICATION ROUTES
  // =========================================================================

  router.get('/perizinan', requireAuth, (req: AuthenticatedRequest, res) => {
    const scopedIds = getScopedSantriIds(req.user!);
    const list = scopedIds
      ? store.perizinan.filter((p) => scopedIds.includes(p.santriId))
      : store.perizinan;
    res.json({ data: list });
  });

  router.post(
    '/perizinan',
    requireAuth,
    requireRole(['wali_santri', 'pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const requestedSumber = cleanStr(req.body?.sumberPengajuan, 30);
      const isStaffActor =
        userHasRole(user, 'superadmin') ||
        userHasRole(user, 'dewan_pengasuh') ||
        userHasRole(user, 'pengurus');
      const isWaliSubmission =
        !isStaffActor ||
        user.authenticatedRole === 'wali_santri' ||
        requestedSumber === 'wali_santri';

      if (
        !isWaliSubmission &&
        userHasRole(user, 'pengurus') &&
        !userHasRole(user, 'dewan_pengasuh') &&
        !userHasRole(user, 'superadmin') &&
        !hasPengurusCapability(user, 'keamanan_izin') &&
        !hasPengurusCapability(user, 'rekomendasi_izin')
      ) {
        res.status(403).json({
          error: 'Akses ditolak: Anda tidak memiliki wewenang pengajuan atau rekomendasi izin.',
        });
        return;
      }

      const santriId = cleanStr(req.body?.santriId, 60);
      const jenisIzinRaw = cleanStr(req.body?.jenisIzin, 50);
      const tujuan = cleanStr(req.body?.tujuan, 160) || 'Kediaman Orang Tua / Wali';
      const alasan = cleanStr(req.body?.alasan, 300);
      const penjemput = cleanStr(req.body?.penjemput, 120);
      const waktuKeluarRencana = cleanStr(req.body?.waktuKeluarRencana, 40);
      const batasKembali = cleanStr(req.body?.batasKembali, 40);

      const allowedJenis: PerizinanRecord['jenisIzin'][] = [
        'Izin Pulang',
        'Izin Berobat',
        'Izin Urusan Keluarga',
        'Izin Kegiatan Luar',
      ];
      const jenisIzin = allowedJenis.includes(jenisIzinRaw as PerizinanRecord['jenisIzin'])
        ? (jenisIzinRaw as PerizinanRecord['jenisIzin'])
        : 'Izin Pulang';

      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri) {
        res.status(404).json({ error: 'Santri tidak ditemukan.' });
        return;
      }

      if (user.role === 'wali_santri') {
        const scopedChildIds = getScopedSantriIds(user) ?? [];
        if (!scopedChildIds.includes(santri.id) && !scopedChildIds.includes(santri.nis)) {
          res.status(403).json({ error: 'Anda hanya dapat mengajukan izin untuk ananda sendiri.' });
          return;
        }
      }

      if (!alasan || !penjemput || !waktuKeluarRencana || !batasKembali) {
        res.status(400).json({ error: 'Alasan, penjemput, jadwal keluar, dan batas kembali wajib diisi.' });
        return;
      }

      const tOut = new Date(waktuKeluarRencana).getTime();
      const tDue = new Date(batasKembali).getTime();
      if (Number.isNaN(tOut) || Number.isNaN(tDue) || tDue < tOut) {
        res.status(400).json({ error: 'Batas waktu kembali harus sama atau setelah rencana waktu keluar.' });
        return;
      }

      const kodeIzin = `IZN-2026-${String(845 + store.perizinan.length).padStart(4, '0')}`;
      const autoApproved = isWaliSubmission ? false : canApproveOrVerifyIzin(user);
      const sumberPengajuan: NonNullable<PerizinanRecord['sumberPengajuan']> = isWaliSubmission
        ? 'wali_santri'
        : userHasRole(user, 'dewan_pengasuh') && !userHasRole(user, 'pengurus')
        ? 'dewan_pengasuh'
        : 'pengurus';
      const approverIdentity = formatApproverIdentity(user);
      const diajukanOlehLabel = isWaliSubmission
        ? user.hubunganWali
          ? `${user.nama} (${user.hubunganWali})`
          : `${user.nama} (Wali Santri)`
        : user.jabatan
        ? `${user.nama} (${user.jabatan})`
        : user.nama;

      const record: PerizinanRecord = {
        id: genId('izn'),
        kodeIzin,
        santriId: santri.id,
        namaSantri: santri.nama,
        nisSantri: santri.nis,
        asrama: santri.asrama,
        jenisIzin,
        tujuan,
        alasan,
        penjemput,
        diajukanOleh: diajukanOlehLabel,
        sumberPengajuan,
        disetujuiOleh: autoApproved ? approverIdentity : null,
        tanggalPengajuan: store.getJakartaNowIso(),
        waktuKeluarRencana,
        batasKembali,
        waktuKeluarAktual: null,
        waktuKembaliAktual: null,
        metodeVerifikasiKeluar: null,
        petugasKeluar: null,
        alasanManualKeluar: null,
        metodeVerifikasiKembali: null,
        petugasKembali: null,
        alasanManualKembali: null,
        keterlambatanMenit: 0,
        status: autoApproved ? 'disetujui' : 'menunggu_persetujuan',
        catatanPetugas: null,
      };

      store.perizinan.unshift(record);
      if (autoApproved) {
        store.addAuditLog({
          aksi: 'PENGAJUAN_DAN_PERSETUJUAN_IZIN',
          kategori: 'Perizinan',
          aktorId: user.id,
          aktorNama: user.jabatan ? `${user.nama} (${user.jabatan})` : user.nama,
          aktorRole: user.role,
          target: `${record.kodeIzin} · ${record.namaSantri}`,
          detail: `Izin dibuat dan langsung disetujui oleh ${user.nama} (Jabatan: ${user.jabatan || '-'} · ID ${user.kodeIdentitas}).`,
          status: 'berhasil',
        });
      } else if (isWaliSubmission) {
        store.addAuditLog({
          aksi: 'PENGAJUAN_IZIN_WALI',
          kategori: 'Perizinan',
          aktorId: user.id,
          aktorNama: diajukanOlehLabel,
          aktorRole: 'wali_santri',
          target: `${record.kodeIzin} · ${record.namaSantri}`,
          detail: `Wali santri mengajukan ${record.jenisIzin} ke ${record.tujuan} (penjemput: ${record.penjemput}) dan menunggu persetujuan pengurus.`,
          status: 'berhasil',
        });
      }
      res.status(201).json({ data: record });
    }
  );

  router.patch(
    '/perizinan/:id/decision',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const izin = store.perizinan.find((p) => p.id === req.params.id);
      if (!izin) {
        res.status(404).json({ error: 'Data perizinan tidak ditemukan.' });
        return;
      }

      if (!canApproveOrVerifyIzin(req.user!)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_PERSETUJUAN_IZIN',
          kategori: 'Perizinan',
          aktorId: req.user!.id,
          aktorNama: req.user!.jabatan ? `${req.user!.nama} (${req.user!.jabatan})` : req.user!.nama,
          aktorRole: req.user!.role,
          target: `${izin.kodeIzin} · ${izin.namaSantri}`,
          detail: 'Percobaan persetujuan/penolakan izin ditolak (Akses Khusus Divisi Keamanan).',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses Khusus Divisi Keamanan: Persetujuan atau penolakan izin hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        });
        return;
      }

      if (izin.status !== 'menunggu_persetujuan') {
        res.status(400).json({
          error: 'Hanya pengajuan berstatus menunggu persetujuan yang dapat diputuskan.',
        });
        return;
      }

      const decision = cleanStr(req.body?.decision, 20);
      const catatan = cleanStr(req.body?.catatan, 240);
      if (decision !== 'disetujui' && decision !== 'ditolak') {
        res.status(400).json({ error: 'Keputusan harus disetujui atau ditolak.' });
        return;
      }

      const approverIdentity = formatApproverIdentity(req.user!);
      izin.status = decision;
      izin.disetujuiOleh = approverIdentity;
      if (catatan) {
        izin.catatanPetugas = catatan;
      }
      store.addAuditLog({
        aksi: decision === 'disetujui' ? 'PERSETUJUAN_IZIN' : 'PENOLAKAN_IZIN',
        kategori: 'Perizinan',
        aktorId: req.user!.id,
        aktorNama: req.user!.jabatan ? `${req.user!.nama} (${req.user!.jabatan})` : req.user!.nama,
        aktorRole: req.user!.role,
        target: `${izin.kodeIzin} · ${izin.namaSantri}`,
        detail: `Status permohonan izin diubah menjadi ${decision} oleh ${req.user!.nama} (Jabatan: ${req.user!.jabatan || '-'} · ID ${req.user!.kodeIdentitas}).`,
        status: 'berhasil',
      });
      res.json({ data: izin });
    }
  );

  router.post(
    '/perizinan/gate-checkout',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!canApproveOrVerifyIzin(user)) {
        res.status(403).json({
          error:
            'Akses Khusus Divisi Keamanan: Pencatatan keluar gerbang hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        });
        return;
      }

      const santriId = cleanStr(req.body?.santriId, 60);
      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri) {
        res.status(404).json({ error: 'Santri tidak ditemukan dalam Data Master.' });
        return;
      }

      const jenisIzinRaw = cleanStr(req.body?.jenisIzin, 50);
      const isLiburanMode = jenisIzinRaw === 'Liburan Resmi';

      const existingActive = store.perizinan.find(
        (p) => p.santriId === santri.id && p.status === 'sedang_keluar'
      );
      if (existingActive) {
        res.status(409).json({
          error:
            existingActive.jenisIzin === 'Liburan Resmi'
              ? `Santri sudah tercatat berstatus LIBURAN (${existingActive.kodeIzin}). Tidak dibuat catatan ganda.`
              : isLiburanMode
              ? `Santri masih memiliki izin insidental aktif (${existingActive.kodeIzin} · ${existingActive.jenisIzin}). Selesaikan di Mode Kembali terlebih dahulu.`
              : `Santri masih memiliki izin keluar aktif (${existingActive.kodeIzin}). Tidak dibuat izin ganda.`,
        });
        return;
      }

      const metode = cleanStr(req.body?.metode, 30) as VerificationMethod;
      const qrTokenInput = cleanStr(req.body?.qrToken, 100);
      const petugasNama =
        cleanStr(req.body?.petugasIdentitas, 120) || formatApproverIdentity(user);
      const alasanManual = cleanStr(req.body?.alasanManual, 250);
      const waktuAktual =
        cleanStr(req.body?.waktuAktual, 40) || store.getJakartaNowIso();
      const rawBatasKembali = cleanStr(req.body?.batasKembali, 40);
      const batasKembali =
        rawBatasKembali ||
        (isLiburanMode && store.modeLiburan?.tanggalBerakhir
          ? `${store.modeLiburan.tanggalBerakhir}T23:59:00`
          : '');
      const defaultLiburanLabel =
        store.modeLiburan?.namaPeriode || 'Liburan Resmi Pondok Pesantren';
      const alasan = cleanStr(req.body?.alasan, 300) || (isLiburanMode ? defaultLiburanLabel : '');
      const tujuan =
        cleanStr(req.body?.tujuan, 160) ||
        (isLiburanMode
          ? 'Kepulangan Liburan Resmi Pondok'
          : alasan || 'Izin Keluar Pos Gerbang');

      if (!['qr_code', 'face_recognition', 'manual'].includes(metode)) {
        res.status(400).json({ error: 'Metode verifikasi tidak valid.' });
        return;
      }

      if (metode === 'qr_code' && qrTokenInput !== santri.qrCodeToken) {
        res.status(400).json({ error: 'Kode QR tidak cocok dengan kartu santri terdaftar.' });
        return;
      }

      if (metode === 'face_recognition' && !santri.faceEnrolled) {
        res.status(400).json({
          error:
            'Wajah santri belum terdaftar — gunakan QR Code atau daftarkan wajah terlebih dahulu.',
        });
        return;
      }

      if (metode === 'manual' && !alasanManual) {
        res.status(400).json({
          error: 'Verifikasi manual wajib mencantumkan alasan tertulis.',
        });
        return;
      }

      if (!alasan || !batasKembali) {
        res.status(400).json({
          error: isLiburanMode
            ? 'Batas tanggal kembali liburan wajib ditentukan.'
            : 'Alasan/tujuan keluar dan batas jam kembali wajib diisi.',
        });
        return;
      }

      const tOut = new Date(waktuAktual).getTime();
      const tDue = new Date(batasKembali).getTime();
      if (Number.isNaN(tOut) || Number.isNaN(tDue) || tDue < tOut) {
        res.status(400).json({
          error: 'Batas waktu kembali harus sama atau setelah jam keluar.',
        });
        return;
      }

      const allowedJenis: PerizinanRecord['jenisIzin'][] = [
        'Izin Pulang',
        'Izin Berobat',
        'Izin Urusan Keluarga',
        'Izin Kegiatan Luar',
        'Liburan Resmi',
      ];
      const jenisIzin = allowedJenis.includes(jenisIzinRaw as PerizinanRecord['jenisIzin'])
        ? (jenisIzinRaw as PerizinanRecord['jenisIzin'])
        : 'Izin Kegiatan Luar';

      const maxNum = store.perizinan.reduce((max, p) => {
        const m = p.kodeIzin.match(/(\d+)$/);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 844);
      const kodeIzin = `IZN-2026-${String(maxNum + 1).padStart(4, '0')}`;

      const record: PerizinanRecord = {
        id: genId('izn'),
        kodeIzin,
        santriId: santri.id,
        namaSantri: santri.nama,
        nisSantri: santri.nis,
        asrama: santri.asrama,
        jenisIzin,
        tujuan,
        alasan,
        penjemput: cleanStr(req.body?.penjemput, 120) || 'Mandiri / Pos Gerbang',
        diajukanOleh: petugasNama,
        sumberPengajuan: 'pengurus',
        disetujuiOleh: petugasNama,
        tanggalPengajuan: waktuAktual,
        waktuKeluarRencana: waktuAktual,
        batasKembali,
        waktuKeluarAktual: waktuAktual,
        waktuKembaliAktual: null,
        metodeVerifikasiKeluar: metode,
        petugasKeluar: petugasNama,
        alasanManualKeluar: metode === 'manual' ? alasanManual : null,
        metodeVerifikasiKembali: null,
        petugasKembali: null,
        alasanManualKembali: null,
        keterlambatanMenit: 0,
        status: 'sedang_keluar',
        catatanPetugas: null,
      };

      store.perizinan.unshift(record);
      const methodLabel =
        metode === 'face_recognition'
          ? 'Face Recognition'
          : metode === 'qr_code'
          ? 'QR Code'
          : 'Manual';

      store.addAuditLog({
        aksi: isLiburanMode
          ? metode === 'manual'
            ? 'VERIFIKASI_MANUAL_LIBURAN_KELUAR'
            : 'VERIFIKASI_LIBURAN_KELUAR'
          : metode === 'manual'
          ? 'VERIFIKASI_MANUAL_KELUAR'
          : 'VERIFIKASI_KELUAR',
        kategori: isLiburanMode ? 'Mode Liburan' : 'Perizinan',
        aktorId: user.id,
        aktorNama: petugasNama,
        aktorRole: user.role,
        target: `${record.kodeIzin} · ${record.namaSantri} (NIS ${record.nisSantri})`,
        detail: `${
          isLiburanMode
            ? `Transaksi: Check-Out Liburan Resmi | Status: LIBURAN | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Batas Kembali: ${batasKembali} | Periode: ${alasan}`
            : `Transaksi: Check-Out Keluar Pos Gerbang | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Batas Kembali: ${batasKembali} | Alasan: ${alasan}`
        }${formatVerificationMetaDetail(req.body?.verificationMeta)}`,
        status: metode === 'manual' ? 'peringatan' : 'berhasil',
      });

      res.status(201).json({ data: record });
    }
  );

  router.post(
    '/perizinan/:id/verify-checkout',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const izin = store.perizinan.find((p) => p.id === req.params.id);
      if (!izin) {
        res.status(404).json({ error: 'Data perizinan tidak ditemukan.' });
        return;
      }
      if (!canApproveOrVerifyIzin(req.user!)) {
        res.status(403).json({
          error:
            'Akses Khusus Divisi Keamanan: Verifikasi keluar gerbang hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        });
        return;
      }
      const existingActive = store.perizinan.find(
        (p) => p.santriId === izin.santriId && p.status === 'sedang_keluar' && p.id !== izin.id
      );
      if (existingActive) {
        res.status(409).json({
          error: `Santri masih memiliki izin keluar aktif (${existingActive.kodeIzin}). Tidak dibuat izin ganda.`,
        });
        return;
      }
      if (izin.status !== 'disetujui' && izin.status !== 'menunggu_persetujuan') {
        res.status(400).json({ error: 'Status izin ini tidak dapat diverifikasi keluar.' });
        return;
      }

      const metode = cleanStr(req.body?.metode, 30) as VerificationMethod;
      const qrTokenInput = cleanStr(req.body?.qrToken, 100);
      const petugasNama =
        cleanStr(req.body?.petugasIdentitas, 120) || formatApproverIdentity(req.user!);
      const alasanManual = cleanStr(req.body?.alasanManual, 250);
      const waktuAktual =
        cleanStr(req.body?.waktuAktual, 40) || new Date().toISOString().slice(0, 19);

      if (!['qr_code', 'face_recognition', 'face_recognition_sim', 'manual'].includes(metode)) {
        res.status(400).json({ error: 'Metode verifikasi tidak valid.' });
        return;
      }

      const santri = store.santri.find((s) => s.id === izin.santriId);
      if (metode === 'qr_code') {
        if (!santri || qrTokenInput !== santri.qrCodeToken) {
          res.status(400).json({
            error:
              'Kode QR tidak cocok dengan kartu santri. Gunakan Verifikasi Manual jika kartu hilang atau rusak.',
          });
          return;
        }
      }

      if (metode === 'face_recognition') {
        if (!santri || !santri.faceEnrolled) {
          res.status(400).json({
            error:
              'Wajah santri belum terdaftar — pindah ke tab Daftar Wajah terlebih dahulu atau gunakan QR Code.',
          });
          return;
        }
      }

      if (metode === 'manual' && (!alasanManual || !petugasNama)) {
        res.status(400).json({
          error: 'Verifikasi manual wajib mencantumkan identitas petugas dan alasan tertulis.',
        });
        return;
      }

      izin.waktuKeluarAktual = waktuAktual;
      izin.metodeVerifikasiKeluar = metode;
      izin.petugasKeluar = petugasNama;
      if (!izin.disetujuiOleh) {
        izin.disetujuiOleh = petugasNama;
      }
      izin.alasanManualKeluar = metode === 'manual' ? alasanManual : null;
      izin.status = 'sedang_keluar';

      const methodLabel =
        metode === 'face_recognition' || metode === 'face_recognition_sim'
          ? 'Face Recognition'
          : metode === 'qr_code'
          ? 'QR Code'
          : 'Manual';

      store.addAuditLog({
        aksi: metode === 'manual' ? 'VERIFIKASI_MANUAL_KELUAR' : 'VERIFIKASI_KELUAR',
        kategori: 'Perizinan',
        aktorId: req.user!.id,
        aktorNama: petugasNama,
        aktorRole: req.user!.role,
        target: `${izin.kodeIzin} · ${izin.namaSantri} (NIS ${izin.nisSantri})`,
        detail: `${
          metode === 'manual'
            ? `Transaksi: Check-Out Keluar | Waktu: ${waktuAktual} | Alasan manual: ${alasanManual}`
            : `Transaksi: Check-Out Keluar | Metode: ${methodLabel} | Waktu: ${waktuAktual}`
        }${formatVerificationMetaDetail(req.body?.verificationMeta)}`,
        status: metode === 'manual' ? 'peringatan' : 'berhasil',
      });

      res.json({ data: izin });
    }
  );

  router.post(
    '/perizinan/:id/verify-checkin',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const izin = store.perizinan.find((p) => p.id === req.params.id);
      if (!izin) {
        res.status(404).json({ error: 'Data perizinan tidak ditemukan.' });
        return;
      }
      if (!canApproveOrVerifyIzin(req.user!)) {
        res.status(403).json({
          error:
            'Akses Khusus Divisi Keamanan: Verifikasi kembali gerbang hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        });
        return;
      }
      if (
        izin.status === 'kembali_tepat_waktu' ||
        izin.status === 'kembali_terlambat' ||
        izin.waktuKembaliAktual
      ) {
        res.status(409).json({
          error: 'Izin ini sudah selesai dicatat kembali. Waktu kembali pertama terkunci.',
        });
        return;
      }
      if (izin.status !== 'sedang_keluar') {
        res.status(400).json({
          error: 'Hanya santri dengan status sedang keluar yang dapat diverifikasi kembali.',
        });
        return;
      }

      const metode = cleanStr(req.body?.metode, 30) as VerificationMethod;
      const qrTokenInput = cleanStr(req.body?.qrToken, 100);
      const petugasNama =
        cleanStr(req.body?.petugasIdentitas, 120) || formatApproverIdentity(req.user!);
      const alasanManual = cleanStr(req.body?.alasanManual, 250);
      const catatanPetugas = cleanStr(req.body?.catatanPetugas, 250);
      const waktuAktual =
        cleanStr(req.body?.waktuAktual, 40) || new Date().toISOString().slice(0, 19);

      if (!['qr_code', 'face_recognition', 'face_recognition_sim', 'manual'].includes(metode)) {
        res.status(400).json({ error: 'Metode verifikasi tidak valid.' });
        return;
      }

      const santri = store.santri.find((s) => s.id === izin.santriId);
      if (metode === 'qr_code') {
        if (!santri || qrTokenInput !== santri.qrCodeToken) {
          res.status(400).json({
            error:
              'Kode QR tidak cocok. Alihkan ke Verifikasi Manual dengan mengisi alasan dan identitas petugas.',
          });
          return;
        }
      }

      if (metode === 'face_recognition') {
        if (!santri || !santri.faceEnrolled) {
          res.status(400).json({
            error:
              'Wajah santri belum terdaftar — pindah ke tab Daftar Wajah terlebih dahulu atau gunakan QR Code.',
          });
          return;
        }
      }

      if (metode === 'manual' && (!alasanManual || !petugasNama)) {
        res.status(400).json({
          error: 'Verifikasi manual wajib mencantumkan identitas petugas dan alasan.',
        });
        return;
      }

      const lateMinutes = computeLatenessMinutes(izin.batasKembali, waktuAktual);

      izin.waktuKembaliAktual = waktuAktual;
      izin.metodeVerifikasiKembali = metode;
      izin.petugasKembali = petugasNama;
      izin.alasanManualKembali = metode === 'manual' ? alasanManual : null;
      izin.keterlambatanMenit = lateMinutes;
      izin.status = lateMinutes > 0 ? 'kembali_terlambat' : 'kembali_tepat_waktu';
      if (catatanPetugas) {
        izin.catatanPetugas = catatanPetugas;
      }

      if (lateMinutes > 0 && santri) {
        santri.poinKedisiplinan = Math.max(0, santri.poinKedisiplinan - 5);
        store.kedisiplinan.unshift({
          id: genId('dsp'),
          santriId: santri.id,
          namaSantri: santri.nama,
          tanggal: waktuAktual.slice(0, 10),
          jenis: 'pelanggaran',
          kategori: 'Keterlambatan Izin',
          poin: -5,
          keterangan: `Kembali terlambat ${lateMinutes} menit pada izin ${izin.kodeIzin}.`,
          petugas: petugasNama,
        });
      }

      const methodLabel =
        metode === 'face_recognition' || metode === 'face_recognition_sim'
          ? 'Face Recognition'
          : metode === 'qr_code'
          ? 'QR Code'
          : 'Manual';

      const isLiburanReturn = izin.jenisIzin === 'Liburan Resmi';
      store.addAuditLog({
        aksi: isLiburanReturn
          ? metode === 'manual'
            ? 'VERIFIKASI_MANUAL_LIBURAN_KEMBALI'
            : 'VERIFIKASI_LIBURAN_KEMBALI'
          : metode === 'manual'
          ? 'VERIFIKASI_MANUAL_KEMBALI'
          : 'VERIFIKASI_KEMBALI',
        kategori: isLiburanReturn ? 'Mode Liburan' : 'Perizinan',
        aktorId: req.user!.id,
        aktorNama: petugasNama,
        aktorRole: req.user!.role,
        target: `${izin.kodeIzin} · ${izin.namaSantri} (NIS ${izin.nisSantri})`,
        detail: `${
          isLiburanReturn
            ? `Transaksi: Check-In Kembali Liburan | Status: KEMBALI | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit${
                metode === 'manual' ? ` | Alasan manual: ${alasanManual}` : ''
              }`
            : metode === 'manual'
            ? `Transaksi: Check-In Kembali | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit | Alasan manual: ${alasanManual}`
            : `Transaksi: Check-In Kembali | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit`
        }${formatVerificationMetaDetail(req.body?.verificationMeta)}`,
        status: lateMinutes > 0 || metode === 'manual' ? 'peringatan' : 'berhasil',
      });

      res.json({ data: izin });
    }
  );

  router.post(
    '/gate/scan-log',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      if (!canApproveOrVerifyIzin(req.user!)) {
        res.status(403).json({
          error:
            'Akses Khusus Divisi Keamanan: Pencatatan aktivitas Pos Gerbang hanya untuk Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        });
        return;
      }

      const santriId = cleanStr(req.body?.santriId, 60);
      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri) {
        res.status(404).json({ error: 'Data santri tidak ditemukan.' });
        return;
      }

      const metode = cleanStr(req.body?.metode, 30) as VerificationMethod;
      if (!['qr_code', 'face_recognition'].includes(metode)) {
        res.status(400).json({ error: 'Metode verifikasi gerbang tidak valid.' });
        return;
      }

      const statusIzinLabel = cleanStr(req.body?.statusIzinLabel, 120) || 'Di Dalam Pondok';
      const petugasNama =
        cleanStr(req.body?.petugasIdentitas, 120) || formatApproverIdentity(req.user!);
      const confidence =
        typeof req.body?.confidence === 'number' && !Number.isNaN(req.body.confidence)
          ? Math.round(req.body.confidence)
          : null;
      const waktuAktual =
        cleanStr(req.body?.waktuAktual, 40) || new Date().toISOString().slice(0, 19);
      const methodLabel = metode === 'face_recognition' ? 'Verifikasi Wajah' : 'Verifikasi QR';

      const logEntry = store.addAuditLog({
        aksi: 'VERIFIKASI_GERBANG',
        kategori: 'Perizinan',
        aktorId: req.user!.id,
        aktorNama: petugasNama,
        aktorRole: req.user!.role,
        target: `${santri.nama} (NIS ${santri.nis})`,
        detail: `Pos Gerbang · Metode: ${methodLabel}${confidence !== null ? ` (${confidence}%)` : ''} | Status Izin: ${statusIzinLabel} | Waktu: ${waktuAktual}`,
        status: 'berhasil',
      });
      res.status(201).json({ data: logEntry });
    }
  );

  // =========================================================================
  // HAFALAN ROUTES
  // =========================================================================

  router.get('/hafalan', requireAuth, (req: AuthenticatedRequest, res) => {
    const scopedIds = getScopedSantriIds(req.user!);
    const list = scopedIds
      ? store.hafalan.filter((h) => scopedIds.includes(h.santriId))
      : store.hafalan;
    res.json({ data: list });
  });

  router.post(
    '/hafalan',
    requireAuth,
    requireRole(['santri', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const santriId =
        user.role === 'santri' ? user.santriId || '' : cleanStr(req.body?.santriId, 60);
      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri) {
        res.status(404).json({ error: 'Santri tidak ditemukan.' });
        return;
      }

      const juz = Number(req.body?.juz);
      const surah = cleanStr(req.body?.surah, 80);
      const ayatMulai = Number(req.body?.ayatMulai);
      const ayatSelesai = Number(req.body?.ayatSelesai);
      const jenisSetoran = req.body?.jenisSetoran === 'Murajaah' ? 'Murajaah' : 'Ziyadah';
      const catatan = cleanStr(req.body?.catatan, 240);

      if (
        !Number.isInteger(juz) ||
        juz < 1 ||
        juz > 30 ||
        !surah ||
        !Number.isInteger(ayatMulai) ||
        !Number.isInteger(ayatSelesai) ||
        ayatMulai < 1 ||
        ayatSelesai < ayatMulai
      ) {
        res.status(400).json({ error: 'Data juz (1–30), nama surah, dan rentang ayat tidak valid.' });
        return;
      }

      const isAsatidz = userHasRole(user, 'asatidz');
      const allowedPredikat: HafalanRecord['predikat'][] = [
        'Mumtaz',
        'Jayyid Jiddan',
        'Jayyid',
        'Perlu Murajaah',
      ];
      const predikatInput = cleanStr(req.body?.predikat, 30) as HafalanRecord['predikat'];

      const record: HafalanRecord = {
        id: genId('hfl'),
        santriId: santri.id,
        namaSantri: santri.nama,
        juz,
        surah,
        ayatMulai,
        ayatSelesai,
        tanggal: new Date().toISOString().slice(0, 10),
        jenisSetoran,
        ustadzPenguji: isAsatidz ? user.nama : 'Menunggu Verifikasi Asatidz',
        predikat: isAsatidz && allowedPredikat.includes(predikatInput) ? predikatInput : 'Menunggu Uji',
        statusVerifikasi: isAsatidz ? 'terverifikasi' : 'menunggu',
        catatan:
          catatan ||
          (isAsatidz ? 'Diverifikasi langsung saat halaqah.' : 'Dicatat mandiri oleh santri.'),
      };

      store.hafalan.unshift(record);
      if (isAsatidz && juz > santri.capaianJuz) {
        santri.capaianJuz = juz;
      }
      res.status(201).json({ data: record });
    }
  );

  router.patch(
    '/hafalan/:id',
    requireAuth,
    requireRole(['asatidz']),
    (req: AuthenticatedRequest, res) => {
      const target = store.hafalan.find((h) => h.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Catatan hafalan tidak ditemukan.' });
        return;
      }

      const allowedPredikat: HafalanRecord['predikat'][] = [
        'Mumtaz',
        'Jayyid Jiddan',
        'Jayyid',
        'Perlu Murajaah',
      ];
      const predikat = cleanStr(req.body?.predikat, 30) as HafalanRecord['predikat'];
      if (!allowedPredikat.includes(predikat)) {
        res.status(400).json({ error: 'Predikat penilaian hafalan tidak valid.' });
        return;
      }

      target.predikat = predikat;
      target.statusVerifikasi = 'terverifikasi';
      target.ustadzPenguji = req.user!.nama;
      if (typeof req.body?.catatan === 'string' && req.body.catatan.trim()) {
        target.catatan = cleanStr(req.body.catatan, 240);
      }

      const santri = store.santri.find((s) => s.id === target.santriId);
      if (santri && predikat !== 'Perlu Murajaah' && target.juz > santri.capaianJuz) {
        santri.capaianJuz = target.juz;
      }

      res.json({ data: target });
    }
  );

  router.patch(
    '/hafalan/target/santri/:id',
    requireAuth,
    requireRole(['asatidz', 'pengurus', 'superadmin']),
    (req: AuthenticatedRequest, res) => {
      const santri = store.santri.find((s) => s.id === req.params.id);
      if (!santri) {
        res.status(404).json({ error: 'Santri tidak ditemukan.' });
        return;
      }
      const requestedStatus = normalizeTahfidzStatus(req.body?.tahfidzStatus);
      const rawTarget = req.body?.targetJuz;
      const trimmedRaw =
        typeof rawTarget === 'string' ? rawTarget.trim().replace(',', '.') : rawTarget;
      const isClearing =
        requestedStatus === 'non_tahfidz' ||
        requestedStatus === 'belum_diatur' ||
        trimmedRaw === null ||
        trimmedRaw === undefined ||
        trimmedRaw === '' ||
        trimmedRaw === 0 ||
        trimmedRaw === '0';
      const parsedTarget = isClearing ? null : normalizeTargetJuzValue(trimmedRaw);
      if (!isClearing && parsedTarget === null) {
        res.status(400).json({
          error: 'Target juz harus antara 0,5 hingga 30, atau kosongkan untuk menghapus target.',
        });
        return;
      }
      const finalStatus: TahfidzStatus =
        requestedStatus === 'non_tahfidz'
          ? 'non_tahfidz'
          : parsedTarget !== null
          ? 'aktif'
          : 'belum_diatur';
      santri.targetJuz = parsedTarget;
      santri.targetJuzExplicit = parsedTarget !== null;
      santri.tahfidzStatus = finalStatus;
      res.json({ data: santri });
    }
  );

  router.put(
    '/hafalan/target/bulk',
    requireAuth,
    requireRole(['asatidz', 'pengurus', 'superadmin']),
    (req: AuthenticatedRequest, res) => {
      const scope = cleanStr(req.body?.scope, 20);
      const requestedStatus = normalizeTahfidzStatus(req.body?.tahfidzStatus);
      const rawTarget = req.body?.targetJuz;
      const trimmedRaw =
        typeof rawTarget === 'string' ? rawTarget.trim().replace(',', '.') : rawTarget;
      const isClearing =
        requestedStatus === 'non_tahfidz' ||
        requestedStatus === 'belum_diatur' ||
        trimmedRaw === null ||
        trimmedRaw === undefined ||
        trimmedRaw === '' ||
        trimmedRaw === 0 ||
        trimmedRaw === '0';
      const parsedTarget = isClearing ? null : normalizeTargetJuzValue(trimmedRaw);
      if (!isClearing && parsedTarget === null) {
        res.status(400).json({
          error: 'Target juz harus antara 0,5 hingga 30, atau kosongkan untuk menghapus target.',
        });
        return;
      }
      const finalStatus: TahfidzStatus =
        requestedStatus === 'non_tahfidz'
          ? 'non_tahfidz'
          : parsedTarget !== null
          ? 'aktif'
          : 'belum_diatur';
      const applyToSantri = req.body?.applyToSantri === true;

      if (scope === 'kelas') {
        const kelasId = cleanStr(req.body?.kelasId, 80);
        const targetKelas = store.kelas.find((k) => k.id === kelasId);
        if (!targetKelas) {
          res.status(404).json({ error: 'Kelas/halaqah tidak ditemukan.' });
          return;
        }
        targetKelas.targetJuz = parsedTarget;
        targetKelas.targetJuzExplicit = parsedTarget !== null;
        targetKelas.tahfidzStatus = finalStatus;
        let updatedSantriCount = 0;
        if (applyToSantri) {
          const kelasNamaKey = (targetKelas.namaKelas ?? '').trim().toLowerCase();
          for (const s of store.santri) {
            if (
              s.kelasId === targetKelas.id ||
              (kelasNamaKey && (s.namaKelas ?? '').trim().toLowerCase() === kelasNamaKey)
            ) {
              s.targetJuz = parsedTarget;
              s.targetJuzExplicit = parsedTarget !== null;
              s.tahfidzStatus = finalStatus;
              updatedSantriCount += 1;
            }
          }
        }
        res.json({
          data: targetKelas,
          updatedSantriCount,
          message:
            finalStatus === 'non_tahfidz'
              ? applyToSantri
                ? `Kelas ${targetKelas.namaKelas} diatur Non-Tahfidz (${updatedSantriCount} santri ikut diperbarui).`
                : `Kelas ${targetKelas.namaKelas} diatur Non-Tahfidz.`
              : parsedTarget === null
              ? applyToSantri
                ? `Target hafalan kelas ${targetKelas.namaKelas} dikosongkan (${updatedSantriCount} santri ikut dikosongkan).`
                : `Target hafalan kelas ${targetKelas.namaKelas} berhasil dikosongkan.`
              : applyToSantri
              ? `Target hafalan kelas ${targetKelas.namaKelas} diatur ${parsedTarget} Juz (${updatedSantriCount} santri ikut diperbarui).`
              : `Target hafalan kelas ${targetKelas.namaKelas} diatur ${parsedTarget} Juz.`,
        });
        return;
      }

      if (scope === 'jenjang') {
        const jenjangId = cleanStr(req.body?.jenjangId, 80);
        const targetJenjang = store.jenjang.find((j) => j.id === jenjangId);
        if (!targetJenjang) {
          res.status(404).json({ error: 'Jenjang tidak ditemukan.' });
          return;
        }
        targetJenjang.targetJuz = parsedTarget;
        targetJenjang.targetJuzExplicit = parsedTarget !== null;
        targetJenjang.tahfidzStatus = finalStatus;
        let updatedSantriCount = 0;
        if (applyToSantri) {
          const namaKey = (targetJenjang.namaJenjang ?? '').trim().toLowerCase();
          const kodeKey = (targetJenjang.kode ?? '').trim().toLowerCase();
          for (const s of store.santri) {
            const sj = (s.jenjang ?? '').trim().toLowerCase();
            if (sj && (sj === namaKey || sj === kodeKey)) {
              s.targetJuz = parsedTarget;
              s.targetJuzExplicit = parsedTarget !== null;
              s.tahfidzStatus = finalStatus;
              updatedSantriCount += 1;
            }
          }
        }
        res.json({
          data: targetJenjang,
          updatedSantriCount,
          message:
            finalStatus === 'non_tahfidz'
              ? applyToSantri
                ? `Jenjang ${targetJenjang.namaJenjang} diatur Non-Tahfidz (${updatedSantriCount} santri ikut diperbarui).`
                : `Jenjang ${targetJenjang.namaJenjang} diatur Non-Tahfidz.`
              : parsedTarget === null
              ? applyToSantri
                ? `Target hafalan jenjang ${targetJenjang.namaJenjang} dikosongkan (${updatedSantriCount} santri ikut dikosongkan).`
                : `Target hafalan jenjang ${targetJenjang.namaJenjang} berhasil dikosongkan.`
              : applyToSantri
              ? `Target hafalan jenjang ${targetJenjang.namaJenjang} diatur ${parsedTarget} Juz (${updatedSantriCount} santri ikut diperbarui).`
              : `Target hafalan jenjang ${targetJenjang.namaJenjang} diatur ${parsedTarget} Juz.`,
        });
        return;
      }

      res.status(400).json({ error: 'Cakupan pengaturan target massal tidak valid.' });
    }
  );

  // =========================================================================
  // NILAI & RAPORT ROUTES
  // =========================================================================

  router.get('/nilai', requireAuth, (req: AuthenticatedRequest, res) => {
    const scopedIds = getScopedSantriIds(req.user!);
    const list = scopedIds
      ? store.nilai.filter((n) => scopedIds.includes(n.santriId))
      : store.nilai;
    res.json({ data: list });
  });

  router.post(
    '/nilai',
    requireAuth,
    requireRole(['asatidz']),
    (req: AuthenticatedRequest, res) => {
      const santriId = cleanStr(req.body?.santriId, 60);
      const mataPelajaran = cleanStr(req.body?.mataPelajaran, 100);
      const kategoriRaw = cleanStr(req.body?.kategori, 20);
      const nilaiTugas = Number(req.body?.nilaiTugas);
      const nilaiUjian = Number(req.body?.nilaiUjian);
      const catatan = cleanStr(req.body?.catatan, 240);

      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri) {
        res.status(404).json({ error: 'Santri tidak ditemukan.' });
        return;
      }
      if (
        !mataPelajaran ||
        Number.isNaN(nilaiTugas) ||
        Number.isNaN(nilaiUjian) ||
        nilaiTugas < 0 ||
        nilaiTugas > 100 ||
        nilaiUjian < 0 ||
        nilaiUjian > 100
      ) {
        res.status(400).json({ error: 'Mata pelajaran dan nilai (0–100) wajib valid.' });
        return;
      }

      const kategori: NilaiRecord['kategori'] =
        kategoriRaw === 'Tahfidz' ||
        kategoriRaw === 'Umum' ||
        kategoriRaw === 'Kitab Kuning'
          ? kategoriRaw
          : 'Diniyah';
      const nilaiAkhir = Math.round(nilaiTugas * 0.4 + nilaiUjian * 0.6);

      const record: NilaiRecord = {
        id: genId('nil'),
        santriId: santri.id,
        namaSantri: santri.nama,
        kelasId: santri.kelasId,
        mataPelajaran,
        kategori,
        nilaiTugas,
        nilaiUjian,
        nilaiAkhir,
        predikat: computePredikatNilai(nilaiAkhir),
        semester: 'Ganjil 2026/2027',
        ustadzNama: req.user!.nama,
        catatan: catatan || 'Penilaian semester berjalan.',
      };

      store.nilai.unshift(record);
      res.status(201).json({ data: record });
    }
  );

  router.post(
    '/nilai/batch',
    requireAuth,
    requireRole(['asatidz']),
    (req: AuthenticatedRequest, res) => {
      const kelasId = cleanStr(req.body?.kelasId, 60);
      const mataPelajaran = cleanStr(req.body?.mataPelajaran, 100);
      const kategoriRaw = cleanStr(req.body?.kategori, 20);
      const kelas = store.kelas.find((k) => k.id === kelasId);
      if (!kelas) {
        res.status(404).json({ error: 'Kelas / Halaqah tidak ditemukan.' });
        return;
      }
      if (!mataPelajaran) {
        res.status(400).json({ error: 'Mata pelajaran / kitab wajib dipilih.' });
        return;
      }
      const kategori: NilaiRecord['kategori'] =
        kategoriRaw === 'Tahfidz' || kategoriRaw === 'Umum'
          ? kategoriRaw
          : 'Diniyah';

      const rawEntries = Array.isArray(req.body?.entries)
        ? (req.body.entries as Record<string, unknown>[])
        : [];
      if (rawEntries.length === 0) {
        res
          .status(400)
          .json({ error: 'Minimal 1 nilai santri (0–100) harus diisi sebelum menyimpan.' });
        return;
      }
      if (rawEntries.length > 300) {
        res.status(400).json({ error: 'Maksimal 300 santri per penyimpanan nilai kelas.' });
        return;
      }

      const savedRecords: NilaiRecord[] = [];
      const mapelKey = mataPelajaran.trim().toLowerCase();
      for (const entry of rawEntries) {
        const santriId = cleanStr(entry?.santriId, 60);
        const santri = store.santri.find((s) => s.id === santriId);
        if (!santri) continue;

        const rawNilai =
          entry?.nilai !== undefined && entry?.nilai !== null && String(entry.nilai).trim() !== ''
            ? Number(entry.nilai)
            : NaN;
        const rawTugas =
          entry?.nilaiTugas !== undefined &&
          entry?.nilaiTugas !== null &&
          String(entry.nilaiTugas).trim() !== ''
            ? Number(entry.nilaiTugas)
            : rawNilai;
        const rawUjian =
          entry?.nilaiUjian !== undefined &&
          entry?.nilaiUjian !== null &&
          String(entry.nilaiUjian).trim() !== ''
            ? Number(entry.nilaiUjian)
            : rawNilai;

        if (
          Number.isNaN(rawTugas) ||
          Number.isNaN(rawUjian) ||
          rawTugas < 0 ||
          rawTugas > 100 ||
          rawUjian < 0 ||
          rawUjian > 100
        ) {
          res.status(400).json({ error: `Nilai untuk ${santri.nama} harus antara 0 hingga 100.` });
          return;
        }

        const nilaiTugas = Math.round(rawTugas);
        const nilaiUjian = Math.round(rawUjian);
        const nilaiAkhir = !Number.isNaN(rawNilai)
          ? Math.round(rawNilai)
          : Math.round(nilaiTugas * 0.4 + nilaiUjian * 0.6);
        const catatan = cleanStr(entry?.catatan, 240);

        const existingIdx = store.nilai.findIndex(
          (n) =>
            n.santriId === santri.id &&
            n.mataPelajaran.trim().toLowerCase() === mapelKey
        );

        const record: NilaiRecord = {
          id: existingIdx >= 0 ? store.nilai[existingIdx].id : genId('nil'),
          santriId: santri.id,
          namaSantri: santri.nama,
          kelasId: kelas.id || santri.kelasId,
          mataPelajaran,
          kategori,
          nilaiTugas,
          nilaiUjian,
          nilaiAkhir,
          predikat: computePredikatNilai(nilaiAkhir),
          semester: existingIdx >= 0 ? store.nilai[existingIdx].semester : 'Ganjil 2026/2027',
          ustadzNama: req.user!.nama,
          catatan: catatan || 'Penilaian semester berjalan.',
        };

        if (existingIdx >= 0) {
          store.nilai.splice(existingIdx, 1);
        }
        store.nilai.unshift(record);
        savedRecords.push(record);
      }

      if (savedRecords.length === 0) {
        res.status(400).json({ error: 'Tidak ada santri valid untuk disimpan.' });
        return;
      }

      store.addAuditLog({
        aksi: 'SIMPAN_NILAI_KELAS',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${kelas.namaKelas} · ${mataPelajaran} (${kategori})`,
        detail: `Menyimpan nilai ${savedRecords.length} santri kelas ${kelas.namaKelas} oleh ${req.user!.nama}.`,
        status: 'berhasil',
      });

      res.status(201).json({ data: savedRecords });
    }
  );

  router.get('/rapor', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!Array.isArray(store.raporSantri)) {
      store.raporSantri = [];
    }
    const scopedIds = getScopedSantriIds(req.user!);
    const list = scopedIds
      ? store.raporSantri.filter((r) => scopedIds.includes(r.santriId))
      : store.raporSantri;
    res.json({ data: list });
  });

  router.post(
    '/rapor',
    requireAuth,
    requireRole(['asatidz', 'pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      if (!Array.isArray(store.raporSantri)) {
        store.raporSantri = [];
      }
      const santriId = cleanStr(req.body?.santriId, 60);
      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri) {
        res.status(404).json({ error: 'Data santri tidak ditemukan.' });
        return;
      }
      const cfg = normalizeServerRaporConfig(store.raporConfig);
      const tahunPelajaran = cleanStr(req.body?.tahunPelajaran, 40) || cfg.tahunPelajaran;
      const semester = cleanStr(req.body?.semester, 30) || cfg.semester;
      const validSikap: SikapRapor[] = ['Sangat Baik (A)', 'Baik (B)', 'Kurang (C)'];
      const rawSikap = cleanStr(req.body?.sikap, 30);
      const sikap: SikapRapor = validSikap.includes(rawSikap as SikapRapor)
        ? (rawSikap as SikapRapor)
        : 'Baik (B)';
      const catatanWaliKelas = cleanStr(req.body?.catatanWaliKelas, 800);
      const waliKelasNama = cleanStr(req.body?.waliKelasNama, 100);
      const kelasId = cleanStr(req.body?.kelasId, 60) || santri.kelasId;

      const existingIdx = store.raporSantri.findIndex(
        (r) =>
          r.santriId === santri.id &&
          r.tahunPelajaran.trim().toLowerCase() === tahunPelajaran.toLowerCase() &&
          r.semester.trim().toLowerCase() === semester.toLowerCase()
      );
      const record: RaporSantriRecord = {
        id: existingIdx >= 0 ? store.raporSantri[existingIdx].id : genId('rpr'),
        santriId: santri.id,
        kelasId,
        tahunPelajaran,
        semester,
        sikap,
        catatanWaliKelas,
        waliKelasNama: waliKelasNama || undefined,
        diperbaruiOleh: req.user!.nama,
        diperbaruiPada: store.getJakartaNowIso(),
      };
      if (existingIdx >= 0) {
        store.raporSantri[existingIdx] = record;
      } else {
        store.raporSantri.unshift(record);
      }
      store.addAuditLog({
        aksi: 'SIMPAN_RAPOR_SANTRI',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${santri.nama} (${tahunPelajaran} · ${semester})`,
        detail: `Menyimpan sikap "${sikap}" dan catatan wali kelas untuk rapor santri.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: record });
    }
  );

  router.get('/rapor-config', requireAuth, (_req, res) => {
    const normalized = normalizeServerRaporConfig(store.raporConfig);
    store.raporConfig = normalized;
    res.json({ data: normalized });
  });

  router.put(
    '/rapor-config',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const current = normalizeServerRaporConfig(store.raporConfig);
      const nextCfg: RaporConfig = {
        namaMadrasah: cleanStr(req.body?.namaMadrasah, 120) || current.namaMadrasah,
        subjudulKop:
          req.body?.subjudulKop !== undefined
            ? cleanStr(req.body.subjudulKop, 160)
            : current.subjudulKop,
        alamatKop:
          req.body?.alamatKop !== undefined
            ? cleanStr(req.body.alamatKop, 200)
            : current.alamatKop,
        tahunPelajaran: cleanStr(req.body?.tahunPelajaran, 40) || current.tahunPelajaran,
        semester: cleanStr(req.body?.semester, 30) || current.semester,
        kotaTanggalTtd:
          req.body?.kotaTanggalTtd !== undefined
            ? cleanStr(req.body.kotaTanggalTtd, 80)
            : current.kotaTanggalTtd,
        kepalaMadrasahNama:
          cleanStr(req.body?.kepalaMadrasahNama, 120) || current.kepalaMadrasahNama,
        kepalaMadrasahNip:
          req.body?.kepalaMadrasahNip !== undefined
            ? cleanStr(req.body.kepalaMadrasahNip, 60)
            : current.kepalaMadrasahNip,
        diperbaruiOleh: req.user!.nama,
        diperbaruiPada: store.getJakartaNowIso(),
      };
      store.raporConfig = nextCfg;
      store.addAuditLog({
        aksi: 'UBAH_KONFIGURASI_RAPOR',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${nextCfg.namaMadrasah} (${nextCfg.tahunPelajaran})`,
        detail: `Memperbarui kop madrasah, tahun pelajaran, dan kepala madrasah rapor (${nextCfg.kepalaMadrasahNama}).`,
        status: 'berhasil',
      });
      res.json({ data: nextCfg });
    }
  );

  // =========================================================================
  // ABSENSI ROUTES
  // =========================================================================

  router.get('/absensi', requireAuth, (req: AuthenticatedRequest, res) => {
    const scopedIds = getScopedSantriIds(req.user!);
    const list = scopedIds
      ? store.absensi.filter((a) => scopedIds.includes(a.santriId))
      : store.absensi;
    res.json({ data: list });
  });

  router.post(
    '/absensi',
    requireAuth,
    requireRole(['asatidz', 'pengurus']),
    (req: AuthenticatedRequest, res) => {
      const santriId = cleanStr(req.body?.santriId, 60);
      const kelasId = cleanStr(req.body?.kelasId, 60);
      const tanggal = cleanStr(req.body?.tanggal, 20) || new Date().toISOString().slice(0, 10);
      const sesi = cleanStr(req.body?.sesi, 60) || 'Halaqah Subuh';
      const status = cleanStr(req.body?.status, 20) as AbsensiRecord['status'];
      const keterangan = cleanStr(req.body?.keterangan, 200);

      const santri = store.santri.find((s) => s.id === santriId);
      const kelas = store.kelas.find((k) => k.id === kelasId) ?? store.kelas[0];
      if (!santri) {
        res.status(404).json({ error: 'Santri tidak ditemukan.' });
        return;
      }
      if (!['hadir', 'izin', 'sakit', 'alpa'].includes(status)) {
        res.status(400).json({ error: 'Status kehadiran tidak valid.' });
        return;
      }

      const record: AbsensiRecord = {
        id: genId('abs'),
        santriId: santri.id,
        namaSantri: santri.nama,
        kelasId: kelas.id,
        namaKelas: kelas.namaKelas,
        tanggal,
        sesi,
        status,
        keterangan: keterangan || '-',
        dicatatOleh: req.user!.nama,
      };

      store.absensi.unshift(record);
      res.status(201).json({ data: record });
    }
  );

  router.post(
    '/absensi/batch',
    requireAuth,
    requireRole(['asatidz', 'pengurus']),
    (req: AuthenticatedRequest, res) => {
      const kelasId = cleanStr(req.body?.kelasId, 60);
      const tanggal = cleanStr(req.body?.tanggal, 20) || new Date().toISOString().slice(0, 10);
      const kitabId = cleanStr(req.body?.kitabId, 60);
      const namaKitabInput = cleanStr(req.body?.namaKitab, 120);
      const kitabObj = kitabId
        ? store.mataPelajaran.find((m) => m.id === kitabId)
        : undefined;
      const namaKitab = namaKitabInput || kitabObj?.namaPelajaran || 'Pembelajaran Kelas';
      const kelas = store.kelas.find((k) => k.id === kelasId);
      if (!kelas) {
        res.status(404).json({ error: 'Kelas / Halaqah tidak ditemukan.' });
        return;
      }

      const rawEntries = Array.isArray(req.body?.entries)
        ? (req.body.entries as Record<string, unknown>[])
        : [];
      if (rawEntries.length === 0) {
        res.status(400).json({ error: 'Daftar kehadiran santri tidak boleh kosong.' });
        return;
      }
      if (rawEntries.length > 300) {
        res.status(400).json({ error: 'Maksimal 300 santri per penyimpanan absensi kelas.' });
        return;
      }

      const waktuCatat =
        cleanStr(req.body?.waktuCatat, 20) ||
        `${new Intl.DateTimeFormat('id-ID', {
          timeZone: 'Asia/Jakarta',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date())} WIB`;

      const savedRecords: AbsensiRecord[] = [];
      for (const entry of rawEntries) {
        const santriId = cleanStr(entry?.santriId, 60);
        const status = cleanStr(entry?.status, 20) as AbsensiRecord['status'];
        const keteranganRaw = cleanStr(entry?.keterangan, 200);
        const santri = store.santri.find((s) => s.id === santriId);
        if (!santri) continue;
        if (!['hadir', 'izin', 'sakit', 'alpa'].includes(status)) {
          res.status(400).json({ error: `Status kehadiran untuk ${santri.nama} tidak valid.` });
          return;
        }

        const existingIdx = store.absensi.findIndex(
          (a) =>
            a.santriId === santri.id &&
            a.kelasId === kelas.id &&
            a.tanggal === tanggal &&
            (a.namaKitab || a.sesi) === namaKitab
        );

        const record: AbsensiRecord = {
          id: existingIdx >= 0 ? store.absensi[existingIdx].id : genId('abs'),
          santriId: santri.id,
          namaSantri: santri.nama,
          kelasId: kelas.id,
          namaKelas: kelas.namaKelas,
          tanggal,
          sesi: namaKitab,
          kitabId: kitabObj?.id || (kitabId || undefined),
          namaKitab,
          waktuCatat,
          status,
          keterangan: status === 'hadir' ? '-' : keteranganRaw || '-',
          dicatatOleh: req.user!.nama,
        };

        if (existingIdx >= 0) {
          store.absensi.splice(existingIdx, 1);
        }
        store.absensi.unshift(record);
        savedRecords.push(record);
      }

      if (savedRecords.length === 0) {
        res.status(400).json({ error: 'Tidak ada santri valid untuk disimpan.' });
        return;
      }

      const hadirCount = savedRecords.filter((r) => r.status === 'hadir').length;
      const izinCount = savedRecords.filter((r) => r.status === 'izin').length;
      const sakitCount = savedRecords.filter((r) => r.status === 'sakit').length;
      const alpaCount = savedRecords.filter((r) => r.status === 'alpa').length;

      store.addAuditLog({
        aksi: 'SIMPAN_ABSENSI_KELAS',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${kelas.namaKelas} · ${namaKitab}`,
        detail: `Absensi ${tanggal} (${waktuCatat}) oleh ${req.user!.nama}: ${hadirCount} Hadir, ${izinCount} Izin, ${sakitCount} Sakit, ${alpaCount} Alpa.`,
        status: 'berhasil',
      });

      res.status(201).json({ data: savedRecords, waktuCatat });
    }
  );

  // =========================================================================
  // KEUANGAN (TAGIHAN & KAS) ROUTES
  // =========================================================================

  router.get(
    '/keuangan',
    requireAuth,
    requireRole(['dewan_pengasuh', 'pengurus', 'wali_santri', 'santri']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (user.role === 'santri') {
        const tagihan = user.santriId
          ? store.tagihan.filter((t) => t.santriId === user.santriId)
          : [];
        res.json({
          tagihan,
          kas: [],
          kasUtamaVisible: false,
        });
        return;
      }
      if (user.role === 'wali_santri') {
        const scopedIds = getScopedSantriIds(user) ?? [];
        const tagihan = store.tagihan.filter((t) => scopedIds.includes(t.santriId));
        res.json({
          tagihan,
          kas: [],
          kasUtamaVisible: false,
        });
        return;
      }

      const canSeeKasUtama =
        hasBendaharaUtamaAuthority(user) ||
        (userHasRole(user, 'dewan_pengasuh') && store.keuanganConfig.tampilkanKasUtamaKePengasuh);

      if (!canSeeKasUtama) {
        const waliTagihan = userHasRole(user, 'wali_santri')
          ? store.tagihan.filter((t) =>
              new Set([
                ...(user.anakIds ?? []),
                ...(user.linkedSantriIds ?? []),
                ...(user.santriId ? [user.santriId] : []),
              ]).has(t.santriId)
            )
          : [];
        res.json({
          tagihan: waliTagihan,
          kas: [],
          kasUtamaVisible: false,
          keuanganConfig: store.keuanganConfig,
        });
        return;
      }

      res.json({
        tagihan: store.tagihan,
        kas: store.kas,
        kasUtamaVisible: true,
        keuanganConfig: store.keuanganConfig,
      });
    }
  );

  router.patch(
    '/keuangan/privacy',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!hasBendaharaUtamaAuthority(user)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_PRIVASI_KAS',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: 'Privasi Kas Utama',
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengubah privasi Kas Utama.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Hanya Bendahara Utama (Syahriah & Kas Pondok) atau Superadmin yang dapat mengatur privasi Kas Utama.',
        });
        return;
      }

      const nextVisible = Boolean(req.body?.tampilkanKasUtamaKePengasuh);
      store.keuanganConfig = {
        tampilkanKasUtamaKePengasuh: nextVisible,
        diperbaruiOleh: user.nama,
        diperbaruiPada: store.getJakartaNowIso(),
      };

      store.addAuditLog({
        aksi: 'UBAH_PRIVASI_KAS_UTAMA',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: 'Akses Dewan Pengasuh ke Kas Utama',
        detail: nextVisible
          ? 'Bendahara Utama mengizinkan Dewan Pengasuh melihat rincian Kas Utama & Syahriah.'
          : 'Bendahara Utama menyembunyikan rincian Kas Utama & Syahriah dari Dewan Pengasuh.',
        status: 'berhasil',
      });

      res.json({ keuanganConfig: store.keuanganConfig });
    }
  );

  router.post(
    '/keuangan/tagihan',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!hasBendaharaUtamaAuthority(user)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_TAMBAH_TAGIHAN',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: cleanStr(req.body?.periode, 50) || 'Tagihan Syahriah',
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menerbitkan tagihan Syahriah.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Bendahara Utama atau Superadmin yang dapat menerbitkan tagihan Syahriah.',
        });
        return;
      }
      const santriId = cleanStr(req.body?.santriId, 60);
      const periode = cleanStr(req.body?.periode, 50);
      const jenisTagihan = cleanStr(req.body?.jenisTagihan, 100) || 'Syahriah & Konsumsi Asrama';
      const nominal = Number(req.body?.nominal);
      const jatuhTempo = cleanStr(req.body?.jatuhTempo, 20) || '2026-12-10';

      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri || !periode || Number.isNaN(nominal) || nominal <= 0) {
        res.status(400).json({ error: 'Santri, periode, dan nominal tagihan wajib valid.' });
        return;
      }

      if (
        store.tagihan.some(
          (t) =>
            t.santriId === santri.id &&
            t.periode.trim().toLowerCase() === periode.trim().toLowerCase() &&
            t.jenisTagihan.trim().toLowerCase() === jenisTagihan.trim().toLowerCase()
        )
      ) {
        res.status(409).json({
          error: `Tagihan "${jenisTagihan}" periode "${periode}" untuk ${santri.nama} sudah diterbitkan sebelumnya.`,
        });
        return;
      }

      const record: TagihanRecord = {
        id: genId('tgh'),
        kodeTagihan: `SPP-2026-${String(store.tagihan.length + 101)}`,
        santriId: santri.id,
        namaSantri: santri.nama,
        nisSantri: santri.nis,
        periode,
        jenisTagihan,
        nominal,
        jatuhTempo,
        status: 'belum_bayar',
        tanggalBayar: null,
        metodeBayar: null,
        catatan: null,
      };

      store.tagihan.unshift(record);
      store.addAuditLog({
        aksi: 'TAMBAH_TAGIHAN_SPP',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${record.kodeTagihan} · ${santri.nama}`,
        detail: `Menerbitkan tagihan "${jenisTagihan}" periode ${periode} sebesar Rp${nominal.toLocaleString('id-ID')}.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: record });
    }
  );

  router.post(
    '/keuangan/tagihan/:id/pay',
    requireAuth,
    requireRole(['wali_santri', 'pengurus', 'superadmin']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const requestedAction = cleanStr(req.body?.action, 40);
      const requestedSumber = cleanStr(req.body?.sumberPengajuan, 30);
      const canVerifyPayment = hasBendaharaUtamaAuthority(user);

      if (!canVerifyPayment && !userHasRole(user, 'wali_santri')) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_VERIFIKASI_SPP',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: req.params.id,
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba memverifikasi pembayaran Syahriah.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Verifikasi pembayaran Syahriah khusus untuk Bendahara Utama atau Superadmin.',
        });
        return;
      }
      if (requestedAction === 'verifikasi_bendahara' && !canVerifyPayment) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_VERIFIKASI_SPP',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: req.params.id,
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengesahkan status lunas.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Verifikasi pembayaran Syahriah khusus untuk Bendahara Utama atau Superadmin.',
        });
        return;
      }

      const isWaliConfirmation =
        requestedAction === 'konfirmasi_wali' ||
        requestedSumber === 'wali_santri' ||
        user.authenticatedRole === 'wali_santri' ||
        !canVerifyPayment;

      const tagihan = store.tagihan.find((t) => t.id === req.params.id);
      if (!tagihan) {
        res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
        return;
      }

      if (isWaliConfirmation && !userHasRole(user, 'superadmin') && !canVerifyPayment) {
        const waliSantriIds = new Set<string>([
          ...(user.anakIds ?? []),
          ...(user.linkedSantriIds ?? []),
          ...(user.santriId ? [user.santriId] : []),
        ]);
        if (!waliSantriIds.has(tagihan.santriId)) {
          res.status(403).json({ error: 'Anda tidak memiliki akses pada tagihan ini.' });
          return;
        }
      }

      if (tagihan.status === 'lunas') {
        res.status(409).json({ error: 'Tagihan ini sudah berstatus lunas.' });
        return;
      }
      if (isWaliConfirmation && tagihan.status === 'menunggu_verifikasi') {
        res.status(409).json({
          error: 'Konfirmasi pembayaran sudah dikirim dan sedang menunggu verifikasi Bendahara.',
        });
        return;
      }

      const metodeBayar = cleanStr(req.body?.metodeBayar, 80) || 'Transfer Bank Syariah';
      const catatan = cleanStr(req.body?.catatan, 200);

      if (isWaliConfirmation) {
        tagihan.status = 'menunggu_verifikasi';
        tagihan.tanggalBayar = new Date().toISOString().slice(0, 10);
        tagihan.metodeBayar = metodeBayar;
        tagihan.catatan =
          catatan || 'Konfirmasi pembayaran dikirim oleh wali santri (Menunggu Verifikasi Bendahara).';

        store.addAuditLog({
          aksi: 'KONFIRMASI_PEMBAYARAN_WALI',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: user.nama,
          aktorRole: 'wali_santri',
          target: `${tagihan.kodeTagihan} · ${tagihan.namaSantri}`,
          detail: `Wali santri mengirim konfirmasi pembayaran ${tagihan.periode} sebesar Rp${tagihan.nominal.toLocaleString('id-ID')} (${metodeBayar}) dan menunggu verifikasi Bendahara.`,
          status: 'berhasil',
        });
      } else {
        tagihan.status = 'lunas';
        tagihan.tanggalBayar = tagihan.tanggalBayar || new Date().toISOString().slice(0, 10);
        tagihan.metodeBayar = tagihan.metodeBayar || metodeBayar;
        tagihan.catatan = catatan || `Diverifikasi lunas oleh ${user.nama}.`;

        store.kas.unshift({
          id: genId('kas'),
          tanggal: new Date().toISOString().slice(0, 10),
          kategori: 'Penerimaan Syahriah',
          jenis: 'pemasukan',
          nominal: tagihan.nominal,
          keterangan: `Pelunasan ${tagihan.kodeTagihan} — ${tagihan.namaSantri} (${tagihan.periode})`,
          dicatatOleh: user.nama,
        });
        store.addAuditLog({
          aksi: 'VERIFIKASI_PEMBAYARAN_SPP',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: user.nama,
          aktorRole: user.role,
          target: `${tagihan.kodeTagihan} · ${tagihan.namaSantri}`,
          detail: `Tagihan ${tagihan.periode} sebesar Rp${tagihan.nominal.toLocaleString('id-ID')} disahkan lunas.`,
          status: 'berhasil',
        });
      }

      res.json({ data: tagihan });
    }
  );

  router.patch(
    '/keuangan/tagihan/:id/status',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!hasBendaharaUtamaAuthority(user)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_UBAH_STATUS_TAGIHAN',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: req.params.id,
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengubah status lunas tagihan.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Perubahan status tagihan khusus untuk Bendahara Utama atau Superadmin.',
        });
        return;
      }

      const nextStatus = cleanStr(req.body?.status, 30) as TagihanRecord['status'];
      if (!['belum_bayar', 'menunggu_verifikasi', 'lunas'].includes(nextStatus)) {
        res.status(400).json({ error: 'Status tagihan tidak valid.' });
        return;
      }

      const tagihan = store.tagihan.find((t) => t.id === req.params.id);
      if (!tagihan) {
        res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
        return;
      }

      const prevStatus = tagihan.status;
      if (prevStatus === nextStatus) {
        res.json({ data: tagihan });
        return;
      }

      const catatan = cleanStr(req.body?.catatan, 200);
      let kasAdjusted = false;

      if (prevStatus === 'lunas' && nextStatus !== 'lunas') {
        const kasPrefix = `Pelunasan ${tagihan.kodeTagihan} —`;
        const idxKas = store.kas.findIndex(
          (k) =>
            k.kategori === 'Penerimaan Syahriah' &&
            k.jenis === 'pemasukan' &&
            k.nominal === tagihan.nominal &&
            k.keterangan.startsWith(kasPrefix)
        );
        if (idxKas >= 0) {
          store.kas.splice(idxKas, 1);
          kasAdjusted = true;
        }
        tagihan.status = nextStatus;
        if (nextStatus === 'belum_bayar') {
          tagihan.tanggalBayar = null;
          tagihan.metodeBayar = null;
          tagihan.catatan = catatan || `Status lunas dibatalkan oleh ${user.nama}.`;
        } else {
          tagihan.catatan =
            catatan || `Dikembalikan ke antrean verifikasi oleh ${user.nama}.`;
        }
      } else if (nextStatus === 'lunas') {
        tagihan.status = 'lunas';
        tagihan.tanggalBayar = tagihan.tanggalBayar || store.getJakartaTodayDate();
        tagihan.metodeBayar = tagihan.metodeBayar || 'Tunai / Verifikasi Bendahara';
        tagihan.catatan = catatan || `Disahkan lunas oleh ${user.nama}.`;
        store.kas.unshift({
          id: genId('kas'),
          tanggal: store.getJakartaTodayDate(),
          kategori: 'Penerimaan Syahriah',
          jenis: 'pemasukan',
          nominal: tagihan.nominal,
          keterangan: `Pelunasan ${tagihan.kodeTagihan} — ${tagihan.namaSantri} (${tagihan.periode})`,
          dicatatOleh: user.nama,
        });
        kasAdjusted = true;
      } else {
        tagihan.status = nextStatus;
        if (nextStatus === 'belum_bayar') {
          tagihan.tanggalBayar = null;
          tagihan.metodeBayar = null;
        }
        if (catatan) {
          tagihan.catatan = catatan;
        }
      }

      store.addAuditLog({
        aksi: 'UBAH_STATUS_TAGIHAN_SPP',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${tagihan.kodeTagihan} · ${tagihan.namaSantri}`,
        detail: `Mengubah status tagihan ${tagihan.periode} (Rp${tagihan.nominal.toLocaleString('id-ID')}) dari "${prevStatus}" menjadi "${nextStatus}"${kasAdjusted ? ' dan menyelaraskan mutasi kas terkait' : ''}.`,
        status: 'berhasil',
      });

      res.json({ data: tagihan });
    }
  );

  router.delete(
    '/keuangan/tagihan/:id',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!hasBendaharaUtamaAuthority(user)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_HAPUS_TAGIHAN',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: req.params.id,
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menghapus tagihan Syahriah.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Bendahara Utama atau Superadmin yang dapat menghapus tagihan Syahriah.',
        });
        return;
      }

      const idx = store.tagihan.findIndex((t) => t.id === req.params.id);
      if (idx < 0) {
        res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
        return;
      }

      const removed = store.tagihan[idx];
      store.tagihan.splice(idx, 1);

      let kasRemoved = false;
      if (removed.status === 'lunas') {
        const kasPrefix = `Pelunasan ${removed.kodeTagihan} —`;
        const idxKas = store.kas.findIndex(
          (k) =>
            k.kategori === 'Penerimaan Syahriah' &&
            k.jenis === 'pemasukan' &&
            k.nominal === removed.nominal &&
            k.keterangan.startsWith(kasPrefix)
        );
        if (idxKas >= 0) {
          store.kas.splice(idxKas, 1);
          kasRemoved = true;
        }
      }

      store.addAuditLog({
        aksi: 'HAPUS_TAGIHAN_SPP',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${removed.kodeTagihan} · ${removed.namaSantri}`,
        detail: `Menghapus tagihan ${removed.periode} sebesar Rp${removed.nominal.toLocaleString('id-ID')} (status sebelumnya: ${removed.status})${kasRemoved ? ' beserta mutasi pelunasan terkait' : ''}.`,
        status: 'berhasil',
      });

      res.json({ deletedId: removed.id });
    }
  );

  router.post(
    '/keuangan/kas',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!hasBendaharaUtamaAuthority(user)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_TAMBAH_KAS',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: cleanStr(req.body?.kategori, 80) || 'Mutasi Kas',
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menambah transaksi kas.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Pencatatan Kas Utama khusus untuk Bendahara Utama atau Superadmin.',
        });
        return;
      }
      const kategori = cleanStr(req.body?.kategori, 80);
      const jenis = req.body?.jenis === 'pengeluaran' ? 'pengeluaran' : 'pemasukan';
      const nominal = Number(req.body?.nominal);
      const keterangan = cleanStr(req.body?.keterangan, 240);

      if (!kategori || !keterangan || Number.isNaN(nominal) || nominal <= 0) {
        res.status(400).json({ error: 'Kategori, keterangan, dan nominal wajib diisi dengan benar.' });
        return;
      }

      const record: KasRecord = {
        id: genId('kas'),
        tanggal: store.getJakartaTodayDate(),
        kategori,
        jenis,
        nominal,
        keterangan,
        dicatatOleh: user.nama,
      };
      store.kas.unshift(record);
      store.addAuditLog({
        aksi: 'TAMBAH_MUTASI_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} · ${kategori}`,
        detail: `Mencatat mutasi kas ${jenis} sebesar Rp${nominal.toLocaleString('id-ID')}: ${keterangan}`,
        status: 'berhasil',
      });
      res.status(201).json({ data: record });
    }
  );

  router.patch(
    '/keuangan/kas/:id',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!hasBendaharaUtamaAuthority(user)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_UBAH_KAS',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: req.params.id,
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengubah mutasi kas.',
          status: 'ditolak',
        });
        res.status(403).json({
          error: 'Akses ditolak: Perubahan data kas khusus untuk Bendahara Utama atau Superadmin.',
        });
        return;
      }

      const existing = store.kas.find((k) => k.id === req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Data mutasi kas tidak ditemukan.' });
        return;
      }

      const kategori = cleanStr(req.body?.kategori, 80);
      const jenis = req.body?.jenis === 'pengeluaran' ? 'pengeluaran' : 'pemasukan';
      const nominal = Number(req.body?.nominal);
      const keterangan = cleanStr(req.body?.keterangan, 240);
      const tanggalInput = cleanStr(req.body?.tanggal, 20);
      const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(tanggalInput) ? tanggalInput : existing.tanggal;

      if (!kategori || !keterangan || Number.isNaN(nominal) || nominal <= 0) {
        res.status(400).json({ error: 'Kategori, keterangan, dan nominal wajib diisi dengan benar.' });
        return;
      }

      const prevSummary = `${existing.jenis} ${existing.kategori} Rp${existing.nominal.toLocaleString('id-ID')}`;
      existing.kategori = kategori;
      existing.jenis = jenis;
      existing.nominal = nominal;
      existing.keterangan = keterangan;
      existing.tanggal = tanggal;

      store.addAuditLog({
        aksi: 'UBAH_MUTASI_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} · ${kategori}`,
        detail: `Mengubah mutasi kas (${prevSummary}) menjadi ${jenis} ${kategori} Rp${nominal.toLocaleString('id-ID')}: ${keterangan}`,
        status: 'berhasil',
      });

      res.json({ data: existing });
    }
  );

  router.delete(
    '/keuangan/kas/:id',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!hasBendaharaUtamaAuthority(user)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_HAPUS_KAS',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: req.params.id,
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menghapus mutasi kas.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Penghapusan mutasi kas khusus untuk Bendahara Utama atau Superadmin.',
        });
        return;
      }

      const idx = store.kas.findIndex((k) => k.id === req.params.id);
      if (idx < 0) {
        res.status(404).json({ error: 'Data mutasi kas tidak ditemukan.' });
        return;
      }

      const removed = store.kas[idx];
      store.kas.splice(idx, 1);

      store.addAuditLog({
        aksi: 'HAPUS_MUTASI_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${removed.jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} · ${removed.kategori}`,
        detail: `Menghapus mutasi kas ${removed.jenis} tanggal ${removed.tanggal} sebesar Rp${removed.nominal.toLocaleString('id-ID')}: ${removed.keterangan}`,
        status: 'berhasil',
      });

      res.json({ deletedId: removed.id });
    }
  );

  // =========================================================================
  // KAS KHUSUS SANTRI (RP 10.000 / BULAN — KHUSUS DEWAN PENGASUH & PENGURUS)
  // =========================================================================

  router.get(
    '/kas-santri',
    requireAuth,
    requireRole(['dewan_pengasuh', 'pengurus', 'superadmin']),
    (req: AuthenticatedRequest, res) => {
      const requestedPeriode = cleanStr(req.query?.periode, 10);
      const periode = /^\d{4}-\d{2}$/.test(requestedPeriode)
        ? requestedPeriode
        : store.getJakartaTodayDate().slice(0, 7);

      const activeSantri = store.santri.filter((s) => s.status === 'aktif');
      const records: KasSantriRecord[] = activeSantri.map((s) => {
        const existing = store.kasSantri.find(
          (k) => k.santriId === s.id && k.periode === periode
        );
        if (existing) return existing;
        return {
          id: `ksn-virtual-${s.id}-${periode}`,
          santriId: s.id,
          namaSantri: s.nama,
          nisSantri: s.nis,
          asrama: s.asrama,
          periode,
          nominal: 10000,
          status: 'belum_bayar',
          tanggalSetor: null,
          dicatatOleh: null,
          catatan: null,
        };
      });

      const lunasCount = records.filter((r) => r.status === 'lunas').length;
      const belumBayarCount = records.length - lunasCount;
      const saldoPeriodeIni = records
        .filter((r) => r.status === 'lunas')
        .reduce((acc, r) => acc + r.nominal, 0);
      const totalTerkumpulSemuaPeriode = store.kasSantri
        .filter((r) => r.status === 'lunas')
        .reduce((acc, r) => acc + r.nominal, 0);

      res.json({
        periode,
        nominalIuran: 10000,
        summary: {
          totalSantriAktif: records.length,
          lunasCount,
          belumBayarCount,
          saldoPeriodeIni,
          totalTerkumpul: totalTerkumpulSemuaPeriode,
        },
        records,
      });
    }
  );

  router.post(
    '/kas-santri/toggle',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!hasBendaharaKasSantriAuthority(user)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_KAS_SANTRI',
          kategori: 'Keuangan',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: cleanStr(req.body?.santriId, 60) || 'Kas Santri',
          detail:
            'Penolakan akses: Pengguna tanpa wewenang Bendahara Kas Santri, Bendahara Utama, atau Superadmin mencoba mengubah status Kas Santri.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Pencatatan Kas Santri hanya untuk Bendahara Kas Santri, Bendahara Utama, atau Superadmin.',
        });
        return;
      }

      const santriId = cleanStr(req.body?.santriId, 60);
      const periodeRaw = cleanStr(req.body?.periode, 10);
      const periode = /^\d{4}-\d{2}$/.test(periodeRaw)
        ? periodeRaw
        : store.getJakartaTodayDate().slice(0, 7);
      const nextStatus: 'lunas' | 'belum_bayar' =
        req.body?.status === 'belum_bayar' ? 'belum_bayar' : 'lunas';
      const catatan = cleanStr(req.body?.catatan, 200);

      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri) {
        res.status(404).json({ error: 'Santri tidak ditemukan.' });
        return;
      }

      const today = store.getJakartaTodayDate();
      let record = store.kasSantri.find(
        (k) => k.santriId === santri.id && k.periode === periode
      );

      if (record) {
        record.status = nextStatus;
        record.nominal = 10000;
        record.tanggalSetor = nextStatus === 'lunas' ? today : null;
        record.dicatatOleh = nextStatus === 'lunas' ? user.nama : null;
        record.catatan = catatan || (nextStatus === 'lunas' ? 'Setor iuran kas santri Rp 10.000' : null);
      } else {
        record = {
          id: genId('ksn'),
          santriId: santri.id,
          namaSantri: santri.nama,
          nisSantri: santri.nis,
          asrama: santri.asrama,
          periode,
          nominal: 10000,
          status: nextStatus,
          tanggalSetor: nextStatus === 'lunas' ? today : null,
          dicatatOleh: nextStatus === 'lunas' ? user.nama : null,
          catatan: catatan || (nextStatus === 'lunas' ? 'Setor iuran kas santri Rp 10.000' : null),
        };
        store.kasSantri.unshift(record);
      }

      store.addAuditLog({
        aksi: nextStatus === 'lunas' ? 'CATAT_KAS_SANTRI_LUNAS' : 'BATALKAN_KAS_SANTRI',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${santri.nama} (${periode})`,
        detail:
          nextStatus === 'lunas'
            ? `Kas santri periode ${periode} (Rp 10.000) ditandai lunas.`
            : `Status kas santri periode ${periode} dikembalikan ke belum bayar.`,
        status: 'berhasil',
      });

      res.json({ data: record });
    }
  );

  // =========================================================================
  // PENGUMUMAN ROUTES
  // =========================================================================

  router.get('/pengumuman', requireAuth, (req: AuthenticatedRequest, res) => {
    const nowMs = Date.now();
    store.pengumuman = store.pengumuman.filter((p) => {
      if (!p?.expiresAt || typeof p.expiresAt !== 'string') return true;
      const expMs = new Date(p.expiresAt).getTime();
      return Number.isNaN(expMs) || expMs > nowMs;
    });

    const user = req.user!;
    const userRoles = getUserRoles(user);
    const validPortalRoles: UserRole[] = [
      'superadmin',
      'dewan_pengasuh',
      'pengurus',
      'asatidz',
      'santri',
      'wali_santri',
    ];
    const requestedPortalRoleRaw = cleanStr(req.query?.portalRole, 30) as UserRole;
    const isRealSuperadmin =
      user.role === 'superadmin' ||
      user.authenticatedRole === 'superadmin' ||
      userRoles.includes('superadmin');
    const effectiveRole: UserRole = validPortalRoles.includes(requestedPortalRoleRaw)
      ? isRealSuperadmin || userRoles.includes(requestedPortalRoleRaw)
        ? requestedPortalRoleRaw
        : user.role
      : user.role;
    const isOversightMode =
      effectiveRole === 'superadmin' || effectiveRole === 'dewan_pengasuh';
    const isSuperadminPreviewing = isRealSuperadmin && effectiveRole !== 'superadmin';
    const legacyActiveWindowMs = 30 * 24 * 60 * 60 * 1000;

    const audienceFilter = cleanStr(req.query?.audience, 30);
    const ttlFilter = cleanStr(req.query?.ttl, 10);
    const statusFilter = cleanStr(req.query?.status, 24);

    const storedUser = store.users.find((u) => u.id === user.id) as
      | (typeof store.users[number] & { createdAt?: string })
      | undefined;
    const accountCreatedMs =
      !isOversightMode &&
      !isSuperadminPreviewing &&
      typeof storedUser?.createdAt === 'string' &&
      storedUser.createdAt.trim()
        ? new Date(storedUser.createdAt).getTime()
        : NaN;

    const list = store.pengumuman.filter((p) => {
      if (!p) return false;

      let targetsAll = false;
      let resolvedTargetList: UserRole[] = [];
      if (Array.isArray(p.targetRoles) && p.targetRoles.length > 0) {
        if (
          p.targetRoles.some(
            (r) => typeof r === 'string' && (r.toUpperCase() === 'ALL' || r.toLowerCase() === 'semua')
          )
        ) {
          targetsAll = true;
        } else {
          resolvedTargetList = p.targetRoles.filter((r): r is UserRole =>
            validPortalRoles.includes(r as UserRole)
          );
        }
      } else if (
        p.targetPeran === 'semua' ||
        (Array.isArray(p.targetPeran) && p.targetPeran.length === 0)
      ) {
        targetsAll = true;
      } else if (Array.isArray(p.targetPeran)) {
        resolvedTargetList = p.targetPeran.filter((r): r is UserRole =>
          validPortalRoles.includes(r as UserRole)
        );
      }

      if (!isOversightMode) {
        const allowedByAudience = targetsAll || resolvedTargetList.includes(effectiveRole);
        if (!allowedByAudience) return false;

        const isPinnedForGeneral = p.pinned === true && targetsAll;
        if (!isPinnedForGeneral) {
          const pubRaw = p.createdAt || p.tanggalPublikasi;
          const pubNormalized =
            typeof pubRaw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pubRaw.trim())
              ? `${pubRaw.trim()}T00:00:00`
              : pubRaw;
          const pubMs = pubNormalized ? new Date(pubNormalized).getTime() : NaN;
          if (!p.expiresAt && !Number.isNaN(pubMs) && nowMs - pubMs > legacyActiveWindowMs) {
            return false;
          }
          if (Number.isFinite(accountCreatedMs) && !Number.isNaN(pubMs) && pubMs < accountCreatedMs) {
            return false;
          }
        }
      }

      if (audienceFilter && audienceFilter !== 'all') {
        if (audienceFilter === 'umum') {
          if (!targetsAll) return false;
        } else if (validPortalRoles.includes(audienceFilter as UserRole)) {
          if (!targetsAll && !resolvedTargetList.includes(audienceFilter as UserRole)) {
            return false;
          }
        }
      }

      if (ttlFilter && ttlFilter !== 'all' && ['24h', '3d', '7d'].includes(ttlFilter)) {
        if ((p.ttlOption ?? '7d') !== ttlFilter) return false;
      }

      if (statusFilter && statusFilter !== 'all' && statusFilter !== 'aktif') {
        if (statusFilter === 'penting' && p.prioritas !== 'penting') return false;
        if (statusFilter === 'tersemat' && p.pinned !== true) return false;
        if (statusFilter === 'ticker' && p.showInTicker !== true) return false;
        if (statusFilter === 'segera_berakhir') {
          if (!p.expiresAt) return false;
          const expMs = new Date(p.expiresAt).getTime();
          if (Number.isNaN(expMs) || expMs <= nowMs || expMs - nowMs > 24 * 60 * 60 * 1000) {
            return false;
          }
        }
      }

      return true;
    });
    res.json({ data: list });
  });

  router.post(
    '/pengumuman',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const judul = cleanStr(req.body?.judul, 140);
      const isi = cleanStr(req.body?.isi, 800);
      const kategoriRaw = cleanStr(req.body?.kategori, 30);
      const prioritas = req.body?.prioritas === 'penting' ? 'penting' : 'normal';
      const targetRaw = req.body?.targetRoles ?? req.body?.targetPeran;

      if (!judul || !isi) {
        res.status(400).json({ error: 'Judul dan isi pengumuman wajib diisi.' });
        return;
      }

      const ttlDurationMap: Record<'24h' | '3d' | '7d', number> = {
        '24h': 24 * 60 * 60 * 1000,
        '3d': 3 * 24 * 60 * 60 * 1000,
        '7d': 7 * 24 * 60 * 60 * 1000,
      };
      const requestedTtl = cleanStr(req.body?.ttlOption, 10);
      const ttlOption: '24h' | '3d' | '7d' =
        requestedTtl === '24h' || requestedTtl === '3d' || requestedTtl === '7d'
          ? requestedTtl
          : '7d';
      const createdAtMs = Date.now();
      const nowIso = new Date(createdAtMs).toISOString();
      const expiresAt = new Date(createdAtMs + ttlDurationMap[ttlOption]).toISOString();

      const validKat: PengumumanRecord['kategori'][] = [
        'Akademik',
        'Keamanan',
        'Keuangan',
        'Kegiatan',
        'Kebijakan',
      ];
      const kategori = validKat.includes(kategoriRaw as PengumumanRecord['kategori'])
        ? (kategoriRaw as PengumumanRecord['kategori'])
        : 'Kegiatan';

      const validRoles: UserRole[] = [
        'dewan_pengasuh',
        'wali_santri',
        'santri',
        'pengurus',
        'asatidz',
      ];
      const targetRawArr = Array.isArray(targetRaw)
        ? targetRaw
        : typeof targetRaw === 'string' && targetRaw.trim()
        ? [targetRaw.trim()]
        : [];
      const requestsAll =
        targetRawArr.length === 0 ||
        targetRawArr.some(
          (r) =>
            typeof r === 'string' &&
            (r.trim().toUpperCase() === 'ALL' || r.trim().toLowerCase() === 'semua')
        );
      const filteredTargets = requestsAll
        ? []
        : Array.from(
            new Set(
              targetRawArr.filter((r): r is UserRole => validRoles.includes(r as UserRole))
            )
          );
      const targetPeran: PengumumanRecord['targetPeran'] =
        filteredTargets.length > 0 ? filteredTargets : 'semua';
      const targetRoles: PengumumanTargetRole[] =
        filteredTargets.length > 0 ? filteredTargets : ['ALL'];

      const record: PengumumanRecord = {
        id: genId('pgm'),
        judul,
        isi,
        kategori,
        targetPeran,
        targetRoles,
        penulisId: req.user!.id,
        penulis: req.user!.nama,
        jabatanPenulis: req.user!.jabatan,
        tanggalPublikasi: nowIso.slice(0, 10),
        createdAt: nowIso,
        ttlOption,
        expiresAt,
        pinned: req.body?.pinned === true,
        prioritas,
        showInTicker: req.body?.showInTicker === true,
      };

      store.pengumuman.unshift(record);
      res.status(201).json({ data: record });
    }
  );

  router.patch(
    '/pengumuman/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const target = store.pengumuman.find((p) => p.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data pengumuman tidak ditemukan.' });
        return;
      }
      if (typeof req.body?.judul === 'string' && req.body.judul.trim()) {
        target.judul = cleanStr(req.body.judul, 140);
      }
      if (typeof req.body?.isi === 'string' && req.body.isi.trim()) {
        target.isi = cleanStr(req.body.isi, 800);
      }
      if (typeof req.body?.kategori === 'string') {
        const validKat: PengumumanRecord['kategori'][] = [
          'Akademik',
          'Keamanan',
          'Keuangan',
          'Kegiatan',
          'Kebijakan',
        ];
        if (validKat.includes(req.body.kategori as PengumumanRecord['kategori'])) {
          target.kategori = req.body.kategori as PengumumanRecord['kategori'];
        }
      }
      if (typeof req.body?.showInTicker === 'boolean') {
        target.showInTicker = req.body.showInTicker;
      }
      if (typeof req.body?.pinned === 'boolean') {
        target.pinned = req.body.pinned;
      }
      if (req.body?.prioritas === 'penting' || req.body?.prioritas === 'normal') {
        target.prioritas = req.body.prioritas;
      }
      if (req.body?.ttlOption !== undefined) {
        const ttlDurationMap: Record<'24h' | '3d' | '7d', number> = {
          '24h': 24 * 60 * 60 * 1000,
          '3d': 3 * 24 * 60 * 60 * 1000,
          '7d': 7 * 24 * 60 * 60 * 1000,
        };
        const nextTtl = cleanStr(req.body.ttlOption, 10);
        if (nextTtl !== '24h' && nextTtl !== '3d' && nextTtl !== '7d') {
          res.status(400).json({
            error: 'Pilihan durasi kedaluwarsa harus 24 Jam, 3 Hari, atau 1 Minggu.',
          });
          return;
        }
        target.ttlOption = nextTtl;
        target.expiresAt = new Date(Date.now() + ttlDurationMap[nextTtl]).toISOString();
      } else if (
        req.body?.expiresAt !== undefined &&
        req.body?.expiresAt !== null &&
        req.body?.expiresAt !== ''
      ) {
        const expStr = cleanStr(req.body.expiresAt, 50);
        const expMs = new Date(expStr).getTime();
        if (Number.isNaN(expMs)) {
          res.status(400).json({ error: 'Tanggal/waktu kedaluwarsa tidak valid.' });
          return;
        }
        target.expiresAt = new Date(expMs).toISOString();
      }
      if (req.body?.targetRoles !== undefined || req.body?.targetPeran !== undefined) {
        const validRoles: UserRole[] = [
          'dewan_pengasuh',
          'wali_santri',
          'santri',
          'pengurus',
          'asatidz',
        ];
        const targetRaw = req.body?.targetRoles ?? req.body?.targetPeran;
        const targetRawArr = Array.isArray(targetRaw)
          ? targetRaw
          : typeof targetRaw === 'string' && targetRaw.trim()
          ? [targetRaw.trim()]
          : [];
        const requestsAll =
          targetRawArr.length === 0 ||
          targetRawArr.some(
            (r) =>
              typeof r === 'string' &&
              (r.trim().toUpperCase() === 'ALL' || r.trim().toLowerCase() === 'semua')
          );
        const filteredTargets = requestsAll
          ? []
          : Array.from(
              new Set(
                targetRawArr.filter((r): r is UserRole => validRoles.includes(r as UserRole))
              )
            );
        target.targetPeran = filteredTargets.length > 0 ? filteredTargets : 'semua';
        target.targetRoles = filteredTargets.length > 0 ? filteredTargets : ['ALL'];
      }
      res.json({ data: target });
    }
  );

  router.delete(
    '/pengumuman/:id',
    requireAuth,
    requireRole(['superadmin']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      if (!isTrueSuperadminAccount(user)) {
        res.status(403).json({
          error: 'Hanya Superadmin yang dapat menghapus pengumuman secara permanen.',
        });
        return;
      }
      const idx = store.pengumuman.findIndex((p) => p.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Data pengumuman tidak ditemukan.' });
        return;
      }
      store.pengumuman.splice(idx, 1);
      res.json({ deletedId: req.params.id });
    }
  );

  const validTickerColors: TickerTextColor[] = [
    '#A7F3D0',
    '#FFFFFF',
    '#FFD700',
    '#00FF88',
    '#00F5FF',
    '#38BDF8',
    'random',
  ];
  const validTickerFonts: TickerFontStyle[] = ['modern', 'serif', 'bold', 'italic'];
  const validTickerSpeeds: TickerSpeed[] = ['tenang', 'normal', 'cepat'];

  router.get('/ticker-config', requireAuth, (_req, res) => {
    const current = store.tickerConfig;
    const normalizedColor: TickerTextColor = validTickerColors.includes(current.textColor)
      ? current.textColor
      : '#A7F3D0';
    res.json({
      data:
        normalizedColor === current.textColor
          ? current
          : { ...current, textColor: normalizedColor },
    });
  });

  router.put(
    '/ticker-config',
    requireAuth,
    requireRole(['dewan_pengasuh', 'superadmin']),
    async (req: AuthenticatedRequest, res) => {
      const current = store.tickerConfig;
      const rawReqColor =
        typeof req.body?.textColor === 'string' ? req.body.textColor.trim() : '';
      const mappedColor =
        rawReqColor.toLowerCase() === 'random'
          ? 'random'
          : rawReqColor.toUpperCase() === '#D1FAE5'
          ? '#A7F3D0'
          : rawReqColor.toUpperCase();
      const fallbackCurrent = validTickerColors.includes(current.textColor)
        ? current.textColor
        : '#A7F3D0';
      const textColor = validTickerColors.includes(mappedColor as TickerTextColor)
        ? (mappedColor as TickerTextColor)
        : fallbackCurrent;
      const fontStyle = validTickerFonts.includes(req.body?.fontStyle)
        ? (req.body.fontStyle as TickerFontStyle)
        : current.fontStyle;
      const speed = validTickerSpeeds.includes(req.body?.speed)
        ? (req.body.speed as TickerSpeed)
        : current.speed;
      const nowIso = store.getJakartaNowIso();
      const rawItems = Array.isArray(req.body?.customItems)
        ? req.body.customItems
        : current.customItems;
      const customItems: TickerCustomItem[] = rawItems
        .filter((item: unknown): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item: Record<string, unknown>) => ({
          id: cleanStr(item.id, 60) || genId('tck'),
          text: cleanStr(item.text, 260),
          active: item.active !== false,
          createdAt: cleanStr(item.createdAt, 40) || nowIso,
          updatedBy: req.user!.nama,
        }))
        .filter((item: TickerCustomItem) => item.text.length > 0)
        .slice(0, 40);

      const nextConfig: TickerConfig = {
        customItems,
        textColor,
        fontStyle,
        speed,
        updatedAt: nowIso,
        updatedBy: req.user!.nama,
      };
      store.tickerConfig = nextConfig;
      await store.flushNow();
      res.json({ data: nextConfig });
    }
  );

  // =========================================================================
  // KEBIJAKAN PESANTREN (DEWAN PENGASUH)
  // =========================================================================

  router.get(
    '/kebijakan',
    requireAuth,
    requireRole(['dewan_pengasuh', 'pengurus', 'asatidz']),
    (_req, res) => {
      res.json({ data: store.kebijakan });
    }
  );

  router.post(
    '/kebijakan',
    requireAuth,
    requireRole(['dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const judul = cleanStr(req.body?.judul, 160);
      const bidangRaw = cleanStr(req.body?.bidang, 50);
      const ringkasan = cleanStr(req.body?.ringkasan, 600);
      const statusRaw = cleanStr(req.body?.status, 30);

      if (!judul || !ringkasan) {
        res.status(400).json({ error: 'Judul dan ringkasan kebijakan wajib diisi.' });
        return;
      }

      const validBidang: KebijakanRecord['bidang'][] = [
        'Pendidikan',
        'Keamanan & Perizinan',
        'Keuangan',
        'Kesantrian',
      ];
      const bidang = validBidang.includes(bidangRaw as KebijakanRecord['bidang'])
        ? (bidangRaw as KebijakanRecord['bidang'])
        : 'Kesantrian';

      const status: KebijakanRecord['status'] =
        statusRaw === 'dalam_tinjauan' || statusRaw === 'arsip' ? statusRaw : 'berlaku';

      const record: KebijakanRecord = {
        id: genId('kbj'),
        nomorSurat: `SK-DP/AHK/${String(store.kebijakan.length + 20).padStart(3, '0')}/2026`,
        judul,
        bidang,
        ringkasan,
        status,
        tanggalEfektif: new Date().toISOString().slice(0, 10),
        disahkanOleh: req.user!.nama,
      };

      store.kebijakan.unshift(record);
      res.status(201).json({ data: record });
    }
  );

  router.patch(
    '/kebijakan/:id',
    requireAuth,
    requireRole(['dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const target = store.kebijakan.find((k) => k.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Kebijakan tidak ditemukan.' });
        return;
      }
      const status = cleanStr(req.body?.status, 30);
      if (!['berlaku', 'dalam_tinjauan', 'arsip'].includes(status)) {
        res.status(400).json({ error: 'Status kebijakan tidak valid.' });
        return;
      }
      target.status = status as KebijakanRecord['status'];
      res.json({ data: target });
    }
  );

  // =========================================================================
  // KELAS / HALAQAH & LAPORAN PEMBELAJARAN
  // =========================================================================

  router.get('/kelas', requireAuth, (_req, res) => {
    res.json({ data: store.kelas });
  });

  router.post(
    '/kelas',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const namaKelas = cleanStr(req.body?.namaKelas, 100);
      const program = cleanStr(req.body?.program, 80);
      const ustadzNama = cleanStr(req.body?.ustadzNama, 100);
      const waliKelas = cleanStr(req.body?.waliKelas, 100);
      const mapelIds = Array.isArray(req.body?.mapelIds)
        ? (req.body.mapelIds as unknown[]).filter(
            (id): id is string => typeof id === 'string' && id.trim() !== ''
          )
        : undefined;
      const jadwal = cleanStr(req.body?.jadwal, 100);
      const ruang = cleanStr(req.body?.ruang, 80);
      const capNum = Number(req.body?.kapasitas);
      const kapasitas =
        req.body?.kapasitas !== undefined &&
        req.body?.kapasitas !== null &&
        req.body?.kapasitas !== '' &&
        Number.isFinite(capNum) &&
        capNum > 0
          ? Math.max(1, Math.min(500, Math.round(capNum)))
          : undefined;

      if (!namaKelas) {
        res.status(400).json({ error: 'Nama Kelas / Halaqah wajib diisi.' });
        return;
      }

      const created: KelasRecord = {
        id: genId('kls'),
        namaKelas,
        program,
        ...(kapasitas !== undefined ? { kapasitas } : {}),
        ...(ustadzNama ? { ustadzId: req.user!.id, ustadzNama } : {}),
        ...(waliKelas ? { waliKelas } : {}),
        ...(mapelIds && mapelIds.length > 0 ? { mapelIds } : {}),
        ...(jadwal ? { jadwal } : {}),
        ...(ruang ? { ruang } : {}),
      };
      store.kelas.push(created);
      store.addAuditLog({
        aksi: 'TAMBAH_KELAS',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: created.program ? `${created.namaKelas} (${created.program})` : created.namaKelas,
        detail: `Menambahkan master kelas/halaqah${created.kapasitas ? ` kapasitas ${created.kapasitas} santri` : ''}.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: created });
    }
  );

  router.post(
    '/kelas/bulk-import',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const rawRows = Array.isArray(req.body?.rows)
        ? (req.body.rows as Record<string, unknown>[])
        : [];
      if (rawRows.length === 0) {
        res.status(400).json({ error: 'Tidak ada baris data kelas untuk diimpor.' });
        return;
      }
      if (rawRows.length > 500) {
        res.status(400).json({ error: 'Maksimal 500 baris data kelas per sekali impor.' });
        return;
      }

      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      const errors: string[] = [];
      const affected: KelasRecord[] = [];

      for (let i = 0; i < rawRows.length; i += 1) {
        const row = rawRows[i] || {};
        const rowNum = i + 2;
        const namaKelas = cleanStr(row.namaKelas, 100);
        if (!namaKelas) {
          skipped += 1;
          errors.push(`Baris ${rowNum}: Nama Kelas / Halaqah kosong.`);
          continue;
        }
        const program = cleanStr(row.program, 80);
        const capNum = Number(row.kapasitas);
        const kapasitas =
          row.kapasitas !== undefined &&
          row.kapasitas !== null &&
          row.kapasitas !== '' &&
          Number.isFinite(capNum) &&
          capNum > 0
            ? Math.max(1, Math.min(500, Math.round(capNum)))
            : undefined;

        const existing = store.kelas.find(
          (k) => k.namaKelas.toLowerCase() === namaKelas.toLowerCase()
        );
        if (existing) {
          if (program) existing.program = program;
          if (kapasitas !== undefined) existing.kapasitas = kapasitas;
          updated += 1;
          affected.push(existing);
        } else {
          const created: KelasRecord = {
            id: genId('kls'),
            namaKelas,
            program,
            ...(kapasitas !== undefined ? { kapasitas } : {}),
          };
          store.kelas.push(created);
          inserted += 1;
          affected.push(created);
        }
      }

      store.addAuditLog({
        aksi: 'IMPOR_KELAS_MASSAL',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${inserted + updated} Kelas`,
        detail: `Impor massal kelas: ${inserted} ditambah, ${updated} diperbarui, ${skipped} dilewati.`,
        status: inserted + updated > 0 ? 'berhasil' : 'peringatan',
      });

      res.status(201).json({
        inserted,
        updated,
        skipped,
        errors: errors.slice(0, 20),
        data: affected,
      });
    }
  );

  router.patch(
    '/kelas/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const target = store.kelas.find((k) => k.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data kelas/halaqah tidak ditemukan.' });
        return;
      }
      if (typeof req.body?.namaKelas === 'string' && req.body.namaKelas.trim()) {
        target.namaKelas = cleanStr(req.body.namaKelas, 100);
      }
      if (req.body?.program !== undefined) {
        target.program = cleanStr(req.body.program, 80);
      }
      if (req.body?.ustadzNama !== undefined) {
        const u = cleanStr(req.body.ustadzNama, 100);
        target.ustadzNama = u || undefined;
      }
      if (req.body?.waliKelas !== undefined) {
        const w = cleanStr(req.body.waliKelas, 100);
        target.waliKelas = w || undefined;
      }
      if (req.body?.mapelIds !== undefined) {
        if (Array.isArray(req.body.mapelIds)) {
          const cleaned = (req.body.mapelIds as unknown[]).filter(
            (mid): mid is string => typeof mid === 'string' && mid.trim() !== ''
          );
          target.mapelIds = cleaned.length > 0 ? cleaned : undefined;
        } else {
          target.mapelIds = undefined;
        }
      }
      if (req.body?.jadwal !== undefined) {
        const j = cleanStr(req.body.jadwal, 100);
        target.jadwal = j || undefined;
      }
      if (req.body?.ruang !== undefined) {
        const r = cleanStr(req.body.ruang, 80);
        target.ruang = r || undefined;
      }
      if (req.body?.kapasitas !== undefined) {
        if (req.body.kapasitas === null || req.body.kapasitas === '') {
          target.kapasitas = undefined;
        } else {
          const cap = Number(req.body.kapasitas);
          if (!Number.isNaN(cap) && cap > 0) {
            target.kapasitas = Math.max(1, Math.min(500, Math.round(cap)));
          } else {
            target.kapasitas = undefined;
          }
        }
      }
      for (const s of store.santri) {
        if (s.kelasId === target.id) {
          s.namaKelas = target.namaKelas;
        }
      }
      store.addAuditLog({
        aksi: 'UBAH_KELAS',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: target.program ? `${target.namaKelas} (${target.program})` : target.namaKelas,
        detail: 'Memperbarui data master kelas/halaqah.',
        status: 'berhasil',
      });
      res.json({ data: target });
    }
  );

  router.delete(
    '/kelas/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const idx = store.kelas.findIndex((k) => k.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Data kelas/halaqah tidak ditemukan.' });
        return;
      }
      const [removed] = store.kelas.splice(idx, 1);
      store.addAuditLog({
        aksi: 'HAPUS_KELAS',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: removed.program ? `${removed.namaKelas} (${removed.program})` : removed.namaKelas,
        detail: 'Menghapus data master kelas/halaqah.',
        status: 'peringatan',
      });
      res.json({ deleted: removed });
    }
  );

  // =========================================================================
  // MASTER DAERAH / ASRAMA & NAMA KAMAR
  // =========================================================================

  router.get('/asrama-kamar', requireAuth, (_req: AuthenticatedRequest, res) => {
    res.json({
      daerah: store.daerahAsrama,
      kamar: store.kamarAsrama,
    });
  });

  router.post(
    '/daerah-asrama',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const namaDaerah = cleanStr(req.body?.namaDaerah, 80);
      const komplek: 'Putra' | 'Putri' =
        req.body?.komplek === 'Putri' ? 'Putri' : 'Putra';
      const pembinaDaerah = cleanStr(req.body?.pembinaDaerah, 100) || req.user!.nama;

      if (!namaDaerah) {
        res.status(400).json({ error: 'Nama Daerah / Asrama wajib diisi.' });
        return;
      }

      const created = {
        id: genId('drh'),
        namaDaerah,
        komplek: komplek as 'Putra' | 'Putri',
        pembinaDaerah,
      };
      store.daerahAsrama.push(created);
      store.addAuditLog({
        aksi: 'TAMBAH_DAERAH_ASRAMA',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${created.namaDaerah} (${created.komplek})`,
        detail: `Menambahkan master daerah/asrama dengan pembina ${created.pembinaDaerah}.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: created });
    }
  );

  router.patch(
    '/daerah-asrama/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const target = store.daerahAsrama.find((d) => d.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Daerah / Asrama tidak ditemukan.' });
        return;
      }
      const oldName = target.namaDaerah;
      if (typeof req.body?.namaDaerah === 'string' && req.body.namaDaerah.trim()) {
        target.namaDaerah = cleanStr(req.body.namaDaerah, 80);
      }
      if (req.body?.komplek === 'Putra' || req.body?.komplek === 'Putri') {
        target.komplek = req.body.komplek;
      }
      if (typeof req.body?.pembinaDaerah === 'string' && req.body.pembinaDaerah.trim()) {
        target.pembinaDaerah = cleanStr(req.body.pembinaDaerah, 100);
      }
      for (const k of store.kamarAsrama) {
        if (k.daerahId === target.id) k.namaDaerah = target.namaDaerah;
      }
      for (const s of store.santri) {
        if (s.daerahId === target.id || s.asrama === oldName) {
          s.asrama = target.namaDaerah;
        }
      }
      store.addAuditLog({
        aksi: 'UBAH_DAERAH_ASRAMA',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.namaDaerah} (${target.komplek})`,
        detail: 'Memperbarui master daerah/asrama.',
        status: 'berhasil',
      });
      res.json({ data: target });
    }
  );

  router.delete(
    '/daerah-asrama/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const idx = store.daerahAsrama.findIndex((d) => d.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Daerah / Asrama tidak ditemukan.' });
        return;
      }
      const [removed] = store.daerahAsrama.splice(idx, 1);
      store.kamarAsrama = store.kamarAsrama.filter((k) => k.daerahId !== removed.id);
      store.addAuditLog({
        aksi: 'HAPUS_DAERAH_ASRAMA',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${removed.namaDaerah} (${removed.komplek})`,
        detail: 'Menghapus master daerah/asrama beserta daftar kamarnya.',
        status: 'peringatan',
      });
      res.json({ deleted: removed });
    }
  );

  router.post(
    '/kamar-asrama',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const daerahId = cleanStr(req.body?.daerahId, 60);
      const namaKamar = cleanStr(req.body?.namaKamar, 80);
      const kapasitas = Math.max(1, Math.min(100, Number(req.body?.kapasitas) || 12));

      const daerah = store.daerahAsrama.find((d) => d.id === daerahId);
      if (!daerah || !namaKamar) {
        res.status(400).json({ error: 'Daerah / Asrama dan Nama Kamar wajib diisi.' });
        return;
      }

      const created = {
        id: genId('kmr'),
        daerahId: daerah.id,
        namaDaerah: daerah.namaDaerah,
        namaKamar,
        kapasitas,
      };
      store.kamarAsrama.push(created);
      store.addAuditLog({
        aksi: 'TAMBAH_KAMAR_ASRAMA',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${created.namaDaerah} · Kamar ${created.namaKamar}`,
        detail: `Menambahkan master kamar asrama kapasitas ${created.kapasitas} santri.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: created });
    }
  );

  router.patch(
    '/kamar-asrama/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const target = store.kamarAsrama.find((k) => k.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Nama kamar tidak ditemukan.' });
        return;
      }
      const oldKamarName = target.namaKamar;
      if (typeof req.body?.namaKamar === 'string' && req.body.namaKamar.trim()) {
        target.namaKamar = cleanStr(req.body.namaKamar, 80);
      }
      if (req.body?.kapasitas !== undefined) {
        const cap = Number(req.body.kapasitas);
        if (!Number.isNaN(cap) && cap > 0) target.kapasitas = cap;
      }
      for (const s of store.santri) {
        if (
          s.kamarId === target.id ||
          (s.asrama === target.namaDaerah && s.kamar === oldKamarName)
        ) {
          s.kamar = target.namaKamar;
        }
      }
      store.addAuditLog({
        aksi: 'UBAH_KAMAR_ASRAMA',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.namaDaerah} · Kamar ${target.namaKamar}`,
        detail: 'Memperbarui master nama/kapasitas kamar asrama.',
        status: 'berhasil',
      });
      res.json({ data: target });
    }
  );

  router.delete(
    '/kamar-asrama/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const idx = store.kamarAsrama.findIndex((k) => k.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Nama kamar tidak ditemukan.' });
        return;
      }
      const [removed] = store.kamarAsrama.splice(idx, 1);
      store.addAuditLog({
        aksi: 'HAPUS_KAMAR_ASRAMA',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${removed.namaDaerah} · Kamar ${removed.namaKamar}`,
        detail: 'Menghapus kamar dari master asrama.',
        status: 'peringatan',
      });
      res.json({ deleted: removed });
    }
  );

  router.get(
    '/laporan-pembelajaran',
    requireAuth,
    requireRole(['asatidz', 'dewan_pengasuh', 'pengurus']),
    (_req, res) => {
      res.json({ data: store.laporanPembelajaran });
    }
  );

  router.post(
    '/laporan-pembelajaran',
    requireAuth,
    requireRole(['asatidz']),
    (req: AuthenticatedRequest, res) => {
      const kelasId = cleanStr(req.body?.kelasId, 60);
      const materi = cleanStr(req.body?.materi, 200);
      const jumlahHadir = Number(req.body?.jumlahHadir);
      const totalSantri = Number(req.body?.totalSantri);
      const kendala = cleanStr(req.body?.kendala, 300) || 'Tidak ada kendala berarti.';
      const rekomendasi = cleanStr(req.body?.rekomendasi, 300) || 'Lanjutkan sesuai silabus.';

      const kelas = store.kelas.find((k) => k.id === kelasId);
      if (!kelas || !materi || Number.isNaN(jumlahHadir) || Number.isNaN(totalSantri) || totalSantri < 1) {
        res.status(400).json({ error: 'Kelas, materi, dan data kehadiran wajib diisi.' });
        return;
      }

      const record: LaporanPembelajaranRecord = {
        id: genId('lpr'),
        kelasId: kelas.id,
        namaKelas: kelas.namaKelas,
        tanggal: new Date().toISOString().slice(0, 10),
        materi,
        jumlahHadir: Math.min(jumlahHadir, totalSantri),
        totalSantri,
        kendala,
        rekomendasi,
        ustadzNama: req.user!.nama,
      };

      store.laporanPembelajaran.unshift(record);
      res.status(201).json({ data: record });
    }
  );

  // =========================================================================
  // KEDISIPLINAN & JADWAL HARIAN
  // =========================================================================

  router.get('/kedisiplinan', requireAuth, (req: AuthenticatedRequest, res) => {
    const scopedIds = getScopedSantriIds(req.user!);
    const list = scopedIds
      ? store.kedisiplinan.filter((d) => scopedIds.includes(d.santriId))
      : store.kedisiplinan;
    res.json({ data: list });
  });

  router.post(
    '/kedisiplinan',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      if (
        userHasRole(req.user!, 'pengurus') &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        !userHasRole(req.user!, 'asatidz') &&
        !hasPengurusCapability(req.user!, 'poin_disiplin')
      ) {
        res.status(403).json({
          error:
            'Akses ditolak: Pencatatan poin kedisiplinan hanya untuk divisi Keamanan & Gerbang atau Kesantrian & Asrama.',
        });
        return;
      }
      const santriId = cleanStr(req.body?.santriId, 60);
      const jenis = req.body?.jenis === 'apresiasi' ? 'apresiasi' : 'pelanggaran';
      const kategori = cleanStr(req.body?.kategori, 80);
      const poinRaw = Math.abs(Number(req.body?.poin) || 5);
      const keterangan = cleanStr(req.body?.keterangan, 240);

      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri || !kategori || !keterangan) {
        res.status(400).json({ error: 'Santri, kategori, dan keterangan kedisiplinan wajib diisi.' });
        return;
      }

      const poin = jenis === 'apresiasi' ? poinRaw : -poinRaw;
      santri.poinKedisiplinan = Math.max(0, Math.min(100, santri.poinKedisiplinan + poin));

      const record: KedisiplinanRecord = {
        id: genId('dsp'),
        santriId: santri.id,
        namaSantri: santri.nama,
        tanggal: new Date().toISOString().slice(0, 10),
        jenis,
        kategori,
        poin,
        keterangan,
        petugas: req.user!.nama,
      };

      store.kedisiplinan.unshift(record);
      res.status(201).json({ data: record });
    }
  );

  router.get('/jadwal-harian', requireAuth, (_req, res) => {
    res.json({ data: store.jadwalHarian });
  });

  router.post(
    '/jadwal-harian',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const waktuMulai = cleanStr(req.body?.waktuMulai, 10);
      const waktuSelesai = cleanStr(req.body?.waktuSelesai, 10);
      const kegiatan = cleanStr(req.body?.kegiatan, 160);
      const bagianRaw = cleanStr(req.body?.bagian, 20);
      const lokasi = cleanStr(req.body?.lokasi, 100) || 'Lingkungan Pondok';
      const penanggungJawab = cleanStr(req.body?.penanggungJawab, 100) || req.user!.nama;

      if (!waktuMulai || !waktuSelesai || !kegiatan) {
        res.status(400).json({ error: 'Jam mulai, jam selesai, dan nama kegiatan wajib diisi.' });
        return;
      }

      const validBagian = ['Pagi', 'Siang', 'Sore', 'Malam'] as const;
      const bagian = validBagian.includes(bagianRaw as (typeof validBagian)[number])
        ? (bagianRaw as (typeof validBagian)[number])
        : 'Pagi';

      const created = {
        id: genId('jh'),
        waktuMulai,
        waktuSelesai,
        kegiatan,
        bagian,
        lokasi,
        penanggungJawab,
      };
      store.jadwalHarian.push(created);
      store.jadwalHarian.sort((a, b) => a.waktuMulai.localeCompare(b.waktuMulai));
      res.status(201).json({ data: created });
    }
  );

  const updateJadwalHarianHandler = (req: AuthenticatedRequest, res: ExpressResponse) => {
    const idx = store.jadwalHarian.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Jadwal tidak ditemukan.' });
      return;
    }
    const existing = store.jadwalHarian[idx];
    const body = req.body ?? {};
    const hasField = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
    const waktuMulai = hasField('waktuMulai') ? cleanStr(body.waktuMulai, 10) : existing.waktuMulai;
    const waktuSelesai = hasField('waktuSelesai')
      ? cleanStr(body.waktuSelesai, 10)
      : existing.waktuSelesai;
    const kegiatan = hasField('kegiatan') ? cleanStr(body.kegiatan, 160) : existing.kegiatan;
    const bagianRaw = hasField('bagian') ? cleanStr(body.bagian, 20) : existing.bagian;
    const lokasi = hasField('lokasi')
      ? cleanStr(body.lokasi, 100) || 'Lingkungan Pondok'
      : existing.lokasi;
    const penanggungJawab = hasField('penanggungJawab')
      ? cleanStr(body.penanggungJawab, 100) || req.user!.nama
      : existing.penanggungJawab;

    if (!waktuMulai || !waktuSelesai || !kegiatan) {
      res.status(400).json({ error: 'Jam mulai, jam selesai, dan nama kegiatan wajib diisi.' });
      return;
    }

    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!timePattern.test(waktuMulai) || !timePattern.test(waktuSelesai)) {
      res.status(400).json({ error: 'Format jam mulai dan jam selesai harus HH:MM (24 jam).' });
      return;
    }

    const validBagian = ['Pagi', 'Siang', 'Sore', 'Malam'] as const;
    const bagian = validBagian.includes(bagianRaw as (typeof validBagian)[number])
      ? (bagianRaw as (typeof validBagian)[number])
      : existing.bagian;

    const updated = {
      id: existing.id,
      waktuMulai,
      waktuSelesai,
      kegiatan,
      bagian,
      lokasi,
      penanggungJawab,
    };
    store.jadwalHarian[idx] = updated;
    store.jadwalHarian.sort((a, b) => a.waktuMulai.localeCompare(b.waktuMulai));
    res.json({ data: updated });
  };

  router.patch(
    '/jadwal-harian/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    updateJadwalHarianHandler
  );

  router.put(
    '/jadwal-harian/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    updateJadwalHarianHandler
  );

  router.delete(
    '/jadwal-harian/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const idx = store.jadwalHarian.findIndex((j) => j.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Jadwal tidak ditemukan.' });
        return;
      }
      const [removed] = store.jadwalHarian.splice(idx, 1);
      res.json({ deleted: removed });
    }
  );

  // =========================================================================
  // MASTER JENJANG PENDIDIKAN, KITAB / MATA PELAJARAN & JADWAL PELAJARAN
  // =========================================================================

  router.get('/jenjang', requireAuth, (_req, res) => {
    const sorted = [...store.jenjang].sort((a, b) => a.urutan - b.urutan);
    res.json({ data: sorted });
  });

  router.post(
    '/jenjang',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const namaJenjang = cleanStr(req.body?.namaJenjang, 100);
      if (!namaJenjang) {
        res.status(400).json({ error: 'Nama jenjang pendidikan wajib diisi.' });
        return;
      }
      const rawKode = cleanStr(req.body?.kode, 30);
      const kode =
        rawKode ||
        namaJenjang
          .replace(/[^A-Za-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .toUpperCase()
          .slice(0, 12);
      const parsedUrutan = Number(req.body?.urutan);
      const urutan =
        !Number.isNaN(parsedUrutan) && parsedUrutan > 0
          ? Math.round(parsedUrutan)
          : store.jenjang.length + 1;
      const aktif = req.body?.aktif === false ? false : true;

      const created: JenjangRecord = {
        id: genId('jnj'),
        namaJenjang,
        kode,
        urutan,
        aktif,
      };
      store.jenjang.push(created);
      store.jenjang.sort((a, b) => a.urutan - b.urutan);
      store.addAuditLog({
        aksi: 'TAMBAH_JENJANG',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${created.namaJenjang} (${created.kode})`,
        detail: `Menambahkan master jenjang pendidikan urutan #${created.urutan}.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: created });
    }
  );

  router.put(
    '/jenjang/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const target = store.jenjang.find((j) => j.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data jenjang pendidikan tidak ditemukan.' });
        return;
      }
      const namaJenjang = cleanStr(req.body?.namaJenjang, 100);
      if (namaJenjang) target.namaJenjang = namaJenjang;
      if (typeof req.body?.kode === 'string' && req.body.kode.trim()) {
        target.kode = cleanStr(req.body.kode, 30).toUpperCase();
      }
      if (req.body?.urutan !== undefined) {
        const urutan = Number(req.body.urutan);
        if (!Number.isNaN(urutan) && urutan > 0) {
          target.urutan = Math.round(urutan);
        }
      }
      if (typeof req.body?.aktif === 'boolean') {
        target.aktif = req.body.aktif;
      }
      store.jenjang.sort((a, b) => a.urutan - b.urutan);
      store.addAuditLog({
        aksi: 'UBAH_JENJANG',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.namaJenjang} (${target.kode})`,
        detail: `Memperbarui master jenjang pendidikan (urutan #${target.urutan}, aktif: ${target.aktif}).`,
        status: 'berhasil',
      });
      res.json({ data: target });
    }
  );

  router.delete(
    '/jenjang/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const idx = store.jenjang.findIndex((j) => j.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Data jenjang pendidikan tidak ditemukan.' });
        return;
      }
      const [removed] = store.jenjang.splice(idx, 1);
      store.addAuditLog({
        aksi: 'HAPUS_JENJANG',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${removed.namaJenjang} (${removed.kode})`,
        detail: 'Menghapus data jenjang pendidikan dari master akademik.',
        status: 'peringatan',
      });
      res.json({ deleted: removed });
    }
  );

  router.get('/mata-pelajaran', requireAuth, (_req, res) => {
    res.json({ data: store.mataPelajaran });
  });

  router.post(
    '/mata-pelajaran',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const kode = cleanStr(req.body?.kode, 30).toUpperCase();
      const namaPelajaran = cleanStr(req.body?.namaPelajaran, 120);
      const kitab = cleanStr(req.body?.kitab, 140) || namaPelajaran;
      const kkmNum = Number(req.body?.kkm);
      const kkm =
        req.body?.kkm !== undefined &&
        req.body?.kkm !== null &&
        req.body?.kkm !== '' &&
        Number.isFinite(kkmNum)
          ? Math.max(0, Math.min(100, Math.round(kkmNum)))
          : 75;
      const kategoriRaw = cleanStr(req.body?.kategori, 30);
      const jenjangNama = cleanStr(req.body?.jenjangNama, 100);
      const rawKelasIds = Array.isArray(req.body?.kelasIds)
        ? (req.body.kelasIds as unknown[]).map((v) => cleanStr(v, 60)).filter(Boolean)
        : [];
      const singleKelasId = cleanStr(req.body?.kelasId, 60);
      const kelasIds = Array.from(
        new Set(rawKelasIds.length > 0 ? rawKelasIds : singleKelasId ? [singleKelasId] : [])
      ).slice(0, 50);

      const rawKelasNamas = Array.isArray(req.body?.kelasNamas)
        ? (req.body.kelasNamas as unknown[]).map((v) => cleanStr(v, 100)).filter(Boolean)
        : [];
      const resolvedNamesFromIds = kelasIds
        .map((kid) => store.kelas.find((k) => k.id === kid)?.namaKelas || '')
        .filter(Boolean);
      const singleKelasNama = cleanStr(req.body?.kelasNama, 100);
      const kelasNamasMap = new Map<string, string>();
      for (const nm of [...rawKelasNamas, ...resolvedNamesFromIds, ...(singleKelasNama ? [singleKelasNama] : [])]) {
        const key = nm.toLowerCase();
        if (nm && !kelasNamasMap.has(key)) kelasNamasMap.set(key, nm);
      }
      const kelasNamas = Array.from(kelasNamasMap.values()).slice(0, 50);

      const kelasId = kelasIds[0] || '';
      const kelasNama = kelasNamas[0] || '';
      const aktif = req.body?.aktif === false ? false : true;

      if (!namaPelajaran) {
        res.status(400).json({ error: 'Nama Kitab / Mata Pelajaran wajib diisi.' });
        return;
      }

      const validKategori: MataPelajaranRecord['kategori'][] = [
        'Diniyah',
        'Tahfidz',
        'Kitab Kuning',
        'Umum',
      ];
      const kategori = validKategori.includes(kategoriRaw as MataPelajaranRecord['kategori'])
        ? (kategoriRaw as MataPelajaranRecord['kategori'])
        : 'Diniyah';

      const created: MataPelajaranRecord = {
        id: genId('mpl'),
        ...(kode ? { kode } : {}),
        namaPelajaran,
        kitab,
        kkm,
        kategori,
        jenjangNama: jenjangNama || undefined,
        ...(kelasId ? { kelasId } : {}),
        ...(kelasNama ? { kelasNama } : {}),
        ...(kelasIds.length > 0 ? { kelasIds } : {}),
        ...(kelasNamas.length > 0 ? { kelasNamas } : {}),
        aktif,
      };
      store.mataPelajaran.push(created);
      store.addAuditLog({
        aksi: 'TAMBAH_MATA_PELAJARAN',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: created.kode ? `[${created.kode}] ${created.namaPelajaran}` : created.namaPelajaran,
        detail: `Menambahkan master kitab/mata pelajaran dengan KKM ${created.kkm ?? 75}.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: created });
    }
  );

  router.post(
    '/mata-pelajaran/bulk-import',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const rawRows = Array.isArray(req.body?.rows)
        ? (req.body.rows as Record<string, unknown>[])
        : [];
      if (rawRows.length === 0) {
        res.status(400).json({ error: 'Tidak ada baris data kitab/mata pelajaran untuk diimpor.' });
        return;
      }
      if (rawRows.length > 500) {
        res.status(400).json({ error: 'Maksimal 500 baris data kitab/mapel per sekali impor.' });
        return;
      }

      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      const errors: string[] = [];
      const affected: MataPelajaranRecord[] = [];

      for (let i = 0; i < rawRows.length; i += 1) {
        const row = rawRows[i] || {};
        const rowNum = i + 2;
        const namaPelajaran = cleanStr(row.namaPelajaran, 120);
        if (!namaPelajaran) {
          skipped += 1;
          errors.push(`Baris ${rowNum}: Nama Kitab / Pelajaran kosong.`);
          continue;
        }
        const kode = cleanStr(row.kode, 30).toUpperCase();
        const kkmNum = Number(row.kkm);
        const kkm =
          row.kkm !== undefined && row.kkm !== null && row.kkm !== '' && Number.isFinite(kkmNum)
            ? Math.max(0, Math.min(100, Math.round(kkmNum)))
            : 75;

        const existing = store.mataPelajaran.find(
          (m) =>
            (kode && m.kode && m.kode.toUpperCase() === kode) ||
            m.namaPelajaran.toLowerCase() === namaPelajaran.toLowerCase()
        );
        if (existing) {
          if (kode) existing.kode = kode;
          existing.namaPelajaran = namaPelajaran;
          existing.kkm = kkm;
          updated += 1;
          affected.push(existing);
        } else {
          const created: MataPelajaranRecord = {
            id: genId('mpl'),
            ...(kode ? { kode } : {}),
            namaPelajaran,
            kitab: namaPelajaran,
            kkm,
            kategori: 'Diniyah',
            aktif: true,
          };
          store.mataPelajaran.push(created);
          inserted += 1;
          affected.push(created);
        }
      }

      store.addAuditLog({
        aksi: 'IMPOR_MATA_PELAJARAN_MASSAL',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${inserted + updated} Kitab / Mapel`,
        detail: `Impor massal kitab/mapel: ${inserted} ditambah, ${updated} diperbarui, ${skipped} dilewati.`,
        status: inserted + updated > 0 ? 'berhasil' : 'peringatan',
      });

      res.status(201).json({
        inserted,
        updated,
        skipped,
        errors: errors.slice(0, 20),
        data: affected,
      });
    }
  );

  router.put(
    '/mata-pelajaran/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const target = store.mataPelajaran.find((m) => m.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data mata pelajaran / kitab tidak ditemukan.' });
        return;
      }
      if (req.body?.kode !== undefined) {
        const k = cleanStr(req.body.kode, 30).toUpperCase();
        target.kode = k || undefined;
      }
      const namaPelajaran = cleanStr(req.body?.namaPelajaran, 120);
      if (namaPelajaran) target.namaPelajaran = namaPelajaran;
      if (typeof req.body?.kitab === 'string' && req.body.kitab.trim()) {
        target.kitab = cleanStr(req.body.kitab, 140);
      } else if (namaPelajaran && !target.kitab) {
        target.kitab = namaPelajaran;
      }
      if (req.body?.kkm !== undefined) {
        const kkmNum = Number(req.body.kkm);
        if (Number.isFinite(kkmNum)) {
          target.kkm = Math.max(0, Math.min(100, Math.round(kkmNum)));
        }
      }
      const kategoriRaw = cleanStr(req.body?.kategori, 30);
      const validKategori: MataPelajaranRecord['kategori'][] = [
        'Diniyah',
        'Tahfidz',
        'Kitab Kuning',
        'Umum',
      ];
      if (validKategori.includes(kategoriRaw as MataPelajaranRecord['kategori'])) {
        target.kategori = kategoriRaw as MataPelajaranRecord['kategori'];
      }
      if (req.body?.jenjangNama !== undefined) {
        const jn = cleanStr(req.body.jenjangNama, 100);
        target.jenjangNama = jn || undefined;
      }
      if (
        req.body?.kelasIds !== undefined ||
        req.body?.kelasNamas !== undefined ||
        req.body?.kelasId !== undefined
      ) {
        const rawKelasIds = Array.isArray(req.body?.kelasIds)
          ? (req.body.kelasIds as unknown[]).map((v) => cleanStr(v, 60)).filter(Boolean)
          : [];
        const singleKelasId = cleanStr(req.body?.kelasId, 60);
        const kelasIds = Array.from(
          new Set(rawKelasIds.length > 0 ? rawKelasIds : singleKelasId ? [singleKelasId] : [])
        ).slice(0, 50);

        const rawKelasNamas = Array.isArray(req.body?.kelasNamas)
          ? (req.body.kelasNamas as unknown[]).map((v) => cleanStr(v, 100)).filter(Boolean)
          : [];
        const resolvedNamesFromIds = kelasIds
          .map((kid) => store.kelas.find((k) => k.id === kid)?.namaKelas || '')
          .filter(Boolean);
        const singleKelasNama = cleanStr(req.body?.kelasNama, 100);
        const kelasNamasMap = new Map<string, string>();
        for (const nm of [...rawKelasNamas, ...resolvedNamesFromIds, ...(singleKelasNama ? [singleKelasNama] : [])]) {
          const key = nm.toLowerCase();
          if (nm && !kelasNamasMap.has(key)) kelasNamasMap.set(key, nm);
        }
        const kelasNamas = Array.from(kelasNamasMap.values()).slice(0, 50);

        target.kelasIds = kelasIds.length > 0 ? kelasIds : undefined;
        target.kelasNamas = kelasNamas.length > 0 ? kelasNamas : undefined;
        target.kelasId = kelasIds[0] || undefined;
        target.kelasNama = kelasNamas[0] || undefined;
      } else if (req.body?.kelasNama !== undefined) {
        const kn = cleanStr(req.body.kelasNama, 100);
        target.kelasNama = kn || undefined;
        target.kelasNamas = kn ? [kn] : undefined;
      }
      if (typeof req.body?.aktif === 'boolean') {
        target.aktif = req.body.aktif;
      }
      store.addAuditLog({
        aksi: 'UBAH_MATA_PELAJARAN',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: target.kode ? `[${target.kode}] ${target.namaPelajaran}` : target.namaPelajaran,
        detail: `Memperbarui master kitab/mata pelajaran (KKM ${target.kkm ?? 75}).`,
        status: 'berhasil',
      });
      res.json({ data: target });
    }
  );

  router.delete(
    '/mata-pelajaran/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const idx = store.mataPelajaran.findIndex((m) => m.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Data mata pelajaran / kitab tidak ditemukan.' });
        return;
      }
      const [removed] = store.mataPelajaran.splice(idx, 1);
      store.addAuditLog({
        aksi: 'HAPUS_MATA_PELAJARAN',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: removed.kode ? `[${removed.kode}] ${removed.namaPelajaran}` : removed.namaPelajaran,
        detail: 'Menghapus mata pelajaran / kitab dari master akademik.',
        status: 'peringatan',
      });
      res.json({ deleted: removed });
    }
  );

  router.get('/jadwal-pelajaran', requireAuth, (_req, res) => {
    res.json({ data: store.jadwalPelajaran });
  });

  router.post(
    '/jadwal-pelajaran',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const validHari: JadwalPelajaranItem['hari'][] = [
        'Senin',
        'Selasa',
        'Rabu',
        'Kamis',
        'Jumat',
        'Sabtu',
      ];
      const hariRaw = cleanStr(req.body?.hari, 20);
      const hari = validHari.includes(hariRaw as JadwalPelajaranItem['hari'])
        ? (hariRaw as JadwalPelajaranItem['hari'])
        : 'Senin';
      const waktu = cleanStr(req.body?.waktu, 60);
      const kelasId = cleanStr(req.body?.kelasId, 60);
      const mataPelajaran = cleanStr(req.body?.mataPelajaran, 120);
      const kitab = cleanStr(req.body?.kitab, 140) || '-';
      const ustadzNama = cleanStr(req.body?.ustadzNama, 100) || req.user!.nama;
      const ruang = cleanStr(req.body?.ruang, 100) || 'Ruang Kelas Pondok';
      const kategoriRaw = cleanStr(req.body?.kategori, 30);
      const validKategori: JadwalPelajaranItem['kategori'][] = [
        'Diniyah',
        'Tahfidz',
        'Kitab Kuning',
        'Umum',
      ];
      const kategori = validKategori.includes(kategoriRaw as JadwalPelajaranItem['kategori'])
        ? (kategoriRaw as JadwalPelajaranItem['kategori'])
        : 'Diniyah';

      const kelasRef = store.kelas.find((k) => k.id === kelasId);
      if (!kelasRef || !waktu || !mataPelajaran) {
        res
          .status(400)
          .json({ error: 'Hari, waktu, kelas/halaqah, dan mata pelajaran wajib diisi.' });
        return;
      }

      const created: JadwalPelajaranItem = {
        id: genId('jpl'),
        hari,
        waktu,
        mataPelajaran,
        kitab,
        kelasId: kelasRef.id,
        namaKelas: kelasRef.namaKelas,
        ustadzNama,
        ruang,
        kategori,
      };
      store.jadwalPelajaran.push(created);
      store.addAuditLog({
        aksi: 'TAMBAH_JADWAL_PELAJARAN',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${created.hari} ${created.waktu} · ${created.mataPelajaran}`,
        detail: `Menambahkan jadwal pelajaran untuk ${created.namaKelas} (${created.ustadzNama}).`,
        status: 'berhasil',
      });
      res.status(201).json({ data: created });
    }
  );

  router.put(
    '/jadwal-pelajaran/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const target = store.jadwalPelajaran.find((j) => j.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data jadwal pelajaran tidak ditemukan.' });
        return;
      }
      const validHari: JadwalPelajaranItem['hari'][] = [
        'Senin',
        'Selasa',
        'Rabu',
        'Kamis',
        'Jumat',
        'Sabtu',
      ];
      const hariRaw = cleanStr(req.body?.hari, 20);
      if (validHari.includes(hariRaw as JadwalPelajaranItem['hari'])) {
        target.hari = hariRaw as JadwalPelajaranItem['hari'];
      }
      if (typeof req.body?.waktu === 'string' && req.body.waktu.trim()) {
        target.waktu = cleanStr(req.body.waktu, 60);
      }
      if (typeof req.body?.kelasId === 'string' && req.body.kelasId.trim()) {
        const kelasRef = store.kelas.find((k) => k.id === req.body.kelasId);
        if (!kelasRef) {
          res.status(400).json({ error: 'Kelas / Halaqah yang dipilih tidak valid.' });
          return;
        }
        target.kelasId = kelasRef.id;
        target.namaKelas = kelasRef.namaKelas;
      }
      if (typeof req.body?.mataPelajaran === 'string' && req.body.mataPelajaran.trim()) {
        target.mataPelajaran = cleanStr(req.body.mataPelajaran, 120);
      }
      if (typeof req.body?.kitab === 'string' && req.body.kitab.trim()) {
        target.kitab = cleanStr(req.body.kitab, 140);
      }
      if (typeof req.body?.ustadzNama === 'string' && req.body.ustadzNama.trim()) {
        target.ustadzNama = cleanStr(req.body.ustadzNama, 100);
      }
      if (typeof req.body?.ruang === 'string' && req.body.ruang.trim()) {
        target.ruang = cleanStr(req.body.ruang, 100);
      }
      const kategoriRaw = cleanStr(req.body?.kategori, 30);
      const validKategori: JadwalPelajaranItem['kategori'][] = [
        'Diniyah',
        'Tahfidz',
        'Kitab Kuning',
        'Umum',
      ];
      if (validKategori.includes(kategoriRaw as JadwalPelajaranItem['kategori'])) {
        target.kategori = kategoriRaw as JadwalPelajaranItem['kategori'];
      }

      store.addAuditLog({
        aksi: 'UBAH_JADWAL_PELAJARAN',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.hari} ${target.waktu} · ${target.mataPelajaran}`,
        detail: `Memperbarui jadwal pelajaran untuk ${target.namaKelas}.`,
        status: 'berhasil',
      });
      res.json({ data: target });
    }
  );

  router.delete(
    '/jadwal-pelajaran/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh', 'asatidz']),
    (req: AuthenticatedRequest, res) => {
      const idx = store.jadwalPelajaran.findIndex((j) => j.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Data jadwal pelajaran tidak ditemukan.' });
        return;
      }
      const [removed] = store.jadwalPelajaran.splice(idx, 1);
      store.addAuditLog({
        aksi: 'HAPUS_JADWAL_PELAJARAN',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${removed.hari} ${removed.waktu} · ${removed.mataPelajaran}`,
        detail: `Menghapus jadwal pelajaran kelas ${removed.namaKelas}.`,
        status: 'peringatan',
      });
      res.json({ deleted: removed });
    }
  );

  // =========================================================================
  // PEMANTAUAN SANTRI PULANG (PENGURUS, ASATIDZ, DEWAN PENGASUH)
  // =========================================================================

  router.get(
    '/pemantauan-pulang',
    requireAuth,
    requireRole(['dewan_pengasuh', 'pengurus', 'asatidz', 'wali_santri']),
    (req: AuthenticatedRequest, res) => {
      const nowMs = new Date(`${store.getJakartaNowIso()}+07:00`).getTime();
      const modeConfig = store.getEvaluatedModeLiburan();
      const pesertaLiburanSet = new Set(modeConfig.pesertaSantriIds ?? []);
      const aktifSantri = store.santri.filter((s) => s.status === 'aktif');

      const sedangPulangSantriIds = new Set<string>();
      const izinKeluarBiasaIds = new Set<string>();
      const belumKembaliJadwalIds = new Set<string>();

      const daftar: PemantauanSantriPulangRow[] = [];

      for (const izin of store.perizinan) {
        const snt = store.santri.find((s) => s.id === izin.santriId);
        if (!snt) continue;

        const batasMs = new Date(
          izin.batasKembali.includes('+') || izin.batasKembali.endsWith('Z')
            ? izin.batasKembali
            : `${izin.batasKembali}+07:00`
        ).getTime();
        const isOverdueActive =
          izin.status === 'sedang_keluar' && !Number.isNaN(batasMs) && nowMs > batasMs;
        const overdueMinutes = isOverdueActive
          ? Math.max(1, Math.round((nowMs - batasMs) / 60000))
          : izin.keterlambatanMenit;

        let statusKepulangan: PemantauanSantriPulangRow['statusKepulangan'] = 'sudah_kembali';
        if (izin.status === 'sedang_keluar') {
          if (isOverdueActive) {
            statusKepulangan = 'belum_kembali_terlambat';
            belumKembaliJadwalIds.add(snt.id);
          }
          if (izin.jenisIzin === 'Izin Pulang' || izin.jenisIzin === 'Liburan Resmi') {
            if (!isOverdueActive) statusKepulangan = 'sedang_pulang';
            sedangPulangSantriIds.add(snt.id);
          } else {
            if (!isOverdueActive) statusKepulangan = 'izin_keluar_biasa';
            izinKeluarBiasaIds.add(snt.id);
          }
        } else if (izin.status === 'menunggu_persetujuan' || izin.status === 'disetujui') {
          statusKepulangan = 'menunggu_keberangkatan';
        } else {
          statusKepulangan = 'sudah_kembali';
        }

        daftar.push({
          santriId: snt.id,
          nis: snt.nis,
          namaSantri: snt.nama,
          jenjang: snt.jenjang,
          namaKelas: snt.namaKelas,
          asrama: snt.asrama,
          kodeIzin: izin.kodeIzin,
          jenisIzin: izin.jenisIzin,
          waktuKeluar: izin.waktuKeluarAktual ?? izin.waktuKeluarRencana,
          batasKembali: izin.batasKembali,
          waktuKembaliAktual: izin.waktuKembaliAktual,
          alasanPulang: izin.alasan,
          tujuan: izin.tujuan,
          disetujuiOleh: izin.disetujuiOleh,
          statusPerizinan: izin.status,
          statusKepulangan,
          keterlambatanMenit: overdueMinutes,
          ikutModeLiburan:
            modeConfig.statusEfektif === 'aktif' && pesertaLiburanSet.has(snt.id),
        });
      }
      const scopedIds = getScopedSantriIds(req.user!);
      const visibleDaftar = scopedIds
        ? daftar.filter((row) => scopedIds.includes(row.santriId))
        : daftar;
      const outsideUnion = new Set([...sedangPulangSantriIds, ...izinKeluarBiasaIds]);
      const summary: PemantauanPulangSummary = {
        totalSantri: aktifSantri.length,
        diPesantren: Math.max(0, aktifSantri.length - outsideUnion.size),
        sedangPulang: sedangPulangSantriIds.size,
        izinKeluar: izinKeluarBiasaIds.size,
        belumKembaliSesuaiJadwal: belumKembaliJadwalIds.size,
        daftar: visibleDaftar,
      };

      res.json(summary);
    }
  );

  // =========================================================================
  // MODE LIBURAN / PULANGAN PESANTREN & KEGIATAN SANTRI DI RUMAH
  // =========================================================================

  router.get('/liburan/server-time', (_req, res) => {
    const serverNow = getJakartaTimePartsFromEpoch(Date.now());
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      date: serverNow.date,
      time: serverNow.time,
      minutesOfDay: serverNow.minutesOfDay,
      nowIso: serverNow.iso,
      timezone: 'Asia/Jakarta',
      offset: '+07:00',
      source: 'server',
    });
  });

  router.get('/liburan/monitoring', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const serverNow = getJakartaTimePartsFromEpoch(Date.now());
    const today = serverNow.date;
    const config = store.getEvaluatedModeLiburan(today);
    const rawTanggal = cleanStr(req.query?.tanggal, 10);
    const defaultTanggal =
      today > config.tanggalBerakhir
        ? config.tanggalBerakhir
        : today < config.tanggalMulai
        ? config.tanggalMulai
        : today;
    const tanggalTerpilih = /^\d{4}-\d{2}-\d{2}$/.test(rawTanggal)
      ? rawTanggal
      : defaultTanggal;

    const pesertaIds = config.pesertaSantriIds ?? [];
    const scopedIds = getScopedSantriIds(user);

    const targetSantriList = store.santri.filter((s) => {
      if (scopedIds) {
        return scopedIds.includes(s.id);
      }
      return pesertaIds.includes(s.id);
    });

    const masterSorted = [...store.kegiatanRumahMaster].sort((a, b) => a.urutan - b.urutan);
    const totalMaster = masterSorted.length;
    const kegiatanNameById = new Map<string, string>(
      masterSorted.map((item) => [item.id, item.nama])
    );

    const toEpochSafe = (iso?: string | null): number => {
      if (!iso || typeof iso !== 'string') return 0;
      const withTz = /(?:Z|[+-]\d{2}:\d{2})$/i.test(iso) ? iso : `${iso}+07:00`;
      const ms = Date.parse(withTz);
      return Number.isFinite(ms) ? ms : 0;
    };

    const pickBetterRow = <T extends { status: 'sudah' | 'belum'; waktuPengisian: string | null; catatan: string | null }>(
      a: T,
      b: T
    ): T => {
      if (a.status === 'sudah' && b.status !== 'sudah') return a;
      if (b.status === 'sudah' && a.status !== 'sudah') return b;
      const aTs = toEpochSafe(a.waktuPengisian);
      const bTs = toEpochSafe(b.waktuPengisian);
      if (bTs > aTs) return b;
      if (aTs > bTs) return a;
      if (!a.catatan && b.catatan) return b;
      return a;
    };

    const isCancelledByAudit = (
      santriNama: string,
      tgl: string,
      kegNama: string,
      latestSudahIso: string | null
    ): boolean => {
      const targetExpected = `${santriNama} (${tgl})`.trim().toLowerCase();
      const markerPrefix = `koreksi manual ${kegNama}:`.toLowerCase();
      let latest: { waktuEpoch: number; isCancel: boolean } | null = null;
      for (const log of store.auditLogs) {
        if (!log) continue;
        if (
          log.aksi !== 'KOREKSI_CHECKLIST_LIBURAN' &&
          log.aksi !== 'OVERRIDE_CHECKLIST_LIBURAN'
        ) {
          continue;
        }
        if ((log.target ?? '').trim().toLowerCase() !== targetExpected) continue;
        const detailLower = (log.detail ?? '').trim().toLowerCase();
        if (!detailLower.includes(markerPrefix)) continue;
        const isCancel = detailLower.includes('-> tidak dilaksanakan');
        const isRestore = detailLower.includes('-> sudah dilaksanakan');
        if (!isCancel && !isRestore) continue;
        const waktuEpoch = toEpochSafe(log.waktu);
        if (!latest || waktuEpoch >= latest.waktuEpoch) {
          latest = { waktuEpoch, isCancel };
        }
      }
      if (!latest || !latest.isCancel) return false;
      return toEpochSafe(latestSudahIso) <= latest.waktuEpoch;
    };

    const santriReports: SantriKegiatanMonitorRow[] = targetSantriList.map((snt) => {
      const logsForDate = store.laporanKegiatanRumah.filter(
        (l) => l.santriId === snt.id && l.tanggal === tanggalTerpilih
      );
      const grouped = new Map<string, typeof logsForDate>();
      for (const l of logsForDate) {
        const list = grouped.get(l.kegiatanId);
        if (list) list.push(l);
        else grouped.set(l.kegiatanId, [l]);
      }
      const logMap = new Map<string, (typeof logsForDate)[number]>();
      grouped.forEach((items, kegId) => {
        if (items.length === 1) {
          logMap.set(kegId, items[0]);
          return;
        }
        const sudahItems = items.filter((i) => i.status === 'sudah');
        const belumItems = items.filter((i) => i.status !== 'sudah');
        if (sudahItems.length > 0 && belumItems.length > 0 && kegId !== UZUR_SENTINEL_KEGIATAN_ID) {
          const bestSudah = sudahItems.reduce((acc, cur) => pickBetterRow(acc, cur));
          const kegNama = kegiatanNameById.get(kegId) ?? bestSudah.namaKegiatan ?? '';
          if (
            kegNama &&
            isCancelledByAudit(snt.nama, tanggalTerpilih, kegNama, bestSudah.waktuPengisian)
          ) {
            logMap.set(kegId, belumItems.reduce((acc, cur) => pickBetterRow(acc, cur)));
            return;
          }
          logMap.set(kegId, bestSudah);
          return;
        }
        logMap.set(kegId, items.reduce((acc, cur) => pickBetterRow(acc, cur)));
      });

      const uzurRecord = logMap.get(UZUR_SENTINEL_KEGIATAN_ID);
      const uzurParsed = parseUzurDayCatatan(uzurRecord?.catatan);
      const uzurHariIni = uzurParsed.active;
      const uzurCatatan = uzurParsed.note;

      const detailHarian = masterSorted.map((item) => {
        const found = logMap.get(item.id);
        const status: 'sudah' | 'belum' = found?.status === 'sudah' ? 'sudah' : 'belum';
        const parsedCatatan = parseLiburanItemCatatan(found?.catatan);
        const tidakDilaksanakan = status === 'belum' && parsedCatatan.isTidakDilaksanakan;
        const uzurExempt =
          uzurHariIni && status === 'belum' && isIbadahKhususForUzur(item.kategori);
        return {
          kegiatanId: item.id,
          nama: item.nama,
          jadwalWaktu: item.jadwalWaktu,
          target: item.target,
          kategori: item.kategori,
          status,
          waktuPengisian: found?.waktuPengisian ?? null,
          catatan: parsedCatatan.displayText,
          tidakDilaksanakan,
          alasanSingkat: tidakDilaksanakan ? parsedCatatan.reason : null,
          uzurExempt,
        };
      });

      const sudahSelesai = detailHarian.filter((d) => d.status === 'sudah').length;
      const belumSelesai = Math.max(0, totalMaster - sudahSelesai);
      const persentase = computeLiburanPercentage(sudahSelesai, totalMaster);
      const jumlahUzur = detailHarian.filter((d) => d.uzurExempt).length;
      const jumlahTidakDilaksanakan = detailHarian.filter((d) => d.tidakDilaksanakan).length;

      const filledTimes = detailHarian
        .filter((d) => d.status === 'sudah')
        .map((d) => d.waktuPengisian)
        .filter((t): t is string => Boolean(t))
        .sort();
      const waktuPengisianTerakhir =
        filledTimes.length > 0 ? filledTimes[filledTimes.length - 1] : null;

      const allSantriLogs = store.laporanKegiatanRumah.filter(
        (l) => l.santriId === snt.id && l.kegiatanId !== UZUR_SENTINEL_KEGIATAN_ID
      );
      const datesSet = new Set<string>(allSantriLogs.map((l) => l.tanggal));
      const riwayatPerTanggal = Array.from(datesSet)
        .sort((a, b) => b.localeCompare(a))
        .map((tgl) => {
          const dayLogs = allSantriLogs.filter((l) => l.tanggal === tgl && l.status === 'sudah');
          const daySudah = new Set(dayLogs.map((l) => l.kegiatanId)).size;
          const denom = Math.max(totalMaster, daySudah);
          const dayTimes = dayLogs
            .map((l) => l.waktuPengisian)
            .filter((t): t is string => Boolean(t))
            .sort();
          return {
            tanggal: tgl,
            sudah: daySudah,
            belum: Math.max(0, denom - daySudah),
            total: denom,
            persentase: computeLiburanPercentage(daySudah, denom),
            waktuTerakhir: dayTimes.length > 0 ? dayTimes[dayTimes.length - 1] : null,
          };
        });

      const linkedUser = store.users.find(
        (u) => u.role === 'santri' && u.santriId === snt.id
      );

      return {
        santriId: snt.id,
        nis: snt.nis,
        namaSantri: snt.nama,
        jenjang: snt.jenjang,
        namaKelas: snt.namaKelas,
        asrama: snt.asrama,
        sudahSelesai,
        belumSelesai,
        totalKegiatan: totalMaster,
        persentase,
        sudahMengisiTanggalIni: sudahSelesai > 0,
        waktuPengisianTerakhir,
        uzurHariIni,
        uzurCatatan,
        jumlahUzur,
        jumlahTidakDilaksanakan,
        akunDitemukan: Boolean(linkedUser),
        akunTeraktivasi: Boolean(linkedUser?.isActivated),
        akunPernahLogin: Boolean(linkedUser?.lastLoginAt),
        detailHarian,
        riwayatPerTanggal,
      };
    });

    const totalSantriLiburan = pesertaIds.length;
    const santriSudahMengisi = santriReports.filter((r) => r.sudahMengisiTanggalIni).length;
    const santriBelumMengisi = Math.max(0, santriReports.length - santriSudahMengisi);
    const totalCheckedItems = santriReports.reduce((acc, r) => acc + r.sudahSelesai, 0);
    const totalScheduledItems = santriReports.reduce((acc, r) => acc + r.totalKegiatan, 0);
    const persentasePelaksanaan = computeLiburanPercentage(
      totalCheckedItems,
      totalScheduledItems
    );

    const payload: MonitoringLiburanResponse = {
      config,
      kegiatanMaster: masterSorted,
      tanggalTerpilih,
      hariIni: today,
      serverNowIso: serverNow.iso,
      serverTimeVerified: true,
      ringkasan: {
        totalSantriLiburan,
        santriSudahMengisi,
        santriBelumMengisi,
        persentasePelaksanaan,
      },
      santriReports,
    };

    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });

  router.patch(
    '/liburan/config',
    requireAuth,
    requireRole(['pengurus']),
    (req: AuthenticatedRequest, res) => {
      if (!hasPengurusCapability(req.user!, 'mode_liburan')) {
        res.status(403).json({
          error:
            'Akses Khusus Divisi Keamanan: Pengelolaan Mode Liburan hanya untuk wewenang Keamanan & Gerbang.',
        });
        return;
      }
      const namaPeriode = cleanStr(req.body?.namaPeriode, 160);
      const tanggalMulai = cleanStr(req.body?.tanggalMulai, 10);
      const tanggalBerakhir = cleanStr(req.body?.tanggalBerakhir, 10);
      const jamBerangkatRaw = cleanStr(req.body?.jamBerangkat, 5);
      const jamKembaliRaw = cleanStr(req.body?.jamKembali, 5);
      const kelompokRaw = cleanStr(req.body?.kelompokTipe, 30) as KelompokLiburanTipe;
      const asramaTarget = cleanStr(req.body?.asramaTarget, 80) || null;
      const targetHarianPersen = Number(req.body?.targetHarianPersen);
      const catatanKebijakan = cleanStr(req.body?.catatanKebijakan, 400);
      const aktif = Boolean(req.body?.aktif);

      if (tanggalMulai && !/^\d{4}-\d{2}-\d{2}$/.test(tanggalMulai)) {
        res.status(400).json({ error: 'Format tanggal mulai tidak valid (YYYY-MM-DD).' });
        return;
      }
      if (tanggalBerakhir && !/^\d{4}-\d{2}-\d{2}$/.test(tanggalBerakhir)) {
        res.status(400).json({ error: 'Format tanggal berakhir tidak valid (YYYY-MM-DD).' });
        return;
      }
      if (jamBerangkatRaw && !/^\d{2}:\d{2}$/.test(jamBerangkatRaw)) {
        res.status(400).json({ error: 'Format jam berangkat tidak valid (JJ:MM).' });
        return;
      }
      if (jamKembaliRaw && !/^\d{2}:\d{2}$/.test(jamKembaliRaw)) {
        res.status(400).json({ error: 'Format jam kembali tidak valid (JJ:MM).' });
        return;
      }

      const nextStart = tanggalMulai || store.modeLiburan.tanggalMulai;
      const nextEnd = tanggalBerakhir || store.modeLiburan.tanggalBerakhir;
      if (nextEnd < nextStart) {
        res.status(400).json({
          error: 'Tanggal berakhir liburan harus sama atau setelah tanggal mulai.',
        });
        return;
      }
      const nextJamBerangkat = jamBerangkatRaw || store.modeLiburan.jamBerangkat;
      const nextJamKembali = jamKembaliRaw || store.modeLiburan.jamKembali;
      if (
        nextEnd === nextStart &&
        nextJamBerangkat &&
        nextJamKembali &&
        nextJamKembali < nextJamBerangkat
      ) {
        res.status(400).json({
          error: 'Batas jam kembali harus sama atau setelah jam berangkat.',
        });
        return;
      }

      const validKelompok: KelompokLiburanTipe[] = [
        'semua_aktif',
        'putra',
        'putri',
        'asrama',
        'pilihan',
      ];
      const nextKelompok = validKelompok.includes(kelompokRaw)
        ? kelompokRaw
        : store.modeLiburan.kelompokTipe;

      const validSantriIds = new Set(store.santri.map((s) => s.id));
      const nextPilihan = Array.isArray(req.body?.santriIdsPilihan)
        ? req.body.santriIdsPilihan.filter(
            (id: unknown): id is string => typeof id === 'string' && validSantriIds.has(id)
          )
        : store.modeLiburan.santriIdsPilihan;

      const resolvedConfigId =
        !store.modeLiburan.id || store.modeLiburan.id === 'lib-default'
          ? `lib-${nextStart}`
          : store.modeLiburan.id;
      store.modeLiburan = {
        ...store.modeLiburan,
        id: resolvedConfigId,
        aktif,
        namaPeriode: namaPeriode || store.modeLiburan.namaPeriode,
        tanggalMulai: nextStart,
        tanggalBerakhir: nextEnd,
        ...(nextJamBerangkat ? { jamBerangkat: nextJamBerangkat } : {}),
        ...(nextJamKembali ? { jamKembali: nextJamKembali } : {}),
        kelompokTipe: nextKelompok,
        asramaTarget: nextKelompok === 'asrama' ? asramaTarget : null,
        santriIdsPilihan: nextKelompok === 'pilihan' ? nextPilihan : store.modeLiburan.santriIdsPilihan,
        targetHarianPersen:
          !Number.isNaN(targetHarianPersen) &&
          targetHarianPersen >= 10 &&
          targetHarianPersen <= 100
            ? Math.round(targetHarianPersen)
            : store.modeLiburan.targetHarianPersen,
        catatanKebijakan: catatanKebijakan || store.modeLiburan.catatanKebijakan,
        diperbaruiOleh: req.user!.nama,
        diperbaruiPada: store.getJakartaNowIso(),
      };

      const evaluated = store.getEvaluatedModeLiburan();
      const jamInfo =
        evaluated.jamBerangkat || evaluated.jamKembali
          ? ` (${evaluated.jamBerangkat || '--:--'} s.d. ${evaluated.jamKembali || '--:--'})`
          : '';
      store.addAuditLog({
        aksi: 'UBAH_MODE_LIBURAN',
        kategori: 'Mode Liburan',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: evaluated.namaPeriode,
        detail: `Status: ${evaluated.statusEfektif}, Periode: ${evaluated.tanggalMulai} s.d. ${evaluated.tanggalBerakhir}${jamInfo}, Kelompok: ${evaluated.kelompokTipe}.`,
        status: 'berhasil',
      });
      res.json({ data: evaluated });
    }
  );

  router.post(
    '/liburan/kegiatan',
    requireAuth,
    requireRole(['pengurus']),
    (req: AuthenticatedRequest, res) => {
      if (!hasPengurusCapability(req.user!, 'mode_liburan')) {
        res.status(403).json({
          error:
            'Akses Khusus Divisi Keamanan: Pengelolaan checklist liburan hanya untuk wewenang Keamanan & Gerbang.',
        });
        return;
      }
      const nama = cleanStr(req.body?.nama, 120);
      const jadwalWaktu = cleanStr(req.body?.jadwalWaktu, 60) || 'Fleksibel Harian';
      const target = cleanStr(req.body?.target, 160) || 'Dilaksanakan rutin setiap hari';
      const kategoriRaw = cleanStr(req.body?.kategori, 40);
      const wajib = req.body?.wajib !== false;

      if (!nama) {
        res.status(400).json({ error: 'Nama kegiatan wajib diisi.' });
        return;
      }

      const validKat: KegiatanRumahItem['kategori'][] = [
        'Ibadah Wajib',
        'Ibadah Sunnah',
        'Al-Quran',
        'Belajar',
      ];
      const kategori = validKat.includes(kategoriRaw as KegiatanRumahItem['kategori'])
        ? (kategoriRaw as KegiatanRumahItem['kategori'])
        : 'Ibadah Wajib';

      const maxOrder = store.kegiatanRumahMaster.reduce(
        (max, item) => Math.max(max, item.urutan),
        0
      );

      const newItem: KegiatanRumahItem = {
        id: genId('kgr'),
        nama,
        jadwalWaktu,
        target,
        kategori,
        wajib,
        urutan: maxOrder + 1,
      };
      store.kegiatanRumahMaster.push(newItem);
      res.status(201).json({ data: newItem });
    }
  );

  router.patch(
    '/liburan/kegiatan/:id',
    requireAuth,
    requireRole(['pengurus']),
    (req: AuthenticatedRequest, res) => {
      if (!hasPengurusCapability(req.user!, 'mode_liburan')) {
        res.status(403).json({
          error:
            'Akses Khusus Divisi Keamanan: Pengelolaan checklist liburan hanya untuk wewenang Keamanan & Gerbang.',
        });
        return;
      }
      const item = store.kegiatanRumahMaster.find((k) => k.id === req.params.id);
      if (!item) {
        res.status(404).json({ error: 'Kegiatan tidak ditemukan.' });
        return;
      }

      const nama = cleanStr(req.body?.nama, 120);
      const jadwalWaktu = cleanStr(req.body?.jadwalWaktu, 60);
      const target = cleanStr(req.body?.target, 160);
      const kategoriRaw = cleanStr(req.body?.kategori, 40);

      if (nama) item.nama = nama;
      if (jadwalWaktu) item.jadwalWaktu = jadwalWaktu;
      if (target) item.target = target;
      if (typeof req.body?.wajib === 'boolean') item.wajib = req.body.wajib;
      if (['Ibadah Wajib', 'Ibadah Sunnah', 'Al-Quran', 'Belajar'].includes(kategoriRaw)) {
        item.kategori = kategoriRaw as KegiatanRumahItem['kategori'];
      }

      res.json({ data: item });
    }
  );

  router.delete(
    '/liburan/kegiatan/:id',
    requireAuth,
    requireRole(['pengurus']),
    (req: AuthenticatedRequest, res) => {
      if (!hasPengurusCapability(req.user!, 'mode_liburan')) {
        res.status(403).json({
          error:
            'Akses Khusus Divisi Keamanan: Pengelolaan checklist liburan hanya untuk wewenang Keamanan & Gerbang.',
        });
        return;
      }
      const idx = store.kegiatanRumahMaster.findIndex((k) => k.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Kegiatan tidak ditemukan.' });
        return;
      }
      const [removed] = store.kegiatanRumahMaster.splice(idx, 1);
      res.json({ deleted: removed });
    }
  );

  router.post(
    '/liburan/laporan',
    requireAuth,
    requireRole(['santri', 'pengurus']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const isSuperadmin = isTrueSuperadminAccount(user) || userHasRole(user, 'superadmin');
      const isPengurusKeamanan =
        userHasRole(user, 'pengurus') && hasPengurusCapability(user, 'mode_liburan');
      const requestedManualCorrection =
        req.body?.koreksiManual === true || req.body?.superadminOverride === true;

      if (requestedManualCorrection && !isSuperadmin && !isPengurusKeamanan) {
        res.status(403).json({
          error:
            'Akses ditolak: Mode Koreksi Data hanya diizinkan untuk Superadmin atau Pengurus Keamanan.',
        });
        return;
      }

      const isAuthorizedCorrection =
        (isSuperadmin || isPengurusKeamanan) && requestedManualCorrection;

      if (!userHasRole(user, 'santri') && !isAuthorizedCorrection) {
        res.status(403).json({
          error:
            'Gunakan mode Koreksi Data dengan catatan alasan wajib untuk mengubah laporan santri.',
        });
        return;
      }

      if (!isAuthorizedCorrection) {
        const actorUserRecord = store.users.find((u) => u.id === user.id);
        if (!actorUserRecord || !actorUserRecord.isActivated) {
          res.status(403).json({
            error:
              'Status aktivasi akun santri belum terverifikasi di server. Silakan lakukan aktivasi ulang atau hubungi pengurus pesantren sebelum mengisi laporan.',
          });
          return;
        }
      }

      const targetSantriId = isAuthorizedCorrection
        ? cleanStr(req.body?.santriId, 60)
        : user.santriId || '';
      const santri = store.santri.find((s) => s.id === targetSantriId);
      if (!santri) {
        res.status(404).json({ error: 'Profil santri tidak ditemukan.' });
        return;
      }

      const serverNow = getJakartaTimePartsFromEpoch(Date.now());
      const today = serverNow.date;
      const config = store.getEvaluatedModeLiburan(today);
      const isUnsyncedDefault =
        config.id === 'lib-default' &&
        !config.aktif &&
        !String(config.namaPeriode ?? '').trim() &&
        config.tanggalMulai === today &&
        config.tanggalBerakhir === today;

      if (
        !isUnsyncedDefault &&
        (config.statusEfektif === 'berakhir' || today > config.tanggalBerakhir)
      ) {
        if (!isAuthorizedCorrection) {
          res.status(403).json({
            error:
              'Masa liburan resmi telah berakhir. Pengisian laporan kegiatan otomatis ditutup; riwayat Anda tetap tersimpan.',
          });
          return;
        }
      }

      if (!isUnsyncedDefault && (!config.aktif || config.statusEfektif !== 'aktif')) {
        if (!isAuthorizedCorrection) {
          res.status(403).json({
            error:
              'Mode Liburan / Pulangan Pesantren saat ini tidak aktif. Fitur ini hanya berlaku pada masa liburan resmi ponpes.',
          });
          return;
        }
      }

      if (
        !isUnsyncedDefault &&
        !(config.pesertaSantriIds ?? []).includes(santri.id) &&
        !isAuthorizedCorrection
      ) {
        res.status(403).json({
          error:
            'Anda tidak termasuk dalam kelompok santri masa liburan resmi saat ini. Fitur ini tidak berlaku untuk izin keluar biasa, izin berobat, atau izin singkat.',
        });
        return;
      }

      const kegiatanId = cleanStr(req.body?.kegiatanId, 60);
      const tanggal = cleanStr(req.body?.tanggal, 10) || today;
      const status = req.body?.status === 'sudah' ? 'sudah' : 'belum';
      const catatan = cleanStr(req.body?.catatan, 200) || null;

      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
        res.status(400).json({ error: 'Format tanggal tidak valid.' });
        return;
      }

      if (tanggal > today) {
        res.status(403).json({
          error: 'Laporan tidak dapat diisi untuk tanggal yang belum berlangsung.',
        });
        return;
      }

      if (
        !isUnsyncedDefault &&
        (tanggal < config.tanggalMulai || tanggal > config.tanggalBerakhir)
      ) {
        if (!isAuthorizedCorrection) {
          res.status(403).json({
            error: `Laporan hanya dapat diisi untuk rentang masa liburan (${config.tanggalMulai} s.d. ${config.tanggalBerakhir}).`,
          });
          return;
        }
      }

      if (tanggal < today && !isAuthorizedCorrection) {
        res.status(403).json({
          error:
            'Pengisian untuk tanggal lampau sudah terkunci otomatis setelah pukul 00:00 WIB.',
        });
        return;
      }

      if (isAuthorizedCorrection && !catatan) {
        res.status(400).json({
          error: 'Catatan alasan wajib diisi saat menyimpan koreksi data.',
        });
        return;
      }

      const nowIso = serverNow.iso;

      // Toggle status hari Berhalangan (Uzur) menggunakan catatan metadata laporan yang ada
      if (req.body?.uzurToggle === true || kegiatanId === UZUR_SENTINEL_KEGIATAN_ID) {
        const uzurAktif = Boolean(req.body?.uzurAktif);
        const uzurNoteRaw = cleanStr(req.body?.catatanTambahan ?? req.body?.catatan, 160) || null;
        const existingUzur = store.laporanKegiatanRumah.find(
          (l) =>
            l.santriId === santri.id &&
            l.tanggal === tanggal &&
            l.kegiatanId === UZUR_SENTINEL_KEGIATAN_ID
        );
        const prevUzur = parseUzurDayCatatan(existingUzur?.catatan).active;
        const nextCatatan = formatUzurDayCatatan(uzurAktif, uzurNoteRaw);

        if (isAuthorizedCorrection) {
          store.addAuditLog({
            aksi:
              isSuperadmin && req.body?.superadminOverride === true
                ? 'OVERRIDE_CHECKLIST_LIBURAN'
                : 'KOREKSI_CHECKLIST_LIBURAN',
            kategori: 'Mode Liburan',
            aktorId: user.id,
            aktorNama: user.nama,
            aktorRole: user.role,
            target: `${santri.nama} (${tanggal})`,
            detail: `Koreksi manual status hari Berhalangan (Uzur): ${
              prevUzur ? 'Aktif' : 'Nonaktif'
            } -> ${uzurAktif ? 'Aktif' : 'Nonaktif'}. Catatan: ${catatan}`,
            status: 'berhasil',
          });
        }

        if (existingUzur) {
          existingUzur.status = 'belum';
          existingUzur.waktuPengisian = uzurAktif ? nowIso : null;
          existingUzur.catatan = nextCatatan;
          res.json({ data: existingUzur });
          return;
        }

        const createdUzur = {
          id: genId('lkr'),
          periodeLiburanId: config.id,
          santriId: santri.id,
          namaSantri: santri.nama,
          tanggal,
          kegiatanId: UZUR_SENTINEL_KEGIATAN_ID,
          namaKegiatan: 'Status Berhalangan (Uzur)',
          status: 'belum' as const,
          waktuPengisian: uzurAktif ? nowIso : null,
          catatan: nextCatatan,
        };
        store.laporanKegiatanRumah.unshift(createdUzur);
        res.status(201).json({ data: createdUzur });
        return;
      }

      const kegiatan = store.kegiatanRumahMaster.find((k) => k.id === kegiatanId);
      if (!kegiatan) {
        res.status(404).json({ error: 'Kegiatan harian tidak ditemukan.' });
        return;
      }

      const alasanRaw = cleanStr(req.body?.alasanTidakDilaksanakan, 40);
      const alasanValid = TIDAK_DILAKSANAKAN_REASONS.includes(
        alasanRaw as TidakDilaksanakanReason
      )
        ? (alasanRaw as TidakDilaksanakanReason)
        : null;
      const catatanTambahan = cleanStr(req.body?.catatanTambahan, 140) || null;

      if (!isAuthorizedCorrection && status === 'belum' && !alasanValid) {
        res.status(400).json({
          error: `Pilih alasan singkat (${TIDAK_DILAKSANAKAN_REASONS.join(', ')}) untuk status Tidak dilaksanakan.`,
        });
        return;
      }

      const uzurRecordForDay = store.laporanKegiatanRumah.find(
        (l) =>
          l.santriId === santri.id &&
          l.tanggal === tanggal &&
          l.kegiatanId === UZUR_SENTINEL_KEGIATAN_ID
      );
      const isUzurDay = parseUzurDayCatatan(uzurRecordForDay?.catatan).active;

      const existing = store.laporanKegiatanRumah.find(
        (l) =>
          l.santriId === santri.id &&
          l.tanggal === tanggal &&
          l.kegiatanId === kegiatan.id
      );

      // Item yang sudah selesai tetap terkunci (tidak bisa di-toggle kembali ke belum).
      if (existing?.status === 'sudah' && status !== 'sudah' && !isAuthorizedCorrection) {
        res.status(403).json({
          error: 'Kegiatan yang sudah diselesaikan terkunci dan tidak dapat diubah kembali.',
        });
        return;
      }

      if (tanggal === today && !isAuthorizedCorrection) {
        const windowEval = evaluateLiburanItemTimeWindow({
          jadwalWaktu: kegiatan.jadwalWaktu,
          status: existing?.status === 'sudah' ? 'sudah' : 'belum',
          selectedDate: tanggal,
          serverTodayDate: today,
          serverMinutesOfDay: serverNow.minutesOfDay,
          isUzurDay,
          kategori: kegiatan.kategori,
        });
        if (windowEval.state === 'uzur_exempt') {
          res.status(403).json({
            error:
              'Hari ini ditandai Berhalangan (Uzur). Item ibadah khusus dikecualikan dari status mangkir/takzir.',
          });
          return;
        }
        if (windowEval.state === 'before_start') {
          res.status(403).json({
            error: `${windowEval.label}. Centang hanya dibuka sesuai rentang jadwal WIB.`,
          });
          return;
        }
        if (windowEval.state === 'expired') {
          res.status(403).json({
            error: `Waktu pelaksanaan "${kegiatan.nama}" sudah terlewat (batas ${windowEval.endTime} WIB). Status terkunci sebagai Terlewat.`,
          });
          return;
        }
        if (windowEval.state === 'completed_locked') {
          res.status(403).json({
            error: 'Kegiatan yang sudah diselesaikan terkunci dan tidak dapat diubah kembali.',
          });
          return;
        }
      }

      const prevStatus: 'sudah' | 'belum' = existing?.status === 'sudah' ? 'sudah' : 'belum';
      const finalCatatan =
        status === 'sudah'
          ? isAuthorizedCorrection
            ? catatan
            : null
          : alasanValid
          ? formatTidakDilaksanakanCatatan(
              alasanValid,
              catatanTambahan || (isAuthorizedCorrection ? catatan : null)
            )
          : catatan;

      if (isAuthorizedCorrection) {
        store.markLaporanCorrectionOverride(`${santri.id}::${tanggal}::${kegiatan.id}`);
        const prevLabel = prevStatus === 'sudah' ? 'Sudah dilaksanakan' : 'Tidak dilaksanakan';
        const nextLabel = status === 'sudah' ? 'Sudah dilaksanakan' : 'Tidak dilaksanakan';
        const reasonDetail = alasanValid ? ` (Alasan: ${alasanValid})` : '';
        store.addAuditLog({
          aksi: isSuperadmin && req.body?.superadminOverride === true
            ? 'OVERRIDE_CHECKLIST_LIBURAN'
            : 'KOREKSI_CHECKLIST_LIBURAN',
          kategori: 'Mode Liburan',
          aktorId: user.id,
          aktorNama: user.nama,
          aktorRole: user.role,
          target: `${santri.nama} (${tanggal})`,
          detail: `Koreksi manual ${kegiatan.nama}: ${prevLabel} -> ${nextLabel}${reasonDetail}. Catatan: ${catatan}`,
          status: 'berhasil',
        });
      }

      if (existing) {
        existing.status = status;
        existing.waktuPengisian =
          status === 'sudah'
            ? prevStatus === 'sudah' && existing.waktuPengisian
              ? existing.waktuPengisian
              : nowIso
            : null;
        existing.catatan = finalCatatan;
        if (isAuthorizedCorrection) {
          store.laporanKegiatanRumah = [
            existing,
            ...store.laporanKegiatanRumah.filter(
              (l) =>
                !(
                  l.id !== existing.id &&
                  l.santriId === santri.id &&
                  l.tanggal === tanggal &&
                  l.kegiatanId === kegiatan.id
                )
            ),
          ];
        }
        res.json({ data: existing });
        return;
      }

      const created = {
        id: genId('lkr'),
        periodeLiburanId: config.id,
        santriId: santri.id,
        namaSantri: santri.nama,
        tanggal,
        kegiatanId: kegiatan.id,
        namaKegiatan: kegiatan.nama,
        status: status as 'sudah' | 'belum',
        waktuPengisian: status === 'sudah' ? nowIso : null,
        catatan: finalCatatan,
      };
      store.laporanKegiatanRumah.unshift(created);
      res.status(201).json({ data: created });
    }
  );

  // =========================================================================
  // ADMIN USER MANAGEMENT, WALI LINKING, PASSWORD RESET & AUDIT LOGS
  // =========================================================================

  router.get(
    '/admin/accounts',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (_req, res) => {
      res.json({ data: store.users.map((u) => store.toAdminAccountView(u)) });
    }
  );

  router.post(
    '/admin/accounts',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      if (
        userHasRole(req.user!, 'pengurus') &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        !hasPengurusCapability(req.user!, 'manajemen_akun')
      ) {
        res.status(403).json({
          error:
            'Akses ditolak: Pembuatan akun dan kode aktivasi hanya untuk wewenang Sekretaris & PSB.',
        });
        return;
      }
      const role = cleanStr(req.body?.role, 30) as UserRole;
      const validRoles: UserRole[] = [
        'superadmin',
        'dewan_pengasuh',
        'pengurus',
        'asatidz',
        'santri',
        'wali_santri',
      ];
      if (!validRoles.includes(role)) {
        res.status(400).json({ error: 'Peran pengguna tidak valid.' });
        return;
      }
      if (
        !isTrueSuperadminAccount(req.user!) &&
        (role === 'superadmin' || role === 'dewan_pengasuh' || role === 'pengurus')
      ) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_BUAT_AKUN',
          kategori: 'Manajemen Akun',
          aktorId: req.user!.id,
          aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
          aktorRole: req.user!.role,
          target: `${cleanStr(req.body?.nama, 120) || '-'} (${role})`,
          detail:
            'Penolakan RBAC: Hanya Superadmin (ID SA-001) yang berhak membuat akun Pengurus, Dewan Pengasuh, atau Superadmin.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak membuat akun Pengurus, Dewan Pengasuh, atau Superadmin.',
        });
        return;
      }

      const nama = cleanStr(req.body?.nama, 120);
      const jabatan = cleanStr(req.body?.jabatan, 100);
      const unit = cleanStr(req.body?.unit, 100);

      if (role === 'santri') {
        const santriId = cleanStr(req.body?.santriId, 60);
        const santri = store.santri.find((s) => s.id === santriId);
        if (!santri) {
          res.status(404).json({ error: 'Data santri tidak ditemukan.' });
          return;
        }
        if (
          store.users.some(
            (u) =>
              u.role === 'santri' &&
              (u.santriId === santri.id || u.kodeIdentitas === santri.nis)
          )
        ) {
          res.status(409).json({
            error: `Akun santri untuk NIS ${santri.nis} sudah terdaftar. Akun ganda berdasarkan NIS tidak diperbolehkan.`,
          });
          return;
        }

        const activationCode = store.generateActivationCode('SNT');
        const created: StoredUserRecord = {
          id: genId('usr-santri'),
          username: `santri.${santri.nis}`,
          nama: santri.nama,
          role: 'santri',
          jabatan: `Santri ${santri.jenjang}`,
          unit: `${santri.asrama} · Kamar ${santri.kamar}`,
          kodeIdentitas: santri.nis,
          santriId: santri.id,
          passwordHash: '',
          activationCode,
          isActivated: false,
          isActive: true,
          mustChangePassword: true,
          lastLoginAt: null,
        };
        store.users.unshift(created);
        store.addAuditLog({
          aksi: 'BUAT_AKUN_SANTRI',
          kategori: 'Manajemen Akun',
          aktorId: req.user!.id,
          aktorNama: req.user!.nama,
          aktorRole: req.user!.role,
          target: `${santri.nama} (NIS ${santri.nis})`,
          detail: `Akun santri dibuat dengan kode aktivasi ${activationCode}.`,
          status: 'berhasil',
        });
        res.status(201).json({ data: store.toAdminAccountView(created) });
        return;
      }

      if (role === 'wali_santri') {
        const hubunganRaw = cleanStr(req.body?.hubunganWali, 20);
        const hubunganWali: 'Ayah' | 'Ibu' | 'Wali' =
          hubunganRaw === 'Ibu' || hubunganRaw === 'Wali' ? hubunganRaw : 'Ayah';
        const anakIdsRaw: unknown[] = Array.isArray(req.body?.anakIds) ? req.body.anakIds : [];
        const validAnakIds = anakIdsRaw.filter(
          (id): id is string =>
            typeof id === 'string' && store.santri.some((s) => s.id === id)
        );

        if (!nama || validAnakIds.length === 0) {
          res.status(400).json({
            error: 'Nama lengkap wali dan minimal satu santri yang dihubungkan secara resmi wajib dipilih.',
          });
          return;
        }

        const kodeIdentitas = `WS-2026-${String(store.users.length + 20).padStart(3, '0')}`;
        const activationCode = store.generateActivationCode('WLI');
        const slug = nama.toLowerCase().replace(/[^a-z0-9]+/g, '.').slice(0, 24);

        const created: StoredUserRecord = {
          id: genId('usr-wali'),
          username: `wali.${slug}.${crypto.randomBytes(2).toString('hex')}`,
          nama,
          role: 'wali_santri',
          jabatan: `Wali Santri (${hubunganWali})`,
          unit: unit || 'Keluarga Santri Pondok Pesantren Al-Hikam Kemayoran',
          kodeIdentitas,
          anakIds: validAnakIds,
          hubunganWali,
          passwordHash: '',
          activationCode,
          isActivated: false,
          isActive: true,
          mustChangePassword: true,
          lastLoginAt: null,
        };
        store.users.unshift(created);
        store.addAuditLog({
          aksi: 'BUAT_AKUN_WALI',
          kategori: 'Manajemen Akun',
          aktorId: req.user!.id,
          aktorNama: req.user!.nama,
          aktorRole: req.user!.role,
          target: `${nama} (${hubunganWali})`,
          detail: `Akun wali dihubungkan resmi ke ${validAnakIds.length} santri. Kode aktivasi: ${activationCode}.`,
          status: 'berhasil',
        });
        res.status(201).json({ data: store.toAdminAccountView(created) });
        return;
      }

      const kodeIdentitas = cleanStr(req.body?.kodeIdentitas, 30).toUpperCase();
      const username = cleanStr(req.body?.username, 60).toLowerCase();
      const initialPassword =
        typeof req.body?.initialPassword === 'string' ? req.body.initialPassword.trim() : '';

      if (!nama || !kodeIdentitas || !username || initialPassword.length < 8) {
        res.status(400).json({
          error:
            'Nama, ID Pengguna, Username, dan Password awal (minimal 8 karakter) wajib diisi untuk akun staf.',
        });
        return;
      }

      if (
        store.users.some(
          (u) =>
            u.username.toLowerCase() === username ||
            u.kodeIdentitas.toLowerCase() === kodeIdentitas.toLowerCase()
        )
      ) {
        res.status(409).json({
          error: 'ID Pengguna atau Username sudah digunakan oleh akun lain.',
        });
        return;
      }

      const komplekRaw = cleanStr(req.body?.komplek, 20);
      const komplek: UserAccount['komplek'] =
        komplekRaw === 'Putra' || komplekRaw === 'Putri' || komplekRaw === 'Semua'
          ? komplekRaw
          : undefined;

      const created: StoredUserRecord = {
        id: genId(`usr-${role}`),
        username,
        nama,
        role,
        jabatan:
          jabatan ||
          (role === 'dewan_pengasuh'
            ? 'Anggota Dewan Pengasuh'
            : role === 'pengurus'
            ? 'Staf Pengurus Pesantren'
            : 'Tenaga Pengajar / Asatidz'),
        unit:
          unit ||
          (role === 'dewan_pengasuh'
            ? 'Dewan Pengasuh'
            : role === 'pengurus'
            ? 'Kesekretariatan & Pengurus'
            : 'Bidang Pendidikan & Diniyah'),
        ...(komplek ? { komplek } : {}),
        kodeIdentitas,
        passwordHash: hashPassword(initialPassword),
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: null,
      };
      store.users.unshift(created);
      store.addAuditLog({
        aksi: 'BUAT_AKUN_STAF',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${nama} (${kodeIdentitas} · ${role})`,
        detail: `Akun staf baru dibuat administrator dengan role tetap ${role}.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: store.toAdminAccountView(created) });
    }
  );

  router.post(
    '/admin/accounts/:id/reset-password',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      if (
        userHasRole(req.user!, 'pengurus') &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        !hasPengurusCapability(req.user!, 'manajemen_akun')
      ) {
        res.status(403).json({
          error:
            'Akses ditolak: Pengaturan ulang kata sandi akun hanya untuk wewenang Sekretaris & PSB.',
        });
        return;
      }
      const target = store.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
        return;
      }
      if (!isTrueSuperadminAccount(req.user!) && hasProtectedLeadershipRole(target)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_RESET_PASSWORD',
          kategori: 'Manajemen Akun',
          aktorId: req.user!.id,
          aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
          aktorRole: req.user!.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail:
            'Penolakan RBAC: Akun non-Superadmin dilarang mereset sandi akun Superadmin, Dewan Pengasuh, atau Pengurus.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mereset sandi akun Superadmin, Dewan Pengasuh, atau Pengurus.',
        });
        return;
      }

      const newPassword =
        typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

      revokeAllUserSessions(target.id);

      if (target.role === 'santri' || target.role === 'wali_santri') {
        if (newPassword && newPassword.length >= 8) {
          target.passwordHash = hashPassword(newPassword);
          target.isActivated = true;
          target.activationCode = null;
          target.mustChangePassword = false;
        } else {
          const prefix = target.role === 'santri' ? 'SNT' : 'WLI';
          target.passwordHash = '';
          target.isActivated = false;
          target.mustChangePassword = true;
          target.activationCode = store.generateActivationCode(prefix);
        }
      } else {
        if (newPassword.length < 8) {
          res.status(400).json({
            error: 'Reset password akun staf wajib menyertakan password baru minimal 8 karakter.',
          });
          return;
        }
        target.passwordHash = hashPassword(newPassword);
        target.isActivated = true;
        target.mustChangePassword = false;
      }

      store.addAuditLog({
        aksi: 'RESET_PASSWORD_ADMIN',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: target.activationCode
          ? `Password direset oleh ${req.user!.nama} (${req.user!.kodeIdentitas}) dan seluruh sesi dicabut. Kode aktivasi ulang: ${target.activationCode}.`
          : `Password baru ditetapkan oleh ${req.user!.nama} (${req.user!.kodeIdentitas}) dan seluruh sesi lama dicabut.`,
        status: 'peringatan',
      });

      res.json({ data: store.toAdminAccountView(target) });
    }
  );

  router.post(
    '/admin/accounts/recover-missing-santri',
    requireAuth,
    requireRole(['superadmin']),
    (req: AuthenticatedRequest, res) => {
      if (!isTrueSuperadminAccount(req.user!)) {
        res.status(403).json({
          error:
            'Akses ditolak: Pemulihan akun santri hilang hanya diizinkan untuk Superadmin (ID SA-001).',
        });
        return;
      }
      const nis = cleanStr(req.body?.nis, 40);
      if (!nis) {
        res.status(400).json({ error: 'NIS santri wajib diisi.' });
        return;
      }
      const santri = store.santri.find(
        (s) => s.nis.trim().toLowerCase() === nis.trim().toLowerCase()
      );
      if (!santri) {
        res.status(404).json({ error: `Data master santri dengan NIS ${nis} tidak ditemukan.` });
        return;
      }
      const existing = store.users.find(
        (u) => u.role === 'santri' && u.santriId === santri.id
      );
      if (existing) {
        res.status(409).json({
          error: `Akun santri untuk NIS ${santri.nis} (${santri.nama}) sudah tersedia dengan username ${existing.username}.`,
        });
        return;
      }
      const activationCode = store.generateActivationCode('SNT');
      const recoveredUser: StoredUserRecord = {
        id: `usr-santri-${Date.now().toString(36)}`,
        username: `santri.${santri.nis}`,
        nama: santri.nama,
        role: 'santri',
        jabatan: `Santri ${santri.jenjang}`,
        unit: `${santri.asrama} · Kamar ${santri.kamar}`,
        kodeIdentitas: santri.nis,
        santriId: santri.id,
        passwordHash: '',
        activationCode,
        isActivated: false,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: null,
      };
      store.users.unshift(recoveredUser);
      store.addAuditLog({
        aksi: 'PULIHKAN_AKUN_SANTRI_HILANG',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
        aktorRole: req.user!.role,
        target: `${santri.nama} (NIS ${santri.nis})`,
        detail: `Record akun santri yang hilang dipulihkan oleh ${req.user!.nama} dengan username ${recoveredUser.username} dan kode aktivasi ${activationCode} (riwayat laporan tetap aman).`,
        status: 'peringatan',
      });
      res.status(201).json({ data: store.toAdminAccountView(recoveredUser) });
    }
  );

  router.post(
    '/admin/accounts/:id/activate',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      if (
        userHasRole(req.user!, 'pengurus') &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        !hasPengurusCapability(req.user!, 'manajemen_akun')
      ) {
        res.status(403).json({
          error:
            'Akses ditolak: Aktivasi akun hanya untuk wewenang Superadmin / Sekretaris & PSB.',
        });
        return;
      }
      const target = store.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
        return;
      }
      if (!isTrueSuperadminAccount(req.user!) && hasProtectedLeadershipRole(target)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_AKTIVASI_AKUN_ADMIN',
          kategori: 'Manajemen Akun',
          aktorId: req.user!.id,
          aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
          aktorRole: req.user!.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail:
            'Penolakan RBAC: Akun non-Superadmin dilarang mengaktifkan akun Superadmin, Dewan Pengasuh, atau Pengurus.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mengaktifkan akun Superadmin, Dewan Pengasuh, atau Pengurus.',
        });
        return;
      }

      target.isActivated = true;
      store.addAuditLog({
        aksi: 'AKTIVASI_AKUN_ADMIN',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: `Aktivasi langsung oleh ${req.user!.nama} (${req.user!.kodeIdentitas}) tanpa mengubah passwordHash, username, maupun riwayat laporan.`,
        status: 'berhasil',
      });

      res.json({ data: store.toAdminAccountView(target) });
    }
  );

  router.patch(
    '/admin/accounts/:id/link-wali',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      if (
        userHasRole(req.user!, 'pengurus') &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        !hasPengurusCapability(req.user!, 'manajemen_akun')
      ) {
        res.status(403).json({
          error: 'Akses ditolak: Penautan akun wali hanya untuk wewenang Sekretaris & PSB.',
        });
        return;
      }
      const target = store.users.find((u) => u.id === req.params.id);
      if (!target || target.role !== 'wali_santri') {
        res.status(404).json({ error: 'Akun wali santri tidak ditemukan.' });
        return;
      }

      const anakIdsRaw: unknown[] = Array.isArray(req.body?.anakIds) ? req.body.anakIds : [];
      const validAnakIds = anakIdsRaw.filter(
        (id): id is string => typeof id === 'string' && store.santri.some((s) => s.id === id)
      );
      if (validAnakIds.length === 0) {
        res.status(400).json({ error: 'Minimal satu santri harus dihubungkan ke akun wali.' });
        return;
      }

      const hubunganRaw = cleanStr(req.body?.hubunganWali, 20);
      if (hubunganRaw === 'Ayah' || hubunganRaw === 'Ibu' || hubunganRaw === 'Wali') {
        target.hubunganWali = hubunganRaw;
        target.jabatan = `Wali Santri (${hubunganRaw})`;
      }
      target.anakIds = Array.from(new Set(validAnakIds));

      store.addAuditLog({
        aksi: 'TAUTKAN_WALI_ANAK',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: target.nama,
        detail: `Tautan resmi anak diperbarui (${target.anakIds.length} santri terhubung).`,
        status: 'berhasil',
      });

      res.json({ data: store.toAdminAccountView(target) });
    }
  );

  router.patch(
    '/admin/accounts/:id/status',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      if (
        userHasRole(req.user!, 'pengurus') &&
        !userHasRole(req.user!, 'dewan_pengasuh') &&
        !hasPengurusCapability(req.user!, 'manajemen_akun')
      ) {
        res.status(403).json({
          error: 'Akses ditolak: Perubahan status akun hanya untuk wewenang Sekretaris & PSB.',
        });
        return;
      }
      const target = store.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
        return;
      }
      if (
        userHasRole(target, 'superadmin') ||
        target.kodeIdentitas.trim().toUpperCase() === 'SA-001'
      ) {
        res.status(403).json({ error: 'Akun induk Superadmin tidak dapat dinonaktifkan.' });
        return;
      }
      if (target.id === req.user!.id) {
        res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' });
        return;
      }
      if (!isTrueSuperadminAccount(req.user!) && hasProtectedLeadershipRole(target)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_STATUS_AKUN',
          kategori: 'Manajemen Akun',
          aktorId: req.user!.id,
          aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
          aktorRole: req.user!.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail:
            'Penolakan RBAC: Akun non-Superadmin dilarang mengubah status aktif akun Dewan Pengasuh atau Pengurus.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menonaktifkan atau mengaktifkan akun Pengurus dan Dewan Pengasuh.',
        });
        return;
      }

      const isActive = Boolean(req.body?.isActive);
      target.isActive = isActive;
      if (!isActive) {
        revokeAllUserSessions(target.id);
      }

      store.addAuditLog({
        aksi: isActive ? 'AKTIFKAN_AKUN' : 'NONAKTIFKAN_AKUN',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: isActive
          ? `Status akun diaktifkan kembali oleh ${req.user!.nama} (${req.user!.kodeIdentitas}).`
          : `Akun dinonaktifkan oleh ${req.user!.nama} (${req.user!.kodeIdentitas}) dan seluruh sesi aktif dicabut.`,
        status: isActive ? 'berhasil' : 'peringatan',
      });

      res.json({ data: store.toAdminAccountView(target) });
    }
  );

  router.patch(
    '/admin/accounts/:id/admin-pembantu',
    requireAuth,
    requireRole(['superadmin']),
    async (req: AuthenticatedRequest, res) => {
      if (!isTrueSuperadminAccount(req.user!)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_ADMIN_PEMBANTU',
          kategori: 'Manajemen Akun',
          aktorId: req.user!.id,
          aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
          aktorRole: req.user!.role,
          target: cleanStr(req.params.id, 60),
          detail:
            'Penolakan RBAC: Hanya Superadmin (ID SA-001) yang berhak menunjuk atau mencabut Admin Pembantu.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menunjuk atau mencabut Admin Pembantu.',
        });
        return;
      }

      const target = store.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun pengurus tidak ditemukan.' });
        return;
      }
      if (
        userHasRole(target, 'superadmin') ||
        target.kodeIdentitas.trim().toUpperCase() === 'SA-001'
      ) {
        res.status(400).json({ error: 'Akun induk Superadmin tidak dapat dijadikan Admin Pembantu.' });
        return;
      }
      if (!userHasRole(target, 'pengurus')) {
        res.status(400).json({
          error: 'Hanya akun Pengurus yang sudah terdaftar yang dapat ditunjuk sebagai Admin Pembantu.',
        });
        return;
      }
      if (typeof req.body?.isAdminPembantu !== 'boolean') {
        res.status(400).json({ error: 'Status isAdminPembantu (boolean) wajib disertakan.' });
        return;
      }

      const nextStatus = req.body.isAdminPembantu;
      target.isAdminPembantu = nextStatus;
      if (nextStatus) {
        target.adminPembantuAssignedAt = store.getJakartaNowIso();
        target.adminPembantuAssignedBy = req.user!.nama;
      } else {
        delete target.adminPembantuAssignedAt;
        delete target.adminPembantuAssignedBy;
        revokeAllUserSessions(target.id);
      }

      store.addAuditLog({
        aksi: nextStatus ? 'ANGKAT_ADMIN_PEMBANTU' : 'CABUT_ADMIN_PEMBANTU',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.kodeIdentitas})`,
        detail: nextStatus
          ? `Superadmin menunjuk pengurus ${target.nama} sebagai Admin Pembantu (wewenang kelola data Ustadz & Ustadzah).`
          : `Superadmin mencabut wewenang Admin Pembantu dari ${target.nama} dan memperbarui sesi aktif.`,
        status: nextStatus ? 'berhasil' : 'peringatan',
      });

      await store.flushNow();
      res.json({ data: store.toAdminAccountView(target) });
    }
  );

  router.get(
    '/admin/audit-logs',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (_req, res) => {
      res.json({ data: store.auditLogs });
    }
  );

  router.patch(
    '/admin/accounts/:id',
    requireAuth,
    requireRole(['superadmin']),
    (req: AuthenticatedRequest, res) => {
      if (!isTrueSuperadminAccount(req.user!)) {
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mengedit detail akun pengguna.',
        });
        return;
      }
      const target = store.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
        return;
      }
      if (
        (userHasRole(target, 'superadmin') ||
          target.kodeIdentitas.trim().toUpperCase() === 'SA-001') &&
        target.id !== req.user!.id
      ) {
        res.status(403).json({ error: 'Akun induk Superadmin lain tidak dapat diubah.' });
        return;
      }

      if (typeof req.body?.nama === 'string' && req.body.nama.trim()) {
        target.nama = cleanStr(req.body.nama, 120);
      }
      if (typeof req.body?.kodeIdentitas === 'string' && req.body.kodeIdentitas.trim()) {
        const nextKode = cleanStr(req.body.kodeIdentitas, 30).toUpperCase();
        if (
          store.users.some(
            (u) => u.id !== target.id && u.kodeIdentitas.toLowerCase() === nextKode.toLowerCase()
          )
        ) {
          res.status(409).json({ error: 'ID Pengguna sudah digunakan oleh akun lain.' });
          return;
        }
        if (target.kodeIdentitas.trim().toUpperCase() !== 'SA-001') {
          target.kodeIdentitas = nextKode;
        }
      }
      if (typeof req.body?.username === 'string' && req.body.username.trim()) {
        const nextUsername = cleanStr(req.body.username, 60).toLowerCase();
        if (
          store.users.some(
            (u) => u.id !== target.id && u.username.toLowerCase() === nextUsername
          )
        ) {
          res.status(409).json({ error: 'Username sudah digunakan oleh akun lain.' });
          return;
        }
        target.username = nextUsername;
      }
      if (typeof req.body?.jabatan === 'string') {
        target.jabatan = cleanStr(req.body.jabatan, 100) || target.jabatan;
      }
      if (typeof req.body?.unit === 'string') {
        target.unit = cleanStr(req.body.unit, 100) || target.unit;
      }
      const komplekRaw = cleanStr(req.body?.komplek, 20);
      if (komplekRaw === 'Putra' || komplekRaw === 'Putri' || komplekRaw === 'Semua') {
        target.komplek = komplekRaw;
      }
      if (
        typeof req.body?.isActive === 'boolean' &&
        target.id !== req.user!.id &&
        !userHasRole(target, 'superadmin')
      ) {
        target.isActive = req.body.isActive;
      }
      let passwordChanged = false;
      const rawNewPass =
        typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
      if (rawNewPass) {
        if (rawNewPass.length < 8 || rawNewPass.length > 72) {
          res.status(400).json({ error: 'Password baru minimal 8 karakter.' });
          return;
        }
        target.passwordHash = hashPassword(rawNewPass);
        target.isActivated = true;
        target.mustChangePassword = false;
        passwordChanged = true;
      }
      if (target.isActive === false || passwordChanged) {
        revokeAllUserSessions(target.id);
      }

      store.addAuditLog({
        aksi: 'UBAH_AKUN_PENGGUNA',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: `Superadmin memperbarui detail akun ${target.role}${passwordChanged ? ' termasuk kata sandi baru' : ''}.`,
        status: 'berhasil',
      });

      res.json({ data: store.toAdminAccountView(target) });
    }
  );

  router.delete(
    '/admin/accounts/:id',
    requireAuth,
    requireRole(['superadmin', 'pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const target = store.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
        return;
      }
      if (
        userHasRole(target, 'superadmin') ||
        target.kodeIdentitas.trim().toUpperCase() === 'SA-001'
      ) {
        res.status(403).json({ error: 'Akun induk Superadmin tidak dapat dihapus.' });
        return;
      }
      if (target.id === req.user!.id) {
        res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang digunakan.' });
        return;
      }
      if (!isTrueSuperadminAccount(req.user!) && hasProtectedLeadershipRole(target)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_HAPUS_AKUN',
          kategori: 'Manajemen Akun',
          aktorId: req.user!.id,
          aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
          aktorRole: req.user!.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail:
            'Penolakan RBAC: Akun non-Superadmin dilarang menghapus akun Dewan Pengasuh atau Pengurus.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menghapus akun Pengurus atau Dewan Pengasuh.',
        });
        return;
      }

      revokeAllUserSessions(target.id);
      store.users = store.users.filter((u) => u.id !== target.id);

      store.addAuditLog({
        aksi: 'HAPUS_AKUN_PENGGUNA',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: `Akun pengguna dihapus oleh ${req.user!.nama} (${req.user!.kodeIdentitas}).`,
        status: 'peringatan',
      });

      res.json({ ok: true });
    }
  );

  router.post('/admin/change-own-password', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userRecord = store.users.find((u) => u.id === req.user!.id);
    if (!userRecord) {
      res.status(404).json({ error: 'Akun tidak ditemukan.' });
      return;
    }
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword.trim() : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

    const effectiveHash = store.getEffectivePasscodeHash(userRecord);
    if (!effectiveHash || !verifyPassword(currentPassword, effectiveHash)) {
      res.status(401).json({ error: 'Password saat ini tidak sesuai.' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 72) {
      res.status(400).json({ error: 'Password baru minimal 8 karakter.' });
      return;
    }

    userRecord.passwordHash = hashPassword(newPassword);
    userRecord.mustChangePassword = false;
    if (userRecord.role === 'superadmin' || userRecord.kodeIdentitas === 'SA-001') {
      store.setClaimedPasscodeHash(userRecord.passwordHash);
    }

    store.addAuditLog({
      aksi: 'UBAH_PASSWORD_PRIBADI',
      kategori: 'Autentikasi',
      aktorId: userRecord.id,
      aktorNama: userRecord.nama,
      aktorRole: userRecord.role,
      target: userRecord.kodeIdentitas,
      detail: 'Pengguna memperbarui kata sandi pribadinya.',
      status: 'berhasil',
    });

    await store.flushNow();
    res.json({ ok: true });
  });

  // =========================================================================
  // MASTER SDM PESANTREN (SUPERADMIN CRUD + ADMIN PEMBANTU ASATIDZ + READ)
  // =========================================================================

  router.get(
    '/admin/sdm',
    requireAuth,
    requireRole(['superadmin', 'dewan_pengasuh', 'pengurus']),
    (_req: AuthenticatedRequest, res) => {
      const list = store.getEnrichedStaffList();
      res.json({ data: list });
    }
  );

  router.post(
    '/admin/sdm',
    requireAuth,
    requireRole(['superadmin', 'pengurus']),
    async (req: AuthenticatedRequest, res) => {
      const isSuperadmin = isTrueSuperadminAccount(req.user!);
      const isPembantu = !isSuperadmin && isAdminPembantuActor(req.user!);
      if (!isSuperadmin && !isPembantu) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_TAMBAH_SDM',
          kategori: 'Administrasi',
          aktorId: req.user!.id,
          aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
          aktorRole: req.user!.role,
          target: cleanStr(req.body?.nama, 120) || '-',
          detail: 'Penolakan RBAC: Hanya Superadmin atau Admin Pembantu yang berwenang menambah data SDM.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin atau Admin Pembantu yang ditunjuk yang berhak menambahkan data SDM.',
        });
        return;
      }

      const nama = cleanStr(req.body?.nama, 120);
      const nipRaw = cleanStr(req.body?.nip, 40).toUpperCase();
      const ranahList = extractValidStaffRanahList(
        req.body?.ranahList ?? req.body?.roles ?? req.body?.ranah ?? req.body?.role
      );
      const jabatan = cleanStr(req.body?.jabatan, 100);
      const bidang = cleanStr(req.body?.bidang, 100);
      const bidangPengurus = cleanStr(req.body?.bidangPengurus, 100);
      const pengurusTasks = ranahList.includes('pengurus')
        ? extractValidPengurusTasks(req.body?.pengurusTasks)
        : [];
      const kelasDiampu = cleanStr(req.body?.kelasDiampu, 140);
      const komplekRaw = cleanStr(req.body?.komplek, 60);
      const komplekBinaanRaw = cleanStr(req.body?.komplekBinaan, 100);
      const jkRaw = cleanStr(req.body?.jenisKelamin, 20);

      if (isPembantu) {
        if (ranahList.includes('dewan_pengasuh')) {
          store.addAuditLog({
            aksi: 'AKSES_DITOLAK_TAMBAH_SDM',
            kategori: 'Administrasi',
            aktorId: req.user!.id,
            aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
            aktorRole: req.user!.role,
            target: `${nama || '-'} (${ranahList.join(', ')})`,
            detail:
              'Penolakan RBAC: Admin Pembantu tidak berwenang menambahkan Dewan Pengasuh (hanya Pengurus Putri & Asatidz Putri).',
            status: 'ditolak',
          });
          res.status(403).json({
            error:
              'Akses ditolak: Admin Pembantu tidak berwenang menambahkan ranah Dewan Pengasuh.',
          });
          return;
        }

        const putriDaerahList = store.daerahAsrama.filter((d) => d.komplek === 'Putri');
        const matchedPutriDaerah = komplekBinaanRaw
          ? putriDaerahList.find(
              (d) =>
                d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                d.id === komplekBinaanRaw
            )
          : undefined;
        const matchedNonPutriDaerah = komplekBinaanRaw
          ? store.daerahAsrama.find(
              (d) =>
                d.komplek !== 'Putri' &&
                (d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                  d.id === komplekBinaanRaw)
            )
          : undefined;

        const isPutriKomplekInput =
          !komplekRaw ||
          komplekRaw.toLowerCase() === 'putri' ||
          putriDaerahList.some(
            (d) => d.namaDaerah.toLowerCase() === komplekRaw.toLowerCase() || d.id === komplekRaw
          );
        const isPutriGenderInput = !jkRaw || jkRaw.toLowerCase() === 'putri';
        const isInvalidKomplekBinaan =
          Boolean(komplekBinaanRaw) &&
          komplekBinaanRaw.toLowerCase() !== 'putri' &&
          (Boolean(matchedNonPutriDaerah) ||
            komplekBinaanRaw.toLowerCase().includes('putra') ||
            (putriDaerahList.length > 0 && !matchedPutriDaerah));

        if (!isPutriKomplekInput || !isPutriGenderInput || isInvalidKomplekBinaan) {
          store.addAuditLog({
            aksi: 'AKSES_DITOLAK_TAMBAH_SDM',
            kategori: 'Administrasi',
            aktorId: req.user!.id,
            aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
            aktorRole: req.user!.role,
            target: `${nama || '-'} (${komplekBinaanRaw || komplekRaw || jkRaw || 'Putra'})`,
            detail:
              'Penolakan RBAC: Admin Pembantu hanya berwenang menambahkan SDM Putri (dilarang menambahkan Pengurus Putra maupun Ustadz Putra).',
            status: 'ditolak',
          });
          res.status(403).json({
            error:
              'Akses ditolak: Admin Pembantu hanya berwenang menambahkan SDM Putri (Pengurus Putri & Ustadzah). Penambahan SDM Putra dilarang.',
          });
          return;
        }
      }

      const komplek: StaffRecord['komplek'] = isPembantu
        ? 'Putri'
        : komplekRaw === 'Putra' || komplekRaw === 'Putri'
        ? komplekRaw
        : 'Semua';
      const jenisKelamin: StaffRecord['jenisKelamin'] = isPembantu
        ? 'Putri'
        : jkRaw === 'Putra' || jkRaw === 'Putri'
        ? jkRaw
        : komplek === 'Putri'
        ? 'Putri'
        : komplek === 'Putra'
        ? 'Putra'
        : undefined;
      const komplekBinaan: string | undefined = isPembantu
        ? (() => {
            if (!komplekBinaanRaw || komplekBinaanRaw.toLowerCase() === 'putri') {
              return undefined;
            }
            const matched = store.daerahAsrama.find(
              (d) =>
                d.komplek === 'Putri' &&
                (d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                  d.id === komplekBinaanRaw)
            );
            return matched ? matched.namaDaerah : komplekBinaanRaw;
          })()
        : komplekBinaanRaw &&
          komplekBinaanRaw.toLowerCase() !== 'semua' &&
          komplekBinaanRaw.toLowerCase() !== 'putri' &&
          komplekBinaanRaw.toLowerCase() !== 'putra'
        ? komplekBinaanRaw
        : undefined;

      if (!nama || ranahList.length === 0) {
        res.status(400).json({ error: 'Nama lengkap dan minimal 1 ranah SDM wajib diisi.' });
        return;
      }

      const primaryRanah = ranahList[0];
      const prefix =
        primaryRanah === 'dewan_pengasuh' ? 'DP' : primaryRanah === 'asatidz' ? 'AS' : 'PG';
      const nip =
        nipRaw || `${prefix}-${String(store.staff.length + 101).padStart(3, '0')}`;

      if (store.staff.some((s) => s.nip.toLowerCase() === nip.toLowerCase())) {
        res.status(409).json({
          error: `Kode / NIP ${nip} sudah terdaftar di Master SDM Pesantren.`,
        });
        return;
      }

      const kategori: StaffRecord['kategori'] =
        primaryRanah === 'dewan_pengasuh'
          ? 'pengasuh'
          : primaryRanah === 'asatidz'
          ? 'asatidz'
          : 'pengurus';

      const created: StaffRecord = {
        id: genId('stf'),
        nip,
        nama,
        kategori,
        ranah: primaryRanah,
        ranahList,
        jabatan:
          jabatan ||
          (primaryRanah === 'dewan_pengasuh'
            ? 'Anggota Dewan Pengasuh'
            : primaryRanah === 'asatidz'
            ? komplek === 'Putri'
              ? 'Ustadzah / Pengajar Putri'
              : komplek === 'Putra'
              ? 'Ustadz / Pengajar Putra'
              : 'Asatidz / Pengajar'
            : komplek === 'Putri'
            ? 'Pengurus Putri'
            : 'Pengurus Pesantren'),
        bidang:
          bidang ||
          bidangPengurus ||
          (primaryRanah === 'dewan_pengasuh'
            ? 'Pimpinan & Pengawasan'
            : primaryRanah === 'asatidz'
            ? 'Pendidikan & Tahfidz'
            : 'Kesekretariatan & Operasional'),
        bidangPengurus: ranahList.includes('pengurus') ? bidangPengurus || undefined : undefined,
        ...(pengurusTasks.length > 0 ? { pengurusTasks } : {}),
        statusKehadiran: 'hadir',
        kelasDiampu: ranahList.includes('asatidz') ? kelasDiampu || undefined : undefined,
        komplek,
        ...(komplekBinaan ? { komplekBinaan } : {}),
        ...(jenisKelamin ? { jenisKelamin } : {}),
        linkedUserId: null,
        isActivated: false,
        username: null,
      };

      store.staff.unshift(created);
      const actorLabel = isPembantu ? `Admin Pembantu (${req.user!.nama})` : 'Superadmin';
      store.addAuditLog({
        aksi: 'TAMBAH_MASTER_SDM',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${created.nama} (${created.nip} · ${ranahList.join(', ')})`,
        detail: `${actorLabel} mendaftarkan data induk SDM baru pada ranah ${ranahList.join(', ')} (${
          komplekBinaan ? `${komplek} · ${komplekBinaan}` : komplek
        }).`,
        status: 'berhasil',
      });

      await store.flushNow();
      const enriched = store.getEnrichedStaffList().find((s) => s.id === created.id) ?? created;
      res.status(201).json({ data: enriched });
    }
  );

  router.patch(
    '/admin/sdm/:id',
    requireAuth,
    requireRole(['superadmin', 'pengurus']),
    async (req: AuthenticatedRequest, res) => {
      const isSuperadmin = isTrueSuperadminAccount(req.user!);
      const isPembantu = !isSuperadmin && isAdminPembantuActor(req.user!);
      if (!isSuperadmin && !isPembantu) {
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin atau Admin Pembantu yang ditunjuk yang berhak mengubah data SDM.',
        });
        return;
      }
      const target = store.staff.find((s) => s.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data SDM tidak ditemukan.' });
        return;
      }
      const targetRanahList = getStaffRanahList(target);
      const targetGolongan = resolveStaffGolongan(target);
      const targetIsPutri =
        targetGolongan === 'Putri' ||
        target.komplek === 'Putri' ||
        target.jenisKelamin === 'Putri';
      if (isPembantu && (targetRanahList.includes('dewan_pengasuh') || !targetIsPutri)) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_UBAH_SDM',
          kategori: 'Administrasi',
          aktorId: req.user!.id,
          aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
          aktorRole: req.user!.role,
          target: `${target.nama} (${target.nip})`,
          detail:
            'Penolakan RBAC: Admin Pembantu hanya berwenang mengelola data SDM Putri (Pengurus Putri & Ustadzah) dan tidak dapat mengakses data Putra maupun Dewan Pengasuh.',
          status: 'ditolak',
        });
        res.status(403).json({
          error:
            'Akses ditolak: Admin Pembantu hanya berwenang mengelola data SDM Putri (Pengurus Putri & Ustadzah).',
        });
        return;
      }

      const komplekRaw = cleanStr(req.body?.komplek, 60);
      const komplekBinaanRaw = cleanStr(req.body?.komplekBinaan, 100);
      const jkRaw = cleanStr(req.body?.jenisKelamin, 20);

      if (isPembantu) {
        const targetIsOwnAccount =
          target.linkedUserId === req.user!.id ||
          target.nip.trim().toLowerCase() === req.user!.kodeIdentitas.trim().toLowerCase();

        if (
          req.body?.ranahList !== undefined ||
          req.body?.roles !== undefined ||
          req.body?.ranah !== undefined ||
          req.body?.role !== undefined
        ) {
          const checkRanahList = extractValidStaffRanahList(
            req.body?.ranahList ?? req.body?.roles ?? req.body?.ranah ?? req.body?.role
          );
          if (checkRanahList.includes('dewan_pengasuh')) {
            store.addAuditLog({
              aksi: 'AKSES_DITOLAK_UBAH_SDM',
              kategori: 'Administrasi',
              aktorId: req.user!.id,
              aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
              aktorRole: req.user!.role,
              target: `${target.nama} (${target.nip})`,
              detail:
                'Penolakan RBAC: Admin Pembantu tidak berwenang mengubah ranah SDM menjadi Dewan Pengasuh.',
              status: 'ditolak',
            });
            res.status(403).json({
              error:
                'Akses ditolak: Admin Pembantu tidak berwenang mengubah ranah menjadi Dewan Pengasuh.',
            });
            return;
          }
          if (
            targetIsOwnAccount &&
            (checkRanahList.length !== targetRanahList.length ||
              checkRanahList.some((r, idx) => r !== targetRanahList[idx]))
          ) {
            store.addAuditLog({
              aksi: 'AKSES_DITOLAK_UBAH_SDM',
              kategori: 'Administrasi',
              aktorId: req.user!.id,
              aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
              aktorRole: req.user!.role,
              target: `${target.nama} (${target.nip})`,
              detail:
                'Penolakan RBAC: Admin Pembantu tidak berwenang mengubah ranah portal akunnya sendiri.',
              status: 'ditolak',
            });
            res.status(403).json({
              error:
                'Akses ditolak: Admin Pembantu tidak dapat mengubah ranah portal akunnya sendiri.',
            });
            return;
          }
        }

        if (targetIsOwnAccount && req.body?.pengurusTasks !== undefined) {
          const existingTasks = extractValidPengurusTasks(target.pengurusTasks);
          const requestedTasks = extractValidPengurusTasks(req.body.pengurusTasks);
          if (
            requestedTasks.length !== existingTasks.length ||
            requestedTasks.some((t, idx) => t !== existingTasks[idx])
          ) {
            store.addAuditLog({
              aksi: 'AKSES_DITOLAK_UBAH_SDM',
              kategori: 'Administrasi',
              aktorId: req.user!.id,
              aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
              aktorRole: req.user!.role,
              target: `${target.nama} (${target.nip})`,
              detail:
                'Penolakan RBAC: Admin Pembantu tidak berwenang mengubah wewenang tugas Pengurus pada akunnya sendiri.',
              status: 'ditolak',
            });
            res.status(403).json({
              error:
                'Akses ditolak: Admin Pembantu tidak dapat mengubah wewenang tugas pada akunnya sendiri.',
            });
            return;
          }
        }

        const putriDaerahList = store.daerahAsrama.filter((d) => d.komplek === 'Putri');
        const matchedPutriDaerah = komplekBinaanRaw
          ? putriDaerahList.find(
              (d) =>
                d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                d.id === komplekBinaanRaw
            )
          : undefined;
        const matchedNonPutriDaerah = komplekBinaanRaw
          ? store.daerahAsrama.find(
              (d) =>
                d.komplek !== 'Putri' &&
                (d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                  d.id === komplekBinaanRaw)
            )
          : undefined;
        const isPutriKomplekInput =
          !komplekRaw ||
          komplekRaw.toLowerCase() === 'putri' ||
          putriDaerahList.some(
            (d) => d.namaDaerah.toLowerCase() === komplekRaw.toLowerCase() || d.id === komplekRaw
          );
        const isPutriGenderInput = !jkRaw || jkRaw.toLowerCase() === 'putri';
        const isInvalidKomplekBinaan =
          Boolean(komplekBinaanRaw) &&
          komplekBinaanRaw.toLowerCase() !== 'putri' &&
          (Boolean(matchedNonPutriDaerah) ||
            komplekBinaanRaw.toLowerCase().includes('putra') ||
            (putriDaerahList.length > 0 && !matchedPutriDaerah));

        if (!isPutriKomplekInput || !isPutriGenderInput || isInvalidKomplekBinaan) {
          store.addAuditLog({
            aksi: 'AKSES_DITOLAK_UBAH_SDM',
            kategori: 'Administrasi',
            aktorId: req.user!.id,
            aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
            aktorRole: req.user!.role,
            target: `${target.nama} (${komplekBinaanRaw || komplekRaw || jkRaw || 'Putra'})`,
            detail:
              'Penolakan RBAC: Admin Pembantu dilarang mengubah golongan atau komplek SDM menjadi Putra / non-Putri.',
            status: 'ditolak',
          });
          res.status(403).json({
            error:
              'Akses ditolak: Admin Pembantu hanya berwenang mengelola SDM Putri (Komplek Putra dilarang).',
          });
          return;
        }
      }

      if (typeof req.body?.nama === 'string' && req.body.nama.trim()) {
        target.nama = cleanStr(req.body.nama, 120);
      }
      if (typeof req.body?.nip === 'string' && req.body.nip.trim()) {
        const nextNip = cleanStr(req.body.nip, 40).toUpperCase();
        if (
          store.staff.some(
            (s) => s.id !== target.id && s.nip.toLowerCase() === nextNip.toLowerCase()
          )
        ) {
          res.status(409).json({ error: `Kode / NIP ${nextNip} sudah digunakan SDM lain.` });
          return;
        }
        target.nip = nextNip;
      }
      if (
        req.body?.ranahList !== undefined ||
        req.body?.roles !== undefined ||
        req.body?.ranah !== undefined ||
        req.body?.role !== undefined
      ) {
        const nextRanahList = extractValidStaffRanahList(
          req.body?.ranahList ?? req.body?.roles ?? req.body?.ranah ?? req.body?.role
        );
        if (nextRanahList.length === 0) {
          res.status(400).json({ error: 'Minimal 1 ranah portal wajib dipilih.' });
          return;
        }
        if (isPembantu && nextRanahList.includes('dewan_pengasuh')) {
          res.status(403).json({
            error:
              'Akses ditolak: Admin Pembantu tidak berwenang mengubah ranah menjadi Dewan Pengasuh.',
          });
          return;
        }
        target.ranahList = nextRanahList;
        target.ranah = nextRanahList[0];
        const legacyTarget = target as StaffRecord & { roles?: StaffRanah[]; role?: StaffRanah };
        if (legacyTarget.roles !== undefined) legacyTarget.roles = nextRanahList;
        if (legacyTarget.role !== undefined) legacyTarget.role = nextRanahList[0];
        target.kategori =
          nextRanahList[0] === 'dewan_pengasuh'
            ? 'pengasuh'
            : nextRanahList[0] === 'asatidz'
            ? 'asatidz'
            : 'pengurus';
        if (!nextRanahList.includes('pengurus')) {
          target.bidangPengurus = undefined;
          target.pengurusTasks = undefined;
        }
        if (!nextRanahList.includes('asatidz')) {
          target.kelasDiampu = undefined;
        }
      }
      if (typeof req.body?.jabatan === 'string' && req.body.jabatan.trim()) {
        target.jabatan = cleanStr(req.body.jabatan, 100);
      }
      if (typeof req.body?.bidang === 'string' && req.body.bidang.trim()) {
        target.bidang = cleanStr(req.body.bidang, 100);
      }
      if (typeof req.body?.bidangPengurus === 'string') {
        target.bidangPengurus = getStaffRanahList(target).includes('pengurus')
          ? cleanStr(req.body.bidangPengurus, 100) || undefined
          : undefined;
      }
      if (req.body?.pengurusTasks !== undefined) {
        const nextTasks = getStaffRanahList(target).includes('pengurus')
          ? extractValidPengurusTasks(req.body.pengurusTasks)
          : [];
        target.pengurusTasks = nextTasks.length > 0 ? nextTasks : undefined;
      }
      if (typeof req.body?.kelasDiampu === 'string') {
        target.kelasDiampu = getStaffRanahList(target).includes('asatidz')
          ? cleanStr(req.body.kelasDiampu, 140) || undefined
          : undefined;
      }
      const statusHad = cleanStr(req.body?.statusKehadiran, 20);
      if (statusHad === 'hadir' || statusHad === 'tugas_luar' || statusHad === 'izin') {
        target.statusKehadiran = statusHad;
      }
      if (isPembantu) {
        target.komplek = 'Putri';
        target.jenisKelamin = 'Putri';
        if (req.body?.komplekBinaan !== undefined) {
          if (!komplekBinaanRaw || komplekBinaanRaw.toLowerCase() === 'putri') {
            target.komplekBinaan = undefined;
          } else {
            const matched = store.daerahAsrama.find(
              (d) =>
                d.komplek === 'Putri' &&
                (d.namaDaerah.toLowerCase() === komplekBinaanRaw.toLowerCase() ||
                  d.id === komplekBinaanRaw)
            );
            target.komplekBinaan = matched ? matched.namaDaerah : komplekBinaanRaw;
          }
        }
      } else {
        if (komplekRaw === 'Putra' || komplekRaw === 'Putri' || komplekRaw === 'Semua') {
          target.komplek = komplekRaw;
        }
        if (jkRaw === 'Putra' || jkRaw === 'Putri') {
          target.jenisKelamin = jkRaw;
        } else if (komplekRaw === 'Putri') {
          target.jenisKelamin = 'Putri';
        } else if (komplekRaw === 'Putra') {
          target.jenisKelamin = 'Putra';
        }
        if (req.body?.komplekBinaan !== undefined) {
          target.komplekBinaan =
            komplekBinaanRaw &&
            komplekBinaanRaw.toLowerCase() !== 'semua' &&
            komplekBinaanRaw.toLowerCase() !== 'putri' &&
            komplekBinaanRaw.toLowerCase() !== 'putra'
              ? komplekBinaanRaw
              : undefined;
        }
      }

      const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
      const linked =
        (target.linkedUserId ? store.users.find((u) => u.id === target.linkedUserId) : undefined) ??
        store.users.find(
          (u) =>
            getUserRoles(u).some(
              (r) => r === 'dewan_pengasuh' || r === 'pengurus' || r === 'asatidz'
            ) && normalizeId(u.kodeIdentitas) === normalizeId(target.nip)
        );
      if (
        linked &&
        (!isPembantu ||
          (!userHasRole(linked, 'superadmin') && !userHasRole(linked, 'dewan_pengasuh')))
      ) {
        const finalRanahList = getStaffRanahList(target);
        linked.nama = target.nama;
        linked.kodeIdentitas = target.nip;
        linked.jabatan = target.jabatan;
        linked.role = finalRanahList[0];
        linked.roles = finalRanahList;
        linked.bidangPengurus = finalRanahList.includes('pengurus')
          ? target.bidangPengurus
          : undefined;
        linked.pengurusTasks =
          finalRanahList.includes('pengurus') && target.pengurusTasks?.length
            ? extractValidPengurusTasks(target.pengurusTasks)
            : undefined;
        if (target.komplek) linked.komplek = target.komplek;
        target.linkedUserId = linked.id;
      }

      store.addAuditLog({
        aksi: 'UBAH_MASTER_SDM',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.nip})`,
        detail: `${
          isPembantu ? `Admin Pembantu (${req.user!.nama})` : 'Superadmin'
        } memperbarui data Master SDM Pesantren (ranah: ${getStaffRanahList(target).join(', ')} · komplek: ${
          target.komplekBinaan ? `${target.komplek || 'Putri'} · ${target.komplekBinaan}` : target.komplek || 'Semua'
        }).`,
        status: 'berhasil',
      });

      await store.flushNow();
      const enriched = store.getEnrichedStaffList().find((s) => s.id === target.id) ?? target;
      res.json({ data: enriched });
    }
  );

  router.delete(
    '/admin/sdm/:id',
    requireAuth,
    requireRole(['superadmin', 'pengurus']),
    async (req: AuthenticatedRequest, res) => {
      const isSuperadmin = isTrueSuperadminAccount(req.user!);
      const isPembantu = !isSuperadmin && isAdminPembantuActor(req.user!);
      if (!isSuperadmin && !isPembantu) {
        res.status(403).json({
          error:
            'Akses ditolak: Hanya Superadmin atau Admin Pembantu yang ditunjuk yang berhak menghapus data SDM.',
        });
        return;
      }
      const idx = store.staff.findIndex((s) => s.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Data SDM tidak ditemukan.' });
        return;
      }
      const targetItem = store.staff[idx];
      const targetRanahList = getStaffRanahList(targetItem);
      const targetIsPutri =
        resolveStaffGolongan(targetItem) === 'Putri' ||
        targetItem.komplek === 'Putri' ||
        targetItem.jenisKelamin === 'Putri';
      const targetIsOwnAccount =
        targetItem.linkedUserId === req.user!.id ||
        targetItem.nip.trim().toLowerCase() === req.user!.kodeIdentitas.trim().toLowerCase();
      if (
        isPembantu &&
        (targetRanahList.includes('dewan_pengasuh') || !targetIsPutri || targetIsOwnAccount)
      ) {
        store.addAuditLog({
          aksi: 'AKSES_DITOLAK_HAPUS_SDM',
          kategori: 'Administrasi',
          aktorId: req.user!.id,
          aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
          aktorRole: req.user!.role,
          target: `${targetItem.nama} (${targetItem.nip})`,
          detail: targetIsOwnAccount
            ? 'Penolakan RBAC: Admin Pembantu tidak dapat menghapus data SDM miliknya sendiri.'
            : 'Penolakan RBAC: Admin Pembantu hanya berwenang menghapus data SDM Putri (Pengurus Putri & Ustadzah) dan dilarang menghapus data Putra atau Dewan Pengasuh.',
          status: 'ditolak',
        });
        res.status(403).json({
          error: targetIsOwnAccount
            ? 'Akses ditolak: Anda tidak dapat menghapus data SDM akun aktif Anda sendiri.'
            : 'Akses ditolak: Admin Pembantu hanya berwenang menghapus data SDM Putri (Pengurus Putri & Ustadzah).',
        });
        return;
      }
      const [removed] = store.staff.splice(idx, 1);
      store.addAuditLog({
        aksi: 'HAPUS_MASTER_SDM',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${removed.nama} (${removed.nip})`,
        detail: `${
          isPembantu ? `Admin Pembantu (${req.user!.nama})` : 'Superadmin'
        } menghapus entri dari Master SDM Pesantren.`,
        status: 'peringatan',
      });
      await store.flushNow();
      res.json({ deleted: removed });
    }
  );

  // =========================================================================
  // MIGRASI AMAN TAHAP 1: BACKFILL TABEL `users` PENUH D1 (SUPERADMIN ONLY)
  // Tidak mengubah atau mematikan alur login `portal_collections/users`
  // serta tidak menyentuh `system_meta` (`claimedPasscodeHash`).
  // =========================================================================
  router.post(
    '/admin/migrations/users-backfill',
    requireAuth,
    requireRole(['superadmin']),
    async (req: AuthenticatedRequest, res) => {
      if (!isTrueSuperadminAccount(req.user!)) {
        res.status(403).json({
          error: 'Akses ditolak: Hanya Superadmin utama yang dapat menjalankan backfill tabel users.',
        });
        return;
      }

      const dryRun = req.body?.dryRun !== false;
      const plan = buildUsersBackfillPlan(store.users, {
        santriList: store.santri.map((s) => ({ id: s.id, nis: s.nis })),
        nowIso: store.getJakartaNowIso(),
      });
      const systemMetaPresent = store.hasClaimedPasscodeHash();

      if (dryRun) {
        res.json({
          ok: true,
          mode: 'dry-run',
          sourceCount: plan.sourceCount,
          preparedCount: plan.preparedCount,
          upsertedCount: 0,
          skippedCount: plan.skippedCount,
          failedCount: 0,
          migratedAdminPutriCount: plan.migratedAdminPutriCount,
          duplicateUsernames: plan.duplicateUsernames,
          issues: plan.issues,
          systemMetaPresent,
          systemMetaPreserved: true,
          message:
            'Dry-run selesai. Tidak ada perubahan pada database, portal_collections, maupun system_meta.',
        });
        return;
      }

      const result = await store.postD1UsersBackfill(plan.rows);

      store.addAuditLog({
        aksi: 'BACKFILL_TABEL_USERS_D1',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: `${req.user!.nama} (${req.user!.kodeIdentitas})`,
        aktorRole: req.user!.role,
        target: 'D1:users',
        detail: result.ok
          ? `Backfill non-destructive selesai: ${result.upsertedCount}/${plan.sourceCount} akun masuk tabel users (migrasi admin_putri: ${plan.migratedAdminPutriCount}, system_meta utuh).`
          : `Backfill gagal dikirim ke Worker /api/users/backfill (HTTP ${result.status || 0}): ${result.error || 'unknown'}.`,
        status: result.ok ? 'berhasil' : 'peringatan',
      });

      if (!result.ok) {
        res.status(result.status === 404 ? 501 : 502).json({
          ok: false,
          mode: 'apply',
          sourceCount: plan.sourceCount,
          preparedCount: plan.preparedCount,
          upsertedCount: 0,
          skippedCount: plan.skippedCount,
          failedCount: plan.preparedCount,
          migratedAdminPutriCount: plan.migratedAdminPutriCount,
          duplicateUsernames: plan.duplicateUsernames,
          issues: plan.issues,
          systemMetaPresent,
          systemMetaPreserved: true,
          error:
            result.error ||
            'Worker alhikam-d1-proxy belum menyediakan endpoint POST /api/users/backfill. Jalankan skrip scripts/backfill-users-d1.ts --sql-out untuk backfill via wrangler.',
        });
        return;
      }

      res.json({
        ok: true,
        mode: 'apply',
        sourceCount: plan.sourceCount,
        preparedCount: plan.preparedCount,
        upsertedCount: result.upsertedCount,
        skippedCount: plan.skippedCount,
        failedCount: result.failedCount,
        migratedAdminPutriCount: plan.migratedAdminPutriCount,
        duplicateUsernames: plan.duplicateUsernames,
        issues: plan.issues,
        systemMetaPresent,
        systemMetaPreserved: true,
        message: `Backfill selesai: ${result.upsertedCount} dari ${plan.sourceCount} akun disinkronkan ke tabel users (portal_collections dan system_meta tetap utuh).`,
      });
    }
  );

  return router;
}