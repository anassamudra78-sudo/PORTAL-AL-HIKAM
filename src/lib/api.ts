import type { UserAccount } from '../shared/types';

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
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof data?.error === 'string'
        ? data.error
        : `Permintaan gagal (kode ${res.status}).`;
    throw new ApiError(msg, res.status);
  }

  return data as T;
}

export async function loginStaf(kodeIdentitas: string, username: string, password: string) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/login/staf', {
    method: 'POST',
    body: { kodeIdentitas, username, password },
  });
  setAuthToken(res.token);
  return res.user;
}

export async function loginSantri(namaLengkap: string, nis: string, password: string) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/login/santri', {
    method: 'POST',
    body: { namaLengkap, nis, password },
  });
  setAuthToken(res.token);
  return res.user;
}

export async function loginWali(
  namaWali: string,
  namaAnak: string,
  nisAnak: string,
  password: string
) {
  const res = await apiRequest<{ token: string; user: UserAccount }>('/api/auth/login/wali', {
    method: 'POST',
    body: { namaWali, namaAnak, nisAnak, password },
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

export async function logoutSession() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } finally {
    setAuthToken(null);
  }
}
