import React, { useEffect, useRef, useState } from 'react';

interface PortalEntranceTransitionProps {
  onComplete: () => void;
}

const FADE_START_MS = 1480;
const COMPLETE_MS = 2050;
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
      className={`fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-gradient-to-br from-[#041A13] via-[#0B3D2E] to-[#06261C] text-white transition-opacity duration-[570ms] ease-out ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Lapisan ornamen geometris halus */}
      <div className="absolute inset-0 islamic-geo-dark opacity-70 pointer-events-none" />

      {/* Logo PNG Asli (tanpa kotak/latar) + Pendaran Cahaya Terbatas di Area Logo */}
      <div className="relative z-10 flex flex-col items-center text-center px-6 select-none">
        <div className="relative w-24 h-24 sm:w-28 sm:h-28 flex items-center justify-center">
          {!prefersReducedMotion && (
            <div
              className="absolute -inset-12 rounded-full pointer-events-none animate-entrance-logo-aura"
              style={{
                background:
                  'radial-gradient(circle, rgba(254, 243, 199, 0.88) 0%, rgba(232, 197, 90, 0.52) 34%, rgba(212, 175, 55, 0.18) 56%, transparent 72%)',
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
                className="w-full h-full object-contain drop-shadow-[0_0_20px_rgba(253,230,138,0.6)]"
              />
            ) : (
              <span className="font-display text-3xl font-extrabold tracking-wider text-[#FDE68A]">
                AL-HIKAM
              </span>
            )}
          </div>
        </div>

        <div className="mt-4 space-y-1.5 animate-entrance-identity">
          <div className="font-display text-lg sm:text-2xl font-extrabold tracking-[0.14em] text-[#FEF3C7]">
            PORTAL AL-HIKAM
          </div>
          <div className="mx-auto h-px w-24 bg-gradient-to-r from-transparent via-[#D4AF37]/80 to-transparent" />
          <p className="text-xs sm:text-sm font-medium text-emerald-100/90 tracking-wide">
            Pondok Pesantren Al-Hikam Kemayoran
          </p>
        </div>
      </div>
    </div>
  );
};
