import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  Eye,
  EyeOff,
  Gauge,
  Palette,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import {
  getUserRoles,
  type TickerConfig,
  type TickerCustomItem,
  type TickerFontStyle,
  type TickerSpeed,
  type TickerTextColor,
  type UserAccount,
} from '../../shared/types';
import { apiRequest } from '../../lib/api';
import { Modal } from '../ui/Primitives';

export function canUserManageTicker(
  user?: Pick<UserAccount, 'role' | 'roles' | 'authenticatedRole'> | null
): boolean {
  if (!user) return false;
  if (
    user.role === 'dewan_pengasuh' ||
    user.role === 'superadmin' ||
    user.authenticatedRole === 'dewan_pengasuh' ||
    user.authenticatedRole === 'superadmin'
  ) {
    return true;
  }
  const roles = getUserRoles(user);
  return roles.includes('dewan_pengasuh') || roles.includes('superadmin');
}

export interface TickerNeonPreset {
  value: Exclude<TickerTextColor, 'random'>;
  label: string;
  glowColor: string;
  swatchClass: string;
}

export const TICKER_COLOR_PRESETS: TickerNeonPreset[] = [
  {
    value: '#A7F3D0',
    label: 'Mint Pucat',
    glowColor: '#34D399',
    swatchClass: 'bg-[#A7F3D0]',
  },
  {
    value: '#FFFFFF',
    label: 'Putih Bersih',
    glowColor: '#A7F3D0',
    swatchClass: 'bg-white',
  },
  {
    value: '#FFD700',
    label: 'Emas',
    glowColor: '#D4AF37',
    swatchClass: 'bg-[#FFD700]',
  },
  {
    value: '#00FF88',
    label: 'Hijau Mint',
    glowColor: '#10B981',
    swatchClass: 'bg-[#00FF88]',
  },
  {
    value: '#00F5FF',
    label: 'Sian',
    glowColor: '#06B6D4',
    swatchClass: 'bg-[#00F5FF]',
  },
  {
    value: '#38BDF8',
    label: 'Biru Langit',
    glowColor: '#0284C7',
    swatchClass: 'bg-[#38BDF8]',
  },
];

const LEGACY_NEON_MAP: Record<string, TickerTextColor> = {
  '#D1FAE5': '#A7F3D0',
  '#D4AF37': '#FFD700',
  '#6EE7B7': '#00FF88',
  '#7DD3FC': '#00F5FF',
};

export function normalizeTickerNeonColor(color?: string | null): TickerTextColor {
  const trimmed = (color ?? '').trim();
  if (trimmed.toLowerCase() === 'random') return 'random';
  const upper = trimmed.toUpperCase();
  if (upper in LEGACY_NEON_MAP) {
    return LEGACY_NEON_MAP[upper];
  }
  const matched = TICKER_COLOR_PRESETS.find((p) => p.value === upper);
  return matched ? matched.value : '#A7F3D0';
}

export function getTickerNeonStyle(color?: string | null): {
  color: string;
  textShadow: string;
} {
  const resolved = normalizeTickerNeonColor(color);
  const preset =
    resolved === 'random'
      ? TICKER_COLOR_PRESETS[0]
      : TICKER_COLOR_PRESETS.find((p) => p.value === resolved) ?? TICKER_COLOR_PRESETS[0];
  if (preset.value === '#A7F3D0') {
    return {
      color: '#A7F3D0',
      textShadow: '0 0 2px #34D39955, 0 0 5px #10B98133',
    };
  }
  return {
    color: preset.value,
    textShadow: `0 0 2px ${preset.value}66, 0 0 6px ${preset.glowColor}40`,
  };
}

export function useActiveTickerNeonStyle(configuredColor?: string | null): {
  color: string;
  textShadow: string;
  transition: string;
} {
  const normalized = normalizeTickerNeonColor(configuredColor);
  const [randomIdx, setRandomIdx] = useState<number>(0);

  useEffect(() => {
    if (normalized !== 'random') return;
    const intervalId = window.setInterval(() => {
      setRandomIdx((prev) => {
        const count = TICKER_COLOR_PRESETS.length;
        if (count <= 1) return 0;
        let next = Math.floor(Math.random() * count);
        if (next === prev) {
          next = (prev + 1 + Math.floor(Math.random() * (count - 1))) % count;
        }
        return next;
      });
    }, 8000);
    return () => window.clearInterval(intervalId);
  }, [normalized]);

  return useMemo(() => {
    const activeHex =
      normalized === 'random'
        ? TICKER_COLOR_PRESETS[randomIdx]?.value ?? '#A7F3D0'
        : normalized;
    const base = getTickerNeonStyle(activeHex);
    return {
      ...base,
      transition: 'color 1.2s ease, text-shadow 1.2s ease',
    };
  }, [normalized, randomIdx]);
}

export const TICKER_FONT_OPTIONS: Array<{
  value: TickerFontStyle;
  label: string;
  sampleClass: string;
}> = [
  { value: 'modern', label: 'Modern', sampleClass: 'font-sans font-medium' },
  { value: 'serif', label: 'Klasik', sampleClass: 'font-serif font-medium' },
  { value: 'bold', label: 'Tegas', sampleClass: 'font-display font-bold tracking-wide' },
  { value: 'italic', label: 'Mutiara Hikmah', sampleClass: 'font-serif italic font-medium' },
];

export const TICKER_SPEED_OPTIONS: Array<{
  value: TickerSpeed;
  label: string;
  pxPerSec: number;
}> = [
  { value: 'tenang', label: 'Tenang (Lambat)', pxPerSec: 28 },
  { value: 'normal', label: 'Normal', pxPerSec: 45 },
  { value: 'cepat', label: 'Cepat', pxPerSec: 72 },
];

export function getTickerFontClass(style: TickerFontStyle): string {
  return TICKER_FONT_OPTIONS.find((f) => f.value === style)?.sampleClass ?? 'font-sans font-medium';
}

export function getTickerSpeedPx(speed: TickerSpeed): number {
  return TICKER_SPEED_OPTIONS.find((s) => s.value === speed)?.pxPerSec ?? 45;
}

interface TickerManagerModalProps {
  open: boolean;
  onClose: () => void;
  config: TickerConfig | null;
  onSaved: (nextConfig: TickerConfig) => void;
}

export const TickerManagerModal: React.FC<TickerManagerModalProps> = ({
  open,
  onClose,
  config,
  onSaved,
}) => {
  const [customItems, setCustomItems] = useState<TickerCustomItem[]>([]);
  const [textColor, setTextColor] = useState<TickerTextColor>('#A7F3D0');
  const [fontStyle, setFontStyle] = useState<TickerFontStyle>('modern');
  const [speed, setSpeed] = useState<TickerSpeed>('normal');

  const [newText, setNewText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Live Preview GPU translate3d animation
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const previewSetRef = useRef<HTMLDivElement | null>(null);
  const previewTrackRef = useRef<HTMLDivElement | null>(null);
  const previewOffsetRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setCustomItems(config?.customItems ?? []);
    setTextColor(normalizeTickerNeonColor(config?.textColor));
    setFontStyle(config?.fontStyle ?? 'modern');
    setSpeed(config?.speed ?? 'normal');
    setNewText('');
    setEditingId(null);
    setEditingText('');
    setErrorMsg(null);
  }, [open, config]);

  const activePreviewItems = useMemo(() => {
    const active = customItems.filter((item) => item.active && item.text.trim().length > 0);
    if (active.length > 0) return active.map((i) => i.text);
    return [
      'Pondok Pesantren Al-Hikam Kemayoran, Bangkalan — Contoh tampilan teks berjalan aktif.',
    ];
  }, [customItems]);

  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let lastTs = performance.now();
    previewOffsetRef.current = 0;

    const step = (ts: number) => {
      const track = previewTrackRef.current;
      const single = previewSetRef.current;
      const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
      lastTs = ts;
      if (track && single) {
        const loopWidth = single.offsetWidth;
        if (loopWidth > 0) {
          previewOffsetRef.current += getTickerSpeedPx(speed) * dt;
          if (previewOffsetRef.current >= loopWidth) {
            previewOffsetRef.current -= loopWidth;
          }
          track.style.transform = `translate3d(-${previewOffsetRef.current.toFixed(2)}px, 0, 0)`;
        }
      }
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, speed, activePreviewItems, fontStyle]);

  const handleAddItem = () => {
    const trimmed = newText.trim();
    if (!trimmed) return;
    const nowIso = new Date().toISOString();
    const created: TickerCustomItem = {
      id: `tck-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      text: trimmed.slice(0, 260),
      active: true,
      createdAt: nowIso,
      updatedBy: 'Dewan Pengasuh',
    };
    setCustomItems((prev) => [created, ...prev]);
    setNewText('');
    setErrorMsg(null);
  };

  const handleStartEdit = (item: TickerCustomItem) => {
    setEditingId(item.id);
    setEditingText(item.text);
  };

  const handleConfirmEdit = (id: string) => {
    const trimmed = editingText.trim();
    if (!trimmed) return;
    setCustomItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, text: trimmed.slice(0, 260) } : item))
    );
    setEditingId(null);
    setEditingText('');
  };

  const handleToggleItem = (id: string) => {
    setCustomItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, active: !item.active } : item))
    );
  };

  const handleDeleteItem = (id: string) => {
    setCustomItems((prev) => prev.filter((item) => item.id !== id));
    if (editingId === id) {
      setEditingId(null);
      setEditingText('');
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ data: TickerConfig }>('/api/ticker-config', {
        method: 'PUT',
        body: {
          customItems,
          textColor,
          fontStyle,
          speed,
        },
      });
      onSaved(res.data);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan pengaturan teks berjalan.'
      );
    } finally {
      setSaving(false);
    }
  };

  const fontClass = getTickerFontClass(fontStyle);
  const previewNeonStyle = useActiveTickerNeonStyle(textColor);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Kelola Teks Berjalan & Mutiara Hikmah"
      subtitle="Atur teks pengingat, dawuh hikmah, serta warna, gaya huruf, dan kecepatan ticker di seluruh portal."
      maxWidth="max-w-2xl"
    >
      <div className="space-y-5">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/60 text-xs font-medium text-rose-700 dark:text-rose-200">
            {errorMsg}
          </div>
        )}

        {/* Live Preview Box */}
        <div className="rounded-2xl bg-gradient-to-r from-[#082C21] via-[#0B3D2E] to-[#114A38] border border-[#D4AF37]/45 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#F7E08E]">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
              Pratinjau Langsung Pita Berjalan
            </span>
            <span className="text-[10px] font-mono text-[#CFE5DA]">
              {TICKER_SPEED_OPTIONS.find((s) => s.value === speed)?.label}
            </span>
          </div>

          <div
            ref={previewContainerRef}
            className="overflow-hidden rounded-xl bg-[#06211A]/95 border border-[#D4AF37]/40 px-3 py-2"
          >
            <div
              ref={previewTrackRef}
              className="flex w-max items-center will-change-transform [backface-visibility:hidden]"
            >
              {[0, 1].map((copyIdx) => (
                <div
                  key={copyIdx}
                  ref={copyIdx === 0 ? previewSetRef : undefined}
                  aria-hidden={copyIdx > 0}
                  className="flex items-center shrink-0"
                >
                  {activePreviewItems.map((text, idx) => (
                    <span
                      key={`${copyIdx}-${idx}`}
                      style={previewNeonStyle}
                      className={`inline-flex items-center shrink-0 whitespace-nowrap text-xs sm:text-[13px] ${fontClass}`}
                    >
                      <span>{text}</span>
                      <span
                        className="px-3 text-[#FFD700] not-italic font-normal [text-shadow:0_0_4px_#D4AF3755]"
                        aria-hidden="true"
                      >
                        ✦
                      </span>
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Pengaturan Tampilan Ticker */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Pilihan Warna Neon (6 Warna 2x3 + Mode Acak Bergantian) */}
          <div className="rounded-xl border border-[#DCE6E1] dark:border-[#1E3B31] bg-[#F8FBF9] dark:bg-[#0A1914] p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#0B3D2E] dark:text-emerald-200">
              <Palette className="w-3.5 h-3.5 text-[#B88A24] dark:text-[#D4AF37]" />
              <span>Warna Neon</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {TICKER_COLOR_PRESETS.map((preset) => {
                const selected = textColor === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setTextColor(preset.value)}
                    title={preset.label}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                      selected
                        ? 'bg-[#0B3D2E] text-white border-[#D4AF37] shadow-xs'
                        : 'bg-[#08261D] text-emerald-50/90 hover:text-white border-[#1C4D3D]'
                    }`}
                  >
                    <span
                      className={`w-3 h-3 rounded-full border border-white/40 shrink-0 ${preset.swatchClass}`}
                      style={{
                        boxShadow: `0 0 3px ${preset.value}80, 0 0 6px ${preset.glowColor}50`,
                      }}
                    />
                    <span className="truncate">{preset.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setTextColor('random')}
              className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                textColor === 'random'
                  ? 'bg-[#0B3D2E] text-[#FDE68A] border-[#D4AF37] shadow-xs'
                  : 'bg-[#08261D] text-emerald-100/90 hover:text-white border-[#1C4D3D]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
              <span>✨ Acak Bergantian (Otomatis)</span>
            </button>
          </div>

          {/* Pilihan Gaya Huruf */}
          <div className="rounded-xl border border-[#DCE6E1] dark:border-[#1E3B31] bg-[#F8FBF9] dark:bg-[#0A1914] p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#0B3D2E] dark:text-emerald-200">
              <Type className="w-3.5 h-3.5 text-[#B88A24] dark:text-[#D4AF37]" />
              <span>Gaya Huruf</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {TICKER_FONT_OPTIONS.map((opt) => {
                const selected = fontStyle === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setFontStyle(opt.value)}
                    className={`px-2 py-1.5 rounded-lg text-[11px] border transition cursor-pointer text-center ${opt.sampleClass} ${
                      selected
                        ? 'bg-[#0B3D2E] text-[#F5DC87] border-[#D4AF37]'
                        : 'bg-white dark:bg-[#0D201A] text-[#284037] dark:text-slate-200 border-[#CBD7D1] dark:border-[#214237]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Pilihan Kecepatan */}
          <div className="rounded-xl border border-[#DCE6E1] dark:border-[#1E3B31] bg-[#F8FBF9] dark:bg-[#0A1914] p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#0B3D2E] dark:text-emerald-200">
              <Gauge className="w-3.5 h-3.5 text-[#B88A24] dark:text-[#D4AF37]" />
              <span>Kecepatan Pita</span>
            </div>
            <div className="space-y-1.5">
              {TICKER_SPEED_OPTIONS.map((opt) => {
                const selected = speed === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSpeed(opt.value)}
                    className={`w-full px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer text-left flex items-center justify-between ${
                      selected
                        ? 'bg-[#0B3D2E] text-[#F5DC87] border-[#D4AF37]'
                        : 'bg-white dark:bg-[#0D201A] text-[#284037] dark:text-slate-200 border-[#CBD7D1] dark:border-[#214237]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {selected && <Check className="w-3.5 h-3.5 text-[#D4AF37]" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Tambah Mutiara Hikmah / Info Bebas */}
        <div className="space-y-2">
          <label className="block text-xs font-bold text-[#0B3D2E] dark:text-emerald-200">
            Tambah Mutiara Hikmah / Info Pondok Bebas
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              maxLength={260}
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddItem();
                }
              }}
              placeholder="Contoh: Dawuh Pengasuh — Jagalah salat berjamaah & adab kepada guru..."
              className="flex-1 px-3 py-2 text-sm rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none focus:border-[#0B3D2E] dark:focus:border-[#D4AF37]"
            />
            <button
              type="button"
              onClick={handleAddItem}
              disabled={!newText.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#134E3D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>Tambah Teks</span>
            </button>
          </div>
        </div>

        {/* Daftar Item Teks Berjalan */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-[#0B3D2E] dark:text-emerald-200">
              Daftar Mutiara Hikmah &amp; Info ({customItems.length})
            </span>
            <span className="text-[11px] text-[#597067] dark:text-slate-400">
              {customItems.filter((i) => i.active).length} tayang aktif
            </span>
          </div>

          {customItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#CBD7D1] dark:border-[#214237] p-4 text-center text-xs text-[#597067] dark:text-slate-400">
              Belum ada teks mutiara hikmah khusus. Tambahkan teks baru di atas.
            </div>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {customItems.map((item) => {
                const isEditing = editingId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3 transition ${
                      item.active
                        ? 'bg-white dark:bg-[#0A1914] border-[#DCE6E1] dark:border-[#1E3B31]'
                        : 'bg-slate-50/70 dark:bg-[#081511] border-slate-200/70 dark:border-[#162C24] opacity-75'
                    }`}
                  >
                    {isEditing ? (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          maxLength={260}
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-[#0B3D2E]/40 dark:border-[#D4AF37]/50 bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-emerald-200/50 dark:caret-amber-400 focus:outline-none"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleConfirmEdit(item.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0B3D2E] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            <Check className="w-3 h-3 text-[#D4AF37]" />
                            Simpan
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#214237] text-[11px] font-medium cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                            Batal
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-[#14241E] dark:text-slate-100 leading-relaxed">
                            {item.text}
                          </p>
                          <div className="mt-1 flex items-center gap-2 text-[10px] text-[#647D73] dark:text-slate-400">
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded font-semibold ${
                                item.active
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {item.active ? 'Aktif Tayang' : 'Disembunyikan'}
                            </span>
                            <span>Oleh: {item.updatedBy}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleItem(item.id)}
                            title={item.active ? 'Sembunyikan dari ticker' : 'Aktifkan di ticker'}
                            className="p-1.5 rounded-lg border border-[#DCE6E1] dark:border-[#214237] hover:bg-[#EDF5F0] dark:hover:bg-[#132B23] text-[#0B3D2E] dark:text-emerald-200 cursor-pointer"
                          >
                            {item.active ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEdit(item)}
                            title="Edit teks"
                            className="p-1.5 rounded-lg border border-[#DCE6E1] dark:border-[#214237] hover:bg-[#EDF5F0] dark:hover:bg-[#132B23] text-[#0B3D2E] dark:text-emerald-200 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(item.id)}
                            title="Hapus teks"
                            className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-600 dark:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E6EEE9] dark:border-[#19332A]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#284037] dark:text-slate-200 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#134E3D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Pengaturan Ticker'}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default TickerManagerModal;
