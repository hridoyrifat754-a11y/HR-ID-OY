import { getFirebaseAdminServices, ROOM_FLOOR_MAP } from '../_lib/firebaseAdmin.js';
import {
  LOCKOUT_MS,
  MAX_FAILED_ATTEMPTS,
  checkRateLimit,
  getClientIpHash,
  getHeaderString,
  isAllowedSameOrigin,
  normalizePinInput,
  parseIsoMs,
  parseJsonBody,
  remainingMinutesBn,
  sendJson,
  setSecurityHeaders,
  verifyPinHash,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/pinSecurity.js';

const TENANT_PIN_COLLECTION = 'tenantPinCredentials';

function isPermissionOrAuthError(err: unknown): boolean {
  const e = err as { code?: string | number; message?: string } | null;
  const code = String(e?.code ?? '').toLowerCase();
  const msg = String(e?.message ?? '').toLowerCase();
  return (
    code === '7' ||
    code === '16' ||
    code.includes('permission-denied') ||
    code.includes('unauthenticated') ||
    code.includes('insufficient-permission') ||
    code.includes('invalid-credential') ||
    msg.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('default credentials') ||
    msg.includes('signblob') ||
    msg.includes('iam.serviceaccounts')
  );
}

function normalizeRoomNo(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 35) {
    return null;
  }
  return n;
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  setSecurityHeaders(res);

  const method = (req.method || '').toUpperCase();
  if (method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, {
      success: false,
      error: 'শুধুমাত্র POST অনুরোধ গ্রহণযোগ্য।',
    });
    return;
  }

  if (!isAllowedSameOrigin(req)) {
    sendJson(res, 403, {
      success: false,
      error: 'অননুমোদিত উৎস থেকে অনুরোধ প্রত্যাখ্যান করা হয়েছে।',
    });
    return;
  }

  const contentType = getHeaderString(req, 'content-type').toLowerCase();
  if (contentType && !contentType.includes('application/json')) {
    sendJson(res, 415, {
      success: false,
      error: 'অনুরোধের Content-Type অবশ্যই application/json হতে হবে।',
    });
    return;
  }

  const parsed = await parseJsonBody(req);
  if (!parsed.ok) {
    sendJson(res, parsed.status, { success: false, error: parsed.error });
    return;
  }

  const roomNo = normalizeRoomNo(parsed.data.roomNo);
  if (!roomNo) {
    sendJson(res, 400, {
      success: false,
      error: 'সঠিক রুম নম্বর (১–৩৫) নির্বাচন করুন।',
    });
    return;
  }

  const cleanPin = normalizePinInput(parsed.data.pin);
  if (!cleanPin) {
    sendJson(res, 400, {
      success: false,
      error: 'কমপক্ষে ৪ সংখ্যার সঠিক রুম পিন দিন।',
    });
    return;
  }

  const adminInit = getFirebaseAdminServices();
  if (!adminInit.ok) {
    sendJson(res, 503, {
      success: false,
      error: adminInit.messageBn,
      code: adminInit.errorCode,
    });
    return;
  }

  const { db, auth } = adminInit.services;
  const nowMs = Date.now();
  const roomId = `room-${roomNo}`;
  const ipHash = getClientIpHash(req);
  const ipLimitDocId = `ip-tenant-${ipHash}`;
  const ipLimitRef = db.collection('authRateLimits').doc(ipLimitDocId);
  const credRef = db.collection(TENANT_PIN_COLLECTION).doc(roomId);

  try {
    // 1. Check IP rate limit before reading credentials or running PBKDF2
    const ipLimit = await checkRateLimit(db, ipLimitDocId, nowMs);
    if (ipLimit.blocked) {
      const waitMin = remainingMinutesBn(ipLimit.retryAfterMs);
      res.setHeader('Retry-After', String(Math.ceil(ipLimit.retryAfterMs / 1000)));
      sendJson(res, 429, {
        success: false,
        error: `একাধিক ভুল পিনের কারণে লগইন সাময়িকভাবে বন্ধ আছে। ${waitMin} মিনিট পর আবার চেষ্টা করুন।`,
      });
      return;
    }

    // 2. Load room PIN hash from persistent Firestore
    const credSnap = await credRef.get();
    if (!credSnap.exists) {
      sendJson(res, 401, {
        success: false,
        error: 'এই রুমের জন্য এখনো কোনো পিন সেট করা হয়নি। মূল অ্যাডমিনের সাথে যোগাযোগ করুন।',
      });
      return;
    }

    const cred = credSnap.data() || {};
    if (cred.status !== 'active') {
      sendJson(res, 403, {
        success: false,
        error: 'এই রুমের পিনটি বর্তমানে বাতিল বা নিষ্ক্রিয় আছে।',
      });
      return;
    }

    const lockedUntilMs = parseIsoMs(cred.lockedUntil);
    if (lockedUntilMs > nowMs) {
      const retryMs = lockedUntilMs - nowMs;
      res.setHeader('Retry-After', String(Math.ceil(retryMs / 1000)));
      sendJson(res, 429, {
        success: false,
        error: `বারবার ভুল পিন দেওয়ার কারণে এই রুমের লগইন সাময়িকভাবে লক করা হয়েছে। ${remainingMinutesBn(retryMs)} মিনিট পর আবার চেষ্টা করুন।`,
      });
      return;
    }

    // 3. Timing-safe server-side PIN hash verification
    const pinMatched = verifyPinHash(cleanPin, cred.pinSalt, cred.pinHash, cred.algorithm);
    if (!pinMatched) {
      const failOutcome = await db.runTransaction(async (tx) => {
        const [ipSnap, freshCred] = await Promise.all([tx.get(ipLimitRef), tx.get(credRef)]);

        const ipData = ipSnap.exists ? ipSnap.data() || {} : {};
        const prevIpLockMs = parseIsoMs(ipData.lockedUntil);
        const ipReset = prevIpLockMs > 0 && prevIpLockMs <= nowMs;
        const prevIpAttempts =
          !ipReset && typeof ipData.failedAttempts === 'number' && Number.isFinite(ipData.failedAttempts)
            ? Math.max(0, Math.floor(ipData.failedAttempts))
            : 0;
        const nextIpAttempts = prevIpAttempts + 1;
        const ipAlreadyLocked = prevIpLockMs > nowMs;
        const ipNowLocked = ipAlreadyLocked || nextIpAttempts >= MAX_FAILED_ATTEMPTS;
        const ipLockedUntilIso = ipAlreadyLocked
          ? String(ipData.lockedUntil)
          : ipNowLocked
            ? new Date(nowMs + LOCKOUT_MS).toISOString()
            : null;
        const ipRetryMs = ipAlreadyLocked ? prevIpLockMs - nowMs : ipNowLocked ? LOCKOUT_MS : 0;

        tx.set(ipLimitRef, {
          failedAttempts: nextIpAttempts,
          lockedUntil: ipLockedUntilIso,
          updatedAt: new Date(nowMs).toISOString(),
        });

        let roomLocked = false;
        let roomRetryMs = 0;
        if (freshCred.exists) {
          const cData = freshCred.data() || {};
          if (cData.status === 'active') {
            const prevRLockMs = parseIsoMs(cData.lockedUntil);
            const rReset = prevRLockMs > 0 && prevRLockMs <= nowMs;
            const prevRAttempts =
              !rReset && typeof cData.failedAttempts === 'number' && Number.isFinite(cData.failedAttempts)
                ? Math.max(0, Math.floor(cData.failedAttempts))
                : 0;
            const nextRAttempts = Math.min(1000, prevRAttempts + 1);
            const rAlreadyLocked = prevRLockMs > nowMs;
            roomLocked = rAlreadyLocked || nextRAttempts >= MAX_FAILED_ATTEMPTS;
            roomRetryMs = rAlreadyLocked ? prevRLockMs - nowMs : roomLocked ? LOCKOUT_MS : 0;
            const rLockedUntilIso = rAlreadyLocked
              ? String(cData.lockedUntil)
              : roomLocked
                ? new Date(nowMs + LOCKOUT_MS).toISOString()
                : null;
            tx.update(credRef, {
              failedAttempts: nextRAttempts,
              lockedUntil: rLockedUntilIso,
              updatedAt: new Date(nowMs).toISOString(),
            });
          }
        }

        return {
          locked: ipNowLocked || roomLocked,
          retryAfterMs: Math.max(ipRetryMs, roomRetryMs),
          remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - nextIpAttempts),
        };
      });

      if (failOutcome.locked) {
        const waitMin = remainingMinutesBn(failOutcome.retryAfterMs);
        res.setHeader('Retry-After', String(Math.ceil(failOutcome.retryAfterMs / 1000)));
        sendJson(res, 429, {
          success: false,
          error: `বারবার ভুল পিন দেওয়ার কারণে লগইন সাময়িকভাবে বন্ধ করা হয়েছে। ${waitMin} মিনিট পর আবার চেষ্টা করুন।`,
        });
        return;
      }

      sendJson(res, 401, {
        success: false,
        error: `ভুল রুম পিন কোড! আরও ${failOutcome.remainingAttempts} বার চেষ্টা করা যাবে।`,
      });
      return;
    }

    // 4. Atomically re-check lock & active status before minting Firebase Custom Token
    const gate = await db.runTransaction(async (tx) => {
      const [ipSnap, freshCred] = await Promise.all([tx.get(ipLimitRef), tx.get(credRef)]);

      const ipData = ipSnap.exists ? ipSnap.data() || {} : {};
      const ipLockedMs = parseIsoMs(ipData.lockedUntil);
      if (ipLockedMs > nowMs) {
        return { allowed: false as const, status: 429 as const, retryAfterMs: ipLockedMs - nowMs };
      }

      if (!freshCred.exists) {
        return { allowed: false as const, status: 403 as const, retryAfterMs: 0 };
      }
      const cData = freshCred.data() || {};
      if (cData.status !== 'active') {
        return { allowed: false as const, status: 403 as const, retryAfterMs: 0 };
      }
      const roomLockedMs = parseIsoMs(cData.lockedUntil);
      if (roomLockedMs > nowMs) {
        return { allowed: false as const, status: 429 as const, retryAfterMs: roomLockedMs - nowMs };
      }

      tx.update(credRef, {
        failedAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(nowMs).toISOString(),
      });
      if (ipSnap.exists) {
        tx.delete(ipLimitRef);
      }
      return { allowed: true as const, status: 200 as const, retryAfterMs: 0 };
    });

    if (!gate.allowed) {
      if (gate.status === 429) {
        const waitMin = remainingMinutesBn(gate.retryAfterMs);
        res.setHeader('Retry-After', String(Math.ceil(gate.retryAfterMs / 1000)));
        sendJson(res, 429, {
          success: false,
          error: `একাধিক ভুল পিনের কারণে লগইন সাময়িকভাবে বন্ধ আছে। ${waitMin} মিনিট পর আবার চেষ্টা করুন।`,
        });
        return;
      }
      sendJson(res, 403, {
        success: false,
        error: 'এই রুমের পিনটি বর্তমানে বাতিল বা নিষ্ক্রিয় আছে।',
      });
      return;
    }

    // 5. Fetch room display info & mint strictly room-scoped read-only Firebase Custom Token
    const roomSnap = await db.collection('rooms').doc(roomId).get();
    const roomData = roomSnap.exists ? roomSnap.data() || {} : {};

    const customUid = `tenant-pin:${roomId}`;
    const customToken = await auth.createCustomToken(customUid, {
      role: 'tenant',
      authType: 'pin',
      roomNo,
      readOnly: true,
    });

    sendJson(res, 200, {
      success: true,
      role: 'tenant',
      readOnly: true,
      customToken,
      user: {
        roomNo,
        roomId,
        floor: Number(roomData.floor) || ROOM_FLOOR_MAP[roomNo] || 2,
        name: String(roomData.name || `ভাড়াটিয়া (রুম ${roomNo})`).slice(0, 120),
        phone: String(roomData.phone || '').slice(0, 40),
      },
    });
  } catch (err) {
    if (isPermissionOrAuthError(err)) {
      sendJson(res, 503, {
        success: false,
        error:
          'সার্ভার থেকে Firebase ডেটাবেজ বা Auth ব্যবহারের অনুমতি নেই। Service Account IAM রোল পরীক্ষা করুন।',
        code: 'FIREBASE_PERMISSION_DENIED',
      });
      return;
    }

    sendJson(res, 500, {
      success: false,
      error: 'সার্ভারে রুম পিন যাচাইয়ের সময় সমস্যা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।',
    });
  }
}
