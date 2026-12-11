import { useEffect, useMemo, useState } from 'react';

export interface PrayerLocationInfo {
  lat: number;
  lng: number;
  cityName: string;
  tzOffsetHours: number;
  tzLabel: 'WIB' | 'WITA' | 'WIT';
  source: 'gps' | 'cached' | 'default';
  updatedAt: number;
}

export type WajibPrayerName = 'Subuh' | 'Dzuhur' | 'Ashar' | 'Maghrib' | 'Isya';

export interface PrayerTimeEntry {
  name: WajibPrayerName;
  minutes: number;
  timeStr: string;
}

export interface PrayerActiveAlert {
  name: WajibPrayerName;
  city: string;
  minutesSince: number;
}

export interface PrayerUpcomingAlert {
  name: WajibPrayerName;
  city: string;
  timeColonStr: string;
  tzLabel: 'WIB' | 'WITA' | 'WIT';
  minutesUntil: number;
}

export interface PrayerScheduleResult {
  location: PrayerLocationInfo;
  prayers: PrayerTimeEntry[];
  terbitStr: string;
  nextPrayer: PrayerTimeEntry;
  countdownLabel: string;
  activeAlert: PrayerActiveAlert | null;
  upcomingAlert: PrayerUpcomingAlert | null;
  dateKey: string;
  minutesOfDay: number;
}

export const DEFAULT_ALHIKAM_LOCATION: PrayerLocationInfo = {
  lat: -7.0439,
  lng: 112.7419,
  cityName: 'Kemayoran, Bangkalan',
  tzOffsetHours: 7,
  tzLabel: 'WIB',
  source: 'default',
  updatedAt: 0,
};

const LOCATION_CACHE_KEY = 'alhikam_prayer_location_v1';
const SCHEDULE_CACHE_KEY = 'alhikam_prayer_schedule_v1';
const LOCATION_CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 jam

interface IndonesianCityRef {
  name: string;
  lat: number;
  lng: number;
  tz: 7 | 8 | 9;
}

const INDONESIAN_CITIES: IndonesianCityRef[] = [
  { name: 'Kemayoran, Bangkalan', lat: -7.0439, lng: 112.7419, tz: 7 },
  { name: 'Kab. Bangkalan', lat: -7.045, lng: 112.735, tz: 7 },
  { name: 'Kab. Sampang', lat: -7.1872, lng: 113.2394, tz: 7 },
  { name: 'Kab. Pamekasan', lat: -7.1568, lng: 113.4746, tz: 7 },
  { name: 'Kab. Sumenep', lat: -7.0167, lng: 113.8667, tz: 7 },
  { name: 'Kota Surabaya', lat: -7.2575, lng: 112.7521, tz: 7 },
  { name: 'Kab. Sidoarjo', lat: -7.4478, lng: 112.7183, tz: 7 },
  { name: 'Kab. Gresik', lat: -7.1566, lng: 112.6555, tz: 7 },
  { name: 'Kab. Lamongan', lat: -7.1189, lng: 112.4167, tz: 7 },
  { name: 'Kab. Jombang', lat: -7.5468, lng: 112.2331, tz: 7 },
  { name: 'Kota Malang', lat: -7.9666, lng: 112.6326, tz: 7 },
  { name: 'Kota Kediri', lat: -7.848, lng: 112.0178, tz: 7 },
  { name: 'Kab. Pasuruan', lat: -7.6453, lng: 112.9075, tz: 7 },
  { name: 'Kab. Probolinggo', lat: -7.7543, lng: 113.2159, tz: 7 },
  { name: 'Kab. Jember', lat: -8.1724, lng: 113.7007, tz: 7 },
  { name: 'Kab. Banyuwangi', lat: -8.2192, lng: 114.3691, tz: 7 },
  { name: 'Kota Madiun', lat: -7.6298, lng: 111.5239, tz: 7 },
  { name: 'Kota Surakarta', lat: -7.5755, lng: 110.8243, tz: 7 },
  { name: 'Kota Yogyakarta', lat: -7.7956, lng: 110.3695, tz: 7 },
  { name: 'Kota Semarang', lat: -6.9667, lng: 110.4167, tz: 7 },
  { name: 'Kota Bandung', lat: -6.9175, lng: 107.6191, tz: 7 },
  { name: 'Kota Bogor', lat: -6.5971, lng: 106.806, tz: 7 },
  { name: 'Kota Bekasi', lat: -6.2383, lng: 106.9756, tz: 7 },
  { name: 'Kota Depok', lat: -6.4025, lng: 106.7942, tz: 7 },
  { name: 'Kota Tangerang', lat: -6.1702, lng: 106.6403, tz: 7 },
  { name: 'DKI Jakarta', lat: -6.2088, lng: 106.8456, tz: 7 },
  { name: 'Kota Serang', lat: -6.12, lng: 106.1503, tz: 7 },
  { name: 'Kota Cirebon', lat: -6.7063, lng: 108.557, tz: 7 },
  { name: 'Kota Bandar Lampung', lat: -5.4292, lng: 105.261, tz: 7 },
  { name: 'Kota Palembang', lat: -2.9761, lng: 104.7754, tz: 7 },
  { name: 'Kota Jambi', lat: -1.6101, lng: 103.6131, tz: 7 },
  { name: 'Kota Pekanbaru', lat: 0.5071, lng: 101.4478, tz: 7 },
  { name: 'Kota Padang', lat: -0.9471, lng: 100.4172, tz: 7 },
  { name: 'Kota Medan', lat: 3.5952, lng: 98.6722, tz: 7 },
  { name: 'Kota Banda Aceh', lat: 5.5483, lng: 95.3238, tz: 7 },
  { name: 'Kota Pontianak', lat: -0.0263, lng: 109.3425, tz: 7 },
  { name: 'Kota Palangka Raya', lat: -2.2136, lng: 113.9108, tz: 7 },
  { name: 'Kota Banjarmasin', lat: -3.3194, lng: 114.5908, tz: 8 },
  { name: 'Kota Balikpapan', lat: -1.2379, lng: 116.8529, tz: 8 },
  { name: 'Kota Samarinda', lat: -0.5022, lng: 117.1536, tz: 8 },
  { name: 'Kota Denpasar', lat: -8.6705, lng: 115.2126, tz: 8 },
  { name: 'Kota Mataram', lat: -8.5833, lng: 116.1167, tz: 8 },
  { name: 'Kota Kupang', lat: -10.1772, lng: 123.607, tz: 8 },
  { name: 'Kota Makassar', lat: -5.1477, lng: 119.4327, tz: 8 },
  { name: 'Kota Palu', lat: -0.8917, lng: 119.8707, tz: 8 },
  { name: 'Kota Kendari', lat: -3.9985, lng: 122.513, tz: 8 },
  { name: 'Kota Gorontalo', lat: 0.5435, lng: 123.0568, tz: 8 },
  { name: 'Kota Manado', lat: 1.4748, lng: 124.8421, tz: 8 },
  { name: 'Kota Ambon', lat: -3.6954, lng: 128.1814, tz: 9 },
  { name: 'Kota Ternate', lat: 0.7893, lng: 127.377, tz: 9 },
  { name: 'Kota Sorong', lat: -0.8762, lng: 131.2558, tz: 9 },
  { name: 'Kota Jayapura', lat: -2.5916, lng: 140.669, tz: 9 },
];

function degToRad(d: number): number {
  return (d * Math.PI) / 180;
}

function radToDeg(r: number): number {
  return (r * 180) / Math.PI;
}

function fixAngle(a: number): number {
  const res = a - 360 * Math.floor(a / 360);
  return res < 0 ? res + 360 : res;
}

function fixHour(h: number): number {
  const res = h - 24 * Math.floor(h / 24);
  return res < 0 ? res + 24 : res;
}

function inferIndonesianTimezone(lat: number, lng: number, fallbackCityTz?: 7 | 8 | 9): {
  tzOffsetHours: number;
  tzLabel: 'WIB' | 'WITA' | 'WIT';
} {
  // Jika berada dalam wilayah kepulauan Indonesia
  if (lat >= -11.5 && lat <= 6.5 && lng >= 94.5 && lng <= 141.5) {
    const tz = fallbackCityTz ?? (lng >= 125.2 ? 9 : lng >= 114.4 ? 8 : 7);
    return {
      tzOffsetHours: tz,
      tzLabel: tz === 9 ? 'WIT' : tz === 8 ? 'WITA' : 'WIB',
    };
  }
  const offsetHours = -new Date().getTimezoneOffset() / 60;
  return {
    tzOffsetHours: Number.isFinite(offsetHours) ? offsetHours : 7,
    tzLabel: offsetHours === 9 ? 'WIT' : offsetHours === 8 ? 'WITA' : 'WIB',
  };
}

function findNearestIndonesianCity(lat: number, lng: number): {
  city: IndonesianCityRef;
  distSq: number;
} {
  let best = INDONESIAN_CITIES[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const c of INDONESIAN_CITIES) {
    const dLat = c.lat - lat;
    const dLng = c.lng - lng;
    const d = dLat * dLat + dLng * dLng;
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return { city: best, distSq: bestDist };
}

function getJulianDate(year: number, month: number, day: number): number {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + b - 1524.5;
}

function sunPosition(jd: number): { decl: number; eqTime: number } {
  const D = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * D);
  const q = fixAngle(280.459 + 0.98564736 * D);
  const L = fixAngle(q + 1.915 * Math.sin(degToRad(g)) + 0.02 * Math.sin(degToRad(2 * g)));
  const e = 23.439 - 0.00000036 * D;
  const RA = radToDeg(Math.atan2(Math.cos(degToRad(e)) * Math.sin(degToRad(L)), Math.cos(degToRad(L)))) / 15;
  const eqTime = q / 15 - fixHour(RA);
  const decl = radToDeg(Math.asin(Math.sin(degToRad(e)) * Math.sin(degToRad(L))));
  return { decl, eqTime };
}

function sunAngleHourOffset(lat: number, decl: number, angleDeg: number): number {
  const num = -Math.sin(degToRad(angleDeg)) - Math.sin(degToRad(lat)) * Math.sin(degToRad(decl));
  const den = Math.cos(degToRad(lat)) * Math.cos(degToRad(decl));
  const cosVal = Math.max(-0.9999, Math.min(0.9999, num / den));
  return radToDeg(Math.acos(cosVal)) / 15;
}

function asharHourOffset(lat: number, decl: number): number {
  const shadowFactor = 1; // Mazhab Syafi'i (standar Kemenag RI)
  const angle = -radToDeg(Math.atan(1 / (shadowFactor + Math.tan(degToRad(Math.abs(lat - decl))))));
  return sunAngleHourOffset(lat, decl, angle);
}

function hoursToRoundedMinutes(hours: number, ihtiyatMinutes: number): number {
  const normalized = fixHour(hours);
  return Math.round(normalized * 60) + ihtiyatMinutes;
}

export function formatMinutesDot(totalMinutes: number): string {
  const mod = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(mod / 60);
  const m = mod % 60;
  return `${String(h).padStart(2, '0')}.${String(m).padStart(2, '0')}`;
}

export function formatMinutesColon(totalMinutes: number): string {
  const mod = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(mod / 60);
  const m = mod % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getDatePartsInTz(now: Date, tzOffsetHours: number): {
  year: number;
  month: number;
  day: number;
  dateKey: string;
  minutesOfDay: number;
} {
  const shifted = new Date(now.getTime() + tzOffsetHours * 3600_000);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    year,
    month,
    day,
    dateKey,
    minutesOfDay: hour * 60 + minute,
  };
}

/**
 * Menghitung jadwal waktu salat harian sesuai standar hisab Kemenag RI:
 * - Subuh: sudut matahari -20° + ihtiyat 2 menit
 * - Terbit: sudut matahari -0.833° - 2 menit
 * - Dzuhur: kulminasi matahari + ihtiyat 2 menit
 * - Ashar: Syafi'i (panjang bayangan 1x) + ihtiyat 2 menit
 * - Maghrib: sudut matahari -0.833° + ihtiyat 2 menit
 * - Isya: sudut matahari -18° + ihtiyat 2 menit
 */
export function computeKemenagPrayerTimes(
  now: Date,
  location: PrayerLocationInfo
): {
  prayers: PrayerTimeEntry[];
  terbitStr: string;
  minutesOfDay: number;
  dateKey: string;
} {
  const parts = getDatePartsInTz(now, location.tzOffsetHours);
  const jd = getJulianDate(parts.year, parts.month, parts.day) - location.lng / (15 * 24);

  // Gunakan pendekatan tengah hari lokal untuk posisi matahari yang akurat
  const { decl: declNoon, eqTime: eqNoon } = sunPosition(jd + 0.5);
  const transit = 12 + location.tzOffsetHours - location.lng / 15 - eqNoon;

  const { decl: declSubuh, eqTime: eqSubuh } = sunPosition(jd + 0.18);
  const transitSubuh = 12 + location.tzOffsetHours - location.lng / 15 - eqSubuh;
  const subuhHours = transitSubuh - sunAngleHourOffset(location.lat, declSubuh, 20);
  const terbitHours = transitSubuh - sunAngleHourOffset(location.lat, declSubuh, 0.833);

  const { decl: declAsr, eqTime: eqAsr } = sunPosition(jd + 0.63);
  const transitAsr = 12 + location.tzOffsetHours - location.lng / 15 - eqAsr;
  const asharHours = transitAsr + asharHourOffset(location.lat, declAsr);

  const { decl: declMaghrib, eqTime: eqMaghrib } = sunPosition(jd + 0.75);
  const transitMaghrib = 12 + location.tzOffsetHours - location.lng / 15 - eqMaghrib;
  const maghribHours = transitMaghrib + sunAngleHourOffset(location.lat, declMaghrib, 0.833);
  const isyaHours = transitMaghrib + sunAngleHourOffset(location.lat, declMaghrib, 18);

  // Dzuhur memakai transit tengah hari
  void declNoon;

  const subuhMin = hoursToRoundedMinutes(subuhHours, 2);
  const terbitMin = hoursToRoundedMinutes(terbitHours, -2);
  const dzuhurMin = hoursToRoundedMinutes(transit, 2);
  const asharMin = hoursToRoundedMinutes(asharHours, 2);
  const maghribMin = hoursToRoundedMinutes(maghribHours, 2);
  const isyaMin = hoursToRoundedMinutes(isyaHours, 2);

  return {
    prayers: [
      { name: 'Subuh', minutes: subuhMin, timeStr: formatMinutesDot(subuhMin) },
      { name: 'Dzuhur', minutes: dzuhurMin, timeStr: formatMinutesDot(dzuhurMin) },
      { name: 'Ashar', minutes: asharMin, timeStr: formatMinutesDot(asharMin) },
      { name: 'Maghrib', minutes: maghribMin, timeStr: formatMinutesDot(maghribMin) },
      { name: 'Isya', minutes: isyaMin, timeStr: formatMinutesDot(isyaMin) },
    ],
    terbitStr: formatMinutesDot(terbitMin),
    minutesOfDay: parts.minutesOfDay,
    dateKey: parts.dateKey,
  };
}

function readCachedLocation(): PrayerLocationInfo | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(LOCATION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PrayerLocationInfo>;
    if (
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number' &&
      typeof parsed.cityName === 'string' &&
      parsed.cityName.trim()
    ) {
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        cityName: parsed.cityName,
        tzOffsetHours: typeof parsed.tzOffsetHours === 'number' ? parsed.tzOffsetHours : 7,
        tzLabel: parsed.tzLabel === 'WITA' || parsed.tzLabel === 'WIT' ? parsed.tzLabel : 'WIB',
        source: parsed.source === 'gps' ? 'cached' : parsed.source ?? 'cached',
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveCachedLocation(loc: PrayerLocationInfo): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(LOCATION_CACHE_KEY, JSON.stringify(loc));
  } catch {
    // Abaikan kuota penuh
  }
}

function saveCachedSchedule(
  dateKey: string,
  location: PrayerLocationInfo,
  prayers: PrayerTimeEntry[],
  terbitStr: string
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      SCHEDULE_CACHE_KEY,
      JSON.stringify({
        dateKey,
        cityName: location.cityName,
        tzLabel: location.tzLabel,
        prayers,
        terbitStr,
      })
    );
  } catch {
    // Abaikan kuota penuh
  }
}

function cleanIndonesianCityName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return '';
  return trimmed
    .replace(/^Kabupaten\s+/i, 'Kab. ')
    .replace(/^Regency\s+/i, 'Kab. ')
    .replace(/^City of\s+/i, 'Kota ');
}

export function usePrayerSchedule(now: Date): PrayerScheduleResult {
  const [location, setLocation] = useState<PrayerLocationInfo>(() => {
    return readCachedLocation() ?? DEFAULT_ALHIKAM_LOCATION;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) return;

    const cached = readCachedLocation();
    const cacheFresh =
      cached &&
      cached.source !== 'default' &&
      Date.now() - cached.updatedAt < LOCATION_CACHE_TTL_MS;

    if (cacheFresh) {
      return;
    }

    let cancelled = false;

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (cancelled) return;
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

        const nearest = findNearestIndonesianCity(lat, lng);
        const tzInfo = inferIndonesianTimezone(
          lat,
          lng,
          nearest.distSq < 9 ? nearest.city.tz : undefined
        );

        // Jika koordinat sangat dekat Al-Hikam Kemayoran (< ~2.5 km), tampilkan Kemayoran, Bangkalan
        const distToAlHikam =
          Math.pow(lat - DEFAULT_ALHIKAM_LOCATION.lat, 2) +
          Math.pow(lng - DEFAULT_ALHIKAM_LOCATION.lng, 2);
        const initialCityName =
          distToAlHikam < 0.0006 ? DEFAULT_ALHIKAM_LOCATION.cityName : nearest.city.name;

        const resolved: PrayerLocationInfo = {
          lat,
          lng,
          cityName: initialCityName,
          tzOffsetHours: tzInfo.tzOffsetHours,
          tzLabel: tzInfo.tzLabel,
          source: 'gps',
          updatedAt: Date.now(),
        };

        setLocation(resolved);
        saveCachedLocation(resolved);

        // Perhalus nama kota/kabupaten lewat reverse geocode ringan tanpa menghalangi render
        if (distToAlHikam >= 0.0006 && typeof fetch === 'function') {
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timeoutId = window.setTimeout(() => controller?.abort(), 4500);
          void fetch(
            `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
              lat.toFixed(4)
            )}&longitude=${encodeURIComponent(lng.toFixed(4))}&localityLanguage=id`,
            { signal: controller?.signal }
          )
            .then((r) => (r.ok ? r.json() : null))
            .then(
              (
                data: {
                  city?: string;
                  locality?: string;
                  principalSubdivision?: string;
                } | null
              ) => {
                if (cancelled || !data) return;
                const cityCandidate = cleanIndonesianCityName(
                  data.city || data.locality || ''
                );
                if (cityCandidate) {
                  const refined: PrayerLocationInfo = {
                    ...resolved,
                    cityName: cityCandidate,
                    updatedAt: Date.now(),
                  };
                  setLocation(refined);
                  saveCachedLocation(refined);
                }
              }
            )
            .catch(() => {
              // Tetap gunakan nama kota terdekat offline jika jaringan gagal
            })
            .finally(() => {
              window.clearTimeout(timeoutId);
            });
        }
      },
      () => {
        // Fallback otomatis ke Pondok Pesantren Al-Hikam Kemayoran, Bangkalan jika izin ditolak / GPS mati
        const fallback: PrayerLocationInfo = {
          ...DEFAULT_ALHIKAM_LOCATION,
          source: 'default',
          updatedAt: Date.now(),
        };
        if (!cancelled && !readCachedLocation()) {
          setLocation(fallback);
        }
      },
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 600_000,
      }
    );

    return () => {
      cancelled = true;
    };
  }, []);

  const minuteStamp = Math.floor(now.getTime() / 60_000);

  const computed = useMemo(() => {
    return computeKemenagPrayerTimes(new Date(minuteStamp * 60_000), location);
  }, [minuteStamp, location]);

  useEffect(() => {
    saveCachedSchedule(computed.dateKey, location, computed.prayers, computed.terbitStr);
  }, [computed.dateKey, computed.prayers, computed.terbitStr, location]);

  return useMemo(() => {
    const { prayers, terbitStr, minutesOfDay, dateKey } = computed;

    let activeAlert: PrayerActiveAlert | null = null;
    for (const p of prayers) {
      const pMod = ((p.minutes % 1440) + 1440) % 1440;
      const since = (minutesOfDay - pMod + 1440) % 1440;
      if (since >= 0 && since <= 30) {
        activeAlert = {
          name: p.name,
          city: location.cityName,
          minutesSince: since,
        };
        break;
      }
    }

    let upcomingAlert: PrayerUpcomingAlert | null = null;
    if (!activeAlert) {
      for (const p of prayers) {
        const pMod = ((p.minutes % 1440) + 1440) % 1440;
        const until = (pMod - minutesOfDay + 1440) % 1440;
        if (until >= 1 && until <= 10) {
          upcomingAlert = {
            name: p.name,
            city: location.cityName,
            timeColonStr: formatMinutesColon(p.minutes),
            tzLabel: location.tzLabel,
            minutesUntil: until,
          };
          break;
        }
      }
    }

    const upcoming = prayers.find((p) => p.minutes > minutesOfDay);
    const nextPrayer = upcoming ?? prayers[0];
    const diffMinutes = upcoming
      ? upcoming.minutes - minutesOfDay
      : 1440 - minutesOfDay + prayers[0].minutes;
    const hRem = Math.floor(diffMinutes / 60);
    const mRem = diffMinutes % 60;
    const countdownLabel = hRem > 0 ? `${hRem}j ${mRem}m lagi` : `${mRem}m lagi`;

    return {
      location,
      prayers,
      terbitStr,
      nextPrayer,
      countdownLabel,
      activeAlert,
      upcomingAlert,
      dateKey,
      minutesOfDay,
    };
  }, [computed, location]);
}
