import { useEffect, useState, type FormEvent } from 'react';
import {
  ShieldCheck,
  Layers,
  Users,
  Trash2,
  RefreshCw,
  LogOut,
  KeyRound,
  ArrowRight,
  Database,
  AlertTriangle,
  Check,
  CheckCircle2,
  UserCheck,
  Plus,
  Pencil,
  UserCog,
  Moon,
  Sun,
} from 'lucide-react';
import {
  PENGURUS_BIDANG_OPTIONS,
  PENGURUS_TASK_DESCRIPTIONS,
  PENGURUS_TASK_LABELS,
  PENGURUS_TASK_OPTIONS,
  STAFF_RANAH_LABELS,
  STAFF_RANAH_OPTIONS,
  extractValidPengurusTasks,
  getStaffRanahList,
  getUserRoles,
  type AdminAccountView,
  type PengurusTask,
  type SantriRecord,
  type StaffRanah,
  type StaffRecord,
  type UserAccount,
  type UserRole,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { useTheme } from '../lib/theme';
import { Modal } from '../components/ui/Primitives';

type TargetPortalRole = Exclude<UserRole, 'superadmin'>;

interface SuperadminPortalProps {
  user: UserAccount;
  santriList: SantriRecord[];
  selectedSantriId: string;
  onSelectSantriId: (id: string) => void;
  onEnterRealm: (realm: TargetPortalRole) => void;
  onLogout: () => void;
  onRefreshSantri: () => Promise<void>;
}

const REALM_CARDS: {
  role: TargetPortalRole;
  title: string;
  badge: string;
  description: string;
}[] = [
  {
    role: 'dewan_pengasuh',
    title: 'Portal Dewan Pengasuh',
    badge: 'Pimpinan & Kebijakan',
    description: 'Audit statistik menyeluruh, kehadiran SDM, laporan pembelajaran, dan pengesahan SK kebijakan.',
  },
  {
    role: 'pengurus',
    title: 'Portal Pengurus',
    badge: 'Administrasi, Gerbang & Keuangan',
    description: 'Audit PSB, akun & kode aktivasi, verifikasi izin 3 lapis, Mode Liburan, tagihan SPP, dan kas.',
  },
  {
    role: 'asatidz',
    title: 'Portal Asatidz',
    badge: 'Halaqah, Nilai & Absensi',
    description: 'Audit pengelolaan kelas, input nilai diniyah/tahfidz, verifikasi setoran hafalan, dan absensi.',
  },
  {
    role: 'santri',
    title: 'Portal Santri',
    badge: 'Tinjauan Akun Santri',
    description: 'Lihat tampilan jadwal harian, raport nilai, setoran hafalan, dan ceklis kegiatan liburan santri.',
  },
  {
    role: 'wali_santri',
    title: 'Portal Wali Santri',
    badge: 'Tinjauan Akun Wali',
    description: 'Lihat pemantauan perkembangan anak, pengajuan izin pulang, dan konfirmasi pembayaran SPP.',
  },
];

export function SuperadminPortal({
  user,
  santriList,
  selectedSantriId,
  onSelectSantriId,
  onEnterRealm,
  onLogout,
  onRefreshSantri,
}: SuperadminPortalProps) {
  const [theme, setTheme] = useTheme();
  const isDark = theme === 'dark';

  const [accounts, setAccounts] = useState<AdminAccountView[]>([]);
  const [sdmList, setSdmList] = useState<StaffRecord[]>([]);
  const [sdmFilterRanah, setSdmFilterRanah] = useState<
    'semua' | 'dewan_pengasuh' | 'pengurus' | 'asatidz'
  >('semua');
  const [sdmModalOpen, setSdmModalOpen] = useState(false);
  const [editingSdm, setEditingSdm] = useState<StaffRecord | null>(null);
  const [sdmNama, setSdmNama] = useState('');
  const [sdmNip, setSdmNip] = useState('');
  const [sdmRanahList, setSdmRanahList] = useState<StaffRanah[]>(['pengurus']);
  const [sdmRanahError, setSdmRanahError] = useState<string | null>(null);
  const [sdmJabatan, setSdmJabatan] = useState('');
  const [sdmBidang, setSdmBidang] = useState('');
  const [sdmBidangPengurus, setSdmBidangPengurus] = useState('');
  const [sdmBidangPengurusManual, setSdmBidangPengurusManual] = useState('');
  const [sdmPengurusTasks, setSdmPengurusTasks] = useState<PengurusTask[]>([]);
  const [sdmKomplek, setSdmKomplek] = useState<'Semua' | 'Putra' | 'Putri'>('Semua');
  const [sdmKelasDiampu, setSdmKelasDiampu] = useState('');
  const [savingSdm, setSavingSdm] = useState(false);

  const [stats, setStats] = useState({
    santri: 0,
    perizinan: 0,
    tagihan: 0,
    hafalan: 0,
    absensi: 0,
    auditLogs: 0,
  });
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPass, setSavingPass] = useState(false);

  const [resetPassword, setResetPassword] = useState('');
  const [resetting, setResetting] = useState(false);

  const loadAuditOverview = async () => {
    setLoading(true);
    try {
      const [accRes, sdmRes, izinRes, keuRes, hflRes, absRes, logRes] = await Promise.all([
        apiRequest<{ data: AdminAccountView[] }>('/api/admin/accounts'),
        apiRequest<{ data: StaffRecord[] }>('/api/admin/sdm'),
        apiRequest<{ data: unknown[] }>('/api/perizinan'),
        apiRequest<{ tagihan: unknown[]; kas: unknown[] }>('/api/keuangan'),
        apiRequest<{ data: unknown[] }>('/api/hafalan'),
        apiRequest<{ data: unknown[] }>('/api/absensi'),
        apiRequest<{ data: unknown[] }>('/api/admin/audit-logs'),
      ]);
      setAccounts(accRes.data);
      setSdmList(sdmRes.data);
      setStats({
        santri: santriList.length,
        perizinan: izinRes.data.length,
        tagihan: keuRes.tagihan.length,
        hafalan: hflRes.data.length,
        absensi: absRes.data.length,
        auditLogs: logRes.data.length,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memuat ringkasan audit sistem.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAuditOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [santriList.length]);

  const openCreateSdmModal = () => {
    setEditingSdm(null);
    setSdmNama('');
    setSdmNip('');
    setSdmRanahList(['pengurus']);
    setSdmRanahError(null);
    setSdmJabatan('');
    setSdmBidang('');
    setSdmBidangPengurus('');
    setSdmBidangPengurusManual('');
    setSdmPengurusTasks([]);
    setSdmKomplek('Semua');
    setSdmKelasDiampu('');
    setSdmModalOpen(true);
  };

  const openEditSdmModal = (item: StaffRecord) => {
    const resolvedRanahList = getStaffRanahList(item);
    const bp = item.bidangPengurus ?? '';
    const isPreset = (PENGURUS_BIDANG_OPTIONS as readonly string[]).includes(bp);
    setEditingSdm(item);
    setSdmNama(item.nama);
    setSdmNip(item.nip);
    setSdmRanahList(resolvedRanahList);
    setSdmRanahError(null);
    setSdmJabatan(item.jabatan);
    setSdmBidang(item.bidang);
    setSdmBidangPengurus(!bp ? '' : isPreset ? bp : 'LAINNYA');
    setSdmBidangPengurusManual(!bp || isPreset ? '' : bp);
    setSdmPengurusTasks(extractValidPengurusTasks(item.pengurusTasks));
    setSdmKomplek(item.komplek ?? 'Semua');
    setSdmKelasDiampu(item.kelasDiampu ?? '');
    setSdmModalOpen(true);
  };

  const toggleSdmPengurusTask = (task: PengurusTask) => {
    setSdmPengurusTasks((prev) => {
      if (prev.includes(task)) {
        return prev.filter((t) => t !== task);
      }
      const combined = [...prev, task];
      return PENGURUS_TASK_OPTIONS.filter((t) => combined.includes(t));
    });
  };

  const toggleSdmRanah = (target: StaffRanah) => {
    setSdmRanahError(null);
    setSdmRanahList((prev) => {
      if (prev.includes(target)) {
        if (prev.length <= 1) {
          setSdmRanahError('Minimal 1 ranah portal wajib dipilih.');
          return prev;
        }
        return prev.filter((r) => r !== target);
      }
      const combined = [...prev, target];
      return STAFF_RANAH_OPTIONS.filter((r) => combined.includes(r));
    });
  };

  const handleSaveSdm = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSdmRanahError(null);

    if (sdmRanahList.length === 0) {
      setSdmRanahError('Minimal 1 ranah portal wajib dipilih.');
      return;
    }

    const hasPengurus = sdmRanahList.includes('pengurus');
    const hasAsatidz = sdmRanahList.includes('asatidz');

    const resolvedBidangPengurus = hasPengurus
      ? sdmBidangPengurus === 'LAINNYA'
        ? sdmBidangPengurusManual.trim()
        : sdmBidangPengurus.trim()
      : '';

    if (hasPengurus && sdmBidangPengurus === 'LAINNYA' && !resolvedBidangPengurus) {
      setFeedback({ type: 'err', text: 'Isi nama bidang kepengurusan manual terlebih dahulu.' });
      return;
    }

    setSavingSdm(true);
    try {
      const payload = {
        nama: sdmNama.trim(),
        nip: sdmNip.trim(),
        ranah: sdmRanahList[0],
        ranahList: sdmRanahList,
        jabatan: sdmJabatan.trim(),
        bidang: sdmBidang.trim(),
        bidangPengurus: resolvedBidangPengurus,
        pengurusTasks: hasPengurus ? sdmPengurusTasks : [],
        komplek: sdmKomplek,
        kelasDiampu: hasAsatidz ? sdmKelasDiampu.trim() : '',
      };

      if (editingSdm) {
        await apiRequest(`/api/admin/sdm/${editingSdm.id}`, {
          method: 'PATCH',
          body: payload,
        });
        setFeedback({ type: 'ok', text: `Data SDM "${sdmNama.trim()}" berhasil diperbarui.` });
      } else {
        await apiRequest('/api/admin/sdm', {
          method: 'POST',
          body: payload,
        });
        setFeedback({
          type: 'ok',
          text: `SDM "${sdmNama.trim()}" ditambahkan ke Master Data dan siap diaktivasi mandiri di halaman login.`,
        });
      }
      setSdmModalOpen(false);
      await loadAuditOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan data Master SDM.',
      });
    } finally {
      setSavingSdm(false);
    }
  };

  const handleDeleteSdm = async (item: StaffRecord) => {
    if (
      !window.confirm(
        `Hapus "${item.nama}" (${item.nip}) dari Master Data SDM Pesantren?`
      )
    ) {
      return;
    }
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/sdm/${item.id}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', text: `Data SDM ${item.nama} berhasil dihapus.` });
      await loadAuditOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus data SDM.',
      });
    }
  };

  const handleDeleteAccount = async (acc: AdminAccountView) => {
    if (!window.confirm(`Hapus akun "${acc.nama}" (${acc.kodeIdentitas}) dari sistem?`)) {
      return;
    }
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/accounts/${acc.id}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', text: `Akun ${acc.nama} berhasil dihapus.` });
      await loadAuditOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus akun.',
      });
    }
  };

  const handleChangeOwnPassword = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingPass(true);
    try {
      await apiRequest('/api/admin/change-own-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setFeedback({ type: 'ok', text: 'Password Superadmin berhasil diperbarui.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengubah password.',
      });
    } finally {
      setSavingPass(false);
    }
  };

  const handleResetSimulation = async (mode: 'clear' | 'reseed') => {
    if (!resetPassword.trim()) {
      setFeedback({
        type: 'err',
        text: 'Masukkan password Superadmin terlebih dahulu untuk mengonfirmasi operasi ini.',
      });
      return;
    }
    const confirmMsg =
      mode === 'clear'
        ? 'PERINGATAN: Seluruh data santri simulasi, akun uji coba, perizinan, tagihan, hafalan, dan absensi akan DIHAPUS permanen (kecuali akun Superadmin SA-001). Lanjutkan?'
        : 'Pulihkan kembali seluruh data contoh simulasi awal ke database?';
    if (!window.confirm(confirmMsg)) {
      return;
    }

    setFeedback(null);
    setResetting(true);
    try {
      await apiRequest('/api/admin/reset-simulation', {
        method: 'POST',
        body: { password: resetPassword, mode },
      });
      setResetPassword('');
      await onRefreshSantri();
      await loadAuditOverview();
      setFeedback({
        type: 'ok',
        text:
          mode === 'clear'
            ? 'Seluruh data simulasi berhasil dibuang! Database kini bersih dan siap diisi data asli.'
            : 'Data contoh simulasi berhasil dipulihkan kembali.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memproses reset data.',
      });
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#071410] text-slate-900 dark:text-slate-100 pb-12 transition-colors duration-200">
      {/* Header */}
      <header className="bg-[#0B3D2E] dark:bg-[#051B14] text-white border-b border-[#D4AF37]/30 px-4 sm:px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#D4AF37]/20 border border-[#D4AF37]/50 flex items-center justify-center text-[#D4AF37]">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight">PUSAT KENDALI SUPERADMIN</h1>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#D4AF37] text-[#0B3D2E] whitespace-nowrap shrink-0">
                  {user.kodeIdentitas}
                </span>
              </div>
              <p className="text-xs text-emerald-100/80">
                {user.nama} · Akses Penuh Lintas 5 Portal & Audit Database Supabase
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              aria-label={isDark ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Gelap'}
              title={isDark ? 'Mode Terang' : 'Mode Gelap'}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-[#E8C55A] text-xs font-medium transition cursor-pointer"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isDark ? 'Terang' : 'Gelap'}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadAuditOverview()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Segarkan Data
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600/90 hover:bg-rose-600 text-xs font-medium transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {feedback && (
          <div
            className={`p-4 rounded-xl border flex items-start gap-3 text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-700/60 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800/60 text-rose-900 dark:text-rose-200'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Live Database Metrics */}
        <section className="bg-white dark:bg-[#0D201A] rounded-2xl border border-slate-200 dark:border-[#1E3B31] p-5 shadow-sm">
          <div className="flex items-center gap-2 mb-4">
            <Database className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
            <h2 className="font-bold text-slate-900 dark:text-emerald-100">
              Status Koleksi Data Aktif (Tersinkron ke Supabase)
            </h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'Total Akun Login', val: accounts.length },
              { label: 'Data Santri', val: stats.santri },
              { label: 'Catatan Perizinan', val: stats.perizinan },
              { label: 'Tagihan SPP', val: stats.tagihan },
              { label: 'Setoran Hafalan', val: stats.hafalan },
              { label: 'Jejak Audit Log', val: stats.auditLogs },
            ].map((item) => (
              <div
                key={item.label}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0A1914] border border-slate-200/80 dark:border-[#1E3B31]"
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">{item.label}</p>
                <p className="text-2xl font-bold text-[#0B3D2E] dark:text-[#E8C55A] mt-1">
                  {item.val}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* 5 Realms Quick Audit Launcher */}
        <section className="bg-white dark:bg-[#0D201A] rounded-2xl border border-slate-200 dark:border-[#1E3B31] p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
              <div>
                <h2 className="font-bold text-slate-900 dark:text-emerald-100">
                  Masuk & Audit Semua Ranah Portal
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-300">
                  Klik salah satu portal di bawah untuk menguji seluruh fitur di dalamnya tanpa perlu keluar akun.
                </p>
              </div>
            </div>

            {santriList.length > 0 && (
              <div className="w-full sm:w-auto max-w-full min-w-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-emerald-50 dark:bg-[#0A1914] border border-emerald-200 dark:border-[#214237] px-3 py-2 rounded-xl">
                <div className="flex items-center gap-2 min-w-0">
                  <UserCheck className="w-4 h-4 text-[#0B3D2E] dark:text-[#E8C55A] shrink-0" />
                  <label className="text-xs font-medium text-[#0B3D2E] dark:text-emerald-200">
                    Profil Tinjauan Santri/Wali:
                  </label>
                </div>
                <select
                  value={selectedSantriId}
                  onChange={(e) => onSelectSantriId(e.target.value)}
                  className="w-full sm:w-auto max-w-full truncate text-xs bg-white dark:bg-[#0D201A] border border-emerald-300 dark:border-[#214237] rounded-lg px-2 py-1.5 text-slate-800 dark:text-slate-100 font-medium"
                >
                  {santriList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nama} ({s.nis})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {REALM_CARDS.map((card) => (
              <div
                key={card.role}
                className="rounded-xl border border-slate-200 dark:border-[#1E3B31] p-4 flex flex-col justify-between hover:border-[#0B3D2E]/50 dark:hover:border-[#D4AF37]/50 transition bg-slate-50/50 dark:bg-[#0A1914]"
              >
                <div>
                  <span className="inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-[#0B3D2E] dark:text-emerald-300">
                    {card.badge}
                  </span>
                  <h3 className="font-bold text-base text-slate-900 dark:text-emerald-100 mt-2">
                    {card.title}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                    {card.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onEnterRealm(card.role)}
                  className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#0B3D2E]/90 dark:hover:bg-[#19664C] text-white text-xs font-semibold transition cursor-pointer"
                >
                  Buka {card.title}
                  <ArrowRight className="w-4 h-4 text-[#E8C55A]" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Master Data SDM Pesantren */}
        <section className="bg-white dark:bg-[#0D201A] rounded-2xl border border-slate-200 dark:border-[#1E3B31] p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <UserCog className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
              <div>
                <h2 className="font-bold text-slate-900 dark:text-emerald-100">
                  Master Data SDM Pesantren (Dewan Pengasuh, Pengurus & Asatidz)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-300">
                  Daftarkan nama resmi staf agar bisa mengaktifkan akun mandiri di halaman login tanpa perlu kode aktivasi manual.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={openCreateSdmModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs font-semibold transition cursor-pointer"
            >
              <Plus className="w-4 h-4 text-[#D4AF37]" />
              Tambah Master SDM
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap p-1 bg-slate-100 dark:bg-[#081611] rounded-xl gap-1">
              {(
                [
                  { id: 'semua', label: `Semua (${sdmList.length})` },
                  {
                    id: 'dewan_pengasuh',
                    label: `Dewan Pengasuh (${
                      sdmList.filter((s) => getStaffRanahList(s).includes('dewan_pengasuh')).length
                    })`,
                  },
                  {
                    id: 'pengurus',
                    label: `Pengurus (${
                      sdmList.filter((s) => getStaffRanahList(s).includes('pengurus')).length
                    })`,
                  },
                  {
                    id: 'asatidz',
                    label: `Asatidz (${
                      sdmList.filter((s) => getStaffRanahList(s).includes('asatidz')).length
                    })`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSdmFilterRanah(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    sdmFilterRanah === tab.id
                      ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
                Aktif: {sdmList.filter((s) => s.isActivated).length}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                Menunggu Aktivasi: {sdmList.filter((s) => !s.isActivated).length}
              </span>
            </div>
          </div>

          {/* Tampilan Mobile (< 768px): Kartu SDM */}
          <div className="md:hidden space-y-3">
            {sdmList
              .filter((st) => {
                if (sdmFilterRanah === 'semua') return true;
                return getStaffRanahList(st).includes(sdmFilterRanah);
              })
              .map((st) => {
                const ranahList = getStaffRanahList(st);
                const initials =
                  st.nama
                    .trim()
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((p) => p[0]?.toUpperCase() ?? '')
                    .join('') || 'AH';
                return (
                  <div
                    key={`m-sdm-${st.id}`}
                    className="rounded-2xl bg-white dark:bg-[#0A1914] border border-slate-200/80 dark:border-[#1E3B31] p-4 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200/80 dark:border-emerald-800/70 text-[#0B3D2E] dark:text-[#E8C55A] font-display text-xs font-bold flex items-center justify-center shrink-0">
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 leading-snug">
                            {st.nama}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {st.nip}
                          </div>
                          <div className="flex flex-wrap items-center gap-1 mt-1.5">
                            {ranahList.map((r) => (
                              <span
                                key={r}
                                className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/70 text-[#0B3D2E] dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60 font-semibold text-[11px]"
                              >
                                {STAFF_RANAH_LABELS[r]}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                          st.isActivated
                            ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
                            : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70'
                        }`}
                      >
                        {st.isActivated ? 'Aktif' : 'Menunggu'}
                      </span>
                    </div>

                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-[#19332A] space-y-1 text-xs text-slate-600 dark:text-slate-300">
                      <div>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          Jabatan:
                        </span>{' '}
                        {st.jabatan}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          Bidang:
                        </span>{' '}
                        {st.bidang}
                        {st.kelasDiampu ? ` · ${st.kelasDiampu}` : ''}
                      </div>
                      {ranahList.includes('pengurus') && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold text-[#9A721A] dark:text-[#E8C55A]">
                            RBAC: {st.bidangPengurus || 'Pilih saat aktivasi'}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {extractValidPengurusTasks(st.pengurusTasks).length > 0 ? (
                              extractValidPengurusTasks(st.pengurusTasks).map((task) => (
                                <span
                                  key={task}
                                  className="inline-block px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60 text-[10px] font-semibold"
                                >
                                  {PENGURUS_TASK_LABELS[task]}
                                </span>
                              ))
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#132B23] text-slate-600 dark:text-slate-300 text-[10px] font-medium">
                                Wewenang: Akses Penuh Default
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-[#19332A] flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => openEditSdmModal(st)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#132B23] hover:bg-slate-200 dark:hover:bg-[#1B3D32] text-xs text-slate-700 dark:text-slate-200 font-medium transition cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSdm(st)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-xs text-rose-700 dark:text-rose-300 font-medium transition cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Hapus
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>

          {/* Tampilan Tablet & Laptop (>= 768px): Tabel Tetap Utuh */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#1E3B31] text-slate-500 dark:text-slate-300 bg-slate-50 dark:bg-[#0A1914]">
                  <th className="py-2.5 px-3 font-semibold">Nama & NIP</th>
                  <th className="py-2.5 px-3 font-semibold">Ranah & Jabatan</th>
                  <th className="py-2.5 px-3 font-semibold">Bidang / Hak Akses</th>
                  <th className="py-2.5 px-3 font-semibold">Komplek</th>
                  <th className="py-2.5 px-3 font-semibold">Status Aktivasi</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                {sdmList
                  .filter((st) => {
                    if (sdmFilterRanah === 'semua') return true;
                    return getStaffRanahList(st).includes(sdmFilterRanah);
                  })
                  .map((st) => {
                    const ranahList = getStaffRanahList(st);
                    return (
                      <tr key={st.id} className="hover:bg-slate-50/80 dark:hover:bg-[#122921]">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {st.nama}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {st.nip}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap gap-1">
                            {ranahList.map((r) => (
                              <span
                                key={r}
                                className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/70 text-[#0B3D2E] dark:text-emerald-300 font-semibold text-[11px]"
                              >
                                {STAFF_RANAH_LABELS[r]}
                              </span>
                            ))}
                          </div>
                          <div className="text-slate-700 dark:text-slate-300 mt-0.5">{st.jabatan}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="text-slate-800 dark:text-slate-200">{st.bidang}</div>
                          {ranahList.includes('pengurus') && (
                            <div className="mt-0.5 space-y-1">
                              <div className="text-[11px] font-semibold text-[#9A721A] dark:text-[#E8C55A]">
                                RBAC: {st.bidangPengurus || 'Pilih saat aktivasi'}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {extractValidPengurusTasks(st.pengurusTasks).length > 0 ? (
                                  extractValidPengurusTasks(st.pengurusTasks).map((task) => (
                                    <span
                                      key={task}
                                      className="inline-block px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60 text-[10px] font-semibold"
                                    >
                                      {PENGURUS_TASK_LABELS[task]}
                                    </span>
                                  ))
                                ) : (
                                  <span className="inline-block px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-[#132B23] text-slate-600 dark:text-slate-300 text-[10px] font-medium">
                                    Akses Penuh Default
                                  </span>
                                )}
                              </div>
                            </div>
                          )}
                          {st.kelasDiampu && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {st.kelasDiampu}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                          {st.komplek || 'Semua'}
                        </td>
                        <td className="py-2.5 px-3">
                          {st.isActivated ? (
                            <div>
                              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                Aktif
                              </span>
                              {st.username && (
                                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  @{st.username}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="inline-block px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 font-medium text-[11px]">
                              Menunggu Aktivasi Mandiri
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => openEditSdmModal(st)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#132B23] hover:bg-slate-200 dark:hover:bg-[#1B3D32] text-slate-700 dark:text-slate-200 font-medium transition cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSdm(st)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 font-medium transition cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Hapus
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Accounts Audit & Cleanup */}
        <section className="bg-white dark:bg-[#0D201A] rounded-2xl border border-slate-200 dark:border-[#1E3B31] p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
            <div>
              <h2 className="font-bold text-slate-900 dark:text-emerald-100">
                Daftar Akun Terdaftar & Pembersihan Akun Uji Coba
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-300">
                Pantau kode aktivasi akun baru hasil pengujian dan hapus akun uji coba yang tidak diperlukan.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#1E3B31] text-slate-500 dark:text-slate-300 bg-slate-50 dark:bg-[#0A1914]">
                  <th className="py-2.5 px-3 font-semibold">Nama Pengguna</th>
                  <th className="py-2.5 px-3 font-semibold">Role</th>
                  <th className="py-2.5 px-3 font-semibold">ID / NIS</th>
                  <th className="py-2.5 px-3 font-semibold">Username</th>
                  <th className="py-2.5 px-3 font-semibold">Status & Kode Aktivasi</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                {accounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-50/80 dark:hover:bg-[#122921]">
                    <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                      {acc.nama}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap gap-1">
                        {getUserRoles(acc).map((r) => (
                          <span
                            key={r}
                            className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#132B23] font-medium text-slate-700 dark:text-slate-200"
                          >
                            {r}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300">
                      {acc.kodeIdentitas}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                      {acc.username}
                    </td>
                    <td className="py-2.5 px-3">
                      {acc.isActivated ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          Aktif
                        </span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400 font-mono font-semibold">
                          Belum Aktivasi ({acc.activationCode})
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {acc.role !== 'superadmin' ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteAccount(acc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 font-medium transition cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Hapus
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500">
                          Akun Induk
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Bottom Grid: Change Password & Wipe Simulation Data */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Security: Update Superadmin Password */}
          <section className="bg-white dark:bg-[#0D201A] rounded-2xl border border-slate-200 dark:border-[#1E3B31] p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <KeyRound className="w-5 h-5 text-[#0B3D2E] dark:text-[#E8C55A]" />
              <h2 className="font-bold text-slate-900 dark:text-emerald-100">
                Keamanan Akun Superadmin
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mb-4">
              Ganti kata sandi akun induk <strong>{user.kodeIdentitas}</strong> dengan kata sandi pribadi yang kuat.
            </p>
            <form onSubmit={handleChangeOwnPassword} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Password Saat Ini
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm"
                  placeholder="Masukkan password saat ini"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Password Baru (Minimal 8 Karakter)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm"
                  placeholder="Minimal 8 karakter"
                />
              </div>
              <button
                type="submit"
                disabled={savingPass}
                className="px-4 py-2.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#0B3D2E]/90 dark:hover:bg-[#19664C] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {savingPass ? 'Menyimpan...' : 'Simpan Password Baru'}
              </button>
            </form>
          </section>

          {/* Wipe Simulation Data */}
          <section className="bg-white dark:bg-[#0D201A] rounded-2xl border border-rose-200 dark:border-rose-900/60 p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              <h2 className="font-bold text-rose-950 dark:text-rose-200">
                Buang Data Simulasi (Persiapan Data Asli)
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
              Setelah selesai menguji semua portal dan memasukkan akun uji coba, gunakan tombol di bawah untuk
              membersihkan seluruh data contoh dari memori dan database Supabase. Akun induk{' '}
              <strong>Superadmin (SA-001)</strong> tetap dipertahankan.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Konfirmasi Password Superadmin
                </label>
                <input
                  type="password"
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm"
                  placeholder="Ketik password Superadmin untuk konfirmasi"
                />
              </div>
              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => void handleResetSimulation('clear')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  {resetting ? 'Memproses...' : 'Buang Semua Data Simulasi'}
                </button>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => void handleResetSimulation('reseed')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-[#132B23] hover:bg-slate-200 dark:hover:bg-[#1B3D32] text-slate-800 dark:text-slate-100 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  Pulihkan Data Contoh
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>

      <Modal
        open={sdmModalOpen}
        onClose={() => setSdmModalOpen(false)}
        title={editingSdm ? 'Edit Master Data SDM Pesantren' : 'Tambah Master Data SDM Pesantren'}
        subtitle="Nama yang terdaftar otomatis muncul pada alur Aktivasi Akun Mandiri di layar login."
      >
        <form onSubmit={handleSaveSdm} className="space-y-4">
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Ranah Portal (Multi-Pilih · Minimal 1)
              </label>
              <div className="flex flex-wrap gap-2">
                {STAFF_RANAH_OPTIONS.map((option) => {
                  const selected = sdmRanahList.includes(option);
                  return (
                    <button
                      key={option}
                      type="button"
                      role="checkbox"
                      aria-checked={selected}
                      onClick={() => toggleSdmRanah(option)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                        selected
                          ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white border-[#0B3D2E] dark:border-[#24785B] shadow-xs'
                          : 'bg-white dark:bg-[#0A1914] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#214237] hover:border-[#0B3D2E]/60 dark:hover:border-emerald-700'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-full flex items-center justify-center border ${
                          selected
                            ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B3D2E]'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {selected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                      </span>
                      <span>{STAFF_RANAH_LABELS[option]}</span>
                    </button>
                  );
                })}
              </div>
              {sdmRanahError && (
                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400 mt-1">
                  {sdmRanahError}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                NIP / Kode Staf (Opsional saat tambah)
              </label>
              <input
                type="text"
                value={sdmNip}
                onChange={(e) => setSdmNip(e.target.value)}
                placeholder="Otomatis jika dikosongkan"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Nama Lengkap & Gelar
            </label>
            <input
              type="text"
              required
              value={sdmNama}
              onChange={(e) => setSdmNama(e.target.value)}
              placeholder="Contoh: Ust. Muhammad Syafi'i, S.Pd.I"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Jabatan
              </label>
              <input
                type="text"
                value={sdmJabatan}
                onChange={(e) => setSdmJabatan(e.target.value)}
                placeholder="Contoh: Bendahara Utama"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Komplek Binaan
              </label>
              <select
                value={sdmKomplek}
                onChange={(e) => setSdmKomplek(e.target.value as 'Semua' | 'Putra' | 'Putri')}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] text-sm bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100"
              >
                <option value="Semua">Semua Komplek</option>
                <option value="Putra">Putra</option>
                <option value="Putri">Putri</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Bidang Tugas
            </label>
            <input
              type="text"
              value={sdmBidang}
              onChange={(e) => setSdmBidang(e.target.value)}
              placeholder="Contoh: Keuangan Pondok / Tahfidz Al-Qur'an"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
            />
          </div>

          {sdmRanahList.includes('pengurus') && (
            <div className="space-y-3 p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-800 dark:text-amber-200">
                  Bidang Kepengurusan (Label Divisi)
                </label>
                <select
                  value={sdmBidangPengurus}
                  onChange={(e) => setSdmBidangPengurus(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700/60 text-sm bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100"
                >
                  <option value="">Biarkan Staf Memilih Saat Aktivasi Mandiri</option>
                  {PENGURUS_BIDANG_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  <option value="LAINNYA">Lainnya (Tulis Bidang Manual)</option>
                </select>
                {sdmBidangPengurus === 'LAINNYA' && (
                  <input
                    type="text"
                    required
                    value={sdmBidangPengurusManual}
                    onChange={(e) => setSdmBidangPengurusManual(e.target.value)}
                    placeholder="Tulis nama bidang kepengurusan..."
                    className="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700/60 text-sm bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100"
                  />
                )}
              </div>

              <div className="pt-2 border-t border-amber-200/80 dark:border-amber-800/50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-slate-800 dark:text-amber-200">
                    Wewenang Tugas Pengurus (Pilih Satu atau Lebih)
                  </label>
                  {sdmPengurusTasks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSdmPengurusTasks([])}
                      className="text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
                    >
                      Reset ke Default Penuh
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PENGURUS_TASK_OPTIONS.map((task) => {
                    const checked = sdmPengurusTasks.includes(task);
                    return (
                      <label
                        key={task}
                        className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          checked
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 border-[#0B3D2E] dark:border-emerald-600'
                            : 'bg-white dark:bg-[#0A1914] border-amber-200/90 dark:border-[#214237] hover:border-amber-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSdmPengurusTask(task)}
                          className="mt-0.5 w-4 h-4 rounded accent-[#0B3D2E] shrink-0 cursor-pointer"
                        />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {PENGURUS_TASK_LABELS[task]}
                          </span>
                          <span className="block text-[11px] text-slate-600 dark:text-slate-300 leading-snug mt-0.5">
                            {PENGURUS_TASK_DESCRIPTIONS[task]}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-amber-200/80 leading-snug">
                  Jika belum ada tugas yang dicentang, akun Pengurus tetap mendapat akses penuh default (kompatibilitas mundur). Centang satu atau lebih tugas untuk membatasi menu &amp; aksi sesuai divisi.
                </p>
              </div>
            </div>
          )}

          {sdmRanahList.includes('asatidz') && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Kelas / Halaqah Diampu (Opsional)
              </label>
              <input
                type="text"
                value={sdmKelasDiampu}
                onChange={(e) => setSdmKelasDiampu(e.target.value)}
                placeholder="Contoh: Halaqah Tahfidz Juz 1–10"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSdmModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-[#214237] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132B23] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingSdm}
              className="px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {savingSdm ? 'Menyimpan...' : editingSdm ? 'Simpan Perubahan' : 'Tambah ke Master SDM'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}