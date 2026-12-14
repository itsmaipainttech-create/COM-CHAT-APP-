import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  GraduationCap,
  Hash,
  MessageSquare,
  Phone,
  Search,
  Send,
  UserCheck,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  ND2_STUDENTS_ROSTER,
  formatDisplayAdmission,
} from '../data/nd2StudentsRoster';
import { getDepartmentSelection, sendPendingStudentMessage, supabase } from '../lib/supabase';
import type { AppRole, Profile, StudentRosterRow } from '../types/database';
import { Avatar } from './Avatar';

interface DirectoryPanelProps {
  currentUser: Profile;
  globalRole?: AppRole;
  allProfiles: Profile[];
  activeStatusUserIds?: Set<string>;
  onMessageStudent: (target: Profile) => void;
  onStartCall: (target: Profile, callType: 'voice' | 'video', conversationId: string | null) => void;
  onViewProfile: (target: Profile) => void;
}

type DirectoryFilter = 'all' | 'registered' | 'pending_signup';

const ROSTER_CACHE_KEY = 'zacast_cache_roster_v1';

interface UnifiedStudentRow {
  key: string;
  serialNumber: number | null;
  fullName: string;
  admissionNumber: string;
  avatarUrl: string | null;
  registeredProfile: Profile | null;
}

export const DirectoryPanel: React.FC<DirectoryPanelProps> = ({
  currentUser,
  globalRole = 'user',
  allProfiles,
  activeStatusUserIds,
  onMessageStudent,
  onStartCall,
  onViewProfile,
}) => {
  const [filter, setFilter] = useState<DirectoryFilter>('all');
  const [search, setSearch] = useState('');
  const [pendingTarget, setPendingTarget] = useState<{ name: string; admissionNumber: string } | null>(null);
  const [pendingBody, setPendingBody] = useState('');
  const [pendingSending, setPendingSending] = useState(false);
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);

  const canSwitchLevel =
    globalRole === 'super_admin' ||
    Boolean(currentUser.is_lecturer && (currentUser.programme_level || '').toLowerCase().includes('all'));

  const [adminLevelView, setAdminLevelView] = useState<'ND 1' | 'ND 2'>(() => {
    const saved = getDepartmentSelection()?.programmeLevel;
    if (saved === 'ND 1' || saved === 'ND 2') return saved;
    return currentUser.programme_level === 'ND 1' ? 'ND 1' : 'ND 2';
  });

  const activeLevel = canSwitchLevel ? adminLevelView : currentUser.programme_level || 'ND 2';

  const includeCsNd2Roster = useMemo(() => {
    const isCsDept = !currentUser.department || currentUser.department === 'Computer Science';
    return isCsDept && activeLevel === 'ND 2';
  }, [activeLevel, currentUser.department]);

  const [rosterOverrides, setRosterOverrides] = useState<Map<number, StudentRosterRow>>(() => {
    try {
      const raw = localStorage.getItem(ROSTER_CACHE_KEY);
      if (!raw) return new Map();
      const rows = JSON.parse(raw) as StudentRosterRow[];
      const map = new Map<number, StudentRosterRow>();
      for (const r of rows) map.set(r.serial_number, r);
      return map;
    } catch {
      return new Map();
    }
  });

  useEffect(() => {
    let active = true;
    const loadRoster = async () => {
      try {
        const { data, error } = await supabase
          .from('student_roster')
          .select('*')
          .order('serial_number', { ascending: true });
        if (!active || error || !data) return;
        const map = new Map<number, StudentRosterRow>();
        for (const row of data as StudentRosterRow[]) {
          map.set(row.serial_number, row);
        }
        setRosterOverrides(map);
        try {
          localStorage.setItem(ROSTER_CACHE_KEY, JSON.stringify(data));
        } catch {
          // Ignore quota issues
        }
      } catch {
        // Fallback to built-in 215 roster or cached data
      }
    };
    void loadRoster();
    return () => {
      active = false;
    };
  }, []);

  const scopedDirectoryProfiles = useMemo(() => {
    const myDeptName = (currentUser.department || 'Computer Science').toLowerCase();
    return allProfiles.filter((p) => {
      if (globalRole !== 'super_admin') {
        const sameDept =
          currentUser.department_id && p.department_id
            ? p.department_id === currentUser.department_id
            : (p.department || 'Computer Science').toLowerCase() === myDeptName;
        if (!sameDept) return false;
      }
      const pLevel = p.programme_level || 'ND 2';
      if (p.is_lecturer && pLevel.toLowerCase().includes('all')) return true;
      return pLevel === activeLevel;
    });
  }, [activeLevel, allProfiles, currentUser.department, currentUser.department_id, globalRole]);

  const { rows, registeredCount } = useMemo(() => {
    const profileByNormAdm = new Map<string, Profile>();
    const profileBySerial = new Map<number, Profile>();
    for (const p of scopedDirectoryProfiles) {
      if (p.serial_number) profileBySerial.set(p.serial_number, p);
      const norm = p.admission_number?.trim().replace(/\s+/g, '').toLowerCase();
      if (norm && !norm.startsWith('temp-') && !norm.startsWith('noadm-')) {
        profileByNormAdm.set(norm, p);
      }
    }

    const usedProfileIds = new Set<string>();
    const unified: UnifiedStudentRow[] = includeCsNd2Roster
      ? ND2_STUDENTS_ROSTER.map((student) => {
          const dbRow = rosterOverrides.get(student.serialNumber);
          const adm = dbRow?.admission_number || student.admissionNumber;
          const norm = adm.trim().replace(/\s+/g, '').toLowerCase();
          const matchedProfile =
            profileBySerial.get(student.serialNumber) || profileByNormAdm.get(norm) || null;
          if (matchedProfile) usedProfileIds.add(matchedProfile.id);

          return {
            key: `roster-${student.serialNumber}`,
            serialNumber: student.serialNumber,
            fullName: matchedProfile?.full_name || dbRow?.full_name || student.fullName,
            admissionNumber: matchedProfile
              ? formatDisplayAdmission(matchedProfile.admission_number)
              : adm,
            avatarUrl: matchedProfile?.avatar_url || dbRow?.avatar_url || null,
            registeredProfile: matchedProfile,
          };
        })
      : [];

    // Include registered users strictly matching active department & level
    for (const p of scopedDirectoryProfiles) {
      if (!usedProfileIds.has(p.id)) {
        unified.push({
          key: `profile-${p.id}`,
          serialNumber: p.serial_number ?? null,
          fullName: p.full_name,
          admissionNumber: formatDisplayAdmission(p.admission_number),
          avatarUrl: p.avatar_url,
          registeredProfile: p,
        });
      }
    }

    return {
      rows: unified,
      registeredCount: scopedDirectoryProfiles.length,
    };
  }, [includeCsNd2Roster, rosterOverrides, scopedDirectoryProfiles]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === 'registered' && !row.registeredProfile) return false;
      if (filter === 'pending_signup' && row.registeredProfile) return false;
      if (!q) return true;
      const serialStr = row.serialNumber !== null ? String(row.serialNumber) : '';
      return (
        row.fullName.toLowerCase().includes(q) ||
        row.admissionNumber.toLowerCase().includes(q) ||
        serialStr === q ||
        `#${serialStr}`.includes(q)
      );
    });
  }, [filter, rows, search]);

  const handleQueueOfflineMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingTarget || !pendingTarget.name.trim() || !pendingBody.trim()) return;
    setPendingSending(true);
    setPendingNotice(null);
    try {
      const res = await sendPendingStudentMessage({
        departmentId: currentUser.department_id,
        programmeLevel: currentUser.programme_level || 'ND 2',
        targetName: pendingTarget.name.trim(),
        targetAdmissionNumber: pendingTarget.admissionNumber.trim() || undefined,
        body: pendingBody.trim(),
      });
      if (!res.ok) {
        setPendingNotice(res.error || 'Could not queue message.');
      } else {
        setPendingNotice(
          res.delivered_directly
            ? `Message delivered directly to ${pendingTarget.name}!`
            : `Message saved for ${pendingTarget.name}. They will see it the moment they create their account!`
        );
        setPendingTarget(null);
        setPendingBody('');
      }
    } finally {
      setPendingSending(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F8F5] dark:bg-[#0B141A] p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-extrabold text-[#007A33] dark:text-[#E9EDEF] flex items-center gap-2">
              <GraduationCap className="w-5 h-5 text-[#087A45] dark:text-[#00A884]" />
              {currentUser.department || 'Computer Science'} · {activeLevel} Directory
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#8696A0] mt-0.5">
              {includeCsNd2Roster
                ? 'All 215 official ND 2 Computer Science students, lecturers & active accounts'
                : `Registered students & lecturers in ${currentUser.department || 'Department'} (${activeLevel})`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canSwitchLevel && (
              <div className="inline-flex rounded-xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-1">
                {(['ND 1', 'ND 2'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setAdminLevelView(lvl)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      adminLevelView === lvl
                        ? 'bg-[#00843D] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setPendingTarget({ name: search.trim(), admissionNumber: '' });
                setPendingBody('');
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#00843D] hover:bg-[#006B31] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <UserPlus className="w-4 h-4 text-[#FACC15]" />
              <span>Message Unregistered Student</span>
            </button>
          </div>
        </div>

        {pendingNotice && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-4 py-2.5 text-xs text-[#007A33] dark:text-emerald-300 flex items-center justify-between gap-2">
            <span>{pendingNotice}</span>
            <button type="button" onClick={() => setPendingNotice(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Summary Cards */}
        <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
          <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-3.5">
            <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">
              {includeCsNd2Roster ? 'Official ND 2 List' : 'Total Listed'}
            </p>
            <p className="text-xl font-extrabold text-[#007A33] dark:text-[#E9EDEF] mt-0.5 tabular-nums">
              {rows.length}
            </p>
          </div>
          <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-3.5">
            <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">Joined App</p>
            <p className="text-xl font-extrabold text-[#087A45] dark:text-[#00A884] mt-0.5 tabular-nums">
              {registeredCount}
            </p>
          </div>
          <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-3.5">
            <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">Showing</p>
            <p className="text-xl font-extrabold text-[#007A33] dark:text-[#E9EDEF] mt-0.5 tabular-nums">
              {filteredRows.length}
            </p>
          </div>
        </div>

        {/* Search & Filter */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-3.5 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by S/N (1-215), full name, or admission no. (e.g. 36201)..."
              className="w-full min-h-[42px] pl-10 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-xs sm:text-sm text-slate-900 dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#087A45]"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: `All (${rows.length})`, icon: Users },
                { id: 'registered', label: `Active Users (${registeredCount})`, icon: UserCheck },
                {
                  id: 'pending_signup',
                  label: `Not Signed Up (${rows.filter((r) => !r.registeredProfile).length})`,
                  icon: Hash,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#087A45] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Directory Rows */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
          {filteredRows.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-xs text-slate-500 dark:text-[#8696A0]">
                No registered student matches &quot;{search}&quot;.
              </p>
              {search.trim().length >= 2 && (
                <button
                  type="button"
                  onClick={() => {
                    const q = search.trim();
                    const looksLikeAdm = /\d{4,}/.test(q);
                    setPendingTarget({
                      name: looksLikeAdm ? '' : q,
                      admissionNumber: looksLikeAdm ? q : '',
                    });
                    setPendingBody('');
                  }}
                  className="min-h-[38px] px-4 rounded-xl bg-[#00843D] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" /> Send Message to &quot;{search.trim()}&quot; (Wait Until Signup)
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-[#222D34]">
              {filteredRows.map((row) => {
                const prof = row.registeredProfile;
                const isMe = prof?.id === currentUser.id;
                const hasStatus = prof ? activeStatusUserIds?.has(prof.id) : false;

                return (
                  <div
                    key={row.key}
                    className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-[#202C33]/60 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (prof) onViewProfile(prof);
                      }}
                      disabled={!prof}
                      className={`flex items-center gap-3 min-w-0 flex-1 text-left ${
                        prof ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <div className="w-8 text-center shrink-0">
                        <span className="inline-flex items-center justify-center min-w-[28px] h-7 px-1.5 rounded-lg bg-slate-100 dark:bg-[#202C33] text-[11px] font-bold font-mono text-[#0B2348] dark:text-[#E9EDEF] tabular-nums">
                          {row.serialNumber !== null ? row.serialNumber : '—'}
                        </span>
                      </div>

                      <Avatar
                        src={row.avatarUrl}
                        name={row.fullName}
                        size="md"
                        isOnline={prof?.is_online}
                        showOnline={Boolean(prof)}
                        hasActiveStatus={hasStatus}
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] truncate">
                            {row.fullName}
                          </p>
                          {isMe && (
                            <span className="text-[10px] font-bold text-[#087A45] dark:text-[#00A884] shrink-0">(You)</span>
                          )}
                          {prof?.is_lecturer && (
                            <span className="px-1.5 py-0.5 rounded bg-[#00A884]/15 text-[#087A45] dark:text-[#00A884] text-[10px] font-bold shrink-0">
                              Lecturer
                            </span>
                          )}
                          {prof?.is_verified && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#087A45] dark:text-[#00A884] shrink-0" />
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-[#8696A0] mt-0.5">
                          <span className="font-mono font-semibold text-slate-700 dark:text-[#D1D7DB]">
                            {prof?.is_lecturer
                              ? prof.staff_code
                                ? `Code: ${prof.staff_code}`
                                : 'Academic Staff'
                              : `Adm: ${row.admissionNumber}`}
                          </span>
                          {prof ? (
                            <span className="text-[#087A45] dark:text-[#00A884] font-semibold">
                              · {prof.is_online ? 'Online' : 'Joined'}
                            </span>
                          ) : (
                            <span className="text-slate-400">· Not registered yet</span>
                          )}
                        </div>
                        {prof?.is_lecturer && prof.courses_taught && prof.courses_taught.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {prof.courses_taught.slice(0, 4).map((c) => (
                              <span
                                key={c}
                                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#202C33] text-[10px] font-mono text-slate-600 dark:text-[#E9EDEF]"
                              >
                                {c}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </button>

                    {prof && !isMe ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onMessageStudent(prof)}
                          className="p-2 rounded-xl bg-[#E6F4EC] text-[#087A45] hover:bg-[#d1ebd9] cursor-pointer"
                          aria-label={`Message ${row.fullName}`}
                          title="Message"
                        >
                          <MessageSquare className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartCall(prof, 'voice', null)}
                          className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#007A33] dark:text-white hover:bg-slate-200 cursor-pointer"
                          aria-label={`Voice call ${row.fullName}`}
                          title="Voice call"
                        >
                          <Phone className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartCall(prof, 'video', null)}
                          className="hidden sm:flex p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#007A33] dark:text-white hover:bg-slate-200 cursor-pointer"
                          aria-label={`Video call ${row.fullName}`}
                          title="Video call"
                        >
                          <Video className="w-4 h-4" />
                        </button>
                      </div>
                    ) : !prof ? (
                      <button
                        type="button"
                        onClick={() => {
                          setPendingTarget({
                            name: row.fullName,
                            admissionNumber: row.admissionNumber,
                          });
                          setPendingBody('');
                        }}
                        className="min-h-[34px] px-2.5 rounded-xl bg-[#E6F4EC] dark:bg-emerald-950/50 text-[#007A33] dark:text-emerald-300 text-[11px] font-bold hover:bg-[#d1ebd9] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" /> Message
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Message Unregistered Student Modal */}
      {pendingTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <form
            onSubmit={handleQueueOfflineMessage}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-extrabold text-[#007A33] dark:text-white">
                Message Student Before Registration
              </h3>
              <button type="button" onClick={() => setPendingTarget(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Your message is saved securely and delivered automatically the instant this student registers or adds their admission number.
            </p>
            <div>
              <label className="block text-[11px] font-bold mb-1">Student Full Name *</label>
              <input
                type="text"
                required
                value={pendingTarget.name}
                onChange={(e) => setPendingTarget((t) => (t ? { ...t, name: e.target.value } : t))}
                placeholder="Enter student name..."
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold mb-1">Admission Number (optional for ND 1)</label>
              <input
                type="text"
                value={pendingTarget.admissionNumber}
                onChange={(e) =>
                  setPendingTarget((t) => (t ? { ...t, admissionNumber: e.target.value } : t))
                }
                placeholder="e.g. 2407022001"
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold mb-1">Message *</label>
              <textarea
                required
                rows={3}
                value={pendingBody}
                onChange={(e) => setPendingBody(e.target.value)}
                placeholder="Type your message for the student..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={pendingSending}
              className="w-full min-h-[42px] rounded-xl bg-[#00843D] hover:bg-[#006B31] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-4 h-4" />
              {pendingSending ? 'Sending...' : 'Send Message'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
