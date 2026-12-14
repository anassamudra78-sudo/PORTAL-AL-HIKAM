import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __deferredPwaPrompt?: BeforeInstallPromptEvent | null;
    __pwaInstalled?: boolean;
  }
}

let cachedDeferredPrompt: BeforeInstallPromptEvent | null =
  typeof window !== 'undefined' ? window.__deferredPwaPrompt ?? null : null;
let cachedAppInstalled =
  typeof window !== 'undefined' ? Boolean(window.__pwaInstalled) : false;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    const promptEv = e as BeforeInstallPromptEvent;
    cachedDeferredPrompt = promptEv;
    window.__deferredPwaPrompt = promptEv;
  });
  window.addEventListener('appinstalled', () => {
    cachedAppInstalled = true;
    cachedDeferredPrompt = null;
    window.__pwaInstalled = true;
    window.__deferredPwaPrompt = null;
  });
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () =>
      deferredPromptOrGlobal()
  );
  const [isInstalled, setIsInstalled] = useState(
    () => cachedAppInstalled || (typeof window !== 'undefined' && Boolean(window.__pwaInstalled))
  );
  const [isIOS, setIsIOS] = useState(false);

  function deferredPromptOrGlobal(): BeforeInstallPromptEvent | null {
    if (cachedDeferredPrompt) return cachedDeferredPrompt;
    if (typeof window !== 'undefined' && window.__deferredPwaPrompt) {
      cachedDeferredPrompt = window.__deferredPwaPrompt;
      return window.__deferredPwaPrompt;
    }
    return null;
  }

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(standalone || cachedAppInstalled || Boolean(window.__pwaInstalled));

    const existingPrompt = deferredPromptOrGlobal();
    if (existingPrompt) {
      setDeferredPrompt(existingPrompt);
    }

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEv = e as BeforeInstallPromptEvent;
      cachedDeferredPrompt = promptEv;
      window.__deferredPwaPrompt = promptEv;
      setDeferredPrompt(promptEv);
    };

    const onAppInstalled = () => {
      cachedAppInstalled = true;
      cachedDeferredPrompt = null;
      window.__pwaInstalled = true;
      window.__deferredPwaPrompt = null;
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const clearPrompt = () => {
    cachedDeferredPrompt = null;
    if (typeof window !== 'undefined') {
      window.__deferredPwaPrompt = null;
    }
    setDeferredPrompt(null);
  };

  const installWithStatus = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = deferredPrompt ?? deferredPromptOrGlobal();
    if (!promptEvent || isInstalled || cachedAppInstalled) {
      return 'unavailable';
    }
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      clearPrompt();
      if (outcome === 'accepted') {
        cachedAppInstalled = true;
        if (typeof window !== 'undefined') {
          window.__pwaInstalled = true;
        }
        setIsInstalled(true);
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      clearPrompt();
      return 'unavailable';
    }
  };

  const install = async () => {
    const status = await installWithStatus();
    return status === 'accepted';
  };

  const activePrompt = deferredPrompt ?? deferredPromptOrGlobal();

  return {
    deferredPrompt: activePrompt,
    isInstallable: Boolean(activePrompt),
    isInstalled,
    isIOS,
    install,
    installWithStatus,
  };
}
