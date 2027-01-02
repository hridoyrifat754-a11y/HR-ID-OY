import React, { useState, useRef } from 'react';
import { BillRecord, JointMeterRecord, Room, BuildingSettings } from '../types';
import {
  formatCurrency,
  formatNum,
  formatMonthName,
  amountInBengaliWords,
  getFloorNameBn,
  JOINT_GROUPS,
  buildWhatsAppUrl,
  SUPPORT_PHONES_DISPLAY,
  WASTE_BILL_LABEL,
  APP_BRAND_NAME,
  APP_LOGO,
} from '../constants';
import { sanitizeSlug } from '../utils/backupSecurity';
import { getTotalElectricity, getWasteAmount } from '../types';
import { Printer, Copy, Check, X, Send, MessageCircle, FileDown, Loader2, ImageDown, Share2 } from 'lucide-react';
import {
  downloadReceiptPdf,
  exportA6ReceiptGalleryImage,
  saveOrShareGalleryImage,
  isIOSDevice,
  GalleryImageItem,
  ReceiptPaperSize,
} from '../utils/pdfExport';

interface ReceiptModalProps {
  bill: BillRecord;
  room?: Room;
  shared?: JointMeterRecord[];
  settings: BuildingSettings;
  onClose: () => void;
  onUpdatePayment?: (billId: string, paidAmount: number) => void;
  isOwner?: boolean;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  bill,
  room,
  shared = [],
  settings,
  onClose,
  onUpdatePayment,
  isOwner = false,
}) => {
  const [copied, setCopied] = useState(false);
  const [paperSize, setPaperSize] = useState<ReceiptPaperSize>('a6');
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingImage, setDownloadingImage] = useState(false);
  const [savedGalleryImg, setSavedGalleryImg] = useState<GalleryImageItem | null>(null);
  const [isEditingPayment, setIsEditingPayment] = useState(false);
  const [paymentInput, setPaymentInput] = useState(bill.paid.toString());
  const receiptRef = useRef<HTMLDivElement>(null);
  const isA5 = paperSize === 'a5';
  const paperLabel = isA5 ? 'A5' : 'A6';

  const useBn = settings.useBengaliDigits;
  const floorName = getFloorNameBn(bill.floor);
  const monthDisplay = formatMonthName(bill.month, useBn);
  const wasteLabel = settings.wasteLabel || WASTE_BILL_LABEL;
  const wasteAmount = getWasteAmount(bill);
  const totalElectricity = getTotalElectricity(bill);
  const buildingSlug = sanitizeSlug(settings.buildingName, 'building');
  const matchingShared = (shared || []).filter(
    (s) => s.month === bill.month && Array.isArray(s.rooms) && s.rooms.includes(bill.roomNo)
  );
  const fallbackDiningGroup = JOINT_GROUPS.find((g) => g.rooms.includes(bill.roomNo));
  const totalSharedDividedUnits =
    Math.round(
      matchingShared.reduce(
        (sum, rec) => sum + rec.units / Math.max(1, rec.rooms.length),
        0
      ) * 100
    ) / 100;

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = async () => {
    if (!receiptRef.current || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadReceiptPdf(
        receiptRef.current,
        `${buildingSlug}_Room_${bill.roomNo}_${bill.month}_${paperLabel}.pdf`,
        paperSize
      );
    } catch (e) {
      console.error(`${paperLabel} PDF export error:`, e);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleSaveToGallery = async () => {
    if (!receiptRef.current || downloadingImage) return;
    setDownloadingImage(true);
    try {
      const item = await exportA6ReceiptGalleryImage(
        receiptRef.current,
        `${buildingSlug}_Room_${bill.roomNo}_${bill.month}_${paperLabel}.jpg`,
        paperSize
      );
      setSavedGalleryImg(item);
      if (isIOSDevice()) {
        await saveOrShareGalleryImage(
          item,
          `রুম ${bill.roomNo} বিলের রসিদ (${monthDisplay})`
        );
      }
    } catch (e) {
      console.error(`${paperLabel} Gallery image export error:`, e);
    } finally {
      setDownloadingImage(false);
    }
  };

  const generateWhatsAppText = () => {
    const diningDetails =
      matchingShared.length > 0
        ? matchingShared
            .map((rec) => {
              const roomsList = rec.rooms.map((r) => formatNum(r, useBn)).join(', ');
              const roomCount = Math.max(1, rec.rooms.length);
              return `   [${rec.groupName} | রুম: ${roomsList}]\n   [পূর্ব: ${formatNum(rec.prev, useBn)} | বর্তমান: ${formatNum(rec.now, useBn)} | ${formatNum(rec.units, useBn)} u × ${formatCurrency(rec.rate, useBn)} = ${formatCurrency(rec.amount, useBn)} ÷ ${formatNum(roomCount, useBn)} রুম = ${formatCurrency(rec.perRoomShare, useBn)}/রুম]`;
            })
            .join('\n')
        : fallbackDiningGroup
        ? `   [${fallbackDiningGroup.label} | রুম: ${fallbackDiningGroup.rooms.map((r) => formatNum(r, useBn)).join(', ')} (${formatNum(fallbackDiningGroup.rooms.length, useBn)} রুমে সমান ভাগ)]`
        : '';

    return `*বাড়ি ভাড়া ও বিদ্যুৎ বিলের রশিদ*
${settings.buildingName} · ${settings.buildingAddress}
------------------------------------
রুম: ${bill.roomNo} (${floorName})
ভাড়াটিয়া: ${bill.tenantName} (${bill.tenantPhone || 'ফোন নম্বর নেই'})
বিলের মাস: ${monthDisplay}

১. মাসিক ঘর ভাড়া: ${formatCurrency(bill.rent, useBn)}
২. নিজস্ব বিদ্যুৎ (${formatNum(bill.units, useBn)} ইউনিট @ ${formatCurrency(bill.rate, useBn)}): ${formatCurrency(bill.electricityCost, useBn)}
   [আগের রিডিং: ${formatNum(bill.prev, useBn)} | বর্তমান: ${formatNum(bill.now, useBn)}]
৩. ডাইনিং মিটার ভাগ: ${formatCurrency(bill.sharedElectricity, useBn)}${diningDetails ? `\n${diningDetails}` : ''}
   মোট বিদ্যুৎ বিল (নিজস্ব + ডাইনিং): ${formatCurrency(totalElectricity, useBn)}
৪. ${wasteLabel}${bill.note ? ` (${bill.note})` : ''}: ${formatCurrency(wasteAmount, useBn)}
------------------------------------
*সর্বমোট বিল: ${formatCurrency(bill.total, useBn)}*
------------------------------------
ধন্যবাদান্তে,
${settings.landlordName} (${settings.landlordTitle && !settings.landlordTitle.includes('পরিচালক') ? settings.landlordTitle : 'কর্তৃপক্ষ'})
মোবাইল: ${settings.landlordPhone || SUPPORT_PHONES_DISPLAY}
[${APP_BRAND_NAME}]`;
  };

  const tenantPhoneTarget = bill.tenantPhone || room?.phone || '';
  const whatsappShareUrl = buildWhatsAppUrl(tenantPhoneTarget, generateWhatsAppText());

  const handleCopyWhatsApp = () => {
    const text = generateWhatsAppText();
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSavePayment = (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(paymentInput) || 0;
    if (onUpdatePayment) {
      onUpdatePayment(bill.id, val);
    }
    setIsEditingPayment(false);
  };

  const isPaid = bill.due <= 0;
  const isPartial = !isPaid && bill.paid > 0;
  const printPageCss = isA5
    ? `@media print { @page { size: A5 portrait; margin: 4mm; } }`
    : `@media print { @page { size: A6 portrait; margin: 2.5mm; } }`;

  return (
    <div className="print-modal-backdrop fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <style>{printPageCss}</style>
      <div
        className={`print-modal-shell relative w-full ${
          isA5 ? 'max-w-2xl' : 'max-w-xl'
        } bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden my-4`}
      >

        {/* Top Modal Controls (Hidden in Print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 bg-slate-900 text-white border-b border-slate-800">
          <div>
            <span className="font-semibold text-sm sm:text-base block leading-tight">
              রসিদ প্রিভিউ — রুম {formatNum(bill.roomNo, useBn)}
            </span>
            <span className="text-[11px] text-slate-300">
              {isA5
                ? 'A5 পেপার সাইজ (১৪৮×২১০ মি.মি.) — বড় ও স্পষ্ট প্রিন্ট'
                : 'A6 পেপার সাইজ (১০৫×১৪৮ মি.মি.) — ডিফল্ট কম্প্যাক্ট প্রিন্ট'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {/* A6 / A5 Paper Size Selector */}
            <div
              className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700"
              role="group"
              aria-label="রসিদের পেপার সাইজ"
            >
              <button
                type="button"
                onClick={() => setPaperSize('a6')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
                  !isA5
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                A6
              </button>
              <button
                type="button"
                onClick={() => setPaperSize('a5')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
                  isA5
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                A5
              </button>
            </div>

            <button
              onClick={handleSaveToGallery}
              disabled={downloadingImage}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-400 text-white rounded-lg text-xs font-bold transition-colors shadow-xs"
              title="ছবি হিসেবে ফোনের গ্যালারিতে সেভ করুন"
            >
              {downloadingImage ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImageDown className="w-3.5 h-3.5" />
              )}
              <span>{downloadingImage ? 'তৈরি হচ্ছে...' : 'গ্যালারি (ছবি)'}</span>
            </button>
            <button
              onClick={handleDownloadPdf}
              disabled={downloadingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-400 text-white rounded-lg text-xs font-bold transition-colors shadow-xs"
              title={`${paperLabel} সাইজে PDF রসিদ ডাউনলোড করুন`}
            >
              {downloadingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              <span>{downloadingPdf ? 'তৈরি হচ্ছে...' : `${paperLabel} PDF`}</span>
            </button>
            <a
              href={whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#25D366] hover:bg-[#1fb857] text-slate-950 rounded-lg text-xs font-bold transition-colors shadow-xs"
              title="সরাসরি WhatsApp-এ রসিদ পাঠান"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp</span>
            </a>
            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-medium transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>প্রিন্ট</span>
            </button>
            <button
              onClick={handleCopyWhatsApp}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-xs font-medium transition-colors"
              title="মেসেজ কপি করুন"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Gallery Image Saved Strip */}
        {savedGalleryImg && (
          <div className="no-print px-4 py-2.5 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
            <span className="font-semibold">
              রসিদের ছবি (.JPG) প্রস্তুত! iPhone হলে &ldquo;Photos-এ সেভ&rdquo; বাটনে চাপ দিন।
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  saveOrShareGalleryImage(
                    savedGalleryImg,
                    `রুম ${bill.roomNo} বিলের রসিদ (${monthDisplay})`
                  )
                }
                className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md font-bold inline-flex items-center gap-1 text-[11px]"
              >
                <Share2 className="w-3 h-3" />
                <span>গ্যালারি / Photos-এ সেভ</span>
              </button>
              <button
                type="button"
                onClick={() => setSavedGalleryImg(null)}
                className="text-emerald-700 hover:underline text-[11px]"
              >
                লুকান
              </button>
            </div>
          </div>
        )}

        {/* Printable A6 / A5 High-Contrast Receipt Paper */}
        <div className="p-2 sm:p-4 bg-slate-100/70 overflow-x-auto">
          <div
            id="receipt-printable"
            ref={receiptRef}
            className={`receipt-container ${
              isA5
                ? 'a5-receipt-sheet p-5 sm:p-7 max-w-[560px]'
                : 'a6-receipt-sheet p-4 sm:p-5 max-w-[440px]'
            } bg-white text-black font-sans mx-auto border-2 border-slate-900 rounded-lg shadow-sm`}
          >
            {/* Header */}
            <div className="text-center pb-3 border-b-2 border-black">
              <div className="flex items-center justify-center gap-2 mb-1">
                <div className="w-9 h-9 rounded-lg border border-slate-300 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                  <img
                    src={settings.logoDataUrl || APP_LOGO}
                    alt={settings.buildingName}
                    className={`w-full h-full object-contain ${settings.logoDataUrl ? '' : 'scale-[1.35]'}`}
                  />
                </div>
                <h2
                  className={`${
                    isA5 ? 'text-2xl sm:text-[28px]' : 'text-xl sm:text-2xl'
                  } font-extrabold tracking-tight text-black leading-tight`}
                >
                  {settings.buildingName}
                </h2>
              </div>
              <p className={`${isA5 ? 'text-sm' : 'text-xs sm:text-[13px]'} font-semibold text-slate-800 mt-0.5`}>
                {settings.buildingAddress} · মোবাইল: {settings.landlordPhone || SUPPORT_PHONES_DISPLAY}
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <span
                  className={`inline-block px-3 py-1 border-2 border-black rounded font-extrabold ${
                    isA5 ? 'text-sm' : 'text-xs sm:text-[13px]'
                  } text-black bg-slate-100`}
                >
                  বাড়ি ভাড়া ও বিদ্যুৎ বিলের রশিদ ({paperLabel})
                </span>
                <span
                  className={`inline-block px-2.5 py-1 rounded font-extrabold ${
                    isA5 ? 'text-xs sm:text-sm' : 'text-xs'
                  } border-2 ${
                    isPaid
                      ? 'bg-emerald-100 border-emerald-800 text-emerald-950'
                      : isPartial
                      ? 'bg-amber-100 border-amber-800 text-amber-950'
                      : 'bg-rose-100 border-rose-800 text-rose-950'
                  }`}
                >
                  {isPaid ? '✓ পরিশোধিত' : isPartial ? 'আংশিক জমা' : 'অপরিশোধিত'}
                </span>
              </div>
            </div>

            {/* Tenant & Bill Metadata */}
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 gap-2.5 py-3 border-b-2 border-slate-900 ${
                isA5 ? 'text-sm sm:text-[15px]' : 'text-[13px] sm:text-sm'
              } leading-snug`}
            >
              <div className="space-y-1">
                <p>
                  <span className="font-semibold text-slate-700">রুম: </span>
                  <strong className="font-extrabold text-black text-base">
                    {formatNum(bill.roomNo, useBn)} ({floorName})
                  </strong>
                </p>
                <p>
                  <span className="font-semibold text-slate-700">ভাড়াটিয়া: </span>
                  <strong className="font-extrabold text-black break-words">
                    {bill.tenantName}
                  </strong>
                </p>
                <p>
                  <span className="font-semibold text-slate-700">মোবাইল: </span>
                  <strong className="font-mono font-bold text-black">
                    {bill.tenantPhone || '—'}
                  </strong>
                </p>
              </div>
              <div className="sm:text-right space-y-1">
                <p>
                  <span className="font-semibold text-slate-700">বিলের মাস: </span>
                  <strong className="font-extrabold text-black">{monthDisplay}</strong>
                </p>
                <p>
                  <span className="font-semibold text-slate-700">তারিখ: </span>
                  <strong className="font-mono font-bold text-black">
                    {new Date().toLocaleDateString('bn-BD')}
                  </strong>
                </p>
                <p>
                  <span className="font-semibold text-slate-700">রসিদ আইডি: </span>
                  <span className="font-mono font-bold text-slate-900">
                    {bill.id.slice(0, 12)}
                  </span>
                </p>
              </div>
            </div>

            {/* Itemized Bill Table */}
            <table
              className={`w-full mt-3 border-collapse ${
                isA5 ? 'text-sm sm:text-[15px]' : 'text-[13px] sm:text-sm'
              }`}
            >
              <thead>
                <tr className="bg-slate-200 border-y-2 border-black text-black">
                  <th className="py-2 px-2 text-left w-8 font-extrabold">ক্র.</th>
                  <th className="py-2 px-2 text-left font-extrabold">বিবরণ</th>
                  <th className="py-2 px-2 text-center font-extrabold whitespace-nowrap">ইউনিট</th>
                  <th className="py-2 px-2 text-right font-extrabold whitespace-nowrap">টাকা</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-400">
                <tr>
                  <td className="py-2.5 px-2 text-left font-mono font-bold align-top">
                    {formatNum(1, useBn)}
                  </td>
                  <td className="py-2.5 px-2 font-bold text-black align-top">
                    মাসিক ঘর ভাড়া
                  </td>
                  <td className="py-2.5 px-2 text-center text-slate-700 font-semibold align-top">
                    —
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono font-extrabold tabular-nums text-black whitespace-nowrap align-top">
                    {formatCurrency(bill.rent, useBn)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-2 text-left font-mono font-bold align-top">
                    {formatNum(2, useBn)}
                  </td>
                  <td className="py-2.5 px-2 align-top">
                    <div className="font-bold text-black">নিজস্ব বিদ্যুৎ বিল</div>
                    <div
                      className={`${
                        isA5 ? 'text-xs sm:text-[13px]' : 'text-xs'
                      } text-slate-900 font-semibold mt-0.5 leading-snug break-words`}
                    >
                      পূর্ব {formatNum(bill.prev, useBn)} → বর্তমান {formatNum(bill.now, useBn)} · @{formatCurrency(bill.rate, useBn)}/ইউনিট
                    </div>
                  </td>
                  <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums text-black whitespace-nowrap align-top">
                    {formatNum(bill.units, useBn)} u
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono font-extrabold tabular-nums text-black whitespace-nowrap align-top">
                    {formatCurrency(bill.electricityCost, useBn)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-2 text-left font-mono font-bold align-top">
                    {formatNum(3, useBn)}
                  </td>
                  <td className="py-2.5 px-2 align-top">
                    <div className="font-bold text-black">ডাইনিং সাবমিটার ভাগ</div>
                    {matchingShared.length > 0 ? (
                      <div
                        className={`mt-1 space-y-1 ${
                          isA5 ? 'text-xs sm:text-[13px]' : 'text-xs'
                        } text-slate-900 leading-snug break-words`}
                      >
                        {matchingShared.map((rec) => {
                          const roomsList = rec.rooms.map((r) => formatNum(r, useBn)).join(', ');
                          const roomCount = Math.max(1, rec.rooms.length);
                          return (
                            <div key={rec.id} className="space-y-0.5">
                              <div className="font-bold text-black">
                                {rec.groupName} · রুম: {roomsList}
                              </div>
                              <div className="font-semibold">
                                {formatNum(rec.prev, useBn)} → {formatNum(rec.now, useBn)} = {formatNum(rec.units, useBn)} u × {formatCurrency(rec.rate, useBn)} = {formatCurrency(rec.amount, useBn)}
                              </div>
                              <div className="font-bold text-black">
                                সমান ভাগ: ÷ {formatNum(roomCount, useBn)} রুম = {formatCurrency(rec.perRoomShare, useBn)}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div
                        className={`${
                          isA5 ? 'text-xs sm:text-[13px]' : 'text-xs'
                        } text-slate-800 font-semibold mt-0.5`}
                      >
                        {fallbackDiningGroup
                          ? `${fallbackDiningGroup.label} · রুম: ${fallbackDiningGroup.rooms.map((r) => formatNum(r, useBn)).join(', ')} (${formatNum(fallbackDiningGroup.rooms.length, useBn)} রুমে ভাগ)`
                          : 'তলার ডাইনিং মিটার অংশ'}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-2 text-center font-mono font-bold text-black tabular-nums whitespace-nowrap align-top">
                    {matchingShared.length === 1
                      ? `${formatNum(totalSharedDividedUnits, useBn)} u`
                      : matchingShared.length > 1
                      ? `${formatNum(totalSharedDividedUnits, useBn)} u`
                      : 'সমান'}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono font-extrabold tabular-nums text-black whitespace-nowrap align-top">
                    {formatCurrency(bill.sharedElectricity, useBn)}
                  </td>
                </tr>
                <tr className="bg-blue-50/80 border-y border-blue-300">
                  <td className="py-1.5 px-2 text-left font-mono font-bold text-blue-900">
                    —
                  </td>
                  <td colSpan={2} className="py-1.5 px-2 font-extrabold text-blue-950">
                    মোট বিদ্যুৎ বিল (নিজস্ব + ডাইনিং)
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono font-extrabold tabular-nums text-blue-950 whitespace-nowrap">
                    {formatCurrency(totalElectricity, useBn)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-2 text-left font-mono font-bold align-top">
                    {formatNum(4, useBn)}
                  </td>
                  <td className="py-2.5 px-2 align-top">
                    <div className="font-bold text-black">{wasteLabel}</div>
                    {bill.note ? (
                      <div className={`${isA5 ? 'text-xs sm:text-[13px]' : 'text-xs'} text-slate-800 font-semibold break-words`}>
                        {bill.note}
                      </div>
                    ) : null}
                  </td>
                  <td className="py-2.5 px-2 text-center text-slate-700 font-semibold align-top">
                    —
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono font-extrabold tabular-nums text-black whitespace-nowrap align-top">
                    {formatCurrency(wasteAmount, useBn)}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-b-2 border-black bg-slate-100">
                  <td
                    colSpan={3}
                    className={`py-2.5 px-2 text-right font-extrabold text-black ${
                      isA5 ? 'text-base sm:text-lg' : 'text-sm sm:text-base'
                    }`}
                  >
                    সর্বমোট বিল:
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono font-extrabold tabular-nums text-black whitespace-nowrap ${
                      isA5 ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl'
                    }`}
                  >
                    {formatCurrency(bill.total, useBn)}
                  </td>
                </tr>
              </tfoot>
            </table>

            {/* Paid / Due Breakdown Strip */}
            <div
              className={`mt-2.5 grid grid-cols-2 gap-2 ${
                isA5 ? 'text-sm' : 'text-xs sm:text-[13px]'
              } font-bold border border-slate-800 rounded p-2 bg-slate-50`}
            >
              <div>
                <span className="text-slate-700">জমা: </span>
                <span className="font-mono text-emerald-900 tabular-nums">
                  {formatCurrency(bill.paid, useBn)}
                </span>
              </div>
              <div className="text-right">
                <span className="text-slate-700">বকেয়া: </span>
                <span
                  className={`font-mono tabular-nums ${
                    bill.due > 0 ? 'text-rose-900' : 'text-emerald-900'
                  }`}
                >
                  {formatCurrency(bill.due, useBn)}
                </span>
              </div>
            </div>

            {/* Optional Tenant Notice */}
            {bill.other <= 0 && bill.note && bill.note.trim() && (
              <div
                className={`mt-2.5 ${
                  isA5 ? 'text-sm' : 'text-xs sm:text-[13px]'
                } text-black font-semibold bg-amber-50 px-2.5 py-2 rounded border-2 border-amber-500 break-words leading-snug`}
              >
                <strong className="font-extrabold">নোটিশ: </strong>
                <span>{bill.note}</span>
              </div>
            )}

            {/* In Words */}
            <div
              className={`mt-2.5 ${
                isA5 ? 'text-sm' : 'text-xs sm:text-[13px]'
              } text-slate-900 bg-slate-50 px-2.5 py-2 rounded border border-slate-500 break-words`}
            >
              <span className="font-semibold">কথায়: </span>
              <strong className="font-extrabold text-black">
                {amountInBengaliWords(bill.total)}
              </strong>
            </div>

            {/* Signatures */}
            <div
              className={`${
                isA5 ? 'mt-12 text-sm' : 'mt-9 text-xs sm:text-[13px]'
              } pt-2 flex justify-between items-end gap-4 font-bold text-black`}
            >
              <div className="text-center">
                <div className="w-28 sm:w-32 border-t-2 border-dashed border-black pt-1">
                  ভাড়াটিয়ার স্বাক্ষর
                </div>
              </div>
              <div className="text-center">
                <div className="w-32 sm:w-36 border-t-2 border-dashed border-black pt-1">
                  {settings.landlordTitle && !settings.landlordTitle.includes('পরিচালক')
                    ? settings.landlordTitle
                    : 'কর্তৃপক্ষ'}{' '}
                  স্বাক্ষর
                </div>
                <div className={`${isA5 ? 'text-xs' : 'text-[11px]'} text-slate-800 font-semibold mt-0.5`}>
                  {settings.landlordName} ({settings.landlordPhone || SUPPORT_PHONES_DISPLAY})
                </div>
              </div>
            </div>
            <div className="mt-3 text-center text-[9px] text-slate-500 font-medium">
              {APP_BRAND_NAME} · Developed by HRIDOY
            </div>
          </div>
        </div>

        {/* Bottom Controls (no-print) */}
        <div className="no-print p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <span className="text-slate-500">স্ট্যাটাস: </span>
            {bill.due <= 0 ? (
              <span className="font-semibold text-emerald-700">✓ সম্পূর্ণ পরিশোধিত</span>
            ) : bill.paid > 0 ? (
              <span className="font-semibold text-amber-700">
                আংশিক জমা ({formatCurrency(bill.paid, useBn)}) · বকেয়া {formatCurrency(bill.due, useBn)}
              </span>
            ) : (
              <span className="font-semibold text-red-600">অপরিশোধিত বকেয়া</span>
            )}
          </div>

          {isEditingPayment && isOwner ? (
            <form onSubmit={handleSavePayment} className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                max={bill.total}
                value={paymentInput}
                onChange={(e) => setPaymentInput(e.target.value)}
                className="w-28 px-2 py-1 text-xs border border-slate-300 rounded font-mono"
                placeholder="জমা টাকা"
                autoFocus
              />
              <button
                type="submit"
                className="px-2.5 py-1 bg-emerald-600 text-white rounded text-xs hover:bg-emerald-700"
              >
                সংরক্ষণ
              </button>
              <button
                type="button"
                onClick={() => setIsEditingPayment(false)}
                className="px-2 py-1 bg-slate-200 text-slate-700 rounded text-xs hover:bg-slate-300"
              >
                বাতিল
              </button>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSaveToGallery}
                disabled={downloadingImage}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                <ImageDown className="w-3.5 h-3.5" />
                <span>{downloadingImage ? 'সেভ হচ্ছে...' : 'গ্যালারিতে সেভ'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={downloadingPdf}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>{downloadingPdf ? 'ডাউনলোড হচ্ছে...' : `${paperLabel} PDF ডাউনলোড`}</span>
              </button>
              <a
                href={whatsappShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-slate-950 bg-[#25D366] hover:bg-[#1fb857] rounded-lg"
              >
                <Send className="w-3 h-3" />
                <span>WhatsApp</span>
              </a>
              {isOwner && onUpdatePayment && (
                <button
                  type="button"
                  onClick={() => setIsEditingPayment(true)}
                  className="px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg border border-blue-200"
                >
                  জমা আপডেট
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-xs bg-slate-200 text-slate-700 rounded-lg hover:bg-slate-300 font-medium"
              >
                বন্ধ
              </button>
            </div>
          )}
        </div>

      </div>
    </div>
  );
};
