import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  CircleDot,
  FileText,
  GraduationCap,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { ND2_STUDENTS_ROSTER, formatDisplayAdmission } from '../data/nd2StudentsRoster';
import { supabase } from '../lib/supabase';
import { extractSupabaseErrorMessage } from '../lib/validation';
import type { MainTab, Profile } from '../types/database';
import { Avatar } from './Avatar';

interface LecturerHubPanelProps {
  currentUser: Profile;
  allProfiles: Profile[];
  onNavigateTab: (tab: MainTab) => void;
  onOpenAI: () => void;
  onMessageStudent: (student: Profile) => void;
  onViewProfile: (student: Profile) => void;
  onProfileUpdated: () => void;
}

const STANDARD_ND2_COURSES = [
  'COM 211 (Data Structures)',
  'COM 212 (Systems Programming)',
  'COM 213 (Unified Modeling Language)',
  'COM 214 (File Organization)',
  'COM 215 (Computer Packages II)',
  'COM 216 (Computer Troubleshooting)',
  'COM 221 (Basic Fortran)',
  'COM 222 (Seminar on Computer & Society)',
  'COM 223 (Basic Hardware Maintenance)',
  'COM 224 (Management Information System)',
  'COM 225 (Web Technology)',
  'COM 226 (Project)',
  'GNS 201 (Use of English II)',
  'EED 216 (Practice of Entrepreneurship)',
];

export const LecturerHubPanel: React.FC<LecturerHubPanelProps> = ({
  currentUser,
  allProfiles,
  onNavigateTab,
  onOpenAI,
  onMessageStudent,
  onViewProfile,
  onProfileUpdated,
}) => {
  const [courses, setCourses] = useState<string[]>(currentUser.courses_taught || []);
  const [customCourse, setCustomCourse] = useState('');
  const [savingCourses, setSavingCourses] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [studentQuery, setStudentQuery] = useState('');

  const persistCourses = async (nextCourses: string[]) => {
    setSavingCourses(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ courses_taught: nextCourses })
        .eq('id', currentUser.id);
      if (error) throw error;
      setCourses(nextCourses);
      setFeedback('Courses updated successfully.');
      onProfileUpdated();
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Unable to update courses. Run migration 004 first.'));
    } finally {
      setSavingCourses(false);
    }
  };

  const toggleCourse = (courseName: string) => {
    const exists = courses.includes(courseName);
    const next = exists ? courses.filter((c) => c !== courseName) : [...courses, courseName];
    void persistCourses(next);
  };

  const handleAddCustomCourse = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customCourse.trim();
    if (cleaned.length < 2) return;
    if (courses.includes(cleaned)) {
      setCustomCourse('');
      return;
    }
    const next = [...courses, cleaned];
    setCustomCourse('');
    void persistCourses(next);
  };

  const registeredStudents = useMemo(
    () => allProfiles.filter((p) => p.id !== currentUser.id && !p.is_lecturer),
    [allProfiles, currentUser.id]
  );

  const matchingStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    const base = registeredStudents;
    if (!q) return base.slice(0, 10);
    return base
      .filter(
        (s) =>
          s.full_name.toLowerCase().includes(q) ||
          s.admission_number.toLowerCase().includes(q) ||
          (s.serial_number && String(s.serial_number) === q)
      )
      .slice(0, 15);
  }, [registeredStudents, studentQuery]);

  return (
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F6F8] dark:bg-[#0B141A] p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Lecturer Header Card */}
        <div className="rounded-2xl bg-[#0B2348] dark:bg-[#202C33] text-white p-5 sm:p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <Avatar src={currentUser.avatar_url} name={currentUser.full_name} size="lg" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg sm:text-xl font-bold truncate">{currentUser.full_name}</h2>
                  <span className="px-2 py-0.5 rounded-md bg-[#00A884]/25 text-[#25D366] text-[11px] font-bold inline-flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" /> Lecturer · Admin
                  </span>
                </div>
                <p className="text-xs text-slate-300 dark:text-[#8696A0] mt-1">
                  {currentUser.staff_code ? `Staff Code: ${currentUser.staff_code} · ` : ''}
                  Full Admin access to all groups, documents, 215 ND 2 students, and class statuses
                </p>
              </div>
            </div>
          </div>
        </div>

        {feedback && (
          <div className="rounded-xl bg-emerald-50 dark:bg-[#005C4B]/30 border border-emerald-200 dark:border-[#00A884]/40 px-4 py-2.5 text-xs text-[#087A45] dark:text-[#E9EDEF] flex items-center justify-between">
            <span>{feedback}</span>
            <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {/* Quick Teaching & Department Workspace */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => onNavigateTab('groups')}
            className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 text-left hover:border-[#087A45] dark:hover:border-[#00A884] transition-colors cursor-pointer"
          >
            <Users className="w-6 h-6 text-[#087A45] dark:text-[#00A884] mb-2" />
            <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">All Groups &amp; Create</p>
            <p className="text-[11px] text-slate-500 dark:text-[#8696A0] mt-0.5">
              Access public &amp; private groups or create course groups
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('documents')}
            className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 text-left hover:border-[#087A45] dark:hover:border-[#00A884] transition-colors cursor-pointer"
          >
            <FileText className="w-6 h-6 text-[#087A45] dark:text-[#00A884] mb-2" />
            <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">Upload Documents</p>
            <p className="text-[11px] text-slate-500 dark:text-[#8696A0] mt-0.5">
              Share handouts, assignments, PDFs &amp; past questions
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('status')}
            className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 text-left hover:border-[#087A45] dark:hover:border-[#00A884] transition-colors cursor-pointer"
          >
            <CircleDot className="w-6 h-6 text-[#087A45] dark:text-[#00A884] mb-2" />
            <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">Post Status Update</p>
            <p className="text-[11px] text-slate-500 dark:text-[#8696A0] mt-0.5">
              Share quick lecture announcements (24h stories)
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('admin')}
            className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 text-left hover:border-[#087A45] dark:hover:border-[#00A884] transition-colors cursor-pointer"
          >
            <ShieldCheck className="w-6 h-6 text-[#087A45] dark:text-[#00A884] mb-2" />
            <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">Edit Students &amp; Roster</p>
            <p className="text-[11px] text-slate-500 dark:text-[#8696A0] mt-0.5">
              Edit student profiles, photos &amp; {ND2_STUDENTS_ROSTER.length} ND 2 records
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('directory')}
            className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 text-left hover:border-[#087A45] dark:hover:border-[#00A884] transition-colors cursor-pointer"
          >
            <GraduationCap className="w-6 h-6 text-[#087A45] dark:text-[#00A884] mb-2" />
            <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">ND 2 Directory</p>
            <p className="text-[11px] text-slate-500 dark:text-[#8696A0] mt-0.5">
              Browse all {ND2_STUDENTS_ROSTER.length} ND 2 Computer Science students
            </p>
          </button>

          <button
            type="button"
            onClick={onOpenAI}
            className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 text-left hover:border-[#087A45] dark:hover:border-[#00A884] transition-colors cursor-pointer"
          >
            <Sparkles className="w-6 h-6 text-[#087A45] dark:text-[#00A884] mb-2" />
            <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">ZACAST AI Assistant</p>
            <p className="text-[11px] text-slate-500 dark:text-[#8696A0] mt-0.5">
              Draft lecture notes, translate Hausa/English, generate quizzes
            </p>
          </button>
        </div>

        {/* Courses Taught Selector */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" />
                Courses You Teach ({courses.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-[#8696A0] mt-0.5">
                Tap any ND 2 course to assign it to your profile, or add your own custom course code
              </p>
            </div>
            {savingCourses && (
              <span className="text-[11px] font-semibold text-[#087A45] dark:text-[#00A884]">Saving...</span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {Array.from(new Set([...STANDARD_ND2_COURSES, ...courses])).map((course) => {
              const active = courses.includes(course);
              return (
                <button
                  key={course}
                  type="button"
                  disabled={savingCourses}
                  onClick={() => toggleCourse(course)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#087A45] dark:bg-[#00A884] text-white border-transparent'
                      : 'bg-slate-50 dark:bg-[#202C33] text-slate-700 dark:text-[#D1D7DB] border-slate-200 dark:border-[#2A3942] hover:bg-slate-100'
                  }`}
                >
                  {active && <Check className="w-3.5 h-3.5" />}
                  <span>{course}</span>
                </button>
              );
            })}
          </div>

          <form onSubmit={handleAddCustomCourse} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={customCourse}
              onChange={(e) => setCustomCourse(e.target.value)}
              placeholder="Add custom course e.g. COM 121 (Programming in C)"
              className="flex-1 min-h-[40px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-xs sm:text-sm text-slate-900 dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]"
            />
            <button
              type="submit"
              disabled={savingCourses || customCourse.trim().length < 2}
              className="min-h-[40px] px-4 rounded-xl bg-[#0B2348] dark:bg-[#00A884] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add Course
            </button>
          </form>
        </div>

        {/* Quick Student Lookup */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
          <div className="p-4 border-b border-slate-100 dark:border-[#222D34] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">
                Registered Students ({registeredStudents.length})
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">
                Message a student directly or tap Edit Students &amp; Roster above to update details
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={studentQuery}
                onChange={(e) => setStudentQuery(e.target.value)}
                placeholder="Search student or adm no..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-xs text-slate-900 dark:text-[#E9EDEF]"
              />
            </div>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-[#222D34] max-h-80 overflow-y-auto">
            {matchingStudents.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-[#8696A0]">
                No registered students found matching that query.
              </div>
            ) : (
              matchingStudents.map((st) => (
                <div key={st.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onViewProfile(st)}
                    className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                  >
                    <Avatar src={st.avatar_url} name={st.full_name} size="sm" isOnline={st.is_online} showOnline />
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] truncate">
                        {st.full_name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-[#8696A0] font-mono truncate">
                        {st.serial_number ? `#${st.serial_number} · ` : ''}
                        Adm: {formatDisplayAdmission(st.admission_number)}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onMessageStudent(st)}
                    className="px-3 py-1.5 rounded-xl bg-[#E6F4EC] dark:bg-[#005C4B]/40 text-[#087A45] dark:text-[#25D366] text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    Message
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
