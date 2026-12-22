import {
  computeNextFailureState,
  getAdminDb,
  getLockRemainingSec,
  readJsonBody,
  SharedAdminDoc,
  signToken,
  toEnDigits,
  verifyPinHash,
} from '../_lib/firebaseAdmin.js';

const SHARED_ADMIN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const body = readJsonBody(req);
  const cleanPin = toEnDigits(body.pin).trim();
  const labelOrId = String(body.labelOrId || '').trim().toLowerCase();

  if (cleanPin.length < 4) {
    return res.status(400).json({
      success: false,
      error: 'কমপক্ষে ৪ সংখ্যার ভিউয়ার পিন দিন।',
    });
  }

  try {
    const db = getAdminDb();
    const snap = await db.collection('sharedAdmins').get();

    if (snap.empty) {
      return res.status(401).json({
        success: false,
        error: 'এখনো কোনো শেয়ার অ্যাডমিন পিন তৈরি করা হয়নি। মূল এডমিন (হৃদয়) প্যানেল থেকে তৈরি করুন।',
      });
    }

    const allDocs: SharedAdminDoc[] = snap.docs.map((d) => ({
      ...(d.data() as SharedAdminDoc),
      id: d.id,
    }));

    // If user typed a name/label or ID, prefer matching that record first
    let candidates = labelOrId
      ? allDocs.filter(
          (v) =>
            v.id.toLowerCase() === labelOrId ||
            String(v.label || '').trim().toLowerCase() === labelOrId
        )
      : allDocs;

    // Fallback to all approved records if optional name had a minor typo
    if (candidates.length === 0) {
      candidates = allDocs;
    }

    const approvedCandidates = candidates.filter((v) => v.status === 'approved');
    if (approvedCandidates.length === 0) {
      const hasPending = candidates.some((v) => v.status === 'pending');
      const hasSuspended = candidates.some((v) => v.status === 'suspended');
      if (hasPending) {
        return res.status(403).json({
          success: false,
          error: 'এই শেয়ার অ্যাডমিন অ্যাকাউন্টটি এখনো মূল এডমিনের অনুমোদনের অপেক্ষায় আছে।',
        });
      }
      if (hasSuspended) {
        return res.status(403).json({
          success: false,
          error: 'এই শেয়ার অ্যাডমিন অ্যাকাউন্টটি সাময়িকভাবে স্থগিত করা হয়েছে।',
        });
      }
      return res.status(401).json({
        success: false,
        error: 'ভুল বা বাতিলকৃত ভিউয়ার পিন কোড।',
      });
    }

    let matched: SharedAdminDoc | null = null;
    for (const candidate of approvedCandidates) {
      const lockSec = getLockRemainingSec(candidate);
      if (lockSec > 0) {
        if (approvedCandidates.length === 1) {
          return res.status(429).json({
            success: false,
            error: `অনেকবার ভুল পিন দেওয়া হয়েছে। অনুগ্রহ করে ${Math.ceil(lockSec / 60)} মিনিট পর আবার চেষ্টা করুন।`,
          });
        }
        continue;
      }

      if (verifyPinHash(cleanPin, candidate)) {
        matched = candidate;
        break;
      }
    }

    if (!matched) {
      // Increment failure counter only when narrowed to a single candidate
      if (approvedCandidates.length === 1) {
        const target = approvedCandidates[0];
        const nextState = computeNextFailureState(target.failedAttempts || 0);
        await db
          .collection('sharedAdmins')
          .doc(target.id)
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
      }

      return res.status(401).json({
        success: false,
        error: 'ভুল ভিউয়ার পিন কোড! সঠিক পিন দিয়ে আবার চেষ্টা করুন।',
      });
    }

    const nowIso = new Date().toISOString();
    await db
      .collection('sharedAdmins')
      .doc(matched.id)
      .set(
        {
          failedAttempts: 0,
          lockedUntil: null,
          lastLoginAt: nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      )
      .catch(() => {});

    const sharedAdminToken = signToken(
      {
        role: 'shared_admin',
        viewerId: matched.id,
        label: matched.label,
      },
      SHARED_ADMIN_TTL_MS
    );

    return res.status(200).json({
      success: true,
      role: 'shared_admin',
      readOnly: true,
      sharedAdminToken,
      viewer: {
        id: matched.id,
        label: matched.label,
        note: matched.note || '',
        status: matched.status,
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
    console.error('shared-admin-login error:', err);
    return res.status(500).json({
      success: false,
      error: 'সার্ভারে পিন যাচাইয়ের সময় সমস্যা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।',
    });
  }
}
