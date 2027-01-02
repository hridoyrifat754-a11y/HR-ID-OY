import React, { useMemo, useState } from 'react';
import {
  BuildingSettings,
  CustomDiningGroup,
  JointMeterRecord,
  Room,
} from '../types';
import {
  getFloorNameBn,
  formatCurrency,
  formatNum,
  formatMonthName,
} from '../constants';
import {
  resolveAllDiningGroups,
  getNextDiningGroupIndex,
  ResolvedDiningGroup,
} from '../utils/diningGroups';
import {
  Zap,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Search,
  Lock,
  PlusCircle,
  Edit3,
  X,
  Settings2,
} from 'lucide-react';

interface JointMeterManagerProps {
  rooms?: Room[];
  shared: JointMeterRecord[];
  settings: BuildingSettings;
  selectedMonth: string;
  onSaveShared: (record: JointMeterRecord) => void;
  onDeleteShared: (id: string) => void;
  onSaveDiningGroups?: (
    customDiningGroups: CustomDiningGroup[],
    hiddenDiningGroupIndexes?: number[]
  ) => void;
  isOwner?: boolean;
  onOpenAdminPin?: () => void;
}

export const JointMeterManager: React.FC<JointMeterManagerProps> = ({
  rooms = [],
  shared,
  settings,
  selectedMonth,
  onSaveShared,
  onDeleteShared,
  onSaveDiningGroups,
  isOwner = true,
  onOpenAdminPin,
}) => {
  const useBn = settings.useBengaliDigits;

  const sortedRooms = useMemo(
    () => [...rooms].sort((a, b) => a.floor - b.floor || a.no - b.no),
    [rooms]
  );

  const allGroups = useMemo(
    () => resolveAllDiningGroups(settings, shared, rooms),
    [settings, shared, rooms]
  );

  const dynamicFloors = useMemo(() => {
    const set = new Set<number>([1, 2, 3, 4, 5, 6, 7, 8, ...rooms.map((r) => Number(r.floor) || 1)]);
    return Array.from(set).sort((a, b) => a - b);
  }, [rooms]);

  // Reading Entry / Edit state
  const [groupIndex, setGroupIndex] = useState<number>(allGroups[0]?.index ?? 1);
  const [customGroupName, setCustomGroupName] = useState<string>(allGroups[0]?.label || '');
  const [selectedRooms, setSelectedRooms] = useState<number[]>(allGroups[0]?.rooms || []);
  const [month, setMonth] = useState<string>(selectedMonth);
  const [prev, setPrev] = useState<number>(0);
  const [now, setNow] = useState<number>(0);
  const [rate, setRate] = useState<number>(settings.defaultUnitRate || 12);
  const [manualShareEnabled, setManualShareEnabled] = useState<boolean>(false);
  const [manualShareValue, setManualShareValue] = useState<number>(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [inlineNotice, setInlineNotice] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [pendingOverwriteId, setPendingOverwriteId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Create / Edit Dining Meter Definition panel state
  const [showGroupPanel, setShowGroupPanel] = useState(false);
  const [editingDefIndex, setEditingDefIndex] = useState<number | null>(null);
  const [defLabel, setDefLabel] = useState('');
  const [defFloor, setDefFloor] = useState<number>(dynamicFloors[0] || 2);
  const [defCustomFloor, setDefCustomFloor] = useState('');
  const [defMeterNo, setDefMeterNo] = useState('');
  const [defDefaultRate, setDefDefaultRate] = useState<number>(settings.defaultUnitRate || 12);
  const [defRooms, setDefRooms] = useState<number[]>([]);
  const [confirmDeleteDefIndex, setConfirmDeleteDefIndex] = useState<number | null>(null);

  const showNotice = (msg: string, type: 'success' | 'error' = 'success') => {
    setInlineNotice({ msg, type });
    setTimeout(() => setInlineNotice(null), 4500);
  };

  React.useEffect(() => {
    setMonth(selectedMonth);
  }, [selectedMonth]);

  const selectedGroup = useMemo(
    () => allGroups.find((g) => g.index === groupIndex) || allGroups[0],
    [allGroups, groupIndex]
  );

  // Sync group name / rooms when switching group (unless actively editing an existing record)
  React.useEffect(() => {
    if (editingId || !selectedGroup) return;
    if (selectedGroup.index !== groupIndex) {
      setGroupIndex(selectedGroup.index);
    }
    setCustomGroupName(selectedGroup.label);
    setSelectedRooms([...selectedGroup.rooms]);
    if (selectedGroup.defaultRate !== undefined) {
      setRate(selectedGroup.defaultRate);
    }
  }, [selectedGroup, editingId, groupIndex]);

  const handleGroupChange = (idx: number) => {
    setGroupIndex(idx);
    setPendingOverwriteId(null);
    setEditingId(null);
    setManualShareEnabled(false);

    const grp = allGroups.find((g) => g.index === idx);
    if (grp) {
      setCustomGroupName(grp.label);
      setSelectedRooms([...grp.rooms]);
      if (grp.defaultRate !== undefined) setRate(grp.defaultRate);
    }

    const [y, m] = month.split('-').map(Number);
    const prevDate = new Date(y, m - 2, 1);
    const prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
    const prevRecord = shared.find((s) => s.groupIndex === idx && s.month === prevMonthStr);
    if (prevRecord) {
      setPrev(prevRecord.now);
      setNow(prevRecord.now);
    } else {
      const latest = [...shared]
        .filter((s) => s.groupIndex === idx)
        .sort((a, b) => b.month.localeCompare(a.month))[0];
      if (latest) {
        setPrev(latest.now);
        setNow(latest.now);
      } else {
        setPrev(0);
        setNow(0);
      }
    }
  };

  const toggleRoomInList = (
    roomNo: number,
    list: number[],
    setter: React.Dispatch<React.SetStateAction<number[]>>
  ) => {
    setter(
      list.includes(roomNo)
        ? list.filter((n) => n !== roomNo)
        : [...list, roomNo].sort((a, b) => a - b)
    );
  };

  // Calculations (uses dynamically selected rooms!)
  const effectiveRooms = selectedRooms.length > 0 ? selectedRooms : selectedGroup?.rooms || [];
  const units = Math.max(0, Math.round((now - prev) * 100) / 100);
  const totalAmount = Math.round(units * rate * 100) / 100;
  const roomCount = Math.max(1, effectiveRooms.length);
  const autoPerRoomShare = Math.round((totalAmount / roomCount) * 100) / 100;
  const finalPerRoomShare = manualShareEnabled
    ? Math.max(0, Math.round((Number(manualShareValue) || 0) * 100) / 100)
    : autoPerRoomShare;

  const commitSaveReading = (overwriteId?: string) => {
    if (effectiveRooms.length === 0) {
      showNotice('কমপক্ষে ১টি রুম এই ডাইনিং মিটারের সাথে যুক্ত করুন।', 'error');
      return;
    }
    const finalLabel =
      customGroupName.trim() || selectedGroup?.label || `ডাইনিং সাবমিটার ${groupIndex}`;

    // Also persist edited name / room assignment inside customDiningGroups if changed
    if (onSaveDiningGroups) {
      const customMap = new Map<number, CustomDiningGroup>();
      (settings.customDiningGroups || []).forEach((cg) =>
        customMap.set(Number(cg.index), { ...cg })
      );
      if (
        !selectedGroup ||
        selectedGroup.label !== finalLabel ||
        selectedGroup.rooms.join(',') !== effectiveRooms.join(',')
      ) {
        customMap.set(groupIndex, {
          id: selectedGroup?.id || `custom-${groupIndex}-${Date.now()}`,
          index: groupIndex,
          label: finalLabel,
          rooms: [...effectiveRooms].sort((a, b) => a - b),
          floor:
            selectedGroup?.floor ||
            sortedRooms.find((r) => effectiveRooms.includes(r.no))?.floor ||
            2,
          meterNo: selectedGroup?.meterNo,
          defaultRate: rate,
        });
        onSaveDiningGroups(
          Array.from(customMap.values()).sort((a, b) => a.index - b.index),
          settings.hiddenDiningGroupIndexes
        );
      }
    }

    const record: JointMeterRecord = {
      id: overwriteId || editingId || `shared-${month}-${groupIndex}-${Date.now()}`,
      groupIndex,
      groupName: finalLabel,
      rooms: [...effectiveRooms].sort((a, b) => a - b),
      month,
      prev: Math.max(0, Number(prev) || 0),
      now: Math.max(0, Number(now) || 0),
      units,
      rate: Math.max(0, Number(rate) || 0),
      amount: totalAmount,
      perRoomShare: finalPerRoomShare,
      manualShareOverride: manualShareEnabled,
      createdAt: new Date().toISOString(),
    };

    onSaveShared(record);
    setEditingId(null);
    setPendingOverwriteId(null);
    setManualShareEnabled(false);
    showNotice(
      `${finalLabel}-এর ${formatMonthName(month, useBn)} বিল (রুম প্রতি ${formatCurrency(
        finalPerRoomShare,
        useBn
      )}) সংরক্ষিত ও সংশ্লিষ্ট বিলে অটোমেটিক আপডেট হয়েছে!`,
      'success'
    );
  };

  const handleSubmitReading = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) {
      onOpenAdminPin?.();
      return;
    }
    if (now < prev) {
      showNotice('বর্তমান রিডিং পূর্বের রিডিংয়ের চেয়ে কম হতে পারে না!', 'error');
      return;
    }
    if (effectiveRooms.length === 0) {
      showNotice('অনুগ্রহ করে কমপক্ষে ১টি রুম নির্বাচন করুন!', 'error');
      return;
    }
    const existing = shared.find(
      (s) => s.groupIndex === groupIndex && s.month === month && s.id !== editingId
    );
    if (existing && pendingOverwriteId !== existing.id) {
      setPendingOverwriteId(existing.id);
      return;
    }
    commitSaveReading(existing?.id);
  };

  const handleEditReading = (rec: JointMeterRecord) => {
    setEditingId(rec.id);
    setPendingOverwriteId(null);
    setGroupIndex(rec.groupIndex);
    setCustomGroupName(rec.groupName);
    setSelectedRooms([...rec.rooms].sort((a, b) => a - b));
    setMonth(rec.month);
    setPrev(rec.prev);
    setNow(rec.now);
    setRate(rec.rate);
    setManualShareEnabled(Boolean(rec.manualShareOverride));
    setManualShareValue(rec.perRoomShare);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // --- Dining Meter Definition CRUD (Add / Edit / Delete Meters) ---
  const openCreateGroupPanel = () => {
    if (!isOwner) {
      onOpenAdminPin?.();
      return;
    }
    setEditingDefIndex(null);
    setDefLabel('');
    setDefFloor(dynamicFloors[dynamicFloors.length - 1] || 2);
    setDefCustomFloor('');
    setDefMeterNo('');
    setDefDefaultRate(settings.defaultUnitRate || 12);
    setDefRooms([]);
    setShowGroupPanel(true);
  };

  const openEditGroupPanel = (grp: ResolvedDiningGroup) => {
    if (!isOwner) {
      onOpenAdminPin?.();
      return;
    }
    setEditingDefIndex(grp.index);
    setDefLabel(grp.label);
    setDefFloor(grp.floor);
    setDefCustomFloor('');
    setDefMeterNo(grp.meterNo || '');
    setDefDefaultRate(grp.defaultRate ?? settings.defaultUnitRate ?? 12);
    setDefRooms([...grp.rooms]);
    setShowGroupPanel(true);
  };

  const handleSaveGroupDefinition = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !onSaveDiningGroups) return;
    const cleanLabel = defLabel.trim();
    if (!cleanLabel) {
      showNotice('ডাইনিং মিটারের একটি নাম লিখুন।', 'error');
      return;
    }
    if (defRooms.length === 0) {
      showNotice('কমপক্ষে ১টি রুম এই মিটারের সাথে যুক্ত করুন।', 'error');
      return;
    }
    const resolvedFloor =
      defCustomFloor.trim() && Number(defCustomFloor) >= 1
        ? Math.floor(Number(defCustomFloor))
        : Number(defFloor) || 2;

    const targetIdx =
      editingDefIndex !== null
        ? editingDefIndex
        : getNextDiningGroupIndex(allGroups, shared);

    const customMap = new Map<number, CustomDiningGroup>();
    (settings.customDiningGroups || []).forEach((cg) =>
      customMap.set(Number(cg.index), { ...cg })
    );
    customMap.set(targetIdx, {
      id: `custom-${targetIdx}-${Date.now()}`,
      index: targetIdx,
      label: cleanLabel,
      rooms: [...defRooms].sort((a, b) => a - b),
      floor: resolvedFloor,
      meterNo: defMeterNo.trim() || undefined,
      defaultRate: Math.max(0, Number(defDefaultRate) || 12),
    });

    const nextHidden = (settings.hiddenDiningGroupIndexes || []).filter(
      (i) => i !== targetIdx
    );
    onSaveDiningGroups(
      Array.from(customMap.values()).sort((a, b) => a.index - b.index),
      nextHidden
    );
    setGroupIndex(targetIdx);
    setCustomGroupName(cleanLabel);
    setSelectedRooms([...defRooms].sort((a, b) => a - b));
    setRate(Math.max(0, Number(defDefaultRate) || 12));
    setShowGroupPanel(false);
    setEditingDefIndex(null);
    showNotice(
      editingDefIndex !== null
        ? `ডাইনিং মিটার "${cleanLabel}" আপডেট হয়েছে!`
        : `নতুন ডাইনিং মিটার "${cleanLabel}" তৈরি হয়েছে!`,
      'success'
    );
  };

  const handleDeleteGroupDefinition = (grp: ResolvedDiningGroup) => {
    if (!isOwner || !onSaveDiningGroups) return;
    const nextCustom = (settings.customDiningGroups || []).filter(
      (cg) => Number(cg.index) !== grp.index
    );
    const nextHidden = Array.from(
      new Set([...(settings.hiddenDiningGroupIndexes || []), grp.index])
    );
    onSaveDiningGroups(nextCustom, nextHidden);
    setConfirmDeleteDefIndex(null);
    showNotice(`ডাইনিং মিটার "${grp.label}" তালিকা থেকে সরানো হয়েছে।`, 'success');
  };

  // Filter records
  const filteredShared = shared.filter((s) => {
    const matchesMonth = searchQuery
      ? true
      : s.month === selectedMonth || selectedMonth === 'all';
    const matchesSearch =
      s.groupName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.rooms.some((r) => r.toString().includes(searchQuery));
    return matchesMonth && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* Inline Notice Banner */}
      {inlineNotice && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold flex items-center gap-2 shadow-xs ${
            inlineNotice.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          {inlineNotice.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span>{inlineNotice.msg}</span>
        </div>
      )}

      {/* Dynamic Sub-Meter Structure & Management Card */}
      <div className="bg-gradient-to-r from-amber-50 via-orange-50/50 to-sky-50 border border-amber-200 rounded-xl p-4 text-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-amber-950 flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              ডাইনিং সাবমিটার তালিকা ({formatNum(allGroups.length, useBn)}টি সক্রিয় মিটার)
            </span>
          </div>
          {isOwner && onSaveDiningGroups && (
            <button
              type="button"
              onClick={openCreateGroupPanel}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 shadow-xs"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>নতুন ডাইনিং মিটার তৈরি</span>
            </button>
          )}
        </div>

        {/* Create / Edit Dining Meter Panel */}
        {showGroupPanel && isOwner && (
          <form
            onSubmit={handleSaveGroupDefinition}
            className="bg-white rounded-xl border border-emerald-300 p-4 space-y-3 shadow-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <div className="flex items-center gap-1.5 font-bold text-sm text-emerald-950">
                <Settings2 className="w-4 h-4 text-emerald-600" />
                <span>
                  {editingDefIndex !== null
                    ? 'ডাইনিং মিটার সম্পাদনা করুন'
                    : 'নতুন ডাইনিং সাবমিটার তৈরি করুন'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowGroupPanel(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  মিটারের নাম
                </label>
                <input
                  type="text"
                  value={defLabel}
                  onChange={(e) => setDefLabel(e.target.value)}
                  placeholder="যেমন: ৮ম তলা ডাইনিং (রুম ৩৬–৩৭)"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  তলা (Floor)
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={defFloor}
                    onChange={(e) => {
                      setDefFloor(Number(e.target.value));
                      setDefCustomFloor('');
                    }}
                    className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {dynamicFloors.map((f) => (
                      <option key={f} value={f}>
                        {getFloorNameBn(f)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={defCustomFloor}
                    onChange={(e) => setDefCustomFloor(e.target.value)}
                    placeholder="+"
                    className="w-11 px-1.5 py-2 text-xs text-center border border-slate-300 rounded-lg font-mono"
                    title="কাস্টম তলা"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  ডিফল্ট ইউনিট দর (৳)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={defDefaultRate}
                  onChange={(e) => setDefDefaultRate(parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  মিটার নম্বর (ঐচ্ছিক)
                </label>
                <input
                  type="text"
                  value={defMeterNo}
                  onChange={(e) => setDefMeterNo(e.target.value)}
                  placeholder="যেমন: DM-08"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  যুক্ত রুমসমূহ নির্বাচন করুন ({formatNum(defRooms.length, useBn)}টি রুম)
                </label>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 bg-slate-50 border border-slate-200 rounded-lg">
                  {sortedRooms.map((rm) => {
                    const active = defRooms.includes(rm.no);
                    return (
                      <button
                        key={rm.id}
                        type="button"
                        onClick={() => toggleRoomInList(rm.no, defRooms, setDefRooms)}
                        className={`px-2 py-1 rounded text-[11px] font-mono font-bold border transition-colors ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
                        }`}
                      >
                        রুম {formatNum(rm.no, useBn)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowGroupPanel(false)}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold"
              >
                বাতিল
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold"
              >
                {editingDefIndex !== null ? 'মিটার আপডেট করুন' : 'মিটার তৈরি করুন'}
              </button>
            </div>
          </form>
        )}

        {/* Active Dining Meter Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px] text-slate-700">
          {allGroups.map((grp) => (
            <div
              key={`${grp.index}-${grp.id}`}
              className={`bg-white/95 border rounded-lg px-3 py-2 flex flex-col justify-between gap-1.5 ${
                groupIndex === grp.index ? 'border-blue-400 ring-1 ring-blue-200' : 'border-amber-200/80'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-1">
                  <button
                    type="button"
                    onClick={() => handleGroupChange(grp.index)}
                    className="font-bold text-slate-900 hover:text-blue-700 text-left leading-snug"
                  >
                    {grp.label}
                  </button>
                  {isOwner && onSaveDiningGroups && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditGroupPanel(grp)}
                        className="p-1 text-blue-600 hover:bg-blue-50 rounded"
                        title="মিটার এডিট"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                      {confirmDeleteDefIndex === grp.index ? (
                        <button
                          type="button"
                          onClick={() => handleDeleteGroupDefinition(grp)}
                          className="px-1.5 py-0.5 bg-rose-600 text-white rounded text-[10px] font-bold"
                        >
                          মুছুন
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteDefIndex(grp.index)}
                          className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                          title="মিটার সরান"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  {getFloorNameBn(grp.floor)}
                  {grp.meterNo ? ` · নং: ${grp.meterNo}` : ''} · {formatNum(grp.rooms.length, useBn)} রুমে ভাগ
                </p>
              </div>
              <div className="flex flex-wrap gap-1">
                {grp.rooms.map((rn) => (
                  <span
                    key={rn}
                    className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] font-semibold"
                  >
                    {formatNum(rn, useBn)}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Reading Entry / Edit Form Card */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Zap className="w-5 h-5 text-amber-400" />
            <h3 className="font-bold text-base">
              {editingId ? 'ডাইনিং সাবমিটার রিডিং সম্পাদনা' : 'ডাইনিং সাবমিটার রিডিং এন্ট্রি'}
            </h3>
          </div>
          <span className="text-xs text-slate-300">
            সংরক্ষণ করলেই সংশ্লিষ্ট সব রুমের বিল ও মাস্টার শিট অটোমেটিক আপডেট হবে
          </span>
        </div>

        <form onSubmit={handleSubmitReading} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div className="lg:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                মিটার গ্রুপ নির্বাচন করুন
              </label>
              <select
                value={groupIndex}
                onChange={(e) => handleGroupChange(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white font-semibold"
                required
              >
                {allGroups.map((g) => (
                  <option key={g.index} value={g.index}>
                    {getFloorNameBn(g.floor)} · {g.label} (
                    {g.rooms.map((r) => `রুম ${formatNum(r, useBn)}`).join(', ')})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                হিসাবের মাস
              </label>
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white font-mono"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                আগের রিডিং
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={prev}
                onChange={(e) => setPrev(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 font-mono"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                বর্তমান রিডিং
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={now}
                onChange={(e) => setNow(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 font-mono"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="lg:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                মিটারের নাম (এখানেই এডিটযোগ্য)
              </label>
              <input
                type="text"
                value={customGroupName}
                onChange={(e) => setCustomGroupName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                placeholder="ডাইনিং মিটারের নাম"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                প্রতি ইউনিট দর (টাকা)
              </label>
              <input
                type="number"
                min="0"
                step="0.1"
                value={rate}
                onChange={(e) => setRate(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 font-mono"
                required
              />
            </div>

            <div>
              <label className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1">
                <span>ম্যানুয়াল রুম ভাগ</span>
                <input
                  type="checkbox"
                  checked={manualShareEnabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setManualShareEnabled(checked);
                    if (checked) setManualShareValue(autoPerRoomShare);
                  }}
                  className="accent-blue-600"
                />
              </label>
              <input
                type="number"
                min="0"
                step="any"
                disabled={!manualShareEnabled}
                value={manualShareEnabled ? manualShareValue : autoPerRoomShare}
                onChange={(e) => setManualShareValue(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 font-mono disabled:bg-slate-100 disabled:text-slate-600"
              />
            </div>
          </div>

          {/* Connected Rooms Multi-Select */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              যুক্ত রুমসমূহ (ক্লিক করে যোগ বা বাদ দিন — {formatNum(effectiveRooms.length, useBn)}টি রুম)
            </label>
            <div className="flex flex-wrap gap-1.5 p-2.5 bg-slate-50 border border-slate-200 rounded-lg max-h-28 overflow-y-auto">
              {sortedRooms.map((rm) => {
                const isSelected = effectiveRooms.includes(rm.no);
                return (
                  <button
                    key={rm.id}
                    type="button"
                    disabled={!isOwner}
                    onClick={() => toggleRoomInList(rm.no, selectedRooms, setSelectedRooms)}
                    className={`px-2 py-1 rounded text-[11px] font-mono font-bold border transition-colors ${
                      isSelected
                        ? 'bg-blue-600 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-blue-50'
                    }`}
                  >
                    রুম {formatNum(rm.no, useBn)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Realtime Live calculation summary */}
          <div className="bg-amber-50/80 border border-amber-200 rounded-lg p-3 flex flex-col justify-center">
            <span className="text-xs font-semibold text-amber-900">
              হিসাবের সারসংক্ষেপ:
            </span>
            <div className="text-xs text-amber-800 mt-1 flex flex-wrap gap-x-3 gap-y-1">
              <span>
                সংশ্লিষ্ট রুম: <strong>{effectiveRooms.map((r) => `রুম ${formatNum(r, useBn)}`).join(', ')}</strong>
              </span>
              <span>
                · ব্যবহৃত ইউনিট: <strong className="font-mono">{formatNum(units, useBn)}</strong>
              </span>
              <span>
                · মোট বিল: <strong className="font-mono">{formatCurrency(totalAmount, useBn)}</strong>
              </span>
              <span className="text-blue-900 font-bold">
                · প্রতি রুমে ভাগ ({manualShareEnabled ? 'ম্যানুয়াল' : `${formatNum(roomCount, useBn)} ভাগে অটো`}):{' '}
                <span className="font-mono underline">{formatCurrency(finalPerRoomShare, useBn)}</span>
              </span>
            </div>
          </div>

          {pendingOverwriteId && (
            <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-amber-950">
                এই মাসে ({formatMonthName(month, useBn)}) {customGroupName}-এর হিসাব আগে থেকেই আছে। আপনি কি নতুন রিডিং দিয়ে আপডেট করতে চান?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => commitSaveReading(pendingOverwriteId)}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg"
                >
                  হ্যাঁ, আপডেট করুন
                </button>
                <button
                  type="button"
                  onClick={() => setPendingOverwriteId(null)}
                  className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 font-semibold rounded-lg"
                >
                  বাতিল
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 pt-2">
            {!isOwner ? (
              <button
                type="button"
                onClick={onOpenAdminPin}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-xs"
              >
                <Lock className="w-3.5 h-3.5 text-amber-400" />
                <span>রিডিং এন্ট্রি করতে কর্তৃপক্ষ পিন আনলক করুন</span>
              </button>
            ) : (
              <>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition-colors"
                >
                  {editingId ? 'আপডেট সংরক্ষণ করুন' : 'ডাইনিং বিল সংরক্ষণ করুন'}
                </button>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(null);
                      setPendingOverwriteId(null);
                      setManualShareEnabled(false);
                      setPrev(0);
                      setNow(0);
                    }}
                    className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-medium transition-colors"
                  >
                    বাতিল
                  </button>
                )}
              </>
            )}
          </div>
        </form>
      </div>

      {/* Shared Meters List Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-sm sm:text-base text-slate-900">
              ডাইনিং সাবমিটার রেজিস্টার ({formatNum(filteredShared.length, useBn)}টি রেকর্ড)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              যেকোনো রেকর্ড এডিট বা ডিলিট করলে সংশ্লিষ্ট রুমগুলোর মাসিক বিল সাথে সাথেই রিক্যালকুলেট হবে
            </p>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="মিটার বা রুম খুঁজুন..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-blue-500"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
              <tr>
                <th className="py-2.5 px-3">মিটার গ্রুপ</th>
                <th className="py-2.5 px-3">সংশ্লিষ্ট রুম</th>
                <th className="py-2.5 px-3">মাস</th>
                <th className="py-2.5 px-3 text-right">আগের রিডিং</th>
                <th className="py-2.5 px-3 text-right">বর্তমান রিডিং</th>
                <th className="py-2.5 px-3 text-right">ব্যবহৃত ইউনিট</th>
                <th className="py-2.5 px-3 text-right">মোট বিল</th>
                <th className="py-2.5 px-3 text-right font-bold text-blue-900">রুম প্রতি ভাগ</th>
                <th className="py-2.5 px-3 text-center">কাজ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredShared.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    কোনো ডাইনিং সাবমিটারের রেকর্ড পাওয়া যায়নি। উপরের ফরম থেকে রিডিং এন্ট্রি করুন।
                  </td>
                </tr>
              ) : (
                filteredShared.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-2.5 px-3 text-slate-900 font-semibold">
                      {rec.groupName}
                      {rec.manualShareOverride && (
                        <span className="ml-1.5 text-[9px] bg-amber-100 text-amber-800 px-1 py-0.5 rounded font-bold">
                          ম্যানুয়াল
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap gap-1">
                        {rec.rooms.map((r) => (
                          <span
                            key={r}
                            className="text-[10px] font-mono font-semibold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded"
                          >
                            রুম {formatNum(r, useBn)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">
                      {formatMonthName(rec.month, useBn)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {formatNum(rec.prev, useBn)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {formatNum(rec.now, useBn)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatNum(rec.units, useBn)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatCurrency(rec.amount, useBn)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-blue-700 text-sm">
                      {formatCurrency(rec.perRoomShare, useBn)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        {isOwner ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleEditReading(rec)}
                              className="px-2 py-1 text-[11px] text-blue-600 hover:bg-blue-50 rounded transition-colors font-semibold"
                            >
                              এডিট
                            </button>
                            {confirmDeleteId === rec.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteShared(rec.id);
                                    setConfirmDeleteId(null);
                                    showNotice(
                                      'ডাইনিং মিটারের রেকর্ডটি মুছে ফেলা হয়েছে ও বিল আপডেট হয়েছে।',
                                      'success'
                                    );
                                  }}
                                  className="px-1.5 py-0.5 bg-red-600 text-white rounded text-[10px] font-bold"
                                >
                                  নিশ্চিত
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-1.5 py-0.5 bg-slate-200 text-slate-700 rounded text-[10px]"
                                >
                                  না
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(rec.id)}
                                className="p-1 text-red-500 hover:bg-red-50 rounded transition-colors"
                                title="মুছুন"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={onOpenAdminPin}
                            className="px-2 py-1 text-[11px] text-slate-400 hover:text-amber-600 rounded flex items-center gap-1"
                            title="রিডিং এডিট করতে কর্তৃপক্ষ পিন প্রয়োজন"
                          >
                            <Lock className="w-3 h-3 text-amber-500" />
                            <span>লকড</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
