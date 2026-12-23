import {
  fetchFullDatabaseFromFirestore,
  getAdminDb,
  sanitizeDatabaseForGuest,
  sanitizeDatabaseForTenant,
  verifyToken,
} from './_lib/firebaseAdmin.js';

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    return res.status(405).json({
      success: false,
      error: 'Vercel সার্ভারলেস মোডে ডেটা পরিবর্তন শুধুমাত্র মূল এডমিন (Google + Firestore) থেকে হবে।',
    });
  }

  try {
    const db = getAdminDb();

    // 1. Check Shared Admin (Read-Only Viewer) token
    const rawSharedToken = String(req.headers['x-shared-admin-token'] || '').trim();
    const sharedPayload = verifyToken(rawSharedToken);
    if (sharedPayload && sharedPayload.role === 'shared_admin' && sharedPayload.viewerId) {
      const viewerSnap = await db.collection('sharedAdmins').doc(String(sharedPayload.viewerId)).get();
      if (viewerSnap.exists && viewerSnap.data()?.status === 'approved') {
        const viewerData = viewerSnap.data()!;
        const fullDb = await fetchFullDatabaseFromFirestore(db);
        return res.status(200).json({
          database: fullDb,
          isOwner: false,
          readOnly: true,
          accessScope: 'shared_admin',
          viewerId: viewerSnap.id,
          viewerLabel: viewerData.label || sharedPayload.label || 'শেয়ার অ্যাডমিন',
          lastUpdated: fullDb.lastUpdated,
          ownerName: 'হৃদয়',
          role: 'কর্তৃপক্ষ',
        });
      }
    }

    // 2. Check Tenant PIN token
    const rawTenantToken = String(req.headers['x-tenant-token'] || '').trim();
    const tenantPayload = verifyToken(rawTenantToken);
    if (
      tenantPayload &&
      tenantPayload.role === 'tenant' &&
      typeof tenantPayload.roomNo === 'number'
    ) {
      const roomNo = tenantPayload.roomNo;
      const credSnap = await db.collection('tenantPinCredentials').doc(`room-${roomNo}`).get();
      if (credSnap.exists && credSnap.data()?.status === 'active') {
        const fullDb = await fetchFullDatabaseFromFirestore(db);
        return res.status(200).json({
          database: sanitizeDatabaseForTenant(fullDb, roomNo),
          isOwner: false,
          readOnly: true,
          accessScope: 'tenant',
          roomNo,
          lastUpdated: fullDb.lastUpdated,
          ownerName: 'হৃদয়',
          role: 'কর্তৃপক্ষ',
        });
      }
    }

    // 3. Fallback: Guest (non-PII room directory only)
    const fullDb = await fetchFullDatabaseFromFirestore(db);
    return res.status(200).json({
      database: sanitizeDatabaseForGuest(fullDb),
      isOwner: false,
      readOnly: true,
      accessScope: 'guest',
      lastUpdated: fullDb.lastUpdated,
      ownerName: 'হৃদয়',
      role: 'কর্তৃপক্ষ',
    });
  } catch (err: any) {
    if (err?.message === 'FIREBASE_SERVICE_ACCOUNT_MISSING') {
      return res.status(503).json({
        success: false,
        error: 'Vercel-এ FIREBASE_SERVICE_ACCOUNT কনফিগার করা হয়নি।',
      });
    }
    console.error('api/database error:', err);
    return res.status(500).json({
      success: false,
      error: 'ডাটাবেজ লোড করতে সমস্যা হয়েছে।',
    });
  }
}
