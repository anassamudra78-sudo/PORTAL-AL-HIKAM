const textEncoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const byte = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return new Uint8Array(0);
    out[i] = byte;
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function randomHex(byteLength = 16): string {
  const buf = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

async function pbkdf2Sha256(
  passwordBytes: Uint8Array,
  saltBytes: Uint8Array,
  iterations: number,
  keyLenBytes: number
): Promise<Uint8Array> {
  const subtle = globalThis.crypto.subtle;
  const keyMaterial = await subtle.importKey(
    'raw',
    passwordBytes as unknown as BufferSource,
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBytes as unknown as BufferSource,
      iterations,
    },
    keyMaterial,
    keyLenBytes * 8
  );
  return new Uint8Array(bits);
}

// ============================================================================
// Pure-TS RFC 7914 Scrypt Verifier (N=16384, r=8, p=1, dkLen=64)
// Matches Node.js crypto.scryptSync(plain, saltString, 64) for legacy DB hashes
// ============================================================================

function salsa20_8(B: Uint32Array): void {
  let x0 = B[0];
  let x1 = B[1];
  let x2 = B[2];
  let x3 = B[3];
  let x4 = B[4];
  let x5 = B[5];
  let x6 = B[6];
  let x7 = B[7];
  let x8 = B[8];
  let x9 = B[9];
  let x10 = B[10];
  let x11 = B[11];
  let x12 = B[12];
  let x13 = B[13];
  let x14 = B[14];
  let x15 = B[15];

  const R = (a: number, b: number) => (a << b) | (a >>> (32 - b));

  for (let i = 8; i > 0; i -= 2) {
    x4 ^= R((x0 + x12) | 0, 7);
    x8 ^= R((x4 + x0) | 0, 9);
    x12 ^= R((x8 + x4) | 0, 13);
    x0 ^= R((x12 + x8) | 0, 18);
    x9 ^= R((x5 + x1) | 0, 7);
    x13 ^= R((x9 + x5) | 0, 9);
    x1 ^= R((x13 + x9) | 0, 13);
    x5 ^= R((x1 + x13) | 0, 18);
    x14 ^= R((x10 + x6) | 0, 7);
    x2 ^= R((x14 + x10) | 0, 9);
    x6 ^= R((x2 + x14) | 0, 13);
    x10 ^= R((x6 + x2) | 0, 18);
    x3 ^= R((x15 + x11) | 0, 7);
    x7 ^= R((x3 + x15) | 0, 9);
    x11 ^= R((x7 + x3) | 0, 13);
    x15 ^= R((x11 + x7) | 0, 18);

    x1 ^= R((x0 + x3) | 0, 7);
    x2 ^= R((x1 + x0) | 0, 9);
    x3 ^= R((x2 + x1) | 0, 13);
    x0 ^= R((x3 + x2) | 0, 18);
    x6 ^= R((x5 + x4) | 0, 7);
    x7 ^= R((x6 + x5) | 0, 9);
    x4 ^= R((x7 + x6) | 0, 13);
    x5 ^= R((x4 + x7) | 0, 18);
    x11 ^= R((x10 + x9) | 0, 7);
    x8 ^= R((x11 + x10) | 0, 9);
    x9 ^= R((x8 + x11) | 0, 13);
    x10 ^= R((x9 + x8) | 0, 18);
    x12 ^= R((x15 + x14) | 0, 7);
    x13 ^= R((x12 + x15) | 0, 9);
    x14 ^= R((x13 + x12) | 0, 13);
    x15 ^= R((x14 + x13) | 0, 18);
  }

  B[0] = (B[0] + x0) | 0;
  B[1] = (B[1] + x1) | 0;
  B[2] = (B[2] + x2) | 0;
  B[3] = (B[3] + x3) | 0;
  B[4] = (B[4] + x4) | 0;
  B[5] = (B[5] + x5) | 0;
  B[6] = (B[6] + x6) | 0;
  B[7] = (B[7] + x7) | 0;
  B[8] = (B[8] + x8) | 0;
  B[9] = (B[9] + x9) | 0;
  B[10] = (B[10] + x10) | 0;
  B[11] = (B[11] + x11) | 0;
  B[12] = (B[12] + x12) | 0;
  B[13] = (B[13] + x13) | 0;
  B[14] = (B[14] + x14) | 0;
  B[15] = (B[15] + x15) | 0;
}

function blockmixSalsa8(BY: Uint32Array, Yi: number, r: number): void {
  const X = new Uint32Array(16);
  let i: number;
  const start = (2 * r - 1) * 16;
  for (i = 0; i < 16; i += 1) {
    X[i] = BY[start + i];
  }
  for (i = 0; i < 2 * r; i += 1) {
    const off = i * 16;
    for (let j = 0; j < 16; j += 1) {
      X[j] ^= BY[off + j];
    }
    salsa20_8(X);
    const outOff = Yi + (i >> 1) * 16 + (i & 1) * r * 16;
    for (let j = 0; j < 16; j += 1) {
      BY[outOff + j] = X[j];
    }
  }
}

function scryptROMix(B: Uint8Array, r: number, N: number): void {
  const blockWords = 32 * r;
  const XY = new Uint32Array(2 * blockWords);
  const V = new Uint32Array(N * blockWords);
  const dv = new DataView(B.buffer, B.byteOffset, B.byteLength);

  for (let i = 0; i < blockWords; i += 1) {
    XY[i] = dv.getUint32(i * 4, true);
  }

  for (let i = 0; i < N; i += 1) {
    V.set(XY.subarray(0, blockWords), i * blockWords);
    blockmixSalsa8(XY, blockWords, r);
    // copy back from XY[blockWords..] to XY[0..]
    XY.copyWithin(0, blockWords, 2 * blockWords);
  }

  const mask = N - 1;
  for (let i = 0; i < N; i += 1) {
    const j = XY[(2 * r - 1) * 16] & mask;
    const vOff = j * blockWords;
    for (let k = 0; k < blockWords; k += 1) {
      XY[k] ^= V[vOff + k];
    }
    blockmixSalsa8(XY, blockWords, r);
    XY.copyWithin(0, blockWords, 2 * blockWords);
  }

  for (let i = 0; i < blockWords; i += 1) {
    dv.setUint32(i * 4, XY[i], true);
  }
}

async function verifyNodeScrypt(plain: string, saltString: string, keyHex: string): Promise<boolean> {
  const N = 16384;
  const r = 8;
  const p = 1;
  const dkLen = 64;
  const storedBuf = hexToBytes(keyHex);
  if (storedBuf.length !== dkLen) return false;

  const passwordBytes = textEncoder.encode(plain);
  const saltBytes = textEncoder.encode(saltString);
  const B = await pbkdf2Sha256(passwordBytes, saltBytes, 1, p * 128 * r);

  for (let i = 0; i < p; i += 1) {
    scryptROMix(B.subarray(i * 128 * r, (i + 1) * 128 * r), r, N);
  }

  const derived = await pbkdf2Sha256(passwordBytes, B, 1, dkLen);
  return timingSafeEqual(derived, storedBuf);
}

// ============================================================================
// Public Hash & Verify API
// ============================================================================

const PBKDF2_ITERATIONS = 100_000;

export async function hashPasswordBrowser(plain: string): Promise<string> {
  const salt = randomHex(16);
  const derived = await pbkdf2Sha256(
    textEncoder.encode(plain),
    textEncoder.encode(salt),
    PBKDF2_ITERATIONS,
    32
  );
  return `pbkdf2:${PBKDF2_ITERATIONS}:${salt}:${bytesToHex(derived)}`;
}

export type PasswordHashFormat = 'empty' | 'pbkdf2' | 'scrypt' | 'unsupported';

export function detectPasswordHashFormat(storedHash: string | null | undefined): PasswordHashFormat {
  if (typeof storedHash !== 'string' || !storedHash.trim()) return 'empty';
  const trimmed = storedHash.trim();
  const parts = trimmed.split(':');

  // Browser PBKDF2 format: pbkdf2:<iterations>:<salt>:<hex>
  if (parts.length === 4 && parts[0] === 'pbkdf2') {
    const iterations = Number.parseInt(parts[1], 10);
    const salt = parts[2];
    const expectedHex = parts[3];
    if (
      Number.isFinite(iterations) &&
      iterations >= 1000 &&
      Boolean(salt) &&
      Boolean(expectedHex) &&
      hexToBytes(expectedHex).length > 0
    ) {
      return 'pbkdf2';
    }
    return 'unsupported';
  }

  // Legacy Node.js scrypt format: <saltHex>:<scryptHex>
  if (parts.length === 2 && parts[0] && parts[1]) {
    const isHex = (s: string) => /^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0;
    if (isHex(parts[0]) && isHex(parts[1])) {
      return 'scrypt';
    }
    return 'unsupported';
  }

  // Explicitly catches bcrypt ($2a$/$2b$/$2y$), argon2 ($argon2...), or corrupted hashes
  return 'unsupported';
}

export async function verifyPasswordBrowser(plain: string, storedHash: string): Promise<boolean> {
  if (!plain || !storedHash) return false;
  const format = detectPasswordHashFormat(storedHash);
  const parts = storedHash.trim().split(':');

  if (format === 'pbkdf2') {
    const iterations = Number.parseInt(parts[1], 10);
    const salt = parts[2];
    const expectedBytes = hexToBytes(parts[3]);
    const derived = await pbkdf2Sha256(
      textEncoder.encode(plain),
      textEncoder.encode(salt),
      iterations,
      expectedBytes.length
    );
    return timingSafeEqual(derived, expectedBytes);
  }

  if (format === 'scrypt') {
    const [salt, keyHex] = parts;
    return verifyNodeScrypt(plain, salt, keyHex);
  }

  return false;
}
