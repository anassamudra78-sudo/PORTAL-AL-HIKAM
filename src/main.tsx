import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import App from './App.tsx';
import './index.css';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderFatalFallback(rootEl: HTMLElement | null, message: string): void {
  if (!rootEl) return;
  const safeMsg = escapeHtml(message || 'Terjadi kesalahan saat memuat aplikasi.');
  rootEl.innerHTML = `
    <div style="min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:16px;background:#E7EFEA;color:#14241E;font-family:system-ui,-apple-system,sans-serif;">
      <div style="width:100%;max-width:420px;border-radius:16px;border:1px solid #D3E2DA;background:#ffffff;padding:24px;box-shadow:0 12px 30px rgba(0,0,0,0.08);text-align:center;">
        <div style="width:48px;height:48px;margin:0 auto 12px;border-radius:14px;background:#0B3D2E;color:#D4AF37;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:20px;">!</div>
        <h2 style="margin:0 0 8px;font-size:17px;font-weight:700;color:#0B3D2E;">Tampilan Memerlukan Pemulihan</h2>
        <p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#4C635A;">Terjadi kendala saat menyiapkan halaman Portal Al-Hikam.</p>
        <p style="margin:0 0 16px;font-size:11px;font-family:monospace;color:#991B1B;background:#FEF2F2;padding:8px 10px;border-radius:8px;word-break:break-word;">${safeMsg}</p>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          <button type="button" onclick="window.location.reload()" style="padding:8px 14px;border-radius:10px;border:none;background:#0B3D2E;color:#fff;font-size:12px;font-weight:600;cursor:pointer;">Muat Ulang Halaman</button>
          <button type="button" onclick="try{localStorage.removeItem('alhikam_auth_session_v1');}catch(e){}window.location.href='/';" style="padding:8px 14px;border-radius:10px;border:1px solid #CBD7D1;background:#fff;color:#0B3D2E;font-size:12px;font-weight:600;cursor:pointer;">Reset Sesi Lokal</button>
        </div>
      </div>
    </div>
  `;
}

const rootElement = document.getElementById('root');
let reactMounted = false;

window.addEventListener('error', (event) => {
  if (!reactMounted || (rootElement && rootElement.childElementCount === 0)) {
    const errText = event?.error?.message || event?.message || 'Kesalahan skrip awal.';
    renderFatalFallback(rootElement, errText);
  }
});

if (rootElement) {
  try {
    createRoot(rootElement).render(<App />);
    reactMounted = true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal merender aplikasi.';
    renderFatalFallback(rootElement, msg);
  }
}

let isNativeCapacitor = false;
try {
  const winCapacitor = (
    window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }
  ).Capacitor;
  isNativeCapacitor =
    Capacitor.isNativePlatform() ||
    Boolean(winCapacitor?.isNativePlatform?.()) ||
    window.location.protocol === 'capacitor:' ||
    window.location.protocol === 'file:';
} catch (err) {
  console.warn(err);
}

const isDevEnv = Boolean(import.meta.env?.DEV);
const isEmbeddedPreview = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();

if ('serviceWorker' in navigator && (isNativeCapacitor || isDevEnv || isEmbeddedPreview)) {
  const cleanupPreviewServiceWorkers = () => {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) =>
        Promise.all(
          registrations
            .filter((registration) => {
              const scriptUrl =
                registration.active?.scriptURL ||
                registration.waiting?.scriptURL ||
                registration.installing?.scriptURL ||
                '';
              return isNativeCapacitor || !scriptUrl.includes('firebase-messaging-sw.js');
            })
            .map((registration) => registration.unregister())
        )
      )
      .catch(() => {
        // Abaikan jika WebView / iframe membatasi akses serviceWorker
      });
    if ('caches' in window) {
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((key) => key.startsWith('alhikam-pwa-'))
              .map((key) => caches.delete(key))
          )
        )
        .catch(() => {});
    }
  };

  if (document.readyState === 'complete') {
    cleanupPreviewServiceWorkers();
  } else {
    window.addEventListener('load', cleanupPreviewServiceWorkers, { once: true });
  }
} else if ('serviceWorker' in navigator) {
  const registerPrimaryPwaSw = () => {
    let hadController = Boolean(navigator.serviceWorker.controller);
    let hasReloaded = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (hasReloaded) return;
      hasReloaded = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        if (registration.waiting) {
          registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }

        registration.addEventListener('updatefound', () => {
          const installingWorker = registration.installing;
          if (!installingWorker) return;
          installingWorker.addEventListener('statechange', () => {
            if (
              installingWorker.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              installingWorker.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });

        const checkForUpdate = () => {
          registration.update().catch(() => {});
        };

        checkForUpdate();

        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkForUpdate();
          }
        });
        window.addEventListener('focus', checkForUpdate);
        window.addEventListener('online', checkForUpdate);
        window.setInterval(checkForUpdate, 5 * 60 * 1000);
      })
      .catch(() => {
        // Abaikan jika browser memblokir Service Worker pada mode privasi/iframe tertentu
      });
  };

  if (document.readyState === 'complete') {
    registerPrimaryPwaSw();
  } else {
    window.addEventListener('load', registerPrimaryPwaSw, { once: true });
  }
}
