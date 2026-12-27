import React, { useEffect } from 'react';
import { RefreshCw, X } from 'lucide-react';

export type FriendlyNoticeVariant = 'storage_full' | 'offline_load' | 'sync_pending';

interface IllustrationProps {
  variant: FriendlyNoticeVariant;
  compact?: boolean;
}

/**
 * Ilustrasi SVG ringan bertema hijau zamrud (#0B3D2E) & emas (#D4AF37).
 * Tanpa aset eksternal agar selalu tampil cepat dan tetap tersedia saat offline.
 */
function FriendlyNoticeIllustration({ variant, compact = false }: IllustrationProps) {
  const sizeClass = compact ? 'w-11 h-11 shrink-0' : 'w-32 h-28 mx-auto';

  if (variant === 'storage_full') {
    return (
      <svg
        viewBox="0 0 140 120"
        className={sizeClass}
        role="img"
        aria-label="Ilustrasi buku catatan penuh"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Soft arch backdrop */}
        <path
          d="M24 102V58C24 31.4903 44.5949 10 70 10C95.4051 10 116 31.4903 116 58V102H24Z"
          className="fill-[#EDF6F1] dark:fill-[#122D24]"
        />
        {/* Decorative gold crescent */}
        <path
          d="M104 26C98.2 26 93.5 30.7 93.5 36.5C93.5 42.3 98.2 47 104 47C106.1 47 108 46.4 109.6 45.3C105.7 45.2 102.5 42 102.5 38C102.5 34 105.7 30.8 109.6 30.7C108 29.6 106.1 26 104 26Z"
          fill="#D4AF37"
          opacity="0.9"
        />
        {/* Ground shadow */}
        <ellipse cx="70" cy="102" rx="38" ry="6" className="fill-[#D4E6DC] dark:fill-[#0A1A14]" />
        {/* Friendly stacked notebook / storage box */}
        <rect
          x="38"
          y="46"
          width="64"
          height="50"
          rx="10"
          fill="#0B3D2E"
          stroke="#D4AF37"
          strokeWidth="2.5"
        />
        <rect x="44" y="54" width="52" height="34" rx="6" fill="#155742" />
        {/* Stacked gentle paper lines */}
        <rect x="50" y="61" width="40" height="5" rx="2.5" fill="#FAF6EB" opacity="0.92" />
        <rect x="50" y="70" width="40" height="5" rx="2.5" fill="#FAF6EB" opacity="0.78" />
        <rect x="50" y="79" width="28" height="5" rx="2.5" fill="#D4AF37" opacity="0.9" />
        {/* Popped-up top papers showing box is full */}
        <path
          d="M46 46L52 29L87 36L82 46H46Z"
          fill="#FAF6EB"
          stroke="#D4AF37"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M54 46L63 32L95 40L91 46H54Z"
          fill="#FFFDF7"
          stroke="#0B3D2E"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        {/* Gentle gold badge dot on corner */}
        <circle cx="99" cy="48" r="10" fill="#D4AF37" stroke="#FAF6EB" strokeWidth="2.5" />
        <rect x="97.5" y="42.5" width="3" height="7" rx="1.5" fill="#0B3D2E" />
        <circle cx="99" cy="52.5" r="1.75" fill="#0B3D2E" />
      </svg>
    );
  }

  if (variant === 'sync_pending') {
    return (
      <svg
        viewBox="0 0 64 64"
        className={sizeClass}
        role="img"
        aria-label="Ilustrasi catatan kegiatan sedang disiapkan"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle cx="32" cy="32" r="28" className="fill-[#EDF6F1] dark:fill-[#143328]" />
        <rect
          x="18"
          y="16"
          width="28"
          height="34"
          rx="6"
          fill="#0B3D2E"
          stroke="#D4AF37"
          strokeWidth="2"
        />
        <rect x="25" y="13" width="14" height="6" rx="3" fill="#D4AF37" />
        <path
          d="M25 28L28.5 31.5L35 25"
          stroke="#D4AF37"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect x="24" y="36" width="16" height="3" rx="1.5" fill="#FAF6EB" opacity="0.9" />
        <rect x="24" y="42" width="11" height="3" rx="1.5" fill="#FAF6EB" opacity="0.7" />
        {/* Tiny warm dot */}
        <circle cx="45" cy="44" r="6" fill="#D4AF37" stroke="#FAF6EB" strokeWidth="2" />
        <path
          d="M45 41.5V44.2L46.8 45.2"
          stroke="#0B3D2E"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // offline_load
  return (
    <svg
      viewBox="0 0 140 120"
      className={sizeClass}
      role="img"
      aria-label="Ilustrasi lentera pesantren menunggu sambungan"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Arch window backdrop */}
      <path
        d="M26 102V56C26 30.5949 45.6995 10 70 10C94.3005 10 114 30.5949 114 56V102H26Z"
        className="fill-[#EDF6F1] dark:fill-[#122D24]"
      />
      {/* Gentle stars */}
      <circle cx="43" cy="36" r="2.2" fill="#D4AF37" />
      <circle cx="98" cy="30" r="2.8" fill="#D4AF37" />
      <circle cx="104" cy="44" r="1.8" fill="#D4AF37" opacity="0.7" />
      {/* Soft clouds */}
      <path
        d="M36 68C32.5 68 30 65.4 30 62.2C30 59.3 32.1 56.9 35 56.5C36.3 53.2 39.5 51 43.2 51C47.8 51 51.6 54.6 52 59.1C54.3 59.5 56 61.5 56 63.9C56 66.2 54.1 68 51.8 68H36Z"
        className="fill-[#FFFFFF] dark:fill-[#1E4336]"
        stroke="#D4AF37"
        strokeWidth="1.5"
      />
      <path
        d="M90 66C87.2 66 85 63.8 85 61C85 58.6 86.7 56.6 89 56.1C90.1 53.4 92.7 51.5 95.8 51.5C99.5 51.5 102.6 54.4 103 58.1C104.8 58.4 106.2 60 106.2 61.9C106.2 64.2 104.3 66 102 66H90Z"
        className="fill-[#FFFFFF] dark:fill-[#1E4336]"
        stroke="#D4AF37"
        strokeWidth="1.5"
      />
      {/* Ground shadow */}
      <ellipse cx="70" cy="102" rx="34" ry="5.5" className="fill-[#D4E6DC] dark:fill-[#0A1A14]" />
      {/* Hanging emerald & gold lantern */}
      <line x1="70" y1="10" x2="70" y2="30" stroke="#D4AF37" strokeWidth="2.5" />
      <path
        d="M58 38C58 31.3726 63.3726 26 70 26C76.6274 26 82 31.3726 82 38H58Z"
        fill="#0B3D2E"
        stroke="#D4AF37"
        strokeWidth="2"
      />
      <path
        d="M54 41L86 41L82 78C81.6 81.4 78.7 84 75.3 84H64.7C61.3 84 58.4 81.4 58 78L54 41Z"
        fill="#155742"
        stroke="#D4AF37"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      {/* Warm inner lantern glow */}
      <path
        d="M62 49C62 44.5817 65.5817 41 70 41C74.4183 41 78 44.5817 78 49V75H62V49Z"
        fill="#FAF6EB"
        opacity="0.92"
      />
      <path
        d="M70 53C70 53 75 59.2 75 63C75 65.7614 72.7614 68 70 68C67.2386 68 65 65.7614 65 63C65 59.2 70 53 70 53Z"
        fill="#D4AF37"
      />
      <rect x="61" y="84" width="18" height="7" rx="3.5" fill="#0B3D2E" stroke="#D4AF37" strokeWidth="1.8" />
    </svg>
  );
}

export interface FriendlyNoticeModalProps {
  open: boolean;
  variant: Exclude<FriendlyNoticeVariant, 'sync_pending'>;
  title: string;
  message: string;
  hint?: string;
  retryLabel?: string;
  closeLabel?: string;
  retrying?: boolean;
  onRetry?: () => void;
  onClose: () => void;
}

export function FriendlyNoticeModal({
  open,
  variant,
  title,
  message,
  hint,
  retryLabel = 'Coba Lagi',
  closeLabel = 'Tutup',
  retrying = false,
  onRetry,
  onClose,
}: FriendlyNoticeModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-[#07241B]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="friendly-notice-title"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-sm rounded-3xl bg-white dark:bg-[#0D201A] border border-[#DCE5E0] dark:border-[#234A3C] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="h-1.5 w-full bg-gradient-to-r from-[#0B3D2E] via-[#D4AF37] to-[#0B3D2E]"
          aria-hidden="true"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup pemberitahuan"
          className="absolute top-3.5 right-3.5 w-9 h-9 rounded-full flex items-center justify-center text-[#5A7269] dark:text-slate-300 hover:bg-[#EDF6F1] dark:hover:bg-[#17352B] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="px-6 pt-6 pb-6 text-center space-y-4">
          <FriendlyNoticeIllustration variant={variant} />

          <div className="space-y-1.5">
            <h2
              id="friendly-notice-title"
              className="font-display text-lg font-bold text-[#0B3D2E] dark:text-[#F5E6B3] leading-snug"
            >
              {title}
            </h2>
            <p className="text-sm text-[#354E45] dark:text-slate-200 leading-relaxed">
              {message}
            </p>
            {hint && (
              <p className="text-xs text-[#647B72] dark:text-slate-400 leading-relaxed pt-0.5">
                {hint}
              </p>
            )}
          </div>

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-5 py-2.5 rounded-xl border border-[#CBD7D1] dark:border-[#254A3D] bg-[#F7FAF8] dark:bg-[#0A1914] text-sm font-semibold text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#EAF4EF] dark:hover:bg-[#132B23] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              {closeLabel}
            </button>
            {onRetry && (
              <button
                type="button"
                disabled={retrying}
                onClick={onRetry}
                className="min-h-[42px] px-5 py-2.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] text-sm font-semibold text-white hover:bg-[#155742] dark:hover:bg-[#1B6A50] transition-colors inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
              >
                <RefreshCw className={`w-4 h-4 ${retrying ? 'animate-spin' : ''}`} />
                <span>{retrying ? 'Memuat...' : retryLabel}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export interface FriendlyNoticeBannerProps {
  title: string;
  message: string;
  variant?: FriendlyNoticeVariant;
  retryLabel?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}

export function FriendlyNoticeBanner({
  title,
  message,
  variant = 'sync_pending',
  retryLabel = 'Coba Lagi',
  onRetry,
  onDismiss,
}: FriendlyNoticeBannerProps) {
  return (
    <div
      role="status"
      className="rounded-2xl border border-[#E6D49B] dark:border-[#6A5824] bg-[#FCF8EC] dark:bg-[#1C2115] px-4 py-3 flex items-start gap-3 shadow-sm"
    >
      <FriendlyNoticeIllustration variant={variant} compact />
      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-bold text-[#0B3D2E] dark:text-[#F5E6B3] leading-snug">
            {title}
          </p>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Tutup pesan"
              className="p-1 -m-1 rounded-lg text-[#6B7E77] dark:text-slate-400 hover:bg-[#EFE7CD] dark:hover:bg-[#2B3322] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <p className="text-xs text-[#4A5E56] dark:text-slate-200 leading-relaxed">
          {message}
        </p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B3D2E] dark:text-[#D4AF37] hover:underline pt-0.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{retryLabel}</span>
          </button>
        )}
      </div>
    </div>
  );
}
