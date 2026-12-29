import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Eye,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';
import type {
  KegiatanRumahItem,
  KelompokLiburanTipe,
  MonitoringLiburanResponse,
  SantriKegiatanMonitorRow,
  SantriRecord,
} from '../../shared/types';
import { apiRequest } from '../../lib/api';
import { formatDateId, formatDateTimeId } from '../../lib/format';
import {
  mergeLiburanMonitoringResponses,
  readLiburanSnapshot,
  updateLiburanSnapshotUiState,
} from '../../lib/liburanSnapshotStorage';
import {
  DataPanel,
  EmptyState,
  HorizontalBarStat,
  MetricTile,
  Modal,
  StatusIndicator,
} from '../ui/Primitives';
import {
  computeLiburanPercentage,
  evaluateLiburanItemTimeWindow,
  getJakartaTimePartsFromEpoch,
  parseServerWibIsoToEpochMs,
  TIDAK_DILAKSANAKAN_REASONS,
  UZUR_SENTINEL_KEGIATAN_ID,
  type TidakDilaksanakanReason,
} from './liburanTimeValidation';

const KELOMPOK_LABELS: Record<KelompokLiburanTipe, string> = {
  semua_aktif: 'Seluruh Santri Aktif',
  putra: 'Seluruh Santri Putra',
  putri: 'Seluruh Santri Putri',
  asrama: 'Berdasarkan Asrama Tertentu',
  pilihan: 'Pilihan Santri Tertentu',
};

export function MonitoringLiburanModule({
  data,
  santriAll,
  canManage,
  selectedDate,
  isManualDate = false,
  onChangeDate,
  onReload,
}: {
  data: MonitoringLiburanResponse | null | undefined;
  santriAll: SantriRecord[];
  canManage: boolean;
  selectedDate: string;
  isManualDate?: boolean;
  onChangeDate: (tgl: string) => void;
  onReload: (tgl?: string) => Promise<void>;
}) {
  const safeSantriAll = useMemo(() => (Array.isArray(santriAll) ? santriAll : []), [santriAll]);
  const safeData: MonitoringLiburanResponse = useMemo(() => {
    const activeDate = selectedDate || data?.tanggalTerpilih || '';
    const storedSnap = readLiburanSnapshot(activeDate || undefined)?.data ?? null;
    const sameDateSnap =
      storedSnap &&
      activeDate &&
      (storedSnap.tanggalTerpilih ?? '').trim().slice(0, 10) === activeDate.trim().slice(0, 10)
        ? storedSnap
        : !data && storedSnap
        ? storedSnap
        : null;
    const unified =
      sameDateSnap && data
        ? mergeLiburanMonitoringResponses(sameDateSnap, data).merged
        : data ?? sameDateSnap;
    const reports = Array.isArray(unified?.santriReports) ? unified.santriReports : [];
    const totalChecked = reports.reduce(
      (acc, r) => acc + (typeof r?.sudahSelesai === 'number' ? r.sudahSelesai : 0),
      0
    );
    const totalScheduled = reports.reduce(
      (acc, r) => acc + (typeof r?.totalKegiatan === 'number' ? r.totalKegiatan : 0),
      0
    );
    const sudahMengisiCount = reports.filter(
      (r) => r?.sudahMengisiTanggalIni || (typeof r?.sudahSelesai === 'number' && r.sudahSelesai > 0)
    ).length;
    const belumMengisiCount = Math.max(0, reports.length - sudahMengisiCount);
    const derivedRingkasan =
      reports.length > 0
        ? {
            totalSantriLiburan: reports.length,
            santriSudahMengisi: sudahMengisiCount,
            santriBelumMengisi: belumMengisiCount,
            persentasePelaksanaan: computeLiburanPercentage(totalChecked, totalScheduled),
          }
        : {
            totalSantriLiburan: unified?.ringkasan?.totalSantriLiburan ?? 0,
            santriSudahMengisi: unified?.ringkasan?.santriSudahMengisi ?? 0,
            santriBelumMengisi: unified?.ringkasan?.santriBelumMengisi ?? 0,
            persentasePelaksanaan: unified?.ringkasan?.persentasePelaksanaan ?? 0,
          };

    return {
      config: {
        id: unified?.config?.id ?? 'liburan-default',
        aktif: unified?.config?.aktif ?? false,
        namaPeriode: unified?.config?.namaPeriode ?? 'Mode Liburan Resmi',
        tanggalMulai: unified?.config?.tanggalMulai ?? '',
        tanggalBerakhir: unified?.config?.tanggalBerakhir ?? '',
        kelompokTipe: unified?.config?.kelompokTipe ?? 'semua_aktif',
        asramaTarget: unified?.config?.asramaTarget ?? null,
        santriIdsPilihan: Array.isArray(unified?.config?.santriIdsPilihan)
          ? unified.config.santriIdsPilihan
          : [],
        targetHarianPersen: unified?.config?.targetHarianPersen ?? 75,
        catatanKebijakan: unified?.config?.catatanKebijakan ?? '',
        diperbaruiOleh: unified?.config?.diperbaruiOleh ?? '',
        diperbaruiPada: unified?.config?.diperbaruiPada ?? '',
        statusEfektif: unified?.config?.statusEfektif ?? 'nonaktif',
        autoNonaktifKarenaBerakhir: unified?.config?.autoNonaktifKarenaBerakhir ?? false,
        pesertaSantriIds: Array.isArray(unified?.config?.pesertaSantriIds)
          ? unified.config.pesertaSantriIds
          : [],
      },
      kegiatanMaster: Array.isArray(unified?.kegiatanMaster) ? unified.kegiatanMaster : [],
      tanggalTerpilih: unified?.tanggalTerpilih ?? selectedDate ?? '',
      hariIni: unified?.hariIni ?? selectedDate ?? '',
      serverNowIso: unified?.serverNowIso,
      serverTimeVerified: unified?.serverTimeVerified,
      ringkasan: derivedRingkasan,
      santriReports: reports,
    };
  }, [data, selectedDate]);

  const serverWibNow = useMemo(() => {
    const parsedEpoch = parseServerWibIsoToEpochMs(safeData.serverNowIso);
    if (safeData.serverTimeVerified && parsedEpoch !== null) {
      return getJakartaTimePartsFromEpoch(parsedEpoch);
    }
    return null;
  }, [safeData.serverNowIso, safeData.serverTimeVerified]);

  const initialSnapUi = useMemo(
    () => readLiburanSnapshot(selectedDate || data?.tanggalTerpilih)?.ui ?? null,
    // Hanya dibaca sinkron saat mount pertama
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [subTab, setSubTab] = useState<'monitoring' | 'jadwal'>(
    () => initialSnapUi?.subTab ?? 'monitoring'
  );
  const [search, setSearch] = useState(() => initialSnapUi?.search ?? '');
  const [fillFilter, setFillFilter] = useState<'semua' | 'sudah' | 'belum'>(
    () => initialSnapUi?.fillFilter ?? 'semua'
  );

  const activeUiDate = selectedDate || safeData.tanggalTerpilih;
  const lastUiDateRef = useRef(activeUiDate);
  useEffect(() => {
    if (!activeUiDate || activeUiDate === lastUiDateRef.current) return;
    lastUiDateRef.current = activeUiDate;
    const dateSnap = readLiburanSnapshot(activeUiDate);
    if (dateSnap?.ui) {
      setSubTab(dateSnap.ui.subTab);
      setFillFilter(dateSnap.ui.fillFilter);
      setSearch(dateSnap.ui.search ?? '');
    }
  }, [activeUiDate]);

  useEffect(() => {
    if (!activeUiDate) return;
    updateLiburanSnapshotUiState(activeUiDate, { subTab, fillFilter, search });
  }, [activeUiDate, subTab, fillFilter, search]);

  const [detailSantriId, setDetailSantriId] = useState<string | null>(null);
  const detailSantri: SantriKegiatanMonitorRow | null = useMemo(
    () =>
      detailSantriId
        ? safeData.santriReports.find((r) => r.santriId === detailSantriId) ?? null
        : null,
    [detailSantriId, safeData.santriReports]
  );
  const [koreksiMode, setKoreksiMode] = useState(false);
  const [koreksiItemId, setKoreksiItemId] = useState<string | null>(null);
  const [koreksiStatus, setKoreksiStatus] = useState<'sudah' | 'belum'>('sudah');
  const [koreksiReason, setKoreksiReason] = useState<TidakDilaksanakanReason | ''>('');
  const [koreksiCatatan, setKoreksiCatatan] = useState('');
  const [koreksiSaving, setKoreksiSaving] = useState(false);
  const [uzurCatatanInput, setUzurCatatanInput] = useState('');
  const [uzurSaving, setUzurSaving] = useState(false);
  const [koreksiError, setKoreksiError] = useState<string | null>(null);
  const [koreksiNotice, setKoreksiNotice] = useState<string | null>(null);
  const [lastSavedItemId, setLastSavedItemId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshingReport, setRefreshingReport] = useState(false);
  const reportSectionRef = useRef<HTMLDivElement | null>(null);

  const handleRefreshReport = async () => {
    if (refreshingReport) return;
    const activeDate = selectedDate || safeData.tanggalTerpilih;
    setRefreshingReport(true);
    setErrorMsg(null);
    try {
      await onReload(isManualDate ? activeDate || undefined : undefined);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal menyegarkan rekap laporan liburan dari Cloudflare D1.'
      );
    } finally {
      setRefreshingReport(false);
    }
  };

  const resetKoreksiState = () => {
    setKoreksiMode(false);
    setKoreksiItemId(null);
    setKoreksiStatus('sudah');
    setKoreksiReason('');
    setKoreksiCatatan('');
    setUzurCatatanInput('');
    setKoreksiError(null);
    setKoreksiNotice(null);
    setLastSavedItemId(null);
  };

  const openDetailModal = (row: SantriKegiatanMonitorRow) => {
    resetKoreksiState();
    setDetailSantriId(row.santriId);
  };

  const isAnyKoreksiBusy = koreksiSaving || uzurSaving;

  const closeDetailModal = () => {
    if (isAnyKoreksiBusy) return;
    resetKoreksiState();
    setDetailSantriId(null);
  };

  const handleSaveKoreksiItem = async (
    santriRow: SantriKegiatanMonitorRow,
    kegiatanId: string,
    namaKegiatan: string
  ) => {
    if (isAnyKoreksiBusy) return;
    const cleanReason = koreksiCatatan.trim();
    if (!cleanReason) {
      setKoreksiError('Catatan alasan koreksi wajib diisi.');
      return;
    }
    setKoreksiSaving(true);
    setKoreksiError(null);
    setKoreksiNotice(null);
    let savedOk = false;
    try {
      await apiRequest('/api/liburan/laporan', {
        method: 'POST',
        body: {
          santriId: santriRow.santriId,
          kegiatanId,
          tanggal: safeData.tanggalTerpilih,
          status: koreksiStatus,
          alasanTidakDilaksanakan:
            koreksiStatus === 'belum' && koreksiReason ? koreksiReason : undefined,
          catatanTambahan: koreksiStatus === 'belum' ? cleanReason : undefined,
          catatan: cleanReason,
          koreksiManual: true,
        },
      });
      savedOk = true;
    } catch (err) {
      setKoreksiError(
        err instanceof Error ? err.message : 'Gagal menyimpan koreksi data.'
      );
    } finally {
      setKoreksiSaving(false);
    }

    if (savedOk) {
      const nextStatusLabel =
        koreksiStatus === 'sudah' ? 'Sudah dilaksanakan' : 'Tidak dilaksanakan';
      setKoreksiItemId(null);
      setKoreksiReason('');
      setKoreksiCatatan('');
      setLastSavedItemId(kegiatanId);
      try {
        await onReload(safeData.tanggalTerpilih);
        setKoreksiNotice(
          `Koreksi "${namaKegiatan}" menjadi ${nextStatusLabel} berhasil disimpan & tercatat di audit log.`
        );
      } catch (reloadErr) {
        setKoreksiNotice(
          `Koreksi "${namaKegiatan}" menjadi ${nextStatusLabel} berhasil disimpan & tercatat di audit log.`
        );
        setKoreksiError(
          `Data sudah tersimpan, namun gagal memuat ulang daftar: ${
            reloadErr instanceof Error ? reloadErr.message : 'silakan muat ulang halaman.'
          }`
        );
      }
    }
  };

  const handleToggleUzurKoreksi = async (
    santriRow: SantriKegiatanMonitorRow,
    nextActive: boolean
  ) => {
    if (isAnyKoreksiBusy) return;
    const cleanReason = uzurCatatanInput.trim();
    if (!cleanReason) {
      setKoreksiError('Catatan alasan wajib diisi untuk mengubah status Berhalangan (Uzur).');
      return;
    }
    setUzurSaving(true);
    setKoreksiError(null);
    setKoreksiNotice(null);
    setLastSavedItemId(null);
    let savedOk = false;
    try {
      await apiRequest('/api/liburan/laporan', {
        method: 'POST',
        body: {
          santriId: santriRow.santriId,
          kegiatanId: UZUR_SENTINEL_KEGIATAN_ID,
          tanggal: safeData.tanggalTerpilih,
          uzurToggle: true,
          uzurAktif: nextActive,
          catatan: cleanReason,
          catatanTambahan: cleanReason,
          koreksiManual: true,
        },
      });
      savedOk = true;
    } catch (err) {
      setKoreksiError(
        err instanceof Error ? err.message : 'Gagal memperbarui status Berhalangan (Uzur).'
      );
    } finally {
      setUzurSaving(false);
    }

    if (savedOk) {
      setUzurCatatanInput('');
      const actionLabel = nextActive ? 'diaktifkan' : 'dinonaktifkan';
      try {
        await onReload(safeData.tanggalTerpilih);
        setKoreksiNotice(
          `Status Berhalangan (Uzur) berhasil ${actionLabel} & tercatat di audit log.`
        );
      } catch (reloadErr) {
        setKoreksiNotice(
          `Status Berhalangan (Uzur) berhasil ${actionLabel} & tercatat di audit log.`
        );
        setKoreksiError(
          `Status sudah tersimpan, namun gagal memuat ulang daftar: ${
            reloadErr instanceof Error ? reloadErr.message : 'silakan muat ulang halaman.'
          }`
        );
      }
    }
  };

  const scrollToReports = () => {
    reportSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Mode Liburan Config Modal
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [cfgAktif, setCfgAktif] = useState(safeData.config.aktif);
  const [cfgNama, setCfgNama] = useState(safeData.config.namaPeriode);
  const [cfgMulai, setCfgMulai] = useState(safeData.config.tanggalMulai);
  const [cfgBerakhir, setCfgBerakhir] = useState(safeData.config.tanggalBerakhir);
  const [cfgKelompok, setCfgKelompok] = useState<KelompokLiburanTipe>(
    safeData.config.kelompokTipe
  );
  const [cfgAsrama, setCfgAsrama] = useState(
    safeData.config.asramaTarget || 'Asrama Al-Farabi'
  );
  const [cfgPilihanIds, setCfgPilihanIds] = useState<string[]>(
    safeData.config.santriIdsPilihan
  );
  const [cfgTargetPersen, setCfgTargetPersen] = useState(
    String(safeData.config.targetHarianPersen)
  );
  const [cfgCatatan, setCfgCatatan] = useState(safeData.config.catatanKebijakan);

  // Kegiatan Master Modal (Add / Edit)
  const [kegiatanModalOpen, setKegiatanModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<KegiatanRumahItem | null>(null);
  const [kegNama, setKegNama] = useState('');
  const [kegWaktu, setKegWaktu] = useState('');
  const [kegTarget, setKegTarget] = useState('');
  const [kegKategori, setKegKategori] =
    useState<KegiatanRumahItem['kategori']>('Ibadah Wajib');
  const [kegWajib, setKegWajib] = useState(true);

  const openConfigModal = () => {
    setCfgAktif(safeData.config.aktif);
    setCfgNama(safeData.config.namaPeriode);
    setCfgMulai(safeData.config.tanggalMulai);
    setCfgBerakhir(safeData.config.tanggalBerakhir);
    setCfgKelompok(safeData.config.kelompokTipe);
    setCfgAsrama(safeData.config.asramaTarget || 'Asrama Al-Farabi');
    setCfgPilihanIds(safeData.config.santriIdsPilihan);
    setCfgTargetPersen(String(safeData.config.targetHarianPersen));
    setCfgCatatan(safeData.config.catatanKebijakan);
    setErrorMsg(null);
    setConfigModalOpen(true);
  };

  const openAddKegiatan = () => {
    setEditingItem(null);
    setKegNama('');
    setKegWaktu('06:00 – 07:00 WIB');
    setKegTarget('Dilaksanakan rutin di rumah');
    setKegKategori('Ibadah Wajib');
    setKegWajib(true);
    setErrorMsg(null);
    setKegiatanModalOpen(true);
  };

  const openEditKegiatan = (item: KegiatanRumahItem) => {
    setEditingItem(item);
    setKegNama(item.nama);
    setKegWaktu(item.jadwalWaktu);
    setKegTarget(item.target);
    setKegKategori(item.kategori);
    setKegWajib(item.wajib);
    setErrorMsg(null);
    setKegiatanModalOpen(true);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setNotice(null);
    let savedOk = false;
    let syncWarning: string | null = null;
    try {
      const saveRes = await apiRequest<{
        data?: unknown;
        syncedToD1?: boolean;
        syncWarning?: string;
      }>('/api/liburan/config', {
        method: 'PATCH',
        body: {
          aktif: cfgAktif,
          namaPeriode: cfgNama,
          tanggalMulai: cfgMulai,
          tanggalBerakhir: cfgBerakhir,
          kelompokTipe: cfgKelompok,
          asramaTarget: cfgKelompok === 'asrama' ? cfgAsrama : null,
          santriIdsPilihan: cfgKelompok === 'pilihan' ? cfgPilihanIds : [],
          targetHarianPersen: Math.max(10, Math.min(100, Number(cfgTargetPersen) || 75)),
          catatanKebijakan: cfgCatatan,
        },
      });
      if (saveRes && saveRes.syncedToD1 === false) {
        syncWarning =
          saveRes.syncWarning ||
          'Konfigurasi tersimpan di perangkat lokal, namun belum tersinkron ke server D1.';
      }
      savedOk = true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
    if (savedOk) {
      setConfigModalOpen(false);
      try {
        await onReload(selectedDate);
        if (syncWarning) {
          setNotice('Pengaturan Mode Liburan disimpan di perangkat lokal.');
          setErrorMsg(syncWarning);
        } else {
          setNotice('Pengaturan Mode Liburan / Pulangan Pesantren berhasil diperbarui.');
        }
      } catch (reloadErr) {
        setNotice('Pengaturan Mode Liburan berhasil disimpan.');
        setErrorMsg(
          syncWarning ||
            `Data tersimpan, namun gagal memuat ulang daftar: ${
              reloadErr instanceof Error ? reloadErr.message : 'silakan muat ulang halaman.'
            }`
        );
      }
    }
  };

  const handleSaveKegiatan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setNotice(null);
    let savedOk = false;
    const successText = editingItem
      ? `Kegiatan "${kegNama}" berhasil diperbarui.`
      : `Kegiatan baru "${kegNama}" berhasil ditambahkan ke jadwal santri.`;
    try {
      if (editingItem) {
        await apiRequest(`/api/liburan/kegiatan/${editingItem.id}`, {
          method: 'PATCH',
          body: {
            nama: kegNama,
            jadwalWaktu: kegWaktu,
            target: kegTarget,
            kategori: kegKategori,
            wajib: kegWajib,
          },
        });
      } else {
        await apiRequest('/api/liburan/kegiatan', {
          method: 'POST',
          body: {
            nama: kegNama,
            jadwalWaktu: kegWaktu,
            target: kegTarget,
            kategori: kegKategori,
            wajib: kegWajib,
          },
        });
      }
      savedOk = true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan kegiatan.');
    } finally {
      setSaving(false);
    }
    if (savedOk) {
      setKegiatanModalOpen(false);
      try {
        await onReload(selectedDate);
        setNotice(successText);
      } catch (reloadErr) {
        setNotice(successText);
        setErrorMsg(
          `Data tersimpan, namun gagal memuat ulang daftar: ${
            reloadErr instanceof Error ? reloadErr.message : 'silakan muat ulang halaman.'
          }`
        );
      }
    }
  };

  const handleDeleteKegiatan = async (item: KegiatanRumahItem) => {
    setNotice(null);
    setErrorMsg(null);
    let deletedOk = false;
    try {
      await apiRequest(`/api/liburan/kegiatan/${item.id}`, { method: 'DELETE' });
      deletedOk = true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus kegiatan.');
    }
    if (deletedOk) {
      try {
        await onReload(selectedDate);
        setNotice(`Kegiatan "${item.nama}" telah dihapus dari daftar harian.`);
      } catch (reloadErr) {
        setNotice(`Kegiatan "${item.nama}" telah dihapus dari server.`);
        setErrorMsg(
          `Kegiatan terhapus, namun gagal memuat ulang daftar: ${
            reloadErr instanceof Error ? reloadErr.message : 'silakan muat ulang halaman.'
          }`
        );
      }
    }
  };

  const filteredReports = useMemo(() => {
    const q = search.trim().toLowerCase();
    return safeData.santriReports.filter((row) => {
      if (!row) return false;
      if (
        q &&
        !(row.namaSantri ?? '').toLowerCase().includes(q) &&
        !(row.nis ?? '').includes(q) &&
        !(row.asrama ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (fillFilter === 'sudah' && !row.sudahMengisiTanggalIni) return false;
      if (fillFilter === 'belum' && row.sudahMengisiTanggalIni) return false;
      return true;
    });
  }, [safeData.santriReports, search, fillFilter]);

  const asramaOptions = useMemo(
    () => Array.from(new Set(safeSantriAll.map((s) => s?.asrama).filter(Boolean) as string[])),
    [safeSantriAll]
  );

  const statusConfigLabel =
    safeData.config.statusEfektif === 'aktif'
      ? { label: 'Mode Liburan Aktif', tone: 'success' as const }
      : safeData.config.statusEfektif === 'belum_tersinkron'
      ? { label: 'Menyinkronkan Status Mode Liburan', tone: 'info' as const }
      : safeData.config.statusEfektif === 'berakhir'
      ? { label: 'Otomatis Nonaktif · Masa Liburan Berakhir', tone: 'warning' as const }
      : safeData.config.statusEfektif === 'terjadwal'
      ? { label: 'Terjadwal Akan Berlangsung', tone: 'info' as const }
      : { label: 'Mode Liburan Nonaktif', tone: 'neutral' as const };

  return (
    <div className="space-y-6">
      {/* Mode Liburan Policy & Status Banner */}
      <div className="bg-white dark:bg-[#0D201A] border border-[#DCE5E0] dark:border-[#1E3B31] rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-3">
            <StatusIndicator
              label={statusConfigLabel.label}
              tone={statusConfigLabel.tone}
            />
            <span className="text-xs text-[#597067] dark:text-slate-300 font-mono tabular-nums">
              {formatDateId(safeData.config.tanggalMulai)} – {formatDateId(safeData.config.tanggalBerakhir)}
            </span>
            <span className="text-xs text-[#597067] dark:text-slate-300">
              · Target Harian {safeData.config.targetHarianPersen}%
            </span>
          </div>
          <h2 className="font-display text-base sm:text-lg font-bold text-[#0C3B2E] dark:text-emerald-200">
            {safeData.config.namaPeriode}
          </h2>
          <p className="text-xs text-[#4C635A] dark:text-slate-300 max-w-3xl leading-relaxed">
            Kelompok peserta:{' '}
            <span className="font-semibold text-[#14241E] dark:text-slate-100">
              {KELOMPOK_LABELS[safeData.config.kelompokTipe]}
              {safeData.config.kelompokTipe === 'asrama' && safeData.config.asramaTarget
                ? ` (${safeData.config.asramaTarget})`
                : ''}
            </span>
            . {safeData.config.catatanKebijakan}
          </p>
          <p className="text-[11px] text-[#785914] dark:text-amber-300 bg-[#FFFBEB] dark:bg-amber-950/40 border border-[#F59E0B]/30 dark:border-amber-700/50 rounded-md px-3 py-1.5 inline-block">
            Catatan Pembinaan: Fitur ini hanya aktif pada masa liburan resmi pesantren (bukan izin
            pulang biasa/berobat). Centang santri merupakan laporan mandiri santri sebagai sarana
            pembinaan, bukan bukti verifikasi lapangan.
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openConfigModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5 text-[#E3BA54]" />
              <span>Atur Mode Liburan</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('jadwal');
                openAddKegiatan();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0C3B2E] dark:border-[#D4AF37]/70 text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Kegiatan</span>
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div className="p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
          {notice}
        </div>
      )}

      {errorMsg && !configModalOpen && !kegiatanModalOpen && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs text-[#991B1B] dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}

      {/* 4 Required Holiday Monitoring Metrics */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <MetricTile
          label="Total Santri Mengikuti Liburan"
          value={safeData.ringkasan.totalSantriLiburan}
          detail={`${safeData.kegiatanMaster.length} kegiatan harian`}
          accent="emerald"
          onClick={() => {
            setSubTab('monitoring');
            setFillFilter('semua');
            scrollToReports();
          }}
        />
        <MetricTile
          label="Santri Sudah Mengisi Laporan"
          value={safeData.ringkasan.santriSudahMengisi}
          detail={`Pada ${formatDateId(safeData.tanggalTerpilih)}`}
          accent="teal"
          onClick={() => {
            setSubTab('monitoring');
            setFillFilter('sudah');
            scrollToReports();
          }}
        />
        <MetricTile
          label="Santri Belum Mengisi Laporan"
          value={safeData.ringkasan.santriBelumMengisi}
          detail="Filter yang belum mengisi"
          accent={safeData.ringkasan.santriBelumMengisi > 0 ? 'amber' : 'blue'}
          onClick={() => {
            setSubTab('monitoring');
            setFillFilter('belum');
            scrollToReports();
          }}
        />
        <MetricTile
          label="Persentase Pelaksanaan Kegiatan"
          value={`${safeData.ringkasan.persentasePelaksanaan}%`}
          detail={`Target minimal ${safeData.config.targetHarianPersen}%`}
          accent="purple"
          onClick={() => {
            setSubTab('jadwal');
            scrollToReports();
          }}
        />
      </div>

      {/* Sub-navigation between Monitoring Reports and Master Activity Schedule */}
      <div
        ref={reportSectionRef}
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 scroll-mt-4"
      >
        <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('monitoring')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'monitoring'
                ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
            }`}
          >
            Monitoring Laporan Santri
          </button>
          <button
            type="button"
            onClick={() => setSubTab('jadwal')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'jadwal'
                ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
            }`}
          >
            Daftar Kegiatan Harian ({safeData.kegiatanMaster.length})
          </button>
        </div>

        {subTab === 'monitoring' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex items-center">
              <Calendar className="w-3.5 h-3.5 text-[#647D73] dark:text-slate-400 absolute left-3 pointer-events-none" />
              <input
                type="date"
                aria-label="Pilih tanggal monitoring kegiatan"
                value={selectedDate}
                onChange={(e) => onChangeDate(e.target.value)}
                className="pl-8 pr-2.5 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
              />
            </div>

            <button
              type="button"
              onClick={() => void handleRefreshReport()}
              disabled={refreshingReport}
              aria-label="Segarkan rekap laporan liburan dari Cloudflare D1"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingReport ? 'animate-spin' : ''}`} />
              <span>{refreshingReport ? 'Menyegarkan...' : 'Segarkan'}</span>
            </button>

            <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg">
              {[
                { id: 'semua' as const, label: 'Semua' },
                { id: 'sudah' as const, label: 'Sudah Isi' },
                { id: 'belum' as const, label: 'Belum Isi' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFillFilter(f.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    fillFilter === f.id
                      ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 font-semibold shadow-xs'
                      : 'text-[#526B61] dark:text-slate-300'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari santri..."
                className="w-44 sm:w-52 pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
              />
            </div>
          </div>
        )}
      </div>

      {/* TAB A: MONITORING LAPORAN KEGIATAN SANTRI */}
      {subTab === 'monitoring' && (
        <DataPanel
          title={`Rekap Laporan Kegiatan Santri — ${formatDateId(safeData.tanggalTerpilih)}`}
          subtitle="Riwayat pengisian tetap tersimpan meskipun masa liburan telah berakhir."
          noPadding
        >
          {filteredReports.length === 0 ? (
            <EmptyState
              title="Belum ada laporan santri yang cocok"
              description="Periksa pengaturan kelompok peserta Mode Liburan atau ubah filter pencarian."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                    <th className="py-3 px-4">Nama Santri</th>
                    <th className="py-3 px-4 text-right">Sudah Selesai</th>
                    <th className="py-3 px-4 text-right">Belum Selesai</th>
                    <th className="py-3 px-4 min-w-[180px]">Persentase Laporan</th>
                    <th className="py-3 px-4">Riwayat & Update Terakhir</th>
                    <th className="py-3 px-4 text-right">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                  {filteredReports.map((row) => (
                    <tr
                      key={row.santriId}
                      onClick={() => openDetailModal(row)}
                      className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23] cursor-pointer"
                    >
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap sm:whitespace-normal">
                          {row.namaSantri}
                        </div>
                        <div className="text-[11px] text-[#597067] dark:text-slate-300 whitespace-nowrap sm:whitespace-normal">
                          <span className="hidden sm:inline">
                            {row.jenjang} · {row.asrama} ·{' '}
                          </span>
                          <span>NIS {row.nis}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-[#157347] dark:text-emerald-300">
                        {row.sudahSelesai}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold tabular-nums text-[#9A6700] dark:text-amber-300">
                        {row.belumSelesai}
                      </td>
                      <td className="py-3.5 px-4">
                        <HorizontalBarStat
                          label={`${row.sudahSelesai}/${row.totalKegiatan} kegiatan`}
                          valueLabel={`${row.persentase}%`}
                          percentage={row.persentase}
                          tone={
                            row.persentase >= safeData.config.targetHarianPersen
                              ? 'emerald'
                              : row.persentase > 0
                              ? 'gold'
                              : 'muted'
                          }
                        />
                      </td>
                      <td className="py-3.5 px-4 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusIndicator
                            label={
                              row.sudahMengisiTanggalIni
                                ? 'Sudah Mengisi'
                                : 'Belum Mengisi Hari Ini'
                            }
                            tone={row.sudahMengisiTanggalIni ? 'success' : 'warning'}
                          />
                          {row.uzurHariIni && (
                            <StatusIndicator label="Berhalangan (Uzur)" tone="info" />
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400 mt-0.5 tabular-nums">
                          {row.waktuPengisianTerakhir
                            ? `Terakhir ${formatDateTimeId(row.waktuPengisianTerakhir)}`
                            : `${row.riwayatPerTanggal.length} hari tercatat sebelumnya`}
                        </div>
                        {(row.jumlahTidakDilaksanakan ?? 0) > 0 && (
                          <div className="text-[11px] text-[#9A6700] dark:text-amber-300">
                            {row.jumlahTidakDilaksanakan} item tidak dilaksanakan
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDetailModal(row);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] text-[11px] font-semibold cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Detail Laporan</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DataPanel>
      )}

      {/* TAB B: MASTER JADWAL KEGIATAN HARIAN DI RUMAH */}
      {subTab === 'jadwal' && (
        <DataPanel
          title="Jadwal Kegiatan Harian Santri di Rumah"
          subtitle="Daftar kegiatan yang ditampilkan di Portal Santri selama Mode Liburan / Pulangan Resmi aktif."
          action={
            canManage ? (
              <button
                type="button"
                onClick={openAddKegiatan}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                <span>Tambah Kegiatan</span>
              </button>
            ) : undefined
          }
          noPadding
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                  <th className="py-3 px-4 w-12">No</th>
                  <th className="py-3 px-4">Nama Kegiatan</th>
                  <th className="py-3 px-4">Jadwal Waktu</th>
                  <th className="py-3 px-4">Target Pelaksanaan</th>
                  <th className="py-3 px-4">Kategori</th>
                  {canManage && <th className="py-3 px-4 text-right">Kelola</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A] text-xs">
                {safeData.kegiatanMaster.map((item, idx) => (
                  <tr key={item.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                    <td className="py-3.5 px-4 font-mono text-[#647D73] dark:text-slate-400 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{item.nama}</div>
                      <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                        {item.wajib ? 'Kegiatan Wajib' : 'Sunnah / Terjadwal'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[11px] text-[#14241E] dark:text-slate-100 whitespace-nowrap">
                      {item.jadwalWaktu}
                    </td>
                    <td className="py-3.5 px-4 text-[#4C635A] dark:text-slate-300">{item.target}</td>
                    <td className="py-3.5 px-4 text-[#526B61] dark:text-slate-300 whitespace-nowrap">
                      {item.kategori}
                    </td>
                    {canManage && (
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditKegiatan(item)}
                            className="p-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
                            aria-label={`Ubah ${item.nama}`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteKegiatan(item)}
                            className="p-1.5 rounded-md border border-[#F2CACA] dark:border-rose-800/60 text-[#B91C1C] dark:text-rose-300 hover:bg-[#FEF2F2] dark:hover:bg-rose-950/60 cursor-pointer"
                            aria-label={`Hapus ${item.nama}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
      )}

      {/* DETAIL MODAL PER SANTRI */}
      <Modal
        open={detailSantri !== null}
        onClose={closeDetailModal}
        title={detailSantri ? `Detail Laporan — ${detailSantri.namaSantri}` : ''}
        subtitle={
          detailSantri
            ? `NIS ${detailSantri.nis} · ${detailSantri.jenjang}${detailSantri.namaKelas ? ` · ${detailSantri.namaKelas}` : ''} · ${detailSantri.asrama} · Tanggal ${formatDateId(safeData.tanggalTerpilih)}`
            : undefined
        }
        maxWidth="max-w-2xl"
      >
        {detailSantri && (
          <div className="space-y-6">
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3.5 rounded-lg border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914]">
                <div className="text-[11px] text-[#597067] dark:text-slate-300">Sudah Dilaksanakan</div>
                <div className="font-display text-xl font-bold text-[#157347] dark:text-emerald-300 tabular-nums mt-0.5">
                  {detailSantri.sudahSelesai}
                </div>
              </div>
              <div className="p-3.5 rounded-lg border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914]">
                <div className="text-[11px] text-[#597067] dark:text-slate-300">Belum Dilaksanakan</div>
                <div className="font-display text-xl font-bold text-[#9A6700] dark:text-amber-300 tabular-nums mt-0.5">
                  {detailSantri.belumSelesai}
                </div>
              </div>
              <div className="p-3.5 rounded-lg border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914]">
                <div className="text-[11px] text-[#597067] dark:text-slate-300">Persentase Harian</div>
                <div className="font-display text-xl font-bold text-[#0C3B2E] dark:text-emerald-200 tabular-nums mt-0.5">
                  {computeLiburanPercentage(detailSantri.sudahSelesai, detailSantri.totalKegiatan)}%
                </div>
              </div>
            </div>

            {detailSantri.uzurHariIni && (
              <div className="p-3 rounded-lg bg-[#EEF6F3] dark:bg-[#102820] border border-[#8FB9A8] dark:border-emerald-700/70 text-xs text-[#0C3B2E] dark:text-emerald-200 space-y-0.5">
                <div className="font-semibold flex items-center gap-2">
                  <StatusIndicator label="Berhalangan (Uzur)" tone="info" />
                  <span>Hari Uzur Aktif</span>
                </div>
                <div className="text-[11px] text-[#355348] dark:text-emerald-100/80">
                  {detailSantri.jumlahUzur ?? 0} item ibadah khusus dikecualikan dari status mangkir/takzir. Item umum tetap dievaluasi sesuai jadwal.
                  {detailSantri.uzurCatatan ? ` · Catatan: ${detailSantri.uzurCatatan}` : ''}
                </div>
              </div>
            )}

            {(detailSantri.akunDitemukan === false ||
              detailSantri.akunTeraktivasi === false ||
              detailSantri.akunPernahLogin === false) && (
              <div className="p-3 rounded-lg bg-[#FFFBEB] dark:bg-amber-950/40 border border-[#F59E0B]/35 dark:border-amber-700/50 text-xs text-[#785914] dark:text-amber-200 space-y-0.5">
                <div className="font-semibold flex flex-wrap items-center gap-2">
                  <StatusIndicator
                    label={
                      detailSantri.akunDitemukan === false
                        ? 'Akun Belum Ditemukan'
                        : detailSantri.akunTeraktivasi === false
                        ? 'Akun Belum Terverifikasi'
                        : 'Belum Login Ulang'
                    }
                    tone="warning"
                  />
                  <span>Perlu Verifikasi Sebelum Takzir</span>
                </div>
                <div className="text-[11px] text-[#785914]/90 dark:text-amber-100/85">
                  {detailSantri.akunDitemukan === false
                    ? 'Data akun login santri ini belum ditemukan di koleksi pengguna, meskipun riwayat laporan mungkin sudah masuk. Mohon verifikasi administrasi sebelum menetapkan takzir.'
                    : detailSantri.akunTeraktivasi === false
                    ? 'Status aktivasi akun santri saat ini belum terverifikasi/belum aktif di server. Data laporan tetap dipertahankan; mohon konfirmasi dengan santri atau admin sebelum menetapkan takzir.'
                    : 'Akun santri ini belum tercatat login ulang di server. Mohon konfirmasi status laporan sebelum menetapkan takzir.'}
                </div>
              </div>
            )}

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200 flex items-center gap-1.5">
                  <ClipboardList className="w-4 h-4 text-[#9A721A] dark:text-[#E8C55A]" />
                  <span>Rincian Kegiatan Tanggal {formatDateId(safeData.tanggalTerpilih)}</span>
                </div>
                {canManage && safeData.tanggalTerpilih <= (serverWibNow?.date ?? safeData.hariIni) && (
                  <button
                    type="button"
                    disabled={isAnyKoreksiBusy}
                    onClick={() => {
                      if (isAnyKoreksiBusy) return;
                      setKoreksiMode((prev) => !prev);
                      setKoreksiItemId(null);
                      setKoreksiCatatan('');
                      setKoreksiError(null);
                      setKoreksiNotice(null);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      koreksiMode
                        ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                        : 'bg-white dark:bg-[#0D201A] border-[#CBD7D1] dark:border-[#214237] text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23]'
                    }`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{koreksiMode ? 'Tutup Koreksi Data' : 'Koreksi Data'}</span>
                  </button>
                )}
              </div>

              {koreksiMode && canManage && (
                <div className="mb-3 p-3 rounded-lg bg-[#FFFBEB] dark:bg-amber-950/40 border border-[#F59E0B]/30 dark:border-amber-700/50 space-y-2 text-[11px] text-[#785914] dark:text-amber-200">
                  <div>
                    Mode Koreksi Manual Aktif (Superadmin / Pengurus): setiap perubahan status wajib menyertakan alasan singkat dan dicatat otomatis ke Audit Log. Data disinkronkan ulang setelah konfirmasi server.
                  </div>
                  <div className="pt-2 border-t border-[#F59E0B]/25 space-y-1.5">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <input
                        type="text"
                        value={uzurCatatanInput}
                        maxLength={160}
                        disabled={isAnyKoreksiBusy}
                        onChange={(e) => setUzurCatatanInput(e.target.value)}
                        placeholder="Catatan alasan koreksi status Berhalangan (Uzur)..."
                        className="flex-1 px-2.5 py-1.5 text-xs rounded-md border border-[#D8C594] dark:border-amber-700 bg-white dark:bg-[#0D201A] text-[#14241E] dark:text-slate-100 disabled:opacity-60"
                      />
                      <button
                        type="button"
                        disabled={isAnyKoreksiBusy || !uzurCatatanInput.trim()}
                        onClick={() =>
                          void handleToggleUzurKoreksi(
                            detailSantri,
                            !detailSantri.uzurHariIni
                          )
                        }
                        className="px-3 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                      >
                        {uzurSaving
                          ? 'Menyimpan...'
                          : detailSantri.uzurHariIni
                          ? 'Nonaktifkan Uzur'
                          : 'Aktifkan Uzur'}
                      </button>
                    </div>
                    {!uzurCatatanInput.trim() && (
                      <div className="text-[11px] text-[#785914]/90 dark:text-amber-300/90">
                        Isi alasan wajib di atas terlebih dahulu untuk mengaktifkan tombol Uzur.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {koreksiNotice && !koreksiItemId && !lastSavedItemId && (
                <div className="mb-3 p-3 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
                  {koreksiNotice}
                </div>
              )}

              {koreksiError && !koreksiItemId && !lastSavedItemId && (
                <div
                  role="alert"
                  className="mb-3 p-3 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs text-[#991B1B] dark:text-rose-300"
                >
                  {koreksiError}
                </div>
              )}

              <div className="border border-[#DCE5E0] dark:border-[#1E3B31] rounded-lg divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                {(Array.isArray(detailSantri.detailHarian) ? detailSantri.detailHarian : []).map((item) => {
                  const windowEval = evaluateLiburanItemTimeWindow({
                    jadwalWaktu: item.jadwalWaktu,
                    status: item.status,
                    selectedDate: safeData.tanggalTerpilih,
                    serverTodayDate: serverWibNow?.date ?? safeData.hariIni,
                    serverMinutesOfDay: serverWibNow?.minutesOfDay ?? null,
                    isUzurDay: Boolean(detailSantri.uzurHariIni),
                    kategori: item.kategori,
                  });
                  const statusLabel =
                    item.status === 'sudah'
                      ? 'Sudah dilaksanakan'
                      : windowEval.state === 'uzur_exempt'
                      ? 'Berhalangan (Uzur)'
                      : item.tidakDilaksanakan
                      ? 'Tidak dilaksanakan'
                      : windowEval.label;
                  const statusTone =
                    item.status === 'sudah'
                      ? 'success'
                      : windowEval.state === 'uzur_exempt'
                      ? 'info'
                      : item.tidakDilaksanakan
                      ? 'warning'
                      : windowEval.state === 'before_start'
                      ? 'warning'
                      : windowEval.state === 'expired' || windowEval.state === 'past_locked'
                      ? 'danger'
                      : 'neutral';
                  const isEditingThisItem = koreksiMode && koreksiItemId === item.kegiatanId;
                  return (
                    <div key={item.kegiatanId} className="px-4 py-3 space-y-2.5 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#14241E] dark:text-slate-100">{item.nama}</div>
                          <div className="text-[11px] text-[#597067] dark:text-slate-300">
                            {item.jadwalWaktu} · {item.target}
                          </div>
                          {windowEval.state === 'uzur_exempt' && (
                            <div className="text-[11px] text-[#0B3D2E] dark:text-emerald-300 mt-0.5">
                              Uzur · dikecualikan dari status mangkir/takzir
                            </div>
                          )}
                          {item.status === 'belum' && item.tidakDilaksanakan && item.catatan && (
                            <div className="text-[11px] font-medium text-[#9A6700] dark:text-amber-300 mt-0.5">
                              Alasan: {item.catatan}
                            </div>
                          )}
                          {!item.tidakDilaksanakan && item.catatan && (
                            <div className="text-[11px] text-[#597067] dark:text-slate-400 mt-0.5">
                              Catatan: {item.catatan}
                            </div>
                          )}
                        </div>
                        <div className="sm:text-right shrink-0 flex flex-wrap sm:flex-col items-center sm:items-end gap-1.5">
                          <StatusIndicator
                            label={statusLabel}
                            tone={statusTone}
                          />
                          {item.waktuPengisian && (
                            <div className="text-[11px] font-mono text-[#647D73] dark:text-slate-400 tabular-nums">
                              {formatDateTimeId(item.waktuPengisian)}
                            </div>
                          )}
                          {koreksiMode && canManage && !isEditingThisItem && (
                            <button
                              type="button"
                              disabled={isAnyKoreksiBusy}
                              onClick={() => {
                                if (isAnyKoreksiBusy) return;
                                setKoreksiItemId(item.kegiatanId);
                                setKoreksiStatus(item.status === 'sudah' ? 'belum' : 'sudah');
                                setKoreksiReason(
                                  TIDAK_DILAKSANAKAN_REASONS.includes(
                                    (item.alasanSingkat || '') as TidakDilaksanakanReason
                                  )
                                    ? (item.alasanSingkat as TidakDilaksanakanReason)
                                    : ''
                                );
                                setKoreksiCatatan('');
                                setKoreksiError(null);
                                setKoreksiNotice(null);
                                setLastSavedItemId(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[11px] font-semibold text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Ubah</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {!isEditingThisItem && lastSavedItemId === item.kegiatanId && koreksiNotice && (
                        <div className="p-2.5 rounded-md bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-[11px] font-medium text-[#0C3B2E] dark:text-emerald-200">
                          {koreksiNotice}
                        </div>
                      )}

                      {!isEditingThisItem && lastSavedItemId === item.kegiatanId && koreksiError && (
                        <div
                          role="alert"
                          className="p-2.5 rounded-md bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-[11px] text-[#991B1B] dark:text-rose-300"
                        >
                          {koreksiError}
                        </div>
                      )}

                      {isEditingThisItem && (
                        <div className="p-3 rounded-lg border border-[#D3E2DA] dark:border-[#214237] bg-[#F9FBFA] dark:bg-[#0A1914] space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isAnyKoreksiBusy}
                              onClick={() => setKoreksiStatus('sudah')}
                              className={`px-3 py-1.5 rounded-md text-[11px] font-semibold border cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                koreksiStatus === 'sudah'
                                  ? 'bg-[#0C3B2E] dark:bg-[#14533E] border-[#0C3B2E] text-white'
                                  : 'bg-white dark:bg-[#0D201A] border-[#CBD7D1] dark:border-[#214237] text-[#14241E] dark:text-slate-200'
                              }`}
                            >
                              Sudah dilaksanakan
                            </button>
                            <button
                              type="button"
                              disabled={isAnyKoreksiBusy}
                              onClick={() => setKoreksiStatus('belum')}
                              className={`px-3 py-1.5 rounded-md text-[11px] font-semibold border cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                koreksiStatus === 'belum'
                                  ? 'bg-[#9A6700] dark:bg-amber-800 border-[#9A6700] text-white'
                                  : 'bg-white dark:bg-[#0D201A] border-[#CBD7D1] dark:border-[#214237] text-[#14241E] dark:text-slate-200'
                              }`}
                            >
                              Tidak dilaksanakan
                            </button>
                          </div>

                          {koreksiStatus === 'belum' && (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold text-[#1F352D] dark:text-slate-200">
                                Kategori Alasan Singkat (Opsional)
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {TIDAK_DILAKSANAKAN_REASONS.map((reason) => (
                                  <button
                                    key={reason}
                                    type="button"
                                    disabled={isAnyKoreksiBusy}
                                    onClick={() =>
                                      setKoreksiReason((prev) =>
                                        prev === reason ? '' : reason
                                      )
                                    }
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                      koreksiReason === reason
                                        ? 'bg-[#9A6700] dark:bg-amber-800 border-[#9A6700] text-white'
                                        : 'bg-white dark:bg-[#0D201A] border-[#CBD7D1] dark:border-[#214237] text-[#354E45] dark:text-slate-200'
                                    }`}
                                  >
                                    {reason}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <div>
                            <label className="block text-[11px] font-semibold text-[#1F352D] dark:text-slate-200 mb-1">
                              Catatan Alasan Koreksi (Wajib)
                            </label>
                            <input
                              type="text"
                              value={koreksiCatatan}
                              maxLength={200}
                              disabled={isAnyKoreksiBusy}
                              onChange={(e) => setKoreksiCatatan(e.target.value)}
                              placeholder="Contoh: Santri sudah mengisi Maghrib namun data sempat terlewat sinkron"
                              className="w-full px-3 py-2 text-xs rounded-md border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] disabled:opacity-60"
                            />
                          </div>

                          {koreksiNotice && (
                            <div className="p-2.5 rounded-md bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-[11px] font-medium text-[#0C3B2E] dark:text-emerald-200">
                              {koreksiNotice}
                            </div>
                          )}

                          {koreksiError && (
                            <div
                              role="alert"
                              className="p-2.5 rounded-md bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-[11px] text-[#991B1B] dark:text-rose-300"
                            >
                              {koreksiError}
                            </div>
                          )}

                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                            <span className="text-[11px] text-[#785914] dark:text-amber-300">
                              {!koreksiCatatan.trim()
                                ? 'Isi catatan alasan wajib terlebih dahulu untuk mengaktifkan tombol Simpan Koreksi.'
                                : 'Perubahan akan dicatat otomatis ke Audit Log.'}
                            </span>
                            <div className="flex items-center justify-end gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={isAnyKoreksiBusy}
                                onClick={() => {
                                  if (isAnyKoreksiBusy) return;
                                  setKoreksiItemId(null);
                                  setKoreksiReason('');
                                  setKoreksiCatatan('');
                                  setKoreksiError(null);
                                }}
                                className="px-3 py-1.5 rounded-md border border-[#CBD7D1] dark:border-[#214237] text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                Batal
                              </button>
                              <button
                                type="button"
                                disabled={isAnyKoreksiBusy || !koreksiCatatan.trim()}
                                onClick={() =>
                                  void handleSaveKoreksiItem(
                                    detailSantri,
                                    item.kegiatanId,
                                    item.nama
                                  )
                                }
                                className="px-3 py-1.5 rounded-md bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {koreksiSaving ? 'Menyimpan...' : 'Simpan Koreksi'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200 mb-2.5 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[#157347] dark:text-emerald-300" />
                <span>Riwayat Pengisian Berdasarkan Tanggal</span>
              </div>
              {detailSantri.riwayatPerTanggal.length === 0 ? (
                <div className="text-xs text-[#597067] dark:text-slate-300 p-4 border border-[#DCE5E0] dark:border-[#1E3B31] rounded-lg">
                  Santri belum memiliki riwayat pengisian laporan kegiatan.
                </div>
              ) : (
                <div className="border border-[#DCE5E0] dark:border-[#1E3B31] rounded-lg overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F9FBFA] dark:bg-[#0A1914] border-b border-[#E3EAE6] dark:border-[#1E3B31] text-[11px] text-[#526B61] dark:text-slate-300">
                        <th className="py-2.5 px-3.5">Tanggal</th>
                        <th className="py-2.5 px-3.5 text-right">Selesai</th>
                        <th className="py-2.5 px-3.5 text-right">Belum</th>
                        <th className="py-2.5 px-3.5 text-right">Persentase</th>
                        <th className="py-2.5 px-3.5">Waktu Terakhir</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                      {detailSantri.riwayatPerTanggal.map((rw) => (
                        <tr key={rw.tanggal}>
                          <td className="py-2.5 px-3.5 font-mono text-[11px]">
                            {formatDateId(rw.tanggal)}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-[#157347] dark:text-emerald-300 tabular-nums">
                            {rw.sudah}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono text-[#9A6700] dark:text-amber-300 tabular-nums">
                            {rw.belum}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono font-bold text-[#0C3B2E] dark:text-emerald-200 tabular-nums">
                            {rw.persentase}%
                          </td>
                          <td className="py-2.5 px-3.5 font-mono text-[11px] text-[#597067] dark:text-slate-300">
                            {formatDateTimeId(rw.waktuTerakhir)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* CONFIG MODAL: MODE LIBURAN / PULANGAN PESANTREN */}
      <Modal
        open={configModalOpen}
        onClose={() => setConfigModalOpen(false)}
        title="Pengaturan Mode Liburan / Pulangan Pesantren"
        subtitle="Mode liburan otomatis dinonaktifkan apabila tanggal berakhir telah terlewati."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveConfig} className="space-y-4">
          <div className="p-3.5 rounded-lg bg-[#F3FAF6] dark:bg-[#10261F] border border-[#CFE4D8] dark:border-emerald-800/70 flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-bold text-[#0C3B2E] dark:text-emerald-200">
                Aktifkan Mode Liburan / Pulangan Resmi
              </div>
              <div className="text-[11px] text-[#4C635A] dark:text-slate-300 mt-0.5">
                Jika aktif dan berada dalam rentang tanggal, Portal Santri menampilkan menu
                Kegiatan Selama Liburan.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={cfgAktif}
                onChange={(e) => setCfgAktif(e.target.checked)}
                className="w-4 h-4 accent-[#0C3B2E]"
              />
              <span className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                {cfgAktif ? 'Aktif' : 'Nonaktif'}
              </span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Nama Periode Liburan / Pulangan
            </label>
            <input
              type="text"
              required
              value={cfgNama}
              onChange={(e) => setCfgNama(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Tanggal Mulai
              </label>
              <input
                type="date"
                required
                value={cfgMulai}
                onChange={(e) => setCfgMulai(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Tanggal Berakhir
              </label>
              <input
                type="date"
                required
                value={cfgBerakhir}
                onChange={(e) => setCfgBerakhir(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Target Harian (%)
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                placeholder="75"
                value={cfgTargetPersen}
                onChange={(e) => setCfgTargetPersen(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Kelompok Santri Peserta Liburan
              </label>
              <select
                value={cfgKelompok}
                onChange={(e) =>
                  setCfgKelompok(e.target.value as KelompokLiburanTipe)
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
              >
                <option value="semua_aktif">Seluruh Santri Aktif</option>
                <option value="putra">Santri Putra Saja</option>
                <option value="putri">Santri Putri Saja</option>
                <option value="asrama">Berdasarkan Asrama Tertentu</option>
                <option value="pilihan">Pilih Santri Secara Manual</option>
              </select>
            </div>

            {cfgKelompok === 'asrama' && (
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  Pilih Asrama
                </label>
                <select
                  value={cfgAsrama}
                  onChange={(e) => setCfgAsrama(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                >
                  {asramaOptions.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {cfgKelompok === 'pilihan' && (
            <div className="p-3.5 rounded-lg border border-[#DCE5E0] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0A1914] space-y-2">
              <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200">
                Centang Santri yang Mendapatkan Liburan Resmi:
              </div>
              <div
                className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto overscroll-contain touch-pan-y"
                style={{ WebkitOverflowScrolling: 'touch' }}
              >
                {santriAll
                  .filter((s) => s.status === 'aktif')
                  .map((s) => {
                    const checked = cfgPilihanIds.includes(s.id);
                    return (
                      <label
                        key={s.id}
                        className="flex items-center gap-2 text-xs text-[#14241E] dark:text-slate-100 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setCfgPilihanIds((prev) => [...prev, s.id]);
                            } else {
                              setCfgPilihanIds((prev) => prev.filter((id) => id !== s.id));
                            }
                          }}
                          className="accent-[#0C3B2E]"
                        />
                        <span className="truncate">
                          {s.nama} ({s.asrama})
                        </span>
                      </label>
                    );
                  })}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Catatan Kebijakan Liburan
            </label>
            <textarea
              rows={2}
              value={cfgCatatan}
              onChange={(e) => setCfgCatatan(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
            />
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs text-[#991B1B] dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E7EEEA] dark:border-[#1E3B31]">
            <button
              type="button"
              onClick={() => setConfigModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold text-[#4C635A] dark:text-slate-300 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan Mode Liburan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ADD / EDIT KEGIATAN HARIAN MODAL */}
      <Modal
        open={kegiatanModalOpen}
        onClose={() => setKegiatanModalOpen(false)}
        title={
          editingItem
            ? 'Ubah Kegiatan Harian di Rumah'
            : 'Tambah Kegiatan Harian di Rumah'
        }
        subtitle="Perubahan jadwal langsung tampil di daftar centang Portal Santri."
      >
        <form onSubmit={handleSaveKegiatan} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Nama Kegiatan
            </label>
            <input
              type="text"
              required
              value={kegNama}
              onChange={(e) => setKegNama(e.target.value)}
              placeholder="Contoh: Salat Tahajud / Membaca Al-Ma'tsurat"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Jadwal Waktu
              </label>
              <input
                type="text"
                required
                value={kegWaktu}
                onChange={(e) => setKegWaktu(e.target.value)}
                placeholder="04:30 – 05:15 WIB"
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Kategori
              </label>
              <select
                value={kegKategori}
                onChange={(e) =>
                  setKegKategori(e.target.value as KegiatanRumahItem['kategori'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
              >
                <option value="Ibadah Wajib">Ibadah Wajib</option>
                <option value="Ibadah Sunnah">Ibadah Sunnah</option>
                <option value="Al-Quran">Al-Quran</option>
                <option value="Belajar">Belajar</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
              Target / Keterangan Pelaksanaan
            </label>
            <input
              type="text"
              required
              value={kegTarget}
              onChange={(e) => setKegTarget(e.target.value)}
              placeholder="Contoh: Berjamaah di masjid atau rumah"
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-[#14241E] dark:text-slate-100 cursor-pointer">
            <input
              type="checkbox"
              checked={kegWajib}
              onChange={(e) => setKegWajib(e.target.checked)}
              className="accent-[#0C3B2E]"
            />
            <span>Tandai sebagai kegiatan wajib harian</span>
          </label>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#FECACA] dark:border-rose-800/60 text-xs text-[#991B1B] dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setKegiatanModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer"
            >
              {saving ? 'Menyimpan...' : editingItem ? 'Simpan Perubahan' : 'Tambahkan Kegiatan'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
