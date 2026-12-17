import React, { useMemo, useRef, useState } from 'react';
import { BuildingSettings, BillRecord, Room } from '../types';
import {
  APP_LOGO,
  FLOOR_NAMES_BN,
  ROOM_FLOOR_MAP,
  SUPPORT_PHONES_DISPLAY,
  amountInBengaliWords,
  formatCurrency,
  formatMonthName,
  formatNum,
  toBnDigits,
} from '../constants';
import { downloadA4SheetPdf } from '../utils/pdfExport';
import { FileDown, FileSpreadsheet, Loader2, Lock, Printer, X } from 'lucide-react';

export interface UtilitySheetRow {
  roomNo: number;
  floor: number;
  tenantName: string;
  hasBill: boolean;
  units: number;
  ownElectricity: number;
  sharedElectricity: number;
  other: number;
  note: string;
  totalUtility: number; // Strictly electricityCost + sharedElectricity + other (NO house rent)
}

export interface UtilitySheetSummary {
  rows: UtilitySheetRow[];
  billedCount: number;
  totalUnits: number;
  totalOwnElectricity: number;
  totalSharedElectricity: number;
  totalOther: number;
  grandTotal: number;
}

/**
 * Computes the complete 35-room monthly utility sheet (excludes house rent completely).
 */
export function build35RoomUtilitySheet(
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

  const rows: UtilitySheetRow[] = [];
  let billedCount = 0;
  let totalUnits = 0;
  let totalOwnElectricity = 0;
  let totalSharedElectricity = 0;
  let totalOther = 0;
  let grandTotal = 0;

  for (let no = 1; no <= 35; no++) {
    const rm = roomByNo.get(no);
    const bill = billByRoomNo.get(no);
    const floor = Number(bill?.floor || rm?.floor || ROOM_FLOOR_MAP[no] || 2);
    const tenantName =
      (bill?.tenantName && bill.tenantName.trim()) ||
      (rm?.name && rm.name.trim()) ||
      'খালি রুম';

    const ownElectricity = bill ? Number(bill.electricityCost || 0) : 0;
    const sharedElectricity = bill ? Number(bill.sharedElectricity || 0) : 0;
    const other = bill ? Number(bill.other || 0) : 0;
    const units = bill ? Number(bill.units || 0) : 0;
    const totalUtility = ownElectricity + sharedElectricity + other;

    if (bill) billedCount += 1;
    totalUnits += units;
    totalOwnElectricity += ownElectricity;
    totalSharedElectricity += sharedElectricity;
    totalOther += other;
    grandTotal += totalUtility;

    rows.push({
      roomNo: no,
      floor,
      tenantName,
      hasBill: Boolean(bill),
      units,
      ownElectricity,
      sharedElectricity,
      other,
      note: bill?.note || '',
      totalUtility,
    });
  }

  return {
    rows,
    billedCount,
    totalUnits,
    totalOwnElectricity,
    totalSharedElectricity,
    totalOther,
    grandTotal,
  };
}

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
    () => build35RoomUtilitySheet(rooms, bills, targetMonth),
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
            সকল ৩৫টি রুমের সম্মিলিত মাসিক বিদ্যুৎ ও অন্যান্য বিলের PDF শিট দেখতে এবং ডাউনলোড করতে এডমিন পিন দিয়ে আনলক করুন।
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
      await downloadA4SheetPdf(
        sheetRef.current,
        `AlamKhan_35Rooms_UtilityBill_${targetMonth}_A4.pdf`
      );
    } catch (err) {
      console.error('35-room utility sheet PDF error:', err);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="print-modal-backdrop fixed inset-0 z-50 overflow-y-auto bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="print-modal-shell relative w-full max-w-5xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-4 max-h-[94vh] flex flex-col">
        {/* Top Bar with Month & Year Selectors + PDF/Print Buttons (Hidden on Print) */}
        <div className="no-print px-4 sm:px-5 py-3.5 bg-slate-900 text-white border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <h3 className="font-bold text-sm sm:text-base leading-tight">
                ৩৫টি রুমের পূর্ণাঙ্গ মাসিক বিদ্যুৎ ও অন্যান্য বিল শিট (বাড়ি ভাড়া ব্যতীত)
              </h3>
              <span className="text-[11px] text-slate-300">
                মাস ও বছর নির্বাচন করে বাংলা ফন্টসহ A4 সাইজে PDF ডাউনলোড বা প্রিন্ট করুন
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Month Selector */}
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

            {/* Year Selector */}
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
            className="a4-utility-sheet mx-auto w-full max-w-[794px] bg-white text-slate-900 rounded-xl border border-slate-300 shadow-md p-4 sm:p-6 font-sans"
          >
            {/* A4 Sheet Header */}
            <div className="flex items-center justify-between gap-3 pb-2.5 border-b-2 border-slate-900">
              <div className="flex items-center gap-2.5">
                <div className="w-11 h-11 rounded-lg bg-[#f9f9f9] border border-slate-300 overflow-hidden shrink-0 flex items-center justify-center">
                  <img
                    src={APP_LOGO}
                    alt={settings.buildingName}
                    className="w-full h-full object-contain scale-[1.35]"
                  />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                    {settings.buildingName || 'আলম খান বিল্ডিং'}
                  </h2>
                  <p className="text-[10px] text-slate-600 leading-tight mt-0.5">
                    {settings.buildingAddress || 'ঢাকা, বাংলাদেশ'} · হেল্পলাইন: {settings.landlordPhone || SUPPORT_PHONES_DISPLAY}
                  </p>
                  <p className="text-[10px] text-slate-700 font-semibold mt-0.5">
                    {landlordTitle}: {settings.landlordName || 'হৃদয়'}
                  </p>
                </div>
              </div>

              <div className="text-right">
                <div className="inline-block px-2.5 py-1 bg-slate-900 text-white rounded text-[11px] font-bold">
                  মাসিক বিদ্যুৎ ও অন্যান্য বিল শিট (৩৫ রুম)
                </div>
                <div className="text-xs font-bold text-blue-800 mt-1">
                  মাস ও বছর: {monthDisplay}
                </div>
                <div className="text-[10px] text-slate-500">
                  তারিখ: {new Date().toLocaleDateString('bn-BD')} · বিল এন্ট্রি: {formatNum(summary.billedCount, useBn)}/৩৫
                </div>
              </div>
            </div>

            {/* Zero Rent Notice Strip */}
            <div className="my-2 px-2.5 py-1 bg-emerald-50 border border-emerald-200 rounded flex items-center justify-between text-[10px] text-emerald-950 font-semibold">
              <span>
                * সকল রুমের নিজস্ব বিদ্যুৎ, ডাইনিং সাব-মিটার ও অন্যান্য চার্জের সম্মিলিত তালিকা (বাড়ি ভাড়া ব্যতীত)
              </span>
              <span className="font-mono font-bold text-slate-900">
                সর্বমোট ৩৫ রুম: {formatCurrency(summary.grandTotal, useBn)}
              </span>
            </div>

            {/* Compact 35-Row A4 Table */}
            <table className="w-full border-collapse border border-slate-400 text-[10.5px]">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold border-b border-slate-400">
                  <th className="border border-slate-300 py-1 px-1.5 text-center w-12">রুম নং</th>
                  <th className="border border-slate-300 py-1 px-1.5 text-center w-14">তলা</th>
                  <th className="border border-slate-300 py-1 px-2 text-left">ভাড়াটিয়ার নাম</th>
                  <th className="border border-slate-300 py-1 px-1.5 text-right w-24">নিজস্ব বিদ্যুৎ</th>
                  <th className="border border-slate-300 py-1 px-1.5 text-right w-20">ডাইনিং ভাগ</th>
                  <th className="border border-slate-300 py-1 px-1.5 text-right w-20">অন্যান্য</th>
                  <th className="border border-slate-300 py-1 px-2 text-right w-24 bg-slate-200/70">
                    সর্বমোট বিল
                  </th>
                </tr>
              </thead>
              <tbody>
                {summary.rows.map((row, idx) => (
                  <tr
                    key={row.roomNo}
                    className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}
                  >
                    <td className="border border-slate-300 py-[3px] px-1.5 text-center font-mono font-bold text-slate-900">
                      {formatNum(row.roomNo, useBn)}
                    </td>
                    <td className="border border-slate-300 py-[3px] px-1.5 text-center text-slate-600 text-[9.5px]">
                      {FLOOR_NAMES_BN[row.floor] || `${row.floor} তলা`}
                    </td>
                    <td className="border border-slate-300 py-[3px] px-2 text-left font-medium text-slate-900 truncate max-w-[180px]">
                      <span>{row.tenantName}</span>
                      {row.note ? (
                        <span className="text-[9px] text-slate-500 ml-1">({row.note})</span>
                      ) : null}
                    </td>
                    <td className="border border-slate-300 py-[3px] px-1.5 text-right font-mono tabular-nums text-slate-800">
                      {row.hasBill ? (
                        <>
                          {formatCurrency(row.ownElectricity, useBn)}
                          {row.units > 0 && (
                            <span className="text-[8.5px] text-slate-500 ml-0.5">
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
                    <td className="border border-slate-300 py-[3px] px-1.5 text-right font-mono tabular-nums text-slate-800">
                      {row.hasBill && row.other > 0 ? formatCurrency(row.other, useBn) : <span className="text-slate-400">০</span>}
                    </td>
                    <td className="border border-slate-300 py-[3px] px-2 text-right font-mono tabular-nums font-bold text-slate-900 bg-slate-50/80">
                      {formatCurrency(row.totalUtility, useBn)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold border-t-2 border-slate-900">
                  <td colSpan={3} className="border border-slate-700 py-1.5 px-2 text-right">
                    সর্বমোট (৩৫টি রুমের মোট বিদ্যুৎ ও অন্যান্য বিল):
                  </td>
                  <td className="border border-slate-700 py-1.5 px-1.5 text-right font-mono tabular-nums">
                    {formatCurrency(summary.totalOwnElectricity, useBn)}
                  </td>
                  <td className="border border-slate-700 py-1.5 px-1.5 text-right font-mono tabular-nums">
                    {formatCurrency(summary.totalSharedElectricity, useBn)}
                  </td>
                  <td className="border border-slate-700 py-1.5 px-1.5 text-right font-mono tabular-nums">
                    {formatCurrency(summary.totalOther, useBn)}
                  </td>
                  <td className="border border-slate-700 py-1.5 px-2 text-right font-mono tabular-nums text-emerald-300 text-xs">
                    {formatCurrency(summary.grandTotal, useBn)}
                  </td>
                </tr>
              </tfoot>
            </table>

            {/* Total in Bengali Words + Signature Footer */}
            <div className="mt-2.5 flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
              <div className="text-[10.5px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-slate-700 flex-1">
                <span>সর্বমোট বিল কথায়: </span>
                <strong className="text-slate-900">{amountInBengaliWords(summary.grandTotal)}</strong>
              </div>

              <div className="text-center shrink-0 pt-3">
                <div className="w-40 border-t border-dashed border-slate-600 pt-1 text-[10px] font-bold text-slate-800">
                  {landlordTitle}: {settings.landlordName || 'হৃদয়'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
