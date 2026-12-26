/**
 * Domain backend routes for Akademik & Administrasi Kelas/Jadwal:
 * - /hafalan*
 * - /nilai*
 * - /rapor* & /rapor-config
 * - /absensi*
 * - /kelas*, /asrama-kamar, /daerah-asrama*, /kamar-asrama*, /laporan-pembelajaran
 * - /jadwal-harian*, /jenjang*, /mata-pelajaran*, /jadwal-pelajaran*
 *
 * One-way DAG: imports only from ./core, ../defaultSeedData, ../../shared/relations, ../../shared/types.
 */

import { appendLogToSheets } from '../sheetsAdapter';
import {
  createDefaultRaporConfig,
  getJakartaNowIso,
  type PortalStoreState,
} from '../defaultSeedData';
import {
  jadwalBelongsToKelas,
  kamarBelongsToDaerah,
  kelasBelongsToJenjang,
  normalizeRefId,
  normalizeTextKey,
  santriBelongsToDaerah,
  santriBelongsToKamar,
  santriBelongsToKelas,
} from '../../shared/relations';
import {
  normalizeTahfidzStatus,
  normalizeTargetJuzValue,
  userHasRole,
  type AbsensiRecord,
  type HafalanRecord,
  type JadwalPelajaranItem,
  type JenjangRecord,
  type KelasRecord,
  type LaporanPembelajaranRecord,
  type MataPelajaranRecord,
  type NilaiRecord,
  type RaporConfig,
  type RaporSantriRecord,
  type SikapRapor,
  type TahfidzStatus,
  type UserAccount,
} from '../../shared/types';
import {
  BackendHttpError,
  REALTIME_SYNC_EVENT,
  ROUTE_NOT_HANDLED,
  addAuditLog,
  captureCollectionSnapshot,
  cleanStr,
  genId,
  getScopedSantriIds,
  isSupabaseConfigured,
  persistOrThrow,
  refreshCollectionsFromSupabase,
  requireRole,
} from './core';

export const HANDLER_NOT_MATCHED = ROUTE_NOT_HANDLED;

export interface AkademikRouteContext {
  store: PortalStoreState;
  method: string;
  route: string;
  body: Record<string, unknown>;
  user: UserAccount;
}

export function normalizeRaporConfig(raw: unknown): RaporConfig {
  const base = createDefaultRaporConfig();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<RaporConfig>;
  return {
    namaMadrasah:
      typeof r.namaMadrasah === 'string' && r.namaMadrasah.trim()
        ? r.namaMadrasah.trim()
        : base.namaMadrasah,
    subjudulKop:
      typeof r.subjudulKop === 'string' && r.subjudulKop.trim()
        ? r.subjudulKop.trim()
        : base.subjudulKop,
    alamatKop:
      typeof r.alamatKop === 'string' ? r.alamatKop.trim() : base.alamatKop,
    tahunPelajaran:
      typeof r.tahunPelajaran === 'string' && r.tahunPelajaran.trim()
        ? r.tahunPelajaran.trim()
        : base.tahunPelajaran,
    semester:
      typeof r.semester === 'string' && r.semester.trim()
        ? r.semester.trim()
        : base.semester,
    kotaTanggalTtd:
      typeof r.kotaTanggalTtd === 'string' && r.kotaTanggalTtd.trim()
        ? r.kotaTanggalTtd.trim()
        : base.kotaTanggalTtd,
    kepalaMadrasahNama:
      typeof r.kepalaMadrasahNama === 'string' && r.kepalaMadrasahNama.trim()
        ? r.kepalaMadrasahNama.trim()
        : base.kepalaMadrasahNama,
    kepalaMadrasahNip:
      typeof r.kepalaMadrasahNip === 'string' ? r.kepalaMadrasahNip.trim() : '',
    diperbaruiOleh:
      typeof r.diperbaruiOleh === 'string' && r.diperbaruiOleh.trim()
        ? r.diperbaruiOleh.trim()
        : base.diperbaruiOleh,
    diperbaruiPada:
      typeof r.diperbaruiPada === 'string' && r.diperbaruiPada.trim()
        ? r.diperbaruiPada.trim()
        : base.diperbaruiPada,
  };
}

export function computePredikatNilai(nilaiAkhir: number): NilaiRecord['predikat'] {
  if (nilaiAkhir >= 88) return 'A';
  if (nilaiAkhir >= 80) return 'B+';
  if (nilaiAkhir >= 72) return 'B';
  if (nilaiAkhir >= 65) return 'C+';
  return 'C';
}

export async function handleAkademikRoutes<T>(
  ctx: AkademikRouteContext
): Promise<T | typeof HANDLER_NOT_MATCHED> {
  const { store, method, route, body, user } = ctx;

  // -------------------------------------------------------------------------
  // HAFALAN / TAHFIDZ ROUTES
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/hafalan') {
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.hafalan.filter((h) => scopedIds.includes(h.santriId))
      : store.hafalan;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/hafalan') {
    requireRole(user, ['santri', 'asatidz']);
    const santriId =
      user.role === 'santri' ? user.santriId || '' : cleanStr(body.santriId, 60);
    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }

    const juz = Number(body.juz);
    const surah = cleanStr(body.surah, 80);
    const ayatMulai = Number(body.ayatMulai);
    const ayatSelesai = Number(body.ayatSelesai);
    const jenisSetoran = body.jenisSetoran === 'Murajaah' ? 'Murajaah' : 'Ziyadah';
    const catatan = cleanStr(body.catatan, 240);

    if (
      !Number.isInteger(juz) ||
      juz < 1 ||
      juz > 30 ||
      !surah ||
      !Number.isInteger(ayatMulai) ||
      !Number.isInteger(ayatSelesai) ||
      ayatMulai < 1 ||
      ayatSelesai < ayatMulai
    ) {
      throw new BackendHttpError(
        'Data juz (1–30), nama surah, dan rentang ayat tidak valid.',
        400
      );
    }

    const isAsatidz = userHasRole(user, 'asatidz');
    const allowedPredikat: HafalanRecord['predikat'][] = [
      'Mumtaz',
      'Jayyid Jiddan',
      'Jayyid',
      'Perlu Murajaah',
    ];
    const predikatInput = cleanStr(body.predikat, 30) as HafalanRecord['predikat'];

    const dirtyHafalan = isAsatidz && juz > santri.capaianJuz ? ['hafalan', 'santri'] : ['hafalan'];
    const snapshotHafalan = captureCollectionSnapshot(store, dirtyHafalan);

    const record: HafalanRecord = {
      id: genId('hfl'),
      santriId: santri.id,
      namaSantri: santri.nama,
      juz,
      surah,
      ayatMulai,
      ayatSelesai,
      tanggal: new Date().toISOString().slice(0, 10),
      jenisSetoran,
      ustadzPenguji: isAsatidz ? user.nama : 'Menunggu Verifikasi Asatidz',
      predikat:
        isAsatidz && allowedPredikat.includes(predikatInput) ? predikatInput : 'Menunggu Uji',
      statusVerifikasi: isAsatidz ? 'terverifikasi' : 'menunggu',
      catatan:
        catatan ||
        (isAsatidz ? 'Diverifikasi langsung saat halaqah.' : 'Dicatat mandiri oleh santri.'),
    };

    store.hafalan.unshift(record);
    if (isAsatidz && juz > santri.capaianJuz) {
      santri.capaianJuz = juz;
    }
    await persistOrThrow(store, dirtyHafalan, snapshotHafalan, 'Menyimpan setoran hafalan');
    return { data: record } as T;
  }

  const hafalanPatchMatch = route.match(/^\/hafalan\/([^/]+)$/);
  if (method === 'PATCH' && hafalanPatchMatch) {
    requireRole(user, ['asatidz']);
    const id = decodeURIComponent(hafalanPatchMatch[1]);
    const target = store.hafalan.find((h) => h.id === id);
    if (!target) {
      throw new BackendHttpError('Catatan hafalan tidak ditemukan.', 404);
    }

    const allowedPredikat: HafalanRecord['predikat'][] = [
      'Mumtaz',
      'Jayyid Jiddan',
      'Jayyid',
      'Perlu Murajaah',
    ];
    const predikat = cleanStr(body.predikat, 30) as HafalanRecord['predikat'];
    if (!allowedPredikat.includes(predikat)) {
      throw new BackendHttpError('Predikat penilaian hafalan tidak valid.', 400);
    }

    const santri = store.santri.find((s) => s.id === target.santriId);
    const dirtyHafalanPatch =
      santri && predikat !== 'Perlu Murajaah' && target.juz > santri.capaianJuz
        ? ['hafalan', 'santri']
        : ['hafalan'];
    const snapshotHafalanPatch = captureCollectionSnapshot(store, dirtyHafalanPatch);

    target.predikat = predikat;
    target.statusVerifikasi = 'terverifikasi';
    target.ustadzPenguji = user.nama;
    if (typeof body.catatan === 'string' && body.catatan.trim()) {
      target.catatan = cleanStr(body.catatan, 240);
    }

    if (santri && predikat !== 'Perlu Murajaah' && target.juz > santri.capaianJuz) {
      santri.capaianJuz = target.juz;
    }

    await persistOrThrow(
      store,
      dirtyHafalanPatch,
      snapshotHafalanPatch,
      'Menyimpan verifikasi hafalan'
    );
    return { data: target } as T;
  }

  const hafalanTargetSantriMatch = route.match(/^\/hafalan\/target\/santri\/([^/]+)$/);
  if (method === 'PATCH' && hafalanTargetSantriMatch) {
    requireRole(user, ['asatidz', 'pengurus', 'superadmin']);
    const id = decodeURIComponent(hafalanTargetSantriMatch[1]);
    const santri = store.santri.find((s) => s.id === id);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }

    const requestedStatus = normalizeTahfidzStatus(body.tahfidzStatus);
    const rawTarget = body.targetJuz;
    const trimmedRaw = typeof rawTarget === 'string' ? rawTarget.trim().replace(',', '.') : rawTarget;
    const isClearing =
      requestedStatus === 'non_tahfidz' ||
      requestedStatus === 'belum_diatur' ||
      trimmedRaw === null ||
      trimmedRaw === undefined ||
      trimmedRaw === '' ||
      trimmedRaw === 0 ||
      trimmedRaw === '0';
    const parsedTarget = isClearing ? null : normalizeTargetJuzValue(trimmedRaw);
    if (!isClearing && parsedTarget === null) {
      throw new BackendHttpError(
        'Target juz harus antara 0,5 hingga 30, atau kosongkan untuk menghapus target.',
        400
      );
    }

    const finalStatus: TahfidzStatus =
      requestedStatus === 'non_tahfidz'
        ? 'non_tahfidz'
        : parsedTarget !== null
        ? 'aktif'
        : 'belum_diatur';

    const snapshotSantri = captureCollectionSnapshot(store, ['santri']);
    santri.targetJuz = parsedTarget;
    santri.targetJuzExplicit = parsedTarget !== null;
    santri.tahfidzStatus = finalStatus;
    await persistOrThrow(store, ['santri'], snapshotSantri, 'Menyimpan target hafalan santri');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'santri' } }));
    }
    return { data: santri } as T;
  }

  if (method === 'PUT' && route === '/hafalan/target/bulk') {
    requireRole(user, ['asatidz', 'pengurus', 'superadmin']);
    const scope = cleanStr(body.scope, 20);
    const requestedStatus = normalizeTahfidzStatus(body.tahfidzStatus);
    const rawTarget = body.targetJuz;
    const trimmedRaw = typeof rawTarget === 'string' ? rawTarget.trim().replace(',', '.') : rawTarget;
    const isClearing =
      requestedStatus === 'non_tahfidz' ||
      requestedStatus === 'belum_diatur' ||
      trimmedRaw === null ||
      trimmedRaw === undefined ||
      trimmedRaw === '' ||
      trimmedRaw === 0 ||
      trimmedRaw === '0';
    const parsedTarget = isClearing ? null : normalizeTargetJuzValue(trimmedRaw);
    if (!isClearing && parsedTarget === null) {
      throw new BackendHttpError(
        'Target juz harus antara 0,5 hingga 30, atau kosongkan untuk menghapus target.',
        400
      );
    }
    const finalStatus: TahfidzStatus =
      requestedStatus === 'non_tahfidz'
        ? 'non_tahfidz'
        : parsedTarget !== null
        ? 'aktif'
        : 'belum_diatur';
    const applyToSantri = body.applyToSantri === true;

    if (scope === 'kelas') {
      const kelasId = cleanStr(body.kelasId, 80);
      const targetKelas = store.kelas.find((k) => k.id === kelasId);
      if (!targetKelas) {
        throw new BackendHttpError('Kelas/halaqah tidak ditemukan.', 404);
      }
      const dirtyKeys = applyToSantri ? ['kelas', 'santri'] : ['kelas'];
      const snapshot = captureCollectionSnapshot(store, dirtyKeys);
      targetKelas.targetJuz = parsedTarget;
      targetKelas.targetJuzExplicit = parsedTarget !== null;
      targetKelas.tahfidzStatus = finalStatus;
      let updatedSantriCount = 0;
      if (applyToSantri) {
        const kelasNamaKey = (targetKelas.namaKelas ?? '').trim().toLowerCase();
        for (const s of store.santri) {
          if (
            s.kelasId === targetKelas.id ||
            (kelasNamaKey && (s.namaKelas ?? '').trim().toLowerCase() === kelasNamaKey)
          ) {
            s.targetJuz = parsedTarget;
            s.targetJuzExplicit = parsedTarget !== null;
            s.tahfidzStatus = finalStatus;
            updatedSantriCount += 1;
          }
        }
      }
      await persistOrThrow(store, dirtyKeys, snapshot, 'Menyimpan target hafalan kelas');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'kelas' } }));
      }
      return {
        data: targetKelas,
        updatedSantriCount,
        message:
          finalStatus === 'non_tahfidz'
            ? applyToSantri
              ? `Kelas ${targetKelas.namaKelas} diatur Non-Tahfidz (${updatedSantriCount} santri ikut diperbarui).`
              : `Kelas ${targetKelas.namaKelas} diatur Non-Tahfidz.`
            : parsedTarget === null
            ? applyToSantri
              ? `Target hafalan kelas ${targetKelas.namaKelas} dikosongkan (${updatedSantriCount} santri ikut dikosongkan).`
              : `Target hafalan kelas ${targetKelas.namaKelas} berhasil dikosongkan.`
            : applyToSantri
            ? `Target hafalan kelas ${targetKelas.namaKelas} diatur ${parsedTarget} Juz (${updatedSantriCount} santri ikut diperbarui).`
            : `Target hafalan kelas ${targetKelas.namaKelas} diatur ${parsedTarget} Juz.`,
      } as T;
    }

    if (scope === 'jenjang') {
      const jenjangId = cleanStr(body.jenjangId, 80);
      const targetJenjang = store.jenjang.find((j) => j.id === jenjangId);
      if (!targetJenjang) {
        throw new BackendHttpError('Jenjang tidak ditemukan.', 404);
      }
      const dirtyKeys = applyToSantri ? ['jenjang', 'santri'] : ['jenjang'];
      const snapshot = captureCollectionSnapshot(store, dirtyKeys);
      targetJenjang.targetJuz = parsedTarget;
      targetJenjang.targetJuzExplicit = parsedTarget !== null;
      targetJenjang.tahfidzStatus = finalStatus;
      let updatedSantriCount = 0;
      if (applyToSantri) {
        const namaKey = (targetJenjang.namaJenjang ?? '').trim().toLowerCase();
        const kodeKey = (targetJenjang.kode ?? '').trim().toLowerCase();
        for (const s of store.santri) {
          const sj = (s.jenjang ?? '').trim().toLowerCase();
          if (sj && (sj === namaKey || sj === kodeKey)) {
            s.targetJuz = parsedTarget;
            s.targetJuzExplicit = parsedTarget !== null;
            s.tahfidzStatus = finalStatus;
            updatedSantriCount += 1;
          }
        }
      }
      await persistOrThrow(store, dirtyKeys, snapshot, 'Menyimpan target hafalan jenjang');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'jenjang' } }));
      }
      return {
        data: targetJenjang,
        updatedSantriCount,
        message:
          finalStatus === 'non_tahfidz'
            ? applyToSantri
              ? `Jenjang ${targetJenjang.namaJenjang} diatur Non-Tahfidz (${updatedSantriCount} santri ikut diperbarui).`
              : `Jenjang ${targetJenjang.namaJenjang} diatur Non-Tahfidz.`
            : parsedTarget === null
            ? applyToSantri
              ? `Target hafalan jenjang ${targetJenjang.namaJenjang} dikosongkan (${updatedSantriCount} santri ikut dikosongkan).`
              : `Target hafalan jenjang ${targetJenjang.namaJenjang} berhasil dikosongkan.`
            : applyToSantri
            ? `Target hafalan jenjang ${targetJenjang.namaJenjang} diatur ${parsedTarget} Juz (${updatedSantriCount} santri ikut diperbarui).`
            : `Target hafalan jenjang ${targetJenjang.namaJenjang} diatur ${parsedTarget} Juz.`,
      } as T;
    }

    throw new BackendHttpError('Cakupan pengaturan target massal tidak valid.', 400);
  }

  // -------------------------------------------------------------------------
  // NILAI, RAPOR & ABSENSI ROUTES
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/nilai') {
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.nilai.filter((n) => scopedIds.includes(n.santriId))
      : store.nilai;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/nilai') {
    requireRole(user, ['asatidz']);
    const santriId = cleanStr(body.santriId, 60);
    const mataPelajaran = cleanStr(body.mataPelajaran, 100);
    const kategoriRaw = cleanStr(body.kategori, 20);
    const nilaiTugas = Number(body.nilaiTugas);
    const nilaiUjian = Number(body.nilaiUjian);
    const catatan = cleanStr(body.catatan, 240);

    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }
    if (
      !mataPelajaran ||
      Number.isNaN(nilaiTugas) ||
      Number.isNaN(nilaiUjian) ||
      nilaiTugas < 0 ||
      nilaiTugas > 100 ||
      nilaiUjian < 0 ||
      nilaiUjian > 100
    ) {
      throw new BackendHttpError('Mata pelajaran dan nilai (0–100) wajib valid.', 400);
    }

    const kategori: NilaiRecord['kategori'] =
      kategoriRaw === 'Tahfidz' || kategoriRaw === 'Umum' || kategoriRaw === 'Kitab Kuning'
        ? kategoriRaw
        : 'Diniyah';
    const nilaiAkhir = Math.round(nilaiTugas * 0.4 + nilaiUjian * 0.6);
    const snapshotNilai = captureCollectionSnapshot(store, ['nilai']);

    const record: NilaiRecord = {
      id: genId('nil'),
      santriId: santri.id,
      namaSantri: santri.nama,
      kelasId: santri.kelasId,
      mataPelajaran,
      kategori,
      nilaiTugas,
      nilaiUjian,
      nilaiAkhir,
      predikat: computePredikatNilai(nilaiAkhir),
      semester: 'Ganjil 2026/2027',
      ustadzNama: user.nama,
      catatan: catatan || 'Penilaian semester berjalan.',
    };

    store.nilai.unshift(record);
    await persistOrThrow(store, ['nilai'], snapshotNilai, 'Menyimpan nilai santri');
    return { data: record } as T;
  }

  if (method === 'POST' && route === '/nilai/batch') {
    requireRole(user, ['asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['nilai', 'kelas', 'santri', 'mataPelajaran'],
        true
      );
    }
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 60));
    const mataPelajaran = cleanStr(body.mataPelajaran, 100);
    const kategoriRaw = cleanStr(body.kategori, 20);
    const kelas = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelas) {
      throw new BackendHttpError('Kelas / Halaqah tidak ditemukan.', 404);
    }
    if (!mataPelajaran) {
      throw new BackendHttpError('Mata pelajaran / kitab wajib dipilih.', 400);
    }
    const kategori: NilaiRecord['kategori'] =
      kategoriRaw === 'Tahfidz' || kategoriRaw === 'Umum'
        ? kategoriRaw
        : 'Diniyah';

    const rawEntries = Array.isArray(body.entries)
      ? (body.entries as Record<string, unknown>[])
      : [];
    if (rawEntries.length === 0) {
      throw new BackendHttpError(
        'Minimal 1 nilai santri (0–100) harus diisi sebelum menyimpan.',
        400
      );
    }
    if (rawEntries.length > 300) {
      throw new BackendHttpError('Maksimal 300 santri per penyimpanan nilai kelas.', 400);
    }

    const snapshotBatchNilai = captureCollectionSnapshot(store, ['nilai', 'auditLogs']);
    const savedRecords: NilaiRecord[] = [];
    for (const entry of rawEntries) {
      const santriId = normalizeRefId(cleanStr(entry?.santriId, 60));
      const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
      if (!santri) continue;

      const rawNilai =
        entry?.nilai !== undefined && entry?.nilai !== null && String(entry.nilai).trim() !== ''
          ? Number(entry.nilai)
          : NaN;
      const rawTugas =
        entry?.nilaiTugas !== undefined &&
        entry?.nilaiTugas !== null &&
        String(entry.nilaiTugas).trim() !== ''
          ? Number(entry.nilaiTugas)
          : rawNilai;
      const rawUjian =
        entry?.nilaiUjian !== undefined &&
        entry?.nilaiUjian !== null &&
        String(entry.nilaiUjian).trim() !== ''
          ? Number(entry.nilaiUjian)
          : rawNilai;

      if (
        Number.isNaN(rawTugas) ||
        Number.isNaN(rawUjian) ||
        rawTugas < 0 ||
        rawTugas > 100 ||
        rawUjian < 0 ||
        rawUjian > 100
      ) {
        throw new BackendHttpError(`Nilai untuk ${santri.nama} harus antara 0 hingga 100.`, 400);
      }

      const nilaiTugas = Math.round(rawTugas);
      const nilaiUjian = Math.round(rawUjian);
      const nilaiAkhir = !Number.isNaN(rawNilai)
        ? Math.round(rawNilai)
        : Math.round(nilaiTugas * 0.4 + nilaiUjian * 0.6);
      const catatan = cleanStr(entry?.catatan, 240);

      const existingIdx = store.nilai.findIndex(
        (n) =>
          normalizeRefId(n.santriId) === normalizeRefId(santri.id) &&
          normalizeTextKey(n.mataPelajaran) === normalizeTextKey(mataPelajaran)
      );

      const record: NilaiRecord = {
        id: existingIdx >= 0 ? store.nilai[existingIdx].id : genId('nil'),
        santriId: santri.id,
        namaSantri: santri.nama,
        kelasId: kelas.id || santri.kelasId,
        mataPelajaran,
        kategori,
        nilaiTugas,
        nilaiUjian,
        nilaiAkhir,
        predikat: computePredikatNilai(nilaiAkhir),
        semester: existingIdx >= 0 ? store.nilai[existingIdx].semester : 'Ganjil 2026/2027',
        ustadzNama: user.nama,
        catatan: catatan || 'Penilaian semester berjalan.',
      };

      if (existingIdx >= 0) {
        store.nilai.splice(existingIdx, 1);
      }
      store.nilai.unshift(record);
      savedRecords.push(record);
    }

    if (savedRecords.length === 0) {
      throw new BackendHttpError('Tidak ada santri valid untuk disimpan.', 400);
    }

    addAuditLog(store, {
      aksi: 'SIMPAN_NILAI_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${kelas.namaKelas} · ${mataPelajaran} (${kategori})`,
      detail: `Menyimpan nilai ${savedRecords.length} santri kelas ${kelas.namaKelas} oleh ${user.nama}.`,
      status: 'berhasil',
    });

    await persistOrThrow(store, ['nilai', 'auditLogs'], snapshotBatchNilai, 'Menyimpan nilai kelas');
    return { data: savedRecords } as T;
  }

  if (method === 'GET' && route === '/rapor') {
    if (!Array.isArray(store.raporSantri)) {
      store.raporSantri = [];
    }
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.raporSantri.filter((r) => scopedIds.includes(r.santriId))
      : store.raporSantri;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/rapor') {
    requireRole(user, ['asatidz', 'pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['raporSantri', 'santri', 'kelas', 'raporConfig'], true);
    }
    if (!Array.isArray(store.raporSantri)) {
      store.raporSantri = [];
    }
    const santriId = normalizeRefId(cleanStr(body.santriId, 60));
    const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
    if (!santri) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }
    const cfg = normalizeRaporConfig(store.raporConfig);
    const tahunPelajaran = cleanStr(body.tahunPelajaran, 40) || cfg.tahunPelajaran;
    const semester = cleanStr(body.semester, 30) || cfg.semester;
    const validSikap: SikapRapor[] = ['Sangat Baik (A)', 'Baik (B)', 'Kurang (C)'];
    const rawSikap = cleanStr(body.sikap, 30);
    const sikap: SikapRapor = validSikap.includes(rawSikap as SikapRapor)
      ? (rawSikap as SikapRapor)
      : 'Baik (B)';
    const catatanWaliKelas = cleanStr(body.catatanWaliKelas, 800);
    const waliKelasNama = cleanStr(body.waliKelasNama, 100);
    const kelasId = cleanStr(body.kelasId, 60) || santri.kelasId;

    const snapshotRapor = captureCollectionSnapshot(store, ['raporSantri', 'auditLogs']);
    const existingIdx = store.raporSantri.findIndex(
      (r) =>
        normalizeRefId(r.santriId) === normalizeRefId(santri.id) &&
        normalizeTextKey(r.tahunPelajaran) === normalizeTextKey(tahunPelajaran) &&
        normalizeTextKey(r.semester) === normalizeTextKey(semester)
    );
    const record: RaporSantriRecord = {
      id: existingIdx >= 0 ? store.raporSantri[existingIdx].id : genId('rpr'),
      santriId: santri.id,
      kelasId,
      tahunPelajaran,
      semester,
      sikap,
      catatanWaliKelas,
      waliKelasNama: waliKelasNama || undefined,
      diperbaruiOleh: user.nama,
      diperbaruiPada: getJakartaNowIso(),
    };
    if (existingIdx >= 0) {
      store.raporSantri[existingIdx] = record;
    } else {
      store.raporSantri.unshift(record);
    }
    addAuditLog(store, {
      aksi: 'SIMPAN_RAPOR_SANTRI',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${santri.nama} (${tahunPelajaran} · ${semester})`,
      detail: `Menyimpan sikap "${sikap}" dan catatan wali kelas untuk rapor santri.`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['raporSantri', 'auditLogs'], snapshotRapor, 'Menyimpan data rapor santri');
    return { data: record } as T;
  }

  if (method === 'GET' && route === '/rapor-config') {
    const normalized = normalizeRaporConfig(store.raporConfig);
    store.raporConfig = normalized;
    return { data: normalized } as T;
  }

  if (method === 'PUT' && route === '/rapor-config') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['raporConfig'], true);
    }
    const snapshotCfg = captureCollectionSnapshot(store, ['raporConfig', 'auditLogs']);
    const current = normalizeRaporConfig(store.raporConfig);
    const nextCfg: RaporConfig = {
      namaMadrasah: cleanStr(body.namaMadrasah, 120) || current.namaMadrasah,
      subjudulKop:
        body.subjudulKop !== undefined ? cleanStr(body.subjudulKop, 160) : current.subjudulKop,
      alamatKop:
        body.alamatKop !== undefined ? cleanStr(body.alamatKop, 200) : current.alamatKop,
      tahunPelajaran: cleanStr(body.tahunPelajaran, 40) || current.tahunPelajaran,
      semester: cleanStr(body.semester, 30) || current.semester,
      kotaTanggalTtd:
        body.kotaTanggalTtd !== undefined
          ? cleanStr(body.kotaTanggalTtd, 80)
          : current.kotaTanggalTtd,
      kepalaMadrasahNama:
        cleanStr(body.kepalaMadrasahNama, 120) || current.kepalaMadrasahNama,
      kepalaMadrasahNip:
        body.kepalaMadrasahNip !== undefined
          ? cleanStr(body.kepalaMadrasahNip, 60)
          : current.kepalaMadrasahNip,
      diperbaruiOleh: user.nama,
      diperbaruiPada: getJakartaNowIso(),
    };
    store.raporConfig = nextCfg;
    addAuditLog(store, {
      aksi: 'UBAH_KONFIGURASI_RAPOR',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${nextCfg.namaMadrasah} (${nextCfg.tahunPelajaran})`,
      detail: `Memperbarui kop madrasah, tahun pelajaran, dan kepala madrasah rapor (${nextCfg.kepalaMadrasahNama}).`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['raporConfig', 'auditLogs'],
      snapshotCfg,
      'Menyimpan pengaturan rapor madrasah'
    );
    return { data: nextCfg } as T;
  }

  if (method === 'GET' && route === '/absensi') {
    const scopedIds = getScopedSantriIds(user);
    const list = scopedIds
      ? store.absensi.filter((a) => scopedIds.includes(a.santriId))
      : store.absensi;
    return { data: list } as T;
  }

  if (method === 'POST' && route === '/absensi') {
    requireRole(user, ['asatidz', 'pengurus']);
    const santriId = cleanStr(body.santriId, 60);
    const kelasId = cleanStr(body.kelasId, 60);
    const tanggal = cleanStr(body.tanggal, 20) || new Date().toISOString().slice(0, 10);
    const sesi = cleanStr(body.sesi, 60) || 'Halaqah Subuh';
    const status = cleanStr(body.status, 20) as AbsensiRecord['status'];
    const keterangan = cleanStr(body.keterangan, 200);

    const santri = store.santri.find((s) => s.id === santriId);
    const kelas = store.kelas.find((k) => k.id === kelasId) ?? store.kelas[0];
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }
    if (!['hadir', 'izin', 'sakit', 'alpa'].includes(status)) {
      throw new BackendHttpError('Status kehadiran tidak valid.', 400);
    }

    const snapshotAbsensi = captureCollectionSnapshot(store, ['absensi']);
    const record: AbsensiRecord = {
      id: genId('abs'),
      santriId: santri.id,
      namaSantri: santri.nama,
      kelasId: kelas?.id || santri.kelasId || 'kls-01',
      namaKelas: kelas?.namaKelas || santri.namaKelas || 'Kelas Umum',
      tanggal,
      sesi,
      status,
      keterangan: keterangan || '-',
      dicatatOleh: user.nama,
    };

    store.absensi.unshift(record);
    await persistOrThrow(store, ['absensi'], snapshotAbsensi, 'Menyimpan absensi');
    appendLogToSheets('attendance_logs', {
      id: genId('att'),
      ts: getJakartaNowIso(),
      actor: user.nama || user.id || 'sistem',
      role: user.role || 'sistem',
      action: 'SIMPAN_ABSENSI',
      key: `${record.santriId}|${record.tanggal}|${record.kelasId}`,
      meta: {
        absensiId: record.id,
        santriId: record.santriId,
        namaSantri: record.namaSantri,
        kelasId: record.kelasId,
        namaKelas: record.namaKelas,
        tanggal: record.tanggal,
        sesi: record.sesi,
        status: record.status,
        keterangan: record.keterangan,
      },
    });
    return { data: record } as T;
  }

  if (method === 'POST' && route === '/absensi/batch') {
    requireRole(user, ['asatidz', 'pengurus']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['absensi', 'kelas', 'santri', 'mataPelajaran'],
        true
      );
    }
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 60));
    const tanggal = cleanStr(body.tanggal, 20) || new Date().toISOString().slice(0, 10);
    const kitabId = normalizeRefId(cleanStr(body.kitabId, 60));
    const namaKitabInput = cleanStr(body.namaKitab, 120);
    const kitabObj = kitabId
      ? store.mataPelajaran.find((m) => normalizeRefId(m.id) === kitabId)
      : undefined;
    const namaKitab = namaKitabInput || kitabObj?.namaPelajaran || 'Pembelajaran Kelas';
    const kelas = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelas) {
      throw new BackendHttpError('Kelas / Halaqah tidak ditemukan.', 404);
    }

    const rawEntries = Array.isArray(body.entries)
      ? (body.entries as Record<string, unknown>[])
      : [];
    if (rawEntries.length === 0) {
      throw new BackendHttpError('Daftar kehadiran santri tidak boleh kosong.', 400);
    }
    if (rawEntries.length > 300) {
      throw new BackendHttpError('Maksimal 300 santri per penyimpanan absensi kelas.', 400);
    }

    const waktuCatat =
      cleanStr(body.waktuCatat, 20) ||
      `${new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date())} WIB`;

    const snapshotBatch = captureCollectionSnapshot(store, ['absensi', 'auditLogs']);
    const savedRecords: AbsensiRecord[] = [];
    for (const entry of rawEntries) {
      const santriId = normalizeRefId(cleanStr(entry?.santriId, 60));
      const status = cleanStr(entry?.status, 20) as AbsensiRecord['status'];
      const keteranganRaw = cleanStr(entry?.keterangan, 200);
      const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
      if (!santri) continue;
      if (!['hadir', 'izin', 'sakit', 'alpa'].includes(status)) {
        throw new BackendHttpError(`Status kehadiran untuk ${santri.nama} tidak valid.`, 400);
      }

      const existingIdx = store.absensi.findIndex(
        (a) =>
          normalizeRefId(a.santriId) === normalizeRefId(santri.id) &&
          normalizeRefId(a.kelasId) === normalizeRefId(kelas.id) &&
          a.tanggal === tanggal &&
          normalizeTextKey(a.namaKitab || a.sesi) === normalizeTextKey(namaKitab)
      );

      const record: AbsensiRecord = {
        id: existingIdx >= 0 ? store.absensi[existingIdx].id : genId('abs'),
        santriId: santri.id,
        namaSantri: santri.nama,
        kelasId: kelas.id,
        namaKelas: kelas.namaKelas,
        tanggal,
        sesi: namaKitab,
        kitabId: kitabObj?.id || (kitabId || undefined),
        namaKitab,
        waktuCatat,
        status,
        keterangan: status === 'hadir' ? '-' : keteranganRaw || '-',
        dicatatOleh: user.nama,
      };

      if (existingIdx >= 0) {
        store.absensi.splice(existingIdx, 1);
      }
      store.absensi.unshift(record);
      savedRecords.push(record);
    }

    if (savedRecords.length === 0) {
      throw new BackendHttpError('Tidak ada santri valid untuk disimpan.', 400);
    }

    const hadirCount = savedRecords.filter((r) => r.status === 'hadir').length;
    const izinCount = savedRecords.filter((r) => r.status === 'izin').length;
    const sakitCount = savedRecords.filter((r) => r.status === 'sakit').length;
    const alpaCount = savedRecords.filter((r) => r.status === 'alpa').length;

    addAuditLog(store, {
      aksi: 'SIMPAN_ABSENSI_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${kelas.namaKelas} · ${namaKitab}`,
      detail: `Absensi ${tanggal} (${waktuCatat}) oleh ${user.nama}: ${hadirCount} Hadir, ${izinCount} Izin, ${sakitCount} Sakit, ${alpaCount} Alpa.`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['absensi', 'auditLogs'],
      snapshotBatch,
      'Menyimpan absensi kelas'
    );
    appendLogToSheets('attendance_logs', {
      id: genId('att'),
      ts: getJakartaNowIso(),
      actor: user.nama || user.id || 'sistem',
      role: user.role || 'sistem',
      action: 'SIMPAN_ABSENSI_KELAS',
      key: `${kelas.id}|${tanggal}|${kitabObj?.id || kitabId || namaKitab}`,
      meta: {
        kelasId: kelas.id,
        namaKelas: kelas.namaKelas,
        tanggal,
        waktuCatat,
        kitabId: kitabObj?.id || kitabId || null,
        namaKitab,
        totalSantri: savedRecords.length,
        rekap: {
          hadir: hadirCount,
          izin: izinCount,
          sakit: sakitCount,
          alpa: alpaCount,
        },
      },
    });
    return { data: savedRecords, waktuCatat } as T;
  }

  // -------------------------------------------------------------------------
  // MASTER KELAS, ASRAMA, KAMAR & LAPORAN PEMBELAJARAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/kelas') {
    return { data: store.kelas } as T;
  }

  if (method === 'POST' && route === '/kelas') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kelas'], true);
    }
    const namaKelas = cleanStr(body.namaKelas, 100);
    const program = cleanStr(body.program, 80);
    const ustadzNama = cleanStr(body.ustadzNama, 100);
    const waliKelas = cleanStr(body.waliKelas, 100);
    const mapelIds = Array.isArray(body.mapelIds)
      ? body.mapelIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
      : undefined;
    const jadwal = cleanStr(body.jadwal, 100);
    const ruang = cleanStr(body.ruang, 80);
    const kapasitasNum = Number(body.kapasitas);
    const kapasitas =
      body.kapasitas !== undefined &&
      body.kapasitas !== null &&
      body.kapasitas !== '' &&
      Number.isFinite(kapasitasNum) &&
      kapasitasNum > 0
        ? Math.max(1, Math.min(500, Math.round(kapasitasNum)))
        : undefined;

    if (!namaKelas) {
      throw new BackendHttpError('Nama Kelas / Halaqah wajib diisi.', 400);
    }

    if (
      store.kelas.some(
        (k) =>
          normalizeTextKey(k.namaKelas) === normalizeTextKey(namaKelas) &&
          normalizeTextKey(k.program || '') === normalizeTextKey(program || '')
      )
    ) {
      throw new BackendHttpError(
        `Kelas / Halaqah "${namaKelas}"${program ? ` (${program})` : ''} sudah ada di data master.`,
        409
      );
    }

    const snapshotKelas = captureCollectionSnapshot(store, ['kelas', 'auditLogs']);
    const created: KelasRecord = {
      id: genId('kls'),
      namaKelas,
      program,
      ...(kapasitas !== undefined ? { kapasitas } : {}),
      ...(ustadzNama ? { ustadzId: user.id, ustadzNama } : {}),
      ...(waliKelas ? { waliKelas } : {}),
      ...(mapelIds && mapelIds.length > 0 ? { mapelIds } : {}),
      ...(jadwal ? { jadwal } : {}),
      ...(ruang ? { ruang } : {}),
    };
    store.kelas.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: created.program ? `${created.namaKelas} (${created.program})` : created.namaKelas,
      detail: `Menambahkan master kelas/halaqah${created.kapasitas ? ` kapasitas ${created.kapasitas} santri` : ''}.`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['kelas', 'auditLogs'], snapshotKelas, 'Menambah kelas');
    return { data: created } as T;
  }

  if (method === 'POST' && route === '/kelas/bulk-import') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const rawRows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
    if (rawRows.length === 0) {
      throw new BackendHttpError('Tidak ada baris data kelas untuk diimpor.', 400);
    }
    if (rawRows.length > 500) {
      throw new BackendHttpError('Maksimal 500 baris data kelas per sekali impor.', 400);
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kelas'], true);
    }

    const snapshotKelasBulk = captureCollectionSnapshot(store, ['kelas', 'auditLogs']);
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];
    const affected: KelasRecord[] = [];

    for (let i = 0; i < rawRows.length; i += 1) {
      const row = rawRows[i] || {};
      const rowNum = i + 2;
      const namaKelas = cleanStr(row.namaKelas, 100);
      if (!namaKelas) {
        skipped += 1;
        errors.push(`Baris ${rowNum}: Nama Kelas / Halaqah kosong.`);
        continue;
      }
      const program = cleanStr(row.program, 80);
      const capNum = Number(row.kapasitas);
      const kapasitas =
        row.kapasitas !== undefined &&
        row.kapasitas !== null &&
        row.kapasitas !== '' &&
        Number.isFinite(capNum) &&
        capNum > 0
          ? Math.max(1, Math.min(500, Math.round(capNum)))
          : undefined;

      const existing = store.kelas.find(
        (k) => normalizeTextKey(k.namaKelas) === normalizeTextKey(namaKelas)
      );
      if (existing) {
        if (program) existing.program = program;
        if (kapasitas !== undefined) existing.kapasitas = kapasitas;
        updated += 1;
        affected.push(existing);
      } else {
        const created: KelasRecord = {
          id: genId('kls'),
          namaKelas,
          program,
          ...(kapasitas !== undefined ? { kapasitas } : {}),
        };
        store.kelas.push(created);
        inserted += 1;
        affected.push(created);
      }
    }

    addAuditLog(store, {
      aksi: 'IMPOR_KELAS_MASSAL',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${inserted + updated} Kelas`,
      detail: `Impor massal kelas: ${inserted} ditambah, ${updated} diperbarui, ${skipped} dilewati.`,
      status: inserted + updated > 0 ? 'berhasil' : 'peringatan',
    });
    await persistOrThrow(
      store,
      ['kelas', 'auditLogs'],
      snapshotKelasBulk,
      'Menyimpan impor data kelas'
    );
    return {
      inserted,
      updated,
      skipped,
      errors: errors.slice(0, 20),
      data: affected,
    } as T;
  }

  const kelasIdMatch = route.match(/^\/kelas\/([^/]+)$/);
  if (method === 'PATCH' && kelasIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['kelas', 'santri', 'jadwalPelajaran', 'absensi', 'laporanPembelajaran'],
        true
      );
    }
    const id = decodeURIComponent(kelasIdMatch[1]);
    const target = store.kelas.find((k) => normalizeRefId(k.id) === normalizeRefId(id));
    if (!target) {
      throw new BackendHttpError('Data kelas/halaqah tidak ditemukan.', 404);
    }

    const nextNamaKelas =
      typeof body.namaKelas === 'string' && body.namaKelas.trim()
        ? cleanStr(body.namaKelas, 100)
        : target.namaKelas;
    const nextProgram =
      body.program !== undefined ? cleanStr(body.program, 80) : target.program;

    if (
      store.kelas.some(
        (k) =>
          k.id !== target.id &&
          normalizeTextKey(k.namaKelas) === normalizeTextKey(nextNamaKelas) &&
          normalizeTextKey(k.program || '') === normalizeTextKey(nextProgram || '')
      )
    ) {
      throw new BackendHttpError(
        `Kelas / Halaqah "${nextNamaKelas}"${nextProgram ? ` (${nextProgram})` : ''} sudah digunakan.`,
        409
      );
    }

    const snapshotKelasPatch = captureCollectionSnapshot(store, [
      'kelas',
      'santri',
      'jadwalPelajaran',
      'absensi',
      'laporanPembelajaran',
      'auditLogs',
    ]);
    const prevKelasRef = { id: target.id, namaKelas: target.namaKelas };

    target.namaKelas = nextNamaKelas;
    target.program = nextProgram;
    if (body.ustadzNama !== undefined) {
      const u = cleanStr(body.ustadzNama, 100);
      target.ustadzNama = u || undefined;
    }
    if (body.waliKelas !== undefined) {
      const w = cleanStr(body.waliKelas, 100);
      target.waliKelas = w || undefined;
    }
    if (body.mapelIds !== undefined) {
      if (Array.isArray(body.mapelIds)) {
        const cleaned = body.mapelIds.filter(
          (mid): mid is string => typeof mid === 'string' && mid.trim() !== ''
        );
        target.mapelIds = cleaned.length > 0 ? cleaned : undefined;
      } else {
        target.mapelIds = undefined;
      }
    }
    if (body.jadwal !== undefined) {
      const j = cleanStr(body.jadwal, 100);
      target.jadwal = j || undefined;
    }
    if (body.ruang !== undefined) {
      const r = cleanStr(body.ruang, 80);
      target.ruang = r || undefined;
    }
    if (body.kapasitas !== undefined) {
      if (body.kapasitas === null || body.kapasitas === '') {
        target.kapasitas = undefined;
      } else {
        const cap = Number(body.kapasitas);
        if (!Number.isNaN(cap) && cap > 0) {
          target.kapasitas = Math.max(1, Math.min(500, Math.round(cap)));
        } else {
          target.kapasitas = undefined;
        }
      }
    }

    for (const s of store.santri) {
      if (santriBelongsToKelas(s, prevKelasRef, store.kelas)) {
        s.kelasId = target.id;
        s.namaKelas = target.namaKelas;
      }
    }
    for (const j of store.jadwalPelajaran) {
      if (jadwalBelongsToKelas(j, prevKelasRef, store.kelas)) {
        j.kelasId = target.id;
        j.namaKelas = target.namaKelas;
      }
    }
    for (const a of store.absensi) {
      if (
        normalizeRefId(a.kelasId) === normalizeRefId(target.id) ||
        (!normalizeRefId(a.kelasId) &&
          normalizeTextKey(a.namaKelas) === normalizeTextKey(prevKelasRef.namaKelas))
      ) {
        a.kelasId = target.id;
        a.namaKelas = target.namaKelas;
      }
    }
    for (const l of store.laporanPembelajaran) {
      if (
        normalizeRefId(l.kelasId) === normalizeRefId(target.id) ||
        (!normalizeRefId(l.kelasId) &&
          normalizeTextKey(l.namaKelas) === normalizeTextKey(prevKelasRef.namaKelas))
      ) {
        l.kelasId = target.id;
        l.namaKelas = target.namaKelas;
      }
    }

    addAuditLog(store, {
      aksi: 'UBAH_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: target.program ? `${target.namaKelas} (${target.program})` : target.namaKelas,
      detail: 'Memperbarui data master kelas/halaqah dan menyinkronkan kelas terkait.',
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['kelas', 'santri', 'jadwalPelajaran', 'absensi', 'laporanPembelajaran', 'auditLogs'],
      snapshotKelasPatch,
      'Memperbarui kelas'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && kelasIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kelas', 'santri'], true);
    }
    const id = decodeURIComponent(kelasIdMatch[1]);
    const idx = store.kelas.findIndex((k) => normalizeRefId(k.id) === normalizeRefId(id));
    if (idx === -1) {
      throw new BackendHttpError('Data kelas/halaqah tidak ditemukan.', 404);
    }
    const snapshotKelasDel = captureCollectionSnapshot(store, ['kelas', 'santri', 'auditLogs']);
    const [removed] = store.kelas.splice(idx, 1);
    let touchedSantri = false;
    for (const s of store.santri) {
      if (normalizeRefId(s.kelasId) === normalizeRefId(removed.id)) {
        s.kelasId = '';
        touchedSantri = true;
      }
    }
    addAuditLog(store, {
      aksi: 'HAPUS_KELAS',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: removed.program ? `${removed.namaKelas} (${removed.program})` : removed.namaKelas,
      detail: 'Menghapus data master kelas/halaqah.',
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      touchedSantri ? ['kelas', 'santri', 'auditLogs'] : ['kelas', 'auditLogs'],
      snapshotKelasDel,
      'Menghapus kelas'
    );
    return { deleted: removed } as T;
  }

  if (method === 'GET' && route === '/asrama-kamar') {
    return {
      daerah: store.daerahAsrama,
      kamar: store.kamarAsrama,
    } as T;
  }

  if (method === 'POST' && route === '/daerah-asrama') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['daerahAsrama'], true);
    }
    const namaDaerah = cleanStr(body.namaDaerah, 80);
    const komplek: 'Putra' | 'Putri' = body.komplek === 'Putri' ? 'Putri' : 'Putra';
    const pembinaDaerah = cleanStr(body.pembinaDaerah, 100) || user.nama;

    if (!namaDaerah) {
      throw new BackendHttpError('Nama Daerah / Asrama wajib diisi.', 400);
    }
    if (
      store.daerahAsrama.some(
        (d) => normalizeTextKey(d.namaDaerah) === normalizeTextKey(namaDaerah)
      )
    ) {
      throw new BackendHttpError(
        `Daerah / Asrama "${namaDaerah}" sudah terdaftar di data master.`,
        409
      );
    }

    const snapshotDaerah = captureCollectionSnapshot(store, ['daerahAsrama', 'auditLogs']);
    const created = {
      id: genId('drh'),
      namaDaerah,
      komplek,
      pembinaDaerah,
    };
    store.daerahAsrama.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_DAERAH_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.namaDaerah} (${created.komplek})`,
      detail: `Menambahkan master daerah/asrama dengan pembina ${created.pembinaDaerah}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['daerahAsrama', 'auditLogs'],
      snapshotDaerah,
      'Menambah daerah asrama'
    );
    return { data: created } as T;
  }

  const daerahIdMatch = route.match(/^\/daerah-asrama\/([^/]+)$/);
  if (method === 'PATCH' && daerahIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['daerahAsrama', 'kamarAsrama', 'santri'],
        true
      );
    }
    const id = decodeURIComponent(daerahIdMatch[1]);
    const target = store.daerahAsrama.find((d) => normalizeRefId(d.id) === normalizeRefId(id));
    if (!target) {
      throw new BackendHttpError('Daerah / Asrama tidak ditemukan.', 404);
    }
    const nextName =
      typeof body.namaDaerah === 'string' && body.namaDaerah.trim()
        ? cleanStr(body.namaDaerah, 80)
        : target.namaDaerah;

    if (
      store.daerahAsrama.some(
        (d) =>
          d.id !== target.id && normalizeTextKey(d.namaDaerah) === normalizeTextKey(nextName)
      )
    ) {
      throw new BackendHttpError(
        `Nama Daerah / Asrama "${nextName}" sudah digunakan asrama lain.`,
        409
      );
    }

    const snapshotDaerahPatch = captureCollectionSnapshot(store, [
      'daerahAsrama',
      'kamarAsrama',
      'santri',
      'auditLogs',
    ]);
    const prevDaerahSnapshot = { id: target.id, namaDaerah: target.namaDaerah };

    target.namaDaerah = nextName;
    if (body.komplek === 'Putra' || body.komplek === 'Putri') {
      target.komplek = body.komplek;
    }
    if (typeof body.pembinaDaerah === 'string' && body.pembinaDaerah.trim()) {
      target.pembinaDaerah = cleanStr(body.pembinaDaerah, 100);
    }
    for (const k of store.kamarAsrama) {
      if (kamarBelongsToDaerah(k, prevDaerahSnapshot, store.daerahAsrama)) {
        k.daerahId = target.id;
        k.namaDaerah = target.namaDaerah;
      }
    }
    for (const s of store.santri) {
      if (santriBelongsToDaerah(s, prevDaerahSnapshot, store.daerahAsrama)) {
        s.daerahId = target.id;
        s.asrama = target.namaDaerah;
      }
    }
    addAuditLog(store, {
      aksi: 'UBAH_DAERAH_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.namaDaerah} (${target.komplek})`,
      detail: 'Memperbarui master daerah/asrama dan menyinkronkan kamar serta santri terkait.',
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['daerahAsrama', 'kamarAsrama', 'santri', 'auditLogs'],
      snapshotDaerahPatch,
      'Memperbarui daerah asrama'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && daerahIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['daerahAsrama', 'kamarAsrama', 'santri'],
        true
      );
    }
    const id = decodeURIComponent(daerahIdMatch[1]);
    const idx = store.daerahAsrama.findIndex((d) => normalizeRefId(d.id) === normalizeRefId(id));
    if (idx === -1) {
      throw new BackendHttpError('Daerah / Asrama tidak ditemukan.', 404);
    }
    const snapshotDaerahDel = captureCollectionSnapshot(store, [
      'daerahAsrama',
      'kamarAsrama',
      'santri',
      'auditLogs',
    ]);
    const allDaerahBefore = [...store.daerahAsrama];
    const [removed] = store.daerahAsrama.splice(idx, 1);
    const removedKamarIds = new Set<string>();
    store.kamarAsrama = store.kamarAsrama.filter((k) => {
      const belongs = kamarBelongsToDaerah(k, removed, allDaerahBefore);
      if (belongs) removedKamarIds.add(normalizeRefId(k.id));
      return !belongs;
    });
    let touchedSantri = false;
    for (const s of store.santri) {
      if (
        santriBelongsToDaerah(s, removed, allDaerahBefore) ||
        (s.kamarId && removedKamarIds.has(normalizeRefId(s.kamarId)))
      ) {
        s.daerahId = undefined;
        s.kamarId = undefined;
        touchedSantri = true;
      }
    }
    addAuditLog(store, {
      aksi: 'HAPUS_DAERAH_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.namaDaerah} (${removed.komplek})`,
      detail: 'Menghapus master daerah/asrama beserta daftar kamarnya.',
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      touchedSantri
        ? ['daerahAsrama', 'kamarAsrama', 'santri', 'auditLogs']
        : ['daerahAsrama', 'kamarAsrama', 'auditLogs'],
      snapshotDaerahDel,
      'Menghapus daerah asrama'
    );
    return { deleted: removed } as T;
  }

  if (method === 'POST' && route === '/kamar-asrama') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['daerahAsrama', 'kamarAsrama'], true);
    }
    const daerahId = normalizeRefId(cleanStr(body.daerahId, 60));
    const namaKamar = cleanStr(body.namaKamar, 80);
    const kapasitas = Math.max(1, Math.min(100, Number(body.kapasitas) || 12));

    const daerah = store.daerahAsrama.find((d) => normalizeRefId(d.id) === daerahId);
    if (!daerah || !namaKamar) {
      throw new BackendHttpError('Daerah / Asrama dan Nama Kamar wajib diisi.', 400);
    }
    if (
      store.kamarAsrama.some(
        (k) =>
          kamarBelongsToDaerah(k, daerah, store.daerahAsrama) &&
          normalizeTextKey(k.namaKamar) === normalizeTextKey(namaKamar)
      )
    ) {
      throw new BackendHttpError(
        `Kamar "${namaKamar}" sudah terdaftar pada asrama ${daerah.namaDaerah}.`,
        409
      );
    }

    const snapshotKamar = captureCollectionSnapshot(store, ['kamarAsrama', 'auditLogs']);
    const created = {
      id: genId('kmr'),
      daerahId: daerah.id,
      namaDaerah: daerah.namaDaerah,
      namaKamar,
      kapasitas,
    };
    store.kamarAsrama.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_KAMAR_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.namaDaerah} · Kamar ${created.namaKamar}`,
      detail: `Menambahkan master kamar asrama kapasitas ${created.kapasitas} santri.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['kamarAsrama', 'auditLogs'],
      snapshotKamar,
      'Menambah kamar asrama'
    );
    return { data: created } as T;
  }

  const kamarIdMatch = route.match(/^\/kamar-asrama\/([^/]+)$/);
  if (method === 'PATCH' && kamarIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['daerahAsrama', 'kamarAsrama', 'santri'],
        true
      );
    }
    const id = decodeURIComponent(kamarIdMatch[1]);
    const target = store.kamarAsrama.find((k) => normalizeRefId(k.id) === normalizeRefId(id));
    if (!target) {
      throw new BackendHttpError('Nama kamar tidak ditemukan.', 404);
    }
    const nextKamarName =
      typeof body.namaKamar === 'string' && body.namaKamar.trim()
        ? cleanStr(body.namaKamar, 80)
        : target.namaKamar;

    const parentDaerah = store.daerahAsrama.find((d) =>
      kamarBelongsToDaerah(target, d, store.daerahAsrama)
    );
    if (
      store.kamarAsrama.some(
        (k) =>
          k.id !== target.id &&
          (parentDaerah
            ? kamarBelongsToDaerah(k, parentDaerah, store.daerahAsrama)
            : normalizeRefId(k.daerahId) === normalizeRefId(target.daerahId)) &&
          normalizeTextKey(k.namaKamar) === normalizeTextKey(nextKamarName)
      )
    ) {
      throw new BackendHttpError(
        `Kamar "${nextKamarName}" sudah ada di asrama ${parentDaerah?.namaDaerah || target.namaDaerah}.`,
        409
      );
    }

    const snapshotKamarPatch = captureCollectionSnapshot(store, [
      'kamarAsrama',
      'santri',
      'auditLogs',
    ]);
    const prevKamarSnapshot = {
      id: target.id,
      daerahId: target.daerahId,
      namaDaerah: target.namaDaerah,
      namaKamar: target.namaKamar,
    };

    target.namaKamar = nextKamarName;
    if (parentDaerah) {
      target.daerahId = parentDaerah.id;
      target.namaDaerah = parentDaerah.namaDaerah;
    }
    if (body.kapasitas !== undefined) {
      const cap = Number(body.kapasitas);
      if (!Number.isNaN(cap) && cap > 0) target.kapasitas = Math.max(1, Math.min(100, Math.round(cap)));
    }
    for (const s of store.santri) {
      if (santriBelongsToKamar(s, prevKamarSnapshot, store.kamarAsrama)) {
        s.kamarId = target.id;
        s.daerahId = target.daerahId;
        s.asrama = target.namaDaerah;
        s.kamar = target.namaKamar;
      }
    }
    addAuditLog(store, {
      aksi: 'UBAH_KAMAR_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.namaDaerah} · Kamar ${target.namaKamar}`,
      detail: 'Memperbarui master nama/kapasitas kamar asrama dan menyinkronkan data santri.',
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['kamarAsrama', 'santri', 'auditLogs'],
      snapshotKamarPatch,
      'Memperbarui kamar asrama'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && kamarIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kamarAsrama', 'daerahAsrama', 'santri'], true);
    }
    const id = decodeURIComponent(kamarIdMatch[1]);
    const idx = store.kamarAsrama.findIndex((k) => normalizeRefId(k.id) === normalizeRefId(id));
    if (idx === -1) {
      throw new BackendHttpError('Nama kamar tidak ditemukan.', 404);
    }
    const snapshotKamarDel = captureCollectionSnapshot(store, [
      'kamarAsrama',
      'santri',
      'auditLogs',
    ]);
    const allKamarBefore = [...store.kamarAsrama];
    const [removed] = store.kamarAsrama.splice(idx, 1);
    let touchedSantri = false;
    for (const s of store.santri) {
      if (santriBelongsToKamar(s, removed, allKamarBefore)) {
        s.kamarId = undefined;
        touchedSantri = true;
      }
    }
    addAuditLog(store, {
      aksi: 'HAPUS_KAMAR_ASRAMA',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.namaDaerah} · Kamar ${removed.namaKamar}`,
      detail: 'Menghapus kamar dari master asrama.',
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      touchedSantri ? ['kamarAsrama', 'santri', 'auditLogs'] : ['kamarAsrama', 'auditLogs'],
      snapshotKamarDel,
      'Menghapus kamar asrama'
    );
    return { deleted: removed } as T;
  }

  if (method === 'GET' && route === '/laporan-pembelajaran') {
    requireRole(user, ['asatidz', 'dewan_pengasuh', 'pengurus']);
    return { data: store.laporanPembelajaran } as T;
  }

  if (method === 'POST' && route === '/laporan-pembelajaran') {
    requireRole(user, ['asatidz']);
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 60));
    const materi = cleanStr(body.materi, 200);
    const jumlahHadir = Number(body.jumlahHadir);
    const totalSantri = Number(body.totalSantri);
    const kendala = cleanStr(body.kendala, 300) || 'Tidak ada kendala berarti.';
    const rekomendasi = cleanStr(body.rekomendasi, 300) || 'Lanjutkan sesuai silabus.';

    const kelas = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelas || !materi || Number.isNaN(jumlahHadir) || Number.isNaN(totalSantri) || totalSantri < 1) {
      throw new BackendHttpError('Kelas, materi, dan data kehadiran wajib diisi.', 400);
    }

    const snapshotLaporan = captureCollectionSnapshot(store, ['laporanPembelajaran']);
    const record: LaporanPembelajaranRecord = {
      id: genId('lpr'),
      kelasId: kelas.id,
      namaKelas: kelas.namaKelas,
      tanggal: new Date().toISOString().slice(0, 10),
      materi,
      jumlahHadir: Math.min(jumlahHadir, totalSantri),
      totalSantri,
      kendala,
      rekomendasi,
      ustadzNama: user.nama,
    };

    store.laporanPembelajaran.unshift(record);
    await persistOrThrow(
      store,
      ['laporanPembelajaran'],
      snapshotLaporan,
      'Menyimpan laporan pembelajaran'
    );
    return { data: record } as T;
  }

  // -------------------------------------------------------------------------
  // JADWAL HARIAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/jadwal-harian') {
    return { data: store.jadwalHarian } as T;
  }

  if (method === 'POST' && route === '/jadwal-harian') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const waktuMulai = cleanStr(body.waktuMulai, 10);
    const waktuSelesai = cleanStr(body.waktuSelesai, 10);
    const kegiatan = cleanStr(body.kegiatan, 160);
    const bagianRaw = cleanStr(body.bagian, 20);
    const lokasi = cleanStr(body.lokasi, 100) || 'Lingkungan Pondok';
    const penanggungJawab = cleanStr(body.penanggungJawab, 100) || user.nama;

    if (!waktuMulai || !waktuSelesai || !kegiatan) {
      throw new BackendHttpError(
        'Jam mulai, jam selesai, dan nama kegiatan wajib diisi.',
        400
      );
    }

    const validBagian = ['Pagi', 'Siang', 'Sore', 'Malam'] as const;
    const bagian = validBagian.includes(bagianRaw as (typeof validBagian)[number])
      ? (bagianRaw as (typeof validBagian)[number])
      : 'Pagi';

    const snapshotJadwalHarian = captureCollectionSnapshot(store, ['jadwalHarian']);
    const created = {
      id: genId('jh'),
      waktuMulai,
      waktuSelesai,
      kegiatan,
      bagian,
      lokasi,
      penanggungJawab,
    };
    store.jadwalHarian.push(created);
    store.jadwalHarian.sort((a, b) => a.waktuMulai.localeCompare(b.waktuMulai));
    await persistOrThrow(store, ['jadwalHarian'], snapshotJadwalHarian, 'Menyimpan jadwal harian');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'jadwalHarian' } }));
    }
    return { data: created } as T;
  }

  const jadwalHarianMatch = route.match(/^\/jadwal-harian\/([^/]+)$/);
  if ((method === 'PATCH' || method === 'PUT') && jadwalHarianMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const id = decodeURIComponent(jadwalHarianMatch[1]);
    const idx = store.jadwalHarian.findIndex((j) => j.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Jadwal tidak ditemukan.', 404);
    }
    const existing = store.jadwalHarian[idx];
    const hasField = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
    const waktuMulai = hasField('waktuMulai') ? cleanStr(body.waktuMulai, 10) : existing.waktuMulai;
    const waktuSelesai = hasField('waktuSelesai')
      ? cleanStr(body.waktuSelesai, 10)
      : existing.waktuSelesai;
    const kegiatan = hasField('kegiatan') ? cleanStr(body.kegiatan, 160) : existing.kegiatan;
    const bagianRaw = hasField('bagian') ? cleanStr(body.bagian, 20) : existing.bagian;
    const lokasi = hasField('lokasi')
      ? cleanStr(body.lokasi, 100) || 'Lingkungan Pondok'
      : existing.lokasi;
    const penanggungJawab = hasField('penanggungJawab')
      ? cleanStr(body.penanggungJawab, 100) || user.nama
      : existing.penanggungJawab;

    if (!waktuMulai || !waktuSelesai || !kegiatan) {
      throw new BackendHttpError(
        'Jam mulai, jam selesai, dan nama kegiatan wajib diisi.',
        400
      );
    }

    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!timePattern.test(waktuMulai) || !timePattern.test(waktuSelesai)) {
      throw new BackendHttpError('Format jam mulai dan jam selesai harus HH:MM (24 jam).', 400);
    }

    const validBagian = ['Pagi', 'Siang', 'Sore', 'Malam'] as const;
    const bagian = validBagian.includes(bagianRaw as (typeof validBagian)[number])
      ? (bagianRaw as (typeof validBagian)[number])
      : existing.bagian;

    const snapshotJadwalHarianEdit = captureCollectionSnapshot(store, ['jadwalHarian']);
    const updated = {
      id: existing.id,
      waktuMulai,
      waktuSelesai,
      kegiatan,
      bagian,
      lokasi,
      penanggungJawab,
    };
    store.jadwalHarian[idx] = updated;
    store.jadwalHarian.sort((a, b) => a.waktuMulai.localeCompare(b.waktuMulai));
    await persistOrThrow(
      store,
      ['jadwalHarian'],
      snapshotJadwalHarianEdit,
      'Memperbarui jadwal harian'
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'jadwalHarian' } }));
    }
    return { data: updated } as T;
  }

  if (method === 'DELETE' && jadwalHarianMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const id = decodeURIComponent(jadwalHarianMatch[1]);
    const idx = store.jadwalHarian.findIndex((j) => j.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Jadwal tidak ditemukan.', 404);
    }
    const snapshotJadwalHarianDel = captureCollectionSnapshot(store, ['jadwalHarian']);
    const [removed] = store.jadwalHarian.splice(idx, 1);
    await persistOrThrow(
      store,
      ['jadwalHarian'],
      snapshotJadwalHarianDel,
      'Menghapus jadwal harian'
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, { detail: { key: 'jadwalHarian' } }));
    }
    return { deleted: removed } as T;
  }

  // -------------------------------------------------------------------------
  // MASTER JENJANG, MATA PELAJARAN & JADWAL PELAJARAN
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/jenjang') {
    const sorted = [...store.jenjang].sort((a, b) => a.urutan - b.urutan);
    return { data: sorted } as T;
  }

  if (method === 'POST' && route === '/jenjang') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jenjang'], true);
    }
    const namaJenjang = cleanStr(body.namaJenjang, 100);
    if (!namaJenjang) {
      throw new BackendHttpError('Nama jenjang pendidikan wajib diisi.', 400);
    }
    const rawKode = cleanStr(body.kode, 30);
    const kode =
      (rawKode ||
        namaJenjang
          .replace(/[^A-Za-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .toUpperCase()
          .slice(0, 12)) || `JNJ-${store.jenjang.length + 1}`;
    if (
      store.jenjang.some(
        (j) =>
          normalizeTextKey(j.namaJenjang) === normalizeTextKey(namaJenjang) ||
          normalizeTextKey(j.kode) === normalizeTextKey(kode)
      )
    ) {
      throw new BackendHttpError(
        `Jenjang "${namaJenjang}" (${kode}) sudah terdaftar di data master.`,
        409
      );
    }
    const parsedUrutan = Number(body.urutan);
    const urutan =
      !Number.isNaN(parsedUrutan) && parsedUrutan > 0
        ? Math.round(parsedUrutan)
        : store.jenjang.length + 1;
    const aktif = body.aktif === false ? false : true;

    const snapshotJenjang = captureCollectionSnapshot(store, ['jenjang', 'auditLogs']);
    const created: JenjangRecord = {
      id: genId('jnj'),
      namaJenjang,
      kode,
      urutan,
      aktif,
    };
    store.jenjang.push(created);
    store.jenjang.sort((a, b) => a.urutan - b.urutan);
    addAuditLog(store, {
      aksi: 'TAMBAH_JENJANG',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.namaJenjang} (${created.kode})`,
      detail: `Menambahkan master jenjang pendidikan urutan #${created.urutan}.`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['jenjang', 'auditLogs'], snapshotJenjang, 'Menambah jenjang');
    return { data: created } as T;
  }

  const jenjangIdMatch = route.match(/^\/jenjang\/([^/]+)$/);
  if (method === 'PUT' && jenjangIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['jenjang', 'kelas', 'santri', 'mataPelajaran'],
        true
      );
    }
    const id = decodeURIComponent(jenjangIdMatch[1]);
    const target = store.jenjang.find((j) => j.id === id);
    if (!target) {
      throw new BackendHttpError('Data jenjang pendidikan tidak ditemukan.', 404);
    }
    const nextNamaJenjang = cleanStr(body.namaJenjang, 100) || target.namaJenjang;
    const nextKode =
      typeof body.kode === 'string' && body.kode.trim()
        ? cleanStr(body.kode, 30).toUpperCase()
        : target.kode;
    if (
      store.jenjang.some(
        (j) =>
          j.id !== target.id &&
          (normalizeTextKey(j.namaJenjang) === normalizeTextKey(nextNamaJenjang) ||
            normalizeTextKey(j.kode) === normalizeTextKey(nextKode))
      )
    ) {
      throw new BackendHttpError(
        `Jenjang "${nextNamaJenjang}" atau kode "${nextKode}" sudah digunakan.`,
        409
      );
    }

    const snapshotJenjangPut = captureCollectionSnapshot(store, [
      'jenjang',
      'kelas',
      'santri',
      'mataPelajaran',
      'auditLogs',
    ]);
    const prevJenjangRef = { namaJenjang: target.namaJenjang, kode: target.kode };
    target.namaJenjang = nextNamaJenjang;
    target.kode = nextKode;
    if (body.urutan !== undefined) {
      const urutan = Number(body.urutan);
      if (!Number.isNaN(urutan) && urutan > 0) {
        target.urutan = Math.round(urutan);
      }
    }
    if (typeof body.aktif === 'boolean') {
      target.aktif = body.aktif;
    }
    store.jenjang.sort((a, b) => a.urutan - b.urutan);

    const dirtyKeys = ['jenjang', 'auditLogs'];
    let touchedKelas = false;
    let touchedSantri = false;
    let touchedMapel = false;
    if (normalizeTextKey(prevJenjangRef.namaJenjang) !== normalizeTextKey(target.namaJenjang)) {
      for (const k of store.kelas) {
        if (kelasBelongsToJenjang(k, prevJenjangRef)) {
          k.program = target.namaJenjang;
          touchedKelas = true;
        }
      }
      for (const s of store.santri) {
        if (
          normalizeTextKey(s.jenjang) === normalizeTextKey(prevJenjangRef.namaJenjang) ||
          normalizeTextKey(s.jenjang) === normalizeTextKey(prevJenjangRef.kode)
        ) {
          s.jenjang = target.namaJenjang;
          touchedSantri = true;
        }
      }
      for (const m of store.mataPelajaran) {
        if (
          m.jenjangNama &&
          (normalizeTextKey(m.jenjangNama) === normalizeTextKey(prevJenjangRef.namaJenjang) ||
            normalizeTextKey(m.jenjangNama) === normalizeTextKey(prevJenjangRef.kode))
        ) {
          m.jenjangNama = target.namaJenjang;
          touchedMapel = true;
        }
      }
    }
    if (touchedKelas) dirtyKeys.push('kelas');
    if (touchedSantri) dirtyKeys.push('santri');
    if (touchedMapel) dirtyKeys.push('mataPelajaran');

    addAuditLog(store, {
      aksi: 'UBAH_JENJANG',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.namaJenjang} (${target.kode})`,
      detail: `Memperbarui master jenjang pendidikan (urutan #${target.urutan}, aktif: ${target.aktif}).`,
      status: 'berhasil',
    });
    await persistOrThrow(store, dirtyKeys, snapshotJenjangPut, 'Memperbarui jenjang');
    return { data: target } as T;
  }

  if (method === 'DELETE' && jenjangIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jenjang'], true);
    }
    const id = decodeURIComponent(jenjangIdMatch[1]);
    const idx = store.jenjang.findIndex((j) => j.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data jenjang pendidikan tidak ditemukan.', 404);
    }
    const snapshotJenjangDel = captureCollectionSnapshot(store, ['jenjang', 'auditLogs']);
    const [removed] = store.jenjang.splice(idx, 1);
    addAuditLog(store, {
      aksi: 'HAPUS_JENJANG',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.namaJenjang} (${removed.kode})`,
      detail: 'Menghapus data jenjang pendidikan dari master akademik.',
      status: 'peringatan',
    });
    await persistOrThrow(store, ['jenjang', 'auditLogs'], snapshotJenjangDel, 'Menghapus jenjang');
    return { deleted: removed } as T;
  }

  if (method === 'GET' && route === '/mata-pelajaran') {
    return { data: store.mataPelajaran } as T;
  }

  if (method === 'POST' && route === '/mata-pelajaran') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['mataPelajaran'], true);
    }
    const kode = cleanStr(body.kode, 30).toUpperCase();
    const namaPelajaran = cleanStr(body.namaPelajaran, 120);
    const kitab = cleanStr(body.kitab, 140) || namaPelajaran;
    const kkmNum = Number(body.kkm);
    const kkm =
      body.kkm !== undefined && body.kkm !== null && body.kkm !== '' && Number.isFinite(kkmNum)
        ? Math.max(0, Math.min(100, Math.round(kkmNum)))
        : 75;
    const kategoriRaw = cleanStr(body.kategori, 30);
    const jenjangNama = cleanStr(body.jenjangNama, 100);
    const rawKelasIds = Array.isArray(body.kelasIds)
      ? (body.kelasIds as unknown[]).map((v) => cleanStr(v, 60)).filter(Boolean)
      : [];
    const singleKelasId = cleanStr(body.kelasId, 60);
    const kelasIds = Array.from(
      new Set(rawKelasIds.length > 0 ? rawKelasIds : singleKelasId ? [singleKelasId] : [])
    ).slice(0, 50);

    const rawKelasNamas = Array.isArray(body.kelasNamas)
      ? (body.kelasNamas as unknown[]).map((v) => cleanStr(v, 100)).filter(Boolean)
      : [];
    const resolvedNamesFromIds = kelasIds
      .map((kid) => store.kelas.find((k) => normalizeRefId(k.id) === normalizeRefId(kid))?.namaKelas || '')
      .filter(Boolean);
    const singleKelasNama = cleanStr(body.kelasNama, 100);
    const kelasNamasMap = new Map<string, string>();
    for (const nm of [...rawKelasNamas, ...resolvedNamesFromIds, ...(singleKelasNama ? [singleKelasNama] : [])]) {
      const key = normalizeTextKey(nm);
      if (nm && key && !kelasNamasMap.has(key)) kelasNamasMap.set(key, nm);
    }
    const kelasNamas = Array.from(kelasNamasMap.values()).slice(0, 50);

    const kelasId = kelasIds[0] || '';
    const kelasNama = kelasNamas[0] || '';
    const aktif = body.aktif === false ? false : true;

    if (!namaPelajaran) {
      throw new BackendHttpError('Nama Kitab / Mata Pelajaran wajib diisi.', 400);
    }
    const incomingScopeKey = [...kelasIds.map(normalizeRefId), ...kelasNamas.map(normalizeTextKey)]
      .filter(Boolean)
      .sort()
      .join('|');
    if (
      store.mataPelajaran.some((m) => {
        if (kode && m.kode && normalizeTextKey(m.kode) === normalizeTextKey(kode)) {
          return true;
        }
        const existingIds = Array.isArray(m.kelasIds) ? m.kelasIds : m.kelasId ? [m.kelasId] : [];
        const existingNames = Array.isArray(m.kelasNamas)
          ? m.kelasNamas
          : m.kelasNama
            ? [m.kelasNama]
            : [];
        const existingScopeKey = [...existingIds.map(normalizeRefId), ...existingNames.map(normalizeTextKey)]
          .filter(Boolean)
          .sort()
          .join('|');
        return (
          normalizeTextKey(m.namaPelajaran) === normalizeTextKey(namaPelajaran) &&
          normalizeTextKey(m.jenjangNama || '') === normalizeTextKey(jenjangNama || '') &&
          existingScopeKey === incomingScopeKey
        );
      })
    ) {
      throw new BackendHttpError(
        `Kitab / Mata Pelajaran "${namaPelajaran}"${kode ? ` (Kode ${kode})` : ''} sudah terdaftar untuk kelas ini.`,
        409
      );
    }

    const validKategori: MataPelajaranRecord['kategori'][] = [
      'Diniyah',
      'Tahfidz',
      'Kitab Kuning',
      'Umum',
    ];
    const kategori = validKategori.includes(kategoriRaw as MataPelajaranRecord['kategori'])
      ? (kategoriRaw as MataPelajaranRecord['kategori'])
      : 'Diniyah';

    const snapshotMapel = captureCollectionSnapshot(store, ['mataPelajaran', 'auditLogs']);
    const created: MataPelajaranRecord = {
      id: genId('mpl'),
      ...(kode ? { kode } : {}),
      namaPelajaran,
      kitab,
      kkm,
      kategori,
      jenjangNama: jenjangNama || undefined,
      ...(kelasId ? { kelasId } : {}),
      ...(kelasNama ? { kelasNama } : {}),
      ...(kelasIds.length > 0 ? { kelasIds } : {}),
      ...(kelasNamas.length > 0 ? { kelasNamas } : {}),
      aktif,
    };
    store.mataPelajaran.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_MATA_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: created.kode ? `[${created.kode}] ${created.namaPelajaran}` : created.namaPelajaran,
      detail: `Menambahkan master kitab/mata pelajaran dengan KKM ${created.kkm ?? 75}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['mataPelajaran', 'auditLogs'],
      snapshotMapel,
      'Menambah kitab/mata pelajaran'
    );
    return { data: created } as T;
  }

  if (method === 'POST' && route === '/mata-pelajaran/bulk-import') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    const rawRows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
    if (rawRows.length === 0) {
      throw new BackendHttpError('Tidak ada baris data kitab/mata pelajaran untuk diimpor.', 400);
    }
    if (rawRows.length > 500) {
      throw new BackendHttpError('Maksimal 500 baris data kitab/mapel per sekali impor.', 400);
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['mataPelajaran'], true);
    }

    const snapshotMapelBulk = captureCollectionSnapshot(store, ['mataPelajaran', 'auditLogs']);
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];
    const affected: MataPelajaranRecord[] = [];

    for (let i = 0; i < rawRows.length; i += 1) {
      const row = rawRows[i] || {};
      const rowNum = i + 2;
      const namaPelajaran = cleanStr(row.namaPelajaran, 120);
      if (!namaPelajaran) {
        skipped += 1;
        errors.push(`Baris ${rowNum}: Nama Kitab / Pelajaran kosong.`);
        continue;
      }
      const kode = cleanStr(row.kode, 30).toUpperCase();
      const kkmNum = Number(row.kkm);
      const kkm =
        row.kkm !== undefined && row.kkm !== null && row.kkm !== '' && Number.isFinite(kkmNum)
          ? Math.max(0, Math.min(100, Math.round(kkmNum)))
          : 75;

      const existing = store.mataPelajaran.find(
        (m) =>
          (kode && m.kode && normalizeTextKey(m.kode) === normalizeTextKey(kode)) ||
          normalizeTextKey(m.namaPelajaran) === normalizeTextKey(namaPelajaran)
      );
      if (existing) {
        if (kode) existing.kode = kode;
        existing.namaPelajaran = namaPelajaran;
        existing.kkm = kkm;
        updated += 1;
        affected.push(existing);
      } else {
        const created: MataPelajaranRecord = {
          id: genId('mpl'),
          ...(kode ? { kode } : {}),
          namaPelajaran,
          kitab: namaPelajaran,
          kkm,
          kategori: 'Diniyah',
          aktif: true,
        };
        store.mataPelajaran.push(created);
        inserted += 1;
        affected.push(created);
      }
    }

    addAuditLog(store, {
      aksi: 'IMPOR_MATA_PELAJARAN_MASSAL',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${inserted + updated} Kitab / Mapel`,
      detail: `Impor massal kitab/mapel: ${inserted} ditambah, ${updated} diperbarui, ${skipped} dilewati.`,
      status: inserted + updated > 0 ? 'berhasil' : 'peringatan',
    });
    await persistOrThrow(
      store,
      ['mataPelajaran', 'auditLogs'],
      snapshotMapelBulk,
      'Menyimpan impor data kitab/mapel'
    );
    return {
      inserted,
      updated,
      skipped,
      errors: errors.slice(0, 20),
      data: affected,
    } as T;
  }

  const mapelIdMatch = route.match(/^\/mata-pelajaran\/([^/]+)$/);
  if (method === 'PUT' && mapelIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(
        store,
        ['mataPelajaran', 'jadwalPelajaran'],
        true
      );
    }
    const id = decodeURIComponent(mapelIdMatch[1]);
    const target = store.mataPelajaran.find((m) => m.id === id);
    if (!target) {
      throw new BackendHttpError('Data mata pelajaran / kitab tidak ditemukan.', 404);
    }
    const nextKode =
      body.kode !== undefined ? cleanStr(body.kode, 30).toUpperCase() || undefined : target.kode;
    const nextNama = cleanStr(body.namaPelajaran, 120) || target.namaPelajaran;
    const nextJenjang =
      body.jenjangNama !== undefined ? cleanStr(body.jenjangNama, 100) : target.jenjangNama || '';
    const hasKelasPayload =
      body.kelasIds !== undefined || body.kelasNamas !== undefined || body.kelasId !== undefined;
    const rawPutKelasIds = Array.isArray(body.kelasIds)
      ? (body.kelasIds as unknown[]).map((v) => cleanStr(v, 60)).filter(Boolean)
      : [];
    const singlePutKelasId = cleanStr(body.kelasId, 60);
    const nextKelasIds = hasKelasPayload
      ? Array.from(
          new Set(
            rawPutKelasIds.length > 0
              ? rawPutKelasIds
              : singlePutKelasId
                ? [singlePutKelasId]
                : []
          )
        ).slice(0, 50)
      : Array.isArray(target.kelasIds)
        ? target.kelasIds
        : target.kelasId
          ? [target.kelasId]
          : [];
    const rawPutKelasNamas = Array.isArray(body.kelasNamas)
      ? (body.kelasNamas as unknown[]).map((v) => cleanStr(v, 100)).filter(Boolean)
      : [];
    const resolvedPutNames = nextKelasIds
      .map((kid) => store.kelas.find((k) => normalizeRefId(k.id) === normalizeRefId(kid))?.namaKelas || '')
      .filter(Boolean);
    const singlePutKelasNama = cleanStr(body.kelasNama, 100);
    const nextKelasNamasMap = new Map<string, string>();
    if (hasKelasPayload) {
      for (const nm of [...rawPutKelasNamas, ...resolvedPutNames, ...(singlePutKelasNama ? [singlePutKelasNama] : [])]) {
        const key = normalizeTextKey(nm);
        if (nm && key && !nextKelasNamasMap.has(key)) nextKelasNamasMap.set(key, nm);
      }
    }
    const nextKelasNamas = hasKelasPayload
      ? Array.from(nextKelasNamasMap.values()).slice(0, 50)
      : Array.isArray(target.kelasNamas)
        ? target.kelasNamas
        : target.kelasNama
          ? [target.kelasNama]
          : [];
    const nextScopeKey = [...nextKelasIds.map(normalizeRefId), ...nextKelasNamas.map(normalizeTextKey)]
      .filter(Boolean)
      .sort()
      .join('|');
    if (
      store.mataPelajaran.some((m) => {
        if (m.id === target.id) return false;
        if (nextKode && m.kode && normalizeTextKey(m.kode) === normalizeTextKey(nextKode)) {
          return true;
        }
        const existingIds = Array.isArray(m.kelasIds) ? m.kelasIds : m.kelasId ? [m.kelasId] : [];
        const existingNames = Array.isArray(m.kelasNamas)
          ? m.kelasNamas
          : m.kelasNama
            ? [m.kelasNama]
            : [];
        const existingScopeKey = [...existingIds.map(normalizeRefId), ...existingNames.map(normalizeTextKey)]
          .filter(Boolean)
          .sort()
          .join('|');
        return (
          normalizeTextKey(m.namaPelajaran) === normalizeTextKey(nextNama) &&
          normalizeTextKey(m.jenjangNama || '') === normalizeTextKey(nextJenjang) &&
          existingScopeKey === nextScopeKey
        );
      })
    ) {
      throw new BackendHttpError(
        `Kitab / Mata Pelajaran "${nextNama}"${nextKode ? ` (${nextKode})` : ''} sudah digunakan untuk kelas ini.`,
        409
      );
    }

    const snapshotMapelPut = captureCollectionSnapshot(store, [
      'mataPelajaran',
      'jadwalPelajaran',
      'auditLogs',
    ]);
    const oldNamaPelajaran = target.namaPelajaran;
    target.kode = nextKode;
    target.namaPelajaran = nextNama;
    if (typeof body.kitab === 'string' && body.kitab.trim()) {
      target.kitab = cleanStr(body.kitab, 140);
    } else if (!target.kitab) {
      target.kitab = nextNama;
    }
    if (body.kkm !== undefined) {
      const kkmNum = Number(body.kkm);
      if (Number.isFinite(kkmNum)) {
        target.kkm = Math.max(0, Math.min(100, Math.round(kkmNum)));
      }
    }
    const kategoriRaw = cleanStr(body.kategori, 30);
    const validKategori: MataPelajaranRecord['kategori'][] = [
      'Diniyah',
      'Tahfidz',
      'Kitab Kuning',
      'Umum',
    ];
    if (validKategori.includes(kategoriRaw as MataPelajaranRecord['kategori'])) {
      target.kategori = kategoriRaw as MataPelajaranRecord['kategori'];
    }
    if (body.jenjangNama !== undefined) {
      const jn = cleanStr(body.jenjangNama, 100);
      target.jenjangNama = jn || undefined;
    }
    if (hasKelasPayload) {
      target.kelasIds = nextKelasIds.length > 0 ? nextKelasIds : undefined;
      target.kelasNamas = nextKelasNamas.length > 0 ? nextKelasNamas : undefined;
      target.kelasId = nextKelasIds[0] || undefined;
      target.kelasNama = nextKelasNamas[0] || undefined;
    } else if (body.kelasNama !== undefined) {
      const kn = cleanStr(body.kelasNama, 100);
      target.kelasNama = kn || undefined;
      target.kelasNamas = kn ? [kn] : undefined;
    }
    if (typeof body.aktif === 'boolean') {
      target.aktif = body.aktif;
    }

    let touchedJadwal = false;
    if (normalizeTextKey(oldNamaPelajaran) !== normalizeTextKey(target.namaPelajaran)) {
      for (const j of store.jadwalPelajaran) {
        if (normalizeTextKey(j.mataPelajaran) === normalizeTextKey(oldNamaPelajaran)) {
          j.mataPelajaran = target.namaPelajaran;
          touchedJadwal = true;
        }
      }
    }

    addAuditLog(store, {
      aksi: 'UBAH_MATA_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: target.kode ? `[${target.kode}] ${target.namaPelajaran}` : target.namaPelajaran,
      detail: `Memperbarui master kitab/mata pelajaran (KKM ${target.kkm ?? 75}).`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      touchedJadwal
        ? ['mataPelajaran', 'jadwalPelajaran', 'auditLogs']
        : ['mataPelajaran', 'auditLogs'],
      snapshotMapelPut,
      'Memperbarui kitab/mata pelajaran'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && mapelIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['mataPelajaran'], true);
    }
    const id = decodeURIComponent(mapelIdMatch[1]);
    const idx = store.mataPelajaran.findIndex((m) => m.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data mata pelajaran / kitab tidak ditemukan.', 404);
    }
    const snapshotMapelDel = captureCollectionSnapshot(store, ['mataPelajaran', 'auditLogs']);
    const [removed] = store.mataPelajaran.splice(idx, 1);
    addAuditLog(store, {
      aksi: 'HAPUS_MATA_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: removed.kode ? `[${removed.kode}] ${removed.namaPelajaran}` : removed.namaPelajaran,
      detail: 'Menghapus mata pelajaran / kitab dari master akademik.',
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      ['mataPelajaran', 'auditLogs'],
      snapshotMapelDel,
      'Menghapus kitab/mata pelajaran'
    );
    return { deleted: removed } as T;
  }

  if (method === 'GET' && route === '/jadwal-pelajaran') {
    return { data: store.jadwalPelajaran } as T;
  }

  if (method === 'POST' && route === '/jadwal-pelajaran') {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jadwalPelajaran', 'kelas'], true);
    }
    const validHari: JadwalPelajaranItem['hari'][] = [
      'Senin',
      'Selasa',
      'Rabu',
      'Kamis',
      'Jumat',
      'Sabtu',
    ];
    const hariRaw = cleanStr(body.hari, 20);
    const hari = validHari.includes(hariRaw as JadwalPelajaranItem['hari'])
      ? (hariRaw as JadwalPelajaranItem['hari'])
      : 'Senin';
    const waktu = cleanStr(body.waktu, 60);
    const kelasId = normalizeRefId(cleanStr(body.kelasId, 60));
    const mataPelajaran = cleanStr(body.mataPelajaran, 120);
    const kitab = cleanStr(body.kitab, 140) || '-';
    const ustadzNama = cleanStr(body.ustadzNama, 100) || user.nama;
    const ruang = cleanStr(body.ruang, 100) || 'Ruang Kelas Pondok';
    const kategoriRaw = cleanStr(body.kategori, 30);
    const validKategori: JadwalPelajaranItem['kategori'][] = [
      'Diniyah',
      'Tahfidz',
      'Kitab Kuning',
      'Umum',
    ];
    const kategori = validKategori.includes(kategoriRaw as JadwalPelajaranItem['kategori'])
      ? (kategoriRaw as JadwalPelajaranItem['kategori'])
      : 'Diniyah';

    const kelasRef = store.kelas.find((k) => normalizeRefId(k.id) === kelasId);
    if (!kelasRef || !waktu || !mataPelajaran) {
      throw new BackendHttpError(
        'Hari, waktu, kelas/halaqah, dan mata pelajaran wajib diisi.',
        400
      );
    }

    const snapshotJadwalPel = captureCollectionSnapshot(store, ['jadwalPelajaran', 'auditLogs']);
    const created: JadwalPelajaranItem = {
      id: genId('jpl'),
      hari,
      waktu,
      mataPelajaran,
      kitab,
      kelasId: kelasRef.id,
      namaKelas: kelasRef.namaKelas,
      ustadzNama,
      ruang,
      kategori,
    };
    store.jadwalPelajaran.push(created);
    addAuditLog(store, {
      aksi: 'TAMBAH_JADWAL_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${created.hari} ${created.waktu} · ${created.mataPelajaran}`,
      detail: `Menambahkan jadwal pelajaran untuk ${created.namaKelas} (${created.ustadzNama}).`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['jadwalPelajaran', 'auditLogs'],
      snapshotJadwalPel,
      'Menambah jadwal pelajaran'
    );
    return { data: created } as T;
  }

  const jadwalPelajaranIdMatch = route.match(/^\/jadwal-pelajaran\/([^/]+)$/);
  if (method === 'PUT' && jadwalPelajaranIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jadwalPelajaran', 'kelas'], true);
    }
    const id = decodeURIComponent(jadwalPelajaranIdMatch[1]);
    const target = store.jadwalPelajaran.find((j) => j.id === id);
    if (!target) {
      throw new BackendHttpError('Data jadwal pelajaran tidak ditemukan.', 404);
    }
    const snapshotJadwalPelPut = captureCollectionSnapshot(store, ['jadwalPelajaran', 'auditLogs']);
    const validHari: JadwalPelajaranItem['hari'][] = [
      'Senin',
      'Selasa',
      'Rabu',
      'Kamis',
      'Jumat',
      'Sabtu',
    ];
    const hariRaw = cleanStr(body.hari, 20);
    if (validHari.includes(hariRaw as JadwalPelajaranItem['hari'])) {
      target.hari = hariRaw as JadwalPelajaranItem['hari'];
    }
    if (typeof body.waktu === 'string' && body.waktu.trim()) {
      target.waktu = cleanStr(body.waktu, 60);
    }
    if (typeof body.kelasId === 'string' && body.kelasId.trim()) {
      const kelasRef = store.kelas.find(
        (k) => normalizeRefId(k.id) === normalizeRefId(body.kelasId)
      );
      if (!kelasRef) {
        throw new BackendHttpError('Kelas / Halaqah yang dipilih tidak valid.', 400);
      }
      target.kelasId = kelasRef.id;
      target.namaKelas = kelasRef.namaKelas;
    }
    if (typeof body.mataPelajaran === 'string' && body.mataPelajaran.trim()) {
      target.mataPelajaran = cleanStr(body.mataPelajaran, 120);
    }
    if (typeof body.kitab === 'string' && body.kitab.trim()) {
      target.kitab = cleanStr(body.kitab, 140);
    }
    if (typeof body.ustadzNama === 'string' && body.ustadzNama.trim()) {
      target.ustadzNama = cleanStr(body.ustadzNama, 100);
    }
    if (typeof body.ruang === 'string' && body.ruang.trim()) {
      target.ruang = cleanStr(body.ruang, 100);
    }
    const kategoriRaw = cleanStr(body.kategori, 30);
    const validKategori: JadwalPelajaranItem['kategori'][] = [
      'Diniyah',
      'Tahfidz',
      'Kitab Kuning',
      'Umum',
    ];
    if (validKategori.includes(kategoriRaw as JadwalPelajaranItem['kategori'])) {
      target.kategori = kategoriRaw as JadwalPelajaranItem['kategori'];
    }

    addAuditLog(store, {
      aksi: 'UBAH_JADWAL_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${target.hari} ${target.waktu} · ${target.mataPelajaran}`,
      detail: `Memperbarui jadwal pelajaran untuk ${target.namaKelas}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['jadwalPelajaran', 'auditLogs'],
      snapshotJadwalPelPut,
      'Memperbarui jadwal pelajaran'
    );
    return { data: target } as T;
  }

  if (method === 'DELETE' && jadwalPelajaranIdMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh', 'asatidz']);
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['jadwalPelajaran'], true);
    }
    const id = decodeURIComponent(jadwalPelajaranIdMatch[1]);
    const idx = store.jadwalPelajaran.findIndex((j) => j.id === id);
    if (idx === -1) {
      throw new BackendHttpError('Data jadwal pelajaran tidak ditemukan.', 404);
    }
    const snapshotJadwalPelDel = captureCollectionSnapshot(store, ['jadwalPelajaran', 'auditLogs']);
    const [removed] = store.jadwalPelajaran.splice(idx, 1);
    addAuditLog(store, {
      aksi: 'HAPUS_JADWAL_PELAJARAN',
      kategori: 'Administrasi',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.hari} ${removed.waktu} · ${removed.mataPelajaran}`,
      detail: `Menghapus jadwal pelajaran kelas ${removed.namaKelas}.`,
      status: 'peringatan',
    });
    await persistOrThrow(
      store,
      ['jadwalPelajaran', 'auditLogs'],
      snapshotJadwalPelDel,
      'Menghapus jadwal pelajaran'
    );
    return { deleted: removed } as T;
  }

  return HANDLER_NOT_MATCHED;
}
