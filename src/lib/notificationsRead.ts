import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getUserRoles,
  type PengumumanRecord,
  type UserAccount,
  type UserRole,
} from '../shared/types';

const READ_NOTIF_EVENT = 'alhikam:notif-read-updated';

export function getReadNotificationStorageKey(userId: string): string {
  const safeUserId = (userId || 'anon').trim() || 'anon';
  return `alhikam_read_notifications_${safeUserId}`;
}

export function loadReadNotificationIds(userId: string): string[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = window.localStorage.getItem(getReadNotificationStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const deduped: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && item.trim() && !deduped.includes(item)) {
        deduped.push(item);
      }
    }
    return deduped;
  } catch {
    return [];
  }
}

export function saveReadNotificationIds(userId: string, ids: string[]): void {
  if (typeof window === 'undefined' || !userId) return;
  const deduped = Array.from(
    new Set(ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  );
  try {
    window.localStorage.setItem(getReadNotificationStorageKey(userId), JSON.stringify(deduped));
    window.dispatchEvent(
      new CustomEvent(READ_NOTIF_EVENT, { detail: { userId, ids: deduped } })
    );
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi
  }
}

export const ANNOUNCEMENT_TARGET_LINE_OPTIONS: Array<{
  role: UserRole;
  label: string;
}> = [
  { role: 'dewan_pengasuh', label: 'Dewan Pengasuh' },
  { role: 'pengurus', label: 'Pengurus' },
  { role: 'asatidz', label: 'Asatidz' },
  { role: 'santri', label: 'Santri' },
  { role: 'wali_santri', label: 'Wali Santri' },
];

const ROLE_DISPLAY_SHORT: Record<UserRole, string> = {
  superadmin: 'Super Admin',
  dewan_pengasuh: 'Dewan Pengasuh',
  pengurus: 'Pengurus',
  asatidz: 'Asatidz',
  santri: 'Santri',
  wali_santri: 'Wali Santri',
};

export function resolveAnnouncementTargetRoles(
  item: Pick<PengumumanRecord, 'targetPeran' | 'targetRoles'>
): 'ALL' | UserRole[] {
  const validSet = new Set<UserRole>([
    'superadmin',
    'dewan_pengasuh',
    'pengurus',
    'asatidz',
    'santri',
    'wali_santri',
  ]);

  if (Array.isArray(item.targetRoles) && item.targetRoles.length > 0) {
    if (
      item.targetRoles.some(
        (entry) =>
          typeof entry === 'string' &&
          (entry.trim().toUpperCase() === 'ALL' || entry.trim().toLowerCase() === 'semua')
      )
    ) {
      return 'ALL';
    }
    const roles = item.targetRoles.filter((r): r is UserRole => validSet.has(r as UserRole));
    return roles.length > 0 ? Array.from(new Set(roles)) : 'ALL';
  }

  const target = item.targetPeran as unknown;
  if (
    !target ||
    (typeof target === 'string' &&
      (target.trim().toLowerCase() === 'semua' || target.trim().toUpperCase() === 'ALL'))
  ) {
    return 'ALL';
  }
  if (Array.isArray(target)) {
    if (
      target.length === 0 ||
      target.some(
        (entry) =>
          typeof entry === 'string' &&
          (entry.trim().toLowerCase() === 'semua' || entry.trim().toUpperCase() === 'ALL')
      )
    ) {
      return 'ALL';
    }
    const roles = target.filter((r): r is UserRole => validSet.has(r as UserRole));
    return roles.length > 0 ? Array.from(new Set(roles)) : 'ALL';
  }
  if (typeof target === 'string' && validSet.has(target as UserRole)) {
    return [target as UserRole];
  }
  return 'ALL';
}

export function formatAnnouncementTargetLabel(
  item: Pick<PengumumanRecord, 'targetPeran' | 'targetRoles'>
): string {
  const resolved = resolveAnnouncementTargetRoles(item);
  if (resolved === 'ALL') {
    return 'Semua Lini (Umum)';
  }
  const hasAllFive =
    resolved.includes('dewan_pengasuh') &&
    resolved.includes('pengurus') &&
    resolved.includes('asatidz') &&
    resolved.includes('santri') &&
    resolved.includes('wali_santri');
  if (hasAllFive) {
    return 'Semua Lini (Umum)';
  }
  if (
    resolved.length === 3 &&
    resolved.includes('dewan_pengasuh') &&
    resolved.includes('pengurus') &&
    resolved.includes('asatidz')
  ) {
    return 'Internal (Pengasuh, Pengurus & Asatidz)';
  }
  if (
    resolved.length === 2 &&
    resolved.includes('santri') &&
    resolved.includes('wali_santri')
  ) {
    return 'Santri & Wali Santri';
  }
  return resolved.map((r) => ROLE_DISPLAY_SHORT[r] || r).join(', ');
}

const LEGACY_ACTIVE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export const ANNOUNCEMENT_TTL_OPTIONS: Array<{
  id: '24h' | '3d' | '7d';
  label: string;
  durationMs: number;
}> = [
  { id: '24h', label: '24 Jam', durationMs: 24 * 60 * 60 * 1000 },
  { id: '3d', label: '3 Hari', durationMs: 3 * 24 * 60 * 60 * 1000 },
  { id: '7d', label: '1 Minggu', durationMs: 7 * 24 * 60 * 60 * 1000 },
];

export function formatAnnouncementTtlLabel(ttl?: string | null): string {
  if (ttl === '24h') return '24 Jam';
  if (ttl === '3d') return '3 Hari';
  if (ttl === '7d') return '1 Minggu';
  return '1 Minggu';
}

export function getNotifCutoffStorageKey(userId: string): string {
  const safeUserId = (userId || 'anon').trim() || 'anon';
  return `alhikam_notif_cutoff_${safeUserId}`;
}

export function getAnnouncementPublishedMs(
  item: Pick<PengumumanRecord, 'createdAt' | 'tanggalPublikasi'>
): number | null {
  const raw = item.createdAt || item.tanggalPublikasi;
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T00:00:00`
    : trimmed;
  const ms = new Date(normalized).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function getAnnouncementExpiresMs(
  item: Pick<PengumumanRecord, 'expiresAt'>
): number | null {
  if (!item.expiresAt || typeof item.expiresAt !== 'string') return null;
  const trimmed = item.expiresAt.trim();
  if (!trimmed) return null;
  const ms = new Date(trimmed).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function isAnnouncementExpired(
  item: Pick<PengumumanRecord, 'expiresAt'>,
  nowMs: number = Date.now()
): boolean {
  const expMs = getAnnouncementExpiresMs(item);
  return expMs !== null && expMs <= nowMs;
}

export function pruneExpiredAnnouncements(
  items: PengumumanRecord[],
  nowMs: number = Date.now()
): PengumumanRecord[] {
  return items.filter((item) => item && !isAnnouncementExpired(item, nowMs));
}

export function isAnnouncementExpiringSoon(
  item: Pick<PengumumanRecord, 'expiresAt'>,
  nowMs: number = Date.now()
): boolean {
  const expMs = getAnnouncementExpiresMs(item);
  if (expMs === null || expMs <= nowMs) return false;
  return expMs - nowMs <= 24 * 60 * 60 * 1000;
}

export function isAnnouncementOutsideActiveWindow(
  item: Pick<PengumumanRecord, 'createdAt' | 'tanggalPublikasi' | 'expiresAt' | 'pinned'>,
  nowMs: number = Date.now()
): boolean {
  if (item.pinned === true) return false;
  if (getAnnouncementExpiresMs(item) !== null) return false;
  const pubMs = getAnnouncementPublishedMs(item);
  if (pubMs === null) return false;
  return nowMs - pubMs > LEGACY_ACTIVE_WINDOW_MS;
}

export function isAnnouncementVisibleForRole(
  item: Pick<PengumumanRecord, 'targetPeran' | 'targetRoles'>,
  effectiveRole: UserRole
): boolean {
  if (effectiveRole === 'superadmin' || effectiveRole === 'dewan_pengasuh') {
    return true;
  }
  const resolved = resolveAnnouncementTargetRoles(item);
  if (resolved === 'ALL') {
    return true;
  }
  return resolved.includes(effectiveRole);
}

function getOrInitNewUserNotifCutoffMs(userId: string, nowMs: number = Date.now()): number | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const cutoffKey = getNotifCutoffStorageKey(userId);
    const existing = window.localStorage.getItem(cutoffKey);
    if (existing) {
      const parsed = Number(existing);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
    // Jika pengguna sudah pernah memiliki riwayat baca, jangan memotong pengumuman lama secara retroaktif
    const hasReadHistory = Boolean(window.localStorage.getItem(getReadNotificationStorageKey(userId)));
    if (hasReadHistory) {
      return null;
    }
    // Akun baru: sembunyikan pengumuman non-pin yang terbit sebelum waktu login/daftar pertama kali
    window.localStorage.setItem(cutoffKey, String(nowMs));
    return nowMs;
  } catch {
    return null;
  }
}

export function filterPengumumanForUser(
  items: PengumumanRecord[],
  user: Pick<UserAccount, 'role' | 'roles' | 'authenticatedRole'> & {
    id?: string;
    nama?: string;
    createdAt?: string;
  },
  options?: {
    nowMs?: number;
    cutoffMs?: number | null;
  }
): PengumumanRecord[] {
  const nowMs = options?.nowMs ?? Date.now();
  // Gunakan role portal aktif (effectiveRole), BUKAN authenticatedRole / union user.roles
  const effectiveRole: UserRole = user.role;
  const isOversightMode =
    effectiveRole === 'superadmin' || effectiveRole === 'dewan_pengasuh';
  const isSuperadminPreviewing =
    (user.authenticatedRole === 'superadmin' || getUserRoles(user).includes('superadmin')) &&
    effectiveRole !== 'superadmin';

  const accountCreatedMs =
    typeof user.createdAt === 'string' && user.createdAt.trim()
      ? new Date(user.createdAt).getTime()
      : NaN;
  const baseCutoffMs =
    isOversightMode || isSuperadminPreviewing
      ? null
      : Number.isFinite(accountCreatedMs)
      ? Math.max(accountCreatedMs, options?.cutoffMs ?? 0)
      : options?.cutoffMs ?? null;

  return items.filter((item) => {
    if (!item) return false;
    // 1. Selalu buang pengumuman yang sudah melewati expiresAt
    if (isAnnouncementExpired(item, nowMs)) return false;

    // 2. Isolasi audiens ketat berdasarkan effectiveRole portal aktif
    if (!isAnnouncementVisibleForRole(item, effectiveRole)) return false;

    // 3. Mode oversight (Superadmin / Dewan Pengasuh) tetap melihat semua pengumuman aktif
    if (isOversightMode) return true;

    // 4. Pengumuman aktif yang di-pin untuk umum (ALL) tetap terlihat oleh akun baru
    if (item.pinned === true && resolveAnnouncementTargetRoles(item) === 'ALL') return true;

    // 5. Sembunyikan pengumuman lama tanpa expiresAt yang melewati batas aktif 30 hari
    if (isAnnouncementOutsideActiveWindow(item, nowMs)) return false;

    // 6. Sembunyikan pengumuman yang terbit sebelum waktu pembuatan/aktivasi akun baru
    if (baseCutoffMs !== null) {
      const pubMs = getAnnouncementPublishedMs(item);
      if (pubMs !== null && pubMs < baseCutoffMs) {
        return false;
      }
    }

    return true;
  });
}

export function useNotificationInbox(
  user: Pick<UserAccount, 'id' | 'nama' | 'role' | 'roles' | 'authenticatedRole'> & {
    createdAt?: string;
  },
  rawPengumuman: PengumumanRecord[]
) {
  const [storedReadIds, setStoredReadIds] = useState<string[]>(() =>
    loadReadNotificationIds(user.id)
  );
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  const userCutoffMs = useMemo(() => {
    const isOversight = user.role === 'superadmin' || user.role === 'dewan_pengasuh';
    const isSuperadminPreview =
      (user.authenticatedRole === 'superadmin' || getUserRoles(user).includes('superadmin')) &&
      user.role !== 'superadmin';
    if (isOversight || isSuperadminPreview) return null;
    return getOrInitNewUserNotifCutoffMs(user.id);
  }, [user.id, user.role, user.authenticatedRole, user.roles]);

  // Perbarui ticker kedaluwarsa tiap 30 detik agar item yang habis masa berlakunya langsung terbuang
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const timer = window.setInterval(() => {
      setNowTick(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setStoredReadIds(loadReadNotificationIds(user.id));
  }, [user.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const storageKey = getReadNotificationStorageKey(user.id);

    const handleStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        setStoredReadIds(loadReadNotificationIds(user.id));
      }
    };

    const handleCustomSync = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: string; ids?: string[] }>).detail;
      if (detail?.userId === user.id) {
        setStoredReadIds(
          Array.isArray(detail.ids) ? detail.ids : loadReadNotificationIds(user.id)
        );
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(READ_NOTIF_EVENT, handleCustomSync);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(READ_NOTIF_EVENT, handleCustomSync);
    };
  }, [user.id]);

  const notifications = useMemo(
    () =>
      filterPengumumanForUser(rawPengumuman, user, {
        nowMs: nowTick,
        cutoffMs: userCutoffMs,
      }),
    [rawPengumuman, user, nowTick, userCutoffMs]
  );

  // Sinkronkan field readBy dari item pengumuman jika tersedia
  useEffect(() => {
    if (!user.id || notifications.length === 0) return;
    const fromReadBy = notifications
      .filter((item) => Array.isArray(item.readBy) && item.readBy.includes(user.id))
      .map((item) => item.id);
    if (fromReadBy.length === 0) return;

    setStoredReadIds((prev) => {
      const prevSet = new Set(prev);
      const missing = fromReadBy.filter((id) => !prevSet.has(id));
      if (missing.length === 0) return prev;
      const merged = [...prev, ...missing];
      saveReadNotificationIds(user.id, merged);
      return merged;
    });
  }, [notifications, user.id]);

  const readIdSet = useMemo(() => {
    const next = new Set(storedReadIds);
    for (const item of notifications) {
      if (Array.isArray(item.readBy) && item.readBy.includes(user.id)) {
        next.add(item.id);
      }
    }
    return next;
  }, [notifications, storedReadIds, user.id]);

  const unreadCount = useMemo(
    () => notifications.filter((item) => !readIdSet.has(item.id)).length,
    [notifications, readIdSet]
  );

  const isRead = useCallback(
    (id: string) => readIdSet.has(id),
    [readIdSet]
  );

  const markAsRead = useCallback(
    (id: string) => {
      if (!user.id || !id) return;
      const current = loadReadNotificationIds(user.id);
      if (current.includes(id)) return;
      const updated = [...current, id];
      setStoredReadIds(updated);
      saveReadNotificationIds(user.id, updated);
    },
    [user.id]
  );

  const markAllAsRead = useCallback(() => {
    if (!user.id || notifications.length === 0) return;
    const current = loadReadNotificationIds(user.id);
    const merged = Array.from(
      new Set([...current, ...notifications.map((item) => item.id)])
    );
    setStoredReadIds(merged);
    saveReadNotificationIds(user.id, merged);
  }, [notifications, user.id]);

  return {
    notifications,
    readIdSet,
    unreadCount,
    isRead,
    markAsRead,
    markAllAsRead,
  };
}
