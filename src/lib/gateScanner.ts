import jsQR from 'jsqr';
import type { SantriRecord } from '../shared/types';
import { compareFaceDescriptors } from './faceBiometric';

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

/**
 * Mencocokkan string hasil pindai QR dengan profil santri (mendukung qrCodeToken, NIS, ID, atau JSON/URL).
 */
export function matchQrToSantri(rawQr: string, santriList: SantriRecord[]): SantriRecord | null {
  const cleaned = rawQr.trim();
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
      return s;
    }
  }
  // 2. Kecocokan NIS
  for (const s of santriList) {
    if (s.nis && normalizedSet.has(normalizeLookupKey(s.nis))) {
      return s;
    }
  }
  // 3. Kecocokan ID santri
  for (const s of santriList) {
    if (s.id && normalizedSet.has(normalizeLookupKey(s.id))) {
      return s;
    }
  }

  return null;
}

export interface MultiFaceMatchResult {
  santri: SantriRecord;
  score: number;
}

/**
 * Mencari kecocokan wajah terbaik di antara seluruh santri yang sudah mendaftarkan wajah.
 */
export function findBestFaceMatch(
  descriptor: number[],
  santriList: SantriRecord[]
): MultiFaceMatchResult | null {
  const enrolled = santriList.filter(
    (s) => s.faceEnrolled && Array.isArray(s.faceDescriptor) && s.faceDescriptor.length > 0
  );
  if (enrolled.length === 0) return null;

  let best: MultiFaceMatchResult | null = null;
  let secondScore = 0;

  for (const s of enrolled) {
    const res = compareFaceDescriptors(descriptor, s.faceDescriptor!);
    if (!best || res.score > best.score) {
      secondScore = best?.score ?? 0;
      best = { santri: s, score: res.score };
    } else if (res.score > secondScore) {
      secondScore = res.score;
    }
  }

  if (!best || best.score < 77) return null;
  if (enrolled.length > 1 && best.score < 84 && best.score - secondScore < 3) {
    return null;
  }
  return best;
}
