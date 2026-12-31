/**
 * Domain backend module for Authentication, Onboarding, Forgot Password,
 * Account Profile, Staff Monitoring, Admin Account Management, and Master SDM.
 *
 * Public / Pre-auth routes:
 * - GET  /auth/config
 * - POST /auth/setup-passcode
 * - POST /auth/login/staf
 * - POST /auth/login/wali
 * - POST /auth/login
 * - POST /auth/login/santri
 * - GET  /auth/santri-onboarding/options
 * - POST /auth/santri-onboarding/verify
 * - POST /auth/santri-onboarding/complete
 * - GET  /auth/staff-onboarding/options
 * - POST /auth/staff-onboarding/preview
 * - POST /auth/staff-onboarding/complete
 * - GET  /auth/wali-onboarding/lookup-nis
 * - POST /auth/register-wali
 * - POST /auth/activate
 * - POST /auth/forgot-password/request
 * - POST /auth/forgot-password/status
 * - POST /auth/forgot-password/complete
 *
 * Authenticated routes:
 * - POST   /auth/logout
 * - GET    /auth/me
 * - POST   /wali/children
 * - PATCH  /account/profile/photo
 * - PATCH  /account/profile/kitab
 * - GET    /staff
 * - GET    /admin/accounts
 * - POST   /admin/accounts
 * - POST   /admin/accounts/:id/reset-password
 * - POST   /admin/accounts/:id/approve-password-reset
 * - POST   /admin/accounts/:id/activate
 * - POST   /admin/accounts/recover-missing-santri
 * - PATCH  /admin/accounts/:id/link-wali
 * - PATCH  /admin/accounts/:id/status
 * - PATCH  /admin/accounts/:id/admin-pembantu
 * - GET    /admin/audit-logs
 * - PATCH  /admin/accounts/:id
 * - DELETE /admin/accounts/:id
 * - POST   /admin/change-own-password
 * - GET    /admin/sdm
 * - POST   /admin/sdm
 * - PATCH  /admin/sdm/:id
 * - DELETE /admin/sdm/:id
 *
 * One-way DAG: imports only from ./core, ../clientCrypto, ../defaultSeedData,
 * ../../components/liburan/liburanTimeValidation, ../../shared/relations,
 * and ../../shared/types.
 */

import {
  detectPasswordHashFormat,
  hashPasswordBrowser,
  verifyPasswordBrowser,
} from '../clientCrypto';
import {
  appendAuditLogToSheets,
  fetchAuditLogsFromSheets,
  type SheetLogRow,
} from '../sheetsAdapter';
import {
  getJakartaNowIso,
  type PasswordResetRequestRecord,
  type PortalStoreState,
  type StoredUserRecord,
} from '../defaultSeedData';
import { parseServerWibIsoToEpochMs } from '../../components/liburan/liburanTimeValidation';
import {
  normalizeTextKey,
  normalizeRefId,
  santriBelongsToDaerah,
  santriBelongsToKamar,
} from '../../shared/relations';
import {
  PENGURUS_BIDANG_OPTIONS,
  extractValidPengurusTasks,
  extractValidStaffRanahList,
  getStaffRanahList,
  getUserRoles,
  hasProtectedLeadershipRole,
  isAdminPembantuActor,
  isStaffRanah,
  isTrueSuperadminAccount,
  resolveStaffGolongan,
  userHasRole,
  type AdminAccountView,
  type AuditLogRecord,
  type SantriRecord,
  type StaffRanah,
  type StaffRecord,
  type UserAccount,
  type UserRole,
} from '../../shared/types';
import { isD1ProxyConfigured } from '../../services/d1Client';
import {
  buildSantriNisMap,
  checkD1UsersHealth,
  deleteD1User,
  findD1UsersByQuery,
  isD1UsersAvailable,
  mergeD1UsersIntoState,
  patchD1User,
  upsertD1User,
  type D1UsersQuery,
} from './d1Users';
import {
  BackendHttpError,
  ROUTE_NOT_HANDLED,
  addAuditLog,
  buildAuditEntry,
  captureCollectionSnapshot,
  cleanStr,
  cloneCollectionValue,
  createSessionToken,
  delayMs,
  ensureSuperadminExists,
  fetchSupabaseCollectionRowsByKeys,
  formatSupabaseError,
  genId,
  generateActivationCode,
  generateSantriUsername,
  getStore,
  getStoreSessionEpoch,
  getSupabaseReadError,
  getSupabaseReadStatus,
  hasPengurusCapability,
  inFlightWriteKeys,
  isAllowedFotoUrl,
  isPaymentRequiredError,
  isSupabaseConfigured,
  isSupabasePaymentBlocked,
  lastKeySyncAt,
  mergeArrayIds,
  nextSequentialCode,
  parseRowDataValue,
  parseSupabaseRestError,
  persistAuditLogEntryCas,
  persistChanges,
  PHOTO_SAVE_D1_TIMEOUT_MS,
  isAbortOrTimeoutError,
  isRetryableNetworkFailure,
  persistOrThrow,
  randomHex,
  refreshCollectionsFromSupabase,
  requireAuth,
  requireRole,
  resetStoreInitState,
  restoreCollectionSnapshot,
  revokeAllUserSessions,
  revokeSessionToken,
  toPublicUser,
  tripSupabasePaymentBlock,
  writeStateToLocalStorage,
} from './core';

export const HANDLER_NOT_MATCHED = ROUTE_NOT_HANDLED;

export interface AuthPublicRouteContext {
  store: PortalStoreState;
  method: string;
  route: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
}

export interface AuthRouteContext extends AuthPublicRouteContext {
  token: string | null;
  user: UserAccount;
}

export interface AuthUnifiedRouteContext extends AuthPublicRouteContext {
  token: string | null;
  user: UserAccount | null;
}

// =========================================================================
// RATE-LIMIT, LOCKOUT & FORGOT-PASSWORD COOLDOWN STATE
// =========================================================================

export const RATE_LIMIT_WINDOW_MS = 1000 * 60 * 10; // 10 minutes
export const MAX_LOGIN_ATTEMPTS = 5;

export interface AttemptBucket {
  count: number;
  firstAttemptAt: number;
  blockedUntil: number;
}

export const loginAttempts = new Map<string, AttemptBucket>();
export const publicReadRateMap = new Map<string, { count: number; resetAt: number }>();

export const FORGOT_PASSWORD_COOLDOWN_MS = 5 * 60 * 1000; // 5 menit anti-spam per NIS
export const FORGOT_PASSWORD_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam
export const forgotPasswordCooldownMap = new Map<string, number>();

export function checkLoginRateLimit(key: string): {
  allowed: boolean;
  retryAfterSeconds: number;
  remainingAttempts: number;
} {
  const now = Date.now();
  const bucket = loginAttempts.get(key);
  if (!bucket) {
    return { allowed: true, retryAfterSeconds: 0, remainingAttempts: MAX_LOGIN_ATTEMPTS };
  }
  if (bucket.blockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((bucket.blockedUntil - now) / 1000),
      remainingAttempts: 0,
    };
  }
  if (now - bucket.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
    loginAttempts.delete(key);
    return { allowed: true, retryAfterSeconds: 0, remainingAttempts: MAX_LOGIN_ATTEMPTS };
  }
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remainingAttempts: Math.max(0, MAX_LOGIN_ATTEMPTS - bucket.count),
  };
}

export function recordFailedLogin(key: string): {
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const existing = loginAttempts.get(key);
  let bucket: AttemptBucket;
  if (!existing || now - existing.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
    bucket = { count: 1, firstAttemptAt: now, blockedUntil: 0 };
  } else {
    bucket = { ...existing, count: existing.count + 1 };
  }

  if (bucket.count >= MAX_LOGIN_ATTEMPTS) {
    bucket.blockedUntil = now + RATE_LIMIT_WINDOW_MS;
    loginAttempts.set(key, bucket);
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil(RATE_LIMIT_WINDOW_MS / 1000),
    };
  }

  loginAttempts.set(key, bucket);
  return {
    locked: false,
    remainingAttempts: MAX_LOGIN_ATTEMPTS - bucket.count,
    retryAfterSeconds: 0,
  };
}

export function clearFailedLogins(key: string): void {
  loginAttempts.delete(key);
}

export function generateSixDigitApprovalCode(): string {
  const buf = new Uint32Array(1);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    throw new BackendHttpError('Generator keamanan perangkat tidak tersedia.', 500);
  }
  return String(buf[0] % 1_000_000).padStart(6, '0');
}

export function clearFailedLoginsForUser(state: PortalStoreState, target: StoredUserRecord): void {
  const identifiers = new Set<string>();
  if (target.username?.trim()) identifiers.add(target.username.trim().toLowerCase());
  if (target.kodeIdentitas?.trim()) {
    const rawKode = target.kodeIdentitas.trim().toLowerCase();
    identifiers.add(rawKode);
    const compactKode = rawKode.replace(/[\s-]+/g, '');
    if (compactKode) identifiers.add(compactKode);
  }
  const relatedSantriIds = new Set<string>();
  if (target.santriId) relatedSantriIds.add(target.santriId);
  if (Array.isArray(target.anakIds)) {
    for (const id of target.anakIds) {
      if (id) relatedSantriIds.add(id);
    }
  }
  if (Array.isArray(target.santriIds)) {
    for (const id of target.santriIds) {
      if (id) relatedSantriIds.add(id);
    }
  }
  for (const s of state.santri) {
    if (relatedSantriIds.has(s.id) && s.nis?.trim()) {
      identifiers.add(s.nis.trim().toLowerCase());
    }
  }
  for (const id of identifiers) {
    clearFailedLogins(`santri:client:${id}`);
    clearFailedLogins(`wali:client:${id}`);
    clearFailedLogins(`staf:client:${id}`);
    clearFailedLogins(`forgot-complete:santri:${id}`);
    clearFailedLogins(`forgot-complete:wali_santri:${id}`);
  }
}

export function checkPublicReadRateLimit(
  key: string,
  maxRequests = 60,
  windowMs = 60_000
): boolean {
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

function parseTimestampEpochSafe(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const parsed = parseServerWibIsoToEpochMs(iso);
  if (parsed !== null) return parsed;
  const fallback = Date.parse(iso);
  return Number.isFinite(fallback) ? fallback : 0;
}

// =========================================================================
// CAS PERSISTENCE & AUTH MUTATION HELPERS
// =========================================================================

async function lookupAndMergeD1Users(
  state: PortalStoreState,
  query: D1UsersQuery,
  options?: { disableAbortSignal?: boolean; caller?: string }
): Promise<{ ok: boolean; users: StoredUserRecord[]; status?: number; error?: string }> {
  if (!isD1UsersAvailable()) {
    return { ok: false, users: [], error: 'Worker D1 /api/users belum dikonfigurasi.' };
  }
  const res = await findD1UsersByQuery(query, options);
  if (res.ok && res.users.length > 0) {
    mergeD1UsersIntoState(state, res.users, false);
    lastKeySyncAt.set('users', Date.now());
  }
  return { ok: res.ok, users: res.users, status: res.status, error: res.error };
}

export async function persistUsersPatchCas(
  state: PortalStoreState,
  patches: Array<{ id: string } & Partial<StoredUserRecord>>,
  options: { maxAttempts?: number; actionLabel?: string } = {}
): Promise<StoredUserRecord[]> {
  const actionLabel = options.actionLabel ?? 'Menyimpan perubahan akun';

  const applyPatchesLocally = (): StoredUserRecord[] => {
    const updatedList: StoredUserRecord[] = [];
    for (const patch of patches) {
      const idx = state.users.findIndex((u) => u.id === patch.id);
      if (idx < 0) {
        throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
      }
      const nextRec: StoredUserRecord = {
        ...state.users[idx],
        ...cloneCollectionValue(patch),
      };
      state.users[idx] = nextRec;
      updatedList.push(nextRec);
    }
    writeStateToLocalStorage(state);
    return updatedList;
  };

  if (!isD1UsersAvailable()) {
    return applyPatchesLocally();
  }

  const epochAtStart = getStoreSessionEpoch();
  const santriNisMap = buildSantriNisMap(state);
  inFlightWriteKeys.add('users');
  try {
    const updatedTargets: StoredUserRecord[] = [];
    for (const patch of patches) {
      let existing = state.users.find((u) => u && u.id === patch.id);
      if (!existing) {
        const fetched = await findD1UsersByQuery({ id: patch.id });
        if (fetched.ok && fetched.users.length > 0) {
          existing = fetched.users[0];
        }
      }
      if (!existing) {
        throw new BackendHttpError('Akun pengguna tidak ditemukan di tabel users D1.', 404);
      }
      const mergedRecord: StoredUserRecord = {
        ...cloneCollectionValue(existing),
        ...cloneCollectionValue(patch),
      };
      const saveRes = await patchD1User(
        patch.id,
        patch,
        mergedRecord,
        santriNisMap
      );
      if (!saveRes.ok) {
        console.warn(
          `[Auth D1 users] ${actionLabel} gagal di server, disimpan sementara lokal:`,
          saveRes.error || saveRes.status
        );
        return applyPatchesLocally();
      }
      updatedTargets.push(saveRes.user ?? mergedRecord);
    }

    if (epochAtStart === getStoreSessionEpoch()) {
      mergeD1UsersIntoState(state, updatedTargets, false);
      lastKeySyncAt.set('users', Date.now());
      writeStateToLocalStorage(state);
    }
    return updatedTargets;
  } finally {
    inFlightWriteKeys.delete('users');
  }
}

export async function commitAuthUserMutation(
  state: PortalStoreState,
  options: {
    mutatedUsers?: StoredUserRecord[];
    userPatches?: Array<{ id: string } & Partial<StoredUserRecord>>;
    mutatedStaff?: StaffRecord[];
    newAuditEntries?: AuditLogRecord[];
    snapshot: Record<string, unknown>;
    tokenToRevokeOnError?: string;
    actionLabel: string;
  }
): Promise<void> {
  const staffChanged = Boolean(options.mutatedStaff && options.mutatedStaff.length > 0);
  const santriNisMap = buildSantriNisMap(state);

  try {
    if (staffChanged && isD1ProxyConfigured()) {
      const readRes = await refreshCollectionsFromSupabase(state, ['staff'], false);
      if (!readRes.ok) {
        console.warn(
          '[Auth D1] Refresh pra-simpan (staff) gagal, memakai snapshot lokal:',
          readRes.error || readRes.status
        );
      }
    }

    const usersToUpsert: StoredUserRecord[] = [];
    const patchesToSave: Array<{ id: string; patch: Partial<StoredUserRecord>; full: StoredUserRecord }> = [];

    if (options.mutatedUsers) {
      for (const rawUser of options.mutatedUsers) {
        const cloned = cloneCollectionValue(rawUser);
        const idx = state.users.findIndex((u) => u.id === cloned.id);
        let mergedUser: StoredUserRecord;
        if (idx >= 0) {
          const existing = state.users[idx];
          const mergedAnakIds = mergeArrayIds(existing.anakIds, cloned.anakIds);
          const mergedSantriIds = mergeArrayIds(existing.santriIds, cloned.santriIds);
          mergedUser = {
            ...existing,
            ...cloned,
            ...(mergedAnakIds ? { anakIds: mergedAnakIds } : {}),
            ...(mergedSantriIds ? { santriIds: mergedSantriIds } : {}),
          };
          state.users[idx] = mergedUser;
        } else {
          mergedUser = cloned;
          state.users.unshift(mergedUser);
        }
        usersToUpsert.push(mergedUser);
      }
    }

    if (options.userPatches) {
      for (const patch of options.userPatches) {
        const idx = state.users.findIndex((u) => u.id === patch.id);
        if (idx >= 0) {
          const mergedUser: StoredUserRecord = {
            ...state.users[idx],
            ...cloneCollectionValue(patch),
          };
          state.users[idx] = mergedUser;
          patchesToSave.push({ id: patch.id, patch, full: mergedUser });
        }
      }
    }

    if (options.mutatedStaff) {
      for (const rawStaff of options.mutatedStaff) {
        const cloned = cloneCollectionValue(rawStaff);
        const idx = state.staff.findIndex((s) => s.id === cloned.id);
        if (idx >= 0) {
          state.staff[idx] = { ...state.staff[idx], ...cloned };
        } else {
          state.staff.unshift(cloned);
        }
      }
    }

    if (options.newAuditEntries && options.newAuditEntries.length > 0) {
      const existingIds = new Set(state.auditLogs.map((l) => l.id));
      const toPrepend = options.newAuditEntries
        .filter((l) => !existingIds.has(l.id))
        .map((l) => cloneCollectionValue(l));
      if (toPrepend.length > 0) {
        state.auditLogs = [...toPrepend, ...state.auditLogs];
        if (state.auditLogs.length > 200) {
          state.auditLogs.length = 200;
        }
      }
    }

    // Tahap 2 cutover: tulis setiap mutasi akun langsung ke tabel D1 `users` (/api/users).
    if (isD1UsersAvailable()) {
      inFlightWriteKeys.add('users');
      try {
        for (const u of usersToUpsert) {
          const res = await upsertD1User(u, santriNisMap);
          if (!res.ok) {
            console.warn(
              `[Auth D1 users] ${options.actionLabel} gagal upsert user ${u.id}, tersimpan lokal:`,
              res.error || res.status
            );
          }
        }
        for (const p of patchesToSave) {
          const res = await patchD1User(p.id, p.patch, p.full, santriNisMap);
          if (!res.ok) {
            console.warn(
              `[Auth D1 users] ${options.actionLabel} gagal patch user ${p.id}, tersimpan lokal:`,
              res.error || res.status
            );
          }
        }
        lastKeySyncAt.set('users', Date.now());
      } finally {
        inFlightWriteKeys.delete('users');
      }
    }

    if (staffChanged) {
      const syncRes = await persistChanges(state, ['staff']);
      if (isD1ProxyConfigured() && !syncRes.ok) {
        console.warn(
          `[Auth D1] ${options.actionLabel} (staff) gagal disinkronkan ke D1, tersimpan lokal:`,
          syncRes.error || syncRes.status
        );
      }
    }

    writeStateToLocalStorage(state);

    if (options.newAuditEntries && options.newAuditEntries.length > 0) {
      for (const auditEntry of options.newAuditEntries) {
        appendAuditLogToSheets(auditEntry);
      }
    }
  } catch (err) {
    if (options.tokenToRevokeOnError) {
      revokeSessionToken(options.tokenToRevokeOnError);
    }
    restoreCollectionSnapshot(state, options.snapshot);
    throw err;
  }
}

// =========================================================================
// ACCOUNT, LOOKUP, PASSCODE, STAFF & USERNAME HELPERS
// =========================================================================

export function toAdminAccountView(
  state: PortalStoreState,
  u: StoredUserRecord
): AdminAccountView {
  const santriRef = u.santriId ? state.santri.find((s) => s.id === u.santriId) : undefined;
  const anakNames = (u.anakIds ?? [])
    .map((id) => state.santri.find((s) => s.id === id))
    .filter((s): s is SantriRecord => Boolean(s))
    .map((s) => `${s.nama} (${s.nis})`);
  const santriLogs =
    u.role === 'santri' && u.santriId
      ? state.laporanKegiatanRumah.filter((l) => l.santriId === u.santriId)
      : [];
  const jumlahLaporanLiburan = santriLogs.filter(
    (l) => l.kegiatanId !== '__uzur_hari__'
  ).length;
  const adaUzurLiburan = santriLogs.some(
    (l) => l.kegiatanId === '__uzur_hari__' && String(l.catatan || '').includes('Aktif')
  );
  const jumlahAuditMandiri = state.auditLogs.filter(
    (l) => l.aktorId === u.id && l.status === 'berhasil'
  ).length;

  const safeResetReq = u.passwordResetRequest
    ? {
        status: u.passwordResetRequest.status,
        requestedAt: u.passwordResetRequest.requestedAt,
        requestedByNis: u.passwordResetRequest.requestedByNis,
        roleTarget: u.passwordResetRequest.roleTarget,
        approvedAt: u.passwordResetRequest.approvedAt ?? null,
        approvedBy: u.passwordResetRequest.approvedBy ?? null,
        approvedExpiresAt: u.passwordResetRequest.approvedExpiresAt ?? null,
        completedAt: u.passwordResetRequest.completedAt ?? null,
      }
    : null;

  return {
    ...toPublicUser(u, state),
    nisTerkait: santriRef?.nis ?? null,
    namaAnakTerkait: anakNames,
    activationCode: u.activationCode,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt,
    passwordResetRequest: safeResetReq,
    jumlahLaporanLiburan,
    adaUzurLiburan,
    jumlahAuditMandiri,
  };
}

export function findStoredStaffUser(
  state: PortalStoreState,
  kodeIdentitas: string,
  username: string
): StoredUserRecord | undefined {
  const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
  const cleanId = normalizeId(kodeIdentitas);
  const cleanUser = username.trim().toLowerCase();
  const staffRoles: UserAccount['role'][] = [
    'superadmin',
    'dewan_pengasuh',
    'pengurus',
    'asatidz',
  ];
  return state.users.find(
    (u) =>
      getUserRoles(u).some((r) => staffRoles.includes(r)) &&
      normalizeId(u.kodeIdentitas) === cleanId &&
      u.username.toLowerCase() === cleanUser
  );
}

export function findStoredStaffByIdentifier(
  state: PortalStoreState,
  identifier: string
): StoredUserRecord | undefined {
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
  return state.users.find(
    (u) =>
      getUserRoles(u).some((r) => staffRoles.includes(r)) &&
      (u.username.trim().toLowerCase() === cleanRaw ||
        u.id.trim().toLowerCase() === cleanRaw ||
        normalizeId(u.kodeIdentitas) === cleanNormalized)
  );
}

export function findStoredSantriUser(
  state: PortalStoreState,
  namaLengkap: string,
  nis: string
): StoredUserRecord | undefined {
  const cleanNama = namaLengkap.trim().replace(/\s+/g, ' ').toLowerCase();
  const cleanNis = nis.trim();
  const santri = state.santri.find(
    (s) => s.nis.trim() === cleanNis && s.nama.trim().replace(/\s+/g, ' ').toLowerCase() === cleanNama
  );
  if (santri) {
    const bySantriId = state.users.find((u) => u.role === 'santri' && u.santriId === santri.id);
    if (bySantriId) return bySantriId;
  }
  return state.users.find(
    (u) =>
      u.role === 'santri' &&
      ((u.nis || '').trim() === cleanNis || u.kodeIdentitas.trim() === cleanNis) &&
      u.nama.trim().replace(/\s+/g, ' ').toLowerCase() === cleanNama
  );
}

export function findStoredWaliUser(
  state: PortalStoreState,
  namaWali: string,
  namaAnak: string,
  nisAnak: string
): { user: StoredUserRecord; matchedChild: SantriRecord } | undefined {
  const cleanWali = namaWali.trim().toLowerCase();
  const cleanAnak = namaAnak.trim().toLowerCase();
  const cleanNis = nisAnak.trim();

  const child = state.santri.find(
    (s) => s.nis === cleanNis && s.nama.trim().toLowerCase() === cleanAnak
  );
  if (!child) return undefined;

  const user = state.users.find(
    (u) =>
      u.role === 'wali_santri' &&
      u.nama.trim().toLowerCase() === cleanWali &&
      Array.isArray(u.anakIds) &&
      u.anakIds.includes(child.id)
  );
  if (!user) return undefined;
  return { user, matchedChild: child };
}

export function isPasscodeConfigured(state: PortalStoreState): boolean {
  const sa = state.users.find(
    (u) => u.role === 'superadmin' || u.kodeIdentitas === 'SA-001'
  );
  if (sa && sa.isActivated && Boolean(sa.passwordHash)) {
    return true;
  }
  return (
    Boolean(state.claimedPasscodeHash) ||
    state.users.some((u) => u.isActivated && Boolean(u.passwordHash))
  );
}

export function getEffectivePasscodeHash(state: PortalStoreState, u: StoredUserRecord): string {
  if (!u.isActivated) return '';
  if (u.passwordHash) return u.passwordHash;
  return state.claimedPasscodeHash || '';
}

export function getEnrichedStaffList(state: PortalStoreState): StaffRecord[] {
  const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
  return state.staff.map((st) => {
    const matchedUser =
      (st.linkedUserId ? state.users.find((u) => u.id === st.linkedUserId) : undefined) ??
      state.users.find(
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

export function generateStaffUsername(
  state: PortalStoreState,
  fullName: string,
  nip: string,
  excludeUserId?: string
): string {
  const honorifics = new Set([
    'kh', 'ust', 'ustadz', 'ustadzah', 'nyai', 'hj', 'h', 'sdr', 'sdri',
    'dr', 'drs', 'dra', 'ir', 'bpk', 'ibu', 'lc', 'mag', 'mpd', 'mpdi',
    'spdi', 'spd', 'se', 'sh', 'sag', 'ssi', 'ma', 'msi',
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
    state.users.some(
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

export function generateWaliUsername(
  state: PortalStoreState,
  fullName: string,
  nisAnak: string,
  excludeUserId?: string
): string {
  const honorifics = new Set([
    'kh', 'ust', 'ustadz', 'ustadzah', 'nyai', 'hj', 'h', 'sdr', 'sdri',
    'dr', 'drs', 'dra', 'ir', 'bpk', 'bapak', 'ibu', 'lc', 'mag', 'mpd',
    'mpdi', 'spdi', 'spd', 'se', 'sh', 'sag', 'ssi', 'ma', 'msi', 'mm',
    'mt', 'st', 'skom',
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
    state.users.some(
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

// =========================================================================
// PUBLIC / PRE-AUTH ROUTES
// =========================================================================

export async function handleAuthPublicRoutes<T>(
  ctx: AuthPublicRouteContext
): Promise<T | typeof HANDLER_NOT_MATCHED> {
  const { store, method, route, query, body } = ctx;

  if (method === 'GET' && route === '/auth/config') {
    const health = await checkD1UsersHealth();
    const dbVerified = health.ok || !isD1UsersAvailable();
    const configured = dbVerified ? isPasscodeConfigured(store) : true;
    return {
      passcodeConfigured: configured,
      superadminConfigured: configured,
      dbVerified,
      dbError: health.ok ? null : (health.error ?? null),
      d1UsersTable: true,
      supabaseConfigured: isD1ProxyConfigured(),
      simulationMode: false,
    } as T;
  }

  if (method === 'POST' && route === '/auth/setup-passcode') {
    const readError = getSupabaseReadError();
    if (readError !== null && isD1UsersAvailable()) {
      throw new BackendHttpError(
        `Gagal membaca tabel users Cloudflare D1: ${readError}`,
        503
      );
    }
    if (isPasscodeConfigured(store)) {
      throw new BackendHttpError(
        'Kata sandi awal portal telah dikonfigurasi sebelumnya.',
        409
      );
    }
    const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 72) {
      throw new BackendHttpError('Kata sandi minimal 8 karakter dan maksimal 72 karakter.', 400);
    }
    const hashed = await hashPasswordBrowser(passcode);
    const prevClaimed = store.claimedPasscodeHash;
    const prevUsersSnapshot = store.users.map((u) => ({ ...u }));

    store.claimedPasscodeHash = hashed;
    ensureSuperadminExists(store);
    const updatedUsers: StoredUserRecord[] = [];
    for (const u of store.users) {
      if (u.role === 'superadmin' || u.kodeIdentitas === 'SA-001' || (u.isActivated && !u.passwordHash)) {
        u.passwordHash = hashed;
        u.isActivated = true;
        u.isActive = true;
        updatedUsers.push(u);
      }
    }
    addAuditLog(store, {
      aksi: 'SETUP_PASSWORD_AWAL',
      kategori: 'Autentikasi',
      aktorId: 'sistem',
      aktorNama: 'Inisialisasi Administrator',
      aktorRole: 'sistem',
      target: 'Akun Superadmin (SA-001)',
      detail: 'Kata sandi awal sistem di-hash menggunakan PBKDF2-SHA256.',
      status: 'berhasil',
    });

    if (isD1UsersAvailable()) {
      const santriNisMap = buildSantriNisMap(store);
      for (const u of updatedUsers) {
        const upRes = await upsertD1User(u, santriNisMap);
        if (!upRes.ok) {
          store.claimedPasscodeHash = prevClaimed;
          store.users = prevUsersSnapshot;
          writeStateToLocalStorage(store);
          throw new BackendHttpError(
            `Gagal menyimpan kata sandi SA-001 ke tabel users Cloudflare D1: ${upRes.error || 'Upsert ditolak.'}`,
            502
          );
        }
      }
    }

    const syncRes = await persistChanges(store, ['system_meta', 'auditLogs']);
    if (isD1ProxyConfigured() && !syncRes.ok) {
      store.claimedPasscodeHash = prevClaimed;
      store.users = prevUsersSnapshot;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal menyimpan system_meta ke Cloudflare D1: ${syncRes.error || 'Upsert ditolak.'}`,
        502
      );
    }
    return { ok: true } as T;
  }

  const handleStafLogin = async () => {
    const identifier = cleanStr(
      body.identifier || body.usernameOrId || body.username || body.kodeIdentitas,
      80
    );
    const kodeIdentitas = cleanStr(body.kodeIdentitas, 40);
    const username = cleanStr(body.username, 80);
    const password = typeof body.password === 'string' ? body.password.trim() : '';

    if (!identifier || !password) {
      throw new BackendHttpError('Username atau ID Staf dan Kata Sandi wajib diisi.', 400);
    }

    const rateKey = `staf:client:${identifier.toLowerCase()}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      addAuditLog(store, {
        aksi: 'LOGIN_DIBATASI',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: identifier,
        aktorRole: 'anonim',
        target: `Staf (${identifier})`,
        detail: `Percobaan login melebihi batas. Diblokir sementara ${mins} menit.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    const hasLegacyPair =
      Boolean(kodeIdentitas) &&
      Boolean(username) &&
      kodeIdentitas.toLowerCase() !== username.toLowerCase() &&
      !body.identifier;

    const findStaffCandidate = () =>
      hasLegacyPair
        ? findStoredStaffUser(store, kodeIdentitas, username)
        : findStoredStaffByIdentifier(store, identifier);

    let didRefreshUsers = false;
    let lastRefreshError: string | null = null;
    let lastRefreshStatus: number | undefined;
    const tryRefreshUsersOnce = async (): Promise<boolean> => {
      if (didRefreshUsers || !isD1UsersAvailable()) {
        return false;
      }
      didRefreshUsers = true;
      const lookupRes = await lookupAndMergeD1Users(
        store,
        hasLegacyPair
          ? { username, kode_akun: kodeIdentitas }
          : { q: identifier },
        { disableAbortSignal: true, caller: 'handleStafLogin:lookup' }
      );
      if (lookupRes.ok && lookupRes.users.length > 0) {
        lastRefreshError = null;
        lastRefreshStatus = lookupRes.status;
        return true;
      }
      const lookupErr = !lookupRes.ok
        ? lookupRes.error || `HTTP ${lookupRes.status ?? 'error'} pada lookup /api/users`
        : null;
      const readRes = await refreshCollectionsFromSupabase(
        store,
        ['users'],
        false,
        true,
        { disableAbortSignal: true, caller: 'handleStafLogin:refreshUsers' }
      );
      if (readRes.ok) {
        lastRefreshError = null;
        lastRefreshStatus = undefined;
        return true;
      }
      const fallbackErr = readRes.error || 'Gagal menyegarkan data akun dari Cloudflare D1.';
      lastRefreshError =
        lookupErr && fallbackErr !== lookupErr
          ? `${lookupErr} | fallback=${fallbackErr}`
          : lookupErr || fallbackErr;
      lastRefreshStatus = lookupRes.status ?? readRes.status;
      console.error('[Staf Login D1 Refresh]', {
        identifier,
        status: lastRefreshStatus,
        reason: lastRefreshError,
      });
      return false;
    };

    const throwD1RefreshError = (reason: string): never => {
      const statusCode =
        lastRefreshStatus && lastRefreshStatus >= 500
          ? 503
          : lastRefreshStatus && lastRefreshStatus >= 400
          ? 502
          : 503;
      const message = `Koneksi atau query tabel users Cloudflare D1 gagal: ${reason}`;
      console.error('[Staf Login D1 Error]', { identifier, statusCode, message });
      throw new BackendHttpError(message, statusCode);
    };

    let found = findStaffCandidate();
    if (!found && (await tryRefreshUsersOnce())) {
      found = findStaffCandidate();
    }

    if (!found) {
      if (lastRefreshError) {
        throwD1RefreshError(lastRefreshError);
      }
      const readError = getSupabaseReadError();
      if (readError !== null && isD1UsersAvailable() && store.users.length <= 1) {
        console.warn('[Staf Login D1] Memakai supabaseReadError dari request sebelumnya:', {
          identifier,
          readError,
          storeUsersCount: store.users.length,
        });
        throwD1RefreshError(readError);
      }
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: identifier,
        aktorRole: 'anonim',
        target: `Staf ${identifier}`,
        detail: 'Username atau ID Staf tidak ditemukan.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Akses dibatasi selama 10 menit.'
          : `Username/ID Staf atau Kata Sandi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    if (!found.isActive) {
      throw new BackendHttpError(
        'Akun ini sedang dinonaktifkan oleh administrator pesantren.',
        403
      );
    }

    let effectiveHash = getEffectivePasscodeHash(store, found);
    if (!effectiveHash && (await tryRefreshUsersOnce())) {
      const refreshedFound = findStaffCandidate();
      if (refreshedFound) {
        found = refreshedFound;
        if (!found.isActive) {
          throw new BackendHttpError(
            'Akun ini sedang dinonaktifkan oleh administrator pesantren.',
            403
          );
        }
        effectiveHash = getEffectivePasscodeHash(store, found);
      }
    }
    if (!effectiveHash) {
      const readError = lastRefreshError ?? getSupabaseReadError();
      if (readError !== null && isD1UsersAvailable()) {
        console.warn('[Staf Login D1] effectiveHash kosong; error dari:', {
          source: lastRefreshError ? 'lastRefreshError' : 'supabaseReadError',
          readError,
        });
        throwD1RefreshError(readError);
      }
      throw new BackendHttpError(
        'Kata sandi akun ini belum diatur di database (password_hash kosong). Silakan hubungi administrator.',
        400
      );
    }

    let hashFormat = detectPasswordHashFormat(effectiveHash);
    if (hashFormat === 'unsupported') {
      const refreshedOk = await tryRefreshUsersOnce();
      if (!refreshedOk && lastRefreshError) {
        throwD1RefreshError(lastRefreshError);
      }
      const refreshedFound = findStaffCandidate();
      if (refreshedFound) {
        found = refreshedFound;
        if (!found.isActive) {
          throw new BackendHttpError(
            'Akun ini sedang dinonaktifkan oleh administrator pesantren.',
            403
          );
        }
        effectiveHash = getEffectivePasscodeHash(store, found);
        hashFormat = detectPasswordHashFormat(effectiveHash);
      }
      if (hashFormat === 'empty') {
        throw new BackendHttpError(
          'Kata sandi akun ini belum diatur di database (password_hash kosong). Silakan hubungi administrator.',
          400
        );
      }
      if (hashFormat === 'unsupported') {
        throw new BackendHttpError(
          'Format hash kata sandi akun ini tidak didukung sistem (mis. bcrypt/argon2 atau hash rusak). Hubungi administrator untuk reset sandi.',
          422
        );
      }
    }

    let matched = await verifyPasswordBrowser(password, effectiveHash);
    if (!matched) {
      const refreshedOk = await tryRefreshUsersOnce();
      if (!refreshedOk && lastRefreshError) {
        throwD1RefreshError(lastRefreshError);
      }
      if (refreshedOk) {
        const refreshedFound = findStaffCandidate();
        if (refreshedFound) {
          if (!refreshedFound.isActive) {
            throw new BackendHttpError(
              'Akun ini sedang dinonaktifkan oleh administrator pesantren.',
              403
            );
          }
          const refreshedHash = getEffectivePasscodeHash(store, refreshedFound);
          const refreshedFormat = detectPasswordHashFormat(refreshedHash);
          if (refreshedFormat === 'empty') {
            throw new BackendHttpError(
              'Kata sandi akun ini belum diatur di database (password_hash kosong). Silakan hubungi administrator.',
              400
            );
          }
          if (refreshedFormat === 'unsupported') {
            throw new BackendHttpError(
              'Format hash kata sandi akun ini tidak didukung sistem (mis. bcrypt/argon2 atau hash rusak). Hubungi administrator untuk reset sandi.',
              422
            );
          }
          if (await verifyPasswordBrowser(password, refreshedHash)) {
            found = refreshedFound;
            matched = true;
          }
        }
      }
    }
    if (!matched) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: found.id,
        aktorNama: found.nama,
        aktorRole: found.role,
        target: found.kodeIdentitas,
        detail: `Password tidak cocok. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Akses dibatasi selama 10 menit.'
          : `Username/ID Staf atau Kata Sandi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    clearFailedLogins(rateKey);
    found.lastLoginAt = getJakartaNowIso();
    const publicUser = toPublicUser(found, store);
    const nextToken = createSessionToken(publicUser);
    addAuditLog(store, {
      aksi: 'LOGIN_BERHASIL',
      kategori: 'Autentikasi',
      aktorId: found.id,
      aktorNama: found.nama,
      aktorRole: found.role,
      target: `Portal ${found.role}`,
      detail: `Login staf terverifikasi melalui ${found.kodeIdentitas} (${found.username}).`,
      status: 'berhasil',
    });
    if (isD1UsersAvailable()) {
      void patchD1User(found.id, { lastLoginAt: found.lastLoginAt }, found, buildSantriNisMap(store));
    }
    writeStateToLocalStorage(store);
    await persistChanges(store, ['auditLogs']);
    return { token: nextToken, user: publicUser } as T;
  };

  const handleWaliLogin = async () => {
    const identifier = cleanStr(
      body.identifier || body.username || body.nisAnak || body.nis,
      120
    );
    const password =
      typeof body.password === 'string'
        ? body.password.trim()
        : typeof body.kataSandi === 'string'
        ? body.kataSandi.trim()
        : '';

    if (!identifier || !password) {
      throw new BackendHttpError(
        'Username Wali atau NIS Anak dan Kata Sandi wajib diisi.',
        400
      );
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const rateKey = `wali:client:${cleanIdentifier}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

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
        throw new BackendHttpError(
          "Akun wali untuk NIS ini belum diaktivasi. Silakan tekan 'Buat Akun Wali' di bawah.",
          403
        );
      }

      const activeWalis = activatedWalis.filter((u) => u.isActive);
      if (activeWalis.length === 0) {
        throw new BackendHttpError('Akun wali ini sedang dinonaktifkan administrator.', 403);
      }

      let matchedByPassword: StoredUserRecord | undefined;
      for (const w of activeWalis) {
        const effHash = getEffectivePasscodeHash(store, w);
        if (effHash && (await verifyPasswordBrowser(password, effHash))) {
          matchedByPassword = w;
          break;
        }
      }

      if (!matchedByPassword) {
        const anyHasHash = activeWalis.some((w) => Boolean(getEffectivePasscodeHash(store, w)));
        if (!anyHasHash) {
          throw new BackendHttpError('Kata sandi awal portal belum dikonfigurasi.', 400);
        }
        const fail = recordFailedLogin(rateKey);
        addAuditLog(store, {
          aksi: 'LOGIN_GAGAL',
          kategori: 'Autentikasi',
          aktorId: activeWalis[0].id,
          aktorNama: activeWalis[0].nama,
          aktorRole: 'wali_santri',
          target: `NIS Anak ${matchedChildByNis.nis}`,
          detail: `Kata sandi wali salah saat login dengan NIS anak. Sisa percobaan: ${fail.remainingAttempts}.`,
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']);
        throw new BackendHttpError(
          fail.locked
            ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
            : `Kata sandi wali tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
          fail.locked ? 429 : 401
        );
      }

      clearFailedLogins(rateKey);
      matchedByPassword.lastLoginAt = getJakartaNowIso();
      const publicUser = toPublicUser(matchedByPassword);
      const nextToken = createSessionToken(publicUser);
      addAuditLog(store, {
        aksi: 'LOGIN_BERHASIL',
        kategori: 'Autentikasi',
        aktorId: matchedByPassword.id,
        aktorNama: matchedByPassword.nama,
        aktorRole: 'wali_santri',
        target: `NIS Anak ${matchedChildByNis.nis}`,
        detail: `Login wali (${matchedByPassword.username}) berhasil via NIS anak.`,
        status: 'berhasil',
      });
      if (isD1UsersAvailable()) {
        void patchD1User(
          matchedByPassword.id,
          { lastLoginAt: matchedByPassword.lastLoginAt },
          matchedByPassword,
          buildSantriNisMap(store)
        );
      }
      writeStateToLocalStorage(store);
      await persistChanges(store, ['auditLogs']);
      return { token: nextToken, user: publicUser } as T;
    }

    if (isD1UsersAvailable()) {
      await lookupAndMergeD1Users(store, { q: identifier, role: 'wali_santri' });
    }

    const found = store.users.find(
      (u) =>
        u.role === 'wali_santri' &&
        (u.username.trim().toLowerCase() === cleanIdentifier ||
          u.kodeIdentitas.trim().toLowerCase() === cleanIdentifier)
    );

    if (!found) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: identifier,
        aktorRole: 'anonim',
        target: `Wali ${identifier}`,
        detail: 'Username wali atau NIS anak tidak ditemukan.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan login dibatasi sementara selama 10 menit.'
          : 'Username wali / NIS anak atau kata sandi tidak sesuai.',
        fail.locked ? 429 : 401
      );
    }

    if (!found.isActive) {
      throw new BackendHttpError('Akun wali ini sedang dinonaktifkan administrator.', 403);
    }

    if (!found.isActivated) {
      throw new BackendHttpError(
        "Akun wali untuk NIS ini belum diaktivasi. Silakan tekan 'Buat Akun Wali' di bawah.",
        403
      );
    }

    const effectiveHash = getEffectivePasscodeHash(store, found);
    if (!effectiveHash) {
      throw new BackendHttpError('Kata sandi awal portal belum dikonfigurasi.', 400);
    }

    const okPass = await verifyPasswordBrowser(password, effectiveHash);
    if (!okPass) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: found.id,
        aktorNama: found.nama,
        aktorRole: 'wali_santri',
        target: `Wali ${found.username}`,
        detail: `Password wali salah. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
          : `Kata sandi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    clearFailedLogins(rateKey);
    found.lastLoginAt = getJakartaNowIso();
    const publicUser = toPublicUser(found);
    const nextToken = createSessionToken(publicUser);
    addAuditLog(store, {
      aksi: 'LOGIN_BERHASIL',
      kategori: 'Autentikasi',
      aktorId: found.id,
      aktorNama: found.nama,
      aktorRole: 'wali_santri',
      target: `Wali ${found.username}`,
      detail: `Login wali (${found.hubunganWali ?? 'Wali'}) berhasil diverifikasi.`,
      status: 'berhasil',
    });
    if (isD1UsersAvailable()) {
      void patchD1User(found.id, { lastLoginAt: found.lastLoginAt }, found, buildSantriNisMap(store));
    }
    writeStateToLocalStorage(store);
    await persistChanges(store, ['auditLogs']);
    return { token: nextToken, user: publicUser } as T;
  };

  if (method === 'POST' && route === '/auth/login/staf') {
    return handleStafLogin();
  }

  if (method === 'POST' && route === '/auth/login/wali') {
    return handleWaliLogin();
  }

  if (method === 'POST' && route === '/auth/login') {
    const ranah = cleanStr(body.ranah || body.role, 30).toLowerCase();
    if (ranah === 'staf') {
      return handleStafLogin();
    }
    if (!ranah || ranah === 'wali' || ranah === 'wali_santri') {
      return handleWaliLogin();
    }
    throw new BackendHttpError(
      'Gunakan endpoint login sesuai ranah (staf, santri, atau wali).',
      400
    );
  }

  if (method === 'POST' && route === '/auth/login/santri') {
    const namaLengkap = cleanStr(body.namaLengkap, 120);
    const identifier = cleanStr(body.identifier || body.username || body.nis, 80);
    const password = typeof body.password === 'string' ? body.password.trim() : '';

    if (!identifier || !password) {
      throw new BackendHttpError('Username/NIS dan kata sandi pribadi wajib diisi.', 400);
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const rateKey = `santri:client:${cleanIdentifier}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan login gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    // Tahap 2 cutover: lookup langsung ke tabel D1 `users` (menjaga leading zero NIS sebagai string).
    if (isD1UsersAvailable()) {
      const directRes = await lookupAndMergeD1Users(store, {
        q: identifier,
        role: 'santri',
      });
      if (!directRes.ok && store.users.length === 0) {
        throw new BackendHttpError(
          `Gagal membaca tabel users Cloudflare D1: ${directRes.error || 'Koneksi terputus.'}`,
          502
        );
      }
      if (store.santri.length === 0) {
        await refreshCollectionsFromSupabase(store, ['santri'], false);
      }
    }

    const matchedSantri = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === cleanIdentifier
    );
    const found = store.users.find(
      (u) =>
        u.role === 'santri' &&
        (u.username.trim().toLowerCase() === cleanIdentifier ||
          (u.nis || '').trim().toLowerCase() === cleanIdentifier ||
          u.kodeIdentitas.trim().toLowerCase() === cleanIdentifier ||
          (matchedSantri ? u.santriId === matchedSantri.id : false))
    );

    if (!found) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: namaLengkap || identifier,
        aktorRole: 'anonim',
        target: `Santri ${identifier}`,
        detail: 'Username/NIS tidak cocok dengan akun santri terdaftar.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan login dibatasi sementara selama 10 menit.'
          : 'Username/NIS atau kata sandi pribadi tidak sesuai.',
        fail.locked ? 429 : 401
      );
    }

    if (!found.isActive) {
      throw new BackendHttpError('Akun santri ini sedang dinonaktifkan administrator.', 403);
    }

    if (!found.isActivated) {
      throw new BackendHttpError(
        'Akun santri belum diaktivasi. Silakan pilih tab Buat Akun Santri atau Aktivasi Akun untuk mengaktifkan akun terlebih dahulu.',
        403
      );
    }

    const effectiveHash = getEffectivePasscodeHash(store, found);
    if (!effectiveHash) {
      throw new BackendHttpError('Kata sandi awal portal belum dikonfigurasi.', 400);
    }

    const okPass = await verifyPasswordBrowser(password, effectiveHash);
    if (!okPass) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'LOGIN_GAGAL',
        kategori: 'Autentikasi',
        aktorId: found.id,
        aktorNama: found.nama,
        aktorRole: 'santri',
        target: `Santri ${found.kodeIdentitas}`,
        detail: `Password santri salah. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
          : `Password pribadi tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    clearFailedLogins(rateKey);
    const snapshotLogin = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const loginNowIso = getJakartaNowIso();
    const updatedUserClone: StoredUserRecord = {
      ...cloneCollectionValue(found),
      lastLoginAt: loginNowIso,
    };
    const publicUser = toPublicUser(updatedUserClone);
    const nextToken = createSessionToken(publicUser);
    const loginAudit = buildAuditEntry({
      aksi: 'LOGIN_BERHASIL',
      kategori: 'Autentikasi',
      aktorId: found.id,
      aktorNama: found.nama,
      aktorRole: 'santri',
      target: `Santri ${found.username}`,
      detail: 'Login portal santri berhasil diverifikasi.',
      status: 'berhasil',
    });
    await commitAuthUserMutation(store, {
      userPatches: [{ id: found.id, lastLoginAt: loginNowIso }],
      newAuditEntries: [loginAudit],
      snapshot: snapshotLogin,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan login santri',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  if (method === 'GET' && route === '/auth/santri-onboarding/options') {
    if (!checkPublicReadRateLimit('onboarding-opt:client', 60, 60_000)) {
      throw new BackendHttpError('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['daerahAsrama', 'kamarAsrama', 'santri', 'users'],
        false
      );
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
        const daerahMatch = store.daerahAsrama.find((d) =>
          santriBelongsToDaerah(s, d, store.daerahAsrama)
        );

        const kamarMatch = store.kamarAsrama.find((k) =>
          santriBelongsToKamar(s, k, store.kamarAsrama)
        );

        return {
          id: s.id,
          nama: s.nama,
          asrama: daerahMatch?.namaDaerah || s.asrama,
          kamar: kamarMatch?.namaKamar || s.kamar,
          daerahId: daerahMatch?.id || normalizeRefId(s.daerahId),
          kamarId: kamarMatch?.id || normalizeRefId(s.kamarId),
          jenjang: s.jenjang,
        };
      });

    return {
      daerah: store.daerahAsrama.map((d) => ({
        id: d.id,
        namaDaerah: d.namaDaerah,
        komplek: d.komplek,
      })),
      kamar: store.kamarAsrama.map((k) => ({
        id: k.id,
        daerahId: normalizeRefId(k.daerahId),
        namaDaerah: k.namaDaerah,
        namaKamar: k.namaKamar,
      })),
      santri: eligibleSantri,
    } as T;
  }

  if (method === 'POST' && route === '/auth/santri-onboarding/verify') {
    const santriId = cleanStr(body.santriId, 60);
    const nis = cleanStr(body.nis, 40);

    if (!santriId || !nis) {
      throw new BackendHttpError('Pilih nama santri dan masukkan NIS untuk verifikasi.', 400);
    }

    const rateKey = `onboarding-verify:client:${santriId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan verifikasi NIS gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    const santri = store.santri.find((s) => s.id === santriId && s.status === 'aktif');
    if (!santri) {
      recordFailedLogin(rateKey);
      throw new BackendHttpError('Data santri aktif tidak ditemukan.', 400);
    }

    const existingUser = store.users.find(
      (u) => u.role === 'santri' && u.santriId === santri.id
    );
    if (existingUser?.isActivated) {
      throw new BackendHttpError(
        'Akun santri ini sudah aktif. Silakan masuk melalui tab Masuk Akun.',
        403
      );
    }

    if (santri.nis.trim().toLowerCase() !== nis.trim().toLowerCase()) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'ONBOARDING_VERIFY_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: santri.nama,
        aktorRole: 'anonim',
        target: santri.id,
        detail: `Verifikasi NIS santri gagal pada onboarding mandiri. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan verifikasi dibatasi sementara selama 10 menit.'
          : `NIS tidak sesuai dengan catatan resmi santri. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 400
      );
    }

    clearFailedLogins(rateKey);
    const suggestedUsername = generateSantriUsername(
      store,
      santri.nama,
      santri.nis,
      existingUser?.id
    );

    return {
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
    } as T;
  }

  if (method === 'POST' && route === '/auth/santri-onboarding/complete') {
    const santriId = cleanStr(body.santriId, 60);
    const nis = cleanStr(body.nis, 40);
    const passwordBaru = typeof body.passwordBaru === 'string' ? body.passwordBaru.trim() : '';

    if (!santriId || !nis || !passwordBaru) {
      throw new BackendHttpError('Data santri, NIS, dan kata sandi baru wajib diisi.', 400);
    }

    if (passwordBaru.length < 8 || passwordBaru.length > 72) {
      throw new BackendHttpError(
        'Kata sandi baru wajib minimal 8 karakter dan maksimal 72 karakter.',
        400
      );
    }

    const rateKey = `onboarding-complete:client:${santriId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan pembuatan akun gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    if (isD1ProxyConfigured()) {
      const readRes = await refreshCollectionsFromSupabase(store, ['users', 'santri'], false);
      if (!readRes.ok) {
        throw new BackendHttpError(
          `Gagal membaca Cloudflare D1 (tabel users/santri): ${readRes.error || 'Koneksi terputus.'}`,
          502
        );
      }
    }

    const santri = store.santri.find((s) => s.id === santriId && s.status === 'aktif');
    if (!santri) {
      recordFailedLogin(rateKey);
      throw new BackendHttpError('Data santri aktif tidak ditemukan.', 400);
    }

    const existingUser = store.users.find(
      (u) => u.role === 'santri' && u.santriId === santri.id
    );
    if (existingUser?.isActivated) {
      throw new BackendHttpError(
        'Akun santri ini sudah diaktivasi sebelumnya. Silakan masuk melalui Masuk Akun.',
        403
      );
    }

    if (santri.nis.trim().toLowerCase() !== nis.trim().toLowerCase()) {
      const fail = recordFailedLogin(rateKey);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan dibatasi sementara selama 10 menit.'
          : 'Verifikasi NIS tidak cocok dengan data santri.',
        fail.locked ? 429 : 403
      );
    }

    clearFailedLogins(rateKey);
    const generatedUsername = generateSantriUsername(
      store,
      santri.nama,
      santri.nis,
      existingUser?.id
    );
    const nowIso = getJakartaNowIso();
    const hashed = await hashPasswordBrowser(passwordBaru);

    const snapshotSantriOnb = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    let targetUser: StoredUserRecord;
    if (existingUser) {
      targetUser = {
        ...cloneCollectionValue(existingUser),
        username: generatedUsername,
        nama: santri.nama,
        kodeIdentitas: santri.nis,
        unit: `${santri.asrama} · Kamar ${santri.kamar}`,
        jabatan: `Santri ${santri.jenjang}`,
        passwordHash: hashed,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };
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
    }

    const publicUser = toPublicUser(targetUser);
    const nextToken = createSessionToken(publicUser);

    const onboardingAudit = buildAuditEntry({
      aksi: 'ONBOARDING_AKUN_SANTRI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: 'santri',
      target: `${targetUser.username} (NIS ${santri.nis})`,
      detail: `Santri membuat akun mandiri dengan verifikasi NIS dan memperoleh username otomatis ${targetUser.username}.`,
      status: 'berhasil',
    });

    await commitAuthUserMutation(store, {
      mutatedUsers: [targetUser],
      newAuditEntries: [onboardingAudit],
      snapshot: snapshotSantriOnb,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan onboarding akun santri',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  if (method === 'GET' && route === '/auth/staff-onboarding/options') {
    if (!checkPublicReadRateLimit('staff-onboarding-opt:client', 60, 60_000)) {
      throw new BackendHttpError('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
    }

    const forceRefresh = query.get('refresh') === '1';
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users'], forceRefresh);
    }

    const enriched = getEnrichedStaffList(store);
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

    return {
      staf: eligible,
      bidangOptions: PENGURUS_BIDANG_OPTIONS,
    } as T;
  }

  if (method === 'POST' && route === '/auth/staff-onboarding/preview') {
    if (!checkPublicReadRateLimit('staff-onboarding-prev:client', 60, 60_000)) {
      throw new BackendHttpError('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users'], false);
    }

    const staffId = cleanStr(body.staffId, 60);
    const ranah = cleanStr(body.ranah, 30);
    if (!staffId || !isStaffRanah(ranah)) {
      throw new BackendHttpError(
        'Pilih ranah dan nama staf yang terdaftar terlebih dahulu.',
        400
      );
    }

    const found = getEnrichedStaffList(store).find(
      (s) => s.id === staffId && getStaffRanahList(s).includes(ranah)
    );
    if (!found) {
      throw new BackendHttpError('Data SDM staf pada ranah tersebut tidak ditemukan.', 404);
    }
    if (found.isActivated) {
      throw new BackendHttpError(
        'Akun staf ini sudah diaktivasi sebelumnya. Silakan masuk melalui tab Staf.',
        403
      );
    }

    const suggestedUsername = generateStaffUsername(
      store,
      found.nama,
      found.nip,
      found.linkedUserId ?? undefined
    );
    const foundRanahList = getStaffRanahList(found);

    return {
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
    } as T;
  }

  if (method === 'POST' && route === '/auth/staff-onboarding/complete') {
    const staffId = cleanStr(body.staffId, 60);
    const ranah = cleanStr(body.ranah, 30) as StaffRanah;
    const bidangPengurusRaw = cleanStr(body.bidangPengurus, 100);
    const passwordBaru = typeof body.passwordBaru === 'string' ? body.passwordBaru.trim() : '';

    if (!staffId || !isStaffRanah(ranah)) {
      throw new BackendHttpError('Ranah dan data SDM staf wajib dipilih dengan valid.', 400);
    }
    if (ranah === 'pengurus' && bidangPengurusRaw.length < 2) {
      throw new BackendHttpError(
        'Staf Pengurus wajib memilih atau mengisi Bidang Kepengurusan terlebih dahulu.',
        400
      );
    }
    if (passwordBaru.length < 8 || passwordBaru.length > 72) {
      throw new BackendHttpError(
        'Kata sandi baru wajib minimal 8 karakter dan maksimal 72 karakter.',
        400
      );
    }

    const rateKey = `staff-onboarding-complete:client:${staffId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan aktivasi gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    if (isD1ProxyConfigured()) {
      const readRes = await refreshCollectionsFromSupabase(store, ['staff', 'users'], false);
      if (!readRes.ok) {
        throw new BackendHttpError(
          `Gagal membaca Cloudflare D1 (tabel users/staff): ${readRes.error || 'Koneksi terputus.'}`,
          502
        );
      }
    }

    const snapshotStaffOnb = captureCollectionSnapshot(store, ['users', 'staff', 'auditLogs']);

    const enrichedMatch = getEnrichedStaffList(store).find(
      (s) => s.id === staffId && getStaffRanahList(s).includes(ranah)
    );
    const rawStaff = store.staff.find((s) => s.id === staffId);
    if (!enrichedMatch || !rawStaff) {
      recordFailedLogin(rateKey);
      throw new BackendHttpError(
        'Data SDM tidak ditemukan dalam Master SDM Superadmin.',
        404
      );
    }
    if (enrichedMatch.isActivated) {
      throw new BackendHttpError(
        'Akun staf ini sudah aktif sebelumnya. Silakan login melalui formulir Staf.',
        403
      );
    }

    clearFailedLogins(rateKey);
    const assignedRanahList = getStaffRanahList(rawStaff);
    const primaryRole: StaffRanah = assignedRanahList[0];

    const generatedUsername = generateStaffUsername(
      store,
      rawStaff.nama,
      rawStaff.nip,
      enrichedMatch.linkedUserId ?? undefined
    );
    const nowIso = getJakartaNowIso();
    const hashed = await hashPasswordBrowser(passwordBaru);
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
      targetUser = {
        ...cloneCollectionValue(existingLinked),
        username: generatedUsername,
        nama: rawStaff.nama,
        role: primaryRole,
        roles: assignedRanahList,
        jabatan: rawStaff.jabatan,
        unit: defaultUnit,
        ...(finalBidangPengurus ? { bidangPengurus: finalBidangPengurus } : {}),
        pengurusTasks: assignedPengurusTasks.length > 0 ? assignedPengurusTasks : undefined,
        komplek: rawStaff.komplek ?? 'Semua',
        kodeIdentitas: rawStaff.nip,
        passwordHash: hashed,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };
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
    }

    const updatedStaff: StaffRecord = {
      ...cloneCollectionValue(rawStaff),
      ranah: primaryRole,
      ranahList: assignedRanahList,
      kategori:
        primaryRole === 'dewan_pengasuh'
          ? 'pengasuh'
          : primaryRole === 'asatidz'
          ? 'asatidz'
          : 'pengurus',
      ...(finalBidangPengurus ? { bidangPengurus: finalBidangPengurus } : {}),
      linkedUserId: targetUser.id,
      isActivated: true,
      username: targetUser.username,
    };

    const publicUser = toPublicUser(targetUser, store);
    const nextToken = createSessionToken(publicUser);

    const staffAudit = buildAuditEntry({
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

    await commitAuthUserMutation(store, {
      mutatedUsers: [targetUser],
      mutatedStaff: [updatedStaff],
      newAuditEntries: [staffAudit],
      snapshot: snapshotStaffOnb,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan aktivasi akun staf',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  if (method === 'GET' && route === '/auth/wali-onboarding/lookup-nis') {
    if (!checkPublicReadRateLimit('wali-nis-lookup:client', 60, 60_000)) {
      throw new BackendHttpError('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
    }

    const nis = cleanStr(query.get('nis'), 40);
    if (!nis) {
      return { found: false } as T;
    }

    const cleanNis = nis.trim().toLowerCase();
    const santriList = Array.isArray(store.santri) ? store.santri : [];
    const child = santriList.find(
      (s) => String(s?.nis ?? '').trim().toLowerCase() === cleanNis
    );

    if (!child) {
      return { found: false } as T;
    }

    if (child.status === 'pendaftar_baru') {
      return { found: false, reason: 'pendaftar_baru' } as T;
    }

    const nama = String(child.nama ?? '').trim();
    if (!nama) {
      return { found: false } as T;
    }

    const kelasLabel = String(child.namaKelas || child.jenjang || '').trim();
    const asramaLabel = [child.asrama, child.kamar]
      .filter((part) => Boolean(part && String(part).trim()))
      .map((part) => String(part).trim())
      .join(' ');
    const kelasAsrama = [kelasLabel, asramaLabel].filter(Boolean).join(' • ');

    return {
      found: true,
      santri: {
        nis: String(child.nis ?? '').trim(),
        nama,
        namaKelas: kelasLabel,
        asrama: String(child.asrama ?? '').trim(),
        kamar: String(child.kamar ?? '').trim(),
        kelasAsrama,
      },
    } as T;
  }

  if (method === 'POST' && route === '/auth/register-wali') {
    const namaWali = cleanStr(body.namaWali, 120);
    const noWaWali = cleanStr(body.noWaWali ?? body.noWa ?? body.kontakWali, 35);
    const hubunganRaw = cleanStr(body.hubunganWali, 20);
    const hubunganWali: 'Ayah' | 'Ibu' | 'Wali' =
      hubunganRaw === 'Ayah' || hubunganRaw === 'Ibu' ? hubunganRaw : 'Wali';
    const password =
      typeof body.password === 'string'
        ? body.password.trim()
        : typeof body.passwordBaru === 'string'
        ? body.passwordBaru.trim()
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

    if (Array.isArray(body.children)) {
      for (const item of body.children) {
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          pushPair(rec.nis ?? rec.nisAnak, rec.namaSantri ?? rec.namaAnak ?? rec.nama);
        }
      }
    }
    if (requestedPairs.length === 0) {
      pushPair(body.nis ?? body.nisAnak, body.namaSantri ?? body.namaAnak);
    }

    if (requestedPairs.length === 0 || !namaWali || !password) {
      throw new BackendHttpError(
        'NIS anak, nama lengkap anak, nama lengkap wali, dan kata sandi wajib diisi.',
        400
      );
    }

    if (password.length < 8 || password.length > 72) {
      throw new BackendHttpError(
        'Kata sandi baru wajib minimal 8 karakter dan maksimal 72 karakter.',
        400
      );
    }

    const normText = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const rateKey = `register-wali:client:${requestedPairs[0].nis.trim().toLowerCase()}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan aktivasi wali gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    if (isD1ProxyConfigured()) {
      const readRes = await refreshCollectionsFromSupabase(store, ['users', 'santri'], false);
      if (!readRes.ok) {
        throw new BackendHttpError(
          `Gagal membaca Cloudflare D1 (tabel users/santri): ${readRes.error || 'Koneksi terputus.'}`,
          502
        );
      }
    }

    const matchedChildren: SantriRecord[] = [];
    for (const pair of requestedPairs) {
      const cleanNis = pair.nis.trim().toLowerCase();
      const matched = store.santri.find(
        (s) => s.nis.trim().toLowerCase() === cleanNis && normText(s.nama) === normText(pair.namaSantri)
      );
      if (!matched) {
        const fail = recordFailedLogin(rateKey);
        addAuditLog(store, {
          aksi: 'REGISTER_WALI_GAGAL',
          kategori: 'Autentikasi',
          aktorId: 'anonim',
          aktorNama: namaWali,
          aktorRole: 'anonim',
          target: `NIS ${pair.nis}`,
          detail: `Kecocokan NIS dan nama lengkap santri tidak ditemukan di Data Master. Sisa percobaan: ${fail.remainingAttempts}.`,
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']);
        throw new BackendHttpError(
          fail.locked
            ? 'Percobaan verifikasi dibatasi sementara selama 10 menit.'
            : `NIS (${pair.nis}) dan Nama Lengkap Anak tidak cocok dengan Data Master pesantren. Sisa percobaan: ${fail.remainingAttempts}.`,
          fail.locked ? 429 : 400
        );
      }
      if (matched.status === 'pendaftar_baru') {
        throw new BackendHttpError(
          `Data santri ${matched.nama} masih berstatus pendaftar baru. Aktivasi akun wali tersedia setelah santri resmi aktif.`,
          403
        );
      }
      if (!matchedChildren.some((c) => c.id === matched.id)) {
        matchedChildren.push(matched);
      }
    }

    const child = matchedChildren[0];
    const matchedChildIds = matchedChildren.map((c) => c.id);

    clearFailedLogins(rateKey);
    const nowIso = getJakartaNowIso();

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
          throw new BackendHttpError(
            'Akun wali untuk pasangan wali dan santri ini sudah diaktivasi. Silakan masuk melalui form Masuk Wali.',
            409
          );
        }

        const existingHash = getEffectivePasscodeHash(store, existingSameWali);
        if (!existingHash || !(await verifyPasswordBrowser(password, existingHash))) {
          throw new BackendHttpError(
            'Akun wali atas nama ini sudah aktif untuk anak sebelumnya. Untuk menautkan saudara kandung, masukkan kata sandi akun wali Anda yang sudah aktif.',
            401
          );
        }

        if (!existingSameWali.isActive) {
          throw new BackendHttpError('Akun wali ini sedang dinonaktifkan administrator.', 403);
        }

        const snapshotWaliLink = captureCollectionSnapshot(store, ['users', 'auditLogs']);
        const updatedWali: StoredUserRecord = {
          ...cloneCollectionValue(existingSameWali),
          anakIds: mergedAnakIds,
          santriIds: mergedAnakIds,
          ...(noWaWali ? { noWaWali } : {}),
          lastLoginAt: nowIso,
        };

        const publicUser = toPublicUser(updatedWali);
        const nextToken = createSessionToken(publicUser);
        const linkAudit = buildAuditEntry({
          aksi: 'TAUTKAN_SANTRI_WALI',
          kategori: 'Autentikasi',
          aktorId: updatedWali.id,
          aktorNama: updatedWali.nama,
          aktorRole: 'wali_santri',
          target: `${updatedWali.username} -> ${matchedChildren.map((c) => `${c.nama} (${c.nis})`).join(', ')}`,
          detail: `Akun wali aktif menautkan saudara kandung (${matchedChildren.map((c) => c.nama).join(', ')}) dengan verifikasi kata sandi.`,
          status: 'berhasil',
        });
        await commitAuthUserMutation(store, {
          mutatedUsers: [updatedWali],
          newAuditEntries: [linkAudit],
          snapshot: snapshotWaliLink,
          tokenToRevokeOnError: nextToken,
          actionLabel: 'Menautkan santri ke akun wali',
        });
        return { token: nextToken, user: publicUser } as T;
      }

      const generatedUsername = generateWaliUsername(
        store,
        namaWali,
        child.nis,
        existingSameWali.id
      );
      const waliPasswordHash = await hashPasswordBrowser(password);
      const snapshotWaliAct = captureCollectionSnapshot(store, ['users', 'auditLogs']);
      const activatedWali: StoredUserRecord = {
        ...cloneCollectionValue(existingSameWali),
        username: generatedUsername,
        nama: namaWali,
        anakIds: mergedAnakIds,
        santriIds: mergedAnakIds,
        ...(noWaWali
          ? { noWaWali, unit: `Keluarga Santri · WA ${noWaWali}` }
          : {}),
        passwordHash: waliPasswordHash,
        activationCode: null,
        isActivated: true,
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: nowIso,
      };

      const publicUser = toPublicUser(activatedWali);
      const nextToken = createSessionToken(publicUser);
      const actWaliAudit = buildAuditEntry({
        aksi: 'AKTIVASI_AKUN_WALI_MANDIRI',
        kategori: 'Autentikasi',
        aktorId: activatedWali.id,
        aktorNama: activatedWali.nama,
        aktorRole: 'wali_santri',
        target: `${activatedWali.username} (Anak ${matchedChildren.map((c) => c.nis).join(', ')})`,
        detail: `Wali santri mengaktifkan akun mandiri untuk ${matchedChildren.map((c) => c.nama).join(', ')} dan memperoleh username ${activatedWali.username}.`,
        status: 'berhasil',
      });
      await commitAuthUserMutation(store, {
        mutatedUsers: [activatedWali],
        newAuditEntries: [actWaliAudit],
        snapshot: snapshotWaliAct,
        tokenToRevokeOnError: nextToken,
        actionLabel: 'Mengaktifkan akun wali',
      });
      return { token: nextToken, user: publicUser } as T;
    }

    const generatedUsername = generateWaliUsername(store, namaWali, child.nis);
    let kodeIdentitas = `WS-${child.nis}`;
    let kodeCounter = 2;
    while (store.users.some((u) => u.kodeIdentitas.toLowerCase() === kodeIdentitas.toLowerCase())) {
      kodeIdentitas = `WS-${child.nis}-${kodeCounter}`;
      kodeCounter += 1;
    }

    const newWaliHash = await hashPasswordBrowser(password);
    const snapshotWaliNew = captureCollectionSnapshot(store, ['users', 'auditLogs']);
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
      passwordHash: newWaliHash,
      activationCode: null,
      isActivated: true,
      isActive: true,
      mustChangePassword: false,
      lastLoginAt: nowIso,
    };

    const publicUser = toPublicUser(targetUser);
    const nextToken = createSessionToken(publicUser);

    const newWaliAudit = buildAuditEntry({
      aksi: 'AKTIVASI_AKUN_WALI_MANDIRI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: 'wali_santri',
      target: `${targetUser.username} (Anak ${matchedChildren.map((c) => `${c.nama} · ${c.nis}`).join(', ')})`,
      detail: `Wali santri membuat akun mandiri dengan verifikasi data anak dan memperoleh username 2 kata ${targetUser.username}.`,
      status: 'berhasil',
    });

    await commitAuthUserMutation(store, {
      mutatedUsers: [targetUser],
      newAuditEntries: [newWaliAudit],
      snapshot: snapshotWaliNew,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan akun wali baru',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  if (method === 'POST' && route === '/auth/activate') {
    const jenis = cleanStr(body.jenis, 20);
    const kodeAktivasi = cleanStr(body.kodeAktivasi, 40).toUpperCase();
    const passwordBaru = typeof body.passwordBaru === 'string' ? body.passwordBaru.trim() : '';

    if (!kodeAktivasi) {
      throw new BackendHttpError(
        'Kode Aktivasi resmi dari pengurus wajib diisi. Akun tidak dapat dibuat hanya dengan nama atau NIS.',
        400
      );
    }
    if (passwordBaru.length < 8 || passwordBaru.length > 72) {
      throw new BackendHttpError(
        'Password pribadi harus minimal 8 karakter dan maksimal 72 karakter.',
        400
      );
    }

    const rateKey = `activate:client:${kodeAktivasi}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      throw new BackendHttpError(
        'Terlalu banyak percobaan aktivasi gagal. Hubungi pengurus pesantren.',
        429
      );
    }

    if (isD1UsersAvailable()) {
      const nisCandidate = cleanStr(body.nis || body.nisAnak, 40);
      if (nisCandidate) {
        await lookupAndMergeD1Users(store, { nis: nisCandidate });
      }
      const readRes = await refreshCollectionsFromSupabase(store, ['users', 'santri'], false);
      if (!readRes.ok && store.users.length === 0) {
        throw new BackendHttpError(
          `Gagal membaca tabel users Cloudflare D1: ${readRes.error || 'Koneksi terputus.'}`,
          502
        );
      }
    }

    let targetUser: StoredUserRecord | undefined;

    if (jenis === 'santri') {
      const namaLengkap = cleanStr(body.namaLengkap, 120);
      const nis = cleanStr(body.nis, 40);
      if (!namaLengkap || !nis) {
        throw new BackendHttpError('Nama lengkap santri dan NIS wajib diisi.', 400);
      }
      targetUser = findStoredSantriUser(store, namaLengkap, nis);
    } else if (jenis === 'wali_santri') {
      const namaWali = cleanStr(body.namaWali, 120);
      const namaAnak = cleanStr(body.namaAnak, 120);
      const nisAnak = cleanStr(body.nisAnak, 40);
      if (!namaWali || !namaAnak || !nisAnak) {
        throw new BackendHttpError(
          'Nama lengkap wali, nama lengkap anak, dan NIS anak wajib diisi.',
          400
        );
      }
      const matched = findStoredWaliUser(store, namaWali, namaAnak, nisAnak);
      targetUser = matched?.user;
    } else {
      throw new BackendHttpError('Jenis aktivasi akun tidak valid.', 400);
    }

    if (
      !targetUser ||
      !targetUser.activationCode ||
      targetUser.activationCode.toUpperCase() !== kodeAktivasi
    ) {
      recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'AKTIVASI_GAGAL',
        kategori: 'Autentikasi',
        aktorId: 'anonim',
        aktorNama: cleanStr(body.namaLengkap || body.namaWali, 120) || 'Anonim',
        aktorRole: 'anonim',
        target: kodeAktivasi,
        detail: 'Kode aktivasi atau identitas pendaftar tidak cocok dengan data pengurus.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        'Kode Aktivasi atau data identitas tidak cocok dengan persetujuan pengurus. Hubungi administrasi pesantren.',
        403
      );
    }

    clearFailedLogins(rateKey);
    const activateHash = await hashPasswordBrowser(passwordBaru);
    const snapshotActivate = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const activatedUser: StoredUserRecord = {
      ...cloneCollectionValue(targetUser),
      passwordHash: activateHash,
      isActivated: true,
      mustChangePassword: false,
      activationCode: null,
      lastLoginAt: getJakartaNowIso(),
    };

    const publicUser = toPublicUser(activatedUser);
    const nextToken = createSessionToken(publicUser);

    const activateAudit = buildAuditEntry({
      aksi: 'AKTIVASI_AKUN',
      kategori: 'Autentikasi',
      aktorId: activatedUser.id,
      aktorNama: activatedUser.nama,
      aktorRole: activatedUser.role,
      target: activatedUser.kodeIdentitas,
      detail:
        'Aktivasi akun pertama kali berhasil menggunakan kode aktivasi pengurus dan password pribadi di-hash.',
      status: 'berhasil',
    });

    await commitAuthUserMutation(store, {
      mutatedUsers: [activatedUser],
      newAuditEntries: [activateAudit],
      snapshot: snapshotActivate,
      tokenToRevokeOnError: nextToken,
      actionLabel: 'Menyimpan aktivasi akun',
    });
    return { token: nextToken, user: publicUser } as T;
  }

  // -------------------------------------------------------------------------
  // LUPA SANDI -> MINTA AKTIVASI PENGURUS -> BUAT SANDI BARU (TANPA UBAH SKEMA)
  // -------------------------------------------------------------------------

  const findForgotPasswordCandidates = (
    targetRole: 'santri' | 'wali_santri',
    nisClean: string,
    identifierClean: string
  ): { santri: SantriRecord | undefined; users: StoredUserRecord[] } => {
    const matchedSantri = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === nisClean
    );
    if (targetRole === 'santri') {
      const matched = store.users.filter(
        (u) =>
          u.role === 'santri' &&
          u.isActive &&
          ((matchedSantri && u.santriId === matchedSantri.id) ||
            (u.nis || '').trim().toLowerCase() === nisClean ||
            u.kodeIdentitas.trim().toLowerCase() === nisClean ||
            u.username.trim().toLowerCase() === nisClean)
      );
      return { santri: matchedSantri, users: matched };
    }
    const matchedWali = store.users.filter((u) => {
      if (u.role !== 'wali_santri' || !u.isActive) return false;
      const linked =
        (matchedSantri && Array.isArray(u.anakIds) && u.anakIds.includes(matchedSantri.id)) ||
        (matchedSantri && Array.isArray(u.santriIds) && u.santriIds.includes(matchedSantri.id));
      if (!linked) return false;
      if (!identifierClean) return true;
      return (
        u.username.trim().toLowerCase() === identifierClean ||
        u.kodeIdentitas.trim().toLowerCase() === identifierClean
      );
    });
    return { santri: matchedSantri, users: matchedWali };
  };

  if (method === 'POST' && route === '/auth/forgot-password/request') {
    const roleRaw = cleanStr(body.role, 30).toLowerCase();
    const targetRole: 'santri' | 'wali_santri' =
      roleRaw === 'wali_santri' || roleRaw === 'wali' ? 'wali_santri' : 'santri';
    const nis = cleanStr(body.nis, 40);
    const identifier = cleanStr(body.identifier, 80);

    if (!nis) {
      throw new BackendHttpError('NIS santri wajib diisi untuk meminta bantuan lupa sandi.', 400);
    }

    const nisClean = nis.trim().toLowerCase();
    const identifierClean = identifier.trim().toLowerCase();
    const cooldownKey = `${targetRole}:${nisClean}`;
    const nowMs = Date.now();
    const memLast = forgotPasswordCooldownMap.get(cooldownKey) ?? 0;
    if (nowMs - memLast < FORGOT_PASSWORD_COOLDOWN_MS) {
      const remainSec = Math.max(1, Math.ceil((FORGOT_PASSWORD_COOLDOWN_MS - (nowMs - memLast)) / 1000));
      const mins = Math.ceil(remainSec / 60);
      throw new BackendHttpError(
        `Permintaan untuk NIS ini baru saja dikirim. Mohon tunggu ${mins} menit sebelum mengirim ulang.`,
        429
      );
    }

    if (isD1UsersAvailable()) {
      await lookupAndMergeD1Users(store, { nis, role: targetRole });
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }

    const { santri: matchedSantri, users: candidates } = findForgotPasswordCandidates(
      targetRole,
      nisClean,
      identifierClean
    );

    if (candidates.length === 0) {
      forgotPasswordCooldownMap.set(cooldownKey, nowMs);
      await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'MINTA_RESET_SANDI',
          kategori: 'Autentikasi',
          aktorId: 'anonim',
          aktorNama: identifier || `NIS ${nis}`,
          aktorRole: 'anonim',
          target: `${targetRole} NIS ${nis}`,
          detail: 'Permintaan lupa sandi masuk tetapi tidak cocok dengan akun aktif terdaftar.',
          status: 'ditolak',
        })
      );
      return {
        ok: true,
        status: 'submitted',
        cooldownSeconds: Math.ceil(FORGOT_PASSWORD_COOLDOWN_MS / 1000),
        message:
          'Permintaan bantuan lupa sandi telah dicatat. Jika NIS terdaftar aktif, pengurus akan meninjau di Manajemen Akun.',
      } as T;
    }

    // Anti-spam cooldown berbasis timestamp DB (tahan refresh halaman)
    const latestReqEpoch = candidates.reduce((max, u) => {
      const ts = parseTimestampEpochSafe(u.passwordResetRequest?.requestedAt);
      return ts > max ? ts : max;
    }, 0);
    if (latestReqEpoch > 0 && nowMs - latestReqEpoch < FORGOT_PASSWORD_COOLDOWN_MS) {
      const remainSec = Math.max(
        1,
        Math.ceil((FORGOT_PASSWORD_COOLDOWN_MS - (nowMs - latestReqEpoch)) / 1000)
      );
      forgotPasswordCooldownMap.set(cooldownKey, latestReqEpoch);
      const mins = Math.ceil(remainSec / 60);
      throw new BackendHttpError(
        `Permintaan untuk NIS ini sedang dalam masa tunggu anti-spam. Coba kirim ulang dalam ${mins} menit.`,
        429
      );
    }

    const nowIso = getJakartaNowIso();
    const patches = candidates.map((u) => {
      const nextReq: PasswordResetRequestRecord = {
        status: 'pending',
        requestedAt: nowIso,
        requestedByNis: matchedSantri?.nis ?? nis,
        roleTarget: targetRole,
        approvedAt: null,
        approvedBy: null,
        approvedExpiresAt: null,
        completedAt: null,
        resetCodeHash: null,
      };
      return {
        id: u.id,
        passwordResetRequest: nextReq,
      };
    });

    await persistUsersPatchCas(store, patches, {
      actionLabel: 'Mengirim permintaan lupa sandi',
    });
    forgotPasswordCooldownMap.set(cooldownKey, nowMs);

    const auditRes = await persistAuditLogEntryCas(
      store,
      buildAuditEntry({
        aksi: 'MINTA_RESET_SANDI',
        kategori: 'Autentikasi',
        aktorId: candidates[0].id,
        aktorNama: candidates[0].nama,
        aktorRole: targetRole,
        target: `${targetRole === 'santri' ? 'Santri' : 'Wali'} NIS ${matchedSantri?.nis ?? nis} (${candidates.length} akun)`,
        detail: 'Permintaan lupa sandi dikirim ke antrean persetujuan pengurus di Manajemen Akun.',
        status: 'peringatan',
      })
    );

    return {
      ok: true,
      status: 'pending',
      cooldownSeconds: Math.ceil(FORGOT_PASSWORD_COOLDOWN_MS / 1000),
      message:
        'Permintaan aktivasi reset sandi sudah masuk ke antrean pengurus. Setelah disetujui pengurus, Anda dapat membuat sandi baru dari sini.',
      ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
    } as T;
  }

  if (method === 'POST' && route === '/auth/forgot-password/status') {
    const roleRaw = cleanStr(body.role, 30).toLowerCase();
    const targetRole: 'santri' | 'wali_santri' =
      roleRaw === 'wali_santri' || roleRaw === 'wali' ? 'wali_santri' : 'santri';
    const nis = cleanStr(body.nis, 40);
    const identifier = cleanStr(body.identifier, 80);

    if (!nis) {
      throw new BackendHttpError('NIS santri wajib diisi.', 400);
    }

    const rateKey = `forgot-status:${targetRole}:${nis.toLowerCase()}`;
    if (!checkPublicReadRateLimit(rateKey, 30, 60_000)) {
      throw new BackendHttpError('Terlalu banyak pengecekan status. Tunggu sebentar.', 429);
    }

    if (isD1UsersAvailable()) {
      await lookupAndMergeD1Users(store, { nis, role: targetRole });
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }

    const { users: candidates } = findForgotPasswordCandidates(
      targetRole,
      nis.trim().toLowerCase(),
      identifier.trim().toLowerCase()
    );

    if (candidates.length === 0) {
      return {
        status: 'none',
        requiresApprovalCode: true,
        message: 'Belum ada permintaan aktif yang disetujui untuk NIS tersebut.',
      } as T;
    }

    const nowMs = Date.now();
    const approved = candidates.find((u) => u.passwordResetRequest?.status === 'approved');
    if (approved?.passwordResetRequest) {
      const expMs = parseTimestampEpochSafe(approved.passwordResetRequest.approvedExpiresAt);
      if (expMs > 0 && nowMs > expMs) {
        return {
          status: 'expired',
          approvedExpiresAt: approved.passwordResetRequest.approvedExpiresAt ?? null,
          requiresApprovalCode: true,
          message: 'Masa persetujuan reset sandi sudah berakhir. Silakan kirim permintaan baru.',
        } as T;
      }
      return {
        status: 'approved',
        approvedExpiresAt: approved.passwordResetRequest.approvedExpiresAt ?? null,
        requiresApprovalCode: true,
        message:
          'Permintaan telah disetujui pengurus. Masukkan Kode Persetujuan 6 digit dari pengurus lalu buat sandi baru Anda.',
      } as T;
    }

    const pending = candidates.find((u) => u.passwordResetRequest?.status === 'pending');
    if (pending) {
      return {
        status: 'pending',
        requiresApprovalCode: true,
        message: 'Permintaan masih menunggu persetujuan pengurus di Manajemen Akun.',
      } as T;
    }

    const rejected = candidates.find((u) => u.passwordResetRequest?.status === 'rejected');
    if (rejected) {
      return {
        status: 'rejected',
        requiresApprovalCode: true,
        message: 'Permintaan sebelumnya ditolak pengurus. Silakan hubungi pengurus atau kirim ulang.',
      } as T;
    }

    return {
      status: 'none',
      requiresApprovalCode: true,
      message: 'Belum ada permintaan reset sandi yang sedang berjalan.',
    } as T;
  }

  if (method === 'POST' && route === '/auth/forgot-password/complete') {
    const roleRaw = cleanStr(body.role, 30).toLowerCase();
    const targetRole: 'santri' | 'wali_santri' =
      roleRaw === 'wali_santri' || roleRaw === 'wali' ? 'wali_santri' : 'santri';
    const nis = cleanStr(body.nis, 40);
    const identifier = cleanStr(body.identifier, 80);
    const kodePersetujuan = cleanStr(body.kodePersetujuan, 16).replace(/\s+/g, '');
    const passwordBaru = typeof body.passwordBaru === 'string' ? body.passwordBaru.trim() : '';

    if (!nis || !kodePersetujuan || !passwordBaru) {
      throw new BackendHttpError(
        'NIS, Kode Persetujuan pengurus, dan kata sandi baru wajib diisi.',
        400
      );
    }
    if (passwordBaru.length < 8) {
      throw new BackendHttpError('Kata sandi baru minimal 8 karakter.', 400);
    }

    const nisClean = nis.trim().toLowerCase();
    const rateKey = `forgot-complete:${targetRole}:${nisClean}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan kode persetujuan gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    if (isD1UsersAvailable()) {
      await lookupAndMergeD1Users(store, { nis, role: targetRole });
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }

    const { users: candidates } = findForgotPasswordCandidates(
      targetRole,
      nisClean,
      identifier.trim().toLowerCase()
    );
    const nowMs = Date.now();
    const approvedCandidates = candidates.filter((u) => {
      const req = u.passwordResetRequest;
      if (!req || req.status !== 'approved' || !req.resetCodeHash) return false;
      const expMs = parseTimestampEpochSafe(req.approvedExpiresAt);
      return !(expMs > 0 && nowMs > expMs);
    });

    if (approvedCandidates.length === 0) {
      throw new BackendHttpError(
        'Akses Buat Sandi Baru belum disetujui pengurus atau sudah kedaluwarsa.',
        403
      );
    }

    let verifiedUser: StoredUserRecord | undefined;
    for (const cand of approvedCandidates) {
      const codeHash = cand.passwordResetRequest?.resetCodeHash ?? '';
      if (codeHash && (await verifyPasswordBrowser(kodePersetujuan, codeHash))) {
        verifiedUser = cand;
        break;
      }
    }

    if (!verifiedUser) {
      const fail = recordFailedLogin(rateKey);
      await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'RESET_SANDI_MANDIRI_GAGAL',
          kategori: 'Autentikasi',
          aktorId: approvedCandidates[0].id,
          aktorNama: approvedCandidates[0].nama,
          aktorRole: targetRole,
          target: `${targetRole} NIS ${nis}`,
          detail: `Kode persetujuan reset sandi salah. Sisa percobaan: ${fail.remainingAttempts}.`,
          status: 'ditolak',
        })
      );
      throw new BackendHttpError(
        fail.locked
          ? 'Terlalu banyak percobaan gagal. Coba lagi dalam 10 menit.'
          : `Kode persetujuan pengurus tidak sesuai. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 401
      );
    }

    const nowIso = getJakartaNowIso();
    const nextHash = await hashPasswordBrowser(passwordBaru);
    const completedReq: PasswordResetRequestRecord = {
      status: 'completed',
      requestedAt: verifiedUser.passwordResetRequest?.requestedAt ?? nowIso,
      requestedByNis: verifiedUser.passwordResetRequest?.requestedByNis ?? nis,
      roleTarget: targetRole,
      approvedAt: verifiedUser.passwordResetRequest?.approvedAt ?? null,
      approvedBy: verifiedUser.passwordResetRequest?.approvedBy ?? null,
      approvedExpiresAt: verifiedUser.passwordResetRequest?.approvedExpiresAt ?? null,
      completedAt: nowIso,
      resetCodeHash: null,
    };

    // Simpan HANYA passwordHash & status permintaan; pertahankan isActivated, isActive, santriId, relasi wali.
    const [updatedUser] = await persistUsersPatchCas(
      store,
      [
        {
          id: verifiedUser.id,
          passwordHash: nextHash,
          passwordResetRequest: completedReq,
        },
      ],
      { actionLabel: 'Menyimpan sandi baru' }
    );

    clearFailedLoginsForUser(store, updatedUser ?? verifiedUser);
    revokeAllUserSessions(verifiedUser.id);
    const publicUser = toPublicUser(updatedUser ?? verifiedUser, store);
    const nextToken = createSessionToken(publicUser);

    const auditRes = await persistAuditLogEntryCas(
      store,
      buildAuditEntry({
        aksi: 'RESET_SANDI_MANDIRI_BERHASIL',
        kategori: 'Autentikasi',
        aktorId: verifiedUser.id,
        aktorNama: verifiedUser.nama,
        aktorRole: verifiedUser.role,
        target: `${verifiedUser.nama} (${verifiedUser.kodeIdentitas})`,
        detail:
          'Sandi baru berhasil ditetapkan setelah persetujuan pengurus. Status aktivasi, keaktifan, santriId, dan relasi wali dipertahankan.',
        status: 'berhasil',
      })
    );

    return {
      token: nextToken,
      user: publicUser,
      ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
    } as T;
  }

  return HANDLER_NOT_MATCHED;
}

// =========================================================================
// AUTHENTICATED ROUTES (SESSION, PROFILE, STAFF, ADMIN ACCOUNTS, MASTER SDM)
// =========================================================================

export async function handleAuthProtectedRoutes<T>(
  ctx: AuthRouteContext
): Promise<T | typeof HANDLER_NOT_MATCHED> {
  const { store, method, route, body, token, user } = ctx;

  if (method === 'POST' && route === '/auth/logout') {
    if (token) {
      revokeSessionToken(token);
    }
    addAuditLog(store, {
      aksi: 'LOGOUT',
      kategori: 'Autentikasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: user.kodeIdentitas,
      detail: 'Pengguna keluar dan token sesi dicabut.',
      status: 'berhasil',
    });
    await persistChanges(store, ['auditLogs']);
    return { ok: true } as T;
  }

  if (method === 'GET' && route === '/auth/me') {
    return { user } as T;
  }

  if (method === 'POST' && route === '/wali/children') {
    requireRole(user, ['wali_santri']);
    const nis = cleanStr(body.nis ?? body.nisAnak, 40);
    const namaSantri = cleanStr(body.namaSantri ?? body.namaAnak, 120);

    if (!nis || !namaSantri) {
      throw new BackendHttpError('NIS anak dan nama lengkap anak wajib diisi.', 400);
    }

    const rateKey = `wali-add-child:${user.id}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      const mins = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new BackendHttpError(
        `Terlalu banyak percobaan tambah anak gagal. Coba lagi dalam ${mins} menit.`,
        429
      );
    }

    const normText = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const cleanNis = nis.trim().toLowerCase();
    const child = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === cleanNis && normText(s.nama) === normText(namaSantri)
    );

    if (!child) {
      const fail = recordFailedLogin(rateKey);
      addAuditLog(store, {
        aksi: 'TAMBAH_ANAK_WALI_GAGAL',
        kategori: 'Autentikasi',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `NIS ${nis}`,
        detail: `Kecocokan NIS dan nama lengkap santri tidak ditemukan di Data Master. Sisa percobaan: ${fail.remainingAttempts}.`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        fail.locked
          ? 'Percobaan verifikasi dibatasi sementara selama 10 menit.'
          : `NIS dan Nama Lengkap Anak tidak cocok dengan Data Master pesantren. Sisa percobaan: ${fail.remainingAttempts}.`,
        fail.locked ? 429 : 400
      );
    }

    if (child.status === 'pendaftar_baru') {
      throw new BackendHttpError(
        'Data santri masih berstatus pendaftar baru. Penautan anak tersedia setelah santri resmi aktif.',
        403
      );
    }

    const targetUser = store.users.find((u) => u.id === user.id);
    if (!targetUser) {
      throw new BackendHttpError('Akun wali tidak ditemukan.', 404);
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
      throw new BackendHttpError('Ananda tersebut sudah tertaut ke akun Wali Anda.', 409);
    }

    const mergedIds = Array.from(new Set([...existingCanonicalIds, child.id]));
    targetUser.anakIds = mergedIds;
    targetUser.santriIds = mergedIds;
    const publicUser = toPublicUser(targetUser);

    addAuditLog(store, {
      aksi: 'TAMBAH_ANAK_WALI',
      kategori: 'Autentikasi',
      aktorId: targetUser.id,
      aktorNama: targetUser.nama,
      aktorRole: 'wali_santri',
      target: `${targetUser.username} -> ${child.nama} (${child.nis})`,
      detail: `Wali santri menambahkan tautan anak (${child.nama} · NIS ${child.nis}). Total anak tertaut: ${mergedIds.length}.`,
      status: 'berhasil',
    });

    if (isD1UsersAvailable()) {
      await patchD1User(
        targetUser.id,
        { anakIds: mergedIds, santriIds: mergedIds, linkedSantriIds: mergedIds },
        targetUser,
        buildSantriNisMap(store)
      );
    }
    writeStateToLocalStorage(store);
    await persistChanges(store, ['auditLogs']);
    return {
      user: publicUser,
      santri: {
        id: child.id,
        nis: child.nis,
        nama: child.nama,
        namaKelas: child.namaKelas,
        asrama: child.asrama,
        kamar: child.kamar,
      },
    } as T;
  }

  if (method === 'PATCH' && route === '/account/profile/photo') {
    const userRecord = store.users.find((u) => u.id === user.id);
    if (!userRecord) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    const rawFotoUrl = typeof body.fotoUrl === 'string' ? body.fotoUrl.trim() : '';
    if (rawFotoUrl !== '' && !isAllowedFotoUrl(rawFotoUrl)) {
      throw new BackendHttpError(
        'Format foto profil tidak valid atau ukuran melebihi batas (maksimal 350 KB terkompresi).',
        400
      );
    }

    const dirtyKeys =
      userRecord.role === 'santri' && userRecord.santriId
        ? ['users', 'santri', 'auditLogs']
        : ['users', 'auditLogs'];
    const snapshot = captureCollectionSnapshot(store, dirtyKeys);

    userRecord.fotoUrl = rawFotoUrl || undefined;
    let touchedSantri = false;
    if (userRecord.role === 'santri' && userRecord.santriId) {
      const santriTarget = store.santri.find((s) => s.id === userRecord.santriId);
      if (santriTarget) {
        santriTarget.fotoUrl = rawFotoUrl;
        touchedSantri = true;
      }
    }

    addAuditLog(store, {
      aksi: rawFotoUrl ? 'PERBARUI_FOTO_PROFIL' : 'HAPUS_FOTO_PROFIL',
      kategori: 'Autentikasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: user.kodeIdentitas,
      detail: rawFotoUrl
        ? 'Pengguna memperbarui foto profil akun secara mandiri.'
        : 'Pengguna menghapus foto profil akun dan kembali ke avatar inisial.',
      status: 'berhasil',
    });

    const photoDirtyKeys = touchedSantri
      ? ['santri', 'auditLogs']
      : ['auditLogs'];
    let userSyncOk = true;
    let userSyncErr: string | undefined;
    if (isD1UsersAvailable()) {
      const uRes = await patchD1User(
        userRecord.id,
        { fotoUrl: userRecord.fotoUrl },
        userRecord,
        buildSantriNisMap(store),
        { timeoutMs: PHOTO_SAVE_D1_TIMEOUT_MS }
      );
      userSyncOk = uRes.ok;
      userSyncErr = uRes.error;
    }
    const syncRes = await persistChanges(store, photoDirtyKeys, {
      timeoutMs: PHOTO_SAVE_D1_TIMEOUT_MS,
    });
    const combinedOk = userSyncOk && syncRes.ok;
    const combinedErr = userSyncErr || syncRes.error;
    if (isD1ProxyConfigured() && !combinedOk) {
      if (isRetryableNetworkFailure(combinedErr) || isAbortOrTimeoutError(combinedErr)) {
        return {
          user: toPublicUser(userRecord, store),
          queued: true,
          message:
            'Foto profil sudah tersimpan sementara di perangkat ini dan akan tersinkronisasi ke Cloudflare D1 saat koneksi kembali stabil.',
        } as T;
      }
      restoreCollectionSnapshot(store, snapshot);
      throw new BackendHttpError(
        `Menyimpan foto profil gagal: ${combinedErr || 'Permintaan ditolak server.'}`,
        502
      );
    }
    return { user: toPublicUser(userRecord, store) } as T;
  }

  if (method === 'PATCH' && route === '/account/profile/kitab') {
    requireRole(user, ['asatidz', 'pengurus', 'dewan_pengasuh']);
    const userRecord = store.users.find((u) => u.id === user.id);
    if (!userRecord) {
      throw new BackendHttpError('Akun staf tidak ditemukan.', 404);
    }
    const rawList = Array.isArray(body.kitabDiampuIds) ? body.kitabDiampuIds : [];
    if (rawList.length > 100) {
      throw new BackendHttpError('Maksimal 100 kitab dapat ditandai.', 400);
    }
    const validMapelIds = new Set(store.mataPelajaran.map((m) => m.id));
    const deduped: string[] = [];
    for (const item of rawList) {
      if (typeof item === 'string' && validMapelIds.has(item) && !deduped.includes(item)) {
        deduped.push(item);
      }
    }

    const snapshot = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    userRecord.kitabDiampuIds = deduped;
    addAuditLog(store, {
      aksi: 'PERBARUI_KITAB_DIAMPU',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${deduped.length} Kitab / Mapel`,
      detail: `Memperbarui daftar kitab/mata pelajaran yang diampu oleh ${user.nama}.`,
      status: 'berhasil',
    });

    if (isD1UsersAvailable()) {
      const uRes = await patchD1User(
        userRecord.id,
        { kitabDiampuIds: deduped },
        userRecord,
        buildSantriNisMap(store)
      );
      if (!uRes.ok) {
        restoreCollectionSnapshot(store, snapshot);
        throw new BackendHttpError(
          `Menyimpan daftar kitab ke tabel users D1 gagal: ${uRes.error || 'Ditolak server.'}`,
          502
        );
      }
    }
    writeStateToLocalStorage(store);
    await persistChanges(store, ['auditLogs']);
    return { user: toPublicUser(userRecord, store) } as T;
  }

  // -------------------------------------------------------------------------
  // STAFF MONITORING
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/staff') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'superadmin']);
    const enriched = getEnrichedStaffList(store);
    return { data: enriched } as T;
  }

  // -------------------------------------------------------------------------
  // ADMIN USER MANAGEMENT, PASSWORD RESET & MASTER SDM
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/admin/accounts') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['users', 'santri', 'laporanKegiatanRumah', 'auditLogs'],
        false
      );
    }
    return { data: store.users.map((u) => toAdminAccountView(store, u)) } as T;
  }

  if (method === 'POST' && route === '/admin/accounts') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Pembuatan akun dan kode aktivasi hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }
    const role = cleanStr(body.role, 30) as UserRole;
    const validRoles: UserRole[] = [
      'superadmin',
      'dewan_pengasuh',
      'pengurus',
      'asatidz',
      'santri',
      'wali_santri',
    ];
    if (!validRoles.includes(role)) {
      throw new BackendHttpError('Peran pengguna tidak valid.', 400);
    }
    if (
      !isTrueSuperadminAccount(user) &&
      (role === 'superadmin' || role === 'dewan_pengasuh' || role === 'pengurus')
    ) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_BUAT_AKUN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${cleanStr(body.nama, 120) || '-'} (${role})`,
        detail:
          'Penolakan RBAC: Hanya Superadmin (ID SA-001) yang berhak membuat akun Pengurus, Dewan Pengasuh, atau Superadmin.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak membuat akun Pengurus, Dewan Pengasuh, atau Superadmin.',
        403
      );
    }

    const nama = cleanStr(body.nama, 120);
    const jabatan = cleanStr(body.jabatan, 100);
    const unit = cleanStr(body.unit, 100);
    const snapshotAccounts = captureCollectionSnapshot(store, ['users', 'auditLogs']);

    if (role === 'santri') {
      const santriId = cleanStr(body.santriId, 60);
      const santri = store.santri.find((s) => s.id === santriId);
      if (!santri) {
        throw new BackendHttpError('Data santri tidak ditemukan.', 404);
      }
      if (
        store.users.some(
          (u) =>
            u.role === 'santri' &&
            (u.santriId === santri.id || normalizeTextKey(u.kodeIdentitas) === normalizeTextKey(santri.nis))
        )
      ) {
        throw new BackendHttpError(
          `Akun santri untuk NIS ${santri.nis} sudah terdaftar. Akun ganda berdasarkan NIS tidak diperbolehkan.`,
          409
        );
      }

      const activationCode = generateActivationCode('SNT');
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
      addAuditLog(store, {
        aksi: 'BUAT_AKUN_SANTRI',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${santri.nama} (NIS ${santri.nis})`,
        detail: `Akun santri dibuat dengan kode aktivasi ${activationCode}.`,
        status: 'berhasil',
      });
      await persistOrThrow(store, ['users', 'auditLogs'], snapshotAccounts, 'Membuat akun santri');
      return { data: toAdminAccountView(store, created) } as T;
    }

    if (role === 'wali_santri') {
      const hubunganRaw = cleanStr(body.hubunganWali, 20);
      const hubunganWali: 'Ayah' | 'Ibu' | 'Wali' =
        hubunganRaw === 'Ibu' || hubunganRaw === 'Wali' ? hubunganRaw : 'Ayah';
      const anakIdsRaw: unknown[] = Array.isArray(body.anakIds) ? body.anakIds : [];
      const validAnakIds = anakIdsRaw.filter(
        (id): id is string => typeof id === 'string' && store.santri.some((s) => s.id === id)
      );

      if (!nama || validAnakIds.length === 0) {
        throw new BackendHttpError(
          'Nama lengkap wali dan minimal satu santri yang dihubungkan secara resmi wajib dipilih.',
          400
        );
      }

      const kodeIdentitas = nextSequentialCode(
        store.users.map((u) => u.kodeIdentitas),
        'WS-2026-',
        20,
        3
      );
      const activationCode = generateActivationCode('WLI');
      const slug = nama.toLowerCase().replace(/[^a-z0-9]+/g, '.').slice(0, 24);

      const created: StoredUserRecord = {
        id: genId('usr-wali'),
        username: `wali.${slug}.${randomHex(2)}`,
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
      addAuditLog(store, {
        aksi: 'BUAT_AKUN_WALI',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${nama} (${hubunganWali})`,
        detail: `Akun wali dihubungkan resmi ke ${validAnakIds.length} santri. Kode aktivasi: ${activationCode}.`,
        status: 'berhasil',
      });
      await persistOrThrow(store, ['users', 'auditLogs'], snapshotAccounts, 'Membuat akun wali');
      return { data: toAdminAccountView(store, created) } as T;
    }

    const kodeIdentitas = cleanStr(body.kodeIdentitas, 30).toUpperCase();
    const username = cleanStr(body.username, 60).toLowerCase();
    const initialPassword =
      typeof body.initialPassword === 'string' ? body.initialPassword.trim() : '';

    if (!nama || !kodeIdentitas || !username || initialPassword.length < 8) {
      throw new BackendHttpError(
        'Nama, ID Pengguna, Username, dan Password awal (minimal 8 karakter) wajib diisi untuk akun staf.',
        400
      );
    }

    if (
      store.users.some(
        (u) =>
          u.username.toLowerCase() === username ||
          u.kodeIdentitas.toLowerCase() === kodeIdentitas.toLowerCase()
      )
    ) {
      throw new BackendHttpError(
        'ID Pengguna atau Username sudah digunakan oleh akun lain.',
        409
      );
    }

    const komplekRaw = cleanStr(body.komplek, 20);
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
      passwordHash: await hashPasswordBrowser(initialPassword),
      activationCode: null,
      isActivated: true,
      isActive: true,
      mustChangePassword: false,
      lastLoginAt: null,
    };
    store.users.unshift(created);
    addAuditLog(store, {
      aksi: 'BUAT_AKUN_STAF',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${nama} (${kodeIdentitas} · ${role})`,
      detail: `Akun staf baru dibuat administrator dengan role tetap ${role}.`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['users', 'auditLogs'], snapshotAccounts, 'Membuat akun staf');
    return { data: toAdminAccountView(store, created) } as T;
  }

  const resetPassMatch = route.match(/^\/admin\/accounts\/([^/]+)\/reset-password$/);
  if (method === 'POST' && resetPassMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Pengaturan ulang kata sandi akun hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }
    const id = decodeURIComponent(resetPassMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }

    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'AKSES_DITOLAK_RESET_PASSWORD',
          kategori: 'Manajemen Akun',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail:
            'Penolakan RBAC: Akun non-Superadmin dilarang mereset sandi akun Superadmin, Dewan Pengasuh, atau Pengurus.',
          status: 'ditolak',
        })
      );
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mereset sandi akun Superadmin, Dewan Pengasuh, atau Pengurus.',
        403
      );
    }

    const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';
    let userPatch: { id: string } & Partial<StoredUserRecord>;
    let issuedActivationCode: string | null = null;

    const targetRoles = getUserRoles(target);
    const staffRoles: UserAccount['role'][] = [
      'superadmin',
      'dewan_pengasuh',
      'pengurus',
      'asatidz',
    ];
    const hasStaffRole = targetRoles.some((r) => staffRoles.includes(r));

    if (!hasStaffRole && (target.role === 'santri' || target.role === 'wali_santri')) {
      if (newPassword && newPassword.length >= 8) {
        userPatch = {
          id: target.id,
          passwordHash: await hashPasswordBrowser(newPassword),
        };
      } else {
        const prefix = target.role === 'santri' ? 'SNT' : 'WLI';
        issuedActivationCode = generateActivationCode(prefix);
        userPatch = {
          id: target.id,
          passwordHash: '',
          isActivated: false,
          mustChangePassword: true,
          activationCode: issuedActivationCode,
        };
      }
    } else {
      if (newPassword.length < 8) {
        throw new BackendHttpError(
          'Reset password akun staf wajib menyertakan password baru minimal 8 karakter.',
          400
        );
      }
      userPatch = {
        id: target.id,
        passwordHash: await hashPasswordBrowser(newPassword),
        isActivated: true,
        mustChangePassword: false,
      };
    }

    const [updatedTarget] = await persistUsersPatchCas(store, [userPatch], {
      actionLabel: 'Mereset password akun',
    });
    clearFailedLoginsForUser(store, updatedTarget ?? target);
    revokeAllUserSessions(target.id);

    const auditRes = await persistAuditLogEntryCas(
      store,
      buildAuditEntry({
        aksi: 'RESET_PASSWORD_ADMIN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: issuedActivationCode
          ? `Password direset oleh ${user.nama} (${user.kodeIdentitas}) dan seluruh sesi dicabut. Kode aktivasi ulang: ${issuedActivationCode}.`
          : `Password baru ditetapkan oleh ${user.nama} (${user.kodeIdentitas}), sisa lockout dibersihkan, dan seluruh sesi lama dicabut.`,
        status: 'peringatan',
      })
    );

    return {
      data: toAdminAccountView(store, updatedTarget ?? target),
      ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
    } as T;
  }

  const approveResetMatch = route.match(/^\/admin\/accounts\/([^/]+)\/approve-password-reset$/);
  if (method === 'POST' && approveResetMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Persetujuan lupa sandi hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users', 'santri'], true);
    }
    const id = decodeURIComponent(approveResetMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'AKSES_DITOLAK_SETUJUI_RESET_SANDI',
          kategori: 'Manajemen Akun',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail:
            'Penolakan RBAC: Hanya Superadmin (ID SA-001) yang berhak menyetujui reset sandi akun pimpinan.',
          status: 'ditolak',
        })
      );
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menyetujui reset sandi akun pimpinan.',
        403
      );
    }

    const decision = cleanStr(body.decision, 20).toLowerCase() === 'reject' ? 'reject' : 'approve';
    const nowIso = getJakartaNowIso();
    const prevReq = target.passwordResetRequest;
    const roleTarget: 'santri' | 'wali_santri' =
      prevReq?.roleTarget === 'wali_santri' || target.role === 'wali_santri'
        ? 'wali_santri'
        : 'santri';

    if (decision === 'reject') {
      const rejectedReq: PasswordResetRequestRecord = {
        status: 'rejected',
        requestedAt: prevReq?.requestedAt ?? nowIso,
        requestedByNis: prevReq?.requestedByNis ?? target.kodeIdentitas,
        roleTarget,
        approvedAt: null,
        approvedBy: user.nama,
        approvedExpiresAt: null,
        completedAt: null,
        resetCodeHash: null,
      };
      const [updatedTarget] = await persistUsersPatchCas(
        store,
        [{ id: target.id, passwordResetRequest: rejectedReq }],
        { actionLabel: 'Menolak permintaan lupa sandi' }
      );
      const auditRes = await persistAuditLogEntryCas(
        store,
        buildAuditEntry({
          aksi: 'TOLAK_RESET_SANDI',
          kategori: 'Manajemen Akun',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
          detail: `Permintaan lupa sandi ditolak oleh ${user.nama}.`,
          status: 'peringatan',
        })
      );
      return {
        data: toAdminAccountView(store, updatedTarget ?? target),
        ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
      } as T;
    }

    const kodePersetujuan = generateSixDigitApprovalCode();
    const resetCodeHash = await hashPasswordBrowser(kodePersetujuan);
    const expiresAtIso = new Date(Date.now() + FORGOT_PASSWORD_APPROVAL_TTL_MS).toISOString();
    const approvedReq: PasswordResetRequestRecord = {
      status: 'approved',
      requestedAt: prevReq?.requestedAt ?? nowIso,
      requestedByNis: prevReq?.requestedByNis ?? target.kodeIdentitas,
      roleTarget,
      approvedAt: nowIso,
      approvedBy: `${user.nama} (${user.kodeIdentitas})`,
      approvedExpiresAt: expiresAtIso,
      completedAt: null,
      resetCodeHash,
    };

    // Pertahankan isActivated, isActive, santriId, relasi wali, dan passwordHash lama sampai pengguna selesai membuat sandi baru.
    const [updatedTarget] = await persistUsersPatchCas(
      store,
      [{ id: target.id, passwordResetRequest: approvedReq }],
      { actionLabel: 'Menyetujui permintaan lupa sandi' }
    );
    clearFailedLoginsForUser(store, updatedTarget ?? target);
    revokeAllUserSessions(target.id);

    const auditRes = await persistAuditLogEntryCas(
      store,
      buildAuditEntry({
        aksi: 'SETUJUI_RESET_SANDI',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail: `Permintaan lupa sandi disetujui oleh ${user.nama}. Status aktivasi, keaktifan, santriId, dan relasi wali dipertahankan; sesi lama dicabut & lockout dibersihkan.`,
        status: 'berhasil',
      })
    );

    return {
      data: toAdminAccountView(store, updatedTarget ?? target),
      kodePersetujuan,
      approvedExpiresAt: expiresAtIso,
      ...(auditRes.ok ? {} : { auditWarning: auditRes.error || 'Audit log gagal tersimpan.' }),
    } as T;
  }

  const activateAccountMatch = route.match(/^\/admin\/accounts\/([^/]+)\/activate$/);
  if (method === 'POST' && activateAccountMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Aktivasi akun hanya untuk wewenang Superadmin / Sekretaris & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['users', 'santri', 'auditLogs', 'laporanKegiatanRumah'],
        true
      );
    }
    const id = decodeURIComponent(activateAccountMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_AKTIVASI_AKUN_ADMIN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail:
          'Penolakan RBAC: Akun non-Superadmin dilarang mengaktifkan akun Superadmin, Dewan Pengasuh, atau Pengurus.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mengaktifkan akun Superadmin, Dewan Pengasuh, atau Pengurus.',
        403
      );
    }

    const snapshotActivateAdmin = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const activateAudit = buildAuditEntry({
      aksi: 'AKTIVASI_AKUN_ADMIN',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
      detail: `Aktivasi langsung oleh ${user.nama} (${user.kodeIdentitas}) tanpa mengubah passwordHash, username, maupun riwayat laporan.`,
      status: 'berhasil',
    });

    await commitAuthUserMutation(store, {
      userPatches: [{ id: target.id, isActivated: true }],
      newAuditEntries: [activateAudit],
      snapshot: snapshotActivateAdmin,
      actionLabel: 'Mengaktifkan akun melalui admin',
    });

    const refreshedTarget = store.users.find((u) => u.id === target.id) ?? target;
    return { data: toAdminAccountView(store, refreshedTarget) } as T;
  }

  if (method === 'POST' && route === '/admin/accounts/recover-missing-santri') {
    requireRole(user, ['superadmin']);
    if (!isTrueSuperadminAccount(user)) {
      throw new BackendHttpError(
        'Akses ditolak: Pemulihan akun santri hilang hanya diizinkan untuk Superadmin (ID SA-001).',
        403
      );
    }
    const nis = cleanStr(body.nis, 40);
    if (!nis) {
      throw new BackendHttpError('NIS santri wajib diisi.', 400);
    }
    if (isD1ProxyConfigured()) {
      const readRes = await refreshCollectionsFromSupabase(store, ['santri', 'users'], false);
      if (!readRes.ok) {
        throw new BackendHttpError(
          `Gagal membaca Cloudflare D1 (santri/users): ${readRes.error || 'Koneksi terputus.'}`,
          502
        );
      }
    }
    const santri = store.santri.find(
      (s) => s.nis.trim().toLowerCase() === nis.trim().toLowerCase()
    );
    if (!santri) {
      throw new BackendHttpError(`Data master santri dengan NIS ${nis} tidak ditemukan.`, 404);
    }
    const existing = store.users.find(
      (u) => u.role === 'santri' && u.santriId === santri.id
    );
    if (existing) {
      throw new BackendHttpError(
        `Akun santri untuk NIS ${santri.nis} (${santri.nama}) sudah tersedia dengan username ${existing.username}.`,
        409
      );
    }

    const snapshotRecover = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const activationCode = generateActivationCode('SNT');
    const recoveredUser: StoredUserRecord = {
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

    const recoverAudit = buildAuditEntry({
      aksi: 'PULIHKAN_AKUN_SANTRI_HILANG',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${santri.nama} (NIS ${santri.nis})`,
      detail: `Record akun santri yang hilang dipulihkan oleh ${user.nama} dengan username ${recoveredUser.username} dan kode aktivasi ${activationCode} (riwayat laporan tetap aman).`,
      status: 'peringatan',
    });

    await commitAuthUserMutation(store, {
      mutatedUsers: [recoveredUser],
      newAuditEntries: [recoverAudit],
      snapshot: snapshotRecover,
      actionLabel: 'Memulihkan akun santri yang hilang',
    });

    const saved = store.users.find((u) => u.id === recoveredUser.id) ?? recoveredUser;
    return { data: toAdminAccountView(store, saved) } as T;
  }

  const linkWaliMatch = route.match(/^\/admin\/accounts\/([^/]+)\/link-wali$/);
  if (method === 'PATCH' && linkWaliMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Penautan akun wali hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    const id = decodeURIComponent(linkWaliMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target || target.role !== 'wali_santri') {
      throw new BackendHttpError('Akun wali santri tidak ditemukan.', 404);
    }

    const anakIdsRaw: unknown[] = Array.isArray(body.anakIds) ? body.anakIds : [];
    const validAnakIds = anakIdsRaw.filter(
      (sid): sid is string => typeof sid === 'string' && store.santri.some((s) => s.id === sid)
    );
    if (validAnakIds.length === 0) {
      throw new BackendHttpError('Minimal satu santri harus dihubungkan ke akun wali.', 400);
    }

    const snapshotLink = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const hubunganRaw = cleanStr(body.hubunganWali, 20);
    if (hubunganRaw === 'Ayah' || hubunganRaw === 'Ibu' || hubunganRaw === 'Wali') {
      target.hubunganWali = hubunganRaw;
      target.jabatan = `Wali Santri (${hubunganRaw})`;
    }
    target.anakIds = Array.from(new Set(validAnakIds));

    addAuditLog(store, {
      aksi: 'TAUTKAN_WALI_ANAK',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: target.nama,
      detail: `Tautan resmi anak diperbarui (${target.anakIds.length} santri terhubung).`,
      status: 'berhasil',
    });

    await persistOrThrow(store, ['users', 'auditLogs'], snapshotLink, 'Menautkan wali & santri');
    return { data: toAdminAccountView(store, target) } as T;
  }

  const statusAccountMatch = route.match(/^\/admin\/accounts\/([^/]+)\/status$/);
  if (method === 'PATCH' && statusAccountMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !hasPengurusCapability(user, 'manajemen_akun')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Perubahan status akun hanya untuk wewenang Sekretaris & PSB.',
        403
      );
    }
    const id = decodeURIComponent(statusAccountMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (userHasRole(target, 'superadmin') || target.kodeIdentitas.trim().toUpperCase() === 'SA-001') {
      throw new BackendHttpError('Akun induk Superadmin tidak dapat dinonaktifkan.', 403);
    }
    if (target.id === user.id) {
      throw new BackendHttpError('Anda tidak dapat menonaktifkan akun Anda sendiri.', 400);
    }
    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_STATUS_AKUN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail:
          'Penolakan RBAC: Akun non-Superadmin dilarang mengubah status aktif akun Dewan Pengasuh atau Pengurus.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menonaktifkan atau mengaktifkan akun Pengurus dan Dewan Pengasuh.',
        403
      );
    }

    const snapshotStatusAcc = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const isActive = Boolean(body.isActive);
    target.isActive = isActive;

    addAuditLog(store, {
      aksi: isActive ? 'AKTIFKAN_AKUN' : 'NONAKTIFKAN_AKUN',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
      detail: isActive
        ? `Status akun diaktifkan kembali oleh ${user.nama} (${user.kodeIdentitas}).`
        : `Akun dinonaktifkan oleh ${user.nama} (${user.kodeIdentitas}) dan seluruh sesi aktif dicabut.`,
      status: isActive ? 'berhasil' : 'peringatan',
    });

    await persistOrThrow(
      store,
      ['users', 'auditLogs'],
      snapshotStatusAcc,
      'Memperbarui status akun'
    );
    if (!isActive) {
      revokeAllUserSessions(target.id);
    }
    return { data: toAdminAccountView(store, target) } as T;
  }

  const adminPembantuMatch = route.match(/^\/admin\/accounts\/([^/]+)\/admin-pembantu$/);
  if (method === 'PATCH' && adminPembantuMatch) {
    requireRole(user, ['superadmin']);
    if (!isTrueSuperadminAccount(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_ADMIN_PEMBANTU',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: decodeURIComponent(adminPembantuMatch[1]),
        detail:
          'Penolakan RBAC: Hanya Superadmin (ID SA-001) yang berhak menunjuk atau mencabut Admin Pembantu.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menunjuk atau mencabut Admin Pembantu.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users'], true);
    }
    const id = decodeURIComponent(adminPembantuMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengurus tidak ditemukan.', 404);
    }
    if (userHasRole(target, 'superadmin') || target.kodeIdentitas.trim().toUpperCase() === 'SA-001') {
      throw new BackendHttpError('Akun induk Superadmin tidak dapat dijadikan Admin Pembantu.', 400);
    }
    if (!userHasRole(target, 'pengurus')) {
      throw new BackendHttpError(
        'Hanya akun Pengurus yang sudah terdaftar yang dapat ditunjuk sebagai Admin Pembantu.',
        400
      );
    }
    if (typeof body.isAdminPembantu !== 'boolean') {
      throw new BackendHttpError('Status isAdminPembantu (boolean) wajib disertakan.', 400);
    }

    const snapshotPembantu = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    const nextStatus = body.isAdminPembantu;
    target.isAdminPembantu = nextStatus;
    if (nextStatus) {
      target.adminPembantuAssignedAt = getJakartaNowIso();
      target.adminPembantuAssignedBy = user.nama;
    } else {
      delete target.adminPembantuAssignedAt;
      delete target.adminPembantuAssignedBy;
    }

    addAuditLog(store, {
      aksi: nextStatus ? 'ANGKAT_ADMIN_PEMBANTU' : 'CABUT_ADMIN_PEMBANTU',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas})`,
      detail: nextStatus
        ? `Superadmin menunjuk pengurus ${target.nama} sebagai Admin Pembantu (wewenang kelola data Ustadz & Ustadzah).`
        : `Superadmin mencabut wewenang Admin Pembantu dari ${target.nama} dan memperbarui sesi aktif.`,
      status: nextStatus ? 'berhasil' : 'peringatan',
    });

    await persistOrThrow(
      store,
      ['users', 'auditLogs'],
      snapshotPembantu,
      nextStatus ? 'Menunjuk Admin Pembantu' : 'Mencabut Admin Pembantu'
    );
    if (!nextStatus) {
      revokeAllUserSessions(target.id);
    }
    return { data: toAdminAccountView(store, target) } as T;
  }

  if (method === 'GET' && route === '/admin/audit-logs') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const localLogs = Array.isArray(store.auditLogs) ? store.auditLogs : [];
    const sheetRows = await fetchAuditLogsFromSheets(200);
    if (sheetRows.length === 0) {
      return { data: localLogs.slice(0, 200) } as T;
    }

    const validCategories: AuditLogRecord['kategori'][] = [
      'Autentikasi',
      'Manajemen Akun',
      'Perizinan',
      'Mode Liburan',
      'Keuangan',
      'Administrasi',
    ];
    const validRoles: AuditLogRecord['aktorRole'][] = [
      'superadmin',
      'dewan_pengasuh',
      'pengurus',
      'asatidz',
      'santri',
      'wali_santri',
      'sistem',
      'anonim',
    ];
    const validStatuses: AuditLogRecord['status'][] = ['berhasil', 'ditolak', 'peringatan'];

    const parseTs = (ts: string | undefined): number => {
      if (!ts) return 0;
      const wib = parseServerWibIsoToEpochMs(ts);
      if (wib !== null) return wib;
      const parsed = Date.parse(ts);
      if (Number.isFinite(parsed)) return parsed;
      const withTz = Date.parse(`${ts}+07:00`);
      return Number.isFinite(withTz) ? withTz : 0;
    };

    const inferCategory = (aksi: string): AuditLogRecord['kategori'] => {
      const upper = aksi.toUpperCase();
      if (upper.includes('LIBURAN') || upper.includes('CHECKLIST')) return 'Mode Liburan';
      if (upper.includes('IZIN') || upper.includes('GERBANG') || upper.includes('VERIFIKASI')) {
        return 'Perizinan';
      }
      if (upper.includes('LOGIN') || upper.includes('REGISTER') || upper.includes('PASSWORD') || upper.includes('AKTIVASI')) {
        return 'Autentikasi';
      }
      if (upper.includes('AKUN') || upper.includes('PEMBANTU') || upper.includes('ADMIN')) {
        return 'Manajemen Akun';
      }
      if (upper.includes('KAS') || upper.includes('TAGIHAN') || upper.includes('SPP') || upper.includes('KEUANGAN')) {
        return 'Keuangan';
      }
      return 'Administrasi';
    };

    const mapSheetRow = (row: SheetLogRow): AuditLogRecord | null => {
      const id = (row.id || row.key || '').trim();
      if (!id) return null;
      const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
      const aksi = (row.action || 'AUDIT').trim();
      const rawKategori = typeof meta.kategori === 'string' ? meta.kategori.trim() : '';
      const kategori = validCategories.includes(rawKategori as AuditLogRecord['kategori'])
        ? (rawKategori as AuditLogRecord['kategori'])
        : inferCategory(aksi);
      const rawRole = (row.role || '').trim();
      const aktorRole = validRoles.includes(rawRole as AuditLogRecord['aktorRole'])
        ? (rawRole as AuditLogRecord['aktorRole'])
        : 'sistem';
      const rawStatus = typeof meta.status === 'string' ? meta.status.trim().toLowerCase() : '';
      const status = validStatuses.includes(rawStatus as AuditLogRecord['status'])
        ? (rawStatus as AuditLogRecord['status'])
        : 'berhasil';
      const aktorNama = (row.actor || '').trim() || 'sistem';
      const aktorId =
        typeof meta.aktorId === 'string' && meta.aktorId.trim()
          ? meta.aktorId.trim()
          : aktorNama;
      const target =
        typeof meta.target === 'string' && meta.target.trim()
          ? meta.target.trim()
          : (row.key || '').trim() || '-';
      const detail =
        typeof meta.detail === 'string' && meta.detail.trim()
          ? meta.detail.trim()
          : typeof meta.catatan === 'string' && meta.catatan.trim()
          ? `${aksi} · ${meta.catatan.trim()}`
          : aksi;
      const waktu = (row.ts || '').trim();

      return {
        id,
        waktu,
        aksi,
        kategori,
        aktorId,
        aktorNama,
        aktorRole,
        target,
        detail,
        status,
      };
    };

    const mergedById = new Map<string, AuditLogRecord>();
    for (const localEntry of localLogs) {
      if (!localEntry || !localEntry.id) continue;
      mergedById.set(localEntry.id, localEntry);
    }
    for (const row of sheetRows) {
      const mapped = mapSheetRow(row);
      if (!mapped) continue;
      const existing = mergedById.get(mapped.id);
      if (!existing) {
        mergedById.set(mapped.id, mapped);
        continue;
      }
      if (parseTs(mapped.waktu) > parseTs(existing.waktu)) {
        mergedById.set(mapped.id, mapped);
      }
    }

    const merged = Array.from(mergedById.values())
      .sort((a, b) => {
        const diff = parseTs(b.waktu) - parseTs(a.waktu);
        if (diff !== 0) return diff;
        return (b.waktu || '').localeCompare(a.waktu || '');
      })
      .slice(0, 200);

    return { data: merged } as T;
  }

  const accountIdMatch = route.match(/^\/admin\/accounts\/([^/]+)$/);
  if (method === 'PATCH' && accountIdMatch) {
    requireRole(user, ['superadmin']);
    if (!isTrueSuperadminAccount(user)) {
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak mengedit detail akun pengguna.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['users'], true);
    }
    const id = decodeURIComponent(accountIdMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (
      (userHasRole(target, 'superadmin') || target.kodeIdentitas.trim().toUpperCase() === 'SA-001') &&
      target.id !== user.id
    ) {
      throw new BackendHttpError('Akun induk Superadmin lain tidak dapat diubah.', 403);
    }

    const snapshotPatchAcc = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    if (typeof body.nama === 'string' && body.nama.trim()) {
      target.nama = cleanStr(body.nama, 120);
    }
    if (typeof body.kodeIdentitas === 'string' && body.kodeIdentitas.trim()) {
      const nextKode = cleanStr(body.kodeIdentitas, 30).toUpperCase();
      if (
        store.users.some(
          (u) => u.id !== target.id && u.kodeIdentitas.toLowerCase() === nextKode.toLowerCase()
        )
      ) {
        throw new BackendHttpError('ID Pengguna sudah digunakan oleh akun lain.', 409);
      }
      if (target.kodeIdentitas.trim().toUpperCase() !== 'SA-001') {
        target.kodeIdentitas = nextKode;
      }
    }
    if (typeof body.username === 'string' && body.username.trim()) {
      const nextUsername = cleanStr(body.username, 60).toLowerCase();
      if (
        store.users.some(
          (u) => u.id !== target.id && u.username.toLowerCase() === nextUsername
        )
      ) {
        throw new BackendHttpError('Username sudah digunakan oleh akun lain.', 409);
      }
      target.username = nextUsername;
    }
    if (typeof body.jabatan === 'string') {
      target.jabatan = cleanStr(body.jabatan, 100) || target.jabatan;
    }
    if (typeof body.unit === 'string') {
      target.unit = cleanStr(body.unit, 100) || target.unit;
    }
    const komplekRaw = cleanStr(body.komplek, 20);
    if (komplekRaw === 'Putra' || komplekRaw === 'Putri' || komplekRaw === 'Semua') {
      target.komplek = komplekRaw;
    }
    if (typeof body.isActive === 'boolean' && target.id !== user.id && !userHasRole(target, 'superadmin')) {
      target.isActive = body.isActive;
    }
    let passwordChanged = false;
    const rawNewPass = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';
    if (rawNewPass) {
      if (rawNewPass.length < 8 || rawNewPass.length > 72) {
        throw new BackendHttpError('Password baru minimal 8 karakter.', 400);
      }
      target.passwordHash = await hashPasswordBrowser(rawNewPass);
      target.isActivated = true;
      target.mustChangePassword = false;
      passwordChanged = true;
    }

    addAuditLog(store, {
      aksi: 'UBAH_AKUN_PENGGUNA',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
      detail: `Superadmin memperbarui detail akun ${target.role}${passwordChanged ? ' termasuk kata sandi baru' : ''}.`,
      status: 'berhasil',
    });

    await persistOrThrow(store, ['users', 'auditLogs'], snapshotPatchAcc, 'Memperbarui akun pengguna');
    if (passwordChanged) {
      clearFailedLoginsForUser(store, target);
    }
    if (target.isActive === false || passwordChanged) {
      revokeAllUserSessions(target.id);
    }
    return { data: toAdminAccountView(store, target) } as T;
  }

  const deleteAccountMatch = accountIdMatch;
  if (method === 'DELETE' && deleteAccountMatch) {
    requireRole(user, ['superadmin', 'pengurus', 'dewan_pengasuh']);
    const id = decodeURIComponent(deleteAccountMatch[1]);
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      throw new BackendHttpError('Akun pengguna tidak ditemukan.', 404);
    }
    if (userHasRole(target, 'superadmin') || target.kodeIdentitas.trim().toUpperCase() === 'SA-001') {
      throw new BackendHttpError('Akun induk Superadmin tidak dapat dihapus.', 403);
    }
    if (target.id === user.id) {
      throw new BackendHttpError('Anda tidak dapat menghapus akun yang sedang digunakan.', 400);
    }
    if (!isTrueSuperadminAccount(user) && hasProtectedLeadershipRole(target)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_HAPUS_AKUN',
        kategori: 'Manajemen Akun',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
        detail:
          'Penolakan RBAC: Akun non-Superadmin dilarang menghapus akun Dewan Pengasuh atau Pengurus.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin (ID SA-001) yang berhak menghapus akun Pengurus atau Dewan Pengasuh.',
        403
      );
    }

    const snapshotDelAcc = captureCollectionSnapshot(store, ['users', 'auditLogs']);
    store.users = store.users.filter((u) => u.id !== target.id);

    addAuditLog(store, {
      aksi: 'HAPUS_AKUN_PENGGUNA',
      kategori: 'Manajemen Akun',
      aktorId: user.id,
      aktorNama: `${user.nama} (${user.kodeIdentitas})`,
      aktorRole: user.role,
      target: `${target.nama} (${target.kodeIdentitas} · ${target.role})`,
      detail: `Akun pengguna dihapus oleh ${user.nama} (${user.kodeIdentitas}).`,
      status: 'peringatan',
    });

    if (isD1UsersAvailable()) {
      const delRes = await deleteD1User(target.id);
      if (!delRes.ok) {
        restoreCollectionSnapshot(store, snapshotDelAcc);
        throw new BackendHttpError(
          `Gagal menghapus akun dari tabel users Cloudflare D1: ${delRes.error || 'Ditolak server.'}`,
          502
        );
      }
    }
    writeStateToLocalStorage(store);
    await persistChanges(store, ['auditLogs']);
    revokeAllUserSessions(target.id);
    return { ok: true } as T;
  }

  if (method === 'POST' && route === '/admin/change-own-password') {
    const userRecord = store.users.find((u) => u.id === user.id);
    if (!userRecord) {
      throw new BackendHttpError('Akun tidak ditemukan.', 404);
    }
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';

    const effectiveHash = getEffectivePasscodeHash(store, userRecord);
    if (!effectiveHash || !(await verifyPasswordBrowser(currentPassword, effectiveHash))) {
      throw new BackendHttpError('Password saat ini tidak sesuai.', 401);
    }
    if (newPassword.length < 8 || newPassword.length > 72) {
      throw new BackendHttpError('Password baru minimal 8 karakter.', 400);
    }

    const prevHash = userRecord.passwordHash;
    const prevMustChange = userRecord.mustChangePassword;
    const prevClaimed = store.claimedPasscodeHash;

    const isSaAccount = userRecord.role === 'superadmin' || userRecord.kodeIdentitas === 'SA-001';
    userRecord.passwordHash = await hashPasswordBrowser(newPassword);
    userRecord.mustChangePassword = false;
    if (isSaAccount) {
      store.claimedPasscodeHash = userRecord.passwordHash;
    }

    addAuditLog(store, {
      aksi: 'UBAH_PASSWORD_PRIBADI',
      kategori: 'Autentikasi',
      aktorId: userRecord.id,
      aktorNama: userRecord.nama,
      aktorRole: userRecord.role,
      target: userRecord.kodeIdentitas,
      detail: 'Pengguna memperbarui kata sandi pribadinya.',
      status: 'berhasil',
    });

    if (isD1UsersAvailable()) {
      const uRes = await patchD1User(
        userRecord.id,
        { passwordHash: userRecord.passwordHash, mustChangePassword: false },
        userRecord,
        buildSantriNisMap(store)
      );
      if (!uRes.ok) {
        userRecord.passwordHash = prevHash;
        userRecord.mustChangePassword = prevMustChange;
        store.claimedPasscodeHash = prevClaimed;
        writeStateToLocalStorage(store);
        throw new BackendHttpError(
          `Gagal menyinkronkan kata sandi baru ke tabel users Cloudflare D1: ${uRes.error || 'Upsert ditolak.'}`,
          502
        );
      }
    }

    const keysToSync = isSaAccount ? ['system_meta', 'auditLogs'] : ['auditLogs'];
    const syncRes = await persistChanges(store, keysToSync);
    if (isD1ProxyConfigured() && !syncRes.ok) {
      userRecord.passwordHash = prevHash;
      userRecord.mustChangePassword = prevMustChange;
      store.claimedPasscodeHash = prevClaimed;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal menyinkronkan system_meta ke Cloudflare D1: ${syncRes.error || 'Upsert ditolak.'}`,
        502
      );
    }
    return { ok: true } as T;
  }

  // -------------------------------------------------------------------------
  // MASTER SDM PESANTREN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/admin/sdm') {
    requireRole(user, ['superadmin', 'dewan_pengasuh', 'pengurus']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users'], false);
    }
    const list = getEnrichedStaffList(store);
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/admin/sdm') {
    requireRole(user, ['superadmin', 'pengurus']);
    const isSuperadmin = isTrueSuperadminAccount(user);
    const isPembantu = !isSuperadmin && isAdminPembantuActor(user);
    if (!isSuperadmin && !isPembantu) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_TAMBAH_SDM',
        kategori: 'Administrasi',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: cleanStr(body.nama, 120) || '-',
        detail:
          'Penolakan RBAC: Hanya Superadmin atau Admin Pembantu yang berwenang menambah data SDM.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin atau Admin Pembantu yang ditunjuk yang berhak menambahkan data SDM.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users', 'daerahAsrama'], true);
    }
    const nama = cleanStr(body.nama, 120);
    const nipRaw = cleanStr(body.nip, 40).toUpperCase();
    const ranahList = extractValidStaffRanahList(body.ranahList ?? body.roles ?? body.ranah ?? body.role);
    const jabatan = cleanStr(body.jabatan, 100);
    const bidang = cleanStr(body.bidang, 100);
    const bidangPengurus = cleanStr(body.bidangPengurus, 100);
    const pengurusTasks = ranahList.includes('pengurus')
      ? extractValidPengurusTasks(body.pengurusTasks)
      : [];
    const kelasDiampu = cleanStr(body.kelasDiampu, 140);
    const komplekRaw = cleanStr(body.komplek, 60);
    const komplekBinaanRaw = cleanStr(body.komplekBinaan, 100);
    const jkRaw = cleanStr(body.jenisKelamin, 20);

    if (isPembantu) {
      if (ranahList.includes('dewan_pengasuh')) {
        addAuditLog(store, {
          aksi: 'AKSES_DITOLAK_TAMBAH_SDM',
          kategori: 'Administrasi',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${nama || '-'} (${ranahList.join(', ')})`,
          detail:
            'Penolakan RBAC: Admin Pembantu tidak berwenang menambahkan Dewan Pengasuh (hanya Pengurus Putri & Asatidz Putri).',
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']).catch(() => undefined);
        throw new BackendHttpError(
          'Akses ditolak: Admin Pembantu tidak berwenang menambahkan ranah Dewan Pengasuh.',
          403
        );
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
        addAuditLog(store, {
          aksi: 'AKSES_DITOLAK_TAMBAH_SDM',
          kategori: 'Administrasi',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${nama || '-'} (${komplekBinaanRaw || komplekRaw || jkRaw || 'Putra'})`,
          detail:
            'Penolakan RBAC: Admin Pembantu hanya berwenang menambahkan SDM Putri (dilarang menambahkan Pengurus Putra maupun Ustadz Putra).',
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']).catch(() => undefined);
        throw new BackendHttpError(
          'Akses ditolak: Admin Pembantu hanya berwenang menambahkan SDM Putri (Pengurus Putri & Ustadzah). Penambahan SDM Putra dilarang.',
          403
        );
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
      throw new BackendHttpError('Nama lengkap dan minimal 1 ranah SDM wajib diisi.', 400);
    }

    const primaryRanah = ranahList[0];
    const prefix =
      primaryRanah === 'dewan_pengasuh' ? 'DP' : primaryRanah === 'asatidz' ? 'AS' : 'PG';
    const nip = nipRaw || `${prefix}-${String(store.staff.length + 101).padStart(3, '0')}`;

    if (store.staff.some((s) => s.nip.toLowerCase() === nip.toLowerCase())) {
      throw new BackendHttpError(
        `Kode / NIP ${nip} sudah terdaftar di Master SDM Pesantren.`,
        409
      );
    }

    const kategori: StaffRecord['kategori'] =
      primaryRanah === 'dewan_pengasuh'
        ? 'pengasuh'
        : primaryRanah === 'asatidz'
        ? 'asatidz'
        : 'pengurus';

    const prevStaffSnapshot = store.staff.map((s) => ({ ...s }));
    const prevAuditSnapshot = [...store.auditLogs];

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
    const actorLabel = isPembantu ? `Admin Pembantu (${user.nama})` : 'Superadmin';
    addAuditLog(store, {
      aksi: 'TAMBAH_MASTER_SDM',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.nama} (${created.nip} · ${ranahList.join(', ')})`,
      detail: `${actorLabel} mendaftarkan data induk SDM baru pada ranah ${ranahList.join(', ')} (${
        komplekBinaan ? `${komplek} · ${komplekBinaan}` : komplek
      }).`,
      status: 'berhasil',
    });

    const syncRes = await persistChanges(store, ['staff', 'auditLogs']);
    if (isSupabaseConfigured() && !syncRes.ok) {
      store.staff = prevStaffSnapshot;
      store.auditLogs = prevAuditSnapshot;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal menyimpan SDM "${created.nama}" ke Cloudflare D1${
          syncRes.error ? ` (${syncRes.error})` : ''
        }. Silakan periksa koneksi atau izin tabel D1.`,
        502
      );
    }
    const enriched = getEnrichedStaffList(store).find((s) => s.id === created.id) ?? created;
    return { data: enriched } as T;
  }

  const sdmIdMatch = route.match(/^\/admin\/sdm\/([^/]+)$/);
  if (method === 'PATCH' && sdmIdMatch) {
    requireRole(user, ['superadmin', 'pengurus']);
    const isSuperadmin = isTrueSuperadminAccount(user);
    const isPembantu = !isSuperadmin && isAdminPembantuActor(user);
    if (!isSuperadmin && !isPembantu) {
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin atau Admin Pembantu yang ditunjuk yang berhak mengubah data SDM.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users', 'daerahAsrama'], true);
    }
    const id = decodeURIComponent(sdmIdMatch[1]);
    const target = store.staff.find((s) => s.id === id);
    if (!target) {
      throw new BackendHttpError('Data SDM tidak ditemukan.', 404);
    }
    const targetRanahList = getStaffRanahList(target);
    const targetIsPutri =
      resolveStaffGolongan(target) === 'Putri' ||
      target.komplek === 'Putri' ||
      target.jenisKelamin === 'Putri';
    if (isPembantu && (targetRanahList.includes('dewan_pengasuh') || !targetIsPutri)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_UBAH_SDM',
        kategori: 'Administrasi',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${target.nama} (${target.nip})`,
        detail:
          'Penolakan RBAC: Admin Pembantu hanya berwenang mengelola data SDM Putri (Pengurus Putri & Ustadzah) dan tidak dapat mengakses data Putra maupun Dewan Pengasuh.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Admin Pembantu hanya berwenang mengelola data SDM Putri (Pengurus Putri & Ustadzah).',
        403
      );
    }

    const komplekRaw = cleanStr(body.komplek, 60);
    const komplekBinaanRaw = cleanStr(body.komplekBinaan, 100);
    const jkRaw = cleanStr(body.jenisKelamin, 20);

    if (isPembantu) {
      const targetIsOwnAccount =
        target.linkedUserId === user.id ||
        target.nip.trim().toLowerCase() === user.kodeIdentitas.trim().toLowerCase();

      if (
        body.ranahList !== undefined ||
        body.roles !== undefined ||
        body.ranah !== undefined ||
        body.role !== undefined
      ) {
        const checkRanahList = extractValidStaffRanahList(
          body.ranahList ?? body.roles ?? body.ranah ?? body.role
        );
        if (checkRanahList.includes('dewan_pengasuh')) {
          addAuditLog(store, {
            aksi: 'AKSES_DITOLAK_UBAH_SDM',
            kategori: 'Administrasi',
            aktorId: user.id,
            aktorNama: `${user.nama} (${user.kodeIdentitas})`,
            aktorRole: user.role,
            target: `${target.nama} (${target.nip})`,
            detail:
              'Penolakan RBAC: Admin Pembantu tidak berwenang mengubah ranah SDM menjadi Dewan Pengasuh.',
            status: 'ditolak',
          });
          await persistChanges(store, ['auditLogs']).catch(() => undefined);
          throw new BackendHttpError(
            'Akses ditolak: Admin Pembantu tidak berwenang mengubah ranah menjadi Dewan Pengasuh.',
            403
          );
        }
        if (
          targetIsOwnAccount &&
          (checkRanahList.length !== targetRanahList.length ||
            checkRanahList.some((r, idx) => r !== targetRanahList[idx]))
        ) {
          addAuditLog(store, {
            aksi: 'AKSES_DITOLAK_UBAH_SDM',
            kategori: 'Administrasi',
            aktorId: user.id,
            aktorNama: `${user.nama} (${user.kodeIdentitas})`,
            aktorRole: user.role,
            target: `${target.nama} (${target.nip})`,
            detail:
              'Penolakan RBAC: Admin Pembantu tidak berwenang mengubah ranah portal akunnya sendiri.',
            status: 'ditolak',
          });
          await persistChanges(store, ['auditLogs']).catch(() => undefined);
          throw new BackendHttpError(
            'Akses ditolak: Admin Pembantu tidak dapat mengubah ranah portal akunnya sendiri.',
            403
          );
        }
      }

      if (targetIsOwnAccount && body.pengurusTasks !== undefined) {
        const existingTasks = extractValidPengurusTasks(target.pengurusTasks);
        const requestedTasks = extractValidPengurusTasks(body.pengurusTasks);
        if (
          requestedTasks.length !== existingTasks.length ||
          requestedTasks.some((t, idx) => t !== existingTasks[idx])
        ) {
          addAuditLog(store, {
            aksi: 'AKSES_DITOLAK_UBAH_SDM',
            kategori: 'Administrasi',
            aktorId: user.id,
            aktorNama: `${user.nama} (${user.kodeIdentitas})`,
            aktorRole: user.role,
            target: `${target.nama} (${target.nip})`,
            detail:
              'Penolakan RBAC: Admin Pembantu tidak berwenang mengubah wewenang tugas Pengurus pada akunnya sendiri.',
            status: 'ditolak',
          });
          await persistChanges(store, ['auditLogs']).catch(() => undefined);
          throw new BackendHttpError(
            'Akses ditolak: Admin Pembantu tidak dapat mengubah wewenang tugas pada akunnya sendiri.',
            403
          );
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
        addAuditLog(store, {
          aksi: 'AKSES_DITOLAK_UBAH_SDM',
          kategori: 'Administrasi',
          aktorId: user.id,
          aktorNama: `${user.nama} (${user.kodeIdentitas})`,
          aktorRole: user.role,
          target: `${target.nama} (${komplekBinaanRaw || komplekRaw || jkRaw || 'Putra'})`,
          detail:
            'Penolakan RBAC: Admin Pembantu dilarang mengubah golongan atau komplek SDM menjadi Putra / non-Putri.',
          status: 'ditolak',
        });
        await persistChanges(store, ['auditLogs']).catch(() => undefined);
        throw new BackendHttpError(
          'Akses ditolak: Admin Pembantu hanya berwenang mengelola SDM Putri (Komplek Putra dilarang).',
          403
        );
      }
    }

    const prevStaffSnapshot = store.staff.map((s) => ({ ...s }));
    const prevUsersSnapshot = store.users.map((u) => ({ ...u }));
    const prevAuditSnapshot = [...store.auditLogs];

    if (typeof body.nama === 'string' && body.nama.trim()) {
      target.nama = cleanStr(body.nama, 120);
    }
    if (typeof body.nip === 'string' && body.nip.trim()) {
      const nextNip = cleanStr(body.nip, 40).toUpperCase();
      if (
        store.staff.some((s) => s.id !== target.id && s.nip.toLowerCase() === nextNip.toLowerCase())
      ) {
        throw new BackendHttpError(`Kode / NIP ${nextNip} sudah digunakan SDM lain.`, 409);
      }
      target.nip = nextNip;
    }
    if (
      body.ranahList !== undefined ||
      body.roles !== undefined ||
      body.ranah !== undefined ||
      body.role !== undefined
    ) {
      const nextRanahList = extractValidStaffRanahList(
        body.ranahList ?? body.roles ?? body.ranah ?? body.role
      );
      if (nextRanahList.length === 0) {
        throw new BackendHttpError('Minimal 1 ranah portal wajib dipilih.', 400);
      }
      if (isPembantu && nextRanahList.includes('dewan_pengasuh')) {
        throw new BackendHttpError(
          'Akses ditolak: Admin Pembantu tidak berwenang mengubah ranah menjadi Dewan Pengasuh.',
          403
        );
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
    if (typeof body.jabatan === 'string' && body.jabatan.trim()) {
      target.jabatan = cleanStr(body.jabatan, 100);
    }
    if (typeof body.bidang === 'string' && body.bidang.trim()) {
      target.bidang = cleanStr(body.bidang, 100);
    }
    if (typeof body.bidangPengurus === 'string') {
      target.bidangPengurus = getStaffRanahList(target).includes('pengurus')
        ? cleanStr(body.bidangPengurus, 100) || undefined
        : undefined;
    }
    if (body.pengurusTasks !== undefined) {
      const nextTasks = getStaffRanahList(target).includes('pengurus')
        ? extractValidPengurusTasks(body.pengurusTasks)
        : [];
      target.pengurusTasks = nextTasks.length > 0 ? nextTasks : undefined;
    }
    if (typeof body.kelasDiampu === 'string') {
      target.kelasDiampu = getStaffRanahList(target).includes('asatidz')
        ? cleanStr(body.kelasDiampu, 140) || undefined
        : undefined;
    }
    const statusHad = cleanStr(body.statusKehadiran, 20);
    if (statusHad === 'hadir' || statusHad === 'tugas_luar' || statusHad === 'izin') {
      target.statusKehadiran = statusHad;
    }
    if (isPembantu) {
      target.komplek = 'Putri';
      target.jenisKelamin = 'Putri';
      if (body.komplekBinaan !== undefined) {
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
      if (body.komplekBinaan !== undefined) {
        target.komplekBinaan =
          komplekBinaanRaw &&
          komplekBinaanRaw.toLowerCase() !== 'semua' &&
          komplekBinaanRaw.toLowerCase() !== 'putri' &&
          komplekBinaanRaw.toLowerCase() !== 'putra'
            ? komplekBinaanRaw
            : undefined;
      }
    }

    const dirty = ['staff', 'auditLogs'];
    const normalizeId = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '');
    const linked =
      (target.linkedUserId ? store.users.find((u) => u.id === target.linkedUserId) : undefined) ??
      store.users.find(
        (u) =>
          getUserRoles(u).some(
            (r) => r === 'dewan_pengasuh' || r === 'pengurus' || r === 'asatidz'
          ) && normalizeId(u.kodeIdentitas) === normalizeId(target.nip)
      );
    if (linked) {
      if (
        !isPembantu ||
        (!userHasRole(linked, 'superadmin') && !userHasRole(linked, 'dewan_pengasuh'))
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
        dirty.push('users');
      }
    }

    addAuditLog(store, {
      aksi: 'UBAH_MASTER_SDM',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (${target.nip})`,
      detail: `${
        isPembantu ? `Admin Pembantu (${user.nama})` : 'Superadmin'
      } memperbarui data Master SDM Pesantren (ranah: ${getStaffRanahList(target).join(', ')} · komplek: ${
        target.komplekBinaan ? `${target.komplek || 'Putri'} · ${target.komplekBinaan}` : target.komplek || 'Semua'
      }).`,
      status: 'berhasil',
    });

    const syncRes = await persistChanges(store, dirty);
    if (isSupabaseConfigured() && !syncRes.ok) {
      store.staff = prevStaffSnapshot;
      store.users = prevUsersSnapshot;
      store.auditLogs = prevAuditSnapshot;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal memperbarui data SDM di Cloudflare D1${
          syncRes.error ? ` (${syncRes.error})` : ''
        }. Silakan coba lagi.`,
        502
      );
    }
    const enriched = getEnrichedStaffList(store).find((s) => s.id === target.id) ?? target;
    return { data: enriched } as T;
  }

  if (method === 'DELETE' && sdmIdMatch) {
    requireRole(user, ['superadmin', 'pengurus']);
    const isSuperadmin = isTrueSuperadminAccount(user);
    const isPembantu = !isSuperadmin && isAdminPembantuActor(user);
    if (!isSuperadmin && !isPembantu) {
      throw new BackendHttpError(
        'Akses ditolak: Hanya Superadmin atau Admin Pembantu yang ditunjuk yang berhak menghapus data SDM.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['staff', 'users'], true);
    }
    const id = decodeURIComponent(sdmIdMatch[1]);
    const idx = store.staff.findIndex((s) => s.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data SDM tidak ditemukan.', 404);
    }
    const targetItem = store.staff[idx];
    const targetRanahList = getStaffRanahList(targetItem);
    const targetIsPutri =
      resolveStaffGolongan(targetItem) === 'Putri' ||
      targetItem.komplek === 'Putri' ||
      targetItem.jenisKelamin === 'Putri';
    const targetIsOwnAccount =
      targetItem.linkedUserId === user.id ||
      targetItem.nip.trim().toLowerCase() === user.kodeIdentitas.trim().toLowerCase();
    if (
      isPembantu &&
      (targetRanahList.includes('dewan_pengasuh') || !targetIsPutri || targetIsOwnAccount)
    ) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_HAPUS_SDM',
        kategori: 'Administrasi',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: `${targetItem.nama} (${targetItem.nip})`,
        detail: targetIsOwnAccount
          ? 'Penolakan RBAC: Admin Pembantu tidak dapat menghapus data SDM miliknya sendiri.'
          : 'Penolakan RBAC: Admin Pembantu hanya berwenang menghapus data SDM Putri (Pengurus Putri & Ustadzah) dan dilarang menghapus data Putra atau Dewan Pengasuh.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        targetIsOwnAccount
          ? 'Akses ditolak: Anda tidak dapat menghapus data SDM akun aktif Anda sendiri.'
          : 'Akses ditolak: Admin Pembantu hanya berwenang menghapus data SDM Putri (Pengurus Putri & Ustadzah).',
        403
      );
    }
    const prevStaffSnapshot = store.staff.map((s) => ({ ...s }));
    const prevAuditSnapshot = [...store.auditLogs];
    const [removed] = store.staff.splice(idx, 1);
    addAuditLog(store, {
      aksi: 'HAPUS_MASTER_SDM',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.nama} (${removed.nip})`,
      detail: `${
        isPembantu ? `Admin Pembantu (${user.nama})` : 'Superadmin'
      } menghapus entri dari Master SDM Pesantren.`,
      status: 'peringatan',
    });
    const syncRes = await persistChanges(store, ['staff', 'auditLogs']);
    if (isSupabaseConfigured() && !syncRes.ok) {
      store.staff = prevStaffSnapshot;
      store.auditLogs = prevAuditSnapshot;
      writeStateToLocalStorage(store);
      throw new BackendHttpError(
        `Gagal menghapus data SDM di Cloudflare D1${
          syncRes.error ? ` (${syncRes.error})` : ''
        }. Silakan coba lagi.`,
        502
      );
    }
    return { deleted: removed } as T;
  }

  return HANDLER_NOT_MATCHED;
}

const PROTECTED_AUTH_ROUTES = new Set([
  '/auth/logout',
  '/auth/me',
  '/wali/children',
  '/account/profile/photo',
  '/account/profile/kitab',
  '/staff',
  '/admin/accounts',
  '/admin/accounts/recover-missing-santri',
  '/admin/audit-logs',
  '/admin/change-own-password',
  '/admin/sdm',
]);

function isProtectedAuthRoute(route: string): boolean {
  if (PROTECTED_AUTH_ROUTES.has(route)) return true;
  if (route.startsWith('/admin/accounts/')) return true;
  if (route.startsWith('/admin/sdm/')) return true;
  return false;
}

export async function handleAuthRoutes<T>(
  ctx: AuthUnifiedRouteContext
): Promise<T | typeof HANDLER_NOT_MATCHED> {
  const publicResult = await handleAuthPublicRoutes<T>(ctx);
  if (publicResult !== HANDLER_NOT_MATCHED) {
    return publicResult;
  }

  if (!isProtectedAuthRoute(ctx.route)) {
    return HANDLER_NOT_MATCHED;
  }

  const user = ctx.user ?? requireAuth(ctx.store, ctx.token);
  return handleAuthProtectedRoutes<T>({
    ...ctx,
    user,
  });
}
