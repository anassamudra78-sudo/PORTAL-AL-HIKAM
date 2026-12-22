export interface JakartaTimeParts {
  date: string; // YYYY-MM-DD (WIB / UTC+7)
  time: string; // HH:MM (WIB / UTC+7)
  minutesOfDay: number; // 0..1439
  iso: string; // YYYY-MM-DDTHH:mm:ss (WIB local wall clock, no trailing Z)
  epochMs: number;
}

export interface ParsedLiburanTimeRange {
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  startMinutes: number; // 0..1439
  endMinutes: number; // 0..1439
  isCrossMidnight: boolean;
}

export const UZUR_SENTINEL_KEGIATAN_ID = '__uzur_hari__';

export const TIDAK_DILAKSANAKAN_REASONS = [
  'Sakit',
  'Perjalanan',
  'Kendala teknis',
  'Lainnya',
] as const;

export type TidakDilaksanakanReason = (typeof TIDAK_DILAKSANAKAN_REASONS)[number];

const UZUR_PREFIX = '[UZUR_HARI]';
const TIDAK_DILAKSANAKAN_PREFIX = '[TIDAK_DILAKSANAKAN]';

export type LiburanItemWindowState =
  | 'completed_locked'
  | 'uzur_exempt'
  | 'before_start'
  | 'open'
  | 'expired'
  | 'future_date'
  | 'past_locked';

export interface LiburanItemWindowEvaluation {
  state: LiburanItemWindowState;
  canToggle: boolean;
  label: string;
  startTime: string | null;
  endTime: string | null;
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

/**
 * Formats an instant (Date or epoch ms) into explicit WIB (Asia/Jakarta, UTC+7) parts.
 * Uses pure UTC+7 arithmetic so behavior never depends on host OS/device timezone.
 */
export function getJakartaTimePartsFromEpoch(epochMs: number): JakartaTimeParts {
  const safeEpoch = Number.isFinite(epochMs) ? epochMs : Date.now();
  const wibDate = new Date(safeEpoch + 7 * 60 * 60 * 1000);
  const year = wibDate.getUTCFullYear();
  const month = pad2(wibDate.getUTCMonth() + 1);
  const day = pad2(wibDate.getUTCDate());
  const hour = wibDate.getUTCHours();
  const minute = wibDate.getUTCMinutes();
  const second = wibDate.getUTCSeconds();
  const date = `${year}-${month}-${day}`;
  const time = `${pad2(hour)}:${pad2(minute)}`;
  return {
    date,
    time,
    minutesOfDay: hour * 60 + minute,
    iso: `${date}T${time}:${pad2(second)}`,
    epochMs: safeEpoch,
  };
}

/**
 * Parses a WIB wall-clock ISO string ("YYYY-MM-DDTHH:mm:ss" with optional "+07:00" or "Z")
 * into epoch ms. Bare ISO strings without offset are interpreted strictly as UTC+7 (WIB).
 */
export function parseServerWibIsoToEpochMs(iso: string | null | undefined): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const hasExplicitZone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed);
  const normalized = hasExplicitZone ? trimmed : `${trimmed}+07:00`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Parses a schedule string such as:
 * - "04:30 – 05:15 WIB"
 * - "06.00 - 07.00 WIB"
 * - "19:30 s.d. 21:00"
 * - "05:00 WIB" (single start time -> open from 05:00 until 23:59 WIB)
 * Returns null for flexible/unscheduled labels (e.g. "Fleksibel Harian").
 */
export function parseLiburanTimeRange(
  jadwalWaktu: string | null | undefined
): ParsedLiburanTimeRange | null {
  if (!jadwalWaktu || typeof jadwalWaktu !== 'string') return null;
  const text = jadwalWaktu.trim();
  if (!text) return null;

  const rangeMatch = text.match(
    /(\d{1,2})[.:](\d{2})\s*(?:-|–|—|s\.?d\.?|sampai)\s*(\d{1,2})[.:](\d{2})/i
  );
  if (rangeMatch) {
    const sh = Number(rangeMatch[1]);
    const sm = Number(rangeMatch[2]);
    const eh = Number(rangeMatch[3]);
    const em = Number(rangeMatch[4]);
    if (
      sh >= 0 &&
      sh <= 23 &&
      sm >= 0 &&
      sm <= 59 &&
      eh >= 0 &&
      eh <= 23 &&
      em >= 0 &&
      em <= 59
    ) {
      const startMinutes = sh * 60 + sm;
      const endMinutes = eh * 60 + em;
      return {
        startTime: `${pad2(sh)}:${pad2(sm)}`,
        endTime: `${pad2(eh)}:${pad2(em)}`,
        startMinutes,
        endMinutes,
        isCrossMidnight: endMinutes < startMinutes,
      };
    }
  }

  const singleMatch = text.match(/(\d{1,2})[.:](\d{2})/);
  if (singleMatch) {
    const sh = Number(singleMatch[1]);
    const sm = Number(singleMatch[2]);
    if (sh >= 0 && sh <= 23 && sm >= 0 && sm <= 59) {
      return {
        startTime: `${pad2(sh)}:${pad2(sm)}`,
        endTime: '23:59',
        startMinutes: sh * 60 + sm,
        endMinutes: 23 * 60 + 59,
        isCrossMidnight: false,
      };
    }
  }

  return null;
}

export function isIbadahKhususForUzur(kategori: string | null | undefined): boolean {
  return kategori === 'Ibadah Wajib' || kategori === 'Ibadah Sunnah' || kategori === 'Al-Quran';
}

export function formatUzurDayCatatan(active: boolean, note?: string | null): string {
  const cleanNote = typeof note === 'string' ? note.trim() : '';
  if (!active) {
    return cleanNote ? `${UZUR_PREFIX} Nonaktif — ${cleanNote}` : `${UZUR_PREFIX} Nonaktif`;
  }
  return cleanNote ? `${UZUR_PREFIX} Aktif — ${cleanNote}` : `${UZUR_PREFIX} Aktif`;
}

export function parseUzurDayCatatan(catatan: string | null | undefined): {
  active: boolean;
  note: string | null;
} {
  if (!catatan || typeof catatan !== 'string') {
    return { active: false, note: null };
  }
  const trimmed = catatan.trim();
  if (!trimmed.startsWith(UZUR_PREFIX)) {
    return { active: false, note: null };
  }
  const rest = trimmed.slice(UZUR_PREFIX.length).trim();
  if (rest.startsWith('Aktif')) {
    const after = rest.slice('Aktif'.length).replace(/^\s*[—-]\s*/, '').trim();
    return { active: true, note: after || null };
  }
  if (rest.startsWith('Nonaktif')) {
    const after = rest.slice('Nonaktif'.length).replace(/^\s*[—-]\s*/, '').trim();
    return { active: false, note: after || null };
  }
  return { active: false, note: null };
}

export function formatTidakDilaksanakanCatatan(
  reason: string,
  note?: string | null
): string {
  const cleanReason = typeof reason === 'string' ? reason.trim() : 'Lainnya';
  const cleanNote = typeof note === 'string' ? note.trim() : '';
  return cleanNote
    ? `${TIDAK_DILAKSANAKAN_PREFIX} ${cleanReason} — ${cleanNote}`
    : `${TIDAK_DILAKSANAKAN_PREFIX} ${cleanReason}`;
}

export function parseLiburanItemCatatan(catatan: string | null | undefined): {
  isTidakDilaksanakan: boolean;
  reason: string | null;
  note: string | null;
  displayText: string | null;
} {
  if (!catatan || typeof catatan !== 'string') {
    return { isTidakDilaksanakan: false, reason: null, note: null, displayText: null };
  }
  const trimmed = catatan.trim();
  if (!trimmed) {
    return { isTidakDilaksanakan: false, reason: null, note: null, displayText: null };
  }
  if (trimmed.startsWith(TIDAK_DILAKSANAKAN_PREFIX)) {
    const body = trimmed.slice(TIDAK_DILAKSANAKAN_PREFIX.length).trim();
    const sepMatch = body.match(/^([^—]+?)\s*—\s*(.+)$/);
    if (sepMatch) {
      const reason = sepMatch[1].trim() || null;
      const note = sepMatch[2].trim() || null;
      return {
        isTidakDilaksanakan: true,
        reason,
        note,
        displayText: reason && note ? `${reason} — ${note}` : reason || note,
      };
    }
    return {
      isTidakDilaksanakan: true,
      reason: body || null,
      note: null,
      displayText: body || null,
    };
  }
  return {
    isTidakDilaksanakan: false,
    reason: null,
    note: trimmed,
    displayText: trimmed,
  };
}

/**
 * Evaluates checklist item eligibility using verified server WIB date and minutes-of-day.
 */
export function evaluateLiburanItemTimeWindow(params: {
  jadwalWaktu: string | null | undefined;
  status: 'sudah' | 'belum';
  selectedDate: string;
  serverTodayDate: string;
  serverMinutesOfDay: number | null;
  isUzurDay?: boolean;
  kategori?: string | null;
}): LiburanItemWindowEvaluation {
  const {
    jadwalWaktu,
    status,
    selectedDate,
    serverTodayDate,
    serverMinutesOfDay,
    isUzurDay,
    kategori,
  } = params;
  const range = parseLiburanTimeRange(jadwalWaktu);

  // Completed items remain permanently locked (cannot be toggled back).
  if (status === 'sudah') {
    return {
      state: 'completed_locked',
      canToggle: false,
      label: 'Sudah dilaksanakan',
      startTime: range?.startTime ?? null,
      endTime: range?.endTime ?? null,
    };
  }

  if (selectedDate && serverTodayDate && selectedDate > serverTodayDate) {
    return {
      state: 'future_date',
      canToggle: false,
      label: range ? `Belum masuk waktu (mulai ${range.startTime} WIB)` : 'Belum masuk tanggal',
      startTime: range?.startTime ?? null,
      endTime: range?.endTime ?? null,
    };
  }

  // On an Uzur day, ibadah khusus items are exempted from mangkir/takzir status.
  if (isUzurDay && isIbadahKhususForUzur(kategori)) {
    return {
      state: 'uzur_exempt',
      canToggle: false,
      label: 'Berhalangan (Uzur)',
      startTime: range?.startTime ?? null,
      endTime: range?.endTime ?? null,
    };
  }

  if (selectedDate && serverTodayDate && selectedDate < serverTodayDate) {
    return {
      state: 'past_locked',
      canToggle: false,
      label: 'Terlewat',
      startTime: range?.startTime ?? null,
      endTime: range?.endTime ?? null,
    };
  }

  if (serverMinutesOfDay === null || !Number.isFinite(serverMinutesOfDay)) {
    return {
      state: 'open',
      canToggle: false,
      label: range ? 'Memverifikasi waktu server WIB...' : 'Belum dilaksanakan',
      startTime: range?.startTime ?? null,
      endTime: range?.endTime ?? null,
    };
  }

  // No parseable schedule -> flexible full-day WIB window
  if (!range) {
    return {
      state: 'open',
      canToggle: true,
      label: 'Belum dilaksanakan',
      startTime: null,
      endTime: null,
    };
  }

  const nowMin = ((Math.floor(serverMinutesOfDay) % 1440) + 1440) % 1440;

  if (range.isCrossMidnight) {
    const inside = nowMin >= range.startMinutes || nowMin <= range.endMinutes;
    if (inside) {
      return {
        state: 'open',
        canToggle: true,
        label: 'Belum dilaksanakan',
        startTime: range.startTime,
        endTime: range.endTime,
      };
    }
    return {
      state: 'before_start',
      canToggle: false,
      label: `Belum masuk waktu (mulai ${range.startTime} WIB)`,
      startTime: range.startTime,
      endTime: range.endTime,
    };
  }

  if (nowMin < range.startMinutes) {
    return {
      state: 'before_start',
      canToggle: false,
      label: `Belum masuk waktu (mulai ${range.startTime} WIB)`,
      startTime: range.startTime,
      endTime: range.endTime,
    };
  }

  if (nowMin > range.endMinutes) {
    return {
      state: 'expired',
      canToggle: false,
      label: 'Terlewat',
      startTime: range.startTime,
      endTime: range.endTime,
    };
  }

  return {
    state: 'open',
    canToggle: true,
    label: 'Belum dilaksanakan',
    startTime: range.startTime,
    endTime: range.endTime,
  };
}

/**
 * Computes completion percentage accurately without ever rounding incomplete work up to 100%.
 */
export function computeLiburanPercentage(sudah: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const safeSudah = Math.max(0, Math.min(total, Math.floor(sudah)));
  if (safeSudah >= total) return 100;
  return Math.min(99, Math.max(0, Math.round((safeSudah / total) * 100)));
}
