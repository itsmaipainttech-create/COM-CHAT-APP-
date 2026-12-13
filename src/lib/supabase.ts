import { createClient } from '@supabase/supabase-js';
import type { AppRole } from '../types/database';

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://oprqtnzmufyhibapolxr.supabase.co';

export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_o-xCBLbCx0GWF7UVMczi1A_2ogBsMvq';

export const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY || '';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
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
    return { ok: false, error: 'Enter your admission number or full name.' };
  }

  // Try trusted backend endpoint first (proxies Edge Function / server admin)
  try {
    const res = await fetch('/api/auth/resolve-identity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: cleaned }),
    });
    if (res.ok || res.status === 404 || res.status === 409 || res.status === 429) {
      const json = await res.json();
      if (json && typeof json.ok === 'boolean') return json;
    }
  } catch {
    // Fallback below if running purely static PWA without local Express server
  }

  // Try direct Supabase Edge Function
  try {
    const { data, error } = await supabase.functions.invoke('resolve-login-identity', {
      body: { identifier: cleaned },
    });
    if (!error && data && typeof data.ok === 'boolean') {
      return data;
    }
  } catch {
    // Fallback to SECURITY DEFINER RPC
  }

  const { data: rpcData, error: rpcError } = await supabase.rpc('resolve_login_handle', {
    p_identifier: cleaned,
  });
  if (rpcError) {
    return {
      ok: false,
      error: 'Unable to reach identity lookup service. Ensure Supabase SQL migrations 001 & 002 are applied.',
    };
  }
  return rpcData;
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

export async function verifyLecturerPortalLogin(fullName: string, staffCode: string): Promise<{
  ok: boolean;
  claimed?: boolean;
  auth_email?: string;
  lecturer_name?: string;
  staff_code?: string;
  email?: string | null;
  courses_taught?: string[];
  error?: string;
}> {
  const { data, error } = await supabase.rpc('verify_lecturer_login', {
    p_name: fullName.trim(),
    p_code: staffCode.trim(),
  });
  if (error) {
    return {
      ok: false,
      error: 'Lecturer portal RPC unavailable. Run migration 004 in Supabase SQL Editor.',
    };
  }
  return data;
}

export async function claimLecturerPortalInvite(fullName: string, staffCode: string): Promise<{
  ok: boolean;
  lecturer_name?: string;
  courses_taught?: string[];
  error?: string;
}> {
  const { data, error } = await supabase.rpc('claim_lecturer_invite', {
    p_name: fullName.trim(),
    p_code: staffCode.trim(),
  });
  if (error) {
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

export function buildLecturerShareLink(fullName: string, staffCode: string): string {
  const baseUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://useemaipaint-pixel.github.io/ZACAST-CS-CONNECT/';
  const params = new URLSearchParams({
    portal: 'lecturer',
    name: fullName.trim(),
    code: staffCode.trim().toUpperCase(),
  });
  return `${baseUrl}?${params.toString()}`;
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
