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
  admin_putri: 'Admin Putri',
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
    'admin_putri',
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

export function filterPengumumanForUser(
  items: PengumumanRecord[],
  user: Pick<UserAccount, 'role' | 'roles' | 'authenticatedRole'> & {
    id?: string;
    nama?: string;
  }
): PengumumanRecord[] {
  const userRoles = getUserRoles(user);
  const activeRole = user.authenticatedRole ?? user.role;
  const isSuperadminOrPengasuh =
    activeRole === 'superadmin' ||
    activeRole === 'dewan_pengasuh' ||
    user.role === 'dewan_pengasuh' ||
    userRoles.includes('superadmin') ||
    userRoles.includes('dewan_pengasuh');

  return items.filter((item) => {
    if (isSuperadminOrPengasuh) return true;
    if (user.id && item.penulisId && item.penulisId === user.id) {
      return true;
    }
    const resolved = resolveAnnouncementTargetRoles(item);
    if (resolved === 'ALL') {
      return true;
    }
    return resolved.includes(user.role) || userRoles.some((role) => resolved.includes(role));
  });
}

export function useNotificationInbox(
  user: Pick<UserAccount, 'id' | 'nama' | 'role' | 'roles' | 'authenticatedRole'>,
  rawPengumuman: PengumumanRecord[]
) {
  const [storedReadIds, setStoredReadIds] = useState<string[]>(() =>
    loadReadNotificationIds(user.id)
  );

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
    () => filterPengumumanForUser(rawPengumuman, user),
    [rawPengumuman, user]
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
