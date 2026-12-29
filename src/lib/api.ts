import { getUserRoles, type PengurusTask, type UserAccount, type UserRole } from '../shared/types';
import {
  BackendHttpError,
  clearLocalPortalStore,
  dispatchPortalRequest,
  setActivePortalStoreOwner,
  syncPortalCollectionsFromSupabase,
} from './portalBackend';
import { clearPortalSwrCache, notifyPortalDataMutated } from './portalSwrCache';

export const PERSISTED_SESSION_STORAGE_KEY = 'alhikam_auth_session_v1';

export interface PersistedPortalSession {
  token: string;
  user: UserAccount;
  role: UserRole;
  portal: UserRole;
  loginAt: string;
}

export function getPersistedSession(): PersistedPortalSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PERSISTED_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPortalSession>;
    if (
      !parsed ||
      typeof parsed.token !== 'string' ||
      !parsed.token.trim() ||
      !parsed.user ||
      typeof parsed.user.id !== 'string' ||
      typeof parsed.user.role !== 'string'
    ) {
      return null;
    }
    const allowedRoles = getUserRoles(parsed.user);
    const defaultPortal = allowedRoles[0] ?? parsed.user.role;
    const portal =
      typeof parsed.portal === 'string' &&
      (parsed.user.role === 'superadmin' || allowedRoles.includes(parsed.portal as UserRole))
        ? (parsed.portal as UserRole)
        : defaultPortal;
    return {
      token: parsed.token,
      user: parsed.user,
      role: parsed.role ?? parsed.user.role,
      portal,
      loginAt: typeof parsed.loginAt === 'string' ? parsed.loginAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function savePersistedSession(session: PersistedPortalSession): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PERSISTED_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

export function updatePersistedSessionPortal(portal: UserRole, updatedUser?: UserAccount): void {
  const existing = getPersistedSession();
  if (!existing) return;
  const nextUser = updatedUser ?? existing.user;
  savePersistedSession({
    ...existing,
    user: nextUser,
    role: nextUser.role,
    portal,
  });
}

export function clearPersistedSession(): void {
  clearPortalSwrCache();
  // clearLocalPortalStore() menyimpan & mempertahankan cache modeLiburan terakhir
  // agar login ulang tidak langsung mengunci status ke aktif: false sebelum cek D1.
  clearLocalPortalStore();
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PERSISTED_SESSION_STORAGE_KEY);
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

let authToken: string | null =
  typeof window !== 'undefined' ? getPersistedSession()?.token ?? null : null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export class ApiError extends Error {
  public status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: Record<string, unknown>;
  } = {}
): Promise<T> {
  const method = options.method ?? 'GET';
  try {
    const res = await dispatchPortalRequest<T>(path, {
      method,
      body: options.body,
      token: authToken,
    });
    if (method !== 'GET' && !path.startsWith('/api/auth/')) {
      notifyPortalDataMutated();
    }
    return res;
  } catch (err) {
    if (err instanceof BackendHttpError) {
      throw new ApiError(err.message, err.status);
    }
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Terjadi kesalahan saat memproses permintaan.';
    throw new ApiError(message, 500);
  }
}

export async function loginStaf(identifier: string, password: string) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/login', {
    method: 'POST',
    body: { ranah: 'staf', identifier, password },
  });
  setAuthToken(res.token);
  setActivePortalStoreOwner(res.user.id);
  const initialPortal = getUserRoles(res.user)[0] ?? res.user.role;
  savePersistedSession({
    token: res.token,
    user: res.user,
    role: res.user.role,
    portal: initialPortal,
    loginAt: new Date().toISOString(),
  });
  return res.user;
}

export async function loginSantri(usernameOrNis: string, password: string) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/login/santri', {
    method: 'POST',
    body: {
      identifier: usernameOrNis,
      username: usernameOrNis,
      nis: usernameOrNis,
      password,
    },
  });
  setAuthToken(res.token);
  setActivePortalStoreOwner(res.user.id);
  savePersistedSession({
    token: res.token,
    user: res.user,
    role: res.user.role,
    portal: res.user.role,
    loginAt: new Date().toISOString(),
  });
  return res.user;
}

export interface SantriOnboardingOptionsResponse {
  daerah: Array<{
    id: string;
    namaDaerah: string;
    komplek: string;
  }>;
  kamar: Array<{
    id: string;
    daerahId: string;
    namaKamar: string;
  }>;
  santri: Array<{
    id: string;
    nama: string;
    asrama: string;
    kamar: string;
    daerahId: string;
    kamarId: string;
    jenjang: string;
  }>;
}

export interface SantriOnboardingVerifyResponse {
  ok: boolean;
  santri: {
    id: string;
    nama: string;
    asrama: string;
    kamar: string;
    jenjang: string;
    namaKelas: string;
  };
  suggestedUsername: string;
}

export async function fetchSantriOnboardingOptions() {
  return apiRequest<SantriOnboardingOptionsResponse>('/api/auth/santri-onboarding/options');
}

export async function verifySantriOnboarding(santriId: string, nis: string) {
  return apiRequest<SantriOnboardingVerifyResponse>('/api/auth/santri-onboarding/verify', {
    method: 'POST',
    body: { santriId, nis },
  });
}

export async function completeSantriOnboarding(
  santriId: string,
  nis: string,
  passwordBaru: string
) {
  const res = await apiRequest<{ token: string; user: UserAccount }>(
    '/api/auth/santri-onboarding/complete',
    {
      method: 'POST',
      body: { santriId, nis, passwordBaru },
    }
  );
  setAuthToken(res.token);
  setActivePortalStoreOwner(res.user.id);
  savePersistedSession({
    token: res.token,
    user: res.user,
    role: res.user.role,
    portal: res.user.role,
    loginAt: new Date().toISOString(),
  });
  return res.user;
}

export async function updateMySantriPhoto(fotoUrl: string) {
  return apiRequest<{
    data: import('../shared/types').SantriRecord;
    queued?: boolean;
    message?: string;
  }>('/api/santri/me/photo', {
    method: 'PATCH',
    body: { fotoUrl },
  });
}

export async function fetchNextSantriNis() {
  return apiRequest<{ nextNis: string }>('/api/santri/next-nis');
}

export async function updateMySantriBiodata(payload: Record<string, unknown>) {
  return apiRequest<{ data: import('../shared/types').SantriRecord }>('/api/santri/me/biodata', {
    method: 'PATCH',
    body: payload,
  });
}

export async function updateMyAccountPhoto(fotoUrl: string) {
  return apiRequest<{ user: UserAccount; queued?: boolean; message?: string }>(
    '/api/account/profile/photo',
    {
      method: 'PATCH',
      body: { fotoUrl },
    }
  );
}

export async function updateMyKitabDiampu(kitabDiampuIds: string[]) {
  return apiRequest<{ user: UserAccount }>('/api/account/profile/kitab', {
    method: 'PATCH',
    body: { kitabDiampuIds },
  });
}

export async function changeOwnPassword(currentPassword: string, newPassword: string) {
  return apiRequest<{ ok: boolean }>('/api/admin/change-own-password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  });
}

export async function enrollMySantriFace(payload: {
  faceDescriptor: number[];
  faceThumbnail: string;
}) {
  return apiRequest<{ data: import('../shared/types').SantriRecord }>('/api/santri/me/face', {
    method: 'PATCH',
    body: payload,
  });
}

export async function enrollSantriFaceByStaff(
  santriId: string,
  payload: { faceDescriptor: number[]; faceThumbnail: string }
) {
  return apiRequest<{ ok?: boolean; data: import('../shared/types').SantriRecord }>(
    `/api/santri/${encodeURIComponent(santriId)}/face`,
    {
      method: 'PATCH',
      body: payload,
    }
  );
}

export async function deleteSantriFaceByStaff(santriId: string) {
  return apiRequest<{ ok?: boolean; data: import('../shared/types').SantriRecord }>(
    `/api/santri/${encodeURIComponent(santriId)}/face`,
    {
      method: 'DELETE',
    }
  );
}

export async function loginWali(identifier: string, password: string) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/login/wali', {
    method: 'POST',
    body: { identifier, password },
  });
  setAuthToken(res.token);
  savePersistedSession({
    token: res.token,
    user: res.user,
    role: res.user.role,
    portal: res.user.role,
    loginAt: new Date().toISOString(),
  });
  return res.user;
}

export interface WaliNisLookupResponse {
  found: boolean;
  reason?: 'pendaftar_baru';
  santri?: {
    nis: string;
    nama: string;
    namaKelas: string;
    asrama: string;
    kamar: string;
    kelasAsrama: string;
  };
}

export async function lookupSantriByNisForWali(nis: string) {
  return apiRequest<WaliNisLookupResponse>(
    `/api/auth/wali-onboarding/lookup-nis?nis=${encodeURIComponent(nis.trim())}`
  );
}

export async function apiRegisterWali(payload: {
  nis: string;
  namaSantri: string;
  namaWali: string;
  noWaWali?: string;
  password: string;
  hubunganWali?: 'Ayah' | 'Ibu' | 'Wali';
  children?: Array<{ nis: string; namaSantri: string }>;
}) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/register-wali', {
    method: 'POST',
    body: payload,
  });
  setAuthToken(res.token);
  savePersistedSession({
    token: res.token,
    user: res.user,
    role: res.user.role,
    portal: res.user.role,
    loginAt: new Date().toISOString(),
  });
  return res.user;
}

export async function apiAddWaliChild(payload: {
  nis: string;
  namaSantri: string;
}) {
  const res = await apiRequest<{
    user: UserAccount;
    santri: {
      id: string;
      nis: string;
      nama: string;
      namaKelas?: string;
      asrama?: string;
      kamar?: string;
    };
  }>('/api/wali/children', {
    method: 'POST',
    body: payload,
  });
  const existing = getPersistedSession();
  if (existing && res.user) {
    savePersistedSession({
      ...existing,
      user: res.user,
      role: res.user.role,
    });
  }
  return res;
}

export async function activateAccount(
  payload:
    | {
        jenis: 'santri';
        namaLengkap: string;
        nis: string;
        kodeAktivasi: string;
        passwordBaru: string;
      }
    | {
        jenis: 'wali_santri';
        namaWali: string;
        namaAnak: string;
        nisAnak: string;
        kodeAktivasi: string;
        passwordBaru: string;
      }
) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/activate', {
    method: 'POST',
    body: payload,
  });
  setAuthToken(res.token);
  savePersistedSession({
    token: res.token,
    user: res.user,
    role: res.user.role,
    portal: res.user.role,
    loginAt: new Date().toISOString(),
  });
  return res.user;
}

export interface ForgotPasswordRequestResponse {
  ok: boolean;
  status: 'pending' | 'approved' | 'submitted';
  message: string;
  cooldownSeconds?: number;
  auditWarning?: string;
}

export interface ForgotPasswordStatusResponse {
  status: 'none' | 'pending' | 'approved' | 'expired' | 'rejected';
  approvedExpiresAt?: string | null;
  requiresApprovalCode: boolean;
  message: string;
}

export async function requestForgotPassword(payload: {
  role: 'santri' | 'wali_santri';
  nis: string;
  identifier?: string;
}) {
  return apiRequest<ForgotPasswordRequestResponse>('/api/auth/forgot-password/request', {
    method: 'POST',
    body: payload,
  });
}

export async function checkForgotPasswordStatus(payload: {
  role: 'santri' | 'wali_santri';
  nis: string;
  identifier?: string;
}) {
  return apiRequest<ForgotPasswordStatusResponse>('/api/auth/forgot-password/status', {
    method: 'POST',
    body: payload,
  });
}

export async function completeForgotPassword(payload: {
  role: 'santri' | 'wali_santri';
  nis: string;
  identifier?: string;
  kodePersetujuan: string;
  passwordBaru: string;
}) {
  const res = await apiRequest<{ token: string; user: UserAccount; auditWarning?: string }>(
    '/api/auth/forgot-password/complete',
    {
      method: 'POST',
      body: payload,
    }
  );
  setAuthToken(res.token);
  setActivePortalStoreOwner(res.user.id);
  savePersistedSession({
    token: res.token,
    user: res.user,
    role: res.user.role,
    portal: res.user.role,
    loginAt: new Date().toISOString(),
  });
  return res;
}

export interface StaffOnboardingOptionItem {
  id: string;
  nip: string;
  nama: string;
  ranah: 'dewan_pengasuh' | 'pengurus' | 'asatidz';
  ranahList?: ('dewan_pengasuh' | 'pengurus' | 'asatidz')[];
  role?: string;
  roles?: string[];
  jabatan: string;
  bidang: string;
  bidangPengurus: string;
  pengurusTasks?: PengurusTask[];
}

export interface StaffOnboardingOptionsResponse {
  staf: StaffOnboardingOptionItem[];
  bidangOptions: string[];
}

export interface StaffOnboardingPreviewResponse {
  ok: boolean;
  staff: StaffOnboardingOptionItem;
  suggestedUsername: string;
}

export async function fetchStaffOnboardingOptions(forceRefresh = false) {
  const path = forceRefresh
    ? '/api/auth/staff-onboarding/options?refresh=1'
    : '/api/auth/staff-onboarding/options';
  return apiRequest<StaffOnboardingOptionsResponse>(path);
}

export async function previewStaffOnboarding(
  staffId: string,
  ranah: 'dewan_pengasuh' | 'pengurus' | 'asatidz'
) {
  return apiRequest<StaffOnboardingPreviewResponse>('/api/auth/staff-onboarding/preview', {
    method: 'POST',
    body: { staffId, ranah },
  });
}

export async function completeStaffOnboarding(payload: {
  staffId: string;
  ranah: 'dewan_pengasuh' | 'pengurus' | 'asatidz';
  bidangPengurus?: string;
  passwordBaru: string;
}) {
  const res = await apiRequest<{ token: string; user: UserAccount }>(
    '/api/auth/staff-onboarding/complete',
    {
      method: 'POST',
      body: payload,
    }
  );
  setAuthToken(res.token);
  setActivePortalStoreOwner(res.user.id);
  const initialPortal = getUserRoles(res.user)[0] ?? res.user.role;
  savePersistedSession({
    token: res.token,
    user: res.user,
    role: res.user.role,
    portal: initialPortal,
    loginAt: new Date().toISOString(),
  });
  return res.user;
}

export async function logoutSession() {
  clearPortalSwrCache();
  // clearLocalPortalStore() mempertahankan cache modeLiburan terakhir lintas logout
  // tanpa mengubah alur sesi/logout tablet SA-001 yang sudah berjalan.
  if (!authToken) {
    setAuthToken(null);
    clearLocalPortalStore();
    return;
  }
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch {
    // Sesi mungkin sudah berakhir atau dicabut di server; tetap bersihkan token lokal
  } finally {
    setAuthToken(null);
    clearLocalPortalStore();
  }
}

export async function syncAllCollections(force = true) {
  return syncPortalCollectionsFromSupabase(force);
}
