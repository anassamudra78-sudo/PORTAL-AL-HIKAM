import type { JadwalPelajaranItem, JenjangRecord, KelasRecord } from '../shared/types';

export const HARI_INDONESIA = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
] as const;

export interface ParsedTimeRange {
  startTime: string; // HH:MM (for <input type="time">)
  endTime: string; // HH:MM (for <input type="time">)
  startMinutes: number;
  endMinutes: number;
}

export function timeInputToMinutes(hhmm: string): number | null {
  const match = hhmm.trim().match(/^(\d{1,2})[.:](\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function padTimeColon(h: number, m: number): string {
  return `${String(Math.max(0, Math.min(23, h))).padStart(2, '0')}:${String(
    Math.max(0, Math.min(59, m))
  ).padStart(2, '0')}`;
}

/**
 * Parses legacy or formatted schedule time strings like:
 * - "07.30 - 09.00 WIB"
 * - "07.30 – 09.00 WIB"
 * - "07:30 - 09:00"
 * - "7.30 s.d. 9.00"
 */
export function parseJadwalTimeRange(waktu: string): ParsedTimeRange | null {
  if (!waktu || typeof waktu !== 'string') return null;

  const rangeMatch = waktu.match(
    /(\d{1,2})[.:](\d{2})\s*(?:-|–|—|s\.?d\.?|sampai)\s*(\d{1,2})[.:](\d{2})/i
  );
  if (rangeMatch) {
    const sh = Number(rangeMatch[1]);
    const sm = Number(rangeMatch[2]);
    const eh = Number(rangeMatch[3]);
    const em = Number(rangeMatch[4]);
    if (sh <= 23 && sm <= 59 && eh <= 23 && em <= 59) {
      return {
        startTime: padTimeColon(sh, sm),
        endTime: padTimeColon(eh, em),
        startMinutes: sh * 60 + sm,
        endMinutes: eh * 60 + em,
      };
    }
  }

  const singleMatch = waktu.match(/(\d{1,2})[.:](\d{2})/);
  if (singleMatch) {
    const sh = Number(singleMatch[1]);
    const sm = Number(singleMatch[2]);
    if (sh <= 23 && sm <= 59) {
      const startMinutes = sh * 60 + sm;
      const endMinutes = Math.min(23 * 60 + 59, startMinutes + 60);
      return {
        startTime: padTimeColon(sh, sm),
        endTime: padTimeColon(Math.floor(endMinutes / 60), endMinutes % 60),
        startMinutes,
        endMinutes,
      };
    }
  }

  return null;
}

/**
 * Formats two <input type="time"> values ("07:30", "09:00") into "07.30 - 09.00 WIB".
 */
export function formatJadwalTimeRange(jamMulai: string, jamSelesai: string): string {
  const sMin = timeInputToMinutes(jamMulai);
  const eMin = timeInputToMinutes(jamSelesai);
  const startDot =
    sMin !== null
      ? `${String(Math.floor(sMin / 60)).padStart(2, '0')}.${String(sMin % 60).padStart(2, '0')}`
      : jamMulai.trim().replace(':', '.');
  const endDot =
    eMin !== null
      ? `${String(Math.floor(eMin / 60)).padStart(2, '0')}.${String(eMin % 60).padStart(2, '0')}`
      : jamSelesai.trim().replace(':', '.');
  return `${startDot} - ${endDot} WIB`;
}

/**
 * Formats display range inside ticker pill (e.g., "07.30 - 09.00").
 */
export function formatTickerJam(waktu: string): string {
  const parsed = parseJadwalTimeRange(waktu);
  if (parsed) {
    return `${parsed.startTime.replace(':', '.')} - ${parsed.endTime.replace(':', '.')}`;
  }
  return waktu.replace(/\s*WIB\s*$/i, '').trim() || waktu;
}

export interface JakartaNowParts {
  dayIndex: number;
  hari: (typeof HARI_INDONESIA)[number];
  dateKey: string;
  dateLabel: string;
  timeLabel: string;
  minutesOfDay: number;
}

export function getJakartaNowParts(now: Date = new Date()): JakartaNowParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    weekday: 'short',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const dayIndex = weekdayMap[get('weekday')] ?? now.getDay();
  const hari = HARI_INDONESIA[dayIndex];

  const year = Number(get('year')) || now.getFullYear();
  const month = Number(get('month')) || now.getMonth() + 1;
  const day = Number(get('day')) || now.getDate();
  const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  const second = Number(get('second'));

  const dateLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);

  const timeLabel = `${String(hour).padStart(2, '0')}.${String(minute).padStart(2, '0')}.${String(
    second
  ).padStart(2, '0')} WIB`;

  return {
    dayIndex,
    hari,
    dateKey,
    dateLabel,
    timeLabel,
    minutesOfDay: hour * 60 + minute,
  };
}

/**
 * Sorts schedule items by registered jenjang order, then registered kelas order,
 * and finally by start time ascending within the same class.
 */
export function sortJadwalByJenjangKelas(
  items: JadwalPelajaranItem[],
  kelasList: KelasRecord[],
  jenjangList: JenjangRecord[] = []
): JadwalPelajaranItem[] {
  const safeItems = Array.isArray(items) ? items : [];
  const safeKelasList = Array.isArray(kelasList) ? kelasList : [];
  const safeJenjangList = Array.isArray(jenjangList) ? jenjangList : [];

  const kelasOrderMap = new Map<string, { index: number; program: string }>();
  const kelasByNameMap = new Map<string, { index: number; program: string }>();

  safeKelasList.forEach((k, idx) => {
    const info = { index: idx, program: (k?.program || '').trim().toLowerCase() };
    if (k?.id) kelasOrderMap.set(k.id, info);
    const kName = (k?.namaKelas || '').trim().toLowerCase();
    if (kName) kelasByNameMap.set(kName, info);
  });

  const sortedJenjang = [...safeJenjangList].sort(
    (a, b) => (a?.urutan ?? 0) - (b?.urutan ?? 0)
  );

  const matchesToken = (haystack: string, token: string): boolean => {
    if (!haystack || !token) return false;
    if (haystack === token) return true;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(haystack);
  };

  const resolveJenjangOrder = (item: JadwalPelajaranItem, program: string): number => {
    if (sortedJenjang.length === 0) return Number.MAX_SAFE_INTEGER;
    const namaKelasLower = (item?.namaKelas || '').trim().toLowerCase();
    for (const j of sortedJenjang) {
      const jName = (j?.namaJenjang || '').trim().toLowerCase();
      const jKode = (j?.kode || '').trim().toLowerCase();
      if (
        matchesToken(program, jName) ||
        matchesToken(program, jKode) ||
        matchesToken(namaKelasLower, jName) ||
        matchesToken(namaKelasLower, jKode)
      ) {
        return j?.urutan ?? Number.MAX_SAFE_INTEGER;
      }
    }
    return Number.MAX_SAFE_INTEGER;
  };

  const getRank = (item: JadwalPelajaranItem) => {
    const byId = item?.kelasId ? kelasOrderMap.get(item.kelasId) : undefined;
    const byName = kelasByNameMap.get((item?.namaKelas || '').trim().toLowerCase());
    const kelasMeta = byId ?? byName;
    const kelasIndex = kelasMeta?.index ?? Number.MAX_SAFE_INTEGER;
    const program = kelasMeta?.program ?? '';
    const jenjangOrder = resolveJenjangOrder(item, program);
    const parsedTime = parseJadwalTimeRange(item?.waktu || '');
    const startMinutes = parsedTime?.startMinutes ?? Number.MAX_SAFE_INTEGER;

    return {
      jenjangOrder,
      kelasIndex,
      startMinutes,
    };
  };

  return [...safeItems].sort((a, b) => {
    const ra = getRank(a);
    const rb = getRank(b);
    if (ra.jenjangOrder !== rb.jenjangOrder) return ra.jenjangOrder - rb.jenjangOrder;
    if (ra.kelasIndex !== rb.kelasIndex) return ra.kelasIndex - rb.kelasIndex;
    if (ra.startMinutes !== rb.startMinutes) return ra.startMinutes - rb.startMinutes;
    return (a?.waktu || '').localeCompare(b?.waktu || '');
  });
}
