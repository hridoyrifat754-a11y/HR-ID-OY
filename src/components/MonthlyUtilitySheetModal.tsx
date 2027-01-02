import React, { useMemo, useRef, useState } from 'react';
import { BuildingSettings, BillRecord, Room, getTotalElectricity, getWasteAmount } from '../types';
import {
  APP_BRAND_NAME,
  APP_LOGO,
  DEVELOPER_NAME,
  ROOM_FLOOR_MAP,
  SUPPORT_PHONES_DISPLAY,
  WASTE_BILL_LABEL,
  amountInBengaliWords,
  formatCurrency,
  formatMonthName,
  formatNum,
  getFloorNameBn,
  toBnDigits,
} from '../constants';
import { downloadA4SheetPdf } from '../utils/pdfExport';
import { sanitizeSlug } from '../utils/backupSecurity';
import { FileDown, FileSpreadsheet, Loader2, Lock, Printer, X } from 'lucide-react';

export interface UtilitySheetRow {
  roomNo: number;
  floor: number;
  tenantName: string;
  hasBill: boolean;
  rent: number;
  units: number;
  ownElectricity: number;
  sharedElectricity: number;
  totalElectricity: number; // ownElectricity + sharedElectricity
  wasteBill: number; // Mapped from bill.other for backwards compatibility
  note: string;
  grandTotal: number; // rent + totalElectricity + wasteBill
  totalUtility: number; // own + shared + waste (kept for compatibility)
}

export interface UtilitySheetSummary {
  rows: UtilitySheetRow[];
  totalRooms: number;
  billedCount: number;
  totalRent: number;
  totalUnits: number;
  totalOwnElectricity: number;
  totalSharedElectricity: number;
  totalElectricity: number;
  totalWasteBill: number;
  grandTotal: number;
  jointWasteNotes: string[];
}

/**
 * Computes the complete dynamic master billing sheet for ALL rooms in the building
 * (no 35-room cap!) with exact columns:
 * তলা | রুম নং | ভাড়াটিয়ার নাম | ভাড়া | নিজস্ব বিদ্যুৎ | ডাইনিং ভাগ | মোট বিদ্যুৎ | ময়লার বিল | সর্বমোট বিল
 */
export function buildMasterUtilitySheet(
  rooms: Room[],
  bills: BillRecord[],
  targetMonth: string
): UtilitySheetSummary {
  const monthBills = (bills || []).filter((b) => b.month === targetMonth);
  const billByRoomNo = new Map<number, BillRecord>();
  monthBills.forEach((b) => {
    billByRoomNo.set(Number(b.roomNo), b);
  });

  const roomByNo = new Map<number, Room>();
  (rooms || []).forEach((r) => {
    roomByNo.set(Number(r.no), r);
  });

  // Collect ALL room numbers from both the dynamic rooms list and this month's bills
  const allRoomNosSet = new Set<number>();
  roomByNo.forEach((_v, no) => allRoomNosSet.add(no));
  billByRoomNo.forEach((_v, no) => allRoomNosSet.add(no));
  const sortedRoomNos = Array.from(allRoomNosSet).sort((a, b) => {
    const floorA = Number(billByRoomNo.get(a)?.floor || roomByNo.get(a)?.floor || ROOM_FLOOR_MAP[a] || 2);
    const floorB = Number(billByRoomNo.get(b)?.floor || roomByNo.get(b)?.floor || ROOM_FLOOR_MAP[b] || 2);
    return floorA - floorB || a - b;
  });

  const rows: UtilitySheetRow[] = [];
  let billedCount = 0;
  let totalRent = 0;
  let totalUnits = 0;
  let totalOwnElectricity = 0;
  let totalSharedElectricity = 0;
  let totalElectricitySum = 0;
  let totalWasteBill = 0;
  let grandTotal = 0;
  const jointNotesSet = new Set<string>();

  for (const no of sortedRoomNos) {
    const rm = roomByNo.get(no);
    const bill = billByRoomNo.get(no);
    const floor = Number(bill?.floor || rm?.floor || ROOM_FLOOR_MAP[no] || 2);
    const tenantName =
      (bill?.tenantName && bill.tenantName.trim()) ||
      (rm?.name && rm.name.trim()) ||
      'খালি রুম';

    const rent = bill ? Number(bill.rent || 0) : Number(rm?.rent || 0);
    const ownElectricity = bill ? Number(bill.electricityCost || 0) : 0;
    const sharedElectricity = bill ? Number(bill.sharedElectricity || 0) : 0;
    const totalElectricity = bill ? getTotalElectricity(bill) : 0;
    const wasteBill = bill ? getWasteAmount(bill) : 0;
    const units = bill ? Number(bill.units || 0) : 0;
    const rowGrandTotal = rent + totalElectricity + wasteBill;
    const note = (bill?.note || '').trim();

    if (note && /[০-৯0-9]+\s*[-–]\s*[০-৯0-9]+/.test(note)) {
      jointNotesSet.add(note);
    }

    if (bill) billedCount += 1;
    totalRent += rent;
    totalUnits += units;
    totalOwnElectricity += ownElectricity;
    totalSharedElectricity += sharedElectricity;
    totalElectricitySum += totalElectricity;
    totalWasteBill += wasteBill;
    grandTotal += rowGrandTotal;

    rows.push({
      roomNo: no,
      floor,
      tenantName,
      hasBill: Boolean(bill),
      rent,
      units,
      ownElectricity,
      sharedElectricity,
      totalElectricity,
      wasteBill,
      note,
      grandTotal: rowGrandTotal,
      totalUtility: totalElectricity + wasteBill,
    });
  }

  return {
    rows,
    totalRooms: rows.length,
    billedCount,
    totalRent,
    totalUnits,
    totalOwnElectricity,
    totalSharedElectricity,
    totalElectricity: totalElectricitySum,
    totalWasteBill,
    grandTotal,
    jointWasteNotes: Array.from(jointNotesSet),
  };
}

// Backwards-compatible alias for any callers importing the previous symbol name
export const build35RoomUtilitySheet = buildMasterUtilitySheet;

interface MonthlyUtilitySheetModalProps {
  rooms: Room[];
  bills: BillRecord[];
  settings: BuildingSettings;
  selectedMonth: string;
  isOwner?: boolean;
  onOpenAdminPin?: () => void;
  onClose: () => void;
}

const MONTH_OPTIONS = [
  { value: '01', label: 'জানুয়ারি' },
  { value: '02', label: 'ফেব্রুয়ারি' },
  { value: '03', label: 'মার্চ' },
  { value: '04', label: 'এপ্রিল' },
  { value: '05', label: 'মে' },
  { value: '06', label: 'জুন' },
  { value: '07', label: 'জুলাই' },
  { value: '08', label: 'আগস্ট' },
  { value: '09', label: 'সেপ্টেম্বর' },
  { value: '10', label: 'অক্টোবর' },
  { value: '11', label: 'নভেম্বর' },
  { value: '12', label: 'ডিসেম্বর' },
];

export const MonthlyUtilitySheetModal: React.FC<MonthlyUtilitySheetModalProps> = ({
  rooms,
  bills,
  settings,
  selectedMonth,
  isOwner = false,
  onOpenAdminPin,
  onClose,
}) => {
  const initialParts = (selectedMonth || new Date().toISOString().slice(0, 7)).split('-');
  const [selectedYear, setSelectedYear] = useState<string>(initialParts[0] || String(new Date().getFullYear()));
  const [selectedMonthNum, setSelectedMonthNum] = useState<string>(
    initialParts[1] || String(new Date().getMonth() + 1).padStart(2, '0')
  );
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);

  const useBn = settings.useBengaliDigits;
  const targetMonth = `${selectedYear}-${selectedMonthNum}`;
  const monthDisplay = formatMonthName(targetMonth, useBn);
  const wasteLabel = settings.wasteLabel || WASTE_BILL_LABEL;
  const landlordTitle =
    settings.landlordTitle && !settings.landlordTitle.includes('পরিচালক')
      ? settings.landlordTitle
      : 'কর্তৃপক্ষ';

  const yearOptions = useMemo(() => {
    const currentY = new Date().getFullYear();
    const set = new Set<string>();
    for (let y = currentY - 3; y <= currentY + 4; y++) {
      set.add(String(y));
    }
    bills.forEach((b) => {
      const y = b.month?.split('-')[0];
      if (y && /^\d{4}$/.test(y)) set.add(y);
    });
    if (selectedYear) set.add(selectedYear);
    return Array.from(set).sort();
  }, [bills, selectedYear]);

  const summary = useMemo(
    () => buildMasterUtilitySheet(rooms, bills, targetMonth),
    [rooms, bills, targetMonth]
  );

  if (!isOwner) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl p-6 shadow-2xl border border-slate-200 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h3 className="font-bold text-base text-slate-900">
            শুধুমাত্র কর্তৃপক্ষ (এডমিন)-এর জন্য সংরক্ষিত
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            সকল {formatNum(summary.totalRooms, useBn)}টি রুমের সম্মিলিত মাসিক ভাড়া, বিদ্যুৎ ও {wasteLabel} শিট PDF দেখতে এবং ডাউনলোড করতে এডমিন লগইন করুন।
          </p>
          <div className="flex items-center gap-2">
            {onOpenAdminPin && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAdminPin();
                }}
                className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-xs font-bold"
              >
                এডমিন লগইন করুন
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-bold"
            >
              বন্ধ করুন
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleDownloadPdf = async () => {
    if (!sheetRef.current || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const slug = sanitizeSlug(settings.buildingName, 'building');
      await downloadA4SheetPdf(
        sheetRef.current,
        `${slug}_${summary.totalRooms}Rooms_MasterBill_${targetMonth}_A4.pdf`
      );
    } catch (err) {
      console.error('Master billing sheet PDF error:', err);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="print-modal-backdrop fixed inset-0 z-50 overflow-y-auto bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="print-modal-shell relative w-full max-w-6xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-4 max-h-[94vh] flex flex-col">
        {/* Top Bar */}
        <div className="no-print px-4 sm:px-5 py-3.5 bg-slate-900 text-white border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <h3 className="font-bold text-sm sm:text-base leading-tight">
                পূর্ণাঙ্গ মাসিক বিল শিট ({formatNum(summary.totalRooms, useBn)}টি রুম) — ভাড়া, মোট বিদ্যুৎ ও {wasteLabel}
              </h3>
              <span className="text-[11px] text-slate-300">
                মাস ও বছর নির্বাচন করে বাংলা ফন্টসহ A4 সাইজে PDF ডাউনলোড বা প্রিন্ট করুন
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="মাস নির্বাচন"
              value={selectedMonthNum}
              onChange={(e) => setSelectedMonthNum(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 text-white rounded-lg text-xs font-bold focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
            >
              {MONTH_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            <select
              aria-label="বছর নির্বাচন"
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 text-white rounded-lg text-xs font-mono font-bold focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {useBn ? toBnDigits(y) : y}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloadingPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-400 text-white rounded-lg text-xs font-bold transition-colors shadow-xs"
            >
              {downloadingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              <span>{downloadingPdf ? 'PDF তৈরি হচ্ছে...' : 'A4 PDF ডাউনলোড'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>প্রিন্ট করুন</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors"
              aria-label="বন্ধ করুন"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable A4 Preview Canvas */}
        <div className="print-scroll-body overflow-y-auto p-3 sm:p-6 bg-slate-100 flex-1">
          <div
            id="monthly-utility-sheet-printable"
            ref={sheetRef}
            className="a4-utility-sheet mx-auto w-full max-w-[920px] bg-white text-slate-900 rounded-xl border border-slate-300 shadow-md p-4 sm:p-6 font-sans"
          >
            {/* Sheet Header */}
            <div className="flex items-center justify-between gap-3 pb-2.5 border-b-2 border-slate-900">
              <div className="flex items-center gap-2.5">
                <div className="w-11 h-11 rounded-lg bg-[#f9f9f9] border border-slate-300 overflow-hidden shrink-0 flex items-center justify-center">
                  <img
                    src={settings.logoDataUrl || APP_LOGO}
                    alt={settings.buildingName}
                    className={`w-full h-full object-contain ${settings.logoDataUrl ? '' : 'scale-[1.35]'}`}
                  />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                    {settings.buildingName || 'আলম খান বিল্ডিং'}
                  </h2>
                  <p className="text-[10px] text-slate-600 leading-tight mt-0.5">
                    {settings.buildingAddress || 'জরুন বাজার, কোনাবাড়ী, গাজীপুর'} · হেল্পলাইন: {settings.landlordPhone || SUPPORT_PHONES_DISPLAY}
                  </p>
                  <p className="text-[10px] text-slate-700 font-semibold mt-0.5">
                    {landlordTitle}: {settings.landlordName || 'হৃদয়'} · {APP_BRAND_NAME}
                  </p>
                </div>
              </div>

              <div className="text-right">
                <div className="inline-block px-2.5 py-1 bg-slate-900 text-white rounded text-[11px] font-bold">
                  মাসিক মাস্টার বিল শিট ({formatNum(summary.totalRooms, useBn)} রুম)
                </div>
                <div className="text-xs font-bold text-blue-800 mt-1">
                  মাস ও বছর: {monthDisplay}
                </div>
                <div className="text-[10px] text-slate-500">
                  তারিখ: {new Date().toLocaleDateString('bn-BD')} · বিল এন্ট্রি: {formatNum(summary.billedCount, useBn)}/{formatNum(summary.totalRooms, useBn)}
                </div>
              </div>
            </div>

            {/* Summary Strip */}
            <div className="my-2 px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 rounded flex flex-wrap items-center justify-between gap-2 text-[10px] text-emerald-950 font-semibold">
              <span>
                মোট ভাড়া: <strong className="font-mono">{formatCurrency(summary.totalRent, useBn)}</strong> · মোট বিদ্যুৎ (নিজস্ব+ডাইনিং):{' '}
                <strong className="font-mono">{formatCurrency(summary.totalElectricity, useBn)}</strong> · মোট {wasteLabel}:{' '}
                <strong className="font-mono">{formatCurrency(summary.totalWasteBill, useBn)}</strong>
              </span>
              <span className="font-mono font-extrabold text-slate-900">
                সর্বমোট বিল: {formatCurrency(summary.grandTotal, useBn)}
              </span>
            </div>

            {/* Exact Required Column Order Master Table */}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse border border-slate-400 text-[10px]">
                <thead>
                  <tr className="bg-slate-100 text-slate-900 font-bold border-b border-slate-400">
                    <th className="border border-slate-300 py-1.5 px-1.5 text-center whitespace-nowrap">তলা</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-center whitespace-nowrap">রুম নং</th>
                    <th className="border border-slate-300 py-1.5 px-2 text-left">ভাড়াটিয়ার নাম</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-right whitespace-nowrap">ভাড়া</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-right whitespace-nowrap">নিজস্ব বিদ্যুৎ</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-right whitespace-nowrap">ডাইনিং ভাগ</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-right whitespace-nowrap bg-blue-50/70">মোট বিদ্যুৎ</th>
                    <th className="border border-slate-300 py-1.5 px-1.5 text-right whitespace-nowrap">{wasteLabel}</th>
                    <th className="border border-slate-300 py-1.5 px-2 text-right whitespace-nowrap bg-slate-200/80">সর্বমোট বিল</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.rows.map((row, idx) => (
                    <tr
                      key={row.roomNo}
                      className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}
                    >
                      <td className="border border-slate-300 py-[3px] px-1.5 text-center text-slate-600 text-[9.5px] whitespace-nowrap">
                        {getFloorNameBn(row.floor)}
                      </td>
                      <td className="border border-slate-300 py-[3px] px-1.5 text-center font-mono font-bold text-slate-900">
                        {formatNum(row.roomNo, useBn)}
                      </td>
                      <td className="border border-slate-300 py-[3px] px-2 text-left font-medium text-slate-900 max-w-[190px]">
                        <span>{row.tenantName}</span>
                        {row.note ? (
                          <span className="text-[8.5px] text-amber-800 ml-1">({row.note})</span>
                        ) : null}
                      </td>
                      <td className="border border-slate-300 py-[3px] px-1.5 text-right font-mono tabular-nums text-slate-800">
                        {row.rent > 0 ? formatCurrency(row.rent, useBn) : <span className="text-slate-400">০</span>}
                      </td>
                      <td className="border border-slate-300 py-[3px] px-1.5 text-right font-mono tabular-nums text-slate-800">
                        {row.hasBill ? (
                          <>
                            {formatCurrency(row.ownElectricity, useBn)}
                            {row.units > 0 && (
                              <span className="text-[8px] text-slate-500 ml-0.5">
                                ({formatNum(row.units, useBn)}u)
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-400">০</span>
                        )}
                      </td>
                      <td className="border border-slate-300 py-[3px] px-1.5 text-right font-mono tabular-nums text-slate-800">
                        {row.hasBill ? formatCurrency(row.sharedElectricity, useBn) : <span className="text-slate-400">০</span>}
                      </td>
                      <td className="border border-slate-300 py-[3px] px-1.5 text-right font-mono tabular-nums font-semibold text-blue-900 bg-blue-50/40">
                        {row.hasBill ? formatCurrency(row.totalElectricity, useBn) : <span className="text-slate-400">০</span>}
                      </td>
                      <td className="border border-slate-300 py-[3px] px-1.5 text-right font-mono tabular-nums text-slate-800">
                        {row.hasBill && row.wasteBill > 0 ? formatCurrency(row.wasteBill, useBn) : <span className="text-slate-400">০</span>}
                      </td>
                      <td className="border border-slate-300 py-[3px] px-2 text-right font-mono tabular-nums font-bold text-slate-900 bg-slate-50/80">
                        {formatCurrency(row.grandTotal, useBn)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-900 text-white font-bold border-t-2 border-slate-900 text-[10px]">
                    <td colSpan={3} className="border border-slate-700 py-1.5 px-2 text-right">
                      সর্বমোট ({formatNum(summary.totalRooms, useBn)}টি রুম):
                    </td>
                    <td className="border border-slate-700 py-1.5 px-1.5 text-right font-mono tabular-nums">
                      {formatCurrency(summary.totalRent, useBn)}
                    </td>
                    <td className="border border-slate-700 py-1.5 px-1.5 text-right font-mono tabular-nums">
                      {formatCurrency(summary.totalOwnElectricity, useBn)}
                    </td>
                    <td className="border border-slate-700 py-1.5 px-1.5 text-right font-mono tabular-nums">
                      {formatCurrency(summary.totalSharedElectricity, useBn)}
                    </td>
                    <td className="border border-slate-700 py-1.5 px-1.5 text-right font-mono tabular-nums text-sky-300">
                      {formatCurrency(summary.totalElectricity, useBn)}
                    </td>
                    <td className="border border-slate-700 py-1.5 px-1.5 text-right font-mono tabular-nums text-amber-300">
                      {formatCurrency(summary.totalWasteBill, useBn)}
                    </td>
                    <td className="border border-slate-700 py-1.5 px-2 text-right font-mono tabular-nums text-emerald-300 text-[11px]">
                      {formatCurrency(summary.grandTotal, useBn)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Footer breakdown + Bengali Words + Joint Waste Note Hint + Signature */}
            <div className="mt-2.5 space-y-2">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-[9.5px] bg-slate-50 border border-slate-200 rounded p-2">
                <div>
                  <span className="text-slate-500 block">মোট ভাড়া</span>
                  <strong className="font-mono text-slate-900">{formatCurrency(summary.totalRent, useBn)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">মোট নিজস্ব বিদ্যুৎ</span>
                  <strong className="font-mono text-slate-900">{formatCurrency(summary.totalOwnElectricity, useBn)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">মোট ডাইনিং বিদ্যুৎ</span>
                  <strong className="font-mono text-slate-900">{formatCurrency(summary.totalSharedElectricity, useBn)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">মোট বিদ্যুৎ</span>
                  <strong className="font-mono text-blue-800">{formatCurrency(summary.totalElectricity, useBn)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">মোট {wasteLabel}</span>
                  <strong className="font-mono text-amber-800">{formatCurrency(summary.totalWasteBill, useBn)}</strong>
                </div>
              </div>

              {summary.jointWasteNotes.length > 0 && (
                <div className="text-[9.5px] bg-amber-50 border border-amber-200 rounded px-2.5 py-1 text-amber-950">
                  <strong>যৌথ ময়লা / নোটসমূহ: </strong>
                  <span>{summary.jointWasteNotes.join(' · ')}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
                <div className="text-[10.5px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-slate-700 flex-1">
                  <span>সর্বমোট বিল কথায়: </span>
                  <strong className="text-slate-900">{amountInBengaliWords(summary.grandTotal)}</strong>
                </div>

                <div className="text-center shrink-0 pt-3">
                  <div className="w-44 border-t border-dashed border-slate-600 pt-1 text-[10px] font-bold text-slate-800">
                    {landlordTitle}: {settings.landlordName || 'হৃদয়'}
                  </div>
                  <div className="text-[8.5px] text-slate-400 mt-0.5">
                    {APP_BRAND_NAME} · Developed by {DEVELOPER_NAME}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
