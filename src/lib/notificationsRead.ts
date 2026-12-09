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

export function filterPengumumanForUser(
  items: PengumumanRecord[],
  user: Pick<UserAccount, 'role' | 'roles' | 'authenticatedRole'>
): PengumumanRecord[] {
  const userRoles = getUserRoles(user);
  const isSuperadmin =
    user.authenticatedRole === 'superadmin' || userRoles.includes('superadmin');

  return items.filter((item) => {
    if (isSuperadmin) return true;
    const target = item.targetPeran as unknown;
    if (
      !target ||
      (typeof target === 'string' && target.trim().toLowerCase() === 'semua') ||
      (Array.isArray(target) &&
        (target.length === 0 ||
          target.some((entry) => typeof entry === 'string' && entry.trim().toLowerCase() === 'semua')))
    ) {
      return true;
    }
    if (Array.isArray(target)) {
      return userRoles.some((role) => target.includes(role));
    }
    if (typeof target === 'string') {
      return userRoles.includes(target as UserRole);
    }
    return false;
  });
}

export function useNotificationInbox(
  user: Pick<UserAccount, 'id' | 'role' | 'roles' | 'authenticatedRole'>,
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
