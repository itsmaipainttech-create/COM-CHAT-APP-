import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Edit3,
  FileArchive,
  FlaskConical,
  GraduationCap,
  HardDrive,
  RefreshCw,
  Link2,
  Mic,
  Play,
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
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_CS_DEPARTMENT,
  buildLecturerShareLink,
  formatFileSize,
  getDefaultZacastLogoUrl,
  getHighestRole,
  getRoleDisplayLabel,
  isEntityVisibleToUser,
  isProfileInUserScope,
  isSameDepartment,
  normalizeStrictProgrammeLevel,
  resolveBrandLogoUrl,
  supabase,
  superAdminDeleteUser,
} from '../lib/supabase';
import { compressImageForFastUpload } from '../lib/mediaSpeed';
import {
  exportSuperAdminFullBackup,
  isFeedbackReportReason,
  parseFeedbackReportReason,
} from '../lib/dataExport';
import {
  deleteSourceArchive,
  downloadSourceArchive,
  fetchSourceArchiveStatus,
  generateSourceArchive,
  syncSourceArchiveToSupabase,
  type SourceArchiveInfo,
} from '../lib/sourceArchive';
import { convertUploadedLogoToTransparentPng } from '../lib/logoTransparency';
import { loadCachedChatMessages, saveCachedChatMessages } from '../lib/offlineChatCache';
import { TransparentLogo } from './TransparentLogo';
import { askZacastAI } from '../lib/aiAssistant';
import { AI_VOICE_PRESETS, playZacastSpeech, type AIVoicePreset } from '../lib/aiVoiceClient';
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
  DepartmentRecord,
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
  target_id?: string | null;
  created_at: string;
}

interface ScopedGroupSummary {
  id: string;
  name: string;
  department_id: string | null;
  programme_level: string | null;
  is_active: boolean;
}

interface ScopedDocSummary {
  id: string;
  title: string;
  department_id: string | null;
  programme_level: string | null;
}

type AdminSubTab = 'users' | 'departments' | 'lecturers' | 'roster' | 'apk' | 'tester';

type TestStatus = 'idle' | 'running' | 'pass' | 'warn' | 'fail';

interface DiagnosticResult {
  id: string;
  label: string;
  status: TestStatus;
  detail: string;
  durationMs?: number;
}

function generateRandomStaffCode(): string {
  const digits = Math.floor(1000 + Math.random() * 9000);
  return `ZAC-LEC-${digits}`;
}

function playTestChime(): boolean {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.32);
    return true;
  } catch {
    return false;
  }
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  globalRole,
  onRefreshProfiles,
}) => {
  const isSuperAdmin = globalRole === 'super_admin';

  const [subTab, setSubTab] = useState<AdminSubTab>('users');
  const [departments, setDepartments] = useState<DepartmentRecord[]>([DEFAULT_CS_DEPARTMENT]);
  const [workspaceDeptId, setWorkspaceDeptId] = useState<string>(() =>
    isSuperAdmin ? 'all' : currentUser.department_id || 'all'
  );
  const [workspaceLevel, setWorkspaceLevel] = useState<'All' | 'ND 1' | 'ND 2'>(() =>
    isSuperAdmin ? 'All' : normalizeStrictProgrammeLevel(currentUser.programme_level)
  );

  const [users, setUsers] = useState<UserWithRoles[]>([]);
  const [groupsList, setGroupsList] = useState<ScopedGroupSummary[]>([]);
  const [docsList, setDocsList] = useState<ScopedDocSummary[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [rosterRows, setRosterRows] = useState<StudentRosterRow[]>([]);
  const [apkReleases, setApkReleases] = useState<AppReleaseRecord[]>([]);
  const [lecturerInvites, setLecturerInvites] = useState<LecturerInvite[]>([]);
  const [requireApproval, setRequireApproval] = useState(false);
  const [search, setSearch] = useState('');
  const [rosterSearch, setRosterSearch] = useState('');
  const [confirmAction, setConfirmAction] = useState<{ label: string; run: () => Promise<void> } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportingAllData, setExportingAllData] = useState(false);
  const [exportAllProgress, setExportAllProgress] = useState<string | null>(null);
  const [exportAllSummary, setExportAllSummary] = useState<string | null>(null);
  const [sourceArchive, setSourceArchive] = useState<SourceArchiveInfo | null>(null);
  const [sourceBucketReady, setSourceBucketReady] = useState(false);
  const [loadingSourceArchive, setLoadingSourceArchive] = useState(false);
  const [sourceArchiveBusy, setSourceArchiveBusy] = useState<'generate' | 'download' | 'sync' | 'delete' | null>(null);

  // Departments CRUD state (Super Admin only)
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [deptColor, setDeptColor] = useState('#00843D');
  const [deptLogoUrl, setDeptLogoUrl] = useState<string | null>(null);
  const [savingDept, setSavingDept] = useState(false);
  const [uploadingDeptLogo, setUploadingDeptLogo] = useState(false);
  const deptLogoInputRef = useRef<HTMLInputElement | null>(null);

  const [editingDept, setEditingDept] = useState<DepartmentRecord | null>(null);
  const [editDeptName, setEditDeptName] = useState('');
  const [editDeptCode, setEditDeptCode] = useState('');
  const [editDeptColor, setEditDeptColor] = useState('#00843D');
  const [editDeptLogoUrl, setEditDeptLogoUrl] = useState<string | null>(null);
  const editDeptLogoInputRef = useRef<HTMLInputElement | null>(null);

  // Create Lecturer Invite state (Super Admin only — strictly scoped to ND 1 or ND 2)
  const [newLecName, setNewLecName] = useState('');
  const [newLecCode, setNewLecCode] = useState(() => generateRandomStaffCode());
  const [newLecEmail, setNewLecEmail] = useState('');
  const [newLecDeptId, setNewLecDeptId] = useState<string>('default');
  const [newLecLevel, setNewLecLevel] = useState<'ND 1' | 'ND 2'>('ND 2');
  const [lecturerLevelFilter, setLecturerLevelFilter] = useState<'All' | 'ND 1' | 'ND 2'>('All');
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
  const [editDeptId, setEditDeptId] = useState<string>('');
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

  // Feature Tester state
  const [testResults, setTestResults] = useState<DiagnosticResult[]>([
    { id: 'db', label: 'Database & Multi-Dept Schema (005)', status: 'idle', detail: 'Not run yet' },
    { id: 'isolation', label: 'Department & ND Isolation Scope', status: 'idle', detail: 'Not run yet' },
    { id: 'notifications', label: 'Notification Alert & Chime Sound', status: 'idle', detail: 'Not run yet' },
    { id: 'permissions', label: 'Mic, Camera & Push Permissions', status: 'idle', detail: 'Not run yet' },
    { id: 'storage', label: 'Storage Buckets (Media, Logos, Docs, APK)', status: 'idle', detail: 'Not run yet' },
    { id: 'lecturer_rpc', label: 'Lecturer Portal Login RPC', status: 'idle', detail: 'Not run yet' },
    { id: 'offline_cache', label: 'Offline Chat Cache Read/Write', status: 'idle', detail: 'Not run yet' },
    { id: 'ai_voice', label: 'ZACAST AI Chat & Voice TTS', status: 'idle', detail: 'Not run yet' },
  ]);
  const [testVoicePreset, setTestVoicePreset] = useState<AIVoicePreset>('Kore');
  const [runningAllTests, setRunningAllTests] = useState(false);

  const loadAdminData = useCallback(async () => {
    const [
      { data: profileRows },
      { data: roleRows },
      { data: groupRows },
      { data: docRows },
      { data: reportRows },
      { data: settingRow },
      { data: logs },
      rosterRes,
      apkRes,
      lecturerRes,
      deptRes,
    ] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('user_roles').select('*'),
      supabase.from('groups').select('id, name, department_id, programme_level, is_active').eq('is_active', true),
      supabase.from('documents').select('id, title, department_id, programme_level'),
      supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('app_settings').select('*').eq('setting_key', 'registration').maybeSingle(),
      supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('student_roster').select('*').order('serial_number', { ascending: true }),
      supabase.from('app_releases').select('*').order('created_at', { ascending: false }),
      isSuperAdmin
        ? supabase.from('lecturer_invites').select('*').order('created_at', { ascending: false })
        : Promise.resolve({ data: null, error: null }),
      supabase.from('departments').select('*').order('name', { ascending: true }),
    ]);

    const roleMap = new Map<string, AppRole[]>();
    for (const r of roleRows || []) {
      const list = roleMap.get(r.user_id) || [];
      list.push(r.role as AppRole);
      roleMap.set(r.user_id, list);
    }

    const combined: UserWithRoles[] = ((profileRows || []) as Profile[])
      .filter((p) => (isSuperAdmin ? true : isProfileInUserScope(currentUser, p, globalRole)))
      .map((p) => ({
        ...p,
        roles: roleMap.get(p.id) || ['user'],
      }));

    const scopedGroupRows = ((groupRows || []) as ScopedGroupSummary[]).filter((g) =>
      isSuperAdmin
        ? true
        : isEntityVisibleToUser(currentUser, globalRole, g, { allowNullDeptBroadcast: false })
    );

    const scopedDocRows = ((docRows || []) as ScopedDocSummary[]).filter((d) =>
      isSuperAdmin
        ? true
        : isEntityVisibleToUser(currentUser, globalRole, d, { allowNullDeptBroadcast: false })
    );

    const scopedReportRows = ((reportRows || []) as ReportRecord[]).filter((r) =>
      isSuperAdmin
        ? true
        : isEntityVisibleToUser(currentUser, globalRole, r, { allowNullDeptBroadcast: false })
    );

    setUsers(combined);
    setGroupsList(scopedGroupRows);
    setDocsList(scopedDocRows);
    setReports(scopedReportRows);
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
    if (!deptRes.error && deptRes.data && deptRes.data.length > 0) {
      const list = deptRes.data as DepartmentRecord[];
      setDepartments(list);
      setNewLecDeptId((prev) => (prev === 'default' && list[0]?.id ? list[0].id : prev));
    } else {
      setDepartments([DEFAULT_CS_DEPARTMENT]);
    }
  }, [currentUser, globalRole, isSuperAdmin]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const loadSourceArchiveStatus = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoadingSourceArchive(true);
    try {
      const res = await fetchSourceArchiveStatus(globalRole);
      setSourceArchive(res.info);
      setSourceBucketReady(res.supabaseBucketReady);
    } finally {
      setLoadingSourceArchive(false);
    }
  }, [isSuperAdmin, globalRole]);

  useEffect(() => {
    if (isSuperAdmin) {
      void loadSourceArchiveStatus();
    }
  }, [isSuperAdmin, loadSourceArchiveStatus]);

  // Sync lecturer create form defaults & filter to current workspace selection
  useEffect(() => {
    if (workspaceDeptId !== 'all') {
      setNewLecDeptId(workspaceDeptId);
    }
    if (workspaceLevel === 'ND 1' || workspaceLevel === 'ND 2') {
      setNewLecLevel(workspaceLevel);
      setLecturerLevelFilter(workspaceLevel);
    } else {
      setLecturerLevelFilter('All');
    }
  }, [workspaceDeptId, workspaceLevel]);

  const deptById = useMemo(() => {
    const m = new Map<string, DepartmentRecord>();
    for (const d of departments) m.set(d.id, d);
    return m;
  }, [departments]);

  const activeWorkspaceDept = useMemo(() => {
    if (workspaceDeptId === 'all') return null;
    return deptById.get(workspaceDeptId) || departments[0] || DEFAULT_CS_DEPARTMENT;
  }, [deptById, departments, workspaceDeptId]);

  const matchesWorkspaceDept = useCallback(
    (entityDeptId?: string | null, entityDeptName?: string | null): boolean => {
      if (workspaceDeptId === 'all' || !activeWorkspaceDept) return true;
      const fallbackDeptName = entityDeptName || (entityDeptId ? undefined : 'Computer Science');
      return isSameDepartment(
        activeWorkspaceDept.id,
        activeWorkspaceDept.name,
        entityDeptId,
        fallbackDeptName
      );
    },
    [activeWorkspaceDept, workspaceDeptId]
  );

  const matchesWorkspaceLevel = useCallback(
    (entityLevel?: string | null): boolean => {
      if (workspaceLevel === 'All') return true;
      return normalizeStrictProgrammeLevel(entityLevel) === workspaceLevel;
    },
    [workspaceLevel]
  );

  const scopedUsers = useMemo(() => {
    return users.filter((u) => {
      if (!isSuperAdmin && !isProfileInUserScope(currentUser, u, globalRole)) {
        return false;
      }
      return (
        matchesWorkspaceDept(u.department_id, u.department) &&
        matchesWorkspaceLevel(u.programme_level)
      );
    });
  }, [
    currentUser,
    globalRole,
    isSuperAdmin,
    matchesWorkspaceDept,
    matchesWorkspaceLevel,
    users,
  ]);

  const scopedGroups = useMemo(() => {
    return groupsList.filter(
      (g) => matchesWorkspaceDept(g.department_id) && matchesWorkspaceLevel(g.programme_level)
    );
  }, [groupsList, matchesWorkspaceDept, matchesWorkspaceLevel]);

  const scopedDocs = useMemo(() => {
    return docsList.filter(
      (d) => matchesWorkspaceDept(d.department_id) && matchesWorkspaceLevel(d.programme_level)
    );
  }, [docsList, matchesWorkspaceDept, matchesWorkspaceLevel]);

  const scopedReports = useMemo(() => {
    return reports.filter(
      (r) => matchesWorkspaceDept(r.department_id) && matchesWorkspaceLevel(r.programme_level)
    );
  }, [matchesWorkspaceDept, matchesWorkspaceLevel, reports]);

  const scopedAuditLogs = useMemo(() => {
    if (workspaceDeptId === 'all' && workspaceLevel === 'All') {
      return auditLogs;
    }
    const allUserMap = new Map(users.map((u) => [u.id, u]));
    const scopedUserIdSet = new Set(scopedUsers.map((u) => u.id));
    return auditLogs.filter((log) => {
      if (log.target_id && scopedUserIdSet.has(log.target_id)) {
        return true;
      }
      if (log.target_type === 'department' && log.target_id && log.target_id === workspaceDeptId) {
        return true;
      }
      if (log.target_id && allUserMap.has(log.target_id) && !scopedUserIdSet.has(log.target_id)) {
        return false;
      }
      return Boolean(log.actor_id && scopedUserIdSet.has(log.actor_id));
    });
  }, [auditLogs, scopedUsers, users, workspaceDeptId, workspaceLevel]);

  const showCsNd2RosterTab = useMemo(() => {
    const deptOk = workspaceDeptId === 'all' || activeWorkspaceDept?.name === 'Computer Science';
    const levelOk = workspaceLevel === 'All' || workspaceLevel === 'ND 2';
    return deptOk && levelOk;
  }, [activeWorkspaceDept?.name, workspaceDeptId, workspaceLevel]);

  useEffect(() => {
    if (subTab === 'roster' && !showCsNd2RosterTab) {
      setSubTab('users');
    }
  }, [showCsNd2RosterTab, subTab]);

  const scopedLecturerInvites = useMemo(() => {
    return lecturerInvites.filter((inv) => {
      if (!matchesWorkspaceDept(inv.department_id)) {
        return false;
      }
      if (!matchesWorkspaceLevel(inv.programme_level)) {
        return false;
      }
      const invLvl = normalizeStrictProgrammeLevel(inv.programme_level);
      if (lecturerLevelFilter !== 'All' && invLvl !== lecturerLevelFilter) {
        return false;
      }
      return true;
    });
  }, [lecturerInvites, lecturerLevelFilter, matchesWorkspaceDept, matchesWorkspaceLevel]);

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
    setFeedback(
      currentlyAdmin
        ? `Revoked ${target.programme_level || ''} Admin role from ${target.full_name}.`
        : `Granted ${target.programme_level || ''} Admin role to ${target.full_name}.`
    );
    await loadAdminData();
  };

  const superAdminCount = useMemo(
    () => users.filter((u) => u.roles.includes('super_admin')).length,
    [users]
  );

  const toggleSuperAdminRole = async (target: UserWithRoles) => {
    if (!isSuperAdmin) return;
    setErrorMsg(null);
    const currentlySuper = target.roles.includes('super_admin');
    if (currentlySuper) {
      if (target.id === currentUser.id) {
        setErrorMsg('You cannot revoke your own Super Admin role.');
        return;
      }
      if (superAdminCount <= 1) {
        setErrorMsg('Cannot remove the last remaining Super Admin.');
        return;
      }
    }

    const { error } = currentlySuper
      ? await supabase.from('user_roles').delete().eq('user_id', target.id).eq('role', 'super_admin')
      : await supabase
          .from('user_roles')
          .upsert(
            { user_id: target.id, role: 'super_admin', granted_by: currentUser.id },
            { onConflict: 'user_id,role' }
          );

    if (error) {
      setErrorMsg(error.message);
      return;
    }

    await supabase.from('audit_logs').insert({
      actor_id: currentUser.id,
      action: currentlySuper ? 'revoke_super_admin' : 'grant_super_admin',
      target_type: 'user_role',
      target_id: target.id,
    });

    setFeedback(
      currentlySuper
        ? `Revoked Super Admin role from ${target.full_name}.`
        : `${target.full_name} is now a Super Admin with full system access.`
    );
    await loadAdminData();
    onRefreshProfiles();
  };

  const handleExportAllSystemData = async () => {
    if (!isSuperAdmin || exportingAllData) return;
    setErrorMsg(null);
    setExportAllSummary(null);
    setExportingAllData(true);
    setExportAllProgress('Starting full system backup...');
    try {
      const res = await exportSuperAdminFullBackup(currentUser, globalRole, (label) =>
        setExportAllProgress(label)
      );
      setExportAllSummary(
        `Exported ${res.fileName} (${formatFileSize(res.sizeBytes)}) — ${res.totalRows.toLocaleString()} total records across ${Object.keys(res.tableCounts).length} tables.${
          res.warnings.length > 0 ? ` (${res.warnings.length} skipped/limited)` : ''
        }`
      );
      setFeedback('Full system backup exported successfully.');
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not export full system backup.');
    } finally {
      setExportingAllData(false);
      setExportAllProgress(null);
    }
  };

  const handleGenerateSourceZip = async () => {
    if (!isSuperAdmin || sourceArchiveBusy) return;
    setErrorMsg(null);
    setSourceArchiveBusy('generate');
    try {
      const info = await generateSourceArchive(globalRole);
      setSourceArchive(info);
      setFeedback(
        `Source code ZIP ready (${info.fileCount.toLocaleString()} files · ${formatFileSize(info.sizeBytes)}). Secrets (.env) and node_modules are excluded.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to build source code ZIP.');
    } finally {
      setSourceArchiveBusy(null);
    }
  };

  const handleDownloadSourceZip = async () => {
    if (!isSuperAdmin || !sourceArchive || sourceArchiveBusy) return;
    setErrorMsg(null);
    setSourceArchiveBusy('download');
    try {
      await downloadSourceArchive(globalRole, sourceArchive.source);
      setFeedback(`Downloading ${sourceArchive.fileName}...`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not download source code ZIP.');
    } finally {
      setSourceArchiveBusy(null);
    }
  };

  const handleSyncSourceZipToSupabase = async () => {
    if (!isSuperAdmin || sourceArchiveBusy) return;
    setErrorMsg(null);
    setSourceArchiveBusy('sync');
    try {
      await syncSourceArchiveToSupabase(globalRole);
      await loadSourceArchiveStatus();
      setFeedback('Source code ZIP uploaded to your private Supabase Storage bucket (Super Admin only).');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not sync source code ZIP to Supabase.');
    } finally {
      setSourceArchiveBusy(null);
    }
  };

  const handleDeleteSourceZip = async () => {
    if (!isSuperAdmin || sourceArchiveBusy) return;
    setErrorMsg(null);
    setSourceArchiveBusy('delete');
    try {
      const res = await deleteSourceArchive(globalRole);
      setSourceArchive(null);
      setFeedback(
        res.deletedServer || res.deletedSupabase
          ? 'Source code ZIP archive has been permanently deleted.'
          : 'No stored archive remained to delete.'
      );
      await supabase.from('audit_logs').insert({
        actor_id: currentUser.id,
        action: 'source_archive_deleted',
        target_type: 'system',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete source code ZIP.');
    } finally {
      setSourceArchiveBusy(null);
    }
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

  // Department Logo upload & CRUD (automatically removes solid box background -> transparent PNG)
  const uploadDeptLogoFile = async (file: File, target: 'create' | 'edit') => {
    setUploadingDeptLogo(true);
    setErrorMsg(null);
    try {
      const transparentFile = await convertUploadedLogoToTransparentPng(file);
      const prepared =
        transparentFile.type === 'image/png'
          ? transparentFile
          : await compressImageForFastUpload(transparentFile);
      const ext = prepared.type === 'image/png' ? 'png' : prepared.name.split('.').pop()?.toLowerCase() || 'png';
      const path = `logos/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('department-logos')
        .upload(path, prepared, { upsert: true, contentType: prepared.type || 'image/png' });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('department-logos').getPublicUrl(path);
      if (target === 'create') {
        setDeptLogoUrl(pub.publicUrl);
      } else {
        setEditDeptLogoUrl(pub.publicUrl);
      }
      setFeedback('Transparent department logo uploaded! Save department to apply it across the app.');
    } catch (err) {
      setErrorMsg(
        extractSupabaseErrorMessage(err, 'Could not upload department logo. Run SQL migration 005 first.')
      );
    } finally {
      setUploadingDeptLogo(false);
    }
  };

  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setErrorMsg(null);
    setFeedback(null);
    const nameTrim = deptName.trim();
    const codeTrim = deptCode.trim().toUpperCase();
    if (nameTrim.length < 2) {
      setErrorMsg('Enter a valid Department Name (e.g. Science Laboratory Technology).');
      return;
    }
    if (codeTrim.length < 2) {
      setErrorMsg('Enter a short Department Code (e.g. SLT).');
      return;
    }

    setSavingDept(true);
    try {
      const { error } = await supabase.from('departments').insert({
        name: nameTrim,
        code: codeTrim,
        primary_color: deptColor,
        logo_url: deptLogoUrl || '/zacast-logo.png',
        created_by: currentUser.id,
        is_active: true,
      });
      if (error) throw error;

      setFeedback(`Added ${nameTrim} (${codeTrim}) with ND 1 & ND 2 spaces ready!`);
      setDeptName('');
      setDeptCode('');
      setDeptColor('#00843D');
      setDeptLogoUrl(null);
      await loadAdminData();
      onRefreshProfiles();
    } catch (err) {
      setErrorMsg(
        extractSupabaseErrorMessage(err, 'Could not create department. Ensure migration 005 is applied.')
      );
    } finally {
      setSavingDept(false);
    }
  };

  const handleSaveEditedDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !editingDept) return;
    setErrorMsg(null);
    setSavingDept(true);
    try {
      const { error } = await supabase
        .from('departments')
        .update({
          name: editDeptName.trim(),
          code: editDeptCode.trim().toUpperCase(),
          primary_color: editDeptColor,
          logo_url: editDeptLogoUrl || '/zacast-logo.png',
        })
        .eq('id', editingDept.id);
      if (error) throw error;
      setFeedback(`Updated ${editDeptName.trim()}. All logged-in users in this department will automatically see the updated name and logo.`);
      setEditingDept(null);
      await loadAdminData();
      onRefreshProfiles();
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Could not update department.'));
    } finally {
      setSavingDept(false);
    }
  };

  const handleDeleteDepartment = async (dept: DepartmentRecord) => {
    if (!isSuperAdmin) return;
    setErrorMsg(null);
    const { error } = await supabase.from('departments').delete().eq('id', dept.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    if (workspaceDeptId === dept.id) setWorkspaceDeptId('all');
    setFeedback(`Deleted department ${dept.name}.`);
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

    const targetDeptId =
      newLecDeptId && newLecDeptId !== 'default' && newLecDeptId !== 'default-cs'
        ? newLecDeptId
        : departments[0]?.id !== 'default-cs'
          ? departments[0]?.id || null
          : null;

    setCreatingLecturer(true);
    try {
      const payload: Record<string, unknown> = {
        full_name: newLecName.trim(),
        staff_code: cleanCode,
        email: newLecEmail.trim() || null,
        courses_taught: finalCourses,
        created_by: currentUser.id,
        is_active: true,
        department_id: targetDeptId,
        programme_level: newLecLevel,
      };
      let { error } = await supabase.from('lecturer_invites').insert(payload);
      if (
        error &&
        (error.message.toLowerCase().includes('department_id') ||
          error.message.toLowerCase().includes('programme_level'))
      ) {
        delete payload.department_id;
        delete payload.programme_level;
        const retry = await supabase.from('lecturer_invites').insert(payload);
        error = retry.error;
      }
      if (error) throw error;

      setFeedback(
        `Created Lecturer Code ${cleanCode} for ${newLecName.trim()} (${newLecLevel}). Copy the login link below and share it!`
      );
      setNewLecName('');
      setNewLecCode(generateRandomStaffCode());
      setNewLecEmail('');
      setNewLecCourseInput('');
      setNewLecCourses([]);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(
        extractSupabaseErrorMessage(err, 'Failed to create lecturer code. Ensure migration 004/005 is applied.')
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
    const levelLabel = normalizeStrictProgrammeLevel(inv.programme_level);
    const link = buildLecturerShareLink(inv.full_name, inv.staff_code, inv.department_id, levelLabel);
    const deptName = inv.department_id ? deptById.get(inv.department_id)?.name || 'Department' : 'Computer Science';
    const shareText = `ZACAST STUDENT CONNECT — Lecturer Portal Access\nDepartment: ${deptName} (${levelLabel})\nName: ${inv.full_name}\nStaff Code: ${inv.staff_code}\nLogin Link: ${link}`;
    await navigator.clipboard?.writeText(shareText);
    setCopiedInviteId(inv.id);
    setFeedback(`Copied login link & Staff Code for ${inv.full_name}!`);
    window.setTimeout(() => setCopiedInviteId(null), 2000);
  };

  const shareLecturerInvite = async (inv: LecturerInvite) => {
    const levelLabel = normalizeStrictProgrammeLevel(inv.programme_level);
    const link = buildLecturerShareLink(inv.full_name, inv.staff_code, inv.department_id, levelLabel);
    const deptName = inv.department_id ? deptById.get(inv.department_id)?.name || 'Department' : 'Computer Science';
    const shareText = `ZACAST STUDENT CONNECT — Lecturer Portal Access\nDepartment: ${deptName} (${levelLabel})\nName: ${inv.full_name}\nStaff Code: ${inv.staff_code}\nLogin Link: ${link}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'ZACAST STUDENT CONNECT Lecturer Portal',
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
    const { error } = await supabase.from('app_settings').upsert(
      {
        setting_key: 'registration',
        setting_value: { require_admin_approval: next, allow_new_registrations: true },
        updated_by: currentUser.id,
      },
      { onConflict: 'setting_key' }
    );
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
    setEditDeptId(u.department_id || departments[0]?.id || '');
    setEditLevel(normalizeStrictProgrammeLevel(u.programme_level));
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

    if (!isSuperAdmin && !isProfileInUserScope(currentUser, editingUser, globalRole)) {
      setErrorMsg('You can only edit members within your own Department and ND level.');
      return;
    }

    setSavingEdit(true);
    try {
      const parsedSerial = editSerial.trim() ? Number.parseInt(editSerial.trim(), 10) : null;
      const chosenDept = isSuperAdmin ? deptById.get(editDeptId) : undefined;
      const effectiveEditLevel = isSuperAdmin
        ? normalizeStrictProgrammeLevel(editLevel)
        : normalizeStrictProgrammeLevel(currentUser.programme_level);
      const payload: Record<string, unknown> = {
        full_name: editFullName.trim(),
        admission_number: editAdmission.trim().toUpperCase(),
        phone_number: editPhone.trim(),
        programme_level: effectiveEditLevel,
        about: editAbout.trim(),
        account_status: editStatus,
        is_verified: editVerified,
        avatar_url: editAvatarUrl,
        serial_number: Number.isNaN(parsedSerial) ? null : parsedSerial,
        ...(chosenDept && chosenDept.id !== 'default-cs'
          ? { department_id: chosenDept.id, department: chosenDept.name }
          : chosenDept
            ? { department: chosenDept.name }
            : {}),
      };

      let { error } = await supabase.from('profiles').update(payload).eq('id', editingUser.id);
      if (
        error &&
        (error.message.toLowerCase().includes('serial_number') ||
          error.message.toLowerCase().includes('department_id'))
      ) {
        delete payload.serial_number;
        delete payload.department_id;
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
      const { error } = await supabase.from('student_roster').upsert(
        {
          serial_number: editingRoster.serial_number,
          full_name: rosterFullName.trim().toUpperCase(),
          admission_number: rosterAdm.trim(),
          avatar_url: rosterAvatarUrl,
          updated_by: currentUser.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'serial_number' }
      );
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

  // Interactive Feature Tester (Super Admin only)
  const updateTestRow = (id: string, patch: Partial<DiagnosticResult>) => {
    setTestResults((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const runSingleTest = async (id: string) => {
    const start = performance.now();
    updateTestRow(id, { status: 'running', detail: 'Running diagnostic...' });
    const elapsed = () => Math.round(performance.now() - start);

    try {
      if (id === 'db') {
        const [dRes, pRes, pendRes] = await Promise.all([
          supabase.from('departments').select('id', { count: 'exact', head: true }),
          supabase.from('profiles').select('id', { count: 'exact', head: true }),
          supabase.from('pending_student_messages').select('id', { count: 'exact', head: true }),
        ]);
        if (dRes.error || pendRes.error) {
          updateTestRow(id, {
            status: 'warn',
            detail: `Migration 005 pending: ${(dRes.error || pendRes.error)?.message}`,
            durationMs: elapsed(),
          });
        } else {
          updateTestRow(id, {
            status: 'pass',
            detail: `Connected! ${dRes.count ?? 1} dept(s), ${pRes.count ?? 0} profile(s), pending_student_messages ready.`,
            durationMs: elapsed(),
          });
        }
      } else if (id === 'isolation') {
        const nd1Count = scopedUsers.filter((u) => u.programme_level === 'ND 1').length;
        const nd2Count = scopedUsers.filter((u) => (u.programme_level || 'ND 2') === 'ND 2').length;
        const { error: rpcErr } = await supabase.rpc('matches_scope', {
          target_dept: activeWorkspaceDept?.id !== 'default-cs' ? activeWorkspaceDept?.id || null : null,
          target_level: workspaceLevel === 'All' ? 'ND 2' : workspaceLevel,
        });
        if (rpcErr) {
          updateTestRow(id, {
            status: 'warn',
            detail: `Scope counts (ND 1: ${nd1Count}, ND 2: ${nd2Count}). Run migration 005 for RLS matches_scope.`,
            durationMs: elapsed(),
          });
        } else {
          updateTestRow(id, {
            status: 'pass',
            detail: `RLS matches_scope active! Workspace view: ND 1 (${nd1Count}), ND 2 (${nd2Count}) across ${departments.length} dept(s).`,
            durationMs: elapsed(),
          });
        }
      } else if (id === 'notifications') {
        const chimePlayed = playTestChime();
        const perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
        if (typeof Notification !== 'undefined' && perm === 'granted') {
          try {
            new Notification('ZACAST STUDENT CONNECT Test', {
              body: 'Notification alerts and sound chimes are active.',
              icon: getDefaultZacastLogoUrl(),
            });
          } catch {
            // Mobile WebView handles notifications natively
          }
        }
        updateTestRow(id, {
          status: chimePlayed ? 'pass' : 'warn',
          detail: `Chime played: ${chimePlayed ? 'Yes' : 'No'} · Browser Notification Permission: ${perm}`,
          durationMs: elapsed(),
        });
      } else if (id === 'permissions') {
        let micState = 'prompt';
        let camState = 'prompt';
        if (navigator.permissions?.query) {
          try {
            const m = await navigator.permissions.query({ name: 'microphone' as PermissionName });
            micState = m.state;
          } catch {
            micState = 'available via prompt';
          }
          try {
            const c = await navigator.permissions.query({ name: 'camera' as PermissionName });
            camState = c.state;
          } catch {
            camState = 'available via prompt';
          }
        }
        const notif = typeof Notification !== 'undefined' ? Notification.permission : 'native/default';
        updateTestRow(id, {
          status: 'pass',
          detail: `Mic: ${micState} · Camera: ${camState} · Notifications: ${notif}`,
          durationMs: elapsed(),
        });
      } else if (id === 'storage') {
        const buckets = ['avatars', 'chat-media', 'documents', 'statuses', 'department-logos', 'app-releases'];
        const results = await Promise.all(
          buckets.map(async (b) => {
            const { error } = await supabase.storage.from(b).list('', { limit: 1 });
            return { b, ok: !error };
          })
        );
        const failing = results.filter((r) => !r.ok).map((r) => r.b);
        updateTestRow(id, {
          status: failing.length === 0 ? 'pass' : 'warn',
          detail:
            failing.length === 0
              ? `All ${buckets.length} storage buckets reachable!`
              : `Warning on bucket(s): ${failing.join(', ')}`,
          durationMs: elapsed(),
        });
      } else if (id === 'lecturer_rpc') {
        const { data, error } = await supabase.rpc('verify_lecturer_login', {
          p_name: '__ZACAST_DIAG_CHECK__',
          p_code: '0000',
          p_department_id: null,
          p_programme_level: null,
        });
        if (error) {
          updateTestRow(id, {
            status: 'warn',
            detail: `4-param RPC returned: ${error.message}`,
            durationMs: elapsed(),
          });
        } else {
          updateTestRow(id, {
            status: 'pass',
            detail: `Lecturer Portal RPC active (response ok=${String(Boolean(data?.ok))}).`,
            durationMs: elapsed(),
          });
        }
      } else if (id === 'offline_cache') {
        const diagConvId = `zacast_diag_${currentUser.id}`;
        const sample = [
          {
            id: 'diag-msg-1',
            conversation_id: diagConvId,
            sender_id: currentUser.id,
            message_type: 'text' as const,
            body: 'Offline diagnostic check',
            reply_to_message_id: null,
            forwarded_from_message_id: null,
            is_edited: false,
            edited_at: null,
            is_deleted_for_everyone: false,
            deleted_at: null,
            created_at: new Date().toISOString(),
          },
        ];
        saveCachedChatMessages(diagConvId, sample);
        const readBack = loadCachedChatMessages(diagConvId);
        localStorage.removeItem(`zacast-chat-msgs-v1:${diagConvId}`);
        updateTestRow(id, {
          status: readBack.length === 1 ? 'pass' : 'fail',
          detail:
            readBack.length === 1
              ? 'Offline chat cache write/read verified cleanly.'
              : 'Could not verify offline chat cache storage.',
          durationMs: elapsed(),
        });
      } else if (id === 'ai_voice') {
        const reply = await askZacastAI({
          message: 'Reply in one short sentence confirming ZACAST STUDENT CONNECT AI is online.',
          history: [],
          mode: 'chat',
          departmentName: activeWorkspaceDept?.name || 'Computer Science',
          programmeLevel: workspaceLevel === 'All' ? 'ND 2' : workspaceLevel,
        });
        await playZacastSpeech(`ZACAST AI ${testVoicePreset} voice is active.`, testVoicePreset);
        updateTestRow(id, {
          status: 'pass',
          detail: `AI replied & spoke (${testVoicePreset}): "${reply.slice(0, 90)}"`,
          durationMs: elapsed(),
        });
      }
    } catch (err) {
      updateTestRow(id, {
        status: 'fail',
        detail: err instanceof Error ? err.message : 'Test failed.',
        durationMs: elapsed(),
      });
    }
  };

  const handleRunAllTests = async () => {
    setRunningAllTests(true);
    try {
      for (const row of testResults) {
        await runSingleTest(row.id);
      }
    } finally {
      setRunningAllTests(false);
    }
  };

  const filteredUsers = scopedUsers.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return u.full_name.toLowerCase().includes(q) || u.admission_number.toLowerCase().includes(q);
  });

  const adminTabs = [
    { id: 'users' as const, label: `Members (${scopedUsers.length})`, icon: Users },
    ...(isSuperAdmin
      ? [
          { id: 'departments' as const, label: `Departments (${departments.length})`, icon: Building2 },
          { id: 'lecturers' as const, label: `Lecturers (${scopedLecturerInvites.length})`, icon: BookOpen },
        ]
      : []),
    ...(showCsNd2RosterTab
      ? [{ id: 'roster' as const, label: 'CS ND 2 Roster (215)', icon: GraduationCap }]
      : []),
    { id: 'apk' as const, label: `Android APK (${apkReleases.length})`, icon: Smartphone },
    ...(isSuperAdmin
      ? [{ id: 'tester' as const, label: 'Feature Tester', icon: FlaskConical }]
      : []),
  ];

  return (
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F6F8] dark:bg-[#0B141A] p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-extrabold text-[#006B2E] dark:text-[#E9EDEF]">
              {isSuperAdmin ? 'Super Admin Control Center' : 'Department Admin Dashboard'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#8696A0]">
              Manage departments, ND 1 &amp; ND 2 students, admins, lecturers, official APK builds, and system diagnostics
            </p>
          </div>
          <label className="max-w-full min-w-0 flex items-center gap-2 text-xs font-medium bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] px-3.5 py-2 rounded-xl cursor-pointer">
            <input type="checkbox" className="shrink-0" checked={requireApproval} onChange={() => void toggleApprovalSetting()} />
            <span className="leading-snug">Require admin approval for new signups</span>
          </label>
        </div>

        {/* Super Admin Full System Backup & Role Overview */}
        {isSuperAdmin && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-gradient-to-r from-[#0B2348] to-[#007A33] text-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-extrabold flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#FACC15] shrink-0" />
                  <span>Super Admin Full System Export ({superAdminCount} Super Admin{superAdminCount === 1 ? '' : 's'})</span>
                </p>
                <p className="text-[11px] text-white/85 mt-0.5">
                  Download every department, student, role, group, chat, message, document, call, status, report, feedback, roster, and audit log into one JSON backup.
                </p>
                {exportAllSummary && (
                  <p className="text-[11px] font-semibold text-[#FDE68A] mt-1.5">
                    {exportAllSummary}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={exportingAllData}
                onClick={() => void handleExportAllSystemData()}
                className="min-h-[42px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-60 text-[#052E16] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                {exportingAllData ? exportAllProgress || 'Exporting...' : 'Export All System Data'}
              </button>
            </div>

            {/* Full App Source Code ZIP (Super Admin Only) */}
            <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-emerald-200 dark:border-[#222D34] p-4 flex flex-col gap-3 shadow-2xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#E6F4EC] dark:bg-[#005C4B]/40 text-[#007A33] dark:text-[#00A884] flex items-center justify-center shrink-0">
                    <FileArchive className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-extrabold text-[#0B2348] dark:text-white">
                      Full App Source Code ZIP (Super Admin Only)
                    </p>
                    {loadingSourceArchive ? (
                      <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">Checking stored archive...</p>
                    ) : sourceArchive ? (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 break-words">
                        <span className="font-semibold">{sourceArchive.fileName}</span> · {formatFileSize(sourceArchive.sizeBytes)}
                        {sourceArchive.fileCount > 0 ? ` · ${sourceArchive.fileCount.toLocaleString()} files` : ''} ·{' '}
                        {new Date(sourceArchive.createdAt).toLocaleString()}
                        {sourceArchive.syncedToSupabase
                          ? ' · Synced in Supabase'
                          : ' · Server archive'}
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">
                        No source code ZIP is currently stored. Click Build Source ZIP to package the full app (excludes .env secrets, node_modules, and dist).
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {sourceArchive ? (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(sourceArchiveBusy)}
                      onClick={() => void handleDownloadSourceZip()}
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#007A33] hover:bg-[#006128] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {sourceArchiveBusy === 'download' ? 'Downloading...' : 'Download Source ZIP'}
                    </button>
                    {sourceArchive.source === 'server' && (
                      <button
                        type="button"
                        disabled={Boolean(sourceArchiveBusy)}
                        onClick={() => void handleSyncSourceZipToSupabase()}
                        title={
                          sourceBucketReady
                            ? 'Save a private Super Admin-only copy in Supabase Storage'
                            : 'Run migration 008_source_archive_storage.sql to enable private Supabase Storage'
                        }
                        className="min-h-[38px] px-3.5 rounded-xl bg-[#0B2348] hover:bg-[#081a36] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {sourceArchiveBusy === 'sync'
                          ? 'Syncing...'
                          : sourceArchive.syncedToSupabase
                            ? 'Re-Sync to Supabase'
                            : 'Save to Supabase'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(sourceArchiveBusy)}
                      onClick={() => void handleGenerateSourceZip()}
                      className="min-h-[38px] px-3.5 rounded-xl bg-slate-100 dark:bg-[#202C33] hover:bg-slate-200 dark:hover:bg-[#2A3942] disabled:opacity-60 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${sourceArchiveBusy === 'generate' ? 'animate-spin' : ''}`} />
                      {sourceArchiveBusy === 'generate' ? 'Rebuilding...' : 'Rebuild ZIP'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(sourceArchiveBusy)}
                      onClick={() =>
                        setConfirmAction({
                          label: `Permanently delete ${sourceArchive.fileName}? You can rebuild a fresh ZIP later if needed.`,
                          run: handleDeleteSourceZip,
                        })
                      }
                      className="min-h-[38px] px-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-900/50 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {sourceArchiveBusy === 'delete' ? 'Deleting...' : 'Delete Source ZIP'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(sourceArchiveBusy)}
                    onClick={() => void handleGenerateSourceZip()}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#007A33] hover:bg-[#006128] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileArchive className="w-3.5 h-3.5" />
                    {sourceArchiveBusy === 'generate' ? 'Building ZIP...' : 'Build Source ZIP'}
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">
                Protected strictly for Super Admins. Excludes private <code className="font-mono">.env</code> secrets, keystores, <code className="font-mono">node_modules</code>, and build caches. Optional Supabase Storage backup uses migration <code className="font-mono">008_source_archive_storage.sql</code>.
              </p>
            </div>
          </div>
        )}

        {/* Workspace Scope Bar (Super Admin taps any Department & ND to view only its data; ND Admins stay locked to their scope) */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-emerald-200/80 dark:border-[#222D34] p-3.5 sm:p-4 space-y-3 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 flex items-center justify-center shrink-0 overflow-hidden">
                <TransparentLogo
                  src={resolveBrandLogoUrl(activeWorkspaceDept?.logo_url)}
                  alt={activeWorkspaceDept?.name || 'All Departments'}
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#00843D] dark:text-[#00A884]">
                  Active Workspace Scope
                </p>
                <p className="text-xs sm:text-sm font-bold text-[#0B2348] dark:text-white truncate">
                  {workspaceDeptId === 'all' ? 'All Departments' : activeWorkspaceDept?.name || 'Computer Science'} ·{' '}
                  {workspaceLevel === 'All' ? 'ND 1 & ND 2' : workspaceLevel}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isSuperAdmin ? (
                <>
                  <select
                    aria-label="Filter workspace department"
                    value={workspaceDeptId}
                    onChange={(e) => setWorkspaceDeptId(e.target.value)}
                    className="min-h-[38px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] border border-slate-200 dark:border-[#2A3942] text-xs font-semibold text-slate-900 dark:text-[#E9EDEF]"
                  >
                    <option value="all">All Departments</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                  <div className="inline-flex rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] p-1 border border-slate-200 dark:border-[#2A3942]" role="group" aria-label="Filter workspace ND level">
                    {(['All', 'ND 1', 'ND 2'] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setWorkspaceLevel(lvl)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                          workspaceLevel === lvl
                            ? 'bg-[#00843D] text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                  {(workspaceDeptId !== 'all' || workspaceLevel !== 'All') && (
                    <button
                      type="button"
                      onClick={() => {
                        setWorkspaceDeptId('all');
                        setWorkspaceLevel('All');
                      }}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-[#2A3942] text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#202C33] cursor-pointer"
                    >
                      Show All
                    </button>
                  )}
                </>
              ) : (
                <span className="px-3 py-1.5 rounded-xl bg-[#E7F8ED] dark:bg-[#005C4B] text-[#006B2E] dark:text-white text-xs font-bold">
                  Locked to {currentUser.department || 'Computer Science'} · {currentUser.programme_level || 'ND 2'}
                </span>
              )}
            </div>
          </div>

          {isSuperAdmin && departments.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-[#222D34] flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick tap departments">
              <button
                type="button"
                onClick={() => setWorkspaceDeptId('all')}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  workspaceDeptId === 'all'
                    ? 'bg-[#00843D] text-white shadow-2xs'
                    : 'bg-[#F4F6F8] dark:bg-[#202C33] text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-[#2A3942]'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>All Departments</span>
              </button>
              {departments.map((dept) => {
                const selected = workspaceDeptId === dept.id;
                return (
                  <button
                    key={dept.id}
                    type="button"
                    onClick={() => setWorkspaceDeptId(dept.id)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      selected
                        ? 'bg-[#00843D] text-white shadow-2xs'
                        : 'bg-[#F4F6F8] dark:bg-[#202C33] text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-[#2A3942]'
                    }`}
                  >
                    <TransparentLogo
                      src={resolveBrandLogoUrl(dept.logo_url)}
                      alt=""
                      className="w-4 h-4 object-contain shrink-0"
                    />
                    <span>{dept.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Admin Sub-tabs */}
        <div className="flex flex-wrap gap-2">
          {adminTabs.map((tab) => {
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
                    ? 'bg-[#00843D] dark:bg-[#00A884] text-white shadow-xs'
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
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <p className="text-xs text-slate-500">Scoped Members</p>
                <p className="text-2xl font-bold text-[#0B2348] dark:text-white mt-1 tabular-nums">{scopedUsers.length}</p>
                <p className="text-[10px] text-slate-400 mt-0.5 truncate">
                  {activeWorkspaceDept ? activeWorkspaceDept.code : 'All Depts'} · {workspaceLevel}
                </p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <p className="text-xs text-slate-500">Pending Approvals</p>
                <p className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">
                  {scopedUsers.filter((u) => u.account_status === 'pending').length}
                </p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <p className="text-xs text-slate-500">Active Groups</p>
                <p className="text-2xl font-bold text-[#087A45] mt-1 tabular-nums">{scopedGroups.length}</p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <p className="text-xs text-slate-500">Documents</p>
                <p className="text-2xl font-bold text-[#0B2348] dark:text-white mt-1 tabular-nums">{scopedDocs.length}</p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 col-span-2 sm:col-span-1">
                <p className="text-xs text-slate-500">Open Reports</p>
                <p className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
                  {scopedReports.filter((r) => r.report_status === 'open').length}
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">
                  Registered Users &amp; ND Admins ({filteredUsers.length})
                </h3>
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

              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
                {filteredUsers.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500">
                    No members found in the current Department / ND filter.
                  </p>
                ) : (
                  filteredUsers.map((u) => {
                    const highest = getHighestRole(u.roles);
                    const uDept = (u.department_id && deptById.get(u.department_id)?.name) || u.department || 'Computer Science';
                    const uLevel = u.programme_level || 'ND 2';
                    return (
                      <div key={u.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar src={u.avatar_url} name={u.full_name} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">{u.full_name}</p>
                            <p className="text-[11px] text-slate-500 font-mono truncate">
                              {u.serial_number ? `#${u.serial_number} · ` : ''}
                              {formatDisplayAdmission(u.admission_number)} · {uDept} ({uLevel}) · {getRoleDisplayLabel(highest)} · {u.account_status}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditUserModal(u)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0B2348] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Edit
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
                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  disabled={highest === 'super_admin' && superAdminCount <= 1}
                                  onClick={() =>
                                    setConfirmAction({
                                      label:
                                        highest === 'super_admin'
                                          ? `Revoke Super Admin role from ${u.full_name}?`
                                          : `Promote ${u.full_name} to SUPER ADMIN with FULL college-wide access?`,
                                      run: () => toggleSuperAdminRole(u),
                                    })
                                  }
                                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 ${
                                    highest === 'super_admin'
                                      ? 'border border-amber-300 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30'
                                      : 'bg-amber-500 hover:bg-amber-600 text-[#052E16]'
                                  }`}
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  {highest === 'super_admin' ? 'Revoke Super Admin' : 'Make Super Admin'}
                                </button>
                              )}
                              {isSuperAdmin && highest !== 'super_admin' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmAction({
                                        label: u.roles.includes('admin')
                                          ? `Revoke ${uLevel} Admin role from ${u.full_name}?`
                                          : `Make ${u.full_name} an Admin for ${uDept} (${uLevel})?`,
                                        run: () => toggleAdminRole(u),
                                      })
                                    }
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3942] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <ShieldCheck className="w-3.5 h-3.5 text-[#087A45] dark:text-[#00A884]" />
                                    {u.roles.includes('admin') ? 'Revoke Admin' : `Make ${uLevel} Admin`}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmAction({
                                        label: `PERMANENTLY DELETE ${u.full_name}'s account? They will be able to create a fresh account afterwards.`,
                                        run: () => handleDeleteUserAccount(u),
                                      })
                                    }
                                    className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" /> Delete
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {(() => {
              const moderationReports = scopedReports.filter((r) => !isFeedbackReportReason(r.reason));
              const feedbackItems = scopedReports.filter((r) => isFeedbackReportReason(r.reason));
              return (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <h3 className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-red-600" /> Moderation Reports ({moderationReports.length})
                    </h3>
                    {moderationReports.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No moderation reports for the selected Department / ND filter.
                      </p>
                    ) : (
                      <div className="space-y-2.5 max-h-64 overflow-y-auto">
                        {moderationReports.map((r) => (
                          <div key={r.id} className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-xs space-y-1.5">
                            <div className="flex justify-between gap-2">
                              <span className="font-bold">{r.reason}</span>
                              <span className="capitalize text-slate-500">{r.report_status}</span>
                            </div>
                            {r.details && (
                              <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-3">{r.details}</p>
                            )}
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

                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <h3 className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[#087A45]" /> User Feedback ({feedbackItems.length})
                    </h3>
                    {feedbackItems.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No user feedback submitted for the selected Department / ND filter yet.
                      </p>
                    ) : (
                      <div className="space-y-2.5 max-h-64 overflow-y-auto">
                        {feedbackItems.map((r) => {
                          const parsed = parseFeedbackReportReason(r.reason);
                          return (
                            <div key={r.id} className="p-3 rounded-xl bg-emerald-50/70 dark:bg-slate-800 text-xs space-y-1.5 border border-emerald-100 dark:border-slate-700">
                              <div className="flex justify-between gap-2">
                                <span className="font-bold text-[#006B2E] dark:text-emerald-300">
                                  {parsed.category}
                                  {parsed.rating ? ` · ${parsed.rating}/5★` : ''}
                                </span>
                                <span className="capitalize text-slate-500">{r.report_status}</span>
                              </div>
                              <p className="text-[11px] text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">
                                {r.details}
                              </p>
                              {r.report_status === 'open' && (
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void resolveReport(r.id, 'resolved')}
                                    className="px-2.5 py-1 rounded-lg bg-[#087A45] text-white font-semibold cursor-pointer"
                                  >
                                    Mark Reviewed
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
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 space-y-3">
                    <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" /> Admin Audit Trail ({scopedAuditLogs.length})
                    </h3>
                {scopedAuditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No administrative actions logged for the selected Department / ND filter.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                    {scopedAuditLogs.map((l) => (
                      <div key={l.id} className="flex justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-[#222D34]">
                        <span className="font-mono text-[#0B2348] dark:text-[#E9EDEF]">{l.action}</span>
                        <span className="text-slate-500 dark:text-[#8696A0]">{new Date(l.created_at).toLocaleDateString()}</span>
                      </div>
                    ))}
                    </div>
                  )}
                </div>
              </div>
              );
            })()}
          </>
        )}

        {/* TAB: DEPARTMENTS & DYNAMIC LOGOS (Super Admin Only) */}
        {subTab === 'departments' && isSuperAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form
              onSubmit={handleCreateDepartment}
              className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-5 space-y-4"
            >
              <div>
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#00843D]" /> Add New Department
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#8696A0] mt-0.5">
                  Each department automatically includes isolated ND 1 &amp; ND 2 portals and updates the app logo &amp; header title when its members log in.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <div className="w-16 h-16 flex items-center justify-center overflow-hidden shrink-0">
                  <TransparentLogo
                    src={resolveBrandLogoUrl(deptLogoUrl)}
                    alt="Department Logo Preview"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => deptLogoInputRef.current?.click()}
                    disabled={uploadingDeptLogo}
                    className="px-3 py-2 rounded-xl bg-[#E7F8ED] text-[#006B2E] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {uploadingDeptLogo ? 'Uploading Logo...' : 'Upload Department Logo'}
                  </button>
                  <p className="text-[11px] text-slate-500">PNG/JPG badge (optional — defaults to ZACAST crest)</p>
                  <input
                    ref={deptLogoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadDeptLogoFile(f, 'create');
                    }}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Department Name *</label>
                <input
                  type="text"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                  placeholder="e.g. Science Laboratory Technology"
                  required
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-sm text-slate-900 dark:text-[#E9EDEF]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Department Code *</label>
                  <input
                    type="text"
                    value={deptCode}
                    onChange={(e) => setDeptCode(e.target.value.toUpperCase())}
                    placeholder="e.g. SLT"
                    required
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-sm font-mono uppercase text-slate-900 dark:text-[#E9EDEF]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Brand Accent Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={deptColor}
                      onChange={(e) => setDeptColor(e.target.value)}
                      className="w-12 h-[42px] rounded-xl border-0 bg-transparent cursor-pointer"
                    />
                    <span className="text-xs font-mono text-slate-600 dark:text-slate-300">{deptColor}</span>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingDept}
                className="w-full min-h-[44px] rounded-xl bg-[#00843D] hover:bg-[#006B2E] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {savingDept ? 'Saving Department...' : 'Create Department (ND 1 & ND 2)'}
              </button>
            </form>

            <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">
                College Departments ({departments.length})
              </h3>
              <div className="space-y-3 max-h-[500px] overflow-y-auto">
                {departments.map((dept) => {
                  const deptUsers = users.filter((u) =>
                    isSameDepartment(dept.id, dept.name, u.department_id, u.department || 'Computer Science')
                  );
                  const nd1Count = deptUsers.filter((u) => u.programme_level === 'ND 1').length;
                  const nd2Count = deptUsers.filter((u) => (u.programme_level || 'ND 2') === 'ND 2').length;
                  const isDeptSelected = workspaceDeptId === dept.id;

                  return (
                    <div
                      key={dept.id}
                      onClick={() => {
                        setWorkspaceDeptId(dept.id);
                        setSubTab('users');
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setWorkspaceDeptId(dept.id);
                          setSubTab('users');
                        }
                      }}
                      className={`rounded-xl border p-3.5 space-y-2.5 cursor-pointer transition-colors ${
                        isDeptSelected
                          ? 'bg-[#E7F8ED]/80 dark:bg-[#133827] border-[#00843D] dark:border-[#00A884]'
                          : 'bg-[#F4F6F8] dark:bg-[#202C33] border-slate-200/70 dark:border-[#2A3942] hover:border-[#00843D]/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 shrink-0 flex items-center justify-center overflow-hidden">
                            <TransparentLogo
                              src={resolveBrandLogoUrl(dept.logo_url)}
                              alt={dept.name}
                              className="w-full h-full object-contain"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] truncate">
                                {dept.name} <span className="text-xs font-mono text-[#00843D]">({dept.code})</span>
                              </p>
                              {isDeptSelected && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#00843D] text-white">
                                  Active
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-[#8696A0]">
                              ND 1: {nd1Count} member(s) · ND 2: {nd2Count} member(s)
                            </p>
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDept(dept);
                              setEditDeptName(dept.name);
                              setEditDeptCode(dept.code);
                              setEditDeptColor(dept.primary_color || '#00843D');
                              setEditDeptLogoUrl(dept.logo_url || '/zacast-logo.png');
                            }}
                            aria-label={`Edit ${dept.name}`}
                            className="p-2 rounded-lg bg-white dark:bg-[#111B21] text-slate-700 dark:text-slate-200 hover:text-[#00843D] cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {dept.id !== 'default-cs' && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmAction({
                                  label: `Delete department "${dept.name}"? Existing profiles will stay unlinked until reassigned.`,
                                  run: () => handleDeleteDepartment(dept),
                                })
                              }
                              aria-label={`Delete ${dept.name}`}
                              className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => {
                            setWorkspaceDeptId(dept.id);
                            setWorkspaceLevel('All');
                            setSubTab('users');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#2A3942] text-[#0B2348] dark:text-white text-[11px] font-bold cursor-pointer"
                        >
                          View All ({deptUsers.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setWorkspaceDeptId(dept.id);
                            setWorkspaceLevel('ND 1');
                            setSubTab('users');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#E7F8ED] text-[#006B2E] text-[11px] font-bold cursor-pointer"
                        >
                          Manage ND 1
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setWorkspaceDeptId(dept.id);
                            setWorkspaceLevel('ND 2');
                            setSubTab('users');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#00843D] text-white text-[11px] font-bold cursor-pointer"
                        >
                          Manage ND 2
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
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
                  Every Lecturer belongs strictly to ONE Department and ONE ND level (ND 1 OR ND 2) so ND 1 and ND 2 lecturers stay separated.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Department *</label>
                  <select
                    value={newLecDeptId}
                    onChange={(e) => setNewLecDeptId(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-xs sm:text-sm text-slate-900 dark:text-[#E9EDEF]"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">ND Level *</label>
                  <select
                    value={newLecLevel}
                    onChange={(e) => setNewLecLevel(e.target.value as 'ND 1' | 'ND 2')}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-xs sm:text-sm text-slate-900 dark:text-[#E9EDEF]"
                  >
                    <option value="ND 1">ND 1 Lecturers</option>
                    <option value="ND 2">ND 2 Lecturers</option>
                  </select>
                </div>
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">
                  Created Lecturer Access Codes ({scopedLecturerInvites.length})
                </h3>
                <div className="inline-flex rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] p-1">
                  {(['All', 'ND 1', 'ND 2'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => {
                        setLecturerLevelFilter(lvl);
                        setWorkspaceLevel(lvl);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        lecturerLevelFilter === lvl
                          ? 'bg-[#00843D] text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {lvl === 'All' ? 'All' : `${lvl} Lecturers`}
                    </button>
                  ))}
                </div>
              </div>
              {scopedLecturerInvites.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-[#8696A0]">
                  No lecturer access codes match the current Department / ND workspace.
                </p>
              ) : (
                <div className="space-y-3 max-h-[500px] overflow-y-auto">
                  {scopedLecturerInvites.map((inv) => {
                    const invDeptName =
                      (inv.department_id && deptById.get(inv.department_id)?.name) || 'Computer Science';
                    const invLevel = normalizeStrictProgrammeLevel(inv.programme_level);
                    return (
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
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                                {invDeptName} · {invLevel}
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
                            href={buildLecturerShareLink(inv.full_name, inv.staff_code, inv.department_id, invLevel)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 rounded-lg text-[11px] text-[#0B2348] dark:text-[#53BDEB] inline-flex items-center gap-1 hover:underline"
                          >
                            <Link2 className="w-3.5 h-3.5" /> Preview
                          </a>
                        </div>
                      </div>
                    );
                  })}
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
                  Computer Science ND 2 Official Roster (215 Students)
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
                <Upload className="w-4 h-4 text-[#087A45]" /> Upload Official ZACAST STUDENT CONNECT APK
              </h3>
              <p className="text-xs text-slate-500">
                Upload the compiled Android `.apk` here so students across all departments can download and share the official app directly inside Profile &amp; Docs.
              </p>

              <div>
                <label className="block text-xs font-semibold mb-1">Version Number *</label>
                <input
                  type="text"
                  value={apkVersion}
                  onChange={(e) => setApkVersion(e.target.value)}
                  placeholder="e.g. 2.0.0"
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

        {/* TAB: SUPER ADMIN FEATURE TESTER */}
        {subTab === 'tester' && isSuperAdmin && (
          <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-[#00843D]" /> Super Admin Live Feature Tester
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#8696A0] mt-0.5">
                  Run real diagnostics on Database 005, Department/ND Isolation, Notifications, Permissions, Storage, Lecturer RPC, Offline Chat Cache, and AI Voice TTS.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Select AI Voice for TTS Test"
                  value={testVoicePreset}
                  onChange={(e) => setTestVoicePreset(e.target.value as AIVoicePreset)}
                  className="min-h-[38px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-xs font-semibold"
                >
                  {AI_VOICE_PRESETS.map((v) => (
                    <option key={v.id} value={v.id}>
                      Voice: {v.label} ({v.tone})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleRunAllTests()}
                  disabled={runningAllTests}
                  className="min-h-[38px] px-4 rounded-xl bg-[#00843D] hover:bg-[#006B2E] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {runningAllTests ? 'Running All Tests...' : 'Run All Tests'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {testResults.map((item) => {
                const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
                  db: Database,
                  isolation: Building2,
                  notifications: Bell,
                  permissions: Mic,
                  storage: HardDrive,
                  lecturer_rpc: BookOpen,
                  offline_cache: Activity,
                  ai_voice: Sparkles,
                };
                const Icon = iconMap[item.id] || FlaskConical;

                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 ${
                      item.status === 'pass'
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900'
                        : item.status === 'warn'
                          ? 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900'
                          : item.status === 'fail'
                            ? 'bg-red-50/70 dark:bg-red-950/20 border-red-200 dark:border-red-900'
                            : 'bg-[#F4F6F8] dark:bg-[#202C33] border-slate-200 dark:border-[#2A3942]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 text-[#00843D] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#0B2348] dark:text-[#E9EDEF]">{item.label}</p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 break-words">
                            {item.detail}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center gap-1.5">
                        {item.status === 'pass' && <CheckCircle2 className="w-4 h-4 text-[#00843D]" />}
                        {item.status === 'fail' && <XCircle className="w-4 h-4 text-red-600" />}
                        {item.status === 'warn' && <ShieldAlert className="w-4 h-4 text-amber-600" />}
                        {typeof item.durationMs === 'number' && (
                          <span className="text-[10px] font-mono text-slate-500">{item.durationMs}ms</span>
                        )}
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void runSingleTest(item.id)}
                        disabled={item.status === 'running' || runningAllTests}
                        className="px-3 py-1.5 rounded-lg bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#2A3942] text-[11px] font-bold text-[#006B2E] dark:text-[#00A884] cursor-pointer disabled:opacity-50"
                      >
                        {item.status === 'running' ? 'Testing...' : 'Test Feature'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Edit Department Modal */}
      {editingDept && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveEditedDept}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-bold text-[#0B2348] dark:text-white">Edit Department &amp; Logo</h4>
              <button
                type="button"
                onClick={() => setEditingDept(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div className="w-14 h-14 overflow-hidden shrink-0 flex items-center justify-center">
                <TransparentLogo
                  src={resolveBrandLogoUrl(editDeptLogoUrl)}
                  alt="Department Logo"
                  className="w-full h-full object-contain"
                />
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => editDeptLogoInputRef.current?.click()}
                  disabled={uploadingDeptLogo}
                  className="px-3 py-1.5 rounded-xl bg-[#E7F8ED] text-[#006B2E] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  {uploadingDeptLogo ? 'Uploading...' : 'Change Logo'}
                </button>
                <input
                  ref={editDeptLogoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadDeptLogoFile(f, 'edit');
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Department Name *</label>
              <input
                type="text"
                value={editDeptName}
                onChange={(e) => setEditDeptName(e.target.value)}
                required
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Code *</label>
                <input
                  type="text"
                  value={editDeptCode}
                  onChange={(e) => setEditDeptCode(e.target.value.toUpperCase())}
                  required
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Primary Color</label>
                <input
                  type="color"
                  value={editDeptColor}
                  onChange={(e) => setEditDeptColor(e.target.value)}
                  className="w-full h-[40px] rounded-xl bg-transparent cursor-pointer"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingDept}
              className="w-full min-h-[44px] rounded-xl bg-[#00843D] hover:bg-[#006B2E] disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
            >
              {savingDept ? 'Saving...' : 'Save Department Changes'}
            </button>
          </form>
        </div>
      )}

      {/* Edit Registered User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveUserEdit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-3.5 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-bold text-[#0B2348] dark:text-white">Edit Member Profile</h4>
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
                <p>Tap the camera icon to upload or replace this member&apos;s photo.</p>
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

            {isSuperAdmin && (
              <div>
                <label className="block text-xs font-semibold mb-1">Department</label>
                <select
                  value={editDeptId}
                  onChange={(e) => setEditDeptId(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              </div>
            )}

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
                {isSuperAdmin ? (
                  <select
                    value={editLevel}
                    onChange={(e) => setEditLevel(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm"
                  >
                    <option value="ND 2">ND 2</option>
                    <option value="ND 1">ND 1</option>
                  </select>
                ) : (
                  <div className="w-full min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold text-slate-600 dark:text-slate-300 flex items-center">
                    {normalizeStrictProgrammeLevel(currentUser.programme_level)}
                  </div>
                )}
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
