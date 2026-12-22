import React, { useState } from 'react';
import {
  ShieldCheck,
  UserPlus,
  CheckCircle2,
  PauseCircle,
  Ban,
  KeyRound,
  Clock,
  RefreshCw,
  Eye,
  AlertCircle,
  Check,
  Lock,
} from 'lucide-react';
import { SharedAdminRecord, SharedAdminStatus } from '../types';
import { formatNum } from '../constants';

interface AdminSharePanelProps {
  sharedAdmins: SharedAdminRecord[];
  isMainAdmin: boolean;
  onRefresh: () => Promise<void>;
  onCreateSharedAdmin: (
    label: string,
    pin: string,
    note?: string,
    autoApprove?: boolean
  ) => Promise<{ success: boolean; error?: string }>;
  onUpdateStatus: (
    viewerId: string,
    status: SharedAdminStatus
  ) => Promise<{ success: boolean; error?: string }>;
  onResetPin: (
    viewerId: string,
    newPin: string
  ) => Promise<{ success: boolean; error?: string }>;
  onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const STATUS_META: Record<
  SharedAdminStatus,
  { label: string; badgeClass: string; icon: React.ReactNode }
> = {
  pending: {
    label: 'অনুমোদনের অপেক্ষায়',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
    icon: <Clock className="w-3.5 h-3.5 text-amber-700" />,
  },
  approved: {
    label: 'অনুমোদিত (সক্রিয়)',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />,
  },
  suspended: {
    label: 'স্থগিত',
    badgeClass: 'bg-orange-100 text-orange-900 border-orange-300',
    icon: <PauseCircle className="w-3.5 h-3.5 text-orange-700" />,
  },
  revoked: {
    label: 'বাতিল',
    badgeClass: 'bg-rose-100 text-rose-900 border-rose-300',
    icon: <Ban className="w-3.5 h-3.5 text-rose-700" />,
  },
};

export const AdminSharePanel: React.FC<AdminSharePanelProps> = ({
  sharedAdmins,
  isMainAdmin,
  onRefresh,
  onCreateSharedAdmin,
  onUpdateStatus,
  onResetPin,
  onToast,
}) => {
  const [label, setLabel] = useState('');
  const [pin, setPin] = useState('');
  const [note, setNote] = useState('');
  const [autoApprove, setAutoApprove] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPinValue, setResetPinValue] = useState('');
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (!isMainAdmin) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-8 text-center space-y-3 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">প্রবেশাধিকার সংরক্ষিত</h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          “অ্যাডমিন শেয়ার ও অনুমতি” প্যানেলটি শুধুমাত্র মূল এডমিন (হৃদয়) ব্যবহার করতে পারবেন। শেয়ার অ্যাডমিন বা ভাড়াটিয়ার এখানে প্রবেশের অনুমতি নেই।
        </p>
      </div>
    );
  }

  const counts = {
    total: sharedAdmins.length,
    approved: sharedAdmins.filter((v) => v.status === 'approved').length,
    pending: sharedAdmins.filter((v) => v.status === 'pending').length,
    inactive: sharedAdmins.filter((v) => v.status === 'suspended' || v.status === 'revoked').length,
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    if (!label.trim()) {
      setErrorMsg('অনুগ্রহ করে শেয়ার অ্যাডমিনের নাম লিখুন।');
      return;
    }
    const cleanPin = pin.replace(/[^0-9০-৯]/g, '').trim();
    if (cleanPin.length < 4 || cleanPin.length > 10) {
      setErrorMsg('ভিউয়ার পিন ৪ থেকে ১০ সংখ্যার হতে হবে।');
      return;
    }

    setSubmitting(true);
    const res = await onCreateSharedAdmin(label.trim(), cleanPin, note.trim(), autoApprove);
    setSubmitting(false);

    if (res.success) {
      const msg = autoApprove
        ? `"${label.trim()}" সক্রিয় শেয়ার অ্যাডমিন হিসেবে যুক্ত হয়েছে!`
        : `"${label.trim()}" অনুমোদনের অপেক্ষায় তৈরি হয়েছে। এখন “অনুমোদন দিন” বাটনে চাপ দিন।`;
      setSuccessMsg(msg);
      onToast?.(msg, 'success');
      setLabel('');
      setPin('');
      setNote('');
      setAutoApprove(false);
    } else {
      setErrorMsg(res.error || 'শেয়ার অ্যাডমিন তৈরি করা যায়নি।');
    }
  };

  const handleStatusChange = async (viewerId: string, status: SharedAdminStatus) => {
    setErrorMsg('');
    setSuccessMsg('');
    setBusyId(viewerId);
    const res = await onUpdateStatus(viewerId, status);
    setBusyId(null);
    setConfirmRevokeId(null);

    if (res.success) {
      const labelBn = STATUS_META[status].label;
      const msg = `অনুমতির অবস্থা আপডেট হয়েছে: ${labelBn}`;
      setSuccessMsg(msg);
      onToast?.(msg, status === 'revoked' ? 'info' : 'success');
    } else {
      setErrorMsg(res.error || 'অবস্থা পরিবর্তন করা যায়নি।');
    }
  };

  const handleSaveResetPin = async (viewerId: string) => {
    setErrorMsg('');
    setSuccessMsg('');
    const cleanPin = resetPinValue.replace(/[^0-9০-৯]/g, '').trim();
    if (cleanPin.length < 4 || cleanPin.length > 10) {
      setErrorMsg('নতুন ভিউয়ার পিন ৪ থেকে ১০ সংখ্যার হতে হবে।');
      return;
    }
    setBusyId(viewerId);
    const res = await onResetPin(viewerId, cleanPin);
    setBusyId(null);

    if (res.success) {
      setResetTargetId(null);
      setResetPinValue('');
      const msg = 'শেয়ার অ্যাডমিনের নতুন পিন নিরাপদে সংরক্ষিত হয়েছে!';
      setSuccessMsg(msg);
      onToast?.(msg, 'success');
    } else {
      setErrorMsg(res.error || 'পিন রিসেট করা যায়নি।');
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0 shadow-xs">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              অ্যাডমিন শেয়ার ও অনুমতি
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5 leading-relaxed">
              শুধু দর্শন (Read-Only) ভিউয়ার পিন তৈরি, অনুমোদন, স্থগিত, পিন রিসেট ও বাতিল করুন। শেয়ার অ্যাডমিনের কোনো Gmail/Google লগইন লাগবে না এবং তারা কোনো তথ্য পরিবর্তন বা মুছতে পারবে না।
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold shrink-0 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          <span>তালিকা রিফ্রেশ</span>
        </button>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500 font-medium">মোট ভিউয়ার</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
            {formatNum(counts.total, true)}
          </div>
        </div>
        <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-3.5">
          <div className="text-xs text-emerald-800 font-medium">সক্রিয় অনুমোদিত</div>
          <div className="text-2xl font-bold text-emerald-900 tabular-nums mt-0.5">
            {formatNum(counts.approved, true)}
          </div>
        </div>
        <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-3.5">
          <div className="text-xs text-amber-800 font-medium">অনুমোদনের অপেক্ষায়</div>
          <div className="text-2xl font-bold text-amber-900 tabular-nums mt-0.5">
            {formatNum(counts.pending, true)}
          </div>
        </div>
        <div className="bg-rose-50/60 rounded-xl border border-rose-200 p-3.5">
          <div className="text-xs text-rose-800 font-medium">স্থগিত / বাতিল</div>
          <div className="text-2xl font-bold text-rose-900 tabular-nums mt-0.5">
            {formatNum(counts.inactive, true)}
          </div>
        </div>
      </div>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs sm:text-sm text-rose-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs sm:text-sm text-emerald-900 flex items-start gap-2">
          <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Create Shared Admin Form */}
      <form
        onSubmit={handleCreate}
        className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <UserPlus className="w-4 h-4 text-sky-600" />
          <span>নতুন শেয়ার অ্যাডমিন (Read-Only Viewer) তৈরি করুন</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              নাম / পরিচয় (যেমন: ম্যানেজার, ভাই) *
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="ভিউয়ারের নাম লিখুন"
              required
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:ring-2 focus:ring-sky-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              আলাদা ভিউয়ার পিন (৪–১০ সংখ্যা) *
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={10}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="যেমন: 4829"
              required
              className="w-full px-3 py-2.5 text-sm font-mono font-bold tracking-widest border border-slate-300 rounded-xl focus:ring-2 focus:ring-sky-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              নোট / মন্তব্য (ঐচ্ছিক)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="যেমন: শুধু হিসাব দেখার জন্য"
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:ring-2 focus:ring-sky-500 outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoApprove}
              onChange={(e) => setAutoApprove(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
            />
            <span>তৈরির সাথে সাথে অনুমোদিত (Approved) করুন</span>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-sky-600 hover:bg-sky-700 disabled:bg-sky-300 text-white rounded-xl text-xs sm:text-sm font-bold shadow-xs transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>{submitting ? 'তৈরি হচ্ছে...' : 'শেয়ার অ্যাডমিন তৈরি করুন'}</span>
          </button>
        </div>
        <p className="text-[11px] text-slate-500 leading-relaxed">
          নিরাপত্তা নীতি: পিনটি কখনো সাধারণ টেক্সট হিসেবে সংরক্ষিত হয় না (শুধু এনক্রিপ্টেড PBKDF2/scrypt হ্যাশ থাকে)। পিনটি আলাদাভাবে নিরাপদে নোট করে নিন এবং যাকে অনুমতি দেবেন তাকে সরাসরি দিন।
        </p>
      </form>

      {/* Active & Pending Shared Admins List */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Eye className="w-4 h-4 text-sky-600" />
            <span>শেয়ার অ্যাডমিন তালিকা ({formatNum(sharedAdmins.length, true)})</span>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            সবাই শুধু দর্শন (Read-Only) মোডে
          </span>
        </div>

        {sharedAdmins.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            এখনো কোনো শেয়ার অ্যাডমিন (Read-Only Viewer) তৈরি করা হয়নি। উপরের ফর্ম দিয়ে নতুন একজন যুক্ত করুন।
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {sharedAdmins.map((viewer) => {
              const meta = STATUS_META[viewer.status] || STATUS_META.pending;
              const isResetOpen = resetTargetId === viewer.id;
              const isConfirmRevoke = confirmRevokeId === viewer.id;
              const isBusy = busyId === viewer.id;

              return (
                <div key={viewer.id} className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-base text-slate-900">{viewer.label}</span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${meta.badgeClass}`}
                        >
                          {meta.icon}
                          <span>{meta.label}</span>
                        </span>
                      </div>
                      {viewer.note && (
                        <p className="text-xs text-slate-600">{viewer.note}</p>
                      )}
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span>
                          পিন: <strong className="text-slate-700">{viewer.hasPin ? 'এনক্রিপ্টেড সেট করা' : 'নেই'}</strong>
                        </span>
                        {viewer.lastLoginAt && (
                          <span>
                            সর্বশেষ লগইন: {new Date(viewer.lastLoginAt).toLocaleString('bn-BD')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {viewer.status !== 'approved' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleStatusChange(viewer.id, 'approved')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>অনুমোদন দিন</span>
                        </button>
                      )}

                      {viewer.status === 'approved' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleStatusChange(viewer.id, 'suspended')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white rounded-lg text-xs font-bold"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>স্থগিত করুন</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setResetTargetId(isResetOpen ? null : viewer.id);
                          setResetPinValue('');
                          setConfirmRevokeId(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-indigo-600" />
                        <span>পিন রিসেট</span>
                      </button>

                      {viewer.status !== 'revoked' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmRevokeId(isConfirmRevoke ? null : viewer.id);
                            setResetTargetId(null);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-bold"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>বাতিল</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inline Reset PIN Box */}
                  {isResetOpen && (
                    <div className="p-3 bg-indigo-50/80 border border-indigo-200 rounded-xl flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-indigo-950">নতুন পিন:</span>
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={10}
                        value={resetPinValue}
                        onChange={(e) => setResetPinValue(e.target.value)}
                        placeholder="৪–১০ সংখ্যা"
                        autoFocus
                        className="w-36 px-3 py-1.5 text-xs font-mono font-bold tracking-widest bg-white border border-indigo-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <button
                        type="button"
                        disabled={isBusy || !resetPinValue.trim()}
                        onClick={() => handleSaveResetPin(viewer.id)}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold"
                      >
                        {isBusy ? 'সংরক্ষণ হচ্ছে...' : 'পিন সেভ করুন'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetTargetId(null);
                          setResetPinValue('');
                        }}
                        className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-semibold"
                      >
                        বন্ধ
                      </button>
                    </div>
                  )}

                  {/* Inline Confirm Revoke Box */}
                  {isConfirmRevoke && (
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-rose-900">
                        “{viewer.label}”-এর প্রবেশাধিকার বাতিল করলে এই পিন দিয়ে আর লগইন করা যাবে না। নিশ্চিত?
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleStatusChange(viewer.id, 'revoked')}
                          className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold"
                        >
                          হ্যাঁ, বাতিল করুন
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(null)}
                          className="px-3 py-1.5 bg-white text-slate-700 border border-slate-300 rounded-lg text-xs font-semibold"
                        >
                          না
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
