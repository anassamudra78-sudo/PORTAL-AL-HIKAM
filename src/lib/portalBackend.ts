/**
 * Thin router & public re-export facade for the Portal Al-Hikam client-side backend.
 *
 * All infrastructure and domain handlers live in `./backend/*` (strict one-way DAG):
 * - `./backend/core.ts`      (Supabase transport, timeout/cooldown guards, CAS audit, auth/session)
 * - `./backend/auth.ts`      (Auth, onboarding, forgot password, profile, staff, admin, SDM)
 * - `./backend/santri.ts`    (Overview, santri, pengumuman, ticker, kebijakan, liburan)
 * - `./backend/perizinan.ts` (Perizinan & Pos Gerbang verification)
 * - `./backend/keuangan.ts`  (Keuangan, tagihan, kas, kas santri)
 * - `./backend/akademik.ts`  (Hafalan, nilai, rapor, absensi, kelas, asrama, jadwal)
 */

import {
  BackendHttpError,
  ROUTE_NOT_HANDLED,
  getStore,
  refreshAllFromSupabaseIfStale,
  requireAuth,
} from './backend/core';
import { isD1ProxyConfigured } from '../services/d1Client';
import {
  handleAuthProtectedRoutes,
  handleAuthPublicRoutes,
} from './backend/auth';
import { handleSantriRoutes } from './backend/santri';
import { handlePerizinanRoutes } from './backend/perizinan';
import { handleKeuanganRoutes } from './backend/keuangan';
import { handleAkademikRoutes } from './backend/akademik';

export {
  REALTIME_SYNC_EVENT,
  PORTAL_LOCAL_STORAGE_KEY,
  BackendHttpError,
  setActivePortalStoreOwner,
  clearLocalPortalStore,
  syncPortalCollectionsFromSupabase,
  getRealtimeCollectionSnapshot,
  applyRealtimeCollectionRow,
  syncStoreFromLocalStorage,
  isModuleWriteInFlight,
  refreshPortalModulesFromD1,
  resetOperationalStoreForReleaseSync,
} from './backend/core';

export async function dispatchPortalRequest<T>(
  rawPath: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: Record<string, unknown>;
    token?: string | null;
  } = {}
): Promise<T> {
  const store = await getStore();
  const method = (options.method ?? 'GET').toUpperCase() as
    | 'GET'
    | 'POST'
    | 'PUT'
    | 'PATCH'
    | 'DELETE';
  const body = options.body ?? {};
  const token = options.token ?? null;

  // Normalize path & parse query params
  const urlObj = new URL(rawPath, 'https://portal.alhikam.local');
  const route = urlObj.pathname.replace(/^\/api/, '') || '/';
  const query = urlObj.searchParams;

  const d1HandlesRoute =
    isD1ProxyConfigured() &&
    (route === '/santri' || route === '/perizinan' || route === '/pemantauan-pulang');

  if (
    method === 'GET' &&
    !d1HandlesRoute &&
    route !== '/auth/config' &&
    route !== '/auth/me' &&
    route !== '/auth/staff-onboarding/options' &&
    route !== '/liburan/monitoring' &&
    route !== '/admin/audit-logs' &&
    route !== '/ticker-config'
  ) {
    // Stale-while-revalidate: langsung proses dari localStorage tanpa menunggu jaringan,
    // sinkronisasi Cloudflare D1 dijalankan non-blocking di latar belakang (timeout 5 detik).
    void refreshAllFromSupabaseIfStale(store, query.get('refresh') === '1', false);
  }

  const baseCtx = { store, method, route, query, body };

  // 1. Public / pre-auth routes (login, onboarding, forgot password, config)
  const publicRes = await handleAuthPublicRoutes<T>(baseCtx);
  if (publicRes !== ROUTE_NOT_HANDLED) return publicRes as T;

  // 2. Central authentication gate (preserves optional authenticatedRole semantics)
  const user = requireAuth(store, token);

  // 3. Authenticated domain handlers (strict non-overlapping order)
  const handlers: Array<() => Promise<T | symbol>> = [
    () => handleAuthProtectedRoutes<T>({ ...baseCtx, token, user }),
    () => handleSantriRoutes<T>({ ...baseCtx, user }),
    () => handlePerizinanRoutes<T>({ ...baseCtx, user }),
    () => handleKeuanganRoutes<T>({ ...baseCtx, user }),
    () => handleAkademikRoutes<T>({ store, method, route, body, user }),
  ];

  for (const run of handlers) {
    const result = await run();
    if (result !== ROUTE_NOT_HANDLED) return result as T;
  }

  throw new BackendHttpError(`Layanan tidak ditemukan: ${method} ${route}`, 404);
}
