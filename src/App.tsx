import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { AppDatabase, BillRecord, ComplaintRecord, JointMeterRecord, Room, PaymentRecord, canManageApp, canAccessRoomDirectory } from './types';
import { STORAGE_KEY, DEFAULT_SETTINGS, ROOM_FLOOR_MAP, getFreshEmptyDatabase, getFresh35Rooms } from './constants';
import { Header } from './components/Header';
import { DashboardView } from './components/DashboardView';
import { OfflineSyncBanner } from './components/OfflineSyncBanner';
import { useCloudSync } from './hooks/useCloudSync';
import { LegacyMigrationResult } from './services/firestoreService';
import { Check, AlertCircle, RefreshCw, AlertTriangle } from 'lucide-react';

// Lazy-load secondary tabs and heavy modals (splits jspdf, html2canvas, qrcode, etc. out of initial load)
const RoomManager = lazy(() => import('./components/RoomManager').then((m) => ({ default: m.RoomManager })));
const RoomDirectoryView = lazy(() => import('./components/RoomDirectoryView').then((m) => ({ default: m.RoomDirectoryView })));
const AdminSharePanel = lazy(() => import('./components/AdminSharePanel').then((m) => ({ default: m.AdminSharePanel })));
const JointMeterManager = lazy(() => import('./components/JointMeterManager').then((m) => ({ default: m.JointMeterManager })));
const BillingManager = lazy(() => import('./components/BillingManager').then((m) => ({ default: m.BillingManager })));
const ReceiptModal = lazy(() => import('./components/ReceiptModal').then((m) => ({ default: m.ReceiptModal })));
const BatchPrintModal = lazy(() => import('./components/BatchPrintModal').then((m) => ({ default: m.BatchPrintModal })));
const MonthlyUtilitySheetModal = lazy(() => import('./components/MonthlyUtilitySheetModal').then((m) => ({ default: m.MonthlyUtilitySheetModal })));
const BackupModal = lazy(() => import('./components/BackupModal').then((m) => ({ default: m.BackupModal })));
const BulkRoomUpdateModal = lazy(() => import('./components/BulkRoomUpdateModal').then((m) => ({ default: m.BulkRoomUpdateModal })));
const QuickRoomEditModal = lazy(() => import('./components/QuickRoomEditModal').then((m) => ({ default: m.QuickRoomEditModal })));
const InstallAppModal = lazy(() => import('./components/InstallAppModal').then((m) => ({ default: m.InstallAppModal })));
const ShareAppModal = lazy(() => import('./components/ShareAppModal').then((m) => ({ default: m.ShareAppModal })));
const AuthModal = lazy(() => import('./components/AuthModal').then((m) => ({ default: m.AuthModal })));
const PayBillModal = lazy(() => import('./components/PayBillModal').then((m) => ({ default: m.PayBillModal })));
const HelpComplaintModal = lazy(() => import('./components/HelpComplaintModal').then((m) => ({ default: m.HelpComplaintModal })));

const TabLoadingFallback = () => (
  <div className="relative overflow-hidden rounded-2xl border border-emerald-900/15 bg-white p-8 shadow-sm">
    <div className="flex flex-col items-center justify-center gap-4 py-6">
      <div className="relative h-14 w-14 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full border border-amber-500/35 border-t-amber-500 border-r-emerald-600/70 animate-spin" style={{ animationDuration: '1.6s' }} />
        <div className="absolute inset-1.5 rounded-full border border-dashed border-emerald-500/35 animate-spin" style={{ animationDuration: '3.2s', animationDirection: 'reverse' }} />
        <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-emerald-900 to-emerald-700 text-amber-200 flex items-center justify-center shadow-sm">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
        </div>
      </div>
      <div className="text-center space-y-1">
        <p className="text-sm font-bold text-slate-900">তথ্য লোড হচ্ছে</p>
        <p className="text-xs text-slate-500">আলম খান বিল্ডিং · অনুগ্রহ করে একটু অপেক্ষা করুন</p>
      </div>
      <div className="w-full max-w-md pt-2 space-y-2.5" aria-hidden="true">
        <div className="h-2.5 w-3/4 mx-auto rounded-full bg-gradient-to-r from-slate-100 via-emerald-50 to-slate-100 animate-pulse" />
        <div className="grid grid-cols-3 gap-2.5">
          <div className="h-12 rounded-xl bg-gradient-to-br from-slate-100 to-slate-50 border border-slate-100 animate-pulse" />
          <div className="h-12 rounded-xl bg-gradient-to-br from-emerald-50/70 to-slate-50 border border-emerald-100/60 animate-pulse" />
          <div className="h-12 rounded-xl bg-gradient-to-br from-slate-100 to-slate-50 border border-slate-100 animate-pulse" />
        </div>
      </div>
    </div>
  </div>
);

const ModalLoadingFallback = () => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4">
    <div className="bg-gradient-to-b from-emerald-950 to-slate-950 text-white px-6 py-5 rounded-2xl shadow-2xl border border-amber-400/25 flex flex-col items-center gap-3 min-w-[220px]">
      <div className="relative h-12 w-12 flex items-center justify-center">
        <div className="absolute inset-0 rounded-full border border-amber-300/30 border-t-amber-300 border-r-emerald-400/70 animate-spin" style={{ animationDuration: '1.35s' }} />
        <div className="h-7 w-7 rounded-lg bg-emerald-800/80 text-amber-200 flex items-center justify-center">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
        </div>
      </div>
      <div className="text-center">
        <p className="text-sm font-bold tracking-wide text-amber-100">উইন্ডো চালু হচ্ছে</p>
        <p className="text-[11px] text-emerald-200/75 mt-0.5">আলম খান বিল্ডিং</p>
      </div>
    </div>
  </div>
);

function normalizeStoredDatabase(parsed: any): AppDatabase | null {
  if (!parsed || !Array.isArray(parsed.rooms) || parsed.rooms.length === 0) return null;
  const userSettings = parsed.settings || {};
  const baseRooms = getFresh35Rooms();
  const normalizedRooms = baseRooms.map((base) => {
    const found = parsed.rooms.find((r: Room) => Number(r.no) === base.no);
    return found ? { ...base, ...found, floor: ROOM_FLOOR_MAP[base.no] || found.floor } : base;
  });
  return {
    rooms: normalizedRooms,
    shared: parsed.shared || [],
    bills: parsed.bills || [],
    payments: parsed.payments || [],
    loginApprovals: parsed.loginApprovals || [],
    complaints: parsed.complaints || [],
    lastUpdated: parsed.lastUpdated,
    settings: {
      ...DEFAULT_SETTINGS,
      ...userSettings,
      landlordName: 'হৃদয়',
      landlordTitle:
        userSettings.landlordTitle && !String(userSettings.landlordTitle).includes('পরিচালক')
          ? userSettings.landlordTitle
          : 'কর্তৃপক্ষ',
      landlordPhone:
        !userSettings.landlordPhone || userSettings.landlordPhone === '০১৭১১-০০০০০০'
          ? '01939022271 / 09638194963'
          : userSettings.landlordPhone,
      buildingName:
        userSettings.buildingName &&
        userSettings.buildingName !== '৩৫ রুম বাড়ি (হৃদয়)' &&
        userSettings.buildingName !== '৩৫ রুম বাড়ি হিসাব'
          ? userSettings.buildingName
          : 'আলম খান বিল্ডিং',
    },
  };
}

function loadStoredPermanentDatabase(): AppDatabase | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('alam_khan_permanent_db');
    if (stored) {
      return normalizeStoredDatabase(JSON.parse(stored));
    }
  } catch (e) {
    console.error('Failed to parse stored data:', e);
  }
  return null;
}

function sanitizeDbForTenantView(db: AppDatabase, roomNo: number): AppDatabase {
  const num = Number(roomNo);
  return {
    ...db,
    rooms: (db.rooms || []).filter((r) => Number(r.no) === num),
    shared: (db.shared || []).filter((s) =>
      Array.isArray(s.rooms)
        ? s.rooms.some((r) => Number(r) === num)
        : false
    ),
    bills: (db.bills || []).filter((b) => Number(b.roomNo) === num),
    payments: (db.payments || []).filter((p) => Number(p.roomNo) === num),
    loginApprovals: (db.loginApprovals || []).filter((a) => Number(a.roomNo) === num),
    complaints: (db.complaints || []).filter((c) => Number(c.roomNo) === num),
  };
}

export default function App() {
  const remoteMergeRef = useRef<(remoteDb: AppDatabase) => void>(() => {});
  const partialFirestoreRef = useRef<(partial: Partial<AppDatabase>) => void>(() => {});
  const migrationToastRef = useRef<(result: LegacyMigrationResult) => void>(() => {});
  const lastForegroundSyncRef = useRef<number>(0);

  // Cloud sync & Authority security hook (Firebase Firestore primary + PIN lock + optional Express mirror)
  const {
    authSession,
    isOwner,
    isSyncing,
    isOnline,
    pendingSyncCount,
    firebaseUser,
    isFirebaseAdmin,
    firebaseConnected,
    cloudPinConfig,
    sharedAdmins,
    tenantPinStatuses,
    refreshAccessManagementData,
    createSharedAdmin,
    updateSharedAdminStatus,
    resetSharedAdminPin,
    setTenantRoomPin,
    revokeTenantRoomPin,
    authDiagnostic,
    clearAuthDiagnostic,
    connectAdminGoogle,
    connectAdminGoogleRedirect,
    setupAdminPin,
    disconnectCloudAccount,
    runLegacyMigrationToFirestore,
    loginAdmin,
    logoutAdmin,
    loginSharedAdmin,
    loginTenant,
    loginTenantPin,
    loginUser,
    approveTenantLogin,
    submitComplaint,
    replyComplaint,
    recordPayment,
    syncPendingNow,
    logoutUser,
    fetchLatestDatabase,
    saveDatabaseOnline,
    changeAdminPin,
  } = useCloudSync(
    (remoteDb) => {
      remoteMergeRef.current(remoteDb);
    },
    (partial) => {
      partialFirestoreRef.current(partial);
    },
    (migResult) => {
      migrationToastRef.current(migResult);
    }
  );

  const isMainAdmin = canManageApp(authSession, isOwner);
  const canViewDirectory = canAccessRoomDirectory(authSession, isOwner);

  // Load persisted database on boot ONLY for authenticated Main Admin or Tenant sessions (Guest & Shared Admin fetch strictly from server)
  const [database, setDatabase] = useState<AppDatabase>(() => {
    if (!authSession.isLoggedIn || (authSession.role !== 'admin' && authSession.role !== 'tenant')) {
      return getFreshEmptyDatabase();
    }
    const storedDb = loadStoredPermanentDatabase();
    if (!storedDb) return getFreshEmptyDatabase();
    if (authSession.role === 'tenant' && authSession.roomNo) {
      return sanitizeDbForTenantView(storedDb, authSession.roomNo);
    }
    return storedDb;
  });

  // Active tab state
  const [activeTab, setActiveTab] = useState<string>('dashboard');

  // Hard 4s fallback so the boot splash screen can NEVER stay stuck on Smart TVs or slow networks
  useEffect(() => {
    const splashTimer = setTimeout(() => {
      try {
        const win = window as unknown as {
          __ALAM_KHAN_MOUNTED__?: boolean;
          __akFinishBootSplash?: () => void;
        };
        win.__ALAM_KHAN_MOUNTED__ = true;
        if (typeof win.__akFinishBootSplash === 'function') {
          win.__akFinishBootSplash();
        }
      } catch {}
    }, 4000);
    return () => clearTimeout(splashTimer);
  }, []);

  // Keep role-protected tabs safe after logout / role change
  useEffect(() => {
    if (activeTab === 'admin-share' && !isMainAdmin) {
      setActiveTab('dashboard');
    } else if (activeTab === 'directory' && !canViewDirectory) {
      setActiveTab('dashboard');
    }
  }, [activeTab, isMainAdmin, canViewDirectory]);
  
  // Selected month filter (e.g. "2026-11")
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    return new Date().toISOString().slice(0, 7);
  });

  // Modal states
  const [activeReceiptBill, setActiveReceiptBill] = useState<BillRecord | null>(null);
  const [showBatchPrint, setShowBatchPrint] = useState(false);
  const [showMonthlyUtilitySheet, setShowMonthlyUtilitySheet] = useState(false);
  const [showSettingsBackup, setShowSettingsBackup] = useState(false);
  const [defaultBillingRoomNo, setDefaultBillingRoomNo] = useState<number | undefined>(undefined);
  const [showBulkRoomModal, setShowBulkRoomModal] = useState(false);
  const [targetBulkRoomNo, setTargetBulkRoomNo] = useState<number | undefined>(undefined);
  const [quickEditRoom, setQuickEditRoom] = useState<Room | null>(null);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<'admin' | 'shared_admin' | 'user' | 'approvals'>('admin');
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);
  const [syncToast, setSyncToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  // Bill payment modal state
  const [showPayModal, setShowPayModal] = useState(false);
  const [payModalRoom, setPayModalRoom] = useState<Room | null>(null);
  const [payModalBill, setPayModalBill] = useState<BillRecord | null>(null);

  const pendingComplaintsCount = (database.complaints || []).filter(
    (c) => c.status !== 'resolved'
  ).length;

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    setSyncToast({ message, type });
    setTimeout(() => {
      setSyncToast(null);
    }, 3500);
  };

  const handleOpenAdminLogin = () => {
    setAuthModalTab('admin');
    setShowAuthModal(true);
  };

  const handleOpenUserLogin = () => {
    setAuthModalTab('user');
    setShowAuthModal(true);
  };

  const handleOpenApprovalsPanel = () => {
    setAuthModalTab('approvals');
    setShowAuthModal(true);
  };

  const handleApproveTenant = async (
    roomNo: number,
    status: 'approved' | 'rejected' | 'pending',
    tenantName?: string,
    phone?: string,
    approvalId?: string
  ) => {
    const res = await approveTenantLogin(
      roomNo,
      status,
      tenantName,
      phone,
      database.loginApprovals || [],
      approvalId
    );
    if (res.loginApprovals) {
      setDatabase((prev) => ({
        ...prev,
        loginApprovals: res.loginApprovals,
      }));
      showToast(
        status === 'approved'
          ? `রুম ${roomNo} এর লগইন অনুমতি প্রদান করা হয়েছে!`
          : status === 'rejected'
          ? `রুম ${roomNo} এর লগইন অনুরোধ বাতিল করা হয়েছে।`
          : `রুম ${roomNo} অপেক্ষমাণ রাখা হয়েছে।`,
        status === 'rejected' ? 'info' : 'success'
      );
    } else if (res.error) {
      showToast(res.error, 'error');
    }
  };

  const handleOpenPayBill = (room: Room, bill?: BillRecord | null) => {
    setPayModalRoom(room);
    setPayModalBill(bill || null);
    setShowPayModal(true);
  };

  const handlePaymentSubmit = (payment: PaymentRecord) => {
    if (authSession.role === 'shared_admin' || (authSession.role !== 'tenant' && !isMainAdmin)) {
      showToast('শুধু দর্শন (Read-Only) মোডে পেমেন্ট জমা দেওয়া যাবে না।', 'error');
      return;
    }

    recordPayment(payment);

    if (!isMainAdmin) {
      // Tenants only write their pending payment slip to /payments (never overwrite /bills)
      setDatabase((prev) => ({
        ...prev,
        payments: [payment, ...(prev.payments || [])],
      }));
      showToast(`রুম ${payment.roomNo}-এর বিল পেমেন্ট স্লিপ ক্লাউডে জমা দেওয়া হয়েছে!`, 'success');
      return;
    }

    const matchingBills = database.bills
      .filter((b) => b.roomId === payment.roomId && b.month === payment.month)
      .map((b) => {
        const newPaid = b.paid + payment.amount;
        const newDue = Math.max(0, b.total - newPaid);
        return {
          ...b,
          paid: newPaid,
          due: newDue,
          paymentMethod: payment.method,
          trxId: payment.trxId || b.trxId,
        };
      });

    commitAndSync(
      (prev) => {
        const existingPayments = prev.payments || [];
        const updatedPayments = [payment, ...existingPayments];

        const updatedBills = prev.bills.map((b) => {
          if (b.roomId === payment.roomId && b.month === payment.month) {
            const newPaid = b.paid + payment.amount;
            const newDue = Math.max(0, b.total - newPaid);
            return {
              ...b,
              paid: newPaid,
              due: newDue,
              paymentMethod: payment.method,
              trxId: payment.trxId || b.trxId,
            };
          }
          return b;
        });

        return {
          ...prev,
          payments: updatedPayments,
          bills: updatedBills,
        };
      },
      `রুম ${payment.roomNo} এর বিল পেমেন্ট`,
      matchingBills.length === 1
        ? { type: 'bill', bill: matchingBills[0] }
        : matchingBills.length > 1
        ? { type: 'bills', bills: matchingBills }
        : undefined
    );
  };

  // Safe merge algorithm:
  // - When authoritativeRemote = true (live SSE / online cloud pull): server data updates all logged-in devices immediately!
  // - Never wipe populated tenant data with completely empty server rooms if local has offline data.
  const mergeDatabaseSafely = useCallback(
    (current: AppDatabase, remote: AppDatabase | null, authoritativeRemote = false): AppDatabase => {
      if (!remote || !remote.rooms || remote.rooms.length === 0) {
        return current;
      }

      const remoteIsNewer = Boolean(
        authoritativeRemote &&
          remote.lastUpdated &&
          (!current.lastUpdated || remote.lastUpdated > current.lastUpdated)
      );

      const baseRooms = getFresh35Rooms();
      const mergedRooms = baseRooms.map((base) => {
        const currRoom = current.rooms.find((r) => r.no === base.no || r.id === base.id) || base;
        const remoteRoom = remote.rooms.find((r) => r.no === base.no || r.id === base.id);
        if (!remoteRoom) return currRoom;

        const resolvedRemoteFloor = Number(remoteRoom.floor) || Number(currRoom.floor) || ROOM_FLOOR_MAP[base.no] || 2;

        // If SSE / server update is strictly newer, apply Admin's full room update (including name, phone, rent, rate, floor, notes, status)
        if (remoteIsNewer) {
          return {
            ...currRoom,
            ...remoteRoom,
            floor: resolvedRemoteFloor,
          };
        }

        const currHasData = Boolean(
          (currRoom.name && currRoom.name.trim() !== '') ||
            (currRoom.phone && currRoom.phone.trim() !== '') ||
            currRoom.isOccupied
        );
        const remoteHasData = Boolean(
          (remoteRoom.name && remoteRoom.name.trim() !== '') ||
            (remoteRoom.phone && remoteRoom.phone.trim() !== '') ||
            remoteRoom.isOccupied
        );

        if (currHasData && !remoteHasData) {
          return { ...currRoom, floor: Number(currRoom.floor) || ROOM_FLOOR_MAP[currRoom.no] || 2 };
        }
        if (!currHasData && remoteHasData) {
          return { ...remoteRoom, floor: resolvedRemoteFloor };
        }
        if (currHasData && remoteHasData) {
          if (authoritativeRemote) {
            return {
              ...currRoom,
              ...remoteRoom,
              floor: resolvedRemoteFloor,
              name: remoteRoom.name || currRoom.name,
              phone: remoteRoom.phone !== undefined ? remoteRoom.phone : currRoom.phone,
              rent: remoteRoom.rent ?? currRoom.rent,
              rate: remoteRoom.rate ?? currRoom.rate,
            };
          }
          return {
            ...remoteRoom,
            floor: Number(currRoom.floor) || resolvedRemoteFloor,
            name: currRoom.name || remoteRoom.name,
            phone: currRoom.phone || remoteRoom.phone,
            rent: currRoom.rent || remoteRoom.rent,
            rate: currRoom.rate || remoteRoom.rate,
            isOccupied: currRoom.isOccupied || remoteRoom.isOccupied,
            notes: currRoom.notes || remoteRoom.notes,
          };
        }
        if (authoritativeRemote) {
          return {
            ...currRoom,
            ...remoteRoom,
            floor: resolvedRemoteFloor,
          };
        }
        return {
          ...remoteRoom,
          floor: Number(currRoom.floor) || resolvedRemoteFloor,
          rent: currRoom.rent || remoteRoom.rent,
          rate: currRoom.rate || remoteRoom.rate,
        };
      });

      const billMap = new Map<string, BillRecord>();
      if (authoritativeRemote) {
        (current.bills || []).forEach((b) => billMap.set(b.id, b));
        (remote.bills || []).forEach((b) => billMap.set(b.id, b));
      } else {
        (remote.bills || []).forEach((b) => billMap.set(b.id, b));
        (current.bills || []).forEach((b) => billMap.set(b.id, b));
      }

      const sharedMap = new Map<string, JointMeterRecord>();
      if (authoritativeRemote) {
        (current.shared || []).forEach((s) => sharedMap.set(s.id, s));
        (remote.shared || []).forEach((s) => sharedMap.set(s.id, s));
      } else {
        (remote.shared || []).forEach((s) => sharedMap.set(s.id, s));
        (current.shared || []).forEach((s) => sharedMap.set(s.id, s));
      }

      const approvalMap = new Map<number, any>();
      (remote.loginApprovals || []).forEach((a) => approvalMap.set(Number(a.roomNo), a));
      (current.loginApprovals || []).forEach((a) => {
        const existing = approvalMap.get(Number(a.roomNo));
        if (!existing || (a.updatedAt && (!existing.updatedAt || a.updatedAt > existing.updatedAt))) {
          approvalMap.set(Number(a.roomNo), a);
        }
      });

      const paymentMap = new Map<string, PaymentRecord>();
      if (authoritativeRemote) {
        (current.payments || []).forEach((p) => paymentMap.set(p.id, p));
        (remote.payments || []).forEach((p) => paymentMap.set(p.id, p));
      } else {
        (remote.payments || []).forEach((p) => paymentMap.set(p.id, p));
        (current.payments || []).forEach((p) => paymentMap.set(p.id, p));
      }

      const complaintMap = new Map<string, ComplaintRecord>();
      (current.complaints || []).forEach((c) => complaintMap.set(c.id, c));
      (remote.complaints || []).forEach((c) => {
        const existing = complaintMap.get(c.id);
        if (!existing || (c.updatedAt && (!existing.updatedAt || c.updatedAt >= existing.updatedAt))) {
          complaintMap.set(c.id, c);
        }
      });
      const mergedComplaints = Array.from(complaintMap.values()).sort((a, b) =>
        (b.createdAt || '').localeCompare(a.createdAt || '')
      );

      return {
        rooms: mergedRooms,
        bills: Array.from(billMap.values()),
        shared: Array.from(sharedMap.values()),
        payments: Array.from(paymentMap.values()),
        loginApprovals: Array.from(approvalMap.values()).sort((a, b) => a.roomNo - b.roomNo),
        complaints: mergedComplaints,
        lastUpdated: remote.lastUpdated || current.lastUpdated,
        settings: authoritativeRemote
          ? {
              ...DEFAULT_SETTINGS,
              ...(current.settings || {}),
              ...(remote.settings || {}),
              buildingName: remote.settings?.buildingName || 'আলম খান বিল্ডিং',
              landlordName: 'হৃদয়',
              landlordTitle:
                remote.settings?.landlordTitle && !String(remote.settings.landlordTitle).includes('পরিচালক')
                  ? remote.settings.landlordTitle
                  : 'কর্তৃপক্ষ',
            }
          : {
              ...DEFAULT_SETTINGS,
              ...(remote.settings || {}),
              ...(current.settings || {}),
              buildingName: 'আলম খান বিল্ডিং',
              landlordName: 'হৃদয়',
              landlordTitle: 'কর্তৃপক্ষ',
            },
      };
    },
    []
  );

  // Instant Real-Time SSE Broadcast Applier
  const applyRemoteDatabaseUpdate = useCallback(
    (remoteDb: AppDatabase) => {
      if (authSession.role === 'tenant' && authSession.roomNo) {
        const scoped = sanitizeDbForTenantView(remoteDb, authSession.roomNo);
        setDatabase(scoped);
        return;
      }
      setDatabase((prev) => {
        const merged = mergeDatabaseSafely(prev, remoteDb, true);
        if (isMainAdmin) {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
            localStorage.setItem('alam_khan_permanent_db', JSON.stringify(merged));
            localStorage.setItem('alam_khan_permanent_rooms', JSON.stringify(merged.rooms));
          } catch {}
        }
        return merged;
      });
    },
    [mergeDatabaseSafely, isMainAdmin, authSession.role, authSession.roomNo]
  );

  // Instant Real-Time Firestore Snapshot Applier (Admin & Approved Tenant)
  const applyPartialFirestoreUpdate = useCallback(
    (partial: Partial<AppDatabase>) => {
      setDatabase((prev) => {
        const baseRooms = getFresh35Rooms();
        const nextRooms = partial.rooms
          ? baseRooms.map((base) => {
              const found = partial.rooms!.find((r) => Number(r.no) === base.no);
              return found ? { ...base, ...found, floor: Number(found.floor) || ROOM_FLOOR_MAP[base.no] || 2 } : base;
            })
          : prev.rooms;

        const nextDb: AppDatabase = {
          ...prev,
          rooms: nextRooms,
          shared: partial.shared !== undefined ? partial.shared : prev.shared,
          bills: partial.bills !== undefined ? partial.bills : prev.bills,
          payments: partial.payments !== undefined ? partial.payments : prev.payments,
          complaints: partial.complaints !== undefined ? partial.complaints : prev.complaints,
          loginApprovals:
            partial.loginApprovals !== undefined ? partial.loginApprovals : prev.loginApprovals,
          settings: partial.settings
            ? {
                ...DEFAULT_SETTINGS,
                ...prev.settings,
                ...partial.settings,
              }
            : prev.settings,
          lastUpdated: partial.lastUpdated || new Date().toISOString(),
        };

        const finalDb =
          authSession.role === 'tenant' && authSession.roomNo
            ? sanitizeDbForTenantView(nextDb, authSession.roomNo)
            : nextDb;

        if (isMainAdmin) {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(finalDb));
            localStorage.setItem('alam_khan_permanent_db', JSON.stringify(finalDb));
            localStorage.setItem('alam_khan_permanent_rooms', JSON.stringify(finalDb.rooms));
          } catch {}
        }

        return finalDb;
      });
    },
    [isMainAdmin, authSession.role, authSession.roomNo]
  );

  useEffect(() => {
    remoteMergeRef.current = applyRemoteDatabaseUpdate;
  }, [applyRemoteDatabaseUpdate]);

  useEffect(() => {
    partialFirestoreRef.current = applyPartialFirestoreUpdate;
  }, [applyPartialFirestoreUpdate]);

  useEffect(() => {
    migrationToastRef.current = (mig) => {
      if (mig.migrated) {
        showToast(
          `পুরোনো ডেটা যাচাই সম্পন্ন: ${mig.addedRooms} রুম ও ${mig.addedBills} বিল Firestore ক্লাউডে নিরাপদে সিঙ্ক হয়েছে!`,
          'success'
        );
      }
    };
  }, []);

  // Immediately restore saved local database when Admin or Tenant logs in (handles static hosting/APK/offline smoothly)
  useEffect(() => {
    if (!authSession.isLoggedIn) return;
    const storedDb = loadStoredPermanentDatabase();
    if (!storedDb) return;

    if (authSession.role === 'admin') {
      setDatabase((prev) => mergeDatabaseSafely(prev, storedDb, false));
    } else if (authSession.role === 'tenant' && authSession.roomNo) {
      const scoped = sanitizeDbForTenantView(storedDb, authSession.roomNo);
      setDatabase((prev) => mergeDatabaseSafely(prev, scoped, false));
    }
  }, [authSession.isLoggedIn, authSession.role, authSession.roomNo, mergeDatabaseSafely]);

  // Initial server fetch on mount / login (authoritative merge + push local if main admin and server empty)
  useEffect(() => {
    let isMounted = true;
    lastForegroundSyncRef.current = Date.now();
    fetchLatestDatabase().then((cloudDb) => {
      if (isMounted && cloudDb) {
        if (authSession.role === 'tenant' && authSession.roomNo) {
          setDatabase(sanitizeDbForTenantView(cloudDb, authSession.roomNo));
          return;
        }
        if (authSession.role === 'shared_admin') {
          setDatabase((prev) => mergeDatabaseSafely(prev, cloudDb, true));
          return;
        }
        setDatabase((prev) => {
          const merged = mergeDatabaseSafely(prev, cloudDb, true);
          if (isMainAdmin) {
            try {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
              localStorage.setItem('alam_khan_permanent_db', JSON.stringify(merged));
              localStorage.setItem('alam_khan_permanent_rooms', JSON.stringify(merged.rooms));
            } catch {}
          }

          const localHasNames = prev.rooms.some((r) => r.name && r.name.trim());
          const cloudHasNames = cloudDb.rooms?.some((r) => r.name && r.name.trim());
          if (isMainAdmin && localHasNames && !cloudHasNames) {
            saveDatabaseOnline(merged);
          }
          return merged;
        });
      }
    });

    return () => {
      isMounted = false;
    };
  }, [fetchLatestDatabase, mergeDatabaseSafely, saveDatabaseOnline, isMainAdmin, authSession.isLoggedIn, authSession.role, authSession.roomNo]);

  // Sync on app foreground / focus / network reconnect
  useEffect(() => {
    const syncNow = (force = false) => {
      const nowMs = Date.now();
      if (!force && nowMs - lastForegroundSyncRef.current < 8000) return;
      lastForegroundSyncRef.current = nowMs;
      fetchLatestDatabase().then((cloudDb) => {
        if (cloudDb && cloudDb.rooms && cloudDb.rooms.length > 0) {
          applyRemoteDatabaseUpdate(cloudDb);
        }
      });
    };

    const handleFocus = () => syncNow(false);
    const handleOnline = () => syncNow(true);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncNow(false);
      }
    };

    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    const interval = setInterval(() => syncNow(false), 45000);

    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(interval);
    };
  }, [fetchLatestDatabase, applyRemoteDatabaseUpdate]);

  // Save full local backup ONLY during Main Admin session (never let shared_admin/tenant/guest view overwrite full backup)
  useEffect(() => {
    if (!isMainAdmin) {
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(database));
      localStorage.setItem('alam_khan_permanent_db', JSON.stringify(database));
      localStorage.setItem('alam_khan_permanent_rooms', JSON.stringify(database.rooms));
    } catch (e) {
      console.error('Failed to save to localStorage:', e);
    }
  }, [database, isMainAdmin]);

  // Helper to commit changes locally and push to Firebase Firestore (+ optional Express mirror)
  // GUARANTEE: ONLY Main Admin updates propagate immediately & permanently!
  const commitAndSync = async (
    updater: (prev: AppDatabase) => AppDatabase,
    actionName?: string,
    granularity?: NonNullable<Parameters<typeof saveDatabaseOnline>[1]>['granularity']
  ) => {
    if (!isMainAdmin) {
      showToast('শুধু দর্শন (Read-Only) মোডে কোনো পরিবর্তন সংরক্ষণ করা যাবে না।', 'error');
      return;
    }

    const baseNext = updater(database);
    const nextDb: AppDatabase = {
      ...baseNext,
      lastUpdated: new Date().toISOString(),
    };

    // 1. Synchronously update state
    setDatabase(nextDb);

    // 2. Synchronously write to localStorage backup keys ONLY for authenticated Main Admin
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextDb));
      localStorage.setItem('alam_khan_permanent_db', JSON.stringify(nextDb));
      localStorage.setItem('alam_khan_permanent_rooms', JSON.stringify(nextDb.rooms));
    } catch (e) {
      console.error('LocalStorage write error:', e);
    }

    // 3. Asynchronously push to Firestore (+ Express mirror if available)
    saveDatabaseOnline(nextDb, { allowFullRoomUpdate: true, granularity }).then((res) => {
      if (res.success) {
        if (actionName) {
          showToast(`${actionName} সংরক্ষিত হয়েছে!`, 'success');
        }
      } else if (res.error) {
        showToast(res.error, 'error');
      }
    });
  };

  // Handler: Save or Update Single Room
  const handleSaveRoom = (updatedRoom: Room) => {
    commitAndSync(
      (prev) => {
        const exists = prev.rooms.some((r) => r.id === updatedRoom.id || r.no === updatedRoom.no);
        let newRooms: Room[];
        if (exists) {
          newRooms = prev.rooms.map((r) =>
            r.id === updatedRoom.id || r.no === updatedRoom.no ? updatedRoom : r
          );
        } else {
          newRooms = [...prev.rooms, updatedRoom];
        }
        return { ...prev, rooms: newRooms };
      },
      `রুম ${updatedRoom.no} আপডেট`,
      { type: 'room', room: updatedRoom }
    );
  };

  // Handler: Batch Save All Rooms
  const handleBatchSaveRooms = (updatedRooms: Room[]) => {
    commitAndSync(
      (prev) => ({
        ...prev,
        rooms: updatedRooms,
      }),
      'সকল রুম সফলভাবে আপডেট',
      { type: 'rooms', rooms: updatedRooms }
    );
  };

  // Handler: Delete/Clear Room Tenant
  const handleDeleteRoomTenant = (roomId: string) => {
    const room = database.rooms.find((r) => r.id === roomId);
    const clearedRoom: Room | undefined = room
      ? { ...room, name: '', phone: '', isOccupied: false, notes: '' }
      : undefined;
    commitAndSync(
      (prev) => ({
        ...prev,
        rooms: prev.rooms.map((r) =>
          r.id === roomId
            ? { ...r, name: '', phone: '', isOccupied: false, notes: '' }
            : r
        ),
      }),
      room ? `রুম ${room.no} এর ভাড়াটিয়া তথ্য অপসারণ` : 'ভাড়াটিয়া তথ্য অপসারিত',
      clearedRoom ? { type: 'room', room: clearedRoom } : undefined
    );
  };

  // Handler: Save Dining Sub-Meter Record
  const handleSaveShared = (record: JointMeterRecord) => {
    commitAndSync(
      (prev) => {
        const idx = prev.shared.findIndex((s) => s.id === record.id);
        let newShared: JointMeterRecord[];
        if (idx >= 0) {
          newShared = [...prev.shared];
          newShared[idx] = record;
        } else {
          newShared = [record, ...prev.shared];
        }
        return { ...prev, shared: newShared };
      },
      'ডাইনিং সাবমিটার রিডিং',
      { type: 'shared', record }
    );
  };

  // Handler: Delete Dining Sub-Meter Record
  const handleDeleteShared = (id: string) => {
    commitAndSync(
      (prev) => ({
        ...prev,
        shared: prev.shared.filter((s) => s.id !== id),
      }),
      'ডাইনিং মিটার রেকর্ড অপসারিত',
      { type: 'delete-shared', id }
    );
  };

  // Handler: Save or Update Monthly Bill
  const handleSaveBill = (bill: BillRecord) => {
    commitAndSync(
      (prev) => {
        const idx = prev.bills.findIndex((b) => b.id === bill.id);
        let newBills: BillRecord[];
        if (idx >= 0) {
          newBills = [...prev.bills];
          newBills[idx] = bill;
        } else {
          newBills = [bill, ...prev.bills];
        }
        return { ...prev, bills: newBills };
      },
      `রুম ${bill.roomNo} এর বিল`,
      { type: 'bill', bill }
    );
  };

  // Handler: Unit-Wise Separate Billing Batch Save (Admin)
  const handleSaveBillsBatch = (newBills: BillRecord[]) => {
    commitAndSync(
      (prev) => {
        const billMap = new Map<string, BillRecord>();
        prev.bills.forEach((b) => billMap.set(b.id, b));
        newBills.forEach((b) => billMap.set(b.id, b));
        return { ...prev, bills: Array.from(billMap.values()) };
      },
      `ইউনিট ভিত্তিক ${newBills.length}টি আলাদা বিল`,
      { type: 'bills', bills: newBills }
    );
  };

  // Handler: Delete Monthly Bill
  const handleDeleteBill = (billId: string) => {
    commitAndSync(
      (prev) => ({
        ...prev,
        bills: prev.bills.filter((b) => b.id !== billId),
      }),
      'বিল অপসারিত',
      { type: 'delete-bill', billId }
    );
  };

  // Handler: Submit Tenant Complaint / Help Desk Message
  const handleSubmitComplaint = async (
    payload: Omit<ComplaintRecord, 'id' | 'status' | 'createdAt' | 'updatedAt'>
  ) => {
    const res = await submitComplaint(payload);
    if (res.success) {
      setDatabase((prev) => ({
        ...prev,
        complaints: res.complaints || [res.complaint!, ...(prev.complaints || [])],
      }));
      showToast(
        res.offline
          ? 'অফলাইন মোডে অভিযোগ সংরক্ষিত হয়েছে।'
          : 'আপনার অভিযোগ / বার্তা এডমিন (হৃদয়)-এর কাছে পাঠানো হয়েছে!',
        'success'
      );
    }
  };

  // Handler: Admin Reply / Status Update on Complaint
  const handleReplyComplaint = async (
    id: string,
    status: 'pending' | 'in_progress' | 'resolved',
    adminReply?: string
  ) => {
    const res = await replyComplaint(id, status, adminReply, database.complaints || []);
    if (res.success && res.complaints) {
      setDatabase((prev) => ({
        ...prev,
        complaints: res.complaints,
      }));
      showToast('অভিযোগের উত্তর ও অবস্থা আপডেট হয়েছে!', 'success');
    } else if (res.error) {
      showToast(res.error, 'error');
    }
  };

  // Handler: Update Payment in Receipt modal
  const handleUpdatePayment = (billId: string, paidAmount: number) => {
    const targetBill = database.bills.find((b) => b.id === billId);
    const updatedBillForSync: BillRecord | undefined = targetBill
      ? (() => {
          const newPaid = Math.max(0, paidAmount);
          const newDue = Math.max(0, targetBill.total - newPaid);
          return { ...targetBill, paid: newPaid, due: newDue };
        })()
      : undefined;

    commitAndSync(
      (prev) => ({
        ...prev,
        bills: prev.bills.map((b) => {
          if (b.id === billId) {
            const newPaid = Math.max(0, paidAmount);
            const newDue = Math.max(0, b.total - newPaid);
            const updated = { ...b, paid: newPaid, due: newDue };
            if (activeReceiptBill && activeReceiptBill.id === billId) {
              setActiveReceiptBill(updated);
            }
            return updated;
          }
          return b;
        }),
      }),
      'জমা টাকা আপডেট',
      updatedBillForSync ? { type: 'bill', bill: updatedBillForSync } : undefined
    );
  };

  // Handler: Reset All Balances & Bills to 0 for a fresh start (opens inline confirmation modal)
  const handleResetAllToZero = () => {
    if (!isMainAdmin) {
      handleOpenAdminLogin();
      showToast('শুধুমাত্র কর্তৃপক্ষ হৃদয় ডাটাবেজ রিসেট করতে পারবেন।', 'error');
      return;
    }
    setShowResetConfirmModal(true);
  };

  const confirmExecuteResetAllToZero = async () => {
    const fresh = getFreshEmptyDatabase();
    commitAndSync(() => fresh, 'সকল টাকার অংক শূন্য (০)', { type: 'reset-all' });
    try {
      localStorage.removeItem('house35_joint_meter_v2');
      localStorage.removeItem('house35_joint_meter_v1');
    } catch {}
    setShowResetConfirmModal(false);
  };

  // Handler: Quick action to open new bill
  const handleOpenNewBill = (roomNo?: number) => {
    if (roomNo) {
      setDefaultBillingRoomNo(roomNo);
    }
    setActiveTab('bills');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-slate-100/70 text-slate-900 flex flex-col font-sans">
      
      {/* Top Bar Header */}
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenNewBill={() => handleOpenNewBill()}
        onOpenSettings={() => setShowSettingsBackup(true)}
        onOpenInstall={() => setShowInstallModal(true)}
        onOpenShare={() => setShowShareModal(true)}
        onOpenHelp={() => setShowHelpModal(true)}
        pendingComplaintsCount={pendingComplaintsCount}
        onOpenAdminLogin={handleOpenAdminLogin}
        onOpenUserLogin={handleOpenUserLogin}
        onLogoutAdmin={() => {
          logoutAdmin();
          setDatabase(getFreshEmptyDatabase());
        }}
        onLogoutUser={() => {
          logoutUser();
          setDatabase(getFreshEmptyDatabase());
        }}
        authSession={authSession}
        buildingName={database.settings.buildingName}
        landlordName={database.settings.landlordName}
        landlordTitle={
          database.settings.landlordTitle && !database.settings.landlordTitle.includes('পরিচালক')
            ? database.settings.landlordTitle
            : 'কর্তৃপক্ষ'
        }
        isOwner={isMainAdmin}
        isSyncing={isSyncing}
      />

      {/* Sync Toast Notification */}
      {syncToast && (
        <div className="fixed bottom-5 right-5 z-50 animate-bounce">
          <div
            className={`px-4 py-2.5 rounded-xl shadow-lg border text-xs font-semibold flex items-center gap-2 ${
              syncToast.type === 'success'
                ? 'bg-emerald-900 text-emerald-100 border-emerald-600'
                : syncToast.type === 'error'
                ? 'bg-rose-900 text-rose-100 border-rose-600'
                : 'bg-slate-900 text-slate-100 border-slate-700'
            }`}
          >
            {syncToast.type === 'success' ? (
              <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : syncToast.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            ) : (
              <RefreshCw className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
            )}
            <span>{syncToast.message}</span>
          </div>
        </div>
      )}

      {/* Offline / Pending Sync / App Update Indicator Banner */}
      <OfflineSyncBanner
        isOnline={isOnline}
        isSyncing={isSyncing}
        pendingSyncCount={pendingSyncCount}
        onSyncNow={syncPendingNow}
      />

      {/* Main Viewport */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex-1 w-full no-print">
        {activeTab === 'dashboard' && (
          <DashboardView
            rooms={database.rooms}
            bills={database.bills}
            shared={database.shared}
            settings={database.settings}
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
            onOpenNewBill={handleOpenNewBill}
            onOpenNewShared={() => {
              setActiveTab('shared');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onViewReceipt={(b) => setActiveReceiptBill(b)}
            onOpenBatchPrint={() => setShowBatchPrint(true)}
            onOpenMonthlyUtilitySheet={() => setShowMonthlyUtilitySheet(true)}
            onNavigateTab={setActiveTab}
            onOpenBulkRoomUpdate={(targetNo) => {
              setTargetBulkRoomNo(targetNo);
              setShowBulkRoomModal(true);
            }}
            onQuickEditRoom={(room) => setQuickEditRoom(room)}
            onOpenInstall={() => setShowInstallModal(true)}
            onResetAllToZero={handleResetAllToZero}
            isOwner={isMainAdmin}
            onOpenShare={() => setShowShareModal(true)}
            onOpenAdminLogin={handleOpenAdminLogin}
            onOpenUserLogin={handleOpenUserLogin}
            onLogoutAdmin={() => {
              logoutAdmin();
              setDatabase(getFreshEmptyDatabase());
            }}
            onLogoutUser={() => {
              logoutUser();
              setDatabase(getFreshEmptyDatabase());
            }}
            authSession={authSession}
            onOpenPayBill={handleOpenPayBill}
            loginApprovals={database.loginApprovals || []}
            onApproveTenant={handleApproveTenant}
            onOpenApprovalsPanel={handleOpenApprovalsPanel}
            onOpenHelp={() => setShowHelpModal(true)}
            onOpenSettings={() => {
              if (isMainAdmin) setShowSettingsBackup(true);
            }}
            pendingComplaintsCount={pendingComplaintsCount}
          />
        )}

        {activeTab === 'rooms' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <RoomManager
              rooms={database.rooms}
              bills={database.bills}
              settings={database.settings}
              onSaveRoom={handleSaveRoom}
              onDeleteRoomTenant={handleDeleteRoomTenant}
              onOpenNewBill={handleOpenNewBill}
              isOwner={isMainAdmin}
              onOpenAdminPin={handleOpenAdminLogin}
              authSession={authSession}
            />
          </Suspense>
        )}

        {activeTab === 'directory' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <RoomDirectoryView
              rooms={database.rooms}
              settings={database.settings}
              authSession={authSession}
              isOwner={isMainAdmin}
              tenantPinStatuses={tenantPinStatuses}
              onSaveRoom={handleSaveRoom}
              onSetTenantPin={setTenantRoomPin}
              onRevokeTenantPin={revokeTenantRoomPin}
              onToast={showToast}
            />
          </Suspense>
        )}

        {activeTab === 'admin-share' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <AdminSharePanel
              sharedAdmins={sharedAdmins}
              isMainAdmin={isMainAdmin}
              onRefresh={refreshAccessManagementData}
              onCreateSharedAdmin={createSharedAdmin}
              onUpdateStatus={updateSharedAdminStatus}
              onResetPin={resetSharedAdminPin}
              onToast={showToast}
            />
          </Suspense>
        )}

        {activeTab === 'shared' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <JointMeterManager
              shared={database.shared}
              settings={database.settings}
              selectedMonth={selectedMonth}
              onSaveShared={handleSaveShared}
              onDeleteShared={handleDeleteShared}
              isOwner={isMainAdmin}
              onOpenAdminPin={handleOpenAdminLogin}
            />
          </Suspense>
        )}

        {activeTab === 'bills' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <BillingManager
              rooms={database.rooms}
              bills={database.bills}
              shared={database.shared}
              settings={database.settings}
              selectedMonth={selectedMonth}
              defaultRoomNo={defaultBillingRoomNo}
              onSaveBill={handleSaveBill}
              onSaveBillsBatch={handleSaveBillsBatch}
              onDeleteBill={handleDeleteBill}
              onViewReceipt={(b) => setActiveReceiptBill(b)}
              onOpenMonthlyUtilitySheet={() => setShowMonthlyUtilitySheet(true)}
              isOwner={isMainAdmin}
              onOpenAdminPin={handleOpenAdminLogin}
              authSession={authSession}
            />
          </Suspense>
        )}
      </main>

      {/* Modals */}
      <Suspense fallback={<ModalLoadingFallback />}>
        {showBulkRoomModal && isMainAdmin && (
          <BulkRoomUpdateModal
            rooms={database.rooms}
            settings={database.settings}
            initialSelectedRoomNo={targetBulkRoomNo}
            onSaveRooms={handleBatchSaveRooms}
            onClose={() => {
              setShowBulkRoomModal(false);
              setTargetBulkRoomNo(undefined);
            }}
          />
        )}

        {quickEditRoom && isMainAdmin && (
          <QuickRoomEditModal
            room={quickEditRoom}
            settings={database.settings}
            onSaveRoom={handleSaveRoom}
            onClose={() => setQuickEditRoom(null)}
          />
        )}

        {activeReceiptBill && (
          <ReceiptModal
            bill={activeReceiptBill}
            room={database.rooms.find((r) => r.id === activeReceiptBill.roomId)}
            shared={database.shared}
            settings={database.settings}
            onClose={() => setActiveReceiptBill(null)}
            onUpdatePayment={handleUpdatePayment}
            isOwner={isMainAdmin}
          />
        )}

        {showBatchPrint && isMainAdmin && (
          <BatchPrintModal
            bills={database.bills}
            shared={database.shared}
            settings={database.settings}
            selectedMonth={selectedMonth}
            isOwner={isMainAdmin}
            onClose={() => setShowBatchPrint(false)}
          />
        )}

        {showMonthlyUtilitySheet && (
          <MonthlyUtilitySheetModal
            rooms={database.rooms}
            bills={database.bills}
            settings={database.settings}
            selectedMonth={selectedMonth}
            isOwner={isMainAdmin}
            onOpenAdminPin={handleOpenAdminLogin}
            onClose={() => setShowMonthlyUtilitySheet(false)}
          />
        )}

        {showSettingsBackup && isMainAdmin && (
          <BackupModal
            database={database}
            onRestoreDatabase={(newDb) => {
              commitAndSync(() => newDb, 'ডাটাবেজ রিস্টোর', { type: 'full' });
            }}
            onUpdateSettings={(newSettings) => {
              commitAndSync((prev) => ({ ...prev, settings: newSettings }), 'সেটিংস আপডেট', {
                type: 'settings',
                settings: newSettings,
              });
            }}
            onClose={() => setShowSettingsBackup(false)}
            onResetAllToZero={handleResetAllToZero}
            isOwner={isMainAdmin}
            onSyncNow={syncPendingNow}
            onOpenAdminPin={handleOpenAdminLogin}
            firebaseConnected={firebaseConnected}
            firebaseUserEmail={firebaseUser?.email}
            isFirebaseAdmin={isFirebaseAdmin}
            onMigrateLegacyToCloud={async () => {
              const res = await runLegacyMigrationToFirestore(database);
              if (!res) {
                return {
                  success: false,
                  message: 'আগে Google ও পিন দিয়ে এডমিন ক্লাউড সংযোগ করুন।',
                };
              }
              return {
                success: true,
                message: res.migrated
                  ? `যাচাই ও মাইগ্রেশন সফল (${res.addedRooms} রুম, ${res.addedBills} বিল, ${res.addedShared} ডাইনিং মিটার যুক্ত হয়েছে)!`
                  : 'পুরোনো ডেটা যাচাই সম্পন্ন — সব তথ্য আগেই Firestore ক্লাউডে নিরাপদে রয়েছে!',
              };
            }}
          />
        )}
      </Suspense>

      {showResetConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-rose-200 p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-bold text-sm text-slate-900">
                  সকল হিসাব শূন্য (০) করবেন?
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  আপনি কি নিশ্চিত যে সকল বিল, মিটার রিডিং ও টাকার হিসাব শূন্য (০) করে সম্পূর্ণ নতুন করে শুরু করতে চান? চাইলে আগে একটি ব্যাকআপ সেভ করে নিতে পারেন।
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold"
              >
                বাতিল
              </button>
              <button
                type="button"
                onClick={confirmExecuteResetAllToZero}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold"
              >
                হ্যাঁ, শূন্য (০) করুন
              </button>
            </div>
          </div>
        </div>
      )}

      <Suspense fallback={<ModalLoadingFallback />}>
        {showInstallModal && (
          <InstallAppModal onClose={() => setShowInstallModal(false)} />
        )}

        {showShareModal && (
          <ShareAppModal
            isOpen={showShareModal}
            onClose={() => setShowShareModal(false)}
            buildingName={database.settings.buildingName}
            landlordName={database.settings.landlordName}
            landlordTitle={
              database.settings.landlordTitle && !database.settings.landlordTitle.includes('পরিচালক')
                ? database.settings.landlordTitle
                : 'কর্তৃপক্ষ'
            }
          />
        )}

        {showAuthModal && (
          <AuthModal
            isOpen={showAuthModal}
            onClose={() => setShowAuthModal(false)}
            authSession={authSession}
            rooms={database.rooms}
            loginApprovals={database.loginApprovals || []}
            isOnline={isOnline}
            firebaseUser={firebaseUser}
            isFirebaseAdmin={isFirebaseAdmin}
            firebaseConnected={firebaseConnected}
            hasCloudPinConfigured={cloudPinConfig === undefined ? null : Boolean(cloudPinConfig)}
            authDiagnostic={authDiagnostic}
            onClearAuthDiagnostic={clearAuthDiagnostic}
            onConnectAdminGoogle={connectAdminGoogle}
            onConnectAdminGoogleRedirect={connectAdminGoogleRedirect}
            onSetupAdminPin={setupAdminPin}
            onDisconnectCloud={disconnectCloudAccount}
            loginAdmin={loginAdmin}
            logoutAdmin={() => {
              logoutAdmin();
              setDatabase(getFreshEmptyDatabase());
            }}
            loginSharedAdmin={loginSharedAdmin}
            loginTenant={loginTenant}
            loginTenantPin={loginTenantPin}
            onOpenAdminSharePanel={() => {
              setShowAuthModal(false);
              setActiveTab('admin-share');
            }}
            loginUser={loginUser}
            logoutUser={() => {
              logoutUser();
              setDatabase(getFreshEmptyDatabase());
            }}
            changeAdminPin={changeAdminPin}
            onApproveTenant={handleApproveTenant}
            onUpdateApprovalsLocal={(approvals) =>
              setDatabase((prev) => ({ ...prev, loginApprovals: approvals }))
            }
            initialTab={authModalTab}
            onSuccessToast={(msg) => showToast(msg, 'success')}
            onOpenHelp={() => setShowHelpModal(true)}
          />
        )}

        {showHelpModal && (
          <HelpComplaintModal
            isOpen={showHelpModal}
            onClose={() => setShowHelpModal(false)}
            authSession={authSession}
            isOwner={isMainAdmin}
            rooms={database.rooms}
            complaints={database.complaints || []}
            settings={database.settings}
            onSubmitComplaint={handleSubmitComplaint}
            onReplyComplaint={handleReplyComplaint}
            onOpenUserLogin={() => {
              setShowHelpModal(false);
              handleOpenUserLogin();
            }}
          />
        )}

        {showPayModal && payModalRoom && (
          <PayBillModal
            isOpen={showPayModal}
            onClose={() => {
              setShowPayModal(false);
              setPayModalRoom(null);
              setPayModalBill(null);
            }}
            room={payModalRoom}
            bill={payModalBill}
            settings={database.settings}
            selectedMonth={selectedMonth}
            onSubmitPayment={handlePaymentSubmit}
          />
        )}
      </Suspense>

      {/* Footer */}
      <footer className="no-print mt-auto py-5 border-t border-slate-200 bg-white text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-700">{database.settings.buildingName}</span>
            <span>·</span>
            <span>
              {database.settings.landlordTitle && !database.settings.landlordTitle.includes('পরিচালক')
                ? database.settings.landlordTitle
                : 'কর্তৃপক্ষ'}: {database.settings.landlordName}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span>২য়–৭ম তলার ৩৫টি রুমের লাইভ ভাড়া ও ডাইনিং বিদ্যুৎ সফটওয়্যার</span>
            <button
              onClick={() => setShowHelpModal(true)}
              className="text-emerald-700 hover:underline font-bold"
            >
              ২৪/৭ হেল্প ও অভিযোগ
            </button>
            <span>·</span>
            <button
              onClick={() => setShowShareModal(true)}
              className="text-sky-700 hover:underline font-semibold"
            >
              লাইভ শেয়ার
            </button>
            {isMainAdmin && (
              <>
                <span>·</span>
                <button
                  onClick={() => setShowSettingsBackup(true)}
                  className="text-blue-700 hover:underline font-medium"
                >
                  ব্যাকআপ ডাউনলোড
                </button>
              </>
            )}
          </div>
        </div>
      </footer>

    </div>
  );
}

