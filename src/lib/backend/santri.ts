/**
 * Domain backend routes for Overview, Santri/PSB, Pengumuman, Ticker, Kebijakan,
 * Kedisiplinan, Pemantauan Pulang, dan Mode Liburan:
 * - GET /overview
 * - /santri, /santri/next-nis, /santri/bulk-import, /santri/me/*, /santri/:id/face,
 *   /santri/:id, /santri/bulk-delete
 * - /pengumuman*, /ticker-config, /kebijakan*, /kedisiplinan
 * - GET /pemantauan-pulang, GET /liburan/monitoring, PATCH /liburan/config,
 *   POST/PATCH/DELETE /liburan/kegiatan*, POST /liburan/laporan
 *
 * One-way DAG: imports only from ./core, ../defaultSeedData,
 * ../../components/liburan/liburanTimeValidation, ../../shared/relations, ../../shared/types.
 */

import {
  appendHolidayLogToSheetsWithRetry,
  appendLogToSheets,
  fetchHolidayLogsByDateFromSheets,
  isSheetFallbackEnabled,
  isSheetsLoggingEnabled,
  sendHolidaySheetRetryPayload,
  type NormalizedHolidaySheetRow,
} from '../sheetsAdapter';
import {
  enqueueD1LaporanRetry,
  flushLiburanWriteRetryQueues,
  hasPendingLiburanWrites,
  markD1LaporanSynced,
  readD1RetryQueue,
} from '../liburanWriteRetryQueue';
import { readLiburanSnapshot } from '../liburanSnapshotStorage';
import {
  getByTanggalAndSantri,
  isD1Available,
  upsertLaporanItem,
  type D1LaporanLiburanRow,
} from './d1';
import {
  createSantriD1,
  fetchAllPulanganD1Pages,
  fetchAllSantriD1Pages,
  fetchD1CollectionByKey,
  flushD1PendingQueue,
  isD1ProxyConfigured,
  listSantriD1,
  saveD1Collection,
} from '../../services/d1Client';
import {
  computeLiburanPercentage,
  evaluateLiburanItemTimeWindow,
  formatTidakDilaksanakanCatatan,
  formatUzurDayCatatan,
  getJakartaTimePartsFromEpoch,
  isIbadahKhususForUzur,
  parseLiburanItemCatatan,
  parseServerWibIsoToEpochMs,
  parseUzurDayCatatan,
  TIDAK_DILAKSANAKAN_REASONS,
  UZUR_SENTINEL_KEGIATAN_ID,
  type TidakDilaksanakanReason,
} from '../../components/liburan/liburanTimeValidation';
import {
  kamarBelongsToDaerah,
  normalizeRefId,
  normalizeTextKey,
} from '../../shared/relations';
import {
  getStaffRanahList,
  getUserRoles,
  isAllAudienceToken,
  isTrueSuperadminAccount,
  normalizeRoleAlias,
  normalizeTahfidzStatus,
  normalizeTargetJuzValue,
  userHasRole,
  type AuditLogRecord,
  type KebijakanRecord,
  type KedisiplinanRecord,
  type KegiatanRumahItem,
  type KelompokLiburanTipe,
  type MonitoringLiburanResponse,
  type PemantauanPulangSummary,
  type PemantauanSantriPulangRow,
  type PengumumanRecord,
  type PengumumanTargetRole,
  type PerizinanRecord,
  type SantriKegiatanMonitorRow,
  type SantriRecord,
  type TickerConfig,
  type TickerCustomItem,
  type TickerFontStyle,
  type TickerSpeed,
  type TickerTextColor,
  type UserAccount,
  type UserRole,
} from '../../shared/types';
import {
  createDefaultTickerConfig,
  getJakartaNowIso,
  getJakartaTodayDate,
  type PortalStoreState,
  type StoredUserRecord,
} from '../defaultSeedData';
import {
  BackendHttpError,
  REALTIME_SYNC_EVENT,
  ROUTE_NOT_HANDLED,
  addAuditLog,
  buildAuditEntry,
  bumpLaporanConfirmedCommitSeq,
  captureCollectionSnapshot,
  cleanStr,
  delayMs,
  fetchSupabaseCollectionRowsByKeys,
  fetchVerifiedServerWibTime,
  fireAndForgetPushNotification,
  formatSupabaseError,
  genId,
  generateActivationCode,
  generateOpaqueQrToken,
  getEvaluatedModeLiburan,
  getScopedSantriIds,
  getStoreSessionEpoch,
  hasPengurusCapability,
  inFlightWriteKeys,
  isAllowedFotoUrl,
  isLastServerWibTimeVerified,
  isModeLiburanHydratedFromD1,
  isPaymentRequiredError,
  isSupabaseConfigured,
  isSupabasePaymentBlocked,
  lastKeySyncAt,
  mergePendingLaporanQueueIntoRows,
  type LocalQueueWriteResult,
  parseRowDataValue,
  parseSupabaseRestError,
  PHOTO_SAVE_D1_TIMEOUT_MS,
  dispatchRealtimeSyncEvent,
  isAbortOrTimeoutError,
  isRetryableNetworkFailure,
  persistAuditLogEntryCas,
  persistChanges,
  persistOrLocalFallbackOn402,
  persistOrThrow,
  readPendingLaporanQueue,
  refreshAllFromSupabaseIfStale,
  refreshCollectionsFromSupabase,
  requireRole,
  restoreCollectionSnapshot,
  revokeAllUserSessions,
  setModeLiburanHydratedFromD1,
  tripSupabasePaymentBlock,
  writeModeLiburanCache,
  writePendingLaporanQueue,
  writeStateToLocalStorage,
} from './core';

export const HANDLER_NOT_MATCHED = ROUTE_NOT_HANDLED;

export interface SantriRouteContext {
  store: PortalStoreState;
  method: string;
  route: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
  user: UserAccount;
}

// ---------------------------------------------------------------------------
// TICKER CONFIG HELPERS
// ---------------------------------------------------------------------------

const VALID_TICKER_COLORS: TickerTextColor[] = [
  '#A7F3D0',
  '#FFFFFF',
  '#FFD700',
  '#00FF88',
  '#00F5FF',
  '#38BDF8',
  'random',
];
const LEGACY_TICKER_COLOR_MAP: Record<string, TickerTextColor> = {
  '#D1FAE5': '#A7F3D0',
  '#D4AF37': '#FFD700',
  '#6EE7B7': '#00FF88',
  '#7DD3FC': '#00F5FF',
};
const VALID_TICKER_FONTS: TickerFontStyle[] = ['modern', 'serif', 'bold', 'italic'];
const VALID_TICKER_SPEEDS: TickerSpeed[] = ['tenang', 'normal', 'cepat'];

export function resolveTickerColor(
  rawColor: unknown,
  fallbackColor: TickerTextColor
): TickerTextColor {
  if (typeof rawColor !== 'string') return fallbackColor;
  const trimmed = rawColor.trim();
  if (trimmed.toLowerCase() === 'random') return 'random';
  const upper = trimmed.toUpperCase();
  if (upper in LEGACY_TICKER_COLOR_MAP) return LEGACY_TICKER_COLOR_MAP[upper];
  if (VALID_TICKER_COLORS.includes(upper as TickerTextColor)) return upper as TickerTextColor;
  return fallbackColor;
}

export function normalizeTickerConfig(raw: unknown): TickerConfig {
  const fallback = createDefaultTickerConfig();
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Partial<TickerConfig>;
  const textColor = resolveTickerColor(obj.textColor, fallback.textColor);
  const fontStyle = VALID_TICKER_FONTS.includes(obj.fontStyle as TickerFontStyle)
    ? (obj.fontStyle as TickerFontStyle)
    : fallback.fontStyle;
  const speed = VALID_TICKER_SPEEDS.includes(obj.speed as TickerSpeed)
    ? (obj.speed as TickerSpeed)
    : fallback.speed;
  const rawItems = Array.isArray(obj.customItems) ? obj.customItems : fallback.customItems;
  const customItems: TickerCustomItem[] = rawItems
    .filter((item): item is TickerCustomItem => Boolean(item && typeof item.text === 'string'))
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `tck-${idx + 1}`,
      text: item.text.trim().slice(0, 260),
      active: item.active !== false,
      createdAt:
        typeof item.createdAt === 'string' && item.createdAt.trim()
          ? item.createdAt
          : getJakartaNowIso(),
      updatedBy:
        typeof item.updatedBy === 'string' && item.updatedBy.trim()
          ? item.updatedBy
          : 'Dewan Pengasuh',
    }))
    .filter((item) => item.text.length > 0);

  return {
    customItems,
    textColor,
    fontStyle,
    speed,
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? obj.updatedAt
        : fallback.updatedAt,
    updatedBy:
      typeof obj.updatedBy === 'string' && obj.updatedBy.trim()
        ? obj.updatedBy
        : fallback.updatedBy,
  };
}

// ---------------------------------------------------------------------------
// LAPORAN KEGIATAN RUMAH (MODE LIBURAN) & CAS HELPERS
// ---------------------------------------------------------------------------

export type LaporanKegiatanRow = PortalStoreState['laporanKegiatanRumah'][number];

export function getLaporanNaturalKey(
  r: Pick<LaporanKegiatanRow, 'santriId' | 'tanggal' | 'kegiatanId'>
): string {
  return `${r.santriId}::${r.tanggal}::${r.kegiatanId}`;
}

function parseTimestampEpochSafe(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const parsed = parseServerWibIsoToEpochMs(iso);
  if (parsed !== null) return parsed;
  const fallback = Date.parse(iso);
  return Number.isFinite(fallback) ? fallback : 0;
}

export function pickPreferredLaporanRow(
  existing: LaporanKegiatanRow,
  candidate: LaporanKegiatanRow
): LaporanKegiatanRow {
  const existingNote = typeof existing.catatan === 'string' && existing.catatan.trim() ? existing.catatan.trim() : null;
  const candidateNote = typeof candidate.catatan === 'string' && candidate.catatan.trim() ? candidate.catatan.trim() : null;
  if (existing.status === 'sudah' && candidate.status !== 'sudah') {
    return existingNote || !candidateNote ? existing : { ...existing, catatan: candidateNote };
  }
  if (candidate.status === 'sudah' && existing.status !== 'sudah') {
    return candidateNote || !existingNote ? candidate : { ...candidate, catatan: existingNote };
  }
  const existingTs = parseTimestampEpochSafe(existing.waktuPengisian);
  const candidateTs = parseTimestampEpochSafe(candidate.waktuPengisian);
  const isUzurSentinel =
    existing.kegiatanId === UZUR_SENTINEL_KEGIATAN_ID ||
    candidate.kegiatanId === UZUR_SENTINEL_KEGIATAN_ID;
  if (candidateTs > existingTs) {
    const keptNote = isUzurSentinel ? candidateNote ?? existingNote : candidateNote || existingNote;
    return keptNote !== candidate.catatan ? { ...candidate, catatan: keptNote } : candidate;
  }
  if (existingTs > candidateTs) {
    const keptNote = isUzurSentinel ? existingNote ?? candidateNote : existingNote || candidateNote;
    return keptNote !== existing.catatan ? { ...existing, catatan: keptNote } : existing;
  }
  if (!existingNote && candidateNote) return { ...existing, catatan: candidateNote };
  return existing;
}

function normalizeAuditText(val?: string | null): string {
  return (val ?? '').trim().toLowerCase();
}

function isOfficialCancelledByAudit(
  santriNama: string,
  tanggal: string,
  kegiatanNama: string,
  latestSudahIso: string | null,
  auditLogs: AuditLogRecord[]
): boolean {
  if (!Array.isArray(auditLogs) || auditLogs.length === 0) return false;
  const targetExpected = `${santriNama} (${tanggal})`.trim().toLowerCase();
  const markerPrefix = `koreksi manual ${kegiatanNama}:`.toLowerCase();
  let latestEntry: { waktuEpoch: number; isCancel: boolean } | null = null;

  for (const log of auditLogs) {
    if (!log) continue;
    if (
      log.aksi !== 'KOREKSI_CHECKLIST_LIBURAN' &&
      log.aksi !== 'OVERRIDE_CHECKLIST_LIBURAN'
    ) {
      continue;
    }
    if (normalizeAuditText(log.target) !== targetExpected) continue;
    const detailLower = normalizeAuditText(log.detail);
    if (!detailLower.includes(markerPrefix)) continue;

    const isCancel = detailLower.includes('-> tidak dilaksanakan');
    const isRestore = detailLower.includes('-> sudah dilaksanakan');
    if (!isCancel && !isRestore) continue;

    const waktuEpoch = parseTimestampEpochSafe(log.waktu);
    if (!latestEntry || waktuEpoch >= latestEntry.waktuEpoch) {
      latestEntry = { waktuEpoch, isCancel };
    }
  }

  if (!latestEntry || !latestEntry.isCancel) return false;
  const sudahEpoch = parseTimestampEpochSafe(latestSudahIso);
  // Batalkan hanya bila tidak ada centang 'sudah' yang lebih baru dari koreksi pembatalan resmi
  return sudahEpoch <= latestEntry.waktuEpoch;
}

export function buildLiburanLogMap(
  logsForDate: LaporanKegiatanRow[],
  santriNama: string,
  tanggal: string,
  kegiatanNameById: Map<string, string>,
  auditLogs: AuditLogRecord[]
): Map<string, LaporanKegiatanRow> {
  const grouped = new Map<string, LaporanKegiatanRow[]>();
  for (const l of logsForDate) {
    const list = grouped.get(l.kegiatanId);
    if (list) list.push(l);
    else grouped.set(l.kegiatanId, [l]);
  }

  const logMap = new Map<string, LaporanKegiatanRow>();
  grouped.forEach((items, kegId) => {
    if (items.length === 1) {
      logMap.set(kegId, items[0]);
      return;
    }

    const sudahItems = items.filter((i) => i.status === 'sudah');
    const belumItems = items.filter((i) => i.status !== 'sudah');
    if (sudahItems.length > 0 && belumItems.length > 0 && kegId !== UZUR_SENTINEL_KEGIATAN_ID) {
      const bestSudah = sudahItems.reduce((acc, cur) => pickPreferredLaporanRow(acc, cur));
      const kegNama = kegiatanNameById.get(kegId) ?? bestSudah.namaKegiatan ?? '';
      if (
        kegNama &&
        isOfficialCancelledByAudit(santriNama, tanggal, kegNama, bestSudah.waktuPengisian, auditLogs)
      ) {
        const bestBelum = belumItems.reduce((acc, cur) => pickPreferredLaporanRow(acc, cur));
        logMap.set(kegId, bestBelum);
        return;
      }
      logMap.set(kegId, bestSudah);
      return;
    }

    const winner = items.reduce((acc, cur) => pickPreferredLaporanRow(acc, cur));
    logMap.set(kegId, winner);
  });

  return logMap;
}

export function mergeLaporanDeltaIntoArray(
  serverRowsRaw: unknown,
  delta: LaporanKegiatanRow,
  options: { isAuthorizedCorrection: boolean; isUzurToggle: boolean }
): { mergedRows: LaporanKegiatanRow[]; canonical: LaporanKegiatanRow } {
  const serverRows = Array.isArray(serverRowsRaw)
    ? (serverRowsRaw as LaporanKegiatanRow[])
    : [];
  const targetKey = getLaporanNaturalKey(delta);
  const existingMatches: LaporanKegiatanRow[] = [];
  const otherRows: LaporanKegiatanRow[] = [];

  for (const row of serverRows) {
    if (!row || typeof row !== 'object') continue;
    if (getLaporanNaturalKey(row) === targetKey) {
      existingMatches.push(row);
    } else {
      otherRows.push(row);
    }
  }

  let canonical: LaporanKegiatanRow = { ...delta };
  if (existingMatches.length > 0) {
    const existingBest = existingMatches.reduce((acc, cur) => pickPreferredLaporanRow(acc, cur));
    if (options.isAuthorizedCorrection || options.isUzurToggle) {
      canonical = {
        ...delta,
        id: existingBest.id || delta.id,
        waktuPengisian:
          delta.status === 'sudah'
            ? existingBest.status === 'sudah' && existingBest.waktuPengisian
              ? existingBest.waktuPengisian
              : delta.waktuPengisian
            : delta.waktuPengisian,
      };
    } else if (existingBest.status === 'sudah' && delta.status !== 'sudah') {
      // Cegah status 'belum' menimpa status 'sudah' pada kiriman biasa
      canonical = existingBest;
    } else if (existingBest.status === 'sudah' && delta.status === 'sudah') {
      canonical = {
        ...existingBest,
        waktuPengisian: existingBest.waktuPengisian || delta.waktuPengisian,
      };
    } else {
      canonical = {
        ...delta,
        id: existingBest.id || delta.id,
      };
    }
  }

  const cutoffLiburan = getJakartaTimePartsFromEpoch(Date.now() - 90 * 86_400_000).date;
  const prunedOthers = otherRows.filter((r) => !r.tanggal || r.tanggal >= cutoffLiburan);
  return {
    mergedRows: [canonical, ...prunedOthers],
    canonical,
  };
}

function enqueuePendingLaporan(
  delta: LaporanKegiatanRow,
  options: { isAuthorizedCorrection: boolean; isUzurToggle: boolean }
): LocalQueueWriteResult {
  const key = getLaporanNaturalKey(delta);
  const existing = readPendingLaporanQueue().filter((entry) => entry && entry.key !== key);
  existing.push({
    key,
    queuedAt: new Date().toISOString(),
    delta,
    options,
  });
  return writePendingLaporanQueue(existing);
}

function removePendingLaporanByKey(key: string): void {
  const current = readPendingLaporanQueue();
  if (current.length === 0) return;
  const next = current.filter((entry) => entry && entry.key !== key);
  if (next.length !== current.length) {
    writePendingLaporanQueue(next);
  }
}

function saveOfflineLaporanFallback(
  state: PortalStoreState,
  delta: LaporanKegiatanRow,
  options: { isAuthorizedCorrection: boolean; isUzurToggle: boolean }
): LaporanKegiatanRow {
  const { mergedRows, canonical } = mergeLaporanDeltaIntoArray(
    state.laporanKegiatanRumah,
    delta,
    options
  );
  const queueRes = enqueuePendingLaporan(canonical, options);
  if (!queueRes.ok) {
    throw new BackendHttpError(
      queueRes.quotaExceeded
        ? 'Penyimpanan perangkat penuh sehingga laporan belum bisa disimpan. Kosongkan ruang lalu coba lagi.'
        : 'Laporan belum bisa disimpan sementara di perangkat ini. Silakan coba kembali.',
      queueRes.quotaExceeded ? 507 : 500
    );
  }
  bumpLaporanConfirmedCommitSeq();
  state.laporanKegiatanRumah = mergedRows;
  lastKeySyncAt.set('laporanKegiatanRumah', Date.now());
  writeStateToLocalStorage(state);
  return canonical;
}

const LAPORAN_WRITE_TIMEOUT_MS = 4_000;

async function fetchWithLaporanWriteTimeout(
  url: string,
  init: RequestInit
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), LAPORAN_WRITE_TIMEOUT_MS)
    : null;
  try {
    return await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function persistLaporanKegiatanRumahCas(
  state: PortalStoreState,
  delta: LaporanKegiatanRow,
  options: {
    isAuthorizedCorrection: boolean;
    isUzurToggle: boolean;
    preferLocalFallback?: boolean;
  }
): Promise<LaporanKegiatanRow> {
  if (!isD1ProxyConfigured()) {
    const { mergedRows, canonical } = mergeLaporanDeltaIntoArray(
      state.laporanKegiatanRumah,
      delta,
      options
    );
    state.laporanKegiatanRumah = mergedRows;
    writeStateToLocalStorage(state);
    return canonical;
  }

  if (options.preferLocalFallback) {
    return saveOfflineLaporanFallback(state, delta, options);
  }

  const naturalKey = getLaporanNaturalKey(delta);
  const epochAtStart = getStoreSessionEpoch();
  inFlightWriteKeys.add('laporanKegiatanRumah');

  try {
    const fetchRes = await fetchD1CollectionByKey('laporanKegiatanRumah');
    if (!fetchRes.ok) {
      console.warn(
        `[Liburan D1] Baca laporan pra-tulis gagal (${fetchRes.error || fetchRes.status}). Menggunakan fallback lokal.`
      );
      return saveOfflineLaporanFallback(state, delta, options);
    }

    const serverData =
      fetchRes.exists && fetchRes.row ? parseRowDataValue(fetchRes.row.data) : [];
    const { mergedRows, canonical } = mergeLaporanDeltaIntoArray(serverData, delta, options);

    const saveRes = await saveD1Collection('laporanKegiatanRumah', mergedRows);
    if (!saveRes.ok) {
      console.warn(
        `[Liburan D1] Simpan laporan ke /api/collections/laporanKegiatanRumah gagal (${saveRes.error || saveRes.status}). Menggunakan antrean lokal.`
      );
      return saveOfflineLaporanFallback(state, delta, options);
    }

    if (epochAtStart === getStoreSessionEpoch()) {
      bumpLaporanConfirmedCommitSeq();
      state.laporanKegiatanRumah = mergedRows;
      lastKeySyncAt.set('laporanKegiatanRumah', Date.now());
      writeStateToLocalStorage(state);
    }
    removePendingLaporanByKey(naturalKey);
    return canonical;
  } catch (err) {
    if (err instanceof BackendHttpError) throw err;
    console.warn(
      '[Liburan D1] Simpan laporan terputus. Disimpan ke snapshot lokal & antrean:',
      err instanceof Error ? err.message : String(err)
    );
    return saveOfflineLaporanFallback(state, delta, options);
  } finally {
    inFlightWriteKeys.delete('laporanKegiatanRumah');
  }
}

// ---------------------------------------------------------------------------
// SANTRI BIOMETRIC FACE HELPERS
// ---------------------------------------------------------------------------

export const MAX_FACE_SAMPLES = 4;

export function isValidFaceThumbnail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 150_000) return false;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
}

export function isValidFaceDescriptor(value: unknown): value is number[] {
  if (!Array.isArray(value) || (value.length !== 128 && value.length !== 64)) return false;
  let sumSq = 0;
  for (let i = 0; i < value.length; i++) {
    const n = value[i];
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 2) return false;
    sumSq += n * n;
  }
  return Math.sqrt(sumSq) >= 0.2;
}

export function l2NormalizeFaceDescriptor(value: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < value.length; i++) sumSq += value[i] * value[i];
  const norm = Math.sqrt(sumSq) || 1;
  return value.map((n) => Number((n / norm).toFixed(4)));
}

export function appendSantriFaceSample(
  existingSamples: unknown,
  existingPrimary: unknown,
  nextNormalized: number[]
): number[][] {
  const pool: number[][] = [];
  const rawPool: unknown[] = [];
  if (Array.isArray(existingSamples)) rawPool.push(...existingSamples);
  if (existingPrimary) rawPool.push(existingPrimary);

  for (const item of rawPool) {
    if (!isValidFaceDescriptor(item) || item.length !== nextNormalized.length) continue;
    const normItem = l2NormalizeFaceDescriptor(item);
    const isDup = pool.some((p) => {
      let dot = 0;
      for (let i = 0; i < p.length; i++) dot += p[i] * normItem[i];
      return dot >= 0.998;
    });
    if (!isDup) pool.push(normItem);
  }

  const isNextDup = pool.some((p) => {
    let dot = 0;
    for (let i = 0; i < p.length; i++) dot += p[i] * nextNormalized[i];
    return dot >= 0.998;
  });
  if (!isNextDup) pool.push(nextNormalized);
  return pool.slice(-MAX_FACE_SAMPLES);
}

// ---------------------------------------------------------------------------
// ROUTE HANDLER
// ---------------------------------------------------------------------------

export async function handleSantriRoutes<T>(
  ctx: SantriRouteContext
): Promise<T | typeof HANDLER_NOT_MATCHED> {
  const { store, method, route, query, body, user } = ctx;

  // -------------------------------------------------------------------------
  // OVERVIEW
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/overview') {
    void refreshAllFromSupabaseIfStale(store, query.get('refresh') === '1', false);
    const scopedIds = getScopedSantriIds(user);

    const visibleSantri = scopedIds
      ? store.santri.filter((s) => scopedIds.includes(s.id))
      : store.santri;

    const visibleIzin = scopedIds
      ? store.perizinan.filter((p) => scopedIds.includes(p.santriId))
      : store.perizinan;

    const visibleTagihan = scopedIds
      ? store.tagihan.filter((t) => scopedIds.includes(t.santriId))
      : store.tagihan;

    const visibleHafalan = scopedIds
      ? store.hafalan.filter((h) => scopedIds.includes(h.santriId))
      : store.hafalan;

    const visibleNilai = scopedIds
      ? store.nilai.filter((n) => scopedIds.includes(n.santriId))
      : store.nilai;

    const visibleAbsensi = scopedIds
      ? store.absensi.filter((a) => scopedIds.includes(a.santriId))
      : store.absensi;

    const totalPemasukan = store.kas
      .filter((k) => k.jenis === 'pemasukan')
      .reduce((acc, k) => acc + k.nominal, 0);
    const totalPengeluaran = store.kas
      .filter((k) => k.jenis === 'pengeluaran')
      .reduce((acc, k) => acc + k.nominal, 0);

    const rataNilai =
      visibleNilai.length > 0
        ? Math.round(
            (visibleNilai.reduce((acc, n) => acc + n.nilaiAkhir, 0) / visibleNilai.length) * 10
          ) / 10
        : 0;

    const hadirCount = visibleAbsensi.filter((a) => a.status === 'hadir').length;
    const persentaseHadir =
      visibleAbsensi.length > 0 ? Math.round((hadirCount / visibleAbsensi.length) * 100) : 100;

    const canSeeKasUtama =
      userHasRole(user, 'superadmin') ||
      (userHasRole(user, 'dewan_pengasuh') && store.keuanganConfig.tampilkanKasUtamaKePengasuh) ||
      (userHasRole(user, 'pengurus') && hasPengurusCapability(user, 'kas_utama'));

    const canSeeKasSantri =
      userHasRole(user, 'superadmin') ||
      userHasRole(user, 'dewan_pengasuh') ||
      userHasRole(user, 'pengurus');

    const currentPeriode = getJakartaTodayDate().slice(0, 7);
    const activeSantriList = store.santri.filter((s) => s.status === 'aktif');
    const kasSantriPeriodeIni = store.kasSantri.filter((k) => k.periode === currentPeriode);
    const kasSantriLunasPeriode = activeSantriList.filter((s) =>
      kasSantriPeriodeIni.some((k) => k.santriId === s.id && k.status === 'lunas')
    ).length;
    const totalKasSantriTerkumpul = store.kasSantri
      .filter((k) => k.status === 'lunas')
      .reduce((acc, k) => acc + k.nominal, 0);

    const visibleStaff = store.staff;

    return {
      role: user.role,
      metrics: {
        totalSantriAktif: visibleSantri.filter((s) => s.status === 'aktif').length,
        totalPendaftarBaru: visibleSantri.filter((s) => s.status === 'pendaftar_baru').length,
        totalAsatidz: visibleStaff.filter((s) => getStaffRanahList(s).includes('asatidz')).length,
        totalPengurus: visibleStaff.filter((s) => getStaffRanahList(s).includes('pengurus')).length,
        izinSedangKeluar: visibleIzin.filter((i) => i.status === 'sedang_keluar').length,
        izinMenunggu: visibleIzin.filter((i) => i.status === 'menunggu_persetujuan').length,
        izinTerlambat: visibleIzin.filter((i) => i.status === 'kembali_terlambat').length,
        verifikasiManualCount: visibleIzin.filter(
          (i) => i.metodeVerifikasiKeluar === 'manual' || i.metodeVerifikasiKembali === 'manual'
        ).length,
        persentaseHadir,
        rataNilai,
        hafalanMenungguUji: visibleHafalan.filter((h) => h.statusVerifikasi === 'menunggu').length,
        tagihanBelumBayar:
          canSeeKasUtama || user.role === 'wali_santri' || user.role === 'santri'
            ? visibleTagihan.filter((t) => t.status === 'belum_bayar').length
            : 0,
        tagihanMenungguVerifikasi:
          canSeeKasUtama || user.role === 'wali_santri' || user.role === 'santri'
            ? visibleTagihan.filter((t) => t.status === 'menunggu_verifikasi').length
            : 0,
        kasUtamaVisible: canSeeKasUtama,
        tampilkanKasUtamaKePengasuh: store.keuanganConfig.tampilkanKasUtamaKePengasuh,
        saldoKas: canSeeKasUtama ? totalPemasukan - totalPengeluaran : null,
        totalPemasukan: canSeeKasUtama ? totalPemasukan : null,
        totalPengeluaran: canSeeKasUtama ? totalPengeluaran : null,
        kasSantriSummary: canSeeKasSantri
          ? {
              periode: currentPeriode,
              nominalIuran: 10000,
              totalTerkumpul: totalKasSantriTerkumpul,
              jumlahLunasPeriode: kasSantriLunasPeriode,
              totalSantriAktif: activeSantriList.length,
            }
          : null,
      },
    } as T;
  }

  // -------------------------------------------------------------------------
  // SANTRI & PSB ROUTES
  // -------------------------------------------------------------------------

  const computeNextSequentialNis = (
    santriList: SantriRecord[],
    reservedNis?: Set<string>
  ): string => {
    let maxNumericNis = 0;
    const usedSet = new Set<string>();
    for (const s of santriList) {
      const raw = (s.nis || '').trim();
      if (!raw) continue;
      usedSet.add(raw.toLowerCase());
      if (/^\d{1,5}$/.test(raw)) {
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed > maxNumericNis) {
          maxNumericNis = parsed;
        }
      }
    }
    if (reservedNis) {
      for (const item of reservedNis) {
        const clean = item.trim();
        if (!clean) continue;
        usedSet.add(clean.toLowerCase());
        if (/^\d{1,5}$/.test(clean)) {
          const parsed = Number.parseInt(clean, 10);
          if (Number.isFinite(parsed) && parsed > maxNumericNis) {
            maxNumericNis = parsed;
          }
        }
      }
    }
    let candidateNum = maxNumericNis > 0 ? maxNumericNis + 1 : 1;
    let candidate = String(candidateNum).padStart(4, '0');
    while (usedSet.has(candidate.toLowerCase())) {
      candidateNum += 1;
      candidate = String(candidateNum).padStart(4, '0');
    }
    return candidate;
  };

  if (method === 'GET' && route === '/santri') {
    const rawLimit = query.get('limit');
    const rawOffset = query.get('offset');
    const rawQ = cleanStr(query.get('q'), 120);
    const hasPaginationOrSearch = Boolean(rawLimit || rawOffset || rawQ);

    if (isD1ProxyConfigured()) {
      void flushD1PendingQueue();
      const d1Res = hasPaginationOrSearch
        ? await listSantriD1<SantriRecord>({
            limit: rawLimit ? Number(rawLimit) : 50,
            offset: rawOffset ? Number(rawOffset) : 0,
            q: rawQ,
            forceRefresh: query.get('refresh') === '1',
          })
        : await fetchAllSantriD1Pages<SantriRecord>({
            forceRefresh: query.get('refresh') === '1',
          });
      if (d1Res.ok && d1Res.data.length > 0) {
        if (!hasPaginationOrSearch && !d1Res.hasMore) {
          store.santri = d1Res.data;
          writeStateToLocalStorage(store);
        } else if (hasPaginationOrSearch) {
          const scopedIds = getScopedSantriIds(user);
          const filtered = scopedIds
            ? d1Res.data.filter((s) => scopedIds.includes(s.id))
            : d1Res.data;
          return {
            data: filtered,
            limit: d1Res.limit,
            offset: d1Res.offset,
            total: d1Res.total,
            hasMore: d1Res.hasMore,
            fromCache: d1Res.fromCache,
          } as T;
        }
      }
    }

    const scopedIds = getScopedSantriIds(user);
    let list = scopedIds
      ? store.santri.filter((s) => scopedIds.includes(s.id))
      : store.santri;
    if (hasPaginationOrSearch) {
      if (rawQ) {
        const lowerQ = rawQ.toLowerCase();
        list = list.filter(
          (s) =>
            (s.nama || '').toLowerCase().includes(lowerQ) ||
            (s.nis || '').toLowerCase().includes(lowerQ)
        );
      }
      const total = list.length;
      const limit = Math.min(100, Math.max(1, Math.floor(Number(rawLimit) || 50)));
      const offset = Math.max(0, Math.floor(Number(rawOffset) || 0));
      const sliced = list.slice(offset, offset + limit);
      return {
        data: sliced,
        limit,
        offset,
        total,
        hasMore: offset + sliced.length < total,
      } as T;
    }
    return { data: list } as T;
  }

  if (method === 'GET' && route === '/santri/next-nis') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['santri'], true);
    }
    return { nextNis: computeNextSequentialNis(store.santri) } as T;
  }

  if (method === 'POST' && route === '/santri') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      !isTrueSuperadminAccount(user) &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      !hasPengurusCapability(user, 'psb_admin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Pendaftaran Santri Baru (PSB) hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB.',
        403
      );
    }

    if (!isD1ProxyConfigured() && isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['santri', 'users', 'daerahAsrama', 'kamarAsrama', 'kelas'],
        true
      );
    }

    const nama = cleanStr(body.nama, 120);
    const jenisKelamin: 'Putra' | 'Putri' = body.jenisKelamin === 'Putri' ? 'Putri' : 'Putra';
    const daerahId = normalizeRefId(cleanStr(body.daerahId, 60));
    const kamarId = normalizeRefId(cleanStr(body.kamarId, 60));

    const kamarObj = kamarId
      ? store.kamarAsrama.find((k) => normalizeRefId(k.id) === kamarId)
      : undefined;
    const daerahObj =
      (daerahId
        ? store.daerahAsrama.find((d) => normalizeRefId(d.id) === daerahId)
        : undefined) ??
      (kamarObj
        ? store.daerahAsrama.find((d) =>
            kamarBelongsToDaerah(kamarObj, d, store.daerahAsrama)
          )
        : undefined);

    if (daerahObj && kamarObj && !kamarBelongsToDaerah(kamarObj, daerahObj, store.daerahAsrama)) {
      throw new BackendHttpError(
        'Kamar yang dipilih tidak berada di dalam Daerah / Asrama tujuan.',
        400
      );
    }

    const asrama =
      daerahObj?.namaDaerah ||
      kamarObj?.namaDaerah ||
      cleanStr(body.asrama, 80) ||
      (jenisKelamin === 'Putri' ? 'Asrama Khadijah' : 'Asrama Al-Farabi');
    const kamar = kamarObj?.namaKamar || cleanStr(body.kamar, 40) || '101';

    const jenjang = cleanStr(body.jenjang, 60) || 'Tsanawiyah / VII';
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 40));
    const namaWali = cleanStr(body.namaWali, 120);
    const kontakWali = cleanStr(body.kontakWali, 50) || '-';
    const angkatan = cleanStr(body.angkatan, 30) || '2026/2027';
    const statusMasuk = body.statusMasuk === 'PINDAHAN' ? 'PINDAHAN' : 'BARU';
    const tempatLahir = cleanStr(body.tempatLahir, 80);
    const tanggalLahir = cleanStr(body.tanggalLahir, 20);
    const nik = cleanStr(body.nik, 30);
    const noKk = cleanStr(body.noKk, 30);
    const provinsi = cleanStr(body.provinsi, 80);
    const kabupaten = cleanStr(body.kabupaten, 80);
    const kecamatan = cleanStr(body.kecamatan, 80);
    const desa = cleanStr(body.desa, 80);
    const jalan = cleanStr(body.jalan, 160);
    const namaAyah = cleanStr(body.namaAyah, 120);
    const namaIbu = cleanStr(body.namaIbu, 120);
    const fotoUrl =
      typeof body.fotoUrl === 'string' && body.fotoUrl.length <= 350_000
        ? body.fotoUrl
        : undefined;

    const kotaAsal =
      cleanStr(body.kotaAsal, 80) || kabupaten || provinsi || 'Indonesia';

    const status =
      body.status === 'aktif' || body.status === 'pendaftar_baru' ? body.status : 'aktif';

    if (!nama || !namaWali) {
      throw new BackendHttpError('Nama lengkap santri dan nama wali wajib diisi.', 400);
    }

    const kelasObj = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelasObj) {
      throw new BackendHttpError('Silakan pilih Kelas / Halaqah tujuan terlebih dahulu.', 400);
    }

    const isAdminActor = userHasRole(user, 'superadmin');
    const manualNisOverride = isAdminActor && body.manualNisOverride === true;
    const requestedNis = cleanStr(body.nis, 30);

    let nis: string;
    if (manualNisOverride && requestedNis) {
      if (store.santri.some((s) => normalizeTextKey(s.nis) === normalizeTextKey(requestedNis))) {
        throw new BackendHttpError(
          `NIS ${requestedNis} sudah terdaftar di sistem. Gunakan NIS lain yang belum dipakai.`,
          409
        );
      }
      nis = requestedNis;
    } else {
      // Hitung ulang dari data Supabase terbaru agar aman terhadap pendaftaran bersamaan
      nis = computeNextSequentialNis(store.santri);
    }

    const tahunParsed = Number.parseInt(angkatan.slice(0, 4), 10);
    const tahunMasuk = Number.isFinite(tahunParsed) && tahunParsed > 1400 ? tahunParsed : 2026;
    const snapshot = captureCollectionSnapshot(store, ['santri', 'users', 'auditLogs']);

    const newSantri: SantriRecord = {
      id: genId('snt'),
      nis,
      nama,
      jenisKelamin,
      asrama,
      kamar,
      daerahId: daerahObj?.id,
      kamarId: kamarObj?.id,
      jenjang,
      kelasId: kelasObj.id,
      namaKelas: kelasObj.namaKelas,
      waliId: genId('wali'),
      namaWali,
      kontakWali,
      status,
      tahunMasuk,
      angkatan,
      statusMasuk,
      tempatLahir,
      tanggalLahir,
      nik,
      noKk,
      provinsi,
      kabupaten,
      kecamatan,
      desa,
      jalan,
      namaAyah,
      namaIbu,
      fotoUrl,
      qrCodeToken: generateOpaqueQrToken(),
      poinKedisiplinan: 100,
      targetJuz: normalizeTargetJuzValue(body.targetJuz),
      targetJuzExplicit: normalizeTargetJuzValue(body.targetJuz) !== null,
      tahfidzStatus:
        normalizeTahfidzStatus(body.tahfidzStatus) ??
        (normalizeTargetJuzValue(body.targetJuz) !== null ? 'aktif' : 'belum_diatur'),
      capaianJuz: 0,
      kotaAsal,
    };

    store.santri.unshift(newSantri);

    const activationCode = generateActivationCode('SNT');
    store.users.push({
      id: genId('usr-santri'),
      username: `santri.${nis}`,
      nama,
      role: 'santri',
      jabatan: `Santri ${jenjang}`,
      unit: `${asrama} · Kamar ${kamar}`,
      kodeIdentitas: nis,
      santriId: newSantri.id,
      passwordHash: '',
      activationCode,
      isActivated: false,
      isActive: true,
      mustChangePassword: true,
      lastLoginAt: null,
    });

    addAuditLog(store, {
      aksi: 'PENDAFTARAN_SANTRI_BARU',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${nama} (NIS ${nis})`,
      detail: `Santri baru didaftarkan (${asrama} · Kamar ${kamar} · ${kelasObj.namaKelas}) dengan kode aktivasi ${activationCode}.`,
      status: 'berhasil',
    });

    if (isD1ProxyConfigured()) {
      writeStateToLocalStorage(store);
      const d1Write = await createSantriD1<SantriRecord>(
        newSantri as unknown as Record<string, unknown>
      );
      if (!d1Write.ok) {
        console.error('[D1 Santri] Gagal sync POST /api/santri ke Worker:', d1Write.error);
      }
      if (!d1Write.ok && !d1Write.queued && d1Write.quotaExceeded) {
        console.warn('[D1 Santri] Gagal menyimpan ke antrean lokal karena penyimpanan penuh.');
      }
      return { data: newSantri, activationCode } as T;
    }

    await persistOrThrow(
      store,
      ['santri', 'users', 'auditLogs'],
      snapshot,
      'Menyimpan pendaftaran santri'
    );
    return { data: newSantri, activationCode } as T;
  }

  if (method === 'POST' && route === '/santri/bulk-import') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      !userHasRole(user, 'superadmin') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      !hasPengurusCapability(user, 'psb_admin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Impor data santri hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB atau Superadmin.',
        403
      );
    }

    const rawRows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
    if (rawRows.length === 0) {
      throw new BackendHttpError('Tidak ada baris data santri untuk diimpor.', 400);
    }
    if (rawRows.length > 500) {
      throw new BackendHttpError('Maksimal 500 baris data santri per sekali impor.', 400);
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['santri', 'users', 'kelas', 'daerahAsrama', 'kamarAsrama'],
        true
      );
    }

    const snapshot = captureCollectionSnapshot(store, ['santri', 'users', 'kelas', 'auditLogs']);
    const insertedList: SantriRecord[] = [];
    const errors: string[] = [];
    let skipped = 0;
    let touchedKelas = false;

    for (let i = 0; i < rawRows.length; i += 1) {
      const row = rawRows[i] || {};
      const rowNum = i + 2;
      const nama = cleanStr(row.nama, 120);
      if (!nama) {
        skipped += 1;
        errors.push(`Baris ${rowNum}: Nama santri kosong.`);
        continue;
      }

      const jkRaw = cleanStr(row.jenisKelamin, 20).toLowerCase();
      const jenisKelamin: 'Putra' | 'Putri' =
        jkRaw === 'putri' || jkRaw === 'p' || jkRaw === 'perempuan'
          ? 'Putri'
          : 'Putra';

      const requestedNis = cleanStr(row.nis, 30);
      let nis = requestedNis;
      if (!nis) {
        const reserved = new Set(insertedList.map((item) => item.nis));
        nis = computeNextSequentialNis(store.santri, reserved);
      } else if (store.santri.some((s) => normalizeTextKey(s.nis) === normalizeTextKey(nis))) {
        skipped += 1;
        errors.push(`Baris ${rowNum}: NIS ${nis} (${nama}) sudah terdaftar.`);
        continue;
      }

      const kelasInput = cleanStr(row.kelas ?? row.namaKelas ?? row.kelasId, 100);
      let kelasObj = kelasInput
        ? store.kelas.find(
            (k) =>
              normalizeRefId(k.id) === normalizeRefId(kelasInput) ||
              normalizeTextKey(k.namaKelas) === normalizeTextKey(kelasInput)
          )
        : store.kelas[0];

      if (!kelasObj && kelasInput) {
        kelasObj = {
          id: genId('kls'),
          namaKelas: kelasInput,
          program: cleanStr(row.jenjang, 60) || '',
        };
        store.kelas.push(kelasObj);
        touchedKelas = true;
      }

      const asramaInput = cleanStr(row.asrama, 80);
      const daerahObj = asramaInput
        ? store.daerahAsrama.find(
            (d) =>
              normalizeRefId(d.id) === normalizeRefId(asramaInput) ||
              normalizeTextKey(d.namaDaerah) === normalizeTextKey(asramaInput)
          )
        : undefined;
      const kamarInput = cleanStr(row.kamar, 40) || '101';
      const kamarObj = store.kamarAsrama.find(
        (k) =>
          (!daerahObj || kamarBelongsToDaerah(k, daerahObj, store.daerahAsrama)) &&
          normalizeTextKey(k.namaKamar) === normalizeTextKey(kamarInput)
      );
      const asrama =
        daerahObj?.namaDaerah ||
        kamarObj?.namaDaerah ||
        asramaInput ||
        (jenisKelamin === 'Putri' ? 'Asrama Khadijah' : 'Asrama Al-Farabi');
      const kamar = kamarObj?.namaKamar || kamarInput;
      const jenjang = cleanStr(row.jenjang, 60) || 'Tsanawiyah / VII';
      const namaWali = cleanStr(row.namaWali, 120) || `Wali ${nama}`;
      const kontakWali = cleanStr(row.kontakWali, 50) || '-';
      const kotaAsal = cleanStr(row.kotaAsal, 80) || 'Indonesia';
      const statusRaw = cleanStr(row.status, 30).toLowerCase();
      const status: SantriRecord['status'] =
        statusRaw === 'cuti'
          ? 'cuti'
          : statusRaw === 'pendaftar_baru' || statusRaw === 'psb'
          ? 'pendaftar_baru'
          : 'aktif';

      const newSantri: SantriRecord = {
        id: genId('snt'),
        nis,
        nama,
        jenisKelamin,
        asrama,
        kamar,
        daerahId: daerahObj?.id,
        kamarId: kamarObj?.id,
        jenjang,
        kelasId: kelasObj?.id ?? '',
        namaKelas: kelasObj?.namaKelas ?? kelasInput,
        waliId: genId('wali'),
        namaWali,
        kontakWali,
        status,
        tahunMasuk: new Date().getFullYear(),
        qrCodeToken: generateOpaqueQrToken(),
        poinKedisiplinan: 100,
        targetJuz: normalizeTargetJuzValue(row.targetJuz),
        targetJuzExplicit: normalizeTargetJuzValue(row.targetJuz) !== null,
        tahfidzStatus:
          normalizeTahfidzStatus(row.tahfidzStatus) ??
          (normalizeTargetJuzValue(row.targetJuz) !== null ? 'aktif' : 'belum_diatur'),
        capaianJuz: 0,
        kotaAsal,
      };

      store.santri.unshift(newSantri);
      insertedList.push(newSantri);

      const activationCode = generateActivationCode('SNT');
      store.users.push({
        id: genId('usr-santri'),
        username: `santri.${nis}`,
        nama,
        role: 'santri',
        jabatan: `Santri ${jenjang}`,
        unit: `${asrama} · Kamar ${kamar}`,
        kodeIdentitas: nis,
        santriId: newSantri.id,
        passwordHash: '',
        activationCode,
        isActivated: false,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: null,
      });
    }

    addAuditLog(store, {
      aksi: 'IMPOR_SANTRI_MASSAL',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${insertedList.length} Santri`,
      detail: `Impor massal data santri: ${insertedList.length} berhasil ditambahkan, ${skipped} dilewati.`,
      status: insertedList.length > 0 ? 'berhasil' : 'peringatan',
    });

    await persistOrThrow(
      store,
      touchedKelas
        ? ['santri', 'users', 'kelas', 'auditLogs']
        : ['santri', 'users', 'auditLogs'],
      snapshot,
      'Menyimpan impor data santri'
    );

    return {
      inserted: insertedList.length,
      skipped,
      errors: errors.slice(0, 20),
      data: insertedList,
    } as T;
  }

  if (method === 'PATCH' && route === '/santri/me/photo') {
    requireRole(user, ['santri']);
    const santriId = user.santriId;
    if (!santriId) {
      throw new BackendHttpError('Profil santri tidak tertaut pada akun ini.', 404);
    }

    const rawFotoUrl = typeof body.fotoUrl === 'string' ? body.fotoUrl.trim() : '';
    if (rawFotoUrl !== '' && !isAllowedFotoUrl(rawFotoUrl)) {
      throw new BackendHttpError(
        'Format foto profil tidak valid atau ukuran melebihi batas (maksimal 350 KB terkompresi).',
        400
      );
    }

    const target = store.santri.find((s) => s.id === santriId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    const snapshotMePhoto = captureCollectionSnapshot(store, ['santri', 'users', 'auditLogs']);
    target.fotoUrl = rawFotoUrl;
    const userRecord = store.users.find((u) => u.id === user.id);
    if (userRecord) {
      userRecord.fotoUrl = rawFotoUrl || undefined;
    }

    addAuditLog(store, {
      aksi: rawFotoUrl ? 'PERBARUI_FOTO_PROFIL_SANTRI' : 'HAPUS_FOTO_PROFIL_SANTRI',
      kategori: 'Autentikasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: rawFotoUrl
        ? 'Santri memperbarui foto profil secara mandiri.'
        : 'Santri menghapus foto profil secara mandiri.',
      status: 'berhasil',
    });

    const syncRes = await persistChanges(store, ['santri', 'users', 'auditLogs'], {
      timeoutMs: PHOTO_SAVE_D1_TIMEOUT_MS,
    });
    if (isD1ProxyConfigured() && !syncRes.ok) {
      if (isRetryableNetworkFailure(syncRes.error) || isAbortOrTimeoutError(syncRes.error)) {
        return {
          data: target,
          queued: true,
          message:
            'Foto profil sudah tersimpan sementara di perangkat ini dan akan tersinkronisasi ke Cloudflare D1 saat koneksi kembali stabil.',
        } as T;
      }
      restoreCollectionSnapshot(store, snapshotMePhoto);
      throw new BackendHttpError(
        `Menyimpan foto profil santri gagal: ${syncRes.error || 'Permintaan ditolak server.'}`,
        502
      );
    }
    return { data: target } as T;
  }

  if (method === 'PATCH' && route === '/santri/me/face') {
    requireRole(user, ['santri']);
    const santriId = user.santriId;
    if (!santriId) {
      throw new BackendHttpError('Profil santri tidak tertaut pada akun ini.', 404);
    }

    const target = store.santri.find((s) => s.id === santriId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    const rawDesc = body.faceDescriptor;
    const rawThumb = body.faceThumbnail;
    if (!isValidFaceDescriptor(rawDesc) || !isValidFaceThumbnail(rawThumb)) {
      throw new BackendHttpError(
        'Data pemindaian wajah atau thumbnail tidak valid. Ulangi perekaman wajah.',
        400
      );
    }

    const snapshotMeFace = captureCollectionSnapshot(store, ['santri', 'auditLogs']);
    const normalizedDesc = l2NormalizeFaceDescriptor(rawDesc);
    target.faceEnrolled = true;
    target.faceSamples = appendSantriFaceSample(
      target.faceSamples,
      target.faceDescriptor,
      normalizedDesc
    );
    target.faceDescriptor = normalizedDesc;
    target.faceThumbnail = rawThumb.trim();
    target.faceEnrolledAt = new Date().toISOString();

    addAuditLog(store, {
      aksi: 'DAFTAR_WAJAH_SANTRI_MANDIRI',
      kategori: 'Autentikasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: 'Santri mendaftarkan/memperbarui profil pemindaian wajah secara mandiri.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'auditLogs'],
      snapshotMeFace,
      'Menyimpan data wajah santri'
    );
    return { ok: true, data: target } as T;
  }

  if (method === 'PATCH' && route === '/santri/me/biodata') {
    requireRole(user, ['santri']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['santri', 'users'], true);
    }
    const requestedSantriId =
      userHasRole(user, 'superadmin') && typeof body.santriId === 'string' && body.santriId.trim()
        ? cleanStr(body.santriId, 60)
        : undefined;
    const santriId = requestedSantriId || user.santriId;
    if (!santriId) {
      throw new BackendHttpError('Profil santri tidak tertaut pada akun ini.', 404);
    }

    const target = store.santri.find((s) => s.id === santriId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    const namaWali = cleanStr(body.namaWali, 120);
    if (!namaWali) {
      throw new BackendHttpError('Nama Wali Penanggung Jawab wajib diisi.', 400);
    }

    const snapshotBiodata = captureCollectionSnapshot(store, ['santri', 'auditLogs']);
    if (body.jenisKelamin === 'Putra' || body.jenisKelamin === 'Putri') {
      target.jenisKelamin = body.jenisKelamin;
    }
    if (typeof body.tempatLahir === 'string') {
      target.tempatLahir = cleanStr(body.tempatLahir, 80);
    }
    if (typeof body.tanggalLahir === 'string') {
      target.tanggalLahir = cleanStr(body.tanggalLahir, 20);
    }
    if (typeof body.nik === 'string') {
      target.nik = cleanStr(body.nik, 30);
    }
    if (typeof body.noKk === 'string') {
      target.noKk = cleanStr(body.noKk, 30);
    }
    if (typeof body.provinsi === 'string') {
      target.provinsi = cleanStr(body.provinsi, 80);
    }
    if (typeof body.kabupaten === 'string') {
      target.kabupaten = cleanStr(body.kabupaten, 80);
    }
    if (typeof body.kecamatan === 'string') {
      target.kecamatan = cleanStr(body.kecamatan, 80);
    }
    if (typeof body.desa === 'string') {
      target.desa = cleanStr(body.desa, 80);
    }
    if (typeof body.jalan === 'string') {
      target.jalan = cleanStr(body.jalan, 160);
    }
    if (typeof body.kotaAsal === 'string' && body.kotaAsal.trim()) {
      target.kotaAsal = cleanStr(body.kotaAsal, 80);
    } else if (typeof body.kabupaten === 'string' || typeof body.provinsi === 'string') {
      target.kotaAsal = target.kabupaten || target.provinsi || target.kotaAsal || 'Indonesia';
    }
    if (typeof body.namaAyah === 'string') {
      target.namaAyah = cleanStr(body.namaAyah, 120);
    }
    if (typeof body.namaIbu === 'string') {
      target.namaIbu = cleanStr(body.namaIbu, 120);
    }
    target.namaWali = namaWali;
    if (typeof body.kontakWali === 'string') {
      target.kontakWali = cleanStr(body.kontakWali, 50) || '-';
    }

    addAuditLog(store, {
      aksi: 'PERBARUI_BIODATA_SANTRI_MANDIRI',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail:
        'Santri melengkapi atau memperbarui biodata kependudukan, alamat, dan keluarga/wali secara mandiri.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'auditLogs'],
      snapshotBiodata,
      'Menyimpan biodata diri santri'
    );
    return { data: target } as T;
  }

  const santriFaceMatch = route.match(/^\/santri\/([^/]+)\/face$/);
  if (method === 'PATCH' && santriFaceMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const targetId = decodeURIComponent(santriFaceMatch[1]);
    const target = store.santri.find((s) => s.id === targetId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    if (
      !isTrueSuperadminAccount(user) &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      (user.komplek === 'Putra' || user.komplek === 'Putri') &&
      target.jenisKelamin !== user.komplek
    ) {
      throw new BackendHttpError(
        `Akses ditolak. Akun pengurus hanya berwenang pada komplek santri ${user.komplek}.`,
        403
      );
    }

    const rawDesc = body.faceDescriptor;
    const rawThumb = body.faceThumbnail;
    if (!isValidFaceDescriptor(rawDesc) || !isValidFaceThumbnail(rawThumb)) {
      throw new BackendHttpError(
        'Data deskriptor wajah atau thumbnail tidak valid. Ulangi perekaman kamera.',
        400
      );
    }

    const snapshotFace = captureCollectionSnapshot(store, ['santri', 'auditLogs']);
    const normalizedDesc = l2NormalizeFaceDescriptor(rawDesc);
    target.faceEnrolled = true;
    target.faceSamples = appendSantriFaceSample(
      target.faceSamples,
      target.faceDescriptor,
      normalizedDesc
    );
    target.faceDescriptor = normalizedDesc;
    target.faceThumbnail = rawThumb.trim();
    target.faceEnrolledAt = new Date().toISOString();

    addAuditLog(store, {
      aksi: 'DAFTAR_WAJAH_SANTRI_GERBANG',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: 'Petugas gerbang mendaftarkan/memperbarui profil wajah santri.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'auditLogs'],
      snapshotFace,
      'Menyimpan data wajah gerbang'
    );
    return { ok: true, data: target } as T;
  }

  if (method === 'DELETE' && santriFaceMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const targetId = decodeURIComponent(santriFaceMatch[1]);
    const target = store.santri.find((s) => s.id === targetId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    if (
      !isTrueSuperadminAccount(user) &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      (user.komplek === 'Putra' || user.komplek === 'Putri') &&
      target.jenisKelamin !== user.komplek
    ) {
      throw new BackendHttpError(
        `Akses ditolak. Akun pengurus hanya berwenang pada komplek santri ${user.komplek}.`,
        403
      );
    }

    const snapshotFaceDel = captureCollectionSnapshot(store, ['santri', 'auditLogs']);
    target.faceEnrolled = false;
    delete target.faceDescriptor;
    delete target.faceSamples;
    delete target.faceThumbnail;
    delete target.faceEnrolledAt;

    addAuditLog(store, {
      aksi: 'HAPUS_WAJAH_SANTRI_GERBANG',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: 'Petugas gerbang menghapus profil wajah santri.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['santri', 'auditLogs'],
      snapshotFaceDel,
      'Menghapus data wajah gerbang'
    );
    return { ok: true, data: target } as T;
  }

  const santriPatchMatch = route.match(/^\/santri\/([^/]+)$/);
  if (method === 'PATCH' && santriPatchMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const isSuperAdmin = isTrueSuperadminAccount(user);
    if (
      !isSuperAdmin &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      !hasPengurusCapability(user, 'psb_admin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Perubahan data induk santri hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['santri', 'users', 'daerahAsrama', 'kamarAsrama', 'kelas'],
        true
      );
    }
    const targetId = decodeURIComponent(santriPatchMatch[1]);
    const target = store.santri.find((s) => s.id === targetId);
    if (!target) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    if (
      !isSuperAdmin &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      (user.komplek === 'Putra' || user.komplek === 'Putri')
    ) {
      if (target.jenisKelamin !== user.komplek) {
        throw new BackendHttpError(
          `Akses ditolak. Akun pengurus hanya berwenang mengubah data santri komplek ${user.komplek}.`,
          403
        );
      }
      if (
        (body.jenisKelamin === 'Putra' || body.jenisKelamin === 'Putri') &&
        body.jenisKelamin !== user.komplek
      ) {
        throw new BackendHttpError(
          `Akses ditolak. Akun pengurus komplek ${user.komplek} tidak dapat mengubah jenis kelamin santri ke ${body.jenisKelamin}.`,
          403
        );
      }
    }

    const snapshotPatch = captureCollectionSnapshot(store, ['santri', 'users', 'auditLogs']);
    const prevNis = target.nis;

    if (typeof body.nis === 'string') {
      const nextNis = cleanStr(body.nis, 30);
      if (!nextNis) {
        throw new BackendHttpError('NIS santri tidak boleh kosong.', 400);
      }
      if (normalizeTextKey(nextNis) !== normalizeTextKey(target.nis)) {
        if (!isSuperAdmin) {
          throw new BackendHttpError(
            'Akses ditolak: Perubahan NIS hanya dapat dilakukan oleh Superadmin / Admin.',
            403
          );
        }
        const duplicateNis = store.santri.some(
          (s) => s.id !== target.id && normalizeTextKey(s.nis) === normalizeTextKey(nextNis)
        );
        if (duplicateNis) {
          throw new BackendHttpError(
            `NIS ${nextNis} sudah digunakan santri lain. Gunakan NIS yang unik.`,
            409
          );
        }
        target.nis = nextNis;
      }
    }

    if (typeof body.nama === 'string' && body.nama.trim()) {
      target.nama = cleanStr(body.nama, 120);
    }
    if (body.jenisKelamin === 'Putra' || body.jenisKelamin === 'Putri') {
      target.jenisKelamin = body.jenisKelamin;
    }
    if (
      body.status &&
      (body.status === 'aktif' ||
        body.status === 'cuti' ||
        body.status === 'alumni' ||
        body.status === 'pendaftar_baru')
    ) {
      target.status = body.status;
    }
    if (typeof body.jenjang === 'string' && body.jenjang.trim()) {
      target.jenjang = cleanStr(body.jenjang, 60);
    }
    if (typeof body.angkatan === 'string') {
      const nextAngkatan = cleanStr(body.angkatan, 30);
      target.angkatan = nextAngkatan || undefined;
      if (nextAngkatan) {
        const tahunParsed = Number.parseInt(nextAngkatan.slice(0, 4), 10);
        if (Number.isFinite(tahunParsed) && tahunParsed > 1400) {
          target.tahunMasuk = tahunParsed;
        }
      }
    }
    if (body.statusMasuk === 'BARU' || body.statusMasuk === 'PINDAHAN') {
      target.statusMasuk = body.statusMasuk;
    }
    if (typeof body.tempatLahir === 'string') {
      target.tempatLahir = cleanStr(body.tempatLahir, 80);
    }
    if (typeof body.tanggalLahir === 'string') {
      target.tanggalLahir = cleanStr(body.tanggalLahir, 20);
    }
    if (typeof body.nik === 'string') {
      target.nik = cleanStr(body.nik, 30);
    }
    if (typeof body.noKk === 'string') {
      target.noKk = cleanStr(body.noKk, 30);
    }
    if (typeof body.provinsi === 'string') {
      target.provinsi = cleanStr(body.provinsi, 80);
    }
    if (typeof body.kabupaten === 'string') {
      target.kabupaten = cleanStr(body.kabupaten, 80);
    }
    if (typeof body.kecamatan === 'string') {
      target.kecamatan = cleanStr(body.kecamatan, 80);
    }
    if (typeof body.desa === 'string') {
      target.desa = cleanStr(body.desa, 80);
    }
    if (typeof body.jalan === 'string') {
      target.jalan = cleanStr(body.jalan, 160);
    }
    if (typeof body.namaAyah === 'string') {
      target.namaAyah = cleanStr(body.namaAyah, 120);
    }
    if (typeof body.namaIbu === 'string') {
      target.namaIbu = cleanStr(body.namaIbu, 120);
    }
    if (typeof body.namaWali === 'string' && body.namaWali.trim()) {
      target.namaWali = cleanStr(body.namaWali, 120);
    }
    if (typeof body.kontakWali === 'string') {
      target.kontakWali = cleanStr(body.kontakWali, 50) || '-';
    }
    if (typeof body.kotaAsal === 'string' && body.kotaAsal.trim()) {
      target.kotaAsal = cleanStr(body.kotaAsal, 80);
    } else if (typeof body.kabupaten === 'string' || typeof body.provinsi === 'string') {
      target.kotaAsal = target.kabupaten || target.provinsi || target.kotaAsal || 'Indonesia';
    }
    if (body.fotoUrl === '' || body.fotoUrl === null) {
      target.fotoUrl = undefined;
    } else if (typeof body.fotoUrl === 'string' && body.fotoUrl.trim()) {
      const candidateFoto = body.fotoUrl.trim();
      if (!isAllowedFotoUrl(candidateFoto)) {
        throw new BackendHttpError('Format URL atau gambar pas foto santri tidak valid.', 400);
      }
      target.fotoUrl = candidateFoto;
    }
    if (typeof body.qrCodeToken === 'string' && body.qrCodeToken.trim()) {
      const nextQr = cleanStr(body.qrCodeToken, 80);
      const duplicateQr = store.santri.some(
        (s) => s.id !== target.id && normalizeTextKey(s.qrCodeToken) === normalizeTextKey(nextQr)
      );
      if (duplicateQr) {
        throw new BackendHttpError('Token QR Kartu tersebut sudah dipakai santri lain.', 409);
      }
      target.qrCodeToken = nextQr;
    }

    if (typeof body.kelasId === 'string' && body.kelasId.trim()) {
      const kelasObj = store.kelas.find(
        (k) => normalizeRefId(k.id) === normalizeRefId(body.kelasId)
      );
      if (!kelasObj) {
        throw new BackendHttpError('Kelas / Halaqah tujuan tidak ditemukan.', 404);
      }
      target.kelasId = kelasObj.id;
      target.namaKelas = kelasObj.namaKelas;
    }

    if (typeof body.kamarId === 'string' && body.kamarId.trim()) {
      const kamarObj = store.kamarAsrama.find(
        (k) => normalizeRefId(k.id) === normalizeRefId(body.kamarId)
      );
      if (!kamarObj) {
        throw new BackendHttpError('Kamar asrama tujuan tidak ditemukan.', 404);
      }
      const daerahObj = store.daerahAsrama.find((d) =>
        kamarBelongsToDaerah(kamarObj, d, store.daerahAsrama)
      );
      target.kamarId = kamarObj.id;
      target.kamar = kamarObj.namaKamar;
      target.daerahId = daerahObj?.id ?? normalizeRefId(kamarObj.daerahId);
      target.asrama = daerahObj?.namaDaerah ?? kamarObj.namaDaerah;
    } else if (typeof body.daerahId === 'string' && body.daerahId.trim()) {
      const daerahObj = store.daerahAsrama.find(
        (d) => normalizeRefId(d.id) === normalizeRefId(body.daerahId)
      );
      if (!daerahObj) {
        throw new BackendHttpError('Daerah / Asrama tujuan tidak ditemukan.', 404);
      }
      target.daerahId = daerahObj.id;
      target.asrama = daerahObj.namaDaerah;
      if (typeof body.kamar === 'string' && body.kamar.trim()) {
        target.kamar = cleanStr(body.kamar, 40);
      }
    } else {
      if (typeof body.asrama === 'string' && body.asrama.trim()) {
        target.asrama = cleanStr(body.asrama, 80);
      }
      if (typeof body.kamar === 'string' && body.kamar.trim()) {
        target.kamar = cleanStr(body.kamar, 40);
      }
    }

    const dirtyKeys = ['santri'];
    const linkedUser = store.users.find(
      (u) =>
        u.role === 'santri' &&
        (u.santriId === target.id ||
          normalizeTextKey(u.kodeIdentitas) === normalizeTextKey(prevNis))
    );
    if (linkedUser) {
      linkedUser.nama = target.nama;
      linkedUser.kodeIdentitas = target.nis;
      if (linkedUser.username === `santri.${prevNis}`) {
        linkedUser.username = `santri.${target.nis}`;
      }
      linkedUser.jabatan = `Santri ${target.jenjang}`;
      linkedUser.unit = `${target.asrama} · Kamar ${target.kamar}`;
      dirtyKeys.push('users');
    }

    addAuditLog(store, {
      aksi: 'UBAH_DATA_SANTRI',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.nama} (NIS ${target.nis})`,
      detail: `Memperbarui profil santri (${target.asrama} · Kamar ${target.kamar} · ${target.namaKelas || target.jenjang} · Status ${target.status}).`,
      status: 'berhasil',
    });
    dirtyKeys.push('auditLogs');

    await persistOrThrow(store, dirtyKeys, snapshotPatch, 'Memperbarui data santri');
    return { data: target } as T;
  }

  const executeDeleteSantriIds = async (
    rawIds: string[],
    mode: 'single' | 'bulk'
  ): Promise<{ ok: true; deletedCount: number; deletedIds: string[] }> => {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (
      !isTrueSuperadminAccount(user) &&
      !userHasRole(user, 'dewan_pengasuh') &&
      userHasRole(user, 'pengurus') &&
      !hasPengurusCapability(user, 'psb_admin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Penghapusan data santri hanya dapat dilakukan oleh Bidang Kesekretariatan & PSB.',
        403
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['santri', 'users'], true);
    }

    const uniqueIds = Array.from(
      new Set(
        rawIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter(Boolean)
      )
    ).slice(0, 500);

    if (uniqueIds.length === 0) {
      throw new BackendHttpError('Pilih minimal 1 data santri untuk dihapus.', 400);
    }

    const idSet = new Set(uniqueIds);
    const matchedSantri = store.santri.filter((s) => idSet.has(s.id));
    if (matchedSantri.length === 0) {
      throw new BackendHttpError('Data santri yang dipilih tidak ditemukan.', 404);
    }

    const matchedIds = new Set(matchedSantri.map((s) => s.id));
    const matchedNisKeys = new Set(matchedSantri.map((s) => normalizeTextKey(s.nis)));
    const snapshotDel = captureCollectionSnapshot(store, ['santri', 'users', 'auditLogs']);

    store.santri = store.santri.filter((s) => !matchedIds.has(s.id));

    const dirtyKeys = ['santri', 'auditLogs'];
    const removedUserIds: string[] = [];
    let usersModified = false;

    store.users = store.users.filter((u) => {
      if (
        u.role === 'santri' &&
        ((u.santriId && matchedIds.has(u.santriId)) ||
          matchedNisKeys.has(normalizeTextKey(u.kodeIdentitas)))
      ) {
        removedUserIds.push(u.id);
        usersModified = true;
        return false;
      }
      return true;
    });

    for (const u of store.users) {
      if (Array.isArray(u.anakIds) && u.anakIds.some((id) => matchedIds.has(id))) {
        u.anakIds = u.anakIds.filter((id) => !matchedIds.has(id));
        usersModified = true;
      }
      if (Array.isArray(u.linkedSantriIds) && u.linkedSantriIds.some((id) => matchedIds.has(id))) {
        u.linkedSantriIds = u.linkedSantriIds.filter((id) => !matchedIds.has(id));
        usersModified = true;
      }
      if (u.santriId && matchedIds.has(u.santriId)) {
        u.santriId = undefined;
        usersModified = true;
      }
    }

    if (usersModified) {
      dirtyKeys.push('users');
    }

    const previewNames = matchedSantri
      .slice(0, 5)
      .map((s) => `${s.nama} (NIS ${s.nis})`)
      .join(', ');
    const moreSuffix =
      matchedSantri.length > 5 ? ` dan ${matchedSantri.length - 5} santri lainnya` : '';

    addAuditLog(store, {
      aksi: mode === 'bulk' ? 'HAPUS_MASSAL_SANTRI' : 'HAPUS_SANTRI',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target:
        mode === 'single'
          ? `${matchedSantri[0].nama} (NIS ${matchedSantri[0].nis})`
          : `${matchedSantri.length} Santri Terpilih`,
      detail: `Menghapus permanen ${matchedSantri.length} data santri: ${previewNames}${moreSuffix}.`,
      status: 'peringatan',
    });

    await persistOrThrow(
      store,
      dirtyKeys,
      snapshotDel,
      mode === 'bulk' ? 'Menghapus massal data santri' : 'Menghapus data santri'
    );

    removedUserIds.forEach((uid) => revokeAllUserSessions(uid));

    return {
      ok: true,
      deletedCount: matchedSantri.length,
      deletedIds: matchedSantri.map((s) => s.id),
    };
  };

  if (method === 'POST' && route === '/santri/bulk-delete') {
    const rawIds = Array.isArray(body.ids) ? (body.ids as string[]) : [];
    const result = await executeDeleteSantriIds(rawIds, 'bulk');
    return result as T;
  }

  const santriDeleteMatch = route.match(/^\/santri\/([^/]+)$/);
  if (method === 'DELETE' && santriDeleteMatch) {
    const targetId = decodeURIComponent(santriDeleteMatch[1]);
    const result = await executeDeleteSantriIds([targetId], 'single');
    return result as T;
  }

  // -------------------------------------------------------------------------
  // PENGUMUMAN, TICKER CONFIG & KEBIJAKAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/pengumuman') {
    const nowMs = Date.now();
    const expiredRemoved = store.pengumuman.filter((p) => {
      if (!p?.expiresAt || typeof p.expiresAt !== 'string') return false;
      const expMs = new Date(p.expiresAt).getTime();
      return !Number.isNaN(expMs) && expMs <= nowMs;
    });
    if (expiredRemoved.length > 0) {
      store.pengumuman = store.pengumuman.filter((p) => {
        if (!p?.expiresAt || typeof p.expiresAt !== 'string') return true;
        const expMs = new Date(p.expiresAt).getTime();
        return Number.isNaN(expMs) || expMs > nowMs;
      });
      await persistChanges(store, ['pengumuman']);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'pengumuman' } })
        );
      }
    }

    const userRoles = getUserRoles(user);
    const validPortalRoles: UserRole[] = [
      'superadmin',
      'dewan_pengasuh',
      'pengurus',
      'asatidz',
      'santri',
      'wali_santri',
    ];
    const requestedPortalRoleRaw = normalizeRoleAlias(cleanStr(query.get('portalRole'), 30));
    const userPrimaryRole: UserRole = normalizeRoleAlias(user.role) ?? 'santri';
    const isRealSuperadmin =
      isTrueSuperadminAccount(user) ||
      normalizeRoleAlias(user.role) === 'superadmin' ||
      normalizeRoleAlias(user.authenticatedRole) === 'superadmin' ||
      userRoles.includes('superadmin');
    const effectiveRole: UserRole = requestedPortalRoleRaw
      ? isRealSuperadmin || userRoles.includes(requestedPortalRoleRaw)
        ? requestedPortalRoleRaw
        : userPrimaryRole
      : userPrimaryRole;
    // Mode/akun superadmin WAJIB melihat semua pengumuman aktif tanpa terfilter audiens.
    const bypassAudienceFilter = isRealSuperadmin;
    const legacyActiveWindowMs = 30 * 24 * 60 * 60 * 1000;

    // Optional server-side filters (only narrow results inside effectiveRole scope)
    const audienceFilter = cleanStr(query.get('audience'), 30);
    const ttlFilter = cleanStr(query.get('ttl'), 10);
    const statusFilter = cleanStr(query.get('status'), 24);

    // Optional user creation timestamp cutoff (if present on user record)
    const storedUser = store.users.find((u) => u.id === user.id) as
      | (StoredUserRecord & { createdAt?: string })
      | undefined;
    const accountCreatedMs =
      !bypassAudienceFilter &&
      typeof storedUser?.createdAt === 'string' &&
      storedUser.createdAt.trim()
        ? new Date(storedUser.createdAt).getTime()
        : NaN;

    const list = store.pengumuman.filter((p) => {
      if (!p) return false;

      // Resolve & normalize targetRoles once for both isolation and audience query filter
      let targetsAll = false;
      let resolvedTargetList: UserRole[] = [];
      const resolveArr = (arr: unknown[]) => {
        if (arr.length === 0 || arr.some((r) => isAllAudienceToken(r))) {
          targetsAll = true;
          return;
        }
        const deduped: UserRole[] = [];
        for (const r of arr) {
          const norm = normalizeRoleAlias(r);
          if (norm && !deduped.includes(norm)) {
            deduped.push(norm);
          }
        }
        resolvedTargetList = deduped;
      };
      if (Array.isArray(p.targetRoles) && p.targetRoles.length > 0) {
        resolveArr(p.targetRoles);
      } else if (!p.targetPeran || isAllAudienceToken(p.targetPeran)) {
        targetsAll = true;
      } else if (Array.isArray(p.targetPeran)) {
        resolveArr(p.targetPeran);
      } else if (typeof p.targetPeran === 'string') {
        const norm = normalizeRoleAlias(p.targetPeran);
        resolvedTargetList = norm ? [norm] : [];
      }

      if (!bypassAudienceFilter) {
        const allowedByAudience = targetsAll || resolvedTargetList.includes(effectiveRole);
        if (!allowedByAudience) return false;

        const isPinnedForGeneral = p.pinned === true && targetsAll;
        if (!isPinnedForGeneral) {
          const pubRaw = p.createdAt || p.tanggalPublikasi;
          const pubNormalized =
            typeof pubRaw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pubRaw.trim())
              ? `${pubRaw.trim()}T00:00:00`
              : pubRaw;
          const pubMs = pubNormalized ? new Date(pubNormalized).getTime() : NaN;
          if (!p.expiresAt && !Number.isNaN(pubMs) && nowMs - pubMs > legacyActiveWindowMs) {
            return false;
          }
          if (Number.isFinite(accountCreatedMs) && !Number.isNaN(pubMs) && pubMs < accountCreatedMs) {
            return false;
          }
        }
      }

      if (audienceFilter && audienceFilter !== 'all') {
        if (isAllAudienceToken(audienceFilter)) {
          if (!targetsAll) return false;
        } else {
          const normAudience = normalizeRoleAlias(audienceFilter);
          if (normAudience) {
            if (!targetsAll && !resolvedTargetList.includes(normAudience)) {
              return false;
            }
          }
        }
      }

      if (ttlFilter && ttlFilter !== 'all' && ['24h', '3d', '7d'].includes(ttlFilter)) {
        if ((p.ttlOption ?? '7d') !== ttlFilter) return false;
      }

      if (statusFilter && statusFilter !== 'all' && statusFilter !== 'aktif') {
        if (statusFilter === 'penting' && p.prioritas !== 'penting') return false;
        if (statusFilter === 'tersemat' && p.pinned !== true) return false;
        if (statusFilter === 'ticker' && p.showInTicker !== true) return false;
        if (statusFilter === 'segera_berakhir') {
          if (!p.expiresAt) return false;
          const expMs = new Date(p.expiresAt).getTime();
          if (Number.isNaN(expMs) || expMs <= nowMs || expMs - nowMs > 24 * 60 * 60 * 1000) {
            return false;
          }
        }
      }

      return true;
    });
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/pengumuman') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const judul = cleanStr(body.judul, 140);
    const isi = cleanStr(body.isi, 800);
    const kategoriRaw = cleanStr(body.kategori, 30);
    const prioritas = body.prioritas === 'penting' ? 'penting' : 'normal';
    const targetRaw = body.targetRoles ?? body.targetPeran;

    if (!judul || !isi) {
      throw new BackendHttpError('Judul dan isi pengumuman wajib diisi.', 400);
    }

    const ttlDurationMap: Record<'24h' | '3d' | '7d', number> = {
      '24h': 24 * 60 * 60 * 1000,
      '3d': 3 * 24 * 60 * 60 * 1000,
      '7d': 7 * 24 * 60 * 60 * 1000,
    };
    const requestedTtl = cleanStr(body.ttlOption, 10);
    const ttlOption: '24h' | '3d' | '7d' =
      requestedTtl === '24h' || requestedTtl === '3d' || requestedTtl === '7d'
        ? requestedTtl
        : '7d';
    const createdAtMs = Date.now();
    const nowIso = new Date(createdAtMs).toISOString();
    const expiresAt = new Date(createdAtMs + ttlDurationMap[ttlOption]).toISOString();

    const validKat: PengumumanRecord['kategori'][] = [
      'Akademik',
      'Keamanan',
      'Keuangan',
      'Kegiatan',
      'Kebijakan',
    ];
    const kategori = validKat.includes(kategoriRaw as PengumumanRecord['kategori'])
      ? (kategoriRaw as PengumumanRecord['kategori'])
      : 'Kegiatan';

    const validRoles: UserRole[] = [
      'dewan_pengasuh',
      'wali_santri',
      'santri',
      'pengurus',
      'asatidz',
    ];
    const targetRawArr = Array.isArray(targetRaw)
      ? targetRaw
      : typeof targetRaw === 'string' && targetRaw.trim()
      ? [targetRaw.trim()]
      : [];
    const requestsAll =
      targetRawArr.length === 0 || targetRawArr.some((r) => isAllAudienceToken(r));
    const filteredTargets: UserRole[] = [];
    if (!requestsAll) {
      for (const r of targetRawArr) {
        const norm = normalizeRoleAlias(r);
        if (norm && norm !== 'superadmin' && !filteredTargets.includes(norm)) {
          filteredTargets.push(norm);
        }
      }
    }
    const targetPeran: PengumumanRecord['targetPeran'] =
      filteredTargets.length > 0 ? filteredTargets : 'semua';
    const targetRoles: PengumumanTargetRole[] =
      filteredTargets.length > 0 ? filteredTargets : ['ALL'];

    const snapshotPengumuman = captureCollectionSnapshot(store, ['pengumuman']);
    const record: PengumumanRecord = {
      id: genId('pgm'),
      judul,
      isi,
      kategori,
      targetPeran,
      targetRoles,
      penulisId: user.id,
      penulis: user.nama,
      jabatanPenulis: user.jabatan,
      tanggalPublikasi: nowIso.slice(0, 10),
      createdAt: nowIso,
      ttlOption,
      expiresAt,
      pinned: body.pinned === true,
      prioritas,
      showInTicker: body.showInTicker === true,
    };

    store.pengumuman.unshift(record);
    await persistOrThrow(store, ['pengumuman'], snapshotPengumuman, 'Menyimpan pengumuman');
    fireAndForgetPushNotification({
      title: `Pengumuman Pondok: ${record.judul}`,
      body: record.isi,
      targetRoles,
      tag: `alhikam-pengumuman-${record.id}`,
      dedupKey: `pengumuman-${record.id}`,
    });
    return { data: record } as T;
  }

  const pengumumanIdMatch = route.match(/^\/pengumuman\/([^/]+)$/);
  if (method === 'PATCH' && pengumumanIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const id = decodeURIComponent(pengumumanIdMatch[1]);
    const target = store.pengumuman.find((p) => p.id === id);
    if (!target) {
      throw new BackendHttpError('Data pengumuman tidak ditemukan.', 404);
    }

    const snapshotPengumuman = captureCollectionSnapshot(store, ['pengumuman']);
    if (typeof body.judul === 'string' && body.judul.trim()) {
      target.judul = cleanStr(body.judul, 140);
    }
    if (typeof body.isi === 'string' && body.isi.trim()) {
      target.isi = cleanStr(body.isi, 800);
    }
    if (typeof body.kategori === 'string') {
      const validKat: PengumumanRecord['kategori'][] = [
        'Akademik',
        'Keamanan',
        'Keuangan',
        'Kegiatan',
        'Kebijakan',
      ];
      if (validKat.includes(body.kategori as PengumumanRecord['kategori'])) {
        target.kategori = body.kategori as PengumumanRecord['kategori'];
      }
    }
    if (body.prioritas === 'penting' || body.prioritas === 'normal') {
      target.prioritas = body.prioritas;
    }
    if (typeof body.showInTicker === 'boolean') {
      target.showInTicker = body.showInTicker;
    }
    if (typeof body.pinned === 'boolean') {
      target.pinned = body.pinned;
    }
    if (body.ttlOption !== undefined) {
      const ttlDurationMap: Record<'24h' | '3d' | '7d', number> = {
        '24h': 24 * 60 * 60 * 1000,
        '3d': 3 * 24 * 60 * 60 * 1000,
        '7d': 7 * 24 * 60 * 60 * 1000,
      };
      const nextTtl = cleanStr(body.ttlOption, 10);
      if (nextTtl !== '24h' && nextTtl !== '3d' && nextTtl !== '7d') {
        throw new BackendHttpError('Pilihan durasi kedaluwarsa harus 24 Jam, 3 Hari, atau 1 Minggu.', 400);
      }
      target.ttlOption = nextTtl;
      target.expiresAt = new Date(Date.now() + ttlDurationMap[nextTtl]).toISOString();
    } else if (body.expiresAt !== undefined && body.expiresAt !== null && body.expiresAt !== '') {
      const expStr = cleanStr(body.expiresAt, 50);
      const expMs = new Date(expStr).getTime();
      if (Number.isNaN(expMs)) {
        throw new BackendHttpError('Tanggal/waktu kedaluwarsa tidak valid.', 400);
      }
      target.expiresAt = new Date(expMs).toISOString();
    }
    if (body.targetRoles !== undefined || body.targetPeran !== undefined) {
      const targetRaw = body.targetRoles ?? body.targetPeran;
      const targetRawArr = Array.isArray(targetRaw)
        ? targetRaw
        : typeof targetRaw === 'string' && targetRaw.trim()
        ? [targetRaw.trim()]
        : [];
      const requestsAll =
        targetRawArr.length === 0 || targetRawArr.some((r) => isAllAudienceToken(r));
      const filteredTargets: UserRole[] = [];
      if (!requestsAll) {
        for (const r of targetRawArr) {
          const norm = normalizeRoleAlias(r);
          if (norm && norm !== 'superadmin' && !filteredTargets.includes(norm)) {
            filteredTargets.push(norm);
          }
        }
      }
      target.targetPeran = filteredTargets.length > 0 ? filteredTargets : 'semua';
      target.targetRoles = filteredTargets.length > 0 ? filteredTargets : ['ALL'];
    }

    await persistOrThrow(store, ['pengumuman'], snapshotPengumuman, 'Memperbarui pengumuman');
    return { data: target } as T;
  }

  if (method === 'DELETE' && pengumumanIdMatch) {
    requireRole(user, ['superadmin']);
    if (!isTrueSuperadminAccount(user)) {
      throw new BackendHttpError(
        'Hanya Superadmin yang dapat menghapus pengumuman secara permanen.',
        403
      );
    }
    const id = decodeURIComponent(pengumumanIdMatch[1]);
    const idx = store.pengumuman.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data pengumuman tidak ditemukan.', 404);
    }

    const snapshotPengumuman = captureCollectionSnapshot(store, ['pengumuman']);
    store.pengumuman.splice(idx, 1);
    await persistOrThrow(store, ['pengumuman'], snapshotPengumuman, 'Menghapus pengumuman');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'pengumuman' } })
      );
    }
    return { deletedId: id } as T;
  }

  if (method === 'GET' && route === '/ticker-config') {
    const normalized = normalizeTickerConfig(store.tickerConfig);
    store.tickerConfig = normalized;
    return { data: normalized } as T;
  }

  if (method === 'PUT' && route === '/ticker-config') {
    requireRole(user, ['dewan_pengasuh', 'superadmin']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tickerConfig'], true);
    }
    const snapshotTicker = captureCollectionSnapshot(store, ['tickerConfig', 'auditLogs']);
    const current = normalizeTickerConfig(store.tickerConfig);

    const textColor = resolveTickerColor(body.textColor, current.textColor);
    const fontStyle = VALID_TICKER_FONTS.includes(body.fontStyle as TickerFontStyle)
      ? (body.fontStyle as TickerFontStyle)
      : current.fontStyle;
    const speed = VALID_TICKER_SPEEDS.includes(body.speed as TickerSpeed)
      ? (body.speed as TickerSpeed)
      : current.speed;

    const nowIso = getJakartaNowIso();
    const rawItems = Array.isArray(body.customItems) ? body.customItems : current.customItems;
    const customItems: TickerCustomItem[] = rawItems
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx) => {
        const text = cleanStr(item.text, 260);
        return {
          id: cleanStr(item.id, 60) || genId(`tck${idx}`),
          text,
          active: item.active !== false,
          createdAt: cleanStr(item.createdAt, 40) || nowIso,
          updatedBy: user.nama,
        };
      })
      .filter((item) => item.text.length > 0)
      .slice(0, 40);

    const nextConfig: TickerConfig = {
      customItems,
      textColor,
      fontStyle,
      speed,
      updatedAt: nowIso,
      updatedBy: user.nama,
    };

    store.tickerConfig = nextConfig;
    addAuditLog(store, {
      aksi: 'UBAH_TICKER_CONFIG',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: 'Teks Berjalan & Mutiara Hikmah',
      detail: `Memperbarui ${customItems.filter((i) => i.active).length} teks aktif, warna ${textColor}, gaya ${fontStyle}, kecepatan ${speed}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['tickerConfig', 'auditLogs'],
      snapshotTicker,
      'Menyimpan konfigurasi teks berjalan'
    );
    return { data: nextConfig } as T;
  }

  if (method === 'GET' && route === '/kebijakan') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'asatidz']);
    return { data: store.kebijakan } as T;
  }

  if (method === 'POST' && route === '/kebijakan') {
    requireRole(user, ['dewan_pengasuh']);
    const judul = cleanStr(body.judul, 160);
    const bidangRaw = cleanStr(body.bidang, 50);
    const ringkasan = cleanStr(body.ringkasan, 600);
    const statusRaw = cleanStr(body.status, 30);

    if (!judul || !ringkasan) {
      throw new BackendHttpError('Judul dan ringkasan kebijakan wajib diisi.', 400);
    }

    const validBidang: KebijakanRecord['bidang'][] = [
      'Pendidikan',
      'Keamanan & Perizinan',
      'Keuangan',
      'Kesantrian',
    ];
    const bidang = validBidang.includes(bidangRaw as KebijakanRecord['bidang'])
      ? (bidangRaw as KebijakanRecord['bidang'])
      : 'Kesantrian';

    const status: KebijakanRecord['status'] =
      statusRaw === 'dalam_tinjauan' || statusRaw === 'arsip' ? statusRaw : 'berlaku';

    const snapshotKebijakan = captureCollectionSnapshot(store, ['kebijakan']);
    const record: KebijakanRecord = {
      id: genId('kbj'),
      nomorSurat: `SK-DP/AHK/${String(store.kebijakan.length + 20).padStart(3, '0')}/2026`,
      judul,
      bidang,
      ringkasan,
      status,
      tanggalEfektif: new Date().toISOString().slice(0, 10),
      disahkanOleh: user.nama,
    };

    store.kebijakan.unshift(record);
    await persistOrThrow(store, ['kebijakan'], snapshotKebijakan, 'Menyimpan kebijakan');
    return { data: record } as T;
  }

  const kebijakanPatchMatch = route.match(/^\/kebijakan\/([^/]+)$/);
  if (method === 'PATCH' && kebijakanPatchMatch) {
    requireRole(user, ['dewan_pengasuh']);
    const id = decodeURIComponent(kebijakanPatchMatch[1]);
    const target = store.kebijakan.find((k) => k.id === id);
    if (!target) {
      throw new BackendHttpError('Kebijakan tidak ditemukan.', 404);
    }
    const status = cleanStr(body.status, 30);
    if (!['berlaku', 'dalam_tinjauan', 'arsip'].includes(status)) {
      throw new BackendHttpError('Status kebijakan tidak valid.', 400);
    }
    const snapshotKebijakanPatch = captureCollectionSnapshot(store, ['kebijakan']);
    target.status = status as KebijakanRecord['status'];
    await persistOrThrow(
      store,
      ['kebijakan'],
      snapshotKebijakanPatch,
      'Memperbarui status kebijakan'
    );
    return { data: target } as T;
  }

  // -------------------------------------------------------------------------
  // KEDISIPLINAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/kedisiplinan') {
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.kedisiplinan.filter((d) => scopedIds.includes(d.santriId))
      : store.kedisiplinan;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/kedisiplinan') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !userHasRole(user, 'asatidz') &&
      !hasPengurusCapability(user, 'poin_disiplin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Pencatatan poin kedisiplinan hanya untuk divisi Keamanan & Gerbang atau Kesantrian & Asrama.',
        403
      );
    }
    const santriId = normalizeRefId(cleanStr(body.santriId, 60));
    const jenis = body.jenis === 'apresiasi' ? 'apresiasi' : 'pelanggaran';
    const kategori = cleanStr(body.kategori, 80);
    const poinRaw = Math.abs(Number(body.poin) || 5);
    const keterangan = cleanStr(body.keterangan, 240);

    const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
    if (!santri || !kategori || !keterangan) {
      throw new BackendHttpError(
        'Santri, kategori, dan keterangan kedisiplinan wajib diisi.',
        400
      );
    }

    const snapshotDisiplin = captureCollectionSnapshot(store, ['kedisiplinan', 'santri']);
    const poin = jenis === 'apresiasi' ? poinRaw : -poinRaw;
    santri.poinKedisiplinan = Math.max(0, Math.min(100, santri.poinKedisiplinan + poin));

    const record: KedisiplinanRecord = {
      id: genId('dsp'),
      santriId: santri.id,
      namaSantri: santri.nama,
      tanggal: new Date().toISOString().slice(0, 10),
      jenis,
      kategori,
      poin,
      keterangan,
      petugas: user.nama,
    };

    store.kedisiplinan.unshift(record);
    await persistOrThrow(
      store,
      ['kedisiplinan', 'santri'],
      snapshotDisiplin,
      'Menyimpan catatan kedisiplinan'
    );

    const targetUserIds = store.users
      .filter(
        (u) =>
          normalizeRefId(u.santriId || '') === santri.id ||
          (u.anakIds ?? []).some((aid) => normalizeRefId(aid) === santri.id) ||
          (u.role === 'santri' &&
            Boolean(santri.nis) &&
            normalizeTextKey(u.kodeIdentitas) === normalizeTextKey(santri.nis))
      )
      .map((u) => u.id);

    fireAndForgetPushNotification({
      title:
        jenis === 'pelanggaran'
          ? `Catatan Pelanggaran Santri: ${santri.nama}`
          : `Apresiasi Kedisiplinan: ${santri.nama}`,
      body:
        jenis === 'pelanggaran'
          ? `${kategori} (${poin} poin): ${keterangan}. Poin ketertiban saat ini: ${santri.poinKedisiplinan}/100.`
          : `${kategori} (+${poin} poin): ${keterangan}. Poin ketertiban saat ini: ${santri.poinKedisiplinan}/100.`,
      targetRoles: ['wali_santri', 'santri'],
      targetSantriId: santri.id,
      targetSantriIds: [santri.id, santri.nis].filter(Boolean),
      targetUserIds,
    });

    return { data: record } as T;
  }

  // -------------------------------------------------------------------------
  // PEMANTAUAN PULANG & MODE LIBURAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/pemantauan-pulang') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'asatidz', 'wali_santri']);
    if (isD1ProxyConfigured()) {
      void flushD1PendingQueue();
      const d1Pulangan = await fetchAllPulanganD1Pages<PerizinanRecord>({
        forceRefresh: query.get('refresh') === '1',
      });
      if (d1Pulangan.ok && d1Pulangan.data.length > 0 && !d1Pulangan.hasMore) {
        store.perizinan = d1Pulangan.data;
        writeStateToLocalStorage(store);
      }
    }
    const nowMs = new Date(`${getJakartaNowIso()}+07:00`).getTime();
    const { config: modeConfig, autoDisabled } = getEvaluatedModeLiburan(store);
    if (autoDisabled) {
      await persistChanges(store, ['modeLiburan']);
    }
    const pesertaLiburanSet = new Set(modeConfig.pesertaSantriIds ?? []);
    const aktifSantri = store.santri.filter((s) => s.status === 'aktif');

    const sedangPulangSantriIds = new Set<string>();
    const izinKeluarBiasaIds = new Set<string>();
    const belumKembaliJadwalIds = new Set<string>();

    const daftar: PemantauanSantriPulangRow[] = [];

    for (const izin of store.perizinan) {
      const snt = store.santri.find((s) => s.id === izin.santriId);
      if (!snt) continue;

      const batasMs = new Date(
        izin.batasKembali.includes('+') || izin.batasKembali.endsWith('Z')
          ? izin.batasKembali
          : `${izin.batasKembali}+07:00`
      ).getTime();
      const isOverdueActive =
        izin.status === 'sedang_keluar' && !Number.isNaN(batasMs) && nowMs > batasMs;
      const overdueMinutes = isOverdueActive
        ? Math.max(1, Math.round((nowMs - batasMs) / 60000))
        : izin.keterlambatanMenit;

      let statusKepulangan: PemantauanSantriPulangRow['statusKepulangan'] = 'sudah_kembali';
      if (izin.status === 'sedang_keluar') {
        if (isOverdueActive) {
          statusKepulangan = 'belum_kembali_terlambat';
          belumKembaliJadwalIds.add(snt.id);
        }
        if (izin.jenisIzin === 'Izin Pulang' || izin.jenisIzin === 'Liburan Resmi') {
          if (!isOverdueActive) statusKepulangan = 'sedang_pulang';
          sedangPulangSantriIds.add(snt.id);
        } else {
          if (!isOverdueActive) statusKepulangan = 'izin_keluar_biasa';
          izinKeluarBiasaIds.add(snt.id);
        }
      } else if (izin.status === 'menunggu_persetujuan' || izin.status === 'disetujui') {
        statusKepulangan = 'menunggu_keberangkatan';
      } else {
        statusKepulangan = 'sudah_kembali';
      }

      daftar.push({
        santriId: snt.id,
        nis: snt.nis,
        namaSantri: snt.nama,
        jenjang: snt.jenjang,
        namaKelas: snt.namaKelas,
        asrama: snt.asrama,
        kodeIzin: izin.kodeIzin,
        jenisIzin: izin.jenisIzin,
        waktuKeluar: izin.waktuKeluarAktual ?? izin.waktuKeluarRencana,
        batasKembali: izin.batasKembali,
        waktuKembaliAktual: izin.waktuKembaliAktual,
        alasanPulang: izin.alasan,
        tujuan: izin.tujuan,
        disetujuiOleh: izin.disetujuiOleh,
        statusPerizinan: izin.status,
        statusKepulangan,
        keterlambatanMenit: overdueMinutes,
        ikutModeLiburan:
          modeConfig.statusEfektif === 'aktif' && pesertaLiburanSet.has(snt.id),
      });
    }

    const scopedIds = getScopedSantriIds(user);
    const visibleDaftar = scopedIds
      ? daftar.filter((row) => scopedIds.includes(row.santriId))
      : daftar;
    const outsideUnion = new Set([...sedangPulangSantriIds, ...izinKeluarBiasaIds]);
    const summary: PemantauanPulangSummary = {
      totalSantri: aktifSantri.length,
      diPesantren: Math.max(0, aktifSantri.length - outsideUnion.size),
      sedangPulang: sedangPulangSantriIds.size,
      izinKeluar: izinKeluarBiasaIds.size,
      belumKembaliSesuaiJadwal: belumKembaliJadwalIds.size,
      daftar: visibleDaftar,
    };

    return summary as T;
  }

  if (method === 'GET' && route === '/liburan/monitoring') {
    const rawTanggalEarly = cleanStr(query.get('tanggal'), 10);
    const forceRefresh = query.get('refresh') === '1';
    const sheetParam = query.get('sheet');
    const explicitSheetReconcile =
      sheetParam === '1' || (sheetParam !== '0' && forceRefresh);
    const scopedIdsEarly = getScopedSantriIds(user);
    const d1SantriFilter =
      scopedIdsEarly && scopedIdsEarly.length === 1 ? scopedIdsEarly[0] : undefined;
    const d1TanggalFilter = /^\d{4}-\d{2}-\d{2}$/.test(rawTanggalEarly)
      ? rawTanggalEarly
      : getJakartaTimePartsFromEpoch(Date.now()).date;

    const d1LaporanPromise = isD1Available()
      ? getByTanggalAndSantri(d1TanggalFilter, d1SantriFilter)
      : Promise.resolve<{
          ok: boolean;
          available: boolean;
          rows: D1LaporanLiburanRow[];
          possiblyTruncated?: boolean;
          error?: string;
        }>({
          ok: false,
          available: false,
          rows: [],
          possiblyTruncated: true,
          error: 'D1 proxy belum terkonfigurasi.',
        });

    const d1CollectionsPromise = isD1ProxyConfigured()
      ? refreshCollectionsFromSupabase(
          store,
          ['laporanKegiatanRumah', 'kegiatanRumahMaster', 'modeLiburan', 'users', 'santri'],
          false,
          forceRefresh
        )
      : Promise.resolve<{ ok: boolean; rowCount: number; error?: string; status?: number }>({
          ok: true,
          rowCount: 0,
        });

    const canUseSheetFallback = isSheetFallbackEnabled() && isSheetsLoggingEnabled();
    const earlySheetPromise =
      canUseSheetFallback && explicitSheetReconcile
        ? fetchHolidayLogsByDateFromSheets(d1TanggalFilter, { force: true })
        : null;

    const [d1Res, readRes, earlySheetRes] = await Promise.all([
      d1LaporanPromise,
      d1CollectionsPromise,
      earlySheetPromise ?? Promise.resolve(null),
    ]);

    if (isD1ProxyConfigured() && !readRes.ok) {
      console.warn(
        '[Liburan D1] Gagal memuat data laporan terbaru dari D1, menggunakan snapshot lokal:',
        readRes.error || readRes.status
      );
    }

    const buildSantriIdResolver = () => {
      const byExactId = new Map<string, string>();
      const byLowerId = new Map<string, string>();
      const byExactNis = new Map<string, string>();
      const byStrippedNis = new Map<string, string | null>();

      for (const s of store.santri) {
        const sid = String(s.id ?? '').trim();
        if (!sid) continue;
        byExactId.set(sid, sid);
        byLowerId.set(sid.toLowerCase(), sid);

        const nisRaw = typeof s.nis === 'string' ? s.nis.trim() : String(s.nis ?? '').trim();
        if (nisRaw) {
          byExactNis.set(nisRaw, sid);
          const stripped = nisRaw.replace(/^0+(?=\d)/, '');
          if (stripped) {
            if (!byStrippedNis.has(stripped)) {
              byStrippedNis.set(stripped, sid);
            } else if (byStrippedNis.get(stripped) !== sid) {
              byStrippedNis.set(stripped, null); // ambigu, jangan paksakan
            }
          }
        }
      }

      return (rawId: unknown): string => {
        const clean = String(rawId ?? '').trim();
        if (!clean) return '';
        const exact = byExactId.get(clean);
        if (exact) return exact;
        const lower = byLowerId.get(clean.toLowerCase());
        if (lower) return lower;
        if (!clean.toLowerCase().startsWith('snt-')) {
          const withPrefix = byLowerId.get(`snt-${clean.toLowerCase()}`);
          if (withPrefix) return withPrefix;
        }
        const byNis = byExactNis.get(clean);
        if (byNis) return byNis;
        const stripped = clean.replace(/^0+(?=\d)/, '');
        if (stripped) {
          const uniqueStripped = byStrippedNis.get(stripped);
          if (uniqueStripped) return uniqueStripped;
        }
        return clean;
      };
    };

    const buildKegiatanIdResolver = () => {
      const byExactId = new Map<string, string>();
      const byLowerId = new Map<string, string>();
      const byLowerNama = new Map<string, string>();
      for (const k of store.kegiatanRumahMaster) {
        const kid = String(k.id ?? '').trim();
        if (!kid) continue;
        byExactId.set(kid, kid);
        byLowerId.set(kid.toLowerCase(), kid);
        const namaLower = String(k.nama ?? '').trim().toLowerCase();
        if (namaLower && !byLowerNama.has(namaLower)) {
          byLowerNama.set(namaLower, kid);
        }
      }
      return (rawKey: unknown): string => {
        const clean = String(rawKey ?? '').trim();
        if (!clean) return '';
        return (
          byExactId.get(clean) ??
          byLowerId.get(clean.toLowerCase()) ??
          byLowerNama.get(clean.toLowerCase()) ??
          clean
        );
      };
    };

    const resolveCanonicalSantriId = buildSantriIdResolver();
    const resolveCanonicalKegiatanId = buildKegiatanIdResolver();

    const mergeD1RowsIntoStore = (rows: D1LaporanLiburanRow[]) => {
      if (rows.length === 0) return;
      const santriNameById = new Map(store.santri.map((s) => [s.id, s.nama]));
      const kegiatanNameLookup = new Map(store.kegiatanRumahMaster.map((k) => [k.id, k.nama]));
      const mergedMap = new Map<string, LaporanKegiatanRow>();
      for (const row of store.laporanKegiatanRumah) {
        const normSantriId = resolveCanonicalSantriId(row.santriId);
        const normKegiatanId = resolveCanonicalKegiatanId(row.kegiatanId);
        const normTanggal = String(row.tanggal ?? '').trim().slice(0, 10);
        const normalizedRow: LaporanKegiatanRow = {
          ...row,
          santriId: normSantriId,
          kegiatanId: normKegiatanId,
          tanggal: normTanggal,
        };
        const key = `${normSantriId}::${normTanggal}::${normKegiatanId}`;
        const existing = mergedMap.get(key);
        mergedMap.set(key, existing ? pickPreferredLaporanRow(existing, normalizedRow) : normalizedRow);
      }
      for (const d1Row of rows) {
        const normSantriId = resolveCanonicalSantriId(d1Row.santri_id);
        const normKegiatanId = resolveCanonicalKegiatanId(d1Row.item_key);
        const normTanggal = String(d1Row.tanggal ?? '').trim().slice(0, 10);
        const key = `${normSantriId}::${normTanggal}::${normKegiatanId}`;
        const prev = mergedMap.get(key);
        const d1Catatan =
          typeof d1Row.catatan === 'string' && d1Row.catatan.trim()
            ? d1Row.catatan.trim()
            : null;
        const prevCatatan =
          typeof prev?.catatan === 'string' && prev.catatan.trim()
            ? prev.catatan.trim()
            : null;
        const isUzurRow = normKegiatanId === UZUR_SENTINEL_KEGIATAN_ID;
        // Aturan mutlak: status 'sudah' tidak boleh diturunkan menjadi 'belum' oleh sumber lain
        if (
          !isUzurRow &&
          prev?.status === 'sudah' &&
          d1Row.status !== 'sudah'
        ) {
          if (!prevCatatan && d1Catatan) {
            mergedMap.set(key, { ...prev, catatan: d1Catatan });
          }
          continue;
        }
        const prevMs = prev?.waktuPengisian ? parseTimestampEpochSafe(prev.waktuPengisian) : 0;
        const d1Ms = parseTimestampEpochSafe(d1Row.updated_at);
        const d1IsNewer = !prev || (d1Ms > 0 && d1Ms >= prevMs);
        if (d1IsNewer || (d1Row.status === 'sudah' && prev?.status !== 'sudah')) {
          const preservedCatatan = isUzurRow
            ? d1Catatan ?? prevCatatan ?? null
            : prevCatatan || d1Catatan || null;
          const preservedWaktu =
            d1Row.status === 'sudah'
              ? prev?.waktuPengisian || d1Row.updated_at
              : isUzurRow && prev?.waktuPengisian
              ? prev.waktuPengisian
              : null;
          mergedMap.set(key, {
            id: prev?.id || d1Row.id,
            periodeLiburanId: prev?.periodeLiburanId || store.modeLiburan?.id || '',
            santriId: normSantriId,
            namaSantri: prev?.namaSantri || santriNameById.get(normSantriId) || '',
            tanggal: normTanggal,
            kegiatanId: normKegiatanId,
            namaKegiatan:
              prev?.namaKegiatan || kegiatanNameLookup.get(normKegiatanId) || normKegiatanId,
            status: d1Row.status,
            waktuPengisian: preservedWaktu,
            catatan: preservedCatatan,
          });
        } else if (prev && !prevCatatan && d1Catatan) {
          mergedMap.set(key, { ...prev, catatan: d1Catatan });
        }
      }
      store.laporanKegiatanRumah = Array.from(mergedMap.values());
    };

    const mergeSheetRowsIntoStore = (
      rows: NormalizedHolidaySheetRow[],
      onlyDate: string
    ) => {
      if (rows.length === 0) return;
      const santriNameById = new Map(store.santri.map((s) => [s.id, s.nama]));
      const kegiatanNameLookup = new Map(store.kegiatanRumahMaster.map((k) => [k.id, k.nama]));
      const mergedMap = new Map<string, LaporanKegiatanRow>();
      for (const row of store.laporanKegiatanRumah) {
        const normSantriId = resolveCanonicalSantriId(row.santriId);
        const normKegiatanId = resolveCanonicalKegiatanId(row.kegiatanId);
        const normTanggal = String(row.tanggal ?? '').trim().slice(0, 10);
        const normalizedRow: LaporanKegiatanRow = {
          ...row,
          santriId: normSantriId,
          kegiatanId: normKegiatanId,
          tanggal: normTanggal,
        };
        const key = `${normSantriId}::${normTanggal}::${normKegiatanId}`;
        const existing = mergedMap.get(key);
        mergedMap.set(key, existing ? pickPreferredLaporanRow(existing, normalizedRow) : normalizedRow);
      }

      for (const sRow of rows) {
        const normTanggal = String(sRow.tanggal ?? '').trim().slice(0, 10);
        if (onlyDate && normTanggal !== onlyDate) continue;
        const normSantriId = resolveCanonicalSantriId(sRow.santri_id);
        const resolvedByKey = resolveCanonicalKegiatanId(sRow.item_key);
        const normKegiatanId =
          sRow.isUzurToggle
            ? UZUR_SENTINEL_KEGIATAN_ID
            : kegiatanNameLookup.has(resolvedByKey) || !sRow.namaKegiatan
            ? resolvedByKey
            : resolveCanonicalKegiatanId(sRow.namaKegiatan);
        const key = `${normSantriId}::${normTanggal}::${normKegiatanId}`;
        const prev = mergedMap.get(key);

        if (sRow.isUzurToggle) {
          const prevMs = prev?.waktuPengisian ? parseTimestampEpochSafe(prev.waktuPengisian) : 0;
          const sheetMs = parseTimestampEpochSafe(sRow.updated_at);
          if (!prev || (sheetMs > 0 && sheetMs >= prevMs)) {
            mergedMap.set(key, {
              id: prev?.id || sRow.id,
              periodeLiburanId: prev?.periodeLiburanId || store.modeLiburan?.id || '',
              santriId: normSantriId,
              namaSantri: prev?.namaSantri || sRow.namaSantri || santriNameById.get(normSantriId) || '',
              tanggal: normTanggal,
              kegiatanId: UZUR_SENTINEL_KEGIATAN_ID,
              namaKegiatan: 'Status Berhalangan (Uzur)',
              status: 'belum',
              waktuPengisian: sRow.uzurAktif ? sRow.updated_at : null,
              catatan:
                typeof sRow.uzurAktif === 'boolean'
                  ? formatUzurDayCatatan(sRow.uzurAktif, sRow.catatan)
                  : prev?.catatan ?? null,
            });
          }
          continue;
        }

        // Aturan mutlak: status 'sudah' dari D1 ATAU Sheet selalu MENANG
        if (prev?.status === 'sudah' && sRow.status !== 'sudah') {
          continue;
        }
        const prevMs = prev?.waktuPengisian ? parseTimestampEpochSafe(prev.waktuPengisian) : 0;
        const sheetMs = parseTimestampEpochSafe(sRow.updated_at);
        const shouldReplace =
          !prev ||
          (sRow.status === 'sudah' && prev.status !== 'sudah') ||
          (sRow.status === prev.status && sheetMs > 0 && sheetMs >= prevMs);

        if (shouldReplace) {
          const prevNonEmptyNote =
            typeof prev?.catatan === 'string' && prev.catatan.trim()
              ? prev.catatan.trim()
              : null;
          const sheetNonEmptyNote =
            typeof sRow.catatan === 'string' && sRow.catatan.trim()
              ? sRow.catatan.trim()
              : null;
          const nextCatatan =
            sRow.status === 'belum' && sRow.alasan
              ? formatTidakDilaksanakanCatatan(sRow.alasan, sheetNonEmptyNote)
              : prevNonEmptyNote || sheetNonEmptyNote || null;
          mergedMap.set(key, {
            id: prev?.id || sRow.id,
            periodeLiburanId: prev?.periodeLiburanId || store.modeLiburan?.id || '',
            santriId: normSantriId,
            namaSantri: prev?.namaSantri || sRow.namaSantri || santriNameById.get(normSantriId) || '',
            tanggal: normTanggal,
            kegiatanId: normKegiatanId,
            namaKegiatan:
              prev?.namaKegiatan ||
              kegiatanNameLookup.get(normKegiatanId) ||
              sRow.namaKegiatan ||
              normKegiatanId,
            status: sRow.status,
            waktuPengisian:
              sRow.status === 'sudah' ? prev?.waktuPengisian || sRow.updated_at : null,
            catatan: nextCatatan,
          });
        }
      }
      store.laporanKegiatanRumah = Array.from(mergedMap.values());
    };

    if (d1Res.ok && d1Res.rows.length > 0) {
      mergeD1RowsIntoStore(d1Res.rows);
    }

    // Gabungkan antrean retry D1 lokal (yang belum sempat terkirim saat sinyal lemah)
    const pendingD1QueueRows = readD1RetryQueue().map((e) => e.row);
    if (pendingD1QueueRows.length > 0) {
      const filteredPendingD1 = d1SantriFilter
        ? pendingD1QueueRows.filter(
            (r) => resolveCanonicalSantriId(r.santri_id) === resolveCanonicalSantriId(d1SantriFilter)
          )
        : pendingD1QueueRows;
      if (filteredPendingD1.length > 0) {
        mergeD1RowsIntoStore(filteredPendingD1);
      }
    }

    // Picu retry background bila ada item liburan yang tertunda (tanpa memblokir UI)
    if (hasPendingLiburanWrites()) {
      void flushLiburanWriteRetryQueues({
        sendD1: isD1Available() ? upsertLaporanItem : undefined,
        sendSheet: isSheetsLoggingEnabled() ? sendHolidaySheetRetryPayload : undefined,
      });
    }

    // Pastikan antrean offline perangkat ini selalu tergabung sebelum buildLiburanLogMap
    store.laporanKegiatanRumah = mergePendingLaporanQueueIntoRows(store.laporanKegiatanRumah);
    const verifiedServerNow = await fetchVerifiedServerWibTime();
    const fallbackNow = getJakartaTimePartsFromEpoch(Date.now());
    const activeWibNow = verifiedServerNow ?? fallbackNow;
    const today = activeWibNow.date;
    const { config, autoDisabled } = getEvaluatedModeLiburan(store, today);
    if (
      autoDisabled &&
      verifiedServerNow &&
      isModeLiburanHydratedFromD1() &&
      store.modeLiburan.id !== 'lib-default'
    ) {
      await persistChanges(store, ['modeLiburan']);
    }
    const rawTanggal = cleanStr(query.get('tanggal'), 10);
    const defaultTanggal =
      today > config.tanggalBerakhir
        ? config.tanggalBerakhir
        : today < config.tanggalMulai
        ? config.tanggalMulai
        : today;
    const tanggalTerpilih = /^\d{4}-\d{2}-\d{2}$/.test(rawTanggal)
      ? rawTanggal
      : defaultTanggal;

    let activeD1Res = d1Res;
    if (isD1Available() && tanggalTerpilih !== d1TanggalFilter) {
      const extraD1Res = await getByTanggalAndSantri(tanggalTerpilih, d1SantriFilter);
      activeD1Res = extraD1Res;
      if (extraD1Res.ok && extraD1Res.rows.length > 0) {
        mergeD1RowsIntoStore(extraD1Res.rows);
      }
    }

    // Union Merge fallback Google Sheets (holiday_logs) khusus tanggal aktif
    let activeSheetRes = tanggalTerpilih === d1TanggalFilter ? earlySheetRes : null;
    const needsSheetFallback =
      canUseSheetFallback &&
      (!activeD1Res.ok ||
        activeD1Res.rows.length === 0 ||
        Boolean(activeD1Res.possiblyTruncated) ||
        explicitSheetReconcile);
    if (needsSheetFallback && !activeSheetRes) {
      activeSheetRes = await fetchHolidayLogsByDateFromSheets(tanggalTerpilih, {
        force: explicitSheetReconcile,
      });
    }
    if (activeSheetRes && activeSheetRes.rows.length > 0) {
      const filteredSheetRows = d1SantriFilter
        ? activeSheetRes.rows.filter(
            (r) => resolveCanonicalSantriId(r.santri_id) === resolveCanonicalSantriId(d1SantriFilter)
          )
        : activeSheetRes.rows;
      mergeSheetRowsIntoStore(filteredSheetRows, tanggalTerpilih);
    }

    store.laporanKegiatanRumah = mergePendingLaporanQueueIntoRows(store.laporanKegiatanRumah);

    const pesertaIds = config.pesertaSantriIds ?? [];
    const canonicalPesertaSet = new Set(pesertaIds.map((pid) => resolveCanonicalSantriId(pid)));
    const scopedIds = getScopedSantriIds(user);
    const canonicalScopedSet = scopedIds
      ? new Set(scopedIds.map((sid) => resolveCanonicalSantriId(sid)))
      : null;

    const targetSantriList = store.santri.filter((s) => {
      if (canonicalScopedSet) {
        return canonicalScopedSet.has(s.id);
      }
      return canonicalPesertaSet.has(s.id);
    });

    const masterSorted: KegiatanRumahItem[] = (() => {
      if (store.kegiatanRumahMaster.length > 0) {
        return [...store.kegiatanRumahMaster].sort((a, b) => a.urutan - b.urutan);
      }
      // Fallback read-only di memori bila key `kegiatanRumahMaster` tidak ada di D1:
      // 1) Pertahankan daftar kegiatan dari snapshot lokal bila masih ada di perangkat.
      // 2) Union item_key/kegiatanId nyata dari laporan_liburan & laporanKegiatanRumah
      //    agar login ulang di HP tanpa cache tidak jatuh ke 0/0. Tidak menulis ke D1.
      const fallbackMap = new Map<string, KegiatanRumahItem>();
      const snapByLowerId = new Map<string, string>();
      const snapByLowerNama = new Map<string, string>();
      const snapMaster =
        readLiburanSnapshot(tanggalTerpilih)?.data?.kegiatanMaster ??
        readLiburanSnapshot()?.data?.kegiatanMaster ??
        [];
      for (const item of snapMaster) {
        if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
        if (item.id === UZUR_SENTINEL_KEGIATAN_ID) continue;
        fallbackMap.set(item.id, item);
        snapByLowerId.set(item.id.toLowerCase(), item.id);
        const nm = String(item.nama ?? '').trim().toLowerCase();
        if (nm && !snapByLowerNama.has(nm)) {
          snapByLowerNama.set(nm, item.id);
        }
      }
      const existingRowsOrdered = [
        ...store.laporanKegiatanRumah.filter(
          (l) => String(l.tanggal ?? '').trim().slice(0, 10) === tanggalTerpilih
        ),
        ...store.laporanKegiatanRumah.filter(
          (l) => String(l.tanggal ?? '').trim().slice(0, 10) !== tanggalTerpilih
        ),
      ];
      let nextOrder =
        Array.from(fallbackMap.values()).reduce((max, it) => Math.max(max, it.urutan || 0), 0) + 1;
      for (const row of existingRowsOrdered) {
        const rawKey = String(row?.kegiatanId ?? '').trim();
        if (!rawKey || rawKey === UZUR_SENTINEL_KEGIATAN_ID) continue;
        const rawLower = rawKey.toLowerCase();
        if (
          fallbackMap.has(rawKey) ||
          snapByLowerId.has(rawLower) ||
          snapByLowerNama.has(rawLower)
        ) {
          continue;
        }
        const label =
          typeof row.namaKegiatan === 'string' && row.namaKegiatan.trim()
            ? row.namaKegiatan.trim()
            : rawKey;
        fallbackMap.set(rawKey, {
          id: rawKey,
          nama: label,
          jadwalWaktu: 'Fleksibel Harian',
          target: 'Sesuai catatan kegiatan',
          kategori: 'Ibadah Wajib',
          wajib: true,
          urutan: nextOrder,
        });
        nextOrder += 1;
      }
      return Array.from(fallbackMap.values()).sort((a, b) => a.urutan - b.urutan);
    })();
    const totalMaster = masterSorted.length;
    const kegiatanNameById = new Map<string, string>(
      masterSorted.map((item) => [item.id, item.nama])
    );

    const normalizedAllLogs = store.laporanKegiatanRumah.map((l) => ({
      ...l,
      santriId: resolveCanonicalSantriId(l.santriId),
      kegiatanId: resolveCanonicalKegiatanId(l.kegiatanId),
      tanggal: String(l.tanggal ?? '').trim().slice(0, 10),
    }));

    const santriReports: SantriKegiatanMonitorRow[] = targetSantriList.map((snt) => {
      const logsForDate = normalizedAllLogs.filter(
        (l) => l.santriId === snt.id && l.tanggal === tanggalTerpilih
      );
      const logMap = buildLiburanLogMap(
        logsForDate,
        snt.nama,
        tanggalTerpilih,
        kegiatanNameById,
        store.auditLogs
      );

      const uzurRecord = logMap.get(UZUR_SENTINEL_KEGIATAN_ID);
      const uzurParsed = parseUzurDayCatatan(uzurRecord?.catatan);
      const uzurHariIni = uzurParsed.active;
      const uzurCatatan = uzurParsed.note;

      const detailHarian = masterSorted.map((item) => {
        const found = logMap.get(item.id);
        const status: 'sudah' | 'belum' = found?.status === 'sudah' ? 'sudah' : 'belum';
        const parsedCatatan = parseLiburanItemCatatan(found?.catatan);
        const tidakDilaksanakan = status === 'belum' && parsedCatatan.isTidakDilaksanakan;
        const uzurExempt =
          uzurHariIni && status === 'belum' && isIbadahKhususForUzur(item.kategori);
        return {
          kegiatanId: item.id,
          nama: item.nama,
          jadwalWaktu: item.jadwalWaktu,
          target: item.target,
          kategori: item.kategori,
          status,
          waktuPengisian: found?.waktuPengisian ?? null,
          catatan: parsedCatatan.displayText,
          tidakDilaksanakan,
          alasanSingkat: tidakDilaksanakan ? parsedCatatan.reason : null,
          uzurExempt,
        };
      });

      const sudahSelesai = detailHarian.filter((d) => d.status === 'sudah').length;
      const belumSelesai = Math.max(0, totalMaster - sudahSelesai);
      const persentase = computeLiburanPercentage(sudahSelesai, totalMaster);
      const jumlahUzur = detailHarian.filter((d) => d.uzurExempt).length;
      const jumlahTidakDilaksanakan = detailHarian.filter((d) => d.tidakDilaksanakan).length;

      const filledTimes = detailHarian
        .filter((d) => d.status === 'sudah')
        .map((d) => d.waktuPengisian)
        .filter((t): t is string => Boolean(t))
        .sort();
      const waktuPengisianTerakhir =
        filledTimes.length > 0 ? filledTimes[filledTimes.length - 1] : null;

      const allSantriLogs = normalizedAllLogs.filter(
        (l) => l.santriId === snt.id && l.kegiatanId !== UZUR_SENTINEL_KEGIATAN_ID
      );
      const datesSet = new Set<string>(allSantriLogs.map((l) => l.tanggal));
      const riwayatPerTanggal = Array.from(datesSet)
        .sort((a, b) => b.localeCompare(a))
        .map((tgl) => {
          const dayLogs = allSantriLogs.filter((l) => l.tanggal === tgl && l.status === 'sudah');
          const daySudah = new Set(dayLogs.map((l) => l.kegiatanId)).size;
          const denom = Math.max(totalMaster, daySudah);
          const dayTimes = dayLogs
            .map((l) => l.waktuPengisian)
            .filter((t): t is string => Boolean(t))
            .sort();
          return {
            tanggal: tgl,
            sudah: daySudah,
            belum: Math.max(0, denom - daySudah),
            total: denom,
            persentase: computeLiburanPercentage(daySudah, denom),
            waktuTerakhir: dayTimes.length > 0 ? dayTimes[dayTimes.length - 1] : null,
          };
        });

      const linkedUser = store.users.find(
        (u) => u.role === 'santri' && u.santriId === snt.id
      );

      return {
        santriId: snt.id,
        nis: snt.nis,
        namaSantri: snt.nama,
        jenjang: snt.jenjang,
        namaKelas: snt.namaKelas,
        asrama: snt.asrama,
        sudahSelesai,
        belumSelesai,
        totalKegiatan: totalMaster,
        persentase,
        sudahMengisiTanggalIni: sudahSelesai > 0,
        waktuPengisianTerakhir,
        uzurHariIni,
        uzurCatatan,
        jumlahUzur,
        jumlahTidakDilaksanakan,
        akunDitemukan: Boolean(linkedUser),
        akunTeraktivasi: Boolean(linkedUser?.isActivated),
        akunPernahLogin: Boolean(linkedUser?.lastLoginAt),
        detailHarian,
        riwayatPerTanggal,
      };
    });

    // Satu sumber tampilan: ringkasan selalu dihitung dari santriReports hasil union merge
    const totalSantriLiburan = santriReports.length;
    const santriSudahMengisi = santriReports.filter((r) => r.sudahMengisiTanggalIni).length;
    const santriBelumMengisi = Math.max(0, santriReports.length - santriSudahMengisi);
    const totalCheckedItems = santriReports.reduce((acc, r) => acc + r.sudahSelesai, 0);
    const totalScheduledItems = santriReports.reduce((acc, r) => acc + r.totalKegiatan, 0);
    const persentasePelaksanaan = computeLiburanPercentage(
      totalCheckedItems,
      totalScheduledItems
    );

    const payload: MonitoringLiburanResponse = {
      config,
      kegiatanMaster: masterSorted,
      tanggalTerpilih,
      hariIni: today,
      serverNowIso: verifiedServerNow?.iso,
      serverTimeVerified: Boolean(verifiedServerNow) && isLastServerWibTimeVerified(),
      ringkasan: {
        totalSantriLiburan,
        santriSudahMengisi,
        santriBelumMengisi,
        persentasePelaksanaan,
      },
      santriReports,
    };

    const d1DiagStatus = !isD1Available()
      ? 'skip'
      : activeD1Res.ok
      ? 'ok'
      : 'fail';
    const d1DiagErr = activeD1Res.error
      ? ` | err=${activeD1Res.error.replace(/\s+/g, ' ').slice(0, 80)}`
      : '';
    const sheetDiag = !canUseSheetFallback
      ? 'off'
      : !activeSheetRes
      ? 'skip'
      : activeSheetRes.fromCache
      ? `cache:${activeSheetRes.rows.length}`
      : activeSheetRes.ok
      ? `ok:${activeSheetRes.rows.length}`
      : `fail:${activeSheetRes.rows.length}`;
    console.info(
      `[LIBURAN GET] /api/liburan/monitoring?tanggal=${tanggalTerpilih} | status=200 | d1=${d1DiagStatus} | d1Rows=${activeD1Res.rows.length} | d1Trunc=${activeD1Res.possiblyTruncated ? 1 : 0} | sheet=${sheetDiag} | matchedSudah=${santriSudahMengisi}/${santriReports.length} | santri=${store.santri.length} | peserta=${pesertaIds.length} | master=${totalMaster} | scope=${d1SantriFilter || 'all'} | refresh=${forceRefresh ? 1 : 0}${d1DiagErr}`
    );

    return payload as T;
  }

  if (method === 'PATCH' && route === '/liburan/config') {
    requireRole(user, ['pengurus']);
    if (!hasPengurusCapability(user, 'mode_liburan')) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pengelolaan Mode Liburan hanya untuk wewenang Keamanan & Gerbang.',
        403
      );
    }
    const namaPeriode = cleanStr(body.namaPeriode, 160);
    const tanggalMulai = cleanStr(body.tanggalMulai, 10);
    const tanggalBerakhir = cleanStr(body.tanggalBerakhir, 10);
    const jamBerangkatRaw = cleanStr(body.jamBerangkat, 5);
    const jamKembaliRaw = cleanStr(body.jamKembali, 5);
    const kelompokRaw = cleanStr(body.kelompokTipe, 30) as KelompokLiburanTipe;
    const asramaTarget = cleanStr(body.asramaTarget, 80) || null;
    const targetHarianPersen = Number(body.targetHarianPersen);
    const catatanKebijakan = cleanStr(body.catatanKebijakan, 400);
    const aktif = Boolean(body.aktif);

    if (tanggalMulai && !/^\d{4}-\d{2}-\d{2}$/.test(tanggalMulai)) {
      throw new BackendHttpError('Format tanggal mulai tidak valid (YYYY-MM-DD).', 400);
    }
    if (tanggalBerakhir && !/^\d{4}-\d{2}-\d{2}$/.test(tanggalBerakhir)) {
      throw new BackendHttpError('Format tanggal berakhir tidak valid (YYYY-MM-DD).', 400);
    }
    if (jamBerangkatRaw && !/^\d{2}:\d{2}$/.test(jamBerangkatRaw)) {
      throw new BackendHttpError('Format jam berangkat tidak valid (JJ:MM).', 400);
    }
    if (jamKembaliRaw && !/^\d{2}:\d{2}$/.test(jamKembaliRaw)) {
      throw new BackendHttpError('Format jam kembali tidak valid (JJ:MM).', 400);
    }

    const nextStart = tanggalMulai || store.modeLiburan.tanggalMulai;
    const nextEnd = tanggalBerakhir || store.modeLiburan.tanggalBerakhir;
    if (nextEnd < nextStart) {
      throw new BackendHttpError(
        'Tanggal berakhir liburan harus sama atau setelah tanggal mulai.',
        400
      );
    }
    const nextJamBerangkat = jamBerangkatRaw || store.modeLiburan.jamBerangkat;
    const nextJamKembali = jamKembaliRaw || store.modeLiburan.jamKembali;
    if (
      nextEnd === nextStart &&
      nextJamBerangkat &&
      nextJamKembali &&
      nextJamKembali < nextJamBerangkat
    ) {
      throw new BackendHttpError(
        'Batas jam kembali harus sama atau setelah jam berangkat.',
        400
      );
    }

    const validKelompok: KelompokLiburanTipe[] = [
      'semua_aktif',
      'putra',
      'putri',
      'asrama',
      'pilihan',
    ];
    const nextKelompok = validKelompok.includes(kelompokRaw)
      ? kelompokRaw
      : store.modeLiburan.kelompokTipe;

    const validSantriIds = new Set(store.santri.map((s) => s.id));
    const nextPilihan = Array.isArray(body.santriIdsPilihan)
      ? body.santriIdsPilihan.filter(
          (id: unknown): id is string => typeof id === 'string' && validSantriIds.has(id)
        )
      : store.modeLiburan.santriIdsPilihan;

    const snapshotLibConfig = captureCollectionSnapshot(store, ['modeLiburan', 'auditLogs']);
    const resolvedConfigId =
      !store.modeLiburan.id || store.modeLiburan.id === 'lib-default'
        ? `lib-${nextStart}`
        : store.modeLiburan.id;
    store.modeLiburan = {
      ...store.modeLiburan,
      id: resolvedConfigId,
      aktif,
      namaPeriode: namaPeriode || store.modeLiburan.namaPeriode,
      tanggalMulai: nextStart,
      tanggalBerakhir: nextEnd,
      ...(nextJamBerangkat ? { jamBerangkat: nextJamBerangkat } : {}),
      ...(nextJamKembali ? { jamKembali: nextJamKembali } : {}),
      kelompokTipe: nextKelompok,
      asramaTarget: nextKelompok === 'asrama' ? asramaTarget : null,
      santriIdsPilihan:
        nextKelompok === 'pilihan' ? nextPilihan : store.modeLiburan.santriIdsPilihan,
      targetHarianPersen:
        !Number.isNaN(targetHarianPersen) &&
        targetHarianPersen >= 10 &&
        targetHarianPersen <= 100
          ? Math.round(targetHarianPersen)
          : store.modeLiburan.targetHarianPersen,
      catatanKebijakan: catatanKebijakan || store.modeLiburan.catatanKebijakan,
      diperbaruiOleh: user.nama,
      diperbaruiPada: getJakartaNowIso(),
    };
    writeModeLiburanCache(store.modeLiburan);

    const { config: evaluated } = getEvaluatedModeLiburan(store);
    const jamInfo =
      evaluated.jamBerangkat || evaluated.jamKembali
        ? ` (${evaluated.jamBerangkat || '--:--'} s.d. ${evaluated.jamKembali || '--:--'})`
        : '';
    addAuditLog(store, {
      aksi: 'UBAH_MODE_LIBURAN',
      kategori: 'Mode Liburan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: evaluated.namaPeriode,
      detail: `Status: ${evaluated.statusEfektif}, Periode: ${evaluated.tanggalMulai} s.d. ${evaluated.tanggalBerakhir}${jamInfo}, Kelompok: ${evaluated.kelompokTipe}.`,
      status: 'berhasil',
    });
    const persistRes = await persistOrLocalFallbackOn402(
      store,
      ['modeLiburan', 'auditLogs'],
      snapshotLibConfig,
      'Menyimpan konfigurasi mode liburan'
    );
    const syncedToD1 = isD1ProxyConfigured() && !persistRes.savedLocallyOn402;
    if (syncedToD1) {
      setModeLiburanHydratedFromD1(true);
    }
    return {
      data: {
        ...evaluated,
        configSynced: syncedToD1 || evaluated.configSynced,
      },
      syncedToD1,
      ...(!syncedToD1
        ? {
            syncWarning:
              persistRes.error ||
              'Konfigurasi tersimpan di perangkat lokal, namun belum tersinkron ke D1.',
          }
        : {}),
    } as T;
  }

  if (method === 'POST' && route === '/liburan/kegiatan') {
    requireRole(user, ['pengurus']);
    if (!hasPengurusCapability(user, 'mode_liburan')) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pengelolaan checklist liburan hanya untuk wewenang Keamanan & Gerbang.',
        403
      );
    }
    const nama = cleanStr(body.nama, 120);
    const jadwalWaktu = cleanStr(body.jadwalWaktu, 60) || 'Fleksibel Harian';
    const target = cleanStr(body.target, 160) || 'Dilaksanakan rutin setiap hari';
    const kategoriRaw = cleanStr(body.kategori, 40);
    const wajib = body.wajib !== false;

    if (!nama) {
      throw new BackendHttpError('Nama kegiatan wajib diisi.', 400);
    }

    const validKat: KegiatanRumahItem['kategori'][] = [
      'Ibadah Wajib',
      'Ibadah Sunnah',
      'Al-Quran',
      'Belajar',
    ];
    const kategori = validKat.includes(kategoriRaw as KegiatanRumahItem['kategori'])
      ? (kategoriRaw as KegiatanRumahItem['kategori'])
      : 'Ibadah Wajib';

    const maxOrder = store.kegiatanRumahMaster.reduce(
      (max, item) => Math.max(max, item.urutan),
      0
    );

    const snapshotLibKeg = captureCollectionSnapshot(store, ['kegiatanRumahMaster']);
    const newItem: KegiatanRumahItem = {
      id: genId('kgr'),
      nama,
      jadwalWaktu,
      target,
      kategori,
      wajib,
      urutan: maxOrder + 1,
    };
    store.kegiatanRumahMaster.push(newItem);
    await persistOrLocalFallbackOn402(
      store,
      ['kegiatanRumahMaster'],
      snapshotLibKeg,
      'Menambah kegiatan liburan'
    );
    return { data: newItem } as T;
  }

  const liburanKegiatanMatch = route.match(/^\/liburan\/kegiatan\/([^/]+)$/);
  if (method === 'PATCH' && liburanKegiatanMatch) {
    requireRole(user, ['pengurus']);
    if (!hasPengurusCapability(user, 'mode_liburan')) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pengelolaan checklist liburan hanya untuk wewenang Keamanan & Gerbang.',
        403
      );
    }
    const id = decodeURIComponent(liburanKegiatanMatch[1]);
    const item = store.kegiatanRumahMaster.find((k) => k.id === id);
    if (!item) {
      throw new BackendHttpError('Kegiatan tidak ditemukan.', 404);
    }

    const snapshotLibKegPatch = captureCollectionSnapshot(store, ['kegiatanRumahMaster']);
    const nama = cleanStr(body.nama, 120);
    const jadwalWaktu = cleanStr(body.jadwalWaktu, 60);
    const target = cleanStr(body.target, 160);
    const kategoriRaw = cleanStr(body.kategori, 40);

    if (nama) item.nama = nama;
    if (jadwalWaktu) item.jadwalWaktu = jadwalWaktu;
    if (target) item.target = target;
    if (typeof body.wajib === 'boolean') item.wajib = body.wajib;
    if (['Ibadah Wajib', 'Ibadah Sunnah', 'Al-Quran', 'Belajar'].includes(kategoriRaw)) {
      item.kategori = kategoriRaw as KegiatanRumahItem['kategori'];
    }

    await persistOrLocalFallbackOn402(
      store,
      ['kegiatanRumahMaster'],
      snapshotLibKegPatch,
      'Memperbarui kegiatan liburan'
    );
    return { data: item } as T;
  }

  if (method === 'DELETE' && liburanKegiatanMatch) {
    requireRole(user, ['pengurus']);
    if (!hasPengurusCapability(user, 'mode_liburan')) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pengelolaan checklist liburan hanya untuk wewenang Keamanan & Gerbang.',
        403
      );
    }
    const id = decodeURIComponent(liburanKegiatanMatch[1]);
    const idx = store.kegiatanRumahMaster.findIndex((k) => k.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Kegiatan tidak ditemukan.', 404);
    }
    const snapshotLibKegDel = captureCollectionSnapshot(store, ['kegiatanRumahMaster']);
    const [removed] = store.kegiatanRumahMaster.splice(idx, 1);
    await persistOrLocalFallbackOn402(
      store,
      ['kegiatanRumahMaster'],
      snapshotLibKegDel,
      'Menghapus kegiatan liburan'
    );
    return { deleted: removed } as T;
  }

  if (method === 'POST' && route === '/liburan/laporan') {
    requireRole(user, ['santri', 'pengurus']);
    const isSuperadmin = isTrueSuperadminAccount(user) || userHasRole(user, 'superadmin');
    const isPengurusKeamanan =
      userHasRole(user, 'pengurus') && hasPengurusCapability(user, 'mode_liburan');
    const requestedManualCorrection =
      body.koreksiManual === true || body.superadminOverride === true;

    if (requestedManualCorrection && !isSuperadmin && !isPengurusKeamanan) {
      throw new BackendHttpError(
        'Akses ditolak: Mode Koreksi Data hanya diizinkan untuk Superadmin atau Pengurus Keamanan.',
        403
      );
    }

    const isAuthorizedCorrection =
      (isSuperadmin || isPengurusKeamanan) && requestedManualCorrection;

    if (!userHasRole(user, 'santri') && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        'Gunakan mode Koreksi Data dengan catatan alasan wajib untuk mengubah laporan santri.',
        403
      );
    }

    // Wajib verifikasi waktu server/WIB; saat HTTP 402 aktif fallback ke jam lokal WIB agar tidak macet 503.
    let verifiedServerNow = await fetchVerifiedServerWibTime();
    if (!verifiedServerNow) {
      if (isSupabasePaymentBlocked()) {
        verifiedServerNow = getJakartaTimePartsFromEpoch(Date.now());
        console.warn(
          '[Liburan] Menggunakan waktu lokal klien (WIB) karena verifikasi server tidak tersedia saat HTTP 402.'
        );
      } else {
        throw new BackendHttpError(
          'Gagal memverifikasi waktu server WIB. Periksa koneksi internet Anda lalu coba kembali.',
          503
        );
      }
    }

    // Tarik hanya koleksi relevan dari D1 sebelum validasi & simpan.
    let preSaveRefreshFailed = false;
    if (isD1ProxyConfigured()) {
      const readRes = await refreshCollectionsFromSupabase(
        store,
        ['laporanKegiatanRumah', 'kegiatanRumahMaster', 'modeLiburan', 'users', 'santri'],
        false
      );
      if (!readRes.ok) {
        preSaveRefreshFailed = true;
        console.warn(
          '[Liburan D1] Refresh pra-simpan D1 gagal, langsung menggunakan fallback lokal:',
          readRes.error || readRes.status
        );
      }
    }

    if (!isAuthorizedCorrection) {
      const actorUserRecord = store.users.find((u) => u.id === user.id);
      if (!actorUserRecord || !actorUserRecord.isActivated) {
        throw new BackendHttpError(
          'Status aktivasi akun santri belum terverifikasi di server. Silakan lakukan aktivasi ulang atau hubungi pengurus pesantren sebelum mengisi laporan.',
          403
        );
      }
    }

    const targetSantriId = isAuthorizedCorrection
      ? cleanStr(body.santriId, 60)
      : user.santriId || '';
    const santri = store.santri.find((s) => s.id === targetSantriId);
    if (!santri) {
      throw new BackendHttpError('Profil santri tidak ditemukan.', 404);
    }

    const today = verifiedServerNow.date;
    const { config } = getEvaluatedModeLiburan(store, today);
    const isConfigUnsynced = config.statusEfektif === 'belum_tersinkron';

    if (
      !isConfigUnsynced &&
      (config.statusEfektif === 'berakhir' || today > config.tanggalBerakhir) &&
      !isAuthorizedCorrection
    ) {
      throw new BackendHttpError(
        'Masa liburan resmi telah berakhir. Pengisian laporan kegiatan otomatis ditutup; riwayat Anda tetap tersimpan.',
        403
      );
    }

    if (
      !isConfigUnsynced &&
      (!config.aktif || config.statusEfektif !== 'aktif') &&
      !isAuthorizedCorrection
    ) {
      throw new BackendHttpError(
        'Mode Liburan / Pulangan Pesantren saat ini tidak aktif. Fitur ini hanya berlaku pada masa liburan resmi ponpes.',
        403
      );
    }

    if (
      !isConfigUnsynced &&
      !(config.pesertaSantriIds ?? []).includes(santri.id) &&
      !isAuthorizedCorrection
    ) {
      throw new BackendHttpError(
        'Anda tidak termasuk dalam kelompok santri masa liburan resmi saat ini. Fitur ini tidak berlaku untuk izin keluar biasa, izin berobat, atau izin singkat.',
        403
      );
    }

    const kegiatanId = cleanStr(body.kegiatanId, 60);
    const tanggal = cleanStr(body.tanggal, 10) || today;
    const status = body.status === 'sudah' ? 'sudah' : 'belum';
    const catatan = cleanStr(body.catatan, 200) || null;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
      throw new BackendHttpError('Format tanggal tidak valid.', 400);
    }

    if (tanggal > today) {
      throw new BackendHttpError(
        'Laporan tidak dapat diisi untuk tanggal yang belum berlangsung.',
        403
      );
    }

    if (
      !isConfigUnsynced &&
      (tanggal < config.tanggalMulai || tanggal > config.tanggalBerakhir) &&
      !isAuthorizedCorrection
    ) {
      throw new BackendHttpError(
        `Laporan hanya dapat diisi untuk rentang masa liburan (${config.tanggalMulai} s.d. ${config.tanggalBerakhir}).`,
        403
      );
    }

    if (tanggal < today && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        'Pengisian untuk tanggal lampau sudah terkunci otomatis setelah pukul 00:00 WIB.',
        403
      );
    }

    if (isAuthorizedCorrection && !catatan) {
      throw new BackendHttpError(
        'Catatan alasan wajib diisi saat menyimpan koreksi data.',
        400
      );
    }

    const nowIso = verifiedServerNow.iso;

    // Toggle status hari Berhalangan (Uzur) menggunakan catatan metadata laporan yang ada
    if (body.uzurToggle === true || kegiatanId === UZUR_SENTINEL_KEGIATAN_ID) {
      const uzurAktif = Boolean(body.uzurAktif);
      const uzurNoteRaw = cleanStr(body.catatanTambahan ?? body.catatan, 160) || null;
      const existingUzur = store.laporanKegiatanRumah.find(
        (l) =>
          l.santriId === santri.id &&
          l.tanggal === tanggal &&
          l.kegiatanId === UZUR_SENTINEL_KEGIATAN_ID
      );
      const prevUzur = parseUzurDayCatatan(existingUzur?.catatan).active;
      const nextCatatan = formatUzurDayCatatan(uzurAktif, uzurNoteRaw);

      const uzurDelta: LaporanKegiatanRow = {
        id: existingUzur?.id || genId('lkr'),
        periodeLiburanId: existingUzur?.periodeLiburanId || config.id,
        santriId: santri.id,
        namaSantri: santri.nama,
        tanggal,
        kegiatanId: UZUR_SENTINEL_KEGIATAN_ID,
        namaKegiatan: 'Status Berhalangan (Uzur)',
        status: 'belum' as const,
        waktuPengisian: uzurAktif ? nowIso : null,
        catatan: nextCatatan,
      };

      const uzurD1Row: D1LaporanLiburanRow = {
        id: uzurDelta.id,
        santri_id: uzurDelta.santriId,
        tanggal: uzurDelta.tanggal,
        item_key: uzurDelta.kegiatanId,
        status: uzurDelta.status,
        updated_at: uzurDelta.waktuPengisian || nowIso,
        source: isAuthorizedCorrection ? 'koreksi_admin' : 'portal',
      };
      const [savedUzur, uzurD1WriteRes] = await Promise.all([
        persistLaporanKegiatanRumahCas(store, uzurDelta, {
          isAuthorizedCorrection,
          isUzurToggle: true,
          preferLocalFallback: preSaveRefreshFailed,
        }),
        isD1Available()
          ? upsertLaporanItem(uzurD1Row)
          : Promise.resolve({ ok: false, available: false, error: 'D1 tidak tersedia.' }),
      ]);
      if (uzurD1WriteRes.ok) {
        markD1LaporanSynced(uzurD1Row.santri_id, uzurD1Row.tanggal, uzurD1Row.item_key);
      } else if (uzurD1WriteRes.available) {
        enqueueD1LaporanRetry(uzurD1Row, uzurD1WriteRes.error);
        console.warn(
          `[D1 RETRY] ${uzurD1Row.santri_id}|${uzurD1Row.tanggal}|${uzurD1Row.item_key} diantrekan (${uzurD1WriteRes.error || 'gagal'})`
        );
      }
      lastKeySyncAt.delete('laporanKegiatanRumah');
      dispatchRealtimeSyncEvent('laporanKegiatanRumah', { force: true });

      const holidayUzurAction = isAuthorizedCorrection
        ? isSuperadmin && body.superadminOverride === true
          ? 'OVERRIDE_CHECKLIST_LIBURAN'
          : 'KOREKSI_CHECKLIST_LIBURAN'
        : 'CHECKLIST_LIBURAN_UZUR';
      void appendHolidayLogToSheetsWithRetry({
        id: genId('hol'),
        ts: nowIso,
        actor: user.nama || user.id || 'sistem',
        role: user.role || 'sistem',
        action: holidayUzurAction,
        key: `${santri.id}|${tanggal}|${UZUR_SENTINEL_KEGIATAN_ID}`,
        meta: {
          laporanId: savedUzur.id,
          periodeLiburanId: savedUzur.periodeLiburanId,
          santriId: santri.id,
          namaSantri: santri.nama,
          tanggal,
          kegiatanId: UZUR_SENTINEL_KEGIATAN_ID,
          namaKegiatan: 'Status Berhalangan (Uzur)',
          prevValue: prevUzur ? 'Aktif' : 'Nonaktif',
          nextValue: uzurAktif ? 'Aktif' : 'Nonaktif',
          isAuthorizedCorrection,
          superadminOverride: isSuperadmin && body.superadminOverride === true,
          catatan: catatan || null,
        },
      });

      if (isAuthorizedCorrection) {
        const auditEntry = buildAuditEntry({
          aksi: holidayUzurAction,
          kategori: 'Mode Liburan',
          aktorId: user.id,
          aktorNama: user.nama,
          aktorRole: user.role,
          target: `${santri.nama} (${tanggal})`,
          detail: `Koreksi manual status hari Berhalangan (Uzur): ${
            prevUzur ? 'Aktif' : 'Nonaktif'
          } -> ${uzurAktif ? 'Aktif' : 'Nonaktif'}. Catatan: ${catatan}`,
          status: 'berhasil',
        });
        await persistAuditLogEntryCas(store, auditEntry, {
          sheetsKey: `${santri.id}|${tanggal}|${UZUR_SENTINEL_KEGIATAN_ID}`,
          sheetsMeta: {
            periodeLiburanId: uzurDelta.periodeLiburanId,
            santriId: santri.id,
            namaSantri: santri.nama,
            tanggal,
            kegiatanId: UZUR_SENTINEL_KEGIATAN_ID,
            namaKegiatan: 'Status Berhalangan (Uzur)',
            prevValue: prevUzur ? 'Aktif' : 'Nonaktif',
            nextValue: uzurAktif ? 'Aktif' : 'Nonaktif',
            superadminOverride: isSuperadmin && body.superadminOverride === true,
            catatan,
          },
        });
      }

      return { data: savedUzur } as T;
    }

    const kegiatan = store.kegiatanRumahMaster.find((k) => k.id === kegiatanId);
    if (!kegiatan) {
      throw new BackendHttpError('Kegiatan harian tidak ditemukan.', 404);
    }

    const alasanRaw = cleanStr(body.alasanTidakDilaksanakan, 40);
    const alasanValid = TIDAK_DILAKSANAKAN_REASONS.includes(
      alasanRaw as TidakDilaksanakanReason
    )
      ? (alasanRaw as TidakDilaksanakanReason)
      : null;
    const catatanTambahan = cleanStr(body.catatanTambahan, 140) || null;

    if (!isAuthorizedCorrection && status === 'belum' && !alasanValid) {
      throw new BackendHttpError(
        `Pilih alasan singkat (${TIDAK_DILAKSANAKAN_REASONS.join(', ')}) untuk status Tidak dilaksanakan.`,
        400
      );
    }

    const uzurRecordForDay = store.laporanKegiatanRumah.find(
      (l) =>
        l.santriId === santri.id &&
        l.tanggal === tanggal &&
        l.kegiatanId === UZUR_SENTINEL_KEGIATAN_ID
    );
    const isUzurDay = parseUzurDayCatatan(uzurRecordForDay?.catatan).active;

    const existing = store.laporanKegiatanRumah.find(
      (l) => l.santriId === santri.id && l.tanggal === tanggal && l.kegiatanId === kegiatan.id
    );

    // Item yang sudah selesai tetap terkunci (tidak bisa di-toggle kembali ke belum).
    if (existing?.status === 'sudah' && status !== 'sudah' && !isAuthorizedCorrection) {
      throw new BackendHttpError(
        'Kegiatan yang sudah diselesaikan terkunci dan tidak dapat diubah kembali.',
        403
      );
    }

    if (tanggal === today && !isAuthorizedCorrection) {
      const windowEval = evaluateLiburanItemTimeWindow({
        jadwalWaktu: kegiatan.jadwalWaktu,
        status: existing?.status === 'sudah' ? 'sudah' : 'belum',
        selectedDate: tanggal,
        serverTodayDate: today,
        serverMinutesOfDay: verifiedServerNow.minutesOfDay,
        isUzurDay,
        kategori: kegiatan.kategori,
      });
      if (windowEval.state === 'uzur_exempt') {
        throw new BackendHttpError(
          'Hari ini ditandai Berhalangan (Uzur). Item ibadah khusus dikecualikan dari status mangkir/takzir.',
          403
        );
      }
      if (windowEval.state === 'before_start') {
        throw new BackendHttpError(
          `${windowEval.label}. Centang hanya dibuka sesuai rentang jadwal WIB.`,
          403
        );
      }
      if (windowEval.state === 'expired') {
        throw new BackendHttpError(
          `Waktu pelaksanaan "${kegiatan.nama}" sudah terlewat (batas ${windowEval.endTime} WIB). Status terkunci sebagai Terlewat.`,
          403
        );
      }
      if (windowEval.state === 'completed_locked') {
        throw new BackendHttpError(
          'Kegiatan yang sudah diselesaikan terkunci dan tidak dapat diubah kembali.',
          403
        );
      }
    }

    const prevStatus: 'sudah' | 'belum' = existing?.status === 'sudah' ? 'sudah' : 'belum';
    const finalCatatan =
      status === 'sudah'
        ? isAuthorizedCorrection
          ? catatan
          : null
        : alasanValid
        ? formatTidakDilaksanakanCatatan(
            alasanValid,
            catatanTambahan || (isAuthorizedCorrection ? catatan : null)
          )
        : catatan;

    const itemDelta: LaporanKegiatanRow = {
      id: existing?.id || genId('lkr'),
      periodeLiburanId: existing?.periodeLiburanId || config.id,
      santriId: santri.id,
      namaSantri: santri.nama,
      tanggal,
      kegiatanId: kegiatan.id,
      namaKegiatan: kegiatan.nama,
      status: status as 'sudah' | 'belum',
      waktuPengisian:
        status === 'sudah'
          ? prevStatus === 'sudah' && existing?.waktuPengisian
            ? existing.waktuPengisian
            : nowIso
          : null,
      catatan: finalCatatan,
    };

    const itemD1Row: D1LaporanLiburanRow = {
      id: itemDelta.id,
      santri_id: itemDelta.santriId,
      tanggal: itemDelta.tanggal,
      item_key: itemDelta.kegiatanId,
      status: itemDelta.status,
      updated_at: itemDelta.waktuPengisian || nowIso,
      source: isAuthorizedCorrection ? 'koreksi_admin' : 'portal',
    };
    const [savedItem, itemD1WriteRes] = await Promise.all([
      persistLaporanKegiatanRumahCas(store, itemDelta, {
        isAuthorizedCorrection,
        isUzurToggle: false,
        preferLocalFallback: preSaveRefreshFailed,
      }),
      isD1Available()
        ? upsertLaporanItem(itemD1Row)
        : Promise.resolve({ ok: false, available: false, error: 'D1 tidak tersedia.' }),
    ]);
    if (itemD1WriteRes.ok) {
      markD1LaporanSynced(itemD1Row.santri_id, itemD1Row.tanggal, itemD1Row.item_key);
    } else if (itemD1WriteRes.available) {
      enqueueD1LaporanRetry(itemD1Row, itemD1WriteRes.error);
      console.warn(
        `[D1 RETRY] ${itemD1Row.santri_id}|${itemD1Row.tanggal}|${itemD1Row.item_key} diantrekan (${itemD1WriteRes.error || 'gagal'})`
      );
    }
    lastKeySyncAt.delete('laporanKegiatanRumah');
    dispatchRealtimeSyncEvent('laporanKegiatanRumah', { force: true });

    const holidayItemAction = isAuthorizedCorrection
      ? isSuperadmin && body.superadminOverride === true
        ? 'OVERRIDE_CHECKLIST_LIBURAN'
        : 'KOREKSI_CHECKLIST_LIBURAN'
      : 'CHECKLIST_LIBURAN';
    void appendHolidayLogToSheetsWithRetry({
      id: genId('hol'),
      ts: nowIso,
      actor: user.nama || user.id || 'sistem',
      role: user.role || 'sistem',
      action: holidayItemAction,
      key: `${santri.id}|${tanggal}|${kegiatan.id}`,
      meta: {
        laporanId: savedItem.id,
        periodeLiburanId: savedItem.periodeLiburanId,
        santriId: santri.id,
        namaSantri: santri.nama,
        tanggal,
        kegiatanId: kegiatan.id,
        namaKegiatan: kegiatan.nama,
        prevStatus: prevStatus || null,
        nextStatus: savedItem.status,
        alasan: alasanValid || null,
        isAuthorizedCorrection,
        superadminOverride: isSuperadmin && body.superadminOverride === true,
        catatan: catatan || null,
      },
    });

    if (isAuthorizedCorrection) {
      const prevLabel = prevStatus === 'sudah' ? 'Sudah dilaksanakan' : 'Tidak dilaksanakan';
      const nextLabel = status === 'sudah' ? 'Sudah dilaksanakan' : 'Tidak dilaksanakan';
      const reasonDetail = alasanValid ? ` (Alasan: ${alasanValid})` : '';
      const auditEntry = buildAuditEntry({
        aksi: holidayItemAction,
        kategori: 'Mode Liburan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${santri.nama} (${tanggal})`,
        detail: `Koreksi manual ${kegiatan.nama}: ${prevLabel} -> ${nextLabel}${reasonDetail}. Catatan: ${catatan}`,
        status: 'berhasil',
      });
      await persistAuditLogEntryCas(store, auditEntry, {
        sheetsKey: `${santri.id}|${tanggal}|${kegiatan.id}`,
        sheetsMeta: {
          periodeLiburanId: itemDelta.periodeLiburanId,
          santriId: santri.id,
          namaSantri: santri.nama,
          tanggal,
          kegiatanId: kegiatan.id,
          namaKegiatan: kegiatan.nama,
          prevValue: prevLabel,
          nextValue: nextLabel,
          alasan: alasanValid || null,
          superadminOverride: isSuperadmin && body.superadminOverride === true,
          catatan,
        },
      });
    }

    return { data: savedItem } as T;
  }

  return HANDLER_NOT_MATCHED;
}
