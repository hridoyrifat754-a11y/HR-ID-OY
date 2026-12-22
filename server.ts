import express, { Request, Response } from 'express';
import http from 'http';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = http.createServer(app);
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Ensure data directory exists
const DATA_DIR = path.resolve(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_FILE = path.join(DATA_DIR, 'database.json');
const SECURITY_FILE = path.join(DATA_DIR, 'security.json');

// Default initial database for Alam Khan Building (35 rooms)
const ROOM_FLOOR_MAP: Record<number, number> = {
  1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 34: 2, 35: 2,
  6: 3, 7: 3, 8: 3,
  9: 4, 10: 4, 11: 4, 12: 4, 13: 4, 14: 4, 15: 4, 16: 4,
  17: 5, 18: 5, 19: 5, 20: 5, 21: 5, 22: 5, 23: 5, 24: 5,
  25: 6, 26: 6, 27: 6, 28: 6, 29: 6, 30: 6, 31: 6, 32: 6,
  33: 7
};

function getFreshEmptyDatabase() {
  const rooms = [];
  for (let i = 1; i <= 35; i++) {
    const floor = ROOM_FLOOR_MAP[i] || 2;
    rooms.push({
      id: `room-${i}`,
      no: i,
      floor,
      name: '',
      phone: '',
      rent: 0,
      rate: 12,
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
      buildingName: 'আলম খান বিল্ডিং',
      buildingAddress: 'ঢাকা, বাংলাদেশ',
      landlordName: 'হৃদয়',
      landlordTitle: 'কর্তৃপক্ষ',
      landlordPhone: '01939022271 / 09638194963',
      defaultUnitRate: 12,
      useBengaliDigits: true,
    },
    lastUpdated: new Date().toISOString(),
  };
}

// Load security settings (preserves existing data/security.json without hardcoded PIN literals)
function hashPinScrypt(pin: string, existingSalt?: string): { salt: string; hash: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 64).toString('hex');
  return { salt, hash };
}

interface SharedAdminStored {
  id: string;
  label: string;
  note?: string;
  pinHash: string;
  pinSalt: string;
  status: 'pending' | 'approved' | 'suspended' | 'revoked';
  createdAt: string;
  updatedAt: string;
  approvedAt?: string | null;
  revokedAt?: string | null;
  lastLoginAt?: string | null;
}

interface TenantPinStored {
  roomId: string;
  roomNo: number;
  pinHash: string;
  pinSalt: string;
  status: 'active' | 'revoked';
  updatedAt: string;
}

// In-memory brute-force lockout tracker (5 failed attempts -> 15-minute lock)
const MAX_AUTH_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const authAttemptsMap = new Map<string, { count: number; lockedUntil: number }>();

function getClientAttemptKey(req: Request, scope: string, id = ''): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.socket?.remoteAddress || 'local';
  return `${scope}:${ip}:${id}`;
}

function checkRateLimit(key: string): { allowed: boolean; retryAfterSec?: number } {
  const entry = authAttemptsMap.get(key);
  if (!entry) return { allowed: true };
  if (entry.lockedUntil && entry.lockedUntil > Date.now()) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.lockedUntil - Date.now()) / 1000) };
  }
  if (entry.lockedUntil && entry.lockedUntil <= Date.now()) {
    authAttemptsMap.delete(key);
  }
  return { allowed: true };
}

function recordAuthFailure(key: string): { locked: boolean; remaining: number } {
  const cur = authAttemptsMap.get(key) || { count: 0, lockedUntil: 0 };
  const nextCount = cur.count + 1;
  if (nextCount >= MAX_AUTH_ATTEMPTS) {
    authAttemptsMap.set(key, { count: nextCount, lockedUntil: Date.now() + LOCK_DURATION_MS });
    return { locked: true, remaining: 0 };
  }
  authAttemptsMap.set(key, { count: nextCount, lockedUntil: 0 });
  return { locked: false, remaining: Math.max(0, MAX_AUTH_ATTEMPTS - nextCount) };
}

function resetAuthFailure(key: string) {
  authAttemptsMap.delete(key);
}

function saveSecuritySettings(data: any) {
  fs.writeFileSync(SECURITY_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

function getSecuritySettings() {
  if (fs.existsSync(SECURITY_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(SECURITY_FILE, 'utf-8'));
      let changed = false;
      if (!data.sessionSecret) {
        data.sessionSecret = crypto.randomBytes(32).toString('hex');
        changed = true;
      }
      if (!data.role || String(data.role).includes('পরিচালক')) {
        data.role = 'কর্তৃপক্ষ';
        changed = true;
      }
      if (!data.sharedAdmins || typeof data.sharedAdmins !== 'object') {
        data.sharedAdmins = {};
        changed = true;
      }
      if (!data.tenantPins || typeof data.tenantPins !== 'object') {
        data.tenantPins = {};
        changed = true;
      }
      if (changed) {
        saveSecuritySettings(data);
      }
      return data;
    } catch (e) {
      console.error('Error reading security file:', e);
    }
  }
  const defaultSecurity = {
    ownerName: 'হৃদয়',
    role: 'কর্তৃপক্ষ',
    sessionSecret: crypto.randomBytes(32).toString('hex'),
    sharedAdmins: {},
    tenantPins: {},
    lastPinChange: new Date().toISOString(),
  };
  saveSecuritySettings(defaultSecurity);
  return defaultSecurity;
}

// Load or initialize database
function getDatabase() {
  if (fs.existsSync(DB_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
      // Ensure building name is Alam Khan Building and director Hridoy
      if (data && data.settings) {
        if (!data.settings.buildingName || data.settings.buildingName.includes('৩৫ রুম বাড়ি')) {
          data.settings.buildingName = 'আলম খান বিল্ডিং';
        }
        if (!data.settings.landlordName) {
          data.settings.landlordName = 'হৃদয়';
        }
        if (!data.settings.landlordTitle || String(data.settings.landlordTitle).includes('পরিচালক')) {
          data.settings.landlordTitle = 'কর্তৃপক্ষ';
        }
        if (!data.settings.landlordPhone || data.settings.landlordPhone === '০১৭১১-০০০০০০') {
          data.settings.landlordPhone = '01939022271 / 09638194963';
        }
      }
      const existingRooms = Array.isArray(data.rooms) ? data.rooms : [];
      const roomMap = new Map<number, any>();
      for (const r of existingRooms) {
        if (r && r.no) {
          roomMap.set(Number(r.no), {
            ...r,
            floor: Number(r.floor) || ROOM_FLOOR_MAP[Number(r.no)] || 2,
          });
        }
      }
      const fullRooms: any[] = [];
      for (let i = 1; i <= 35; i++) {
        fullRooms.push(
          roomMap.get(i) || {
            id: `room-${i}`,
            no: i,
            floor: ROOM_FLOOR_MAP[i] || 2,
            name: '',
            phone: '',
            rent: 0,
            rate: 12,
            isOccupied: false,
            notes: '',
          }
        );
      }
      data.rooms = fullRooms;

      if (!Array.isArray(data.loginApprovals)) {
        data.loginApprovals = [];
      }
      if (!Array.isArray(data.payments)) {
        data.payments = [];
      }
      if (!Array.isArray(data.complaints)) {
        data.complaints = [];
      }
      return data;
    } catch (e) {
      console.error('Error reading database file:', e);
    }
  }
  const freshDb = getFreshEmptyDatabase();
  fs.writeFileSync(DB_FILE, JSON.stringify(freshDb, null, 2), 'utf-8');
  return freshDb;
}

// --- Real-Time SSE Broadcast Hub ---
const sseClients = new Set<Response>();

function broadcastRealtimeEvent(eventName: string, data: any) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function saveDatabase(data: any) {
  const payload = {
    ...data,
    lastUpdated: new Date().toISOString(),
  };
  fs.writeFileSync(DB_FILE, JSON.stringify(payload, null, 2), 'utf-8');
  return payload;
}

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, mode: isProduction ? 'production' : 'development' });
});

// --- Admin PIN, HMAC Token & Tenant Token Helpers ---
function hasConfiguredServerPin(security: any): boolean {
  if (process.env.ADMIN_PIN && process.env.ADMIN_PIN.trim()) return true;
  if (security?.adminPinHash && security?.adminPinSalt) return true;
  if (security?.adminPin && String(security.adminPin).trim()) return true;
  return false;
}

function verifyServerAdminPin(providedPin: string, security: any): boolean {
  const clean = String(providedPin || '').trim();
  if (!clean) return false;
  if (process.env.ADMIN_PIN && process.env.ADMIN_PIN.trim()) {
    return timingSafeCompare(clean, process.env.ADMIN_PIN.trim());
  }
  if (security?.adminPinHash && security?.adminPinSalt) {
    const computed = hashPinScrypt(clean, String(security.adminPinSalt)).hash;
    return timingSafeCompare(computed, String(security.adminPinHash));
  }
  if (security?.adminPin && String(security.adminPin).trim()) {
    return timingSafeCompare(clean, String(security.adminPin).trim());
  }
  return false;
}

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a), 'utf-8');
  const bufB = Buffer.from(String(b), 'utf-8');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function signAdminToken(): string {
  const security = getSecuritySettings();
  const exp = Date.now() + 90 * 24 * 60 * 60 * 1000; // 90 days
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', String(security.sessionSecret))
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(rawToken?: string): boolean {
  const raw = String(rawToken || '').trim();
  if (!raw || !raw.includes('.')) return false;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return false;
  try {
    const security = getSecuritySettings();
    const expected = crypto
      .createHmac('sha256', String(security.sessionSecret))
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return false;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    return Boolean(parsed && parsed.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now());
  } catch {
    return false;
  }
}

function signSharedAdminToken(viewerId: string): string {
  const security = getSecuritySettings();
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000; // 7 days
  const payload = Buffer.from(JSON.stringify({ role: 'shared_admin', viewerId, exp })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', String(security.sessionSecret))
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySharedAdminToken(req: Request): SharedAdminStored | null {
  const raw = String(req.headers['x-shared-admin-token'] || '').trim();
  if (!raw || !raw.includes('.')) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  try {
    const security = getSecuritySettings();
    const expected = crypto
      .createHmac('sha256', String(security.sessionSecret))
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    if (!parsed || parsed.role !== 'shared_admin' || !parsed.viewerId || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    const rec = security.sharedAdmins?.[String(parsed.viewerId)] as SharedAdminStored | undefined;
    if (!rec || rec.status !== 'approved') {
      return null;
    }
    return rec;
  } catch {
    return null;
  }
}

function signTenantToken(roomNo: number, authType: 'approval' | 'pin' = 'approval'): string {
  const security = getSecuritySettings();
  const exp = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ role: 'tenant', roomNo, authType, exp })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', String(security.sessionSecret))
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyTenantToken(req: Request): number | null {
  const raw = String(req.headers['x-tenant-token'] || '').trim();
  if (!raw || !raw.includes('.')) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  try {
    const security = getSecuritySettings();
    const expected = crypto
      .createHmac('sha256', String(security.sessionSecret))
      .update(payload)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    if (!parsed || typeof parsed.roomNo !== 'number' || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    if (parsed.authType === 'pin') {
      const pinRec = security.tenantPins?.[String(parsed.roomNo)] as TenantPinStored | undefined;
      if (!pinRec || pinRec.status !== 'active') {
        return null;
      }
      return parsed.roomNo;
    }
    const db = getDatabase();
    const approval = (db.loginApprovals || []).find((a: any) => Number(a.roomNo) === parsed.roomNo);
    if (!approval || approval.status !== 'approved') {
      return null;
    }
    return parsed.roomNo;
  } catch {
    return null;
  }
}

function sanitizeSharedAdminForApi(rec: SharedAdminStored) {
  return {
    id: rec.id,
    label: rec.label,
    note: rec.note || '',
    status: rec.status,
    hasPin: Boolean(rec.pinHash && rec.pinSalt),
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    approvedAt: rec.approvedAt || null,
    revokedAt: rec.revokedAt || null,
    lastLoginAt: rec.lastLoginAt || null,
  };
}

function sanitizeTenantPinForApi(rec: TenantPinStored) {
  return {
    roomId: rec.roomId || `room-${rec.roomNo}`,
    roomNo: Number(rec.roomNo),
    status: rec.status,
    hasPin: Boolean(rec.pinHash && rec.pinSalt),
    updatedAt: rec.updatedAt,
  };
}

// Helper to check if request is authenticated as Authority Hridoy via PIN or signed adminToken
async function isOwnerRequestAsync(req: Request, bodyPin?: string): Promise<boolean> {
  const tokenHeader = String(req.headers['x-admin-token'] || '').trim();
  if (tokenHeader && verifyAdminToken(tokenHeader)) {
    return true;
  }

  const authHeader = req.headers['authorization'];
  let bearerValue = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    bearerValue = authHeader.slice(7).trim();
  }
  if (bearerValue && verifyAdminToken(bearerValue)) {
    return true;
  }

  const pinHeader = req.headers['x-admin-pin'] as string;
  const providedPin = String(pinHeader || bearerValue || bodyPin || '').trim();
  const security = getSecuritySettings();
  return verifyServerAdminPin(providedPin, security);
}

function sanitizeDatabaseForGuest(db: any) {
  const defaultRate = db?.settings?.defaultUnitRate ?? 12;
  return {
    rooms: (db.rooms || []).map((r: any) => ({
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
      buildingName: db?.settings?.buildingName || 'আলম খান বিল্ডিং',
      buildingAddress: db?.settings?.buildingAddress || 'ঢাকা, বাংলাদেশ',
      landlordName: db?.settings?.landlordName || 'হৃদয়',
      landlordTitle:
        db?.settings?.landlordTitle && !String(db.settings.landlordTitle).includes('পরিচালক')
          ? db.settings.landlordTitle
          : 'কর্তৃপক্ষ',
      landlordPhone: db?.settings?.landlordPhone || '01939022271 / 09638194963',
      defaultUnitRate: defaultRate,
      useBengaliDigits: Boolean(db?.settings?.useBengaliDigits ?? true),
    },
    lastUpdated: db.lastUpdated,
  };
}

function sanitizeDatabaseForTenant(db: any, roomNo: number) {
  return {
    rooms: (db.rooms || []).filter((r: any) => Number(r.no) === roomNo),
    shared: (db.shared || []).filter(
      (s: any) => Array.isArray(s.rooms) && s.rooms.map(Number).includes(roomNo)
    ),
    bills: (db.bills || []).filter((b: any) => Number(b.roomNo) === roomNo),
    payments: (db.payments || []).filter((p: any) => Number(p.roomNo) === roomNo),
    loginApprovals: (db.loginApprovals || []).filter((a: any) => Number(a.roomNo) === roomNo),
    complaints: (db.complaints || []).filter((c: any) => Number(c.roomNo) === roomNo),
    settings: db.settings,
    lastUpdated: db.lastUpdated,
  };
}

function sanitizeDatabaseForSharedAdmin(db: any) {
  return {
    rooms: db.rooms || [],
    shared: db.shared || [],
    bills: db.bills || [],
    payments: db.payments || [],
    loginApprovals: db.loginApprovals || [],
    complaints: db.complaints || [],
    settings: db.settings,
    lastUpdated: db.lastUpdated,
  };
}

// --- API Endpoints ---

// 0. Real-Time SSE Subscription (Emits lightweight sync signal only - NO PII over unauthenticated SSE!)
app.get('/api/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  sseClients.add(res);
  const db = getDatabase();
  res.write(`event: connected\ndata: ${JSON.stringify({ lastUpdated: db.lastUpdated || new Date().toISOString() })}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// 1. Get Live Database (strictly scoped by role: Full for Main Admin, Read-only Full for Approved Shared Admin, Own-Room for Tenant, Non-PII for Guest)
app.get('/api/database', async (req: Request, res: Response) => {
  const db = getDatabase();
  const isOwner = await isOwnerRequestAsync(req);
  if (isOwner) {
    return res.json({
      database: db,
      isOwner: true,
      readOnly: false,
      accessScope: 'admin',
      lastUpdated: db.lastUpdated || new Date().toISOString(),
      ownerName: 'হৃদয়',
      role: 'কর্তৃপক্ষ',
    });
  }

  const sharedViewer = verifySharedAdminToken(req);
  if (sharedViewer) {
    return res.json({
      database: sanitizeDatabaseForSharedAdmin(db),
      isOwner: false,
      readOnly: true,
      accessScope: 'shared_admin',
      viewerId: sharedViewer.id,
      viewerLabel: sharedViewer.label,
      lastUpdated: db.lastUpdated || new Date().toISOString(),
      ownerName: 'হৃদয়',
      role: 'কর্তৃপক্ষ',
    });
  }

  const tenantRoomNo = verifyTenantToken(req);
  if (tenantRoomNo) {
    return res.json({
      database: sanitizeDatabaseForTenant(db, tenantRoomNo),
      isOwner: false,
      readOnly: true,
      accessScope: 'tenant',
      roomNo: tenantRoomNo,
      lastUpdated: db.lastUpdated || new Date().toISOString(),
      ownerName: 'হৃদয়',
      role: 'কর্তৃপক্ষ',
    });
  }

  return res.json({
    database: sanitizeDatabaseForGuest(db),
    isOwner: false,
    readOnly: true,
    accessScope: 'guest',
    lastUpdated: db.lastUpdated || new Date().toISOString(),
    ownerName: 'হৃদয়',
    role: 'কর্তৃপক্ষ',
  });
});

// 2. Save / Update Database (Permanent persistence ONLY for Authenticated Main Admin Hridoy)
app.post('/api/database', async (req: Request, res: Response) => {
  const { database, adminPin, allowFullRoomUpdate } = req.body;
  const isAuthorizedAdmin = await isOwnerRequestAsync(req, adminPin);

  if (!isAuthorizedAdmin) {
    const isReadOnlyRole = Boolean(verifySharedAdminToken(req) || verifyTenantToken(req));
    return res.status(isReadOnlyRole ? 403 : 401).json({
      success: false,
      error: isReadOnlyRole
        ? 'আপনার অ্যাকাউন্টটি শুধু দর্শন (Read-Only) মোডে আছে। কোনো তথ্য পরিবর্তন করার অনুমতি নেই।'
        : 'ডাটাবেজ সংরক্ষণ করার জন্য বৈধ এডমিন অনুমোদন প্রয়োজন।',
    });
  }

  if (!database || !Array.isArray(database.rooms)) {
    return res.status(400).json({
      success: false,
      error: 'অপ্রত্যাশিত বা ভুল ডেটা ফরম্যাট।',
    });
  }

  // When Admin explicitly updates/edits/vacates rooms, allow updating ALL room fields (even clearing name/phone/rent).
  // Otherwise protect existing populated room names against accidental blank device payloads.
  const currentDb = getDatabase();
  const canExplicitlyClearOrEditRooms = Boolean(allowFullRoomUpdate && isAuthorizedAdmin);

  const mergedRooms = database.rooms.map((incomingRoom: any) => {
    const existing = currentDb.rooms?.find((r: any) => Number(r.no) === Number(incomingRoom.no));
    if (canExplicitlyClearOrEditRooms) {
      return {
        ...(existing || {}),
        ...incomingRoom,
        no: Number(incomingRoom.no),
        floor: Number(incomingRoom.floor) || existing?.floor || ROOM_FLOOR_MAP[Number(incomingRoom.no)] || 2,
        name: incomingRoom.name !== undefined ? String(incomingRoom.name) : '',
        phone: incomingRoom.phone !== undefined ? String(incomingRoom.phone) : '',
        rent: Number(incomingRoom.rent) || 0,
        rate: incomingRoom.rate !== undefined ? Number(incomingRoom.rate) : (existing?.rate ?? 12),
        isOccupied: Boolean(incomingRoom.isOccupied),
        notes: incomingRoom.notes !== undefined ? String(incomingRoom.notes) : '',
      };
    }

    // If incoming has a name, use incoming
    if (incomingRoom.name && incomingRoom.name.trim() !== '') {
      return {
        ...incomingRoom,
        floor: Number(incomingRoom.floor) || existing?.floor || ROOM_FLOOR_MAP[Number(incomingRoom.no)] || 2,
      };
    }
    // If incoming has empty name but existing on server had a name, preserve existing tenant info
    if (existing && existing.name && existing.name.trim() !== '') {
      return {
        ...incomingRoom,
        name: existing.name,
        phone: incomingRoom.phone || existing.phone,
        rent: incomingRoom.rent || existing.rent,
        floor: Number(incomingRoom.floor) || existing.floor || ROOM_FLOOR_MAP[Number(incomingRoom.no)] || 2,
        isOccupied: existing.isOccupied,
      };
    }
    return incomingRoom;
  });

  // Merge loginApprovals safely keeping latest updatedAt per roomNo
  const approvalMap = new Map<number, any>();
  for (const a of currentDb.loginApprovals || []) {
    if (a && a.roomNo) approvalMap.set(Number(a.roomNo), a);
  }
  for (const a of database.loginApprovals || []) {
    if (a && a.roomNo) {
      const existing = approvalMap.get(Number(a.roomNo));
      if (!existing || (a.updatedAt && (!existing.updatedAt || a.updatedAt >= existing.updatedAt))) {
        approvalMap.set(Number(a.roomNo), a);
      }
    }
  }

  // Merge complaints safely keeping latest updatedAt per id
  const complaintMap = new Map<string, any>();
  for (const c of currentDb.complaints || []) {
    if (c && c.id) complaintMap.set(c.id, c);
  }
  for (const c of database.complaints || []) {
    if (c && c.id) {
      const existing = complaintMap.get(c.id);
      if (!existing || (c.updatedAt && (!existing.updatedAt || c.updatedAt >= existing.updatedAt))) {
        complaintMap.set(c.id, c);
      }
    }
  }

  const saved = saveDatabase({
    ...database,
    rooms: mergedRooms,
    loginApprovals: Array.from(approvalMap.values()).sort((a, b) => a.roomNo - b.roomNo),
    complaints: Array.from(complaintMap.values()).sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    ),
    settings: {
      buildingName: 'আলম খান বিল্ডিং',
      buildingAddress: 'ঢাকা, বাংলাদেশ',
      landlordName: 'হৃদয়',
      landlordTitle: 'কর্তৃপক্ষ',
      landlordPhone: '01939022271 / 09638194963',
      defaultUnitRate: 12,
      useBengaliDigits: true,
      ...(database.settings || {}),
    },
  });

  // Broadcast lightweight sync signal (clients fetch role-authorized data via /api/database)
  broadcastRealtimeEvent('database_updated', {
    lastUpdated: saved.lastUpdated,
  });

  res.json({
    success: true,
    message: 'আলম খান বিল্ডিং-এর সকল তথ্য অনলাইনে সফলভাবে সংরক্ষিত হয়েছে!',
    lastUpdated: saved.lastUpdated,
  });
});

// 3. Admin Login & PIN Verification
app.post('/api/auth/verify-pin', (req: Request, res: Response) => {
  const { pin } = req.body;
  const security = getSecuritySettings();
  const isValid = verifyServerAdminPin(String(pin || '').trim(), security);
  res.json({
    valid: isValid,
    isOwner: isValid,
    needsPinSetup: !hasConfiguredServerPin(security),
    ownerName: security.ownerName || 'হৃদয়',
    role: security.role || 'কর্তৃপক্ষ',
  });
});

app.post('/api/auth/admin-login', (req: Request, res: Response) => {
  const { pin } = req.body;
  const security = getSecuritySettings();
  if (!hasConfiguredServerPin(security)) {
    return res.status(409).json({
      success: false,
      needsPinSetup: true,
      error: 'প্রথমবার এডমিন পিন সেট করা প্রয়োজন।',
    });
  }
  const cleanPin = String(pin || '').trim();
  if (verifyServerAdminPin(cleanPin, security)) {
    return res.json({
      success: true,
      role: 'admin',
      name: security.ownerName || 'হৃদয়',
      title: security.role || 'কর্তৃপক্ষ',
      adminToken: signAdminToken(),
    });
  }
  return res.status(401).json({
    success: false,
    error: 'ভুল পিন কোড! শুধুমাত্র কর্তৃপক্ষ হৃদয় সঠিক পিন দিয়ে এডমিন লগইন করতে পারবেন।',
  });
});

app.post('/api/auth/setup-pin', (req: Request, res: Response) => {
  const { newPin } = req.body;
  const security = getSecuritySettings();
  if (hasConfiguredServerPin(security)) {
    return res.status(409).json({
      success: false,
      error: 'এডমিন পিন ইতোমধ্যে সেট করা আছে।',
    });
  }
  const cleanNew = String(newPin || '').trim();
  if (cleanNew.length < 4) {
    return res.status(400).json({
      success: false,
      error: 'পিন কমপক্ষে ৪ সংখ্যার হতে হবে!',
    });
  }
  const { salt, hash } = hashPinScrypt(cleanNew);
  security.adminPinHash = hash;
  security.adminPinSalt = salt;
  security.lastPinChange = new Date().toISOString();
  saveSecuritySettings(security);
  return res.json({
    success: true,
    role: 'admin',
    name: security.ownerName || 'হৃদয়',
    title: security.role || 'কর্তৃপক্ষ',
    adminToken: signAdminToken(),
  });
});

// --- 3b. Shared Admin (Read-Only Viewer) PIN Auth & Main Admin Management ---
app.post('/api/auth/shared-admin-login', (req: Request, res: Response) => {
  const cleanPin = normalizeDigits(req.body?.pin || '');
  const labelOrId = String(req.body?.labelOrId || '').trim().toLowerCase();
  if (cleanPin.length < 4) {
    return res.status(400).json({
      success: false,
      error: 'অনুগ্রহ করে কমপক্ষে ৪ সংখ্যার ভিউয়ার পিন দিন।',
    });
  }

  const rlKey = getClientAttemptKey(req, 'shared_admin');
  const rl = checkRateLimit(rlKey);
  if (!rl.allowed) {
    return res.status(429).json({
      success: false,
      error: `অনেকবার ভুল পিন দেওয়া হয়েছে। অনুগ্রহ করে ${Math.ceil((rl.retryAfterSec || 60) / 60)} মিনিট পর আবার চেষ্টা করুন।`,
    });
  }

  const security = getSecuritySettings();
  const entries = Object.values(security.sharedAdmins || {}) as SharedAdminStored[];
  const candidates = labelOrId
    ? entries.filter(
        (v) => v.id.toLowerCase() === labelOrId || v.label.toLowerCase() === labelOrId
      )
    : entries;

  let matched: SharedAdminStored | null = null;
  for (const viewer of candidates) {
    if (!viewer.pinSalt || !viewer.pinHash) continue;
    const computed = hashPinScrypt(cleanPin, viewer.pinSalt).hash;
    if (timingSafeCompare(computed, viewer.pinHash)) {
      matched = viewer;
      break;
    }
  }

  if (!matched) {
    const fail = recordAuthFailure(rlKey);
    return res.status(401).json({
      success: false,
      error: fail.locked
        ? 'অনেকবার ভুল পিন দেওয়া হয়েছে। ১৫ মিনিটের জন্য লগইন লক করা হয়েছে।'
        : 'ভুল ভিউয়ার পিন! সঠিক পিন দিয়ে আবার চেষ্টা করুন।',
    });
  }

  if (matched.status !== 'approved') {
    const statusMsg =
      matched.status === 'pending'
        ? 'আপনার শেয়ার অ্যাডমিন অ্যাকাউন্টটি এখনও মূল এডমিনের অনুমোদনের অপেক্ষায় আছে।'
        : matched.status === 'suspended'
        ? 'আপনার শেয়ার অ্যাডমিন অ্যাকাউন্টটি সাময়িকভাবে স্থগিত করা হয়েছে।'
        : 'আপনার শেয়ার অ্যাডমিন প্রবেশাধিকার বাতিল করা হয়েছে।';
    return res.status(403).json({
      success: false,
      status: matched.status,
      error: statusMsg,
    });
  }

  resetAuthFailure(rlKey);
  matched.lastLoginAt = new Date().toISOString();
  security.sharedAdmins[matched.id] = matched;
  saveSecuritySettings(security);

  return res.json({
    success: true,
    role: 'shared_admin',
    readOnly: true,
    sharedAdminToken: signSharedAdminToken(matched.id),
    viewer: sanitizeSharedAdminForApi(matched),
  });
});

app.get('/api/shared-admins', async (req: Request, res: Response) => {
  if (!(await isOwnerRequestAsync(req))) {
    return res.status(401).json({
      success: false,
      error: 'শুধুমাত্র মূল এডমিন এই তালিকা দেখতে পারবেন।',
    });
  }
  const security = getSecuritySettings();
  const list = (Object.values(security.sharedAdmins || {}) as SharedAdminStored[])
    .map(sanitizeSharedAdminForApi)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return res.json({ success: true, sharedAdmins: list });
});

app.post('/api/shared-admins', async (req: Request, res: Response) => {
  if (!(await isOwnerRequestAsync(req))) {
    return res.status(401).json({
      success: false,
      error: 'শুধুমাত্র মূল এডমিন শেয়ার অ্যাডমিন তৈরি করতে পারবেন।',
    });
  }
  const label = String(req.body?.label || '').trim().slice(0, 80);
  const note = String(req.body?.note || '').trim().slice(0, 200);
  const cleanPin = normalizeDigits(req.body?.pin || '');
  const autoApprove = Boolean(req.body?.autoApprove);

  if (!label) {
    return res.status(400).json({ success: false, error: 'ভিউয়ারের নাম লিখুন।' });
  }
  if (cleanPin.length < 4 || cleanPin.length > 10) {
    return res.status(400).json({
      success: false,
      error: 'ভিউয়ার পিন ৪ থেকে ১০ সংখ্যার হতে হবে।',
    });
  }

  const security = getSecuritySettings();
  if (verifyServerAdminPin(cleanPin, security)) {
    return res.status(409).json({
      success: false,
      error: 'ভিউয়ার পিন মূল এডমিন পিনের সাথে মিলতে পারবে না। ভিন্ন পিন দিন।',
    });
  }
  const existing = Object.values(security.sharedAdmins || {}) as SharedAdminStored[];
  for (const v of existing) {
    if (v.pinSalt && v.pinHash && timingSafeCompare(hashPinScrypt(cleanPin, v.pinSalt).hash, v.pinHash)) {
      return res.status(409).json({
        success: false,
        error: 'এই পিনটি ইতোমধ্যে অন্য একজন শেয়ার অ্যাডমিনের জন্য ব্যবহৃত হচ্ছে। ভিন্ন পিন দিন।',
      });
    }
  }

  const id = `viewer-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const { salt, hash } = hashPinScrypt(cleanPin);
  const rec: SharedAdminStored = {
    id,
    label,
    note,
    pinHash: hash,
    pinSalt: salt,
    status: autoApprove ? 'approved' : 'pending',
    createdAt: nowIso,
    updatedAt: nowIso,
    approvedAt: autoApprove ? nowIso : null,
    revokedAt: null,
    lastLoginAt: null,
  };
  security.sharedAdmins[id] = rec;
  saveSecuritySettings(security);
  return res.json({ success: true, viewer: sanitizeSharedAdminForApi(rec) });
});

app.patch('/api/shared-admins/:id', async (req: Request, res: Response) => {
  if (!(await isOwnerRequestAsync(req))) {
    return res.status(401).json({
      success: false,
      error: 'শুধুমাত্র মূল এডমিন অনুমতি পরিবর্তন করতে পারবেন।',
    });
  }
  const id = String(req.params.id || '').trim();
  const security = getSecuritySettings();
  const rec = security.sharedAdmins?.[id] as SharedAdminStored | undefined;
  if (!rec) {
    return res.status(404).json({ success: false, error: 'শেয়ার অ্যাডমিন খুঁজে পাওয়া যায়নি।' });
  }

  const nowIso = new Date().toISOString();
  if (typeof req.body?.label === 'string' && req.body.label.trim()) {
    rec.label = req.body.label.trim().slice(0, 80);
  }
  if (typeof req.body?.note === 'string') {
    rec.note = req.body.note.trim().slice(0, 200);
  }
  if (req.body?.status && ['pending', 'approved', 'suspended', 'revoked'].includes(req.body.status)) {
    rec.status = req.body.status;
    if (req.body.status === 'approved') rec.approvedAt = nowIso;
    if (req.body.status === 'revoked') rec.revokedAt = nowIso;
  }
  if (req.body?.newPin !== undefined && String(req.body.newPin).trim() !== '') {
    const cleanPin = normalizeDigits(req.body.newPin);
    if (cleanPin.length < 4 || cleanPin.length > 10) {
      return res.status(400).json({
        success: false,
        error: 'নতুন পিন ৪ থেকে ১০ সংখ্যার হতে হবে।',
      });
    }
    if (verifyServerAdminPin(cleanPin, security)) {
      return res.status(409).json({
        success: false,
        error: 'ভিউয়ার পিন মূল এডমিন পিনের সাথে মিলতে পারবে না।',
      });
    }
    const others = Object.values(security.sharedAdmins || {}) as SharedAdminStored[];
    for (const v of others) {
      if (v.id === id) continue;
      if (v.pinSalt && v.pinHash && timingSafeCompare(hashPinScrypt(cleanPin, v.pinSalt).hash, v.pinHash)) {
        return res.status(409).json({
          success: false,
          error: 'এই পিনটি অন্য একজন শেয়ার অ্যাডমিনের জন্য ব্যবহৃত হচ্ছে।',
        });
      }
    }
    const { salt, hash } = hashPinScrypt(cleanPin);
    rec.pinSalt = salt;
    rec.pinHash = hash;
  }

  rec.updatedAt = nowIso;
  security.sharedAdmins[id] = rec;
  saveSecuritySettings(security);
  return res.json({ success: true, viewer: sanitizeSharedAdminForApi(rec) });
});

// --- 3c. Tenant Room Number + Unique Room PIN Auth & Main Admin Management ---
app.post('/api/auth/tenant-pin-login', (req: Request, res: Response) => {
  const roomNo = parseInt(String(req.body?.roomNo || ''), 10);
  const cleanPin = normalizeDigits(req.body?.pin || '');
  if (isNaN(roomNo) || roomNo < 1 || roomNo > 35) {
    return res.status(400).json({
      success: false,
      error: 'অনুগ্রহ করে ১ থেকে ৩৫ এর মধ্যে সঠিক রুম নম্বর নির্বাচন করুন।',
    });
  }
  if (cleanPin.length < 4) {
    return res.status(400).json({
      success: false,
      error: 'অনুগ্রহ করে কমপক্ষে ৪ সংখ্যার রুম পিন দিন।',
    });
  }

  const rlKey = getClientAttemptKey(req, 'tenant_pin', String(roomNo));
  const rl = checkRateLimit(rlKey);
  if (!rl.allowed) {
    return res.status(429).json({
      success: false,
      error: `এই রুমে অনেকবার ভুল পিন দেওয়া হয়েছে। ${Math.ceil((rl.retryAfterSec || 60) / 60)} মিনিট পর আবার চেষ্টা করুন।`,
    });
  }

  const security = getSecuritySettings();
  const pinRec = security.tenantPins?.[String(roomNo)] as TenantPinStored | undefined;
  if (!pinRec || !pinRec.pinHash || !pinRec.pinSalt) {
    return res.status(404).json({
      success: false,
      error: `রুম ${roomNo}-এর জন্য এখনো কোনো লগইন পিন সেট করা হয়নি। মূল এডমিন (হৃদয়)-এর সাথে যোগাযোগ করুন।`,
    });
  }
  if (pinRec.status !== 'active') {
    return res.status(403).json({
      success: false,
      error: `রুম ${roomNo}-এর লগইন পিন বাতিল (Revoked) করা হয়েছে। নতুন পিনের জন্য এডমিনের সাথে যোগাযোগ করুন।`,
    });
  }

  const computed = hashPinScrypt(cleanPin, pinRec.pinSalt).hash;
  if (!timingSafeCompare(computed, pinRec.pinHash)) {
    const fail = recordAuthFailure(rlKey);
    return res.status(401).json({
      success: false,
      error: fail.locked
        ? `রুম ${roomNo}-এ অনেকবার ভুল পিন দেওয়া হয়েছে। ১৫ মিনিটের জন্য লগইন লক করা হয়েছে।`
        : 'ভুল রুম পিন! সঠিক পিন দিয়ে আবার চেষ্টা করুন।',
    });
  }

  resetAuthFailure(rlKey);
  const db = getDatabase();
  const room = db.rooms.find((r: any) => Number(r.no) === roomNo) || {
    id: `room-${roomNo}`,
    no: roomNo,
    floor: ROOM_FLOOR_MAP[roomNo] || 2,
    name: `রুম ${roomNo}-এর ভাড়াটিয়া`,
    phone: '',
    rent: 0,
    rate: 12,
    isOccupied: false,
  };

  return res.json({
    success: true,
    role: 'tenant',
    readOnly: true,
    tenantToken: signTenantToken(roomNo, 'pin'),
    user: {
      roomNo: room.no,
      roomId: room.id,
      floor: room.floor,
      name: room.name || `রুম ${room.no}-এর ভাড়াটিয়া`,
      phone: room.phone || '',
      rent: room.rent || 0,
      isOccupied: Boolean(room.isOccupied),
    },
  });
});

app.get('/api/tenant-pins', async (req: Request, res: Response) => {
  if (!(await isOwnerRequestAsync(req))) {
    return res.status(401).json({
      success: false,
      error: 'শুধুমাত্র মূল এডমিন রুম পিনের অবস্থা দেখতে পারবেন।',
    });
  }
  const security = getSecuritySettings();
  const list = (Object.values(security.tenantPins || {}) as TenantPinStored[])
    .map(sanitizeTenantPinForApi)
    .sort((a, b) => a.roomNo - b.roomNo);
  return res.json({ success: true, tenantPins: list });
});

app.post('/api/tenant-pins/:roomNo', async (req: Request, res: Response) => {
  if (!(await isOwnerRequestAsync(req))) {
    return res.status(401).json({
      success: false,
      error: 'শুধুমাত্র মূল এডমিন ভাড়াটিয়ার রুম পিন সেট করতে পারবেন।',
    });
  }
  const roomNo = parseInt(String(req.params.roomNo || ''), 10);
  const cleanPin = normalizeDigits(req.body?.pin || '');
  if (isNaN(roomNo) || roomNo < 1 || roomNo > 35) {
    return res.status(400).json({ success: false, error: 'সঠিক রুম নম্বর দিন (১-৩৫)।' });
  }
  if (cleanPin.length < 4 || cleanPin.length > 10) {
    return res.status(400).json({ success: false, error: 'রুম পিন ৪ থেকে ১০ সংখ্যার হতে হবে।' });
  }

  const security = getSecuritySettings();
  const { salt, hash } = hashPinScrypt(cleanPin);
  const rec: TenantPinStored = {
    roomId: `room-${roomNo}`,
    roomNo,
    pinHash: hash,
    pinSalt: salt,
    status: 'active',
    updatedAt: new Date().toISOString(),
  };
  security.tenantPins[String(roomNo)] = rec;
  saveSecuritySettings(security);
  // Clear lockouts for this room across tracked keys
  for (const key of Array.from(authAttemptsMap.keys())) {
    if (key.startsWith('tenant_pin:') && key.endsWith(`:${roomNo}`)) {
      authAttemptsMap.delete(key);
    }
  }
  return res.json({ success: true, tenantPin: sanitizeTenantPinForApi(rec) });
});

app.post('/api/tenant-pins/:roomNo/revoke', async (req: Request, res: Response) => {
  if (!(await isOwnerRequestAsync(req))) {
    return res.status(401).json({
      success: false,
      error: 'শুধুমাত্র মূল এডমিন রুম পিন বাতিল করতে পারবেন।',
    });
  }
  const roomNo = parseInt(String(req.params.roomNo || ''), 10);
  if (isNaN(roomNo) || roomNo < 1 || roomNo > 35) {
    return res.status(400).json({ success: false, error: 'সঠিক রুম নম্বর দিন (১-৩৫)।' });
  }
  const security = getSecuritySettings();
  const existing = security.tenantPins?.[String(roomNo)] as TenantPinStored | undefined;
  const rec: TenantPinStored = existing
    ? { ...existing, status: 'revoked', updatedAt: new Date().toISOString() }
    : {
        roomId: `room-${roomNo}`,
        roomNo,
        pinHash: '',
        pinSalt: '',
        status: 'revoked',
        updatedAt: new Date().toISOString(),
      };
  security.tenantPins[String(roomNo)] = rec;
  saveSecuritySettings(security);
  return res.json({ success: true, tenantPin: sanitizeTenantPinForApi(rec) });
});

// Helper to normalize digits (Bengali -> English)
function normalizeDigits(str: string): string {
  const map: Record<string, string> = {
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
  };
  return String(str || '').replace(/[০-৯]/g, (d) => map[d] || d).replace(/[^0-9]/g, '');
}

// 4. Tenant / User Login (Requires Admin Approval)
app.post('/api/auth/tenant-login', (req: Request, res: Response) => {
  const { roomNo, phone, tenantName } = req.body;
  const num = parseInt(roomNo, 10);
  if (isNaN(num) || num < 1 || num > 35) {
    return res.status(400).json({
      success: false,
      error: 'অনুগ্রহ করে ১ থেকে ৩৫ এর মধ্যে সঠিক রুম নম্বর দিন।',
    });
  }

  const db = getDatabase();
  const room = db.rooms.find((r: any) => Number(r.no) === num) || {
    id: `room-${num}`,
    no: num,
    floor: ROOM_FLOOR_MAP[num] || 2,
    name: '',
    phone: '',
    rent: 0,
    rate: 12,
    isOccupied: false,
  };

  // If phone is provided, check matching (if room has phone recorded)
  if (phone && room.phone && room.phone.trim()) {
    const cleanPhone = normalizeDigits(phone);
    const cleanRoomPhone = normalizeDigits(room.phone);
    if (cleanPhone && cleanRoomPhone && !cleanRoomPhone.includes(cleanPhone) && !cleanPhone.includes(cleanRoomPhone)) {
      return res.status(401).json({
        success: false,
        error: `রুম ${num}-এর জন্য প্রদত্ত মোবাইল নম্বরটি মিলছে না!`,
      });
    }
  }

  const approvals: any[] = Array.isArray(db.loginApprovals) ? db.loginApprovals : [];
  const existingIdx = approvals.findIndex((a: any) => Number(a.roomNo) === num);
  const existingApproval = existingIdx >= 0 ? approvals[existingIdx] : null;
  const resolvedName = (tenantName && String(tenantName).trim()) || room.name || `রুম ${room.no}-এর ভাড়াটিয়া`;
  const resolvedPhone = (phone && String(phone).trim()) || room.phone || '';

  if (existingApproval && existingApproval.status === 'approved') {
    return res.json({
      success: true,
      role: 'tenant',
      approvalStatus: 'approved',
      tenantToken: signTenantToken(room.no),
      user: {
        roomNo: room.no,
        roomId: room.id,
        floor: room.floor,
        name: resolvedName,
        phone: resolvedPhone,
        rent: room.rent,
        isOccupied: room.isOccupied,
      },
    });
  }

  if (existingApproval && existingApproval.status === 'rejected') {
    return res.status(403).json({
      success: false,
      rejected: true,
      approvalStatus: 'rejected',
      error: 'আপনার লগইন অনুরোধ এডমিন (হৃদয়) কর্তৃক অনুমোদিত হয়নি। অনুগ্রহ করে 01939022271 / 09638194963 নম্বরে যোগাযোগ করুন।',
    });
  }

  // Create or refresh pending request
  const nowIso = new Date().toISOString();
  const pendingEntry = {
    id: existingApproval?.id || `approval-room-${num}`,
    roomNo: num,
    tenantName: resolvedName,
    phone: resolvedPhone,
    status: 'pending',
    requestedAt: existingApproval?.requestedAt || nowIso,
    updatedAt: nowIso,
  };

  const nextApprovals = [...approvals];
  if (existingIdx >= 0) {
    nextApprovals[existingIdx] = pendingEntry;
  } else {
    nextApprovals.push(pendingEntry);
  }
  db.loginApprovals = nextApprovals;
  const savedDb = saveDatabase(db);
  broadcastRealtimeEvent('database_updated', { lastUpdated: savedDb.lastUpdated });

  return res.status(403).json({
    success: false,
    pendingApproval: true,
    approvalStatus: 'pending',
    error: `রুম ${num}-এ লগইন করার জন্য কর্তৃপক্ষ হৃদয় (এডমিন)-এর অনুমতি প্রয়োজন। আপনার অনুরোধ পাঠানো হয়েছে—অনুমতি পাওয়া মাত্রই লগইন সম্পন্ন হবে।`,
  });
});

// 4b. Admin Approval Action for Tenant Login
app.post('/api/auth/approval-action', async (req: Request, res: Response) => {
  const { roomNo, status, tenantName, phone, adminPin } = req.body;
  const isAuthorized = await isOwnerRequestAsync(req, adminPin);

  if (!isAuthorized) {
    return res.status(401).json({
      success: false,
      error: 'অনুমোদনের জন্য সঠিক এডমিন অনুমোদন প্রয়োজন।',
    });
  }

  const num = parseInt(roomNo, 10);
  if (isNaN(num) || num < 1 || num > 35) {
    return res.status(400).json({ success: false, error: 'সঠিক রুম নম্বর দিন (১-৩৫)।' });
  }

  if (!['approved', 'rejected', 'pending'].includes(status)) {
    return res.status(400).json({ success: false, error: 'অবৈধ স্ট্যাটাস।' });
  }

  const db = getDatabase();
  const room = db.rooms.find((r: any) => r.no === num);
  const approvals: any[] = Array.isArray(db.loginApprovals) ? db.loginApprovals : [];
  const idx = approvals.findIndex((a: any) => Number(a.roomNo) === num);
  const nowIso = new Date().toISOString();

  const updatedEntry = {
    id: idx >= 0 ? approvals[idx].id : `approval-room-${num}`,
    roomNo: num,
    tenantName: (tenantName && String(tenantName).trim()) || (idx >= 0 ? approvals[idx].tenantName : '') || room?.name || `রুম ${num} ভাড়াটিয়া`,
    phone: (phone && String(phone).trim()) || (idx >= 0 ? approvals[idx].phone : '') || room?.phone || '',
    status,
    requestedAt: idx >= 0 ? approvals[idx].requestedAt : nowIso,
    updatedAt: nowIso,
    approvedBy: 'হৃদয় (এডমিন)',
  };

  if (idx >= 0) {
    approvals[idx] = updatedEntry;
  } else {
    approvals.push(updatedEntry);
  }
  db.loginApprovals = approvals.sort((a: any, b: any) => a.roomNo - b.roomNo);
  const savedDb = saveDatabase(db);
  broadcastRealtimeEvent('database_updated', { lastUpdated: savedDb.lastUpdated });

  return res.json({
    success: true,
    approval: updatedEntry,
    loginApprovals: db.loginApprovals,
  });
});

// 4b-2. Approved Tenant or Admin Payment Slip Submission
app.post('/api/payments', async (req: Request, res: Response) => {
  const payment = req.body?.payment || req.body;
  const roomNo = parseInt(payment?.roomNo, 10);
  if (isNaN(roomNo) || roomNo < 1 || roomNo > 35 || !(Number(payment?.amount) > 0)) {
    return res.status(400).json({ success: false, error: 'সঠিক পেমেন্ট তথ্য ও রুম নম্বর দিন।' });
  }

  const isOwner = await isOwnerRequestAsync(req);
  const tenantRoomNo = verifyTenantToken(req);
  if (!isOwner && tenantRoomNo !== roomNo) {
    return res.status(401).json({ success: false, error: 'পেমেন্ট জমা দিতে অনুমোদিত রুম লগইন প্রয়োজন।' });
  }

  const db = getDatabase();
  const cleanPayment = {
    id: String(payment.id || `pay-${Date.now()}`).slice(0, 128),
    roomNo,
    roomId: String(payment.roomId || `room-${roomNo}`),
    tenantName: String(payment.tenantName || `রুম ${roomNo}`).slice(0, 120),
    month: String(payment.month || new Date().toISOString().slice(0, 7)),
    amount: Number(payment.amount),
    paymentType: ['electricity', 'rent', 'both', 'custom'].includes(payment.paymentType) ? payment.paymentType : 'both',
    method: ['bkash', 'nagad', 'rocket', 'bank', 'cash'].includes(payment.method) ? payment.method : 'bkash',
    trxId: payment.trxId ? String(payment.trxId).slice(0, 80) : '',
    senderPhone: payment.senderPhone ? String(payment.senderPhone).slice(0, 40) : '',
    note: payment.note ? String(payment.note).slice(0, 300) : '',
    createdAt: payment.createdAt || new Date().toISOString(),
    status: isOwner && payment.status === 'approved' ? 'approved' : 'pending',
  };

  const existingPayments: any[] = Array.isArray(db.payments) ? db.payments : [];
  db.payments = [cleanPayment, ...existingPayments.filter((p: any) => p.id !== cleanPayment.id)];
  db.bills = (db.bills || []).map((b: any) => {
    if (b.roomId === cleanPayment.roomId && b.month === cleanPayment.month) {
      const newPaid = Number(b.paid || 0) + cleanPayment.amount;
      const newDue = Math.max(0, Number(b.total || 0) - newPaid);
      return {
        ...b,
        paid: newPaid,
        due: newDue,
        paymentMethod: cleanPayment.method,
        trxId: cleanPayment.trxId || b.trxId,
      };
    }
    return b;
  });

  const savedDb = saveDatabase(db);
  broadcastRealtimeEvent('database_updated', { lastUpdated: savedDb.lastUpdated });

  return res.json({
    success: true,
    payment: cleanPayment,
    lastUpdated: savedDb.lastUpdated,
  });
});

// 4c. Submit Tenant Complaint / Help Message (Available 24/7 to tenants & users)
app.post('/api/complaints', async (req: Request, res: Response) => {
  const { id, roomNo, tenantName, phone, category, priority, subject, message } = req.body;
  if (!message || !String(message).trim()) {
    return res.status(400).json({ success: false, error: 'অনুগ্রহ করে আপনার অভিযোগ বা বার্তা লিখুন।' });
  }

  const db = getDatabase();
  const num = parseInt(roomNo, 10) || 0;
  const nowIso = new Date().toISOString();

  const complaint = {
    id: id || `cmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    roomNo: num,
    tenantName: (tenantName && String(tenantName).trim()) || (num ? `রুম ${num} ভাড়াটিয়া` : 'অ্যাপ ইউজার'),
    phone: (phone && String(phone).trim()) || '',
    category: category || 'other',
    priority: priority === 'urgent' ? 'urgent' : 'normal',
    subject: (subject && String(subject).trim()) || 'সাধারণ সহায়তা / অভিযোগ',
    message: String(message).trim(),
    status: 'pending',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const existing: any[] = Array.isArray(db.complaints) ? db.complaints : [];
  db.complaints = [complaint, ...existing.filter((c: any) => c.id !== complaint.id)];
  const savedDb = saveDatabase(db);
  broadcastRealtimeEvent('database_updated', { lastUpdated: savedDb.lastUpdated });

  const isOwner = await isOwnerRequestAsync(req);
  const tenantRoom = verifyTenantToken(req);
  const scopedComplaints = isOwner
    ? db.complaints
    : tenantRoom
    ? db.complaints.filter((c: any) => Number(c.roomNo) === tenantRoom)
    : [complaint];

  return res.json({
    success: true,
    complaint,
    complaints: scopedComplaints,
  });
});

// 4d. Admin Reply / Status Update on Complaint
app.post('/api/complaints/reply', async (req: Request, res: Response) => {
  const { id, status, adminReply, adminPin } = req.body;
  const isAuthorized = await isOwnerRequestAsync(req, adminPin);

  if (!isAuthorized) {
    return res.status(401).json({ success: false, error: 'উত্তর দেওয়ার জন্য এডমিন অনুমোদন প্রয়োজন।' });
  }

  const db = getDatabase();
  const list: any[] = Array.isArray(db.complaints) ? db.complaints : [];
  const idx = list.findIndex((c: any) => c.id === id);
  if (idx < 0) {
    return res.status(404).json({ success: false, error: 'অভিযোগটি খুঁজে পাওয়া যায়নি।' });
  }

  const nowIso = new Date().toISOString();
  list[idx] = {
    ...list[idx],
    status: ['pending', 'in_progress', 'resolved'].includes(status) ? status : list[idx].status,
    adminReply: adminReply !== undefined ? String(adminReply).trim() : list[idx].adminReply,
    repliedAt: adminReply ? nowIso : list[idx].repliedAt,
    updatedAt: nowIso,
  };

  db.complaints = list;
  const savedDb = saveDatabase(db);
  broadcastRealtimeEvent('database_updated', { lastUpdated: savedDb.lastUpdated });

  return res.json({
    success: true,
    complaint: list[idx],
    complaints: db.complaints,
  });
});

// 5. General User Login
app.post('/api/auth/user-login', (req: Request, res: Response) => {
  const { name } = req.body;
  const userName = (name && name.trim()) || 'সাধারণ ইউজার';
  res.json({
    success: true,
    role: 'user',
    user: {
      name: userName,
    },
  });
});

// 6. Change Admin PIN
app.post('/api/auth/change-pin', (req: Request, res: Response) => {
  const { currentPin, newPin } = req.body;
  const security = getSecuritySettings();

  if (!verifyServerAdminPin(String(currentPin || '').trim(), security)) {
    return res.status(401).json({
      success: false,
      error: 'বর্তমান পিনটি সঠিক নয়!',
    });
  }

  const trimmedNew = String(newPin || '').trim();
  if (trimmedNew.length < 4) {
    return res.status(400).json({
      success: false,
      error: 'নতুন পিন কমপক্ষে ৪ সংখ্যার হতে হবে!',
    });
  }

  const { salt, hash } = hashPinScrypt(trimmedNew);
  delete security.adminPin;
  security.adminPinHash = hash;
  security.adminPinSalt = salt;
  security.lastPinChange = new Date().toISOString();
  fs.writeFileSync(SECURITY_FILE, JSON.stringify(security, null, 2), 'utf-8');

  res.json({
    success: true,
    adminToken: signAdminToken(),
    message: 'কর্তৃপক্ষের পিন সফলভাবে পরিবর্তন করা হয়েছে।',
  });
});

// 5. Share Info
app.get('/api/share-info', (req: Request, res: Response) => {
  const host = req.get('host') || 'localhost:3000';
  const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  const fullAppUrl = process.env.APP_URL || `${protocol}://${host}`;

  res.json({
    appUrl: fullAppUrl,
    buildingName: 'আলম খান বিল্ডিং',
    directorName: 'হৃদয়',
    role: 'কর্তৃপক্ষ',
    shareText: `🏢 *আলম খান বিল্ডিং — ভাড়া ও ডাইনিং বিদ্যুৎ হিসাব*\nকর্তৃপক্ষ: হৃদয়\n\nঅনলাইনে লাইভ হিসাব ও রসিদ দেখতে নিচের লিংকে প্রবেশ করুন:\n${fullAppUrl}`,
  });
});

// --- Public PWA Manifest, Service Worker, Icons & TWA AssetLinks (PWABuilder-ready) ---
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const DIST_DIR = path.resolve(__dirname, 'dist');
const DEV_DIST_DIR = path.resolve(__dirname, 'dev-dist');

function setPublicPwaCors(res: Response) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Origin, Content-Type, Accept, User-Agent');
}

function sendManifest(res: Response) {
  setPublicPwaCors(res);
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');

  const candidates = [
    path.join(DIST_DIR, 'manifest.json'),
    path.join(PUBLIC_DIR, 'manifest.json'),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      return res.sendFile(filePath);
    }
  }

  return res.json({
    id: '/',
    name: 'আলম খান',
    short_name: 'আলম খান',
    description: 'আলম খান · কর্তৃপক্ষ: হৃদয় · ২য়–৭ম তলার ৩৫টি রুমের ভাড়া ও ডাইনিং সাবমিটার বিদ্যুৎ হিসাব',
    lang: 'bn',
    dir: 'ltr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#ffffff',
    theme_color: '#064e3b',
    icons: [
      { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
}

app.options(['/manifest.json', '/manifest.webmanifest', '/sw.js', '/.well-known/assetlinks.json'], (_req: Request, res: Response) => {
  setPublicPwaCors(res);
  res.status(204).end();
});

app.get('/manifest.json', (_req: Request, res: Response) => sendManifest(res));
app.get('/manifest.webmanifest', (_req: Request, res: Response) => sendManifest(res));

app.get('/sw.js', (_req: Request, res: Response) => {
  setPublicPwaCors(res);
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  const prodSw = path.join(DIST_DIR, 'sw.js');
  if (isProduction && fs.existsSync(prodSw)) {
    return res.sendFile(prodSw);
  }
  // In dev mode, replace any previously installed broken cache-trapping SW with a clean self-healing worker
  return res.send(
    `self.addEventListener('install', () => self.skipWaiting());\n` +
      `self.addEventListener('activate', (e) => {\n` +
      `  e.waitUntil((\n` +
      `    caches.keys()\n` +
      `      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))\n` +
      `      .then(() => self.clients.claim())\n` +
      `      .then(() => self.registration.unregister().catch(() => {}))\n` +
      `  ));\n` +
      `});`
  );
});

app.get(['/pwa-192x192.png', '/pwa-512x512.png', '/pwa-maskable-512x512.png', '/apple-touch-icon.png', '/icon.svg'], (req: Request, res: Response, next) => {
  setPublicPwaCors(res);
  const fileName = req.path.replace(/^\/+/, '');
  const distFile = path.join(DIST_DIR, fileName);
  const publicFile = path.join(PUBLIC_DIR, fileName);
  if (isProduction && fs.existsSync(distFile)) {
    return res.sendFile(distFile);
  }
  if (fs.existsSync(publicFile)) {
    return res.sendFile(publicFile);
  }
  next();
});

app.get('/.well-known/assetlinks.json', (_req: Request, res: Response) => {
  setPublicPwaCors(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const pkg = process.env.TWA_PACKAGE_NAME || 'com.alamkhan.building.twa';
  const sha = process.env.TWA_SHA256_FINGERPRINT || '';
  if (!sha) {
    return res.json([]);
  }
  return res.json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: pkg,
        sha256_cert_fingerprints: [sha],
      },
    },
  ]);
});

// Initialize Vite in Dev or Serve Static in Prod
async function startServer() {
  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: { server: httpServer },
        watch: null,
      },
      appType: 'spa',
    });
    app.use((req, res, next) => {
      if (req.path === '/' || req.path === '/index.html') {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(DIST_DIR, {
        maxAge: '7d',
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'index.html' || base === 'sw.js' || base.startsWith('workbox-')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      // Never return HTML for missing static assets/chunks (avoids JS MIME errors & boot hang)
      if (
        req.path.startsWith('/assets/') ||
        req.path.startsWith('/api/') ||
        req.path.startsWith('/__/') ||
        /\.(js|mjs|css|map|json|png|jpg|jpeg|svg|ico|webp|woff2?)$/i.test(req.path)
      ) {
        return res.status(404).end();
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
