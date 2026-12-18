import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer,
  Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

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

export function mapFirebaseAuthErrorBn(err: unknown): {
  code: string;
  message: string;
  isUnauthorizedDomain?: boolean;
  isOfflineOrNetwork?: boolean;
} {
  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code || '')
      : '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (rawCode === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
    return {
      code: 'auth/unauthorized-domain',
      isUnauthorizedDomain: true,
      message: `ডোমেইন অনুমোদিত নয় (auth/unauthorized-domain): "${host}" ডোমেইনটি Firebase Authentication > Authorized Domains-এ যুক্ত নেই। অনুগ্রহ করে Firebase Console বা Firebase Setup-এ এই ডোমেইন অনুমোদন করুন, অথবা অনুমোদিত ওয়েবসাইট (${firebaseConfig.projectId}.web.app) থেকে লগইন করুন।`,
    };
  }
  if (rawCode === 'auth/popup-closed-by-user') {
    return {
      code: rawCode,
      message: 'Google যাচাই পপ-আপটি বন্ধ করা হয়েছে। আবার চেষ্টা করুন।',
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
      message: 'ব্রাউজার পপ-আপ ব্লক করেছে (auth/popup-blocked)। ব্রাউজার সেটিংস থেকে Pop-ups অনুমতি দিয়ে আবার চেষ্টা করুন।',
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
      message: 'এই ব্রাউজার মোডে Google পপ-আপ সমর্থিত নয়। অনুগ্রহ করে Chrome ব্রাউজারে অ্যাপটি খুলুন।',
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
  if (rawMsg.toLowerCase().includes('permission') || rawMsg.toLowerCase().includes('insufficient')) {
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
      ? `Google লগইন ত্রুটি (${rawCode}): অনুগ্রহ করে অনুমোদিত ডোমেইন ও ইন্টারনেট সংযোগ পরীক্ষা করুন।`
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
