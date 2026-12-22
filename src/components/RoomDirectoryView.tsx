import React, { useMemo, useState } from 'react';
import {
  Search,
  Lock,
  Eye,
  Edit3,
  KeyRound,
  Check,
  X,
  Ban,
  Phone,
  Building2,
  AlertCircle,
  Zap,
} from 'lucide-react';
import {
  AuthSession,
  BuildingSettings,
  Room,
  TenantPinStatusRecord,
  canAccessRoomDirectory,
  canManageApp,
} from '../types';
import { FLOOR_NAMES_BN, ROOM_FLOOR_MAP, formatNum } from '../constants';

interface RoomDirectoryViewProps {
  rooms: Room[];
  settings: BuildingSettings;
  authSession: AuthSession;
  isOwner: boolean;
  tenantPinStatuses: TenantPinStatusRecord[];
  onSaveRoom: (room: Room) => void;
  onSetTenantPin: (roomNo: number, pin: string) => Promise<{ success: boolean; error?: string }>;
  onRevokeTenantPin: (roomNo: number) => Promise<{ success: boolean; error?: string }>;
  onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const RoomDirectoryView: React.FC<RoomDirectoryViewProps> = ({
  rooms,
  settings,
  authSession,
  isOwner,
  tenantPinStatuses,
  onSaveRoom,
  onSetTenantPin,
  onRevokeTenantPin,
  onToast,
}) => {
  const useBn = settings.useBengaliDigits;
  const hasAccess = canAccessRoomDirectory(authSession, isOwner);
  const canEdit = canManageApp(authSession, isOwner);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'occupied' | 'vacant' | 'pin_active' | 'pin_missing'>('all');

  // Inline tenant edit state (Main Admin only)
  const [editingRoomNo, setEditingRoomNo] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editOccupied, setEditOccupied] = useState(false);

  // Inline PIN setup/reset state (Main Admin only)
  const [pinRoomNo, setPinRoomNo] = useState<number | null>(null);
  const [pinValue, setPinValue] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState('');

  const pinMap = useMemo(() => {
    const m = new Map<number, TenantPinStatusRecord>();
    tenantPinStatuses.forEach((p) => m.set(Number(p.roomNo), p));
    return m;
  }, [tenantPinStatuses]);

  const sortedRooms = useMemo(() => {
    return [...rooms].sort((a, b) => Number(a.no) - Number(b.no));
  }, [rooms]);

  const filteredRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedRooms.filter((r) => {
      const pinInfo = pinMap.get(Number(r.no));
      const isPinActive = Boolean(pinInfo && pinInfo.status === 'active' && pinInfo.hasPin);
      if (statusFilter === 'occupied' && !r.isOccupied) return false;
      if (statusFilter === 'vacant' && r.isOccupied) return false;
      if (statusFilter === 'pin_active' && !isPinActive) return false;
      if (statusFilter === 'pin_missing' && isPinActive) return false;

      if (!q) return true;
      const roomNoStr = String(r.no);
      const roomNoBn = formatNum(r.no, true);
      const floorLabel = (FLOOR_NAMES_BN[r.floor || ROOM_FLOOR_MAP[r.no] || 2] || '').toLowerCase();
      return (
        roomNoStr.includes(q) ||
        roomNoBn.includes(q) ||
        (r.name || '').toLowerCase().includes(q) ||
        (r.phone || '').toLowerCase().includes(q) ||
        floorLabel.includes(q)
      );
    });
  }, [sortedRooms, searchQuery, statusFilter, pinMap]);

  if (!hasAccess) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-8 text-center space-y-3 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">রুম ডিরেক্টরি সংরক্ষিত</h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          সম্পূর্ণ ৩৫টি রুমের ডিরেক্টরি শুধুমাত্র মূল এডমিন ও অনুমোদিত শেয়ার অ্যাডমিন দেখতে পারবেন। সাধারণ ভাড়াটিয়া বা অতিথির জন্য এই তালিকা সম্পূর্ণ বন্ধ।
        </p>
      </div>
    );
  }

  const totalCount = sortedRooms.length;
  const occupiedCount = sortedRooms.filter((r) => r.isOccupied).length;
  const vacantCount = totalCount - occupiedCount;
  const activePinCount = sortedRooms.filter((r) => {
    const p = pinMap.get(Number(r.no));
    return p && p.status === 'active' && p.hasPin;
  }).length;

  const startEdit = (room: Room) => {
    if (!canEdit) return;
    setPinRoomNo(null);
    setPinError('');
    setEditingRoomNo(room.no);
    setEditName(room.name || '');
    setEditPhone(room.phone || '');
    setEditOccupied(Boolean(room.isOccupied));
  };

  const saveEdit = (room: Room) => {
    if (!canEdit) return;
    onSaveRoom({
      ...room,
      floor: ROOM_FLOOR_MAP[room.no] || room.floor || 2,
      name: editName.trim(),
      phone: editPhone.trim(),
      isOccupied: editOccupied,
    });
    setEditingRoomNo(null);
    onToast?.(`রুম ${formatNum(room.no, useBn)} তথ্য আপডেট হয়েছে!`, 'success');
  };

  const openPinBox = (roomNo: number) => {
    if (!canEdit) return;
    setEditingRoomNo(null);
    setPinError('');
    setPinRoomNo(pinRoomNo === roomNo ? null : roomNo);
    setPinValue('');
  };

  const handleSavePin = async (roomNo: number) => {
    setPinError('');
    const clean = pinValue.replace(/[^0-9০-৯]/g, '').trim();
    if (clean.length < 4 || clean.length > 10) {
      setPinError('রুম পিন ৪ থেকে ১০ সংখ্যার হতে হবে।');
      return;
    }
    setPinBusy(true);
    const res = await onSetTenantPin(roomNo, clean);
    setPinBusy(false);
    if (res.success) {
      setPinRoomNo(null);
      setPinValue('');
      onToast?.(`রুম ${formatNum(roomNo, useBn)}-এর লগইন পিন সেট হয়েছে!`, 'success');
    } else {
      setPinError(res.error || 'রুম পিন সেট করা যায়নি।');
    }
  };

  const handleRevokePin = async (roomNo: number) => {
    setPinBusy(true);
    setPinError('');
    const res = await onRevokeTenantPin(roomNo);
    setPinBusy(false);
    if (res.success) {
      setPinRoomNo(null);
      onToast?.(`রুম ${formatNum(roomNo, useBn)}-এর পিন বাতিল (Revoked) করা হয়েছে।`, 'info');
    } else {
      setPinError(res.error || 'পিন বাতিল করা যায়নি।');
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900">রুম ডিরেক্টরি</h1>
              <span className="px-2 py-0.5 bg-slate-100 text-slate-800 border border-slate-300 rounded-md text-xs font-bold tabular-nums">
                মোট {formatNum(totalCount, useBn)} রুম
              </span>
              {!canEdit && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-sky-100 text-sky-900 border border-sky-300 rounded-md text-[11px] font-bold">
                  <Eye className="w-3 h-3" />
                  <span>শুধু দর্শন মোড</span>
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              সকল ৩৫টি রুমের ভাড়াটিয়া, মোবাইল নম্বর, তলা, অবস্থান ও পিন স্ট্যাটাস। রুম ৩৪ ও ৩৫ একই ডাইনিং সাবমিটার শেয়ার করে।
            </p>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500 font-medium">মোট রুম</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
            {formatNum(totalCount, useBn)}
          </div>
        </div>
        <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-3.5">
          <div className="text-xs text-emerald-800 font-medium">ভাড়াটিয়া আছে</div>
          <div className="text-2xl font-bold text-emerald-900 tabular-nums mt-0.5">
            {formatNum(occupiedCount, useBn)}
          </div>
        </div>
        <div className="bg-amber-50/80 rounded-xl border border-amber-200 p-3.5">
          <div className="text-xs text-amber-800 font-medium">খালি রুম</div>
          <div className="text-2xl font-bold text-amber-900 tabular-nums mt-0.5">
            {formatNum(vacantCount, useBn)}
          </div>
        </div>
        <div className="bg-indigo-50/70 rounded-xl border border-indigo-200 p-3.5">
          <div className="text-xs text-indigo-800 font-medium">পিন সক্রিয়</div>
          <div className="text-2xl font-bold text-indigo-900 tabular-nums mt-0.5">
            {formatNum(activePinCount, useBn)}
          </div>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="রুম নম্বর, ভাড়াটিয়ার নাম বা মোবাইল নম্বর দিয়ে খুঁজুন..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {(
            [
              { id: 'all', label: `সব (${formatNum(totalCount, useBn)})` },
              { id: 'occupied', label: `ভাড়া আছে (${formatNum(occupiedCount, useBn)})` },
              { id: 'vacant', label: `খালি (${formatNum(vacantCount, useBn)})` },
              { id: 'pin_active', label: `পিন চালু (${formatNum(activePinCount, useBn)})` },
              { id: 'pin_missing', label: 'পিন নেই / বাতিল' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3 py-2 rounded-xl font-bold border transition-colors ${
                statusFilter === f.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {pinError && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{pinError}</span>
        </div>
      )}

      {/* Searchable 6-Column Directory Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse min-w-[760px]">
            <thead>
              <tr className="bg-slate-900 text-white text-xs">
                <th className="py-3 px-3 text-left font-bold">রুম নম্বর</th>
                <th className="py-3 px-3 text-left font-bold">ভাড়াটিয়ার নাম</th>
                <th className="py-3 px-3 text-left font-bold">মোবাইল নম্বর</th>
                <th className="py-3 px-3 text-left font-bold">তলা</th>
                <th className="py-3 px-3 text-center font-bold">অবস্থান স্ট্যাটাস</th>
                <th className="py-3 px-3 text-center font-bold">পিন স্ট্যাটাস</th>
                {canEdit && <th className="py-3 px-3 text-right font-bold">ব্যবস্থাপনা</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRooms.length === 0 ? (
                <tr>
                  <td
                    colSpan={canEdit ? 7 : 6}
                    className="py-8 text-center text-sm text-slate-500"
                  >
                    কোনো রুম খুঁজে পাওয়া যায়নি।
                  </td>
                </tr>
              ) : (
                filteredRooms.map((room) => {
                  const floorNo = Number(ROOM_FLOOR_MAP[room.no] || room.floor || 2);
                  const floorLabel = FLOOR_NAMES_BN[floorNo] || `${formatNum(floorNo, useBn)} তলা`;
                  const isDiningPair = room.no === 34 || room.no === 35;
                  const pinInfo = pinMap.get(Number(room.no));
                  const isPinActive = Boolean(pinInfo && pinInfo.status === 'active' && pinInfo.hasPin);
                  const isPinRevoked = Boolean(pinInfo && pinInfo.status === 'revoked');
                  const isEditing = editingRoomNo === room.no;
                  const isPinEditing = pinRoomNo === room.no;

                  return (
                    <React.Fragment key={room.id}>
                      <tr
                        className={`transition-colors ${
                          !room.isOccupied
                            ? 'bg-amber-50/75 hover:bg-amber-100/70'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        {/* 1. Room Number */}
                        <td className="py-3 px-3 font-bold text-slate-900 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>রুম {formatNum(room.no, useBn)}</span>
                            {isDiningPair && (
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 text-[10px] font-bold"
                                title="ডাইনিং সাবমিটার"
                              >
                                <Zap className="w-2.5 h-2.5" />
                                <span>ডাইনিং</span>
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 2. Tenant Name */}
                        <td className="py-3 px-3">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              placeholder="ভাড়াটিয়ার নাম"
                              className="w-full px-2.5 py-1.5 text-xs border border-indigo-400 rounded-lg bg-white outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          ) : room.name ? (
                            <span className="font-semibold text-slate-900">{room.name}</span>
                          ) : (
                            <span className="text-slate-400 italic text-xs">— খালি —</span>
                          )}
                        </td>

                        {/* 3. Phone Number */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="tel"
                              value={editPhone}
                              onChange={(e) => setEditPhone(e.target.value)}
                              placeholder="01XXXXXXXXX"
                              className="w-36 px-2.5 py-1.5 text-xs font-mono border border-indigo-400 rounded-lg bg-white outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          ) : room.phone ? (
                            <a
                              href={`tel:${room.phone}`}
                              className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-slate-800 hover:text-emerald-700"
                            >
                              <Phone className="w-3 h-3 text-emerald-600" />
                              <span>{room.phone}</span>
                            </a>
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                        </td>

                        {/* 4. Floor */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="text-xs font-semibold text-slate-700">
                            {floorLabel}
                          </span>
                          {isDiningPair && (
                            <div className="text-[10px] text-sky-800 font-medium">
                              ডাইনিং সাবমিটার
                            </div>
                          )}
                        </td>

                        {/* 5. Occupancy Status */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {isEditing ? (
                            <label className="inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editOccupied}
                                onChange={(e) => setEditOccupied(e.target.checked)}
                                className="w-4 h-4 rounded border-slate-300 text-emerald-600"
                              />
                              <span>{editOccupied ? 'ভাড়াটিয়া আছে' : 'খালি'}</span>
                            </label>
                          ) : room.isOccupied ? (
                            <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
                              ভাড়াটিয়া আছে
                            </span>
                          ) : (
                            <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-200 text-amber-950 border border-amber-400">
                              খালি রুম
                            </span>
                          )}
                        </td>

                        {/* 6. PIN Setup Status */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {isPinActive ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-900 border border-indigo-300">
                              <KeyRound className="w-3 h-3" />
                              <span>পিন সক্রিয়</span>
                            </span>
                          ) : isPinRevoked ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-900 border border-rose-300">
                              <Ban className="w-3 h-3" />
                              <span>বাতিল</span>
                            </span>
                          ) : (
                            <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-300">
                              সেট করা নেই
                            </span>
                          )}
                        </td>

                        {/* Main Admin Actions */}
                        {canEdit && (
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => saveEdit(room)}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>সেভ</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingRoomNo(null)}
                                  className="px-2 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-bold"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => startEdit(room)}
                                  className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>এডিট</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openPinBox(room.no)}
                                  className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-300 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  <span>{isPinActive ? 'পিন' : 'পিন সেট'}</span>
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>

                      {/* Inline PIN Management Row (Main Admin Only) */}
                      {canEdit && isPinEditing && (
                        <tr className="bg-indigo-50/70">
                          <td colSpan={7} className="py-3 px-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-indigo-950">
                                  রুম {formatNum(room.no, useBn)} লগইন পিন:
                                </span>
                                <input
                                  type="password"
                                  inputMode="numeric"
                                  maxLength={10}
                                  value={pinValue}
                                  onChange={(e) => setPinValue(e.target.value)}
                                  placeholder="নতুন ৪–১০ সংখ্যার পিন"
                                  autoFocus
                                  className="w-44 px-3 py-1.5 text-xs font-mono font-bold tracking-widest bg-white border border-indigo-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500"
                                />
                                <button
                                  type="button"
                                  disabled={pinBusy || !pinValue.trim()}
                                  onClick={() => handleSavePin(room.no)}
                                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold"
                                >
                                  {pinBusy ? 'সংরক্ষণ হচ্ছে...' : isPinActive ? 'পিন রিসেট করুন' : 'পিন সেট করুন'}
                                </button>
                              </div>
                              <div className="flex items-center gap-2">
                                {isPinActive && (
                                  <button
                                    type="button"
                                    disabled={pinBusy}
                                    onClick={() => handleRevokePin(room.no)}
                                    className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                    <span>পিন বাতিল (Revoke)</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPinRoomNo(null);
                                    setPinValue('');
                                    setPinError('');
                                  }}
                                  className="px-3 py-1.5 bg-white text-slate-700 border border-slate-300 rounded-lg text-xs font-semibold"
                                >
                                  বন্ধ
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
