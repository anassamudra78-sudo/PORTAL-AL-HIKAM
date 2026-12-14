import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  DoorOpen,
  Home,
  Search,
} from 'lucide-react';
import type { PemantauanPulangSummary, PemantauanSantriPulangRow } from '../../shared/types';
import {
  formatDateTimeId,
  formatLateness,
  getPerizinanStatusLabel,
} from '../../lib/format';
import {
  DataPanel,
  EmptyState,
  MetricTile,
  Modal,
  type StatusTone,
} from '../ui/Primitives';

function getInitials(nama: string): string {
  return nama
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function getKepulanganBadge(row: PemantauanSantriPulangRow): {
  label: string;
  tone: StatusTone;
} {
  switch (row.statusKepulangan) {
    case 'masih_di_pondok':
      return { label: 'Masih di Pondok', tone: 'neutral' };
    case 'sedang_pulang':
      return { label: 'Sedang Pulang', tone: 'info' };
    case 'belum_kembali_terlambat':
      return { label: 'Terlambat Kembali', tone: 'danger' };
    case 'izin_keluar_biasa':
      return { label: 'Sedang Izin Keluar', tone: 'warning' };
    case 'menunggu_keberangkatan':
      return { label: 'Masih di Pondok · Menunggu Keluar', tone: 'neutral' };
    case 'sudah_kembali':
      return {
        label:
          row.keterlambatanMenit > 0
            ? `Sudah Kembali (${formatLateness(row.keterlambatanMenit)})`
            : 'Sudah Kembali',
        tone: row.keterlambatanMenit > 0 ? 'warning' : 'success',
      };
  }
}

export function PemantauanSantriPulangModule({
  data,
}: {
  data: PemantauanPulangSummary | null | undefined;
}) {
  const safeData: PemantauanPulangSummary = useMemo(
    () => ({
      totalSantri: data?.totalSantri ?? 0,
      diPesantren: data?.diPesantren ?? 0,
      sedangPulang: data?.sedangPulang ?? 0,
      izinKeluar: data?.izinKeluar ?? 0,
      belumKembaliSesuaiJadwal: data?.belumKembaliSesuaiJadwal ?? 0,
      daftar: Array.isArray(data?.daftar) ? data.daftar : [],
    }),
    [data]
  );

  const [categoryTab, setCategoryTab] = useState<'semua' | 'izin_pulang' | 'izin_keluar'>('semua');
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('semua');
  const [selectedPemantauanItem, setSelectedPemantauanItem] =
    useState<PemantauanSantriPulangRow | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const scrollToList = () => {
    listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const pulangList = useMemo(
    () => safeData.daftar.filter((row) => row?.jenisIzin === 'Izin Pulang'),
    [safeData.daftar]
  );

  const keluarList = useMemo(
    () => safeData.daftar.filter((row) => row?.jenisIzin !== 'Izin Pulang'),
    [safeData.daftar]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base =
      categoryTab === 'izin_pulang'
        ? pulangList
        : categoryTab === 'izin_keluar'
        ? keluarList
        : safeData.daftar;

    return base.filter((row) => {
      if (!row) return false;
      if (
        q &&
        !(row.namaSantri ?? '').toLowerCase().includes(q) &&
        !(row.nis ?? '').includes(q) &&
        !(row.namaKelas ?? '').toLowerCase().includes(q) &&
        !(row.alasanPulang ?? '').toLowerCase().includes(q) &&
        !(row.tujuan ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (statusFilter === 'di_pondok') {
        if (
          row.statusKepulangan !== 'masih_di_pondok' &&
          row.statusKepulangan !== 'menunggu_keberangkatan' &&
          row.statusKepulangan !== 'sudah_kembali'
        ) {
          return false;
        }
      } else if (statusFilter !== 'semua' && row.statusKepulangan !== statusFilter) {
        return false;
      }
      if (dateFilter) {
        const outDate = row.waktuKeluar?.slice(0, 10) ?? '';
        const dueDate = row.batasKembali?.slice(0, 10) ?? '';
        if (outDate !== dateFilter && dueDate !== dateFilter) {
          return false;
        }
      }
      return true;
    });
  }, [safeData.daftar, pulangList, keluarList, categoryTab, search, statusFilter, dateFilter]);

  const totalMasihDiLuar = useMemo(
    () =>
      safeData.daftar.filter(
        (r) =>
          r.statusKepulangan === 'sedang_pulang' ||
          r.statusKepulangan === 'izin_keluar_biasa' ||
          r.statusKepulangan === 'belum_kembali_terlambat'
      ).length,
    [safeData.daftar]
  );
  const totalSudahKembali = useMemo(
    () => safeData.daftar.filter((r) => r.statusKepulangan === 'sudah_kembali').length,
    [safeData.daftar]
  );
  const totalMenunggu = useMemo(
    () => safeData.daftar.filter((r) => r.statusKepulangan === 'menunggu_keberangkatan').length,
    [safeData.daftar]
  );

  const pulangMasihDiLuar = useMemo(
    () =>
      pulangList.filter(
        (r) =>
          r.statusKepulangan === 'sedang_pulang' ||
          r.statusKepulangan === 'belum_kembali_terlambat'
      ).length,
    [pulangList]
  );
  const pulangSudahKembali = useMemo(
    () => pulangList.filter((r) => r.statusKepulangan === 'sudah_kembali').length,
    [pulangList]
  );
  const pulangMenunggu = useMemo(
    () => pulangList.filter((r) => r.statusKepulangan === 'menunggu_keberangkatan').length,
    [pulangList]
  );

  const keluarMasihDiLuar = useMemo(
    () =>
      keluarList.filter(
        (r) =>
          r.statusKepulangan === 'izin_keluar_biasa' ||
          r.statusKepulangan === 'belum_kembali_terlambat'
      ).length,
    [keluarList]
  );
  const keluarSudahKembali = useMemo(
    () => keluarList.filter((r) => r.statusKepulangan === 'sudah_kembali').length,
    [keluarList]
  );
  const keluarMenunggu = useMemo(
    () => keluarList.filter((r) => r.statusKepulangan === 'menunggu_keberangkatan').length,
    [keluarList]
  );

  return (
    <div className="space-y-6">
      {/* 5 Core Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <MetricTile
          label="Total Santri Aktif"
          value={safeData.totalSantri}
          detail="Tampilkan semua catatan"
          accent="emerald"
          onClick={() => {
            setCategoryTab('semua');
            setStatusFilter('semua');
            setSearch('');
            setDateFilter('');
            scrollToList();
          }}
        />
        <MetricTile
          label="Berada di Pesantren"
          value={safeData.diPesantren}
          detail="Filter di lingkungan pondok"
          accent="teal"
          onClick={() => {
            setCategoryTab('semua');
            setStatusFilter('di_pondok');
            scrollToList();
          }}
        />
        <MetricTile
          label="Sedang Pulang"
          value={safeData.sedangPulang}
          detail="Filter izin pulang"
          accent="amber"
          onClick={() => {
            setCategoryTab('izin_pulang');
            setStatusFilter('sedang_pulang');
            scrollToList();
          }}
        />
        <MetricTile
          label="Izin Keluar Sementara"
          value={safeData.izinKeluar}
          detail="Filter keluar sementara"
          accent="blue"
          onClick={() => {
            setCategoryTab('izin_keluar');
            setStatusFilter('izin_keluar_biasa');
            scrollToList();
          }}
        />
        <MetricTile
          label="Belum Kembali Jadwal"
          value={safeData.belumKembaliSesuaiJadwal}
          detail="Filter lewat batas waktu"
          accent={safeData.belumKembaliSesuaiJadwal > 0 ? 'danger' : 'purple'}
          onClick={() => {
            setCategoryTab('semua');
            setStatusFilter('belum_kembali_terlambat');
            scrollToList();
          }}
        />
      </div>

      {/* Pemisahan Kategori Utama: Izin Pulang vs. Izin Keluar Sementara */}
      <div ref={listRef} className="grid grid-cols-1 sm:grid-cols-3 gap-3 scroll-mt-4">
        <button
          type="button"
          onClick={() => setCategoryTab('semua')}
          className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
            categoryTab === 'semua'
              ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white'
              : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E]/50 text-[#14241E] dark:text-slate-100'
          }`}
        >
          <div className="text-[11px] font-semibold opacity-80">Semua Pemantauan Gerbang</div>
          <div className="mt-1 font-display text-base sm:text-lg font-bold tabular-nums leading-snug">
            Riwayat Gerbang: {safeData.daftar.length} Catatan
          </div>
          <div className="mt-1 text-[11px] opacity-80 tabular-nums">
            {totalMasihDiLuar} masih di luar · {totalSudahKembali} sudah kembali
            {totalMenunggu > 0 ? ` · ${totalMenunggu} menunggu` : ''}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCategoryTab('izin_pulang')}
          className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
            categoryTab === 'izin_pulang'
              ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white'
              : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E]/50 text-[#14241E] dark:text-slate-100'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold opacity-85">
            <span className="inline-flex items-center gap-1.5">
              <Home className="w-3.5 h-3.5" />
              Izin Pulang ke Rumah
            </span>
          </div>
          <div className="mt-1 font-display text-base sm:text-lg font-bold tabular-nums leading-snug">
            Riwayat Izin Pulang: {pulangList.length} Catatan
          </div>
          <div className="mt-1 text-[11px] opacity-80 tabular-nums">
            {pulangMasihDiLuar} masih di luar · {pulangSudahKembali} sudah kembali
            {pulangMenunggu > 0 ? ` · ${pulangMenunggu} menunggu` : ''}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCategoryTab('izin_keluar')}
          className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
            categoryTab === 'izin_keluar'
              ? 'border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-[#0C3B2E] dark:bg-[#14533E] text-white'
              : 'border-[#DCE5E0] dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:border-[#0C3B2E]/50 text-[#14241E] dark:text-slate-100'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-semibold opacity-85">
            <span className="inline-flex items-center gap-1.5">
              <DoorOpen className="w-3.5 h-3.5" />
              Izin Keluar Sementara
            </span>
          </div>
          <div className="mt-1 font-display text-base sm:text-lg font-bold tabular-nums leading-snug">
            Riwayat Izin Keluar: {keluarList.length} Catatan
          </div>
          <div className="mt-1 text-[11px] opacity-80 tabular-nums">
            {keluarMasihDiLuar} masih di luar · {keluarSudahKembali} sudah kembali
            {keluarMenunggu > 0 ? ` · ${keluarMenunggu} menunggu` : ''}
          </div>
        </button>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg w-fit">
          {[
            { id: 'semua', label: 'Semua Status' },
            { id: 'di_pondok', label: 'Di Pesantren' },
            { id: 'sedang_pulang', label: 'Sedang Pulang' },
            { id: 'belum_kembali_terlambat', label: 'Belum Kembali' },
            { id: 'izin_keluar_biasa', label: 'Izin Keluar' },
            { id: 'menunggu_keberangkatan', label: 'Menunggu' },
            { id: 'sudah_kembali', label: 'Sudah Kembali' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 font-semibold shadow-xs'
                  : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama santri atau kelas..."
              className="w-full sm:w-56 pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
          </div>

          <div className="relative flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-[#647D73] dark:text-slate-400 absolute left-3 pointer-events-none" />
            <input
              type="date"
              aria-label="Filter berdasarkan tanggal"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="pl-8 pr-2.5 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
            />
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="px-2.5 py-2 text-xs font-medium text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A] cursor-pointer whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Daftar Kartu Laporan Terstruktur */}
      <DataPanel
        title={
          categoryTab === 'izin_pulang'
            ? 'Daftar Santri Izin Pulang ke Rumah'
            : categoryTab === 'izin_keluar'
            ? 'Daftar Santri Izin Keluar Sementara'
            : 'Daftar Santri Sedang Pulang & Izin Keluar'
        }
        subtitle="Tersinkron langsung dengan data santri dan verifikasi gerbang perizinan tanpa data ganda."
        noPadding
      >
        {filteredRows.length === 0 ? (
          <EmptyState
            title="Tidak ada data santri pada filter ini"
            description="Coba ubah kategori, kata kunci pencarian, tanggal, atau filter status kepulangan."
          />
        ) : (
          <div className="p-3 sm:p-4 bg-[#F7FAF8] dark:bg-[#0A1914] space-y-3">
            {filteredRows.map((row) => {
              const isPulang = row.jenisIzin === 'Izin Pulang';
              const izinBadge =
                row.statusPerizinan === 'liburan_resmi'
                  ? { label: 'Liburan Resmi', tone: 'info' as StatusTone }
                  : getPerizinanStatusLabel(
                      row.statusPerizinan,
                      isPulang ? 'izin_pulang' : 'izin_keluar'
                    );
              const pulangBadge = getKepulanganBadge(row);

              const statusVisual =
                row.statusKepulangan === 'belum_kembali_terlambat'
                  ? {
                      badgeClass: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60',
                      Icon: AlertTriangle,
                    }
                  : row.statusKepulangan === 'sedang_pulang'
                  ? {
                      badgeClass: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60',
                      Icon: Home,
                    }
                  : row.statusKepulangan === 'izin_keluar_biasa'
                  ? {
                      badgeClass: 'bg-blue-50 dark:bg-sky-950/50 text-blue-700 dark:text-sky-300 border border-blue-200 dark:border-sky-800/60',
                      Icon: DoorOpen,
                    }
                  : row.statusKepulangan === 'sudah_kembali'
                  ? {
                      badgeClass:
                        row.keterlambatanMenit > 0
                          ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
                          : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70',
                      Icon: CheckCircle2,
                    }
                  : {
                      badgeClass: 'bg-slate-100 dark:bg-[#132B23] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#1E3B31]',
                      Icon: Clock,
                    };

              const StatusIcon = statusVisual.Icon;
              const statusLabel =
                row.statusKepulangan === 'menunggu_keberangkatan'
                  ? izinBadge.label
                  : pulangBadge.label;

              return (
                <button
                  key={`${row.santriId}-${row.kodeIzin ?? 'lib'}`}
                  type="button"
                  onClick={() => setSelectedPemantauanItem(row)}
                  className="w-full text-left rounded-2xl bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] p-3.5 sm:p-4 shadow-sm light-card-shadow hover:border-[#0B3D2E]/40 hover:shadow-md transition-all cursor-pointer"
                >
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 md:gap-4">
                    {/* Kiri: Avatar Inisial + Nama Santri + Badge Jenis Izin */}
                    <div className="flex items-center gap-3 min-w-0 md:w-[260px] shrink-0">
                      <div className="w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/70 text-[#0B3D2E] dark:text-emerald-200 font-display text-xs font-bold flex items-center justify-center shrink-0">
                        {getInitials(row.namaSantri)}
                      </div>
                      <div className="min-w-0">
                        <div className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {row.namaSantri}
                        </div>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold mt-0.5 whitespace-nowrap ${
                            isPulang
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200'
                              : row.jenisIzin.toLowerCase().includes('berobat')
                              ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200'
                              : 'bg-emerald-50 dark:bg-emerald-950/50 text-[#0C3B2E] dark:text-emerald-200'
                          }`}
                        >
                          {isPulang ? 'Izin Pulang' : row.jenisIzin}
                        </span>
                      </div>
                    </div>

                    {/* Tengah: Batas Waktu Kembali + Tujuan Singkat 1 Baris */}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-mono font-semibold text-[#9A6700] dark:text-amber-300 tabular-nums truncate">
                        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          Batas Kembali: {formatDateTimeId(row.batasKembali)}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                        Tujuan: {row.tujuan ? row.tujuan : row.alasanPulang}
                      </div>
                    </div>

                    {/* Kanan: Badge Status + Tombol Ringkas Detail & Alasan */}
                    <div className="min-w-0 md:shrink-0 flex flex-wrap items-center justify-between md:justify-end gap-2 pt-2 md:pt-0 border-t border-slate-100 dark:border-[#19332A] md:border-t-0">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold max-w-full ${statusVisual.badgeClass}`}
                      >
                        <StatusIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="leading-snug">{statusLabel}</span>
                      </span>
                      <span className="ml-auto inline-flex items-center gap-0.5 text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200 whitespace-nowrap shrink-0">
                        <span>Detail &amp; Alasan</span>
                        <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </DataPanel>

      {/* Pop-up Detail & Alasan Pulang */}
      <Modal
        open={Boolean(selectedPemantauanItem)}
        onClose={() => setSelectedPemantauanItem(null)}
        title="Detail Pemantauan & Alasan Izin"
        subtitle="Rincian lengkap identitas santri, tujuan perjalanan, waktu gerbang, dan status verifikasi."
        maxWidth="max-w-lg"
      >
        {selectedPemantauanItem && (() => {
          const item = selectedPemantauanItem;
          const isPulang = item.jenisIzin === 'Izin Pulang';
          const izinBadge =
            item.statusPerizinan === 'liburan_resmi'
              ? { label: 'Liburan Resmi', tone: 'info' as StatusTone }
              : getPerizinanStatusLabel(
                  item.statusPerizinan,
                  isPulang ? 'izin_pulang' : 'izin_keluar'
                );
          const pulangBadge = getKepulanganBadge(item);
          const modalStatusLabel =
            item.statusKepulangan === 'menunggu_keberangkatan'
              ? izinBadge.label
              : pulangBadge.label;
          const modalStatusBadge =
            item.statusKepulangan === 'belum_kembali_terlambat'
              ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60'
              : item.statusKepulangan === 'sedang_pulang'
              ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
              : item.statusKepulangan === 'izin_keluar_biasa'
              ? 'bg-blue-50 dark:bg-sky-950/50 text-blue-700 dark:text-sky-300 border border-blue-200 dark:border-sky-800/60'
              : item.statusKepulangan === 'sudah_kembali'
              ? item.keterlambatanMenit > 0
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
                : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
              : 'bg-slate-100 dark:bg-[#132B23] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#1E3B31]';

          return (
            <div className="space-y-4">
              {/* Identitas Santri */}
              <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-[#F2F7F4] dark:bg-[#0A1914] border border-[#D3E2DA] dark:border-[#1E3B31]">
                <div className="w-11 h-11 rounded-full bg-[#0B3D2E] dark:bg-[#14533E] text-white font-display text-sm font-bold flex items-center justify-center shrink-0">
                  {getInitials(item.namaSantri)}
                </div>
                <div className="min-w-0">
                  <div className="font-display text-base font-bold text-[#0B3D2E] dark:text-emerald-200">
                    {item.namaSantri}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    <span className="font-mono tabular-nums">NIS {item.nis}</span> ·{' '}
                    {item.asrama}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {item.jenjang} · {item.namaKelas}
                  </div>
                </div>
              </div>

              {/* Jenis & Status Izin */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-3 rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Nomor Izin</div>
                  <div className="font-mono font-bold text-[#0B3D2E] dark:text-emerald-200 mt-0.5 tabular-nums">
                    {item.kodeIzin ? `#${item.kodeIzin}` : 'Liburan Resmi'}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Jenis Izin</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {isPulang ? 'Izin Pulang' : item.jenisIzin}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">Status Terkini</div>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-semibold whitespace-nowrap ${modalStatusBadge}`}
                  >
                    {modalStatusLabel}
                  </span>
                </div>
              </div>

              {/* Tujuan & Alasan Pulang */}
              <div className="bg-emerald-50/60 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/70 rounded-xl p-3.5 space-y-2.5">
                <div>
                  <div className="text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-200 uppercase tracking-wide">
                    Tujuan Lengkap
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {item.tujuan || '—'}
                  </div>
                </div>
                <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-800/70">
                  <div className="text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-200 uppercase tracking-wide">
                    Alasan / Keterangan Pulang
                  </div>
                  <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed mt-0.5 whitespace-pre-line">
                    {item.alasanPulang || '—'}
                  </p>
                </div>
              </div>

              {/* Rincian Waktu & Penyetuju */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Waktu Keluar</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                    {formatDateTimeId(item.waktuKeluar)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Batas Waktu Kembali</div>
                  <div className="font-mono font-semibold text-[#9A6700] dark:text-amber-300 mt-0.5 tabular-nums">
                    {formatDateTimeId(item.batasKembali)}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Waktu Aktual Kembali</div>
                  <div className="font-mono font-semibold text-[#157347] dark:text-emerald-300 mt-0.5 tabular-nums">
                    {item.waktuKembaliAktual
                      ? formatDateTimeId(item.waktuKembaliAktual)
                      : 'Belum tercatat kembali'}
                  </div>
                  {(item.statusKepulangan === 'belum_kembali_terlambat' ||
                    item.keterlambatanMenit > 0) && (
                    <div className="text-[11px] font-mono font-semibold text-rose-700 dark:text-rose-300 mt-1 tabular-nums">
                      Keterlambatan: {formatLateness(item.keterlambatanMenit)}
                    </div>
                  )}
                </div>
                <div className="p-3 rounded-xl border border-[#D3E2DA] dark:border-[#1E3B31] bg-[#FAFDFB] dark:bg-[#0D201A]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Disetujui Oleh</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {item.disetujuiOleh ?? 'Menunggu persetujuan pengurus'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Verifikasi: {izinBadge.label}
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setSelectedPemantauanItem(null)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}