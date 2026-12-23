import {
  computeNextFailureState,
  getAdminDb,
  getLockRemainingSec,
  readJsonBody,
  ROOM_FLOOR_MAP,
  signToken,
  TenantPinDoc,
  toEnDigits,
  verifyPinHash,
} from '../_lib/firebaseAdmin.js';

const TENANT_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const body = readJsonBody(req);
  const roomNo = Number(body.roomNo);
  const cleanPin = toEnDigits(body.pin).trim();

  if (!Number.isFinite(roomNo) || roomNo < 1 || roomNo > 35) {
    return res.status(400).json({
      success: false,
      error: 'সঠিক রুম নম্বর (১–৩৫) নির্বাচন করুন।',
    });
  }

  if (cleanPin.length < 4) {
    return res.status(400).json({
      success: false,
      error: 'কমপক্ষে ৪ সংখ্যার রুম পিন দিন।',
    });
  }

  try {
    const db = getAdminDb();
    const roomId = `room-${roomNo}`;
    const credRef = db.collection('tenantPinCredentials').doc(roomId);
    const credSnap = await credRef.get();

    if (!credSnap.exists) {
      return res.status(401).json({
        success: false,
        error: 'এই রুমের জন্য এখনো কোনো পিন সেট করা হয়নি।',
      });
    }

    const cred = credSnap.data() as TenantPinDoc;
    if (cred.status !== 'active') {
      return res.status(403).json({
        success: false,
        error: 'এই রুমের পিনটি বর্তমানে বাতিল বা নিষ্ক্রিয় আছে।',
      });
    }

    const lockSec = getLockRemainingSec(cred);
    if (lockSec > 0) {
      return res.status(429).json({
        success: false,
        error: `অনেকবার ভুল পিন দেওয়া হয়েছে। অনুগ্রহ করে ${Math.ceil(lockSec / 60)} মিনিট পর আবার চেষ্টা করুন।`,
      });
    }

    if (!verifyPinHash(cleanPin, cred)) {
      const nextState = computeNextFailureState(cred.failedAttempts || 0);
      await credRef
        .set(
          {
            failedAttempts: nextState.failedAttempts,
            lockedUntil: nextState.lockedUntil,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        )
        .catch(() => {});

      if (nextState.locked) {
        return res.status(429).json({
          success: false,
          error: 'পরপর ৫ বার ভুল পিন দেওয়ার কারণে ১৫ মিনিটের জন্য লক করা হয়েছে।',
        });
      }

      return res.status(401).json({
        success: false,
        error: 'ভুল রুম পিন কোড! সঠিক পিন দিয়ে আবার চেষ্টা করুন।',
      });
    }

    await credRef
      .set(
        {
          failedAttempts: 0,
          lockedUntil: null,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      )
      .catch(() => {});

    const roomSnap = await db.collection('rooms').doc(roomId).get();
    const roomData = roomSnap.exists ? roomSnap.data() : {};

    const tenantToken = signToken(
      {
        role: 'tenant',
        authType: 'pin',
        roomNo,
      },
      TENANT_TOKEN_TTL_MS
    );

    return res.status(200).json({
      success: true,
      role: 'tenant',
      readOnly: true,
      tenantToken,
      user: {
        roomNo,
        roomId,
        floor: Number(roomData?.floor) || ROOM_FLOOR_MAP[roomNo] || 2,
        name: String(roomData?.name || `ভাড়াটিয়া (রুম ${roomNo})`),
        phone: String(roomData?.phone || ''),
      },
    });
  } catch (err: any) {
    if (err?.message === 'FIREBASE_SERVICE_ACCOUNT_MISSING') {
      return res.status(503).json({
        success: false,
        error:
          'Vercel-এ FIREBASE_SERVICE_ACCOUNT সেট করা নেই। Vercel Settings → Environment Variables-এ Firebase Service Account JSON যোগ করে Redeploy করুন।',
      });
    }
    console.error('tenant-pin-login error:', err);
    return res.status(500).json({
      success: false,
      error: 'সার্ভারে রুম পিন যাচাইয়ের সময় সমস্যা হয়েছে।',
    });
  }
}
