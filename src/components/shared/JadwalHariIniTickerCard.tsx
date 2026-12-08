import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  CalendarOff,
  Clock,
  MapPin,
  Pause,
  Play,
  UserCheck,
} from 'lucide-react';
import type {
  JadwalPelajaranItem,
  JenjangRecord,
  KelasRecord,
  MonitoringLiburanResponse,
} from '../../shared/types';
import {
  formatTickerJam,
  getJakartaNowParts,
  parseJadwalTimeRange,
  sortJadwalByJenjangKelas,
} from '../../lib/jadwalUtils';
import { formatDateId } from '../../lib/format';

interface JadwalHariIniTickerCardProps {
  jadwalList: JadwalPelajaranItem[];
  kelasList: KelasRecord[];
  jenjangList?: JenjangRecord[];
  liburanData?: MonitoringLiburanResponse | null;
  highlightKelasId?: string;
}

export const JadwalHariIniTickerCard: React.FC<JadwalHariIniTickerCardProps> = ({
  jadwalList,
  kelasList,
  jenjangList = [],
  liburanData,
  highlightKelasId,
}) => {
  const [now, setNow] = useState<Date>(() => new Date());
  const [manualPaused, setManualPaused] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  });
  const [isInteracting, setIsInteracting] = useState(false);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const firstTrackRef = useRef<HTMLDivElement | null>(null);
  const virtualScrollRef = useRef(0);
  const resumeTimerRef = useRef<number | null>(null);
  const [repeatCopies, setRepeatCopies] = useState(2);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const jakartaNow = useMemo(() => getJakartaNowParts(now), [now]);
  const isModeLiburanAktif = liburanData?.config.statusEfektif === 'aktif';

  const todaySchedules = useMemo(() => {
    if (isModeLiburanAktif) return [];
    const filtered = jadwalList.filter((jp) => jp.hari === jakartaNow.hari);
    return sortJadwalByJenjangKelas(filtered, kelasList, jenjangList);
  }, [isModeLiburanAktif, jadwalList, jakartaNow.hari, kelasList, jenjangList]);

  // Ensure enough duplicated track copies so the marquee loops seamlessly on wide screens too
  useEffect(() => {
    if (todaySchedules.length === 0) return;
    const measure = () => {
      const container = scrollerRef.current;
      const single = firstTrackRef.current;
      if (!container || !single) return;
      const singleWidth = single.scrollWidth;
      const containerWidth = container.clientWidth;
      if (singleWidth > 0 && containerWidth > 0) {
        const needed = Math.max(2, Math.ceil((containerWidth * 2) / singleWidth) + 1);
        setRepeatCopies(Math.min(8, needed));
      }
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [todaySchedules]);

  // Continuous smooth horizontal ticker via requestAnimationFrame (keeps touch/drag scrolling working)
  useEffect(() => {
    if (isModeLiburanAktif || todaySchedules.length === 0) return;
    if (manualPaused || isInteracting) return;

    let rafId = 0;
    let lastTs = performance.now();
    const speedPxPerSec = 38;

    const container = scrollerRef.current;
    if (container) {
      virtualScrollRef.current = container.scrollLeft;
    }

    const step = (ts: number) => {
      const el = scrollerRef.current;
      const firstSet = firstTrackRef.current;
      if (el && firstSet) {
        const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
        lastTs = ts;

        // Gap between repeated tracks equals flex gap (12px = gap-3)
        const loopWidth = firstSet.offsetWidth + 12;
        if (loopWidth > 0) {
          virtualScrollRef.current += speedPxPerSec * dt;
          if (virtualScrollRef.current >= loopWidth) {
            virtualScrollRef.current -= loopWidth;
          }
          el.scrollLeft = virtualScrollRef.current;
        }
      } else {
        lastTs = ts;
      }
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isModeLiburanAktif, todaySchedules.length, manualPaused, isInteracting, repeatCopies]);

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
      }
    };
  }, []);

  const pauseTemporarily = () => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    setIsInteracting(true);
  };

  const scheduleResume = (delayMs = 1200) => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
    }
    resumeTimerRef.current = window.setTimeout(() => {
      if (scrollerRef.current) {
        virtualScrollRef.current = scrollerRef.current.scrollLeft;
      }
      setIsInteracting(false);
    }, delayMs);
  };

  const isPaused = manualPaused || isInteracting;

  const renderScheduleCard = (jp: JadwalPelajaranItem, keyPrefix: string) => {
    const range = parseJadwalTimeRange(jp.waktu);
    const isOngoing =
      range !== null &&
      jakartaNow.minutesOfDay >= range.startMinutes &&
      jakartaNow.minutesOfDay < range.endMinutes;
    const isHighlighted = Boolean(highlightKelasId && jp.kelasId === highlightKelasId);
    const showKitab = jp.kitab && jp.kitab !== '-' && jp.kitab !== jp.mataPelajaran;

    return (
      <article
        key={`${keyPrefix}-${jp.id}`}
        className={`w-[258px] sm:w-[285px] shrink-0 rounded-xl border p-3 transition-colors select-none ${
          isOngoing
            ? 'bg-[#124B39] border-[#D4AF37]/80 shadow-sm'
            : isHighlighted
            ? 'bg-[#0F4333] border-[#D4AF37]/65'
            : 'bg-[#082C21]/85 border-[#1C5C47]/80 hover:border-[#D4AF37]/50'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#D4AF37] text-[#06211A] text-[10px] font-extrabold tracking-wide truncate max-w-[140px]">
            {jp.namaKelas}
          </span>

          <div className="flex items-center gap-1.5 shrink-0">
            {isOngoing && (
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-400/20 border border-emerald-300/40 text-emerald-200 text-[9px] font-bold uppercase tracking-wider"
                title="Sedang Berlangsung"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                Aktif
              </span>
            )}
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#FCEBA8] tabular-nums">
              <Clock className="w-3 h-3 text-[#D4AF37] shrink-0" />
              {formatTickerJam(jp.waktu)}
            </span>
          </div>
        </div>

        <div className="mt-2 min-w-0">
          <div className="flex items-start gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-[#D4AF37] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-white leading-snug truncate">
                {jp.mataPelajaran}
              </div>
              {showKitab && (
                <div className="text-[11px] text-[#B7D6C8] truncate leading-snug">
                  Kitab: {jp.kitab}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between gap-2 text-[11px] text-[#CFE5DA]">
          <span className="inline-flex items-center gap-1 min-w-0 truncate">
            <UserCheck className="w-3 h-3 text-[#D4AF37]/90 shrink-0" />
            <span className="truncate">{jp.ustadzNama || 'Asatidz Pengampu'}</span>
          </span>
          <span className="inline-flex items-center gap-1 shrink-0 max-w-[105px] truncate text-[#F5DE93]">
            <MapPin className="w-3 h-3 text-[#D4AF37]/90 shrink-0" />
            <span className="truncate">{jp.ruang || 'Kelas Pondok'}</span>
          </span>
        </div>
      </article>
    );
  };

  return (
    <section
      aria-label="Jadwal Kajian dan Pelajaran Hari Ini"
      className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#082C21] via-[#0B3D2E] to-[#114A38] border border-[#D4AF37]/35 text-white shadow-sm"
    >
      <div className="islamic-geo-dark absolute inset-0 opacity-40 pointer-events-none" aria-hidden="true" />
      <div
        className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-[#D4AF37] to-transparent"
        aria-hidden="true"
      />

      <div className="relative z-10 px-4 py-3 sm:px-5 sm:py-3.5 space-y-2.5">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
              <CalendarClock className="w-4 h-4 text-[#D4AF37]" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-xs sm:text-[13px] font-extrabold tracking-wide text-[#F7E08E] uppercase">
                  JADWAL KAJIAN &amp; PELAJARAN HARI INI
                </h2>
                {!isModeLiburanAktif && todaySchedules.length > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 font-mono text-[10px] font-semibold text-[#E5F3EC] tabular-nums">
                    {todaySchedules.length} Sesi
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[#CFE5DA] truncate">
                {jakartaNow.dateLabel}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#06211A]/85 border border-[#D4AF37]/35 font-mono text-[11px] font-semibold text-[#FCEBA8] tabular-nums">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span>{jakartaNow.timeLabel}</span>
            </div>

            {!isModeLiburanAktif && todaySchedules.length > 0 && (
              <button
                type="button"
                onClick={() => setManualPaused((prev) => !prev)}
                aria-label={manualPaused ? 'Putar pita jadwal' : 'Jeda pita jadwal'}
                title={manualPaused ? 'Lanjutkan pita berjalan' : 'Jeda pita berjalan'}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-semibold text-white transition-colors cursor-pointer"
              >
                {manualPaused ? (
                  <>
                    <Play className="w-3 h-3 text-[#D4AF37]" />
                    <span className="hidden sm:inline">Putar</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3 h-3 text-[#D4AF37]" />
                    <span className="hidden sm:inline">Jeda</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Body Content: Mode Liburan / Empty / Continuous Marquee */}
        {isModeLiburanAktif ? (
          <div className="rounded-xl bg-[#06211A]/70 border border-[#D4AF37]/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <CalendarOff className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <span className="text-[#E5F3EC]">
                <strong className="text-[#FCEBA8]">Mode Liburan Aktif</strong> (
                {liburanData?.config.namaPeriode || 'Libur Resmi Pesantren'} ·{' '}
                {formatDateId(liburanData?.config.tanggalMulai ?? '')} s.d.{' '}
                {formatDateId(liburanData?.config.tanggalBerakhir ?? '')}) — KBM tatap muka reguler
                diliburkan.
              </span>
            </div>
          </div>
        ) : todaySchedules.length === 0 ? (
          <div className="rounded-xl bg-[#06211A]/65 border border-[#1C5C47]/70 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-[#CFE5DA]">
            <CalendarClock className="w-4 h-4 text-[#D4AF37] shrink-0" />
            <span>
              {jakartaNow.hari === 'Minggu'
                ? 'Hari Ahad (Libur Mingguan) — Tidak ada jadwal kajian atau pelajaran reguler hari ini.'
                : `Belum ada jadwal kajian atau pelajaran terdaftar untuk hari ${jakartaNow.hari}.`}
            </span>
          </div>
        ) : (
          <div className="relative">
            <div
              ref={scrollerRef}
              onMouseEnter={pauseTemporarily}
              onMouseLeave={() => scheduleResume(300)}
              onTouchStart={pauseTemporarily}
              onTouchEnd={() => scheduleResume(1800)}
              onPointerDown={pauseTemporarily}
              onPointerUp={() => scheduleResume(1500)}
              onFocus={pauseTemporarily}
              onBlur={() => scheduleResume(500)}
              onScroll={() => {
                if (isPaused && scrollerRef.current) {
                  virtualScrollRef.current = scrollerRef.current.scrollLeft;
                }
              }}
              className="no-scrollbar flex items-stretch gap-3 overflow-x-auto touch-pan-x cursor-grab active:cursor-grabbing py-0.5"
              tabIndex={0}
              aria-label="Pita jadwal kajian dan pelajaran berjalan"
            >
              {Array.from({ length: repeatCopies }).map((_, copyIdx) => (
                <div
                  key={`copy-${copyIdx}`}
                  ref={copyIdx === 0 ? firstTrackRef : undefined}
                  aria-hidden={copyIdx > 0}
                  className="flex items-stretch gap-3 shrink-0"
                >
                  {todaySchedules.map((jp) => renderScheduleCard(jp, `c${copyIdx}`))}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export default JadwalHariIniTickerCard;
