import { useEffect, useState } from 'react';

export function AlHikamEmblem({
  size = 40,
  variant = 'gold-on-dark',
}: {
  size?: number;
  variant?: 'gold-on-dark' | 'emerald-on-light';
}) {
  const [logoVersion, setLogoVersion] = useState<number>(() => Date.now());
  const [useFallback, setUseFallback] = useState<boolean>(false);

  useEffect(() => {
    const onLogoUpdated = () => {
      setUseFallback(false);
      setLogoVersion(Date.now());
    };
    window.addEventListener('alhikam-logo-updated', onLogoUpdated);
    return () => window.removeEventListener('alhikam-logo-updated', onLogoUpdated);
  }, []);

  if (!useFallback) {
    const frameClass =
      variant === 'gold-on-dark'
        ? 'bg-white ring-1 ring-[#E3BA54]/60 shadow-sm'
        : 'bg-white ring-1 ring-[#DCE5E0] shadow-xs';
    return (
      <div
        style={{ width: size, height: size }}
        className={`shrink-0 rounded-xl p-1 flex items-center justify-center overflow-hidden ${frameClass}`}
      >
        <img
          src={`/api/branding/logo?v=${logoVersion}`}
          alt="Logo Resmi Pondok Pesantren Al-Hikam Kemayoran"
          onError={() => setUseFallback(true)}
          className="w-full h-full object-contain"
        />
      </div>
    );
  }

  const strokeMain = variant === 'gold-on-dark' ? '#E3BA54' : '#0C3B2E';
  const strokeAccent = variant === 'gold-on-dark' ? '#F3FAF6' : '#B88A24';
  const bgFill = variant === 'gold-on-dark' ? '#134E3D' : '#E5F3EC';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      {/* 8-Point Islamic Star (Rub el Hizb) */}
      <rect
        x="10"
        y="10"
        width="28"
        height="28"
        rx="2"
        fill={bgFill}
        stroke={strokeMain}
        strokeWidth="1.75"
      />
      <rect
        x="10"
        y="10"
        width="28"
        height="28"
        rx="2"
        transform="rotate(45 24 24)"
        fill={bgFill}
        fillOpacity="0.82"
        stroke={strokeMain}
        strokeWidth="1.75"
      />
      {/* Inner octagon arch / book motif */}
      <path
        d="M17.5 29.5V21.5C17.5 18.2 20.4 15.5 24 15.5C27.6 15.5 30.5 18.2 30.5 21.5V29.5"
        stroke={strokeAccent}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M16 29.5H32"
        stroke={strokeMain}
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M24 19.5L26 22.8L24 26L22 22.8L24 19.5Z"
        fill={strokeMain}
      />
    </svg>
  );
}

export function GeometricDivider({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-3 ${className}`} aria-hidden="true">
      <div className="h-px flex-1 bg-gradient-to-r from-transparent via-[#D1A133]/45 to-[#0C3B2E]/20 dark:to-emerald-400/25" />
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        className="text-[#0C3B2E] dark:text-emerald-300"
      >
        <rect
          x="6"
          y="6"
          width="12"
          height="12"
          stroke="#B88A24"
          strokeWidth="1.4"
        />
        <rect
          x="6"
          y="6"
          width="12"
          height="12"
          transform="rotate(45 12 12)"
          stroke="currentColor"
          strokeWidth="1.4"
        />
        <circle cx="12" cy="12" r="2" fill="#B88A24" />
      </svg>
      <div className="h-px flex-1 bg-gradient-to-l from-transparent via-[#D1A133]/45 to-[#0C3B2E]/20 dark:to-emerald-400/25" />
    </div>
  );
}
