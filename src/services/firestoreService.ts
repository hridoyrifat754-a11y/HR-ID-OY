import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import {
  db,
  auth,
  ADMIN_GOOGLE_EMAIL,
  BUILDING_DOC_ID,
  OperationType,
  FirestoreErrorInfo,
  handleFirestoreError,
  logFirestoreError,
  getNormalizedAuthEmail,
} from '../firebase';
import {
  AppDatabase,
  BillRecord,
  BuildingSettings,
  ComplaintRecord,
  JointMeterRecord,
  PaymentRecord,
  Room,
  SharedAdminRecord,
  SharedAdminStatus,
  TenantLoginApproval,
  TenantPinStatusRecord,
} from '../types';
import { DEFAULT_SETTINGS, ROOM_FLOOR_MAP, getFresh35Rooms } from '../constants';

export interface TenantUserProfile {
  uid: string;
  email: string;
  displayName: string;
  roomNo: number;
  phone?: string;
  approved: boolean;
  status: 'pending' | 'approved' | 'rejected';
  updatedAt: string;
}

export interface CloudBackupMetadata {
  id: string;
  label: string;
  createdByUid: string;
  createdAt: string;
  roomsCount: number;
  billsCount: number;
  sharedCount: number;
  snapshot: AppDatabase;
}

export interface AdminPinConfigDoc {
  id: string;
  pinSalt: string;
  pinHash: string;
  algorithm: 'salted-sha256' | 'pbkdf2-sha256';
  updatedAt: string;
  updatedByUid: string;
}

const ADMIN_PIN_CONFIG_DOC_ID = 'pinLock';

function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function safeId(val: unknown, fallback: string): string {
  const cleaned = String(val ?? '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  return cleaned.length >= 1 ? cleaned : fallback;
}

function safeInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Math.round(Number(val));
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function safeNum(val: unknown, min = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, num);
}

function safeMonth(val: unknown): string {
  const str = String(val ?? '');
  if (/^[0-9]{4}-[0-9]{2}$/.test(str)) return str;
  return new Date().toISOString().slice(0, 7);
}

function safeIso(val?: unknown): string {
  const str = clampStr(val, 40);
  return str || new Date().toISOString();
}

export function sanitizeBuildingPayload(settings: BuildingSettings) {
  return {
    id: BUILDING_DOC_ID,
    buildingName: clampStr(settings.buildingName || DEFAULT_SETTINGS.buildingName, 120) || 'আলম খান বিল্ডিং',
    buildingAddress: clampStr(settings.buildingAddress || DEFAULT_SETTINGS.buildingAddress, 200),
    landlordName: clampStr(settings.landlordName || 'হৃদয়', 80) || 'হৃদয়',
    landlordTitle: clampStr(
      settings.landlordTitle && !settings.landlordTitle.includes('পরিচালক')
        ? settings.landlordTitle
        : 'কর্তৃপক্ষ',
      60
    ),
    landlordPhone: clampStr(settings.landlordPhone || DEFAULT_SETTINGS.landlordPhone, 60) || DEFAULT_SETTINGS.landlordPhone,
    bkashNumber: clampStr(settings.bkashNumber || '', 40),
    nagadNumber: clampStr(settings.nagadNumber || '', 40),
    defaultUnitRate: Math.min(1000, safeNum(settings.defaultUnitRate ?? 12, 0)),
    useBengaliDigits: Boolean(settings.useBengaliDigits ?? true),
    ownerEmail: ADMIN_GOOGLE_EMAIL,
    updatedAt: new Date().toISOString(),
  };
}

export function sanitizeRoomPayload(room: Room, tenantUid?: string) {
  const no = safeInt(room.no, 1, 35, 1);
  const floor = safeInt(room.floor || ROOM_FLOOR_MAP[no] || 2, 1, 20, ROOM_FLOOR_MAP[no] || 2);
  const payload: Record<string, unknown> = {
    id: `room-${no}`,
    no,
    floor,
    name: clampStr(room.name, 120),
    phone: clampStr(room.phone, 40),
    rent: safeNum(room.rent, 0),
    rate: safeNum(room.rate ?? 12, 0),
    isOccupied: Boolean(room.isOccupied),
    notes: clampStr(room.notes || '', 500),
    updatedAt: new Date().toISOString(),
  };
  if (tenantUid) {
    payload.tenantUid = clampStr(tenantUid, 128);
  }
  return payload;
}

export function sanitizeRoomDirectoryPayload(room: Room) {
  const no = safeInt(room.no, 1, 35, 1);
  const floor = safeInt(room.floor || ROOM_FLOOR_MAP[no] || 2, 1, 20, ROOM_FLOOR_MAP[no] || 2);
  return {
    id: `room-${no}`,
    no,
    floor,
    displayName: clampStr(room.name || (room.isOccupied ? `রুম ${no} ভাড়াটিয়া` : ''), 120),
    isOccupied: Boolean(room.isOccupied),
    updatedAt: new Date().toISOString(),
  };
}

export function sanitizeSharedMeterPayload(rec: JointMeterRecord) {
  const rooms = Array.isArray(rec.rooms) && rec.rooms.length > 0
    ? rec.rooms.slice(0, 35).map((r) => safeInt(r, 1, 35, 1))
    : [1];
  return {
    id: safeId(rec.id, `shared-${Date.now()}`),
    groupIndex: safeInt(rec.groupIndex, 1, 50, 1),
    groupName: clampStr(rec.groupName || 'ডাইনিং সাবমিটার', 120),
    rooms,
    month: safeMonth(rec.month),
    prev: safeNum(rec.prev, 0),
    now: safeNum(rec.now, 0),
    units: safeNum(rec.units, 0),
    rate: safeNum(rec.rate, 0),
    amount: safeNum(rec.amount, 0),
    perRoomShare: safeNum(rec.perRoomShare, 0),
    createdAt: safeIso(rec.createdAt),
    updatedAt: new Date().toISOString(),
  };
}

export function sanitizeBillPayload(bill: BillRecord, tenantUid?: string) {
  const roomNo = safeInt(bill.roomNo, 1, 35, 1);
  const floor = safeInt(bill.floor || ROOM_FLOOR_MAP[roomNo] || 2, 1, 20, ROOM_FLOOR_MAP[roomNo] || 2);
  const payload: Record<string, unknown> = {
    id: safeId(bill.id, `bill-${Date.now()}`),
    roomId: clampStr(bill.roomId || `room-${roomNo}`, 32),
    roomNo,
    floor,
    tenantName: clampStr(bill.tenantName || '', 120),
    tenantPhone: clampStr(bill.tenantPhone || '', 40),
    month: safeMonth(bill.month),
    prev: safeNum(bill.prev, 0),
    now: safeNum(bill.now, 0),
    units: safeNum(bill.units, 0),
    rate: safeNum(bill.rate, 0),
    electricityCost: safeNum(bill.electricityCost, 0),
    rent: safeNum(bill.rent, 0),
    sharedElectricity: safeNum(bill.sharedElectricity, 0),
    other: safeNum(bill.other, 0),
    note: clampStr(bill.note || '', 200),
    total: safeNum(bill.total, 0),
    paid: safeNum(bill.paid, 0),
    due: safeNum(bill.due, 0),
    createdAt: safeIso(bill.createdAt),
    updatedAt: new Date().toISOString(),
  };
  if (tenantUid) payload.tenantUid = clampStr(tenantUid, 128);
  if (bill.paymentMethod) payload.paymentMethod = clampStr(bill.paymentMethod, 40);
  if (bill.trxId) payload.trxId = clampStr(bill.trxId, 80);
  if (bill.unitGroupId) payload.unitGroupId = clampStr(bill.unitGroupId, 40);
  return payload;
}

export function sanitizePaymentPayload(payment: PaymentRecord, tenantUid?: string) {
  const roomNo = safeInt(payment.roomNo, 1, 35, 1);
  const payload: Record<string, unknown> = {
    id: safeId(payment.id, `pay-${Date.now()}`),
    roomNo,
    roomId: clampStr(payment.roomId || `room-${roomNo}`, 32),
    tenantName: clampStr(payment.tenantName || '', 120),
    month: safeMonth(payment.month),
    amount: Math.max(1, safeNum(payment.amount, 1)),
    paymentType: ['electricity', 'rent', 'both', 'custom'].includes(payment.paymentType)
      ? payment.paymentType
      : 'both',
    method: ['bkash', 'nagad', 'rocket', 'bank', 'cash'].includes(payment.method)
      ? payment.method
      : 'bkash',
    status: payment.status === 'approved' ? 'approved' : 'pending',
    createdAt: safeIso(payment.createdAt),
  };
  if (tenantUid) payload.tenantUid = clampStr(tenantUid, 128);
  if (payment.trxId) payload.trxId = clampStr(payment.trxId, 80);
  if (payment.senderPhone) payload.senderPhone = clampStr(payment.senderPhone, 40);
  if (payment.note) payload.note = clampStr(payment.note, 300);
  return payload;
}

export function sanitizeComplaintPayload(c: ComplaintRecord, tenantUid?: string) {
  const payload: Record<string, unknown> = {
    id: safeId(c.id, `cmp-${Date.now()}`),
    roomNo: safeInt(c.roomNo, 0, 35, 0),
    tenantName: clampStr(c.tenantName || 'অতিথি', 120),
    phone: clampStr(c.phone || '', 40),
    category: ['electricity', 'water', 'repair', 'billing', 'cleanliness', 'other'].includes(c.category)
      ? c.category
      : 'other',
    priority: c.priority === 'urgent' ? 'urgent' : 'normal',
    subject: clampStr(c.subject || 'অভিযোগ', 150),
    message: clampStr(c.message || 'তথ্য প্রয়োজন', 1000) || 'তথ্য প্রয়োজন',
    status: ['pending', 'in_progress', 'resolved'].includes(c.status) ? c.status : 'pending',
    createdAt: safeIso(c.createdAt),
    updatedAt: safeIso(c.updatedAt),
  };
  if (tenantUid) payload.tenantUid = clampStr(tenantUid, 128);
  if (c.adminReply !== undefined) payload.adminReply = clampStr(c.adminReply, 1000);
  if (c.repliedAt) payload.repliedAt = safeIso(c.repliedAt);
  return payload;
}

export function sanitizeLoginApprovalPayload(
  a: TenantLoginApproval,
  extra?: { tenantUid?: string; email?: string }
) {
  const roomNo = safeInt(a.roomNo, 1, 35, 1);
  const payload: Record<string, unknown> = {
    id: safeId(a.id, `approval-room-${roomNo}`),
    roomNo,
    tenantName: clampStr(a.tenantName || `রুম ${roomNo} ভাড়াটিয়া`, 120),
    phone: clampStr(a.phone || '', 40),
    status: ['pending', 'approved', 'rejected'].includes(a.status) ? a.status : 'pending',
    requestedAt: safeIso(a.requestedAt),
    updatedAt: safeIso(a.updatedAt),
  };
  if (extra?.tenantUid) payload.tenantUid = clampStr(extra.tenantUid, 128);
  if (extra?.email) payload.email = clampStr(extra.email, 120);
  if (a.approvedBy) payload.approvedBy = clampStr(a.approvedBy, 100);
  return payload;
}

// --- Salted PIN Cryptographic Helpers (Zero hardcoded PINs) ---
function sha256FallbackHex(input: string): string {
  const utf8 = new TextEncoder().encode(input);
  const words: number[] = [];
  for (let i = 0; i < utf8.length; i++) {
    words[i >> 2] |= utf8[i] << ((3 - (i & 3)) * 8);
  }
  const bitLen = utf8.length * 8;
  words[bitLen >> 5] |= 0x80 << (24 - (bitLen & 31));
  words[(((bitLen + 64) >> 9) << 4) + 15] = bitLen;

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  let H0 = 0x6a09e667, H1 = 0xbb67ae85, H2 = 0x3c6ef372, H3 = 0xa54ff53a;
  let H4 = 0x510e527f, H5 = 0x9b05688c, H6 = 0x1f83d9ab, H7 = 0x5be0cd19;
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  const W = new Array<number>(64);

  for (let i = 0; i < words.length; i += 16) {
    let a = H0, b = H1, c = H2, d = H3, e = H4, f = H5, g = H6, h = H7;
    for (let t = 0; t < 64; t++) {
      if (t < 16) {
        W[t] = words[i + t] || 0;
      } else {
        const s0 = rotr(7, W[t - 15]) ^ rotr(18, W[t - 15]) ^ (W[t - 15] >>> 3);
        const s1 = rotr(17, W[t - 2]) ^ rotr(19, W[t - 2]) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
      }
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    H0 = (H0 + a) | 0; H1 = (H1 + b) | 0; H2 = (H2 + c) | 0; H3 = (H3 + d) | 0;
    H4 = (H4 + e) | 0; H5 = (H5 + f) | 0; H6 = (H6 + g) | 0; H7 = (H7 + h) | 0;
  }
  return [H0, H1, H2, H3, H4, H5, H6, H7]
    .map((v) => (v >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

function generateHexSalt(byteLen = 16): string {
  const bytes = new Uint8Array(byteLen);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLen; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computePinHash(
  pin: string,
  salt: string,
  algorithm: 'salted-sha256' | 'pbkdf2-sha256' = 'pbkdf2-sha256'
): Promise<{ hash: string; algorithm: 'salted-sha256' | 'pbkdf2-sha256' }> {
  const cleanPin = String(pin || '').trim();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const enc = new TextEncoder();
      if (algorithm === 'pbkdf2-sha256') {
        const keyMaterial = await crypto.subtle.importKey(
          'raw',
          enc.encode(cleanPin),
          'PBKDF2',
          false,
          ['deriveBits']
        );
        const derived = await crypto.subtle.deriveBits(
          {
            name: 'PBKDF2',
            salt: enc.encode(salt),
            iterations: 100000,
            hash: 'SHA-256',
          },
          keyMaterial,
          256
        );
        const hash = Array.from(new Uint8Array(derived))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        return { hash, algorithm: 'pbkdf2-sha256' };
      }
      const digest = await crypto.subtle.digest('SHA-256', enc.encode(`${salt}:${cleanPin}`));
      const hash = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return { hash, algorithm: 'salted-sha256' };
    } catch {}
  }
  return { hash: sha256FallbackHex(`${salt}:${cleanPin}`), algorithm: 'salted-sha256' };
}

export async function createSaltedPinConfig(pin: string, updatedByUid: string): Promise<AdminPinConfigDoc> {
  const pinSalt = generateHexSalt(16);
  const { hash, algorithm } = await computePinHash(pin, pinSalt, 'pbkdf2-sha256');
  return {
    id: ADMIN_PIN_CONFIG_DOC_ID,
    pinSalt,
    pinHash: hash,
    algorithm,
    updatedAt: new Date().toISOString(),
    updatedByUid: clampStr(updatedByUid, 128),
  };
}

export async function verifyPinAgainstConfig(pin: string, config: AdminPinConfigDoc): Promise<boolean> {
  if (!config?.pinSalt || !config?.pinHash) return false;
  const { hash } = await computePinHash(pin, config.pinSalt, config.algorithm || 'salted-sha256');
  return hash === config.pinHash;
}

export async function fetchAdminPinConfigFromFirestore(): Promise<AdminPinConfigDoc | null> {
  const path = `adminConfig/${ADMIN_PIN_CONFIG_DOC_ID}`;
  const ref = doc(db, 'adminConfig', ADMIN_PIN_CONFIG_DOC_ID);
  const readOnce = async () => {
    try {
      return await getDocFromServer(ref);
    } catch (serverErr: unknown) {
      const m = serverErr instanceof Error ? serverErr.message.toLowerCase() : String(serverErr).toLowerCase();
      if (m.includes('permission') || m.includes('insufficient')) {
        throw serverErr;
      }
      return await getDoc(ref);
    }
  };

  try {
    if (auth.currentUser) {
      await auth.currentUser.getIdToken();
    }
    const snap = await readOnce();
    if (!snap.exists()) return null;
    return snap.data() as AdminPinConfigDoc;
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if ((msg.includes('permission') || msg.includes('insufficient')) && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        const retrySnap = await readOnce();
        if (!retrySnap.exists()) return null;
        return retrySnap.data() as AdminPinConfigDoc;
      } catch (retryErr) {
        handleFirestoreError(retryErr, OperationType.GET, path);
      }
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveAdminPinConfigToFirestore(
  pin: string,
  updatedByUid: string
): Promise<AdminPinConfigDoc> {
  const path = `adminConfig/${ADMIN_PIN_CONFIG_DOC_ID}`;
  const payload = await createSaltedPinConfig(pin, updatedByUid);
  const ref = doc(db, 'adminConfig', ADMIN_PIN_CONFIG_DOC_ID);
  try {
    if (auth.currentUser) {
      await auth.currentUser.getIdToken();
    }
    await setDoc(ref, payload);
    return payload;
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if ((msg.includes('permission') || msg.includes('insufficient')) && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        await setDoc(ref, payload);
        return payload;
      } catch (retryErr) {
        handleFirestoreError(retryErr, OperationType.WRITE, path);
      }
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface AdminVerifyErrorInfo {
  code: string;
  message: string;
  step?: 'token' | 'read' | 'write';
}

const adminVerifyInFlight = new Map<string, Promise<boolean>>();
let lastAdminVerifyError: AdminVerifyErrorInfo | null = null;

export function getLastAdminVerifyError(): AdminVerifyErrorInfo | null {
  return lastAdminVerifyError;
}

export async function verifyAdminAccount(user: User | null): Promise<boolean> {
  lastAdminVerifyError = null;
  if (!user) return false;
  const userEmail = getNormalizedAuthEmail(user);
  // Firestore Security Rules require the Firebase Auth email_verified claim.
  // A Google provider alone is not sufficient if Firebase marks the email unverified.
  if (!user.emailVerified) return false;

  // Strictly permit only the authorized Admin Google account
  if (userEmail !== ADMIN_GOOGLE_EMAIL.trim().toLowerCase()) {
    return false;
  }

  const existingPromise = adminVerifyInFlight.get(user.uid);
  if (existingPromise) return existingPromise;

  const job = (async (): Promise<boolean> => {
    const adminPath = `admins/${user.uid}`;
    let step: 'token' | 'read' | 'write' = 'token';
    try {
      // Ensure Firebase ID token (with email_verified + email claims) is minted before Firestore RPCs
      await user.getIdToken();

      step = 'read';
      const adminRef = doc(db, 'admins', user.uid);
      let existingData: Record<string, unknown> | null = null;
      const readAdminDoc = async () => {
        try {
          return await getDocFromServer(adminRef);
        } catch (serverErr: unknown) {
          const msg = serverErr instanceof Error ? serverErr.message.toLowerCase() : String(serverErr).toLowerCase();
          if (msg.includes('permission') || msg.includes('insufficient')) {
            throw serverErr;
          }
          return await getDoc(adminRef);
        }
      };

      try {
        const snap = await readAdminDoc();
        existingData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
      } catch (readErr: unknown) {
        const readMsg = readErr instanceof Error ? readErr.message.toLowerCase() : String(readErr).toLowerCase();
        if (readMsg.includes('permission') || readMsg.includes('insufficient')) {
          await user.getIdToken(true);
          const retrySnap = await readAdminDoc();
          existingData = retrySnap.exists() ? (retrySnap.data() as Record<string, unknown>) : null;
        }
      }

      const nextName =
        clampStr(user.displayName || (existingData?.name as string) || 'হৃদয়', 80) || 'হৃদয়';
      const nextCreatedAt =
        typeof existingData?.createdAt === 'string' && existingData.createdAt.trim().length > 0
          ? clampStr(existingData.createdAt, 40)
          : new Date().toISOString();

      const needsWrite =
        !existingData ||
        existingData.uid !== user.uid ||
        String(existingData.email || '').trim().toLowerCase() !== userEmail ||
        existingData.role !== 'admin' ||
        existingData.name !== nextName ||
        !existingData.createdAt;

      if (needsWrite) {
        step = 'write';
        const adminPayload = {
          uid: clampStr(user.uid, 128),
          email: clampStr(userEmail, 120),
          name: nextName,
          role: 'admin' as const,
          createdAt: nextCreatedAt,
        };
        try {
          await setDoc(adminRef, adminPayload);
        } catch (writeErr: unknown) {
          const writeMsg =
            writeErr instanceof Error ? writeErr.message.toLowerCase() : String(writeErr).toLowerCase();
          if (writeMsg.includes('permission') || writeMsg.includes('insufficient')) {
            await user.getIdToken(true);
            await setDoc(adminRef, adminPayload);
          } else {
            throw writeErr;
          }
        }
      }
      lastAdminVerifyError = null;
    } catch (error) {
      // Fail closed: never treat a Google email match as Admin authorization
      // when the Firestore admin record could not be verified or written.
      const rawCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      const rawMsg = error instanceof Error ? error.message : String(error || '');
      lastAdminVerifyError = {
        code: rawCode || 'unknown',
        message: clampStr(rawMsg || 'Unknown Firestore error', 220),
        step,
      };
      logFirestoreError(error, step === 'read' ? OperationType.GET : OperationType.WRITE, adminPath);
      return false;
    }
    return true;
  })();

  adminVerifyInFlight.set(user.uid, job);
  try {
    return await job;
  } finally {
    adminVerifyInFlight.delete(user.uid);
  }
}

export async function fetchTenantUserProfile(uid: string): Promise<TenantUserProfile | null> {
  const path = `tenantUsers/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'tenantUsers', uid));
    if (!snap.exists()) return null;
    return snap.data() as TenantUserProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function registerOrRequestTenantAccess(
  user: User,
  roomNo: number,
  phone?: string,
  displayName?: string
): Promise<TenantUserProfile> {
  const cleanRoomNo = safeInt(roomNo, 1, 35, 1);
  const nowIso = new Date().toISOString();
  const profilePath = `tenantUsers/${user.uid}`;
  const approvalId = safeId(`approval-${user.uid}`, `approval-room-${cleanRoomNo}`);

  let existing: TenantUserProfile | null = null;
  try {
    const snap = await getDoc(doc(db, 'tenantUsers', user.uid));
    if (snap.exists()) {
      existing = snap.data() as TenantUserProfile;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }

  if (existing) {
    const isStillPending = !existing.approved && existing.status === 'pending';
    const nextProfile: TenantUserProfile = {
      ...existing,
      roomNo: isStillPending ? cleanRoomNo : existing.roomNo,
      displayName: clampStr(displayName || existing.displayName || user.displayName || `রুম ${cleanRoomNo}`, 120),
      phone: clampStr(phone || existing.phone || '', 40),
      updatedAt: nowIso,
    };
    try {
      await setDoc(doc(db, 'tenantUsers', user.uid), nextProfile);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, profilePath);
    }

    if (isStillPending) {
      try {
        await setDoc(
          doc(db, 'loginApprovals', approvalId),
          sanitizeLoginApprovalPayload(
            {
              id: approvalId,
              roomNo: nextProfile.roomNo,
              tenantName: nextProfile.displayName,
              phone: nextProfile.phone || '',
              status: 'pending',
              requestedAt: existing.updatedAt || nowIso,
              updatedAt: nowIso,
            },
            { tenantUid: user.uid, email: nextProfile.email }
          )
        );
      } catch {
        // Ignore if approval doc was already modified
      }
    }
    return nextProfile;
  }

  const newProfile: TenantUserProfile = {
    uid: clampStr(user.uid, 128),
    email: clampStr((user.email || '').toLowerCase(), 120),
    displayName: clampStr(displayName || user.displayName || `রুম ${cleanRoomNo} ভাড়াটিয়া`, 120),
    roomNo: cleanRoomNo,
    phone: clampStr(phone || '', 40),
    approved: false,
    status: 'pending',
    updatedAt: nowIso,
  };

  try {
    await setDoc(doc(db, 'tenantUsers', user.uid), newProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, profilePath);
  }

  try {
    await setDoc(
      doc(db, 'loginApprovals', approvalId),
      sanitizeLoginApprovalPayload(
        {
          id: approvalId,
          roomNo: cleanRoomNo,
          tenantName: newProfile.displayName,
          phone: newProfile.phone || '',
          status: 'pending',
          requestedAt: nowIso,
          updatedAt: nowIso,
        },
        { tenantUid: user.uid, email: newProfile.email }
      )
    );
  } catch {
    // Ignore secondary approval error if doc already exists under same UID with non-pending status
  }

  return newProfile;
}

export async function fetchAllFirestoreDatabaseForAdmin(): Promise<AppDatabase | null> {
  const safeRead = async <T>(op: OperationType, path: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      handleFirestoreError(error, op, path);
    }
  };

  const [buildingSnap, roomsSnap, sharedSnap, billsSnap, paymentsSnap, complaintsSnap, approvalsSnap] =
    await Promise.all([
      safeRead(OperationType.GET, `buildings/${BUILDING_DOC_ID}`, () =>
        getDoc(doc(db, 'buildings', BUILDING_DOC_ID))
      ),
      safeRead(OperationType.LIST, 'rooms', () => getDocs(collection(db, 'rooms'))),
      safeRead(OperationType.LIST, 'sharedMeters', () => getDocs(collection(db, 'sharedMeters'))),
      safeRead(OperationType.LIST, 'bills', () => getDocs(collection(db, 'bills'))),
      safeRead(OperationType.LIST, 'payments', () => getDocs(collection(db, 'payments'))),
      safeRead(OperationType.LIST, 'complaints', () => getDocs(collection(db, 'complaints'))),
      safeRead(OperationType.LIST, 'loginApprovals', () => getDocs(collection(db, 'loginApprovals'))),
    ]);

  const hasAnyDocs =
    buildingSnap.exists() ||
    !roomsSnap.empty ||
    !billsSnap.empty ||
    !sharedSnap.empty;

  if (!hasAnyDocs) return null;

  const baseRooms = getFresh35Rooms();
  const roomByNo = new Map<number, Room>();
  roomsSnap.forEach((d) => {
    const r = d.data() as Room;
    roomByNo.set(Number(r.no), r);
  });

  const rooms: Room[] = baseRooms.map((base) => {
    const remoteRoom = roomByNo.get(base.no);
    return remoteRoom
      ? {
          id: `room-${base.no}`,
          no: base.no,
          floor: Number(remoteRoom.floor) || ROOM_FLOOR_MAP[base.no] || 2,
          name: remoteRoom.name || '',
          phone: remoteRoom.phone || '',
          rent: Number(remoteRoom.rent) || 0,
          rate: Number(remoteRoom.rate ?? 12),
          isOccupied: Boolean(remoteRoom.isOccupied),
          notes: remoteRoom.notes || '',
        }
      : base;
  });

  const buildingData = buildingSnap.exists() ? (buildingSnap.data() as BuildingSettings) : DEFAULT_SETTINGS;

  return {
    rooms,
    shared: sharedSnap.docs.map((d) => d.data() as JointMeterRecord),
    bills: billsSnap.docs.map((d) => d.data() as BillRecord),
    payments: paymentsSnap.docs.map((d) => d.data() as PaymentRecord),
    complaints: complaintsSnap.docs.map((d) => d.data() as ComplaintRecord),
    loginApprovals: approvalsSnap.docs.map((d) => d.data() as TenantLoginApproval),
    settings: {
      ...DEFAULT_SETTINGS,
      ...buildingData,
    },
    lastUpdated: (buildingSnap.data()?.updatedAt as string) || new Date().toISOString(),
  };
}

export async function syncFullDatabaseToFirestore(database: AppDatabase): Promise<void> {
  if (!auth.currentUser) return;

  // Map known approved tenantUids by roomNo if present
  const roomTenantUidMap = new Map<number, string>();
  try {
    const tUsersSnap = await getDocs(collection(db, 'tenantUsers'));
    tUsersSnap.forEach((d) => {
      const tu = d.data() as TenantUserProfile;
      if (tu.approved && tu.roomNo) {
        roomTenantUidMap.set(Number(tu.roomNo), tu.uid);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'tenantUsers');
  }

  const operations: Array<{ refPath: [string, string]; data: Record<string, unknown> }> = [];

  operations.push({
    refPath: ['buildings', BUILDING_DOC_ID],
    data: sanitizeBuildingPayload(database.settings),
  });

  (database.rooms || []).forEach((room) => {
    const tenantUid = roomTenantUidMap.get(Number(room.no));
    operations.push({
      refPath: ['rooms', `room-${safeInt(room.no, 1, 35, 1)}`],
      data: sanitizeRoomPayload(room, tenantUid),
    });
    operations.push({
      refPath: ['roomDirectory', `room-${safeInt(room.no, 1, 35, 1)}`],
      data: sanitizeRoomDirectoryPayload(room),
    });
  });

  (database.shared || []).forEach((s) => {
    const clean = sanitizeSharedMeterPayload(s);
    operations.push({
      refPath: ['sharedMeters', clean.id],
      data: clean,
    });
  });

  (database.bills || []).forEach((b) => {
    const tenantUid = roomTenantUidMap.get(Number(b.roomNo));
    const clean = sanitizeBillPayload(b, tenantUid);
    operations.push({
      refPath: ['bills', String(clean.id)],
      data: clean,
    });
  });

  (database.payments || []).forEach((p) => {
    const tenantUid = roomTenantUidMap.get(Number(p.roomNo));
    const clean = sanitizePaymentPayload(p, tenantUid);
    operations.push({
      refPath: ['payments', String(clean.id)],
      data: clean,
    });
  });

  (database.complaints || []).forEach((c) => {
    const tenantUid = roomTenantUidMap.get(Number(c.roomNo));
    const clean = sanitizeComplaintPayload(c, tenantUid);
    operations.push({
      refPath: ['complaints', String(clean.id)],
      data: clean,
    });
  });

  (database.loginApprovals || []).forEach((a) => {
    const tenantUid = roomTenantUidMap.get(Number(a.roomNo));
    const clean = sanitizeLoginApprovalPayload(a, tenantUid ? { tenantUid } : undefined);
    operations.push({
      refPath: ['loginApprovals', String(clean.id)],
      data: clean,
    });
  });

  // Chunk into batches of 350 to stay well below Firestore 500-op batch limit
  const CHUNK_SIZE = 350;
  for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
    const chunk = operations.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((op) => {
      batch.set(doc(db, op.refPath[0], op.refPath[1]), op.data);
    });
    try {
      await batch.commit();
    } catch (error) {
      const cols = Array.from(new Set(chunk.map((op) => op.refPath[0]))).join(',');
      handleFirestoreError(error, OperationType.WRITE, cols || 'batch');
    }
  }
}

// --- Granular, Quota-Efficient Firestore Writes ---
async function resolveTenantUidForRoom(roomNo: number): Promise<string | undefined> {
  try {
    const q = query(
      collection(db, 'tenantUsers'),
      where('roomNo', '==', safeInt(roomNo, 1, 35, 1)),
      limit(5)
    );
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const tu = d.data() as TenantUserProfile;
      if (tu.approved) return tu.uid;
    }
  } catch {
    // Fall back gracefully if query fails
  }
  return undefined;
}

export async function saveBuildingSettingsToFirestore(settings: BuildingSettings): Promise<void> {
  if (!auth.currentUser) return;
  const path = `buildings/${BUILDING_DOC_ID}`;
  try {
    await setDoc(doc(db, 'buildings', BUILDING_DOC_ID), sanitizeBuildingPayload(settings));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveRoomToFirestore(room: Room): Promise<void> {
  if (!auth.currentUser) return;
  const no = safeInt(room.no, 1, 35, 1);
  const tenantUid = await resolveTenantUidForRoom(no);
  const batch = writeBatch(db);
  batch.set(doc(db, 'rooms', `room-${no}`), sanitizeRoomPayload(room, tenantUid));
  batch.set(doc(db, 'roomDirectory', `room-${no}`), sanitizeRoomDirectoryPayload(room));
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `rooms/room-${no}`);
  }
}

export async function saveRoomsBatchToFirestore(rooms: Room[]): Promise<void> {
  if (!auth.currentUser || !rooms.length) return;
  const roomTenantUidMap = new Map<number, string>();
  try {
    const tUsersSnap = await getDocs(collection(db, 'tenantUsers'));
    tUsersSnap.forEach((d) => {
      const tu = d.data() as TenantUserProfile;
      if (tu.approved && tu.roomNo) {
        roomTenantUidMap.set(Number(tu.roomNo), tu.uid);
      }
    });
  } catch {}

  const batch = writeBatch(db);
  rooms.forEach((room) => {
    const no = safeInt(room.no, 1, 35, 1);
    const tenantUid = roomTenantUidMap.get(no);
    batch.set(doc(db, 'rooms', `room-${no}`), sanitizeRoomPayload(room, tenantUid));
    batch.set(doc(db, 'roomDirectory', `room-${no}`), sanitizeRoomDirectoryPayload(room));
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'rooms');
  }
}

export async function saveSharedMeterToFirestore(record: JointMeterRecord): Promise<void> {
  if (!auth.currentUser) return;
  const clean = sanitizeSharedMeterPayload(record);
  const path = `sharedMeters/${clean.id}`;
  try {
    await setDoc(doc(db, 'sharedMeters', clean.id), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveBillToFirestore(bill: BillRecord): Promise<void> {
  if (!auth.currentUser) return;
  const tenantUid = await resolveTenantUidForRoom(bill.roomNo);
  const clean = sanitizeBillPayload(bill, tenantUid);
  const path = `bills/${String(clean.id)}`;
  try {
    await setDoc(doc(db, 'bills', String(clean.id)), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveBillsBatchToFirestore(bills: BillRecord[]): Promise<void> {
  if (!auth.currentUser || !bills.length) return;
  const roomTenantUidMap = new Map<number, string>();
  try {
    const tUsersSnap = await getDocs(collection(db, 'tenantUsers'));
    tUsersSnap.forEach((d) => {
      const tu = d.data() as TenantUserProfile;
      if (tu.approved && tu.roomNo) {
        roomTenantUidMap.set(Number(tu.roomNo), tu.uid);
      }
    });
  } catch {}

  for (let i = 0; i < bills.length; i += 350) {
    const chunk = bills.slice(i, i + 350);
    const batch = writeBatch(db);
    chunk.forEach((b) => {
      const tenantUid = roomTenantUidMap.get(Number(b.roomNo));
      const clean = sanitizeBillPayload(b, tenantUid);
      batch.set(doc(db, 'bills', String(clean.id)), clean);
    });
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'bills');
    }
  }
}

export interface LegacyMigrationResult {
  migrated: boolean;
  cloudDb: AppDatabase;
  addedRooms: number;
  addedBills: number;
  addedShared: number;
}

export async function checkAndMigrateLegacyToFirestore(
  legacyDb: AppDatabase | null
): Promise<LegacyMigrationResult> {
  const existingCloud = await fetchAllFirestoreDatabaseForAdmin();

  const hasNonEmptyRoom = (r?: Room) =>
    Boolean(r && ((r.name && r.name.trim() !== '') || (r.phone && r.phone.trim() !== '') || r.isOccupied || Number(r.rent) > 0));

  // Case 1: Firestore is completely empty -> migrate legacyDb safely if it has any real records
  if (!existingCloud) {
    const legacyRoomsCount = (legacyDb?.rooms || []).filter(hasNonEmptyRoom).length;
    const legacyBillsCount = (legacyDb?.bills || []).length;
    const legacySharedCount = (legacyDb?.shared || []).length;
    if (legacyDb && (legacyRoomsCount > 0 || legacyBillsCount > 0 || legacySharedCount > 0)) {
      await syncFullDatabaseToFirestore(legacyDb);
      return {
        migrated: true,
        cloudDb: legacyDb,
        addedRooms: legacyRoomsCount,
        addedBills: legacyBillsCount,
        addedShared: legacySharedCount,
      };
    }
    const baseDb: AppDatabase = legacyDb || {
      rooms: getFresh35Rooms(),
      shared: [],
      bills: [],
      payments: [],
      loginApprovals: [],
      complaints: [],
      settings: DEFAULT_SETTINGS,
      lastUpdated: new Date().toISOString(),
    };
    await syncFullDatabaseToFirestore(baseDb);
    return {
      migrated: false,
      cloudDb: baseDb,
      addedRooms: 0,
      addedBills: 0,
      addedShared: 0,
    };
  }

  // Case 2: Both Firestore and legacy exist -> additively merge ONLY missing items into Firestore (never delete/overwrite populated cloud items)
  if (!legacyDb) {
    return {
      migrated: false,
      cloudDb: existingCloud,
      addedRooms: 0,
      addedBills: 0,
      addedShared: 0,
    };
  }

  let addedRooms = 0;
  const mergedRooms = getFresh35Rooms().map((base) => {
    const cRoom = existingCloud.rooms.find((r) => Number(r.no) === base.no) || base;
    const lRoom = (legacyDb.rooms || []).find((r) => Number(r.no) === base.no);
    if (!hasNonEmptyRoom(cRoom) && hasNonEmptyRoom(lRoom)) {
      addedRooms += 1;
      return { ...base, ...lRoom, floor: Number(lRoom?.floor) || ROOM_FLOOR_MAP[base.no] || 2 };
    }
    return cRoom;
  });

  const billMap = new Map<string, BillRecord>();
  (existingCloud.bills || []).forEach((b) => billMap.set(b.id, b));
  let addedBills = 0;
  (legacyDb.bills || []).forEach((b) => {
    if (!billMap.has(b.id)) {
      billMap.set(b.id, b);
      addedBills += 1;
    }
  });

  const sharedMap = new Map<string, JointMeterRecord>();
  (existingCloud.shared || []).forEach((s) => sharedMap.set(s.id, s));
  let addedShared = 0;
  (legacyDb.shared || []).forEach((s) => {
    if (!sharedMap.has(s.id)) {
      sharedMap.set(s.id, s);
      addedShared += 1;
    }
  });

  const paymentMap = new Map<string, PaymentRecord>();
  (existingCloud.payments || []).forEach((p) => paymentMap.set(p.id, p));
  (legacyDb.payments || []).forEach((p) => {
    if (!paymentMap.has(p.id)) paymentMap.set(p.id, p);
  });

  const complaintMap = new Map<string, ComplaintRecord>();
  (existingCloud.complaints || []).forEach((c) => complaintMap.set(c.id, c));
  (legacyDb.complaints || []).forEach((c) => {
    if (!complaintMap.has(c.id)) complaintMap.set(c.id, c);
  });

  const approvalMap = new Map<number, TenantLoginApproval>();
  (existingCloud.loginApprovals || []).forEach((a) => approvalMap.set(Number(a.roomNo), a));
  (legacyDb.loginApprovals || []).forEach((a) => {
    if (!approvalMap.has(Number(a.roomNo))) approvalMap.set(Number(a.roomNo), a);
  });

  const mergedDb: AppDatabase = {
    rooms: mergedRooms,
    bills: Array.from(billMap.values()),
    shared: Array.from(sharedMap.values()),
    payments: Array.from(paymentMap.values()),
    complaints: Array.from(complaintMap.values()),
    loginApprovals: Array.from(approvalMap.values()),
    settings: existingCloud.settings || legacyDb.settings || DEFAULT_SETTINGS,
    lastUpdated: new Date().toISOString(),
  };

  const didAdd = addedRooms > 0 || addedBills > 0 || addedShared > 0;
  if (didAdd) {
    await syncFullDatabaseToFirestore(mergedDb);
  }

  return {
    migrated: didAdd,
    cloudDb: mergedDb,
    addedRooms,
    addedBills,
    addedShared,
  };
}

export async function updateTenantApprovalInFirestore(
  approval: TenantLoginApproval
): Promise<void> {
  const id = safeId(approval.id || `approval-room-${approval.roomNo}`, `approval-room-${approval.roomNo}`);
  const path = `loginApprovals/${id}`;
  let existingUid: string | undefined;
  let existingEmail: string | undefined;
  try {
    const snap = await getDoc(doc(db, 'loginApprovals', id));
    if (snap.exists()) {
      existingUid = snap.data()?.tenantUid;
      existingEmail = snap.data()?.email;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  try {
    await setDoc(
      doc(db, 'loginApprovals', id),
      sanitizeLoginApprovalPayload(approval, {
        tenantUid: existingUid,
        email: existingEmail,
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  if (existingUid) {
    const tuPath = `tenantUsers/${existingUid}`;
    try {
      const tuSnap = await getDoc(doc(db, 'tenantUsers', existingUid));
      if (tuSnap.exists()) {
        const cur = tuSnap.data() as TenantUserProfile;
        await setDoc(doc(db, 'tenantUsers', existingUid), {
          ...cur,
          approved: approval.status === 'approved',
          status: approval.status,
          updatedAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, tuPath);
    }

    if (approval.status === 'approved') {
      const cleanRoomNo = safeInt(approval.roomNo, 1, 35, 1);
      const roomDocId = `room-${cleanRoomNo}`;
      try {
        const roomSnap = await getDoc(doc(db, 'rooms', roomDocId));
        if (roomSnap.exists()) {
          await setDoc(doc(db, 'rooms', roomDocId), {
            ...roomSnap.data(),
            tenantUid: existingUid,
            updatedAt: new Date().toISOString(),
          });
        }
        // Backfill tenantUid onto existing bills, payments, and complaints for this room so tenant sees historical receipts
        const [roomBillsSnap, roomPaymentsSnap, roomComplaintsSnap] = await Promise.all([
          getDocs(query(collection(db, 'bills'), where('roomNo', '==', cleanRoomNo))),
          getDocs(query(collection(db, 'payments'), where('roomNo', '==', cleanRoomNo))),
          getDocs(query(collection(db, 'complaints'), where('roomNo', '==', cleanRoomNo))),
        ]);
        const backfillOps: Array<{ col: string; id: string; data: Record<string, unknown> }> = [];
        roomBillsSnap.forEach((d) => {
          const data = d.data() as BillRecord;
          if ((data as unknown as { tenantUid?: string }).tenantUid !== existingUid) {
            backfillOps.push({ col: 'bills', id: d.id, data: sanitizeBillPayload(data, existingUid) });
          }
        });
        roomPaymentsSnap.forEach((d) => {
          const data = d.data() as PaymentRecord;
          if ((data as unknown as { tenantUid?: string }).tenantUid !== existingUid) {
            backfillOps.push({ col: 'payments', id: d.id, data: sanitizePaymentPayload(data, existingUid) });
          }
        });
        roomComplaintsSnap.forEach((d) => {
          const data = d.data() as ComplaintRecord;
          if ((data as unknown as { tenantUid?: string }).tenantUid !== existingUid) {
            backfillOps.push({ col: 'complaints', id: d.id, data: sanitizeComplaintPayload(data, existingUid) });
          }
        });
        for (let i = 0; i < backfillOps.length; i += 350) {
          const batch = writeBatch(db);
          backfillOps.slice(i, i + 350).forEach((op) => {
            batch.set(doc(db, op.col, op.id), op.data);
          });
          await batch.commit();
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `rooms/${roomDocId}`);
      }
    }
  }
}

export async function saveComplaintToFirestore(
  complaint: ComplaintRecord,
  tenantUid?: string
): Promise<void> {
  const clean = sanitizeComplaintPayload(complaint, tenantUid || auth.currentUser?.uid);
  const path = `complaints/${String(clean.id)}`;
  try {
    await setDoc(doc(db, 'complaints', String(clean.id)), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function savePaymentToFirestore(
  payment: PaymentRecord,
  tenantUid?: string
): Promise<void> {
  const clean = sanitizePaymentPayload(payment, tenantUid || auth.currentUser?.uid);
  const path = `payments/${String(clean.id)}`;
  try {
    await setDoc(doc(db, 'payments', String(clean.id)), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteBillFromFirestore(billId: string): Promise<void> {
  const cleanId = safeId(billId, '');
  if (!cleanId) return;
  const path = `bills/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'bills', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteSharedMeterFromFirestore(sharedId: string): Promise<void> {
  const cleanId = safeId(sharedId, '');
  if (!cleanId) return;
  const path = `sharedMeters/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'sharedMeters', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearAllFirestoreTransactionalDocs(): Promise<void> {
  if (!auth.currentUser) return;
  const targets = ['bills', 'sharedMeters', 'payments', 'complaints'] as const;
  for (const colName of targets) {
    try {
      const snap = await getDocs(collection(db, colName));
      if (snap.empty) continue;
      for (let i = 0; i < snap.docs.length; i += 350) {
        const batch = writeBatch(db);
        snap.docs.slice(i, i + 350).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, colName);
    }
  }
}

export function subscribeAdminFirestoreRealtime(
  onUpdate: (partial: Partial<AppDatabase>) => void,
  onPinConfigUpdate?: (pinConfig: AdminPinConfigDoc | null) => void,
  onError?: (errInfo: FirestoreErrorInfo) => void
): Unsubscribe {
  const state: {
    settings?: BuildingSettings;
    rooms?: Room[];
    shared?: JointMeterRecord[];
    bills?: BillRecord[];
    payments?: PaymentRecord[];
    complaints?: ComplaintRecord[];
    loginApprovals?: TenantLoginApproval[];
  } = {};

  const emit = () => {
    onUpdate({ ...state });
  };

  const reportErr = (error: unknown, op: OperationType, path: string) => {
    const info = logFirestoreError(error, op, path);
    onError?.(info);
  };

  const unsubs: Unsubscribe[] = [];

  unsubs.push(
    onSnapshot(
      doc(db, 'buildings', BUILDING_DOC_ID),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          state.settings = {
            ...DEFAULT_SETTINGS,
            buildingName: d.buildingName || DEFAULT_SETTINGS.buildingName,
            buildingAddress: d.buildingAddress || DEFAULT_SETTINGS.buildingAddress,
            landlordName: d.landlordName || 'হৃদয়',
            landlordTitle:
              d.landlordTitle && !String(d.landlordTitle).includes('পরিচালক')
                ? d.landlordTitle
                : 'কর্তৃপক্ষ',
            landlordPhone: d.landlordPhone || DEFAULT_SETTINGS.landlordPhone,
            bkashNumber: d.bkashNumber,
            nagadNumber: d.nagadNumber,
            defaultUnitRate: Number(d.defaultUnitRate ?? 12),
            useBengaliDigits: Boolean(d.useBengaliDigits ?? true),
          };
          emit();
        }
      },
      (error) => reportErr(error, OperationType.GET, `buildings/${BUILDING_DOC_ID}`)
    )
  );

  if (onPinConfigUpdate) {
    unsubs.push(
      onSnapshot(
        doc(db, 'adminConfig', ADMIN_PIN_CONFIG_DOC_ID),
        (snap) => {
          onPinConfigUpdate(snap.exists() ? (snap.data() as AdminPinConfigDoc) : null);
        },
        (error) => reportErr(error, OperationType.GET, `adminConfig/${ADMIN_PIN_CONFIG_DOC_ID}`)
      )
    );
  }

  unsubs.push(
    onSnapshot(
      collection(db, 'rooms'),
      (snap) => {
        if (!snap.empty) {
          const base = getFresh35Rooms();
          const map = new Map<number, Room>();
          snap.forEach((d) => {
            const r = d.data() as Room;
            map.set(Number(r.no), r);
          });
          state.rooms = base.map((b) => map.get(b.no) || b);
          emit();
        }
      },
      (error) => reportErr(error, OperationType.LIST, 'rooms')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'sharedMeters'),
      (snap) => {
        state.shared = snap.docs.map((d) => d.data() as JointMeterRecord);
        emit();
      },
      (error) => reportErr(error, OperationType.LIST, 'sharedMeters')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'bills'),
      (snap) => {
        state.bills = snap.docs.map((d) => d.data() as BillRecord);
        emit();
      },
      (error) => reportErr(error, OperationType.LIST, 'bills')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'payments'),
      (snap) => {
        state.payments = snap.docs.map((d) => d.data() as PaymentRecord);
        emit();
      },
      (error) => reportErr(error, OperationType.LIST, 'payments')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'complaints'),
      (snap) => {
        state.complaints = snap.docs.map((d) => d.data() as ComplaintRecord);
        emit();
      },
      (error) => reportErr(error, OperationType.LIST, 'complaints')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'loginApprovals'),
      (snap) => {
        state.loginApprovals = snap.docs.map((d) => d.data() as TenantLoginApproval);
        emit();
      },
      (error) => reportErr(error, OperationType.LIST, 'loginApprovals')
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeTenantFirestoreRealtime(
  uid: string,
  roomNo: number,
  onUpdate: (partial: Partial<AppDatabase>) => void,
  onError?: (errInfo: FirestoreErrorInfo) => void
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const cleanRoomNo = safeInt(roomNo, 1, 35, 1);
  let currentRooms: Room[] = getFresh35Rooms();
  let ownRoomSnapshotData: Room | null = null;

  const reportErr = (error: unknown, op: OperationType, path: string) => {
    const info = logFirestoreError(error, op, path);
    onError?.(info);
  };

  // Real-time de-identified neighbor directory (name & occupancy only, zero PII)
  unsubs.push(
    onSnapshot(
      collection(db, 'roomDirectory'),
      (snap) => {
        if (snap.empty) return;
        const dirMap = new Map<number, { displayName?: string; isOccupied?: boolean }>();
        snap.forEach((d) => {
          const data = d.data();
          dirMap.set(Number(data.no), data);
        });
        currentRooms = getFresh35Rooms().map((base) => {
          if (ownRoomSnapshotData && base.no === cleanRoomNo) {
            return ownRoomSnapshotData;
          }
          const entry = dirMap.get(base.no);
          if (entry) {
            return {
              ...base,
              name: entry.displayName || '',
              isOccupied: Boolean(entry.isOccupied),
            };
          }
          return base;
        });
        onUpdate({ rooms: [...currentRooms] });
      },
      () => {
        // Directory may not be seeded yet; ignore safely
      }
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'buildings', BUILDING_DOC_ID),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          onUpdate({
            settings: {
              ...DEFAULT_SETTINGS,
              buildingName: d.buildingName || DEFAULT_SETTINGS.buildingName,
              buildingAddress: d.buildingAddress || DEFAULT_SETTINGS.buildingAddress,
              landlordName: d.landlordName || 'হৃদয়',
              landlordTitle:
                d.landlordTitle && !String(d.landlordTitle).includes('পরিচালক')
                  ? d.landlordTitle
                  : 'কর্তৃপক্ষ',
              landlordPhone: d.landlordPhone || DEFAULT_SETTINGS.landlordPhone,
              bkashNumber: d.bkashNumber,
              nagadNumber: d.nagadNumber,
              defaultUnitRate: Number(d.defaultUnitRate ?? 12),
              useBengaliDigits: Boolean(d.useBengaliDigits ?? true),
            },
          });
        }
      },
      (error) => reportErr(error, OperationType.GET, `buildings/${BUILDING_DOC_ID}`)
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'rooms', `room-${cleanRoomNo}`),
      (snap) => {
        if (snap.exists()) {
          ownRoomSnapshotData = snap.data() as Room;
          currentRooms = currentRooms.map((r) =>
            r.no === cleanRoomNo ? ownRoomSnapshotData! : r
          );
          onUpdate({ rooms: [...currentRooms] });
        }
      },
      (error) => reportErr(error, OperationType.GET, `rooms/room-${cleanRoomNo}`)
    )
  );

  // Live dining sub-meter readings (non-PII, needed for tenant receipt calculation breakdown)
  unsubs.push(
    onSnapshot(
      collection(db, 'sharedMeters'),
      (snap) => {
        onUpdate({ shared: snap.docs.map((d) => d.data() as JointMeterRecord) });
      },
      (error) => reportErr(error, OperationType.LIST, 'sharedMeters')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'bills'), where('tenantUid', '==', uid)),
      (snap) => {
        onUpdate({ bills: snap.docs.map((d) => d.data() as BillRecord) });
      },
      (error) => reportErr(error, OperationType.LIST, 'bills')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'payments'), where('tenantUid', '==', uid)),
      (snap) => {
        onUpdate({ payments: snap.docs.map((d) => d.data() as PaymentRecord) });
      },
      (error) => reportErr(error, OperationType.LIST, 'payments')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'complaints'), where('tenantUid', '==', uid)),
      (snap) => {
        onUpdate({ complaints: snap.docs.map((d) => d.data() as ComplaintRecord) });
      },
      (error) => reportErr(error, OperationType.LIST, 'complaints')
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function saveCloudBackupSnapshot(
  label: string,
  database: AppDatabase,
  createdByUid: string
): Promise<CloudBackupMetadata> {
  const id = `bkp-${Date.now()}`;
  const createdAt = new Date().toISOString();
  const cleanSnapshot: AppDatabase = {
    rooms: database.rooms || [],
    shared: database.shared || [],
    bills: database.bills || [],
    payments: database.payments || [],
    loginApprovals: database.loginApprovals || [],
    complaints: database.complaints || [],
    settings: database.settings || DEFAULT_SETTINGS,
    lastUpdated: createdAt,
  };

  const docPayload: CloudBackupMetadata = {
    id,
    label: clampStr(label || `ব্যাকআপ ${createdAt.slice(0, 10)}`, 120),
    createdByUid: clampStr(createdByUid, 128),
    createdAt,
    roomsCount: safeInt(cleanSnapshot.rooms.length, 0, 100, 35),
    billsCount: Math.max(0, Math.round(cleanSnapshot.bills.length)),
    sharedCount: Math.max(0, Math.round(cleanSnapshot.shared.length)),
    snapshot: cleanSnapshot,
  };

  const path = `backups/${id}`;
  try {
    await setDoc(doc(db, 'backups', id), docPayload);
    return docPayload;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listCloudBackupSnapshots(): Promise<CloudBackupMetadata[]> {
  try {
    const q = query(collection(db, 'backups'), orderBy('createdAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CloudBackupMetadata);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'backups');
  }
}

export async function deleteCloudBackupSnapshot(id: string): Promise<void> {
  const cleanId = safeId(id, '');
  if (!cleanId) return;
  const path = `backups/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'backups', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Shared Admin (Read-Only Viewer) & Tenant Room PIN Firestore Metadata (PBKDF2 hashed, zero plaintext PINs) ---
interface StoredSharedAdminFirestore extends SharedAdminRecord {
  pinSalt: string;
  pinHash: string;
  algorithm: 'salted-sha256' | 'pbkdf2-sha256';
  createdByUid: string;
}

interface StoredTenantPinFirestore extends TenantPinStatusRecord {
  pinSalt: string;
  pinHash: string;
  algorithm: 'salted-sha256' | 'pbkdf2-sha256';
  updatedByUid: string;
}

function stripSharedAdminSecrets(data: Record<string, unknown>, id: string): SharedAdminRecord {
  const statusRaw = String(data.status || 'pending');
  const status: SharedAdminStatus = ['pending', 'approved', 'suspended', 'revoked'].includes(statusRaw)
    ? (statusRaw as SharedAdminStatus)
    : 'pending';
  return {
    id: clampStr(data.id || id, 128),
    label: clampStr(data.label || 'ভিউয়ার', 80),
    note: clampStr(data.note || '', 200),
    status,
    hasPin: Boolean(data.pinHash && data.pinSalt),
    failedAttempts: Number(data.failedAttempts || 0),
    lockedUntil: (data.lockedUntil as string | null) || null,
    createdAt: safeIso(data.createdAt),
    updatedAt: safeIso(data.updatedAt),
    approvedAt: (data.approvedAt as string | null) || null,
    revokedAt: (data.revokedAt as string | null) || null,
    lastLoginAt: (data.lastLoginAt as string | null) || null,
    createdByUid: clampStr(data.createdByUid || '', 128),
  };
}

function stripTenantPinSecrets(data: Record<string, unknown>, docId: string): TenantPinStatusRecord {
  const roomNo = safeInt(data.roomNo ?? docId.replace(/^room-/, ''), 1, 35, 1);
  return {
    roomId: `room-${roomNo}`,
    roomNo,
    status: data.status === 'active' ? 'active' : 'revoked',
    hasPin: Boolean(data.pinHash && data.pinSalt),
    failedAttempts: Number(data.failedAttempts || 0),
    lockedUntil: (data.lockedUntil as string | null) || null,
    updatedAt: safeIso(data.updatedAt),
    updatedByUid: clampStr(data.updatedByUid || '', 128),
  };
}

export async function fetchSharedAdminsFromFirestore(): Promise<SharedAdminRecord[]> {
  try {
    const snap = await getDocs(collection(db, 'sharedAdmins'));
    return snap.docs
      .map((d) => stripSharedAdminSecrets(d.data() as Record<string, unknown>, d.id))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'sharedAdmins');
  }
}

export async function saveSharedAdminToFirestore(
  label: string,
  pin: string,
  createdByUid: string,
  note = '',
  autoApprove = false
): Promise<SharedAdminRecord> {
  const id = safeId(`viewer-${Date.now()}-${generateHexSalt(3)}`, `viewer-${Date.now()}`);
  const nowIso = new Date().toISOString();
  const pinSalt = generateHexSalt(16);
  const { hash, algorithm } = await computePinHash(pin, pinSalt, 'pbkdf2-sha256');
  const payload: StoredSharedAdminFirestore = {
    id,
    label: clampStr(label, 80),
    note: clampStr(note, 200),
    pinSalt,
    pinHash: hash,
    algorithm,
    status: autoApprove ? 'approved' : 'pending',
    hasPin: true,
    failedAttempts: 0,
    lockedUntil: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    approvedAt: autoApprove ? nowIso : null,
    revokedAt: null,
    lastLoginAt: null,
    createdByUid: clampStr(createdByUid, 128),
  };
  // Only store schema-validated fields defined in firestore.rules
  const firestoreDoc = {
    id: payload.id,
    label: payload.label,
    note: payload.note || '',
    pinSalt: payload.pinSalt,
    pinHash: payload.pinHash,
    algorithm: payload.algorithm,
    status: payload.status,
    failedAttempts: 0,
    lockedUntil: null,
    createdAt: payload.createdAt,
    updatedAt: payload.updatedAt,
    approvedAt: payload.approvedAt,
    revokedAt: payload.revokedAt,
    lastLoginAt: payload.lastLoginAt,
    createdByUid: payload.createdByUid,
  };
  try {
    await setDoc(doc(db, 'sharedAdmins', id), firestoreDoc);
    return stripSharedAdminSecrets(firestoreDoc, id);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `sharedAdmins/${id}`);
  }
}

export async function updateSharedAdminStatusInFirestore(
  viewerId: string,
  status: SharedAdminStatus
): Promise<SharedAdminRecord> {
  const id = safeId(viewerId, '');
  if (!id) throw new Error('অবৈধ ভিউয়ার আইডি।');
  const path = `sharedAdmins/${id}`;
  try {
    const snap = await getDoc(doc(db, 'sharedAdmins', id));
    if (!snap.exists()) throw new Error('শেয়ার অ্যাডমিন ডকুমেন্ট পাওয়া যায়নি।');
    const cur = snap.data() as Record<string, unknown>;
    const nowIso = new Date().toISOString();
    const updated: Record<string, unknown> = {
      ...cur,
      status,
      updatedAt: nowIso,
      approvedAt: status === 'approved' ? nowIso : cur.approvedAt ?? null,
      revokedAt: status === 'revoked' ? nowIso : cur.revokedAt ?? null,
    };
    await setDoc(doc(db, 'sharedAdmins', id), updated);
    return stripSharedAdminSecrets(updated, id);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resetSharedAdminPinInFirestore(
  viewerId: string,
  newPin: string
): Promise<SharedAdminRecord> {
  const id = safeId(viewerId, '');
  if (!id) throw new Error('অবৈধ ভিউয়ার আইডি।');
  const path = `sharedAdmins/${id}`;
  try {
    const snap = await getDoc(doc(db, 'sharedAdmins', id));
    if (!snap.exists()) throw new Error('শেয়ার অ্যাডমিন ডকুমেন্ট পাওয়া যায়নি।');
    const cur = snap.data() as Record<string, unknown>;
    const pinSalt = generateHexSalt(16);
    const { hash, algorithm } = await computePinHash(newPin, pinSalt, 'pbkdf2-sha256');
    const updated: Record<string, unknown> = {
      ...cur,
      pinSalt,
      pinHash: hash,
      algorithm,
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'sharedAdmins', id), updated);
    return stripSharedAdminSecrets(updated, id);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchTenantPinStatusesFromFirestore(): Promise<TenantPinStatusRecord[]> {
  try {
    const snap = await getDocs(collection(db, 'tenantPinCredentials'));
    return snap.docs
      .map((d) => stripTenantPinSecrets(d.data() as Record<string, unknown>, d.id))
      .sort((a, b) => a.roomNo - b.roomNo);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'tenantPinCredentials');
  }
}

export async function saveTenantPinToFirestore(
  roomNo: number,
  pin: string,
  updatedByUid: string
): Promise<TenantPinStatusRecord> {
  const cleanRoomNo = safeInt(roomNo, 1, 35, 1);
  const roomId = `room-${cleanRoomNo}`;
  const pinSalt = generateHexSalt(16);
  const { hash, algorithm } = await computePinHash(pin, pinSalt, 'pbkdf2-sha256');
  const firestoreDoc = {
    roomId,
    roomNo: cleanRoomNo,
    pinSalt,
    pinHash: hash,
    algorithm,
    status: 'active' as const,
    failedAttempts: 0,
    lockedUntil: null,
    updatedAt: new Date().toISOString(),
    updatedByUid: clampStr(updatedByUid, 128),
  };
  try {
    await setDoc(doc(db, 'tenantPinCredentials', roomId), firestoreDoc);
    return stripTenantPinSecrets(firestoreDoc, roomId);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tenantPinCredentials/${roomId}`);
  }
}

export async function revokeTenantPinInFirestore(
  roomNo: number,
  updatedByUid: string
): Promise<TenantPinStatusRecord> {
  const cleanRoomNo = safeInt(roomNo, 1, 35, 1);
  const roomId = `room-${cleanRoomNo}`;
  const path = `tenantPinCredentials/${roomId}`;
  try {
    const snap = await getDoc(doc(db, 'tenantPinCredentials', roomId));
    const existing = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
    const dummySalt = generateHexSalt(16);
    const dummyHash = await computePinHash(generateHexSalt(16), dummySalt, 'pbkdf2-sha256');
    const firestoreDoc = {
      roomId,
      roomNo: cleanRoomNo,
      pinSalt: (existing?.pinSalt as string) || dummySalt,
      pinHash: (existing?.pinHash as string) || dummyHash.hash,
      algorithm: (existing?.algorithm as 'salted-sha256' | 'pbkdf2-sha256') || dummyHash.algorithm,
      status: 'revoked' as const,
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: new Date().toISOString(),
      updatedByUid: clampStr(updatedByUid, 128),
    };
    await setDoc(doc(db, 'tenantPinCredentials', roomId), firestoreDoc);
    return stripTenantPinSecrets(firestoreDoc, roomId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeSharedAdminReadOnlyRealtime(
  onUpdate: (partial: Partial<AppDatabase>) => void,
  onError?: (errInfo: FirestoreErrorInfo) => void
): Unsubscribe {
  return subscribeAdminFirestoreRealtime(onUpdate, undefined, onError);
}

export function subscribeTenantPinReadOnlyRealtime(
  roomNo: number,
  onUpdate: (partial: Partial<AppDatabase>) => void,
  onError?: (errInfo: FirestoreErrorInfo) => void
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const cleanRoomNo = safeInt(roomNo, 1, 35, 1);

  const reportErr = (error: unknown, op: OperationType, path: string) => {
    const info = logFirestoreError(error, op, path);
    onError?.(info);
  };

  unsubs.push(
    onSnapshot(
      doc(db, 'buildings', BUILDING_DOC_ID),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          onUpdate({
            settings: {
              ...DEFAULT_SETTINGS,
              buildingName: d.buildingName || DEFAULT_SETTINGS.buildingName,
              buildingAddress: d.buildingAddress || DEFAULT_SETTINGS.buildingAddress,
              landlordName: d.landlordName || 'হৃদয়',
              landlordTitle:
                d.landlordTitle && !String(d.landlordTitle).includes('পরিচালক')
                  ? d.landlordTitle
                  : 'কর্তৃপক্ষ',
              landlordPhone: d.landlordPhone || DEFAULT_SETTINGS.landlordPhone,
              bkashNumber: d.bkashNumber,
              nagadNumber: d.nagadNumber,
              defaultUnitRate: Number(d.defaultUnitRate ?? 12),
              useBengaliDigits: Boolean(d.useBengaliDigits ?? true),
            },
          });
        }
      },
      (error) => reportErr(error, OperationType.GET, `buildings/${BUILDING_DOC_ID}`)
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'rooms', `room-${cleanRoomNo}`),
      (snap) => {
        if (snap.exists()) {
          const ownRoom = snap.data() as Room;
          const scopedRooms = getFresh35Rooms().map((base) =>
            base.no === cleanRoomNo ? ownRoom : base
          );
          onUpdate({ rooms: scopedRooms });
        }
      },
      (error) => reportErr(error, OperationType.GET, `rooms/room-${cleanRoomNo}`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'sharedMeters'), where('rooms', 'array-contains', cleanRoomNo)),
      (snap) => {
        onUpdate({ shared: snap.docs.map((d) => d.data() as JointMeterRecord) });
      },
      (error) => reportErr(error, OperationType.LIST, 'sharedMeters')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'bills'), where('roomNo', '==', cleanRoomNo)),
      (snap) => {
        onUpdate({ bills: snap.docs.map((d) => d.data() as BillRecord) });
      },
      (error) => reportErr(error, OperationType.LIST, 'bills')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'payments'), where('roomNo', '==', cleanRoomNo)),
      (snap) => {
        onUpdate({ payments: snap.docs.map((d) => d.data() as PaymentRecord) });
      },
      (error) => reportErr(error, OperationType.LIST, 'payments')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'complaints'), where('roomNo', '==', cleanRoomNo)),
      (snap) => {
        onUpdate({ complaints: snap.docs.map((d) => d.data() as ComplaintRecord) });
      },
      (error) => reportErr(error, OperationType.LIST, 'complaints')
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

// Keep TypeScript happy about StoredTenantPinFirestore type documentation
export type { StoredTenantPinFirestore };

