import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  doc,
  getDocFromServer,
  Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { isSmartTVBrowser } from './utils/tvCompat';

export const ADMIN_GOOGLE_EMAIL = 'hridoyrifat754@gmail.com';
export const BUILDING_DOC_ID = 'alam-khan-building';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

const recaptchaSiteKey = (
  (firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey ||
  (import.meta as { env?: Record<string, string> }).env?.VITE_FIREBASE_RECAPTCHA_SITE_KEY ||
  ''
).trim();

export const hasAppCheckSiteKey = Boolean(recaptchaSiteKey);

if (typeof window !== 'undefined' && recaptchaSiteKey) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('App Check init skipped:', err);
  }
}

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

function createFirestoreInstance(): Firestore {
  if (isSmartTVBrowser()) {
    try {
      return initializeFirestore(
        app,
        {
          localCache: memoryLocalCache(),
          experimentalForceLongPolling: true,
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db: Firestore = createFirestoreInstance();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function logFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = logFirestoreError(error, operationType, path);
  // Keep auth identifiers and diagnostic metadata out of user-facing error messages.
  // The detailed error remains available in the browser console for troubleshooting.
  throw new Error(`Firestore ${operationType} failed at ${path || 'unknown path'}: ${errInfo.error}`);
}

export interface SafeAuthEnvInfo {
  origin: string;
  hostname: string;
  authDomain: string;
  projectId: string;
  hasAppCheckSiteKey: boolean;
  online: boolean;
  isStandalonePwa: boolean;
  isInAppBrowser: boolean;
  storageAvailable: boolean;
}

export interface AuthDiagnosticInfo extends SafeAuthEnvInfo {
  code: string;
  message: string;
  method?: 'popup' | 'redirect' | 'tenant-popup' | 'tenant-redirect';
  returnedEmail?: string | null;
  returnedProviderEmail?: string | null;
  returnedProviderId?: string | null;
  returnedEmailVerified?: boolean | null;
  firestoreErrorCode?: string | null;
  firestoreErrorMessage?: string | null;
  timestamp: string;
}

export function getNormalizedAuthEmail(
  user:
    | {
        email?: string | null;
        providerData?: ReadonlyArray<{ providerId?: string | null; email?: string | null }>;
      }
    | null
    | undefined
): string {
  if (!user) return '';
  const direct = (user.email || '').trim().toLowerCase();
  if (direct) return direct;
  const firstProvider = (user.providerData?.[0]?.email || '').trim().toLowerCase();
  if (firstProvider) return firstProvider;
  const googleProviderEntry = (
    user.providerData?.find((p) => p?.providerId === 'google.com')?.email || ''
  )
    .trim()
    .toLowerCase();
  return googleProviderEntry;
}

export function getAuthUserDiagnosticMeta(
  user:
    | {
        email?: string | null;
        emailVerified?: boolean | null;
        providerData?: ReadonlyArray<{ providerId?: string | null; email?: string | null }>;
      }
    | null
    | undefined
): Pick<
  AuthDiagnosticInfo,
  'returnedEmail' | 'returnedProviderEmail' | 'returnedProviderId' | 'returnedEmailVerified'
> {
  if (!user) {
    return {
      returnedEmail: null,
      returnedProviderEmail: null,
      returnedProviderId: null,
      returnedEmailVerified: null,
    };
  }
  const providerIds = (user.providerData || [])
    .map((p) => p?.providerId)
    .filter((id): id is string => Boolean(id));
  return {
    returnedEmail: user.email ?? null,
    returnedProviderEmail: user.providerData?.[0]?.email ?? null,
    returnedProviderId: providerIds.length > 0 ? providerIds.join(', ') : null,
    returnedEmailVerified: typeof user.emailVerified === 'boolean' ? user.emailVerified : null,
  };
}

export function detectInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /FBAN|FBAV|FB_IAB|Instagram|Messenger|WhatsApp|Line\/|Twitter|Snapchat|; wv\)/i.test(ua);
}

function checkStorageAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const key = '__ak_storage_probe__';
    window.localStorage.setItem(key, '1');
    window.localStorage.removeItem(key);
    window.sessionStorage.setItem(key, '1');
    window.sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function getSafeAuthDiagnostics(): SafeAuthEnvInfo {
  const isWin = typeof window !== 'undefined';
  const isStandalonePwa = isWin
    ? Boolean(
        window.matchMedia?.('(display-mode: standalone)').matches ||
          (window.navigator as { standalone?: boolean }).standalone
      )
    : false;

  return {
    origin: isWin ? window.location.origin : '',
    hostname: isWin ? window.location.hostname : '',
    authDomain: firebaseConfig.authDomain || '',
    projectId: firebaseConfig.projectId || '',
    hasAppCheckSiteKey,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    isStandalonePwa,
    isInAppBrowser: detectInAppBrowser(),
    storageAvailable: checkStorageAvailable(),
  };
}

export function mapFirebaseAuthErrorBn(err: unknown): {
  code: string;
  message: string;
  isUnauthorizedDomain?: boolean;
  isOfflineOrNetwork?: boolean;
  isAppCheckOrInternal?: boolean;
  shouldTryRedirect?: boolean;
} {
  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code || '')
      : '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  const lowerMsg = rawMsg.toLowerCase();
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const inApp = detectInAppBrowser();

  if (
    rawCode === 'auth/app-check-token-is-invalid' ||
    rawCode === 'auth/firebase-app-check-token-is-invalid' ||
    lowerMsg.includes('app check token is invalid') ||
    lowerMsg.includes('app-check-token-is-invalid')
  ) {
    return {
      code: rawCode || 'auth/firebase-app-check-token-is-invalid',
      isAppCheckOrInternal: true,
      message:
        'Firebase App Check যাচাই ব্যর্থ হয়েছে (401 App Check token invalid)। Firebase Console > App Check > APIs > Authentication (Identity Toolkit)-এ App Check enforcement বন্ধ (Unenforce) করুন অথবা সঠিক reCAPTCHA v3 Site Key যুক্ত করে পুনরায় Build/Deploy করুন।',
    };
  }
  if (rawCode === 'auth/internal-error' || lowerMsg.includes('auth/internal-error')) {
    const appCheckHint = hasAppCheckSiteKey
      ? 'Firebase App Check কনফিগ, reCAPTCHA ডোমেইন ও কুকি সেটিংস যাচাই করুন।'
      : 'অ্যাপে App Check Site Key সেট করা নেই (VITE_FIREBASE_RECAPTCHA_SITE_KEY খালি)। Firebase Console-এ Authentication-এর জন্য App Check Enforcement চালু থাকলে তা বন্ধ (Unenforce) করুন, অথবা নিচের Redirect পদ্ধতিতে চেষ্টা করুন।';
    const browserHint = inApp
      ? ' আপনি ইন-অ্যাপ ব্রাউজার (Facebook/WhatsApp/Messenger) ব্যবহার করছেন — Chrome ব্রাউজারে খুলুন।'
      : '';
    return {
      code: 'auth/internal-error',
      isAppCheckOrInternal: true,
      shouldTryRedirect: true,
      message: `Google লগইন পপ-আপ অভ্যন্তরীণ ত্রুটি (auth/internal-error): ${appCheckHint}${browserHint}`,
    };
  }
  if (rawCode === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
    return {
      code: 'auth/unauthorized-domain',
      isUnauthorizedDomain: true,
      message: `ডোমেইন অনুমোদিত নয় (auth/unauthorized-domain): "${host}" ডোমেইনটি Firebase Authentication > Authorized Domains-এ যুক্ত নেই। অনুগ্রহ করে Firebase Console-এ এই ডোমেইন অনুমোদন করুন, অথবা অনুমোদিত ওয়েবসাইট (${firebaseConfig.projectId}.web.app) থেকে লগইন করুন।`,
    };
  }
  if (rawCode === 'auth/unauthorized-continue-uri') {
    return {
      code: rawCode,
      isUnauthorizedDomain: true,
      message: `রিডাইরেক্ট ডোমেইন অনুমোদিত নয় (auth/unauthorized-continue-uri): "${host}" ডোমেইনটি Firebase Authorized Domains-এ যোগ করুন।`,
    };
  }
  if (rawCode === 'auth/popup-closed-by-user') {
    return {
      code: rawCode,
      message: 'Google যাচাই পপ-আপটি বন্ধ করা হয়েছে। আবার চেষ্টা করুন অথবা নিচের Redirect পদ্ধতি ব্যবহার করুন।',
    };
  }
  if (rawCode === 'auth/cancelled-popup-request') {
    return {
      code: rawCode,
      message: 'আগের Google পপ-আপটি বাতিল হয়েছে। অনুগ্রহ করে আবার একবার চাপুন।',
    };
  }
  if (rawCode === 'auth/popup-blocked') {
    return {
      code: rawCode,
      shouldTryRedirect: true,
      message: 'ব্রাউজার পপ-আপ ব্লক করেছে (auth/popup-blocked)। Redirect পদ্ধতিতে চেষ্টা করা হচ্ছে বা Chrome-এ Pop-ups অনুমতি দিন।',
    };
  }
  if (rawCode === 'auth/web-storage-unsupported') {
    return {
      code: rawCode,
      message: 'এই ব্রাউজারে Cookies/Web Storage বন্ধ রয়েছে (auth/web-storage-unsupported)। Chrome সেটিংসে Cookies চালু করুন অথবা Incognito বন্ধ করে চেষ্টা করুন।',
    };
  }
  if (rawCode === 'auth/missing-or-invalid-nonce') {
    return {
      code: rawCode,
      message: 'নিরাপত্তা টোকেন (nonce) যাচাই ব্যর্থ হয়েছে। অনুগ্রহ করে পেজটি রিফ্রেশ করে আবার চেষ্টা করুন।',
    };
  }
  if (rawCode === 'auth/invalid-credential') {
    return {
      code: rawCode,
      message: 'Google পরিচয়পত্র যাচাই ব্যর্থ হয়েছে (auth/invalid-credential)। আবার Google অ্যাকাউন্ট নির্বাচন করুন।',
    };
  }
  if (rawCode === 'auth/operation-not-allowed') {
    return {
      code: rawCode,
      message: 'Firebase Console-এ Google Sign-In Provider সক্রিয় নেই (auth/operation-not-allowed)।',
    };
  }
  if (rawCode === 'auth/operation-not-supported-in-this-environment') {
    return {
      code: rawCode,
      shouldTryRedirect: true,
      message: 'এই ব্রাউজার মোডে Google পপ-আপ সমর্থিত নয়। Redirect পদ্ধতিতে চেষ্টা করুন অথবা Chrome ব্রাউজারে খুলুন।',
    };
  }
  if (rawCode === 'auth/network-request-failed') {
    return {
      code: rawCode,
      isOfflineOrNetwork: true,
      message: 'Google সার্ভারের সাথে নেটওয়ার্ক সংযোগ ব্যর্থ হয়েছে। ইন্টারনেট সংযোগ পরীক্ষা করুন।',
    };
  }
  if (rawCode === 'auth/invalid-api-key' || rawCode === 'auth/app-deleted') {
    return {
      code: rawCode,
      message: `Firebase কনফিগারেশন ত্রুটি (${rawCode})। অনুগ্রহ করে Firebase কনফিগ যাচাই করুন।`,
    };
  }
  if (lowerMsg.includes('permission') || lowerMsg.includes('insufficient')) {
    return {
      code: 'permission-denied',
      message: 'Firestore Security Rules অনুমতি পায়নি (permission-denied)। অনুগ্রহ করে আপনার অ্যাকাউন্ট ও Rules যাচাই করুন।',
    };
  }
  if (rawMsg.includes('Quota exceeded')) {
    return {
      code: 'resource-exhausted',
      message: 'Firebase দৈনিক ফ্রি কোটা সীমা পূর্ণ হয়েছে।',
    };
  }
  return {
    code: rawCode || 'unknown',
    message: rawCode
      ? `Google লগইন ত্রুটি (${rawCode}): অনুগ্রহ করে অনুমোদিত ডোমেইন, App Check ও ইন্টারনেট সংযোগ পরীক্ষা করুন।`
      : 'Google ক্লাউড সংযোগ সম্পন্ন হয়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
  };
}

export interface ConnectionTestResult {
  connected: boolean;
  offline?: boolean;
  quotaExceeded?: boolean;
  error?: string;
}

export async function testFirestoreConnection(): Promise<ConnectionTestResult> {
  try {
    await Promise.race([
      getDocFromServer(doc(db, 'test', 'connection')),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Firestore connection probe timed out')), 4000)
      ),
    ]);
    return { connected: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (
      message.includes('the client is offline') ||
      message.includes('unavailable') ||
      message.includes('timed out')
    ) {
      console.warn('Firestore client is offline or slow.');
      return { connected: false, offline: true, error: message };
    }
    if (message.includes('Quota exceeded')) {
      return { connected: false, quotaExceeded: true, error: message };
    }
    // Missing/insufficient permissions on test/connection proves Firestore responded online!
    if (
      message.toLowerCase().includes('permission') ||
      message.toLowerCase().includes('insufficient')
    ) {
      return { connected: true };
    }
    return { connected: false, error: message };
  }
}

export { firebaseConfig };
