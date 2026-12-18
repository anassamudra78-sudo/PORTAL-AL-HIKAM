import React, { useEffect, useRef, useState } from 'react';

interface PortalEntranceTransitionProps {
  onComplete: () => void;
}

const FADE_START_MS = 2050;
const COMPLETE_MS = 2750;
const REDUCED_MOTION_EXIT_MS = 180;

export const PortalEntranceTransition: React.FC<PortalEntranceTransitionProps> = ({
  onComplete,
}) => {
  const [prefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [fadingOut, setFadingOut] = useState<boolean>(prefersReducedMotion);
  const [logoError, setLogoError] = useState(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (prefersReducedMotion) {
      const doneTimer = window.setTimeout(() => onCompleteRef.current(), REDUCED_MOTION_EXIT_MS);
      return () => window.clearTimeout(doneTimer);
    }

    const fadeTimer = window.setTimeout(() => {
      setFadingOut(true);
    }, FADE_START_MS);

    const doneTimer = window.setTimeout(() => {
      onCompleteRef.current();
    }, COMPLETE_MS);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [prefersReducedMotion]);

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-between overflow-hidden bg-gradient-to-br from-[#041A13] via-[#0B3D2E] to-[#06261C] text-white transition-opacity duration-[700ms] ease-out ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Lapisan ornamen geometris halus */}
      <div className="absolute inset-0 islamic-geo-dark opacity-65 pointer-events-none" />

      {/* Spacer atas agar logo berada tepat di tengah layar */}
      <div className="flex-1" aria-hidden="true" />

      {/* Logo PNG Asli (tanpa background kotak) + Kedipan Halus + Pendaran Samar di Balik Logo */}
      <div className="relative z-10 flex items-center justify-center px-6 select-none">
        <div className="relative w-24 h-24 sm:w-28 sm:h-28 flex items-center justify-center">
          {!prefersReducedMotion && (
            <div
              className="absolute -inset-10 rounded-full pointer-events-none animate-entrance-logo-aura"
              style={{
                background:
                  'radial-gradient(circle, rgba(254, 243, 199, 0.28) 0%, rgba(232, 197, 90, 0.16) 38%, rgba(212, 175, 55, 0.06) 58%, transparent 74%)',
              }}
            />
          )}

          <div className="relative z-10 w-full h-full flex items-center justify-center animate-entrance-logo-blink">
            {!logoError ? (
              <img
                src="/logo-alhikam.png"
                alt="Logo Pondok Pesantren Al-Hikam Kemayoran"
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-full h-full object-contain drop-shadow-[0_6px_18px_rgba(212,175,55,0.22)]"
              />
            ) : (
              <span className="font-display text-3xl font-extrabold tracking-wider text-[#FDE68A]">
                AL-HIKAM
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Bagian bawah layar: teks "Portal Al Hikam" terpisah dari posisi logo */}
      <div className="relative z-10 flex-1 flex flex-col justify-end items-center pb-[max(2.25rem,env(safe-area-inset-bottom))] px-6 text-center select-none animate-entrance-identity">
        <p className="font-display text-base sm:text-lg font-semibold tracking-[0.12em] text-[#FEF3C7]/90">
          Portal Al Hikam
        </p>
      </div>
    </div>
  );
};
