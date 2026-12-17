import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Calculator,
  CalendarClock,
  CheckCircle2,
  Circle,
  Clock,
  IdCard,
  Plus,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { formatTimeShort } from '../lib/supabase';
import { formatMessagePreview } from '../lib/pollCodec';
import {
  WEEKDAYS,
  calculateGpaSummary,
  deleteDeadline,
  deleteTimetableEntry,
  formatDeadlineCountdown,
  getGradeOptions,
  getNextUpcomingLecture,
  loadDeadlines,
  loadGpaState,
  loadStarredMessages,
  loadTimetableEntries,
  saveDeadline,
  saveGpaState,
  saveTimetableEntry,
  toggleDeadlineDone,
  toggleStarMessage,
  type AcademicDeadline,
  type DeadlineKind,
  type GpaCourseEntry,
  type GpaScale,
  type StarredMessageItem,
  type TimetableEntry,
  type WeekdayName,
} from '../lib/plusFeatures';
import type { Profile } from '../types/database';

export type StudentToolTab = 'timetable' | 'deadlines' | 'cgpa' | 'saved';

interface StudentToolsModalProps {
  open: boolean;
  initialTab?: StudentToolTab;
  currentUser: Profile;
  onClose: () => void;
  onOpenStarredChat?: (conversationId: string) => void;
  onOpenStudentIdCard: () => void;
}

export const StudentToolsModal: React.FC<StudentToolsModalProps> = ({
  open,
  initialTab = 'timetable',
  currentUser,
  onClose,
  onOpenStarredChat,
  onOpenStudentIdCard,
}) => {
  const [activeTab, setActiveTab] = useState<StudentToolTab>(initialTab);

  // Timetable state
  const [timetable, setTimetable] = useState<TimetableEntry[]>(() => loadTimetableEntries(currentUser.id));
  const [ttDay, setTtDay] = useState<WeekdayName>('Mon');
  const [ttStart, setTtStart] = useState('08:00');
  const [ttEnd, setTtEnd] = useState('10:00');
  const [ttCode, setTtCode] = useState('');
  const [ttTitle, setTtTitle] = useState('');
  const [ttVenue, setTtVenue] = useState('');
  const [ttLecturer, setTtLecturer] = useState('');

  // Deadlines state
  const [deadlines, setDeadlines] = useState<AcademicDeadline[]>(() => loadDeadlines(currentUser.id));
  const [dlCourse, setDlCourse] = useState('');
  const [dlTitle, setDlTitle] = useState('');
  const [dlKind, setDlKind] = useState<DeadlineKind>('assignment');
  const [dlDue, setDlDue] = useState(() => {
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
    return tomorrow.toISOString().slice(0, 10);
  });

  // CGPA state
  const [gpaScale, setGpaScale] = useState<GpaScale>(() => loadGpaState(currentUser.id).scale);
  const [gpaCourses, setGpaCourses] = useState<GpaCourseEntry[]>(() => loadGpaState(currentUser.id).courses);
  const [gpaCode, setGpaCode] = useState('');
  const [gpaUnits, setGpaUnits] = useState('3');
  const [gpaGrade, setGpaGrade] = useState('A');
  const [gpaError, setGpaError] = useState<string | null>(null);

  // Starred messages state
  const [starred, setStarred] = useState<StarredMessageItem[]>(() => loadStarredMessages(currentUser.id));

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setTimetable(loadTimetableEntries(currentUser.id));
      setDeadlines(loadDeadlines(currentUser.id));
      const gpa = loadGpaState(currentUser.id);
      setGpaScale(gpa.scale);
      setGpaCourses(gpa.courses);
      setStarred(loadStarredMessages(currentUser.id));
    }
  }, [open, initialTab, currentUser.id]);

  const nextLecture = useMemo(() => getNextUpcomingLecture(timetable), [timetable]);
  const gpaSummary = useMemo(() => calculateGpaSummary(gpaCourses, gpaScale), [gpaCourses, gpaScale]);
  const gradeOptions = useMemo(() => getGradeOptions(gpaScale), [gpaScale]);

  const handleAddTimetable = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ttCode.trim()) return;
    const updated = saveTimetableEntry(currentUser.id, {
      day: ttDay,
      startTime: ttStart,
      endTime: ttEnd,
      courseCode: ttCode.trim().toUpperCase(),
      courseTitle: ttTitle.trim() || ttCode.trim().toUpperCase(),
      venue: ttVenue.trim() || 'TBA',
      lecturer: ttLecturer.trim() || 'TBA',
    });
    setTimetable(updated);
    setTtCode('');
    setTtTitle('');
    setTtVenue('');
    setTtLecturer('');
  };

  const handleAddDeadline = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dlTitle.trim() || !dlDue) return;
    const updated = saveDeadline(currentUser.id, {
      courseCode: dlCourse.trim().toUpperCase() || 'GENERAL',
      title: dlTitle.trim(),
      kind: dlKind,
      dueDate: dlDue,
    });
    setDeadlines(updated);
    setDlCourse('');
    setDlTitle('');
  };

  const handleAddGpaCourse = (e: React.FormEvent) => {
    e.preventDefault();
    setGpaError(null);
    const trimmedCode = gpaCode.trim().toUpperCase();
    if (!trimmedCode) {
      setGpaError('Enter a course code (e.g. COM 211).');
      return;
    }
    const parsedUnits = Number(gpaUnits);
    if (!Number.isInteger(parsedUnits) || parsedUnits < 1 || parsedUnits > 12) {
      setGpaError('Credit units must be a whole number between 1 and 12 (e.g. 2 or 3).');
      return;
    }
    const nextCourses: GpaCourseEntry[] = [
      ...gpaCourses,
      {
        id: crypto.randomUUID(),
        code: trimmedCode,
        title: trimmedCode,
        units: parsedUnits,
        grade: gpaGrade,
      },
    ];
    setGpaCourses(nextCourses);
    saveGpaState(currentUser.id, { scale: gpaScale, courses: nextCourses });
    setGpaCode('');
  };

  const handleRemoveGpaCourse = (id: string) => {
    const nextCourses = gpaCourses.filter((c) => c.id !== id);
    setGpaCourses(nextCourses);
    saveGpaState(currentUser.id, { scale: gpaScale, courses: nextCourses });
  };

  const handleScaleChange = (nextScale: GpaScale) => {
    setGpaScale(nextScale);
    setGpaGrade('A');
    saveGpaState(currentUser.id, { scale: nextScale, courses: gpaCourses });
  };

  const tabs: Array<{ id: StudentToolTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'timetable', label: 'Timetable', icon: CalendarClock },
    { id: 'deadlines', label: 'Deadlines', icon: Clock },
    { id: 'cgpa', label: 'CGPA', icon: Calculator },
    { id: 'saved', label: 'Saved', icon: Bookmark },
  ];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-xs"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-3xl bg-[#F4F8F5] dark:bg-[#0B141A] border border-slate-200 dark:border-[#222D34] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
          >
            {/* Header */}
            <div className="bg-[#007A33] dark:bg-[#202C33] text-white px-4 py-3.5 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-extrabold truncate">ZACAST Student Hub</h2>
                <p className="text-[11px] text-emerald-100/90 truncate">
                  Timetable · Deadlines · CGPA · Saved Messages &amp; Digital ID
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Student Hub"
                className="p-2 rounded-full hover:bg-white/15 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Segmented Tab Switcher (clean non-truncating scrollable bar) */}
            <div className="px-3 py-2.5 bg-white dark:bg-[#111B21] border-b border-slate-200 dark:border-[#222D34] shrink-0">
              <div className="flex sm:grid sm:grid-cols-4 gap-1 p-1 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] overflow-x-auto">
                {tabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`min-h-[40px] px-3 sm:px-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-[#111B21] text-[#007A33] dark:text-[#00A884] shadow-2xs'
                          : 'text-slate-600 dark:text-[#8696A0]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto scroll-smooth-touch p-4 space-y-4">
              {activeTab === 'timetable' && (
                <>
                  {nextLecture && (
                    <div className="rounded-2xl bg-gradient-to-r from-[#007A33] to-[#087A45] text-white p-4 shadow-sm space-y-1">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-100">
                        Next Lecture · {nextLecture.statusLabel}
                      </p>
                      <p className="text-base font-extrabold">
                        {nextLecture.entry.courseCode} — {nextLecture.entry.courseTitle}
                      </p>
                      <p className="text-xs text-emerald-50">
                        {nextLecture.entry.day} · {nextLecture.entry.startTime}–{nextLecture.entry.endTime} · Venue: {nextLecture.entry.venue}
                      </p>
                    </div>
                  )}

                  <form
                    onSubmit={handleAddTimetable}
                    className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 space-y-3"
                  >
                    <h3 className="text-xs font-bold text-[#0B2348] dark:text-[#E9EDEF]">Add Class to Timetable</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <select
                        value={ttDay}
                        onChange={(e) => setTtDay(e.target.value as WeekdayName)}
                        aria-label="Class day"
                        className="min-h-[42px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs font-semibold"
                      >
                        {WEEKDAYS.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                      <input
                        type="time"
                        value={ttStart}
                        onChange={(e) => setTtStart(e.target.value)}
                        aria-label="Start time"
                        className="min-h-[42px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs"
                      />
                      <input
                        type="time"
                        value={ttEnd}
                        onChange={(e) => setTtEnd(e.target.value)}
                        aria-label="End time"
                        className="min-h-[42px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs"
                      />
                      <input
                        type="text"
                        required
                        value={ttCode}
                        onChange={(e) => setTtCode(e.target.value)}
                        placeholder="Course e.g. COM 221 *"
                        className="min-h-[42px] px-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs uppercase"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={ttTitle}
                        onChange={(e) => setTtTitle(e.target.value)}
                        placeholder="Course title (optional)"
                        className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs"
                      />
                      <input
                        type="text"
                        value={ttVenue}
                        onChange={(e) => setTtVenue(e.target.value)}
                        placeholder="Venue (e.g. Lab 2)"
                        className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs"
                      />
                      <input
                        type="text"
                        value={ttLecturer}
                        onChange={(e) => setTtLecturer(e.target.value)}
                        placeholder="Lecturer name"
                        className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full min-h-[42px] rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" /> Save Class
                    </button>
                  </form>

                  <div className="space-y-2">
                    {timetable.length === 0 ? (
                      <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-6 text-center text-xs text-slate-500">
                        Add your weekly lectures once — your app will always show your next class &amp; countdown offline.
                      </div>
                    ) : (
                      timetable.map((entry) => (
                        <div
                          key={entry.id}
                          className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] px-4 py-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-extrabold text-[#007A33] dark:text-[#00A884]">
                              {entry.day} · {entry.startTime}–{entry.endTime}
                            </p>
                            <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] truncate">
                              {entry.courseCode} — {entry.courseTitle}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-[#8696A0] truncate">
                              Venue: {entry.venue} · {entry.lecturer}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setTimetable(deleteTimetableEntry(currentUser.id, entry.id))}
                            aria-label={`Remove ${entry.courseCode}`}
                            className="p-2.5 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}

              {activeTab === 'deadlines' && (
                <>
                  <form
                    onSubmit={handleAddDeadline}
                    className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 space-y-3"
                  >
                    <h3 className="text-xs font-bold text-[#0B2348] dark:text-[#E9EDEF]">
                      Track Assignment, Test or Exam
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={dlCourse}
                        onChange={(e) => setDlCourse(e.target.value)}
                        placeholder="Course e.g. COM 224"
                        className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs uppercase"
                      />
                      <select
                        value={dlKind}
                        onChange={(e) => setDlKind(e.target.value as DeadlineKind)}
                        aria-label="Deadline type"
                        className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs font-semibold"
                      >
                        <option value="assignment">Assignment</option>
                        <option value="test">Test / Practical</option>
                        <option value="exam">Exam</option>
                      </select>
                      <input
                        type="date"
                        required
                        value={dlDue}
                        onChange={(e) => setDlDue(e.target.value)}
                        aria-label="Due date"
                        className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs"
                      />
                    </div>
                    <input
                      type="text"
                      required
                      value={dlTitle}
                      onChange={(e) => setDlTitle(e.target.value)}
                      placeholder="What is due? e.g. Submit Fortran Lab Report *"
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs"
                    />
                    <button
                      type="submit"
                      className="w-full min-h-[42px] rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" /> Add Deadline
                    </button>
                  </form>

                  <div className="space-y-2">
                    {deadlines.length === 0 ? (
                      <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-6 text-center text-xs text-slate-500">
                        No pending deadlines. Add upcoming assignments, tests, or exams to stay ahead.
                      </div>
                    ) : (
                      deadlines.map((item) => {
                        const countdown = formatDeadlineCountdown(item.dueDate, item.completed);
                        return (
                          <div
                            key={item.id}
                            className={`rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] px-3.5 py-3 flex items-center gap-3 ${
                              item.completed ? 'opacity-65' : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setDeadlines(toggleDeadlineDone(currentUser.id, item.id))}
                              aria-label={item.completed ? 'Mark incomplete' : 'Mark complete'}
                              className="p-1.5 text-[#087A45] dark:text-[#00A884] cursor-pointer shrink-0"
                            >
                              {item.completed ? (
                                <CheckCircle2 className="w-5 h-5" />
                              ) : (
                                <Circle className="w-5 h-5 text-slate-400" />
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-sm font-bold truncate ${
                                  item.completed
                                    ? 'line-through text-slate-400'
                                    : 'text-[#0B2348] dark:text-[#E9EDEF]'
                                }`}
                              >
                                {item.title}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">
                                {item.courseCode} · {item.kind.toUpperCase()} ·{' '}
                                <span
                                  className={
                                    countdown.urgent
                                      ? 'font-bold text-red-600 dark:text-red-400'
                                      : 'font-semibold text-[#087A45] dark:text-[#00A884]'
                                  }
                                >
                                  {countdown.label}
                                </span>
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setDeadlines(deleteDeadline(currentUser.id, item.id))}
                              aria-label="Delete deadline"
                              className="p-2 rounded-xl text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}

              {activeTab === 'cgpa' && (
                <>
                  {/* Result Banner */}
                  <div className="rounded-2xl bg-gradient-to-r from-[#0B2348] to-[#087A45] text-white p-4 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-200">
                        Calculated GPA ({gpaScale} Scale)
                      </p>
                      <p className="text-3xl font-black tabular-nums mt-0.5">
                        {gpaSummary.gpa.toFixed(2)}
                      </p>
                      <p className="text-xs text-emerald-100 mt-0.5">
                        {gpaSummary.classification} · {gpaSummary.totalUnits} total units
                      </p>
                    </div>
                    <div className="flex flex-col gap-1 shrink-0">
                      {(['4.0', '5.0'] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => handleScaleChange(s)}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                            gpaScale === s
                              ? 'bg-white text-[#0B2348]'
                              : 'bg-white/15 text-white hover:bg-white/25'
                          }`}
                        >
                          {s} {s === '4.0' ? 'NBTE' : 'Scale'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <form
                    onSubmit={handleAddGpaCourse}
                    className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-[#0B2348] dark:text-[#E9EDEF]">Add Course Result</h3>
                      {gpaCourses.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setGpaCourses([]);
                            saveGpaState(currentUser.id, { scale: gpaScale, courses: [] });
                          }}
                          className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                        >
                          Reset All
                        </button>
                      )}
                    </div>
                    {gpaError && (
                      <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3 py-2 text-[11px] text-red-700 dark:text-red-300">
                        {gpaError}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#8696A0] mb-1">
                          Course Code *
                        </label>
                        <input
                          type="text"
                          required
                          value={gpaCode}
                          onChange={(e) => setGpaCode(e.target.value)}
                          placeholder="e.g. COM 211"
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs uppercase"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#8696A0] mb-1">
                          Credit Units (1–12) *
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={12}
                          step={1}
                          required
                          value={gpaUnits}
                          onChange={(e) => setGpaUnits(e.target.value)}
                          placeholder="e.g. 3"
                          aria-label="Credit units"
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#8696A0] mb-1">
                          Grade
                        </label>
                        <select
                          value={gpaGrade}
                          onChange={(e) => setGpaGrade(e.target.value)}
                          aria-label="Course grade"
                          className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs font-bold"
                        >
                          {gradeOptions.map((g) => (
                            <option key={g} value={g}>
                              Grade {g}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="w-full min-h-[42px] rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" /> Add Course to GPA
                    </button>
                  </form>

                  <div className="space-y-2">
                    {gpaCourses.length === 0 ? (
                      <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-6 text-center text-xs text-slate-500">
                        Add your courses, credit units, and expected or actual grades to calculate your GPA offline.
                      </div>
                    ) : (
                      gpaCourses.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] px-4 py-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] truncate">
                              {c.code}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-[#8696A0]">
                              {c.units} credit {c.units === 1 ? 'unit' : 'units'} · Grade <strong className="text-[#087A45] dark:text-[#00A884]">{c.grade}</strong>
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveGpaCourse(c.id)}
                            aria-label={`Delete ${c.code}`}
                            className="p-2 rounded-xl text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}

              {activeTab === 'saved' && (
                <>
                  {/* Quick Digital Student ID Launcher */}
                  <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#E6F4EC] dark:bg-[#005C4B] text-[#087A45] dark:text-[#00A884] flex items-center justify-center shrink-0">
                        <IdCard className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">
                          Digital Student ID &amp; QR
                        </p>
                        <p className="text-xs text-slate-500 dark:text-[#8696A0] truncate">
                          Instant ZACAST verification card &amp; offline QR code
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenStudentIdCard();
                      }}
                      className="min-h-[40px] px-3.5 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-bold whitespace-nowrap cursor-pointer shrink-0"
                    >
                      Open Card
                    </button>
                  </div>

                  {/* Starred Messages Vault */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <h3 className="text-xs font-bold text-slate-600 dark:text-[#8696A0] flex items-center gap-1.5">
                        <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                        Bookmarked Messages ({starred.length})
                      </h3>
                    </div>

                    {starred.length === 0 ? (
                      <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-6 text-center text-xs text-slate-500">
                        Long-press any message in a chat and tap the Star icon to save important notes, exam dates, or formulas here.
                      </div>
                    ) : (
                      starred.map((m) => (
                        <div
                          key={m.id}
                          className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-3.5 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-[#8696A0]">
                            <span className="font-bold text-[#087A45] dark:text-[#00A884] truncate">
                              {m.senderName} · {m.chatTitle}
                            </span>
                            <span className="shrink-0 tabular-nums">{formatTimeShort(m.createdAt)}</span>
                          </div>
                          <p className="text-xs text-slate-800 dark:text-[#E9EDEF] break-words line-clamp-4">
                            {formatMessagePreview(m.body)}
                          </p>
                          <div className="flex items-center justify-between pt-1">
                            {onOpenStarredChat ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenStarredChat(m.conversationId);
                                }}
                                className="text-xs font-bold text-[#087A45] dark:text-[#00A884] hover:underline cursor-pointer"
                              >
                                Open chat
                              </button>
                            ) : (
                              <span />
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                const res = toggleStarMessage(currentUser.id, m);
                                setStarred(res.items);
                              }}
                              className="text-xs font-semibold text-slate-500 hover:text-red-600 cursor-pointer"
                            >
                              Unstar
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
