export const EXPECTED_FACE_DESCRIPTOR_LENGTH = 64;
export const FACE_MATCH_MIN_COSINE = 0.68;
export const FACE_MATCH_MIN_SCORE = 84; // round(((0.68 + 1) / 2) * 100)
export const FACE_MATCH_MIN_MARGIN = 6; // jarak skor minimum antara kandidat #1 vs #2

export interface FaceCaptureQuality {
  ok: boolean;
  reason: string | null;
  edgeEnergy: number;
  lumaStdDev: number;
  centerContrastRatio: number;
}

export interface FaceCaptureResult {
  descriptor: number[];
  thumbnail: string;
  averageLuminance: number;
  contrastSpread: number;
  lumaStdDev: number;
  edgeEnergy: number;
  centerContrastRatio: number;
  quality: FaceCaptureQuality;
}

export interface FaceMatchResult {
  score: number;
  cosine: number;
  distance: number;
  matched: boolean;
}

/**
 * Validasi ketat deskriptor wajah sebelum dipakai pencocokan atau disimpan.
 */
export function isValidFaceDescriptorStrict(
  value: unknown,
  expectedLength: number = EXPECTED_FACE_DESCRIPTOR_LENGTH
): value is number[] {
  if (!Array.isArray(value) || value.length !== expectedLength) {
    return false;
  }
  let sumSq = 0;
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    const n = value[i];
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 2) {
      return false;
    }
    sum += n;
    sumSq += n * n;
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm < 0.2) {
    return false;
  }
  const mean = sum / value.length;
  const variance = Math.max(0, sumSq / value.length - mean * mean);
  return Math.sqrt(variance) >= 0.01;
}

/**
 * Mengevaluasi quality gate frame kamera (pencahayaan, kontras, ketajaman, dan keterpusatan ROI)
 * untuk mencegah frame kosong, terlalu gelap, blur ekstrem, atau wajah terpotong di tepi bingkai.
 */
export function evaluateFaceCaptureQuality(params: {
  averageLuminance: number;
  contrastSpread: number;
  lumaStdDev: number;
  edgeEnergy: number;
  centerContrastRatio: number;
  descriptor: number[];
}): FaceCaptureQuality {
  const {
    averageLuminance,
    contrastSpread,
    lumaStdDev,
    edgeEnergy,
    centerContrastRatio,
    descriptor,
  } = params;

  if (!isValidFaceDescriptorStrict(descriptor)) {
    return {
      ok: false,
      reason: 'Format deskriptor wajah tidak valid.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
    };
  }
  if (averageLuminance < 35) {
    return {
      ok: false,
      reason: 'Pencahayaan terlalu gelap.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
    };
  }
  if (averageLuminance > 225) {
    return {
      ok: false,
      reason: 'Gambar terlalu terang / silau.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
    };
  }
  if (contrastSpread < 38 || lumaStdDev < 10) {
    return {
      ok: false,
      reason: 'Gambar terlalu datar atau buram.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
    };
  }
  if (edgeEnergy < 3.2) {
    return {
      ok: false,
      reason: 'Detail wajah kurang jelas / kabur.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
    };
  }
  // Tolak frame yang kontrasnya hanya menumpuk di tepi (indikasi wajah terpotong/kosong di tengah)
  if (centerContrastRatio < 0.32) {
    return {
      ok: false,
      reason: 'Wajah tidak utuh di tengah bingkai.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
    };
  }

  return {
    ok: true,
    reason: null,
    edgeEnergy,
    lumaStdDev,
    centerContrastRatio,
  };
}

/**
 * Mengekstrak thumbnail terkompresi (160x160 JPEG) dan deskriptor wajah ringan (64 fitur
 * pencahayaan + gradien lokal ternormalisasi L2 dari area tengah bingkai kamera).
 */
export function extractFaceCaptureFromVideo(
  video: HTMLVideoElement,
  scratch?: { thumbCanvas?: HTMLCanvasElement | null; roiCanvas?: HTMLCanvasElement | null }
): FaceCaptureResult {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    throw new Error('Aliran kamera belum siap. Tunggu sesaat lalu coba lagi.');
  }

  const squareSize = Math.min(vw, vh);
  const sx = Math.floor((vw - squareSize) / 2);
  const sy = Math.floor((vh - squareSize) / 2);

  // 1. Thumbnail terkompresi 160x160 (~6-14 KB)
  const thumbCanvas = scratch?.thumbCanvas ?? document.createElement('canvas');
  if (thumbCanvas.width !== 160 || thumbCanvas.height !== 160) {
    thumbCanvas.width = 160;
    thumbCanvas.height = 160;
  }
  const thumbCtx = thumbCanvas.getContext('2d');
  if (!thumbCtx) {
    throw new Error('Canvas tidak didukung pada peramban ini.');
  }
  thumbCtx.clearRect(0, 0, 160, 160);
  thumbCtx.drawImage(video, sx, sy, squareSize, squareSize, 0, 0, 160, 160);
  const thumbnail = thumbCanvas.toDataURL('image/jpeg', 0.72);

  // 2. ROI wajah tengah (64% area tengah) pada grid 16x16 untuk deskriptor ringan 64-dimensi
  const roiSize = Math.max(32, Math.floor(squareSize * 0.64));
  const rx = Math.floor((vw - roiSize) / 2);
  const ry = Math.floor((vh - roiSize) / 2);

  const roiCanvas = scratch?.roiCanvas ?? document.createElement('canvas');
  if (roiCanvas.width !== 16 || roiCanvas.height !== 16) {
    roiCanvas.width = 16;
    roiCanvas.height = 16;
  }
  const roiCtx = roiCanvas.getContext('2d', { willReadFrequently: true });
  if (!roiCtx) {
    throw new Error('Gagal memproses piksel kamera.');
  }
  roiCtx.clearRect(0, 0, 16, 16);
  roiCtx.drawImage(video, rx, ry, roiSize, roiSize, 0, 0, 16, 16);
  const { data } = roiCtx.getImageData(0, 0, 16, 16);

  const luma = new Float32Array(256);
  let totalLum = 0;
  let totalLumSq = 0;
  let minLum = 255;
  let maxLum = 0;

  for (let i = 0; i < 256; i++) {
    const p = i * 4;
    const y = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    luma[i] = y;
    totalLum += y;
    totalLumSq += y * y;
    if (y < minLum) minLum = y;
    if (y > maxLum) maxLum = y;
  }

  const averageLuminance = totalLum / 256;
  const contrastSpread = maxLum - minLum;
  const lumaStdDev = Math.sqrt(Math.max(0, totalLumSq / 256 - averageLuminance * averageLuminance));

  // Hitung ketajaman tepi lokal (rata-rata gradien piksel bertetangga) & rasio varians area tengah vs tepi
  let edgeSum = 0;
  let edgeCount = 0;
  let centerSum = 0;
  let centerSumSq = 0;
  let centerCount = 0;
  let borderSum = 0;
  let borderSumSq = 0;
  let borderCount = 0;

  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const val = luma[y * 16 + x];
      if (x < 15) {
        edgeSum += Math.abs(val - luma[y * 16 + (x + 1)]);
        edgeCount += 1;
      }
      if (y < 15) {
        edgeSum += Math.abs(val - luma[(y + 1) * 16 + x]);
        edgeCount += 1;
      }
      const isCenter = x >= 3 && x <= 12 && y >= 3 && y <= 12;
      if (isCenter) {
        centerSum += val;
        centerSumSq += val * val;
        centerCount += 1;
      } else {
        borderSum += val;
        borderSumSq += val * val;
        borderCount += 1;
      }
    }
  }

  const edgeEnergy = edgeCount > 0 ? edgeSum / edgeCount : 0;
  const centerMean = centerCount > 0 ? centerSum / centerCount : 0;
  const centerStd = Math.sqrt(Math.max(0, centerSumSq / (centerCount || 1) - centerMean * centerMean));
  const borderMean = borderCount > 0 ? borderSum / borderCount : 0;
  const borderStd = Math.sqrt(Math.max(0, borderSumSq / (borderCount || 1) - borderMean * borderMean));
  const centerContrastRatio = borderStd > 1 ? centerStd / borderStd : centerStd > 4 ? 1 : 0;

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

  const quality = evaluateFaceCaptureQuality({
    averageLuminance,
    contrastSpread,
    lumaStdDev,
    edgeEnergy,
    centerContrastRatio,
    descriptor,
  });

  return {
    descriptor,
    thumbnail,
    averageLuminance,
    contrastSpread,
    lumaStdDev,
    edgeEnergy,
    centerContrastRatio,
    quality,
  };
}

/**
 * Membandingkan dua deskriptor wajah menggunakan cosine similarity dengan validasi ketat.
 */
export function compareFaceDescriptors(a: number[], b: number[]): FaceMatchResult {
  if (!isValidFaceDescriptorStrict(a) || !isValidFaceDescriptorStrict(b)) {
    return { score: 0, cosine: 0, distance: 1, matched: false };
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!denom || !Number.isFinite(denom)) {
    return { score: 0, cosine: 0, distance: 1, matched: false };
  }

  const cosine = Math.max(-1, Math.min(1, dot / denom));
  const distance = Number(Math.max(0, 1 - cosine).toFixed(4));
  const score = Math.round(Math.max(0, Math.min(100, ((cosine + 1) / 2) * 100)));
  return {
    score,
    cosine: Number(cosine.toFixed(4)),
    distance,
    matched: cosine >= FACE_MATCH_MIN_COSINE && score >= FACE_MATCH_MIN_SCORE,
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
