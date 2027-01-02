import React, { useMemo, useState } from 'react';
import { Room, BuildingSettings, BillRecord, AuthSession, canViewRoomFinancials } from '../types';
import {
  ROOM_FLOOR_MAP,
  FLOORS_LIST,
  getFloorNameBn,
  formatCurrency,
  formatNum,
} from '../constants';
import {
  Users,
  Trash2,
  Search,
  CheckCircle,
  PlusCircle,
  Lock,
  EyeOff,
  X,
  AlertCircle,
} from 'lucide-react';

interface RoomManagerProps {
  rooms: Room[];
  bills: BillRecord[];
  settings: BuildingSettings;
  onSaveRoom: (room: Room) => void;
  onDeleteRoomTenant: (roomId: string) => void;
  onDeleteRoom?: (roomId: string) => void;
  onOpenNewBill: (roomNo: number) => void;
  isOwner?: boolean;
  onOpenAdminPin?: () => void;
  authSession?: AuthSession;
}

export const RoomManager: React.FC<RoomManagerProps> = ({
  rooms,
  bills,
  settings,
  onSaveRoom,
  onDeleteRoomTenant,
  onDeleteRoom,
  onOpenNewBill,
  isOwner = true,
  onOpenAdminPin,
  authSession,
}) => {
  const useBn = settings.useBengaliDigits;

  const sortedRooms = useMemo(
    () => [...rooms].sort((a, b) => a.floor - b.floor || a.no - b.no),
    [rooms]
  );

  const dynamicFloors = useMemo(() => {
    const set = new Set<number>(rooms.map((r) => Number(r.floor) || 1));
    if (set.size === 0) {
      FLOORS_LIST.forEach((f) => set.add(f));
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [rooms]);

  const floorPickerOptions = useMemo(() => {
    const set = new Set<number>([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, ...dynamicFloors]);
    return Array.from(set).sort((a, b) => a - b);
  }, [dynamicFloors]);

  const nextSuggestedRoomNo = useMemo(() => {
    if (rooms.length === 0) return 1;
    return Math.max(...rooms.map((r) => Number(r.no) || 0)) + 1;
  }, [rooms]);

  const [selectedRoomNo, setSelectedRoomNo] = useState<number>(sortedRooms[0]?.no || 1);
  const [isAddingNewRoom, setIsAddingNewRoom] = useState(false);

  const selectedRoomData = rooms.find((r) => r.no === selectedRoomNo);

  const [newRoomNo, setNewRoomNo] = useState<number>(nextSuggestedRoomNo);
  const [floor, setFloor] = useState<number>(selectedRoomData?.floor || ROOM_FLOOR_MAP[1] || 2);
  const [customFloor, setCustomFloor] = useState<string>('');
  const [editingId, setEditingId] = useState<string | null>(selectedRoomData?.id || null);
  const [name, setName] = useState(selectedRoomData?.name || '');
  const [phone, setPhone] = useState(selectedRoomData?.phone || '');
  const [rent, setRent] = useState<number>(selectedRoomData?.rent || 0);
  const [rate, setRate] = useState<number>(selectedRoomData?.rate || settings.defaultUnitRate || 12);
  const [isOccupied, setIsOccupied] = useState(selectedRoomData ? selectedRoomData.isOccupied : false);
  const [notes, setNotes] = useState(selectedRoomData?.notes || '');
  const [inlineNotice, setInlineNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [confirmClearId, setConfirmClearId] = useState<string | null>(null);
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null);

  const flash = (text: string, type: 'success' | 'error' = 'success') => {
    setInlineNotice({ text, type });
    setTimeout(() => setInlineNotice(null), 4000);
  };

  // Sync form when selected room updates (only when editing existing room)
  React.useEffect(() => {
    if (isAddingNewRoom) return;
    const existing = rooms.find((r) => r.no === selectedRoomNo) || sortedRooms[0];
    if (existing) {
      if (existing.no !== selectedRoomNo) setSelectedRoomNo(existing.no);
      setEditingId(existing.id);
      setFloor(existing.floor || ROOM_FLOOR_MAP[existing.no] || 2);
      setCustomFloor('');
      setName(existing.name || '');
      setPhone(existing.phone || '');
      setRent(existing.rent || 0);
      setRate(existing.rate ?? settings.defaultUnitRate ?? 12);
      setIsOccupied(existing.isOccupied);
      setNotes(existing.notes || '');
    }
  }, [selectedRoomNo, rooms, sortedRooms, settings.defaultUnitRate, isAddingNewRoom]);

  // Filtering state
  const [filterFloor, setFilterFloor] = useState<number | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const handleSelectRoomNo = (rNo: number) => {
    setIsAddingNewRoom(false);
    setSelectedRoomNo(rNo);
    const existing = rooms.find((r) => r.no === rNo);
    if (existing) {
      setEditingId(existing.id);
      setFloor(existing.floor || ROOM_FLOOR_MAP[rNo] || 2);
      setCustomFloor('');
      setName(existing.name || '');
      setPhone(existing.phone || '');
      setRent(existing.rent || 0);
      setRate(existing.rate ?? settings.defaultUnitRate ?? 12);
      setIsOccupied(existing.isOccupied);
      setNotes(existing.notes || '');
    } else {
      setEditingId(null);
      setFloor(ROOM_FLOOR_MAP[rNo] || 2);
      setCustomFloor('');
      setName('');
      setPhone('');
      setRent(0);
      setRate(settings.defaultUnitRate || 12);
      setIsOccupied(false);
      setNotes('');
    }
  };

  const handleStartAddNewRoom = () => {
    if (!isOwner) {
      onOpenAdminPin?.();
      return;
    }
    setIsAddingNewRoom(true);
    setEditingId(null);
    setNewRoomNo(nextSuggestedRoomNo);
    setFloor(dynamicFloors[dynamicFloors.length - 1] || 2);
    setCustomFloor('');
    setName('');
    setPhone('');
    setRent(0);
    setRate(settings.defaultUnitRate || 12);
    setIsOccupied(false);
    setNotes('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleEditClick = (r: Room) => {
    setIsAddingNewRoom(false);
    setSelectedRoomNo(r.no);
    setEditingId(r.id);
    setFloor(r.floor || ROOM_FLOOR_MAP[r.no] || 2);
    setCustomFloor('');
    setName(r.name);
    setPhone(r.phone);
    setRent(r.rent);
    setRate(r.rate);
    setIsOccupied(r.isOccupied);
    setNotes(r.notes || '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) {
      onOpenAdminPin?.();
      return;
    }

    const targetRoomNo = isAddingNewRoom
      ? Math.floor(Number(newRoomNo))
      : selectedRoomNo;

    if (!Number.isFinite(targetRoomNo) || targetRoomNo < 1) {
      flash('সঠিক রুম নম্বর (১ বা তার বেশি) লিখুন।', 'error');
      return;
    }

    if (isAddingNewRoom && rooms.some((r) => Number(r.no) === targetRoomNo)) {
      flash(`রুম ${formatNum(targetRoomNo, useBn)} আগে থেকেই তালিকাভুক্ত আছে!`, 'error');
      return;
    }

    const resolvedFloor =
      customFloor.trim() && Number(customFloor) >= 1
        ? Math.floor(Number(customFloor))
        : Number(floor) || ROOM_FLOOR_MAP[targetRoomNo] || 2;

    const roomObj: Room = {
      id: isAddingNewRoom ? `room-${targetRoomNo}` : editingId || `room-${targetRoomNo}`,
      no: targetRoomNo,
      floor: resolvedFloor,
      name: name.trim(),
      phone: phone.trim(),
      rent: Math.max(0, Number(rent) || 0),
      rate: Math.max(0, Number(rate) || 0),
      isOccupied,
      notes: notes.trim(),
    };

    onSaveRoom(roomObj);
    if (isAddingNewRoom) {
      setIsAddingNewRoom(false);
      setSelectedRoomNo(targetRoomNo);
      flash(
        `নতুন রুম ${formatNum(targetRoomNo, useBn)} (${getFloorNameBn(resolvedFloor)}) সফলভাবে যুক্ত হয়েছে!`,
        'success'
      );
    } else {
      flash(`রুম ${formatNum(targetRoomNo, useBn)}-এর সকল তথ্য সফলভাবে সংরক্ষিত হয়েছে!`, 'success');
    }
  };

  // Filtered rooms
  const filteredRooms = sortedRooms.filter((r) => {
    const matchFloor = filterFloor === 'all' || r.floor === filterFloor;
    const matchQuery =
      r.no.toString().includes(searchQuery) ||
      r.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.phone.includes(searchQuery);
    return matchFloor && matchQuery;
  });

  const occupiedCount = rooms.filter((r) => r.isOccupied).length;
  const vacantCount = Math.max(0, rooms.length - occupiedCount);

  return (
    <div className="space-y-6">
      {/* Room & Tenant Edit / Add New Room Form */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-400" />
            <h3 className="font-bold text-base">
              {isAddingNewRoom
                ? 'নতুন রুম ও তলা যুক্ত করুন (ডাইনামিক)'
                : 'রুম ও ভাড়াটিয়া নিবন্ধন / সম্পাদনা'}
            </h3>
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={() => (isAddingNewRoom ? setIsAddingNewRoom(false) : handleStartAddNewRoom())}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                isAddingNewRoom
                  ? 'bg-slate-700 hover:bg-slate-600 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              {isAddingNewRoom ? (
                <>
                  <X className="w-3.5 h-3.5" />
                  <span>বাতিল</span>
                </>
              ) : (
                <>
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>+ নতুন রুম যোগ করুন</span>
                </>
              )}
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isAddingNewRoom ? 'নতুন রুম নম্বর' : `রুম নম্বর (মোট ${formatNum(rooms.length, useBn)}টি)`}
              </label>
              {isAddingNewRoom ? (
                <input
                  type="number"
                  min="1"
                  max="9999"
                  value={newRoomNo}
                  onChange={(e) => setNewRoomNo(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-emerald-400 rounded-lg focus:ring-2 focus:ring-emerald-500 font-mono font-bold bg-emerald-50/40"
                  required
                />
              ) : (
                <select
                  value={selectedRoomNo}
                  onChange={(e) => handleSelectRoomNo(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-mono font-bold bg-white"
                  required
                >
                  {sortedRooms.map((r) => (
                    <option key={r.id} value={r.no}>
                      রুম {r.no} ({getFloorNameBn(r.floor)})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                তলা (Floor)
              </label>
              <div className="flex gap-1.5">
                <select
                  value={floor}
                  onChange={(e) => {
                    setFloor(Number(e.target.value));
                    setCustomFloor('');
                  }}
                  disabled={!isOwner}
                  className="w-full px-2.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-medium disabled:bg-slate-100"
                >
                  {floorPickerOptions.map((f) => (
                    <option key={f} value={f}>
                      {getFloorNameBn(f)}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={customFloor}
                  onChange={(e) => setCustomFloor(e.target.value)}
                  disabled={!isOwner}
                  placeholder="+"
                  title="কাস্টম তলা নম্বর লিখুন (যেমন: 11)"
                  className="w-12 px-1.5 py-2 text-xs text-center border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                />
              </div>
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                ভাড়াটিয়ার পুরো নাম
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  const v = e.target.value;
                  setName(v);
                  if (v.trim() && !isOccupied) setIsOccupied(true);
                }}
                placeholder="ভাড়াটিয়ার নাম লিখুন (খালি রাখতে চাইলে ফাঁকা রাখুন)"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                মোবাইল নম্বর
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01711XXXXXX"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                রুমের স্ট্যাটাস
              </label>
              <select
                value={isOccupied ? 'yes' : 'no'}
                onChange={(e) => setIsOccupied(e.target.value === 'yes')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white"
              >
                <option value="yes">ভাড়াকৃত (Occupied)</option>
                <option value="no">খালি (Vacant)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-1">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                মাসিক ঘর ভাড়া (৳ টাকা)
              </label>
              <input
                type="number"
                min="0"
                step="50"
                value={rent}
                onChange={(e) => setRent(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-mono font-bold"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                নিজস্ব মিটার প্রতি ইউনিট দর (৳ টাকা)
              </label>
              <input
                type="number"
                min="0"
                step="0.1"
                value={rate}
                onChange={(e) => setRate(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-mono"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                মন্তব্য বা পেশা (ঐচ্ছিক)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="যেমন: পরিবারসহ থাকেন / চাকরিজীবী"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex items-center gap-2">
              {!isOwner ? (
                <button
                  type="button"
                  onClick={onOpenAdminPin}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-xs"
                >
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  <span>তথ্য পরিবর্তন করতে কর্তৃপক্ষ পিন আনলক করুন</span>
                </button>
              ) : (
                <>
                  <button
                    type="submit"
                    className={`px-4 py-2 text-white rounded-lg text-xs font-bold transition-colors ${
                      isAddingNewRoom
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {isAddingNewRoom ? 'নতুন রুম যুক্ত করুন' : 'আপডেট সংরক্ষণ করুন'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setName('');
                      setPhone('');
                      setNotes('');
                      setIsOccupied(false);
                    }}
                    className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-medium transition-colors"
                  >
                    ফর্ম পরিষ্কার (খালি)
                  </button>
                </>
              )}
            </div>

            {inlineNotice && (
              <span
                className={`text-xs font-bold px-3 py-1.5 rounded-lg flex items-center gap-1.5 border ${
                  inlineNotice.type === 'success'
                    ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                    : 'text-rose-700 bg-rose-50 border-rose-200'
                }`}
              >
                {inlineNotice.type === 'success' ? (
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                )}
                <span>{inlineNotice.text}</span>
              </span>
            )}
          </div>
        </form>
      </div>

      {/* Dynamic Rooms Directory Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-sm sm:text-base text-slate-900">
              বিল্ডিংয়ের সকল রুমের তালিকা ({formatNum(rooms.length, useBn)}টি রুম)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              মোট রুম: {formatNum(rooms.length, useBn)}টি · ভাড়া দেওয়া: {formatNum(occupiedCount, useBn)}টি · খালি: {formatNum(vacantCount, useBn)}টি
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs overflow-x-auto max-w-full">
              <button
                onClick={() => setFilterFloor('all')}
                className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap ${
                  filterFloor === 'all' ? 'bg-white font-bold text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                সব তলা
              </button>
              {dynamicFloors.map((f) => (
                <button
                  key={f}
                  onClick={() => setFilterFloor(f)}
                  className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                    filterFloor === f ? 'bg-white font-bold text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {formatNum(f, useBn)} তলা
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="রুম / ভাড়াটিয়া খুঁজুন..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
              <tr>
                <th className="py-2.5 px-3">রুম</th>
                <th className="py-2.5 px-3">তলা</th>
                <th className="py-2.5 px-3">ভাড়াটিয়ার নাম</th>
                <th className="py-2.5 px-3">মোবাইল নম্বর</th>
                <th className="py-2.5 px-3 text-right">মাসিক ভাড়া</th>
                <th className="py-2.5 px-3 text-right">বিদ্যুৎ দর/ইউনিট</th>
                <th className="py-2.5 px-3 text-center">স্ট্যাটাস</th>
                <th className="py-2.5 px-3 text-center">কাজ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredRooms.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    কোনো রুম পাওয়া যায়নি। &ldquo;+ নতুন রুম যোগ করুন&rdquo; বাটনে ক্লিক করে রুম তৈরি করুন।
                  </td>
                </tr>
              ) : (
                filteredRooms.map((r) => {
                  const canView = canViewRoomFinancials(r.no, authSession, isOwner);
                  const isMyRoom = authSession?.isLoggedIn && authSession.role === 'tenant' && authSession.roomNo === r.no;
                  const billCountForRoom = bills.filter((b) => b.roomNo === r.no || b.roomId === r.id).length;

                  return (
                    <tr
                      key={r.id}
                      className={`hover:bg-slate-50 transition-colors ${
                        isMyRoom ? 'bg-indigo-50/40 font-semibold' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                        <span>রুম {formatNum(r.no, useBn)}</span>
                        {isMyRoom && (
                          <span className="ml-1.5 text-[9px] px-1 py-0.2 bg-indigo-100 text-indigo-700 rounded font-bold">
                            আমার
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {getFloorNameBn(r.floor)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-900 font-semibold">
                        {r.name || <span className="text-slate-400 italic">খালি রুম</span>}
                        {canView && r.notes && (
                          <span className="text-[10px] text-slate-500 block font-normal">{r.notes}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">
                        {canView ? (
                          r.phone ? (
                            <a href={`tel:${r.phone}`} className="text-blue-700 hover:underline">
                              {r.phone}
                            </a>
                          ) : (
                            '—'
                          )
                        ) : (
                          <span className="text-slate-400 font-sans text-[11px] flex items-center gap-1">
                            <EyeOff className="w-3 h-3 text-slate-400" />
                            <span>🔒 ব্যক্তিগত</span>
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {canView ? (
                          formatCurrency(r.rent, useBn)
                        ) : (
                          <span className="text-slate-400 font-sans font-normal text-[11px]">
                            🔒 গোপনীয়
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {canView ? (
                          formatCurrency(r.rate, useBn)
                        ) : (
                          <span className="text-slate-400 font-sans font-normal text-[11px]">
                            🔒 সংরক্ষিত
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {r.isOccupied ? (
                          <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            ভাড়াকৃত
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
                            খালি
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <div className="flex items-center justify-center gap-1.5 flex-wrap">
                          {isOwner ? (
                            <>
                              <button
                                onClick={() => handleEditClick(r)}
                                className="px-2 py-1 text-[11px] text-blue-600 hover:bg-blue-50 rounded transition-colors"
                              >
                                এডিট
                              </button>
                              <button
                                onClick={() => onOpenNewBill(r.no)}
                                className="px-2 py-1 text-[11px] text-emerald-700 hover:bg-emerald-50 rounded font-semibold transition-colors"
                              >
                                বিল তৈরি
                              </button>
                              {confirmClearId === r.id ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => {
                                      onDeleteRoomTenant(r.id);
                                      setConfirmClearId(null);
                                    }}
                                    className="px-1.5 py-0.5 bg-amber-600 text-white rounded text-[10px] font-bold"
                                  >
                                    খালি
                                  </button>
                                  <button
                                    onClick={() => setConfirmClearId(null)}
                                    className="px-1.5 py-0.5 bg-slate-200 text-slate-700 rounded text-[10px]"
                                  >
                                    না
                                  </button>
                                </div>
                              ) : (
                                <button
                                  onClick={() => setConfirmClearId(r.id)}
                                  className="px-1.5 py-0.5 text-[10px] text-amber-700 hover:bg-amber-50 rounded border border-amber-200"
                                  title="ভাড়াটিয়া মুছে খালি করুন"
                                >
                                  খালি
                                </button>
                              )}
                              {onDeleteRoom && (
                                confirmDeleteRoomId === r.id ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      onClick={() => {
                                        onDeleteRoom(r.id);
                                        setConfirmDeleteRoomId(null);
                                        flash(`রুম ${formatNum(r.no, useBn)} তালিকা থেকে মুছে ফেলা হয়েছে।`, 'success');
                                      }}
                                      className="px-1.5 py-0.5 bg-rose-600 text-white rounded text-[10px] font-bold"
                                      title={billCountForRoom > 0 ? `এই রুমের ${billCountForRoom}টি পুরোনো বিল সংরক্ষিত থাকবে` : 'রুম মুছে ফেলুন'}
                                    >
                                      মুছুন
                                    </button>
                                    <button
                                      onClick={() => setConfirmDeleteRoomId(null)}
                                      className="px-1.5 py-0.5 bg-slate-200 text-slate-700 rounded text-[10px]"
                                    >
                                      না
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => setConfirmDeleteRoomId(r.id)}
                                    className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors"
                                    title="রুমটি সম্পূর্ণ মুছুন"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )
                              )}
                            </>
                          ) : isMyRoom ? (
                            <button
                              onClick={() => handleEditClick(r)}
                              className="px-2.5 py-1 text-[11px] bg-indigo-600 text-white rounded font-medium hover:bg-indigo-700 transition-colors"
                            >
                              আমার তথ্য
                            </button>
                          ) : (
                            <span
                              className="px-2 py-1 text-[11px] text-slate-400 flex items-center gap-1 justify-center"
                              title="অন্য ভাড়াটিয়ার ব্যক্তিগত তথ্য লুকানো"
                            >
                              <Lock className="w-3 h-3 text-slate-400" />
                              <span>লকড</span>
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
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
