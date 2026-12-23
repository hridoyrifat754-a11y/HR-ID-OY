import crypto from 'crypto';
import { cert, getApps, initializeApp, App } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

export const FIREBASE_DATABASE_ID = 'ai-studio-e75d5a9a-b7b7-44fe-98a8-edbbf5a0e60d';
export const BUILDING_DOC_ID = 'alam-khan-building';

export const ROOM_FLOOR_MAP: Record<number, number> = {
  1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 34: 2, 35: 2,
  6: 3, 7: 3, 8: 3,
  9: 4, 10: 4, 11: 4, 12: 4, 13: 4, 14: 4, 15: 4, 16: 4,
  17: 5, 18: 5, 19: 5, 20: 5, 21: 5, 22: 5, 23: 5, 24: 5,
  25: 6, 26: 6, 27: 6, 28: 6, 29: 6, 30: 6, 31: 6, 32: 6,
  33: 7,
};

export interface PinDoc {
  pinSalt?: string;
  pinHash?: string;
  algorithm?: 'salted-sha256' | 'pbkdf2-sha256';
  status?: string;
  failedAttempts?: number;
  lockedUntil?: string | null;
}

export interface SharedAdminDoc extends PinDoc {
  id: string;
  label: string;
  note?: string;
  status: 'pending' | 'approved' | 'suspended' | 'revoked';
  createdAt?: string;
  updatedAt?: string;
  approvedAt?: string | null;
  revokedAt?: string | null;
  lastLoginAt?: string | null;
}

export interface TenantPinDoc extends PinDoc {
  roomId: string;
  roomNo: number;
  status: 'active' | 'revoked';
  updatedAt?: string;
}

const MAX_AUTH_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

let cachedServiceAccount: Record<string, any> | null = null;
let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;

function parseServiceAccount(): Record<string, any> | null {
  if (cachedServiceAccount) return cachedServiceAccount;
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.project_id && parsed.private_key && parsed.client_email) {
      if (typeof parsed.private_key === 'string') {
        parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
      }
      cachedServiceAccount = parsed;
      return parsed;
    }
  } catch {
    // Try base64 fallback
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf-8');
      const parsed = JSON.parse(decoded);
      if (parsed && parsed.project_id && parsed.private_key && parsed.client_email) {
        if (typeof parsed.private_key === 'string') {
          parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
        }
        cachedServiceAccount = parsed;
        return parsed;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function isFirebaseAdminConfigured(): boolean {
  return Boolean(parseServiceAccount());
}

export function getAdminDb(): Firestore {
  if (cachedDb) return cachedDb;

  const serviceAccount = parseServiceAccount();
  if (!serviceAccount) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_MISSING');
  }

  if (!cachedApp) {
    const existing = getApps();
    cachedApp = existing.length > 0
      ? existing[0]
      : initializeApp({
          credential: cert(serviceAccount),
          projectId: serviceAccount.project_id,
        });
  }

  const dbId = (process.env.FIREBASE_DATABASE_ID || FIREBASE_DATABASE_ID).trim();
  cachedDb = getFirestore(cachedApp, dbId);
  return cachedDb;
}

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  const sa = parseServiceAccount();
  if (sa?.private_key) {
    return crypto
      .createHash('sha256')
      .update(`alam-khan-building-session:${sa.private_key}`)
      .digest('hex');
  }
  throw new Error('SESSION_SECRET_MISSING');
}

export function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a), 'utf-8');
  const bufB = Buffer.from(String(b), 'utf-8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function toEnDigits(input: unknown): string {
  const bn = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(input ?? '').replace(/[০-৯]/g, (d) => String(bn.indexOf(d)));
}

export function verifyPinHash(pin: string, doc: PinDoc): boolean {
  const cleanPin = toEnDigits(pin).trim();
  const salt = String(doc?.pinSalt || '');
  const expectedHash = String(doc?.pinHash || '');
  if (!cleanPin || !salt || !expectedHash) return false;

  const algorithm = doc.algorithm || 'salted-sha256';
  let computed = '';

  if (algorithm === 'pbkdf2-sha256') {
    computed = crypto.pbkdf2Sync(cleanPin, salt, 100000, 32, 'sha256').toString('hex');
  } else {
    computed = crypto.createHash('sha256').update(`${salt}:${cleanPin}`).digest('hex');
  }

  return timingSafeCompare(computed, expectedHash);
}

export function getLockRemainingSec(doc: PinDoc): number {
  if (!doc?.lockedUntil) return 0;
  const lockedMs = Date.parse(String(doc.lockedUntil));
  if (!Number.isFinite(lockedMs) || lockedMs <= Date.now()) return 0;
  return Math.ceil((lockedMs - Date.now()) / 1000);
}

export function computeNextFailureState(currentAttempts = 0): {
  failedAttempts: number;
  lockedUntil: string | null;
  locked: boolean;
  remaining: number;
} {
  const next = Number(currentAttempts || 0) + 1;
  if (next >= MAX_AUTH_ATTEMPTS) {
    return {
      failedAttempts: next,
      lockedUntil: new Date(Date.now() + LOCK_DURATION_MS).toISOString(),
      locked: true,
      remaining: 0,
    };
  }
  return {
    failedAttempts: next,
    lockedUntil: null,
    locked: false,
    remaining: Math.max(0, MAX_AUTH_ATTEMPTS - next),
  };
}

export function signToken(payloadObj: Record<string, any>, ttlMs: number): string {
  const secret = getSessionSecret();
  const payload = Buffer.from(
    JSON.stringify({ ...payloadObj, exp: Date.now() + ttlMs })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(rawToken?: string | null): Record<string, any> | null {
  const raw = String(rawToken || '').trim();
  if (!raw || !raw.includes('.')) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;

  try {
    const secret = getSessionSecret();
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    if (!timingSafeCompare(sig, expected)) return null;

    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function readJsonBody(req: any): Record<string, any> {
  if (!req?.body) return {};
  if (typeof req.body === 'object') return req.body;
  try {
    return JSON.parse(String(req.body));
  } catch {
    return {};
  }
}

function getDefaultSettings() {
  return {
    buildingName: 'আলম খান বিল্ডিং',
    buildingAddress: 'ঢাকা, বাংলাদেশ',
    landlordName: 'হৃদয়',
    landlordTitle: 'কর্তৃপক্ষ',
    landlordPhone: '01939022271 / 09638194963',
    defaultUnitRate: 12,
    useBengaliDigits: true,
  };
}

export async function fetchFullDatabaseFromFirestore(db: Firestore) {
  const [
    buildingSnap,
    roomsSnap,
    sharedSnap,
    billsSnap,
    paymentsSnap,
    complaintsSnap,
    approvalsSnap,
  ] = await Promise.all([
    db.collection('buildings').doc(BUILDING_DOC_ID).get(),
    db.collection('rooms').get(),
    db.collection('sharedMeters').get(),
    db.collection('bills').get(),
    db.collection('payments').get(),
    db.collection('complaints').get(),
    db.collection('loginApprovals').get(),
  ]);

  const settings = buildingSnap.exists
    ? { ...getDefaultSettings(), ...buildingSnap.data() }
    : getDefaultSettings();

  const roomMap = new Map<number, any>();
  roomsSnap.forEach((d) => {
    const data = d.data();
    const no = Number(data?.no);
    if (no >= 1 && no <= 35) {
      roomMap.set(no, {
        ...data,
        id: data.id || `room-${no}`,
        no,
        floor: Number(data.floor) || ROOM_FLOOR_MAP[no] || 2,
      });
    }
  });

  const rooms = [];
  for (let i = 1; i <= 35; i++) {
    rooms.push(
      roomMap.get(i) || {
        id: `room-${i}`,
        no: i,
        floor: ROOM_FLOOR_MAP[i] || 2,
        name: '',
        phone: '',
        rent: 0,
        rate: Number(settings.defaultUnitRate) || 12,
        isOccupied: false,
        notes: '',
      }
    );
  }

  const shared = sharedSnap.docs.map((d) => d.data());
  const bills = billsSnap.docs.map((d) => d.data());
  const payments = paymentsSnap.docs.map((d) => d.data());
  const complaints = complaintsSnap.docs
    .map((d) => d.data())
    .sort((a, b) => String(b?.createdAt || '').localeCompare(String(a?.createdAt || '')));
  const loginApprovals = approvalsSnap.docs
    .map((d) => d.data())
    .sort((a, b) => Number(a?.roomNo || 0) - Number(b?.roomNo || 0));

  return {
    rooms,
    shared,
    bills,
    payments,
    complaints,
    loginApprovals,
    settings,
    lastUpdated: String((settings as any).updatedAt || new Date().toISOString()),
  };
}

export function sanitizeDatabaseForGuest(dbData: any) {
  const defaultRate = dbData?.settings?.defaultUnitRate ?? 12;
  return {
    rooms: (dbData.rooms || []).map((r: any) => ({
      id: r.id,
      no: Number(r.no),
      floor: Number(r.floor) || ROOM_FLOOR_MAP[Number(r.no)] || 2,
      name: '',
      phone: '',
      rent: 0,
      rate: defaultRate,
      isOccupied: Boolean(r.isOccupied),
      notes: '',
    })),
    shared: [],
    bills: [],
    payments: [],
    loginApprovals: [],
    complaints: [],
    settings: {
      buildingName: dbData?.settings?.buildingName || 'আলম খান বিল্ডিং',
      buildingAddress: dbData?.settings?.buildingAddress || 'ঢাকা, বাংলাদেশ',
      landlordName: dbData?.settings?.landlordName || 'হৃদয়',
      landlordTitle:
        dbData?.settings?.landlordTitle && !String(dbData.settings.landlordTitle).includes('পরিচালক')
          ? dbData.settings.landlordTitle
          : 'কর্তৃপক্ষ',
      landlordPhone: dbData?.settings?.landlordPhone || '01939022271 / 09638194963',
      defaultUnitRate: defaultRate,
      useBengaliDigits: Boolean(dbData?.settings?.useBengaliDigits ?? true),
    },
    lastUpdated: dbData.lastUpdated,
  };
}

export function sanitizeDatabaseForTenant(dbData: any, roomNo: number) {
  return {
    rooms: (dbData.rooms || []).filter((r: any) => Number(r.no) === roomNo),
    shared: (dbData.shared || []).filter(
      (s: any) => Array.isArray(s.rooms) && s.rooms.map(Number).includes(roomNo)
    ),
    bills: (dbData.bills || []).filter((b: any) => Number(b.roomNo) === roomNo),
    payments: (dbData.payments || []).filter((p: any) => Number(p.roomNo) === roomNo),
    loginApprovals: (dbData.loginApprovals || []).filter((a: any) => Number(a.roomNo) === roomNo),
    complaints: (dbData.complaints || []).filter((c: any) => Number(c.roomNo) === roomNo),
    settings: dbData.settings,
    lastUpdated: dbData.lastUpdated,
  };
}
