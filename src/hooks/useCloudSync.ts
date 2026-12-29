import { useState, useEffect, useCallback, useRef } from 'react';
import {
  onAuthStateChanged,
  signInWithCustomToken,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  User,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  ADMIN_GOOGLE_EMAIL,
  AuthDiagnosticInfo,
  getSafeAuthDiagnostics,
  getNormalizedAuthEmail,
  getAuthUserDiagnosticMeta,
  testFirestoreConnection,
  mapFirebaseAuthErrorBn,
} from '../firebase';
import {
  AdminPinConfigDoc,
  LegacyMigrationResult,
  TenantUserProfile,
  checkAndMigrateLegacyToFirestore,
  clearAllFirestoreTransactionalDocs,
  createSaltedPinConfig,
  deleteBillFromFirestore,
  deleteSharedMeterFromFirestore,
  fetchAdminPinConfigFromFirestore,
  fetchSharedAdminsFromFirestore,
  fetchTenantPinStatusesFromFirestore,
  fetchTenantUserProfile,
  registerOrRequestTenantAccess,
  resetSharedAdminPinInFirestore,
  revokeTenantPinInFirestore,
  saveAdminPinConfigToFirestore,
  saveBillToFirestore,
  saveBillsBatchToFirestore,
  saveBuildingSettingsToFirestore,
  saveComplaintToFirestore,
  savePaymentToFirestore,
  saveRoomToFirestore,
  saveRoomsBatchToFirestore,
  saveSharedAdminToFirestore,
  saveSharedMeterToFirestore,
  saveTenantPinToFirestore,
  subscribeAdminFirestoreRealtime,
  subscribeSharedAdminReadOnlyRealtime,
  subscribeTenantFirestoreRealtime,
  subscribeTenantPinReadOnlyRealtime,
  syncFullDatabaseToFirestore,
  updateSharedAdminStatusInFirestore,
  updateTenantApprovalInFirestore,
  verifyAdminAccount,
  getLastAdminVerifyError,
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
  SharedAdminRecord,
  SharedAdminStatus,
  TenantLoginApproval,
  TenantPinStatusRecord,
} from '../types';
import { STORAGE_KEY, ROOM_FLOOR_MAP, toEnDigits } from '../constants';

const ADMIN_TOKEN_STORAGE_KEY = 'alam_khan_admin_token';
const SHARED_ADMIN_TOKEN_STORAGE_KEY = 'alam_khan_shared_admin_token';
const ADMIN_PIN_CONFIG_STORAGE_KEY = 'alam_khan_admin_pin_config';
const LEGACY_ADMIN_PIN_KEY = 'alam_khan_admin_pin';
const LEGACY_VERIFIED_PIN_KEY = 'alam_khan_verified_admin_pin';
const LEGACY_PIN_HASH_KEY = 'alam_khan_admin_pin_hash';
const LEGACY_FIREBASE_HINT_KEY = 'alam_khan_firebase_admin_hint';
const TENANT_TOKEN_STORAGE_KEY = 'alam_khan_tenant_token';
const AUTH_SESSION_STORAGE_KEY = 'alam_khan_auth_session';
const APPROVALS_STORAGE_KEY = 'alam_khan_login_approvals';
const PENDING_SYNC_KEY = 'alam_khan_pending_firestore_sync';
const REDIRECT_INTENT_KEY = 'ak_pending_google_redirect';
const REDIRECT_TENANT_REQ_KEY = 'ak_pending_tenant_req';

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
    localStorage.removeItem(SHARED_ADMIN_TOKEN_STORAGE_KEY);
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
  const [sharedAdminToken, setSharedAdminToken] = useState<string>(() => {
    try {
      return localStorage.getItem(SHARED_ADMIN_TOKEN_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [tenantToken, setTenantToken] = useState<string>(() => {
    try {
      return localStorage.getItem(TENANT_TOKEN_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [sharedAdmins, setSharedAdmins] = useState<SharedAdminRecord[]>([]);
  const [tenantPinStatuses, setTenantPinStatuses] = useState<TenantPinStatusRecord[]>([]);

  // Firebase Auth & Firestore connectivity state
  const [firebaseAuthReady, setFirebaseAuthReady] = useState<boolean>(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isFirebaseAdmin, setIsFirebaseAdmin] = useState<boolean>(false);
  const [isFirebaseSharedAdmin, setIsFirebaseSharedAdmin] = useState<boolean>(false);
  const [isFirebaseTenantPin, setIsFirebaseTenantPin] = useState<boolean>(false);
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
          if (parsed.role === 'admin') {
            return { ...parsed, title: cleanTitle, readOnly: false };
          }
          if (parsed.role === 'shared_admin' || parsed.role === 'tenant') {
            return { ...parsed, readOnly: true };
          }
          return parsed;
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

  const [isOwner, setIsOwner] = useState<boolean>(
    authSession.role === 'admin' && authSession.isLoggedIn && !authSession.readOnly
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [authDiagnostic, setAuthDiagnostic] = useState<AuthDiagnosticInfo | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() => readPendingSyncCount());

  const clearAuthDiagnostic = useCallback(() => {
    setAuthDiagnostic(null);
  }, []);

  const recordAuthDiagnostic = useCallback(
    (
      code: string,
      message: string,
      method?: AuthDiagnosticInfo['method'],
      userMeta?: Partial<
        Pick<
          AuthDiagnosticInfo,
          | 'returnedEmail'
          | 'returnedProviderEmail'
          | 'returnedProviderId'
          | 'returnedEmailVerified'
          | 'firestoreErrorCode'
          | 'firestoreErrorMessage'
        >
      >
    ) => {
      const env = getSafeAuthDiagnostics();
      setAuthDiagnostic({
        ...env,
        ...(userMeta || {}),
        code,
        message,
        method,
        timestamp: new Date().toISOString(),
      });
    },
    []
  );

  const isSavingRef = useRef(false);
  const googleAuthInFlightRef = useRef(false);
  const autoSyncDoneForCountRef = useRef<number>(-1);
  const expressAvailableRef = useRef<boolean | null>(isKnownStaticHost() ? false : null);
  const inFlightFetchRef = useRef<Promise<AppDatabase | null> | null>(null);
  const fetchLatestRef = useRef<(() => Promise<AppDatabase | null>) | null>(null);
  const realtimeCallbackRef = useRef(onRealtimeUpdate);
  const partialFirestoreRef = useRef(onPartialFirestoreUpdate);
  const migrationCallbackRef = useRef(onMigrationComplete);
  const migrationRanForUidRef = useRef<string | null>(null);
  const revokingSharedAdminRef = useRef<boolean>(false);
  const revokingTenantPinRef = useRef<boolean>(false);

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

  // Subscribe to Firebase Auth state (with 4s hard fallback so Smart TVs never hang)
  useEffect(() => {
    const authFallbackTimer = setTimeout(() => {
      setFirebaseAuthReady(true);
    }, 4000);
    const unsub = onAuthStateChanged(auth, async (user) => {
      clearTimeout(authFallbackTimer);
      setFirebaseUser(user);
      if (!user) {
        setIsFirebaseAdmin(false);
        setIsFirebaseSharedAdmin(false);
        setIsFirebaseTenantPin(false);
        setTenantCloudProfile(null);
        setCloudPinConfig(readLocalPinConfig() ?? null);
        setFirebaseAuthReady(true);
        return;
      }

      try {
        const tokenResult = await user.getIdTokenResult().catch(() => null);
        const claims = tokenResult?.claims || {};
        if (claims.role === 'shared_admin' && typeof claims.viewerId === 'string') {
          const viewerId = claims.viewerId;
          setIsFirebaseAdmin(false);
          setIsFirebaseSharedAdmin(true);
          setIsFirebaseTenantPin(false);
          setTenantCloudProfile(null);
          setCloudPinConfig(null);
          setSharedAdmins([]);
          setTenantPinStatuses([]);
          setIsOwner(false);
          setAuthSession((prev) => {
            if (prev.isLoggedIn && prev.role === 'shared_admin' && prev.viewerId === viewerId) {
              return prev.readOnly ? prev : { ...prev, readOnly: true };
            }
            const next: AuthSession = {
              isLoggedIn: true,
              role: 'shared_admin',
              name: prev.viewerLabel || 'শেয়ার অ্যাডমিন (শুধু দর্শন)',
              title: 'শুধু দর্শন',
              viewerId,
              viewerLabel: prev.viewerLabel,
              readOnly: true,
            };
            try {
              localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(next));
            } catch {}
            return next;
          });
          return;
        }

        if (
          claims.role === 'tenant' &&
          claims.authType === 'pin' &&
          typeof claims.roomNo === 'number' &&
          claims.roomNo >= 1 &&
          claims.roomNo <= 35
        ) {
          const claimRoomNo = Math.floor(claims.roomNo);
          setIsFirebaseAdmin(false);
          setIsFirebaseSharedAdmin(false);
          setIsFirebaseTenantPin(true);
          setTenantCloudProfile(null);
          setCloudPinConfig(null);
          setSharedAdmins([]);
          setTenantPinStatuses([]);
          setIsOwner(false);
          setAuthSession((prev) => {
            if (prev.isLoggedIn && prev.role === 'tenant' && prev.roomNo === claimRoomNo) {
              return prev.readOnly ? prev : { ...prev, readOnly: true };
            }
            const next: AuthSession = {
              isLoggedIn: true,
              role: 'tenant',
              name: prev.name || `ভাড়াটিয়া (রুম ${claimRoomNo})`,
              roomNo: claimRoomNo,
              roomId: `room-${claimRoomNo}`,
              floor: ROOM_FLOOR_MAP[claimRoomNo] || 2,
              phone: prev.phone || '',
              readOnly: true,
            };
            try {
              localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(next));
            } catch {}
            return next;
          });
          return;
        }

        setIsFirebaseSharedAdmin(false);
        setIsFirebaseTenantPin(false);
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
        setIsFirebaseSharedAdmin(false);
        setIsFirebaseTenantPin(false);
        setIsFirebaseAdmin(
          getNormalizedAuthEmail(user) === ADMIN_GOOGLE_EMAIL.trim().toLowerCase() &&
            Boolean(user.emailVerified || user.providerData?.some((p) => p.providerId === 'google.com'))
        );
      } finally {
        setFirebaseAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  const saveSession = useCallback((session: AuthSession) => {
    setAuthSession(session);
    try {
      localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {}
  }, []);

  // Handle Google signInWithRedirect completion on boot (Android Chrome / mobile / popup-blocked fallback)
  useEffect(() => {
    let active = true;
    const handleRedirectBoot = async () => {
      let intent: string | null = null;
      try {
        intent = sessionStorage.getItem(REDIRECT_INTENT_KEY);
      } catch {}

      try {
        const result = await getRedirectResult(auth);
        if (!active) return;

        if (!result?.user) {
          if (intent) {
            try {
              sessionStorage.removeItem(REDIRECT_INTENT_KEY);
              sessionStorage.removeItem(REDIRECT_TENANT_REQ_KEY);
            } catch {}
          }
          return;
        }

        const user = result.user;
        try {
          sessionStorage.removeItem(REDIRECT_INTENT_KEY);
        } catch {}

        if (intent === 'tenant') {
          let pendingReq: { roomNo?: number; phone?: string; tenantName?: string } = {};
          try {
            const raw = sessionStorage.getItem(REDIRECT_TENANT_REQ_KEY);
            sessionStorage.removeItem(REDIRECT_TENANT_REQ_KEY);
            if (raw) pendingReq = JSON.parse(raw);
          } catch {}

          const userEmail = getNormalizedAuthEmail(user);
          if (userEmail === ADMIN_GOOGLE_EMAIL.trim().toLowerCase()) {
            const msg =
              'এটি এডমিনের Google অ্যাকাউন্ট। ভাড়াটিয়া হিসেবে প্রবেশ করতে আপনার ব্যক্তিগত Google অ্যাকাউন্ট নির্বাচন করুন।';
            recordAuthDiagnostic(
              'admin-account-on-tenant',
              msg,
              'tenant-redirect',
              getAuthUserDiagnosticMeta(user)
            );
            return;
          }

          if (pendingReq.roomNo) {
            const profile = await registerOrRequestTenantAccess(
              user,
              Number(pendingReq.roomNo),
              pendingReq.phone,
              pendingReq.tenantName
            );
            if (!active) return;
            setTenantCloudProfile(profile);
            setFirebaseUser(user);
            setFirebaseConnected(true);
            setSyncError(null);
            clearAuthDiagnostic();
            if (profile.approved && profile.status === 'approved') {
              saveSession({
                isLoggedIn: true,
                role: 'tenant',
                name: profile.displayName || `ভাড়াটিয়া (রুম ${profile.roomNo})`,
                roomNo: profile.roomNo,
                roomId: `room-${profile.roomNo}`,
                floor: ROOM_FLOOR_MAP[profile.roomNo] || 2,
                phone: profile.phone || '',
              });
            }
          }
          return;
        }

        // Default / Admin redirect completion
        const isValidAdmin = await verifyAdminAccount(user);
        if (!active) return;
        if (!isValidAdmin) {
          const fsErr = getLastAdminVerifyError();
          const userMeta = getAuthUserDiagnosticMeta(user);
          const normalizedEmail = getNormalizedAuthEmail(user);
          const emailMatches = normalizedEmail === ADMIN_GOOGLE_EMAIL.trim().toLowerCase();
          await signOut(auth);
          setFirebaseUser(null);
          setIsFirebaseAdmin(false);
          const diagCode = !emailMatches
            ? 'unauthorized-admin-email'
            : !user.emailVerified
            ? 'admin-email-unverified'
            : 'admin-profile-verify-failed';
          const msg = !emailMatches
            ? `শুধুমাত্র কর্তৃপক্ষের অনুমোদিত Google অ্যাকাউন্ট (${ADMIN_GOOGLE_EMAIL}) দিয়ে এডমিন ক্লাউড সংযোগ করা যাবে।`
            : !user.emailVerified
            ? 'আপনার Google ইমেইলটি Firebase-এ verified নয়। অনুগ্রহ করে Google অ্যাকাউন্ট পুনরায় যাচাই করে চেষ্টা করুন।'
            : `সঠিক এডমিন ইমেইল পাওয়া গেলেও Firestore এডমিন রেকর্ড যাচাই করা যায়নি${fsErr?.code ? ` (${fsErr.code})` : ''}। ইন্টারনেট সংযোগ বা Firestore Rules পরীক্ষা করে আবার চেষ্টা করুন।`;
          recordAuthDiagnostic(diagCode, msg, 'redirect', {
            ...userMeta,
            ...(diagCode === 'admin-profile-verify-failed' && fsErr
              ? {
                  firestoreErrorCode: fsErr.step ? `${fsErr.code} (${fsErr.step})` : fsErr.code,
                  firestoreErrorMessage: fsErr.message,
                }
              : {}),
          });
          return;
        }
        setFirebaseUser(user);
        setIsFirebaseAdmin(true);
        setFirebaseConnected(true);
        setSyncError(null);
        clearAuthDiagnostic();
        const cfg = await fetchAdminPinConfigFromFirestore().catch(() => readLocalPinConfig());
        if (!active) return;
        setCloudPinConfig(cfg ?? null);
        if (cfg) writeLocalPinConfig(cfg);
      } catch (err: unknown) {
        if (!active) return;
        try {
          sessionStorage.removeItem(REDIRECT_INTENT_KEY);
          sessionStorage.removeItem(REDIRECT_TENANT_REQ_KEY);
        } catch {}
        const mapped = mapFirebaseAuthErrorBn(err);
        recordAuthDiagnostic(
          mapped.code,
          mapped.message,
          intent === 'tenant' ? 'tenant-redirect' : 'redirect'
        );
      }
    };

    handleRedirectBoot();
    return () => {
      active = false;
    };
  }, [clearAuthDiagnostic, recordAuthDiagnostic, saveSession]);

  const updatePendingCount = useCallback((next: number | ((prev: number) => number)) => {
    setPendingSyncCount((prev) => {
      const val = typeof next === 'function' ? next(prev) : next;
      const clamped = Math.max(0, val);
      writePendingSyncCount(clamped);
      return clamped;
    });
  }, []);



  useEffect(() => {
    setIsOwner(authSession.isLoggedIn && authSession.role === 'admin' && !authSession.readOnly);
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

  const buildSessionHeaders = useCallback(
    (includeJsonContentType = false): Record<string, string> => {
      const headers = buildAdminHeaders(includeJsonContentType);
      const sToken =
        sharedAdminToken ||
        (() => {
          try {
            return localStorage.getItem(SHARED_ADMIN_TOKEN_STORAGE_KEY) || '';
          } catch {
            return '';
          }
        })();
      const tToken =
        tenantToken ||
        (() => {
          try {
            return localStorage.getItem(TENANT_TOKEN_STORAGE_KEY) || '';
          } catch {
            return '';
          }
        })();
      if (sToken) headers['x-shared-admin-token'] = sToken;
      if (tToken) headers['x-tenant-token'] = tToken;
      return headers;
    },
    [buildAdminHeaders, sharedAdminToken, tenantToken]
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

  // Real-time read-only Firestore listener for Approved Shared Admin (Custom Token claim enforced by Firestore Rules)
  useEffect(() => {
    if (
      !firebaseAuthReady ||
      !firebaseUser ||
      !isFirebaseSharedAdmin ||
      !authSession.isLoggedIn ||
      authSession.role !== 'shared_admin'
    ) {
      return;
    }

    const unsub = subscribeSharedAdminReadOnlyRealtime(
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
        } else if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
          setSyncError('এই শেয়ার অ্যাডমিন অ্যাকাউন্টটির অনুমোদন বাতিল বা স্থগিত করা হয়েছে।');
          if (!revokingSharedAdminRef.current) {
            revokingSharedAdminRef.current = true;
            setIsFirebaseSharedAdmin(false);
            setSharedAdminToken('');
            clearAuthOnlyKeys();
            saveSession({
              isLoggedIn: false,
              role: 'guest',
              name: 'অতিথি দর্শক',
            });
            signOut(auth)
              .catch(() => {})
              .finally(() => {
                revokingSharedAdminRef.current = false;
              });
          }
        }
      }
    );

    return () => unsub();
  }, [firebaseAuthReady, firebaseUser, isFirebaseSharedAdmin, authSession.isLoggedIn, authSession.role, saveSession]);

  // Real-time read-only Firestore listener for Room-PIN Tenant (Custom Token claim enforced by Firestore Rules)
  useEffect(() => {
    if (
      !firebaseAuthReady ||
      !firebaseUser ||
      !isFirebaseTenantPin ||
      !authSession.isLoggedIn ||
      authSession.role !== 'tenant' ||
      !authSession.roomNo
    ) {
      return;
    }

    const unsub = subscribeTenantPinReadOnlyRealtime(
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
        } else if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
          setSyncError('এই রুমের পিনটি বাতিল বা নিষ্ক্রিয় করা হয়েছে।');
          if (!revokingTenantPinRef.current) {
            revokingTenantPinRef.current = true;
            setIsFirebaseTenantPin(false);
            setTenantToken('');
            clearAuthOnlyKeys();
            saveSession({
              isLoggedIn: false,
              role: 'guest',
              name: 'অতিথি দর্শক',
            });
            signOut(auth)
              .catch(() => {})
              .finally(() => {
                revokingTenantPinRef.current = false;
              });
          }
        }
      }
    );

    return () => unsub();
  }, [firebaseAuthReady, firebaseUser, isFirebaseTenantPin, authSession.isLoggedIn, authSession.role, authSession.roomNo, saveSession]);

  // Real-time Firestore listener for Approved Tenant (+ live approval watcher while pending!)
  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUser || isFirebaseAdmin || isFirebaseSharedAdmin || isFirebaseTenantPin) return;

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
  }, [firebaseAuthReady, firebaseUser, isFirebaseAdmin, isFirebaseSharedAdmin, isFirebaseTenantPin, authSession.isLoggedIn, authSession.role, authSession.roomNo, saveSession]);

  useEffect(() => {
    if (
      !firebaseAuthReady ||
      !firebaseUser ||
      isFirebaseAdmin ||
      isFirebaseSharedAdmin ||
      isFirebaseTenantPin ||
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
    isFirebaseSharedAdmin,
    isFirebaseTenantPin,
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

  // Clear any existing Custom Token session (Shared Admin / Tenant PIN) before starting Google OAuth
  const clearCustomTokenSessionBeforeGoogleAuth = useCallback(async () => {
    const current = auth.currentUser;
    let shouldClear = isFirebaseSharedAdmin || isFirebaseTenantPin;
    if (current && !shouldClear) {
      const hasGoogleProvider = Boolean(
        current.providerData?.some((p) => p?.providerId === 'google.com')
      );
      if (!hasGoogleProvider) {
        shouldClear = true;
      } else {
        try {
          const tok = await current.getIdTokenResult();
          const claims = tok?.claims as Record<string, unknown> | undefined;
          if (
            claims?.role === 'shared_admin' ||
            (claims?.role === 'tenant' && claims?.authType === 'pin')
          ) {
            shouldClear = true;
          }
        } catch {
          // Ignore transient token inspection errors
        }
      }
    }
    if (shouldClear) {
      setIsFirebaseSharedAdmin(false);
      setIsFirebaseTenantPin(false);
      setSharedAdminToken('');
      setTenantToken('');
      clearAuthOnlyKeys();
      if (current) {
        try {
          await signOut(auth);
        } catch {}
        setFirebaseUser(null);
      }
    }
  }, [isFirebaseSharedAdmin, isFirebaseTenantPin]);

  // Redirect-based Admin Google Connect (ideal fallback for Android Chrome / standalone PWA / popup blockers)
  const connectAdminGoogleRedirect = useCallback(async (bypassInFlightLock = false): Promise<{
    success: boolean;
    error?: string;
    redirecting?: boolean;
  }> => {
    if (!bypassInFlightLock && googleAuthInFlightRef.current) {
      return {
        success: false,
        error: 'Google যাচাই ইতোমধ্যে চালু রয়েছে। অনুগ্রহ করে অপেক্ষা করুন।',
      };
    }
    googleAuthInFlightRef.current = true;
    clearAuthDiagnostic();
    try {
      await clearCustomTokenSessionBeforeGoogleAuth();
      try {
        sessionStorage.setItem(REDIRECT_INTENT_KEY, 'admin');
      } catch {}
      await signInWithRedirect(auth, googleProvider);
      return { success: true, redirecting: true };
    } catch (err: unknown) {
      googleAuthInFlightRef.current = false;
      try {
        sessionStorage.removeItem(REDIRECT_INTENT_KEY);
      } catch {}
      const mapped = mapFirebaseAuthErrorBn(err);
      recordAuthDiagnostic(mapped.code, mapped.message, 'redirect');
      return {
        success: false,
        error: mapped.message,
      };
    }
  }, [clearAuthDiagnostic, clearCustomTokenSessionBeforeGoogleAuth, recordAuthDiagnostic]);

  // Connect Admin Firebase Google Account (One-time per device; persists across sessions)
  const connectAdminGoogle = useCallback(async (): Promise<{
    success: boolean;
    error?: string;
    needsPinSetup?: boolean;
    redirecting?: boolean;
  }> => {
    if (googleAuthInFlightRef.current) {
      return {
        success: false,
        error: 'Google লগইন ইতোমধ্যে চালু রয়েছে। অনুগ্রহ করে অপেক্ষা করুন।',
      };
    }
    googleAuthInFlightRef.current = true;
    clearAuthDiagnostic();
    try {
      await clearCustomTokenSessionBeforeGoogleAuth();
      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;
      const isValidAdmin = await verifyAdminAccount(user);
      if (!isValidAdmin) {
        const fsErr = getLastAdminVerifyError();
        const userMeta = getAuthUserDiagnosticMeta(user);
        const normalizedEmail = getNormalizedAuthEmail(user);
        const emailMatches = normalizedEmail === ADMIN_GOOGLE_EMAIL.trim().toLowerCase();
        await signOut(auth);
        setFirebaseUser(null);
        setIsFirebaseAdmin(false);
        const diagCode = !emailMatches
          ? 'unauthorized-admin-email'
          : !user.emailVerified
          ? 'admin-email-unverified'
          : 'admin-profile-verify-failed';
        const msg = !emailMatches
          ? `শুধুমাত্র কর্তৃপক্ষের অনুমোদিত Google অ্যাকাউন্ট (${ADMIN_GOOGLE_EMAIL}) দিয়ে এডমিন ক্লাউড সংযোগ করা যাবে।`
          : !user.emailVerified
          ? 'আপনার Google ইমেইলটি Firebase-এ verified নয়। অনুগ্রহ করে Google অ্যাকাউন্ট পুনরায় যাচাই করে চেষ্টা করুন।'
          : `সঠিক এডমিন ইমেইল পাওয়া গেলেও Firestore এডমিন রেকর্ড যাচাই করা যায়নি${fsErr?.code ? ` (${fsErr.code})` : ''}। ইন্টারনেট সংযোগ বা Firestore Rules পরীক্ষা করে আবার চেষ্টা করুন।`;
        recordAuthDiagnostic(diagCode, msg, 'popup', {
          ...userMeta,
          ...(diagCode === 'admin-profile-verify-failed' && fsErr
            ? {
                firestoreErrorCode: fsErr.step ? `${fsErr.code} (${fsErr.step})` : fsErr.code,
                firestoreErrorMessage: fsErr.message,
              }
            : {}),
        });
        return {
          success: false,
          error: msg,
        };
      }
      setFirebaseUser(user);
      setIsFirebaseAdmin(true);
      setFirebaseConnected(true);
      setSyncError(null);
      clearAuthDiagnostic();
      const cfg = await fetchAdminPinConfigFromFirestore().catch(() => readLocalPinConfig());
      setCloudPinConfig(cfg ?? null);
      if (cfg) writeLocalPinConfig(cfg);
      return { success: true, needsPinSetup: !cfg };
    } catch (err: unknown) {
      const mapped = mapFirebaseAuthErrorBn(err);
      recordAuthDiagnostic(mapped.code, mapped.message, 'popup');
      if (
        mapped.code === 'auth/popup-blocked' ||
        mapped.code === 'auth/operation-not-supported-in-this-environment'
      ) {
        const redirectRes = await connectAdminGoogleRedirect(true);
        if (redirectRes.redirecting) {
          return {
            success: false,
            redirecting: true,
            error: 'পপ-আপ ব্লক থাকায় Google Redirect লগইন চালু হচ্ছে... অনুগ্রহ করে অপেক্ষা করুন।',
          };
        }
        return {
          success: false,
          error: redirectRes.error || mapped.message,
        };
      }
      return {
        success: false,
        error: mapped.message,
      };
    } finally {
      googleAuthInFlightRef.current = false;
    }
  }, [clearAuthDiagnostic, clearCustomTokenSessionBeforeGoogleAuth, connectAdminGoogleRedirect, recordAuthDiagnostic]);

  // First-run PIN setup (zero hardcoded PIN in code)
  const setupAdminPin = useCallback(
    async (newPin: string): Promise<AdminLoginResult> => {
      const cleanPin = toEnDigits(newPin).trim();
      if (cleanPin.length < 4) {
        return { success: false, error: 'নতুন পিন কমপক্ষে ৪ সংখ্যার হতে হবে।' };
      }

      const currentUser = auth.currentUser;
      if (isFirebaseAdmin && currentUser) {
        try {
          const cfg = await saveAdminPinConfigToFirestore(cleanPin, currentUser.uid);
          setCloudPinConfig(cfg);
          writeLocalPinConfig(cfg);
          setAdminPin(cleanPin);
          setSyncError(null);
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
          // Do not lock out verified hridoyrifat754@gmail.com Admin if Firestore write fails temporarily
          const localCfg = await createSaltedPinConfig(cleanPin, currentUser.uid);
          setCloudPinConfig(localCfg);
          writeLocalPinConfig(localCfg);
          setAdminPin(cleanPin);
          const msg = err instanceof Error ? err.message : String(err);
          const warnMsg =
            msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')
              ? 'Firestore-এ পিন সিঙ্ক অপেক্ষমাণ (Security Rules/App Check যাচাই করুন), তবে এই ফোনে নিরাপদভাবে লগইন চালু হয়েছে।'
              : 'Firestore-এ পিন সিঙ্ক অপেক্ষমাণ, তবে এই ফোনে নিরাপদভাবে লগইন চালু হয়েছে।';
          setSyncError(warnMsg);
          updatePendingCount((c) => c + 1);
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
          return { success: true, offline: true, error: warnMsg };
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
    [isFirebaseAdmin, saveSession, updatePendingCount]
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
      const currentAdminUser = auth.currentUser;
      if (isFirebaseAdmin && currentAdminUser) {
        let remoteCfg: AdminPinConfigDoc | null = cloudPinConfig ?? null;
        if (navigator.onLine) {
          try {
            remoteCfg = await fetchAdminPinConfigFromFirestore();
            setCloudPinConfig(remoteCfg);
            if (remoteCfg) writeLocalPinConfig(remoteCfg);
          } catch {}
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
                const savedCfg = await saveAdminPinConfigToFirestore(cleanPin, currentAdminUser.uid).catch(
                  async () => createSaltedPinConfig(cleanPin, currentAdminUser.uid)
                );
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

        const localCfg = readLocalPinConfig();
        if (localCfg) {
          const validLocal = await verifyPinAgainstConfig(cleanPin, localCfg);
          if (validLocal) {
            if (navigator.onLine) {
              const savedCfg = await saveAdminPinConfigToFirestore(cleanPin, currentAdminUser.uid).catch(
                () => localCfg
              );
              setCloudPinConfig(savedCfg);
              writeLocalPinConfig(savedCfg);
            }
            return completeAdminSuccess(!navigator.onLine);
          }
          return { success: false, error: 'ভুল পিন কোড! সঠিক এডমিন পিন দিন।' };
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

  // Lock Admin PIN session while preserving Google Auth token in IndexedDB for instant PIN-only re-entry.
  // For read-only Shared Admin custom-token sessions, always sign out of Firebase Auth so access ends immediately.
  const logoutAdmin = useCallback(() => {
    const wasCustomTokenSession = isFirebaseSharedAdmin || isFirebaseTenantPin;
    setAdminPin('');
    setAdminToken('');
    setSharedAdminToken('');
    setTenantToken('');
    setSharedAdmins([]);
    setTenantPinStatuses([]);
    setIsOwner(false);
    setIsFirebaseSharedAdmin(false);
    setIsFirebaseTenantPin(false);
    migrationRanForUidRef.current = null;
    clearAuthOnlyKeys();
    saveSession({
      isLoggedIn: false,
      role: 'guest',
      name: 'অতিথি দর্শক',
    });
    if (wasCustomTokenSession) {
      signOut(auth).catch(() => {});
    }
  }, [isFirebaseSharedAdmin, isFirebaseTenantPin, saveSession]);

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
          await clearCustomTokenSessionBeforeGoogleAuth();
          let targetUser =
            auth.currentUser &&
            getNormalizedAuthEmail(auth.currentUser) !== ADMIN_GOOGLE_EMAIL.trim().toLowerCase()
              ? auth.currentUser
              : null;
          if (!targetUser) {
            if (googleAuthInFlightRef.current) {
              return {
                success: false,
                error: 'Google যাচাই ইতোমধ্যে চালু রয়েছে। অনুগ্রহ করে অপেক্ষা করুন।',
              };
            }
            googleAuthInFlightRef.current = true;
            try {
              const cred = await signInWithPopup(auth, googleProvider);
              targetUser = cred.user;
            } finally {
              googleAuthInFlightRef.current = false;
            }
          }
          if (
            targetUser &&
            getNormalizedAuthEmail(targetUser) === ADMIN_GOOGLE_EMAIL.trim().toLowerCase()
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
          recordAuthDiagnostic(mapped.code, mapped.message, 'tenant-popup');
          if (
            mapped.code === 'auth/popup-blocked' ||
            mapped.code === 'auth/operation-not-supported-in-this-environment'
          ) {
            try {
              sessionStorage.setItem(REDIRECT_INTENT_KEY, 'tenant');
              sessionStorage.setItem(
                REDIRECT_TENANT_REQ_KEY,
                JSON.stringify({ roomNo: num, phone, tenantName })
              );
              await signInWithRedirect(auth, googleProvider);
              return {
                success: false,
                error: 'পপ-আপ ব্লক থাকায় Google Redirect লগইন চালু হচ্ছে... অনুগ্রহ করে অপেক্ষা করুন।',
              };
            } catch (redirectErr: unknown) {
              const rMapped = mapFirebaseAuthErrorBn(redirectErr);
              recordAuthDiagnostic(rMapped.code, rMapped.message, 'tenant-redirect');
              return { success: false, error: rMapped.message };
            }
          }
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
    [clearCustomTokenSessionBeforeGoogleAuth, recordAuthDiagnostic, saveSession]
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
    const wasCustomTokenSession = isFirebaseSharedAdmin || isFirebaseTenantPin;
    setAdminPin('');
    setAdminToken('');
    setSharedAdminToken('');
    setTenantToken('');
    setSharedAdmins([]);
    setTenantPinStatuses([]);
    setIsOwner(false);
    setIsFirebaseSharedAdmin(false);
    setIsFirebaseTenantPin(false);
    clearAuthOnlyKeys();
    saveSession({
      isLoggedIn: false,
      role: 'guest',
      name: 'অতিথি দর্শক',
    });
    if (wasCustomTokenSession) {
      signOut(auth).catch(() => {});
    }
  }, [isFirebaseSharedAdmin, isFirebaseTenantPin, saveSession]);

  // Refresh Main Admin access-management metadata (Shared Admins + Tenant PIN statuses)
  const refreshAccessManagementData = useCallback(async () => {
    if (!authSession.isLoggedIn || authSession.role !== 'admin') return;

    let loadedShared = false;
    let loadedPins = false;

    if (isFirebaseAdmin && auth.currentUser) {
      try {
        const [fsShared, fsPins] = await Promise.all([
          fetchSharedAdminsFromFirestore(),
          fetchTenantPinStatusesFromFirestore(),
        ]);
        setSharedAdmins(fsShared);
        setTenantPinStatuses(fsPins);
        loadedShared = true;
        loadedPins = true;
      } catch {}
    }

    if (expressAvailableRef.current !== false && navigator.onLine) {
      try {
        const headers = buildAdminHeaders(false);
        const [resShared, resPins] = await Promise.all([
          fetchWithTimeout('/api/shared-admins', { headers }, 4000),
          fetchWithTimeout('/api/tenant-pins', { headers }, 4000),
        ]);
        if (isJsonResponse(resShared) && resShared.ok) {
          expressAvailableRef.current = true;
          const data = await resShared.json();
          if (Array.isArray(data?.sharedAdmins) && !loadedShared) {
            setSharedAdmins(data.sharedAdmins);
          } else if (Array.isArray(data?.sharedAdmins) && data.sharedAdmins.length > 0 && loadedShared) {
            setSharedAdmins((prev) => {
              const map = new Map<string, SharedAdminRecord>();
              prev.forEach((p) => map.set(p.id, p));
              data.sharedAdmins.forEach((s: SharedAdminRecord) => {
                if (!map.has(s.id)) map.set(s.id, s);
              });
              return Array.from(map.values());
            });
          }
        }
        if (isJsonResponse(resPins) && resPins.ok) {
          expressAvailableRef.current = true;
          const data = await resPins.json();
          if (Array.isArray(data?.tenantPins) && !loadedPins) {
            setTenantPinStatuses(data.tenantPins);
          } else if (Array.isArray(data?.tenantPins) && data.tenantPins.length > 0 && loadedPins) {
            setTenantPinStatuses((prev) => {
              const map = new Map<number, TenantPinStatusRecord>();
              prev.forEach((p) => map.set(p.roomNo, p));
              data.tenantPins.forEach((s: TenantPinStatusRecord) => {
                if (!map.has(s.roomNo)) map.set(s.roomNo, s);
              });
              return Array.from(map.values()).sort((a, b) => a.roomNo - b.roomNo);
            });
          }
        }
      } catch {}
    }
  }, [authSession.isLoggedIn, authSession.role, buildAdminHeaders, isFirebaseAdmin]);

  useEffect(() => {
    if (authSession.isLoggedIn && authSession.role === 'admin' && !authSession.readOnly) {
      refreshAccessManagementData();
    }
  }, [authSession.isLoggedIn, authSession.role, authSession.readOnly, isFirebaseAdmin, refreshAccessManagementData]);

  // Shared Admin / Read-Only Viewer Login (Viewer PIN only — NO Gmail/Google login; server-verified, fail-closed)
  const loginSharedAdmin = useCallback(
    async (
      pin: string,
      labelOrId?: string
    ): Promise<{ success: boolean; error?: string; viewer?: { id: string; label: string } }> => {
      const cleanPin = toEnDigits(pin).trim();
      if (cleanPin.length < 4) {
        return { success: false, error: 'কমপক্ষে ৪ সংখ্যার ভিউয়ার পিন দিন।' };
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { success: false, error: 'ইন্টারনেট সংযোগ নেই। ভিউয়ার লগইনের জন্য অনলাইন হোন।' };
      }

      try {
        const res = await fetchWithTimeout(
          '/api/auth/shared-admin-login',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: cleanPin, labelOrId: labelOrId?.trim() || undefined }),
          },
          10000
        );
        if (!isJsonResponse(res)) {
          return {
            success: false,
            error:
              'এই হোস্টিংয়ে ভিউয়ার পিন যাচাইয়ের নিরাপদ সার্ভার API চালু নেই। নিরাপত্তার কারণে ব্রাউজারে পিন যাচাই বন্ধ রাখা হয়েছে।',
          };
        }
        const data = await res.json();
        if (!res.ok || !data?.success) {
          return { success: false, error: data?.error || 'ভুল বা অনুমোদিত নয় এমন ভিউয়ার পিন।' };
        }

        const hasCustomToken = typeof data.customToken === 'string' && data.customToken.length > 0;
        const hasExpressToken =
          typeof data.sharedAdminToken === 'string' && data.sharedAdminToken.length > 0;

        if (!hasCustomToken && !hasExpressToken) {
          return {
            success: false,
            error: 'সার্ভার থেকে নিরাপদ লগইন টোকেন পাওয়া যায়নি। আবার চেষ্টা করুন।',
          };
        }

        if (hasCustomToken) {
          try {
            await signInWithCustomToken(auth, data.customToken);
          } catch (authErr) {
            return {
              success: false,
              error:
                mapFirebaseAuthErrorBn(authErr)?.message ||
                'নিরাপদ সেশন চালু করা যায়নি। Firebase Auth সেটিংস পরীক্ষা করুন।',
            };
          }
        }

        setAdminPin('');
        setAdminToken('');
        setTenantToken('');
        setSharedAdmins([]);
        setTenantPinStatuses([]);
        setIsOwner(false);
        setIsFirebaseAdmin(false);
        setIsFirebaseSharedAdmin(hasCustomToken);
        clearAuthOnlyKeys();
        if (hasExpressToken && !hasCustomToken) {
          expressAvailableRef.current = true;
          try {
            localStorage.setItem(SHARED_ADMIN_TOKEN_STORAGE_KEY, data.sharedAdminToken);
          } catch {}
          setSharedAdminToken(data.sharedAdminToken);
        } else {
          setSharedAdminToken('');
        }
        saveSession({
          isLoggedIn: true,
          role: 'shared_admin',
          name: data.viewer?.label || 'শেয়ার অ্যাডমিন (শুধু দর্শন)',
          title: 'শুধু দর্শন',
          viewerId: data.viewer?.id,
          viewerLabel: data.viewer?.label,
          readOnly: true,
        });
        return {
          success: true,
          viewer: data.viewer ? { id: data.viewer.id, label: data.viewer.label } : undefined,
        };
      } catch {
        return {
          success: false,
          error: 'নিরাপদ সার্ভারে সংযোগ করা যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।',
        };
      }
    },
    [saveSession]
  );

  // Regular Tenant Login via Room Number + Unique Room PIN (NO Gmail/Google login; server-verified, fail-closed)
  const loginTenantPin = useCallback(
    async (roomNo: number, pin: string): Promise<TenantLoginResult> => {
      const num = Number(roomNo);
      const cleanPin = toEnDigits(pin).trim();
      if (!Number.isFinite(num) || num < 1 || num > 35) {
        return { success: false, error: 'সঠিক রুম নম্বর (১–৩৫) নির্বাচন করুন।' };
      }
      if (cleanPin.length < 4) {
        return { success: false, error: 'কমপক্ষে ৪ সংখ্যার রুম পিন দিন।' };
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return {
          success: false,
          offline: true,
          error: 'ইন্টারনেট সংযোগ নেই। রুম পিন যাচাইয়ের জন্য অনলাইন হোন।',
        };
      }

      try {
        const res = await fetchWithTimeout(
          '/api/auth/tenant-pin-login',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ roomNo: Math.floor(num), pin: cleanPin }),
          },
          10000
        );
        if (!isJsonResponse(res)) {
          return {
            success: false,
            error:
              'এই হোস্টিংয়ে রুম পিন যাচাইয়ের নিরাপদ সার্ভার API চালু নেই। নিরাপত্তার কারণে ব্রাউজারে পিন যাচাই বন্ধ রাখা হয়েছে।',
          };
        }
        const data = await res.json();
        if (!res.ok || !data?.success) {
          return {
            success: false,
            error: data?.error || 'রুম নম্বর বা পিন সঠিক নয়।',
          };
        }

        const hasCustomToken = typeof data.customToken === 'string' && data.customToken.length > 0;
        const hasExpressToken = typeof data.tenantToken === 'string' && data.tenantToken.length > 0;

        if (!hasCustomToken && !hasExpressToken) {
          return {
            success: false,
            error: 'সার্ভার থেকে নিরাপদ লগইন টোকেন পাওয়া যায়নি। আবার চেষ্টা করুন।',
          };
        }

        if (hasCustomToken) {
          try {
            await signInWithCustomToken(auth, data.customToken);
          } catch (authErr) {
            return {
              success: false,
              error:
                mapFirebaseAuthErrorBn(authErr)?.message ||
                'নিরাপদ সেশন চালু করা যায়নি। Firebase Auth সেটিংস পরীক্ষা করুন।',
            };
          }
        }

        setAdminPin('');
        setAdminToken('');
        setSharedAdminToken('');
        setSharedAdmins([]);
        setTenantPinStatuses([]);
        setIsOwner(false);
        setIsFirebaseAdmin(false);
        setIsFirebaseSharedAdmin(false);
        setIsFirebaseTenantPin(hasCustomToken);
        clearAuthOnlyKeys();
        if (hasExpressToken && !hasCustomToken) {
          expressAvailableRef.current = true;
          try {
            localStorage.setItem(TENANT_TOKEN_STORAGE_KEY, data.tenantToken);
          } catch {}
          setTenantToken(data.tenantToken);
        } else {
          setTenantToken('');
        }

        const userRoom = Number(data.user?.roomNo || Math.floor(num));
        saveSession({
          isLoggedIn: true,
          role: 'tenant',
          name: data.user?.name || `ভাড়াটিয়া (রুম ${userRoom})`,
          roomNo: userRoom,
          roomId: data.user?.roomId || `room-${userRoom}`,
          floor: data.user?.floor || ROOM_FLOOR_MAP[userRoom] || 2,
          phone: data.user?.phone || '',
          readOnly: true,
        });
        return {
          success: true,
          offline: false,
          user: data.user,
        };
      } catch {
        return {
          success: false,
          error: 'নিরাপদ সার্ভারে সংযোগ করা যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।',
        };
      }
    },
    [saveSession]
  );

  // Main Admin: Create Shared Admin / Read-Only Viewer account
  const createSharedAdmin = useCallback(
    async (
      label: string,
      pin: string,
      note?: string,
      autoApprove = true
    ): Promise<{ success: boolean; error?: string }> => {
      if (!authSession.isLoggedIn || authSession.role !== 'admin' || authSession.readOnly) {
        return { success: false, error: 'শুধুমাত্র মূল এডমিন এই কাজটি করতে পারবেন।' };
      }
      const cleanLabel = label.trim();
      const cleanPin = toEnDigits(pin).trim();
      if (!cleanLabel) return { success: false, error: 'ভিউয়ারের নাম বা পরিচয় দিন।' };
      if (cleanPin.length < 4) return { success: false, error: 'পিন কমপক্ষে ৪ সংখ্যার হতে হবে।' };

      const desiredStatus: SharedAdminStatus = autoApprove ? 'approved' : 'pending';
      let createdRecord: SharedAdminRecord | null = null;

      if (expressAvailableRef.current !== false && navigator.onLine) {
        try {
          const res = await fetchWithTimeout(
            '/api/shared-admins',
            {
              method: 'POST',
              headers: buildAdminHeaders(true),
              body: JSON.stringify({
                label: cleanLabel,
                pin: cleanPin,
                note: note?.trim() || '',
                status: desiredStatus,
              }),
            },
            6000
          );
          if (isJsonResponse(res)) {
            expressAvailableRef.current = true;
            const data = await res.json();
            if (!res.ok) {
              return { success: false, error: data?.error || 'শেয়ার এডমিন তৈরি করা যায়নি।' };
            }
            createdRecord = data.sharedAdmin as SharedAdminRecord;
          } else {
            expressAvailableRef.current = false;
          }
        } catch {}
      }

      if (isFirebaseAdmin && auth.currentUser) {
        try {
          const fsRecord = await saveSharedAdminToFirestore(
            cleanLabel,
            cleanPin,
            auth.currentUser.uid,
            note?.trim() || '',
            autoApprove
          );
          createdRecord = fsRecord;
        } catch (err: any) {
          if (!createdRecord) {
            return {
              success: false,
              error: err?.message || 'Firestore-এ শেয়ার এডমিন সংরক্ষণ ব্যর্থ হয়েছে।',
            };
          }
        }
      }

      if (!createdRecord) {
        return {
          success: false,
          error: 'সার্ভার বা Firestore সংযোগ না থাকায় শেয়ার এডমিন তৈরি করা যায়নি।',
        };
      }

      setSharedAdmins((prev) => [createdRecord!, ...prev.filter((p) => p.id !== createdRecord!.id)]);
      return { success: true };
    },
    [authSession.isLoggedIn, authSession.readOnly, authSession.role, buildAdminHeaders, isFirebaseAdmin]
  );

  // Main Admin: Approve / Suspend / Revoke Shared Admin
  const updateSharedAdminStatus = useCallback(
    async (viewerId: string, status: SharedAdminStatus): Promise<{ success: boolean; error?: string }> => {
      if (!authSession.isLoggedIn || authSession.role !== 'admin' || authSession.readOnly) {
        return { success: false, error: 'শুধুমাত্র মূল এডমিন এই কাজটি করতে পারবেন।' };
      }

      let updatedAny = false;
      if (expressAvailableRef.current !== false && navigator.onLine) {
        try {
          const res = await fetchWithTimeout(
            `/api/shared-admins/${encodeURIComponent(viewerId)}`,
            {
              method: 'PATCH',
              headers: buildAdminHeaders(true),
              body: JSON.stringify({ status }),
            },
            6000
          );
          if (isJsonResponse(res)) {
            expressAvailableRef.current = true;
            const data = await res.json();
            if (!res.ok) {
              return { success: false, error: data?.error || 'স্ট্যাটাস আপডেট ব্যর্থ হয়েছে।' };
            }
            updatedAny = true;
          } else {
            expressAvailableRef.current = false;
          }
        } catch {}
      }

      if (isFirebaseAdmin && auth.currentUser) {
        try {
          await updateSharedAdminStatusInFirestore(viewerId, status);
          updatedAny = true;
        } catch (err: any) {
          if (!updatedAny) {
            return { success: false, error: err?.message || 'Firestore স্ট্যাটাস আপডেট ব্যর্থ।' };
          }
        }
      }

      if (!updatedAny) {
        return { success: false, error: 'সার্ভার বা Firestore সংযোগ পাওয়া যায়নি।' };
      }

      const nowIso = new Date().toISOString();
      setSharedAdmins((prev) =>
        prev.map((v) =>
          v.id === viewerId
            ? {
                ...v,
                status,
                updatedAt: nowIso,
                approvedAt: status === 'approved' ? nowIso : v.approvedAt,
                revokedAt: status === 'revoked' ? nowIso : v.revokedAt,
              }
            : v
        )
      );
      return { success: true };
    },
    [authSession.isLoggedIn, authSession.readOnly, authSession.role, buildAdminHeaders, isFirebaseAdmin]
  );

  // Main Admin: Reset Shared Admin Viewer PIN
  const resetSharedAdminPin = useCallback(
    async (viewerId: string, newPin: string): Promise<{ success: boolean; error?: string }> => {
      if (!authSession.isLoggedIn || authSession.role !== 'admin' || authSession.readOnly) {
        return { success: false, error: 'শুধুমাত্র মূল এডমিন এই কাজটি করতে পারবেন।' };
      }
      const cleanPin = toEnDigits(newPin).trim();
      if (cleanPin.length < 4) return { success: false, error: 'নতুন পিন কমপক্ষে ৪ সংখ্যার হতে হবে।' };

      let updatedAny = false;
      if (expressAvailableRef.current !== false && navigator.onLine) {
        try {
          const res = await fetchWithTimeout(
            `/api/shared-admins/${encodeURIComponent(viewerId)}`,
            {
              method: 'PATCH',
              headers: buildAdminHeaders(true),
              body: JSON.stringify({ newPin: cleanPin }),
            },
            6000
          );
          if (isJsonResponse(res)) {
            expressAvailableRef.current = true;
            const data = await res.json();
            if (!res.ok) {
              return { success: false, error: data?.error || 'পিন রিসেট ব্যর্থ হয়েছে।' };
            }
            updatedAny = true;
          } else {
            expressAvailableRef.current = false;
          }
        } catch {}
      }

      if (isFirebaseAdmin && auth.currentUser) {
        try {
          await resetSharedAdminPinInFirestore(viewerId, cleanPin);
          updatedAny = true;
        } catch (err: any) {
          if (!updatedAny) {
            return { success: false, error: err?.message || 'Firestore-এ পিন রিসেট ব্যর্থ হয়েছে।' };
          }
        }
      }

      if (!updatedAny) {
        return { success: false, error: 'সার্ভার বা Firestore সংযোগ পাওয়া যায়নি।' };
      }

      setSharedAdmins((prev) =>
        prev.map((v) =>
          v.id === viewerId ? { ...v, updatedAt: new Date().toISOString() } : v
        )
      );
      return { success: true };
    },
    [authSession.isLoggedIn, authSession.readOnly, authSession.role, buildAdminHeaders, isFirebaseAdmin]
  );

  // Main Admin: Set or Reset Tenant Room PIN (salted hash only — never plaintext)
  const setTenantRoomPin = useCallback(
    async (roomNo: number, pin: string): Promise<{ success: boolean; error?: string }> => {
      if (!authSession.isLoggedIn || authSession.role !== 'admin' || authSession.readOnly) {
        return { success: false, error: 'শুধুমাত্র মূল এডমিন রুম পিন সেট করতে পারবেন।' };
      }
      const num = Number(roomNo);
      const cleanPin = toEnDigits(pin).trim();
      if (!Number.isFinite(num) || num < 1 || num > 35) {
        return { success: false, error: 'সঠিক রুম নম্বর (১–৩৫) নির্বাচন করুন।' };
      }
      if (cleanPin.length < 4) {
        return { success: false, error: 'রুম পিন কমপক্ষে ৪ সংখ্যার হতে হবে।' };
      }

      let updatedRecord: TenantPinStatusRecord | null = null;
      if (expressAvailableRef.current !== false && navigator.onLine) {
        try {
          const res = await fetchWithTimeout(
            `/api/tenant-pins/${num}`,
            {
              method: 'POST',
              headers: buildAdminHeaders(true),
              body: JSON.stringify({ pin: cleanPin }),
            },
            6000
          );
          if (isJsonResponse(res)) {
            expressAvailableRef.current = true;
            const data = await res.json();
            if (!res.ok) {
              return { success: false, error: data?.error || 'রুম পিন সেভ করা যায়নি।' };
            }
            updatedRecord = data.tenantPin as TenantPinStatusRecord;
          } else {
            expressAvailableRef.current = false;
          }
        } catch {}
      }

      if (isFirebaseAdmin && auth.currentUser) {
        try {
          const fsRecord = await saveTenantPinToFirestore(num, cleanPin, auth.currentUser.uid);
          updatedRecord = fsRecord;
        } catch (err: any) {
          if (!updatedRecord) {
            return { success: false, error: err?.message || 'Firestore-এ রুম পিন সেভ ব্যর্থ হয়েছে।' };
          }
        }
      }

      if (!updatedRecord) {
        return { success: false, error: 'সার্ভার বা Firestore সংযোগ পাওয়া যায়নি।' };
      }

      setTenantPinStatuses((prev) =>
        [...prev.filter((p) => p.roomNo !== num), updatedRecord!].sort((a, b) => a.roomNo - b.roomNo)
      );
      return { success: true };
    },
    [authSession.isLoggedIn, authSession.readOnly, authSession.role, buildAdminHeaders, isFirebaseAdmin]
  );

  // Main Admin: Revoke Tenant Room PIN
  const revokeTenantRoomPin = useCallback(
    async (roomNo: number): Promise<{ success: boolean; error?: string }> => {
      if (!authSession.isLoggedIn || authSession.role !== 'admin' || authSession.readOnly) {
        return { success: false, error: 'শুধুমাত্র মূল এডমিন রুম পিন বাতিল করতে পারবেন।' };
      }
      const num = Number(roomNo);
      let updatedAny = false;

      if (expressAvailableRef.current !== false && navigator.onLine) {
        try {
          const res = await fetchWithTimeout(
            `/api/tenant-pins/${num}/revoke`,
            {
              method: 'POST',
              headers: buildAdminHeaders(true),
            },
            6000
          );
          if (isJsonResponse(res)) {
            expressAvailableRef.current = true;
            const data = await res.json();
            if (!res.ok) {
              return { success: false, error: data?.error || 'রুম পিন বাতিল ব্যর্থ হয়েছে।' };
            }
            updatedAny = true;
          } else {
            expressAvailableRef.current = false;
          }
        } catch {}
      }

      if (isFirebaseAdmin && auth.currentUser) {
        try {
          await revokeTenantPinInFirestore(num, auth.currentUser.uid);
          updatedAny = true;
        } catch (err: any) {
          if (!updatedAny) {
            return { success: false, error: err?.message || 'Firestore-এ পিন বাতিল ব্যর্থ হয়েছে।' };
          }
        }
      }

      if (!updatedAny) {
        return { success: false, error: 'সার্ভার বা Firestore সংযোগ পাওয়া যায়নি।' };
      }

      const nowIso = new Date().toISOString();
      setTenantPinStatuses((prev) =>
        prev.map((p) =>
          p.roomNo === num
            ? { ...p, hasPin: false, status: 'revoked', revokedAt: nowIso, updatedAt: nowIso }
            : p
        )
      );
      return { success: true };
    },
    [authSession.isLoggedIn, authSession.readOnly, authSession.role, buildAdminHeaders, isFirebaseAdmin]
  );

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

        const headers = buildSessionHeaders(false);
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
  }, [buildSessionHeaders]);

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
      if (
        authSession.role === 'shared_admin' ||
        authSession.role === 'tenant' ||
        authSession.readOnly
      ) {
        return {
          success: false,
          error: 'শুধু দর্শন (Read-Only) মোডে কোনো পরিবর্তন সংরক্ষণ করা যাবে না।',
        };
      }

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
            await clearAllFirestoreTransactionalDocs();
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
        return { success: true, error: msg || 'ক্লাউড সিঙ্ক অপেক্ষমাণ রয়েছে।' };
      } finally {
        setIsSyncing(false);
        isSavingRef.current = false;
      }
    },
    [adminPin, authSession.readOnly, authSession.role, buildAdminHeaders, isFirebaseAdmin, isOwner, updatePendingCount]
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
      if (!mig) {
        return {
          success: false,
          message: 'ক্লাউড সিঙ্ক সম্পন্ন হয়নি। অনুগ্রহ করে সংযোগ ও Firestore Rules পরীক্ষা করুন।',
        };
      }
      updatePendingCount(0);
      if (mig.migrated) {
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

  // Safe automatic synchronization after reconnecting to the internet
  useEffect(() => {
    if (
      !isOnline ||
      pendingSyncCount <= 0 ||
      !isFirebaseAdmin ||
      !firebaseUser ||
      !authSession.isLoggedIn ||
      authSession.role !== 'admin' ||
      isSyncing
    ) {
      if (pendingSyncCount === 0) autoSyncDoneForCountRef.current = -1;
      return;
    }
    if (autoSyncDoneForCountRef.current === pendingSyncCount) return;

    const timer = setTimeout(() => {
      autoSyncDoneForCountRef.current = pendingSyncCount;
      syncPendingNow();
    }, 2000);

    return () => clearTimeout(timer);
  }, [
    authSession.isLoggedIn,
    authSession.role,
    firebaseUser,
    isFirebaseAdmin,
    isOnline,
    isSyncing,
    pendingSyncCount,
    syncPendingNow,
  ]);

  // Change Admin PIN (Syncs across ALL Android phones via Firestore adminConfig/pinLock + Express/local)
  const changeAdminPin = useCallback(
    async (currentPin: string, newPin: string): Promise<{ success: boolean; error?: string }> => {
      const cleanCurrent = toEnDigits(currentPin).trim();
      const cleanNew = toEnDigits(newPin).trim();
      if (cleanNew.length < 4) {
        return { success: false, error: 'নতুন পিন কমপক্ষে ৪ সংখ্যার হতে হবে।' };
      }

      if (isFirebaseAdmin && auth.currentUser) {
        const cfg = cloudPinConfig || (await fetchAdminPinConfigFromFirestore().catch(() => null)) || readLocalPinConfig();
        if (cfg) {
          const valid = await verifyPinAgainstConfig(cleanCurrent, cfg);
          if (!valid) {
            return { success: false, error: 'বর্তমান পিনটি সঠিক নয়!' };
          }
        }
        const savedCfg = await saveAdminPinConfigToFirestore(cleanNew, auth.currentUser.uid);
        setCloudPinConfig(savedCfg);
        writeLocalPinConfig(savedCfg);
        setAdminPin(cleanNew);
      }

      if (expressAvailableRef.current === true && navigator.onLine) {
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
        } catch {}
      }

      setAdminPin(cleanNew);
      setIsOwner(true);
      return { success: true };
    },
    [cloudPinConfig, isFirebaseAdmin]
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
    authDiagnostic,
    clearAuthDiagnostic,
    pendingSyncCount,
    firebaseAuthReady,
    firebaseUser,
    isFirebaseAdmin,
    isFirebaseSharedAdmin,
    firebaseConnected,
    cloudPinConfig,
    tenantCloudProfile,
    sharedAdmins,
    tenantPinStatuses,
    refreshAccessManagementData,
    createSharedAdmin,
    updateSharedAdminStatus,
    resetSharedAdminPin,
    setTenantRoomPin,
    revokeTenantRoomPin,
    connectAdminGoogle,
    connectAdminGoogleRedirect,
    setupAdminPin,
    loginAdmin,
    logoutAdmin,
    disconnectCloudAccount,
    loginSharedAdmin,
    loginTenant,
    loginTenantPin,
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
