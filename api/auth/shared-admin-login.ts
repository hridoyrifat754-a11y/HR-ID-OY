import type { DocumentSnapshot } from 'firebase-admin/firestore';
import { getFirebaseAdminServices } from '../_lib/firebaseAdmin.js';
import {
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_MS,
  checkRateLimit,
  getClientIpHash,
  getHeaderString,
  isAllowedSameOrigin,
  normalizeLabelOrId,
  normalizePinInput,
  parseIsoMs,
  parseJsonBody,
  recordFailedRateLimit,
  remainingMinutesBn,
  sendJson,
  setSecurityHeaders,
  verifyPinHash,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/pinSecurity.js';

const SHARED_ADMINS_COLLECTION = 'sharedAdmins';
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function buildSharedAdminUid(viewerId: string): string {
  const clean = viewerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  return `shared-admin:${clean}`;
}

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

  const cleanPin = normalizePinInput(parsed.data.pin);
  if (!cleanPin) {
    sendJson(res, 400, {
      success: false,
      error: 'কমপক্ষে ৪ সংখ্যার সঠিক ভিউয়ার পিন দিন।',
    });
    return;
  }

  const labelOrId = normalizeLabelOrId(parsed.data.labelOrId);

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
  const ipHash = getClientIpHash(req);
  const ipLimitDocId = `ip-${ipHash}`;

  try {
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

    const snap = await db.collection(SHARED_ADMINS_COLLECTION).limit(100).get();
    const docs = snap.docs;

    let candidateDocs: DocumentSnapshot[] = [];
    let matchedSpecificDoc: DocumentSnapshot | null = null;

    if (labelOrId) {
      const targetLower = labelOrId.toLowerCase();
      matchedSpecificDoc =
        docs.find((d) => d.id === labelOrId) ||
        docs.find((d) => {
          const data = d.data();
          const lbl = typeof data?.label === 'string' ? data.label.trim().toLowerCase() : '';
          return lbl === targetLower;
        }) ||
        null;

      if (matchedSpecificDoc) {
        const data = matchedSpecificDoc.data() || {};
        if (data.status !== 'approved') {
          await recordFailedRateLimit(db, ipLimitDocId, nowMs);
          sendJson(res, 403, {
            success: false,
            error:
              'এই শেয়ার অ্যাডমিন অ্যাকাউন্টটি এখনও মূল অ্যাডমিনের অনুমোদনের অপেক্ষায় আছে অথবা স্থগিত/বাতিল করা হয়েছে।',
          });
          return;
        }

        const lockedUntilMs = parseIsoMs(data.lockedUntil);
        if (lockedUntilMs > nowMs) {
          const retryMs = lockedUntilMs - nowMs;
          res.setHeader('Retry-After', String(Math.ceil(retryMs / 1000)));
          sendJson(res, 429, {
            success: false,
            error: `বারবার ভুল পিন দেওয়ার কারণে এই ভিউয়ার অ্যাকাউন্ট সাময়িকভাবে লক করা হয়েছে। ${remainingMinutesBn(retryMs)} মিনিট পর আবার চেষ্টা করুন।`,
          });
          return;
        }

        candidateDocs = [matchedSpecificDoc];
      } else {
        candidateDocs = [];
      }
    } else {
      candidateDocs = docs.filter((d) => {
        const data = d.data() || {};
        if (data.status !== 'approved') return false;
        const lockedUntilMs = parseIsoMs(data.lockedUntil);
        return lockedUntilMs <= nowMs;
      });
    }

    let matchedDoc: DocumentSnapshot | null = null;
    for (const d of candidateDocs) {
      const data = d.data();
      if (!data) continue;
      if (verifyPinHash(cleanPin, data.pinSalt, data.pinHash, data.algorithm)) {
        matchedDoc = d;
        break;
      }
    }

    const ipLimitRef = db.collection('authRateLimits').doc(ipLimitDocId);

    if (!matchedDoc) {
      const failOutcome = await db.runTransaction(async (tx) => {
        const ipSnap = await tx.get(ipLimitRef);
        const viewerSnap = matchedSpecificDoc ? await tx.get(matchedSpecificDoc.ref) : null;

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

        let viewerLocked = false;
        let viewerRetryMs = 0;
        if (viewerSnap && viewerSnap.exists) {
          const vData = viewerSnap.data() || {};
          if (vData.status === 'approved') {
            const prevVLockMs = parseIsoMs(vData.lockedUntil);
            const vReset = prevVLockMs > 0 && prevVLockMs <= nowMs;
            const prevVAttempts =
              !vReset && typeof vData.failedAttempts === 'number' && Number.isFinite(vData.failedAttempts)
                ? Math.max(0, Math.floor(vData.failedAttempts))
                : 0;
            const nextVAttempts = Math.min(1000, prevVAttempts + 1);
            const vAlreadyLocked = prevVLockMs > nowMs;
            viewerLocked = vAlreadyLocked || nextVAttempts >= MAX_FAILED_ATTEMPTS;
            viewerRetryMs = vAlreadyLocked ? prevVLockMs - nowMs : viewerLocked ? LOCKOUT_MS : 0;
            const vLockedUntilIso = vAlreadyLocked
              ? String(vData.lockedUntil)
              : viewerLocked
                ? new Date(nowMs + LOCKOUT_MS).toISOString()
                : null;
            tx.update(matchedSpecificDoc!.ref, {
              failedAttempts: nextVAttempts,
              lockedUntil: vLockedUntilIso,
              updatedAt: new Date(nowMs).toISOString(),
            });
          }
        }

        return {
          locked: ipNowLocked || viewerLocked,
          retryAfterMs: Math.max(ipRetryMs, viewerRetryMs),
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
        error: `ভুল বা অননুমোদিত ভিউয়ার পিন। আরও ${failOutcome.remainingAttempts} বার চেষ্টা করা যাবে।`,
      });
      return;
    }

    const viewerId = matchedDoc.id;
    if (!SAFE_ID_RE.test(viewerId)) {
      sendJson(res, 500, {
        success: false,
        error: 'ভিউয়ার অ্যাকাউন্টের আইডি সঠিক ফরম্যাটে নেই। মূল অ্যাডমিনের সাথে যোগাযোগ করুন।',
      });
      return;
    }

    const viewerData = matchedDoc.data() || {};
    const safeLabel =
      typeof viewerData.label === 'string' && viewerData.label.trim()
        ? viewerData.label.trim().slice(0, 80)
        : 'শেয়ার অ্যাডমিন (শুধু দর্শন)';

    const gate = await db.runTransaction(async (tx) => {
      const [ipSnap, fresh] = await Promise.all([tx.get(ipLimitRef), tx.get(matchedDoc!.ref)]);

      const ipData = ipSnap.exists ? ipSnap.data() || {} : {};
      const ipLockedMs = parseIsoMs(ipData.lockedUntil);
      if (ipLockedMs > nowMs) {
        return { allowed: false as const, status: 429 as const, retryAfterMs: ipLockedMs - nowMs };
      }

      if (!fresh.exists) {
        return { allowed: false as const, status: 403 as const, retryAfterMs: 0 };
      }
      const data = fresh.data() || {};
      if (data.status !== 'approved') {
        return { allowed: false as const, status: 403 as const, retryAfterMs: 0 };
      }
      const viewerLockedMs = parseIsoMs(data.lockedUntil);
      if (viewerLockedMs > nowMs) {
        return { allowed: false as const, status: 429 as const, retryAfterMs: viewerLockedMs - nowMs };
      }

      tx.update(matchedDoc!.ref, {
        failedAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(nowMs).toISOString(),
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
        error: 'এই ভিউয়ার অ্যাকাউন্টটির অনুমোদন বাতিল বা স্থগিত করা হয়েছে।',
      });
      return;
    }

    const customUid = buildSharedAdminUid(viewerId);
    const customToken = await auth.createCustomToken(customUid, {
      role: 'shared_admin',
      viewerId,
      readOnly: true,
    });

    sendJson(res, 200, {
      success: true,
      customToken,
      viewer: {
        id: viewerId,
        label: safeLabel,
        readOnly: true,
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
      error: 'সার্ভারে পিন যাচাইয়ের সময় সমস্যা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।',
    });
  }
}
