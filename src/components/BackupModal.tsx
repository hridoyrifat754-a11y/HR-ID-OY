import React, { useState } from 'react';
import { AppDatabase, BuildingSettings } from '../types';
import { getInitialDemoDatabase } from '../constants';
import {
  Download,
  Upload,
  RefreshCw,
  Settings as SettingsIcon,
  X,
  FileSpreadsheet,
  Check,
  AlertTriangle,
  Building,
  Save,
  RotateCcw,
  Lock,
  ShieldCheck,
  Cloud,
  DatabaseBackup,
} from 'lucide-react';

interface BackupModalProps {
  database: AppDatabase;
  onRestoreDatabase: (db: AppDatabase) => void;
  onUpdateSettings: (settings: BuildingSettings) => void;
  onClose: () => void;
  onResetAllToZero?: () => void;
  isOwner?: boolean;
  onSyncNow?: () => Promise<{ success: boolean; message: string }>;
  onOpenAdminPin?: () => void;
  firebaseConnected?: boolean;
  firebaseUserEmail?: string | null;
  isFirebaseAdmin?: boolean;
  onMigrateLegacyToCloud?: () => Promise<{ success: boolean; message: string }>;
}

export const BackupModal: React.FC<BackupModalProps> = ({
  database,
  onRestoreDatabase,
  onUpdateSettings,
  onClose,
  onResetAllToZero,
  isOwner = true,
  onSyncNow,
  onOpenAdminPin,
  firebaseConnected = false,
  firebaseUserEmail,
  isFirebaseAdmin = false,
  onMigrateLegacyToCloud,
}) => {
  const [settingsForm, setSettingsForm] = useState<BuildingSettings>({
    ...database.settings,
  });
  const [savedSettings, setSavedSettings] = useState(false);

  // Inline feedback & confirmation states (zero window.alert / window.confirm)
  const [statusNotice, setStatusNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [pendingJsonRestore, setPendingJsonRestore] = useState<AppDatabase | null>(null);
  const [confirmDemoReset, setConfirmDemoReset] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [migratingLegacy, setMigratingLegacy] = useState(false);

  const showNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setStatusNotice({ text, type });
    setTimeout(() => setStatusNotice(null), 4000);
  };

  // Backup JSON download
  const handleDownloadBackup = () => {
    const dataStr = JSON.stringify(database, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alam-khan-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('JSON ব্যাকআপ ফাইল ডাউনলোড শুরু হয়েছে!', 'success');
  };

  // Restore JSON upload (staged with inline confirmation)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (!Array.isArray(parsed.rooms) || !Array.isArray(parsed.bills) || !Array.isArray(parsed.shared)) {
          showNotice('ব্যাকআপ ফাইলটি সঠিক নয়! rooms, bills, অথবা shared ডেটা অনুপস্থিত।', 'error');
          return;
        }
        setPendingJsonRestore({
          rooms: parsed.rooms,
          bills: parsed.bills,
          shared: parsed.shared,
          payments: parsed.payments || [],
          loginApprovals: parsed.loginApprovals || [],
          complaints: parsed.complaints || [],
          settings: parsed.settings || database.settings,
        });
      } catch {
        showNotice('ফাইলটি পড়া সম্ভব হয়নি। সঠিক JSON ফাইল দিন।', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Export CSV for Excel
  const handleExportCSV = () => {
    const headers = [
      'Room No',
      'Floor',
      'Tenant Name',
      'Phone',
      'Rent',
      'Month',
      'Prev Reading',
      'Now Reading',
      'Own Units',
      'Own Electricity Cost',
      'Shared Electricity',
      'Other Charges',
      'Total Bill',
      'Paid',
      'Due',
    ];

    const rows = database.bills.map((b) => [
      b.roomNo,
      b.floor,
      `"${b.tenantName}"`,
      `"${b.tenantPhone || ''}"`,
      b.rent,
      b.month,
      b.prev,
      b.now,
      b.units,
      b.electricityCost,
      b.sharedElectricity,
      b.other,
      b.total,
      b.paid,
      b.due,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,\uFEFF' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `alam-khan-bills-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showNotice('এক্সেল (CSV) ডাউনলোড সম্পন্ন হয়েছে!', 'success');
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings(settingsForm);
    setSavedSettings(true);
    setTimeout(() => setSavedSettings(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4">
      <div className="relative w-full max-w-2xl bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden my-4 sm:my-6 max-h-[94dvh] flex flex-col">
        
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 bg-slate-900 text-white shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <SettingsIcon className="w-5 h-5 text-blue-400 shrink-0" />
            <h3 className="font-bold text-sm sm:text-base truncate">সেটিংস ও ব্যাকআপ</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors shrink-0"
            aria-label="বন্ধ করুন"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-6 overflow-y-auto flex-1">
          
          {statusNotice && (
            <div
              className={`px-4 py-2.5 rounded-xl text-xs font-semibold border ${
                statusNotice.type === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}
            >
              {statusNotice.text}
            </div>
          )}

          {/* Staged JSON File Restore Confirmation */}
          {pendingJsonRestore && (
            <div className="p-4 bg-blue-50 border border-blue-300 rounded-xl space-y-2.5 text-xs">
              <div className="font-bold text-blue-950">
                ব্যাকআপ ফাইল রিস্টোর নিশ্চিত করুন ({pendingJsonRestore.rooms.length} রুম · {pendingJsonRestore.bills.length} বিল)
              </div>
              <p className="text-blue-900">
                বর্তমান সমস্ত ডেটার পরিবর্তে নির্বাচিত ব্যাকআপ ফাইলের তথ্য রিস্টোর ও ক্লাউডে সিঙ্ক হবে।
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onRestoreDatabase(pendingJsonRestore);
                    setPendingJsonRestore(null);
                    showNotice('ব্যাকআপ থেকে ডেটা সফলভাবে রিস্টোর ও সিঙ্ক হয়েছে!', 'success');
                  }}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold"
                >
                  হ্যাঁ, রিস্টোর করুন
                </button>
                <button
                  type="button"
                  onClick={() => setPendingJsonRestore(null)}
                  className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-lg font-semibold"
                >
                  বাতিল
                </button>
              </div>
            </div>
          )}

          {/* PIN-Secured Persistent Firebase Cloud Sync & Data Status */}
          {isOwner && (
            <div className="p-4 bg-gradient-to-br from-slate-900 to-slate-800 text-white rounded-xl border border-slate-700 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Firebase Online Cloud Sync ও সংরক্ষণ</span>
                </div>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                    firebaseConnected && isFirebaseAdmin
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                      : 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                  }`}
                >
                  <Cloud className="w-3 h-3" />
                  <span>
                    {firebaseConnected && isFirebaseAdmin
                      ? 'Firestore সংযুক্ত'
                      : 'লোকাল / অপেক্ষমাণ'}
                  </span>
                </span>
              </div>

              {firebaseUserEmail && isFirebaseAdmin && (
                <div className="text-[11px] text-sky-200 bg-slate-800/80 border border-slate-700 rounded-lg px-2.5 py-1.5">
                  ক্লাউড অ্যাকাউন্ট: <span className="font-mono font-bold">{firebaseUserEmail}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-300 leading-relaxed">
                আপনার সকল রুম ({database.rooms.filter((r) => r.isOccupied).length} দখলকৃত / ৩৫), বিল ({database.bills.length}টি) এবং ডাইনিং মিটার ({database.shared.length}টি) তথ্য পিন-সুরক্ষিত অবস্থায় নিরাপদে সংরক্ষিত রয়েছে।
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {onSyncNow && (
                  <button
                    type="button"
                    disabled={syncingNow || migratingLegacy}
                    onClick={async () => {
                      setSyncingNow(true);
                      const res = await onSyncNow();
                      setSyncingNow(false);
                      showNotice(res.message, res.success ? 'success' : 'error');
                    }}
                    className="px-2.5 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-60 text-emerald-200 border border-emerald-400/40 rounded-lg text-[11px] font-bold flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncingNow ? 'animate-spin' : ''}`} />
                    <span>{syncingNow ? 'সিঙ্ক হচ্ছে...' : 'এখনই সিঙ্ক করুন'}</span>
                  </button>
                )}

                {onMigrateLegacyToCloud && isFirebaseAdmin && (
                  <button
                    type="button"
                    disabled={migratingLegacy || syncingNow}
                    onClick={async () => {
                      setMigratingLegacy(true);
                      const res = await onMigrateLegacyToCloud();
                      setMigratingLegacy(false);
                      showNotice(res.message, res.success ? 'success' : 'error');
                    }}
                    className="px-2.5 py-1.5 bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-60 text-sky-200 border border-sky-400/40 rounded-lg text-[11px] font-bold flex items-center gap-1"
                  >
                    <DatabaseBackup className={`w-3 h-3 ${migratingLegacy ? 'animate-pulse' : ''}`} />
                    <span>
                      {migratingLegacy
                        ? 'যাচাই ও সিঙ্ক হচ্ছে...'
                        : 'পুরোনো ডেটা যাচাই ও Firestore-এ সিঙ্ক করুন'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Building & Landlord Settings Form */}
          <form onSubmit={handleSaveSettings} className="space-y-4">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b border-slate-200 pb-2">
              <Building className="w-4 h-4 text-blue-600" />
              <span>বাড়ি ও বাড়িওয়ালার বিবরণ (রসিদে প্রদর্শিত হবে)</span>
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  বাড়ির নাম / টাইটেল
                </label>
                <input
                  type="text"
                  value={settingsForm.buildingName}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, buildingName: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  বাড়ির ঠিকানা
                </label>
                <input
                  type="text"
                  value={settingsForm.buildingAddress}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, buildingAddress: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  বাড়িওয়ালার নাম
                </label>
                <input
                  type="text"
                  value={settingsForm.landlordName}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, landlordName: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  বাড়িওয়ালার মোবাইল
                </label>
                <input
                  type="text"
                  value={settingsForm.landlordPhone}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, landlordPhone: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-mono"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ডিফল্ট বিদ্যুৎ দর (প্রতি ইউনিট ৳)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={settingsForm.defaultUnitRate}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      defaultUnitRate: parseFloat(e.target.value) || 12,
                    })
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-mono"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  সংখ্যার ধরণ (Numeral Format)
                </label>
                <select
                  value={settingsForm.useBengaliDigits ? 'bn' : 'en'}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      useBengaliDigits: e.target.value === 'bn',
                    })
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white font-medium"
                >
                  <option value="bn">বাংলা সংখ্যা (যেমন: ১২৩৪৫ ৳)</option>
                  <option value="en">English Digits (e.g. 12345 ৳)</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              {isOwner ? (
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition-colors shadow-xs"
                >
                  {savedSettings ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                  <span>{savedSettings ? 'সংরক্ষিত হয়েছে!' : 'সেটিংস সংরক্ষণ'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAdminPin}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-lg text-xs font-semibold transition-colors shadow-xs"
                >
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  <span>সেটিংস এডিট করতে কর্তৃপক্ষ পিন আনলক করুন</span>
                </button>
              )}
            </div>
          </form>

          {/* Local JSON Backup & Export Section */}
          <div className="space-y-3 pt-3 border-t border-slate-200">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Download className="w-4 h-4 text-emerald-600" />
              <span>ফাইল ব্যাকআপ ও এক্সেল এক্সপোর্ট</span>
            </h4>
            <p className="text-xs text-slate-500">
              আপনার সমস্ত রুম, ভাড়াটিয়া, মিটার রিডিং এবং বিলসমূহ নিরাপদে JSON ব্যাকআপ ফাইল হিসেবে সংরক্ষণ বা রিস্টোর করুন।
            </p>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                onClick={handleDownloadBackup}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>JSON ব্যাকআপ ডাউনলোড</span>
              </button>

              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg text-xs font-medium transition-colors cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>ব্যাকআপ রিস্টোর করুন</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>

              <button
                onClick={handleExportCSV}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-medium transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>এক্সেল (CSV) ডাউনলোড</span>
              </button>
            </div>
          </div>

          {/* Mobile App (Android APK / PWA) Information */}
          <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2 text-xs">
            <div className="flex items-center gap-2 text-blue-900 font-bold">
              <span>📱 মোবাইল অ্যাপ (Android PWA / Standalone App):</span>
            </div>
            <p className="text-slate-600">
              এই অ্যাপটি অ্যান্ড্রয়েড ফোনে Standalone অ্যাপ হিসেবে চলার জন্য প্রস্তুত। ভবিষ্যতে নতুন কোনো ফিচার যোগ হলে APK পুনরায় ইনস্টল না করেই স্বয়ংক্রিয়ভাবে আপডেট হয়ে যাবে।
            </p>
          </div>

          {/* Reset All Balances to Zero for Fresh Start */}
          {isOwner && onResetAllToZero && (
            <div className="p-3.5 bg-rose-50/70 border border-rose-200 rounded-xl space-y-2">
              <div className="flex items-center gap-2 text-rose-900 font-bold text-xs">
                <RotateCcw className="w-4 h-4 text-rose-600 shrink-0" />
                <span>সকল টাকার অংক শূন্য (০) করুন — নতুন শুরু</span>
              </div>
              <p className="text-[11px] text-rose-800">
                পূর্বের সকল টেস্ট বা নমুনা বিল ও টাকার হিসাব মুছে ব্যালেন্স শূন্য (০) করুন।
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onResetAllToZero();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-semibold transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>সকল হিসাব শূন্য (০) করুন</span>
              </button>
            </div>
          )}

          {/* Reset Demo Data Section (inline confirmation) */}
          {isOwner && (
            <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2">
              <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>ডেমো ডেটা রিলোড (Reset to Default Demo)</span>
              </div>
              <p className="text-[11px] text-amber-800">
                আপনি যদি প্রাথমিক ৩৫ রুমের নমুনা ভাড়াটিয়া ও মিটার হিসাব দেখতে চান, তবে এটি রিলোড করতে পারেন।
              </p>
              {confirmDemoReset ? (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const demo = getInitialDemoDatabase();
                      onRestoreDatabase(demo);
                      setConfirmDemoReset(false);
                      showNotice('নমুনা ডেমো ডেটা সফলভাবে লোড হয়েছে!', 'success');
                    }}
                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold"
                  >
                    নিশ্চিত করুন (ডেমো লোড)
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDemoReset(false)}
                    className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-lg text-xs font-semibold"
                  >
                    বাতিল
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDemoReset(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>নমুনা ৩৫ রুম ডেমো রিলোড</span>
                </button>
              )}
            </div>
          )}

        </div>

      </div>
    </div>
  );
};
