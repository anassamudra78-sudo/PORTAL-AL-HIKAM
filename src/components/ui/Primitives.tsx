import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Award,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Info,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react';
import { useBackLayer } from '../../lib/backNavigation';

export function BackToBerandaButton({
  onClick,
  label = 'Kembali ke Beranda',
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <div className="pt-2 mt-2 mb-3">
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] hover:border-[#0B3D2E]/40 dark:hover:border-[#D4AF37]/50 hover:bg-[#EDF5F0] dark:hover:bg-[#132B23] text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200 shadow-xs light-card-shadow transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </button>
    </div>
  );
}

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
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between pb-6 border-b border-[#C6D8CE] dark:border-[#1E3B31]">
      <div className="min-w-0">
        <h1 className="font-display text-2xl sm:text-[26px] font-bold tracking-tight text-[#0C3B2E] dark:text-emerald-100 text-balance">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1.5 text-sm text-[#4C635A] dark:text-slate-300 max-w-2xl leading-relaxed">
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
  icon: CustomIcon,
  onClick,
  sizeVariant = 'default',
}: {
  label: string;
  value: string | number;
  detail?: string;
  accent?:
    | 'default'
    | 'info'
    | 'blue'
    | 'emerald'
    | 'teal'
    | 'gold'
    | 'amber'
    | 'warning'
    | 'purple'
    | 'danger';
  icon?: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
  sizeVariant?: 'default' | 'stat4';
}) {
  const theme =
    accent === 'emerald'
      ? {
          card: 'bg-gradient-to-br from-[#0B3D2E] to-[#155742] border-[#0B3D2E] text-white',
          iconWrap: 'bg-white/15 text-emerald-100',
          value: 'text-white',
          label: 'text-emerald-100/95',
          detail: 'text-emerald-100/85',
          FallbackIcon: TrendingUp,
        }
      : accent === 'teal'
      ? {
          card: 'bg-gradient-to-br from-teal-700 to-cyan-600 border-teal-600 text-white',
          iconWrap: 'bg-white/20 text-teal-50',
          value: 'text-white',
          label: 'text-teal-50/95',
          detail: 'text-teal-50/85',
          FallbackIcon: TrendingUp,
        }
      : accent === 'amber' || accent === 'gold' || accent === 'warning'
      ? {
          card: 'bg-gradient-to-br from-amber-600 to-orange-500 border-amber-500 text-white',
          iconWrap: 'bg-white/20 text-amber-50',
          value: 'text-white',
          label: 'text-amber-50/95',
          detail: 'text-amber-50/85',
          FallbackIcon: Award,
        }
      : accent === 'purple'
      ? {
          card: 'bg-gradient-to-br from-violet-700 to-purple-600 border-violet-600 text-white',
          iconWrap: 'bg-white/20 text-violet-50',
          value: 'text-white',
          label: 'text-violet-50/95',
          detail: 'text-violet-50/85',
          FallbackIcon: Award,
        }
      : accent === 'danger'
      ? {
          card: 'bg-gradient-to-br from-rose-700 to-red-600 border-rose-600 text-white',
          iconWrap: 'bg-white/20 text-rose-50',
          value: 'text-white',
          label: 'text-rose-50/95',
          detail: 'text-rose-50/85',
          FallbackIcon: AlertTriangle,
        }
      : {
          card: 'bg-gradient-to-br from-blue-700 to-indigo-600 border-blue-600 text-white',
          iconWrap: 'bg-white/20 text-blue-50',
          value: 'text-white',
          label: 'text-blue-50/95',
          detail: 'text-blue-50/85',
          FallbackIcon: BarChart3,
        };

  const Icon = CustomIcon ?? theme.FallbackIcon;
  const isStat4 = sizeVariant === 'stat4';
  const paddingClass = isStat4 ? 'p-3.5 md:p-5' : 'p-3.5';
  const labelTextClass = isStat4 ? 'text-xs md:text-sm' : 'text-[11px] sm:text-xs';
  const valueTextClass = isStat4 ? 'text-xl md:text-2xl' : 'text-lg sm:text-2xl';

  const content = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className={`${labelTextClass} font-semibold leading-snug ${theme.label}`}>
          {label}
        </div>
        <div
          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${theme.iconWrap}`}
          aria-hidden="true"
        >
          <Icon className="w-4 h-4" />
        </div>
      </div>
      <div className="flex items-baseline justify-between gap-1.5">
        <div
          className={`font-display ${valueTextClass} font-bold tabular-nums tracking-tight leading-tight ${theme.value}`}
        >
          {value}
        </div>
        {onClick && !detail && (
          <ChevronRight
            className="w-4 h-4 text-white/80 shrink-0 group-hover:translate-x-0.5 transition-transform"
            aria-hidden="true"
          />
        )}
      </div>
      {detail && (
        <div className="flex items-center justify-between gap-1.5">
          <div className={`text-[11px] leading-snug line-clamp-2 ${theme.detail}`}>{detail}</div>
          {onClick && (
            <ChevronRight
              className="w-3.5 h-3.5 text-white/80 shrink-0 group-hover:translate-x-0.5 transition-transform"
              aria-hidden="true"
            />
          )}
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`group w-full min-w-0 text-left border rounded-2xl ${paddingClass} shadow-sm flex flex-col justify-between gap-1.5 transition-[transform,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] transform-gpu cursor-pointer hover:shadow-lg hover:-translate-y-0.5 active:scale-[0.985] ${theme.card}`}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={`min-w-0 border rounded-2xl ${paddingClass} shadow-sm flex flex-col justify-between gap-1.5 ${theme.card}`}
    >
      {content}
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
    <section className="min-w-0 bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] rounded-2xl shadow-xs light-card-shadow overflow-hidden">
      {(title || action) && (
        <div className="px-4 sm:px-5 py-4 border-b border-[#E2ECE6] dark:border-[#19332A] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            {title && (
              <h2 className="font-display text-base font-semibold text-[#0B3D2E] dark:text-emerald-100">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="text-xs text-[#597067] dark:text-slate-300 mt-0.5 leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={noPadding ? 'min-w-0' : 'min-w-0 p-4 sm:p-5'}>{children}</div>
    </section>
  );
}

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  cellClassName?: string;
  render: (row: T, index: number) => React.ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
}: {
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
}) {
  return (
    <div className="w-full overflow-x-auto overscroll-x-contain">
      <table className="w-full text-left border-collapse text-xs">
        <thead>
          <tr className="border-b border-[#D3E2DA] dark:border-[#1E3B31] bg-[#F2F7F4] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
            {columns.map((col) => (
              <th
                key={col.key}
                className={`py-3 px-4 whitespace-nowrap ${
                  col.align === 'right'
                    ? 'text-right'
                    : col.align === 'center'
                    ? 'text-center'
                    : 'text-left'
                }`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E2ECE6] dark:divide-[#19332A]">
          {rows.map((row, idx) => (
            <tr
              key={rowKey(row, idx)}
              className="hover:bg-[#F2F7F4] dark:hover:bg-[#122921] dark:text-slate-200 align-top"
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`py-3.5 px-4 break-words ${
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                      ? 'text-center'
                      : 'text-left'
                  } ${col.cellClassName ?? ''}`}
                >
                  {col.render(row, idx)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
    success: { color: 'text-[#157347] dark:text-emerald-400', Icon: CheckCircle2 },
    warning: { color: 'text-[#9A6700] dark:text-amber-400', Icon: Clock },
    danger: { color: 'text-[#B91C1C] dark:text-rose-400', Icon: XCircle },
    info: { color: 'text-[#0B3D2E] dark:text-emerald-300', Icon: Info },
    neutral: { color: 'text-[#526B61] dark:text-slate-300', Icon: AlertCircle },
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
      ? 'bg-[#C99A2E] dark:bg-[#D4AF37]'
      : tone === 'muted'
      ? 'bg-[#6F8F82]'
      : 'bg-[#1C6B54] dark:bg-emerald-500';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-[#1F352D] dark:text-slate-200 font-medium truncate">{label}</span>
        <span className="font-mono text-xs text-[#4C635A] dark:text-slate-300 tabular-nums shrink-0">
          {valueLabel}
        </span>
      </div>
      <div className="h-2.5 w-full bg-[#EAF1ED] dark:bg-[#152E25] rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

let activeScrollLocks = 0;

export function resetBodyScrollLock() {
  activeScrollLocks = 0;
  if (typeof document === 'undefined') return;
  document.body.style.overflow = '';
  document.body.style.overscrollBehavior = '';
  document.documentElement.style.overflow = '';
  document.documentElement.style.overscrollBehavior = '';
}

export function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;

    activeScrollLocks += 1;
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
    document.documentElement.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'none';

    return () => {
      activeScrollLocks = Math.max(0, activeScrollLocks - 1);
      if (activeScrollLocks === 0) {
        document.body.style.overflow = '';
        document.body.style.overscrollBehavior = '';
        document.documentElement.style.overflow = '';
        document.documentElement.style.overscrollBehavior = '';
      }
    };
  }, [active]);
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
  useBodyScrollLock(open);
  useBackLayer(open, onClose, 'modal');

  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-2.5 sm:p-4 bg-black/60 overflow-y-auto overscroll-contain touch-pan-y"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`relative z-10 w-full ${maxWidth} max-h-[90dvh] overflow-y-auto overflow-x-hidden my-auto bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] rounded-2xl shadow-xl flex flex-col opacity-100 transform-none`}
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div className="shrink-0 sticky top-0 z-10 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-[#D3E2DA] dark:border-[#19332A] flex items-start justify-between gap-3 bg-[#F2F7F4] dark:bg-[#0A1914]">
          <div className="min-w-0">
            <h3 className="font-display text-base sm:text-lg font-bold text-[#0B3D2E] dark:text-emerald-100 leading-snug">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-[#597067] dark:text-slate-300 mt-0.5 leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#526B61] dark:text-slate-300 hover:bg-[#EDF4F0] dark:hover:bg-[#153027] hover:text-[#0B3D2E] dark:hover:text-white transition-colors cursor-pointer shrink-0"
            aria-label="Tutup dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-6 min-w-0">
          {children}
        </div>
      </div>
    </div>,
    document.body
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
      <div className="font-display text-sm font-semibold text-[#0B3D2E] dark:text-emerald-100">
        {title}
      </div>
      <p className="mt-1 text-xs text-[#597067] dark:text-slate-300 max-w-md mx-auto leading-relaxed">
        {description}
      </p>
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
          className="h-12 rounded-2xl bg-[#EDF3F0] dark:bg-[#132B23] animate-pulse"
        />
      ))}
    </div>
  );
}

/**
 * Renders a real scannable SVG QR code for santri cards & gate scanners.
 */
export function DeterministicQR({
  value,
  size = 112,
}: {
  value: string;
  size?: number;
}) {
  const safeValue = (value || 'ALHIKAM-QR').trim() || 'ALHIKAM-QR';
  const qr = QRCode.create(safeValue, { errorCorrectionLevel: 'M' });
  const moduleCount = qr.modules.size;
  const margin = 2;
  const totalModules = moduleCount + margin * 2;
  const cells: boolean[][] = Array.from({ length: moduleCount }, (_, r) =>
    Array.from({ length: moduleCount }, (_, c) => Boolean(qr.modules.get(r, c)))
  );

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${totalModules} ${totalModules}`}
      shapeRendering="crispEdges"
      className="bg-white border border-[#DCE5E0] rounded-md shrink-0"
      role="img"
      aria-label={`QR Code ${safeValue}`}
    >
      <rect x={0} y={0} width={totalModules} height={totalModules} fill="#FFFFFF" />
      {cells.map((row, r) =>
        row.map((filled, c) =>
          filled ? (
            <rect
              key={`${r}-${c}`}
              x={c + margin}
              y={r + margin}
              width={1}
              height={1}
              fill="#0C3B2E"
            />
          ) : null
        )
      )}
    </svg>
  );
}

export interface CustomSelectOption {
  value: string;
  label: string;
}

export function CustomSelect({
  id,
  value,
  onChange,
  options,
  placeholder = 'Pilih opsi',
  disabled = false,
  ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const selectedOption = options.find((opt) => opt.value === value);
  useBackLayer(open, () => setOpen(false), 'select');

  useEffect(() => {
    if (!open) return;

    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full h-11 rounded-xl bg-[#F2F7F4] dark:bg-[#0A1914] border border-[#C6D8CE] dark:border-[#214237] px-3.5 text-sm text-left flex items-center justify-between gap-2 transition-all cursor-pointer focus:outline-none focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:ring-4 focus:ring-[#0B3D2E]/15 dark:focus:ring-[#D4AF37]/15 disabled:bg-[#E7EFEA] dark:disabled:bg-[#08130F] disabled:text-slate-400 dark:disabled:text-slate-500 disabled:cursor-not-allowed"
      >
        <span
          className={`truncate ${
            selectedOption
              ? 'text-[#14241E] dark:text-slate-100'
              : 'text-slate-400 dark:text-slate-500'
          }`}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
            open
              ? 'rotate-180 text-[#0B3D2E] dark:text-[#E8C55A]'
              : 'text-[#597067] dark:text-slate-500'
          }`}
          aria-hidden="true"
        />
      </button>

      {open && !disabled && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 mt-1.5 z-50 max-h-56 overflow-y-auto rounded-xl bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#214237] shadow-xl py-1 text-sm text-[#14241E] dark:text-slate-100 animate-modal-pop-in"
        >
          {options.length === 0 ? (
            <li className="px-3.5 py-2.5 text-xs text-slate-400 dark:text-slate-500">
              {placeholder}
            </li>
          ) : (
            options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <li key={opt.value} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#E2F2E9] dark:bg-emerald-950/70 font-semibold text-[#0B3D2E] dark:text-[#E8C55A]'
                        : 'text-[#14241E] dark:text-slate-200 hover:bg-[#F2F7F4] dark:hover:bg-[#132B23]'
                    }`}
                  >
                    <span className="leading-snug line-clamp-2">{opt.label}</span>
                    {isSelected && (
                      <Check
                        className="w-4 h-4 text-[#0B3D2E] dark:text-[#E8C55A] shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}

