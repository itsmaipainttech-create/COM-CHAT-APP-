import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  GraduationCap,
  Link2,
  Plus,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import {
  buildLecturerShareLink,
  formatFileSize,
  getHighestRole,
  getRoleDisplayLabel,
  supabase,
  superAdminDeleteUser,
} from '../lib/supabase';
import { compressImageForFastUpload } from '../lib/mediaSpeed';
import {
  extractSupabaseErrorMessage,
  validateApkReleaseForm,
  validateFullNameInput,
  validatePhoneInput,
} from '../lib/validation';
import { ND2_STUDENTS_ROSTER, formatDisplayAdmission } from '../data/nd2StudentsRoster';
import type {
  AccountStatus,
  AppReleaseRecord,
  AppRole,
  LecturerInvite,
  Profile,
  ReportRecord,
  StudentRosterRow,
} from '../types/database';
import { Avatar } from './Avatar';

interface AdminDashboardProps {
  currentUser: Profile;
  globalRole: AppRole;
  onRefreshProfiles: () => void;
}

interface UserWithRoles extends Profile {
  roles: AppRole[];
}

interface AuditLogRow {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string;
  created_at: string;
}

type AdminSubTab = 'users' | 'lecturers' | 'roster' | 'apk';

function generateRandomStaffCode(): string {
  const digits = Math.floor(1000 + Math.random() * 9000);
  return `ZAC-LEC-${digits}`;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  globalRole,
  onRefreshProfiles,
}) => {
  const [subTab, setSubTab] = useState<AdminSubTab>('users');
  const [users, setUsers] = useState<UserWithRoles[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [rosterRows, setRosterRows] = useState<StudentRosterRow[]>([]);
  const [apkReleases, setApkReleases] = useState<AppReleaseRecord[]>([]);
  const [lecturerInvites, setLecturerInvites] = useState<LecturerInvite[]>([]);
  const [requireApproval, setRequireApproval] = useState(false);
  const [search, setSearch] = useState('');
  const [rosterSearch, setRosterSearch] = useState('');
  const [stats, setStats] = useState({ totalUsers: 0, pending: 0, groups: 0, docs: 0, openReports: 0 });
  const [confirmAction, setConfirmAction] = useState<{ label: string; run: () => Promise<void> } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create Lecturer Invite state (Super Admin only)
  const [newLecName, setNewLecName] = useState('');
  const [newLecCode, setNewLecCode] = useState(() => generateRandomStaffCode());
  const [newLecEmail, setNewLecEmail] = useState('');
  const [newLecCourseInput, setNewLecCourseInput] = useState('');
  const [newLecCourses, setNewLecCourses] = useState<string[]>([]);
  const [creatingLecturer, setCreatingLecturer] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);

  // Edit registered user modal state
  const [editingUser, setEditingUser] = useState<UserWithRoles | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editAdmission, setEditAdmission] = useState('');
  const [editSerial, setEditSerial] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editLevel, setEditLevel] = useState('ND 2');
  const [editAbout, setEditAbout] = useState('');
  const [editStatus, setEditStatus] = useState<AccountStatus>('active');
  const [editVerified, setEditVerified] = useState(false);
  const [editAvatarUrl, setEditAvatarUrl] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const userAvatarInputRef = useRef<HTMLInputElement | null>(null);

  // Edit ND 2 roster modal state
  const [editingRoster, setEditingRoster] = useState<StudentRosterRow | null>(null);
  const [rosterFullName, setRosterFullName] = useState('');
  const [rosterAdm, setRosterAdm] = useState('');
  const [rosterAvatarUrl, setRosterAvatarUrl] = useState<string | null>(null);
  const [savingRoster, setSavingRoster] = useState(false);
  const rosterAvatarInputRef = useRef<HTMLInputElement | null>(null);

  // APK Release upload state
  const [apkVersion, setApkVersion] = useState('');
  const [apkNotes, setApkNotes] = useState('');
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [uploadingApk, setUploadingApk] = useState(false);

  const isSuperAdmin = globalRole === 'super_admin';

  const loadAdminData = useCallback(async () => {
    const [
      { data: profileRows },
      { data: roleRows },
      { count: activeGroupCount },
      { count: docCount },
      { data: reportRows },
      { data: settingRow },
      { data: logs },
      rosterRes,
      apkRes,
      lecturerRes,
    ] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('user_roles').select('*'),
      supabase.from('groups').select('id', { count: 'exact', head: true }).eq('is_active', true),
      supabase.from('documents').select('id', { count: 'exact', head: true }),
      supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(30),
      supabase.from('app_settings').select('*').eq('setting_key', 'registration').maybeSingle(),
      supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(20),
      supabase.from('student_roster').select('*').order('serial_number', { ascending: true }),
      supabase.from('app_releases').select('*').order('created_at', { ascending: false }),
      isSuperAdmin
        ? supabase.from('lecturer_invites').select('*').order('created_at', { ascending: false })
        : Promise.resolve({ data: null, error: null }),
    ]);

    const roleMap = new Map<string, AppRole[]>();
    for (const r of roleRows || []) {
      const list = roleMap.get(r.user_id) || [];
      list.push(r.role as AppRole);
      roleMap.set(r.user_id, list);
    }

    const combined: UserWithRoles[] = ((profileRows || []) as Profile[]).map((p) => ({
      ...p,
      roles: roleMap.get(p.id) || ['user'],
    }));

    setUsers(combined);
    setReports((reportRows || []) as ReportRecord[]);
    setAuditLogs((logs || []) as AuditLogRow[]);
    setRequireApproval(Boolean(settingRow?.setting_value?.require_admin_approval));

    if (!rosterRes.error && rosterRes.data) {
      setRosterRows(rosterRes.data as StudentRosterRow[]);
    }
    if (!apkRes.error && apkRes.data) {
      setApkReleases(apkRes.data as AppReleaseRecord[]);
    }
    if (!lecturerRes.error && lecturerRes.data) {
      setLecturerInvites(lecturerRes.data as LecturerInvite[]);
    }

    setStats({
      totalUsers: combined.length,
      pending: combined.filter((u) => u.account_status === 'pending').length,
      groups: activeGroupCount ?? 0,
      docs: docCount ?? 0,
      openReports: (reportRows || []).filter((r) => r.report_status === 'open').length,
    });
  }, [isSuperAdmin]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const setAccountStatus = async (userId: string, status: AccountStatus) => {
    setErrorMsg(null);
    const { error } = await supabase.from('profiles').update({ account_status: status }).eq('id', userId);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await supabase.from('audit_logs').insert({
      actor_id: currentUser.id,
      action: `account_status_${status}`,
      target_type: 'profile',
      target_id: userId,
    });
    setFeedback(`Updated user account status to ${status}.`);
    await loadAdminData();
    onRefreshProfiles();
  };

  const toggleAdminRole = async (target: UserWithRoles) => {
    if (!isSuperAdmin) return;
    setErrorMsg(null);
    const currentlyAdmin = target.roles.includes('admin');
    const { error } = currentlyAdmin
      ? await supabase.from('user_roles').delete().eq('user_id', target.id).eq('role', 'admin')
      : await supabase
          .from('user_roles')
          .upsert({ user_id: target.id, role: 'admin', granted_by: currentUser.id }, { onConflict: 'user_id,role' });
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await supabase.from('audit_logs').insert({
      actor_id: currentUser.id,
      action: currentlyAdmin ? 'revoke_admin' : 'grant_admin',
      target_type: 'user_role',
      target_id: target.id,
    });
    setFeedback(currentlyAdmin ? `Revoked Admin from ${target.full_name}.` : `Granted Admin to ${target.full_name}.`);
    await loadAdminData();
  };

  const handleDeleteUserAccount = async (target: UserWithRoles) => {
    if (!isSuperAdmin) return;
    setErrorMsg(null);
    const res = await superAdminDeleteUser(target.id);
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not delete user account.');
      return;
    }
    setFeedback(
      `Deleted ${res.deleted_name || target.full_name} permanently. That student can now create a fresh account anytime.`
    );
    await loadAdminData();
    onRefreshProfiles();
  };

  const handleAddLecturerCourse = () => {
    const cleaned = newLecCourseInput.trim();
    if (cleaned.length < 2) return;
    if (!newLecCourses.includes(cleaned)) {
      setNewLecCourses((prev) => [...prev, cleaned]);
    }
    setNewLecCourseInput('');
  };

  const handleCreateLecturerInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setErrorMsg(null);
    setFeedback(null);

    const nameErr = validateFullNameInput(newLecName);
    if (nameErr) {
      setErrorMsg(nameErr);
      return;
    }
    const cleanCode = newLecCode.trim().toUpperCase();
    if (cleanCode.length < 3) {
      setErrorMsg('Enter a Staff Code of at least 3 characters.');
      return;
    }

    const pendingCourse = newLecCourseInput.trim();
    const finalCourses =
      pendingCourse.length >= 2 && !newLecCourses.includes(pendingCourse)
        ? [...newLecCourses, pendingCourse]
        : newLecCourses;

    setCreatingLecturer(true);
    try {
      const { error } = await supabase.from('lecturer_invites').insert({
        full_name: newLecName.trim(),
        staff_code: cleanCode,
        email: newLecEmail.trim() || null,
        courses_taught: finalCourses,
        created_by: currentUser.id,
        is_active: true,
      });
      if (error) throw error;

      setFeedback(`Created Lecturer Code ${cleanCode} for ${newLecName.trim()}. Copy the login link below and share it!`);
      setNewLecName('');
      setNewLecCode(generateRandomStaffCode());
      setNewLecEmail('');
      setNewLecCourseInput('');
      setNewLecCourses([]);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(
        extractSupabaseErrorMessage(err, 'Failed to create lecturer code. Ensure migration 004 is applied.')
      );
    } finally {
      setCreatingLecturer(false);
    }
  };

  const handleDeleteLecturerInvite = async (inv: LecturerInvite) => {
    if (!isSuperAdmin) return;
    const { error } = await supabase.from('lecturer_invites').delete().eq('id', inv.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setFeedback(`Removed lecturer code ${inv.staff_code}.`);
    await loadAdminData();
  };

  const copyLecturerInviteMessage = async (inv: LecturerInvite) => {
    const link = buildLecturerShareLink(inv.full_name, inv.staff_code);
    const shareText = `ZACAST CS CONNECT — Lecturer Portal Access\nName: ${inv.full_name}\nStaff Code: ${inv.staff_code}\nLogin Link: ${link}`;
    await navigator.clipboard?.writeText(shareText);
    setCopiedInviteId(inv.id);
    setFeedback(`Copied login link & Staff Code for ${inv.full_name}!`);
    window.setTimeout(() => setCopiedInviteId(null), 2000);
  };

  const shareLecturerInvite = async (inv: LecturerInvite) => {
    const link = buildLecturerShareLink(inv.full_name, inv.staff_code);
    const shareText = `ZACAST CS CONNECT — Lecturer Portal Access\nName: ${inv.full_name}\nStaff Code: ${inv.staff_code}\nLogin Link: ${link}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'ZACAST CS CONNECT Lecturer Portal',
          text: shareText,
          url: link,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await copyLecturerInviteMessage(inv);
  };

  const toggleApprovalSetting = async () => {
    const next = !requireApproval;
    const { error } = await supabase.from('app_settings').upsert({
      setting_key: 'registration',
      setting_value: { require_admin_approval: next, allow_new_registrations: true },
      updated_by: currentUser.id,
    });
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await supabase.from('audit_logs').insert({
      actor_id: currentUser.id,
      action: next ? 'enabled_registration_approval' : 'disabled_registration_approval',
      target_type: 'app_settings',
      target_id: 'registration',
    });
    setRequireApproval(next);
  };

  const resolveReport = async (reportId: string, status: 'resolved' | 'dismissed') => {
    const { error } = await supabase
      .from('reports')
      .update({ report_status: status, reviewed_by: currentUser.id, reviewed_at: new Date().toISOString() })
      .eq('id', reportId);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadAdminData();
  };

  const openEditUserModal = (u: UserWithRoles) => {
    setErrorMsg(null);
    setEditingUser(u);
    setEditFullName(u.full_name);
    setEditAdmission(u.admission_number);
    setEditSerial(u.serial_number ? String(u.serial_number) : '');
    setEditPhone(u.phone_number || '');
    setEditLevel(u.programme_level || 'ND 2');
    setEditAbout(u.about || '');
    setEditStatus(u.account_status);
    setEditVerified(Boolean(u.is_verified));
    setEditAvatarUrl(u.avatar_url || null);
  };

  const handleUploadUserAvatar = async (file: File) => {
    if (!editingUser) return;
    setSavingEdit(true);
    setErrorMsg(null);
    try {
      const prepared = await compressImageForFastUpload(file);
      const ext = prepared.name.split('.').pop()?.toLowerCase() || 'jpg';
      const storagePath = `admin-edits/${editingUser.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('avatars')
        .upload(storagePath, prepared, { upsert: true, contentType: prepared.type || 'image/jpeg' });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(storagePath);
      setEditAvatarUrl(pub.publicUrl);
      setFeedback('Photo uploaded. Tap Save Profile Changes to apply.');
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Could not upload avatar. Run migration 003 for admin avatar permissions.'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setErrorMsg(null);

    const nameErr = validateFullNameInput(editFullName);
    if (nameErr) {
      setErrorMsg(nameErr);
      return;
    }
    if (editPhone.trim().length > 0) {
      const phoneErr = validatePhoneInput(editPhone);
      if (phoneErr) {
        setErrorMsg(phoneErr);
        return;
      }
    }
    if (editAdmission.trim().length < 2) {
      setErrorMsg('Enter an admission number or identifier.');
      return;
    }

    setSavingEdit(true);
    try {
      const parsedSerial = editSerial.trim() ? Number.parseInt(editSerial.trim(), 10) : null;
      const payload: Record<string, unknown> = {
        full_name: editFullName.trim(),
        admission_number: editAdmission.trim().toUpperCase(),
        phone_number: editPhone.trim(),
        programme_level: editLevel,
        about: editAbout.trim(),
        account_status: editStatus,
        is_verified: editVerified,
        avatar_url: editAvatarUrl,
        serial_number: Number.isNaN(parsedSerial) ? null : parsedSerial,
      };

      let { error } = await supabase.from('profiles').update(payload).eq('id', editingUser.id);
      if (error && error.message.toLowerCase().includes('serial_number')) {
        delete payload.serial_number;
        const retry = await supabase.from('profiles').update(payload).eq('id', editingUser.id);
        error = retry.error;
      }
      if (error) throw error;

      await supabase.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'admin_edited_user_profile',
        target_type: 'profile',
        target_id: editingUser.id,
      });

      setFeedback(`Saved profile updates for ${editFullName.trim()}.`);
      setEditingUser(null);
      await loadAdminData();
      onRefreshProfiles();
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Could not update user profile.'));
    } finally {
      setSavingEdit(false);
    }
  };

  // Unified 215 roster list for Admin editing
  const mergedRoster = useMemo(() => {
    const map = new Map<number, StudentRosterRow>();
    for (const row of rosterRows) {
      map.set(row.serial_number, row);
    }
    return ND2_STUDENTS_ROSTER.map((s) => {
      const db = map.get(s.serialNumber);
      return {
        serial_number: s.serialNumber,
        full_name: db?.full_name || s.fullName,
        admission_number: db?.admission_number || s.admissionNumber,
        avatar_url: db?.avatar_url || null,
      };
    });
  }, [rosterRows]);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return mergedRoster;
    return mergedRoster.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) ||
        r.admission_number.toLowerCase().includes(q) ||
        String(r.serial_number) === q
    );
  }, [mergedRoster, rosterSearch]);

  const handleUploadRosterAvatar = async (file: File) => {
    if (!editingRoster) return;
    setSavingRoster(true);
    setErrorMsg(null);
    try {
      const prepared = await compressImageForFastUpload(file);
      const ext = prepared.name.split('.').pop()?.toLowerCase() || 'jpg';
      const storagePath = `roster/${editingRoster.serial_number}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('avatars')
        .upload(storagePath, prepared, { upsert: true, contentType: prepared.type || 'image/jpeg' });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(storagePath);
      setRosterAvatarUrl(pub.publicUrl);
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Could not upload roster photo.'));
    } finally {
      setSavingRoster(false);
    }
  };

  const handleSaveRosterEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoster) return;
    setErrorMsg(null);
    const nameErr = validateFullNameInput(rosterFullName);
    if (nameErr) {
      setErrorMsg(nameErr);
      return;
    }
    if (!rosterAdm.trim()) {
      setErrorMsg('Enter the student admission number.');
      return;
    }

    setSavingRoster(true);
    try {
      const { error } = await supabase.from('student_roster').upsert({
        serial_number: editingRoster.serial_number,
        full_name: rosterFullName.trim().toUpperCase(),
        admission_number: rosterAdm.trim(),
        avatar_url: rosterAvatarUrl,
        updated_by: currentUser.id,
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      setFeedback(`Updated ND 2 Roster S/N #${editingRoster.serial_number} (${rosterFullName.trim()}).`);
      setEditingRoster(null);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(
        extractSupabaseErrorMessage(err, 'Could not save roster entry. Run migration 003 in Supabase SQL Editor first.')
      );
    } finally {
      setSavingRoster(false);
    }
  };

  const handleUploadApk = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const valErr = validateApkReleaseForm({ versionName: apkVersion, file: apkFile });
    if (valErr || !apkFile) {
      setErrorMsg(valErr || 'Choose an .apk file.');
      return;
    }

    setUploadingApk(true);
    try {
      const cleanName = apkFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `releases/${Date.now()}-${cleanName}`;
      const { error: upErr } = await supabase.storage
        .from('app-releases')
        .upload(storagePath, apkFile, {
          upsert: false,
          contentType: apkFile.type || 'application/vnd.android.package-archive',
        });
      if (upErr) throw upErr;

      const { error: dbErr } = await supabase.from('app_releases').insert({
        version_name: apkVersion.trim(),
        release_notes: apkNotes.trim(),
        storage_path: storagePath,
        file_name: apkFile.name,
        file_size_bytes: apkFile.size,
        uploaded_by: currentUser.id,
        is_active: true,
      });
      if (dbErr) throw dbErr;

      setApkVersion('');
      setApkNotes('');
      setApkFile(null);
      setFeedback('Android APK uploaded! Students can now download and share it from Profile & Docs.');
      await loadAdminData();
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'APK upload failed. Run migration 003 in Supabase SQL Editor first.'));
    } finally {
      setUploadingApk(false);
    }
  };

  const handleDeleteApk = async (rel: AppReleaseRecord) => {
    await supabase.storage.from('app-releases').remove([rel.storage_path]);
    await supabase.from('app_releases').delete().eq('id', rel.id);
    setFeedback(`Removed APK v${rel.version_name}.`);
    await loadAdminData();
  };

  const filteredUsers = users.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return u.full_name.toLowerCase().includes(q) || u.admission_number.toLowerCase().includes(q);
  });

  return (
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F6F8] dark:bg-[#0B141A] p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#0B2348] dark:text-[#E9EDEF]">Admin Dashboard</h2>
            <p className="text-xs text-slate-500 dark:text-[#8696A0]">
              Edit user profiles, manage the 215 ND 2 roster, create Lecturer codes, upload official APK releases, and moderate reports
            </p>
          </div>
          <label className="max-w-full min-w-0 flex items-center gap-2 text-xs font-medium bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] px-3.5 py-2 rounded-xl cursor-pointer">
            <input type="checkbox" className="shrink-0" checked={requireApproval} onChange={() => void toggleApprovalSetting()} />
            <span className="leading-snug">Require admin approval for new signups</span>
          </label>
        </div>

        {/* Admin Sub-tabs */}
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'users', label: `Members & Reports (${users.length})`, icon: Users },
              ...(isSuperAdmin
                ? [{ id: 'lecturers' as const, label: `Lecturers & Codes (${lecturerInvites.length})`, icon: BookOpen }]
                : []),
              { id: 'roster', label: 'ND 2 Roster (215)', icon: GraduationCap },
              { id: 'apk', label: `Android APK (${apkReleases.length})`, icon: Smartphone },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSubTab(tab.id);
                  setErrorMsg(null);
                  setFeedback(null);
                }}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#087A45] dark:bg-[#00A884] text-white'
                    : 'bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] text-slate-700 dark:text-[#D1D7DB]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {feedback && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-4 py-2.5 text-xs text-[#087A45] dark:text-emerald-300">
            {feedback}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {/* TAB 1: MEMBERS, ROLES & REPORTS */}
        {subTab === 'users' && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <p className="text-xs text-slate-500">Total Members</p>
                <p className="text-2xl font-bold text-[#0B2348] dark:text-white mt-1 tabular-nums">{stats.totalUsers}</p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <p className="text-xs text-slate-500">Pending Approvals</p>
                <p className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">{stats.pending}</p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <p className="text-xs text-slate-500">Active Groups</p>
                <p className="text-2xl font-bold text-[#087A45] mt-1 tabular-nums">{stats.groups}</p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <p className="text-xs text-slate-500">Open Reports</p>
                <p className="text-2xl font-bold text-red-600 mt-1 tabular-nums">{stats.openReports}</p>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">Registered Users &amp; Profiles</h3>
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name or admission..."
                    className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-xs"
                  />
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
                {filteredUsers.map((u) => {
                  const highest = getHighestRole(u.roles);
                  return (
                    <div key={u.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar src={u.avatar_url} name={u.full_name} size="sm" />
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">{u.full_name}</p>
                          <p className="text-[11px] text-slate-500 font-mono truncate">
                            {u.serial_number ? `#${u.serial_number} · ` : ''}
                            {formatDisplayAdmission(u.admission_number)} · {getRoleDisplayLabel(highest)} · {u.account_status}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditUserModal(u)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0B2348] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Edit Profile
                        </button>
                        {u.id !== currentUser.id && (
                          <>
                            {u.account_status !== 'active' && (
                              <button
                                type="button"
                                onClick={() => void setAccountStatus(u.id, 'active')}
                                className="px-2.5 py-1.5 rounded-lg bg-[#087A45] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <UserCheck className="w-3.5 h-3.5" /> Approve
                              </button>
                            )}
                            {u.account_status !== 'suspended' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmAction({
                                    label: `Suspend ${u.full_name}?`,
                                    run: () => setAccountStatus(u.id, 'suspended'),
                                  })
                                }
                                className="px-2.5 py-1.5 rounded-lg border border-red-200 text-red-600 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <UserX className="w-3.5 h-3.5" /> Suspend
                              </button>
                            )}
                            {isSuperAdmin && highest !== 'super_admin' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({
                                      label: u.roles.includes('admin')
                                        ? `Revoke Admin role from ${u.full_name}?`
                                        : `Grant Admin role to ${u.full_name}?`,
                                      run: () => toggleAdminRole(u),
                                    })
                                  }
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3942] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5 text-[#087A45] dark:text-[#00A884]" />
                                  {u.roles.includes('admin') ? 'Revoke Admin' : 'Make Admin'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({
                                      label: `PERMANENTLY DELETE ${u.full_name}'s account? They will be able to create a fresh account with their Admission Number or Name afterwards.`,
                                      run: () => handleDeleteUserAccount(u),
                                    })
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" /> Delete Account
                                </button>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-red-600" /> Moderation Reports
                </h3>
                {reports.length === 0 ? (
                  <p className="text-xs text-slate-500">No reports submitted.</p>
                ) : (
                  <div className="space-y-2.5 max-h-64 overflow-y-auto">
                    {reports.map((r) => (
                      <div key={r.id} className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-xs space-y-1.5">
                        <div className="flex justify-between">
                          <span className="font-bold">{r.reason}</span>
                          <span className="capitalize text-slate-500">{r.report_status}</span>
                        </div>
                        {r.report_status === 'open' && (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => void resolveReport(r.id, 'resolved')}
                              className="px-2.5 py-1 rounded-lg bg-[#087A45] text-white font-semibold cursor-pointer"
                            >
                              Resolve
                            </button>
                            <button
                              type="button"
                              onClick={() => void resolveReport(r.id, 'dismissed')}
                              className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 font-semibold cursor-pointer"
                            >
                              Dismiss
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 space-y-3">
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" /> Admin Audit Trail
                </h3>
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No administrative actions logged yet.</p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                    {auditLogs.map((l) => (
                      <div key={l.id} className="flex justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-[#222D34]">
                        <span className="font-mono text-[#0B2348] dark:text-[#E9EDEF]">{l.action}</span>
                        <span className="text-slate-500 dark:text-[#8696A0]">{new Date(l.created_at).toLocaleDateString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* TAB: LECTURERS & ACCESS CODES (Super Admin Only) */}
        {subTab === 'lecturers' && isSuperAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form
              onSubmit={handleCreateLecturerInvite}
              className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-5 space-y-4"
            >
              <div>
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" /> Create Lecturer Access Code
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#8696A0] mt-0.5">
                  Lecturers sign in via Lecturer Portal using their Name and Staff Code — no Admission Number needed. They automatically get Admin privileges.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Lecturer Full Name *</label>
                <input
                  type="text"
                  value={newLecName}
                  onChange={(e) => setNewLecName(e.target.value)}
                  placeholder="e.g. Mal. Muhammad Bello"
                  required
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-sm text-slate-900 dark:text-[#E9EDEF]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Lecturer Staff Code *</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newLecCode}
                    onChange={(e) => setNewLecCode(e.target.value.toUpperCase())}
                    required
                    className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-sm font-mono uppercase text-slate-900 dark:text-[#E9EDEF]"
                  />
                  <button
                    type="button"
                    onClick={() => setNewLecCode(generateRandomStaffCode())}
                    className="px-3 rounded-xl bg-slate-100 dark:bg-[#202C33] hover:bg-slate-200 dark:hover:bg-[#2A3942] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#087A45] dark:text-[#00A884]" /> Generate
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Lecturer Email (Optional)</label>
                <input
                  type="email"
                  value={newLecEmail}
                  onChange={(e) => setNewLecEmail(e.target.value)}
                  placeholder="lecturer@gmail.com"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-sm text-slate-900 dark:text-[#E9EDEF]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Courses Taught ({newLecCourses.length}) — Enter manually
                </label>
                {newLecCourses.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {newLecCourses.map((course) => (
                      <span
                        key={course}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#087A45] dark:bg-[#00A884] text-white inline-flex items-center gap-1.5"
                      >
                        <span>{course}</span>
                        <button
                          type="button"
                          onClick={() => setNewLecCourses((prev) => prev.filter((c) => c !== course))}
                          aria-label={`Remove ${course}`}
                          className="hover:opacity-75 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newLecCourseInput}
                    onChange={(e) => setNewLecCourseInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddLecturerCourse();
                      }
                    }}
                    placeholder="Type course code & title, then tap Add..."
                    className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-xs sm:text-sm text-slate-900 dark:text-[#E9EDEF]"
                  />
                  <button
                    type="button"
                    onClick={handleAddLecturerCourse}
                    disabled={newLecCourseInput.trim().length < 2}
                    className="px-3 rounded-xl bg-[#0B2348] dark:bg-[#00A884] text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={creatingLecturer}
                className="w-full min-h-[44px] rounded-xl bg-[#087A45] dark:bg-[#00A884] hover:bg-[#066337] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {creatingLecturer ? 'Creating Code...' : 'Create Lecturer Code'}
              </button>
            </form>

            <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">
                Created Lecturer Access Codes ({lecturerInvites.length})
              </h3>
              {lecturerInvites.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-[#8696A0]">
                  No lecturer access codes created yet. Create one on the left, copy the invite link, and share it with the lecturer.
                </p>
              ) : (
                <div className="space-y-3 max-h-[500px] overflow-y-auto">
                  {lecturerInvites.map((inv) => (
                    <div
                      key={inv.id}
                      className="rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] border border-slate-200/70 dark:border-[#2A3942] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] truncate">
                              {inv.full_name}
                            </p>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                inv.claimed_by
                                  ? 'bg-[#E6F4EC] text-[#087A45] dark:bg-[#005C4B] dark:text-[#E9EDEF]'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                              }`}
                            >
                              {inv.claimed_by ? 'Active Admin' : 'Pending Login'}
                            </span>
                          </div>
                          <p className="text-xs font-mono font-bold text-[#087A45] dark:text-[#00A884] mt-0.5">
                            Code: {inv.staff_code}
                          </p>
                          {inv.courses_taught && inv.courses_taught.length > 0 && (
                            <p className="text-[11px] text-slate-500 dark:text-[#8696A0] mt-0.5">
                              Courses: {inv.courses_taught.join(', ')}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              label: `Remove lecturer code ${inv.staff_code} for ${inv.full_name}?`,
                              run: () => handleDeleteLecturerInvite(inv),
                            })
                          }
                          aria-label="Delete lecturer code"
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void copyLecturerInviteMessage(inv)}
                          className="px-3 py-1.5 rounded-lg bg-[#087A45] dark:bg-[#00A884] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedInviteId === inv.id ? (
                            <>
                              <Check className="w-3.5 h-3.5" /> Copied Link &amp; Code
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" /> Copy Login Link
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void shareLecturerInvite(inv)}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#2A3942] text-slate-700 dark:text-[#E9EDEF] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5" /> Share to Lecturer
                        </button>
                        <a
                          href={buildLecturerShareLink(inv.full_name, inv.staff_code)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1.5 rounded-lg text-[11px] text-[#0B2348] dark:text-[#53BDEB] inline-flex items-center gap-1 hover:underline"
                        >
                          <Link2 className="w-3.5 h-3.5" /> Preview
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: ND 2 OFFICIAL ROSTER (215 STUDENTS) */}
        {subTab === 'roster' && (
          <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">
                  Official ND 2 Roster (215 Students)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Pre-upload a student&apos;s photo or edit their name/admission no. so it auto-fills on signup.
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="Search S/N, name, admission..."
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-xs"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
              {filteredRoster.map((r) => (
                <div key={r.serial_number} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 text-center font-mono text-xs font-bold text-slate-500 shrink-0">
                      #{r.serial_number}
                    </span>
                    <Avatar src={r.avatar_url} name={r.full_name} size="sm" />
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-[#0B2348] dark:text-white truncate">
                        {r.full_name}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">Adm: {r.admission_number}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setEditingRoster(r);
                      setRosterFullName(r.full_name);
                      setRosterAdm(r.admission_number);
                      setRosterAvatarUrl(r.avatar_url || null);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#E6F4EC] text-[#087A45] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit / Photo
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: OFFICIAL ANDROID APK RELEASES */}
        {subTab === 'apk' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form
              onSubmit={handleUploadApk}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3.5"
            >
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#087A45]" /> Upload Official ZACAST APK
              </h3>
              <p className="text-xs text-slate-500">
                Upload the compiled Android `.apk` here so students can download and share the official app directly inside Profile, Docs, and browser install prompts.
              </p>

              <div>
                <label className="block text-xs font-semibold mb-1">Version Number *</label>
                <input
                  type="text"
                  value={apkVersion}
                  onChange={(e) => setApkVersion(e.target.value)}
                  placeholder="e.g. 1.0.2"
                  required
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Release Notes</label>
                <textarea
                  value={apkNotes}
                  onChange={(e) => setApkNotes(e.target.value)}
                  rows={2}
                  placeholder="What's new in this APK build..."
                  className="w-full px-3 py-2 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-xs"
                />
              </div>

              <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 p-4 text-center cursor-pointer hover:border-[#087A45]">
                <Smartphone className="w-6 h-6 text-[#087A45] mb-1" />
                <span className="text-xs font-medium break-all">
                  {apkFile ? `${apkFile.name} (${formatFileSize(apkFile.size)})` : 'Tap to choose .apk file (max 150 MB)'}
                </span>
                <input
                  type="file"
                  accept=".apk,application/vnd.android.package-archive"
                  className="hidden"
                  onChange={(e) => setApkFile(e.target.files?.[0] || null)}
                />
              </label>

              <button
                type="submit"
                disabled={uploadingApk}
                className="w-full min-h-[44px] rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {uploadingApk ? 'Uploading APK...' : 'Publish APK Release'}
              </button>
            </form>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">Published APK Builds</h3>
              {apkReleases.length === 0 ? (
                <p className="text-xs text-slate-500">No APK releases uploaded yet.</p>
              ) : (
                <div className="space-y-2.5 max-h-96 overflow-y-auto">
                  {apkReleases.map((rel) => {
                    const { data: pub } = supabase.storage.from('app-releases').getPublicUrl(rel.storage_path);
                    return (
                      <div key={rel.id} className="rounded-xl bg-[#F4F6F8] dark:bg-slate-800 p-3 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#0B2348] dark:text-white">
                              v{rel.version_name} · <span className="font-normal text-slate-500">{rel.file_name}</span>
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {formatFileSize(rel.file_size_bytes)} · {rel.download_count} downloads
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeleteApk(rel)}
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                            aria-label="Delete APK release"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        {rel.release_notes && <p className="text-[11px] text-slate-600 dark:text-slate-300">{rel.release_notes}</p>}
                        <div className="flex gap-2">
                          <a
                            href={pub.publicUrl}
                            download={rel.file_name}
                            className="px-3 py-1.5 rounded-lg bg-[#087A45] text-white text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Download className="w-3.5 h-3.5" /> Download
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(pub.publicUrl);
                              setFeedback('APK download link copied!');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-700 text-[11px] font-semibold cursor-pointer"
                          >
                            Copy Share Link
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Edit Registered User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveUserEdit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-3.5 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-bold text-[#0B2348] dark:text-white">Edit Student Profile</h4>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div className="relative">
                <Avatar src={editAvatarUrl} name={editFullName || editingUser.full_name} size="lg" />
                <button
                  type="button"
                  onClick={() => userAvatarInputRef.current?.click()}
                  className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#087A45] text-white flex items-center justify-center border-2 border-white dark:border-slate-900 cursor-pointer"
                  aria-label="Upload user photo"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
                <input
                  ref={userAvatarInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadUserAvatar(f);
                  }}
                />
              </div>
              <div className="text-xs text-slate-500">
                <p className="font-semibold text-[#0B2348] dark:text-white">Profile Picture</p>
                <p>Tap the camera icon to upload or replace this student&apos;s photo.</p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Full Name *</label>
              <input
                type="text"
                value={editFullName}
                onChange={(e) => setEditFullName(e.target.value)}
                required
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Admission Number *</label>
                <input
                  type="text"
                  value={editAdmission}
                  onChange={(e) => setEditAdmission(e.target.value)}
                  required
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Serial Number (S/N)</label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={editSerial}
                  onChange={(e) => setEditSerial(e.target.value)}
                  placeholder="e.g. 41"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Phone Number</label>
                <input
                  type="tel"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Level</label>
                <select
                  value={editLevel}
                  onChange={(e) => setEditLevel(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
                >
                  <option value="ND 2">ND 2</option>
                  <option value="ND 1">ND 1</option>
                  <option value="Staff / Lecturer">Staff / Lecturer</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">About</label>
              <input
                type="text"
                value={editAbout}
                onChange={(e) => setEditAbout(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-xs font-semibold mb-1">Account Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as AccountStatus)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="pending">Pending</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold pt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editVerified}
                  onChange={(e) => setEditVerified(e.target.checked)}
                />
                Verified Student
              </label>
            </div>

            <button
              type="submit"
              disabled={savingEdit}
              className="w-full min-h-[44px] rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              {savingEdit ? 'Saving...' : 'Save Profile Changes'}
            </button>
          </form>
        </div>
      )}

      {/* Edit ND 2 Roster Entry Modal */}
      {editingRoster && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <form
            onSubmit={handleSaveRosterEdit}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-bold text-[#0B2348] dark:text-white">
                ND 2 Roster · S/N #{editingRoster.serial_number}
              </h4>
              <button
                type="button"
                onClick={() => setEditingRoster(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div className="relative">
                <Avatar src={rosterAvatarUrl} name={rosterFullName} size="lg" />
                <button
                  type="button"
                  onClick={() => rosterAvatarInputRef.current?.click()}
                  className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#087A45] text-white flex items-center justify-center border-2 border-white dark:border-slate-900 cursor-pointer"
                  aria-label="Upload roster student photo"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
                <input
                  ref={rosterAvatarInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadRosterAvatar(f);
                  }}
                />
              </div>
              <p className="text-xs text-slate-500">
                Upload this student&apos;s photo now and it will appear automatically when they create an account with Admission No.{' '}
                <strong className="font-mono">{rosterAdm}</strong>.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Full Name *</label>
              <input
                type="text"
                value={rosterFullName}
                onChange={(e) => setRosterFullName(e.target.value)}
                required
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Admission Number *</label>
              <input
                type="text"
                value={rosterAdm}
                onChange={(e) => setRosterAdm(e.target.value)}
                required
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm font-mono"
              />
            </div>

            <button
              type="submit"
              disabled={savingRoster}
              className="w-full min-h-[44px] rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              {savingRoster ? 'Saving...' : 'Save Roster Entry'}
            </button>
          </form>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4">
            <h4 className="text-sm font-bold text-[#0B2348] dark:text-white">Confirm Action</h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">{confirmAction.label}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const fn = confirmAction.run;
                  setConfirmAction(null);
                  await fn();
                }}
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
