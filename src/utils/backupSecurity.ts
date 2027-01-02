import {
  AppDatabase,
  BackupEnvelope,
  BackupType,
  BillRecord,
  BuildingSettings,
  BuildingWorkspace,
  ComplaintRecord,
  EncryptedBackupPayload,
  JointMeterRecord,
  MasterBackupPayload,
  PaymentRecord,
  Room,
  TenantLoginApproval,
} from '../types';
import {
  DEFAULT_SETTINGS,
  DEVELOPER_NAME,
  DEVELOPER_PROFILE,
  PRIMARY_WORKSPACE_ID,
  WASTE_BILL_LABEL,
} from '../constants';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_TEXT_LEN = 2000;
const MAX_SHORT_LEN = 240;
const MAX_LOGO_DATA_URL_LEN = 450_000; // ~330KB image max for localStorage/IndexedDB safety
const PBKDF2_ITERATIONS = 100_000;

/**
 * Strip ASCII control characters and dangerous HTML/script patterns from user/import strings.
 * React already escapes text on render; this adds defense-in-depth on persistence and export.
 */
export function sanitizeText(value: unknown, maxLen: number = MAX_SHORT_LEN): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/javascript\s*:/gi, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * Strict URL/logo sanitizer: allows only relative /assets/ paths, https:// URLs,
 * or safe base64 PNG/JPEG/WEBP data URLs (blocks SVG/HTML/javascript data URIs to prevent XSS).
 */
export function sanitizeLogoUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length > MAX_LOGO_DATA_URL_LEN) return '';
  if (trimmed.startsWith('/assets/') && !trimmed.includes('..')) {
    return trimmed;
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function sanitizeSlug(input: string, fallback = 'building'): string {
  const cleaned = String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

export function sanitizeNonNegativeNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n * 100) / 100;
}

export function sanitizePositiveInt(value: unknown, fallback = 1, max = 9999): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

function stripForbiddenKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripForbiddenKeysDeep);
  }
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      clean[key] = stripForbiddenKeysDeep(val);
    }
    return clean;
  }
  return value;
}

/**
 * Pure-JS SHA-256 fallback (for non-secure HTTP contexts or legacy Smart TV browsers
 * where `crypto.subtle` may be unavailable). Used strictly for checksums & legacy fallback.
 */
function sha256PureJs(input: string): string {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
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
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];

  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const rotr = (n: number, b: number) => (n >>> b) | (n << (32 - b));
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function hasSubtleCrypto(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    Boolean(globalThis.crypto && globalThis.crypto.subtle)
  );
}

function generateSaltBytes(len = 16): Uint8Array {
  const salt = new Uint8Array(len);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(salt);
  } else {
    for (let i = 0; i < len; i++) {
      salt[i] = Math.floor(Math.random() * 256);
    }
  }
  return salt;
}

/**
 * Compute deterministic SHA-256 hex digest of a canonical JSON string.
 */
export async function computeChecksum(content: string): Promise<string> {
  if (hasSubtleCrypto()) {
    try {
      const encoded = new TextEncoder().encode(content);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback below
    }
  }
  return sha256PureJs(content);
}

export async function verifyChecksum(content: string, expectedHex: string): Promise<boolean> {
  if (!expectedHex || typeof expectedHex !== 'string') return false;
  const actual = await computeChecksum(content);
  return constantTimeEquals(actual.toLowerCase(), expectedHex.trim().toLowerCase());
}

/**
 * Hash a workspace owner passcode/PIN using Web Crypto PBKDF2-SHA256 (with safe fallback).
 */
export async function hashWorkspacePasscode(passcode: string): Promise<{
  hash: string;
  salt: string;
  algo: 'pbkdf2-sha256' | 'sha256-fallback';
}> {
  const clean = String(passcode || '').trim();
  const saltBytes = generateSaltBytes(16);
  const saltB64 = bytesToBase64(saltBytes);

  if (hasSubtleCrypto()) {
    try {
      const keyMaterial = await globalThis.crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(clean),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const bits = await globalThis.crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: saltBytes.buffer as ArrayBuffer,
          iterations: PBKDF2_ITERATIONS,
          hash: 'SHA-256',
        },
        keyMaterial,
        256
      );
      const hashHex = Array.from(new Uint8Array(bits))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return { hash: hashHex, salt: saltB64, algo: 'pbkdf2-sha256' };
    } catch {
      // Fallback below
    }
  }

  return {
    hash: sha256PureJs(`${saltB64}:${clean}:hr-hridoy-ws`),
    salt: saltB64,
    algo: 'sha256-fallback',
  };
}

export async function verifyWorkspacePasscode(
  passcode: string,
  expectedHash?: string,
  saltB64?: string,
  algo: 'pbkdf2-sha256' | 'sha256-fallback' = 'pbkdf2-sha256'
): Promise<boolean> {
  if (!expectedHash || !saltB64) return true; // Workspace has no passcode lock
  const clean = String(passcode || '').trim();
  if (!clean) return false;

  if (algo === 'pbkdf2-sha256' && hasSubtleCrypto()) {
    try {
      const saltBytes = base64ToBytes(saltB64);
      const keyMaterial = await globalThis.crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(clean),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const bits = await globalThis.crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: saltBytes.buffer as ArrayBuffer,
          iterations: PBKDF2_ITERATIONS,
          hash: 'SHA-256',
        },
        keyMaterial,
        256
      );
      const hashHex = Array.from(new Uint8Array(bits))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return constantTimeEquals(hashHex, expectedHash);
    } catch {
      return false;
    }
  }

  if (algo === 'sha256-fallback') {
    const candidate = sha256PureJs(`${saltB64}:${clean}:hr-hridoy-ws`);
    return constantTimeEquals(candidate, expectedHash);
  }

  return false;
}

/**
 * Optional client-side AES-GCM encryption for exported JSON backups ($0 cost, zero servers).
 */
export async function encryptBackupPayload(
  plaintextJson: string,
  passphrase: string
): Promise<EncryptedBackupPayload> {
  if (!hasSubtleCrypto()) {
    throw new Error('এই ব্রাউজারে AES-GCM এনক্রিপশন সমর্থিত নয়। পাসওয়ার্ড ছাড়া ব্যাকআপ এক্সপোর্ট করুন অথবা আধুনিক ব্রাউজার ব্যবহার করুন।');
  }
  const salt = generateSaltBytes(16);
  const iv = generateSaltBytes(12);
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    new TextEncoder().encode(plaintextJson)
  );
  return {
    cipher: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptBackupPayload(
  enc: EncryptedBackupPayload,
  passphrase: string
): Promise<string> {
  if (!hasSubtleCrypto()) {
    throw new Error('এই ব্রাউজারে এনক্রিপ্টেড ব্যাকআপ ডিক্রিপ্ট করার সুবিধা নেই।');
  }
  if (!enc || enc.cipher !== 'AES-GCM' || !enc.salt || !enc.iv || !enc.ciphertext) {
    throw new Error('এনক্রিপ্টেড ব্যাকআপ ফরম্যাট সঠিক নয়।');
  }
  const salt = base64ToBytes(enc.salt);
  const iv = base64ToBytes(enc.iv);
  const ciphertext = base64ToBytes(enc.ciphertext);
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: Math.min(Math.max(10_000, Number(enc.iterations) || PBKDF2_ITERATIONS), 300_000),
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plainBuffer = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    ciphertext.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(plainBuffer);
}

/**
 * Runtime validation & sanitization for AppDatabase (blocks malformed records,
 * negative money values, NaN, duplicate rooms, and unsafe URLs/scripts).
 */
export function validateDatabaseSchema(
  raw: unknown,
  fallbackSettings?: Partial<BuildingSettings>
): { valid: true; database: AppDatabase } | { valid: false; error: string } {
  const cleaned = stripForbiddenKeysDeep(raw);
  if (!cleaned || typeof cleaned !== 'object' || Array.isArray(cleaned)) {
    return { valid: false, error: 'ফাইলের ভেতরে সঠিক JSON অবজেক্ট পাওয়া যায়নি।' };
  }
  const obj = cleaned as Record<string, unknown>;
  if (!Array.isArray(obj.rooms) || !Array.isArray(obj.bills) || !Array.isArray(obj.shared)) {
    return {
      valid: false,
      error: 'ব্যাকআপ ফাইলটি অসম্পূর্ণ: rooms, bills বা shared তালিকা অনুপস্থিত।',
    };
  }

  const seenRoomNos = new Set<number>();
  const rooms: Room[] = [];
  for (const rawRoom of obj.rooms) {
    if (!rawRoom || typeof rawRoom !== 'object') continue;
    const r = rawRoom as Record<string, unknown>;
    const no = sanitizePositiveInt(r.no, 0, 9999);
    if (no < 1 || seenRoomNos.has(no)) continue;
    seenRoomNos.add(no);
    rooms.push({
      id: sanitizeText(r.id || `room-${no}`, 64) || `room-${no}`,
      no,
      floor: sanitizePositiveInt(r.floor, 2, 100),
      name: sanitizeText(r.name, 160),
      phone: sanitizeText(r.phone, 40),
      rent: sanitizeNonNegativeNumber(r.rent, 0),
      rate: sanitizeNonNegativeNumber(r.rate, 12),
      isOccupied: Boolean(r.isOccupied),
      notes: sanitizeText(r.notes, 300),
    });
  }
  rooms.sort((a, b) => a.floor - b.floor || a.no - b.no);

  const bills: BillRecord[] = [];
  for (const rawBill of obj.bills) {
    if (!rawBill || typeof rawBill !== 'object') continue;
    const b = rawBill as Record<string, unknown>;
    const roomNo = sanitizePositiveInt(b.roomNo, 0, 9999);
    const month = sanitizeText(b.month, 12);
    if (roomNo < 1 || !/^\d{4}-\d{2}$/.test(month)) continue;
    const rent = sanitizeNonNegativeNumber(b.rent, 0);
    const electricityCost = sanitizeNonNegativeNumber(b.electricityCost, 0);
    const sharedElectricity = sanitizeNonNegativeNumber(b.sharedElectricity, 0);
    const other = sanitizeNonNegativeNumber(b.other, 0);
    const totalRaw = sanitizeNonNegativeNumber(
      b.total,
      rent + electricityCost + sharedElectricity + other
    );
    const paid = sanitizeNonNegativeNumber(b.paid, 0);
    const due = sanitizeNonNegativeNumber(b.due, Math.max(0, totalRaw - paid));
    bills.push({
      id: sanitizeText(b.id || `bill-${month}-room-${roomNo}`, 120),
      roomId: sanitizeText(b.roomId || `room-${roomNo}`, 64),
      roomNo,
      floor: sanitizePositiveInt(b.floor, 2, 100),
      tenantName: sanitizeText(b.tenantName, 160),
      tenantPhone: sanitizeText(b.tenantPhone, 40),
      month,
      prev: sanitizeNonNegativeNumber(b.prev, 0),
      now: sanitizeNonNegativeNumber(b.now, 0),
      units: sanitizeNonNegativeNumber(b.units, 0),
      rate: sanitizeNonNegativeNumber(b.rate, 12),
      electricityCost,
      rent,
      sharedElectricity,
      other,
      note: sanitizeText(b.note, 400),
      total: totalRaw,
      paid,
      due,
      paymentMethod: sanitizeText(b.paymentMethod, 40) || undefined,
      trxId: sanitizeText(b.trxId, 80) || undefined,
      unitGroupId: sanitizeText(b.unitGroupId, 64) || undefined,
      createdAt: sanitizeText(b.createdAt || new Date().toISOString(), 40),
    });
  }

  const shared: JointMeterRecord[] = [];
  for (const rawShared of obj.shared) {
    if (!rawShared || typeof rawShared !== 'object') continue;
    const s = rawShared as Record<string, unknown>;
    const month = sanitizeText(s.month, 12);
    if (!/^\d{4}-\d{2}$/.test(month) || !Array.isArray(s.rooms)) continue;
    const roomList = s.rooms
      .map((n) => sanitizePositiveInt(n, 0, 9999))
      .filter((n) => n >= 1);
    if (roomList.length === 0) continue;
    shared.push({
      id: sanitizeText(s.id || `shared-${month}-${shared.length}`, 120),
      groupIndex: sanitizePositiveInt(s.groupIndex, 1, 9999),
      groupName: sanitizeText(s.groupName || 'ডাইনিং সাবমিটার', 160),
      rooms: roomList,
      month,
      prev: sanitizeNonNegativeNumber(s.prev, 0),
      now: sanitizeNonNegativeNumber(s.now, 0),
      units: sanitizeNonNegativeNumber(s.units, 0),
      rate: sanitizeNonNegativeNumber(s.rate, 12),
      amount: sanitizeNonNegativeNumber(s.amount, 0),
      perRoomShare: sanitizeNonNegativeNumber(s.perRoomShare, 0),
      createdAt: sanitizeText(s.createdAt || new Date().toISOString(), 40),
    });
  }

  const payments: PaymentRecord[] = Array.isArray(obj.payments)
    ? (obj.payments
        .filter((p) => p && typeof p === 'object')
        .map((rawP) => {
          const p = rawP as Record<string, unknown>;
          return {
            id: sanitizeText(p.id || `pay-${Date.now()}`, 120),
            roomNo: sanitizePositiveInt(p.roomNo, 1, 9999),
            roomId: sanitizeText(p.roomId || `room-${sanitizePositiveInt(p.roomNo, 1, 9999)}`, 64),
            tenantName: sanitizeText(p.tenantName, 160),
            month: sanitizeText(p.month, 12),
            amount: sanitizeNonNegativeNumber(p.amount, 0),
            paymentType: (['electricity', 'rent', 'both', 'custom'].includes(String(p.paymentType))
              ? p.paymentType
              : 'both') as PaymentRecord['paymentType'],
            method: (['bkash', 'nagad', 'rocket', 'bank', 'cash'].includes(String(p.method))
              ? p.method
              : 'cash') as PaymentRecord['method'],
            trxId: sanitizeText(p.trxId, 80) || undefined,
            senderPhone: sanitizeText(p.senderPhone, 40) || undefined,
            note: sanitizeText(p.note, 300) || undefined,
            createdAt: sanitizeText(p.createdAt || new Date().toISOString(), 40),
            status: (p.status === 'approved' ? 'approved' : 'pending') as PaymentRecord['status'],
          };
        }) as PaymentRecord[])
    : [];

  const loginApprovals: TenantLoginApproval[] = Array.isArray(obj.loginApprovals)
    ? (obj.loginApprovals
        .filter((a) => a && typeof a === 'object')
        .map((rawA) => {
          const a = rawA as Record<string, unknown>;
          return {
            id: sanitizeText(a.id || `appr-${sanitizePositiveInt(a.roomNo, 1, 9999)}`, 100),
            roomNo: sanitizePositiveInt(a.roomNo, 1, 9999),
            tenantName: sanitizeText(a.tenantName, 160),
            phone: sanitizeText(a.phone, 40),
            status: (['pending', 'approved', 'rejected'].includes(String(a.status))
              ? a.status
              : 'pending') as TenantLoginApproval['status'],
            requestedAt: sanitizeText(a.requestedAt || new Date().toISOString(), 40),
            updatedAt: sanitizeText(a.updatedAt || new Date().toISOString(), 40),
            approvedBy: sanitizeText(a.approvedBy, 80) || undefined,
          };
        }) as TenantLoginApproval[])
    : [];

  const complaints: ComplaintRecord[] = Array.isArray(obj.complaints)
    ? (obj.complaints
        .filter((c) => c && typeof c === 'object')
        .map((rawC) => {
          const c = rawC as Record<string, unknown>;
          return {
            id: sanitizeText(c.id || `cmp-${Date.now()}`, 120),
            roomNo: sanitizePositiveInt(c.roomNo, 0, 9999),
            tenantName: sanitizeText(c.tenantName, 160),
            phone: sanitizeText(c.phone, 40),
            category: (['electricity', 'water', 'repair', 'billing', 'cleanliness', 'other'].includes(
              String(c.category)
            )
              ? c.category
              : 'other') as ComplaintRecord['category'],
            priority: (c.priority === 'urgent' ? 'urgent' : 'normal') as ComplaintRecord['priority'],
            subject: sanitizeText(c.subject, 200),
            message: sanitizeText(c.message, MAX_TEXT_LEN),
            status: (['pending', 'in_progress', 'resolved'].includes(String(c.status))
              ? c.status
              : 'pending') as ComplaintRecord['status'],
            adminReply: sanitizeText(c.adminReply, MAX_TEXT_LEN) || undefined,
            repliedAt: sanitizeText(c.repliedAt, 40) || undefined,
            createdAt: sanitizeText(c.createdAt || new Date().toISOString(), 40),
            updatedAt: sanitizeText(c.updatedAt || new Date().toISOString(), 40),
          };
        }) as ComplaintRecord[])
    : [];

  const rawSettings = (obj.settings && typeof obj.settings === 'object'
    ? obj.settings
    : {}) as Record<string, unknown>;

  const settings: BuildingSettings = {
    ...DEFAULT_SETTINGS,
    ...(fallbackSettings || {}),
    buildingName: sanitizeText(
      rawSettings.buildingName ?? fallbackSettings?.buildingName ?? DEFAULT_SETTINGS.buildingName,
      160
    ),
    buildingAddress: sanitizeText(
      rawSettings.buildingAddress ??
        fallbackSettings?.buildingAddress ??
        DEFAULT_SETTINGS.buildingAddress,
      240
    ),
    landlordName: sanitizeText(
      rawSettings.landlordName ?? fallbackSettings?.landlordName ?? DEFAULT_SETTINGS.landlordName,
      120
    ),
    landlordTitle: sanitizeText(
      rawSettings.landlordTitle ?? fallbackSettings?.landlordTitle ?? DEFAULT_SETTINGS.landlordTitle,
      80
    ),
    landlordPhone: sanitizeText(
      rawSettings.landlordPhone ?? fallbackSettings?.landlordPhone ?? DEFAULT_SETTINGS.landlordPhone,
      80
    ),
    bkashNumber: sanitizeText(
      rawSettings.bkashNumber ?? fallbackSettings?.bkashNumber ?? DEFAULT_SETTINGS.bkashNumber,
      40
    ),
    nagadNumber: sanitizeText(
      rawSettings.nagadNumber ?? fallbackSettings?.nagadNumber ?? DEFAULT_SETTINGS.nagadNumber,
      40
    ),
    defaultUnitRate: sanitizeNonNegativeNumber(
      rawSettings.defaultUnitRate ?? fallbackSettings?.defaultUnitRate ?? 12,
      12
    ),
    useBengaliDigits:
      typeof rawSettings.useBengaliDigits === 'boolean'
        ? rawSettings.useBengaliDigits
        : fallbackSettings?.useBengaliDigits ?? true,
    logoDataUrl: sanitizeLogoUrl(rawSettings.logoDataUrl ?? fallbackSettings?.logoDataUrl) || undefined,
    workspaceId: sanitizeText(rawSettings.workspaceId ?? fallbackSettings?.workspaceId, 80) || undefined,
    wasteLabel: sanitizeText(rawSettings.wasteLabel ?? WASTE_BILL_LABEL, 60) || WASTE_BILL_LABEL,
  };

  return {
    valid: true,
    database: {
      rooms,
      shared,
      bills,
      payments,
      loginApprovals,
      complaints,
      settings,
      lastUpdated: sanitizeText(obj.lastUpdated || new Date().toISOString(), 40),
    },
  };
}

function buildBackupEnvelopeInternal<T>(
  backupType: BackupType,
  workspaceId: string,
  workspaceName: string,
  payloadObj: T,
  passphrase?: string
): Promise<BackupEnvelope<T>> {
  return (async () => {
    const cleanPayload = stripForbiddenKeysDeep(payloadObj) as T;
    const serialized = JSON.stringify(cleanPayload);
    const checksum = await computeChecksum(serialized);
    const base: BackupEnvelope<T> = {
      format: 'hr-hridoy-backup',
      schemaVersion: 2,
      developer: DEVELOPER_NAME,
      developerProfile: {
        fullName: DEVELOPER_PROFILE.fullName,
        shortName: DEVELOPER_PROFILE.shortName,
        birthDate: DEVELOPER_PROFILE.birthDate,
        phone: DEVELOPER_PROFILE.phone,
        email: DEVELOPER_PROFILE.email,
        facebookUrl: DEVELOPER_PROFILE.facebookUrl,
        tiktokHandle: DEVELOPER_PROFILE.tiktokHandle,
        tiktokUrl: DEVELOPER_PROFILE.tiktokUrl,
      },
      backupType,
      workspaceId,
      workspaceName: sanitizeText(workspaceName, 160),
      exportedAt: new Date().toISOString(),
      checksumAlgo: 'SHA-256',
      checksum,
      encrypted: false,
    };
    if (passphrase && passphrase.trim().length >= 4) {
      const encryptedPayload = await encryptBackupPayload(serialized, passphrase.trim());
      return {
        ...base,
        encrypted: true,
        encryptedPayload,
      };
    }
    return {
      ...base,
      payload: cleanPayload,
    };
  })();
}

/**
 * 1) Export Master Backup (HRIDOY) — protects full multi-workspace & primary Alam Khan data.
 */
export async function buildMasterBackupEnvelope(
  workspaces: BuildingWorkspace[],
  databasesByWorkspace: Record<string, AppDatabase>,
  passphrase?: string
): Promise<BackupEnvelope<MasterBackupPayload>> {
  const safeWorkspaces = workspaces.map((w) => ({
    ...w,
    logoDataUrl: sanitizeLogoUrl(w.logoDataUrl) || undefined,
  }));
  const payload: MasterBackupPayload = {
    primaryWorkspaceId: PRIMARY_WORKSPACE_ID,
    workspaces: safeWorkspaces,
    databasesByWorkspace,
  };
  return buildBackupEnvelopeInternal(
    'master',
    PRIMARY_WORKSPACE_ID,
    'HR-HRIDOY Master Backup',
    payload,
    passphrase
  );
}

/**
 * 2) Export single isolated Building Workspace backup.
 */
export async function buildWorkspaceBackupEnvelope(
  workspace: BuildingWorkspace,
  database: AppDatabase,
  passphrase?: string
): Promise<BackupEnvelope<AppDatabase>> {
  return buildBackupEnvelopeInternal(
    'workspace',
    workspace.id,
    workspace.name,
    database,
    passphrase
  );
}

/**
 * 3) Clean Owner Template Export — ZERO previous owner/tenant/bill/payment/complaint data!
 * Safe to hand over directly to a buyer or new building owner.
 */
export function buildCleanEmptyTemplateDatabase(options?: {
  roomCount?: number;
  floorCount?: number;
  defaultUnitRate?: number;
}): AppDatabase {
  const roomCount = sanitizePositiveInt(options?.roomCount ?? 10, 10, 200);
  const floorCount = sanitizePositiveInt(options?.floorCount ?? 2, 1, 50);
  const defaultUnitRate = sanitizeNonNegativeNumber(options?.defaultUnitRate ?? 12, 12);
  const roomsPerFloor = Math.max(1, Math.ceil(roomCount / floorCount));

  const rooms: Room[] = [];
  for (let i = 1; i <= roomCount; i++) {
    const floor = Math.min(floorCount, Math.floor((i - 1) / roomsPerFloor) + 1);
    rooms.push({
      id: `room-${i}`,
      no: i,
      floor,
      name: '',
      phone: '',
      rent: 0,
      rate: defaultUnitRate,
      isOccupied: false,
      notes: '',
    });
  }

  return {
    rooms,
    shared: [],
    bills: [],
    payments: [],
    loginApprovals: [],
    complaints: [],
    settings: {
      buildingName: 'নতুন বিল্ডিং প্রোফাইল',
      buildingAddress: '',
      landlordName: '',
      landlordTitle: 'মালিক / কর্তৃপক্ষ',
      landlordPhone: '',
      bkashNumber: '',
      nagadNumber: '',
      defaultUnitRate,
      useBengaliDigits: true,
      workspaceId: 'ws-new-owner-template',
      wasteLabel: WASTE_BILL_LABEL,
    },
    lastUpdated: new Date().toISOString(),
  };
}

export async function buildCleanOwnerTemplateEnvelope(options?: {
  roomCount?: number;
  floorCount?: number;
  defaultUnitRate?: number;
}): Promise<BackupEnvelope<AppDatabase>> {
  const cleanDb = buildCleanEmptyTemplateDatabase(options);
  return buildBackupEnvelopeInternal(
    'clean-template',
    'ws-new-owner-template',
    'Clean Owner Template (Zero Data)',
    cleanDb
  );
}

export type ParsedBackupResult =
  | {
      status: 'needs-passphrase';
      backupType: BackupType;
      workspaceId: string;
      workspaceName: string;
      envelope: BackupEnvelope;
    }
  | {
      status: 'error';
      error: string;
    }
  | {
      status: 'ok';
      backupType: BackupType | 'legacy';
      workspaceId: string;
      workspaceName: string;
      checksumVerified: boolean;
      database?: AppDatabase;
      masterPayload?: MasterBackupPayload;
    };

/**
 * Validate, verify checksum, optionally decrypt, and block cross-workspace overwrite attacks.
 */
export async function parseAndVerifyBackupFile(
  rawText: string,
  options: {
    activeWorkspaceId: string;
    allowCrossWorkspace?: boolean;
    passphrase?: string;
    fallbackSettings?: Partial<BuildingSettings>;
  }
): Promise<ParsedBackupResult> {
  let parsed: unknown;
  try {
    parsed = stripForbiddenKeysDeep(JSON.parse(rawText));
  } catch {
    return { status: 'error', error: 'ফাইলটি সঠিক JSON ফরম্যাটে নেই।' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { status: 'error', error: 'ব্যাকআপ ফাইলের গঠন অবৈধ।' };
  }

  const obj = parsed as Record<string, unknown>;

  // Case A: HR-HRIDOY Schema v2 Envelope
  if (obj.format === 'hr-hridoy-backup' && obj.schemaVersion === 2) {
    const env = obj as unknown as BackupEnvelope;
    const backupType: BackupType =
      env.backupType === 'master' || env.backupType === 'clean-template'
        ? env.backupType
        : 'workspace';
    const fileWorkspaceId = sanitizeText(env.workspaceId, 80);

    // Anti-overwrite cross-workspace security guard
    if (
      backupType === 'workspace' &&
      fileWorkspaceId &&
      options.activeWorkspaceId &&
      fileWorkspaceId !== options.activeWorkspaceId &&
      !options.allowCrossWorkspace
    ) {
      return {
        status: 'error',
        error: `নিরাপত্তা বাধা (Cross-Workspace Guard): এই ব্যাকআপটি অন্য একটি বিল্ডিং (${sanitizeText(env.workspaceName, 80) || fileWorkspaceId})-এর। অন্য মালিকের ডেটা ওভাররাইট করা বন্ধ রাখা হয়েছে।`,
      };
    }

    let serializedPayload: string;
    let payloadObj: unknown;

    if (env.encrypted) {
      if (!options.passphrase || !options.passphrase.trim()) {
        return {
          status: 'needs-passphrase',
          backupType,
          workspaceId: fileWorkspaceId,
          workspaceName: sanitizeText(env.workspaceName, 160),
          envelope: env,
        };
      }
      try {
        serializedPayload = await decryptBackupPayload(
          env.encryptedPayload as EncryptedBackupPayload,
          options.passphrase.trim()
        );
        payloadObj = stripForbiddenKeysDeep(JSON.parse(serializedPayload));
      } catch {
        return {
          status: 'error',
          error: 'পাসওয়ার্ড ভুল অথবা এনক্রিপ্টেড ফাইলটি ক্ষতিগ্রস্ত হয়েছে।',
        };
      }
    } else {
      payloadObj = env.payload;
      serializedPayload = JSON.stringify(payloadObj);
    }

    // Verify integrity checksum
    const checksumOk = await verifyChecksum(serializedPayload, env.checksum);
    if (!checksumOk) {
      return {
        status: 'error',
        error: 'চেকসাম মেলেনি (Integrity Check Failed)! ব্যাকআপ ফাইলটি পরিবর্তিত বা ক্ষতিগ্রস্ত হয়েছে।',
      };
    }

    if (backupType === 'master') {
      const mp = payloadObj as Record<string, unknown>;
      if (
        !mp ||
        !Array.isArray(mp.workspaces) ||
        !mp.databasesByWorkspace ||
        typeof mp.databasesByWorkspace !== 'object'
      ) {
        return { status: 'error', error: 'Master Backup কাঠামোটি অবৈধ।' };
      }
      const validatedDbs: Record<string, AppDatabase> = {};
      for (const [wsId, dbRaw] of Object.entries(
        mp.databasesByWorkspace as Record<string, unknown>
      )) {
        const cleanWsId = sanitizeText(wsId, 80);
        if (!cleanWsId || FORBIDDEN_KEYS.has(cleanWsId)) continue;
        const dbRes = validateDatabaseSchema(dbRaw, { workspaceId: cleanWsId });
        if (dbRes.valid) validatedDbs[cleanWsId] = dbRes.database;
      }
      if (Object.keys(validatedDbs).length === 0) {
        return { status: 'error', error: 'Master Backup-এ কোনো বৈধ ডাটাবেজ পাওয়া যায়নি।' };
      }
      return {
        status: 'ok',
        backupType: 'master',
        workspaceId: fileWorkspaceId,
        workspaceName: sanitizeText(env.workspaceName, 160),
        checksumVerified: true,
        masterPayload: {
          primaryWorkspaceId: PRIMARY_WORKSPACE_ID,
          workspaces: (mp.workspaces as BuildingWorkspace[]).map((w) => ({
            ...w,
            id: sanitizeText(w.id, 80),
            name: sanitizeText(w.name, 160),
            address: sanitizeText(w.address, 240),
            helpline: sanitizeText(w.helpline, 80),
            ownerName: sanitizeText(w.ownerName, 120),
            logoDataUrl: sanitizeLogoUrl(w.logoDataUrl) || undefined,
          })),
          databasesByWorkspace: validatedDbs,
        },
      };
    }

    const dbCheck = validateDatabaseSchema(payloadObj, options.fallbackSettings);
    if (!dbCheck.valid) {
      return { status: 'error', error: dbCheck.error };
    }
    return {
      status: 'ok',
      backupType,
      workspaceId: fileWorkspaceId,
      workspaceName: sanitizeText(env.workspaceName, 160),
      checksumVerified: true,
      database: dbCheck.database,
    };
  }

  // Case B: Legacy plain JSON backup (only accepted into matching workspace or with explicit allowance)
  const legacyCheck = validateDatabaseSchema(obj, options.fallbackSettings);
  if (!legacyCheck.valid) {
    return { status: 'error', error: legacyCheck.error };
  }
  const legacyWsId = legacyCheck.database.settings.workspaceId;
  if (
    legacyWsId &&
    options.activeWorkspaceId &&
    legacyWsId !== options.activeWorkspaceId &&
    !options.allowCrossWorkspace
  ) {
    return {
      status: 'error',
      error: 'নিরাপত্তা বাধা: এই পুরোনো ব্যাকআপ ফাইলটি অন্য ওয়ার্কস্পেসের সাথে যুক্ত।',
    };
  }
  return {
    status: 'ok',
    backupType: 'legacy',
    workspaceId: options.activeWorkspaceId,
    workspaceName: legacyCheck.database.settings.buildingName,
    checksumVerified: false,
    database: legacyCheck.database,
  };
}
