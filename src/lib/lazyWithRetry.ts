import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const CHUNK_RELOAD_PREFIX = 'alhikam_chunk_reload_';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export function isChunkLoadError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
      ? error
      : '';
  const lower = message.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('loading chunk') ||
    lower.includes('loading css chunk')
  );
}

async function clearStalePwaCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await window.caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('alhikam-pwa-'))
        .map((key) => window.caches.delete(key))
    );
  } catch {
    // Abaikan jika browser membatasi Cache Storage
  }
}

export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  chunkKey: string
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstError) {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      try {
        return await importer();
      } catch (secondError) {
        if (typeof window !== 'undefined' && isChunkLoadError(secondError)) {
          const storageKey = `${CHUNK_RELOAD_PREFIX}${chunkKey}`;
          let lastReloadAt = 0;
          try {
            lastReloadAt = Number(window.sessionStorage.getItem(storageKey) || '0');
          } catch {
            lastReloadAt = 0;
          }

          if (!lastReloadAt || Date.now() - lastReloadAt > CHUNK_RELOAD_COOLDOWN_MS) {
            try {
              window.sessionStorage.setItem(storageKey, String(Date.now()));
            } catch {
              // Abaikan jika sessionStorage tidak tersedia
            }
            await clearStalePwaCaches();
            window.location.reload();
            return await new Promise<{ default: T }>(() => {});
          }
        }
        throw secondError ?? firstError;
      }
    }
  });
}
