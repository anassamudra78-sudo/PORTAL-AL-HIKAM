import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CalendarOff,
  Clock,
  DoorOpen,
  MapPin,
  Megaphone,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type {
  JadwalPelajaranItem,
  JenjangRecord,
  KelasRecord,
  MonitoringLiburanResponse,
  PengumumanRecord,
  PerizinanRecord,
  TickerConfig,
  UserRole,
} from '../../shared/types';
import {
  formatTickerJam,
  getJakartaNowParts,
  parseJadwalTimeRange,
  sortJadwalByJenjangKelas,
} from '../../lib/jadwalUtils';
import {
  isAnnouncementExpired,
  isAnnouncementOutsideActiveWindow,
  resolveAnnouncementTargetRoles,
} from '../../lib/notificationsRead';
import { usePrayerSchedule } from '../../lib/prayerTimes';
import {
  getTickerFontClass,
  getTickerSpeedPx,
  useActiveTickerNeonStyle,
} from './TickerManagerModal';

interface JadwalHariIniTickerCardProps {
  jadwalList: JadwalPelajaranItem[];
  kelasList: KelasRecord[];
  jenjangList?: JenjangRecord[];
  liburanData?: MonitoringLiburanResponse | null;
  highlightKelasId?: string;
  pengumumanList?: PengumumanRecord[];
  perizinanList?: PerizinanRecord[];
  tickerConfig?: TickerConfig | null;
  portalRole?: UserRole;
  onManageTicker?: () => void;
}

type TickerSegment =
  | { kind: 'prayer_alert'; id: string; text: string }
  | { kind: 'schedule'; id: string; item: JadwalPelajaranItem }
  | { kind: 'perizinan'; id: string; text: string }
  | { kind: 'liburan'; id: string; text: string }
  | { kind: 'pengumuman'; id: string; kategori: string; text: string }
  | { kind: 'custom'; id: string; text: string };

const STAFF_ROLES: UserRole[] = ['dewan_pengasuh', 'pengurus', 'asatidz', 'superadmin'];

function isAnnouncementVisibleInPortal(
  item: PengumumanRecord,
  portalRole: UserRole | undefined,
  nowMs: number
): boolean {
  if (!portalRole) return false;
  if (isAnnouncementExpired(item, nowMs)) return false;
  if (portalRole === 'dewan_pengasuh' || portalRole === 'superadmin') return true;
  if (isAnnouncementOutsideActiveWindow(item, nowMs)) return false;
  const resolved = resolveAnnouncementTargetRoles(item);
  if (resolved === 'ALL') return true;
  return resolved.includes(portalRole);
}

export const JadwalHariIniTickerCard: React.FC<JadwalHariIniTickerCardProps> = ({
  jadwalList,
  kelasList,
  jenjangList = [],
  liburanData,
  highlightKelasId,
  pengumumanList = [],
  perizinanList = [],
  tickerConfig,
  portalRole,
  onManageTicker,
}) => {
  const [now, setNow] = useState<Date>(() => new Date());
  const [touchPaused, setTouchPaused] = useState<boolean>(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const firstSetRef = useRef<HTMLDivElement | null>(null);
  const pauseTimerRef = useRef<number | null>(null);
  const [copiesPerHalf, setCopiesPerHalf] = useState<number>(2);
  const [halfTrackWidth, setHalfTrackWidth] = useState<number>(600);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const nowMinuteKey = Math.floor(now.getTime() / 60_000);
  const jakartaNow = useMemo(() => getJakartaNowParts(now), [nowMinuteKey]);
  const prayerSchedule = usePrayerSchedule(now);
  const isModeLiburanAktif = liburanData?.config.statusEfektif === 'aktif';

  const neonTextStyle = useActiveTickerNeonStyle(tickerConfig?.textColor ?? '#A7F3D0');
  const activeFontClass = getTickerFontClass(tickerConfig?.fontStyle ?? 'modern');
  const activeSpeedPx = getTickerSpeedPx(tickerConfig?.speed ?? 'normal');

  const safeJadwalList = useMemo(
    () => (Array.isArray(jadwalList) ? jadwalList : []),
    [jadwalList]
  );
  const safeKelasList = useMemo(
    () => (Array.isArray(kelasList) ? kelasList : []),
    [kelasList]
  );
  const safeJenjangList = useMemo(
    () => (Array.isArray(jenjangList) ? jenjangList : []),
    [jenjangList]
  );
  const safePengumumanList = useMemo(
    () => (Array.isArray(pengumumanList) ? pengumumanList : []),
    [pengumumanList]
  );
  const safePerizinanList = useMemo(
    () => (Array.isArray(perizinanList) ? perizinanList : []),
    [perizinanList]
  );

  const todaySchedules = useMemo(() => {
    const filtered = safeJadwalList.filter((jp) => jp?.hari === jakartaNow.hari);
    return sortJadwalByJenjangKelas(filtered, safeKelasList, safeJenjangList);
  }, [safeJadwalList, jakartaNow.hari, safeKelasList, safeJenjangList]);

  const segments = useMemo<TickerSegment[]>(() => {
    const items: TickerSegment[] = [];

    // 1. Pengingat Waktu Salat Real-Time (Hanya muncul di teks berjalan pada rentang H-10 s.d. H+30 menit)
    if (prayerSchedule.activeAlert) {
      items.push({
        kind: 'prayer_alert',
        id: `alert-now-${prayerSchedule.activeAlert.name}`,
        text: `🕌 Telah Masuk Waktu Salat ${prayerSchedule.activeAlert.name} untuk Wilayah ${prayerSchedule.activeAlert.city} dan Sekitarnya`,
      });
    } else if (prayerSchedule.upcomingAlert) {
      const u = prayerSchedule.upcomingAlert;
      items.push({
        kind: 'prayer_alert',
        id: `alert-prep-${u.name}`,
        text: `🕌 Persiapan Salat ${u.name} Wilayah ${u.city} pukul ${u.timeColonStr} ${u.tzLabel} (tinggal ${u.minutesUntil} menit lagi)`,
      });
    }

    // 2. Jadwal Kajian & Pelajaran Hari Ini
    for (const jp of todaySchedules) {
      items.push({
        kind: 'schedule',
        id: `jp-${jp.id}`,
        item: jp,
      });
    }

    // 3. Status Perizinan & Gerbang Live (Hanya Portal Dewan Pengasuh, Pengurus & Asatidz)
    if (portalRole && STAFF_ROLES.includes(portalRole) && safePerizinanList.length > 0) {
      const sedangKeluar = safePerizinanList.filter((p) => p?.status === 'sedang_keluar');
      const menunggu = safePerizinanList.filter((p) => p?.status === 'menunggu_persetujuan');
      const minuteMs = Math.floor(Date.now() / 60_000) * 60_000;
      const terlambat = sedangKeluar.filter((p) => {
        const deadlineMs = p.batasKembali ? new Date(p.batasKembali).getTime() : NaN;
        return Number.isFinite(deadlineMs) && deadlineMs < minuteMs;
      });
      if (sedangKeluar.length > 0 || menunggu.length > 0 || terlambat.length > 0) {
        const parts: string[] = [];
        parts.push(`${sedangKeluar.length} santri sedang di luar`);
        parts.push(`${menunggu.length} menunggu persetujuan`);
        if (terlambat.length > 0) {
          parts.push(`${terlambat.length} melewati batas kembali`);
        }
        items.push({
          kind: 'perizinan',
          id: 'gate-live',
          text: `Gerbang & Perizinan Live: ${parts.join(' · ')}`,
        });
      }
    }

    // 4. Pengingat Liburan & Agenda Penting
    if (isModeLiburanAktif && liburanData?.config) {
      const pct = liburanData.ringkasan?.persentasePelaksanaan ?? 0;
      const nama = liburanData.config.namaPeriode || 'Mode Liburan Resmi';
      items.push({
        kind: 'liburan',
        id: 'liburan-info',
        text: `Agenda Liburan (${nama}): ${liburanData.config.tanggalMulai} s.d. ${liburanData.config.tanggalBerakhir} · Kepatuhan Kegiatan Rumah ${pct}%`,
      });
    }

    // 5. Pengumuman & Edaran (Khusus yang ditayangkan manual via sakelar showInTicker === true & sesuai portal)
    const optedInAnnouncements = safePengumumanList.filter(
      (p) =>
        p &&
        p.showInTicker === true &&
        isAnnouncementVisibleInPortal(p, portalRole, nowMinuteKey * 60_000)
    );
    for (const pgm of optedInAnnouncements) {
      const cleanBody = (pgm.isi || '').replace(/\s+/g, ' ').trim();
      const excerpt = cleanBody.length > 110 ? `${cleanBody.slice(0, 107)}...` : cleanBody;
      items.push({
        kind: 'pengumuman',
        id: `pgm-${pgm.id}`,
        kategori: pgm.kategori,
        text: `${pgm.kategori}: ${pgm.judul}${excerpt ? ` — ${excerpt}` : ''}`,
      });
    }

    // 6. Mutiara Hikmah & Info Bebas dari Dewan Pengasuh / Superadmin
    const customTexts = (Array.isArray(tickerConfig?.customItems) ? tickerConfig.customItems : []).filter(
      (item) => item?.active && (item.text || '').trim().length > 0
    );
    for (const custom of customTexts) {
      items.push({
        kind: 'custom',
        id: `custom-${custom.id}`,
        text: custom.text.trim(),
      });
    }

    if (items.length === 0) {
      items.push({
        kind: 'custom',
        id: 'fallback-alhikam',
        text: 'Pondok Pesantren Al-Hikam Kemayoran, Bangkalan — Menjaga Tradisi Ulama, Menguatkan Akhlak & Ilmu.',
      });
    }

    return items;
  }, [
    prayerSchedule,
    todaySchedules,
    portalRole,
    safePerizinanList,
    isModeLiburanAktif,
    liburanData,
    safePengumumanList,
    tickerConfig,
    nowMinuteKey,
  ]);

  // Ukur lebar set pertama agar animasi CSS translate3d(-50%) seamless di layar HP maupun tablet
  useEffect(() => {
    const measure = () => {
      const container = viewportRef.current;
      const single = firstSetRef.current;
      if (!container || !single) return;
      const singleWidth = single.offsetWidth;
      const containerWidth = container.clientWidth;
      if (singleWidth > 0 && containerWidth > 0) {
        const needed = Math.max(1, Math.min(8, Math.ceil(containerWidth / singleWidth) + 1));
        setCopiesPerHalf(needed);
        setHalfTrackWidth(singleWidth * needed);
      }
    };

    const rafMeasure = window.requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    const ro =
      typeof ResizeObserver !== 'undefined' && viewportRef.current
        ? new ResizeObserver(measure)
        : null;
    if (ro && viewportRef.current) {
      ro.observe(viewportRef.current);
    }
    return () => {
      window.cancelAnimationFrame(rafMeasure);
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [segments, activeFontClass]);

  useEffect(() => {
    return () => {
      if (pauseTimerRef.current !== null) {
        window.clearTimeout(pauseTimerRef.current);
      }
    };
  }, []);

  // Jeda otomatis 4 detik saat kotak teks disentuh/diklik, lalu lanjut otomatis
  const handleMarqueeTouchOrClick = () => {
    setTouchPaused(true);
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
    }
    pauseTimerRef.current = window.setTimeout(() => {
      setTouchPaused(false);
      pauseTimerRef.current = null;
    }, 4000);
  };

  const durationSeconds = useMemo(() => {
    const px = Math.max(200, halfTrackWidth);
    return Math.max(8, Number((px / activeSpeedPx).toFixed(2)));
  }, [halfTrackWidth, activeSpeedPx]);

  const renderScheduleCapsule = (jp: JadwalPelajaranItem, keyPrefix: string) => {
    const waktuStr = jp.waktu || '';
    const mapelStr = jp.mataPelajaran || '';
    const kitabStr = jp.kitab || '';
    const range = parseJadwalTimeRange(waktuStr);
    const isOngoing =
      range !== null &&
      jakartaNow.minutesOfDay >= range.startMinutes &&
      jakartaNow.minutesOfDay < range.endMinutes;
    const isHighlighted = Boolean(highlightKelasId && jp.kelasId === highlightKelasId);
    const hasKitab =
      Boolean(kitabStr) &&
      kitabStr.trim() !== '-' &&
      kitabStr.trim().toLowerCase() !== mapelStr.trim().toLowerCase();
    const mapelLabel = hasKitab ? `${mapelStr} (${kitabStr})` : mapelStr;
    const hasRuang = Boolean(jp.ruang) && jp.ruang.trim() !== '' && jp.ruang.trim() !== '-';

    return (
      <div
        key={`${keyPrefix}-${jp.id}`}
        className={`inline-flex items-center gap-2 shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs select-none ${
          isOngoing
            ? 'bg-[#124B39] border-[#D4AF37]/85 shadow-xs'
            : isHighlighted
            ? 'bg-[#0F4333] border-[#D4AF37]/65'
            : 'bg-[#0B3327]/95 border-[#1C5C47]/80'
        }`}
      >
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#D4AF37] text-[#06211A] text-[10px] font-extrabold tracking-wide">
          {isOngoing && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-emerald-900 animate-pulse shrink-0"
              title="Sedang Berlangsung"
            />
          )}
          {jp.namaKelas}
        </span>

        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#FDE68A] tabular-nums">
          <Clock className="w-3 h-3 text-[#D4AF37] shrink-0" />
          {formatTickerJam(jp.waktu)}
        </span>

        <span style={neonTextStyle} className={activeFontClass}>
          {mapelLabel}
        </span>

        <span className="inline-flex items-center gap-1 text-[#CFE5DA]">
          <UserCheck className="w-3 h-3 text-[#D4AF37]/90 shrink-0" />
          <span>{jp.ustadzNama || 'Asatidz'}</span>
        </span>

        {hasRuang && (
          <span className="inline-flex items-center gap-1 text-[#FDE68A]/90 font-medium">
            <MapPin className="w-3 h-3 text-[#D4AF37]/90 shrink-0" />
            <span>{jp.ruang}</span>
          </span>
        )}
      </div>
    );
  };

  const renderSegment = (seg: TickerSegment, copyKey: string) => {
    const key = `${copyKey}-${seg.id}`;
    if (seg.kind === 'schedule') {
      return (
        <div key={key} className="inline-flex items-center shrink-0">
          {renderScheduleCapsule(seg.item, copyKey)}
          <span className="px-3 text-[#D4AF37] text-xs select-none" aria-hidden="true">
            ✦
          </span>
        </div>
      );
    }

    if (seg.kind === 'prayer_alert') {
      return (
        <div key={key} className="inline-flex items-center shrink-0 whitespace-nowrap select-none">
          <span className="inline-flex items-center text-xs sm:text-[13px]">
            <span style={neonTextStyle} className={activeFontClass}>
              {seg.text}
            </span>
          </span>
          <span
            className="px-3 text-[#FFD700] text-xs [text-shadow:0_0_4px_#D4AF3755]"
            aria-hidden="true"
          >
            ✦
          </span>
        </div>
      );
    }

    const icon =
      seg.kind === 'perizinan' ? (
        <DoorOpen className="w-3.5 h-3.5 text-[#00FF88] shrink-0" />
      ) : seg.kind === 'liburan' ? (
        <CalendarOff className="w-3.5 h-3.5 text-[#FFD700] shrink-0" />
      ) : seg.kind === 'pengumuman' ? (
        <Megaphone className="w-3.5 h-3.5 text-[#00F5FF] shrink-0" />
      ) : (
        <Sparkles className="w-3.5 h-3.5 text-[#FFD700] shrink-0" />
      );

    return (
      <div key={key} className="inline-flex items-center shrink-0 whitespace-nowrap select-none">
        <span className="inline-flex items-center gap-1.5 text-xs sm:text-[13px]">
          {icon}
          <span style={neonTextStyle} className={activeFontClass}>
            {seg.text}
          </span>
        </span>
        <span
          className="px-3 text-[#FFD700] text-xs [text-shadow:0_0_4px_#D4AF3755]"
          aria-hidden="true"
        >
          ✦
        </span>
      </div>
    );
  };

  return (
    <section
      aria-label="Jadwal Kegiatan dan Informasi"
      className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#082C21] via-[#0B3D2E] to-[#114A38] border border-[#D4AF37]/35 text-white shadow-sm"
    >
      <div
        className="islamic-geo-dark absolute inset-0 opacity-40 pointer-events-none"
        aria-hidden="true"
      />
      <div
        className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-[#D4AF37] to-transparent pointer-events-none"
        aria-hidden="true"
      />

      <div className="relative z-10 px-3.5 py-3 sm:px-5 sm:py-3 space-y-2">
        {/* Tajuk Kartu: Ikon Kalender Kiri + 2 Baris (Baris 1 Judul Penuh, Baris 2 Tanggal Kiri & Jam Kanan) */}
        <div className="flex items-center gap-2.5">
          {onManageTicker ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onManageTicker();
              }}
              title="Kelola Teks Berjalan & Mutiara Hikmah"
              aria-label="Kelola Teks Berjalan dan Mutiara Hikmah"
              className="relative z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#D4AF37]/20 hover:bg-[#D4AF37]/35 active:scale-95 border border-[#D4AF37]/60 flex items-center justify-center shrink-0 transition-[background-color,transform] cursor-pointer select-none touch-manipulation"
            >
              <CalendarClock className="w-4 h-4 text-[#D4AF37] pointer-events-none" />
            </button>
          ) : (
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
              <CalendarClock className="w-4 h-4 text-[#D4AF37]" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            {/* Baris 1: Judul membentang penuh 1 baris utuh tanpa turun baris atau elipsis */}
            <h2 className="w-full whitespace-nowrap font-display text-[11px] sm:text-sm font-bold tracking-wide leading-tight text-[#F7E08E] uppercase">
              JADWAL KEGIATAN &amp; INFORMASI
            </h2>

            {/* Baris 2: Tanggal di kiri sejajar lurus dengan kapsul jam WIB di kanan */}
            <div className="flex items-center justify-between gap-2 mt-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[11px] sm:text-xs text-[#CFE5DA] truncate">
                  {jakartaNow.dateLabel}
                </span>
                {todaySchedules.length > 0 && (
                  <span className="hidden sm:inline-flex px-1.5 py-0.5 rounded-md bg-white/10 border border-white/15 font-mono text-[10px] font-semibold text-[#E5F3EC] tabular-nums shrink-0">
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
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-400/20 border border-[#D4AF37]/60 text-[9px] sm:text-[10px] font-bold text-[#FCEBA8] shrink-0"
                  >
                    <CalendarOff className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-[#D4AF37] shrink-0" />
                    <span>Liburan</span>
                  </span>
                )}
              </div>

              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xl bg-[#06211A]/85 border border-[#D4AF37]/35 font-mono text-[10px] sm:text-xs font-semibold text-[#FCEBA8] tracking-tight tabular-nums shrink-0 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                <span>{jakartaNow.timeLabel}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Jalur Pita Marquee Horizontal Terpadu (GPU translate3d, jeda otomatis 4 detik saat disentuh) */}
        <div
          onTouchStart={handleMarqueeTouchOrClick}
          onMouseDown={handleMarqueeTouchOrClick}
          onClick={handleMarqueeTouchOrClick}
          className="rounded-xl bg-[#06211A]/95 border border-[#D4AF37]/45 px-2.5 py-1.5 shadow-inner cursor-pointer"
        >
          <div
            ref={viewportRef}
            className="overflow-hidden"
            aria-label="Pita jadwal kegiatan dan informasi berjalan"
          >
            <div
              className="flex w-max items-center will-change-transform [backface-visibility:hidden]"
              style={{
                animationName: 'tickerMarqueeScroll',
                animationDuration: `${durationSeconds}s`,
                animationTimingFunction: 'linear',
                animationIterationCount: 'infinite',
                animationPlayState: touchPaused ? 'paused' : 'running',
              }}
            >
              {/* Paruh Pertama */}
              <div className="flex items-center shrink-0">
                {Array.from({ length: copiesPerHalf }).map((_, copyIdx) => (
                  <div
                    key={`halfA-${copyIdx}`}
                    ref={copyIdx === 0 ? firstSetRef : undefined}
                    className="flex items-center shrink-0"
                  >
                    {segments.map((seg) => renderSegment(seg, `a${copyIdx}`))}
                  </div>
                ))}
              </div>
              {/* Paruh Kedua Identik untuk Loop Seamless -50% */}
              <div className="flex items-center shrink-0" aria-hidden="true">
                {Array.from({ length: copiesPerHalf }).map((_, copyIdx) => (
                  <div key={`halfB-${copyIdx}`} className="flex items-center shrink-0">
                    {segments.map((seg) => renderSegment(seg, `b${copyIdx}`))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default JadwalHariIniTickerCard;
