import React, { useEffect, useState } from 'react';
import {
  X,
  Phone,
  Mail,
  Calendar,
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  UserCheck,
  Globe,
} from 'lucide-react';
import { APP_BRAND_NAME, APP_LOGO, DEVELOPER_PROFILE } from '../constants';

interface DeveloperProfileModalProps {
  onClose: () => void;
}

export const DeveloperProfileModal: React.FC<DeveloperProfileModalProps> = ({ onClose }) => {
  const [copiedField, setCopiedField] = useState<'phone' | 'email' | 'tiktok' | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopy = async (value: string, field: 'phone' | 'email' | 'tiktok') => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
      } else {
        const el = document.createElement('textarea');
        el.value = value;
        el.setAttribute('readonly', '');
        el.style.position = 'absolute';
        el.style.left = '-9999px';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Ignore clipboard restrictions on older browsers
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="hridoy-dev-profile-title"
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-emerald-900/15 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-br from-emerald-950 via-slate-900 to-emerald-900 text-white px-5 py-5 relative">
          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="absolute top-4 right-4 w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4 text-white" />
          </button>

          <div className="flex items-center gap-3.5 pr-8">
            <div className="w-14 h-14 rounded-2xl bg-white p-1 shadow-lg border border-amber-300/40 shrink-0 overflow-hidden">
              <img
                src={APP_LOGO}
                alt={DEVELOPER_PROFILE.brandName}
                className="w-full h-full object-contain rounded-xl scale-125"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300 tracking-wide uppercase">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>About · Developer &amp; Owner Profile</span>
              </div>
              <h2
                id="hridoy-dev-profile-title"
                className="text-lg font-extrabold text-white leading-snug mt-0.5"
              >
                {DEVELOPER_PROFILE.fullName}
              </h2>
              <p className="text-xs text-emerald-100/85">
                {APP_BRAND_NAME} · {DEVELOPER_PROFILE.roleLabel}
              </p>
            </div>
          </div>
        </div>

        {/* Profile Details */}
        <div className="p-5 space-y-3 text-sm">
          {/* Birthdate */}
          <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-slate-500 font-medium">জন্মতারিখ</p>
              <p className="font-bold text-slate-900">{DEVELOPER_PROFILE.birthDate}</p>
            </div>
          </div>

          {/* Phone */}
          <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <Phone className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-slate-500 font-medium">ফোন নম্বর</p>
              <a
                href={`tel:${DEVELOPER_PROFILE.phone}`}
                className="font-bold text-emerald-800 hover:underline font-mono text-sm"
              >
                {DEVELOPER_PROFILE.phone}
              </a>
            </div>
            <button
              type="button"
              onClick={() => handleCopy(DEVELOPER_PROFILE.phone, 'phone')}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1 shrink-0"
            >
              {copiedField === 'phone' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>কপি</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>কপি</span>
                </>
              )}
            </button>
          </div>

          {/* Email */}
          <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="w-9 h-9 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <Mail className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-slate-500 font-medium">ইমেইল</p>
              <a
                href={`mailto:${DEVELOPER_PROFILE.email}`}
                className="font-bold text-sky-800 hover:underline break-all text-xs sm:text-sm"
              >
                {DEVELOPER_PROFILE.email}
              </a>
            </div>
            <button
              type="button"
              onClick={() => handleCopy(DEVELOPER_PROFILE.email, 'email')}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1 shrink-0"
            >
              {copiedField === 'email' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>কপি</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>কপি</span>
                </>
              )}
            </button>
          </div>

          {/* Social Links */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <a
              href={DEVELOPER_PROFILE.facebookUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100/80 border border-blue-200 text-blue-900 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="w-4 h-4 text-blue-600 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-blue-700/80 leading-none">ফেসবুক</p>
                  <p className="text-xs font-bold truncate mt-0.5">HridoyHr121</p>
                </div>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            </a>

            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white transition-colors">
              <a
                href={DEVELOPER_PROFILE.tiktokUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 min-w-0 flex-1"
              >
                <UserCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-slate-300 leading-none">টিকটক</p>
                  <p className="text-xs font-bold truncate mt-0.5">{DEVELOPER_PROFILE.tiktokHandle}</p>
                </div>
              </a>
              <button
                type="button"
                onClick={() => handleCopy(DEVELOPER_PROFILE.tiktokHandle, 'tiktok')}
                aria-label="টিকটক আইডি কপি করুন"
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 shrink-0"
              >
                {copiedField === 'tiktok' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Protected Attribution Note */}
          <div className="rounded-xl bg-emerald-50 border border-emerald-200/80 px-3.5 py-2.5 text-[11.5px] text-emerald-950 leading-relaxed flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <p>
              <strong>স্থায়ী ক্রেডিট সুরক্ষা:</strong> {APP_BRAND_NAME}-এর মূল ডেভেলপার ও স্বত্বাধিকারী হিসেবে{' '}
              <strong>{DEVELOPER_PROFILE.fullName}</strong>-এর পরিচয় ও যোগাযোগের তথ্য সকল বিল্ডিং ওয়ার্কস্পেস এবং ক্লিন টেমপ্লেটে স্থায়ীভাবে সংরক্ষিত।
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          <p className="text-[11px] text-slate-500 font-medium">
            © {new Date().getFullYear()} {APP_BRAND_NAME} · All Rights Reserved
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
          >
            বন্ধ করুন
          </button>
        </div>
      </div>
    </div>
  );
};
