import {
  saveDeadline,
  saveTimetableEntry,
  WEEKDAYS,
  type AcademicDeadline,
  type WeekdayName,
} from './plusFeatures';
import { clearCachedChatMessages } from './offlineChatCache';
import { enqueueOutgoingMessage } from './offlineQueue';
import { isEntityVisibleToUser, isProfileInUserScope, supabase, triggerRemotePush } from './supabase';
import { extractSupabaseErrorMessage } from './validation';
import { resolveDisplayUsername } from './usernameHelper';
import type { AppRole, ConversationSummary, Profile } from '../types/database';

export type ZacastAIActionPayload =
  | {
      type: 'send_direct_message';
      recipientQuery: string;
      recipientId?: string;
      messageText: string;
    }
  | {
      type: 'send_group_message';
      groupQuery: string;
      messageText: string;
    }
  | {
      type: 'open_chat';
      query: string;
    }
  | {
      type: 'navigate_tab';
      tab:
        | 'chats'
        | 'groups'
        | 'status'
        | 'calls'
        | 'documents'
        | 'directory'
        | 'lecturer'
        | 'notifications'
        | 'profile'
        | 'admin'
        | 'tools';
      toolsTab?: 'timetable' | 'deadlines' | 'cgpa' | 'saved';
    }
  | {
      type: 'add_timetable_class';
      day: string;
      courseCode: string;
      courseTitle?: string;
      startTime: string;
      endTime?: string;
      venue?: string;
      lecturer?: string;
    }
  | {
      type: 'add_deadline';
      courseCode: string;
      kind?: AcademicDeadline['kind'];
      title: string;
      dueDate: string;
    }
  | {
      type: 'set_theme';
      theme: 'dark' | 'light';
    }
  | {
      type: 'post_status';
      text: string;
    }
  | {
      type: 'update_bio';
      about: string;
    }
  | {
      type: 'clear_chat';
      chatQuery: string;
    };

export interface AIActionExecutionResult {
  status: 'done' | 'choose_recipient' | 'error';
  summary: string;
  actionType: ZacastAIActionPayload['type'];
  conversationId?: string;
  candidates?: Profile[];
  pendingMessageText?: string;
  openTab?: string;
  toolsTab?: 'timetable' | 'deadlines' | 'cgpa' | 'saved';
}

export function stripAndParseAIAction(rawReply: string): {
  cleanText: string;
  actions: ZacastAIActionPayload[];
} {
  const actions: ZacastAIActionPayload[] = [];
  const cleanText = rawReply
    .replace(/<ZACAST_ACTION>\s*([\s\S]*?)\s*<\/ZACAST_ACTION>/gi, (_match, inner: string) => {
      try {
        const parsed = JSON.parse(inner.trim()) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === 'object' && 'type' in item) {
              actions.push(item as ZacastAIActionPayload);
            }
          }
        } else if (parsed && typeof parsed === 'object' && 'type' in parsed) {
          actions.push(parsed as ZacastAIActionPayload);
        }
      } catch {
        // Ignore malformed AI action JSON
      }
      return '';
    })
    .trim();

  return { cleanText, actions };
}

export function findMatchingStudentsForAI(
  query: string,
  recipientId: string | undefined,
  currentUser: Profile,
  globalRole: AppRole,
  allProfiles: Profile[]
): Profile[] {
  const scoped = allProfiles.filter(
    (p) => p.id !== currentUser.id && isProfileInUserScope(currentUser, p, globalRole)
  );
  if (recipientId) {
    const byId = scoped.find((p) => p.id === recipientId);
    if (byId) return [byId];
  }
  const q = query.trim().toLowerCase().replace(/^@|^~/, '');
  if (!q) return [];

  // Exact full name, exact admission number, or exact ~username first
  const exact = scoped.filter((p) => {
    const uname = (resolveDisplayUsername(p) || '').toLowerCase().replace(/^~/, '');
    return (
      p.full_name.trim().toLowerCase() === q ||
      p.admission_number.trim().toLowerCase() === q ||
      (uname && uname === q)
    );
  });
  if (exact.length > 0) return exact;

  // Partial / token match
  const tokens = q.split(/\s+/).filter(Boolean);
  return scoped.filter((p) => {
    const hay = `${p.full_name} ${p.admission_number} ${resolveDisplayUsername(p) || ''}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });
}

function normalizeWeekday(raw: string): WeekdayName {
  const lower = (raw || '').trim().toLowerCase().slice(0, 3);
  const hit = WEEKDAYS.find((w) => w.toLowerCase() === lower);
  return hit || 'Mon';
}

export async function sendDirectMessageViaAI(params: {
  currentUser: Profile;
  targetUser: Profile;
  messageText: string;
}): Promise<AIActionExecutionResult> {
  const { currentUser, targetUser, messageText } = params;
  const cleanBody = messageText.trim();
  if (!cleanBody) {
    return {
      status: 'error',
      actionType: 'send_direct_message',
      summary: 'Message text cannot be empty.',
    };
  }

  try {
    const { data: convId, error: rpcErr } = await supabase.rpc('get_or_create_direct_conversation', {
      p_other_user_id: targetUser.id,
    });
    if (rpcErr || !convId) {
      throw rpcErr || new Error('Could not open direct chat.');
    }

    const { error: msgErr } = await supabase.from('messages').insert({
      conversation_id: convId,
      sender_id: currentUser.id,
      message_type: 'text',
      body: cleanBody,
    });
    if (msgErr) {
      // Queue offline if network disconnected
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        enqueueOutgoingMessage({
          clientMsgId: crypto.randomUUID(),
          conversationId: convId,
          senderId: currentUser.id,
          body: cleanBody,
          replyToMessageId: null,
          createdAt: new Date().toISOString(),
        });
        return {
          status: 'done',
          actionType: 'send_direct_message',
          conversationId: convId,
          summary: `Queued offline for ${targetUser.full_name}: "${cleanBody}"`,
        };
      }
      throw msgErr;
    }

    void triggerRemotePush({
      recipientIds: [targetUser.id],
      title: currentUser.full_name,
      body: cleanBody.slice(0, 120),
    }).catch(() => {});

    return {
      status: 'done',
      actionType: 'send_direct_message',
      conversationId: convId,
      summary: `Sent to ${targetUser.full_name}: "${cleanBody}"`,
    };
  } catch (err) {
    return {
      status: 'error',
      actionType: 'send_direct_message',
      summary: extractSupabaseErrorMessage(err, `Could not send message to ${targetUser.full_name}.`),
    };
  }
}

export async function executeZacastAIAction(
  action: ZacastAIActionPayload,
  ctx: {
    currentUser: Profile;
    globalRole: AppRole;
    allProfiles: Profile[];
    conversations: ConversationSummary[];
    onOpenConversationById?: (conversationId: string) => void;
    onNavigateTab?: (
      tab:
        | 'chats'
        | 'groups'
        | 'status'
        | 'calls'
        | 'documents'
        | 'directory'
        | 'lecturer'
        | 'notifications'
        | 'profile'
        | 'admin'
    ) => void;
    onOpenTools?: (toolsTab?: 'timetable' | 'deadlines' | 'cgpa' | 'saved') => void;
    onSetTheme?: (next: 'dark' | 'light') => void;
    onRefreshConversations?: () => void;
    onProfileUpdated?: () => void;
  }
): Promise<AIActionExecutionResult> {
  const { currentUser, globalRole, allProfiles, conversations } = ctx;

  if (action.type === 'send_direct_message') {
    const matches = findMatchingStudentsForAI(
      action.recipientQuery,
      action.recipientId,
      currentUser,
      globalRole,
      allProfiles
    );
    if (matches.length === 0) {
      return {
        status: 'error',
        actionType: 'send_direct_message',
        summary: `No classmate named "${action.recipientQuery}" was found in your department/level.`,
      };
    }
    if (matches.length > 1) {
      return {
        status: 'choose_recipient',
        actionType: 'send_direct_message',
        candidates: matches.slice(0, 5),
        pendingMessageText: action.messageText,
        summary: `Multiple students match "${action.recipientQuery}". Pick who should receive this message:`,
      };
    }
    const res = await sendDirectMessageViaAI({
      currentUser,
      targetUser: matches[0],
      messageText: action.messageText,
    });
    if (res.status === 'done') {
      ctx.onRefreshConversations?.();
    }
    return res;
  }

  if (action.type === 'send_group_message') {
    const q = action.groupQuery.trim().toLowerCase();
    const matched = conversations.find(
      (c) =>
        c.conversation_type === 'group' &&
        (c.group?.name || c.title || '').toLowerCase().includes(q)
    );
    if (!matched) {
      return {
        status: 'error',
        actionType: 'send_group_message',
        summary: `Group "${action.groupQuery}" was not found in your joined groups.`,
      };
    }
    const canAdmin =
      globalRole === 'super_admin' ||
      globalRole === 'admin' ||
      matched.group?.my_group_role === 'leader';
    if (matched.group?.is_announcement_group && !canAdmin) {
      return {
        status: 'error',
        actionType: 'send_group_message',
        summary: `${matched.group.name} is Announcements-only (only group leaders & admins can post there).`,
      };
    }
    const { error } = await supabase.from('messages').insert({
      conversation_id: matched.id,
      sender_id: currentUser.id,
      message_type: 'text',
      body: action.messageText.trim(),
    });
    if (error) {
      return {
        status: 'error',
        actionType: 'send_group_message',
        summary: extractSupabaseErrorMessage(error, 'Could not send group message.'),
      };
    }
    ctx.onRefreshConversations?.();
    return {
      status: 'done',
      actionType: 'send_group_message',
      conversationId: matched.id,
      summary: `Posted in ${matched.group?.name || matched.title}: "${action.messageText.trim()}"`,
    };
  }

  if (action.type === 'open_chat') {
    const q = action.query.trim().toLowerCase();
    const existingConv = conversations.find((c) => {
      const name = c.conversation_type === 'group' ? c.group?.name || c.title || '' : c.other_user?.full_name || '';
      return name.toLowerCase().includes(q);
    });
    if (existingConv) {
      ctx.onOpenConversationById?.(existingConv.id);
      return {
        status: 'done',
        actionType: 'open_chat',
        conversationId: existingConv.id,
        summary: `Opened chat with ${existingConv.group?.name || existingConv.other_user?.full_name || 'conversation'}.`,
      };
    }
    const matches = findMatchingStudentsForAI(q, undefined, currentUser, globalRole, allProfiles);
    if (matches.length >= 1) {
      const { data: convId } = await supabase.rpc('get_or_create_direct_conversation', {
        p_other_user_id: matches[0].id,
      });
      if (convId) {
        ctx.onRefreshConversations?.();
        ctx.onOpenConversationById?.(convId);
        return {
          status: 'done',
          actionType: 'open_chat',
          conversationId: convId,
          summary: `Opened chat with ${matches[0].full_name}.`,
        };
      }
    }
    return {
      status: 'error',
      actionType: 'open_chat',
      summary: `Could not find a chat matching "${action.query}".`,
    };
  }

  if (action.type === 'navigate_tab') {
    if (action.tab === 'tools') {
      ctx.onOpenTools?.(action.toolsTab || 'timetable');
      return {
        status: 'done',
        actionType: 'navigate_tab',
        toolsTab: action.toolsTab || 'timetable',
        summary: `Opened Student Hub (${action.toolsTab || 'timetable'}).`,
      };
    }
    if (action.tab === 'admin' && globalRole === 'user') {
      return {
        status: 'error',
        actionType: 'navigate_tab',
        summary: 'Admin Dashboard is only available to Department or Super Admins.',
      };
    }
    ctx.onNavigateTab?.(action.tab);
    return {
      status: 'done',
      actionType: 'navigate_tab',
      openTab: action.tab,
      summary: `Switched to ${action.tab} tab.`,
    };
  }

  if (action.type === 'add_timetable_class') {
    const day = normalizeWeekday(action.day);
    saveTimetableEntry(currentUser.id, {
      day,
      courseCode: (action.courseCode || 'COURSE').trim().toUpperCase(),
      courseTitle: (action.courseTitle || action.courseCode || 'Lecture').trim(),
      startTime: (action.startTime || '08:00').trim(),
      endTime: (action.endTime || '10:00').trim(),
      venue: (action.venue || 'Main Hall').trim(),
      lecturer: (action.lecturer || '').trim(),
    });
    return {
      status: 'done',
      actionType: 'add_timetable_class',
      toolsTab: 'timetable',
      summary: `Added ${action.courseCode.toUpperCase()} (${day} ${action.startTime}${action.venue ? ` @ ${action.venue}` : ''}) to your Timetable.`,
    };
  }

  if (action.type === 'add_deadline') {
    saveDeadline(currentUser.id, {
      courseCode: (action.courseCode || 'COURSE').trim().toUpperCase(),
      kind: action.kind || 'assignment',
      title: (action.title || 'Submission').trim(),
      dueDate: action.dueDate || new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    });
    return {
      status: 'done',
      actionType: 'add_deadline',
      toolsTab: 'deadlines',
      summary: `Saved ${action.kind || 'assignment'} deadline for ${action.courseCode.toUpperCase()}: "${action.title}".`,
    };
  }

  if (action.type === 'set_theme') {
    ctx.onSetTheme?.(action.theme === 'dark' ? 'dark' : 'light');
    return {
      status: 'done',
      actionType: 'set_theme',
      summary: `Switched app appearance to ${action.theme === 'dark' ? 'Dark' : 'Light'} mode.`,
    };
  }

  if (action.type === 'post_status') {
    const clean = action.text.trim();
    if (!clean) {
      return { status: 'error', actionType: 'post_status', summary: 'Status text cannot be empty.' };
    }
    const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString();
    const { error } = await supabase.from('statuses').insert({
      user_id: currentUser.id,
      status_type: 'text',
      text_content: clean,
      department_id: currentUser.department_id,
      programme_level: currentUser.programme_level,
      expires_at: expiresAt,
    });
    if (error) {
      return {
        status: 'error',
        actionType: 'post_status',
        summary: extractSupabaseErrorMessage(error, 'Could not post status.'),
      };
    }
    return {
      status: 'done',
      actionType: 'post_status',
      openTab: 'status',
      summary: `Published 24h Status: "${clean}"`,
    };
  }

  if (action.type === 'update_bio') {
    const clean = action.about.trim().slice(0, 140);
    const { error } = await supabase.from('profiles').update({ about: clean }).eq('id', currentUser.id);
    if (error) {
      return {
        status: 'error',
        actionType: 'update_bio',
        summary: extractSupabaseErrorMessage(error, 'Could not update profile bio.'),
      };
    }
    ctx.onProfileUpdated?.();
    return {
      status: 'done',
      actionType: 'update_bio',
      summary: `Updated your Profile bio to: "${clean}"`,
    };
  }

  if (action.type === 'clear_chat') {
    const q = action.chatQuery.trim().toLowerCase();
    const conv = conversations.find((c) => {
      const name = c.conversation_type === 'group' ? c.group?.name || c.title || '' : c.other_user?.full_name || '';
      return name.toLowerCase().includes(q) && isEntityVisibleToUser(currentUser, globalRole, { department_id: c.group?.department_id ?? currentUser.department_id, programme_level: c.group?.programme_level ?? currentUser.programme_level }, { allowNullDeptBroadcast: true });
    });
    if (!conv) {
      return {
        status: 'error',
        actionType: 'clear_chat',
        summary: `No conversation found matching "${action.chatQuery}".`,
      };
    }
    const cutoffIso = new Date().toISOString();
    clearCachedChatMessages(conv.id, currentUser.id, cutoffIso);
    await supabase
      .from('conversation_members')
      .upsert(
        { conversation_id: conv.id, user_id: currentUser.id, cleared_at: cutoffIso },
        { onConflict: 'conversation_id,user_id' }
      );
    ctx.onRefreshConversations?.();
    return {
      status: 'done',
      actionType: 'clear_chat',
      summary: `Cleared chat history for ${conv.group?.name || conv.other_user?.full_name || 'chat'}.`,
    };
  }

  return {
    status: 'error',
    actionType: 'navigate_tab',
    summary: 'Unsupported action.',
  };
}
