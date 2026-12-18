import React, { useMemo, useState } from 'react';
import { BadgeCheck, Copy, QrCode, Share2, ShieldCheck, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { formatDisplayAdmission } from '../data/nd2StudentsRoster';
import { buildQrMatrix } from '../lib/plusFeatures';
import { resolveBrandLogoUrl } from '../lib/supabase';
import type { Profile } from '../types/database';
import { Avatar } from './Avatar';
import { TransparentLogo } from './TransparentLogo';

interface StudentIdCardModalProps {
  open: boolean;
  profile: Profile;
  brandLogo?: string;
  brandTitle?: string;
  onClose: () => void;
}

export const StudentIdCardModal: React.FC<StudentIdCardModalProps> = ({
  open,
  profile,
  brandLogo,
  brandTitle = 'ZACAST Digital ID',
  onClose,
}) => {
  const [notice, setNotice] = useState<string | null>(null);

  const displayAdmission = formatDisplayAdmission(profile.admission_number);
  const qrPayload = useMemo(
    () =>
      JSON.stringify({
        app: 'ZACAST_CONNECT',
        uid: profile.id,
        name: profile.full_name,
        adm: displayAdmission,
        dept: profile.department,
        lvl: profile.programme_level || 'ND 2',
      }),
    [profile.id, profile.full_name, displayAdmission, profile.department, profile.programme_level]
  );

  const qrMatrix = useMemo(() => buildQrMatrix(qrPayload), [qrPayload]);

  const handleShareOrCopy = async () => {
    const summary = `ZACAST STUDENT ID\nName: ${profile.full_name}\nAdmission No: ${displayAdmission}\nDepartment: ${profile.department || 'Computer Science'} (${profile.programme_level || 'ND 2'})${profile.serial_number ? `\nSerial No: #${profile.serial_number}` : ''}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${profile.full_name} — ZACAST ID`,
          text: summary,
        });
        return;
      } catch {
        // Fallback to clipboard copy
      }
    }
    try {
      await navigator.clipboard?.writeText(summary);
      setNotice('Digital Student ID details copied!');
    } catch {
      setNotice('Unable to copy ID details.');
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] shadow-2xl overflow-hidden"
          >
            {/* Header Band */}
            <div className="bg-gradient-to-r from-[#007A33] to-[#0B2348] px-5 py-4 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <TransparentLogo
                  src={resolveBrandLogoUrl(brandLogo)}
                  alt="Department Crest"
                  className="w-9 h-9 object-contain shrink-0 drop-shadow-xs"
                />
                <div className="min-w-0">
                  <p className="font-display text-xs font-black tracking-wider uppercase truncate">
                    {brandTitle}
                  </p>
                  <p className="text-[10px] text-emerald-100/90 truncate">
                    Zamfara College of Arts, Science &amp; Tech
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Digital ID"
                className="p-2 rounded-full hover:bg-white/15 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Card Body */}
            <div className="p-5 space-y-4">
              <div className="flex items-center gap-3.5">
                <Avatar src={profile.avatar_url} name={profile.full_name} size="lg" />
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-extrabold text-[#0B2348] dark:text-[#E9EDEF] leading-tight flex items-center gap-1.5 break-words">
                    <span>{profile.full_name}</span>
                    {profile.is_verified && (
                      <BadgeCheck className="w-4 h-4 text-[#087A45] dark:text-[#00A884] shrink-0" />
                    )}
                  </h3>
                  <p className="text-xs font-mono font-bold text-[#087A45] dark:text-[#00A884] mt-1">
                    {profile.is_lecturer
                      ? 'Department Lecturer'
                      : `Adm No: ${displayAdmission}`}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#8696A0] mt-0.5">
                    {profile.department || 'Computer Science'} · {profile.programme_level || 'ND 2'}
                    {profile.serial_number ? ` · S/N #${profile.serial_number}` : ''}
                  </p>
                </div>
              </div>

              {/* Crisp Deterministic Offline SVG QR Matrix */}
              <div className="rounded-2xl bg-[#F4F8F5] dark:bg-[#202C33] border border-slate-200 dark:border-[#2A3942] p-4 flex flex-col items-center gap-2.5">
                <div className="bg-white p-2.5 rounded-xl shadow-2xs">
                  <svg
                    viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
                    className="w-36 h-36"
                    role="img"
                    aria-label="Student Verification QR Code"
                  >
                    <rect width={qrMatrix.length} height={qrMatrix.length} fill="#FFFFFF" />
                    {qrMatrix.map((row, rIdx) =>
                      row.map((filled, cIdx) =>
                        filled ? (
                          <rect
                            key={`${rIdx}-${cIdx}`}
                            x={cIdx}
                            y={rIdx}
                            width={1}
                            height={1}
                            fill="#0B2348"
                          />
                        ) : null
                      )
                    )}
                  </svg>
                </div>
                <p className="text-[11px] font-medium text-slate-600 dark:text-[#8696A0] flex items-center gap-1.5 text-center">
                  <QrCode className="w-3.5 h-3.5 text-[#087A45] shrink-0" />
                  <span>Works offline for instant ZACAST identity verification</span>
                </p>
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-[#8696A0] border-t border-slate-100 dark:border-[#222D34] pt-3">
                <span className="inline-flex items-center gap-1 font-semibold text-[#087A45] dark:text-[#00A884]">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Status: {profile.account_status === 'active' ? 'Active Member' : profile.account_status}
                </span>
                <span className="font-mono">ID #{profile.id.slice(0, 8).toUpperCase()}</span>
              </div>

              {notice && (
                <p className="text-xs font-medium text-center text-[#087A45] dark:text-emerald-300">
                  {notice}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleShareOrCopy()}
                  className="min-h-[44px] px-3 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Share2 className="w-4 h-4" /> Share ID
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard?.writeText(displayAdmission);
                      setNotice(`Copied: ${displayAdmission}`);
                    } catch {
                      setNotice('Copy unavailable on this device.');
                    }
                  }}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] text-xs font-bold text-[#0B2348] dark:text-[#E9EDEF] inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-slate-50 dark:hover:bg-[#202C33] cursor-pointer"
                >
                  <Copy className="w-4 h-4" /> Copy Adm No.
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
