export interface QueuedOutgoingMessage {
  clientMsgId: string;
  conversationId: string;
  senderId: string;
  body: string;
  replyToMessageId: string | null;
  createdAt: string;
  status: 'pending' | 'sending' | 'failed';
  error?: string;
}

const QUEUE_STORAGE_KEY = 'zacast_outgoing_message_queue_v1';

export function loadQueuedMessages(): QueuedOutgoingMessage[] {
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveQueuedMessages(items: QueuedOutgoingMessage[]): void {
  try {
    localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function enqueueOutgoingMessage(msg: Omit<QueuedOutgoingMessage, 'status'>): QueuedOutgoingMessage[] {
  const existing = loadQueuedMessages();
  // Deduplicate by clientMsgId
  if (existing.some((m) => m.clientMsgId === msg.clientMsgId)) {
    return existing;
  }
  const updated: QueuedOutgoingMessage[] = [...existing, { ...msg, status: 'pending' }];
  saveQueuedMessages(updated);
  return updated;
}

export function updateQueuedMessageStatus(
  clientMsgId: string,
  status: 'pending' | 'sending' | 'failed',
  error?: string
): QueuedOutgoingMessage[] {
  const updated = loadQueuedMessages().map((item) =>
    item.clientMsgId === clientMsgId ? { ...item, status, error } : item
  );
  saveQueuedMessages(updated);
  return updated;
}

export function removeQueuedMessage(clientMsgId: string): QueuedOutgoingMessage[] {
  const updated = loadQueuedMessages().filter((item) => item.clientMsgId !== clientMsgId);
  saveQueuedMessages(updated);
  return updated;
}
