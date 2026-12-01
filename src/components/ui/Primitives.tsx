import React, { useEffect } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  X,
  XCircle,
} from 'lucide-react';

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between pb-6 border-b border-[#E3EAE6]">
      <div className="min-w-0">
        <h1 className="font-display text-2xl sm:text-[26px] font-bold tracking-tight text-[#0C3B2E] text-balance">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1.5 text-sm text-[#4C635A] max-w-2xl leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
    </div>
  );
}

export function MetricTile({
  label,
  value,
  detail,
  accent = 'default',
}: {
  label: string;
  value: string | number;
  detail?: string;
  accent?: 'default' | 'emerald' | 'gold' | 'danger';
}) {
  const valueColor =
    accent === 'emerald'
      ? 'text-[#0C3B2E]'
      : accent === 'gold'
      ? 'text-[#9A721A]'
      : accent === 'danger'
      ? 'text-[#B91C1C]'
      : 'text-[#14241E]';

  return (
    <div className="bg-white border border-[#DCE5E0] rounded-lg p-5 flex flex-col justify-between gap-2">
      <div className="text-xs font-medium text-[#526B61]">{label}</div>
      <div className={`font-display text-2xl font-bold tabular-nums tracking-tight ${valueColor}`}>
        {value}
      </div>
      {detail && <div className="text-xs text-[#647D73]">{detail}</div>}
    </div>
  );
}

export function DataPanel({
  title,
  subtitle,
  action,
  children,
  noPadding = false,
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  noPadding?: boolean;
}) {
  return (
    <section className="bg-white border border-[#DCE5E0] rounded-lg overflow-hidden">
      {(title || action) && (
        <div className="px-5 py-4 border-b border-[#E7EEEA] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {title && (
              <h2 className="font-display text-base font-semibold text-[#0C3B2E]">
                {title}
              </h2>
            )}
            {subtitle && <p className="text-xs text-[#597067] mt-0.5">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={noPadding ? '' : 'p-5'}>{children}</div>
    </section>
  );
}

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function StatusIndicator({
  label,
  tone,
}: {
  label: string;
  tone: StatusTone;
}) {
  const styles: Record<StatusTone, { color: string; Icon: typeof CheckCircle2 }> = {
    success: { color: 'text-[#157347]', Icon: CheckCircle2 },
    warning: { color: 'text-[#9A6700]', Icon: Clock },
    danger: { color: 'text-[#B91C1C]', Icon: XCircle },
    info: { color: 'text-[#0C3B2E]', Icon: Info },
    neutral: { color: 'text-[#526B61]', Icon: AlertCircle },
  };
  const { color, Icon } = styles[tone];

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function HorizontalBarStat({
  label,
  valueLabel,
  percentage,
  tone = 'emerald',
}: {
  label: string;
  valueLabel: string;
  percentage: number;
  tone?: 'emerald' | 'gold' | 'muted';
}) {
  const clamped = Math.max(0, Math.min(100, percentage));
  const barColor =
    tone === 'gold'
      ? 'bg-[#C99A2E]'
      : tone === 'muted'
      ? 'bg-[#6F8F82]'
      : 'bg-[#1C6B54]';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-[#1F352D] font-medium truncate">{label}</span>
        <span className="font-mono text-xs text-[#4C635A] tabular-nums shrink-0">
          {valueLabel}
        </span>
      </div>
      <div className="h-2 w-full bg-[#EAF1ED] rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#06211A]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} bg-white border border-[#DCE5E0] rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col`}
      >
        <div className="px-6 py-4 border-b border-[#E7EEEA] flex items-start justify-between gap-4 bg-[#FBFDFC]">
          <div>
            <h3 className="font-display text-lg font-bold text-[#0C3B2E]">{title}</h3>
            {subtitle && <p className="text-xs text-[#597067] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#526B61] hover:bg-[#EDF4F0] hover:text-[#0C3B2E] transition-colors cursor-pointer"
            aria-label="Tutup dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-10 px-6 text-center">
      <div className="font-display text-sm font-semibold text-[#0C3B2E]">{title}</div>
      <p className="mt-1 text-xs text-[#597067] max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" aria-busy="true" aria-label="Memuat data">
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="h-10 rounded-md bg-[#EDF3F0] animate-pulse"
        />
      ))}
    </div>
  );
}

/**
 * Renders a deterministic scannable-style SVG QR matrix for simulated santri cards.
 */
export function DeterministicQR({
  value,
  size = 112,
}: {
  value: string;
  size?: number;
}) {
  const grid = 15;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const cells: boolean[][] = Array.from({ length: grid }, (_, r) =>
    Array.from({ length: grid }, (_, c) => {
      const inFinder =
        (r < 5 && c < 5) || (r < 5 && c >= grid - 5) || (r >= grid - 5 && c < 5);
      if (inFinder) {
        const lr = r >= grid - 5 ? r - (grid - 5) : r;
        const lc = c >= grid - 5 ? c - (grid - 5) : c;
        if (lr === 0 || lr === 4 || lc === 0 || lc === 4) return true;
        if (lr >= 2 && lr <= 2 && lc >= 2 && lc <= 2) return true;
        return false;
      }
      const bit = ((hash + r * 31 + c * 17 + r * c * 7) >>> 0) % 11;
      return bit < 5;
    })
  );

  const cellSize = size / grid;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="bg-white p-2 border border-[#DCE5E0] rounded-md shrink-0"
      role="img"
      aria-label={`QR Code Simulasi ${value}`}
    >
      {cells.map((row, r) =>
        row.map((filled, c) =>
          filled ? (
            <rect
              key={`${r}-${c}`}
              x={c * cellSize}
              y={r * cellSize}
              width={cellSize + 0.2}
              height={cellSize + 0.2}
              fill="#0C3B2E"
            />
          ) : null
        )
      )}
    </svg>
  );
}
