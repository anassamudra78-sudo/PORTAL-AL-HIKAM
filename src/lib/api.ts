import type { PengurusTask, UserAccount } from '../shared/types';
import {
  BackendHttpError,
  dispatchPortalRequest,
  syncPortalCollectionsFromSupabase,
} from './portalBackend';

// Session token is strictly stored in volatile JS memory (never localStorage/sessionStorage)
let authToken: string | null = null;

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
  try {
    return await dispatchPortalRequest<T>(path, {
      method: options.method ?? 'GET',
      body: options.body,
      token: authToken,
    });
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
  return res.user;
}

export async function updateMySantriPhoto(fotoUrl: string) {
  return apiRequest<{ data: import('../shared/types').SantriRecord }>('/api/santri/me/photo', {
    method: 'PATCH',
    body: { fotoUrl },
  });
}

export async function updateMyAccountPhoto(fotoUrl: string) {
  return apiRequest<{ user: UserAccount }>('/api/account/profile/photo', {
    method: 'PATCH',
    body: { fotoUrl },
  });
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
  return apiRequest<{ data: import('../shared/types').SantriRecord }>(
    `/api/santri/${encodeURIComponent(santriId)}/face`,
    {
      method: 'PATCH',
      body: payload,
    }
  );
}

export async function loginWali(identifier: string, password: string) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/login/wali', {
    method: 'POST',
    body: { identifier, password },
  });
  setAuthToken(res.token);
  return res.user;
}

export async function apiRegisterWali(payload: {
  nis: string;
  namaSantri: string;
  namaWali: string;
  noWaWali?: string;
  password: string;
  hubunganWali?: 'Ayah' | 'Ibu' | 'Wali';
}) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/register-wali', {
    method: 'POST',
    body: payload,
  });
  setAuthToken(res.token);
  return res.user;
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
  return res.user;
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
  return res.user;
}

export async function logoutSession() {
  if (!authToken) {
    setAuthToken(null);
    return;
  }
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch {
    // Sesi mungkin sudah berakhir atau dicabut di server; tetap bersihkan token lokal
  } finally {
    setAuthToken(null);
  }
}

export async function syncAllCollections(force = true) {
  return syncPortalCollectionsFromSupabase(force);
}
