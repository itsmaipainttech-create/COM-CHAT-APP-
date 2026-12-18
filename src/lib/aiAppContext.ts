import { formatMessagePreview } from './pollCodec';
import {
  calculateGpaSummary,
  loadDeadlines,
  loadGpaState,
  loadStarredMessages,
  loadTimetableEntries,
} from './plusFeatures';
import { resolveDisplayUsername } from './usernameHelper';
import {
  isEntityVisibleToUser,
  isProfileInUserScope,
  normalizeStrictProgrammeLevel,
  supabase,
} from './supabase';
import type {
  AppRole,
  CallRecord,
  ConversationSummary,
  DepartmentRecord,
  DocumentRecord,
  GroupInfo,
  MessageRecord,
  NotificationRecord,
  Profile,
  StatusRecord,
  StudentRosterRow,
} from '../types/database';

const AI_USER_MEMORY_PREFIX = 'zacast_ai_user_memory_v1_';
const MAX_APP_CONTEXT_CHARS = 8000;

interface AIUserMemory {
  preferredName?: string;
  updatedAt: string;
}

export function loadRememberedUserName(userId: string): string | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const raw = window.localStorage.getItem(`${AI_USER_MEMORY_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AIUserMemory;
    const name = (parsed?.preferredName || '').trim();
    return name.length >= 2 ? name : null;
  } catch {
    return null;
  }
}

export function saveRememberedUserName(userId: string, preferredName: string): string | null {
  const cleaned = preferredName.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!userId || cleaned.length < 2) return null;
  if (typeof window !== 'undefined') {
    try {
      const payload: AIUserMemory = {
        preferredName: cleaned,
        updatedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(`${AI_USER_MEMORY_PREFIX}${userId}`, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }
  return cleaned;
}

export function clearRememberedUserName(userId: string): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.removeItem(`${AI_USER_MEMORY_PREFIX}${userId}`);
  } catch {
    // Ignore
  }
}

export function resolveEffectiveUserName(profileFullName: string, userId: string): string {
  const remembered = loadRememberedUserName(userId);
  const fallback = (profileFullName || 'Student').trim();
  return remembered || fallback;
}

export function extractPreferredNameFromMessage(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 180) return null;

  const patterns = [
    /(?:^|[.,!?]\s*)(?:my name is|you can call me|call me|remember my name as|please call me)\s+([A-Za-z][A-Za-z0-9 .'-]{1,35})/i,
    /(?:^|[.,!?]\s*)(?:sunana|suna na|ka kira ni da|ka kira ni|ki kira ni da|ki kira ni|ku kira ni da|ku kira ni|ana kirana)\s+([A-Za-z][A-Za-z0-9 .'-]{1,35})/i,
  ];

  for (const regex of patterns) {
    const match = trimmed.match(regex);
    if (match?.[1]) {
      const candidate = match[1]
        .split(/[,!?\n]|(?:\s+(?:and|am|i'm|in|from|na|ne|ce|kuma|sannan|please)(?:\s+|$))/i)[0]
        .replace(/[.]+$/, '')
        .trim();
      const lower = candidate.toLowerCase();
      const blockedWords = new Set(['asking', 'here', 'fine', 'good', 'student', 'user', 'ready', 'sorry']);
      if (candidate.length >= 2 && candidate.length <= 40 && !blockedWords.has(lower)) {
        return candidate;
      }
    }
  }
  return null;
}

function compactText(raw: string | null | undefined, maxLen = 140): string {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function formatDateBrief(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function extractQueryTerms(query?: string): string[] {
  if (!query) return [];
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3)
    .slice(0, 8);
}

/**
 * Strictly READ-ONLY snapshot builder for ZACAST AI.
 * Performs zero write, update, or delete operations and strictly enforces
 * the user's Department & ND Level isolation rules.
 */
export async function buildReadOnlyAppContext(params: {
  currentUser: Profile;
  globalRole?: AppRole;
  rememberedName?: string | null;
  conversations?: ConversationSummary[];
  allProfiles?: Profile[];
  departments?: DepartmentRecord[];
  notifications?: NotificationRecord[];
  query?: string;
}): Promise<string> {
  const {
    currentUser,
    globalRole = 'user',
    rememberedName,
    conversations = [],
    allProfiles = [],
    departments = [],
    notifications = [],
    query = '',
  } = params;

  const isSuperAdmin = globalRole === 'super_admin';
  const userLevel = normalizeStrictProgrammeLevel(currentUser.programme_level);
  const terms = extractQueryTerms(query);
  const effectiveName = rememberedName || loadRememberedUserName(currentUser.id) || currentUser.full_name;

  const scopedProfiles = allProfiles.filter((p) => isProfileInUserScope(currentUser, p, globalRole));
  const profileNameMap = new Map<string, string>();
  profileNameMap.set(currentUser.id, currentUser.full_name);
  for (const p of scopedProfiles) {
    profileNameMap.set(p.id, p.full_name);
  }

  const displayHandle = resolveDisplayUsername(currentUser);
  const lines: string[] = [
    '[READ-ONLY APP DATA SNAPSHOT — VIEW ONLY; NEVER DELETE OR MODIFY DATA]',
    `Current User Profile: Full Name="${currentUser.full_name}", Preferred Name="${effectiveName}"${displayHandle ? `, Username="~${displayHandle}"` : ''}, Role="${
      globalRole === 'super_admin'
        ? 'Super Admin'
        : currentUser.is_lecturer
          ? 'Lecturer (Department/ND Admin)'
          : globalRole === 'admin'
            ? 'Admin'
            : 'Student'
    }", Department="${currentUser.department || 'Computer Science'}", Level="${userLevel}", Admission/Staff No="${
      currentUser.staff_code || currentUser.admission_number || 'Not set'
    }"${currentUser.courses_taught?.length ? `, Courses Taught="${currentUser.courses_taught.join(', ')}"` : ''}.`,
  ];

  // Read-only Student Hub snapshot (Timetable, Deadlines, CGPA, Saved Messages)
  try {
    const tt = loadTimetableEntries(currentUser.id);
    if (tt.length > 0) {
      lines.push(
        `Student Timetable (${tt.length} classes): ${tt
          .slice(0, 10)
          .map((e) => `${e.day} ${e.startTime}-${e.endTime}: ${e.courseCode}${e.venue ? ` @ ${e.venue}` : ''}`)
          .join('; ')}.`
      );
    }
    const dl = loadDeadlines(currentUser.id).filter((d) => !d.completed);
    if (dl.length > 0) {
      lines.push(
        `Pending Deadlines (${dl.length}): ${dl
          .slice(0, 8)
          .map((d) => `${d.courseCode} ${d.kind} "${d.title}" due ${d.dueDate}`)
          .join('; ')}.`
      );
    }
    const gpa = loadGpaState(currentUser.id);
    if (gpa.courses.length > 0) {
      const summary = calculateGpaSummary(gpa.courses, gpa.scale);
      lines.push(
        `CGPA Calculator (${gpa.scale} scale): GPA=${summary.gpa.toFixed(2)} (${summary.classification}), ${summary.totalUnits} total units across ${gpa.courses
          .slice(0, 8)
          .map((c) => `${c.code}:${c.grade}(${c.units}u)`)
          .join(', ')}.`
      );
    }
    const saved = loadStarredMessages(currentUser.id);
    if (saved.length > 0) {
      lines.push(
        `Saved/Starred Messages (${saved.length}): ${saved
          .slice(0, 5)
          .map((s) => `${s.senderName}: "${compactText(formatMessagePreview(s.body || '', s.messageType), 65)}"`)
          .join('; ')}.`
      );
    }
  } catch {
    // Ignore localStorage unavailability in test/sandbox environments
  }

  if (departments.length > 0) {
    lines.push(
      `Departments (${departments.length}): ${departments
        .map((d) => `${d.name} (${d.code})`)
        .join(', ')}.`
    );
  }

  // Filter conversations strictly within user's scope (or already joined)
  const visibleConversations = conversations.filter((c) => {
    if (isSuperAdmin) return true;
    if (c.conversation_type === 'direct' && c.other_user) {
      return isProfileInUserScope(currentUser, c.other_user, globalRole);
    }
    if (c.group) {
      return isEntityVisibleToUser(
        currentUser,
        globalRole,
        { department_id: c.group.department_id, programme_level: c.group.programme_level },
        { allowNullDeptBroadcast: true }
      );
    }
    return true;
  });

  // Read-only parallel Supabase queries (bounded and non-blocking on offline/test env)
  const convIds = visibleConversations.slice(0, 12).map((c) => c.id);

  const [msgsRes, docsRes, statusesRes, groupsRes, callsRes, notifsRes, rosterRes] =
    await Promise.allSettled([
      convIds.length > 0
        ? supabase
            .from('messages')
            .select('id, conversation_id, sender_id, message_type, body, created_at')
            .in('conversation_id', convIds)
            .eq('is_deleted_for_everyone', false)
            .order('created_at', { ascending: false })
            .limit(28)
        : Promise.resolve({ data: [] as MessageRecord[], error: null }),
      supabase
        .from('documents')
        .select('id, title, description, original_file_name, department_id, programme_level, is_published, created_at')
        .eq('is_published', true)
        .order('created_at', { ascending: false })
        .limit(25),
      supabase
        .from('statuses')
        .select('id, user_id, status_type, text_content, caption, department_id, programme_level, expires_at, created_at')
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('groups')
        .select('id, name, description, department_id, programme_level, is_announcement_group, is_active')
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(25),
      supabase
        .from('calls')
        .select('id, caller_id, callee_id, call_type, call_status, department_id, programme_level, created_at')
        .or(`caller_id.eq.${currentUser.id},callee_id.eq.${currentUser.id}`)
        .order('created_at', { ascending: false })
        .limit(10),
      notifications.length > 0
        ? Promise.resolve({ data: notifications.slice(0, 15), error: null })
        : supabase
            .from('notifications')
            .select('id, notification_type, title, body, department_id, programme_level, is_read, created_at')
            .eq('recipient_id', currentUser.id)
            .order('created_at', { ascending: false })
            .limit(15),
      isSuperAdmin || ((currentUser.department || 'Computer Science') === 'Computer Science' && userLevel === 'ND 2')
        ? supabase
            .from('student_roster')
            .select('serial_number, full_name, admission_number')
            .order('serial_number', { ascending: true })
            .limit(250)
        : Promise.resolve({ data: [] as StudentRosterRow[], error: null }),
    ]);

  // 1. Groups summary
  const fetchedGroups =
    groupsRes.status === 'fulfilled' && !groupsRes.value.error && Array.isArray(groupsRes.value.data)
      ? (groupsRes.value.data as GroupInfo[]).filter((g) =>
          isEntityVisibleToUser(currentUser, globalRole, g, { allowNullDeptBroadcast: true })
        )
      : [];

  if (fetchedGroups.length > 0) {
    lines.push(
      `Groups in Scope (${fetchedGroups.length}): ${fetchedGroups
        .slice(0, 12)
        .map(
          (g) =>
            `"${g.name}" [${g.programme_level || 'ND 2'}${g.is_announcement_group ? ', Announcement-Only' : ''}]${
              g.description ? ` - ${compactText(g.description, 60)}` : ''
            }`
        )
        .join('; ')}.`
    );
  }

  // 2. Chats & Recent Messages
  const convTitleMap = new Map<string, string>();
  for (const c of visibleConversations) {
    const title =
      c.conversation_type === 'group'
        ? c.group?.name || c.title || 'Group'
        : c.other_user?.full_name || c.title || 'Direct Chat';
    convTitleMap.set(c.id, title);
  }

  if (visibleConversations.length > 0) {
    const unreadTotal = visibleConversations.reduce((acc, c) => acc + (c.unread_count || 0), 0);
    lines.push(
      `Chats (${visibleConversations.length}, total unread=${unreadTotal}): ${visibleConversations
        .slice(0, 12)
        .map((c) => {
          const title = convTitleMap.get(c.id) || 'Chat';
          const preview = compactText(c.last_message?.body || c.last_message?.message_type || '', 70);
          const unread = c.unread_count > 0 ? ` (${c.unread_count} unread)` : '';
          return `${title}${unread}${preview ? `: "${preview}"` : ''}`;
        })
        .join(' | ')}.`
    );
  }

  const fetchedMessages =
    msgsRes.status === 'fulfilled' && !msgsRes.value.error && Array.isArray(msgsRes.value.data)
      ? (msgsRes.value.data as MessageRecord[])
      : [];

  if (fetchedMessages.length > 0) {
    // Prioritize messages matching query terms, plus latest messages
    const prioritized = [...fetchedMessages].sort((a, b) => {
      const aMatch = terms.some((t) => (a.body || '').toLowerCase().includes(t)) ? 1 : 0;
      const bMatch = terms.some((t) => (b.body || '').toLowerCase().includes(t)) ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    lines.push(
      `Recent Chat & Group Messages:\n${prioritized
        .slice(0, 16)
        .map((m) => {
          const chatName = convTitleMap.get(m.conversation_id) || 'Chat';
          const senderName = profileNameMap.get(m.sender_id) || 'Member';
          const formatted = formatMessagePreview(m.body || '', m.message_type);
          const content = compactText(formatted || `[${m.message_type}]`, 180);
          return `- [${chatName} · ${formatDateBrief(m.created_at)}] ${senderName}: ${content}`;
        })
        .join('\n')}`
    );
  }

  // 3. Documents
  const fetchedDocs =
    docsRes.status === 'fulfilled' && !docsRes.value.error && Array.isArray(docsRes.value.data)
      ? (docsRes.value.data as DocumentRecord[]).filter((d) =>
          isEntityVisibleToUser(currentUser, globalRole, d, { allowNullDeptBroadcast: false })
        )
      : [];

  if (fetchedDocs.length > 0) {
    lines.push(
      `Documents (${fetchedDocs.length}): ${fetchedDocs
        .slice(0, 12)
        .map(
          (d) =>
            `"${d.title}" (${d.original_file_name}, ${d.programme_level || 'ND 2'}, ${formatDateBrief(d.created_at)})${
              d.description ? ` - ${compactText(d.description, 50)}` : ''
            }`
        )
        .join('; ')}.`
    );
  }

  // 4. Active Statuses
  const fetchedStatuses =
    statusesRes.status === 'fulfilled' && !statusesRes.value.error && Array.isArray(statusesRes.value.data)
      ? (statusesRes.value.data as StatusRecord[]).filter((s) =>
          isEntityVisibleToUser(currentUser, globalRole, s, { allowNullDeptBroadcast: false })
        )
      : [];

  if (fetchedStatuses.length > 0) {
    lines.push(
      `Active Statuses (${fetchedStatuses.length}): ${fetchedStatuses
        .slice(0, 10)
        .map((s) => {
          const author = profileNameMap.get(s.user_id) || 'Member';
          const content = compactText(s.text_content || s.caption || `[${s.status_type}]`, 80);
          return `${author} (${s.status_type}): "${content}"`;
        })
        .join('; ')}.`
    );
  }

  // 5. Notifications
  const fetchedNotifs =
    notifsRes.status === 'fulfilled' && !notifsRes.value.error && Array.isArray(notifsRes.value.data)
      ? (notifsRes.value.data as NotificationRecord[]).filter((n) =>
          isEntityVisibleToUser(currentUser, globalRole, n, { allowNullDeptBroadcast: true })
        )
      : [];

  if (fetchedNotifs.length > 0) {
    const unreadNotifs = fetchedNotifs.filter((n) => !n.is_read).length;
    lines.push(
      `Notifications (${fetchedNotifs.length}, unread=${unreadNotifs}): ${fetchedNotifs
        .slice(0, 8)
        .map((n) => `${n.title}: "${compactText(n.body, 70)}" (${n.is_read ? 'read' : 'unread'})`)
        .join('; ')}.`
    );
  }

  // 6. Calls
  const fetchedCalls =
    callsRes.status === 'fulfilled' && !callsRes.value.error && Array.isArray(callsRes.value.data)
      ? (callsRes.value.data as CallRecord[])
      : [];

  if (fetchedCalls.length > 0) {
    lines.push(
      `Recent Calls (${fetchedCalls.length}): ${fetchedCalls
        .slice(0, 6)
        .map((c) => {
          const peerId = c.caller_id === currentUser.id ? c.callee_id : c.caller_id;
          const peerName = (peerId && profileNameMap.get(peerId)) || 'Member';
          return `${c.call_type} call with ${peerName} (${c.call_status}, ${formatDateBrief(c.created_at)})`;
        })
        .join('; ')}.`
    );
  }

  // 7. Directory / People in Scope (+ Official ND 2 CS Roster only when authorized)
  const lecturersInScope = scopedProfiles.filter((p) => p.is_lecturer);
  const studentsInScope = scopedProfiles.filter((p) => !p.is_lecturer);
  const matchingPeople =
    terms.length > 0
      ? [
          ...scopedProfiles.filter((p) =>
            terms.some(
              (t) =>
                p.full_name.toLowerCase().includes(t) ||
                (p.admission_number || '').toLowerCase().includes(t) ||
                (p.courses_taught || []).some((c) => c.toLowerCase().includes(t))
            )
          ),
          ...scopedProfiles,
        ]
          .filter((p, idx, arr) => arr.findIndex((x) => x.id === p.id) === idx)
          .slice(0, 25)
      : scopedProfiles.slice(0, 25);

  lines.push(
    `Directory in Scope: ${studentsInScope.length} active students, ${lecturersInScope.length} lecturers.${
      lecturersInScope.length > 0
        ? ` Lecturers: ${lecturersInScope
            .slice(0, 10)
            .map(
              (l) =>
                `${l.full_name} (${l.programme_level || userLevel}${
                  l.courses_taught?.length ? `, Courses: ${l.courses_taught.join('/')}` : ''
                })`
            )
            .join('; ')}.`
        : ''
    }${
      matchingPeople.length > 0
        ? ` Classmates/Members: ${matchingPeople
            .map(
              (p) =>
                `${p.full_name} (${p.admission_number && !p.admission_number.startsWith('NOADM-') ? p.admission_number : p.programme_level || userLevel})`
            )
            .join(', ')}.`
        : ''
    }`
  );

  const fetchedRoster =
    rosterRes.status === 'fulfilled' && !rosterRes.value.error && Array.isArray(rosterRes.value.data)
      ? (rosterRes.value.data as StudentRosterRow[])
      : [];

  if (fetchedRoster.length > 0) {
    const matchedRoster =
      terms.length > 0
        ? fetchedRoster.filter((r) =>
            terms.some(
              (t) =>
                r.full_name.toLowerCase().includes(t) ||
                r.admission_number.toLowerCase().includes(t) ||
                String(r.serial_number) === t
            )
          )
        : [];
    lines.push(
      `Official CS ND 2 Class List: ${fetchedRoster.length} registered entries.${
        matchedRoster.length > 0
          ? ` Matching Students: ${matchedRoster
              .slice(0, 12)
              .map((r) => `#${r.serial_number} ${r.full_name} (${r.admission_number})`)
              .join('; ')}.`
          : ''
      }`
    );
  }

  const combined = lines.join('\n');
  return combined.length > MAX_APP_CONTEXT_CHARS
    ? `${combined.slice(0, MAX_APP_CONTEXT_CHARS - 20)}\n...[truncated]`
    : combined;
}
