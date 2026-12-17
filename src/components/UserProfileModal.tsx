import React, { useState } from 'react';
import {
  BadgeCheck,
  Hash,
  Info,
  MessageSquare,
  Phone,
  ShieldAlert,
  UserCheck,
  UserX,
  Video,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { formatDisplayAdmission } from '../data/nd2StudentsRoster';
import { formatTimeShort, supabase } from '../lib/supabase';
import { resolveDisplayUsername } from '../lib/usernameHelper';
import { extractSupabaseErrorMessage } from '../lib/validation';
import type { Profile } from '../types/database';
import { Avatar } from './Avatar';

interface UserProfileModalProps {
  profile: Profile | null;
  currentUserId: string;
  hasActiveStatus?: boolean;
  isOnlineOverride?: boolean;
  isBlocked?: boolean;
  onClose: () => void;
  onMessage?: (profile: Profile) => void;
  onCall?: (profile: Profile, callType: 'voice' | 'video') => void;
  onBlockChanged?: () => void;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  profile,
  currentUserId,
  hasActiveStatus = false,
  isOnlineOverride = false,
  isBlocked = false,
  onClose,
  onMessage,
  onCall,
  onBlockChanged,
}) => {
  const [photoZoomOpen, setPhotoZoomOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Inappropriate behaviour or spam');

  const isOnlineLive = Boolean(profile?.is_online || isOnlineOverride);

  const isSelf = profile ? profile.id === currentUserId : false;
  const displayAdm = profile ? formatDisplayAdmission(profile.admission_number) : '';

  const handleToggleBlock = async () => {
    if (!profile) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (isBlocked) {
        const { error } = await supabase
          .from('blocked_users')
          .delete()
          .eq('blocker_id', currentUserId)
          .eq('blocked_id', profile.id);
        if (error) throw error;
        setFeedback(`${profile.full_name} has been unblocked.`);
      } else {
        const { error } = await supabase.from('blocked_users').upsert(
          {
            blocker_id: currentUserId,
            blocked_id: profile.id,
          },
          { onConflict: 'blocker_id,blocked_id' }
        );
        if (error) throw error;
        setFeedback(`${profile.full_name} has been blocked.`);
      }
      onBlockChanged?.();
    } catch (err) {
      setFeedback(extractSupabaseErrorMessage(err, 'Unable to update block status.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setBusy(true);
    setFeedback(null);
    try {
      const { error } = await supabase.from('reports').insert({
        reporter_id: currentUserId,
        reported_user_id: profile.id,
        reason: reportReason.trim() || 'Reported user',
        details: `Reported from profile view (${profile.full_name})`,
      });
      if (error) throw error;
      setReportOpen(false);
      setFeedback('Report submitted to Department Admins.');
    } catch (err) {
      setFeedback(extractSupabaseErrorMessage(err, 'Unable to submit report.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {profile && (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        onClick={onClose}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-xs"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 12 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-3xl bg-[#F4F6F8] dark:bg-[#0B111A] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
        >
          {/* Top Header */}
          <div className="bg-[#0B2348] dark:bg-[#202C33] text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0">
            <h3 className="text-sm font-bold truncate">
              {profile.is_lecturer ? 'Lecturer Profile' : 'Student Profile'}
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close profile"
              className="p-1.5 rounded-full hover:bg-white/10 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto scroll-smooth-touch space-y-3 p-4">
            {/* Avatar & Name Hero Card */}
            <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222E35] p-5 text-center space-y-3">
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => profile.avatar_url && setPhotoZoomOpen(true)}
                  className={profile.avatar_url ? 'cursor-zoom-in' : 'cursor-default'}
                  title={profile.avatar_url ? 'Tap to enlarge photo' : undefined}
                >
                  <Avatar
                    src={profile.avatar_url}
                    name={profile.full_name}
                    size="xl"
                    isOnline={isOnlineLive}
                    showOnline
                    hasActiveStatus={hasActiveStatus}
                  />
                </button>
              </div>

              <div className="min-w-0">
                <h4 className="text-lg font-extrabold text-[#0B2348] dark:text-[#E9EDEF] inline-flex items-center justify-center gap-1.5 break-words">
                  <span>{profile.full_name}</span>
                  {profile.is_verified && (
                    <BadgeCheck className="w-4 h-4 text-[#087A45] dark:text-[#00A884] shrink-0" aria-label="Verified" />
                  )}
                </h4>
                {resolveDisplayUsername(profile) && (
                  <p className="text-xs font-medium text-slate-500 dark:text-[#8696A0] mt-0.5">
                    ~{resolveDisplayUsername(profile)}
                  </p>
                )}
                {profile.is_lecturer && (
                  <div className="mt-1">
                    <span className="inline-block px-2.5 py-0.5 rounded-md bg-[#E6F4EC] dark:bg-[#005C4B] text-[#087A45] dark:text-[#00A884] text-[10px] font-bold">
                      Department Lecturer · Admin
                    </span>
                  </div>
                )}
                <p className="text-xs font-mono text-slate-500 mt-0.5">
                  {profile.serial_number ? `S/No #${profile.serial_number} · ` : ''}
                  {profile.is_lecturer
                    ? 'CS Department Staff'
                    : displayAdm !== 'Not Assigned'
                      ? `Adm: ${displayAdm}`
                      : 'Admission No. Not Assigned'}
                </p>
                <p className="text-xs text-[#087A45] dark:text-[#00A884] font-semibold mt-1">
                  {isOnlineLive
                    ? 'Online now'
                    : profile.last_seen_at
                      ? `Last seen ${formatTimeShort(profile.last_seen_at)}`
                      : `${profile.department} · ${profile.programme_level || 'ND 2'}`}
                </p>
                {profile.is_lecturer && (profile.courses_taught?.length || 0) > 0 && (
                  <div className="mt-2.5 flex flex-wrap justify-center gap-1.5">
                    {profile.courses_taught!.map((course) => (
                      <span
                        key={course}
                        className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#202C33] text-[#0B2348] dark:text-[#E9EDEF] text-[10px] font-bold"
                      >
                        {course}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* WhatsApp-style Action Row */}
              {!isSelf && (
                <div className="grid grid-cols-3 gap-2 pt-2">
                  {onMessage && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onMessage(profile);
                      }}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#F4F6F8] dark:bg-slate-800/70 hover:bg-[#E6F4EC] dark:hover:bg-emerald-950/40 py-2.5 px-2 flex flex-col items-center gap-1 cursor-pointer transition-colors"
                    >
                      <MessageSquare className="w-5 h-5 text-[#087A45]" />
                      <span className="text-[11px] font-semibold text-[#0B2348] dark:text-white">
                        Message
                      </span>
                    </button>
                  )}
                  {onCall && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onCall(profile, 'voice');
                        }}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#F4F6F8] dark:bg-slate-800/70 hover:bg-[#E6F4EC] dark:hover:bg-emerald-950/40 py-2.5 px-2 flex flex-col items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Phone className="w-5 h-5 text-[#087A45]" />
                        <span className="text-[11px] font-semibold text-[#0B2348] dark:text-white">
                          Audio
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onCall(profile, 'video');
                        }}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#F4F6F8] dark:bg-slate-800/70 hover:bg-[#E6F4EC] dark:hover:bg-emerald-950/40 py-2.5 px-2 flex flex-col items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Video className="w-5 h-5 text-[#087A45]" />
                        <span className="text-[11px] font-semibold text-[#0B2348] dark:text-white">
                          Video
                        </span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* About & Details */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              <div className="p-4 flex items-start gap-3">
                <Info className="w-4 h-4 text-[#087A45] mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-400">About</p>
                  <p className="text-sm text-[#0B2348] dark:text-slate-100 mt-0.5 break-words">
                    {profile.about || 'Computer Science Department ND 2 Student'}
                  </p>
                </div>
              </div>

              {profile.phone_number && (
                <a
                  href={`tel:${profile.phone_number}`}
                  className="p-4 flex items-start gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <Phone className="w-4 h-4 text-[#087A45] mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-slate-400">Phone / WhatsApp</p>
                    <p className="text-sm font-mono font-semibold text-[#0B2348] dark:text-slate-100 mt-0.5">
                      {profile.phone_number}
                    </p>
                  </div>
                </a>
              )}

              <div className="p-4 flex items-start gap-3">
                <Hash className="w-4 h-4 text-[#087A45] mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-400">Department &amp; Level</p>
                  <p className="text-sm text-[#0B2348] dark:text-slate-100 mt-0.5">
                    {profile.department} · {profile.programme_level || 'ND 2'}
                  </p>
                </div>
              </div>
            </div>

            {feedback && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-3.5 py-2.5 text-xs text-[#087A45] dark:text-emerald-300">
                {feedback}
              </div>
            )}

            {/* Block & Report */}
            {!isSelf && (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleBlock()}
                  className="w-full px-4 py-3.5 flex items-center gap-3 text-left text-sm font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-60"
                >
                  {isBlocked ? <UserCheck className="w-4 h-4" /> : <UserX className="w-4 h-4" />}
                  <span>{isBlocked ? `Unblock ${profile.full_name}` : `Block ${profile.full_name}`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReportOpen((v) => !v)}
                  className="w-full px-4 py-3.5 flex items-center gap-3 text-left text-sm font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                >
                  <ShieldAlert className="w-4 h-4" />
                  <span>Report {profile.full_name}</span>
                </button>
              </div>
            )}

            {reportOpen && (
              <form
                onSubmit={handleSubmitReport}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5"
              >
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Reason for reporting
                </label>
                <textarea
                  rows={2}
                  required
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-2.5 text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setReportOpen(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-slate-500 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    Submit Report
                  </button>
                </div>
              </form>
            )}
          </div>
        </motion.div>

        {/* Fullscreen Profile Photo Viewer */}
        {photoZoomOpen && profile.avatar_url && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              setPhotoZoomOpen(false);
            }}
            className="fixed inset-0 z-[60] bg-black/95 flex flex-col items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setPhotoZoomOpen(false)}
              className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white cursor-pointer"
              aria-label="Close photo"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={profile.avatar_url}
              alt={profile.full_name}
              className="max-h-[82vh] max-w-full rounded-2xl object-contain"
            />
            <p className="mt-3 text-sm font-semibold text-white">{profile.full_name}</p>
          </div>
        )}
      </motion.div>
      )}
    </AnimatePresence>
  );
};
