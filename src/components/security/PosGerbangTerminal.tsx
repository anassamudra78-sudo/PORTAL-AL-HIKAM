import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  LogIn,
  LogOut,
  QrCode,
  RefreshCw,
  ScanFace,
  Search,
  Settings2,
  ShieldCheck,
  SwitchCamera,
  Trash2,
  Users,
  VideoOff,
  X,
} from 'lucide-react';
import type {
  AuditLogRecord,
  ModeLiburanConfig,
  MonitoringLiburanResponse,
  PerizinanRecord,
  SantriRecord,
  UserAccount,
} from '../../shared/types';
import { apiRequest, deleteSantriFaceByStaff, enrollSantriFaceByStaff } from '../../lib/api';
import {
  ensureNeuralFaceModelsLoaded,
  extractFaceCaptureFromVideo,
  type FaceModelLoadState,
  getNormalizedSamplesForSantri,
  isLegacyCanvasFaceProfile,
  isValidFaceDescriptorStrict,
  NEURAL_FACE_MODEL_VERSION,
  stopMediaStream,
} from '../../lib/faceBiometric';
import {
  decodeQrFromVideo,
  evaluateBestFaceMatch,
  matchIdentifierToSantri,
  playGateTone,
} from '../../lib/gateScanner';
import { AlHikamEmblem } from '../ornaments/IslamicPattern';
import { useBodyScrollLock } from '../ui/Primitives';
import { useBackLayer } from '../../lib/backNavigation';

type TerminalTab = 'verifikasi' | 'daftar';
type GateMode = 'keluar' | 'kembali' | 'liburan';
type GateVerifyMethodLabel = 'Verifikasi Wajah' | 'Verifikasi QR' | 'Verifikasi NIS';
type VerificationMetaMethod = 'qr' | 'nis' | 'face' | 'manual';

interface VerificationMetaPayload {
  method: VerificationMetaMethod;
  score?: number;
  distance?: number;
  margin?: number;
  verifiedAt: string;
}

const REQUIRED_FACE_STABILITY_FRAMES = 3;
const REQUIRED_UNRECOGNIZED_FRAMES = 3;
const FACE_UNRECOGNIZED_MESSAGE = 'Tidak Dikenali — Scan QR/NIS atau ulangi';
const GATE_STORAGE_NAMESPACE = 'alhikam_pos_gerbang_v1';

interface GateQueueItem {
  id: string;
  endpoint: string;
  body: Record<string, unknown>;
  santriId: string;
  santriName: string;
  dedupKey: string;
  createdAt: string;
  attempts: number;
}

function getLocalDateKey(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function buildDailyDedupStorageKey(userId: string): string {
  return `${GATE_STORAGE_NAMESPACE}:dedup:${userId || 'default'}:${getLocalDateKey()}`;
}

function buildRetryQueueStorageKey(userId: string): string {
  return `${GATE_STORAGE_NAMESPACE}:queue:${userId || 'default'}`;
}

function readDailyDedupSet(storageKey: string): Set<string> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return new Set();
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function recordDailyDedupKey(storageKey: string, dedupKey: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const set = readDailyDedupSet(storageKey);
    set.add(dedupKey);
    const trimmed = Array.from(set).slice(-300);
    window.localStorage.setItem(storageKey, JSON.stringify(trimmed));
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi browser
  }
}

function readRetryQueue(storageKey: string): GateQueueItem[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is GateQueueItem =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.endpoint === 'string' &&
        Boolean(item.body) &&
        typeof item.body === 'object'
    );
  } catch {
    return [];
  }
}

function writeRetryQueue(storageKey: string, items: GateQueueItem[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (items.length === 0) {
      window.localStorage.removeItem(storageKey);
    } else {
      window.localStorage.setItem(storageKey, JSON.stringify(items.slice(-50)));
    }
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi browser
  }
}

function isRetryableNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err && typeof err === 'object' && 'status' in err) {
    const status = Number((err as { status?: unknown }).status);
    if (status === 0 || status >= 500) return true;
    return false;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return msg.includes('network') || msg.includes('fetch') || msg.includes('timeout') || msg.includes('offline');
}

function resetScratchCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  try {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Abaikan error reset canvas
  }
}

interface QuickReasonOption {
  id: string;
  label: string;
  jenisIzin: PerizinanRecord['jenisIzin'];
  tujuan: string;
}

const QUICK_GATE_REASONS: QuickReasonOption[] = [
  { id: 'berobat', label: 'Berobat', jenisIzin: 'Izin Berobat', tujuan: 'Klinik / Rumah Sakit' },
  { id: 'kitab', label: 'Beli Kitab', jenisIzin: 'Izin Kegiatan Luar', tujuan: 'Toko Kitab / Sekitar Pondok' },
  { id: 'keluarga', label: 'Urusan Keluarga', jenisIzin: 'Izin Urusan Keluarga', tujuan: 'Urusan Keluarga' },
  { id: 'kegiatan', label: 'Kegiatan Luar', jenisIzin: 'Izin Kegiatan Luar', tujuan: 'Kegiatan Luar Pondok' },
  { id: 'lainnya', label: 'Lainnya', jenisIzin: 'Izin Kegiatan Luar', tujuan: '' },
];

interface PendingCheckoutDraft {
  santri: SantriRecord;
  methodLabel: GateVerifyMethodLabel;
  metodeApi: 'qr_code' | 'face_recognition';
  confidence?: number;
  verificationMeta: VerificationMetaPayload;
  waktuKeluar: string;
  existingApprovedPermit?: PerizinanRecord | null;
}

interface PendingLiburanReturnDraft {
  santri: SantriRecord;
  methodLabel: GateVerifyMethodLabel;
  metodeApi: 'qr_code' | 'face_recognition';
  confidence?: number;
  verificationMeta: VerificationMetaPayload;
  waktuAktual: string;
  activeLiburanPermit: PerizinanRecord;
}

interface LiburanScheduleState {
  configured: boolean;
  judulPeriode: string;
  tanggalBerangkat: string; // YYYY-MM-DD
  jamBerangkat: string; // HH:mm
  batasTanggalKembali: string; // YYYY-MM-DD
  batasJamKembali: string; // HH:mm
}

type LiburanScheduleStatus = 'unset' | 'before_start' | 'active' | 'after_deadline';

const EMPTY_LIBURAN_SCHEDULE: LiburanScheduleState = {
  configured: false,
  judulPeriode: '',
  tanggalBerangkat: '',
  jamBerangkat: '',
  batasTanggalKembali: '',
  batasJamKembali: '',
};

function isValidDateStr(v: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function isValidTimeStr(v: string): boolean {
  return /^\d{2}:\d{2}$/.test(v);
}

function evaluateLiburanScheduleStatus(
  schedule: LiburanScheduleState,
  nowMs: number
): LiburanScheduleStatus {
  if (
    !schedule.configured ||
    !schedule.judulPeriode.trim() ||
    !isValidDateStr(schedule.tanggalBerangkat) ||
    !isValidTimeStr(schedule.jamBerangkat) ||
    !isValidDateStr(schedule.batasTanggalKembali) ||
    !isValidTimeStr(schedule.batasJamKembali)
  ) {
    return 'unset';
  }
  const startMs = new Date(`${schedule.tanggalBerangkat}T${schedule.jamBerangkat}:00`).getTime();
  const deadlineMs = new Date(
    `${schedule.batasTanggalKembali}T${schedule.batasJamKembali}:00`
  ).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(deadlineMs) || deadlineMs < startMs) {
    return 'unset';
  }
  if (nowMs < startMs) return 'before_start';
  if (nowMs > deadlineMs) return 'after_deadline';
  return 'active';
}

function formatScheduleDateTimeId(tanggal: string, jam: string): string {
  if (!isValidDateStr(tanggal)) return '-';
  const iso = isValidTimeStr(jam) ? `${tanggal}T${jam}:00` : `${tanggal}T00:00:00`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return `${tanggal} ${jam}`.trim();
  const datePart = d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return isValidTimeStr(jam) ? `${datePart}, ${jam}` : datePart;
}

type LiburanScheduleDraftFields = Omit<LiburanScheduleState, 'configured'>;

interface StoredLiburanScheduleDraft {
  periodeId: string;
  draft: LiburanScheduleDraftFields;
  updatedAt: string;
}

const LIBURAN_DRAFT_STORAGE_PREFIX = 'pos_gerbang_liburan_schedule_draft_v1';

function buildLiburanDraftStorageKey(userId: string): string {
  return `${LIBURAN_DRAFT_STORAGE_PREFIX}:${userId || 'default'}`;
}

function readLiburanScheduleDraft(storageKey: string): StoredLiburanScheduleDraft | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLiburanScheduleDraft>;
    if (!parsed || typeof parsed !== 'object' || !parsed.draft) return null;
    const d = parsed.draft;
    return {
      periodeId: typeof parsed.periodeId === 'string' ? parsed.periodeId : '',
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      draft: {
        judulPeriode: typeof d.judulPeriode === 'string' ? d.judulPeriode : '',
        tanggalBerangkat: typeof d.tanggalBerangkat === 'string' ? d.tanggalBerangkat : '',
        jamBerangkat: typeof d.jamBerangkat === 'string' ? d.jamBerangkat : '',
        batasTanggalKembali:
          typeof d.batasTanggalKembali === 'string' ? d.batasTanggalKembali : '',
        batasJamKembali: typeof d.batasJamKembali === 'string' ? d.batasJamKembali : '',
      },
    };
  } catch {
    return null;
  }
}

function writeLiburanScheduleDraft(
  storageKey: string,
  periodeId: string,
  draft: LiburanScheduleDraftFields
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: StoredLiburanScheduleDraft = {
      periodeId,
      draft,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(storageKey, JSON.stringify(payload));
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi browser
  }
}

function clearLiburanScheduleDraft(storageKey: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(storageKey);
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi browser
  }
}

interface LiburanScheduleEditorProps {
  draftStorageKey: string;
  periodeId: string;
  seedValues: LiburanScheduleDraftFields;
  onClose: () => void;
  onSaved: (savedConfig: ModeLiburanConfig, nextSchedule: LiburanScheduleState) => void;
}

/**
 * Form pengaturan jadwal liburan yang diisolasi dengan React.memo + auto-save draft lokal.
 * Terpisah sepenuhnya dari lifecycle kamera, timer cooldown, retry, dan re-render terminal
 * agar native date/time picker di HP tidak pernah ter-reset saat kamera berkedip.
 */
const LiburanScheduleEditor = memo(function LiburanScheduleEditor({
  draftStorageKey,
  periodeId,
  seedValues,
  onClose,
  onSaved,
}: LiburanScheduleEditorProps) {
  const [draft, setDraft] = useState<LiburanScheduleDraftFields>(() => {
    const stored = readLiburanScheduleDraft(draftStorageKey);
    if (
      stored &&
      (!stored.periodeId || !periodeId || stored.periodeId === periodeId)
    ) {
      return stored.draft;
    }
    return { ...seedValues };
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Simpan periodeId terbaru di ref agar auto-save tetap memakai konteks periode terkini
  const periodeIdRef = useRef(periodeId);
  periodeIdRef.current = periodeId;

  const updateField = useCallback(
    <K extends keyof LiburanScheduleDraftFields>(
      field: K,
      value: LiburanScheduleDraftFields[K]
    ) => {
      setDraft((prev) => {
        if (prev[field] === value) return prev;
        const next: LiburanScheduleDraftFields = { ...prev, [field]: value };
        writeLiburanScheduleDraft(draftStorageKey, periodeIdRef.current, next);
        return next;
      });
    },
    [draftStorageKey]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const judulPeriode = draft.judulPeriode.trim();
    const { tanggalBerangkat, jamBerangkat, batasTanggalKembali, batasJamKembali } = draft;

    if (!judulPeriode) {
      setFormError('Judul Periode Liburan wajib diisi.');
      return;
    }
    if (!isValidDateStr(tanggalBerangkat) || !isValidTimeStr(jamBerangkat)) {
      setFormError('Tanggal & Jam Berangkat wajib diisi lengkap.');
      return;
    }
    if (!isValidDateStr(batasTanggalKembali)) {
      setFormError('Batas Tanggal Kembali wajib diisi.');
      return;
    }
    if (!isValidTimeStr(batasJamKembali)) {
      setFormError('Batas Jam Kembali wajib diisi.');
      return;
    }

    const startMs = new Date(`${tanggalBerangkat}T${jamBerangkat}:00`).getTime();
    const deadlineMs = new Date(`${batasTanggalKembali}T${batasJamKembali}:00`).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(deadlineMs) || deadlineMs < startMs) {
      setFormError('Batas Tanggal & Jam Kembali harus sama atau setelah jadwal berangkat.');
      return;
    }

    setSaving(true);
    setFormError(null);

    try {
      const res = await apiRequest<{ data: ModeLiburanConfig }>('/api/liburan/config', {
        method: 'PATCH',
        body: {
          aktif: true,
          namaPeriode: judulPeriode,
          tanggalMulai: tanggalBerangkat,
          tanggalBerakhir: batasTanggalKembali,
          jamBerangkat,
          jamKembali: batasJamKembali,
        },
      });
      const savedCfg = res.data;
      const nextSchedule: LiburanScheduleState = {
        configured: true,
        judulPeriode: savedCfg.namaPeriode || judulPeriode,
        tanggalBerangkat: savedCfg.tanggalMulai || tanggalBerangkat,
        jamBerangkat: savedCfg.jamBerangkat || jamBerangkat,
        batasTanggalKembali: savedCfg.tanggalBerakhir || batasTanggalKembali,
        batasJamKembali: savedCfg.jamKembali || batasJamKembali,
      };
      // Draft lokal HANYA dibersihkan setelah server mengonfirmasi Simpan Jadwal berhasil
      clearLiburanScheduleDraft(draftStorageKey);
      onSaved(savedCfg, nextSchedule);
    } catch (err) {
      playGateTone('error');
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan jadwal liburan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="p-3.5 rounded-xl bg-[#07262E] border-2 border-sky-400/80 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
        <div className="text-[11px] font-bold uppercase tracking-wide text-sky-300">
          Pengaturan Jadwal Liburan
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-sky-200 hover:text-white cursor-pointer"
          aria-label="Tutup form jadwal liburan"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="space-y-1">
        <label
          htmlFor="pos-liburan-judul"
          className="block text-[11px] font-semibold text-sky-100"
        >
          Judul Periode Liburan
        </label>
        <input
          id="pos-liburan-judul"
          type="text"
          required
          maxLength={160}
          value={draft.judulPeriode}
          onChange={(e) => updateField('judulPeriode', e.target.value)}
          placeholder="Tulis judul periode liburan"
          className="w-full min-h-[36px] px-2.5 py-1.5 text-xs rounded-lg border border-sky-500/40 bg-[#051B21] text-white placeholder:text-sky-100/40 focus:outline-none focus:border-sky-300"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label
            htmlFor="pos-liburan-tgl-berangkat"
            className="block text-[11px] font-semibold text-sky-100"
          >
            Tanggal Berangkat
          </label>
          <input
            id="pos-liburan-tgl-berangkat"
            type="date"
            required
            value={draft.tanggalBerangkat}
            onChange={(e) => updateField('tanggalBerangkat', e.target.value)}
            className="w-full min-h-[36px] px-2 py-1.5 text-xs rounded-lg border border-sky-500/40 bg-[#051B21] text-white focus:outline-none focus:border-sky-300"
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor="pos-liburan-jam-berangkat"
            className="block text-[11px] font-semibold text-sky-100"
          >
            Jam Berangkat
          </label>
          <input
            id="pos-liburan-jam-berangkat"
            type="time"
            required
            value={draft.jamBerangkat}
            onChange={(e) => updateField('jamBerangkat', e.target.value)}
            className="w-full min-h-[36px] px-2 py-1.5 text-xs rounded-lg border border-sky-500/40 bg-[#051B21] text-white focus:outline-none focus:border-sky-300"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label
            htmlFor="pos-liburan-tgl-kembali"
            className="block text-[11px] font-semibold text-sky-100"
          >
            Batas Tanggal Kembali
          </label>
          <input
            id="pos-liburan-tgl-kembali"
            type="date"
            required
            value={draft.batasTanggalKembali}
            onChange={(e) => updateField('batasTanggalKembali', e.target.value)}
            className="w-full min-h-[36px] px-2 py-1.5 text-xs rounded-lg border border-sky-500/40 bg-[#051B21] text-white focus:outline-none focus:border-sky-300"
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor="pos-liburan-jam-kembali"
            className="block text-[11px] font-semibold text-sky-100"
          >
            Batas Jam Kembali
          </label>
          <input
            id="pos-liburan-jam-kembali"
            type="time"
            required
            value={draft.batasJamKembali}
            onChange={(e) => updateField('batasJamKembali', e.target.value)}
            className="w-full min-h-[36px] px-2 py-1.5 text-xs rounded-lg border border-sky-500/40 bg-[#051B21] text-white focus:outline-none focus:border-sky-300"
          />
        </div>
      </div>

      {formError && (
        <div
          role="alert"
          className="px-2.5 py-1.5 rounded-lg bg-rose-950/80 border border-rose-600/60 text-rose-200 text-[11px]"
        >
          {formError}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 pt-0.5">
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-sky-500/40 bg-[#051B21] hover:bg-[#0A2C36] text-sky-100 text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          Batal
        </button>
        <button
          type="submit"
          disabled={saving}
          className="min-h-[38px] px-3 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-[#041824] text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          {saving ? 'Menyimpan...' : 'Simpan Jadwal'}
        </button>
      </div>
    </form>
  );
});

interface GateScanResult {
  santri: SantriRecord;
  methodLabel: GateVerifyMethodLabel | 'Konfirmasi Manual';
  confidence?: number;
  statusIzin: string;
  phaseLabel: string;
  badgeLabel?: string;
  tone: 'success' | 'info' | 'warning';
  scannedAt: string;
}

interface GateActivityEntry {
  id: string;
  santriName: string;
  methodLabel: string;
  outcomeLabel: string;
  timeLabel: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'S';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatNowLocalIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(
    now.getHours()
  )}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function formatDateTimeLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function normalizeDateTimeLocalInput(iso?: string | null): string {
  if (!iso) {
    const fallback = new Date(Date.now() + 2 * 60 * 60 * 1000);
    return formatDateTimeLocalInput(fallback);
  }
  const trimmed = iso.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 16);
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date(Date.now() + 2 * 60 * 60 * 1000);
    return formatDateTimeLocalInput(fallback);
  }
  return formatDateTimeLocalInput(d);
}

function computeOverdueMinutesNow(batasKembaliIso: string): number {
  const deadline = new Date(batasKembaliIso).getTime();
  if (Number.isNaN(deadline)) return 0;
  const diffMin = Math.floor((Date.now() - deadline) / 60000);
  return diffMin > 0 ? diffMin : 0;
}

function formatTimeOnly(isoOrTimestamp: string): string {
  const d = new Date(isoOrTimestamp);
  if (Number.isNaN(d.getTime())) {
    const match = isoOrTimestamp.match(/\d{2}:\d{2}(?::\d{2})?/);
    return match ? match[0] : isoOrTimestamp.slice(0, 16);
  }
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatCompactDateTime(isoOrTimestamp: string | null | undefined): string {
  if (!isoOrTimestamp) return '-';
  const d = new Date(isoOrTimestamp);
  if (Number.isNaN(d.getTime())) return isoOrTimestamp.slice(0, 16);
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function mapAuditLogToActivity(log: AuditLogRecord): GateActivityEntry {
  const detail = log.detail || '';
  let methodLabel = 'Verifikasi Gerbang';
  if (detail.includes('Face Recognition') || detail.includes('Verifikasi Wajah')) {
    methodLabel = 'Verifikasi Wajah';
  } else if (detail.includes('QR Code') || detail.includes('Verifikasi QR')) {
    methodLabel = 'Verifikasi QR';
  } else if (detail.includes('Manual')) {
    methodLabel = 'Verifikasi Manual';
  }

  let outcomeLabel = 'Tercatat di Gerbang';
  if (log.aksi.includes('LIBURAN_KELUAR')) {
    outcomeLabel = 'LIBURAN · Berangkat';
  } else if (log.aksi.includes('LIBURAN_KEMBALI')) {
    outcomeLabel = 'KEMBALI · Liburan';
  } else if (log.aksi.includes('KELUAR')) {
    outcomeLabel = 'Check-Out Keluar';
  } else if (log.aksi.includes('KEMBALI')) {
    outcomeLabel = 'Check-In Kembali';
  } else {
    const statusMatch = detail.match(/Status Izin:\s*([^|]+)/i);
    if (statusMatch?.[1]) {
      outcomeLabel = statusMatch[1].trim();
    }
  }

  return {
    id: log.id,
    santriName: log.target,
    methodLabel,
    outcomeLabel,
    timeLabel: formatTimeOnly(log.waktu),
  };
}

export function PosGerbangTerminal({
  open,
  onClose,
  user,
  santriList,
  perizinanList,
  onReload,
}: {
  open: boolean;
  onClose: () => void;
  user: UserAccount;
  santriList: SantriRecord[];
  perizinanList: PerizinanRecord[];
  onReload: () => Promise<void>;
}) {
  useBodyScrollLock(open);

  const [activeTab, setActiveTab] = useState<TerminalTab>('verifikasi');
  const [gateMode, setGateMode] = useState<GateMode>('keluar');
  const [logoFailed, setLogoFailed] = useState(false);

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const faceThumbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const faceRoiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Verifikasi Gerbang state
  const [processing, setProcessing] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [identifierInput, setIdentifierInput] = useState('');
  const [debouncedIdentifierQuery, setDebouncedIdentifierQuery] = useState('');
  const [identifierDropdownOpen, setIdentifierDropdownOpen] = useState(false);
  const identifierSearchWrapRef = useRef<HTMLDivElement | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [lastResult, setLastResult] = useState<GateScanResult | null>(null);
  const [scanBanner, setScanBanner] = useState<{
    tone: 'error' | 'info' | 'success';
    text: string;
  } | null>(null);
  const [recentLogs, setRecentLogs] = useState<GateActivityEntry[]>([]);

  // Mode Keluar 1-klik inline panel state
  const [pendingCheckout, setPendingCheckout] = useState<PendingCheckoutDraft | null>(null);
  const [selectedReasonId, setSelectedReasonId] = useState<string>(QUICK_GATE_REASONS[0].id);
  const [customReasonText, setCustomReasonText] = useState('');
  const [batasKembaliInput, setBatasKembaliInput] = useState(() =>
    formatDateTimeLocalInput(new Date(Date.now() + 2 * 60 * 60 * 1000))
  );
  const [submittingCheckout, setSubmittingCheckout] = useState(false);

  // Mode Liburan state (berbasis jadwal, auto-catat, & terpisah dari izin insidental)
  const [liburanMonitoring, setLiburanMonitoring] = useState<MonitoringLiburanResponse | null>(null);
  const [pendingLiburan, setPendingLiburan] = useState<PendingLiburanReturnDraft | null>(null);
  const [liburanSchedule, setLiburanSchedule] =
    useState<LiburanScheduleState>(EMPTY_LIBURAN_SCHEDULE);
  const [liburanFormOpen, setLiburanFormOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [submittingLiburan, setSubmittingLiburan] = useState(false);
  const liburanDraftStorageKey = useMemo(() => buildLiburanDraftStorageKey(user.id), [user.id]);
  const liburanSeedValues = useMemo<LiburanScheduleDraftFields>(
    () => ({
      judulPeriode: liburanSchedule.judulPeriode,
      tanggalBerangkat: liburanSchedule.tanggalBerangkat,
      jamBerangkat: liburanSchedule.jamBerangkat,
      batasTanggalKembali: liburanSchedule.batasTanggalKembali,
      batasJamKembali: liburanSchedule.batasJamKembali,
    }),
    [
      liburanSchedule.judulPeriode,
      liburanSchedule.tanggalBerangkat,
      liburanSchedule.jamBerangkat,
      liburanSchedule.batasTanggalKembali,
      liburanSchedule.batasJamKembali,
    ]
  );

  // Active KELUAR optimistic sync state (avoids stale prop flicker between API write and onReload)
  const [optimisticActivePermits, setOptimisticActivePermits] = useState<PerizinanRecord[]>([]);
  const [closedPermitIds, setClosedPermitIds] = useState<string[]>([]);
  const [manualReturningId, setManualReturningId] = useState<string | null>(null);

  // Daftar Wajah state
  const [lockedEnrollSantriId, setLockedEnrollSantriId] = useState<string>('');
  const [manualSearch, setManualSearch] = useState('');
  const [enrolling, setEnrolling] = useState(false);
  const [deletingFace, setDeletingFace] = useState(false);
  const [deletingFaceId, setDeletingFaceId] = useState<string | null>(null);
  const [confirmDeleteFaceId, setConfirmDeleteFaceId] = useState<string | null>(null);
  const [showFaceListPanel, setShowFaceListPanel] = useState(true);
  const [faceListQuery, setFaceListQuery] = useState('');
  const [faceListFilter, setFaceListFilter] = useState<'terdaftar' | 'belum' | 'semua'>('terdaftar');
  const [faceListKelasFilter, setFaceListKelasFilter] = useState<string>('semua');
  const [faceListOverrides, setFaceListOverrides] = useState<Record<string, Partial<SantriRecord>>>({});
  const [enrollBanner, setEnrollBanner] = useState<{
    tone: 'error' | 'info' | 'success';
    text: string;
  } | null>(null);

  // Mutable refs to keep the continuous scanner interval stable and race-free
  const santriListRef = useRef(santriList);
  const perizinanListRef = useRef(perizinanList);
  const activeTabRef = useRef(activeTab);
  const gateModeRef = useRef(gateMode);
  const processingRef = useRef(processing);
  const pendingCheckoutRef = useRef(pendingCheckout);
  const pendingLiburanRef = useRef(pendingLiburan);
  const liburanMonitoringRef = useRef(liburanMonitoring);
  const liburanScheduleRef = useRef(liburanSchedule);
  const liburanScheduleStatusRef = useRef<LiburanScheduleStatus>('unset');
  const liburanFormOpenRef = useRef(liburanFormOpen);
  const activeLiburanPermitsRef = useRef<PerizinanRecord[]>([]);
  const optimisticActivePermitsRef = useRef(optimisticActivePermits);
  const closedPermitIdsRef = useRef<Set<string>>(new Set());
  const inFlightSantriRef = useRef<Set<string>>(new Set());
  const santriCooldownUntilRef = useRef<Map<string, number>>(new Map());
  const neutralNoticeAtRef = useRef<Map<string, number>>(new Map());
  const cooldownUntilRef = useRef(0);
  const lastDisplayedCooldownRef = useRef(0);
  const onCloseRef = useRef(onClose);
  const faceStreakRef = useRef<{ santriId: string; count: number; lastScore: number; lastDistance: number; lastMargin: number } | null>(null);
  const unrecognizedStreakRef = useRef(0);
  const lastUnrecognizedNoticeAtRef = useRef(0);
  const lastQrNoticeRef = useRef<{ raw: string; at: number } | null>(null);
  const lastEnrollLockQrRef = useRef<{ santriId: string; at: number } | null>(null);
  const retryFlushInFlightRef = useRef(false);
  const faceInferInFlightRef = useRef(false);
  const cameraActiveRef = useRef(cameraActive);
  const [faceModelState, setFaceModelState] = useState<FaceModelLoadState>('idle');
  const faceModelStateRef = useRef<FaceModelLoadState>('idle');
  cameraActiveRef.current = cameraActive;
  faceModelStateRef.current = faceModelState;
  const retryQueueKey = useMemo(() => buildRetryQueueStorageKey(user.id), [user.id]);
  const dedupStorageKey = useMemo(() => buildDailyDedupStorageKey(user.id), [user.id]);

  const effectiveSantriList = useMemo(() => {
    const keys = Object.keys(faceListOverrides);
    if (keys.length === 0) return santriList;
    return santriList.map((s) => {
      const ov = faceListOverrides[s.id];
      return ov ? { ...s, ...ov } : s;
    });
  }, [santriList, faceListOverrides]);

  santriListRef.current = effectiveSantriList;
  perizinanListRef.current = perizinanList;
  activeTabRef.current = activeTab;
  gateModeRef.current = gateMode;
  processingRef.current = processing;
  pendingCheckoutRef.current = pendingCheckout;
  pendingLiburanRef.current = pendingLiburan;
  liburanMonitoringRef.current = liburanMonitoring;
  liburanScheduleRef.current = liburanSchedule;
  liburanFormOpenRef.current = liburanFormOpen;
  optimisticActivePermitsRef.current = optimisticActivePermits;
  onCloseRef.current = onClose;

  const setCooldownDisplay = useCallback((nextSec: number) => {
    if (lastDisplayedCooldownRef.current !== nextSec) {
      lastDisplayedCooldownRef.current = nextSec;
      setCooldownSeconds(nextSec);
    }
  }, []);

  // Prune optimistic entries once parent perizinanList reflects them
  useEffect(() => {
    setOptimisticActivePermits((prev) =>
      prev.filter(
        (opt) =>
          !closedPermitIdsRef.current.has(opt.id) &&
          !perizinanList.some((p) => p.id === opt.id)
      )
    );
    setClosedPermitIds((prev) => {
      const next = prev.filter((id) =>
        perizinanList.some((p) => p.id === id && p.status === 'sedang_keluar')
      );
      if (next.length === prev.length) return prev;
      return next;
    });
  }, [perizinanList]);

  // Bersihkan override lokal wajah setelah prop santriList dari server tersinkron
  useEffect(() => {
    setFaceListOverrides((prev) => {
      const ids = Object.keys(prev);
      if (ids.length === 0) return prev;
      let changed = false;
      const next: Record<string, Partial<SantriRecord>> = {};
      for (const id of ids) {
        const serverItem = santriList.find((s) => s.id === id);
        const ov = prev[id];
        if (!serverItem) {
          changed = true;
          continue;
        }
        const enrolledSynced = Boolean(serverItem.faceEnrolled) === Boolean(ov.faceEnrolled);
        const versionSynced =
          !ov.faceEnrolled || (serverItem.faceModelVersion ?? '') === (ov.faceModelVersion ?? '');
        const enrolledAtSynced =
          !ov.faceEnrolled || (serverItem.faceEnrolledAt ?? '') === (ov.faceEnrolledAt ?? '');
        if (enrolledSynced && versionSynced && enrolledAtSynced) {
          changed = true;
          continue;
        }
        next[id] = ov;
      }
      return changed ? next : prev;
    });
  }, [santriList]);

  // Daftar aktif Pos Perizinan (memisahkan izin insidental & Liburan Resmi)
  const activeKeluarPermits = useMemo(() => {
    const closedSet = new Set(closedPermitIds);
    const mergedMap = new Map<string, PerizinanRecord>();
    for (const p of perizinanList) {
      if (p.status === 'sedang_keluar' && !closedSet.has(p.id)) {
        mergedMap.set(p.id, p);
      }
    }
    for (const opt of optimisticActivePermits) {
      if (opt.status === 'sedang_keluar' && !closedSet.has(opt.id) && !mergedMap.has(opt.id)) {
        mergedMap.set(opt.id, opt);
      }
    }
    return Array.from(mergedMap.values()).sort((a, b) => {
      const ta = new Date(a.waktuKeluarAktual || a.tanggalPengajuan).getTime();
      const tb = new Date(b.waktuKeluarAktual || b.tanggalPengajuan).getTime();
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    });
  }, [perizinanList, optimisticActivePermits, closedPermitIds]);

  const activeLiburanPermits = useMemo(
    () => activeKeluarPermits.filter((p) => p.jenisIzin === 'Liburan Resmi'),
    [activeKeluarPermits]
  );

  const liburanScheduleStatus = useMemo(
    () => evaluateLiburanScheduleStatus(liburanSchedule, nowTick),
    [liburanSchedule, nowTick]
  );

  liburanScheduleStatusRef.current = liburanScheduleStatus;
  activeLiburanPermitsRef.current = activeLiburanPermits;

  const displayedActivePermits = useMemo(
    () => (gateMode === 'liburan' ? activeLiburanPermits : activeKeluarPermits),
    [gateMode, activeLiburanPermits, activeKeluarPermits]
  );

  const liburanCounters = useMemo(() => {
    const closedSet = new Set(closedPermitIds);
    const aktifSet = new Set<string>();
    const kembaliSet = new Set<string>();
    let terlambatCount = 0;

    for (const p of perizinanList) {
      if (p.jenisIzin !== 'Liburan Resmi') continue;
      if (p.status === 'sedang_keluar' && !closedSet.has(p.id)) {
        aktifSet.add(p.santriId);
        if (computeOverdueMinutesNow(p.batasKembali) > 0) {
          terlambatCount += 1;
        }
      } else if (
        closedSet.has(p.id) ||
        p.status === 'kembali_tepat_waktu' ||
        p.status === 'kembali_terlambat' ||
        Boolean(p.waktuKembaliAktual)
      ) {
        kembaliSet.add(p.santriId);
      }
    }

    for (const opt of optimisticActivePermits) {
      if (opt.jenisIzin !== 'Liburan Resmi') continue;
      if (opt.status === 'sedang_keluar' && !closedSet.has(opt.id)) {
        aktifSet.add(opt.santriId);
      }
    }

    for (const id of aktifSet) {
      kembaliSet.delete(id);
    }

    const pesertaCount = liburanMonitoring?.config?.pesertaSantriIds?.length ?? 0;
    return {
      liburan: aktifSet.size + kembaliSet.size,
      sudahKembali: kembaliSet.size,
      belumKembali: aktifSet.size,
      terlambatCount,
      pesertaCount,
    };
  }, [perizinanList, optimisticActivePermits, closedPermitIds, liburanMonitoring]);

  const santriById = useMemo(() => {
    const map = new Map<string, SantriRecord>();
    for (const s of effectiveSantriList) map.set(s.id, s);
    return map;
  }, [effectiveSantriList]);

  const activePermitBySantriId = useMemo(() => {
    const map = new Map<string, PerizinanRecord>();
    for (const p of activeKeluarPermits) {
      if (!map.has(p.santriId)) {
        map.set(p.santriId, p);
      }
    }
    return map;
  }, [activeKeluarPermits]);

  const returnedSantriIds = useMemo(() => {
    const set = new Set<string>();
    const closedSet = new Set(closedPermitIds);
    for (const p of perizinanList) {
      if (
        closedSet.has(p.id) ||
        p.status === 'kembali_tepat_waktu' ||
        p.status === 'kembali_terlambat' ||
        Boolean(p.waktuKembaliAktual)
      ) {
        set.add(p.santriId);
      }
    }
    return set;
  }, [perizinanList, closedPermitIds]);

  const identifierSuggestions = useMemo(() => {
    const q = debouncedIdentifierQuery.trim().toLowerCase();
    if (!q) return [];
    return effectiveSantriList
      .filter((s) => {
        return (
          s.nama.toLowerCase().includes(q) ||
          s.nis.toLowerCase().includes(q) ||
          (s.asrama || '').toLowerCase().includes(q) ||
          (s.namaKelas || '').toLowerCase().includes(q) ||
          (s.kamar || '').toLowerCase().includes(q) ||
          (s.qrCodeToken || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aExact =
          a.nis.toLowerCase() === q || (a.qrCodeToken || '').toLowerCase() === q ? 0 : 1;
        const bExact =
          b.nis.toLowerCase() === q || (b.qrCodeToken || '').toLowerCase() === q ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        return a.nama.localeCompare(b.nama, 'id');
      })
      .slice(0, 8);
  }, [effectiveSantriList, debouncedIdentifierQuery]);

  // Debounce singkat untuk pencarian Nama/NIS/QR di tab Verifikasi Gerbang
  useEffect(() => {
    const trimmed = identifierInput.trim();
    if (!trimmed) {
      setDebouncedIdentifierQuery('');
      return;
    }
    const timerId = window.setTimeout(() => {
      setDebouncedIdentifierQuery(trimmed);
    }, 150);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [identifierInput]);

  // Tutup dropdown autocomplete saat klik/tap di luar kotak pencarian
  useEffect(() => {
    if (!identifierDropdownOpen) return;
    const handleOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        identifierSearchWrapRef.current &&
        target &&
        !identifierSearchWrapRef.current.contains(target)
      ) {
        setIdentifierDropdownOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
    };
  }, [identifierDropdownOpen]);

  const lockedEnrollSantri = useMemo(() => {
    if (!lockedEnrollSantriId) return null;
    return effectiveSantriList.find((s) => s.id === lockedEnrollSantriId) ?? null;
  }, [effectiveSantriList, lockedEnrollSantriId]);

  const manualSearchResults = useMemo(() => {
    const q = manualSearch.trim().toLowerCase();
    if (!q) return [];
    return effectiveSantriList
      .filter(
        (s) =>
          s.nama.toLowerCase().includes(q) ||
          s.nis.toLowerCase().includes(q) ||
          s.asrama.toLowerCase().includes(q) ||
          (s.namaKelas || '').toLowerCase().includes(q) ||
          (s.kamar || '').toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [effectiveSantriList, manualSearch]);

  const enrolledCount = useMemo(
    () => effectiveSantriList.filter((s) => s.faceEnrolled).length,
    [effectiveSantriList]
  );

  const notEnrolledCount = useMemo(
    () => effectiveSantriList.length - enrolledCount,
    [effectiveSantriList.length, enrolledCount]
  );

  const availableKelasOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of effectiveSantriList) {
      const k = s.namaKelas?.trim();
      if (k) set.add(k);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [effectiveSantriList]);

  const managedFaceSantriList = useMemo(() => {
    const q = faceListQuery.trim().toLowerCase();
    return effectiveSantriList
      .filter((s) => {
        if (faceListFilter === 'terdaftar' && !s.faceEnrolled) return false;
        if (faceListFilter === 'belum' && s.faceEnrolled) return false;
        if (faceListKelasFilter !== 'semua' && (s.namaKelas?.trim() || '') !== faceListKelasFilter) {
          return false;
        }
        if (!q) return true;
        return (
          s.nama.toLowerCase().includes(q) ||
          s.nis.toLowerCase().includes(q) ||
          (s.namaKelas || '').toLowerCase().includes(q) ||
          (s.asrama || '').toLowerCase().includes(q) ||
          (s.kamar || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }, [effectiveSantriList, faceListFilter, faceListKelasFilter, faceListQuery]);

  const clearScannerTransientState = useCallback(() => {
    faceStreakRef.current = null;
    unrecognizedStreakRef.current = 0;
    resetScratchCanvas(qrCanvasRef.current);
    resetScratchCanvas(faceThumbCanvasRef.current);
    resetScratchCanvas(faceRoiCanvasRef.current);
  }, []);

  const stopCamera = useCallback(() => {
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    clearScannerTransientState();
    setCameraActive(false);
    setCameraLoading(false);
  }, [clearScannerTransientState]);

  const startCamera = useCallback(
    async (modeOverride?: 'user' | 'environment') => {
      const targetFacing = modeOverride ?? facingMode;
      setCameraError(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Peramban atau perangkat ini tidak mendukung akses kamera langsung.'
        );
        return;
      }

      stopCamera();
      setCameraLoading(true);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 960 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        setCameraActive(true);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Izin kamera ditolak. Aktifkan izin kamera pada peramban lalu tekan Nyalakan Kamera.'
            : 'Kamera tidak ditemukan atau sedang dipakai aplikasi lain.';
        setCameraError(msg);
        stopCamera();
      } finally {
        setCameraLoading(false);
      }
    },
    [facingMode, stopCamera]
  );

  // Simpan referensi stabil startCamera/stopCamera agar effect lifecycle open tidak ter-reset saat ganti facingMode/onClose
  const startCameraRef = useRef(startCamera);
  const stopCameraRef = useRef(stopCamera);
  startCameraRef.current = startCamera;
  stopCameraRef.current = stopCamera;

  // Sync video element when stream mounts
  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => undefined);
    }
  }, [cameraActive]);

  // Lifecycle kamera & tombol Escape: hanya bergantung pada [open] agar retry/facingMode/re-render parent tidak me-reset form
  useEffect(() => {
    if (!open) {
      stopCameraRef.current();
      return;
    }

    void startCameraRef.current();

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopCameraRef.current();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKey);

    return () => {
      window.removeEventListener('keydown', handleKey);
      stopCameraRef.current();
    };
  }, [open]);

  // Lazy-load model neural (tinyFaceDetector + faceLandmark68Net + faceRecognitionNet) saat kamera aktif
  useEffect(() => {
    if (!open || !cameraActive) return;
    let cancelled = false;
    setFaceModelState((prev) => (prev === 'ready' ? 'ready' : 'loading'));
    void ensureNeuralFaceModelsLoaded()
      .then(() => {
        if (!cancelled) setFaceModelState('ready');
      })
      .catch(() => {
        if (!cancelled) setFaceModelState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [open, cameraActive]);

  // Muat awal konfigurasi liburan & log gerbang sekali per pembukaan modal (tidak pernah menimpa draft pengguna)
  useEffect(() => {
    if (!open) return;

    let cancelled = false;

    void apiRequest<MonitoringLiburanResponse>('/api/liburan/monitoring')
      .then((res) => {
        if (cancelled) return;
        setLiburanMonitoring(res);
        const cfg = res?.config;
        if (cfg) {
          const judul = (cfg.namaPeriode || '').trim();
          const tglBerangkat = isValidDateStr(cfg.tanggalMulai || '') ? cfg.tanggalMulai : '';
          const jamBerangkat = isValidTimeStr(cfg.jamBerangkat || '') ? cfg.jamBerangkat! : '';
          const tglKembali = isValidDateStr(cfg.tanggalBerakhir || '') ? cfg.tanggalBerakhir : '';
          const jamKembali = isValidTimeStr(cfg.jamKembali || '') ? cfg.jamKembali! : '';

          const isFullyConfigured =
            Boolean(cfg.aktif) &&
            Boolean(judul) &&
            Boolean(tglBerangkat) &&
            Boolean(jamBerangkat) &&
            Boolean(tglKembali) &&
            Boolean(jamKembali);

          setLiburanSchedule({
            configured: isFullyConfigured,
            judulPeriode: judul,
            tanggalBerangkat: tglBerangkat,
            jamBerangkat,
            batasTanggalKembali: tglKembali,
            batasJamKembali: jamKembali,
          });
        }
      })
      .catch(() => undefined);

    void apiRequest<{ data: AuditLogRecord[] }>('/api/admin/audit-logs')
      .then((res) => {
        if (cancelled) return;
        const gateEntries = (res.data ?? [])
          .filter((l) => l.aksi.startsWith('VERIFIKASI_'))
          .slice(0, 5)
          .map(mapAuditLogToActivity);
        setRecentLogs(gateEntries);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [open]);

  // Antrean retry lokal (namespace alhikam_pos_gerbang_v1) + sinkronisasi otomatis saat online
  const flushRetryQueue = useCallback(async () => {
    if (retryFlushInFlightRef.current) return;
    const queue = readRetryQueue(retryQueueKey);
    setQueuedCount(queue.length);
    if (queue.length === 0) return;

    retryFlushInFlightRef.current = true;
    const remaining: GateQueueItem[] = [];
    let syncedCount = 0;
    try {
      for (const item of queue) {
        try {
          await apiRequest(item.endpoint, {
            method: 'POST',
            body: item.body,
          });
          recordDailyDedupKey(dedupStorageKey, item.dedupKey);
          syncedCount += 1;
        } catch (err) {
          if (isRetryableNetworkError(err) && item.attempts < 10) {
            remaining.push({ ...item, attempts: item.attempts + 1 });
          } else {
            // Hapus item permanen jika ditolak server (409 sudah tercatat / validasi gagal)
            const msg = err instanceof Error ? err.message.toLowerCase() : '';
            if (msg.includes('sudah tercatat') || msg.includes('sudah selesai') || msg.includes('terkunci')) {
              recordDailyDedupKey(dedupStorageKey, item.dedupKey);
            }
          }
        }
      }
      writeRetryQueue(retryQueueKey, remaining);
      setQueuedCount(remaining.length);
      if (syncedCount > 0) {
        void onReload().catch(() => undefined);
      }
    } finally {
      retryFlushInFlightRef.current = false;
    }
  }, [dedupStorageKey, onReload, retryQueueKey]);

  // Cooldown ticker berkunci ref (0 re-render saat diam) + clock tick dijeda ketika form jadwal dibuka + retry queue berkala
  useEffect(() => {
    if (!open) return;
    let lastClockUpdate = Date.now();
    let lastQueueFlush = 0;
    setQueuedCount(readRetryQueue(retryQueueKey).length);
    const timer = window.setInterval(() => {
      const now = Date.now();
      const remainingMs = cooldownUntilRef.current - now;
      const nextSec = remainingMs <= 0 ? 0 : Math.ceil(remainingMs / 1000);
      setCooldownDisplay(nextSec);

      if (nextSec > 0 && faceStreakRef.current) {
        clearScannerTransientState();
      }

      if (!liburanFormOpenRef.current && now - lastClockUpdate >= 10000) {
        lastClockUpdate = now;
        const nextStatus = evaluateLiburanScheduleStatus(liburanScheduleRef.current, now);
        if (nextStatus !== liburanScheduleStatusRef.current) {
          setNowTick(now);
        }
      }

      if (now - lastQueueFlush >= 15000 && readRetryQueue(retryQueueKey).length > 0) {
        lastQueueFlush = now;
        void flushRetryQueue();
      }
    }, 200);

    const handleOnline = () => {
      void flushRetryQueue();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', handleOnline);
    };
  }, [clearScannerTransientState, flushRetryQueue, open, retryQueueKey, setCooldownDisplay]);

  const handleToggleFacing = async () => {
    const next = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(next);
    if (cameraActive) {
      await startCamera(next);
    }
  };

  const findActiveKeluarPermitForSantri = useCallback((santriId: string): PerizinanRecord | undefined => {
    const fromOpt = optimisticActivePermitsRef.current.find(
      (p) =>
        p.santriId === santriId &&
        p.status === 'sedang_keluar' &&
        !closedPermitIdsRef.current.has(p.id)
    );
    if (fromOpt) return fromOpt;
    return perizinanListRef.current.find(
      (p) =>
        p.santriId === santriId &&
        p.status === 'sedang_keluar' &&
        !closedPermitIdsRef.current.has(p.id)
    );
  }, []);

  const executeReturnCheckin = useCallback(
    async (
      permit: PerizinanRecord,
      santri: SantriRecord | undefined,
      metodeApi: 'face_recognition' | 'qr_code' | 'manual',
      methodLabel: GateVerifyMethodLabel | 'Konfirmasi Manual',
      confidence?: number,
      verificationMeta?: VerificationMetaPayload
    ) => {
      if (closedPermitIdsRef.current.has(permit.id)) return;
      if (inFlightSantriRef.current.has(permit.santriId)) return;

      inFlightSantriRef.current.add(permit.santriId);
      if (metodeApi === 'manual') {
        setManualReturningId(permit.id);
      } else {
        processingRef.current = true;
        setProcessing(true);
      }
      setScanBanner(null);

      const nowLocal = formatNowLocalIso();
      const petugasIdentitas = `${user.nama} (${user.kodeIdentitas})`;
      const metaPayload: VerificationMetaPayload = verificationMeta ?? {
        method:
          metodeApi === 'face_recognition'
            ? 'face'
            : methodLabel === 'Verifikasi NIS'
            ? 'nis'
            : metodeApi === 'qr_code'
            ? 'qr'
            : 'manual',
        score: confidence,
        verifiedAt: nowLocal,
      };
      const reqBody: Record<string, unknown> = {
        metode: metodeApi,
        qrToken: santri?.qrCodeToken,
        petugasIdentitas,
        alasanManual:
          metodeApi === 'manual'
            ? 'Konfirmasi kembali manual petugas Pos Perizinan'
            : undefined,
        waktuAktual: nowLocal,
        verificationMeta: metaPayload,
      };
      const dedupKey = `checkin:${permit.id}`;

      try {
        const res = await apiRequest<{ data: PerizinanRecord }>(
          `/api/perizinan/${permit.id}/verify-checkin`,
          {
            method: 'POST',
            body: reqBody,
          }
        );

        const updated = res.data;
        // Kunci tiket & santri seketika agar wajah/QR yang masih di depan kamera tidak memproses ulang
        closedPermitIdsRef.current.add(permit.id);
        recordDailyDedupKey(dedupStorageKey, dedupKey);
        setClosedPermitIds((prev) => (prev.includes(permit.id) ? prev : [...prev, permit.id]));
        setOptimisticActivePermits((prev) => prev.filter((opt) => opt.id !== permit.id));
        santriCooldownUntilRef.current.set(permit.santriId, Date.now() + 10000);
        clearScannerTransientState();
        cooldownUntilRef.current = Date.now() + 2500;
        setCooldownDisplay(3);

        const late = updated.keterlambatanMenit ?? 0;
        const recordedTime = formatTimeOnly(updated.waktuKembaliAktual || nowLocal);
        const displaySantri: SantriRecord =
          santri ??
          ({
            id: permit.santriId,
            nama: permit.namaSantri,
            nis: permit.nisSantri,
            asrama: permit.asrama,
            kamar: '-',
          } as SantriRecord);

        const isLiburanRecord = permit.jenisIzin === 'Liburan Resmi';
        playGateTone('success');
        setLastResult({
          santri: displaySantri,
          methodLabel,
          confidence,
          statusIzin: isLiburanRecord
            ? late > 0
              ? `Kembali liburan pukul ${recordedTime} · Terlambat ${late} menit (${updated.kodeIzin})`
              : `Kembali liburan pukul ${recordedTime} · Tepat waktu (${updated.kodeIzin})`
            : late > 0
            ? `Kembali pukul ${recordedTime} · Terlambat ${late} menit (${updated.kodeIzin})`
            : `Kembali pukul ${recordedTime} · Tepat waktu (${updated.kodeIzin})`,
          phaseLabel: isLiburanRecord
            ? late > 0
              ? `KEMBALI LIBURAN (Terlambat ${late} menit)`
              : 'KEMBALI LIBURAN (Tepat Waktu)'
            : late > 0
            ? `KEMBALI → SELESAI (Terlambat ${late} menit)`
            : 'KEMBALI → SELESAI (Tepat Waktu)',
          badgeLabel: late > 0 ? `Terlambat ${late} menit` : isLiburanRecord ? 'KEMBALI' : 'SELESAI',
          tone: late > 0 ? 'warning' : 'success',
          scannedAt: recordedTime,
        });
        setScanBanner({
          tone: 'success',
          text: isLiburanRecord
            ? late > 0
              ? `${permit.namaSantri} tercatat KEMBALI dari liburan pukul ${recordedTime} (Terlambat ${late} menit).`
              : `${permit.namaSantri} tercatat KEMBALI dari liburan pukul ${recordedTime} (Tepat waktu).`
            : late > 0
            ? `${permit.namaSantri} tercatat KEMBALI → SELESAI pukul ${recordedTime} (Terlambat ${late} menit).`
            : `${permit.namaSantri} tercatat KEMBALI → SELESAI pukul ${recordedTime} (Tepat waktu).`,
        });

        setRecentLogs((prev) => {
          const nextEntry: GateActivityEntry = {
            id: `live-in-${Date.now()}-${permit.id}`,
            santriName: `${permit.namaSantri} (${permit.nisSantri})`,
            methodLabel:
              confidence !== undefined ? `${methodLabel} · ${confidence}%` : methodLabel,
            outcomeLabel: isLiburanRecord
              ? late > 0
                ? `KEMBALI · Liburan (Terlambat ${late} mnt)`
                : 'KEMBALI · Liburan'
              : late > 0
              ? `Kembali (Terlambat ${late} mnt)`
              : 'Kembali · SELESAI',
            timeLabel: recordedTime,
          };
          return [nextEntry, ...prev].slice(0, 5);
        });

        void onReload().catch(() => undefined);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memproses pencatatan kembali.';
        // Jika tiket sudah selesai di server, kunci lokal supaya tidak memicu ulang terus-menerus
        if (msg.toLowerCase().includes('sudah selesai') || msg.toLowerCase().includes('terkunci')) {
          closedPermitIdsRef.current.add(permit.id);
          recordDailyDedupKey(dedupStorageKey, dedupKey);
          setClosedPermitIds((prev) => (prev.includes(permit.id) ? prev : [...prev, permit.id]));
          santriCooldownUntilRef.current.set(permit.santriId, Date.now() + 10000);
          void onReload().catch(() => undefined);
        } else if (isRetryableNetworkError(err)) {
          const currentQueue = readRetryQueue(retryQueueKey);
          if (!currentQueue.some((q) => q.dedupKey === dedupKey)) {
            const nextQueue = [
              ...currentQueue,
              {
                id: `q-${Date.now()}-${permit.id}`,
                endpoint: `/api/perizinan/${permit.id}/verify-checkin`,
                body: reqBody,
                santriId: permit.santriId,
                santriName: permit.namaSantri,
                dedupKey,
                createdAt: nowLocal,
                attempts: 1,
              },
            ];
            writeRetryQueue(retryQueueKey, nextQueue);
            setQueuedCount(nextQueue.length);
          }
          playGateTone('error');
          setScanBanner({
            tone: 'info',
            text: `Koneksi terganggu. Pencatatan kembali ${permit.namaSantri} masuk antrean kirim lokal dan akan dicoba ulang otomatis.`,
          });
        } else {
          playGateTone('error');
          setScanBanner({ tone: 'error', text: msg });
        }
      } finally {
        inFlightSantriRef.current.delete(permit.santriId);
        if (metodeApi === 'manual') {
          setManualReturningId(null);
        } else {
          processingRef.current = false;
          setProcessing(false);
        }
      }
    },
    [clearScannerTransientState, dedupStorageKey, onReload, retryQueueKey, setCooldownDisplay, user.kodeIdentitas, user.nama]
  );

  const handleConfirmGateCheckout = async () => {
    if (!pendingCheckout || submittingCheckout) return;

    const chosenReason = QUICK_GATE_REASONS.find((r) => r.id === selectedReasonId);
    const isLainnya = selectedReasonId === 'lainnya';
    const alasanFinal = (isLainnya ? customReasonText : chosenReason?.label || '').trim();
    const tujuanFinal = (
      isLainnya ? customReasonText : chosenReason?.tujuan || chosenReason?.label || ''
    ).trim();

    if (!alasanFinal) {
      setScanBanner({
        tone: 'error',
        text: 'Pilih alasan keluar atau isi kolom Lainnya terlebih dahulu.',
      });
      return;
    }

    if (!batasKembaliInput) {
      setScanBanner({
        tone: 'error',
        text: 'Tentukan batas jam kembali terlebih dahulu.',
      });
      return;
    }

    const batasIso =
      batasKembaliInput.length === 16 ? `${batasKembaliInput}:00` : batasKembaliInput;
    const tOut = new Date(pendingCheckout.waktuKeluar).getTime();
    const tDue = new Date(batasIso).getTime();
    if (Number.isNaN(tDue) || (!Number.isNaN(tOut) && tDue < tOut)) {
      setScanBanner({
        tone: 'error',
        text: 'Batas jam kembali harus sama atau setelah waktu keluar.',
      });
      return;
    }

    // Double-check agar tidak ada izin keluar ganda di sisi klien sebelum kirim
    const existingActive = findActiveKeluarPermitForSantri(pendingCheckout.santri.id);
    if (existingActive) {
      setPendingCheckout(null);
      setScanBanner({
        tone: 'info',
        text: `Izin keluar masih aktif (${existingActive.kodeIzin}) — tidak dibuat izin ganda.`,
      });
      return;
    }

    setSubmittingCheckout(true);
    setScanBanner(null);
    const petugasIdentitas = `${user.nama} (${user.kodeIdentitas})`;
    const targetSantri = pendingCheckout.santri;

    try {
      let created: PerizinanRecord;
      if (pendingCheckout.existingApprovedPermit) {
        const res = await apiRequest<{ data: PerizinanRecord }>(
          `/api/perizinan/${pendingCheckout.existingApprovedPermit.id}/verify-checkout`,
          {
            method: 'POST',
            body: {
              metode: pendingCheckout.metodeApi,
              qrToken: targetSantri.qrCodeToken,
              petugasIdentitas,
              waktuAktual: pendingCheckout.waktuKeluar,
              verificationMeta: pendingCheckout.verificationMeta,
            },
          }
        );
        created = res.data;
      } else {
        const res = await apiRequest<{ data: PerizinanRecord }>(
          '/api/perizinan/gate-checkout',
          {
            method: 'POST',
            body: {
              santriId: targetSantri.id,
              metode: pendingCheckout.metodeApi,
              qrToken: targetSantri.qrCodeToken,
              petugasIdentitas,
              waktuAktual: pendingCheckout.waktuKeluar,
              batasKembali: batasIso,
              alasan: alasanFinal,
              tujuan: tujuanFinal || alasanFinal,
              jenisIzin: chosenReason?.jenisIzin || 'Izin Kegiatan Luar',
              verificationMeta: pendingCheckout.verificationMeta,
            },
          }
        );
        created = res.data;
      }

      // Perbarui daftar aktif KELUAR seketika & beri jeda per-santri agar tidak duplikat
      setOptimisticActivePermits((prev) => [
        created,
        ...prev.filter((p) => p.id !== created.id),
      ]);
      recordDailyDedupKey(dedupStorageKey, `checkout:${targetSantri.id}`);
      santriCooldownUntilRef.current.set(targetSantri.id, Date.now() + 10000);
      clearScannerTransientState();
      cooldownUntilRef.current = Date.now() + 2500;
      setCooldownDisplay(3);

      const timeLabel = formatTimeOnly(created.waktuKeluarAktual || pendingCheckout.waktuKeluar);
      playGateTone('success');
      setLastResult({
        santri: targetSantri,
        methodLabel: pendingCheckout.methodLabel,
        confidence: pendingCheckout.confidence,
        statusIzin: `${created.alasan} (${created.kodeIzin}) · Batas ${formatCompactDateTime(
          created.batasKembali
        )}`,
        phaseLabel: 'KELUAR — Izin Aktif Dicatat',
        badgeLabel: 'KELUAR',
        tone: 'success',
        scannedAt: timeLabel,
      });
      setScanBanner({
        tone: 'success',
        text: `${targetSantri.nama} tercatat KELUAR (${created.kodeIzin}).`,
      });
      setRecentLogs((prev) => {
        const nextEntry: GateActivityEntry = {
          id: `live-out-${Date.now()}-${created.id}`,
          santriName: `${targetSantri.nama} (${targetSantri.nis})`,
          methodLabel:
            pendingCheckout.confidence !== undefined
              ? `${pendingCheckout.methodLabel} · ${pendingCheckout.confidence}%`
              : pendingCheckout.methodLabel,
          outcomeLabel: `Keluar · ${created.alasan}`,
          timeLabel,
        };
        return [nextEntry, ...prev].slice(0, 5);
      });

      setPendingCheckout(null);
      setCustomReasonText('');
      void onReload().catch(() => undefined);
    } catch (err) {
      playGateTone('error');
      setScanBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan izin keluar.',
      });
    } finally {
      setSubmittingCheckout(false);
    }
  };

  const handleCloseLiburanForm = useCallback(() => {
    setLiburanFormOpen(false);
  }, []);

  const handleLiburanScheduleSaved = useCallback(
    (savedCfg: ModeLiburanConfig, nextSchedule: LiburanScheduleState) => {
      setLiburanSchedule(nextSchedule);
      setLiburanMonitoring((prev) => (prev ? { ...prev, config: savedCfg } : prev));
      setNowTick(Date.now());
      setLiburanFormOpen(false);
      playGateTone('success');

      const nextStatus = evaluateLiburanScheduleStatus(nextSchedule, Date.now());
      setScanBanner({
        tone: nextStatus === 'active' ? 'success' : 'info',
        text:
          nextStatus === 'active'
            ? `Jadwal "${nextSchedule.judulPeriode}" disimpan & aktif. Pemindaian otomatis Mode Liburan siap berjalan.`
            : nextStatus === 'before_start'
            ? `Jadwal "${nextSchedule.judulPeriode}" disimpan. Pemindaian otomatis berangkat aktif pada ${formatScheduleDateTimeId(
                nextSchedule.tanggalBerangkat,
                nextSchedule.jamBerangkat
              )}.`
            : `Jadwal "${nextSchedule.judulPeriode}" disimpan, namun sudah melewati batas kembali.`,
      });
    },
    []
  );

  const executeLiburanAutoCheckout = useCallback(
    async (
      santri: SantriRecord,
      metodeApi: 'qr_code' | 'face_recognition',
      methodLabel: GateVerifyMethodLabel,
      confidence?: number,
      verificationMeta?: VerificationMetaPayload
    ) => {
      if (processingRef.current || inFlightSantriRef.current.has(santri.id)) return;

      const schedule = liburanScheduleRef.current;
      const statusNow = evaluateLiburanScheduleStatus(schedule, Date.now());
      if (statusNow !== 'active') {
        setScanBanner({
          tone: 'info',
          text:
            statusNow === 'unset'
              ? 'Jadwal liburan belum diatur. Buka Atur Jadwal Liburan terlebih dahulu.'
              : 'Di luar jadwal berangkat aktif. Pemindaian otomatis keberangkatan dijeda.',
        });
        return;
      }

      const existingActive = findActiveKeluarPermitForSantri(santri.id);
      if (existingActive) return;

      const dedupKey = `liburan_out:${santri.id}:${schedule.judulPeriode.trim().toLowerCase()}`;
      inFlightSantriRef.current.add(santri.id);
      processingRef.current = true;
      setProcessing(true);
      setScanBanner(null);

      const waktuAktual = formatNowLocalIso();
      const batasIso = `${schedule.batasTanggalKembali}T${schedule.batasJamKembali}:00`;
      const periodeLabel = schedule.judulPeriode.trim();
      const petugasIdentitas = `${user.nama} (${user.kodeIdentitas})`;
      const metaPayload: VerificationMetaPayload = verificationMeta ?? {
        method:
          metodeApi === 'face_recognition'
            ? 'face'
            : methodLabel === 'Verifikasi NIS'
            ? 'nis'
            : 'qr',
        score: confidence,
        verifiedAt: waktuAktual,
      };
      const reqBody: Record<string, unknown> = {
        santriId: santri.id,
        metode: metodeApi,
        qrToken: santri.qrCodeToken,
        petugasIdentitas,
        waktuAktual,
        batasKembali: batasIso,
        alasan: periodeLabel,
        tujuan: 'Kepulangan Liburan Resmi Pondok',
        jenisIzin: 'Liburan Resmi',
        verificationMeta: metaPayload,
      };

      try {
        const res = await apiRequest<{ data: PerizinanRecord }>(
          '/api/perizinan/gate-checkout',
          {
            method: 'POST',
            body: reqBody,
          }
        );
        const created = res.data;

        setOptimisticActivePermits((prev) => [
          created,
          ...prev.filter((p) => p.id !== created.id),
        ]);
        recordDailyDedupKey(dedupStorageKey, dedupKey);
        santriCooldownUntilRef.current.set(santri.id, Date.now() + 8000);
        clearScannerTransientState();
        cooldownUntilRef.current = Date.now() + 2500;
        setCooldownDisplay(3);

        const timeLabel = formatTimeOnly(created.waktuKeluarAktual || waktuAktual);
        playGateTone('success');
        setLastResult({
          santri,
          methodLabel,
          confidence,
          statusIzin: `${periodeLabel} (${created.kodeIzin}) · Batas kembali ${formatCompactDateTime(
            created.batasKembali
          )}`,
          phaseLabel: 'LIBURAN — Berangkat Tercatat Otomatis',
          badgeLabel: 'LIBURAN',
          tone: 'info',
          scannedAt: timeLabel,
        });
        setScanBanner({
          tone: 'success',
          text: `${santri.nama} otomatis tercatat LIBURAN (${created.kodeIzin}) via ${methodLabel}.`,
        });
        setRecentLogs((prev) => {
          const nextEntry: GateActivityEntry = {
            id: `live-lib-${Date.now()}-${created.id}`,
            santriName: `${santri.nama} (${santri.nis})`,
            methodLabel: confidence !== undefined ? `${methodLabel} · ${confidence}%` : methodLabel,
            outcomeLabel: 'LIBURAN · Auto-Catat Berangkat',
            timeLabel,
          };
          return [nextEntry, ...prev].slice(0, 5);
        });
        void onReload().catch(() => undefined);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal mencatat keberangkatan liburan.';
        santriCooldownUntilRef.current.set(santri.id, Date.now() + 8000);
        if (
          msg.toLowerCase().includes('sudah tercatat') ||
          msg.toLowerCase().includes('tidak dibuat catatan ganda')
        ) {
          recordDailyDedupKey(dedupStorageKey, dedupKey);
          setScanBanner({ tone: 'info', text: msg });
          void onReload().catch(() => undefined);
        } else if (isRetryableNetworkError(err)) {
          const currentQueue = readRetryQueue(retryQueueKey);
          if (!currentQueue.some((q) => q.dedupKey === dedupKey)) {
            const nextQueue = [
              ...currentQueue,
              {
                id: `q-${Date.now()}-${santri.id}`,
                endpoint: '/api/perizinan/gate-checkout',
                body: reqBody,
                santriId: santri.id,
                santriName: santri.nama,
                dedupKey,
                createdAt: waktuAktual,
                attempts: 1,
              },
            ];
            writeRetryQueue(retryQueueKey, nextQueue);
            setQueuedCount(nextQueue.length);
          }
          playGateTone('error');
          setScanBanner({
            tone: 'info',
            text: `Koneksi terganggu. Catatan liburan ${santri.nama} disimpan ke antrean kirim lokal dan akan dicoba ulang otomatis.`,
          });
        } else {
          playGateTone('error');
          setScanBanner({ tone: 'error', text: msg });
        }
      } finally {
        inFlightSantriRef.current.delete(santri.id);
        processingRef.current = false;
        setProcessing(false);
      }
    },
    [clearScannerTransientState, dedupStorageKey, findActiveKeluarPermitForSantri, onReload, retryQueueKey, setCooldownDisplay, user.kodeIdentitas, user.nama]
  );

  const handleConfirmLiburanReturn = async () => {
    if (!pendingLiburan || submittingLiburan) return;
    const draft = pendingLiburan;
    setSubmittingLiburan(true);
    try {
      await executeReturnCheckin(
        draft.activeLiburanPermit,
        draft.santri,
        draft.metodeApi,
        draft.methodLabel,
        draft.confidence,
        draft.verificationMeta
      );
      setPendingLiburan(null);
    } finally {
      setSubmittingLiburan(false);
    }
  };

  const handleDismissLiburanReturn = () => {
    if (pendingLiburan) {
      // Debounce 8 detik agar kamera tidak langsung memicu dialog ulang untuk santri yang sama
      santriCooldownUntilRef.current.set(pendingLiburan.santri.id, Date.now() + 8000);
    }
    setPendingLiburan(null);
    cooldownUntilRef.current = Date.now() + 2000;
    setCooldownDisplay(2);
    setScanBanner({
      tone: 'info',
      text: 'Deteksi diabaikan. Status santri tetap LIBURAN (tidak ada perubahan log).',
    });
  };

  const processGateVerification = useCallback(
    async (
      santri: SantriRecord,
      methodLabel: GateVerifyMethodLabel,
      confidence?: number,
      metaExtra?: { distance?: number; margin?: number }
    ) => {
      const now = Date.now();
      if (processingRef.current || inFlightSantriRef.current.has(santri.id)) return;

      const lockedUntil = santriCooldownUntilRef.current.get(santri.id) ?? 0;
      if (now < lockedUntil) return;

      const metodeApi: 'qr_code' | 'face_recognition' =
        methodLabel === 'Verifikasi Wajah' ? 'face_recognition' : 'qr_code';
      const metaMethod: VerificationMetaMethod =
        methodLabel === 'Verifikasi Wajah'
          ? 'face'
          : methodLabel === 'Verifikasi NIS'
          ? 'nis'
          : 'qr';
      const verificationMeta: VerificationMetaPayload = {
        method: metaMethod,
        score: confidence,
        distance: metaExtra?.distance,
        margin: metaExtra?.margin,
        verifiedAt: formatNowLocalIso(),
      };
      const activeTicket = findActiveKeluarPermitForSantri(santri.id);

      if (gateModeRef.current === 'keluar') {
        // Jika panel konfirmasi keluar sudah terbuka, jangan menimpa atau membuat duplikat
        if (pendingCheckoutRef.current) return;

        if (activeTicket) {
          santriCooldownUntilRef.current.set(santri.id, now + 6000);
          cooldownUntilRef.current = now + 2000;
          setCooldownDisplay(2);
          setScanBanner({
            tone: 'info',
            text: `${santri.nama} masih berstatus KELUAR (${activeTicket.kodeIzin}) — tidak dibuat izin ganda.`,
          });
          return;
        }

        // Cocok Data Master dan belum ada izin aktif -> buka panel ringkas 1-klik
        const readyApproved = perizinanListRef.current.find(
          (p) => p.santriId === santri.id && p.status === 'disetujui'
        );
        const nowLocal = formatNowLocalIso();
        playGateTone('lock');
        setScanBanner(null);

        if (readyApproved) {
          const matchedQuick = QUICK_GATE_REASONS.find(
            (r) => r.id !== 'lainnya' && r.jenisIzin === readyApproved.jenisIzin
          );
          if (matchedQuick) {
            setSelectedReasonId(matchedQuick.id);
            setCustomReasonText('');
          } else {
            setSelectedReasonId('lainnya');
            setCustomReasonText(readyApproved.alasan || readyApproved.tujuan || '');
          }
          setBatasKembaliInput(normalizeDateTimeLocalInput(readyApproved.batasKembali));
        } else {
          setSelectedReasonId(QUICK_GATE_REASONS[0].id);
          setCustomReasonText('');
          setBatasKembaliInput(
            formatDateTimeLocalInput(new Date(Date.now() + 2 * 60 * 60 * 1000))
          );
        }

        setPendingCheckout({
          santri,
          methodLabel,
          metodeApi,
          confidence,
          verificationMeta,
          waktuKeluar: nowLocal,
          existingApprovedPermit: readyApproved ?? null,
        });
        return;
      }

      if (gateModeRef.current === 'liburan') {
        if (pendingLiburanRef.current) return;

        const nowLocal = formatNowLocalIso();
        if (activeTicket) {
          if (activeTicket.jenisIzin === 'Liburan Resmi') {
            // Jangan auto-catat ganda atau langsung check-in; tampilkan dialog konfirmasi kembali
            playGateTone('lock');
            setScanBanner(null);
            setPendingLiburan({
              santri,
              methodLabel,
              metodeApi,
              confidence,
              verificationMeta,
              waktuAktual: nowLocal,
              activeLiburanPermit: activeTicket,
            });
          } else {
            santriCooldownUntilRef.current.set(santri.id, now + 8000);
            cooldownUntilRef.current = now + 2000;
            setCooldownDisplay(2);
            setScanBanner({
              tone: 'info',
              text: `${santri.nama} masih memiliki izin insidental aktif (${activeTicket.kodeIzin} · ${activeTicket.jenisIzin}). Selesaikan di Mode Kembali terlebih dahulu.`,
            });
          }
          return;
        }

        // Guard jadwal: keberangkatan otomatis hanya jalan jika jadwal sudah diatur & sedang aktif
        const schedStatus = liburanScheduleStatusRef.current;
        if (schedStatus !== 'active') {
          const lastWarn = neutralNoticeAtRef.current.get(`sched-${santri.id}`) ?? 0;
          if (now - lastWarn > 4000) {
            neutralNoticeAtRef.current.set(`sched-${santri.id}`, now);
            cooldownUntilRef.current = now + 2000;
            setCooldownDisplay(2);
            const sched = liburanScheduleRef.current;
            setScanBanner({
              tone: 'info',
              text:
                schedStatus === 'unset'
                  ? 'Pemindaian otomatis Mode Liburan dijeda karena jadwal belum diatur. Klik Atur Jadwal Liburan.'
                  : schedStatus === 'before_start'
                  ? `Pemindaian otomatis Mode Liburan dijeda (dimulai ${formatScheduleDateTimeId(
                      sched.tanggalBerangkat,
                      sched.jamBerangkat
                    )}).`
                  : `Periode keberangkatan sudah melewati batas kembali (${formatScheduleDateTimeId(
                      sched.batasTanggalKembali,
                      sched.batasJamKembali
                    )}).`,
            });
          }
          return;
        }

        // Dalam jadwal berangkat aktif -> auto-catat LIBURAN tanpa konfirmasi satu per satu
        await executeLiburanAutoCheckout(
          santri,
          metodeApi,
          methodLabel,
          confidence,
          verificationMeta
        );
        return;
      }

      // MODE KEMBALI: auto-catat HANYA jika cocok dengan izin KELUAR aktif
      if (activeTicket) {
        await executeReturnCheckin(
          activeTicket,
          santri,
          metodeApi,
          methodLabel,
          confidence,
          verificationMeta
        );
        return;
      }

      // Tidak ada izin keluar aktif: jangan check-in dan jangan buat izin baru
      const lastNeutral = neutralNoticeAtRef.current.get(santri.id) ?? 0;
      if (now - lastNeutral > 4000) {
        neutralNoticeAtRef.current.set(santri.id, now);
        cooldownUntilRef.current = now + 2000;
        setCooldownDisplay(2);
        setScanBanner({
          tone: 'info',
          text: `Tidak ada izin keluar aktif untuk ${santri.nama}.`,
        });
      }
    },
    [executeLiburanAutoCheckout, executeReturnCheckin, findActiveKeluarPermitForSantri, setCooldownDisplay]
  );

  const handleSelectVerificationSantri = (santri: SantriRecord) => {
    // Tutup dan bersihkan dropdown tanpa mereset draft form atau cooldown kamera
    setIdentifierInput('');
    setDebouncedIdentifierQuery('');
    setIdentifierDropdownOpen(false);

    if (gateModeRef.current === 'keluar' && pendingCheckoutRef.current) {
      setScanBanner({
        tone: 'info',
        text: `Selesaikan atau batalkan konfirmasi keluar untuk ${pendingCheckoutRef.current.santri.nama} terlebih dahulu.`,
      });
      return;
    }
    if (gateModeRef.current === 'liburan' && pendingLiburanRef.current) {
      setScanBanner({
        tone: 'info',
        text: `Selesaikan atau abaikan konfirmasi kembali liburan untuk ${pendingLiburanRef.current.santri.nama} terlebih dahulu.`,
      });
      return;
    }

    const lockedUntil = santriCooldownUntilRef.current.get(santri.id) ?? 0;
    const now = Date.now();
    if (now < lockedUntil) {
      const remainSec = Math.max(1, Math.ceil((lockedUntil - now) / 1000));
      setScanBanner({
        tone: 'info',
        text: `${santri.nama} masih dalam jeda anti-duplikat (${remainSec} dtk). Tunggu sebentar sebelum memproses ulang.`,
      });
      return;
    }

    clearScannerTransientState();
    void processGateVerification(santri, 'Verifikasi NIS');
  };

  const handleIdentifierSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = identifierInput.trim();
    if (!raw) return;
    const match = matchIdentifierToSantri(raw, santriListRef.current);
    if (!match) {
      const q = raw.toLowerCase();
      const hasMatches = santriListRef.current.some(
        (s) =>
          s.nama.toLowerCase().includes(q) ||
          s.nis.toLowerCase().includes(q) ||
          (s.asrama || '').toLowerCase().includes(q) ||
          (s.namaKelas || '').toLowerCase().includes(q) ||
          (s.kamar || '').toLowerCase().includes(q) ||
          (s.qrCodeToken || '').toLowerCase().includes(q)
      );
      setDebouncedIdentifierQuery(raw);
      setIdentifierDropdownOpen(true);
      playGateTone('error');
      setScanBanner({
        tone: 'error',
        text: hasMatches
          ? 'Ditemukan beberapa kecocokan nama/data. Pilih santri dari daftar saran di bawah atau ketik NIS/QR eksak.'
          : 'Tidak ditemukan santri dengan Nama, NIS, atau QR tersebut di Data Master.',
      });
      return;
    }
    setIdentifierInput('');
    setDebouncedIdentifierQuery('');
    setIdentifierDropdownOpen(false);
    clearScannerTransientState();
    void processGateVerification(
      match.santri,
      match.source === 'qr' ? 'Verifikasi QR' : 'Verifikasi NIS'
    );
  };

  // Hybrid simultaneous scanning loop (Wajah + QR Code bersamaan)
  useEffect(() => {
    if (!open || !cameraActive) return;

    const intervalId = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return;
      }

      const tab = activeTabRef.current;

      if (tab === 'verifikasi') {
        if (processingRef.current || Date.now() < cooldownUntilRef.current) {
          return;
        }
        // Tahan pemindaian baru selama panel 1-klik Mode Keluar / Liburan sedang terbuka
        if (gateModeRef.current === 'keluar' && pendingCheckoutRef.current) {
          return;
        }
        if (
          gateModeRef.current === 'liburan' &&
          (pendingLiburanRef.current || liburanFormOpenRef.current)
        ) {
          return;
        }
        // Jeda pemindaian otomatis Mode Liburan saat jadwal belum diatur/di luar jadwal & belum ada santri berstatus LIBURAN
        if (
          gateModeRef.current === 'liburan' &&
          liburanScheduleStatusRef.current !== 'active' &&
          activeLiburanPermitsRef.current.length === 0
        ) {
          return;
        }

        // 1. Prioritas Utama: QR Code deterministik pada frame yang sama
        const decodedQr = decodeQrFromVideo(video, qrCanvasRef.current);
        if (decodedQr) {
          const qrMatch = matchIdentifierToSantri(decodedQr, santriListRef.current);
          if (qrMatch) {
            faceStreakRef.current = null;
            unrecognizedStreakRef.current = 0;
            void processGateVerification(
              qrMatch.santri,
              qrMatch.source === 'qr' ? 'Verifikasi QR' : 'Verifikasi NIS'
            );
            return;
          }
          const now = Date.now();
          if (
            !lastQrNoticeRef.current ||
            lastQrNoticeRef.current.raw !== decodedQr ||
            now - lastQrNoticeRef.current.at > 2500
          ) {
            lastQrNoticeRef.current = { raw: decodedQr, at: now };
            cooldownUntilRef.current = now + 2000;
            playGateTone('error');
            setScanBanner({
              tone: 'info',
              text: 'Bukan data santri terdaftar.',
            });
          }
          return;
        }

        // 2. Lapisan Verifikasi/Percepatan Wajah Neural (128-D L2-normalized, async non-overlap, 3 frame beruntun)
        if (faceModelStateRef.current !== 'ready' || faceInferInFlightRef.current) {
          return;
        }
        faceInferInFlightRef.current = true;
        void (async () => {
          try {
            const capture = await extractFaceCaptureFromVideo(video, {
              thumbCanvas: faceThumbCanvasRef.current,
              roiCanvas: faceRoiCanvasRef.current,
            });
            // Abaikan hasil async bila kamera berhenti, tab berubah, dialog terbuka, atau sedang cooldown
            if (
              !cameraActiveRef.current ||
              activeTabRef.current !== 'verifikasi' ||
              processingRef.current ||
              Date.now() < cooldownUntilRef.current ||
              (gateModeRef.current === 'keluar' && pendingCheckoutRef.current) ||
              (gateModeRef.current === 'liburan' &&
                (pendingLiburanRef.current || liburanFormOpenRef.current))
            ) {
              return;
            }
            if (!capture.quality.ok) {
              faceStreakRef.current = null;
              unrecognizedStreakRef.current = 0;
              return;
            }

            const evaluation = evaluateBestFaceMatch(
              capture.descriptor,
              santriListRef.current
            );
            if (evaluation.status !== 'matched' || !evaluation.best) {
              faceStreakRef.current = null;
              if (evaluation.status === 'ambiguous' || evaluation.status === 'unrecognized') {
                unrecognizedStreakRef.current += 1;
                const now = Date.now();
                if (
                  unrecognizedStreakRef.current >= REQUIRED_UNRECOGNIZED_FRAMES &&
                  now - lastUnrecognizedNoticeAtRef.current > 4000
                ) {
                  lastUnrecognizedNoticeAtRef.current = now;
                  unrecognizedStreakRef.current = 0;
                  setScanBanner({
                    tone: 'info',
                    text: FACE_UNRECOGNIZED_MESSAGE,
                  });
                }
              }
              return;
            }

            unrecognizedStreakRef.current = 0;
            const best = evaluation.best;
            const prevStreak = faceStreakRef.current;
            if (prevStreak && prevStreak.santriId === best.santri.id) {
              const nextCount = prevStreak.count + 1;
              faceStreakRef.current = {
                santriId: best.santri.id,
                count: nextCount,
                lastScore: best.score,
                lastDistance: best.distance,
                lastMargin: best.margin,
              };
              if (nextCount >= REQUIRED_FACE_STABILITY_FRAMES) {
                faceStreakRef.current = null;
                void processGateVerification(best.santri, 'Verifikasi Wajah', best.score, {
                  distance: best.distance,
                  margin: best.margin,
                });
              }
            } else {
              faceStreakRef.current = {
                santriId: best.santri.id,
                count: 1,
                lastScore: best.score,
                lastDistance: best.distance,
                lastMargin: best.margin,
              };
            }
          } catch {
            // Abaikan frame yang belum siap
            faceStreakRef.current = null;
          } finally {
            faceInferInFlightRef.current = false;
          }
        })();
      } else if (tab === 'daftar') {
        // Tab Daftar Wajah: pindai QR Code untuk mengunci data santri secara otomatis
        const decodedQr = decodeQrFromVideo(video, qrCanvasRef.current);
        if (!decodedQr) return;

        const qrMatch = matchIdentifierToSantri(decodedQr, santriListRef.current);
        const now = Date.now();
        if (qrMatch) {
          const qrMatchedSantri = qrMatch.santri;
          const recentlyLockedSame =
            lastEnrollLockQrRef.current?.santriId === qrMatchedSantri.id &&
            now - lastEnrollLockQrRef.current.at < 2500;
          if (!recentlyLockedSame) {
            lastEnrollLockQrRef.current = { santriId: qrMatchedSantri.id, at: now };
            setLockedEnrollSantriId(qrMatchedSantri.id);
            setConfirmDeleteFaceId(null);
            setManualSearch('');
            playGateTone('lock');
            setEnrollBanner({
              tone: 'info',
              text: `QR terbaca! Data ${qrMatchedSantri.nama} dikunci. Arahkan wajah lalu tekan REKAM & SIMPAN WAJAH.`,
            });
          }
        } else if (
          !lastQrNoticeRef.current ||
          lastQrNoticeRef.current.raw !== decodedQr ||
          now - lastQrNoticeRef.current.at > 2500
        ) {
          lastQrNoticeRef.current = { raw: decodedQr, at: now };
          playGateTone('error');
          setEnrollBanner({
            tone: 'error',
            text: 'QR Code tidak dikenali. Gunakan kartu QR santri resmi atau cari manual.',
          });
        }
      }
    }, 320);

    return () => {
      window.clearInterval(intervalId);
      clearScannerTransientState();
    };
  }, [cameraActive, clearScannerTransientState, open, processGateVerification]);

  const handleEnrollLockedSantri = async () => {
    if (!lockedEnrollSantri) {
      setEnrollBanner({
        tone: 'error',
        text: 'Pindai QR santri atau pilih santri secara manual terlebih dahulu.',
      });
      return;
    }
    if (!cameraActive || !videoRef.current) {
      await startCamera();
      return;
    }

    setEnrolling(true);
    setEnrollBanner(null);
    try {
      const capture = await extractFaceCaptureFromVideo(videoRef.current, {
        thumbCanvas: faceThumbCanvasRef.current,
        roiCanvas: faceRoiCanvasRef.current,
      });
      if (!capture.quality.ok) {
        playGateTone('error');
        setEnrollBanner({
          tone: 'error',
          text: `Kualitas gambar belum memenuhi syarat (${capture.quality.reason || 'ulangi'}). Posisikan wajah utuh menghadap lurus ke kamera.`,
        });
        return;
      }

      const res = await enrollSantriFaceByStaff(lockedEnrollSantri.id, {
        faceDescriptor: capture.descriptor,
        faceThumbnail: capture.thumbnail,
        faceModelVersion: NEURAL_FACE_MODEL_VERSION,
      });

      if (
        !res?.data?.id ||
        res.data.id !== lockedEnrollSantri.id ||
        res.data.faceEnrolled !== true ||
        res.data.faceModelVersion !== NEURAL_FACE_MODEL_VERSION ||
        !isValidFaceDescriptorStrict(res.data.faceDescriptor)
      ) {
        throw new Error('Server belum mengonfirmasi penyimpanan embedding neural 128-D yang valid. Ulangi perekaman.');
      }

      playGateTone('success');
      setConfirmDeleteFaceId(null);
      setFaceListOverrides((prev) => ({
        ...prev,
        [res.data.id]: {
          faceEnrolled: true,
          faceDescriptor: res.data.faceDescriptor,
          faceSamples: res.data.faceSamples,
          faceModelVersion: res.data.faceModelVersion,
          faceThumbnail: res.data.faceThumbnail,
          faceEnrolledAt: res.data.faceEnrolledAt,
        },
      }));
      clearScannerTransientState();
      setEnrollBanner({
        tone: 'success',
        text: `Wajah ${res.data.nama} berhasil direkam & terverifikasi tersimpan di sistem Pos Gerbang.`,
      });
      void onReload().catch(() => undefined);
    } catch (err) {
      playGateTone('error');
      setEnrollBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan profil wajah santri.',
      });
    } finally {
      setEnrolling(false);
    }
  };

  const handleDeleteFaceBySantri = async (target: SantriRecord) => {
    if (deletingFace) return;
    if (confirmDeleteFaceId !== target.id) {
      setConfirmDeleteFaceId(target.id);
      return;
    }

    setDeletingFace(true);
    setDeletingFaceId(target.id);
    setEnrollBanner(null);
    try {
      const res = await deleteSantriFaceByStaff(target.id);
      if (
        !res?.data?.id ||
        res.data.id !== target.id ||
        res.data.faceEnrolled !== false
      ) {
        throw new Error('Server belum mengonfirmasi penghapusan profil wajah. Silakan coba lagi.');
      }
      setConfirmDeleteFaceId(null);
      setFaceListOverrides((prev) => ({
        ...prev,
        [target.id]: {
          faceEnrolled: false,
          faceDescriptor: undefined,
          faceSamples: undefined,
          faceModelVersion: undefined,
          faceThumbnail: undefined,
          faceEnrolledAt: undefined,
        },
      }));
      clearScannerTransientState();
      playGateTone('lock');
      setEnrollBanner({
        tone: 'success',
        text: `Profil wajah ${res.data.nama} berhasil dihapus & matcher lokal telah diperbarui.`,
      });
      void onReload().catch(() => undefined);
    } catch (err) {
      playGateTone('error');
      setEnrollBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus profil wajah santri.',
      });
    } finally {
      setDeletingFace(false);
      setDeletingFaceId(null);
    }
  };

  const handleDeleteLockedFace = async () => {
    if (!lockedEnrollSantri) return;
    await handleDeleteFaceBySantri(lockedEnrollSantri);
  };

  useBackLayer(
    open,
    () => {
      stopCamera();
      onClose();
    },
    'pos-gerbang'
  );

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-[#071F18] text-white flex flex-col overflow-hidden animate-modal-responsive"
      role="dialog"
      aria-modal="true"
      aria-label="Pos Gerbang Gateway Terpadu"
    >
      {/* Hidden scratch canvases for fast jsQR & face frame processing */}
      <canvas ref={qrCanvasRef} className="hidden" aria-hidden="true" />
      <canvas ref={faceThumbCanvasRef} className="hidden" aria-hidden="true" />
      <canvas ref={faceRoiCanvasRef} className="hidden" aria-hidden="true" />

      {/* Header Ringkas Pos Gerbang Al-Hikam */}
      <header className="shrink-0 bg-[#0B3D2E] border-b border-[#1E5643] px-3 sm:px-5 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          {!logoFailed ? (
            <img
              src="/logo-alhikam.png"
              alt="Logo Pondok Pesantren Al-Hikam"
              onError={() => setLogoFailed(true)}
              className="w-8 h-8 sm:w-9 sm:h-9 object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] shrink-0"
            />
          ) : (
            <AlHikamEmblem size={34} variant="gold-on-dark" />
          )}
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold tracking-tight text-white truncate">
              POS GERBANG · GATEWAY TERPADU
            </h1>
            <p className="text-[11px] text-emerald-100/85 truncate">
              Petugas Piket: <span className="font-semibold text-[#F4D87A]">{user.nama}</span>
              <span className="hidden sm:inline"> · {enrolledCount} wajah terdaftar</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            stopCamera();
            onClose();
          }}
          className="min-h-[40px] px-3 sm:px-4 py-2 rounded-lg border border-[#D4AF37]/70 bg-[#071F18]/80 hover:bg-[#114232] text-[#F4D87A] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <X className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Tutup / Kembali ke Portal</span>
          <span className="sm:hidden">Tutup</span>
        </button>
      </header>

      {/* Body Terminal Adaptif: HP flex-col | Tablet & Laptop 2-kolom */}
      <main className="flex-1 min-h-0 flex flex-col md:grid md:grid-cols-12 overflow-hidden">
        {/* KOLOM KIRI: AREA KAMERA PEMINDAI BESAR (HP h-[44vh], Tablet/Laptop 7/12 full height) */}
        <section
          aria-label="Kamera Pemindai Pos Gerbang"
          className="h-[44vh] md:h-full md:col-span-7 shrink-0 min-h-0 relative bg-[#03100C] border-b md:border-b-0 md:border-r border-[#184838] flex items-center justify-center overflow-hidden"
        >
          {cameraActive ? (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={`w-full h-full object-cover ${
                  facingMode === 'user' ? 'scale-x-[-1]' : ''
                }`}
              />

              {/* Scrim halus agar overlay tetap terbaca */}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/55" />

              {/* Bingkai Pemindai Simetris Di Tengah Layar */}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-4">
                <div className="relative w-44 h-44 sm:w-60 sm:h-60 lg:w-72 lg:h-72 rounded-3xl border border-[#D4AF37]/30">
                  {/* Sudut Emas */}
                  <span className="absolute -top-0.5 -left-0.5 w-7 h-7 border-t-[3px] border-l-[3px] border-[#D4AF37] rounded-tl-2xl" />
                  <span className="absolute -top-0.5 -right-0.5 w-7 h-7 border-t-[3px] border-r-[3px] border-[#D4AF37] rounded-tr-2xl" />
                  <span className="absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-[3px] border-l-[3px] border-[#D4AF37] rounded-bl-2xl" />
                  <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-[3px] border-r-[3px] border-[#D4AF37] rounded-br-2xl" />
                </div>
                <p className="mt-3 px-3 py-1 rounded-md bg-black/65 text-[11px] sm:text-xs font-medium text-emerald-50 text-center max-w-xs">
                  {activeTab === 'verifikasi'
                    ? gateMode === 'keluar'
                      ? 'Mode Keluar · Arahkan Wajah atau Kartu QR santri'
                      : gateMode === 'liburan'
                      ? liburanScheduleStatus === 'active'
                        ? 'Mode Liburan · Auto-catat QR & Wajah aktif'
                        : liburanScheduleStatus === 'unset'
                        ? 'Mode Liburan · Dijeda (jadwal belum diatur)'
                        : liburanScheduleStatus === 'before_start'
                        ? 'Mode Liburan · Dijeda (belum waktu berangkat)'
                        : 'Mode Liburan · Keberangkatan dijeda (batas kembali lewat)'
                      : 'Mode Kembali · Auto-catat khusus izin KELUAR aktif'
                    : 'Arahkan Kartu QR Santri untuk mengunci profil'}
                </p>
                {faceModelState === 'loading' && (
                  <p className="mt-1.5 px-2.5 py-0.5 rounded bg-black/70 text-[10px] font-medium text-[#F4D87A]">
                    Memuat model wajah neural...
                  </p>
                )}
                {faceModelState === 'error' && (
                  <p className="mt-1.5 px-2.5 py-0.5 rounded bg-rose-950/85 text-[10px] font-medium text-rose-200">
                    Model wajah gagal dimuat — gunakan QR/NIS atau ketik Nama
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="p-5 text-center space-y-3 max-w-sm">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0B3D2E] border border-[#D4AF37]/50 flex items-center justify-center text-[#D4AF37]">
                <Camera className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-bold text-white">
                  {cameraLoading ? 'Mengaktifkan Kamera Pos Gerbang...' : 'Kamera Pos Gerbang Siap'}
                </div>
                <p className="text-xs text-emerald-100/80 leading-relaxed">
                  {cameraError ||
                    'Nyalakan kamera untuk memindai wajah dan kartu QR santri secara bersamaan.'}
                </p>
              </div>
              <button
                type="button"
                disabled={cameraLoading}
                onClick={() => void startCamera()}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0B3D2E] hover:bg-[#12523E] border border-[#D4AF37]/80 text-[#F4D87A] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <Camera className="w-4 h-4" />
                <span>{cameraLoading ? 'MEMBUKA KAMERA...' : 'NYALAKAN KAMERA'}</span>
              </button>
            </div>
          )}

          {/* Kontrol Atas Kamera (Status + Sakelar Kamera Depan/Belakang) */}
          <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10">
            <div className="px-2.5 py-1.5 rounded-lg bg-black/65 border border-white/10 text-[11px] font-medium text-emerald-100 flex items-center gap-2 tabular-nums">
              <span>
                {cameraActive
                  ? activeTab === 'verifikasi'
                    ? gateMode === 'keluar'
                      ? 'Mode Keluar · Wajah + QR'
                      : gateMode === 'liburan'
                      ? liburanScheduleStatus === 'active'
                        ? 'Mode Liburan · Auto-Catat'
                        : liburanScheduleStatus === 'unset'
                        ? 'Mode Liburan · Jadwal Belum Diatur'
                        : 'Mode Liburan · Dijeda'
                      : 'Mode Kembali · Auto-Catat'
                    : 'Pindai QR + Rekam Wajah'
                  : 'Kamera Nonaktif'}
              </span>
              {cooldownSeconds > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#F4D87A] font-mono font-semibold">
                    Jeda {cooldownSeconds}d
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleToggleFacing()}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/70 hover:bg-black/85 border border-[#D4AF37]/50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <SwitchCamera className="w-4 h-4 text-[#D4AF37]" />
                <span>{facingMode === 'user' ? 'Depan' : 'Belakang'}</span>
              </button>
              {cameraActive && (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/70 hover:bg-black/85 border border-white/15 text-emerald-100 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  aria-label="Matikan kamera"
                >
                  <VideoOff className="w-4 h-4" />
                  <span className="hidden sm:inline">Matikan</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* KOLOM KANAN: PANEL TAB, DETAIL SANTRI & RIWAYAT (HP flex-1, Tablet/Laptop 5/12) */}
        <section
          aria-label="Panel Kontrol dan Hasil Pemindaian"
          className="flex-1 min-h-0 md:col-span-5 md:h-full bg-[#09281F] overflow-y-auto overscroll-contain p-3.5 sm:p-5 flex flex-col gap-4"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {/* Tab Mode Terminal */}
          <div
            role="tablist"
            aria-label="Mode Pos Gerbang"
            className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#051812] border border-[#1B4A3B] shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'verifikasi'}
              onClick={() => {
                setActiveTab('verifikasi');
                setEnrollBanner(null);
              }}
              className={`min-h-[42px] px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'verifikasi'
                  ? 'bg-[#0B3D2E] text-[#F4D87A] border border-[#D4AF37]/70'
                  : 'text-emerald-100/75 hover:text-white border border-transparent'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Verifikasi Gerbang</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'daftar'}
              onClick={() => {
                setActiveTab('daftar');
                setScanBanner(null);
              }}
              className={`min-h-[42px] px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'daftar'
                  ? 'bg-[#0B3D2E] text-[#F4D87A] border border-[#D4AF37]/70'
                  : 'text-emerald-100/75 hover:text-white border border-transparent'
              }`}
            >
              <ScanFace className="w-4 h-4 shrink-0" />
              <span>Daftar Wajah</span>
            </button>
          </div>

          {/* MODE 1: VERIFIKASI GERBANG HYBRID (MODE KELUAR 1-KLIK & MODE KEMBALI AUTO-CATAT) */}
          {activeTab === 'verifikasi' && (
            <div className="flex flex-col gap-3.5">
              {/* Sakelar Mode Keluar / Mode Kembali / Liburan */}
              <div
                role="radiogroup"
                aria-label="Pilih Arah Gerbang"
                className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#061A14] border border-[#1E5643]"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={gateMode === 'keluar'}
                  onClick={() => {
                    setGateMode('keluar');
                    setPendingLiburan(null);
                    setScanBanner(null);
                  }}
                  className={`min-h-[40px] px-2 py-2 rounded-lg text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                    gateMode === 'keluar'
                      ? 'bg-[#D4AF37] text-[#071F18]'
                      : 'text-emerald-100/80 hover:text-white'
                  }`}
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  <span>Keluar</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={gateMode === 'kembali'}
                  onClick={() => {
                    setGateMode('kembali');
                    setPendingCheckout(null);
                    setPendingLiburan(null);
                    setScanBanner(null);
                  }}
                  className={`min-h-[40px] px-2 py-2 rounded-lg text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                    gateMode === 'kembali'
                      ? 'bg-emerald-500 text-[#041811]'
                      : 'text-emerald-100/80 hover:text-white'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5 shrink-0" />
                  <span>Kembali</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={gateMode === 'liburan'}
                  onClick={() => {
                    setGateMode('liburan');
                    setPendingCheckout(null);
                    setScanBanner(null);
                  }}
                  className={`min-h-[40px] px-2 py-2 rounded-lg text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                    gateMode === 'liburan'
                      ? 'bg-sky-400 text-[#041824]'
                      : 'text-emerald-100/80 hover:text-white'
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  <span>Liburan</span>
                </button>
              </div>

              {/* Counter Inti & Pengaturan Jadwal Mode Liburan */}
              {gateMode === 'liburan' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="p-2.5 rounded-xl bg-[#07262E] border border-sky-500/40 text-center">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-sky-200/80">
                        Liburan
                      </div>
                      <div className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                        {liburanCounters.liburan}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#072A20] border border-emerald-500/40 text-center">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-200/80">
                        Sudah Kembali
                      </div>
                      <div className="text-lg font-bold font-mono tabular-nums text-emerald-200 mt-0.5">
                        {liburanCounters.sudahKembali}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#2B200B] border border-amber-500/40 text-center">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-200/80">
                        Belum Kembali
                      </div>
                      <div className="text-lg font-bold font-mono tabular-nums text-[#F4D87A] mt-0.5">
                        {liburanCounters.belumKembali}
                      </div>
                    </div>
                  </div>

                  {/* Ringkasan Jadwal Liburan & Tombol Atur */}
                  <div className="p-3 rounded-xl bg-[#061A14] border border-[#1E5643] space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[11px] font-bold text-white truncate">
                          {liburanSchedule.configured
                            ? liburanSchedule.judulPeriode
                            : 'Jadwal Liburan Belum Diatur'}
                        </div>
                        {liburanSchedule.configured ? (
                          <div className="text-[10px] text-emerald-100/75 leading-snug tabular-nums">
                            <div>
                              Berangkat:{' '}
                              <span className="text-sky-200 font-medium">
                                {formatScheduleDateTimeId(
                                  liburanSchedule.tanggalBerangkat,
                                  liburanSchedule.jamBerangkat
                                )}
                              </span>
                            </div>
                            <div>
                              Batas kembali:{' '}
                              <span className="text-[#F4D87A] font-medium">
                                {formatScheduleDateTimeId(
                                  liburanSchedule.batasTanggalKembali,
                                  liburanSchedule.batasJamKembali
                                )}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="text-[10px] text-amber-200/90 leading-snug">
                            Wajib atur judul periode, jadwal berangkat, serta batas tanggal &amp; jam
                            kembali sebelum scan otomatis aktif.
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setLiburanFormOpen((prev) => !prev)}
                        className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#0B3D2E] hover:bg-[#12523E] border border-sky-400/50 text-sky-100 text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Settings2 className="w-3 h-3 shrink-0" />
                        <span>{liburanSchedule.configured ? 'Ubah Jadwal' : 'Atur Jadwal'}</span>
                      </button>
                    </div>

                    {liburanCounters.terlambatCount > 0 && (
                      <div className="text-[10px] font-semibold text-rose-200 tabular-nums">
                        {liburanCounters.terlambatCount} santri melewati batas tanggal/jam kembali
                      </div>
                    )}
                  </div>

                  {/* Peringatan Guard jika jadwal belum diatur / di luar jadwal berangkat */}
                  {liburanScheduleStatus !== 'active' && !liburanFormOpen && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-amber-950/60 border border-amber-500/60 text-amber-100 text-xs space-y-2"
                    >
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                        <p className="leading-relaxed">
                          {liburanScheduleStatus === 'unset'
                            ? 'Pemindaian otomatis Mode Liburan dijeda karena jadwal belum lengkap. Atur Judul Periode Liburan, Tanggal & Jam Berangkat, Batas Tanggal Kembali, dan Batas Jam Kembali terlebih dahulu.'
                            : liburanScheduleStatus === 'before_start'
                            ? `Di luar jadwal berangkat. Pemindaian otomatis keberangkatan dijeda sampai ${formatScheduleDateTimeId(
                                liburanSchedule.tanggalBerangkat,
                                liburanSchedule.jamBerangkat
                              )}.`
                            : `Periode keberangkatan sudah melewati batas kembali (${formatScheduleDateTimeId(
                                liburanSchedule.batasTanggalKembali,
                                liburanSchedule.batasJamKembali
                              )}). Pemindaian otomatis keberangkatan dijeda; santri yang masih berstatus LIBURAN tetap dapat dikonfirmasi kembali.`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLiburanFormOpen(true)}
                        className="min-h-[36px] w-full px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#231904] text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Settings2 className="w-3.5 h-3.5" />
                        <span>
                          {liburanScheduleStatus === 'unset'
                            ? 'Atur Jadwal Liburan'
                            : 'Ubah Jadwal Liburan'}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Form Pengaturan Jadwal Liburan Inline Terisolasi (React.memo + Auto-Save Draft) */}
                  {liburanFormOpen && (
                    <LiburanScheduleEditor
                      draftStorageKey={liburanDraftStorageKey}
                      periodeId={liburanMonitoring?.config?.id || ''}
                      seedValues={liburanSeedValues}
                      onClose={handleCloseLiburanForm}
                      onSaved={handleLiburanScheduleSaved}
                    />
                  )}
                </div>
              )}

              {/* Input Cepat Nama / NIS / QR dengan Live Autocomplete + Tombol Cek NIS/QR */}
              <div ref={identifierSearchWrapRef} className="relative space-y-1.5">
                <form onSubmit={handleIdentifierSubmit} className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-[#D4AF37] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="pos-gerbang-verifikasi-search"
                      type="text"
                      value={identifierInput}
                      onFocus={() => {
                        if (identifierInput.trim()) setIdentifierDropdownOpen(true);
                      }}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setIdentifierInput(nextVal);
                        setIdentifierDropdownOpen(Boolean(nextVal.trim()));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setIdentifierDropdownOpen(false);
                        }
                      }}
                      placeholder="Ketik Nama, NIS, atau scan QR santri..."
                      aria-label="Ketik Nama, NIS, atau scan QR santri"
                      aria-expanded={identifierDropdownOpen && Boolean(identifierInput.trim())}
                      aria-autocomplete="list"
                      autoComplete="off"
                      className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#245C4A] bg-[#061A14] text-white placeholder:text-emerald-100/45 focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!identifierInput.trim()}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B3D2E] hover:bg-[#12523E] disabled:opacity-50 border border-[#D4AF37]/60 text-[#F4D87A] text-xs font-bold whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
                  >
                    Cek NIS/QR
                  </button>
                </form>

                {identifierDropdownOpen && identifierInput.trim().length > 0 && (
                  <div
                    role="listbox"
                    aria-label="Hasil pencarian santri"
                    className="rounded-xl border border-[#245C4A] bg-[#061A14] shadow-lg max-h-60 overflow-y-auto divide-y divide-[#143B2E]"
                  >
                    {debouncedIdentifierQuery.trim() !== identifierInput.trim() ? (
                      <div className="px-3 py-2.5 text-[11px] text-emerald-100/70">
                        Mencari data santri...
                      </div>
                    ) : identifierSuggestions.length === 0 ? (
                      <div className="px-3 py-3 text-[11px] text-emerald-100/70 leading-relaxed">
                        Tidak ada santri yang cocok dengan &ldquo;{identifierInput.trim()}&rdquo;.
                        Pastikan Nama, NIS, atau QR sesuai Data Master.
                      </div>
                    ) : (
                      identifierSuggestions.map((s) => {
                        const activePermit = activePermitBySantriId.get(s.id);
                        const hasReturned = returnedSantriIds.has(s.id);
                        const badge = activePermit
                          ? activePermit.jenisIzin === 'Liburan Resmi'
                            ? {
                                label: 'Liburan',
                                cls: 'bg-[#3B3014] border-[#D4AF37]/60 text-[#F4D87A]',
                              }
                            : {
                                label: 'Keluar',
                                cls: 'bg-rose-950/80 border-rose-500/60 text-rose-200',
                              }
                          : hasReturned
                          ? {
                              label: 'Kembali',
                              cls: 'bg-[#0E4A36] border-emerald-500/60 text-emerald-200',
                            }
                          : null;

                        return (
                          <button
                            key={s.id}
                            type="button"
                            role="option"
                            aria-selected={false}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleSelectVerificationSantri(s)}
                            className="w-full px-3 py-2.5 text-left hover:bg-[#0B3D2E] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-white truncate">
                                {s.nama}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-emerald-100/75 truncate">
                                NIS {s.nis} • {s.asrama}
                                {s.kamar ? ` / Kmr ${s.kamar}` : ''}
                                {s.namaKelas ? ` • ${s.namaKelas}` : ''}
                              </div>
                            </div>
                            {badge ? (
                              <span
                                className={`px-2 py-0.5 rounded-md border text-[10px] font-bold shrink-0 whitespace-nowrap ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            ) : (
                              <span className="text-[10px] font-semibold text-emerald-200/65 shrink-0 whitespace-nowrap">
                                Di Pondok
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {queuedCount > 0 && (
                <div className="px-3 py-2 rounded-lg bg-amber-950/60 border border-amber-500/50 text-[11px] text-amber-100 flex items-center justify-between gap-2">
                  <span>{queuedCount} catatan menunggu kirim ulang otomatis</span>
                  <button
                    type="button"
                    onClick={() => void flushRetryQueue()}
                    className="font-bold text-[#F4D87A] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Coba Kirim
                  </button>
                </div>
              )}

              {scanBanner && (
                <div
                  role={scanBanner.tone === 'error' ? 'alert' : 'status'}
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                    scanBanner.tone === 'error'
                      ? 'bg-rose-950/70 border-rose-700/70 text-rose-200'
                      : scanBanner.tone === 'success'
                      ? 'bg-[#0E4A36] border-emerald-500/60 text-emerald-100'
                      : 'bg-[#0B3D2E] border-[#2C6B54] text-emerald-100'
                  }`}
                >
                  {scanBanner.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F4D87A]" />
                  )}
                  <span className="leading-relaxed">{scanBanner.text}</span>
                </div>
              )}

              {/* PANEL RINGKAS 1-KLIK: MODE KELUAR */}
              {gateMode === 'keluar' && pendingCheckout && (
                <div className="p-3.5 sm:p-4 rounded-xl bg-[#0B3D2E] border-2 border-[#D4AF37] space-y-3">
                  <div className="flex items-start justify-between gap-2 pb-2 border-b border-white/10">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-[#F4D87A]">
                        Konfirmasi Izin Keluar Cepat
                      </div>
                      <div className="text-sm sm:text-base font-bold text-white leading-snug">
                        {pendingCheckout.santri.nama}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-emerald-100/85">
                        NIS {pendingCheckout.santri.nis} · {pendingCheckout.santri.asrama}
                        {pendingCheckout.santri.kamar
                          ? ` (Kamar ${pendingCheckout.santri.kamar})`
                          : ''}
                      </div>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[#F4D87A] shrink-0">
                      {formatTimeOnly(pendingCheckout.waktuKeluar)}
                    </span>
                  </div>

                  {pendingCheckout.existingApprovedPermit && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-[#061A14] border border-emerald-500/40 text-[11px] text-emerald-200">
                      Menautkan izin disetujui: {pendingCheckout.existingApprovedPermit.kodeIzin}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-emerald-100">
                      Alasan / Tujuan Keluar
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_GATE_REASONS.map((option) => {
                        const active = selectedReasonId === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => setSelectedReasonId(option.id)}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#D4AF37] border-[#D4AF37] text-[#071F18]'
                                : 'bg-[#061A14] border-[#245C4A] text-emerald-100 hover:border-[#D4AF37]/60'
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>

                    {selectedReasonId === 'lainnya' && (
                      <input
                        type="text"
                        value={customReasonText}
                        onChange={(e) => setCustomReasonText(e.target.value)}
                        placeholder="Tulis alasan / tujuan keluar santri..."
                        maxLength={200}
                        className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-[#245C4A] bg-[#061A14] text-white placeholder:text-emerald-100/50 focus:outline-none focus:border-[#D4AF37]"
                      />
                    )}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="pos-gerbang-batas-kembali"
                      className="block text-[11px] font-semibold text-emerald-100"
                    >
                      Batas Jam Kembali
                    </label>
                    <input
                      id="pos-gerbang-batas-kembali"
                      type="datetime-local"
                      value={batasKembaliInput}
                      onChange={(e) => setBatasKembaliInput(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-[#245C4A] bg-[#061A14] text-white focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={submittingCheckout}
                      onClick={() => {
                        setPendingCheckout(null);
                        setCustomReasonText('');
                        cooldownUntilRef.current = Date.now() + 1500;
                      }}
                      className="min-h-[40px] px-3 py-2 rounded-lg border border-[#2C6B54] bg-[#061A14] hover:bg-[#0D2E23] text-emerald-100 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={submittingCheckout}
                      onClick={() => void handleConfirmGateCheckout()}
                      className="min-h-[40px] px-3 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E3BA54] text-[#071F18] text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {submittingCheckout ? 'Menyimpan...' : 'Konfirmasi Keluar'}
                    </button>
                  </div>
                </div>
              )}

              {/* DIALOG KONFIRMASI KEMBALI SAAT SANTRI SUDAH BERSTATUS LIBURAN */}
              {gateMode === 'liburan' && pendingLiburan && (() => {
                const activeLib = pendingLiburan.activeLiburanPermit;
                const overdueMin = computeOverdueMinutesNow(activeLib.batasKembali);
                return (
                  <div
                    role="alertdialog"
                    aria-modal="false"
                    aria-label="Konfirmasi Kembali dari Liburan"
                    className="p-3.5 sm:p-4 rounded-xl bg-[#07262E] border-2 border-sky-400 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2 pb-2 border-b border-white/10">
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-sky-300">
                          Santri Sudah Berstatus LIBURAN
                        </div>
                        <div className="text-sm sm:text-base font-bold text-white leading-snug">
                          {pendingLiburan.santri.nama}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-sky-100/85">
                          NIS {pendingLiburan.santri.nis} · {pendingLiburan.santri.asrama} ·{' '}
                          {pendingLiburan.methodLabel}
                          {pendingLiburan.confidence !== undefined
                            ? ` (${pendingLiburan.confidence}%)`
                            : ''}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-sky-200 shrink-0">
                        {formatTimeOnly(pendingLiburan.waktuAktual)}
                      </span>
                    </div>

                    <p className="text-xs font-semibold text-white leading-relaxed">
                      Apakah santri ini memang sudah kembali ke pondok, atau hanya kena tangkap
                      kamera?
                    </p>

                    <div className="space-y-1.5 text-[11px] text-sky-100/90">
                      <div className="px-2.5 py-2 rounded-lg bg-[#051B21] border border-sky-500/30 space-y-0.5 tabular-nums">
                        <div>
                          Kode: <span className="font-mono font-bold">{activeLib.kodeIzin}</span>
                        </div>
                        <div>Berangkat: {formatCompactDateTime(activeLib.waktuKeluarAktual)}</div>
                        <div>Batas Kembali: {formatCompactDateTime(activeLib.batasKembali)}</div>
                      </div>
                      {overdueMin > 0 && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-rose-950/80 border border-rose-600/60 text-rose-200 font-semibold">
                          Melewati batas kembali ({overdueMin} menit terlambat). Jika dikonfirmasi,
                          status akan ditandai terlambat.
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={submittingLiburan}
                        onClick={handleDismissLiburanReturn}
                        className="min-h-[40px] px-3 py-2 rounded-lg border border-sky-500/40 bg-[#051B21] hover:bg-[#0A2C36] text-sky-100 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Bukan / Kena tangkap
                      </button>
                      <button
                        type="button"
                        disabled={submittingLiburan}
                        onClick={() => void handleConfirmLiburanReturn()}
                        className="min-h-[40px] px-3 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#041811] text-xs font-bold cursor-pointer disabled:opacity-60"
                      >
                        {submittingLiburan ? 'Menyimpan...' : 'Ya, sudah kembali'}
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Kartu Hasil Pindai Terakhir */}
              {lastResult && !pendingCheckout && !pendingLiburan && (
                <div
                  className={`p-3.5 rounded-xl border space-y-2.5 ${
                    lastResult.tone === 'success'
                      ? 'bg-[#0B3D2E] border-[#D4AF37]/80'
                      : lastResult.tone === 'warning'
                      ? 'bg-[#2C240E] border-[#D4AF37]/80'
                      : 'bg-[#0B3D2E] border-[#2C6B54]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 pb-2 border-b border-white/10">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#F4D87A]">
                      {lastResult.methodLabel === 'Verifikasi Wajah' ? (
                        <ScanFace className="w-4 h-4 shrink-0" />
                      ) : lastResult.methodLabel === 'Verifikasi QR' ? (
                        <QrCode className="w-4 h-4 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        {lastResult.methodLabel}
                        {lastResult.confidence !== undefined
                          ? ` (${lastResult.confidence}%)`
                          : ''}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-emerald-100/80">
                      {lastResult.scannedAt}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    {lastResult.santri.faceThumbnail || lastResult.santri.fotoUrl ? (
                      <img
                        src={lastResult.santri.faceThumbnail || lastResult.santri.fotoUrl}
                        alt={lastResult.santri.nama}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-xl object-cover border border-[#D4AF37] shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-[#071F18] border border-[#D4AF37]/60 flex items-center justify-center text-sm font-bold text-[#F4D87A] shrink-0">
                        {getInitials(lastResult.santri.nama)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-sm font-bold text-white truncate">
                          {lastResult.santri.nama}
                        </div>
                        {lastResult.badgeLabel && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap shrink-0 ${
                              lastResult.tone === 'warning'
                                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/50'
                                : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/50'
                            }`}
                          >
                            {lastResult.badgeLabel}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-emerald-100/80">
                        NIS {lastResult.santri.nis} · {lastResult.santri.asrama}
                      </div>
                      <div className="text-[11px] text-emerald-100/90 leading-snug">
                        {lastResult.statusIzin}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {!lastResult && !pendingCheckout && !pendingLiburan && (
                <div className="p-3.5 rounded-xl bg-[#0B3D2E]/80 border border-[#1E5643] space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#F4D87A]">
                    {gateMode === 'liburan' ? (
                      <Calendar className="w-4 h-4 shrink-0 text-sky-300" />
                    ) : (
                      <ScanFace className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {gateMode === 'keluar'
                        ? 'Siap Scan Keluar (1-Klik Konfirmasi)'
                        : gateMode === 'liburan'
                        ? liburanScheduleStatus === 'active'
                          ? 'Mode Liburan Aktif (Auto-Catat QR & Wajah)'
                          : 'Mode Liburan Menunggu Jadwal Aktif'
                        : 'Siap Scan Kembali (Auto-Catat Berkunci)'}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-100/80 leading-relaxed">
                    {gateMode === 'keluar'
                      ? 'Arahkan wajah atau kartu QR santri. Panel alasan & batas kembali langsung muncul untuk dicatat dalam 1 klik.'
                      : gateMode === 'liburan'
                      ? liburanScheduleStatus === 'active'
                        ? 'Arahkan wajah atau kartu QR santri untuk otomatis tercatat LIBURAN. Jika santri yang sudah LIBURAN tertangkap kamera lagi, sistem akan meminta konfirmasi kembali.'
                        : 'Atur jadwal liburan (judul periode, tanggal & jam berangkat, serta batas tanggal & jam kembali) agar pemindaian otomatis aktif.'
                      : 'Arahkan wajah atau kartu QR santri yang sedang KELUAR untuk menutup izin otomatis dengan stempel waktu pertama.'}
                  </p>
                </div>
              )}

              {/* DAFTAR AKTIF POS PERIZINAN */}
              <div className="rounded-xl bg-[#061A14] border border-[#1B4A3B] overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-[#184436] flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold text-white flex items-center gap-1.5">
                    {gateMode === 'liburan' ? (
                      <Calendar className="w-3.5 h-3.5 text-sky-300" />
                    ) : (
                      <LogOut className="w-3.5 h-3.5 text-[#D4AF37]" />
                    )}
                    <span>
                      {gateMode === 'liburan'
                        ? 'Sedang Liburan (Belum Kembali)'
                        : 'Sedang Keluar (Aktif)'}
                    </span>
                  </h2>
                  <span className="text-[11px] font-mono text-[#F4D87A] tabular-nums">
                    {displayedActivePermits.length} santri
                  </span>
                </div>

                {displayedActivePermits.length === 0 ? (
                  <div className="px-3.5 py-4 text-xs text-emerald-100/70">
                    {gateMode === 'liburan'
                      ? 'Belum ada santri yang sedang berstatus LIBURAN.'
                      : 'Tidak ada santri yang sedang izin keluar saat ini.'}
                  </div>
                ) : (
                  <ul className="divide-y divide-[#13382C] max-h-60 overflow-y-auto">
                    {displayedActivePermits.map((permit) => {
                      const overdueMin = computeOverdueMinutesNow(permit.batasKembali);
                      const isReturning = manualReturningId === permit.id;
                      const isLibPermit = permit.jenisIzin === 'Liburan Resmi';
                      const matchedSantri = santriById.get(permit.santriId);
                      return (
                        <li
                          key={permit.id}
                          className="px-3.5 py-3 flex flex-col gap-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="font-bold text-white truncate">
                                {permit.namaSantri}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-emerald-100/75">
                                NIS {permit.nisSantri} · {permit.asrama} · {permit.kodeIzin}
                              </div>
                              <div className="text-[11px] text-emerald-100/90 leading-snug truncate">
                                {permit.alasan}
                              </div>
                              <div className="text-[10px] text-emerald-100/65 tabular-nums">
                                Keluar: {formatCompactDateTime(permit.waktuKeluarAktual)} · Batas:{' '}
                                {formatCompactDateTime(permit.batasKembali)}
                              </div>
                            </div>
                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                  isLibPermit
                                    ? 'bg-sky-500/20 text-sky-200 border-sky-400/50'
                                    : 'bg-[#D4AF37]/20 text-[#F4D87A] border-[#D4AF37]/50'
                                }`}
                              >
                                {isLibPermit ? 'LIBURAN' : 'KELUAR'}
                              </span>
                              {overdueMin > 0 && (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-950/80 text-rose-200 border border-rose-600/60 tabular-nums whitespace-nowrap">
                                  Terlambat {overdueMin} menit
                                </span>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={isReturning}
                            onClick={() =>
                              void executeReturnCheckin(
                                permit,
                                matchedSantri,
                                'manual',
                                'Konfirmasi Manual'
                              )
                            }
                            className="min-h-[34px] w-full px-3 py-1.5 rounded-lg bg-[#0B3D2E] hover:bg-[#12523E] border border-emerald-500/50 text-emerald-100 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <LogIn className="w-3.5 h-3.5 text-emerald-300" />
                            <span>
                              {isReturning ? 'Mencatat Kembali...' : 'Konfirmasi Kembali'}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Daftar Riwayat 5 Aktivitas Gerbang Terakhir */}
              <div className="rounded-xl bg-[#061A14] border border-[#1B4A3B] overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-[#184436] flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>5 Aktivitas Gerbang Terakhir</span>
                  </h2>
                  <span className="text-[11px] text-emerald-100/70 tabular-nums">
                    {recentLogs.length} catatan
                  </span>
                </div>

                {recentLogs.length === 0 ? (
                  <div className="px-3.5 py-3 text-xs text-emerald-100/70">
                    Belum ada riwayat verifikasi gerbang tercatat.
                  </div>
                ) : (
                  <ul className="divide-y divide-[#13382C]">
                    {recentLogs.slice(0, 5).map((item) => (
                      <li
                        key={item.id}
                        className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-semibold text-white truncate">
                            {item.santriName}
                          </div>
                          <div className="text-[11px] text-emerald-100/75 truncate">
                            {item.outcomeLabel} · {item.methodLabel}
                          </div>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-[#F4D87A] shrink-0">
                          {item.timeLabel}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* MODE 2: DAFTAR WAJAH INSTAN VIA SCAN QR SANTRI (+ CADANGAN CARI MANUAL) */}
          {activeTab === 'daftar' && (
            <div className="flex flex-col gap-3.5">
              {/* Pencarian Manual Ringkas sebagai Cadangan */}
              <div className="space-y-2">
                <label
                  htmlFor="pos-gerbang-cari-santri"
                  className="block text-xs font-semibold text-emerald-100"
                >
                  Scan QR Santri di Kamera atau Cari Manual (Cadangan)
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-emerald-200/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="pos-gerbang-cari-santri"
                    type="search"
                    value={manualSearch}
                    onChange={(e) => setManualSearch(e.target.value)}
                    placeholder="Ketik Nama atau NIS santri jika tidak bawa kartu QR..."
                    className="w-full min-h-[42px] pl-9 pr-3 py-2 text-xs rounded-xl border border-[#245C4A] bg-[#061A14] text-white placeholder:text-emerald-100/50 focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                {manualSearchResults.length > 0 && (
                  <div className="rounded-xl border border-[#245C4A] bg-[#061A14] divide-y divide-[#143B2E] max-h-44 overflow-y-auto">
                    {manualSearchResults.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setLockedEnrollSantriId(s.id);
                          setManualSearch('');
                          playGateTone('lock');
                          setEnrollBanner({
                            tone: 'info',
                            text: `Data ${s.nama} dipilih. Posisikan wajah lalu tekan REKAM & SIMPAN WAJAH.`,
                          });
                        }}
                        className="w-full px-3 py-2.5 text-left hover:bg-[#0B3D2E] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">{s.nama}</div>
                          <div className="text-[11px] font-mono tabular-nums text-emerald-100/75">
                            NIS {s.nis} • {s.asrama}
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-semibold shrink-0 whitespace-nowrap ${
                            s.faceEnrolled ? 'text-emerald-300' : 'text-[#F4D87A]'
                          }`}
                        >
                          {s.faceEnrolled ? 'Terdaftar' : 'Belum Daftar'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Kartu Horizontal Data Santri Terkunci */}
              {lockedEnrollSantri ? (
                <div className="p-3.5 rounded-xl bg-[#0B3D2E] border border-[#D4AF37]/60 flex items-center gap-3.5">
                  {lockedEnrollSantri.faceEnrolled && lockedEnrollSantri.faceThumbnail ? (
                    <img
                      src={lockedEnrollSantri.faceThumbnail}
                      alt={`Wajah ${lockedEnrollSantri.nama}`}
                      referrerPolicy="no-referrer"
                      className="w-14 h-14 rounded-xl object-cover border-2 border-[#D4AF37] shrink-0"
                    />
                  ) : lockedEnrollSantri.fotoUrl ? (
                    <img
                      src={lockedEnrollSantri.fotoUrl}
                      alt={lockedEnrollSantri.nama}
                      referrerPolicy="no-referrer"
                      className="w-14 h-14 rounded-xl object-cover border border-[#2C6B54] shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-[#071F18] border border-[#2C6B54] flex items-center justify-center text-base font-bold text-[#F4D87A] shrink-0">
                      {getInitials(lockedEnrollSantri.nama)}
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-sm sm:text-base font-bold text-white leading-snug">
                      {lockedEnrollSantri.nama}
                    </div>
                    <div className="text-xs font-mono tabular-nums text-emerald-100/85">
                      NIS {lockedEnrollSantri.nis} • {lockedEnrollSantri.asrama}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      {lockedEnrollSantri.faceEnrolled ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Wajah Terdaftar
                            {lockedEnrollSantri.faceEnrolledAt
                              ? ` · ${formatCompactDateTime(lockedEnrollSantri.faceEnrolledAt)}`
                              : ''}
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F4D87A] whitespace-nowrap">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Belum Daftar Wajah</span>
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setLockedEnrollSantriId('');
                          setEnrollBanner(null);
                        }}
                        className="text-[11px] font-semibold text-emerald-200 hover:text-[#F4D87A] underline cursor-pointer whitespace-nowrap"
                      >
                        Ganti Santri
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#061A14] border border-dashed border-[#245C4A] flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-[#0B3D2E] border border-[#1E5643] flex items-center justify-center text-[#D4AF37] shrink-0">
                    <QrCode className="w-6 h-6" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-bold text-white">
                      Menunggu Scan QR Kartu Santri
                    </div>
                    <p className="text-[11px] text-emerald-100/75 leading-relaxed">
                      Arahkan kartu QR santri ke kamera untuk mengunci data otomatis, atau gunakan
                      kotak pencarian manual di atas.
                    </p>
                  </div>
                </div>
              )}

              {enrollBanner && (
                <div
                  role={enrollBanner.tone === 'error' ? 'alert' : 'status'}
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                    enrollBanner.tone === 'success'
                      ? 'bg-[#0E4A36] border-emerald-500/60 text-emerald-100'
                      : enrollBanner.tone === 'error'
                      ? 'bg-rose-950/70 border-rose-700/70 text-rose-200'
                      : 'bg-[#0B3D2E] border-[#D4AF37]/50 text-emerald-50'
                  }`}
                >
                  {enrollBanner.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F4D87A]" />
                  )}
                  <span className="leading-relaxed">{enrollBanner.text}</span>
                </div>
              )}

              {/* Tombol Rekam & Simpan Wajah (+ Hapus Wajah Terverifikasi) */}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!lockedEnrollSantri || enrolling || deletingFace}
                  onClick={() => void handleEnrollLockedSantri()}
                  className="min-h-[48px] w-full px-4 py-3 rounded-xl bg-[#D4AF37] hover:bg-[#E3BA54] disabled:bg-[#194235] disabled:text-emerald-100/40 text-[#071F18] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  <Camera className="w-4 h-4 shrink-0" />
                  <span>
                    {enrolling ? 'MEREKAM & MENYIMPAN...' : 'REKAM & SIMPAN WAJAH'}
                  </span>
                </button>

                {lockedEnrollSantri?.faceEnrolled && (
                  <button
                    type="button"
                    disabled={deletingFace || enrolling}
                    onClick={() => void handleDeleteLockedFace()}
                    className={`min-h-[38px] w-full px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors ${
                      confirmDeleteFaceId === lockedEnrollSantri.id
                        ? 'bg-rose-700 hover:bg-rose-600 border-rose-400 text-white'
                        : 'bg-[#061A14] hover:bg-rose-950/60 border-rose-700/60 text-rose-200'
                    }`}
                  >
                    {deletingFace
                      ? 'Menghapus Profil Wajah...'
                      : confirmDeleteFaceId === lockedEnrollSantri.id
                      ? 'Konfirmasi Hapus Profil Wajah Santri Ini'
                      : 'Hapus Profil Wajah'}
                  </button>
                )}
              </div>

              {enrollBanner?.tone === 'success' && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('verifikasi');
                    setEnrollBanner(null);
                  }}
                  className="min-h-[40px] w-full px-3 py-2 rounded-xl border border-[#2C6B54] bg-[#0B3D2E] hover:bg-[#114D3A] text-emerald-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>Kembali ke Verifikasi Gerbang</span>
                </button>
              )}

              <p className="text-[11px] text-emerald-100/70 leading-relaxed">
                Tip: Pastikan pencahayaan cukup dan wajah santri menghadap lurus ke tengah bingkai
                kamera sebelum menekan tombol Rekam &amp; Simpan Wajah.
              </p>

              {/* Panel Kelola Daftar Wajah Santri Terdaftar (Lihat, Cari/Filter, & Hapus Terverifikasi) */}
              <div className="pt-2 border-t border-[#164234] space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowFaceListPanel((prev) => !prev)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#245C4A] bg-[#061A14] hover:bg-[#0B3D2E] text-emerald-50 text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Users className="w-4 h-4 text-[#D4AF37] shrink-0" />
                    <span className="truncate">
                      Kelola Daftar Wajah ({enrolledCount}/{effectiveSantriList.length})
                    </span>
                  </span>
                  <span className="text-[11px] font-medium text-[#F4D87A] shrink-0 whitespace-nowrap">
                    {showFaceListPanel ? 'Sembunyikan' : 'Lihat Daftar'}
                  </span>
                </button>

                {showFaceListPanel && (
                  <div className="rounded-xl border border-[#245C4A] bg-[#061A14] p-3 space-y-2.5">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="relative flex-1 min-w-0">
                        <Search className="w-3.5 h-3.5 text-emerald-200/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="search"
                          value={faceListQuery}
                          onChange={(e) => setFaceListQuery(e.target.value)}
                          aria-label="Cari daftar wajah santri"
                          placeholder="Cari NIS, nama, kelas, atau kamar..."
                          className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#245C4A] bg-[#071F18] text-white placeholder:text-emerald-100/50 focus:outline-none focus:border-[#D4AF37]"
                        />
                      </div>
                      <select
                        value={faceListKelasFilter}
                        onChange={(e) => setFaceListKelasFilter(e.target.value)}
                        aria-label="Filter kelas daftar wajah"
                        className="min-h-[38px] sm:w-40 px-2.5 py-1.5 text-xs rounded-lg border border-[#245C4A] bg-[#071F18] text-white focus:outline-none focus:border-[#D4AF37]"
                      >
                        <option value="semua">Semua Kelas</option>
                        {availableKelasOptions.map((kelas) => (
                          <option key={kelas} value={kelas}>
                            Kelas {kelas}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFaceListFilter('terdaftar')}
                        className={`min-h-[32px] px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                          faceListFilter === 'terdaftar'
                            ? 'bg-[#0E4A36] border-emerald-400/70 text-emerald-100'
                            : 'bg-[#071F18] border-[#1E4B3C] text-emerald-100/70 hover:text-white'
                        }`}
                      >
                        Terdaftar ({enrolledCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFaceListFilter('belum')}
                        className={`min-h-[32px] px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                          faceListFilter === 'belum'
                            ? 'bg-[#3B3014] border-[#D4AF37]/70 text-[#F4D87A]'
                            : 'bg-[#071F18] border-[#1E4B3C] text-emerald-100/70 hover:text-white'
                        }`}
                      >
                        Belum ({notEnrolledCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFaceListFilter('semua')}
                        className={`min-h-[32px] px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                          faceListFilter === 'semua'
                            ? 'bg-[#0B3D2E] border-[#D4AF37]/70 text-white'
                            : 'bg-[#071F18] border-[#1E4B3C] text-emerald-100/70 hover:text-white'
                        }`}
                      >
                        Semua ({effectiveSantriList.length})
                      </button>
                    </div>

                    {managedFaceSantriList.length === 0 ? (
                      <div className="py-5 text-center text-[11px] text-emerald-100/65">
                        {faceListFilter === 'terdaftar' &&
                        !faceListQuery.trim() &&
                        faceListKelasFilter === 'semua'
                          ? 'Belum ada wajah santri yang terdaftar.'
                          : 'Tidak ada data santri yang cocok dengan filter.'}
                      </div>
                    ) : (
                      <div className="max-h-72 overflow-y-auto divide-y divide-[#143B2E] pr-0.5">
                        {managedFaceSantriList.map((s) => {
                          const isLegacyCanvas = isLegacyCanvasFaceProfile(s);
                          const normalizedSamples = s.faceEnrolled
                            ? getNormalizedSamplesForSantri(s)
                            : [];
                          const hasValidDescriptor = normalizedSamples.length > 0;
                          const isConfirming = confirmDeleteFaceId === s.id;
                          const isDeletingThis = deletingFaceId === s.id;
                          const kelasLabel = s.namaKelas?.trim() || '-';
                          const kamarLabel = s.kamar?.trim()
                            ? `${s.asrama} / Kamar ${s.kamar}`
                            : s.asrama || '-';

                          return (
                            <div
                              key={s.id}
                              className="py-2.5 flex flex-col gap-2"
                            >
                              <div className="flex items-start gap-2.5">
                                {s.faceEnrolled && s.faceThumbnail ? (
                                  <img
                                    src={s.faceThumbnail}
                                    alt={`Wajah ${s.nama}`}
                                    referrerPolicy="no-referrer"
                                    className="w-10 h-10 rounded-lg object-cover border border-[#D4AF37]/70 shrink-0"
                                  />
                                ) : s.fotoUrl ? (
                                  <img
                                    src={s.fotoUrl}
                                    alt={s.nama}
                                    referrerPolicy="no-referrer"
                                    className="w-10 h-10 rounded-lg object-cover border border-[#2C6B54] shrink-0"
                                  />
                                ) : (
                                  <div className="w-10 h-10 rounded-lg bg-[#0B3D2E] border border-[#245C4A] flex items-center justify-center text-xs font-bold text-[#F4D87A] shrink-0">
                                    {getInitials(s.nama)}
                                  </div>
                                )}

                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="text-xs font-bold text-white truncate">
                                    {s.nama}
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-emerald-100/80 truncate">
                                    NIS {s.nis}
                                  </div>
                                  <div className="text-[11px] text-emerald-100/70 truncate">
                                    Kelas {kelasLabel} • {kamarLabel}
                                  </div>
                                  <div className="text-[11px] pt-0.5">
                                    {s.faceEnrolled ? (
                                      hasValidDescriptor ? (
                                        <span className="inline-flex flex-wrap items-center gap-1 text-emerald-300 font-medium">
                                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                                          <span>
                                            Neural 128-D · {normalizedSamples.length} sampel
                                            {s.faceEnrolledAt
                                              ? ` · ${formatCompactDateTime(s.faceEnrolledAt)}`
                                              : ''}
                                          </span>
                                        </span>
                                      ) : isLegacyCanvas ? (
                                        <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                                          <AlertCircle className="w-3 h-3 shrink-0" />
                                          <span>Format lama (canvas) — wajib rekam ulang</span>
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                                          <AlertCircle className="w-3 h-3 shrink-0" />
                                          <span>Data tidak valid — perlu rekam ulang</span>
                                        </span>
                                      )
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-[#F4D87A]/90 font-medium">
                                        <AlertCircle className="w-3 h-3 shrink-0" />
                                        <span>Belum Daftar Wajah</span>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-end gap-1.5 pl-12">
                                <button
                                  type="button"
                                  disabled={enrolling || deletingFace}
                                  onClick={() => {
                                    setLockedEnrollSantriId(s.id);
                                    setConfirmDeleteFaceId(null);
                                    playGateTone('lock');
                                    setEnrollBanner({
                                      tone: 'info',
                                      text: `Data ${s.nama} dipilih. Posisikan wajah lalu tekan REKAM & SIMPAN WAJAH.`,
                                    });
                                  }}
                                  className="min-h-[30px] px-2.5 py-1 rounded-lg border border-[#2C6B54] bg-[#0B3D2E] hover:bg-[#114D3A] text-emerald-100 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {s.faceEnrolled ? 'Rekam Ulang' : 'Pilih & Rekam'}
                                </button>

                                {s.faceEnrolled && (
                                  <>
                                    {isConfirming && (
                                      <button
                                        type="button"
                                        disabled={isDeletingThis}
                                        onClick={() => setConfirmDeleteFaceId(null)}
                                        className="min-h-[30px] px-2 py-1 rounded-lg border border-[#245C4A] bg-[#071F18] hover:bg-[#0B3D2E] text-emerald-100/80 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                      >
                                        Batal
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={enrolling || (deletingFace && !isDeletingThis)}
                                      onClick={() => void handleDeleteFaceBySantri(s)}
                                      className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors ${
                                        isConfirming
                                          ? 'bg-rose-700 hover:bg-rose-600 border-rose-400 text-white'
                                          : 'bg-[#071F18] hover:bg-rose-950/60 border-rose-700/60 text-rose-200'
                                      }`}
                                    >
                                      <Trash2 className="w-3 h-3 shrink-0" />
                                      <span>
                                        {isDeletingThis
                                          ? 'Menghapus...'
                                          : isConfirming
                                          ? 'Konfirmasi Hapus'
                                          : 'Hapus'}
                                      </span>
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Ringkasan Cepat Terbawah di HP/Desktop (tanpa metadata telemetry palsu) */}
          <div className="mt-auto pt-3 border-t border-[#164234] flex items-center justify-between gap-2 text-[11px] text-emerald-100/65 tabular-nums">
            <span>Sedang keluar (KELUAR): {activeKeluarPermits.length}</span>
            <span>Total santri: {santriList.length}</span>
          </div>
        </section>
      </main>
    </div>,
    document.body
  );
}
