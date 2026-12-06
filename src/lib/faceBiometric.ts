export interface FaceCaptureResult {
  descriptor: number[];
  thumbnail: string;
  averageLuminance: number;
  contrastSpread: number;
}

export interface FaceMatchResult {
  score: number;
  matched: boolean;
}

/**
 * Mengekstrak thumbnail terkompresi (160x160 JPEG) dan deskriptor wajah ringan (64 fitur
 * pencahayaan + gradien lokal ternormalisasi L2 dari area tengah bingkai kamera).
 */
export function extractFaceCaptureFromVideo(video: HTMLVideoElement): FaceCaptureResult {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    throw new Error('Aliran kamera belum siap. Tunggu sesaat lalu coba lagi.');
  }

  const squareSize = Math.min(vw, vh);
  const sx = Math.floor((vw - squareSize) / 2);
  const sy = Math.floor((vh - squareSize) / 2);

  // 1. Thumbnail terkompresi 160x160 (~6-14 KB)
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 160;
  thumbCanvas.height = 160;
  const thumbCtx = thumbCanvas.getContext('2d');
  if (!thumbCtx) {
    throw new Error('Canvas tidak didukung pada peramban ini.');
  }
  thumbCtx.drawImage(video, sx, sy, squareSize, squareSize, 0, 0, 160, 160);
  const thumbnail = thumbCanvas.toDataURL('image/jpeg', 0.72);

  // 2. ROI wajah tengah (64% area tengah) pada grid 16x16 untuk deskriptor ringan 64-dimensi
  const roiSize = Math.max(32, Math.floor(squareSize * 0.64));
  const rx = Math.floor((vw - roiSize) / 2);
  const ry = Math.floor((vh - roiSize) / 2);

  const roiCanvas = document.createElement('canvas');
  roiCanvas.width = 16;
  roiCanvas.height = 16;
  const roiCtx = roiCanvas.getContext('2d');
  if (!roiCtx) {
    throw new Error('Gagal memproses piksel kamera.');
  }
  roiCtx.drawImage(video, rx, ry, roiSize, roiSize, 0, 0, 16, 16);
  const { data } = roiCtx.getImageData(0, 0, 16, 16);

  const luma = new Float32Array(256);
  let totalLum = 0;
  let minLum = 255;
  let maxLum = 0;

  for (let i = 0; i < 256; i++) {
    const p = i * 4;
    const y = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    luma[i] = y;
    totalLum += y;
    if (y < minLum) minLum = y;
    if (y > maxLum) maxLum = y;
  }

  const averageLuminance = totalLum / 256;
  const contrastSpread = maxLum - minLum;

  // Gabungkan blok 2x2 menjadi 8x8 = 64 nilai (rata-rata intensitas + gradien horizontal/vertikal)
  const rawVec: number[] = [];
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      const i00 = luma[by * 2 * 16 + bx * 2];
      const i01 = luma[by * 2 * 16 + (bx * 2 + 1)];
      const i10 = luma[(by * 2 + 1) * 16 + bx * 2];
      const i11 = luma[(by * 2 + 1) * 16 + (bx * 2 + 1)];
      const blockAvg = (i00 + i01 + i10 + i11) / 4;
      const horizDiff = (i01 + i11 - (i00 + i10)) * 0.35;
      const vertDiff = (i10 + i11 - (i00 + i01)) * 0.35;
      rawVec.push(blockAvg + horizDiff * 0.25 + vertDiff * 0.25);
    }
  }

  const mean = rawVec.reduce((acc, v) => acc + v, 0) / rawVec.length;
  const centered = rawVec.map((v) => v - mean);
  const norm = Math.sqrt(centered.reduce((acc, v) => acc + v * v, 0)) || 1;
  const descriptor = centered.map((v) => Number((v / norm).toFixed(4)));

  return {
    descriptor,
    thumbnail,
    averageLuminance,
    contrastSpread,
  };
}

/**
 * Membandingkan dua deskriptor wajah menggunakan cosine similarity.
 */
export function compareFaceDescriptors(a: number[], b: number[]): FaceMatchResult {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return { score: 0, matched: false };
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = Number(a[i]) || 0;
    const vb = Number(b[i]) || 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!denom) return { score: 0, matched: false };

  const cosine = dot / denom;
  const score = Math.round(Math.max(0, Math.min(100, ((cosine + 1) / 2) * 100)));
  return {
    score,
    matched: cosine >= 0.48,
  };
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Abaikan error saat menghentikan track yang sudah selesai
    }
  });
}
