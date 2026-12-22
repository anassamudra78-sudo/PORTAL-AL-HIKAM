export const EXPECTED_FACE_DESCRIPTOR_LENGTH = 128;
export const LEGACY_FACE_DESCRIPTOR_LENGTH = 64;
export const MAX_FACE_SAMPLES_PER_SANTRI = 4;
export const FACE_MATCH_MIN_COSINE = 0.68;
export const FACE_MATCH_MIN_SCORE = 84; // round(((0.68 + 1) / 2) * 100)
export const FACE_MATCH_MIN_MARGIN = 6; // jarak skor minimum antara kandidat santri #1 vs #2
export const FACE_MIN_DETECTION_SCORE = 55;
export const FACE_MIN_FRONTAL_SYMMETRY = 0.42;

export interface FaceCaptureQuality {
  ok: boolean;
  reason: string | null;
  edgeEnergy: number;
  lumaStdDev: number;
  centerContrastRatio: number;
  frontalSymmetry: number;
  detectionScore: number;
}

export interface FaceCaptureResult {
  descriptor: number[]; // 128-D L2-normalized local descriptor
  legacyDescriptor: number[]; // 64-D L2-normalized backward-compat descriptor
  thumbnail: string;
  averageLuminance: number;
  contrastSpread: number;
  lumaStdDev: number;
  edgeEnergy: number;
  centerContrastRatio: number;
  frontalSymmetry: number;
  detectionScore: number;
  quality: FaceCaptureQuality;
}

export interface FaceMatchResult {
  score: number;
  cosine: number;
  distance: number;
  matched: boolean;
  dimension: number;
}

/**
 * Normalisasi L2 vektor descriptor wajah agar stabil di berbagai kamera/pencahayaan.
 */
export function l2NormalizeVector(vector: number[]): number[] | null {
  if (!Array.isArray(vector) || vector.length === 0) return null;
  let sumSq = 0;
  for (let i = 0; i < vector.length; i++) {
    const n = vector[i];
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    sumSq += n * n;
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm < 1e-6) return null;
  return vector.map((n) => Number((n / norm).toFixed(4)));
}

/**
 * Validasi ketat deskriptor wajah (mendukung 128-D standar baru atau 64-D warisan)
 * sebelum dipakai pencocokan atau disimpan.
 */
export function isValidFaceDescriptorStrict(
  value: unknown,
  expectedLength?: number
): value is number[] {
  if (!Array.isArray(value)) return false;
  if (typeof expectedLength === 'number') {
    if (value.length !== expectedLength) return false;
  } else if (
    value.length !== EXPECTED_FACE_DESCRIPTOR_LENGTH &&
    value.length !== LEGACY_FACE_DESCRIPTOR_LENGTH
  ) {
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
 * Mengambil seluruh sampel descriptor valid milik satu santri (mendukung multi-sampel
 * lintas kamera/HP) dalam bentuk vektor L2-normalized.
 */
export function getNormalizedSamplesForSantri(santri: {
  faceDescriptor?: unknown;
  faceSamples?: unknown;
}): number[][] {
  const result: number[][] = [];
  const rawList: unknown[] = [];
  if (Array.isArray(santri.faceSamples)) {
    for (const s of santri.faceSamples) rawList.push(s);
  }
  if (santri.faceDescriptor) {
    rawList.push(santri.faceDescriptor);
  }

  for (const item of rawList) {
    if (!isValidFaceDescriptorStrict(item)) continue;
    const normalized = l2NormalizeVector(item);
    if (!normalized) continue;
    // Hindari duplikat sampel yang hampir identik dalam satu santri
    const isDup = result.some((existing) => {
      if (existing.length !== normalized.length) return false;
      let dot = 0;
      for (let i = 0; i < existing.length; i++) dot += existing[i] * normalized[i];
      return dot >= 0.998;
    });
    if (!isDup) {
      result.push(normalized);
    }
  }
  return result;
}

/**
 * Mengevaluasi quality gate frame kamera: resolusi minimum kotak wajah,
 * pencahayaan, kontras, ketajaman, keterpusatan ROI (tidak terpotong tepi),
 * dan simetri wajah menghadap lurus.
 */
export function evaluateFaceCaptureQuality(params: {
  frameMinDim?: number;
  averageLuminance: number;
  contrastSpread: number;
  lumaStdDev: number;
  edgeEnergy: number;
  centerContrastRatio: number;
  frontalSymmetry: number;
  descriptor: number[];
}): FaceCaptureQuality {
  const {
    frameMinDim = 160,
    averageLuminance,
    contrastSpread,
    lumaStdDev,
    edgeEnergy,
    centerContrastRatio,
    frontalSymmetry,
    descriptor,
  } = params;

  const sharpScore = Math.min(1, edgeEnergy / 10);
  const contrastScore = Math.min(1, contrastSpread / 120);
  const centerScore = Math.min(1, centerContrastRatio / 0.9);
  const symScore = Math.min(1, Math.max(0, frontalSymmetry));
  const lumPenalty = averageLuminance < 45 || averageLuminance > 215 ? 0.6 : 1;
  const detectionScore = Math.round(
    Math.max(
      0,
      Math.min(
        100,
        (sharpScore * 0.28 + contrastScore * 0.24 + centerScore * 0.24 + symScore * 0.24) *
          100 *
          lumPenalty
      )
    )
  );

  if (!isValidFaceDescriptorStrict(descriptor, EXPECTED_FACE_DESCRIPTOR_LENGTH)) {
    return {
      ok: false,
      reason: 'Format deskriptor wajah tidak valid.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
      frontalSymmetry,
      detectionScore,
    };
  }
  if (frameMinDim < 160) {
    return {
      ok: false,
      reason: 'Ukuran kotak wajah terlalu kecil.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
      frontalSymmetry,
      detectionScore,
    };
  }
  if (averageLuminance < 35) {
    return {
      ok: false,
      reason: 'Pencahayaan terlalu gelap.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
      frontalSymmetry,
      detectionScore,
    };
  }
  if (averageLuminance > 225) {
    return {
      ok: false,
      reason: 'Gambar terlalu terang / silau.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
      frontalSymmetry,
      detectionScore,
    };
  }
  if (contrastSpread < 38 || lumaStdDev < 10) {
    return {
      ok: false,
      reason: 'Gambar terlalu datar atau buram.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
      frontalSymmetry,
      detectionScore,
    };
  }
  if (edgeEnergy < 3.2) {
    return {
      ok: false,
      reason: 'Detail wajah kurang jelas / kabur.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
      frontalSymmetry,
      detectionScore,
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
      frontalSymmetry,
      detectionScore,
    };
  }
  // Tolak wajah yang miring ekstrem / tertutup setengah
  if (frontalSymmetry < FACE_MIN_FRONTAL_SYMMETRY) {
    return {
      ok: false,
      reason: 'Hadapkan wajah lurus ke tengah bingkai.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
      frontalSymmetry,
      detectionScore,
    };
  }
  if (detectionScore < FACE_MIN_DETECTION_SCORE) {
    return {
      ok: false,
      reason: 'Skor deteksi kualitas wajah belum memadai.',
      edgeEnergy,
      lumaStdDev,
      centerContrastRatio,
      frontalSymmetry,
      detectionScore,
    };
  }

  return {
    ok: true,
    reason: null,
    edgeEnergy,
    lumaStdDev,
    centerContrastRatio,
    frontalSymmetry,
    detectionScore,
  };
}

/**
 * Mengekstrak thumbnail terkompresi (160x160 JPEG) dan deskriptor wajah lokal
 * 128-D L2-normalized (64 fitur intensitas + 64 fitur gradien tepi lokal) serta
 * deskriptor kompatibilitas 64-D untuk mencocokkan profil lama tanpa memutus data.
 * Catatan: tidak menggunakan model neural eksternal/face-api.js.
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

  // 2. ROI wajah tengah (64% area tengah) pada grid 16x16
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

  // Hitung ketajaman tepi lokal, rasio varians area tengah vs tepi, & simetri kiri-kanan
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

  // Simetri horizontal (wajah lurus memiliki korelasi kiri-kanan yang layak)
  let symAbsDiff = 0;
  let symCount = 0;
  for (let y = 2; y <= 13; y++) {
    for (let x = 0; x < 8; x++) {
      const leftVal = luma[y * 16 + x] - averageLuminance;
      const rightVal = luma[y * 16 + (15 - x)] - averageLuminance;
      symAbsDiff += Math.abs(leftVal - rightVal);
      symCount += 1;
    }
  }
  const meanSymDiff = symCount > 0 ? symAbsDiff / symCount : 255;
  const frontalSymmetry = Number(
    Math.max(0, Math.min(1, 1 - meanSymDiff / Math.max(24, lumaStdDev * 2.2))).toFixed(4)
  );

  const edgeEnergy = edgeCount > 0 ? edgeSum / edgeCount : 0;
  const centerMean = centerCount > 0 ? centerSum / centerCount : 0;
  const centerStd = Math.sqrt(Math.max(0, centerSumSq / (centerCount || 1) - centerMean * centerMean));
  const borderMean = borderCount > 0 ? borderSum / borderCount : 0;
  const borderStd = Math.sqrt(Math.max(0, borderSumSq / (borderCount || 1) - borderMean * borderMean));
  const centerContrastRatio = borderStd > 1 ? centerStd / borderStd : centerStd > 4 ? 1 : 0;

  // 8x8 intensitas + gradien horizontal/vertikal (untuk 128-D dan legacy 64-D)
  const intensity64: number[] = [];
  const gradient64: number[] = [];
  const legacyRaw64: number[] = [];

  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      const i00 = luma[by * 2 * 16 + bx * 2];
      const i01 = luma[by * 2 * 16 + (bx * 2 + 1)];
      const i10 = luma[(by * 2 + 1) * 16 + bx * 2];
      const i11 = luma[(by * 2 + 1) * 16 + (bx * 2 + 1)];
      const blockAvg = (i00 + i01 + i10 + i11) / 4;
      const horizDiff = (i01 + i11 - (i00 + i10)) * 0.5;
      const vertDiff = (i10 + i11 - (i00 + i01)) * 0.5;
      intensity64.push(blockAvg);
      gradient64.push((horizDiff + vertDiff) * 0.5);
      legacyRaw64.push(blockAvg + horizDiff * 0.7 * 0.25 + vertDiff * 0.7 * 0.25);
    }
  }

  const intMean = intensity64.reduce((a, b) => a + b, 0) / 64;
  const intCentered = intensity64.map((v) => v - intMean);
  const intNorm = l2NormalizeVector(intCentered) ?? new Array<number>(64).fill(0);
  const gradMean = gradient64.reduce((a, b) => a + b, 0) / 64;
  const gradCentered = gradient64.map((v) => v - gradMean);
  const gradNorm = l2NormalizeVector(gradCentered) ?? new Array<number>(64).fill(0);

  // Gabung 64-D intensitas + 64-D gradien lalu L2-normalize => 128-D unit vector
  const descriptor =
    l2NormalizeVector([...intNorm, ...gradNorm]) ?? new Array<number>(EXPECTED_FACE_DESCRIPTOR_LENGTH).fill(0);

  const legMean = legacyRaw64.reduce((a, b) => a + b, 0) / 64;
  const legCentered = legacyRaw64.map((v) => v - legMean);
  const legacyDescriptor =
    l2NormalizeVector(legCentered) ?? new Array<number>(LEGACY_FACE_DESCRIPTOR_LENGTH).fill(0);

  const quality = evaluateFaceCaptureQuality({
    frameMinDim: roiSize,
    averageLuminance,
    contrastSpread,
    lumaStdDev,
    edgeEnergy,
    centerContrastRatio,
    frontalSymmetry,
    descriptor,
  });

  return {
    descriptor,
    legacyDescriptor,
    thumbnail,
    averageLuminance,
    contrastSpread,
    lumaStdDev,
    edgeEnergy,
    centerContrastRatio,
    frontalSymmetry,
    detectionScore: quality.detectionScore,
    quality,
  };
}

/**
 * Membandingkan dua deskriptor wajah berdimensi sama dengan L2-normalization
 * eksplisit pada kedua vektor dan cosine similarity ketat.
 */
export function compareFaceDescriptors(a: number[], b: number[]): FaceMatchResult {
  if (
    !isValidFaceDescriptorStrict(a) ||
    !isValidFaceDescriptorStrict(b) ||
    a.length !== b.length
  ) {
    return { score: 0, cosine: 0, distance: 1, matched: false, dimension: 0 };
  }

  const normA = l2NormalizeVector(a);
  const normB = l2NormalizeVector(b);
  if (!normA || !normB) {
    return { score: 0, cosine: 0, distance: 1, matched: false, dimension: 0 };
  }

  let dot = 0;
  for (let i = 0; i < normA.length; i++) {
    dot += normA[i] * normB[i];
  }
  const cosine = Math.max(-1, Math.min(1, dot));
  const distance = Number(Math.max(0, 1 - cosine).toFixed(4));
  const score = Math.round(Math.max(0, Math.min(100, ((cosine + 1) / 2) * 100)));
  return {
    score,
    cosine: Number(cosine.toFixed(4)),
    distance,
    matched: cosine >= FACE_MATCH_MIN_COSINE && score >= FACE_MATCH_MIN_SCORE,
    dimension: normA.length,
  };
}

/**
 * Mencocokkan query (128-D dan/atau fallback kompatibilitas 64-D) terhadap seluruh
 * sampel L2-normalized milik satu santri (hanya membandingkan dimensi yang sama).
 */
export function compareCaptureAgainstSantriSamples(
  query: { descriptor: number[]; legacyDescriptor?: number[] },
  santri: { faceDescriptor?: unknown; faceSamples?: unknown }
): FaceMatchResult {
  const samples = getNormalizedSamplesForSantri(santri);
  let best: FaceMatchResult = { score: 0, cosine: 0, distance: 1, matched: false, dimension: 0 };
  for (const sample of samples) {
    const queryVec =
      sample.length === EXPECTED_FACE_DESCRIPTOR_LENGTH
        ? query.descriptor
        : sample.length === LEGACY_FACE_DESCRIPTOR_LENGTH
        ? query.legacyDescriptor
        : undefined;
    if (!queryVec) continue;
    const res = compareFaceDescriptors(queryVec, sample);
    if (res.dimension > 0 && res.score > best.score) {
      best = res;
    }
  }
  return best;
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
