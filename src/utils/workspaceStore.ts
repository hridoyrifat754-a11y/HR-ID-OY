import {
  AppDatabase,
  BuildingSettings,
  BuildingWorkspace,
  OwnerCloudConfig,
  Room,
  WorkspaceRole,
} from '../types';
import {
  DEFAULT_PRIMARY_BUILDING_ADDRESS,
  DEFAULT_PRIMARY_BUILDING_NAME,
  DEFAULT_SETTINGS,
  DEVELOPER_NAME_BN,
  PRIMARY_WORKSPACE_ID,
  STORAGE_KEY,
  WASTE_BILL_LABEL,
  getFreshEmptyDatabase,
} from '../constants';
import {
  hashWorkspacePasscode,
  sanitizeLogoUrl,
  sanitizeSlug,
  sanitizeText,
  verifyWorkspacePasscode,
} from './backupSecurity';

const WORKSPACES_META_KEY = 'hr_hridoy_workspaces_v1';
const ACTIVE_WORKSPACE_KEY = 'hr_hridoy_active_workspace_v1';
const WORKSPACE_DB_PREFIX = 'hr_hridoy_ws_db::';
const IDB_NAME = 'hr_hridoy_isolated_store_v1';
const IDB_VERSION = 1;
const IDB_STORE = 'workspace_databases';

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // Quota or privacy-mode fallback
  }
}

function safeStorageRemove(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore
  }
}

function openWorkspaceIdb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetDb(workspaceId: string): Promise<AppDatabase | null> {
  const idb = await openWorkspaceIdb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(workspaceId);
      req.onsuccess = () => resolve((req.result as AppDatabase) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutDb(workspaceId: string, dbData: AppDatabase): Promise<void> {
  const idb = await openWorkspaceIdb();
  if (!idb) return;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(dbData, workspaceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDeleteDb(workspaceId: string): Promise<void> {
  const idb = await openWorkspaceIdb();
  if (!idb) return;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(workspaceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function getDefaultPrimaryWorkspace(): BuildingWorkspace {
  const nowIso = new Date().toISOString();
  return {
    id: PRIMARY_WORKSPACE_ID,
    slug: 'alam-khan-building',
    name: DEFAULT_PRIMARY_BUILDING_NAME,
    address: DEFAULT_PRIMARY_BUILDING_ADDRESS,
    helpline: '01939022271 / 09638194963',
    ownerName: DEVELOPER_NAME_BN,
    ownerEmail: 'hridoyrifat754@gmail.com',
    isDefaultPrimary: true,
    roleAccess: 'developer',
    cloudConfig: {
      provider: 'firebase_free',
      projectId: 'gen-lang-client-0368614825',
      note: 'Primary Alam Khan Building Firestore sync',
    },
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Ensures the primary "আলম খান বিল্ডিং" workspace always exists in the registry.
 * Non-destructive: NEVER deletes legacy localStorage keys or primary records.
 */
export function listWorkspaces(): BuildingWorkspace[] {
  const primary = getDefaultPrimaryWorkspace();
  const raw = safeStorageGet(WORKSPACES_META_KEY);
  if (!raw) {
    saveWorkspacesList([primary]);
    return [primary];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      saveWorkspacesList([primary]);
      return [primary];
    }
    const sanitized = parsed
      .filter((w) => w && typeof w === 'object' && typeof w.id === 'string' && w.id.trim())
      .map((w: BuildingWorkspace): BuildingWorkspace => ({
        ...w,
        name: sanitizeText(w.name, 160) || DEFAULT_PRIMARY_BUILDING_NAME,
        address: sanitizeText(w.address, 240),
        helpline: sanitizeText(w.helpline, 80),
        ownerName: sanitizeText(w.ownerName, 120),
        ownerEmail: sanitizeText(w.ownerEmail, 120) || undefined,
        logoDataUrl: sanitizeLogoUrl(w.logoDataUrl) || undefined,
        isDefaultPrimary: w.id === PRIMARY_WORKSPACE_ID,
      }));
    const hasPrimary = sanitized.some((w) => w.id === PRIMARY_WORKSPACE_ID);
    if (!hasPrimary) {
      sanitized.unshift(primary);
    }
    return sanitized;
  } catch {
    saveWorkspacesList([primary]);
    return [primary];
  }
}

export function saveWorkspacesList(list: BuildingWorkspace[]): void {
  const hasPrimary = list.some((w) => w.id === PRIMARY_WORKSPACE_ID);
  const finalList = hasPrimary ? list : [getDefaultPrimaryWorkspace(), ...list];
  safeStorageSet(WORKSPACES_META_KEY, JSON.stringify(finalList));
}

export function getActiveWorkspaceId(): string {
  const saved = safeStorageGet(ACTIVE_WORKSPACE_KEY);
  if (!saved) return PRIMARY_WORKSPACE_ID;
  const all = listWorkspaces();
  return all.some((w) => w.id === saved) ? saved : PRIMARY_WORKSPACE_ID;
}

export function setActiveWorkspaceId(workspaceId: string): void {
  const all = listWorkspaces();
  if (!all.some((w) => w.id === workspaceId)) {
    throw new Error('অবৈধ ওয়ার্কস্পেস আইডি (Workspace not found).');
  }
  safeStorageSet(ACTIVE_WORKSPACE_KEY, workspaceId);
}

/**
 * Cross-workspace guard: blocks accidental reads/writes across isolated owner workspaces.
 */
export function assertWorkspaceAccess(
  targetWorkspaceId: string,
  activeWorkspaceId: string
): void {
  if (!targetWorkspaceId || !activeWorkspaceId || targetWorkspaceId !== activeWorkspaceId) {
    throw new Error(
      'নিরাপত্তা বাধা: অন্য মালিকের ওয়ার্কস্পেস ডেটা অ্যাক্সেস বা ওভাররাইট করা অনুমোদিত নয়।'
    );
  }
}

export function getWorkspaceDbStorageKey(workspaceId: string): string {
  return `${WORKSPACE_DB_PREFIX}${workspaceId}`;
}

/**
 * Save database strictly scoped to a single workspaceId (IndexedDB + localStorage fallback).
 * NEVER writes a non-primary workspace into the legacy Alam Khan keys!
 */
export async function saveWorkspaceDb(
  workspaceId: string,
  database: AppDatabase
): Promise<void> {
  const scoped: AppDatabase = {
    ...database,
    settings: {
      ...database.settings,
      workspaceId,
      wasteLabel: database.settings.wasteLabel || WASTE_BILL_LABEL,
    },
    lastUpdated: database.lastUpdated || new Date().toISOString(),
  };

  safeStorageSet(getWorkspaceDbStorageKey(workspaceId), JSON.stringify(scoped));
  await idbPutDb(workspaceId, scoped);

  // Only keep legacy Alam Khan mirror in sync when writing the primary Alam Khan workspace.
  if (workspaceId === PRIMARY_WORKSPACE_ID) {
    safeStorageSet(STORAGE_KEY, JSON.stringify(scoped));
    safeStorageSet('alam_khan_permanent_db', JSON.stringify(scoped));
    safeStorageSet('alam_khan_permanent_rooms', JSON.stringify(scoped.rooms));
  }
}

/**
 * Synchronous localStorage loader for instant boot (zero blank screen).
 * Primary workspace non-destructively migrates from existing Alam Khan keys if needed.
 */
export function loadWorkspaceDbSync(workspaceId: string): AppDatabase | null {
  const raw = safeStorageGet(getWorkspaceDbStorageKey(workspaceId));
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as AppDatabase;
      if (parsed && Array.isArray(parsed.rooms)) {
        return parsed;
      }
    } catch {
      // Fallback below
    }
  }

  // Non-destructive migration strictly for the primary "আলম খান বিল্ডিং" workspace
  if (workspaceId === PRIMARY_WORKSPACE_ID) {
    const legacy =
      safeStorageGet(STORAGE_KEY) || safeStorageGet('alam_khan_permanent_db');
    if (legacy) {
      try {
        const parsed = JSON.parse(legacy) as AppDatabase;
        if (parsed && Array.isArray(parsed.rooms) && parsed.rooms.length > 0) {
          // Copy into new isolated slot WITHOUT deleting legacy keys
          safeStorageSet(getWorkspaceDbStorageKey(PRIMARY_WORKSPACE_ID), legacy);
          return parsed;
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

/**
 * Async loader preferring IndexedDB (higher storage quota for photos/logos/multi-year history).
 */
export async function loadWorkspaceDbAsync(workspaceId: string): Promise<AppDatabase | null> {
  const idbData = await idbGetDb(workspaceId);
  if (idbData && Array.isArray(idbData.rooms)) {
    return idbData;
  }
  return loadWorkspaceDbSync(workspaceId);
}

/**
 * Build a strictly EMPTY database for a newly created Owner Workspace
 * (ZERO data copied from Alam Khan Building or any previous owner!).
 */
export function createIsolatedEmptyDatabase(
  workspace: BuildingWorkspace,
  initialRoomsCount: number = 10,
  initialFloorCount: number = 2,
  defaultUnitRate: number = 12
): AppDatabase {
  const roomCount = Math.max(0, Math.min(200, Math.floor(Number(initialRoomsCount) || 0)));
  const floorCount = Math.max(1, Math.min(50, Math.floor(Number(initialFloorCount) || 1)));
  const rate = Math.max(0, Number(defaultUnitRate) || 12);
  const perFloor = Math.max(1, Math.ceil((roomCount || 1) / floorCount));

  const rooms: Room[] = [];
  for (let i = 1; i <= roomCount; i++) {
    const floor = Math.min(floorCount, Math.floor((i - 1) / perFloor) + 1);
    rooms.push({
      id: `room-${i}`,
      no: i,
      floor,
      name: '',
      phone: '',
      rent: 0,
      rate,
      isOccupied: false,
      notes: '',
    });
  }

  const settings: BuildingSettings = {
    buildingName: workspace.name,
    buildingAddress: workspace.address || '',
    landlordName: workspace.ownerName || '',
    landlordTitle: 'মালিক / কর্তৃপক্ষ',
    landlordPhone: workspace.helpline || '',
    bkashNumber: '',
    nagadNumber: '',
    defaultUnitRate: rate,
    useBengaliDigits: true,
    logoDataUrl: workspace.logoDataUrl,
    workspaceId: workspace.id,
    wasteLabel: WASTE_BILL_LABEL,
  };

  return {
    rooms,
    shared: [],
    bills: [],
    payments: [],
    loginApprovals: [],
    complaints: [],
    settings,
    lastUpdated: new Date().toISOString(),
  };
}

export interface CreateWorkspaceInput {
  name: string;
  address: string;
  helpline: string;
  ownerName: string;
  ownerEmail?: string;
  logoDataUrl?: string;
  roleAccess?: WorkspaceRole;
  cloudConfig?: OwnerCloudConfig;
  passcode?: string;
  initialRoomsCount?: number;
  initialFloorCount?: number;
  defaultUnitRate?: number;
}

export async function createWorkspace(
  input: CreateWorkspaceInput
): Promise<{ workspace: BuildingWorkspace; database: AppDatabase }> {
  const cleanName = sanitizeText(input.name, 160);
  if (!cleanName) {
    throw new Error('নতুন বিল্ডিংয়ের নাম প্রদান করুন।');
  }
  const nowIso = new Date().toISOString();
  const slug = sanitizeSlug(cleanName, 'building');
  const uniqueSuffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const id = `ws-${slug}-${uniqueSuffix}`;

  let passcodeMeta: Pick<BuildingWorkspace, 'passcodeHash' | 'passcodeSalt' | 'passcodeAlgo'> = {};
  if (input.passcode && input.passcode.trim().length >= 4) {
    const hashed = await hashWorkspacePasscode(input.passcode.trim());
    passcodeMeta = {
      passcodeHash: hashed.hash,
      passcodeSalt: hashed.salt,
      passcodeAlgo: hashed.algo,
    };
  }

  const workspace: BuildingWorkspace = {
    id,
    slug,
    name: cleanName,
    address: sanitizeText(input.address, 240),
    helpline: sanitizeText(input.helpline, 80),
    ownerName: sanitizeText(input.ownerName, 120) || 'মালিক',
    ownerEmail: sanitizeText(input.ownerEmail, 120) || undefined,
    logoDataUrl: sanitizeLogoUrl(input.logoDataUrl) || undefined,
    isDefaultPrimary: false,
    roleAccess: input.roleAccess === 'viewer' ? 'viewer' : 'owner',
    cloudConfig: input.cloudConfig || { provider: 'local_only' },
    ...passcodeMeta,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const database = createIsolatedEmptyDatabase(
    workspace,
    input.initialRoomsCount ?? 10,
    input.initialFloorCount ?? 2,
    input.defaultUnitRate ?? 12
  );

  const list = listWorkspaces();
  saveWorkspacesList([...list, workspace]);
  await saveWorkspaceDb(workspace.id, database);

  return { workspace, database };
}

export async function updateWorkspaceMeta(
  workspaceId: string,
  patch: Partial<{
    name: string;
    address: string;
    helpline: string;
    ownerName: string;
    ownerEmail: string;
    logoDataUrl: string;
    roleAccess: WorkspaceRole;
    cloudConfig: OwnerCloudConfig;
    newPasscode: string;
    clearPasscode: boolean;
  }>
): Promise<BuildingWorkspace> {
  const list = listWorkspaces();
  const idx = list.findIndex((w) => w.id === workspaceId);
  if (idx < 0) {
    throw new Error('ওয়ার্কস্পেস খুঁজে পাওয়া যায়নি।');
  }
  const existing = list[idx];
  let passcodeFields: Pick<BuildingWorkspace, 'passcodeHash' | 'passcodeSalt' | 'passcodeAlgo'> = {
    passcodeHash: existing.passcodeHash,
    passcodeSalt: existing.passcodeSalt,
    passcodeAlgo: existing.passcodeAlgo,
  };
  if (patch.clearPasscode) {
    passcodeFields = {
      passcodeHash: undefined,
      passcodeSalt: undefined,
      passcodeAlgo: undefined,
    };
  } else if (patch.newPasscode && patch.newPasscode.trim().length >= 4) {
    const hashed = await hashWorkspacePasscode(patch.newPasscode.trim());
    passcodeFields = {
      passcodeHash: hashed.hash,
      passcodeSalt: hashed.salt,
      passcodeAlgo: hashed.algo,
    };
  }

  const updated: BuildingWorkspace = {
    ...existing,
    name: patch.name !== undefined ? sanitizeText(patch.name, 160) || existing.name : existing.name,
    address: patch.address !== undefined ? sanitizeText(patch.address, 240) : existing.address,
    helpline: patch.helpline !== undefined ? sanitizeText(patch.helpline, 80) : existing.helpline,
    ownerName:
      patch.ownerName !== undefined ? sanitizeText(patch.ownerName, 120) : existing.ownerName,
    ownerEmail:
      patch.ownerEmail !== undefined
        ? sanitizeText(patch.ownerEmail, 120) || undefined
        : existing.ownerEmail,
    logoDataUrl:
      patch.logoDataUrl !== undefined
        ? sanitizeLogoUrl(patch.logoDataUrl) || undefined
        : existing.logoDataUrl,
    roleAccess: existing.isDefaultPrimary
      ? 'developer'
      : patch.roleAccess || existing.roleAccess,
    cloudConfig: patch.cloudConfig !== undefined ? patch.cloudConfig : existing.cloudConfig,
    ...passcodeFields,
    updatedAt: new Date().toISOString(),
  };

  const nextList = [...list];
  nextList[idx] = updated;
  saveWorkspacesList(nextList);
  return updated;
}

export async function unlockWorkspaceWithPasscode(
  workspace: BuildingWorkspace,
  passcode: string
): Promise<boolean> {
  if (!workspace.passcodeHash) return true;
  return verifyWorkspacePasscode(
    passcode,
    workspace.passcodeHash,
    workspace.passcodeSalt,
    workspace.passcodeAlgo || 'pbkdf2-sha256'
  );
}

/**
 * Safety rule: primary "আলম খান বিল্ডিং" workspace can NEVER be deleted.
 */
export async function deleteNonPrimaryWorkspace(workspaceId: string): Promise<void> {
  if (workspaceId === PRIMARY_WORKSPACE_ID) {
    throw new Error('প্রাথমিক "আলম খান বিল্ডিং" ওয়ার্কস্পেস কোনো অবস্থাতেই মুছে ফেলা যাবে না!');
  }
  const list = listWorkspaces().filter((w) => w.id !== workspaceId);
  saveWorkspacesList(list);
  safeStorageRemove(getWorkspaceDbStorageKey(workspaceId));
  await idbDeleteDb(workspaceId);
  if (getActiveWorkspaceId() === workspaceId) {
    setActiveWorkspaceId(PRIMARY_WORKSPACE_ID);
  }
}

/**
 * Load all workspaces + their databases for HRIDOY Master Backup export.
 */
export async function collectAllWorkspacesForMasterBackup(
  activeWorkspaceId: string,
  activeDatabase: AppDatabase
): Promise<{
  workspaces: BuildingWorkspace[];
  databasesByWorkspace: Record<string, AppDatabase>;
}> {
  const workspaces = listWorkspaces();
  const databasesByWorkspace: Record<string, AppDatabase> = {};
  for (const ws of workspaces) {
    if (ws.id === activeWorkspaceId) {
      databasesByWorkspace[ws.id] = activeDatabase;
    } else {
      const loaded = await loadWorkspaceDbAsync(ws.id);
      databasesByWorkspace[ws.id] =
        loaded ||
        (ws.isDefaultPrimary
          ? getFreshEmptyDatabase()
          : createIsolatedEmptyDatabase(ws, 0, 1, DEFAULT_SETTINGS.defaultUnitRate));
    }
  }
  return { workspaces, databasesByWorkspace };
}

/**
 * Restore a validated HRIDOY Master Backup across all workspaces cleanly without deleting primary data
 * unless the backup itself contains the primary workspace database.
 */
export async function restoreMasterBackupToStore(
  workspaces: BuildingWorkspace[],
  databasesByWorkspace: Record<string, AppDatabase>
): Promise<BuildingWorkspace[]> {
  const existing = listWorkspaces();
  const byId = new Map<string, BuildingWorkspace>();
  existing.forEach((w) => byId.set(w.id, w));
  workspaces.forEach((w) => {
    if (w.id) {
      byId.set(w.id, {
        ...w,
        isDefaultPrimary: w.id === PRIMARY_WORKSPACE_ID,
        roleAccess: w.id === PRIMARY_WORKSPACE_ID ? 'developer' : w.roleAccess || 'owner',
      });
    }
  });
  const mergedList = Array.from(byId.values());
  saveWorkspacesList(mergedList);
  for (const [wsId, dbData] of Object.entries(databasesByWorkspace)) {
    await saveWorkspaceDb(wsId, dbData);
  }
  return mergedList;
}
