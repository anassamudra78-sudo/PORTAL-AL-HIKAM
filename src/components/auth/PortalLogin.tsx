import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  GraduationCap,
  Hash,
  KeyRound,
  Lock,
  Phone,
  RefreshCw,
  ShieldCheck,
  User,
  UserCheck,
  UserCog,
  UserPlus,
} from 'lucide-react';
import type { UserAccount } from '../../shared/types';
import { PENGURUS_BIDANG_OPTIONS } from '../../shared/types';
import {
  activateAccount,
  apiRegisterWali,
  apiRequest,
  completeSantriOnboarding,
  completeStaffOnboarding,
  fetchSantriOnboardingOptions,
  fetchStaffOnboardingOptions,
  loginSantri,
  loginStaf,
  loginWali,
  previewStaffOnboarding,
  verifySantriOnboarding,
  type SantriOnboardingOptionsResponse,
  type SantriOnboardingVerifyResponse,
  type StaffOnboardingOptionsResponse,
  type StaffOnboardingPreviewResponse,
} from '../../lib/api';

const COURTYARD_IMG = '/src/assets/images/pesantren_courtyard_1796092530087.jpg';

type LoginTab = 'santri' | 'wali' | 'staf' | 'aktivasi';
type SantriAuthMode = 'masuk' | 'buat_akun';
type WaliAuthMode = 'masuk' | 'buat_akun';
type StafAuthMode = 'masuk' | 'aktivasi_staf';

function computeWaliUsernamePreview(fullName: string, nisAnak: string): string {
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
  const tokens = fullName
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
    .filter((t) => Boolean(t) && !honorifics.has(t));
  const cleanNis = nisAnak.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const nisTail = cleanNis.slice(-3) || '001';
  if (tokens.length >= 2) return `${tokens[0]}.${tokens[1]}`;
  if (tokens.length === 1) return `${tokens[0]}.${nisTail}`;
  return '';
}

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
  const [activeTab, setActiveTab] = useState<LoginTab>('santri');
  const [santriMode, setSantriMode] = useState<SantriAuthMode>('masuk');
  const [waliMode, setWaliMode] = useState<WaliAuthMode>('masuk');
  const [stafMode, setStafMode] = useState<StafAuthMode>('masuk');
  const [passcodeConfigured, setPasscodeConfigured] = useState<boolean | null>(null);
  const [newPasscode, setNewPasscode] = useState('');

  // Staf fields (Dewan Pengasuh / Pengurus / Asatidz)
  const [kodeIdentitas, setKodeIdentitas] = useState('');
  const [username, setUsername] = useState('');
  const [stafPassword, setStafPassword] = useState('');

  // Staf self-activation fields
  const [staffOptions, setStaffOptions] = useState<StaffOnboardingOptionsResponse | null>(null);
  const [loadingStaffOptions, setLoadingStaffOptions] = useState(false);
  const [staffRanah, setStaffRanah] = useState<'dewan_pengasuh' | 'pengurus' | 'asatidz'>(
    'pengurus'
  );
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [staffPreview, setStaffPreview] = useState<StaffOnboardingPreviewResponse | null>(null);
  const [loadingStaffPreview, setLoadingStaffPreview] = useState(false);
  const [staffBidangChoice, setStaffBidangChoice] = useState<string>(PENGURUS_BIDANG_OPTIONS[0]);
  const [staffBidangManual, setStaffBidangManual] = useState('');
  const [staffNewPass, setStaffNewPass] = useState('');
  const [staffConfirmPass, setStaffConfirmPass] = useState('');
  const [showStaffPass1, setShowStaffPass1] = useState(false);
  const [showStaffPass2, setShowStaffPass2] = useState(false);
  const [copiedStaffUser, setCopiedStaffUser] = useState(false);

  // Santri login fields
  const [santriIdentifier, setSantriIdentifier] = useState('');
  const [santriPassword, setSantriPassword] = useState('');
  const [showSantriLoginPass, setShowSantriLoginPass] = useState(false);

  // Santri self-onboarding fields
  const [onboardingOptions, setOnboardingOptions] =
    useState<SantriOnboardingOptionsResponse | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [selectedDaerahId, setSelectedDaerahId] = useState('');
  const [selectedKamarId, setSelectedKamarId] = useState('');
  const [selectedSantriId, setSelectedSantriId] = useState('');
  const [onboardingNis, setOnboardingNis] = useState('');
  const [verifiedSantri, setVerifiedSantri] =
    useState<SantriOnboardingVerifyResponse | null>(null);
  const [copiedUsername, setCopiedUsername] = useState(false);
  const [onboardingPass, setOnboardingPass] = useState('');
  const [onboardingConfirmPass, setOnboardingConfirmPass] = useState('');
  const [showOnboardingPass1, setShowOnboardingPass1] = useState(false);
  const [showOnboardingPass2, setShowOnboardingPass2] = useState(false);

  // Wali Santri fields (Masuk 2 field & Buat Akun Wali)
  const [waliIdentifier, setWaliIdentifier] = useState('');
  const [waliPassword, setWaliPassword] = useState('');
  const [showWaliLoginPass, setShowWaliLoginPass] = useState(false);

  const [regWaliNisAnak, setRegWaliNisAnak] = useState('');
  const [regWaliNamaAnak, setRegWaliNamaAnak] = useState('');
  const [regWaliNama, setRegWaliNama] = useState('');
  const [regWaliNoWa, setRegWaliNoWa] = useState('');
  const [regWaliPass, setRegWaliPass] = useState('');
  const [regWaliConfirmPass, setRegWaliConfirmPass] = useState('');
  const [showRegWaliPass1, setShowRegWaliPass1] = useState(false);
  const [showRegWaliPass2, setShowRegWaliPass2] = useState(false);
  const [copiedWaliUser, setCopiedWaliUser] = useState(false);

  // Aktivasi Akun Pertama (Cadangan dengan Kode Pengurus)
  const [aktivasiJenis, setAktivasiJenis] = useState<'santri' | 'wali_santri'>('santri');
  const [aktNamaSantri, setAktNamaSantri] = useState('');
  const [aktNisSantri, setAktNisSantri] = useState('');
  const [aktNamaWali, setAktNamaWali] = useState('');
  const [aktNamaAnak, setAktNamaAnak] = useState('');
  const [aktNisAnak, setAktNisAnak] = useState('');
  const [kodeAktivasi, setKodeAktivasi] = useState('');
  const [passwordBaru, setPasswordBaru] = useState('');
  const [konfirmasiPassword, setKonfirmasiPassword] = useState('');

  const [showDemoGuide, setShowDemoGuide] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    apiRequest<{ passcodeConfigured: boolean }>('/api/auth/config')
      .then((res) => setPasscodeConfigured(res.passcodeConfigured))
      .catch(() => setPasscodeConfigured(false));
  }, []);

  const loadOnboardingOptions = async () => {
    setLoadingOptions(true);
    setError(null);
    try {
      const data = await fetchSantriOnboardingOptions();
      setOnboardingOptions(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal memuat daftar asrama dan kamar santri.'
      );
    } finally {
      setLoadingOptions(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'santri' && santriMode === 'buat_akun' && !onboardingOptions && !loadingOptions) {
      void loadOnboardingOptions();
    }
  }, [activeTab, santriMode, onboardingOptions, loadingOptions]);

  const loadStaffOptions = async () => {
    setLoadingStaffOptions(true);
    setError(null);
    try {
      const data = await fetchStaffOnboardingOptions();
      setStaffOptions(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal memuat daftar SDM pesantren yang belum memiliki akun.'
      );
    } finally {
      setLoadingStaffOptions(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'staf' && stafMode === 'aktivasi_staf' && !staffOptions && !loadingStaffOptions) {
      void loadStaffOptions();
    }
  }, [activeTab, stafMode, staffOptions, loadingStaffOptions]);

  const filteredStaffOptions = useMemo(() => {
    if (!staffOptions) return [];
    return staffOptions.staf.filter((st) => st.ranah === staffRanah);
  }, [staffOptions, staffRanah]);

  const handleSelectStaffOption = async (staffId: string) => {
    setSelectedStaffId(staffId);
    setStaffPreview(null);
    setCopiedStaffUser(false);
    setError(null);
    if (!staffId) return;

    setLoadingStaffPreview(true);
    try {
      const res = await previewStaffOnboarding(staffId, staffRanah);
      setStaffPreview(res);
      if (staffRanah === 'pengurus') {
        const defaultBidang = res.staff.bidangPengurus || '';
        const matchedStandard = (PENGURUS_BIDANG_OPTIONS as readonly string[]).find(
          (opt) => opt.toLowerCase() === defaultBidang.toLowerCase()
        );
        if (matchedStandard) {
          setStaffBidangChoice(matchedStandard);
          setStaffBidangManual('');
        } else if (defaultBidang) {
          setStaffBidangChoice('LAINNYA');
          setStaffBidangManual(defaultBidang);
        } else {
          setStaffBidangChoice(PENGURUS_BIDANG_OPTIONS[0]);
          setStaffBidangManual('');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat profil SDM terpilih.');
    } finally {
      setLoadingStaffPreview(false);
    }
  };

  const filteredKamarList = useMemo(() => {
    if (!onboardingOptions || !selectedDaerahId) return [];
    return onboardingOptions.kamar.filter((k) => k.daerahId === selectedDaerahId);
  }, [onboardingOptions, selectedDaerahId]);

  const filteredSantriList = useMemo(() => {
    if (!onboardingOptions || !selectedKamarId) return [];
    const selectedDaerah = onboardingOptions.daerah.find((d) => d.id === selectedDaerahId);
    const selectedKamar = onboardingOptions.kamar.find((k) => k.id === selectedKamarId);
    return onboardingOptions.santri.filter((s) => {
      if (s.kamarId && s.kamarId === selectedKamarId) return true;
      if (
        selectedDaerah &&
        selectedKamar &&
        s.asrama.trim().toLowerCase() === selectedDaerah.namaDaerah.trim().toLowerCase() &&
        s.kamar.trim().toLowerCase() === selectedKamar.namaKamar.trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    });
  }, [onboardingOptions, selectedDaerahId, selectedKamarId]);

  const switchTab = (tab: LoginTab) => {
    setActiveTab(tab);
    setError(null);
    setInfo(null);
    onClearNotice?.();
  };

  const switchSantriMode = (mode: SantriAuthMode) => {
    setSantriMode(mode);
    setError(null);
    setInfo(null);
    onClearNotice?.();
  };

  const switchStafMode = (mode: StafAuthMode) => {
    setStafMode(mode);
    setError(null);
    setInfo(null);
    onClearNotice?.();
  };

  const switchWaliMode = (mode: WaliAuthMode) => {
    if (mode === 'buat_akun' && /^\d{4,}$/.test(waliIdentifier.trim()) && !regWaliNisAnak.trim()) {
      setRegWaliNisAnak(waliIdentifier.trim());
    }
    setWaliMode(mode);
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

  const handleCompleteStaffActivation = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!selectedStaffId || !staffPreview) {
      setError('Pilih ranah dan nama staf yang terdaftar terlebih dahulu.');
      return;
    }
    const resolvedBidang =
      staffRanah === 'pengurus'
        ? staffBidangChoice === 'LAINNYA'
          ? staffBidangManual.trim()
          : staffBidangChoice
        : undefined;

    if (staffRanah === 'pengurus' && (!resolvedBidang || resolvedBidang.length < 2)) {
      setError('Mohon pilih atau tulis Bidang Kepengurusan terlebih dahulu.');
      return;
    }
    if (staffNewPass.length < 8) {
      setError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (staffNewPass !== staffConfirmPass) {
      setError('Konfirmasi kata sandi belum cocok.');
      return;
    }

    setSubmitting(true);
    try {
      const user = await completeStaffOnboarding({
        staffId: selectedStaffId,
        ranah: staffRanah,
        bidangPengurus: resolvedBidang,
        passwordBaru: staffNewPass,
      });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengaktifkan akun staf.');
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
      const user = await loginSantri(santriIdentifier, santriPassword);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autentikasi santri gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!selectedSantriId || !onboardingNis.trim()) {
      setError('Pilih asrama, kamar, nama santri, dan ketik NIS untuk verifikasi.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await verifySantriOnboarding(selectedSantriId, onboardingNis.trim());
      setVerifiedSantri(res);
      setCopiedUsername(false);
      setOnboardingPass('');
      setOnboardingConfirmPass('');
      setInfo(
        `Identitas santri atas nama ${res.santri.nama} terverifikasi. Silakan buat kata sandi pribadi Anda.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verifikasi identitas santri gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifiedSantri) return;
    setError(null);
    setInfo(null);

    if (onboardingPass.length < 8) {
      setError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (onboardingPass !== onboardingConfirmPass) {
      setError('Konfirmasi kata sandi belum cocok.');
      return;
    }

    setSubmitting(true);
    try {
      const user = await completeSantriOnboarding(
        verifiedSantri.santri.id,
        onboardingNis.trim(),
        onboardingPass
      );
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat akun santri.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyUsername = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedUsername(true);
      window.setTimeout(() => setCopiedUsername(false), 2000);
    } catch {
      setCopiedUsername(false);
    }
  };

  const handleWaliLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      const user = await loginWali(waliIdentifier, waliPassword);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autentikasi wali santri gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterWali = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (!regWaliNisAnak.trim() || !regWaliNamaAnak.trim() || !regWaliNama.trim()) {
      setError('NIS anak, nama lengkap anak, dan nama lengkap wali wajib diisi.');
      return;
    }
    if (regWaliPass.length < 8) {
      setError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (regWaliPass !== regWaliConfirmPass) {
      setError('Konfirmasi kata sandi belum cocok.');
      return;
    }

    setSubmitting(true);
    try {
      const user = await apiRegisterWali({
        nis: regWaliNisAnak.trim(),
        namaSantri: regWaliNamaAnak.trim(),
        namaWali: regWaliNama.trim(),
        noWaWali: regWaliNoWa.trim() || undefined,
        password: regWaliPass,
      });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Aktivasi akun wali gagal.');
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

  const passwordsEntered = onboardingPass.length > 0 || onboardingConfirmPass.length > 0;
  const passwordsMatch =
    onboardingPass.length >= 8 && onboardingPass === onboardingConfirmPass;

  const inputClass =
    'w-full min-h-[46px] px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 bg-[#F8FAF9] text-[#14241E] focus:bg-white focus:outline-none focus:border-[#0B3D2E] focus:ring-2 focus:ring-[#0B3D2E]/15 transition-colors';
  const inputIconClass =
    'w-full min-h-[46px] pl-10 pr-3.5 py-2.5 text-sm rounded-xl border border-slate-200 bg-[#F8FAF9] text-[#14241E] focus:bg-white focus:outline-none focus:border-[#0B3D2E] focus:ring-2 focus:ring-[#0B3D2E]/15 transition-colors';
  const primaryButtonClass =
    'w-full min-h-[46px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#0B3D2E] to-[#14533E] hover:from-[#0E4A38] hover:to-[#18634B] text-white text-sm font-semibold shadow-lg shadow-emerald-950/20 transition-all cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2';

  const staffPasswordsMatch =
    staffNewPass.length >= 8 && staffNewPass === staffConfirmPass;

  const waliUsernamePreview = useMemo(
    () => computeWaliUsernamePreview(regWaliNama, regWaliNisAnak),
    [regWaliNama, regWaliNisAnak]
  );
  const waliPasswordsMatch =
    regWaliPass.length >= 8 && regWaliPass === regWaliConfirmPass;

  return (
    <div className="relative min-h-dvh bg-[#EEF3F0] flex flex-col md:items-center md:justify-center md:p-6 lg:p-10 overflow-y-auto overflow-x-hidden">
      <div
        className="hidden md:block islamic-geo-light fixed inset-0 pointer-events-none opacity-80"
        aria-hidden="true"
      />

      {/* Mobile Curved Header (< 768px) */}
      <div className="md:hidden shrink-0 relative overflow-hidden bg-gradient-to-br from-[#07291E] via-[#0B3D2E] to-[#155742] text-white pt-8 pb-14 px-5 rounded-b-[2.25rem] border-b-2 border-[#D4AF37]/60 shadow-lg">
        <div className="islamic-geo-dark absolute inset-0 opacity-65" aria-hidden="true" />
        <div
          className="absolute -bottom-12 inset-x-8 h-24 rounded-full bg-white/10 blur-2xl pointer-events-none"
          aria-hidden="true"
        />
        <div
          className="absolute top-6 left-1/2 -translate-x-1/2 w-44 h-44 rounded-full bg-[#D4AF37]/20 blur-3xl pointer-events-none"
          aria-hidden="true"
        />
        <div className="relative z-10 flex flex-col items-center text-center">
          <div className="w-20 h-20 rounded-full bg-white/15 backdrop-blur-md ring-2 ring-[#D4AF37]/80 shadow-lg flex items-center justify-center p-2.5">
            <img
              src="/LOGO AL HIKAM.png"
              alt="Logo Pondok Pesantren Al-Hikam Kemayoran"
              className="w-full h-full object-contain drop-shadow-sm"
            />
          </div>
          <h1 className="mt-3.5 font-sans font-extrabold tracking-wide text-white text-2xl sm:text-3xl leading-tight">
            PORTAL AL-HIKAM
          </h1>
          <p className="mt-1 text-xs font-medium text-[#E8C55A]">
            Pondok Pesantren Al-Hikam Kemayoran
          </p>
        </div>
      </div>

      {/* Centered Split Card on Desktop/Tablet (>= 768px) & Floating Card Container on Mobile (< 768px) */}
      <div className="relative z-10 w-full md:max-w-4xl md:grid md:grid-cols-12 md:rounded-3xl md:overflow-hidden md:shadow-2xl md:bg-white md:border md:border-emerald-950/10">
        {/* Desktop/Tablet Identity Panel (>= 768px) */}
        <div className="hidden md:flex md:col-span-5 relative bg-gradient-to-br from-[#07291E] via-[#0B3D2E] to-[#155742] text-white flex-col justify-between p-8 overflow-hidden">
          {!imgFailed && (
            <img
              src={COURTYARD_IMG}
              alt="Halaman kompleks Pondok Pesantren Al-Hikam Kemayoran"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover opacity-20"
            />
          )}
          <div
            className="absolute inset-0 bg-gradient-to-b from-[#07291E]/85 via-[#0B3D2E]/88 to-[#07291E]/95"
            aria-hidden="true"
          />
          <div className="islamic-geo-dark absolute inset-0 opacity-65" aria-hidden="true" />
          <div
            className="absolute top-12 left-1/2 -translate-x-1/2 w-56 h-56 rounded-full bg-[#D4AF37]/15 blur-3xl pointer-events-none"
            aria-hidden="true"
          />

          <div className="relative z-10 flex flex-col items-start">
            <div className="w-20 h-20 rounded-full bg-white/15 backdrop-blur-md ring-2 ring-[#D4AF37]/80 shadow-lg flex items-center justify-center p-2.5">
              <img
                src="/LOGO AL HIKAM.png"
                alt="Logo Pondok Pesantren Al-Hikam Kemayoran"
                className="w-full h-full object-contain drop-shadow-sm"
              />
            </div>

            <h1 className="mt-5 font-sans font-extrabold tracking-wide text-white text-2xl sm:text-3xl leading-tight">
              PORTAL AL-HIKAM
            </h1>
            <p className="mt-1.5 text-sm font-medium text-[#E8C55A] leading-snug">
              Pondok Pesantren Al-Hikam Kemayoran
            </p>
          </div>

          <div className="relative z-10 space-y-3 pt-6 border-t border-white/15">
            <div className="flex items-center gap-3 text-xs text-emerald-50/95">
              <div className="w-8 h-8 rounded-lg bg-white/10 ring-1 ring-[#D4AF37]/35 flex items-center justify-center shrink-0">
                <GraduationCap className="w-4 h-4 text-[#E8C55A]" />
              </div>
              <span className="leading-snug font-medium">
                Akademik, Tahfidz &amp; Absensi Terpadu
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs text-emerald-50/95">
              <div className="w-8 h-8 rounded-lg bg-white/10 ring-1 ring-[#D4AF37]/35 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4 text-[#E8C55A]" />
              </div>
              <span className="leading-snug font-medium">
                Perizinan Gerbang &amp; Layanan Wali Real-Time
              </span>
            </div>
          </div>
        </div>

        {/* Floating White Card (Mobile) / Clean Right Form Panel (Desktop) */}
        <div className="md:col-span-7 bg-white rounded-3xl shadow-xl -mt-8 mx-4 mb-8 p-5 sm:p-6 md:mt-0 md:mx-0 md:mb-0 md:rounded-none md:shadow-none md:p-8 lg:p-9 relative z-10 border border-emerald-950/10 md:border-none">
          {/* 1. Segmented Control 3 Ranah dalam 1 Baris */}
          <div
            className="grid grid-cols-3 gap-1.5 p-1.5 bg-[#F1F5F3] rounded-2xl mb-5"
            role="tablist"
            aria-label="Pilih Ranah Masuk Portal"
          >
            {(
              [
                { id: 'santri', label: 'Santri', icon: GraduationCap },
                { id: 'wali', label: 'Wali', icon: ShieldCheck },
                { id: 'staf', label: 'Staf', icon: UserCog },
              ] as const
            ).map((ranah) => {
              const Icon = ranah.icon;
              const active = activeTab === ranah.id;
              return (
                <button
                  key={ranah.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => switchTab(ranah.id)}
                  className={`min-h-[44px] px-2 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#0B3D2E] text-white shadow-sm'
                      : 'text-[#4F685E] hover:text-[#0B3D2E]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-[#E8C55A]' : 'text-[#526B61]'}`}
                  />
                  <span>{ranah.label}</span>
                </button>
              );
            })}
          </div>

          {externalNotice && (
            <div
              role="alert"
              className="mb-4 p-3.5 rounded-xl bg-[#FEF3C7] border border-[#F59E0B]/40 text-xs text-[#92400E]"
            >
              {externalNotice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]"
            >
              {error}
            </div>
          )}

          {info && (
            <div className="mb-4 p-3.5 rounded-xl bg-[#E5F3EC] border border-[#BBDCC9] text-xs text-[#0C3B2E]">
              {info}
            </div>
          )}

          {/* A. Ranah Santri: Masuk & Buat Akun Mandiri */}
          {activeTab === 'santri' && (
            <div className="space-y-4">
              {santriMode === 'masuk' && (
                <form onSubmit={handleSantriLogin} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="santri-identifier"
                      className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                    >
                      Username atau NIS
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                        <User className="w-4 h-4" />
                      </span>
                      <input
                        id="santri-identifier"
                        type="text"
                        required
                        value={santriIdentifier}
                        onChange={(e) => setSantriIdentifier(e.target.value)}
                        placeholder="Contoh: farhan.alayyubi / 202401018"
                        className={`${inputIconClass} font-mono`}
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="santri-password"
                      className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                    >
                      Kata Sandi
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                        <Lock className="w-4 h-4" />
                      </span>
                      <input
                        id="santri-password"
                        type={showSantriLoginPass ? 'text' : 'password'}
                        required
                        value={santriPassword}
                        onChange={(e) => setSantriPassword(e.target.value)}
                        placeholder="Masukkan kata sandi"
                        className="w-full min-h-[46px] pl-10 pr-11 py-2.5 text-sm rounded-xl border border-slate-200 bg-[#F8FAF9] text-[#14241E] focus:bg-white focus:outline-none focus:border-[#0B3D2E] focus:ring-2 focus:ring-[#0B3D2E]/15 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSantriLoginPass((v) => !v)}
                        aria-label={
                          showSantriLoginPass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'
                        }
                        className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-[#526B61] hover:text-[#0B3D2E] cursor-pointer"
                      >
                        {showSantriLoginPass ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className={primaryButtonClass}
                  >
                    <KeyRound className="w-4 h-4 text-[#E8C55A]" />
                    <span>{submitting ? 'Memverifikasi...' : 'Masuk Portal'}</span>
                  </button>

                  <div className="pt-1 text-center text-xs text-slate-600">
                    Santri baru belum punya akun?{' '}
                    <button
                      type="button"
                      onClick={() => switchSantriMode('buat_akun')}
                      className="font-bold text-[#0B3D2E] hover:text-[#155742] hover:underline cursor-pointer"
                    >
                      Buat Akun Mandiri →
                    </button>
                  </div>
                </form>
              )}

              {santriMode === 'buat_akun' && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => switchSantriMode('masuk')}
                      className="inline-flex items-center gap-1.5 font-semibold text-[#0B3D2E] hover:underline cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Sudah punya akun? Masuk di sini</span>
                    </button>
                  </div>

                  {/* Compact Stepper 1 · 2 */}
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8FAF9] border border-slate-200">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs ${
                          !verifiedSantri
                            ? 'bg-[#0B3D2E] text-white'
                            : 'bg-[#E5F3EC] text-[#0B3D2E]'
                        }`}
                      >
                        1
                      </span>
                      <span
                        className={`font-semibold ${
                          !verifiedSantri ? 'text-[#0B3D2E]' : 'text-[#526B61]'
                        }`}
                      >
                        Verifikasi
                      </span>
                      <span className="text-[#9BB0A7] font-bold">·</span>
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs ${
                          verifiedSantri
                            ? 'bg-[#0B3D2E] text-white'
                            : 'bg-[#E6ECE9] text-[#526B61]'
                        }`}
                      >
                        2
                      </span>
                      <span
                        className={`font-semibold ${
                          verifiedSantri ? 'text-[#0B3D2E]' : 'text-[#526B61]'
                        }`}
                      >
                        Buat Sandi
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadOnboardingOptions()}
                      disabled={loadingOptions}
                      title="Muat ulang daftar asrama & santri"
                      className="shrink-0 min-w-[36px] min-h-[36px] p-1.5 rounded-xl border border-slate-200 bg-white text-[#0B3D2E] hover:bg-[#EFF5F2] cursor-pointer disabled:opacity-50 flex items-center justify-center"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingOptions ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  {/* Step 1: Pilih Daerah -> Kamar -> Nama Santri -> Verifikasi NIS */}
                  {!verifiedSantri ? (
                    <form onSubmit={handleVerifyOnboarding} className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="onb-daerah"
                            className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                          >
                            Daerah / Asrama
                          </label>
                          <select
                            id="onb-daerah"
                            required
                            disabled={loadingOptions}
                            value={selectedDaerahId}
                            onChange={(e) => {
                              setSelectedDaerahId(e.target.value);
                              setSelectedKamarId('');
                              setSelectedSantriId('');
                              setVerifiedSantri(null);
                              setError(null);
                            }}
                            className={inputClass}
                          >
                            <option value="">
                              {loadingOptions ? 'Memuat asrama...' : '-- Pilih Asrama --'}
                            </option>
                            {(onboardingOptions?.daerah ?? []).map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.namaDaerah} ({d.komplek})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="onb-kamar"
                            className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                          >
                            Kamar
                          </label>
                          <select
                            id="onb-kamar"
                            required
                            disabled={!selectedDaerahId || loadingOptions}
                            value={selectedKamarId}
                            onChange={(e) => {
                              setSelectedKamarId(e.target.value);
                              setSelectedSantriId('');
                              setVerifiedSantri(null);
                              setError(null);
                            }}
                            className={`${inputClass} disabled:bg-slate-100 disabled:text-slate-400`}
                          >
                            <option value="">
                              {selectedDaerahId ? '-- Pilih Kamar --' : '-- Pilih Asrama --'}
                            </option>
                            {filteredKamarList.map((k) => (
                              <option key={k.id} value={k.id}>
                                Kamar {k.namaKamar}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="onb-santri"
                            className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                          >
                            Nama Santri
                          </label>
                          <select
                            id="onb-santri"
                            required
                            disabled={!selectedKamarId}
                            value={selectedSantriId}
                            onChange={(e) => {
                              setSelectedSantriId(e.target.value);
                              setVerifiedSantri(null);
                              setError(null);
                            }}
                            className={`${inputClass} disabled:bg-slate-100 disabled:text-slate-400`}
                          >
                            <option value="">
                              {!selectedKamarId
                                ? '-- Pilih Kamar --'
                                : filteredSantriList.length === 0
                                  ? 'Tidak ada santri baru'
                                  : '-- Pilih Nama --'}
                            </option>
                            {filteredSantriList.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.nama} ({s.jenjang})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="onb-nis"
                            className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                          >
                            NIS Santri
                          </label>
                          <div className="relative">
                            <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                              <Hash className="w-4 h-4" />
                            </span>
                            <input
                              id="onb-nis"
                              type="text"
                              required
                              value={onboardingNis}
                              onChange={(e) => setOnboardingNis(e.target.value)}
                              placeholder="Contoh: 202401024"
                              className={`${inputIconClass} font-mono`}
                            />
                          </div>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={submitting || !selectedSantriId || !onboardingNis.trim()}
                        className={primaryButtonClass}
                      >
                        <UserCheck className="w-4 h-4 text-[#E8C55A]" />
                        <span>{submitting ? 'Memverifikasi NIS...' : 'Lanjut Verifikasi'}</span>
                      </button>
                    </form>
                  ) : (
                    /* Step 2: Username Otomatis 2 Kata & Buat Sandi */
                    <form onSubmit={handleCompleteOnboarding} className="space-y-3.5">
                      <div className="p-3.5 rounded-xl bg-[#F3FAF6] border border-[#BBDCC9] space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#0B3D2E]">
                              Terverifikasi · {verifiedSantri.santri.asrama} Kamar{' '}
                              {verifiedSantri.santri.kamar}
                            </div>
                            <div className="font-display text-base font-bold text-[#0B3D2E] mt-0.5 truncate">
                              {verifiedSantri.santri.nama}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setVerifiedSantri(null);
                              setOnboardingPass('');
                              setOnboardingConfirmPass('');
                              setError(null);
                              setInfo(null);
                            }}
                            className="text-xs font-semibold text-[#526B61] hover:text-[#0B3D2E] underline cursor-pointer shrink-0 min-h-[32px]"
                          >
                            Ganti
                          </button>
                        </div>

                        <div className="p-2.5 rounded-xl bg-white border border-[#BBDCC9] flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-[#597067]">
                              Username 2 Kata Anda:
                            </div>
                            <div className="font-mono text-sm font-bold text-[#0B3D2E] truncate">
                              {verifiedSantri.suggestedUsername}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopyUsername(verifiedSantri.suggestedUsername)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200 bg-[#F8FAF9] hover:bg-[#EFF5F2] text-xs font-semibold text-[#0B3D2E] cursor-pointer shrink-0"
                          >
                            {copiedUsername ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-[#15803D]" />
                                <span>Tersalin</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Salin</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="onb-pass1"
                            className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                          >
                            Buat Kata Sandi (Min. 8)
                          </label>
                          <div className="relative">
                            <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                              <Lock className="w-4 h-4" />
                            </span>
                            <input
                              id="onb-pass1"
                              type={showOnboardingPass1 ? 'text' : 'password'}
                              minLength={8}
                              maxLength={72}
                              required
                              value={onboardingPass}
                              onChange={(e) => setOnboardingPass(e.target.value)}
                              placeholder="Minimal 8 karakter"
                              className="w-full min-h-[46px] pl-10 pr-11 py-2 text-sm rounded-xl border border-slate-200 bg-[#F8FAF9] text-[#14241E] focus:bg-white focus:outline-none focus:border-[#0B3D2E] focus:ring-2 focus:ring-[#0B3D2E]/15 transition-colors"
                            />
                            <button
                              type="button"
                              onClick={() => setShowOnboardingPass1((v) => !v)}
                              aria-label={
                                showOnboardingPass1 ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'
                              }
                              className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-[#526B61] hover:text-[#0B3D2E] cursor-pointer"
                            >
                              {showOnboardingPass1 ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="onb-pass2"
                            className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                          >
                            Ulangi Kata Sandi
                          </label>
                          <div className="relative">
                            <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                              <Lock className="w-4 h-4" />
                            </span>
                            <input
                              id="onb-pass2"
                              type={showOnboardingPass2 ? 'text' : 'password'}
                              minLength={8}
                              maxLength={72}
                              required
                              value={onboardingConfirmPass}
                              onChange={(e) => setOnboardingConfirmPass(e.target.value)}
                              placeholder="Ulangi kata sandi"
                              className="w-full min-h-[46px] pl-10 pr-11 py-2 text-sm rounded-xl border border-slate-200 bg-[#F8FAF9] text-[#14241E] focus:bg-white focus:outline-none focus:border-[#0B3D2E] focus:ring-2 focus:ring-[#0B3D2E]/15 transition-colors"
                            />
                            <button
                              type="button"
                              onClick={() => setShowOnboardingPass2((v) => !v)}
                              aria-label={
                                showOnboardingPass2
                                  ? 'Sembunyikan konfirmasi kata sandi'
                                  : 'Lihat konfirmasi kata sandi'
                              }
                              className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-[#526B61] hover:text-[#0B3D2E] cursor-pointer"
                            >
                              {showOnboardingPass2 ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>

                      {passwordsEntered && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-xl bg-[#F8FAF9] border border-slate-200">
                          <span
                            className={
                              onboardingPass.length >= 8
                                ? 'text-[#15803D] font-medium'
                                : 'text-[#92400E]'
                            }
                          >
                            {onboardingPass.length >= 8
                              ? 'Minimal 8 karakter terpenuhi'
                              : `Panjang ${onboardingPass.length}/8 karakter`}
                          </span>
                          {onboardingConfirmPass.length > 0 && (
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                passwordsMatch ? 'text-[#15803D]' : 'text-[#B91C1C]'
                              }`}
                            >
                              {passwordsMatch && <CheckCircle2 className="w-3.5 h-3.5" />}
                              <span>
                                {onboardingPass === onboardingConfirmPass
                                  ? 'Sandi cocok'
                                  : 'Belum cocok'}
                              </span>
                            </span>
                          )}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={submitting || !passwordsMatch}
                        className={primaryButtonClass}
                      >
                        <UserPlus className="w-4 h-4 text-[#E8C55A]" />
                        <span>
                          {submitting ? 'Membuat Akun...' : 'Buat Akun & Masuk Portal'}
                        </span>
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {/* B. Login Staf & Aktivasi Mandiri Staf (Dewan Pengasuh, Pengurus, Asatidz) */}
          {activeTab === 'staf' && stafMode === 'masuk' && (
            <div className="space-y-4">
              <form onSubmit={handleStafLogin} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="staf-id"
                      className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                    >
                      ID Pengguna
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                        <BadgeCheck className="w-4 h-4" />
                      </span>
                      <input
                        id="staf-id"
                        type="text"
                        required
                        value={kodeIdentitas}
                        onChange={(e) => setKodeIdentitas(e.target.value)}
                        placeholder="Contoh: PG-014"
                        className={`${inputIconClass} font-mono`}
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="staf-username"
                      className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                    >
                      Username
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                        <User className="w-4 h-4" />
                      </span>
                      <input
                        id="staf-username"
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Contoh: pengurus.keamanan"
                        className={inputIconClass}
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="staf-password"
                    className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                  >
                    Kata Sandi
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                      <Lock className="w-4 h-4" />
                    </span>
                    <input
                      id="staf-password"
                      type="password"
                      required
                      value={stafPassword}
                      onChange={(e) => setStafPassword(e.target.value)}
                      placeholder="Masukkan kata sandi"
                      className={inputIconClass}
                    />
                  </div>
                </div>

                {passcodeConfigured === false && (
                  <button
                    type="button"
                    onClick={() => setShowDemoGuide(true)}
                    className="w-full text-left text-xs text-[#9A721A] hover:underline font-medium cursor-pointer"
                  >
                    Sandi awal belum diatur — klik di sini untuk mengatur di Bantuan / Info Simulasi.
                  </button>
                )}

                <button
                  type="submit"
                  disabled={submitting || passcodeConfigured !== true}
                  className={primaryButtonClass}
                >
                  <KeyRound className="w-4 h-4 text-[#E8C55A]" />
                  <span>{submitting ? 'Memverifikasi...' : 'Masuk Portal Staf'}</span>
                </button>
              </form>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => switchStafMode('aktivasi_staf')}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[36px] text-xs font-semibold text-[#0B3D2E] hover:text-[#9A721A] transition-colors cursor-pointer"
                >
                  <span>
                    Staf / Pengurus / Asatidz belum punya akun?{' '}
                    <span className="underline">Aktivasi Akun Mandiri →</span>
                  </span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'staf' && stafMode === 'aktivasi_staf' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div>
                  <h2 className="text-sm font-bold text-[#0B3D2E]">
                    Aktivasi Akun Mandiri Staf Pesantren
                  </h2>
                  <p className="text-[11px] text-[#597067] mt-0.5">
                    Pilih ranah dan nama Anda dari Master SDM untuk memperoleh username &amp; sandi pribadi.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => switchStafMode('masuk')}
                  className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-lg bg-[#F1F5F3] hover:bg-[#E4ECE8] text-xs font-semibold text-[#0B3D2E] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Masuk Akun</span>
                </button>
              </div>

              {/* 1. Pilih Ranah Staf */}
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                  1. Pilih Ranah Kepengurusan / Tugas
                </label>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#F1F5F3] rounded-xl">
                  {(
                    [
                      { id: 'dewan_pengasuh', label: 'Dewan Pengasuh' },
                      { id: 'pengurus', label: 'Pengurus' },
                      { id: 'asatidz', label: 'Asatidz' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setStaffRanah(item.id);
                        setSelectedStaffId('');
                        setStaffPreview(null);
                        setError(null);
                      }}
                      className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        staffRanah === item.id
                          ? 'bg-[#0B3D2E] text-white shadow-xs'
                          : 'text-[#4F685E] hover:text-[#0B3D2E]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. Pilih Nama dari Master SDM */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="staff-select-sdm"
                    className="block text-xs font-semibold text-[#1F352D]"
                  >
                    2. Pilih Nama Anda (Terdaftar di Master SDM)
                  </label>
                  <button
                    type="button"
                    onClick={() => void loadStaffOptions()}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0B3D2E] hover:text-[#9A721A] cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${loadingStaffOptions ? 'animate-spin' : ''}`}
                    />
                    <span>Muat Ulang</span>
                  </button>
                </div>
                <select
                  id="staff-select-sdm"
                  value={selectedStaffId}
                  onChange={(e) => void handleSelectStaffOption(e.target.value)}
                  disabled={loadingStaffOptions}
                  className={inputClass}
                >
                  <option value="">
                    {loadingStaffOptions
                      ? 'Memuat daftar SDM...'
                      : filteredStaffOptions.length === 0
                      ? 'Semua SDM ranah ini sudah aktif / belum ada data'
                      : '-- Pilih Nama Anda --'}
                  </option>
                  {filteredStaffOptions.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.nama} — {st.nip} ({st.jabatan})
                    </option>
                  ))}
                </select>
                {!loadingStaffOptions && filteredStaffOptions.length === 0 && (
                  <p className="text-[11px] text-[#9A721A] mt-1.5">
                    Belum ada SDM berstatus menunggu aktivasi pada ranah ini. Hubungi Superadmin jika nama Anda belum terdaftar di Master SDM.
                  </p>
                )}
              </div>

              {loadingStaffPreview && (
                <div className="p-3 rounded-xl bg-[#F8FAF9] border border-slate-200 text-xs text-[#597067]">
                  Mempersiapkan profil &amp; username 2 kata otomatis...
                </div>
              )}

              {staffPreview && (
                <form onSubmit={handleCompleteStaffActivation} className="space-y-3.5">
                  <div className="p-3.5 rounded-2xl bg-gradient-to-br from-[#F3FAF6] to-[#FEFCE8]/70 border border-[#BBDCC9] space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0B3D2E]">
                          Identitas Terverifikasi
                        </div>
                        <div className="text-sm font-bold text-[#0B3D2E] truncate">
                          {staffPreview.staff.nama}
                        </div>
                        <div className="text-[11px] text-[#4F685E]">
                          ID {staffPreview.staff.nip} · {staffPreview.staff.jabatan}
                        </div>
                      </div>
                      <UserCheck className="w-5 h-5 text-[#15803D] shrink-0" />
                    </div>

                    <div className="pt-2 border-t border-[#D3E8DC] flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[10px] font-semibold text-[#597067] uppercase">
                          Username Akun Otomatis (2 Kata)
                        </div>
                        <div className="font-mono text-sm font-bold text-[#0B3D2E]">
                          {staffPreview.suggestedUsername}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(staffPreview.suggestedUsername);
                            setCopiedStaffUser(true);
                            window.setTimeout(() => setCopiedStaffUser(false), 2000);
                          } catch {
                            setCopiedStaffUser(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#BBDCC9] text-[11px] font-semibold text-[#0B3D2E] hover:bg-[#E7F3EC] cursor-pointer"
                      >
                        {copiedStaffUser ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#15803D]" />
                            <span>Disalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Salin</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* 3. Khusus Pengurus: Wajib Pilih Bidang Kepengurusan */}
                  {staffRanah === 'pengurus' && (
                    <div className="space-y-2.5">
                      <div>
                        <label
                          htmlFor="staff-bidang-select"
                          className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                        >
                          3. Pilih Bidang Kepengurusan (Menentukan Hak Akses Menu)
                        </label>
                        <select
                          id="staff-bidang-select"
                          value={staffBidangChoice}
                          onChange={(e) => setStaffBidangChoice(e.target.value)}
                          className={inputClass}
                        >
                          {PENGURUS_BIDANG_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                          <option value="LAINNYA">Lainnya (Tulis Bidang Manual)</option>
                        </select>
                      </div>

                      {staffBidangChoice === 'LAINNYA' && (
                        <div>
                          <label
                            htmlFor="staff-bidang-manual"
                            className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                          >
                            Nama Bidang Kepengurusan Manual
                          </label>
                          <input
                            id="staff-bidang-manual"
                            type="text"
                            required
                            minLength={2}
                            maxLength={100}
                            value={staffBidangManual}
                            onChange={(e) => setStaffBidangManual(e.target.value)}
                            placeholder="Contoh: Sarana Prasarana & Kebersihan"
                            className={inputClass}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* 4. Buat Kata Sandi Pribadi */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                        Buat Kata Sandi (Min. 8)
                      </label>
                      <div className="relative">
                        <input
                          type={showStaffPass1 ? 'text' : 'password'}
                          minLength={8}
                          maxLength={72}
                          required
                          value={staffNewPass}
                          onChange={(e) => setStaffNewPass(e.target.value)}
                          placeholder="Minimal 8 karakter"
                          className={`${inputClass} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowStaffPass1((v) => !v)}
                          aria-label="Tampilkan sandi"
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-[#597067] cursor-pointer"
                        >
                          {showStaffPass1 ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                        Konfirmasi Kata Sandi
                      </label>
                      <div className="relative">
                        <input
                          type={showStaffPass2 ? 'text' : 'password'}
                          minLength={8}
                          maxLength={72}
                          required
                          value={staffConfirmPass}
                          onChange={(e) => setStaffConfirmPass(e.target.value)}
                          placeholder="Ulangi sandi baru"
                          className={`${inputClass} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowStaffPass2((v) => !v)}
                          aria-label="Tampilkan konfirmasi sandi"
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-[#597067] cursor-pointer"
                        >
                          {showStaffPass2 ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {(staffNewPass.length > 0 || staffConfirmPass.length > 0) && (
                    <div className="flex items-center justify-between text-[11px] px-1">
                      <span
                        className={
                          staffNewPass.length >= 8 ? 'text-[#15803D] font-medium' : 'text-[#597067]'
                        }
                      >
                        {staffNewPass.length >= 8
                          ? '✓ Panjang sandi memenuhi syarat'
                          : 'Minimal 8 karakter'}
                      </span>
                      {staffConfirmPass.length > 0 && (
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            staffPasswordsMatch ? 'text-[#15803D]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {staffPasswordsMatch && <CheckCircle2 className="w-3.5 h-3.5" />}
                          <span>
                            {staffNewPass === staffConfirmPass ? 'Sandi cocok' : 'Belum cocok'}
                          </span>
                        </span>
                      )}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || !staffPasswordsMatch}
                    className={primaryButtonClass}
                  >
                    <UserPlus className="w-4 h-4 text-[#E8C55A]" />
                    <span>
                      {submitting ? 'Mengaktifkan Akun...' : 'Aktifkan Akun & Masuk Portal'}
                    </span>
                  </button>
                </form>
              )}
            </div>
          )}

          {/* C. Login & Buat Akun Mandiri Wali Santri */}
          {activeTab === 'wali' && (
            <div className="space-y-4">
              {waliMode === 'masuk' && (
                <form onSubmit={handleWaliLogin} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="wali-identifier"
                      className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                    >
                      Username Wali atau NIS Anak
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                        <User className="w-4 h-4" />
                      </span>
                      <input
                        id="wali-identifier"
                        type="text"
                        required
                        value={waliIdentifier}
                        onChange={(e) => setWaliIdentifier(e.target.value)}
                        placeholder="Masukkan username wali atau NIS anak"
                        className={inputIconClass}
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="wali-password"
                      className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                    >
                      Kata Sandi
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                        <Lock className="w-4 h-4" />
                      </span>
                      <input
                        id="wali-password"
                        type={showWaliLoginPass ? 'text' : 'password'}
                        required
                        value={waliPassword}
                        onChange={(e) => setWaliPassword(e.target.value)}
                        placeholder="Masukkan kata sandi"
                        className="w-full min-h-[46px] pl-10 pr-11 py-2.5 text-sm rounded-xl border border-slate-200 bg-[#F8FAF9] text-[#14241E] focus:bg-white focus:outline-none focus:border-[#0B3D2E] focus:ring-2 focus:ring-[#0B3D2E]/15 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowWaliLoginPass((v) => !v)}
                        aria-label={
                          showWaliLoginPass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'
                        }
                        className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-[#526B61] hover:text-[#0B3D2E] cursor-pointer"
                      >
                        {showWaliLoginPass ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className={primaryButtonClass}
                  >
                    <KeyRound className="w-4 h-4 text-[#E8C55A]" />
                    <span>{submitting ? 'Memverifikasi...' : 'Masuk Portal Wali'}</span>
                  </button>

                  <div className="pt-1 text-center text-xs text-slate-600">
                    Wali santri belum punya akun?{' '}
                    <button
                      type="button"
                      onClick={() => switchWaliMode('buat_akun')}
                      className="font-bold text-[#0B3D2E] hover:text-[#155742] hover:underline cursor-pointer"
                    >
                      Buat Akun Wali →
                    </button>
                  </div>
                </form>
              )}

              {waliMode === 'buat_akun' && (
                <form onSubmit={handleRegisterWali} className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => switchWaliMode('masuk')}
                      className="inline-flex items-center gap-1.5 font-semibold text-[#0B3D2E] hover:underline cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Sudah punya akun wali? Masuk di sini</span>
                    </button>
                  </div>

                  <div className="p-3 rounded-xl bg-[#F3FAF6] border border-[#BBDCC9] text-[11px] text-[#0B3D2E] leading-relaxed">
                    Masukkan <span className="font-semibold">NIS</span> dan{' '}
                    <span className="font-semibold">Nama Lengkap Anak</span> sesuai Data Master
                    pondok untuk menautkan akun wali secara aman.
                  </div>

                  {/* 1. Verifikasi Data Anak */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="reg-wali-nis"
                        className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                      >
                        NIS Anak
                      </label>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                          <Hash className="w-4 h-4" />
                        </span>
                        <input
                          id="reg-wali-nis"
                          type="text"
                          required
                          value={regWaliNisAnak}
                          onChange={(e) => setRegWaliNisAnak(e.target.value)}
                          placeholder="Contoh: 202401024"
                          className={inputIconClass}
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-wali-nama-anak"
                        className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                      >
                        Nama Lengkap Anak
                      </label>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                          <GraduationCap className="w-4 h-4" />
                        </span>
                        <input
                          id="reg-wali-nama-anak"
                          type="text"
                          required
                          value={regWaliNamaAnak}
                          onChange={(e) => setRegWaliNamaAnak(e.target.value)}
                          placeholder="Nama lengkap santri"
                          className={inputIconClass}
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2. Identitas Wali */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="reg-wali-nama"
                        className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                      >
                        Nama Lengkap Wali
                      </label>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                          <User className="w-4 h-4" />
                        </span>
                        <input
                          id="reg-wali-nama"
                          type="text"
                          required
                          value={regWaliNama}
                          onChange={(e) => setRegWaliNama(e.target.value)}
                          placeholder="Contoh: Ahmad Sulaiman"
                          className={inputIconClass}
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-wali-wa"
                        className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                      >
                        No. WhatsApp Wali <span className="font-normal text-[#597067]">(Opsional)</span>
                      </label>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                          <Phone className="w-4 h-4" />
                        </span>
                        <input
                          id="reg-wali-wa"
                          type="tel"
                          value={regWaliNoWa}
                          onChange={(e) => setRegWaliNoWa(e.target.value)}
                          placeholder="Contoh: 081234567890"
                          className={inputIconClass}
                        />
                      </div>
                    </div>
                  </div>

                  {/* 3. Preview Otomatis Username Pribadi 2 Kata */}
                  <div className="p-3 rounded-2xl bg-gradient-to-br from-[#F3FAF6] to-[#FEFCE8]/70 border border-[#BBDCC9] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#597067]">
                        Preview Username Pribadi 2 Kata:
                      </div>
                      <div className="font-mono text-sm font-bold text-[#0B3D2E] truncate mt-0.5">
                        {waliUsernamePreview || 'Ketik nama lengkap wali di atas...'}
                      </div>
                    </div>
                    {waliUsernamePreview && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(waliUsernamePreview);
                            setCopiedWaliUser(true);
                            window.setTimeout(() => setCopiedWaliUser(false), 2000);
                          } catch {
                            setCopiedWaliUser(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#BBDCC9] text-[11px] font-semibold text-[#0B3D2E] hover:bg-[#E7F3EC] cursor-pointer shrink-0"
                      >
                        {copiedWaliUser ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#15803D]" />
                            <span>Disalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Salin</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {/* 4. Buat Kata Sandi & Konfirmasi */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="reg-wali-pass1"
                        className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                      >
                        Buat Kata Sandi (Min. 8)
                      </label>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                          <Lock className="w-4 h-4" />
                        </span>
                        <input
                          id="reg-wali-pass1"
                          type={showRegWaliPass1 ? 'text' : 'password'}
                          minLength={8}
                          maxLength={72}
                          required
                          value={regWaliPass}
                          onChange={(e) => setRegWaliPass(e.target.value)}
                          placeholder="Minimal 8 karakter"
                          className="w-full min-h-[46px] pl-10 pr-11 py-2 text-sm rounded-xl border border-slate-200 bg-[#F8FAF9] text-[#14241E] focus:bg-white focus:outline-none focus:border-[#0B3D2E] focus:ring-2 focus:ring-[#0B3D2E]/15 transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegWaliPass1((v) => !v)}
                          aria-label={
                            showRegWaliPass1 ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'
                          }
                          className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-[#526B61] hover:text-[#0B3D2E] cursor-pointer"
                        >
                          {showRegWaliPass1 ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-wali-pass2"
                        className="block text-xs font-semibold text-[#1F352D] mb-1.5"
                      >
                        Konfirmasi Kata Sandi
                      </label>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                          <Lock className="w-4 h-4" />
                        </span>
                        <input
                          id="reg-wali-pass2"
                          type={showRegWaliPass2 ? 'text' : 'password'}
                          minLength={8}
                          maxLength={72}
                          required
                          value={regWaliConfirmPass}
                          onChange={(e) => setRegWaliConfirmPass(e.target.value)}
                          placeholder="Ulangi kata sandi"
                          className="w-full min-h-[46px] pl-10 pr-11 py-2 text-sm rounded-xl border border-slate-200 bg-[#F8FAF9] text-[#14241E] focus:bg-white focus:outline-none focus:border-[#0B3D2E] focus:ring-2 focus:ring-[#0B3D2E]/15 transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegWaliPass2((v) => !v)}
                          aria-label={
                            showRegWaliPass2
                              ? 'Sembunyikan konfirmasi kata sandi'
                              : 'Lihat konfirmasi kata sandi'
                          }
                          className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-[#526B61] hover:text-[#0B3D2E] cursor-pointer"
                        >
                          {showRegWaliPass2 ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {(regWaliPass.length > 0 || regWaliConfirmPass.length > 0) && (
                    <div className="flex items-center justify-between text-[11px] px-1">
                      <span
                        className={
                          regWaliPass.length >= 8 ? 'text-[#15803D] font-medium' : 'text-[#597067]'
                        }
                      >
                        {regWaliPass.length >= 8
                          ? '✓ Panjang sandi memenuhi syarat'
                          : 'Minimal 8 karakter'}
                      </span>
                      {regWaliConfirmPass.length > 0 && (
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            waliPasswordsMatch ? 'text-[#15803D]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {waliPasswordsMatch && <CheckCircle2 className="w-3.5 h-3.5" />}
                          <span>
                            {regWaliPass === regWaliConfirmPass ? 'Sandi cocok' : 'Belum cocok'}
                          </span>
                        </span>
                      )}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || !waliPasswordsMatch}
                    className={primaryButtonClass}
                  >
                    <UserPlus className="w-4 h-4 text-[#E8C55A]" />
                    <span>
                      {submitting
                        ? 'Mengaktifkan Akun Wali...'
                        : 'Aktifkan Akun & Masuk Portal Wali'}
                    </span>
                  </button>

                  <div className="pt-0.5 text-center text-xs text-slate-600">
                    Sudah punya akun wali?{' '}
                    <button
                      type="button"
                      onClick={() => switchWaliMode('masuk')}
                      className="font-bold text-[#0B3D2E] hover:text-[#155742] hover:underline cursor-pointer"
                    >
                      Masuk di sini
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* D. Aktivasi Pertama Akun (Opsi Cadangan Kode Pengurus) */}
          {activeTab === 'aktivasi' && (
            <form onSubmit={handleActivate} className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex p-1 bg-[#F1F5F3] rounded-xl">
                  <button
                    type="button"
                    onClick={() => setAktivasiJenis('santri')}
                    className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                      aktivasiJenis === 'santri'
                        ? 'bg-[#0B3D2E] text-white shadow-xs'
                        : 'text-[#526B61]'
                    }`}
                  >
                    Santri
                  </button>
                  <button
                    type="button"
                    onClick={() => setAktivasiJenis('wali_santri')}
                    className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                      aktivasiJenis === 'wali_santri'
                        ? 'bg-[#0B3D2E] text-white shadow-xs'
                        : 'text-[#526B61]'
                    }`}
                  >
                    Wali Santri
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => switchTab('santri')}
                  className="text-xs font-semibold text-[#526B61] hover:text-[#0B3D2E] underline cursor-pointer"
                >
                  Kembali ke Masuk
                </button>
              </div>

              {aktivasiJenis === 'santri' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                      Nama Lengkap Santri
                    </label>
                    <input
                      type="text"
                      required
                      value={aktNamaSantri}
                      onChange={(e) => setAktNamaSantri(e.target.value)}
                      placeholder="Nama sesuai catatan"
                      className={inputClass}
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
                      className={`${inputClass} font-mono`}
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
                      placeholder="Nama wali terdaftar"
                      className={inputClass}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                        className={inputClass}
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
                        className={`${inputClass} font-mono`}
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                  Kode Aktivasi dari Pengurus
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-[#597067] pointer-events-none">
                    <KeyRound className="w-4 h-4" />
                  </span>
                  <input
                    type="text"
                    required
                    value={kodeAktivasi}
                    onChange={(e) => setKodeAktivasi(e.target.value.toUpperCase())}
                    placeholder="Contoh: AKT-SNT-7421"
                    className={`${inputIconClass} font-mono uppercase`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                    Buat Password (Min. 8)
                  </label>
                  <input
                    type="password"
                    minLength={8}
                    maxLength={72}
                    required
                    value={passwordBaru}
                    onChange={(e) => setPasswordBaru(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] mb-1.5">
                    Konfirmasi Password
                  </label>
                  <input
                    type="password"
                    minLength={8}
                    maxLength={72}
                    required
                    value={konfirmasiPassword}
                    onChange={(e) => setKonfirmasiPassword(e.target.value)}
                    placeholder="Ulangi password"
                    className={inputClass}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className={primaryButtonClass}
              >
                <KeyRound className="w-4 h-4 text-[#E8C55A]" />
                <span>
                  {submitting ? 'Mengaktifkan Akun...' : 'Aktivasi Akun & Masuk Portal'}
                </span>
              </button>
            </form>
          )}

          {/* Footer Tautan Ringkas + Accordion Tertutup Rapi */}
          <div className="mt-6 pt-4 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => switchTab(activeTab === 'aktivasi' ? 'santri' : 'aktivasi')}
                className={`inline-flex items-center gap-1.5 min-h-[36px] font-semibold cursor-pointer transition-colors ${
                  activeTab === 'aktivasi'
                    ? 'text-[#9A721A]'
                    : 'text-[#4F685E] hover:text-[#0B3D2E]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {activeTab === 'aktivasi' ? 'Kembali ke Masuk Portal' : 'Aktivasi Kode Pengurus'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowDemoGuide((v) => !v)}
                className="inline-flex items-center gap-1 min-h-[44px] font-semibold text-[#4F685E] hover:text-[#0B3D2E] cursor-pointer"
              >
                <span>Panduan Identitas Simulasi</span>
                {passcodeConfigured === false && (
                  <span className="text-[11px] font-semibold text-[#9A721A]">· Atur Sandi</span>
                )}
                {showDemoGuide ? (
                  <ChevronUp className="w-4 h-4 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" />
                )}
              </button>
            </div>

            {showDemoGuide && (
              <div className="mt-3 p-3.5 rounded-2xl bg-[#F7FAF8] border border-[#DCE5E0] text-xs text-[#4C635A] space-y-3">
                {passcodeConfigured === false && (
                  <form
                    onSubmit={handleSetupPasscode}
                    className="p-3 rounded-xl bg-white border border-[#BBDCC9] space-y-2.5"
                  >
                    <div className="text-xs text-[#1F352D] leading-relaxed">
                      <span className="font-semibold text-[#0B3D2E]">
                        Atur Kata Sandi Awal Simulasi:
                      </span>{' '}
                      Tentukan sandi awal (min. 8 karakter) untuk akun staf, santri, dan wali aktif.
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="password"
                        minLength={8}
                        maxLength={72}
                        required
                        value={newPasscode}
                        onChange={(e) => setNewPasscode(e.target.value)}
                        placeholder="Kata sandi awal (min. 8 karakter)"
                        className="flex-1 min-h-[40px] px-3 py-2 text-xs rounded-xl border border-[#CBD7D1] bg-white text-[#14241E] focus:outline-none focus:ring-2 focus:ring-[#0B3D2E]/25"
                      />
                      <button
                        type="submit"
                        disabled={submitting}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#0B3D2E] hover:bg-[#14533E] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        {submitting ? 'Menyimpan...' : 'Aktifkan Sandi'}
                      </button>
                    </div>
                  </form>
                )}

                <div>
                  <div className="font-semibold text-[#0B3D2E] mb-1">
                    Staf — klik untuk isi ID &amp; Username:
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
                        className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[#E7F3EC] flex items-center justify-between gap-2 cursor-pointer text-[11px]"
                      >
                        <span className="truncate">
                          <span className="font-semibold text-[#14241E]">{item.role}</span> ·{' '}
                          {item.nama}
                        </span>
                        <span className="font-mono text-[#0B3D2E] shrink-0">
                          {item.id} / {item.username}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-[#E3ECE7]">
                  <div className="font-semibold text-[#0B3D2E] mb-1">
                    Akun Santri &amp; Wali Aktif:
                  </div>
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('santri');
                        setSantriMode('masuk');
                        setSantriIdentifier('202401018');
                        setError(null);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[#E7F3EC] flex items-center justify-between gap-2 cursor-pointer text-[11px]"
                    >
                      <span className="truncate">Santri: Muhammad Farhan Al-Ayyubi</span>
                      <span className="font-mono text-[#0B3D2E] shrink-0">NIS 202401018</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('wali');
                        setWaliMode('masuk');
                        setWaliIdentifier('wali.bambang');
                        setError(null);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[#E7F3EC] flex items-center justify-between gap-2 cursor-pointer text-[11px]"
                    >
                      <span className="truncate">Wali: Bapak Ir. H. Bambang Hidayat</span>
                      <span className="font-mono text-[#0B3D2E] shrink-0">wali.bambang / 202401018</span>
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-[#E3ECE7]">
                  <div className="font-semibold text-[#9A721A] mb-1">
                    Uji Aktivasi Kode Pengurus:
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
                      className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[#FEF3C7]/60 flex items-center justify-between gap-2 cursor-pointer text-[11px]"
                    >
                      <span className="truncate">Santri Baru: Ahmad Zaki Pratama</span>
                      <span className="font-mono text-[#9A721A] shrink-0">AKT-SNT-7421</span>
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
                      className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[#FEF3C7]/60 flex items-center justify-between gap-2 cursor-pointer text-[11px]"
                    >
                      <span className="truncate">Wali: Ibu Dra. Hj. Rahmawati Hidayat</span>
                      <span className="font-mono text-[#9A721A] shrink-0">AKT-WLI-8932</span>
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