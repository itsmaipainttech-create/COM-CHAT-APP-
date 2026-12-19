import { supabase } from './supabase';
import { loadAIChatHistory } from './aiAssistant';
import { loadRememberedUserName } from './aiAppContext';
import { loadFontPreferences } from './fontPreferences';
import { loadCachedChatMessages, loadCachedConversations } from './offlineChatCache';
import {
  loadDeadlines,
  loadGpaState,
  loadQuickReplies,
  loadScheduledMessages,
  loadStarredMessages,
  loadTimetableEntries,
} from './plusFeatures';
import { resolveDisplayUsername } from './usernameHelper';
import type { AppRole, Profile } from '../types/database';

export interface PersonalExportResult {
  fileName: string;
  sizeBytes: number;
  counts: {
    conversations: number;
    messages: number;
    groups: number;
    statuses: number;
    calls: number;
    notifications: number;
    localItems: number;
  };
  warnings: string[];
}

export interface FullSystemExportResult {
  fileName: string;
  sizeBytes: number;
  totalRows: number;
  tableCounts: Record<string, number>;
  warnings: string[];
}

export interface FeedbackSubmissionInput {
  user: Profile;
  category: string;
  rating: number;
  message: string;
}

export interface LocalFeedbackRecord {
  id: string;
  category: string;
  rating: number;
  message: string;
  created_at: string;
  synced: boolean;
}

const FEEDBACK_PREFIX = '[FEEDBACK]';
const LOCAL_FEEDBACK_KEY_PREFIX = 'zacast_user_feedback_v1_';

function safeSlug(raw: string): string {
  return (raw || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'user';
}

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

export function triggerJsonDownload(fileName: string, data: unknown): number {
  const jsonString = JSON.stringify(data, null, 2);
  const bytes =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(jsonString).byteLength
      : jsonString.length;

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return bytes;
  }

  try {
    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch {
    // Fallback for restricted WebViews
    try {
      const encoded = encodeURIComponent(jsonString);
      const link = document.createElement('a');
      link.href = `data:application/json;charset=utf-8,${encoded}`;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      // Ignore in headless test environments
    }
  }

  return bytes;
}

async function fetchPaginatedRows<T = Record<string, unknown>>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message?: string } | null }>,
  pageSize = 500,
  maxPages = 40
): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) {
      return { rows, error: error.message || 'Query error' };
    }
    const batch = (data || []) as T[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { rows, error: null };
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    out.push(items.slice(i, i + chunkSize));
  }
  return out;
}

/**
 * Exports all chats, media metadata, profile details, and local study tools
 * belonging strictly to the currently signed-in user (RLS-enforced).
 */
export async function exportPersonalDataBackup(
  currentUser: Profile,
  globalRole: AppRole,
  onProgress?: (label: string) => void
): Promise<PersonalExportResult> {
  const warnings: string[] = [];
  const uid = currentUser.id;

  onProgress?.('Collecting profile & preferences...');
  const [profileRes, prefsRes, rolesRes] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', uid).maybeSingle(),
    supabase.from('user_preferences').select('*').eq('user_id', uid).maybeSingle(),
    supabase.from('user_roles').select('*').eq('user_id', uid),
  ]);

  onProgress?.('Collecting your conversations & groups...');
  const [convMemberRes, groupMemberRes, statusRes, callRes, notifRes, reportRes] = await Promise.all([
    supabase.from('conversation_members').select('*').eq('user_id', uid),
    supabase.from('group_members').select('*').eq('user_id', uid),
    supabase.from('statuses').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
    supabase
      .from('calls')
      .select('*')
      .or(`caller_id.eq.${uid},callee_id.eq.${uid}`)
      .order('created_at', { ascending: false }),
    supabase
      .from('notifications')
      .select('*')
      .eq('recipient_id', uid)
      .order('created_at', { ascending: false }),
    supabase
      .from('reports')
      .select('*')
      .eq('reporter_id', uid)
      .order('created_at', { ascending: false }),
  ]);

  const convMemberships = (convMemberRes.data || []) as Array<Record<string, unknown>>;
  const convIds = Array.from(
    new Set(convMemberships.map((m) => String(m.conversation_id || '')).filter(Boolean))
  );

  const groupMemberships = (groupMemberRes.data || []) as Array<Record<string, unknown>>;
  const groupIds = Array.from(
    new Set(groupMemberships.map((m) => String(m.group_id || '')).filter(Boolean))
  );

  let conversations: Array<Record<string, unknown>> = [];
  let groups: Array<Record<string, unknown>> = [];
  const messages: Array<Record<string, unknown>> = [];
  const attachments: Array<Record<string, unknown>> = [];

  if (convIds.length > 0) {
    onProgress?.(`Exporting messages from ${convIds.length} conversation(s)...`);
    for (const batch of chunkArray(convIds, 40)) {
      const { data: convRows, error: convErr } = await supabase
        .from('conversations')
        .select('*')
        .in('id', batch);
      if (convErr) warnings.push(`conversations: ${convErr.message}`);
      else conversations = conversations.concat((convRows || []) as Array<Record<string, unknown>>);

      const msgResult = await fetchPaginatedRows<Record<string, unknown>>(
        (from, to) =>
          supabase
            .from('messages')
            .select('*')
            .in('conversation_id', batch)
            .order('created_at', { ascending: true })
            .range(from, to),
        500,
        20
      );
      if (msgResult.error) warnings.push(`messages: ${msgResult.error}`);
      messages.push(...msgResult.rows);
    }

    const msgIds = messages.map((m) => String(m.id || '')).filter(Boolean);
    for (const msgBatch of chunkArray(msgIds, 100)) {
      const { data: attRows, error: attErr } = await supabase
        .from('message_attachments')
        .select('*')
        .in('message_id', msgBatch);
      if (attErr) warnings.push(`message_attachments: ${attErr.message}`);
      else attachments.push(...((attRows || []) as Array<Record<string, unknown>>));
    }
  }

  if (groupIds.length > 0) {
    for (const batch of chunkArray(groupIds, 40)) {
      const { data: grpRows, error: grpErr } = await supabase
        .from('groups')
        .select('*')
        .in('id', batch);
      if (grpErr) warnings.push(`groups: ${grpErr.message}`);
      else groups = groups.concat((grpRows || []) as Array<Record<string, unknown>>);
    }
  }

  onProgress?.('Collecting offline & Student Hub data...');
  const cachedConversations = loadCachedConversations(uid);
  const offlineMessagesByConv: Record<string, unknown[]> = {};
  const allConvIdsForCache = Array.from(
    new Set([...convIds, ...cachedConversations.map((c) => c.id)])
  );
  for (const cid of allConvIdsForCache) {
    const cached = loadCachedChatMessages(cid);
    if (cached.length > 0) offlineMessagesByConv[cid] = cached;
  }

  const timetable = loadTimetableEntries(uid);
  const deadlines = loadDeadlines(uid);
  const gpaState = loadGpaState(uid);
  const starredMessages = loadStarredMessages(uid);
  const quickReplies = loadQuickReplies(uid);
  const scheduledMessages = loadScheduledMessages(uid);
  const aiChatHistory = loadAIChatHistory(uid);
  const fontPreferences = loadFontPreferences(uid);
  const rememberedAiName = loadRememberedUserName(uid);
  const submittedFeedback = loadLocalFeedbackHistory(uid);

  const localItemsCount =
    timetable.length +
    deadlines.length +
    gpaState.courses.length +
    starredMessages.length +
    quickReplies.length +
    scheduledMessages.length +
    aiChatHistory.length +
    submittedFeedback.length;

  const statuses = (statusRes.data || []) as Array<Record<string, unknown>>;
  const calls = (callRes.data || []) as Array<Record<string, unknown>>;
  const notifications = (notifRes.data || []) as Array<Record<string, unknown>>;
  const reports = (reportRes.data || []) as Array<Record<string, unknown>>;

  const handle = safeSlug(resolveDisplayUsername(currentUser) || currentUser.full_name);
  const fileName = `zacast-personal-backup-${handle}-${todayStamp()}.json`;

  const payload = {
    export_type: 'zacast_personal_backup',
    schema_version: '1.0',
    exported_at: new Date().toISOString(),
    exported_by: {
      id: uid,
      full_name: currentUser.full_name,
      username: resolveDisplayUsername(currentUser) || null,
      admission_number: currentUser.admission_number,
      role: globalRole,
      is_lecturer: Boolean(currentUser.is_lecturer),
      department: currentUser.department,
      programme_level: currentUser.programme_level,
    },
    account: {
      profile: profileRes.data || currentUser,
      preferences: prefsRes.data || null,
      roles: rolesRes.data || [],
    },
    data: {
      conversations,
      conversation_memberships: convMemberships,
      messages,
      message_attachments: attachments,
      groups,
      group_memberships: groupMemberships,
      statuses,
      calls,
      notifications,
      submitted_reports_and_feedback: reports,
    },
    local_device_data: {
      timetable,
      deadlines,
      gpa_state: gpaState,
      starred_messages: starredMessages,
      quick_replies: quickReplies,
      scheduled_messages: scheduledMessages,
      ai_chat_history: aiChatHistory,
      font_preferences: fontPreferences,
      remembered_ai_name: rememberedAiName,
      local_feedback_history: submittedFeedback,
      cached_conversations_summary: cachedConversations,
      offline_cached_messages: offlineMessagesByConv,
    },
    warnings,
  };

  onProgress?.('Preparing download...');
  const sizeBytes = triggerJsonDownload(fileName, payload);

  return {
    fileName,
    sizeBytes,
    counts: {
      conversations: conversations.length || cachedConversations.length,
      messages: messages.length,
      groups: groups.length,
      statuses: statuses.length,
      calls: calls.length,
      notifications: notifications.length,
      localItems: localItemsCount,
    },
    warnings,
  };
}

const FULL_SYSTEM_EXPORT_TABLES: Array<{ name: string; orderBy?: string }> = [
  { name: 'departments', orderBy: 'created_at' },
  { name: 'profiles', orderBy: 'created_at' },
  { name: 'user_roles', orderBy: 'created_at' },
  { name: 'user_preferences', orderBy: 'updated_at' },
  { name: 'groups', orderBy: 'created_at' },
  { name: 'group_members', orderBy: 'joined_at' },
  { name: 'conversations', orderBy: 'created_at' },
  { name: 'conversation_members', orderBy: 'joined_at' },
  { name: 'messages', orderBy: 'created_at' },
  { name: 'message_attachments' },
  { name: 'message_reactions' },
  { name: 'message_receipts' },
  { name: 'statuses', orderBy: 'created_at' },
  { name: 'calls', orderBy: 'created_at' },
  { name: 'document_categories' },
  { name: 'documents', orderBy: 'created_at' },
  { name: 'notifications', orderBy: 'created_at' },
  { name: 'reports', orderBy: 'created_at' },
  { name: 'audit_logs', orderBy: 'created_at' },
  { name: 'app_settings' },
  { name: 'app_releases', orderBy: 'created_at' },
  { name: 'student_roster', orderBy: 'serial_number' },
  { name: 'lecturer_invites', orderBy: 'created_at' },
  { name: 'blocked_users', orderBy: 'created_at' },
];

/**
 * Full database backup strictly restricted to authenticated Super Admins.
 * Exports all accessible rows across every department, ND level, and system table.
 */
export async function exportSuperAdminFullBackup(
  currentUser: Profile,
  globalRole: AppRole,
  onProgress?: (label: string) => void
): Promise<FullSystemExportResult> {
  if (globalRole !== 'super_admin') {
    throw new Error('Only Super Admins are authorized to export full system data.');
  }

  const tables: Record<string, unknown[]> = {};
  const tableCounts: Record<string, number> = {};
  const warnings: string[] = [];
  let totalRows = 0;

  for (let i = 0; i < FULL_SYSTEM_EXPORT_TABLES.length; i++) {
    const table = FULL_SYSTEM_EXPORT_TABLES[i];
    onProgress?.(`Exporting ${table.name} (${i + 1}/${FULL_SYSTEM_EXPORT_TABLES.length})...`);
    const result = await fetchPaginatedRows<Record<string, unknown>>(
      (from, to) => {
        const base = supabase.from(table.name).select('*');
        if (table.orderBy) {
          return base.order(table.orderBy, { ascending: true }).range(from, to);
        }
        return base.range(from, to);
      },
      1000,
      30
    );

    if (result.error) {
      warnings.push(`${table.name}: ${result.error}`);
      tables[table.name] = result.rows;
    } else {
      tables[table.name] = result.rows;
    }
    tableCounts[table.name] = result.rows.length;
    totalRows += result.rows.length;
  }

  const fileName = `zacast-FULL-SYSTEM-BACKUP-${todayStamp()}.json`;
  const payload = {
    export_type: 'zacast_super_admin_full_system_backup',
    schema_version: '1.0',
    exported_at: new Date().toISOString(),
    exported_by: {
      id: currentUser.id,
      full_name: currentUser.full_name,
      role: globalRole,
    },
    summary: {
      total_tables: FULL_SYSTEM_EXPORT_TABLES.length,
      total_rows: totalRows,
      table_counts: tableCounts,
    },
    tables,
    warnings,
  };

  onProgress?.('Generating backup file...');
  const sizeBytes = triggerJsonDownload(fileName, payload);

  // Best-effort audit entry
  void supabase.from('audit_logs').insert({
    actor_id: currentUser.id,
    action: 'full_system_export',
    target_type: 'system',
  });

  return {
    fileName,
    sizeBytes,
    totalRows,
    tableCounts,
    warnings,
  };
}

export function isFeedbackReportReason(reason: string | null | undefined): boolean {
  return String(reason || '').trim().toUpperCase().startsWith(FEEDBACK_PREFIX);
}

export function parseFeedbackReportReason(reason: string): {
  category: string;
  rating: number | null;
} {
  const cleaned = reason.replace(/^\[FEEDBACK\]\s*/i, '').trim();
  const [catPart, ratingPart] = cleaned.split('|').map((s) => s.trim());
  const ratingMatch = ratingPart?.match(/(\d)\s*\/\s*5/);
  return {
    category: catPart || 'General Feedback',
    rating: ratingMatch ? Number(ratingMatch[1]) : null,
  };
}

export function loadLocalFeedbackHistory(userId: string): LocalFeedbackRecord[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = window.localStorage.getItem(`${LOCAL_FEEDBACK_KEY_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalFeedbackRecord[]) : [];
  } catch {
    return [];
  }
}

function saveLocalFeedbackHistory(userId: string, list: LocalFeedbackRecord[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(
      `${LOCAL_FEEDBACK_KEY_PREFIX}${userId}`,
      JSON.stringify(list.slice(0, 30))
    );
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Submits user feedback to the existing RLS-protected `reports` table using a
 * structured `[FEEDBACK]` prefix (no SQL migration required) and caches locally.
 */
export async function submitUserFeedback(
  input: FeedbackSubmissionInput
): Promise<{ ok: boolean; synced: boolean; record: LocalFeedbackRecord; error?: string }> {
  const message = input.message.trim().slice(0, 1500);
  if (message.length < 5) {
    return {
      ok: false,
      synced: false,
      record: {
        id: crypto.randomUUID(),
        category: input.category,
        rating: input.rating,
        message,
        created_at: new Date().toISOString(),
        synced: false,
      },
      error: 'Please write at least 5 characters of feedback.',
    };
  }

  const clampedRating = Math.min(5, Math.max(1, Math.round(input.rating || 5)));
  const cleanCategory = input.category.trim() || 'General Feedback';
  const reasonTag = `${FEEDBACK_PREFIX} ${cleanCategory} | ${clampedRating}/5`;
  const details = `${message}\n\n— ${input.user.full_name} (${input.user.department || 'Computer Science'} · ${input.user.programme_level || 'ND 2'})`;

  const basePayload: Record<string, unknown> = {
    reporter_id: input.user.id,
    reason: reasonTag,
    details,
  };

  if (input.user.department_id && input.user.department_id !== 'default-cs') {
    basePayload.department_id = input.user.department_id;
  }
  if (input.user.programme_level) {
    basePayload.programme_level = input.user.programme_level;
  }

  let { error } = await supabase.from('reports').insert(basePayload);

  // Graceful retry if optional dept/level columns are absent on older schemas
  if (error && /column|PGRST204/i.test(error.message || '')) {
    const retry = await supabase.from('reports').insert({
      reporter_id: input.user.id,
      reason: reasonTag,
      details,
    });
    error = retry.error;
  }

  const record: LocalFeedbackRecord = {
    id: crypto.randomUUID(),
    category: cleanCategory,
    rating: clampedRating,
    message,
    created_at: new Date().toISOString(),
    synced: !error,
  };

  const existing = loadLocalFeedbackHistory(input.user.id);
  saveLocalFeedbackHistory(input.user.id, [record, ...existing]);

  if (error) {
    return {
      ok: true,
      synced: false,
      record,
      error: 'Saved on your device. It will be visible once connection is restored.',
    };
  }

  return { ok: true, synced: true, record };
}
