import { createClient } from '@supabase/supabase-js';
import type { AppRole, DepartmentRecord, Profile } from '../types/database';
import { extractSupabaseErrorMessage, isNetworkConnectivityError } from './validation';

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://oprqtnzmufyhibapolxr.supabase.co';

export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_o-xCBLbCx0GWF7UVMczi1A_2ogBsMvq';

export const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY || '';

function resolveRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (typeof URL !== 'undefined' && input instanceof URL) return input.toString();
  if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
  return String(input || '');
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return globalThis.fetch(input, init);
  }
  const controller = new AbortController();
  const externalSignal = init?.signal;
  let abortedExternally = false;
  const onExternalAbort = () => {
    abortedExternally = true;
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await globalThis.fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted && !abortedExternally) {
      const timeoutError = new Error('Request timed out on slow network.');
      timeoutError.name = 'AbortError';
      throw timeoutError;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function resilientSupabaseFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const url = resolveRequestUrl(input);
  const method = (
    init?.method ||
    (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
  ).toUpperCase();

  const isStorage = url.includes('/storage/v1/object/');
  const timeoutMs = isStorage ? 60_000 : 20_000;
  const canRetryTransient =
    method === 'GET' ||
    method === 'HEAD' ||
    url.includes('/auth/v1/') ||
    url.includes('/rest/v1/rpc/');

  try {
    return await fetchWithTimeout(input, init, timeoutMs);
  } catch (firstErr) {
    if (
      canRetryTransient &&
      !(init?.signal?.aborted) &&
      (typeof navigator === 'undefined' || navigator.onLine !== false) &&
      isNetworkConnectivityError(firstErr)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 450));
      return await fetchWithTimeout(input, init, timeoutMs);
    }
    throw firstErr;
  }
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  global: {
    fetch: resilientSupabaseFetch,
  },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: 'zacast-cs-connect-auth',
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});

export function normalizeAdmissionNumber(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toLowerCase();
}

export function admissionToAuthEmail(admissionNumber: string): string {
  const safe = normalizeAdmissionNumber(admissionNumber).replace(/[^a-z0-9._-]/g, '-');
  return `${safe}@students.zacast.edu.ng`;
}

export function nameToFallbackAuthEmail(fullName: string): string {
  const slug = fullName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 32) || 'student';
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${slug}.${suffix}@students.zacast.edu.ng`;
}

export function validateRegistrationFields(input: {
  fullName: string;
  admissionNumber?: string;
  phoneNumber: string;
  password: string;
  email?: string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const trimmedName = input.fullName.trim();
  if (trimmedName.length < 3) {
    errors.fullName = 'Enter your full name (at least 3 characters).';
  } else if (trimmedName.length > 80) {
    errors.fullName = 'Full name cannot exceed 80 characters.';
  }

  const rawAdm = (input.admissionNumber || '').trim();
  if (rawAdm.length > 0) {
    const adm = normalizeAdmissionNumber(rawAdm);
    if (adm.length < 4 || adm.length > 30) {
      errors.admissionNumber = 'Admission number must be 4 to 30 characters (or leave blank).';
    }
  }

  const digits = input.phoneNumber.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    errors.phoneNumber = 'Enter a valid WhatsApp / phone number (10–15 digits).';
  }
  if (input.password.length < 8) {
    errors.password = 'Password must be at least 8 characters long.';
  }
  if (input.email && input.email.trim().length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    errors.email = 'Enter a valid Gmail or email address.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export async function resolveLoginIdentity(identifier: string): Promise<{
  ok: boolean;
  email?: string;
  account_status?: string;
  ambiguous?: boolean;
  error?: string;
}> {
  const cleaned = identifier.trim();
  if (cleaned.length < 2) {
    return { ok: false, error: 'Enter your full name, admission number, or Gmail.' };
  }

  // Direct email/Gmail sign-in skips extra lookup hops
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
    return { ok: true, email: cleaned.toLowerCase() };
  }

  // Fast single-hop RPC works across Android APK, static PWA, and dev preview
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('resolve_login_handle', {
      p_identifier: cleaned,
    });
    if (!rpcError && rpcData && typeof rpcData.ok === 'boolean') {
      return rpcData;
    }
    if (rpcError && isNetworkConnectivityError(rpcError)) {
      return {
        ok: false,
        error: extractSupabaseErrorMessage(rpcError),
      };
    }
  } catch (err) {
    if (isNetworkConnectivityError(err)) {
      return {
        ok: false,
        error: extractSupabaseErrorMessage(err),
      };
    }
  }

  // Fallback to Supabase Edge Function if RPC is unavailable
  try {
    const { data, error } = await supabase.functions.invoke('resolve-login-identity', {
      body: { identifier: cleaned },
    });
    if (!error && data && typeof data.ok === 'boolean') {
      return data;
    }
  } catch {
    // Fallback below
  }

  // Optional same-origin Express proxy fallback when running locally on port 3000
  const isNativeCapacitor =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
  if (!isNativeCapacitor && typeof window !== 'undefined' && window.location.protocol !== 'capacitor:') {
    try {
      const res = await fetchWithTimeout(
        '/api/auth/resolve-identity',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: cleaned }),
        },
        6_000
      );
      if (res.ok || res.status === 404 || res.status === 409 || res.status === 429) {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const json = await res.json();
          if (json && typeof json.ok === 'boolean') return json;
        }
      }
    } catch {
      // Ignore on static builds
    }
  }

  return {
    ok: false,
    error: 'Unable to reach ZACAST login servers right now. Check your internet connection and try again.',
  };
}

export function getHighestRole(roles: AppRole[]): AppRole {
  if (roles.includes('super_admin')) return 'super_admin';
  if (roles.includes('admin')) return 'admin';
  return 'user';
}

export function getRoleDisplayLabel(
  globalRole: AppRole,
  groupRole?: 'leader' | 'member' | null,
  isLecturer?: boolean
): string {
  if (globalRole === 'super_admin') return isLecturer ? 'Super Admin · Lecturer' : 'Super Admin';
  if (globalRole === 'admin') return isLecturer ? 'Lecturer · Admin' : 'Admin';
  if (isLecturer) return 'Lecturer';
  if (groupRole === 'leader') return 'Group Leader';
  return 'Member';
}

export async function verifyLecturerPortalLogin(
  fullName: string,
  staffCode: string,
  departmentId?: string | null,
  programmeLevel?: string | null
): Promise<{
  ok: boolean;
  claimed?: boolean;
  auth_email?: string;
  lecturer_name?: string;
  staff_code?: string;
  email?: string | null;
  department_id?: string | null;
  department_name?: string | null;
  programme_level?: string | null;
  courses_taught?: string[];
  error?: string;
}> {
  const payload: Record<string, unknown> = {
    p_name: fullName.trim(),
    p_code: staffCode.trim(),
  };
  if (departmentId !== undefined) payload.p_department_id = departmentId || null;
  if (programmeLevel !== undefined) payload.p_programme_level = programmeLevel || null;

  const { data, error } = await supabase.rpc('verify_lecturer_login', payload);
  if (error) {
    // Graceful fallback if DB migration 005 hasn't been executed yet
    if (error.message?.includes('verify_lecturer_login') || error.code === 'PGRST202') {
      const { data: legacyData, error: legacyErr } = await supabase.rpc('verify_lecturer_login', {
        p_name: fullName.trim(),
        p_code: staffCode.trim(),
      });
      if (!legacyErr && legacyData) return legacyData;
    }
    return {
      ok: false,
      error: 'Lecturer portal RPC unavailable. Run SQL migrations 004 & 005 in Supabase SQL Editor.',
    };
  }
  return data;
}

export async function claimLecturerPortalInvite(
  fullName: string,
  staffCode: string,
  departmentId?: string | null,
  programmeLevel?: string | null
): Promise<{
  ok: boolean;
  lecturer_name?: string;
  department_id?: string | null;
  department_name?: string | null;
  programme_level?: string | null;
  courses_taught?: string[];
  error?: string;
}> {
  const payload: Record<string, unknown> = {
    p_name: fullName.trim(),
    p_code: staffCode.trim(),
  };
  if (departmentId !== undefined) payload.p_department_id = departmentId || null;
  if (programmeLevel !== undefined) payload.p_programme_level = programmeLevel || null;

  const { data, error } = await supabase.rpc('claim_lecturer_invite', payload);
  if (error) {
    if (error.code === 'PGRST202') {
      const { data: legacyData, error: legacyErr } = await supabase.rpc('claim_lecturer_invite', {
        p_name: fullName.trim(),
        p_code: staffCode.trim(),
      });
      if (!legacyErr && legacyData) return legacyData;
    }
    return { ok: false, error: error.message };
  }
  return data;
}

export async function resetLecturerPasswordByCode(
  fullName: string,
  staffCode: string,
  newPassword: string
): Promise<{ ok: boolean; auth_email?: string; error?: string }> {
  const { data, error } = await supabase.rpc('reset_lecturer_password_by_code', {
    p_name: fullName.trim(),
    p_code: staffCode.trim(),
    p_new_password: newPassword,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return data;
}

export async function superAdminDeleteUser(targetUserId: string): Promise<{
  ok: boolean;
  deleted_name?: string;
  deleted_admission_number?: string;
  error?: string;
}> {
  const { data, error } = await supabase.rpc('super_admin_delete_user', {
    p_target_user_id: targetUserId,
  });
  if (error) {
    return {
      ok: false,
      error: error.message || 'Failed to delete user. Ensure migration 004 is applied in Supabase SQL Editor.',
    };
  }
  return data;
}

export function buildLecturerShareLink(
  fullName: string,
  staffCode: string,
  departmentId?: string | null,
  programmeLevel?: string | null
): string {
  const baseUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://useemaipaint-pixel.github.io/ZACAST-CS-CONNECT/';
  const params = new URLSearchParams({
    portal: 'lecturer',
    name: fullName.trim(),
    code: staffCode.trim().toUpperCase(),
  });
  if (departmentId && departmentId !== 'default-cs') {
    params.set('dept', departmentId);
  }
  if (programmeLevel === 'ND 1' || programmeLevel === 'ND 2') {
    params.set('level', programmeLevel);
  }
  return `${baseUrl}?${params.toString()}`;
}

export function normalizeStrictProgrammeLevel(level?: string | null): 'ND 1' | 'ND 2' {
  const clean = (level || '').trim().toUpperCase();
  if (clean === 'ND 1' || clean === 'ND1') return 'ND 1';
  return 'ND 2';
}

export function isSameDepartment(
  aDeptId?: string | null,
  aDeptName?: string | null,
  bDeptId?: string | null,
  bDeptName?: string | null
): boolean {
  const aValid = Boolean(aDeptId && aDeptId !== 'default-cs');
  const bValid = Boolean(bDeptId && bDeptId !== 'default-cs');
  if (aValid && bValid) {
    return aDeptId === bDeptId;
  }
  const aName = (aDeptName || 'Computer Science').trim().toLowerCase();
  const bName = (bDeptName || 'Computer Science').trim().toLowerCase();
  return aName === bName;
}

export function isProfileInUserScope(
  viewer: Pick<Profile, 'id' | 'department_id' | 'department' | 'programme_level'>,
  peer: Pick<Profile, 'id' | 'department_id' | 'department' | 'programme_level'>,
  globalRole: AppRole
): boolean {
  if (globalRole === 'super_admin' || peer.id === viewer.id) return true;
  if (!isSameDepartment(viewer.department_id, viewer.department, peer.department_id, peer.department)) {
    return false;
  }
  return normalizeStrictProgrammeLevel(viewer.programme_level) === normalizeStrictProgrammeLevel(peer.programme_level);
}

export function isEntityVisibleToUser(
  viewer: Pick<Profile, 'department_id' | 'department' | 'programme_level'>,
  globalRole: AppRole,
  entity: { department_id?: string | null; programme_level?: string | null },
  options?: { allowNullDeptBroadcast?: boolean }
): boolean {
  if (globalRole === 'super_admin') return true;
  const viewerDeptId = viewer.department_id && viewer.department_id !== 'default-cs' ? viewer.department_id : null;
  if (entity.department_id) {
    if (viewerDeptId) {
      if (entity.department_id !== viewerDeptId) return false;
    } else if (viewer.department && viewer.department.toLowerCase() !== 'computer science') {
      return false;
    }
  } else if (!options?.allowNullDeptBroadcast) {
    if (viewer.department && viewer.department.toLowerCase() !== 'computer science') {
      return false;
    }
  }

  const rawLvl = (entity.programme_level || 'ND 2').trim();
  if (rawLvl === 'All') return true;
  return normalizeStrictProgrammeLevel(viewer.programme_level) === normalizeStrictProgrammeLevel(rawLvl);
}

export async function enrollScopeInGroup(params: {
  groupId: string;
  departmentId?: string | null;
  programmeLevel: 'ND 1' | 'ND 2' | 'All';
  adminUserIds?: string[];
  autoAddMembers?: boolean;
}): Promise<{ ok: boolean; enrolled_members?: number; assigned_admins?: number; error?: string }> {
  const { data, error } = await supabase.rpc('enroll_scope_in_group', {
    p_group_id: params.groupId,
    p_department_id: params.departmentId && params.departmentId !== 'default-cs' ? params.departmentId : null,
    p_programme_level: params.programmeLevel,
    p_admin_user_ids: params.adminUserIds || [],
    p_auto_add_members: params.autoAddMembers ?? true,
  });
  if (error) {
    return {
      ok: false,
      error: error.message || 'Could not enroll group scope. Ensure SQL migration 006 is applied.',
    };
  }
  return data;
}

export async function setGroupAdminRole(params: {
  groupId: string;
  userId: string;
  isAdmin: boolean;
}): Promise<{ ok: boolean; group_role?: 'leader' | 'member'; error?: string }> {
  const { data, error } = await supabase.rpc('set_group_admin_role', {
    p_group_id: params.groupId,
    p_user_id: params.userId,
    p_is_admin: params.isAdmin,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return data;
}

export interface StoredDepartmentSelection {
  departmentId: string;
  departmentName: string;
  departmentCode: string;
  departmentLogoUrl: string | null;
  programmeLevel: 'ND 1' | 'ND 2';
}

const DEPT_SELECTION_KEY = 'zacast-selected-department-level-v1';

export function getDefaultZacastLogoUrl(): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}zacast-logo.png`;
}

export function resolveBrandLogoUrl(logoUrl?: string | null): string {
  const fallback = getDefaultZacastLogoUrl();
  const trimmed = (logoUrl || '').trim();
  if (!trimmed) return fallback;
  if (
    trimmed === '/zacast-logo.png' ||
    trimmed === 'zacast-logo.png' ||
    trimmed === '/cs-logo.png' ||
    trimmed === 'cs-logo.png' ||
    trimmed.startsWith('/assets/')
  ) {
    return fallback;
  }
  if (/^(https?:|data:|blob:)/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    const base = import.meta.env.BASE_URL || '/';
    return `${base.endsWith('/') ? base : `${base}/`}${trimmed.slice(1)}`;
  }
  return trimmed;
}

export const DEFAULT_CS_DEPARTMENT: DepartmentRecord = {
  id: 'default-cs',
  name: 'Computer Science',
  code: 'CS',
  logo_url: '/zacast-logo.png',
  primary_color: '#00843D',
  is_active: true,
};

export function getDepartmentSelection(): StoredDepartmentSelection | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DEPT_SELECTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDepartmentSelection;
    if (!parsed?.departmentName || !parsed?.programmeLevel) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveDepartmentSelection(sel: StoredDepartmentSelection): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEPT_SELECTION_KEY, JSON.stringify(sel));
  } catch {
    // Ignore storage issues
  }
}

export function clearDepartmentSelection(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DEPT_SELECTION_KEY);
  } catch {
    // Ignore
  }
}

export async function fetchDepartments(): Promise<DepartmentRecord[]> {
  try {
    const { data, error } = await supabase
      .from('departments')
      .select('*')
      .eq('is_active', true)
      .order('name', { ascending: true });
    if (error || !data || data.length === 0) {
      return [DEFAULT_CS_DEPARTMENT];
    }
    return data as DepartmentRecord[];
  } catch {
    return [DEFAULT_CS_DEPARTMENT];
  }
}

export async function sendPendingStudentMessage(params: {
  departmentId?: string | null;
  programmeLevel: string;
  targetName: string;
  targetAdmissionNumber?: string;
  body: string;
}): Promise<{ ok: boolean; delivered_directly?: boolean; conversation_id?: string; error?: string }> {
  const { data, error } = await supabase.rpc('send_pending_student_message', {
    p_department_id: params.departmentId && params.departmentId !== 'default-cs' ? params.departmentId : null,
    p_programme_level: params.programmeLevel,
    p_target_name: params.targetName.trim(),
    p_target_admission: (params.targetAdmissionNumber || '').trim() || null,
    p_body: params.body.trim(),
  });
  if (error) {
    return {
      ok: false,
      error: error.message || 'Could not queue message. Ensure SQL migration 005 is applied.',
    };
  }
  return data;
}

export async function claimPendingStudentMessages(): Promise<number> {
  try {
    const { data, error } = await supabase.rpc('claim_pending_student_messages');
    if (error) return 0;
    return typeof data === 'number' ? data : 0;
  } catch {
    return 0;
  }
}

export async function updateMyAdmissionNumber(admissionNumber: string): Promise<{
  ok: boolean;
  admission_number?: string;
  claimed_messages?: number;
  error?: string;
}> {
  const { data, error } = await supabase.rpc('update_my_admission_number', {
    p_admission_number: admissionNumber.trim(),
  });
  if (error) {
    return {
      ok: false,
      error: error.message || 'Could not update admission number.',
    };
  }
  return data;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 10 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

export function formatTimeShort(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 7) {
    return d.toLocaleDateString([], { weekday: 'short' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function getAllowedDocumentExtensions(): string[] {
  return ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.png', '.jpg', '.jpeg'];
}

export function isAllowedDocumentFile(file: File): boolean {
  const allowedMimes = new Set([
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/jpeg',
    'image/png',
  ]);
  const ext = '.' + (file.name.split('.').pop()?.toLowerCase() || '');
  return (allowedMimes.has(file.type) || getAllowedDocumentExtensions().includes(ext)) && file.size <= 104_857_600;
}

export function isAllowedChatFile(file: File): boolean {
  return file.size <= 52_428_800; // 50 MB matching storage bucket limit
}

export async function triggerRemotePush(params: {
  recipientIds: string[];
  title: string;
  body: string;
  url?: string;
  notificationType?: string;
  tag?: string;
}): Promise<void> {
  if (params.recipientIds.length === 0) return;
  try {
    await supabase.functions.invoke('send-push', { body: params });
  } catch {
    // Non-blocking: push Edge Function may not have VAPID/FCM secrets configured yet
  }
}

export async function getLatestAppRelease(): Promise<{
  id: string;
  version_name: string;
  release_notes: string;
  storage_path: string;
  file_name: string;
  file_size_bytes: number | null;
  uploaded_by: string | null;
  is_active: boolean;
  download_count: number;
  created_at: string;
  public_url: string;
} | null> {
  try {
    const { data, error } = await supabase
      .from('app_releases')
      .select('*')
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    const { data: pub } = supabase.storage.from('app-releases').getPublicUrl(data.storage_path);
    return {
      ...data,
      public_url: pub.publicUrl,
    };
  } catch {
    return null;
  }
}
