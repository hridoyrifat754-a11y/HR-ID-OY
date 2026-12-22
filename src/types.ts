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
