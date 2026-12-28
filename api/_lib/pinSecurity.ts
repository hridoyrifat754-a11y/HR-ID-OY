import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Firestore } from 'firebase-admin/firestore';

export interface ApiRequest extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

export interface ApiResponse extends ServerResponse {
  status?: (code: number) => ApiResponse;
  json?: (payload: unknown) => void;
}

export const RATE_LIMIT_COLLECTION = 'authRateLimits';
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_BODY_BYTES = 8 * 1024; // 8 KB

const BN_DIGIT_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const HEX_HASH_RE = /^[0-9a-fA-F]{64,128}$/;

export function sendJson(res: ApiResponse, statusCode: number, payload: unknown): void {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const next = res.status(statusCode);
    if (typeof next.json === 'function') {
      next.json(payload);
      return;
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function setSecurityHeaders(res: ApiResponse): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
}

export function getHeaderString(req: ApiRequest, name: string): string {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return typeof raw === 'string' ? raw.trim() : '';
}

export function isAllowedSameOrigin(req: ApiRequest): boolean {
  const origin = getHeaderString(req, 'origin');
  if (!origin) return true;

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  const forwardedHost = getHeaderString(req, 'x-forwarded-host').split(',')[0]?.trim().toLowerCase();
  const host = (forwardedHost || getHeaderString(req, 'host').toLowerCase()).trim();
  if (host && originUrl.host.toLowerCase() === host) {
    return true;
  }

  const allowedEnv = (process.env.ALLOWED_ORIGINS || '').trim();
  if (allowedEnv) {
    const allowedSet = new Set(
      allowedEnv
        .split(',')
        .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
        .filter(Boolean)
    );
    if (allowedSet.has(originUrl.origin.toLowerCase())) {
      return true;
    }
  }

  return false;
}

export async function parseJsonBody(
  req: ApiRequest,
  maxBytes: number = MAX_BODY_BYTES
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body) && !Array.isArray(req.body)) {
      const approxLen = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
      if (approxLen > maxBytes) {
        return { ok: false, status: 413, error: 'অনুরোধের আকার অতিরিক্ত বড়।' };
      }
      return { ok: true, data: req.body as Record<string, unknown> };
    }
    if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body, 'utf8');
      if (buf.length > maxBytes) {
        return { ok: false, status: 413, error: 'অনুরোধের আকার অতিরিক্ত বড়।' };
      }
      try {
        const parsed = JSON.parse(buf.toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return { ok: false, status: 400, error: 'অবৈধ অনুরোধের তথ্য।' };
        }
        return { ok: true, data: parsed as Record<string, unknown> };
      } catch {
        return { ok: false, status: 400, error: 'JSON তথ্য পড়া যায়নি।' };
      }
    }
    return { ok: false, status: 400, error: 'অবৈধ অনুরোধের তথ্য।' };
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (result: { ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      total += buf.length;
      if (total > maxBytes) {
        req.destroy();
        finish({ ok: false, status: 413, error: 'অনুরোধের আকার অতিরিক্ত বড়।' });
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      if (total === 0) {
        finish({ ok: false, status: 400, error: 'পিন তথ্য প্রদান করা হয়নি।' });
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          finish({ ok: false, status: 400, error: 'অবৈধ অনুরোধের তথ্য।' });
          return;
        }
        finish({ ok: true, data: parsed as Record<string, unknown> });
      } catch {
        finish({ ok: false, status: 400, error: 'JSON তথ্য পড়া যায়নি।' });
      }
    });

    req.on('error', () => {
      finish({ ok: false, status: 400, error: 'অনুরোধ গ্রহণ করতে সমস্যা হয়েছে।' });
    });
  });
}

export function toEnDigits(str: string): string {
  return str.replace(/[০-৯]/g, (ch) => BN_DIGIT_MAP[ch] || ch);
}

export function normalizePinInput(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const normalized = toEnDigits(String(raw)).trim();
  if (normalized.length < 4 || normalized.length > 20) return null;
  if (/[\x00-\x1f\x7f]/.test(normalized)) return null;
  return normalized;
}

export function normalizeLabelOrId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 80);
}

export function computePinHashHex(
  cleanPin: string,
  salt: string,
  algorithm: string
): string | null {
  if (!cleanPin || !salt || salt.length < 16 || salt.length > 128) return null;
  if (algorithm === 'pbkdf2-sha256') {
    // Must match src/services/firestoreService.ts WebCrypto PBKDF2:
    // UTF-8 encoded salt string (not hex-decoded bytes), 100,000 iterations, 256-bit SHA-256 key.
    return crypto.pbkdf2Sync(cleanPin, salt, 100000, 32, 'sha256').toString('hex');
  }
  if (algorithm === 'salted-sha256') {
    return crypto.createHash('sha256').update(`${salt}:${cleanPin}`, 'utf8').digest('hex');
  }
  return null;
}

export function verifyPinHash(
  cleanPin: string,
  salt: unknown,
  expectedHash: unknown,
  algorithm: unknown
): boolean {
  if (typeof salt !== 'string' || typeof expectedHash !== 'string' || typeof algorithm !== 'string') {
    return false;
  }
  if (!HEX_HASH_RE.test(expectedHash)) {
    return false;
  }
  const derivedHex = computePinHashHex(cleanPin, salt, algorithm);
  if (!derivedHex) return false;

  const actualBuf = Buffer.from(derivedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHash.toLowerCase(), 'hex');
  if (actualBuf.length === 0 || actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function getClientIpHash(req: ApiRequest): string {
  const xff = getHeaderString(req, 'x-forwarded-for');
  const firstIp = xff ? xff.split(',')[0]?.trim() : '';
  const realIp = getHeaderString(req, 'x-real-ip');
  const sockIp = req.socket?.remoteAddress || '';
  const ip = (firstIp || realIp || sockIp || 'unknown').slice(0, 128);
  const salt = (process.env.RATE_LIMIT_SALT || 'akb-rate-limit-v1').trim();
  return crypto.createHash('sha256').update(`${salt}:${ip}`, 'utf8').digest('hex');
}

export function parseIsoMs(val: unknown): number {
  if (typeof val !== 'string' || !val) return 0;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? ms : 0;
}

export function remainingMinutesBn(retryAfterMs: number): number {
  return Math.max(1, Math.ceil(retryAfterMs / 60000));
}

export interface RateLimitCheck {
  blocked: boolean;
  retryAfterMs: number;
  failedAttempts: number;
}

export async function checkRateLimit(
  db: Firestore,
  docId: string,
  nowMs: number = Date.now()
): Promise<RateLimitCheck> {
  const snap = await db.collection(RATE_LIMIT_COLLECTION).doc(docId).get();
  if (!snap.exists) {
    return { blocked: false, retryAfterMs: 0, failedAttempts: 0 };
  }
  const data = snap.data() || {};
  const lockedUntilMs = parseIsoMs(data.lockedUntil);
  if (lockedUntilMs > nowMs) {
    return {
      blocked: true,
      retryAfterMs: lockedUntilMs - nowMs,
      failedAttempts: typeof data.failedAttempts === 'number' ? data.failedAttempts : MAX_FAILED_ATTEMPTS,
    };
  }
  return {
    blocked: false,
    retryAfterMs: 0,
    failedAttempts: typeof data.failedAttempts === 'number' ? data.failedAttempts : 0,
  };
}

export async function recordFailedRateLimit(
  db: Firestore,
  docId: string,
  nowMs: number = Date.now()
): Promise<{ locked: boolean; retryAfterMs: number; failedAttempts: number; remainingAttempts: number }> {
  const ref = db.collection(RATE_LIMIT_COLLECTION).doc(docId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() || {} : {};
    const prevLockedUntilMs = parseIsoMs(data.lockedUntil);
    const windowExpired = prevLockedUntilMs > 0 && prevLockedUntilMs <= nowMs;
    const prevAttempts =
      !windowExpired && typeof data.failedAttempts === 'number' && Number.isFinite(data.failedAttempts)
        ? Math.max(0, Math.floor(data.failedAttempts))
        : 0;
    const nextAttempts = prevAttempts + 1;
    const shouldLock = nextAttempts >= MAX_FAILED_ATTEMPTS;
    const lockedUntilIso = shouldLock ? new Date(nowMs + LOCKOUT_MS).toISOString() : null;

    tx.set(ref, {
      failedAttempts: nextAttempts,
      lockedUntil: lockedUntilIso,
      updatedAt: new Date(nowMs).toISOString(),
    });

    return {
      locked: shouldLock,
      retryAfterMs: shouldLock ? LOCKOUT_MS : 0,
      failedAttempts: nextAttempts,
      remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - nextAttempts),
    };
  });
}

export async function clearRateLimit(db: Firestore, docId: string): Promise<void> {
  await db.collection(RATE_LIMIT_COLLECTION).doc(docId).delete().catch(() => {});
}
