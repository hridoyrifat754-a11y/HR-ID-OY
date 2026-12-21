import { useState, useEffect, useCallback, useRef } from 'react';
import { onAuthStateChanged, getRedirectResult, signInWithPopup, signInWithRedirect, signOut, User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  ADMIN_GOOGLE_EMAIL,
  testFirestoreConnection,
  mapFirebaseAuthErrorBn,
} from '../firebase';
import {
  AdminPinConfigDoc,
  LegacyMigrationResult,
  TenantUserProfile,
  checkAndMigrateLegacyToFirestore,
  deleteBillFromFirestore,
  deleteSharedMeterFromFirestore,
  fetchAdminPinConfigFromFirestore,
  fetchTenantUserProfile,
  registerOrRequestTenantAccess,
  saveAdminPinConfigToFirestore,
  saveBillToFirestore,
  saveBillsBatchToFirestore,
  saveBuildingSettingsToFirestore,
  saveComplaintToFirestore,
  savePaymentToFirestore,
  saveRoomToFirestore,
  saveRoomsBatchToFirestore,
  saveSharedMeterToFirestore,
  subscribeAdminFirestoreRealtime,
  subscribeTenantFirestoreRealtime,
  syncFullDatabaseToFirestore,
  updateTenantApprovalInFirestore,
  verifyAdminAccount,
  verifyPinAgainstConfig,
} from '../services/firestoreService';
import {
  AppDatabase,
  AuthSession,
  BillRecord,
  BuildingSettings,
  ComplaintRecord,
  JointMeterRecord,
  PaymentRecord,
  Room,
  TenantLoginApproval,
} from '../types';
import { STORAGE_KEY, ROOM_FLOOR_MAP, toEnDigits } from '../constants';

const ADMIN_TOKEN_STORAGE_KEY = 'alam_khan_admin_token';
const ADMIN_PIN_CONFIG_STORAGE_KEY = 'alam_khan_admin_pin_config';
const LEGACY_ADMIN_PIN_KEY = 'alam_khan_admin_pin';
const LEGACY_VERIFIED_PIN_KEY = 'alam_khan_verified_admin_pin';
const LEGACY_PIN_HASH_KEY = 'alam_khan_admin_pin_hash';
const LEGACY_FIREBASE_HINT_KEY = 'alam_khan_firebase_admin_hint';
const TENANT_TOKEN_STORAGE_KEY = 'alam_khan_tenant_token';
const AUTH_SESSION_STORAGE_KEY = 'alam_khan_auth_session';
const APPROVALS_STORAGE_KEY = 'alam_khan_login_approvals';
const PENDING_SYNC_KEY = 'alam_khan_pending_firestore_sync';

function isJsonResponse(res: Response): boolean {
  const ct = res.headers.get('content-type') || '';
  return ct.toLowerCase().includes('application/json');
}

function isKnownStaticHost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname.toLowerCase();
  return (
    h.endsWith('.web.app') ||
    h.endsWith('.firebaseapp.com') ||
    h.endsWith('.vercel.app') ||
    h.endsWith('.netlify.app') ||
    h.endsWith('.pages.dev') ||
    h.endsWith('.github.io')
  );
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 5000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeDigits(str?: string): string {
  return toEnDigits(str || '').replace(/[^0-9]/g, '');
}

function readCachedDb(): AppDatabase | null {
  try {
    const raw =
      localStorage.getItem(STORAGE_KEY) ||
      localStorage.getItem('alam_khan_permanent_db');
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {}
  return null;
}

function readLocalPinConfig(): AdminPinConfigDoc | null {
  try {
    const raw = localStorage.getItem(ADMIN_PIN_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AdminPinConfigDoc;
      if (parsed?.pinSalt && parsed?.pinHash) return parsed;
    }
  } catch {}
  return null;
}

function writeLocalPinConfig(config: AdminPinConfigDoc) {
  try {
    localStorage.setItem(ADMIN_PIN_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {}
}

function readCachedApprovals(passed?: TenantLoginApproval[]): TenantLoginApproval[] {
  if (Array.isArray(passed) && passed.length > 0) return passed;
  try {
    const raw = localStorage.getItem(APPROVALS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  const db = readCachedDb();
  return Array.isArray(db?.loginApprovals) ? db.loginApprovals : [];
}

function writeCachedApprovals(approvals: TenantLoginApproval[]) {
  try {
    localStorage.setItem(APPROVALS_STORAGE_KEY, JSON.stringify(approvals));
    const db = readCachedDb();
    if (db) {
      const nextDb = { ...db, loginApprovals: approvals };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextDb));
      localStorage.setItem('alam_khan_permanent_db', JSON.stringify(nextDb));
    }
  } catch {}
}

function readPendingSyncCount(): number {
  try {
    const raw = localStorage.getItem(PENDING_SYNC_KEY);
    const n = Number(raw || 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writePendingSyncCount(count: number) {
  try {
    localStorage.setItem(PENDING_SYNC_KEY, String(Math.max(0, count)));
  } catch {}
}

function clearAuthOnlyKeys() {
  try {
    localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    localStorage.removeItem(TENANT_TOKEN_STORAGE_KEY);
    localStorage.removeItem(LEGACY_ADMIN_PIN_KEY);
    localStorage.removeItem(LEGACY_VERIFIED_PIN_KEY);
    localStorage.removeItem(LEGACY_FIREBASE_HINT_KEY);
  } catch {}
}

export interface TenantLoginResult {
  success: boolean;
  error?: string;
  user?: any;
  pendingApproval?: boolean;
  rejected?: boolean;
  offline?: boolean;
  needsGoogleSignIn?: boolean;
  updatedApprovals?: TenantLoginApproval[];
}

export interface AdminLoginResult {
  success: boolean;
  error?: string;
  offline?: boolean;
  needsPinSetup?: boolean;
  needsGoogleConnect?: boolean;
}

export function useCloudSync(
  onRealtimeUpdate?: (remoteDb: AppDatabase) => void,
  onPartialFirestoreUpdate?: (partial: Partial<AppDatabase>) => void,
  onMigrationComplete?: (result: LegacyMigrationResult) => void
) {
  const [adminPin, setAdminPin] = useState<string>('');
  const [adminToken, setAdminToken] = useState<string>(() => {
    try {
      return localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  // Firebase Auth & Firestore connectivity state
  const [firebaseAuthReady, setFirebaseAuthReady] = useState<boolean>(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isFirebaseAdmin, setIsFirebaseAdmin] = useState<boolean>(false);
  const [firebaseConnected, setFirebaseConnected] = useState<boolean>(false);
  const [cloudPinConfig, setCloudPinConfig] = useState<AdminPinConfigDoc | null | undefined>(() =>
    readLocalPinConfig() ?? undefined
  );
  const [tenantCloudProfile, setTenantCloudProfile] = useState<TenantUserProfile | null>(null);

  const [authSession, setAuthSession] = useState<AuthSession>(() => {
    try {
      const storedSession = localStorage.getItem(AUTH_SESSION_STORAGE_KEY);
      if (storedSession) {
        const parsed = JSON.parse(storedSession) as AuthSession;
        if (parsed && parsed.isLoggedIn) {
          const cleanTitle =
            parsed.title && !String(parsed.title).includes('পরিচালক')
              ? String(parsed.title).replace(/\s*\(Firebase Auth\)/gi, '').trim() || 'কর্তৃপক্ষ'
              : 'কর্তৃপক্ষ';
          return parsed.role === 'admin' ? { ...parsed, title: cleanTitle } : parsed;
        }
      }
    } catch (e) {
      console.error('Failed to parse auth session:', e);
    }
    return {
      isLoggedIn: false,
      role: 'guest',
      name: 'অতিথি দর্শক',
    };
  });

  const [isOwner, setIsOwner] = useState<boolean>(authSession.role === 'admin' && authSession.isLoggedIn);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() => readPendingSyncCount());

  const isSavingRef = useRef(false);
  const expressAvailableRef = useRef<boolean | null>(isKnownStaticHost() ? false : null);
  const inFlightFetchRef = useRef<Promise<AppDatabase | null> | null>(null);
  const fetchLatestRef = useRef<(() => Promise<AppDatabase | null>) | null>(null);
  const realtimeCallbackRef = useRef(onRealtimeUpdate);
  const partialFirestoreRef = useRef(onPartialFirestoreUpdate);
  const migrationCallbackRef = useRef(onMigrationComplete);
  const migrationRanForUidRef = useRef<string | null>(null);

  useEffect(() => {
    realtimeCallbackRef.current = onRealtimeUpdate;
  }, [onRealtimeUpdate]);

  useEffect(() => {
    partialFirestoreRef.current = onPartialFirestoreUpdate;
  }, [onPartialFirestoreUpdate]);

  useEffect(() => {
    migrationCallbackRef.current = onMigrationComplete;
  }, [onMigrationComplete]);

  // Remove insecure legacy plaintext PIN keys from localStorage on boot
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_ADMIN_PIN_KEY);
      localStorage.removeItem(LEGACY_VERIFIED_PIN_KEY);
      localStorage.removeItem(LEGACY_PIN_HASH_KEY);
      localStorage.removeItem(LEGACY_FIREBASE_HINT_KEY);
    } catch {}
  }, []);

  // Startup Firestore connectivity probe
  useEffect(() => {
    let active = true;
    testFirestoreConnection().then((res) => {
      if (!active) return;
      setFirebaseConnected(res.connected);
      if (res.quotaExceeded) {
        setSyncError('Firebase দৈনিক ফ্রি কোটা সীমা পূর্ণ হয়েছে।');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Complete mobile Google sign-in redirects and surface redirect failures.
  useEffect(() => {
    let active = true;
    getRedirectResult(auth).catch((err: unknown) => {
      if (!active) return;
      const mapped = mapFirebaseAuthErrorBn(err);
      const detail = err instanceof Error ? err.message : String(err);
      console.error('Google redirect sign-in diagnostic:', {
        code: (err as { code?: string })?.code || mapped.code,
        message: detail,
      });
      setSyncError(`${mapped.message} বিস্তারিত: ${detail.slice(0, 180)}`);
    });
    return () => {
      active = false;
    };
  }, []);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setIsFirebaseAdmin(false);
        setTenantCloudProfile(null);
        setCloudPinConfig(readLocalPinConfig() ?? null);
        setFirebaseAuthReady(true);
        return;
      }

      try {
        const adminOk = await verifyAdminAccount(user);
        setIsFirebaseAdmin(adminOk);
        if (adminOk) {
          try {
            const cfg = await fetchAdminPinConfigFromFirestore();
            setCloudPinConfig(cfg);
            if (cfg) writeLocalPinConfig(cfg);
          } catch {
            setCloudPinConfig(readLocalPinConfig() ?? null);
          }
        } else {
          const profile = await fetchTenantUserProfile(user.uid).catch(() => null);
          setTenantCloudProfile(profile);
        }
      } catch {
        // Fail closed: a matching email/provider alone is not enough.
        // Admin access requires successful Firestore-backed verification.
        setIsFirebaseAdmin(false);
        setFirebaseConnected(false);
      } finally {
        setFirebaseAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  const updatePendingCount = useCallback((next: number | ((prev: number) => number)) => {
    setPendingSyncCount((prev) => {
      const val = typeof next === 'function' ? next(prev) : next;
      const clamped = Math.max(0, val);
      writePendingSyncCount(clamped);
      return clamped;
    });
  }, []);

  const saveSession = useCallback((session: AuthSession) => {
    setAuthSession(session);
    try {
      localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {}
  }, []);

  useEffect(() => {
    setIsOwner(authSession.isLoggedIn && authSession.role === 'admin');
  }, [authSession]);

  // Browser online/offline listener
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const buildAdminHeaders = useCallback(
    (includeJsonContentType = true): Record<string, string> => {
      const headers: Record<string, string> = {};
      if (includeJsonContentType) headers['Content-Type'] = 'application/json';
      const token =
        adminToken ||
        (() => {
          try {
            return localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || '';
          } catch {
            return '';
          }
        })();
      if (token) headers['x-admin-token'] = token;
      if (adminPin) headers['x-admin-pin'] = adminPin;
      return headers;
    },
    [adminPin, adminToken]
  );

  // Safe initial migration & merge when Admin connects Firestore + unlocks PIN
  const runLegacyMigrationToFirestore = useCallback(
    async (explicitLocalDb?: AppDatabase | null): Promise<LegacyMigrationResult | null> => {
      if (!auth.currentUser || !isFirebaseAdmin) return null;
      setIsSyncing(true);
      try {
        let expressDb: AppDatabase | null = null;
        if (expressAvailableRef.current !== false) {
          try {
            const res = await fetchWithTimeout(
              '/api/database',
              { headers: buildAdminHeaders(false) },
              3500
            );
            if (isJsonResponse(res) && res.ok) {
              expressAvailableRef.current = true;
              const json = await res.json();
              if (json?.isOwner && json?.database?.rooms) {
                expressDb = json.database as AppDatabase;
              }
            } else {
              expressAvailableRef.current = false;
            }
          } catch {
            // Static host — no Express server
          }
        }

        const localDb = explicitLocalDb || readCachedDb();
        // Prefer Express DB if it has more data, else localDb; run migration sequentially if both exist
        let result = await checkAndMigrateLegacyToFirestore(localDb);
        if (expressDb) {
          result = await checkAndMigrateLegacyToFirestore(expressDb);
        }
        setFirebaseConnected(true);
        setSyncError(null);
        setLastUpdated(result.cloudDb.lastUpdated || new Date().toISOString());
        partialFirestoreRef.current?.(result.cloudDb);
        if (result.migrated) {
          migrationCallbackRef.current?.(result);
        }
        return result;
      } catch (err: any) {
        const msg = err?.message || '';
        if (msg.includes('Quota exceeded')) {
          setSyncError('Firebase দৈনিক ফ্রি কোটা সীমা পূর্ণ হয়েছে।');
        }
        return null;
      } finally {
        setIsSyncing(false);
      }
    },
    [buildAdminHeaders, isFirebaseAdmin]
  );

  // Real-time Firestore listener for Admin (all 35 rooms, bills, dining meters, payments, complaints, approvals, PIN lock)
  useEffect(() => {
    if (
      !firebaseAuthReady ||
      !firebaseUser ||
      !isFirebaseAdmin ||
      !authSession.isLoggedIn ||
      authSession.role !== 'admin'
    ) {
      return;
    }

    if (migrationRanForUidRef.current !== firebaseUser.uid) {
      migrationRanForUidRef.current = firebaseUser.uid;
      runLegacyMigrationToFirestore();
    }

    const unsub = subscribeAdminFirestoreRealtime(
      (partial) => {
        setFirebaseConnected(true);
        setSyncError(null);
        setLastUpdated(new Date().toISOString());
        partialFirestoreRef.current?.(partial);
      },
      (pinCfg) => {
        setCloudPinConfig(pinCfg);
        if (pinCfg) writeLocalPinConfig(pinCfg);
      },
      (errInfo) => {
        const msg = errInfo?.error || '';
        if (msg.includes('Quota exceeded')) {
          setSyncError('Firebase দৈনিক ফ্রি কোটা সীমা পূর্ণ হয়েছে।');
        } else if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
          setSyncError('Firestore অনুমতি পাওয়া যায়নি। Google লগইন ও Security Rules পরীক্ষা করুন।');
        }
      }
    );

    return () => unsub();
  }, [
    firebaseAuthReady,
    firebaseUser,
    isFirebaseAdmin,
    authSession.isLoggedIn,
    authSession.role,
    runLegacyMigrationToFirestore,
  ]);

  // Real-time Firestore listener for Approved Tenant (+ live approval watcher while pending!)
  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUser || isFirebaseAdmin) return;

    const profileUnsub = onSnapshot(
      doc(db, 'tenantUsers', firebaseUser.uid),
      (snap) => {
        if (!snap.exists()) return;
        const prof = snap.data() as TenantUserProfile;
        setTenantCloudProfile(prof);
        if (
          prof.approved &&
          prof.status === 'approved' &&
          (!authSession.isLoggedIn || authSession.role !== 'tenant' || authSession.roomNo !== prof.roomNo)
        ) {
          saveSession({
            isLoggedIn: true,
            role: 'tenant',
            name: prof.displayName || `ভাড়াটিয়া (রুম ${prof.roomNo})`,
            roomNo: prof.roomNo,
            roomId: `room-${prof.roomNo}`,
            floor: ROOM_FLOOR_MAP[prof.roomNo] || 2,
            phone: prof.phone || '',
          });
        }
      },
      () => {}
    );

    return () => profileUnsub();
  }, [firebaseAuthReady, firebaseUser, isFirebaseAdmin, authSession.isLoggedIn, authSession.role, authSession.roomNo, saveSession]);

  useEffect(() => {
    if (
      !firebaseAuthReady ||
      !firebaseUser ||
      isFirebaseAdmin ||
      !authSession.isLoggedIn ||
      authSession.role !== 'tenant' ||
      !authSession.roomNo ||
      !tenantCloudProfile?.approved ||
      tenantCloudProfile?.status !== 'approved' ||
      tenantCloudProfile?.roomNo !== authSession.roomNo
    ) {
      return;
    }

    const unsub = subscribeTenantFirestoreRealtime(
      firebaseUser.uid,
      authSession.roomNo,
      (partial) => {
        setFirebaseConnected(true);
        setSyncError(null);
        setLastUpdated(new Date().toISOString());
        partialFirestoreRef.current?.(partial);
      },
      (errInfo) => {
        const msg = errInfo?.error || '';
        if (msg.includes('Quota exceeded')) {
          setSyncError('Firebase দৈনিক ফ্রি কোটা সীমা পূর্ণ হয়েছে।');
        }
      }
    );

    return () => unsub();
  }, [
    firebaseAuthReady,
    firebaseUser,
    isFirebaseAdmin,
    authSession.isLoggedIn,
    authSession.role,
    authSession.roomNo,
    tenantCloudProfile?.approved,
    tenantCloudProfile?.status,
    tenantCloudProfile?.roomNo,
  ]);

  // Optional Express SSE listener (when running alongside server.ts in dev/Node)
  useEffect(() => {
    if (typeof EventSource === 'undefined' || expressAvailableRef.current === false) return;
    let es: EventSource | null = null;
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed || expressAvailableRef.current === false) return;
      try {
        es = new EventSource('/api/events');
        es.addEventListener('connected', () => {
          expressAvailableRef.current = true;
          setIsOnline(true);
        });
        es.addEventListener('database_updated', () => {
          if (isSavingRef.current) return;
          if (!isFirebaseAdmin) {
            fetchLatestRef.current?.();
          }
        });
        es.onerror = () => {
          es?.close();
          if (!closed && expressAvailableRef.current === true) {
            reconnectTimer = setTimeout(connect, 10000);
          }
        };
      } catch {}
    };

    const verifyAndConnect = async () => {
      if (expressAvailableRef.current === true) {
        connect();
        return;
      }
      try {
        const res = await fetchWithTimeout('/api/health', {}, 2500);
        if (closed) return;
        if (res.ok && isJsonResponse(res)) {
          expressAvailableRef.current = true;
          connect();
        } else {
          expressAvailableRef.current = false;
        }
      } catch {
        expressAvailableRef.current = false;
      }
    };

    verifyAndConnect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [isFirebaseAdmin]);

  // Connect Admin Firebase Google Account (One-time per device; persists across sessions)
  const connectAdminGoogle = useCallback(async (): Promise<{
    success: boolean;
    error?: string;
    needsPinSetup?: boolean;
  }> => {
    try {
      // Firebase recommends redirect-based OAuth on mobile browsers.
      // Popups are unreliable in Android browser/PWA contexts.
      const isMobileBrowser =
        typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      if (isMobileBrowser) {
        await signInWithRedirect(auth, googleProvider);
        return { success: true };
      }

      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;
      const isValidAdmin = await verifyAdminAccount(user);
      if (!isValidAdmin) {
        await signOut(auth);
        setFirebaseUser(null);
        setIsFirebaseAdmin(false);
        return {
          success: false,
          error: `শুধুমাত্র কর্তৃপক্ষের অনুমোদিত Google অ্যাকাউন্ট (${ADMIN_GOOGLE_EMAIL}) দিয়ে এডমিন ক্লাউড সংযোগ করা যাবে।`,
        };
      }
      // Google authentication alone does not prove Firestore access.
      // Read the cloud PIN document before reporting a successful cloud connection.
      setFirebaseUser(user);
      setIsFirebaseAdmin(true);
      setFirebaseConnected(false);
      setSyncError(null);
      try {
        const cfg = await fetchAdminPinConfigFromFirestore();
        setCloudPinConfig(cfg ?? null);
        if (cfg) writeLocalPinConfig(cfg);
        setFirebaseConnected(true);
        return { success: true, needsPinSetup: !cfg };
      } catch (firestoreError: unknown) {
        setFirebaseConnected(false);
        const detail = firestoreError instanceof Error ? firestoreError.message : String(firestoreError);
        setSyncError('Google লগইন হয়েছে, কিন্তু Firestore-এ প্রবেশ করা যাচ্ছে না।');
        return {
          success: false,
          error: `Google লগইন হয়েছে, কিন্তু Firestore যাচাই ব্যর্থ: ${detail.slice(0, 160)}`,
        };
      }
    } catch (err: unknown) {
      const mapped = mapFirebaseAuthErrorBn(err);
      const detail = err instanceof Error ? err.message : String(err);
      const rawCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code || mapped.code || 'unknown')
          : mapped.code || 'unknown';
      console.error('Admin Google sign-in diagnostic:', { code: rawCode, message: detail });
      return {
        success: false,
        error: `${mapped.message} বিস্তারিত: ${detail.slice(0, 220)}`,
      };
    }
  }, []);

  // First-run PIN setup (zero hardcoded PIN in code)
  const setupAdminPin = useCallback(
    async (newPin: string): Promise<AdminLoginResult> => {
      const cleanPin = toEnDigits(newPin).trim();
      if (cleanPin.length < 4) {
        return { success: false, error: 'নতুন পিন কমপক্ষে ৪ সংখ্যার হতে হবে।' };
      }

      if (isFirebaseAdmin && auth.currentUser) {
        try {
          const cfg = await saveAdminPinConfigToFirestore(cleanPin, auth.currentUser.uid);
          // Confirm the document can be read back from the server before unlocking admin mode.
          const savedCfg = await fetchAdminPinConfigFromFirestore();
          if (!savedCfg || savedCfg.pinSalt !== cfg.pinSalt || savedCfg.pinHash !== cfg.pinHash) {
            throw new Error('PIN cloud verification failed. Firestore থেকে সংরক্ষিত PIN যাচাই করা যায়নি।');
          }
          setCloudPinConfig(savedCfg);
          setFirebaseConnected(true);
          setSyncError(null);
          writeLocalPinConfig(savedCfg);
          setAdminPin(cleanPin);
          try {
            localStorage.removeItem(TENANT_TOKEN_STORAGE_KEY);
          } catch {}
          saveSession({
            isLoggedIn: true,
            role: 'admin',
            name: 'হৃদয়',
            title: 'কর্তৃপক্ষ',
          });
          setIsOwner(true);
          return { success: true, offline: false };
        } catch (err: unknown) {
          setFirebaseConnected(false);
          const msg = err instanceof Error ? err.message : String(err);
          setSyncError('Firestore-এ PIN সংরক্ষণ বা যাচাই করা যায়নি।');
          return {
            success: false,
            error: `Firestore-এ পিন সেভ/যাচাই করা যায়নি: ${msg.slice(0, 140)}`,
          };
        }
      }

      if (expressAvailableRef.current !== false && navigator.onLine) {
        try {
          const res = await fetchWithTimeout(
            '/api/auth/setup-pin',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ newPin: cleanPin }),
            },
            5000
          );
          if (isJsonResponse(res)) {
            const data = await res.json();
            if (res.ok && data.success) {
              setAdminPin(cleanPin);
              if (data.adminToken) {
                setAdminToken(data.adminToken);
                localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, data.adminToken);
              }
              saveSession({
                isLoggedIn: true,
                role: 'admin',
                name: data.name || 'হৃদয়',
                title: 'কর্তৃপক্ষ',
              });
              setIsOwner(true);
              return { success: true, offline: false };
            }
            return { success: false, error: data.error || 'পিন সেটআপ ব্যর্থ।' };
          }
        } catch {}
      }

      return {
        success: false,
        needsGoogleConnect: true,
        error: 'প্রথমবার পিন সেট করতে অনুগ্রহ করে আগে Google ক্লাউড ভেরিফাই করুন।',
      };
    },
    [isFirebaseAdmin, saveSession]
  );

  // PIN-Only Admin Login (Verifies against Firestore salted hash -> local salted offline cache -> Express fallback)
  const loginAdmin = useCallback(
    async (pin: string): Promise<AdminLoginResult> => {
      const cleanPin = toEnDigits(pin).trim();
      if (!cleanPin) {
        return { success: false, error: 'অনুগ্রহ করে এডমিন পিন কোড দিন।' };
      }

      const completeAdminSuccess = (offlineMode: boolean) => {
        setAdminPin(cleanPin);
        try {
          localStorage.removeItem(TENANT_TOKEN_STORAGE_KEY);
        } catch {}
        saveSession({
          isLoggedIn: true,
          role: 'admin',
          name: 'হৃদয়',
          title: 'কর্তৃপক্ষ',
        });
        setIsOwner(true);
        return { success: true, offline: offlineMode };
      };

      // 1. Primary Cloud Path: Firebase Auth Admin connected
      if (isFirebaseAdmin && auth.currentUser) {
        let remoteCfg: AdminPinConfigDoc | null = cloudPinConfig ?? null;
        if (navigator.onLine) {
          try {
            remoteCfg = await fetchAdminPinConfigFromFirestore();
            setCloudPinConfig(remoteCfg);
            if (remoteCfg) writeLocalPinConfig(remoteCfg);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return {
              success: false,
              error: `ক্লাউড PIN যাচাই করা যায়নি। ইন্টারনেট/Firestore অনুমতি পরীক্ষা করে আবার চেষ্টা করুন। ${message.slice(0, 100)}`,
            };
          }
        }

        if (remoteCfg) {
          const valid = await verifyPinAgainstConfig(cleanPin, remoteCfg);
          if (valid) {
            return completeAdminSuccess(!navigator.onLine);
          }
          return { success: false, error: 'ভুল পিন কোড! সঠিক এডমিন পিন দিন।' };
        }

        // First-time bridge: if Firestore pinLock is not seeded yet, check Express or local config and auto-migrate to Firestore
        if (expressAvailableRef.current !== false && navigator.onLine) {
          try {
            const res = await fetchWithTimeout(
              '/api/auth/admin-login',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pin: cleanPin }),
              },
              5000
            );
            if (isJsonResponse(res)) {
              const data = await res.json();
              if (res.ok && data.success) {
                if (data.adminToken) {
                  setAdminToken(data.adminToken);
                  localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, data.adminToken);
                }
                const savedCfg = await saveAdminPinConfigToFirestore(cleanPin, auth.currentUser.uid);
                setCloudPinConfig(savedCfg);
                writeLocalPinConfig(savedCfg);
                return completeAdminSuccess(false);
              }
              if (data.needsPinSetup) {
                return { success: false, needsPinSetup: true, error: data.error };
              }
              return { success: false, error: data.error || 'ভুল পিন কোড!' };
            } else {
              expressAvailableRef.current = false;
            }
          } catch {}
        }

        // A cached PIN may be used only while genuinely offline.
        // Online login must never succeed from stale local data when cloud PIN is missing.
        if (!navigator.onLine) {
          const localCfg = readLocalPinConfig();
          if (localCfg) {
            const validLocal = await verifyPinAgainstConfig(cleanPin, localCfg);
            if (validLocal) return completeAdminSuccess(true);
            return { success: false, error: 'ভুল পিন কোড! সঠিক এডমিন পিন দিন।' };
          }
        }

        return {
          success: false,
          needsPinSetup: true,
          error: 'প্রথমবার ব্যবহারের জন্য আপনার নতুন এডমিন গোপন পিন সেট করুন।',
        };
      }

      // 2. Offline / Previously verified local PIN cache
      const cachedPinCfg = readLocalPinConfig();
      if (!navigator.onLine && cachedPinCfg) {
        const ok = await verifyPinAgainstConfig(cleanPin, cachedPinCfg);
        if (ok) return completeAdminSuccess(true);
        return { success: false, error: 'ভুল পিন কোড! সঠিক এডমিন পিন দিন।' };
      }

      // 3. Express fallback when Google Cloud not yet linked (e.g. AI Studio preview)
      if (expressAvailableRef.current !== false && navigator.onLine) {
        try {
          const res = await fetchWithTimeout(
            '/api/auth/admin-login',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pin: cleanPin }),
            },
            5000
          );
          if (isJsonResponse(res)) {
            expressAvailableRef.current = true;
            const data = await res.json();
            if (res.ok && data.success) {
              if (data.adminToken) {
                setAdminToken(data.adminToken);
                localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, data.adminToken);
              }
              return completeAdminSuccess(false);
            }
            if (data.needsPinSetup) {
              return { success: false, needsPinSetup: true, error: data.error };
            }
            return { success: false, error: data.error || 'ভুল পিন কোড! এডমিন লগইন ব্যর্থ।' };
          }
          expressAvailableRef.current = false;
        } catch {
          expressAvailableRef.current = false;
        }
      }

      // 4. Static host before first Google connect -> prompt 1-tap Google Cloud verify
      if (cachedPinCfg) {
        const ok = await verifyPinAgainstConfig(cleanPin, cachedPinCfg);
        if (ok) return completeAdminSuccess(!navigator.onLine);
      }

      return {
        success: false,
        needsGoogleConnect: true,
        error: 'সব ফোনে Online Cloud Sync চালু করতে প্রথমবার Google অ্যাকাউন্ট ভেরিফাই করুন।',
      };
    },
    [cloudPinConfig, isFirebaseAdmin, saveSession]
  );

  // Lock Admin PIN session while preserving Google Auth token in IndexedDB for instant PIN-only re-entry
  const logoutAdmin = useCallback(() => {
    setAdminPin('');
    setAdminToken('');
    setIsOwner(false);
    migrationRanForUidRef.current = null;
    clearAuthOnlyKeys();
    saveSession({
      isLoggedIn: false,
      role: 'guest',
      name: 'অতিথি দর্শক',
    });
  }, [saveSession]);

  // Explicit full Google sign-out (optional button in modal)
  const disconnectCloudAccount = useCallback(async () => {
    logoutAdmin();
    try {
      await signOut(auth);
    } catch {}
  }, [logoutAdmin]);

  // Tenant Login via Firebase Google Auth + Admin Approval in Firestore (with offline cache fallback)
  const loginTenant = useCallback(
    async (
      roomNo: number,
      phone?: string,
      tenantName?: string,
      localRooms?: Room[],
      localApprovals?: TenantLoginApproval[]
    ): Promise<TenantLoginResult> => {
      const num = Number(roomNo);

      // Primary Static Hosting & Multi-Phone Cloud Auth path
      if (navigator.onLine) {
        try {
          let targetUser =
            auth.currentUser &&
            (auth.currentUser.email || '').trim().toLowerCase() !== ADMIN_GOOGLE_EMAIL.toLowerCase()
              ? auth.currentUser
              : null;
          if (!targetUser) {
            const cred = await signInWithPopup(auth, googleProvider);
            targetUser = cred.user;
          }
          if (
            targetUser &&
            (targetUser.email || '').trim().toLowerCase() === ADMIN_GOOGLE_EMAIL.toLowerCase()
          ) {
            return {
              success: false,
              error:
                'এটি এডমিনের Google অ্যাকাউন্ট। ভাড়াটিয়া হিসেবে প্রবেশ করতে আপনার ব্যক্তিগত Google অ্যাকাউন্ট নির্বাচন করুন।',
            };
          }
          if (targetUser) {
            const profile = await registerOrRequestTenantAccess(
              targetUser,
              num,
              phone,
              tenantName
            );
            setTenantCloudProfile(profile);
            setFirebaseUser(targetUser);
            setFirebaseConnected(true);
            setSyncError(null);

            if (profile.approved && profile.status === 'approved') {
              setAdminPin('');
              setAdminToken('');
              setIsOwner(false);
              saveSession({
                isLoggedIn: true,
                role: 'tenant',
                name: profile.displayName || `ভাড়াটিয়া (রুম ${num})`,
                roomNo: profile.roomNo,
                roomId: `room-${profile.roomNo}`,
                floor: ROOM_FLOOR_MAP[profile.roomNo] || 2,
                phone: profile.phone || '',
              });
              return {
                success: true,
                offline: false,
                user: {
                  roomNo: profile.roomNo,
                  roomId: `room-${profile.roomNo}`,
                  floor: ROOM_FLOOR_MAP[profile.roomNo] || 2,
                  name: profile.displayName,
                  phone: profile.phone,
                },
              };
            }

            if (profile.status === 'rejected') {
              return {
                success: false,
                rejected: true,
                error:
                  'আপনার লগইন অনুরোধ এডমিন (হৃদয়) কর্তৃক অনুমোদিত হয়নি। অনুগ্রহ করে 01939022271 / 09638194963 নম্বরে যোগাযোগ করুন।',
              };
            }

            return {
              success: false,
              pendingApproval: true,
              error: `রুম ${profile.roomNo}-এ লগইনের অনুরোধ Firebase ক্লাউডে পাঠানো হয়েছে। এডমিন অনুমতি দিলে স্বয়ংক্রিয়ভাবে লগইন সম্পন্ন হবে।`,
            };
          }
        } catch (err: unknown) {
          const mapped = mapFirebaseAuthErrorBn(err);
          if (!mapped.isOfflineOrNetwork) {
            return { success: false, error: mapped.message };
          }
        }
      }

      // Offline / Cached Approval fallback
      const cachedDb = readCachedDb();
      const roomsList = localRooms && localRooms.length > 0 ? localRooms : cachedDb?.rooms || [];
      const room = roomsList.find((r) => r.no === num) || {
        id: `room-${num}`,
        no: num,
        floor: ROOM_FLOOR_MAP[num] || 2,
        name: tenantName || `রুম ${num}-এর ভাড়াটিয়া`,
        phone: phone || '',
        rent: 0,
        rate: 12,
        isOccupied: false,
      };

      if (phone && room.phone && room.phone.trim()) {
        const cleanInput = normalizeDigits(phone);
        const cleanRoomPhone = normalizeDigits(room.phone);
        if (
          cleanInput &&
          cleanRoomPhone &&
          !cleanRoomPhone.includes(cleanInput) &&
          !cleanInput.includes(cleanRoomPhone)
        ) {
          return {
            success: false,
            offline: !navigator.onLine,
            error: `রুম ${num}-এর জন্য প্রদত্ত মোবাইল নম্বরটি মিলছে না!`,
          };
        }
      }

      const approvals = readCachedApprovals(localApprovals);
      const existing = approvals.find((a) => Number(a.roomNo) === num);
      if (existing && existing.status === 'approved') {
        const resolvedName = (tenantName && tenantName.trim()) || room.name || `রুম ${num}-এর ভাড়াটিয়া`;
        const resolvedPhone = (phone && phone.trim()) || room.phone || '';
        setAdminPin('');
        setAdminToken('');
        setIsOwner(false);
        saveSession({
          isLoggedIn: true,
          role: 'tenant',
          name: resolvedName,
          roomNo: room.no,
          roomId: room.id,
          floor: room.floor,
          phone: resolvedPhone,
        });
        return {
          success: true,
          offline: true,
          user: { roomNo: room.no, roomId: room.id, floor: room.floor, name: resolvedName, phone: resolvedPhone },
        };
      }

      return {
        success: false,
        offline: !navigator.onLine,
        needsGoogleSignIn: navigator.onLine,
        error: navigator.onLine
          ? 'ভাড়াটিয়া লগইনের জন্য Google অ্যাকাউন্ট দিয়ে যাচাই করুন।'
          : 'ইন্টারনেট সংযোগ নেই। অনলাইন হয়ে ভাড়াটিয়া লগইন করুন।',
      };
    },
    [saveSession]
  );

  // General User Login (local read-only guest session)
  const loginUser = useCallback(
    async (name: string): Promise<{ success: boolean; error?: string; offline?: boolean }> => {
      const cleanName = (name && name.trim()) || 'সাধারণ ইউজার';
      setAdminPin('');
      setAdminToken('');
      setIsOwner(false);
      saveSession({
        isLoggedIn: true,
        role: 'user',
        name: cleanName,
      });
      return { success: true, offline: !navigator.onLine };
    },
    [saveSession]
  );

  // Admin Approval Action -> writes directly to Firestore (+ mirrors Express/cache)
  const approveTenantLogin = useCallback(
    async (
      roomNo: number,
      status: 'approved' | 'rejected' | 'pending',
      tenantName?: string,
      phone?: string,
      currentApprovals?: TenantLoginApproval[],
      approvalId?: string
    ): Promise<{ success: boolean; loginApprovals?: TenantLoginApproval[]; offline?: boolean; error?: string }> => {
      const nowIso = new Date().toISOString();
      const existingList = readCachedApprovals(currentApprovals);
      const idx = existingList.findIndex(
        (a) => (approvalId && a.id === approvalId) || Number(a.roomNo) === roomNo
      );
      const targetId = approvalId || (idx >= 0 ? existingList[idx].id : `approval-room-${roomNo}`);
      const localEntry: TenantLoginApproval = {
        id: targetId,
        roomNo,
        tenantName:
          (tenantName && tenantName.trim()) ||
          (idx >= 0 ? existingList[idx].tenantName : '') ||
          `রুম ${roomNo} ভাড়াটিয়া`,
        phone: (phone && phone.trim()) || (idx >= 0 ? existingList[idx].phone : '') || '',
        status,
        requestedAt: idx >= 0 ? existingList[idx].requestedAt : nowIso,
        updatedAt: nowIso,
        approvedBy: 'হৃদয় (এডমিন)',
      };
      const localNext = [...existingList];
      if (idx >= 0) localNext[idx] = localEntry;
      else localNext.push(localEntry);
      localNext.sort((a, b) => a.roomNo - b.roomNo);
      writeCachedApprovals(localNext);

      if (isFirebaseAdmin && auth.currentUser) {
        try {
          await updateTenantApprovalInFirestore(localEntry);
        } catch (err: any) {
          return {
            success: false,
            error: err?.message || 'Firestore-এ অনুমতি আপডেট ব্যর্থ হয়েছে।',
            loginApprovals: localNext,
          };
        }
      }

      if (expressAvailableRef.current === true) {
        fetchWithTimeout(
          '/api/auth/approval-action',
          {
            method: 'POST',
            headers: buildAdminHeaders(true),
            body: JSON.stringify({ roomNo, status, tenantName, phone, adminPin: adminPin || undefined }),
          },
          5000
        ).catch(() => {});
      }

      return { success: true, loginApprovals: localNext, offline: !navigator.onLine };
    },
    [adminPin, buildAdminHeaders, isFirebaseAdmin]
  );

  const logoutUser = useCallback(() => {
    setAdminPin('');
    setAdminToken('');
    setIsOwner(false);
    clearAuthOnlyKeys();
    saveSession({
      isLoggedIn: false,
      role: 'guest',
      name: 'অতিথি দর্শক',
    });
  }, [saveSession]);

  const logoutAll = useCallback(() => {
    logoutAdmin();
  }, [logoutAdmin]);

  const verifyPin = useCallback(
    async (pinToTest: string): Promise<boolean> => {
      const res = await loginAdmin(pinToTest);
      return res.success;
    },
    [loginAdmin]
  );

  // Fetch latest database (Firestore primary when signed in; optional Express mirror fallback)
  const fetchLatestDatabase = useCallback(async (): Promise<AppDatabase | null> => {
    if (inFlightFetchRef.current) {
      return inFlightFetchRef.current;
    }

    const run = (async (): Promise<AppDatabase | null> => {
      try {
        if (expressAvailableRef.current === false) {
          return null;
        }

        const headers = buildAdminHeaders(false);
        const res = await fetchWithTimeout('/api/database', { headers }, 4000);
        if (!isJsonResponse(res)) {
          expressAvailableRef.current = false;
          return null;
        }

        expressAvailableRef.current = true;
        if (res.ok) {
          const json = await res.json();
          if (json.database && Array.isArray(json.database.rooms)) {
            return json.database;
          }
        }
      } catch {}
      return null;
    })();

    inFlightFetchRef.current = run;
    try {
      return await run;
    } finally {
      inFlightFetchRef.current = null;
    }
  }, [buildAdminHeaders]);

  useEffect(() => {
    fetchLatestRef.current = fetchLatestDatabase;
  }, [fetchLatestDatabase]);

  // Primary Firestore Save + Local Cache + Optional Express Mirror
  const saveDatabaseOnline = useCallback(
    async (
      database: AppDatabase,
      options?: {
        allowFullRoomUpdate?: boolean;
        granularity?:
          | { type: 'room'; room: Room }
          | { type: 'rooms'; rooms: Room[] }
          | { type: 'shared'; record: JointMeterRecord }
          | { type: 'delete-shared'; id: string }
          | { type: 'bill'; bill: BillRecord }
          | { type: 'bills'; bills: BillRecord[] }
          | { type: 'delete-bill'; billId: string }
          | { type: 'settings'; settings: BuildingSettings }
          | { type: 'reset-all' }
          | { type: 'full' };
      }
    ): Promise<{ success: boolean; lastUpdated?: string; error?: string }> => {
      const nowStamp = new Date().toISOString();
      const dbWithTimestamp: AppDatabase = {
        ...database,
        lastUpdated: nowStamp,
      };

      if (isOwner || authSession.role === 'admin') {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(dbWithTimestamp));
          localStorage.setItem('alam_khan_permanent_db', JSON.stringify(dbWithTimestamp));
          localStorage.setItem('alam_khan_permanent_rooms', JSON.stringify(dbWithTimestamp.rooms));
          if (Array.isArray(dbWithTimestamp.loginApprovals)) {
            localStorage.setItem(APPROVALS_STORAGE_KEY, JSON.stringify(dbWithTimestamp.loginApprovals));
          }
        } catch (e) {
          console.error('LocalStorage write error:', e);
        }
      }

      setIsSyncing(true);
      isSavingRef.current = true;

      try {
        // 1. Primary Cloud Database: Firebase Firestore
        if (isFirebaseAdmin && auth.currentUser) {
          const g = options?.granularity;
          if (g?.type === 'room') {
            await saveRoomToFirestore(g.room);
          } else if (g?.type === 'rooms') {
            await saveRoomsBatchToFirestore(g.rooms);
          } else if (g?.type === 'shared') {
            await saveSharedMeterToFirestore(g.record);
          } else if (g?.type === 'delete-shared') {
            await deleteSharedMeterFromFirestore(g.id);
          } else if (g?.type === 'bill') {
            await saveBillToFirestore(g.bill);
          } else if (g?.type === 'bills') {
            await saveBillsBatchToFirestore(g.bills);
          } else if (g?.type === 'delete-bill') {
            await deleteBillFromFirestore(g.billId);
          } else if (g?.type === 'settings') {
            await saveBuildingSettingsToFirestore(g.settings);
          } else if (g?.type === 'reset-all') {
            // Preserve existing cloud records: reset/sync must never bulk-delete Firestore collections.
            await syncFullDatabaseToFirestore(dbWithTimestamp);
          } else {
            await syncFullDatabaseToFirestore(dbWithTimestamp);
          }
          setFirebaseConnected(true);
          setSyncError(null);
        }

        // 2. Optional Express mirror if running on self-hosted Node/AI Studio
        if (expressAvailableRef.current === true && navigator.onLine) {
          const allowFullRoomUpdate = Boolean(
            options?.allowFullRoomUpdate && (isOwner || authSession.role === 'admin')
          );
          fetchWithTimeout(
            '/api/database',
            {
              method: 'POST',
              headers: buildAdminHeaders(true),
              body: JSON.stringify({
                database: dbWithTimestamp,
                adminPin: adminPin || undefined,
                allowFullRoomUpdate,
              }),
            },
            6000
          ).catch(() => {});
        }

        if (!navigator.onLine) {
          updatePendingCount((c) => c + 1);
          setIsOnline(false);
        } else {
          setIsOnline(true);
          updatePendingCount(0);
        }

        setLastUpdated(nowStamp);
        return { success: true, lastUpdated: nowStamp };
      } catch (err: any) {
        const msg = err?.message || '';
        if (msg.includes('Quota exceeded')) {
          setSyncError('Firebase দৈনিক ফ্রি কোটা সীমা পূর্ণ হয়েছে।');
          return { success: false, error: 'Firebase দৈনিক ফ্রি কোটা সীমা পূর্ণ হয়েছে।' };
        }
        updatePendingCount((c) => c + 1);
        return { success: false, error: msg || 'ক্লাউড সিঙ্ক ব্যর্থ হয়েছে; পরিবর্তনগুলো স্থানীয়ভাবে সংরক্ষিত আছে।' };
      } finally {
        setIsSyncing(false);
        isSavingRef.current = false;
      }
    },
    [adminPin, authSession.role, buildAdminHeaders, isFirebaseAdmin, isOwner, updatePendingCount]
  );

  // Manual Force Sync & Legacy Verification Trigger
  const syncPendingNow = useCallback(async (): Promise<{ success: boolean; message: string }> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { success: false, message: 'ইন্টারনেট সংযোগ নেই। সংযোগ এলে স্বয়ংক্রিয়ভাবে সিঙ্ক হবে।' };
    }
    const cached = readCachedDb();
    if (!isFirebaseAdmin || !auth.currentUser) {
      return {
        success: false,
        message: 'সব ফোনে ক্লাউড সিঙ্ক করতে আগে এডমিন প্যানেলে Google ও PIN দিয়ে লগইন করুন।',
      };
    }

    setIsSyncing(true);
    try {
      const mig = await runLegacyMigrationToFirestore(cached);
      updatePendingCount(0);
      if (mig?.migrated) {
        return {
          success: true,
          message: `যাচাই ও মাইগ্রেশন সম্পন্ন (${mig.addedRooms} রুম, ${mig.addedBills} বিল Firestore ক্লাউডে যুক্ত হয়েছে)!`,
        };
      }
      return { success: true, message: 'Firebase Firestore ক্লাউডের সাথে সকল ডেটা সম্পূর্ণ সিঙ্ক রয়েছে!' };
    } catch {
      return { success: false, message: 'ক্লাউড সিঙ্ক করার সময় সমস্যা হয়েছে।' };
    } finally {
      setIsSyncing(false);
    }
  }, [isFirebaseAdmin, runLegacyMigrationToFirestore, updatePendingCount]);

  // Change Admin PIN: require a freshly verified Google Admin and a server-verified current PIN.
  const changeAdminPin = useCallback(
    async (currentPin: string, newPin: string): Promise<{ success: boolean; error?: string }> => {
      const cleanCurrent = toEnDigits(currentPin).trim();
      const cleanNew = toEnDigits(newPin).trim();

      if (!/^\\d{4,10}$/.test(cleanCurrent)) {
        return { success: false, error: 'বর্তমান পিন ৪ থেকে ১০ সংখ্যার হতে হবে।' };
      }
      if (!/^\\d{4,10}$/.test(cleanNew)) {
        return { success: false, error: 'নতুন পিন ৪ থেকে ১০ সংখ্যার হতে হবে।' };
      }
      if (cleanCurrent === cleanNew) {
        return { success: false, error: 'নতুন পিনটি বর্তমান পিনের থেকে আলাদা দিন।' };
      }
      if (!navigator.onLine) {
        return { success: false, error: 'PIN পরিবর্তনের জন্য ইন্টারনেট সংযোগ প্রয়োজন। অনলাইনে এসে আবার চেষ্টা করুন।' };
      }

      const user = auth.currentUser;
      if (!isFirebaseAdmin || !user) {
        return { success: false, error: 'PIN পরিবর্তনের আগে অনুমোদিত Google Admin অ্যাকাউন্টে সংযুক্ত হন।' };
      }

      try {
        // Refresh the Firebase token and re-check the authorized, verified Google account.
        await user.getIdToken(true);
        const adminVerified = await verifyAdminAccount(user);
        if (!adminVerified || user.uid !== auth.currentUser?.uid) {
          return { success: false, error: 'Google Admin পরিচয় যাচাই হয়নি। আবার Google দিয়ে সংযোগ করুন।' };
        }

        // Never trust localStorage or React state as the source of the current PIN.
        const remoteCfg = await fetchAdminPinConfigFromFirestore();
        if (!remoteCfg) {
          return { success: false, error: 'ক্লাউডে এখনো PIN সেট করা নেই। আগে প্রথমবারের PIN সেটআপ সম্পন্ন করুন।' };
        }

        const currentPinValid = await verifyPinAgainstConfig(cleanCurrent, remoteCfg);
        if (!currentPinValid) {
          return { success: false, error: 'বর্তমান পিনটি সঠিক নয়!' };
        }

        // Save to Firestore, then read from the server and compare before reporting success.
        const savedCfg = await saveAdminPinConfigToFirestore(cleanNew, user.uid);
        const confirmedCfg = await fetchAdminPinConfigFromFirestore();
        if (
          !confirmedCfg ||
          confirmedCfg.pinSalt !== savedCfg.pinSalt ||
          confirmedCfg.pinHash !== savedCfg.pinHash ||
          !(await verifyPinAgainstConfig(cleanNew, confirmedCfg))
        ) {
          throw new Error('Firestore থেকে নতুন PIN পুনরায় পড়ে যাচাই করা যায়নি।');
        }

        setCloudPinConfig(confirmedCfg);
        writeLocalPinConfig(confirmedCfg);
        setAdminPin(cleanNew);
        setIsOwner(true);
        setFirebaseConnected(true);
        setSyncError(null);

        // Keep the optional legacy Express mirror in sync when it is actually available.
        if (expressAvailableRef.current === true) {
          try {
            const res = await fetchWithTimeout(
              '/api/auth/change-pin',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ currentPin: cleanCurrent, newPin: cleanNew }),
              },
              5000
            );
            if (isJsonResponse(res) && res.ok) {
              const data = await res.json();
              if (data.adminToken) {
                setAdminToken(data.adminToken);
                localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, data.adminToken);
              }
            }
          } catch {
            // Firestore is the source of truth; an optional mirror failure does not undo it.
          }
        }

        return { success: true };
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        setSyncError('Firestore-এ PIN পরিবর্তন বা যাচাই ব্যর্থ হয়েছে।');
        return {
          success: false,
          error: `PIN পরিবর্তন হয়নি: ${message.slice(0, 180)}`,
        };
      }
    },
    [isFirebaseAdmin]
  );

  // Submit Tenant Complaint / Help Message -> Firestore primary
  const submitComplaint = useCallback(
    async (
      payload: Omit<ComplaintRecord, 'id' | 'status' | 'createdAt' | 'updatedAt'>
    ): Promise<{ success: boolean; complaint?: ComplaintRecord; complaints?: ComplaintRecord[]; offline?: boolean }> => {
      const nowIso = new Date().toISOString();
      const tempId = `cmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const localComplaint: ComplaintRecord = {
        ...payload,
        id: tempId,
        status: 'pending',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (auth.currentUser) {
        try {
          await saveComplaintToFirestore(localComplaint, auth.currentUser.uid);
          return { success: true, complaint: localComplaint, offline: !navigator.onLine };
        } catch {}
      }

      if (expressAvailableRef.current === true && navigator.onLine) {
        try {
          const headers = buildAdminHeaders(true);
          const res = await fetchWithTimeout(
            '/api/complaints',
            { method: 'POST', headers, body: JSON.stringify(localComplaint) },
            6000
          );
          if (isJsonResponse(res) && res.ok) {
            const data = await res.json();
            return {
              success: true,
              complaint: data.complaint || localComplaint,
              complaints: data.complaints,
              offline: false,
            };
          }
        } catch {}
      }

      const cached = readCachedDb();
      const nextComplaints = [localComplaint, ...(cached?.complaints || [])];
      if (cached) {
        try {
          const nextDb = { ...cached, complaints: nextComplaints };
          localStorage.setItem(STORAGE_KEY, JSON.stringify(nextDb));
          localStorage.setItem('alam_khan_permanent_db', JSON.stringify(nextDb));
        } catch {}
      }
      updatePendingCount((c) => c + 1);
      return {
        success: true,
        complaint: localComplaint,
        complaints: nextComplaints,
        offline: !navigator.onLine,
      };
    },
    [buildAdminHeaders, updatePendingCount]
  );

  // Admin Reply / Update Status on Complaint -> Firestore primary
  const replyComplaint = useCallback(
    async (
      id: string,
      status: 'pending' | 'in_progress' | 'resolved',
      adminReply?: string,
      currentList?: ComplaintRecord[]
    ): Promise<{ success: boolean; complaints?: ComplaintRecord[]; offline?: boolean; error?: string }> => {
      const nowIso = new Date().toISOString();
      const cached = readCachedDb();
      const source = currentList || cached?.complaints || [];
      const target = source.find((c) => c.id === id);
      const updatedComplaint: ComplaintRecord | null = target
        ? {
            ...target,
            status,
            adminReply: adminReply !== undefined ? adminReply : target.adminReply,
            repliedAt: adminReply ? nowIso : target.repliedAt,
            updatedAt: nowIso,
          }
        : null;

      if (updatedComplaint && isFirebaseAdmin && auth.currentUser) {
        try {
          await saveComplaintToFirestore(updatedComplaint);
        } catch {}
      }

      if (expressAvailableRef.current === true && navigator.onLine) {
        try {
          const res = await fetchWithTimeout(
            '/api/complaints/reply',
            {
              method: 'POST',
              headers: buildAdminHeaders(true),
              body: JSON.stringify({ id, status, adminReply, adminPin: adminPin || undefined }),
            },
            6000
          );
          if (isJsonResponse(res) && res.ok) {
            const data = await res.json();
            return { success: true, complaints: data.complaints, offline: false };
          }
        } catch {}
      }

      const nextComplaints = source.map((c) => (c.id === id && updatedComplaint ? updatedComplaint : c));
      if (cached) {
        try {
          const nextDb = { ...cached, complaints: nextComplaints };
          localStorage.setItem(STORAGE_KEY, JSON.stringify(nextDb));
          localStorage.setItem('alam_khan_permanent_db', JSON.stringify(nextDb));
        } catch {}
      }
      return { success: true, complaints: nextComplaints, offline: !navigator.onLine };
    },
    [adminPin, buildAdminHeaders, isFirebaseAdmin]
  );

  // Record payment slip -> Firestore primary
  const recordPayment = useCallback(
    async (payment: PaymentRecord) => {
      if (auth.currentUser) {
        try {
          await savePaymentToFirestore(payment, auth.currentUser.uid);
        } catch {}
      }
      if (expressAvailableRef.current === true && navigator.onLine) {
        try {
          const headers = buildAdminHeaders(true);
          fetchWithTimeout(
            '/api/payments',
            { method: 'POST', headers, body: JSON.stringify({ payment }) },
            6000
          ).catch(() => {});
        } catch {}
      }
    },
    [buildAdminHeaders]
  );

  return {
    authSession,
    isOwner,
    setIsOwner,
    adminPin,
    isSyncing,
    isOnline,
    lastUpdated,
    syncError,
    pendingSyncCount,
    firebaseAuthReady,
    firebaseUser,
    isFirebaseAdmin,
    firebaseConnected,
    cloudPinConfig,
    tenantCloudProfile,
    connectAdminGoogle,
    setupAdminPin,
    loginAdmin,
    logoutAdmin,
    disconnectCloudAccount,
    loginTenant,
    loginUser,
    approveTenantLogin,
    submitComplaint,
    replyComplaint,
    recordPayment,
    syncPendingNow,
    runLegacyMigrationToFirestore,
    logoutUser,
    logoutAll,
    verifyPin,
    fetchLatestDatabase,
    saveDatabaseOnline,
    changeAdminPin,
  };
}
