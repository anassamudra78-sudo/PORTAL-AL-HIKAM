/**
 * Antrean retry ringan untuk penulisan kegiatan liburan ke Cloudflare D1 (`laporan_liburan`)
 * dan Google Sheets (`holiday_logs`) saat sinyal lemah / gagal sementara.
 *
 * Prinsip max-wins:
 * - Entri berstatus "sudah" tidak pernah diturunkan menjadi "belum" oleh retry/antrean lain.
 * - Item yang gagal dikirim tetap tersimpan di localStorage dan dicoba ulang otomatis
 *   saat koneksi kembali online, tab aktif kembali, atau saat pembacaan monitoring berikutnya.
 */

export const LIBURAN_D1_RETRY_QUEUE_KEY = 'alhikam_liburan_d1_retry_queue_v1';
export const LIBURAN_SHEET_RETRY_QUEUE_KEY = 'alhikam_liburan_sheet_retry_queue_v1';
export const LIBURAN_SYNC_QUEUE_EVENT = 'alhikam:liburan-sync-queue-changed';

const MAX_RETRY_QUEUE_ITEMS = 300;
const MAX_RETRY_ATTEMPTS = 3;
const MIN_RETRY_COOLDOWN_MS = 30_000;

export interface D1RetryItemRow {
  id: string;
  santri_id: string;
  tanggal: string;
  item_key: string;
  status: 'sudah' | 'belum';
  updated_at: string;
  source: string;
}

export interface D1RetryQueueEntry {
  key: string; // santri_id::tanggal::item_key
  row: D1RetryItemRow;
  attempts: number;
  queuedAt: number;
  lastAttemptAt: number;
  lastError?: string;
}

export interface SheetRetryPayload {
  id: string;
  ts?: string;
  actor?: string;
  role?: string;
  action: string;
  key: string;
  meta?: Record<string, unknown>;
  meta_json?: string;
}

export interface SheetRetryQueueEntry {
  key: string; // payload.key || payload.id
  payload: SheetRetryPayload;
  attempts: number;
  queuedAt: number;
  lastAttemptAt: number;
  lastError?: string;
}

function getStorageSafe(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage blocked
  }
  return null;
}

function notifyQueueChanged(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(LIBURAN_SYNC_QUEUE_EVENT));
    }
  } catch {
    // Abaikan di luar browser
  }
}

function isSheetPayloadSudah(payload: SheetRetryPayload): boolean {
  const raw = payload.meta?.nextStatus ?? payload.meta?.status;
  if (raw === true || raw === 1) return true;
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    return lower === 'sudah' || lower === 'sudah dilaksanakan' || lower === 'selesai' || lower === 'done';
  }
  return false;
}

function extractSheetDate(payload: SheetRetryPayload): string {
  const metaTgl = payload.meta?.tanggal;
  if (typeof metaTgl === 'string' && /^\d{4}-\d{2}-\d{2}/.test(metaTgl.trim())) {
    return metaTgl.trim().slice(0, 10);
  }
  const parts = (payload.key || '').split('|');
  if (parts.length >= 3 && /^\d{4}-\d{2}-\d{2}/.test(parts[1].trim())) {
    return parts[1].trim().slice(0, 10);
  }
  return '';
}

function normalizeSheetKeyToNatural(payload: SheetRetryPayload): string {
  const parts = (payload.key || '').split('|');
  if (parts.length >= 3) {
    return `${parts[0].trim()}::${parts[1].trim().slice(0, 10)}::${parts.slice(2).join('|').trim()}`;
  }
  return payload.key || payload.id;
}

export function readD1RetryQueue(): D1RetryQueueEntry[] {
  const storage = getStorageSafe();
  if (!storage) return [];
  try {
    const raw = storage.getItem(LIBURAN_D1_RETRY_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as D1RetryQueueEntry[]) : [];
  } catch {
    return [];
  }
}

function writeD1RetryQueue(entries: D1RetryQueueEntry[]): void {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    const trimmed =
      entries.length > MAX_RETRY_QUEUE_ITEMS
        ? entries.slice(entries.length - MAX_RETRY_QUEUE_ITEMS)
        : entries;
    if (trimmed.length === 0) {
      storage.removeItem(LIBURAN_D1_RETRY_QUEUE_KEY);
    } else {
      storage.setItem(LIBURAN_D1_RETRY_QUEUE_KEY, JSON.stringify(trimmed));
    }
    notifyQueueChanged();
  } catch {
    // Abaikan bila localStorage penuh
  }
}

export function readSheetRetryQueue(): SheetRetryQueueEntry[] {
  const storage = getStorageSafe();
  if (!storage) return [];
  try {
    const raw = storage.getItem(LIBURAN_SHEET_RETRY_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SheetRetryQueueEntry[]) : [];
  } catch {
    return [];
  }
}

function writeSheetRetryQueue(entries: SheetRetryQueueEntry[]): void {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    const trimmed =
      entries.length > MAX_RETRY_QUEUE_ITEMS
        ? entries.slice(entries.length - MAX_RETRY_QUEUE_ITEMS)
        : entries;
    if (trimmed.length === 0) {
      storage.removeItem(LIBURAN_SHEET_RETRY_QUEUE_KEY);
    } else {
      storage.setItem(LIBURAN_SHEET_RETRY_QUEUE_KEY, JSON.stringify(trimmed));
    }
    notifyQueueChanged();
  } catch {
    // Abaikan bila localStorage penuh
  }
}

export function enqueueD1LaporanRetry(row: D1RetryItemRow, lastError?: string): void {
  const key = `${row.santri_id}::${row.tanggal}::${row.item_key}`;
  const queue = readD1RetryQueue();
  const idx = queue.findIndex((e) => e.key === key);
  const now = Date.now();
  if (idx >= 0) {
    const prev = queue[idx];
    // Aturan max-wins: "sudah" di antrean tidak boleh diturunkan ke "belum"
    const winningRow =
      prev.row.status === 'sudah' && row.status !== 'sudah' ? prev.row : row;
    queue[idx] = {
      ...prev,
      row: winningRow,
      lastAttemptAt: now,
      lastError: lastError ?? prev.lastError,
    };
  } else {
    queue.push({
      key,
      row,
      attempts: 1,
      queuedAt: now,
      lastAttemptAt: now,
      lastError,
    });
  }
  writeD1RetryQueue(queue);
}

export function markD1LaporanSynced(santriId: string, tanggal: string, itemKey: string): void {
  const key = `${santriId}::${tanggal}::${itemKey}`;
  const queue = readD1RetryQueue();
  const next = queue.filter((e) => e.key !== key);
  if (next.length !== queue.length) {
    writeD1RetryQueue(next);
  }
}

export function enqueueSheetHolidayRetry(payload: SheetRetryPayload, lastError?: string): void {
  const key = payload.key || payload.id;
  if (!key) return;
  const queue = readSheetRetryQueue();
  const idx = queue.findIndex((e) => e.key === key);
  const now = Date.now();
  if (idx >= 0) {
    const prev = queue[idx];
    const winningPayload =
      isSheetPayloadSudah(prev.payload) && !isSheetPayloadSudah(payload)
        ? prev.payload
        : payload;
    queue[idx] = {
      ...prev,
      payload: winningPayload,
      lastAttemptAt: now,
      lastError: lastError ?? prev.lastError,
    };
  } else {
    queue.push({
      key,
      payload,
      attempts: 1,
      queuedAt: now,
      lastAttemptAt: now,
      lastError,
    });
  }
  writeSheetRetryQueue(queue);
}

export function markSheetHolidaySynced(keyOrId: string): void {
  if (!keyOrId) return;
  const queue = readSheetRetryQueue();
  const next = queue.filter((e) => e.key !== keyOrId && e.payload.id !== keyOrId);
  if (next.length !== queue.length) {
    writeSheetRetryQueue(next);
  }
}

/**
 * Mengembalikan Set natural key (`santriId::tanggal::kegiatanId`) yang masih
 * menunggu retry tulis ke D1 atau Google Sheets untuk tanggal tertentu.
 */
export function getUnsyncedLiburanKeysForDate(tanggal: string): Set<string> {
  const cleanDate = (tanggal || '').trim().slice(0, 10);
  const out = new Set<string>();
  for (const entry of readD1RetryQueue()) {
    if (!cleanDate || entry.row.tanggal === cleanDate) {
      out.add(entry.key);
    }
  }
  for (const entry of readSheetRetryQueue()) {
    const entryDate = extractSheetDate(entry.payload);
    if (!cleanDate || !entryDate || entryDate === cleanDate) {
      out.add(normalizeSheetKeyToNatural(entry.payload));
    }
  }
  return out;
}

export function hasPendingLiburanWrites(): boolean {
  return readD1RetryQueue().length > 0 || readSheetRetryQueue().length > 0;
}

let flushInFlightPromise: Promise<{ d1Flushed: number; sheetFlushed: number }> | null = null;

/**
 * Mencoba ulang seluruh antrean tulis D1 & Google Sheets yang tertunda akibat sinyal lemah.
 * Aman dipanggil berulang: terlindungi guard single in-flight.
 */
export async function flushLiburanWriteRetryQueues(
  senders: {
    sendD1?: (row: D1RetryItemRow) => Promise<{ ok: boolean; error?: string }>;
    sendSheet?: (payload: SheetRetryPayload) => Promise<{ ok: boolean; error?: string }>;
  },
  options?: { force?: boolean }
): Promise<{ d1Flushed: number; sheetFlushed: number }> {
  if (flushInFlightPromise) {
    return flushInFlightPromise;
  }

  flushInFlightPromise = (async () => {
    let d1Flushed = 0;
    let sheetFlushed = 0;
    const now = Date.now();
    const force = Boolean(options?.force);

    if (senders.sendD1) {
      const d1Queue = readD1RetryQueue();
      if (d1Queue.length > 0) {
        const remainingD1: D1RetryQueueEntry[] = [];
        let d1Mutated = false;
        for (const entry of d1Queue) {
          if (entry.attempts >= MAX_RETRY_ATTEMPTS && !force) {
            // Tetap simpan sebagai penanda belum tersinkron agar tidak hilang diam-diam
            remainingD1.push(entry);
            continue;
          }
          if (!force && now - entry.lastAttemptAt < MIN_RETRY_COOLDOWN_MS) {
            remainingD1.push(entry);
            continue;
          }
          d1Mutated = true;
          try {
            const res = await senders.sendD1(entry.row);
            if (res.ok) {
              d1Flushed += 1;
            } else {
              remainingD1.push({
                ...entry,
                attempts: entry.attempts + 1,
                lastAttemptAt: now,
                lastError: res.error,
              });
            }
          } catch (err) {
            remainingD1.push({
              ...entry,
              attempts: entry.attempts + 1,
              lastAttemptAt: now,
              lastError: err instanceof Error ? err.message : 'retry error',
            });
          }
        }
        if (d1Mutated) {
          writeD1RetryQueue(remainingD1);
        }
      }
    }

    if (senders.sendSheet) {
      const sheetQueue = readSheetRetryQueue();
      if (sheetQueue.length > 0) {
        const remainingSheet: SheetRetryQueueEntry[] = [];
        let sheetMutated = false;
        for (const entry of sheetQueue) {
          if (entry.attempts >= MAX_RETRY_ATTEMPTS && !force) {
            remainingSheet.push(entry);
            continue;
          }
          if (!force && now - entry.lastAttemptAt < MIN_RETRY_COOLDOWN_MS) {
            remainingSheet.push(entry);
            continue;
          }
          sheetMutated = true;
          try {
            const res = await senders.sendSheet(entry.payload);
            if (res.ok) {
              sheetFlushed += 1;
            } else {
              remainingSheet.push({
                ...entry,
                attempts: entry.attempts + 1,
                lastAttemptAt: now,
                lastError: res.error,
              });
            }
          } catch (err) {
            remainingSheet.push({
              ...entry,
              attempts: entry.attempts + 1,
              lastAttemptAt: now,
              lastError: err instanceof Error ? err.message : 'retry error',
            });
          }
        }
        if (sheetMutated) {
          writeSheetRetryQueue(remainingSheet);
        }
      }
    }

    return { d1Flushed, sheetFlushed };
  })().finally(() => {
    flushInFlightPromise = null;
  });

  return flushInFlightPromise;
}
