import React, { useEffect, useMemo, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  Award,
  BookOpen,
  Calendar,
  Check,
  Eye,
  FileText,
  Printer,
  Save,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { DataPanel, EmptyState, StatusIndicator } from '../ui/Primitives';
import type {
  AbsensiRecord,
  KelasRecord,
  MataPelajaranRecord,
  NilaiRecord,
  PerizinanRecord,
  RaporConfig,
  RaporSantriRecord,
  SantriRecord,
  SikapRapor,
  StaffRecord,
} from '../../shared/types';
import { hasMapelKelasScope, mapelBelongsToKelas } from '../../shared/relations';

interface RaporSantriModuleProps {
  santriList: SantriRecord[];
  kelasList: KelasRecord[];
  mataPelajaranList: MataPelajaranRecord[];
  nilai: NilaiRecord[];
  absensi: AbsensiRecord[];
  perizinan: PerizinanRecord[];
  raporList: RaporSantriRecord[];
  raporConfig: RaporConfig | null;
  staffList?: StaffRecord[];
  canEdit: boolean;
  initialSantriId?: string;
  onReload: () => Promise<void>;
}

const SIKAP_OPTIONS: SikapRapor[] = ['Sangat Baik (A)', 'Baik (B)', 'Kurang (C)'];

const DEFAULT_RAPOR_CONFIG: RaporConfig = {
  namaMadrasah: 'MADRASAH DINIYAH AL-HIKAM',
  subjudulKop: 'Pondok Pesantren Al-Hikam Kemayoran Bangkalan',
  alamatKop: 'Jl. Kemayoran, Bangkalan, Madura, Jawa Timur',
  tahunPelajaran: '2026/2027',
  semester: 'Ganjil',
  kotaTanggalTtd: 'Bangkalan',
  kepalaMadrasahNama: 'Kepala Madrasah Diniyah',
  kepalaMadrasahNip: '',
  diperbaruiOleh: 'Pengurus Akademik',
  diperbaruiPada: '',
};

function getCurrentJakartaQuarter(): {
  year: number;
  quarter: number;
  label: string;
  startDate: string;
  endDate: string;
  todayFormatted: string;
} {
  const now = new Date();
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(now);
  const [yStr, mStr] = ymd.split('-');
  const year = Number(yStr) || now.getFullYear();
  const month = Number(mStr) || now.getMonth() + 1;
  const quarter = Math.floor((month - 1) / 3) + 1;
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  const lastDay = new Date(year, endMonth, 0).getDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const roman = ['I', 'II', 'III', 'IV'][quarter - 1] ?? 'I';
  const todayFormatted = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);

  return {
    year,
    quarter,
    label: `Kuartal ${roman} (${monthNames[startMonth - 1]}–${monthNames[endMonth - 1]} ${year})`,
    startDate: `${year}-${pad(startMonth)}-01`,
    endDate: `${year}-${pad(endMonth)}-${pad(lastDay)}`,
    todayFormatted,
  };
}

function norm(val: string | undefined | null): string {
  return (val ?? '').trim().toLowerCase();
}

function isBelowKkm(value: number | null | undefined, kkm: number): boolean {
  return value !== null && value !== undefined && Number.isFinite(value) && value < kkm;
}

function computePredikatFromScore(score: number): string {
  if (score >= 90) return 'A';
  if (score >= 82) return 'B+';
  if (score >= 75) return 'B';
  if (score >= 68) return 'C+';
  return 'C';
}

function formatPredikatRaporDocument(
  nilaiAngka: number | null,
  rawPredikat?: string | null
): { label: 'Sangat Baik (A)' | 'Baik (B)' | 'Kurang (C)' | '—'; tone: 'a' | 'b' | 'c' | 'empty' } {
  if (nilaiAngka === null || !Number.isFinite(nilaiAngka)) {
    return { label: '—', tone: 'empty' };
  }
  if (nilaiAngka >= 85 || rawPredikat === 'A') {
    return { label: 'Sangat Baik (A)', tone: 'a' };
  }
  if (nilaiAngka >= 70 || rawPredikat === 'B+' || rawPredikat === 'B') {
    return { label: 'Baik (B)', tone: 'b' };
  }
  return { label: 'Kurang (C)', tone: 'c' };
}

function getSikapKeterangan(sikap: SikapRapor): string {
  if (sikap === 'Sangat Baik (A)') {
    return 'Menunjukkan adab, kedisiplinan, kesopanan, serta tanggung jawab yang sangat teladan dalam kegiatan madrasah dan keseharian pesantren.';
  }
  if (sikap === 'Baik (B)') {
    return 'Berperilaku sopan, menaati tata tertib pesantren dengan baik, serta menjaga hubungan harmonis dengan asatidz dan sesama santri.';
  }
  return 'Memerlukan pendampingan dan pembinaan lebih intensif terkait kedisiplinan, adab keseharian, serta ketertiban mengikuti kegiatan.';
}

function RaporRibbonHeader({
  icon: Icon,
  title,
  rightBadge,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  rightBadge?: string;
}) {
  return (
    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
      <div className="inline-flex items-center gap-2 rounded-full bg-[#1B4D3E] px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-white shadow-xs border border-[#C59B27]/60">
        <Icon className="h-3.5 w-3.5 text-[#E5C158] shrink-0" />
        <span>{title}</span>
      </div>
      {rightBadge && (
        <span className="text-[10px] font-semibold text-[#14452F]/80 bg-[#F3EFE2] border border-[#C59B27]/40 rounded-full px-2.5 py-0.5">
          {rightBadge}
        </span>
      )}
    </div>
  );
}

function resolveClassMapels(
  kelasObj: KelasRecord | undefined,
  santriJenjang: string,
  allMapels: MataPelajaranRecord[],
  classNilai: NilaiRecord[],
  fallbackKelasName?: string
): Array<{
  id: string;
  kode?: string;
  namaPelajaran: string;
  kategori: string;
  kkm: number;
}> {
  const activeMapels = allMapels.filter((m) => m.aktif !== false);
  const result: Array<{
    id: string;
    kode?: string;
    namaPelajaran: string;
    kategori: string;
    kkm: number;
  }> = [];
  const seenNames = new Set<string>();

  const pushUnique = (mp: {
    id: string;
    kode?: string;
    namaPelajaran: string;
    kategori: string;
    kkm: number;
  }) => {
    const key = norm(mp.namaPelajaran);
    if (!key || seenNames.has(key)) return;
    seenNames.add(key);
    result.push(mp);
  };

  const targetKelas: Pick<KelasRecord, 'id' | 'namaKelas'> | undefined =
    kelasObj ?? (fallbackKelasName?.trim() ? { id: '', namaKelas: fallbackKelasName.trim() } : undefined);

  if (kelasObj && Array.isArray(kelasObj.mapelIds) && kelasObj.mapelIds.length > 0) {
    for (const id of kelasObj.mapelIds) {
      const found = activeMapels.find((m) => m.id === id);
      if (found) {
        pushUnique({
          id: found.id,
          kode: found.kode,
          namaPelajaran: found.namaPelajaran,
          kategori: found.kategori === 'Kitab Kuning' ? 'Diniyah' : found.kategori,
          kkm: found.kkm ?? 75,
        });
      }
    }
  }

  const progKey = norm(kelasObj?.program || santriJenjang);
  const hasExplicitPicker = Boolean(
    kelasObj && Array.isArray(kelasObj.mapelIds) && kelasObj.mapelIds.length > 0
  );
  const matched = activeMapels.filter((m) => {
    if (targetKelas && mapelBelongsToKelas(m, targetKelas)) return true;
    if (!hasExplicitPicker && progKey && !hasMapelKelasScope(m) && norm(m.jenjangNama) === progKey) {
      return true;
    }
    return false;
  });

  for (const m of matched) {
    pushUnique({
      id: m.id,
      kode: m.kode,
      namaPelajaran: m.namaPelajaran,
      kategori: m.kategori === 'Kitab Kuning' ? 'Diniyah' : m.kategori,
      kkm: m.kkm ?? 75,
    });
  }

  if (result.length === 0) {
    const generalMapels = activeMapels.filter(
      (m) => !m.jenjangNama?.trim() && !hasMapelKelasScope(m)
    );
    const finalMaster = generalMapels.length > 0 ? generalMapels : activeMapels;
    for (const m of finalMaster) {
      pushUnique({
        id: m.id,
        kode: m.kode,
        namaPelajaran: m.namaPelajaran,
        kategori: m.kategori === 'Kitab Kuning' ? 'Diniyah' : m.kategori,
        kkm: m.kkm ?? 75,
      });
    }
  }

  for (const n of classNilai) {
    if (!n.mataPelajaran?.trim()) continue;
    pushUnique({
      id: `nil-mapel-${norm(n.mataPelajaran)}`,
      namaPelajaran: n.mataPelajaran.trim(),
      kategori: n.kategori === 'Kitab Kuning' ? 'Diniyah' : n.kategori || 'Diniyah',
      kkm: 75,
    });
  }

  return result;
}

export const RaporSantriModule: React.FC<RaporSantriModuleProps> = ({
  santriList,
  kelasList,
  mataPelajaranList,
  nilai,
  absensi,
  perizinan,
  raporList,
  raporConfig,
  staffList = [],
  canEdit,
  initialSantriId,
  onReload,
}) => {
  const cfg = raporConfig ?? DEFAULT_RAPOR_CONFIG;
  const quarterInfo = useMemo(() => getCurrentJakartaQuarter(), []);

  const activeSantri = useMemo(
    () => santriList.filter((s) => s.status === 'aktif' || s.status === 'cuti'),
    [santriList]
  );

  const [selectedKelasId, setSelectedKelasId] = useState<string>('');
  const [selectedSantriId, setSelectedSantriId] = useState<string>('');
  const [tahunPelajaran, setTahunPelajaran] = useState<string>(cfg.tahunPelajaran);
  const [semester, setSemester] = useState<string>(cfg.semester);

  const [sikap, setSikap] = useState<SikapRapor>('Baik (B)');
  const [catatanWaliKelas, setCatatanWaliKelas] = useState<string>('');
  const [waliKelasOverride, setWaliKelasOverride] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    setTahunPelajaran(cfg.tahunPelajaran);
    setSemester(cfg.semester);
  }, [cfg.tahunPelajaran, cfg.semester]);

  useEffect(() => {
    if (initialSantriId) {
      const target = activeSantri.find((s) => s.id === initialSantriId);
      if (target) {
        setSelectedKelasId(target.kelasId || '');
        setSelectedSantriId(target.id);
      }
    }
  }, [initialSantriId, activeSantri]);

  const studentsInSelectedKelas = useMemo(() => {
    if (!selectedKelasId) return activeSantri;
    const kelasObj = kelasList.find((k) => k.id === selectedKelasId);
    return activeSantri.filter(
      (s) =>
        s.kelasId === selectedKelasId ||
        (kelasObj && norm(s.namaKelas) === norm(kelasObj.namaKelas))
    );
  }, [activeSantri, kelasList, selectedKelasId]);

  useEffect(() => {
    if (studentsInSelectedKelas.length === 0) {
      setSelectedSantriId('');
      return;
    }
    if (!studentsInSelectedKelas.some((s) => s.id === selectedSantriId)) {
      setSelectedSantriId(studentsInSelectedKelas[0].id);
    }
  }, [studentsInSelectedKelas, selectedSantriId]);

  const selectedSantri = useMemo(
    () => activeSantri.find((s) => s.id === selectedSantriId) ?? null,
    [activeSantri, selectedSantriId]
  );

  const selectedSantriKelas = useMemo(() => {
    if (!selectedSantri) return undefined;
    return (
      kelasList.find((k) => k.id === selectedSantri.kelasId) ??
      kelasList.find((k) => norm(k.namaKelas) === norm(selectedSantri.namaKelas))
    );
  }, [selectedSantri, kelasList]);

  const classmates = useMemo(() => {
    if (!selectedSantri) return [];
    return activeSantri.filter((s) => {
      if (selectedSantriKelas) {
        return (
          s.kelasId === selectedSantriKelas.id ||
          norm(s.namaKelas) === norm(selectedSantriKelas.namaKelas)
        );
      }
      return (
        (selectedSantri.kelasId && s.kelasId === selectedSantri.kelasId) ||
        norm(s.namaKelas) === norm(selectedSantri.namaKelas)
      );
    });
  }, [activeSantri, selectedSantri, selectedSantriKelas]);

  const classNilaiList = useMemo(() => {
    const ids = new Set(classmates.map((c) => c.id));
    return nilai.filter((n) => ids.has(n.santriId));
  }, [classmates, nilai]);

  const resolvedMapels = useMemo(() => {
    if (!selectedSantri) return [];
    return resolveClassMapels(
      selectedSantriKelas,
      selectedSantri.jenjang,
      mataPelajaranList,
      classNilaiList,
      selectedSantri.namaKelas
    );
  }, [selectedSantri, selectedSantriKelas, mataPelajaranList, classNilaiList]);

  // Compute class ranking & averages across all classmates
  const classSummary = useMemo(() => {
    const rows = classmates.map((student) => {
      const studentNilai = nilai.filter((n) => n.santriId === student.id);
      const mapelScores = resolvedMapels.map((mp) => {
        const matched = studentNilai.find((n) => norm(n.mataPelajaran) === norm(mp.namaPelajaran));
        return {
          ...mp,
          nilaiRecord: matched ?? null,
          nilaiAngka: matched && Number.isFinite(matched.nilaiAkhir) ? matched.nilaiAkhir : null,
        };
      });
      const scored = mapelScores.filter((m) => m.nilaiAngka !== null);
      const jumlahNilai = scored.reduce((acc, m) => acc + (m.nilaiAngka ?? 0), 0);
      const rataRata =
        scored.length > 0 ? Math.round((jumlahNilai / scored.length) * 10) / 10 : null;
      const savedRapor = raporList.find(
        (r) =>
          r.santriId === student.id &&
          norm(r.tahunPelajaran) === norm(tahunPelajaran) &&
          norm(r.semester) === norm(semester)
      );
      return {
        santri: student,
        mapelScores,
        mapelDinilaiCount: scored.length,
        jumlahNilai,
        rataRata,
        savedRapor: savedRapor ?? null,
      };
    });

    const rankedEligible = [...rows]
      .filter((r) => r.rataRata !== null)
      .sort((a, b) => {
        const avgDiff = (b.rataRata ?? 0) - (a.rataRata ?? 0);
        if (avgDiff !== 0) return avgDiff;
        const sumDiff = b.jumlahNilai - a.jumlahNilai;
        if (sumDiff !== 0) return sumDiff;
        return a.santri.nama.localeCompare(b.santri.nama);
      });

    const rankBySantriId = new Map<string, number>();
    let currentRank = 0;
    let prevKey = '';
    rankedEligible.forEach((item, idx) => {
      const scoreKey = `${item.rataRata}|${item.jumlahNilai}`;
      if (scoreKey !== prevKey) {
        currentRank = idx + 1;
        prevKey = scoreKey;
      }
      rankBySantriId.set(item.santri.id, currentRank);
    });

    const classAvg =
      rankedEligible.length > 0
        ? Math.round(
            (rankedEligible.reduce((acc, r) => acc + (r.rataRata ?? 0), 0) /
              rankedEligible.length) *
              10
          ) / 10
        : null;

    const mapelAvgByKey: Record<string, number | null> = {};
    for (const mp of resolvedMapels) {
      const key = norm(mp.namaPelajaran);
      const scores = rows
        .map((r) => r.mapelScores.find((m) => norm(m.namaPelajaran) === key)?.nilaiAngka ?? null)
        .filter((val): val is number => val !== null && Number.isFinite(val));
      mapelAvgByKey[key] =
        scores.length > 0
          ? Math.round((scores.reduce((acc, val) => acc + val, 0) / scores.length) * 10) / 10
          : null;
    }

    return {
      rows: rows.map((r) => ({
        ...r,
        ranking: rankBySantriId.get(r.santri.id) ?? null,
      })),
      totalClassmates: rows.length,
      rankedCount: rankedEligible.length,
      classAverage: classAvg,
      mapelAvgByKey,
    };
  }, [classmates, nilai, resolvedMapels, raporList, tahunPelajaran, semester]);

  const currentStudentSummary = useMemo(
    () =>
      classSummary.rows.find((r) => r.santri.id === selectedSantri?.id) ?? null,
    [classSummary.rows, selectedSantri]
  );

  // Sync Sikap, Catatan Wali Kelas & Wali Kelas from saved Rapor / Class Master
  useEffect(() => {
    if (!selectedSantri) return;
    const saved = currentStudentSummary?.savedRapor;
    setSikap(saved?.sikap ?? 'Baik (B)');
    setCatatanWaliKelas(saved?.catatanWaliKelas ?? '');
    setWaliKelasOverride(
      saved?.waliKelasNama ||
        selectedSantriKelas?.waliKelas ||
        selectedSantriKelas?.ustadzNama ||
        ''
    );
    setSaveFeedback(null);
    setSaveError(null);
  }, [selectedSantri, currentStudentSummary?.savedRapor, selectedSantriKelas]);

  // Automatic current-quarter attendance & perizinan counts
  const quarterStats = useMemo(() => {
    if (!selectedSantri) {
      return {
        hadir: 0,
        sakit: 0,
        izinAbsensi: 0,
        alpa: 0,
        totalPerizinan: 0,
        izinTepatWaktu: 0,
        izinTerlambat: 0,
      };
    }

    const absQuarter = absensi.filter(
      (a) =>
        a.santriId === selectedSantri.id &&
        a.tanggal >= quarterInfo.startDate &&
        a.tanggal <= quarterInfo.endDate
    );

    let hadir = 0;
    let sakit = 0;
    let izinAbsensi = 0;
    let alpa = 0;
    for (const a of absQuarter) {
      if (a.status === 'hadir') hadir += 1;
      else if (a.status === 'sakit') sakit += 1;
      else if (a.status === 'izin') izinAbsensi += 1;
      else if (a.status === 'alpa') alpa += 1;
    }

    const izinQuarter = perizinan.filter((p) => {
      if (p.santriId !== selectedSantri.id || p.status === 'ditolak') return false;
      const tgl = (p.tanggalPengajuan || p.waktuKeluarRencana || '').slice(0, 10);
      if (!tgl) return false;
      return tgl >= quarterInfo.startDate && tgl <= quarterInfo.endDate;
    });

    const izinTepatWaktu = izinQuarter.filter((p) => p.status === 'kembali_tepat_waktu').length;
    const izinTerlambat = izinQuarter.filter(
      (p) => p.status === 'kembali_terlambat' || (p.keterlambatanMenit ?? 0) > 0
    ).length;

    return {
      hadir,
      sakit,
      izinAbsensi,
      alpa,
      totalPerizinan: izinQuarter.length,
      izinTepatWaktu,
      izinTerlambat,
    };
  }, [selectedSantri, absensi, perizinan, quarterInfo]);

  const effectiveWaliKelas =
    waliKelasOverride.trim() ||
    selectedSantriKelas?.waliKelas ||
    selectedSantriKelas?.ustadzNama ||
    '-';

  const handleSaveRapor = async (openPreviewAfter = false): Promise<boolean> => {
    if (!selectedSantri) return false;
    setSaving(true);
    setSaveError(null);
    setSaveFeedback(null);
    try {
      await apiRequest('/api/rapor', {
        method: 'POST',
        body: {
          santriId: selectedSantri.id,
          kelasId: selectedSantriKelas?.id || selectedSantri.kelasId,
          tahunPelajaran: tahunPelajaran.trim() || cfg.tahunPelajaran,
          semester: semester.trim() || cfg.semester,
          sikap,
          catatanWaliKelas: catatanWaliKelas.trim(),
          waliKelasNama: effectiveWaliKelas !== '-' ? effectiveWaliKelas : '',
        },
      });
      await onReload();
      setSaveFeedback(
        `Sikap (${sikap}) dan catatan wali kelas untuk ${selectedSantri.nama} berhasil disimpan.`
      );
      if (openPreviewAfter) {
        setPreviewOpen(true);
      }
      return true;
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Gagal menyimpan data rapor santri.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openPrintWindowFallback = (): boolean => {
    const sheetEl = document.getElementById('lembar-rapor');
    if (!sheetEl) return false;
    const styleTags = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((el) => el.outerHTML)
      .join('\n');
    const safeTitle = (selectedSantri?.nama || 'Santri').replace(/[<>]/g, '');
    const printWin = window.open('', '_blank', 'width=960,height=1100');
    if (!printWin) return false;
    printWin.document.open();
    printWin.document.write(`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <base href="${window.location.origin}/" />
  <title>Rapor Hasil Belajar Santri — ${safeTitle}</title>
  ${styleTags}
  <style>
    @page { size: A4 portrait; margin: 8mm 10mm; }
    html, body { background: #ffffff !important; margin: 0; padding: 12px; height: auto !important; overflow: visible !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    #lembar-rapor, .rapor-print-sheet, .rapor-print-sheet > div { position: static !important; height: auto !important; max-height: none !important; overflow: visible !important; box-shadow: none !important; }
    .rapor-overflow-table { overflow: visible !important; }
    .rapor-overflow-table table { min-width: 0 !important; width: 100% !important; }
    .rapor-print-grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
    .rapor-print-grid-3 { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
    .rapor-print-grid-4 { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }
    @media print { .no-print { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="no-print" style="display:flex;justify-content:flex-end;gap:8px;margin-bottom:12px;">
    <button type="button" onclick="window.print()" style="background:#14452F;color:#fff;border:none;border-radius:8px;padding:8px 14px;font-size:12px;font-weight:700;cursor:pointer;">Cetak / Simpan PDF</button>
    <button type="button" onclick="window.close()" style="background:#fff;color:#14241E;border:1px solid #cbd5e1;border-radius:8px;padding:8px 14px;font-size:12px;font-weight:600;cursor:pointer;">Tutup</button>
  </div>
  ${sheetEl.outerHTML}
  <script>
    (function () {
      var printed = false;
      function triggerPrint() {
        if (printed) return;
        printed = true;
        setTimeout(function () {
          window.focus();
          window.print();
        }, 250);
      }
      if (document.readyState === 'complete') {
        triggerPrint();
      } else {
        window.addEventListener('load', triggerPrint, { once: true });
        setTimeout(triggerPrint, 600);
      }
    })();
  </script>
</body>
</html>`);
    printWin.document.close();
    return true;
  };

  const handleCetakRapor = () => {
    if (!selectedSantri) return;
    setSaveError(null);
    if (!previewOpen) {
      flushSync(() => {
        setPreviewOpen(true);
      });
    }

    document.body.classList.add('printing-rapor');
    const cleanup = () => {
      document.body.classList.remove('printing-rapor');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);

    let beforePrintFired = false;
    const onBeforePrint = () => {
      beforePrintFired = true;
    };
    window.addEventListener('beforeprint', onBeforePrint, { once: true });

    const startTs = Date.now();
    let printFailed = false;
    try {
      window.print();
    } catch {
      printFailed = true;
    }
    const elapsed = Date.now() - startTs;
    window.removeEventListener('beforeprint', onBeforePrint);

    const isInsideIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

    if (printFailed || (isInsideIframe && !beforePrintFired && elapsed < 40)) {
      const opened = openPrintWindowFallback();
      if (opened) {
        cleanup();
      } else {
        setTimeout(cleanup, 4000);
      }
      return;
    }

    setTimeout(cleanup, 4000);
  };

  if (activeSantri.length === 0) {
    return (
      <DataPanel title="Rekap Nilai & Rapor Santri">
        <EmptyState
          title="Belum ada data santri aktif"
          description="Tambahkan santri aktif terlebih dahulu agar rekap nilai dan rapor dapat disusun."
        />
      </DataPanel>
    );
  }

  return (
    <div className="space-y-6">
      <datalist id="rapor-wali-kelas-datalist">
        {staffList.map((st) => (
          <option key={st.id} value={st.nama} />
        ))}
      </datalist>

      {/* FILTER & PEMILIHAN SANTRI */}
      <DataPanel
        title="Rekap Nilai Otomatis, Sikap & Cetak Rapor Santri"
        subtitle="Nilai tiap mapel ditarik otomatis dari input masing-masing ustadz sesuai mapel jenjang/kelas."
        action={
          selectedSantri && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#0B3D2E] dark:border-emerald-500/60 bg-white dark:bg-[#0A1914] px-3.5 py-2 text-xs font-bold text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer whitespace-nowrap shadow-xs"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Review Rapor</span>
              </button>
              <button
                type="button"
                onClick={() => handleCetakRapor()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] cursor-pointer whitespace-nowrap shadow-xs"
              >
                <Printer className="h-3.5 w-3.5 text-[#E3BA54]" />
                <span>Cetak Rapor</span>
              </button>
            </div>
          )
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-3">
            <label className="mb-1 block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300">
              Filter Kelas
            </label>
            <select
              value={selectedKelasId}
              onChange={(e) => setSelectedKelasId(e.target.value)}
              className="w-full rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-[#14241E] dark:text-slate-100"
            >
              <option value="">Semua Kelas ({activeSantri.length} Santri)</option>
              {kelasList.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.namaKelas}
                  {k.program ? ` (${k.program})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-4">
            <label className="mb-1 block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300">
              Pilih Santri *
            </label>
            <select
              value={selectedSantriId}
              onChange={(e) => setSelectedSantriId(e.target.value)}
              className="w-full rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200"
            >
              {studentsInSelectedKelas.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nama} — {s.namaKelas} ({s.nis})
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="mb-1 block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300">
              Tahun Pelajaran
            </label>
            <input
              type="text"
              value={tahunPelajaran}
              onChange={(e) => setTahunPelajaran(e.target.value)}
              className="w-full rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-[#14241E] dark:text-slate-100"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-[#4C635A] dark:text-slate-300">
              Semester
            </label>
            <input
              type="text"
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              className="w-full rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-[#14241E] dark:text-slate-100"
            />
          </div>
        </div>

        {selectedSantri && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-[#F6FAF7] dark:bg-[#0A1914] p-3">
              <div className="text-[11px] text-[#526B61] dark:text-slate-400">Jumlah Nilai</div>
              <div className="mt-1 font-display text-lg font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums">
                {currentStudentSummary && currentStudentSummary.mapelDinilaiCount > 0
                  ? currentStudentSummary.jumlahNilai
                  : '—'}
              </div>
              <div className="text-[10px] text-[#647D73] dark:text-slate-400">
                {currentStudentSummary?.mapelDinilaiCount ?? 0} dari {resolvedMapels.length} mapel dinilai
              </div>
            </div>
            <div className="rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-[#F6FAF7] dark:bg-[#0A1914] p-3">
              <div className="text-[11px] text-[#526B61] dark:text-slate-400">Rata-rata Santri</div>
              <div className="mt-1 font-display text-lg font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums">
                {currentStudentSummary?.rataRata ?? '—'}
              </div>
              <div className="text-[10px] text-[#647D73] dark:text-slate-400">
                {currentStudentSummary?.rataRata !== null && currentStudentSummary?.rataRata !== undefined
                  ? `Predikat ${computePredikatFromScore(currentStudentSummary.rataRata)}`
                  : 'Menunggu input nilai'}
              </div>
            </div>
            <div className="rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31] bg-[#F6FAF7] dark:bg-[#0A1914] p-3">
              <div className="text-[11px] text-[#526B61] dark:text-slate-400">Rata-rata Kelas</div>
              <div className="mt-1 font-display text-lg font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums">
                {classSummary.classAverage ?? '—'}
              </div>
              <div className="text-[10px] text-[#647D73] dark:text-slate-400">
                Kelas {selectedSantriKelas?.namaKelas || selectedSantri.namaKelas}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/50 bg-amber-50/70 dark:bg-amber-950/30 p-3">
              <div className="text-[11px] text-[#8F6510] dark:text-amber-300 flex items-center gap-1">
                <Award className="h-3.5 w-3.5" />
                Ranking / Peringkat
              </div>
              <div className="mt-1 font-display text-lg font-bold text-[#0B3D2E] dark:text-[#FCD34D] tabular-nums">
                {currentStudentSummary?.ranking
                  ? `#${currentStudentSummary.ranking}`
                  : '—'}
              </div>
              <div className="text-[10px] text-[#8F6510] dark:text-amber-200/80">
                Dari {classSummary.totalClassmates} santri di kelas
              </div>
            </div>
          </div>
        )}
      </DataPanel>

      {selectedSantri && (
        <>
          {/* IDENTITAS + TABEL NILAI PER MAPEL */}
          <DataPanel
            title={`Daftar Nilai Mata Pelajaran — ${selectedSantri.nama}`}
            subtitle={`Kelas: ${selectedSantriKelas?.namaKelas || selectedSantri.namaKelas} (${selectedSantriKelas?.program || selectedSantri.jenjang}) · Wali Kelas: ${effectiveWaliKelas} · Tahun Pelajaran: ${tahunPelajaran}`}
            noPadding
          >
            {resolvedMapels.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="Belum ada mapel acuan atau nilai untuk kelas ini"
                  description="Admin/Pengurus dapat mengatur daftar mapel per jenjang/kelas di Administrasi Data > Kitab & Mapel, atau ustadz dapat langsung menginput nilai di Input Nilai."
                />
              </div>
            ) : (
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[700px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                      <th className="py-3 px-4 w-12 whitespace-nowrap">No</th>
                      <th className="py-3 px-4 max-w-[220px] whitespace-nowrap">Mata Pelajaran / Kitab</th>
                      <th className="py-3 px-4 text-center whitespace-nowrap">KKM</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Nilai Angka</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Nilai Rata-rata</th>
                      <th className="py-3 px-4 text-center whitespace-nowrap">Predikat</th>
                      <th className="py-3 px-4 whitespace-nowrap">Pengampu &amp; Catatan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                    {(currentStudentSummary?.mapelScores ?? []).map((row, idx) => {
                      const mapelAvg = classSummary.mapelAvgByKey[norm(row.namaPelajaran)];
                      return (
                        <tr key={row.id} className="hover:bg-[#F7FBF8] dark:hover:bg-[#10261F]">
                          <td className="py-3 px-4 font-mono text-[#647D73] dark:text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="py-3 px-4 max-w-[220px] font-semibold text-[#0B3D2E] dark:text-emerald-200">
                            {row.namaPelajaran}
                          </td>
                          <td className="py-3 px-4 text-center font-mono tabular-nums text-[#647D73] dark:text-slate-400">
                            {row.kkm}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono font-bold tabular-nums ${
                              isBelowKkm(row.nilaiAngka, row.kkm)
                                ? 'text-red-500 dark:text-red-400'
                                : 'text-[#0B3D2E] dark:text-emerald-200'
                            }`}
                          >
                            {row.nilaiAngka !== null ? row.nilaiAngka : '—'}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums ${
                              isBelowKkm(mapelAvg, row.kkm)
                                ? 'text-red-500 dark:text-red-400 font-semibold'
                                : 'text-[#4C635A] dark:text-slate-300'
                            }`}
                          >
                            {mapelAvg !== null && mapelAvg !== undefined ? mapelAvg : '—'}
                          </td>
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            {row.nilaiRecord ? (
                              <StatusIndicator
                                label={formatPredikatRaporDocument(row.nilaiAngka, row.nilaiRecord.predikat).label}
                                tone={row.nilaiRecord.nilaiAkhir >= row.kkm ? 'success' : 'warning'}
                              />
                            ) : (
                              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                Belum dinilai
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-[11px] text-[#4C635A] dark:text-slate-300">
                            {row.nilaiRecord ? (
                              <div>
                                <span className="font-medium text-[#14241E] dark:text-slate-200">
                                  {row.nilaiRecord.ustadzNama}
                                </span>
                                {row.nilaiRecord.catatan && ` — ${row.nilaiRecord.catatan}`}
                              </div>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500 italic">
                                Menunggu input ustadz pengampu
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-[#D3E2DA] dark:border-[#1E3B31] bg-[#F3F8F5] dark:bg-[#0A1914] font-bold text-[#0B3D2E] dark:text-emerald-200">
                      <td colSpan={3} className="py-3 px-4 text-right">
                        Jumlah Nilai / Rata-rata Santri / Rata-rata Kelas
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {currentStudentSummary && currentStudentSummary.mapelDinilaiCount > 0
                          ? currentStudentSummary.jumlahNilai
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {currentStudentSummary?.rataRata ?? '—'}
                      </td>
                      <td colSpan={2} className="py-3 px-4 text-[11px]">
                        Rata-rata Kelas: <span className="font-mono">{classSummary.classAverage ?? '—'}</span>
                        {' · '}
                        Peringkat:{' '}
                        <span className="font-mono">
                          {currentStudentSummary?.ranking
                            ? `${currentStudentSummary.ranking} / ${classSummary.totalClassmates}`
                            : '—'}
                        </span>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </DataPanel>

          {/* SIKAP, CATATAN WALI KELAS & REKAP KEHADIRAN OTOMATIS */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Tarik Absensi & Perizinan Otomatis */}
            <div className="lg:col-span-5">
              <DataPanel
                title="Rekap Kehadiran & Absensi"
                subtitle="Ditarik otomatis dari data kehadiran dan perizinan santri."
              >
                <div className="space-y-3">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                          <th className="py-2 px-2">Komponen</th>
                          <th className="py-2 px-2 text-right">Jumlah</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                        <tr>
                          <td className="py-2 px-2">Kehadiran KBM / Halaqah (Hadir)</td>
                          <td className="py-2 px-2 text-right font-mono font-bold text-emerald-700 dark:text-emerald-300">
                            {quarterStats.hadir}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 px-2">Sakit (Absensi)</td>
                          <td className="py-2 px-2 text-right font-mono font-bold">
                            {quarterStats.sakit}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 px-2">Izin (Absensi)</td>
                          <td className="py-2 px-2 text-right font-mono font-bold">
                            {quarterStats.izinAbsensi}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 px-2">Tanpa Keterangan / Alpa</td>
                          <td className="py-2 px-2 text-right font-mono font-bold text-rose-700 dark:text-rose-300">
                            {quarterStats.alpa}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 px-2 font-semibold text-[#0B3D2E] dark:text-emerald-200">
                            Perizinan Keluar / Pulang (Gerbang)
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-bold text-[#0B3D2E] dark:text-emerald-200">
                            {quarterStats.totalPerizinan}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 px-2 text-[11px] text-[#647D73] dark:text-slate-400">
                            Izin Tepat Waktu / Terlambat
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-[11px]">
                            {quarterStats.izinTepatWaktu} / {quarterStats.izinTerlambat}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </DataPanel>
            </div>

            {/* Pengisian Sikap, Wali Kelas & Catatan Wali Kelas */}
            <div className="lg:col-span-7">
              <DataPanel
                title="Penilaian Sikap & Catatan Wali Kelas"
                subtitle="Tersimpan pada rapor santri dan tampil otomatis saat Review & Cetak Rapor."
              >
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#14241E] dark:text-slate-200">
                        Predikat Sikap *
                      </label>
                      <select
                        value={sikap}
                        disabled={!canEdit}
                        onChange={(e) => setSikap(e.target.value as SikapRapor)}
                        className="w-full rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs font-semibold text-[#0B3D2E] dark:text-emerald-200"
                      >
                        {SIKAP_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-[#14241E] dark:text-slate-200">
                        <UserCheck className="h-3.5 w-3.5 text-[#0B3D2E] dark:text-emerald-300" />
                        Nama Wali Kelas (Otomatis dari Kelas)
                      </label>
                      <input
                        type="text"
                        list="rapor-wali-kelas-datalist"
                        disabled={!canEdit}
                        value={waliKelasOverride}
                        onChange={(e) => setWaliKelasOverride(e.target.value)}
                        placeholder={
                          selectedSantriKelas?.waliKelas || 'Isi / sesuaikan nama Wali Kelas'
                        }
                        className="w-full rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-[#14241E] dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#14241E] dark:text-slate-200">
                      Catatan Wali Kelas
                    </label>
                    <textarea
                      rows={3}
                      disabled={!canEdit}
                      value={catatanWaliKelas}
                      onChange={(e) => setCatatanWaliKelas(e.target.value)}
                      placeholder="Tuliskan apresiasi perkembangan belajar, akhlak, kehadiran, atau motivasi untuk santri..."
                      className="w-full rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-[#14241E] dark:text-slate-100"
                    />
                  </div>

                  {saveError && (
                    <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                      {saveError}
                    </div>
                  )}
                  {saveFeedback && (
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-200">
                      {saveFeedback}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {canEdit && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveRapor(false)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#0B3D2E] dark:border-emerald-500/60 bg-white dark:bg-[#0A1914] px-4 py-2 text-xs font-bold text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] disabled:opacity-60 cursor-pointer"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>{saving ? 'Menyimpan...' : 'Simpan Sikap & Catatan'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        if (canEdit) {
                          void handleSaveRapor(true);
                        } else {
                          setPreviewOpen(true);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#C59B27]/70 bg-[#FDF8E8] dark:bg-[#10261F] px-4 py-2 text-xs font-bold text-[#8F6510] dark:text-[#E8C55A] hover:bg-[#F8EED0] dark:hover:bg-[#16362B] disabled:opacity-60 cursor-pointer"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>{canEdit ? 'Simpan & Review Rapor' : 'Review Rapor'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCetakRapor()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] cursor-pointer"
                    >
                      <Printer className="h-3.5 w-3.5 text-[#E3BA54]" />
                      <span>Cetak Rapor</span>
                    </button>
                  </div>
                </div>
              </DataPanel>
            </div>
          </div>

          {/* REKAP PERINGKAT & NILAI SATU KELAS */}
          <DataPanel
            title={`Rekap Nilai & Peringkat Kelas ${selectedSantriKelas?.namaKelas || selectedSantri.namaKelas}`}
            subtitle="Klik salah satu baris santri untuk langsung memeriksa atau mencetak rapornya."
            noPadding
          >
            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-[700px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E3EAE6] dark:border-[#1E3B31] bg-[#F9FBFA] dark:bg-[#0A1914] text-[11px] font-semibold text-[#526B61] dark:text-slate-300">
                    <th className="py-3 px-4 whitespace-nowrap">Peringkat</th>
                    <th className="py-3 px-4 whitespace-nowrap">Nama Santri</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Mapel Dinilai</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jumlah Nilai</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Rata-rata</th>
                    <th className="py-3 px-4 whitespace-nowrap">Sikap</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF1EE] dark:divide-[#19332A]">
                  {classSummary.rows.map((row) => {
                    const isActive = row.santri.id === selectedSantri.id;
                    return (
                      <tr
                        key={row.santri.id}
                        className={
                          isActive
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                            : 'hover:bg-[#F7FBF8] dark:hover:bg-[#10261F]'
                        }
                      >
                        <td className="py-3 px-4 font-mono font-bold text-[#9A721A] dark:text-[#E8C55A] whitespace-nowrap">
                          {row.ranking ? `#${row.ranking}` : '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-semibold text-[#0B3D2E] dark:text-emerald-200">
                            {row.santri.nama}
                          </div>
                          <div className="text-[11px] text-[#647D73] dark:text-slate-400">
                            NIS {row.santri.nis}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {row.mapelDinilaiCount}/{resolvedMapels.length}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                          {row.mapelDinilaiCount > 0 ? row.jumlahNilai : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-[#0B3D2E] dark:text-emerald-200 tabular-nums">
                          {row.rataRata ?? '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {row.savedRapor ? (
                            <StatusIndicator
                              label={row.savedRapor.sikap}
                              tone={
                                row.savedRapor.sikap === 'Kurang (C)' ? 'warning' : 'success'
                              }
                            />
                          ) : (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500">
                              Belum diatur
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSantriId(row.santri.id);
                              setPreviewOpen(true);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23] cursor-pointer"
                          >
                            <Eye className="h-3 w-3" /> Review Rapor
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </DataPanel>
        </>
      )}

      {/* ===================================================================== */}
      {/* MODAL REVIEW (PRATINJAU) & CETAK RAPOR                               */}
      {/* ===================================================================== */}
      {previewOpen &&
        selectedSantri &&
        createPortal(
          <div className="rapor-print-portal fixed inset-0 z-50 overflow-y-auto bg-slate-950/75 backdrop-blur-xs p-2.5 sm:p-6">
            <div className="mx-auto max-w-4xl space-y-3">
              {/* Bar Kontrol Layar (disembunyikan saat @media print) */}
              <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] px-4 py-3 shadow-lg">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0B3D2E] dark:text-emerald-200">
                  <BookOpen className="h-4 w-4 text-[#D4AF37]" />
                  <span>Review Rapor — {selectedSantri.nama}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(false)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132B23] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Kembali / Tutup Review</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCetakRapor()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#14452F] px-4 py-2 text-xs font-bold text-white hover:bg-[#0f3624] cursor-pointer shadow-xs"
                  >
                    <Printer className="h-3.5 w-3.5 text-[#E5C158]" />
                    <span>Cetak Rapor</span>
                  </button>
                </div>
              </div>

              {/* Lembar Rapor Resmi (Putih-Krem + Bingkai Ganda Hijau Tua & Emas) */}
              <div
                id="lembar-rapor"
                className="rapor-print-sheet relative overflow-hidden rounded-xl border-[3px] border-[#14452F] bg-[#FAF9F4] p-1.5 sm:p-2 text-[#1A2B23] shadow-2xl"
              >
                <div className="relative overflow-hidden rounded-lg border-[1.5px] border-[#C59B27] bg-gradient-to-b from-[#FFFFFF] via-[#FAF9F4] to-[#F7F4EA] px-4 py-5 sm:px-8 sm:py-7 space-y-5">
                  {/* Ornamen Sudut Geometris Islami Halus */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 64 64"
                    className="pointer-events-none absolute top-1.5 left-1.5 h-10 w-10 sm:h-12 sm:w-12 text-[#C59B27]/55"
                    fill="none"
                  >
                    <path d="M2 2H46M2 2V46" stroke="#14452F" strokeWidth="1.6" strokeOpacity="0.45" />
                    <path d="M8 8H34L22 20L8 34V8Z" stroke="currentColor" strokeWidth="1.2" />
                    <circle cx="14" cy="14" r="2.2" fill="currentColor" />
                  </svg>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 64 64"
                    className="pointer-events-none absolute top-1.5 right-1.5 h-10 w-10 sm:h-12 sm:w-12 text-[#C59B27]/55 -scale-x-100"
                    fill="none"
                  >
                    <path d="M2 2H46M2 2V46" stroke="#14452F" strokeWidth="1.6" strokeOpacity="0.45" />
                    <path d="M8 8H34L22 20L8 34V8Z" stroke="currentColor" strokeWidth="1.2" />
                    <circle cx="14" cy="14" r="2.2" fill="currentColor" />
                  </svg>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 64 64"
                    className="pointer-events-none absolute bottom-1.5 left-1.5 h-10 w-10 sm:h-12 sm:w-12 text-[#C59B27]/55 -scale-y-100"
                    fill="none"
                  >
                    <path d="M2 2H46M2 2V46" stroke="#14452F" strokeWidth="1.6" strokeOpacity="0.45" />
                    <path d="M8 8H34L22 20L8 34V8Z" stroke="currentColor" strokeWidth="1.2" />
                    <circle cx="14" cy="14" r="2.2" fill="currentColor" />
                  </svg>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 64 64"
                    className="pointer-events-none absolute bottom-1.5 right-1.5 h-10 w-10 sm:h-12 sm:w-12 text-[#C59B27]/55 scale-[-1]"
                    fill="none"
                  >
                    <path d="M2 2H46M2 2V46" stroke="#14452F" strokeWidth="1.6" strokeOpacity="0.45" />
                    <path d="M8 8H34L22 20L8 34V8Z" stroke="currentColor" strokeWidth="1.2" />
                    <circle cx="14" cy="14" r="2.2" fill="currentColor" />
                  </svg>

                  {/* Siluet Kubah / Masjid Tipis Transparan di Bagian Bawah Lembar */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 800 180"
                    preserveAspectRatio="xMidYMax slice"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-36 sm:h-44 w-full text-[#14452F]/[0.045]"
                    fill="currentColor"
                  >
                    <path d="M0 180V148H65V115L80 95L95 115V148H145V120C145 92 175 72 205 62C205 56 208 50 212 46C216 50 219 56 219 62C249 72 279 92 279 120V148H315V98C315 58 355 32 396 18L400 8L404 18C445 32 485 58 485 98V148H521V120C521 92 551 72 581 62C581 56 584 50 588 46C592 50 595 56 595 62C625 72 655 92 655 120V148H705V115L720 95L735 115V148H800V180H0Z" />
                  </svg>

                  <div className="relative z-10 space-y-5">
                    {/* KOP RESMI MADRASAH + LOGO */}
                    <div className="pb-3.5 border-b-[3px] border-[#14452F] relative">
                      <div className="flex flex-col sm:flex-row items-center gap-3 sm:gap-5">
                        <div className="h-16 w-16 sm:h-20 sm:w-20 shrink-0 rounded-full border-2 border-[#C59B27]/80 bg-[#FFFFFF] p-1.5 flex items-center justify-center shadow-xs">
                          <img
                            src="/logo-alhikam.png"
                            alt="Logo Pondok Pesantren Al-Hikam"
                            className="h-full w-full object-contain"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        </div>
                        <div className="flex-1 text-center">
                          <div className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.14em] text-[#14452F]">
                            YAYASAN PONDOK PESANTREN AL-HIKAM KEMAYORAN
                          </div>
                          <h2 className="mt-0.5 font-display text-base sm:text-xl font-extrabold uppercase tracking-wide text-[#B08318]">
                            MADRASAH DINIYAH AL-HIKAM KEMAYORAN
                          </h2>
                          <div className="mt-1 text-[11px] font-medium text-[#33463D]">
                            Jl. Teuku Umar IV/47 Kemayoran Bangkalan. PO Box: 69116
                          </div>
                          <div className="text-[10.5px] text-[#4C635A]">
                            Hp: 081213409195 / 08123244697 | E-mail: pp.alhikamkemayoran@gmail.com
                          </div>
                        </div>
                      </div>
                      {/* Garis pemisah emas di bawah garis hijau tua */}
                      <div className="mt-3 h-[2px] w-full bg-gradient-to-r from-[#C59B27]/30 via-[#C59B27] to-[#C59B27]/30" />
                    </div>

                    {/* JUDUL RAPOR RATA TENGAH */}
                    <div className="text-center space-y-0.5">
                      <h3 className="font-display text-sm sm:text-base font-extrabold uppercase tracking-[0.12em] text-[#14452F]">
                        RAPOR HASIL BELAJAR SANTRI
                      </h3>
                      <div className="text-xs font-bold uppercase tracking-wide text-[#9A721A]">
                        MADRASAH DINIYAH AL-HIKAM KEMAYORAN — KELAS{' '}
                        {(selectedSantriKelas?.namaKelas || selectedSantri.namaKelas || '-').toUpperCase()}
                        {(selectedSantriKelas?.program || selectedSantri.jenjang)
                          ? ` (${(selectedSantriKelas?.program || selectedSantri.jenjang).toUpperCase()})`
                          : ''}
                      </div>
                      <div className="text-[11px] font-medium text-[#4C635A]">
                        Semester {semester} · Tahun Pelajaran {tahunPelajaran}
                      </div>
                    </div>

                    {/* SEKSI 1: IDENTITAS SANTRI */}
                    <section className="rapor-avoid-break">
                      <RaporRibbonHeader icon={UserCheck} title="Identitas Santri" />
                      <div className="rounded-xl border border-[#14452F]/25 bg-white/85 px-4 py-3 text-xs shadow-2xs">
                        <div className="rapor-print-grid-2 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2">
                          <div className="space-y-1.5">
                            <div className="flex items-baseline justify-between gap-3 border-b border-dashed border-[#14452F]/15 pb-1">
                              <span className="text-[#526B61]">Nama Santri</span>
                              <span className="font-bold text-[#14452F] text-right">
                                {selectedSantri.nama}
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-3 border-b border-dashed border-[#14452F]/15 pb-1">
                              <span className="text-[#526B61]">NIS / NISN</span>
                              <span className="font-mono font-semibold text-[#1A2B23] text-right">
                                {selectedSantri.nis || '-'}
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#526B61]">Kelas</span>
                              <span className="font-bold text-[#14452F] text-right">
                                {selectedSantriKelas?.namaKelas || selectedSantri.namaKelas || '-'}
                              </span>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-baseline justify-between gap-3 border-b border-dashed border-[#14452F]/15 pb-1">
                              <span className="text-[#526B61]">Tahun Ajaran</span>
                              <span className="font-bold text-[#1A2B23] text-right">
                                {tahunPelajaran}
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-3 border-b border-dashed border-[#14452F]/15 pb-1">
                              <span className="text-[#526B61]">Wali Kelas</span>
                              <span className="font-bold text-[#14452F] text-right">
                                {effectiveWaliKelas}
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[#526B61]">Asal Sekolah / Jenjang</span>
                              <span className="font-semibold text-[#1A2B23] text-right">
                                {selectedSantriKelas?.program || selectedSantri.jenjang || '-'}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </section>

                    {/* SEKSI 2: NILAI AKADEMIK & KITAB + RINGKASAN 4 KOLOM */}
                    <section>
                      <RaporRibbonHeader
                        icon={BookOpen}
                        title="Nilai Akademik & Kitab"
                        rightBadge={`${currentStudentSummary?.mapelDinilaiCount ?? 0} dari ${resolvedMapels.length} Mapel Dinilai`}
                      />
                      <div className="overflow-hidden rounded-xl border border-[#14452F]/35 bg-white/95 shadow-2xs">
                        <div className="rapor-overflow-table w-full overflow-x-auto">
                          <table className="w-full min-w-[560px] border-collapse text-xs">
                            <thead>
                              <tr className="bg-[#1B4D3E] text-white text-[10.5px] uppercase tracking-wider">
                                <th className="border-b border-r border-[#C59B27]/40 px-2.5 py-2.5 text-center w-10">
                                  No
                                </th>
                                <th className="border-b border-r border-[#C59B27]/40 px-3 py-2.5 text-left w-[30%] max-w-[190px]">
                                  Mata Pelajaran / Kitab
                                </th>
                                <th className="border-b border-r border-[#C59B27]/40 px-2.5 py-2.5 text-center w-14">
                                  KKM
                                </th>
                                <th className="border-b border-r border-[#C59B27]/40 px-2.5 py-2.5 text-center w-24">
                                  Nilai Angka
                                </th>
                                <th className="border-b border-r border-[#C59B27]/40 px-2.5 py-2.5 text-center w-24">
                                  Nilai Rata-rata
                                </th>
                                <th className="border-b border-[#C59B27]/40 px-3 py-2.5 text-center w-36">
                                  Predikat
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {(currentStudentSummary?.mapelScores ?? []).map((row, idx) => {
                                const predikatDoc = formatPredikatRaporDocument(
                                  row.nilaiAngka,
                                  row.nilaiRecord?.predikat
                                );
                                const mapelAvg = classSummary.mapelAvgByKey[norm(row.namaPelajaran)];
                                return (
                                  <tr
                                    key={row.id}
                                    className="odd:bg-white even:bg-[#FAF7EE] border-b border-[#E6DFC8]"
                                  >
                                    <td className="border-r border-[#E6DFC8] px-2.5 py-2 text-center font-mono text-[#526B61]">
                                      {idx + 1}
                                    </td>
                                    <td className="border-r border-[#E6DFC8] px-3 py-2 font-semibold text-[#14241E] max-w-[190px]">
                                      {row.namaPelajaran}
                                    </td>
                                    <td className="border-r border-[#E6DFC8] px-2.5 py-2 text-center font-mono text-[#526B61] tabular-nums">
                                      {row.kkm}
                                    </td>
                                    <td
                                      className={`border-r border-[#E6DFC8] px-2.5 py-2 text-center font-mono text-sm font-bold tabular-nums ${
                                        isBelowKkm(row.nilaiAngka, row.kkm)
                                          ? 'text-red-500 print:text-red-600'
                                          : 'text-[#14452F]'
                                      }`}
                                    >
                                      {row.nilaiAngka !== null ? row.nilaiAngka : '—'}
                                    </td>
                                    <td
                                      className={`border-r border-[#E6DFC8] px-2.5 py-2 text-center font-mono font-semibold tabular-nums ${
                                        isBelowKkm(mapelAvg, row.kkm)
                                          ? 'text-red-500 print:text-red-600'
                                          : 'text-[#33463D]'
                                      }`}
                                    >
                                      {mapelAvg !== null && mapelAvg !== undefined ? mapelAvg : '—'}
                                    </td>
                                    <td className="px-3 py-2 text-center">
                                      {predikatDoc.tone === 'empty' ? (
                                        <span className="text-[11px] italic text-slate-400">
                                          Belum dinilai
                                        </span>
                                      ) : (
                                        <span
                                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold border whitespace-nowrap ${
                                            predikatDoc.tone === 'a'
                                              ? 'bg-emerald-50 text-[#14452F] border-emerald-300'
                                              : predikatDoc.tone === 'b'
                                              ? 'bg-[#FDF8E8] text-[#8F6510] border-[#C59B27]/50'
                                              : 'bg-rose-50 text-rose-800 border-rose-200'
                                          }`}
                                        >
                                          {predikatDoc.label}
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                              {(currentStudentSummary?.mapelScores ?? []).length === 0 && (
                                <tr>
                                  <td
                                    colSpan={6}
                                    className="px-4 py-5 text-center text-slate-500"
                                  >
                                    Belum ada daftar mata pelajaran atau nilai untuk kelas ini.
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>

                        {/* Baris Ringkasan 4 Kolom Sejajar (Menyatu dalam Bingkai Kartu Nilai) */}
                        <div className="rapor-print-grid-4 grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#C59B27]/40 border-t-2 border-[#14452F] bg-gradient-to-r from-[#F5F2E6] via-[#FAF7EE] to-[#F5F2E6]">
                          <div className="flex flex-col items-center justify-center px-3 py-3 text-center">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-[#526B61] leading-tight">
                              Jumlah Nilai
                            </div>
                            <div className="mt-1 font-mono text-sm sm:text-base font-extrabold text-[#14452F] tabular-nums">
                              {currentStudentSummary && currentStudentSummary.mapelDinilaiCount > 0
                                ? currentStudentSummary.jumlahNilai
                                : '—'}
                            </div>
                          </div>
                          <div className="flex flex-col items-center justify-center px-3 py-3 text-center">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-[#526B61] leading-tight">
                              Rata-rata Santri
                            </div>
                            <div className="mt-1 font-mono text-sm sm:text-base font-extrabold text-[#14452F] tabular-nums">
                              {currentStudentSummary?.rataRata ?? '—'}
                            </div>
                          </div>
                          <div className="flex flex-col items-center justify-center px-3 py-3 text-center">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-[#526B61] leading-tight">
                              Rata-rata Kelas
                            </div>
                            <div className="mt-1 font-mono text-sm sm:text-base font-extrabold text-[#14452F] tabular-nums">
                              {classSummary.classAverage ?? '—'}
                            </div>
                          </div>
                          <div className="flex flex-col items-center justify-center px-3 py-3 text-center bg-[#FDF7E2]">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-[#9A721A] leading-tight">
                              Peringkat (Ranking)
                            </div>
                            <div className="mt-1 font-display text-xs sm:text-sm font-extrabold text-[#14452F]">
                              {currentStudentSummary?.ranking
                                ? `${currentStudentSummary.ranking} dari ${classSummary.totalClassmates} Santri`
                                : classSummary.rankedCount < classSummary.totalClassmates
                                ? 'Nilai kelas belum lengkap'
                                : 'Belum diperingkatkan'}
                            </div>
                          </div>
                        </div>
                      </div>
                    </section>

                    {/* SEKSI 3 & 4: DUA PANEL BERDAMPINGAN SIMETRIS (SIKAP & REKAP KEHADIRAN) */}
                    {(() => {
                      const totalAbsensiPeriod =
                        quarterStats.hadir +
                        quarterStats.sakit +
                        quarterStats.izinAbsensi +
                        quarterStats.alpa;
                      const kehadiranPersen =
                        totalAbsensiPeriod > 0
                          ? Math.round((quarterStats.hadir / totalAbsensiPeriod) * 1000) / 10
                          : null;

                      return (
                        <section className="rapor-avoid-break rapor-print-grid-2 grid grid-cols-1 md:grid-cols-2 items-stretch gap-4 text-xs">
                          {/* Panel Kiri: Perkembangan Karakter & Sikap */}
                          <div className="flex flex-col h-full">
                            <RaporRibbonHeader
                              icon={Award}
                              title="Perkembangan Karakter & Sikap"
                            />
                            <div className="flex-1 rounded-xl border border-[#14452F]/25 bg-white/90 p-3.5 flex flex-col justify-between gap-2.5">
                              <div className="flex items-center justify-between gap-2 border-b border-dashed border-[#14452F]/20 pb-2">
                                <span className="font-semibold text-[#526B61]">Sikap &amp; Akhlak</span>
                                <span
                                  className={`rounded-full px-3 py-0.5 text-[11px] font-extrabold border ${
                                    sikap === 'Sangat Baik (A)'
                                      ? 'bg-emerald-50 text-[#14452F] border-emerald-300'
                                      : sikap === 'Baik (B)'
                                      ? 'bg-[#FDF8E8] text-[#8F6510] border-[#C59B27]/60'
                                      : 'bg-rose-50 text-rose-800 border-rose-200'
                                  }`}
                                >
                                  {sikap}
                                </span>
                              </div>
                              <div className="flex-1 flex flex-col justify-center">
                                <div className="text-[11px] font-bold text-[#14452F] mb-1">
                                  Keterangan:
                                </div>
                                <p className="text-[11px] leading-relaxed text-[#33463D]">
                                  {getSikapKeterangan(sikap)}
                                </p>
                              </div>
                            </div>
                          </div>

                          {/* Panel Kanan: Rekap Kehadiran & Absensi */}
                          <div className="flex flex-col h-full">
                            <RaporRibbonHeader
                              icon={Calendar}
                              title="Rekap Kehadiran & Absensi"
                            />
                            <div className="flex-1 overflow-hidden rounded-xl border border-[#14452F]/25 bg-white/90 flex flex-col justify-center">
                              <div className="rapor-overflow-table w-full overflow-x-auto">
                                <table className="w-full min-w-[260px] text-xs border-collapse">
                                  <tbody className="divide-y divide-[#E6DFC8]">
                                    <tr className="bg-[#FAF7EE]">
                                      <td className="px-3.5 py-2 font-semibold text-[#14452F]">
                                        Kehadiran (%)
                                      </td>
                                      <td className="px-3.5 py-2 text-right font-mono font-extrabold text-[#14452F] tabular-nums">
                                        {kehadiranPersen !== null
                                          ? `${kehadiranPersen}% (${quarterStats.hadir}/${totalAbsensiPeriod})`
                                          : '0%'}
                                      </td>
                                    </tr>
                                    <tr>
                                      <td className="px-3.5 py-2 text-[#33463D]">Sakit</td>
                                      <td className="px-3.5 py-2 text-right font-mono font-bold text-[#1A2B23] tabular-nums">
                                        {quarterStats.sakit} hari
                                      </td>
                                    </tr>
                                    <tr className="bg-[#FAF7EE]/60">
                                      <td className="px-3.5 py-2 text-[#33463D]">
                                        Izin
                                        {quarterStats.totalPerizinan > 0 && (
                                          <span className="ml-1 text-[10px] text-[#597067]">
                                            (Gerbang: {quarterStats.totalPerizinan})
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-3.5 py-2 text-right font-mono font-bold text-[#1A2B23] tabular-nums">
                                        {quarterStats.izinAbsensi} hari
                                      </td>
                                    </tr>
                                    <tr>
                                      <td className="px-3.5 py-2 text-[#33463D]">
                                        Tanpa Keterangan (Alpha)
                                      </td>
                                      <td className="px-3.5 py-2 text-right font-mono font-bold text-rose-700 tabular-nums">
                                        {quarterStats.alpa} hari
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </div>
                        </section>
                      );
                    })()}

                    {/* SEKSI 5: CATATAN WALI KELAS / ASATIDZ */}
                    <section className="rapor-avoid-break">
                      <RaporRibbonHeader
                        icon={FileText}
                        title="Catatan Wali Kelas / Asatidz"
                      />
                      <div className="rounded-xl border border-[#14452F]/25 border-l-4 border-l-[#C59B27] bg-white/90 px-4 py-3 text-xs leading-relaxed text-[#1A2B23] min-h-[54px]">
                        {catatanWaliKelas.trim() ||
                          'Tetap semangat menuntut ilmu, menjaga adab terhadap guru dan sesama, serta istiqamah dalam murajaah kitab dan hafalan.'}
                      </div>
                    </section>

                    {/* BLOK TANDA TANGAN 3 KOLOM SEJAJAR */}
                    {(() => {
                      const rawKepalaNama = (cfg.kepalaMadrasahNama || '').trim();
                      const hasValidKepalaNama =
                        Boolean(rawKepalaNama) &&
                        rawKepalaNama.toLowerCase() !== 'kepala madrasah diniyah';
                      const hasValidWaliNama = effectiveWaliKelas !== '-';

                      return (
                        <section className="rapor-avoid-break pt-4">
                          <div className="rapor-print-grid-3 grid grid-cols-1 md:grid-cols-3 items-end gap-6 text-xs text-center">
                            {/* Kolom Kiri: Orang Tua / Wali Santri */}
                            <div className="flex flex-col items-center">
                              <div className="min-h-[36px] flex flex-col justify-end">
                                <div className="text-[#526B61]">Mengetahui,</div>
                                <div className="font-bold text-[#14452F]">
                                  Orang Tua / Wali Santri
                                </div>
                              </div>
                              <div className="h-14" />
                              <div className="min-h-[22px] flex items-center justify-center font-semibold text-[#1A2B23] tracking-wide">
                                ( ............................ )
                              </div>
                            </div>

                            {/* Kolom Tengah: Wali Kelas */}
                            <div className="flex flex-col items-center">
                              <div className="min-h-[36px] flex flex-col justify-end">
                                <div className="text-transparent select-none">&nbsp;</div>
                                <div className="font-bold text-[#14452F]">Wali Kelas</div>
                              </div>
                              <div className="h-14" />
                              <div
                                className={`min-h-[22px] flex items-center justify-center ${
                                  hasValidWaliNama
                                    ? 'font-bold text-[#14452F] underline underline-offset-4'
                                    : 'font-semibold text-[#1A2B23] tracking-wide'
                                }`}
                              >
                                {hasValidWaliNama
                                  ? effectiveWaliKelas
                                  : '( ............................ )'}
                              </div>
                            </div>

                            {/* Kolom Kanan: Bangkalan, [Tanggal] + Kepala Madrasah Diniyah */}
                            <div className="flex flex-col items-center">
                              <div className="min-h-[36px] flex flex-col justify-end">
                                <div className="text-[#526B61]">
                                  {cfg.kotaTanggalTtd || 'Bangkalan'}, {quarterInfo.todayFormatted}
                                </div>
                                <div className="font-bold text-[#14452F]">
                                  Kepala Madrasah Diniyah
                                </div>
                              </div>
                              <div className="h-14" />
                              <div
                                className={`min-h-[22px] flex items-center justify-center ${
                                  hasValidKepalaNama
                                    ? 'font-bold text-[#14452F] underline underline-offset-4'
                                    : 'font-semibold text-[#1A2B23] tracking-wide'
                                }`}
                              >
                                {hasValidKepalaNama
                                  ? rawKepalaNama
                                  : '( ............................ )'}
                              </div>
                            </div>
                          </div>
                        </section>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default RaporSantriModule;
