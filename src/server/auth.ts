import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getUserRoles, userHasRole, type UserAccount, type UserRole } from '../shared/types.ts';

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours
const IDLE_TIMEOUT_MS = 1000 * 60 * 60 * 2; // 2 hours idle timeout
const RATE_LIMIT_WINDOW_MS = 1000 * 60 * 10; // 10 minutes
const MAX_LOGIN_ATTEMPTS = 5;

const revokedTokens = new Set<string>();
const activeSessions = new Map<
  string,
  { userId: string; role: UserRole; issuedAt: number; lastSeenAt: number }
>();

interface AttemptBucket {
  count: number;
  firstAttemptAt: number;
  blockedUntil: number;
}
const loginAttempts = new Map<string, AttemptBucket>();

export interface AuthenticatedRequest extends Request {
  user?: UserAccount;
  token?: string;
}

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  if (!plain || !storedHash) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(plain, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'local';
}

export function checkLoginRateLimit(key: string): {
  allowed: boolean;
  retryAfterSeconds: number;
  remainingAttempts: number;
} {
  const now = Date.now();
  const bucket = loginAttempts.get(key);
  if (!bucket) {
    return { allowed: true, retryAfterSeconds: 0, remainingAttempts: MAX_LOGIN_ATTEMPTS };
  }
  if (bucket.blockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((bucket.blockedUntil - now) / 1000),
      remainingAttempts: 0,
    };
  }
  if (now - bucket.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
    loginAttempts.delete(key);
    return { allowed: true, retryAfterSeconds: 0, remainingAttempts: MAX_LOGIN_ATTEMPTS };
  }
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remainingAttempts: Math.max(0, MAX_LOGIN_ATTEMPTS - bucket.count),
  };
}

export function recordFailedLogin(key: string): {
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const existing = loginAttempts.get(key);
  let bucket: AttemptBucket;
  if (!existing || now - existing.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
    bucket = { count: 1, firstAttemptAt: now, blockedUntil: 0 };
  } else {
    bucket = { ...existing, count: existing.count + 1 };
  }

  if (bucket.count >= MAX_LOGIN_ATTEMPTS) {
    bucket.blockedUntil = now + RATE_LIMIT_WINDOW_MS;
    loginAttempts.set(key, bucket);
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil(RATE_LIMIT_WINDOW_MS / 1000),
    };
  }

  loginAttempts.set(key, bucket);
  return {
    locked: false,
    remainingAttempts: MAX_LOGIN_ATTEMPTS - bucket.count,
    retryAfterSeconds: 0,
  };
}

export function clearFailedLogins(key: string): void {
  loginAttempts.delete(key);
}

interface TokenPayload {
  sub: string;
  role: UserRole;
  exp: number;
  jti: string;
}

export function createSessionToken(user: UserAccount): string {
  const now = Date.now();
  const jti = crypto.randomBytes(16).toString('hex');
  const payload: TokenPayload = {
    sub: user.id,
    role: user.role,
    exp: now + TOKEN_TTL_MS,
    jti,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const token = `${encoded}.${sig}`;
  activeSessions.set(jti, {
    userId: user.id,
    role: user.role,
    issuedAt: now,
    lastSeenAt: now,
  });
  return token;
}

export function verifySessionToken(token: string): TokenPayload | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!payload.sub || !payload.role || !payload.jti || typeof payload.exp !== 'number') {
      return null;
    }
    const now = Date.now();
    if (now > payload.exp) {
      activeSessions.delete(payload.jti);
      return null;
    }
    const session = activeSessions.get(payload.jti);
    if (!session || session.userId !== payload.sub || session.role !== payload.role) {
      return null;
    }
    if (now - session.lastSeenAt > IDLE_TIMEOUT_MS) {
      activeSessions.delete(payload.jti);
      return null;
    }
    session.lastSeenAt = now;
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  if (!token) return;
  revokedTokens.add(token);
  const parts = token.split('.');
  if (parts.length === 2) {
    try {
      const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as TokenPayload;
      if (payload?.jti) {
        activeSessions.delete(payload.jti);
      }
    } catch {
      // ignore malformed token
    }
  }
}

export function revokeAllUserSessions(userId: string): void {
  for (const [jti, session] of activeSessions.entries()) {
    if (session.userId === userId) {
      activeSessions.delete(jti);
    }
  }
}

export function createAuthMiddleware(findUserById: (id: string) => UserAccount | undefined) {
  return function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masuk terlebih dahulu.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Sesi telah berakhir atau tidak valid. Silakan login kembali.' });
      return;
    }
    const user = findUserById(payload.sub);
    if (!user || user.isActive === false) {
      res.status(401).json({ error: 'Akun pengguna tidak aktif atau tidak ditemukan.' });
      return;
    }
    // Always trust the current server-assigned role, never client claims
    if (user.role !== payload.role) {
      revokeSessionToken(token);
      res.status(401).json({ error: 'Hak akses akun berubah. Silakan login kembali.' });
      return;
    }
    req.user = user;
    req.token = token;
    next();
  };
}

export function requireRole(allowedRoles: UserRole[]) {
  return function roleGuard(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    if (!req.user) {
      res.status(401).json({ error: 'Autentikasi diperlukan.' });
      return;
    }
    if (userHasRole(req.user, 'superadmin')) {
      next();
      return;
    }
    const roles = getUserRoles(req.user);
    if (!roles.some((r) => allowedRoles.includes(r))) {
      res.status(403).json({
        error: 'Akses ditolak. Peran akun Anda tidak memiliki kewenangan pada sumber daya ini.',
      });
      return;
    }
    next();
  };
}
