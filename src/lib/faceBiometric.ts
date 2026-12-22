export const NEURAL_FACE_MODEL_VERSION = 'faceapi_neural_v1';
export const FACE_MODELS_BASE_URI = '/models';
export const EXPECTED_FACE_DESCRIPTOR_LENGTH = 128;
export const MAX_FACE_SAMPLES_PER_SANTRI = 4;

// Ambang ketat untuk embedding neural 128-D L2-normalized (jarak Euclidean unit-vector)
// Pada embedding FaceNet / face-api.js ter-normalisasi L2:
// orang yang sama umumnya < 0.48, orang berbeda umumnya > 0.60.
export const FACE_MATCH_MAX_DISTANCE = 0.48;
export const FACE_MATCH_MIN_MARGIN_DISTANCE = 0.06;
export const FACE_MATCH_MIN_DETECTION_SCORE = 0.65;
export const FACE_MIN_BBOX_RATIO = 0.22;
export const FACE_MIN_BBOX_PX = 96;
export const FACE_EDGE_MARGIN_RATIO = 0.03;
export const FACE_MAX_ROLL_DEGREES = 18;
export const FACE_MIN_YAW_SYMMETRY = 0.45;
export const TINY_FACE_INPUT_SIZE = 320;
export const TINY_FACE_SCORE_THRESHOLD = 0.55;

export type FaceModelLoadState = 'idle' | 'loading' | 'ready' | 'error';

export interface FaceCaptureQuality {
  ok: boolean;
  reason: string | null;
  detectionScore: number; // 0..100
  boxWidthRatio: number;
  rollDegrees: number;
  yawSymmetry: number;
}

export interface FaceCaptureResult {
  descriptor: number[]; // 128-D L2-normalized neural embedding
  modelVersion: string;
  thumbnail: string;
  averageLuminance: number;
  detectionScore: number;
  quality: FaceCaptureQuality;
}

export interface FaceMatchResult {
  score: number; // 0..100 (diturunkan dari cosine pada vektor unit)
  cosine: number;
  distance: number; // jarak Euclidean pada embedding L2-normalized
  matched: boolean;
  modelVersion: string;
}

type FaceApiModule = typeof import('@vladmandic/face-api');

let cachedFaceApi: FaceApiModule | null = null;
let modelLoadPromise: Promise<FaceApiModule> | null = null;
let currentModelState: FaceModelLoadState = 'idle';
let currentModelError: string | null = null;

export function getFaceModelLoadState(): { state: FaceModelLoadState; error: string | null } {
  return { state: currentModelState, error: currentModelError };
}

/**
 * Lazy-load @vladmandic/face-api dan 3 model neural lokal dari /models
 * (tinyFaceDetector + faceLandmark68Net + faceRecognitionNet).
 * Hanya dipanggil saat kamera Pos Gerbang / Daftar Wajah aktif.
 */
export async function ensureNeuralFaceModelsLoaded(): Promise<FaceApiModule> {
  if (cachedFaceApi && currentModelState === 'ready') {
    return cachedFaceApi;
  }
  if (modelLoadPromise) {
    return modelLoadPromise;
  }

  currentModelState = 'loading';
  currentModelError = null;

  modelLoadPromise = (async () => {
    try {
      const faceapi = await import('@vladmandic/face-api');
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODELS_BASE_URI),
        faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODELS_BASE_URI),
        faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODELS_BASE_URI),
      ]);
      cachedFaceApi = faceapi;
      currentModelState = 'ready';
      currentModelError = null;
      return faceapi;
    } catch (err) {
      modelLoadPromise = null;
      currentModelState = 'error';
      currentModelError =
        err instanceof Error ? err.message : 'Gagal memuat model pengenalan wajah lokal.';
      throw err;
    }
  })();

  return modelLoadPromise;
}

/**
 * Normalisasi L2 vektor embedding neural agar perbandingan Euclidean/cosine konsisten.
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
  return vector.map((n) => Number((n / norm).toFixed(5)));
}

/**
 * Validasi ketat embedding neural 128-D (tanpa mencampur vektor canvas lama).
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
  return Math.sqrt(variance) >= 0.005;
}

export function isNeuralFaceProfile(santri: { faceModelVersion?: unknown }): boolean {
  return santri.faceModelVersion === NEURAL_FACE_MODEL_VERSION;
}

export function isLegacyCanvasFaceProfile(santri: {
  faceEnrolled?: unknown;
  faceDescriptor?: unknown;
  faceModelVersion?: unknown;
}): boolean {
  return Boolean(santri.faceEnrolled) && !isNeuralFaceProfile(santri);
}

/**
 * Mengambil seluruh sampel embedding neural 128-D L2-normalized milik satu santri.
 * Profil lama tanpa faceModelVersion === 'faceapi_neural_v1' sengaja dikembalikan kosong
 * agar vektor canvas lama TIDAK pernah dicampur dengan embedding neural.
 */
export function getNormalizedSamplesForSantri(santri: {
  faceDescriptor?: unknown;
  faceSamples?: unknown;
  faceModelVersion?: unknown;
}): number[][] {
  if (!isNeuralFaceProfile(santri)) {
    return [];
  }

  const result: number[][] = [];
  const rawList: unknown[] = [];
  if (Array.isArray(santri.faceSamples)) {
    for (const s of santri.faceSamples) rawList.push(s);
  }
  if (santri.faceDescriptor) {
    rawList.push(santri.faceDescriptor);
  }

  for (const item of rawList) {
    if (!isValidFaceDescriptorStrict(item, EXPECTED_FACE_DESCRIPTOR_LENGTH)) continue;
    const normalized = l2NormalizeVector(item);
    if (!normalized) continue;
    const isDup = result.some((existing) => {
      let distSq = 0;
      for (let i = 0; i < existing.length; i++) {
        const d = existing[i] - normalized[i];
        distSq += d * d;
      }
      return Math.sqrt(distSq) < 0.02;
    });
    if (!isDup) {
      result.push(normalized);
    }
  }
  return result;
}

function meanPoint(points: Array<{ x: number; y: number }>): { x: number; y: number } {
  if (points.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

function makeEmptyFailureCapture(reason: string, detectionScore = 0): FaceCaptureResult {
  return {
    descriptor: [],
    modelVersion: NEURAL_FACE_MODEL_VERSION,
    thumbnail: '',
    averageLuminance: 0,
    detectionScore,
    quality: {
      ok: false,
      reason,
      detectionScore,
      boxWidthRatio: 0,
      rollDegrees: 0,
      yawSymmetry: 0,
    },
  };
}

/**
 * Mengekstrak embedding neural 128-D L2-normalized dari frame video menggunakan
 * @vladmandic/face-api (tinyFaceDetector + faceLandmark68Net + faceRecognitionNet)
 * lengkap dengan quality gate ketat (1 wajah utuh, skor deteksi, tidak terpotong,
 * ukuran cukup, kemiringan roll & yaw lurus, serta pencahayaan ROI).
 */
export async function extractFaceCaptureFromVideo(
  video: HTMLVideoElement,
  scratch?: { thumbCanvas?: HTMLCanvasElement | null; roiCanvas?: HTMLCanvasElement | null }
): Promise<FaceCaptureResult> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    return makeEmptyFailureCapture('Aliran kamera belum siap.');
  }

  const faceapi = await ensureNeuralFaceModelsLoaded();

  const detections = await faceapi
    .detectAllFaces(
      video,
      new faceapi.TinyFaceDetectorOptions({
        inputSize: TINY_FACE_INPUT_SIZE,
        scoreThreshold: TINY_FACE_SCORE_THRESHOLD,
      })
    )
    .withFaceLandmarks()
    .withFaceDescriptors();

  if (!detections || detections.length === 0) {
    return makeEmptyFailureCapture('Wajah belum terdeteksi di dalam bingkai.');
  }

  if (detections.length > 1) {
    return makeEmptyFailureCapture(
      'Terdeteksi lebih dari satu wajah — pastikan hanya satu santri di depan kamera.'
    );
  }

  const det = detections[0];
  const box = det.detection.box;
  const detScoreRaw = det.detection.score;
  const detScorePct = Math.round(Math.max(0, Math.min(100, detScoreRaw * 100)));
  const minDim = Math.min(vw, vh);
  const boxWidthRatio = minDim > 0 ? box.width / minDim : 0;

  if (detScoreRaw < FACE_MATCH_MIN_DETECTION_SCORE) {
    return {
      descriptor: [],
      modelVersion: NEURAL_FACE_MODEL_VERSION,
      thumbnail: '',
      averageLuminance: 0,
      detectionScore: detScorePct,
      quality: {
        ok: false,
        reason: `Skor deteksi wajah terlalu rendah (${detScorePct}%).`,
        detectionScore: detScorePct,
        boxWidthRatio,
        rollDegrees: 0,
        yawSymmetry: 0,
      },
    };
  }

  // Ukuran kotak wajah minimal
  if (
    box.width < FACE_MIN_BBOX_PX ||
    box.height < FACE_MIN_BBOX_PX ||
    box.width < minDim * FACE_MIN_BBOX_RATIO ||
    box.height < minDim * FACE_MIN_BBOX_RATIO
  ) {
    return {
      descriptor: [],
      modelVersion: NEURAL_FACE_MODEL_VERSION,
      thumbnail: '',
      averageLuminance: 0,
      detectionScore: detScorePct,
      quality: {
        ok: false,
        reason: 'Posisikan wajah lebih dekat ke kamera.',
        detectionScore: detScorePct,
        boxWidthRatio,
        rollDegrees: 0,
        yawSymmetry: 0,
      },
    };
  }

  // Batas tepi bingkai agar wajah tidak terpotong
  const marginX = vw * FACE_EDGE_MARGIN_RATIO;
  const marginY = vh * FACE_EDGE_MARGIN_RATIO;
  if (
    box.x < marginX ||
    box.y < marginY ||
    box.x + box.width > vw - marginX ||
    box.y + box.height > vh - marginY
  ) {
    return {
      descriptor: [],
      modelVersion: NEURAL_FACE_MODEL_VERSION,
      thumbnail: '',
      averageLuminance: 0,
      detectionScore: detScorePct,
      quality: {
        ok: false,
        reason: 'Wajah terpotong tepi — posisikan utuh di tengah bingkai.',
        detectionScore: detScorePct,
        boxWidthRatio,
        rollDegrees: 0,
        yawSymmetry: 0,
      },
    };
  }

  // Cek pose wajah lurus dari 68 landmark (roll & yaw)
  const leftEyeCenter = meanPoint(det.landmarks.getLeftEye());
  const rightEyeCenter = meanPoint(det.landmarks.getRightEye());
  const nosePts = det.landmarks.getNose();
  const noseTip = nosePts[3] ?? meanPoint(nosePts);

  const rollDegrees = Number(
    Math.abs(
      Math.atan2(rightEyeCenter.y - leftEyeCenter.y, rightEyeCenter.x - leftEyeCenter.x) *
        (180 / Math.PI)
    ).toFixed(1)
  );
  const distLeft = Math.abs(noseTip.x - leftEyeCenter.x);
  const distRight = Math.abs(rightEyeCenter.x - noseTip.x);
  const maxEyeDist = Math.max(distLeft, distRight);
  const yawSymmetry = maxEyeDist > 1 ? Number((Math.min(distLeft, distRight) / maxEyeDist).toFixed(3)) : 0;

  if (rollDegrees > FACE_MAX_ROLL_DEGREES) {
    return {
      descriptor: [],
      modelVersion: NEURAL_FACE_MODEL_VERSION,
      thumbnail: '',
      averageLuminance: 0,
      detectionScore: detScorePct,
      quality: {
        ok: false,
        reason: 'Kepala terlalu miring — tegakkan wajah menghadap kamera.',
        detectionScore: detScorePct,
        boxWidthRatio,
        rollDegrees,
        yawSymmetry,
      },
    };
  }

  if (yawSymmetry < FACE_MIN_YAW_SYMMETRY) {
    return {
      descriptor: [],
      modelVersion: NEURAL_FACE_MODEL_VERSION,
      thumbnail: '',
      averageLuminance: 0,
      detectionScore: detScorePct,
      quality: {
        ok: false,
        reason: 'Hadapkan wajah lurus ke depan kamera.',
        detectionScore: detScorePct,
        boxWidthRatio,
        rollDegrees,
        yawSymmetry,
      },
    };
  }

  // Crop thumbnail wajah 160x160 JPEG dari kotak deteksi (+ padding 20%)
  const pad = Math.max(box.width, box.height) * 0.2;
  const cropSide = Math.min(minDim, Math.max(box.width, box.height) + pad * 2);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const sx = Math.max(0, Math.min(vw - cropSide, cx - cropSide / 2));
  const sy = Math.max(0, Math.min(vh - cropSide, cy - cropSide / 2));

  const thumbCanvas = scratch?.thumbCanvas ?? document.createElement('canvas');
  if (thumbCanvas.width !== 160 || thumbCanvas.height !== 160) {
    thumbCanvas.width = 160;
    thumbCanvas.height = 160;
  }
  const thumbCtx = thumbCanvas.getContext('2d');
  if (!thumbCtx) {
    return makeEmptyFailureCapture('Canvas tidak didukung pada peramban ini.', detScorePct);
  }
  thumbCtx.clearRect(0, 0, 160, 160);
  thumbCtx.drawImage(video, sx, sy, cropSide, cropSide, 0, 0, 160, 160);
  const thumbnail = thumbCanvas.toDataURL('image/jpeg', 0.78);

  // Cek pencahayaan ROI wajah cepat (16x16)
  const roiCanvas = scratch?.roiCanvas ?? document.createElement('canvas');
  if (roiCanvas.width !== 16 || roiCanvas.height !== 16) {
    roiCanvas.width = 16;
    roiCanvas.height = 16;
  }
  const roiCtx = roiCanvas.getContext('2d', { willReadFrequently: true });
  let averageLuminance = 128;
  if (roiCtx) {
    roiCtx.clearRect(0, 0, 16, 16);
    roiCtx.drawImage(video, box.x, box.y, box.width, box.height, 0, 0, 16, 16);
    const { data } = roiCtx.getImageData(0, 0, 16, 16);
    let total = 0;
    for (let i = 0; i < 256; i++) {
      const p = i * 4;
      total += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    averageLuminance = total / 256;
  }

  if (averageLuminance < 30) {
    return {
      descriptor: [],
      modelVersion: NEURAL_FACE_MODEL_VERSION,
      thumbnail,
      averageLuminance,
      detectionScore: detScorePct,
      quality: {
        ok: false,
        reason: 'Pencahayaan wajah terlalu gelap.',
        detectionScore: detScorePct,
        boxWidthRatio,
        rollDegrees,
        yawSymmetry,
      },
    };
  }
  if (averageLuminance > 235) {
    return {
      descriptor: [],
      modelVersion: NEURAL_FACE_MODEL_VERSION,
      thumbnail,
      averageLuminance,
      detectionScore: detScorePct,
      quality: {
        ok: false,
        reason: 'Pencahayaan terlalu silau.',
        detectionScore: detScorePct,
        boxWidthRatio,
        rollDegrees,
        yawSymmetry,
      },
    };
  }

  const normalized = l2NormalizeVector(Array.from(det.descriptor));
  if (!normalized || !isValidFaceDescriptorStrict(normalized, EXPECTED_FACE_DESCRIPTOR_LENGTH)) {
    return makeEmptyFailureCapture('Embedding neural tidak valid — ulangi perekaman.', detScorePct);
  }

  return {
    descriptor: normalized,
    modelVersion: NEURAL_FACE_MODEL_VERSION,
    thumbnail,
    averageLuminance,
    detectionScore: detScorePct,
    quality: {
      ok: true,
      reason: null,
      detectionScore: detScorePct,
      boxWidthRatio,
      rollDegrees,
      yawSymmetry,
    },
  };
}

/**
 * Membandingkan dua embedding neural 128-D dengan L2-normalization eksplisit.
 * Menggunakan jarak Euclidean terkalibrasi ketat (<= 0.48 pada vektor unit).
 */
export function compareFaceDescriptors(a: number[], b: number[]): FaceMatchResult {
  if (
    !isValidFaceDescriptorStrict(a, EXPECTED_FACE_DESCRIPTOR_LENGTH) ||
    !isValidFaceDescriptorStrict(b, EXPECTED_FACE_DESCRIPTOR_LENGTH)
  ) {
    return {
      score: 0,
      cosine: 0,
      distance: 2,
      matched: false,
      modelVersion: NEURAL_FACE_MODEL_VERSION,
    };
  }

  const normA = l2NormalizeVector(a);
  const normB = l2NormalizeVector(b);
  if (!normA || !normB) {
    return {
      score: 0,
      cosine: 0,
      distance: 2,
      matched: false,
      modelVersion: NEURAL_FACE_MODEL_VERSION,
    };
  }

  let dot = 0;
  let distSq = 0;
  for (let i = 0; i < normA.length; i++) {
    dot += normA[i] * normB[i];
    const d = normA[i] - normB[i];
    distSq += d * d;
  }
  const cosine = Math.max(-1, Math.min(1, dot));
  const distance = Number(Math.sqrt(Math.max(0, distSq)).toFixed(4));
  const score = Math.round(Math.max(0, Math.min(100, ((cosine + 1) / 2) * 100)));

  return {
    score,
    cosine: Number(cosine.toFixed(4)),
    distance,
    matched: distance <= FACE_MATCH_MAX_DISTANCE,
    modelVersion: NEURAL_FACE_MODEL_VERSION,
  };
}

/**
 * Mencocokkan query embedding neural 128-D terhadap seluruh sampel neural
 * milik satu santri (mengabaikan total vektor canvas lama).
 */
export function compareCaptureAgainstSantriSamples(
  query: { descriptor: number[] },
  santri: { faceDescriptor?: unknown; faceSamples?: unknown; faceModelVersion?: unknown }
): FaceMatchResult {
  const samples = getNormalizedSamplesForSantri(santri);
  let best: FaceMatchResult = {
    score: 0,
    cosine: 0,
    distance: 2,
    matched: false,
    modelVersion: NEURAL_FACE_MODEL_VERSION,
  };
  for (const sample of samples) {
    const res = compareFaceDescriptors(query.descriptor, sample);
    if (res.distance < best.distance) {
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
