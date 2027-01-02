import React, { useState } from 'react';
import {
  BuildingWorkspace,
  OwnerCloudConfig,
  WorkspaceRole,
} from '../types';
import {
  APP_BRAND_NAME,
  APP_LOGO,
  DEVELOPER_NAME,
  DEVELOPER_NAME_BN,
  DEVELOPER_PROFILE,
  PRIMARY_WORKSPACE_ID,
} from '../constants';
import {
  Building2,
  Check,
  Cloud,
  KeyRound,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  Edit3,
  AlertCircle,
  Unlock,
} from 'lucide-react';
import { sanitizeLogoUrl } from '../utils/backupSecurity';
import { unlockWorkspaceWithPasscode } from '../utils/workspaceStore';

interface WorkspaceManagerModalProps {
  workspaces: BuildingWorkspace[];
  activeWorkspaceId: string;
  isDeveloper: boolean;
  onSwitchWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: (input: {
    name: string;
    address: string;
    helpline: string;
    ownerName: string;
    ownerEmail?: string;
    logoDataUrl?: string;
    roleAccess: WorkspaceRole;
    cloudConfig: OwnerCloudConfig;
    passcode?: string;
    initialRoomsCount: number;
    initialFloorCount: number;
    defaultUnitRate: number;
  }) => Promise<void>;
  onUpdateWorkspace: (
    workspaceId: string,
    patch: {
      name?: string;
      address?: string;
      helpline?: string;
      ownerName?: string;
      ownerEmail?: string;
      logoDataUrl?: string;
      roleAccess?: WorkspaceRole;
      cloudConfig?: OwnerCloudConfig;
      newPasscode?: string;
      clearPasscode?: boolean;
    }
  ) => Promise<void>;
  onDeleteWorkspace: (workspaceId: string) => Promise<void>;
  onClose: () => void;
}

const MAX_LOGO_FILE_BYTES = 300_000;

export const WorkspaceManagerModal: React.FC<WorkspaceManagerModalProps> = ({
  workspaces,
  activeWorkspaceId,
  isDeveloper,
  onSwitchWorkspace,
  onCreateWorkspace,
  onUpdateWorkspace,
  onDeleteWorkspace,
  onClose,
}) => {
  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [notice, setNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);

  // Unlock passcode prompt state
  const [pendingUnlockWs, setPendingUnlockWs] = useState<BuildingWorkspace | null>(null);
  const [unlockInput, setUnlockInput] = useState('');

  // Confirm delete state (inline, zero window.confirm)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Create form
  const [newName, setNewName] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newHelpline, setNewHelpline] = useState('');
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newOwnerEmail, setNewOwnerEmail] = useState('');
  const [newLogoDataUrl, setNewLogoDataUrl] = useState('');
  const [newRoleAccess, setNewRoleAccess] = useState<WorkspaceRole>('owner');
  const [newInitialRooms, setNewInitialRooms] = useState(10);
  const [newInitialFloors, setNewInitialFloors] = useState(2);
  const [newUnitRate, setNewUnitRate] = useState(12);
  const [newPasscode, setNewPasscode] = useState('');
  const [newCloudProvider, setNewCloudProvider] =
    useState<OwnerCloudConfig['provider']>('local_only');
  const [newCloudProjectId, setNewCloudProjectId] = useState('');

  // Edit form
  const [editingWs, setEditingWs] = useState<BuildingWorkspace | null>(null);
  const [editName, setEditName] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editHelpline, setEditHelpline] = useState('');
  const [editOwnerName, setEditOwnerName] = useState('');
  const [editOwnerEmail, setEditOwnerEmail] = useState('');
  const [editLogoDataUrl, setEditLogoDataUrl] = useState('');
  const [editRoleAccess, setEditRoleAccess] = useState<WorkspaceRole>('owner');
  const [editNewPasscode, setEditNewPasscode] = useState('');
  const [editClearPasscode, setEditClearPasscode] = useState(false);
  const [editCloudProvider, setEditCloudProvider] =
    useState<OwnerCloudConfig['provider']>('local_only');
  const [editCloudProjectId, setEditCloudProjectId] = useState('');

  const flash = (text: string, type: 'success' | 'error' = 'success') => {
    setNotice({ text, type });
    setTimeout(() => setNotice(null), 4000);
  };

  const handleLogoFilePick = (
    e: React.ChangeEvent<HTMLInputElement>,
    onResult: (url: string) => void
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      flash('শুধুমাত্র PNG, JPG বা WEBP লোগো ছবি আপলোড করুন।', 'error');
      return;
    }
    if (file.size > MAX_LOGO_FILE_BYTES) {
      flash('লোগো ফাইলটি ৩০০KB-এর নিচে হতে হবে (ফোনে দ্রুত লোডের জন্য)।', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const safe = sanitizeLogoUrl(reader.result);
      if (!safe) {
        flash('ছবিটি নিরাপদ ফরম্যাটে পড়া যায়নি।', 'error');
        return;
      }
      onResult(safe);
      flash('লোগো প্রিভিউ প্রস্তুত!', 'success');
    };
    reader.readAsDataURL(file);
  };

  const startEdit = (ws: BuildingWorkspace) => {
    setEditingWs(ws);
    setEditName(ws.name);
    setEditAddress(ws.address);
    setEditHelpline(ws.helpline);
    setEditOwnerName(ws.ownerName);
    setEditOwnerEmail(ws.ownerEmail || '');
    setEditLogoDataUrl(ws.logoDataUrl || '');
    setEditRoleAccess(ws.roleAccess);
    setEditNewPasscode('');
    setEditClearPasscode(false);
    setEditCloudProvider(ws.cloudConfig?.provider || 'local_only');
    setEditCloudProjectId(ws.cloudConfig?.projectId || '');
    setMode('edit');
  };

  const handleTrySwitch = (ws: BuildingWorkspace) => {
    if (ws.id === activeWorkspaceId) {
      onClose();
      return;
    }
    if (ws.passcodeHash && !isDeveloper) {
      setPendingUnlockWs(ws);
      setUnlockInput('');
      return;
    }
    onSwitchWorkspace(ws.id);
    onClose();
  };

  const handleConfirmUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingUnlockWs) return;
    setBusy(true);
    const ok = await unlockWorkspaceWithPasscode(pendingUnlockWs, unlockInput);
    setBusy(false);
    if (!ok) {
      flash('পাসকোড ভুল হয়েছে! আবার চেষ্টা করুন।', 'error');
      return;
    }
    const id = pendingUnlockWs.id;
    setPendingUnlockWs(null);
    setUnlockInput('');
    onSwitchWorkspace(id);
    onClose();
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      flash('বিল্ডিংয়ের নাম লিখুন।', 'error');
      return;
    }
    if (newPasscode && newPasscode.trim().length > 0 && newPasscode.trim().length < 4) {
      flash('পাসকোড দিলে অন্তত ৪ অক্ষরের হতে হবে।', 'error');
      return;
    }
    setBusy(true);
    try {
      await onCreateWorkspace({
        name: newName.trim(),
        address: newAddress.trim(),
        helpline: newHelpline.trim(),
        ownerName: newOwnerName.trim() || 'মালিক',
        ownerEmail: newOwnerEmail.trim() || undefined,
        logoDataUrl: newLogoDataUrl || undefined,
        roleAccess: newRoleAccess,
        cloudConfig: {
          provider: newCloudProvider,
          projectId: newCloudProjectId.trim() || undefined,
        },
        passcode: newPasscode.trim() || undefined,
        initialRoomsCount: Math.max(0, Math.min(200, Number(newInitialRooms) || 0)),
        initialFloorCount: Math.max(1, Math.min(50, Number(newInitialFloors) || 1)),
        defaultUnitRate: Math.max(0, Number(newUnitRate) || 12),
      });
      setNewName('');
      setNewAddress('');
      setNewHelpline('');
      setNewOwnerName('');
      setNewOwnerEmail('');
      setNewLogoDataUrl('');
      setNewPasscode('');
      setNewCloudProjectId('');
      setMode('list');
      flash('নতুন বিল্ডিং ওয়ার্কস্পেস তৈরি হয়েছে (সম্পূর্ণ খালি ও বিচ্ছিন্ন ডেটাসহ)!', 'success');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'ওয়ার্কস্পেস তৈরি করা যায়নি।', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWs) return;
    if (editNewPasscode && editNewPasscode.trim().length > 0 && editNewPasscode.trim().length < 4) {
      flash('নতুন পাসকোড অন্তত ৪ অক্ষরের হতে হবে।', 'error');
      return;
    }
    setBusy(true);
    try {
      await onUpdateWorkspace(editingWs.id, {
        name: editName.trim(),
        address: editAddress.trim(),
        helpline: editHelpline.trim(),
        ownerName: editOwnerName.trim(),
        ownerEmail: editOwnerEmail.trim() || undefined,
        logoDataUrl: editLogoDataUrl,
        roleAccess: editRoleAccess,
        cloudConfig: {
          provider: editCloudProvider,
          projectId: editCloudProjectId.trim() || undefined,
        },
        newPasscode: editClearPasscode ? undefined : editNewPasscode.trim() || undefined,
        clearPasscode: editClearPasscode,
      });
      setMode('list');
      setEditingWs(null);
      flash('বিল্ডিং প্রোফাইল আপডেট হয়েছে!', 'success');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'আপডেট ব্যর্থ হয়েছে।', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4">
      <div className="relative w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[93dvh] flex flex-col">
        {/* Top Bar */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-600/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm sm:text-base truncate">
                {APP_BRAND_NAME} — বিল্ডিং / ওয়ার্কস্পেস ম্যানেজার
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                ডেভেলপার: {DEVELOPER_NAME} ({DEVELOPER_NAME_BN}) · প্রতিটি মালিকের ডেটা সম্পূর্ণ আলাদা ও নিরাপদ ($0 খরচ)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg"
            aria-label="বন্ধ করুন"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMode('list')}
              className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                mode === 'list'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
              }`}
            >
              সকল বিল্ডিং ({workspaces.length})
            </button>
            {isDeveloper && (
              <button
                type="button"
                onClick={() => setMode('create')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors flex items-center gap-1 ${
                  mode === 'create'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>নতুন মালিক/বিল্ডিং</span>
              </button>
            )}
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Cross-Workspace Isolation সক্রিয়</span>
          </span>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
          {notice && (
            <div
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                notice.type === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}
            >
              {notice.type === 'success' ? (
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{notice.text}</span>
            </div>
          )}

          {/* Passcode Unlock Prompt */}
          {pendingUnlockWs && (
            <form
              onSubmit={handleConfirmUnlock}
              className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3 text-xs"
            >
              <div className="font-bold text-amber-950 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-amber-700" />
                <span>&ldquo;{pendingUnlockWs.name}&rdquo; ওয়ার্কস্পেস আনলক করুন</span>
              </div>
              <input
                type="password"
                value={unlockInput}
                onChange={(e) => setUnlockInput(e.target.value)}
                placeholder="ওয়ার্কস্পেস পাসকোড / পিন লিখুন"
                className="w-full px-3 py-2 border border-amber-300 rounded-lg bg-white text-sm"
                autoFocus
                required
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold inline-flex items-center gap-1"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>আনলক করে খুলুন</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingUnlockWs(null)}
                  className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-lg font-semibold"
                >
                  বাতিল
                </button>
              </div>
            </form>
          )}

          {/* MODE 1: WORKSPACE LIST */}
          {mode === 'list' && (
            <div className="space-y-3">
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                const isPrimary = ws.id === PRIMARY_WORKSPACE_ID;
                return (
                  <div
                    key={ws.id}
                    className={`rounded-xl border p-4 transition-colors ${
                      isActive
                        ? 'border-emerald-500 bg-emerald-50/40 ring-1 ring-emerald-500/30'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                          <img
                            src={ws.logoDataUrl || (isPrimary ? APP_LOGO : APP_LOGO)}
                            alt={ws.name}
                            className={`w-full h-full object-contain ${ws.logoDataUrl ? '' : 'scale-[1.35]'}`}
                          />
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="font-bold text-sm text-slate-900 truncate">
                              {ws.name}
                            </h4>
                            {isPrimary && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                                প্রাথমিক / সংরক্ষিত
                              </span>
                            )}
                            {isActive && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                                সক্রিয়
                              </span>
                            )}
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-semibold">
                              {ws.roleAccess === 'developer'
                                ? 'Developer (HRIDOY)'
                                : ws.roleAccess === 'viewer'
                                ? 'Viewer'
                                : 'Owner'}
                            </span>
                            {ws.passcodeHash && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-semibold">
                                <KeyRound className="w-2.5 h-2.5" />
                                <span>লকড</span>
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 truncate">
                            {ws.address || 'ঠিকানা যুক্ত করা হয়নি'} · মালিক: {ws.ownerName}
                          </p>
                          <p className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
                            <span>হেল্পলাইন: {ws.helpline || '—'}</span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1">
                              <Cloud className="w-3 h-3 text-sky-600" />
                              {ws.cloudConfig?.provider === 'firebase_free'
                                ? 'Firebase Free'
                                : ws.cloudConfig?.provider === 'supabase_free'
                                ? 'Supabase Free'
                                : 'লোকাল + IndexedDB ($0)'}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => handleTrySwitch(ws)}
                            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold"
                          >
                            চালু করুন
                          </button>
                        )}
                        {isDeveloper && (
                          <button
                            type="button"
                            onClick={() => startEdit(ws)}
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>এডিট</span>
                          </button>
                        )}
                        {isDeveloper && !isPrimary && (
                          confirmDeleteId === ws.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await onDeleteWorkspace(ws.id);
                                    setConfirmDeleteId(null);
                                    flash(`"${ws.name}" ওয়ার্কস্পেস মুছে ফেলা হয়েছে।`, 'success');
                                  } catch (err) {
                                    flash(err instanceof Error ? err.message : 'মুছতে ব্যর্থ।', 'error');
                                  }
                                }}
                                className="px-2 py-1 bg-rose-600 text-white rounded text-[11px] font-bold"
                              >
                                নিশ্চিত
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 bg-slate-200 text-slate-700 rounded text-[11px]"
                              >
                                না
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(ws.id)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                              title="এই ওয়ার্কস্পেস মুছুন"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-[11.5px] text-sky-950 leading-relaxed">
                <strong>নিরাপত্তা গ্যারান্টি:</strong> নতুন বিল্ডিং ওয়ার্কস্পেস তৈরি করলে তাতে <strong>&ldquo;আলম খান বিল্ডিং&rdquo;</strong>-এর কোনো ভাড়াটিয়া, বিল, ফোন নম্বর বা হিস্ট্রি দেখা যায় না। প্রতিটি বিল্ডিং আলাদা IndexedDB / localStorage কী-তে সংরক্ষিত থাকে এবং নন-প্রাইমারি ওয়ার্কস্পেস কখনোই আলম খান বিল্ডিংয়ের Firestore ক্লাউড ডেটা ওভাররাইট করতে পারে না।
              </div>
            </div>
          )}

          {/* MODE 2: CREATE NEW ISOLATED OWNER WORKSPACE */}
          {mode === 'create' && isDeveloper && (
            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950">
                নতুন মালিক/বায়ারের জন্য সম্পূর্ণ <strong>খালি বিল্ডিং প্রোফাইল</strong> তৈরি হচ্ছে — এতে পূর্ববর্তী কোনো মালিকের তথ্য থাকবে না।
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">বিল্ডিংয়ের নাম *</label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="যেমন: রহিম ম্যানশন"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">মালিকের নাম *</label>
                  <input
                    type="text"
                    value={newOwnerName}
                    onChange={(e) => setNewOwnerName(e.target.value)}
                    placeholder="মালিক বা কর্তৃপক্ষের নাম"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">বিল্ডিংয়ের ঠিকানা</label>
                  <input
                    type="text"
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder="এলাকা, থানা, জেলা"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">হেল্পলাইন / মোবাইল</label>
                  <input
                    type="text"
                    value={newHelpline}
                    onChange={(e) => setNewHelpline(e.target.value)}
                    placeholder="01XXXXXXXXX"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">মালিকের ইমেইল (ঐচ্ছিক)</label>
                  <input
                    type="email"
                    value={newOwnerEmail}
                    onChange={(e) => setNewOwnerEmail(e.target.value)}
                    placeholder="owner@example.com"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">প্রাথমিক রুম সংখ্যা</label>
                  <input
                    type="number"
                    min="0"
                    max="200"
                    value={newInitialRooms}
                    onChange={(e) => setNewInitialRooms(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">প্রাথমিক তলা সংখ্যা</label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={newInitialFloors}
                    onChange={(e) => setNewInitialFloors(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ডিফল্ট বিদ্যুৎ দর (৳/ইউনিট)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={newUnitRate}
                    onChange={(e) => setNewUnitRate(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">অ্যাক্সেস রোল</label>
                  <select
                    value={newRoleAccess}
                    onChange={(e) => setNewRoleAccess(e.target.value as WorkspaceRole)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="owner">Owner (পূর্ণ নিজস্ব নিয়ন্ত্রণ)</option>
                    <option value="viewer">Viewer (শুধু দর্শন)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    ঐচ্ছিক পাসকোড লক (PBKDF2 হ্যাশড)
                  </label>
                  <input
                    type="password"
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                    placeholder="কমপক্ষে ৪ অক্ষর (ঐচ্ছিক)"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    ক্লাউড মোড ($0 ফ্রি অপশন)
                  </label>
                  <select
                    value={newCloudProvider}
                    onChange={(e) =>
                      setNewCloudProvider(e.target.value as OwnerCloudConfig['provider'])
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="local_only">লোকাল + IndexedDB + JSON ব্যাকআপ ($0)</option>
                    <option value="firebase_free">মালিকের নিজস্ব Firebase Free Tier</option>
                    <option value="supabase_free">মালিকের নিজস্ব Supabase Free Tier</option>
                  </select>
                </div>
                {newCloudProvider !== 'local_only' && (
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">
                      প্রজেক্ট আইডি / রেফারেন্স (গোপন কী রাখবেন না)
                    </label>
                    <input
                      type="text"
                      value={newCloudProjectId}
                      onChange={(e) => setNewCloudProjectId(e.target.value)}
                      placeholder="যেমন: owner-building-free-id"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                )}
                <div className="sm:col-span-2 flex flex-wrap items-center gap-3 pt-1">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer font-semibold">
                    <Upload className="w-3.5 h-3.5" />
                    <span>লোগো আপলোড (PNG/JPG/WEBP, ≤300KB)</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleLogoFilePick(e, setNewLogoDataUrl)}
                    />
                  </label>
                  {newLogoDataUrl && (
                    <div className="flex items-center gap-2">
                      <img
                        src={newLogoDataUrl}
                        alt="Logo preview"
                        className="w-9 h-9 rounded-lg border border-slate-300 object-contain bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => setNewLogoDataUrl('')}
                        className="text-rose-600 text-[11px] font-semibold hover:underline"
                      >
                        বাদ দিন
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setMode('list')}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-60"
                >
                  {busy ? 'তৈরি হচ্ছে...' : 'খালি ওয়ার্কস্পেস তৈরি করুন'}
                </button>
              </div>
            </form>
          )}

          {/* MODE 3: EDIT EXISTING WORKSPACE */}
          {mode === 'edit' && editingWs && isDeveloper && (
            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">বিল্ডিংয়ের নাম</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">মালিকের নাম</label>
                  <input
                    type="text"
                    value={editOwnerName}
                    onChange={(e) => setEditOwnerName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">ঠিকানা</label>
                  <input
                    type="text"
                    value={editAddress}
                    onChange={(e) => setEditAddress(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">হেল্পলাইন</label>
                  <input
                    type="text"
                    value={editHelpline}
                    onChange={(e) => setEditHelpline(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">মালিকের ইমেইল</label>
                  <input
                    type="email"
                    value={editOwnerEmail}
                    onChange={(e) => setEditOwnerEmail(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                {!editingWs.isDefaultPrimary && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">অ্যাক্সেস রোল</label>
                    <select
                      value={editRoleAccess}
                      onChange={(e) => setEditRoleAccess(e.target.value as WorkspaceRole)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="owner">Owner</option>
                      <option value="viewer">Viewer (Read-Only)</option>
                    </select>
                  </div>
                )}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ক্লাউড কনফিগ ($0 ফ্রি)</label>
                  <select
                    value={editCloudProvider}
                    onChange={(e) =>
                      setEditCloudProvider(e.target.value as OwnerCloudConfig['provider'])
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="local_only">লোকাল + IndexedDB ($0)</option>
                    <option value="firebase_free">Firebase Free Tier</option>
                    <option value="supabase_free">Supabase Free Tier</option>
                  </select>
                </div>
                {editCloudProvider !== 'local_only' && (
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">প্রজেক্ট আইডি</label>
                    <input
                      type="text"
                      value={editCloudProjectId}
                      onChange={(e) => setEditCloudProjectId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                )}
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    নতুন পাসকোড লক (পরিবর্তন করতে লিখুন)
                  </label>
                  <input
                    type="password"
                    value={editNewPasscode}
                    onChange={(e) => setEditNewPasscode(e.target.value)}
                    disabled={editClearPasscode}
                    placeholder="কমপক্ষে ৪ অক্ষর"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-100"
                  />
                </div>
                {editingWs.passcodeHash && (
                  <label className="flex items-center gap-2 pt-6 text-xs text-rose-700 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editClearPasscode}
                      onChange={(e) => setEditClearPasscode(e.target.checked)}
                    />
                    <span>পাসকোড লক সরিয়ে দিন</span>
                  </label>
                )}
                <div className="sm:col-span-2 flex flex-wrap items-center gap-3 pt-1">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer font-semibold">
                    <Upload className="w-3.5 h-3.5" />
                    <span>লোগো পরিবর্তন করুন</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleLogoFilePick(e, setEditLogoDataUrl)}
                    />
                  </label>
                  {editLogoDataUrl && (
                    <div className="flex items-center gap-2">
                      <img
                        src={editLogoDataUrl}
                        alt="Logo preview"
                        className="w-9 h-9 rounded-lg border border-slate-300 object-contain bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => setEditLogoDataUrl('')}
                        className="text-rose-600 text-[11px] font-semibold hover:underline"
                      >
                        ডিফল্ট লোগো ব্যবহার করুন
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setMode('list')}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold"
                >
                  {busy ? 'সংরক্ষণ হচ্ছে...' : 'পরিবর্তন সংরক্ষণ করুন'}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Protected Developer Attribution (preserved across all workspaces) */}
        <div className="px-4 py-2.5 bg-slate-900 text-slate-300 border-t border-slate-800 text-[11px] flex flex-wrap items-center justify-between gap-2">
          <span>
            ডেভেলপার ও স্বত্বাধিকারী:{' '}
            <strong className="text-amber-200">{DEVELOPER_PROFILE.fullName}</strong>
          </span>
          <div className="flex flex-wrap items-center gap-2.5">
            <a href={`tel:${DEVELOPER_PROFILE.phone}`} className="text-emerald-300 hover:underline font-mono">
              {DEVELOPER_PROFILE.phone}
            </a>
            <a href={`mailto:${DEVELOPER_PROFILE.email}`} className="text-sky-300 hover:underline">
              {DEVELOPER_PROFILE.email}
            </a>
            <a
              href={DEVELOPER_PROFILE.facebookUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-300 hover:underline"
            >
              Facebook
            </a>
            <a
              href={DEVELOPER_PROFILE.tiktokUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-200 hover:underline"
            >
              TikTok ({DEVELOPER_PROFILE.tiktokHandle})
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
