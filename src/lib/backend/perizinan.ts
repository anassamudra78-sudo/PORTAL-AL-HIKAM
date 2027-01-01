/**
 * Domain backend routes for Perizinan & Pos Gerbang:
 * - GET /perizinan, POST /perizinan
 * - PATCH /perizinan/:id/decision
 * - POST /perizinan/gate-checkout
 * - POST /perizinan/:id/verify-checkout
 * - POST /perizinan/:id/verify-checkin
 * - POST /gate/scan-log
 *
 * One-way DAG: imports only from ./core, ../defaultSeedData,
 * ../../shared/relations, ../../shared/types.
 */

import { appendLogToSheets } from '../sheetsAdapter';
import {
  createPulanganD1,
  fetchAllPulanganD1Pages,
  flushD1PendingQueue,
  invalidateD1Cache,
  isD1ProxyConfigured,
  listPulanganD1,
  updatePulanganD1,
  verifyPulanganReturnedInD1,
} from '../../services/d1Client';
import { getJakartaNowIso, type PortalStoreState } from '../defaultSeedData';
import { normalizeRefId } from '../../shared/relations';
import {
  userHasRole,
  type PerizinanRecord,
  type UserAccount,
  type VerificationMethod,
} from '../../shared/types';
import {
  BackendHttpError,
  ROUTE_NOT_HANDLED,
  addAuditLog,
  captureCollectionSnapshot,
  cleanStr,
  computeLatenessMinutes,
  fireAndForgetPushNotification,
  genId,
  getScopedSantriIds,
  hasPengurusCapability,
  isSupabaseConfigured,
  nextSequentialCode,
  persistChanges,
  persistOrLocalFallbackOn402,
  refreshAllFromSupabaseIfStale,
  requireRole,
  restoreCollectionSnapshot,
  syncStoreFromLocalStorage,
  writeStateToLocalStorage,
} from './core';

export const HANDLER_NOT_MATCHED = ROUTE_NOT_HANDLED;

export interface PerizinanRouteContext {
  store: PortalStoreState;
  method: string;
  route: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
  user: UserAccount;
}

export function canApproveOrVerifyIzin(user: UserAccount): boolean {
  if (userHasRole(user, 'superadmin') || userHasRole(user, 'dewan_pengasuh')) {
    return true;
  }
  return userHasRole(user, 'pengurus') && hasPengurusCapability(user, 'keamanan_izin');
}

export function formatApproverIdentity(user: UserAccount): string {
  return user.jabatan
    ? `${user.nama} — ${user.jabatan} (${user.kodeIdentitas})`
    : `${user.nama} (${user.kodeIdentitas})`;
}

export function formatVerificationMetaDetail(rawMeta: unknown): string {
  if (!rawMeta || typeof rawMeta !== 'object') return '';
  const meta = rawMeta as Record<string, unknown>;
  const methodRaw = cleanStr(meta.method, 20);
  const allowedMethod = ['qr', 'nis', 'face', 'manual'];
  const parts: string[] = [];
  if (methodRaw && allowedMethod.includes(methodRaw)) {
    parts.push(`MetaMetode: ${methodRaw}`);
  }
  if (typeof meta.score === 'number' && Number.isFinite(meta.score)) {
    parts.push(`Skor: ${Math.round(Math.max(0, Math.min(100, meta.score)))}%`);
  }
  if (typeof meta.distance === 'number' && Number.isFinite(meta.distance)) {
    parts.push(`Jarak: ${meta.distance.toFixed(4)}`);
  }
  if (typeof meta.margin === 'number' && Number.isFinite(meta.margin)) {
    parts.push(`Margin: ${Math.round(meta.margin)}`);
  }
  const verifiedAt = cleanStr(meta.verifiedAt, 40);
  if (verifiedAt) {
    parts.push(`VerifTs: ${verifiedAt}`);
  }
  return parts.length > 0 ? ` | ${parts.join(' | ')}` : '';
}

export async function handlePerizinanRoutes<T>(
  ctx: PerizinanRouteContext
): Promise<T | typeof HANDLER_NOT_MATCHED> {
  const { store, method, route, query, body, user } = ctx;

  // -------------------------------------------------------------------------
  // PERIZINAN & VERIFICATION ROUTES
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/perizinan') {
    const rawStatus = cleanStr(query.get('status'), 40);
    const rawLimit = query.get('limit');
    const rawOffset = query.get('offset');
    const hasPaginationOrFilter = Boolean(rawStatus || rawLimit || rawOffset);

    if (isD1ProxyConfigured()) {
      void flushD1PendingQueue();
      const d1Res = hasPaginationOrFilter
        ? await listPulanganD1<PerizinanRecord>({
            status: rawStatus || undefined,
            limit: rawLimit ? Number(rawLimit) : 50,
            offset: rawOffset ? Number(rawOffset) : 0,
            forceRefresh: query.get('refresh') === '1',
          })
        : await fetchAllPulanganD1Pages<PerizinanRecord>({
            forceRefresh: query.get('refresh') === '1',
          });
      if (d1Res.ok && d1Res.data.length > 0) {
        if (!hasPaginationOrFilter && !d1Res.hasMore) {
          store.perizinan = d1Res.data;
          writeStateToLocalStorage(store);
        } else if (hasPaginationOrFilter) {
          const scopedIds = getScopedSantriIds(user);
          const filtered = scopedIds
            ? d1Res.data.filter((p) => scopedIds.includes(p.santriId))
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
    } else if (isSupabaseConfigured()) {
      void refreshAllFromSupabaseIfStale(store, query.get('refresh') === '1', false);
    } else {
      syncStoreFromLocalStorage();
    }
    const scopedIds = getScopedSantriIds(user);
    let list = scopedIds
      ? store.perizinan.filter((p) => scopedIds.includes(p.santriId))
      : store.perizinan;
    if (hasPaginationOrFilter) {
      if (rawStatus) {
        list = list.filter((p) => p.status === rawStatus);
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

  if (method === 'POST' && route === '/perizinan') {
    requireRole(user, ['wali_santri', 'pengurus', 'dewan_pengasuh']);
    const requestedSumber = cleanStr(body.sumberPengajuan, 30);
    const isStaffActor =
      userHasRole(user, 'superadmin') ||
      userHasRole(user, 'dewan_pengasuh') ||
      userHasRole(user, 'pengurus');
    const isWaliSubmission =
      !isStaffActor ||
      user.authenticatedRole === 'wali_santri' ||
      requestedSumber === 'wali_santri';

    if (
      !isWaliSubmission &&
      userHasRole(user, 'pengurus') &&
      !userHasRole(user, 'dewan_pengasuh') &&
      !userHasRole(user, 'superadmin') &&
      !hasPengurusCapability(user, 'keamanan_izin') &&
      !hasPengurusCapability(user, 'rekomendasi_izin')
    ) {
      throw new BackendHttpError(
        'Akses ditolak: Anda tidak memiliki wewenang pengajuan atau rekomendasi izin.',
        403
      );
    }

    const santriId = cleanStr(body.santriId, 60);
    const jenisIzinRaw = cleanStr(body.jenisIzin, 50);
    const tujuan = cleanStr(body.tujuan, 160) || 'Kediaman Orang Tua / Wali';
    const alasan = cleanStr(body.alasan, 300);
    const penjemput = cleanStr(body.penjemput, 120);
    const waktuKeluarRencana = cleanStr(body.waktuKeluarRencana, 40);
    const batasKembali = cleanStr(body.batasKembali, 40);

    const allowedJenis: PerizinanRecord['jenisIzin'][] = [
      'Izin Pulang',
      'Izin Berobat',
      'Izin Urusan Keluarga',
      'Izin Kegiatan Luar',
    ];
    const jenisIzin = allowedJenis.includes(jenisIzinRaw as PerizinanRecord['jenisIzin'])
      ? (jenisIzinRaw as PerizinanRecord['jenisIzin'])
      : 'Izin Pulang';

    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }

    if (user.role === 'wali_santri') {
      const scopedChildIds = getScopedSantriIds(user) ?? [];
      if (!scopedChildIds.includes(santri.id) && !scopedChildIds.includes(santri.nis)) {
        throw new BackendHttpError('Anda hanya dapat mengajukan izin untuk ananda sendiri.', 403);
      }
    }

    if (!alasan || !penjemput || !waktuKeluarRencana || !batasKembali) {
      throw new BackendHttpError(
        'Alasan, penjemput, jadwal keluar, dan batas kembali wajib diisi.',
        400
      );
    }

    const tOut = new Date(waktuKeluarRencana).getTime();
    const tDue = new Date(batasKembali).getTime();
    if (Number.isNaN(tOut) || Number.isNaN(tDue) || tDue < tOut) {
      throw new BackendHttpError(
        'Batas waktu kembali harus sama atau setelah rencana waktu keluar.',
        400
      );
    }

    const kodeIzin = nextSequentialCode(
      store.perizinan.map((p) => p.kodeIzin),
      'IZN-2026-',
      845,
      4
    );
    const autoApproved = isWaliSubmission ? false : canApproveOrVerifyIzin(user);
    const sumberPengajuan: NonNullable<PerizinanRecord['sumberPengajuan']> = isWaliSubmission
      ? 'wali_santri'
      : userHasRole(user, 'dewan_pengasuh') && !userHasRole(user, 'pengurus')
      ? 'dewan_pengasuh'
      : 'pengurus';
    const approverIdentity = formatApproverIdentity(user);
    const izinDirty = ['perizinan', 'auditLogs'];
    const izinSnapshot = captureCollectionSnapshot(store, izinDirty);

    const diajukanOlehLabel = isWaliSubmission
      ? user.hubunganWali
        ? `${user.nama} (${user.hubunganWali})`
        : `${user.nama} (Wali Santri)`
      : user.jabatan
      ? `${user.nama} (${user.jabatan})`
      : user.nama;

    const record: PerizinanRecord = {
      id: genId('izn'),
      kodeIzin,
      santriId: santri.id,
      namaSantri: santri.nama,
      nisSantri: santri.nis,
      asrama: santri.asrama,
      jenisIzin,
      tujuan,
      alasan,
      penjemput,
      diajukanOleh: diajukanOlehLabel,
      sumberPengajuan,
      disetujuiOleh: autoApproved ? approverIdentity : null,
      tanggalPengajuan: getJakartaNowIso(),
      waktuKeluarRencana,
      batasKembali,
      waktuKeluarAktual: null,
      waktuKembaliAktual: null,
      metodeVerifikasiKeluar: null,
      petugasKeluar: null,
      alasanManualKeluar: null,
      metodeVerifikasiKembali: null,
      petugasKembali: null,
      alasanManualKembali: null,
      keterlambatanMenit: 0,
      status: autoApproved ? 'disetujui' : 'menunggu_persetujuan',
      catatanPetugas: null,
    };

    store.perizinan.unshift(record);
    if (autoApproved) {
      addAuditLog(store, {
        aksi: 'PENGAJUAN_DAN_PERSETUJUAN_IZIN',
        kategori: 'Perizinan',
        aktorId: user.id,
        aktorNama: user.jabatan ? `${user.nama} (${user.jabatan})` : user.nama,
        aktorRole: user.role,
        target: `${record.kodeIzin} · ${record.namaSantri}`,
        detail: `Izin dibuat dan langsung disetujui oleh ${user.nama} (Jabatan: ${user.jabatan || '-'} · ID ${user.kodeIdentitas}).`,
        status: 'berhasil',
      });
    } else if (isWaliSubmission) {
      addAuditLog(store, {
        aksi: 'PENGAJUAN_IZIN_WALI',
        kategori: 'Perizinan',
        aktorId: user.id,
        aktorNama: diajukanOlehLabel,
        aktorRole: 'wali_santri',
        target: `${record.kodeIzin} · ${record.namaSantri}`,
        detail: `Wali santri mengajukan ${record.jenisIzin} ke ${record.tujuan} (penjemput: ${record.penjemput}) dan menunggu persetujuan pengurus.`,
        status: 'berhasil',
      });
    }
    if (isD1ProxyConfigured()) {
      writeStateToLocalStorage(store);
      void createPulanganD1(record as unknown as Record<string, unknown>);
    } else {
      await persistOrLocalFallbackOn402(
        store,
        izinDirty,
        izinSnapshot,
        'Menyimpan pengajuan izin'
      );
    }
    appendLogToSheets('permissions_logs', {
      id: genId('prm'),
      ts: record.tanggalPengajuan || getJakartaNowIso(),
      actor: autoApproved
        ? user.jabatan
          ? `${user.nama} (${user.jabatan})`
          : user.nama
        : diajukanOlehLabel,
      role: isWaliSubmission ? 'wali_santri' : user.role,
      action: autoApproved
        ? 'PENGAJUAN_DAN_PERSETUJUAN_IZIN'
        : isWaliSubmission
        ? 'PENGAJUAN_IZIN_WALI'
        : 'PENGAJUAN_IZIN',
      key: `${record.kodeIzin}|${record.santriId}`,
      meta: {
        izinId: record.id,
        kodeIzin: record.kodeIzin,
        santriId: record.santriId,
        namaSantri: record.namaSantri,
        nisSantri: record.nisSantri,
        asrama: record.asrama,
        jenisIzin: record.jenisIzin,
        tujuan: record.tujuan,
        alasan: record.alasan,
        penjemput: record.penjemput,
        status: record.status,
        sumberPengajuan: record.sumberPengajuan,
        waktuKeluarRencana: record.waktuKeluarRencana,
        batasKembali: record.batasKembali,
      },
    });
    const createEvent = autoApproved ? 'auto_approved' : 'submitted';
    const createPrivateIds = autoApproved
      ? Array.from(new Set([record.santriId, record.nisSantri].filter(Boolean)))
      : [];
    const createTag = `alhikam-izin-${record.kodeIzin}-${createEvent}`;
    fireAndForgetPushNotification({
      title: autoApproved
        ? `Izin Santri Dicatat: ${record.namaSantri}`
        : `Pengajuan Izin Wali Santri: ${record.namaSantri}`,
      body: autoApproved
        ? `${record.jenisIzin} (${record.kodeIzin}) ke ${record.tujuan} telah dicatat dengan status disetujui.`
        : `${record.jenisIzin} (${record.kodeIzin}) ke ${record.tujuan} · Penjemput: ${record.penjemput} menunggu persetujuan pengurus.`,
      targetRoles:
        createPrivateIds.length > 0
          ? ['pengurus', 'dewan_pengasuh', 'asatidz', 'santri', 'wali_santri']
          : ['pengurus', 'dewan_pengasuh', 'asatidz'],
      ...(createPrivateIds.length > 0
        ? {
            targetSantriId: record.santriId || undefined,
            targetSantriIds: createPrivateIds,
          }
        : {}),
      kodeIzin: record.kodeIzin,
      event: createEvent,
      tag: createTag,
      dedupKey: createTag,
    });
    return { data: record } as T;
  }

  const izinDecisionMatch = route.match(/^\/perizinan\/([^/]+)\/decision$/);
  if (method === 'PATCH' && izinDecisionMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const id = decodeURIComponent(izinDecisionMatch[1]);
    const izin = store.perizinan.find((p) => p.id === id);
    if (!izin) {
      throw new BackendHttpError('Data perizinan tidak ditemukan.', 404);
    }

    if (!canApproveOrVerifyIzin(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_PERSETUJUAN_IZIN',
        kategori: 'Perizinan',
        aktorId: user.id,
        aktorNama: user.jabatan ? `${user.nama} (${user.jabatan})` : user.nama,
        aktorRole: user.role,
        target: `${izin.kodeIzin} · ${izin.namaSantri}`,
        detail: `Percobaan persetujuan/penolakan izin ditolak (Akses Khusus Divisi Keamanan).`,
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']);
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Persetujuan atau penolakan izin hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }

    if (izin.status !== 'menunggu_persetujuan') {
      throw new BackendHttpError(
        'Hanya pengajuan berstatus menunggu persetujuan yang dapat diputuskan.',
        400
      );
    }

    const decision = cleanStr(body.decision, 20);
    const catatan = cleanStr(body.catatan, 240);
    if (decision !== 'disetujui' && decision !== 'ditolak') {
      throw new BackendHttpError('Keputusan harus disetujui atau ditolak.', 400);
    }

    const snapshotDecision = captureCollectionSnapshot(store, ['perizinan', 'auditLogs']);
    const approverIdentity = formatApproverIdentity(user);
    izin.status = decision;
    izin.disetujuiOleh = approverIdentity;
    if (catatan) {
      izin.catatanPetugas = catatan;
    }
    addAuditLog(store, {
      aksi: decision === 'disetujui' ? 'PERSETUJUAN_IZIN' : 'PENOLAKAN_IZIN',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: user.jabatan ? `${user.nama} (${user.jabatan})` : user.nama,
      aktorRole: user.role,
      target: `${izin.kodeIzin} · ${izin.namaSantri}`,
      detail: `Status permohonan izin diubah menjadi ${decision} oleh ${user.nama} (Jabatan: ${user.jabatan || '-'} · ID ${user.kodeIdentitas}).`,
      status: 'berhasil',
    });
    if (isD1ProxyConfigured()) {
      writeStateToLocalStorage(store);
      void updatePulanganD1(izin as unknown as Record<string, unknown>);
    } else {
      await persistOrLocalFallbackOn402(
        store,
        ['perizinan', 'auditLogs'],
        snapshotDecision,
        'Menyimpan keputusan izin'
      );
    }
    appendLogToSheets('permissions_logs', {
      id: genId('prm'),
      ts: getJakartaNowIso(),
      actor: user.jabatan ? `${user.nama} (${user.jabatan})` : user.nama,
      role: user.role,
      action: decision === 'disetujui' ? 'PERSETUJUAN_IZIN' : 'PENOLAKAN_IZIN',
      key: `${izin.kodeIzin}|${izin.santriId}`,
      meta: {
        izinId: izin.id,
        kodeIzin: izin.kodeIzin,
        santriId: izin.santriId,
        namaSantri: izin.namaSantri,
        nisSantri: izin.nisSantri,
        jenisIzin: izin.jenisIzin,
        status: izin.status,
        disetujuiOleh: izin.disetujuiOleh,
        catatanPetugas: catatan || null,
      },
    });
    const decisionPrivateIds = Array.from(
      new Set([izin.santriId, izin.nisSantri].filter(Boolean))
    );
    const decisionTag = `alhikam-izin-${izin.kodeIzin}-${decision}`;
    fireAndForgetPushNotification({
      title:
        decision === 'disetujui'
          ? `Izin Disetujui: ${izin.namaSantri}`
          : `Izin Ditolak: ${izin.namaSantri}`,
      body:
        decision === 'disetujui'
          ? `${izin.jenisIzin} (${izin.kodeIzin}) telah disetujui oleh ${approverIdentity}. Ananda siap dijemput.`
          : `${izin.jenisIzin} (${izin.kodeIzin}) ditolak oleh ${approverIdentity}.${catatan ? ` Catatan: ${catatan}` : ''}`,
      targetRoles:
        decisionPrivateIds.length > 0
          ? ['pengurus', 'dewan_pengasuh', 'asatidz', 'santri', 'wali_santri']
          : ['pengurus', 'dewan_pengasuh', 'asatidz'],
      ...(decisionPrivateIds.length > 0
        ? {
            targetSantriId: izin.santriId || undefined,
            targetSantriIds: decisionPrivateIds,
          }
        : {}),
      kodeIzin: izin.kodeIzin,
      event: decision,
      tag: decisionTag,
      dedupKey: decisionTag,
    });
    return { data: izin } as T;
  }

  if (method === 'POST' && route === '/perizinan/gate-checkout') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (!canApproveOrVerifyIzin(user)) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pencatatan keluar gerbang hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }

    const santriId = cleanStr(body.santriId, 60);
    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan dalam Data Master.', 404);
    }
    const jenisIzinRaw = cleanStr(body.jenisIzin, 50);

    const isLiburanMode = jenisIzinRaw === 'Liburan Resmi';
    const existingActive = store.perizinan.find(
      (p) => p.santriId === santri.id && p.status === 'sedang_keluar'
    );
    if (existingActive) {
      throw new BackendHttpError(
        existingActive.jenisIzin === 'Liburan Resmi'
          ? `Santri sudah tercatat berstatus LIBURAN (${existingActive.kodeIzin}). Tidak dibuat catatan ganda.`
          : isLiburanMode
          ? `Santri masih memiliki izin insidental aktif (${existingActive.kodeIzin} · ${existingActive.jenisIzin}). Selesaikan di Mode Kembali terlebih dahulu.`
          : `Santri masih memiliki izin keluar aktif (${existingActive.kodeIzin}). Tidak dibuat izin ganda.`,
        409
      );
    }

    const metode = cleanStr(body.metode, 30) as VerificationMethod;
    const qrTokenInput = cleanStr(body.qrToken, 100);
    const petugasNama = cleanStr(body.petugasIdentitas, 120) || formatApproverIdentity(user);
    const alasanManual = cleanStr(body.alasanManual, 250);
    const waktuAktual = cleanStr(body.waktuAktual, 40) || getJakartaNowIso();
    const rawBatasKembali = cleanStr(body.batasKembali, 40);
    const batasKembali =
      rawBatasKembali ||
      (isLiburanMode && store.modeLiburan?.tanggalBerakhir
        ? `${store.modeLiburan.tanggalBerakhir}T23:59:00`
        : '');
    const defaultLiburanLabel = store.modeLiburan?.namaPeriode || 'Liburan Resmi Pondok Pesantren';
    const alasan = cleanStr(body.alasan, 300) || (isLiburanMode ? defaultLiburanLabel : '');
    const tujuan =
      cleanStr(body.tujuan, 160) ||
      (isLiburanMode ? 'Kepulangan Liburan Resmi Pondok' : alasan || 'Izin Keluar Pos Gerbang');

    if (!['qr_code', 'face_recognition', 'manual'].includes(metode)) {
      throw new BackendHttpError('Metode verifikasi tidak valid.', 400);
    }

    if (metode === 'qr_code' && qrTokenInput !== santri.qrCodeToken) {
      throw new BackendHttpError(
        'Kode QR tidak cocok dengan kartu santri terdaftar.',
        400
      );
    }

    if (metode === 'face_recognition' && !santri.faceEnrolled) {
      throw new BackendHttpError(
        'Wajah santri belum terdaftar — gunakan QR Code atau daftarkan wajah terlebih dahulu.',
        400
      );
    }

    if (metode === 'manual' && !alasanManual) {
      throw new BackendHttpError(
        'Verifikasi manual wajib mencantumkan alasan tertulis.',
        400
      );
    }

    if (!alasan || !batasKembali) {
      throw new BackendHttpError(
        isLiburanMode
          ? 'Batas tanggal kembali liburan wajib ditentukan.'
          : 'Alasan/tujuan keluar dan batas jam kembali wajib diisi.',
        400
      );
    }

    const tOut = new Date(waktuAktual).getTime();
    const tDue = new Date(batasKembali).getTime();
    if (Number.isNaN(tOut) || Number.isNaN(tDue) || tDue < tOut) {
      throw new BackendHttpError(
        'Batas waktu kembali harus sama atau setelah jam keluar.',
        400
      );
    }

    const allowedJenis: PerizinanRecord['jenisIzin'][] = [
      'Izin Pulang',
      'Izin Berobat',
      'Izin Urusan Keluarga',
      'Izin Kegiatan Luar',
      'Liburan Resmi',
    ];
    const jenisIzin = allowedJenis.includes(jenisIzinRaw as PerizinanRecord['jenisIzin'])
      ? (jenisIzinRaw as PerizinanRecord['jenisIzin'])
      : 'Izin Kegiatan Luar';

    const kodeIzin = nextSequentialCode(
      store.perizinan.map((p) => p.kodeIzin),
      'IZN-2026-',
      845,
      4
    );
    const snapshotGateOut = captureCollectionSnapshot(store, ['perizinan', 'auditLogs']);
    const record: PerizinanRecord = {
      id: genId('izn'),
      kodeIzin,
      santriId: santri.id,
      namaSantri: santri.nama,
      nisSantri: santri.nis,
      asrama: santri.asrama,
      jenisIzin,
      tujuan,
      alasan,
      penjemput: cleanStr(body.penjemput, 120) || 'Mandiri / Pos Gerbang',
      diajukanOleh: petugasNama,
      sumberPengajuan: 'pengurus',
      disetujuiOleh: petugasNama,
      tanggalPengajuan: waktuAktual,
      waktuKeluarRencana: waktuAktual,
      batasKembali,
      waktuKeluarAktual: waktuAktual,
      waktuKembaliAktual: null,
      metodeVerifikasiKeluar: metode,
      petugasKeluar: petugasNama,
      alasanManualKeluar: metode === 'manual' ? alasanManual : null,
      metodeVerifikasiKembali: null,
      petugasKembali: null,
      alasanManualKembali: null,
      keterlambatanMenit: 0,
      status: 'sedang_keluar',
      catatanPetugas: null,
    };

    store.perizinan.unshift(record);
    const methodLabel =
      metode === 'face_recognition'
        ? 'Face Recognition'
        : metode === 'qr_code'
        ? 'QR Code'
        : 'Manual';

    addAuditLog(store, {
      aksi: isLiburanMode
        ? metode === 'manual'
          ? 'VERIFIKASI_MANUAL_LIBURAN_KELUAR'
          : 'VERIFIKASI_LIBURAN_KELUAR'
        : metode === 'manual'
        ? 'VERIFIKASI_MANUAL_KELUAR'
        : 'VERIFIKASI_KELUAR',
      kategori: isLiburanMode ? 'Mode Liburan' : 'Perizinan',
      aktorId: user.id,
      aktorNama: petugasNama,
      aktorRole: user.role,
      target: `${record.kodeIzin} · ${record.namaSantri} (NIS ${record.nisSantri})`,
      detail: `${
        isLiburanMode
          ? `Transaksi: Check-Out Liburan Resmi | Status: LIBURAN | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Batas Kembali: ${batasKembali} | Periode: ${alasan}`
          : `Transaksi: Check-Out Keluar Pos Gerbang | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Batas Kembali: ${batasKembali} | Alasan: ${alasan}`
      }${formatVerificationMetaDetail(body.verificationMeta)}`,
      status: metode === 'manual' ? 'peringatan' : 'berhasil',
    });

    if (isD1ProxyConfigured()) {
      writeStateToLocalStorage(store);
      void createPulanganD1(record as unknown as Record<string, unknown>);
    } else {
      await persistOrLocalFallbackOn402(
        store,
        ['perizinan', 'auditLogs'],
        snapshotGateOut,
        'Menyimpan izin keluar gerbang'
      );
    }
    appendLogToSheets('permissions_logs', {
      id: genId('prm'),
      ts: getJakartaNowIso(),
      actor: petugasNama,
      role: user.role,
      action: isLiburanMode
        ? metode === 'manual'
          ? 'VERIFIKASI_MANUAL_LIBURAN_KELUAR'
          : 'VERIFIKASI_LIBURAN_KELUAR'
        : metode === 'manual'
        ? 'VERIFIKASI_MANUAL_KELUAR'
        : 'VERIFIKASI_KELUAR',
      key: `${record.kodeIzin}|${record.santriId}`,
      meta: {
        izinId: record.id,
        kodeIzin: record.kodeIzin,
        santriId: record.santriId,
        namaSantri: record.namaSantri,
        nisSantri: record.nisSantri,
        jenisIzin: record.jenisIzin,
        metode,
        waktuKeluarAktual: waktuAktual,
        batasKembali,
        status: record.status,
        isLiburanMode,
      },
    });
    const gateOutPrivateIds = Array.from(
      new Set([record.santriId, record.nisSantri].filter(Boolean))
    );
    const gateOutTag = `alhikam-izin-${record.kodeIzin}-checkout`;
    fireAndForgetPushNotification({
      title: `Santri Keluar Pondok: ${record.namaSantri}`,
      body: `${record.alasan} (${record.kodeIzin}) — tercatat keluar pada ${waktuAktual}. Batas kembali ${batasKembali}.`,
      targetRoles:
        gateOutPrivateIds.length > 0
          ? ['pengurus', 'dewan_pengasuh', 'asatidz', 'santri', 'wali_santri']
          : ['pengurus', 'dewan_pengasuh', 'asatidz'],
      ...(gateOutPrivateIds.length > 0
        ? {
            targetSantriId: record.santriId || undefined,
            targetSantriIds: gateOutPrivateIds,
          }
        : {}),
      kodeIzin: record.kodeIzin,
      event: 'checkout',
      tag: gateOutTag,
      dedupKey: gateOutTag,
    });
    return { data: record } as T;
  }

  const izinCheckoutMatch = route.match(/^\/perizinan\/([^/]+)\/verify-checkout$/);
  if (method === 'POST' && izinCheckoutMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const id = decodeURIComponent(izinCheckoutMatch[1]);
    const izin = store.perizinan.find((p) => p.id === id);
    if (!izin) {
      throw new BackendHttpError('Data perizinan tidak ditemukan.', 404);
    }
    if (!canApproveOrVerifyIzin(user)) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Verifikasi keluar gerbang hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }
    const existingActive = store.perizinan.find(
      (p) => p.santriId === izin.santriId && p.status === 'sedang_keluar' && p.id !== izin.id
    );
    if (existingActive) {
      throw new BackendHttpError(
        `Santri masih memiliki izin keluar aktif (${existingActive.kodeIzin}). Tidak dibuat izin ganda.`,
        409
      );
    }
    if (izin.status !== 'disetujui' && izin.status !== 'menunggu_persetujuan') {
      throw new BackendHttpError('Status izin ini tidak dapat diverifikasi keluar.', 400);
    }

    const metode = cleanStr(body.metode, 30) as VerificationMethod;
    const qrTokenInput = cleanStr(body.qrToken, 100);
    const petugasNama = cleanStr(body.petugasIdentitas, 120) || formatApproverIdentity(user);
    const alasanManual = cleanStr(body.alasanManual, 250);
    const waktuAktual = cleanStr(body.waktuAktual, 40) || new Date().toISOString().slice(0, 19);

    if (!['qr_code', 'face_recognition', 'face_recognition_sim', 'manual'].includes(metode)) {
      throw new BackendHttpError('Metode verifikasi tidak valid.', 400);
    }

    const santri = store.santri.find((s) => s.id === izin.santriId);
    if (metode === 'qr_code') {
      if (!santri || qrTokenInput !== santri.qrCodeToken) {
        throw new BackendHttpError(
          'Kode QR tidak cocok dengan kartu santri. Gunakan Verifikasi Manual jika kartu hilang atau rusak.',
          400
        );
      }
    }

    if (metode === 'face_recognition') {
      if (!santri || !santri.faceEnrolled) {
        throw new BackendHttpError(
          'Wajah santri belum terdaftar — pindah ke tab Daftar Wajah terlebih dahulu atau gunakan QR Code.',
          400
        );
      }
    }

    if (metode === 'manual' && (!alasanManual || !petugasNama)) {
      throw new BackendHttpError(
        'Verifikasi manual wajib mencantumkan identitas petugas dan alasan tertulis.',
        400
      );
    }

    const snapshotCheckout = captureCollectionSnapshot(store, ['perizinan', 'auditLogs']);
    izin.waktuKeluarAktual = waktuAktual;
    izin.metodeVerifikasiKeluar = metode;
    izin.petugasKeluar = petugasNama;
    if (!izin.disetujuiOleh) {
      izin.disetujuiOleh = petugasNama;
    }
    izin.alasanManualKeluar = metode === 'manual' ? alasanManual : null;
    izin.status = 'sedang_keluar';

    const methodLabel =
      metode === 'face_recognition' || metode === 'face_recognition_sim'
        ? 'Face Recognition'
        : metode === 'qr_code'
        ? 'QR Code'
        : 'Manual';

    addAuditLog(store, {
      aksi: metode === 'manual' ? 'VERIFIKASI_MANUAL_KELUAR' : 'VERIFIKASI_KELUAR',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: petugasNama,
      aktorRole: user.role,
      target: `${izin.kodeIzin} · ${izin.namaSantri} (NIS ${izin.nisSantri})`,
      detail: `${
        metode === 'manual'
          ? `Transaksi: Check-Out Keluar | Waktu: ${waktuAktual} | Alasan manual: ${alasanManual}`
          : `Transaksi: Check-Out Keluar | Metode: ${methodLabel} | Waktu: ${waktuAktual}`
      }${formatVerificationMetaDetail(body.verificationMeta)}`,
      status: metode === 'manual' ? 'peringatan' : 'berhasil',
    });

    if (isD1ProxyConfigured()) {
      writeStateToLocalStorage(store);
      void updatePulanganD1(izin as unknown as Record<string, unknown>);
    } else {
      await persistOrLocalFallbackOn402(
        store,
        ['perizinan', 'auditLogs'],
        snapshotCheckout,
        'Menyimpan verifikasi keluar'
      );
    }
    appendLogToSheets('permissions_logs', {
      id: genId('prm'),
      ts: getJakartaNowIso(),
      actor: petugasNama,
      role: user.role,
      action: metode === 'manual' ? 'VERIFIKASI_MANUAL_KELUAR' : 'VERIFIKASI_KELUAR',
      key: `${izin.kodeIzin}|${izin.santriId}`,
      meta: {
        izinId: izin.id,
        kodeIzin: izin.kodeIzin,
        santriId: izin.santriId,
        namaSantri: izin.namaSantri,
        nisSantri: izin.nisSantri,
        metode,
        waktuKeluarAktual: waktuAktual,
        alasanManual: metode === 'manual' ? alasanManual : null,
        status: izin.status,
      },
    });
    const checkoutPrivateIds = Array.from(
      new Set([izin.santriId, izin.nisSantri].filter(Boolean))
    );
    const checkoutTag = `alhikam-izin-${izin.kodeIzin}-checkout`;
    fireAndForgetPushNotification({
      title: `Santri Keluar Pondok: ${izin.namaSantri}`,
      body: `${izin.jenisIzin} (${izin.kodeIzin}) telah diverifikasi keluar gerbang pada ${waktuAktual}.`,
      targetRoles:
        checkoutPrivateIds.length > 0
          ? ['pengurus', 'dewan_pengasuh', 'asatidz', 'santri', 'wali_santri']
          : ['pengurus', 'dewan_pengasuh', 'asatidz'],
      ...(checkoutPrivateIds.length > 0
        ? {
            targetSantriId: izin.santriId || undefined,
            targetSantriIds: checkoutPrivateIds,
          }
        : {}),
      kodeIzin: izin.kodeIzin,
      event: 'checkout',
      tag: checkoutTag,
      dedupKey: checkoutTag,
    });
    return { data: izin } as T;
  }

  const izinCheckinMatch = route.match(/^\/perizinan\/([^/]+)\/verify-checkin$/);
  if (method === 'POST' && izinCheckinMatch) {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    const id = decodeURIComponent(izinCheckinMatch[1]);
    const izin = store.perizinan.find((p) => p.id === id);
    if (!izin) {
      throw new BackendHttpError('Data perizinan tidak ditemukan.', 404);
    }
    if (!canApproveOrVerifyIzin(user)) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Verifikasi kembali gerbang hanya dapat dilakukan oleh Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }
    const localLooksReturned =
      izin.status === 'kembali_tepat_waktu' ||
      izin.status === 'kembali_terlambat' ||
      Boolean(izin.waktuKembaliAktual);
    if (localLooksReturned) {
      if (isD1ProxyConfigured()) {
        const d1Check = await verifyPulanganReturnedInD1(id);
        if (d1Check.checked && !d1Check.returned) {
          // Data lokal stale: di D1 belum tercatat kembali, izinkan retry check-in!
          izin.status = 'sedang_keluar';
          izin.waktuKembaliAktual = null;
          izin.keterlambatanMenit = 0;
          izin.metodeVerifikasiKembali = null;
          izin.petugasKembali = null;
          izin.alasanManualKembali = null;
          writeStateToLocalStorage(store);
        } else {
          if (d1Check.checked && d1Check.returned && d1Check.waktuKembaliAktual) {
            izin.waktuKembaliAktual = d1Check.waktuKembaliAktual;
            if (
              d1Check.status === 'kembali_tepat_waktu' ||
              d1Check.status === 'kembali_terlambat'
            ) {
              izin.status = d1Check.status;
            }
            writeStateToLocalStorage(store);
          }
          throw new BackendHttpError(
            'Izin ini sudah selesai dicatat kembali. Waktu kembali pertama terkunci.',
            409
          );
        }
      } else {
        throw new BackendHttpError(
          'Izin ini sudah selesai dicatat kembali. Waktu kembali pertama terkunci.',
          409
        );
      }
    }
    if (izin.status !== 'sedang_keluar') {
      throw new BackendHttpError(
        'Hanya santri dengan status sedang keluar yang dapat diverifikasi kembali.',
        400
      );
    }

    const metode = cleanStr(body.metode, 30) as VerificationMethod;
    const qrTokenInput = cleanStr(body.qrToken, 100);
    const petugasNama = cleanStr(body.petugasIdentitas, 120) || formatApproverIdentity(user);
    const alasanManual = cleanStr(body.alasanManual, 250);
    const catatanPetugas = cleanStr(body.catatanPetugas, 250);
    const waktuAktual = cleanStr(body.waktuAktual, 40) || new Date().toISOString().slice(0, 19);

    if (!['qr_code', 'face_recognition', 'face_recognition_sim', 'manual'].includes(metode)) {
      throw new BackendHttpError('Metode verifikasi tidak valid.', 400);
    }

    const santri = store.santri.find((s) => s.id === izin.santriId);
    if (metode === 'qr_code') {
      if (!santri || qrTokenInput !== santri.qrCodeToken) {
        throw new BackendHttpError(
          'Kode QR tidak cocok. Alihkan ke Verifikasi Manual dengan mengisi alasan dan identitas petugas.',
          400
        );
      }
    }

    if (metode === 'face_recognition') {
      if (!santri || !santri.faceEnrolled) {
        throw new BackendHttpError(
          'Wajah santri belum terdaftar — pindah ke tab Daftar Wajah terlebih dahulu atau gunakan QR Code.',
          400
        );
      }
    }

    if (metode === 'manual' && (!alasanManual || !petugasNama)) {
      throw new BackendHttpError(
        'Verifikasi manual wajib mencantumkan identitas petugas dan alasan.',
        400
      );
    }

    const lateMinutes = computeLatenessMinutes(izin.batasKembali, waktuAktual);
    const dirtyKeys =
      lateMinutes > 0 && santri
        ? ['perizinan', 'auditLogs', 'santri', 'kedisiplinan']
        : ['perizinan', 'auditLogs'];
    const snapshotCheckin = captureCollectionSnapshot(store, dirtyKeys);

    izin.waktuKembaliAktual = waktuAktual;
    izin.metodeVerifikasiKembali = metode;
    izin.petugasKembali = petugasNama;
    izin.alasanManualKembali = metode === 'manual' ? alasanManual : null;
    izin.keterlambatanMenit = lateMinutes;
    izin.status = lateMinutes > 0 ? 'kembali_terlambat' : 'kembali_tepat_waktu';
    if (catatanPetugas) {
      izin.catatanPetugas = catatanPetugas;
    }

    if (lateMinutes > 0 && santri) {
      santri.poinKedisiplinan = Math.max(0, santri.poinKedisiplinan - 5);
      store.kedisiplinan.unshift({
        id: genId('dsp'),
        santriId: santri.id,
        namaSantri: santri.nama,
        tanggal: waktuAktual.slice(0, 10),
        jenis: 'pelanggaran',
        kategori: 'Keterlambatan Izin',
        poin: -5,
        keterangan: `Kembali terlambat ${lateMinutes} menit pada izin ${izin.kodeIzin}.`,
        petugas: petugasNama,
      });
    }

    const methodLabel =
      metode === 'face_recognition' || metode === 'face_recognition_sim'
        ? 'Face Recognition'
        : metode === 'qr_code'
        ? 'QR Code'
        : 'Manual';

    const isLiburanReturn = izin.jenisIzin === 'Liburan Resmi';
    addAuditLog(store, {
      aksi: isLiburanReturn
        ? metode === 'manual'
          ? 'VERIFIKASI_MANUAL_LIBURAN_KEMBALI'
          : 'VERIFIKASI_LIBURAN_KEMBALI'
        : metode === 'manual'
        ? 'VERIFIKASI_MANUAL_KEMBALI'
        : 'VERIFIKASI_KEMBALI',
      kategori: isLiburanReturn ? 'Mode Liburan' : 'Perizinan',
      aktorId: user.id,
      aktorNama: petugasNama,
      aktorRole: user.role,
      target: `${izin.kodeIzin} · ${izin.namaSantri} (NIS ${izin.nisSantri})`,
      detail: `${
        isLiburanReturn
          ? `Transaksi: Check-In Kembali Liburan | Status: KEMBALI | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit${
              metode === 'manual' ? ` | Alasan manual: ${alasanManual}` : ''
            }`
          : metode === 'manual'
          ? `Transaksi: Check-In Kembali | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit | Alasan manual: ${alasanManual}`
          : `Transaksi: Check-In Kembali | Metode: ${methodLabel} | Waktu: ${waktuAktual} | Keterlambatan: ${lateMinutes} menit`
      }${formatVerificationMetaDetail(body.verificationMeta)}`,
      status: lateMinutes > 0 || metode === 'manual' ? 'peringatan' : 'berhasil',
    });

    if (isD1ProxyConfigured()) {
      const d1Write = await updatePulanganD1(izin as unknown as Record<string, unknown>);
      if (!d1Write.ok) {
        restoreCollectionSnapshot(store, snapshotCheckin);
        writeStateToLocalStorage(store);
        throw new BackendHttpError(
          `Gagal menyimpan status kembali ke Cloudflare D1: ${d1Write.error || 'koneksi gagal'}. Silakan coba lagi.`,
          d1Write.queued ? 503 : 502
        );
      }
      invalidateD1Cache('pulangan');
      writeStateToLocalStorage(store);
    } else {
      await persistOrLocalFallbackOn402(
        store,
        dirtyKeys,
        snapshotCheckin,
        'Menyimpan verifikasi kembali'
      );
    }
    appendLogToSheets('permissions_logs', {
      id: genId('prm'),
      ts: getJakartaNowIso(),
      actor: petugasNama,
      role: user.role,
      action: isLiburanReturn
        ? metode === 'manual'
          ? 'VERIFIKASI_MANUAL_LIBURAN_KEMBALI'
          : 'VERIFIKASI_LIBURAN_KEMBALI'
        : metode === 'manual'
        ? 'VERIFIKASI_MANUAL_KEMBALI'
        : 'VERIFIKASI_KEMBALI',
      key: `${izin.kodeIzin}|${izin.santriId}`,
      meta: {
        izinId: izin.id,
        kodeIzin: izin.kodeIzin,
        santriId: izin.santriId,
        namaSantri: izin.namaSantri,
        nisSantri: izin.nisSantri,
        metode,
        waktuKembaliAktual: waktuAktual,
        keterlambatanMenit: lateMinutes,
        alasanManual: metode === 'manual' ? alasanManual : null,
        catatanPetugas: catatanPetugas || null,
        status: izin.status,
      },
    });
    const checkinPrivateIds = Array.from(
      new Set([izin.santriId, izin.nisSantri].filter(Boolean))
    );
    const checkinTag = `alhikam-izin-${izin.kodeIzin}-checkin`;
    fireAndForgetPushNotification({
      title: `Santri Kembali ke Pondok: ${izin.namaSantri}`,
      body:
        lateMinutes > 0
          ? `${izin.namaSantri} (${izin.kodeIzin}) tercatat kembali dengan keterlambatan ${lateMinutes} menit.`
          : `${izin.namaSantri} (${izin.kodeIzin}) telah kembali ke pondok tepat waktu.`,
      targetRoles:
        checkinPrivateIds.length > 0
          ? ['pengurus', 'dewan_pengasuh', 'asatidz', 'santri', 'wali_santri']
          : ['pengurus', 'dewan_pengasuh', 'asatidz'],
      ...(checkinPrivateIds.length > 0
        ? {
            targetSantriId: izin.santriId || undefined,
            targetSantriIds: checkinPrivateIds,
          }
        : {}),
      kodeIzin: izin.kodeIzin,
      event: 'checkin',
      tag: checkinTag,
      dedupKey: checkinTag,
    });
    return { data: izin } as T;
  }

  if (method === 'POST' && route === '/gate/scan-log') {
    requireRole(user, ['pengurus', 'dewan_pengasuh']);
    if (!canApproveOrVerifyIzin(user)) {
      throw new BackendHttpError(
        'Akses Khusus Divisi Keamanan: Pencatatan aktivitas Pos Gerbang hanya untuk Dewan Pengasuh atau Pengurus Keamanan & Gerbang.',
        403
      );
    }
    const santriId = normalizeRefId(cleanStr(body.santriId, 60));
    const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
    if (!santri) {
      throw new BackendHttpError('Data santri tidak ditemukan.', 404);
    }

    const metode = cleanStr(body.metode, 30) as VerificationMethod;
    if (!['qr_code', 'face_recognition'].includes(metode)) {
      throw new BackendHttpError('Metode verifikasi gerbang tidak valid.', 400);
    }

    const statusIzinLabel = cleanStr(body.statusIzinLabel, 120) || 'Di Dalam Pondok';
    const petugasNama = cleanStr(body.petugasIdentitas, 120) || formatApproverIdentity(user);
    const confidence =
      typeof body.confidence === 'number' && !Number.isNaN(body.confidence)
        ? Math.round(body.confidence)
        : null;
    const waktuAktual = cleanStr(body.waktuAktual, 40) || new Date().toISOString().slice(0, 19);
    const methodLabel = metode === 'face_recognition' ? 'Verifikasi Wajah' : 'Verifikasi QR';

    const snapshotGateLog = captureCollectionSnapshot(store, ['auditLogs']);
    const logEntry = addAuditLog(store, {
      aksi: 'VERIFIKASI_GERBANG',
      kategori: 'Perizinan',
      aktorId: user.id,
      aktorNama: petugasNama,
      aktorRole: user.role,
      target: `${santri.nama} (NIS ${santri.nis})`,
      detail: `Pos Gerbang · Metode: ${methodLabel}${confidence !== null ? ` (${confidence}%)` : ''} | Status Izin: ${statusIzinLabel} | Waktu: ${waktuAktual}`,
      status: 'berhasil',
    });
    await persistOrLocalFallbackOn402(
      store,
      ['auditLogs'],
      snapshotGateLog,
      'Menyimpan log Pos Gerbang'
    );
    return { data: logEntry } as T;
  }

  return HANDLER_NOT_MATCHED;
}
