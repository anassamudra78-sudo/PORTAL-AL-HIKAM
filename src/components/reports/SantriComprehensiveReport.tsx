import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpenCheck,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  DoorOpen,
  FileText,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {
  formatCapaianHafalanShort,
  formatCapaianHafalanText,
  resolveSantriTargetJuz,
  type AbsensiRecord,
  type HafalanRecord,
  type KedisiplinanRecord,
  type KelasRecord,
  type MonitoringLiburanResponse,
  type NilaiRecord,
  type PerizinanRecord,
  type SantriRecord,
} from '../../shared/types';
import { apiRequest } from '../../lib/api';
import { formatDateId } from '../../lib/format';
import { DataPanel, EmptyState, StatusIndicator } from '../ui/Primitives';

export interface SantriComprehensiveReportProps {
  santriList: SantriRecord[];
  kelasList?: KelasRecord[];
  absensi: AbsensiRecord[];
  nilai: NilaiRecord[];
  hafalan: HafalanRecord[];
  perizinan: PerizinanRecord[];
  kedisiplinan: KedisiplinanRecord[];
  liburanData?: MonitoringLiburanResponse | null;
  canRecordDisiplin?: boolean;
  securityRestrictionLabel?: string;
  onReload?: () => Promise<void>;
  defaultSantriId?: string;
}

type ReportPeriod = 'harian' | 'mingguan' | 'bulanan';

function getJakartaTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function SantriComprehensiveReport({
  santriList,
  kelasList = [],
  absensi,
  nilai,
  hafalan,
  perizinan,
  kedisiplinan,
  liburanData,
  canRecordDisiplin = false,
  securityRestrictionLabel,
  onReload,
  defaultSantriId,
}: SantriComprehensiveReportProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterAsrama, setFilterAsrama] = useState<string>('semua');
  const [filterKelas, setFilterKelas] = useState<string>('semua');
  const [period, setPeriod] = useState<ReportPeriod>('mingguan');
  const [selectedSantriId, setSelectedSantriId] = useState<string>(
    defaultSantriId || santriList[0]?.id || ''
  );

  // Quick discipline input state
  const [dspOpen, setDspOpen] = useState(false);
  const [dspJenis, setDspJenis] = useState<'pelanggaran' | 'apresiasi'>('pelanggaran');
  const [dspKategori, setDspKategori] = useState('Ketertiban & Kehadiran');
  const [dspPoin, setDspPoin] = useState('5');
  const [dspKeterangan, setDspKeterangan] = useState('');
  const [savingDsp, setSavingDsp] = useState(false);
  const [dspFeedback, setDspFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const asramaOptions = useMemo(() => {
    const set = new Set(santriList.map((s) => s.asrama).filter(Boolean));
    return Array.from(set).sort();
  }, [santriList]);

  const kelasOptions = useMemo(() => {
    if (kelasList.length > 0) {
      return kelasList.map((k) => ({ id: k.id, label: k.namaKelas }));
    }
    const map = new Map<string, string>();
    santriList.forEach((s) => {
      if (s.kelasId && s.namaKelas) map.set(s.kelasId, s.namaKelas);
    });
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [kelasList, santriList]);

  const filteredSantri = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return santriList.filter((s) => {
      if (filterAsrama !== 'semua' && s.asrama !== filterAsrama) return false;
      if (filterKelas !== 'semua' && s.kelasId !== filterKelas) return false;
      if (!q) return true;
      return (
        s.nama.toLowerCase().includes(q) ||
        s.nis.toLowerCase().includes(q) ||
        s.asrama.toLowerCase().includes(q) ||
        s.namaKelas.toLowerCase().includes(q)
      );
    });
  }, [santriList, filterAsrama, filterKelas, searchQuery]);

  useEffect(() => {
    if (filteredSantri.length === 0) return;
    if (!filteredSantri.some((s) => s.id === selectedSantriId)) {
      setSelectedSantriId(filteredSantri[0].id);
    }
  }, [filteredSantri, selectedSantriId]);

  const selectedSantri = useMemo(
    () =>
      santriList.find((s) => s.id === selectedSantriId) ??
      filteredSantri[0] ??
      santriList[0] ??
      null,
    [santriList, filteredSantri, selectedSantriId]
  );

  const todayYmd = useMemo(() => getJakartaTodayYmd(), []);
  const startYmd = useMemo(() => {
    if (period === 'harian') return todayYmd;
    if (period === 'mingguan') return shiftYmd(todayYmd, -6);
    return shiftYmd(todayYmd, -29);
  }, [period, todayYmd]);

  const inRange = (rawDate: string | null | undefined) => {
    if (!rawDate) return false;
    const ymd = rawDate.slice(0, 10);
    return ymd >= startYmd && ymd <= todayYmd;
  };

  // Pillar 1: Kehadiran & Absensi
  const santriAbsensi = useMemo(() => {
    if (!selectedSantri) return [];
    return absensi
      .filter((a) => a.santriId === selectedSantri.id && inRange(a.tanggal))
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [absensi, selectedSantri, startYmd, todayYmd]);

  const absensiCounts = useMemo(() => {
    let hadir = 0;
    let izin = 0;
    let sakit = 0;
    let alpa = 0;
    santriAbsensi.forEach((a) => {
      if (a.status === 'hadir') hadir += 1;
      else if (a.status === 'izin') izin += 1;
      else if (a.status === 'sakit') sakit += 1;
      else if (a.status === 'alpa') alpa += 1;
    });
    const tidakMasuk = izin + sakit + alpa;
    const total = santriAbsensi.length;
    const persenHadir = total > 0 ? Math.round((hadir / total) * 100) : 100;
    return { hadir, izin, sakit, alpa, tidakMasuk, total, persenHadir };
  }, [santriAbsensi]);

  // Pillar 2: Ibadah & Pembiasaan Harian (from liburanData)
  const santriLiburanReport = useMemo(() => {
    if (!selectedSantri || !liburanData) return null;
    return liburanData.santriReports.find((r) => r.santriId === selectedSantri.id) ?? null;
  }, [liburanData, selectedSantri]);

  const liburanPeriodStats = useMemo(() => {
    if (!santriLiburanReport) {
      return {
        persentase: 0,
        sudah: 0,
        total: 0,
        riwayat: [] as NonNullable<typeof santriLiburanReport>['riwayatPerTanggal'],
        detailHariIni: [] as NonNullable<typeof santriLiburanReport>['detailHarian'],
      };
    }
    if (period === 'harian') {
      return {
        persentase: santriLiburanReport.persentase,
        sudah: santriLiburanReport.sudahSelesai,
        total: santriLiburanReport.totalKegiatan,
        riwayat: santriLiburanReport.riwayatPerTanggal.filter((r) => inRange(r.tanggal)),
        detailHariIni: santriLiburanReport.detailHarian,
      };
    }
    const riwayat = santriLiburanReport.riwayatPerTanggal
      .filter((r) => inRange(r.tanggal))
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
    const total = riwayat.reduce((acc, r) => acc + r.total, 0);
    const sudah = riwayat.reduce((acc, r) => acc + r.sudah, 0);
    const persentase = total > 0 ? Math.round((sudah / total) * 100) : santriLiburanReport.persentase;
    return {
      persentase,
      sudah,
      total: total || santriLiburanReport.totalKegiatan,
      riwayat,
      detailHariIni: santriLiburanReport.detailHarian,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [santriLiburanReport, period, startYmd, todayYmd]);

  // Pillar 3: Hasil Belajar & Hafalan Qur'an
  const santriNilai = useMemo(() => {
    if (!selectedSantri) return [];
    return nilai.filter((n) => n.santriId === selectedSantri.id);
  }, [nilai, selectedSantri]);

  const rataNilai = useMemo(() => {
    if (santriNilai.length === 0) return 0;
    return (
      Math.round(
        (santriNilai.reduce((acc, n) => acc + n.nilaiAkhir, 0) / santriNilai.length) * 10
      ) / 10
    );
  }, [santriNilai]);

  const santriHafalan = useMemo(() => {
    if (!selectedSantri) return [];
    return hafalan
      .filter((h) => h.santriId === selectedSantri.id)
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
  }, [hafalan, selectedSantri]);

  const santriHafalanPeriode = useMemo(
    () => santriHafalan.filter((h) => inRange(h.tanggal)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [santriHafalan, startYmd, todayYmd]
  );

  // Pillar 4: Kedisiplinan & Perizinan
  const santriPerizinan = useMemo(() => {
    if (!selectedSantri) return [];
    return perizinan
      .filter(
        (p) =>
          p.santriId === selectedSantri.id &&
          (inRange(p.tanggalPengajuan) || inRange(p.batasKembali))
      )
      .sort((a, b) => b.tanggalPengajuan.localeCompare(a.tanggalPengajuan));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perizinan, selectedSantri, startYmd, todayYmd]);

  const santriDisiplin = useMemo(() => {
    if (!selectedSantri) return [];
    return kedisiplinan
      .filter((d) => d.santriId === selectedSantri.id && inRange(d.tanggal))
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kedisiplinan, selectedSantri, startYmd, todayYmd]);

  const handleRecordDisiplin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSantri || !dspKategori.trim() || !dspKeterangan.trim()) return;
    setSavingDsp(true);
    setDspFeedback(null);
    try {
      await apiRequest('/api/kedisiplinan', {
        method: 'POST',
        body: {
          santriId: selectedSantri.id,
          jenis: dspJenis,
          kategori: dspKategori.trim(),
          poin: Math.max(1, Math.min(30, Number(dspPoin) || 5)),
          keterangan: dspKeterangan.trim(),
        },
      });
      setDspKeterangan('');
      setDspOpen(false);
      setDspFeedback({
        type: 'ok',
        text: `Catatan ${dspJenis === 'apresiasi' ? 'apresiasi' : 'pelanggaran'} untuk ${selectedSantri.nama} berhasil disimpan.`,
      });
      if (onReload) await onReload();
    } catch (err) {
      setDspFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan catatan kedisiplinan.',
      });
    } finally {
      setSavingDsp(false);
    }
  };

  if (santriList.length === 0) {
    return (
      <EmptyState
        title="Belum ada data santri"
        description="Rekap laporan per santri akan tersedia setelah data santri terdaftar."
      />
    );
  }

  const periodLabel =
    period === 'harian'
      ? `Harian (${formatDateId(todayYmd)})`
      : period === 'mingguan'
      ? `Mingguan (${formatDateId(startYmd)} – ${formatDateId(todayYmd)})`
      : `Bulanan (${formatDateId(startYmd)} – ${formatDateId(todayYmd)})`;

  return (
    <div className="space-y-5">
      {/* Filter & Santri Selector Bar */}
      <DataPanel
        title="Pilih Santri & Rentang Evaluasi"
        subtitle="Laporan terpadu mencakup kehadiran, ibadah & pembiasaan harian, nilai & tahfidz, serta kedisiplinan santri."
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama atau NIS santri..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] focus:outline-none focus:border-[#0B3D2E] dark:focus:border-[#D4AF37]"
              />
            </div>

            <select
              value={filterAsrama}
              onChange={(e) => setFilterAsrama(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] font-medium text-[#14241E] dark:text-slate-100"
            >
              <option value="semua">Semua Asrama / Daerah</option>
              {asramaOptions.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>

            <select
              value={filterKelas}
              onChange={(e) => setFilterKelas(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] font-medium text-[#14241E] dark:text-slate-100"
            >
              <option value="semua">Semua Kelas / Halaqah</option>
              {kelasOptions.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>

            <select
              value={selectedSantri?.id || ''}
              onChange={(e) => setSelectedSantriId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-[#0B3D2E]/40 dark:border-[#D4AF37]/40 bg-[#F3FAF6] dark:bg-[#10261F] font-semibold text-[#0B3D2E] dark:text-emerald-200"
            >
              {filteredSantri.length === 0 ? (
                <option value="">Tidak ada santri cocok filter</option>
              ) : (
                filteredSantri.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nama} ({s.nis})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-xl gap-1">
              {(
                [
                  { id: 'harian', label: 'Harian (Hari Ini)' },
                  { id: 'mingguan', label: 'Mingguan (7 Hari)' },
                  { id: 'bulanan', label: 'Bulanan (30 Hari)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPeriod(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    period === tab.id
                      ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white shadow-xs'
                      : 'text-[#526B61] dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="text-[11px] font-medium text-[#597067] dark:text-slate-300 font-mono">
              Periode aktif: <span className="text-[#0B3D2E] dark:text-emerald-200 font-semibold">{periodLabel}</span>
            </div>
          </div>
        </div>
      </DataPanel>

      {dspFeedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium ${
            dspFeedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/60 text-rose-900 dark:text-rose-200'
          }`}
        >
          {dspFeedback.text}
        </div>
      )}

      {/* Selected Santri Profile Strip */}
      {selectedSantri ? (
        <>
          <div className="rounded-2xl bg-gradient-to-r from-[#0B3D2E] via-[#104A38] to-[#155742] text-white p-4 sm:p-5 shadow-sm border border-[#D4AF37]/30">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-full bg-[#082C21] border-2 border-[#D4AF37] flex items-center justify-center font-display text-base font-bold text-[#D4AF37] shrink-0">
                  {selectedSantri.nama
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((p) => p[0]?.toUpperCase() ?? '')
                    .join('')}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-base sm:text-lg font-bold text-white truncate">
                      {selectedSantri.nama}
                    </h3>
                    <span className="px-2 py-0.5 rounded-md bg-white/15 text-[#F6DF8F] font-mono text-[11px] font-semibold">
                      NIS {selectedSantri.nis}
                    </span>
                  </div>
                  <p className="text-xs text-[#D6ECE2] mt-0.5">
                    {selectedSantri.asrama} · Kamar {selectedSantri.kamar} · {selectedSantri.jenjang} ·{' '}
                    {selectedSantri.namaKelas}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:gap-3 shrink-0">
                <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2 text-center">
                  <div className="text-[10px] text-[#D6ECE2]">Kehadiran</div>
                  <div className="font-mono text-sm sm:text-base font-bold text-white tabular-nums">
                    {absensiCounts.persenHadir}%
                  </div>
                </div>
                <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2 text-center">
                  <div className="text-[10px] text-[#D6ECE2]">Capaian Tahfidz</div>
                  <div className="font-mono text-sm sm:text-base font-bold text-[#F6DF8F] tabular-nums">
                    {(() => {
                      const targetInfo = resolveSantriTargetJuz(selectedSantri, kelasList);
                      return formatCapaianHafalanShort(
                        selectedSantri.capaianJuz,
                        targetInfo.targetJuz,
                        targetInfo.status
                      );
                    })()}
                  </div>
                </div>
                <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2 text-center">
                  <div className="text-[10px] text-[#D6ECE2]">Poin Disiplin</div>
                  <div className="font-mono text-sm sm:text-base font-bold text-white tabular-nums">
                    {selectedSantri.poinKedisiplinan}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4-Pillar Comprehensive Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* PILAR 1: KEHADIRAN & ABSENSI */}
            <DataPanel
              title="1. Kehadiran & Absensi Kelas"
              subtitle={`Rekap presensi halaqah & diniyah pada rentang ${period}.`}
              action={
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold">
                  <CalendarCheck className="w-3.5 h-3.5" />
                  {absensiCounts.total} sesi
                </span>
              }
            >
              <div className="space-y-3">
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="p-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/50 border border-emerald-200/70 dark:border-emerald-800/70">
                    <div className="text-[10px] font-medium text-emerald-800 dark:text-emerald-300">Hadir</div>
                    <div className="font-mono text-lg font-bold text-emerald-900 dark:text-emerald-200 tabular-nums">
                      {absensiCounts.hadir}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60">
                    <div className="text-[10px] font-medium text-amber-800 dark:text-amber-300">Izin</div>
                    <div className="font-mono text-lg font-bold text-amber-900 dark:text-amber-200 tabular-nums">
                      {absensiCounts.izin}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-sky-50/80 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/60">
                    <div className="text-[10px] font-medium text-sky-800 dark:text-sky-300">Sakit</div>
                    <div className="font-mono text-lg font-bold text-sky-900 dark:text-sky-200 tabular-nums">
                      {absensiCounts.sakit}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/50 border border-rose-200/70 dark:border-rose-800/60">
                    <div className="text-[10px] font-medium text-rose-800 dark:text-rose-300">Alpa</div>
                    <div className="font-mono text-lg font-bold text-rose-900 dark:text-rose-200 tabular-nums">
                      {absensiCounts.alpa}
                    </div>
                  </div>
                </div>

                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 border ${
                    absensiCounts.alpa > 0 || absensiCounts.tidakMasuk >= 3
                      ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/60 text-rose-900 dark:text-rose-200'
                      : absensiCounts.tidakMasuk > 0
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200'
                      : 'bg-emerald-50/70 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
                  }`}
                >
                  {absensiCounts.alpa > 0 ? (
                    <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  ) : (
                    <UserCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-300 shrink-0" />
                  )}
                  <span>
                    {absensiCounts.total === 0
                      ? `Belum ada catatan absensi pada periode ${period} ini.`
                      : `Tidak masuk ${absensiCounts.tidakMasuk} kali (Izin ${absensiCounts.izin}, Sakit ${absensiCounts.sakit}, Alpa ${absensiCounts.alpa}) dari ${absensiCounts.total} sesi.`}
                  </span>
                </div>

                {santriAbsensi.length > 0 && (
                  <div className="divide-y divide-slate-100 dark:divide-[#19332A] max-h-48 overflow-y-auto rounded-xl border border-slate-200/80 dark:border-[#1E3B31]">
                    {santriAbsensi.slice(0, 8).map((a) => (
                      <div key={a.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#14241E] dark:text-slate-100 truncate">
                            {a.sesi} · {a.namaKelas}
                          </div>
                          <div className="text-[11px] text-[#597067] dark:text-slate-300 truncate">
                            {formatDateId(a.tanggal)}
                            {a.keterangan ? ` · ${a.keterangan}` : ''}
                          </div>
                        </div>
                        <StatusIndicator
                          label={a.status.toUpperCase()}
                          tone={
                            a.status === 'hadir'
                              ? 'success'
                              : a.status === 'alpa'
                              ? 'danger'
                              : 'warning'
                          }
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </DataPanel>

            {/* PILAR 2: IBADAH & PEMBIASAAN HARIAN */}
            <DataPanel
              title="2. Ibadah & Pembiasaan Harian"
              subtitle="Ketercapaian amaliah harian santri pada pemantauan kegiatan terstruktur."
              action={
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-[#9A721A] dark:text-[#E8C55A] text-[11px] font-semibold">
                  <Sparkles className="w-3.5 h-3.5" />
                  {liburanPeriodStats.persentase}% tuntas
                </span>
              }
            >
              {!liburanData || !santriLiburanReport ? (
                <div className="rounded-xl bg-slate-50 dark:bg-[#0A1914] border border-slate-200/80 dark:border-[#1E3B31] p-4 text-xs text-slate-600 dark:text-slate-300">
                  Santri ini belum masuk dalam daftar pemantauan kegiatan harian Mode Liburan saat ini.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3 rounded-xl bg-gradient-to-r from-amber-50/90 dark:from-amber-950/40 to-emerald-50/70 dark:to-emerald-950/40 border border-amber-200/80 dark:border-amber-800/60 px-3.5 py-2.5">
                    <div>
                      <div className="text-[11px] text-[#597067] dark:text-slate-300">
                        Capaian {period === 'harian' ? 'Hari Ini' : `Periode ${period}`}
                      </div>
                      <div className="font-display text-base font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums">
                        {liburanPeriodStats.sudah} / {liburanPeriodStats.total} amalan terlaksana
                      </div>
                    </div>
                    <div className="font-mono text-lg font-bold text-[#9A721A] dark:text-[#E8C55A] tabular-nums">
                      {liburanPeriodStats.persentase}%
                    </div>
                  </div>

                  {period === 'harian' ? (
                    <div className="divide-y divide-slate-100 dark:divide-[#19332A] max-h-56 overflow-y-auto rounded-xl border border-slate-200/80 dark:border-[#1E3B31]">
                      {liburanPeriodStats.detailHariIni.map((item) => (
                        <div
                          key={item.kegiatanId}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[#14241E] dark:text-slate-100 truncate">{item.nama}</div>
                            <div className="text-[11px] text-[#597067] dark:text-slate-300 truncate">
                              {item.jadwalWaktu} · {item.target}
                            </div>
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                              item.status === 'sudah'
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
                                : 'bg-slate-100 dark:bg-[#132B23] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#1E3B31]'
                            }`}
                          >
                            {item.status === 'sudah' ? (
                              <>
                                <CheckCircle2 className="w-3 h-3" />
                                Sudah
                              </>
                            ) : (
                              'Belum'
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-[#19332A] max-h-56 overflow-y-auto rounded-xl border border-slate-200/80 dark:border-[#1E3B31]">
                      {liburanPeriodStats.riwayat.length === 0 ? (
                        <div className="p-3 text-xs text-[#597067] dark:text-slate-300">
                          Belum ada riwayat ceklis ibadah pada rentang {period} ini.
                        </div>
                      ) : (
                        liburanPeriodStats.riwayat.map((rw) => (
                          <div
                            key={rw.tanggal}
                            className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <div className="font-semibold text-[#0B3D2E] dark:text-emerald-200">
                                {formatDateId(rw.tanggal)}
                              </div>
                              <div className="text-[11px] text-[#597067] dark:text-slate-300">
                                {rw.sudah} dari {rw.total} amalan selesai
                              </div>
                            </div>
                            <StatusIndicator
                              label={`${rw.persentase}%`}
                              tone={
                                rw.persentase >= 80
                                  ? 'success'
                                  : rw.persentase >= 50
                                  ? 'warning'
                                  : 'danger'
                              }
                            />
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </DataPanel>

            {/* PILAR 3: HASIL BELAJAR & HAFALAN QUR'AN */}
            <DataPanel
              title="3. Hasil Belajar & Hafalan Qur'an"
              subtitle="Nilai mata pelajaran diniyah/kitab & catatan setoran tahfidz santri."
              action={
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800/60 text-sky-800 dark:text-sky-300 text-[11px] font-semibold">
                  <BookOpenCheck className="w-3.5 h-3.5" />
                  Rata Nilai: {rataNilai}
                </span>
              }
            >
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-3 rounded-xl bg-sky-50/80 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/60">
                    <div className="text-[11px] font-medium text-sky-900 dark:text-sky-200">Rata-Rata Nilai</div>
                    <div className="font-display text-lg font-bold text-sky-950 dark:text-sky-100 tabular-nums mt-0.5">
                      {rataNilai} / 100
                    </div>
                    <div className="text-[11px] text-sky-700 dark:text-sky-300">{santriNilai.length} mapel dinilai</div>
                  </div>
                  <div className="p-3 rounded-xl bg-purple-50/80 dark:bg-purple-950/50 border border-purple-200/70 dark:border-purple-800/60">
                    <div className="text-[11px] font-medium text-purple-900 dark:text-purple-200">Progres Tahfidz</div>
                    <div className="font-display text-lg font-bold text-purple-950 dark:text-purple-100 tabular-nums mt-0.5">
                      {(() => {
                        const targetInfo = resolveSantriTargetJuz(selectedSantri, kelasList);
                        return formatCapaianHafalanText(
                          selectedSantri.capaianJuz,
                          targetInfo.targetJuz,
                          targetInfo.status
                        );
                      })()}
                    </div>
                    <div className="text-[11px] text-purple-700 dark:text-purple-300">
                      {santriHafalanPeriode.length} setoran pada periode ini
                    </div>
                  </div>
                </div>

                {santriNilai.length > 0 && (
                  <div className="rounded-xl border border-slate-200/80 dark:border-[#1E3B31] divide-y divide-slate-100 dark:divide-[#19332A] max-h-40 overflow-y-auto">
                    {santriNilai.map((n) => (
                      <div key={n.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#14241E] dark:text-slate-100 truncate">
                            {n.mataPelajaran}
                          </div>
                          <div className="text-[11px] text-[#597067] dark:text-slate-300">
                            {n.kategori} · Tugas {n.nilaiTugas} · Ujian {n.nilaiUjian}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-mono font-bold text-[#0B3D2E] dark:text-emerald-200">{n.nilaiAkhir}</span>
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                            {n.predikat}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {santriHafalan.length > 0 && (
                  <div className="rounded-xl border border-slate-200/80 dark:border-[#1E3B31] divide-y divide-slate-100 dark:divide-[#19332A] max-h-40 overflow-y-auto">
                    {(santriHafalanPeriode.length > 0 ? santriHafalanPeriode : santriHafalan.slice(0, 4)).map(
                      (h) => (
                        <div key={h.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-semibold text-[#0B3D2E] dark:text-emerald-200 truncate">
                              Juz {h.juz} · QS. {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                            </div>
                            <div className="text-[11px] text-[#597067] dark:text-slate-300">
                              {formatDateId(h.tanggal)} · {h.jenisSetoran} · {h.ustadzPenguji}
                            </div>
                          </div>
                          <StatusIndicator
                            label={h.predikat}
                            tone={
                              h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'
                            }
                          />
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            </DataPanel>

            {/* PILAR 4: KEDISIPLINAN, PELANGGARAN & PERIZINAN */}
            <DataPanel
              title="4. Kedisiplinan, Pelanggaran & Perizinan"
              subtitle="Poin tata tertib, catatan apresiasi/pelanggaran, dan riwayat izin gerbang."
              action={
                canRecordDisiplin ? (
                  <button
                    type="button"
                    onClick={() => setDspOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] hover:bg-[#155742] text-white text-[11px] font-semibold cursor-pointer"
                  >
                    <Plus className="w-3 h-3 text-[#D4AF37]" />
                    Catat Disiplin
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-teal-50 dark:bg-teal-950/50 border border-teal-200 text-teal-800 dark:text-teal-300 text-[11px] font-semibold">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Poin: {selectedSantri.poinKedisiplinan}
                  </span>
                )
              }
            >
              <div className="space-y-3">
                {canRecordDisiplin && dspOpen && (
                  <form
                    onSubmit={handleRecordDisiplin}
                    className="p-3.5 rounded-xl bg-[#F4F9F6] dark:bg-[#10261F] border border-emerald-200/80 dark:border-emerald-800/70 space-y-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={dspJenis}
                        onChange={(e) =>
                          setDspJenis(e.target.value as 'pelanggaran' | 'apresiasi')
                        }
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] font-medium"
                      >
                        <option value="pelanggaran">Pelanggaran (- Poin)</option>
                        <option value="apresiasi">Apresiasi (+ Poin)</option>
                      </select>
                      <input
                        type="text"
                        required
                        value={dspKategori}
                        onChange={(e) => setDspKategori(e.target.value)}
                        placeholder="Kategori catatan..."
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        required
                        placeholder="1–30"
                        value={dspPoin}
                        onChange={(e) => setDspPoin(e.target.value.replace(/[^0-9]/g, ''))}
                        className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        required
                        value={dspKeterangan}
                        onChange={(e) => setDspKeterangan(e.target.value)}
                        placeholder="Keterangan singkat kejadian atau prestasi..."
                        className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A]"
                      />
                      <button
                        type="submit"
                        disabled={savingDsp}
                        className="px-3.5 py-1.5 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] text-white text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        {savingDsp ? 'Menyimpan...' : 'Simpan Catatan'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/50 border border-emerald-200/70 dark:border-emerald-800/70">
                    <div className="text-[10px] font-medium text-emerald-800 dark:text-emerald-300">Poin Aktif</div>
                    <div className="font-mono text-lg font-bold text-emerald-950 dark:text-emerald-100 tabular-nums">
                      {selectedSantri.poinKedisiplinan}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60">
                    <div className="text-[10px] font-medium text-amber-800 dark:text-amber-300">Izin Periode</div>
                    <div className="font-mono text-lg font-bold text-amber-900 dark:text-amber-200 tabular-nums">
                      {santriPerizinan.length}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/50 border border-rose-200/70 dark:border-rose-800/60">
                    <div className="text-[10px] font-medium text-rose-800 dark:text-rose-300">Terlambat</div>
                    <div className="font-mono text-lg font-bold text-rose-900 dark:text-rose-200 tabular-nums">
                      {
                        santriPerizinan.filter((p) => p.status === 'kembali_terlambat').length
                      }
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 dark:border-[#1E3B31] divide-y divide-slate-100 dark:divide-[#19332A] max-h-48 overflow-y-auto">
                  {santriDisiplin.length === 0 && santriPerizinan.length === 0 ? (
                    <div className="p-3 text-xs text-[#597067] dark:text-slate-300 flex items-center gap-2">
                      <Award className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>
                        Tidak ada catatan pelanggaran maupun keterlambatan izin pada rentang {period} ini.
                      </span>
                    </div>
                  ) : (
                    <>
                      {santriDisiplin.map((d) => (
                        <div
                          key={d.id}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[#14241E] dark:text-slate-100 truncate">
                              {d.kategori}
                            </div>
                            <div className="text-[11px] text-[#597067] dark:text-slate-300 truncate">
                              {formatDateId(d.tanggal)} · {d.keterangan}
                            </div>
                          </div>
                          <span
                            className={`font-mono font-bold text-xs shrink-0 ${
                              d.poin >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {d.poin > 0 ? `+${d.poin}` : d.poin}
                          </span>
                        </div>
                      ))}
                      {santriPerizinan.map((p) => (
                        <div
                          key={p.id}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-slate-50/60 dark:bg-[#0A1914]"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <DoorOpen className="w-3.5 h-3.5 text-[#0B3D2E] dark:text-emerald-200 shrink-0" />
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0B3D2E] dark:text-emerald-200 truncate">
                                {p.jenisIzin} · {p.tujuan}
                              </div>
                              <div className="text-[11px] text-[#597067] dark:text-slate-300 truncate">
                                {formatDateId(p.tanggalPengajuan)} · Batas {p.batasKembali.slice(0, 10)}
                              </div>
                            </div>
                          </div>
                          <StatusIndicator
                            label={
                              p.status === 'kembali_terlambat'
                                ? `Terlambat ${p.keterlambatanMenit} mnt`
                                : p.status.replace(/_/g, ' ')
                            }
                            tone={
                              p.status === 'kembali_terlambat' || p.status === 'ditolak'
                                ? 'danger'
                                : p.status === 'kembali_tepat_waktu'
                                ? 'success'
                                : 'warning'
                            }
                          />
                        </div>
                      ))}
                    </>
                  )}
                </div>

                {securityRestrictionLabel && (
                  <div className="px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                    Verifikasi Gerbang &amp; Persetujuan Izin: {securityRestrictionLabel}
                  </div>
                )}

                {santriDisiplin.length === 0 && santriAbsensi.length === 0 && period === 'harian' && (
                  <p className="text-[11px] text-[#647D73] dark:text-slate-400 flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Tip: Pilih tab Mingguan (7 Hari) atau Bulanan (30 Hari) untuk meninjau akumulasi catatan historis.
                    </span>
                  </p>
                )}
              </div>
            </DataPanel>
          </div>
        </>
      ) : (
        <EmptyState
          title="Santri tidak ditemukan"
          description="Ubah kata kunci pencarian atau pilih filter Asrama/Kelas lain."
        />
      )}
    </div>
  );
}
