import React, { useState, useEffect } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import {
  ShieldCheck,
  User,
  Lock,
  Unlock,
  Key,
  X,
  Check,
  AlertCircle,
  Home,
  Phone,
  LogOut,
  Clock,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Wifi,
  WifiOff,
  Sparkles,
  Headphones,
  Cloud,
  Eye,
  KeyRound,
} from 'lucide-react';
import { AuthSession, Room, TenantLoginApproval } from '../types';
import {
  ROOM_FLOOR_MAP,
  FLOOR_NAMES_BN,
  HRIDOY_HELP_MESSAGE,
  SUPPORT_PHONES,
  formatNum,
  APP_LOGO,
} from '../constants';
import { AdminLoginResult, TenantLoginResult } from '../hooks/useCloudSync';
import { AuthDiagnosticInfo } from '../firebase';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  authSession: AuthSession;
  rooms: Room[];
  loginApprovals: TenantLoginApproval[];
  isOnline: boolean;
  firebaseUser?: FirebaseUser | null;
  isFirebaseAdmin?: boolean;
  firebaseConnected?: boolean;
  hasCloudPinConfigured?: boolean | null;
  authDiagnostic?: AuthDiagnosticInfo | null;
  onClearAuthDiagnostic?: () => void;
  onConnectAdminGoogle?: () => Promise<{
    success: boolean;
    error?: string;
    needsPinSetup?: boolean;
    redirecting?: boolean;
  }>;
  onConnectAdminGoogleRedirect?: () => Promise<{
    success: boolean;
    error?: string;
    redirecting?: boolean;
  }>;
  onSetupAdminPin?: (newPin: string) => Promise<AdminLoginResult>;
  onDisconnectCloud?: () => Promise<void>;
  loginAdmin: (pin: string) => Promise<AdminLoginResult>;
  logoutAdmin: () => void;
  loginTenant: (
    roomNo: number,
    phone?: string,
    tenantName?: string,
    localRooms?: Room[],
    localApprovals?: TenantLoginApproval[]
  ) => Promise<TenantLoginResult>;
  loginSharedAdmin?: (pin: string, labelOrId?: string) => Promise<{
    success: boolean;
    error?: string;
    viewer?: { id: string; label: string };
  }>;
  loginTenantPin?: (roomNo: number, pin: string) => Promise<TenantLoginResult>;
  onOpenAdminSharePanel?: () => void;
  loginUser: (name: string) => Promise<{ success: boolean; error?: string; offline?: boolean }>;
  logoutUser: () => void;
  changeAdminPin: (oldPin: string, newPin: string) => Promise<{ success: boolean; error?: string }>;
  onApproveTenant: (
    roomNo: number,
    status: 'approved' | 'rejected' | 'pending',
    tenantName?: string,
    phone?: string,
    approvalId?: string
  ) => Promise<void>;
  onUpdateApprovalsLocal?: (approvals: TenantLoginApproval[]) => void;
  initialTab?: 'admin' | 'shared_admin' | 'user' | 'approvals';
  onSuccessToast?: (msg: string) => void;
  onOpenHelp?: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  authSession,
  rooms,
  loginApprovals,
  isOnline,
  firebaseUser,
  isFirebaseAdmin = false,
  firebaseConnected = false,
  hasCloudPinConfigured,
  authDiagnostic,
  onClearAuthDiagnostic,
  onConnectAdminGoogle,
  onConnectAdminGoogleRedirect,
  onSetupAdminPin,
  onDisconnectCloud,
  loginAdmin,
  logoutAdmin,
  loginTenant,
  loginSharedAdmin,
  loginTenantPin,
  onOpenAdminSharePanel,
  loginUser,
  logoutUser,
  changeAdminPin,
  onApproveTenant,
  onUpdateApprovalsLocal,
  initialTab = 'admin',
  onSuccessToast,
  onOpenHelp,
}) => {
  const [activeTab, setActiveTab] = useState<'admin' | 'shared_admin' | 'user' | 'approvals' | 'pin-change'>(initialTab);

  // Admin form
  const [adminPin, setAdminPin] = useState('');
  const [showGoogleConnectPrompt, setShowGoogleConnectPrompt] = useState(false);
  const [showPinSetupMode, setShowPinSetupMode] = useState(false);
  const [setupPin, setSetupPin] = useState('');
  const [setupPinConfirm, setSetupPinConfirm] = useState('');

  // Shared Admin (Read-Only Viewer) form
  const [viewerPin, setViewerPin] = useState('');
  const [viewerLabel, setViewerLabel] = useState('');

  // Tenant/User form
  const [userLoginType, setUserLoginType] = useState<'tenant_pin' | 'tenant' | 'general'>('tenant_pin');
  const [roomNoInput, setRoomNoInput] = useState<number>(1);
  const [tenantPinInput, setTenantPinInput] = useState('');
  const [tenantNameInput, setTenantNameInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [generalName, setGeneralName] = useState('');

  // Pin change form
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  // Pre-approve room selector in Approvals tab
  const [quickApproveRoom, setQuickApproveRoom] = useState<number>(1);

  // States
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingState, setPendingState] = useState<{ roomNo: number; message: string } | null>(null);
  const [welcomeSuccess, setWelcomeSuccess] = useState<{
    name: string;
    subtitle: string;
    offline?: boolean;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setErrorMsg('');
      setPendingState(null);
      setWelcomeSuccess(null);
      setShowGoogleConnectPrompt(false);
      setShowPinSetupMode(false);
      setSetupPin('');
      setSetupPinConfirm('');
    }
  }, [isOpen, initialTab]);

  // Auto-unlock tenant screen immediately when Admin approves from another phone in real time
  useEffect(() => {
    if (
      isOpen &&
      pendingState &&
      authSession.isLoggedIn &&
      authSession.role === 'tenant' &&
      authSession.roomNo
    ) {
      const displayName = authSession.name || `রুম ${authSession.roomNo} ভাড়াটিয়া`;
      setPendingState(null);
      setWelcomeSuccess({
        name: displayName,
        subtitle: `রুম নম্বর ${formatNum(authSession.roomNo, true)} (${
          FLOOR_NAMES_BN[ROOM_FLOOR_MAP[authSession.roomNo] || 2]
        }) — এডমিন অনুমোদিত`,
        offline: false,
      });
      onSuccessToast?.(`ওয়েলকাম ${displayName}! এডমিন অনুমতি দিয়েছেন।`);
    }
  }, [isOpen, pendingState, authSession, onSuccessToast]);

  if (!isOpen) return null;

  const selectedRoomObj = rooms.find((r) => r.no === Number(roomNoInput));
  const selectedRoomApproval = loginApprovals.find((a) => Number(a.roomNo) === Number(roomNoInput));
  const pendingApprovals = loginApprovals.filter((a) => a.status === 'pending');

  // Preview welcome name on the login form for everyone
  const previewWelcomeName =
    activeTab === 'admin'
      ? 'হৃদয় (মূল এডমিন)'
      : activeTab === 'shared_admin'
      ? viewerLabel.trim() || 'শেয়ার অ্যাডমিন (ভিউয়ার)'
      : userLoginType === 'tenant_pin' || userLoginType === 'tenant'
      ? tenantNameInput.trim() || selectedRoomObj?.name?.trim() || `রুম ${formatNum(roomNoInput, true)} ভাড়াটিয়া`
      : generalName.trim() || 'সম্মানিত ইউজার';

  // Handler: Read-Only Shared Admin Viewer PIN Login
  const handleSharedAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginSharedAdmin) return;
    setErrorMsg('');
    setPendingState(null);
    if (!viewerPin.trim()) {
      setErrorMsg('অনুগ্রহ করে ভিউয়ার পিন কোড দিন।');
      return;
    }
    setLoading(true);
    const res = await loginSharedAdmin(viewerPin, viewerLabel.trim() || undefined);
    setLoading(false);
    if (res.success) {
      const displayName = res.viewer?.label || viewerLabel.trim() || 'শেয়ার অ্যাডমিন';
      onSuccessToast?.(`শেয়ার অ্যাডমিন (${displayName}) — শুধু দর্শন মোড চালু হয়েছে।`);
      setViewerPin('');
      setWelcomeSuccess({
        name: displayName,
        subtitle: 'শেয়ার অ্যাডমিন (শুধু দর্শন / Read-Only মোড)',
      });
    } else {
      setErrorMsg(res.error || 'ভিউয়ার লগইন ব্যর্থ হয়েছে।');
    }
  };

  // Handler: One-time Google Cloud Admin Connect per device
  const handleConnectAdminGoogle = async () => {
    if (!onConnectAdminGoogle) return;
    setErrorMsg('');
    setLoading(true);
    const res = await onConnectAdminGoogle();
    setLoading(false);

    if (res.success) {
      setShowGoogleConnectPrompt(false);
      if (res.needsPinSetup) {
        setShowPinSetupMode(true);
        onSuccessToast?.('Google ক্লাউড সংযুক্ত হয়েছে! এখন আপনার এডমিন পিন সেট করুন।');
      } else {
        onSuccessToast?.('Google ক্লাউড সংযুক্ত হয়েছে! এবার আপনার পিন দিয়ে লগইন করুন।');
      }
    } else if (res.redirecting) {
      setErrorMsg(res.error || 'Google Redirect লগইন চালু হচ্ছে...');
    } else {
      setErrorMsg(res.error || 'Google ক্লাউড সংযোগ ব্যর্থ হয়েছে।');
    }
  };

  // Handler: Redirect-based Google Login (recommended fallback for Android Chrome / mobile / popup blockers)
  const handleConnectAdminGoogleRedirect = async () => {
    if (!onConnectAdminGoogleRedirect) return;
    setErrorMsg('');
    setLoading(true);
    const res = await onConnectAdminGoogleRedirect();
    if (!res.redirecting) {
      setLoading(false);
      if (!res.success) {
        setErrorMsg(res.error || 'Redirect লগইন চালু করা যায়নি।');
      }
    }
  };

  // Handler: First-run PIN Setup (no hardcoded PIN fallback)
  const handleSetupAdminPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSetupAdminPin) return;
    setErrorMsg('');
    if (setupPin.trim().length < 4) {
      setErrorMsg('নতুন পিন কমপক্ষে ৪ সংখ্যার হতে হবে।');
      return;
    }
    if (setupPin.trim() !== setupPinConfirm.trim()) {
      setErrorMsg('পিন এবং নিশ্চিতকরণ পিন মিলছে না!');
      return;
    }

    setLoading(true);
    const res = await onSetupAdminPin(setupPin);
    setLoading(false);

    if (res.success) {
      onSuccessToast?.('নতুন এডমিন পিন সেট ও লগইন সফল হয়েছে!');
      setSetupPin('');
      setSetupPinConfirm('');
      setShowPinSetupMode(false);
      setWelcomeSuccess({
        name: 'হৃদয় (এডমিন)',
        subtitle: res.offline
          ? res.error || 'নিরাপদ এনক্রিপ্টেড পিন সেট হয়েছে (ক্লাউড সিঙ্ক অপেক্ষমাণ)'
          : 'Firestore Online Cloud Sync সক্রিয় হয়েছে',
        offline: res.offline,
      });
    } else {
      if (res.needsGoogleConnect) setShowGoogleConnectPrompt(true);
      setErrorMsg(res.error || 'পিন সেটআপ ব্যর্থ হয়েছে।');
    }
  };

  // Handler: Admin PIN Login (Online + Offline)
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setPendingState(null);
    setLoading(true);

    const res = await loginAdmin(adminPin);
    setLoading(false);

    if (res.success) {
      const msg = res.offline
        ? 'অফলাইন মোডে এডমিন (হৃদয়) লগইন সফল!'
        : 'কর্তৃপক্ষ হৃদয় (এডমিন) হিসেবে লগইন সফল!';
      onSuccessToast?.(msg);
      setAdminPin('');
      setShowGoogleConnectPrompt(false);
      setShowPinSetupMode(false);
      setWelcomeSuccess({
        name: 'হৃদয় (এডমিন)',
        subtitle: res.offline ? 'অফলাইন এডমিন সেশন চালু হয়েছে' : 'অনলাইন ক্লাউড এডমিন সেশন চালু হয়েছে',
        offline: res.offline,
      });
    } else {
      if (res.needsGoogleConnect) {
        setShowGoogleConnectPrompt(true);
      }
      if (res.needsPinSetup) {
        setShowPinSetupMode(true);
      }
      setErrorMsg(res.error || 'ভুল পিন কোড! এডমিন লগইন ব্যর্থ।');
    }
  };

  // Handler: Tenant or General User Login (Online + Offline + Admin Approval)
  const handleUserLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMsg('');
    setPendingState(null);
    setLoading(true);

    if (userLoginType === 'tenant_pin') {
      if (!loginTenantPin) {
        setErrorMsg('ভাড়াটিয়া রুম পিন লগইন বর্তমানে উপলব্ধ নয়।');
        setLoading(false);
        return;
      }
      if (!tenantPinInput.trim()) {
        setErrorMsg('অনুগ্রহ করে আপনার রুমের গোপন পিন লিখুন।');
        setLoading(false);
        return;
      }
      const res = await loginTenantPin(Number(roomNoInput), tenantPinInput);
      setLoading(false);
      if (res.success) {
        const displayName =
          res.user?.name || `রুম ${formatNum(roomNoInput, true)} ভাড়াটিয়া`;
        setTenantPinInput('');
        onSuccessToast?.(`ওয়েলকাম ${displayName}! রুম পিন লগইন সফল।`);
        setWelcomeSuccess({
          name: displayName,
          subtitle: `রুম নম্বর ${formatNum(roomNoInput, true)} (${FLOOR_NAMES_BN[ROOM_FLOOR_MAP[roomNoInput] || 2]}) — শুধু নিজের রুম`,
        });
      } else {
        setErrorMsg(res.error || 'রুম পিন লগইন ব্যর্থ হয়েছে।');
      }
      return;
    }

    if (userLoginType === 'tenant') {
      if (!roomNoInput) {
        setErrorMsg('অনুগ্রহ করে রুম নম্বর নির্বাচন করুন।');
        setLoading(false);
        return;
      }

      const res = await loginTenant(
        Number(roomNoInput),
        phoneInput,
        tenantNameInput.trim() || selectedRoomObj?.name,
        rooms,
        loginApprovals
      );
      setLoading(false);

      if (res.updatedApprovals && onUpdateApprovalsLocal) {
        onUpdateApprovalsLocal(res.updatedApprovals);
      }

      if (res.success) {
        const displayName =
          res.user?.name || tenantNameInput.trim() || selectedRoomObj?.name || `রুম ${roomNoInput} ভাড়াটিয়া`;
        const toastMsg = res.offline
          ? `ওয়েলকাম ${displayName}! অফলাইন লগইন সফল হয়েছে।`
          : `ওয়েলকাম ${displayName}! লগইন সফল হয়েছে।`;
        onSuccessToast?.(toastMsg);
        setWelcomeSuccess({
          name: displayName,
          subtitle: `রুম নম্বর ${formatNum(roomNoInput, true)} (${FLOOR_NAMES_BN[ROOM_FLOOR_MAP[roomNoInput] || 2]})`,
          offline: res.offline,
        });
      } else if (res.pendingApproval) {
        setPendingState({
          roomNo: Number(roomNoInput),
          message:
            res.error ||
            'লগইন করার জন্য এডমিন (হৃদয়)-এর অনুমতি প্রয়োজন। আপনার অনুরোধ পাঠানো হয়েছে।',
        });
      } else {
        setErrorMsg(res.error || 'ভাড়াটিয়া লগইন ব্যর্থ।');
      }
    } else {
      if (!generalName.trim()) {
        setErrorMsg('অনুগ্রহ করে আপনার নাম লিখুন।');
        setLoading(false);
        return;
      }
      const res = await loginUser(generalName);
      setLoading(false);
      if (res.success) {
        onSuccessToast?.(`ওয়েলকাম ${generalName.trim()}! ইউজার লগইন সফল।`);
        setWelcomeSuccess({
          name: generalName.trim(),
          subtitle: res.offline ? 'অফলাইন ইউজার সেশন' : 'সাধারণ ইউজার সেশন',
          offline: res.offline,
        });
      } else {
        setErrorMsg(res.error || 'ইউজার লগইন ব্যর্থ।');
      }
    }
  };

  // Handler: Admin PIN Change
  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (newPin.length < 4) {
      setErrorMsg('নতুন পিন কমপক্ষে ৪ সংখ্যার হতে হবে।');
      return;
    }
    if (newPin !== confirmPin) {
      setErrorMsg('নতুন পিন এবং নিশ্চিতকরণ পিন মিলছে না!');
      return;
    }

    setLoading(true);
    const result = await changeAdminPin(oldPin, newPin);
    setLoading(false);

    if (result.success) {
      onSuccessToast?.('এডমিন পিন সফলভাবে পরিবর্তন হয়েছে!');
      setOldPin('');
      setNewPin('');
      setConfirmPin('');
      setActiveTab('admin');
    } else {
      setErrorMsg(result.error || 'পিন পরিবর্তন ব্যর্থ হয়েছে।');
    }
  };

  // Handler: Logout
  const handleLogout = () => {
    if (authSession.role === 'admin') {
      logoutAdmin();
      onSuccessToast?.('এডমিন সফলভাবে লগআউট হয়েছেন।');
    } else {
      logoutUser();
      onSuccessToast?.('ইউজার সফলভাবে লগআউট হয়েছেন।');
    }
    onClose();
  };

  // Reusable Personalized Welcome & Hridoy Support Card (Shown for everyone!)
  const renderWelcomeSupportCard = (targetName: string, isPostLogin = false) => (
    <div
      className={`rounded-xl border p-3.5 text-xs transition-all ${
        isPostLogin
          ? 'bg-gradient-to-br from-emerald-50 via-teal-50 to-sky-50 border-emerald-300 shadow-sm'
          : 'bg-gradient-to-br from-indigo-50 via-sky-50/70 to-emerald-50/60 border-indigo-200'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs mt-0.5">
          <Sparkles className="w-4 h-4" />
        </div>
        <div className="space-y-1.5 flex-1">
          <div className="font-bold text-sm text-indigo-950">
            ওয়েলকাম {targetName}
          </div>
          <p className="text-slate-700 leading-relaxed text-[11.5px]">
            {HRIDOY_HELP_MESSAGE}
          </p>
          <div className="pt-1 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-600">ফোন নাম্বার:</span>
            {SUPPORT_PHONES.map((num, idx) => (
              <React.Fragment key={num}>
                <a
                  href={`tel:${num}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-md font-mono font-bold text-[11px] transition-colors shadow-2xs"
                >
                  <Phone className="w-3 h-3 text-emerald-600" />
                  <span>{num}</span>
                </a>
                {idx === 0 && <span className="text-slate-400 font-bold">/</span>}
              </React.Fragment>
            ))}
            {onOpenHelp && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenHelp();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md font-bold text-[11px] transition-colors shadow-2xs ml-auto"
              >
                <Headphones className="w-3 h-3" />
                <span>২৪/৭ হেল্প / অভিযোগ</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-6">

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 bg-slate-900 text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#f9f9f9] border border-amber-300/70 overflow-hidden shrink-0 shadow-xs flex items-center justify-center">
              <img
                src={APP_LOGO}
                alt="আলম খান বিল্ডিং"
                className="w-full h-full object-contain scale-[1.38]"
              />
            </div>
            <div>
              <h3 className="font-bold text-sm sm:text-base leading-tight">
                {activeTab === 'admin'
                  ? 'মূল এডমিন লগইন (কর্তৃপক্ষ)'
                  : activeTab === 'shared_admin'
                  ? 'শেয়ার অ্যাডমিন (Read-Only)'
                  : activeTab === 'user'
                  ? 'ভাড়াটিয়া ও ইউজার লগইন'
                  : activeTab === 'approvals'
                  ? 'ভাড়াটিয়া লগইন অনুমতি প্যানেল'
                  : 'এডমিন পিন কোড পরিবর্তন'}
              </h3>
              <p className="text-[11px] text-slate-300 flex items-center gap-2">
                <span>আলম খান বিল্ডিং · হৃদয়</span>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-slate-800 text-[10px]">
                  {isOnline ? (
                    <>
                      <Wifi className="w-2.5 h-2.5 text-emerald-400" />
                      <span className="text-emerald-300">অনলাইন ও অফলাইন</span>
                    </>
                  ) : (
                    <>
                      <WifiOff className="w-2.5 h-2.5 text-amber-400" />
                      <span className="text-amber-300">অফলাইন মোড সচল</span>
                    </>
                  )}
                </span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Current Active Session Status Strip */}
        <div className="px-5 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 truncate">
            <span className="text-slate-500 shrink-0">বর্তমান অবস্থা:</span>
            {authSession.isLoggedIn ? (
              <span
                className={`px-2 py-0.5 rounded-full font-bold text-[11px] truncate ${
                  authSession.role === 'admin'
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                    : 'bg-blue-100 text-blue-800 border border-blue-300'
                }`}
              >
                {authSession.role === 'admin' ? '👑 এডমিন' : '👤 ইউজার'} ({authSession.name})
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full font-bold text-[11px] bg-slate-200 text-slate-700">
                🔒 লগইন করা নেই
              </span>
            )}
          </div>

          {authSession.isLoggedIn && (
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold transition-colors shadow-2xs shrink-0"
            >
              <LogOut className="w-3 h-3" />
              <span>লগআউট</span>
            </button>
          )}
        </div>

        {/* Tab Switcher */}
        <div className="flex border-b border-slate-200 bg-slate-50 text-xs font-semibold overflow-x-auto">
          <button
            onClick={() => {
              setActiveTab('admin');
              setErrorMsg('');
              setPendingState(null);
              setWelcomeSuccess(null);
            }}
            className={`flex-1 py-2.5 px-2 text-center border-b-2 transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
              activeTab === 'admin'
                ? 'border-blue-600 text-blue-700 bg-white font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>মূল এডমিন</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('shared_admin');
              setErrorMsg('');
              setPendingState(null);
              setWelcomeSuccess(null);
            }}
            className={`flex-1 py-2.5 px-2 text-center border-b-2 transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
              activeTab === 'shared_admin'
                ? 'border-sky-600 text-sky-700 bg-white font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>শেয়ার এডমিন</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('user');
              setErrorMsg('');
              setPendingState(null);
              setWelcomeSuccess(null);
            }}
            className={`flex-1 py-2.5 px-2 text-center border-b-2 transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
              activeTab === 'user'
                ? 'border-blue-600 text-blue-700 bg-white font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>ভাড়াটিয়া</span>
          </button>

          {authSession.role === 'admin' && authSession.isLoggedIn && (
            <>
              <button
                onClick={() => {
                  setActiveTab('approvals');
                  setErrorMsg('');
                  setPendingState(null);
                  setWelcomeSuccess(null);
                }}
                className={`flex-1 py-2.5 px-2 text-center border-b-2 transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
                  activeTab === 'approvals'
                    ? 'border-blue-600 text-blue-700 bg-white font-bold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>অনুমতি ({formatNum(pendingApprovals.length, true)})</span>
              </button>

              <button
                onClick={() => {
                  setActiveTab('pin-change');
                  setErrorMsg('');
                  setPendingState(null);
                  setWelcomeSuccess(null);
                }}
                className={`flex-1 py-2.5 px-2 text-center border-b-2 transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
                  activeTab === 'pin-change'
                    ? 'border-blue-600 text-blue-700 bg-white font-bold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Key className="w-3.5 h-3.5" />
                <span>পিন</span>
              </button>
            </>
          )}
        </div>

        {/* Content Area */}
        <div className="p-5 space-y-4">
          {/* Post-login Success Welcome Screen */}
          {welcomeSuccess ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-emerald-700 font-bold text-sm bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <div>
                  <div>লগইন সফলভাবে সম্পন্ন হয়েছে!</div>
                  <div className="text-[11px] font-normal text-emerald-700">
                    {welcomeSuccess.subtitle}
                  </div>
                </div>
              </div>

              {renderWelcomeSupportCard(welcomeSuccess.name, true)}

              <button
                type="button"
                onClick={onClose}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors shadow-sm"
              >
                ড্যাশবোর্ডে প্রবেশ করুন
              </button>
            </div>
          ) : (
            <>
              {/* Always show personalized Welcome & Hridoy Help Message during login */}
              {activeTab !== 'approvals' && activeTab !== 'pin-change' && (
                renderWelcomeSupportCard(previewWelcomeName, false)
              )}

              {errorMsg && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{errorMsg}</span>
                </div>
              )}

              {authDiagnostic && (
                <div className="p-3 bg-slate-50 border border-slate-300 rounded-xl text-[11px] text-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">
                      লগইন ডায়াগনস্টিক (নিরাপদ তথ্য)
                    </span>
                    {onClearAuthDiagnostic && (
                      <button
                        type="button"
                        onClick={onClearAuthDiagnostic}
                        className="text-[10.5px] font-semibold text-slate-500 hover:text-slate-800"
                      >
                        বন্ধ করুন
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 font-mono text-[10px] bg-white border border-slate-200 rounded-lg p-2">
                    <div>কোড: <span className="font-bold text-rose-700">{authDiagnostic.code}</span></div>
                    <div>পদ্ধতি: <span className="font-semibold">{authDiagnostic.method || 'popup'}</span></div>
                    {authDiagnostic.returnedEmail !== undefined && (
                      <div className="truncate">
                        Email: <span className="font-bold text-slate-900">{authDiagnostic.returnedEmail || 'null (খালি)'}</span>
                      </div>
                    )}
                    {authDiagnostic.returnedProviderId !== undefined && (
                      <div className="truncate">
                        Provider ID: <span className="font-bold text-slate-900">{authDiagnostic.returnedProviderId || 'null (খালি)'}</span>
                      </div>
                    )}
                    {authDiagnostic.returnedProviderEmail !== undefined && (
                      <div className="truncate">
                        Provider Email: <span className="font-semibold text-slate-900">{authDiagnostic.returnedProviderEmail || 'null (খালি)'}</span>
                      </div>
                    )}
                    {typeof authDiagnostic.returnedEmailVerified === 'boolean' && (
                      <div>
                        Verified: <span className={authDiagnostic.returnedEmailVerified ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>{authDiagnostic.returnedEmailVerified ? 'true' : 'false'}</span>
                      </div>
                    )}
                    {authDiagnostic.firestoreErrorCode && (
                      <div className="sm:col-span-2 break-words">
                        Firestore Code: <span className="font-bold text-rose-700">{authDiagnostic.firestoreErrorCode}</span>
                      </div>
                    )}
                    {authDiagnostic.firestoreErrorMessage && (
                      <div className="sm:col-span-2 break-words">
                        Firestore Error: <span className="font-semibold text-rose-800">{authDiagnostic.firestoreErrorMessage}</span>
                      </div>
                    )}
                    <div className="truncate">Origin: <span className="font-semibold">{authDiagnostic.origin || '-'}</span></div>
                    <div className="truncate">Auth Domain: <span className="font-semibold">{authDiagnostic.authDomain || '-'}</span></div>
                    <div>App Check Key: <span className={authDiagnostic.hasAppCheckSiteKey ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>{authDiagnostic.hasAppCheckSiteKey ? 'সেট করা আছে' : 'সেট করা নেই'}</span></div>
                    <div>নেটওয়ার্ক: <span className={authDiagnostic.online ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>{authDiagnostic.online ? 'অনলাইন' : 'অফলাইন'}</span></div>
                    <div>স্টোরেজ: <span className="font-semibold">{authDiagnostic.storageAvailable ? 'সচল' : 'ব্লকড'}</span></div>
                    <div>ব্রাউজার: <span className="font-semibold">{authDiagnostic.isInAppBrowser ? 'ইন-অ্যাপ WebView' : authDiagnostic.isStandalonePwa ? 'PWA' : 'সাধারণ'}</span></div>
                  </div>
                  {authDiagnostic.isInAppBrowser && (
                    <div className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 text-[10.5px]">
                      আপনি Facebook/WhatsApp/Messenger-এর ভেতরের ব্রাউজারে আছেন। Google লগইনের জন্য অনুগ্রহ করে অ্যাপটি Chrome ব্রাউজারে খুলুন।
                    </div>
                  )}
                  {!isFirebaseAdmin && onConnectAdminGoogleRedirect && activeTab === 'admin' && (
                    <button
                      type="button"
                      disabled={loading || !isOnline}
                      onClick={handleConnectAdminGoogleRedirect}
                      className="w-full py-2 bg-slate-800 hover:bg-slate-900 disabled:bg-slate-300 text-white rounded-lg text-[11px] font-bold transition-colors"
                    >
                      বিকল্প: Redirect দিয়ে Google লগইন
                    </button>
                  )}
                </div>
              )}

              {pendingState && (
                <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-bold text-amber-900">
                        এডমিন অনুমতির জন্য অপেক্ষমাণ (রুম {formatNum(pendingState.roomNo, true)})
                      </div>
                      <p className="text-amber-800 leading-relaxed text-[11px]">
                        {pendingState.message}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleUserLogin()}
                      disabled={loading}
                      className="flex-1 py-2 px-3 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold text-[11px] flex items-center justify-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                      <span>অনুমতি হয়েছে কিনা চেক ও লগইন করুন</span>
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 1: ADMIN PIN LOGIN + FIREBASE CLOUD CONNECTION */}
              {activeTab === 'admin' && (
                <div className="space-y-4">
                  {/* Firebase Cloud Sync Connection Strip */}
                  <div
                    className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                      isFirebaseAdmin
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                        : showGoogleConnectPrompt
                        ? 'bg-amber-50 border-amber-300 text-amber-950'
                        : 'bg-sky-50/70 border-sky-200 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Cloud
                        className={`w-4 h-4 shrink-0 ${
                          isFirebaseAdmin ? 'text-emerald-600' : 'text-sky-600'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {isFirebaseAdmin && firebaseUser?.email
                            ? `ক্লাউড সংযুক্ত: ${firebaseUser.email}`
                            : firebaseConnected
                            ? 'Firebase ক্লাউড প্রস্তুত (প্রথমবার Google সংযোগ করুন)'
                            : 'Firebase ক্লাউড সিঙ্ক'}
                        </div>
                        <div className="text-[10.5px] opacity-80">
                          {isFirebaseAdmin
                            ? 'সব Android ফোনে লাইভ সিঙ্ক সক্রিয় — পরবর্তীতে শুধু পিন দিলেই চলবে'
                            : 'একবার সংযোগ করলে পরবর্তীতে শুধু পিন দিয়ে সব ফোনে ডেটা সিঙ্ক হবে'}
                        </div>
                      </div>
                    </div>

                    {isFirebaseAdmin ? (
                      onDisconnectCloud && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDisconnectCloud();
                            onSuccessToast?.('Google ক্লাউড অ্যাকাউন্ট বিচ্ছিন্ন করা হয়েছে।');
                          }}
                          className="px-2.5 py-1 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold shrink-0"
                        >
                          সংযোগ বিচ্ছিন্ন
                        </button>
                      )
                    ) : (
                      onConnectAdminGoogle && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={loading || !isOnline}
                            onClick={handleConnectAdminGoogle}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white rounded-lg text-[11px] font-bold shrink-0 shadow-2xs"
                          >
                            Google দিয়ে Firebase ক্লাউড সংযোগ করুন (প্রথমবার)
                          </button>
                          {onConnectAdminGoogleRedirect && (
                            <button
                              type="button"
                              disabled={loading || !isOnline}
                              onClick={handleConnectAdminGoogleRedirect}
                              className="px-2.5 py-1.5 bg-white hover:bg-slate-100 disabled:bg-slate-200 text-slate-700 border border-slate-300 rounded-lg text-[10.5px] font-bold shrink-0"
                            >
                              বিকল্প: Redirect দিয়ে Google লগইন
                            </button>
                          )}
                        </div>
                      )
                    )}
                  </div>

                  {showPinSetupMode && onSetupAdminPin ? (
                    <form onSubmit={handleSetupAdminPin} className="space-y-3 pt-1">
                      <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl text-xs text-indigo-950 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold">
                          <Key className="w-4 h-4 text-indigo-600" />
                          <span>প্রথমবার এডমিন গোপন পিন সেট করুন</span>
                        </div>
                        <p className="text-[11px] text-indigo-800 leading-relaxed">
                          এই পিনটি নিরাপদ এনক্রিপ্টেড অবস্থায় Firebase Firestore ক্লাউডে সংরক্ষিত হবে এবং আপনার সব Android ফোনে একই পিনে লগইন করা যাবে।
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            নতুন পিন (কমপক্ষে ৪ সংখ্যা):
                          </label>
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={10}
                            value={setupPin}
                            onChange={(e) => setSetupPin(e.target.value)}
                            placeholder="নতুন পিন লিখুন"
                            required
                            autoFocus
                            className="w-full px-3 py-2.5 text-center text-base tracking-widest font-mono font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            পুনরায় পিন নিশ্চিত করুন:
                          </label>
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={10}
                            value={setupPinConfirm}
                            onChange={(e) => setSetupPinConfirm(e.target.value)}
                            placeholder="আবার লিখুন"
                            required
                            className="w-full px-3 py-2.5 text-center text-base tracking-widest font-mono font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={loading || !setupPin || !setupPinConfirm}
                          className="flex-1 py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2 shadow-xs"
                        >
                          <Key className="w-4 h-4" />
                          <span>{loading ? 'সংরক্ষণ হচ্ছে...' : 'পিন সেট করে প্রবেশ করুন'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowPinSetupMode(false);
                            setErrorMsg('');
                          }}
                          className="px-3 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold shrink-0"
                        >
                          পিন লগইন
                        </button>
                      </div>
                    </form>
                  ) : (
                    <form onSubmit={handleAdminLogin} className="space-y-3 pt-1">
                      <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl text-xs text-slate-700 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-blue-900">
                          <ShieldCheck className="w-4 h-4 text-blue-600" />
                          <span>নিরাপদ ও সরাসরি এডমিন পিন লগইন (হৃদয়)</span>
                        </div>
                        <p className="text-slate-600 text-[11px] leading-relaxed">
                          একবার Google ক্লাউড সংযোগ করা থাকলে পরবর্তীতে শুধু আপনার গোপন পিন কোড দিয়েই লগইন ও সব ফোনে সিঙ্ক হবে।
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          এডমিন গোপন পিন কোড:
                        </label>
                        <div className="relative">
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={10}
                            value={adminPin}
                            onChange={(e) => setAdminPin(e.target.value)}
                            placeholder="আপনার গোপন পিন দিন"
                            required
                            autoFocus
                            className="w-full px-4 py-3 text-center text-xl tracking-widest font-mono font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
                          />
                          <div className="absolute right-3 top-3.5 text-slate-400">
                            <Lock className="w-4 h-4" />
                          </div>
                        </div>
                        <span className="block text-[11px] text-slate-500 mt-1.5 text-center">
                          (অনলাইন ক্লাউড ও অফলাইন — উভয় মোডে নিরাপদভাবে কাজ করে)
                        </span>
                      </div>

                      <button
                        type="submit"
                        disabled={loading || !adminPin}
                        className="w-full py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2 shadow-xs"
                      >
                        <Unlock className="w-4 h-4" />
                        <span>{loading ? 'যাচাই করা হচ্ছে...' : 'পিন দিয়ে এডমিন লগইন করুন'}</span>
                      </button>

                      {isFirebaseAdmin && onSetupAdminPin && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowPinSetupMode(true);
                            setErrorMsg('');
                          }}
                          className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-[11px] font-semibold transition-colors flex items-center justify-center gap-1.5"
                        >
                          <Key className="w-3.5 h-3.5 text-indigo-600" />
                          <span>প্রথমবার / নতুন এডমিন গোপন পিন সেট করুন</span>
                        </button>
                      )}

                      {authSession.isLoggedIn && authSession.role === 'admin' && onOpenAdminSharePanel && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenAdminSharePanel();
                          }}
                          className="w-full py-2.5 bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5"
                        >
                          <ShieldCheck className="w-4 h-4 text-sky-700" />
                          <span>অ্যাডমিন শেয়ার ও অনুমতি প্যানেল খুলুন</span>
                        </button>
                      )}
                    </form>
                  )}
                </div>
              )}

              {/* TAB 1B: SHARED ADMIN / READ-ONLY VIEWER PIN LOGIN (NO GMAIL) */}
              {activeTab === 'shared_admin' && (
                <form onSubmit={handleSharedAdminLogin} className="space-y-3.5 pt-1">
                  <div className="p-3.5 bg-sky-50 border border-sky-200 rounded-xl text-xs text-sky-950 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold">
                      <Eye className="w-4 h-4 text-sky-700" />
                      <span>শেয়ার অ্যাডমিন — শুধু দর্শন (Read-Only) লগইন</span>
                    </div>
                    <p className="text-[11px] text-sky-800 leading-relaxed">
                      কোনো Gmail বা Google লগইন লাগবে না। মূল এডমিন (হৃদয়) কর্তৃক অনুমোদিত ভিউয়ার পিন দিয়ে ৩৫টি রুম, বিল, পেমেন্ট, রুম ডিরেক্টরি ও রসিদ দেখতে পারবেন। কোনো তথ্য পরিবর্তন বা মুছতে পারবেন না।
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      নাম / পরিচয় (ঐচ্ছিক):
                    </label>
                    <input
                      type="text"
                      value={viewerLabel}
                      onChange={(e) => setViewerLabel(e.target.value)}
                      placeholder="যেমন: ম্যানেজার"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-sky-500 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      অনুমোদিত ভিউয়ার পিন কোড *
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={10}
                      value={viewerPin}
                      onChange={(e) => setViewerPin(e.target.value)}
                      placeholder="ভিউয়ার পিন লিখুন"
                      required
                      autoFocus
                      className="w-full px-4 py-3 text-center text-xl tracking-widest font-mono font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-sky-500 outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading || !viewerPin}
                    className="w-full py-3 bg-sky-600 hover:bg-sky-700 disabled:bg-sky-300 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2 shadow-xs"
                  >
                    <Eye className="w-4 h-4" />
                    <span>{loading ? 'যাচাই করা হচ্ছে...' : 'ভিউয়ার পিন দিয়ে প্রবেশ করুন'}</span>
                  </button>
                </form>
              )}

              {/* TAB 2: USER / TENANT LOGIN */}
              {activeTab === 'user' && (
                <form onSubmit={handleUserLogin} className="space-y-3.5">
                  <div className="flex bg-slate-100 p-1 rounded-xl gap-1 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => {
                        setUserLoginType('tenant_pin');
                        setErrorMsg('');
                        setPendingState(null);
                      }}
                      className={`flex-1 py-1.5 px-1 rounded-lg transition-colors flex items-center justify-center gap-1 ${
                        userLoginType === 'tenant_pin'
                          ? 'bg-white text-indigo-700 font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>রুম + পিন</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserLoginType('tenant');
                        setErrorMsg('');
                        setPendingState(null);
                      }}
                      className={`flex-1 py-1.5 px-1 rounded-lg transition-colors flex items-center justify-center gap-1 ${
                        userLoginType === 'tenant'
                          ? 'bg-white text-blue-700 font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Home className="w-3.5 h-3.5" />
                      <span>Google অনুরোধ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserLoginType('general');
                        setErrorMsg('');
                        setPendingState(null);
                      }}
                      className={`flex-1 py-1.5 px-1 rounded-lg transition-colors flex items-center justify-center gap-1 ${
                        userLoginType === 'general'
                          ? 'bg-white text-blue-700 font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <User className="w-3.5 h-3.5" />
                      <span>সাধারণ ইউজার</span>
                    </button>
                  </div>

                  {userLoginType === 'tenant_pin' ? (
                    <div className="space-y-3">
                      <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl text-[11px] text-indigo-950 leading-relaxed">
                        <strong>Gmail ছাড়াই লগইন:</strong> মূল এডমিন (হৃদয়)-এর দেওয়া আপনার রুম নম্বর ও গোপন রুম পিন দিয়ে শুধুমাত্র আপনার নিজের রুমের বিল, পেমেন্ট ও রসিদ দেখতে পারবেন।
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          আপনার রুম নম্বর (১–৩৫):
                        </label>
                        <select
                          value={roomNoInput}
                          onChange={(e) => {
                            setRoomNoInput(Number(e.target.value));
                            setErrorMsg('');
                          }}
                          className="w-full px-3 py-2.5 text-sm font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 bg-white"
                        >
                          {Array.from({ length: 35 }, (_, i) => i + 1).map((no) => {
                            const fl = ROOM_FLOOR_MAP[no] || 2;
                            return (
                              <option key={no} value={no}>
                                রুম {formatNum(no, true)} ({FLOOR_NAMES_BN[fl]})
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          রুমের গোপন পিন কোড *
                        </label>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={10}
                          value={tenantPinInput}
                          onChange={(e) => setTenantPinInput(e.target.value)}
                          placeholder="এডমিনের দেওয়া পিন লিখুন"
                          required
                          className="w-full px-4 py-3 text-center text-xl tracking-widest font-mono font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                    </div>
                  ) : userLoginType === 'tenant' ? (
                    <>
                      <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 flex items-center justify-between gap-2">
                        <span>Google যাচাই লগইনের জন্য এডমিনের অনুমতি প্রয়োজন।</span>
                        {selectedRoomApproval?.status === 'approved' ? (
                          <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded font-bold shrink-0">
                            ✓ অনুমোদিত
                          </span>
                        ) : selectedRoomApproval?.status === 'pending' ? (
                          <span className="px-2 py-0.5 bg-amber-200 text-amber-900 rounded font-bold shrink-0">
                            ⏳ অপেক্ষমাণ
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-slate-200 text-slate-700 rounded font-bold shrink-0">
                            অনুমতি প্রয়োজন
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          আপনার রুম নম্বর নির্বাচন করুন (১ হতে ৩৫):
                        </label>
                        <select
                          value={roomNoInput}
                          onChange={(e) => {
                            setRoomNoInput(Number(e.target.value));
                            setPendingState(null);
                            setErrorMsg('');
                          }}
                          className="w-full px-3 py-2.5 text-xs font-bold border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 bg-white"
                        >
                          {Array.from({ length: 35 }, (_, i) => i + 1).map((no) => {
                            const fl = ROOM_FLOOR_MAP[no] || 2;
                            const rm = rooms.find((r) => r.no === no);
                            return (
                              <option key={no} value={no}>
                                রুম {formatNum(no, true)} ({FLOOR_NAMES_BN[fl]})
                                {rm?.name ? ` — ${rm.name}` : ''}
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            ভাড়াটিয়ার নাম:
                          </label>
                          <input
                            type="text"
                            value={tenantNameInput}
                            onChange={(e) => setTenantNameInput(e.target.value)}
                            placeholder={selectedRoomObj?.name || 'আপনার নাম লিখুন'}
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            মোবাইল নম্বর (যাচাই):
                          </label>
                          <input
                            type="tel"
                            value={phoneInput}
                            onChange={(e) => setPhoneInput(e.target.value)}
                            placeholder="01XXXXXXXXX"
                            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                          />
                        </div>
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        আপনার নাম:
                      </label>
                      <input
                        type="text"
                        value={generalName}
                        onChange={(e) => setGeneralName(e.target.value)}
                        placeholder="আপনার নাম লিখুন"
                        className="w-full px-3.5 py-2.5 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2 shadow-xs"
                  >
                    <User className="w-4 h-4" />
                    <span>
                      {loading
                        ? 'যাচাই করা হচ্ছে...'
                        : userLoginType === 'tenant_pin'
                        ? 'রুম পিন দিয়ে প্রবেশ করুন'
                        : userLoginType === 'tenant'
                        ? selectedRoomApproval?.status === 'approved'
                          ? 'ভাড়াটিয়া হিসেবে প্রবেশ করুন'
                          : 'Google দিয়ে যাচাই ও অনুরোধ পাঠান'
                        : 'ইউজার হিসেবে প্রবেশ করুন'}
                    </span>
                  </button>
                </form>
              )}

              {/* TAB 3: ADMIN TENANT APPROVAL MANAGEMENT */}
              {activeTab === 'approvals' && authSession.role === 'admin' && (
                <div className="space-y-4">
                  <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl text-xs space-y-2">
                    <div className="font-bold text-indigo-950">
                      সরাসরি যেকোনো রুমের লগইন অনুমতি দিন:
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={quickApproveRoom}
                        onChange={(e) => setQuickApproveRoom(Number(e.target.value))}
                        className="flex-1 px-2.5 py-2 text-xs font-semibold border border-indigo-300 rounded-lg bg-white"
                      >
                        {Array.from({ length: 35 }, (_, i) => i + 1).map((no) => {
                          const rm = rooms.find((r) => r.no === no);
                          return (
                            <option key={no} value={no}>
                              রুম {formatNum(no, true)} ({FLOOR_NAMES_BN[ROOM_FLOOR_MAP[no] || 2]})
                              {rm?.name ? ` — ${rm.name}` : ''}
                            </option>
                          );
                        })}
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          const rm = rooms.find((r) => r.no === quickApproveRoom);
                          await onApproveTenant(quickApproveRoom, 'approved', rm?.name, rm?.phone);
                          onSuccessToast?.(`রুম ${quickApproveRoom} লগইন অনুমোদিত হয়েছে!`);
                        }}
                        className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shrink-0"
                      >
                        ✓ অনুমতি দিন
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {loginApprovals.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
                        এখনও কোনো ভাড়াটিয়া লগইন অনুরোধ বা অনুমোদন নেই।
                      </div>
                    ) : (
                      loginApprovals.map((req) => (
                        <div
                          key={req.id || req.roomNo}
                          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                            req.status === 'pending'
                              ? 'bg-amber-50 border-amber-300'
                              : req.status === 'approved'
                              ? 'bg-emerald-50/70 border-emerald-200'
                              : 'bg-rose-50/70 border-rose-200'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 flex items-center gap-1.5">
                              <span>রুম {formatNum(req.roomNo, true)}</span>
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                  req.status === 'approved'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : req.status === 'pending'
                                    ? 'bg-amber-200 text-amber-900'
                                    : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {req.status === 'approved'
                                  ? 'অনুমোদিত'
                                  : req.status === 'pending'
                                  ? 'অনুমতি চাইছে'
                                  : 'বাতিল'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 truncate">
                              {req.tenantName} {req.phone ? `· ${req.phone}` : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {req.status !== 'approved' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onApproveTenant(req.roomNo, 'approved', req.tenantName, req.phone, req.id)
                                }
                                className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1"
                              >
                                <Check className="w-3 h-3" />
                                <span>অনুমোদন</span>
                              </button>
                            )}
                            {req.status !== 'rejected' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onApproveTenant(req.roomNo, 'rejected', req.tenantName, req.phone, req.id)
                                }
                                className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>বাতিল</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* TAB 4: CHANGE PIN */}
              {activeTab === 'pin-change' && (
                <form onSubmit={handleChangePin} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      বর্তমান এডমিন পিন:
                    </label>
                    <input
                      type="password"
                      value={oldPin}
                      onChange={(e) => setOldPin(e.target.value)}
                      placeholder="বর্তমান পিন কোড"
                      required
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      নতুন গোপন পিন (কমপক্ষে ৪ সংখ্যা):
                    </label>
                    <input
                      type="password"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value)}
                      placeholder="নতুন গোপন পিন"
                      required
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      নতুন পিন নিশ্চিত করুন:
                    </label>
                    <input
                      type="password"
                      value={confirmPin}
                      onChange={(e) => setConfirmPin(e.target.value)}
                      placeholder="পুনরায় নতুন পিন দিন"
                      required
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading || !oldPin || !newPin || !confirmPin}
                    className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2 shadow-xs"
                  >
                    <Key className="w-4 h-4" />
                    <span>{loading ? 'সংরক্ষণ করা হচ্ছে...' : 'নতুন পিন সংরক্ষণ করুন'}</span>
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
