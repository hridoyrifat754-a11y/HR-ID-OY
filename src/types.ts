export interface CustomDiningGroup {
  id: string;
  index: number;
  label: string;
  rooms: number[];
  floor: number;
  meterNo?: string;
  defaultRate?: number;
}

export interface Room {
  id: string;
  no: number;
  floor: number;
  name: string;
  phone: string;
  rent: number;
  rate: number; // Tk per unit for own meter (default 12)
  isOccupied: boolean;
  notes?: string;
  meterNo?: string;
  defaultPrevReading?: number;
  defaultCurrReading?: number;
  defaultWasteBill?: number;
  diningGroupIndex?: number | null;
}

export interface JointMeterRecord {
  id: string;
  groupIndex: number;
  groupName: string;
  rooms: number[];
  month: string; // YYYY-MM
  prev: number;
  now: number;
  units: number;
  rate: number;
  amount: number;
  perRoomShare: number;
  manualShareOverride?: boolean;
  createdAt: string;
}

export interface BillRecord {
  id: string;
  roomId: string;
  roomNo: number;
  floor: number;
  tenantName: string;
  tenantPhone: string;
  month: string; // YYYY-MM
  prev: number;
  now: number;
  units: number;
  rate: number;
  electricityCost: number;
  rent: number;
  sharedElectricity: number;
  other: number;
  note: string;
  total: number;
  paid: number;
  due: number;
  paymentMethod?: string;
  trxId?: string;
  unitGroupId?: string;
  createdAt: string;
}

export interface BuildingSettings {
  buildingName: string;
  buildingAddress: string;
  landlordName: string;
  landlordTitle?: string; // e.g. 'কর্তৃপক্ষ'
  landlordPhone: string;
  bkashNumber?: string;
  nagadNumber?: string;
  defaultUnitRate: number;
  useBengaliDigits: boolean;
  logoDataUrl?: string;
  workspaceId?: string;
  wasteLabel?: string;
  customDiningGroups?: CustomDiningGroup[];
  hiddenDiningGroupIndexes?: number[];
}

export interface PaymentRecord {
  id: string;
  roomNo: number;
  roomId: string;
  tenantName: string;
  month: string;
  amount: number;
  paymentType: 'electricity' | 'rent' | 'both' | 'custom';
  method: 'bkash' | 'nagad' | 'rocket' | 'bank' | 'cash';
  trxId?: string;
  senderPhone?: string;
  note?: string;
  createdAt: string;
  status: 'pending' | 'approved';
}

export interface TenantLoginApproval {
  id: string;
  roomNo: number;
  tenantName: string;
  phone: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  updatedAt: string;
  approvedBy?: string;
}

export interface ComplaintRecord {
  id: string;
  roomNo: number;
  tenantName: string;
  phone: string;
  category: 'electricity' | 'water' | 'repair' | 'billing' | 'cleanliness' | 'other';
  priority: 'normal' | 'urgent';
  subject: string;
  message: string;
  status: 'pending' | 'in_progress' | 'resolved';
  adminReply?: string;
  repliedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppDatabase {
  rooms: Room[];
  shared: JointMeterRecord[];
  bills: BillRecord[];
  settings: BuildingSettings;
  payments?: PaymentRecord[];
  loginApprovals?: TenantLoginApproval[];
  complaints?: ComplaintRecord[];
  lastUpdated?: string;
}

export type UserRole = 'admin' | 'shared_admin' | 'tenant' | 'user' | 'guest';

export type WorkspaceRole = 'developer' | 'owner' | 'viewer';

export interface OwnerCloudConfig {
  provider: 'local_only' | 'firebase_free' | 'supabase_free';
  projectId?: string;
  authDomain?: string;
  appUrl?: string;
  note?: string;
}

export interface BuildingWorkspace {
  id: string;
  slug: string;
  name: string;
  address: string;
  helpline: string;
  ownerName: string;
  ownerEmail?: string;
  logoDataUrl?: string;
  isDefaultPrimary: boolean;
  roleAccess: WorkspaceRole;
  cloudConfig?: OwnerCloudConfig;
  passcodeHash?: string;
  passcodeSalt?: string;
  passcodeAlgo?: 'pbkdf2-sha256' | 'sha256-fallback';
  createdAt: string;
  updatedAt: string;
}

export interface EncryptedBackupPayload {
  cipher: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export type BackupType = 'master' | 'workspace' | 'clean-template';

export interface MasterBackupPayload {
  primaryWorkspaceId: string;
  workspaces: BuildingWorkspace[];
  databasesByWorkspace: Record<string, AppDatabase>;
}

export interface BackupDeveloperProfile {
  fullName: string;
  shortName: string;
  birthDate: string;
  phone: string;
  email: string;
  facebookUrl: string;
  tiktokHandle: string;
  tiktokUrl: string;
}

export interface BackupEnvelope<TPayload = AppDatabase | MasterBackupPayload> {
  format: 'hr-hridoy-backup';
  schemaVersion: 2;
  developer: 'HRIDOY';
  developerProfile?: BackupDeveloperProfile;
  backupType: BackupType;
  workspaceId: string;
  workspaceName: string;
  exportedAt: string;
  checksumAlgo: 'SHA-256';
  checksum: string;
  encrypted: boolean;
  payload?: TPayload;
  encryptedPayload?: EncryptedBackupPayload;
}

export type SharedAdminStatus = 'pending' | 'approved' | 'suspended' | 'revoked';

export interface SharedAdminRecord {
  id: string;
  label: string;
  note?: string;
  status: SharedAdminStatus;
  hasPin: boolean;
  failedAttempts?: number;
  lockedUntil?: string | null;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string | null;
  revokedAt?: string | null;
  lastLoginAt?: string | null;
  createdByUid?: string;
}

export interface TenantPinStatusRecord {
  roomId: string;
  roomNo: number;
  status: 'active' | 'revoked';
  hasPin: boolean;
  failedAttempts?: number;
  lockedUntil?: string | null;
  updatedAt: string;
  updatedByUid?: string;
}

export interface AuthSession {
  isLoggedIn: boolean;
  role: UserRole;
  name: string;
  title?: string;
  roomNo?: number;
  roomId?: string;
  floor?: number;
  phone?: string;
  viewerId?: string;
  viewerLabel?: string;
  readOnly?: boolean;
}

/**
 * Canonical billing helpers (preserves `other` as the Firestore-safe field name
 * while surfacing it everywhere as ময়লার বিল / Waste Bill).
 */
export function getWasteAmount(bill?: Pick<BillRecord, 'other'> | null): number {
  const val = Number(bill?.other ?? 0);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

export function getTotalElectricity(
  bill?: Pick<BillRecord, 'electricityCost' | 'sharedElectricity'> | null
): number {
  const own = Number(bill?.electricityCost ?? 0);
  const shared = Number(bill?.sharedElectricity ?? 0);
  return (Number.isFinite(own) ? own : 0) + (Number.isFinite(shared) ? shared : 0);
}

export function getBillGrandTotal(
  bill?: Pick<BillRecord, 'rent' | 'electricityCost' | 'sharedElectricity' | 'other'> | null
): number {
  const rent = Number(bill?.rent ?? 0);
  return (Number.isFinite(rent) ? rent : 0) + getTotalElectricity(bill) + getWasteAmount(bill);
}

/**
 * Developer (HRIDOY) master control check.
 * Maps cleanly onto the authenticated main admin session without breaking existing auth.
 */
export function isDeveloperSession(
  authSession?: AuthSession | null,
  isOwner?: boolean
): boolean {
  return canManageApp(authSession, isOwner);
}

export function canExportMasterBackup(
  authSession?: AuthSession | null,
  isOwner?: boolean
): boolean {
  return isDeveloperSession(authSession, isOwner);
}

export function canManageWorkspace(
  workspaceRole: WorkspaceRole,
  authSession?: AuthSession | null,
  isOwner?: boolean
): boolean {
  if (workspaceRole === 'viewer') return false;
  return canManageApp(authSession, isOwner);
}

/**
 * Main Admin full-control helper:
 * ONLY Main Admin (verified Google + PIN session) can create/edit/delete data.
 */
export function canManageApp(
  authSession?: AuthSession | null,
  isOwner?: boolean
): boolean {
  if (authSession?.role === 'shared_admin' || authSession?.readOnly) {
    return false;
  }
  return Boolean(isOwner || (authSession?.isLoggedIn && authSession.role === 'admin'));
}

/**
 * Room Directory access helper:
 * - Main Admin: full view + edit + PIN reset
 * - Shared Admin (read-only viewer): view ONLY
 * - Tenant / User / Guest: denied
 */
export function canAccessRoomDirectory(
  authSession?: AuthSession | null,
  isOwner?: boolean
): boolean {
  if (isOwner || (authSession?.isLoggedIn && authSession.role === 'admin')) {
    return true;
  }
  if (authSession?.isLoggedIn && authSession.role === 'shared_admin') {
    return true;
  }
  return false;
}

/**
 * Privacy Rule Helper:
 * - Main Admin (কর্তৃপক্ষ হৃদয়) can view ALL financials.
 * - Approved Shared Admin (read-only viewer) can view ALL financials (read-only).
 * - Logged-in Tenant of room X can view ONLY room X's financials.
 * - Guests/other users cannot view any room's private financials.
 */
export function canViewRoomFinancials(
  roomNo: number,
  authSession?: AuthSession | null,
  isOwner?: boolean
): boolean {
  if (
    isOwner ||
    (authSession?.isLoggedIn &&
      (authSession.role === 'admin' || authSession.role === 'shared_admin'))
  ) {
    return true;
  }
  if (
    authSession?.isLoggedIn &&
    authSession.role === 'tenant' &&
    authSession.roomNo === roomNo
  ) {
    return true;
  }
  return false;
}
