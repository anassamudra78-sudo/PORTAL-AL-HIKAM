import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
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
  const [manualPaused, setManualPaused] = useState<boolean>(false);
  const [isInteracting, setIsInteracting] = useState(false);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const firstTrackRef = useRef<HTMLDivElement | null>(null);
  const secondTrackRef = useRef<HTMLDivElement | null>(null);
  const virtualScrollRef = useRef(0);
  const resumeTimerRef = useRef<number | null>(null);
  const [repeatCopies, setRepeatCopies] = useState(4);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const jakartaNow = useMemo(() => getJakartaNowParts(now), [now]);
  const isModeLiburanAktif = liburanData?.config.statusEfektif === 'aktif';

  const todaySchedules = useMemo(() => {
    const filtered = jadwalList.filter((jp) => jp.hari === jakartaNow.hari);
    return sortJadwalByJenjangKelas(filtered, kelasList, jenjangList);
  }, [jadwalList, jakartaNow.hari, kelasList, jenjangList]);

  // Pastikan jumlah salinan cukup agar pita berjalan berkesinambungan tanpa celah di layar HP maupun layar lebar
  useEffect(() => {
    const measure = () => {
      const container = scrollerRef.current;
      const single = firstTrackRef.current;
      if (!container || !single) return;
      const singleWidth = single.scrollWidth;
      const containerWidth = container.clientWidth;
      if (singleWidth > 0 && containerWidth > 0) {
        const needed = Math.max(3, Math.ceil((containerWidth * 2) / singleWidth) + 2);
        setRepeatCopies(Math.min(24, needed));
      }
    };
    const rafMeasure = window.requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    const ro =
      typeof ResizeObserver !== 'undefined' && scrollerRef.current
        ? new ResizeObserver(measure)
        : null;
    if (ro && scrollerRef.current) {
      ro.observe(scrollerRef.current);
    }
    return () => {
      window.cancelAnimationFrame(rafMeasure);
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [todaySchedules]);

  // Pita berjalan halus kanan-ke-kiri secara berkelanjutan (baik ada jadwal maupun kosong)
  useEffect(() => {
    if (manualPaused || isInteracting) return;

    let rafId = 0;
    let lastTs = performance.now();
    const speedPxPerSec = 42;

    const container = scrollerRef.current;
    if (container) {
      virtualScrollRef.current = container.scrollLeft;
    }

    const step = (ts: number) => {
      const el = scrollerRef.current;
      const firstSet = firstTrackRef.current;
      const secondSet = secondTrackRef.current;
      if (el && firstSet) {
        const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
        lastTs = ts;

        const loopWidth =
          secondSet && secondSet.offsetLeft > firstSet.offsetLeft
            ? secondSet.offsetLeft - firstSet.offsetLeft
            : firstSet.offsetWidth + 16;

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
  }, [todaySchedules.length, manualPaused, isInteracting, repeatCopies]);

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

  const renderScheduleCapsule = (jp: JadwalPelajaranItem, keyPrefix: string) => {
    const range = parseJadwalTimeRange(jp.waktu);
    const isOngoing =
      range !== null &&
      jakartaNow.minutesOfDay >= range.startMinutes &&
      jakartaNow.minutesOfDay < range.endMinutes;
    const isHighlighted = Boolean(highlightKelasId && jp.kelasId === highlightKelasId);
    const hasKitab =
      Boolean(jp.kitab) &&
      jp.kitab.trim() !== '-' &&
      jp.kitab.trim().toLowerCase() !== jp.mataPelajaran.trim().toLowerCase();
    const mapelLabel = hasKitab ? `${jp.mataPelajaran} (${jp.kitab})` : jp.mataPelajaran;
    const hasRuang = Boolean(jp.ruang) && jp.ruang.trim() !== '' && jp.ruang.trim() !== '-';

    return (
      <div
        key={`${keyPrefix}-${jp.id}`}
        className={`inline-flex items-center gap-2 shrink-0 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs transition-colors select-none ${
          isOngoing
            ? 'bg-white/95 dark:bg-[#124B39] border-[#D4AF37]/85 shadow-xs'
            : isHighlighted
            ? 'bg-[#ECF7F1] dark:bg-[#0F4333] border-[#D4AF37]/65'
            : 'bg-white/90 dark:bg-[#082C21]/95 border-[#CFE3D9] dark:border-[#1C5C47]/80 hover:border-[#D4AF37]/65'
        }`}
      >
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#D4AF37] text-[#06211A] text-[10px] font-extrabold tracking-wide">
          {isOngoing && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-emerald-900 animate-pulse shrink-0"
              title="Sedang Berlangsung"
            />
          )}
          {jp.namaKelas}
        </span>

        <span className="text-[#B88A24] dark:text-[#D4AF37]/60" aria-hidden="true">
          •
        </span>

        <span className="ticker-neon-gold inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums">
          <Clock className="w-3 h-3 text-[#B88A24] dark:text-[#D4AF37] shrink-0" />
          {formatTickerJam(jp.waktu)}
        </span>

        <span className="text-[#B88A24] dark:text-[#D4AF37]/60" aria-hidden="true">
          •
        </span>

        <span className="ticker-neon-text font-bold">{mapelLabel}</span>

        <span className="text-[#B88A24] dark:text-[#D4AF37]/60" aria-hidden="true">
          •
        </span>

        <span className="inline-flex items-center gap-1 text-[#065F46]/90 dark:text-[#CFE5DA]">
          <UserCheck className="w-3 h-3 text-[#9A721A] dark:text-[#D4AF37]/90 shrink-0" />
          <span>{jp.ustadzNama || 'Asatidz'}</span>
        </span>

        {hasRuang && (
          <>
            <span className="text-[#B88A24] dark:text-[#D4AF37]/60" aria-hidden="true">
              •
            </span>
            <span className="ticker-neon-gold inline-flex items-center gap-1 font-medium">
              <MapPin className="w-3 h-3 text-[#9A721A] dark:text-[#D4AF37]/90 shrink-0" />
              <span>{jp.ruang}</span>
            </span>
          </>
        )}
      </div>
    );
  };

  return (
    <section
      aria-label="Jadwal Kajian dan Pelajaran Hari Ini"
      className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#082C21] via-[#0B3D2E] to-[#114A38] border border-[#D4AF37]/35 text-white shadow-sm"
    >
      <div
        className="islamic-geo-dark absolute inset-0 opacity-40 pointer-events-none"
        aria-hidden="true"
      />
      <div
        className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-[#D4AF37] to-transparent"
        aria-hidden="true"
      />

      <div className="relative z-10 px-3.5 py-3 sm:px-5 sm:py-3 space-y-2.5">
        {/* Header Bar: Judul & Tanggal sejajar satu baris horizontal dengan Jam di kanan */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
              <CalendarClock className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#D4AF37]" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <h2 className="font-display text-[11px] sm:text-sm font-extrabold tracking-wide text-[#F7E08E] uppercase leading-tight">
                  JADWAL KAJIAN &amp; PELAJARAN HARI INI
                </h2>
                {todaySchedules.length > 0 && (
                  <span className="hidden sm:inline-flex px-2 py-0.5 rounded-md bg-white/10 border border-white/15 font-mono text-[10px] font-semibold text-[#E5F3EC] tabular-nums shrink-0">
                    {todaySchedules.length} Sesi
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
                <span className="text-[10px] sm:text-xs text-[#CFE5DA] truncate">
                  {jakartaNow.dateLabel}
                </span>
                {todaySchedules.length > 0 && (
                  <span className="sm:hidden px-1.5 py-0.5 rounded bg-white/10 border border-white/15 font-mono text-[9px] font-semibold text-[#E5F3EC] tabular-nums shrink-0">
                    {todaySchedules.length} Sesi
                  </span>
                )}
                {isModeLiburanAktif && (
                  <span
                    title={
                      liburanData?.config.namaPeriode
                        ? `Mode Liburan: ${liburanData.config.namaPeriode}`
                        : 'Mode Liburan Sedang Aktif'
                    }
                    className="sm:hidden inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-400/20 border border-[#D4AF37]/60 text-[9px] font-bold text-[#FCEBA8] shrink-0"
                  >
                    <CalendarOff className="w-2.5 h-2.5 text-[#D4AF37] shrink-0" />
                    <span>Liburan</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isModeLiburanAktif && (
              <span
                title={
                  liburanData?.config.namaPeriode
                    ? `Mode Liburan: ${liburanData.config.namaPeriode}`
                    : 'Mode Liburan Sedang Aktif'
                }
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-amber-400/20 border border-[#D4AF37]/60 text-[10px] font-bold text-[#FCEBA8] tracking-wide"
              >
                <CalendarOff className="w-3 h-3 text-[#D4AF37] shrink-0" />
                <span>Mode Liburan</span>
              </span>
            )}

            <div className="inline-flex items-center gap-1 sm:gap-1.5 px-2 py-1 sm:px-2.5 rounded-xl bg-[#06211A]/85 border border-[#D4AF37]/35 font-mono text-[10px] sm:text-xs font-semibold text-[#FCEBA8] tabular-nums shrink-0 whitespace-nowrap">
              <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span>{jakartaNow.timeLabel}</span>
            </div>

            {todaySchedules.length > 0 && (
              <button
                type="button"
                onClick={() => setManualPaused((prev) => !prev)}
                aria-label={manualPaused ? 'Putar pita jadwal' : 'Jeda pita jadwal'}
                title={manualPaused ? 'Lanjutkan pita berjalan' : 'Jeda pita berjalan'}
                className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-[10px] sm:text-xs font-semibold text-white transition-colors cursor-pointer shrink-0"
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

        {/* Jalur Pita Marquee Horizontal Satu Baris (Berkelanjutan untuk Jadwal Aktif maupun Kosong) */}
        <div className="rounded-xl bg-[#F4FAF6]/95 dark:bg-[#06211A]/80 border border-[#D4AF37]/45 dark:border-[#1C5C47]/75 px-2.5 py-1.5">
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
            className="no-scrollbar flex items-center gap-4 overflow-x-auto touch-pan-x cursor-grab active:cursor-grabbing"
            tabIndex={0}
            aria-label="Pita jadwal kajian dan pelajaran berjalan"
          >
            {Array.from({ length: repeatCopies }).map((_, copyIdx) => (
              <div
                key={`copy-${copyIdx}`}
                ref={
                  copyIdx === 0
                    ? firstTrackRef
                    : copyIdx === 1
                    ? secondTrackRef
                    : undefined
                }
                aria-hidden={copyIdx > 0}
                className="flex items-center gap-4 shrink-0"
              >
                {todaySchedules.length === 0 ? (
                  <div className="inline-flex items-center gap-2.5 shrink-0 whitespace-nowrap py-0.5 text-xs sm:text-[13px] font-semibold select-none">
                    <CalendarClock className="w-3.5 h-3.5 text-[#B88A24] dark:text-[#D4AF37] shrink-0" />
                    <span className="ticker-neon-text">
                      Belum ada jadwal kajian atau pelajaran untuk hari ini.
                    </span>
                    <span
                      className="ticker-neon-gold px-1.5"
                      aria-hidden="true"
                    >
                      ✦
                    </span>
                  </div>
                ) : (
                  todaySchedules.map((jp) => renderScheduleCapsule(jp, `c${copyIdx}`))
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};

export default JadwalHariIniTickerCard;
