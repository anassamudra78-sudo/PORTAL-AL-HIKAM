import type {
  MonitoringLiburanResponse,
  SantriKegiatanMonitorRow,
} from '../shared/types';
import { computeLiburanPercentage } from '../components/liburan/liburanTimeValidation';

type SantriKegiatanDetailRow = SantriKegiatanMonitorRow['detailHarian'][number];

export const LIBURAN_SNAPSHOT_KEY_PREFIX = 'alhikam_liburan_snapshot_';
export const LIBURAN_SNAPSHOT_LATEST_DATE_KEY = 'alhikam_liburan_snapshot_latest_date';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface LiburanSnapshotUiState {
  subTab: 'monitoring' | 'jadwal';
  fillFilter: 'semua' | 'sudah' | 'belum';
  search?: string;
}

export interface LiburanSnapshotBadgeCount {
  totalSantriLiburan: number;
  santriSudahMengisi: number;
  santriBelumMengisi: number;
  persentasePelaksanaan: number;
  totalCheckedItems: number;
}

export interface LiburanSnapshotEnvelope {
  tanggal: string; // YYYY-MM-DD
  savedAt: number; // epoch ms
  savedAtIso: string; // ISO string
  ui: LiburanSnapshotUiState;
  badgeCount: LiburanSnapshotBadgeCount;
  santriReports: SantriKegiatanMonitorRow[];
  data: MonitoringLiburanResponse;
}

export function getLiburanSnapshotKey(tanggal: string): string {
  return `${LIBURAN_SNAPSHOT_KEY_PREFIX}${tanggal}`;
}

function getDefaultUiState(): LiburanSnapshotUiState {
  return { subTab: 'monitoring', fillFilter: 'semua', search: '' };
}

function getStorageSafe(kind: 'local' | 'session'): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const store = kind === 'local' ? window.localStorage : window.sessionStorage;
    return store ?? null;
  } catch {
    return null;
  }
}

function normalizeDateKey(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 10);
  return DATE_RE.test(trimmed) ? trimmed : '';
}

function parseEpochSafe(raw: string | null | undefined): number {
  if (!raw || typeof raw !== 'string') return 0;
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed)) return parsed;
  const withTz = Date.parse(`${raw.trim()}+07:00`);
  return Number.isFinite(withTz) ? withTz : 0;
}

function normalizeSantriLookupKey(row: Pick<SantriKegiatanMonitorRow, 'santriId' | 'nis'>): string {
  const sid = String(row.santriId ?? '').trim();
  if (sid) return sid;
  return String(row.nis ?? '').trim();
}

export function computeLiburanBadgeCount(
  reports: SantriKegiatanMonitorRow[]
): LiburanSnapshotBadgeCount {
  const safeReports = Array.isArray(reports) ? reports : [];
  const totalCheckedItems = safeReports.reduce(
    (acc, r) => acc + (typeof r?.sudahSelesai === 'number' ? r.sudahSelesai : 0),
    0
  );
  const totalScheduledItems = safeReports.reduce(
    (acc, r) => acc + (typeof r?.totalKegiatan === 'number' ? r.totalKegiatan : 0),
    0
  );
  const santriSudahMengisi = safeReports.filter(
    (r) => r?.sudahMengisiTanggalIni || (typeof r?.sudahSelesai === 'number' && r.sudahSelesai > 0)
  ).length;
  const santriBelumMengisi = Math.max(0, safeReports.length - santriSudahMengisi);
  return {
    totalSantriLiburan: safeReports.length,
    santriSudahMengisi,
    santriBelumMengisi,
    persentasePelaksanaan: computeLiburanPercentage(totalCheckedItems, totalScheduledItems),
    totalCheckedItems,
  };
}

function mergeDetailHarianItemMaxWins(
  existing: SantriKegiatanDetailRow | undefined,
  incoming: SantriKegiatanDetailRow | undefined
): { row: SantriKegiatanDetailRow; tookIncoming: boolean; preventedRegression: boolean } {
  if (!existing && incoming) {
    return { row: incoming, tookIncoming: true, preventedRegression: false };
  }
  if (existing && !incoming) {
    return { row: existing, tookIncoming: false, preventedRegression: false };
  }
  const ex = existing as SantriKegiatanDetailRow;
  const inc = incoming as SantriKegiatanDetailRow;

  const exNote = typeof ex.catatan === 'string' && ex.catatan.trim() ? ex.catatan.trim() : null;
  const incNote = typeof inc.catatan === 'string' && inc.catatan.trim() ? inc.catatan.trim() : null;

  // Aturan mutlak max-wins: status "sudah" tidak pernah boleh diturunkan ke "belum"
  if (ex.status === 'sudah' && inc.status !== 'sudah') {
    return {
      row: {
        ...inc,
        status: 'sudah',
        waktuPengisian: ex.waktuPengisian ?? inc.waktuPengisian ?? null,
        catatan: exNote || incNote || null,
        tidakDilaksanakan: false,
        alasanSingkat: null,
        uzurExempt: false,
      },
      tookIncoming: false,
      preventedRegression: true,
    };
  }
  if (inc.status === 'sudah' && ex.status !== 'sudah') {
    return {
      row: {
        ...inc,
        catatan: incNote || exNote || null,
      },
      tookIncoming: true,
      preventedRegression: false,
    };
  }
  if (ex.status === 'sudah' && inc.status === 'sudah') {
    const exMs = parseEpochSafe(ex.waktuPengisian);
    const incMs = parseEpochSafe(inc.waktuPengisian);
    const bestTime =
      ex.waktuPengisian && inc.waktuPengisian
        ? exMs > 0 && incMs > 0
          ? exMs <= incMs
            ? ex.waktuPengisian
            : inc.waktuPengisian
          : ex.waktuPengisian
        : ex.waktuPengisian || inc.waktuPengisian || null;
    const mergedNote = incNote || exNote || null;
    return {
      row: {
        ...inc,
        status: 'sudah',
        waktuPengisian: bestTime,
        catatan: mergedNote,
        tidakDilaksanakan: false,
        alasanSingkat: null,
        uzurExempt: false,
      },
      tookIncoming: bestTime !== ex.waktuPengisian || mergedNote !== exNote,
      preventedRegression: false,
    };
  }

  // Keduanya "belum": pertahankan catatan alasan (mis. "Sakit") & penanda uzur bila incoming kosong
  const mergedNote = incNote || exNote || null;
  const mergedTidakDilaksanakan = Boolean(inc.tidakDilaksanakan || ex.tidakDilaksanakan);
  const mergedAlasan = inc.alasanSingkat || ex.alasanSingkat || null;
  const mergedUzurExempt = Boolean(inc.uzurExempt || ex.uzurExempt);
  return {
    row: {
      ...inc,
      catatan: mergedNote,
      tidakDilaksanakan: mergedTidakDilaksanakan,
      alasanSingkat: mergedAlasan,
      uzurExempt: mergedUzurExempt,
    },
    tookIncoming: Boolean(incNote && !exNote),
    preventedRegression: Boolean(
      (exNote && !incNote) ||
        (ex.tidakDilaksanakan && !inc.tidakDilaksanakan) ||
        (ex.uzurExempt && !inc.uzurExempt)
    ),
  };
}

function mergeRiwayatPerTanggal(
  existing: SantriKegiatanMonitorRow['riwayatPerTanggal'],
  incoming: SantriKegiatanMonitorRow['riwayatPerTanggal']
): SantriKegiatanMonitorRow['riwayatPerTanggal'] {
  const byDate = new Map<string, SantriKegiatanMonitorRow['riwayatPerTanggal'][number]>();
  for (const r of Array.isArray(existing) ? existing : []) {
    if (r?.tanggal) byDate.set(r.tanggal, r);
  }
  for (const r of Array.isArray(incoming) ? incoming : []) {
    if (!r?.tanggal) continue;
    const prev = byDate.get(r.tanggal);
    if (!prev) {
      byDate.set(r.tanggal, r);
      continue;
    }
    if (r.sudah > prev.sudah) {
      byDate.set(r.tanggal, r);
    } else if (r.sudah === prev.sudah) {
      const prevMs = parseEpochSafe(prev.waktuTerakhir);
      const nextMs = parseEpochSafe(r.waktuTerakhir);
      if (nextMs >= prevMs) {
        byDate.set(r.tanggal, r);
      }
    }
  }
  return Array.from(byDate.values()).sort((a, b) => b.tanggal.localeCompare(a.tanggal));
}

function mergeSantriReportMaxWins(
  existing: SantriKegiatanMonitorRow | undefined,
  incoming: SantriKegiatanMonitorRow | undefined
): { row: SantriKegiatanMonitorRow; improved: boolean; preventedRegression: boolean } {
  if (!existing && incoming) {
    return { row: incoming, improved: true, preventedRegression: false };
  }
  if (existing && !incoming) {
    return { row: existing, improved: false, preventedRegression: true };
  }
  const ex = existing as SantriKegiatanMonitorRow;
  const inc = incoming as SantriKegiatanMonitorRow;

  const exDetail = Array.isArray(ex.detailHarian) ? ex.detailHarian : [];
  const incDetail = Array.isArray(inc.detailHarian) ? inc.detailHarian : [];
  const itemOrder: string[] = [];
  const exByKey = new Map<string, SantriKegiatanDetailRow>();
  const incByKey = new Map<string, SantriKegiatanDetailRow>();

  for (const d of exDetail) {
    const k = String(d?.kegiatanId ?? '').trim();
    if (!k) continue;
    exByKey.set(k, d);
    if (!itemOrder.includes(k)) itemOrder.push(k);
  }
  for (const d of incDetail) {
    const k = String(d?.kegiatanId ?? '').trim();
    if (!k) continue;
    incByKey.set(k, d);
    if (!itemOrder.includes(k)) itemOrder.push(k);
  }

  let preventedRegression = false;
  let improved = false;
  const mergedDetail: SantriKegiatanDetailRow[] = [];
  for (const k of itemOrder) {
    const res = mergeDetailHarianItemMaxWins(exByKey.get(k), incByKey.get(k));
    mergedDetail.push(res.row);
    if (res.preventedRegression) preventedRegression = true;
    if (res.tookIncoming && res.row.status === 'sudah' && exByKey.get(k)?.status !== 'sudah') {
      improved = true;
    }
  }

  const totalKegiatan = Math.max(
    mergedDetail.length,
    typeof inc.totalKegiatan === 'number' ? inc.totalKegiatan : 0,
    typeof ex.totalKegiatan === 'number' ? ex.totalKegiatan : 0
  );
  const sudahFromDetail = mergedDetail.filter((d) => d.status === 'sudah').length;
  const sudahSelesai = Math.max(
    sudahFromDetail,
    typeof ex.sudahSelesai === 'number' ? ex.sudahSelesai : 0,
    typeof inc.sudahSelesai === 'number' ? inc.sudahSelesai : 0
  );
  if (sudahSelesai > (ex.sudahSelesai ?? 0)) {
    improved = true;
  }
  if ((inc.sudahSelesai ?? 0) < (ex.sudahSelesai ?? 0)) {
    preventedRegression = true;
  }
  const belumSelesai = Math.max(0, totalKegiatan - sudahSelesai);
  const persentase = computeLiburanPercentage(sudahSelesai, totalKegiatan);
  const jumlahUzur = mergedDetail.filter((d) => d.uzurExempt).length;
  const jumlahTidakDilaksanakan = mergedDetail.filter((d) => d.tidakDilaksanakan).length;

  const filledTimes = mergedDetail
    .filter((d) => d.status === 'sudah' && d.waktuPengisian)
    .map((d) => d.waktuPengisian as string)
    .sort();
  const waktuPengisianTerakhir =
    filledTimes.length > 0
      ? filledTimes[filledTimes.length - 1]
      : inc.waktuPengisianTerakhir || ex.waktuPengisianTerakhir || null;

  const mergedRiwayat = mergeRiwayatPerTanggal(ex.riwayatPerTanggal, inc.riwayatPerTanggal);

  return {
    row: {
      ...inc,
      sudahSelesai,
      belumSelesai,
      totalKegiatan,
      persentase,
      sudahMengisiTanggalIni: sudahSelesai > 0 || Boolean(ex.sudahMengisiTanggalIni) || Boolean(inc.sudahMengisiTanggalIni),
      waktuPengisianTerakhir,
      uzurHariIni: Boolean(inc.uzurHariIni || ex.uzurHariIni),
      uzurCatatan:
        (typeof inc.uzurCatatan === 'string' && inc.uzurCatatan.trim() ? inc.uzurCatatan.trim() : null) ||
        (typeof ex.uzurCatatan === 'string' && ex.uzurCatatan.trim() ? ex.uzurCatatan.trim() : null) ||
        null,
      jumlahUzur,
      jumlahTidakDilaksanakan,
      detailHarian: mergedDetail,
      riwayatPerTanggal: mergedRiwayat,
    },
    improved,
    preventedRegression,
  };
}

/**
 * Union merge max-wins per (santri_id + item_key) untuk tanggal yang sama.
 * Tidak pernah menurunkan status "sudah" menjadi "belum" dan tidak pernah
 * menimpa snapshot berisi dengan array kosong/lebih kecil.
 */
export function mergeLiburanMonitoringResponses(
  existing: MonitoringLiburanResponse | null | undefined,
  incoming: MonitoringLiburanResponse | null | undefined
): {
  merged: MonitoringLiburanResponse;
  improved: boolean;
  preventedRegression: boolean;
} {
  if (!incoming) {
    if (existing) {
      return { merged: existing, improved: false, preventedRegression: true };
    }
    throw new Error('Tidak ada data monitoring liburan untuk digabungkan.');
  }
  if (!existing) {
    const incReports = Array.isArray(incoming.santriReports) ? incoming.santriReports : [];
    const badge = computeLiburanBadgeCount(incReports);
    return {
      merged: {
        ...incoming,
        santriReports: incReports,
        ringkasan: {
          totalSantriLiburan: badge.totalSantriLiburan,
          santriSudahMengisi: badge.santriSudahMengisi,
          santriBelumMengisi: badge.santriBelumMengisi,
          persentasePelaksanaan: badge.persentasePelaksanaan,
        },
      },
      improved: true,
      preventedRegression: false,
    };
  }

  const existingDate = normalizeDateKey(existing.tanggalTerpilih);
  const incomingDate = normalizeDateKey(incoming.tanggalTerpilih);
  const exReports = Array.isArray(existing.santriReports) ? existing.santriReports : [];
  const incReports = Array.isArray(incoming.santriReports) ? incoming.santriReports : [];
  const exMaster = Array.isArray(existing.kegiatanMaster) ? existing.kegiatanMaster : [];
  const incMaster = Array.isArray(incoming.kegiatanMaster) ? incoming.kegiatanMaster : [];

  // Jangan timpa data yang ada dengan payload benar-benar kosong
  if (incReports.length === 0 && incMaster.length === 0 && (exReports.length > 0 || exMaster.length > 0)) {
    return { merged: existing, improved: false, preventedRegression: true };
  }

  // Jangan gabungkan silang antar tanggal yang berbeda
  if (existingDate && incomingDate && existingDate !== incomingDate) {
    const badge = computeLiburanBadgeCount(incReports);
    return {
      merged: {
        ...incoming,
        santriReports: incReports,
        ringkasan: {
          totalSantriLiburan: badge.totalSantriLiburan,
          santriSudahMengisi: badge.santriSudahMengisi,
          santriBelumMengisi: badge.santriBelumMengisi,
          persentasePelaksanaan: badge.persentasePelaksanaan,
        },
      },
      improved: true,
      preventedRegression: false,
    };
  }

  const exByKey = new Map<string, SantriKegiatanMonitorRow>();
  const exByNis = new Map<string, SantriKegiatanMonitorRow>();
  const incByKey = new Map<string, SantriKegiatanMonitorRow>();
  const order: string[] = [];

  for (const r of exReports) {
    const k = normalizeSantriLookupKey(r);
    if (!k) continue;
    exByKey.set(k, r);
    const nis = String(r.nis ?? '').trim();
    if (nis) exByNis.set(nis, r);
    if (!order.includes(k)) order.push(k);
  }
  for (const r of incReports) {
    const k = normalizeSantriLookupKey(r);
    if (!k) continue;
    incByKey.set(k, r);
    if (!order.includes(k)) order.push(k);
  }

  let improved = false;
  let preventedRegression = false;
  const mergedReports: SantriKegiatanMonitorRow[] = [];
  const matchedExistingKeys = new Set<string>();

  for (const k of order) {
    if (matchedExistingKeys.has(k) && !incByKey.has(k)) continue;
    const incRow = incByKey.get(k);
    const exRow =
      exByKey.get(k) ?? (incRow?.nis ? exByNis.get(String(incRow.nis).trim()) : undefined);
    if (exRow) {
      matchedExistingKeys.add(normalizeSantriLookupKey(exRow));
    }
    const res = mergeSantriReportMaxWins(exRow, incRow);
    mergedReports.push(res.row);
    if (res.improved) improved = true;
    if (res.preventedRegression) preventedRegression = true;
  }

  const finalMaster = incMaster.length >= exMaster.length ? incMaster : exMaster;
  if (incMaster.length < exMaster.length) {
    preventedRegression = true;
  }

  const badge = computeLiburanBadgeCount(mergedReports);
  return {
    merged: {
      ...existing,
      ...incoming,
      kegiatanMaster: finalMaster,
      santriReports: mergedReports,
      ringkasan: {
        totalSantriLiburan: badge.totalSantriLiburan,
        santriSudahMengisi: badge.santriSudahMengisi,
        santriBelumMengisi: badge.santriBelumMengisi,
        persentasePelaksanaan: badge.persentasePelaksanaan,
      },
    },
    improved,
    preventedRegression,
  };
}

function parseEnvelope(raw: string | null): LiburanSnapshotEnvelope | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LiburanSnapshotEnvelope>;
    const tanggal = normalizeDateKey(parsed?.tanggal || parsed?.data?.tanggalTerpilih);
    if (!tanggal || !parsed?.data || typeof parsed.data !== 'object') {
      return null;
    }
    const santriReports = Array.isArray(parsed.santriReports)
      ? parsed.santriReports
      : Array.isArray(parsed.data.santriReports)
      ? parsed.data.santriReports
      : [];
    const badgeCount =
      parsed.badgeCount && typeof parsed.badgeCount.totalSantriLiburan === 'number'
        ? parsed.badgeCount
        : computeLiburanBadgeCount(santriReports);
    const ui: LiburanSnapshotUiState = {
      subTab: parsed.ui?.subTab === 'jadwal' ? 'jadwal' : 'monitoring',
      fillFilter:
        parsed.ui?.fillFilter === 'sudah' || parsed.ui?.fillFilter === 'belum'
          ? parsed.ui.fillFilter
          : 'semua',
      search: typeof parsed.ui?.search === 'string' ? parsed.ui.search : '',
    };
    const savedAt = typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt)
      ? parsed.savedAt
      : 0;
    const savedAtIso =
      typeof parsed.savedAtIso === 'string' && parsed.savedAtIso
        ? parsed.savedAtIso
        : savedAt > 0
        ? new Date(savedAt).toISOString()
        : '';

    return {
      tanggal,
      savedAt,
      savedAtIso,
      ui,
      badgeCount,
      santriReports,
      data: {
        ...parsed.data,
        tanggalTerpilih: tanggal,
        santriReports,
        ringkasan: {
          totalSantriLiburan: badgeCount.totalSantriLiburan,
          santriSudahMengisi: badgeCount.santriSudahMengisi,
          santriBelumMengisi: badgeCount.santriBelumMengisi,
          persentasePelaksanaan: badgeCount.persentasePelaksanaan,
        },
      },
    };
  } catch {
    return null;
  }
}

function readEnvelopeByKey(key: string): LiburanSnapshotEnvelope | null {
  const local = getStorageSafe('local');
  const session = getStorageSafe('session');
  const fromLocal = parseEnvelope(local?.getItem(key) ?? null);
  const fromSession = parseEnvelope(session?.getItem(key) ?? null);
  if (fromLocal && fromSession) {
    return fromLocal.savedAt >= fromSession.savedAt ? fromLocal : fromSession;
  }
  return fromLocal ?? fromSession ?? null;
}

function writeEnvelopeToStorage(envelope: LiburanSnapshotEnvelope): void {
  const key = getLiburanSnapshotKey(envelope.tanggal);
  let serialized: string;
  try {
    serialized = JSON.stringify(envelope);
  } catch {
    return;
  }
  const local = getStorageSafe('local');
  const session = getStorageSafe('session');
  try {
    local?.setItem(key, serialized);
    local?.setItem(LIBURAN_SNAPSHOT_LATEST_DATE_KEY, envelope.tanggal);
  } catch {
    // Abaikan jika localStorage penuh; tetap simpan ke sessionStorage
  }
  try {
    session?.setItem(key, serialized);
    session?.setItem(LIBURAN_SNAPSHOT_LATEST_DATE_KEY, envelope.tanggal);
  } catch {
    // Abaikan jika sessionStorage penuh
  }
}

function findNewestSnapshotAcrossStorage(): LiburanSnapshotEnvelope | null {
  let best: LiburanSnapshotEnvelope | null = null;
  for (const kind of ['local', 'session'] as const) {
    const store = getStorageSafe(kind);
    if (!store) continue;
    try {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (!key || !key.startsWith(LIBURAN_SNAPSHOT_KEY_PREFIX)) continue;
        const candidate = parseEnvelope(store.getItem(key));
        if (!candidate) continue;
        if (!best) {
          best = candidate;
          continue;
        }
        const bestChecked = best.badgeCount.totalCheckedItems;
        const candChecked = candidate.badgeCount.totalCheckedItems;
        if (
          candidate.savedAt > best.savedAt ||
          (candidate.savedAt === best.savedAt && candChecked > bestChecked)
        ) {
          best = candidate;
        }
      }
    } catch {
      // Abaikan
    }
  }
  return best;
}

/**
 * Membaca snapshot terakhir (last-known-good) secara sinkron.
 * - Jika `tanggal` diberikan, membaca `alhikam_liburan_snapshot_YYYY-MM-DD`.
 * - Jika kosong, membaca pointer tanggal terakhir atau snapshot terbaru yang tersimpan.
 */
export function readLiburanSnapshot(tanggal?: string | null): LiburanSnapshotEnvelope | null {
  const cleanDate = normalizeDateKey(tanggal);
  if (cleanDate) {
    return readEnvelopeByKey(getLiburanSnapshotKey(cleanDate));
  }

  const local = getStorageSafe('local');
  const session = getStorageSafe('session');
  const pointerDate = normalizeDateKey(
    local?.getItem(LIBURAN_SNAPSHOT_LATEST_DATE_KEY) ??
      session?.getItem(LIBURAN_SNAPSHOT_LATEST_DATE_KEY)
  );
  if (pointerDate) {
    const env = readEnvelopeByKey(getLiburanSnapshotKey(pointerDate));
    if (env) return env;
  }

  return findNewestSnapshotAcrossStorage();
}

/**
 * Menyimpan snapshot terbaru dengan aturan max-wins terhadap snapshot tanggal yang sama
 * di storage agar data yang sudah tersimpan tidak pernah mundur/hilang.
 */
export function writeLiburanSnapshot(
  incoming: MonitoringLiburanResponse,
  uiPatch?: Partial<LiburanSnapshotUiState>
): LiburanSnapshotEnvelope | null {
  const tanggal = normalizeDateKey(incoming?.tanggalTerpilih);
  if (!tanggal) return null;

  const existing = readEnvelopeByKey(getLiburanSnapshotKey(tanggal));
  const { merged } = mergeLiburanMonitoringResponses(existing?.data ?? null, incoming);
  const now = Date.now();
  const nextUi: LiburanSnapshotUiState = {
    subTab: uiPatch?.subTab ?? existing?.ui.subTab ?? getDefaultUiState().subTab,
    fillFilter: uiPatch?.fillFilter ?? existing?.ui.fillFilter ?? getDefaultUiState().fillFilter,
    search: typeof uiPatch?.search === 'string' ? uiPatch.search : existing?.ui.search ?? '',
  };
  const badgeCount = computeLiburanBadgeCount(merged.santriReports);
  const envelope: LiburanSnapshotEnvelope = {
    tanggal,
    savedAt: now,
    savedAtIso: new Date(now).toISOString(),
    ui: nextUi,
    badgeCount,
    santriReports: merged.santriReports,
    data: merged,
  };
  writeEnvelopeToStorage(envelope);
  return envelope;
}

/**
 * Memperbarui tab/filter/pencarian terakhir pada snapshot tanggal aktif
 * tanpa mengubah array santriReports dan tanpa memicu fetch jaringan.
 */
export function updateLiburanSnapshotUiState(
  tanggal: string | null | undefined,
  uiPatch: Partial<LiburanSnapshotUiState>
): void {
  const cleanDate = normalizeDateKey(tanggal);
  if (!cleanDate) return;
  const existing = readEnvelopeByKey(getLiburanSnapshotKey(cleanDate));
  if (!existing) return;
  const nextUi: LiburanSnapshotUiState = {
    subTab: uiPatch.subTab ?? existing.ui.subTab,
    fillFilter: uiPatch.fillFilter ?? existing.ui.fillFilter,
    search: typeof uiPatch.search === 'string' ? uiPatch.search : existing.ui.search ?? '',
  };
  if (
    nextUi.subTab === existing.ui.subTab &&
    nextUi.fillFilter === existing.ui.fillFilter &&
    nextUi.search === existing.ui.search
  ) {
    return;
  }
  const now = Date.now();
  writeEnvelopeToStorage({
    ...existing,
    savedAt: now,
    savedAtIso: new Date(now).toISOString(),
    ui: nextUi,
  });
}

/**
 * Merekonsiliasi data masuk dari jaringan dengan snapshot storage + state aktif
 * menggunakan max-wins per (santri_id + item_key). Bila data jaringan kosong
 * atau lebih sedikit, snapshot storage dipertahankan utuh.
 */
export function reconcileIncomingLiburanData(
  incoming: MonitoringLiburanResponse | null | undefined,
  currentInState?: MonitoringLiburanResponse | null
): {
  data: MonitoringLiburanResponse | null;
  snapshot: LiburanSnapshotEnvelope | null;
  keptSnapshot: boolean;
} {
  const incomingDate = normalizeDateKey(incoming?.tanggalTerpilih);
  if (!incoming || !incomingDate) {
    const fallbackSnap = readLiburanSnapshot(currentInState?.tanggalTerpilih);
    return {
      data: fallbackSnap?.data ?? currentInState ?? null,
      snapshot: fallbackSnap,
      keptSnapshot: true,
    };
  }

  const stored = readEnvelopeByKey(getLiburanSnapshotKey(incomingDate));
  const sameDateState =
    currentInState && normalizeDateKey(currentInState.tanggalTerpilih) === incomingDate
      ? currentInState
      : null;

  let baseline: MonitoringLiburanResponse | null = stored?.data ?? null;
  if (sameDateState) {
    baseline = baseline
      ? mergeLiburanMonitoringResponses(baseline, sameDateState).merged
      : sameDateState;
  }

  const { merged, improved, preventedRegression } = mergeLiburanMonitoringResponses(
    baseline,
    incoming
  );

  const incLen = Array.isArray(incoming.santriReports) ? incoming.santriReports.length : 0;
  // Bila payload jaringan kosong/parsial lebih sedikit dari snapshot valid & tidak membawa perbaikan baru, pertahankan snapshot lama apa adanya
  if (
    stored &&
    stored.santriReports.length > 0 &&
    (incLen === 0 || (incLen < stored.santriReports.length && !improved) || (preventedRegression && !improved && incLen <= stored.santriReports.length))
  ) {
    return {
      data: stored.data,
      snapshot: stored,
      keptSnapshot: true,
    };
  }

  const savedEnvelope = writeLiburanSnapshot(merged, stored?.ui);
  return {
    data: savedEnvelope?.data ?? merged,
    snapshot: savedEnvelope,
    keptSnapshot: preventedRegression && !improved,
  };
}
