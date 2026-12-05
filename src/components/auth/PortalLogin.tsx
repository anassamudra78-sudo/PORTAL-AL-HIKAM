import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  KeyRound,
  Lock,
  ShieldCheck,
  UserCheck,
  UserCog,
  Users,
} from 'lucide-react';
import type { UserAccount } from '../../shared/types';
import {
  activateAccount,
  apiRequest,
  loginSantri,
  loginStaf,
  loginWali,
} from '../../lib/api';
import { GeometricDivider } from '../ornaments/IslamicPattern';

const COURTYARD_IMG = '/src/assets/images/pesantren_courtyard_1796092530087.jpg';

type LoginTab = 'staf' | 'santri' | 'wali' | 'aktivasi';

const DEMO_REFERENCE_STAFF = [
  { role: 'Dewan Pengasuh', id: 'DP-001', username: 'pengasuh.utama', nama: 'KH. Ahmad Fauzan, M.Ag.' },
  { role: 'Pengurus', id: 'PG-014', username: 'pengurus.keamanan', nama: 'Ust. Fajar Ramadhan' },
  { role: 'Asatidz', id: 'AS-022', username: 'ustadz.haris', nama: 'Ust. Haris Munandar, Lc.' },
];

export function PortalLogin({
  onAuthenticated,
  externalNotice,
  onClearNotice,
}: {
  onAuthenticated: (user: UserAccount) => void;
  externalNotice?: string | null;
  onClearNotice?: () => void;
}) {
  const [activeTab, setActiveTab] = useState<LoginTab>('staf');
  const [passcodeConfigured, setPasscodeConfigured] = useState<boolean | null>(null);
  const [newPasscode, setNewPasscode] = useState('');

  // Staf fields (Dewan Pengasuh / Pengurus / Asatidz)
  const [kodeIdentitas, setKodeIdentitas] = useState('');
  const [username, setUsername] = useState('');
  const [stafPassword, setStafPassword] = useState('');

  // Santri fields
  const [namaSantri, setNamaSantri] = useState('');
  const [nisSantri, setNisSantri] = useState('');
  const [santriPassword, setSantriPassword] = useState('');

  // Wali Santri fields
  const [namaWali, setNamaWali] = useState('');
  const [namaAnak, setNamaAnak] = useState('');
  const [nisAnak, setNisAnak] = useState('');
  const [waliPassword, setWaliPassword] = useState('');

  // Aktivasi Akun Pertama (Santri / Wali Santri)
  const [aktivasiJenis, setAktivasiJenis] = useState<'santri' | 'wali_santri'>('santri');
  const [aktNamaSantri, setAktNamaSantri] = useState('');
  const [aktNisSantri, setAktNisSantri] = useState('');
  const [aktNamaWali, setAktNamaWali] = useState('');
  const [aktNamaAnak, setAktNamaAnak] = useState('');
  const [aktNisAnak, setAktNisAnak] = useState('');
  const [kodeAktivasi, setKodeAktivasi] = useState('');
  const [passwordBaru, setPasswordBaru] = useState('');
  const [konfirmasiPassword, setKonfirmasiPassword] = useState('');

  const [showDemoGuide, setShowDemoGuide] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    apiRequest<{ passcodeConfigured: boolean }>('/api/auth/config')
      .then((res) => setPasscodeConfigured(res.passcodeConfigured))
      .catch(() => setPasscodeConfigured(false));
  }, []);

  const switchTab = (tab: LoginTab) => {
    setActiveTab(tab);
    setError(null);
    setInfo(null);
    onClearNotice?.();
  };

  const handleSetupPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      await apiRequest('/api/auth/setup-passcode', {
        method: 'POST',
        body: { passcode: newPasscode },
      });
      setPasscodeConfigured(true);
      setNewPasscode('');
      setInfo(
        'Kata sandi awal akun aktif simulasi berhasil diaktifkan dengan enkripsi scrypt. Gunakan kata sandi yang baru saja Anda buat tersebut untuk masuk dengan ID Pengguna & Username (atau NIS) dari daftar panduan di bawah.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan kata sandi awal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStafLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      const user = await loginStaf(kodeIdentitas, username, stafPassword);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autentikasi staf gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSantriLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      const user = await loginSantri(namaSantri, nisSantri, santriPassword);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autentikasi santri gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWaliLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      const user = await loginWali(namaWali, namaAnak, nisAnak, waliPassword);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autentikasi wali santri gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (passwordBaru !== konfirmasiPassword) {
      setError('Konfirmasi password pribadi tidak cocok.');
      return;
    }
    setSubmitting(true);
    try {
      const user =
        aktivasiJenis === 'santri'
          ? await activateAccount({
              jenis: 'santri',
              namaLengkap: aktNamaSantri,
              nis: aktNisSantri,
              kodeAktivasi,
              passwordBaru,
            })
          : await activateAccount({
              jenis: 'wali_santri',
              namaWali: aktNamaWali,
              namaAnak: aktNamaAnak,
              nisAnak: aktNisAnak,
              kodeAktivasi,
              passwordBaru,
            });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Aktivasi akun gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F9F8] flex flex-col md:flex-row">
      {/* Left Institutional Architectural Panel */}
      <div className="relative md:w-[37%] lg:w-[45%] xl:w-[47%] bg-[#0C3B2E] text-white flex flex-col justify-between overflow-hidden min-h-[250px] md:min-h-screen shrink-0">
        {!imgFailed && (
          <img
            src={COURTYARD_IMG}
            alt="Halaman kompleks Pondok Pesantren Al-Hikam Kemayoran"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-35"
          />
        )}
        <div
          className="absolute inset-0 bg-gradient-to-b from-[#06211A]/85 via-[#0C3B2E]/78 to-[#06211A]/95"
          aria-hidden="true"
        />
        <div className="absolute inset-0 islamic-geo-dark opacity-70" aria-hidden="true" />

        {/* Top Emblem & Exact Institutional Identity */}
        <div className="relative z-10 p-6 md:p-6 lg:p-10 flex items-center gap-3">
          <img
            src="/LOGO AL HIKAM.png"
            alt="Logo Pondok Pesantren Al-Hikam Kemayoran"
            className="w-[46px] h-[46px] lg:w-[52px] lg:h-[52px] object-contain shrink-0"
          />
          <div className="min-w-0">
            <div className="font-display brand-title text-sm lg:text-base font-bold text-white">
              PORTAL AL-HIKAM
            </div>
            <div className="text-[11px] lg:text-xs text-[#E3BA54] font-medium leading-snug">
              Pondok Pesantren Al-Hikam Kemayoran
            </div>
          </div>
        </div>

        {/* Center Institutional Identity Block (Strictly Exact Hierarchy) */}
        <div className="relative z-10 px-6 md:px-6 lg:px-10 py-6 md:py-0 max-w-xl">
          <h1 className="font-display brand-title text-xl md:text-[19px] lg:text-4xl font-bold leading-tight text-white whitespace-nowrap">
            PORTAL AL-HIKAM
          </h1>
          <div className="mt-2 font-display text-sm md:text-base lg:text-xl font-semibold text-[#E3BA54]">
            Pondok Pesantren Al-Hikam Kemayoran
          </div>
          <p className="mt-2 text-xs lg:text-base text-[#D4EAE0] leading-relaxed">
            Sistem Informasi dan Manajemen Pesantren Terpadu
          </p>

          <div className="mt-6 pt-5 border-t border-white/15 grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs text-[#CFE5DB]">
            <div className="flex items-start gap-2">
              <Lock className="w-4 h-4 text-[#E3BA54] shrink-0 mt-0.5" />
              <span>Hak akses ditentukan oleh administrator sesuai peran resmi pengguna.</span>
            </div>
            <div className="flex items-start gap-2">
              <UserCheck className="w-4 h-4 text-[#E3BA54] shrink-0 mt-0.5" />
              <span>Aktivasi akun santri dan wali memerlukan Kode Aktivasi dari pengurus.</span>
            </div>
          </div>
        </div>

        {/* Bottom Governance & Privacy Assurance */}
        <div className="relative z-10 p-6 md:p-6 lg:p-10 border-t border-white/10 bg-[#06211A]/55">
          <div className="flex items-start gap-2.5 text-[11px] lg:text-xs text-[#CBE3D7] leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#E3BA54] shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-white">Lingkungan Simulasi Terproteksi:</span>{' '}
              Seluruh data santri adalah data simulasi fiktif. Verifikasi biometrik wajah
              sungguhan dinonaktifkan hingga persetujuan wali dan audit keamanan tersedia.
            </div>
          </div>
        </div>
      </div>

      {/* Right Authenticated Login & Activation Panel */}
      <div className="flex-1 min-w-0 flex flex-col justify-center px-5 py-8 sm:px-6 md:px-7 lg:px-12 bg-white">
        <div className="w-full max-w-xl mx-auto">
          <div>
            <h2 className="font-display text-xl lg:text-2xl font-bold text-[#0C3B2E]">
              Masuk ke <span className="brand-title">PORTAL AL-HIKAM</span>
            </h2>
            <p className="text-xs lg:text-sm text-[#526B61] mt-1">
              Masuk menggunakan kredensial resmi Anda. Sistem akan mengarahkan otomatis ke portal
              sesuai peran yang ditetapkan administrator.
            </p>
          </div>

          <GeometricDivider className="my-5" />

          {/* Category Tabs (2x2 on Mobile & Tablet, 4-col on Desktop) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 p-1 bg-[#EFF5F2] rounded-lg mb-5">
            {(
              [
                { id: 'staf', label: 'Staf / Pengasuh', icon: UserCog },
                { id: 'santri', label: 'Santri', icon: Users },
                { id: 'wali', label: 'Wali Santri', icon: ShieldCheck },
                { id: 'aktivasi', label: 'Aktivasi Akun', icon: KeyRound },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white text-[#0C3B2E] shadow-xs'
                      : 'text-[#526B61] hover:text-[#0C3B2E]'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#9A721A]' : ''}`} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {externalNotice && (
            <div
              role="alert"
              className="mb-4 p-3.5 rounded-lg bg-[#FEF3C7] border border-[#F59E0B]/40 text-xs text-[#92400E]"
            >
              {externalNotice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]"
            >
              {error}
            </div>
          )}

          {info && (
            <div className="mb-4 p-3.5 rounded-lg bg-[#E5F3EC] border border-[#BBDCC9] text-xs text-[#0C3B2E]">
              {info}
            </div>
          )}

          {/* First-Run Passcode Initialization for Activated Demo Accounts */}
          {passcodeConfigured === false && activeTab !== 'aktivasi' && (
            <form
              onSubmit={handleSetupPasscode}
              className="mb-5 p-4 rounded-lg bg-[#F3FAF6] border border-[#BBDCC9] space-y-3"
            >
              <div className="text-xs text-[#1F352D] leading-relaxed">
                <span className="font-semibold text-[#0C3B2E]">Inisialisasi Lingkungan Simulasi:</span>{' '}
                Kata sandi awal akun aktif belum dikonfigurasi. Tentukan kata sandi awal (minimal 8
                karakter) agar akun aktif simulasi dapat diuji secara aman tanpa sandi bawaan.
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  minLength={8}
                  maxLength={72}
                  required
                  value={newPasscode}
                  onChange={(e) => setNewPasscode(e.target.value)}
                  placeholder="Tentukan kata sandi awal (min. 8 karakter)"
                  className="flex-1 px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  {submitting ? 'Menyimpan...' : 'Aktifkan Sandi'}
                </button>
              </div>
            </form>
          )}

          {/* A. Login Staf (Dewan Pengasuh, Pengurus, Asatidz) */}
          {activeTab === 'staf' && (
            <form onSubmit={handleStafLogin} className="space-y-4">
              <div className="p-3 rounded-lg bg-[#F7FAF8] border border-[#E2ECE7] text-xs text-[#4C635A]">
                Khusus <span className="font-semibold text-[#0C3B2E]">Dewan Pengasuh, Pengurus, dan Asatidz</span>.
                Peran portal ditentukan otomatis oleh administrator berdasarkan ID Pengguna dan Username.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="staf-id"
                    className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                  >
                    ID Pengguna
                  </label>
                  <input
                    id="staf-id"
                    type="text"
                    required
                    value={kodeIdentitas}
                    onChange={(e) => setKodeIdentitas(e.target.value)}
                    placeholder="Contoh: PG-014"
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="staf-username"
                    className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                  >
                    Username
                  </label>
                  <input
                    id="staf-username"
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Contoh: pengurus.keamanan"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="staf-password"
                  className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                >
                  Password
                </label>
                <input
                  id="staf-password"
                  type="password"
                  required
                  value={stafPassword}
                  onChange={(e) => setStafPassword(e.target.value)}
                  placeholder="Masukkan password akun Anda"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || passcodeConfigured !== true}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4 text-[#E3BA54]" />
                <span>{submitting ? 'Memverifikasi...' : 'Masuk Portal Staf'}</span>
              </button>
            </form>
          )}

          {/* B. Login Santri */}
          {activeTab === 'santri' && (
            <form onSubmit={handleSantriLogin} className="space-y-4">
              <div className="p-3 rounded-lg bg-[#F7FAF8] border border-[#E2ECE7] text-xs text-[#4C635A]">
                Login <span className="font-semibold text-[#0C3B2E]">Portal Santri</span> menggunakan
                Nama Lengkap Santri, Nomor Induk Santri (NIS), dan Password Pribadi yang telah
                diaktivasi.
              </div>

              <div>
                <label
                  htmlFor="santri-nama"
                  className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                >
                  Nama Lengkap Santri
                </label>
                <input
                  id="santri-nama"
                  type="text"
                  required
                  value={namaSantri}
                  onChange={(e) => setNamaSantri(e.target.value)}
                  placeholder="Sesuai data resmi pesantren"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="santri-nis"
                    className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                  >
                    NIS (Nomor Induk Santri)
                  </label>
                  <input
                    id="santri-nis"
                    type="text"
                    required
                    value={nisSantri}
                    onChange={(e) => setNisSantri(e.target.value)}
                    placeholder="Contoh: 202401018"
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="santri-password"
                    className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                  >
                    Password Pribadi
                  </label>
                  <input
                    id="santri-password"
                    type="password"
                    required
                    value={santriPassword}
                    onChange={(e) => setSantriPassword(e.target.value)}
                    placeholder="Masukkan password pribadi"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4 text-[#E3BA54]" />
                <span>{submitting ? 'Memverifikasi...' : 'Masuk Portal Santri'}</span>
              </button>
            </form>
          )}

          {/* C. Login Wali Santri */}
          {activeTab === 'wali' && (
            <form onSubmit={handleWaliLogin} className="space-y-4">
              <div className="p-3 rounded-lg bg-[#F7FAF8] border border-[#E2ECE7] text-xs text-[#4C635A]">
                Login <span className="font-semibold text-[#0C3B2E]">Portal Wali Santri</span>{' '}
                memverifikasi tautan resmi wali dengan anak yang tercatat di administrasi pesantren.
                Ayah dan Ibu dapat memiliki akun terpisah untuk anak yang sama.
              </div>

              <div>
                <label
                  htmlFor="wali-nama"
                  className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                >
                  Nama Lengkap Wali
                </label>
                <input
                  id="wali-nama"
                  type="text"
                  required
                  value={namaWali}
                  onChange={(e) => setNamaWali(e.target.value)}
                  placeholder="Nama lengkap wali terdaftar"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="wali-nama-anak"
                    className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                  >
                    Nama Lengkap Anak
                  </label>
                  <input
                    id="wali-nama-anak"
                    type="text"
                    required
                    value={namaAnak}
                    onChange={(e) => setNamaAnak(e.target.value)}
                    placeholder="Nama lengkap santri"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="wali-nis-anak"
                    className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                  >
                    NIS Anak
                  </label>
                  <input
                    id="wali-nis-anak"
                    type="text"
                    required
                    value={nisAnak}
                    onChange={(e) => setNisAnak(e.target.value)}
                    placeholder="Contoh: 202401018"
                    className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="wali-password"
                  className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                >
                  Password Pribadi
                </label>
                <input
                  id="wali-password"
                  type="password"
                  required
                  value={waliPassword}
                  onChange={(e) => setWaliPassword(e.target.value)}
                  placeholder="Masukkan password pribadi wali"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0C3B2E]/25 focus:border-[#0C3B2E]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4 text-[#E3BA54]" />
                <span>{submitting ? 'Memverifikasi...' : 'Masuk Portal Wali Santri'}</span>
              </button>
            </form>
          )}

          {/* D. Aktivasi Pertama Akun Santri / Wali Santri */}
          {activeTab === 'aktivasi' && (
            <form onSubmit={handleActivate} className="space-y-4">
              <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#F59E0B]/30 text-xs text-[#78350F] leading-relaxed">
                <span className="font-semibold">Aktivasi Akun Resmi:</span> Santri dan Wali Santri
                tidak dapat membuat akun hanya dengan nama atau NIS. Masukkan{' '}
                <span className="font-semibold">Kode Aktivasi</span> dari pengurus pesantren untuk
                mengaktifkan akun dan menetapkan password pribadi Anda. Sistem tidak pernah
                menggunakan tanggal lahir sebagai alat login.
              </div>

              <div className="inline-flex p-1 bg-[#EFF5F2] rounded-lg">
                <button
                  type="button"
                  onClick={() => setAktivasiJenis('santri')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                    aktivasiJenis === 'santri'
                      ? 'bg-white text-[#0C3B2E] shadow-xs'
                      : 'text-[#526B61]'
                  }`}
                >
                  Aktivasi Santri
                </button>
                <button
                  type="button"
                  onClick={() => setAktivasiJenis('wali_santri')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                    aktivasiJenis === 'wali_santri'
                      ? 'bg-white text-[#0C3B2E] shadow-xs'
                      : 'text-[#526B61]'
                  }`}
                >
                  Aktivasi Wali Santri
                </button>
              </div>

              {aktivasiJenis === 'santri' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                      Nama Lengkap Santri
                    </label>
                    <input
                      type="text"
                      required
                      value={aktNamaSantri}
                      onChange={(e) => setAktNamaSantri(e.target.value)}
                      placeholder="Nama sesuai catatan pesantren"
                      className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                      NIS Santri
                    </label>
                    <input
                      type="text"
                      required
                      value={aktNisSantri}
                      onChange={(e) => setAktNisSantri(e.target.value)}
                      placeholder="Contoh: 202401024"
                      className="w-full px-3.5 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] bg-white"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                      Nama Lengkap Wali
                    </label>
                    <input
                      type="text"
                      required
                      value={aktNamaWali}
                      onChange={(e) => setAktNamaWali(e.target.value)}
                      placeholder="Nama wali terdaftar di pesantren"
                      className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                        Nama Lengkap Anak
                      </label>
                      <input
                        type="text"
                        required
                        value={aktNamaAnak}
                        onChange={(e) => setAktNamaAnak(e.target.value)}
                        placeholder="Nama lengkap santri"
                        className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                        NIS Anak
                      </label>
                      <input
                        type="text"
                        required
                        value={aktNisAnak}
                        onChange={(e) => setAktNisAnak(e.target.value)}
                        placeholder="Contoh: 202401018"
                        className="w-full px-3.5 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                  Kode Aktivasi dari Pengurus
                </label>
                <input
                  type="text"
                  required
                  value={kodeAktivasi}
                  onChange={(e) => setKodeAktivasi(e.target.value.toUpperCase())}
                  placeholder="Contoh: AKT-SNT-7421"
                  className="w-full px-3.5 py-2 text-sm font-mono uppercase rounded-lg border border-[#CBD7D1] bg-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                    Buat Password Pribadi (Min. 8 Karakter)
                  </label>
                  <input
                    type="password"
                    minLength={8}
                    maxLength={72}
                    required
                    value={passwordBaru}
                    onChange={(e) => setPasswordBaru(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                    Konfirmasi Password Pribadi
                  </label>
                  <input
                    type="password"
                    minLength={8}
                    maxLength={72}
                    required
                    value={konfirmasiPassword}
                    onChange={(e) => setKonfirmasiPassword(e.target.value)}
                    placeholder="Ulangi password pribadi"
                    className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD7D1] bg-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Mengaktifkan Akun...' : 'Aktivasi Akun & Masuk Portal'}
              </button>
            </form>
          )}

          {/* Collapsible Simulation Reference Guide (Identifier Autofill Only — Never Passwords) */}
          <div className="mt-6 pt-4 border-t border-[#E6EEEA]">
            <button
              type="button"
              onClick={() => setShowDemoGuide((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-semibold text-[#0C3B2E] hover:text-[#175B47] cursor-pointer"
            >
              <span>Panduan Identitas Akun Simulasi Pengujian (Tanpa Pilih Peran Bebas)</span>
              {showDemoGuide ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {showDemoGuide && (
              <div className="mt-3 p-3.5 rounded-lg bg-[#F7FAF8] border border-[#DCE5E0] text-[11px] text-[#4C635A] space-y-2.5">
                <div>
                  <div className="font-semibold text-[#0C3B2E] mb-1">
                    Staf (Dewan Pengasuh / Pengurus / Asatidz) — klik untuk isi ID & Username:
                  </div>
                  <div className="space-y-1">
                    {DEMO_REFERENCE_STAFF.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab('staf');
                          setKodeIdentitas(item.id);
                          setUsername(item.username);
                          setError(null);
                        }}
                        className="w-full text-left px-2 py-1 rounded hover:bg-[#E7F3EC] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span>
                          <span className="font-semibold text-[#14241E]">{item.role}</span> ·{' '}
                          {item.nama}
                        </span>
                        <span className="font-mono text-[#0C3B2E] shrink-0">
                          {item.id} / {item.username}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-[#E3ECE7]">
                  <div className="font-semibold text-[#0C3B2E] mb-1">
                    Akun Santri & Wali Aktif (menggunakan sandi awal portal):
                  </div>
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('santri');
                        setNamaSantri('Muhammad Farhan Al-Ayyubi');
                        setNisSantri('202401018');
                        setError(null);
                      }}
                      className="w-full text-left px-2 py-1 rounded hover:bg-[#E7F3EC] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span>Santri: Muhammad Farhan Al-Ayyubi</span>
                      <span className="font-mono text-[#0C3B2E]">NIS 202401018</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('wali');
                        setNamaWali('Bapak Ir. H. Bambang Hidayat');
                        setNamaAnak('Muhammad Farhan Al-Ayyubi');
                        setNisAnak('202401018');
                        setError(null);
                      }}
                      className="w-full text-left px-2 py-1 rounded hover:bg-[#E7F3EC] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span>Wali (Ayah): Bapak Ir. H. Bambang Hidayat</span>
                      <span className="font-mono text-[#0C3B2E]">Anak NIS 202401018</span>
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-[#E3ECE7]">
                  <div className="font-semibold text-[#9A721A] mb-1">
                    Uji Alur Aktivasi Pertama (Kode Aktivasi Pengurus):
                  </div>
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('aktivasi');
                        setAktivasiJenis('santri');
                        setAktNamaSantri('Ahmad Zaki Pratama');
                        setAktNisSantri('202401024');
                        setKodeAktivasi('AKT-SNT-7421');
                        setError(null);
                      }}
                      className="w-full text-left px-2 py-1 rounded hover:bg-[#FEF3C7]/60 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span>Santri Baru: Ahmad Zaki Pratama (202401024)</span>
                      <span className="font-mono text-[#9A721A]">AKT-SNT-7421</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('aktivasi');
                        setAktivasiJenis('wali_santri');
                        setAktNamaWali('Ibu Dra. Hj. Rahmawati Hidayat');
                        setAktNamaAnak('Muhammad Farhan Al-Ayyubi');
                        setAktNisAnak('202401018');
                        setKodeAktivasi('AKT-WLI-8932');
                        setError(null);
                      }}
                      className="w-full text-left px-2 py-1 rounded hover:bg-[#FEF3C7]/60 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span>Wali (Ibu): Ibu Dra. Hj. Rahmawati Hidayat</span>
                      <span className="font-mono text-[#9A721A]">AKT-WLI-8932</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}