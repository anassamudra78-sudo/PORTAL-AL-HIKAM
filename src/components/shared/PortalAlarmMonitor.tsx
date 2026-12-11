import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { JadwalPelajaranItem, UserRole } from '../../shared/types';
import { apiRequest } from '../../lib/api';
import { getJakartaNowParts, parseJadwalTimeRange } from '../../lib/jadwalUtils';
import { usePrayerSchedule } from '../../lib/prayerTimes';
import {
  installGlobalAudioUnlock,
  playPrayerEntryAlarm,
  playScheduleChimeAlarm,
} from '../../lib/portalAlarms';
import { AlHikamEmblem } from '../ornaments/IslamicPattern';

interface AlarmBannerItem {
  id: string;
  kind: 'salat' | 'ngaji';
  title: string;
  message: string;
}

interface PortalAlarmMonitorProps {
  activeRole: UserRole;
}

function hasTriggeredFlag(storageKey: string): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(storageKey) !== null;
  } catch {
    return false;
  }
}

function markTriggeredFlag(storageKey: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(storageKey, new Date().toISOString());
  } catch {
    // Abaikan jika storage penuh
  }
}

function showGrantedSystemNotification(title: string, body: string, tag: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body,
      icon: '/logo-alhikam.png',
      badge: '/logo-alhikam.png',
      tag,
    });
  } catch {
    // Beberapa browser mobile mewajibkan SW notification; banner in-app tetap tampil
  }
}

export const PortalAlarmMonitor: React.FC<PortalAlarmMonitorProps> = ({ activeRole }) => {
  const [now, setNow] = useState<Date>(() => new Date());
  const [jadwalList, setJadwalList] = useState<JadwalPelajaranItem[]>([]);
  const [banners, setBanners] = useState<AlarmBannerItem[]>([]);
  const dismissTimersRef = useRef<Record<string, number>>({});

  const isScheduleAlarmEligible = activeRole === 'pengurus' || activeRole === 'asatidz';

  // Auto-unlock Web Audio API secara senyap pada sentuhan/klik pertama di mana saja
  useEffect(() => {
    const cleanup = installGlobalAudioUnlock();
    return cleanup;
  }, []);

  // Tick 1 detik untuk presisi pergantian menit waktu salat & jadwal kegiatan
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Muat daftar jadwal hanya ketika akun aktif berada di Portal Pengurus atau Portal Asatidz
  useEffect(() => {
    if (!isScheduleAlarmEligible) {
      setJadwalList([]);
      return;
    }

    let cancelled = false;
    const fetchSchedules = async () => {
      try {
        const res = await apiRequest<{ data: JadwalPelajaranItem[] }>('/api/jadwal-pelajaran');
        if (!cancelled && Array.isArray(res.data)) {
          setJadwalList(res.data);
        }
      } catch {
        // Tetap aman jika jaringan offline sementara
      }
    };

    void fetchSchedules();
    const refreshId = window.setInterval(() => {
      void fetchSchedules();
    }, 180_000);

    return () => {
      cancelled = true;
      window.clearInterval(refreshId);
    };
  }, [isScheduleAlarmEligible]);

  const enqueueBanner = (banner: AlarmBannerItem) => {
    setBanners((prev) => {
      if (prev.some((item) => item.id === banner.id)) return prev;
      return [banner, ...prev].slice(0, 3);
    });
    if (dismissTimersRef.current[banner.id]) {
      window.clearTimeout(dismissTimersRef.current[banner.id]);
    }
    dismissTimersRef.current[banner.id] = window.setTimeout(() => {
      setBanners((prev) => prev.filter((item) => item.id !== banner.id));
      delete dismissTimersRef.current[banner.id];
    }, 20_000);
  };

  const dismissBanner = (id: string) => {
    if (dismissTimersRef.current[id]) {
      window.clearTimeout(dismissTimersRef.current[id]);
      delete dismissTimersRef.current[id];
    }
    setBanners((prev) => prev.filter((item) => item.id !== id));
  };

  useEffect(() => {
    return () => {
      for (const timerId of Object.values(dismissTimersRef.current)) {
        window.clearTimeout(timerId);
      }
      dismissTimersRef.current = {};
    };
  }, []);

  const prayerSchedule = usePrayerSchedule(now);
  const jakartaNow = useMemo(() => getJakartaNowParts(now), [now]);

  // Alarm A — Penanda Masuk Waktu Salat Wajib (Aktif di Semua Portal)
  useEffect(() => {
    const { prayers, minutesOfDay, dateKey, location } = prayerSchedule;
    for (const p of prayers) {
      const pMod = ((p.minutes % 1440) + 1440) % 1440;
      if (pMod === minutesOfDay) {
        const storageKey = `alhikam_alarm_salat_${dateKey}_${p.name.toLowerCase()}`;
        if (!hasTriggeredFlag(storageKey)) {
          markTriggeredFlag(storageKey);
          const message = `🕌 Telah Masuk Waktu Salat ${p.name} untuk Wilayah ${location.cityName} dan Sekitarnya`;
          void playPrayerEntryAlarm();
          enqueueBanner({
            id: storageKey,
            kind: 'salat',
            title: `Penanda Waktu Salat ${p.name}`,
            message,
          });
          showGrantedSystemNotification('Portal Pondok Pesantren Al-Hikam', message, storageKey);
        }
      }
    }
  }, [
    prayerSchedule.dateKey,
    prayerSchedule.minutesOfDay,
    prayerSchedule.location.cityName,
    prayerSchedule.prayers,
  ]);

  // Alarm B — Pengingat Jadwal Kegiatan & Mengaji (KHUSUS Portal Pengurus & Portal Asatidz)
  useEffect(() => {
    if (!isScheduleAlarmEligible || jadwalList.length === 0) return;

    const todaySchedules = jadwalList.filter((jp) => jp.hari === jakartaNow.hari);
    const newlyTriggered: Array<{
      key: string;
      message: string;
    }> = [];

    for (const jp of todaySchedules) {
      const parsed = parseJadwalTimeRange(jp.waktu);
      if (!parsed || parsed.startMinutes !== jakartaNow.minutesOfDay) continue;

      const storageKey = `alhikam_alarm_ngaji_${jakartaNow.dateKey}_${jp.id}`;
      if (hasTriggeredFlag(storageKey)) continue;

      markTriggeredFlag(storageKey);
      const hasKitab =
        Boolean(jp.kitab) &&
        jp.kitab.trim() !== '-' &&
        jp.kitab.trim().toLowerCase() !== jp.mataPelajaran.trim().toLowerCase();
      const kegiatanLabel = hasKitab ? `${jp.mataPelajaran} (${jp.kitab})` : jp.mataPelajaran;
      const pemateri = jp.ustadzNama?.trim() || 'Asatidz';
      const message = `📖 Waktunya Kegiatan/Mengaji: ${kegiatanLabel} — Pemateri: ${pemateri} (Pukul ${parsed.startTime} WIB)`;

      newlyTriggered.push({ key: storageKey, message });
    }

    if (newlyTriggered.length > 0) {
      void playScheduleChimeAlarm();
      for (const item of newlyTriggered) {
        enqueueBanner({
          id: item.key,
          kind: 'ngaji',
          title: 'Pengingat Jadwal Kegiatan & Mengaji',
          message: item.message,
        });
        showGrantedSystemNotification(
          'Pengingat Kegiatan Al-Hikam',
          item.message,
          item.key
        );
      }
    }
  }, [isScheduleAlarmEligible, jadwalList, jakartaNow.dateKey, jakartaNow.hari, jakartaNow.minutesOfDay]);

  if (banners.length === 0) return null;

  return (
    <div
      aria-live="assertive"
      className="fixed top-3 inset-x-3 sm:left-auto sm:right-4 sm:top-4 sm:w-full sm:max-w-md z-[10000] flex flex-col gap-2 pointer-events-none"
    >
      {banners.map((banner) => (
        <div
          key={banner.id}
          role="alert"
          className="pointer-events-auto rounded-2xl bg-[#0B3D2E] text-white border border-[#D4AF37]/75 shadow-2xl px-3.5 py-3 flex items-start gap-3 animate-modal-pop-in"
        >
          <div className="w-10 h-10 rounded-xl bg-[#06211A] border border-[#D4AF37]/50 flex items-center justify-center shrink-0 mt-0.5">
            <AlHikamEmblem size={28} variant="gold-on-dark" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-xs sm:text-sm font-bold text-[#FCEBA8] leading-snug">
              {banner.title}
            </p>
            <p className="text-xs text-emerald-50/95 mt-0.5 leading-relaxed">
              {banner.message}
            </p>
          </div>
          <button
            type="button"
            onClick={() => dismissBanner(banner.id)}
            aria-label="Tutup pengingat"
            className="p-1 rounded-lg text-emerald-100/75 hover:text-[#FCEBA8] hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
};

export default PortalAlarmMonitor;
