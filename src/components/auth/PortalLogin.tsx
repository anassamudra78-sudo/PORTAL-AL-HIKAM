import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  GraduationCap,
  Hash,
  KeyRound,
  Lock,
  Moon,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sun,
  User,
  UserCheck,
  UserCog,
  UserPlus,
  X,
} from 'lucide-react';
import type { UserAccount } from '../../shared/types';
import {
  extractValidStaffRanahList,
  PENGURUS_BIDANG_OPTIONS,
} from '../../shared/types';
import { useTheme } from '../../lib/theme';
import { CustomSelect } from '../ui/Primitives';
import {
  activateAccount,
  apiRegisterWali,
  apiRequest,
  checkForgotPasswordStatus,
  completeForgotPassword,
  completeSantriOnboarding,
  completeStaffOnboarding,
  fetchSantriOnboardingOptions,
  fetchStaffOnboardingOptions,
  loginSantri,
  loginStaf,
  loginWali,
  lookupSantriByNisForWali,
  previewStaffOnboarding,
  requestForgotPassword,
  verifySantriOnboarding,
  type SantriOnboardingOptionsResponse,
  type SantriOnboardingVerifyResponse,
  type StaffOnboardingOptionsResponse,
  type StaffOnboardingPreviewResponse,
} from '../../lib/api';

type LoginTab = 'santri' | 'wali' | 'staf' | 'aktivasi';
type SantriAuthMode = 'masuk' | 'buat_akun' | 'lupa_sandi';
type WaliAuthMode = 'masuk' | 'buat_akun' | 'lupa_sandi';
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

export function PortalLogin({
  onAuthenticated,
  externalNotice,
  onClearNotice,
  onBackToWelcome,
}: {
  onAuthenticated: (user: UserAccount) => void;
  externalNotice?: string | null;
  onClearNotice?: () => void;
  onBackToWelcome?: () => void;
}) {
  const [theme, setTheme] = useTheme();
  const isDark = theme === 'dark';

  const [activeTab, setActiveTab] = useState<LoginTab>('santri');
  const [santriMode, setSantriMode] = useState<SantriAuthMode>('masuk');
  const [waliMode, setWaliMode] = useState<WaliAuthMode>('masuk');
  const [stafMode, setStafMode] = useState<StafAuthMode>('masuk');
  const [passcodeConfigured, setPasscodeConfigured] = useState<boolean | null>(null);
  const [isLoadingAuthData, setIsLoadingAuthData] = useState(true);
  const [dbVerified, setDbVerified] = useState(false);
  const [showSuperadminInit, setShowSuperadminInit] = useState(false);
  const [newPasscode, setNewPasscode] = useState('');

  // Staf fields (Superadmin / Dewan Pengasuh / Pengurus / Asatidz)
  const [stafIdentifier, setStafIdentifier] = useState('');
  const [stafPassword, setStafPassword] = useState('');
  const [showStafPass, setShowStafPass] = useState(false);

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
  const [waliNisLookupStatus, setWaliNisLookupStatus] = useState<
    'idle' | 'checking' | 'matched' | 'not_found' | 'pendaftar_baru' | 'error'
  >('idle');
  const [waliMatchedSantri, setWaliMatchedSantri] = useState<{
    nis: string;
    nama: string;
    kelasAsrama: string;
  } | null>(null);
  const [waliNamaAutoFilled, setWaliNamaAutoFilled] = useState(false);
  const [waliLookupError, setWaliLookupError] = useState<string | null>(null);
  const [waliAddedChildren, setWaliAddedChildren] = useState<
    Array<{ nis: string; nama: string; kelasAsrama: string }>
  >([]);
  const waliNamaAutoFilledRef = useRef(false);
  waliNamaAutoFilledRef.current = waliNamaAutoFilled;
  const regWaliNisInputRef = useRef<HTMLInputElement | null>(null);
  const [regWaliNama, setRegWaliNama] = useState('');
  const [regWaliNoWa, setRegWaliNoWa] = useState('');
  const [regWaliPass, setRegWaliPass] = useState('');
  const [regWaliConfirmPass, setRegWaliConfirmPass] = useState('');
  const [showRegWaliPass1, setShowRegWaliPass1] = useState(false);
  const [showRegWaliPass2, setShowRegWaliPass2] = useState(false);
  const [copiedWaliUser, setCopiedWaliUser] = useState(false);

  // Aktivasi Akun Pertama (Opsi Kode Pengurus)
  const [aktivasiJenis, setAktivasiJenis] = useState<'santri' | 'wali_santri'>('santri');
  const [aktNamaSantri, setAktNamaSantri] = useState('');
  const [aktNisSantri, setAktNisSantri] = useState('');
  const [aktNamaWali, setAktNamaWali] = useState('');
  const [aktNamaAnak, setAktNamaAnak] = useState('');
  const [aktNisAnak, setAktNisAnak] = useState('');
  const [kodeAktivasi, setKodeAktivasi] = useState('');
  const [passwordBaru, setPasswordBaru] = useState('');
  const [konfirmasiPassword, setKonfirmasiPassword] = useState('');
  const [showAktPass1, setShowAktPass1] = useState(false);
  const [showAktPass2, setShowAktPass2] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Lupa Sandi -> Minta Aktivasi Pengurus
  const [santriLoginFailed, setSantriLoginFailed] = useState(false);
  const [waliLoginFailed, setWaliLoginFailed] = useState(false);
  const [forgotNis, setForgotNis] = useState('');
  const [forgotWaliUsername, setForgotWaliUsername] = useState('');
  const [forgotStatus, setForgotStatus] = useState<
    'idle' | 'pending' | 'approved' | 'expired' | 'rejected' | 'submitted' | 'none'
  >('idle');
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [forgotExpiresAt, setForgotExpiresAt] = useState<string | null>(null);
  const [forgotCode, setForgotCode] = useState('');
  const [forgotNewPass, setForgotNewPass] = useState('');
  const [forgotConfirmPass, setForgotConfirmPass] = useState('');
  const [showForgotPass1, setShowForgotPass1] = useState(false);
  const [showForgotPass2, setShowForgotPass2] = useState(false);
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotCooldownSec, setForgotCooldownSec] = useState(0);

  useEffect(() => {
    if (forgotCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setForgotCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [forgotCooldownSec]);

  useEffect(() => {
    let active = true;
    setIsLoadingAuthData(true);
    apiRequest<{
      passcodeConfigured: boolean;
      superadminConfigured?: boolean;
      dbVerified?: boolean;
      dbError?: string | null;
      d1UsersTable?: boolean;
      supabaseConfigured?: boolean;
    }>('/api/auth/config')
      .then((res) => {
        if (!active) return;
        const verified = res.dbVerified !== false;
        setDbVerified(verified);
        setPasscodeConfigured(
          verified
            ? Boolean(res.superadminConfigured ?? res.passcodeConfigured)
            : true
        );
        if (!verified && res.dbError) {
          setError(`Koneksi Cloudflare D1 (tabel users) gagal: ${res.dbError}`);
        }
      })
      .catch((err) => {
        if (!active) return;
        setDbVerified(false);
        setPasscodeConfigured(true);
        if (err instanceof Error && err.message) {
          setError(`Koneksi Cloudflare D1 (tabel users) gagal: ${err.message}`);
        }
      })
      .finally(() => {
        if (active) setIsLoadingAuthData(false);
      });
    return () => {
      active = false;
    };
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

  useEffect(() => {
    if (activeTab !== 'wali' || waliMode !== 'buat_akun') {
      return;
    }
    const trimmedNis = regWaliNisAnak.trim();
    if (!trimmedNis) {
      setWaliMatchedSantri(null);
      setWaliNisLookupStatus('idle');
      setWaliLookupError(null);
      if (waliNamaAutoFilledRef.current) {
        setRegWaliNamaAnak('');
        setWaliNamaAutoFilled(false);
      }
      return;
    }

    let cancelled = false;
    setWaliNisLookupStatus('checking');
    setWaliLookupError(null);
    const timer = window.setTimeout(async () => {
      try {
        const res = await lookupSantriByNisForWali(trimmedNis);
        if (cancelled) return;
        const matchedNama =
          res?.santri && typeof res.santri.nama === 'string'
            ? res.santri.nama.trim()
            : '';
        if (res?.found && res.santri && matchedNama) {
          setWaliMatchedSantri({
            nis: String(res.santri.nis ?? trimmedNis).trim(),
            nama: matchedNama,
            kelasAsrama: String(res.santri.kelasAsrama ?? '').trim(),
          });
          setRegWaliNamaAnak(matchedNama);
          setWaliNamaAutoFilled(true);
          setWaliNisLookupStatus('matched');
          setWaliLookupError(null);
        } else {
          setWaliMatchedSantri(null);
          if (waliNamaAutoFilledRef.current) {
            setRegWaliNamaAnak('');
            setWaliNamaAutoFilled(false);
          }
          setWaliNisLookupStatus(
            res?.reason === 'pendaftar_baru' ? 'pendaftar_baru' : 'not_found'
          );
          setWaliLookupError(null);
        }
      } catch (err) {
        if (cancelled) return;
        setWaliMatchedSantri(null);
        if (waliNamaAutoFilledRef.current) {
          setRegWaliNamaAnak('');
          setWaliNamaAutoFilled(false);
        }
        setWaliLookupError(
          err instanceof Error && err.message
            ? err.message
            : 'Gagal memeriksa NIS ke Data Master. Coba beberapa saat lagi.'
        );
        setWaliNisLookupStatus('error');
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, waliMode, regWaliNisAnak]);

  const staffOptionsFetchedRef = useRef(false);
  const refreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  const loadStaffOptions = async (isManualRefresh = false) => {
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    setLoadingStaffOptions(true);
    setError(null);
    if (isManualRefresh) {
      setInfo('Memuat data SDM dari server...');
    }
    try {
      const data = await fetchStaffOnboardingOptions(true);
      setStaffOptions(data);
      if (selectedStaffId && !data.staf.some((s) => s.id === selectedStaffId)) {
        setSelectedStaffId('');
        setStaffPreview(null);
      }
      if (isManualRefresh) {
        setInfo('Data SDM diperbarui');
        refreshTimerRef.current = window.setTimeout(() => {
          setInfo((prev) => (prev === 'Data SDM diperbarui' ? null : prev));
          refreshTimerRef.current = null;
        }, 3500);
      }
    } catch (err) {
      if (isManualRefresh) {
        setInfo(null);
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal memuat daftar SDM pesantren yang belum memiliki akun.'
      );
    } finally {
      setLoadingStaffOptions(false);
    }
  };

  const handleRefreshSdm = () => {
    if (loadingStaffOptions) return;
    void loadStaffOptions(true);
  };

  useEffect(() => {
    if (activeTab === 'staf' && stafMode === 'aktivasi_staf') {
      if (!staffOptionsFetchedRef.current && !loadingStaffOptions) {
        staffOptionsFetchedRef.current = true;
        void loadStaffOptions(false);
      }
    } else {
      staffOptionsFetchedRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, stafMode]);

  const filteredStaffOptions = useMemo(() => {
    if (!staffOptions || !Array.isArray(staffOptions.staf)) return [];
    return staffOptions.staf.filter((st) => {
      const fromRanahList = extractValidStaffRanahList(st.ranahList);
      const fromRoles = extractValidStaffRanahList(st.roles);
      const fromRanah = extractValidStaffRanahList(st.ranah);
      const fromRole = extractValidStaffRanahList(st.role);
      const combined = Array.from(
        new Set([...fromRanahList, ...fromRoles, ...fromRanah, ...fromRole])
      );
      return combined.includes(staffRanah);
    });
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
    const kamarList = Array.isArray(onboardingOptions?.kamar) ? onboardingOptions.kamar : [];
    if (!selectedDaerahId) return [];
    return kamarList.filter((k) => k?.daerahId === selectedDaerahId);
  }, [onboardingOptions, selectedDaerahId]);

  const filteredSantriList = useMemo(() => {
    if (!selectedKamarId) return [];
    const daerahList = Array.isArray(onboardingOptions?.daerah) ? onboardingOptions.daerah : [];
    const kamarList = Array.isArray(onboardingOptions?.kamar) ? onboardingOptions.kamar : [];
    const santriList = Array.isArray(onboardingOptions?.santri) ? onboardingOptions.santri : [];
    const selectedDaerah = daerahList.find((d) => d?.id === selectedDaerahId);
    const selectedKamar = kamarList.find((k) => k?.id === selectedKamarId);
    return santriList.filter((s) => {
      if (!s) return false;
      if (s.kamarId && s.kamarId === selectedKamarId) return true;
      if (
        selectedDaerah &&
        selectedKamar &&
        (s.asrama ?? '').trim().toLowerCase() === (selectedDaerah.namaDaerah ?? '').trim().toLowerCase() &&
        (s.kamar ?? '').trim().toLowerCase() === (selectedKamar.namaKamar ?? '').trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    });
  }, [onboardingOptions, selectedDaerahId, selectedKamarId]);

  const switchTab = (tab: LoginTab) => {
    setActiveTab(tab);
    setSantriLoginFailed(false);
    setWaliLoginFailed(false);
    setError(null);
    setInfo(null);
    onClearNotice?.();
  };

  const switchSantriMode = (mode: SantriAuthMode) => {
    setSantriMode(mode);
    if (mode !== 'lupa_sandi') setSantriLoginFailed(false);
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
    if (mode !== 'lupa_sandi') setWaliLoginFailed(false);
    setError(null);
    setInfo(null);
    onClearNotice?.();
  };

  const openForgotPassword = (role: 'santri' | 'wali_santri', prefill: string) => {
    const trimmed = prefill.trim();
    const looksLikeUsername = trimmed.includes('.') || trimmed.includes('@');
    if (role === 'wali_santri' && looksLikeUsername) {
      setForgotNis('');
      setForgotWaliUsername(trimmed);
    } else {
      setForgotNis(trimmed);
      setForgotWaliUsername('');
    }
    setForgotStatus('idle');
    setForgotMessage(null);
    setForgotExpiresAt(null);
    setForgotCode('');
    setForgotNewPass('');
    setForgotConfirmPass('');
    setShowForgotPass1(false);
    setShowForgotPass2(false);
    setError(null);
    setInfo(null);
    onClearNotice?.();
    if (role === 'santri') {
      setSantriMode('lupa_sandi');
    } else {
      setWaliMode('lupa_sandi');
    }
  };

  const handleRequestForgotPassword = async (
    e: React.FormEvent,
    role: 'santri' | 'wali_santri'
  ) => {
    e.preventDefault();
    const cleanNis = forgotNis.trim();
    if (!cleanNis) {
      setError('Masukkan NIS santri terlebih dahulu.');
      return;
    }
    setForgotBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await requestForgotPassword({
        role,
        nis: cleanNis,
        identifier:
          role === 'wali_santri' && forgotWaliUsername.trim()
            ? forgotWaliUsername.trim()
            : undefined,
      });
      setForgotStatus(res.status);
      setForgotMessage(res.message);
      if (res.cooldownSeconds && res.cooldownSeconds > 0) {
        setForgotCooldownSec(Math.ceil(res.cooldownSeconds));
      }
      if (res.auditWarning) {
        console.warn('[LupaSandi] Peringatan audit:', res.auditWarning);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim permintaan reset sandi.';
      setError(msg);
      const matchSec = msg.match(/(\d+)\s*detik/i);
      if (matchSec) {
        setForgotCooldownSec(Math.max(1, Number(matchSec[1])));
      }
    } finally {
      setForgotBusy(false);
    }
  };

  const handleCheckForgotStatus = async (role: 'santri' | 'wali_santri') => {
    const cleanNis = forgotNis.trim();
    if (!cleanNis) {
      setError('Masukkan NIS santri untuk mengecek status persetujuan.');
      return;
    }
    setForgotBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await checkForgotPasswordStatus({
        role,
        nis: cleanNis,
        identifier:
          role === 'wali_santri' && forgotWaliUsername.trim()
            ? forgotWaliUsername.trim()
            : undefined,
      });
      setForgotStatus(res.status);
      setForgotMessage(res.message);
      setForgotExpiresAt(res.approvedExpiresAt ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengecek status permintaan reset sandi.');
    } finally {
      setForgotBusy(false);
    }
  };

  const handleCompleteForgotPassword = async (
    e: React.FormEvent,
    role: 'santri' | 'wali_santri'
  ) => {
    e.preventDefault();
    const cleanNis = forgotNis.trim();
    const cleanCode = forgotCode.replace(/\D/g, '');
    if (!cleanNis) {
      setError('NIS santri wajib diisi.');
      return;
    }
    if (cleanCode.length !== 6) {
      setError('Masukkan 6 digit Kode Persetujuan dari Pengurus.');
      return;
    }
    if (forgotNewPass.length < 8) {
      setError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (forgotNewPass !== forgotConfirmPass) {
      setError('Konfirmasi kata sandi baru belum cocok.');
      return;
    }
    setForgotBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await completeForgotPassword({
        role,
        nis: cleanNis,
        identifier:
          role === 'wali_santri' && forgotWaliUsername.trim()
            ? forgotWaliUsername.trim()
            : undefined,
        kodePersetujuan: cleanCode,
        passwordBaru: forgotNewPass,
      });
      if (res.auditWarning) {
        console.warn('[LupaSandi] Peringatan audit selesai reset:', res.auditWarning);
      }
      setSantriLoginFailed(false);
      setWaliLoginFailed(false);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan kata sandi baru.');
    } finally {
      setForgotBusy(false);
    }
  };

  const renderForgotPasswordPanel = (role: 'santri' | 'wali_santri') => {
    const isApproved = forgotStatus === 'approved';
    const isPending = forgotStatus === 'pending' || forgotStatus === 'submitted';
    const isBadStatus = forgotStatus === 'rejected' || forgotStatus === 'expired';
    const backAction = () =>
      role === 'santri' ? switchSantriMode('masuk') : switchWaliMode('masuk');

    return (
      <div className="space-y-3.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={backAction}
            className="inline-flex items-center gap-1.5 font-semibold text-[#0B3D2E] dark:text-[#E8C55A] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Login</span>
          </button>
        </div>

        <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-[11px] text-[#0B3D2E] dark:text-emerald-200 leading-relaxed">
          <span className="font-bold">Lupa Sandi?</span> Masukkan{' '}
          <span className="font-semibold">NIS Santri</span> untuk mengirim permintaan aktivasi
          ulang ke antrean Pengurus. Data akun dan riwayat laporan Anda tetap aman tanpa daftar
          ulang.
        </div>

        <form onSubmit={(e) => void handleRequestForgotPassword(e, role)} className="space-y-3">
          <div>
            <label
              htmlFor={`forgot-nis-${role}`}
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
            >
              NIS Santri
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                <Hash className="w-4 h-4" />
              </span>
              <input
                id={`forgot-nis-${role}`}
                type="text"
                required
                value={forgotNis}
                onChange={(e) => setForgotNis(e.target.value)}
                placeholder="Contoh: 0131"
                className={uniformInputClass}
              />
            </div>
          </div>

          {role === 'wali_santri' && (
            <div>
              <label
                htmlFor="forgot-wali-username"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Username Wali (opsional)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                  <User className="w-4 h-4" />
                </span>
                <input
                  id="forgot-wali-username"
                  type="text"
                  value={forgotWaliUsername}
                  onChange={(e) => setForgotWaliUsername(e.target.value)}
                  placeholder="Isi jika 1 anak memiliki 2 akun wali"
                  className={uniformInputClass}
                />
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="submit"
              disabled={forgotBusy || forgotCooldownSec > 0}
              className={`${primaryButtonClass} flex-1`}
            >
              <span>
                {forgotBusy
                  ? 'Memproses...'
                  : forgotCooldownSec > 0
                  ? `Tunggu ${forgotCooldownSec} dtk`
                  : 'Kirim Permintaan ke Pengurus'}
              </span>
            </button>
            <button
              type="button"
              disabled={forgotBusy}
              onClick={() => void handleCheckForgotStatus(role)}
              className="px-3.5 py-2.5 rounded-xl border border-[#0B3D2E]/25 dark:border-[#D4AF37]/35 bg-white dark:bg-[#0D201A] text-xs font-semibold text-[#0B3D2E] dark:text-[#E8C55A] hover:bg-emerald-50 dark:hover:bg-[#132B23] cursor-pointer disabled:opacity-60 whitespace-nowrap inline-flex items-center justify-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${forgotBusy ? 'animate-spin' : ''}`} />
              <span>Cek Status</span>
            </button>
          </div>
        </form>

        {forgotMessage && (
          <div
            className={`p-3 rounded-xl border text-[11px] leading-relaxed ${
              isApproved
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-[#0B3D2E] dark:text-emerald-200'
                : isPending
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700/70 text-[#855200] dark:text-amber-200'
                : isBadStatus
                ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
                : 'bg-slate-50 dark:bg-[#0A1914] border-slate-200 dark:border-[#1E3B31] text-slate-700 dark:text-slate-200'
            }`}
          >
            <div className="font-medium">{forgotMessage}</div>
            {isApproved && forgotExpiresAt && (
              <div className="mt-1 text-[10px] opacity-85">
                Berlaku sampai: {new Date(forgotExpiresAt).toLocaleString('id-ID')}
              </div>
            )}
          </div>
        )}

        {isApproved && (
          <form
            onSubmit={(e) => void handleCompleteForgotPassword(e, role)}
            className="p-3.5 rounded-2xl border border-[#D4AF37]/50 bg-[#FFFDF5] dark:bg-[#0B2019] space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-[#0B3D2E] dark:text-[#E8C55A]">
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>Buat Sandi Baru</span>
            </div>

            <div>
              <label
                htmlFor={`forgot-code-${role}`}
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Kode Persetujuan Pengurus (6 digit)
              </label>
              <input
                id={`forgot-code-${role}`}
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={forgotCode}
                onChange={(e) => setForgotCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Masukkan 6 digit kode dari Pengurus"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-sm font-mono tracking-[0.25em] text-[#0B3D2E] dark:text-[#E8C55A] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/50"
              />
            </div>

            <div>
              <label
                htmlFor={`forgot-new-pass-${role}`}
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Kata Sandi Baru (min. 8 karakter)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                  <Lock className="w-4 h-4" />
                </span>
                <input
                  id={`forgot-new-pass-${role}`}
                  type={showForgotPass1 ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={forgotNewPass}
                  onChange={(e) => setForgotNewPass(e.target.value)}
                  placeholder="Minimal 8 karakter"
                  className={uniformInputClass}
                />
                <button
                  type="button"
                  onClick={() => setShowForgotPass1((v) => !v)}
                  className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
                >
                  {showForgotPass1 ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor={`forgot-confirm-pass-${role}`}
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Konfirmasi Kata Sandi Baru
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                  <Lock className="w-4 h-4" />
                </span>
                <input
                  id={`forgot-confirm-pass-${role}`}
                  type={showForgotPass2 ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={forgotConfirmPass}
                  onChange={(e) => setForgotConfirmPass(e.target.value)}
                  placeholder="Ulangi kata sandi baru"
                  className={uniformInputClass}
                />
                <button
                  type="button"
                  onClick={() => setShowForgotPass2((v) => !v)}
                  className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
                >
                  {showForgotPass2 ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button type="submit" disabled={forgotBusy} className={primaryButtonClass}>
              <span>{forgotBusy ? 'Menyimpan...' : 'Simpan Sandi Baru & Masuk'}</span>
              <ArrowRight className="w-4 h-4 text-[#E8C55A] shrink-0" />
            </button>
          </form>
        )}
      </div>
    );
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
      setShowSuperadminInit(false);
      setNewPasscode('');
      setInfo(
        'Kata sandi Superadmin (SA-001) berhasil ditetapkan dan disinkronkan ke database. Silakan masuk menggunakan username superadmin atau ID SA-001.'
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
      const user = await loginStaf(stafIdentifier, stafPassword);
      onAuthenticated(user);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Autentikasi staf gagal.';
      console.error('[PortalLogin] Login staf gagal:', {
        identifier: stafIdentifier.trim(),
        error: message,
      });
      const normId = stafIdentifier.trim().toLowerCase().replace(/[\s-]+/g, '');
      const isSuperadminAttempt = normId === 'superadmin' || normId === 'sa001';
      if (
        !isLoadingAuthData &&
        dbVerified &&
        passcodeConfigured === false &&
        isSuperadminAttempt
      ) {
        setShowSuperadminInit(true);
      }
      setError(message);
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
      setSantriLoginFailed(false);
      onAuthenticated(user);
    } catch (err) {
      setSantriLoginFailed(true);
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
      setWaliLoginFailed(false);
      onAuthenticated(user);
    } catch (err) {
      setWaliLoginFailed(true);
      setError(err instanceof Error ? err.message : 'Autentikasi wali santri gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddAnotherWaliChild = () => {
    setError(null);
    const trimmedNis = regWaliNisAnak.trim();
    const trimmedNamaAnak = regWaliNamaAnak.trim();
    if (!trimmedNis || !trimmedNamaAnak || waliNisLookupStatus !== 'matched' || !waliMatchedSantri) {
      setError('Masukkan NIS anak yang valid dan cocok dengan Data Master terlebih dahulu.');
      return;
    }
    const lowerNis = trimmedNis.toLowerCase();
    if (waliAddedChildren.some((c) => c.nis.trim().toLowerCase() === lowerNis)) {
      setError('Ananda dengan NIS tersebut sudah ada di daftar anak tertaut.');
      return;
    }
    setWaliAddedChildren((prev) => [
      ...prev,
      {
        nis: waliMatchedSantri.nis,
        nama: waliMatchedSantri.nama,
        kelasAsrama: waliMatchedSantri.kelasAsrama,
      },
    ]);
    setRegWaliNisAnak('');
    setRegWaliNamaAnak('');
    setWaliMatchedSantri(null);
    setWaliNamaAutoFilled(false);
    setWaliNisLookupStatus('idle');
    setWaliLookupError(null);
    window.setTimeout(() => regWaliNisInputRef.current?.focus(), 0);
  };

  const handleRegisterWali = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    const trimmedNis = regWaliNisAnak.trim();
    const trimmedNamaAnak = regWaliNamaAnak.trim();
    const normMatch = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const hasPendingChildInput = Boolean(trimmedNis || trimmedNamaAnak);

    if (!regWaliNama.trim()) {
      setError('Nama lengkap wali wajib diisi.');
      return;
    }

    if (waliAddedChildren.length === 0 && (!trimmedNis || !trimmedNamaAnak)) {
      setError('NIS anak, nama lengkap anak, dan nama lengkap wali wajib diisi.');
      return;
    }

    if (hasPendingChildInput) {
      if (!trimmedNis || !trimmedNamaAnak) {
        setError('Lengkapi NIS dan Nama Lengkap Anak yang sedang diketik, atau kosongkan keduanya.');
        return;
      }
      if (waliNisLookupStatus === 'checking') {
        setError('Sedang memeriksa kecocokan NIS di Data Master. Mohon tunggu sebentar.');
        return;
      }
      if (waliNisLookupStatus === 'pendaftar_baru') {
        setError(
          'Data santri masih berstatus pendaftar baru. Aktivasi akun wali tersedia setelah santri resmi aktif.'
        );
        return;
      }
      if (waliNisLookupStatus === 'not_found') {
        setError('NIS belum ditemukan di Data Master. Pastikan NIS anak sesuai catatan pondok.');
        return;
      }
      if (
        waliMatchedSantri &&
        (waliMatchedSantri.nis.trim().toLowerCase() !== trimmedNis.toLowerCase() ||
          normMatch(waliMatchedSantri.nama) !== normMatch(trimmedNamaAnak))
      ) {
        setError('NIS dan Nama Lengkap Anak belum cocok dengan Data Master pesantren.');
        return;
      }
    }

    const combinedChildren: Array<{ nis: string; namaSantri: string }> = waliAddedChildren.map(
      (c) => ({ nis: c.nis, namaSantri: c.nama })
    );
    if (hasPendingChildInput) {
      const lowerNis = trimmedNis.toLowerCase();
      if (!combinedChildren.some((c) => c.nis.trim().toLowerCase() === lowerNis)) {
        combinedChildren.push({
          nis: waliMatchedSantri ? waliMatchedSantri.nis : trimmedNis,
          namaSantri: waliMatchedSantri ? waliMatchedSantri.nama : trimmedNamaAnak,
        });
      }
    }

    if (combinedChildren.length === 0) {
      setError('Minimal satu data anak wajib ditautkan.');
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
      const primaryChild = combinedChildren[0];
      const user = await apiRegisterWali({
        nis: primaryChild.nis,
        namaSantri: primaryChild.namaSantri,
        namaWali: regWaliNama.trim(),
        noWaWali: regWaliNoWa.trim() || undefined,
        password: regWaliPass,
        ...(combinedChildren.length > 1 ? { children: combinedChildren } : {}),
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

  const staffPasswordsMatch =
    staffNewPass.length >= 8 && staffNewPass === staffConfirmPass;

  const waliUsernamePreview = useMemo(
    () =>
      computeWaliUsernamePreview(
        regWaliNama,
        regWaliNisAnak || waliAddedChildren[0]?.nis || ''
      ),
    [regWaliNama, regWaliNisAnak, waliAddedChildren]
  );
  const waliPasswordsMatch =
    regWaliPass.length >= 8 && regWaliPass === regWaliConfirmPass;

  // Seragam & bersih untuk seluruh input dan select
  const uniformInputClass =
    'w-full min-h-[44px] h-12 lg:min-h-0 lg:h-auto lg:py-2 pl-11 pr-11 rounded-xl bg-slate-50/80 dark:bg-[#0A1914] border border-slate-200 dark:border-[#214237] text-sm lg:text-sm font-sans text-slate-800 dark:text-slate-100 placeholder:text-slate-500/80 dark:placeholder:text-white/45 placeholder:font-sans focus:bg-white dark:focus:bg-[#0D201A] focus:outline-none focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] lg:focus:border-[#D4AF37] dark:lg:focus:border-[#D4AF37] focus:ring-2 focus:ring-[#D4AF37]/40 dark:focus:ring-[#D4AF37]/50 lg:focus:ring-2 lg:focus:ring-[#D4AF37]/20 dark:lg:focus:ring-[#D4AF37]/25 focus-within:ring-1 focus-within:ring-[#D4AF37]/60 transition-all';
  const uniformPlainInputClass =
    'w-full min-h-[44px] h-12 lg:min-h-0 lg:h-auto lg:py-2 px-3.5 rounded-xl bg-slate-50/80 dark:bg-[#0A1914] border border-slate-200 dark:border-[#214237] text-sm lg:text-sm font-sans text-slate-800 dark:text-slate-100 placeholder:text-slate-500/80 dark:placeholder:text-white/45 placeholder:font-sans focus:bg-white dark:focus:bg-[#0D201A] focus:outline-none focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] lg:focus:border-[#D4AF37] dark:lg:focus:border-[#D4AF37] focus:ring-2 focus:ring-[#D4AF37]/40 dark:focus:ring-[#D4AF37]/50 lg:focus:ring-2 lg:focus:ring-[#D4AF37]/20 dark:lg:focus:ring-[#D4AF37]/25 focus-within:ring-1 focus-within:ring-[#D4AF37]/60 transition-all';
  const primaryButtonClass =
    'w-full min-h-[44px] h-12 lg:min-h-0 lg:h-auto lg:py-2.5 lg:mt-2.5 px-4 rounded-xl bg-gradient-to-r from-[#0B3D2E] via-[#104D3A] to-[#16634B] lg:from-[#0B3D2E] lg:via-[#115E46] lg:to-[#0B3D2E] lg:border lg:border-[#D4AF37]/40 text-white font-semibold text-sm lg:text-sm shadow-lg shadow-emerald-950/25 lg:shadow-[0_10px_28px_rgba(11,61,46,0.28)] dark:lg:shadow-[0_10px_28px_rgba(0,0,0,0.45)] hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2';

  const highlightedTab: LoginTab = activeTab === 'aktivasi' ? 'staf' : activeTab;

  return (
    <div className="relative min-h-[100dvh] lg:fixed lg:inset-0 lg:w-full lg:h-full lg:overflow-hidden w-full bg-gradient-to-br from-[#051F17] via-[#0B3D2E] to-[#13523F] dark:from-[#03120D] dark:via-[#071E16] dark:to-[#0C2F24] flex flex-col justify-center px-4 py-6 landscape:pt-14 md:landscape:py-8 lg:block lg:p-0 lg:pt-0 lg:py-0 lg:px-0 overflow-y-auto overflow-x-hidden transition-colors duration-200">
      {/* Tombol Mode Gelap / Terang di Pojok Kanan Atas */}
      <button
        type="button"
        onClick={() => setTheme(isDark ? 'light' : 'dark')}
        aria-label={isDark ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Gelap'}
        title={isDark ? 'Mode Terang' : 'Mode Gelap'}
        className="fixed top-4 right-4 z-20 lg:absolute lg:top-4 lg:right-5 lg:z-20 inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-[38px] px-3 py-1.5 rounded-xl bg-white/12 hover:bg-white/20 lg:bg-white/90 lg:hover:bg-white dark:bg-[#0D201A]/90 dark:hover:bg-[#132B23] dark:lg:bg-[#0B241D]/90 dark:lg:hover:bg-[#103329] text-white lg:text-[#0B3D2E] dark:text-[#E8C55A] dark:lg:text-[#E8C55A] border border-white/20 lg:border-emerald-900/15 dark:border-[#D4AF37]/40 dark:lg:border-[#D4AF37]/30 backdrop-blur-md text-xs font-semibold shadow-md lg:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60 transition-all cursor-pointer"
      >
        {isDark ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
        <span className="hidden sm:inline">{isDark ? 'Terang' : 'Gelap'}</span>
      </button>

      {/* Ornamen Geometris Islami Transparan Tipis */}
      <div
        className="fixed inset-0 pointer-events-none opacity-[0.06]"
        aria-hidden="true"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg width='56' height='56' viewBox='0 0 56 56' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' stroke='%23E8C55A' stroke-width='1'%3E%3Cpath d='M28 2L34 22L54 28L34 34L28 54L22 34L2 28L22 22Z'/%3E%3Crect x='18' y='18' width='20' height='20' transform='rotate(45 28 28)'/%3E%3Ccircle cx='28' cy='28' r='4'/%3E%3C/g%3E%3C/svg%3E\")",
        }}
      />

      {/* Pendar Cahaya Radial Emas Hangat */}
      <div
        className="pointer-events-none fixed top-10 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full bg-[#D4AF37]/15 blur-3xl lg:hidden"
        aria-hidden="true"
      />

      <div className="relative z-10 my-auto grid grid-cols-1 md:grid-cols-2 landscape:grid-cols-2 items-center gap-4 sm:gap-6 max-w-4xl w-full mx-auto lg:my-0 lg:max-w-none lg:fixed lg:inset-0 lg:grid lg:grid-cols-2 lg:w-full lg:h-full lg:overflow-hidden lg:items-stretch lg:gap-0">
        {/* Kolom Kiri: Identitas Pesantren */}
        <header className="flex flex-col items-center text-center max-w-md w-full mx-auto lg:max-w-none lg:mx-0 lg:relative lg:h-full lg:overflow-hidden lg:bg-gradient-to-br lg:from-[#051F17] lg:via-[#0B3D2E] lg:to-[#13523F] dark:lg:from-[#03120D] dark:lg:via-[#071E16] dark:lg:to-[#0C2F24] lg:flex lg:flex-col lg:items-center lg:justify-center lg:text-center lg:px-10 lg:py-6">
          <div
            className="hidden lg:block lg:absolute lg:inset-0 lg:pointer-events-none lg:opacity-[0.07]"
            aria-hidden="true"
            style={{
              backgroundImage:
                "url(\"data:image/svg+xml,%3Csvg width='56' height='56' viewBox='0 0 56 56' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' stroke='%23E8C55A' stroke-width='1'%3E%3Cpath d='M28 2L34 22L54 28L34 34L28 54L22 34L2 28L22 22Z'/%3E%3Crect x='18' y='18' width='20' height='20' transform='rotate(45 28 28)'/%3E%3Ccircle cx='28' cy='28' r='4'/%3E%3C/g%3E%3C/svg%3E\")",
            }}
          />
          <div
            className="hidden lg:block lg:absolute lg:inset-0 lg:pointer-events-none lg:z-0 lg:bg-[radial-gradient(circle_at_center,rgba(212,175,55,0.14)_0%,transparent_75%)]"
            aria-hidden="true"
          />

          <div className="flex flex-col items-center text-center lg:relative lg:z-10 lg:items-center lg:text-center">
            <div className="relative">
              <div
                className="absolute -inset-6 rounded-full bg-[#D4AF37]/15 blur-3xl pointer-events-none lg:hidden"
                aria-hidden="true"
              />
              <div className="relative w-20 h-20 md:w-28 md:h-28 landscape:w-20 landscape:h-20 lg:w-28 lg:h-28 lg:mx-auto lg:mb-4 flex items-center justify-center">
                <img
                  src="/logo-alhikam.png"
                  alt="Logo Pondok Pesantren Al-Hikam Kemayoran"
                  className="w-full h-full object-contain drop-shadow-[0_0_16px_rgba(212,175,55,0.45)]"
                />
              </div>
            </div>
            <h1 className="mt-3.5 sm:mt-4 lg:mt-0 font-sans font-extrabold text-2xl sm:text-3xl lg:text-3xl tracking-tight text-white">
              PORTAL AL-HIKAM
            </h1>
            <p className="mt-1 lg:mt-1.5 text-xs sm:text-sm lg:text-sm font-medium text-[#E8C55A]">
              Pondok Pesantren Al-Hikam Kemayoran
            </p>
            <p className="hidden md:block landscape:block mt-3 lg:mt-3 text-xs sm:text-sm text-emerald-100/80 max-w-xs lg:max-w-sm lg:mx-auto leading-relaxed">
              Sistem Informasi dan Manajemen Pesantren Terpadu untuk Santri, Wali Santri, Asatidz, dan Pengurus.
            </p>
          </div>

          <div className="hidden lg:hidden items-center justify-between w-full pt-4 border-t border-white/10 text-xs text-emerald-100/70">
            <span>Pondok Pesantren Al-Hikam Kemayoran</span>
            <span className="text-[#E8C55A]/80 font-medium">Terpadu &amp; Amanah</span>
          </div>
        </header>

        {/* Kolom Kanan: Kartu Form Login (Mobile/Tablet) & Panel Penuh (Desktop) */}
        <div className="w-full max-w-md mx-auto bg-white dark:bg-[#0D201A] rounded-3xl shadow-[0_24px_60px_rgba(0,0,0,0.35)] border border-white/20 dark:border-[#1E3B31] border-t-2 border-t-[#D4AF37]/80 p-5 sm:p-6 lg:max-w-none lg:mx-0 lg:w-full lg:h-full lg:overflow-hidden lg:relative lg:bg-[#F8FAFC] dark:lg:bg-[#071914] lg:flex lg:flex-col lg:items-center lg:justify-center lg:px-8 lg:py-4 lg:rounded-none lg:shadow-none lg:border-t-0 lg:border-r-0 lg:border-b-0 lg:border-l lg:border-[#D4AF37]/25">
          {/* Pendar cahaya radial halus khusus layar lebar lg: */}
          <div
            className="hidden lg:block lg:pointer-events-none lg:absolute lg:inset-0 lg:z-0"
            aria-hidden="true"
            style={{
              background: isDark
                ? 'radial-gradient(circle at 86% 12%, rgba(212, 175, 55, 0.10) 0%, rgba(16, 185, 129, 0.08) 32%, transparent 65%)'
                : 'radial-gradient(circle at 86% 12%, rgba(212, 175, 55, 0.14) 0%, rgba(11, 61, 46, 0.06) 35%, transparent 68%)',
            }}
          />

          <div className="w-full lg:relative lg:z-10 lg:w-full lg:max-w-[460px] lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto no-scrollbar lg:px-7 lg:py-5 lg:my-auto lg:rounded-2xl lg:border lg:border-emerald-900/10 dark:lg:border-[#D4AF37]/20 lg:bg-white/90 dark:lg:bg-[#0B241D]/80 lg:backdrop-blur-md lg:shadow-[0_20px_50px_rgba(0,0,0,0.25)]">
            <h2 className="hidden lg:block text-center font-sans text-base font-bold text-[#0B3D2E] dark:text-white lg:mb-3">
              Masuk ke Portal
            </h2>

        {/* Pemilih 3 Ranah: Santri · Wali · Staf */}
        <div
          className="grid grid-cols-3 gap-1.5 bg-slate-100/90 dark:bg-[#081611] p-1.5 rounded-2xl mb-4 lg:p-1 lg:mb-3 border border-transparent dark:border-[#19332A]"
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
            const active = highlightedTab === ranah.id;
            return (
              <button
                key={ranah.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchTab(ranah.id)}
                className={`min-h-[44px] lg:min-h-0 px-2 py-2 lg:py-1.5 rounded-xl text-xs sm:text-sm lg:text-xs font-semibold flex items-center justify-center gap-1.5 transition-all duration-200 cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-md lg:border lg:border-[#D4AF37]/65 dark:lg:border-[#D4AF37]/70'
                    : 'text-slate-600 dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-emerald-200 lg:border lg:border-transparent'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-[#E8C55A]' : 'text-slate-500 dark:text-slate-400'
                  }`}
                />
                <span>{ranah.label}</span>
              </button>
            );
          })}
        </div>

        {externalNotice && (
          <div
            role="alert"
            className="mb-4 lg:mb-2 p-3.5 lg:p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700/60 text-xs text-amber-900 dark:text-amber-200 leading-relaxed"
          >
            {externalNotice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 lg:mb-2 p-3.5 lg:p-2.5 rounded-xl bg-red-50 dark:bg-rose-950/60 border border-red-200 dark:border-rose-800/60 text-xs text-red-800 dark:text-rose-200 leading-relaxed"
          >
            {error}
          </div>
        )}

        {info && (
          <div className="mb-4 lg:mb-2 p-3.5 lg:p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-700/60 text-xs text-[#0B3D2E] dark:text-emerald-200 leading-relaxed">
            {info}
          </div>
        )}

        {/* =============================================================== */}
        {/* A. RANAH SANTRI                                                 */}
        {/* =============================================================== */}
        {activeTab === 'santri' && (
          <div className="space-y-4 lg:space-y-2.5">
            {santriMode === 'masuk' && (
              <form
                onSubmit={handleSantriLogin}
                className="space-y-3.5 lg:space-y-2.5"
              >
                <div>
                  <label
                    htmlFor="santri-identifier"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5 lg:text-xs lg:mb-1"
                  >
                    Username atau NIS
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                      <User className="w-4 h-4" />
                    </span>
                    <input
                      id="santri-identifier"
                      type="text"
                      required
                      value={santriIdentifier}
                      onChange={(e) => setSantriIdentifier(e.target.value)}
                      placeholder="Username atau NIS santri"
                      className={uniformInputClass}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="santri-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5 lg:text-xs lg:mb-1"
                  >
                    Kata Sandi
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                      <Lock className="w-4 h-4" />
                    </span>
                    <input
                      id="santri-password"
                      type={showSantriLoginPass ? 'text' : 'password'}
                      required
                      value={santriPassword}
                      onChange={(e) => setSantriPassword(e.target.value)}
                      placeholder="Masukkan kata sandi"
                      className={uniformInputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowSantriLoginPass((v) => !v)}
                      aria-label={
                        showSantriLoginPass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'
                      }
                      className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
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
                  <span>{submitting ? 'Memverifikasi...' : 'Masuk Portal'}</span>
                  <ArrowRight className="w-4 h-4 text-[#E8C55A] shrink-0" />
                </button>

                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => openForgotPassword('santri', santriIdentifier)}
                    className={`inline-flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                      santriLoginFailed
                        ? 'w-full px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700/70 text-[#855200] dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                        : 'text-[#0B3D2E] dark:text-[#E8C55A] hover:underline'
                    }`}
                  >
                    <KeyRound className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {santriLoginFailed
                        ? 'Lupa sandi? Minta aktivasi ke Pengurus →'
                        : 'Lupa Sandi?'}
                    </span>
                  </button>
                </div>

                <div className="pt-1 lg:pt-0 lg:mt-1 text-center text-xs lg:text-xs text-slate-600 dark:text-slate-300">
                  Santri baru belum punya akun?{' '}
                  <button
                    type="button"
                    onClick={() => switchSantriMode('buat_akun')}
                    className="font-bold text-[#0B3D2E] dark:text-[#E8C55A] hover:text-[#155742] dark:hover:text-[#F1D57A] hover:underline cursor-pointer"
                  >
                    Buat Akun Mandiri →
                  </button>
                </div>
              </form>
            )}

            {santriMode === 'lupa_sandi' && renderForgotPasswordPanel('santri')}

            {santriMode === 'buat_akun' && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => switchSantriMode('masuk')}
                    className="inline-flex items-center gap-1.5 font-semibold text-[#0B3D2E] dark:text-[#E8C55A] hover:underline cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Sudah punya akun? Masuk di sini</span>
                  </button>
                </div>

                {/* Stepper 1 · 2 */}
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0A1914] border border-slate-200 dark:border-[#1E3B31]">
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs ${
                        !verifiedSantri
                          ? 'bg-[#0B3D2E] dark:bg-[#D4AF37] text-white dark:text-[#071410]'
                          : 'bg-emerald-100 dark:bg-emerald-950 text-[#0B3D2E] dark:text-emerald-300'
                      }`}
                    >
                      1
                    </span>
                    <span
                      className={`font-semibold ${
                        !verifiedSantri
                          ? 'text-[#0B3D2E] dark:text-[#E8C55A]'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Verifikasi
                    </span>
                    <span className="text-slate-300 dark:text-slate-600 font-bold">·</span>
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs ${
                        verifiedSantri
                          ? 'bg-[#0B3D2E] dark:bg-[#D4AF37] text-white dark:text-[#071410]'
                          : 'bg-slate-200 dark:bg-[#152E25] text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      2
                    </span>
                    <span
                      className={`font-semibold ${
                        verifiedSantri
                          ? 'text-[#0B3D2E] dark:text-[#E8C55A]'
                          : 'text-slate-500 dark:text-slate-400'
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
                    className="shrink-0 min-w-[34px] min-h-[34px] p-1.5 rounded-xl border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#0B3D2E] dark:text-[#E8C55A] hover:bg-slate-50 dark:hover:bg-[#132B23] cursor-pointer disabled:opacity-50 flex items-center justify-center"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingOptions ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                {!verifiedSantri ? (
                  <form onSubmit={handleVerifyOnboarding} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="onb-daerah"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                        >
                          Daerah / Asrama
                        </label>
                        <CustomSelect
                          id="onb-daerah"
                          disabled={loadingOptions}
                          value={selectedDaerahId}
                          placeholder={loadingOptions ? 'Memuat asrama...' : 'Pilih Asrama'}
                          ariaLabel="Daerah atau Asrama"
                          onChange={(val) => {
                            setSelectedDaerahId(val);
                            setSelectedKamarId('');
                            setSelectedSantriId('');
                            setVerifiedSantri(null);
                            setError(null);
                          }}
                          options={(onboardingOptions?.daerah ?? []).map((d) => ({
                            value: d.id,
                            label: `${d.namaDaerah} (${d.komplek})`,
                          }))}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="onb-kamar"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                        >
                          Kamar
                        </label>
                        <CustomSelect
                          id="onb-kamar"
                          disabled={!selectedDaerahId || loadingOptions}
                          value={selectedKamarId}
                          placeholder={selectedDaerahId ? 'Pilih Kamar' : 'Pilih Asrama dulu'}
                          ariaLabel="Kamar"
                          onChange={(val) => {
                            setSelectedKamarId(val);
                            setSelectedSantriId('');
                            setVerifiedSantri(null);
                            setError(null);
                          }}
                          options={filteredKamarList.map((k) => ({
                            value: k.id,
                            label: `Kamar ${k.namaKamar}`,
                          }))}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="onb-santri"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                        >
                          Nama Santri
                        </label>
                        <CustomSelect
                          id="onb-santri"
                          disabled={!selectedKamarId}
                          value={selectedSantriId}
                          placeholder={
                            !selectedKamarId
                              ? 'Pilih Kamar dulu'
                              : filteredSantriList.length === 0
                                ? 'Tidak ada santri baru'
                                : 'Pilih Nama'
                          }
                          ariaLabel="Nama Santri"
                          onChange={(val) => {
                            setSelectedSantriId(val);
                            setVerifiedSantri(null);
                            setError(null);
                          }}
                          options={filteredSantriList.map((s) => ({
                            value: s.id,
                            label: `${s.nama} (${s.jenjang})`,
                          }))}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="onb-nis"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                        >
                          NIS Santri
                        </label>
                        <div className="relative">
                          <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                            <Hash className="w-4 h-4" />
                          </span>
                          <input
                            id="onb-nis"
                            type="text"
                            required
                            value={onboardingNis}
                            onChange={(e) => setOnboardingNis(e.target.value)}
                            placeholder="Contoh: 202401024"
                            className={uniformInputClass}
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting || !selectedSantriId || !onboardingNis.trim()}
                      className={primaryButtonClass}
                    >
                      <UserCheck className="w-4 h-4 text-[#E8C55A] shrink-0" />
                      <span>{submitting ? 'Memverifikasi NIS...' : 'Lanjut Verifikasi'}</span>
                      <ArrowRight className="w-4 h-4 text-[#E8C55A] shrink-0" />
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleCompleteOnboarding} className="space-y-3.5">
                    <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-300">
                            Terverifikasi · {verifiedSantri.santri.asrama} Kamar{' '}
                            {verifiedSantri.santri.kamar}
                          </div>
                          <div className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-100 mt-0.5 truncate">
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
                          className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] underline cursor-pointer shrink-0"
                        >
                          Ganti
                        </button>
                      </div>

                      <div className="p-2.5 rounded-xl bg-white dark:bg-[#0A1914] border border-emerald-200 dark:border-[#214237] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Username 2 Kata Anda:
                          </div>
                          <div className="text-sm font-bold text-[#0B3D2E] dark:text-[#E8C55A] truncate">
                            {verifiedSantri.suggestedUsername}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyUsername(verifiedSantri.suggestedUsername)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl border border-slate-200 dark:border-[#214237] bg-slate-50 dark:bg-[#132B23] hover:bg-slate-100 dark:hover:bg-[#1B3D32] text-xs font-semibold text-[#0B3D2E] dark:text-emerald-100 cursor-pointer shrink-0"
                        >
                          {copiedUsername ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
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
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                        >
                          Buat Kata Sandi
                        </label>
                        <div className="relative">
                          <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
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
                            className={uniformInputClass}
                          />
                          <button
                            type="button"
                            onClick={() => setShowOnboardingPass1((v) => !v)}
                            aria-label={
                              showOnboardingPass1 ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'
                            }
                            className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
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
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                        >
                          Ulangi Kata Sandi
                        </label>
                        <div className="relative">
                          <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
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
                            className={uniformInputClass}
                          />
                          <button
                            type="button"
                            onClick={() => setShowOnboardingPass2((v) => !v)}
                            aria-label={
                              showOnboardingPass2
                                ? 'Sembunyikan konfirmasi kata sandi'
                                : 'Lihat konfirmasi kata sandi'
                            }
                            className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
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
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0A1914] border border-slate-200 dark:border-[#1E3B31]">
                        <span
                          className={
                            onboardingPass.length >= 8
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          {onboardingPass.length >= 8
                            ? 'Minimal 8 karakter terpenuhi'
                            : `Panjang ${onboardingPass.length}/8 karakter`}
                        </span>
                        {onboardingConfirmPass.length > 0 && (
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              passwordsMatch
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-700 dark:text-rose-400'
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
                      <UserPlus className="w-4 h-4 text-[#E8C55A] shrink-0" />
                      <span>
                        {submitting ? 'Membuat Akun...' : 'Buat Akun & Masuk Portal'}
                      </span>
                      <ArrowRight className="w-4 h-4 text-[#E8C55A] shrink-0" />
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        )}

        {/* =============================================================== */}
        {/* B. RANAH WALI SANTRI                                            */}
        {/* =============================================================== */}
        {activeTab === 'wali' && (
          <div className="space-y-4 lg:space-y-2.5">
            {waliMode === 'masuk' && (
              <form
                onSubmit={handleWaliLogin}
                className="space-y-3.5 lg:space-y-2.5"
              >
                <div>
                  <label
                    htmlFor="wali-identifier"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5 lg:text-xs lg:mb-1"
                  >
                    Username Wali atau NIS Anak
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                      <User className="w-4 h-4" />
                    </span>
                    <input
                      id="wali-identifier"
                      type="text"
                      required
                      value={waliIdentifier}
                      onChange={(e) => setWaliIdentifier(e.target.value)}
                      placeholder="Username wali atau NIS anak"
                      className={uniformInputClass}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="wali-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5 lg:text-xs lg:mb-1"
                  >
                    Kata Sandi
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                      <Lock className="w-4 h-4" />
                    </span>
                    <input
                      id="wali-password"
                      type={showWaliLoginPass ? 'text' : 'password'}
                      required
                      value={waliPassword}
                      onChange={(e) => setWaliPassword(e.target.value)}
                      placeholder="Masukkan kata sandi"
                      className={uniformInputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowWaliLoginPass((v) => !v)}
                      aria-label={
                        showWaliLoginPass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'
                      }
                      className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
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
                  <span>{submitting ? 'Memverifikasi...' : 'Masuk Portal Wali'}</span>
                  <ArrowRight className="w-4 h-4 text-[#E8C55A] shrink-0" />
                </button>

                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => openForgotPassword('wali_santri', waliIdentifier)}
                    className={`inline-flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                      waliLoginFailed
                        ? 'w-full px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700/70 text-[#855200] dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                        : 'text-[#0B3D2E] dark:text-[#E8C55A] hover:underline'
                    }`}
                  >
                    <KeyRound className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {waliLoginFailed
                        ? 'Lupa sandi? Minta aktivasi ke Pengurus →'
                        : 'Lupa Sandi?'}
                    </span>
                  </button>
                </div>

                <div className="pt-1 lg:pt-0 lg:mt-1 text-center text-xs lg:text-xs text-slate-600 dark:text-slate-300 flex flex-col items-center gap-0.5">
                  <span>Wali santri belum punya akun?</span>
                  <button
                    type="button"
                    onClick={() => switchWaliMode('buat_akun')}
                    className="font-bold text-[#0B3D2E] dark:text-[#E8C55A] hover:text-[#155742] dark:hover:text-[#F1D57A] hover:underline cursor-pointer"
                  >
                    Buat Akun Mandiri →
                  </button>
                </div>
              </form>
            )}

            {waliMode === 'lupa_sandi' && renderForgotPasswordPanel('wali_santri')}

            {waliMode === 'buat_akun' && (
              <form onSubmit={handleRegisterWali} className="space-y-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => switchWaliMode('masuk')}
                    className="inline-flex items-center gap-1.5 font-semibold text-[#0B3D2E] dark:text-[#E8C55A] hover:underline cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Sudah punya akun wali? Masuk di sini</span>
                  </button>
                </div>

                <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-[11px] text-[#0B3D2E] dark:text-emerald-200 leading-relaxed">
                  Masukkan <span className="font-semibold">NIS</span> dan{' '}
                  <span className="font-semibold">Nama Lengkap Anak</span> sesuai Data Master pondok
                  untuk menautkan akun wali secara aman.
                </div>

                <div className="space-y-2">
                  {waliAddedChildren.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 space-y-1.5">
                      <div className="text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-200">
                        Anak Tertaut ({waliAddedChildren.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {waliAddedChildren.map((child) => (
                          <span
                            key={child.nis}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-[#0D201A] border border-emerald-200 dark:border-emerald-800/70 text-[11px] font-medium text-[#0B3D2E] dark:text-emerald-100"
                          >
                            <span>
                              {child.nama} ({child.nis})
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setWaliAddedChildren((prev) =>
                                  prev.filter((c) => c.nis !== child.nis)
                                )
                              }
                              aria-label={`Hapus ${child.nama} dari daftar`}
                              className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="reg-wali-nis"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                      >
                        {waliAddedChildren.length > 0 ? 'NIS Anak Berikutnya (Opsional)' : 'NIS Anak'}
                      </label>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                          <Hash className="w-4 h-4" />
                        </span>
                        <input
                          ref={regWaliNisInputRef}
                          id="reg-wali-nis"
                          type="text"
                          required={waliAddedChildren.length === 0}
                          value={regWaliNisAnak}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setRegWaliNisAnak(nextVal);
                            if (
                              waliMatchedSantri &&
                              nextVal.trim().toLowerCase() !==
                                waliMatchedSantri.nis.trim().toLowerCase()
                            ) {
                              setWaliMatchedSantri(null);
                              if (waliNamaAutoFilled) {
                                setRegWaliNamaAnak('');
                                setWaliNamaAutoFilled(false);
                              }
                            }
                          }}
                          placeholder="Contoh: 202401024"
                          className={uniformInputClass}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="reg-wali-nama-anak"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                        >
                          Nama Lengkap Anak
                        </label>
                        {waliNamaAutoFilled && waliMatchedSantri && (
                          <button
                            type="button"
                            onClick={() => {
                              setRegWaliNisAnak('');
                              setRegWaliNamaAnak('');
                              setWaliMatchedSantri(null);
                              setWaliNamaAutoFilled(false);
                              setWaliNisLookupStatus('idle');
                              setError(null);
                              window.setTimeout(() => regWaliNisInputRef.current?.focus(), 0);
                            }}
                            className="text-[11px] font-semibold text-[#0B3D2E] dark:text-[#E8C55A] hover:underline cursor-pointer"
                          >
                            Ubah / Reset
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                          <GraduationCap className="w-4 h-4" />
                        </span>
                        <input
                          id="reg-wali-nama-anak"
                          type="text"
                          required={waliAddedChildren.length === 0 || Boolean(regWaliNisAnak.trim())}
                          readOnly={waliNamaAutoFilled}
                          value={regWaliNamaAnak}
                          onChange={(e) => setRegWaliNamaAnak(e.target.value)}
                          placeholder="Otomatis terisi dari NIS"
                          className={`${uniformInputClass} ${
                            waliNamaAutoFilled
                              ? 'bg-emerald-50/80 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700/70 text-[#0B3D2E] dark:text-emerald-100 font-medium cursor-not-allowed'
                              : ''
                          }`}
                        />
                        {waliNamaAutoFilled && (
                          <span
                            className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-emerald-600 dark:text-emerald-400 pointer-events-none"
                            title="Terverifikasi otomatis dari Data Master"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {waliNisLookupStatus === 'checking' && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
                      Mencari kecocokan NIS di Data Master...
                    </p>
                  )}
                  {waliNisLookupStatus === 'matched' && waliMatchedSantri && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-[11px] text-[#0B3D2E] dark:text-emerald-200 leading-snug">
                      <div className="flex items-start gap-1.5 min-w-0">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>
                          Cocok dengan Data Master:{' '}
                          <span className="font-semibold">{waliMatchedSantri.nama}</span>
                          {waliMatchedSantri.kelasAsrama ? (
                            <>
                              {' '}
                              • <span>{waliMatchedSantri.kelasAsrama}</span>
                            </>
                          ) : null}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddAnotherWaliChild}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <UserPlus className="w-3 h-3 text-[#E8C55A]" />
                        <span>+ Tambah Anak</span>
                      </button>
                    </div>
                  )}
                  {waliNisLookupStatus === 'pendaftar_baru' && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 px-1">
                      Data santri masih berstatus pendaftar baru. Aktivasi akun wali tersedia setelah santri resmi aktif.
                    </p>
                  )}
                  {waliNisLookupStatus === 'not_found' && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
                      NIS belum ditemukan di Data Master
                    </p>
                  )}
                  {waliNisLookupStatus === 'error' && (
                    <p className="text-[11px] text-rose-700 dark:text-rose-300 px-1">
                      Gagal mengambil data santri: {waliLookupError || 'Silakan coba lagi.'}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="reg-wali-nama"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                    >
                      Nama Lengkap Wali
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                        <User className="w-4 h-4" />
                      </span>
                      <input
                        id="reg-wali-nama"
                        type="text"
                        required
                        value={regWaliNama}
                        onChange={(e) => setRegWaliNama(e.target.value)}
                        placeholder="Nama lengkap wali"
                        className={uniformInputClass}
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-wali-wa"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                    >
                      No. WhatsApp <span className="font-normal text-slate-400">(Opsional)</span>
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                        <Phone className="w-4 h-4" />
                      </span>
                      <input
                        id="reg-wali-wa"
                        type="tel"
                        value={regWaliNoWa}
                        onChange={(e) => setRegWaliNoWa(e.target.value)}
                        placeholder="0812xxxxxxxx"
                        className={uniformInputClass}
                      />
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-gradient-to-br from-emerald-50/70 to-amber-50/60 dark:from-emerald-950/50 dark:to-amber-950/30 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Preview Username Pribadi 2 Kata:
                    </div>
                    <div className="text-sm font-bold text-[#0B3D2E] dark:text-[#E8C55A] truncate mt-0.5">
                      {waliUsernamePreview || 'Ketik nama lengkap wali di atas'}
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
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#0A1914] border border-emerald-200 dark:border-[#214237] text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-100 hover:bg-emerald-50 dark:hover:bg-[#132B23] cursor-pointer shrink-0"
                    >
                      {copiedWaliUser ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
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

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="reg-wali-pass1"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                    >
                      Buat Kata Sandi
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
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
                        className={uniformInputClass}
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegWaliPass1((v) => !v)}
                        aria-label={
                          showRegWaliPass1 ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'
                        }
                        className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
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
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                    >
                      Konfirmasi Sandi
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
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
                        className={uniformInputClass}
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegWaliPass2((v) => !v)}
                        aria-label={
                          showRegWaliPass2
                            ? 'Sembunyikan konfirmasi kata sandi'
                            : 'Lihat konfirmasi kata sandi'
                        }
                        className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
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
                        regWaliPass.length >= 8
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {regWaliPass.length >= 8
                        ? '✓ Panjang sandi memenuhi syarat'
                        : 'Minimal 8 karakter'}
                    </span>
                    {regWaliConfirmPass.length > 0 && (
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          waliPasswordsMatch
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-700 dark:text-rose-400'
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
                  <UserPlus className="w-4 h-4 text-[#E8C55A] shrink-0" />
                  <span>
                    {submitting
                      ? 'Mengaktifkan Akun Wali...'
                      : 'Aktifkan Akun & Masuk Portal Wali'}
                  </span>
                  <ArrowRight className="w-4 h-4 text-[#E8C55A] shrink-0" />
                </button>

                <div className="pt-0.5 text-center text-xs text-slate-600 dark:text-slate-300">
                  Sudah punya akun wali?{' '}
                  <button
                    type="button"
                    onClick={() => switchWaliMode('masuk')}
                    className="font-bold text-[#0B3D2E] dark:text-[#E8C55A] hover:text-[#155742] dark:hover:text-[#F1D57A] hover:underline cursor-pointer"
                  >
                    Masuk di sini
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* =============================================================== */}
        {/* C. RANAH STAF (DEWAN PENGASUH / PENGURUS / ASATIDZ)             */}
        {/* =============================================================== */}
        {activeTab === 'staf' && stafMode === 'masuk' && (
          <div className="space-y-4">
            {!isLoadingAuthData &&
              dbVerified &&
              passcodeConfigured === false &&
              showSuperadminInit && (
                <form
                  onSubmit={handleSetupPasscode}
                  className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 space-y-2.5"
                >
                  <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    Inisialisasi Kata Sandi Superadmin (SA-001)
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                    Database belum memiliki kata sandi awal. Tetapkan kata sandi akun Superadmin (
                    <span className="font-mono font-semibold">SA-001</span>) untuk mulai mengelola portal.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="password"
                      required
                      minLength={8}
                      maxLength={72}
                      value={newPasscode}
                      onChange={(e) => setNewPasscode(e.target.value)}
                      placeholder="Minimal 8 karakter"
                      className={uniformPlainInputClass}
                    />
                    <button
                      type="submit"
                      disabled={submitting}
                      className="shrink-0 min-h-[42px] px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {submitting ? 'Menyimpan...' : 'Aktifkan SA-001'}
                    </button>
                  </div>
                </form>
              )}
            <form
              onSubmit={handleStafLogin}
              className="space-y-3.5 lg:space-y-2.5"
            >
              <div>
                <label
                  htmlFor="staf-identifier"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5 lg:text-xs lg:mb-1"
                >
                  Username atau ID Staf
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                    <User className="w-4 h-4" />
                  </span>
                  <input
                    id="staf-identifier"
                    type="text"
                    required
                    value={stafIdentifier}
                    onChange={(e) => setStafIdentifier(e.target.value)}
                    placeholder="Username atau ID staf"
                    className={uniformInputClass}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="staf-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5 lg:text-xs lg:mb-1"
                >
                  Kata Sandi
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                    <Lock className="w-4 h-4" />
                  </span>
                  <input
                    id="staf-password"
                    type={showStafPass ? 'text' : 'password'}
                    required
                    value={stafPassword}
                    onChange={(e) => setStafPassword(e.target.value)}
                    placeholder="Masukkan kata sandi"
                    className={uniformInputClass}
                  />
                  <button
                    type="button"
                    onClick={() => setShowStafPass((v) => !v)}
                    aria-label={showStafPass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
                  >
                    {showStafPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className={primaryButtonClass}
              >
                <span>{submitting ? 'Memverifikasi...' : 'Masuk Portal Staf'}</span>
                <ArrowRight className="w-4 h-4 text-[#E8C55A] shrink-0" />
              </button>

              <div className="pt-1 lg:pt-0 lg:mt-2 text-center text-xs lg:text-xs text-slate-600 dark:text-slate-300 flex flex-col items-center gap-0.5">
                <span>Staf baru belum punya akun?</span>
                <button
                  type="button"
                  onClick={() => switchStafMode('aktivasi_staf')}
                  className="font-bold text-[#0B3D2E] dark:text-[#E8C55A] hover:text-[#155742] dark:hover:text-[#F1D57A] hover:underline cursor-pointer"
                >
                  Buat Akun Mandiri →
                </button>
              </div>
            </form>
          </div>
        )}

        {activeTab === 'staf' && stafMode === 'aktivasi_staf' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-[#19332A]">
              <div>
                <h2 className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-100">
                  Aktivasi Akun Mandiri Staf Pesantren
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Pilih ranah dan nama Anda dari Master SDM.
                </p>
              </div>
              <button
                type="button"
                onClick={() => switchStafMode('masuk')}
                className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#132B23] hover:bg-slate-200 dark:hover:bg-[#1B3D32] text-xs font-semibold text-[#0B3D2E] dark:text-emerald-100 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Masuk</span>
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                1. Pilih Ranah Kepengurusan / Tugas
              </label>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 dark:bg-[#081611] rounded-xl">
                {(
                  [
                    { id: 'dewan_pengasuh', label: 'Pengasuh' },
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
                        ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-emerald-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="staff-select-sdm"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  2. Pilih Nama Anda (Master SDM)
                </label>
                <button
                  type="button"
                  onClick={handleRefreshSdm}
                  disabled={loadingStaffOptions}
                  aria-label="Muat ulang daftar SDM dari server"
                  className="relative z-20 inline-flex items-center gap-1 py-1 px-2 -mr-2 rounded-lg text-[11px] font-semibold text-[#0B3D2E] dark:text-[#E8C55A] hover:text-[#9A721A] hover:bg-emerald-50/80 dark:hover:bg-emerald-950/60 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingStaffOptions ? 'animate-spin' : ''}`} />
                  <span>{loadingStaffOptions ? 'Memuat...' : 'Muat Ulang'}</span>
                </button>
              </div>
              <CustomSelect
                id="staff-select-sdm"
                value={selectedStaffId}
                disabled={loadingStaffOptions}
                placeholder={
                  loadingStaffOptions
                    ? 'Memuat daftar SDM...'
                    : filteredStaffOptions.length === 0
                    ? 'Semua SDM ranah ini sudah aktif'
                    : 'Pilih Nama Anda'
                }
                ariaLabel="Pilih Nama Anda (Master SDM)"
                onChange={(val) => void handleSelectStaffOption(val)}
                options={filteredStaffOptions.map((st) => ({
                  value: st.id,
                  label: `${st.nama} · ${st.jabatan}`,
                }))}
              />
              {!loadingStaffOptions && filteredStaffOptions.length === 0 && (
                <p className="text-[11px] text-[#9A721A] dark:text-amber-400 mt-1.5">
                  Belum ada SDM menunggu aktivasi pada ranah ini. Hubungi Superadmin jika nama
                  Anda belum terdaftar.
                </p>
              )}
            </div>

            {loadingStaffPreview && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0A1914] border border-slate-200 dark:border-[#1E3B31] text-xs text-slate-500 dark:text-slate-400">
                Mempersiapkan profil &amp; username 2 kata otomatis...
              </div>
            )}

            {staffPreview && (
              <form onSubmit={handleCompleteStaffActivation} className="space-y-3.5">
                <div className="p-3.5 rounded-2xl bg-gradient-to-br from-emerald-50/70 to-amber-50/60 dark:from-emerald-950/50 dark:to-amber-950/30 border border-emerald-200 dark:border-emerald-800/70 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-300">
                        Identitas Terverifikasi
                      </div>
                      <div className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-100 truncate">
                        {staffPreview.staff.nama}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        ID {staffPreview.staff.nip} · {staffPreview.staff.jabatan}
                      </div>
                    </div>
                    <UserCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  </div>

                  <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-800/60 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        Username Otomatis (2 Kata):
                      </div>
                      <div className="text-sm font-bold text-[#0B3D2E] dark:text-[#E8C55A]">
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
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#0A1914] border border-emerald-200 dark:border-[#214237] text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-100 hover:bg-emerald-50 dark:hover:bg-[#132B23] cursor-pointer"
                    >
                      {copiedStaffUser ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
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

                {staffRanah === 'pengurus' && (
                  <div className="space-y-2.5">
                    <div>
                      <label
                        htmlFor="staff-bidang-select"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                      >
                        3. Pilih Bidang Kepengurusan
                      </label>
                      <CustomSelect
                        id="staff-bidang-select"
                        value={staffBidangChoice}
                        ariaLabel="Pilih Bidang Kepengurusan"
                        onChange={(val) => setStaffBidangChoice(val)}
                        options={[
                          ...PENGURUS_BIDANG_OPTIONS.map((opt) => ({
                            value: opt,
                            label: opt,
                          })),
                          { value: 'LAINNYA', label: 'Lainnya (Tulis Bidang Manual)' },
                        ]}
                      />
                    </div>

                    {staffBidangChoice === 'LAINNYA' && (
                      <div>
                        <label
                          htmlFor="staff-bidang-manual"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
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
                          placeholder="Bidang kepengurusan"
                          className={uniformPlainInputClass}
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="staff-pass1"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                    >
                      Buat Kata Sandi
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                        <Lock className="w-4 h-4" />
                      </span>
                      <input
                        id="staff-pass1"
                        type={showStaffPass1 ? 'text' : 'password'}
                        minLength={8}
                        maxLength={72}
                        required
                        value={staffNewPass}
                        onChange={(e) => setStaffNewPass(e.target.value)}
                        placeholder="Minimal 8 karakter"
                        className={uniformInputClass}
                      />
                      <button
                        type="button"
                        onClick={() => setShowStaffPass1((v) => !v)}
                        aria-label="Tampilkan kata sandi"
                        className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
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
                    <label
                      htmlFor="staff-pass2"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                    >
                      Konfirmasi Sandi
                    </label>
                    <div className="relative">
                      <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                        <Lock className="w-4 h-4" />
                      </span>
                      <input
                        id="staff-pass2"
                        type={showStaffPass2 ? 'text' : 'password'}
                        minLength={8}
                        maxLength={72}
                        required
                        value={staffConfirmPass}
                        onChange={(e) => setStaffConfirmPass(e.target.value)}
                        placeholder="Ulangi sandi baru"
                        className={uniformInputClass}
                      />
                      <button
                        type="button"
                        onClick={() => setShowStaffPass2((v) => !v)}
                        aria-label="Tampilkan konfirmasi kata sandi"
                        className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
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
                        staffNewPass.length >= 8
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {staffNewPass.length >= 8
                        ? '✓ Panjang sandi memenuhi syarat'
                        : 'Minimal 8 karakter'}
                    </span>
                    {staffConfirmPass.length > 0 && (
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          staffPasswordsMatch
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-700 dark:text-rose-400'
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
                  <UserPlus className="w-4 h-4 text-[#E8C55A] shrink-0" />
                  <span>
                    {submitting ? 'Mengaktifkan Akun...' : 'Aktifkan Akun & Masuk Portal'}
                  </span>
                  <ArrowRight className="w-4 h-4 text-[#E8C55A] shrink-0" />
                </button>
              </form>
            )}
          </div>
        )}

        {/* =============================================================== */}
        {/* D. AKTIVASI KODE PENGURUS (KHUSUS JALUR STAF)                   */}
        {/* =============================================================== */}
        {activeTab === 'aktivasi' && (
          <form onSubmit={handleActivate} className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex p-1 bg-slate-100 dark:bg-[#081611] rounded-xl">
                <button
                  type="button"
                  onClick={() => setAktivasiJenis('santri')}
                  className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                    aktivasiJenis === 'santri'
                      ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Santri
                </button>
                <button
                  type="button"
                  onClick={() => setAktivasiJenis('wali_santri')}
                  className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                    aktivasiJenis === 'wali_santri'
                      ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Wali Santri
                </button>
              </div>
              <button
                type="button"
                onClick={() => switchTab('staf')}
                className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] underline cursor-pointer"
              >
                Kembali ke Staf
              </button>
            </div>

            {aktivasiJenis === 'santri' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Nama Lengkap Santri
                  </label>
                  <input
                    type="text"
                    required
                    value={aktNamaSantri}
                    onChange={(e) => setAktNamaSantri(e.target.value)}
                    placeholder="Nama sesuai catatan"
                    className={uniformPlainInputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    NIS Santri
                  </label>
                  <input
                    type="text"
                    required
                    value={aktNisSantri}
                    onChange={(e) => setAktNisSantri(e.target.value)}
                    placeholder="Contoh: 202401024"
                    className={uniformPlainInputClass}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Nama Lengkap Wali
                  </label>
                  <input
                    type="text"
                    required
                    value={aktNamaWali}
                    onChange={(e) => setAktNamaWali(e.target.value)}
                    placeholder="Nama wali terdaftar"
                    className={uniformPlainInputClass}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      Nama Lengkap Anak
                    </label>
                    <input
                      type="text"
                      required
                      value={aktNamaAnak}
                      onChange={(e) => setAktNamaAnak(e.target.value)}
                      placeholder="Nama lengkap santri"
                      className={uniformPlainInputClass}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      NIS Anak
                    </label>
                    <input
                      type="text"
                      required
                      value={aktNisAnak}
                      onChange={(e) => setAktNisAnak(e.target.value)}
                      placeholder="Contoh: 202401018"
                      className={uniformPlainInputClass}
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Kode Aktivasi dari Pengurus
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                  <KeyRound className="w-4 h-4" />
                </span>
                <input
                  type="text"
                  required
                  value={kodeAktivasi}
                  onChange={(e) => setKodeAktivasi(e.target.value.toUpperCase())}
                  placeholder="Masukkan kode aktivasi (contoh: AKT-SNT-XXXX)"
                  className={`${uniformInputClass} uppercase`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Buat Kata Sandi
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                    <Lock className="w-4 h-4" />
                  </span>
                  <input
                    type={showAktPass1 ? 'text' : 'password'}
                    minLength={8}
                    maxLength={72}
                    required
                    value={passwordBaru}
                    onChange={(e) => setPasswordBaru(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    className={uniformInputClass}
                  />
                  <button
                    type="button"
                    onClick={() => setShowAktPass1((v) => !v)}
                    aria-label="Tampilkan kata sandi"
                    className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
                  >
                    {showAktPass1 ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Konfirmasi Sandi
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400 pointer-events-none">
                    <Lock className="w-4 h-4" />
                  </span>
                  <input
                    type={showAktPass2 ? 'text' : 'password'}
                    minLength={8}
                    maxLength={72}
                    required
                    value={konfirmasiPassword}
                    onChange={(e) => setKonfirmasiPassword(e.target.value)}
                    placeholder="Ulangi kata sandi"
                    className={uniformInputClass}
                  />
                  <button
                    type="button"
                    onClick={() => setShowAktPass2((v) => !v)}
                    aria-label="Tampilkan konfirmasi kata sandi"
                    className="absolute inset-y-0 right-0 min-w-[44px] px-3 flex items-center justify-center text-slate-400 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
                  >
                    {showAktPass2 ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className={primaryButtonClass}
            >
              <span>
                {submitting ? 'Mengaktifkan Akun...' : 'Aktivasi Akun & Masuk Portal'}
              </span>
              <ArrowRight className="w-4 h-4 text-[#E8C55A] shrink-0" />
            </button>
          </form>
        )}

        {/* Footer Ringkas Khusus Mode Aktivasi Kode Pengurus */}
        {activeTab === 'aktivasi' && (
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-[#19332A]">
            <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => switchTab('staf')}
                className="inline-flex items-center gap-1.5 min-h-[34px] font-semibold text-[#9A721A] dark:text-[#E8C55A] hover:text-[#0B3D2E] dark:hover:text-emerald-200 cursor-pointer transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>Kembali ke Masuk Staf</span>
              </button>
            </div>
          </div>
        )}

        {onBackToWelcome && (
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-[#19332A] text-center">
            <button
              type="button"
              onClick={onBackToWelcome}
              className="inline-flex items-center justify-center gap-1.5 min-h-[34px] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>Kembali ke Halaman Sambutan</span>
            </button>
          </div>
        )}

          </div>
        </div>
      </div>
    </div>
  );
}