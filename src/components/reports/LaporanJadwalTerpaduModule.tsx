import React, { useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Printer,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  formatCapaianHafalanShort,
  formatCapaianHafalanText,
  resolveSantriTargetJuz,
  type AbsensiRecord,
  type JadwalHarianItem,
  type KasRecord,
  type KedisiplinanRecord,
  type NilaiRecord,
  type PerizinanRecord,
  type SantriRecord,
  type TagihanRecord,
  type UserAccount,
} from '../../shared/types';
import { apiRequest } from '../../lib/api';
import { formatDateId, formatRupiah } from '../../lib/format';
import { DataPanel, EmptyState, MetricTile, StatusIndicator } from '../ui/Primitives';

function downloadCsvFile(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent =
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function LaporanJadwalTerpaduModule({
  user,
  komplek,
  santri,
  absensi,
  nilai,
  kedisiplinan,
  perizinan,
  tagihan,
  kas,
  jadwalHarian,
  canEditJadwal,
  canViewKeuangan = true,
  onReload,
}: {
  user: UserAccount;
  komplek: 'Putra' | 'Putri' | 'Semua';
  santri: SantriRecord[];
  absensi: AbsensiRecord[];
  nilai: NilaiRecord[];
  kedisiplinan: KedisiplinanRecord[];
  perizinan: PerizinanRecord[];
  tagihan: TagihanRecord[];
  kas: KasRecord[];
  jadwalHarian: JadwalHarianItem[];
  canEditJadwal: boolean;
  canViewKeuangan?: boolean;
  onReload: () => Promise<void>;
}) {
  const [subTab, setSubTab] = useState<'laporan_keuangan' | 'laporan_santri' | 'jadwal_harian'>(
    canViewKeuangan ? 'laporan_keuangan' : 'laporan_santri'
  );
  const [kasJenisFilter, setKasJenisFilter] = useState<'semua' | 'pemasukan' | 'pengeluaran'>(
    'semua'
  );
  const [santriFilter, setSantriFilter] = useState<
    'semua' | 'tunggakan' | 'izin_terlambat' | 'disiplin'
  >('semua');
  const kasTableRef = useRef<HTMLDivElement | null>(null);
  const santriTableRef = useRef<HTMLDivElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form tambah jadwal harian
  const [waktuMulai, setWaktuMulai] = useState('15:30');
  const [waktuSelesai, setWaktuSelesai] = useState('16:30');
  const [kegiatan, setKegiatan] = useState('');
  const [bagian, setBagian] = useState<JadwalHarianItem['bagian']>('Sore');
  const [lokasi, setLokasi] = useState('Masjid & Aula Pondok');
  const [pj, setPj] = useState('Asatidz Pembina');
  const [savingJadwal, setSavingJadwal] = useState(false);

  // State modal edit jadwal harian
  const [editingJadwal, setEditingJadwal] = useState<JadwalHarianItem | null>(null);
  const [editWaktuMulai, setEditWaktuMulai] = useState('');
  const [editWaktuSelesai, setEditWaktuSelesai] = useState('');
  const [editKegiatan, setEditKegiatan] = useState('');
  const [editBagian, setEditBagian] = useState<JadwalHarianItem['bagian']>('Pagi');
  const [editLokasi, setEditLokasi] = useState('');
  const [editPj, setEditPj] = useState('');
  const [savingEditJadwal, setSavingEditJadwal] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const scopedSantriIds = useMemo(() => new Set(santri.map((s) => s.id)), [santri]);

  const scopedTagihan = useMemo(
    () => tagihan.filter((t) => scopedSantriIds.has(t.santriId)),
    [tagihan, scopedSantriIds]
  );

  const scopedPerizinan = useMemo(
    () => perizinan.filter((p) => scopedSantriIds.has(p.santriId)),
    [perizinan, scopedSantriIds]
  );

  const scopedKedisiplinan = useMemo(
    () => kedisiplinan.filter((d) => scopedSantriIds.has(d.santriId)),
    [kedisiplinan, scopedSantriIds]
  );

  const filteredKas = useMemo(() => {
    if (kasJenisFilter === 'semua') return kas;
    return kas.filter((k) => k.jenis === kasJenisFilter);
  }, [kas, kasJenisFilter]);

  const filteredSantriRekap = useMemo(() => {
    if (santriFilter === 'semua') return santri;
    if (santriFilter === 'tunggakan') {
      const ids = new Set(scopedTagihan.filter((t) => t.status !== 'lunas').map((t) => t.santriId));
      return santri.filter((s) => ids.has(s.id));
    }
    if (santriFilter === 'izin_terlambat') {
      const ids = new Set(scopedPerizinan.map((p) => p.santriId));
      return santri.filter((s) => ids.has(s.id));
    }
    const ids = new Set(scopedKedisiplinan.map((d) => d.santriId));
    return santri.filter((s) => ids.has(s.id));
  }, [santri, santriFilter, scopedTagihan, scopedPerizinan, scopedKedisiplinan]);

  const totalPemasukan = kas
    .filter((k) => k.jenis === 'pemasukan')
    .reduce((acc, k) => acc + k.nominal, 0);
  const totalPengeluaran = kas
    .filter((k) => k.jenis === 'pengeluaran')
    .reduce((acc, k) => acc + k.nominal, 0);

  const totalTagihanLunas = scopedTagihan
    .filter((t) => t.status === 'lunas')
    .reduce((acc, t) => acc + t.nominal, 0);
  const totalTunggakan = scopedTagihan
    .filter((t) => t.status !== 'lunas')
    .reduce((acc, t) => acc + t.nominal, 0);

  const handleExportKeuanganCsv = () => {
    downloadCsvFile(
      `Laporan-Keuangan-AlHikam-${komplek}-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Tanggal', 'Jenis Transaksi', 'Kategori', 'Keterangan', 'Nominal (Rp)', 'Dicatat Oleh'],
      kas.map((k) => [
        k.tanggal,
        k.jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran',
        k.kategori,
        k.keterangan,
        k.nominal,
        k.dicatatOleh,
      ])
    );
    setNotice('File Excel/CSV Laporan Keuangan berhasil diunduh.');
  };

  const handleExportSantriCsv = () => {
    downloadCsvFile(
      `Rekap-Santri-AlHikam-${komplek}-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'NIS',
        'Nama Santri',
        'Komplek',
        'Asrama & Kamar',
        'Kelas',
        'Capaian Juz',
        'Poin Disiplin',
        'Status Tagihan',
      ],
      santri.map((s) => {
        const adaTunggakan = scopedTagihan.some(
          (t) => t.santriId === s.id && t.status !== 'lunas'
        );
        return [
          s.nis,
          s.nama,
          s.jenisKelamin,
          `${s.asrama} Km. ${s.kamar}`,
          s.namaKelas,
          (() => {
            const targetInfo = resolveSantriTargetJuz(s);
            return formatCapaianHafalanShort(s.capaianJuz, targetInfo.targetJuz, targetInfo.status);
          })(),
          s.poinKedisiplinan,
          adaTunggakan ? 'Ada Tagihan Belum Lunas' : 'Lunas',
        ];
      })
    );
    setNotice('File Excel/CSV Rekap Santri berhasil diunduh.');
  };

  const handleAddJadwal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kegiatan.trim()) return;
    setSavingJadwal(true);
    setNotice(null);
    try {
      await apiRequest('/api/jadwal-harian', {
        method: 'POST',
        body: {
          waktuMulai,
          waktuSelesai,
          kegiatan: kegiatan.trim(),
          bagian,
          lokasi: lokasi.trim() || 'Lingkungan Pondok',
          penanggungJawab: pj.trim() || user.nama,
        },
      });
      setKegiatan('');
      await onReload();
      setNotice(
        'Jadwal kegiatan harian berhasil ditambahkan dan otomatis tersinkron ke Portal Santri & Wali.'
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Gagal menyimpan jadwal.');
    } finally {
      setSavingJadwal(false);
    }
  };

  const handleDeleteJadwal = async (id: string) => {
    await apiRequest(`/api/jadwal-harian/${id}`, { method: 'DELETE' });
    await onReload();
    setNotice('Jadwal kegiatan dihapus.');
  };

  const openEditJadwal = (item: JadwalHarianItem) => {
    setEditingJadwal(item);
    setEditWaktuMulai(item.waktuMulai);
    setEditWaktuSelesai(item.waktuSelesai);
    setEditKegiatan(item.kegiatan);
    setEditBagian(item.bagian);
    setEditLokasi(item.lokasi);
    setEditPj(item.penanggungJawab);
    setEditError(null);
  };

  const closeEditJadwal = () => {
    if (savingEditJadwal) return;
    setEditingJadwal(null);
    setEditError(null);
  };

  const handleSaveEditJadwal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingJadwal) return;
    if (!editWaktuMulai || !editWaktuSelesai || !editKegiatan.trim()) {
      setEditError('Jam mulai, jam selesai, dan agenda kegiatan wajib diisi.');
      return;
    }
    setSavingEditJadwal(true);
    setEditError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/jadwal-harian/${encodeURIComponent(editingJadwal.id)}`, {
        method: 'PATCH',
        body: {
          waktuMulai: editWaktuMulai,
          waktuSelesai: editWaktuSelesai,
          kegiatan: editKegiatan.trim(),
          bagian: editBagian,
          lokasi: editLokasi.trim() || 'Lingkungan Pondok',
          penanggungJawab: editPj.trim() || user.nama,
        },
      });
      await onReload();
      setEditingJadwal(null);
      setNotice(
        'Perubahan jadwal kegiatan harian berhasil disimpan dan otomatis tersinkron ke Portal Santri & Wali.'
      );
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'Gagal menyimpan perubahan jadwal harian.'
      );
    } finally {
      setSavingEditJadwal(false);
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div className="p-3.5 rounded-lg bg-[#E5F3EC] dark:bg-[#132B23] border border-[#BBDCC9] dark:border-emerald-800/70 text-xs font-medium text-[#0C3B2E] dark:text-emerald-200">
          {notice}
        </div>
      )}

      {/* Sub-Navigasi Laporan & Jadwal */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
          {[
            ...(canViewKeuangan
              ? [{ id: 'laporan_keuangan', label: 'Laporan Keuangan & Kas', Icon: Wallet }]
              : []),
            { id: 'laporan_santri', label: 'Rekap Santri, Izin & Disiplin', Icon: FileSpreadsheet },
            { id: 'jadwal_harian', label: 'Manajemen Jadwal Harian', Icon: CalendarClock },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id as typeof subTab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                subTab === id
                  ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                  : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={
              subTab === 'laporan_keuangan' ? handleExportKeuanganCsv : handleExportSantriCsv
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0C3B2E] dark:border-[#D4AF37]/70 bg-white dark:bg-[#0D201A] hover:bg-[#E5F3EC] dark:hover:bg-[#1B3D32] text-[#0C3B2E] dark:text-emerald-200 text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Unduh Excel (.csv)</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-[#E3BA54]" />
            <span>Cetak / Simpan PDF</span>
          </button>
        </div>
      </div>

      {/* TAB 1: LAPORAN KEUANGAN & ARUS KAS */}
      {subTab === 'laporan_keuangan' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
            <MetricTile
              label="Total Pemasukan Kas"
              value={formatRupiah(totalPemasukan)}
              detail="Filter transaksi masuk"
              accent="emerald"
              onClick={() => {
                setKasJenisFilter('pemasukan');
                kasTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            />
            <MetricTile
              label="Total Pengeluaran Kas"
              value={formatRupiah(totalPengeluaran)}
              detail="Filter transaksi keluar"
              accent="amber"
              onClick={() => {
                setKasJenisFilter('pengeluaran');
                kasTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            />
            <MetricTile
              label="Saldo Bersih Kas Pondok"
              value={formatRupiah(totalPemasukan - totalPengeluaran)}
              detail="Lihat semua mutasi kas"
              accent="teal"
              onClick={() => {
                setKasJenisFilter('semua');
                kasTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            />
            <MetricTile
              label={`Syahriah Komplek (${komplek})`}
              value={formatRupiah(totalTagihanLunas)}
              detail={`Tunggakan: ${formatRupiah(totalTunggakan)}`}
              accent="blue"
              onClick={() => {
                setSubTab('laporan_santri');
                setSantriFilter('tunggakan');
              }}
            />
          </div>

          <div ref={kasTableRef} className="scroll-mt-4">
            <DataPanel
              title="Buku Kas Umum (Pemasukan & Pengeluaran Pesantren)"
              subtitle="Laporan kronologis arus kas yang dapat diekspor ke Excel atau dicetak sebagai pertanggungjawaban."
              action={
                <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                  {(
                    [
                      { id: 'semua', label: 'Semua' },
                      { id: 'pemasukan', label: 'Pemasukan' },
                      { id: 'pengeluaran', label: 'Pengeluaran' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setKasJenisFilter(f.id)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                        kasJenisFilter === f.id
                          ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                          : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              }
              noPadding
            >
              {filteredKas.length === 0 ? (
                <EmptyState
                  title="Belum ada transaksi kas pada filter ini"
                  description="Catat pemasukan atau pengeluaran pada menu Pengelolaan Keuangan, atau pilih filter Semua."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                        <th className="py-3 px-4">Tanggal</th>
                        <th className="py-3 px-4">Jenis</th>
                        <th className="py-3 px-4">Kategori &amp; Uraian</th>
                        <th className="py-3 px-4">Pencatat</th>
                        <th className="py-3 px-4 text-right">Nominal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                      {filteredKas.map((k) => (
                      <tr key={k.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                        <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                          {formatDateId(k.tanggal)}
                        </td>
                        <td className="py-3 px-4">
                          <StatusIndicator
                            label={k.jenis === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran'}
                            tone={k.jenis === 'pemasukan' ? 'success' : 'warning'}
                          />
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{k.kategori}</div>
                          <div className="text-[#4C635A] dark:text-slate-300">{k.keterangan}</div>
                        </td>
                        <td className="py-3 px-4 text-[#597067] dark:text-slate-300">{k.dicatatOleh}</td>
                        <td
                          className={`py-3 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            k.jenis === 'pemasukan' ? 'text-[#157347] dark:text-emerald-300' : 'text-[#B91C1C] dark:text-rose-300'
                          }`}
                        >
                          {k.jenis === 'pemasukan' ? '+' : '-'} {formatRupiah(k.nominal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            </DataPanel>
          </div>
        </div>
      )}

      {/* TAB 2: REKAP TERPADU SANTRI, IZIN & DISIPLIN */}
      {subTab === 'laporan_santri' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
            <MetricTile
              label={`Total Santri (${komplek})`}
              value={santri.length}
              detail="Tampilkan seluruh santri"
              accent="emerald"
              onClick={() => {
                setSantriFilter('semua');
                santriTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            />
            <MetricTile
              label="Total Riwayat Perizinan"
              value={scopedPerizinan.length}
              detail={`${scopedPerizinan.filter((p) => p.keterlambatanMenit > 0).length} catatan terlambat`}
              accent="amber"
              onClick={() => {
                setSantriFilter('izin_terlambat');
                santriTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            />
            <MetricTile
              label="Catatan Kedisiplinan"
              value={scopedKedisiplinan.length}
              detail={`${scopedKedisiplinan.filter((d) => d.jenis === 'pelanggaran').length} pelanggaran · ${scopedKedisiplinan.filter((d) => d.jenis === 'apresiasi').length} apresiasi`}
              accent="blue"
              onClick={() => {
                setSantriFilter('disiplin');
                santriTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            />
            <MetricTile
              label="Evaluasi Akademik & Presensi"
              value={`${nilai.length} Nilai`}
              detail={`${absensi.length} log absensi tercatat`}
              accent="teal"
              onClick={() => {
                setSantriFilter('semua');
                santriTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            />
          </div>

          <div ref={santriTableRef} className="scroll-mt-4">
            <DataPanel
              title={`Rekap Induk Capaian, Kedisiplinan & Tagihan Santri (${komplek})`}
              subtitle="Ringkasan kondisi setiap santri untuk pelaporan berkala Dewan Pengasuh dan Wali."
              action={
                <div className="inline-flex flex-wrap p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1">
                  {(
                    [
                      { id: 'semua', label: 'Semua' },
                      { id: 'tunggakan', label: 'Belum Lunas' },
                      { id: 'izin_terlambat', label: 'Punya Izin' },
                      { id: 'disiplin', label: 'Catatan Disiplin' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSantriFilter(f.id)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                        santriFilter === f.id
                          ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                          : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              }
              noPadding
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                      <th className="py-3 px-4">Santri &amp; NIS</th>
                      <th className="py-3 px-4">Asrama &amp; Kamar</th>
                      <th className="py-3 px-4">Kelas</th>
                      <th className="py-3 px-4">Hafalan</th>
                      <th className="py-3 px-4">Poin Disiplin</th>
                      <th className="py-3 px-4">Status Syahriah</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                    {filteredSantriRekap.map((s) => {
                    const unpaidCount = scopedTagihan.filter(
                      (t) => t.santriId === s.id && t.status !== 'lunas'
                    ).length;
                    return (
                      <tr key={s.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#0C3B2E] dark:text-emerald-200">{s.nama}</div>
                          <div className="font-mono text-[11px] text-[#647D73] dark:text-slate-400">
                            NIS {s.nis} · {s.jenisKelamin}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {s.asrama} · Km. {s.kamar}
                        </td>
                        <td className="py-3 px-4">{s.namaKelas}</td>
                        <td className="py-3 px-4 font-mono font-semibold text-[#0C3B2E] dark:text-emerald-200">
                          {(() => {
                            const targetInfo = resolveSantriTargetJuz(s);
                            return formatCapaianHafalanText(
                              s.capaianJuz,
                              targetInfo.targetJuz,
                              targetInfo.status
                            );
                          })()}
                        </td>
                        <td className="py-3 px-4 font-mono font-bold">
                          {s.poinKedisiplinan} / 100
                        </td>
                        <td className="py-3 px-4">
                          <StatusIndicator
                            label={unpaidCount > 0 ? `${unpaidCount} Belum Lunas` : 'Lunas'}
                            tone={unpaidCount > 0 ? 'warning' : 'success'}
                          />
                        </td>
                      </tr>
                    );
                  })}
                  </tbody>
                </table>
              </div>
            </DataPanel>
          </div>
        </div>
      )}

      {/* TAB 3: MANAJEMEN & INPUT JADWAL HARIAN PESANTREN */}
      {subTab === 'jadwal_harian' && (
        <div className="space-y-6">
          {canEditJadwal && (
            <DataPanel
              title="Tambah Agenda Jadwal Harian Pesantren"
              subtitle="Perubahan jadwal harian otomatis tampil pada Portal Santri dan Kartu Aktivitas Real-Time Wali Santri."
            >
              <form onSubmit={handleAddJadwal} className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Jam Mulai
                  </label>
                  <input
                    type="time"
                    required
                    value={waktuMulai}
                    onChange={(e) => setWaktuMulai(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Jam Selesai
                  </label>
                  <input
                    type="time"
                    required
                    value={waktuSelesai}
                    onChange={(e) => setWaktuSelesai(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Nama Kegiatan / KBM
                  </label>
                  <input
                    type="text"
                    required
                    value={kegiatan}
                    onChange={(e) => setKegiatan(e.target.value)}
                    placeholder="Contoh: Kajian Kitab Kuning & Sorogan"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Sesi Waktu
                  </label>
                  <select
                    value={bagian}
                    onChange={(e) => setBagian(e.target.value as JadwalHarianItem['bagian'])}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                  >
                    <option value="Pagi">Pagi</option>
                    <option value="Siang">Siang</option>
                    <option value="Sore">Sore</option>
                    <option value="Malam">Malam</option>
                  </select>
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={savingJadwal}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#E3BA54]" />
                    <span>{savingJadwal ? 'Menyimpan...' : 'Simpan Jadwal'}</span>
                  </button>
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Lokasi Kegiatan
                  </label>
                  <input
                    type="text"
                    value={lokasi}
                    onChange={(e) => setLokasi(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Penanggung Jawab
                  </label>
                  <input
                    type="text"
                    value={pj}
                    onChange={(e) => setPj(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237]"
                  />
                </div>
              </form>
            </DataPanel>
          )}

          <DataPanel
            title="Susunan Jadwal Harian Santri Pondok Pesantren Al-Hikam Kemayoran"
            subtitle="Acuan waktu otomatis untuk pemantauan aktivitas santri sepanjang hari."
            noPadding
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                    <th className="py-3 px-4">Waktu (WIB)</th>
                    <th className="py-3 px-4">Sesi</th>
                    <th className="py-3 px-4">Agenda Kegiatan</th>
                    <th className="py-3 px-4">Lokasi &amp; Penanggung Jawab</th>
                    {canEditJadwal && <th className="py-3 px-4 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                  {jadwalHarian.map((j) => (
                    <tr key={j.id} className="hover:bg-[#FAFDFB] dark:hover:bg-[#132B23]">
                      <td className="py-3 px-4 font-mono font-bold text-[#0C3B2E] dark:text-emerald-200 whitespace-nowrap">
                        {j.waktuMulai} – {j.waktuSelesai}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full bg-[#EDF3F0] dark:bg-[#10261F] text-[#0C3B2E] dark:text-emerald-200 font-semibold text-[11px]">
                          {j.bagian}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#14241E] dark:text-slate-100">{j.kegiatan}</td>
                      <td className="py-3 px-4 text-[#4C635A] dark:text-slate-300">
                        {j.lokasi} · <span className="text-[#647D73] dark:text-slate-400">{j.penanggungJawab}</span>
                      </td>
                      {canEditJadwal && (
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openEditJadwal(j)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#BBDCC9] dark:border-emerald-800/70 text-[#0C3B2E] dark:text-emerald-200 hover:bg-[#E5F3EC] dark:hover:bg-[#1B3D32] text-[11px] font-medium cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteJadwal(j.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5C5C5] dark:border-rose-800/60 text-[#B91C1C] dark:text-rose-300 hover:bg-[#FEF2F2] dark:hover:bg-rose-950/60 text-[11px] font-medium cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Hapus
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
        </div>
      )}

      {/* Modal Edit Jadwal Harian */}
      {editingJadwal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-jadwal-title"
          onClick={closeEditJadwal}
        >
          <div
            className="w-full max-w-lg rounded-xl bg-white dark:bg-[#0D201A] border border-[#DCE5E0] dark:border-[#1E3B31] shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914]">
              <div>
                <h3
                  id="edit-jadwal-title"
                  className="text-sm font-bold text-[#0C3B2E] dark:text-emerald-200"
                >
                  Edit Jadwal Harian Santri
                </h3>
                <p className="text-[11px] text-[#526B61] dark:text-slate-400">
                  Perubahan akan langsung tersinkron ke Portal Santri dan Kartu Aktivitas Real-Time Wali.
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditJadwal}
                disabled={savingEditJadwal}
                aria-label="Tutup form edit"
                className="p-1.5 rounded-lg text-[#526B61] dark:text-slate-300 hover:bg-[#EDF3F0] dark:hover:bg-[#132B23] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditJadwal} className="p-5 space-y-4">
              {editError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-rose-950/60 border border-[#E5C5C5] dark:border-rose-800/70 text-xs font-medium text-[#B91C1C] dark:text-rose-200">
                  {editError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Jam Mulai
                  </label>
                  <input
                    type="time"
                    required
                    value={editWaktuMulai}
                    onChange={(e) => setEditWaktuMulai(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Jam Selesai
                  </label>
                  <input
                    type="time"
                    required
                    value={editWaktuSelesai}
                    onChange={(e) => setEditWaktuSelesai(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Sesi Waktu
                  </label>
                  <select
                    value={editBagian}
                    onChange={(e) =>
                      setEditBagian(e.target.value as JadwalHarianItem['bagian'])
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100"
                  >
                    <option value="Pagi">Pagi</option>
                    <option value="Siang">Siang</option>
                    <option value="Sore">Sore</option>
                    <option value="Malam">Malam</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                  Agenda Kegiatan
                </label>
                <input
                  type="text"
                  required
                  value={editKegiatan}
                  onChange={(e) => setEditKegiatan(e.target.value)}
                  placeholder="Contoh: Kajian Kitab Kuning & Sorogan"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Lokasi
                  </label>
                  <input
                    type="text"
                    value={editLokasi}
                    onChange={(e) => setEditLokasi(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300 mb-1">
                    Penanggung Jawab
                  </label>
                  <input
                    type="text"
                    value={editPj}
                    onChange={(e) => setEditPj(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] text-[#14241E] dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E3EAE6] dark:border-[#1E3B31]">
                <button
                  type="button"
                  onClick={closeEditJadwal}
                  disabled={savingEditJadwal}
                  className="px-3.5 py-2 rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] hover:bg-[#EDF3F0] dark:hover:bg-[#132B23] text-[#4C635A] dark:text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingEditJadwal}
                  className="px-4 py-2 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingEditJadwal ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}