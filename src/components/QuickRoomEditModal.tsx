import React, { useMemo, useState } from 'react';
import {
  BillRecord,
  BuildingSettings,
  JointMeterRecord,
  Room,
} from '../types';
import {
  FLOORS_LIST,
  WASTE_BILL_LABEL,
  formatCurrency,
  formatNum,
  getFloorNameBn,
} from '../constants';
import {
  findRoomDiningGroupIndex,
  getRoomSharedElectricityForMonth,
  resolveAllDiningGroups,
} from '../utils/diningGroups';
import { X, Check, Edit, Trash2, Zap } from 'lucide-react';

export interface SaveRoomWithBillingOptions {
  syncCurrentMonthBill?: boolean;
  prevReading?: number;
  currReading?: number;
  wasteBill?: number;
  assignDiningGroupIndex?: number | null;
  newDiningMeter?: {
    label: string;
    floor: number;
    rooms: number[];
    meterNo?: string;
    defaultRate?: number;
  };
}

interface QuickRoomEditModalProps {
  room: Room;
  rooms?: Room[];
  bills?: BillRecord[];
  shared?: JointMeterRecord[];
  selectedMonth?: string;
  settings: BuildingSettings;
  onSaveRoom: (updatedRoom: Room, options?: SaveRoomWithBillingOptions) => void;
  onClose: () => void;
}

export const QuickRoomEditModal: React.FC<QuickRoomEditModalProps> = ({
  room,
  rooms = [],
  bills = [],
  shared = [],
  selectedMonth,
  settings,
  onSaveRoom,
  onClose,
}) => {
  const useBn = settings.useBengaliDigits;
  const wasteLabel = settings.wasteLabel || WASTE_BILL_LABEL;
  const activeMonth = selectedMonth || new Date().toISOString().slice(0, 7);

  const diningGroups = useMemo(
    () => resolveAllDiningGroups(settings, shared, rooms.length ? rooms : [room]),
    [settings, shared, rooms, room]
  );

  const floorOptions = useMemo(() => {
    const set = new Set<number>([...FLOORS_LIST, 1, 8, 9, 10, room.floor, ...rooms.map((r) => r.floor)]);
    return Array.from(set).sort((a, b) => a - b);
  }, [room.floor, rooms]);

  const currentMonthBill = useMemo(
    () =>
      bills.find(
        (b) => (b.roomId === room.id || Number(b.roomNo) === Number(room.no)) && b.month === activeMonth
      ),
    [bills, room.id, room.no, activeMonth]
  );

  const latestPastBill = useMemo(
    () =>
      bills
        .filter((b) => (b.roomId === room.id || Number(b.roomNo) === Number(room.no)) && b.month < activeMonth)
        .sort((a, b) => b.month.localeCompare(a.month))[0],
    [bills, room.id, room.no, activeMonth]
  );

  const initialPrev = currentMonthBill?.prev ?? room.defaultPrevReading ?? latestPastBill?.now ?? 0;
  const initialNow = currentMonthBill?.now ?? room.defaultCurrReading ?? initialPrev;
  const initialWaste = currentMonthBill?.other ?? room.defaultWasteBill ?? 0;

  const [floor, setFloor] = useState<number>(room.floor || 2);
  const [customFloor, setCustomFloor] = useState<string>('');
  const [name, setName] = useState(room.name || '');
  const [phone, setPhone] = useState(room.phone || '');
  const [rent, setRent] = useState(room.rent || 0);
  const [rate, setRate] = useState(room.rate ?? settings.defaultUnitRate ?? 12);
  const [meterNo, setMeterNo] = useState(room.meterNo || '');
  const [prevReading, setPrevReading] = useState<number>(initialPrev);
  const [currReading, setCurrReading] = useState<number>(initialNow);
  const [wasteBill, setWasteBill] = useState<number>(initialWaste);
  const [selectedDiningIdx, setSelectedDiningIdx] = useState<string>(() => {
    const idx = findRoomDiningGroupIndex(room, diningGroups);
    return idx ? String(idx) : 'none';
  });
  const [isOccupied, setIsOccupied] = useState(room.isOccupied);
  const [notes, setNotes] = useState(room.notes || '');
  const [syncBill, setSyncBill] = useState<boolean>(true);

  const units = Math.max(0, Math.round((currReading - prevReading) * 100) / 100);
  const ownElectric = Math.round(units * rate * 100) / 100;
  const sharedElec = getRoomSharedElectricityForMonth(shared, room.no, activeMonth).amount;
  const previewTotal = Math.round((rent + ownElectric + sharedElec + wasteBill) * 100) / 100;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedFloor =
      customFloor.trim() && Number(customFloor) >= 1
        ? Math.floor(Number(customFloor))
        : Number(floor) || room.floor;

    const assignDiningGroupIndex =
      selectedDiningIdx === 'none' ? null : Number(selectedDiningIdx);

    onSaveRoom(
      {
        ...room,
        floor: resolvedFloor,
        name: name.trim(),
        phone: phone.trim(),
        rent: Math.max(0, Number(rent) || 0),
        rate: Math.max(0, Number(rate) || 0),
        meterNo: meterNo.trim() || undefined,
        defaultPrevReading: Math.max(0, Number(prevReading) || 0),
        defaultCurrReading: Math.max(0, Number(currReading) || 0),
        defaultWasteBill: Math.max(0, Number(wasteBill) || 0),
        diningGroupIndex: assignDiningGroupIndex,
        isOccupied,
        notes: notes.trim(),
      },
      {
        syncCurrentMonthBill: syncBill,
        prevReading: Math.max(0, Number(prevReading) || 0),
        currReading: Math.max(0, Number(currReading) || 0),
        wasteBill: Math.max(0, Number(wasteBill) || 0),
        assignDiningGroupIndex,
      }
    );
    onClose();
  };

  const handleClearRoomTenant = () => {
    setName('');
    setPhone('');
    setNotes('');
    setIsOccupied(false);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="relative w-full max-w-2xl bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden my-6 font-sans">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Edit className="w-5 h-5 text-blue-400" />
            <div>
              <h3 className="font-bold text-base">
                রুম {formatNum(room.no, useBn)} ও মিটার আপডেট ({getFloorNameBn(floor)})
              </h3>
              <span className="text-xs text-slate-300">
                ভাড়া, নিজস্ব মিটার রিডিং, ইউনিট রেট, ডাইনিং মিটার ও {wasteLabel} সরাসরি এডিট করুন
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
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
                  className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white font-semibold"
                >
                  {floorOptions.map((f) => (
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
                  placeholder="+"
                  className="w-11 px-1 py-2 text-xs text-center border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                রুম স্ট্যাটাস
              </label>
              <select
                value={isOccupied ? 'yes' : 'no'}
                onChange={(e) => setIsOccupied(e.target.value === 'yes')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white font-medium"
              >
                <option value="yes">ভাড়াকৃত (Occupied)</option>
                <option value="no">খালি রুম (Vacant)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                নিজস্ব মিটার নং (ঐচ্ছিক)
              </label>
              <input
                type="text"
                value={meterNo}
                onChange={(e) => setMeterNo(e.target.value)}
                placeholder="যেমন: M-036"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  ভাড়াটিয়ার পুরো নাম
                </label>
                <button
                  type="button"
                  onClick={handleClearRoomTenant}
                  className="text-[11px] text-rose-600 hover:underline font-semibold flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>ভাড়াটিয়া খালি করুন</span>
                </button>
              </div>
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  const v = e.target.value;
                  setName(v);
                  if (v.trim() && !isOccupied) setIsOccupied(true);
                }}
                placeholder="ভাড়াটিয়ার নাম লিখুন"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-medium"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                মোবাইল নম্বর
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="017XXXXXXXX"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                মাসিক ঘর ভাড়া (৳)
              </label>
              <input
                type="number"
                min="0"
                step="50"
                value={rent}
                onChange={(e) => setRent(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                ইউনিট রেট (৳/ইউনিট)
              </label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={rate}
                onChange={(e) => setRate(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono text-blue-700 font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {wasteLabel} (৳)
              </label>
              <input
                type="number"
                min="0"
                step="10"
                value={wasteBill}
                onChange={(e) => setWasteBill(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 text-sm border border-amber-300 rounded-lg font-mono font-bold text-amber-900 bg-amber-50/40"
              />
            </div>
          </div>

          {/* Own Meter Reading Section */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-800">
              <span className="flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-500" />
                নিজস্ব বিদ্যুৎ মিটার রিডিং ({activeMonth})
              </span>
              <span className="font-mono text-blue-700">
                ব্যবহৃত: {formatNum(units, useBn)} ইউনিট ({formatCurrency(ownElectric, useBn)})
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  পূর্বের রিডিং
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={prevReading}
                  onChange={(e) => setPrevReading(parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  বর্তমান রিডিং
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={currReading}
                  onChange={(e) => setCurrReading(parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  ডাইনিং মিটার
                </label>
                <select
                  value={selectedDiningIdx}
                  onChange={(e) => setSelectedDiningIdx(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="none">কোনো ডাইনিং মিটার নেই</option>
                  {diningGroups.map((g) => (
                    <option key={g.index} value={String(g.index)}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700 pt-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={syncBill}
                  onChange={(e) => setSyncBill(e.target.checked)}
                  className="accent-blue-600"
                />
                <span>{activeMonth} মাসের বিল ও মাস্টার শিটে অটোমেটিক আপডেট করুন</span>
              </label>
              <span className="font-mono font-bold text-slate-900">
                মোট হিসাব: {formatCurrency(previewTotal, useBn)} (ডাইনিং ভাগ: {formatCurrency(sharedElec, useBn)})
              </span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              মন্তব্য / নোট
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="যেমন: ৩ সদস্যের পরিবার / যৌথ ময়লা ৯-১০"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-medium transition-colors"
            >
              বাতিল
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-colors shadow-xs flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>রুম ও বিল আপডেট সংরক্ষণ</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
