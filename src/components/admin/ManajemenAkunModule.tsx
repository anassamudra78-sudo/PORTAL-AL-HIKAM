import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  KeyRound,
  Link2,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
  UserX,
  XCircle,
} from 'lucide-react';
import {
  hasProtectedLeadershipRole,
  isTrueSuperadminAccount,
  userHasRole,
  type AdminAccountView,
  type AuditLogRecord,
  type SantriRecord,
  type UserAccount,
  type UserRole,
} from '../../shared/types';
import { apiRequest } from '../../lib/api';
import { formatDateTimeId, getRoleDisplayLabel } from '../../lib/format';
import {
  getSupabaseClient,
  isPaymentRequiredError,
  isSupabaseConfigured,
  isSupabasePaymentBlocked,
  tripSupabasePaymentBlock,
} from '../../lib/supabaseClient';
import {
  DataPanel,
  EmptyState,
  MetricTile,
  Modal,
  StatusIndicator,
} from '../ui/Primitives';

export function ManajemenAkunModule({
  currentUser,
  accounts,
  auditLogs,
  santriList,
  onReload,
}: {
  currentUser: UserAccount;
  accounts: AdminAccountView[];
  auditLogs: AuditLogRecord[];
  santriList: SantriRecord[];
  onReload: () => Promise<void>;
}) {
  const [tab, setTab] = useState<'akun' | 'audit'>('akun');
  const [roleFilter, setRoleFilter] = useState<'semua' | UserRole>('semua');
  const [activationFilter, setActivationFilter] = useState<'semua' | 'belum_aktivasi'>('semua');
  const [search, setSearch] = useState('');
  const [auditCat, setAuditCat] = useState<string>('semua');
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [selectedPengurusId, setSelectedPengurusId] = useState('');
  const [savingPembantuId, setSavingPembantuId] = useState<string | null>(null);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [resetDecisionId, setResetDecisionId] = useState<string | null>(null);
  const [approvedCodeBanner, setApprovedCodeBanner] = useState<{
    nama: string;
    username: string;
    kode: string;
    expiresAt: string;
  } | null>(null);
  const [copiedApprovalCode, setCopiedApprovalCode] = useState(false);

  // Create Account Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newRole, setNewRole] = useState<UserRole>('wali_santri');
  const [newNama, setNewNama] = useState('');
  const [newKodeId, setNewKodeId] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newJabatan, setNewJabatan] = useState('');
  const [newUnit, setNewUnit] = useState('');
  const [newInitialPassword, setNewInitialPassword] = useState('');
  const [newSantriId, setNewSantriId] = useState(santriList[0]?.id ?? '');
  const [newHubunganWali, setNewHubunganWali] = useState<'Ayah' | 'Ibu' | 'Wali'>('Ibu');
  const [newAnakIds, setNewAnakIds] = useState<string[]>(santriList[0] ? [santriList[0].id] : []);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<AdminAccountView | null>(null);
  const [resetMode, setResetMode] = useState<'kode' | 'password'>('kode');
  const [resetPasswordVal, setResetPasswordVal] = useState('');

  // Link Wali-Anak Modal
  const [linkTarget, setLinkTarget] = useState<AdminAccountView | null>(null);
  const [linkAnakIds, setLinkAnakIds] = useState<string[]>([]);
  const [linkHubungan, setLinkHubungan] = useState<'Ayah' | 'Ibu' | 'Wali'>('Ayah');

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (roleFilter !== 'semua' && acc.role !== roleFilter) return false;
      if (activationFilter === 'belum_aktivasi' && acc.isActivated) return false;
      if (
        q &&
        !acc.nama.toLowerCase().includes(q) &&
        !acc.kodeIdentitas.toLowerCase().includes(q) &&
        !acc.username.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [accounts, roleFilter, activationFilter, search]);

  const filteredAudit = useMemo(() => {
    if (auditCat === 'semua') return auditLogs;
    return auditLogs.filter((l) => l.kategori === auditCat);
  }, [auditLogs, auditCat]);

  const activeCount = accounts.filter((a) => a.isActive).length;
  const pendingActivationCount = accounts.filter((a) => !a.isActivated).length;
  const waliCount = accounts.filter((a) => a.role === 'wali_santri').length;
  const pendingResetRequests = useMemo(
    () =>
      accounts.filter((a) => {
        const st = a.passwordResetRequest?.status;
        return st === 'pending' || st === 'approved';
      }),
    [accounts]
  );
  const pendingResetOnlyCount = useMemo(
    () => accounts.filter((a) => a.passwordResetRequest?.status === 'pending').length,
    [accounts]
  );

  const [deviceTokenMap, setDeviceTokenMap] = useState<Map<string, string>>(() => new Map());

  useEffect(() => {
    if (!isSupabaseConfigured() || isSupabasePaymentBlocked() || accounts.length === 0) return;
    let cancelled = false;

    const loadDeviceTokenOwners = async () => {
      if (isSupabasePaymentBlocked()) return;
      try {
        const supabase = getSupabaseClient();
        if (!supabase) return;
        const { data: row, error, status } = await supabase
          .from('portal_collections')
          .select('data')
          .eq('key', 'deviceTokens')
          .maybeSingle();
        if (error) {
          if (isPaymentRequiredError(status, error)) {
            tripSupabasePaymentBlock(error.message);
          }
          return;
        }
        if (cancelled || !row) return;

        const rawData = row.data;
        const parsed =
          typeof rawData === 'string' ? (JSON.parse(rawData) as unknown) : rawData;
        if (!Array.isArray(parsed)) return;

        const nextMap = new Map<string, string>();
        for (const item of parsed) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as { userId?: unknown; updatedAt?: unknown };
          const userId = typeof rec.userId === 'string' ? rec.userId.trim() : '';
          if (!userId) continue;
          const updatedAt = typeof rec.updatedAt === 'string' ? rec.updatedAt.trim() : '';
          const prev = nextMap.get(userId);
          if (prev === undefined || (updatedAt && (!prev || updatedAt > prev))) {
            nextMap.set(userId, updatedAt);
          }
        }

        if (!cancelled) {
          setDeviceTokenMap(nextMap);
        }
      } catch (err) {
        if (isPaymentRequiredError(undefined, err)) {
          tripSupabasePaymentBlock(err instanceof Error ? err.message : undefined);
        }
        // Fallback tampilan hanya-baca; abaikan jika bacaan deviceTokens tidak tersedia.
      }
    };

    void loadDeviceTokenOwners();
    return () => {
      cancelled = true;
    };
  }, [accounts]);

  const accountActivityMap = useMemo(() => {
    const parseEpoch = (iso?: string | null): number => {
      if (!iso || typeof iso !== 'string') return 0;
      const trimmed = iso.trim();
      if (!trimmed) return 0;
      const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed)
        ? trimmed
        : `${trimmed}+07:00`;
      const ms = Date.parse(normalized);
      return Number.isFinite(ms) ? ms : 0;
    };

    const LOGIN_ACTIONS = new Set(['LOGIN_BERHASIL']);
    const RESET_COMPLETE_ACTIONS = new Set(['RESET_SANDI_MANDIRI_BERHASIL']);
    const ACTIVATE_ACTIONS = new Set([
      'AKTIVASI_AKUN',
      'AKTIVASI_AKUN_STAF_MANDIRI',
      'AKTIVASI_AKUN_WALI_MANDIRI',
    ]);

    const latestByAktor = new Map<
      string,
      {
        latestAuthIso: string | null;
        latestAuthEpoch: number;
        latestAuthKind: 'login' | 'reset' | 'activate' | 'audit' | null;
        latestAdminResetCodeEpoch: number;
      }
    >();

    for (const log of auditLogs) {
      if (!log || log.status !== 'berhasil') continue;
      const epoch = parseEpoch(log.waktu);
      if (epoch <= 0) continue;

      if (log.aktorId) {
        const cur = latestByAktor.get(log.aktorId) ?? {
          latestAuthIso: null,
          latestAuthEpoch: 0,
          latestAuthKind: null,
          latestAdminResetCodeEpoch: 0,
        };
        const isPrimaryAuth =
          LOGIN_ACTIONS.has(log.aksi) ||
          RESET_COMPLETE_ACTIONS.has(log.aksi) ||
          ACTIVATE_ACTIONS.has(log.aksi);
        const kind: 'login' | 'reset' | 'activate' | 'audit' = LOGIN_ACTIONS.has(log.aksi)
          ? 'login'
          : RESET_COMPLETE_ACTIONS.has(log.aksi)
          ? 'reset'
          : ACTIVATE_ACTIONS.has(log.aksi)
          ? 'activate'
          : 'audit';

        if (
          isPrimaryAuth &&
          (cur.latestAuthKind === 'audit' ||
            cur.latestAuthKind === null ||
            epoch >= cur.latestAuthEpoch)
        ) {
          cur.latestAuthIso = log.waktu;
          cur.latestAuthEpoch = epoch;
          cur.latestAuthKind = kind;
        } else if (!cur.latestAuthKind && epoch >= cur.latestAuthEpoch) {
          cur.latestAuthIso = log.waktu;
          cur.latestAuthEpoch = epoch;
          cur.latestAuthKind = 'audit';
        }
        latestByAktor.set(log.aktorId, cur);
      }

      if (log.aksi === 'RESET_PASSWORD_ADMIN' || log.aksi === 'RESET_PASSWORD') {
        const detailLower = String(log.detail || '').toLowerCase();
        if (detailLower.includes('kode aktivasi')) {
          const targetLower = String(log.target || '').toLowerCase();
          for (const acc of accounts) {
            const matchesUsername =
              acc.username && targetLower.includes(acc.username.toLowerCase());
            const matchesKode =
              acc.kodeIdentitas && targetLower.includes(acc.kodeIdentitas.toLowerCase());
            if (matchesUsername || matchesKode) {
              const cur = latestByAktor.get(acc.id) ?? {
                latestAuthIso: null,
                latestAuthEpoch: 0,
                latestAuthKind: null,
                latestAdminResetCodeEpoch: 0,
              };
              if (epoch > cur.latestAdminResetCodeEpoch) {
                cur.latestAdminResetCodeEpoch = epoch;
              }
              latestByAktor.set(acc.id, cur);
            }
          }
        }
      }
    }

    const result = new Map<
      string,
      {
        displayLoginText: string;
        isUnloggedActivity: boolean;
        hasDeviceToken: boolean;
        deviceTokenUpdatedAt: string;
        hasRecentProof: boolean;
        hideStaleActivationCode: boolean;
        credentialLabel: string;
      }
    >();

    for (const acc of accounts) {
      const fromAudit = latestByAktor.get(acc.id);
      const lastLoginEpoch = parseEpoch(acc.lastLoginAt);
      const resetCompletedAt = acc.passwordResetRequest?.completedAt ?? null;
      const resetCompletedEpoch = parseEpoch(resetCompletedAt);
      const hasReports =
        (acc.jumlahLaporanLiburan ?? 0) > 0 || Boolean(acc.adaUzurLiburan);
      const hasDeviceToken = deviceTokenMap.has(acc.id);
      const deviceTokenUpdatedAt = deviceTokenMap.get(acc.id) ?? '';
      const hasActivityWithoutLogin = hasReports || hasDeviceToken;

      let bestEpoch = lastLoginEpoch;
      let bestIso: string | null = acc.lastLoginAt || null;
      let bestSource: 'last_login' | 'audit_login' | 'audit_reset' | 'audit_activate' | 'audit_other' | 'none' =
        acc.lastLoginAt ? 'last_login' : 'none';

      if (fromAudit && fromAudit.latestAuthIso && fromAudit.latestAuthEpoch > bestEpoch) {
        if (fromAudit.latestAuthKind === 'login') {
          bestEpoch = fromAudit.latestAuthEpoch;
          bestIso = fromAudit.latestAuthIso;
          bestSource = 'audit_login';
        } else if (fromAudit.latestAuthKind === 'reset') {
          bestEpoch = fromAudit.latestAuthEpoch;
          bestIso = fromAudit.latestAuthIso;
          bestSource = 'audit_reset';
        } else if (fromAudit.latestAuthKind === 'activate') {
          bestEpoch = fromAudit.latestAuthEpoch;
          bestIso = fromAudit.latestAuthIso;
          bestSource = 'audit_activate';
        } else if (!acc.lastLoginAt) {
          bestEpoch = fromAudit.latestAuthEpoch;
          bestIso = fromAudit.latestAuthIso;
          bestSource = 'audit_other';
        }
      }

      if (resetCompletedAt && resetCompletedEpoch > bestEpoch) {
        bestEpoch = resetCompletedEpoch;
        bestIso = resetCompletedAt;
        bestSource = 'audit_reset';
      }

      const displayLoginText =
        bestIso && bestSource === 'last_login'
          ? `Login ${formatDateTimeId(bestIso)}`
          : bestIso && bestSource === 'audit_login'
          ? `Login ${formatDateTimeId(bestIso)} (audit)`
          : bestIso && bestSource === 'audit_reset'
          ? `Sandi baru & login ${formatDateTimeId(bestIso)}`
          : bestIso && bestSource === 'audit_activate'
          ? `Aktivasi & login ${formatDateTimeId(bestIso)}`
          : bestIso && bestSource === 'audit_other'
          ? `Aktif ${formatDateTimeId(bestIso)} (audit)`
          : hasActivityWithoutLogin
          ? 'Ada aktivitas · login belum tercatat'
          : 'Belum pernah login';

      const isUnloggedActivity = bestSource === 'none' && hasActivityWithoutLogin;

      const hasRecentProof =
        bestSource !== 'none' || hasReports || (acc.jumlahAuditMandiri ?? 0) > 0;

      const latestAdminCodeEpoch = fromAudit?.latestAdminResetCodeEpoch ?? 0;
      const hasNewerAdminCode = latestAdminCodeEpoch > 0;
      const completedResetAfterCode =
        resetCompletedEpoch > 0 &&
        (!hasNewerAdminCode || resetCompletedEpoch >= latestAdminCodeEpoch);
      const completedAuditAfterCode =
        fromAudit &&
        (fromAudit.latestAuthKind === 'reset' || fromAudit.latestAuthKind === 'activate') &&
        (!hasNewerAdminCode || fromAudit.latestAuthEpoch >= latestAdminCodeEpoch);
      const loggedInAfterCode =
        hasNewerAdminCode &&
        ((lastLoginEpoch > latestAdminCodeEpoch) ||
          (fromAudit?.latestAuthKind === 'login' &&
            fromAudit.latestAuthEpoch > latestAdminCodeEpoch));

      const hideStaleActivationCode = Boolean(
        acc.activationCode &&
          acc.isActivated &&
          (hasNewerAdminCode
            ? completedResetAfterCode || completedAuditAfterCode || loggedInAfterCode
            : acc.passwordResetRequest?.status === 'completed' ||
              completedAuditAfterCode ||
              (!acc.mustChangePassword && hasRecentProof))
      );

      const credentialLabel =
        hideStaleActivationCode &&
        (acc.passwordResetRequest?.status === 'completed' || bestSource === 'audit_reset')
          ? 'Sandi baru aktif'
          : acc.isActivated
          ? 'Password pribadi aktif'
          : '—';

      result.set(acc.id, {
        displayLoginText,
        isUnloggedActivity,
        hasDeviceToken,
        deviceTokenUpdatedAt,
        hasRecentProof,
        hideStaleActivationCode,
        credentialLabel,
      });
    }

    return result;
  }, [accounts, auditLogs, deviceTokenMap]);

  const isSuperadminActor = isTrueSuperadminAccount(currentUser);
  const canManageTargetAccount = (acc: Pick<UserAccount, 'role' | 'roles'>) =>
    isSuperadminActor || !hasProtectedLeadershipRole(acc);
  const canToggleTargetStatus = (acc: Pick<UserAccount, 'id' | 'role' | 'roles'>) =>
    acc.id !== currentUser.id && !userHasRole(acc, 'superadmin') && canManageTargetAccount(acc);

  const registeredPengurusAccounts = useMemo(
    () =>
      accounts.filter(
        (acc) => userHasRole(acc, 'pengurus') && !userHasRole(acc, 'superadmin')
      ),
    [accounts]
  );

  const activeAdminPembantuAccounts = useMemo(
    () => registeredPengurusAccounts.filter((acc) => Boolean(acc.isAdminPembantu)),
    [registeredPengurusAccounts]
  );

  const effectivePengurusId = useMemo(() => {
    if (registeredPengurusAccounts.some((acc) => acc.id === selectedPengurusId)) {
      return selectedPengurusId;
    }
    return registeredPengurusAccounts[0]?.id ?? '';
  }, [registeredPengurusAccounts, selectedPengurusId]);

  const selectedPengurusAccount = useMemo(
    () => registeredPengurusAccounts.find((acc) => acc.id === effectivePengurusId) ?? null,
    [registeredPengurusAccounts, effectivePengurusId]
  );

  const handleToggleAdminPembantu = async (acc: AdminAccountView, nextValue: boolean) => {
    if (!isSuperadminActor) {
      setErrorMsg(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menunjuk atau mencabut Admin Pembantu.'
      );
      return;
    }
    setSavingPembantuId(acc.id);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/accounts/${encodeURIComponent(acc.id)}/admin-pembantu`, {
        method: 'PATCH',
        body: { isAdminPembantu: nextValue },
      });
      await onReload();
      setFeedback(
        nextValue
          ? `${acc.nama} resmi ditunjuk sebagai Admin Pembantu (berwenang menambahkan & mengelola data Ustadzah dan Ustadz).`
          : `Wewenang Admin Pembantu atas nama ${acc.nama} berhasil dicabut dan sesi aktif diperbarui.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memperbarui status Admin Pembantu.'
      );
    } finally {
      setSavingPembantuId(null);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !isSuperadminActor &&
      (newRole === 'superadmin' || newRole === 'dewan_pengasuh' || newRole === 'pengurus')
    ) {
      setErrorMsg(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak membuat akun Pengurus, Dewan Pengasuh, atau Superadmin.'
      );
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const body: Record<string, unknown> = {
        role: newRole,
        nama: newNama,
        jabatan: newJabatan,
        unit: newUnit,
      };
      if (newRole === 'santri') {
        body.santriId = newSantriId;
      } else if (newRole === 'wali_santri') {
        body.hubunganWali = newHubunganWali;
        body.anakIds = newAnakIds;
      } else {
        body.kodeIdentitas = newKodeId;
        body.username = newUsername;
        body.initialPassword = newInitialPassword;
      }

      const res = await apiRequest<{ data: AdminAccountView }>('/api/admin/accounts', {
        method: 'POST',
        body,
      });

      setCreateOpen(false);
      setNewNama('');
      setNewKodeId('');
      setNewUsername('');
      setNewJabatan('');
      setNewUnit('');
      setNewInitialPassword('');
      await onReload();
      setFeedback(
        res.data.activationCode
          ? `Akun ${res.data.nama} (${getRoleDisplayLabel(res.data.role)}) berhasil dibuat. Kode Aktivasi Resmi: ${res.data.activationCode}`
          : `Akun staf ${res.data.nama} (${res.data.kodeIdentitas}) berhasil dibuat dengan peran ${getRoleDisplayLabel(res.data.role)}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat akun baru.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (!canManageTargetAccount(resetTarget)) {
      setErrorMsg(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mereset sandi akun Superadmin, Dewan Pengasuh, atau Pengurus.'
      );
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const isStaff =
        resetTarget.role === 'superadmin' ||
        resetTarget.role === 'dewan_pengasuh' ||
        resetTarget.role === 'pengurus' ||
        resetTarget.role === 'asatidz';
      const payload =
        isStaff || resetMode === 'password' ? { newPassword: resetPasswordVal } : {};

      const res = await apiRequest<{ data: AdminAccountView }>(
        `/api/admin/accounts/${resetTarget.id}/reset-password`,
        {
          method: 'POST',
          body: payload,
        }
      );

      setResetTarget(null);
      setResetPasswordVal('');
      await onReload();
      setFeedback(
        res.data.activationCode
          ? `Password ${res.data.nama} direset dan sesi aktif dicabut. Kode Aktivasi Baru: ${res.data.activationCode}`
          : `Password ${res.data.nama} berhasil diperbarui oleh administrator dan seluruh sesi lama dicabut.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveWaliLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkTarget) return;
    setSubmitting(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/accounts/${linkTarget.id}/link-wali`, {
        method: 'PATCH',
        body: {
          anakIds: linkAnakIds,
          hubunganWali: linkHubungan,
        },
      });
      setLinkTarget(null);
      await onReload();
      setFeedback(`Tautan resmi anak untuk ${linkTarget.nama} berhasil diperbarui.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui tautan wali.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (acc: AdminAccountView) => {
    if (!canToggleTargetStatus(acc)) {
      setErrorMsg(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menonaktifkan atau mengaktifkan akun Pengurus maupun Dewan Pengasuh.'
      );
      return;
    }
    setErrorMsg(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/accounts/${acc.id}/status`, {
        method: 'PATCH',
        body: { isActive: !acc.isActive },
      });
      await onReload();
      setFeedback(
        !acc.isActive
          ? `Akun ${acc.nama} diaktifkan kembali.`
          : `Akun ${acc.nama} dinonaktifkan dan seluruh sesi aktif dicabut.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengubah status akun.');
    }
  };

  const handleActivateAccount = async (acc: AdminAccountView) => {
    if (!canManageTargetAccount(acc)) {
      setErrorMsg(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mengaktifkan akun Pengurus, Dewan Pengasuh, atau Superadmin.'
      );
      return;
    }
    setActivatingId(acc.id);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/accounts/${encodeURIComponent(acc.id)}/activate`, {
        method: 'POST',
      });
      await onReload();
      setFeedback(
        `Akun ${acc.nama} (${acc.kodeIdentitas}) berhasil diaktifkan oleh admin tanpa mengubah sandi maupun riwayat laporan.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengaktifkan akun.');
    } finally {
      setActivatingId(null);
    }
  };

  const handlePasswordResetDecision = async (
    acc: AdminAccountView,
    decision: 'approve' | 'reject'
  ) => {
    if (!canManageTargetAccount(acc)) {
      setErrorMsg(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak memproses permintaan reset sandi akun Superadmin, Dewan Pengasuh, atau Pengurus.'
      );
      return;
    }
    setResetDecisionId(acc.id);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        data: AdminAccountView;
        kodePersetujuan?: string;
        approvedExpiresAt?: string;
        auditWarning?: string;
      }>(`/api/admin/accounts/${encodeURIComponent(acc.id)}/approve-password-reset`, {
        method: 'POST',
        body: { decision },
      });
      await onReload();
      if (decision === 'approve' && res.kodePersetujuan) {
        setCopiedApprovalCode(false);
        setApprovedCodeBanner({
          nama: res.data.nama,
          username: res.data.username,
          kode: res.kodePersetujuan,
          expiresAt: res.approvedExpiresAt ?? '',
        });
        setFeedback(
          `Permintaan lupa sandi ${res.data.nama} disetujui. Sesi lama dicabut, lockout dibersihkan, dan status akun tetap aktif.`
        );
      } else {
        setFeedback(`Permintaan lupa sandi untuk ${res.data.nama} telah ditolak.`);
      }
      if (res.auditWarning) {
        setErrorMsg(res.auditWarning);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memproses permintaan lupa sandi.'
      );
    } finally {
      setResetDecisionId(null);
    }
  };

  const handleCopyApprovalCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedApprovalCode(true);
      window.setTimeout(() => setCopiedApprovalCode(false), 2000);
    } catch {
      setCopiedApprovalCode(false);
    }
  };

  const santriNameMap = useMemo(
    () => new Map(santriList.map((s) => [s.id, `${s.nama} (${s.nis})`])),
    [santriList]
  );

  return (
    <div className="space-y-6">
      {/* Top Security Metrics */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <MetricTile
          label="Total Akun Terdaftar"
          value={accounts.length}
          detail={`${activeCount} akun berstatus aktif`}
          accent="emerald"
          onClick={() => {
            setTab('akun');
            setRoleFilter('semua');
            setActivationFilter('semua');
            panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
        <MetricTile
          label="Menunggu Aktivasi Pertama"
          value={pendingActivationCount}
          detail="Filter belum aktivasi"
          accent={pendingActivationCount > 0 ? 'amber' : 'teal'}
          onClick={() => {
            setTab('akun');
            setRoleFilter('semua');
            setActivationFilter('belum_aktivasi');
            panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
        <MetricTile
          label="Akun Wali Santri Terhubung"
          value={waliCount}
          detail="Filter akun Wali Santri"
          accent="purple"
          onClick={() => {
            setTab('akun');
            setRoleFilter('wali_santri');
            setActivationFilter('semua');
            panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
        <MetricTile
          label="Catatan Audit Log"
          value={auditLogs.length}
          detail="Buka riwayat audit keamanan"
          accent="blue"
          onClick={() => {
            setTab('audit');
            panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
      </div>

      {/* Sub-Tabs & Action */}
      <div
        ref={panelRef}
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 scroll-mt-4"
      >
        <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg self-start">
          <button
            type="button"
            onClick={() => setTab('akun')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              tab === 'akun'
                ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
            }`}
          >
            Manajemen Akun &amp; Kode Aktivasi ({accounts.length})
            {pendingResetOnlyCount > 0 && (
              <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 border border-amber-300/70 dark:border-amber-700/60 text-[10px] font-bold text-[#855200] dark:text-amber-200">
                {pendingResetOnlyCount} lupa sandi
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              tab === 'audit'
                ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
            }`}
          >
            Audit Log Keamanan ({auditLogs.length})
          </button>
        </div>

        {tab === 'akun' && (
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              if (
                !isSuperadminActor &&
                (newRole === 'superadmin' || newRole === 'dewan_pengasuh' || newRole === 'pengurus')
              ) {
                setNewRole('wali_santri');
              }
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
            <span>Buat Akun Baru</span>
          </button>
        )}
      </div>

      {feedback && (
        <div className="p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
          {feedback}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs text-[#991B1B] dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}

      {tab === 'akun' && (
        <div className="space-y-4">
          {isSuperadminActor && (
            <div className="rounded-xl border border-[#D4AF37]/45 bg-gradient-to-r from-[#F9FBF9] via-white to-[#FFFBEB] dark:from-[#0D201A] dark:via-[#0F261F] dark:to-[#1C2115] p-4 space-y-3 shadow-xs">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#9A721A] dark:text-[#E8C55A] shrink-0" />
                    <span className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200">
                      Penunjukan Admin Pembantu (Khusus Superadmin)
                    </span>
                  </div>
                  <p className="text-[11px] text-[#526B61] dark:text-slate-300 leading-relaxed">
                    Pilih salah satu akun Pengurus terdaftar untuk dijadikan Admin Pembantu. Pengurus terpilih tetap login dengan akunnya yang sudah terdaftar dan otomatis mendapat form Master SDM khusus Putri (Pengurus Putri &amp; Ustadzah) dengan rincian bidang &amp; wewenang tugas setara Superadmin. Data SDM Putra, ranah Dewan Pengasuh, serta pengaturan inti Superadmin tetap di luar kendali Admin Pembantu, seluruh aktivitas tercatat di Audit Log, dan statusnya dapat dicabut kapan saja.
                  </p>
                </div>

                {registeredPengurusAccounts.length > 0 ? (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                    <select
                      aria-label="Pilih Pengurus Terdaftar untuk Admin Pembantu"
                      value={effectivePengurusId}
                      onChange={(e) => setSelectedPengurusId(e.target.value)}
                      className="px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100 font-medium min-w-[230px]"
                    >
                      {registeredPengurusAccounts.map((pg) => (
                        <option key={pg.id} value={pg.id}>
                          {pg.nama} ({pg.kodeIdentitas})
                          {pg.isAdminPembantu ? ' — Admin Pembantu Aktif' : ''}
                        </option>
                      ))}
                    </select>
                    {selectedPengurusAccount && (
                      <button
                        type="button"
                        disabled={savingPembantuId === selectedPengurusAccount.id}
                        onClick={() =>
                          void handleToggleAdminPembantu(
                            selectedPengurusAccount,
                            !selectedPengurusAccount.isAdminPembantu
                          )
                        }
                        className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                          selectedPengurusAccount.isAdminPembantu
                            ? 'border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                            : 'bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white'
                        }`}
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-[#E3BA54]" />
                        <span>
                          {savingPembantuId === selectedPengurusAccount.id
                            ? 'Memproses...'
                            : selectedPengurusAccount.isAdminPembantu
                            ? 'Cabut Admin Pembantu'
                            : 'Jadikan Admin Pembantu'}
                        </span>
                      </button>
                    )}
                  </div>
                ) : (
                  <span className="text-[11px] text-[#597067] dark:text-slate-400">
                    Belum ada akun Pengurus terdaftar.
                  </span>
                )}
              </div>

              {activeAdminPembantuAccounts.length > 0 && (
                <div className="pt-2 border-t border-[#E3EAE6] dark:border-[#1E3B31] flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                    Admin Pembantu Aktif:
                  </span>
                  {activeAdminPembantuAccounts.map((ap) => (
                    <span
                      key={ap.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-700/60 text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200"
                    >
                      <span>
                        {ap.nama} ({ap.kodeIdentitas})
                      </span>
                      <button
                        type="button"
                        disabled={savingPembantuId === ap.id}
                        onClick={() => void handleToggleAdminPembantu(ap, false)}
                        className="text-[10px] font-bold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer disabled:opacity-50"
                      >
                        Cabut
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {(approvedCodeBanner || pendingResetRequests.length > 0) && (
            <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/70 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#92400E] dark:text-amber-300 shrink-0" />
                  <span className="text-xs font-bold text-[#92400E] dark:text-amber-200">
                    Antrean Permintaan Lupa Sandi ({pendingResetRequests.length})
                  </span>
                </div>
                <span className="text-[11px] text-[#855200]/90 dark:text-amber-200/80">
                  Persetujuan tidak menonaktifkan akun, mempertahankan tautan wali, mencabut sesi lama, dan membuka akses &ldquo;Buat Sandi Baru&rdquo;.
                </span>
              </div>

              {approvedCodeBanner && (
                <div className="rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-[#0D201A] p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200">
                      Kode Persetujuan Satu Kali — {approvedCodeBanner.nama} ({approvedCodeBanner.username})
                    </div>
                    <div className="text-[11px] text-[#526B61] dark:text-slate-300">
                      Berikan 6 digit kode ini kepada yang bersangkutan untuk mengisi form &ldquo;Buat Sandi Baru&rdquo; di halaman login. Kode hanya ditampilkan sekali ini.
                      {approvedCodeBanner.expiresAt
                        ? ` Berlaku sampai ${formatDateTimeId(approvedCodeBanner.expiresAt)}.`
                        : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="px-3 py-1.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-700 font-mono text-base font-extrabold tracking-[0.2em] text-[#0C3B2E] dark:text-[#E8C55A]">
                      {approvedCodeBanner.kode}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyApprovalCode(approvedCodeBanner.kode)}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
                    >
                      {copiedApprovalCode ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedApprovalCode ? 'Disalin' : 'Salin'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setApprovedCodeBanner(null)}
                      className="px-2.5 py-2 rounded-lg text-[11px] font-semibold text-[#526B61] dark:text-slate-300 hover:underline cursor-pointer"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
              )}

              {pendingResetRequests.length > 0 && (
                <div className="divide-y divide-amber-200/70 dark:divide-amber-800/50 rounded-lg border border-amber-200/80 dark:border-amber-800/60 bg-white dark:bg-[#0D201A]">
                  {pendingResetRequests.map((acc) => {
                    const req = acc.passwordResetRequest;
                    const isApproved = req?.status === 'approved';
                    const isBusy = resetDecisionId === acc.id;
                    return (
                      <div
                        key={acc.id}
                        className="p-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                              {acc.nama}
                            </span>
                            <span className="text-[11px] text-[#597067] dark:text-slate-300">
                              {getRoleDisplayLabel(acc.role)} · NIS {req?.requestedByNis || acc.kodeIdentitas}
                            </span>
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                isApproved
                                  ? 'bg-emerald-100 dark:bg-emerald-950/70 text-[#0C3B2E] dark:text-emerald-200'
                                  : 'bg-amber-100 dark:bg-amber-950/70 text-[#855200] dark:text-amber-200'
                              }`}
                            >
                              {isApproved ? 'Akses Buat Sandi Terbuka' : 'Menunggu Persetujuan'}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400">
                            {acc.username}
                            {req?.requestedAt ? ` · Diajukan ${formatDateTimeId(req.requestedAt)}` : ''}
                            {isApproved && req?.approvedExpiresAt
                              ? ` · Berlaku s/d ${formatDateTimeId(req.approvedExpiresAt)}`
                              : ''}
                          </div>
                        </div>

                        {canManageTargetAccount(acc) && (
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handlePasswordResetDecision(acc, 'approve')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <KeyRound className="w-3 h-3 text-[#E3BA54]" />
                              <span>
                                {isBusy
                                  ? 'Memproses...'
                                  : isApproved
                                  ? 'Terbitkan Kode Baru'
                                  : 'Setujui & Buka Akses'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handlePasswordResetDecision(acc, 'reject')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Tolak</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Role Filter + Search */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap gap-1 p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg w-fit">
              {(
                [
                  { id: 'semua', label: 'Semua Peran' },
                  { id: 'dewan_pengasuh', label: 'Dewan Pengasuh' },
                  { id: 'pengurus', label: 'Pengurus' },
                  { id: 'asatidz', label: 'Asatidz' },
                  { id: 'santri', label: 'Santri' },
                  { id: 'wali_santri', label: 'Wali Santri' },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setRoleFilter(r.id);
                    setActivationFilter('semua');
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    roleFilter === r.id && activationFilter === 'semua'
                      ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 font-semibold shadow-xs'
                      : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                  }`}
                >
                  {r.label}
                </button>
              ))}
              {activationFilter === 'belum_aktivasi' && (
                <button
                  type="button"
                  onClick={() => setActivationFilter('semua')}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-md bg-amber-100 dark:bg-amber-950/60 text-[#855200] dark:text-amber-300 cursor-pointer"
                >
                  Menunggu Aktivasi ×
                </button>
              )}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, ID/NIS, atau username..."
                className="w-full sm:w-64 pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
              />
            </div>
          </div>

          <DataPanel
            title="Daftar Akun Pengguna Resmi PORTAL AL-HIKAM"
            subtitle="Role ditetapkan administrator. Akun ganda berdasarkan NIS ditolak otomatis. Wali (Ayah/Ibu) dapat memiliki akun terpisah untuk anak yang sama."
            noPadding
          >
            {filteredAccounts.length === 0 ? (
              <EmptyState
                title="Tidak ada akun yang cocok"
                description="Ubah filter peran atau kata kunci pencarian."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                      <th className="py-3 px-4">Nama &amp; Identitas</th>
                      <th className="py-3 px-4">Peran &amp; Kredensial</th>
                      <th className="py-3 px-4">Tautan Anak / Kode Aktivasi</th>
                      <th className="py-3 px-4">Status &amp; Login Terakhir</th>
                      <th className="py-3 px-4 text-right">Aksi Admin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                    {filteredAccounts.map((acc) => (
                      <tr key={acc.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23] align-top">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{acc.nama}</div>
                          <div className="text-[11px] text-[#597067] dark:text-slate-300">{acc.jabatan}</div>
                          <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400 mt-0.5">
                            {acc.role === 'santri' ? `NIS ${acc.kodeIdentitas}` : `ID ${acc.kodeIdentitas}`}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-[#14241E] dark:text-slate-100">
                              {getRoleDisplayLabel(acc.role)}
                            </span>
                            {acc.isAdminPembantu && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 border border-amber-300/70 dark:border-amber-700/60 text-[10px] font-bold text-[#855200] dark:text-amber-200 whitespace-nowrap">
                                Admin Pembantu
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-[#597067] dark:text-slate-300 mt-0.5">
                            {acc.username}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 max-w-[260px]">
                          {acc.role === 'wali_santri' && acc.anakIds && acc.anakIds.length > 0 && (
                            <div className="space-y-0.5 mb-1.5">
                              {acc.anakIds.map((id) => (
                                <div key={id} className="text-[11px] text-[#14241E] dark:text-slate-100">
                                  · {santriNameMap.get(id) ?? id}
                                </div>
                              ))}
                            </div>
                          )}
                          {(() => {
                            const info = accountActivityMap.get(acc.id);
                            const showCode =
                              Boolean(acc.activationCode) && !info?.hideStaleActivationCode;
                            return showCode ? (
                              <div className="inline-block px-2 py-0.5 rounded bg-[#FEF3C7] dark:bg-amber-950/60 border border-[#F59E0B]/30 dark:border-amber-700/50 font-mono text-[11px] font-semibold text-[#92400E] dark:text-amber-200">
                                Kode: {acc.activationCode}
                              </div>
                            ) : (
                              <span className="text-[11px] text-[#647D73] dark:text-slate-400">
                                {info?.credentialLabel ??
                                  (acc.isActivated ? 'Password pribadi aktif' : '—')}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {(() => {
                            const info = accountActivityMap.get(acc.id);
                            const showActivityChips =
                              (!acc.isActivated || Boolean(info?.isUnloggedActivity)) &&
                              ((acc.jumlahLaporanLiburan ?? 0) > 0 ||
                                Boolean(acc.adaUzurLiburan) ||
                                (acc.jumlahAuditMandiri ?? 0) > 0 ||
                                Boolean(info?.hasDeviceToken && !acc.lastLoginAt));
                            return (
                              <div className="flex flex-col gap-1">
                                <StatusIndicator
                                  label={
                                    !acc.isActive
                                      ? 'Dinonaktifkan'
                                      : acc.isActivated
                                      ? 'Aktif'
                                      : 'Menunggu Aktivasi'
                                  }
                                  tone={
                                    !acc.isActive
                                      ? 'danger'
                                      : acc.isActivated
                                      ? 'success'
                                      : 'warning'
                                  }
                                />
                                <span
                                  className={`text-[11px] font-mono ${
                                    info?.isUnloggedActivity
                                      ? 'text-[#855200] dark:text-amber-200 font-medium'
                                      : 'text-[#647D73] dark:text-slate-400'
                                  }`}
                                >
                                  {info?.displayLoginText ??
                                    (acc.lastLoginAt
                                      ? `Login ${formatDateTimeId(acc.lastLoginAt)}`
                                      : 'Belum pernah login')}
                                </span>
                                {showActivityChips && (
                                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                    {(acc.jumlahLaporanLiburan ?? 0) > 0 && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 border border-amber-300/70 dark:border-amber-700/60 text-[10px] font-semibold text-[#855200] dark:text-amber-200">
                                        {acc.jumlahLaporanLiburan} laporan
                                      </span>
                                    )}
                                    {acc.adaUzurLiburan && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#E5F3EC] dark:bg-[#132B23] border border-[#8FB9A8] dark:border-emerald-700/60 text-[10px] font-semibold text-[#0C3B2E] dark:text-emerald-200">
                                        Uzur
                                      </span>
                                    )}
                                    {(acc.jumlahAuditMandiri ?? 0) > 0 && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800/60 text-[10px] font-semibold text-sky-800 dark:text-sky-200">
                                        {acc.jumlahAuditMandiri} audit
                                      </span>
                                    )}
                                    {info?.hasDeviceToken && !acc.lastLoginAt && (
                                      <span
                                        title={
                                          info.deviceTokenUpdatedAt
                                            ? `Perangkat tercatat ${formatDateTimeId(info.deviceTokenUpdatedAt)}`
                                            : 'Perangkat tercatat di sistem'
                                        }
                                        className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/70 border border-slate-300/70 dark:border-slate-700 text-[10px] font-semibold text-slate-700 dark:text-slate-200"
                                      >
                                        Perangkat tercatat
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {isSuperadminActor &&
                              userHasRole(acc, 'pengurus') &&
                              !userHasRole(acc, 'superadmin') && (
                                <button
                                  type="button"
                                  disabled={savingPembantuId === acc.id}
                                  onClick={() =>
                                    void handleToggleAdminPembantu(acc, !acc.isAdminPembantu)
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                                    acc.isAdminPembantu
                                      ? 'border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                                      : 'border-[#BBDCC9] dark:border-emerald-800/70 text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#E5F3EC] dark:hover:bg-[#132B23]'
                                  }`}
                                >
                                  <ShieldCheck className="w-3 h-3 text-[#9A721A] dark:text-[#E8C55A]" />
                                  <span>
                                    {savingPembantuId === acc.id
                                      ? 'Proses...'
                                      : acc.isAdminPembantu
                                      ? 'Cabut Pembantu'
                                      : 'Jadikan Pembantu'}
                                  </span>
                                </button>
                              )}
                            {acc.role === 'wali_santri' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setLinkTarget(acc);
                                  setLinkAnakIds(acc.anakIds ?? []);
                                  setLinkHubungan(acc.hubunganWali ?? 'Ayah');
                                  setErrorMsg(null);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] text-[11px] font-semibold cursor-pointer"
                              >
                                <Link2 className="w-3 h-3" />
                                <span>Tautkan Anak</span>
                              </button>
                            )}
                            {canManageTargetAccount(acc) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setResetTarget(acc);
                                  setResetMode(
                                    acc.role === 'santri' || acc.role === 'wali_santri'
                                      ? 'kode'
                                      : 'password'
                                  );
                                  setResetPasswordVal('');
                                  setErrorMsg(null);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] text-[11px] font-semibold cursor-pointer"
                              >
                                <KeyRound className="w-3 h-3 text-[#9A721A] dark:text-[#E8C55A]" />
                                <span>Reset Sandi</span>
                              </button>
                            )}
                            {!acc.isActivated && canManageTargetAccount(acc) && (
                              <button
                                type="button"
                                disabled={activatingId === acc.id}
                                onClick={() => void handleActivateAccount(acc)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#BBDCC9] dark:border-emerald-800/70 bg-[#E5F3EC] dark:bg-[#132B23] text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#D5ECE0] dark:hover:bg-[#1B3D32] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <UserCheck className="w-3 h-3" />
                                <span>
                                  {activatingId === acc.id ? 'Mengaktifkan...' : 'Aktifkan'}
                                </span>
                              </button>
                            )}
                            {canToggleTargetStatus(acc) && (
                              <button
                                type="button"
                                onClick={() => handleToggleActive(acc)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer ${
                                  acc.isActive
                                    ? 'border-[#F2CACA] dark:border-rose-800/60 text-[#B91C1C] dark:text-rose-300 hover:bg-[#FEF2F2] dark:hover:bg-rose-950/60'
                                    : 'border-[#BBDCC9] dark:border-emerald-800/70 text-[#157347] dark:text-emerald-300 hover:bg-[#E5F3EC] dark:hover:bg-[#1B3D32]'
                                }`}
                              >
                                {acc.isActive ? (
                                  <>
                                    <UserX className="w-3 h-3" />
                                    <span>Nonaktifkan</span>
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="w-3 h-3" />
                                    <span>{!acc.isActivated ? 'Aktifkan Akses' : 'Aktifkan'}</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </DataPanel>
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1 p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg w-fit">
            {[
              'semua',
              'Autentikasi',
              'Manajemen Akun',
              'Administrasi',
              'Perizinan',
              'Keuangan',
              'Mode Liburan',
              'Akademik',
            ].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setAuditCat(cat)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  auditCat === cat
                    ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 font-semibold shadow-xs'
                    : 'text-[#526B61] dark:text-slate-300'
                }`}
              >
                {cat === 'semua' ? 'Semua Kategori' : cat}
              </button>
            ))}
          </div>

          <DataPanel
            title="Audit Log Aktivitas & Keamanan Sistem"
            subtitle="Mencatat setiap upaya login, aktivasi akun, reset password, verifikasi perizinan manual/QR, dan perubahan administratif."
            noPadding
          >
            {filteredAudit.length === 0 ? (
              <EmptyState
                title="Belum ada catatan log pada kategori ini"
                description="Aktivitas keamanan tercatat otomatis oleh server."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                      <th className="py-3 px-4">Waktu</th>
                      <th className="py-3 px-4">Aktor &amp; Peran</th>
                      <th className="py-3 px-4">Kategori &amp; Aksi</th>
                      <th className="py-3 px-4">Target &amp; Keterangan</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                    {filteredAudit.map((log) => (
                      <tr key={log.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23] align-top">
                        <td className="py-3 px-4 font-mono text-[11px] text-[#597067] dark:text-slate-300 whitespace-nowrap">
                          {formatDateTimeId(log.waktu)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{log.aktorNama}</div>
                          <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                            {log.aktorRole} · ID {log.aktorId}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-medium text-[#14241E] dark:text-slate-100">{log.kategori}</div>
                          <div className="text-[11px] font-mono text-[#597067] dark:text-slate-300">{log.aksi}</div>
                        </td>
                        <td className="py-3 px-4 max-w-[340px]">
                          <div className="font-medium text-[#14241E] dark:text-slate-100">{log.target}</div>
                          <div className="text-[#4C635A] dark:text-slate-300 mt-0.5 leading-snug">{log.detail}</div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <StatusIndicator
                            label={
                              log.status === 'berhasil'
                                ? 'Berhasil'
                                : log.status === 'peringatan'
                                ? 'Peringatan'
                                : 'Ditolak'
                            }
                            tone={
                              log.status === 'berhasil'
                                ? 'success'
                                : log.status === 'peringatan'
                                ? 'warning'
                                : 'danger'
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </DataPanel>
        </div>
      )}

      {/* MODAL: BUAT AKUN BARU */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Buat Akun Pengguna Baru"
        subtitle="Role ditentukan penuh oleh administrator. Santri dan Wali akan menerima Kode Aktivasi resmi."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreateAccount} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Peran Portal (Ditetapkan Administrator)
            </label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
            >
              <option value="wali_santri">Wali Santri (Ayah / Ibu / Wali)</option>
              <option value="santri">Santri (Dari Data Induk Santri)</option>
              <option value="asatidz">Asatidz (Pengajar / Musyrif)</option>
              {isSuperadminActor && (
                <>
                  <option value="pengurus">Pengurus Pesantren</option>
                  <option value="dewan_pengasuh">Dewan Pengasuh</option>
                </>
              )}
            </select>
          </div>

          {newRole === 'santri' ? (
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Pilih Data Santri Terdaftar (Pencegahan NIS Ganda Aktif)
              </label>
              <select
                value={newSantriId}
                onChange={(e) => setNewSantriId(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
              >
                {santriList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nama} — NIS {s.nis} ({s.asrama})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-[#597067] dark:text-slate-300 mt-1">
                Sistem otomatis menghasilkan Kode Aktivasi resmi dan menolak pembuatan apabila NIS
                sudah memiliki akun.
              </p>
            </div>
          ) : newRole === 'wali_santri' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                    Nama Lengkap Wali
                  </label>
                  <input
                    type="text"
                    required
                    value={newNama}
                    onChange={(e) => setNewNama(e.target.value)}
                    placeholder="Contoh: Ibu Hj. Siti Aminah"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                    Hubungan dengan Santri
                  </label>
                  <select
                    value={newHubunganWali}
                    onChange={(e) =>
                      setNewHubunganWali(e.target.value as 'Ayah' | 'Ibu' | 'Wali')
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                  >
                    <option value="Ayah">Ayah</option>
                    <option value="Ibu">Ibu</option>
                    <option value="Wali">Wali Resmi</option>
                  </select>
                </div>
              </div>
              <div className="p-3 rounded-lg border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914] space-y-2">
                <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                  Hubungkan Resmi dengan Anak (Bisa Lebih dari Satu Santri):
                </div>
                <div
                  className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto overscroll-contain touch-pan-y"
                  style={{ WebkitOverflowScrolling: 'touch' }}
                >
                  {santriList.map((s) => {
                    const checked = newAnakIds.includes(s.id);
                    return (
                      <label key={s.id} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setNewAnakIds((prev) => [...prev, s.id]);
                            } else {
                              setNewAnakIds((prev) => prev.filter((id) => id !== s.id));
                            }
                          }}
                          className="accent-[#0C3B2E]"
                        />
                        <span className="truncate">
                          {s.nama} ({s.nis})
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  Nama Lengkap Staf
                </label>
                <input
                  type="text"
                  required
                  value={newNama}
                  onChange={(e) => setNewNama(e.target.value)}
                  placeholder="Nama lengkap beserta gelar"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                    ID Pengguna
                  </label>
                  <input
                    type="text"
                    required
                    value={newKodeId}
                    onChange={(e) => setNewKodeId(e.target.value.toUpperCase())}
                    placeholder="Contoh: AS-031"
                    className="w-full px-3 py-2 text-sm font-mono uppercase rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value.toLowerCase())}
                    placeholder="Contoh: ustadz.budi"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                    Jabatan
                  </label>
                  <input
                    type="text"
                    value={newJabatan}
                    onChange={(e) => setNewJabatan(e.target.value)}
                    placeholder="Contoh: Guru Kitab Kuning"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                    Password Awal (Min. 8 Karakter)
                  </label>
                  <input
                    type="password"
                    minLength={8}
                    required
                    value={newInitialPassword}
                    onChange={(e) => setNewInitialPassword(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E7EEEA] dark:border-[#1E3B31]">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Memproses...' : 'Simpan Akun Baru'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: RESET PASSWORD ADMIN */}
      <Modal
        open={resetTarget !== null}
        onClose={() => setResetTarget(null)}
        title={resetTarget ? `Reset Password — ${resetTarget.nama}` : ''}
        subtitle="Seluruh sesi login aktif pengguna ini akan segera dicabut."
      >
        {resetTarget && (
          <form onSubmit={handleResetPassword} className="space-y-4">
            {(resetTarget.role === 'santri' || resetTarget.role === 'wali_santri') && (
              <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg">
                <button
                  type="button"
                  onClick={() => setResetMode('kode')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                    resetMode === 'kode' ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs' : 'text-[#526B61] dark:text-slate-300'
                  }`}
                >
                  Terbitkan Kode Aktivasi Baru
                </button>
                <button
                  type="button"
                  onClick={() => setResetMode('password')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                    resetMode === 'password'
                      ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                      : 'text-[#526B61] dark:text-slate-300'
                  }`}
                >
                  Tetapkan Password Baru Langsung
                </button>
              </div>
            )}

            {resetMode === 'kode' &&
            (resetTarget.role === 'santri' || resetTarget.role === 'wali_santri') ? (
              <div className="p-3.5 rounded-lg bg-[#FFFBEB] dark:bg-amber-950/40 border border-[#F59E0B]/30 dark:border-amber-700/50 text-xs text-[#78350F] dark:text-amber-200 leading-relaxed">
                Password lama akan dihapus dan sistem menerbitkan{' '}
                <span className="font-semibold">Kode Aktivasi baru</span> agar santri/wali dapat
                mengatur ulang password pribadinya secara mandiri.
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  Password Baru (Min. 8 Karakter)
                </label>
                <input
                  type="password"
                  minLength={8}
                  maxLength={72}
                  required
                  value={resetPasswordVal}
                  onChange={(e) => setResetPasswordVal(e.target.value)}
                  placeholder="Masukkan password baru minimal 8 karakter"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#E3BA54]" />
                <span>{submitting ? 'Memproses...' : 'Konfirmasi Reset Password'}</span>
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODAL: TAUTKAN WALI - ANAK */}
      <Modal
        open={linkTarget !== null}
        onClose={() => setLinkTarget(null)}
        title={linkTarget ? `Tautan Resmi Anak — ${linkTarget.nama}` : ''}
        subtitle="Wali hanya dapat memantau santri yang dihubungkan secara resmi di sini."
      >
        {linkTarget && (
          <form onSubmit={handleSaveWaliLink} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Hubungan Wali
              </label>
              <select
                value={linkHubungan}
                onChange={(e) => setLinkHubungan(e.target.value as 'Ayah' | 'Ibu' | 'Wali')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
              >
                <option value="Ayah">Ayah</option>
                <option value="Ibu">Ibu</option>
                <option value="Wali">Wali Resmi</option>
              </select>
            </div>

            <div className="p-3 rounded-lg border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914] space-y-2">
              <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                Centang Anak / Santri yang Terhubung:
              </div>
              <div
                className="space-y-1.5 max-h-48 overflow-y-auto overscroll-contain touch-pan-y"
                style={{ WebkitOverflowScrolling: 'touch' }}
              >
                {santriList.map((s) => {
                  const checked = linkAnakIds.includes(s.id);
                  return (
                    <label key={s.id} className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setLinkAnakIds((prev) => [...prev, s.id]);
                          } else {
                            setLinkAnakIds((prev) => prev.filter((id) => id !== s.id));
                          }
                        }}
                        className="accent-[#0C3B2E]"
                      />
                      <span>
                        {s.nama} — NIS {s.nis} ({s.asrama})
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLinkTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting || linkAnakIds.length === 0}
                className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Tautan Anak'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
