import { useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark';

export function useTheme(): [ThemeMode, (mode: ThemeMode) => void] {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window === 'undefined') return 'light';
    const stored = localStorage.getItem('alhikam_theme');
    if (stored === 'dark' || stored === 'light') return stored;
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      localStorage.setItem('alhikam_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('alhikam_theme', 'light');
    }
  }, [theme]);

  const toggleTheme = (mode: ThemeMode) => {
    setTheme(mode);
  };

  return [theme, toggleTheme];
}
