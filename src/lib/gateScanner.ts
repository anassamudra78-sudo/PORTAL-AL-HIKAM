import jsQR from 'jsqr';
import type { SantriRecord } from '../shared/types';
import {
  compareCaptureAgainstSantriSamples,
  FACE_MATCH_MAX_DISTANCE,
  FACE_MATCH_MIN_MARGIN_DISTANCE,
  getNormalizedSamplesForSantri,
  isValidFaceDescriptorStrict,
} from './faceBiometric';

export type GateToneKind = 'success' | 'lock' | 'error';

/**
 * Memainkan nada konfirmasi Web Audio yang ringan saat pemindaian berhasil atau mengunci data.
 */
export function playGateTone(kind: GateToneKind): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const scheduleBeep = (freq: number, startOffset: number, duration: number, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'error' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (kind === 'success') {
      scheduleBeep(880, 0, 0.11, 0.14);
      scheduleBeep(1174.66, 0.12, 0.18, 0.16);
    } else if (kind === 'lock') {
      scheduleBeep(783.99, 0, 0.09, 0.12);
      scheduleBeep(1046.5, 0.1, 0.14, 0.14);
    } else {
      scheduleBeep(320, 0, 0.14, 0.12);
      scheduleBeep(240, 0.15, 0.18, 0.1);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 550);
  } catch {
    // Abaikan jika audio diblokir oleh kebijakan browser
  }
}

/**
 * Membaca QR code dari frame video aktif menggunakan jsQR (mendukung layar terang & gelap).
 */
export function decodeQrFromVideo(
  video: HTMLVideoElement,
  scratchCanvas?: HTMLCanvasElement | null
): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const maxDim = 640;
  const scale = Math.min(1, maxDim / Math.max(vw, vh));
  const targetW = Math.max(160, Math.round(vw * scale));
  const targetH = Math.max(160, Math.round(vh * scale));

  const canvas = scratchCanvas ?? document.createElement('canvas');
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, targetW, targetH);
  const imageData = ctx.getImageData(0, 0, targetW, targetH);
  const decoded = jsQR(imageData.data, targetW, targetH, {
    inversionAttempts: 'attemptBoth',
  });
  const text = decoded?.data?.trim();
  return text ? text : null;
}

function normalizeLookupKey(value: string): string {
  return value.trim().toLowerCase();
}

export interface IdentifierMatchResult {
  santri: SantriRecord;
  source: 'qr' | 'nis';
}

/**
 * Mencocokkan string QR/NIS secara deterministik (tanpa menebak dari indeks/substring):
 * 1) kecocokan persis qrCodeToken -> 'qr'
 * 2) kecocokan persis NIS atau ID -> 'nis'
 */
export function matchIdentifierToSantri(
  rawIdentifier: string,
  santriList: SantriRecord[]
): IdentifierMatchResult | null {
  const cleaned = rawIdentifier.trim();
  if (!cleaned) return null;

  const candidates = new Set<string>([cleaned]);

  // Jika QR berupa JSON payload
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      for (const key of ['qrCodeToken', 'token', 'nis', 'id', 'santriId']) {
        const val = parsed[key];
        if (typeof val === 'string' && val.trim()) {
          candidates.add(val.trim());
        }
      }
    } catch {
      // Bukan JSON valid
    }
  }

  // Jika QR berupa URL atau format terstruktur
  if (cleaned.includes('=') || cleaned.includes(':')) {
    try {
      const url = new URL(cleaned);
      for (const key of ['token', 'qr', 'qrCodeToken', 'nis', 'id']) {
        const val = url.searchParams.get(key);
        if (val && val.trim()) candidates.add(val.trim());
      }
    } catch {
      const parts = cleaned.split(/[:|]/).map((p) => p.trim()).filter(Boolean);
      for (const p of parts) candidates.add(p);
    }
  }

  const normalizedSet = new Set(Array.from(candidates).map(normalizeLookupKey));

  // 1. Prioritas kecocokan persis qrCodeToken
  for (const s of santriList) {
    if (s.qrCodeToken && normalizedSet.has(normalizeLookupKey(s.qrCodeToken))) {
      return { santri: s, source: 'qr' };
    }
  }
  // 2. Kecocokan NIS
  for (const s of santriList) {
    if (s.nis && normalizedSet.has(normalizeLookupKey(s.nis))) {
      return { santri: s, source: 'nis' };
    }
  }
  // 3. Kecocokan ID santri
  for (const s of santriList) {
    if (s.id && normalizedSet.has(normalizeLookupKey(s.id))) {
      return { santri: s, source: 'nis' };
    }
  }

  return null;
}

/**
 * Mencocokkan string hasil pindai QR dengan profil santri (mendukung qrCodeToken, NIS, ID, atau JSON/URL).
 */
export function matchQrToSantri(rawQr: string, santriList: SantriRecord[]): SantriRecord | null {
  return matchIdentifierToSantri(rawQr, santriList)?.santri ?? null;
}

export interface MultiFaceMatchResult {
  santri: SantriRecord;
  score: number;
  distance: number;
  margin: number; // selisih jarak Euclidean santri #2 - #1
  sampleCount: number;
}

export type FaceMatchOutcomeStatus = 'matched' | 'ambiguous' | 'unrecognized' | 'no_enrolled';

export interface FaceMatchEvaluation {
  status: FaceMatchOutcomeStatus;
  best: MultiFaceMatchResult | null;
  bestScore: number;
  secondScore: number;
  margin: number;
  distance: number;
}

/**
 * Evaluasi ketat kecocokan embedding neural 128-D terhadap santri terdaftar (multi-sampel per santri/NIS):
 * - Mengabaikan profil canvas lama (hanya membaca faceModelVersion === 'faceapi_neural_v1').
 * - Mengelompokkan sampel per santri sehingga margin jarak dihitung antar santri #1 vs #2.
 * - Wajib jarak Euclidean <= FACE_MATCH_MAX_DISTANCE dan margin >= FACE_MATCH_MIN_MARGIN_DISTANCE.
 */
export function evaluateBestFaceMatch(
  descriptor: number[],
  santriList: SantriRecord[]
): FaceMatchEvaluation {
  if (!isValidFaceDescriptorStrict(descriptor)) {
    return {
      status: 'unrecognized',
      best: null,
      bestScore: 0,
      secondScore: 0,
      margin: 0,
      distance: 2,
    };
  }

  const grouped = new Map<string, { santri: SantriRecord; sampleCount: number }>();
  for (const s of santriList) {
    if (!s.faceEnrolled) continue;
    const samples = getNormalizedSamplesForSantri(s);
    if (samples.length === 0) continue;
    const key = (s.nis || s.id).trim().toLowerCase();
    if (!grouped.has(key)) {
      grouped.set(key, { santri: s, sampleCount: samples.length });
    }
  }

  const enrolledGroups = Array.from(grouped.values());
  if (enrolledGroups.length === 0) {
    return {
      status: 'no_enrolled',
      best: null,
      bestScore: 0,
      secondScore: 0,
      margin: 0,
      distance: 2,
    };
  }

  let bestCandidate: {
    santri: SantriRecord;
    score: number;
    distance: number;
    sampleCount: number;
  } | null = null;
  let secondDistance = 2;
  let secondScore = 0;

  for (const entry of enrolledGroups) {
    const res = compareCaptureAgainstSantriSamples({ descriptor }, entry.santri);
    if (!bestCandidate || res.distance < bestCandidate.distance) {
      secondDistance = bestCandidate?.distance ?? 2;
      secondScore = bestCandidate?.score ?? 0;
      bestCandidate = {
        santri: entry.santri,
        score: res.score,
        distance: res.distance,
        sampleCount: entry.sampleCount,
      };
    } else if (res.distance < secondDistance) {
      secondDistance = res.distance;
      secondScore = res.score;
    }
  }

  if (!bestCandidate || bestCandidate.distance > FACE_MATCH_MAX_DISTANCE) {
    const distMargin =
      bestCandidate && enrolledGroups.length > 1
        ? Number((secondDistance - bestCandidate.distance).toFixed(4))
        : 0;
    return {
      status: 'unrecognized',
      best: null,
      bestScore: bestCandidate?.score ?? 0,
      secondScore,
      margin: distMargin,
      distance: bestCandidate?.distance ?? 2,
    };
  }

  const margin =
    enrolledGroups.length > 1
      ? Number((secondDistance - bestCandidate.distance).toFixed(4))
      : Number((1 - bestCandidate.distance).toFixed(4));

  if (enrolledGroups.length > 1 && margin < FACE_MATCH_MIN_MARGIN_DISTANCE) {
    return {
      status: 'ambiguous',
      best: null,
      bestScore: bestCandidate.score,
      secondScore,
      margin,
      distance: bestCandidate.distance,
    };
  }

  return {
    status: 'matched',
    best: {
      santri: bestCandidate.santri,
      score: bestCandidate.score,
      distance: bestCandidate.distance,
      margin,
      sampleCount: bestCandidate.sampleCount,
    },
    bestScore: bestCandidate.score,
    secondScore,
    margin,
    distance: bestCandidate.distance,
  };
}

/**
 * Mencari kecocokan wajah neural terbaik di antara seluruh santri yang sudah mendaftarkan wajah.
 */
export function findBestFaceMatch(
  descriptor: number[],
  santriList: SantriRecord[]
): MultiFaceMatchResult | null {
  const outcome = evaluateBestFaceMatch(descriptor, santriList);
  return outcome.status === 'matched' ? outcome.best : null;
}
