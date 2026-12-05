import crypto from 'node:crypto';
import { Router } from 'express';
import type {
  AbsensiRecord,
  HafalanRecord,
  JadwalPelajaranItem,
  JenjangRecord,
  KasRecord,
  KebijakanRecord,
  KedisiplinanRecord,
  KegiatanRumahItem,
  KelompokLiburanTipe,
  LaporanPembelajaranRecord,
  MataPelajaranRecord,
  MonitoringLiburanResponse,
  NilaiRecord,
  PemantauanPulangSummary,
  PemantauanSantriPulangRow,
  PengumumanRecord,
  PerizinanRecord,
  SantriKegiatanMonitorRow,
  SantriRecord,
  TagihanRecord,
  UserAccount,
  UserRole,
  VerificationMethod,
} from '../shared/types.ts';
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
    return user.anakIds ?? [];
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

export function createApiRouter(): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware((id) => store.findUserById(id));

  // =========================================================================
  // AUTHENTICATION, ACTIVATION & SESSION ROUTES
  // =========================================================================

  router.get('/auth/config', (_req, res) => {
    res.json({
      passcodeConfigured: store.isPasscodeConfigured(),
      simulationMode: true,
    });
  });

  router.post('/auth/setup-passcode', (req, res) => {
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
      target: 'Akun Aktif Simulasi',
      detail: 'Kata sandi awal lingkungan simulasi di-hash menggunakan scrypt.',
      status: 'berhasil',
    });
    res.status(201).json({ ok: true });
  });

  router.post('/auth/login/staf', (req, res) => {
    const kodeIdentitas = cleanStr(req.body?.kodeIdentitas, 40);
    const username = cleanStr(req.body?.username, 80);
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

    if (!kodeIdentitas || !username || !password) {
      res.status(400).json({
        error: 'ID Pengguna, Username, dan Password wajib diisi.',
      });
      return;
    }

    const rateKey = `staf:${getClientIp(req)}:${username.toLowerCase()}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      store.addAuditLog({
        aksi: 'LOGIN_DIBATASI',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: username,
        aktorRole: 'anonim',
        target: `Staf (${kodeIdentitas})`,
        detail: `Percobaan login melebihi batas. Diblokir sementara ${mins} menit.`,
        status: 'ditolak',
      });
      res.status(429).json({
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    const found = store.findStoredStaffUser(kodeIdentitas, username);
    if (!found) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: username,
        aktorRole: 'anonim',
        target: `ID ${kodeIdentitas}`,
        detail: 'Kombinasi ID Pengguna dan Username staf tidak ditemukan.',
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Terlalu banyak percobaan gagal. Akses dibatasi selama 10 menit.'
          : `ID Pengguna, Username, atau Password tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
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
        error: 'Kata sandi awal portal belum diatur. Atur terlebih dahulu pada formulir inisialisasi.',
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
          : `ID Pengguna, Username, atau Password tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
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
      detail: `Login staf terverifikasi melalui ID ${found.kodeIdentitas} & username ${found.username}.`,
      status: 'berhasil',
    });
    res.json({ token, user: publicUser });
  });

  router.post('/auth/login/santri', (req, res) => {
    const namaLengkap = cleanStr(req.body?.namaLengkap, 120);
    const nis = cleanStr(req.body?.nis, 40);
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

    if (!namaLengkap || !nis || !password) {
      res.status(400).json({
        error: 'Nama lengkap santri, NIS, dan password pribadi wajib diisi.',
      });
      return;
    }

    const rateKey = `santri:${getClientIp(req)}:${nis}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      res.status(429).json({
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    const found = store.findStoredSantriUser(namaLengkap, nis);
    if (!found) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: namaLengkap,
        aktorRole: 'anonim',
        target: `Santri NIS ${nis}`,
        detail: 'Nama santri dan NIS tidak cocok dengan akun terdaftar.',
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Percobaan login dibatasi sementara selama 10 menit.'
          : 'Nama lengkap santri, NIS, atau password tidak sesuai.',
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
          'Akun santri belum diaktivasi. Silakan lakukan aktivasi pertama menggunakan Kode Aktivasi dari pengurus pada tab Aktivasi Akun.',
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
        target: `NIS ${nis}`,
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
      target: `NIS ${nis}`,
      detail: 'Login portal santri berhasil diverifikasi.',
      status: 'berhasil',
    });
    res.json({ token, user: publicUser });
  });

  router.post('/auth/login/wali', (req, res) => {
    const namaWali = cleanStr(req.body?.namaWali, 120);
    const namaAnak = cleanStr(req.body?.namaAnak, 120);
    const nisAnak = cleanStr(req.body?.nisAnak, 40);
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

    if (!namaWali || !namaAnak || !nisAnak || !password) {
      res.status(400).json({
        error: 'Nama lengkap wali, nama lengkap anak, NIS anak, dan password pribadi wajib diisi.',
      });
      return;
    }

    const rateKey = `wali:${getClientIp(req)}:${nisAnak}:${namaWali.toLowerCase()}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      res.status(429).json({
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
      });
      return;
    }

    const matched = store.findStoredWaliUser(namaWali, namaAnak, nisAnak);
    if (!matched) {
      const fail = recordFailedLogin(rateKey);
      store.addAuditLog({
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: namaWali,
        aktorRole: 'anonim',
        target: `Anak ${namaAnak} (${nisAnak})`,
        detail: 'Data wali atau tautan resmi wali-anak tidak ditemukan.',
        status: 'ditolak',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Percobaan login dibatasi sementara selama 10 menit.'
          : 'Data wali, nama anak, NIS anak, atau password tidak sesuai dengan catatan resmi pesantren.',
      });
      return;
    }

    const found = matched.user;
    if (!found.isActive) {
      res.status(403).json({ error: 'Akun wali ini sedang dinonaktifkan administrator.' });
      return;
    }

    if (!found.isActivated) {
      res.status(403).json({
        error:
          'Akun wali santri belum diaktivasi. Silakan lakukan aktivasi pertama menggunakan Kode Aktivasi dari pengurus pada tab Aktivasi Akun.',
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
        target: `NIS Anak ${nisAnak}`,
        detail: `Password wali salah. Sisa percobaan: ${fail.remainingAttempts}.`,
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
      aktorRole: 'wali_santri',
      target: `Anak ${matched.matchedChild.nama} (${nisAnak})`,
      detail: `Login wali (${found.hubunganWali ?? 'Wali'}) berhasil diverifikasi.`,
      status: 'berhasil',
    });
    res.json({ token, user: publicUser });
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

    res.json({
      role: user.role,
      metrics: {
        totalSantriAktif: visibleSantri.filter((s) => s.status === 'aktif').length,
        totalPendaftarBaru: visibleSantri.filter((s) => s.status === 'pendaftar_baru').length,
        totalAsatidz: store.staff.filter((s) => s.kategori === 'asatidz').length,
        totalPengurus: store.staff.filter((s) => s.kategori === 'pengurus').length,
        izinSedangKeluar: visibleIzin.filter((i) => i.status === 'sedang_keluar').length,
        izinMenunggu: visibleIzin.filter((i) => i.status === 'menunggu_persetujuan').length,
        izinTerlambat: visibleIzin.filter((i) => i.status === 'kembali_terlambat').length,
        verifikasiManualCount: visibleIzin.filter(
          (i) => i.metodeVerifikasiKeluar === 'manual' || i.metodeVerifikasiKembali === 'manual'
        ).length,
        persentaseHadir,
        rataNilai,
        hafalanMenungguUji: visibleHafalan.filter((h) => h.statusVerifikasi === 'menunggu').length,
        tagihanBelumBayar: visibleTagihan.filter((t) => t.status === 'belum_bayar').length,
        tagihanMenungguVerifikasi: visibleTagihan.filter(
          (t) => t.status === 'menunggu_verifikasi'
        ).length,
        saldoKas:
          user.role === 'superadmin' || user.role === 'dewan_pengasuh' || user.role === 'pengurus'
            ? totalPemasukan - totalPengeluaran
            : null,
        totalPemasukan:
          user.role === 'superadmin' || user.role === 'dewan_pengasuh' || user.role === 'pengurus'
            ? totalPemasukan
            : null,
        totalPengeluaran:
          user.role === 'superadmin' || user.role === 'dewan_pengasuh' || user.role === 'pengurus'
            ? totalPengeluaran
            : null,
      },
    });
  });

  // =========================================================================
  // SANTRI & PSB ROUTES
  // =========================================================================

  router.get('/santri', requireAuth, (req: AuthenticatedRequest, res) => {
    const scopedIds = getScopedSantriIds(req.user!);
    const list = scopedIds
      ? store.santri.filter((s) => scopedIds.includes(s.id))
      : store.santri;
    res.json({ data: list });
  });

  router.post(
    '/santri',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const nama = cleanStr(req.body?.nama, 120);
      const jenisKelamin = req.body?.jenisKelamin === 'Putri' ? 'Putri' : 'Putra';
      const daerahId = cleanStr(req.body?.daerahId, 60);
      const kamarId = cleanStr(req.body?.kamarId, 60);

      const daerahObj = store.daerahAsrama.find((d) => d.id === daerahId);
      const kamarObj = store.kamarAsrama.find((k) => k.id === kamarId);

      const asrama =
        daerahObj?.namaDaerah ||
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

      const requestedNis = cleanStr(req.body?.nis, 30);
      const nextNum = String(store.santri.length + 101).padStart(3, '0');
      const nis = requestedNis || `2026${jenisKelamin === 'Putri' ? '02' : '01'}${nextNum}`;

      if (store.santri.some((s) => s.nis === nis)) {
        res.status(409).json({
          error: `NIS ${nis} sudah terdaftar di sistem. Pendaftaran santri ganda tidak diizinkan.`,
        });
        return;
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
        targetJuz: 10,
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

  router.patch(
    '/santri/:id',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const target = store.santri.find((s) => s.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Data santri tidak ditemukan.' });
        return;
      }

      if (req.body?.status && ['aktif', 'cuti', 'pendaftar_baru'].includes(req.body.status)) {
        target.status = req.body.status;
      }
      if (typeof req.body?.asrama === 'string' && req.body.asrama.trim()) {
        target.asrama = cleanStr(req.body.asrama, 80);
      }
      if (typeof req.body?.kamar === 'string' && req.body.kamar.trim()) {
        target.kamar = cleanStr(req.body.kamar, 40);
      }

      res.json({ data: target });
    }
  );

  // =========================================================================
  // STAFF MONITORING (DEWAN PENGASUH & PENGURUS)
  // =========================================================================

  router.get(
    '/staff',
    requireAuth,
    requireRole(['dewan_pengasuh', 'pengurus']),
    (_req, res) => {
      res.json({ data: store.staff });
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

      if (user.role === 'wali_santri' && !(user.anakIds ?? []).includes(santri.id)) {
        res.status(403).json({ error: 'Anda hanya dapat mengajukan izin untuk ananda sendiri.' });
        return;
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
      const autoApproved = user.role === 'pengurus' || user.role === 'dewan_pengasuh';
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
        diajukanOleh: user.nama,
        disetujuiOleh: autoApproved ? `${user.nama} (${user.kodeIdentitas})` : null,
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

      const decision = cleanStr(req.body?.decision, 20);
      const catatan = cleanStr(req.body?.catatan, 240);
      if (decision !== 'disetujui' && decision !== 'ditolak') {
        res.status(400).json({ error: 'Keputusan harus disetujui atau ditolak.' });
        return;
      }

      izin.status = decision;
      if (decision === 'disetujui') {
        izin.disetujuiOleh = `${req.user!.nama} (${req.user!.kodeIdentitas})`;
      }
      if (catatan) {
        izin.catatanPetugas = catatan;
      }
      store.addAuditLog({
        aksi: decision === 'disetujui' ? 'PERSETUJUAN_IZIN' : 'PENOLAKAN_IZIN',
        kategori: 'Perizinan',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${izin.kodeIzin} · ${izin.namaSantri}`,
        detail: `Status permohonan izin diubah menjadi ${decision}.`,
        status: 'berhasil',
      });
      res.json({ data: izin });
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
      if (izin.status !== 'disetujui' && izin.status !== 'menunggu_persetujuan') {
        res.status(400).json({ error: 'Status izin ini tidak dapat diverifikasi keluar.' });
        return;
      }

      const metode = cleanStr(req.body?.metode, 30) as VerificationMethod;
      const qrTokenInput = cleanStr(req.body?.qrToken, 100);
      const petugasNama =
        cleanStr(req.body?.petugasIdentitas, 120) ||
        `${req.user!.nama} (${req.user!.kodeIdentitas})`;
      const alasanManual = cleanStr(req.body?.alasanManual, 250);
      const waktuAktual =
        cleanStr(req.body?.waktuAktual, 40) || new Date().toISOString().slice(0, 19);

      if (!['qr_code', 'face_recognition_sim', 'manual'].includes(metode)) {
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
      izin.alasanManualKeluar =
        metode === 'manual'
          ? alasanManual
          : metode === 'face_recognition_sim'
          ? 'Mode simulasi UI (biometrik sungguhan non-aktif sesuai kebijakan privasi).'
          : null;
      izin.status = 'sedang_keluar';

      store.addAuditLog({
        aksi: metode === 'manual' ? 'VERIFIKASI_MANUAL_KELUAR' : 'VERIFIKASI_KELUAR',
        kategori: 'Perizinan',
        aktorId: req.user!.id,
        aktorNama: petugasNama,
        aktorRole: req.user!.role,
        target: `${izin.kodeIzin} · ${izin.namaSantri} (NIS ${izin.nisSantri})`,
        detail:
          metode === 'manual'
            ? `Transaksi: Check-Out Keluar | Waktu: ${waktuAktual} | Alasan manual: ${alasanManual}`
            : `Transaksi: Check-Out Keluar | Metode: ${metode} | Waktu: ${waktuAktual}`,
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
      if (izin.status !== 'sedang_keluar') {
        res.status(400).json({
          error: 'Hanya santri dengan status sedang keluar yang dapat diverifikasi kembali.',
        });
        return;
      }

      const metode = cleanStr(req.body?.metode, 30) as VerificationMethod;
      const qrTokenInput = cleanStr(req.body?.qrToken, 100);
      const petugasNama =
        cleanStr(req.body?.petugasIdentitas, 120) ||
        `${req.user!.nama} (${req.user!.kodeIdentitas})`;
      const alasanManual = cleanStr(req.body?.alasanManual, 250);
      const catatanPetugas = cleanStr(req.body?.catatanPetugas, 250);
      const waktuAktual =
        cleanStr(req.body?.waktuAktual, 40) || new Date().toISOString().slice(0, 19);

      if (!['qr_code', 'face_recognition_sim', 'manual'].includes(metode)) {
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
      izin.alasanManualKembali =
        metode === 'manual'
          ? alasanManual
          : metode === 'face_recognition_sim'
          ? 'Mode simulasi UI (biometrik sungguhan non-aktif sesuai kebijakan privasi).'
          : null;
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

      store.addAuditLog({
        aksi: metode === 'manual' ? 'VERIFIKASI_MANUAL_KEMBALI' : 'VERIFIKASI_KEMBALI',
        kategori: 'Perizinan',
        aktorId: req.user!.id,
        aktorNama: petugasNama,
        aktorRole: req.user!.role,
        target: `${izin.kodeIzin} · ${izin.namaSantri} (NIS ${izin.nisSantri})`,
        detail:
          metode === 'manual'
            ? `Transaksi: Check-In Kembali | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit | Alasan manual: ${alasanManual}`
            : `Transaksi: Check-In Kembali | Metode: ${metode} | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit`,
        status: lateMinutes > 0 || metode === 'manual' ? 'peringatan' : 'berhasil',
      });

      res.json({ data: izin });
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

      const isAsatidz = user.role === 'asatidz';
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
        ustadzPenguji: isAsatidz ? user.nama : 'Ust. Haris Munandar, Lc.',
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

  // =========================================================================
  // KEUANGAN (TAGIHAN & KAS) ROUTES
  // =========================================================================

  router.get(
    '/keuangan',
    requireAuth,
    requireRole(['dewan_pengasuh', 'pengurus', 'wali_santri']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const scopedIds = getScopedSantriIds(user);
      const tagihan = scopedIds
        ? store.tagihan.filter((t) => scopedIds.includes(t.santriId))
        : store.tagihan;
      const kas = user.role === 'wali_santri' ? [] : store.kas;
      res.json({ tagihan, kas });
    }
  );

  router.post(
    '/keuangan/tagihan',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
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
      res.status(201).json({ data: record });
    }
  );

  router.post(
    '/keuangan/tagihan/:id/pay',
    requireAuth,
    requireRole(['wali_santri', 'pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const tagihan = store.tagihan.find((t) => t.id === req.params.id);
      if (!tagihan) {
        res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
        return;
      }

      if (user.role === 'wali_santri' && !(user.anakIds ?? []).includes(tagihan.santriId)) {
        res.status(403).json({ error: 'Anda tidak memiliki akses pada tagihan ini.' });
        return;
      }

      const metodeBayar = cleanStr(req.body?.metodeBayar, 80) || 'Transfer Bank Syariah (Simulasi)';
      const catatan = cleanStr(req.body?.catatan, 200);

      if (user.role === 'wali_santri') {
        tagihan.status = 'menunggu_verifikasi';
        tagihan.tanggalBayar = new Date().toISOString().slice(0, 10);
        tagihan.metodeBayar = metodeBayar;
        tagihan.catatan = catatan || 'Konfirmasi transfer simulasi oleh wali santri.';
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

  router.post(
    '/keuangan/kas',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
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
        tanggal: new Date().toISOString().slice(0, 10),
        kategori,
        jenis,
        nominal,
        keterangan,
        dicatatOleh: req.user!.nama,
      };
      store.kas.unshift(record);
      res.status(201).json({ data: record });
    }
  );

  // =========================================================================
  // PENGUMUMAN ROUTES
  // =========================================================================

  router.get('/pengumuman', requireAuth, (req: AuthenticatedRequest, res) => {
    const role = req.user!.role;
    const list = store.pengumuman.filter(
      (p) => role === 'superadmin' || p.targetPeran === 'semua' || p.targetPeran.includes(role)
    );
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
      const targetRaw = req.body?.targetPeran;

      if (!judul || !isi) {
        res.status(400).json({ error: 'Judul dan isi pengumuman wajib diisi.' });
        return;
      }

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
      const filteredTargets = Array.isArray(targetRaw)
        ? targetRaw.filter((r): r is UserRole => validRoles.includes(r as UserRole))
        : [];
      const targetPeran: PengumumanRecord['targetPeran'] =
        filteredTargets.length > 0 ? filteredTargets : 'semua';

      const record: PengumumanRecord = {
        id: genId('pgm'),
        judul,
        isi,
        kategori,
        targetPeran,
        penulis: req.user!.nama,
        jabatanPenulis: req.user!.jabatan,
        tanggalPublikasi: new Date().toISOString().slice(0, 10),
        prioritas,
      };

      store.pengumuman.unshift(record);
      res.status(201).json({ data: record });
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
      const program = cleanStr(req.body?.program, 80) || 'Madrasah Diniyah';
      const ustadzNama = cleanStr(req.body?.ustadzNama, 100) || req.user!.nama;
      const jadwal = cleanStr(req.body?.jadwal, 100) || 'Senin–Sabtu';
      const ruang = cleanStr(req.body?.ruang, 80) || 'Ruang Kelas Pondok';
      const kapasitas = Math.max(1, Math.min(200, Number(req.body?.kapasitas) || 25));

      if (!namaKelas) {
        res.status(400).json({ error: 'Nama Kelas / Halaqah wajib diisi.' });
        return;
      }

      const created = {
        id: genId('kls'),
        namaKelas,
        program,
        ustadzId: req.user!.id,
        ustadzNama,
        jadwal,
        ruang,
        kapasitas,
      };
      store.kelas.push(created);
      store.addAuditLog({
        aksi: 'TAMBAH_KELAS',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${created.namaKelas} (${created.program})`,
        detail: `Menambahkan master kelas/halaqah kapasitas ${created.kapasitas} santri.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: created });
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
      if (typeof req.body?.program === 'string' && req.body.program.trim()) {
        target.program = cleanStr(req.body.program, 80);
      }
      if (typeof req.body?.ustadzNama === 'string' && req.body.ustadzNama.trim()) {
        target.ustadzNama = cleanStr(req.body.ustadzNama, 100);
      }
      if (typeof req.body?.jadwal === 'string' && req.body.jadwal.trim()) {
        target.jadwal = cleanStr(req.body.jadwal, 100);
      }
      if (typeof req.body?.ruang === 'string' && req.body.ruang.trim()) {
        target.ruang = cleanStr(req.body.ruang, 80);
      }
      if (req.body?.kapasitas !== undefined) {
        const cap = Number(req.body.kapasitas);
        if (!Number.isNaN(cap) && cap > 0) target.kapasitas = cap;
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
        target: `${target.namaKelas} (${target.program})`,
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
        target: `${removed.namaKelas} (${removed.program})`,
        detail: 'Menghapus data master kelas/halaqah.',
        status: 'peringatan',
      });
      res.json({ deleted: removed });
    }
  );

  // =========================================================================
  // MASTER DAERAH / ASRAMA & NAMA KAMAR
  // =========================================================================

  router.get('/asrama-kamar', requireAuth, (_req, res) => {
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
      const komplek = req.body?.komplek === 'Putri' ? 'Putri' : 'Putra';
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
      const namaPelajaran = cleanStr(req.body?.namaPelajaran, 120);
      const kitab = cleanStr(req.body?.kitab, 140) || 'Kitab Rujukan Pesantren';
      const kategoriRaw = cleanStr(req.body?.kategori, 30);
      const jenjangNama = cleanStr(req.body?.jenjangNama, 100);
      const aktif = req.body?.aktif === false ? false : true;

      if (!namaPelajaran) {
        res.status(400).json({ error: 'Nama mata pelajaran / materi wajib diisi.' });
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
        namaPelajaran,
        kitab,
        kategori,
        jenjangNama: jenjangNama || undefined,
        aktif,
      };
      store.mataPelajaran.push(created);
      store.addAuditLog({
        aksi: 'TAMBAH_MATA_PELAJARAN',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${created.namaPelajaran} (${created.kitab})`,
        detail: `Menambahkan master mata pelajaran/kitab kategori ${created.kategori}.`,
        status: 'berhasil',
      });
      res.status(201).json({ data: created });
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
      const namaPelajaran = cleanStr(req.body?.namaPelajaran, 120);
      if (namaPelajaran) target.namaPelajaran = namaPelajaran;
      if (typeof req.body?.kitab === 'string' && req.body.kitab.trim()) {
        target.kitab = cleanStr(req.body.kitab, 140);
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
      if (typeof req.body?.aktif === 'boolean') {
        target.aktif = req.body.aktif;
      }
      store.addAuditLog({
        aksi: 'UBAH_MATA_PELAJARAN',
        kategori: 'Administrasi',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.namaPelajaran} (${target.kitab})`,
        detail: `Memperbarui master mata pelajaran/kitab kategori ${target.kategori}.`,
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
        target: `${removed.namaPelajaran} (${removed.kitab})`,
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
          if (izin.jenisIzin === 'Izin Pulang') {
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

  router.get('/liburan/monitoring', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const config = store.getEvaluatedModeLiburan();
    const today = store.getJakartaTodayDate();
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

    const santriReports: SantriKegiatanMonitorRow[] = targetSantriList.map((snt) => {
      const logsForDate = store.laporanKegiatanRumah.filter(
        (l) => l.santriId === snt.id && l.tanggal === tanggalTerpilih
      );
      const logMap = new Map(logsForDate.map((l) => [l.kegiatanId, l]));

      const detailHarian = masterSorted.map((item) => {
        const found = logMap.get(item.id);
        return {
          kegiatanId: item.id,
          nama: item.nama,
          jadwalWaktu: item.jadwalWaktu,
          target: item.target,
          kategori: item.kategori,
          status: (found?.status === 'sudah' ? 'sudah' : 'belum') as 'sudah' | 'belum',
          waktuPengisian: found?.waktuPengisian ?? null,
        };
      });

      const sudahSelesai = detailHarian.filter((d) => d.status === 'sudah').length;
      const belumSelesai = Math.max(0, totalMaster - sudahSelesai);
      const persentase =
        totalMaster > 0 ? Math.round((sudahSelesai / totalMaster) * 100) : 0;

      const filledTimes = detailHarian
        .map((d) => d.waktuPengisian)
        .filter((t): t is string => Boolean(t))
        .sort();
      const waktuPengisianTerakhir =
        filledTimes.length > 0 ? filledTimes[filledTimes.length - 1] : null;

      const allSantriLogs = store.laporanKegiatanRumah.filter((l) => l.santriId === snt.id);
      const datesSet = new Set<string>(allSantriLogs.map((l) => l.tanggal));
      const riwayatPerTanggal = Array.from(datesSet)
        .sort((a, b) => b.localeCompare(a))
        .map((tgl) => {
          const dayLogs = allSantriLogs.filter((l) => l.tanggal === tgl && l.status === 'sudah');
          const daySudah = dayLogs.length;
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
            persentase: denom > 0 ? Math.round((daySudah / denom) * 100) : 0,
            waktuTerakhir: dayTimes.length > 0 ? dayTimes[dayTimes.length - 1] : null,
          };
        });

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
        detailHarian,
        riwayatPerTanggal,
      };
    });

    const totalSantriLiburan = pesertaIds.length;
    const santriSudahMengisi = santriReports.filter((r) => r.sudahMengisiTanggalIni).length;
    const santriBelumMengisi = Math.max(0, santriReports.length - santriSudahMengisi);
    const persentasePelaksanaan =
      santriReports.length > 0
        ? Math.round(
            santriReports.reduce((acc, r) => acc + r.persentase, 0) / santriReports.length
          )
        : 0;

    const payload: MonitoringLiburanResponse = {
      config,
      kegiatanMaster: masterSorted,
      tanggalTerpilih,
      hariIni: today,
      ringkasan: {
        totalSantriLiburan,
        santriSudahMengisi,
        santriBelumMengisi,
        persentasePelaksanaan,
      },
      santriReports,
    };

    res.json(payload);
  });

  router.patch(
    '/liburan/config',
    requireAuth,
    requireRole(['pengurus']),
    (req: AuthenticatedRequest, res) => {
      const namaPeriode = cleanStr(req.body?.namaPeriode, 160);
      const tanggalMulai = cleanStr(req.body?.tanggalMulai, 10);
      const tanggalBerakhir = cleanStr(req.body?.tanggalBerakhir, 10);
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

      const nextStart = tanggalMulai || store.modeLiburan.tanggalMulai;
      const nextEnd = tanggalBerakhir || store.modeLiburan.tanggalBerakhir;
      if (nextEnd < nextStart) {
        res.status(400).json({
          error: 'Tanggal berakhir liburan harus sama atau setelah tanggal mulai.',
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

      store.modeLiburan = {
        ...store.modeLiburan,
        aktif,
        namaPeriode: namaPeriode || store.modeLiburan.namaPeriode,
        tanggalMulai: nextStart,
        tanggalBerakhir: nextEnd,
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
      store.addAuditLog({
        aksi: 'UBAH_MODE_LIBURAN',
        kategori: 'Mode Liburan',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: evaluated.namaPeriode,
        detail: `Status: ${evaluated.statusEfektif}, Periode: ${evaluated.tanggalMulai} s.d. ${evaluated.tanggalBerakhir}, Kelompok: ${evaluated.kelompokTipe}.`,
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
    requireRole(['santri']),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const targetSantriId =
        user.role === 'superadmin'
          ? cleanStr(req.body?.santriId, 60) || store.santri[0]?.id || ''
          : user.santriId || '';
      const santri = store.santri.find((s) => s.id === targetSantriId);
      if (!santri) {
        res.status(404).json({ error: 'Profil santri tidak ditemukan.' });
        return;
      }

      const config = store.getEvaluatedModeLiburan();
      const today = store.getJakartaTodayDate();

      if (config.statusEfektif === 'berakhir' || today > config.tanggalBerakhir) {
        res.status(403).json({
          error:
            'Masa liburan resmi telah berakhir. Pengisian laporan kegiatan otomatis ditutup; riwayat Anda tetap tersimpan.',
        });
        return;
      }

      if (!config.aktif || config.statusEfektif !== 'aktif') {
        res.status(403).json({
          error:
            'Mode Liburan / Pulangan Pesantren saat ini tidak aktif. Fitur ini hanya berlaku pada masa liburan resmi ponpes.',
        });
        return;
      }

      if (!(config.pesertaSantriIds ?? []).includes(santri.id)) {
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

      if (tanggal < config.tanggalMulai || tanggal > config.tanggalBerakhir) {
        res.status(403).json({
          error: `Laporan hanya dapat diisi untuk rentang masa liburan (${config.tanggalMulai} s.d. ${config.tanggalBerakhir}).`,
        });
        return;
      }

      if (tanggal !== today) {
        res.status(403).json({
          error:
            tanggal < today
              ? 'Pengisian untuk tanggal kemarin sudah terkunci otomatis setelah pukul 00:00 WIB.'
              : 'Laporan tidak dapat diisi untuk tanggal yang belum berlangsung.',
        });
        return;
      }

      const kegiatan = store.kegiatanRumahMaster.find((k) => k.id === kegiatanId);
      if (!kegiatan) {
        res.status(404).json({ error: 'Kegiatan harian tidak ditemukan.' });
        return;
      }

      const nowIso = store.getJakartaNowIso();
      const existing = store.laporanKegiatanRumah.find(
        (l) =>
          l.santriId === santri.id &&
          l.tanggal === tanggal &&
          l.kegiatanId === kegiatan.id
      );

      if (existing) {
        existing.status = status;
        existing.waktuPengisian = status === 'sudah' ? nowIso : null;
        existing.catatan = catatan;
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
        catatan,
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
      const role = cleanStr(req.body?.role, 30) as UserRole;
      const validRoles: UserRole[] = [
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
      const target = store.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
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
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.kodeIdentitas})`,
        detail: target.activationCode
          ? `Password direset dan seluruh sesi dicabut. Kode aktivasi ulang: ${target.activationCode}.`
          : 'Password baru di-hash oleh administrator dan seluruh sesi lama dicabut.',
        status: 'peringatan',
      });

      res.json({ data: store.toAdminAccountView(target) });
    }
  );

  router.patch(
    '/admin/accounts/:id/link-wali',
    requireAuth,
    requireRole(['pengurus', 'dewan_pengasuh']),
    (req: AuthenticatedRequest, res) => {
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
      const target = store.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
        return;
      }
      if (target.id === req.user!.id) {
        res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' });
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
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.kodeIdentitas})`,
        detail: isActive
          ? 'Status akun diaktifkan kembali oleh administrator.'
          : 'Akun dinonaktifkan dan seluruh sesi aktif dicabut.',
        status: isActive ? 'berhasil' : 'peringatan',
      });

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
      if (target.role === 'superadmin') {
        res.status(403).json({ error: 'Akun induk Superadmin tidak dapat dihapus.' });
        return;
      }
      if (target.id === req.user!.id) {
        res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang digunakan.' });
        return;
      }

      revokeAllUserSessions(target.id);
      store.users = store.users.filter((u) => u.id !== target.id);

      store.addAuditLog({
        aksi: 'HAPUS_AKUN_PENGGUNA',
        kategori: 'Manajemen Akun',
        aktorId: req.user!.id,
        aktorNama: req.user!.nama,
        aktorRole: req.user!.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: 'Akun pengguna dihapus oleh administrator.',
        status: 'peringatan',
      });

      res.json({ ok: true });
    }
  );

  router.post('/admin/change-own-password', requireAuth, (req: AuthenticatedRequest, res) => {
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

    res.json({ ok: true });
  });

  router.post(
    '/admin/reset-simulation',
    requireAuth,
    requireRole(['superadmin']),
    async (req: AuthenticatedRequest, res) => {
      const userRecord = store.users.find((u) => u.id === req.user!.id);
      if (!userRecord) {
        res.status(404).json({ error: 'Akun Superadmin tidak ditemukan.' });
        return;
      }

      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      const mode = req.body?.mode === 'reseed' ? 'reseed' : 'clear';

      const effectiveHash = store.getEffectivePasscodeHash(userRecord);
      if (!effectiveHash || !verifyPassword(password, effectiveHash)) {
        res.status(401).json({
          error: 'Konfirmasi password Superadmin tidak sesuai. Operasi dibatalkan.',
        });
        return;
      }

      if (mode === 'reseed') {
        await store.reseedSimulationData(req.user!);
      } else {
        await store.resetSimulationData(req.user!);
      }

      res.json({ ok: true, mode });
    }
  );
  return router;
}