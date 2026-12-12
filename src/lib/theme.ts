import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark';
export type ThemePreference = 'auto' | 'light' | 'dark';

const STORAGE_KEY = 'alhikam_theme';
const THEME_SYNC_EVENT = 'alhikam-theme-preference-sync';

function getStoredPreference(): ThemePreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Abaikan jika localStorage tidak tersedia
  }
  return 'auto';
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function resolveTheme(preference: ThemePreference): ThemeMode {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return getSystemPrefersDark() ? 'dark' : 'light';
}

function applyThemeToDom(resolved: ThemeMode) {
  if (typeof document === 'undefined') return;
  if (resolved === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
}

export function useTheme(): [
  ThemeMode,
  (mode: ThemePreference) => void,
  {
    preference: ThemePreference;
    cycleTheme: () => void;
  },
] {
  const [preference, setPreference] = useState<ThemePreference>(getStoredPreference);
  const [resolvedTheme, setResolvedTheme] = useState<ThemeMode>(() =>
    resolveTheme(getStoredPreference())
  );

  const commitPreference = useCallback((nextPref: ThemePreference) => {
    try {
      if (nextPref === 'auto') {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, nextPref);
      }
    } catch {
      // Abaikan jika localStorage tidak tersedia
    }
    const nextResolved = resolveTheme(nextPref);
    applyThemeToDom(nextResolved);
    setPreference(nextPref);
    setResolvedTheme(nextResolved);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(THEME_SYNC_EVENT, { detail: nextPref }));
    }
  }, []);

  useEffect(() => {
    const nextResolved = resolveTheme(preference);
    applyThemeToDom(nextResolved);
    setResolvedTheme(nextResolved);
  }, [preference]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
    const handleMediaChange = () => {
      if (getStoredPreference() === 'auto') {
        const nextResolved = resolveTheme('auto');
        applyThemeToDom(nextResolved);
        setResolvedTheme(nextResolved);
      }
    };

    const handleSync = (event: Event) => {
      const nextPref = (event as CustomEvent<ThemePreference>).detail;
      if (nextPref === 'auto' || nextPref === 'light' || nextPref === 'dark') {
        const nextResolved = resolveTheme(nextPref);
        applyThemeToDom(nextResolved);
        setPreference(nextPref);
        setResolvedTheme(nextResolved);
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      const nextPref = getStoredPreference();
      const nextResolved = resolveTheme(nextPref);
      applyThemeToDom(nextResolved);
      setPreference(nextPref);
      setResolvedTheme(nextResolved);
    };

    if (mediaQuery) {
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', handleMediaChange);
      } else if (typeof mediaQuery.addListener === 'function') {
        mediaQuery.addListener(handleMediaChange);
      }
    }
    window.addEventListener(THEME_SYNC_EVENT, handleSync);
    window.addEventListener('storage', handleStorage);

    return () => {
      if (mediaQuery) {
        if (typeof mediaQuery.removeEventListener === 'function') {
          mediaQuery.removeEventListener('change', handleMediaChange);
        } else if (typeof mediaQuery.removeListener === 'function') {
          mediaQuery.removeListener(handleMediaChange);
        }
      }
      window.removeEventListener(THEME_SYNC_EVENT, handleSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const cycleTheme = useCallback(() => {
    const nextPref: ThemePreference =
      preference === 'auto' ? 'light' : preference === 'light' ? 'dark' : 'auto';
    commitPreference(nextPref);
  }, [preference, commitPreference]);

  return [resolvedTheme, commitPreference, { preference, cycleTheme }];
}
