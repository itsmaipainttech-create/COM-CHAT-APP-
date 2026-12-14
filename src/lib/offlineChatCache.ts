import type { ConversationSummary, MessageRecord } from '../types/database';

const MSG_CACHE_PREFIX = 'zacast-chat-msgs-v1:';
const CONV_CACHE_PREFIX = 'zacast-chat-convs-v1:';
const MAX_CACHED_MESSAGES_PER_CHAT = 400;

export function saveCachedChatMessages(conversationId: string, messages: MessageRecord[]): void {
  if (!conversationId || typeof window === 'undefined') return;
  try {
    const clean = messages
      .filter((m) => !m.id.startsWith('local-'))
      .slice(-MAX_CACHED_MESSAGES_PER_CHAT)
      .map((m) => ({
        ...m,
        // Strip expiring signed URLs from attachments before long-term offline storage; keep storage_path & text intact
        attachments: (m.attachments || []).map((a) => ({
          ...a,
          signed_url: undefined,
        })),
      }));
    window.localStorage.setItem(`${MSG_CACHE_PREFIX}${conversationId}`, JSON.stringify(clean));
  } catch {
    // Storage quota exceeded: keep app functional
  }
}

export function loadCachedChatMessages(conversationId: string): MessageRecord[] {
  if (!conversationId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${MSG_CACHE_PREFIX}${conversationId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MessageRecord[]) : [];
  } catch {
    return [];
  }
}

export function mergeCachedAndRemoteMessages(
  cached: MessageRecord[],
  remote: MessageRecord[]
): MessageRecord[] {
  const map = new Map<string, MessageRecord>();
  for (const m of cached) {
    if (m?.id && !m.id.startsWith('local-')) map.set(m.id, m);
  }
  for (const m of remote) {
    if (m?.id) map.set(m.id, m);
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );
}

export function saveCachedConversations(userId: string, conversations: ConversationSummary[]): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${CONV_CACHE_PREFIX}${userId}`, JSON.stringify(conversations.slice(0, 120)));
  } catch {
    // Ignore quota errors
  }
}

export function loadCachedConversations(userId: string): ConversationSummary[] {
  if (!userId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${CONV_CACHE_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ConversationSummary[]) : [];
  } catch {
    return [];
  }
}
