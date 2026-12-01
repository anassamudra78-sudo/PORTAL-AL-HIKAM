import React, { useMemo, useState } from 'react';
import { Calendar, Search } from 'lucide-react';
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
  StatusIndicator,
  type StatusTone,
} from '../ui/Primitives';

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
  data: PemantauanPulangSummary;
}) {
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('semua');

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.daftar.filter((row) => {
      if (
        q &&
        !row.namaSantri.toLowerCase().includes(q) &&
        !row.nis.includes(q) &&
        !row.namaKelas.toLowerCase().includes(q) &&
        !row.alasanPulang.toLowerCase().includes(q) &&
        !(row.tujuan ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (statusFilter !== 'semua' && row.statusKepulangan !== statusFilter) {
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
  }, [data.daftar, search, statusFilter, dateFilter]);

  return (
    <div className="space-y-6">
      {/* 5 Core Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <MetricTile
          label="Total Santri Aktif"
          value={data.totalSantri}
          detail="Terdaftar aktif"
          accent="emerald"
        />
        <MetricTile
          label="Berada di Pesantren"
          value={data.diPesantren}
          detail="Di dalam asrama"
          accent="emerald"
        />
        <MetricTile
          label="Sedang Pulang"
          value={data.sedangPulang}
          detail="Status izin pulang"
          accent="gold"
        />
        <MetricTile
          label="Izin Keluar Biasa"
          value={data.izinKeluar}
          detail="Berobat / urusan luar"
        />
        <MetricTile
          label="Belum Kembali Jadwal"
          value={data.belumKembaliSesuaiJadwal}
          detail="Melewati batas waktu"
          accent={data.belumKembaliSesuaiJadwal > 0 ? 'danger' : 'emerald'}
        />
      </div>

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EDF3F0] rounded-lg w-fit">
          {[
            { id: 'semua', label: 'Semua' },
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
                  ? 'bg-white text-[#0C3B2E] font-semibold shadow-xs'
                  : 'text-[#526B61] hover:text-[#0C3B2E]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-[#647D73] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama santri atau kelas..."
              className="w-full sm:w-56 pl-9 pr-3 py-2 text-xs rounded-lg border border-[#CBD7D1] bg-white focus:outline-none focus:border-[#0C3B2E]"
            />
          </div>

          <div className="relative flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-[#647D73] absolute left-3 pointer-events-none" />
            <input
              type="date"
              aria-label="Filter berdasarkan tanggal"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="pl-8 pr-2.5 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] bg-white focus:outline-none focus:border-[#0C3B2E]"
            />
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="px-2.5 py-2 text-xs font-medium text-[#526B61] hover:text-[#0C3B2E] cursor-pointer whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Daftar Santri Sedang Pulang Table */}
      <DataPanel
        title="Daftar Santri Sedang Pulang & Status Kepulangan"
        subtitle="Tersinkron langsung dengan data santri dan verifikasi gerbang perizinan tanpa data ganda."
        noPadding
      >
        {filteredRows.length === 0 ? (
          <EmptyState
            title="Tidak ada data santri pada filter ini"
            description="Coba ubah kata kunci pencarian, tanggal, atau filter status kepulangan."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                  <th className="py-3 px-4">Nama Santri</th>
                  <th className="py-3 px-4">Kelas / Tingkat</th>
                  <th className="py-3 px-4">Tanggal & Waktu Keluar</th>
                  <th className="py-3 px-4">Rencana Kembali</th>
                  <th className="py-3 px-4">Alasan Pulang / Izin</th>
                  <th className="py-3 px-4">Status Perizinan</th>
                  <th className="py-3 px-4">Status Kepulangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EBF1EE] text-xs">
                {filteredRows.map((row) => {
                  const izinBadge =
                    row.statusPerizinan === 'liburan_resmi'
                      ? { label: 'Liburan Resmi', tone: 'info' as StatusTone }
                      : getPerizinanStatusLabel(row.statusPerizinan);
                  const pulangBadge = getKepulanganBadge(row);

                  return (
                    <tr
                      key={`${row.santriId}-${row.kodeIzin ?? 'lib'}`}
                      className="hover:bg-[#FAFDFB] align-top"
                    >
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#0C3B2E]">{row.namaSantri}</div>
                        <div className="text-[11px] font-mono text-[#647D73] tabular-nums">
                          NIS {row.nis} · {row.asrama}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-[#14241E]">{row.jenjang}</div>
                        <div className="text-[11px] text-[#597067]">{row.namaKelas}</div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] tabular-nums whitespace-nowrap text-[#14241E]">
                        {formatDateTimeId(row.waktuKeluar)}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-[#9A721A]">
                          {formatDateTimeId(row.batasKembali)}
                        </div>
                        {row.waktuKembaliAktual && (
                          <div className="text-[#597067] mt-0.5">
                            Aktual: {formatDateTimeId(row.waktuKembaliAktual)}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 max-w-[240px]">
                        <div className="font-medium text-[#14241E]">{row.jenisIzin}</div>
                        {row.tujuan && (
                          <div className="text-[11px] font-medium text-[#0C3B2E] mt-0.5">
                            Tujuan: {row.tujuan}
                          </div>
                        )}
                        <div className="text-[#4C635A] mt-0.5 leading-snug">
                          {row.alasanPulang}
                        </div>
                        {row.disetujuiOleh && (
                          <div className="text-[11px] text-[#647D73] mt-0.5">
                            Disetujui: {row.disetujuiOleh}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <StatusIndicator label={izinBadge.label} tone={izinBadge.tone} />
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <StatusIndicator label={pulangBadge.label} tone={pulangBadge.tone} />
                        {row.statusKepulangan === 'belum_kembali_terlambat' && (
                          <div className="text-[11px] font-mono text-[#B91C1C] mt-0.5 tabular-nums">
                            Lewat {formatLateness(row.keterlambatanMenit)}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </DataPanel>
    </div>
  );
}
