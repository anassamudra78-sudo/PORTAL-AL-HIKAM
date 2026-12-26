/**
 * Domain backend routes for Keuangan & Kas Santri:
 * - GET /keuangan, PATCH /keuangan/privacy
 * - POST /keuangan/tagihan, POST /keuangan/tagihan/:id/pay,
 *   PATCH /keuangan/tagihan/:id/status, DELETE /keuangan/tagihan/:id
 * - POST /keuangan/kas, PATCH /keuangan/kas/:id, DELETE /keuangan/kas/:id
 * - GET /kas-santri, POST /kas-santri/toggle
 *
 * One-way DAG: imports only from ./core, ../defaultSeedData,
 * ../../shared/relations, ../../shared/types.
 */

import {
  getJakartaNowIso,
  getJakartaTodayDate,
  type PortalStoreState,
} from '../defaultSeedData';
import { normalizeRefId, normalizeTextKey } from '../../shared/relations';
import {
  hasBendaharaKasSantriAuthority,
  hasBendaharaUtamaAuthority,
  userHasRole,
  type KasRecord,
  type KasSantriRecord,
  type TagihanRecord,
  type UserAccount,
} from '../../shared/types';
import {
  BackendHttpError,
  ROUTE_NOT_HANDLED,
  addAuditLog,
  captureCollectionSnapshot,
  cleanStr,
  genId,
  getScopedSantriIds,
  isSupabaseConfigured,
  nextSequentialCode,
  persistChanges,
  persistOrThrow,
  refreshCollectionsFromSupabase,
  requireRole,
} from './core';

export const HANDLER_NOT_MATCHED = ROUTE_NOT_HANDLED;

export interface KeuanganRouteContext {
  store: PortalStoreState;
  method: string;
  route: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
  user: UserAccount;
}

export async function handleKeuanganRoutes<T>(
  ctx: KeuanganRouteContext
): Promise<T | typeof HANDLER_NOT_MATCHED> {
  const { store, method, route, query, body, user } = ctx;

  // -------------------------------------------------------------------------
  // KEUANGAN & KAS SANTRI ROUTES
  // -------------------------------------------------------------------------

  if (method === 'GET' && route === '/keuangan') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'wali_santri', 'santri']);
    if (user.role === 'santri') {
      const tagihan = user.santriId
        ? store.tagihan.filter((t) => t.santriId === user.santriId)
        : [];
      return { tagihan, kas: [], kasUtamaVisible: false } as T;
    }
    if (user.role === 'wali_santri') {
      const scopedIds = getScopedSantriIds(user) ?? [];
      const tagihan = store.tagihan.filter((t) => scopedIds.includes(t.santriId));
      return { tagihan, kas: [], kasUtamaVisible: false } as T;
    }

    const canSeeKasUtama =
      hasBendaharaUtamaAuthority(user) ||
      (userHasRole(user, 'dewan_pengasuh') && store.keuanganConfig.tampilkanKasUtamaKePengasuh);

    if (!canSeeKasUtama) {
      const waliTagihan = userHasRole(user, 'wali_santri')
        ? store.tagihan.filter((t) =>
            new Set([
              ...(user.anakIds ?? []),
              ...(user.linkedSantriIds ?? []),
              ...(user.santriId ? [user.santriId] : []),
            ]).has(t.santriId)
          )
        : [];
      return {
        tagihan: waliTagihan,
        kas: [],
        kasUtamaVisible: false,
        keuanganConfig: store.keuanganConfig,
      } as T;
    }

    return {
      tagihan: store.tagihan,
      kas: store.kas,
      kasUtamaVisible: true,
      keuanganConfig: store.keuanganConfig,
    } as T;
  }

  if (method === 'PATCH' && route === '/keuangan/privacy') {
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_PRIVASI_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: 'Privasi Kas Utama',
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengubah privasi Kas Utama.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Hanya Bendahara Utama (Syahriah & Kas Pondok) atau Superadmin yang dapat mengatur privasi Kas Utama.',
        403
      );
    }

    const snapshotPrivacy = captureCollectionSnapshot(store, ['keuanganConfig', 'auditLogs']);
    const nextVisible = Boolean(body.tampilkanKasUtamaKePengasuh);
    store.keuanganConfig = {
      tampilkanKasUtamaKePengasuh: nextVisible,
      diperbaruiOleh: user.nama,
      diperbaruiPada: getJakartaNowIso(),
    };

    addAuditLog(store, {
      aksi: 'UBAH_PRIVASI_KAS_UTAMA',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: 'Akses Dewan Pengasuh ke Kas Utama',
      detail: nextVisible
        ? 'Bendahara Utama mengizinkan Dewan Pengasuh melihat rincian Kas Utama & Syahriah.'
        : 'Bendahara Utama menyembunyikan rincian Kas Utama & Syahriah dari Dewan Pengasuh.',
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['keuanganConfig', 'auditLogs'],
      snapshotPrivacy,
      'Menyimpan privasi kas'
    );
    return { keuanganConfig: store.keuanganConfig } as T;
  }

  if (method === 'POST' && route === '/keuangan/tagihan') {
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_TAMBAH_TAGIHAN',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: cleanStr(body.periode, 50) || 'Tagihan Syahriah',
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menerbitkan tagihan Syahriah.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Bendahara Utama atau Superadmin yang dapat menerbitkan tagihan Syahriah.',
        403
      );
    }
    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tagihan', 'santri'], true);
    }
    const santriId = normalizeRefId(cleanStr(body.santriId, 60));
    const periode = cleanStr(body.periode, 50);
    const jenisTagihan = cleanStr(body.jenisTagihan, 100) || 'Syahriah & Konsumsi Asrama';
    const nominal = Number(body.nominal);
    const jatuhTempo = cleanStr(body.jatuhTempo, 20) || '2026-12-10';

    const santri = store.santri.find((s) => normalizeRefId(s.id) === santriId);
    if (!santri || !periode || Number.isNaN(nominal) || nominal <= 0) {
      throw new BackendHttpError('Santri, periode, dan nominal tagihan wajib valid.', 400);
    }

    if (
      store.tagihan.some(
        (t) =>
          normalizeRefId(t.santriId) === normalizeRefId(santri.id) &&
          normalizeTextKey(t.periode) === normalizeTextKey(periode) &&
          normalizeTextKey(t.jenisTagihan) === normalizeTextKey(jenisTagihan)
      )
    ) {
      throw new BackendHttpError(
        `Tagihan "${jenisTagihan}" periode "${periode}" untuk ${santri.nama} sudah diterbitkan sebelumnya.`,
        409
      );
    }

    const snapshotTagihan = captureCollectionSnapshot(store, ['tagihan', 'auditLogs']);
    const kodeTagihan = nextSequentialCode(
      store.tagihan.map((t) => t.kodeTagihan),
      'SPP-2026-',
      101,
      3
    );

    const record: TagihanRecord = {
      id: genId('tgh'),
      kodeTagihan,
      santriId: santri.id,
      namaSantri: santri.nama,
      nisSantri: santri.nis,
      periode,
      jenisTagihan,
      nominal,
      jatuhTempo,
      status: 'belum_bayar',
      tanggalBayar: null,
      metodeBayar: null,
      catatan: null,
    };

    store.tagihan.unshift(record);
    addAuditLog(store, {
      aksi: 'TAMBAH_TAGIHAN_SPP',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${record.kodeTagihan} · ${santri.nama}`,
      detail: `Menerbitkan tagihan "${jenisTagihan}" periode ${periode} sebesar Rp${nominal.toLocaleString('id-ID')}.`,
      status: 'berhasil',
    });
    await persistOrThrow(
      store,
      ['tagihan', 'auditLogs'],
      snapshotTagihan,
      'Menerbitkan tagihan SPP'
    );
    return { data: record } as T;
  }

  const tagihanPayMatch = route.match(/^\/keuangan\/tagihan\/([^/]+)\/pay$/);
  if (method === 'POST' && tagihanPayMatch) {
    requireRole(user, ['wali_santri', 'pengurus', 'superadmin']);
    const requestedAction = cleanStr(body.action, 40);
    const requestedSumber = cleanStr(body.sumberPengajuan, 30);
    const canVerifyPayment = hasBendaharaUtamaAuthority(user);

    if (!canVerifyPayment && !userHasRole(user, 'wali_santri')) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_VERIFIKASI_SPP',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: decodeURIComponent(tagihanPayMatch[1]),
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba memverifikasi pembayaran Syahriah.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Verifikasi pembayaran Syahriah khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }
    if (requestedAction === 'verifikasi_bendahara' && !canVerifyPayment) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_VERIFIKASI_SPP',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: decodeURIComponent(tagihanPayMatch[1]),
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengesahkan status lunas.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Verifikasi pembayaran Syahriah khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }

    const isWaliConfirmation =
      requestedAction === 'konfirmasi_wali' ||
      requestedSumber === 'wali_santri' ||
      user.authenticatedRole === 'wali_santri' ||
      !canVerifyPayment;

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tagihan', 'kas'], true);
    }
    const id = decodeURIComponent(tagihanPayMatch[1]);
    const tagihan = store.tagihan.find((t) => t.id === id);
    if (!tagihan) {
      throw new BackendHttpError('Tagihan tidak ditemukan.', 404);
    }

    if (isWaliConfirmation && !userHasRole(user, 'superadmin') && !canVerifyPayment) {
      const waliSantriIds = new Set<string>([
        ...(user.anakIds ?? []),
        ...(user.linkedSantriIds ?? []),
        ...(user.santriId ? [user.santriId] : []),
      ]);
      if (!waliSantriIds.has(tagihan.santriId)) {
        throw new BackendHttpError('Anda tidak memiliki akses pada tagihan ini.', 403);
      }
    }
    if (tagihan.status === 'lunas') {
      throw new BackendHttpError('Tagihan ini sudah berstatus lunas.', 409);
    }
    if (isWaliConfirmation && tagihan.status === 'menunggu_verifikasi') {
      throw new BackendHttpError(
        'Konfirmasi pembayaran sudah dikirim dan sedang menunggu verifikasi Bendahara.',
        409
      );
    }

    const metodeBayar = cleanStr(body.metodeBayar, 80) || 'Transfer Bank Syariah';
    const catatan = cleanStr(body.catatan, 200);
    const dirty = isWaliConfirmation ? ['tagihan', 'auditLogs'] : ['tagihan', 'kas', 'auditLogs'];
    const snapshotPay = captureCollectionSnapshot(store, dirty);

    if (isWaliConfirmation) {
      tagihan.status = 'menunggu_verifikasi';
      tagihan.tanggalBayar = new Date().toISOString().slice(0, 10);
      tagihan.metodeBayar = metodeBayar;
      tagihan.catatan =
        catatan || 'Konfirmasi pembayaran dikirim oleh wali santri (Menunggu Verifikasi Bendahara).';

      addAuditLog(store, {
        aksi: 'KONFIRMASI_PEMBAYARAN_WALI',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: 'wali_santri',
        target: `${tagihan.kodeTagihan} · ${tagihan.namaSantri}`,
        detail: `Wali santri mengirim konfirmasi pembayaran ${tagihan.periode} sebesar Rp${tagihan.nominal.toLocaleString('id-ID')} (${metodeBayar}) dan menunggu verifikasi Bendahara.`,
        status: 'berhasil',
      });
    } else {
      tagihan.status = 'lunas';
      tagihan.tanggalBayar = tagihan.tanggalBayar || new Date().toISOString().slice(0, 10);
      tagihan.metodeBayar = tagihan.metodeBayar || metodeBayar;
      tagihan.catatan = catatan || `Diverifikasi lunas oleh ${user.nama}.`;

      store.kas.unshift({
        id: genId('kas'),
        tanggal: new Date().toISOString().slice(0, 10),
        kategori: 'Penerimaan Syahriah',
        jenis: 'pemasukan',
        nominal: tagihan.nominal,
        keterangan: `Pelunasan ${tagihan.kodeTagihan} — ${tagihan.namaSantri} (${tagihan.periode})`,
        dicatatOleh: user.nama,
      });
      addAuditLog(store, {
        aksi: 'VERIFIKASI_PEMBAYARAN_SPP',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: user.nama,
        aktorRole: user.role,
        target: `${tagihan.kodeTagihan} · ${tagihan.namaSantri}`,
        detail: `Tagihan ${tagihan.periode} sebesar Rp${tagihan.nominal.toLocaleString('id-ID')} disahkan lunas.`,
        status: 'berhasil',
      });
    }

    await persistOrThrow(store, dirty, snapshotPay, 'Menyimpan pembayaran tagihan');
    return { data: tagihan } as T;
  }

  const tagihanStatusMatch = route.match(/^\/keuangan\/tagihan\/([^/]+)\/status$/);
  if (method === 'PATCH' && tagihanStatusMatch) {
    const id = decodeURIComponent(tagihanStatusMatch[1]);
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_UBAH_STATUS_TAGIHAN',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: id,
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengubah status lunas tagihan.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Perubahan status tagihan khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }

    const nextStatus = cleanStr(body.status, 30) as TagihanRecord['status'];
    if (!['belum_bayar', 'menunggu_verifikasi', 'lunas'].includes(nextStatus)) {
      throw new BackendHttpError('Status tagihan tidak valid.', 400);
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tagihan', 'kas'], true);
    }
    const tagihan = store.tagihan.find((t) => t.id === id);
    if (!tagihan) {
      throw new BackendHttpError('Tagihan tidak ditemukan.', 404);
    }

    const prevStatus = tagihan.status;
    if (prevStatus === nextStatus) {
      return { data: tagihan } as T;
    }

    const catatan = cleanStr(body.catatan, 200);
    const snapshotStatus = captureCollectionSnapshot(store, ['tagihan', 'kas', 'auditLogs']);
    let kasAdjusted = false;

    if (prevStatus === 'lunas' && nextStatus !== 'lunas') {
      const kasPrefix = `Pelunasan ${tagihan.kodeTagihan} —`;
      const idxKas = store.kas.findIndex(
        (k) =>
          k.kategori === 'Penerimaan Syahriah' &&
          k.jenis === 'pemasukan' &&
          k.nominal === tagihan.nominal &&
          k.keterangan.startsWith(kasPrefix)
      );
      if (idxKas >= 0) {
        store.kas.splice(idxKas, 1);
        kasAdjusted = true;
      }
      tagihan.status = nextStatus;
      if (nextStatus === 'belum_bayar') {
        tagihan.tanggalBayar = null;
        tagihan.metodeBayar = null;
        tagihan.catatan = catatan || `Status lunas dibatalkan oleh ${user.nama}.`;
      } else {
        tagihan.catatan =
          catatan || `Dikembalikan ke antrean verifikasi oleh ${user.nama}.`;
      }
    } else if (nextStatus === 'lunas') {
      tagihan.status = 'lunas';
      tagihan.tanggalBayar = tagihan.tanggalBayar || getJakartaTodayDate();
      tagihan.metodeBayar = tagihan.metodeBayar || 'Tunai / Verifikasi Bendahara';
      tagihan.catatan = catatan || `Disahkan lunas oleh ${user.nama}.`;
      store.kas.unshift({
        id: genId('kas'),
        tanggal: getJakartaTodayDate(),
        kategori: 'Penerimaan Syahriah',
        jenis: 'pemasukan',
        nominal: tagihan.nominal,
        keterangan: `Pelunasan ${tagihan.kodeTagihan} — ${tagihan.namaSantri} (${tagihan.periode})`,
        dicatatOleh: user.nama,
      });
      kasAdjusted = true;
    } else {
      tagihan.status = nextStatus;
      if (nextStatus === 'belum_bayar') {
        tagihan.tanggalBayar = null;
        tagihan.metodeBayar = null;
      }
      if (catatan) {
        tagihan.catatan = catatan;
      }
    }

    addAuditLog(store, {
      aksi: 'UBAH_STATUS_TAGIHAN_SPP',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${tagihan.kodeTagihan} · ${tagihan.namaSantri}`,
      detail: `Mengubah status tagihan ${tagihan.periode} (Rp${tagihan.nominal.toLocaleString('id-ID')}) dari "${prevStatus}" menjadi "${nextStatus}"${kasAdjusted ? ' dan menyelaraskan mutasi kas terkait' : ''}.`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['tagihan', 'kas', 'auditLogs'],
      snapshotStatus,
      'Memperbarui status tagihan SPP'
    );
    return { data: tagihan } as T;
  }

  const tagihanItemMatch = route.match(/^\/keuangan\/tagihan\/([^/]+)$/);
  if (method === 'DELETE' && tagihanItemMatch) {
    const id = decodeURIComponent(tagihanItemMatch[1]);
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_HAPUS_TAGIHAN',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: id,
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menghapus tagihan Syahriah.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Hanya Bendahara Utama atau Superadmin yang dapat menghapus tagihan Syahriah.',
        403
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['tagihan', 'kas'], true);
    }
    const idx = store.tagihan.findIndex((t) => t.id === id);
    if (idx < 0) {
      throw new BackendHttpError('Tagihan tidak ditemukan.', 404);
    }

    const removed = store.tagihan[idx];
    const snapshotDelTagihan = captureCollectionSnapshot(store, ['tagihan', 'kas', 'auditLogs']);
    store.tagihan.splice(idx, 1);

    let kasRemoved = false;
    if (removed.status === 'lunas') {
      const kasPrefix = `Pelunasan ${removed.kodeTagihan} —`;
      const idxKas = store.kas.findIndex(
        (k) =>
          k.kategori === 'Penerimaan Syahriah' &&
          k.jenis === 'pemasukan' &&
          k.nominal === removed.nominal &&
          k.keterangan.startsWith(kasPrefix)
      );
      if (idxKas >= 0) {
        store.kas.splice(idxKas, 1);
        kasRemoved = true;
      }
    }

    addAuditLog(store, {
      aksi: 'HAPUS_TAGIHAN_SPP',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.kodeTagihan} · ${removed.namaSantri}`,
      detail: `Menghapus tagihan ${removed.periode} sebesar Rp${removed.nominal.toLocaleString('id-ID')} (status sebelumnya: ${removed.status})${kasRemoved ? ' beserta mutasi pelunasan terkait' : ''}.`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      kasRemoved ? ['tagihan', 'kas', 'auditLogs'] : ['tagihan', 'auditLogs'],
      snapshotDelTagihan,
      'Menghapus tagihan SPP'
    );
    return { deletedId: removed.id } as T;
  }

  if (method === 'POST' && route === '/keuangan/kas') {
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_TAMBAH_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: cleanStr(body.kategori, 80) || 'Mutasi Kas',
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menambah transaksi kas.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Pencatatan Kas Utama khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }
    const kategori = cleanStr(body.kategori, 80);
    const jenis = body.jenis === 'pengeluaran' ? 'pengeluaran' : 'pemasukan';
    const nominal = Number(body.nominal);
    const keterangan = cleanStr(body.keterangan, 240);

    if (!kategori || !keterangan || Number.isNaN(nominal) || nominal <= 0) {
      throw new BackendHttpError(
        'Kategori, keterangan, dan nominal wajib diisi dengan benar.',
        400
      );
    }

    const snapshotKas = captureCollectionSnapshot(store, ['kas', 'auditLogs']);
    const record: KasRecord = {
      id: genId('kas'),
      tanggal: getJakartaTodayDate(),
      kategori,
      jenis,
      nominal,
      keterangan,
      dicatatOleh: user.nama,
    };
    store.kas.unshift(record);
    addAuditLog(store, {
      aksi: 'TAMBAH_MUTASI_KAS',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} · ${kategori}`,
      detail: `Mencatat mutasi kas ${jenis} sebesar Rp${nominal.toLocaleString('id-ID')}: ${keterangan}`,
      status: 'berhasil',
    });
    await persistOrThrow(store, ['kas', 'auditLogs'], snapshotKas, 'Menyimpan transaksi kas');
    return { data: record } as T;
  }

  const kasItemMatch = route.match(/^\/keuangan\/kas\/([^/]+)$/);
  if (method === 'PATCH' && kasItemMatch) {
    const id = decodeURIComponent(kasItemMatch[1]);
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_UBAH_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: id,
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba mengubah mutasi kas.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Perubahan data kas khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kas'], true);
    }
    const existing = store.kas.find((k) => k.id === id);
    if (!existing) {
      throw new BackendHttpError('Data mutasi kas tidak ditemukan.', 404);
    }

    const kategori = cleanStr(body.kategori, 80);
    const jenis = body.jenis === 'pengeluaran' ? 'pengeluaran' : 'pemasukan';
    const nominal = Number(body.nominal);
    const keterangan = cleanStr(body.keterangan, 240);
    const tanggalInput = cleanStr(body.tanggal, 20);
    const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(tanggalInput) ? tanggalInput : existing.tanggal;

    if (!kategori || !keterangan || Number.isNaN(nominal) || nominal <= 0) {
      throw new BackendHttpError(
        'Kategori, keterangan, dan nominal wajib diisi dengan benar.',
        400
      );
    }

    const snapshotPatchKas = captureCollectionSnapshot(store, ['kas', 'auditLogs']);
    const prevSummary = `${existing.jenis} ${existing.kategori} Rp${existing.nominal.toLocaleString('id-ID')}`;
    existing.kategori = kategori;
    existing.jenis = jenis;
    existing.nominal = nominal;
    existing.keterangan = keterangan;
    existing.tanggal = tanggal;

    addAuditLog(store, {
      aksi: 'UBAH_MUTASI_KAS',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} · ${kategori}`,
      detail: `Mengubah mutasi kas (${prevSummary}) menjadi ${jenis} ${kategori} Rp${nominal.toLocaleString('id-ID')}: ${keterangan}`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['kas', 'auditLogs'],
      snapshotPatchKas,
      'Memperbarui transaksi kas'
    );
    return { data: existing } as T;
  }

  if (method === 'DELETE' && kasItemMatch) {
    const id = decodeURIComponent(kasItemMatch[1]);
    if (!hasBendaharaUtamaAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_HAPUS_KAS',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: id,
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Utama atau Superadmin mencoba menghapus mutasi kas.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Penghapusan mutasi kas khusus untuk Bendahara Utama atau Superadmin.',
        403
      );
    }

    if (isSupabaseConfigured()) {
      await refreshCollectionsFromSupabase(store, ['kas'], true);
    }
    const idx = store.kas.findIndex((k) => k.id === id);
    if (idx < 0) {
      throw new BackendHttpError('Data mutasi kas tidak ditemukan.', 404);
    }

    const removed = store.kas[idx];
    const snapshotDelKas = captureCollectionSnapshot(store, ['kas', 'auditLogs']);
    store.kas.splice(idx, 1);

    addAuditLog(store, {
      aksi: 'HAPUS_MUTASI_KAS',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${removed.jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'} · ${removed.kategori}`,
      detail: `Menghapus mutasi kas ${removed.jenis} tanggal ${removed.tanggal} sebesar Rp${removed.nominal.toLocaleString('id-ID')}: ${removed.keterangan}`,
      status: 'berhasil',
    });

    await persistOrThrow(store, ['kas', 'auditLogs'], snapshotDelKas, 'Menghapus transaksi kas');
    return { deletedId: removed.id } as T;
  }

  if (method === 'GET' && route === '/kas-santri') {
    requireRole(user, ['dewan_pengasuh', 'pengurus', 'superadmin']);
    const requestedPeriode = cleanStr(query.get('periode'), 10);
    const periode = /^\d{4}-\d{2}$/.test(requestedPeriode)
      ? requestedPeriode
      : getJakartaTodayDate().slice(0, 7);

    const activeSantri = store.santri.filter((s) => s.status === 'aktif');
    const records: KasSantriRecord[] = activeSantri.map((s) => {
      const existing = store.kasSantri.find(
        (k) => k.santriId === s.id && k.periode === periode
      );
      if (existing) return existing;
      return {
        id: `ksn-virtual-${s.id}-${periode}`,
        santriId: s.id,
        namaSantri: s.nama,
        nisSantri: s.nis,
        asrama: s.asrama,
        periode,
        nominal: 10000,
        status: 'belum_bayar',
        tanggalSetor: null,
        dicatatOleh: null,
        catatan: null,
      };
    });

    const lunasCount = records.filter((r) => r.status === 'lunas').length;
    const belumBayarCount = records.length - lunasCount;
    const saldoPeriodeIni = records
      .filter((r) => r.status === 'lunas')
      .reduce((acc, r) => acc + r.nominal, 0);
    const totalTerkumpulSemuaPeriode = store.kasSantri
      .filter((r) => r.status === 'lunas')
      .reduce((acc, r) => acc + r.nominal, 0);

    return {
      periode,
      nominalIuran: 10000,
      summary: {
        totalSantriAktif: records.length,
        lunasCount,
        belumBayarCount,
        saldoPeriodeIni,
        totalTerkumpul: totalTerkumpulSemuaPeriode,
      },
      records,
    } as T;
  }

  if (method === 'POST' && route === '/kas-santri/toggle') {
    if (!hasBendaharaKasSantriAuthority(user)) {
      addAuditLog(store, {
        aksi: 'AKSES_DITOLAK_KAS_SANTRI',
        kategori: 'Keuangan',
        aktorId: user.id,
        aktorNama: `${user.nama} (${user.kodeIdentitas})`,
        aktorRole: user.role,
        target: cleanStr(body.santriId, 60) || 'Kas Santri',
        detail:
          'Penolakan akses: Pengguna tanpa wewenang Bendahara Kas Santri, Bendahara Utama, atau Superadmin mencoba mengubah status Kas Santri.',
        status: 'ditolak',
      });
      await persistChanges(store, ['auditLogs']).catch(() => undefined);
      throw new BackendHttpError(
        'Akses ditolak: Pencatatan Kas Santri hanya untuk Bendahara Kas Santri, Bendahara Utama, atau Superadmin.',
        403
      );
    }

    const santriId = cleanStr(body.santriId, 60);
    const periodeRaw = cleanStr(body.periode, 10);
    const periode = /^\d{4}-\d{2}$/.test(periodeRaw)
      ? periodeRaw
      : getJakartaTodayDate().slice(0, 7);
    const nextStatus: 'lunas' | 'belum_bayar' =
      body.status === 'belum_bayar' ? 'belum_bayar' : 'lunas';
    const catatan = cleanStr(body.catatan, 200);

    const santri = store.santri.find((s) => s.id === santriId);
    if (!santri) {
      throw new BackendHttpError('Santri tidak ditemukan.', 404);
    }

    const snapshotKasSantri = captureCollectionSnapshot(store, ['kasSantri', 'auditLogs']);
    const today = getJakartaTodayDate();
    let record = store.kasSantri.find(
      (k) => normalizeRefId(k.santriId) === normalizeRefId(santri.id) && k.periode === periode
    );

    if (record) {
      record.status = nextStatus;
      record.nominal = 10000;
      record.tanggalSetor = nextStatus === 'lunas' ? today : null;
      record.dicatatOleh = nextStatus === 'lunas' ? user.nama : null;
      record.catatan =
        catatan || (nextStatus === 'lunas' ? 'Setor iuran kas santri Rp 10.000' : null);
    } else {
      record = {
        id: genId('ksn'),
        santriId: santri.id,
        namaSantri: santri.nama,
        nisSantri: santri.nis,
        asrama: santri.asrama,
        periode,
        nominal: 10000,
        status: nextStatus,
        tanggalSetor: nextStatus === 'lunas' ? today : null,
        dicatatOleh: nextStatus === 'lunas' ? user.nama : null,
        catatan: catatan || (nextStatus === 'lunas' ? 'Setor iuran kas santri Rp 10.000' : null),
      };
      store.kasSantri.unshift(record);
    }

    addAuditLog(store, {
      aksi: nextStatus === 'lunas' ? 'CATAT_KAS_SANTRI_LUNAS' : 'BATALKAN_KAS_SANTRI',
      kategori: 'Keuangan',
      aktorId: user.id,
      aktorNama: user.nama,
      aktorRole: user.role,
      target: `${santri.nama} (${periode})`,
      detail:
        nextStatus === 'lunas'
          ? `Kas santri periode ${periode} (Rp 10.000) ditandai lunas.`
          : `Status kas santri periode ${periode} dikembalikan ke belum bayar.`,
      status: 'berhasil',
    });

    await persistOrThrow(
      store,
      ['kasSantri', 'auditLogs'],
      snapshotKasSantri,
      'Menyimpan kas santri'
    );
    return { data: record } as T;
  }

  return HANDLER_NOT_MATCHED;
}
