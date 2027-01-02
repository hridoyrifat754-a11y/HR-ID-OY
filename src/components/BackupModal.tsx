import React, { useState } from 'react';
import {
  AppDatabase,
  BuildingSettings,
  BuildingWorkspace,
  MasterBackupPayload,
  getTotalElectricity,
  getWasteAmount,
} from '../types';
import {
  APP_BRAND_NAME,
  DEVELOPER_NAME,
  PRIMARY_WORKSPACE_ID,
  WASTE_BILL_LABEL,
  getInitialDemoDatabase,
} from '../constants';
import {
  buildCleanOwnerTemplateEnvelope,
  buildMasterBackupEnvelope,
  buildWorkspaceBackupEnvelope,
  parseAndVerifyBackupFile,
  sanitizeLogoUrl,
  sanitizeSlug,
} from '../utils/backupSecurity';
import {
  collectAllWorkspacesForMasterBackup,
  restoreMasterBackupToStore,
} from '../utils/workspaceStore';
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
  PackagePlus,
  KeyRound,
  Building2,
} from 'lucide-react';

interface BackupModalProps {
  database: AppDatabase;
  activeWorkspace?: BuildingWorkspace;
  isPrimaryWorkspace?: boolean;
  onRestoreDatabase: (db: AppDatabase) => void;
  onMasterBackupRestored?: (workspaces: BuildingWorkspace[], primaryDb?: AppDatabase) => void;
  onUpdateSettings: (settings: BuildingSettings) => void;
  onOpenWorkspaces?: () => void;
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

const MAX_LOGO_FILE_BYTES = 300_000;

function downloadJsonFile(filename: string, obj: unknown): void {
  const dataStr = JSON.stringify(obj, null, 2);
  const blob = new Blob([dataStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const BackupModal: React.FC<BackupModalProps> = ({
  database,
  activeWorkspace,
  isPrimaryWorkspace = true,
  onRestoreDatabase,
  onMasterBackupRestored,
  onUpdateSettings,
  onOpenWorkspaces,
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
  const activeWsId = activeWorkspace?.id || database.settings.workspaceId || PRIMARY_WORKSPACE_ID;
  const wasteLabel = database.settings.wasteLabel || WASTE_BILL_LABEL;

  const [settingsForm, setSettingsForm] = useState<BuildingSettings>({
    ...database.settings,
    wasteLabel: database.settings.wasteLabel || WASTE_BILL_LABEL,
  });
  const [savedSettings, setSavedSettings] = useState(false);

  // Security / Encryption options
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [templateRooms, setTemplateRooms] = useState(10);
  const [templateFloors, setTemplateFloors] = useState(2);

  // Inline feedback & confirmation states (zero window.alert / window.confirm)
  const [statusNotice, setStatusNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [pendingJsonRestore, setPendingJsonRestore] = useState<{
    database: AppDatabase;
    checksumVerified: boolean;
    backupType: string;
    workspaceName: string;
  } | null>(null);
  const [pendingMasterRestore, setPendingMasterRestore] = useState<MasterBackupPayload | null>(null);
  const [pendingEncryptedText, setPendingEncryptedText] = useState<{
    rawText: string;
    workspaceName: string;
  } | null>(null);
  const [decryptPassphrase, setDecryptPassphrase] = useState('');
  const [confirmDemoReset, setConfirmDemoReset] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [migratingLegacy, setMigratingLegacy] = useState(false);
  const [exportingBusy, setExportingBusy] = useState(false);

  const showNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setStatusNotice({ text, type });
    setTimeout(() => setStatusNotice(null), 5000);
  };

  // Logo upload inside settings
  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      showNotice('শুধুমাত্র PNG, JPG বা WEBP লোগো আপলোড করুন।', 'error');
      return;
    }
    if (file.size > MAX_LOGO_FILE_BYTES) {
      showNotice('লোগো ফাইলটি ৩০০KB-এর নিচে হতে হবে।', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const safe = sanitizeLogoUrl(reader.result);
      if (!safe) {
        showNotice('লোগোটি নিরাপদভাবে পড়া যায়নি।', 'error');
        return;
      }
      setSettingsForm((prev) => ({ ...prev, logoDataUrl: safe }));
      showNotice('নতুন লোগো যুক্ত হয়েছে — "সেটিংস সংরক্ষণ" বাটনে ক্লিক করুন।', 'success');
    };
    reader.readAsDataURL(file);
  };

  // 1) Export Active Workspace Backup (SHA-256 Checksum + Optional AES-GCM)
  const handleDownloadWorkspaceBackup = async () => {
    if (exportingBusy) return;
    setExportingBusy(true);
    try {
      const wsMeta: BuildingWorkspace = activeWorkspace || {
        id: activeWsId,
        slug: sanitizeSlug(database.settings.buildingName, 'building'),
        name: database.settings.buildingName,
        address: database.settings.buildingAddress,
        helpline: database.settings.landlordPhone,
        ownerName: database.settings.landlordName,
        isDefaultPrimary: isPrimaryWorkspace,
        roleAccess: isPrimaryWorkspace ? 'developer' : 'owner',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const pass = exportPassphrase.trim();
      if (pass && pass.length < 4) {
        showNotice('এনক্রিপশন পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের দিন (অথবা খালি রাখুন)।', 'error');
        return;
      }
      const envelope = await buildWorkspaceBackupEnvelope(wsMeta, database, pass || undefined);
      const slug = sanitizeSlug(database.settings.buildingName, 'building');
      const suffix = pass ? '-encrypted' : '';
      downloadJsonFile(
        `hr-hridoy-${slug}-backup-${new Date().toISOString().slice(0, 10)}${suffix}.json`,
        envelope
      );
      showNotice(
        pass
          ? 'এনক্রিপ্টেড + SHA-256 চেকসামসহ বিল্ডিং ব্যাকআপ ডাউনলোড শুরু হয়েছে!'
          : 'SHA-256 চেকসামসহ বিল্ডিং ব্যাকআপ ডাউনলোড শুরু হয়েছে!',
        'success'
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'ব্যাকআপ তৈরিতে সমস্যা হয়েছে।', 'error');
    } finally {
      setExportingBusy(false);
    }
  };

  // 2) Export Master Backup (HRIDOY) — ALL workspaces + Alam Khan primary protected
  const handleExportMasterBackup = async () => {
    if (!isOwner || exportingBusy) return;
    setExportingBusy(true);
    try {
      const pass = exportPassphrase.trim();
      if (pass && pass.length < 4) {
        showNotice('এনক্রিপশন পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের দিন (অথবা খালি রাখুন)।', 'error');
        return;
      }
      const { workspaces, databasesByWorkspace } = await collectAllWorkspacesForMasterBackup(
        activeWsId,
        database
      );
      const envelope = await buildMasterBackupEnvelope(
        workspaces,
        databasesByWorkspace,
        pass || undefined
      );
      const suffix = pass ? '-encrypted' : '';
      downloadJsonFile(
        `HRIDOY-MASTER-BACKUP-${new Date().toISOString().slice(0, 10)}${suffix}.json`,
        envelope
      );
      showNotice(
        `Master Backup (HRIDOY) তৈরি সম্পন্ন (${workspaces.length}টি বিল্ডিং, SHA-256 যাচাইকৃত${pass ? ' + AES-GCM এনক্রিপ্টেড' : ''})!`,
        'success'
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Master Backup তৈরিতে সমস্যা হয়েছে।', 'error');
    } finally {
      setExportingBusy(false);
    }
  };

  // 3) Clean Owner Template Export (ZERO previous owner data!)
  const handleExportCleanOwnerTemplate = async () => {
    if (exportingBusy) return;
    setExportingBusy(true);
    try {
      const envelope = await buildCleanOwnerTemplateEnvelope({
        roomCount: Math.max(1, Math.min(200, Number(templateRooms) || 10)),
        floorCount: Math.max(1, Math.min(50, Number(templateFloors) || 2)),
        defaultUnitRate: Number(database.settings.defaultUnitRate) || 12,
      });
      downloadJsonFile(
        `HR-HRIDOY-Clean-Owner-Template-${templateRooms}rooms-${new Date().toISOString().slice(0, 10)}.json`,
        envelope
      );
      showNotice(
        'Clean Owner Template ডাউনলোড হয়েছে! এতে পূর্বের কোনো ভাড়াটিয়া, বিল বা ব্যক্তিগত তথ্য নেই।',
        'success'
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'টেমপ্লেট তৈরিতে সমস্যা হয়েছে।', 'error');
    } finally {
      setExportingBusy(false);
    }
  };

  // Process uploaded JSON text through checksum + schema + cross-workspace guard
  const runBackupVerification = async (rawText: string, passphrase?: string) => {
    const result = await parseAndVerifyBackupFile(rawText, {
      activeWorkspaceId: activeWsId,
      passphrase,
      fallbackSettings: database.settings,
    });

    if (result.status === 'needs-passphrase') {
      setPendingEncryptedText({ rawText, workspaceName: result.workspaceName });
      setDecryptPassphrase('');
      return;
    }

    if (result.status === 'error') {
      showNotice(result.error, 'error');
      return;
    }

    setPendingEncryptedText(null);
    setDecryptPassphrase('');

    if (result.backupType === 'master' && result.masterPayload) {
      if (!isOwner) {
        showNotice('Master Backup রিস্টোর শুধুমাত্র ডেভেলপার (HRIDOY) করতে পারবেন।', 'error');
        return;
      }
      setPendingMasterRestore(result.masterPayload);
      return;
    }

    if (result.database) {
      setPendingJsonRestore({
        database: result.database,
        checksumVerified: result.checksumVerified,
        backupType: result.backupType,
        workspaceName: result.workspaceName,
      });
    }
  };

  // Restore JSON upload (staged with validation + checksum + inline confirmation)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      const text = String(event.target?.result || '');
      await runBackupVerification(text);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDecryptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEncryptedText) return;
    await runBackupVerification(pendingEncryptedText.rawText, decryptPassphrase);
  };

  // Export CSV for Excel (includes Total Electricity & ময়লার বিল)
  const handleExportCSV = () => {
    const headers = [
      'Floor',
      'Room No',
      'Tenant Name',
      'Phone',
      'Rent',
      'Month',
      'Prev Reading',
      'Now Reading',
      'Own Units',
      'Own Electricity Cost',
      'Dining Shared Electricity',
      'Total Electricity (মোট বিদ্যুৎ)',
      `Waste Bill (${wasteLabel})`,
      'Note / Joint Waste',
      'Total Bill (সর্বমোট বিল)',
      'Paid',
      'Due',
    ];

    const escapeCsv = (val: unknown) => {
      const s = String(val ?? '');
      // Prevent spreadsheet formula injection (=, +, -, @)
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const rows = database.bills.map((b) => [
      b.floor,
      b.roomNo,
      escapeCsv(b.tenantName),
      escapeCsv(b.tenantPhone || ''),
      b.rent,
      b.month,
      b.prev,
      b.now,
      b.units,
      b.electricityCost,
      b.sharedElectricity,
      getTotalElectricity(b),
      getWasteAmount(b),
      escapeCsv(b.note || ''),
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
    const slug = sanitizeSlug(database.settings.buildingName, 'building');
    link.setAttribute('download', `${slug}-bills-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showNotice('এক্সেল (CSV) ডাউনলোড সম্পন্ন হয়েছে!', 'success');
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings({
      ...settingsForm,
      logoDataUrl: sanitizeLogoUrl(settingsForm.logoDataUrl) || undefined,
      workspaceId: activeWsId,
      wasteLabel: (settingsForm.wasteLabel || WASTE_BILL_LABEL).trim() || WASTE_BILL_LABEL,
    });
    setSavedSettings(true);
    setTimeout(() => setSavedSettings(false), 2000);
  };

  const occupiedCount = database.rooms.filter((r) => r.isOccupied).length;
  const totalRoomCount = database.rooms.length;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4">
      <div className="relative w-full max-w-2xl bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden my-4 sm:my-6 max-h-[94dvh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 bg-slate-900 text-white shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <SettingsIcon className="w-5 h-5 text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="font-bold text-sm sm:text-base truncate">
                {APP_BRAND_NAME} — সেটিংস, ব্যাকআপ ও নিরাপত্তা
              </h3>
              <p className="text-[10.5px] text-slate-300 truncate">
                সক্রিয় বিল্ডিং: {database.settings.buildingName} · ডেভেলপার: {DEVELOPER_NAME}
              </p>
            </div>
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

          {/* Encrypted Backup Passphrase Prompt */}
          {pendingEncryptedText && (
            <form
              onSubmit={handleDecryptSubmit}
              className="p-4 bg-indigo-50 border border-indigo-300 rounded-xl space-y-2.5 text-xs"
            >
              <div className="font-bold text-indigo-950 flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-indigo-700" />
                <span>এনক্রিপ্টেড ব্যাকআপ ডিক্রিপ্ট করুন ({pendingEncryptedText.workspaceName})</span>
              </div>
              <input
                type="password"
                value={decryptPassphrase}
                onChange={(e) => setDecryptPassphrase(e.target.value)}
                placeholder="ব্যাকআপের পাসওয়ার্ড লিখুন"
                className="w-full px-3 py-2 border border-indigo-300 rounded-lg bg-white text-sm"
                autoFocus
                required
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold"
                >
                  আনলক ও যাচাই করুন
                </button>
                <button
                  type="button"
                  onClick={() => setPendingEncryptedText(null)}
                  className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-lg font-semibold"
                >
                  বাতিল
                </button>
              </div>
            </form>
          )}

          {/* Staged Master Backup Restore Confirmation */}
          {pendingMasterRestore && (
            <div className="p-4 bg-amber-50 border border-amber-400 rounded-xl space-y-2.5 text-xs">
              <div className="font-bold text-amber-950">
                Master Backup (HRIDOY) রিস্টোর নিশ্চিত করুন — {pendingMasterRestore.workspaces.length}টি ওয়ার্কস্পেস (SHA-256 ✓)
              </div>
              <p className="text-amber-900">
                এই ব্যাকআপের সকল ওয়ার্কস্পেস ও ডাটাবেজ নিরাপদে রিস্টোর হবে।
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const mergedWorkspaces = await restoreMasterBackupToStore(
                      pendingMasterRestore.workspaces,
                      pendingMasterRestore.databasesByWorkspace
                    );
                    const primaryDb = pendingMasterRestore.databasesByWorkspace[PRIMARY_WORKSPACE_ID];
                    if (onMasterBackupRestored) {
                      onMasterBackupRestored(mergedWorkspaces, primaryDb);
                    } else if (primaryDb && isPrimaryWorkspace) {
                      onRestoreDatabase(primaryDb);
                    }
                    setPendingMasterRestore(null);
                    showNotice('Master Backup সফলভাবে রিস্টোর সম্পন্ন হয়েছে!', 'success');
                  }}
                  className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold"
                >
                  হ্যাঁ, Master রিস্টোর করুন
                </button>
                <button
                  type="button"
                  onClick={() => setPendingMasterRestore(null)}
                  className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-lg font-semibold"
                >
                  বাতিল
                </button>
              </div>
            </div>
          )}

          {/* Staged Workspace JSON File Restore Confirmation */}
          {pendingJsonRestore && (
            <div className="p-4 bg-blue-50 border border-blue-300 rounded-xl space-y-2.5 text-xs">
              <div className="font-bold text-blue-950">
                ব্যাকআপ ফাইল রিস্টোর নিশ্চিত করুন ({pendingJsonRestore.database.rooms.length} রুম · {pendingJsonRestore.database.bills.length} বিল)
                {pendingJsonRestore.checksumVerified && (
                  <span className="ml-2 px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded text-[10px]">
                    SHA-256 যাচাইকৃত ✓
                  </span>
                )}
              </div>
              <p className="text-blue-900">
                {pendingJsonRestore.backupType === 'clean-template'
                  ? 'এটি একটি Clean Owner Template (খালি বিল্ডিং কাঠামো)। নিশ্চিত করলে বর্তমান সক্রিয় ওয়ার্কস্পেসে খালি কাঠামোটি সেট হবে।'
                  : `বর্তমান "${database.settings.buildingName}" ওয়ার্কস্পেসে নির্বাচিত ব্যাকআপ ফাইলের তথ্য রিস্টোর হবে।`}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onRestoreDatabase({
                      ...pendingJsonRestore.database,
                      settings: {
                        ...pendingJsonRestore.database.settings,
                        workspaceId: activeWsId,
                      },
                    });
                    setPendingJsonRestore(null);
                    showNotice('ব্যাকআপ থেকে ডেটা সফলভাবে রিস্টোর হয়েছে!', 'success');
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

          {/* PIN-Secured Persistent Firebase Cloud Sync & Workspace Status */}
          {isOwner && (
            <div className="p-4 bg-gradient-to-br from-slate-900 to-slate-800 text-white rounded-xl border border-slate-700 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>
                    {isPrimaryWorkspace
                      ? 'Firebase Cloud Sync (প্রাথমিক আলম খান বিল্ডিং)'
                      : 'Isolated Local + IndexedDB ওয়ার্কস্পেস ($0)'}
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                    isPrimaryWorkspace && firebaseConnected && isFirebaseAdmin
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                      : 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                  }`}
                >
                  <Cloud className="w-3 h-3" />
                  <span>
                    {isPrimaryWorkspace
                      ? firebaseConnected && isFirebaseAdmin
                        ? 'Firestore সংযুক্ত'
                        : 'লোকাল / অপেক্ষমাণ'
                      : 'সম্পূর্ণ বিচ্ছিন্ন'}
                  </span>
                </span>
              </div>

              {isPrimaryWorkspace && firebaseUserEmail && isFirebaseAdmin && (
                <div className="text-[11px] text-sky-200 bg-slate-800/80 border border-slate-700 rounded-lg px-2.5 py-1.5">
                  ক্লাউড অ্যাকাউন্ট: <span className="font-mono font-bold">{firebaseUserEmail}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-300 leading-relaxed">
                সক্রিয় রুম: {occupiedCount} ভাড়াকৃত / মোট {totalRoomCount}টি · বিল: {database.bills.length}টি · ডাইনিং মিটার: {database.shared.length}টি
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {onOpenWorkspaces && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenWorkspaces();
                    }}
                    className="px-2.5 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 rounded-lg text-[11px] font-bold flex items-center gap-1"
                  >
                    <Building2 className="w-3 h-3" />
                    <span>মাল্টি-বিল্ডিং ম্যানেজার</span>
                  </button>
                )}

                {isPrimaryWorkspace && onSyncNow && (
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

                {isPrimaryWorkspace && onMigrateLegacyToCloud && isFirebaseAdmin && (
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
              <span>বিল্ডিং ও ব্র্যান্ডিং বিবরণ (রসিদ ও শিটে প্রদর্শিত হবে)</span>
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

              <div className="sm:col-span-2 flex flex-wrap items-center gap-3 pt-1">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg text-xs font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>কাস্টম লোগো আপলোড (PNG/JPG/WEBP)</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                </label>
                {settingsForm.logoDataUrl && (
                  <div className="flex items-center gap-2">
                    <img
                      src={settingsForm.logoDataUrl}
                      alt="Custom Logo"
                      className="w-8 h-8 rounded border border-slate-300 object-contain bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setSettingsForm({ ...settingsForm, logoDataUrl: undefined })}
                      className="text-[11px] text-rose-600 font-semibold hover:underline"
                    >
                      ডিফল্ট লোগো
                    </button>
                  </div>
                )}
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

          {/* HR-HRIDOY Secured Backup & Clean Owner Template Export */}
          <div className="space-y-3.5 pt-3 border-t border-slate-200">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>নিরাপদ ব্যাকআপ, রিস্টোর ও Clean Owner Template</span>
            </h4>
            <p className="text-xs text-slate-500">
              সকল ব্যাকআপে স্বয়ংক্রিয় SHA-256 চেকসাম যুক্ত থাকে এবং Cross-Workspace Guard অন্য মালিকের ডেটা ওভাররাইট রোধ করে।
            </p>

            {/* Optional Encryption Passphrase */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
              <label className="font-semibold text-slate-700 flex items-center gap-1.5 shrink-0">
                <KeyRound className="w-3.5 h-3.5 text-indigo-600" />
                <span>ঐচ্ছিক AES-GCM এনক্রিপশন পাসওয়ার্ড:</span>
              </label>
              <input
                type="password"
                value={exportPassphrase}
                onChange={(e) => setExportPassphrase(e.target.value)}
                placeholder="খালি রাখলে সাধারণ চেকসাম ব্যাকআপ (ন্যূনতম ৪ অক্ষর)"
                className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              {isOwner && (
                <button
                  type="button"
                  disabled={exportingBusy}
                  onClick={handleExportMasterBackup}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded-lg text-xs font-bold transition-colors shadow-xs"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Export Master Backup (HRIDOY)</span>
                </button>
              )}

              <button
                type="button"
                disabled={exportingBusy}
                onClick={handleDownloadWorkspaceBackup}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-lg text-xs font-medium transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>বর্তমান বিল্ডিং ব্যাকআপ</span>
              </button>

              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg text-xs font-semibold transition-colors cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>যাচাইকৃত রিস্টোর (JSON)</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={handleExportCSV}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-medium transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>এক্সেল (CSV) ডাউনলোড</span>
              </button>
            </div>

            {/* Clean Owner Template Export Card (Zero previous owner data) */}
            <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5 text-xs">
              <div className="font-bold text-emerald-950 flex items-center gap-1.5">
                <PackagePlus className="w-4 h-4 text-emerald-700" />
                <span>Clean Owner Template Export (নতুন মালিক / বায়ারের জন্য)</span>
              </div>
              <p className="text-[11px] text-emerald-900">
                পূর্ববর্তী কোনো ভাড়াটিয়া, বিল, পেমেন্ট বা অভিযোগ ছাড়াই সম্পূর্ণ খালি নতুন বিল্ডিং কাঠামো এক্সপোর্ট করুন।
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-lg border border-emerald-200">
                  <span className="text-slate-600">রুম:</span>
                  <input
                    type="number"
                    min="1"
                    max="200"
                    value={templateRooms}
                    onChange={(e) => setTemplateRooms(Number(e.target.value))}
                    className="w-14 font-mono font-bold text-slate-900 focus:outline-hidden"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-lg border border-emerald-200">
                  <span className="text-slate-600">তলা:</span>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={templateFloors}
                    onChange={(e) => setTemplateFloors(Number(e.target.value))}
                    className="w-12 font-mono font-bold text-slate-900 focus:outline-hidden"
                  />
                </label>
                <button
                  type="button"
                  disabled={exportingBusy}
                  onClick={handleExportCleanOwnerTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-bold transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Clean Owner Template Export</span>
                </button>
              </div>
            </div>
          </div>

          {/* Mobile App (Android APK / PWA) Information */}
          <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2 text-xs">
            <div className="flex items-center gap-2 text-blue-900 font-bold">
              <span>📱 {APP_BRAND_NAME} মোবাইল অ্যাপ (Android PWA / Standalone App):</span>
            </div>
            <p className="text-slate-600">
              এই অ্যাপটি অ্যান্ড্রয়েড ফোনে Standalone অ্যাপ হিসেবে চলার জন্য প্রস্তুত। ডেভেলপার: <strong>{DEVELOPER_NAME} (হৃদয়)</strong>।
            </p>
          </div>

          {/* Reset All Balances to Zero */}
          {isOwner && onResetAllToZero && (
            <div className="p-3.5 bg-rose-50/70 border border-rose-200 rounded-xl space-y-2">
              <div className="flex items-center gap-2 text-rose-900 font-bold text-xs">
                <RotateCcw className="w-4 h-4 text-rose-600 shrink-0" />
                <span>সকল টাকার অংক শূন্য (০) করুন — নতুন শুরু</span>
              </div>
              <p className="text-[11px] text-rose-800">
                আগে একটি <strong>Master Backup (HRIDOY)</strong> ডাউনলোড করে তারপর রিসেট করা নিরাপদ।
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

          {/* Reset Demo Data Section (Primary workspace only) */}
          {isOwner && isPrimaryWorkspace && (
            <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2">
              <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>ডেমো ডেটা রিলোড (Reset to Default Demo)</span>
              </div>
              <p className="text-[11px] text-amber-800">
                প্রাথমিক নমুনা ভাড়াটিয়া ও মিটার হিসাব দেখতে চাইলে এটি রিলোড করতে পারেন।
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
                  <span>নমুনা ডেমো রিলোড</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
