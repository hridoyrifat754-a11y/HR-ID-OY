import crypto from 'node:crypto';
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export const DEFAULT_PROJECT_ID = 'gen-lang-client-0368614825';
export const FIREBASE_DATABASE_ID = 'ai-studio-e75d5a9a-b7b7-44fe-98a8-edbbf5a0e60d';
export const BUILDING_DOC_ID = 'alam-khan-building';
const ADMIN_APP_NAME = 'akb-vercel-admin';

export const ROOM_FLOOR_MAP: Record<number, number> = {
  1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 34: 2, 35: 2,
  6: 3, 7: 3, 8: 3,
  9: 4, 10: 4, 11: 4, 12: 4, 13: 4, 14: 4, 15: 4, 16: 4,
  17: 5, 18: 5, 19: 5, 20: 5, 21: 5, 22: 5, 23: 5, 24: 5,
  25: 6, 26: 6, 27: 6, 28: 6, 29: 6, 30: 6, 31: 6, 32: 6,
  33: 7,
};

export type CredentialSource =
  | 'service-account'
  | 'service-account-json'
  | 'service-account-base64'
  | 'client-email-private-key'
  | 'application-default'
  | 'missing';

export interface BackendHealthMeta {
  firebaseConfigured: boolean;
  credentialSource: CredentialSource;
  projectId: string;
  databaseId: string;
  configErrorCode: string | null;
}

export interface FirebaseAdminServices {
  app: App;
  db: Firestore;
  auth: Auth;
  projectId: string;
  databaseId: string;
  credentialSource: CredentialSource;
}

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

interface ResolvedCredential {
  source: CredentialSource;
  projectId: string;
  databaseId: string;
  serviceAccount?: ServiceAccount;
  useAdc?: boolean;
  errorCode: string | null;
}

function getEnv(name: string): string {
  const val = process.env[name];
  return typeof val === 'string' ? val.trim() : '';
}

function parseServiceAccountJson(raw: string): ServiceAccount | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const projectId =
      typeof parsed.project_id === 'string'
        ? parsed.project_id.trim()
        : typeof parsed.projectId === 'string'
          ? parsed.projectId.trim()
          : '';
    const clientEmail =
      typeof parsed.client_email === 'string'
        ? parsed.client_email.trim()
        : typeof parsed.clientEmail === 'string'
          ? parsed.clientEmail.trim()
          : '';
    const privateKeyRaw =
      typeof parsed.private_key === 'string'
        ? parsed.private_key
        : typeof parsed.privateKey === 'string'
          ? parsed.privateKey
          : '';
    const privateKey = privateKeyRaw.replace(/\\n/g, '\n').trim();

    if (!clientEmail || !privateKey || !privateKey.includes('BEGIN PRIVATE KEY')) {
      return null;
    }

    return {
      projectId: projectId || getEnv('FIREBASE_PROJECT_ID') || DEFAULT_PROJECT_ID,
      clientEmail,
      privateKey,
    };
  } catch {
    return null;
  }
}

function resolveCredential(): ResolvedCredential {
  const projectId = getEnv('FIREBASE_PROJECT_ID') || DEFAULT_PROJECT_ID;
  const databaseId =
    getEnv('FIREBASE_FIRESTORE_DATABASE_ID') ||
    getEnv('FIREBASE_DATABASE_ID') ||
    FIREBASE_DATABASE_ID;

  const jsonEnv = getEnv('FIREBASE_SERVICE_ACCOUNT_JSON');
  if (jsonEnv) {
    const sa = parseServiceAccountJson(jsonEnv);
    if (sa) {
      return {
        source: 'service-account-json',
        projectId: sa.projectId || projectId,
        databaseId,
        serviceAccount: sa,
        errorCode: null,
      };
    }
    return {
      source: 'missing',
      projectId,
      databaseId,
      errorCode: 'INVALID_SERVICE_ACCOUNT_JSON',
    };
  }

  const base64Env = getEnv('FIREBASE_SERVICE_ACCOUNT_BASE64');
  if (base64Env) {
    try {
      const decoded = Buffer.from(base64Env, 'base64').toString('utf8');
      const sa = parseServiceAccountJson(decoded);
      if (sa) {
        return {
          source: 'service-account-base64',
          projectId: sa.projectId || projectId,
          databaseId,
          serviceAccount: sa,
          errorCode: null,
        };
      }
    } catch {
      // fall through
    }
    return {
      source: 'missing',
      projectId,
      databaseId,
      errorCode: 'INVALID_SERVICE_ACCOUNT_BASE64',
    };
  }

  const legacySaEnv = getEnv('FIREBASE_SERVICE_ACCOUNT');
  if (legacySaEnv) {
    const directSa = parseServiceAccountJson(legacySaEnv);
    if (directSa) {
      return {
        source: 'service-account',
        projectId: directSa.projectId || projectId,
        databaseId,
        serviceAccount: directSa,
        errorCode: null,
      };
    }
    try {
      const decoded = Buffer.from(legacySaEnv, 'base64').toString('utf8');
      const b64Sa = parseServiceAccountJson(decoded);
      if (b64Sa) {
        return {
          source: 'service-account',
          projectId: b64Sa.projectId || projectId,
          databaseId,
          serviceAccount: b64Sa,
          errorCode: null,
        };
      }
    } catch {
      // fall through
    }
    return {
      source: 'missing',
      projectId,
      databaseId,
      errorCode: 'INVALID_SERVICE_ACCOUNT',
    };
  }

  const clientEmail = getEnv('FIREBASE_CLIENT_EMAIL');
  const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY || '';
  if (clientEmail || privateKeyRaw) {
    const privateKey = privateKeyRaw.replace(/\\n/g, '\n').trim();
    if (clientEmail && privateKey && privateKey.includes('BEGIN PRIVATE KEY')) {
      return {
        source: 'client-email-private-key',
        projectId,
        databaseId,
        serviceAccount: {
          projectId,
          clientEmail,
          privateKey,
        },
        errorCode: null,
      };
    }
    return {
      source: 'missing',
      projectId,
      databaseId,
      errorCode: 'INCOMPLETE_CLIENT_EMAIL_OR_PRIVATE_KEY',
    };
  }

  const isManagedGcp = Boolean(
    getEnv('K_SERVICE') ||
      getEnv('GOOGLE_CLOUD_PROJECT') ||
      getEnv('GCP_PROJECT') ||
      getEnv('GCLOUD_PROJECT') ||
      getEnv('FIREBASE_USE_ADC') === '1'
  );
  if (isManagedGcp) {
    return {
      source: 'application-default',
      projectId,
      databaseId,
      useAdc: true,
      errorCode: null,
    };
  }

  return {
    source: 'missing',
    projectId,
    databaseId,
    errorCode: 'MISSING_FIREBASE_ADMIN_CREDENTIALS',
  };
}

let cachedServices: FirebaseAdminServices | null = null;
let cachedSourceKey = '';

export function getBackendHealthMeta(): BackendHealthMeta {
  const resolved = resolveCredential();
  return {
    firebaseConfigured: resolved.source !== 'missing',
    credentialSource: resolved.source,
    projectId: resolved.projectId,
    databaseId: resolved.databaseId,
    configErrorCode: resolved.errorCode,
  };
}

export function isFirebaseAdminConfigured(): boolean {
  return resolveCredential().source !== 'missing';
}

export function getFirebaseAdminServices():
  | { ok: true; services: FirebaseAdminServices }
  | { ok: false; errorCode: string; messageBn: string } {
  const resolved = resolveCredential();
  if (resolved.source === 'missing') {
    return {
      ok: false,
      errorCode: resolved.errorCode || 'MISSING_FIREBASE_ADMIN_CREDENTIALS',
      messageBn:
        'সার্ভারে Firebase Admin credentials কনফিগার করা নেই। Vercel Environment Variables সেট করে আবার ডিপ্লয় করুন।',
    };
  }

  const sourceKey = `${resolved.source}|${resolved.projectId}|${resolved.databaseId}|${resolved.serviceAccount?.clientEmail || 'adc'}`;
  if (cachedServices && cachedSourceKey === sourceKey) {
    return { ok: true, services: cachedServices };
  }

  try {
    const existing = getApps().find((a) => a.name === ADMIN_APP_NAME);
    const app =
      existing ||
      initializeApp(
        resolved.serviceAccount
          ? {
              credential: cert(resolved.serviceAccount),
              projectId: resolved.projectId,
            }
          : {
              credential: applicationDefault(),
              projectId: resolved.projectId,
            },
        ADMIN_APP_NAME
      );

    const db = getFirestore(app, resolved.databaseId);
    const auth = getAuth(app);

    cachedServices = {
      app,
      db,
      auth,
      projectId: resolved.projectId,
      databaseId: resolved.databaseId,
      credentialSource: resolved.source,
    };
    cachedSourceKey = sourceKey;

    return { ok: true, services: cachedServices };
  } catch {
    return {
      ok: false,
      errorCode: 'FIREBASE_ADMIN_INIT_FAILED',
      messageBn:
        'সার্ভারে Firebase Admin SDK চালু করা যায়নি। Environment Variables-এর ফরম্যাট পরীক্ষা করুন।',
    };
  }
}

export function getAdminDb(): Firestore {
  const res = getFirebaseAdminServices();
  if (!res.ok) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_MISSING');
  }
  return res.services.db;
}

export function getAdminAuth(): Auth {
  const res = getFirebaseAdminServices();
  if (!res.ok) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_MISSING');
  }
  return res.services.auth;
}

// Legacy token helpers kept for api/database.ts & api/auth/tenant-pin-login.ts compatibility.
// Never derives an HMAC secret from Firebase private_key; requires explicit SESSION_SECRET.
function getSessionSecret(): string {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) {
    return envSecret;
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

  return timingSafeCompare(computed, expectedHash.toLowerCase());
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

  const rooms: any[] = [];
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
